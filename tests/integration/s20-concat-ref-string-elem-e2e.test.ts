// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A string literal beside a dereferenced array element (`ar[i]^` of an ARRAY
 * OF REF_TO STRING / WSTRING / POINTER TO STRING, inline, named or a STRUCT
 * field) is cast to the element's string type, not to the array type:
 * built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const PROGRAM = `TYPE TArr : ARRAY[0..2] OF REF_TO STRING(10); END_TYPE
TYPE TSt : STRUCT ar : ARRAY[0..2] OF REF_TO STRING(10); END_STRUCT END_TYPE
PROGRAM MAIN
VAR
  ar : ARRAY[0..2] OF REF_TO STRING(10);
  ap : ARRAY[0..2] OF REF_TO STRING;
  aw : ARRAY[0..2] OF REF_TO WSTRING(10);
  pa : ARRAY[0..2] OF POINTER TO STRING(10);
  a2 : ARRAY[0..2, 0..1] OF REF_TO STRING(10);
  na : TArr;
  st : TSt;
  s1 : STRING(10); sp : STRING; w1 : WSTRING(10); w : WSTRING(40);
  i : INT := 1;
  S1C, S2C, S3C, S4C, S5C, S6C, S7C, SW : STRING(40);
  N : DINT;
END_VAR
s1 := 'abc'; sp := 'xy'; w1 := "abc";
ar[1] := REF(s1); ap[1] := REF(sp); aw[1] := REF(w1); pa[1] := ADR(s1);
a2[1, 0] := REF(s1); na[1] := REF(s1); st.ar[1] := REF(s1);
S1C := CONCAT(ar[i]^, 'k');
S2C := CONCAT('k', ar[i]^, 'z');
S3C := CONCAT(ap[i]^, 'k');
S4C := CONCAT(pa[i]^, 'p');
S5C := CONCAT(a2[i, 0]^, '2');
S6C := CONCAT(na[i]^, 'n');
S7C := CONCAT(st.ar[i]^, 's');
w := CONCAT(aw[i]^, "w");
SW := WSTRING_TO_STRING(w);
N := FIND(ar[i]^, 'b') + 10 * FIND(pa[i]^, 'c') + 100 * FIND(aw[i]^, "c");
IF ar[i]^ = 'abc' AND na[i]^ = 'abc' AND st.ar[i]^ = 'abc' AND pa[i]^ = 'abc' THEN
  N := N + 1000;
END_IF;
END_PROGRAM`;

describeIfGpp(
  "S20: string literal beside a dereferenced array element e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-catref-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("casts the literal to the element's string type", () => {
      const result = compile(PROGRAM, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      expect(result.cppCode).not.toContain("IEC___INLINE_ARRAY_");
      expect(result.cppCode).not.toContain("IEC_TARR>");
      const vars = ["S1C", "S2C", "S3C", "S4C", "S5C", "S6C", "S7C", "SW"];
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_concat_ref_string_elem",
        mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout${vars.map((v) => ` << p.${v}.get().c_str() << " "`).join("")} << p.N.get() << std::endl;
    return 0;
}
`,
      });
      expect(out).toBe("abck kabcz xyk abcp abc2 abcn abcs abcw 1332");
    });
  },
);
