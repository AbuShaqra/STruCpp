// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An inline ARRAY variable or field named as its element type keeps its initial value.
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

const LIBRARY = `TYPE S : STRUCT a : INT := 3; END_STRUCT END_TYPE
TYPE Col : (Red, Green, Blue); END_TYPE
FUNCTION_BLOCK LA_B
VAR s : ARRAY[0..1] OF S := [(a := 1), (a := 2)]; col : ARRAY[0..1] OF Col := [Green, Blue]; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := s[1].a * 10 + col[1];
END_FUNCTION_BLOCK
FUNCTION LA_F : INT
VAR s : ARRAY[0..1] OF S := [(a := 6), (a := 7)]; END_VAR
LA_F := s[1].a;
END_FUNCTION
TYPE LA_H : STRUCT s : ARRAY[0..1] OF S := [(a := 8), (a := 9)]; END_STRUCT END_TYPE
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; s : ARRAY[0..1] OF S := [(a := 1), (a := 2)]; f : LA_B; h : LA_H; END_VAR
r[0] := s[0].a; r[1] := s[1].a; f(); r[2] := f.o; r[3] := LA_F(); r[4] := h.s[1].a;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("an ARRAY named as its element type (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-v-"));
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
        testName: `v_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 5; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("1 2 22 7 9");
    },
    180_000,
  );
});
