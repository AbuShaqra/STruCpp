// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 127: names and constants that failed g++: an undeclared name and
 * an enumeration value as a STRING length, a CASE label naming a variable,
 * a CONFIGURATION global sharing a FUNCTION's name, and a subrange from
 * LINT's minimum literal.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errors = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

describe("S21 item 127: names and constants that fail g++", () => {
  it("refuses an undeclared name and an enumeration value as a STRING length", () => {
    expect(
      errors(`TYPE E : (EA, EB); END_TYPE
PROGRAM P
VAR s : STRING(NOPE); t : WSTRING(EB); END_VAR
END_PROGRAM
`),
    ).toEqual([
      "The length of STRING(NOPE) must be an integer constant whose value is known here: 'NOPE' is not declared",
      "The length of WSTRING(EB) must be an integer constant whose value is known here: 'EB' is an enumeration value",
    ]);
  });

  it("refuses a CONFIGURATION constant and a VAR_EXTERNAL variable as a STRING length", () => {
    const config = `CONFIGURATION Cfg
VAR_GLOBAL CONSTANT NC : INT := 7; END_VAR
VAR_GLOBAL G : INT; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;
    expect(
      errors(`${config}PROGRAM Main
VAR s : STRING(NC); t : STRING(G); END_VAR
END_PROGRAM
`),
    ).toEqual([
      "The length of STRING(NC) must be an integer constant whose value is known here: 'NC' is a constant of CONFIGURATION 'Cfg', which a POU names only through VAR_EXTERNAL CONSTANT",
      "The length of STRING(G) must be an integer constant whose value is known here: 'G' is not declared",
    ]);
    expect(
      errors(`${config}PROGRAM Main
VAR_EXTERNAL G : INT; END_VAR
VAR t : STRING(G); END_VAR
END_PROGRAM
`),
    ).toEqual([
      "The length of STRING(G) must be an integer constant whose value is known here: 'G' has none",
    ]);
  });

  it("keeps a known constant, a supplied constant and a VAR_EXTERNAL CONSTANT", () => {
    const r = compile(
      `CONFIGURATION Cfg
VAR_GLOBAL CONSTANT NC : INT := 7; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : Main;
END_RESOURCE
END_CONFIGURATION
VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT NC : INT; END_VAR
VAR CONSTANT M : INT := 4; END_VAR
VAR a : STRING(N); b : STRING(M); c : STRING(NC); d : STRING(SLEN); END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp", globalConstants: { SLEN: 12 } },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("IECStringVar<3> A");
    expect(r.headerCode).toContain("IECStringVar<4> B");
    expect(r.headerCode).toContain("IECStringVar<7> C");
    expect(r.headerCode).toContain("IECStringVar<SLEN> D");
  });

  it("refuses a CASE label naming a variable, or using one", () => {
    expect(
      errors(`PROGRAM P
VAR i, k : INT; a : ARRAY[0..1] OF INT; END_VAR
CASE i OF
  k: i := 1;
  k + 1: i := 2;
  a[0]: i := 3;
END_CASE;
END_PROGRAM
`),
    ).toEqual([
      "CASE label is not a constant expression: 'k' is a variable",
      "CASE label is not a constant expression: 'k' is a variable",
      "CASE label is not a constant expression: 'a' is a variable",
    ]);
  });

  it("compares the selector for a CASE label naming a constant", () => {
    const r = compile(
      `VAR_GLOBAL CONSTANT G : INT := 2; END_VAR
PROGRAM P
VAR CONSTANT L : INT := 3; END_VAR
VAR i, out : INT; END_VAR
CASE i OF
  G: out := 1;
  L + 1: out := 2;
END_CASE;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("if ((__case_sel_0 == G))");
    expect(r.cppCode).toContain("iec_add");
    expect(r.cppCode).not.toContain("case G:");
  });

  it.each([
    ["FUNCTION", "a FUNCTION", "FUNCTION G1 : INT\nG1 := 2;\nEND_FUNCTION"],
    [
      "FUNCTION_BLOCK",
      "a FUNCTION_BLOCK",
      "FUNCTION_BLOCK G1\nEND_FUNCTION_BLOCK",
    ],
    ["PROGRAM", "a PROGRAM", "PROGRAM G1\nEND_PROGRAM"],
    ["TYPE", "a TYPE", "TYPE G1 : INT; END_TYPE"],
  ])(
    "refuses a CONFIGURATION global named like a %s",
    (_kind, noun, declaration) => {
      expect(
        errors(`CONFIGURATION Cfg
VAR_GLOBAL G1 : INT := 1; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM Main WITH T : Main;
END_RESOURCE
END_CONFIGURATION
${declaration}
PROGRAM Main
VAR x : INT; END_VAR
END_PROGRAM
`).filter((m) => m.includes("CONFIGURATION CFG")),
      ).toEqual([
        `Global 'G1' of CONFIGURATION CFG is also declared as ${noun}; rename one of them`,
      ]);
    },
  );

  it("writes a subrange from LINT's minimum literal as a signed C++ constant", () => {
    const r = compile(
      `TYPE R : LINT(-9223372036854775808..9223372036854775807); END_TYPE
PROGRAM P
VAR r : R; v : LINT(-9223372036854775808..10); END_VAR
r := -9223372036854775808;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain(
      "constexpr LINT_t R_MIN = (-9223372036854775807LL - 1);",
    );
    expect(r.headerCode).toContain(
      "constexpr LINT_t R_MAX = 9223372036854775807;",
    );
    expect(r.headerCode).toContain(
      "constexpr LINT_t __INLINE_SUBRANGE_P_V_MIN = (-9223372036854775807LL - 1);",
    );
    expect(r.headerCode).not.toContain("9223372036854775808ULL");
    expect(r.cppCode).toContain("(-9223372036854775807LL - 1)");
    expect(r.cppCode).not.toContain("9223372036854775808ULL");
  });
});
