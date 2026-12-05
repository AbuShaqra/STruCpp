// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 3: the FB_init order check sees a store into a global the FB_init
 * names directly, without VAR_EXTERNAL, as it does one through VAR_EXTERNAL.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";

const STALE =
  "The FB_init of 'rd' reads 'arr' before the FB_init of 'wr', declared after it, stores into it: FB_init runs in declaration order";

const SRC = (opts: {
  rdExternal?: boolean;
  wrExternal?: boolean;
  store?: string;
  wrMembers?: string;
}): string => `VAR_GLOBAL arr : ARRAY[0..3] OF INT; gi : INT; END_VAR
FUNCTION_BLOCK FB_Rd
VAR_OUTPUT v : INT; END_VAR
${opts.rdExternal ? "VAR_EXTERNAL arr : ARRAY[0..3] OF INT; END_VAR" : ""}
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
v := arr[0];
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Wr
${opts.wrExternal ? "VAR_EXTERNAL arr : ARRAY[0..3] OF INT; END_VAR" : ""}
${opts.wrMembers ?? ""}
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
${opts.store ?? "arr[0] := 5;"}
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL rd : FB_Rd; wr : FB_Wr; END_VAR
PROGRAM MAIN
VAR x : INT; END_VAR
x := rd.v;
END_PROGRAM`;

function diagnostics(
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } {
  const r = compile(source, { features: ["+fb_init"], ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
}

describe("S20 item 3: FB_init stores into a global named directly", () => {
  it.each([
    ["neither uses VAR_EXTERNAL", {}],
    ["only the reader uses VAR_EXTERNAL", { rdExternal: true }],
    ["only the writer uses VAR_EXTERNAL", { wrExternal: true }],
    ["both use VAR_EXTERNAL", { rdExternal: true, wrExternal: true }],
  ])("warns by default when %s", (_name, opts) => {
    expect(diagnostics(SRC(opts))).toEqual({ errors: [], warnings: [STALE] });
  });

  it("is an error under --strict for a direct store", () => {
    expect(diagnostics(SRC({}), { strict: true }).errors).toEqual([STALE]);
  });

  it("warns that a store with a non-constant index may make the read stale", () => {
    const { errors, warnings } = diagnostics(SRC({ store: "arr[gi] := 5;" }));
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("FB_init of 'rd'");
    expect(warnings[0]).toContain("'wr'");
  });

  it.each([
    ["a member of the writer", "VAR arr : ARRAY[0..3] OF INT; END_VAR"],
    ["an output of the writer", "VAR_OUTPUT arr : ARRAY[0..3] OF INT; END_VAR"],
  ])("does not report a store into %s that hides the global", (_n, members) => {
    expect(diagnostics(SRC({ wrMembers: members }))).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it("does not report a store into a local of FB_init that hides the global", () => {
    const src = SRC({}).replace(
      "VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR\narr[0] := 5;",
      "VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR\nVAR arr : ARRAY[0..3] OF INT; END_VAR\narr[0] := 5;",
    );
    expect(diagnostics(src)).toEqual({ errors: [], warnings: [] });
  });

  it("does not report when the writer is declared first", () => {
    const src = SRC({}).replace(
      "VAR_GLOBAL rd : FB_Rd; wr : FB_Wr; END_VAR",
      "VAR_GLOBAL wr : FB_Wr; rd : FB_Rd; END_VAR",
    );
    expect(diagnostics(src)).toEqual({ errors: [], warnings: [] });
  });

  it("sees a store in an FB_init the writer inherits", () => {
    const src = SRC({})
      .replace("FUNCTION_BLOCK FB_Wr", "FUNCTION_BLOCK FB_WrBase")
      .replace(
        "VAR_GLOBAL rd : FB_Rd;",
        "FUNCTION_BLOCK FB_Wr EXTENDS FB_WrBase\nEND_FUNCTION_BLOCK\nVAR_GLOBAL rd : FB_Rd;",
      );
    expect(diagnostics(src)).toEqual({ errors: [], warnings: [STALE] });
  });
  it.each([
    ["VAR_INPUT", "VAR_INPUT arr : ARRAY[0..3] OF INT; END_VAR"],
    ["VAR_IN_OUT", "VAR_IN_OUT arr : ARRAY[0..3] OF INT; END_VAR"],
    ["VAR_TEMP", "VAR_TEMP arr : ARRAY[0..3] OF INT; END_VAR"],
  ])(
    "does not report a store into a %s member that hides the global",
    (_n, members) => {
      const dev = diagnostics(SRC({ wrMembers: members }));
      expect(dev.warnings).not.toContain(STALE);
      expect(dev.errors).not.toContain(STALE);
    },
  );

  it("does not report a store into a base's member that hides the global", () => {
    const src = SRC({}).replace(
      "FUNCTION_BLOCK FB_Wr",
      "FUNCTION_BLOCK FB_Base\nVAR arr : ARRAY[0..3] OF INT; END_VAR\nEND_FUNCTION_BLOCK\nFUNCTION_BLOCK FB_Wr EXTENDS FB_Base",
    );
    expect(diagnostics(src)).toEqual({ errors: [], warnings: [] });
  });

  it("reports a base FB_init's store although a derived member has the global's name", () => {
    // The base's FB_init is compiled in the base and writes the global
    const src = SRC({})
      .replace("FUNCTION_BLOCK FB_Wr", "FUNCTION_BLOCK FB_WrBase")
      .replace(
        "VAR_GLOBAL rd : FB_Rd;",
        "FUNCTION_BLOCK FB_Wr EXTENDS FB_WrBase\nVAR arr : ARRAY[0..3] OF INT; END_VAR\nEND_FUNCTION_BLOCK\nVAR_GLOBAL rd : FB_Rd;",
      );
    expect(diagnostics(src)).toEqual({ errors: [], warnings: [STALE] });
  });

  it("reports a store whose name has another letter case", () => {
    expect(diagnostics(SRC({ store: "ARR[0] := 5;" }))).toEqual({
      errors: [],
      warnings: [STALE],
    });
  });

  it("reports a store though a METHOD of the writer has the global's name", () => {
    const src = SRC({}).replace(
      "END_METHOD\nEND_FUNCTION_BLOCK\nVAR_GLOBAL rd",
      "END_METHOD\nMETHOD arr : INT\narr := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\nVAR_GLOBAL rd",
    );
    expect(diagnostics(src).warnings).toContain(STALE);
  });

  it("reports instances a PROGRAM holds, in its declaration order", () => {
    const src = SRC({})
      .replace("VAR_GLOBAL rd : FB_Rd; wr : FB_Wr; END_VAR\n", "")
      .replace(
        "VAR x : INT; END_VAR",
        "VAR x : INT; rd : FB_Rd; wr : FB_Wr; END_VAR",
      );
    expect(diagnostics(src).warnings).toEqual([
      "The FB_init of 'MAIN.rd' reads 'arr' before the FB_init of 'MAIN.wr', declared after it, stores into it: FB_init runs in declaration order",
    ]);
  });

  it("refuses a global's initial value read before a direct store it cannot be moved past", () => {
    // As s17-values-2's VAR_EXTERNAL case, with the store into g1 named directly
    const src = `TYPE SM : STRUCT m : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBE
VAR_INPUT a : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
g1.m := 10;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Setup
VAR_OUTPUT o : INT := 7; END_VAR
o := o + 1;
END_PROGRAM
FUNCTION F : INT
Setup();
F := Setup.o;
END_FUNCTION
VAR_GLOBAL
  r1 : INT := g1.m;
  g1 : SM;
  y : INT := F();
  gfe : FBE := (a := y);
END_VAR
PROGRAM Main
VAR_EXTERNAL r1 : INT; END_VAR
VAR o1 : INT; END_VAR
o1 := r1;
END_PROGRAM
`;
    expect(
      compile(src, { features: ["+fb_init", "+program_methods"] }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([
      "The initial value of global 'r1' reads 'g1' before the FB_init of 'gfe' stores into it (right after the globals created with it); assign 'r1' in a program instead",
    ]);
  });
});
