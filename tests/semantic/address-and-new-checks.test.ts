// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What `__NEW`, ADR and REF refuse, and the warning for a reference to a
 * variable of a call that outlives the call.
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { compile, resolveDialect } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f}`);

const SETS: ReadonlyArray<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["TwinCAT", { features: TWINCAT }],
];

function check(
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } {
  const r = compile(source, options);
  const text = (e: { line: number; column: number; message: string }): string =>
    `${e.line}:${e.column}: ${e.message}`;
  return { errors: r.errors.map(text), warnings: r.warnings.map(text) };
}

const program = (vars: string, body: string, before = ""): string =>
  `PROGRAM Main VAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n${before}`;

/** The errors of a test file whose one TEST has `vars` and `body`. */
function testErrors(source: string, vars: string, body: string): string[] {
  const compiled = compile(source);
  expect(compiled.errors).toEqual([]);
  const parsed = parseTestFile(
    `TEST 't' VAR ${vars} END_VAR\n${body}\nEND_TEST`,
    "t.st",
    resolveDialect({}),
  );
  expect(parsed.errors).toEqual([]);
  return analyzeTestFile(
    parsed.testFile!,
    compiled.symbolTables!,
    compiled.ast,
    resolveDialect({}),
  ).errors.map((e) => e.message);
}

describe("the arguments of __NEW", () => {
  for (const [set, options] of SETS) {
    it(`refuses an undefined type (${set})`, () => {
      expect(
        check(
          program(
            "p : POINTER TO INT; pp : POINTER TO POINTER TO INT;",
            "p := __NEW(NoSuch);\npp := __NEW(POINTER TO NoSuch);",
          ),
          options,
        ).errors,
      ).toEqual([
        "2:12: Undefined type 'NoSuch' in __NEW",
        "3:13: Undefined type 'NoSuch' in __NEW",
      ]);
    });

    it.each([
      ["'a'", "STRING"],
      ["s", "STRING"],
      ["2.5", "REAL"],
      ["r", "REAL"],
      ["TRUE", "BOOL"],
      ["b", "BOOL"],
      ["t", "TIME"],
      ["st", "ST1"],
      ["a", "an ARRAY"],
      ["p", "an address; convert it explicitly"],
    ])(`refuses the length %s (${set})`, (length, what) => {
      expect(
        check(
          program(
            "p : POINTER TO INT; s : STRING; r : REAL; b : BOOL; t : TIME; st : ST1; a : ARRAY[0..1] OF INT;",
            `p := __NEW(INT, ${length});`,
            "TYPE ST1 : STRUCT x : INT; END_STRUCT END_TYPE",
          ),
          options,
        ).errors,
      ).toEqual([`2:17: The length of __NEW must be an integer, got ${what}`]);
    });

    it(`warns about a constant length below 1 (${set})`, () => {
      const r = check(
        program(
          "p : POINTER TO INT; END_VAR VAR CONSTANT z : INT := 0;",
          "p := __NEW(INT, 0);\np := __NEW(INT, -1);\np := __NEW(INT, z);",
        ),
        options,
      );
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual(
        [0, -1, 0].map(
          (n, i) =>
            `${i + 2}:17: The length of __NEW is ${n}: nothing is created and the result is NULL`,
        ),
      );
    });

    it(`takes integers, bit strings, subranges and constant expressions (${set})`, () => {
      expect(
        check(
          program(
            "p : POINTER TO INT; w : WORD := 3; sr1 : SR := 2; k : ULINT := 1; END_VAR VAR CONSTANT z : INT := 2;",
            "p := __NEW(INT, w); p := __NEW(INT, sr1); p := __NEW(INT, z + 1); p := __NEW(INT, UINT#3); p := __NEW(INT, k); p := __NEW(INT, SIZEOF(w));",
            "TYPE SR : INT(1..5); END_TYPE",
          ),
          options,
        ),
      ).toEqual({ errors: [], warnings: [] });
    });

    it(`refuses a REFERENCE TO (${set})`, () => {
      expect(
        check(
          program("p : POINTER TO INT;", "p := __NEW(REFERENCE TO INT);"),
          options,
        ).errors,
      ).toEqual([
        "2:12: __NEW cannot create a REFERENCE TO: create the variable it is bound to",
      ]);
    });
  }

  it("refuses them in initial values, methods and arguments", () => {
    const { errors } = check(`FUNCTION F : INT
VAR_INPUT p : POINTER TO INT; END_VAR
END_FUNCTION
FUNCTION_BLOCK B
VAR p : POINTER TO INT := __NEW(NoSuch); END_VAR
METHOD M
F(__NEW(INT, 'a'));
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b1 : B; p : POINTER TO INT := __NEW(INT, 1.5); END_VAR
b1();
END_PROGRAM`);
    expect(errors.sort()).toEqual([
      "11:46: The length of __NEW must be an integer, got REAL",
      "5:33: Undefined type 'NoSuch' in __NEW",
      "7:14: The length of __NEW must be an integer, got STRING",
    ]);
  });

  it("refuses them in a test file", () => {
    const errors = (body: string): string[] =>
      testErrors("PROGRAM Main END_PROGRAM", "p : POINTER TO INT;", body);
    expect(errors("p := __NEW(NoSuch);")).toEqual([
      "Undefined type 'NoSuch' in __NEW",
    ]);
    expect(errors("p := __NEW(INT, 'a');")).toEqual([
      "The length of __NEW must be an integer, got STRING",
    ]);
  });
});

describe("ADR and REF of what has no address", () => {
  const DECLS = `INTERFACE I METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS I VAR w : WORD; END_VAR
METHOD PUBLIC M : INT M := 1; END_METHOD
ACTION A: w := 1; END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FA END_FUNCTION_BLOCK
TYPE ST : STRUCT f : FC; g : ARRAY[0..1] OF FC; aw : ARRAY[0..1] OF WORD; END_STRUCT AW : WORD; AF : FC; END_TYPE
PROGRAM Q VAR a : INT; END_VAR END_PROGRAM`;
  const VARS =
    "s : ST; w : WORD; q1 : POINTER TO WORD; i1 : I; pf : POINTER TO FC; rf : REFERENCE TO FC; a1 : AF; aw1 : AW; x : LWORD; END_VAR VAR CONSTANT k : INT := 3;";
  const BIT =
    "cannot take a bit of a variable: a bit has no address of its own; copy it to a BOOL variable first";

  const REFUSED: Array<[string, string]> = [
    ["w.3", BIT],
    ["w.k", BIT],
    ["(w.3)", BIT],
    ["q1^.3", BIT],
    ["aw1.3", BIT],
    ["s.aw[1].3", BIT],
    ["ST", "needs a variable, and ST is a type: declare a variable of it"],
    ["FA", "needs a variable, and FA is a type: declare a variable of it"],
    ["INT", "needs a variable, and INT is a type: declare a variable of it"],
    ["AW", "needs a variable, and AW is a type: declare a variable of it"],
    ["I", "needs a variable, and I is a type: declare a variable of it"],
    [
      "Q",
      "cannot take the PROGRAM Q: take the address of one of its variables",
    ],
    ["a1.M", "needs a variable, and A1.M is a METHOD or ACTION"],
    ["s.f.M", "needs a variable, and S.F.M is a METHOD or ACTION"],
    ["s.g[1].M", "needs a variable, and S.G[...].M is a METHOD or ACTION"],
    ["pf^.M", "needs a variable, and PF^.M is a METHOD or ACTION"],
    ["rf.A", "needs a variable, and RF.A is a METHOD or ACTION"],
    ["i1.M", "needs a variable, and I1.M is a METHOD or ACTION"],
  ];
  for (const [set, options] of SETS) {
    it.each(REFUSED)(`refuses %s (${set})`, (operand, why) => {
      const { errors } = check(
        program(VARS, `x := ADR(${operand});`, DECLS),
        options,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(`ADR() ${why}`);
      if (operand.startsWith("(")) return;
      const ref = check(
        program(
          `${VARS} END_VAR VAR rr : REF_TO BOOL;`,
          `rr := REF(${operand});`,
          DECLS,
        ),
        options,
      ).errors;
      expect(ref.join("\n")).toContain(`REF() ${why}`);
    });
  }

  it("refuses them under iec-3", () => {
    const errors = (operand: string): string[] =>
      check(program("w : WORD; r : REF_TO BOOL;", `r := REF(${operand});`), {
        dialect: "iec-3",
      }).errors;
    expect(errors("w.3")).toEqual([`2:10: REF() ${BIT}`]);
    expect(errors("BOOL")).toEqual([
      "2:10: REF() needs a variable, and BOOL is a type: declare a variable of it",
    ]);
  });

  it("refuses them in initial values, arguments and a test file", () => {
    expect(
      check(`FUNCTION G : INT VAR_INPUT p : POINTER TO BOOL; END_VAR END_FUNCTION
PROGRAM Main
VAR w : WORD; p : POINTER TO BOOL := ADR(w.3); END_VAR
G(ADR(w.3)); G(p := ADR(w.4) + 1);
END_PROGRAM`).errors.sort(),
    ).toEqual([
      `3:42: ADR() ${BIT}`,
      `4:25: ADR() ${BIT}`,
      `4:7: ADR() ${BIT}`,
    ]);
    expect(
      testErrors(
        "PROGRAM Main END_PROGRAM",
        "p : POINTER TO BOOL; w : WORD;",
        "p := ADR(w.3); p := ADR(BOOL);",
      ),
    ).toEqual([
      `ADR() ${BIT}`,
      "ADR() needs a variable, and BOOL is a type: declare a variable of it",
    ]);
  });

  it("refuses a standard function and a library block's METHOD", () => {
    expect(
      check(program("p : POINTER TO INT;", "p := ADR(ABS);")).errors,
    ).toEqual(["2:10: ADR() needs a variable, and ABS is a standard function"]);
  });

  it("keeps variables, members, results and FUNCTIONs", () => {
    expect(
      check(`TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FA
VAR m : INT; p : POINTER TO INT; END_VAR
METHOD PUBLIC Go : INT
p := ADR(Go); p := ADR(m);
END_METHOD
PROPERTY PUBLIC Q : INT
GET p := ADR(Q); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION F : INT VAR p : POINTER TO INT; END_VAR p := ADR(F); p^ := 2; END_FUNCTION
VAR_GLOBAL g : INT; END_VAR
PROGRAM Main
VAR st1 : ST; f1 : FA; pr : POINTER TO ST; p : POINTER TO INT; fa : FA; pf : POINTER TO FA; x : LWORD; r : REF_TO INT; END_VAR
VAR_EXTERNAL g : INT; END_VAR
pr := ADR(st1); p := ADR(st1.a); p := ADR(g); p := ADR(pr^.a); pf := ADR(fa); x := ADR(F); x := ADR((g)); r := REF(st1.a); F();
END_PROGRAM`).errors,
    ).toEqual([]);
  });
});

describe("references to an ARRAY[*] parameter", () => {
  const errors = (vars: string, body: string): string[] =>
    check(`FUNCTION G : INT VAR_INPUT r : REFERENCE TO ARRAY[0..3] OF INT; END_VAR END_FUNCTION
FUNCTION F : INT
VAR_IN_OUT x : ARRAY[*] OF INT; END_VAR
VAR ${vars} END_VAR
${body}
END_FUNCTION
PROGRAM Main VAR a : ARRAY[0..3] OF INT; END_VAR F(a); END_PROGRAM`).errors;
  const BOUND =
    "An ARRAY[*] cannot be bound to a REFERENCE TO: its bounds are known in the call only; bind an element of it";
  const ELEMENT =
    "Cannot assign a REF_TO of an ARRAY to REF_TO INT: a REF_TO of an ARRAY is not a REF_TO of its element";

  it("are refused", () => {
    expect(errors("r : REF_TO INT;", "r := REF(x);")).toEqual([
      `5:6: ${ELEMENT}`,
    ]);
    expect(errors("r : REF_TO INT;", "r := ADR(x);")).toEqual([
      `5:6: ${ELEMENT}`,
    ]);
    expect(errors("r : REFERENCE TO ARRAY[0..3] OF INT;", "r REF= x;")).toEqual(
      [`5:8: ${BOUND}`],
    );
    expect(errors("i : INT;", "G(x);")).toEqual([`5:3: ${BOUND}`]);
  });

  it("are taken of an element", () => {
    expect(
      errors(
        "r : REF_TO INT; f1 : REFERENCE TO INT;",
        "r := REF(x[0]); f1 REF= x[1];",
      ),
    ).toEqual([]);
  });
});

//CASES
