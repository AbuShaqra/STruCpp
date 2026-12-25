// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A library's FUNCTION named with its namespace but not called: refused as the bare name is. */
import { describe, expect, it } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const library = compileStlib(
  [{ source: "FUNCTION B_F : INT B_F := 3; END_FUNCTION", fileName: "la.st" }],
  { ...TWINCAT_PROFILE, name: "LA", version: "1.0.0", namespace: "LA" },
);

const errors = (statement: string): string[] =>
  compile(`PROGRAM Main VAR r : INT; END_VAR ${statement} END_PROGRAM`, {
    ...TWINCAT_PROFILE,
    libraries: [library.archive],
  }).errors.map((e) => e.message);

describe("a library's FUNCTION named without a call", () => {
  it.each([
    "r := LA.B_F;",
    "r := LA.B_F + 1;",
    "IF LA.B_F = 3 THEN r := 1; END_IF",
    "LA.B_F := 2;",
  ])("refuses %s", (statement) => {
    expect(library.success).toBe(true);
    expect(errors(statement)).toEqual([
      "'B_F' of library LA names a function; call it with '(...)'",
    ]);
  });

  it("takes the call", () => {
    expect(errors("r := LA.B_F();")).toEqual([]);
  });

  it("takes a library's global beside the program's FUNCTION of its C++ name", () => {
    const globals = compileStlib(
      [
        {
          source: "VAR_GLOBAL Sqrt : INT := 2; END_VAR",
          fileName: "lc.st",
        },
      ],
      { ...TWINCAT_PROFILE, name: "LC", version: "1.0.0", namespace: "LC" },
    );
    expect(globals.success).toBe(true);
    const result = compile(
      `FUNCTION Sqrt_ : INT Sqrt_ := 3; END_FUNCTION
PROGRAM Main VAR r : INT; END_VAR r := LC.Sqrt + Sqrt_(); END_PROGRAM`,
      { ...TWINCAT_PROFILE, libraries: [globals.archive] },
    );
    expect(result.errors).toEqual([]);
  });
});
