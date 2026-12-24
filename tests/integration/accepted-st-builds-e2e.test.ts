// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Declarations the compiler accepted and gave C++ that g++ rejects: a type
 * named like a runtime wrapper, a UNION over aliases of STRING, an INTERFACE
 * listed twice, and a PROPERTY given in an initial value. A call of a constant,
 * variable or type in a default is refused instead.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;
const OPTIONS: Options = {
  headerFileName: "generated.hpp",
  features: ["+union"],
};

const errors = (source: string): string[] =>
  compile(source, OPTIONS).errors.map((e) => e.message);
const main = (vars: string, body = ""): string =>
  `PROGRAM Main
VAR ${vars} END_VAR
${body}
END_PROGRAM
`;
const property = (name: string, type: string, get: string, set: string) =>
  `PROPERTY ${name} : ${type}
${get === "" ? "" : `GET\n${get}\nEND_GET\n`}${set === "" ? "" : `SET\n${set}\nEND_SET\n`}END_PROPERTY
`;
const BLOCK = `TYPE ST : STRUCT a, b : INT; END_STRUCT END_TYPE
TYPE E : (E1, E2); END_TYPE
FUNCTION_BLOCK FA
VAR n : INT; r : ST; END_VAR
VAR_OUTPUT s : STRING; e0 : E; t : TIME; END_VAR
METHOD Me : INT
Me := 1;
END_METHOD
${property("Pr", "INT", "Pr := n;", "n := Pr * 2;")}${property("Pg", "INT", "Pg := n;", "")}${property("Ps", "STRING", "", "s := Ps;")}${property("Pe", "E", "", "e0 := Pe;")}${property("Pt", "TIME", "", "t := Pt;")}${property("Pst", "ST", "Pst := r;", "r := Pst;")}END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
END_FUNCTION_BLOCK
`;
const CONSTANTS = `VAR_GLOBAL CONSTANT K : INT := 16; END_VAR
VAR_GLOBAL v : INT; END_VAR
TYPE E : (E1, E2); END_TYPE
`;
const INTERFACES = `INTERFACE I_A
METHOD MA : INT
END_METHOD
END_INTERFACE
INTERFACE I_B EXTENDS I_A, i_a
METHOD MB : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I_B, I_B, I_A
METHOD MA : INT
MA := 5;
END_METHOD
METHOD MB : INT
MB := 6;
END_METHOD
END_FUNCTION_BLOCK
`;

describe("a call of no function in a default", () => {
  const refused = (name: string, what: string): string =>
    `Cannot call '${name}': it is ${what}, not a function or function block instance`;
  const noInstance = (name: string): string =>
    `Cannot call '${name}': a value of type 'INT' is not a function block instance`;

  it.each([
    ["K(3)", noInstance("K")],
    ["v(3)", noInstance("v")],
    ["E(1)", refused("E", "a type")],
    ["nofn(1)", "Undeclared function 'nofn'"],
  ])("refuses %s in a STRUCT field", (value, message) => {
    expect(
      errors(
        `${CONSTANTS}TYPE S : STRUCT a : INT := ${value}; END_STRUCT END_TYPE
${main("x : S;")}`,
      ),
    ).toEqual([message]);
  });

  it("refuses it in a TYPE's own default, used or not", () => {
    const type = `${CONSTANTS}TYPE T : INT := K(3); END_TYPE\n`;
    expect(errors(type + main("x : INT;"))).toEqual([noInstance("K")]);
    expect(errors(type + main("x, y : T;"))).toEqual([noInstance("K")]);
  });

  it("refuses a call of a type in a body and an initial value", () => {
    expect(
      errors(CONSTANTS + main("x : INT; y : INT := E(0);", "x := E(1);")),
    ).toEqual([refused("E", "a type"), refused("E", "a type")]);
  });

  it("takes a function named like a type", () => {
    expect(errors(main("t : TIME;", "t := TIME();"))).toEqual([]);
  });

  it("takes a standard function", () => {
    expect(
      errors(
        `${CONSTANTS}TYPE S : STRUCT a : INT := MAX(1, K); END_STRUCT END_TYPE
${main("x : S;")}`,
      ),
    ).toEqual([]);
  });
});

describe("a PROPERTY in an initial value", () => {
  it.each([
    ["Pg := 3", "Property 'Pg' of 'FB' is read-only (no SET accessor)."],
    ["Pr := 'abc'", "Cannot assign STRING to INT"],
    [
      "Me := 3",
      "'Me' of 'FB' is a METHOD or ACTION: an initial value cannot set it",
    ],
    ["Pst := (zz := 3)", "STRUCT 'ST' has no member 'zz'"],
  ])("refuses %s", (element, message) => {
    expect(errors(BLOCK + main(`f : FB := (${element});`))).toEqual([message]);
  });
});

describe.skipIf(!hasGpp)("accepted declarations build (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-builds-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    testName: string,
    source: string,
    outputs: string[],
    options: Options = {},
  ): string => {
    const result = compile(source, { ...OPTIONS, ...options });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${outputs.map((o) => `p.${o}`).join(' << " " << ')};
}
`,
    }).trim();
  };

  it("types named like a runtime wrapper", () => {
    expect(
      run(
        "wrappers",
        `TYPE ENUM : (N0, N1); END_TYPE
TYPE RAW : STRUCT a : INT := 4; e : ENUM := ENUM.N1; END_STRUCT END_TYPE
TYPE SUBRANGE : INT (0..9) := 7; END_TYPE
TYPE ITF : ARRAY[0..1] OF RAW; END_TYPE
TYPE INOUT : ENUM; END_TYPE
FUNCTION F : ENUM
VAR_INPUT e : ENUM; END_VAR
F := e;
END_FUNCTION
${main("e1 : ENUM; e2 : INOUT := ENUM.N1; r : RAW; s : SUBRANGE; a : ITF; ENUM_ : INT := 2; o1, o2, o3 : INT;", "e1 := F(e2); a[1].a := 8; o1 := TO_INT(e1) + TO_INT(r.e) * 10; o2 := r.a + s; o3 := a[1].a + a[0].a + ENUM_;")}`,
        ["O1", "O2", "O3"],
      ),
    ).toBe("11 11 14");
  });

  it("a library type named like a runtime wrapper", () => {
    const library = compileStlib(
      [
        {
          fileName: "lib.st",
          source: `TYPE ENUM : (N0, N1); END_TYPE
FUNCTION LF : ENUM
LF := ENUM.N1;
END_FUNCTION
`,
        },
      ],
      { name: "wraplib", version: "1.0.0", namespace: "wraplib" },
    );
    expect(library.errors).toEqual([]);
    expect(
      run(
        "wrapperlib",
        main("e : ENUM; o1 : INT;", "e := LF(); o1 := TO_INT(e);"),
        ["O1"],
        { libraries: [library.archive] },
      ),
    ).toBe("1");
  });

  it("a UNION over aliases of STRING and WSTRING", () => {
    expect(
      run(
        "unions",
        `TYPE T_S : STRING(20); END_TYPE
TYPE T_W : WSTRING(5); END_TYPE
TYPE A_S : ARRAY[0..1] OF T_S; END_TYPE
TYPE U : UNION a : T_S; w : ARRAY[0..1] OF T_W; s : A_S; b : ARRAY[0..41] OF BYTE; END_UNION END_TYPE
${main("u1 : U; t : T_S; o1, o2, o3, o4 : INT;", "u1.a := 'AB'; t := u1.a; o1 := LEN(t); o2 := BYTE_TO_INT(u1.b[1]); u1.s[1] := 'C'; o4 := BYTE_TO_INT(u1.b[21]); u1.w[1] := \"xyz\"; o3 := LEN(u1.w[1]);")}`,
        ["O1", "O2", "O3", "O4"],
      ),
    ).toBe("2 66 3 67");
  });

  it("an INTERFACE listed twice", () => {
    expect(
      run(
        "interfaces",
        INTERFACES +
          main(
            "f : FB; ia : I_A; ib : I_B; o1, o2 : INT;",
            "ib := f; ia := ib; o1 := ia.MA(); o2 := ib.MB();",
          ),
        ["O1", "O2"],
      ),
    ).toBe("5 6");
  });

  it("a PROPERTY given in an initial value runs its SET", () => {
    expect(
      run(
        "properties",
        `${BLOCK}FUNCTION_BLOCK FC
VAR f : FB := (Pr := 7); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := f.Pr;
END_FUNCTION_BLOCK
TYPE S : STRUCT g : FB := (Pr := 9, Pst := (b := 4)); END_STRUCT END_TYPE
VAR_GLOBAL gf : FB := (Pr := 5); END_VAR
${main(
  "f : FB := (Pr := 3, Ps := 'hey', Pe := E.E2, Pt := T#5ms); a : ARRAY[0..1] OF FB := [(Pr := 3), (Pr := 4)]; c : FC; s : S; r : ST; o1, o2, o3, o4, o5, o6, o7, o8 : INT;",
  "o1 := f.Pr; o2 := LEN(f.s) + TO_INT(f.e0) * 10; o3 := TO_INT(TIME_TO_DINT(f.t)); o4 := a[0].Pr * 10 + a[1].Pr; c(); o5 := c.o; o6 := s.g.Pr; r := s.g.Pst; o7 := r.b; o8 := gf.Pr;",
)}`,
        ["O1", "O2", "O3", "O4", "O5", "O6", "O7", "O8"],
      ),
    ).toBe("6 13 5 68 14 18 4 10");
  });
});
