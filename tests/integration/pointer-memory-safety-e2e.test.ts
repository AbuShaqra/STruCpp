// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: memory reached through pointers. A BOOL laid over any byte, the size of
 * a `__NEW` block, null addresses of the memory functions and the address of
 * an ARRAY[*] parameter, compiled with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../dialects/twincat3.json"),
    "utf8",
  ),
) as { features: string[] };

const SETS: ReadonlyArray<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["TwinCAT", { features: TWINCAT.features.map((f) => `+${f}`) }],
];

describe.skipIf(!hasGpp)("memory reached through pointers — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ptrmem-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The values of `names` after one run of PROGRAM Main. */
  function run(
    source: string,
    names: string[],
    options: Partial<CompileOptions> = {},
  ): string {
    const result = compile(source, {
      ...options,
      headerFileName: "generated.hpp",
    });
    expect(result.errors).toEqual([]);
    const shown = names
      .map((n) => `std::cout << +p.${n.toUpperCase()}.get() << " ";`)
      .join("\n    ");
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `ptrmem_${count++}`,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    ${shown}
    return 0;
}
`,
    });
  }

  describe("a BOOL whose byte is not 0 or 1", () => {
    for (const [set, options] of SETS) {
      it(`is TRUE for NOT, XOR, IF and conversions (${set})`, () => {
        const stdout = run(
          `FUNCTION F : INT
VAR_INPUT px : POINTER TO BOOL; END_VAR
IF px^ THEN F := 1; END_IF
END_FUNCTION
PROGRAM Main
VAR x : BYTE := 2; y : BYTE := 1; z : BYTE := 2; px, py, pz : POINTER TO BOOL; b, c : BOOL; r, s : INT; END_VAR
px := ADR(x); py := ADR(y); pz := ADR(z);
r := F(px);
b := px^ XOR py^;
MEMSET(ADR(c), 255, 1); s := BOOL_TO_INT(c);
pz^ := NOT pz^;
END_PROGRAM`,
          ["r", "b", "s", "z"],
          options,
        );
        expect(stdout).toBe("1 0 1 0");
      });
    }

    it("is TRUE in members, elements, copies, references and aliases of the pointer", () => {
      const stdout = run(
        `TYPE ST : STRUCT a : BOOL; b : ARRAY[0..2] OF BOOL; END_STRUCT
MB : BOOL; END_TYPE
PROGRAM Main
VAR st1, st2 : ST; r, s, t, u, v, w : INT; pb : POINTER TO BOOL; f : REFERENCE TO BOOL; rr : REF_TO BOOL; c : BOOL; pm : POINTER TO MB; END_VAR
MEMSET(ADR(st1), 16#FE, SIZEOF(st1));
r := BOOL_TO_INT(st1.a) + BOOL_TO_INT(st1.b[1]);
st2 := st1; s := SEL(st2.a, 5, 6);
f REF= st1.a; t := BOOL_TO_INT(f AND TRUE);
rr := REF(st1.b[2]); IF rr^ = TRUE THEN u := 1; END_IF
pb := ADR(st1.a); c := pb[2]; v := BOOL_TO_INT(c);
pm := ADR(st1.a); w := BOOL_TO_INT(pm^);
END_PROGRAM`,
        ["r", "s", "t", "u", "v", "w"],
      );
      expect(stdout).toBe("2 6 1 1 1 1");
    });

    it("leaves a BOOL behind a pointer usable as argument, output, in/out, reference and store", () => {
      const stdout = run(
        `FUNCTION FI : INT VAR_INPUT a : BOOL; END_VAR VAR_OUTPUT o : BOOL; END_VAR FI := BOOL_TO_INT(a); o := a; END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT a : BOOL; r : REFERENCE TO BOOL; END_VAR VAR_OUTPUT o : BOOL; END_VAR VAR_IN_OUT io : BOOL; END_VAR
o := a; io := NOT io;
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : BYTE := 2; r, s, t, u : INT; p : POINTER TO BOOL; b, c : BOOL; f : FB; rf : REFERENCE TO BOOL; st1 : STRING; w : WORD; pp : POINTER TO POINTER TO BOOL; rr : REF_TO BOOL; END_VAR
p := ADR(x); r := FI(p^, o => p^);
IF p^ AND b OR p^ = TRUE THEN s := 1; END_IF
f(a := p^, r := p^, io := p^, o => c);
rf REF= p^; rf := TRUE; rr := REF(p^);
t := SEL(p^, 3, 4); st1 := BOOL_TO_STRING(p^); u := LEN(st1);
p[0] := p[0] XOR FALSE; w.3 := p^; p^ := w.3;
pp := ADR(p); pp^^ := pp^^ OR rr^;
WHILE p^ DO p^ := FALSE; END_WHILE
p^ S= TRUE; b := MAX(p^, FALSE); p^ R= TRUE;
END_PROGRAM`,
        ["r", "s", "t", "u", "w", "b", "c", "x"],
      );
      expect(stdout).toBe("1 1 4 4 8 1 1 0");
    });
  });

  describe("the length of __NEW", () => {
    for (const [set, options] of SETS) {
      it(`gives NULL for more elements than fit in memory (${set})`, () => {
        const stdout = run(
          `PROGRAM Main
VAR p, q, o : POINTER TO DINT; b : POINTER TO BYTE; n : ULINT := 4611686018427387905; k : INT := -2; r1, r2, r3, r4 : BOOL; v : DINT; END_VAR
p := __NEW(DINT, n); r1 := p = NULL;
q := __NEW(DINT, k); r2 := q = NULL;
b := __NEW(BYTE, k); r3 := b = NULL;
o := __NEW(DINT, 4); r4 := o = NULL; o[3] := 6; v := o[3] + o[2];
__DELETE(o);
END_PROGRAM`,
          ["r1", "r2", "r3", "r4", "v"],
          options,
        );
        expect(stdout).toBe("1 1 1 0 6");
      });
    }
  });

  describe("MEMCPY of a null address", () => {
    for (const [set, options] of SETS) {
      it(`copies nothing, as MEMMOVE does (${set})`, () => {
        const stdout = run(
          `PROGRAM Main
VAR p : POINTER TO DINT; a : DINT := 7; b : DINT; u : ULINT; r : INT; END_VAR
MEMCPY(p, ADR(a), 4);
MEMCPY(ADR(a), p, 4);
MEMCPY(p, ADR(a), 0);
MEMCPY(u, u, 4);
MEMCPY(ADR(b), ADR(a), 0); r := DINT_TO_INT(b);
MEMCPY(ADR(b), ADR(a), 4);
END_PROGRAM`,
          ["a", "b", "r"],
          options,
        );
        expect(stdout).toBe("7 7 0");
      });
    }
  });

  describe("__NEW of a type that is a pointer or has a length", () => {
    for (const [set, options] of SETS) {
      it(`creates room for the whole value (${set})`, () => {
        const source = `PROGRAM Main
VAR pp, pq : POINTER TO POINTER TO INT; p3 : POINTER TO POINTER TO POINTER TO INT; pr : POINTER TO REF_TO INT; ps : POINTER TO STRING(300); x : INT := 4; r1, r2, r3, r4, r5 : INT; END_VAR
pp := __NEW(POINTER TO INT); pp^ := __NEW(INT); pp^^ := 5; r1 := pp^^;
pq := __NEW(POINTER TO INT, 3); pq[2] := ADR(x); r2 := pq[2]^;
p3 := __NEW(POINTER TO POINTER TO INT); p3^ := pp; r3 := p3^^^;
pr := __NEW(REF_TO INT); pr^ := REF(x); r4 := pr^^;
ps := __NEW(STRING(300)); ps^ := 'abc'; r5 := LEN(ps^);
END_PROGRAM`;
        expect(run(source, ["r1", "r2", "r3", "r4", "r5"], options)).toBe(
          "5 4 5 4 3",
        );
        const { cppCode } = compile(source, options);
        expect(cppCode).toContain("iec_new<IEC_Ptr<INT_t>>()");
        expect(cppCode).toContain("iec_new_array<IEC_Ptr<INT_t>>(3)");
        expect(cppCode).toContain("iec_new<IEC_Ptr<IEC_Ptr<INT_t>>>()");
        expect(cppCode).toContain("iec_new<IECString<300>>()");
      });
    }

    it("creates pointers to blocks and interfaces, no instance", () => {
      const stdout = run(
        `INTERFACE I METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK ABSTRACT FA VAR x : INT := 5; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA IMPLEMENTS I METHOD M : INT M := x + 3; END_METHOD END_FUNCTION_BLOCK
FUNCTION FF : POINTER TO POINTER TO INT FF := __NEW(POINTER TO INT); END_FUNCTION
VAR_GLOBAL gp : POINTER TO POINTER TO INT := __NEW(POINTER TO INT); END_VAR
PROGRAM Main
VAR p : POINTER TO POINTER TO FA; q : POINTER TO POINTER TO I; i1 : I; f : FB; r1, r2, r3 : INT; r0 : BOOL; w : POINTER TO POINTER TO INT; END_VAR
VAR_EXTERNAL gp : POINTER TO POINTER TO INT; END_VAR
p := __NEW(POINTER TO FA); r0 := p^ = NULL; p^ := ADR(f); r1 := p^^.x;
i1 := f; q := __NEW(POINTER TO I); q^ := ADR(i1); r2 := q^^.M();
w := FF(); w^ := ADR(r1); gp^ := w^; r3 := gp^^;
END_PROGRAM`,
        ["r0", "r1", "r2", "r3"],
      );
      expect(stdout).toBe("1 5 8 5");
    });
  });

  describe("the address and size of an ARRAY[*] parameter", () => {
    for (const [set, options] of SETS) {
      it(`are those of the array it is bound to (${set})`, () => {
        const stdout = run(
          `TYPE ST : STRUCT a : INT; b : DINT; END_STRUCT END_TYPE
FUNCTION Clr : UDINT
VAR_IN_OUT x : ARRAY[*] OF INT; END_VAR
VAR p : POINTER TO INT; END_VAR
MEMSET(ADR(x), 0, SIZEOF(x) - 2);
p := ADR(x); p[1] := 3;
Clr := SIZEOF(x);
END_FUNCTION
FUNCTION Two : UDINT
VAR_IN_OUT x : ARRAY[*, *] OF ST; END_VAR
VAR p : POINTER TO ST; END_VAR
p := ADR(x) + SIZEOF(x[1, 1]); p^.b := 7; Two := SIZEOF(x);
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT x : ARRAY[*, *, *] OF INT; END_VAR
VAR_OUTPUT n : UDINT; same : BOOL; END_VAR
METHOD PUBLIC M : UDINT
VAR_IN_OUT y : ARRAY[*] OF LREAL; END_VAR
VAR lp : POINTER TO LREAL; END_VAR
lp := ADR(y); lp^ := 2.0; M := SIZEOF(y);
END_METHOD
n := SIZEOF(x); same := ADR(x) = ADR(x[LOWER_BOUND(x, 1), 0, 0]);
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ARRAY[0..99] OF INT := [100(7)]; b : ARRAY[1..2, 1..3] OF ST; c : ARRAY[1..2, 0..3, 0..4] OF INT; l : ARRAY[1..4] OF LREAL;
  r0, r1, r98, r99 : INT; s : DINT; n1, n2, n3, n4 : UDINT; same : BOOL; v : LREAL; f : FB; END_VAR
n1 := Clr(a); r0 := a[0]; r1 := a[1]; r98 := a[98]; r99 := a[99];
n2 := Two(b); s := b[1, 2].b;
f(x := c); n3 := f.n; same := f.same;
n4 := f.M(y := l); v := l[1];
END_PROGRAM`,
          ["n1", "r0", "r1", "r98", "r99", "n2", "s", "n3", "same", "n4", "v"],
          options,
        );
        expect(stdout).toBe("200 0 3 0 7 48 7 80 1 32 2");
      });
    }

    it("are NULL and 0 before the first call of the block", () => {
      const stdout = run(
        `FUNCTION_BLOCK FB
VAR_IN_OUT x : ARRAY[*] OF INT; END_VAR
METHOD PUBLIC M : UDINT
VAR p : POINTER TO INT; END_VAR
p := ADR(x); M := SIZEOF(x); IF p <> NULL THEN M := 1; END_IF
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR r : UDINT := 9; f : FB; END_VAR r := f.M(); END_PROGRAM`,
        ["r"],
      );
      expect(stdout).toBe("0");
    });
  });

  it("gives the address of a FUNCTION to every address target", () => {
    const stdout = run(
      `FUNCTION F : INT VAR_INPUT a : INT; END_VAR F := a; END_FUNCTION
FUNCTION G : INT VAR_INPUT w : LWORD; END_VAR IF w <> 0 THEN G := 1; END_IF END_FUNCTION
PROGRAM Main
VAR p : POINTER TO INT := ADR(F); q : POINTER TO BYTE; w : LWORD; r : INT; same : BOOL; END_VAR
q := ADR(F); w := ADR(F); r := G(ADR(F)); same := p = q AND q = ADR(F) AND w <> 0;
END_PROGRAM`,
      ["r", "same"],
    );
    expect(stdout).toBe("1 1");
  });

  //CASES
});
