// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 106: ARRAY mistakes g++ caught first: the initializer of a 2D or 3D
 * ARRAY of arrays, a member of an ARRAY, a call of a value that is no block,
 * and a VAR_EXTERNAL whose reference levels are not its global's.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const errorsOf = (source: string, libraries: StlibArchive[] = []): string[] =>
  compile(source, { libraries }).errors.map((e) => e.message);

const TYPES = `TYPE
R : ARRAY[0..1] OF INT;
RP : ARRAY[0..1] OF POINTER TO INT;
E : (A1, A2);
S : STRUCT v : INT; f : ARRAY[0..1] OF INT; END_STRUCT;
H : STRUCT g : ARRAY[0..1, 0..1] OF R; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT x : INT; END_VAR
END_FUNCTION_BLOCK
`;

const declared = (decl: string): string[] =>
  errorsOf(`${TYPES}PROGRAM MAIN\nVAR ${decl} END_VAR\nEND_PROGRAM`);

const SINGLE =
  "gives a single value for an element that is itself an array. Write each element's values as a list of their own: [[...], [...]].";

describe("S20 item 106: initializers of an ARRAY of arrays", () => {
  it.each([
    "ARRAY[0..1, 0..1] OF R := [[[1,2],[3,4]],[[5,6],[7,8]]]",
    "ARRAY[0..1, 0..1] OF R := [[1,2],[3,4],[5,6],[7,8]]",
    "ARRAY[0..1, 0..1] OF R := [4([1,2])]",
    "ARRAY[0..1, 0..1] OF ARRAY[0..1, 0..1] OF INT := [[[[1,2],[3,4]]]]",
    "ARRAY[0..1, 0..1] OF ARRAY[0..1, 0..1] OF INT := [[[1,2],[3,4]]]",
    "ARRAY[0..1, 0..1, 0..1] OF R := [[[[1,2]]]]",
    "ARRAY[0..1, 0..1, 0..1, 0..1] OF R := [[[[[1,2]]]]]",
    "ARRAY[0..1] OF RP := [[NULL, NULL]]",
    "ARRAY[0..1] OF POINTER TO R := [NULL, NULL]",
    "H := (g := [[1,2],[3,4]])",
  ])("accepts %s", (type) => {
    expect(declared(`a : ${type};`)).toEqual([]);
  });

  it("refuses single values for elements that are arrays", () => {
    for (const init of ["[1,2,3,4,5,6,7,8]", "[1]", "[-1]"]) {
      expect(declared(`a : ARRAY[0..1, 0..1] OF R := ${init};`)).toEqual([
        `Initializer for 'a' ${SINGLE}`,
      ]);
    }
    expect(declared("a : ARRAY[0..1] OF R := [1,2];")).toEqual([
      `Initializer for 'a' ${SINGLE}`,
    ]);
  });

  it("tells rows of array values from elements by what the values are", () => {
    const source = (init: string, dims = "0..1, 0..2"): string[] =>
      errorsOf(`${TYPES}PROGRAM MAIN
VAR CONSTANT k : R := [1,2]; n : INT := 3; END_VAR
VAR a : ARRAY[${dims}] OF R := ${init}; END_VAR
END_PROGRAM`);
    expect(source("[[k,k,k],[k]]")).toEqual([]);
    expect(source("[[n,n],[n,1]]")).toEqual([]);
    expect(source("[k,k]")).toEqual([]);
    // A first value that is a call or an enumeration's value
    for (const first of ["ABS(n)", "SEL(TRUE, n, 1)", "WORD_TO_INT(WORD#1)"]) {
      expect(source(`[[${first},1],[2,3],[4,5]]`)).toEqual([]);
    }
    expect(source("[[SEL(TRUE, k, k),k],[k,k]]")).toEqual([]);
    expect(source("[[k,k,k,k]]")).toEqual([
      "Initializer for 'a' has 4 values but the array holds 3. The extra values would be discarded.",
    ]);
    expect(source("[n,n+1]", "0..1")).toEqual([
      `Initializer for 'a' ${SINGLE}`,
    ]);
    expect(source("[[k]]", "0..1")).toEqual([
      "Initializer for 'a' gives an array for an element that is not one.",
    ]);
  });

  it("refuses a structure for an element that is an array of them", () => {
    expect(
      declared("a : ARRAY[0..1] OF ARRAY[0..1] OF S := [(v := 1), (v := 2)];"),
    ).toEqual([`Initializer for 'a' ${SINGLE}`]);
  });

  it("accepts every list of an element type with a default", () => {
    const types = `TYPE D : INT := 7; R2 : ARRAY[1..2, 1..2] OF D;
R3 : ARRAY[0..1, 0..1] OF INT := [1,2,3,4]; END_TYPE
`;
    for (const decl of [
      "ARRAY[0..1, 0..1] OF R2 := [[[[1,2],[3,4]],[[5,6],[7,8]]],[[[1]]]]",
      "ARRAY[0..1, 0..1] OF R2 := [[[1,2],[3,4]],[[5,6],[7,8]]]",
      "ARRAY[0..1, 0..1] OF R2 := [2([2([[1,2],[3,4]])])]",
      "ARRAY[0..1] OF R2 := [[[1,2],[3,4]],[[5,6]]]",
      "ARRAY[0..1, 0..1] OF R3 := [[[[1,2],[3,4]]]]",
    ]) {
      expect(
        errorsOf(`${types}PROGRAM MAIN
VAR a : ${decl}; END_VAR
END_PROGRAM`),
      ).toEqual([]);
    }
  });

  it("refuses more elements, or more values of one, than there is room for", () => {
    expect(
      declared("a : ARRAY[0..1, 0..1] OF R := [[1],[2],[3],[4],[5]];"),
    ).toEqual([
      "Initializer for 'a' has 5 entries but that dimension holds 4. The extra entries would be discarded.",
    ]);
    expect(declared("a : ARRAY[0..1, 0..1] OF R := [[1,2,3]];")).toEqual([
      "Initializer for 'a' has 3 values but the array holds 2. The extra values would be discarded.",
    ]);
  });

  it("checks the lists inside a structure initializer too", () => {
    expect(declared("a : H := (g := [1,2]);")).toEqual([
      `Initializer for 'a.g' ${SINGLE}`,
    ]);
    expect(declared("a : ARRAY[0..1] OF S := [(f := [1,2,3])];")).toEqual([
      "Initializer for 'a[...].f' has 3 values but the array holds 2. The extra values would be discarded.",
    ]);
  });

  it("checks the values of a nested row as those of a flat list", () => {
    expect(declared("a : ARRAY[0..1, 0..1] OF INT := [['x', 1]];")).toEqual([
      "Cannot assign STRING to INT",
    ]);
  });
});

const body = (statement: string): string[] =>
  errorsOf(`${TYPES}INTERFACE IT1
METHOD M : INT
END_METHOD
END_INTERFACE
PROGRAM MAIN
VAR CONSTANT kc : INT := 3; END_VAR
VAR it : IT1; END_VAR
VAR n : INT; e : E; r : R; s : S; i : INT; max, time_to_us : INT;
a : ARRAY[0..1] OF ARRAY[0..1] OF INT; sa : ARRAY[0..1] OF S;
fb : FB; fa : ARRAY[0..1] OF FB; rf : REFERENCE TO FB;
pf : POINTER TO FB; pr : POINTER TO R; pn : POINTER TO INT; END_VAR
${statement}
END_PROGRAM`);

describe("S20 item 106: members and calls of values", () => {
  it.each(["r.x := 1;", "i := sa.v;", "i := a[0].x;", "pr^.x := 1;"])(
    "refuses a member of an ARRAY: %s",
    (statement) => {
      const errors = body(statement);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^An ARRAY has no member '[xv]'$/i);
    },
  );

  it.each([
    ["a[0](1);", "'a[...]': an ARRAY"],
    ["r(1);", "'r': an ARRAY"],
    ["fa();", "'fa': an ARRAY"],
    ["n(1);", "'n': a value of type 'INT'"],
    ["i := n(1);", "'n': a value of type 'INT'"],
    ["r[0](1);", "'r[...]': a value of type 'INT'"],
    ["sa[0](v := 1);", "'sa[...]': a value of type 'S'"],
    ["e();", "'e': a value of type 'E'"],
    ["pn(1);", "'pn': a pointer to 'INT'"],
    ["pf(x := 1);", "'pf': a pointer to 'FB'"],
    ["kc(1);", "'kc': a value of type 'INT'"],
    ["it();", "'it': a variable of INTERFACE 'IT1'"],
  ])("refuses the call %s", (statement, what) => {
    expect(body(statement).map((e) => e.toUpperCase())).toEqual([
      `Cannot call ${what} is not a function block instance`.toUpperCase(),
    ]);
  });

  it.each([
    "fb(x := 1);",
    "fa[0](x := 1);",
    "rf(x := 1);",
    "pf^(x := 1);",
    "max(1, 2);",
    "time_to_us(T#1s);",
    "i := sa[0].v + sa[1].f[0];",
    "i := a[0][1];",
  ])("accepts %s", (statement) => {
    expect(body(statement)).toEqual([]);
  });

  it("knows a library's ARRAY type", () => {
    const built = compileStlib(
      [
        {
          source:
            "TYPE LR : ARRAY[0..1] OF INT; LS : STRUCT f : ARRAY[0..1] OF INT; END_STRUCT; END_TYPE",
          fileName: "lib.st",
        },
      ],
      { name: "lib", version: "1.0.0", namespace: "lib" },
    );
    if (!built.success) throw new Error("library");
    const errors = errorsOf(
      `PROGRAM MAIN
VAR a : ARRAY[0..1, 0..1] OF LR := [[1,2],[3,4]]; i : INT; END_VAR
i := a[0, 0].x;
a[0, 0](1);
END_PROGRAM`,
      [built.archive],
    );
    expect(
      errorsOf(
        "PROGRAM MAIN\nVAR s : LS := (f := [1,2,3]); END_VAR\nEND_PROGRAM",
        [built.archive],
      ),
    ).toEqual([
      "Initializer for 's.F' has 3 values but the array holds 2. The extra values would be discarded.",
    ]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/An ARRAY has no member 'x'/i);
    expect(errors[1]).toMatch(/an ARRAY is not a function block instance/);
  });
});

describe("S20 item 106: the reference levels of a VAR_EXTERNAL", () => {
  const atFileLevel = (global: string, external: string): string =>
    `VAR_GLOBAL g : ${global}; END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : ${external}; END_VAR
END_PROGRAM`;
  const configured = (global: string, external: string): string =>
    `PROGRAM MAIN
VAR_EXTERNAL g : ${external}; END_VAR
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL g : ${global}; END_VAR
RESOURCE R1 ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION`;

  it.each([
    ["ARRAY[0..1] OF POINTER TO INT", "ARRAY[0..1] OF INT"],
    ["ARRAY[0..1] OF INT", "ARRAY[0..1] OF POINTER TO INT"],
    ["ARRAY[0..1] OF POINTER TO INT", "ARRAY[0..1] OF REF_TO INT"],
    [
      "ARRAY[0..1] OF POINTER TO POINTER TO INT",
      "ARRAY[0..1] OF POINTER TO INT",
    ],
    ["POINTER TO INT", "INT"],
  ])("refuses a global %s declared as %s", (global, external) => {
    const message = `Type mismatch for VAR_EXTERNAL 'g' in program 'MAIN': expected '${global}' but found '${external}'`;
    expect(errorsOf(atFileLevel(global, external))).toEqual([message]);
    expect(errorsOf(configured(global, external))).toEqual([message]);
  });

  it("accepts the same levels", () => {
    for (const type of ["ARRAY[0..1] OF POINTER TO INT", "POINTER TO INT"]) {
      expect(errorsOf(atFileLevel(type, type))).toEqual([]);
      expect(errorsOf(configured(type, type))).toEqual([]);
    }
  });
});
