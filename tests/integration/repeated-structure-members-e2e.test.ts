// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The last value of a member given twice is kept, wherever the initializer stands.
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

const LIBRARY = `TYPE LA_S : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT LA_K : LA_S := (a := 1, b := 2, a := 3); END_VAR
TYPE LA_U : STRUCT s1 : LA_S := (a := 5, b := 4, a := 7); END_STRUCT; END_TYPE
TYPE LA_D : LA_S := (b := 1, b := 8); END_TYPE
FUNCTION_BLOCK LA_FB
VAR v : LA_S := (a := LA_K.a, a := 9); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := v.a;
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; u : LA_U; d : LA_D; f : LA_FB; x : ARRAY[0..1] OF LA_S := [(a := 1, a := 2), (b := 3, b := 4)]; END_VAR
f(); r[0] := u.s1.a; r[1] := d.b; r[2] := f.o; r[3] := x[0].a; r[4] := x[1].b; r[5] := LA_K.a;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "a member given twice in a structure initializer (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-rep-"));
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
          testName: `rep_${libraries.length}`,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 6; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe("7 8 9 2 4 3");
      },
      180_000,
    );
  },
);
