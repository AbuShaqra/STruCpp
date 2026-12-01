// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Untyped constant rotations and shifts in their target's width, store
 * target indices read before calls that may change them, and FB_init stores
 * in the global creation order.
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

describe("ROL and ROR of an untyped constant", () => {
  const src = `PROGRAM Main
VAR lw : LWORD; dw : DWORD; w : WORD; b : BYTE; di : DINT; lw2 : LWORD; dw2 : DWORD; END_VAR
lw := ROL(16#1, 40);
dw := ROL(1, 31);
w := ROL(1, 17);
b := ROR(1, 1);
di := ROL(1, 31);
lw2 := ROL(DWORD#1, 33);
dw2 := ROL(WORD#16#8000, 1);
END_PROGRAM
`;
  it("rotates in the target's width; a typed IN keeps its own", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "LW = ROL(static_cast<IEC_LWORD>(static_cast<LWORD_t>(0x1)), 40);",
    );
    expect(r.cppCode).toContain(
      "DW = ROL(static_cast<IEC_DWORD>(static_cast<DWORD_t>(1)), 31);",
    );
    expect(r.cppCode).toContain(
      "W = ROL(static_cast<IEC_WORD>(static_cast<WORD_t>(1)), 17);",
    );
    expect(r.cppCode).toContain(
      "B = ROR(static_cast<IEC_BYTE>(static_cast<BYTE_t>(1)), 1);",
    );
    expect(r.cppCode).toContain(
      "DI = ROL(static_cast<IEC_DWORD>(static_cast<DWORD_t>(1)), 31);",
    );
    expect(r.cppCode).toContain("LW2 = ROL(static_cast<IEC_DWORD>(1), 33);");
    expect(r.cppCode).toContain("DW2 = ROL(static_cast<IEC_WORD>(0x8000), 1);");
  });

  it.each(Object.entries(MODES))(
    "gives no diagnostic into a bit string (%s)",
    (_m, options) => {
      expect(diags(src.replace("di := ROL(1, 31);\n", ""), options)).toEqual({
        errors: [],
        warnings: [],
      });
    },
  );
});

describe("an untyped constant shift past DINT in 64-bit arithmetic", () => {
  const src = `PROGRAM Main
VAR y : LINT := SHL(1, 40) + 1; z : LINT; v : LINT; d : DINT; lw : LWORD; e : DINT; END_VAR
z := SHL(1, 40) + v;
z := SHL(1, 40) + d;
lw := SHL(1, 40) OR 1;
e := SHL(1, 20) + d;
END_PROGRAM
`;
  it("shifts as an LWORD and computes in LINT; a 32-bit target is unchanged", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "Y(strucpp::iec_add<LINT_t>({SHL(static_cast<LWORD_t>(1), 40), 1}))",
    );
    expect(r.cppCode).toContain(
      "Z = strucpp::iec_add<LINT_t>({SHL(static_cast<LWORD_t>(1), 40), V});",
    );
    expect(r.cppCode).toContain(
      "Z = strucpp::iec_add<LINT_t>({SHL(static_cast<LWORD_t>(1), 40), D});",
    );
    expect(r.cppCode).toContain(
      "LW = (SHL(static_cast<LWORD_t>(1), 40)) | (1);",
    );
    expect(r.cppCode).toContain(
      "E = strucpp::iec_add<DINT_t>({SHL(1, 20), D});",
    );
  });

  it.each(Object.entries(MODES))("adds no diagnostic (%s)", (_m, options) => {
    expect(diags(src, options)).toEqual({ errors: [], warnings: [] });
  });
});

describe("a store target's index a call changes otherwise than by an argument", () => {
  const src = `VAR_GLOBAL g : INT := 1; END_VAR
FUNCTION FG : INT
VAR_EXTERNAL g : INT; END_VAR
g := g + 1; FG := 7;
END_FUNCTION
FUNCTION FP : INT
VAR_INPUT x : INT; END_VAR
FP := x;
END_FUNCTION
FUNCTION_BLOCK FB1
VAR_OUTPUT k : INT := 1; END_VAR
METHOD M : INT
k := k + 1; M := 9;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ARRAY[1..3] OF INT; fb : FB1; i : INT := 1; END_VAR
a[g] := FG();
a[fb.k] := fb.M();
a[i] := FP(2);
END_PROGRAM
`;
  it("snapshots an index read through a global or the METHOD's instance, not one no call changes", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "const auto __asi_0 = strucpp::iec_snapshot(G);",
    );
    expect(r.cppCode).toContain("__asi_0) = FG();");
    expect(r.cppCode).toContain(
      "const auto __asi_1 = strucpp::iec_snapshot(FB.K);",
    );
    expect(r.cppCode).toContain("__asi_1) = FB.M();");
    expect(r.cppCode).toMatch(/iec_at\(A, [^;]*, I\) = FP\(2\);/);
  });
});

describe("an FB call's output into an indexed target", () => {
  const src = `FUNCTION_BLOCK FBX
VAR_IN_OUT io : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
io := io + 1; q := 5;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBQ
VAR_OUTPUT q : INT; END_VAR
q := 5;
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : ARRAY[1..3] OF INT; i : INT := 1; fb : FBX; fq : FBQ; END_VAR
fb(io := i, q => a[i]);
fq(q => a[i]);
END_PROGRAM
`;
  it("reads the index before the call when the call may change it, as the FUNCTION form does", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "const auto __asi_0 = strucpp::iec_snapshot(I);",
    );
    expect(r.cppCode).toContain("__asi_0) = FB.Q;");
    expect(r.cppCode).toMatch(/iec_at\(A, [^;]*, I\) = FQ\.Q;/);
  });
});

describe("stores in FB_init and the global creation order", () => {
  const setter = `FUNCTION_BLOCK FBP
VAR_OUTPUT o : INT; END_VAR
PROPERTY P : INT
GET
P := o;
END_GET
SET
o := P;
END_SET
END_PROPERTY
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
P := 9;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  gv : INT := gp.o;
  gp : FBP;
END_VAR
PROGRAM Main
END_PROGRAM
`;
  it("counts a PROPERTY setter's stores", () => {
    const r = diags(setter, {
      features: ["+property", "+fb_property", "+fb_init"],
    });
    expect(r.errors).toEqual([
      "17:14: The initial value of global 'gv' reads 'gp' before its FB_init runs (right after the globals created with it); assign 'gv' in a program instead",
    ]);
  });

  it("does not refuse a reader of a member the setter leaves alone", () => {
    const src = setter
      .replace("VAR_OUTPUT o : INT; END_VAR", "VAR_OUTPUT o, x : INT; END_VAR")
      .replace("gv : INT := gp.o;", "gv : INT := gp.x;");
    expect(
      diags(src, { features: ["+property", "+fb_property", "+fb_init"] })
        .errors,
    ).toEqual([]);
  });

  const external = `TYPE SM : STRUCT m : INT; END_STRUCT END_TYPE
FUNCTION FS : INT
VAR_EXTERNAL g2 : SM; END_VAR
g2.m := 11; FS := 0;
END_FUNCTION
FUNCTION_BLOCK FBE
VAR_EXTERNAL g1 : SM; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
VAR d : INT; END_VAR
g1.m := 10;
d := FS();
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  r1 : INT := g1.m;
  r2 : INT := g2.m;
  g1 : SM;
  g2 : SM;
  ge : FBE;
END_VAR
PROGRAM Main
VAR_EXTERNAL r1 : INT; r2 : INT; END_VAR
VAR o1, o2 : INT; END_VAR
o1 := r1; o2 := r2;
END_PROGRAM
`;
  it("creates a global reading what an FB_init stores after that FB_init", () => {
    const r = compile(external, { features: ["+fb_init"] });
    expect(r.errors).toEqual([]);
    const init = r.headerCode.indexOf("__fb_init_segment2");
    expect(init).toBeGreaterThan(0);
    expect(r.headerCode.indexOf("inline IEC_INT R1 = G1.M;")).toBeGreaterThan(
      init,
    );
    expect(r.headerCode.indexOf("inline IEC_INT R2 = G2.M;")).toBeGreaterThan(
      init,
    );
  });

  it("keeps the declaration order without the feature fb_init", () => {
    const r = compile(external, {});
    expect(r.errors).toEqual([]);
    expect(r.headerCode.indexOf("inline IEC_INT R1 = G1.M;")).toBeLessThan(
      r.headerCode.indexOf("inline FBE GE_{};"),
    );
  });

  it("refuses the reader a PROGRAM instance needs", () => {
    const src = external.replace(
      "VAR o1, o2 : INT; END_VAR",
      "VAR o1 : INT; o2 : INT := r1; END_VAR",
    );
    for (const options of Object.values(MODES)) {
      expect(diags(src, { ...options, features: ["+fb_init"] }).errors).toEqual(
        [
          "16:15: The initial value of global 'r1' reads 'g1' before the FB_init of 'ge' stores into it (right after the globals created with it); assign 'r1' in a program instead",
        ],
      );
    }
  });

  it("refuses the reader when the storing instance is created after the PROGRAM instances", () => {
    const src = `TYPE SM : STRUCT m : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBE
VAR_INPUT a : INT; END_VAR
VAR_EXTERNAL g1 : SM; END_VAR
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
  ge : FBE := (a := y);
END_VAR
PROGRAM Main
VAR_EXTERNAL r1 : INT; END_VAR
VAR o1 : INT; END_VAR
o1 := r1;
END_PROGRAM
`;
    expect(
      diags(src, { features: ["+fb_init", "+program_methods"] }).errors,
    ).toEqual([
      "19:15: The initial value of global 'r1' reads 'g1' before the FB_init of 'ge' stores into it (right after the globals created with it); assign 'r1' in a program instead",
    ]);
  });
});
