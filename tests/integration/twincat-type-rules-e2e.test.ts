// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: addresses of constants (constant_addresses), enumerations bound to
 * in/outs of another enumeration (enum_conversions), integers stored in
 * enumerations, and values that are no address stored in a POINTER TO.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = [
  "+constant_addresses",
  "+enum_conversions",
  "+integer_into_pointer",
  "+union",
];
const DECLARATIONS = `TYPE S1 : STRUCT a : INT := 3; b : INT := 8; END_STRUCT END_TYPE
TYPE E1 : INT (A0, A1, A2); END_TYPE
TYPE E2 : INT (B0, B1, B2); END_TYPE
TYPE E3 : DINT (C0, C1); END_TYPE
VAR_GLOBAL CONSTANT KI : INT := 4; KD : DINT := 8; KA : ARRAY[0..2] OF INT := [1, 2, 9]; KS : S1 := (a := 3, b := 8); KT : STRING(5) := 'hello'; END_VAR
FUNCTION FE : INT
VAR_IN_OUT x : E1; END_VAR
FE := x; x := E1.A2;
END_FUNCTION
FUNCTION_BLOCK BE
VAR_IN_OUT x : E1; END_VAR
VAR o : INT; END_VAR
METHOD M : INT
VAR_IN_OUT y : E1; END_VAR
M := y; y := E1.A0;
END_METHOD
o := x; x := E1.A2;
END_FUNCTION_BLOCK
`;
const VARIABLES = `p : POINTER TO INT; pt : POINTER TO STRING(5); d : INT; i : INT; di : DINT; w : WORD; l : LWORD; x : REAL; b : BOOL;
e1 : E1; e2 : E2 := E2.B1; e3 : E3; a : ARRAY[0..2] OF E2; f : BE;`;
const program = (body: string, variables = VARIABLES): string =>
  `${DECLARATIONS}PROGRAM Main
VAR r : ARRAY[0..15] OF INT; ${variables} END_VAR
${body}
END_PROGRAM
`;
type Options = Parameters<typeof compile>[1];
const check = (
  body: string,
  options: Options = { features: FEATURES },
): { errors: string[]; warnings: string[] } => {
  const { errors, warnings } = compile(program(body), options);
  return {
    errors: errors.map((e) => e.message),
    warnings: warnings.map((w) => w.message),
  };
};

describe("TwinCAT type rules in the checker", () => {
  it.each(["p := ADR(KI);", "p := ADR(KA[1]);", "p := ADR(KS.b);"])(
    "takes the address of a constant with constant_addresses only: %s",
    (body) => {
      expect(check(body)).toEqual({ errors: [], warnings: [] });
      const refused = expect.stringMatching(
        /^ADR\(\) cannot take the constant/,
      );
      expect(check(body, {}).errors).toEqual([refused]);
      expect(check(body, { dialect: "iec-3" }).errors).toContainEqual(refused);
      expect(
        check(body, { features: FEATURES, strict: true }).errors,
      ).toContainEqual(refused);
    },
  );

  it("refuses the address of a literal or a computed value", () => {
    for (const body of ["p := ADR(5);", "p := ADR(KI + 1);"]) {
      expect(check(body).errors, body).toHaveLength(1);
    }
  });

  it("binds an enumeration to an in/out of another of its base type with enum_conversions only", () => {
    const refused = "Cannot assign E2 to parameter 'x' of type E1";
    expect(check("d := FE(e2);")).toEqual({
      errors: [],
      warnings: [
        "VAR_IN_OUT 'x' of type E1 is bound to a variable of type E2; the two have the same storage, so it is bound by reference",
      ],
    });
    expect(check("d := FE(e2);", {}).errors).toEqual([refused]);
    expect(check("d := FE(e2);", { dialect: "iec-3" }).errors).toContain(
      refused,
    );
    expect(check("d := FE(e3);").errors).toEqual([
      "Cannot assign E3 to parameter 'x' of type E1",
    ]);
  });

  it("refuses an integer an enumeration's base type cannot hold", () => {
    const narrower = (from: string, to: string, base: string): string[] => [
      `Cannot assign ${from} to ${to}: its base type ${base} is narrower; convert the value first, for example with TO_${base}`,
    ];
    expect(check("e1 := di;").errors).toEqual(narrower("DINT", "E1", "INT"));
    expect(check("e3 := l;").errors).toEqual(narrower("LWORD", "E3", "DINT"));
    expect(check("e1 := 70000;").errors).toEqual([
      "Cannot store 70000 in E1: its base type INT does not hold it",
    ]);
    for (const body of ["e1 := i;", "e1 := w;", "e3 := di;", "e1 := 2;"]) {
      expect(check(body), body).toEqual({ errors: [], warnings: [] });
    }
  });

  it.each([
    ["p := x;", "REAL"],
    ["p := 2.5;", "REAL"],
    ["p := b;", "BOOL"],
    ["p := TRUE;", "BOOL"],
    ["p := SEL(b, ADR(i), x);", "REAL"],
  ])("refuses a REAL or BOOL in a POINTER TO: %s", (body, type) => {
    for (const options of [{ features: FEATURES }, {}]) {
      expect(check(body, options).errors).toEqual([
        `A ${type} is not an address; a POINTER TO takes ADR(...), another pointer or 0`,
      ]);
    }
  });

  it("judges constants in a POINTER TO as TwinCAT does", () => {
    const taken = ["DINT#12 / 2", "TO_DINT(5)", "SHL(DINT#1, 3)", "SIZEOF(i)"];
    for (const value of [...taken, "KD", "KI"]) {
      expect(check(`p := ${value};`).errors, value).toEqual([]);
      expect(check(`p := ${value};`, {}).errors, value).toHaveLength(1);
    }
    for (const value of ["KD + 1", "-KD", "SEL(b, ADR(i), di)"]) {
      expect(check(`p := ${value};`).errors, value).toEqual([
        "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0",
      ]);
    }
  });
});

describe.skipIf(!hasGpp)("TwinCAT type rules at run time", () => {
  let dir = "";
  let pchPath = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-type-rules-"));
    pchPath = createPCH(dir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reads constants through pointers and copies enumerations back", () => {
    const result = compile(
      program(
        `p := ADR(KI); r[0] := p^; p := ADR(KA[2]); r[1] := p^; p := ADR(KS.b); r[2] := p^;
pt := ADR(KT); r[3] := LEN(pt^); r[4] := FL(); r[5] := q^;
r[6] := FE(e2); r[7] := e2; d := FE(u.e); r[8] := u.e; d := FE(a[1]); r[9] := a[1];
r[10] := f.M(a[1]); r[11] := a[1]; f(x := e2); r[12] := f.o; f(x := a[2]); r[13] := f.o; r[14] := a[2];`,
        `${VARIABLES} u : U1; q : POINTER TO INT := ADR(KA[1]);`,
      ).concat(`TYPE U1 : UNION e : E2; w : WORD; END_UNION END_TYPE
FUNCTION FL : INT
VAR CONSTANT K : INT := 6; END_VAR
VAR p : POINTER TO INT; END_VAR
p := ADR(K); FL := p^;
END_FUNCTION
`),
      { headerFileName: "generated.hpp", features: FEATURES },
    );
    expect(result.errors).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir: dir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "type_rules",
        mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < 15; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
      }).trim(),
    ).toBe("4 9 8 5 6 2 1 2 2 2 2 0 2 0 2");
  }, 120_000);
});
