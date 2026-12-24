// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Values that were lost or failed in g++: an IL call whose result is dropped,
 * ends of a FOR loop, powers of integers, constants past DINT in a standard
 * function, and the address of an unbound REFERENCE TO.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions, CompileResult } from "../../src/types.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const DIALECTS: ReadonlyArray<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", { features: TWINCAT }],
];

function library(source: string): StlibArchive {
  const built = compileStlib([{ fileName: "LA.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
}

function build(
  source: string,
  options: Partial<CompileOptions> = {},
): CompileResult {
  return compile(source, { headerFileName: "generated.hpp", ...options });
}

const errorsOf = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] => build(source, options).errors.map((e) => e.message);

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} r : ARRAY[0..9] OF DINT; END_VAR\n${body}\nEND_PROGRAM\n`;

interface Case {
  name: string;
  /** Compiled with the program, and once more as a library of its own. */
  shared?: string;
  program: string;
  expected: string;
  /** Profiles it runs under; all of DIALECTS by default. */
  only?: string[];
}

const CASES: Case[] = [
  {
    name: "an IL call whose result is dropped",
    shared: `VAR_GLOBAL g : DINT; END_VAR
FUNCTION F : INT VAR_INPUT a : INT; END_VAR VAR_EXTERNAL g : DINT; END_VAR
g := g * 10 + a; F := a + 1;
END_FUNCTION
FUNCTION_BLOCK Cnt VAR_EXTERNAL g : DINT; END_VAR g := g * 10 + 9; END_FUNCTION_BLOCK
FUNCTION_BLOCK Straight
VAR_OUTPUT o : DINT; p : INT; END_VAR
VAR c : Cnt; END_VAR
VAR_EXTERNAL g : DINT; END_VAR
LD 7
F
CAL c
LD g
ST o
LD 1
F
F
ADD( 3
F
)
LD 2
F
ST p
LDN TRUE
END_FUNCTION_BLOCK
FUNCTION_BLOCK Jumps
VAR_INPUT x : INT; END_VAR
VAR_EXTERNAL g : DINT; END_VAR
LD 4
F
LD x
GT 0
JMPC Over
LD 5
F
JMP Done
Over: LD 6
F
Done: LD 8
F
END_FUNCTION_BLOCK
`,
    program: `PROGRAM Main
VAR_EXTERNAL g : DINT; END_VAR
VAR s : Straight; j : Jumps; r : ARRAY[0..9] OF DINT; END_VAR
s(); r[0] := s.o; r[1] := s.p; r[2] := g; g := 0;
j(x := 1); r[3] := g; g := 0; j(x := 0); r[4] := g;
END_PROGRAM
`,
    expected: "79 3 791232 468 458",
  },
  {
    name: "a FOR end of 2**63 and above",
    shared: `FUNCTION F : INT
VAR u : ULINT; n : INT; END_VAR
FOR u := 0 TO 18446744073709551615 DO n := n + 1; IF n = 3 THEN EXIT; END_IF; END_FOR;
F := n;
END_FUNCTION
`,
    program: main(
      "u : ULINT;",
      `r[0] := F();
FOR u := 0 TO 9223372036854775808 DO r[1] := r[1] + 1; IF r[1] = 4 THEN EXIT; END_IF; END_FOR;
FOR u := 0 TO 9223372036854775807 + 1 DO r[2] := r[2] + 1; IF r[2] = 4 THEN EXIT; END_IF; END_FOR;
FOR u := 9223372036854775806 TO 9223372036854775810 DO r[3] := r[3] + 1; END_FOR;
FOR u := 18446744073709551615 TO 18446744073709551612 BY -1 DO r[4] := r[4] + 1; END_FOR;
FOR u := 3 TO 0 BY -1 DO r[5] := r[5] + 1; IF r[5] = 4 THEN EXIT; END_IF; END_FOR;
`,
    ),
    expected: "3 4 4 5 4 4",
  },
  {
    name: "a FOR end of 2**63 and above for an LWORD",
    program: main(
      "w : LWORD;",
      `FOR w := 0 TO 18446744073709551615 DO r[0] := r[0] + 1; IF r[0] = 4 THEN EXIT; END_IF; END_FOR;
FOR w := 0 TO 16#8000_0000_0000_0000 DO r[1] := r[1] + 1; IF r[1] = 4 THEN EXIT; END_IF; END_FOR;`,
    ),
    expected: "4 4",
    only: ["default", "TwinCAT"],
  },
  {
    name: "a comparison or a logic operation as the end of a FOR",
    program: main(
      "i, n : INT := 1; b : BOOL; w : WORD; six : WORD := 6; three : WORD := 3;",
      `FOR i := 0 TO n = 1 DO r[0] := r[0] + 1; END_FOR;
FOR i := 0 TO n = 0 DO r[1] := r[1] + 1; END_FOR;
FOR i := 1 TO n > 1 BY -1 DO r[2] := r[2] + 1; END_FOR;
FOR i := 0 TO (n = 1) OR b DO r[3] := r[3] + 1; END_FOR;
FOR w := 0 TO six AND three DO r[4] := r[4] + 1; END_FOR;
FOR w := 0 TO six XOR three DO r[5] := r[5] + 1; END_FOR;
FOR w := 0 TO six OR three BY 2 DO r[6] := r[6] + 1; END_FOR;`,
    ),
    expected: "2 1 2 2 3 6 4",
    only: ["default", "TwinCAT"],
  },
];

describe.skipIf(!hasGpp)("Powers, loop ends and addresses (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-powers-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** What the first elements of `r` of PROGRAM Main hold after a cycle. */
  const run = (r: CompileResult, testName: string, count: number): string => {
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << p.R[i].get() << " ";
}
`,
    }).trim();
  };

  describe.each(CASES.map((c, i) => ({ ...c, id: `c${i}` })))(
    "$name",
    ({ shared = "", program, expected, only, id }) => {
      const count = expected.split(" ").length;
      const profiles = DIALECTS.filter(([d]) => only?.includes(d) ?? true);
      it.each(profiles)(
        "under %s",
        (dialect, options) => {
          const r = build(shared + program, options);
          expect(run(r, `${id}${dialect.replace("-", "")}`, count)).toBe(
            expected,
          );
        },
        60_000,
      );
      it.skipIf(shared === "")(
        "from a library",
        () => {
          const r = build(program, { libraries: [library(shared)] });
          expect(run(r, `${id}l`, count)).toBe(expected);
        },
        60_000,
      );
    },
  );
});
