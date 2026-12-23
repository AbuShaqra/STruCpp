// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a RETAIN power cycle restores every byte of a UNION: a variable, an
 * ARRAY element, a STRUCT field, a FUNCTION_BLOCK member, a global and a
 * library's UNION. The retain table lists exactly the UNION's storage.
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
const FEATURES = ["+union", "+bit_type", "+named_global_lists"];

const LIBRARY = `TYPE LU : UNION r : LREAL; t : STRING(10); END_UNION END_TYPE
`;
const SOURCE = `TYPE EN : DINT (E0, E1); END_TYPE
TYPE T_S : STRING(4); END_TYPE
TYPE SUBR : INT(0..10); END_TYPE
TYPE IN1 : STRUCT b : BYTE; l : LINT; w : WORD; END_STRUCT END_TYPE
TYPE BB : STRUCT b0, b1 : BIT; n : INT; b2 : BIT; END_STRUCT END_TYPE
TYPE UA : UNION i : INT; d : DWORD; END_UNION END_TYPE
TYPE UB : UNION s : IN1; a : ARRAY[0..2] OF IN1; bits : BB; txt : T_S; ws : WSTRING(3); e : EN; sr : SUBR; u : UA; t : TIME; END_UNION END_TYPE
TYPE UC : UB; END_TYPE
TYPE ST : STRUCT k : INT; u : UA; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR u : UA; n : INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL RETAIN gu : UA; END_VAR
PROGRAM Main
VAR RETAIN one : UB; many : ARRAY[0..1] OF UA; s : ST; f : FB; c : UC; lib : LU; END_VAR
VAR lost : UA; END_VAR
END_PROGRAM
CONFIGURATION Config0
  RESOURCE Res0 ON PLC
    TASK task0(INTERVAL := T#20ms, PRIORITY := 0);
    PROGRAM instance0 WITH task0 : Main;
  END_RESOURCE
END_CONFIGURATION
`;

const MAIN_CPP = `#include "generated.hpp"
#include "debug_dispatch.hpp"
#include "iec_retain.hpp"
#include <cstdio>
#include <cstring>
strucpp::Configuration_CONFIG0 g_config;
using namespace strucpp;
static int fails = 0;
static void chk(const char* what, bool ok) { if (!ok) { printf("FAIL %s\\n", what); ++fails; } }
static uint16_t rd(uint8_t a, uint16_t e, uint8_t* d) { return debug::handle_read(a, e, d); }
static uint8_t  wr(uint8_t a, uint16_t e, const uint8_t* b, uint16_t n) { return debug::handle_write(a, e, b, n); }
static uint16_t sz(uint8_t a, uint16_t e) { return debug::handle_size(a, e); }
template<typename U> static void fill(U& u, int seed) {
  for (size_t i = 0; i < sizeof(u.union_bytes_); i++) u.union_bytes_[i] = (unsigned char)(seed + i * 3);
}
template<typename U> static bool holds(U& u, int seed) {
  for (size_t i = 0; i < sizeof(u.union_bytes_); i++) if (u.union_bytes_[i] != (unsigned char)(seed + i * 3)) return false;
  return true;
}
int main() {
  auto& p = g_config.INSTANCE0;
  auto each = [&](auto fn) {
    fn("one", p.ONE, 11); fn("many0", p.MANY[0], 12); fn("many1", p.MANY[1], 13); fn("field", p.S.U, 14);
    fn("fb member", p.F.U, 15); fn("alias", p.C, 16); fn("library", p.LIB, 17); fn("global", GU, 18); fn("lost", p.LOST, 19);
  };
  size_t bytes = 0;
  each([&](const char*, auto& u, int seed) { fill(u, seed); bytes += sizeof(u.union_bytes_); });
  p.S.K = 5; p.F.N = 6;
  static unsigned char blob[4096];
  size_t n = retain::pack(blob, sizeof(blob), rd, sz);
  chk("blob size", n == retain::HEADER_SIZE + bytes - sizeof(p.LOST.union_bytes_) + 4);
  each([&](const char*, auto& u, int) { std::memset(u.union_bytes_, 0, sizeof(u.union_bytes_)); });
  p.S.K = 0; p.F.N = 0;
  chk("unpack", retain::unpack(blob, n, wr, sz) == retain::LoadResult::Ok);
  each([&](const char* name, auto& u, int seed) { chk(name, holds(u, seed) == (seed != 19)); });
  chk("others", p.S.K.get() == 5 && p.F.N.get() == 6);
  printf("fails=%d\\n", fails);
  return fails;
}
`;

describe("RETAIN of a UNION", () => {
  it("counts each byte in the retain blob size", () => {
    const r = compile(SOURCE.replace(" lib : LU;", ""), { features: FEATURES });
    expect(r.errors).toEqual([]);
    const bytes = r.debugMap?.retainVars?.filter((v) => /ONE\[/.test(v.path));
    expect(bytes?.length).toBe(72);
    expect(bytes?.[71]?.path).toMatch(/ONE\[71\]$/);
  });
});

describe.skipIf(!hasGpp)("RETAIN of a UNION (g++)", () => {
  let dir = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-retain-union-"));
  });
  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("restores every byte after a power cycle", () => {
    const built = compileStlib([{ source: LIBRARY, fileName: "l.st" }], {
      name: "l",
      version: "1.0.0",
      namespace: "l",
      features: FEATURES,
    });
    expect(built.errors).toEqual([]);
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      features: FEATURES,
      libraries: [loadStlibArchive(JSON.parse(JSON.stringify(built.archive)))],
    });
    expect(r.errors).toEqual([]);
    const files: Record<string, string> = {
      "generated.hpp": r.headerCode,
      "generated.cpp": r.cppCode,
      "generated_debug.cpp": r.debugTableCpp!,
      "main.cpp": MAIN_CPP,
    };
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), text);
    }
    const bin = path.join(dir, "retained-union");
    const sources = Object.keys(files).filter((f) => f.endsWith(".cpp"));
    execFileSync(
      "g++",
      [
        `-std=${CXX_STD}`,
        "-Wall",
        "-Wno-invalid-offsetof",
        "-I",
        RUNTIME_INCLUDE,
        "-I",
        dir,
        ...sources,
        "-o",
        bin,
      ],
      { cwd: dir, stdio: "pipe" },
    );
    expect(runProgram(bin).trim()).toBe("fails=0");
  }, 60000);
});
