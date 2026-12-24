// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * INTERVAL and PRIORITY of a TASK are constant expressions; a value that is
 * none, of another type or out of range is refused, as are SINGLE and
 * unknown or repeated properties.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const source = (
  properties: string,
): string => `TYPE Pri : INT(0..9) := 4; END_TYPE
VAR_GLOBAL CONSTANT ft : LTIME := LTIME#3ms; zero : INT; END_VAR
PROGRAM PA
VAR n : INT; END_VAR
n := n + 1;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL s : BOOL; vt : TIME := T#1s; END_VAR
VAR_GLOBAL CONSTANT
  ti : TIME := T#50ms; pr : INT := 7; r : REAL := 2; two : TIME := ti * 2; sr : Pri;
END_VAR
RESOURCE R ON PLC
VAR_GLOBAL CONSTANT rp : UINT := 5; END_VAR
TASK T1(${properties});
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
`;

describe("TASK properties", () => {
  for (const [properties, interval, priority] of [
    ["INTERVAL := ti, PRIORITY := pr", 50_000_000, 7],
    ["INTERVAL := LTIME#50ms, PRIORITY := (3)", 50_000_000, 3],
    ["INTERVAL := (T#5ms), PRIORITY := 1+2", 5_000_000, 3],
    ["INTERVAL := T#5ms*2, PRIORITY := rp", 10_000_000, 5],
    ["INTERVAL := two + ti / 2, PRIORITY := UINT#4", 125_000_000, 4],
    ["INTERVAL := T#10ms / 3, PRIORITY := sr", 3_000_000, 4],
    ["INTERVAL := ft, PRIORITY := zero", 3_000_000, 0],
    ["SINGLE := FALSE, INTERVAL := T#1s", 1_000_000_000, 0],
    ["priority := 16#10, interval := t#1ms", 1_000_000, 16],
  ] as const) {
    it(`takes ${properties}`, () => {
      const { errors, cppCode } = compile(source(properties));
      expect(errors).toEqual([]);
      expect(cppCode).toContain(
        `TaskInstance("T1", ${interval}LL, ${priority}, `,
      );
    });
  }

  for (const [properties, ...messages] of [
    ["INTERVAL := vt", "INTERVAL must be a constant expression of type TIME"],
    ["INTERVAL := nope", "INTERVAL must be a constant expression of type TIME"],
    ["INTERVAL := 100", "INTERVAL takes a value of type TIME"],
    ["INTERVAL := T#0ms - T#5ms", "INTERVAL must not be negative"],
    ["INTERVALL := T#50ms", "has no property 'INTERVALL'"],
    ["INTERVAL := T#1s, INTERVAL := T#2s", "gives INTERVAL more than once"],
    ["PRIORITY := TRUE", "PRIORITY takes a value of type UINT"],
    ["PRIORITY := 'a'", "PRIORITY takes a value of type UINT"],
    ["PRIORITY := 2.9", "PRIORITY takes a value of type UINT"],
    ["PRIORITY := r", "PRIORITY takes a value of type UINT"],
    ["PRIORITY := -5", "PRIORITY is -5, outside the range 0..65535 of UINT"],
    ["SINGLE := s, PRIORITY := 1", "SINGLE is not supported"],
  ] as const) {
    it(`refuses ${properties}`, () => {
      const { errors } = compile(source(properties));
      expect(errors.map((e) => e.message)).toEqual(
        messages.map((m) => expect.stringContaining(m)),
      );
      expect(errors[0]?.line).toBe(14);
      expect(errors[0]?.file).toBe("main.st");
    });
  }

  it("takes an integer constant of a library", () => {
    const lib = compileStlib(
      [
        {
          source: "VAR_GLOBAL CONSTANT lp : INT := 6; END_VAR",
          fileName: "lib.st",
        },
      ],
      { name: "plib", version: "1.0.0", namespace: "plib" },
    );
    expect(lib.success).toBe(true);
    const { errors, cppCode } = compile(source("PRIORITY := lp"), {
      libraries: [lib.archive],
    });
    expect(errors).toEqual([]);
    expect(cppCode).toContain('TaskInstance("T1", 0LL, 6, ');
  });

  it("warns about a task without properties", () => {
    const { errors, warnings } = compile(source(""));
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.message)).toContainEqual(
      "Task 'T1' gives neither INTERVAL nor PRIORITY",
    );
  });
});
