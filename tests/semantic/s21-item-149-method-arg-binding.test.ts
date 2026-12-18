// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 149: method-call arguments bind by name then position exactly as
 * codegen does, so a named argument does not shift the positional checks.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const TYPES = `FUNCTION_BLOCK FB
METHOD M : DINT
VAR_INPUT a : STRING; q : BOOL; END_VAR
M := LEN(a);
END_METHOD
METHOD N : DINT
VAR_INPUT a : INT; q : BOOL; END_VAR
N := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION GetF : FB
VAR f : FB; END_VAR
GetF := f;
END_FUNCTION
`;

describe("S21 item 149: method-call argument binding", () => {
  it("binds a positional argument to the slot a named argument left", () => {
    const r = compile(
      `${TYPES}PROGRAM Main
VAR f : FB; n : DINT; END_VAR
n := f.M(q := TRUE, 'ok');
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("F.M(");
  });

  it("checks the positional argument against the unclaimed slot", () => {
    const r = compile(
      `${TYPES}PROGRAM Main
VAR f : FB; n : DINT; END_VAR
n := f.M(q := TRUE, TRUE);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors.some((e) => e.message.includes("STRING"))).toBe(true);
  });

  it("uses the shared binding on chained method calls", () => {
    const ok = compile(
      `${TYPES}PROGRAM Main
VAR n : DINT; END_VAR
n := GetF().M(q := TRUE, 'ok');
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(ok.errors).toEqual([]);
    const bad = compile(
      `${TYPES}PROGRAM Main
VAR n : DINT; END_VAR
n := GetF().M(q := TRUE, TRUE);
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(bad.errors.length).toBeGreaterThan(0);
  });
});
