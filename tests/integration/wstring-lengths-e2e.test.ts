// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a WSTRING goes into an input, output or result of another length as a
 * STRING does, cut to it; and a library's WLEN, WMID and WCONCAT are the
 * FUNCTIONs called, no runtime helper of their name.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const LIBRARY = `FUNCTION WLEN : INT
VAR_INPUT STR : WSTRING(255); END_VAR
WLEN := LEN(STR);
END_FUNCTION
FUNCTION WMID : WSTRING(255)
VAR_INPUT STR : WSTRING(255); LEN : INT; POS : INT; END_VAR
WMID := MID(STR, LEN, POS);
END_FUNCTION
FUNCTION WCONCAT : WSTRING(255)
VAR_INPUT STR1, STR2 : WSTRING(255); END_VAR
WCONCAT := CONCAT(STR1, STR2);
END_FUNCTION
`;
const SOURCE = `TYPE T1 : STRUCT w : WSTRING(4) := "wxyz"; END_STRUCT END_TYPE
VAR_GLOBAL gw : WSTRING(4) := "gggg"; END_VAR
FUNCTION_BLOCK FQ
VAR_INPUT a : WSTRING(10); END_VAR
VAR_OUTPUT q : WSTRING(3); END_VAR
METHOD M : WSTRING(4)
VAR_INPUT b : WSTRING; END_VAR
M := b;
END_METHOD
q := a;
END_FUNCTION_BLOCK
FUNCTION FD : INT
VAR_INPUT a : WSTRING(3) := "zz"; END_VAR
FD := LEN(a);
END_FUNCTION
PROGRAM Main
VAR
  r : ARRAY[0..15] OF INT; f : FQ; t : T1;
  w : WSTRING(6) := "abcdef"; x : WSTRING(20);
  e : ARRAY[0..1] OF WSTRING(5) := ["pq", "rst"];
END_VAR
r[0] := FD(w); r[1] := FD(CONCAT(w, w)); r[2] := FD(t.w); r[3] := FD();
f(a := w, q => x);
r[4] := LEN(x); r[5] := LEN(f.M(b := w));
r[6] := WLEN(w); r[7] := WLEN(t.w); r[8] := WLEN("abc"); r[9] := WLEN(e[1]);
x := WMID(CONCAT(w, w), 1, 3); r[10] := SEL(x = "c", 0, 1);
x := WMID(w, 2, 3); r[11] := SEL(x = "cd", 0, 1);
x := WCONCAT(w, WCONCAT(t.w, "")); r[12] := WLEN(x);
gw := WCONCAT(e[0], "1234"); r[13] := SEL(gw = "pq12", 0, 1);
END_PROGRAM
`;

it("does not know WLEN without the library that declares it", () => {
  const r = compile(
    "PROGRAM Main\nVAR w : WSTRING(6); n : INT; END_VAR\nn := WLEN(w);\nEND_PROGRAM\n",
  );
  expect(r.errors.map((e) => e.message)).toEqual([
    "Undeclared function 'WLEN'",
  ]);
});

describe.skipIf(!hasGpp)("WSTRINGs of different lengths (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-wstring-len-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("are passed, returned and stored", () => {
    const lib = compileStlib([{ source: LIBRARY, fileName: "LS.st" }], {
      name: "LS",
      version: "1.0.0",
      namespace: "ls",
    });
    expect(lib.errors).toEqual([]);
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      libraries: [loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)))],
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "wstring_lengths",
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 14; i++) std::cout << p.R[i].get() << " ";
  return 0;
}
`,
    });
    expect(stdout.trim()).toBe("3 3 3 2 3 4 6 4 3 3 1 1 10 1");
  });
});
