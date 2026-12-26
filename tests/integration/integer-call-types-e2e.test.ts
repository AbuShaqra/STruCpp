// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: ADD, SUB, MUL, MOD, AND, OR and XOR of integers whose C++ types differ,
 * as a variable's and a computed operand's do: each call builds and gives what
 * the operator gives. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf-8",
  ),
) as DialectProfile;

const OPERATORS = {
  ADD: "+",
  SUB: "-",
  MUL: "*",
  MOD: "MOD",
  AND: "AND",
  OR: "OR",
  XOR: "XOR",
};

describe.skipIf(!hasGpp)("integer calls with computed operands", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-int-calls-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    type: string,
    pairs: readonly (readonly [string, string])[],
    twincat: boolean,
  ): string[] => {
    const body = pairs
      .map(
        ([call, operator], i) => `r[${i}] := ${call}; o[${i}] := ${operator};`,
      )
      .join("\n");
    const result = compile(
      `PROGRAM Main
VAR x : ${type} := 200; i : INT := 3; j : DINT := 5; r, o : ARRAY[0..${pairs.length}] OF LINT; END_VAR
${body}
END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        ...(twincat ? { dialectIO: nodeDialectIO, dialect: TWINCAT } : {}),
      },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `calls_${type}_${twincat ? "t" : "d"}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int k = 0; k < ${pairs.length}; k++)
    std::cout << (long long)p.R[k] << " " << (long long)p.O[k] << "\\n";
}`,
    });
    return out
      .trim()
      .split(/\r?\n/)
      .map((line, k) => {
        const [call, operator] = line.trim().split(" ");
        return call === operator
          ? "same"
          : `${pairs[k]![0]}: ${call}, not ${operator}`;
      });
  };

  /** Every operator over pairs of operands whose result is not negative. */
  const pairs = (operands: readonly string[]): [string, string][] => [
    ...Object.entries(OPERATORS).flatMap(([name, operator]) =>
      operands.flatMap((a, at) =>
        operands
          .slice(name === "SUB" ? at : 0)
          .map((b): [string, string] => [
            `${name}(${a}, ${b})`,
            `(${a}) ${operator} (${b})`,
          ]),
      ),
    ),
    ["ADD(x * 2, x / 2, x + 1)", "(x * 2) + (x / 2) + (x + 1)"],
    ["ADD(x + 1, ADD(x / 2, x * 2))", "(x + 1) + ((x / 2) + (x * 2))"],
  ];

  it.each([
    ["UDINT", false],
    ["UDINT", true],
    ["DINT", false],
    ["DWORD", false],
    ["UINT", true],
    ["WORD", true],
  ] as const)(
    "give what the operators give: %s, TwinCAT %s",
    (type, twincat) => {
      // From the largest to the smallest
      const operands = twincat
        ? ["x * 2", "x + 1", "x / 2"]
        : ["x * i", "x * 2", "x + 1", "x / 2"];
      const all = pairs(operands);
      expect(run(type, all, twincat)).toEqual(all.map(() => "same"));
    },
  );

  it("takes a variable beside a product of mixed signs", () => {
    expect(
      run(
        "UDINT",
        [
          ["ADD(x, x * i)", "800"],
          ["ADD(x + j, x)", "405"],
          ["MUL(ADD(x, x * i), x + 1)", "160800"],
          ["MOD(x * i, x - i)", "9"],
        ],
        false,
      ),
    ).toEqual(["same", "same", "same", "same"]);
  });
});
