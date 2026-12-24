/**
 * Calls in IL bodies (positional arguments of CAL, functions used as
 * instructions with operands), selections of two literals, the arguments of
 * the runtime's date and time helpers, mixed-sign products, BOOL beside a
 * number, enumerations as text, REF= to a global REF_TO, an ARRAY[*] of an
 * INTERFACE and constants outside an input's subrange.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

// Without the refusal of positional block arguments, which has a test of its own
const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features
  .filter((f) => f !== "no_positional_block_arguments")
  .map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Record<string, Partial<CompileOptions>> = {
  default: {},
  iec3: { dialect: "iec-3" },
  twincat: { dialect: "iec-3", features: TWINCAT },
};

const errorsOf = (src: string, options: Partial<CompileOptions> = {}) =>
  compile(src, options).errors.map((e) => `${e.line}: ${e.message}`);
const warningsOf = (src: string, options: Partial<CompileOptions> = {}) =>
  compile(src, options).warnings.map((e) => `${e.line}: ${e.message}`);

let tempDir: string;
let pchPath: string;
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-fnil-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** Runs PROGRAM Main once and gives the integer (or BOOL) variables `vars`. */
function run(
  src: string,
  vars: string[],
  options: Partial<CompileOptions> = {},
): string {
  const result = compile(src, { headerFileName: "generated.hpp", ...options });
  expect(result.errors).toEqual([]);
  const print = vars.map((v) => `std::cout << +p.${v}.get() << ' ';`).join(" ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `fnil_${count++}`,
    mainCode: `#include <iostream>\nint main() {\n using namespace strucpp;\n Program_MAIN p;\n p.run();\n ${print}\n return 0;\n}\n`,
  });
}

const SUM3 = `FUNCTION F : INT
VAR_INPUT a, b, c : INT; END_VAR
F := a * 100 + b * 10 + c;
END_FUNCTION
FUNCTION_BLOCK FBX
VAR_INPUT a, c : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := a * 10 + c;
END_FUNCTION_BLOCK
`;

/** A PROGRAM with an IL body behind the declarations of SUM3 (line 13 is its first). */
const il = (body: string, vars = "r : INT;"): string =>
  `${SUM3}PROGRAM Main
VAR b : FBX; ${vars} END_VAR

${body}
END_PROGRAM
`;

describeIfGpp("calls in IL that run", () => {
  it.each(Object.keys(SETS))("passes operands and arguments (%s)", (set) => {
    const src = il(
      `CAL b(5)
LD b.o
ST r1
CAL b(4, c := 3)
LD b.o
ST r2
LD 5
MAX 3
ST r3
LD 1
F 2, 3
ST r4
LD 9
F(a := 1, b := MAX(1, 2), c := 3) (* the accumulator is not used *)
ADD 1 // and goes on
ST r5
CAL b(
  a := 2, // over
  c := 7,
  o => r6
)
LD -4
ABS
LIMIT 1, 3
ST r7
LD T#5s
SUB_TIME T#2s
ST t
LD 'a$',b'
CONCAT '(,', '(*\\*)'
LEN
ST r8`,
      "r1, r2, r3, r4, r5, r6, r7, r8 : INT; t : TIME;",
    ).replace("LIMIT 1, 3", "LIMIT 9, 3");
    // Ed. 3 allows no list by position that leaves an input out or names one
    const strict = src
      .replace("CAL b(5)", "CAL b(5, 0)")
      .replace("CAL b(4, c := 3)", "CAL b(4, 3)");
    expect(
      run(
        set === "default" ? src : strict,
        ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "T"],
        SETS[set],
      ),
    ).toBe("50 43 5 123 124 27 3 11 3000");
  });

  it("takes named inputs and outputs after the operands", () => {
    const src = `FUNCTION H : INT
VAR_INPUT a, b : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
H := a * 10 + b; q := b + 1;
END_FUNCTION
${il("LD 1\nH 2, q => s\nST r\nST t\nLD 3\nH b := 4\nST u", "r, s, t, u : INT;")}`;
    expect(run(src, ["R", "S", "T", "U"])).toBe("12 3 12 34");
  });

  it("passes them in a body with jumps and in a FUNCTION", () => {
    const src = `FUNCTION G : INT
VAR_INPUT a : INT; END_VAR
LD a
MAX 3
ST G
END_FUNCTION
${il(`LD TRUE
CALC b(6)
JMPC over
CAL b(1)
over: LD b.o
MIN 50
G
ST r`)}`;
    expect(run(src, ["R"])).toBe("50");
  });
});

describe("calls in IL that are refused", () => {
  it("reports an argument at its line", () => {
    expect(errorsOf(il("CAL b(\n a := 2,\n c := nope\n)"))).toEqual([
      "15: Undeclared variable 'nope'",
    ]);
    expect(errorsOf(il("LD 1\nMAX nope\nST r"))).toEqual([
      "14: Undeclared variable 'nope'",
    ]);
  });
  it("refuses a value by position in parentheses, an empty one and an open list", () => {
    expect(errorsOf(il("LD 1\nF(2, 3)\nST r"))).toEqual([
      "14: 'F(...)' names each input ('IN := value'); by position the accumulator is the first input and the others follow without parentheses: 'F value'",
    ]);
    expect(errorsOf(il("CAL b(a := 1, , c := 3)"))).toEqual([
      "13: Invalid CAL syntax: CAL b(a := 1, , c := 3)",
    ]);
    expect(errorsOf(il("CAL b(a := 1,\nLD r"))).toEqual([
      "13: Missing ')' of the call: CAL b(a := 1,",
    ]);
  });
  it("leaves a trailing comma to the dialect, as in ST", () => {
    for (const body of [
      "CAL b(1, 3,)",
      "LD 1\nF 2, 3,\nST r",
      "LD 1\nF(a := 1, b := 2, c := 3,)\nST r",
    ]) {
      expect(errorsOf(il(body))).toEqual([]);
      const strict = errorsOf(il(body), SETS.iec3);
      expect(strict).toHaveLength(1);
      expect(strict[0]).toContain("needs the feature trailing_call_commas");
    }
    expect(errorsOf(il("CAL b(,)"))).toEqual([
      "13: Invalid CAL syntax: CAL b(,)",
    ]);
    expect(errorsOf(il("CAL b()\nCAL b( )"), SETS.iec3)).toEqual([]);
  });
  it("counts the operands", () => {
    expect(errorsOf(il("LD 1\nF 2\nST r"))).toEqual([
      "14: 'F' is missing required input: C",
    ]);
    expect(errorsOf(il("LD 1\nF 2, 3, 4\nST r")).length).toBe(1);
  });
});

describeIfGpp("a selection of string literals", () => {
  const FORMS = `FUNCTION_BLOCK FB
VAR_INPUT s : STRING(20); END_VAR
VAR_OUTPUT n : INT; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT q : STRING; END_VAR
M := LEN(q);
END_METHOD
n := LEN(s);
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; b : BOOL := TRUE; r, s, t, u : INT; k : STRING(5); p : REF_TO STRING; END_VAR
f(s := SEL(b, 'abc', 'de'));
r := f.n * 10 + f.M(SEL(b, 'abc', 'defg'));
k := SEL(b, 'a', 'bbbbbbbbbb');
s := LEN(k);
CASE LEN(SEL(b, 'x', 'yy')) OF 2: t := 7; END_CASE;
IF SEL(b, 'x', 'yy') = 'yy' AND SEL(b, 'x', 'yy') <> k THEN u := 1; END_IF;
IF 'yy' = SEL(b, 'x', 'yy') AND EQ(SEL(b, 'x', 'yy'), 'yy') AND LEN(MID(SEL(b, 'x', 'yyz'), 2, 1)) = 2 THEN u := u + 10; END_IF;
IF LEN(INSERT(SEL(b, 'x', 'yy'), SEL(b, 'q', 'rr'), 1)) = 4 AND LEN(REPLACE(SEL(b, 'x', 'yy'), 'abc', 1, 1)) = 4 AND LEN(DELETE(SEL(b, 'x', 'yy'), 1, 1)) = 1 AND LEN(RIGHT(SEL(b, 'x', 'yy'), 1)) = 1 THEN u := u + 100; END_IF;
END_PROGRAM
`;
  const INITIAL = `TYPE ST : STRUCT s : STRING := SEL(TRUE, 'abc', 'de'); n : INT := LEN(SEL(TRUE, 'abc', 'de')); END_STRUCT; END_TYPE
VAR_GLOBAL g : STRING := MAX('ab', 'x'); gn : INT := LEN(SEL(FALSE, 'abc', 'de')); END_VAR
PROGRAM Main
VAR x : ST; r, s, t : INT; u : INT := LEN(MOVE('four')); v : INT := LEN(MUX(2, 'a', 'bb', 'ccc')); z : ARRAY[0..1] OF STRING := [SEL(TRUE, 'a', 'bb'), 'c']; END_VAR
r := LEN(x.s) * 10 + x.n;
s := LEN(g) * 10 + gn;
t := LEN(z[0]);
END_PROGRAM
`;
  const CALLS = `PROGRAM Main
VAR b : BOOL := TRUE; i : INT := 1; n : ARRAY[0..8] OF INT; r : DINT; c : CHAR; END_VAR
n[0] := LEN(SEL(b, 'abc', 'de'));
n[1] := LEN(MUX(i, 'abc', 'defg', 'x'));
n[2] := LEN(MAX('abc', 'de'));
n[3] := LEN(LIMIT('abc', 'de', 'zzz'));
n[4] := LEN(MOVE('abcde'));
n[5] := LEN(SEL(b, "abc", "de"));
n[6] := LEN(LEFT(SEL(b, 'abc', 'defgh'), 4));
n[7] := LEN(IN := SEL(G := b, IN0 := 'abc', IN1 := 'de'));
n[8] := LEN(SEL(b, SEL(b, 'a', 'bb'), (SEL(b, 'ccc', 'dddd'))));
c := SEL(b, 'a', 'b');
FOR i := 0 TO 8 DO r := r * 10 + n[i]; END_FOR;
IF c = 'b' THEN r := -r; END_IF;
END_PROGRAM
`;
  it.each(Object.keys(SETS))("is a string value (%s)", (set) => {
    expect(run(CALLS, ["R"], SETS[set])).toBe("-242252424");
    expect(run(FORMS, ["R", "S", "T", "U"], SETS[set])).toBe("24 5 7 111");
    expect(run(INITIAL, ["R", "S", "T", "U", "V"], SETS[set])).toBe(
      "22 13 2 4 3",
    );
  });
  it("keeps a literal longer than the default length", () => {
    const long = "x".repeat(300);
    const src = `PROGRAM Main
VAR b : BOOL := TRUE; r : INT; END_VAR
r := LEN(SEL(b, 'a', '${long}'));
END_PROGRAM
`;
    expect(run(src, ["R"])).toBe("300");
  });
});

describeIfGpp("an enumeration as wide text", () => {
  it.each(Object.keys(SETS))("is its number (%s)", (set) => {
    const src = `TYPE E : INT (A := 5, B := 17, C); END_TYPE
TYPE EA : E; END_TYPE
TYPE U : (X, Y); END_TYPE
TYPE ST : STRUCT e : E := B; END_STRUCT; END_TYPE
FUNCTION WL : INT
VAR_INPUT w : WSTRING; END_VAR
WL := LEN(w);
END_FUNCTION
PROGRAM Main
VAR e : E := B; aa : EA := A; u : U := Y; st : ST; t2 : ARRAY[0..1] OF E := [2(B)]; p : REF_TO E; w : WSTRING; r, s, t : INT; END_VAR
p := REF(e);
w := TO_WSTRING(e);
IF w = "17" THEN r := r + 1; END_IF;
IF TO_WSTRING(aa) = "5" THEN r := r + 10; END_IF;
IF TO_WSTRING(st.e) = "17" AND TO_WSTRING(t2[1]) = "17" AND TO_WSTRING(p^) = "17" THEN r := r + 100; END_IF;
IF TO_WSTRING(E#B) = "17" AND WSTRING_TO_STRING(TO_WSTRING(u)) = TO_STRING(u) THEN r := r + 1000; END_IF;
t := WL(TO_WSTRING(e));
w := CONCAT(TO_WSTRING(e), "x"); 
IF w = "17x" THEN t := t + 10; END_IF;
END_PROGRAM
`;
    expect(run(src, ["R", "T"], SETS[set])).toBe("1111 12");
  });
});

describeIfGpp("a product of a signed and an unsigned integer", () => {
  it.each(Object.keys(SETS))("is one value in both orders (%s)", (set) => {
    const src = `TYPE AU : UDINT; END_TYPE
TYPE SR : DINT(-100..100); END_TYPE
TYPE ST : STRUCT p : LINT := UDINT#3 * DINT#-7; q : LINT := DINT#-7 * UDINT#3; END_STRUCT; END_TYPE
VAR_GLOBAL g : LINT := UDINT#3 * DINT#-7; END_VAR
PROGRAM Main
VAR ud : UDINT := 3; d : DINT := -7; i : INT := -7; a : AU := 3; sr : SR := -7; dw : DWORD := 3;
  ul : ULINT := 3; l : LINT := -7; big : UDINT := 4000000000; st : ST; lr : LREAL;
  r : ARRAY[0..15] OF LINT; n : DINT; k : INT; ok : INT; END_VAR
r[0] := ud * d; r[1] := d * ud; r[2] := ud * i; r[3] := i * ud; r[4] := a * sr; r[5] := sr * a;
r[6] := dw * d; r[7] := d * dw; r[8] := MUL(ud, d); r[9] := MUL(d, ud); r[10] := st.p; r[11] := st.q; r[12] := g;
lr := ul * l; r[13] := TO_LINT(lr); lr := l * ul; r[14] := TO_LINT(lr);
n := ud * d; r[15] := n;
FOR k := 0 TO 15 DO IF r[k] = -21 THEN ok := ok + 1; END_IF; END_FOR;
IF ABS(ud * d) = 21 AND ABS(d * ud) = 21 THEN ok := ok + 100; END_IF;
IF big * DINT#2 = 8000000000 AND DINT#2 * big = 8000000000 THEN ok := ok + 1000; END_IF;
l := big * DINT#2; IF l = -589934592 THEN l := DINT#2 * big; IF l = -589934592 THEN ok := ok + 2000; END_IF; END_IF;
END_PROGRAM
`;
    // TwinCAT computes the product in 32 bits
    expect(run(src, ["OK"], SETS[set])).toBe(
      set === "twincat" ? "2116" : "1116",
    );
  });
});

describe("a BOOL beside a number in an operator", () => {
  const program = (body: string): string => `TYPE AB : BOOL; END_TYPE
TYPE S : STRUCT b : BOOL; END_STRUCT; END_TYPE
PROGRAM Main
VAR b, c : BOOL; ab : AB; s : S; i : INT; x : REAL; w : WORD; r : BOOL; p : REF_TO BOOL; n : INT; END_VAR
${body}
END_PROGRAM
`;
  const compared = (op: string, type = "INT"): string =>
    `5: '${op}' compares values of one type, and a BOOL is no ${type}; convert it with BOOL_TO_${type}`;
  const calculated = (op: string, type = "INT"): string =>
    `5: '${op}' takes numbers, and a BOOL is none; convert it with BOOL_TO_${type}`;

  it.each([
    ["r := b > i;", compared(">")],
    ["r := i = ab;", compared("=")],
    ["r := s.b <> i;", compared("<>")],
    ["r := p^ <= i;", compared("<=")],
    ["r := b = 5;", compared("=")],
    ["r := x < b;", compared("<", "REAL")],
    ["n := i + b;", calculated("+")],
    ["n := p^ * i;", calculated("*")],
    ["n := i MOD b;", calculated("MOD")],
    ["n := b - c;", calculated("-")],
    ["n := (b + c) + i;", calculated("+")],
    ["n := b + 1;", calculated("+")],
    ["n := w + b;", calculated("+", "WORD")],
    ["n := ADD(b, i);", calculated("ADD")],
    ["n := MUL(i, b);", calculated("MUL")],
  ])("%s warns, and is an error under iec-3", (body, message) => {
    const src = program(body);
    expect(errorsOf(src)).toEqual([]);
    expect(warningsOf(src)).toContain(message);
    expect(errorsOf(src, SETS.iec3)).toEqual([message]);
    expect(errorsOf(src, SETS.twincat)).toEqual([message]);
    expect(errorsOf(src, { strict: true }).length).toBeGreaterThan(0);
  });

  it("warns of a chain of comparisons in every set", () => {
    const src = program("r := i < n < i; r := (i > 0) = i;");
    for (const set of Object.values(SETS)) {
      expect(errorsOf(src, set)).toEqual([]);
      expect(warningsOf(src, set)).toEqual([compared("<"), compared("=")]);
    }
  });

  it("leaves a pointer beside a BOOL to its own message", () => {
    const src = program("r := p = b;");
    expect(warningsOf(src)).toEqual([
      "5: A pointer or an address cannot be compared with BOOL; it compares only with another address or an integer",
    ]);
  });

  it("takes a BOOL beside a BOOL, an untyped 0 or 1, or a bit", () => {
    const src = program(
      "r := b = c; r := b > p^; r := b = 1; r := 0 <> b; r := (i > 0) = b;\nr := w.0 = b; r := (w AND 1) = 1; r := b = (i < 3) AND c; w := w OR 1;",
    );
    for (const set of Object.values(SETS)) {
      expect(errorsOf(src, set)).toEqual([]);
      expect(warningsOf(src, set)).toEqual([]);
    }
  });
});

describeIfGpp("the date and time helpers of the runtime", () => {
  const OPERANDS = `TYPE ATT : TIME; END_TYPE
TYPE SR : INT(1..5); END_TYPE
TYPE S : STRUCT t : TIME; END_STRUCT; END_TYPE
VAR_GLOBAL g : TIME := T#9s; END_VAR
FUNCTION_BLOCK TF
VAR_OUTPUT q : TIME; END_VAR
END_FUNCTION_BLOCK
FUNCTION FT : TIME
FT := T#1s;
END_FUNCTION
PROGRAM Main
VAR a : ATT := T#2s; s : S; k : SR := 2; d : DATE := D#2020-01-01; r : INT; p : REF_TO TIME; arr : ARRAY[0..1] OF TIME; t : TF; w : WORD := 3; ok : BOOL := LT_TIME(T#1s, T#2s); lt : LTIME; END_VAR
p := REF(a);
IF GT_TIME(a, s.t) AND GT_TIME(g, p^) AND GT_TIME(FT(), arr[1]) AND EQ_TIME(t.q, T#0s) AND GT_TIME(a + g, a) THEN r := 1; END_IF;
d := ADD_DATE(d, k); d := ADD_DATE(d, w);
IF d = D#2020-01-06 AND ok AND GT_TIME(SEL(TRUE, a, g), a) AND EQ_TIME(lt + LTIME#1s, LTIME#1s) THEN r := r + 10; END_IF;
END_PROGRAM

`;
  const INITIAL = `TYPE ST : STRUCT q : BOOL := GT_TIME(T#5s, T#2s); END_STRUCT; END_TYPE
VAR_GLOBAL gb : BOOL := GT_TIME(IN2 := T#5s, IN1 := T#2s); gl : LINT := TIME_TO_US(LTIME#5s); END_VAR
PROGRAM Main
VAR a : LINT := DATE_TO_DAYS(D#1970-01-05); st : ST; r, s : LINT; END_VAR
r := a; IF st.q AND NOT gb THEN r := r + 10; END_IF; s := gl;
END_PROGRAM
`;
  const OWN = `FUNCTION GT_TIME : INT
VAR_INPUT a : INT; END_VAR
GT_TIME := a + 1;
END_FUNCTION
FUNCTION_BLOCK TF
VAR_INPUT IN : BOOL; PT : TIME; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_OUTPUT o : INT; END_VAR
METHOD ADD_DT : INT
VAR_INPUT q : INT; END_VAR
ADD_DT := q * 2;
END_METHOD
o := ADD_DT(q := 4) + GT_TIME(a := 1);
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : INT; TIME_TO_US : TF; END_VAR
TIME_TO_US(IN := TRUE, PT := T#1s);
f(); r := f.o;
END_PROGRAM
`;
  const NAMED = `PROGRAM Main
VAR t : TIME := T#3s; lt : LTIME := LTIME#3s; d : DATE; o : TOD; x : DT := DT#2020-01-01-00:00:00;
  lx : LDT := LDT#2020-01-01-00:00:00; r : INT; END_VAR
IF GT_TIME(IN2 := t, IN1 := T#5s) THEN r := r + 1; END_IF;
d := DATE_FROM_YMD(DAY := 3, YEAR := 2020, MONTH := 2);
o := TOD_FROM_HMS(SECOND := 3, HOUR := 1, MINUTE := 2);
IF d = D#2020-02-03 AND o = TOD#01:02:03 THEN r := r + 10; END_IF;
IF GT_TIME(LTIME#5s, lt) AND LT_TIME(LTIME#1s, LTIME#2s) AND DIVTIME(IN2 := LTIME#2s, IN1 := LTIME#9s) = 4 THEN r := r + 100; END_IF;
x := ADD_DT(x, t); lx := ADD_DT(IN2 := lt, IN1 := lx);
IF x = DT#2020-01-01-00:00:03 AND lx = LDT#2020-01-01-00:00:03 AND DIFF_DT(x, DT#2020-01-01-00:00:00) = 3 THEN r := r + 1000; END_IF;
END_PROGRAM
`;
  it.each(["default", "twincat"])("take their operands (%s)", (set) => {
    expect(run(OPERANDS, ["R"], SETS[set])).toBe("11");
    expect(run(INITIAL, ["R", "S"], SETS[set])).toBe("14 5000000");
    expect(run(OWN, ["R"], SETS[set])).toBe("10");
    expect(run(NAMED, ["R"], SETS[set])).toBe("1111");
  });

  it("name what they take", () => {
    const refused = (call: string): string[] =>
      errorsOf(`PROGRAM Main
VAR t : TIME; lt : LTIME; d : DATE; x : DT; b : BOOL; r : LINT; END_VAR
${call}
END_PROGRAM
`).map((m) => m.replace(/^3: /, ""));
    expect(refused("x := ADD_DT(t, DT#2020-01-01-00:00:00);")).toEqual([
      "Argument 'IN1' of 'ADD_DT' expects DT or LDT, got TIME",
      "Argument 'IN2' of 'ADD_DT' expects TIME or ANY_INT, got DATE_AND_TIME",
    ]);
    expect(refused("b := GT_TIME(t, 5);")).toEqual([
      "Argument 'IN2' of 'GT_TIME' expects TIME, got INT",
    ]);
    expect(refused("b := GT_TIME(lt, t);")).toEqual([
      "Argument 'IN2' of 'GT_TIME' expects LTIME, got TIME",
    ]);
    expect(refused("b := GT_TIME(t);")).toEqual([
      "'GT_TIME' takes IN1 : TIME, IN2 : TIME; 1 given",
    ]);
    expect(refused("b := GT_TIME(IN1 := t, FOO := t);")).toEqual([
      "Function 'GT_TIME' has no parameter named 'FOO'",
    ]);
    expect(refused("r := TIME_TO_US(TRUE);")).toEqual([
      "Argument 'IN' of 'TIME_TO_US' expects TIME or LTIME, got BOOL",
    ]);
    expect(refused("d := ADD_DATE(d, 'a');")).toEqual([
      "Argument 'IN2' of 'ADD_DATE' expects ANY_INT, got STRING",
    ]);
    expect(refused("t := DIFF_DT(x, x);")).toEqual([
      "Cannot assign LINT to TIME",
    ]);
  });
});

describe("REF= with a REF_TO that is a global", () => {
  const message = (line: number, name: string): string =>
    `${line}: REF= binds a REFERENCE TO; '${name}' is a REF_TO: assign it with ':= REF(...)'`;

  it("refuses the global, its member, element and alias, and a PROPERTY", () => {
    const src = `TYPE T : STRUCT p : REF_TO INT; END_STRUCT; END_TYPE
TYPE RI : REF_TO INT; END_TYPE
VAR_GLOBAL gp : REF_TO INT; g : T; ga : ARRAY[0..1] OF REF_TO INT; gr : RI; gx : INT; END_VAR
FUNCTION_BLOCK FB
VAR p : REF_TO INT; END_VAR
PROPERTY PUBLIC Q : REF_TO INT
GET Q := p; END_GET
SET p := Q; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
gp REF= gx;
g.p REF= gx;
ga[1] REF= gx;
gr REF= gx;
f.Q REF= gx;
END_PROGRAM
`;
    const expected = [
      message(13, "gp"),
      message(14, "g.p"),
      message(15, "ga[...]"),
      message(16, "gr"),
      message(17, "f.Q"),
    ];
    expect(errorsOf(src)).toEqual(expected);
    expect(errorsOf(src, SETS.twincat)).toEqual(expected);
  });

  (hasGpp ? it : it.skip)(
    "keeps a REFERENCE TO and a REF_TO of the POU",
    () => {
      const src = `VAR_GLOBAL p : REF_TO INT; q : REFERENCE TO INT; gx : INT := 4; pp : REF_TO INT; END_VAR
FUNCTION_BLOCK FB
VAR p : REF_TO INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M
VAR p : REF_TO INT; x : INT := 3; END_VAR
p REF= x; THIS.p REF= gx; pp := REF(gx);
END_METHOD
M(); q REF= gx;
o := p^ * 10 + q;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; r : INT; END_VAR
f(); r := f.o;
END_PROGRAM
`;
      expect(run(src, ["R"])).toBe("44");
    },
  );
});

describeIfGpp("an ARRAY[*] OF an INTERFACE", () => {
  const LIBRARY = `INTERFACE I
METHOD M : INT
VAR_INPUT k : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION F : INT
VAR_IN_OUT a : ARRAY[*] OF I; END_VAR
VAR i : DINT; x : I; END_VAR
FOR i := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO F := F * 10 + a[i].M(1); END_FOR;
x := a[1]; a[2] := x;
IF a[1] = a[2] AND a[1] <> NULL THEN F := F * 10 + a[2].M(k := 1); END_IF;
END_FUNCTION
FUNCTION G : INT
VAR_IN_OUT a : ARRAY[*, *] OF I; END_VAR
G := a[0, 1].M(2) + a[1, 0].M(2);
END_FUNCTION
FUNCTION_BLOCK FC
VAR_IN_OUT a : ARRAY[*] OF I; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC Q : INT
VAR_IN_OUT b : ARRAY[*] OF I; END_VAR
Q := b[1].M(0);
END_METHOD
o := a[1].M(0);
END_FUNCTION_BLOCK
`;
  const PROGRAM = `FUNCTION_BLOCK FB IMPLEMENTS I
VAR v : INT := 4; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT k : INT; END_VAR
M := v; v := v + k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR x, y : FB; t : ARRAY[1..2] OF I; u : ARRAY[0..1, 0..1] OF I; c : FC; r, s, q : INT; END_VAR
t[1] := x; t[2] := y; u[0,1] := x; u[1,0] := y;
r := F(t);
s := G(u);
c(a := t); q := c.o * 10 + c.Q(b := t);
END_PROGRAM
`;
  it.each(Object.keys(SETS))("is bound and called (%s)", (set) => {
    expect(run(LIBRARY + PROGRAM, ["R", "S", "Q"], SETS[set])).toBe(
      "445 11 88",
    );
  });
  it("is bound to a library's FUNCTION and block", () => {
    const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
      name: "itflib",
      version: "1.0.0",
      namespace: "itflib",
    });
    expect(lib.errors.map((e) => e.message)).toEqual([]);
    expect(run(PROGRAM, ["R", "S", "Q"], { libraries: [lib.archive] })).toBe(
      "445 11 88",
    );
  });
});

describe("a constant argument outside the subrange of its input", () => {
  const SRC = `TYPE S : INT(1..5); END_TYPE
TYPE SA : S; END_TYPE
INTERFACE I
METHOD M : INT
VAR_INPUT a : S; END_VAR
END_METHOD
END_INTERFACE
FUNCTION FI : INT
VAR_INPUT a : S; b : INT(2..3) := 2; END_VAR
FI := a;
END_FUNCTION
FUNCTION_BLOCK FB IMPLEMENTS I
VAR_INPUT a : SA; b : INT(2..3); END_VAR
METHOD PUBLIC M : INT
VAR_INPUT a : S; END_VAR
M := a;
END_METHOD
METHOD PUBLIC Q : INT
Q := M(9);
Q := THIS.M(9);
Q := FI(1, 9);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR CONSTANT k : INT := 9; END_VAR
VAR r : INT; f : FB; g : ARRAY[0..1] OF FB; x : I; END_VAR
r := FI(a := 9);
r := FI(a := 1, b := 7);
r := FI(1 + 7);
r := FI(k);
r := FI(-1);
f(a := 9, b := 8);
g[1](a := 9);
r := f.M(9);
r := x.M(a := 9);
r := g[0].M(9);
r := FI(FI(9));
END_PROGRAM
`;
  const OK = `TYPE S : INT(1..5); END_TYPE
FUNCTION FI : INT
VAR_INPUT a : S; p : REF_TO S; END_VAR
VAR_IN_OUT q : S; END_VAR
FI := a;
END_FUNCTION
PROGRAM Main
VAR r : INT; i : INT := 4; s : S := 2; END_VAR
r := FI(5, REF(s), s) + FI(a := i, p := NULL, q := s) + FI(1, 0, s);
END_PROGRAM
`;
  const outside = (line: number, v: number, name = "a", range = "1..5") =>
    `${line}: The value ${v} is outside the subrange ${range} of input '${name}'`;

  it("is an error for a FUNCTION, a block and a METHOD", () => {
    const expected = [
      outside(27, 9),
      outside(28, 7, "b", "2..3"),
      outside(29, 8),
      outside(30, 9),
      outside(31, -1),
      outside(32, 9),
      outside(32, 8, "b", "2..3"),
      outside(33, 9),
      outside(34, 9),
      outside(35, 9),
      outside(36, 9),
      outside(37, 9),
      outside(19, 9),
      outside(20, 9),
      outside(21, 9, "b", "2..3"),
    ];
    for (const set of Object.values(SETS)) {
      expect(errorsOf(SRC, set)).toEqual(expected);
    }
  });
  it("is an error for a library's FUNCTION and block", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE S : INT(1..5); END_TYPE
FUNCTION FI : INT
VAR_INPUT a : S; END_VAR
FI := a;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT a : S; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT a : S; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
`,
          fileName: "lib.st",
        },
      ],
      { name: "sublib", version: "1.0.0", namespace: "sublib" },
    );
    expect(lib.errors.map((e) => e.message)).toEqual([]);
    const src = `PROGRAM Main
VAR f : FB; r : INT; END_VAR
r := FI(9);
f(a := 9);
r := f.M(9);
r := FI(5) + f.M(1);
END_PROGRAM
`;
    expect(errorsOf(src, { libraries: [lib.archive] })).toEqual([
      outside(3, 9),
      outside(4, 9),
      outside(5, 9),
    ]);
  });
  (hasGpp ? it : it.skip)("takes one inside it", () => {
    expect(run(OK, ["R"])).toBe("10");
  });
});

describeIfGpp("a call in IL whose value the next call does not take", () => {
  it.each([
    ["straight", ""],
    ["with a jump", "LD FALSE\nJMPC skip\nskip:\n"],
  ])("is still made, and in its place (%s)", (_name, jump) => {
    const src = `VAR_GLOBAL g : DINT; END_VAR
FUNCTION F : INT
VAR_INPUT a : INT; END_VAR
VAR_EXTERNAL g : DINT; END_VAR
g := g * 10 + a;
F := a + 1;
END_FUNCTION
PROGRAM Main
VAR r1, r2 : INT; END_VAR
VAR_EXTERNAL g : DINT; END_VAR

${jump}LD 1
F
F(a := 3)
ST r1
LD 5
F
F
ST r2
END_PROGRAM
`;
    const result = compile(src, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `fnil_${count++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << strucpp::G.get() << ' ' << p.R1.get() << ' ' << p.R2.get();
}
`,
    });
    // F(1), F(3), F(5), F(F(5)) = F(6), each once
    expect(out).toBe("1356 4 7");
  });
});
