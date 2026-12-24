// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a RETAIN power cycle restores the RETAIN globals of the libraries a
 * program uses and the VAR_INST variables of a RETAIN instance's methods,
 * of blocks in the sources and in libraries, inherited ones included.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFileSync } from "child_process";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { CXX_STD, hasGpp, runProgram } from "./test-helpers.js";

const RUNTIME_INCLUDE = path.resolve(
  import.meta.dirname,
  "../../src/runtime/include",
);

const LIBRARY = `TYPE LS : STRUCT a : INT; t : STRING(10); END_STRUCT END_TYPE
VAR_GLOBAL RETAIN
  gg : INT := 4; gs : LS; ga : ARRAY[1..2] OF LS; gb : LB; unused : INT; sin : INT;
END_VAR
VAR_GLOBAL plain : INT := 1; END_VAR
FUNCTION LF : INT
gg := gg + 1; gs.a := gs.a + 2; gs.t := 'x'; ga[2].a := ga[2].a + 3; plain := plain + 1; sin := sin + 7;
gb.M();
LF := gg;
END_FUNCTION
FUNCTION_BLOCK LB
VAR n : INT; END_VAR
METHOD PUBLIC M : INT
VAR_INST k : INT := 10; s : LS; END_VAR
VAR_INST NON_RETAIN lost : INT; END_VAR
k := k + 1; s.a := s.a + 1; lost := lost + 1; M := k;
END_METHOD
END_FUNCTION_BLOCK
`;
const SOURCE = `FUNCTION_BLOCK FA
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT
VAR_INST a : INT; arr : ARRAY[0..1] OF INT; END_VAR
a := a + 1; arr[1] := arr[1] + 2; M := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FA
METHOD PUBLIC OVERRIDE M : INT
VAR_INST a : INT; END_VAR
a := a + 5; M := SUPER.M();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FL EXTENDS LB
VAR own : INT; END_VAR
own := own + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR RETAIN z : INT; f : FA; c : FC; l : LB; d : FL; END_VAR
VAR lostC : FC; lostL : LB; END_VAR
z := LF();
f.M(); c.M(); l.M(); d.M(); d();
lostC.M(); lostL.M();
END_PROGRAM
CONFIGURATION Config0
  RESOURCE Res0 ON PLC
    TASK task0(INTERVAL := T#20ms, PRIORITY := 0);
    PROGRAM instance0 WITH task0 : Main;
  END_RESOURCE
END_CONFIGURATION
`;

const PATHS = [
  "GG",
  "GS.A",
  "GS.T",
  "GA[1].A",
  "GA[1].T",
  "GA[2].A",
  "GA[2].T",
  "GB.N",
  "GB.M.K",
  "GB.M.S.A",
  "GB.M.S.T",
  "SIN",
  "INSTANCE0.Z",
  "INSTANCE0.F.O",
  "INSTANCE0.F.M.A",
  "INSTANCE0.F.M.ARR[0]",
  "INSTANCE0.F.M.ARR[1]",
  "INSTANCE0.C.O",
  "INSTANCE0.C.FA::M.A",
  "INSTANCE0.C.M.ARR[0]",
  "INSTANCE0.C.M.ARR[1]",
  "INSTANCE0.C.M.A",
  "INSTANCE0.L.N",
  "INSTANCE0.L.M.K",
  "INSTANCE0.L.M.S.A",
  "INSTANCE0.L.M.S.T",
  "INSTANCE0.D.N",
  "INSTANCE0.D.M.K",
  "INSTANCE0.D.M.S.A",
  "INSTANCE0.D.M.S.T",
  "INSTANCE0.D.OWN",
];

/** Packs the retained values, or restores them, then shows what a cycle makes of them. */
const MAIN_CPP = `#include "generated.hpp"
#include "debug_dispatch.hpp"
#include "iec_retain.hpp"
#include <cstdio>
strucpp::Configuration_CONFIG0 g_config;
using namespace strucpp;
static uint16_t rd(uint8_t a, uint16_t e, uint8_t* d) { return debug::handle_read(a, e, d); }
static uint8_t  wr(uint8_t a, uint16_t e, const uint8_t* b, uint16_t n) { return debug::handle_write(a, e, b, n); }
static uint16_t sz(uint8_t a, uint16_t e) { return debug::handle_size(a, e); }
int main(int argc, char** argv) {
  static unsigned char blob[8192];
  auto& p = g_config.INSTANCE0;
  if (argc > 2) {
    FILE* f = fopen(argv[1], "rb");
    size_t n = fread(blob, 1, sizeof(blob), f);
    fclose(f);
    printf("restored %d\\n", (int)retain::unpack(blob, n, wr, sz));
  }
  p.run(); p.run();
  printf("%d %d %d %d | %d %d | %d %d | %d %d | %d\\n", (int)GG.get(), (int)GS.A.get(), (int)GA[2].A.get(),
         (int)PLAIN.get(), (int)p.Z.get(), (int)p.F.M().get(), (int)p.C.M().get(), (int)p.C.__M__A.get(),
         (int)p.L.M().get(), (int)p.D.M().get(), (int)p.LOSTL.M().get());
  if (argc == 2) {
    size_t n = retain::pack(blob, sizeof(blob), rd, sz);
    FILE* f = fopen(argv[1], "wb");
    fwrite(blob, 1, n, f);
    fclose(f);
  }
  return 0;
}
`;

const library = () => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "rlib",
    version: "1.0.0",
    namespace: "rlib",
  });
  expect(lib.errors ?? []).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

describe("RETAIN of library globals and VAR_INST", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-retainlib-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = () =>
    compile(SOURCE, {
      headerFileName: "generated.hpp",
      libraries: [library()],
    });

  it("lists them in the retain table", () => {
    const result = build();
    expect(result.errors).toEqual([]);
    expect(result.debugMap?.retainVars?.map((v) => v.path)).toEqual(PATHS);
  });

  it("lists none of a library the program does not use", () => {
    const own = SOURCE.replace(
      "PROGRAM Main",
      "VAR_GLOBAL RETAIN gg : INT; END_VAR\nPROGRAM Main",
    )
      .replace("z := LF();", "z := gg;")
      .replace(" EXTENDS LB", "")
      .replace("l : LB; d : FL;", "l : FA; d : FA;")
      .replace("lostL : LB;", "lostL : FA;");
    const { errors, debugMap } = compile(own, { libraries: [library()] });
    expect(errors).toEqual([]);
    const paths = debugMap?.retainVars?.map((v) => v.path) ?? [];
    expect(paths.filter((p) => !p.startsWith("INSTANCE0."))).toEqual(["GG"]);
  });

  it.skipIf(!hasGpp)("restores them after a power cycle", () => {
    const result = build();
    fs.writeFileSync(path.join(tempDir, "generated.hpp"), result.headerCode);
    fs.writeFileSync(path.join(tempDir, "generated.cpp"), result.cppCode);
    fs.writeFileSync(
      path.join(tempDir, "generated_debug.cpp"),
      result.debugTableCpp ?? "",
    );
    fs.writeFileSync(path.join(tempDir, "main.cpp"), MAIN_CPP);
    const exe = path.join(tempDir, "retain");
    execFileSync("g++", [
      `-std=${CXX_STD}`,
      "-O0",
      `-I${RUNTIME_INCLUDE}`,
      `-I${tempDir}`,
      path.join(tempDir, "generated.cpp"),
      path.join(tempDir, "generated_debug.cpp"),
      path.join(tempDir, "main.cpp"),
      "-o",
      exe,
    ]);
    const blob = path.join(tempDir, "blob");
    expect(runProgram(exe, { args: [blob] }).trim()).toBe(
      "6 4 6 3 | 6 3 | 3 10 | 13 13 | 13",
    );
    expect(runProgram(exe, { args: [blob, "restore"] }).trim()).toMatch(
      /^restored \d+\n8 8 12 3 \| 8 6 \| 6 25 \| 16 16 \| 13$/,
    );
  });
});
