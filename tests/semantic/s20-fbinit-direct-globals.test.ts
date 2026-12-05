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
});
