// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * PROPERTYs reached through pointer members and THIS, references a GET binds,
 * the type of a pointer beside its target's, REFERENCE TO POINTER TO, and
 * selections of long date and time literals.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT: Partial<CompileOptions> = {
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};
const IEC3: Partial<CompileOptions> = { dialect: "iec-3" };

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ptr-prop-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const errorsOf = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

let runs = 0;
/** The elements of `r` of PROGRAM Main after one cycle. */
const run = (
  source: string,
  options: Partial<CompileOptions> = {},
  library?: string,
): string => {
  const count = Number(/r : ARRAY\[0\.\.(\d+)\]/.exec(source)![1]) + 1;
  const libraries =
    library === undefined
      ? {}
      : {
          libraries: [
            compileStlib([{ fileName: "Lib.st", source: library }], {
              name: "Lib",
              version: "1.0.0",
              namespace: "lib",
            }).archive,
          ],
        };
  const r = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
    ...libraries,
  });
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `case${runs++}`,
    mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i];
}`,
  }).trim();
};

const F = `FUNCTION_BLOCK F VAR a : INT; END_VAR
PROPERTY PUBLIC P : INT GET P := a; END_GET SET a := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)(
  "The SET of a PROPERTY behind a pointer member",
  () => {
    it.each([
      ["POINTER TO", "ADR"],
      ["REF_TO", "REF"],
    ])("is called through THIS of a %s", (kind, take) => {
      expect(
        run(`${F}FUNCTION_BLOCK G VAR_INPUT p : ${kind} F; END_VAR
METHOD PUBLIC M THIS.p^.P := 7; END_METHOD
THIS.p^.P := THIS.p^.P + 1;
END_FUNCTION_BLOCK
PROGRAM Main VAR r : ARRAY[0..1] OF DINT; f1 : F; g1 : G; END_VAR
g1.p := ${take}(f1); g1.M(); r[0] := f1.P; g1(); r[1] := f1.P;
END_PROGRAM`),
      ).toBe("7 8");
    });

    it("is called through SUPER^, STRUCT members, pointers to pointers and references", () => {
      expect(
        run(
          `${F}TYPE S : STRUCT p : POINTER TO F; f : F; END_STRUCT; END_TYPE
FUNCTION_BLOCK B VAR_INPUT p : POINTER TO F; s : S; ps : POINTER TO S; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK G EXTENDS B
VAR_INPUT pp : POINTER TO POINTER TO F; rp : REFERENCE TO POINTER TO F; END_VAR
PROPERTY PUBLIC Z : POINTER TO F GET Z := p; END_GET END_PROPERTY
METHOD PUBLIC M1 SUPER^.p^.P := 1; END_METHOD
METHOD PUBLIC M2 THIS^.s.p^.P := 2; END_METHOD
METHOD PUBLIC M3 THIS^.ps^.f.P := 3; END_METHOD
METHOD PUBLIC M4 SUPER^.ps^.p^.P := 4; END_METHOD
METHOD PUBLIC M5 THIS^.pp^^.P := 5; END_METHOD
METHOD PUBLIC M6 THIS^.rp^.P := 6; END_METHOD
METHOD PUBLIC M7 THIS^.Z^.P := 7; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..6] OF DINT; f1 : F; g1 : G; s : S; pf : POINTER TO F; END_VAR
pf := ADR(f1); g1.p := pf; g1.s.p := pf; s.p := pf; g1.ps := ADR(s); g1.pp := ADR(pf); g1.rp REF= pf;
g1.M1(); r[0] := f1.P; g1.M2(); r[1] := f1.P; g1.M3(); r[2] := s.f.P;
g1.M4(); r[3] := f1.P; g1.M5(); r[4] := f1.P; g1.M6(); r[5] := f1.P;
g1.M7(); r[6] := f1.P;
END_PROGRAM`,
          TWINCAT,
        ),
      ).toBe("1 2 3 4 5 6 7");
    });

    it("takes a reference and works on a library block", () => {
      expect(
        run(
          `FUNCTION_BLOCK G EXTENDS B VAR_INPUT z : INT; END_VAR
METHOD PUBLIC N THIS.p^.P := 8; END_METHOD
METHOD PUBLIC O THIS.p^.Q REF= z; THIS.p^.Q := 9; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR r : ARRAY[0..2] OF DINT; f1 : F; g1 : G; END_VAR
g1.p := REF(f1); g1.M(); r[0] := f1.P; g1.N(); r[1] := f1.P; g1.O(); r[2] := g1.z;
END_PROGRAM`,
          {},
          `FUNCTION_BLOCK F VAR a : INT; m : REFERENCE TO INT; END_VAR
PROPERTY PUBLIC P : INT GET P := a; END_GET SET a := P; END_SET END_PROPERTY
PROPERTY PUBLIC Q : REFERENCE TO INT GET Q REF= m; END_GET SET m REF= Q; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK B VAR_INPUT p : REF_TO F; END_VAR
METHOD PUBLIC M THIS.p^.P := 7; END_METHOD
END_FUNCTION_BLOCK`,
        ),
      ).toBe("7 8 9");
    });
  },
);

describe("A CHAR or WCHAR reached through THIS", () => {
  const BLOCKS = `FUNCTION_BLOCK F VAR w : WCHAR := "z"; c : CHAR := 'z'; h : CHAR := CHAR#'$80'; END_VAR
PROPERTY PUBLIC P : REFERENCE TO WCHAR GET P REF= w; END_GET END_PROPERTY
PROPERTY PUBLIC Q : REFERENCE TO CHAR GET Q REF= c; END_GET END_PROPERTY
METHOD PUBLIC M : BOOL M := THIS.Q = 'z' AND THIS.h > 'a'; END_METHOD
END_FUNCTION_BLOCK
`;

  it.skipIf(!hasGpp)("takes a literal of one character", () => {
    expect(
      run(`${BLOCKS}FUNCTION_BLOCK G VAR f1 : F; END_VAR
VAR_OUTPUT o : ARRAY[0..5] OF BOOL; END_VAR
o[0] := "-" < THIS.f1.P; o[1] := THIS.f1.Q <> 'y'; o[2] := EQ(THIS.f1.Q, 'z');
CASE THIS.f1.Q OF 'z': o[3] := TRUE; END_CASE
THIS.f1.Q := 'y'; o[4] := MAX(THIS.f1.Q, 'x') = 'y'; o[5] := f1.M();
END_FUNCTION_BLOCK
PROGRAM Main VAR r : ARRAY[0..6] OF DINT; g1 : G; f1 : F; i : INT; END_VAR
g1();
FOR i := 0 TO 5 DO r[i] := BOOL_TO_DINT(g1.o[i]); END_FOR
r[6] := BOOL_TO_DINT(f1.M());
END_PROGRAM`),
    ).toBe("1 1 1 1 1 0 1");
  });

  it("is refused beside another type as a variable is", () => {
    const body = (operand: string): string[] =>
      errorsOf(`FUNCTION_BLOCK F VAR w : WCHAR; i : INT; b : BOOL; END_VAR
PROPERTY PUBLIC P : REFERENCE TO WCHAR GET P REF= w; END_GET END_PROPERTY
METHOD PUBLIC M b := ${operand} = 'z'; i := ${operand}; i := ${operand} + 1; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f1 : F; END_VAR f1.M(); END_PROGRAM`);
    expect(body("THIS.P")).toEqual(body("w"));
    expect(body("THIS.P")).toHaveLength(3);
  });
});

describe.skipIf(!hasGpp)("A GET that binds a member of an alias type", () => {
  it.each([
    ["UINT", "3", "4"],
    ["CHAR", "'3'", "'4'"],
    ["TIME", "T#3s", "T#4s"],
    ["LDT", "LDT#2024-01-03-0:0:0", "LDT#2024-01-04-0:0:0"],
  ])("refers to the member of an alias of %s", (type, one, two) => {
    const block = `TYPE A : ${type}; S : STRUCT f : A; END_STRUCT; END_TYPE
FUNCTION_BLOCK F VAR_OUTPUT s : A; t : S; u : ARRAY[0..1] OF A; END_VAR
PROPERTY PUBLIC P : REFERENCE TO ${type} GET P REF= s; END_GET END_PROPERTY
PROPERTY PUBLIC Q : REFERENCE TO A GET Q REF= t.f; END_GET END_PROPERTY
PROPERTY PUBLIC V : REFERENCE TO A GET V REF= THIS.u[1]; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
    const main = `PROGRAM Main VAR r : ARRAY[0..2] OF DINT; f1 : F; END_VAR
f1.P := ${one}; f1.Q := ${two}; f1.V := ${one};
r[0] := BOOL_TO_DINT(f1.s = ${one}); r[1] := BOOL_TO_DINT(f1.t.f = ${two});
r[2] := BOOL_TO_DINT(f1.u[1] = ${one});
END_PROGRAM`;
    expect(run(block + main)).toBe("1 1 1");
    expect(run(main, {}, block)).toBe("1 1 1");
  });
});

describe.skipIf(!hasGpp)(
  "A short time or date stored through a REFERENCE TO the long form",
  () => {
    const block = `TYPE A : LTIME; ST : STRUCT r : REFERENCE TO LTIME; v : LTIME; END_STRUCT; END_TYPE
FUNCTION_BLOCK F
VAR_OUTPUT q : LTIME; a : LDATE; b : LTOD; c : LDT; q2 : LTIME; q3 : LTIME; q4 : A; s : ST; END_VAR
VAR m : REFERENCE TO LTIME; ma : REFERENCE TO LDATE; mb : REFERENCE TO LTOD; mc : REFERENCE TO LDT;
m4 : REFERENCE TO A; t : TIME := T#6s; END_VAR
METHOD PUBLIC M VAR k : REFERENCE TO LTIME; END_VAR k REF= q2; k := t; k := k + t; END_METHOD
PROPERTY PUBLIC P : REFERENCE TO LTIME GET P REF= q3; END_GET END_PROPERTY
m REF= q; m := T#5s; ma REF= a; ma := D#1970-01-03; mb REF= b; mb := TOD#0:0:3;
mc REF= c; mc := DT#1970-01-01-0:0:4; m4 REF= q4; m4 := t; s.r REF= s.v; s.r := t;
M(); P := T#7s;
END_FUNCTION_BLOCK
`;
    const main = `PROGRAM Main VAR r : ARRAY[0..7] OF DINT; f1 : F; END_VAR
f1();
r[0] := BOOL_TO_DINT(f1.q = LTIME#5s); r[1] := BOOL_TO_DINT(f1.a = LDATE#1970-01-03);
r[2] := BOOL_TO_DINT(f1.b = LTOD#0:0:3); r[3] := BOOL_TO_DINT(f1.c = LDT#1970-01-01-0:0:4);
r[4] := BOOL_TO_DINT(f1.q2 = LTIME#12s); r[5] := BOOL_TO_DINT(f1.q3 = LTIME#7s);
r[6] := BOOL_TO_DINT(f1.q4 = LTIME#6s); r[7] := BOOL_TO_DINT(f1.s.v = LTIME#6s);
END_PROGRAM`;

    it("is converted in a source and in a library block", () => {
      expect(run(block + main)).toBe("1 1 1 1 1 1 1 1");
      expect(run(main, {}, block)).toBe("1 1 1 1 1 1 1 1");
    });
  },
);

describe("A pointer to a character, string, date, time or real", () => {
  const TYPES = [
    "CHAR",
    "WCHAR",
    "STRING",
    "TIME",
    "DT",
    "LTIME",
    "LDATE",
    "LREAL",
  ];
  const program = (type: string, body: string, results = 1): string =>
    `VAR_GLOBAL gp, gq : POINTER TO ${type}; END_VAR
PROGRAM Main
VAR r : ARRAY[0..${results - 1}] OF DINT; a : ARRAY[0..1] OF ${type}; p, q : POINTER TO ${type};
u, w : REF_TO ${type}; v : ${type}; n : LINT; b : BOOL; t : TIME; x : LREAL; END_VAR
p := ADR(a[0]); q := ADR(a[1]); gp := p; gq := q; u := REF(a[0]); w := REF(a[1]);
${body}
END_PROGRAM`;

  it.skipIf(!hasGpp).each(TYPES)(
    "is compared and offset as an address: %s",
    (type) => {
      expect(
        run(
          program(
            type,
            `r[0] := BOOL_TO_DINT(p < q AND q >= p AND gp < gq);
r[1] := BOOL_TO_DINT(q = ADR(a[1]) AND ADR(a[0]) <> q AND q <> 0);
r[2] := BOOL_TO_DINT(w = REF(a[1]) AND w <> u AND w <> NULL AND NOT (w = 0));
n := q - p; r[3] := BOOL_TO_DINT(n = SIZEOF(v) AND q - p = SIZEOF(v));
n := gq - ADR(a[0]); r[4] := BOOL_TO_DINT(n = SIZEOF(v));
p := p + SIZEOF(v); r[5] := BOOL_TO_DINT(p = q);
p := p - SIZEOF(v); gp := SIZEOF(v) + gp; r[6] := BOOL_TO_DINT(gp = gq AND p < gp);`,
            7,
          ),
        ),
      ).toBe("1 1 1 1 1 1 1");
    },
  );

  it.each(TYPES)("is no value of %s", (type) => {
    const refused = (body: string): string[] => errorsOf(program(type, body));
    expect(refused("b := p < v;")).toEqual([
      `A pointer or an address cannot be compared with ${type}; it compares only with another address or an integer`,
    ]);
    expect(refused("p := p + v;")).toHaveLength(1);
    expect(refused("t := q - p;")).toEqual(["Cannot assign INT to TIME"]);
    expect(refused("v := q + 1;")).toHaveLength(1);
    expect(refused("x := q + 1;")).toEqual([
      "__XWORD gives a 64-bit address, which LREAL cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT",
    ]);
  });

  it("offsets a pointer to a REAL under --strict", () => {
    expect(
      errorsOf(program("REAL", "n := p + 1; p := p + 4;"), { strict: true }),
    ).toEqual([]);
  });

  it.skipIf(!hasGpp)("keeps a REF_TO comparison in iec-3", () => {
    expect(
      run(
        `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; c, d : CHAR; q : REF_TO CHAR := REF(c); s : REF_TO LDT; l : LDT; END_VAR
s := REF(l); r[0] := BOOL_TO_DINT(q = REF(c) AND q <> REF(d)); r[1] := BOOL_TO_DINT(s = REF(l));
END_PROGRAM`,
        IEC3,
      ),
    ).toBe("1 1");
  });
});

describe.skipIf(!hasGpp)("STRUCTs behind two levels of a pointer", () => {
  it("are compared by their fields with a file-level pointer", () => {
    const globals = `TYPE S : STRUCT a : INT; END_STRUCT; ST : STRUCT q : POINTER TO POINTER TO S; END_STRUCT; AA : ARRAY[0..1] OF S; END_TYPE
VAR_GLOBAL s : AA := [(a := 1), (a := 2)]; p : POINTER TO S := ADR(s[0]); p2 : POINTER TO S := ADR(s[1]);
q : POINTER TO POINTER TO S := ADR(p); w : POINTER TO POINTER TO S := ADR(p2); g : ST := (q := ADR(p));
aq : ARRAY[0..1] OF POINTER TO POINTER TO S := [ADR(p), ADR(p2)];
pa : POINTER TO AA := ADR(s); qa : POINTER TO POINTER TO AA := ADR(pa); END_VAR
`;
    const main = `PROGRAM Main VAR r : ARRAY[0..5] OF DINT; END_VAR
r[0] := BOOL_TO_DINT(q^^ = q^^); r[1] := BOOL_TO_DINT(q^^ <> w^^); r[2] := BOOL_TO_DINT(q^^ = w^^);
r[3] := BOOL_TO_DINT(g.q^^ = q^^); r[4] := BOOL_TO_DINT(aq[0]^^ = aq[1]^^);
r[5] := BOOL_TO_DINT(qa^^[1] <> qa^^[0]);
END_PROGRAM`;
    expect(run(globals + main)).toBe("1 1 0 1 0 1");
    expect(run(main, {}, globals)).toBe("1 1 0 1 0 1");
  });

  it("are no enumeration values named like a library's global", () => {
    expect(
      run(
        `TYPE M : (OFF, SETUP); END_TYPE
PROGRAM Main VAR r : ARRAY[0..1] OF DINT; m : M := SETUP; END_VAR
r[0] := BOOL_TO_DINT(m = SETUP); r[1] := BOOL_TO_DINT(SETUP <> m);
END_PROGRAM`,
        {},
        `TYPE LS : STRUCT a : INT; END_STRUCT; END_TYPE
VAR_GLOBAL SETUP : LS := (a := 5); END_VAR
FUNCTION_BLOCK FL VAR_OUTPUT o : INT; END_VAR o := SETUP.a; END_FUNCTION_BLOCK`,
      ),
    ).toBe("1 0");
  });
});

describe("A REFERENCE TO POINTER TO", () => {
  const TYPES = `FUNCTION_BLOCK F VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := a; END_FUNCTION_BLOCK
TYPE S : STRUCT a : INT; END_STRUCT; P : POINTER TO INT; END_TYPE
FUNCTION G VAR_INPUT b : REFERENCE TO INT; END_VAR b := 9; END_FUNCTION
FUNCTION G2 VAR_IN_OUT b : INT; END_VAR b := 10; END_FUNCTION
`;

  it.skipIf(!hasGpp)("stores an address in the pointer it refers to", () => {
    expect(
      run(`${TYPES}PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; s : S := (a := 5); f1 : F; t : STRING := 'ab'; w : WCHAR := "q"; l : LDT := LDT#2024-01-01-0:0:0;
ps : POINTER TO S; pf : POINTER TO F; pt : POINTER TO STRING; pw : POINTER TO WCHAR; pl : POINTER TO LDT;
rs : REFERENCE TO POINTER TO S REF= ps; rf : REFERENCE TO POINTER TO F REF= pf; rt : REFERENCE TO POINTER TO STRING REF= pt;
rw : REFERENCE TO POINTER TO WCHAR REF= pw; rl : REFERENCE TO POINTER TO LDT REF= pl; v : INT; END_VAR
rs := ADR(s); rf := ADR(f1); rt := ADR(t); rw := ADR(w); rl := ADR(l);
r[0] := ps^.a; rf^(a := 3); r[1] := f1.o; rf^(a := 4, o => v); r[2] := v;
r[3] := BOOL_TO_DINT(pt^ = 'ab' AND rt^ = 'ab'); r[4] := BOOL_TO_DINT(rw^ = "q" AND rl^ = l);
r[5] := BOOL_TO_DINT(rw = ADR(w) AND rw = pw AND rw <> 0 AND pl <= rl);
END_PROGRAM`),
    ).toBe("5 3 4 1 1 1");
  });

  it.skipIf(!hasGpp)(
    "gives its target to a REF=, REF, in-out and index",
    () => {
      const block = `${TYPES}FUNCTION_BLOCK H
VAR x : ARRAY[0..1] OF INT; p0 : POINTER TO INT; rp : REFERENCE TO POINTER TO INT; m : REFERENCE TO INT; q : REF_TO INT; END_VAR
VAR_OUTPUT v : ARRAY[0..6] OF INT; END_VAR
rp REF= p0; THIS.rp := ADR(x);
m REF= rp^; m := 7; v[0] := x[0]; q := REF(THIS.rp^); q^ := 8; v[1] := x[0]; G(b := rp^); v[2] := x[0]; G2(b := rp^); v[3] := x[0];
m REF= rp[1]; m := 6; v[4] := x[1]; rp := rp + 2; v[5] := rp^; IF rp - ADR(x) = 2 THEN v[6] := 1; END_IF
END_FUNCTION_BLOCK
`;
      const main = `PROGRAM Main VAR r : ARRAY[0..6] OF DINT; h1 : H; i : INT; END_VAR
h1(); FOR i := 0 TO 6 DO r[i] := h1.v[i]; END_FOR
END_PROGRAM`;
      expect(run(block + main)).toBe("7 8 9 10 6 6 1");
      expect(run(main, {}, block)).toBe("7 8 9 10 6 6 1");
    },
  );

  it.skipIf(!hasGpp)(
    "is asked for by __ISVALIDREF, also of an alias and in a STRUCT",
    () => {
      expect(
        run(`${TYPES}TYPE ST : STRUCT rp : REFERENCE TO POINTER TO INT; END_STRUCT; END_TYPE
PROGRAM Main VAR r : ARRAY[0..4] OF DINT; i : INT; p : POINTER TO INT; pa : P; rp, rq : REFERENCE TO POINTER TO INT; ra : REFERENCE TO P; s : ST; m : REFERENCE TO INT; END_VAR
rp REF= p; r[0] := BOOL_TO_DINT(__ISVALIDREF(rp)); r[1] := BOOL_TO_DINT(__ISVALIDREF(rq));
s.rp REF= p; s.rp := ADR(i); s.rp^ := 5; r[2] := i; r[3] := BOOL_TO_DINT(__ISVALIDREF(s.rp) AND s.rp = rp);
ra REF= pa; ra := ADR(i); m REF= ra^; m := 6; r[4] := i;
END_PROGRAM`),
      ).toBe("1 0 5 1 6");
    },
  );

  it("refuses what a POINTER TO refuses", () => {
    const refused = (name: string): string[] =>
      [
        "@ := x;",
        "@ := 5;",
        "@ := 1.5;",
        "@ := REF(x);",
        "@ := @ + 1.5;",
        "b := @ < c;",
        "b := @ = 1.5;",
        "c := @;",
        "@^^ := 5;",
        "b := __ISVALIDREF(p);",
      ].flatMap((body) =>
        errorsOf(`PROGRAM Main
VAR x : INT; b : BOOL; c : CHAR; p : POINTER TO INT; rp : REFERENCE TO POINTER TO INT REF= p; END_VAR
${body.replace(/@/g, name)}
END_PROGRAM`).map((m) => m.replace("'rp^'", "'p^'")),
      );
    expect(refused("rp")).toEqual(refused("p"));
    expect(refused("rp")).toHaveLength(10);
  });
});

describe.skipIf(!hasGpp)("Selections of long date and time constants", () => {
  it.each([
    ["LTIME", "LTIME#1s", "LTIME#2s", "LTIME#3s"],
    ["LDATE", "LDATE#2024-01-01", "LDATE#2024-01-02", "LDATE#2024-01-03"],
    ["LTOD", "LTOD#1:0:0", "LTOD#2:0:0", "LTOD#3:0:0"],
    [
      "LDT",
      "LDT#2024-01-01-0:0:0",
      "LDT#2024-01-02-0:0:0",
      "LDT#2024-01-03-0:0:0",
    ],
  ])("are compared and selected among as %s", (type, a, b, c) => {
    const one = `SEL(b, ${a}, ${c})`;
    const two = `SEL(b, ${b}, ${a})`;
    expect(
      run(
        `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; b : BOOL; x : ${type}; v : ${type} := ${c}; END_VAR
x := MAX(${one}, ${two}); r[0] := BOOL_TO_DINT(x = ${b}); x := MIN(${one}, ${two}); r[1] := BOOL_TO_DINT(x = ${a});
r[2] := BOOL_TO_DINT(MUX(1, ${one}, ${two}) = ${b}); r[3] := BOOL_TO_DINT(LT(${one}, ${c}) AND GT(${c}, ${two}));
r[4] := BOOL_TO_DINT(LIMIT(${one}, ${c}, ${two}) = ${b}); r[5] := BOOL_TO_DINT(MAX((${one}), v) = ${c});
r[6] := BOOL_TO_DINT(SEL(b, ${one}, ${two}) = ${a}); r[7] := BOOL_TO_DINT(MAX(MUX(0, ${a}, ${b}), ${two}, ${one}) = ${b});
END_PROGRAM`,
        IEC3,
      ),
    ).toBe("1 1 1 1 1 1 1 1");
  });
});

describe("The value a SET receives", () => {
  const TYPES = `TYPE T : STRUCT r : REF_TO INT; END_STRUCT;
S : STRUCT a : REF_TO INT; d : REF_TO DINT; b : ARRAY[0..1] OF REF_TO INT; t : T; p : POINTER TO INT; pt : POINTER TO T; i : INT; END_STRUCT;
AR : ARRAY[0..1] OF REF_TO INT; END_TYPE
`;
  const block = `${TYPES}FUNCTION_BLOCK F VAR_OUTPUT s : S; x, y, z, w, v : REF_TO INT; q : POINTER TO INT; END_VAR
PROPERTY PUBLIC P : S GET P := s; END_GET
SET s.a := P.a; x := P.b[1]; y := P.t.r; q := P.p; z := P.pt^.r; END_SET END_PROPERTY
PROPERTY PUBLIC A : AR GET END_GET SET w := A[1]; END_SET END_PROPERTY
PROPERTY PUBLIC C : REFERENCE TO S GET END_GET SET v := C.a; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;

  it.skipIf(!hasGpp)("gives its REF_TO fields and elements", () => {
    const main = `PROGRAM Main
VAR r : ARRAY[0..6] OF DINT; f1 : F; s : S; t : T; ar : AR; n : ARRAY[0..5] OF INT := [3, 4, 5, 6, 7, 8]; END_VAR
s.a := REF(n[0]); s.b[1] := REF(n[1]); s.t.r := REF(n[2]); s.p := ADR(n[3]); t.r := REF(n[4]); s.pt := ADR(t); ar[1] := REF(n[5]);
f1.P := s; f1.A := ar; f1.C REF= s;
r[0] := f1.s.a^; r[1] := f1.x^; r[2] := f1.y^; r[3] := f1.q^; r[4] := f1.z^; r[5] := f1.w^; r[6] := f1.v^;
END_PROGRAM`;
    expect(run(block + main)).toBe("3 4 5 6 7 8 3");
    expect(run(`VAR_GLOBAL P : INT; END_VAR\n${block}${main}`)).toBe(
      "3 4 5 6 7 8 3",
    );
    expect(run(main, {}, block)).toBe("3 4 5 6 7 8 3");
  });

  it("is refused where a VAR_INPUT of the type is", () => {
    const stores = [
      "s.a := P.d;",
      "s.a := P.i;",
      "s.a := P.p;",
      "b := P.a < P.a;",
    ];
    const pou = (body: string, member: (b: string) => string): string[] =>
      errorsOf(`${TYPES}FUNCTION_BLOCK F VAR s : S; b : BOOL; END_VAR
${member(body)}
END_FUNCTION_BLOCK
PROGRAM Main VAR f1 : F; END_VAR f1(); END_PROGRAM`);
    for (const body of stores) {
      const set = pou(
        body,
        (b) =>
          `PROPERTY PUBLIC P : S GET P := s; END_GET SET ${b} END_SET END_PROPERTY`,
      );
      expect(set).toHaveLength(1);
      expect(set).toEqual(
        pou(
          body,
          (b) => `METHOD PUBLIC M VAR_INPUT P : S; END_VAR ${b} END_METHOD`,
        ),
      );
    }
  });
});
