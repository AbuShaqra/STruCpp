// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 131: ANY inputs accept every writable variable TwinCAT accepts
 * (STRUCT, UNION, ARRAY, enum, FB and interface variables, pointers,
 * references, subranges, BITs, VAR_IN_OUT and ARRAY[*] views), and
 * ANY_INT/ANY_NUM take enums, bit strings and BITs (not BOOL or pointers).
 */
import { describe, it, expect } from "vitest";
import {
  compile,
  parseTestFile,
  analyzeTestFile,
  generateTestMain,
  buildPOUInfoFromAST,
} from "../../src/index.js";
import { TYPE_CLASS_MEMBERS } from "../../src/semantic/any-inputs.js";

const FEATURES = [
  "bit_type",
  "union",
  "reference_to",
  "ref_assign",
  "pointer_to",
  "platform_types",
  "self_caret",
  "postfix_enum_base",
] as const;

const TYPES = `TYPE E : (A, B); END_TYPE
TYPE E2 : (C, D) DINT; END_TYPE
TYPE SB : STRUCT x : INT; y : BIT; z : INT; END_STRUCT END_TYPE
TYPE ASB : SB; END_TYPE
TYPE U1 : UNION a : INT; b : DWORD; END_UNION END_TYPE
TYPE AA : ARRAY[0..2] OF INT; END_TYPE
TYPE AI : INT; END_TYPE
TYPE SR : INT(0..10); END_TYPE
TYPE RI : REFERENCE TO INT; END_TYPE
TYPE PI : POINTER TO INT; END_TYPE
TYPE RR : REF_TO INT; END_TYPE
TYPE RA : REFERENCE TO ARRAY[0..1] OF INT; END_TYPE
INTERFACE I_S
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS I_S
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT o : DINT; END_VAR
VAR_IN_OUT io : INT; st : SB; arr : ARRAY[*] OF INT; END_VAR
VAR k : INT; END_VAR
METHOD Size : DINT
VAR_INPUT a : ANY; END_VAR
Size := a.diSize;
END_METHOD
o := Size(a := THIS^);
END_FUNCTION_BLOCK`;

const FUNCTIONS = `FUNCTION F_Any : DINT
VAR_INPUT v : ANY; END_VAR
F_Any := v.diSize;
END_FUNCTION
FUNCTION F_Int : DINT
VAR_INPUT v : ANY_INT; END_VAR
F_Int := v.diSize;
END_FUNCTION
FUNCTION F_Num : DINT
VAR_INPUT v : ANY_NUM; END_VAR
F_Num := v.diSize;
END_FUNCTION
FUNCTION F_Bit : DINT
VAR_INPUT v : ANY_BIT; END_VAR
F_Bit := v.diSize;
END_FUNCTION
FUNCTION F_Real : DINT
VAR_INPUT v : ANY_REAL; END_VAR
F_Real := v.diSize;
END_FUNCTION
FUNCTION F_Str : DINT
VAR_INPUT v : ANY_STRING; END_VAR
F_Str := v.diSize;
END_FUNCTION
FUNCTION F_Date : DINT
VAR_INPUT v : ANY_DATE; END_VAR
F_Date := v.diSize;
END_FUNCTION
FUNCTION F_Elem : DINT
VAR_INPUT v : ANY_ELEMENTARY; END_VAR
F_Elem := v.diSize;
END_FUNCTION
FUNCTION F_IO : DINT
VAR_IN_OUT io : INT; st : SB; arr : ARRAY[*] OF INT; END_VAR
F_IO := F_Any(io) + F_Any(st) + F_Any(arr);
END_FUNCTION`;

const DECLS = `VAR en : E; e2 : E2; s : SB; sa : ASB; u : U1; arr : ARRAY[0..1] OF INT;
  a2 : ARRAY[0..1, 0..2] OF INT; aas : ARRAY[0..1] OF SB; aa : AA;
  ai : AI; i : INT; sr : SR; ri : REFERENCE TO INT; ria : RI;
  p : POINTER TO INT; pia : PI; rto : REF_TO INT; rtoa : RR;
  pv : PVOID; xw : __XWORD; w : WORD; byv : BYTE; dw : DWORD; lw : LWORD;
  fb : FB; it : I_S; ra : RA;
  b : BOOL := TRUE; c : CHAR := 'a'; k : DINT; END_VAR
VAR CONSTANT C_BIT : INT := 3; END_VAR`;

const opts = { features: [...FEATURES] };

const errorsOf = (source: string): string[] =>
  compile(source, opts).errors.map((e) => e.message);

describe("S21 item 131: ANY takes the variables TwinCAT accepts", () => {
  it("accepts every writable variable form and gives the measured type class", () => {
    const r = compile(
      `${TYPES}\n${FUNCTIONS}
PROGRAM Main
${DECLS}
ri REF= i; ria REF= i; p := ADR(i); pia := ADR(i); rto := REF(i); rtoa := REF(i);
k := F_Any(en);
k := F_Any(e2);
k := F_Any(s);
k := F_Any(sa);
k := F_Any(u);
k := F_Any(arr);
k := F_Any(a2);
k := F_Any(aas);
k := F_Any(aa);
k := F_Any(ai);
k := F_Any(i);
k := F_Any(sr);
k := F_Any(ri);
k := F_Any(ria);
k := F_Any(rto);
k := F_Any(rtoa);
k := F_Any(p);
k := F_Any(pia);
k := F_Any(pv);
k := F_Any(xw);
k := F_Any(w.3);
k := F_Any(w.C_BIT);
k := F_Any(s.y);
k := F_Any(fb);
k := F_Any(it);
k := F_Any(ra);
k := F_Any(arr[1]);
k := F_Any(s.x);
k := F_Any(p^);
k := F_Any(rto^);
F_IO(i, s, arr);
END_PROGRAM`,
      opts,
    );
    expect(r.errors).toEqual([]);
    const cpp = r.cppCode;
    for (const expected of [
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_ENUM, EN));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_ENUM, E2_));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_USERDEF, S));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_USERDEF, SA));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_USERDEF, U));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_ARRAY, ARR));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_ARRAY, A2));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_ARRAY, AAS));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_ARRAY, AA_));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, AI_));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_SUBRANGE, SR_));",
      'F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, strucpp::iec_ref(RI_, "RI",',
      'F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, strucpp::iec_ref(RIA, "ria",',
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_POINTER, P));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_POINTER, PIA));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_LWORD, PV));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_LWORD, XW));",
      "F_ANY(strucpp::iec_any_bit(W, 3));",
      "F_ANY(strucpp::iec_any_bit(W, static_cast<uint64_t>(C_BIT)));",
      "F_ANY(strucpp::iec_any_bit((S).bits_0_, 0));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_USERDEF, FB_));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_USERDEF, IT));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, strucpp::iec_ref(RA,",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, strucpp::iec_at(ARR,",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, S.X));",
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, (*strucpp::iec_deref(RTO,",
    ]) {
      expect(cpp).toContain(expected);
    }
    expect(cpp).toContain(
      "SIZE(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_USERDEF, (*this)))",
    );
  });

  it("describes VAR_IN_OUT and ARRAY[*] parameters as references and pointers", () => {
    const r = compile(
      `${TYPES}\n${FUNCTIONS}
PROGRAM Main
${DECLS}
F_IO(i, s, arr);
END_PROGRAM`,
      opts,
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, IO))",
    );
    expect(r.cppCode).toContain(
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, ST))",
    );
    expect(r.cppCode).toContain("F_ANY(strucpp::iec_any_view(ARR))");
  });

  it("accepts an FB's own VAR_IN_OUT and ARRAY[*] members through THIS^", () => {
    const r = compile(
      `${TYPES}
${FUNCTIONS}
FUNCTION_BLOCK FB2
VAR_IN_OUT io : INT; st : SB; arr : ARRAY[*] OF INT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := F_Any(THIS^.io) + F_Any(THIS^.st) + F_Any(THIS^.arr);
END_FUNCTION_BLOCK
PROGRAM Main VAR fb : FB2; s : SB; a : ARRAY[0..1] OF INT; i : INT; END_VAR
fb(io := i, st := s, arr := a);
END_PROGRAM`,
      opts,
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, (*this->IO)))",
    );
    expect(r.cppCode).toContain(
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, (*this->ST)))",
    );
    expect(r.cppCode).toContain("F_ANY(strucpp::iec_any_view(this->ARR))");
  });

  it("accepts a program variable under program_methods", () => {
    const r = compile(
      `FUNCTION F : DINT VAR_INPUT v : ANY; END_VAR F := v.diSize; END_FUNCTION
PROGRAM PX VAR z : INT; END_VAR z := 1; END_PROGRAM
PROGRAM Main VAR k : DINT; END_VAR k := F(PX.z); END_PROGRAM`,
      { features: ["program_methods"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "F(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, __program_PX.Z))",
    );
  });

  it("matches TYPE_CLASS members 42..45 and the descriptor field order", () => {
    const values = new Map(TYPE_CLASS_MEMBERS);
    expect(values.get("TYPE_XSTRING")).toBe(42);
    expect(values.get("TYPE_VARLENARRAY")).toBe(43);
    expect(values.get("TYPE_ANYSTRING")).toBe(44);
    expect(values.get("TYPE_VECTOR")).toBe(45);
    expect(values.get("TYPE_LDATE")).toBe(46);
    expect(values.get("TYPE_LDATEANDTIME")).toBe(47);
    expect(values.get("TYPE_LTIMEOFDAY")).toBe(48);
    const r = compile(
      `FUNCTION F : INT VAR_INPUT v : ANY; END_VAR F := 1; END_FUNCTION`,
      opts,
    );
    expect(r.errors).toEqual([]);
    const anyType = r.ast?.types.find((t) => t.name === "__SYSTEM_ANYTYPE");
    expect(anyType?.definition.kind).toBe("StructDefinition");
    if (anyType?.definition.kind === "StructDefinition") {
      expect(
        anyType.definition.fields.map((f) => f.names[0]?.toLowerCase()),
      ).toEqual(["pvalue", "disize", "typeclass"]);
    }
  });
});

describe("S21 item 131: generic constraints", () => {
  const program = (body: string): string => `${TYPES}
${FUNCTIONS}
PROGRAM Main
${DECLS}
ri REF= i; ria REF= i; p := ADR(i); pia := ADR(i); rto := REF(i); rtoa := REF(i);
${body}
END_PROGRAM`;

  it("accepts enums, bit strings and BITs for ANY_INT and ANY_NUM, not BOOL", () => {
    const source = program(`k := F_Int(en);
k := F_Int(e2);
k := F_Num(en);
k := F_Int(byv);
k := F_Num(w);
k := F_Int(dw);
k := F_Num(lw);
k := F_Int(xw);
k := F_Num(pv);
k := F_Int(w.3);
k := F_Num(s.y);
k := F_Int(ri);
k := F_Num(sr);
k := F_Int(ai);
k := F_Num(s);
k := F_Int(en);
k := F_Int(i);
k := F_Int(s);`);
    expect(errorsOf(source)).toEqual([
      "Argument 'v' of 'F_Num' expects ANY_NUM, got SB",
      "Argument 'v' of 'F_Int' expects ANY_INT, got SB",
    ]);
  });

  it("refuses BOOL, pointers, structs, arrays, FBs and interfaces for ANY_INT/ANY_NUM", () => {
    const source = program(`k := F_Int(i);
k := F_Int(b);
k := F_Num(p);
k := F_Int(pia);
k := F_Num(s);
k := F_Int(arr);
k := F_Num(fb);
k := F_Int(it);
k := F_Real(en);
k := F_Num(en);`);
    expect(errorsOf(source)).toEqual([
      "Argument 'v' of 'F_Int' expects ANY_INT, got BOOL",
      "Argument 'v' of 'F_Num' expects ANY_NUM, got POINTER TO INT",
      "Argument 'v' of 'F_Int' expects ANY_INT, got POINTER TO INT",
      "Argument 'v' of 'F_Num' expects ANY_NUM, got SB",
      "Argument 'v' of 'F_Int' expects ANY_INT, got an ARRAY",
      "Argument 'v' of 'F_Num' expects ANY_NUM, got FB",
      "Argument 'v' of 'F_Int' expects ANY_INT, got I_S",
      "Argument 'v' of 'F_Real' expects ANY_REAL, got E",
    ]);
  });

  it("accepts BIT and bit strings for ANY_BIT, not enums or integers", () => {
    expect(
      errorsOf(
        program(`k := F_Bit(b);
k := F_Bit(byv);
k := F_Bit(w);
k := F_Bit(dw);
k := F_Bit(lw);
k := F_Bit(xw);
k := F_Bit(pv);
k := F_Bit(w.3);
k := F_Bit(s.y);`),
      ),
    ).toEqual([]);
    expect(
      errorsOf(
        program(`k := F_Bit(en);
k := F_Bit(i);
k := F_Bit(s);`),
      ),
    ).toEqual([
      "Argument 'v' of 'F_Bit' expects ANY_BIT, got E",
      "Argument 'v' of 'F_Bit' expects ANY_BIT, got INT",
      "Argument 'v' of 'F_Bit' expects ANY_BIT, got SB",
    ]);
  });

  it("keeps ANY_ELEMENTARY to elementary values and refuses CHAR without a class", () => {
    expect(errorsOf(program("k := F_Elem(s);"))).toEqual([
      "Argument 'v' of 'F_Elem' expects ANY_ELEMENTARY, got SB",
    ]);
    expect(errorsOf(program("k := F_Any(c);"))).toEqual([
      "Argument 'v' of 'F_Any' is a CHAR, which has no __SYSTEM.TYPE_CLASS: an ANY input does not take it",
    ]);
  });

  it("still refuses constants, enum values, literals, expressions, call results, ADR and NULL", () => {
    const source = `${TYPES}
${FUNCTIONS}
PROGRAM Main
${DECLS}
VAR CONSTANT kc : INT := 3; END_VAR
ri REF= i;
k := F_Any(kc);
k := F_Any(E.A);
k := F_Any(A);
k := F_Any(42);
k := F_Any(INT#5);
k := F_Any('abc');
k := F_Any(i + 1);
k := F_Any(ABS(i));
k := F_Any(ADR(i));
k := F_Any(NULL);
END_PROGRAM`;
    const errors = errorsOf(source);
    expect(errors).toEqual([
      "Argument 'v' of 'F_Any' is the constant 'kc': an ANY input passes the address of a variable, through which the callee can write; a constant is refused",
      "Argument 'v' of 'F_Any' is the enumeration value 'E.A': an ANY input passes the address of a variable, through which the callee can write; a constant is refused",
      "Argument 'v' of 'F_Any' is the enumeration value 'A': an ANY input passes the address of a variable, through which the callee can write; a constant is refused",
      "Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
      "Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a constant or an expression is refused, as in TwinCAT",
    ]);
  });
});

describe("S21 item 131 review: special descriptor paths", () => {
  const base = `TYPE SB : STRUCT x : INT; y : BIT; END_STRUCT END_TYPE
FUNCTION F : DINT
VAR_INPUT v : ANY; END_VAR
F := v.diSize;
END_FUNCTION
FUNCTION F_TC : DINT
VAR_INPUT v : ANY; END_VAR
F_TC := DINT_TO_DINT(TO_DINT(v.typeclass)) * 1000 + v.diSize;
END_FUNCTION`;

  it("unwraps parenthesized REF_TO, BIT, BIT member and ARRAY[*] arguments", () => {
    const r = compile(
      `${base}
FUNCTION G : DINT
VAR_IN_OUT arr : ARRAY[*] OF INT; END_VAR
G := F((arr));
END_FUNCTION
PROGRAM Main VAR r : REF_TO INT; i : INT; s : SB; w : WORD; a : ARRAY[0..2] OF INT; k : DINT; END_VAR
r := REF(i);
k := F((r)); k := F((w.3)); k := F((s.y)); k := G(a);
END_PROGRAM`,
      opts,
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "F(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, (*strucpp::iec_deref(R,",
    );
    expect(r.cppCode).toContain("F(strucpp::iec_any_bit(W, 3));");
    expect(r.cppCode).toContain("F(strucpp::iec_any_bit((S).bits_0_, 0));");
    expect(r.cppCode).toContain("G_result = F(strucpp::iec_any_view(ARR));");
  });

  it("names a bit index on a member path, in a POU and through THIS^", () => {
    const r = compile(
      `${base}
TYPE SW : STRUCT w : WORD; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR w : WORD; END_VAR
VAR CONSTANT C : DINT := 3; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := F(THIS^.w.C);
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : SW; k : DINT; END_VAR
VAR CONSTANT C : DINT := 3; END_VAR
k := F(s.w.C);
END_PROGRAM`,
      opts,
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "F(strucpp::iec_any_bit(S.W, static_cast<uint64_t>(C)));",
    );
    expect(r.cppCode).toContain(
      "F(strucpp::iec_any_bit(this->W, static_cast<uint64_t>(C)));",
    );
  });

  it("resolves BIT members of inherited, program-named and test-file bases", () => {
    const r = compile(
      `${base}
FUNCTION_BLOCK Base
VAR_OUTPUT o : DINT; END_VAR
VAR st : SB; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS Base
VAR_OUTPUT o2 : DINT; END_VAR
o2 := F(st.y);
END_FUNCTION_BLOCK
PROGRAM PX VAR s : SB; END_VAR END_PROGRAM
PROGRAM Main VAR k : DINT; END_VAR
k := F(PX.s.y);
END_PROGRAM`,
      { ...opts, features: [...FEATURES, "program_methods"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "F(strucpp::iec_any_bit((__program_PX.S).bits_0_, 0));",
    );
    expect(r.cppCode).toContain(
      "O2 = F(strucpp::iec_any_bit((ST).bits_0_, 0));",
    );
  });

  it("dereferences REF_TO members reached through THIS^ and SUPER^", () => {
    const r = compile(
      `${base}
FUNCTION_BLOCK Base
VAR r : REF_TO INT; rs : REF_TO SB; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS Base
VAR_OUTPUT o1 : DINT; o2 : DINT; END_VAR
o1 := F(THIS^.r);
o2 := F(SUPER^.rs);
END_FUNCTION_BLOCK
PROGRAM Main VAR d : Der; END_VAR END_PROGRAM`,
      opts,
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("(*strucpp::iec_deref((*this).R,");
    expect(r.cppCode).toContain(
      "(*strucpp::iec_deref(static_cast<BASE&>(*this).RS,",
    );
  });

  it("describes a VAR_IN_OUT of REF_TO at its target", () => {
    const r = compile(
      `${base}
FUNCTION F_IO : DINT
VAR_IN_OUT io : REF_TO INT; END_VAR
F_IO := F_TC(io);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT io : REF_TO INT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
o := F_TC(THIS^.io);
END_FUNCTION_BLOCK
PROGRAM Main VAR r : REF_TO INT; i : INT; k : DINT; fb : FB; END_VAR
r := REF(i); k := F_IO(r); fb(io := r);
END_PROGRAM`,
      opts,
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "F_TC(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, (*strucpp::iec_deref(IO,",
    );
    expect(r.cppCode).toContain(
      "F_TC(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_REFERENCE, (*strucpp::iec_deref((*(*this).IO),",
    );
  });

  it("refuses CHAR through REFERENCE TO, REF_TO and VAR_IN_OUT", () => {
    const errors = errorsOf(`${base}
FUNCTION F_IO : DINT
VAR_IN_OUT io : CHAR; END_VAR
F_IO := F(io);
END_FUNCTION
PROGRAM Main
VAR c : CHAR; r : REFERENCE TO CHAR; rr : REF_TO CHAR; k : DINT; END_VAR
r REF= c; rr := REF(c);
k := F(r); k := F(rr); k := F_IO(c);
END_PROGRAM`);
    expect(errors).toEqual([
      "Argument 'v' of 'F' is a CHAR, which has no __SYSTEM.TYPE_CLASS: an ANY input does not take it",
      "Argument 'v' of 'F' is a CHAR, which has no __SYSTEM.TYPE_CLASS: an ANY input does not take it",
      "Argument 'v' of 'F' is a CHAR, which has no __SYSTEM.TYPE_CLASS: an ANY input does not take it",
    ]);
  });
});

describe("S21 item 131 review 2: member names, time aliases and test diagnostics", () => {
  it("accepts members whose names end in digits and TIME_OF_DAY/DATE_AND_TIME", () => {
    const r = compile(
      `TYPE ST : STRUCT x : INT; ch1 : INT; b8 : WORD; END_STRUCT END_TYPE
FUNCTION F : DINT
VAR_INPUT v : ANY; END_VAR
F := v.diSize;
END_FUNCTION
FUNCTION FD : DINT
VAR_INPUT v : ANY_DATE; END_VAR
FD := v.diSize;
END_FUNCTION
FUNCTION FE : DINT
VAR_INPUT v : ANY_ELEMENTARY; END_VAR
FE := v.diSize;
END_FUNCTION
TYPE T : TIME_OF_DAY; END_TYPE
PROGRAM Main
VAR s : ST; tod1 : TIME_OF_DAY; dt1 : DATE_AND_TIME; t : T; k : DINT; END_VAR
k := F(s.ch1); k := F(s.x); k := F(s.b8);
k := FD(tod1); k := FD(dt1); k := FE(tod1); k := FE(dt1); k := FD(t);
END_PROGRAM`,
      opts,
    );
    expect(r.errors).toEqual([]);
  });

  it("reports one member error and no follow-ups in a test file", () => {
    const src = compile(
      `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION F_Any : DINT
VAR_INPUT v : ANY; END_VAR
F_Any := v.diSize;
END_FUNCTION
PROGRAM MAIN
VAR s : ST; i : INT; r : REFERENCE TO ST; ar : ARRAY[0..2] OF INT; END_VAR
r REF= s;
END_PROGRAM`,
      { isTestBuild: true, features: ["reference_to"] },
    );
    expect(src.errors).toEqual([]);
    const errorsFor = (body: string): string[] => {
      const parsed = parseTestFile(
        `TEST 't'\nVAR z : DINT; i : INT; s : ST; r : REFERENCE TO ST; ar : ARRAY[0..2] OF INT; END_VAR\n${body}\nEND_TEST\n`,
        "t.st",
      );
      return analyzeTestFile(
        parsed.testFile!,
        src.symbolTables!,
        src.ast,
      ).errors.map((e) => e.message);
    };
    expect(errorsFor("z := F_Any(s.nope);")).toEqual([
      "STRUCT 'ST' has no member 'nope'",
    ]);
    expect(errorsFor("z := F_Any(r.nope);")).toEqual([
      "STRUCT 'ST' has no member 'nope'",
    ]);
    expect(errorsFor("z := F_Any(ar.nope);")).toEqual([
      "An ARRAY has no member 'nope'",
    ]);
    expect(errorsFor("z := F_Any(i.nope);")).toEqual([
      "A value of type 'INT' has no member 'nope'",
    ]);
    expect(errorsFor("z := F_Any(q.3);")).toEqual(["Undeclared variable 'q'"]);
    expect(errorsFor("z := F_Any(s.nope.y);")).toEqual([
      "STRUCT 'ST' has no member 'nope'",
    ]);
    expect(errorsFor("z := F_Any(r.nope.y);")).toEqual([
      "STRUCT 'ST' has no member 'nope'",
    ]);
    expect(errorsFor("z := F_Any(s.nope[0]);")).toEqual([
      "STRUCT 'ST' has no member 'nope'",
    ]);
    expect(errorsFor("z := F_Any(s.nope^);")).toEqual([
      "STRUCT 'ST' has no member 'nope'",
    ]);
    expect(errorsFor("z := F_Any(ar.nope[0]);")).toEqual([
      "An ARRAY has no member 'nope'",
    ]);
  });
});

describe("S21 item 131 review: test-file ANY arguments", () => {
  it("wraps values, reports member errors and describes a program's BIT member", () => {
    const src = compile(
      `TYPE SB : STRUCT y : BIT; END_STRUCT END_TYPE
FUNCTION F_Any : DINT
VAR_INPUT v : ANY; END_VAR
F_Any := v.diSize;
END_FUNCTION
PROGRAM MAIN
VAR ss : SB; i : INT; END_VAR
ss.y := TRUE;
END_PROGRAM`,
      { isTestBuild: true, features: ["bit_type"] },
    );
    expect(src.errors).toEqual([]);
    const parsed = parseTestFile(
      "TEST 't'\nVAR z : DINT; i : INT; END_VAR\nz := F_Any(MAIN.ss.y);\nz := F_Any((i));\nEND_TEST\n",
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    const errorsOf = (testFile: TestFile): string[] =>
      analyzeTestFile(testFile, src.symbolTables!, src.ast).errors.map(
        (e) => e.message,
      );
    expect(errorsOf(parsed.testFile!)).toEqual([]);
    const refused = parseTestFile(
      "TEST 't'\nVAR z : DINT; i : INT; END_VAR\nz := F_Any(q);\nz := F_Any(i.nope);\nEND_TEST\n",
      "t.st",
    );
    expect(errorsOf(refused.testFile!)).toEqual([
      "Undeclared variable 'q'",
      "A value of type 'INT' has no member 'nope'",
    ]);
    const { pous } = buildPOUInfoFromAST(src.ast!);
    const main = generateTestMain([parsed.testFile!], {
      headerFileName: "generated.hpp",
      pous,
      isTestBuild: true,
      ast: src.ast,
      libraryArchives: src.resolvedLibraries,
    });
    expect(main).toContain(
      "F_ANY(strucpp::iec_any_bit((__test_program_MAIN.SS).bits_0_, 0))",
    );
    expect(main).toContain(
      "F_ANY(strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, (I)))",
    );
  });
});
