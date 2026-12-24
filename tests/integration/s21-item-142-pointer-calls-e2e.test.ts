// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S21 item 142): block calls with named parameters through pointer
 * aliases, dereferences and elements; method and function defaults evaluated
 * in their block and in declaration order; interface arguments; array literal
 * arguments; library global method initializers; ADR of a library FUNCTION.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const FEATURES = [
  "self_caret",
  "struct_extends",
  "program_methods",
  "property",
  "named_global_lists",
  "call_result_access",
  "library_namespaces",
  "fb_init",
];

describe.skipIf(!hasGpp)(
  "S21 item 142: pointer block calls, defaults and interface arguments, built and run",
  () => {
    let tempDir: string;
    let pchPath: string;
    let n = 0;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-142-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const library = (name: string, source: string): StlibArchive => {
      const lib = compileStlib([{ source, fileName: `${name}.st` }], {
        name,
        version: "1.0.0",
        namespace: name,
        dependencies: [],
        features: FEATURES,
      });
      expect(lib.errors).toEqual([]);
      return lib.archive;
    };

    const run = (
      source: string,
      names: string[],
      libraries: StlibArchive[] = [],
    ): string => {
      const result = compile(source, {
        headerFileName: "generated.hpp",
        libraries,
        features: FEATURES,
      });
      expect(result.errors).toEqual([]);
      const printed = names.map((name) => `static_cast<long long>(p.${name})`);
      const mainCode = `#include <iostream>
int main() {
    strucpp::Program_MAIN p; p.run();
    std::cout << ${printed.join(' << " " << ')} << std::endl;
    return 0;
}
`;
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `s21_142_${++n}`,
        mainCode,
      });
    };

    it("calls blocks with named parameters through pointer aliases, dereferences and elements", () => {
      const out = run(
        `FUNCTION_BLOCK C
VAR_INPUT R : BOOL; END_VAR
VAR_OUTPUT n : INT; END_VAR
IF R THEN n := n + 1; END_IF
END_FUNCTION_BLOCK
TYPE PC : POINTER TO C; END_TYPE
TYPE H : STRUCT c : C; END_STRUCT END_TYPE
FUNCTION_BLOCK W
VAR k : C; END_VAR
VAR_OUTPUT o : INT; END_VAR
THIS^.k(R := TRUE);
o := k.n;
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; pc : PC; p : POINTER TO C; h : H; ph : POINTER TO H; hp : ARRAY[0..0] OF H; w : W;
  OUT : ARRAY[0..9] OF INT; END_VAR
pc := ADR(c); pc^(R := TRUE); OUT[0] := c.n;
p := ADR(c); p^(R := TRUE); OUT[1] := c.n;
ph := ADR(h); ph[0].c(R := TRUE); OUT[2] := h.c.n;
hp[0].c(R := TRUE); OUT[3] := hp[0].c.n;
w(); OUT[4] := w.o;
END_PROGRAM
`,
        Array.from({ length: 5 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("1 2 1 1 1");
    });

    it("evaluates METHOD and FUNCTION defaults in their block and from other inputs", () => {
      const out = run(
        `FUNCTION_BLOCK K
VAR v : INT := 6; END_VAR
METHOD M : INT
VAR_INPUT a : INT := v; b : INT := 2; c : INT := b + 1; END_VAR
M := a * 100 + b * 10 + c;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FS : INT
VAR_INPUT z : INT := 4; a : INT := z + 1; END_VAR
FS := a * 10 + z;
END_FUNCTION
PROGRAM Main
VAR k : K; v : INT := 99; b : INT := 7; OUT : ARRAY[0..9] OF INT; END_VAR
OUT[0] := k.M();
OUT[1] := k.M(b := 5);
OUT[2] := k.M(7, 8);
OUT[3] := k.M(c := 9);
OUT[4] := FS();
OUT[5] := FS(z := 2);
END_PROGRAM
`,
        Array.from({ length: 6 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("623 656 789 629 54 32");
    });

    it("evaluates omitted defaults that change a global in declaration order", () => {
      const out = run(
        `VAR_GLOBAL g : INT := 0; END_VAR
FUNCTION Inc : INT
g := g + 1; Inc := g;
END_FUNCTION
FUNCTION F : INT
VAR_INPUT a : INT := Inc(); b : INT := Inc(); END_VAR
F := a * 10 + b;
END_FUNCTION
FUNCTION_BLOCK K
METHOD M : INT
VAR_INPUT a : INT := Inc(); b : INT := Inc(); END_VAR
M := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR k : K; OUT : ARRAY[0..1] OF INT; END_VAR
OUT[0] := F();
OUT[1] := k.M();
END_PROGRAM
`,
        ["OUT[0]", "OUT[1]"],
      );
      expect(out).toBe("12 34");
    });

    it("passes aliases, reference properties, block results and pointers to interface inputs", () => {
      const out = run(
        `INTERFACE I METHOD M : INT END_METHOD END_INTERFACE
TYPE AL : I; END_TYPE
TYPE PZ : POINTER TO Z; END_TYPE
FUNCTION_BLOCK Z IMPLEMENTS I
VAR_INPUT v : INT := 4; END_VAR
METHOD M : INT M := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR b : Z := (v := 6); END_VAR
PROPERTY P : REFERENCE TO Z GET P REF= b; END_GET END_PROPERTY
PROPERTY PV : Z GET PV := b; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Hold
VAR_INPUT x : AL; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := x.M();
END_FUNCTION_BLOCK
FUNCTION Make : Z VAR z : Z; END_VAR Make := z; END_FUNCTION
FUNCTION F : INT VAR_INPUT x : I; END_VAR F := x.M(); END_FUNCTION
FUNCTION FAL : INT VAR_INPUT x : AL; END_VAR FAL := x.M(); END_FUNCTION
PROGRAM Main
VAR z : Z; z2 : Z; c : C; p : PZ; q : POINTER TO Z; h : Hold;
  OUT : ARRAY[0..9] OF INT; END_VAR
OUT[0] := FAL(z);
OUT[1] := F(c.P);
OUT[2] := F((c.P));
OUT[3] := F(c.PV);
OUT[4] := F(Make());
p := ADR(z); q := ADR(z);
OUT[5] := F(p^);
OUT[6] := F(q^);
OUT[7] := F(p^);
z2 := c.P; h(x := z2); OUT[8] := h.o;
z2 := Make(); h(x := z2); OUT[9] := h.o;
END_PROGRAM
`,
        Array.from({ length: 10 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("4 6 6 6 4 4 4 4 6 4");
    });

    it("passes 2-D, 3-D and parenthesized array literals as arguments and assigns them", () => {
      const out = run(
        `FUNCTION Sum1 : INT
VAR_INPUT a : ARRAY[0..1] OF INT; END_VAR
Sum1 := a[0] * 10 + a[1];
END_FUNCTION
FUNCTION Sum2 : INT
VAR_INPUT a : ARRAY[0..1, 0..1] OF INT; END_VAR
Sum2 := a[0, 0] * 1000 + a[0, 1] * 100 + a[1, 0] * 10 + a[1, 1];
END_FUNCTION
FUNCTION Sum2N : INT
VAR_INPUT a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR
Sum2N := a[0][0] * 1000 + a[0][1] * 100 + a[1][0] * 10 + a[1][1];
END_FUNCTION
FUNCTION Sum3 : INT
VAR_INPUT a : ARRAY[0..1, 0..1, 0..1] OF INT; END_VAR
Sum3 := a[1, 1, 1] * 100 + a[0, 0, 0];
END_FUNCTION
PROGRAM Main
VAR y : INT := 3; a2 : ARRAY[0..1, 0..1] OF INT; OUT : ARRAY[0..9] OF INT; END_VAR
OUT[0] := Sum1(([y, 4]));
OUT[1] := Sum2([[1, 2], [3, 4]]);
OUT[2] := Sum2N([[1, 2], [3, 4]]);
OUT[3] := Sum3([[[1, 2], [3, 4]], [[5, 6], [7, 8]]]);
a2 := [[5, 6], [7, 8]];
OUT[4] := a2[1, 1];
END_PROGRAM
`,
        Array.from({ length: 5 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("34 1234 1234 801 8");
    });

    it("orders library globals before initializers that call their methods", () => {
      const lib = library(
        "LG",
        `INTERFACE I METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK K IMPLEMENTS I
VAR v : INT := 6; END_VAR
METHOD M : INT M := v; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gr : INT := gk.M(); END_VAR
VAR_GLOBAL gk : K; END_VAR
VAR_GLOBAL gi : I := gk; END_VAR
VAR_GLOBAL gr2 : INT := gi.M(); END_VAR
`,
      );
      const out = run(
        `PROGRAM Main
VAR OUT : ARRAY[0..1] OF INT; END_VAR
OUT[0] := gr;
OUT[1] := gr2;
END_PROGRAM
`,
        ["OUT[0]", "OUT[1]"],
        [lib],
      );
      expect(out).toBe("6 6");
    });

    it("evaluates receiver and supplied arguments once in ST order", () => {
      const out = run(
        `VAR_GLOBAL g : INT := 0; END_VAR
FUNCTION Inc : INT
g := g + 1; Inc := g;
END_FUNCTION
FUNCTION_BLOCK K
VAR v : INT := 100; END_VAR
METHOD M : INT
VAR_INPUT a : INT; b : INT := v + Inc(); END_VAR
M := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK K2
VAR v : INT := 5; END_VAR
METHOD M : INT
VAR_INPUT a : INT := v; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION MakeK2 : K2
g := g + 1; MakeK2.v := g * 10;
END_FUNCTION
PROGRAM Main
VAR k : K; OUT : ARRAY[0..2] OF INT; END_VAR
OUT[0] := k.M(Inc());
OUT[1] := MakeK2().M();
OUT[2] := MakeK2().M();
END_PROGRAM
`,
        ["OUT[0]", "OUT[1]", "OUT[2]"],
      );
      expect(out).toBe("112 30 40");
    });

    it("evaluates defaults in their declaration scope for member paths, inputs and globals", () => {
      const out = run(
        `TYPE S : STRUCT x : INT := 4; END_STRUCT END_TYPE
TYPE MStr : STRING[4]; END_TYPE
VAR_GLOBAL g : INT := 5; END_VAR
FUNCTION FG : INT
VAR_INPUT a : INT := 1; b : INT := g + a; END_VAR
FG := b;
END_FUNCTION
FUNCTION_BLOCK K
VAR st : S := (x := 6); ms : MStr := 'abcd'; END_VAR
METHOD MM : INT
VAR_INPUT a : INT := st.x; END_VAR
MM := a;
END_METHOD
METHOD MI : INT
VAR_INPUT s : S; b : INT := s.x; END_VAR
MI := b;
END_METHOD
METHOD MS : INT
VAR_INPUT s : STRING; b : CHAR := s[1]; END_VAR
MS := CHAR_TO_INT(b);
END_METHOD
METHOD MA : INT
VAR_INPUT a : ARRAY[0..1] OF INT := [7, 8]; b : INT := a[1]; END_VAR
MA := b;
END_METHOD
METHOD MSS : INT
VAR_INPUT b : CHAR := ms[2]; END_VAR
MSS := CHAR_TO_INT(b);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR k : K; g : INT := 99; s : S := (x := 9); inS : S := (x := 7);
  OUT : ARRAY[0..9] OF INT; END_VAR
OUT[0] := FG();
OUT[1] := k.MM();
OUT[2] := k.MI(s := inS);
OUT[3] := k.MS(s := 'A');
OUT[4] := k.MA();
OUT[5] := k.MSS();
END_PROGRAM
`,
        Array.from({ length: 6 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("6 6 7 65 8 98");
    });

    it("resolves method and reference member defaults in their block", () => {
      const out = run(
        `FUNCTION_BLOCK K
VAR v : INT := 4; x : INT := 4; END_VAR
VAR r : REFERENCE TO INT; END_VAR
PROPERTY P : REFERENCE TO INT GET P REF= x; END_GET END_PROPERTY
METHOD Setup
r REF= x;
END_METHOD
METHOD Helper : INT
Helper := v + 1;
END_METHOD
METHOD M : INT
VAR_INPUT a : INT := Helper(); b : INT := THIS.Helper(); c : INT := P; d : INT := r; END_VAR
M := a + b + c + d;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR k : K; OUT : ARRAY[0..0] OF INT; END_VAR
k.Setup();
OUT[0] := k.M();
END_PROGRAM
`,
        ["OUT[0]"],
      );
      expect(out).toBe("18");
    });

    it("adapts pointer, array, REF_TO and property interface inputs under CASE", () => {
      const out = run(
        `INTERFACE I METHOD M : INT END_METHOD END_INTERFACE
TYPE PZ : POINTER TO Z; END_TYPE
TYPE H : STRUCT p : POINTER TO Z; END_STRUCT END_TYPE
FUNCTION_BLOCK Z IMPLEMENTS I
VAR_INPUT v : INT := 4; END_VAR
METHOD M : INT M := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR b : Z := (v := 6); END_VAR
PROPERTY PV : Z GET PV := b; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Wrap
VAR z : Z := (v := 9); END_VAR
PROPERTY PW : Z GET PW := z; END_GET END_PROPERTY
METHOD Call : INT
Call := F(PW) + F(THIS.PW);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Hold
VAR_INPUT x : I; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := x.M();
END_FUNCTION_BLOCK
FUNCTION F : INT VAR_INPUT x : I; END_VAR F := x.M(); END_FUNCTION
PROGRAM Main
VAR c : C; cv : Z; h : Hold; sel : INT := 1; z : Z; hp : H; az : ARRAY[0..0] OF PZ; rz : REF_TO Z; wrap : Wrap;
  OUT : ARRAY[0..9] OF INT; END_VAR
h(x := z);
CASE sel OF
  1: cv := c.PV; h(x := cv); OUT[5] := F(c.PV);
  2: cv := c.PV; h(x := cv); OUT[5] := F(c.PV);
END_CASE
OUT[0] := h.o;
hp.p := ADR(z); az[0] := ADR(z); rz := REF(z);
OUT[1] := F(hp.p^);
OUT[2] := F(az[0]^);
OUT[3] := F(rz^);
OUT[4] := wrap.Call();
END_PROGRAM
`,
        Array.from({ length: 6 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("6 4 4 4 18 6");
    });

    it("resolves method defaults through interface and alias receivers", () => {
      const out = run(
        `INTERFACE I METHOD Get : INT END_METHOD END_INTERFACE
TYPE AL : I; END_TYPE
FUNCTION_BLOCK Sub IMPLEMENTS I
VAR_INPUT v : INT := 7; END_VAR
METHOD Get : INT Get := v; END_METHOD
END_FUNCTION_BLOCK
TYPE SA : Sub; END_TYPE
FUNCTION_BLOCK K
VAR v : INT := 5; END_VAR
METHOD Helper : INT Helper := v + 1; END_METHOD
METHOD M : INT VAR_INPUT sub : I; a : INT := sub.Get(); END_VAR M := a; END_METHOD
METHOD MA : INT VAR_INPUT sub : AL; a : INT := sub.Get(); END_VAR MA := a; END_METHOD
METHOD MS : INT VAR_INPUT sub : SA; a : INT := sub.Get(); END_VAR MS := a; END_METHOD
METHOD N : INT VAR_INPUT a : INT := Helper(); END_VAR N := a; END_METHOD
METHOD P : INT VAR_INPUT a : INT := v; END_VAR P := a; END_METHOD
END_FUNCTION_BLOCK
TYPE KA : K; END_TYPE
PROGRAM Main
VAR kk : KA; sb : Sub := (v := 7); i : I; OUT : ARRAY[0..5] OF INT; END_VAR
i := sb;
OUT[0] := kk.M(sub := i);
OUT[1] := kk.M(i);
OUT[2] := kk.MA(sub := i);
OUT[3] := kk.MS(sub := sb);
OUT[4] := kk.N();
OUT[5] := kk.P();
END_PROGRAM
`,
        Array.from({ length: 6 }, (_, i) => `OUT[${i}]`),
      );
      expect(out).toBe("7 7 7 7 6 5");
    });

    it("keeps state across method-call defaults on block members and FB inputs", () => {
      const out = run(
        `FUNCTION_BLOCK C
VAR n : INT := 0; END_VAR
METHOD Inc : INT
n := n + 1; Inc := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK K
VAR c : C; END_VAR
METHOD M : INT
VAR_INPUT a : INT := c.Inc(); b : INT := c.Inc(); END_VAR
M := a * 10 + b;
END_METHOD
METHOD N : INT
VAR_INPUT a : INT := c.Inc(); END_VAR
N := a * 10 + c.Inc();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK K2
METHOD M : INT
VAR_INPUT sub : C; a : INT := sub.Inc(); b : INT := sub.Inc(); END_VAR
M := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR k : K; k2 : K2; inSub : C; OUT : ARRAY[0..2] OF INT; END_VAR
OUT[0] := k.M();
OUT[1] := k.N();
OUT[2] := k2.M(sub := inSub);
END_PROGRAM
`,
        ["OUT[0]", "OUT[1]", "OUT[2]"],
      );
      expect(out).toBe("12 34 12");
    });

    it("resolves program-method defaults and method calls through FB inputs", () => {
      const out = run(
        `TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK Sub
VAR_INPUT v : INT := 7; END_VAR
METHOD Get : INT Get := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK K
METHOD M : INT
VAR_INPUT sub : Sub; a : INT := sub.Get(); END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S := (x := 9); inS : S := (x := 7); sub : Sub := (v := 99); inSub : Sub := (v := 7); k : K;
  OUT : ARRAY[0..1] OF INT; END_VAR
METHOD Helper : INT
Helper := 10;
END_METHOD
METHOD M : INT
VAR_INPUT s : S; a : INT := s.x + Helper(); END_VAR
M := a;
END_METHOD
OUT[0] := M(s := inS);
OUT[1] := k.M(sub := inSub);
END_PROGRAM
`,
        ["OUT[0]", "OUT[1]"],
      );
      expect(out).toBe("17 7");
    });

    it("declares parameterized default prototypes before global initializers", () => {
      const out = run(
        `FUNCTION_BLOCK K
VAR v : INT := 6; END_VAR
METHOD M : INT
VAR_INPUT a : INT := v; b : INT := 2; END_VAR
M := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL gr : INT := gk.M(); END_VAR
VAR_GLOBAL gk : K; END_VAR
PROGRAM Main
VAR OUT : ARRAY[0..0] OF INT; END_VAR
OUT[0] := gr;
END_PROGRAM
`,
        ["OUT[0]"],
      );
      expect(out).toBe("62");
    });

    it("resolves method-call defaults with paths, SUPER and private helpers", () => {
      const out = run(
        `TYPE S : STRUCT x : INT := 4; END_STRUCT END_TYPE
FUNCTION_BLOCK Base
METHOD Helper : INT Helper := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK K EXTENDS Base
VAR v : INT := 3; st : S := (x := 4); END_VAR
METHOD Helper : INT Helper := 2; END_METHOD
METHOD PRIVATE Priv : INT Priv := v + 2; END_METHOD
METHOD HelperQ : INT
VAR_INPUT q : INT; END_VAR
HelperQ := q + v;
END_METHOD
METHOD M : INT
VAR_INPUT a : INT := HelperQ(st.x); b : INT := st.x + Helper(); c : INT := SUPER.Helper(); d : INT := Priv(); END_VAR
M := a * 1000 + b * 100 + c * 10 + d;
END_METHOD
METHOD M2 : INT
VAR_INPUT s : STRING; a : INT := CHAR_TO_INT(s[1]) + Helper(); END_VAR
M2 := a;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR k : K; OUT : ARRAY[0..1] OF INT; END_VAR
OUT[0] := k.M();
OUT[1] := k.M2(s := 'A');
END_PROGRAM
`,
        ["OUT[0]", "OUT[1]"],
      );
      expect(out).toBe("7615 67");
    });

    it("evaluates a library METHOD default in its block and ADR of a library FUNCTION", () => {
      const lm = library(
        "LM",
        `FUNCTION_BLOCK K
VAR v : INT := 6; END_VAR
METHOD M : INT
VAR_INPUT a : INT := v; b : INT := 2; c : INT := b + 1; END_VAR
M := a * 100 + b * 10 + c;
END_METHOD
END_FUNCTION_BLOCK
`,
      );
      const lx = library("LX", "FUNCTION X : INT X := 1; END_FUNCTION\n");
      const out = run(
        `PROGRAM Main
VAR k : K; p : ULINT; OUT : ARRAY[0..1] OF INT; END_VAR
OUT[0] := k.M();
p := ADR(X);
IF p <> 0 THEN OUT[1] := 1; END_IF
END_PROGRAM
`,
        ["OUT[0]", "OUT[1]"],
        [lm, lx],
      );
      expect(out).toBe("623 1");
    });
  },
);
