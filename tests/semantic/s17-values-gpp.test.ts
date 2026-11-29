// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Values bound by reference and forms that passed the check then failed g++:
 * a store target's index and a by-reference in-out, a TYPE alias in-out given
 * its base type.
 */
import { describe, it, expect } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";

type Diags = { errors: string[]; warnings: string[] };

function diags(source: string, options: Partial<CompileOptions> = {}): Diags {
  const r = compile(source, options);
  const fmt = (e: { line?: number; column?: number; message: string }) =>
    `${e.line}:${e.column}: ${e.message}`;
  return { errors: r.errors.map(fmt), warnings: r.warnings.map(fmt) };
}

const MODES: Record<string, Partial<CompileOptions>> = {
  def: {},
  iec3: { dialect: "iec-3" },
  strict: { strict: true },
};

describe("a store target's index and a call binding it by reference", () => {
  const src = `FUNCTION FR : INT
VAR_IN_OUT io : INT; END_VAR
io := io + 1; FR := 50;
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..3] OF INT; i : INT := 1; END_VAR
a[i] := FR(io := i);
a[2] := FR(io := i);
END_PROGRAM
`;
  it("snapshots the index before the call, and leaves a constant index alone", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "const auto __asi_0 = strucpp::iec_snapshot(I);",
    );
    expect(r.cppCode).toContain("__asi_0) = FR(I);");
    expect(r.cppCode).toMatch(/iec_at\(A, [^;]*, 2\) = FR\(I\);/);
  });
});

describe("a TYPE alias in-out given a variable of its base type", () => {
  const src = `TYPE AI : INT; END_TYPE
TYPE SR : INT(0..10); END_TYPE
FUNCTION F : INT
VAR_IN_OUT io : AI; END_VAR
F := io;
END_FUNCTION
FUNCTION G : INT
VAR_IN_OUT io : INT; END_VAR
G := io;
END_FUNCTION
FUNCTION H : INT
VAR_IN_OUT io : SR; END_VAR
H := io;
END_FUNCTION
PROGRAM Main
VAR x : INT; y : AI; k : INT; END_VAR
k := F(io := x);
k := G(io := y);
k := H(io := x);
END_PROGRAM
`;
  const bound =
    "17:14: VAR_IN_OUT 'io' of type AI is bound to a variable of type INT; INT is the base type of AI, so it is bound by reference";
  const reverse =
    "18:14: VAR_IN_OUT 'io' of type INT is bound to a variable of type AI; it is passed by copy-in / copy-out, not by reference";
  const subrange =
    "19:14: VAR_IN_OUT 'io' of type SR is bound to a variable of type INT; it is passed by copy-in / copy-out, not by reference";

  it("is bound by reference with a warning; an alias variable and a subrange stay copied", () => {
    for (const mode of [MODES.def, MODES.strict]) {
      expect(diags(src, mode)).toEqual({
        errors: [],
        warnings: [bound, reverse, subrange],
      });
    }
    const r = compile(src, {});
    expect(r.cppCode).toContain("auto& __gio_0 = strucpp::iec_value_ref(X);");
    expect(r.cppCode).toContain("K = F(__gio_0);");
  });

  it("stays an error under iec-3", () => {
    expect(diags(src, MODES.iec3).errors).toEqual([
      "17:14: VAR_IN_OUT 'io' of type AI is bound to a variable of type INT",
      "18:14: VAR_IN_OUT 'io' of type INT is bound to a variable of type AI",
      "19:14: VAR_IN_OUT 'io' of type SR is bound to a variable of type INT",
    ]);
  });
});
