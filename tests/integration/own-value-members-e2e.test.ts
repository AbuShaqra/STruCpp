// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A getter and a setter store into members, elements and bits of the PROPERTY's own value.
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

const LIBRARY = `TYPE LA_T : STRUCT a : INT; z : INT; END_STRUCT END_TYPE
TYPE LA_AR : ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK LA_B
VAR t : LA_T; END_VAR
PROPERTY PG : LA_T
GET
PG := t; PG.a := 3; PG.z := PG.a + 1;
END_GET
SET
PG.z := PG.z + 1; t := PG;
END_SET
END_PROPERTY
PROPERTY PA : LA_AR
GET
PA[0] := 5; PA[1] := PA[0] + 1;
END_GET
END_PROPERTY
PROPERTY PW : WORD
GET
PW.3 := TRUE;
END_GET
END_PROPERTY
METHOD TZ : INT
TZ := t.z;
END_METHOD
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; s : LA_T; f : LA_B; q : LA_AR; END_VAR
s := f.PG; r[0] := s.a; r[1] := s.z; s.z := 20; f.PG := s; r[2] := f.TZ(); q := f.PA; r[3] := q[0]; r[4] := q[1]; r[5] := f.PW;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "members of a PROPERTY's own value in its accessors (g++)",
  () => {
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
  for (int i = 0; i < 6; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe("3 4 21 5 6 8");
      },
      180_000,
    );
  },
);
