// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 140: a POINTER TO element is the variable it reaches: bound to a
 * VAR_IN_OUT, VAR_OUTPUT, REF/REF=, standard functions and FB calls; string
 * elements through a POINTER TO STRING or a string alias; TIME into LTIME
 * outputs.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const FEATURES = [
  "pointer_to",
  "reference_to",
  "ref_assign",
  "dynamic_memory",
  "fb_init",
  "struct_extends",
];

const errors = (source: string): string[] =>
  compile(source, {
    headerFileName: "generated.hpp",
    features: FEATURES,
  }).errors.map((e) => e.message);

const compileOk = (source: string) =>
  compile(source, { headerFileName: "generated.hpp", features: FEATURES });

describe("S21 item 140: pointer element bindings", () => {
  it("binds p[1] to in-outs, outputs, REF/REF=, ADD and FB calls", () => {
    const r = compileOk(`FUNCTION F_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; F_IO := x;
END_FUNCTION
FUNCTION F_OUT : INT
VAR_OUTPUT o : INT; END_VAR
o := 7; F_OUT := 1;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT x : INT; END_VAR
x := x + 2;
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ARRAY[0..2] OF INT; p : POINTER TO INT; r : REF_TO INT; i : INT := 2; f : FB; OUT : ARRAY[0..9] OF INT; END_VAR
p := ADR(a);
OUT[0] := F_IO(p[1]);
OUT[1] := F_OUT(o => p[1]);
r := REF(p[1]);
r REF= p[1];
OUT[2] := ADD(p[1], i);
f(x := p[1]);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("iec_var_at(strucpp::iec_at(P");
  });

  it("measures a pointer element passed to an ANY input as its target type", () => {
    const r = compileOk(`FUNCTION F_ANY : DINT
VAR_INPUT v : ANY; END_VAR
F_ANY := v.diSize;
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; p : POINTER TO INT; r : DINT; END_VAR
p := ADR(a);
r := F_ANY(p[1]);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("TYPE_INT");
  });

  it("calls a block through a pointer element, direct and through an alias", () => {
    const r = compileOk(`TYPE PF : POINTER TO FB; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR fbs : ARRAY[0..1] OF FB; pf : PF; pd : POINTER TO FB; OUT : ARRAY[0..9] OF INT; END_VAR
pf := ADR(fbs);
pf[1](i := 3);
OUT[0] := pf[1].o;
pd := ADR(fbs);
pd[0](i := 4);
OUT[1] := pd[0].o;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(".I = 3;");
    expect(r.cppCode).toContain(".I = 4;");
  });

  it("wraps pointer elements of elementary, enum, string and alias target types", () => {
    const r = compileOk(`TYPE E : (A, B); END_TYPE
TYPE EA : E; END_TYPE
TYPE MS : STRING[4]; END_TYPE
FUNCTION FE : INT
VAR_OUTPUT e : E; END_VAR
e := E#B; FE := 1;
END_FUNCTION
FUNCTION FEA : INT
VAR_OUTPUT e : EA; END_VAR
e := E#B; FEA := 1;
END_FUNCTION
FUNCTION FC : INT
VAR_OUTPUT c : CHAR; END_VAR
c := 'Z'; FC := 1;
END_FUNCTION
PROGRAM Main
VAR es : ARRAY[0..1] OF E; pe : POINTER TO E; eas : ARRAY[0..1] OF EA; pea : POINTER TO EA;
  msa : ARRAY[0..1] OF MS; pms : POINTER TO MS; c : CHAR; OUT : ARRAY[0..9] OF INT; END_VAR
pe := ADR(es);
OUT[0] := FE(e => pe[1]);
pea := ADR(eas);
OUT[2] := FEA(e => pea[1]);
msa[1] := 'abcd';
pms := ADR(msa);
pms[1][2] := 'Q';
c := pms[1][2];
OUT[1] := FC(c => msa[1][2]);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("iec_var_at(strucpp::iec_at(PE");
  });

  it("annotates THIS and SUPER member accesses like bare members", () => {
    const r = compileOk(`TYPE MS : STRING[4]; END_TYPE
FUNCTION F_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; F_IO := x;
END_FUNCTION
FUNCTION F_OUT : INT
VAR_OUTPUT o : INT; END_VAR
o := 7; F_OUT := 1;
END_FUNCTION
FUNCTION_BLOCK Base
VAR p : POINTER TO INT; arr : ARRAY[0..1] OF INT; ms : MS; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS Base
VAR o : INT; END_VAR
METHOD M : INT
p := ADR(arr);
THIS.ms := 'abcd';
THIS.ms[2] := 'Q';
o := F_IO(x := THIS.p[1]) + F_OUT(o => THIS.p[2]);
M := F_IO(x := SUPER.p[1]) + TO_INT(THIS.ms[2]) + F_IO(x := THIS.p^) + F_IO(x := SUPER.p^);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; END_VAR
fb.M();
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("iec_var_at(strucpp::iec_at((*this)");
    expect(r.cppCode).toContain("iec_var_at((*this)");
  });
});

describe("S21 item 140: string elements and temporal outputs", () => {
  it("indexes characters through a POINTER TO STRING and a string alias", () => {
    expect(
      errors(`TYPE MS : STRING[4]; END_TYPE
TYPE PS : POINTER TO STRING; END_TYPE
TYPE PMS : POINTER TO MS; END_TYPE
PROGRAM Main
VAR s : STRING := 'abcd'; ps : POINTER TO STRING; psa : PS; ms : MS; pms : POINTER TO MS; pmsa : PMS;
  msa : ARRAY[0..1] OF MS; c : CHAR; END_VAR
ps := ADR(s); psa := ADR(s); pms := ADR(ms); pmsa := ADR(ms);
ms := 'abcd'; msa[1] := 'abcd';
ps^[2] := 'Q';
psa^[2] := 'R';
pms^[3] := 'Z';
pmsa^[3] := 'K';
ms[1] := 'M';
msa[1][2] := 'Q';
c := pms^[3];
c := pmsa^[3];
END_PROGRAM`),
    ).toEqual([]);
  });

  it("takes a string element as CHAR output and REFERENCE TO input", () => {
    expect(
      errors(`FUNCTION FC : INT
VAR_OUTPUT c : CHAR; END_VAR
c := 'Z'; FC := 1;
END_FUNCTION
FUNCTION FR : INT
VAR_INPUT c : REFERENCE TO CHAR; END_VAR
c := 'Y'; FR := 1;
END_FUNCTION
PROGRAM Main
VAR s : STRING := 'abcd'; r : REF_TO CHAR; OUT : ARRAY[0..9] OF INT; END_VAR
OUT[0] := FC(c => s[2]);
OUT[1] := FR(c := s[3]);
r REF= s[4];
END_PROGRAM`),
    ).toEqual([]);
  });

  it("keeps REF(s[i]) refused", () => {
    expect(
      errors(`PROGRAM Main
VAR s : STRING; r : REF_TO CHAR; END_VAR
r := REF(s[1]);
END_PROGRAM`),
    ).toContain(
      "REF() cannot take a character of a string (S[...]); assign it to a CHAR or WCHAR variable first",
    );
  });

  it("copies a TIME output into an LTIME variable or pointer element", () => {
    const r = compileOk(`FUNCTION FTIME : INT
VAR_OUTPUT t : TIME; END_VAR
t := T#3S; FTIME := 1;
END_FUNCTION
PROGRAM Main
VAR lt : LTIME; arr : ARRAY[0..1] OF LTIME; p : POINTER TO LTIME; OUT : ARRAY[0..9] OF DINT; END_VAR
p := ADR(arr);
OUT[0] := FTIME(t => lt);
OUT[1] := FTIME(t => p[1]);
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("TO_LTIME(");
  });
});
