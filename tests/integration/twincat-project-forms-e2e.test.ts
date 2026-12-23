// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Forms TwinCAT projects use: declarations in accessors, init arguments without names, queries of instances, properties named as a type, redeclared actions.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const LIBRARY = `FUNCTION_BLOCK FA
VAR i : INT; END_VAR
PROPERTY PX : INT
GET
VAR_INST g : INT := 100; END_VAR
g := g + 1; PX := i + g;
END_GET
SET
VAR_INST v : INT := 5; o : INT := v; END_VAR
v := v + PX; i := v + o;
END_SET
END_PROPERTY
PROPERTY PY : INT
GET
VAR_INPUT a : INT := 3; END_VAR
VAR_OUTPUT b : INT; END_VAR
VAR_TEMP t : INT; END_VAR
b := b + a; t := b; PY := t; a := 9;
END_GET
SET
VAR_INST CONSTANT kc : INT := 4; END_VAR
VAR_INST v : INT := kc; END_VAR
v := v + PY; i := v;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FI
VAR n : INT; END_VAR
METHOD INTERNAL MI : INT
n := n + 1; MI := n;
END_METHOD
PROPERTY INTERNAL PI : INT
GET
PI := n;
END_GET
SET
n := PI;
END_SET
END_PROPERTY
METHOD All : INT
All := MI() + PI;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FJ EXTENDS FI
METHOD INTERNAL MI : INT
MI := SUPER^.MI() + 100;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FUI : INT
VAR x : FI; END_VAR
x.PI := 5; FUI := x.MI() + x.PI;
END_FUNCTION
`;

const LIBRARY_2 = `FUNCTION_BLOCK FB
VAR q : INT; w : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; a : INT; b : INT; END_VAR
q := a; w := b;
END_METHOD
METHOD V : INT
V := q * 10 + w;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB
VAR z : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; c : INT; END_VAR
z := c;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FO
VAR me : INT := 3; o : FP(THIS^); arr : ARRAY[0..1] OF FB(4, b := 5); END_VAR
METHOD V : INT
V := o.V() + arr[1].V();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
VAR p : REFERENCE TO FO; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; own : REFERENCE TO FO; END_VAR
p REF= own;
END_METHOD
METHOD V : INT
V := p.me;
END_METHOD
END_FUNCTION_BLOCK
`;

const LIBRARY_3 = `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface END_INTERFACE
INTERFACE IB EXTENDS __SYSTEM.IQueryInterface
METHOD V : INT
END_METHOD
END_INTERFACE
TYPE SN : STRUCT k : INT := 4; b : BOOL; END_STRUCT END_TYPE
FUNCTION_BLOCK FA IMPLEMENTS IA, IB
VAR n : INT := 6; s : SN; other : IA; END_VAR
METHOD V : INT
V := n;
END_METHOD
METHOD Bind
VAR_INPUT o : IA; END_VAR
other := o;
END_METHOD
PROPERTY PO : IA
GET
PO := other;
END_GET
END_PROPERTY
PROPERTY PR : REFERENCE TO SN
GET
IF n > 5 THEN PR REF= s; END_IF
END_GET
END_PROPERTY
METHOD MO : IA
MO := other;
END_METHOD
METHOD MR : REFERENCE TO SN
IF n > 5 THEN MR REF= s; END_IF
END_METHOD
METHOD Own : INT
VAR ib : IB; p : POINTER TO FA; END_VAR
IF __QUERYINTERFACE(PO, ib) THEN Own := Own + ib.V(); END_IF
IF __QUERYINTERFACE(THIS^.MO(), ib) THEN Own := Own + 10 * ib.V(); END_IF
IF __QUERYINTERFACE(MO(), ib) THEN Own := Own + 100 * ib.V(); END_IF
IF __QUERYPOINTER(THIS^, p) THEN Own := Own + p^.n * 1000; END_IF
IF __ISVALIDREF(PR) THEN Own := Own + 10000; END_IF
END_METHOD
METHOD Set
VAR_INPUT v : INT; END_VAR
n := v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FM : IA
VAR_IN_OUT x : FA; END_VAR
FM := x;
END_FUNCTION
FUNCTION_BLOCK FZ END_FUNCTION_BLOCK
`;

const LIBRARY_4 = `INTERFACE IV
METHOD V : INT
END_METHOD
METHOD W : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS IV
VAR n : INT := 6; END_VAR
METHOD V : INT
V := n;
END_METHOD
METHOD W : INT
VAR V : INT := 3; END_VAR
W := v;
END_METHOD
METHOD Set
VAR_INPUT v : INT; END_VAR
n := v;
END_METHOD
METHOD Out
VAR_OUTPUT V : INT; END_VAR
VAR_IN_OUT W : INT; END_VAR
v := n; w := w + 1;
END_METHOD
END_FUNCTION_BLOCK
`;

const LIBRARY_5 = `TYPE PB : POINTER TO BYTE; END_TYPE
FUNCTION FQ : INT
VAR_INPUT p : POINTER TO BYTE; n : UDINT; END_VAR
IF p <> 0 THEN FQ := p^; ELSE FQ := -1; END_IF
END_FUNCTION
FUNCTION_BLOCK FBQ
VAR_INPUT p : PB; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_INPUT p : POINTER TO INT; END_VAR
M := p^;
END_METHOD
IF p <> 0 THEN o := p^; END_IF
END_FUNCTION_BLOCK
FUNCTION FW : INT
VAR_INPUT v : PVOID; n : UDINT; END_VAR
VAR q : FBQ; END_VAR
IF v = 0 OR n = 0 THEN RETURN; END_IF
q(p := v); FW := FQ(p := v, n) + q.o * 10;
END_FUNCTION
`;

const LIBRARY_6 = `TYPE SI : STRUCT Active : BOOL; k : INT; END_STRUCT END_TYPE
INTERFACE IT
METHOD Go : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK StopT IMPLEMENTS IT
VAR_OUTPUT n : INT; END_VAR
VAR PUBLIC pv : INT := 4; END_VAR
METHOD Go : INT
n := n + 1; Go := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR st : StopT; it2 : IT; cfg_ : SI; END_VAR
PROPERTY StopT : REFERENCE TO StopT
GET
StopT REF= st;
END_GET
END_PROPERTY
PROPERTY SI : SI
GET
SI := cfg_;
END_GET
SET
cfg_ := SI;
END_SET
END_PROPERTY
METHOD GetSI : SI
GetSI.Active := (cfg_.k = 3); GetSI.k := 7; cfg_ := GetSI;
END_METHOD
METHOD M : INT
IF __ISVALIDREF(StopT) THEN StopT.Go(); END_IF
M := StopT.Go() + StopT.n * 10 + StopT.pv * 100;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR st : StopT; END_VAR
PROPERTY StopT : IT
GET
StopT := st;
END_GET
END_PROPERTY
METHOD M : INT
IF StopT <> 0 THEN StopT.Go(); END_IF
M := StopT.Go();
END_METHOD
END_FUNCTION_BLOCK
`;

const LIBRARY_7 = `FUNCTION_BLOCK FA
VAR_OUTPUT n : INT; m : INT; END_VAR
METHOD ME
n := n + 100;
END_METHOD
AC(); ME(); THIS^.AC();
ACTION AC: n := n + 1; END_ACTION
ACTION AD: n := n + 2; END_ACTION
END_FUNCTION_BLOCK
`;

interface Case {
  name: string;
  library: string;
  program: string;
  values: number;
  expected: string;
}

const CASES: readonly Case[] = [
  {
    name: "variables of every kind declared in a property accessor",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; a : FA; b : FA; END_VAR
a.PX := 1; r[0] := a.PX; a.PX := 1; r[1] := a.PX; b.PX := 1; r[2] := b.PX; r[3] := a.PY; r[4] := a.PY; a.PY := 2; a.PY := 2; r[5] := a.PX;
END_PROGRAM
`,
    values: 6,
    expected: "112 114 112 3 3 111",
  },
  {
    name: "init arguments without names",
    library: LIBRARY_2,
    program: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; x : FB(1, 2); y : FB(1, b := 7); g : FO; END_VAR
r[0] := x.V(); r[1] := y.V(); r[2] := g.V();
END_PROGRAM
`,
    values: 3,
    expected: "12 17 48",
  },
  {
    name: "queries of instances, properties and call results",
    library: LIBRARY_3,
    program: `PROGRAM Main
VAR r : ARRAY[0..9] OF DINT; a : FA; b : FA; ib : IB; ia : IA; p : POINTER TO FA; pa : POINTER TO FA; q : REFERENCE TO IA; ry : REFERENCE TO FA; z : FZ; END_VAR
b.Bind(b); a.Bind(b); r[0] := a.Own();
IF __QUERYINTERFACE(a.PO, ib) THEN r[1] := ib.V(); END_IF
IF __QUERYINTERFACE(a.MO(), ib) THEN r[2] := ib.V(); END_IF
IF __QUERYINTERFACE(a, ib) THEN r[3] := ib.V(); END_IF
pa := ADR(a); IF __QUERYPOINTER(pa^, p) THEN r[4] := p^.V(); END_IF
ia := a; q REF= ia; IF __QUERYPOINTER(q, p) THEN r[5] := p^.V(); END_IF
ry REF= a; IF __QUERYINTERFACE(ry, ib) THEN r[6] := ib.V(); END_IF
IF __QUERYINTERFACE(FM(a), ib) THEN r[7] := ib.V(); END_IF
IF __ISVALIDREF(a.PR) AND __ISVALIDREF(a.MR()) THEN r[8] := 1; END_IF
a.Set(1); IF NOT __ISVALIDREF(a.PR) AND NOT __ISVALIDREF(a.MR()) THEN r[9] := 1; END_IF
END_PROGRAM
`,
    values: 10,
    expected: "16666 6 6 6 6 6 6 6 1 1",
  },
  {
    name: "a METHOD input with the name of an INTERFACE method",
    library: LIBRARY_4,
    program: `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; a : FA; i : INT; j : INT; END_VAR
r[0] := a.V(); r[1] := a.W(); a.Set(v := 9); r[2] := a.V(); a.Set(8); r[3] := a.V(); a.Out(V => i, W := j); r[4] := i; r[5] := j;
END_PROGRAM
`,
    values: 6,
    expected: "6 3 9 8 8 1",
  },
  {
    name: "a PVOID passed to a pointer input",
    library: LIBRARY_5,
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; v : PVOID; x : __XWORD; b : ARRAY[0..1] OF BYTE := [7, 9]; w : INT := 300; q : FBQ; u : ULINT; END_VAR
v := ADR(b); x := v; r[0] := FQ(v, 1); r[1] := FQ(p := x, n := 1); r[2] := FQ(p := v + 1, n := 1); q(p := v); r[3] := q.o; v := ADR(w); r[4] := q.M(v); r[5] := FW(ADR(b), 2); v := 0; r[6] := FQ(v, 1); r[7] := FQ(p := MAX(x, v), n := 1);
END_PROGRAM
`,
    values: 8,
    expected: "7 7 9 7 300 77 -1 7",
  },
  {
    name: "a PROPERTY with the name of a block type, and members of a METHOD result",
    library: LIBRARY_6,
    program: `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; a : FA; b : FB; s : SI; END_VAR
r[0] := a.M(); r[1] := b.M(); s.k := 3; a.SI := s; s := a.GetSI(); IF s.Active THEN r[2] := s.k; END_IF s := a.SI; r[3] := s.k; r[4] := a.StopT.Go(); r[5] := b.StopT.Go();
END_PROGRAM
`,
    values: 6,
    expected: "422 2 7 7 3 3",
  },
  {
    name: "an ACTION redeclared in a derived block",
    library:
      LIBRARY_7 +
      `FUNCTION_BLOCK FD EXTENDS FA
METHOD AD
m := m + 5;
END_METHOD
SUPER^();
ACTION AC: SUPER^.AC(); m := m + 1; END_ACTION
ACTION ME: SUPER^.ME(); m := m + 10; END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FE EXTENDS FD
ACTION AC: SUPER^.AC(); m := m + 1000; END_ACTION
END_FUNCTION_BLOCK
`,
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; a : FA; d : FD; e : FE; p : POINTER TO FA; END_VAR
a(); r[0] := a.n; d(); r[1] := d.n; r[2] := d.m; e(); r[3] := e.m; p := ADR(d); p^.AD(); r[4] := d.m; d.AC(); r[5] := d.m; d.AD(); r[6] := d.m; p^.AC(); r[7] := d.n;
END_PROGRAM
`,
    values: 8,
    expected: "102 102 12 0 17 18 23 104",
  },
];

describe.skipIf(!hasGpp)("Forms of TwinCAT projects (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-table-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(
    CASES.flatMap((c, i) => [
      { ...c, id: `c${i}s`, where: "the sources" },
      { ...c, id: `c${i}l`, where: "a library" },
    ]),
  )(
    "$name, from $where",
    ({ library, program, values, expected, id, where }) => {
      const libraries: StlibArchive[] = [];
      if (where === "a library") {
        const built = compileStlib([{ fileName: "LA.st", source: library }], {
          name: "LA",
          version: "1.0.0",
          namespace: "la",
          features: FEATURES,
        });
        expect(built.errors).toEqual([]);
        libraries.push(
          loadStlibArchive(
            JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
          ),
        );
      }
      const r = compile(libraries.length > 0 ? program : library + program, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        libraries,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: id,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${values}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe(expected);
    },
    180_000,
  );
});
