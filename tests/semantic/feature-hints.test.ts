// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The note on a refusal names the dialect feature that accepts the form, and with that feature the form is accepted.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { FEATURES } from "../../src/dialect.js";
import type { CompileOptions } from "../../src/types.js";

const ENUMS = `TYPE E : (A, B, C); F : (FA, FB); L : LINT (LA, LB); END_TYPE
FUNCTION FI : INT VAR_INPUT i : INT; e : E; END_VAR FI := i; END_FUNCTION
`;
const VARS = "x : E; y : F; l : L; i : INT; b : BOOL; r : REAL; s : INT;";
const BLOCK = `FUNCTION_BLOCK FA
VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : INT; END_VAR VAR v : INT; END_VAR
PROPERTY P : REFERENCE TO INT GET P REF= v; END_GET END_PROPERTY
ACTION GO: ; END_ACTION
END_FUNCTION_BLOCK
`;

const main = (vars: string, body: string): string =>
  `PROGRAM Main VAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

/** The features the notes on the errors name. */
const named = (source: string, options: Partial<CompileOptions>): string[] =>
  compile(source, options).errors.flatMap((e) => {
    const m = /^accepted with the features? ([\w ]+)$/.exec(e.suggestion ?? "");
    return m === null ? [] : [m[1]!];
  });

/** Features, the program refused without them, and the options it is refused under. */
const CASES: Array<[string, string, Partial<CompileOptions>?]> = [
  [
    "permissive_for",
    main("b : BYTE;", "FOR b := 1 TO 3 DO ; END_FOR;"),
    { features: ["-permissive_for"] },
  ],
  ...[
    "x := 1;",
    "i := x;",
    "i := x + 1;",
    "b := x = 1;",
    "b := x = y;",
    "i := FI(x, E#A);",
    "i := FI(1, 1);",
    "i := -x;",
    "FOR i := 0 TO 9 BY x DO ; END_FOR;",
  ].map((body): [string, string, Partial<CompileOptions>] => [
    "enum_integer_ops",
    ENUMS + main(VARS, body),
    { features: ["-enum_integer_ops"] },
  ]),
  [
    "enum_integer_ops",
    ENUMS + main(`${VARS} a : ARRAY[0..2] OF INT;`, "i := a[x];"),
    { features: ["-enum_integer_ops"] },
  ],
  ...[
    "CASE x OF 1: ; END_CASE;",
    "CASE i OF A: ; END_CASE;",
    "FOR x := E#A TO E#C DO ; END_FOR;",
    "i := MAX(x, 1);",
    "r := x;",
    "i := SEL(TRUE, x, 1);",
  ].map((body): [string, string] => [
    "enum_as_number",
    ENUMS + main(VARS, body),
  ]),
  ...[
    "x := y;",
    "i := FI(1, y);",
    "CASE x OF FA: ; END_CASE;",
    "i := x + y;",
  ].map((body): [string, string] => [
    "enum_conversions",
    ENUMS + main(VARS, body),
  ]),
  [
    "global_scope_operator",
    `VAR_GLOBAL g : INT; END_VAR\n${main("i : INT;", ".g := 1;")}`,
  ],
  [
    "case_else_anywhere",
    main("i : INT;", "CASE i OF 1: ; ELSE i := 3; 2: i := 4; END_CASE;"),
  ],
  ["repeated_semicolons", main("i : INT;;", ";")],
  ["repeated_named_args", BLOCK + main("f : FA;", "f(a := 1, a := 2);")],
  [
    "repeated_named_args",
    BLOCK + main("f : FA; i : INT;", "f(o => i, o => i);"),
  ],
  ["repeated_named_args", BLOCK + main("f : FA := (a := 1, a := 2);", ";")],
  ["integer_into_pointer", main("p : POINTER TO INT;", "p := 16;")],
  [
    "mixed_pointer_selection",
    main("p : POINTER TO INT; q : POINTER TO WORD;", "p := SEL(TRUE, p, q);"),
  ],
  [
    "constant_addresses",
    `VAR_GLOBAL CONSTANT K : INT := 1; END_VAR\n${main("p : POINTER TO INT;", "p := ADR(K);")}`,
  ],
  [
    "reference_property_writes",
    BLOCK + main("f : FA;", "f.P := 5;"),
    { features: ["-reference_property_writes"] },
  ],
  [
    "differing_signatures",
    `TYPE AI : INT; END_TYPE
INTERFACE IA METHOD M : INT VAR_INPUT a : UINT; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK FB1 METHOD M : INT VAR_INPUT a : INT; END_VAR M := 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FB2 EXTENDS FB1 IMPLEMENTS IA END_FUNCTION_BLOCK
`,
  ],
  [
    "string_reference_lengths",
    main("s : STRING(10); q : REFERENCE TO STRING(5);", "q REF= s;"),
  ],
  [
    "literal_references",
    `FUNCTION FR : INT VAR_INPUT s : REFERENCE TO STRING; END_VAR FR := 1; END_FUNCTION\n${main("i : INT;", "i := FR('ab');")}`,
  ],
  ["null_as_number", main("l : LWORD;", "l := NULL;")],
  ["null_as_number", main("l : LWORD; b : BOOL;", "b := l = NULL;")],
  ["string_byte_index", main("s : STRING; b : BYTE;", "b := s[1];")],
  ["string_byte_index", main("s : STRING; b : BYTE;", "s[1] := b;")],
  [
    "action_override",
    `${BLOCK}FUNCTION_BLOCK FD EXTENDS FA ACTION GO: ; END_ACTION END_FUNCTION_BLOCK\n`,
  ],
  [
    "platform_types",
    main("a : ARRAY[1..SIZEOF(PVOID)] OF INT;", ";"),
    { features: ["+sizeof_bounds"] },
  ],
];

describe("the feature a refusal names", () => {
  it.each(CASES)("%s: %s", (feature, source, options = {}) => {
    expect(named(source, options)).toEqual([feature]);
    const on = compile(source, {
      ...options,
      features: [...(options.features ?? []), `+${feature}`],
    });
    expect(on.errors).toEqual([]);
  });

  it("names both features where one alone does not do", () => {
    expect(named(ENUMS + main(VARS, "r := x;"), { dialect: "iec-3" })).toEqual([
      "enum_integer_ops and enum_as_number",
    ]);
  });

  it("names none where no feature accepts the form", () => {
    const cases: Array<[string, Partial<CompileOptions>]> = [
      [ENUMS + main(VARS, "x := l;"), {}],
      [ENUMS + main(VARS, "x := r;"), {}],
      [main("p : POINTER TO INT; d : DINT;", "p := d;"), {}],
      [main("c : CHAR; b : BYTE;", "b := c;"), {}],
      [main("i : INT;", "i := NULL;"), {}],
      [
        ENUMS + main(VARS, "x := 1;"),
        { strict: true, features: ["-enum_integer_ops"] },
      ],
      [ENUMS + main(`${VARS} w : WORD;`, "w := x OR w;"), { dialect: "iec-3" }],
      [BLOCK + main("f : FA; i : INT; j : INT;", "f(o => i, o => j);"), {}],
    ];
    for (const [source, options] of cases) {
      expect(compile(source, options).errors.length).toBeGreaterThan(0);
      expect(named(source, options)).toEqual([]);
    }
  });

  it("says why repeated_named_args does not take a repeated argument", () => {
    const messages = (body: string): string[] =>
      compile(
        `FUNCTION G : INT VAR_INPUT a : INT; END_VAR G := a; END_FUNCTION\n${BLOCK}${main("f : FA; i : INT; j : INT;", body)}`,
        { features: [`+${FEATURES.repeated_named_args.id}`] },
      ).errors.map((e) => `${e.message}: ${e.suggestion}`);
    expect(messages("f(a := G(1), a := 2);")).toEqual([
      "Parameter 'a' of 'FA' is given more than once: the earlier value holds a call, which would not run",
    ]);
    expect(messages("f(o => i, o => j);")).toEqual([
      "Parameter 'o' of 'FA' is given more than once: both captures would have to name one plain variable",
    ]);
  });
});
