// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The edge of an inherited input where a METHOD runs the base's body. */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const warnings = (method: string, body: string, options = {}): string[] => {
  const result = compile(
    `FUNCTION_BLOCK Base VAR_INPUT c : BOOL R_EDGE; END_VAR VAR_OUTPUT n : INT; END_VAR
IF c THEN n := n + 1; END_IF
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base VAR m : INT; END_VAR
METHOD PUBLIC Go : INT ${method} Go := n; END_METHOD
${body}
END_FUNCTION_BLOCK
PROGRAM Main VAR d : Derived; r : INT; END_VAR
d(c := TRUE); r := d.Go();
END_PROGRAM
`,
    options,
  );
  expect(result.errors).toEqual([]);
  return result.warnings.map((w) => `${w.line}: ${w.message}`);
};
const READ = "IF c THEN m := m + 1; END_IF";

describe.each([
  ["the default set", {}],
  ["the TwinCAT set", TWINCAT_PROFILE],
])("a derived block's edge in %s", (_name, options) => {
  it("warns where its body reads one only the base's body computes", () => {
    expect(warnings("SUPER^();", READ, options)).toEqual([
      "6: The edge of 'c' is computed only where the base's body runs, and a METHOD, ACTION or PROPERTY of 'Derived' runs it: here it may be that of an earlier call",
    ]);
  });

  it("has no message without that read or that call", () => {
    expect(warnings("SUPER^();", "", options)).toEqual([]);
    expect(warnings("SUPER^();", "SUPER^();", options)).toEqual([]);
    expect(warnings("", READ, options)).toEqual([]);
  });
});
