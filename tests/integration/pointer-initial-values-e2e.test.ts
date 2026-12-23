// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A pointer starts at another pointer, an address with an offset, a call's result or a PVOID, and an LWORD or PVOID at a pointer.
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

const LIBRARY = `TYPE LA_PI : POINTER TO INT; END_TYPE
TYPE LA_SP : STRUCT p : POINTER TO INT; q : POINTER TO INT; END_STRUCT END_TYPE
VAR_GLOBAL gx : ARRAY[0..3] OF INT := [31, 32, 33, 34]; gp : POINTER TO INT := ADR(gx); gq : POINTER TO INT := gp; gr : POINTER TO INT := gq + 2; gv : PVOID := gp; gw : POINTER TO INT := gv; END_VAR
FUNCTION LA_FP : POINTER TO INT
VAR_INPUT x : POINTER TO INT; END_VAR
LA_FP := x;
END_FUNCTION
FUNCTION LA_F : DINT
VAR_INPUT x : POINTER TO INT; END_VAR
VAR a : POINTER TO INT := x; b : POINTER TO INT := x + 2; c : POINTER TO INT := LA_FP(b); l : LWORD := x; d : POINTER TO INT := l; e : LA_PI := a; h : POINTER TO INT := later; later : POINTER TO INT := x; END_VAR
LA_F := a^ + b^ * 10 + c^ * 100 + d^ * 1000 + e^ * 10000 + h^ * 100000;
END_FUNCTION
FUNCTION_BLOCK LA_B
VAR ar : ARRAY[0..2] OF INT := [5, 6, 7]; a : POINTER TO INT := ADR(ar); b : POINTER TO INT := a; c : POINTER TO INT := a + 2; d : POINTER TO INT := ADR(ar[1]) + 2; e : POINTER TO INT := SEL(TRUE, a, d); f : LA_PI := b; pp : POINTER TO POINTER TO INT := ADR(d); g : POINTER TO INT := pp^; w : POINTER TO WORD := a; y : POINTER TO INT := z; z : POINTER TO INT := ADR(ar[2]); s : LA_SP := (p := a, q := ADR(ar) + 2); av : ARRAY[0..1] OF POINTER TO INT := [a, d]; k : POINTER TO INT := (a); m : POINTER TO INT := d - 2; END_VAR
METHOD T : DINT
VAR_INPUT i : INT; END_VAR
VAR u : POINTER TO INT := a; v : POINTER TO INT := u + 4; END_VAR
CASE i OF
0: T := b^; 1: T := c^; 2: T := d^; 3: T := e^; 4: T := f^; 5: T := g^; 6: T := w^; 7: T := y^; 8: T := s.p^; 9: T := s.q^; 10: T := av[1]^; 11: T := k^; 12: T := m^; 13: T := u^; 14: T := v^;
END_CASE
END_METHOD
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..19] OF DINT; f : LA_B; i : INT; q : ARRAY[0..1] OF INT := [1, 2]; pq : POINTER TO INT := ADR(q); pr : POINTER TO INT := pq + 2; END_VAR
FOR i := 0 TO 14 DO r[i] := f.T(i); END_FOR r[15] := LA_F(pq); r[16] := pr^; r[17] := gq^; r[18] := gr^; r[19] := gw^;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("initial values of pointers (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-pv-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(["the sources", "a library"])(
    "gives the same values from %s",
    (where) => {
      const libraries: StlibArchive[] = [];
      if (where === "a library") {
        const built = compileStlib([{ fileName: "LA.st", source: LIBRARY }], {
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
      const r = compile(libraries.length > 0 ? PROGRAM : LIBRARY + PROGRAM, {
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
        testName: `pv_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 20; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe(
        "5 6 7 7 5 7 5 7 5 6 7 5 6 5 7 111221 2 31 32 31",
      );
    },
    180_000,
  );
});
