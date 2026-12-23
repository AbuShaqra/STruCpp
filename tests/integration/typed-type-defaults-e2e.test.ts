// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The default of a TYPE or STRUCT field naming typed constants or enumeration values, from the sources and from a library.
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
TYPE Ez : (Z0, Z1, Z5 := 5) DINT; END_TYPE
TYPE R1 : REAL := E5; END_TYPE
TYPE R2 : INT := E5; END_TYPE
TYPE R3 : INT := E5 + 1; END_TYPE
TYPE R4 : INT := LA_E.E5; END_TYPE
TYPE R5 : DINT := Ez#Z5; END_TYPE
TYPE R6 : INT := KE; END_TYPE
TYPE R7 : INT(0..9) := E5; END_TYPE
VAR_GLOBAL CONSTANT KB : BYTE := 16#0F; KU : USINT := 200; KE : LA_E := E5; KA : ARRAY[0..5] OF INT := [10, 11, 12, 13, 14, 15]; END_VAR
TYPE D : WORD := NOT KB; END_TYPE
TYPE D2 : INT := KU + KU; END_TYPE
TYPE DA : ARRAY[0..1] OF WORD := [NOT KB, 1]; END_TYPE
TYPE D3 : STRUCT a : WORD := NOT KB; b : INT := KU + KU; END_STRUCT END_TYPE
TYPE D4 : D3 := (a := NOT KB, b := KU + KU); END_TYPE
TYPE D5 : INT := KA[4/2]; END_TYPE
TYPE D6 : INT := KA[E2] + KA[7 MOD 4]; END_TYPE
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..20] OF DINT; a : D; b : D2; c : DA; d1 : D3; e : D4; f : WORD := NOT KB; g : INT := KU + KU; h : D3 := (a := NOT KB, b := KU + KU); x1 : R1; x2 : R2; x3 : R3; x4 : R4; x5 : R5; x6 : R6; x7 : R7; y5 : D5; y6 : D6; END_VAR
r[0] := a; r[1] := b; r[2] := c[0]; r[3] := d1.a; r[4] := d1.b; r[5] := e.a; r[6] := e.b; r[7] := f; r[8] := g; r[9] := h.a; r[10] := h.b;
r[11] := REAL_TO_DINT(x1); r[12] := x2; r[13] := x3; r[14] := x4; r[15] := x5; r[16] := x6; r[17] := x7; r[18] := y5; r[19] := y6; r[20] := 1;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "TYPE defaults of typed constants and enumeration values (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-kd-"));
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
          testName: `kd_${libraries.length}`,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 21; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe(
          "240 400 240 240 400 240 400 240 400 240 400 5 5 6 5 5 5 5 12 25 1",
        );
      },
      180_000,
    );
  },
);
