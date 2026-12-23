// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A program that only calls a METHOD of a library's global needs that global.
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

const LIBRARY = `FUNCTION_BLOCK LA_FB
VAR k : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
k := k + 1; M := k;
END_METHOD
o := o + 5;
END_FUNCTION_BLOCK
VAR_GLOBAL LA_FB : LA_FB; END_VAR
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; i : INT; END_VAR
LA_FB.M(); r[0] := LA_FB.M(); LA.LA_FB.M(); LA.LA_FB(); r[1] := LA.LA_FB.M(); r[2] := LA_FB.o;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("a METHOD of a library's global (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-g3-"));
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
      const r = compile(
        libraries.length > 0
          ? PROGRAM
          : LIBRARY + PROGRAM.replaceAll("LA.", ""),
        {
          features: FEATURES,
          headerFileName: "generated.hpp",
          libraries,
        },
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `g3_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 3; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("2 4 5");
    },
    180_000,
  );
});
