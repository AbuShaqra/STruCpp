// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 125: a dereference is typed as what the pointer or reference
 * reaches, a nested REFERENCE TO (`rr^^`) and a whole ARRAY (`pa^`)
 * included. The checks are those of the plain target (`ri^`, an ARRAY
 * variable), and a whole ARRAY through a pointer must be the target's type.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const DECLS = `TYPE A : STRUCT x : INT; END_STRUCT END_TYPE
TYPE B : STRUCT y : INT; END_STRUCT END_TYPE
`;

const program = (body: string): string => `${DECLS}PROGRAM Main
VAR v : INT; ri : REF_TO INT; rr : REF_TO REF_TO INT;
  p : POINTER TO INT; pa : POINTER TO ARRAY[0..1] OF INT;
  ps : POINTER TO ARRAY[0..1] OF A;
  ai : ARRAY[0..1] OF INT; aj : ARRAY[0..2] OF INT; ar : ARRAY[0..1] OF REAL;
  aa : ARRAY[0..1] OF A; ab : ARRAY[0..1] OF B; s : STRING; n : INT; x : REAL;
END_VAR
${body}
END_PROGRAM`;

type Mode = { name: string; options: { strict?: boolean; dialect?: string } };
const MODES: Mode[] = [
  { name: "default", options: {} },
  { name: "--strict", options: { strict: true } },
  { name: "iec-3", options: { dialect: "iec-3" } },
];

/** Every diagnostic of `body`, severity and message, positions left out. */
const diagnostics = (body: string, mode: Mode): string[] => {
  const result = compile(program(body), mode.options);
  return [
    ...result.errors.map((e) => `E ${e.message}`),
    ...result.warnings.map((w) => `W ${w.message}`),
  ];
};

describe("S21 item 125: a nested REFERENCE TO is used as its target", () => {
  const PAIRS: [string, string][] = [
    ["rr^^ := 'abc';", "ri^ := 'abc';"],
    ["rr^^ := 5;", "ri^ := 5;"],
    ["rr^^ := x;", "ri^ := x;"],
    ["n := rr^^;", "n := ri^;"],
    ["s := rr^^;", "s := ri^;"],
    ["n := rr^^ + 1;", "n := ri^ + 1;"],
  ];
  for (const mode of MODES) {
    it(`matches the plain target under ${mode.name}`, () => {
      for (const [through, plain] of PAIRS) {
        expect(diagnostics(through, mode), through).toEqual(
          diagnostics(plain, mode),
        );
      }
    });
  }
});

describe("S21 item 125: a whole ARRAY through a pointer", () => {
  it("takes the target's type", () => {
    // iec-3 refuses POINTER TO itself (no pointer_to feature)
    for (const mode of MODES.slice(0, 2)) {
      expect(diagnostics("ai := pa^;", mode), mode.name).toEqual([]);
      expect(diagnostics("aa := ps^;", mode), mode.name).toEqual([]);
    }
  });

  it("refuses other bounds, elements and struct types", () => {
    expect(diagnostics("aj := pa^;", MODES[0]!).join()).toContain(
      "Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..2] OF INT",
    );
    expect(diagnostics("ar := pa^;", MODES[0]!).join()).toContain(
      "Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..1] OF REAL",
    );
    expect(diagnostics("ab := ps^;", MODES[0]!).join()).toContain(
      "Cannot store ARRAY[0..1] OF A in a variable of type ARRAY[0..1] OF B",
    );
    expect(diagnostics("ai := ps^;", MODES[0]!).join()).toContain(
      "Cannot store ARRAY[0..1] OF A in a variable of type ARRAY[0..1] OF INT",
    );
  });

  it("keeps a whole ARRAY through a pointer an error in every mode", () => {
    for (const mode of MODES) {
      expect(
        diagnostics("ar := pa^;", mode).some((d) =>
          d.startsWith("E Cannot store ARRAY[0..1] OF INT"),
        ),
        mode.name,
      ).toBe(true);
    }
  });

  it("leaves a scalar dereference as it was", () => {
    expect(diagnostics("n := p^;", MODES[0]!)).toEqual([]);
    expect(diagnostics("s := p^;", MODES[0]!).join()).toContain(
      "Cannot assign INT to STRING",
    );
  });
});
