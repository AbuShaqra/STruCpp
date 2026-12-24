// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature string_byte_index: `s[i]` of a STRING is a BYTE and of a WSTRING a
 * WORD, counted from 0; without it Ed. 3's CHAR or WCHAR, counted from 1.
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

const main = (declarations: string, body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..7] OF DINT; s : STRING := 'abc'; ${declarations} END_VAR ${body} END_PROGRAM\n`;

interface Run {
  title: string;
  source: string;
  expected: string;
  lib?: string;
}

const RUNS: Run[] = [
  {
    title: "read, up to the declared length",
    source: main(
      'b : BYTE; c : USINT; i : INT; w : WSTRING := "abc"; v : WORD;',
      "b := s[0]; c := s[1]; i := s[2]; v := w[0]; r[0] := b; r[1] := c; r[2] := i; r[3] := s[3]; r[4] := s[80]; r[5] := v;",
    ),
    expected: "97 98 99 0 0 97",
  },
  {
    title: "written, the end mark too",
    source: main(
      "i : INT; w : WSTRING(3);",
      "s[0] := 65; s[i + 1] := 16#42; s[2] := BYTE#0; r[0] := LEN(s); s[2] := 67; IF s = 'ABC' THEN r[1] := 1; END_IF w[0] := 16#263A; r[2] := w[0]; r[3] := LEN(w);",
    ),
    expected: "2 1 9786 1",
  },
  {
    title: "compared, a CASE selector, bits and arithmetic",
    source: main(
      "i : INT;",
      "IF s[0] = 97 THEN r[0] := 1; END_IF CASE s[1] OF 97: r[1] := 1; 98..100: r[1] := 2; END_CASE s[0].1 := TRUE; r[2] := s[0]; FOR i := 0 TO LEN(s) - 1 DO s[i] := s[i] + 1; END_FOR IF s = 'dcd' THEN r[3] := 1; END_IF r[4] := MAX(s[0], s[1]);",
    ),
    expected: "1 2 99 1 100",
  },
  {
    title: "pointers, references and an output bound to it",
    source:
      "FUNCTION FO : INT VAR_OUTPUT o : BYTE; END_VAR o := 88; END_FUNCTION FUNCTION FI : BYTE VAR_IN_OUT b : BYTE; END_VAR b := b + 1; FI := b; END_FUNCTION\n" +
      main(
        "p : POINTER TO BYTE; q : POINTER TO STRING; e : REFERENCE TO BYTE;",
        "p := ADR(s[1]); q := ADR(s); r[0] := p^; p^ := q^[0]; r[1] := s[1]; e REF= s[0]; e := 66; r[2] := s[0]; q^[2] := 68; r[3] := s[2]; r[4] := SIZEOF(s[0]); FO(o => s[1]); r[5] := s[1]; r[6] := FI(s[1]);",
      ),
    expected: "98 97 66 68 1 88 89",
  },
  {
    title: "elements, members, aliases and parameters",
    source:
      "TYPE T : STRUCT n : STRING(5) := 'xyz'; a : ARRAY[0..1] OF STRING(4); END_STRUCT S9 : STRING(9); END_TYPE FUNCTION FN : BYTE VAR_INPUT t : STRING; END_VAR FN := t[2]; END_FUNCTION\n" +
      main(
        "a : ARRAY[0..2] OF STRING := [3('abc')]; t : T; v : S9 := 'hello';",
        "a[1][2] := 53; r[0] := a[1][2]; r[1] := t.n[2]; t.a[1][0] := 70; r[2] := t.a[1][0]; v[0] := 72; r[3] := v[0]; r[4] := FN(s);",
      ),
    expected: "53 122 70 72 99",
  },
  {
    title: "the result of a FUNCTION under its name",
    source:
      "TYPE T : STRUCT n : STRING(5); a : ARRAY[0..1] OF INT; END_STRUCT END_TYPE FUNCTION FN : STRING FN := 'xx'; FN[1] := 121; END_FUNCTION FUNCTION FT : T FT.n[0] := 65; FT.a[1] := 4; END_FUNCTION\n" +
      main(
        "z : STRING; t : T;",
        "z := FN(); r[0] := z[1]; t := FT(); r[1] := t.n[0]; r[2] := t.a[1];",
      ),
    expected: "121 65 4",
  },
  {
    title: "strings of a library",
    source: main(
      "k : LS.LT;",
      "r[0] := LS.FL('hi'); r[1] := LS.lg[1]; r[2] := k.t[2]; k.t[2] := 65; r[3] := k.t[2];",
    ),
    lib: "FUNCTION FL : BYTE VAR_INPUT s : STRING; END_VAR FL := s[0]; END_FUNCTION VAR_GLOBAL lg : STRING := 'mn'; END_VAR TYPE LT : STRUCT t : STRING(7) := 'uvw'; END_STRUCT END_TYPE",
    expected: "104 110 119 65",
  },
];

const PROPERTIES =
  "INTERFACE IP PROPERTY Q : STRING GET END_GET END_PROPERTY END_INTERFACE TYPE TS : STRUCT n : STRING(5) := 'xyz'; END_STRUCT END_TYPE FUNCTION_BLOCK B IMPLEMENTS IP VAR z : STRING := 'mno'; t9 : TS; v : WSTRING := \"mno\"; END_VAR PROPERTY Q : STRING GET Q := z; END_GET END_PROPERTY PROPERTY W : WSTRING GET W := v; END_GET END_PROPERTY PROPERTY T : TS GET T := t9; END_GET END_PROPERTY METHOD A : INT A := Q[1] + THIS^.Q[0]; END_METHOD END_FUNCTION_BLOCK\n";
const UNION =
  "TYPE UT : STRUCT n : STRING(4); END_STRUCT AL : STRING(7); U : UNION s : STRING(7); b : ARRAY[0..7] OF BYTE; w : WSTRING(3); sa : ARRAY[0..1] OF STRING(3); st : UT; al : AL; END_UNION END_TYPE\n";

RUNS.push(
  {
    title: "the value of a PROPERTY",
    source:
      PROPERTIES +
      main(
        "b : B; q : IP;",
        "q := b; r[0] := b.Q[1]; r[1] := b.Q[0]; r[2] := b.A(); r[3] := q.Q[1]; r[4] := b.T.n[1]; r[5] := b.W[1]; r[6] := b.Q[80];",
      ),
    expected: "110 109 219 110 121 110 0",
  },
  {
    title: "a member of a UNION",
    source:
      UNION +
      main(
        "u : U; p : POINTER TO BYTE; i : INT := 1;",
        "u.s := 'abc'; r[0] := u.s[i]; u.s[1] := 66; r[1] := u.b[1]; p := ADR(u.s[2]); r[2] := p^; r[3] := u.st.n[0] + u.al[0]; IF u.s[0].0 THEN r[4] := 1; END_IF u.w := \"ab\"; r[5] := u.w[1]; u.sa[1][0] := 65; r[6] := u.b[4];",
      ),
    expected: "98 66 99 194 1 98 65",
  },
  {
    title: "bits behind members and elements",
    source:
      "TYPE TS : STRUCT s : STRING; b : ARRAY[0..1] OF BYTE; w : ARRAY[0..1] OF STRING; END_STRUCT END_TYPE\n" +
      main(
        "t : TS; a : ARRAY[0..1] OF STRING; p : POINTER TO TS; w : WSTRING;",
        "t.s[0].3 := TRUE; r[0] := t.s[0]; a[1][0].3 := TRUE; r[1] := a[1][0]; t.b[1].7 := TRUE; r[2] := t.b[1]; t.w[1][0].1 := TRUE; r[3] := t.w[1][0]; p := ADR(t); p^.s[0].0 := TRUE; r[4] := t.s[0]; w[0].15 := TRUE; r[5] := w[0];",
      ),
    expected: "8 8 128 2 9 32768",
  },
);

const errorsOf = (source: string, dialect?: "iec-3"): string[] =>
  compile(
    source,
    dialect === undefined ? { features: FEATURES } : { dialect },
  ).errors.map((e) => e.message);

describe("string_byte_index refusals", () => {
  it.each([
    ["s[0] := 'a';", "Cannot assign STRING to BYTE"],
    [
      "IF s[0] = 'a' THEN r[0] := 1; END_IF",
      "Cannot compare BYTE with STRING; a STRING compares only with a STRING",
    ],
    ["s := s[0];", "Cannot assign BYTE to STRING"],
    ["r[0] := t[6];", "The index 6 of a string is outside 0..5"],
    ["r[0] := s[-1];", "The index -1 of a string is outside 0..80"],
    ["s[0].8 := TRUE;", "Bit index 8 is out of range for type BYTE (0..7)"],
  ])("%s", (body, message) => {
    expect(errorsOf(main("t : STRING(5);", body))).toEqual([message]);
  });

  it("a constant index past an alias's or a PROPERTY's length", () => {
    const types =
      "TYPE S9 : STRING(9); S10 : S9; END_TYPE FUNCTION_BLOCK BQ PROPERTY Q : STRING(5) GET Q := 'a'; END_GET END_PROPERTY END_FUNCTION_BLOCK\n";
    expect(
      errorsOf(
        types +
          main(
            "x : S10; b : BQ;",
            "r[0] := x[9]; r[0] := x[10]; r[0] := b.Q[5]; r[0] := b.Q[6];",
          ),
      ),
    ).toEqual([
      "The index 10 of a string is outside 0..9",
      "The index 6 of a string is outside 0..5",
    ]);
  });

  it("iec-3 keeps the CHAR counted from 1", () => {
    const program = (body: string): string =>
      `PROGRAM Main VAR s : STRING := 'abc'; c : CHAR; b : BYTE; END_VAR ${body} END_PROGRAM\n`;
    expect(errorsOf(program("c := s[1];"), "iec-3")).toEqual([]);
    expect(errorsOf(program("b := s[1];"), "iec-3")).toEqual([
      "Cannot assign CHAR to BYTE",
    ]);
  });
});

describe.skipIf(!hasGpp)("string_byte_index (g++)", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-string-index-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (
    title: string,
    source: string,
    count: number,
    options: Parameters<typeof compile>[1],
    start = "strucpp::Program_MAIN p;",
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: title.replace(/\W+/g, "_").slice(0, 40),
      mainCode: `int main() {
  ${start}
  try {
    p.run();
  } catch (const std::exception& e) {
    std::cout << e.what();
    return 0;
  }
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
}`,
    }).trim();
  };

  it.each(RUNS)("$title", ({ title, source, expected, lib }) => {
    const libraries =
      lib === undefined
        ? []
        : [
            compileStlib([{ fileName: "LS.st", source: lib }], {
              name: "LS",
              version: "1.0.0",
              namespace: "LS",
              features: FEATURES,
            }).archive,
          ];
    expect(
      run(title, source, expected.split(" ").length, {
        features: FEATURES,
        libraries,
      }),
    ).toBe(expected);
  });

  it("a shared string", () => {
    const source = `FUNCTION O1 : INT VAR_OUTPUT o : BYTE; END_VAR o := 70; END_FUNCTION FUNCTION O2 : INT VAR_IN_OUT o : BYTE; END_VAR o := o + 1; O2 := o; END_FUNCTION
PROGRAM Main VAR_EXTERNAL g : STRING; w : WSTRING; END_VAR VAR r : ARRAY[0..7] OF DINT; i : INT; END_VAR
r[0] := g[1]; r[1] := g[80]; r[2] := w[1]; WHILE g[i] <> 0 DO i := i + 1; END_WHILE r[3] := i;
g[0] := g[2]; r[4] := g[0]; O1(o => g[1]); r[5] := g[1]; r[6] := O2(g[0]); r[7] := g[0]; END_PROGRAM
CONFIGURATION C VAR_GLOBAL g : STRING := 'abc'; w : WSTRING := "abc"; END_VAR RESOURCE R ON P TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM M WITH T : Main; END_RESOURCE END_CONFIGURATION
`;
    expect(
      run(
        "shared",
        source,
        8,
        { features: FEATURES },
        "static strucpp::Configuration_C c; auto& p = c.M;",
      ),
    ).toBe("98 0 98 3 99 70 100 100");
  });

  it("an index past the declared length is a fault", () => {
    expect(
      run("fault", main("i : INT := 81;", "r[0] := s[i];"), 1, {
        features: FEATURES,
      }),
    ).toContain("String index out of bounds");
  });

  it("counts from 1 in iec-3", () => {
    const source =
      "PROGRAM Main VAR r : ARRAY[0..0] OF DINT; s : STRING := 'abc'; END_VAR IF s[1] = CHAR#'a' THEN r[0] := 1; END_IF END_PROGRAM\n";
    expect(run("iec", source, 1, { dialect: "iec-3" })).toBe("1");
  });
});
