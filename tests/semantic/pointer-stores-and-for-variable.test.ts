// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Stores through pointers and of addresses: a sum with a selected or returned
 * pointer is an address, a dereferenced CHAR takes no number, and a pointer a
 * PROPERTY gives into a constant is reported where it is copied. A STRING
 * length named by a supplied constant is compared by its value. Under iec-3 a
 * FOR control variable changed by a call in the body is reported.
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";

function run(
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

const TWINCAT = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../dialects/twincat3.json"),
    "utf8",
  ),
) as { features: string[] };

describe("a selected or returned pointer plus a number", () => {
  const VARS =
    "k : INT; d : DWORD; ul : ULINT; lw : LWORD; g : BOOL; v : INT; q : POINTER TO INT; f : Fb;";
  const DECLS = `FUNCTION Fp : POINTER TO INT
Fp := 0;
END_FUNCTION
FUNCTION_BLOCK Fb
VAR z : INT; END_VAR
METHOD M : POINTER TO INT
M := ADR(z);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fi : INT VAR_INPUT x : INT; END_VAR
Fi := x;
END_FUNCTION
`;
  const cannot = (type: string): string =>
    `__XWORD gives a 64-bit address, which ${type} cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;

  it.each([
    ["k := SEL(g, q, q) + 1;", "INT"],
    ["k := MUX(0, q, q) + 1;", "INT"],
    ["k := 1 + SEL(g, q, q);", "INT"],
    ["k := (SEL(g, q, q)) - v;", "INT"],
    ["k := SEL(g, q, q) + 1 + 1;", "INT"],
    ["k := Fp() + 1;", "INT"],
    ["k := f.M() + 1;", "INT"],
    ["d := SEL(g, q, q) + 1;", "DWORD"],
  ])("is refused in a narrow integer: %s", (stmt, type) => {
    for (const options of [{}, { strict: true }]) {
      const at = stmt.indexOf(":=") + 4;
      expect(run(program(VARS, stmt, DECLS), options).errors).toEqual([
        `2:${at}: ${cannot(type)}`,
      ]);
    }
  });

  it("is refused in an INT input", () => {
    expect(
      run(program(VARS, "k := Fi(SEL(g, q, q) + 1);", DECLS)).errors,
    ).toEqual([`2:9: ${cannot("INT")}`]);
  });

  it("is accepted in a 64-bit integer and a pointer", () => {
    expect(
      run(
        program(
          VARS,
          "ul := SEL(g, q, q) + 2;\nlw := MUX(0, q, q) + 2;\nul := Fp() + 2;\nq := SEL(g, q, q) + 2;\nk := SEL(g, 1, 2) + 1;",
          DECLS,
        ),
      ),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe("a number stored into a dereferenced CHAR", () => {
  const VARS =
    "c : CHAR; w : WCHAR; p : POINTER TO CHAR; pw : POINTER TO WCHAR; b : BYTE; pi : POINTER TO INT;";

  it("is refused as for a CHAR variable, in every mode", () => {
    for (const options of [{}, { strict: true }]) {
      expect(
        run(program(VARS, "p^ := 65;\npw^ := 65;\np^ := b;"), options).errors,
      ).toEqual([
        "2:7: Cannot assign INT to CHAR",
        "3:8: Cannot assign INT to WCHAR",
        "4:7: Cannot assign BYTE to CHAR",
      ]);
    }
  });

  it("keeps a character and a converted number", () => {
    expect(
      run(
        program(
          VARS,
          "p^ := 'A';\np^ := c;\npw^ := w;\np^ := BYTE_TO_CHAR(b);",
        ),
      ),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("keeps a number read through a pointer a warning, as for c := pi^", () => {
    expect(run(program(VARS, "p^ := pi^;"))).toEqual({
      errors: [],
      warnings: ["2:7: Cannot assign INT to CHAR"],
    });
  });
});

describe("a STRING length named by a supplied constant", () => {
  const constants = { globalConstants: { LEN_D: 20, LEN_E: 20 } };
  const source = (global: string, external: string): string =>
    `VAR_GLOBAL s : ${global}; END_VAR
PROGRAM Main
VAR_EXTERNAL s : ${external}; END_VAR
END_PROGRAM
`;

  it.each([
    ["STRING(LEN_D)", "STRING(10)"],
    ["STRING(10)", "STRING(LEN_D)"],
    ["STRING(LEN_D)", "STRING"],
    ["WSTRING(LEN_D)", "WSTRING(10)"],
    ["ARRAY[0..1] OF STRING(LEN_D)", "ARRAY[0..1] OF STRING(10)"],
  ])("refuses a VAR_EXTERNAL of another length: %s, %s", (g, e) => {
    expect(run(source(g, e), constants).errors).toEqual([
      `3:14: Type mismatch for VAR_EXTERNAL 's' in program 'Main': expected '${g}' but found '${e}'`,
    ]);
  });

  it.each([
    ["STRING(LEN_D)", "STRING(20)"],
    ["STRING(20)", "STRING(LEN_D)"],
    ["STRING(LEN_D)", "STRING(LEN_D)"],
    ["STRING(LEN_D)", "STRING(LEN_E)"],
  ])("accepts one of the same length: %s, %s", (g, e) => {
    expect(run(source(g, e), constants).errors).toEqual([]);
  });

  it("refuses a CONFIGURATION global's VAR_EXTERNAL of another length", () => {
    const errors = run(
      `PROGRAM Main
VAR_EXTERNAL s : STRING(10); END_VAR
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL s : STRING(LEN_D); END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`,
      constants,
    ).errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      "expected 'STRING(LEN_D)' but found 'STRING(10)'",
    );
  });

  it("refuses a REFERENCE TO and REF_TO STRING of another length", () => {
    expect(
      run(
        program(
          "s : STRING(LEN_D); r : REFERENCE TO STRING(10); t : REF_TO STRING(10); r2 : REFERENCE TO STRING(20); t2 : REF_TO STRING(20);",
          "r REF= s;\nt := REF(s);\nr2 REF= s;\nt2 := REF(s);",
        ),
        constants,
      ).errors.map((e) => e.split(": ")[0]),
    ).toEqual(["2:8", "3:6"]);
  });
});

describe("a pointer a PROPERTY gives into a constant", () => {
  const DECLS = `TYPE S : STRUCT v : INT; END_STRUCT END_TYPE
VAR_GLOBAL gs : S; END_VAR
FUNCTION_BLOCK K
VAR s : S; END_VAR
PROPERTY PT : POINTER TO S
GET
PT := ADR(s);
END_GET
END_PROPERTY
PROPERTY PG : POINTER TO S
GET
PG := ADR(gs);
END_GET
END_PROPERTY
PROPERTY PR : REF_TO S
GET
PR := REF(s);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Fn : INT VAR_INPUT p : POINTER TO S; END_VAR
END_FUNCTION
`;
  const source = (body: string, vars = ""): string =>
    program(
      `r : INT; b : BOOL; gp : POINTER TO S; rr : REF_TO S; nk : K; ap : ARRAY[0..1] OF POINTER TO S; ${vars} END_VAR VAR CONSTANT kh : K := (s := (v := 1));`,
      body,
      DECLS,
    );
  const message =
    "This pointer may point into the constant 'kh': a write through the copy would change it";

  it.each([
    ["gp := kh.PT;", 7],
    ["ap[1] := kh.PT;", 10],
    ["rr := kh.PR;", 7],
    ["gp := SEL(b, nk.PT, kh.PT);", 21],
    ["gp := kh.PT + 0;", 7],
    ["r := Fn(kh.PT);", 9],
    ["r := Fn(p := kh.PT);", 14],
  ])("warns where it is copied, an error under --strict: %s", (stmt, col) => {
    expect(run(source(stmt)).errors).toEqual([]);
    expect(run(source(stmt)).warnings).toContain(`2:${col}: ${message}`);
    expect(run(source(stmt), { strict: true }).errors).toContain(
      `2:${col}: ${message}`,
    );
  });

  it("warns in an initial value", () => {
    const { warnings } = run(
      program(
        "gp : POINTER TO S := kh.PT; END_VAR VAR CONSTANT kh : K := (s := (v := 1));",
        "gp^.v := 5;",
        DECLS,
      ),
    );
    expect(warnings.some((w) => w.endsWith(message))).toBe(true);
  });

  it("does not report a pointer to a variable, a read or a comparison", () => {
    expect(
      run(
        source(
          "gp := kh.PG;\ngp := nk.PT;\nr := kh.PT^.v;\nb := kh.PT = gp;\nr := Fn(nk.PT);",
        ),
      ),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("is accepted where ADR of a constant is", () => {
    const { errors, warnings } = run(source("gp := kh.PT;"), {
      features: TWINCAT.features,
    });
    expect(errors).toEqual([]);
    expect(warnings.some((w) => w.endsWith(message))).toBe(false);
  });
});

describe("iec-3: a FOR control variable changed by a call in the body", () => {
  const sites = (source: string): string[] =>
    run(source, { dialect: "iec-3" })
      .warnings.filter((w) => w.includes("FOR control variable"))
      .map((w) => (w.match(/^\d+:\d+|\(here[^)]*\)/g) ?? []).join(" "));

  const DECLS = `VAR_GLOBAL gi : INT; gq : REF_TO INT; END_VAR
FUNCTION Fd : INT
VAR_EXTERNAL gi : INT; END_VAR
gi := 0;
END_FUNCTION
FUNCTION Fz : INT
VAR_EXTERNAL gi : INT; END_VAR
VAR q : REF_TO INT; END_VAR
q := REF(gi); q^ := 0;
END_FUNCTION
FUNCTION Fset : INT
VAR_EXTERNAL gi : INT; gq : REF_TO INT; END_VAR
gq := REF(gi);
END_FUNCTION
FUNCTION Fown : INT
VAR gi : INT; q : REF_TO INT; END_VAR
q := REF(gi); q^ := 0; gi := 3;
END_FUNCTION
FUNCTION Fread : INT
VAR_EXTERNAL gi : INT; END_VAR
VAR q : REF_TO INT; END_VAR
q := REF(gi); Fread := q^;
END_FUNCTION
FUNCTION Fdeep : INT
Fdeep := Fz();
END_FUNCTION
FUNCTION_BLOCK Gb
VAR_EXTERNAL gi : INT; END_VAR
METHOD M : INT
gi := 0;
END_METHOD
gi := 0;
END_FUNCTION_BLOCK
`;
  const main = (body: string): string =>
    `PROGRAM Main VAR_EXTERNAL gi : INT; gq : REF_TO INT; END_VAR VAR k : INT; g : Gb; END_VAR
FOR gi := 0 TO 3 DO
${body}
END_FOR;
END_PROGRAM
${DECLS}`;

  it.each([
    ["k := Fz();", "3:6 (here by the call of 'Fz')"],
    ["k := Fd();", "3:6 (here by the call of 'Fd')"],
    ["k := Fdeep();", "3:6 (here by the call of 'Fdeep')"],
    ["g();", "3:1 (here by the call of 'g')"],
    ["k := g.M();", "3:6 (here by the call of 'M')"],
    ["gq^ := 0;", "3:1 (here through a reference to it)"],
  ])("warns: %s", (body, site) => {
    expect(sites(main(body))).toEqual([site]);
  });

  it("does not warn for another variable of the name or a read", () => {
    expect(sites(main("k := Fown();\nk := Fread();\nk := Fset();"))).toEqual(
      [],
    );
  });

  it("follows the members of the block's own instance only", () => {
    expect(
      sites(`FUNCTION_BLOCK Ba
VAR i : INT; END_VAR
METHOD W : INT
i := 0;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Bb EXTENDS Ba
VAR o : Ba; k : INT; END_VAR
METHOD L : INT
FOR i := 0 TO 3 DO
k := W();
k := THIS.W();
k := SUPER.W();
k := o.W();
END_FOR;
END_METHOD
END_FUNCTION_BLOCK
`),
    ).toEqual([
      "11:6 (here by the call of 'W')",
      "12:6 (here by the call of 'W')",
      "13:6 (here by the call of 'W')",
    ]);
  });

  it("gives no warning by default", () => {
    expect(
      run(main("k := Fz();")).warnings.filter((w) => w.includes("FOR")),
    ).toEqual([]);
  });
});
