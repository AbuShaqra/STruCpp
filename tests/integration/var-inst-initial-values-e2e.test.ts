// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A VAR_INST initial value naming another VAR_INST of its METHOD, whatever the order.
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

const LIBRARY = `TYPE E : (V0, V1 := 5); S : STRUCT a : INT := 2; b : INT; END_STRUCT END_TYPE
VAR_GLOBAL gx : INT := 21; END_VAR
FUNCTION_BLOCK FO
VAR k : INT := 7; END_VAR
VAR CONSTANT kc : INT := 3; END_VAR
METHOD M : INT
VAR_INST n : INT := nn; nn : INT := 3; m2 : INT := 4; k : INT := kc + 1; s : S := (a := nn, b := n); a : ARRAY[0..1] OF INT := [nn, m2]; p : POINTER TO INT := ADR(nn); q : INT := V1; g : INT := gx; END_VAR
n := n + 1; M := n + m2 + k + s.a + s.b + a[1] + p^ + q + g;
END_METHOD
METHOD M2 : INT
VAR_INST n : INT := k; END_VAR
n := n + 1; M2 := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FO
METHOD M3 : INT
VAR_INST n : INT := k + 1; END_VAR
n := n + 1; M3 := n;
END_METHOD
END_FUNCTION_BLOCK
`;

interface Case {
  name: string;
  library: string;
  program: string;
  values: number;
  expected: string;
}

const CASES: readonly Case[] = [
  {
    name: "reads the VAR_INST members of the METHOD, a later one and one named as in another METHOD",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..6] OF DINT; f : FO; d : FD; END_VAR
r[0] := f.M(); r[1] := f.M(); r[2] := f.M2(); r[3] := f.M2(); r[4] := d.M3(); r[5] := d.M2(); r[6] := d.M();
END_PROGRAM
`,
    values: 7,
    expected: "51 52 8 9 9 8 51",
  },
];

describe.skipIf(!hasGpp)("VAR_INST initial values (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-table-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(
    CASES.flatMap((c, i) => [
      { ...c, id: `c${i}s`, where: "the sources" },
      { ...c, id: `c${i}l`, where: "a library" },
    ]),
  )(
    "$name, from $where",
    ({ library, program, values, expected, id, where }) => {
      const libraries: StlibArchive[] = [];
      if (where === "a library") {
        const built = compileStlib([{ fileName: "LA.st", source: library }], {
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
      const r = compile(libraries.length > 0 ? program : library + program, {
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
        testName: id,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${values}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe(expected);
    },
    180_000,
  );
});
