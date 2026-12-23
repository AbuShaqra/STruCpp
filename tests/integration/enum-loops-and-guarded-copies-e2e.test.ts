// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * FOR over an enumeration, in/outs passed by copy behind AND_THEN, and pointer outputs captured as an address: the values a PLC computes.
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

const LIBRARY = `TYPE LA_E : (E0, E1, E2, E5 := 5); END_TYPE
TYPE LA_Y : (Y0, Y1, Y2) BYTE; END_TYPE
TYPE Eq : (Q0, Q1, Q5 := 5); END_TYPE
TYPE LA_PI : POINTER TO INT; END_TYPE
FUNCTION LA_FP : INT
VAR_INPUT x : POINTER TO INT; END_VAR
VAR_OUTPUT p : LA_PI; END_VAR
p := x;
END_FUNCTION
FUNCTION LA_FE : INT
VAR_IN_OUT x : LA_E; END_VAR
LA_FE := x; x := E2;
END_FUNCTION
FUNCTION LA_FQ : INT
VAR_IN_OUT x : Eq; END_VAR
VAR_OUTPUT o : Eq; END_VAR
LA_FQ := x; o := x; x := Q5;
END_FUNCTION
FUNCTION LA_Inc : INT
VAR_IN_OUT i : INT; END_VAR
i := i + 1; LA_Inc := i;
END_FUNCTION
FUNCTION LA_T : BOOL
VAR_IN_OUT i : INT; END_VAR
i := i + 1; LA_T := TRUE;
END_FUNCTION
FUNCTION LA_Sum : INT
VAR x : Eq; END_VAR
FOR x := 0 TO 5 DO LA_Sum := LA_Sum + 1; END_FOR
END_FUNCTION
FUNCTION_BLOCK LA_B
VAR n : INT; END_VAR
METHOD Nx : BOOL
n := n + 1; Nx := TRUE;
END_METHOD
METHOD Get : INT
Get := n;
END_METHOD
METHOD FM : INT
VAR_INPUT x : POINTER TO INT; END_VAR
VAR_OUTPUT p : LA_PI; END_VAR
p := x;
END_METHOD
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..17] OF DINT; i : INT; j : INT := 9; l : LWORD; pi : POINTER TO INT; pv : PVOID; f : LA_B; e : LA_E; x : Eq; y : LA_Y; a : ARRAY[0..5] OF INT := [0, 1, 2, 5, 0, 1]; b : BOOL; p : POINTER TO INT; d : DINT := 1; ai : ARRAY[0..1] OF INT := [1, 2]; w : WORD := 1; END_VAR
i := 7; LA_FP(x := ADR(i), p => l); pi := l; r[0] := pi^; f.FM(x := ADR(i), p => pv); pi := pv; r[1] := pi^; LA_FP(ADR(j), pi); r[2] := pi^;
i := 1; FOR e := i TO E5 DO r[3] := r[3] + 1; END_FOR FOR e := d TO E2 DO r[4] := r[4] + 1; END_FOR FOR e := ai[1] TO E5 DO r[4] := r[4] + 10; END_FOR FOR e := INT#1 TO E2 DO r[4] := r[4] + 100; END_FOR FOR e := w TO E2 DO r[4] := r[4] + 1000; END_FOR
FOR x := 0 TO 5 DO r[5] := r[5] + 1; END_FOR r[6] := LA_Sum(); i := 1; r[7] := LA_FQ(x := i) * 10 + i; x := Q1; r[8] := LA_FQ(x := x, o => j) * 10 + j; j := 9;
b := (j < 6) AND_THEN (LA_FE(a[j]) = 1); IF b THEN r[9] := 1; END_IF IF (p <> 0) AND_THEN (LA_FE(p^) = 1) THEN r[9] := 2; END_IF
i := 1; r[10] := LA_Inc(i) * 10 + LA_FE(a[i]);
i := 1; b := (i = 7) AND_THEN LA_T(i); r[11] := i; b := (f.Get() > 5) AND_THEN f.Nx(); r[12] := f.Get(); b := (i = 1) OR_ELSE LA_T(i); r[13] := i; b := (i = 1) AND_THEN LA_T(i); r[14] := i;
FOR y := Y2 TO Y0 BY -1 DO r[15] := r[15] + 1; IF r[15] > 100 THEN EXIT; END_IF END_FOR
IF (i = 2) AND_THEN (LA_FE(a[3]) = 5) THEN r[16] := a[3]; END_IF WHILE (r[17] < 3) AND_THEN (LA_FE(a[1]) > 0) DO r[17] := r[17] + 1; END_WHILE
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "enumeration loops, guarded in/outs and captured pointers (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-rv-"));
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
          testName: `rv_${libraries.length}`,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 18; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe("7 7 9 5 2242 6 6 15 11 0 22 1 0 1 2 101 2 3");
      },
      180_000,
    );
  },
);
