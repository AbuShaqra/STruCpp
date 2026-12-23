// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * In its block a PROPERTY hides the enumeration value, type or global of its name.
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

const LIBRARY = `TYPE LA_E0 : (A0, A1, A2, A3); END_TYPE
TYPE LA_T : INT; END_TYPE
VAR_GLOBAL LA_G : REAL := 2.5; END_VAR
FUNCTION_BLOCK LA_P
VAR _v : INT := 7; _e : LA_E0 := A2; END_VAR
METHOD T : INT
T := A1;
END_METHOD
METHOD W : INT
A1 := A1 + 4; W := A1 * 2;
IF A1 = 11 THEN W := W + 100; END_IF
END_METHOD
METHOD Ev : INT
Ev := A3; IF A3 = LA_E0.A2 THEN Ev := Ev + 10; END_IF
A3 := LA_E0.A3; Ev := Ev * 10 + A3;
END_METHOD
METHOD Ty : INT
Ty := LA_T + LA_G / 3 * 3;
END_METHOD
PROPERTY A1 : INT
GET
A1 := _v;
END_GET
SET
_v := A1;
END_SET
END_PROPERTY
PROPERTY A3 : LA_E0
GET
A3 := _e;
END_GET
SET
_e := A3;
END_SET
END_PROPERTY
PROPERTY LA_T : INT
GET
LA_T := 3;
END_GET
END_PROPERTY
PROPERTY LA_G : INT
GET
LA_G := 4;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_Q EXTENDS LA_P
METHOD U : INT
U := A1 + 1;
END_METHOD
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; f : LA_P; q : LA_Q; END_VAR
r[0] := f.T(); f.A1 := 9; r[1] := f.T(); r[2] := f.A1; r[3] := f.W(); r[4] := f.Ev(); r[5] := f.Ty(); r[6] := q.U(); r[7] := f.A3;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "a PROPERTY named as an enumeration value, a type or a global (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-p-"));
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
          testName: `p_${libraries.length}`,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 8; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe("7 9 9 26 123 6 8 3");
      },
      180_000,
    );
  },
);
