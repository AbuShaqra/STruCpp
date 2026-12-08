// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a dereference of an array element (`ar[i]^`), of a STRUCT member's
 * element (`h.a[i]^`) and through a pointer to an ARRAY (`pa^[i]^`, `pai^[i]`)
 * is typed as the element's target. A wrong store is refused (it failed g++);
 * correct uses, as stores, operands and arguments, build and run in every mode.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `
TYPE
  ARS : ARRAY[0..2] OF REF_TO STRING(10);
  S1 : STRUCT v : INT; END_STRUCT;
  HOLD : STRUCT
    a : ARRAY[0..2] OF REF_TO INT;
  END_STRUCT;
END_TYPE
FUNCTION Twice : INT
VAR_INPUT k : INT; END_VAR
Twice := k * 2;
END_FUNCTION
FUNCTION Len2 : INT
VAR_INPUT t : STRING(10); END_VAR
Len2 := LEN(t);
END_FUNCTION
PROGRAM Main
VAR
  ar : ARRAY[0..2] OF REF_TO STRING(10);
  ap : ARRAY[0..2] OF POINTER TO STRING(10);
  ai : ARRAY[0..2] OF REF_TO INT;
  apr : ARRAY[0..2] OF POINTER TO REAL;
  a2 : ARRAY[0..2, 0..1] OF REF_TO INT;
  an : ARS;
  h : HOLD;
  ars : ARRAY[0..2] OF REF_TO S1;
  ab : ARRAY[0..2] OF REF_TO BOOL;
  pa : POINTER TO ARRAY[0..2] OF REF_TO INT;
  pai : POINTER TO ARRAY[0..2] OF INT;
  vals : ARRAY[0..2] OF INT;
  s, s2 : STRING(10);
  n, m, k : INT;
  x : REAL;
  b : BOOL;
  st1 : S1;
  i : INT := 1;
  out : STRING(40);
END_VAR
ar[i] := REF(s); ap[i] := ADR(s2); ai[i] := REF(n); apr[i] := ADR(x);
a2[i, 0] := REF(m); an[i] := REF(s2); h.a[i] := REF(k); ars[i] := REF(st1);
ab[i] := REF(b); pa := ADR(ai); pai := ADR(vals);
ar[i]^ := 'abc';
ap[i]^ := 'xy';
ai[i]^ := 7;
apr[i]^ := 1.5;
a2[i, 0]^ := ai[i]^ + 1;
an[i]^ := CONCAT(ar[i]^, ap[i]^);
h.a[i]^ := Twice(ai[i]^);
ars[i]^.v := Len2(an[i]^);
ab[i]^ := ai[i]^ = 7;
pa^[i]^ := pa^[i]^ + 1;
pai^[i] := 42;
x := apr[i]^ * 2.0;
IF ab[i]^ AND ar[i]^ = 'abc' THEN k := k + 100; END_IF;
s := ar[i]^;
m := MAX(ai[i]^, a2[i, 0]^);
out := CONCAT(an[1]^, ar[i]^);
END_PROGRAM
`;

describe("S20 item 88: typing through ar[i]^", () => {
  it.each([[{}], [{ strict: true }]])(
    "accepts every correct use (%o)",
    (options) => {
      const result = compile(SOURCE, options);
      expect(result.errors).toEqual([]);
    },
  );

  it("refuses a wrong store through an element (it failed g++)", () => {
    const result = compile(SOURCE.replace("ar[i]^ := 'abc';", "ar[i]^ := 5;"));
    expect(result.errors.map((e) => e.message)).toEqual([
      "Cannot assign INT to STRING",
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-arderef-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("stores and reads through every element dereference", () => {
      const result = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_ar_deref_typing",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.N.get() << " " << p.M.get() << " " << p.K.get() << " "
              << p.ST1.V.get() << " " << p.B.get() << " " << p.VALS[1].get()
              << " " << p.X.get() << " " << p.S.get().c_str() << " "
              << p.S2.get().c_str() << " " << p.OUT.get().c_str() << std::endl;
    return 0;
}
`,
      });
      console.log(`ar[i]^ typing: ${stdout}`);
      expect(stdout).toBe("8 8 114 5 1 42 3 abc abcxy abcxyabc");
    });
  });
});
