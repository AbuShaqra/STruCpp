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

  it("refuses .gvl_hmi_manuell.x in expressions while the bare list name is accepted", () => {
    const source = (expr: string, body: string): string =>
      `VAR_GLOBAL CONSTANT k : INT := 1; x : INT := 1; END_VAR
FUNCTION F : INT
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
PROGRAM Main
VAR r : INT; END_VAR
${body.replace("EXPR", expr)}
END_PROGRAM`;
    for (const body of [
      "r := EXPR;",
      "r := EXPR + 1;",
      "r := F(EXPR);",
      "CASE r OF EXPR: r := 1; END_CASE;",
    ]) {
      expect(
        errorsOf(source("gvl_hmi_manuell.k", body), {
          fileName: "gvl_hmi_manuell.st",
        }),
        body,
      ).toEqual([]);
      const dotErrors = errorsOf(source(".gvl_hmi_manuell.k", body), {
        fileName: "gvl_hmi_manuell.st",
      });
      expect(dotErrors.length, body).toBeGreaterThan(0);
      expect(dotErrors.join("\n"), body).not.toContain(
        "not a constant expression",
      );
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
