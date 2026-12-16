import { describe, it } from "vitest";
import { compile } from "../src/index.js";

const show = (label: string, src: string) => {
  const r = compile(src);
  console.log(label, JSON.stringify({
    errors: r.errors.map((e) => `${e.line}:${e.column} ${e.message}`),
    warnings: r.warnings.map((w) => `${w.line}:${w.column} ${w.message}`),
  }));
};

const STD = `PROGRAM Main
VAR a, b, c : INT; r : INT; x, y : BOOL; s, t : STRING; arr : ARRAY[1..3] OF INT; lr : LREAL; tm : TIME; END_VAR
r := ADD(a, b); r := SUB(a, b); r := MUL(a, b); r := DIV(a, b); r := MOD(a, b);
r := MAX(a, b); r := MIN(a, b); r := LIMIT(a, b, c);
r := SEL(x, a, b); r := MUX(a, c, b);
r := SHL(a, 2); r := SHR(a, 2); r := ROL(a, 2); r := ROR(a, 2);
r := LEN(s); s := LEFT(s, 2); s := RIGHT(s, 2); s := MID(s, 1, 2); s := INSERT(s, t, 1);
s := CONCAT(s, t); s := DELETE(s, 1, 2); s := REPLACE(s, t, 1, 2); s := TRIM(s);
x := EQ(a, b); x := NE(a, b); x := GT(a, b); x := GE(a, b); x := LT(a, b); x := LE(a, b);
x := AND(x, y); x := OR(x, y); x := XOR(x, y); x := NOT(x);
r := MOVE(a); r := ABS(a); lr := SQRT(lr); lr := ABS(lr); lr := SIN(lr);
r := TRUNC(lr); r := SIZEOF(a); r := ANY_TO_INT(a); r := INT_TO_REAL(a);
r := LOWER_BOUND(arr, 1); r := UPPER_BOUND(arr, 1);
tm := ADD(tm, T#1s); tm := MUL(tm, 2);
END_PROGRAM`;

const STD_NAMED = `PROGRAM Main
VAR a, b, d : INT; r : INT; x : BOOL; s : STRING; END_VAR
r := SEL(G := x, IN0 := a, IN1 := b);
r := LIMIT(MN := a, IN := b, MX := d);
r := SHL(IN := a, N := 2);
s := LEFT(STR := s, L := 2);
r := MOVE(IN := a);
r := ADD(IN1 := a, IN2 := b);
END_PROGRAM`;

const STD_MIXED = `PROGRAM Main
VAR a, b, d : INT; r : INT; x : BOOL; s : STRING; END_VAR
r := SEL(IN1 := b, x, a);
r := LIMIT(IN := b, a, d);
r := LEFT(L := 2, s);
s := LEFT(L := 2, s);
END_PROGRAM`;

describe("std battery", () => {
  it("plain", () => show("std", STD));
  it("named", () => show("stdNamed", STD_NAMED));
  it("mixed", () => show("stdMixed", STD_MIXED));
});
