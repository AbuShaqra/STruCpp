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

describe("a date or time compared with a number or another kind of date or time", () => {
  const src = `PROGRAM Main
VAR x : INT; t : TIME; d : DATE; w : WORD; b : BOOL; lt : LTIME; ld : LDATE; r : REAL; END_VAR
b := x > t;
b := t = 5;
b := w <> t;
b := r < d;
b := t > d;
b := lt > x;
b := lt = ld;
b := t > lt;
b := t > T#1s;
b := t < ld;
b := D#2020-01-01 <> LTIME#1s;
END_PROGRAM
`;
  const errors = [
    "3:6: Cannot compare INT with TIME; a date or time compares only with a date or time of its own kind",
    "4:6: Cannot compare TIME with INT; a date or time compares only with a date or time of its own kind",
    "5:6: Cannot compare WORD with TIME; a date or time compares only with a date or time of its own kind",
    "6:6: Cannot compare REAL with DATE; a date or time compares only with a date or time of its own kind",
    "7:6: Cannot compare TIME with DATE; a date or time compares only with a date or time of its own kind",
  ];
  const raw =
    "; it compares the raw values (in their units); refused under iec-3 and --strict";
  it("is an error with a 32-bit form beside a number or a 32-bit kind (no C++ operator), else a warning", () => {
    expect(diags(src)).toEqual({
      errors,
      warnings: [
        `8:6: Cannot compare LTIME with INT${raw}`,
        `9:6: Cannot compare LTIME with LDATE${raw}`,
        `12:6: Cannot compare TIME with LDATE${raw}`,
        `13:6: Cannot compare DATE with LTIME${raw}`,
      ],
    });
  });

  it("refuses the L forms too under iec-3 and --strict", () => {
    for (const mode of [MODES.iec3, MODES.strict]) {
      expect(diags(src, mode)).toEqual({
        errors: [
          ...errors,
          "8:6: Cannot compare LTIME with INT; a date or time compares only with a date or time of its own kind",
          "9:6: Cannot compare LTIME with LDATE; a date or time compares only with a date or time of its own kind",
          "12:6: Cannot compare TIME with LDATE; a date or time compares only with a date or time of its own kind",
          "13:6: Cannot compare DATE with LTIME; a date or time compares only with a date or time of its own kind",
        ],
        warnings: [],
      });
    }
  });
});

describe("a POINTER TO alias of a TYPE with a default", () => {
  it("does not take its target's default", () => {
    const src = `TYPE LA : ARRAY[0..1] OF INT := [1, 2]; END_TYPE
TYPE LI : INT := 7; END_TYPE
TYPE PA : POINTER TO LA; END_TYPE
TYPE PI : POINTER TO LI; END_TYPE
TYPE RA : REFERENCE TO LI; END_TYPE
PROGRAM Main
VAR pa : PA; pi : PI; a : LA; i : LI; END_VAR
pa := ADR(a); pi := ADR(i);
END_PROGRAM
`;
    const r = compile(src, { features: ["+reference_to"] });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(": A({1, 2}), I(7)");
  });
});

describe("an alias in-out given a value codegen cannot refer to", () => {
  it("says it is copied: a UNION member, a member of a composite VAR_EXTERNAL", () => {
    const src = `TYPE AI : INT; END_TYPE
TYPE U : UNION i : INT; w : WORD; END_UNION END_TYPE
TYPE ST : STRUCT f : INT; END_STRUCT END_TYPE
VAR_GLOBAL gs : ST; END_VAR
FUNCTION F : INT
VAR_IN_OUT io : AI; END_VAR
F := io;
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL gs : ST; END_VAR
VAR u : U; k : INT; END_VAR
k := F(io := u.i);
k := F(io := gs.f);
END_PROGRAM
`;
    const copied =
      "VAR_IN_OUT 'io' of type AI is bound to a variable of type INT; it is passed by copy-in / copy-out, not by reference";
    const r = compile(src, { features: ["+union"] });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => `${w.line}: ${w.message}`)).toEqual([
      `12: ${copied}`,
      `13: ${copied}`,
    ]);
  });
});
