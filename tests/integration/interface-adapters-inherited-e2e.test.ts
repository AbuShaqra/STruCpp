// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A block extending one that provides an interface with other types may implement an interface extending it.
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

const LIBRARY = `INTERFACE I1
PROPERTY PX : DINT
GET END_GET
SET END_SET
END_PROPERTY
METHOD M : DINT
VAR_INPUT a : DINT; END_VAR
END_METHOD
END_INTERFACE
INTERFACE I2 EXTENDS I1
END_INTERFACE
FUNCTION_BLOCK F0
METHOD M : DINT
VAR_INPUT a : INT; END_VAR
M := a + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK F1 EXTENDS F0 IMPLEMENTS I1
VAR x : INT := 5; END_VAR
PROPERTY PX : INT
GET
PX := x;
END_GET
SET
x := PX;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK F2 EXTENDS F1 IMPLEMENTS I2
END_FUNCTION_BLOCK
FUNCTION_BLOCK F3 EXTENDS F1 IMPLEMENTS I2
PROPERTY PX : INT
GET
PX := 77;
END_GET
SET
x := 1;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK F4 EXTENDS F1 IMPLEMENTS I2
PROPERTY PX : LINT
GET
PX := 77;
END_GET
SET
x := 1;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE Speed : INT; END_TYPE
INTERFACE IN
PROPERTY Speed : DINT
GET END_GET
SET END_SET
END_PROPERTY
METHOD M : DINT
VAR_INPUT Speed : DINT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK N0
METHOD M : DINT
VAR_INPUT Speed : Speed; END_VAR
M := Speed + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK N1 EXTENDS N0 IMPLEMENTS IN
VAR q : INT := 3; END_VAR
PROPERTY Speed : Speed
GET
Speed := q;
END_GET
SET
q := Speed;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..8] OF DINT; f : F2; g : F3; h : F4; n : N1; i : I1; j : I2; k : IN; END_VAR
i := f; j := f; r[0] := i.PX; j.PX := 9; r[1] := i.PX; r[2] := i.M(4); r[3] := j.M(5); i := g; r[4] := i.PX; i := h; r[5] := i.PX; r[6] := h.PX; k := n; k.Speed := 8; r[7] := n.Speed; r[8] := k.M(6);
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "adapters of inherited interface members (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ad-"));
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
          testName: `ad_${libraries.length}`,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 9; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe("5 9 5 6 77 5 77 8 7");
      },
      180_000,
    );
  },
);
