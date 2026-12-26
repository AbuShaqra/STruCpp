// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: STRING and WSTRING code that ran with a wrong value: LEN and FIND as
 * signed INTs, the checks and values of members and elements of a FUNCTION's
 * own result, `s[i]` of a string held raw, a library's FUNCTION named like a
 * runtime template, the digits of a REAL's text, TO_STRING of a long STRING
 * and negative lengths and positions. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { TWINCAT_WITHOUT_LIBRARIES } from "../support/twincat-profile.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf-8",
  ),
) as DialectProfile;

type Options = NonNullable<Parameters<typeof compile>[1]>;

const build = (source: string, options: Options = {}) =>
  compile(source, { headerFileName: "generated.hpp", ...options });
const errorsOf = (source: string, options?: Options): string[] =>
  build(source, options).errors.map((e) => e.message);

const library = (source: string): StlibArchive => {
  const lib = compileStlib([{ source, fileName: "lib.st" }], {
    name: "LA",
    version: "1.0.0",
    namespace: "LA",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
  );
};

const TYPES = `TYPE
REC : STRUCT n : INT; c : CHAR; t : TIME; s : STRING(5); a : ARRAY[0..2] OF INT; p : POINTER TO INT; END_STRUCT;
AC : ARRAY[0..2] OF CHAR;
AD : ARRAY[0..2] OF DINT;
SA : STRING(6);
WA : WSTRING(6);
KRT : STRUCT s : SA; END_STRUCT;
KAT : ARRAY[0..1] OF SA;
END_TYPE
`;

describe.skipIf(!hasGpp)("string values — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-strvalues-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The values of the variables `names` of Main after one cycle, strings in quotes. */
  const run = (source: string, names: string[], options?: Options): string => {
    const result = build(source, options);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `strvalues_${++n}`,
      mainCode: `#include <iostream>
using namespace strucpp;
template<size_t N> void show(const IECStringVar<N>& s) { std::cout << "'" << s.c_str() << "' "; }
template<typename T> void show(const T& v) { std::cout.precision(17); std::cout << +iec_unwrap(v) << " "; }
int main() {
    static Program_MAIN p;
    try { p.run(); } catch (const std::exception& e) { std::cout << e.what() << " "; }
    ${names.map((m) => `show(p.${m.toUpperCase()});`).join("\n    ")}
    return 0;
}
`,
    });
  };

  it("LEN and FIND are signed INTs beside a negative number", () => {
    const body = (q: string): string => `PROGRAM Main
VAR s : ${q === '"' ? "WSTRING" : "STRING"} := ${q}abc${q}; n : INT := -1; m : INT := -6; d : DINT := -1;
a, b, c, e, f : BOOL; g, h, i, j, k, l : INT; r : REAL; t : STRING;
ini : BOOL := FIND(${q}abc${q}, ${q}z${q}) > -1; END_VAR
a := n < LEN(s); b := FIND(s, ${q}z${q}) > -1; c := LEN(s) <= -1; e := d < LEN(s); f := d < LEN(${q}abc${q});
g := m / LEN(s); h := m MOD LEN(s); i := MAX(n, LEN(s)); j := MIN(LEN(s), n); k := LIMIT(n, FIND(s, ${q}z${q}), 5);
r := m / LEN(s); t := INT_TO_STRING(m / LEN(s));
FOR n := -1 TO LEN(s) DO l := l + 1; END_FOR
END_PROGRAM
`;
    const names = [..."abcefghijklrt", "ini"];
    for (const quote of ["'", '"']) {
      expect(run(body(quote), names)).toBe("1 1 0 1 1 -2 0 3 -1 0 5 -2 '-2' 1");
    }
  });

  it("a negative length or position counts as 0", () => {
    const source = `PROGRAM Main
VAR s : STRING := 'abc'; w : WSTRING := "abc"; m : INT := -1; u : ULINT := 18446744073709551615;
a, b, c, d, e, f, g, h, i : STRING; l : INT; END_VAR
a := LEFT('abc', m); b := LEFT(s, FIND(s, ',') - 1); c := DELETE(s, m, 1); d := RIGHT(s, m); e := MID(s, 2, m);
f := INSERT(s, 'x', m); g := REPLACE(s, 'x', m, 1); h := LEFT(s, -1); i := LEFT(s, u);
l := LEN(LEFT(w, m)) + LEN(RIGHT(w, m)) + LEN(MID(w, m, 1)) + LEN(DELETE(w, m, 1));
END_PROGRAM
`;
    expect(run(source, [..."abcdefghil"])).toBe(
      "'' '' 'abc' '' '' 'xabc' 'xabc' '' 'abc' 3",
    );
    expect(
      build(source)
        .warnings.map((w) => w.message)
        .filter((m) => m.includes("negative")),
    ).toEqual(["L of LEFT is -1: a negative length or position counts as 0"]);
  });

  it("the text of a REAL or LREAL reads back as the value", () => {
    const source = `PROGRAM Main
VAR x : LREAL := 1234.56789; r : REAL := 0.1; y : LREAL; a, b, c, d, e, f, g, h : STRING; ok : BOOL; END_VAR
a := LREAL_TO_STRING(123456789.125); b := REAL_TO_STRING(100000.5); c := REAL_TO_STRING(r); d := TO_STRING(r * 2.0);
e := REAL_TO_STRING(r + 0.2); f := LREAL_TO_STRING(1.5); g := LREAL_TO_STRING(1.0E300); h := TO_STRING(-x);
y := x / 3.0; ok := STRING_TO_LREAL(LREAL_TO_STRING(x)) = x AND STRING_TO_LREAL(TO_STRING(y)) = y
  AND STRING_TO_REAL(TO_STRING(r / 3.0)) = STRING_TO_REAL(REAL_TO_STRING(r / 3.0));
END_PROGRAM
`;
    expect(run(source, [..."abcdefgh", "ok"])).toBe(
      "'123456789.125' '100000.5' '0.1' '0.2' '0.3' '1.5' '1e+300' '-1234.56789' 1",
    );
  });

  it("TO_STRING keeps a STRING longer than 254", () => {
    const source = `PROGRAM Main
VAR s, t : STRING(400); i, a, b : INT; END_VAR
FOR i := 1 TO 40 DO s := CONCAT(s, '0123456789'); END_FOR
t := TO_STRING(s); a := LEN(t); b := LEN(TO_STRING(CONCAT(s, 'x')));
END_PROGRAM
`;
    expect(run(source, ["a", "b"])).toBe("400 400");
  });

  it("members and elements of a FUNCTION's own result have their types", () => {
    const source = `${TYPES}
FUNCTION F : REC
VAR b : BOOL; END_VAR
F.c := 'c'; F.s := 'abc'; F.s[1] := 'G'; F.n := 4; F.n := F.n + 1; F.n.4 := TRUE; F.a[1] := 7;
b := F.c = 'c'; IF b AND F.a[1] = 7 THEN F.a[2] := 9; END_IF;
END_FUNCTION
FUNCTION G : AC
G[1] := 'g'; IF G[1] = 'g' THEN G[2] := MAX(G[1], 'z'); END_IF;
CASE G[1] OF 'g': G[0] := 'q'; END_CASE
END_FUNCTION
FUNCTION H : STRING(5)
H := 'abc'; H[2] := 'X'; IF H[1] = 'a' THEN H[3] := 'Z'; END_IF;
END_FUNCTION
PROGRAM Main
VAR r : REC; a : AC; i, j, k : INT; s, t : STRING; b, c, d, e : BOOL; END_VAR
r := F(); a := G(); i := r.n; j := r.a[1]; k := r.a[2]; s := r.s; t := H();
b := r.c = 'c'; c := a[0] = 'q'; d := a[1] = 'g'; e := a[2] = 'z';
END_PROGRAM
`;
    expect(run(source, [..."ijkstbcde"])).toBe("21 7 9 'Gbc' 'aXZ' 1 1 1 1");
  });

  it("a FUNCTION fills the outputs and variables of the block it returns", () => {
    const source = `FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT q : INT; s : STRING(5); END_VAR
VAR v : INT; END_VAR
q := q + v + i;
END_FUNCTION_BLOCK
FUNCTION F : FB
F.i := 1; F.q := 40; F.s := 'abc'; F.v := 2;
END_FUNCTION
PROGRAM Main
VAR x : FB; a : INT; s : STRING; END_VAR
x := F(); x(); a := x.q; s := x.s;
END_PROGRAM
`;
    expect(run(source, ["a", "s"])).toBe("43 'abc'");
  });

  it("s[i] of a string held raw counts from 1", () => {
    const source = `${TYPES}
VAR_GLOBAL CONSTANT K : SA := 'klm'; KW : WA := "klm"; KR : KRT := (s := 'klm'); KA : KAT := ['klm', 'xyz']; END_VAR
FUNCTION FT : SA
VAR c : CHAR; END_VAR
FT := 'klm'; c := FT[1]; FT[1] := FT[2]; FT[2] := c;
END_FUNCTION
FUNCTION FS : KRT
FS.s := 'klm'; IF FS.s[1] = 'k' THEN FS.s[3] := 'y'; END_IF;
END_FUNCTION
FUNCTION FA1 : KAT
FA1[1] := 'klm'; IF FA1[1][1] = 'k' THEN FA1[1][3] := 'z'; END_IF;
END_FUNCTION
FUNCTION_BLOCK FBX
VAR_INPUT CONSTANT ci : SA := 'klm'; END_VAR
VAR_OUTPUT q : BOOL; END_VAR
VAR v : SA := 'klm'; END_VAR
VAR CONSTANT ck : SA := 'klm'; END_VAR
METHOD PUBLIC M : SA
M := 'klm'; M[1] := 'w';
END_METHOD
PROPERTY PUBLIC P : SA
GET
P := v; P[1] := 'p';
END_GET
END_PROPERTY
q := ck[1] = 'k' AND ci[2] = 'l';
CASE ck[3] OF 'm': q := q; ELSE q := FALSE; END_CASE
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : FBX; r : KRT; ar : KAT; a, b, c, d, e, f, g : BOOL; s, t, u, v : STRING; i : INT := 5; z : CHAR; END_VAR
VAR CONSTANT pk : SA := 'klm'; END_VAR
a := K[1] = 'k'; b := KW[1] = "k"; c := KR.s[1] = 'k'; d := KA[0][1] = 'k'; e := MAX(pk[1], 'a') = 'k';
s := FT(); r := FS(); t := r.s; ar := FA1(); u := ar[1]; v := x.M(); x(); f := x.q; g := x.P[2] = 'l';
z := K[i];
END_PROGRAM
`;
    expect(run(source, [..."abcdefgstuv"])).toMatch(
      /^String index out of bounds: 5 .* 1 1 1 1 1 1 1 'lkm' 'kly' 'klz' 'wlm'$/,
    );
    const lib = library(`TYPE SL : STRING(5); END_TYPE
VAR_GLOBAL CONSTANT LK : SL := 'klm'; END_VAR
FUNCTION LF : SL
LF := 'abc'; LF[1] := LK[2];
END_FUNCTION`);
    expect(
      run(
        `PROGRAM Main
VAR a : BOOL; s : STRING; END_VAR
a := LK[1] = 'k'; s := LF();
END_PROGRAM
`,
        ["a", "s"],
        { libraries: [lib] },
      ),
    ).toBe("1 'lbc'");
  });

  it("s[i] of a string held raw is a unit from 0 with string_byte_index", () => {
    const source = `${TYPES}
VAR_GLOBAL CONSTANT K : SA := 'klm'; KR : KRT := (s := 'klm'); END_VAR
FUNCTION FT : SA
FT := 'klm'; FT[0] := FT[1];
END_FUNCTION
FUNCTION FS : KRT
FS.s := 'klm'; FS.s[2] := 65;
END_FUNCTION
PROGRAM Main
VAR r : KRT; a, b : BYTE; s, t : STRING; END_VAR
a := K[0]; b := KR.s[1]; s := FT(); r := FS(); t := r.s;
END_PROGRAM
`;
    expect(
      run(source, [..."abst"], { dialectIO: nodeDialectIO, dialect: TWINCAT }),
    ).toBe("107 108 'llm' 'klA'");
  });

  it("a library's FUNCTION is called where the runtime has a template of its name", () => {
    const lib = library(`TYPE S7 : STRING(7); END_TYPE
FUNCTION UPPERCASE : STRING VAR_INPUT s : STRING; END_VAR UPPERCASE := 'own'; END_FUNCTION
FUNCTION LOWERCASE : STRING VAR_INPUT s : STRING; n : INT := 3; END_VAR LOWERCASE := 'own'; END_FUNCTION
FUNCTION TRIM : STRING(9) VAR_INPUT s : STRING(9); END_VAR TRIM := 'own'; END_FUNCTION
FUNCTION CODE : INT VAR_INPUT s : S7; END_VAR CODE := 77; END_FUNCTION
FUNCTION LEN : INT VAR_INPUT s : STRING; END_VAR LEN := 88; END_FUNCTION
FUNCTION INNER : STRING VAR_INPUT s : STRING(10); END_VAR INNER := UPPERCASE(s); END_FUNCTION`);
    const source = (
      qualified: string,
    ): string => `TYPE ST : STRUCT m : STRING(6); END_STRUCT; END_TYPE
PROGRAM Main
VAR k : STRING(10) := 'k'; s : STRING := 'kk'; t : ST;
a, b, c, d, e, f, g : STRING; h, i, j, l : INT; END_VAR
a := UPPERCASE(s); b := UPPERCASE(k); c := LOWERCASE(k); d := TRIM(CONCAT(k, 'b')); e := TRIM(s := t.m); f := INNER(k);
g := ${qualified}UPPERCASE(k);
h := CODE(k); i := LEN(k); j := LEN(s); l := LEN('abc');
END_PROGRAM
`;
    const names = [..."abcdefghijl"];
    const own = "'own' 'own' 'own' 'own' 'own' 'own' 'own' 77 88 88 88";
    expect(run(source(""), names, { libraries: [lib] })).toBe(own);
    expect(
      run(source("LA."), names, {
        libraries: [lib],
        ...TWINCAT_WITHOUT_LIBRARIES,
      }),
    ).toBe(own);
  });
});

describe("the own result's members and elements are checked as a variable's", () => {
  const cases: Array<[string, string, string]> = [
    ["REC", "F.n := 'abc';", "Cannot assign STRING to INT"],
    ["REC", "F.c := 5;", "Cannot assign INT to CHAR"],
    ["REC", "F.s := 5;", "Cannot assign INT to STRING"],
    ["REC", 'F.s := "w";', "Cannot assign WSTRING to STRING"],
    ["REC", "F.t := 7;", "Cannot assign INT to TIME"],
    ["REC", "n := F.s;", "Cannot assign STRING to INT"],
    ["REC", "F.zz := 1;", "STRUCT 'REC' has no member 'zz'"],
    ["REC", "b := F.s = 5;", "Cannot compare STRING with INT"],
    ["REC", "F.a := 3;", "Cannot assign a single value to an array"],
    ["REC", "F.p := 1.5;", "A REAL is not an address"],
    ["AD", "F[0] := 'abc';", "Cannot assign STRING to DINT"],
    ["AC", "F[1] := 'ab';", "Cannot assign STRING to CHAR"],
    ["STRING(5)", 'F[1] := "wide";', "Cannot assign WSTRING to CHAR"],
    ["STRING(5)", "F[1, 2] := 'a';", "A STRING takes one index"],
  ];
  it.each(cases)("%s: %s", (type, statement, message) => {
    const body = `VAR n : INT; b : BOOL; END_VAR\n${statement}\n`;
    const inFunction = errorsOf(
      `${TYPES}FUNCTION F : ${type}\n${body}END_FUNCTION\n`,
    );
    const inMethod = errorsOf(
      `${TYPES}FUNCTION_BLOCK FB\nMETHOD PUBLIC F : ${type}\n${body}END_METHOD\nEND_FUNCTION_BLOCK\n`,
    );
    expect(inFunction).toHaveLength(1);
    expect(inFunction[0]).toContain(message);
    expect(inMethod).toEqual(inFunction);
  });
});
