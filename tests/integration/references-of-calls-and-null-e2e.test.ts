// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * References bound to a call's result, blocks called behind properties, the
 * accessors a store runs, and NULL as a number or an address; built with g++
 * and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const BLOCKS = `TYPE RI : REFERENCE TO INT; END_TYPE
TYPE EW : (wa, wb := 5) DINT; END_TYPE
VAR_GLOBAL gi : INT; ga : A; END_VAR
VAR_GLOBAL CONSTANT KC : INT := 4; END_VAR
FUNCTION FR : REFERENCE TO INT FR REF= gi; END_FUNCTION
FUNCTION FV : INT FV := 1; END_FUNCTION
FUNCTION_BLOCK FC VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := i + 1; END_FUNCTION_BLOCK
TYPE SF : STRUCT c : FC; END_STRUCT END_TYPE
FUNCTION_BLOCK A
VAR x : INT; t : STRING; c0 : FC; s0 : SF; p : REFERENCE TO INT; END_VAR
VAR_OUTPUT n : INT; END_VAR
PROPERTY PUBLIC V : INT GET V := x; END_GET SET x := V; END_SET END_PROPERTY
PROPERTY PUBLIC VS : INT SET x := VS; END_SET END_PROPERTY
PROPERTY PUBLIC VG : INT GET VG := x; END_GET END_PROPERTY
PROPERTY PUBLIC C : REFERENCE TO INT GET C REF= p; END_GET SET p REF= C; n := n + 1; END_SET END_PROPERTY
PROPERTY PUBLIC B : BOOL SET x := x + 1; IF B THEN n := n + 1; END_IF END_SET END_PROPERTY
PROPERTY PUBLIC G : REFERENCE TO INT GET G REF= p; END_GET END_PROPERTY
PROPERTY PUBLIC Cfg : REFERENCE TO FC GET Cfg REF= c0; END_GET END_PROPERTY
PROPERTY PUBLIC Sr : REFERENCE TO SF GET Sr REF= s0; END_GET END_PROPERTY
PROPERTY PUBLIC Copy : FC GET Copy := c0; END_GET END_PROPERTY
METHOD PUBLIC Me : REFERENCE TO A Me REF= THIS^; END_METHOD
METHOD PUBLIC Up : REFERENCE TO A Up REF= THIS^; Up.V := Up.V + 1; END_METHOD
METHOD PUBLIC Ref : REFERENCE TO INT Ref REF= x; END_METHOD
METHOD PUBLIC RefD : REFERENCE TO DINT END_METHOD
METHOD PUBLIC Txt : POINTER TO STRING Txt := 0; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS A
PROPERTY PUBLIC VS : INT GET VS := x * 10; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR a0 : A; gets : INT; END_VAR
PROPERTY PUBLIC H1 : REFERENCE TO A GET gets := gets + 1; H1 REF= a0; END_GET END_PROPERTY
METHOD PUBLIC Go : INT gets := 0; THIS^.H1.Cfg(i := 7); Go := gets; END_METHOD
END_FUNCTION_BLOCK
FUNCTION MkV : A MkV.V := 3; END_FUNCTION
FUNCTION MkS : A MkS.VS := 3; END_FUNCTION
FUNCTION MkR : REFERENCE TO A MkR REF= ga; MkR.V := 3; MkR.C REF= gi; MkR.C := 8; END_FUNCTION
PROGRAM Oth VAR f : A; END_VAR END_PROGRAM
`;

const main = (
  variables: string,
  body: string,
  declarations = BLOCKS,
): string => `${declarations}PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; ${variables} END_VAR
${body}
END_PROGRAM
`;

const RUN: Array<[string, string, string, string]> = [
  [
    "REF= of a METHOD's, a FUNCTION's and a parenthesised variable",
    "f : A; x : REFERENCE TO INT; k : INT;",
    `x REF= f.Ref(); x := 5; r[0] := f.V; x REF= FR(); x := 6; r[1] := gi;
x REF= (k); x := 7; r[2] := k;`,
    "5 6 7 0 0 0",
  ],
  [
    "a block behind properties, called with one GET",
    "h : H; a : A;",
    `h.H1.Cfg(i := 4); r[0] := h.H1.Cfg.o; a.Sr.c(i := 5); r[1] := a.Sr.c.o;
h.H1.Cfg(i := 6, o => r[2]); r[3] := h.Go();`,
    "5 6 7 1 0 0",
  ],
  [
    "SET for an instance in another PROGRAM",
    "c : INT;",
    `Oth.f.V := 4; r[0] := Oth.f.V; Oth.f.VS := 5; r[1] := Oth.f.V;
Oth.f.C REF= c; Oth.f.C := 6; r[2] := c; r[3] := Oth.f.n;
Oth.f.Me().V := 7; r[4] := Oth.f.V;`,
    "4 5 6 1 7 0",
  ],
  [
    "SET for a FUNCTION's and METHOD's own result",
    "f : A;",
    `r[0] := MkV().V; r[1] := MkS().V; MkR(); r[2] := ga.V; r[3] := gi;
f.Up(); f.Up(); r[4] := f.V;`,
    "3 3 3 8 2 0",
  ],
  [
    "the inherited SET of a block that declares only GET",
    "d : D; e : D := (VS := 3);",
    "d.VS := 2; r[0] := d.VS; r[1] := e.VS;",
    "20 30 0 0 0 0",
  ],
  [
    "a variable as the initial value of a REFERENCE TO property",
    "k, j : INT := 3; f : A := (C := k); a : ARRAY[0..1] OF A := [(C := k), (C := j)];",
    "f.C := f.C + 1; r[0] := k; r[1] := f.n; a[1].C := 9; r[2] := j; r[3] := k;",
    "4 1 9 4 0 0",
  ],
  [
    "NULL beside numbers",
    "w : LWORD; d : DINT; x : INT; a : ARRAY[0..2] OF INT := [5, 6, 7];",
    `IF (w + 1) = NULL THEN r[0] := 1; END_IF IF NULL <> (d + 1) THEN r[1] := 1; END_IF
IF MEMCPY(ADR(x), ADR(x), 2) = NULL THEN r[2] := 1; END_IF
r[3] := TO_DINT(ABS(NULL)); r[4] := TO_DINT(MAX(NULL, 4)); r[5] := a[NULL];`,
    "0 1 0 0 4 5",
  ],
  [
    "NULL beside addresses",
    "x : INT; y : POINTER TO INT;",
    `y := SEL(TRUE, NULL, ADR(x)); IF y <> 0 THEN r[0] := 1; END_IF
y := SEL(FALSE, NULL, y); IF y = 0 THEN r[1] := 1; END_IF
y := MUX(1, ADR(x), NULL, y); IF y = NULL THEN r[2] := 1; END_IF`,
    "1 1 1 0 0 0",
  ],
  [
    "an enumeration in pointer arithmetic, a POINTER TO STRING result, an alias in __ISVALIDREF",
    "a : ARRAY[0..5] OF INT; p, q : POINTER TO INT; e : EW := EW.wa; f : A; v : RI; k : INT;",
    `p := ADR(a); q := p + e; IF q = p THEN r[0] := 1; END_IF
IF f.Txt() = 0 THEN r[1] := 1; END_IF
r[2] := BOOL_TO_INT(__ISVALIDREF(v)); v REF= k; r[3] := BOOL_TO_INT(__ISVALIDREF(v));`,
    "1 1 0 1 0 0",
  ],
  [
    "S= and R= on a property without GET: SET only when the condition is TRUE",
    "f : A; b : BOOL;",
    `f.B S= b; r[0] := f.V; b := TRUE; f.B S= b; r[1] := f.V; r[2] := f.n;
f.B R= b; r[3] := f.V; r[4] := f.n;`,
    "0 1 1 2 1 0",
  ],
  [
    "MAX and MIN of a literal and an unsigned variable",
    "u : UDINT := 7; l : ULINT := 8;",
    "u := MAX(0, u); l := MIN(100, l); r[0] := UDINT_TO_DINT(u); r[1] := ULINT_TO_DINT(l);",
    "7 8 0 0 0 0",
  ],
];

const REFUSED: Array<[string, string, string, string]> = [
  [
    "a call that gives no REFERENCE TO",
    "x : REFERENCE TO INT;",
    "x REF= FV();",
    "REF= takes a variable or a call giving a REFERENCE TO; this call gives an INT",
  ],
  [
    "a call that refers to another type",
    "x : REFERENCE TO INT; f : A;",
    "x REF= f.RefD();",
    "REFERENCE TO INT cannot refer to a REFERENCE TO DINT variable",
  ],
  [
    "a block returned as a copy behind a property",
    "h : H;",
    "h.H1.Copy(i := 1);",
    "'h.H1.Copy' is a PROPERTY of type FC, a copy of the block: only a PROPERTY of type REFERENCE TO FC can be called",
  ],
  [
    "a constant for a REFERENCE TO property",
    "f : A := (C := KC);",
    ";",
    "REF= cannot be bound to the constant 'KC'",
  ],
  [
    "a REFERENCE TO property without SET in an initial value",
    "k : INT; f : A := (G := k);",
    ";",
    "Property 'G' of 'A' is read-only (no SET accessor).",
  ],
  [
    "NULL as the start of a DINT loop",
    "d : DINT;",
    "FOR d := NULL TO 3 DO r[0] := d; END_FOR",
    "Cannot assign NULL to DINT",
  ],
];

const compiled = (source: string): ReturnType<typeof compile> =>
  compile(source, { headerFileName: "generated.hpp", features: FEATURES });

describe("references of calls and NULL", () => {
  it.each(REFUSED)("refuses %s", (_name, variables, body, message) => {
    const { errors } = compiled(main(variables, body));
    expect(errors.map((e) => e.message)).toEqual([message]);
  });

  it("MAX(0, u) of an unsigned variable is one of its type in every mode", () => {
    for (const options of [{}, { dialect: "iec-3" }, { strict: true }]) {
      const result = compile(
        "PROGRAM Main VAR u : UDINT; END_VAR\nu := MAX(0, u);\nEND_PROGRAM\n",
        options,
      );
      expect(result.errors.map((e) => e.message)).toEqual([]);
    }
  });
});

const TESTS = `
TEST 'SET only'
  VAR f : A; END_VAR
  ga.VS := 8; ASSERT_EQ(ga.V, 8);
  Oth.f.VS := 7; ASSERT_EQ(Oth.f.V, 7);
  f.Me().V := 6; ASSERT_EQ(f.V, 6); ASSERT_EQ(f.Me().VG, 6);
END_TEST
TEST 'REFERENCE TO property'
  VAR f : A; c, d : INT; END_VAR
  Oth.f.C REF= c; Oth.f.C := 5; ASSERT_EQ(c, 5); ASSERT_EQ(Oth.f.n, 1);
  f.Me().C REF= d; f.C := 9; ASSERT_EQ(d, 9);
END_TEST
TEST 'through references and pointers'
  VAR f : A; m : Oth; q : REFERENCE TO A; p : POINTER TO A; END_VAR
  q REF= f; q.V := 3; ASSERT_EQ(f.V, 3);
  p := ADR(f); p^.V := 4; ASSERT_EQ(f.V, 4);
  q REF= f.Me(); q.V := 2; ASSERT_EQ(f.V, 2);
  m.f.V := 5; ASSERT_EQ(m.f.V, 5);
END_TEST
`;

const TESTS_REFUSED: Array<[string, string]> = [
  ["q REF= f; c := q.VS;", "Property 'VS' of 'A' has no GET accessor"],
  ["p := ADR(f); c := p^.VS;", "Property 'VS' of 'A' has no GET accessor"],
  ["c := m.f.VS;", "Property 'VS' of 'A' has no GET accessor"],
  ["f.VG := 4;", "Property 'VG' of 'A' has no SET accessor"],
];

const runTests = (testST: string): ReturnType<typeof runE2ETestPipeline> =>
  runE2ETestPipeline({
    sourceST: main("", ";"),
    testST,
    isTestBuild: true,
    tempDirPrefix: "strucpp-callrefs-t-",
    compileOptions: { features: FEATURES },
    passSourceAst: true,
    testFeatures: FEATURES,
  });

describe.skipIf(!hasGpp)("references of calls in test files", () => {
  it("runs the condition of S= before the indices", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: main("", ";", FORMS),
      testST: `TEST 'S='
VAR ab : ARRAY[0..2] OF BOOL; k : INT; END_VAR
ab[k] S= NB(k); ASSERT_TRUE(ab[1]); ASSERT_FALSE(ab[0]);
END_TEST`,
      isTestBuild: true,
      tempDirPrefix: "strucpp-callrefs-s-",
      compileOptions: { features: FEATURES },
      passSourceAst: true,
      testFeatures: FEATURES,
    });
    expect(stdout).toContain("1 test, 1 passed, 0 failed");
    expect(exitCode).toBe(0);
  });

  it("runs the accessors", () => {
    const { stdout, exitCode } = runTests(TESTS);
    expect(stdout).toContain("3 tests, 3 passed, 0 failed");
    expect(exitCode).toBe(0);
  });

  it.each(TESTS_REFUSED)("refuses %s", (body, message) => {
    expect(() =>
      runTests(`TEST 't'
VAR f : A; c : INT; q : REFERENCE TO A; p : POINTER TO A; m : Oth; END_VAR
${body}
END_TEST`),
    ).toThrow(
      message.toUpperCase().includes("VS") ? /VS'.*no GET/i : /VG'.*no SET/i,
    );
  });
});

/** Order of `S=`, stores into an own ARRAY result, an INTERFACE result, other PROGRAMs' references. */
const FORMS = `INTERFACE IP PROPERTY V : INT GET END_GET SET END_SET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS IP
VAR PUBLIC b1 : BOOL; x : INT; END_VAR
PROPERTY PUBLIC B : BOOL GET B := b1; END_GET SET b1 := B; END_SET END_PROPERTY
PROPERTY PUBLIC V : INT GET V := x; END_GET SET x := V; END_SET END_PROPERTY
END_FUNCTION_BLOCK
TYPE AF : ARRAY[0..1] OF F; END_TYPE
TYPE SA : STRUCT a : AF; END_STRUCT END_TYPE
TYPE RF : REFERENCE TO F; END_TYPE
TYPE SR : STRUCT r1 : REFERENCE TO F; END_STRUCT END_TYPE
FUNCTION NB : BOOL VAR_IN_OUT k : INT; END_VAR NB := TRUE; k := k + 1; END_FUNCTION
FUNCTION NF : BOOL VAR_IN_OUT k : INT; END_VAR NF := FALSE; k := k + 1; END_FUNCTION
FUNCTION NX : INT VAR_IN_OUT k : INT; END_VAR NX := k; k := k + 1; END_FUNCTION
FUNCTION NO : BOOL VAR_OUTPUT o : INT; END_VAR NO := TRUE; o := 1; END_FUNCTION
FUNCTION F5 : AF F5[1].V := 6; END_FUNCTION
FUNCTION F6 : REFERENCE TO AF VAR_IN_OUT a : AF; END_VAR F6 REF= a; F6[1].V := 7; END_FUNCTION
FUNCTION F7 : SA F7.a[1].V := 8; END_FUNCTION
FUNCTION GI : IP VAR_IN_OUT f : F; END_VAR GI := f; END_FUNCTION
FUNCTION_BLOCK G
VAR PUBLIC k : INT; f : F; q : REFERENCE TO F; END_VAR
PROPERTY PUBLIC P : AF GET P[1].V := 6; END_GET END_PROPERTY
PROPERTY PUBLIC RA : REFERENCE TO F GET RA REF= q; END_GET SET q REF= RA; RA.V := 100; k := RA.V; RA.x := RA.x + 1; END_SET END_PROPERTY
PROPERTY PUBLIC RC : F GET RC := f; END_GET SET RC.V := RC.V + 1; f := RC; END_SET END_PROPERTY
PROPERTY PUBLIC Pf : REFERENCE TO F GET Pf REF= f; END_GET END_PROPERTY
METHOD PUBLIC Itf : IP Itf := f; END_METHOD
METHOD PUBLIC Rf : REFERENCE TO F Rf REF= f; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK GD EXTENDS G
METHOD PUBLIC Z : INT
VAR y : REFERENCE TO F; END_VAR
y REF= SUPER^.Rf(); y.x := 4; y REF= SUPER^.Pf; Z := y.x; THIS^.q REF= SUPER^.f; Z := Z + q.x;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Oth
VAR f : F; rf : REFERENCE TO F; rr : RF; s : SR; END_VAR
rf REF= f; rr REF= f; s.r1 REF= f;
END_PROGRAM
`;

const SHOWN =
  "r[0] := k; r[1] := BOOL_TO_INT(af[0].b1); r[2] := BOOL_TO_INT(af[1].b1);";
const SHOWN_BITS =
  "r[0] := k; r[1] := BOOL_TO_INT(ab[0]); r[2] := BOOL_TO_INT(ab[1]);";
const ORDER =
  "af : ARRAY[0..2] OF F; ab : ARRAY[0..2] OF BOOL; w : ARRAY[0..2] OF WORD; k : INT; t : BOOL := TRUE;";

// The order is TwinCAT's: the condition, then the indices, a PROPERTY's only when it is TRUE
const RUN_FORMS: Array<[string, string, string, string]> = [
  ["S= of a PROPERTY", ORDER, `af[k].B S= NB(k); ${SHOWN}`, "1 0 1 0 0 0"],
  [
    "R= of a PROPERTY",
    ORDER,
    `af[1].b1 := TRUE; af[k].B R= NB(k); ${SHOWN}`,
    "1 0 0 0 0 0",
  ],
  [
    "S= FALSE with a call as index",
    ORDER,
    `af[NX(k)].B S= FALSE; ${SHOWN}`,
    "0 0 0 0 0 0",
  ],
  [
    "S= with a call as index",
    ORDER,
    `af[NX(k)].B S= t; ${SHOWN}`,
    "1 1 0 0 0 0",
  ],
  [
    "S= with calls on both sides",
    ORDER,
    `af[NX(k)].B S= NB(k); ${SHOWN}`,
    "2 0 1 0 0 0",
  ],
  [
    "S= of a FALSE call",
    ORDER,
    `af[NX(k)].B S= NF(k); ${SHOWN}`,
    "1 0 0 0 0 0",
  ],
  [
    "S= with an output argument",
    ORDER,
    `af[k].B S= NO(o => k); ${SHOWN}`,
    "1 0 1 0 0 0",
  ],
  ["S= of an element", ORDER, `ab[k] S= NB(k); ${SHOWN_BITS}`, "1 0 1 0 0 0"],
  [
    "R= of an element",
    ORDER,
    `ab[1] := TRUE; ab[k] R= NB(k); ${SHOWN_BITS}`,
    "1 0 0 0 0 0",
  ],
  [
    "S= of an element with calls on both sides",
    ORDER,
    `ab[NX(k)] S= NB(k); ${SHOWN_BITS}`,
    "2 0 1 0 0 0",
  ],
  [
    "S= of an element, output argument",
    ORDER,
    `ab[k] S= NO(o => k); ${SHOWN_BITS}`,
    "1 0 1 0 0 0",
  ],
  [
    "S= of a bit of an element",
    ORDER,
    "w[k].3 S= NB(k); r[0] := k; r[1] := w[0]; r[2] := w[1];",
    "1 0 8 0 0 0",
  ],
  [
    "SET of an element of the own result",
    "a : AF; s : SA; g : G;",
    "a := F5(); r[0] := a[1].x; F6(a); r[1] := a[1].x; s := F7(); r[2] := s.a[1].x; a := g.P; r[3] := a[1].x;",
    "6 7 8 6 0 0",
  ],
  [
    "SET through a returned INTERFACE",
    "f : F; g : G;",
    "GI(f).V := 9; g.Itf().V := 5; r[0] := f.x; r[1] := g.f.x; r[2] := GI(f).V;",
    "9 5 9 0 0 0",
  ],
  [
    "references of another PROGRAM",
    "",
    "Oth(); Oth.rf.V := 4; r[0] := Oth.rf.V; Oth.rr.V := 5; r[1] := Oth.rr.V; Oth.s.r1.V := 6; r[2] := Oth.s.r1.V; Oth.rf.x := 7; r[3] := Oth.f.x;",
    "4 5 6 7 0 0",
  ],
  [
    "a PROPERTY's value in its SET",
    "g : G; f : F;",
    "f.x := 5; g.RC := f; r[0] := f.x; r[1] := g.f.x; g.RA REF= f; r[2] := f.x; r[3] := g.k;",
    "5 6 101 100 0 0",
  ],
  ["REF= of a member of SUPER", "d : GD;", "r[0] := d.Z();", "8 0 0 0 0 0"],
  [
    "ADD, SUB and MOD of a wider typed literal and of NULL",
    "i : INT := 3; d : DINT := 9; ud : UDINT := 5; x : REAL := 1.5;",
    "r[0] := ADD(i, DINT#70000); r[1] := SUB(DINT#70000, i); r[2] := LREAL_TO_DINT(ADD(x, LREAL#2.5)); r[3] := ADD(d, NULL); r[4] := ULINT_TO_DINT(ADD(ud, NULL)); r[5] := MOD(DINT#70003, i);",
    "70003 69997 4 9 5 1",
  ],
];

const REFERENCES = `FUNCTION_BLOCK FO VAR PUBLIC g : INT; END_VAR PROPERTY PUBLIC V : INT GET g := g + 1; V := g; END_GET END_PROPERTY
METHOD PUBLIC M : INT g := g * 10; M := g; END_METHOD END_FUNCTION_BLOCK
FUNCTION INC : INT VAR_IN_OUT k : INT; END_VAR k := k + 1; INC := k; END_FUNCTION
FUNCTION FD : DINT VAR_IN_OUT k : INT; END_VAR k := k * 2; FD := k; END_FUNCTION
INTERFACE IP PROPERTY V : INT GET END_GET SET END_SET END_PROPERTY PROPERTY Nx : IP GET END_GET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS IP VAR PUBLIC x : INT; b1 : BOOL; rv : REFERENCE TO INT; pn : REFERENCE TO FA; arf : ARRAY[0..1] OF REFERENCE TO FA; END_VAR PROPERTY PUBLIC V : INT GET V := x; END_GET SET x := V; END_SET END_PROPERTY PROPERTY PUBLIC B : BOOL GET B := b1; END_GET SET b1 := B; END_SET END_PROPERTY PROPERTY PUBLIC RV1 : REFERENCE TO INT GET RV1 REF= rv; END_GET SET rv REF= RV1; END_SET END_PROPERTY PROPERTY PUBLIC Nx : IP GET Nx := THIS^; END_GET END_PROPERTY PROPERTY PUBLIC RF : REFERENCE TO FA GET RF REF= THIS^; END_GET END_PROPERTY
METHOD PUBLIC Me : REFERENCE TO FA Me REF= THIS^; END_METHOD METHOD PUBLIC Itf : IP Itf := THIS^; END_METHOD END_FUNCTION_BLOCK
TYPE AF : ARRAY[0..1] OF FA; END_TYPE
PROGRAM PO VAR ra : REFERENCE TO AF; af : AF; rf : REFERENCE TO FA; arf : ARRAY[0..1] OF REFERENCE TO FA; END_VAR ra REF= af; rf REF= af[0]; arf[1] REF= af[1]; END_PROGRAM
FUNCTION_BLOCK G VAR PUBLIC done : BOOL := TRUE; w : WORD := 2; END_VAR METHOD Step : BOOL done := FALSE; w := 0; END_METHOD METHOD PUBLIC Z1 done S= Step(); END_METHOD METHOD PUBLIC Z2 w.0 S= Step(); END_METHOD END_FUNCTION_BLOCK
FUNCTION Clr : BOOL VAR_IN_OUT q : BOOL; END_VAR q := FALSE; END_FUNCTION FUNCTION St : BOOL VAR_IN_OUT q : BOOL; END_VAR q := TRUE; END_FUNCTION
`;

const RUN_REFERENCES: Array<[string, string, string, string]> = [
  [
    "a PROPERTY of an element of another PROGRAM's REFERENCE TO ARRAY",
    "k : INT;",
    "PO(); PO.ra[1].V := 5; r[0] := PO.af[1].x; PO.ra[1].B S= TRUE; IF PO.af[1].b1 THEN r[1] := 1; END_IF PO.ra[1].RV1 REF= k; PO.af[1].rv := 9; r[2] := k; PO.ra[k - 8].V := 6; r[3] := PO.af[1].x;",
    "5 1 9 6 0 0",
  ],
  [
    "a PROPERTY of a member's ARRAY OF REFERENCE TO",
    "f0 : FA; f1 : FA; k : INT := 1;",
    "f0.arf[1] REF= f1; f0.arf[k].V := 5; r[0] := f1.x;",
    "5 0 0 0 0 0",
  ],
  [
    "S= and R= of a condition that writes the target",
    "g : G; b : BOOL := TRUE; ab : ARRAY[0..1] OF BOOL := [TRUE, TRUE]; c : BOOL;",
    "g.Z1(); IF g.done THEN r[0] := 1; END_IF g.Z2(); r[1] := g.w; b S= Clr(b); IF b THEN r[2] := 1; END_IF ab[0] S= Clr(ab[0]); IF ab[0] THEN r[3] := 1; END_IF c R= St(c); IF c THEN r[4] := 1; END_IF",
    "0 0 0 0 1 0",
  ],
  [
    "SET behind a returned INTERFACE's PROPERTY",
    "f : FA;",
    "f.Itf().Nx.V := 13; r[0] := f.x;",
    "13 0 0 0 0 0",
  ],
  [
    "SET behind a returned block's INTERFACE PROPERTY",
    "f : FA;",
    "f.Me().Nx.V := 13; r[0] := f.x;",
    "13 0 0 0 0 0",
  ],
  [
    "SET behind a returned block's REFERENCE TO property",
    "f : FA;",
    "f.Me().RF.V := 3; r[0] := f.x;",
    "3 0 0 0 0 0",
  ],
  [
    "SET behind a returned block's REFERENCE TO member",
    "f, f2 : FA;",
    "f.pn REF= f2; f.Me().pn.V := 4; r[0] := f2.x;",
    "4 0 0 0 0 0",
  ],
  [
    "SET behind a returned block's ARRAY OF REFERENCE TO",
    "f, f2 : FA; k : INT := 1;",
    "f.arf[1] REF= f2; f.Me().arf[1].V := 4; r[0] := f2.x; f.Me().arf[k].V := 5; r[1] := f2.x;",
    "4 5 0 0 0 0",
  ],
];

/** A sum written with the operator and with the function, and its value. */
const SUMS: Array<[string, string, number]> = [
  ["d + ul", "ADD(d, ul)", 2],
  ["i + u", "ADD(i, u)", 60006],
  ["us - i", "SUB(us, i)", 194],
  ["u + INT#7", "ADD(u, INT#7)", 60007],
  ["ud + LINT#5", "ADD(ud, LINT#5)", 12],
  ["INT#0 - us", "SUB(INT#0, us)", -200],
  ["DINT#0 + u + u", "ADD(DINT#0, u, u)", 120000],
  ["u + u", "ADD(u, u)", 120000],
  ["us * i", "MUL(us, i)", 1200],
  ["us - INT#300", "SUB(us, INT#300)", -100],
  ["d MOD DINT#4", "MOD(d, LINT#4)", -3],
];
for (const [operator, call, value] of SUMS) {
  RUN_REFERENCES.push([
    `${call} as ${operator}`,
    "ul : ULINT := 9; ud : UDINT := 7; d : DINT := -7; i : INT := 6; u : UINT := 60000; us : USINT := 200; x : LINT;",
    `x := ${operator}; r[0] := LINT_TO_DINT(x); x := ${call}; r[1] := LINT_TO_DINT(x);`,
    `${value} ${value} 0 0 0 0`,
  ]);
}
RUN_REFERENCES.push([
  "arithmetic functions run each operand once, in order",
  "f1 : FO; k : INT := 3; d : DINT := 1;",
  `r[0] := SUB(f1.V, f1.M()); r[1] := f1.g; r[2] := SUB(FD(k), INC(k)); r[3] := k;
r[4] := SUB(SUB(INC(k), k), INC(k)); r[5] := ADD(d, INC(k), FD(k));`,
  "-9 10 -1 7 -9 31",
]);
RUN_REFERENCES.push([
  "DIV of a REAL literal and ADD of a REAL zero",
  "d : DINT := 6;",
  "r[0] := LREAL_TO_DINT(DIV(d, REAL#4.0) * 10); r[1] := LREAL_TO_DINT(ADD(REAL#0.0, d) / 4 * 10);",
  "15 15 0 0 0 0",
]);

describe.skipIf(!hasGpp)("references of calls and NULL — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-callrefs-"));
    pchPath = createPCH(tempDir);
  });

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const forms = RUN_FORMS.map(
    ([name, variables, body, expected]) =>
      [name, variables, body, expected, FORMS] as const,
  );
  const blocks = RUN.map(
    ([name, variables, body, expected]) =>
      [name, variables, body, expected, BLOCKS] as const,
  );
  const references = RUN_REFERENCES.map(
    ([name, variables, body, expected]) =>
      [name, variables, body, expected, REFERENCES] as const,
  );
  it.each([...blocks, ...forms, ...references])(
    "runs %s",
    (name, variables, body, expected, declarations) => {
      const result = compiled(main(variables, body, declarations));
      expect(result.errors.map((e) => e.message)).toEqual([]);
      const output = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: name.replace(/\W/g, "_").slice(0, 40),
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN program;
  program.run();
  for (int i = 0; i < 6; ++i)
    std::cout << (i ? " " : "") << static_cast<int32_t>(program.R[i]);
  return 0;
}
`,
      });
      expect(output.trim()).toBe(expected);
    },
  );
});
