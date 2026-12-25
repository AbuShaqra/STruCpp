// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Access specifiers of GET and SET and of declarations, and the initial value `()` (g++). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const errors = (
  source: string,
  options: Parameters<typeof compile>[1] = TWINCAT_PROFILE,
): string[] => compile(source, options).errors.map((e) => e.message);

const BLOCK = `FUNCTION_BLOCK FB_A
VAR v : INT; END_VAR
PROPERTY PProt : INT GET PProt := v; END_GET SET PROTECTED VAR END_VAR v := PProt; END_SET END_PROPERTY
PROPERTY PPriv : INT GET PPriv := v; END_GET SET PRIVATE VAR END_VAR v := PPriv; END_SET END_PROPERTY
PROPERTY PInt : INT GET PInt := v; END_GET SET INTERNAL VAR END_VAR v := PInt; END_SET END_PROPERTY
PROPERTY GProt : INT GET PROTECTED GProt := v; END_GET SET v := GProt; END_SET END_PROPERTY
PROPERTY PROTECTED Wide : INT GET Wide := v; END_GET SET PUBLIC v := Wide; END_SET END_PROPERTY
METHOD Own : INT THIS^.PProt := 1; PPriv := GProt + 1; Own := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_A
METHOD Der : INT THIS^.PProt := 10; SUPER^.PProt := PProt + 5; Der := GProt + PPriv; END_METHOD
END_FUNCTION_BLOCK
`;
const main = (body: string): string => `PROGRAM Main
VAR a : FB_A; b : FB_B; n, r1, r2, r3, r4 : INT; END_VAR
${body}
END_PROGRAM
`;

describe("accessor_access_specifiers", () => {
  it.each([
    ["a.PProt := 5;", "PROTECTED SET", "PProt", "from 'PROGRAM'"],
    ["b.PProt := 5;", "PROTECTED SET", "PProt", "from 'PROGRAM'"],
    ["a.PPriv := 5;", "PRIVATE SET", "PPriv", "from outside 'FB_A'"],
    ["n := a.GProt;", "PROTECTED GET", "GProt", "from 'PROGRAM'"],
  ])("refuses %s", (body, what, name, where) => {
    expect(errors(BLOCK + main(body))).toEqual([
      `Cannot access ${what} of property '${name}' of 'FB_A' ${where}.`,
    ]);
  });

  it("keeps the PROPERTY's access for the accessor without one", () => {
    expect(errors(BLOCK + main("n := a.Wide;"))).toEqual([
      "Cannot access PROTECTED property 'Wide' of 'FB_A' from 'PROGRAM'.",
    ]);
  });

  it("refuses a PRIVATE SET in a derived block", () => {
    const source = BLOCK.replace("THIS^.PProt := 10;", "THIS^.PPriv := 10;");
    expect(errors(source + main("n := b.Der();"))).toEqual([
      "Cannot access PRIVATE SET of property 'PPriv' of 'FB_A' from outside 'FB_A'.",
    ]);
  });

  it("refuses an override with another access or of a PRIVATE accessor", () => {
    const accessor = (specifier: string): string =>
      `VAR v : INT; END_VAR PROPERTY P : INT GET P := 1; END_GET SET ${specifier} v := P; END_SET END_PROPERTY END_FUNCTION_BLOCK\n`;
    const pair = (base: string, own: string): string[] =>
      errors(
        `FUNCTION_BLOCK FB_X ${accessor(base)}FUNCTION_BLOCK FB_Y EXTENDS FB_X ${accessor(own).replace("VAR v : INT; END_VAR ", "")}PROGRAM Main VAR y : FB_Y; END_VAR y(); END_PROGRAM`,
      );
    expect(pair("PROTECTED", "PROTECTED")).toEqual([]);
    expect(pair("PROTECTED", "PUBLIC")).toEqual([
      "SET of property 'P' of FUNCTION_BLOCK 'FB_Y' is PUBLIC, the one of 'FB_X' it overrides is PROTECTED: give both the same access specifier",
    ]);
    expect(pair("PRIVATE", "PRIVATE")).toEqual([
      "SET of property 'P' of FUNCTION_BLOCK 'FB_Y' cannot override the one of 'FB_X', which is PRIVATE to it",
    ]);
  });

  it("wants the accessors of an INTERFACE PUBLIC, and only those", () => {
    const source = (set: string): string => `INTERFACE I_P
PROPERTY P : INT GET END_GET ${set} END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB_J IMPLEMENTS I_P
VAR v : INT; END_VAR
PROPERTY P : INT GET P := v; END_GET SET PROTECTED v := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR y : FB_J; END_VAR y(); END_PROGRAM`;
    expect(errors(source(""))).toEqual([]);
    expect(errors(source("SET END_SET"))).toEqual([
      "FUNCTION_BLOCK 'FB_J' implements 'I_P' but its SET of property 'P' is PROTECTED, an interface's is PUBLIC",
    ]);
  });

  it("needs the feature", () => {
    const source =
      "FUNCTION_BLOCK FB VAR v : INT; END_VAR PROPERTY P : INT GET P := v; END_GET SET PROTECTED v := P; END_SET END_PROPERTY END_FUNCTION_BLOCK PROGRAM Main VAR f : FB; END_VAR f(); END_PROGRAM";
    const refusal =
      "Access specifier PROTECTED of SET needs the feature accessor_access_specifiers";
    expect(errors(source, {})).toEqual([refusal]);
    expect(
      errors(source, {
        ...TWINCAT_PROFILE,
        features: ["-accessor_access_specifiers"],
      }),
    ).toEqual([`${refusal} (profiles: twincat3)`]);
    expect(errors(source, { dialect: "iec-3" })).toContain(refusal);
  });

  it("reads a variable named INTERNAL as the first word of a body", () => {
    expect(
      errors(
        "FUNCTION_BLOCK FB VAR internal : INT; END_VAR PROPERTY P : INT GET P := 1; END_GET SET internal := P; END_SET END_PROPERTY END_FUNCTION_BLOCK PROGRAM Main VAR f : FB; END_VAR f.P := 2; END_PROGRAM",
        {},
      ),
    ).toEqual([]);
  });

  it("keeps the access of each accessor in a library", () => {
    const library = compileStlib([{ source: BLOCK, fileName: "acc.st" }], {
      name: "acc",
      version: "1.0.0",
      namespace: "acc",
      ...TWINCAT_PROFILE,
    });
    expect(library.errors).toEqual([]);
    const use = (body: string): string[] =>
      errors(
        `FUNCTION_BLOCK FB_U EXTENDS FB_A METHOD M : INT PProt := 3; M := PProt; END_METHOD END_FUNCTION_BLOCK ${main(body).replace("b : FB_B", "b : FB_U")}`,
        { ...TWINCAT_PROFILE, libraries: [library.archive] },
      );
    expect(use("n := b.M() + a.PProt; a.Wide := 1; a.GProt := 2;")).toEqual([]);
    expect(use("a.PProt := 5;")).toEqual([
      "Cannot access PROTECTED SET of property 'PProt' of 'FB_A' from 'PROGRAM'.",
    ]);
    expect(use("a.PPriv := 5;")).toEqual([
      "Cannot access PRIVATE SET of property 'PPriv' of 'FB_A' from outside 'FB_A'.",
    ]);
    expect(use("n := a.GProt;")).toEqual([
      "Cannot access PROTECTED GET of property 'GProt' of 'FB_A' from 'PROGRAM'.",
    ]);
  });
});

const END = "PROGRAM Main VAR x : INT; END_VAR x := x + 1; END_PROGRAM";
const DECLARATIONS: Array<[string, (specifier: string) => string]> = [
  ["a PROGRAM", (s) => END.replace("PROGRAM", `PROGRAM ${s}`)],
  ["a FUNCTION", (s) => `FUNCTION ${s} F : INT F := 1; END_FUNCTION ${END}`],
  [
    "a FUNCTION_BLOCK",
    (s) =>
      `FUNCTION_BLOCK ${s} FB VAR a : INT; END_VAR END_FUNCTION_BLOCK ${END}`,
  ],
  ["an INTERFACE", (s) => `INTERFACE ${s} I_X END_INTERFACE ${END}`],
  ["a TYPE", (s) => `TYPE ${s} S : STRUCT a : INT; END_STRUCT END_TYPE ${END}`],
];

describe("access specifiers of declarations", () => {
  it.each(DECLARATIONS)("takes INTERNAL of %s in every set", (_, source) => {
    for (const options of [{}, TWINCAT_PROFILE, { dialect: "iec-3" }]) {
      expect(errors(source("INTERNAL"), options)).toEqual([]);
    }
  });

  it.each(DECLARATIONS)("pou_access_specifiers: %s", (what, source) => {
    for (const specifier of ["PUBLIC", "PRIVATE", "PROTECTED"]) {
      const refusal = `${specifier} of ${what} needs the feature pou_access_specifiers`;
      expect(errors(source(specifier))).toEqual([]);
      expect(errors(source(specifier), {})).toEqual([refusal]);
      expect(errors(source(specifier), { dialect: "iec-3" })).toEqual([
        refusal,
      ]);
    }
  });

  it("takes it before or after ABSTRACT, and a FUNCTION named INTERNAL", () => {
    for (const words of ["INTERNAL ABSTRACT", "ABSTRACT INTERNAL"]) {
      expect(errors(DECLARATIONS[2]![1](words))).toEqual([]);
    }
    expect(
      errors(
        "FUNCTION INTERNAL : INT INTERNAL := 3; END_FUNCTION PROGRAM Main VAR x : INT; END_VAR x := INTERNAL(); END_PROGRAM",
      ),
    ).toEqual([]);
  });
});

const INIT = `TYPE S1 : STRUCT a : INT := 5; END_STRUCT; S3 : STRUCT u : S1 := (); END_STRUCT END_TYPE
FUNCTION_BLOCK FB_C VAR v : INT := 7; END_VAR METHOD PUBLIC Get : INT Get := v; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB_C := (); x : S1 := (); y : ARRAY[0..1] OF S1 := [(), ()]; q : S3 := (u := ()); r1, r2, r3, r4 : INT; END_VAR
r1 := f.Get(); r2 := x.a; r3 := y[1].a; r4 := q.u.a;
END_PROGRAM
`;

describe("the initial value ()", () => {
  it("is refused where no STRUCT or block is initialised", () => {
    const declared = (type: string): string =>
      `PROGRAM Main VAR x : ${type} := (); END_VAR END_PROGRAM`;
    expect(errors(declared("INT"))).toHaveLength(1);
    expect(errors(declared("ARRAY[0..1] OF INT"))).toHaveLength(1);
    expect(
      errors(
        "TYPE S : STRUCT a : INT; END_STRUCT END_TYPE PROGRAM Main VAR x : S; END_VAR x := (); END_PROGRAM",
      ),
    ).toHaveLength(1);
  });

  it("needs empty_init_parens", () => {
    expect(errors(INIT, {})).toEqual([]);
    const refused = errors(INIT, { dialect: "iec-3" });
    expect(new Set(refused)).toEqual(
      new Set(["Empty init parentheses needs the feature empty_init_parens"]),
    );
  });
});

describe.skipIf(!hasGpp)("access specifiers and () in g++", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-access-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (source: string, testName: string): string => {
    const r = compile(source, {
      ...TWINCAT_PROFILE,
      headerFileName: "generated.hpp",
    });
    expect(r.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run();
std::cout << p.R1.get() << " " << p.R2.get() << " " << p.R3.get() << " " << p.R4.get(); }`,
    }).trim();
  };

  it("runs the accessors", () => {
    expect(
      run(
        BLOCK +
          main(
            "r1 := a.Own(); r2 := b.Der(); a.Wide := 8; r3 := a.PProt; a.GProt := 9; r4 := a.PPriv;",
          ),
        "accessors",
      ),
    ).toBe("2 30 8 9");
  });

  it("gives each member its default", () => {
    expect(run(INIT, "init")).toBe("7 5 5 5");
  });
});

describe("accessors from different levels of a block", () => {
  const messages = (source: string, options = TWINCAT_PROFILE): string[] =>
    compile(source, options).errors.map((e) => e.message);
  const BASE = `FUNCTION_BLOCK FB_A
VAR v : INT; END_VAR
PROPERTY P : INT GET P := v; END_GET SET PROTECTED v := P; END_SET END_PROPERTY
PROPERTY G : INT GET PROTECTED G := v; END_GET SET v := G; END_SET END_PROPERTY
PROPERTY PROTECTED W : INT GET W := v; END_GET SET PUBLIC v := W; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;
  const GETTER =
    "PROPERTY P : INT GET P := 7; END_GET END_PROPERTY END_FUNCTION_BLOCK\n";
  const ITF = `INTERFACE I_P PROPERTY P : INT GET END_GET SET END_SET END_PROPERTY END_INTERFACE
INTERFACE I_W PROPERTY W : INT SET END_SET END_PROPERTY END_INTERFACE
`;
  const main = (type: string, body: string): string =>
    `PROGRAM Main VAR a : ${type}; n : INT; END_VAR ${body} END_PROGRAM`;

  it("each keep the access of their own level", () => {
    const derived = `${BASE}FUNCTION_BLOCK FB_B EXTENDS FB_A ${GETTER}`;
    expect(messages(derived + main("FB_B", "a.P := 5;"))).toEqual([
      "Cannot access PROTECTED SET of property 'P' of 'FB_A' from 'PROGRAM'.",
    ]);
    expect(messages(derived + main("FB_B", "n := a.P;"))).toEqual([]);
    const reader = `${BASE}FUNCTION_BLOCK FB_B EXTENDS FB_A PROPERTY PROTECTED W : INT GET W := 1; END_GET END_PROPERTY END_FUNCTION_BLOCK `;
    expect(messages(reader + main("FB_B", "a.W := 3;"))).toEqual([]);
    expect(messages(reader + main("FB_B", "n := a.W;"))).toEqual([
      "Cannot access PROTECTED property 'W' of 'FB_B' from 'PROGRAM'.",
    ]);
  });

  it("provide an INTERFACE's accessors, each PUBLIC", () => {
    expect(
      messages(
        `${ITF}${BASE}FUNCTION_BLOCK FB_B EXTENDS FB_A IMPLEMENTS I_P ${GETTER}`,
      ),
    ).toEqual([
      "FUNCTION_BLOCK 'FB_B' implements 'I_P' but its SET of property 'P' is PROTECTED, an interface's is PUBLIC",
    ]);
    // Only the SET is asked for
    for (const own of [
      "",
      "PROPERTY W : INT GET PROTECTED W := 1; END_GET END_PROPERTY",
    ]) {
      expect(
        messages(
          `${ITF}${BASE}FUNCTION_BLOCK FB_B EXTENDS FB_A IMPLEMENTS I_W ${own} END_FUNCTION_BLOCK`,
        ),
      ).toEqual([]);
    }
  });

  it("are checked for a bare name in a block that declares the other one", () => {
    const source = (body: string): string =>
      `FUNCTION_BLOCK FB_A VAR v : INT; END_VAR
PROPERTY P : INT GET P := v; END_GET SET PRIVATE v := P; END_SET END_PROPERTY
PROPERTY W : WORD GET W := 1; END_GET SET PRIVATE v := 2; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_A PROPERTY P : INT GET P := 2; END_GET END_PROPERTY
METHOD PUBLIC N ${body} END_METHOD END_FUNCTION_BLOCK`;
    const refused = (name: string): string =>
      `Cannot access PRIVATE SET of property '${name}' of 'FB_A' from outside 'FB_A'.`;
    expect(messages(source("v := P;"))).toEqual([]);
    expect(messages(source("P := 1;"))).toEqual([refused("P")]);
    expect(messages(source("W.1 := TRUE;"))).toEqual([refused("W")]);
  });

  it("leave an enumeration, a PROGRAM and a nearer variable of the name alone", () => {
    const base = (name: string, type: string): string =>
      `FUNCTION_BLOCK FB_A VAR v : ${type}; END_VAR
PROPERTY PRIVATE ${name} : ${type} GET ${name} := v; END_GET END_PROPERTY END_FUNCTION_BLOCK `;
    expect(
      messages(
        `TYPE Mode : (m1 := 1, m2 := 2); END_TYPE ${base("Mode", "Mode")}
FUNCTION_BLOCK FB_B EXTENDS FB_A VAR x : Mode := Mode.m2; r : INT; END_VAR
IF x = Mode.m2 THEN x := Mode#m1; END_IF CASE x OF Mode.m1: r := 5; END_CASE END_FUNCTION_BLOCK`,
      ),
    ).toEqual([]);
    expect(
      messages(
        `${base("P", "INT")}FUNCTION_BLOCK FB_M EXTENDS FB_A VAR P : ARRAY[0..3] OF INT; END_VAR P[1] := 3; END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_M VAR r : INT; END_VAR r := P[1]; END_FUNCTION_BLOCK`,
      ),
    ).toEqual([]);
    expect(
      messages(
        `${base("P", "INT")}FUNCTION_BLOCK FB_M EXTENDS FB_A VAR P : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B EXTENDS FB_M VAR r : INT; END_VAR r := P; END_FUNCTION_BLOCK`,
      ),
    ).toEqual([]);
    expect(
      messages(
        `${base("Prg", "INT")}FUNCTION_BLOCK FB_B EXTENDS FB_A VAR r : INT; END_VAR r := Prg.z; END_FUNCTION_BLOCK
PROGRAM Prg VAR_OUTPUT z : INT; END_VAR z := 1; END_PROGRAM PROGRAM MAIN VAR f : FB_B; END_VAR f(); END_PROGRAM`,
      ),
    ).toHaveLength(1);
  });

  it("an instance initializer runs SET", () => {
    expect(messages(BASE + main("FB_A := (P := 1)", ""))).toEqual([
      "Cannot access PROTECTED SET of property 'P' of 'FB_A' from 'PROGRAM'.",
    ]);
    expect(messages(BASE + main("FB_A := (G := 1)", ""))).toEqual([]);
  });
});

describe("the name INTERNAL and '()' beside the new forms", () => {
  it.each([
    "PROGRAM INTERNAL ACTION A1 : ; END_ACTION END_PROGRAM",
    "FUNCTION_BLOCK INTERNAL lbl: ; END_FUNCTION_BLOCK",
    "FUNCTION_BLOCK INTERNAL ACTION A1 : ; END_ACTION END_FUNCTION_BLOCK",
    "FUNCTION_BLOCK FB VAR INTERNAL : BOOL; END_VAR PROPERTY P : BOOL SET INTERNAL S= P; END_SET END_PROPERTY END_FUNCTION_BLOCK",
    "VAR_GLOBAL gb : BOOL; END_VAR FUNCTION_BLOCK INTERNAL gb S= TRUE; END_FUNCTION_BLOCK",
  ])("%s", (source) => {
    expect(compile(source, {}).errors).toEqual([]);
  });

  it("has one error for a constant repeat count", () => {
    const found = compile(
      "TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE PROGRAM MAIN VAR CONSTANT N : INT := 2; END_VAR VAR s : ARRAY[0..1] OF ST := [N((a := 1))]; END_VAR ; END_PROGRAM",
      TWINCAT_PROFILE,
    ).errors.map((e) => e.message);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("'N' cannot be a repeat count");
  });

  it.each([
    "1 + ()",
    "-()",
    "1 + (a := 2)",
    "2 * (1 + ())",
    "ABS(())",
    "SEL(TRUE, (), (x := 1))",
  ])("%s is no initial value", (value) => {
    const { errors } = compile(
      `PROGRAM Main VAR n : INT := ${value}; END_VAR END_PROGRAM`,
      TWINCAT_PROFILE,
    );
    expect(errors.map((e) => e.message)).toContain(
      "A structure initializer '(NAME := value, ...)' is a whole initial value, not an operand, argument or index.",
    );
  });
});
