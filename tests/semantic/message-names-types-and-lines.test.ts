// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a message says and where: the names as declared, the whole types of a
 * mismatch, the IL line of an operator, and the paths of the debug table.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const CONFIG = `
CONFIGURATION C
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I1 WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
`;

/** The errors of a compile, as `line:column message`. */
const errorsOf = (src: string): string[] =>
  compile(src, { fileName: "m.st" }).errors.map(
    (e) => `${e.line}:${e.column} ${e.message}`,
  );
/** The messages alone. */
const messagesOf = (src: string): string[] =>
  compile(src, { fileName: "m.st" }).errors.map((e) => e.message);

describe("debug path of a variable a METHOD hides", () => {
  const leaves = (src: string) => compile(src + CONFIG, { debug: true });

  it("is the plain path, its C++ qualified", () => {
    const r = leaves(`FUNCTION_BLOCK B
VAR A : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C1 EXTENDS B
METHOD PUBLIC A : INT
A := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR O : C1; END_VAR
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.debugMap!.leaves.map((l) => l.path)).toEqual(["I1.O.A"]);
    expect(r.debugTableCpp).toContain(".O.B::A");
  });

  it("stays qualified where a variable hides it", () => {
    const r = leaves(`FUNCTION_BLOCK B
VAR A : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C1 EXTENDS B
VAR A : DINT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR O : C1; END_VAR
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.debugMap!.leaves.map((l) => l.path)).toEqual([
      "I1.O.B::A",
      "I1.O.A",
    ]);
  });
});

describe("IL operator errors", () => {
  const il = (body: string): string[] =>
    errorsOf(`PROGRAM I
VAR a, x, y : INT; b : BOOL; s : STRING; d : DATE; END_VAR
${body}END_PROGRAM
`).map((e) => e.slice(0, 44));

  it("are at the instruction applying the operator, in a chain", () => {
    expect(il("LD a\nADD 1\nADD s\nST a\n")).toEqual([
      "5:5 Operator '+' does not apply to STRING; j",
    ]);
    expect(il("LD a\nMUL 2\nADD s\nADD 3\nST a\n")).toEqual([
      "5:5 Operator '+' does not apply to STRING; j",
    ]);
  });

  it("are at the opening instruction of a parenthesis and at ANDN, NOT, STN", () => {
    expect(il("LD a\nMUL( d\n)\nST a\n")).toEqual([
      "4:6 Operator '*' does not apply to INT and D",
    ]);
    expect(il("LD b\nANDN s\nST b\n")).toEqual([
      "4:6 Operator 'NOT' does not apply to STRING",
    ]);
    expect(il("LD a\nADD 1\nST a\nLDN s\nST b\n")).toEqual([
      "6:5 Operator 'NOT' does not apply to STRING",
    ]);
  });

  it("are at the instruction in a body with jumps", () => {
    expect(
      il(
        "LD a\nGT 3\nJMPC skip\nLD a\nADD 1\nADD s\nST a\nskip:\nLD a\nST x\n",
      ),
    ).toEqual(["8:5 Operator '+' does not apply to STRING; j"]);
  });

  it("are given once for a result stored twice", () => {
    expect(il("LD a\nADD 1\nADD s\nST x\nST y\n")).toHaveLength(1);
  });

  it("leaves correct IL alone", () => {
    expect(
      il("LD a\nADD( 2\nMUL 3\n)\nSUB 1\nST a\nLDN b\nANDN b\nNOT\nSTN b\n"),
    ).toEqual([]);
  });
});

describe("operator and assignment wording", () => {
  it("names both operands of ** with a BOOL and a TIME, as the other operators", () => {
    const of = (expr: string): string[] =>
      messagesOf(`PROGRAM I
VAR b : BOOL; t : TIME; r : REAL; END_VAR
t := ${expr};
END_PROGRAM`);
    for (const [expr, types] of [
      ["b ** t", "BOOL and TIME"],
      ["t ** b", "TIME and BOOL"],
    ]) {
      expect(of(expr!)).toEqual([
        `Operator '**' does not apply to ${types}; a BOOL has no arithmetic with a date or time`,
      ]);
    }
    expect(of("r ** t")).toEqual(["Operator '**' does not apply to TIME"]);
  });
});

describe("STRING into a pointer alias", () => {
  it("suggests ADR as for a plain POINTER TO", () => {
    expect(
      messagesOf(`TYPE Ps : POINTER TO STRING; Pw : POINTER TO WSTRING; Ptm : POINTER TO TIME; Pi : POINTER TO INT; MyStr : STRING; Pm : POINTER TO MyStr; Pp : Ps; END_TYPE
PROGRAM I
VAR p : Ps; q : POINTER TO STRING; w : Pw; ws : WSTRING; s : STRING; pt : Ptm; t : TIME; pn : Pi; m : Pm; pps : Pp; END_VAR
p := s;
q := s;
w := ws;
pt := t;
pn := s;
m := s;
pps := s;
p := ADR(s);
END_PROGRAM`),
    ).toEqual([
      "Cannot assign STRING to Ps: take the variable's address with ADR(...)",
      "Cannot assign STRING to POINTER TO STRING: take the variable's address with ADR(...)",
      "Cannot assign WSTRING to Pw: take the variable's address with ADR(...)",
      "Cannot assign TIME to Ptm",
      "Cannot assign STRING to Pi",
      "Cannot assign STRING to Pm: take the variable's address with ADR(...)",
      "Cannot assign STRING to Pp: take the variable's address with ADR(...)",
    ]);
  });
});

describe("VAR_EXTERNAL type mismatch", () => {
  const mismatch = (global: string, external: string): string[] =>
    messagesOf(`VAR_GLOBAL g : ${global}; END_VAR
PROGRAM I
VAR_EXTERNAL g : ${external}; END_VAR
END_PROGRAM`).map((m) => m.replace(/^.* in program 'I': /, ""));

  it("names the reference level of a reference to an ARRAY", () => {
    for (const kind of ["POINTER TO", "REFERENCE TO", "REF_TO"]) {
      expect(
        mismatch(`${kind} ARRAY[0..3] OF INT`, `${kind} ARRAY[0..2] OF INT`),
      ).toEqual([
        `expected '${kind} ARRAY[0..3] OF INT' but found '${kind} ARRAY[0..2] OF INT'`,
      ]);
    }
  });

  it("names every bound of an array of arrays", () => {
    expect(
      mismatch(
        "ARRAY[0..3] OF ARRAY[0..1] OF INT",
        "ARRAY[0..1] OF ARRAY[0..2] OF INT",
      ),
    ).toEqual([
      "expected 'ARRAY[0..3] OF ARRAY[0..1] OF INT' but found 'ARRAY[0..1] OF ARRAY[0..2] OF INT'",
    ]);
    expect(
      mismatch(
        "ARRAY[0..1] OF POINTER TO ARRAY[0..1] OF INT",
        "ARRAY[0..1] OF POINTER TO ARRAY[0..2] OF INT",
      ),
    ).toEqual([
      "expected 'ARRAY[0..1] OF POINTER TO ARRAY[0..1] OF INT' but found 'ARRAY[0..1] OF POINTER TO ARRAY[0..2] OF INT'",
    ]);
  });

  it("names a STRING's length and the ARRAY beside another type", () => {
    expect(mismatch("STRING(10)", "INT")).toEqual([
      "expected 'STRING(10)' but found 'INT'",
    ]);
    expect(mismatch("ARRAY[0..3] OF INT", "DINT")).toEqual([
      "expected 'ARRAY[0..3] OF INT' but found 'DINT'",
    ]);
  });

  it("accepts the same type", () => {
    for (const t of [
      "POINTER TO ARRAY[0..3] OF INT",
      "ARRAY[0..3] OF ARRAY[0..1] OF INT",
      "STRING(10)",
    ]) {
      expect(mismatch(t, t)).toEqual([]);
    }
  });

  it("names them for the global of a CONFIGURATION", () => {
    expect(
      messagesOf(`PROGRAM Main
VAR_EXTERNAL g : POINTER TO ARRAY[0..2] OF INT; END_VAR
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL g : POINTER TO ARRAY[0..3] OF INT; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I1 WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION`)[0],
    ).toMatch(
      /expected 'POINTER TO ARRAY\[0\.\.3\] OF INT' but found 'POINTER TO ARRAY\[0\.\.2\] OF INT'$/,
    );
  });
});

describe("identifiers of an ARRAY type in a message", () => {
  it("are spelled as declared", () => {
    expect(
      messagesOf(`TYPE MyRec : STRUCT v : INT; END_STRUCT; MyOther : STRUCT v : INT; END_STRUCT; END_TYPE
FUNCTION F : INT
VAR CONSTANT Vx : INT := 2; Wx : INT := 3; Len : INT := 5; END_VAR
VAR
  a : ARRAY[0..1] OF ARRAY[0..Vx] OF INT; b : ARRAY[0..1] OF ARRAY[0..Wx] OF INT;
  c : ARRAY[0..1] OF ARRAY[0..1] OF MyRec; d : ARRAY[0..1] OF ARRAY[0..1] OF MyOther;
  e : ARRAY[0..1] OF MyRec; g : ARRAY[0..1] OF MyOther;
END_VAR
a := b;
c := d;
e := g;
END_FUNCTION`),
    ).toEqual([
      "Cannot store ARRAY[0..1] OF ARRAY[0..Wx] OF INT in a variable of type ARRAY[0..1] OF ARRAY[0..Vx] OF INT; the element arrays differ",
      "Cannot store ARRAY[0..1] OF ARRAY[0..1] OF MyOther in a variable of type ARRAY[0..1] OF ARRAY[0..1] OF MyRec",
      "Cannot store ARRAY[0..1] OF MyOther in a variable of type ARRAY[0..1] OF MyRec",
    ]);
  });

  it("are spelled as declared inside quotes", () => {
    expect(
      messagesOf(`TYPE MyRec : STRUCT v : INT; END_STRUCT; MyOther : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL g : ARRAY[0..1] OF POINTER TO MyRec; END_VAR
PROGRAM I
VAR_EXTERNAL g : ARRAY[0..1] OF POINTER TO MyOther; END_VAR
END_PROGRAM`)[0],
    ).toMatch(
      /expected 'ARRAY\[0\.\.1\] OF POINTER TO MyRec' but found 'ARRAY\[0\.\.1\] OF POINTER TO MyOther'$/,
    );
  });
});
