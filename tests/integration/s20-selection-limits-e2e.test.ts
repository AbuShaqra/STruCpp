// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 27, built with g++ and run: a selection of pointers to an inline
 * ARRAY, dereferenced and indexed, reads and writes the selected element, and
 * a FUNCTION result of POINTER TO STRING selects beside `ADR(s)` of its length.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S20 item 27 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-lim-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(
    source: string,
    name: string,
    options: Parameters<typeof compile>[1] = {},
  ): string {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT << std::endl;
    return 0;
}
`,
    });
  }

  it("indexes a selected pointer to an inline ARRAY", () => {
    const out = run(
      `TYPE ST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
PROGRAM MAIN
VAR ai : ARRAY[0..3] OF INT := [1, 2, 3, 4]; bi : ARRAY[0..3] OF INT := [5, 6, 7, 8];
  pai : POINTER TO ARRAY[0..3] OF INT;
  m : ARRAY[1..2, 0..1] OF DINT := [11, 12, 13, 14];
  pm : POINTER TO ARRAY[1..2, 0..1] OF DINT;
  sa : ARRAY[0..1] OF ST; psa : POINTER TO ARRAY[0..1] OF ST;
  g : BOOL; k : INT; out : DINT; END_VAR
pai := ADR(bi); pm := ADR(m); sa[1].b := 70; psa := ADR(sa);
out := SEL(g, pai, ADR(ai))^[1];
out := out * 10 + MUX(1, ADR(ai), pai, ADR(ai))^[2];
SEL(TRUE, pai, ADR(ai))^[0] := 9;
out := out * 10 + ai[0];
out := out * 100 + SEL(g, pm, ADR(m))^[2, 1];
out := out + SEL(g, ADR(sa), psa)^[1].b;
k := 3;
out := out * 10 + SEL(FALSE, pai, ADR(ai))^[k];
out := out * 10 + SEL(TRUE, ADR(ai), pai)^[2];
END_PROGRAM`,
      "s20_sel_inline_array",
      { features: ["+call_result_access"] },
    );
    // bi[1] 6, bi[2] 7, ai[0] 9, m[2, 1] 14 + sa[1].b 70, bi[3] 8, bi[2] 7
    expect(out).toBe("6798487");
  });

  it.each([
    ["default", [] as string[], "32"],
    ["string_default_80", ["+string_default_80"], "32"],
  ])(
    "selects a FUNCTION's POINTER TO STRING beside ADR (%s)",
    (_mode, features, expected) => {
      const out = run(
        `FUNCTION FS : POINTER TO STRING
VAR_INPUT p : POINTER TO STRING; END_VAR
FS := p;
END_FUNCTION
PROGRAM MAIN
VAR s : STRING := 'abc'; s2 : STRING := 'xy'; ps : POINTER TO STRING; out : INT; END_VAR
ps := SEL(TRUE, FS(ADR(s2)), ADR(s));
out := LEN(ps^);
ps := SEL(FALSE, FS(ADR(s2)), ADR(s));
out := out * 10 + LEN(ps^);
END_PROGRAM`,
        `s20_sel_call_string_${features.length}`,
        { features },
      );
      expect(out).toBe(expected);
    },
  );

  it("selects a FUNCTION's POINTER TO STRING(80) beside ADR of a STRING(80)", () => {
    const out = run(
      `FUNCTION F80 : POINTER TO STRING(80)
VAR_INPUT p : POINTER TO STRING(80); END_VAR
F80 := p;
END_FUNCTION
PROGRAM MAIN
VAR s : STRING(80) := 'hello'; t : STRING(80) := 'ab'; ps : POINTER TO STRING(80); out : INT; END_VAR
ps := SEL(FALSE, F80(ADR(s)), ADR(t));
out := LEN(ps^);
ps := MUX(1, ADR(s), F80(ADR(t)));
out := out * 10 + LEN(ps^);
out := out * 10 + LEN(SEL(TRUE, F80(ADR(t)), ADR(s))^);
END_PROGRAM`,
      "s20_sel_call_string80",
      { features: ["+call_result_access"] },
    );
    expect(out).toBe("525");
  });
});
