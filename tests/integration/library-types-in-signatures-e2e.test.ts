// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A library's STRUCT or enumeration named with and without its namespace in the METHODs of a block and its INTERFACE, and members of a result of such a STRUCT.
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
    name: "named otherwise than in the INTERFACE",
    libraries: {
      LA: `TYPE E_S : (sA := 3, sB, sC); END_TYPE
TYPE ST_O : STRUCT k : INT := 1; END_STRUCT END_TYPE
`,
      LB: `INTERFACE I_Q
METHOD M : LA.ST_O
VAR_INPUT e : E_S; o : LA.ST_O; END_VAR
END_METHOD
METHOD N : INT
VAR_IN_OUT o : ST_O; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FQ IMPLEMENTS I_Q
VAR v : INT; END_VAR
METHOD M : ST_O
VAR_INPUT e : LA.E_S; o : ST_O; END_VAR
M.k := o.k + e;
END_METHOD
METHOD N : INT
VAR_IN_OUT o : LA.ST_O; END_VAR
o.k := o.k + 1; N := o.k;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FQ2 EXTENDS FQ
METHOD M : LA.ST_O
VAR_INPUT e : E_S; o : LA.ST_O; END_VAR
M.k := 50;
END_METHOD
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : FQ; g : FQ2; i : I_Q; o : LA.ST_O; END_VAR
i := f; o := i.M(LA.E_S.sB, o); r[0] := o.k; r[1] := i.N(o); r[2] := o.k; i := g; o := i.M(LA.E_S.sA, o); r[3] := o.k;
END_PROGRAM
`,
    expected: "5 6 6 50",
  },
  {
    name: "stored into member by member as a result",
    libraries: {
      LA: `TYPE E_S : (sA := 3, sB, sC); END_TYPE
TYPE ST_O : STRUCT k : INT := 1; END_STRUCT END_TYPE
`,
      LB: `FUNCTION_BLOCK FR
METHOD M : ST_O
VAR_INPUT i : INT; END_VAR
M.k := i;
M.k := M.k + 1;
END_METHOD
METHOD E : E_S
E := sC;
END_METHOD
END_FUNCTION_BLOCK
`,
    },
    program: `FUNCTION_BLOCK FO EXTENDS FR
METHOD M : ST_O
VAR_INPUT i : INT; END_VAR
M := SUPER^.M(i); M.k := M.k * 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; f : FR; g : FO; o : ST_O; END_VAR
o := f.M(4); r[0] := o.k; o := g.M(4); r[1] := o.k; r[2] := f.E();
END_PROGRAM
`,
    expected: "5 10 5",
  },
];

describe.skipIf(!hasGpp)("Library types in METHOD signatures (g++)", () => {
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
