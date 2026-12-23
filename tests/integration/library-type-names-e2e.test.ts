// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A library type has one identity under its declared and emitted name, and an enumeration value may be written through the library's namespace.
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
    name: "a STRUCT of two libraries",
    libraries: {
      LA: `TYPE E_S : (sA := 3, sB, sC); END_TYPE
TYPE ST_O : STRUCT k : INT := 1; END_STRUCT END_TYPE
FUNCTION_BLOCK FP
VAR_INPUT o : ST_O; e : E_S := sB; END_VAR
VAR_OUTPUT x : INT; END_VAR
x := o.k * 10 + e;
END_FUNCTION_BLOCK
`,
      LB: `TYPE ST_O : STRUCT k : INT := 2; b : BOOL; END_STRUCT END_TYPE
FUNCTION_BLOCK FP
VAR_INPUT o : ST_O; END_VAR
VAR_OUTPUT x : INT; act : INT; END_VAR
x := o.k * 100; act := 7;
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; o : ST_O; f : FP; g : LA.FP; END_VAR
f(o := o); r[0] := f.x;  g(); r[2] := g.x; r[3] := o.k;
END_PROGRAM
`,
    expected: "14 0 14 1",
  },
  {
    name: "an enumeration value through the namespace",
    libraries: {
      LA: `TYPE E_S : (sA := 3, sB, sC); END_TYPE
{attribute 'qualified_only'}
TYPE E_Q : (qA := 3, qB, qC); END_TYPE
FUNCTION_BLOCK FX
VAR_OUTPUT x : INT; END_VAR
x := x + 1;
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; e : LA.E_S; b : BOOL; f : FX; END_VAR
e := LA.sB; r[0] := e; b := e = LA.sB OR e = LA.sA; r[1] := SEL(b, 1, 2); CASE e OF LA.sB: r[2] := 7; END_CASE f();
END_PROGRAM
`,
    expected: "4 2 7",
  },
  {
    name: "an enumeration of two libraries",
    libraries: {
      LA: `TYPE E_S : (sA := 3, sB, sC); END_TYPE
`,
      LB: `TYPE E_S : (sA := 5, sB, sC, sD); END_TYPE
TYPE E_T : (tA := 8, tB); END_TYPE
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; e : E_S; f : LB.E_S; b : BOOL; END_VAR
e := sB; r[0] := e; f := LB.sB; r[1] := f; f := LB.E_S.sD; r[2] := f; r[3] := tB; b := e = sB; r[4] := SEL(b, 0, 1); b := f = LB.sD; r[5] := SEL(b, 0, 1);
END_PROGRAM
`,
    expected: "4 6 8 9 1 1",
  },
  {
    name: "the program's values over a library's",
    libraries: {
      LA: `TYPE E_S : (sA := 3, sB, sC); END_TYPE
`,
    },
    program: `TYPE E_O : (sA := 20, sB); END_TYPE
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; o : E_O; l : LA.E_S; END_VAR
o := sB; r[0] := o; r[1] := sA; l := LA.sB; r[2] := l; l := sC; r[3] := l;
END_PROGRAM
`,
    expected: "21 20 4 5",
  },
];

describe.skipIf(!hasGpp)(
  "Types two libraries or the program declare (g++)",
  () => {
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
  },
);
