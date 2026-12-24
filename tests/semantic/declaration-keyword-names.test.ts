// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Declaration keywords as names (contextual_keyword_names): gated where the
 * feature is off, and still keywords where a declaration starts.
 */
import { describe, expect, it } from "vitest";
import { KEYWORD_SPECS } from "../../src/dialect/keywords.js";
import { compile } from "../../src/index.js";

const NAMES = [
  "PROGRAM",
  "CONFIGURATION",
  "RESOURCE",
  "TYPE",
  "INTERFACE",
  "METHOD",
  "NON_RETAIN",
];
/** Words of vendor constructs that IEC 61131-3 Ed. 3 does not reserve. */
const NOT_RESERVED = [
  "AND_THEN",
  "OR_ELSE",
  "PROPERTY",
  "POINTER",
  "VAR_STAT",
  "VAR_INST",
  "PERSISTENT",
];

const errorsOf = (source: string, dialect?: string): string[] =>
  compile(source, dialect === undefined ? {} : { dialect }).errors.map(
    (e) => e.message,
  );

describe("declaration keywords as names", () => {
  it.each(NAMES)("%s is a variable's name, gated in iec-3", (name) => {
    const source = `PROGRAM Main
VAR ${name} : INT; b : INT; END_VAR
b := ${name} + 1; ${name} := b;
END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([]);
    expect(errorsOf(source, "iec-3")).toEqual([
      `Keyword '${name}' used as a name needs the feature contextual_keyword_names`,
    ]);
  });

  it.each(NOT_RESERVED)("%s is a name in every dialect", (name) => {
    const source = `TYPE S_A : STRUCT ${name} : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR ${name} : INT; b : INT; m : S_A; END_VAR
b := ${name} + 1; ${name} := b; m.${name} := b;
END_PROGRAM
`;
    const value = `TYPE E_A : (${name}, Zz); END_TYPE
PROGRAM Main
VAR e1 : E_A := E_A#${name}; END_VAR
e1 := ${name};
END_PROGRAM
`;
    for (const text of [source, value]) {
      expect(errorsOf(text)).toEqual([]);
      expect(errorsOf(text, "iec-3")).toEqual([]);
    }
  });

  // Every keyword the parser takes as a name, the ones added later included
  it.each(
    KEYWORD_SPECS.map((k) => k.name).filter((n) => !NOT_RESERVED.includes(n)),
  )("iec-3 takes no variable, value or member named %s", (name) => {
    const sources = [
      `PROGRAM Main VAR ${name} : INT; END_VAR END_PROGRAM`,
      `TYPE E_A : (${name}, Zz); END_TYPE PROGRAM Main VAR e : E_A; END_VAR END_PROGRAM`,
      `TYPE S_A : STRUCT ${name} : INT; END_STRUCT END_TYPE PROGRAM Main VAR e : S_A; END_VAR END_PROGRAM`,
    ];
    for (const source of sources) {
      expect(errorsOf(source, "iec-3"), source).not.toEqual([]);
    }
  });

  it("gates NULL as an enumeration value", () => {
    const source = `TYPE E : (A, NULL); END_TYPE
PROGRAM Main
VAR e1 : E := E.NULL; END_VAR
e1 := E#NULL;
END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([]);
    expect(errorsOf(source, "iec-3")).toContain(
      "Keyword 'NULL' used as a name needs the feature contextual_keyword_names",
    );
  });

  it("keeps NULL the null reference where no variable has the name", () => {
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT p : REF_TO INT; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR p : REF_TO INT := NULL; i : INT; END_VAR
p := NULL; i := F(NULL); i := F(p := NULL);
IF p = NULL THEN i := 1; END_IF
END_PROGRAM
`),
    ).toEqual([]);
    const variable = `PROGRAM Main
VAR a, Null : INT; END_VAR
a := Null + 1;
END_PROGRAM
`;
    expect(errorsOf(variable)).toEqual([]);
    expect(errorsOf(variable, "iec-3")).toEqual([
      "Keyword 'NULL' used as a name needs the feature contextual_keyword_names",
    ]);
  });

  it.each([
    ["TYPE : STRUCT a : INT; END_STRUCT END_TYPE\n", "END_TYPE"],
    [
      "FUNCTION_BLOCK F\nMETHOD : INT\nEND_METHOD\nEND_FUNCTION_BLOCK\n",
      "METHOD",
    ],
    [
      "FUNCTION_BLOCK F\nPROPERTY : INT\nEND_PROPERTY\nEND_FUNCTION_BLOCK\n",
      "PROPERTY",
    ],
  ])("reports a declaration without a name: %j", (source, word) => {
    const errors = errorsOf(source);
    expect(errors).not.toEqual([]);
    expect(errors.join("\n")).toContain(word);
  });
});
