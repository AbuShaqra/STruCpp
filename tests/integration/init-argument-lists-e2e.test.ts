// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Init argument lists for each element of an array of FB instances (feature fb_init), in a PROGRAM, a block, a global and a library, one list on a single instance included.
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

interface Case {
  name: string;
  libraries: Record<string, string>;
  program: string;
  expected: string;
}

const CASES: Case[] = [
  {
    name: "each element gets its own list",
    libraries: {
      LA: `VAR_GLOBAL g : INT := 5; END_VAR
FUNCTION Dbl : INT
VAR_INPUT i : INT; END_VAR
Dbl := i * 2;
END_FUNCTION
FUNCTION_BLOCK FA
VAR a : INT; b : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; ia : INT; ib : INT; END_VAR
a := ia; b := ib;
END_METHOD
METHOD S : INT
S := a * 10 + b;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR k : INT := 6; m : ARRAY[1..2] OF FA[(1, 2), (k, 4)]; END_VAR
METHOD T : INT
VAR_INPUT i : INT; END_VAR
T := m[i].S();
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL ga : ARRAY[0..1] OF FA[(ia := 7, ib := 1), (ib := 3, ia := Dbl(4))]; END_VAR
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; v : ARRAY[0..1] OF FA[(1, 2), (3, 4)]; h : FH; w : ARRAY[0..1, 0..1] OF FA[(1, 0), (2, 0), (3, 0), (g, 1)]; o : FA[(2, 2)]; END_VAR
r[0] := v[0].S(); r[1] := v[1].S(); r[2] := h.T(1); r[3] := h.T(2); r[4] := ga[0].S(); r[5] := ga[1].S(); r[6] := w[1, 0].S() + w[1, 1].S(); r[7] := o.S();
END_PROGRAM
`,
    expected: "12 34 12 64 71 83 81 22",
  },
];

describe.skipIf(!hasGpp)("Init arguments of each array element (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-table-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(CASES.map((c, i) => ({ ...c, id: `c${i}` })))(
    "$name",
    ({ libraries, program, expected, id }) => {
      const archives: StlibArchive[] = [];
      for (const [name, source] of Object.entries(libraries)) {
        const built = compileStlib([{ fileName: `${name}.st`, source }], {
          name,
          version: "1.0.0",
          namespace: name.toLowerCase(),
          stNamespace: name,
          features: FEATURES,
          dependencies: [...archives],
        });
        expect(built.errors).toEqual([]);
        archives.push(
          loadStlibArchive(
            JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
          ),
        );
      }
      const r = compile(program, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        libraries: archives,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: id,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${expected.split(" ").length}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe(expected);
    },
    180_000,
  );
});
