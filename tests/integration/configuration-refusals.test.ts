// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A program instance whose VAR_IN_OUT nothing binds, and a global whose
 * initial value reads the global itself, are refused.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const configuration = (globals = ""): string => `CONFIGURATION Cfg
VAR_GLOBAL ${globals} other : INT; END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
`;
const errorsOf = (source: string): string[] =>
  compile(source).errors.map((e) => `${e.line}: ${e.message}`);

describe("a program instance with a VAR_IN_OUT", () => {
  it("is refused at the instance", () => {
    expect(
      errorsOf(
        `PROGRAM PA
VAR_IN_OUT z : INT; y : INT; END_VAR
z := z + 1;
END_PROGRAM
${configuration()}`,
      ),
    ).toEqual([
      expect.stringMatching(
        /^9: Program instance 'ia' cannot bind 'z', 'y', a VAR_IN_OUT of PROGRAM 'PA'/,
      ),
    ]);
  });
});

describe("a global whose initial value reads itself", () => {
  const SOURCE = `TYPE S : STRUCT i : INT; j : INT; p : POINTER TO INT; END_STRUCT END_TYPE
TYPE EE : (red, blue); END_TYPE
PROGRAM PA
VAR n : INT; END_VAR
n := 1;
END_PROGRAM
`;
  for (const [name, declaration] of [
    ["c", "c : INT := c + 1;"],
    ["s1", "s1 : S := (i := 1, j := s1.i);"],
    ["a", "a : ARRAY[0..2] OF INT := [1, a[0], 3];"],
    ["a", "a, b : INT := a;"],
  ] as const) {
    it(`refuses ${declaration}`, () => {
      const message = expect.stringContaining(
        `The initial value of global '${name}' reads '${name}' itself`,
      );
      expect(errorsOf(SOURCE + configuration(declaration))).toEqual([message]);
      for (const block of ["VAR_GLOBAL", "VAR_GLOBAL CONSTANT"]) {
        expect(
          errorsOf(
            `${block} ${declaration} END_VAR\n${SOURCE}${configuration()}`,
          ),
        ).toEqual([message]);
      }
    });
  }

  it.each([
    "s1 : S := (p := ADR(s1.i));",
    "c : UDINT := SIZEOF(c);",
    "a : ARRAY[0..2] OF DINT := [UPPER_BOUND(a, 1), 1, 2];",
    "red : EE := EE#red;",
  ])("takes %s", (declaration) => {
    expect(errorsOf(SOURCE + configuration(declaration))).toEqual([]);
  });
});
