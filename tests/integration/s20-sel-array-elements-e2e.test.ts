// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: SEL/MUX of ARRAYs whose elements are STRINGs of one length (STRING
 * beside STRING(254) included) or pointers and references to one target,
 * inline and named alike, builds and selects the right ARRAY (item 83
 * refuses only the element types that differ).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE AS10 : ARRAY[0..2] OF STRING(10); END_TYPE
TYPE ASD : ARRAY[0..2] OF STRING; END_TYPE
TYPE API : ARRAY[0..2] OF POINTER TO INT; END_TYPE
TYPE ARI : ARRAY[0..2] OF REF_TO INT; END_TYPE
TYPE APL : API; END_TYPE
TYPE ST : STRUCT a : ARRAY[0..2] OF STRING(10); END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT L : INT := 10; END_VAR
PROGRAM Main
VAR k : INT := 2; s : ST;
  as10 : ARRAY[0..2] OF STRING(10) := ['a', 'bb', 'ccc'];
  as10b : ARRAY[0..2] OF STRING(10) := ['dddd', 'eeeee', 'ffffff'];
  na10 : AS10 := ['g', 'hh', 'iii'];
  il : ARRAY[0..2] OF STRING(L) := ['jjjjjjj', 'k', 'll'];
  isd : ARRAY[0..2] OF STRING := ['m', 'nn', 'ooo'];
  is254 : ARRAY[0..2] OF STRING(254) := ['pppp', 'q', 'rr'];
  nad : ASD := ['sssss', 't', 'uu'];
  iwd : ARRAY[0..2] OF WSTRING := ["v", "ww", "xxx"];
  iw254 : ARRAY[0..2] OF WSTRING(254) := ["yyyy", "z", "zz"];
  x : INT := 11; y : INT := 22; z : INT := 33;
  ipi : ARRAY[0..2] OF POINTER TO INT; npi : API; npl : APL;
  iri : ARRAY[0..2] OF REF_TO INT; nri : ARI;
  r : ARRAY[1..12] OF INT; t10 : ARRAY[0..2] OF STRING(10); td : ASD;
  tw : ARRAY[0..2] OF WSTRING; tp : API; tr : ARRAY[0..2] OF REF_TO INT;
END_VAR
s.a := as10b;
ipi[0] := ADR(x); npi[0] := ADR(y); npl[0] := ADR(z);
iri[1] := REF(x); nri[1] := REF(y);
t10 := SEL(TRUE, as10, as10b); r[1] := LEN(t10[0]);
t10 := SEL(FALSE, na10, as10); r[2] := LEN(t10[2]);
t10 := SEL(TRUE, il, as10); r[3] := LEN(t10[0]);
t10 := MUX(k, as10, na10, s.a); r[4] := LEN(t10[2]);
td := SEL(TRUE, isd, is254); r[5] := LEN(td[0]);
td := SEL(FALSE, nad, isd); r[6] := LEN(td[0]);
tw := SEL(TRUE, iwd, iw254); r[7] := LEN(tw[0]);
tp := SEL(TRUE, ipi, npi); r[8] := tp[0]^;
tp := SEL(FALSE, npl, ipi); r[9] := tp[0]^;
tp := MUX(k, ipi, npi, npl); r[10] := tp[0]^;
tr := SEL(TRUE, nri, iri); r[11] := tr[1]^;
tr := SEL(FALSE, iri, nri); r[12] := tr[1]^;
END_PROGRAM`;

describe("S20 item 83: SEL/MUX of ARRAYs of STRINGs and pointers", () => {
  it.each([false, true])(
    "accepts elements of one C++ type (strict %s)",
    (strict) => {
      expect(compile(SOURCE, { strict }).errors).toEqual([]);
    },
  );

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-selelem-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it.each([false, true])("selects the right ARRAY (strict %s)", (strict) => {
      const result = compile(SOURCE, {
        headerFileName: "generated.hpp",
        strict,
      });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `s20_sel_array_elements_${strict ? "strict" : "default"}`,
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 12; ++i) std::cout << m.R[i].get() << " ";
    std::cout << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("4 3 1 6 4 5 4 22 33 33 11 11");
    });
  });
});
