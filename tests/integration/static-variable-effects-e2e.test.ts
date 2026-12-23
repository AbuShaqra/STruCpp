// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Calls that change a VAR_STAT run in the order written, and its initial value may name the constants of its block and later VAR_STAT CONSTANTs.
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

const LIBRARY = `FUNCTION LA_Nx : INT
VAR_STAT n : INT; END_VAR
n := n + 1; LA_Nx := n;
END_FUNCTION
FUNCTION LA_Id : INT
VAR_INPUT a, b, c : INT; END_VAR
LA_Id := a * 100 + b * 10 + c;
END_FUNCTION
FUNCTION_BLOCK LA_G
VAR_STAT s : INT; END_VAR
METHOD Inc : INT
THIS^.s := s + 1; Inc := s;
END_METHOD
METHOD Inc2 : INT
s := s + 1; Inc2 := s;
END_METHOD
PROPERTY Cur : INT
GET
Cur := s;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_B
VAR CONSTANT c : INT := 2; ar : ARRAY[0..2] OF INT := [5, 6, 7]; cc : INT := c * 10; END_VAR
VAR bv : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_C EXTENDS LA_B
VAR CONSTANT k : INT := 4; END_VAR
VAR_STAT m : INT := k2; n : INT := k + c; q : INT := ar[1] + cc; z : ARRAY[0..1] OF INT := [k, k2]; sz : INT := SIZEOF(z) / SIZEOF(z[0]); END_VAR
VAR_STAT CONSTANT k2 : INT := 8; END_VAR
METHOD V : INT
VAR_INPUT i : INT; END_VAR
CASE i OF 0: V := m; 1: V := n; 2: V := q; 3: V := z[0] * 10 + z[1]; 4: V := sz; END_CASE
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_D EXTENDS LA_B
VAR_STAT n : INT := cc + 1; END_VAR
METHOD V : INT
V := n;
END_METHOD
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..10] OF DINT; i : INT; f, g : LA_G; h : LA_C; d : LA_D; END_VAR
r[0] := LA_Id(LA_Nx(), LA_Nx(), LA_Nx()); r[1] := SEL(LA_Nx() < LA_Nx(), 0, 1); r[2] := LA_Id(f.Cur, g.Inc(), f.Cur); r[3] := LA_Id(f.Cur, g.Inc2(), f.Cur); r[4] := MAX(LA_Nx() * 10, LA_Nx()); FOR i := 0 TO 4 DO r[5 + i] := h.V(i); END_FOR r[10] := d.V();
END_PROGRAM
`;

describe.skipIf(!hasGpp)("VAR_STAT in calls and initial values (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-st-"));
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
        testName: `st_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 11; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("123 1 11 122 60 8 6 26 48 2 21");
    },
    180_000,
  );
});
