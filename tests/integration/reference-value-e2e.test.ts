// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of values reached through pointers and references: CHAR order, captured
 * outputs, REFERENCE TO and `q^` bound to a VAR_IN_OUT, members behind THIS.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SETS: Record<string, Partial<CompileOptions>> = {
  default: {},
  twincat3: { features: FEATURES },
  "iec-3": { dialect: "iec-3" },
};
const ALL = Object.keys(SETS);
const REFERENCES = ["default", "twincat3"];

const program = (vars: string, body: string): string =>
  `PROGRAM Main
VAR r : ARRAY[0..7] OF INT; ${vars} END_VAR
${body}
END_PROGRAM
`;

interface Case {
  name: string;
  sets: string[];
  source: string;
  expected: string;
  /** The messages of the warnings, when they matter. */
  warnings?: string[];
}

const CASES: Case[] = [
  {
    name: "p^ of a CHAR is ordered by its character code",
    sets: ALL,
    source: program(
      "a : CHAR := CHAR#'$80'; b : CHAR := 'a'; c : CHAR; p : REF_TO CHAR := REF(a); q : REF_TO CHAR := REF(b);",
      `c := MIN(p^, q^); r[0] := BOOL_TO_INT(c = b);
r[1] := BOOL_TO_INT(p^ < b) + 2 * BOOL_TO_INT((p^) < q^) + 4 * BOOL_TO_INT(b > p^);
r[2] := BOOL_TO_INT(p^ >= CHAR#'b') + 2 * BOOL_TO_INT(GT(p^, 'a')) + 4 * BOOL_TO_INT(LT(b, p^));
c := LIMIT('a', p^, 'z'); r[3] := BOOL_TO_INT(c = 'z');
c := MAX(p^, b); r[4] := BOOL_TO_INT(c = a);`,
    ),
    expected: "1 0 7 1 1 0 0 0",
  },
  {
    name: "a CHAR behind an alias, a member, an element, a global and THIS",
    sets: ALL,
    source: `TYPE AC : CHAR; END_TYPE
TYPE S : STRUCT p : REF_TO CHAR; END_STRUCT; END_TYPE
VAR_GLOBAL gc : CHAR := CHAR#'$80'; gp : REF_TO CHAR := REF(gc); END_VAR
FUNCTION F : INT VAR_INPUT p : REF_TO CHAR; b : CHAR; END_VAR
F := BOOL_TO_INT(p^ > b);
END_FUNCTION
FUNCTION_BLOCK G VAR p : REF_TO CHAR; b : CHAR := 'a'; END_VAR
METHOD PUBLIC M : INT VAR_INPUT x : REF_TO CHAR; END_VAR
p := x;
M := BOOL_TO_INT(THIS.p^ > THIS.b) + 2 * BOOL_TO_INT(MAX(THIS.p^, b) = p^);
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL gp : REF_TO CHAR; END_VAR
VAR r : ARRAY[0..7] OF INT; a : CHAR := CHAR#'$80'; b : CHAR := 'a'; g : G; s : S;
aa : ARRAY[0..1] OF REF_TO CHAR; ac : AC := CHAR#'$80'; ap : REF_TO AC; END_VAR
aa[1] := REF(a); ap := REF(ac); s.p := REF(a);
r[0] := F(REF(a), b); r[1] := g.M(REF(a));
r[2] := BOOL_TO_INT(aa[1]^ > b); r[3] := BOOL_TO_INT(ap^ > b);
r[4] := BOOL_TO_INT(s.p^ > b); r[5] := BOOL_TO_INT(gp^ > b);
END_PROGRAM
`,
    expected: "1 3 1 1 1 1 0 0",
  },
];

describe.skipIf(!hasGpp)("values reached through references", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-refvalue-"));
    pchPath = createPCH(tempDir);
  }, 120_000);

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(
    CASES.flatMap((c, i) =>
      c.sets.map((set) => ({ ...c, set, id: `ref_value_${i}_${set[0]}` })),
    ),
  )(
    "$name ($set)",
    ({ source, expected, set, id, warnings }) => {
      const result = compile(source, {
        headerFileName: "generated.hpp",
        ...SETS[set],
      });
      expect(result.errors.map((e) => e.message)).toEqual([]);
      if (warnings !== undefined) {
        expect(result.warnings.map((w) => w.message)).toEqual(warnings);
      }
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: id,
          extraFlags: ["-fsanitize=address,undefined"],
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 8; i++) std::cout << p.R[i].get() << (i < 7 ? " " : "");
}`,
        }),
      ).toBe(expected);
    },
    60_000,
  );
});
