// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Pointer members behind a returned pointer are stored and subtracted; inherited members are bound and range-checked as own ones.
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

const LIBRARY = `TYPE S : STRUCT p : POINTER TO INT; k : INT; pa : ARRAY[0..1] OF POINTER TO INT; END_STRUCT END_TYPE
VAR_GLOBAL gn : INT; END_VAR
FUNCTION LA_Nx : INT
gn := gn + 1; LA_Nx := gn;
END_FUNCTION
FUNCTION_BLOCK LA_F
VAR s : S; END_VAR
METHOD G : POINTER TO S
G := ADR(s);
END_METHOD
PROPERTY Q : POINTER TO S
GET
Q := ADR(s);
END_GET
END_PROPERTY
METHOD Own
THIS^.G()^.k := 1; THIS^.G()^.p := ADR(s.k); THIS^.G()^.k := THIS^.G()^.p^ + 1;
END_METHOD
END_FUNCTION_BLOCK
TYPE Tq : INT; Sr : INT(0..9); END_TYPE
FUNCTION_BLOCK LA_B1
VAR x : Tq := 3; sr : Sr := 2; a : ARRAY[0..1] OF Tq; rr : REFERENCE TO Tq; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_B2 EXTENDS LA_B1
METHOD W : INT
VAR_INPUT i : INT; END_VAR
rr REF= x; rr := rr + 1; rr REF= a[1]; rr := 5; sr := i; W := x + a[1] + sr;
END_METHOD
END_FUNCTION_BLOCK
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..6] OF DINT; f : LA_F; h : LA_B2; a : ARRAY[0..3] OF INT; p : POINTER TO INT; j : INT := 7; END_VAR
f.G()^.p := ADR(a[2]); p := ADR(a[0]); r[0] := f.G()^.p - p; r[1] := p - f.Q^.p; r[2] := f.G()^.p - ADR(a[1]); f.Q^.p := ADR(j); r[3] := f.Q^.p^; f.Q^.pa[1] := ADR(j); r[4] := f.G()^.pa[1]^; f.Own(); r[5] := f.Q^.k; r[6] := h.W(2);
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "pointers behind returned pointers and PROPERTYs (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-pt-"));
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
          testName: `pt_${libraries.length}`,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 7; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe("4 -4 2 7 7 2 11");
      },
      180_000,
    );
  },
);
