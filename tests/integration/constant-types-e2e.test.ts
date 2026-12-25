// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a named constant has the value its declared type holds, in subranges,
 * bounds, CASE and FOR; and the standard functions, conversions and loops that
 * read constants and mixed number types. Built and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const IEC3: Partial<CompileOptions> = { dialect: "iec-3" };

const check = (
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};

let tempDir = "";
let pchPath = "";
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-constant-types-"));
  pchPath = createPCH(tempDir);
}, 120_000);

afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The variables `names` of PROGRAM Main after one scan, or the fault it ends with. */
const run = (
  source: string,
  names: string[],
  options: Partial<CompileOptions> = {},
): string => {
  const r = compile(source, options);
  expect(r.errors).toEqual([]);
  const shown = names
    .map((n) => `<< " " << +strucpp::iec_unwrap(p.${n.toUpperCase()})`)
    .join(" ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `ct${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << "fault: " << e.what(); return 0; }
  std::cout ${shown};
}`,
  });
};

describe("a named constant has the value of its declared type", () => {
  const TYPES = `TYPE Q : INT (-10..10); S3 : SINT (-5..5); D5 : DINT (0..100000);
  B100 : INT (0..100); U : UDINT (0..4294967295); Al : INT;
  ST : STRUCT a : S3 := 0; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT W : INT := 16#FFFF; A1 : Al := 16#FFFE; X2 : INT := W; Y : INT := W - 1;
  H : UDINT := 4294967295; N : WORD := -1; B : BYTE := 300; S : SINT := 16#FF; END_VAR
FUNCTION F : INT VAR_INPUT x : S3; END_VAR F := x; END_FUNCTION
FUNCTION_BLOCK FB
VAR CONSTANT L : SINT := 16#FD; END_VAR
VAR s1 : Q := L; o : INT; END_VAR
METHOD PUBLIC M : INT
VAR CONSTANT V : INT := 16#FFF7; END_VAR
VAR q : Q; END_VAR
q := V; M := q;
END_METHOD
o := s1;
END_FUNCTION_BLOCK
`;

  it.skipIf(!hasGpp)("in stores, arguments and initial values", () => {
    expect(
      run(
        `${TYPES}PROGRAM Main
VAR q1, q2, q3, q4 : Q; d : D5; b1 : B100; u1 : U; f1, o, m, s2, e : INT;
  fb1 : FB; st1 : ST := (a := S); ar : ARRAY[0..1] OF S3 := [S, 2]; END_VAR
q1 := W; q2 := A1; q3 := X2; q4 := Y; d := N; b1 := B; u1 := H + 1; f1 := F(S);
fb1(); o := fb1.o; m := fb1.M(); s2 := st1.a; e := ar[0];
END_PROGRAM`,
        // prettier-ignore
        ["q1", "q2", "q3", "q4", "d", "b1", "u1", "f1", "o", "m", "s2", "e"],
      ),
    ).toBe("-1 -2 -1 -2 65535 44 0 -1 -3 -9 -1 -1");
  });

  it.skipIf(!hasGpp)(
    "in CASE labels, FOR and bounds, without a warning",
    () => {
      const source = `TYPE Q2 : INT (W..5); END_TYPE
VAR_GLOBAL CONSTANT W : INT := 16#FFFF; END_VAR
PROGRAM Main
VAR i, n, m : INT; k : INT := -1; z : Q2; ar : ARRAY[W..1] OF INT; r : INT; END_VAR
CASE k OF W: m := 5; END_CASE
FOR i := 0 TO W BY W DO n := n + 1; END_FOR
z := W; ar[-1] := 3; r := ar[W] + z;
END_PROGRAM`;
      expect(check(source)).toEqual({ errors: [], warnings: [] });
      expect(run(source, ["m", "n", "r"])).toBe("5 2 2");
    },
  );

  it("still refuses a value outside the subrange", () => {
    const { errors } =
      check(`TYPE Q : INT (-10..10); QL : DINT (0..100); END_TYPE
VAR_GLOBAL CONSTANT W : INT := 16#FFFF; US : USINT := 200; K : INT := 11; R : REAL := 50; END_VAR
PROGRAM Main
VAR q1 : Q; q2 : QL; END_VAR
q1 := K; q1 := W - 10; q2 := US + 100; q1 := -K; q1 := 16#FFFF; q2 := W; q1 := R;
END_PROGRAM`);
    expect(errors).toEqual(
      ["11", "-11", "300", "-11", "65535", "-1", "50"].map((v, i) =>
        i === 2 || i === 5
          ? `The value ${v} is outside the subrange 0..100 of 'q2'`
          : `The value ${v} is outside the subrange -10..10 of 'q1'`,
      ),
    );
  });
});

describe("a FOR over a subrange", () => {
  const S = `TYPE S : INT (2..9); END_TYPE\n`;

  it("refuses a constant start or end outside it", () => {
    const loop = (head: string): string[] =>
      check(`${S}VAR_GLOBAL CONSTANT Z : INT := 0; END_VAR
PROGRAM Main VAR s1 : S; n : INT; END_VAR
FOR s1 := ${head} DO n := n + s1; END_FOR
END_PROGRAM`).errors;
    const outside = (v: number): string =>
      `The value ${v} is outside the subrange 2..9 of 's1'`;
    expect(loop("0 TO 12")).toEqual([outside(0), outside(12)]);
    expect(loop("2 TO 10")).toEqual([outside(10)]);
    expect(loop("9 TO 1 BY -1")).toEqual([outside(1)]);
    // The body sees 2 and 9 only, or nothing
    expect(loop("2 TO 10 BY 7")).toEqual([]);
    expect(loop("2 TO Z")).toEqual([]);
    expect(loop("2 TO 9")).toEqual([]);
    expect(loop("9 TO 2 BY -1")).toEqual([]);
  });

  it.skipIf(!hasGpp)(
    "may step past its end, and faults on a value the body sees",
    () => {
      const source = (last: string): string => `${S}VAR_GLOBAL g : S; END_VAR
FUNCTION F : S VAR_INPUT z : INT; END_VAR
FOR F := 2 TO z DO ; END_FOR F := 3;
END_FUNCTION
FUNCTION_BLOCK FB VAR s : S; x : INT; END_VAR
METHOD PUBLIC M VAR_INPUT z : INT; END_VAR
FOR s := 9 TO z BY -1 DO x := x + s; END_FOR
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR s1 : S; n, k, f1, x : INT; r : REFERENCE TO S; b : FB; one : INT := 1; END_VAR
VAR_EXTERNAL g : S; END_VAR
FOR s1 := 2 TO 9 DO n := n + s1; END_FOR
FOR s1 := 9 TO 2 BY -1 DO n := n + s1; END_FOR
FOR s1 := 2 TO one DO n := 99; END_FOR
FOR g := 2 TO 9 DO k := k + g; END_FOR
r REF= s1; FOR r := 2 TO 9 BY 1 DO k := k + r; END_FOR
f1 := F(9); b.M(${last}); x := b.x;
END_PROGRAM`;
      const names = ["n", "k", "f1", "x"];
      expect(run(source("2"), names)).toBe("88 88 3 44");
      expect(run(source("1"), names)).toMatch(
        /^fault: Value 1 outside 2\.\.9 stored in s in FB\.M/i,
      );
      expect(
        run(
          `${S}PROGRAM Main VAR s1 : S; a : INT; n : INT; END_VAR
FOR s1 := a TO 9 DO n := n + 1; END_FOR
END_PROGRAM`,
          ["n"],
        ),
      ).toMatch(/^fault: Value 0 outside 2\.\.9 stored in s1/i);
    },
  );
});

describe("standard functions of mixed numbers", () => {
  it.skipIf(!hasGpp)(
    "ADD, SUB, MUL and DIV of an integer and a REAL constant",
    () => {
      const source = `PROGRAM Main
VAR a, b, c, d, e, f, g, h, k : LREAL; i : INT := 2; di : DINT := 3; u : UDINT := 3;
  w : WORD := 5; dw : DWORD := 6; ul : ULINT := 7; li : LINT := -6; END_VAR
a := MUL(u, 0.5); b := MUL(0.5, di); c := MUL(ul, 0.5); d := ADD(u * i, 0.5); e := SUB(li, 0.5);
f := DIV(dw, 0.5); g := ADD(di, 1, 0.5); h := MUL(2, 0.5); k := MUL(IN1 := u, IN2 := -0.5);
END_PROGRAM`;
      const names = ["a", "b", "c", "d", "e", "f", "g", "h", "k"];
      const values = "1.5 1.5 3.5 6.5 -6.5 12 4.5 1 -1.5";
      expect(run(source, names)).toBe(values);
      expect(run(source, names, IEC3)).toBe(values);
    },
  );

  it.skipIf(!hasGpp)("ATAN2 of integers, and of mixed types", () => {
    // Without a library's ATAN2: compile() loads none by itself
    expect(
      run(
        `TYPE SR : INT (0..5); END_TYPE
PROGRAM Main
VAR a, b, c, d, e, f, g : REAL; i : INT := 1; s : SR := 1; u : UDINT := 1; li : LINT := 1;
  x : REAL := 1.0; l : LREAL := 1.0; END_VAR
a := LREAL_TO_REAL(ATAN2(i, i)); b := LREAL_TO_REAL(ATAN2(1, 1)); c := ATAN2(li, x);
d := LREAL_TO_REAL(ATAN2(u, 1.0)); e := LREAL_TO_REAL(ATAN2(x + l, i + 1));
f := LREAL_TO_REAL(ATAN2(s, u)); g := ATAN2(x, 0.5);
END_PROGRAM`,
        ["a", "b", "c", "d", "e", "f", "g"],
      ),
    ).toBe("0.785398 0.785398 0.785398 0.785398 0.785398 0.785398 1.10715");
  });
});

describe("typed conversions of a pointer", () => {
  const SOURCE = `TYPE SP : STRUCT p : POINTER TO TOD; END_STRUCT; END_TYPE
PROGRAM Main
VAR t : TIME; d : DATE; o : TOD; n : INT; q : POINTER TO TIME; dq : POINTER TO DATE; rq : REF_TO TIME;
  s : SP; iq : POINTER TO INT; a, b, c, e, f, g : BOOL; END_VAR
q := ADR(t); dq := ADR(d); rq := REF(t); s.p := ADR(o); iq := ADR(n);
a := LWORD_TO_ULINT(q) = ADR(t); b := LWORD_TO_ULINT(dq) = ADR(d); c := ULINT_TO_LWORD(s.p) = ADR(o);
e := LWORD_TO_ULINT(iq) = ADR(n); f := TO_ULINT(q) = ADR(t); g := LWORD_TO_ULINT(rq) = ADR(t);
END_PROGRAM`;
  const names = ["a", "b", "c", "e", "f", "g"];

  it.skipIf(!hasGpp)("take the address, whatever it points to", () => {
    expect(run(SOURCE, names)).toBe("1 1 1 1 1 1");
    // As ADR(x) is under --strict; TO_ULINT takes an address
    expect(check(SOURCE, { strict: true }).errors).toEqual(
      ["LWORD", "LWORD", "ULINT", "LWORD", "LWORD"].map(
        (t) =>
          `Implicit conversion from __XWORD to ${t} is not allowed; use TO_${t}`,
      ),
    );
  });

  it("still refuse the value it points to", () => {
    expect(
      check(`PROGRAM Main VAR t : TIME; q : POINTER TO TIME; u : ULINT; END_VAR
q := ADR(t); u := LWORD_TO_ULINT(q^); u := LWORD_TO_ULINT(t);
END_PROGRAM`).errors,
    ).toEqual([
      "Argument 'IN' of 'LWORD_TO_ULINT' expects LWORD, got TIME",
      "Argument 'IN' of 'LWORD_TO_ULINT' expects LWORD, got TIME",
    ]);
  });
});

describe("messages of refused declarations", () => {
  it("a STRING length named by a constant is not taken as 1", () => {
    const text = (value: string, length = "N"): ReturnType<typeof check> =>
      check(
        `PROGRAM Main
VAR CONSTANT N : INT := 3; END_VAR
VAR r : STRING[${length}] := '${value}'; END_VAR
r := '${value}';
END_PROGRAM`,
        IEC3,
      );
    expect(text("abc").errors).toEqual([
      expect.stringContaining("needs the feature string_length_expressions"),
    ]);
    expect(text("abc").warnings).toEqual([]);
    expect(text("abc", "N + 0").warnings).toEqual([]);
    expect(text("abcd").warnings[0]).toContain("longer than STRING(3)");
  });

  it("the default of an ARRAY or STRUCT type no variable has", () => {
    const types = (text: string, variables = ""): string[] =>
      check(`TYPE ${text} END_TYPE
PROGRAM Main VAR n : INT; ${variables} END_VAR n := 1; END_PROGRAM`).errors;
    const T3 = "T3 : ARRAY[0..1] OF INT := [1, 2, 3];";
    const message = (name: string): string =>
      `Initializer for '${name}' has 3 values but the array holds 2. The extra values would be discarded.`;
    expect(types(T3)).toEqual([message("T3")]);
    expect(types(T3, "v : T3;")).toEqual([message("v")]);
    expect(types("T3 : ARRAY[0..1] OF INT; T4 : T3 := [3(1)];")).toEqual([
      message("T4"),
    ]);
    expect(
      types(
        "ST : STRUCT a : ARRAY[0..1] OF INT; END_STRUCT; S2 : ST := (a := [1, 2, 3]);",
      ),
    ).toEqual([message("S2.a")]);
    expect(
      types(
        "A2 : ARRAY[0..1, 0..1] OF INT := [1, 2, 3, 4]; A3 : ARRAY[0..2] OF INT := [1];",
      ),
    ).toEqual([]);
  });
});
