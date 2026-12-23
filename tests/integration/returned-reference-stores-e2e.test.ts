// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A call that returns a REFERENCE TO is assigned and bound to a VAR_IN_OUT as the variable it refers to.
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

const LIBRARY = `FUNCTION LA_FIO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; LA_FIO := x;
END_FUNCTION
TYPE LA_S : STRUCT k : INT := 3; END_STRUCT; END_TYPE
FUNCTION LA_FS : INT
VAR_IN_OUT x : LA_S; END_VAR
x.k := x.k * 2; LA_FS := x.k;
END_FUNCTION
FUNCTION_BLOCK LA_FBIO
VAR_IN_OUT x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
x := x + 10; o := x;
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_R
VAR_OUTPUT i : INT := 4; d : LA_S; n : INT; END_VAR
METHOD GI : REFERENCE TO INT
n := n + 1; GI REF= i;
END_METHOD
METHOD GS : REFERENCE TO LA_S
GS REF= d;
END_METHOD
METHOD MIO : INT
VAR_IN_OUT y : INT; END_VAR
y := y + 100; MIO := y;
END_METHOD
METHOD Own : INT
Own := LA_FIO(THIS^.GI()); GI() := GI() + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION LA_GR : REFERENCE TO INT
VAR_IN_OUT q : INT; END_VAR
LA_GR REF= q;
END_FUNCTION
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; f : LA_R; j : INT := 1; t : LA_S; g : LA_FBIO; END_VAR
f.GI() := 9; r[0] := f.i; t.k := 8; f.GS() := t; r[1] := f.d.k; LA_GR(j) := 7; r[2] := j; r[3] := f.n; r[4] := LA_FIO(f.GI()); r[5] := f.i; g(x := f.GI()); r[6] := g.o; r[7] := f.Own();
END_PROGRAM
`;

describe.skipIf(!hasGpp)("stores into a returned REFERENCE TO (g++)", () => {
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
  for (int i = 0; i < 8; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("9 8 7 1 10 10 20 21");
    },
    180_000,
  );
});
