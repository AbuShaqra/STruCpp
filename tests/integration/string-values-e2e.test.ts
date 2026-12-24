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
});
