// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: pointers a METHOD, PROPERTY or FUNCTION returns, dereferenced and
 * compared, and pointers to different types selected and assigned.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const DECLARATIONS = `TYPE PI : POINTER TO INT; END_TYPE
TYPE PJ : PI; END_TYPE
TYPE SS : STRUCT a : INT := 5; p : POINTER TO INT; END_STRUCT END_TYPE
TYPE PS : POINTER TO SS; END_TYPE
TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
VAR_GLOBAL gi : INT := 7; gs : SS; ga : ARRAY[0..1] OF INT := [3, 4]; gr : REAL := 1; END_VAR
FUNCTION GetA : PJ
GetA := ADR(gi);
END_FUNCTION
FUNCTION GetArr : PA
GetArr := ADR(ga);
END_FUNCTION
FUNCTION_BLOCK FB
METHOD M : PI
M := ADR(gi);
END_METHOD
METHOD GetS : PS
GetS := ADR(gs);
END_METHOD
METHOD None : POINTER TO SS
None := 0;
END_METHOD
PROPERTY P : POINTER TO INT
GET
P := ADR(gi);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;
const VARIABLES = `f : FB; p : POINTER TO INT; pr : POINTER TO REAL; b : BOOL; i : INT := 9; s : SS;`;

describe("pointer results in the checker", () => {
  const check = (body: string, options: Parameters<typeof compile>[1] = {}) =>
    compile(
      `${DECLARATIONS}PROGRAM Main\nVAR ${VARIABLES} END_VAR\n${body}\nEND_PROGRAM\n`,
      options,
    );

  it.each(["p := pr;", "s.p := pr;", "p := f.GetS();"])(
    "assigns a pointer to another type without a warning: %s",
    (body) => {
      const { errors, warnings } = check(body);
      expect(errors).toEqual([]);
      expect(warnings.filter((w) => /onversion/.test(w.message))).toEqual([]);
    },
  );

  it.each([
    ["without the feature", {}],
    [
      "under --strict",
      { strict: true, features: ["+mixed_pointer_selection"] },
    ],
    ["under iec-3", { dialect: "iec-3", features: ["+pointer_to"] }],
  ])("refuses a selection of pointers to different types %s", (_, options) => {
    const { errors } = check("p := SEL(b, p, pr);", options);
    expect(errors.map((e) => e.message)).toContain(
      "'SEL' mixes POINTER TO INT and POINTER TO REAL; a selection takes one type",
    );
  });

  it("selects pointers to different types with the feature", () => {
    const { errors } = check("p := SEL(b, p, pr);", {
      features: ["+mixed_pointer_selection"],
    });
    expect(errors).toEqual([]);
  });
});

describe.skipIf(!hasGpp)("pointer results — g++ e2e", () => {
  let dir: string;
  let pchPath: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ptrresult-"));
    pchPath = createPCH(dir);
  }, 120_000);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("dereferences, compares and selects them", () => {
    const result = compile(
      `${DECLARATIONS}PROGRAM Main
VAR r : ARRAY[0..12] OF INT; ${VARIABLES} END_VAR
r[0] := GetA()^; r[1] := f.M()^; r[2] := f.GetS()^.a; r[3] := GetArr()^[1];
p := ADR(gi); pr := ADR(i);
p := SEL(TRUE, p, pr); r[4] := p^;
p := SEL(FALSE, ADR(gi), pr); r[5] := p^;
p := MUX(1, p, pr); r[6] := p^;
r[7] := BOOL_TO_INT(f.GetS() = 0); r[8] := BOOL_TO_INT(f.None() = 0);
r[9] := BOOL_TO_INT(f.GetS() <> ADR(gs)); r[10] := BOOL_TO_INT(0 <> f.GetS());
r[11] := BOOL_TO_INT(f.P = ADR(gi)); r[12] := BOOL_TO_INT(f.GetS() = f.P);
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        features: ["+call_result_access", "+mixed_pointer_selection"],
      },
    );
    expect(result.errors).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir: dir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "pointer_results",
        mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < 13; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
      }).trim(),
    ).toBe("7 7 5 4 9 7 9 0 1 0 1 1 0");
  }, 120_000);
});
