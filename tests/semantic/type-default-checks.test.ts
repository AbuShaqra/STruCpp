// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The list or structure that is the default of a TYPE is checked whether or
 * not a variable has the TYPE, with the same diagnostics.
 */
import { describe, expect, it } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";

type Options = Partial<CompileOptions>;
const diagnostics = (source: string, options: Options = {}) => {
  const { errors, warnings } = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  });
  const text = (list: typeof errors): string[] =>
    list.map((d) => `${d.line}:${d.column} ${d.message}`).sort();
  return { errors: text(errors), warnings: text(warnings) };
};
const unused = (types: string): string =>
  `${types}\nPROGRAM Main\nEND_PROGRAM\n`;
const used = (types: string): string =>
  `${types}\nPROGRAM Main\nVAR T : T; END_VAR\nEND_PROGRAM\n`;

const S = "S : STRUCT a : INT; r : ARRAY[0..1] OF INT; END_STRUCT; ";

describe("the default of a TYPE no variable has", () => {
  it.each([
    ["T : ARRAY[0..1] OF INT := ['a', 2];", "Cannot assign STRING to INT"],
    ["T : ARRAY[0..1] OF INT := [2('a')];", "Cannot assign STRING to INT"],
    ["T : ARRAY[0..1] OF STRING := [1, 'b'];", "Cannot assign INT to STRING"],
    ["T : ARRAY[0..1] OF REAL := ['a', 2];", "Cannot assign STRING to REAL"],
    ["T : ARRAY[0..1] OF INT := [nope, 2];", "Undeclared variable 'nope'"],
    [
      "A : ARRAY[0..1] OF INT; T : A := ['a', 2];",
      "Cannot assign STRING to INT",
    ],
    [`${S}T : S := (a := 'x');`, "Cannot assign STRING to INT"],
    [`${S}T : S := (r := [1, 'x']);`, "Cannot assign STRING to INT"],
    [`${S}T : S := (b := 1);`, "STRUCT 'S' has no member 'b'"],
  ])("TYPE %s is refused", (text, message) => {
    const types = `TYPE ${text} END_TYPE`;
    const { errors } = diagnostics(unused(types));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(message);
    expect(diagnostics(used(types)).errors).toEqual(errors);
  });

  it.each([
    "T : ARRAY[0..1] OF INT := [1.5, 70000];",
    "T : ARRAY[0..1] OF BOOL := [2, TRUE];",
    "T : ARRAY[0..1] OF INT := [T#1s, 2];",
  ])("TYPE %s gets the diagnostics of a variable", (text) => {
    const types = `TYPE ${text} END_TYPE`;
    for (const options of [{}, { dialect: "iec-3" }, { strict: true }]) {
      const found = diagnostics(unused(types), options);
      expect([...found.errors, ...found.warnings]).not.toEqual([]);
      expect(diagnostics(used(types), options)).toEqual(found);
    }
  });

  it("is taken when it is right", () => {
    const types = `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
TYPE E : (red, green); ${S}
T1 : ARRAY[0..2] OF INT := [K, 2(K + 1)]; T2 : S := (a := K, r := [1, K]); T3 : ARRAY[0..1] OF E := [green, E#red];
T4 : ARRAY[0..1] OF S := [(a := 1), (r := [2(7)])]; T5 : ARRAY[0..1] OF REAL := [1, 2.5]; T6 : ARRAY[0..1] OF TIME := [T#1s, T#2s];
T7 : ARRAY[0..1] OF STRING := ['a', 'b']; T8 : ARRAY[0..1, 0..1] OF BYTE := [1, 2, 16#FF, 4];
END_TYPE`;
    for (const options of [{}, { dialect: "iec-3" }]) {
      expect(diagnostics(unused(types), options)).toEqual({
        errors: [],
        warnings: [],
      });
    }
  });

  it.each(["ARRAY[0..1] OF T", "ST_F", "Alias", "POINTER TO T"])(
    "is reported once where a variable is of %s",
    (type) => {
      const source = `TYPE T : ARRAY[0..1] OF INT := ['a', nope]; ST_F : STRUCT t : T; u : T; END_STRUCT; Alias : T; END_TYPE
PROGRAM Main
VAR v : ${type}; w : ${type}; END_VAR
END_PROGRAM
`;
      const { errors } = diagnostics(source);
      expect(errors.filter((e) => e.includes("STRING to INT"))).toHaveLength(1);
      expect(new Set(errors).size).toBe(errors.length);
    },
  );
});
