// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The condition of `b S= x` and `b R= x`: every operator in it is computed before the set or the reset. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const VARIABLES = `n : INT := 7; z : INT; x : BOOL := TRUE; y : BOOL; t : TIME := T#5s; e : E1 := EB;
sx : STRING := 'b'; w : WORD := 8; lr : LREAL := 0.5;`;

/** A condition and its value. */
const CONDITIONS: [string, boolean][] = [
  ["n > 30", false],
  ["n < 30", true],
  ["z >= 1", false],
  ["z <= 1", true],
  ["n = 7", true],
  ["n <> 7", false],
  ["n + 1 > 30", false],
  ["x AND y", false],
  ["x OR y", true],
  ["x XOR y", true],
  ["y OR n > 3", true],
  ["n > 30 OR z = 1", false],
  ["NOT x AND y", false],
  ["NOT y", true],
  ["(n > 30)", false],
  ["t < T#1s", false],
  ["t > T#1s", true],
  ["e = EA", false],
  ["sx = 'b'", true],
  ["lr > 0.7", false],
  ["w.3", true],
];

describe.skipIf(!hasGpp)("The condition of S= and R=", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-reset-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  for (const [name, features] of [
    ["the default set", undefined],
    ["the TwinCAT set", FEATURES],
  ] as const) {
    it(`is computed whole in ${name}`, () => {
      const lines = CONDITIONS.flatMap(([c], i) => [
        `rs[${i}] := TRUE; rs[${i}] R= ${c}; q[${i}] S= ${c};`,
        `v.b := TRUE; v.b R= ${c}; m[${i}] := v.b;`,
        `k := 8; k.3 R= ${c}; bits[${i}] := k.3;`,
      ]);
      const result = compile(
        `TYPE E1 : (EA, EB); END_TYPE
TYPE S1 : STRUCT b : BOOL; END_STRUCT END_TYPE
PROGRAM Main
VAR ${VARIABLES} v : S1; k : WORD; rs, q, m, bits : ARRAY[0..${CONDITIONS.length - 1}] OF BOOL; END_VAR
${lines.join("\n")}
END_PROGRAM
`,
        features === undefined ? {} : { features },
      );
      expect(result.errors).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `reset_${features === undefined ? "d" : "t"}`,
        mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run();
for (int i = 0; i < ${CONDITIONS.length}; i++) std::cout << p.RS[i] << p.Q[i] << p.M[i] << p.BITS[i] << "\\n"; }`,
      });
      const got = out.trim().split(/\r?\n/);
      expect(CONDITIONS.map(([c], i) => `${c}: ${got[i]}`)).toEqual(
        CONDITIONS.map(([c, on]) => `${c}: ${on ? "0100" : "1011"}`),
      );
    });
  }
});
