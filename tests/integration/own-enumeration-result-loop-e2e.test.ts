// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A FOR loop counts in the FUNCTION's own result, an enumeration or an integer.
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

const LIBRARY = `TYPE CHX : (C0, C1, C2); END_TYPE
TYPE LA_E : (E0, E1, E2); END_TYPE
FUNCTION LA_NE : LA_E
VAR n : INT; END_VAR
FOR LA_NE := E0 TO E2 DO n := n + 1; END_FOR
LA_NE := E1; IF n <> 3 THEN LA_NE := E0; END_IF
END_FUNCTION
FUNCTION LA_NI : INT
VAR n : INT; END_VAR
FOR LA_NI := 0 TO 2 DO n := n + 1; END_FOR
LA_NI := n;
END_FUNCTION
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; c : CHX := C1; d : CHX; END_VAR
d := C2; r[0] := c; r[1] := d; r[2] := LA_NE(); r[3] := LA_NI();
END_PROGRAM
`;

describe.skipIf(!hasGpp)("FOR over the FUNCTION's own result (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-c-"));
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
        testName: `c_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 4; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("1 2 1 3");
    },
    180_000,
  );
});
