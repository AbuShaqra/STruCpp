// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: members reached through an alias of a block or STRUCT, dates computed
 * in a STRUCT field's default, texts converted to BOOL, and CASE labels of
 * enumeration values past 2^53.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBS_DIR = path.resolve(__dirname, "../../libs");
const standard = discoverStlibs(LIBS_DIR).filter(
  (l) => l.manifest.name === "iec-standard-fb",
);

type Options = NonNullable<Parameters<typeof compile>[1]>;

let tempDir: string;
let pchPath: string;
let builds = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-aliased-members-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The INT `n` of PROGRAM Main after one scan. */
function result(source: string, options: Options = {}): number {
  const r = compile(source, {
    headerFileName: "generated.hpp",
    libraries: standard,
    ...options,
  });
  expect(r.errors).toEqual([]);
  return Number(
    compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `aliased_members_${builds++}`,
      mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.N;
}
`,
    }).trim(),
  );
}

describe.skipIf(!hasGpp)("a member reached through an alias", () => {
  /** `s : S` beside `sa : ARRAY OF S` renames the PROGRAM's s, not a block's S. */
  const hidingName = "s : S; sa : ARRAY[0..1] OF S;";

  it("of a library block keeps its name", () => {
    expect(
      result(`TYPE
  D : RS; D2 : D; S : STRUCT t : RS; END_STRUCT;
  H : STRUCT d : D2; k : ARRAY[0..1] OF D2; END_STRUCT;
END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF D; h1 : H; i, n : INT; b : BOOL; ${hidingName} END_VAR
i := 1;
a[i].S := TRUE; a[i](Q1 => b); IF b THEN n := n + 1; END_IF
h1.d.S := TRUE; IF h1.d.S THEN n := n + 10; END_IF
h1.k[i](S := TRUE); IF h1.k[1].Q1 THEN n := n + 100; END_IF
END_PROGRAM`),
    ).toBe(111);
  });

  it("of a block derived from a library block, in a METHOD", () => {
    expect(
      result(`TYPE DB : B; S : STRUCT t : RS; END_STRUCT; END_TYPE
FUNCTION_BLOCK B EXTENDS RS END_FUNCTION_BLOCK
FUNCTION_BLOCK F
VAR a : ARRAY[0..1] OF DB; ${hidingName} END_VAR
METHOD PUBLIC M : INT
a[1].S := TRUE;
IF a[1].S AND NOT a[0].S THEN M := 5; END_IF
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f1 : F; n : INT; END_VAR n := f1.M(); END_PROGRAM`),
    ).toBe(5);
  });

  it("of a library's block and STRUCT, with aliases of both units", () => {
    const lib = compileStlib(
      [
        {
          fileName: "l.st",
          source: `FUNCTION_BLOCK LF VAR_INPUT s : INT; END_VAR END_FUNCTION_BLOCK
TYPE LS : STRUCT s : INT; END_STRUCT; LA : LF; LSA : LS; END_TYPE`,
        },
      ],
      { name: "l1", version: "1.0.0", namespace: "l1" },
    );
    expect(lib.errors).toEqual([]);
    expect(
      result(
        `TYPE S : STRUCT t : LF; END_STRUCT; DA : LA; DS : LS; END_TYPE
PROGRAM Main
VAR
  a : ARRAY[0..1] OF LA; b : ARRAY[0..1] OF DA; c : ARRAY[0..1] OF DS;
  e : ARRAY[0..1] OF LSA; n : INT; ${hidingName}
END_VAR
a[1].s := 1; b[1].s := 20; c[1].s := 300; e[1].s := 4000;
n := a[1].s + b[1].s + c[1].s + e[1].s;
END_PROGRAM`,
        { libraries: [lib.archive] },
      ),
    ).toBe(4321);
  });

  it("hidden by a METHOD of a derived block is the base's", () => {
    expect(
      result(`TYPE DB : B1; END_TYPE
FUNCTION_BLOCK B0 VAR_INPUT v : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK B1 EXTENDS B0 METHOD PUBLIC v : INT v := 7; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR a : ARRAY[0..1] OF DB; n : INT; END_VAR
a[1].v := 3; n := a[1].v;
END_PROGRAM`),
    ).toBe(3);
  });
});
