// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Constants in the default of a STRUCT field compute as in a body: narrow integers in DINT.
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

const LIBRARY = `VAR_GLOBAL CONSTANT KU : USINT := 200; KI : INT := 20000; KD : DINT := 2000000000; KL : LINT := 5; END_VAR
TYPE LA_D : STRUCT a : INT := KU + KU; b : DINT := KI * 2; c : LINT := KI * KI; d : INT := KU * 3 - KU; e : REAL := KU + 1.5; f : INT := KU / 3; g : INT := KU MOD 7; h : INT := -KU; i : BOOL := KU > 100; j : LINT := KL * 3000000000; k : LINT := KU + 3000000000; l : DINT := KI + KU * KU; END_STRUCT END_TYPE
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..11] OF DINT; s : LA_D; j : LINT := KL * 3000000000; k : LINT := KU + 3000000000; END_VAR
r[0] := s.a; r[1] := s.b; r[2] := LINT_TO_DINT(s.c); r[3] := s.d; r[4] := REAL_TO_DINT(s.e * 2); r[5] := s.f; r[6] := s.g; r[7] := s.h; IF s.i THEN r[8] := 1; END_IF IF s.j = j THEN r[9] := 1; END_IF IF s.k = k THEN r[10] := 1; END_IF r[11] := s.l;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("arithmetic in a STRUCT field's default (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-kf-"));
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
        testName: `kf_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 12; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe(
        "400 40000 400000000 400 403 66 4 -200 1 1 1 60000",
      );
    },
    180_000,
  );
});
