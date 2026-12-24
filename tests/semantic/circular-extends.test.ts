// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A FUNCTION_BLOCK or INTERFACE that extends itself is refused, in every dialect. */
import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const TWINCAT = (
  JSON.parse(
    readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const PROGRAM = "PROGRAM Main VAR v : C; END_VAR v(); END_PROGRAM\n";
const CASES: Array<[string, string, string[]]> = [
  [
    "a block and one derived from it",
    "FUNCTION_BLOCK A EXTENDS A END_FUNCTION_BLOCK FUNCTION_BLOCK C EXTENDS A END_FUNCTION_BLOCK\n",
    ["Circular EXTENDS in FUNCTION_BLOCK 'A': A EXTENDS A"],
  ],
  [
    "two blocks",
    "FUNCTION_BLOCK A EXTENDS B END_FUNCTION_BLOCK FUNCTION_BLOCK B EXTENDS A END_FUNCTION_BLOCK FUNCTION_BLOCK C EXTENDS B END_FUNCTION_BLOCK\n",
    [
      "Circular EXTENDS in FUNCTION_BLOCK 'A': A EXTENDS B EXTENDS A",
      "Circular EXTENDS in FUNCTION_BLOCK 'B': B EXTENDS A EXTENDS B",
    ],
  ],
  [
    "interfaces, one of two bases",
    "INTERFACE Z END_INTERFACE INTERFACE I EXTENDS Z, J END_INTERFACE INTERFACE J EXTENDS I END_INTERFACE FUNCTION_BLOCK C IMPLEMENTS J END_FUNCTION_BLOCK\n",
    [
      "Circular EXTENDS in INTERFACE 'I': I EXTENDS J EXTENDS I",
      "Circular EXTENDS in INTERFACE 'J': J EXTENDS I EXTENDS J",
    ],
  ],
];

describe("circular EXTENDS", () => {
  for (const [dialect, options] of [
    ["TwinCAT", { features: TWINCAT }],
    ["iec-3", { dialect: "iec-3" }],
  ] as const) {
    it.each(CASES)(`${dialect}: %s`, (_title, source, expected) => {
      const result = compile(source + PROGRAM, options);
      expect(result.success).toBe(false);
      expect(result.errors.map((e) => e.message)).toEqual(expected);
    });
  }

  it("a chain that reaches one base twice is none", () => {
    const result = compile(
      "INTERFACE Z END_INTERFACE INTERFACE I EXTENDS Z END_INTERFACE INTERFACE J EXTENDS I, Z END_INTERFACE FUNCTION_BLOCK C IMPLEMENTS J END_FUNCTION_BLOCK\n" +
        PROGRAM,
      { dialect: "iec-3" },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
  });
});
