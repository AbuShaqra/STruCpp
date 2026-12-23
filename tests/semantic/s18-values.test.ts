// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Untyped constant rotations and shifts in their target's width inside
 * arithmetic, conversions and MOVE, a negative rotated constant, ADR of a
 * global REFERENCE TO in a body, real arithmetic through a dereferenced
 * pointer, a global hidden by a renamed member, and FB_init reads the
 * start-up order makes stale.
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

/** The modes that refuse what the default mode warns about. */
const REFUSING: Record<string, Partial<CompileOptions>> = {
  iec3: MODES.iec3!,
  strict: MODES.strict!,
};

describe("ROL and ROR of an untyped constant in arithmetic, a conversion or MOVE", () => {
  const src = `PROGRAM Main
VAR lw : LWORD; d : DWORD; d2 : DWORD; lw2 : LWORD; li : LINT; w : WORD; END_VAR
lw := ROL(16#1, 40) + 1;
d := ROL(1, 31) + 0;
lw := ROR(1, 1) OR 0;
lw2 := DWORD_TO_LWORD(ROL(1, 31));
d2 := MOVE(ROR(1, 1));
li := ROL(1, 40) * 2;
w := ROL(1, 17) + 0;
END_PROGRAM
`;
  it("rotates in the target's width (a conversion's: its source type's), 64-bit arithmetic in LINT", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "LW = strucpp::iec_add<LINT_t>({ROL(static_cast<IEC_LWORD>(static_cast<LWORD_t>(0x1)), 40), 1});",
    );
    expect(r.cppCode).toContain(
      "D = strucpp::iec_add<DINT_t>({ROL(static_cast<IEC_DWORD>(static_cast<DWORD_t>(1)), 31), 0});",
    );
    expect(r.cppCode).toContain(
      "LW = (ROR(static_cast<IEC_LWORD>(static_cast<LWORD_t>(1)), 1)) | (0);",
    );
    expect(r.cppCode).toContain(
      "LW2 = TO_LWORD(static_cast<DWORD_t>(ROL(static_cast<IEC_DWORD>(static_cast<DWORD_t>(1)), 31)));",
    );
    expect(r.cppCode).toContain(
      "D2 = MOVE(ROR(static_cast<IEC_DWORD>(static_cast<DWORD_t>(1)), 1));",
    );
    expect(r.cppCode).toContain(
      "LI = strucpp::iec_mul<LINT_t>({ROL(static_cast<IEC_LWORD>(static_cast<LWORD_t>(1)), 40), 2});",
    );
    // A 16-bit target rotates as before
    expect(r.cppCode).toContain(
      "W = strucpp::iec_add<DINT_t>({ROL(static_cast<IEC_WORD>(static_cast<WORD_t>(1)), 17), 0});",
    );
  });

  it.each(Object.entries(MODES))("adds no diagnostic (%s)", (_m, options) => {
    expect(diags(src, options)).toEqual({ errors: [], warnings: [] });
  });
});

describe("ROL and ROR of a negative untyped constant", () => {
  const src = `PROGRAM Main
VAR d : DWORD; lw : LWORD; w : WORD; b : BOOL; END_VAR
d := ROL(-2, 1);
lw := ROR(-2, 1);
w := ROL(-2, 1);
b := ROL(-2, 1) = 65533;
END_PROGRAM
`;
  const message = (
    fn: string,
    col: number,
    line: number,
    width: string,
  ): string =>
    `${line}:${col}: ${fn} takes a bit string (ANY_BIT, IEC 61131-3 Table 30), not the negative constant -2: it is rotated as its two's complement in ${width}`;
  const expected = [
    message("ROL", 10, 3, "a DWORD"),
    message("ROR", 11, 4, "an LWORD"),
    message("ROL", 10, 5, "a WORD"),
    message("ROL", 10, 6, "a WORD"),
  ];

  it("rotates its two's complement in the target's width", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "D = ROL(static_cast<IEC_DWORD>(static_cast<DWORD_t>(-2)), 1);",
    );
    expect(r.cppCode).toContain(
      "LW = ROR(static_cast<IEC_LWORD>(static_cast<LWORD_t>(-2)), 1);",
    );
  });

  it("warns by default", () => {
    expect(diags(src)).toEqual({ errors: [], warnings: expected });
  });

  it.each(Object.entries(REFUSING))("is refused (%s)", (_m, options) => {
    expect(diags(src, options)).toEqual({ errors: expected, warnings: [] });
  });

  it("names a WORD where the constant does not fit its target", () => {
    expect(
      diags(`PROGRAM Main
VAR b : BYTE; END_VAR
b := ROL(-200, 1);
END_PROGRAM
`).warnings,
    ).toContain(
      "3:10: ROL takes a bit string (ANY_BIT, IEC 61131-3 Table 30), not the negative constant -200: it is rotated as its two's complement in a WORD",
    );
  });

  it("leaves a non-negative constant alone", () => {
    expect(diags(src.replace(/-2/g, "2"))).toEqual({
      errors: [],
      warnings: [],
    });
  });
});

describe("an untyped constant shift into LREAL, nested, or in a multiplication", () => {
  const src = `PROGRAM Main
VAR r1 : LREAL; r2 : LREAL; l1, l2, l3, l4, l5 : LINT; d : DINT; END_VAR
r1 := SHL(1, 40) + 1;
r2 := SHL(1, 40);
l1 := SHR(SHL(1, 40), 1) + 1;
l2 := SHL(1, 30) * 4;
l3 := SHR(SHL(1, 40), 20);
l4 := SHL(1, 20) * 4;
d := SHL(1, 20) * 4;
l5 := SHL(1, 30) * 2 * 2 / 8;
END_PROGRAM
`;
  it("shifts as an LWORD and computes in LINT where a value on the way leaves DINT", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "R1 = strucpp::iec_add<LINT_t>({SHL(static_cast<LWORD_t>(1), 40), 1});",
    );
    expect(r.cppCode).toContain("R2 = SHL(static_cast<LWORD_t>(1), 40);");
    expect(r.cppCode).toContain(
      "L1 = strucpp::iec_add<LINT_t>({SHR(static_cast<LWORD_t>(SHL(static_cast<LWORD_t>(1), 40)), 1), 1});",
    );
    expect(r.cppCode).toContain(
      "L2 = strucpp::iec_mul<LINT_t>({SHL(static_cast<LWORD_t>(1), 30), 4});",
    );
    expect(r.cppCode).toContain(
      "L3 = SHR(static_cast<LWORD_t>(SHL(static_cast<LWORD_t>(1), 40)), 20);",
    );
    expect(r.cppCode).toContain(
      "L5 = strucpp::iec_mul<LINT_t>({strucpp::iec_mul<LINT_t>({SHL(static_cast<LWORD_t>(1), 30), 2}), 2}) / 8;",
    );
    // Within DINT all the way, or a 32-bit target: unchanged
    expect(r.cppCode).toContain(
      "L4 = strucpp::iec_mul<DINT_t>({SHL(1, 20), 4});",
    );
    expect(r.cppCode).toContain(
      "D = strucpp::iec_mul<DINT_t>({SHL(1, 20), 4});",
    );
  });

  it.each(Object.entries(MODES))("adds no diagnostic (%s)", (_m, options) => {
    expect(diags(src, options)).toEqual({ errors: [], warnings: [] });
  });
});

const POINTERS = ["+pointer_to", "+reference_to", "+ref_assign"];

describe("ADR of a global REFERENCE TO", () => {
  const src = `VAR_GLOBAL x : INT := 5; r : REFERENCE TO INT; END_VAR
FUNCTION_BLOCK FB
VAR p : POINTER TO INT := ADR(r); q : POINTER TO INT; END_VAR
q := ADR(r);
END_FUNCTION_BLOCK
FUNCTION FN : DINT
VAR p : POINTER TO INT; END_VAR
p := ADR(r); FN := p^;
END_FUNCTION
PROGRAM Main
VAR n : DINT; p : POINTER TO INT; b : BOOL; END_VAR
r REF= x;
p := ADR(r); n := p^;
b := ADR(r) = ADR(x);
END_PROGRAM
`;
  it("is in a body the address of what it is bound to; an initial value keeps the reference", () => {
    const r = compile(src, { features: POINTERS });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      'P = &(strucpp::iec_ref(R, "r", strucpp::iec_site{"MAIN", 13}));',
    );
    expect(r.cppCode).toContain(
      'B = &(strucpp::iec_ref(R, "r", strucpp::iec_site{"MAIN", 14})) == &(X);',
    );
    expect(r.cppCode).toContain(
      'Q = &(strucpp::iec_ref(R, "r", strucpp::iec_site{"FB", 4}));',
    );
    expect(r.cppCode).toContain(
      'P = &(strucpp::iec_ref(R, "r", strucpp::iec_site{"FN", 8}));',
    );
    expect(r.cppCode).toContain(": P(&(R))");
  });

  it.each(Object.entries(MODES))("adds no diagnostic (%s)", (_m, options) => {
    expect(diags(src, { ...options, features: POINTERS })).toEqual({
      errors: [],
      warnings: [],
    });
  });
});

describe("REAL arithmetic through a dereferenced STRUCT pointer with a LINT", () => {
  const src = `TYPE ST : STRUCT r : REAL := 7.5; END_STRUCT; END_TYPE
PROGRAM Main
VAR a, b : LREAL; s : ST; ps : POINTER TO ST; li : LINT; d : LINT; e : LINT; END_VAR
ps := ADR(s);
a := ps^.r + li;
b := li * ps^.r;
d := li + e;
END_PROGRAM
`;
  it("is computed as real, not wrapped as LINT", () => {
    const r = compile(src, { features: ["+pointer_to"] });
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      'A = (*strucpp::iec_deref(PS, strucpp::iec_site{"MAIN", 5})).R + LI;',
    );
    expect(r.cppCode).toContain(
      'B = LI * (*strucpp::iec_deref(PS, strucpp::iec_site{"MAIN", 6})).R;',
    );
    expect(r.cppCode).toContain("D = strucpp::iec_add<LINT_t>({LI, E});");
  });

  it.each(Object.entries(MODES))("adds no diagnostic (%s)", (_m, options) => {
    expect(diags(src, { ...options, features: ["+pointer_to"] })).toEqual({
      errors: [],
      warnings: [],
    });
  });
});

describe("a global named as a member renamed for a METHOD", () => {
  const src = `VAR_GLOBAL start_ : INT := 4; END_VAR
FUNCTION_BLOCK FB
VAR start : INT := 1; END_VAR
VAR_EXTERNAL start_ : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Start : INT
Start := 5 + start_;
END_METHOD
o := start * 100 + Start() * 10 + start_;
start_ := start_ + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBD EXTENDS FB
VAR_EXTERNAL start_ : INT; END_VAR
VAR_OUTPUT od : INT; END_VAR
od := start_ + start;
END_FUNCTION_BLOCK
PROGRAM Main
VAR n : DINT; f : FB; END_VAR
f(); n := f.o + start_;
END_PROGRAM
`;
  it("is reached namespace-qualified, beside the member", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "O = strucpp::iec_add<DINT_t>({strucpp::iec_add<DINT_t>({strucpp::iec_mul<DINT_t>({START_, 100}), strucpp::iec_mul<DINT_t>({START(), 10})}), ::strucpp::START_});",
    );
    expect(r.cppCode).toContain(
      "::strucpp::START_ = strucpp::iec_add<DINT_t>({::strucpp::START_, 1});",
    );
    expect(r.cppCode).toContain(
      "START_result = strucpp::iec_add<DINT_t>({5, ::strucpp::START_});",
    );
    // A derived block's own VAR_EXTERNAL beside the inherited member
    expect(r.cppCode).toContain(
      "OD = strucpp::iec_add<DINT_t>({::strucpp::START_, START_});",
    );
    // Outside the block the global keeps its plain name
    expect(r.cppCode).toContain("N = strucpp::iec_add<DINT_t>({F.O, START_});");
  });

  it.each(Object.entries({ def: MODES.def!, strict: MODES.strict! }))(
    "adds no diagnostic (%s)",
    (_m, options) => {
      expect(diags(src, options)).toEqual({ errors: [], warnings: [] });
    },
  );
});

const FBS = `VAR_GLOBAL g : INT := 1; END_VAR
FUNCTION_BLOCK FBA
VAR_EXTERNAL g : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
g := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBB
VAR_EXTERNAL g : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
o := g;
END_METHOD
END_FUNCTION_BLOCK
`;

describe("an FB_init reading a global a later instance's FB_init stores", () => {
  const src = `${FBS}VAR_GLOBAL b1 : FBB; a : FBA; b2 : FBB; END_VAR
PROGRAM Main
VAR n : DINT; c1 : FBB; c : FBA; END_VAR
n := b1.o + b2.o + c1.o;
END_PROGRAM
`;
  const expected = [
    "17:12: The FB_init of 'b1' reads 'g' before the FB_init of 'a', declared after it, stores into it: FB_init runs in declaration order",
    "19:15: The FB_init of 'Main.c1' reads 'g' before the FB_init of 'Main.c', declared after it, stores into it: FB_init runs in declaration order",
  ];
  const opts = (o: Partial<CompileOptions>): Partial<CompileOptions> => ({
    ...o,
    features: ["+fb_init"],
  });

  it("keeps the declaration order and warns by default", () => {
    expect(diags(src, opts({}))).toEqual({ errors: [], warnings: expected });
    const r = compile(src, opts({}));
    const init = r.headerCode.indexOf("__fb_init_segment2");
    expect(init).toBeGreaterThan(0);
    const body = r.headerCode.slice(init);
    expect(body.indexOf("B1.FBB::FB_INIT")).toBeLessThan(
      body.indexOf("A.FBA::FB_INIT"),
    );
  });

  it.each(Object.entries(REFUSING))("is refused (%s)", (_m, options) => {
    expect(diags(src, opts(options))).toEqual({
      errors: expected,
      warnings: [],
    });
  });

  it("is silent where the store runs first, or the reader stores there too", () => {
    const before = `${FBS}VAR_GLOBAL h : INT; END_VAR
FUNCTION_BLOCK FBC
VAR_EXTERNAL h : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
h := h + 1;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL a1 : FBA; a2 : FBA; b1 : FBB; c1 : FBC; c2 : FBC; END_VAR
PROGRAM Main
VAR n : DINT; END_VAR
n := b1.o;
END_PROGRAM
`;
    for (const options of Object.values(MODES)) {
      expect(diags(before, opts(options))).toEqual({
        errors: [],
        warnings: [],
      });
    }
  });

  it("matches by field and constant index: another part is no stale read", () => {
    const parts = `TYPE ST : STRUCT a : INT := 1; b : INT := 2; END_STRUCT; END_TYPE
VAR_GLOBAL g : ST; arr : ARRAY[0..3] OF INT; END_VAR
FUNCTION_BLOCK FBW
VAR_EXTERNAL g : ST; arr : ARRAY[0..3] OF INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
g.a := 5; arr[0] := 9;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBR
VAR_EXTERNAL g : ST; arr : ARRAY[0..3] OF INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
o := g.b + arr[3];
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL rd : FBR; w : FBW; END_VAR
PROGRAM Main
VAR n : DINT; END_VAR
n := rd.o;
END_PROGRAM
`;
    for (const options of Object.values(MODES)) {
      expect(diags(parts, opts(options))).toEqual({
        errors: [],
        warnings: [],
      });
      // Only the array read, of another element
      expect(
        diags(parts.replace("g.b + arr[3]", "arr[3]"), opts(options)),
      ).toEqual({ errors: [], warnings: [] });
    }
    // The same field is a stale read
    expect(diags(parts.replace("g.b + arr[3]", "g.a"), opts({}))).toEqual({
      errors: [],
      warnings: [
        "18:12: The FB_init of 'rd' reads 'g' before the FB_init of 'w', declared after it, stores into it: FB_init runs in declaration order",
      ],
    });
  });

  it("follows the path a called FUNCTION reads; one through a pointer only warns", () => {
    const called = `TYPE ST : STRUCT a : INT := 1; b : INT := 2; END_STRUCT; END_TYPE
VAR_GLOBAL g : ST; END_VAR
FUNCTION GetA : INT
VAR_EXTERNAL g : ST; END_VAR
GetA := g.a;
END_FUNCTION
FUNCTION_BLOCK FBW
VAR_EXTERNAL g : ST; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
g.b := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
o := GetA();
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL rd : FBR; w : FBW; END_VAR
PROGRAM Main
VAR n : DINT; END_VAR
n := rd.o;
END_PROGRAM
`;
    const pointers = (o: Partial<CompileOptions>): Partial<CompileOptions> => ({
      ...o,
      features: ["+fb_init", "+pointer_to"],
    });
    for (const options of Object.values(MODES)) {
      expect(diags(called, opts(options))).toEqual({
        errors: [],
        warnings: [],
      });
    }
    // The same field through the FUNCTION is a stale read
    expect(diags(called.replace("g.b := 5;", "g.a := 5;"), opts({}))).toEqual({
      errors: [],
      warnings: [
        "21:12: The FB_init of 'rd' reads 'g' before the FB_init of 'w', declared after it, stores into it: FB_init runs in declaration order",
      ],
    });
    // Through a pointer the part read is not known: a warning in every mode
    const viaPointer = called
      .replace(
        "VAR_OUTPUT o : INT; END_VAR",
        "VAR_EXTERNAL g : ST; END_VAR\nVAR_OUTPUT o : INT; END_VAR\nVAR p : POINTER TO ST; END_VAR",
      )
      .replace("o := GetA();", "p := ADR(g); o := p^.a;");
    for (const options of Object.values(MODES)) {
      if (options === MODES.iec3) continue;
      expect(diags(viaPointer, pointers(options))).toEqual({
        errors: [],
        warnings: [
          "23:12: The FB_init of 'rd' may read 'g' through a pointer or reference (or a type it cannot resolve) before the FB_init of 'w', declared after it, stores into it: the read may be stale",
        ],
      });
    }
  });

  it("is silent where an earlier instance's FB_init already stores what it reads", () => {
    const earlier = `VAR_GLOBAL g : INT := 1; h : INT := 0; END_VAR
FUNCTION_BLOCK FBW
VAR_EXTERNAL g : INT; h : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
h := g; g := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBR
VAR_EXTERNAL g : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
o := g;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL w1 : FBW; rd : FBR; w2 : FBW; END_VAR
PROGRAM Main
VAR n : DINT; END_VAR
n := rd.o + h;
END_PROGRAM
`;
    for (const options of Object.values(MODES)) {
      expect(diags(earlier, opts(options))).toEqual({
        errors: [],
        warnings: [],
      });
    }
  });

  it("is silent without the feature fb_init", () => {
    expect(diags(src).errors).not.toContain(expected[0]);
    expect(diags(src).warnings).not.toContain(expected[0]);
  });
});

describe("a global's initial value reading a PROGRAM instance member's FB_init store", () => {
  const src = `${FBS}VAR_GLOBAL gv : INT := g; END_VAR
PROGRAM PW
VAR a : FBA; END_VAR
END_PROGRAM
PROGRAM Main
VAR_EXTERNAL gv : INT; END_VAR
VAR n : DINT; END_VAR
n := gv;
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P0 WITH T : PW;
PROGRAM P1 WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;
  const opts = (o: Partial<CompileOptions>): Partial<CompileOptions> => ({
    ...o,
    features: ["+fb_init"],
  });

  it("warns by default", () => {
    expect(diags(src, opts({}))).toEqual({
      errors: [],
      warnings: [
        "17:24: The initial value of global 'gv' reads 'g' before the FB_init of 'P0.a' stores into it (the PROGRAM instances are created after the globals); assign 'gv' in a program instead",
      ],
    });
  });

  it.each(Object.entries(REFUSING))(
    "stays refused as a read of a global that is no CONSTANT (%s)",
    (_m, options) => {
      expect(diags(src, opts(options))).toEqual({
        errors: [
          "17:24: The initial value of global 'gv' reads global 'g', which is no CONSTANT: an initial value is a constant expression",
        ],
        warnings: [],
      });
    },
  );

  it("is silent where no instance of the PROGRAM is configured", () => {
    expect(
      diags(src.replace("PROGRAM P0 WITH T : PW;\n", ""), opts({})),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe("an untyped constant rotation or shift compared with a typed operand", () => {
  const src = `PROGRAM Main
VAR k : DINT; li : LINT; w : WORD; b1, b2, b3, b4 : BOOL; END_VAR
b1 := ROL(1, 20) + 0 = k;
b2 := SHL(1, 30) * 4 = li;
b3 := ROL(1, 20) + 0 = w;
b4 := ROL(1, 20) + 0 = 16;
END_PROGRAM
`;
  it("takes the other operand's width where it is wider than 16 bits", () => {
    const r = compile(src, {});
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain(
      "B1 = strucpp::iec_add<DINT_t>({ROL(static_cast<IEC_DWORD>(static_cast<DWORD_t>(1)), 20), 0}) == K;",
    );
    expect(r.cppCode).toContain(
      "B2 = strucpp::iec_mul<LINT_t>({SHL(static_cast<LWORD_t>(1), 30), 4}) == LI;",
    );
    // A WORD operand, or two untyped constants: as before
    expect(r.cppCode).toContain(
      "B3 = strucpp::iec_add<DINT_t>({ROL(static_cast<IEC_WORD>(static_cast<WORD_t>(1)), 20), 0}) == W;",
    );
    expect(r.cppCode).toContain(
      "B4 = strucpp::iec_add<DINT_t>({ROL(static_cast<IEC_WORD>(static_cast<WORD_t>(1)), 20), 0}) == 16;",
    );
  });

  it.each(Object.entries(MODES))("adds no diagnostic (%s)", (_m, options) => {
    expect(diags(src, options)).toEqual({ errors: [], warnings: [] });
  });
});
