// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Checks for forms that passed and failed g++ (a TYPE holding itself, an
 * address assigned to a REFERENCE TO, a duration, date or string stored
 * into a subrange), the FOR loop altering what it was given, the C++ of
 * interface VAR_IN_OUTs and CASE ranges, and creation-order stores through
 * MEMCPY and methods.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { orderAllGlobals } from "../../src/semantic/global-order.js";
import type { CompileOptions } from "../../src/types.js";

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["--strict", { strict: true }],
];

const REFS = ["+pointer_to", "+reference_to", "+ref_assign"];

function diagnostics(
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
  };
}

describe("a TYPE holding itself by value", () => {
  it.each(MODES)("is an error, one per cycle (%s)", (_, mode) => {
    const { errors } = diagnostics(
      `TYPE Ty_A : Ty_B; END_TYPE
TYPE Ty_B : Ty_A; END_TYPE
TYPE SA : STRUCT b : SB; END_STRUCT; END_TYPE
TYPE SB : STRUCT a : SA; END_STRUCT; END_TYPE
TYPE AA : ARRAY[0..1] OF AA; END_TYPE
TYPE SC : STRUCT a : ARRAY[0..2] OF SC; END_STRUCT; END_TYPE
PROGRAM P
END_PROGRAM`,
      mode,
    );
    expect(errors.filter((e) => e.includes("holds itself"))).toHaveLength(4);
    expect(errors).toContain(
      "TYPE 'SA' holds itself (SA.b -> SB.a -> SA); a STRUCT or alias may refer to itself only through POINTER TO or REFERENCE TO",
    );
  });

  it("through a POINTER TO or REFERENCE TO it is accepted", () => {
    const { errors } = diagnostics(
      `TYPE SN : STRUCT next : POINTER TO SN; r : REFERENCE TO SN; v : INT;
  arr : ARRAY[0..1] OF POINTER TO SN; END_STRUCT; END_TYPE
PROGRAM P
VAR n : SN; END_VAR
END_PROGRAM`,
      { features: REFS },
    );
    expect(errors).toEqual([]);
  });
});

describe("an address assigned to a REFERENCE TO", () => {
  it.each(MODES)("is refused into a narrower referent (%s)", (_, mode) => {
    const { errors } = diagnostics(
      `PROGRAM P
VAR g : INT := 4; r : REFERENCE TO INT; END_VAR
r := REF(g);
END_PROGRAM`,
      { ...mode, features: REFS },
    );
    expect(errors).toEqual([
      "'r' is a REFERENCE TO: assigning REF() to it writes the address into what it refers to; rebind it with REF=",
    ]);
  });

  it("names a member as written, beside a TYPE of the variable's name", () => {
    const { errors } = diagnostics(
      `TYPE S : STRUCT r : REFERENCE TO INT; END_STRUCT; END_TYPE
PROGRAM P
VAR g : INT := 4; s : S; END_VAR
s.r := ADR(g);
END_PROGRAM`,
      { features: REFS },
    );
    expect(errors).toEqual([
      "'s.r' is a REFERENCE TO: assigning ADR() to it writes the address into what it refers to; rebind it with REF=",
    ]);
  });

  it("is accepted into a 64-bit integer referent, and REF= rebinds", () => {
    const { errors } = diagnostics(
      `PROGRAM P
VAR g : INT := 4; w : LWORD; r : REFERENCE TO LWORD; q : REFERENCE TO INT; END_VAR
r REF= w;
r := ADR(g);
q REF= g;
END_PROGRAM`,
      { features: REFS },
    );
    expect(errors).toEqual([]);
  });
});

describe("a duration, date or string stored into a subrange", () => {
  it.each(MODES)("is checked as into its base (%s)", (_, mode) => {
    const { errors } = diagnostics(
      `TYPE SR : INT(0..100); END_TYPE
PROGRAM P
VAR s : SR; t : TIME := T#5ms; st : STRING := '5'; d : DATE; n : INT := 3; END_VAR
s := t;
s := st;
s := d;
s := n;
END_PROGRAM`,
      mode,
    );
    expect(errors).toEqual([
      "Cannot assign TIME to INT",
      "Cannot assign STRING to INT",
      "Cannot assign DATE to INT",
    ]);
  });
});

describe("a FOR loop altering what it was given (7.3.3.4.2)", () => {
  const SOURCE = `FUNCTION Bump : INT
VAR_IN_OUT c : INT; END_VAR
c := c + 1;
Bump := 3;
END_FUNCTION
FUNCTION Peek : INT
VAR_IN_OUT c : INT; END_VAR
Peek := c;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_OUTPUT o : INT := 2; END_VAR
VAR_IN_OUT io : INT; END_VAR
io := io + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK SumArr
VAR_IN_OUT data : ARRAY[*] OF INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM P
VAR i : INT; j : INT; n : INT := 5; k : INT; m : INT := 4; s : INT := 1; fb : FB;
  a : ARRAY[0..3] OF INT; sa : SumArr; END_VAR
FOR i := 1 TO n DO n := n - 1; END_FOR;
FOR i := 1 TO 10 DO i := i + 1; END_FOR;
FOR i := 1 TO 10 BY s DO fb(o => s, io := k); END_FOR;
FOR i := 1 TO 10 DO FOR i := 1 TO 2 DO k := 1; END_FOR; END_FOR;
FOR i := 1 TO m DO k := Bump(m); END_FOR;
FOR i := 1 TO m DO k := Peek(m) + Peek(i); END_FOR;
FOR i := 1 TO Bump(k) DO j := Peek(k); END_FOR;
FOR i := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO sa(data := a); END_FOR;
FOR i := 1 TO n DO k := n; j := j + 1; END_FOR;
END_PROGRAM`;
  const EXPECTED = [
    "The FOR loop alters 'n', which its final value or increment reads (IEC 61131-3 7.3.3.4.2)",
    "The FOR loop alters its control variable 'i' (IEC 61131-3 7.3.3.4.2)",
    "The FOR loop alters 's', which its final value or increment reads (IEC 61131-3 7.3.3.4.2)",
    "The FOR loop alters its control variable 'i' (IEC 61131-3 7.3.3.4.2)",
    "The FOR loop alters 'm', which its final value or increment reads (IEC 61131-3 7.3.3.4.2)",
  ];

  it("warns by default where the store is provable; the loop runs as written", () => {
    const { errors, warnings } = diagnostics(SOURCE);
    expect(errors).toEqual([]);
    expect(warnings.filter((w) => w.includes("7.3.3.4.2"))).toEqual(
      EXPECTED.map((m) => `${m}; the loop runs as written`),
    );
  });

  it.each(MODES.slice(1))("is an error under %s", (_, mode) => {
    const { errors } = diagnostics(SOURCE, mode);
    expect(errors.filter((e) => e.includes("7.3.3.4.2"))).toEqual(EXPECTED);
  });

  it("under iec-3 the error replaces the Ed. 3 warning at the same place", () => {
    const { warnings } = diagnostics(SOURCE, { dialect: "iec-3" });
    // Only the read-only in-out Peek(i) keeps the Ed. 3 warning
    expect(
      warnings.filter((w) => w.includes("FOR control variable 'i'")),
    ).toHaveLength(1);
  });
});

describe("the C++ of interface VAR_IN_OUTs and CASE ranges", () => {
  it("an interface in-out is the caller's interface variable; an instance given binds a temporary", () => {
    const r = compile(
      `INTERFACE I_X
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FX IMPLEMENTS I_X
METHOD M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Use : INT
VAR_IN_OUT A : I_X; END_VAR
Use := A.M();
END_FUNCTION
FUNCTION_BLOCK FU
VAR_IN_OUT A : I_X; END_VAR
END_FUNCTION_BLOCK
PROGRAM P
VAR fx : FX; i : I_X; r : INT; fu : FU; END_VAR
r := Use(A := fx) + Use(A := i);
fu(A := i);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("IEC_INT USE(IEC_ITF<I_X>& A);");
    expect(r.headerCode).toContain("IEC_INOUT<IEC_ITF<I_X>> A;");
    expect(r.cppCode).toContain("USE(strucpp::itf_inout<IEC_ITF<I_X>>(FX_))");
    expect(r.cppCode).toContain("USE(I)");
    expect(r.cppCode).toContain("FU_.A.bind(I);");
  });

  it("a CASE whose ranges are literals stays a switch; one with a named bound compares", () => {
    const r = compile(
      `TYPE XE : (LA, LB, LC); END_TYPE
PROGRAM P
VAR i : INT; e : XE; r : INT; END_VAR
CASE i OF 1..3: r := 1; END_CASE
CASE e OF LA..LB: r := 1; LC: r := 2; END_CASE
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("switch (I) {");
    expect(r.cppCode).toMatch(
      /\{ auto&& (__case_sel_\d+) = E;\n\s+if \(\(\1 >= XE::LA && \1 <= XE::LB\)\) \{/,
    );
    expect(r.cppCode).not.toContain("// range to");
  });
});

describe("global creation order through MEMCPY and methods", () => {
  const order = (source: string): string[] => {
    const r = compile(source, {
      headerFileName: "generated.hpp",
      features: ["+pointer_to"],
    });
    expect(r.errors).toEqual([]);
    return orderAllGlobals(r.ast!).order.map((i) => i.name.toUpperCase());
  };
  const READER = `FUNCTION Q : INT
VAR_EXTERNAL gr : INT; END_VAR
Q := gr;
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gs : INT; END_VAR
R := gs;
END_FUNCTION
PROGRAM P
END_PROGRAM
`;

  it("MEMCPY into a global, by ADR or through a pointer, is a store", () => {
    for (const store of [
      "MEMCPY(ADR(gs), ADR(v), 2);",
      "p := ADR(gs); MEMCPY(p, ADR(v), 2);",
      "MEMCPY(DESTADDR := ADR(gs), SRCADDR := ADR(v), N := 2);",
    ]) {
      expect(
        order(`FUNCTION W : INT
VAR_EXTERNAL gs : INT; END_VAR
VAR v : INT := 9; p : POINTER TO INT; END_VAR
${store}
W := 0;
END_FUNCTION
VAR_GLOBAL gs : INT := 1; gq : INT := Q(); gw : INT := W(); gr : INT := R(); END_VAR
${READER}`),
      ).toEqual(["GS", "GW", "GR", "GQ"]);
    }
  });

  it("a method, a body or a member FB call storing into a global instance is a store into it", () => {
    for (const call of [
      "W := gf.Set();",
      "gf(); W := 0;",
      "W := gf.inner.Set();",
    ]) {
      expect(
        order(`FUNCTION_BLOCK FI
VAR_OUTPUT v : INT := 1; END_VAR
METHOD Set : INT
v := 9;
END_METHOD
v := 9;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_OUTPUT v : INT := 1; inner : FI; END_VAR
METHOD Set : INT
Set := 0;
v := 9;
END_METHOD
v := 9;
END_FUNCTION_BLOCK
FUNCTION W : INT
VAR_EXTERNAL gf : FB; END_VAR
${call}
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gf : FB; END_VAR
R := gf.v + gf.inner.v;
END_FUNCTION
FUNCTION Q : INT
VAR_EXTERNAL gr : INT; END_VAR
Q := gr;
END_FUNCTION
VAR_GLOBAL gf : FB; gq : INT := Q(); gw : INT := W(); gr : INT := R(); END_VAR
PROGRAM P
END_PROGRAM
`),
      ).toEqual(["GF", "GW", "GR", "GQ"]);
    }
  });

  it("a method storing only into its own locals is no store", () => {
    expect(
      order(`FUNCTION_BLOCK FB
VAR_OUTPUT v : INT := 1; END_VAR
METHOD Get : INT
VAR t : INT; END_VAR
t := 9;
Get := v + t;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION W : INT
VAR_EXTERNAL gf : FB; END_VAR
W := gf.Get();
END_FUNCTION
FUNCTION R : INT
VAR_EXTERNAL gf : FB; END_VAR
R := gf.v;
END_FUNCTION
FUNCTION Q : INT
VAR_EXTERNAL gr : INT; END_VAR
Q := gr;
END_FUNCTION
VAR_GLOBAL gf : FB; gq : INT := Q(); gw : INT := W(); gr : INT := R(); END_VAR
PROGRAM P
END_PROGRAM
`),
    ).toEqual(["GF", "GR", "GQ", "GW"]);
  });
});

describe("overlapping CASE labels with a constant or enumeration bound", () => {
  const SOURCE = `TYPE XE : (LA := 10, LB := 20, LC := 30, LD := 40); END_TYPE
PROGRAM P
VAR CONSTANT N : INT := 5; END_VAR
VAR e : XE; i : INT; r : INT; END_VAR
CASE e OF LA..LC: r := 1; LB..LD: r := 3; END_CASE;
CASE e OF XE#LA..XE#LD: r := 1; XE#LC: r := 3; END_CASE;
CASE i OF 1..N: r := 1; 3: r := 3; END_CASE;
CASE i OF 1..N: r := 1; 6..9: r := 3; END_CASE;
END_PROGRAM`;

  it("warns by default (the first label that matches runs)", () => {
    const { errors, warnings } = diagnostics(SOURCE);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      "CASE label 20..40 overlaps an earlier label; only the first that matches runs",
      "CASE label LC overlaps an earlier label; only the first that matches runs",
      "CASE label 3 overlaps an earlier label; only the first that matches runs",
    ]);
  });

  it("is a duplicate label under --strict", () => {
    expect(
      diagnostics(SOURCE, { strict: true }).errors.filter((e) =>
        e.startsWith("Duplicate CASE label"),
      ),
    ).toEqual([
      "Duplicate CASE label 20..40",
      "Duplicate CASE label LC",
      "Duplicate CASE label 3",
    ]);
  });
});
