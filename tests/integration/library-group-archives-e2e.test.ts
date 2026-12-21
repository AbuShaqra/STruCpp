// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: multi-library group archives with cyclic dependency metadata are
 * consumed together through the normal loader path, built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  loadStlibFromString,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const FEATURES = { features: ["+library_namespaces"] };

describe.skipIf(!hasGpp)("multi-library group archives — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-group-arch-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    archives: StlibArchive[],
    program: string,
    testName: string,
  ): string => {
    const compiled = compile(program, {
      libraries: archives,
      features: FEATURES.features,
    });
    expect(compiled.errors).toEqual([]);
    expect(compiled.success).toBe(true);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: compiled.headerCode,
      cppCode: compiled.cppCode,
      testName,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
    }).trim();
  };

  it("links and runs mutually cyclic archives passed directly", () => {
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", files: ["a.st"] },
          { name: "LibB", files: ["b.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: `TYPE T_A : INT; END_TYPE
FUNCTION F_A : T_A
VAR_INPUT v : LibB.T_B; END_VAR
F_A := LibB.F_B(v);
END_FUNCTION
FUNCTION_BLOCK FB_A
VAR_INPUT v : LibB.T_B; END_VAR
VAR_OUTPUT o : T_A; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: `TYPE T_B : INT; END_TYPE
FUNCTION F_B : T_B
VAR_INPUT v : LibA.T_A; END_VAR
F_B := v;
END_FUNCTION
FUNCTION G_B : LibA.T_A
VAR_INPUT v : LibB.T_B; END_VAR
VAR fb : LibA.FB_A; x : LibA.T_A; END_VAR
x := LibA.F_A(v);
fb(v := v);
G_B := fb.o;
END_FUNCTION
FUNCTION_BLOCK FB_B
VAR_INPUT v : LibA.T_A; END_VAR
VAR_OUTPUT o : LibB.T_B; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
        },
      ],
      FEATURES,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.archives.map((archive) => archive.dependencies)).toEqual([
      [{ name: "LibB", version: "1.0.0" }],
      [{ name: "LibA", version: "1.0.0" }],
    ]);
    const program = `PROGRAM Main
VAR
  a : LibA.T_A;
  b : LibB.T_B;
  fa : LibA.FB_A;
  fb : LibB.FB_B;
END_VAR
VAR_OUTPUT r : INT; END_VAR
a := LibA.F_A(LibB.F_B(5));
b := LibB.G_B(7);
fa(v := b);
fb(v := a);
r := fa.o + fb.o;
END_PROGRAM
`;
    expect(run(result.archives, program, "group_mutual")).toBe("12");
  });

  it("links and runs three-way cyclic archives loaded from JSON strings", () => {
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", files: ["a.st"] },
          { name: "LibB", files: ["b.st"] },
          { name: "LibC", files: ["c.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: `TYPE TA : INT; END_TYPE
FUNCTION FA : INT
VAR x : LibB.TB; END_VAR
FA := LibB.FB() + LibC.FC();
END_FUNCTION
`,
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: `TYPE TB : INT; END_TYPE
FUNCTION FB : INT
VAR x : LibC.TC; END_VAR
FB := LibC.FC();
END_FUNCTION
`,
        },
        {
          library: "LibC",
          fileName: "c.st",
          source: `TYPE TC : INT; END_TYPE
FUNCTION FC : INT
VAR x : LibA.TA; y : LibB.TB; END_VAR
FC := 1;
END_FUNCTION
`,
        },
      ],
      FEATURES,
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const loaded = result.archives.map((archive) =>
      loadStlibFromString(JSON.stringify(archive), archive.manifest.name),
    );
    const program = `PROGRAM Main
VAR
  a : LibA.TA;
  b : LibB.TB;
  c : LibC.TC;
END_VAR
VAR_OUTPUT r : INT; END_VAR
a := LibA.FA();
b := LibB.FB();
c := LibC.FC();
r := a + b + c;
END_PROGRAM
`;
    expect(run([...loaded].reverse(), program, "group_three_way")).toBe("4");
  });
});
