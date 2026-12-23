// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A TYPE that is an alias of another library's enumeration is that
 * enumeration: assigned, compared and used as a CASE selector and ARRAY bound.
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

const BASE = `TYPE LA_E : (A0, A1, A2, A3); END_TYPE
`;
const DERIVED = `TYPE LB_A : LA_E; END_TYPE
TYPE LB_B : LB_A; END_TYPE
FUNCTION LB_F : INT
VAR_INPUT e : LB_A := A2; END_VAR
CASE e OF A1: LB_F := 10; A2: LB_F := 20; END_CASE
END_FUNCTION
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; e : LB_A := A1; x : LA_E; y : LB_B; a : ARRAY[0..LA_E.A3] OF INT; END_VAR
r[0] := LB_F(e); r[1] := LB_F(); x := e; r[2] := x; y := A2; e := y; r[3] := LB_F(e);
IF x <> e THEN r[4] := 1; END_IF
r[5] := UPPER_BOUND(a, 1);
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "an alias of another library's enumeration (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ea-"));
      pchPath = createPCH(tempDir);
    }, 120_000);
    afterAll(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it.each(["the sources", "two libraries"])(
      "gives the same values from %s",
      (where) => {
        const libraries: StlibArchive[] = [];
        if (where === "two libraries") {
          for (const [name, source] of [
            ["LA", BASE],
            ["LB", DERIVED],
          ] as const) {
            const built = compileStlib([{ fileName: `${name}.st`, source }], {
              name,
              version: "1.0.0",
              namespace: name.toLowerCase(),
              features: FEATURES,
              dependencies: [...libraries],
            });
            expect(built.errors).toEqual([]);
            libraries.push(
              loadStlibArchive(
                JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
              ),
            );
          }
        }
        const source =
          libraries.length > 0 ? PROGRAM : BASE + DERIVED + PROGRAM;
        const r = compile(source, {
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
          testName: `ea_${libraries.length}`,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 6; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe("10 20 1 20 1 3");
      },
      180_000,
    );
  },
);
