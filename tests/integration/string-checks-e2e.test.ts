// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: numbers, BOOL and WSTRING to WSTRING, WSTRING to dates and times,
 * members of a FUNCTION's own result, one-character literals beside a
 * selection or MOVE, enumerations of characters and the runtime's text
 * helpers, built and run under g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const WIDE = `FUNCTION NINE : INT NINE := 9; END_FUNCTION
PROGRAM Main
VAR
  i : INT := -5; b : BOOL := TRUE; r : REAL := 1.5; lr : LREAL := -0.25; bt : BYTE := 5;
  lw : LWORD := 16#FFFFFFFFFFFFFFFF; ul : ULINT := 18446744073709551615; si : SINT := -3;
  ri : REF_TO INT; init : WSTRING := INT_TO_WSTRING(7);
  w : WSTRING(4) := "abcd"; l, m : WSTRING(400); n : INT; k : INT;
  o : STRING;
END_VAR
ri := REF(i);
o := WSTRING_TO_STRING(CONCAT(INT_TO_WSTRING(i), "|", TO_WSTRING(b), "|", REAL_TO_WSTRING(r), "|", TO_WSTRING(lr)));
o := CONCAT(o, '|', WSTRING_TO_STRING(CONCAT(BYTE_TO_WSTRING(bt), "|", TO_WSTRING(lw), "|", ULINT_TO_WSTRING(ul), "|", TO_WSTRING(si))));
o := CONCAT(o, '|', WSTRING_TO_STRING(CONCAT(TO_WSTRING(12), "|", BOOL_TO_WSTRING(FALSE), "|", TO_WSTRING(NINE() + 1), "|", TO_WSTRING(ri^), "|", init)));
o := CONCAT(o, '|', WSTRING_TO_STRING(TO_WSTRING(w)));
FOR k := 1 TO 300 DO l := CONCAT(l, "a"); END_FOR;
m := TO_WSTRING(l);
n := LEN(m);
END_PROGRAM
`;

const DATES = `TYPE WA : WSTRING(20); END_TYPE
PROGRAM Main
VAR
  w : WSTRING := "T#2s"; a : WA := "T#3s"; t : TIME := T#4s; d : DATE := D#2024-01-03; ok : BOOL;
END_VAR
ok := WSTRING_TO_TIME("T#1s") = T#1s AND TO_TIME(w) = T#2s AND TO_TIME(a) = T#3s
  AND WSTRING_TO_LTIME(w) = LTIME#2s AND +t = T#4s AND +d = D#2024-01-03
  AND WSTRING_TO_DATE("D#2024-01-03") = D#2024-01-03
  AND WSTRING_TO_LDATE("LDATE#2024-01-03") = LDATE#2024-01-03
  AND WSTRING_TO_TOD(CONCAT("TOD#00:00:0", "2")) = TOD#00:00:02
  AND WSTRING_TO_LTOD("LTOD#00:00:02") = LTOD#00:00:02
  AND WSTRING_TO_DT("DT#2024-01-01-00:00:09") = DT#2024-01-01-00:00:09
  AND WSTRING_TO_LDT("LDT#2024-01-01-00:00:09") = LDT#2024-01-01-00:00:09;
END_PROGRAM
`;

const RESULTS = `TYPE SA : STRING(6);
  R : STRUCT n : INT; c : CHAR; s : SA; p : REF_TO INT; t : TIME; END_STRUCT;
  AC : ARRAY[0..3] OF CHAR;
END_TYPE
VAR_GLOBAL g : INT := 4; END_VAR
FUNCTION FR : R
FR.n := 4; FR.c := 'c'; FR.t := T#1s; FR.t := FR.t * 2;
IF FR.c = 'c' THEN FR.n := FR.n + 1; END_IF;
CASE FR.c OF 'c': FR.n := FR.n + 10; END_CASE;
FR.p := REF(g); FR.p^ := 9; FR.n := FR.n + FR.p^;
FR.s := 'klm'; FR.s[1] := 'X';
IF FR.s[2] = 'l' THEN FR.s[3] := FR.s[1]; END_IF;
END_FUNCTION
FUNCTION FA : AC
FA[0] := 'x'; FA[1] := 'b';
IF FA[1] = 'b' THEN FA[2] := MAX(FA[1], 'k'); END_IF;
END_FUNCTION
FUNCTION FS : SA
FS := 'abc'; FS[2] := 'X';
IF FS[1] = 'a' THEN FS[1] := 'Q'; END_IF;
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M : R
M.p := REF(g); M.n := M.p^; M.s := 'abc'; M.s[1] := 'Z';
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r1, r2 : R; a : AC; f : FB; o : STRING; n : INT; ok : BOOL; END_VAR
r1 := FR(); r2 := f.M(); a := FA();
o := CONCAT(r1.s, '|', FS(), '|', r2.s);
n := r1.n * 100 + r2.n;
ok := r1.t = T#2s AND a[0] = 'x' AND a[2] = 'k';
END_PROGRAM
`;

const CHARS = `TYPE E : CHAR (EA := 'a', EB := 'b', EC, ED := 'z'); W : WCHAR (WA := "a", WB := "$20AC"); END_TYPE
PROGRAM Main
VAR
  c : CHAR := 'c'; d : CHAR; w : WCHAR; r : REF_TO CHAR; e1 : E; w1 : W := WB;
  s10 : STRING(10) := ' xY '; o : STRING; k, m : INT; ok : BOOL;
END_VAR
r := REF(c);
ok := MAX(r^, 'a') = 'c' AND SEL(TRUE, 'z', r^) = 'c' AND MUX(1, 'a', r^) = 'c'
  AND LIMIT('a', r^, 'z') = 'c' AND MOVE('c') = c AND MAX(MOVE('a'), c) = 'c' AND MOVE(r^) = 'c' AND w1 = WB;
CASE MAX(r^, 'a') OF 'a': k := 1; 'c': k := 2; END_CASE;
d := MOVE('x'); w := MOVE("y");
ok := ok AND d = 'x' AND w = "y";
e1 := EC;
CASE e1 OF EB: m := 1; EC: m := 2; ED: m := 3; END_CASE;
o := CONCAT(TRIM(s10), TRIM(' q '), UPPERCASE('ab'), LOWERCASE('CD'), CHR(65));
o := CONCAT(o, 'it$'s $$5');
END_PROGRAM
`;

describe.skipIf(!hasGpp)("string conversions and results — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-strchk-"));
    pchPath = createPCH(tempDir);
  }, 60_000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    options: object,
    testName: string,
    print: string,
  ): string => {
    const result = compile(source, {
      ...options,
      headerFileName: "generated.hpp",
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout << ${print}; return 0; }`,
    });
  };

  for (const [label, options] of [
    ["default", {}],
    ["iec-3", { dialect: "iec-3" }],
  ] as const) {
    const tag = label.replace(/\W/g, "_");
    it(`converts numbers, BOOL and WSTRING to WSTRING (${label})`, () => {
      expect(
        run(
          WIDE,
          options,
          `wide_${tag}`,
          `p.O.get().c_str() << " " << p.N.get()`,
        ),
      ).toBe(
        "-5|TRUE|1.5|-0.25|5|18446744073709551615|18446744073709551615|-3|12|FALSE|10|-5|7|abcd 300",
      );
    }, 60_000);

    it(`converts a WSTRING to every date and time type (${label})`, () => {
      expect(run(DATES, options, `dates_${tag}`, "p.OK.get()")).toBe("1");
    }, 60_000);

    it(`types the members and elements of a POU's own result (${label})`, () => {
      expect(
        run(
          RESULTS,
          options,
          `results_${tag}`,
          `p.O.get().c_str() << " " << p.N.get() << " " << p.OK.get()`,
        ),
      ).toBe("XlX|QXc|Zbc 2409 1");
    }, 60_000);

    it(`takes a one-character literal as a CHAR beside a dereference, in MOVE and in an enumeration (${label})`, () => {
      expect(
        run(
          CHARS,
          options,
          `chars_${tag}`,
          `p.O.get().c_str() << " " << p.OK.get() << p.K.get() << p.M.get()`,
        ),
      ).toBe("xYqABcdAit's $5 122");
    }, 60_000);

    it(`converts an enumeration of characters by its character or code (${label})`, () => {
      const source = `TYPE E : CHAR (EA := 127, EB, EC := 'a', ED); W : WCHAR (WA := "a", WB); END_TYPE
PROGRAM Main
VAR e1 : E := EB; e2 : E := ED; w1 : W := WB; hi, lo : INT; s : STRING; c : CHAR; END_VAR
hi := USINT_TO_INT(TO_USINT(e1)); lo := TO_INT(e2); s := CONCAT(TO_STRING(e2), WSTRING_TO_STRING(TO_WSTRING(w1))); c := TO_CHAR(e2);
END_PROGRAM
`;
      expect(
        run(
          source,
          options,
          `char_enum_${tag}`,
          `p.HI.get() << " " << p.LO.get() << " " << p.S.get().c_str() << p.C.get()`,
        ),
      ).toBe("128 98 bbb");
    }, 60_000);
  }
});
