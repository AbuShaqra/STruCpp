// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Initial values reading variables declared later: METHOD parameters of the same name, reference targets, pointers to pointers, accessors with variables.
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

const LIBRARY = `FUNCTION_BLOCK FA
VAR PUBLIC
a : INT := Dbl(4); b : INT := a + 1;
rr : REFERENCE TO INT := arr[i]; arr : ARRAY[0..2] OF INT := [1,2,3]; i : INT := 2;
q1 : INT := Q; e : INT := 7;
x : INT := pp^^; pp : POINTER TO POINTER TO INT := ADR(p); p : POINTER TO INT := ADR(y); y : INT := z; z : INT := 5;
w : INT := rp^; rp : REFERENCE TO POINTER TO INT := pt; pt : POINTER TO INT := ADR(u); u : INT := z + 1;
h : INT := Loc(); g : INT := h + 2;
r2 : REFERENCE TO INT := pk^; pk : POINTER TO INT := ADR(kk); kk : INT := 44;
END_VAR
METHOD Dbl : INT
VAR_INPUT b : INT; END_VAR
Dbl := b * 2;
END_METHOD
METHOD Loc : INT
VAR g : INT := 3; END_VAR
Loc := g * e;
END_METHOD
PROPERTY Q : INT
GET
VAR c : INT := 3; END_VAR
Q := e * c;
END_GET
END_PROPERTY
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
    name: "in a FUNCTION_BLOCK",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..8] OF DINT; f : FA; END_VAR
r[0] := f.a; r[1] := f.b; r[2] := f.rr; r[3] := f.q1; r[4] := f.x; r[5] := f.w; r[6] := f.h; r[7] := f.g; r[8] := f.r2;
END_PROGRAM
`,
    values: 9,
    expected: "8 9 3 21 5 6 21 23 44",
  },
  {
    name: "in a PROGRAM",
    library: LIBRARY,
    program: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; rr : REFERENCE TO INT := a[i]; a : ARRAY[0..2] OF INT := [1,2,3]; i : INT := 2; x : INT := pp^^; pp : POINTER TO POINTER TO INT := ADR(p); p : POINTER TO INT := ADR(y); y : INT := z; z : INT := 5; END_VAR
r[0] := rr; r[1] := x;
END_PROGRAM
`,
    values: 2,
    expected: "3 5",
  },
];

describe.skipIf(!hasGpp)("What initial values read (g++)", () => {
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
