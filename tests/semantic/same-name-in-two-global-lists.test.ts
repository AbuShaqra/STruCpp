// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * One name in two global lists with two types: two variables, so a type error
 * at a use qualified by its list is reported; twice in one list, one variable.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const errorsOf = (
  body: string,
  options: Parameters<typeof compile>[1],
  first = "VAR_GLOBAL V : INT; END_VAR",
): string[] =>
  compile(`PROGRAM Main VAR i : INT; END_VAR\n${body}\nEND_PROGRAM\n`, {
    fileName: "main.st",
    additionalSources: [
      { fileName: "GA.st", source: first, globalListName: "GA" },
      {
        fileName: "GB.st",
        source: "VAR_GLOBAL V : STRING; END_VAR",
        globalListName: "GB",
      },
    ],
    ...options,
  }).errors.map((e) => `${e.line}: ${e.message}`);

const LISTS = { features: ["+named_global_lists"] };

describe("one name in two global lists", () => {
  it("reports type errors at qualified uses", () => {
    expect(errorsOf("i := GA.V;\ni := GB.V;\nGA.V();", LISTS)).toEqual([
      "3: Cannot assign STRING to INT",
      "4: Cannot call 'GA.V': a value of type 'INT' is not a function block instance",
    ]);
  });

  it("reports a bare use once, as ambiguous", () => {
    const errors = errorsOf("i := V;", LISTS);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("is declared in lists GA and GB");
  });

  it("adds no type error for a variable one list declares twice", () => {
    const twice = "VAR_GLOBAL V : INT; V : STRING; END_VAR";
    for (const options of [LISTS, { dialect: "iec-3" as const }]) {
      const errors = errorsOf("i := V;", options, twice);
      expect(errors.filter((e) => e.includes("Cannot assign"))).toEqual([]);
      expect(errors.length).toBeGreaterThan(0);
    }
  });
});
