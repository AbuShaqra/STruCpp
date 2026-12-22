// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * A leading dot naming global scope (`.x`, `.gvl_hmi_manuell.x`) stays a parse
 * error everywhere; a global list is reached by its bare name `GVL.x`.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errorsOf = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, {
    headerFileName: "generated.hpp",
    features: ["+named_global_lists"],
    ...options,
  }).errors.map((e) => e.message);

const GLOBAL = "VAR_GLOBAL x : INT := 1; END_VAR\n";

describe("leading-dot global scope", () => {
  it("refuses .x in a read expression", () => {
    const errors = errorsOf(`${GLOBAL}PROGRAM Main
VAR r : INT; END_VAR
r := .x;
END_PROGRAM`);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join("\n")).toContain("Unexpected `.` after `:=`");
  });

  it("refuses .gvl_hmi_manuell.x even with named global lists enabled", () => {
    for (const body of [
      "r := .gvl_hmi_manuell.x;",
      "r := .gvl_hmi_manuell.x + 1;",
      "r := F(.gvl_hmi_manuell.x);",
      "CASE r OF .gvl_hmi_manuell.x: r := 1; END_CASE;",
    ]) {
      const errors = errorsOf(
        `${GLOBAL}FUNCTION F : INT
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
PROGRAM Main
VAR r : INT; END_VAR
${body}
END_PROGRAM`,
        { fileName: "gvl_hmi_manuell.st" },
      );
      expect(errors.length, body).toBeGreaterThan(0);
    }
  });

  it("refuses a leading-dot assignment target, initializer and name", () => {
    expect(
      errorsOf(
        `${GLOBAL}PROGRAM Main
.gvl_hmi_manuell.x := 2;
END_PROGRAM`,
        { fileName: "gvl_hmi_manuell.st" },
      ),
    ).not.toEqual([]);
    expect(
      errorsOf(`${GLOBAL}VAR_GLOBAL y : INT := .x; END_VAR
PROGRAM Main END_PROGRAM`),
    ).not.toEqual([]);
    expect(
      errorsOf(`PROGRAM Main
VAR .x : INT; END_VAR
END_PROGRAM`),
    ).not.toEqual([]);
  });

  it("accepts the bare global list name as the control", () => {
    expect(
      errorsOf(
        `${GLOBAL}PROGRAM Main
VAR r : INT; END_VAR
r := gvl_hmi_manuell.x;
gvl_hmi_manuell.x := 2;
END_PROGRAM`,
        { fileName: "gvl_hmi_manuell.st" },
      ),
    ).toEqual([]);
  });
});
