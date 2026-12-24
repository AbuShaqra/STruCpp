// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Stores into and from enumerations, arithmetic of strict enumerations, empty
 * subranges, CASE labels outside the selector's type and selections of an
 * address beside an integer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, parseTestFile, analyzeTestFile } from "../../src/index.js";
import { resolveDialect } from "../../src/dialect.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const profile = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as { features: string[] };
type Options = Parameters<typeof compile>[1];
const TWINCAT: Options = {
  features: profile.features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const DEFAULT: Options = {};
const IEC3: Options = { dialect: "iec-3" };

const check = (
  source: string,
  options: Options,
): { errors: string[]; warnings: string[] } => {
  const result = compile(source, options);
  return {
    errors: result.errors.map((e) => e.message),
    warnings: result.warnings.map((w) => w.message),
  };
};

let dir = "";
let pchPath = "";
let runs = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enumstores-"));
  pchPath = createPCH(dir);
}, 120_000);
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});

/** The first `count` values of the program's `R`. */
function run(source: string, count: number, options: Options): string {
  const result = compile(source, {
    ...options,
    headerFileName: "generated.hpp",
  });
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `enumstores_${runs++}`,
    mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${count}; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
  }).trim();
}

describe("a selection of an address beside another value into a REF_TO", () => {
  const program = (body: string): string => `FUNCTION_BLOCK FB
VAR_INPUT r : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
TYPE S : STRUCT r : REF_TO INT; END_STRUCT END_TYPE
TYPE TR : REF_TO INT; END_TYPE
PROGRAM Main
VAR rd : REF_TO INT; ra : REF_TO ARRAY[0..1] OF INT; g : BOOL; x : INT; n : DINT; lw : LWORD; re : REAL;
f : FB; st : S; a : ARRAY[0..1] OF REF_TO INT; t : TR; v : ARRAY[0..1] OF INT; v3 : ARRAY[0..2] OF INT; END_VAR
${body}
END_PROGRAM
`;
  const INTEGER =
    "An integer is not a reference; a REF_TO takes REF(...), another reference or 0";

  it.each([
    "rd := SEL(g, ADR(x), n);",
    "rd := SEL(g, n, ADR(x));",
    "rd := SEL(g, ADR(x), 5);",
    "rd := MUX(1, ADR(x), ADR(x), n + 1);",
    "rd := SEL(g, ADR(x), SEL(g, ADR(x), n));",
    "f.r := SEL(g, ADR(x), n);",
    "st.r := SEL(g, ADR(x), n);",
    "a[0] := SEL(g, ADR(x), n);",
    "t := SEL(g, ADR(x), n);",
    "ra := SEL(g, ADR(v), n);",
  ])("refuses %s", (body) => {
    for (const options of [DEFAULT, TWINCAT]) {
      expect(check(program(body), options).errors).toEqual([INTEGER]);
    }
  });

  it("refuses a REAL and an ARRAY of other bounds, warns of an LWORD", () => {
    expect(check(program("rd := SEL(g, ADR(x), re);"), DEFAULT).errors).toEqual(
      [
        "Cannot assign REAL to REF_TO INT: a REF_TO takes REF(...), another reference or 0",
      ],
    );
    expect(
      check(program("ra := SEL(g, ADR(v), ADR(v3));"), DEFAULT).errors,
    ).toHaveLength(1);
    const wide = check(program("rd := SEL(g, ADR(x), lw);"), DEFAULT);
    expect(wide.errors).toEqual([]);
    expect(wide.warnings).toContain(INTEGER);
  });

  it.skipIf(!hasGpp)(
    "selects among addresses and 0",
    () => {
      expect(
        run(
          `PROGRAM Main
VAR R : ARRAY[0..3] OF INT; rd : REF_TO INT; ra : REF_TO ARRAY[0..1] OF INT; g : BOOL; x : INT := 7; y : INT := 8;
v : ARRAY[0..1] OF INT := [4, 5]; END_VAR
rd := SEL(g, ADR(x), 0); R[0] := rd^;
rd := MUX(1, NULL, ADR(y)); R[1] := rd^;
rd := SEL(g, ADR(x), SEL(g, ADR(y), 0)); R[2] := rd^;
ra := SEL(g, ADR(v), 0); R[3] := ra^[1];
END_PROGRAM
`,
          4,
          DEFAULT,
        ),
      ).toBe("7 8 7 5");
    },
    60_000,
  );
});

describe("an integer of more bits than an enumeration's base type", () => {
  const program = (
    body: string,
    vars = "",
  ): string => `TYPE EN : INT (A0, A1, A5 := 5); END_TYPE
TYPE EB : USINT (B0, B1); END_TYPE
TYPE S : STRUCT e : EN; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT e : EN; END_VAR
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT e : EN; END_VAR
F := TO_INT(e);
END_FUNCTION
VAR_GLOBAL CONSTANT KD : DINT := 5; END_VAR
PROGRAM Main
VAR e : EN; b : EB; i : INT; w : WORD; d : DINT; lw : LWORD; f1 : FB; s1 : S; a : ARRAY[0..1] OF EN; ${vars} END_VAR
${body}
END_PROGRAM
`;
  const NARROW = /Implicit narrowing conversion from \w+ to E[NB] \(U?S?INT\)/;

  it.each([
    "e := DINT#5;",
    "e := (DINT#5);",
    "e := d;",
    "e := d + 1;",
    "e := lw;",
    "b := i;",
    "b := INT#1;",
    "f1(e := DINT#5);",
    "f1.e := d;",
    "s1.e := DINT#5;",
    "a[0] := DINT#5;",
    "i := F(DINT#5);",
  ])("refuses %s in the TwinCAT set, warns by default", (body) => {
    const twincat = check(program(body), TWINCAT);
    expect(twincat.errors).toHaveLength(1);
    expect(twincat.errors[0]).toMatch(
      /^Cannot assign (DINT|INT|LWORD) to E[NB]: its base type U?S?INT is narrower/,
    );
    const standard = check(program(body), DEFAULT);
    expect(standard.errors).toEqual([]);
    expect(standard.warnings).toHaveLength(1);
    expect(standard.warnings[0]).toMatch(NARROW);
    expect(check(program(body), IEC3).errors).toHaveLength(1);
  });

  it("refuses initial values as assignments", () => {
    const vars =
      "x : EN := DINT#1; y : S := (e := DINT#1); z : ARRAY[0..1] OF EN := [DINT#1, 0];";
    expect(check(program("", vars), TWINCAT).errors).toHaveLength(3);
    expect(check(program("", vars), DEFAULT).errors).toEqual([]);
  });

  it("refuses an untyped constant the base type does not hold", () => {
    expect(check(program("e := 70000;"), TWINCAT).errors).toEqual([
      "Cannot store 70000 in EN: its base type INT does not hold it",
    ]);
    expect(check(program("e := 70000;"), DEFAULT)).toEqual({
      errors: [],
      warnings: [
        "The constant expression is 70000, outside INT (-32768..32767): it wraps",
      ],
    });
  });

  it("takes integers as wide as the base type and constants that fit", () => {
    const body =
      "e := 5; e := i; e := INT#5; e := w; e := KD; e := e + 1; e := i + 1; e := TO_INT(d); e := 16#FFFF; b := 1;";
    for (const options of [DEFAULT, TWINCAT]) {
      expect(check(program(body), options)).toEqual({
        errors: [],
        warnings: [],
      });
    }
  });
});

describe("an enumeration stored in a narrower integer", () => {
  const program = (
    body: string,
    vars = "",
  ): string => `TYPE EN : INT (A0, A1, A300 := 300); END_TYPE
TYPE S : STRUCT b : BYTE; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT b : BYTE; END_VAR
VAR_OUTPUT q : EN; END_VAR
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT b : BYTE; END_VAR
F := b;
END_FUNCTION
PROGRAM Main
VAR e : EN; by1 : BYTE; si : SINT; w : WORD; i : INT; d : DINT; f1 : FB; s1 : S; ${vars} END_VAR
${body}
END_PROGRAM
`;

  it.each([
    "by1 := e;",
    "si := e;",
    "by1 := A300;",
    "f1(b := e);",
    "f1.b := e;",
    "f1(q => by1);",
    "s1.b := e;",
    "i := F(e);",
  ])("refuses %s in the TwinCAT set, warns by default", (body) => {
    const twincat = check(program(body), TWINCAT);
    expect(twincat.errors).toHaveLength(1);
    expect(twincat.errors[0]).toMatch(
      /^Cannot assign EN to (BYTE|SINT): its base type INT is wider/,
    );
    const standard = check(program(body), DEFAULT);
    expect(standard.errors).toEqual([]);
    expect(standard.warnings).toHaveLength(1);
    expect(standard.warnings[0]).toMatch(
      /^Implicit narrowing conversion from EN \(INT\) to (BYTE|SINT)$/,
    );
    expect(check(program(body), IEC3).errors).toHaveLength(1);
  });

  it("warns of arithmetic, takes a value that fits and wider types", () => {
    const sum = check(program("by1 := e + 1;"), TWINCAT);
    expect(sum.errors).toEqual([]);
    expect(sum.warnings).toHaveLength(1);
    for (const options of [DEFAULT, TWINCAT]) {
      expect(
        check(
          program("by1 := A1; w := e; i := e; d := e; by1 := TO_BYTE(e);"),
          options,
        ),
      ).toEqual({ errors: [], warnings: [] });
    }
  });
});

describe("arithmetic with the values of a strict enumeration", () => {
  const program = (vars: string, body: string): string => `{attribute 'strict'}
TYPE ES : (S0, S1, S5 := 5); END_TYPE
TYPE EN : (N0, N1); END_TYPE
PROGRAM Main
VAR x : INT; ${vars} END_VAR
${body}
END_PROGRAM
`;
  const REFUSED = /cannot be applied to ES: with \{attribute 'strict'\}/;

  it.each([
    "y : INT := S1 + 1;",
    "y : INT := -S1;",
    "y : ES := S1 + 0;",
    "y : ARRAY[0..1] OF INT := [ES#S1 * 2, 0];",
  ])("refuses %s in an initial value", (vars) => {
    const { errors } = check(program(vars, ""), TWINCAT);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(REFUSED);
    expect(check(program(vars, ""), DEFAULT).errors).toEqual([]);
  });

  it("refuses it in the defaults of globals, STRUCT fields and TYPEs", () => {
    const source = `${program("t1 : T; s : S; k : INT := KG;", "x := g;")}
TYPE T : INT := S1 + 1; END_TYPE
TYPE S : STRUCT f : INT := S1 + 1; END_STRUCT END_TYPE
VAR_GLOBAL g : INT := S1 + 1; END_VAR
VAR_GLOBAL CONSTANT KG : INT := S1 * 2; END_VAR
`;
    const { errors } = check(source, TWINCAT);
    expect(errors).toHaveLength(4);
    for (const message of errors) expect(message).toMatch(REFUSED);
  });

  it("warns in a body and leaves other enumerations alone", () => {
    const body = check(program("", "x := S1 + 1;"), TWINCAT);
    expect(body.errors).toEqual([]);
    expect(body.warnings).toHaveLength(1);
    expect(body.warnings[0]).toMatch(REFUSED);
    expect(
      check(
        program("y : INT := N1 + 1; z : INT := S1;", "x := TO_INT(S1) + 1;"),
        TWINCAT,
      ),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe("a subrange whose upper bound is below its lower one", () => {
  const MESSAGE =
    "The upper bound 1 of a subrange is below its lower bound 4: it holds no value";

  it.each([
    "PROGRAM Main VAR i : INT(4..1); END_VAR END_PROGRAM",
    "TYPE T : INT(4..1); END_TYPE PROGRAM Main VAR i : T; END_VAR END_PROGRAM",
    "TYPE T : INT(4..1); END_TYPE PROGRAM Main VAR a : ARRAY[0..1] OF T; END_VAR END_PROGRAM",
    "TYPE U : INT(0..9); T : U(4..1); END_TYPE PROGRAM Main VAR i : T; END_VAR END_PROGRAM",
    "TYPE S : STRUCT i : INT(4..1); END_STRUCT END_TYPE PROGRAM Main VAR s1 : S; END_VAR END_PROGRAM",
    "VAR_GLOBAL CONSTANT K : INT := 4; END_VAR VAR_GLOBAL g : INT(K..K - 3); END_VAR PROGRAM Main END_PROGRAM",
  ])("%s", (source) => {
    expect(check(source, TWINCAT).errors).toEqual([MESSAGE]);
    expect(check(source, IEC3).errors).toEqual([MESSAGE]);
    expect(check(source, { strict: true }).errors).toEqual([MESSAGE]);
    expect(check(source, DEFAULT)).toEqual({ errors: [], warnings: [MESSAGE] });
  });

  it("keeps a subrange of one value", () => {
    const source = "PROGRAM Main VAR i : INT(4..4); END_VAR END_PROGRAM";
    expect(check(source, IEC3)).toEqual({ errors: [], warnings: [] });
  });
});

describe("a CASE label outside the selector's type", () => {
  const program = (body: string): string => `TYPE AL : SINT; END_TYPE
VAR_GLOBAL CONSTANT K : INT := 300; END_VAR
PROGRAM Main
VAR s : SINT := 44; al1 : AL; u : USINT := 200; i : INT := -1; d : DINT; w : WORD; x : INT; END_VAR
${body}
END_PROGRAM
`;

  it.each([
    ["CASE s OF INT#300: x := 1; END_CASE", "label 300", "SINT"],
    ["CASE s OF 300: x := 1; END_CASE", "label 300", "SINT"],
    ["CASE s OF K: x := 1; END_CASE", "label 300", "SINT"],
    ["CASE al1 OF 1, INT#200: x := 1; END_CASE", "label 200", "SINT"],
    ["CASE u OF INT#-5: x := 1; END_CASE", "label -5", "USINT"],
    ["CASE i OF WORD#16#FFFF: x := 1; END_CASE", "label 65535", "INT"],
  ])("warns of %s", (body, label, type) => {
    for (const options of [DEFAULT, TWINCAT, IEC3]) {
      expect(check(program(body), options)).toEqual({
        errors: [],
        warnings: [
          `CASE ${label} is outside ${type}, the type of the selector: it never matches`,
        ],
      });
    }
  });

  it("warns of a range bound and of a label of a 32-bit selector", () => {
    expect(
      check(program("CASE s OF INT#50..INT#300: x := 1; END_CASE"), DEFAULT)
        .warnings,
    ).toEqual([
      "CASE range bound 300 is outside SINT, the type of the selector",
    ]);
    expect(
      check(program("CASE d OF UDINT#4000000000: x := 1; END_CASE"), DEFAULT)
        .warnings,
    ).toEqual([
      "CASE label 4000000000 is outside DINT, the type of the selector: it never matches",
    ]);
  });

  it("refuses a REAL constant as a label of another type", () => {
    const source = `VAR_GLOBAL CONSTANT KR : REAL := 1.5; END_VAR
${program("CASE i OF KR: x := 1; END_CASE")}`;
    expect(check(source, DEFAULT)).toEqual({
      errors: [
        "CASE label of type REAL does not match the selector of type INT",
      ],
      warnings: [],
    });
  });

  it("leaves labels of the type and arithmetic selectors alone", () => {
    expect(
      check(
        program(`CASE s OF INT#44, -128, 127: x := 1; END_CASE
CASE w OF 16#FFFF: x := 1; END_CASE
CASE u + 100 OF 300: x := 1; END_CASE`),
        DEFAULT,
      ),
    ).toEqual({ errors: [], warnings: [] });
  });

  it.skipIf(!hasGpp)(
    "takes the branches the warnings name",
    () => {
      expect(
        run(
          `PROGRAM Main
VAR R : ARRAY[0..2] OF INT; s : SINT := 44; u : USINT := 200; END_VAR
CASE s OF INT#300: R[0] := 1; ELSE R[0] := 2; END_CASE
CASE s OF INT#300, INT#44: R[1] := 1; ELSE R[1] := 2; END_CASE
CASE u + 100 OF 300: R[2] := 1; ELSE R[2] := 2; END_CASE
END_PROGRAM
`,
          3,
          DEFAULT,
        ),
      ).toBe("2 1 1");
    },
    60_000,
  );
});

describe("the same checks in a test file", () => {
  it.each([
    ["VAR k : INT := S1 + 1; END_VAR", "Operator '+' cannot be applied to ES"],
    ["VAR q : INT(4..1); END_VAR", "The upper bound 1 of a subrange"],
    ["VAR e : EN; END_VAR e := DINT#1;", "Cannot assign DINT to EN"],
    ["VAR e : EN; b : BYTE; END_VAR b := e;", "Cannot assign EN to BYTE"],
    [
      "VAR rd : REF_TO INT; i : INT; END_VAR rd := SEL(TRUE, ADR(i), 5);",
      "An integer is not a reference",
    ],
  ])("refuses %s", (body, message) => {
    const source = compile(
      `{attribute 'strict'}
TYPE ES : (S0, S1); END_TYPE
TYPE EN : INT (A0, A1); END_TYPE
PROGRAM Main END_PROGRAM
`,
      { ...TWINCAT, isTestBuild: true },
    );
    expect(source.errors).toEqual([]);
    const parsed = parseTestFile(`TEST 't' ${body} END_TEST`, "t.st", TWINCAT);
    expect(parsed.errors).toEqual([]);
    const { errors } = analyzeTestFile(
      parsed.testFile!,
      source.symbolTables!,
      source.ast,
      resolveDialect(TWINCAT),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain(message);
  });
});
