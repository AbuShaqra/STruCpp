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

  //CASES
});
