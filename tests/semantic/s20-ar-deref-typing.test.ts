// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 88: a dereference past a subscript (`ar[i]^`, `a2[i, j]^`,
 * `an[i]^` of a named ARRAY, `h.a[i]^`), past a pointer to an ARRAY
 * (`pa^[i]^`, `pai^[i]`) or before a member (`ars[i]^.v`) was untyped: the
 * subscript step dropped the element's REF_TO, so `ar[i]^ := 5` into a
 * STRING element passed and failed g++. It is typed as the element's target
 * and gets, in every mode, what a plain `r^` of that target gets
 * (tests/integration/s20-ar-deref-typing-e2e.test.ts builds the correct uses).
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const DECLS = `TYPE ARS : ARRAY[0..2] OF REF_TO STRING(10); END_TYPE
TYPE S1 : STRUCT v : INT; END_STRUCT END_TYPE
TYPE HOLD : STRUCT a : ARRAY[0..2] OF REF_TO INT; END_STRUCT END_TYPE
FUNCTION Len2 : INT
VAR_INPUT t : STRING(10); END_VAR
Len2 := LEN(t);
END_FUNCTION
`;

const program = (body: string, pointers: boolean): string =>
  `${DECLS}PROGRAM Main
VAR ar : ARRAY[0..2] OF REF_TO STRING(10); ai : ARRAY[0..2] OF REF_TO INT;
  ad : ARRAY[0..2] OF REF_TO DINT; a2 : ARRAY[0..2, 0..1] OF REF_TO INT;
  an : ARS; h : HOLD; ars : ARRAY[0..2] OF REF_TO S1;
  r : REF_TO STRING(10); ri : REF_TO INT; rd : REF_TO DINT; rs : REF_TO S1;
  s : STRING(10); n : INT; sn : SINT; x : REAL; b : BOOL; i : INT := 1;
${pointers ? "  ap : ARRAY[0..2] OF POINTER TO STRING(10); p : POINTER TO STRING(10);\n  pa : POINTER TO ARRAY[0..2] OF REF_TO INT; pai : POINTER TO ARRAY[0..2] OF INT;\n" : ""}END_VAR
${body}
END_PROGRAM`;

type Mode = { name: string; options: { strict?: boolean; dialect?: string } };
const MODES: Mode[] = [
  { name: "default", options: {} },
  { name: "--strict", options: { strict: true } },
  { name: "iec-3", options: { dialect: "iec-3" } },
];

/** Every diagnostic of `body`, severity and message, positions left out. */
const diagnostics = (body: string, mode: Mode, pointers = false): string[] => {
  const result = compile(program(body, pointers), mode.options);
  return [
    ...result.errors.map((e) => `E ${e.message}`),
    ...result.warnings.map((w) => `W ${w.message}`),
  ];
};

// [element form, the plain variable form it must match]
const REF_CASES: [string, string][] = [
  ["ar[i]^ := 5;", "r^ := 5;"],
  ["n := ar[i]^;", "n := r^;"],
  ["ai[i]^ := 'abc';", "ri^ := 'abc';"],
  ["ai[i]^ := x;", "ri^ := x;"],
  ["ai[i]^ := ad[i]^;", "ri^ := rd^;"],
  ["sn := ai[i]^;", "sn := ri^;"],
  ["b := ai[i]^;", "b := ri^;"],
  ["a2[i, 0]^ := 'abc';", "ri^ := 'abc';"],
  ["an[i]^ := 5;", "r^ := 5;"],
  ["h.a[i]^ := 'abc';", "ri^ := 'abc';"],
  ["ars[i]^.v := 'abc';", "rs^.v := 'abc';"],
  ["n := Len2(ai[i]^);", "n := Len2(ri^);"],
  ["b := ai[i]^ = 'abc';", "b := ri^ = 'abc';"],
  ["IF ai[i]^ THEN n := 1; END_IF;", "IF ri^ THEN n := 1; END_IF;"],
  ["s := CONCAT(ai[i]^, 'k');", "s := CONCAT(ri^, 'k');"],
];

const POINTER_CASES: [string, string][] = [
  ["ap[i]^ := 5;", "p^ := 5;"],
  ["n := ap[i]^;", "n := p^;"],
  ["pa^[i]^ := 'abc';", "ri^ := 'abc';"],
  ["pai^[i] := 'abc';", "ri^ := 'abc';"],
];

for (const mode of MODES) {
  describe(`S20 item 88, ${mode.name}: ar[i]^ typed as the element's target`, () => {
    it.each(REF_CASES)("%s gets what %s gets", (element, plain) => {
      const got = diagnostics(element, mode);
      expect(got.length).toBeGreaterThan(0);
      expect(got).toEqual(diagnostics(plain, mode));
    });

    it("accepts the correct uses", () => {
      expect(
        diagnostics(
          `ar[i] := REF(s); ai[i] := REF(n); ars[i] := REF(rs^);
ar[i]^ := 'abc'; s := ar[i]^; ai[i]^ := ai[i]^ + 1; x := ai[i]^;
a2[i, 0]^ := 7; an[i]^ := CONCAT(ar[i]^, an[1]^); h.a[i]^ := Len2(ar[i]^);
ars[i]^.v := ai[i]^; b := ai[i]^ = 7 AND ar[i]^ = 'abc';
IF ai[i]^ > 0 THEN n := MAX(ai[i]^, a2[i, 1]^); END_IF;`,
          mode,
        ),
      ).toEqual([]);
    });
  });
}

for (const mode of MODES.slice(0, 2)) {
  describe(`S20 item 88, ${mode.name}: POINTER TO elements and p^[i]`, () => {
    it.each(POINTER_CASES)("%s gets what %s gets", (element, plain) => {
      const got = diagnostics(element, mode, true);
      expect(got.length).toBeGreaterThan(0);
      expect(got).toEqual(diagnostics(plain, mode, true));
    });

    it("accepts the correct uses", () => {
      expect(
        diagnostics(
          `ap[i] := ADR(s); pa := ADR(ai); pai := ADR(ai);
ap[i]^ := 'xy'; s := ap[i]^; pa^[i]^ := pa^[i]^ + 1; pai^[i] := 42;`,
          mode,
          true,
        ),
      ).toEqual([]);
    });
  });
}

describe("S20 item 88: what is left as it was", () => {
  it("an element of REFERENCE TO is used as its target, no ^ needed", () => {
    const result = compile(`PROGRAM Main
VAR ar : ARRAY[0..2] OF REFERENCE TO INT; a : INT; END_VAR
ar[1] REF= a;
ar[1] := 'abc';
END_PROGRAM`);
    expect(result.errors.map((e) => e.message)).toEqual([
      "Cannot assign STRING to INT",
    ]);
  });
});
