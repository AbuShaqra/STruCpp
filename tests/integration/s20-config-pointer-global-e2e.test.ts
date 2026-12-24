// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: CONFIGURATION globals of type POINTER TO and REF_TO, stored into
 * through VAR_EXTERNAL from an address, another pointer, a FUNCTION, an FB's
 * output, an in-out and 0, and indexed (`gp[1]`, `gs[1]` of a STRING). Built
 * with g++, with and without STRUCPP_THREADED.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const GLOBALS = `gp : POINTER TO INT; g2 : POINTER TO INT; gr : REF_TO INT; gq : POINTER TO POINTER TO INT;
  gb : POINTER TO BYTE; gi : I1; g : INT`;

const SOURCE = `INTERFACE I1
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I1
METHOD M : INT
M := 11;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK F
VAR_OUTPUT o : POINTER TO INT; r : REF_TO INT; END_VAR
VAR z : INT := 8; END_VAR
o := ADR(z);
r := REF(z);
END_FUNCTION_BLOCK
FUNCTION Pass : POINTER TO INT
VAR_INPUT i : POINTER TO INT; END_VAR
Pass := i;
END_FUNCTION
FUNCTION Clear : INT
VAR_IN_OUT p : POINTER TO INT; END_VAR
p := 0;
Clear := 1;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL ${GLOBALS}; END_VAR
VAR
  x : INT := 3; arr : ARRAY[0..3] OF INT := [4, 5, 6, 7]; lp : POINTER TO INT; f1 : F; fi1 : FI;
  v : ARRAY[0..13] OF INT; n : INT;
END_VAR
gp := ADR(x); v[0] := gp^;
gp^ := 30; v[1] := x;
gp := ADR(g); gp^ := 9; v[2] := g;
gp := ADR(arr); v[3] := gp[1];
gp := gp + SIZEOF(INT); v[4] := gp^;
lp := ADR(arr[2]); gp := lp; v[5] := gp^;
g2 := gp; v[6] := g2^;
gp := Pass(ADR(arr[3])); v[7] := gp^;
f1(o => gp, r => gr); v[8] := gp^ + gr^;
gr := REF(x); v[9] := gr^;
gr := NULL; IF gr = NULL THEN v[10] := 1; END_IF
gq := ADR(lp); gq^ := ADR(g); v[11] := gq^^;
gi := fi1; v[12] := gi.M();
n := Clear(g2); gp := 0;
IF gp = 0 AND g2 = 0 THEN v[13] := 1; END_IF
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL ${GLOBALS}; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const INDEXED = `gp : POINTER TO INT; gm : POINTER TO INT; gw : POINTER TO WORD; gq : POINTER TO POINTER TO INT;
  gs : STRING; ga : ARRAY[0..3] OF INT`;

const INDEX_SOURCE = `FUNCTION_BLOCK FO
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i * 10;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL ${INDEXED}; END_VAR
VAR
  arr : ARRAY[0..3] OF INT := [4, 5, 6, 7]; idx : ARRAY[0..1] OF INT := [2, 3]; aw : ARRAY[0..1] OF WORD;
  lp : POINTER TO INT; f : FO; c : CHAR; i : INT := 1; k : INT; v : ARRAY[0..13] OF INT;
END_VAR
gp := ADR(arr); gm := ADR(idx); gw := ADR(aw); lp := ADR(arr); gq := ADR(lp);
v[0] := gp[1];
v[1] := gp[i] + gp[0];
gp[1] := 50; v[2] := arr[1];
gp[i] := gp[i] + 1; v[3] := arr[1];
v[4] := gp[gm[0]];
gp[gm[1]] := 70; v[5] := arr[3];
gw[1].3 := TRUE; v[6] := WORD_TO_INT(aw[1]);
IF gw[1].3 AND NOT gw[0].3 THEN v[7] := 1; END_IF
f(i := gp[2], o => gp[0]); v[8] := arr[0];
v[9] := gq[0][2];
gq[0][2] := 8; v[10] := arr[2];
FOR k := gm[0] TO gm[1] DO v[11] := v[11] + gp[k]; END_FOR
CASE gp[2] OF 8: v[12] := 1; END_CASE
gs := 'abc'; gs[2] := 'x'; c := gs[2]; ga[gm[0]] := 9;
IF gs = 'axc' AND c = 'x' AND ga[2] = 9 AND SIZEOF(gp[1]) = 2 THEN v[13] := 1; END_IF
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL ${INDEXED}; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

// A call to the left of an index that reads what it changes; a bit output of a FUNCTION
const ORDER = `ga : ARRAY[0..3] OF INT := [4, 5, 6, 7]; gs : STRING; gn : INT; gp : POINTER TO INT; gm : POINTER TO INT;
  gw : POINTER TO WORD`;

const ORDER_SOURCE = `FUNCTION SetS : INT
VAR_EXTERNAL gs : STRING; END_VAR
gs := 'abc';
END_FUNCTION
FUNCTION Num : INT
VAR_EXTERNAL gs : STRING; gn : INT; END_VAR
gn := gn + 1; gs := 'x'; Num := gn;
END_FUNCTION
FUNCTION Bump : INT
VAR_EXTERNAL gm : POINTER TO INT; END_VAR
gm[0] := gm[0] + 1;
END_FUNCTION
FUNCTION BitOut : INT
VAR_OUTPUT o : BOOL; END_VAR
o := TRUE;
END_FUNCTION
FUNCTION NumOut : INT
VAR_OUTPUT o : INT; END_VAR
o := 90;
END_FUNCTION
FUNCTION_BLOCK Holder
VAR_EXTERNAL gp : POINTER TO INT; END_VAR
PROPERTY P : INT
GET
P := gp[0] - 4;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL ${ORDER.replace(/ := \[[^\]]*\]/g, "")}; END_VAR
VAR
  arr : ARRAY[0..3] OF INT := [4, 5, 6, 7]; k : ARRAY[0..1] OF INT; w : WORD; n : INT; h : Holder;
  v : ARRAY[0..6] OF INT;
END_VAR
gp := ADR(arr); gm := ADR(k); gw := ADR(w);
v[0] := SetS() + ga[LEN(gs)];
v[1] := Num() * 10 + ga[Num()];
v[2] := Bump() + gp[gm[0]];
n := BitOut(o => gw[0].5); v[3] := WORD_TO_INT(w);
v[4] := gp[h.P];
gn := 0; n := NumOut(o => gp[Num()]); v[5] := arr[1]; v[6] := gn;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL ${ORDER}; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

describe.skipIf(!hasGpp)("CONFIGURATION POINTER TO and REF_TO globals", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-cfgptr-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const BUILDS: Array<[string, string[]]> = [
    ["plain", []],
    ["threaded", ["-DSTRUCPP_THREADED", "-pthread"]],
  ];

  function run(
    source: string,
    testName: string,
    extraFlags: string[],
    count = 14,
  ): string {
    const result = compile(source, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      extraFlags,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    cfg.INST.run();
    for (int i = 0; i < ${count}; i++) std::cout << cfg.INST.V[i].get() << " ";
    std::cout << std::endl;
    return 0;
}
`,
    });
  }

  it.each(BUILDS)(
    "stores into them and reads them back (%s)",
    (name, extraFlags) => {
      expect(run(SOURCE, `s20_config_pointer_global_${name}`, extraFlags)).toBe(
        "3 30 9 5 5 6 6 7 16 30 1 9 11 1",
      );
    },
  );

  it.each(BUILDS)("keeps an index on them (%s)", (name, extraFlags) => {
    expect(
      run(INDEX_SOURCE, `s20_config_pointer_index_${name}`, extraFlags),
    ).toBe("5 9 50 51 6 70 8 1 60 6 8 78 1 1");
  });

  it.each(BUILDS)("evaluates an index in its place (%s)", (name, flags) => {
    expect(
      run(ORDER_SOURCE, `s20_config_pointer_order_${name}`, flags, 7),
    ).toBe("7 16 5 32 4 90 1");
  });

  it("applies an index to a pointer without holding its global's lock", () => {
    for (const source of [INDEX_SOURCE, ORDER_SOURCE]) {
      const result = compile(source, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      expect(result.cppCode).not.toMatch(/\bG[PMWQ]->with_lock/i);
    }
  });
});
