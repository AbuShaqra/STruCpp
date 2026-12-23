// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 127: names and constants that failed g++: an undeclared name and
 * an enumeration value as a STRING length, a CASE label naming a variable,
 * a CONFIGURATION global sharing a FUNCTION's name, and a subrange from
 * LINT's minimum literal.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const errors = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

/** A library compiled from `source` and loaded as a consumer loads it. */
const archive = (name: string, source: string): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
  });
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
};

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

  it("allows a qualified enum CASE label when a variable shares the enum name", () => {
    const r = compile(
      `TYPE E : (EA, EB); END_TYPE
PROGRAM P
VAR e : E; END_VAR
CASE e OF E.EB: e := EA; END_CASE;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("case ::strucpp::E::EB:");
    expect(
      errors(`TYPE E : (EA, EB); END_TYPE
PROGRAM P
VAR e : E; END_VAR
CASE e OF E.NOPE: e := EA; END_CASE;
END_PROGRAM
`),
    ).toEqual(["'NOPE' is not a value of enumeration E"]);
  });

  it("diagnoses duplicate CASE labels naming inherited base constants", () => {
    const lib = archive(
      "LD",
      `FUNCTION_BLOCK LB VAR CONSTANT KN : INT := 2; END_VAR VAR x : INT; END_VAR END_FUNCTION_BLOCK`,
    );
    const src = `FUNCTION_BLOCK B
VAR CONSTANT K : INT := 2; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR i : INT; END_VAR
CASE i OF K: i := 1; 2: i := 2; END_CASE;
END_FUNCTION_BLOCK
FUNCTION_BLOCK L EXTENDS LB
VAR i : INT; END_VAR
CASE i OF KN: i := 1; 2: i := 2; END_CASE;
END_FUNCTION_BLOCK
PROGRAM P VAR d : D; l : L; END_VAR END_PROGRAM
`;
    const overlap =
      "CASE label 2 overlaps an earlier label; only the first that matches runs";
    expect(
      compile(src, {
        headerFileName: "generated.hpp",
        libraries: [lib],
      }).warnings.map((w) => w.message),
    ).toEqual([overlap, overlap]);
    expect(errors(src, { libraries: [lib], strict: true })).toEqual([
      "Duplicate CASE label 2",
      "Duplicate CASE label 2",
    ]);
  });

  it("compares CASE labels naming library, inherited and library-base constants", () => {
    const lib = archive(
      "LC",
      `VAR_GLOBAL CONSTANT LN : INT := 5; END_VAR
FUNCTION_BLOCK LB VAR CONSTANT KN : INT := 2; END_VAR VAR x : INT; END_VAR END_FUNCTION_BLOCK`,
    );
    const r = compile(
      `FUNCTION_BLOCK B
VAR CONSTANT K : INT := 2; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR i : INT; r : INT; END_VAR
CASE i OF K: r := 1; ELSE r := 0; END_CASE;
END_FUNCTION_BLOCK
FUNCTION_BLOCK L EXTENDS LB
VAR i : INT; r : INT; END_VAR
CASE i OF KN: r := 1; ELSE r := 0; END_CASE;
END_FUNCTION_BLOCK
PROGRAM P
VAR i, r : INT; d : D; l : L; END_VAR
CASE i OF LN + 1: r := 1; ELSE r := 0; END_CASE;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [lib] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("== K)");
    expect(r.cppCode).toContain("== KN)");
    expect(r.cppCode).toContain("iec_add");
    expect(r.cppCode).not.toContain("case K:");
    expect(r.cppCode).not.toContain("case KN:");
  });

  it("refuses a non-constant library global as a CASE label", () => {
    const lib = archive("LV", "VAR_GLOBAL V : INT := 3; END_VAR");
    expect(
      errors(
        `PROGRAM P VAR i : INT; END_VAR CASE i OF V: i := 1; END_CASE; END_PROGRAM
`,
        { libraries: [lib] },
      ),
    ).toEqual(["CASE label is not a constant expression: 'V' is a variable"]);
  });

  it("refuses library constants with no value as STRING lengths", () => {
    const lib = archive(
      "LO",
      "VAR_GLOBAL CONSTANT O : SINT := 100 + 100; END_VAR",
    );
    expect(
      errors(`PROGRAM P VAR s : STRING(O); END_VAR END_PROGRAM`, {
        libraries: [lib],
      }),
    ).toEqual([
      "The length of STRING(O) must be an integer constant whose value is known here: 'O' is a library constant, which carries no value here",
    ]);
    expect(
      errors(
        `TYPE T : STRING(O); END_TYPE PROGRAM P VAR s : T; END_VAR END_PROGRAM`,
        {
          libraries: [lib],
        },
      ),
    ).toEqual([
      "The length of STRING(O) must be an integer constant: 'O' is a library constant, which carries no value here",
    ]);
    const a = archive("LA", "VAR_GLOBAL CONSTANT NN : INT := 4; END_VAR");
    const b = archive("LBB", "VAR_GLOBAL CONSTANT NN : INT := 6; END_VAR");
    expect(
      errors(`PROGRAM P VAR s : STRING(NN); END_VAR END_PROGRAM`, {
        libraries: [a, b],
        features: ["+library_namespaces"],
      }),
    ).toEqual([
      "The length of STRING(NN) must be an integer constant whose value is known here: 'NN' is declared by more than one library, so it carries no value here",
    ]);
  });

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
