// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The defaults of STRUCT fields read from constants: elements, members, rows,
 * SIZEOF, REAL values, and names the field shares with what it reads.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const CONSTANTS = `TYPE Mode : (ea, eb := 5); END_TYPE
TYPE T1 : STRUCT a : LINT; END_STRUCT END_TYPE
TYPE T2 : STRUCT a : INT := 6; b : LINT; l : LREAL := 5; m : ARRAY[0..1, 0..1] OF INT := [[1, 2], [3, 4]]; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT
  K1 : INT := 7; KS : T2 := (a := 4); KD : T2; KA : ARRAY[0..5] OF INT := [1, 2(7), 3(8)];
  KC : ARRAY[0..1, 0..1] OF INT := [[1, 2], [3, 4]]; KR : ARRAY[0..1] OF REAL := [3, 7]; KB : ARRAY[0..1] OF INT := [30000, 7];
END_VAR
`;

/** Field declaration, the field's name, and its value. */
const FIELDS: Array<[string, number]> = [
  ["eb : INT := eb", 5],
  ["Mode : Mode := Mode.eb", 5],
  ["K1 : INT := K1", 7],
  ["T1 : UDINT := SIZEOF(T1)", 8],
  ["f1 : UDINT := SIZEOF(KS.a)", 2],
  ["f2 : INT := KS.a", 4],
  ["f3 : INT := KD.a", 6],
  ["f4 : INT := KA[2]", 7],
  ["f5 : INT := KA[5]", 8],
  ["f6 : INT := KC[1, 0]", 3],
  ["f7 : INT := KD.m[0, 1]", 2],
  ["f8 : LREAL := KR[0] / 2 * 10", 15],
  ["f9 : LREAL := KS.l / 2 * 10", 25],
  ["g1 : DINT := KB[0] + KB[0]", 60000],
];

const LIBRARY = `VAR_GLOBAL CONSTANT KC : ARRAY[0..1, 0..1] OF INT := [[1, 2], [3, 4]]; KX : INT := KC[1,0]; KZ : INT := KC[1,1] + 1; END_VAR
TYPE Mode : (ea, eb := 5); SL : STRUCT Mode : Mode := Mode.eb; END_STRUCT; END_TYPE
FUNCTION LF : INT LF := KX * 10 + KZ; END_FUNCTION
`;

describe.skipIf(!hasGpp)("constants in STRUCT defaults — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-structdef-"));
    pchPath = createPCH(tempDir);
  });

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const run = (
    name: string,
    source: string,
    count: number,
    options: Parameters<typeof compile>[1] = {},
  ): number[] => {
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN program;
  program.run();
  for (int i = 0; i < ${count}; ++i)
    std::cout << static_cast<int32_t>(program.R[i]) << " ";
  return 0;
}
`,
    });
    return output.trim().split(" ").map(Number);
  };

  it("takes their values", () => {
    const values = run(
      "values",
      `${CONSTANTS}TYPE SD : STRUCT ${FIELDS.map(([f]) => `${f};`).join(" ")} END_STRUCT END_TYPE
PROGRAM Main VAR r : ARRAY[0..${FIELDS.length - 1}] OF DINT; d : SD; END_VAR
${FIELDS.map(([f], at) => {
  const name = f.split(" ")[0]!;
  return `r[${at}] := ${f.includes("LREAL") ? `LREAL_TO_DINT(d.${name})` : `d.${name}`};`;
}).join("\n")}
END_PROGRAM
`,
      FIELDS.length,
    );
    expect(FIELDS.map(([f], at) => `${f}: ${values[at]}`)).toEqual(
      FIELDS.map(([f, value]) => `${f}: ${value}`),
    );
  });

  it("takes the constants of a library", () => {
    const built = compileStlib([{ fileName: "lb.st", source: LIBRARY }], {
      name: "Lb",
      version: "1.0.0",
      namespace: "lb",
      stNamespace: "Lb",
      features: FEATURES,
    });
    expect(built.errors.map((e) => e.message)).toEqual([]);
    const archive = loadStlibArchive(
      JSON.parse(JSON.stringify(built.archive)) as unknown,
    );
    expect(
      run(
        "library",
        `TYPE SD : STRUCT q : INT := KX; KZ : INT := Lb.KZ; END_STRUCT END_TYPE
PROGRAM Main VAR r : ARRAY[0..4] OF DINT; d : SD; l : SL; END_VAR
r[0] := d.q; r[1] := d.KZ; r[2] := LF(); r[3] := l.Mode; CASE 3 OF KX: r[4] := 1; END_CASE
END_PROGRAM
`,
        5,
        { libraries: [archive] },
      ),
    ).toEqual([3, 5, 35, 5, 1]);
  });

  it("takes a qualified list's constants for a field of the list's name", () => {
    expect(
      run(
        "list",
        `TYPE SD : STRUCT GVL : INT := GVL.GI; GI : INT := GVL.GK[2]; END_STRUCT END_TYPE
PROGRAM Main VAR r : ARRAY[0..1] OF DINT; d : SD; END_VAR r[0] := d.GVL; r[1] := d.GI; END_PROGRAM
`,
        2,
        {
          fileName: "Main.st",
          additionalSources: [
            {
              fileName: "GVL.st",
              globalListName: "GVL",
              source: `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT GK : ARRAY[1..3] OF INT := [7, 8, 9]; GI : INT := 2; END_VAR
`,
            },
          ],
        },
      ),
    ).toEqual([2, 8]);
  });
});

describe("refused defaults", () => {
  it.each([
    [
      "two constants that read each other",
      "VAR_GLOBAL CONSTANT KQ : SD; END_VAR",
      "a : INT := KQ.b; b : INT := KQ.a;",
    ],
    ["a structure into a single value", "", "a : INT := KS;"],
  ])("%s", (_name, globals, fields) => {
    const result = compile(
      `${CONSTANTS}${globals}
TYPE SD : STRUCT ${fields} END_STRUCT END_TYPE
PROGRAM Main VAR d : SD; END_VAR END_PROGRAM`,
      { features: FEATURES },
    );
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
