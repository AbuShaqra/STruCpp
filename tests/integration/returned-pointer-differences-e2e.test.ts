// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The difference of two pointers, returned by a call or not, is the number of bytes between them.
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

const LIBRARY = `FUNCTION LA_FP : POINTER TO INT
VAR_INPUT p : POINTER TO INT; END_VAR
LA_FP := p;
END_FUNCTION
FUNCTION_BLOCK LA_B
VAR a : ARRAY[0..5] OF INT := [1,2,3,4,5,6]; END_VAR
METHOD PT : POINTER TO INT
VAR_INPUT i : INT; END_VAR
PT := ADR(a[i]);
END_METHOD
METHOD Df : DINT
Df := LWORD_TO_DINT(PT(3) - PT(1));
END_METHOD
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; a : ARRAY[0..5] OF INT := [1,2,3,4,5,6]; q, w : POINTER TO INT; d : LWORD; f : LA_B; END_VAR
q := ADR(a[4]); w := ADR(a[1]);
d := q - w; r[0] := LWORD_TO_DINT(d); d := (q + 4) - w; r[1] := LWORD_TO_DINT(d); d := LA_FP(q) - w; r[2] := LWORD_TO_DINT(d);
d := LA_FP(q) - LA_FP(w); r[3] := LWORD_TO_DINT(d); d := (LA_FP(q) + 4) - w; r[4] := LWORD_TO_DINT(d); d := (LA_FP(q) + 4) - LA_FP(w); r[5] := LWORD_TO_DINT(d);
r[6] := f.Df(); r[7] := LWORD_TO_DINT(f.PT(5) - f.PT(2));
END_PROGRAM
`;

describe.skipIf(!hasGpp)("differences of returned pointers (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-d1-"));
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
        testName: `d1_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 8; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("6 10 6 6 10 10 4 6");
    },
    180_000,
  );
});
