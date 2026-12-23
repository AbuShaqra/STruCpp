// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A FUNCTION or METHOD stores into a member of its STRUCT result that is named as its own type.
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

const LIBRARY = `TYPE AI : INT; END_TYPE
TYPE LA_T : STRUCT ai : AI; z : INT; END_STRUCT END_TYPE
TYPE LA_AR : ARRAY[0..1] OF LA_T; END_TYPE
FUNCTION LA_F : LA_T
LA_F.ai := 7; LA_F.z := LA_F.ai + 1;
END_FUNCTION
FUNCTION LA_G : LA_AR
LA_G[1].ai := 9; LA_G[0].z := LA_G[1].ai + 1;
END_FUNCTION
FUNCTION_BLOCK LA_B
METHOD MG : LA_T
MG.ai := 5; MG.z := MG.ai + 1;
END_METHOD
PROPERTY PG : LA_T
GET

END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; s : LA_T; f : LA_B; q : LA_AR; END_VAR
s := LA_F(); r[0] := s.ai; r[1] := s.z; s := f.MG(); r[2] := s.ai; r[3] := s.z; q := LA_G(); r[4] := q[1].ai; r[5] := q[0].z; r[6] := 3; r[7] := 4;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("result members named as their type (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s-"));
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
        testName: `s_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 8; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("7 8 5 6 9 10 3 4");
    },
    180_000,
  );
});
