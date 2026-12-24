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
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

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
    expect(
      run(
        src,
        ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8", "T"],
        SETS[set],
      ),
    ).toBe("50 43 5 123 124 27 3 11 3000");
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
METHOD M : INT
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
END_PROGRAM
`;
    expect(run(src, ["OK"], SETS[set])).toBe("1116");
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
