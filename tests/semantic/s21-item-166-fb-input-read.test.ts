// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 166: reading an FB VAR_INPUT from outside the block in the default
 * TwinCAT/CODESYS flavour, refused under --dialect iec-3 and --strict.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const SOURCE = `FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i * 2;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; x : INT; END_VAR
f.i := 5;
f();
x := f.i + f.o;
IF f.i = 5 THEN x := x + 1; END_IF;
END_PROGRAM
`;

describe("S21 item 166: FB VAR_INPUT read from outside", () => {
  it("reads an input from another POU in the default flavour", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain(".I");
  });

  it("refuses the read under iec-3 and --strict", () => {
    for (const options of [{ dialect: "iec-3" as const }, { strict: true }]) {
      const r = compile(SOURCE, {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(
        r.errors.map((e) => e.message),
        JSON.stringify(options),
      ).toContain(
        "'i' is a VAR_INPUT of FUNCTION_BLOCK 'FB'; from outside it can be written, not read",
      );
    }
  });
});
