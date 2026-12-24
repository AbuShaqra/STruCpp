// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * METHODs reached through an alias of a block and their access, lists holding
 * a returned REFERENCE TO, an enumeration value named like a library's TYPE,
 * copies of constants in bounds, conversions of string literals.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const main = (declarations: string, body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..7] OF DINT; ${declarations} END_VAR ${body} END_PROGRAM\n`;

const BLOCK = `FUNCTION_BLOCK FA VAR_INPUT i : INT := 1; END_VAR VAR_OUTPUT q : INT; END_VAR
METHOD MC : INT MC := 5; END_METHOD METHOD PRIVATE MA : INT MA := 3; END_METHOD METHOD PROTECTED MB : INT MB := 4; END_METHOD
PROPERTY PQ : INT GET PQ := 6; END_GET END_PROPERTY q := q + i; END_FUNCTION_BLOCK
TYPE TA : FA; TB : TA; TS : STRUCT m : TA; END_STRUCT; AR : ARRAY[0..1] OF TA; END_TYPE
`;
const RETURNS = `VAR_GLOBAL cnt : INT; gv : INT := 13; END_VAR
FUNCTION Rx : REFERENCE TO INT cnt := cnt + 1; Rx REF= gv; END_FUNCTION
FUNCTION_BLOCK FM VAR n : INT := 6; END_VAR METHOD MR : REFERENCE TO INT MR REF= n; END_METHOD END_FUNCTION_BLOCK
`;
const CONSTANTS = `TYPE TS : STRUCT m : INT := 3; a : ARRAY[0..2] OF INT := [4, 5, 6]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KA : ARRAY[0..1] OF INT := [2, 7]; KB : ARRAY[0..1] OF INT := KA; S1 : TS := (m := 8); S2 : TS := S1; W : WORD := 16#8; END_VAR
`;

const library = (): StlibArchive =>
  compileStlib(
    [{ fileName: "LA.st", source: "TYPE EE : (e1 := 5, e2) INT; END_TYPE\n" }],
    { name: "LA", version: "1.0.0", namespace: "la" },
  ).archive;

/** Title, program, the first values of its `r`. */
const RUNS: Array<[string, string, string]> = [
  [
    "calls through elements, members, pointers and references of an alias",
    BLOCK +
      main(
        "a : ARRAY[0..1] OF TA; s : TS; v : AR; b : TB; p : POINTER TO TB; f : REFERENCE TO TA;",
        "p := ADR(b); f REF= b; r[0] := a[1].MC(); r[1] := s.m.MC(); r[2] := v[0].MC(); r[3] := p^.MC(); f(i := 4); r[4] := b.q; r[5] := f.MC() + f.PQ;",
      ),
    "5 5 5 5 4 11",
  ],
  [
    "a PROTECTED METHOD on another instance from a derived block",
    BLOCK +
      "FUNCTION_BLOCK FD EXTENDS FA VAR o : FA; a : ARRAY[0..1] OF TA; p : POINTER TO FA; END_VAR METHOD T : INT T := o.MB() + MB(); END_METHOD METHOD U : INT p := ADR(o); U := a[1].MB() + p^.MB(); END_METHOD END_FUNCTION_BLOCK\nFUNCTION_BLOCK FE EXTENDS FA VAR s : FD; END_VAR METHOD V : INT V := s.MB(); END_METHOD END_FUNCTION_BLOCK\n" +
      main("d : FD; e : FE;", "r[0] := d.T(); r[1] := d.U(); r[2] := e.V();"),
    "8 8 4",
  ],
  [
    "a returned REFERENCE TO in lists",
    RETURNS +
      main(
        "f : FM; k : ARRAY[0..2] OF INT; m : ARRAY[0..1] OF INT := [Rx(), 2]; x : ARRAY[0..1] OF REAL;",
        "k := [f.MR(), (Rx()), gv]; x := [Rx(), 2.5]; r[0] := k[0]; r[1] := k[1]; r[2] := k[2]; r[3] := m[0]; r[4] := TO_INT(x[0]); r[5] := cnt;",
      ),
    "6 13 13 13 13 3",
  ],
  [
    "bounds from copies of constants, named arguments and a constant's bit",
    CONSTANTS +
      main(
        "a : ARRAY[0..KB[1]] OF INT; b : ARRAY[0..S2.m] OF INT; c : ARRAY[0..S2.a[2]] OF INT; d : ARRAY[0..LIMIT(MX := 4, IN := 9, MN := 1)] OF INT; e : ARRAY[0..SEL(W.3, 2, 5)] OF INT;",
        "r[0] := UPPER_BOUND(a, 1); r[1] := UPPER_BOUND(b, 1); r[2] := UPPER_BOUND(c, 1); r[3] := UPPER_BOUND(d, 1); r[4] := UPPER_BOUND(e, 1);",
      ),
    "7 8 6 4 5",
  ],
  [
    "string literals converted to numbers and BOOL",
    main(
      "",
      "r[0] := TO_INT('12'); r[1] := STRING_TO_DINT('-13'); r[2] := WSTRING_TO_INT(\"14\"); r[3] := TO_DINT(STRING_TO_REAL('2.5') * 2); IF TO_BOOL('FALSE') THEN r[4] := 1; END_IF",
    ),
    "12 -13 14 5 0",
  ],
  [
    "an omitted output in UNTIL, and a loop of an LWORD over addresses",
    "VAR_GLOBAL c : INT; END_VAR FUNCTION F : INT VAR_INPUT x : INT; END_VAR VAR_OUTPUT o : INT; END_VAR c := c + 1; o := 1; F := x + c; END_FUNCTION\n" +
      main(
        "i, n : INT; a : ARRAY[0..2] OF INT; l : LWORD; e : POINTER TO INT;",
        "REPEAT i := i + 1; UNTIL F(i) > 8 END_REPEAT r[0] := i; FOR l := ADR(a) TO ADR(a[2]) BY 2 DO n := n + 1; END_FOR r[1] := n; e := ADR(a); FOR l := ADR(a[2]) TO e BY -2 DO n := n + 1; END_FOR r[2] := n;",
      ),
    "5 3 6",
  ],
  [
    "a returned REFERENCE TO a STRUCT compared",
    "TYPE TS : STRUCT m : INT := 3; END_STRUCT END_TYPE VAR_GLOBAL gs : TS; END_VAR FUNCTION RS : REFERENCE TO TS RS REF= gs; END_FUNCTION\n" +
      main(
        "s : TS;",
        "IF RS() = s THEN r[0] := 1; END_IF IF s <> (RS()) THEN r[1] := 1; END_IF IF RS() = RS() THEN r[2] := 1; END_IF",
      ),
    "1 0 1",
  ],
  [
    "VAR_TEMP started after what its values name",
    "FUNCTION_BLOCK FT VAR_TEMP a : INT := k; k : INT := 5; END_VAR VAR_OUTPUT q : INT; END_VAR q := a; k := 9; END_FUNCTION_BLOCK\n" +
      main("f : FT;", "f(); r[0] := f.q; f(); r[1] := f.q;"),
    "5 5",
  ],
  [
    "bounds of a REAL half and of copied REAL constants",
    "VAR_GLOBAL CONSTANT KR : REAL := 3.2; KS : REAL := KR; KL : LREAL := KS; END_VAR\n" +
      main(
        "a : ARRAY[0..TO_INT(2.5)] OF INT; b : ARRAY[TO_INT(-2.5)..TRUNC(KL)] OF INT;",
        "r[0] := UPPER_BOUND(a, 1); r[1] := LOWER_BOUND(b, 1); r[2] := UPPER_BOUND(b, 1); r[3] := TO_INT(2.5);",
      ),
    "3 -3 3 3",
  ],
  [
    "a returned reference to a block in an INTERFACE variable",
    "INTERFACE IQ METHOD Q : INT END_METHOD END_INTERFACE FUNCTION_BLOCK FQ IMPLEMENTS IQ VAR n : INT := 4; END_VAR METHOD Q : INT Q := n; END_METHOD END_FUNCTION_BLOCK TYPE TC : FQ; END_TYPE VAR_GLOBAL gq : FQ; END_VAR FUNCTION FR : REFERENCE TO FQ FR REF= gq; END_FUNCTION FUNCTION FT : REFERENCE TO TC FT REF= gq; END_FUNCTION FUNCTION FI : IQ FI := FR(); END_FUNCTION\n" +
      main(
        "i : IQ := FR(); j : ARRAY[0..1] OF IQ; k : IQ;",
        "r[0] := i.Q(); j[1] := FT(); r[1] := j[1].Q(); k := FR(); IF i = k AND NOT (j[1] <> i) THEN r[2] := 1; END_IF j[0] := FI(); r[3] := j[0].Q(); r[4] := FT().Q();",
      ),
    "4 4 1 4 4",
  ],
  [
    "an enumeration written as an ARRAY's element",
    "TYPE TA : ARRAY[0..1] OF (ta, tb := 3); TS : STRUCT m : ARRAY[0..1] OF (sa, sb := 7); END_STRUCT; END_TYPE\n" +
      main(
        "a : ARRAY[0..1] OF (ea, eb := 5) := [eb, ea]; n : ARRAY[0..1] OF ARRAY[0..1] OF (na, nb := 9); t : TA; s : TS;",
        "r[0] := a[0]; a[1] := eb; IF a[1] = eb THEN r[1] := 1; END_IF t[1] := tb; r[2] := t[1]; s.m[1] := sb; r[3] := s.m[1]; n[1][1] := nb; r[4] := n[1][1]; CASE a[0] OF eb: r[5] := 1; END_CASE",
      ),
    "5 1 3 7 9 1",
  ],
  [
    "an enumeration value named like a library's TYPE as a number",
    "TYPE Mode : (Off, EE := 4) INT; END_TYPE\n" +
      main(
        "m : ARRAY[Off..EE] OF INT; k : INT;",
        "m[EE] := 3; k := EE + 1; r[0] := m[4]; r[1] := k;",
      ),
    "3 5",
  ],
];

const errorsOf = (source: string): string[] =>
  compile(source, { features: FEATURES }).errors.map((e) => e.message);

describe("access to METHODs through an alias and on another instance", () => {
  it.each([
    ["a.MA()", "Cannot call PRIVATE method 'MA' of 'FA' from outside 'FA'."],
    ["a.MB()", "Cannot call PROTECTED method 'MB' of 'FA' from 'PROGRAM'."],
    ["e[1].MA()", "Cannot call PRIVATE method 'MA' of 'FA' from outside 'FA'."],
  ])("%s", (call, message) => {
    expect(
      errorsOf(
        BLOCK + main("a : TA; e : ARRAY[0..1] OF TA;", `r[0] := ${call};`),
      ),
    ).toEqual([message]);
  });

  it("refuses a PROTECTED one of a library's block on another instance", () => {
    const { archive } = compileStlib(
      [{ fileName: "LA.st", source: BLOCK.split("TYPE TA")[0]! }],
      { name: "LA", version: "1.0.0", namespace: "la" },
    );
    const source =
      "FUNCTION_BLOCK FD EXTENDS FA VAR o : FA; END_VAR METHOD T : INT T := o.MB() + MB(); END_METHOD END_FUNCTION_BLOCK\n" +
      main("d : FD;", "r[0] := d.T();");
    expect(
      compile(source, {
        features: FEATURES,
        libraries: [archive],
      }).errors.map((e) => e.message),
    ).toEqual([
      "Cannot call PROTECTED method 'MB' of 'FA' on another instance from 'FD'; a derived block calls it on itself only",
    ]);
  });
});

describe("comparisons of values that have none", () => {
  const TYPES = `INTERFACE IA METHOD M : INT END_METHOD END_INTERFACE FUNCTION_BLOCK FI IMPLEMENTS IA METHOD M : INT M := 1; END_METHOD END_FUNCTION_BLOCK
TYPE TS : STRUCT m : INT; END_STRUCT; EN : (ea, eb); END_TYPE
`;
  it.each([
    ["n = s", "= cannot compare INT with TS; compare a member of the STRUCT"],
    ["s <> 3", "<> cannot compare TS with INT; compare a member of the STRUCT"],
    ["e = s", "= cannot compare EN with TS; compare a member of the STRUCT"],
    [
      "s = 'a'",
      "= cannot compare TS with STRING; compare a member of the STRUCT",
    ],
    [
      "i = p",
      "Cannot compare IA with a pointer or an address; compare it with another interface variable",
    ],
    [
      "p <> i",
      "Cannot compare IA with a pointer or an address; compare it with another interface variable",
    ],
  ])("%s", (condition, message) => {
    const declarations =
      "s : TS; n : INT; e : EN; i, i2 : IA; f : FI; p : POINTER TO FI;";
    expect(
      errorsOf(
        TYPES + main(declarations, `IF ${condition} THEN n := 1; END_IF`),
      ),
    ).toEqual([message]);
    expect(
      errorsOf(
        TYPES +
          main(
            declarations,
            "p := ADR(f); i := f; i2 := p^; IF i = i2 AND i <> 0 AND s.m = n THEN n := 1; END_IF",
          ),
      ),
    ).toEqual([]);
  });

  it("takes an enumeration as an ARRAY's element with inline_enum_elements only", () => {
    const source = main("a : ARRAY[0..1] OF (ea, eb);", "a[1] := eb;");
    const refused = [
      "An enumeration as the element of an ARRAY needs the feature inline_enum_elements",
    ];
    expect(errorsOf(source)).toEqual([]);
    for (const options of [{}, { dialect: "iec-3" }]) {
      expect(compile(source, options).errors.map((e) => e.message)).toEqual(
        refused,
      );
    }
    const result =
      "FUNCTION F : ARRAY[0..1] OF (ea, eb) END_FUNCTION\n" + main("", "F();");
    expect(errorsOf(result)).toEqual([]);
    expect(
      compile(result, { dialect: "iec-3" }).errors.map((e) => e.message),
    ).toContain(refused[0]);
  });

  it("refuses a CASE label or selector that is no integer", () => {
    const label = (constant: string, l: string, selector = "i"): string[] =>
      errorsOf(
        main(
          `i : INT; p : POINTER TO INT; END_VAR VAR CONSTANT ${constant}`,
          `CASE ${selector} OF ${l}: r[0] := 1; END_CASE`,
        ),
      );
    const wrong = (type: string): string[] => [
      `CASE label of type ${type} does not match the selector of type INT`,
    ];
    expect(label("K : REAL := 1.5;", "K")).toEqual(wrong("REAL"));
    expect(label("K : TIME := T#1s;", "K")).toEqual(wrong("TIME"));
    expect(label("K : INT := 1;", "'a'")).toEqual(wrong("STRING"));
    expect(label("K : ARRAY[0..1] OF INT := [1, 2];", "K")).toEqual(
      wrong("ARRAY OF INT"),
    );
    expect(label("K : INT := 1;", "1 / 0")).toEqual([
      "CASE label divides by zero",
    ]);
    expect(label("K : INT := 1;", "K", "p")).toEqual([
      "CASE selector must be an integer, bit, or enum type, got POINTER TO INT",
    ]);
    expect(label("K : WORD := 1;", "K, 4 / 2, MAX(5, 6)")).toEqual([]);
  });

  it("names an inline enumeration by its variable", () => {
    expect(errorsOf(main("e : (ea, eb); s : STRING;", "s := e;"))).toEqual([
      "Cannot assign the inline enumeration of 'Main.e' to STRING",
    ]);
  });
});

describe.skipIf(!hasGpp)("block aliases and returned values (g++)", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-aliases-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(RUNS)("%s", (title, source, expected) => {
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries: title.includes("library") ? [library()] : [],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const count = expected.split(" ").length;
    const output = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: title.replace(/\W+/g, "_").slice(0, 30),
      mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
}`,
    });
    expect(output.trim()).toBe(expected);
  });
});
