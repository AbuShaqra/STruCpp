// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: memory reached through pointers. A BOOL laid over any byte, the size of
 * a `__NEW` block, null addresses of the memory functions and the address of
 * an ARRAY[*] parameter, compiled with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../dialects/twincat3.json"),
    "utf8",
  ),
) as { features: string[] };

const SETS: ReadonlyArray<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["TwinCAT", { features: TWINCAT.features.map((f) => `+${f}`) }],
];

describe.skipIf(!hasGpp)("memory reached through pointers — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ptrmem-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The values of `names` after one run of PROGRAM Main. */
  function run(
    source: string,
    names: string[],
    options: Partial<CompileOptions> = {},
  ): string {
    const result = compile(source, {
      ...options,
      headerFileName: "generated.hpp",
    });
    expect(result.errors).toEqual([]);
    const shown = names
      .map((n) => `std::cout << +p.${n.toUpperCase()}.get() << " ";`)
      .join("\n    ");
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `ptrmem_${count++}`,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    ${shown}
    return 0;
}
`,
    });
  }

  describe("MEMCPY of a null address", () => {
    for (const [set, options] of SETS) {
      it(`copies nothing, as MEMMOVE does (${set})`, () => {
        const stdout = run(
          `PROGRAM Main
VAR p : POINTER TO DINT; a : DINT := 7; b : DINT; u : ULINT; r : INT; END_VAR
MEMCPY(p, ADR(a), 4);
MEMCPY(ADR(a), p, 4);
MEMCPY(p, ADR(a), 0);
MEMCPY(u, u, 4);
MEMCPY(ADR(b), ADR(a), 0); r := DINT_TO_INT(b);
MEMCPY(ADR(b), ADR(a), 4);
END_PROGRAM`,
          ["a", "b", "r"],
          options,
        );
        expect(stdout).toBe("7 7 0");
      });
    }
  });

  //CASES
});
