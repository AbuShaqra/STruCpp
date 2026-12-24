// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * no_positional_block_arguments: `fb(4)` is IEC 61131-3 and refused in the
 * TwinCAT set, which names the input to write.
 */
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;

const DECLARATIONS = `FUNCTION_BLOCK B
VAR_INPUT i, j : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT x : INT; END_VAR M := x; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR_INPUT k : INT; END_VAR
END_FUNCTION_BLOCK
TYPE S : STRUCT c : B; END_STRUCT END_TYPE
FUNCTION F : INT VAR_INPUT x : INT; END_VAR F := x; END_FUNCTION
PROGRAM Main
VAR a : B; ar : ARRAY[0..1] OF B; s1 : S; d1 : D; p : POINTER TO B; n : INT; END_VAR
`;

const errorsOf = (body: string, features?: readonly string[]): string[] =>
  compile(
    `${DECLARATIONS}${body}\nEND_PROGRAM\n`,
    features ? { features } : {},
  ).errors.map((e) => `${e.line}: ${e.message}`);

const refusal = (line: number, block: string, input: string): string =>
  `${line}: An argument of the FUNCTION_BLOCK '${block}' without a name is refused by the feature no_positional_block_arguments; name its input '${input}'`;

const POSITIONAL = `a(4, 5, n);
ar[0](4, 5, n);
s1.c(4, 5, n);
p^(4, 5, n);
d1(4, 5, n, 6);`;

describe("no_positional_block_arguments", () => {
  it("refuses each argument without a name and names the input", () => {
    const three = (line: number): string[] =>
      ["i", "j", "io"].map((input) => refusal(line, "B", input));
    expect(errorsOf(POSITIONAL, twincat)).toEqual([
      ...three(13),
      ...three(14),
      ...three(15),
      ...three(16),
      ...["i", "j", "io", "k"].map((input) => refusal(17, "D", input)),
    ]);
    expect(errorsOf("a(4, j := 5, io := n);", twincat)).toEqual([
      refusal(13, "B", "i"),
    ]);
  });

  it("gives one error for more arguments than inputs", () => {
    expect(errorsOf("a(4, 5, n, 6);", twincat)).toEqual([
      "13: FUNCTION_BLOCK 'B' takes 3 arguments, got 4",
    ]);
  });

  it("takes named arguments, and both forms for a FUNCTION and a METHOD", () => {
    expect(
      errorsOf("a(i := 4, j := 5, io := n);\nn := F(3) + a.M(3);", twincat),
    ).toEqual([]);
  });

  it("takes them without the feature, by default and under iec-3", () => {
    const off = twincat.filter((f) => f !== "no_positional_block_arguments");
    expect(errorsOf(POSITIONAL, off)).toEqual([]);
    expect(errorsOf(POSITIONAL)).toEqual([]);
    const iec = DECLARATIONS.replace("p : POINTER TO B; ", "");
    const body = "a(4, 5, n);\nd1(4, 5, n, 6);";
    expect(
      compile(`${iec}${body}\nEND_PROGRAM\n`, { dialect: "iec-3" }).errors,
    ).toEqual([]);
  });
});
