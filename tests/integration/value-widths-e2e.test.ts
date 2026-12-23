// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The width a value is computed in, in a body and in a STRUCT default alike,
 * and the order of array indices that change each other's variables.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `TYPE AD : DINT; END_TYPE
VAR_GLOBAL CONSTANT KA : AD := 2000000000; K1 : DINT := 100000; KL : LINT := 5000000000; END_VAR
TYPE SC : STRUCT
  big : LINT := 2000000000 * 2 + KI; day : LINT := 60*60*24*365*100 + KI;
  alias : LINT := KA + KA; paren : LINT := (KL) + 1; one : DINT := (K1); two : DINT := (K1) * 2;
END_STRUCT END_TYPE
TYPE SM : STRUCT m : ARRAY[0..3, 0..3] OF INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FC VAR_INPUT v : INT; END_VAR VAR_IN_OUT w : INT; END_VAR w := w + v; END_FUNCTION_BLOCK
FUNCTION ADDTEN : INT VAR_IN_OUT o : INT; END_VAR o := o + 10; ADDTEN := o; END_FUNCTION
TYPE E8 : (U1 := 1, U2 := 201) USINT; END_TYPE
TYPE EI : (V1 := 1, V7 := 7); END_TYPE
VAR_GLOBAL CONSTANT KD : DINT := 2000000000; KI : INT := 30000; K7 : INT := 7; END_VAR
TYPE ST : STRUCT
  sum : LINT := KD + KD; int2 : DINT := KI + KI; enum2 : DINT := U2 + U2;
  lim : DINT := LIMIT(0, KI, 32000) + KI;
  notE : LINT := NOT V7; notK : LINT := NOT K7; notCall : LINT := NOT(K7);
END_STRUCT END_TYPE
FUNCTION_BLOCK FG VAR q : INT; END_VAR
METHOD PUBLIC GetRef : REFERENCE TO INT GetRef REF= q; END_METHOD
END_FUNCTION_BLOCK
FUNCTION FI : INT VAR_IN_OUT o : INT; END_VAR FI := o; o := o + 1; END_FUNCTION
TYPE MT : ARRAY[0..5, 0..5] OF STRING(40); END_TYPE
TYPE MI : ARRAY[0..5, 0..5] OF INT; END_TYPE
TYPE AI : INT; END_TYPE
TYPE AU : UINT; END_TYPE
TYPE SA : INT(-100..100); END_TYPE
INTERFACE IT1 METHOD G : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FBI IMPLEMENTS IT1 VAR z : INT; END_VAR METHOD PUBLIC G : INT G := z; END_METHOD END_FUNCTION_BLOCK
FUNCTION FAI : INT VAR_IN_OUT o : AI; END_VAR FAI := o; o := o + 100; END_FUNCTION
FUNCTION FIT : INT VAR_INPUT o : IT1; END_VAR FIT := o.G(); END_FUNCTION
FUNCTION FAU : AU FAU := 65528; END_FUNCTION
FUNCTION_BLOCK FP VAR ms : MT; mi : MI; END_VAR
PROPERTY PUBLIC P : MT GET P := ms; END_GET END_PROPERTY
PROPERTY PUBLIC N : MI GET N := mi; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;

const main = (variables: string, body: string): string => `${TYPES}PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; ${variables} END_VAR
${body}
END_PROGRAM
`;

const RUN: Array<[string, string, string, string]> = [
  [
    "indices of an ARRAY a PROPERTY returns by value",
    "f : FP; k : INT := 1;",
    `f.ms[1,2] := 'abcdefghijklmnopqrstuvwxyzabcdefgh'; f.mi[1,2] := 6; f.mi[2,1] := 7;
r[0] := LEN(f.P[FI(k), FI(k)]); r[1] := k; k := 1; r[2] := TO_DINT(f.N[FI(k), FI(k)]);`,
    "34 3 6 0 0 0",
  ],
  [
    "indices once for an in/out of an alias type, in order for REF=",
    "m : MI; k : INT := 1; q : REFERENCE TO INT;",
    `m[1,2] := 6; m[2,1] := 7; r[0] := FAI(m[FI(k), FI(k)]); r[1] := k; r[2] := m[1,2]; r[3] := m[2,1];
k := 1; q REF= m[FI(k), FI(k)]; r[4] := q; r[5] := k;`,
    "6 3 106 7 106 3",
  ],
  [
    "indices of a block taken as an INTERFACE",
    "mf : ARRAY[0..5, 0..5] OF FBI; k : INT := 1; it : IT1;",
    `mf[1,2].z := 6; mf[2,1].z := 7; it := mf[FI(k), FI(k)]; r[0] := it.G();
k := 1; r[1] := FIT(mf[FI(k), FI(k)]); r[2] := k;`,
    "6 6 3 0 0 0",
  ],
  [
    "NOT stored in a signed subrange",
    "sr : SA := 7; i : INT := 7; sd : INT(-100..100);",
    "sr := NOT sr; r[0] := sr; sr := NOT i; r[1] := sr; sd := NOT i; r[2] := sd;",
    "-8 -8 -8 0 0 0",
  ],
  [
    "an alias or subrange as the argument of X_TO_Y",
    "au : AU := 65528; ai : AI := -8; a : ARRAY[0..1] OF AU := [65528, 65528]; sr : SA := -8;",
    `r[0] := INT_TO_DINT(au); r[1] := UINT_TO_DINT(ai); r[2] := INT_TO_DINT(a[1]);
r[3] := UINT_TO_DINT(sr); r[4] := INT_TO_DINT(FAU());`,
    "-8 65528 -8 65528 -8 0",
  ],
  [
    "a selection of sums of one enumeration",
    "e : E8 := U2; g : BOOL := TRUE; e2 : E8;",
    `r[0] := SEL(g, E8.U1, e + e); r[1] := MUX(1, U1 + U1, e + e); r[2] := MAX(e, e + e);
e2 := MAX(e, E8.U1); r[3] := e2; r[4] := SEL(g, E8.U1, e);`,
    "402 402 402 201 201 0",
  ],
  [
    "a STRUCT default's untyped constant part and constants in parentheses",
    "s : SC; l : LINT;",
    `r[0] := LINT_TO_DINT(s.big / 1000); r[1] := LINT_TO_DINT(s.day / 1000);
l := KA + KA; IF s.alias = l AND l < 0 THEN r[2] := 1; END_IF
r[3] := LINT_TO_DINT(s.paren / 1000); r[4] := s.one; r[5] := s.two;`,
    "4000030 3153630 1 5000000 100000 200000",
  ],
  [
    "enumeration arithmetic as an argument, cut by a conversion only",
    "e : E8 := U2;",
    `r[0] := MAX(e + e, 5); r[1] := LIMIT(0, e + e, 1000); r[2] := SHL(e + e, 1);
r[3] := (e + e) OR 0; r[4] := TO_DINT(e + e); r[5] := USINT_TO_DINT(e + e);`,
    "402 402 804 402 146 146",
  ],
  [
    "the argument of X_TO_Y as an X",
    "u : UINT := 65528; w : WORD := 16#FFF8; i : INT := 7; d : DINT := 7; l : LINT;",
    `r[0] := INT_TO_DINT(u); r[1] := INT_TO_DINT(w); r[2] := INT_TO_DINT(NOT i);
l := DINT_TO_LINT(NOT d); r[3] := LINT_TO_DINT(l); r[4] := TO_DINT(NOT i); r[5] := INT_TO_DINT(i);`,
    "-8 -8 -8 -8 65528 7",
  ],
  [
    "a negative label of an unsigned selector: 32 bits are compared",
    "i : INT := 7; d : DINT := 7; l : LINT; u : UDINT := 4294967288;",
    `CASE NOT d OF -8: r[0] := 1; END_CASE CASE u OF -8: r[1] := 1; END_CASE
CASE NOT l OF -1: r[2] := 1; END_CASE CASE NOT i OF -8: r[3] := 1; ELSE r[3] := 2; END_CASE`,
    "1 1 1 2 0 0",
  ],
  [
    "indices in order where the element itself is needed",
    "m : ARRAY[0..3, 0..3] OF INT; k : INT := 1; k5 : INT; p : POINTER TO INT; f : FC;",
    `m[1, 2] := 6; m[2, 1] := 7; r[0] := ADDTEN(m[FI(k), FI(k)]); r[1] := m[1, 2]; r[2] := k;
k := 1; p := ADR(m[FI(k), FI(k)]); r[3] := p^; k := 1; f(v := 4, w := m[FI(k), FI(k)]); r[4] := m[1, 2];
k := 1; f(v := m[FI(k), FI(k)], w := k5); r[5] := k5;`,
    "16 16 3 16 20 20",
  ],
  [
    "indices in order through a pointer and in string functions",
    "s : SM; p : POINTER TO SM; q : POINTER TO ARRAY[0..3, 0..3] OF INT; t : ARRAY[0..3, 0..3] OF STRING; k : INT;",
    `s.m[1, 2] := 6; s.m[2, 1] := 7; p := ADR(s); q := ADR(s.m); t[1, 2] := 'abc';
k := 1; r[0] := p^.m[FI(k), FI(k)]; k := 1; r[1] := q^[FI(k), FI(k)];
k := 1; r[2] := LEN(t[FI(k), FI(k)]); k := 1; r[3] := TO_DINT(s.m[FI(k), FI(k)]); r[4] := k;`,
    "6 6 3 6 3 0",
  ],
  [
    "LIMIT, MAX and SEL of INTs in a sum",
    "d : DINT; k : INT := 200; m : INT := 32700; g : BOOL := TRUE;",
    `d := LIMIT(0, k, 200) + m; r[0] := d; d := MAX(k, 5) + m; r[1] := d;
d := SEL(g, 5, k) + m; r[2] := d;`,
    "32900 32900 32900 0 0 0",
  ],
  [
    "enumeration arithmetic as a number",
    "e : E8 := U2; d : DINT; l : LINT;",
    `d := e + e; r[0] := d; r[1] := (e + e) * 2; r[2] := -(e + e);
l := U2 + U2 + U2; r[3] := LINT_TO_DINT(l); IF e + e > 300 THEN r[4] := 1; END_IF
r[5] := (e + e) MOD 100;`,
    "402 804 -402 603 1 2",
  ],
  [
    "enumeration arithmetic cut where it is stored in its width",
    "e, f : E8 := U2; u : USINT; a : ARRAY[0..500] OF INT; i : DINT;",
    `u := e + e; r[0] := u; f := e + e; r[1] := f; a[e + e] := 7; r[2] := a[402];
FOR i := 400 TO e + e DO r[3] := r[3] + 1; END_FOR`,
    "146 146 7 3 0 0",
  ],
  [
    "STRUCT defaults as the same expressions in a body",
    "s : ST; l : LINT;",
    `l := KD + KD; IF s.sum = l AND l < 0 THEN r[0] := 1; END_IF r[1] := s.int2;
r[2] := s.enum2; r[3] := s.lim; l := s.notE; r[4] := LINT_TO_DINT(l);
IF s.notK = l AND s.notCall = l THEN r[5] := 1; END_IF`,
    "1 60000 402 60000 65528 1",
  ],
  [
    "NOT of a signed number is unsigned",
    "k : INT := 4321; s1 : SINT; e : EI := V7; l : LINT; d : DINT;",
    `l := NOT k; r[0] := LINT_TO_DINT(l); d := NOT(k); r[1] := d; l := NOT s1;
r[2] := LINT_TO_DINT(l); l := NOT e; r[3] := LINT_TO_DINT(l); k := NOT k; r[4] := k;
e := NOT e; e := NOT e; r[5] := e;`,
    "61214 61214 255 65528 -4322 7",
  ],
  [
    "SIZEOF of a REFERENCE TO as the size of its target",
    `f : FG; w : ARRAY[0..6] OF INT; q : REFERENCE TO INT; p : POINTER TO INT;
qa : REFERENCE TO ARRAY[0..6] OF INT;`,
    `r[0] := UDINT_TO_DINT(SIZEOF(q)); r[1] := UDINT_TO_DINT(SIZEOF(qa));
r[2] := UDINT_TO_DINT(SIZEOF(f.GetRef())); r[3] := UDINT_TO_DINT(SIZEOF(p));
r[4] := ULINT_TO_DINT(XSIZEOF(q));`,
    "2 14 2 8 2 0",
  ],
  [
    "NULL in a sum",
    "p : POINTER TO INT; x : LWORD;",
    "p := NULL + 1; IF p <> 0 THEN r[0] := 1; END_IF x := NULL + 5; r[1] := LWORD_TO_DINT(x);",
    "1 5 0 0 0 0",
  ],
];

for (const [kind, declared] of [
  ["INT", "k : INT := 1;"],
  ["copied enumeration", "k : EI := V1;"],
] as const) {
  const arrays = `${declared} a : ARRAY[0..9] OF INT; m : ARRAY[0..9, 0..9] OF INT;
n : ARRAY[0..9] OF ARRAY[0..9] OF INT; v : INT;`;
  RUN.push(
    [
      `the index before the value (${kind})`,
      arrays,
      "a[FI(k)] := 10 + FI(k); r[0] := a[1]; r[1] := k; a[k] := FI(k); r[2] := a[3];",
      "12 3 3 0 0 0",
    ],
    [
      `indices of a store from left to right (${kind})`,
      arrays,
      `m[FI(k), FI(k)] := 10 + FI(k); r[0] := m[1, 2]; r[1] := m[2, 1]; r[2] := k;
k := 1; n[FI(k)][FI(k)] := 5; r[3] := n[1][2]; r[4] := n[2][1];`,
      "13 0 4 5 0 0",
    ],
    [
      `indices of a read from left to right (${kind})`,
      arrays,
      `m[1, 2] := 6; m[2, 1] := 7; m[3, 4] := 8; v := m[FI(k), FI(k)]; r[0] := v;
k := 1; IF m[FI(k), FI(k)] = 6 THEN r[1] := 1; END_IF
k := 1; r[2] := ABS(m[FI(k), FI(k)]) * 10 + m[FI(k), FI(k)];`,
      "6 1 68 0 0 0",
    ],
  );
}

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("widths and index order", () => {
  let dir: string;
  let pch: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-value-widths-"));
    pch = createPCH(dir);
  }, 120_000);

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(RUN)("computes %s", (name, variables, body, expected) => {
    const { headerCode, cppCode, errors } = compile(main(variables, body), {
      headerFileName: "generated.hpp",
      features: FEATURES,
    });
    expect(errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      testName: name.replace(/\W+/g, "_"),
      headerCode,
      cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 6; i++) std::cout << (i ? " " : "") << (int32_t)p.R[i];
}
`,
    });
    expect(out.trim()).toBe(expected);
  });
});

describe("what a getter returns by value", () => {
  it("is never read through a reference into it", () => {
    const { cppCode, errors } = compile(
      main("f : FP; k : INT;", "r[0] := LEN(f.P[FI(k), FI(k)]);"),
      { features: FEATURES },
    );
    expect(errors).toEqual([]);
    expect(cppCode).toMatch(/iec_snapshot\([^;]*get_P\(\)/i);
    expect(cppCode).not.toContain("decltype(auto)");
  });
});

describe("a library's alias in a STRUCT default", () => {
  it("computes in the alias's base type", () => {
    const library = compileStlib(
      [{ fileName: "LA.st", source: "TYPE AD : DINT; END_TYPE" }],
      {
        name: "LA",
        version: "1.0.0",
        namespace: "la",
        stNamespace: "LA",
      },
    );
    expect(library.errors).toEqual([]);
    const result = compile(
      `VAR_GLOBAL CONSTANT KM : LA.AD := 2000000000; KN : DINT := 2000000000; END_VAR
TYPE S1 : STRUCT a : LINT := KM + KM; b : LINT := KN + KN; END_STRUCT END_TYPE
PROGRAM Main VAR s : S1; END_VAR END_PROGRAM`,
      { features: FEATURES, libraries: [library.archive] },
    );
    expect(result.errors).toEqual([]);
    const value = (field: string): string | undefined =>
      new RegExp(`IEC_LINT ${field}\\{?(.*?)\\}?;`, "i").exec(
        result.headerCode,
      )?.[1];
    expect(value("a")).toBeDefined();
    expect(value("a")).toBe(value("b"));
  });
});

describe("the switches of these values", () => {
  const messages = (body: string, off: string): string[] =>
    compile(main("k : INT; l : LINT; x : LWORD;", body), {
      features: FEATURES.filter((f) => f !== `+${off}`),
    }).errors.map((e) => e.message);

  it("NOT keeps the sign without unsigned_not", () => {
    const code = (features: string[]): string =>
      compile(main("k : INT; l : LINT;", "l := NOT k;"), { features }).cppCode;
    expect(code(FEATURES)).toContain("static_cast<UINT_t>(~");
    expect(code(FEATURES.filter((f) => f !== "+unsigned_not"))).not.toContain(
      "static_cast<UINT_t>(~",
    );
  });

  it("NOT of an INT stays refused under iec-3", () => {
    const { errors } = compile(
      "PROGRAM Main VAR k : INT; END_VAR k := NOT k; END_PROGRAM",
      { dialect: "iec-3" },
    );
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringContaining("NOT takes bit strings or BOOL"),
    ]);
  });

  it("NULL is no number without null_as_number", () => {
    expect(messages("x := NULL + 1;", "null_as_number")).toEqual([
      "NULL is an address, not a number to calculate with",
    ]);
  });
});
