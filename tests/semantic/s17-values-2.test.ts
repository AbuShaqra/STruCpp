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

describe("a store target's index the value's call changes otherwise than by an argument", () => {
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
  it("evaluates the value into a copy before an index a global or the METHOD's instance changes, not before one no call changes", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "const auto __asv_0 = strucpp::iec_snapshot(FG());",
    );
    expect(r.cppCode).toMatch(/iec_at\(A, [^;]*, G\) = __asv_0;/);
    expect(r.cppCode).toContain(
      "const auto __asv_1 = strucpp::iec_snapshot(FB.M());",
    );
    expect(r.cppCode).toMatch(/iec_at\(A, [^;]*, FB\.K\) = __asv_1;/);
    expect(r.cppCode).toMatch(/iec_at\(A, [^;]*, I\) = FP\(2\);/);
  });
});

describe("a call in a store target's index", () => {
  const src = `VAR_GLOBAL g : INT := 0; h : INT := 0; END_VAR
FUNCTION FG : INT
VAR_EXTERNAL g : INT; END_VAR
g := g + 1; FG := 7;
END_FUNCTION
FUNCTION FH : INT
VAR_EXTERNAL h : INT; g : INT; END_VAR
h := g * 10; FH := 1;
END_FUNCTION
FUNCTION FR : INT
VAR_IN_OUT io : INT; END_VAR
io := io + 1; FR := 5;
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..3] OF INT; i : INT := 1; END_VAR
a[FH()] := FG();
a[FH() + i] := FR(io := i);
END_PROGRAM
`;
  it("runs after the value, which is copied first; an index the value binds is still read first", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "const auto __asv_0 = strucpp::iec_snapshot(FG());",
    );
    expect(r.cppCode).toMatch(/iec_at\(A, [^;]*, FH\(\)\) = __asv_0;/);
    expect(r.cppCode).toMatch(
      /const auto __asi_1 = strucpp::iec_snapshot\(strucpp::iec_add<DINT_t>\(\{FH\(\), I\}\)\);/,
    );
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
      "17:15: The initial value of global 'gv' reads 'gp' before its FB_init runs (right after the globals created with it); assign 'gv' in a program instead",
    ]);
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
  gfe : FBE;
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
      r.headerCode.indexOf("inline FBE GFE{};"),
    );
  });

  it("moves a reader a PROGRAM instance created after the globals reads", () => {
    const src = external.replace(
      "VAR o1, o2 : INT; END_VAR",
      "VAR o1 : INT; o2 : INT := r1; END_VAR",
    );
    expect(diags(src, { features: ["+fb_init"] }).errors).toEqual([]);
  });

  it("refuses the reader a shared PROGRAM instance needs", () => {
    const src = external.replace(
      "PROGRAM Main",
      `PROGRAM Setup
VAR_EXTERNAL r1 : INT; END_VAR
VAR_OUTPUT o : INT := r1; END_VAR
END_PROGRAM
FUNCTION FU : INT
FU := Setup.o;
END_FUNCTION
PROGRAM Main`,
    );
    const message =
      "16:15: The initial value of global 'r1' reads 'g1' before the FB_init of 'gfe' stores into it (right after the globals created with it); assign 'r1' in a program instead";
    expect(
      diags(src, { features: ["+fb_init", "+program_methods"] }).errors,
    ).toEqual([message]);
    // iec-3 and --strict refuse it as no constant expression, once
    for (const options of [MODES.iec3, MODES.strict]) {
      expect(
        diags(src, { ...options, features: ["+fb_init", "+program_methods"] })
          .errors,
      ).not.toContain(message);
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
  gfe : FBE := (a := y);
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
      "19:15: The initial value of global 'r1' reads 'g1' before the FB_init of 'gfe' stores into it (right after the globals created with it); assign 'r1' in a program instead",
    ]);
  });

  const F12 = `TYPE SM : STRUCT m : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FW
VAR_EXTERNAL X : SM; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
X.m := 10;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FR
VAR_EXTERNAL Y : INT; END_VAR
VAR_INPUT v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
Y := 42;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FY
VAR_EXTERNAL Y : INT; END_VAR
VAR_OUTPUT seen : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
seen := Y;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
X : SM;
Y : INT;
W : FW;
GR : FR := (v := X.m);
GY : FY;
END_VAR
PROGRAM Main
VAR_EXTERNAL GY : FY; END_VAR
VAR V1 : INT; V2 : INT; END_VAR
V1 := GY.seen;
END_PROGRAM
`;
  const F09 = `TYPE SM : STRUCT m : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FW
VAR_EXTERNAL X : SM; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
X.m := 10;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FR
VAR_EXTERNAL Y : INT; END_VAR
VAR_INPUT v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
Y := 42;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Setup
VAR_EXTERNAL Y : INT; END_VAR
VAR_OUTPUT o : INT := Y; END_VAR
END_PROGRAM
FUNCTION F : INT
F := Setup.o;
END_FUNCTION
VAR_GLOBAL
GR : FR := (v := X.m);
X : SM;
Y : INT;
W : FW;
GQ : INT := F();
END_VAR
PROGRAM Main
VAR_EXTERNAL GQ : INT; END_VAR
VAR V1 : INT; V2 : INT; END_VAR
V1 := GQ; V2 := Setup.o;
END_PROGRAM
`;

  it("refuses a reader whose move would make another FB_init read a stale value", () => {
    expect(diags(F12, { features: ["+fb_init"] }).errors).toEqual([
      "29:12: The initial value of global 'GR' reads 'X' before the FB_init of 'W' stores into it (right after the globals created with it); assign 'GR' in a program instead",
    ]);
  });

  it("refuses a reader whose move would make a shared PROGRAM instance read a stale value", () => {
    expect(
      diags(F09, { features: ["+fb_init", "+program_methods"] }).errors,
    ).toEqual([
      "25:12: The initial value of global 'GR' reads 'X' before the FB_init of 'W' stores into it (right after the globals created with it); assign 'GR' in a program instead",
    ]);
  });

  it.each([
    [
      "another field",
      `TYPE SM : STRUCT m : INT; n : INT := 7; END_STRUCT END_TYPE
FUNCTION_BLOCK FW
VAR_EXTERNAL X : SM; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
X.m := 10;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
X : SM;
R : INT := X.n;
W : FW;
END_VAR
PROGRAM Main
VAR_EXTERNAL R : INT; END_VAR
VAR V1 : INT := R; END_VAR
END_PROGRAM
`,
    ],
    [
      "another constant element",
      `FUNCTION_BLOCK FW
VAR_EXTERNAL X : ARRAY[0..2] OF INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
X[1] := 10;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
X : ARRAY[0..2] OF INT := [1, 2, 3];
R : INT := X[2];
W : FW;
END_VAR
PROGRAM Main
VAR_EXTERNAL R : INT; X : ARRAY[0..2] OF INT; END_VAR
VAR V1 : INT := R; V2 : INT; END_VAR
V2 := X[1];
END_PROGRAM
`,
    ],
    [
      "a conditional store",
      `FUNCTION_BLOCK FW
VAR_EXTERNAL X : INT; END_VAR
VAR_INPUT en : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
IF bInCopyCode THEN X := 10; END_IF;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
X : INT := 5;
R : INT := X;
W : FW;
END_VAR
PROGRAM Main
VAR_EXTERNAL R : INT; END_VAR
VAR V1 : INT := R; END_VAR
END_PROGRAM
`,
    ],
  ])("leaves a reader of %s as development does", (_t, source) => {
    for (const options of Object.values(MODES)) {
      const r = diags(source, { ...options, features: ["+fb_init"] });
      expect(r.errors.filter((e) => e.includes("FB_init"))).toEqual([]);
    }
  });
});

describe("constant shift arithmetic that wraps, and ROL of a constant wider than its target", () => {
  it.each(Object.entries(MODES))(
    "warns as the bare shift does (%s)",
    (_m, options) => {
      const src = `PROGRAM Main
VAR a1 : LINT := SHL(1, 62) * 4; a2 : LINT := SHL(1, 63) + 1; a3 : LINT := -SHL(1, 63); a4 : LINT := SHL(1, 40) + 1; END_VAR
END_PROGRAM
`;
      expect(diags(src, options)).toEqual({
        errors: [],
        warnings: [
          "2:18: The constant expression is 18446744073709551616, outside LINT (-9223372036854775808..9223372036854775807): it wraps",
          "2:47: The constant expression is 9223372036854775809, outside LINT (-9223372036854775808..9223372036854775807): it wraps",
        ],
      });
    },
  );

  it("keeps the rotation and the narrowing warning of a constant wider than the target", () => {
    const r = compile(
      `PROGRAM Main
VAR b : BYTE; END_VAR
b := ROL(16#1FF, 1);
END_PROGRAM
`,
      {},
    );
    expect(r.warnings.map((w) => w.message)).toEqual([
      "Implicit narrowing conversion from INT to BYTE",
    ]);
    expect(r.cppCode).toContain(
      "B = ROL(static_cast<IEC_WORD>(static_cast<WORD_t>(0x1FF)), 1);",
    );
  });
});
