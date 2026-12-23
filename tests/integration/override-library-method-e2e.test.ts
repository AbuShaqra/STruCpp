// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A METHOD marked OVERRIDE in a block extending a library's block is checked against the library's METHOD.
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

const LIBRARY = `FUNCTION_BLOCK LA_B
METHOD N : INT
N := 1;
END_METHOD
METHOD K : INT
VAR_INPUT i : INT; END_VAR
K := i;
END_METHOD
END_FUNCTION_BLOCK
`;
const PROGRAM = `FUNCTION_BLOCK FD EXTENDS LA_B
METHOD OVERRIDE N : INT
N := 2;
END_METHOD
METHOD OVERRIDE K : INT
VAR_INPUT i : INT; END_VAR
K := SUPER^.K(i) + 10;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FD; END_VAR
r[0] := f.N(); r[1] := f.K(3);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("OVERRIDE of a library block's METHOD (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-o-"));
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
        testName: `o_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 2; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("2 13");
    },
    180_000,
  );

  it("refuses another signature and a METHOD the library does not have", () => {
    const built = compileStlib([{ fileName: "LA.st", source: LIBRARY }], {
      name: "LA",
      version: "1.0.0",
      namespace: "la",
      features: FEATURES,
    });
    const r = compile(
      `FUNCTION_BLOCK FD EXTENDS LA_B
METHOD OVERRIDE K : INT
VAR_INPUT i : LREAL; END_VAR
K := 1;
END_METHOD
METHOD OVERRIDE Q : INT
Q := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FD; END_VAR
f();
END_PROGRAM
`,
      { features: FEATURES, libraries: [built.archive] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Method 'K' in 'FD' has different signature than parent method in 'LA_B'. Expected: (INT) : INT, got: (LREAL) : INT.",
      "Method 'Q' in 'FD' is marked OVERRIDE but no method 'Q' exists in parent 'LA_B'.",
    ]);
  });
});
