// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Default-flavour vendor behaviour has explicit feature ids, enabled in the
 * default and TwinCAT profiles, refused under iec-3 and with the feature off.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import {
  DEFAULT_FEATURES,
  IEC_PROFILE,
  KNOWN_FEATURES,
  resolveDialect,
} from "../../src/dialect.js";

const NEW_FEATURES = [
  "generic_inputs",
  "array_of_arrays",
  "void_call_results",
  "action_arguments",
  "char_integer_compare",
  "fb_input_read",
  "default_var_external_access",
] as const;

function errorsOf(source: string, opts: CompileOptions = {}): string[] {
  return compile(source, {
    headerFileName: "generated.hpp",
    ...opts,
  }).errors.map((e) => e.message);
}

const CASES: Array<{
  id: (typeof NEW_FEATURES)[number];
  source: string;
  message: string;
}> = [
  {
    id: "generic_inputs",
    source: `FUNCTION F : INT
VAR_INPUT v : ANY; END_VAR
F := 1;
END_FUNCTION
PROGRAM Main
VAR x : INT; END_VAR
x := F(x);
END_PROGRAM`,
    message:
      "Generic input 'ANY' in VAR_INPUT 'v' of FUNCTION 'F' needs the feature generic_inputs",
  },
  {
    id: "array_of_arrays",
    source: `PROGRAM Main
VAR a : ARRAY[0..1] OF ARRAY[0..2] OF INT; END_VAR
a[0][1] := 1;
END_PROGRAM`,
    message:
      "ARRAY[0..2] OF INT as the element type of an ARRAY needs the feature array_of_arrays",
  },
  {
    id: "void_call_results",
    source: `FUNCTION_BLOCK FB
METHOD Get
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; x : INT; END_VAR
x := fb.Get();
END_PROGRAM`,
    message: "METHOD 'Get' returns no value: call it as a statement",
  },
  {
    id: "action_arguments",
    source: `FUNCTION_BLOCK FB
VAR_INPUT x : INT; END_VAR
ACTION Act
x := x;
END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; END_VAR
fb.Act(x := 1);
END_PROGRAM`,
    message: "Method 'Act' of 'FB' has no parameter named 'x'",
  },
  {
    id: "char_integer_compare",
    source: `PROGRAM Main
VAR c : CHAR; x : BOOL; END_VAR
x := c = 16#41;
END_PROGRAM`,
    message: "Cannot compare CHAR with INT; a CHAR compares only with a CHAR",
  },
  {
    id: "fb_input_read",
    source: `FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; x : INT; END_VAR
f.i := 1;
f();
x := f.i;
END_PROGRAM`,
    message:
      "'i' is a VAR_INPUT of FUNCTION_BLOCK 'FB'; from outside it can be written, not read",
  },
  {
    id: "default_var_external_access",
    source: `FUNCTION_BLOCK FB
VAR v : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; x : INT; END_VAR
x := f.v;
f.v := 1;
END_PROGRAM`,
    message:
      "'v' is an internal variable of FUNCTION_BLOCK 'FB' and cannot be accessed from outside",
  },
];

describe("default-flavour vendor feature ids", () => {
  it("registers every id in the default set but not in iec-3", () => {
    for (const id of NEW_FEATURES) {
      expect(KNOWN_FEATURES).toContain(id);
      expect(DEFAULT_FEATURES.has(id)).toBe(true);
      expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(id);
      expect(resolveDialect({ features: [`+${id}`] }).features).toContain(id);
    }
    expect(IEC_PROFILE.features).toEqual([]);
  });

  it.each(CASES)(
    "$id compiles by default and is refused when disabled",
    (c) => {
      expect(errorsOf(c.source)).toEqual([]);
      expect(errorsOf(c.source, { features: [`-${c.id}`] })).toContain(
        c.message,
      );
      expect(errorsOf(c.source, { dialect: "iec-3" })).not.toEqual([]);
    },
  );

  it("keeps METHOD INTERNAL accepted under iec-3 as an IEC common feature", () => {
    const source = `FUNCTION_BLOCK FB
METHOD INTERNAL M
END_METHOD
END_FUNCTION_BLOCK`;
    expect(errorsOf(source, { dialect: "iec-3" })).toEqual([]);
  });
});
