// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Names shared by variables, functions and enumeration values, CASE ranges
 * past the selector's type, and pointers through references and MOVE.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const DEFAULT: Options = {};
const IEC3: Options = { dialect: "iec-3" };
const TWINCAT: Options = {
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};

const errorsOf = (source: string, options: Options): string[] =>
  compile(source, options).errors.map((e) => e.message);

const warningsOf = (source: string, options: Options): string[] =>
  compile(source, options).warnings.map((w) => w.message);

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-names-ranges-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

/** The first `n` elements of the INT array `r` of Main after one run. */
const run = (
  source: string,
  n: number,
  options: Options,
  extraFlags: string[] = [],
): number[] => {
  const result = compile(source, options);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  const out = compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `names_${count++}`,
    extraFlags,
    mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < ${n}; ++i) std::cout << static_cast<int>(p.R[i].get()) << " "; }`,
  });
  return out.trim().split(/\s+/).map(Number);
};

describe("a CASE range past the selector's type", () => {
  // [selector, labels, whether the range matches]
  const cases: ReadonlyArray<readonly [string, string, boolean]> = [
    ["si", "40..300", true],
    ["si", "INT#40..INT#300", true],
    ["si", "40..K", true],
    ["(si)", "40..300", true],
    ["si", "40..70000", true],
    ["si", "16#28..16#12C", true],
    ["si", "200..300", false],
    ["si", "101..300", false],
    ["neg", "40..300", false],
    ["neg", "-300..-1", true],
    ["neg", "-INT#200..100", true],
    ["sr1", "40..300", true],
    ["al1", "40..300", true],
    ["b", "40..300", true],
    ["us", "-5..120", true],
    ["us", "-5..99", false],
    ["ud", "-5..5", true],
    ["d", "-5..5000000000", true],
    ["i", "0..40000", true],
    ["i", "-40000..-1", false],
  ];
  const source = `TYPE SR : SINT(-100..100); AL : SINT; END_TYPE
PROGRAM Main
VAR CONSTANT K : INT := 300; END_VAR
VAR r : ARRAY[0..29] OF INT; si : SINT := 100; neg : SINT := -100; sr1 : SR := 100; al1 : AL := 100; b : BYTE := 100;
us : USINT := 100; ud : UDINT := 3; d : DINT := -3; i : INT := 30000; END_VAR
${cases.map(([s, l], n) => `CASE ${s} OF ${l}: r[${n}] := 1; ELSE r[${n}] := 2; END_CASE`).join("\n")}
END_PROGRAM`;

  it.skipIf(!hasGpp).each([
    ["the default set", DEFAULT],
    ["the TwinCAT set", TWINCAT],
    ["iec-3", IEC3],
  ] as const)("goes by value in %s", (_, options) => {
    const found = run(source, cases.length, options);
    expect(cases.map(([s, l], n) => `${s} ${l} ${found[n]}`)).toEqual(
      cases.map(([s, l, matches]) => `${s} ${l} ${matches ? 1 : 2}`),
    );
  });

  it.skipIf(!hasGpp)("repeats no label at the type's other end", () => {
    const source = `PROGRAM Main VAR b : BYTE := 4; r : ARRAY[0..0] OF INT; END_VAR
CASE b OF 250..260: r[0] := 1; 4: r[0] := 2; END_CASE END_PROGRAM`;
    expect(run(source, 1, DEFAULT)).toEqual([2]);
    expect(warningsOf(source, DEFAULT).join()).not.toContain("repeats");
  });

  it("lists no value past the type's end, and keeps the warning", () => {
    const result = compile(`PROGRAM Main VAR si : SINT; n : INT; END_VAR
CASE si OF 126..300: n := 1; END_CASE END_PROGRAM`);
    expect(result.cppCode.match(/case -?\d+:/g)).toEqual([
      "case 126:",
      "case 127:",
    ]);
    expect(result.warnings.map((w) => w.message)).toContainEqual(
      expect.stringMatching(/CASE range bound 300 is outside SINT/),
    );
  });
});

describe("a value two inline enumerations of one POU share", () => {
  const later = (source: string, options: Options): string[] =>
    warningsOf(source, options).filter((m) => m.includes("TwinCAT takes"));
  const program = (body: string, vars = ""): string => `PROGRAM Main
VAR e1 : (aa, w1, zz); e2 : (aa, m1, m2, m3, zz); i : INT; r : ARRAY[0..3] OF INT; ${vars} END_VAR
${body}
END_PROGRAM`;

  it.each([
    "e1 := zz;",
    "e1 := (zz);",
    "IF e1 = zz THEN i := 1; END_IF",
    "CASE e1 OF zz: i := 1; END_CASE",
  ])("warns of TwinCAT's other number: %s", (body) => {
    expect(later(program(body), TWINCAT)).toEqual([
      expect.stringMatching(
        /^'zz' is 2 here, as in the inline enumeration of 'Main\.e1'; TwinCAT takes 4, its number in the inline enumeration of 'Main\.e2'/,
      ),
    ]);
    expect(later(program(body), DEFAULT)).toEqual([]);
    expect(later(program(body), IEC3)).toEqual([]);
  });

  it("does not warn where the number is the same or the enumeration the last", () => {
    expect(later(program("e1 := aa; e2 := zz; e1 := w1;"), TWINCAT)).toEqual(
      [],
    );
  });

  it("warns in a METHOD unless its own enumeration has the value", () => {
    const block = (vars: string): string => `FUNCTION_BLOCK FB
VAR f1 : (bb, zz); f2 : (cc, c2, zz); END_VAR
METHOD M : INT ${vars} f1 := zz; END_METHOD
END_FUNCTION_BLOCK`;
    expect(later(block(""), TWINCAT)).toHaveLength(1);
    expect(later(block("VAR m1 : (zz, dd); END_VAR"), TWINCAT)).toEqual([]);
  });

  it("refuses the bare value without an enumeration beside it", () => {
    expect(errorsOf(program("i := zz;"), TWINCAT)).toEqual([
      expect.stringMatching(/^Ambiguous enum member 'zz'/),
    ]);
  });

  it.skipIf(!hasGpp)("keeps the number of the variable's enumeration", () => {
    const source = program(
      `e1 := zz; r[0] := e1; e2 := zz; r[1] := e2; CASE e1 OF zz: r[2] := 1; END_CASE IF e1 = zz THEN r[3] := 1; END_IF`,
    );
    expect(run(source, 4, TWINCAT)).toEqual([2, 4, 1, 1]);
  });
});

describe.skipIf(!hasGpp)(
  "a pointer member reached through a REFERENCE TO",
  () => {
    const TYPES = `FUNCTION_BLOCK FB
VAR_INPUT n : INT; o : POINTER TO INT; END_VAR VAR_OUTPUT q : INT; END_VAR
METHOD PUBLIC G : INT G := n; END_METHOD
q := n + 1;
END_FUNCTION_BLOCK
TYPE S0 : STRUCT v : INT := 9; END_STRUCT;
S1 : STRUCT p : POINTER TO INT; ps : POINTER TO S0; a : ARRAY[0..1] OF POINTER TO INT; rt : REF_TO INT; f : POINTER TO FB; END_STRUCT;
END_TYPE
`;

    it("is dereferenced after the reference", () => {
      const source = `${TYPES}
FUNCTION FI : INT VAR_INPUT rr : REFERENCE TO S1; END_VAR FI := rr.p^ + rr.a[1]^; END_FUNCTION
FUNCTION_BLOCK FC VAR_INPUT rr : REFERENCE TO S1; END_VAR VAR_OUTPUT q : INT; END_VAR
METHOD M : INT M := rr.p^; END_METHOD
PROPERTY PP : INT GET PP := rr.ps^.v; END_GET END_PROPERTY
q := M() + PP;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FC VAR_OUTPUT z : INT; END_VAR z := rr.p^ + THIS.rr.p^; END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S1; rr : REFERENCE TO S1; s0 : S0; x : INT := 4; y : INT := 6; fb1 : FB; rf : REFERENCE TO FB; pi : POINTER TO INT;
ap1 : ARRAY[0..1] OF POINTER TO INT; ra : REFERENCE TO ARRAY[0..1] OF POINTER TO INT; rp : REFERENCE TO POINTER TO INT;
fc1 : FC; fd1 : FD; r : ARRAY[0..19] OF INT; END_VAR
rr REF= s; rr.p := ADR(x); rr.ps := ADR(s0); rr.a[1] := ADR(y); rr.rt := REF(x); rr.f := ADR(fb1);
rf REF= fb1; rf.o := ADR(x); ra REF= ap1; ap1[1] := ADR(y); pi := ADR(y); rp REF= pi;
r[0] := rr.p^; rr.p^ := 5; r[1] := x;
r[2] := rr.ps^.v; rr.ps^.v := 8; r[3] := s0.v;
r[4] := rr.a[1]^; rr.a[1]^ := 7; r[5] := y;
r[6] := rr.rt^; r[7] := rf.o^; r[8] := ra[1]^; r[9] := rp^;
rr.f^(n := 3); r[10] := rr.f^.q; r[11] := rr.f^.G();
rr.p^.3 := TRUE; r[12] := x; rr.p^ := 5;
r[13] := FI(s); fc1(rr := s); r[14] := fc1.q; fd1(rr := s); r[15] := fd1.z;
END_PROGRAM`;
      const expected = [4, 5, 9, 8, 6, 7, 5, 5, 7, 7, 4, 3, 13, 12, 13, 10];
      for (const options of [DEFAULT, TWINCAT]) {
        expect(run(source, expected.length, options)).toEqual(expected);
      }
    });

    it("is read under the lock of the shared global it is bound into", () => {
      const source = `${TYPES}
PROGRAM Main
VAR_EXTERNAL gs : S1; gr : REFERENCE TO S1; END_VAR
VAR rr : REFERENCE TO S1; x : INT := 4; y : INT := 6; fb1 : FB; r : ARRAY[0..19] OF INT; END_VAR
gs.p := ADR(x); gs.a[1] := ADR(y); gs.f := ADR(fb1); rr REF= gs; gr REF= gs;
r[0] := rr.p^; rr.p^ := 5; r[1] := x; r[2] := rr.a[1]^; rr.a[1]^ := 7; r[3] := y;
r[4] := gr.p^; gr.p^ := 3; r[5] := x; r[6] := gr.a[1]^; gr.a[1]^ := 1; r[7] := y;
gr.f^(n := 5); r[8] := gr.f^.q; r[9] := rr.f^.G();
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL gs : S1; gr : REFERENCE TO S1; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1); TASK T2(INTERVAL := T#20ms, PRIORITY := 2);
PROGRAM P1 WITH T1 : Main; PROGRAM P2 WITH T2 : Main;
END_RESOURCE
END_CONFIGURATION`;
      expect(compile(source).cppCode).toContain("iec_ref_read(GR->read()");
      const expected = [4, 5, 6, 7, 5, 3, 7, 1, 6, 5];
      expect(run(source, expected.length, DEFAULT)).toEqual(expected);
      expect(
        run(source, expected.length, DEFAULT, [
          "-DSTRUCPP_THREADED",
          "-pthread",
        ]),
      ).toEqual(expected);
    });
  },
);

describe("an instance named like a standard function", () => {
  const FA = `FUNCTION_BLOCK FA VAR_INPUT a : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := a + 1; END_FUNCTION_BLOCK
TYPE SB : STRUCT f : ARRAY[0..1] OF FA; left : FA; END_STRUCT; END_TYPE
`;
  const names =
    "len left right mid concat insert delete replace find sel mux limit shl rol add move abs expt trunc eq real_to_int".split(
      " ",
    );

  it.skipIf(!hasGpp)("is called as an element, a member and through ^", () => {
    const arrays = `${FA}PROGRAM Main
VAR ${names.map((n) => `${n} : ARRAY[0..1] OF FA;`).join(" ")} r : ARRAY[0..29] OF INT; END_VAR
${names.map((n, i) => `${n}[1](a := ${i}); r[${i}] := ${n}[1].q;`).join("\n")}
END_PROGRAM`;
    for (const options of [DEFAULT, TWINCAT, IEC3]) {
      expect(run(arrays, names.length, options)).toEqual(
        names.map((_, i) => i + 1),
      );
    }
    const paths = `${FA}FUNCTION_BLOCK FO
VAR mid : ARRAY[0..1] OF FA; concat : POINTER TO FA; h : FA; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD M : INT mid[0](a := 5); M := mid[0].q; END_METHOD
concat := ADR(h); concat^(a := 1); o := h.q + M();
END_FUNCTION_BLOCK
PROGRAM Main
VAR left : POINTER TO FA; right : SB; len : ARRAY[0..1, 0..1] OF FA; fo1 : FO; h : FA; r : ARRAY[0..9] OF INT; END_VAR
left := ADR(h); left^(a := 4); r[0] := h.q;
right.f[0](a := 5); r[1] := right.f[0].q; right.left(a := 6); r[2] := right.left.q;
len[0, 1](a := 7, q => r[3]); fo1(); r[4] := fo1.o;
END_PROGRAM`;
    for (const options of [DEFAULT, TWINCAT]) {
      expect(run(paths, 5, options)).toEqual([5, 6, 7, 8, 8]);
    }
  });

  it("still has its inputs checked, as the function has its own", () => {
    expect(
      errorsOf(
        `${FA}PROGRAM Main VAR len : ARRAY[0..1] OF FA; END_VAR len[1](a := 'x'); END_PROGRAM`,
        DEFAULT,
      ),
    ).toHaveLength(1);
    expect(
      errorsOf(
        `${FA}PROGRAM Main VAR i : INT; END_VAR i := LEN(3); END_PROGRAM`,
        DEFAULT,
      ),
    ).toEqual([expect.stringMatching(/'LEN' expects ANY_STRING/)]);
  });
});

describe("MOVE of a pointer", () => {
  const TYPES = `TYPE S1 : STRUCT v : INT := 7; END_STRUCT; PS : POINTER TO S1; PT : PS; RS : REF_TO S1; PI : POINTER TO INT;
H : STRUCT m : PS; e : ARRAY[0..1] OF POINTER TO S1; END_STRUCT; END_TYPE
`;

  it.skipIf(!hasGpp)(
    "is stored in the same pointer type of another name",
    () => {
      const source = `${TYPES}
FUNCTION F : PS VAR_INPUT x : POINTER TO S1; END_VAR F := MOVE(x); END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT x : POINTER TO S1; END_VAR VAR_OUTPUT q : INT; END_VAR VAR z : PS; END_VAR
METHOD PUBLIC M : PS M := MOVE(x); END_METHOD
z := MOVE(x); q := z^.v;
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : ARRAY[0..1] OF S1; p : PS; q : POINTER TO S1; t : PT; h1 : H; f1 : FB; i : INT := 3; pi1 : PI; pi2 : POINTER TO INT; r : ARRAY[0..19] OF INT; END_VAR
s[1].v := 8; p := ADR(s[0]); q := MOVE(p); r[0] := q^.v;
q := ADR(s[1]); p := MOVE(q); r[1] := p^.v;
t := MOVE(p); r[2] := t^.v; q := MOVE(t); t := MOVE(MOVE((q))); r[3] := t^.v;
pi1 := ADR(i); pi2 := MOVE(pi1); r[4] := pi2^; pi1 := MOVE(pi2); r[5] := pi1^;
h1.e[1] := MOVE(p); h1.m := MOVE(h1.e[1]); q := MOVE(EN := TRUE, IN := h1.m); r[6] := q^.v;
q := F(MOVE(p)); r[7] := q^.v; f1(x := MOVE(p)); r[8] := f1.q; q := MOVE(f1.M()); r[9] := q^.v;
p := ADR(s[0]); q := MOVE(p + SIZEOF(S1)); r[10] := q^.v; q := MOVE(q - SIZEOF(S1)); r[11] := q^.v;
q := SEL(TRUE, p, p + SIZEOF(S1)); r[12] := q^.v;
END_PROGRAM`;
      const expected = [7, 8, 8, 8, 3, 3, 8, 8, 8, 8, 8, 7, 8];
      for (const options of [DEFAULT, TWINCAT]) {
        expect(run(source, expected.length, options)).toEqual(expected);
      }
    },
  );

  it.skipIf(!hasGpp)(
    "is stored in the same REF_TO type of another name",
    () => {
      const source = `TYPE S1 : STRUCT v : INT := 7; END_STRUCT; RS : REF_TO S1; END_TYPE
PROGRAM Main
VAR s : S1; a : RS; b : REF_TO S1; r : ARRAY[0..1] OF INT; END_VAR
a := REF(s); b := MOVE(a); r[0] := b^.v; a := NULL; a := MOVE(b); r[1] := a^.v;
END_PROGRAM`;
      for (const options of [DEFAULT, TWINCAT, IEC3]) {
        expect(run(source, 2, options)).toEqual([7, 7]);
      }
    },
  );

  it("is an address where an INT takes it, an offset an error", () => {
    const source = (value: string): string => `PROGRAM Main
VAR p : POINTER TO INT; k : INT; END_VAR
k := ${value};
END_PROGRAM`;
    const address = expect.stringMatching(/64-bit address, which INT cannot/);
    for (const value of ["p", "MOVE(p)", "SEL(TRUE, p, p)"]) {
      expect(errorsOf(source(value), DEFAULT)).toEqual([]);
      expect(warningsOf(source(value), DEFAULT)).toContainEqual(address);
    }
    for (const value of ["MOVE(p + 1)", "SEL(TRUE, p + 1, p + 1)"]) {
      expect(errorsOf(source(value), DEFAULT)).toEqual([address]);
    }
  });

  it.each([
    ["b := MOVE(a);", /^Cannot assign REF_TO S1 to REF_TO INT/],
    ["a := MOVE(p);", /^Cannot assign POINTER TO S1 to REF_TO S1/],
    ["p := MOVE(a);", /^Cannot assign REF_TO S1 to POINTER TO S1/],
  ])("is refused as the pointer itself is: %s", (body, message) => {
    const source = `${TYPES}PROGRAM Main
VAR a : RS; b : REF_TO INT; p : PS; END_VAR
${body}
END_PROGRAM`;
    expect(errorsOf(source, DEFAULT)).toEqual([expect.stringMatching(message)]);
    expect(errorsOf(source.replace(/MOVE\((\w)\)/, "$1"), DEFAULT)).toEqual([
      expect.stringMatching(message),
    ]);
  });
});

describe.skipIf(!hasGpp)(
  "SEL and MUX with the own result of a STRUCT type",
  () => {
    it("take it as a variable of that type", () => {
      const source = `TYPE S1 : STRUCT v : INT; END_STRUCT; AL : S1; END_TYPE
FUNCTION B : S1 VAR_INPUT a : S1; END_VAR B.v := 1; B := SEL(TRUE, B, a); END_FUNCTION
FUNCTION C : AL VAR_INPUT a : S1; END_VAR C.v := 1; C := MUX(0, C, a); C.v := C.v + 1; C := SEL(FALSE, C, a); END_FUNCTION
FUNCTION_BLOCK FB METHOD PUBLIC M : S1 VAR_INPUT a : S1; END_VAR M.v := 4; M := SEL(TRUE, a, M); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S1 := (v := 9); t : S1; f : FB; r : ARRAY[0..2] OF INT; END_VAR
t := B(s); r[0] := t.v; t := C(s); r[1] := t.v; t := f.M(s); r[2] := t.v;
END_PROGRAM`;
      for (const options of [DEFAULT, TWINCAT, IEC3]) {
        expect(run(source, 3, options)).toEqual([9, 2, 4]);
      }
    });
  },
);
