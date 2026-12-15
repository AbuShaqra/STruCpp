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
  pl : ARRAY[0..1] OF LINT;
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

  it("requires a dereferenced ARRAY to be the target's own type", () => {
    // A plain ARRAY store still takes element-wise assignability
    expect(diagnostics("pl := ai;", MODES[0]!)).toEqual([]);
    expect(diagnostics("pl := pa^;", MODES[0]!).join()).toContain(
      "Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..1] OF LINT",
    );
    expect(diagnostics("ar := (pa^);", MODES[0]!).join()).toContain(
      "Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..1] OF REAL",
    );
  });
});

const NESTED = (body: string): string => `PROGRAM Main
VAR ri : REF_TO INT; rr : REF_TO REF_TO INT; rlt : REF_TO LTIME;
  rrlt : REF_TO REF_TO LTIME; rc : REF_TO CHAR; rrc : REF_TO REF_TO CHAR;
  k : INT; s : STRING; b : BOOL; END_VAR
${body}
END_PROGRAM`;

const nested = (body: string, options: { strict?: boolean } = {}): string[] => {
  const result = compile(NESTED(body), options);
  return [
    ...result.errors.map((e) => `E ${e.message}`),
    ...result.warnings.map((w) => `W ${w.message}`),
  ];
};

describe("S21 item 125: a nested reference follows the single-level rules", () => {
  const PAIRS: [string, string][] = [
    ["IF rr^^ THEN k := 1; END_IF;", "IF ri^ THEN k := 1; END_IF;"],
    ["k := ABS(rrlt^^);", "k := ABS(rlt^);"],
    [
      "CASE rrlt^^ OF 1: k := 1; END_CASE;",
      "CASE rlt^ OF 1: k := 1; END_CASE;",
    ],
    ["rrlt^^ := 1;", "rlt^ := 1;"],
  ];
  for (const mode of [MODES[0]!, MODES[1]!]) {
    it(`softens like the single-level form under ${mode.name}`, () => {
      for (const [through, plain] of PAIRS) {
        expect(nested(through, mode.options), through).toEqual(
          nested(plain, mode.options),
        );
      }
    });
  }

  it("keeps a CHAR pointee's own store rule", () => {
    expect(nested("rrc^^ := 65;")).toEqual(nested("rc^ := 65;"));
    expect(nested("rrc^^ := 65;", { strict: true })).toEqual(
      nested("rc^ := 65;", { strict: true }),
    );
  });

  it("still checks nested CHAR uses outside a store", () => {
    const diagnostics = nested(
      "k := LEN(rrc^^);\nk := rrc^^ + 1;\ns := rrc^^;",
    ).join("\n");
    expect(diagnostics).toContain(
      "Argument 'IN' of 'LEN' expects ANY_STRING, got CHAR",
    );
    expect(diagnostics).toContain("Operator '+' does not apply to CHAR");
    expect(diagnostics).toContain("Cannot assign CHAR to STRING");
  });
});

describe("S21 item 125: a pointer alias of an inline ARRAY", () => {
  const ALIAS = (
    body: string,
  ): string => `TYPE PA : POINTER TO ARRAY[0..1] OF INT; END_TYPE
TYPE AA : ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : INT
VAR_INPUT a : AA; END_VAR
F := a[0];
END_FUNCTION
FUNCTION G : INT
VAR_INPUT a : ANY; END_VAR
G := 0;
END_FUNCTION
PROGRAM Main
VAR pa : PA; ar : ARRAY[0..1] OF REAL; ai : ARRAY[0..1] OF INT; x : INT; END_VAR
${body}
END_PROGRAM`;

  const alias = (body: string): string[] => {
    const result = compile(ALIAS(body), {});
    return [
      ...result.errors.map((e) => `E ${e.message}`),
      ...result.warnings.map((w) => `W ${w.message}`),
    ];
  };

  it("takes its target's ARRAY type", () => {
    expect(alias("ai := pa^;")).toEqual([]);
    expect(alias("ar := pa^;").join()).toContain(
      "Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..1] OF REAL",
    );
    expect(alias("x := pa^;").join()).toContain(
      "Cannot assign an array to a single value",
    );
  });

  it("passes the whole ARRAY on, and refuses it as ANY", () => {
    expect(alias("x := F(pa^);")).toEqual([]);
    expect(alias("x := G(pa^);").join()).toContain(
      "is of type ARRAY OF INT: an ANY input takes an elementary value here",
    );
  });
});

describe("S21 item 125: a pointer to an alias of an FB", () => {
  const FB_ALIAS = (body: string): string => `FUNCTION_BLOCK FB1
VAR n : INT; END_VAR
n := 1;
END_FUNCTION_BLOCK
TYPE AF : FB1; END_TYPE
PROGRAM Main
VAR vb : AF; va : AF; vc : FB1; pb : POINTER TO AF; END_VAR
pb := ADR(vb);
${body}
END_PROGRAM`;

  const fbAlias = (body: string): string[] => {
    const result = compile(FB_ALIAS(body), {});
    return [
      ...result.errors.map((e) => `E ${e.message}`),
      ...result.warnings.map((w) => `W ${w.message}`),
    ];
  };

  it("keeps the alias for a non-elementary pointee", () => {
    expect(fbAlias("va := pb^;")).toEqual([]);
    expect(fbAlias("vc := pb^;").join()).toContain("Cannot assign AF to FB1");
  });
});
