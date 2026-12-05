// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 7, built with g++ and run: SEL and MUX of `ADR(x)` beside a pointer
 * of x's type select the right address, and a query whose source interface
 * does not EXTEND __SYSTEM.IQueryInterface (a warning by default) queries as
 * one that does.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S20 item 7 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-sev-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(
    source: string,
    name: string,
    options: Parameters<typeof compile>[1] = {},
  ): { out: string; warnings: string[] } {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT << std::endl;
    return 0;
}
`,
    });
    return { out, warnings: result.warnings.map((w) => w.message) };
  }

  it("selects ADR beside a pointer of its type with SEL and MUX", () => {
    const { out } = run(
      `TYPE TD : DWORD; END_TYPE
PROGRAM MAIN
VAR x : DWORD := 1; y : DWORD := 20; z : DWORD := 300; td : TD := 4000;
  p, o : POINTER TO DWORD; k : INT; out : DWORD; END_VAR
p := ADR(y);
o := SEL(TRUE, p, ADR(x)); out := o^;
o := SEL(FALSE, p, ADR(x)); out := out + o^;
o := MUX(0, ADR(z), p); out := out + o^;
k := 1;
o := MUX(k, ADR(z), p, ADR(x)); out := out + o^;
k := 2;
o := MUX(k, ADR(z), p, ADR(x)); out := out + o^;
o := SEL(G := FALSE, IN0 := (ADR(td)), IN1 := p); out := out + o^;
END_PROGRAM`,
      "s20_sel_adr",
    );
    // 1 + 20 + 300 + 20 + 1 + 4000
    expect(out).toBe("4342");
  });

  it("selects ADR of a STRING, a STRUCT and a dereference beside a pointer", () => {
    const { out, warnings } = run(
      `TYPE ST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
PROGRAM MAIN
VAR s1 : STRING := 'ab'; s2 : STRING := 'wxyz'; ps : POINTER TO STRING;
  t1, t2 : ST; pt : POINTER TO ST;
  x : DINT := 7; y : DINT := 9; px, pd : POINTER TO DINT;
  out : DINT; END_VAR
t1.b := 30; t2.b := 50;
ps := ADR(s2); pt := ADR(t2); px := ADR(x); pd := ADR(y);
out := LEN(SEL(TRUE, ps, ADR(s1))^) + LEN(SEL(FALSE, ps, ADR(s1))^) * 10;
pt := SEL(TRUE, pt, ADR(t1)); out := out + pt^.b * 100;
pd := MUX(0, ADR(px^), pd); out := out + pd^ * 10000;
pd := ADR(y);
pd := SEL(TRUE, pd, ADR(pt^.a)); out := out + pd^;
END_PROGRAM`,
      "s20_sel_adr_shapes",
      { features: ["+call_result_access"] },
    );
    expect(warnings).toEqual([]);
    // 2 + 4 * 10 + 30 * 100 + 7 * 10000 + t1.a (0)
    expect(out).toBe("73042");
  });

  it("selects a REF_TO beside ADR into a REF_TO (a warning by default)", () => {
    const { out, warnings } = run(
      `FUNCTION FR : DWORD
VAR_INPUT r : REF_TO DWORD; END_VAR
FR := r^;
END_FUNCTION
PROGRAM MAIN
VAR x : DWORD := 1; y : DWORD := 20; r, ro : REF_TO DWORD; out : DWORD; END_VAR
r := REF(y);
ro := SEL(TRUE, r, ADR(x)); out := ro^;
ro := SEL(FALSE, r, ADR(x)); out := out + ro^;
ro := MUX(0, ADR(x), r); out := out + ro^ * 100;
out := out + FR(MUX(1, ADR(x), r)) * 1000;
END_PROGRAM`,
      "s20_sel_ref_to_adr",
      { features: ["+ref_assign"] },
    );
    expect(warnings).toHaveLength(4);
    // 1 + 20 + 1 * 100 + 20 * 1000
    expect(out).toBe("20121");
  });

  it("queries through a source interface that does not extend the marker", () => {
    const { out, warnings } = run(
      `INTERFACE IB EXTENDS __SYSTEM.IQueryInterface
METHOD GetB : INT
END_METHOD
END_INTERFACE
INTERFACE IC EXTENDS __SYSTEM.IQueryInterface
METHOD GetC : INT
END_METHOD
END_INTERFACE
INTERFACE IPlain
METHOD GetP : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IPlain, IB
METHOD GetP : INT
GetP := 1;
END_METHOD
METHOD GetB : INT
GetB := 22;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; plain : IPlain; b : IB; c : IC; p : REF_TO FB; ok1, ok2, ok3 : BOOL; out : INT; END_VAR
plain := f;
ok1 := __QUERYINTERFACE(plain, b);
ok2 := __QUERYINTERFACE(plain, c);
ok3 := __QUERYPOINTER(plain, p);
out := 0;
IF ok1 THEN out := out + b.GetB(); END_IF;
IF NOT ok2 AND c = 0 THEN out := out + 100; END_IF;
IF ok3 THEN out := out + p^.GetP() * 1000; END_IF;
END_PROGRAM`,
      "s20_query_plain_source",
      {
        features: [
          "+reference_to",
          "+query_interface",
          "+query_pointer",
          "+interface_zero",
        ],
      },
    );
    expect(warnings).toEqual([
      "The source interface 'IPlain' of __QUERYINTERFACE must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query",
      "The source interface 'IPlain' of __QUERYINTERFACE must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query",
      "The source interface 'IPlain' of __QUERYPOINTER must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query",
    ]);
    expect(out).toBe("1122");
  });
  it("queries an FB that implements only interfaces without the marker", () => {
    const { out, warnings } = run(
      `INTERFACE IPlain
METHOD GetP : INT
END_METHOD
END_INTERFACE
INTERFACE IPlain2
METHOD GetQ : INT
END_METHOD
END_INTERFACE
INTERFACE IOther
METHOD GetO : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB2 IMPLEMENTS IPlain, IPlain2
METHOD GetP : INT
GetP := 1;
END_METHOD
METHOD GetQ : INT
GetQ := 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f2 : FB2; plain : IPlain; p2 : IPlain2; o : IOther; q2 : POINTER TO FB2; r2 : REF_TO FB2;
  ok1, ok2, ok3, ok4 : BOOL; out : INT; END_VAR
plain := f2;
ok1 := __QUERYINTERFACE(plain, p2);
ok2 := __QUERYPOINTER(plain, q2);
ok3 := __QUERYPOINTER(plain, r2);
ok4 := __QUERYINTERFACE(plain, o);
out := 0;
IF ok1 THEN out := out + p2.GetQ(); END_IF;
IF ok2 AND q2 = ADR(f2) THEN out := out + 10 * q2^.GetP(); END_IF;
IF ok3 AND r2 <> 0 THEN out := out + 100 * r2^.GetQ(); END_IF;
IF NOT ok4 AND o = 0 THEN out := out + 1000; END_IF;
END_PROGRAM`,
      "s20_query_unmarked_only",
      {
        features: [
          "+reference_to",
          "+query_interface",
          "+query_pointer",
          "+interface_zero",
        ],
      },
    );
    // Four queries from an unmarked source, two to an unmarked destination
    expect(warnings).toHaveLength(6);
    expect(out).toBe("1212");
  });
  it("selects ADR beside member, element and dereferenced pointers, and of members, enums and aliases", () => {
    const { out, warnings } = run(
      `TYPE E : (EA, EB, EC); END_TYPE
TYPE ST : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE
TYPE SA : ST; END_TYPE
TYPE SM : STRUCT m : STRING := 'mem'; arr : ARRAY[0..2] OF DINT; p : POINTER TO DINT; END_STRUCT END_TYPE
PROGRAM MAIN
VAR x : DINT := 1; y : DINT := 2; s : SM; ap : ARRAY[0..1] OF POINTER TO DINT;
  p1 : POINTER TO DINT; pp : POINTER TO POINTER TO DINT; q : POINTER TO DINT;
  s2 : STRING := 'ab'; ps : POINTER TO STRING; s254 : STRING(254) := 'abcdef';
  a2 : ARRAY[0..2] OF DINT; pa : POINTER TO ARRAY[0..2] OF DINT;
  e : E := EC; e2 : E := EA; pe : POINTER TO E; ta : SA; t : ST; pt : POINTER TO ST;
  out : DINT; END_VAR
s.p := ADR(y); ap[0] := ADR(y); p1 := ADR(y); pp := ADR(p1);
q := SEL(TRUE, s.p, ADR(x)); out := q^;
q := SEL(FALSE, ap[0], ADR(x)); out := out + q^ * 10;
q := MUX(1, pp^, ADR(x)); out := out + q^ * 100;
ps := ADR(s2); ps := SEL(TRUE, ps, ADR(s.m)); out := out + LEN(ps^) * 1000;
ps := SEL(TRUE, ps, ADR(s254)); out := out + LEN(ps^) * 10000;
s.arr[1] := 4; pa := ADR(a2); pa := SEL(TRUE, pa, ADR(s.arr)); out := out + pa^[1] * 100000;
pe := ADR(e2); pe := SEL(TRUE, pe, ADR(e)); out := out + TO_DINT(pe^) * 1000000;
ta.b := 5; pt := ADR(t); pt := SEL(TRUE, pt, ADR(ta)); out := out + pt^.b * 10000000;
END_PROGRAM`,
      "s20_sel_adr_access_paths",
    );
    expect(warnings).toEqual([]);
    // 1 + 2*10 + 1*100 + 3*1000 + 6*10000 + 4*100000 + 2*1000000 + 5*10000000
    expect(out).toBe("52463121");
  });
});
