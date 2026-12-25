// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The retain image in a compiled program: images past 64 KB, strings in full,
 * what makes the layout stale, and forcing of a VAR_STAT in a threaded build.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFileSync } from "child_process";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import {
  CXX_STD,
  hasGpp,
  runProgram,
  RUNTIME_INCLUDE_PATH,
} from "./test-helpers.js";

const CFG = `
CONFIGURATION C0 RESOURCE R ON PLC TASK t0(INTERVAL := T#20ms, PRIORITY := 0);
PROGRAM I WITH t0 : Main; END_RESOURCE END_CONFIGURATION`;

/** `body` runs after the harness; `save` and `load` move the image through the public handlers. */
const main = (body: string): string => `#include "generated.hpp"
#include "debug_dispatch.hpp"
#include "iec_retain.hpp"
#include <cstdio>
#include <cstring>
#include <vector>
strucpp::Configuration_C0 g_config;
using namespace strucpp;
static std::vector<uint8_t> save() {
  std::vector<uint8_t> b(retain::blob_size(debug::handle_size));
  size_t n = retain::pack(b.data(), b.size(), debug::handle_read, debug::handle_size);
  if (n != b.size()) printf("pack %zu of %zu\\n", n, b.size());
  return b;
}
static int load(const std::vector<uint8_t>& b) {
  return (int)retain::unpack(b.data(), b.size(), debug::handle_write, debug::handle_size);
}
#define P g_config.I
int main() {
${body}
}
`;

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("the retain image", () => {
  let tempDir: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-retain-image-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(
    source: string,
    body: string,
    options: Partial<CompileOptions> = {},
    flags: string[] = [],
  ): { out: string; size: number | undefined } {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const dir = path.join(tempDir, `t${count++}`);
    fs.mkdirSync(dir);
    const write = (name: string, text: string): string => {
      fs.writeFileSync(path.join(dir, name), text);
      return path.join(dir, name);
    };
    write("generated.hpp", result.headerCode);
    const files = [
      write("generated.cpp", result.cppCode),
      write("generated_debug.cpp", result.debugTableCpp!),
      write("main.cpp", main(body)),
    ];
    const bin = path.join(dir, "prog");
    execFileSync(
      "g++",
      [
        `-std=${CXX_STD}`,
        "-Werror=overflow",
        ...flags,
        `-I${RUNTIME_INCLUDE_PATH}`,
        `-I${dir}`,
        ...files,
        "-o",
        bin,
      ],
      { stdio: "pipe" },
    );
    return { out: runProgram(bin), size: result.debugMap!.retainBlobSize };
  }

  it("restores more than 65535 bytes", () => {
    const { out, size } = run(
      `PROGRAM Main VAR RETAIN a : ARRAY[0..17000] OF DINT; n : INT; END_VAR
n := n + 1; a[5] := 9; a[17000] := 11; END_PROGRAM${CFG}`,
      `  P.run(); auto b = save(); P.N = 0; P.A[5] = 0; P.A[17000] = 0;
  printf("%zu %d", b.size(), load(b));
  printf(" %d %d %d", (int)P.N, (int)P.A[5], (int)P.A[17000]);`,
    );
    expect(out).toBe(`${size} 0 1 9 11`);
    expect(size).toBe(16 + 17001 * 4 + 2);
  }, 120_000);

  it("restores more than 65535 variables", () => {
    const { out } = run(
      `PROGRAM Main VAR RETAIN a : ARRAY[0..70000] OF BYTE; END_VAR
a[70000] := 7; a[4500] := 3; END_PROGRAM${CFG}`,
      `  P.run(); auto b = save(); P.A[70000] = 0; P.A[4500] = 0;
  printf("%zu %d", b.size(), load(b));
  printf(" %d %d", (int)P.A[70000], (int)P.A[4500]);`,
    );
    expect(out).toBe("70017 0 7 3");
  }, 120_000);

  it("refuses an image of another format with its own status", () => {
    const { out } = run(
      `PROGRAM Main VAR RETAIN n : INT; END_VAR n := 4; END_PROGRAM${CFG}`,
      `  P.run(); auto b = save(); P.N = 1;
  std::vector<uint8_t> old(b.begin(), b.begin() + 14); old[2] = 2;
  printf("%d", load(old) == (int)retain::LoadResult::BadFormat);
  auto huge = b; huge[11] = 0xFF;
  printf(" %d", load(huge) == (int)retain::LoadResult::Truncated);
  auto bad = b; bad[16] ^= 1;
  printf(" %d", load(bad) == (int)retain::LoadResult::BadCrc);
  std::vector<uint8_t> cut(b.begin(), b.begin() + 15);
  printf(" %d %d", load(cut) == (int)retain::LoadResult::Truncated, (int)P.N);`,
    );
    expect(out).toBe("1 1 1 1 1");
  }, 120_000);

  const STRINGS = `TYPE S : STRUCT t : STRING(200); w : WSTRING(150); END_STRUCT END_TYPE
FUNCTION_BLOCK F VAR a : ARRAY[1..2] OF STRING(130); END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR RETAIN sv : S; d : STRING(254); e : STRING(3); fv : F; u : STRING(100); z : INT; END_VAR
VAR_EXTERNAL g : STRING(140); END_VAR
z := 5; END_PROGRAM
CONFIGURATION C0 VAR_GLOBAL RETAIN g : STRING(140); END_VAR
RESOURCE R ON PLC TASK t0(INTERVAL := T#20ms, PRIORITY := 0);
PROGRAM I WITH t0 : Main; END_RESOURCE END_CONFIGURATION`;

  it.each([[[]], [["-DSTRUCPP_THREADED", "-pthread"]]] as string[][][])(
    "restores every character of a string %j",
    (flags) => {
      const { out, size } = run(
        STRINGS,
        `  std::string t(200, 'x'), d(254, 'd'), a(130, 'a'), u(100, '\\xE4'), g(140, 'g');
  t[199] = '\\x81';  // no character of Windows-1252
  std::u16string w(150, u'\\u20AC'); w[149] = char16_t(0xD83D);
  P.run(); P.SV.T = t.c_str(); P.SV.W = w.c_str(); P.D = d.c_str(); P.E = "abc";
  P.FV.A[2] = a.c_str(); P.U = u.c_str(); G.value = g.c_str();
  auto b = save();
  P.SV.T = "old and longer"; P.SV.W = u""; P.D = "q"; P.E = ""; P.FV.A[2] = ""; P.FV.A[1] = "gone"; P.U = ""; P.Z = 0; G.value = "";
  printf("%zu %d", b.size(), load(b));
  printf(" %d%d%d%d%d%d%d%d%d", t == P.SV.T.c_str(), w == P.SV.W.c_str(), d == P.D.c_str(), !strcmp("abc", P.E.c_str()),
         a == P.FV.A[2].c_str(), P.FV.A[1].c_str()[0] == 0, u == P.U.c_str(), (int)P.Z == 5, g == G.value.c_str());`,
        {},
        flags,
      );
      expect(out).toBe(`${size} 0 111111111`);
      expect(size).toBe(16 + 140 + 200 + 300 + 254 + 3 + 260 + 100 + 2);
    },
    120_000,
  );

  it("saves a forced string's forced value and leaves a forced string alone", () => {
    const { out } = run(
      `PROGRAM Main VAR RETAIN n : INT; s : STRING(20); END_VAR n := 1; END_PROGRAM${CFG}`,
      `  P.S = "mine"; uint8_t v[] = {3, 'o', 'p', 's'};
  printf("%x", debug::handle_set(0, 1, true, v, sizeof v));
  auto b = save(); debug::handle_set(0, 1, false, nullptr, 0); P.S = "";
  load(b); printf(" %s", P.S.c_str());
  uint8_t w[] = {2, 'h', 'i'}; debug::handle_set(0, 1, true, w, sizeof w);
  load(b); printf(" %s", P.S.c_str());`,
    );
    expect(out).toBe("7e ops hi");
  }, 120_000);

  const FORCED = `FUNCTION_BLOCK G VAR m : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK F VAR_STAT s : INT; g : G; t : STRING(9); END_VAR
VAR_OUTPUT o : INT; p : INT; q : STRING(9); END_VAR
o := s; s := s + 1; p := g.m; g.m := g.m + 1; q := t; t := 'prog'; END_FUNCTION_BLOCK
PROGRAM Main VAR f : F; x : INT; y : INT; z : STRING(9); END_VAR
f(); x := f.o; y := f.p; z := f.q; END_PROGRAM${CFG}`;

  it.each([[[]], [["-DSTRUCPP_THREADED", "-pthread"]]] as string[][][])(
    "holds a forced VAR_STAT %j",
    (flags) => {
      const options = {
        features: ["+var_stat"],
        headerFileName: "generated.hpp",
      };
      const map = compile(FORCED, options).debugMap!;
      const at = (p: string): string => {
        const leaf = map.leaves.find((l) => l.path === p)!;
        return `${leaf.arrayIdx}, ${leaf.elemIdx}`;
      };
      const { out } = run(
        FORCED,
        `  uint8_t v[] = {50, 0}, t[] = {2, 'h', 'i'};
  debug::handle_set(${at("I.F.S")}, true, v, 2);
  debug::handle_set(${at("I.F.G.M")}, true, v, 2);
  debug::handle_set(${at("I.F.T")}, true, t, 3);
  for (int i = 0; i < 3; ++i) P.run();
  printf("%d %d %s", (int)P.X, (int)P.Y, P.Z.c_str());`,
        options,
        flags,
      );
      expect(out).toBe("50 50 hi");
    },
    120_000,
  );

  it("keeps the VAR CONSTANT of a library block out of the image and read-only", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LO VAR CONSTANT k : INT := 5; END_VAR VAR n : INT; END_VAR n := k; END_FUNCTION_BLOCK`,
          fileName: "l1.st",
        },
      ],
      { name: "L1", version: "1.0.0", namespace: "l1" },
    );
    expect(lib.errors).toEqual([]);
    const libraries = [
      loadStlibArchive(JSON.parse(JSON.stringify(lib.archive))),
    ];
    const source = `PROGRAM Main VAR RETAIN l : LO; END_VAR l(); END_PROGRAM${CFG}`;
    const map = compile(source, { libraries }).debugMap!;
    expect(map.retainVars!.map((v) => v.path)).toEqual(["I.L.N"]);
    const k = map.leaves.find((l) => l.path === "I.L.K")!;
    expect([k.readOnly, k.retain]).toEqual([true, undefined]);
    const { out } = run(
      source,
      `  uint8_t v[] = {9, 0};
  printf("%x %x", debug::handle_write(${k.arrayIdx}, ${k.elemIdx}, v, 2), debug::handle_set(${k.arrayIdx}, ${k.elemIdx}, true, v, 2));
  P.run(); printf(" %d", (int)P.L.N);`,
      { libraries },
    );
    expect(out).toBe("87 87 5");
  }, 120_000);
});
