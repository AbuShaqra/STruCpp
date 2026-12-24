// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a CONFIGURATION, RESOURCE and TASK may declare, which globals a program
 * instance reaches, locations (AT and direct addresses in bodies) and
 * VAR_EXTERNAL.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const PROGRAM = `PROGRAM PA VAR a : INT; END_VAR a := 1; END_PROGRAM
`;
const RESOURCE = `RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
`;

/** Errors of `pous` in a CONFIGURATION that holds `globals` and one instance of PA. */
function errors(pous: string, globals = "", dialect?: "iec-3"): string[] {
  return compile(
    `${pous}
CONFIGURATION Cfg
${globals}
${RESOURCE}END_CONFIGURATION
`,
    dialect === undefined ? {} : { dialect },
  ).errors.map((e) => e.message);
}

describe("VAR_EXTERNAL and global of two ARRAY types", () => {
  it("names both types as written", () => {
    const global = "VAR_GLOBAL c : AA; END_VAR";
    const pou = (t: string): string => `TYPE AA : ARRAY[0..3] OF INT; END_TYPE
PROGRAM PA VAR_EXTERNAL c : ${t}; END_VAR END_PROGRAM`;
    expect(errors(pou("ARRAY[0..3] OF INT"), global)).toEqual([
      "Type mismatch for VAR_EXTERNAL 'c' in program 'PA': expected 'AA' but found 'ARRAY[0..3] OF INT'",
    ]);
    expect(errors(pou("AA"), global)).toEqual([]);
  });

  it("names them for a file-level global, a FUNCTION and a FUNCTION_BLOCK too", () => {
    for (const kind of ["FUNCTION F : INT", "FUNCTION_BLOCK F"]) {
      const end = `END_${kind.split(" ")[0]!}`;
      expect(
        compile(`TYPE AA : ARRAY[0..3] OF INT; END_TYPE
VAR_GLOBAL c : ARRAY[0..3] OF INT; END_VAR
${kind} VAR_EXTERNAL c : AA; END_VAR ${end}`).errors.map((e) => e.message),
      ).toEqual([
        expect.stringContaining("expected 'ARRAY[0..3] OF INT' but found 'AA'"),
      ]);
    }
  });
});
