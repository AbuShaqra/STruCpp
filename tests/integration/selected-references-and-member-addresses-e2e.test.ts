// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library whose dependency is not loaded while the sources declare the
 * missing name, SEL and MUX of references to ARRAYs, and writes through a
 * PROPERTY of a constant instance whose pointer a FUNCTION returns, and
 * enumeration values past 2^53, and addresses of a CONFIGURATION global's
 * REFERENCE TO members.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const messages = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] => compile(source, options).errors.map((e) => e.message);

describe("a dependency that is not loaded", () => {
  const library = (
    name: string,
    source: string,
    dependencies: StlibArchive[] = [],
  ): StlibArchive => {
    const built = compileStlib([{ source, fileName: `${name}.st` }], {
      name,
      version: "1.0.0",
      namespace: name,
      dependencies,
    });
    expect(built.errors).toEqual([]);
    return built.archive;
  };
  const base = library(
    "L1",
    `FUNCTION FK : INT FK := 3; END_FUNCTION
FUNCTION_BLOCK BaseB VAR_OUTPUT q : INT; END_VAR q := 1; END_FUNCTION_BLOCK
TYPE Rec : STRUCT a : INT; END_STRUCT; END_TYPE`,
  );
  const user = library(
    "L3",
    `FUNCTION FD : INT FD := FK(); END_FUNCTION
FUNCTION FR : INT VAR r : Rec; END_VAR FR := r.a; END_FUNCTION
FUNCTION FB3 : INT VAR b : BaseB; END_VAR b(); FB3 := b.q; END_FUNCTION
TYPE Two : ARRAY[0..1] OF BaseB; HeldRec : STRUCT b : BaseB; END_STRUCT; END_TYPE
FUNCTION_BLOCK Holder VAR b : BaseB; END_VAR b(); END_FUNCTION_BLOCK
FUNCTION_BLOCK Many VAR b : ARRAY[0..1] OF BaseB; END_VAR b[0](); END_FUNCTION_BLOCK
FUNCTION_BLOCK Named VAR b : Two; END_VAR b[0](); END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS BaseB VAR z : INT; END_VAR z := q; END_FUNCTION_BLOCK
FUNCTION Free : INT Free := 7; END_FUNCTION`,
    [base],
  );
  const main = (vars: string, body: string): string =>
    `PROGRAM Main VAR ${vars} END_VAR ${body} END_PROGRAM`;
  const needs = (name: string): string =>
    `Library 'L3', which this program uses, needs '${name}' of library 'L1', which is not loaded: `;
  const refusal = (name: string): string =>
    `${needs(name)}load 'L1' too and rename the '${name}' declared here, which cannot take its place`;
  const standIn = (name: string): string =>
    `${needs(name)}the '${name}' declared here takes its place; load 'L1' and rename this one to use the library's`;
  const BLOCK =
    "FUNCTION_BLOCK BaseB VAR_OUTPUT q : INT; END_VAR q := 4; END_FUNCTION_BLOCK\n";

  it.each([
    [
      "FK",
      "FUNCTION FK : INT FK := 9; END_FUNCTION",
      main("i : INT;", "i := FD();"),
    ],
    [
      "Rec",
      "TYPE Rec : STRUCT a : INT; END_STRUCT; END_TYPE",
      main("i : INT;", "i := FR();"),
    ],
    ["BaseB", BLOCK, main("i : INT;", "i := FB3();")],
  ])("warns that the sources' %s stands in", (name, declaration, program) => {
    const result = compile(`${declaration}\n${program}`, {
      libraries: [user],
    });
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toContain(standIn(name));
  });

  it.each([
    ["a base block", "d : Der;", "d();"],
    ["a member block", "d : Holder;", "d();"],
    ["an ARRAY of blocks", "d : Many;", "d();"],
    ["an ARRAY TYPE of blocks", "d : Named;", "d();"],
    ["a STRUCT's block", "d : HeldRec;", ";"],
  ])("refuses a stand-in for %s", (_name, vars, body) => {
    expect(
      messages(`${BLOCK}${main(vars, body)}`, { libraries: [user] }),
    ).toEqual([refusal("BaseB")]);
  });

  it("reports the name that stops the build before one that stands in", () => {
    const source = `${BLOCK}FUNCTION FK : INT FK := 9; END_FUNCTION
${main("i : INT; d : Der;", "i := FD(); d();")}`;
    expect(messages(source, { libraries: [user] })).toEqual([refusal("BaseB")]);
  });

  it("does not ask for a dependency no used declaration needs", () => {
    const source = `FUNCTION FK : INT FK := 9; END_FUNCTION
${main("i : INT;", "i := Free() + FK();")}`;
    expect(messages(source, { libraries: [user] })).toEqual([]);
  });
});

describe("SEL and MUX of references to ARRAYs", () => {
  const TYPES =
    "TYPE AR : ARRAY[0..2] OF INT; AR3 : ARRAY[0..3] OF INT; END_TYPE\n";
  const errors = (vars: string, body: string): string[] =>
    messages(
      `${TYPES}PROGRAM Main VAR g : BOOL; ${vars} END_VAR ${body} END_PROGRAM`,
    );

  it.each([
    [
      "other bounds",
      "a : ARRAY[0..3] OF INT; r : REF_TO ARRAY[0..2] OF INT;",
      "r := SEL(g, r, REF(a));",
      "'SEL' mixes REF_TO ARRAY[0..2] OF INT and REF_TO ARRAY[0..3] OF INT; a selection takes one type",
    ],
    [
      "another element type",
      "a : ARRAY[0..2] OF DINT; r : REF_TO ARRAY[0..2] OF INT;",
      "r := SEL(g, r, REF(a));",
      "'SEL' mixes REF_TO ARRAY[0..2] OF INT and REF_TO ARRAY[0..2] OF DINT; a selection takes one type",
    ],
    [
      "two REF of other bounds",
      "a : ARRAY[0..2] OF INT; b : ARRAY[0..3] OF INT; r : REF_TO ARRAY[0..2] OF INT;",
      "r := SEL(g, REF(a), REF(b));",
      "'SEL' mixes REF_TO ARRAY[0..2] OF INT and REF_TO ARRAY[0..3] OF INT; a selection takes one type",
    ],
    [
      "a pointer",
      "a : ARRAY[0..2] OF INT; r : REF_TO ARRAY[0..2] OF INT; p : POINTER TO ARRAY[0..2] OF INT;",
      "r := MUX(1, REF(a), p);",
      "'MUX' mixes REF_TO ARRAY[0..2] OF INT and POINTER TO ARRAY[0..2] OF INT; a selection takes one type",
    ],
    [
      "aliases of other bounds",
      "r : REF_TO AR; s : REF_TO AR3;",
      "r := SEL(g, r, s);",
      "'SEL' mixes REF_TO AR and REF_TO AR3; a selection takes one type",
    ],
    [
      "a selection for other bounds",
      "a : ARRAY[0..2] OF INT; r : REF_TO ARRAY[0..3] OF INT;",
      "r := SEL(g, REF(a), REF(a));",
      "Cannot assign REF_TO ARRAY[0..2] OF INT to REF_TO ARRAY[0..3] OF INT: a REF_TO can only hold a reference to its declared type",
    ],
  ])("refuses %s", (_name, vars, body, message) => {
    expect(errors(vars, body)).toEqual([message]);
  });
});

describe("a write through a PROPERTY of a constant instance", () => {
  /** The property's GET, the FUNCTIONs it calls beside it. */
  const source = (
    getter: string,
    type = "POINTER TO S",
  ): string => `TYPE S : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL gs : S; gt : S; g : BOOL; END_VAR
FUNCTION Gp : POINTER TO S Gp := ADR(gs); END_FUNCTION
FUNCTION Rf : REF_TO S Rf := REF(gs); END_FUNCTION
FUNCTION Pass : POINTER TO S VAR_INPUT p : POINTER TO S; END_VAR Pass := p; END_FUNCTION
FUNCTION Two : POINTER TO S VAR_INPUT p : POINTER TO S; END_VAR IF g THEN Two := p; ELSE Two := Gp(); END_IF END_FUNCTION
FUNCTION AdrOf : POINTER TO S VAR_IN_OUT s : S; END_VAR AdrOf := ADR(s); END_FUNCTION
FUNCTION Again : POINTER TO S VAR_INPUT p : POINTER TO S; n : INT; END_VAR
IF n > 0 THEN Again := Again(p, n - 1); ELSE Again := p; END_IF END_FUNCTION
FUNCTION SetP : INT VAR_IN_OUT p : POINTER TO S; END_VAR END_FUNCTION
FUNCTION Handed : POINTER TO S VAR i : INT; END_VAR Handed := ADR(gs); i := SetP(Handed); END_FUNCTION
FUNCTION_BLOCK H
VAR own : S; END_VAR
METHOD Outer : POINTER TO S Outer := ADR(gs); END_METHOD
METHOD Inner : POINTER TO S Inner := ADR(own); END_METHOD
PROPERTY PUBLIC PF : ${type} GET ${getter} END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR CONSTANT kh : H; END_VAR VAR o1 : INT; o2 : INT; END_VAR
kh.PF^.v := 5; o1 := gs.v; o2 := gt.v;
END_PROGRAM`;

  it.each([
    ["a FUNCTION's address of a global", "PF := Gp();"],
    ["a pointer passed through", "PF := Pass(ADR(gs));"],
    ["a pointer passed by name", "PF := Pass(p := Pass(Gp()));"],
    ["one of two globals", "PF := Two(ADR(gt));"],
    ["the address of an in-out", "PF := AdrOf(gs);"],
    ["a METHOD of the block", "PF := Outer();"],
    [
      "a local of the GET",
      "VAR t : POINTER TO S; END_VAR t := Gp(); PF := Pass(t);",
    ],
  ])("reaches %s", (_name, getter) => {
    expect(messages(source(getter))).toEqual([]);
  });

  it("reaches a global through a REF_TO", () => {
    expect(messages(source("PF := Rf();", "REF_TO S"))).toEqual([]);
  });

  it.each([
    ["a member passed through", "PF := Pass(ADR(own));"],
    ["a member passed by name", "PF := Pass(p := ADR(own));"],
    ["a member on one path", "PF := Two(ADR(own));"],
    ["the address of an in-out bound to a member", "PF := AdrOf(own);"],
    ["a member through a recursive call", "PF := Again(ADR(own), 3);"],
    ["a METHOD's address of a member", "PF := Inner();"],
    ["a result the FUNCTION hands to another", "PF := Handed();"],
    [
      "a local of the GET that holds a member",
      "VAR t : POINTER TO S; END_VAR t := ADR(own); PF := Pass(t);",
    ],
  ])("is refused for %s", (_name, getter) => {
    expect(messages(source(getter))).toEqual([
      "Cannot assign to CONSTANT variable 'kh'",
    ]);
  });
});

describe("an enumeration value the compiler cannot compute", () => {
  it.each([
    [
      "TYPE E : INT (A := Nope.K + 2, B); END_TYPE",
      "The value of 'A' in enumeration 'E' must be a constant expression: 'Nope.K' is not a constant",
    ],
    [
      "TYPE E : LINT (A := K + 2, B); END_TYPE VAR_GLOBAL CONSTANT K : LINT := 9223372036854775807; END_VAR",
      "The value 9223372036854775809 of 'A' in enumeration 'E' is outside LINT",
    ],
    [
      "TYPE E : LINT (A := K + 1, B); END_TYPE VAR_GLOBAL CONSTANT K : LINT := 9223372036854775806; END_VAR",
      "The value 9223372036854775808 of 'B' in enumeration 'E' is outside LINT",
    ],
  ])("is refused: %s", (declaration, message) => {
    expect(
      messages(`${declaration} PROGRAM Main VAR e : E; END_VAR END_PROGRAM`),
    ).toEqual([message]);
  });
});

describe("variables of an ACTION and of a PROPERTY accessor", () => {
  const MAIN = "PROGRAM Main VAR h : H; END_VAR h.Act(); END_PROGRAM";
  const refusal = (block: string): string =>
    `An ACTION declares no variables: declare them in the PROGRAM or FUNCTION_BLOCK it belongs to, not in a ${block} block of its own`;

  it.each(["VAR", "VAR_TEMP", "VAR_EXTERNAL"])(
    "refuses %s in an ACTION with one message",
    (block) => {
      const act = `${block} gx : INT; END_VAR n := 1; END_ACTION`;
      const global = "VAR_GLOBAL gx : INT; END_VAR\n";
      const head = "FUNCTION_BLOCK H VAR n : INT; END_VAR n := 0;";
      expect(
        messages(
          `${global}${head} ACTION Act : ${act} END_FUNCTION_BLOCK\n${MAIN}`,
        ),
      ).toEqual([refusal(block)]);
      expect(
        messages(
          `${global}${head} END_FUNCTION_BLOCK\nACTION H.Act : ${act}\n${MAIN}`,
        ),
      ).toEqual([refusal(block)]);
    },
  );

  it("takes the VAR_EXTERNAL of the block in both", () => {
    expect(
      messages(`VAR_GLOBAL gx : INT; END_VAR
FUNCTION_BLOCK H VAR_EXTERNAL gx : INT; END_VAR
PROPERTY PUBLIC P : INT GET P := gx; END_GET SET gx := P; END_SET END_PROPERTY
ACTION Act : gx := gx + 1; END_ACTION
END_FUNCTION_BLOCK
${MAIN}`),
    ).toEqual([]);
  });
});

describe.skipIf(!hasGpp)("the built programs", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-selected-"));
    pchPath = createPCH(tempDir);
  }, 60000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Builds `source` with `mainCode`'s statements as main() and returns its output lines. */
  function run(
    source: string,
    mainCode: string,
    testName: string,
    options: Partial<CompileOptions> = {},
  ): string[] {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() { ${mainCode} }`,
      testName,
      ...(options.threaded === true
        ? { extraFlags: ["-DSTRUCPP_THREADED", "-pthread"] }
        : {}),
    }).split(/\r?\n/);
  }
  const printed = (count: number): string =>
    `Program_MAIN p; p.run(); ${Array.from({ length: count }, (_, i) => `std::cout << static_cast<long long>(p.O${i + 1}.get()) << "\\n";`).join(" ")}`;

  it("select a reference to an ARRAY", () => {
    const source = `TYPE AR : ARRAY[0..2] OF INT; S : STRUCT r : REF_TO ARRAY[0..2] OF INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK Counter VAR_OUTPUT x : INT; END_VAR x := x + 1; END_FUNCTION_BLOCK
FUNCTION Sum : INT VAR_INPUT r : REF_TO ARRAY[0..2] OF INT; END_VAR Sum := r^[0] + r^[1] + r^[2]; END_FUNCTION
FUNCTION Pick : INT VAR_INPUT g : BOOL; END_VAR
VAR a : ARRAY[0..2] OF INT := [1, 2, 3]; b : AR := [4, 5, 6]; r : REF_TO ARRAY[0..2] OF INT; END_VAR
r := REF(a); r := SEL(g, r, REF(b)); Pick := r^[2]; END_FUNCTION
PROGRAM Main VAR
a : ARRAY[0..2] OF INT := [1, 2, 3]; b : AR := [4, 5, 6]; ra : REF_TO ARRAY[0..2] OF INT; rn : REF_TO AR; g : BOOL := TRUE; s1 : S;
m1 : ARRAY[0..1, 1..2] OF INT := [1, 2, 3, 4]; m2 : ARRAY[0..1, 1..2] OF INT := [5, 6, 7, 8]; rm : REF_TO ARRAY[0..1, 1..2] OF INT;
f1 : ARRAY[0..1] OF Counter; f2 : ARRAY[0..1] OF Counter; rf : REF_TO ARRAY[0..1] OF Counter;
t1 : ARRAY[0..1] OF STRING[10] := ['a', 'bcd']; t2 : ARRAY[0..1] OF STRING[10] := ['a', 'bcde']; rt : REF_TO ARRAY[0..1] OF STRING[10];
aa : ARRAY[0..1] OF ARRAY[0..2] OF INT := [[1, 2, 3], [7, 8, 9]];
i2 : INT := 77; p1 : ARRAY[0..1] OF POINTER TO INT; p2 : ARRAY[0..1] OF POINTER TO INT; rp : REF_TO ARRAY[0..1] OF POINTER TO INT;
o1 : INT; o2 : INT; o3 : INT; o4 : INT; o5 : INT; o6 : INT; o7 : INT; o8 : INT; o9 : INT; o10 : INT; o11 : INT; o12 : INT; o13 : BOOL; o14 : INT;
END_VAR
ra := REF(a); ra := SEL(g, ra, REF(b)); o1 := ra^[1];
ra := MUX(1, REF(a), REF(b), ra); o2 := ra^[2];
rn := SEL(NOT g, REF(a), ra); o3 := rn^[0];
s1.r := REF(a); ra := SEL(g, ra, s1.r); o4 := ra^[2];
rm := REF(m1); rm := SEL(g, rm, REF(m2)); o5 := rm^[1, 2];
rf := REF(f1); rf := SEL(g, rf, REF(f2)); rf^[1](); rf^[1](); o6 := f2[1].x;
rt := REF(t1); rt := SEL(g, rt, REF(t2)); o7 := LEN(rt^[1]);
ra := SEL(g, ra, REF(aa[1])); o8 := ra^[1];
p2[1] := ADR(i2); rp := REF(p1); rp := SEL(g, rp, REF(p2)); o9 := rp^[1]^;
o10 := Sum(SEL(g, ra, REF(b))); o11 := Pick(TRUE) * 10 + Pick(FALSE);
s1.r := SEL(g, NULL, SEL(g, ra, REF(a))); o12 := s1.r^[2];
o13 := SEL(g, ra, NULL) = NULL;
ra := SEL(g, REF(a), ADR(b)); o14 := ra^[0];
END_PROGRAM`;
    expect(run(source, printed(14), "arrays").map(Number)).toEqual([
      5, 6, 1, 3, 8, 2, 4, 8, 77, 15, 63, 3, 1, 4,
    ]);
  }, 60000);

  it("select a reference from a nested selection", () => {
    const source = `PROGRAM Main VAR a : INT := 4; b : INT := 5; r : REF_TO INT; g : BOOL := TRUE; o1 : INT; o2 : INT; o3 : INT; END_VAR
r := SEL(g, NULL, SEL(g, r, REF(a))); o1 := r^;
r := MUX(1, r, SEL(g, r, REF(b)), REF(a)); o2 := r^;
r := SEL(g, REF(b), SEL(g, REF(b), ADR(a))); o3 := r^;
END_PROGRAM`;
    expect(run(source, printed(3), "nested")).toEqual(["4", "5", "4"]);
  }, 60000);

  it("write through a PROPERTY what a FUNCTION's pointer reaches", () => {
    const source = `TYPE S : STRUCT v : INT; END_STRUCT; END_TYPE
VAR_GLOBAL gs : S; gt : S; END_VAR
FUNCTION Gp : POINTER TO S Gp := ADR(gs); END_FUNCTION
FUNCTION Pass : POINTER TO S VAR_INPUT p : POINTER TO S; END_VAR Pass := p; END_FUNCTION
FUNCTION_BLOCK H
PROPERTY PUBLIC PF : POINTER TO S GET PF := Gp(); END_GET END_PROPERTY
PROPERTY PUBLIC PG : POINTER TO S GET PG := Pass(ADR(gt)); END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main VAR CONSTANT kh : H; END_VAR VAR o1 : INT; o2 : INT; END_VAR
kh.PF^.v := 5; kh.PG^.v := 6; o1 := gs.v; o2 := gt.v;
END_PROGRAM`;
    expect(run(source, printed(2), "property")).toEqual(["5", "6"]);
  }, 60000);

  it("hold enumeration values past 2^53 exactly", () => {
    const source = `VAR_GLOBAL CONSTANT K : LINT := 9007199254740991; U : ULINT := 18446744073709551612; W : LWORD := 16#FFFFFFFFFFFFFFF0; N : LINT := -9223372036854775806; END_VAR
TYPE
E : LINT (A := K + 2, B, C := A + 5, D := K, F);
G : LINT (GA := E.B + 1, GB);
EU : ULINT (UA := U + 2, UB);
EW : LWORD (WA := W + 2);
EN : LINT (NA := N - 2, NB);
ED : LINT (DA := K + 2, DB) := DB;
END_TYPE
PROGRAM Main VAR e1 : E; ed1 : ED;
o1 : LINT; o2 : LINT; o3 : LINT; o4 : LINT; o5 : LINT; o6 : LINT; o7 : LINT; o8 : LINT; o9 : LINT; o10 : LINT; o11 : LINT; END_VAR
o1 := E#A; o2 := E#B; o3 := E#C; o4 := E#F; o5 := G#GB; o6 := ULINT_TO_LINT(EU#UB); o7 := LWORD_TO_LINT(EW#WA); o8 := EN#NA; o9 := EN#NB; o10 := ed1;
e1 := E.B; CASE e1 OF E.A: o11 := 1; E.B: o11 := 2; E.C: o11 := 3; END_CASE
END_PROGRAM`;
    expect(run(source, printed(11), "enumerations")).toEqual([
      "9007199254740993",
      "9007199254740994",
      "9007199254740998",
      "9007199254740992",
      "9007199254740996",
      "-1",
      "-14",
      "-9223372036854775808",
      "-9223372036854775807",
      "9007199254740994",
      "2",
    ]);
  }, 60000);

  it("take the address of what a REFERENCE TO of a CONFIGURATION global is bound to", () => {
    /** Each stores 9 through the address; the variable it reaches ends as 9. */
    const bodies: ReadonlyArray<readonly [string, string]> = [
      ["gs.r REF= x; p := ADR(gs.r); p^ := 9;", "x"],
      ["gin.r2 REF= x; p := ADR(gin.r2); p^ := 9;", "x"],
      ["gs.ri.r2 REF= x; p := ADR(gs.ri.r2); p^ := 9;", "x"],
      ["gs.rs REF= t; pn := ADR(gs.rs); pn^.v := 9;", "t.v"],
      ["gs.rs REF= t; p := ADR(gs.rs.v); p^ := 9;", "t.v"],
      ["gs.rs REF= t; gs.rs.r2 REF= x; p := ADR(gs.rs.r2); p^ := 9;", "x"],
      ["gs.ra REF= a; pa := ADR(gs.ra); pa^[1] := 9;", "a[1]"],
      ["gs.al REF= x; p := ADR(gs.al); p^ := 9;", "x"],
      ["gs.ar[k] REF= x; p := ADR(gs.ar[k]); p^ := 9;", "x"],
      ["ga[k].r REF= x; p := ADR(ga[k].r); p^ := 9;", "x"],
      ["gs.rf REF= f; pf := ADR(gs.rf); pf^(a := 9);", "f.a"],
      ["p := ADR(x); gs.rp REF= p; pp := ADR(gs.rp); pp^^ := 9;", "x"],
      ["gs.r REF= x; n := SetP(ADR(gs.r));", "x"],
      ["gs.r REF= x; n := Ext();", "x"],
      ["gs.r REF= x; n := fe.M();", "x"],
      ["gs.r REF= gg; p := ADR(gs.r); p^ := 9;", "gg"],
      ["gs.r REF= x; IF ADR(gs.r) = ADR(x) THEN x := 9; END_IF", "x"],
      ["gu.r REF= x; IF ADR(gn.r) = 0 THEN x := 9; END_IF", "x"],
    ];
    const externals =
      "VAR_EXTERNAL gs : S; gin : Inner; ga : ARRAY[0..1] OF S; gg : INT; gu : S; gn : S; END_VAR";
    const programs = bodies.map(
      ([body, reached], i) => `PROGRAM T${i} ${externals}
VAR x : INT; t : Inner; a : ARRAY[0..1] OF INT; f : Count; fe : Fe; k : INT := 1; n : INT; o1 : INT;
p : POINTER TO INT; pn : POINTER TO Inner; pa : POINTER TO ARRAY[0..1] OF INT; pf : POINTER TO Count; pp : POINTER TO POINTER TO INT; END_VAR
${body} o1 := ${reached}; END_PROGRAM`,
    );
    const source = `FUNCTION_BLOCK Count VAR_INPUT a : INT; END_VAR END_FUNCTION_BLOCK
TYPE Inner : STRUCT r2 : REFERENCE TO INT; v : INT; END_STRUCT; RI : REFERENCE TO INT;
S : STRUCT r : REFERENCE TO INT; ri : Inner; rs : REFERENCE TO Inner; ra : REFERENCE TO ARRAY[0..1] OF INT; al : RI;
ar : ARRAY[0..1] OF REFERENCE TO INT; rf : REFERENCE TO Count; rp : REFERENCE TO POINTER TO INT; END_STRUCT; END_TYPE
FUNCTION SetP : INT VAR_INPUT q : POINTER TO INT; END_VAR q^ := 9; END_FUNCTION
FUNCTION Ext : INT VAR_EXTERNAL gs : S; END_VAR VAR q : POINTER TO INT; END_VAR q := ADR(gs.r); q^ := 9; END_FUNCTION
FUNCTION_BLOCK Fe VAR_EXTERNAL gs : S; END_VAR VAR q : POINTER TO INT; END_VAR
METHOD PUBLIC M : INT q := ADR(gs.r); q^ := 9; END_METHOD END_FUNCTION_BLOCK
${programs.join("\n")}
CONFIGURATION C VAR_GLOBAL gs : S; gin : Inner; ga : ARRAY[0..1] OF S; gg : INT; gu : S; gn : S; END_VAR
RESOURCE R ON PLC TASK Tk(INTERVAL := T#10ms, PRIORITY := 1); ${bodies.map((_, i) => `PROGRAM P${i} WITH Tk : T${i};`).join(" ")} END_RESOURCE END_CONFIGURATION`;
    const main = `Configuration_C c; auto* task = c.get_resources()[0].tasks;
${bodies.map((_, i) => `{ auto* p = static_cast<Program_T${i}*>(task->programs[${i}]); p->run(); std::cout << p->O1.get() << "\\n"; }`).join("\n")}`;
    const nines = bodies.map(([body]) => [body, "9"]);
    for (const threaded of [false, true]) {
      const output = run(source, main, `addresses${threaded}`, { threaded });
      expect(bodies.map(([body], i) => [body, output[i]])).toEqual(nines);
    }
  }, 120000);
});
