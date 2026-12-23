// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An initial value naming an enumeration value takes it, not a variable of that name declared later.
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

const LIBRARY = `TYPE LA_TE : (E1 := 1, E2, E3); END_TYPE
FUNCTION_BLOCK LA_B
VAR e1 : LA_TE := E2; e2 : LA_TE := E3; e3 : LA_TE := E1; a : INT := b; b : INT := 5; END_VAR
METHOD T : DINT
T := e1 * 1000 + e2 * 100 + e3 * 10 + a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION LA_F : DINT
VAR e1 : LA_TE := E2; e2 : LA_TE := E3; e3 : LA_TE := E1; a : INT := b; b : INT := 5; END_VAR
LA_F := e1 * 1000 + e2 * 100 + e3 * 10 + a;
END_FUNCTION
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f : LA_B; e1 : LA_TE := E2; e2 : LA_TE := E3; e3 : LA_TE := E1; END_VAR
r[0] := f.T(); r[1] := LA_F(); r[2] := e1 * 100 + e2 * 10 + e3;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "enumeration values beside variables of their names (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-en-"));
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
          testName: `en_${libraries.length}`,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 3; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe("2315 2315 231");
      },
      180_000,
    );
  },
);
