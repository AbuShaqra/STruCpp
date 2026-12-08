// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 71: operands that reached g++ unrefused. An FB instance given to a
 * non-pointer elementary input (`F(x := o)`), an ARRAY given to a standard
 * function no overload takes it in (`MAX(THIS.a1, 1)`), an ARRAY beside a
 * value or an ARRAY of other bounds in SEL/MUX, and an ARRAY operand of an
 * arithmetic, bitwise or unary operator are refused; their valid neighbours
 * are not.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const PRELUDE = `INTERFACE I
METHOD M : BOOL
END_METHOD
END_INTERFACE
FUNCTION_BLOCK Counter IMPLEMENTS I
VAR_OUTPUT n : INT; END_VAR
METHOD M : BOOL
END_METHOD
END_FUNCTION_BLOCK
TYPE Arr : ARRAY[1..2] OF INT; END_TYPE
TYPE Arr2 : ARRAY[1..2] OF INT; END_TYPE
TYPE ML : LWORD; END_TYPE
TYPE ST : STRUCT a : ARRAY[1..2] OF INT; END_STRUCT END_TYPE
FUNCTION Fl : LWORD
VAR_INPUT x : LWORD; END_VAR
Fl := x;
END_FUNCTION
FUNCTION Fd : DINT
VAR_INPUT x : DINT; END_VAR
Fd := x;
END_FUNCTION
FUNCTION Fs : INT
VAR_INPUT x : STRING; END_VAR
END_FUNCTION
FUNCTION Fm : LWORD
VAR_INPUT x : ML; END_VAR
END_FUNCTION
FUNCTION Fi : BOOL
VAR_INPUT x : I; END_VAR
END_FUNCTION
FUNCTION Fc : BOOL
VAR_INPUT x : Counter; END_VAR
END_FUNCTION
FUNCTION Fp : BOOL
VAR_INPUT x : POINTER TO Counter; END_VAR
END_FUNCTION
FUNCTION Fr : BOOL
VAR_INPUT x : REFERENCE TO Counter; END_VAR
END_FUNCTION
FUNCTION_BLOCK G
VAR_INPUT x : LWORD; k : DINT; END_VAR
METHOD M2 : BOOL
VAR_INPUT x : LWORD; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_INPUT ai : ARRAY[1..2] OF INT; END_VAR
VAR o : Counter; g : G; lw : LWORD; i : INT; r : REAL; c : BOOL; b : BOOL; w : WORD;
  s : ST; a1 : ARRAY[1..2] OF INT; a2 : ARRAY[1..2] OF INT; a4 : ARRAY[0..1] OF INT;
  ar : ARRAY[1..2] OF REAL; ab : ARRAY[1..2] OF BOOL; an : Arr; an2 : Arr2;
  ao : ARRAY[1..2] OF Counter; END_VAR
`;

const LINE = PRELUDE.split("\n").length;

const errorsOf = (body: string, dialect?: string): string[] =>
  compile(
    `${PRELUDE}${body}\nEND_FUNCTION_BLOCK`,
    dialect === undefined ? {} : { dialect },
  ).errors.map((e) => `${e.line - LINE}:${e.column}: ${e.message}`);

const INSTANCE = "is an instance of FUNCTION_BLOCK 'Counter', which the";

describe("S20 item 71: an FB instance given to an elementary input", () => {
  it.each([
    [
      "lw := Fl(x := o);",
      `0:15: 'o' ${INSTANCE} LWORD input 'x' cannot take; pass its address: ADR(o)`,
    ],
    [
      "lw := Fl(o);",
      `0:10: 'o' ${INSTANCE} LWORD input 'x' cannot take; pass its address: ADR(o)`,
    ],
    [
      "lw := Fm(x := o);",
      `0:15: 'o' ${INSTANCE} ML input 'x' cannot take; pass its address: ADR(o)`,
    ],
    ["i := Fd(x := o);", `0:14: 'o' ${INSTANCE} DINT input 'x' cannot take`],
    ["i := Fs(x := o);", `0:14: 'o' ${INSTANCE} STRING input 'x' cannot take`],
    [
      "g(x := o);",
      `0:8: 'o' ${INSTANCE} LWORD input 'x' cannot take; pass its address: ADR(o)`,
    ],
    ["g(k := o);", `0:8: 'o' ${INSTANCE} DINT input 'k' cannot take`],
    [
      "b := g.M2(o);",
      `0:11: 'o' ${INSTANCE} LWORD input 'x' cannot take; pass its address: ADR(o)`,
    ],
    [
      "b := g.M2(x := o);",
      `0:16: 'o' ${INSTANCE} LWORD input 'x' cannot take; pass its address: ADR(o)`,
    ],
    [
      "lw := Fl(x := ao[1]);",
      `0:15: 'ao[...]' ${INSTANCE} LWORD input 'x' cannot take`,
    ],
  ])("refuses %s", (body, error) => {
    expect(errorsOf(body)).toEqual([error]);
  });

  it("gives no ADR hint under iec-3 (no pointer_to)", () => {
    // The prelude's POINTER TO and REFERENCE TO inputs are refused under iec-3 too
    const own = errorsOf("lw := Fl(x := o);", "iec-3").filter((e) =>
      e.startsWith("0:"),
    );
    expect(own).toEqual([`0:15: 'o' ${INSTANCE} LWORD input 'x' cannot take`]);
  });

  it("still takes instances where an input holds them, and addresses", () => {
    expect(
      errorsOf(`b := Fi(x := o);
b := Fc(x := o);
b := Fp(ADR(o));
b := Fr(o);
lw := Fl(ADR(o));
lw := Fl(x := o.n);
g(x := ADR(o));`),
    ).toEqual([]);
  });
});

describe("S20 item 71: ARRAY operands", () => {
  it.each([
    [
      "i := MAX(THIS.a1, 1);",
      "0:10: Argument 'IN1' of 'MAX' expects ANY_ELEMENTARY, got an ARRAY",
    ],
    [
      "i := LIMIT(0, THIS.a1, 2);",
      "0:15: Argument 'IN' of 'LIMIT' expects ANY_ELEMENTARY, got an ARRAY",
    ],
    [
      "i := ADD(THIS.a1, 1);",
      "0:10: Argument 'IN1' of 'ADD' expects ANY_NUM, got an ARRAY",
    ],
    [
      "i := SHL(1, THIS.a1);",
      "0:13: Argument 'N' of 'SHL' expects INT, got an ARRAY",
    ],
    [
      "r := SQRT(THIS.a1);",
      "0:11: Argument 'IN' of 'SQRT' expects ANY_REAL, got an ARRAY",
    ],
    [
      "a1 := SEL(c, a1, i);",
      "0:7: 'SEL' mixes an ARRAY with a value; a selection of an ARRAY takes ARRAYs of its declared type only",
    ],
    [
      "i := SEL(c, 5, a1);",
      "0:6: 'SEL' mixes an ARRAY with a value; a selection of an ARRAY takes ARRAYs of its declared type only",
    ],
    [
      "an := MUX(1, an, 5);",
      "0:7: 'MUX' mixes an ARRAY with a value; a selection of an ARRAY takes ARRAYs of its declared type only",
    ],
    [
      "a1 := SEL(c, a1, a4);",
      "0:7: 'SEL' mixes an ARRAY with an ARRAY of other bounds or element type; a selection of an ARRAY takes ARRAYs of its declared type only",
    ],
    [
      "a1 := SEL(c, a1, ar);",
      "0:7: 'SEL' mixes an ARRAY with an ARRAY of other bounds or element type; a selection of an ARRAY takes ARRAYs of its declared type only",
    ],
    [
      "i := a1 + 1;",
      "0:6: 'a1' is an ARRAY, which + cannot take; apply it to its elements",
    ],
    [
      "i := 1 - (a1);",
      "0:11: 'a1' is an ARRAY, which - cannot take; apply it to its elements",
    ],
    [
      "r := a1 ** 2;",
      "0:6: 'a1' is an ARRAY, which ** cannot take; apply it to its elements",
    ],
    [
      "i := ai MOD 2;",
      "0:6: 'ai' is an ARRAY, which MOD cannot take; apply it to its elements",
    ],
    [
      "w := w XOR s.a;",
      "0:12: 's.a' is an ARRAY, which XOR cannot take; apply it to its elements",
    ],
    [
      "i := THIS.a1 * 2;",
      "0:6: 'THIS.a1' is an ARRAY, which * cannot take; apply it to its elements",
    ],
    [
      "i := an / 2;",
      "0:6: 'an' is an ARRAY, which / cannot take; apply it to its elements",
    ],
    [
      "i := -a1;",
      "0:7: 'a1' is an ARRAY, which - cannot take; apply it to its elements",
    ],
    [
      "b := NOT ab;",
      "0:10: 'ab' is an ARRAY, which NOT cannot take; apply it to its elements",
    ],
    [
      "b := an = an2;",
      "0:6: 'an' is an ARRAY, which = cannot compare; compare its elements",
    ],
  ])("refuses %s", (body, error) => {
    expect(errorsOf(body)).toEqual([error]);
  });

  it("still takes ARRAYs where C++ does, and their elements", () => {
    expect(
      errorsOf(`a1 := SEL(c, a1, a2);
a1 := SEL(c, a1, THIS.a2);
a1 := SEL(c, a1, s.a);
a1 := SEL(c, a1, ai);
a1 := SEL(c, a1, [1, 2]);
an := SEL(c, an, an2);
an := SEL(c, an, a1);
a1 := MUX(0, a1, a2, a1);
a1 := MOVE(THIS.a1);
i := a1[1] + 1;
i := -a1[2];
b := NOT ab[1];
i := MAX(a1[1], a2[2]);`),
    ).toEqual([]);
  });
});
