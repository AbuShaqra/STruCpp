// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Forms that passed the check and then failed g++, and small checks: global
 * and program initial values through a REFERENCE TO, positional values on a
 * VAR_OUTPUT, subranges compared with a date or time, a POINTER TO a STRING
 * alias compared, in-outs in a PROPERTY GET, STRING(N) lengths in a TYPE, a
 * type named like an inherited member, REFERENCE TO elements of a structure
 * initializer, a library namespace named like a FUNCTION, the address of a
 * never-bound reference's referent, and members named like a library type's
 * C++ name.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = [
  "+reference_to",
  "+ref_assign",
  "+library_namespaces",
  "+property",
  "+fb_property",
];

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", { features: FEATURES }],
  ["iec-3", { dialect: "iec-3", features: FEATURES }],
  ["--strict", { strict: true, features: FEATURES }],
];

function compiled(
  source: string,
  options: Partial<CompileOptions> = {},
  libraries: StlibArchive[] = [],
): ReturnType<typeof compile> {
  return compile(source, {
    features: FEATURES,
    headerFileName: "generated.hpp",
    ...options,
    libraries: [...BUNDLED, ...libraries],
  });
}

function diagnostics(
  source: string,
  options: Partial<CompileOptions> = {},
  libraries: StlibArchive[] = [],
): { errors: string[]; warnings: string[] } {
  const r = compiled(source, options, libraries);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
  };
}

/** A library archive compiled from `source`, as a consumer loads it. */
function library(source: string, name: string, ns: string): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: ns,
    dependencies: BUNDLED,
    features: FEATURES,
  });
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
}

describe("a global initial value read through a global REFERENCE TO", () => {
  const SRC = `VAR_GLOBAL r : REFERENCE TO INT; gx : INT := r; END_VAR
PROGRAM Main
VAR V : INT; END_VAR
V := gx;
END_PROGRAM
`;
  it("reads the referent, checked", () => {
    const r = compiled(SRC);
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain(
      'inline IEC_INT GX = strucpp::iec_ref(R, "r"',
    );
  });

  it("warns that the never-bound reference faults at start-up (error under iec-3 and --strict)", () => {
    const message =
      "The initial value of global 'gx' reads through the REFERENCE TO 'r', which nothing binds before the globals are created: it faults at start-up; assign 'gx' in a program instead";
    expect(diagnostics(SRC).warnings).toContain(message);
    expect(diagnostics(SRC, MODES[1]![1]).errors).toContain(message);
    expect(diagnostics(SRC, MODES[2]![1]).errors).toContain(message);
  });
});

describe("a PROGRAM local reading an FB's REFERENCE TO member as initial value", () => {
  it("reads the member's referent, checked, as the body does", () => {
    const r = compiled(`TYPE ST : STRUCT v : INT := 3; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO ST; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; R1 : INT := f.r.v; END_VAR
R1 := R1 + 1;
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain('R1(strucpp::iec_ref(F.R, "f.r"');
  });

  it("warns that a never-bound one faults at start-up (error under iec-3 and --strict)", () => {
    const SRC = `FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; R1 : INT := f.r; END_VAR
R1 := R1 + 1;
END_PROGRAM
`;
    const message =
      "The initial value of 'R1' reads through the REFERENCE TO 'f.r', which nothing binds before PROGRAM 'Main' is created: it faults at start-up; assign 'R1' in the program's body instead";
    expect(diagnostics(SRC).warnings).toEqual([message]);
    expect(diagnostics(SRC, MODES[2]![1]).errors).toEqual([message]);
    // One its own initial value binds is not reported
    expect(
      diagnostics(`FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO INT := REF(g); END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL g : INT; END_VAR
PROGRAM Main
VAR f : FB; R1 : INT := f.r; END_VAR
R1 := R1 + 1;
END_PROGRAM
`).warnings,
    ).toEqual([]);
  });
});

describe("a positional argument landing on a FUNCTION's VAR_OUTPUT", () => {
  const fn = (out: string): string => `FUNCTION F : INT
VAR_OUTPUT o : ${out}; END_VAR
VAR_INPUT a : INT; END_VAR
F := a;
END_FUNCTION
`;
  for (const [mode, options] of MODES) {
    it(`refuses a literal or an expression there (${mode})`, () => {
      for (const out of ["ARRAY[*] OF INT", "INT"]) {
        const d = diagnostics(
          `${fn(out)}PROGRAM Main
VAR Y : INT; END_VAR
Y := F(5);
Y := F((Y + 1));
END_PROGRAM
`,
          options,
        );
        expect(d.errors).toEqual([
          "Positional argument 1 of 'F' lands on its VAR_OUTPUT 'o', which needs a variable to store into, not a literal",
          "Positional argument 1 of 'F' lands on its VAR_OUTPUT 'o', which needs a variable to store into, not an expression",
        ]);
      }
    });
  }

  it("keeps a variable there, named outputs and a positional input first", () => {
    for (const call of ["F(arr, 5)", "F(a := 5, o => arr)"]) {
      expect(
        diagnostics(`${fn("ARRAY[*] OF INT")}PROGRAM Main
VAR Y : INT; arr : ARRAY[0..2] OF INT; END_VAR
Y := ${call};
END_PROGRAM
`).errors,
      ).toEqual([]);
    }
  });
});

describe("a subrange compared with a date or time", () => {
  const src = (t: string, v: string): string => `TYPE SR : INT(0..10); END_TYPE
PROGRAM Main
VAR x : INT(0..10) := 3; y : SR := 2; t : ${t} := ${v}; R1 : BOOL; R2 : BOOL; END_VAR
R1 := x > t;
R2 := t = y;
END_PROGRAM
`;
  for (const [t, v] of [
    ["TIME", "T#5ms"],
    ["DATE", "D#2020-01-01"],
    ["TOD", "TOD#01:00:00"],
    ["DT", "DT#2020-01-01-00:00:00"],
  ] as const) {
    it(`is an error with ${t} in every mode, as INT is`, () => {
      for (const [, options] of MODES) {
        expect(diagnostics(src(t, v), options).errors).toEqual([
          `Cannot compare INT with ${t}; a date or time compares only with a date or time of its own kind`,
          `Cannot compare ${t} with INT; a date or time compares only with a date or time of its own kind`,
        ]);
      }
    });
  }

  it("warns with LTIME, an error under iec-3 and --strict", () => {
    const s = src("LTIME", "LTIME#5ms");
    expect(diagnostics(s).warnings).toEqual([
      "Cannot compare INT with LTIME; it compares the raw values (in their units); refused under iec-3 and --strict",
      "Cannot compare LTIME with INT; it compares the raw values (in their units); refused under iec-3 and --strict",
    ]);
    expect(diagnostics(s, MODES[2]![1]).errors).toEqual([
      "Cannot compare INT with LTIME; a date or time compares only with a date or time of its own kind",
      "Cannot compare LTIME with INT; a date or time compares only with a date or time of its own kind",
    ]);
  });
});

describe("a POINTER TO a STRING alias compared with 0", () => {
  it("compares the pointer, not the text", () => {
    const r = compiled(`TYPE SS2 : STRING; END_TYPE
TYPE PSS2 : POINTER TO SS2; END_TYPE
PROGRAM Main
VAR s : SS2; ps : PSS2; R0 : BOOL; END_VAR
R0 := ps = 0;
ps := ADR(s);
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("R0 = PS == 0;");
    expect(r.cppCode).not.toContain("iec_str_cmp(PS");
  });
});

describe("a PROPERTY GET binding an instance member to an in-out", () => {
  const src = (call: string, extra = ""): string => `TYPE AI : INT; END_TYPE
FUNCTION FJ : INT
VAR_IN_OUT io : INT; END_VAR
io := io + 1; FJ := io;
END_FUNCTION
FUNCTION FI : INT
VAR_IN_OUT io : AI; END_VAR
io := io + 1; FI := io;
END_FUNCTION
${extra}FUNCTION_BLOCK FBP
VAR v : INT := 4; END_VAR
PROPERTY P : INT
GET
P := ${call};
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fp : FBP; R3 : INT; END_VAR
R3 := fp.P;
END_PROGRAM
`;
  it("runs the getter as a method, for the same type, an alias and positional", () => {
    for (const call of ["FJ(io := v)", "FI(io := v)", "FJ(v)"]) {
      const r = compiled(src(call));
      expect(r.errors).toEqual([]);
      expect(r.cppCode).toContain(
        "const_cast<FBP*>(this)->__GET_FBP_P(P_result);",
      );
    }
  });

  it("keeps a getter that passes a member by value const", () => {
    const r = compiled(src("ABS(v) + LIMIT(0, v, 10)"));
    expect(r.errors).toEqual([]);
    expect(r.cppCode).not.toContain("__GET_FBP_P");
  });
});

describe("a STRING(N) length in a TYPE or a VAR_GLOBAL", () => {
  const message =
    "The length of STRING(N) must be an integer constant: 'N' is no file-level or library global constant, the only constants a TYPE or file-level VAR_GLOBAL can name";
  it("refuses a name that is no global constant (a POU's own constant)", () => {
    for (const [label, options] of MODES) {
      expect(
        diagnostics(
          `TYPE ASN : STRING(N); END_TYPE
VAR_GLOBAL gs : STRING(N); END_VAR
PROGRAM Main
VAR CONSTANT N : INT := 6; END_VAR
VAR s : ASN; t : STRING(N); END_VAR
s := t;
END_PROGRAM
`,
          options,
        ).errors,
      ).toEqual(
        // iec-3 takes no name as a length
        label === "iec-3"
          ? Array<string>(3).fill(
              "a STRING length written as the name of a constant needs the feature string_length_expressions",
            )
          : [message, message],
      );
    }
  });

  it("names the element type of an ARRAY and a CONFIGURATION's constant as such", () => {
    expect(
      diagnostics(`VAR_GLOBAL ga : ARRAY[0..1] OF STRING(NN); END_VAR
TYPE ASN : STRING(NC); END_TYPE
PROGRAM Main
VAR s : ASN; END_VAR
s := '';
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL CONSTANT NC : INT := 7; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH t : Main;
END_RESOURCE
END_CONFIGURATION
`).errors,
    ).toEqual([
      "The length of STRING(NC) must be an integer constant: 'NC' is a constant of CONFIGURATION 'Cfg', which a TYPE or file-level VAR_GLOBAL cannot name",
      "The length of STRING(NN) must be an integer constant: 'NN' is no file-level or library global constant, the only constants a TYPE or file-level VAR_GLOBAL can name",
    ]);
  });

  it("keeps a library's C++ constants (OSCAT STRING_LENGTH, LIST_LENGTH) in a TYPE, a STRUCT field and a VAR_GLOBAL", () => {
    expect(
      diagnostics(`TYPE ASN : STRING(STRING_LENGTH); END_TYPE
TYPE MSG : STRUCT txt : STRING(STRING_LENGTH); n : INT; END_STRUCT END_TYPE
VAR_GLOBAL gs : STRING(STRING_LENGTH); gl : ARRAY[0..1] OF STRING(LIST_LENGTH); END_VAR
PROGRAM Main
VAR s : ASN; m : MSG; END_VAR
s := gs; m.txt := gl[0];
END_PROGRAM
`).errors,
    ).toEqual([]);
    const r = compileStlib(
      [
        {
          source:
            "TYPE LMSG : STRUCT txt : STRING(STRING_LENGTH); END_STRUCT END_TYPE\n",
          fileName: "lstr.st",
        },
      ],
      {
        name: "lstr",
        version: "1.0.0",
        namespace: "strucpp",
        dependencies: BUNDLED,
      },
    );
    expect(r.errors).toEqual([]);
  });

  it("keeps a global constant there, and a POU's constant in the POU", () => {
    expect(
      diagnostics(`VAR_GLOBAL CONSTANT N : INT := 6; END_VAR
TYPE ASN : STRING(N); END_TYPE
PROGRAM Main
VAR CONSTANT M : INT := 4; END_VAR
VAR s : ASN; t : STRING(M); END_VAR
s := t;
END_PROGRAM
`).errors,
    ).toEqual([]);
  });
});

describe("a type named like an inherited member", () => {
  it("is namespace-qualified in the derived FB, its methods included", () => {
    const r = compiled(`FUNCTION_BLOCK Cnt
VAR_OUTPUT q : INT := 2; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR Cnt : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR c2 : Cnt; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR l : Cnt; END_VAR
l(); M := l.q;
END_METHOD
c2(); o := c2.q + Cnt + M();
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; R1 : INT; END_VAR
d(); R1 := d.o;
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("    ::strucpp::CNT C2;");
    expect(r.cppCode).toContain("::strucpp::CNT L;");
    // The base, which has no such member above it, keeps the plain name
    expect(r.headerCode).toContain("    IEC_INT CNT;");
  });
});

describe("a structure initializer for a REFERENCE TO element", () => {
  const S =
    "TYPE S : STRUCT r : REFERENCE TO INT; k : INT; END_STRUCT; END_TYPE\n";
  it("refuses a value that is no variable, REF(x) or NULL, in every mode", () => {
    for (const [, options] of MODES) {
      expect(
        diagnostics(
          `${S}PROGRAM Main
VAR x : INT := 4; s : S := (r := x + 1); END_VAR
x := s.k;
END_PROGRAM
`,
          options,
        ).errors,
      ).toContain(
        "Element 'r' of S is a REFERENCE TO: an initializer binds it only to a variable: := x or := REF(x)",
      );
    }
  });

  it("binds it with REF(x) and leaves it unbound with NULL", () => {
    const r =
      compiled(`${S}VAR_GLOBAL g : INT := 4; gs : S := (r := REF(g), k := 2); END_VAR
PROGRAM Main
VAR y : INT := 9; s : S := (r := REF(y)); n : S := (r := NULL); END_VAR
y := s.r + n.k;
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    // Only a variable of the exact target type binds: no converted temporary
    expect(r.headerCode).toContain(
      "v0.R.bind(static_cast<typename decltype(v0.R)::target_type&>(G)); v0.K = 2;",
    );
    expect(r.cppCode).toContain(
      "v0.R.bind(static_cast<typename decltype(v0.R)::target_type&>(Y));",
    );
    expect(r.cppCode).toContain("(void)v0.R;");
  });

  it("checks REF(x) as a REF(x) initial value: the type, an alias, a constant", () => {
    const d = diagnostics(`TYPE MyInt : INT; END_TYPE
${S}FUNCTION_BLOCK FB
VAR_INPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gd : DINT := 70000; gs : S := (r := REF(gd)); END_VAR
PROGRAM Main
VAR CONSTANT c : INT := 4; END_VAR
VAR d : DINT; w : WORD; ma : MyInt; s1 : S := (r := REF(d)); s2 : S := (r := REF(w));
  s3 : S := (r := REF(ma)); s4 : S := (r := REF(c)); f : FB := (r := REF(d)); END_VAR
d := s1.k;
END_PROGRAM
`);
    expect(d.errors).toEqual([
      "REFERENCE TO INT cannot refer to a DINT variable",
      "REFERENCE TO INT cannot refer to a WORD variable",
      "REFERENCE TO 'r' cannot be bound to the constant 'c'",
      "REFERENCE TO INT cannot refer to a DINT variable",
      "REFERENCE TO INT cannot refer to a DINT variable",
    ]);
  });

  it("binds REF(x) of a variable of an elementary alias, as a REF(x) initial value", () => {
    expect(
      diagnostics(`TYPE MyInt : INT; END_TYPE
${S}PROGRAM Main
VAR ma : MyInt := 5; s1 : S := (r := REF(ma)); END_VAR
ma := s1.k;
END_PROGRAM
`).errors,
    ).toEqual([]);
  });

  it("checks REF(p^) by the pointer's target type", () => {
    expect(
      diagnostics(`${S}VAR_GLOBAL gd : DINT := 7; pd : POINTER TO DINT := ADR(gd); END_VAR
PROGRAM Main
VAR s : S := (r := REF(pd^)); END_VAR
gd := s.k;
END_PROGRAM
`).errors,
    ).toEqual(["REFERENCE TO INT cannot refer to a DINT variable"]);
  });

  it("binds it in a TYPE default of a STRUCT alias", () => {
    const r = compiled(`VAR_GLOBAL gx : INT := 6; END_VAR
${S}TYPE S2 : S := (r := REF(gx)); END_TYPE
PROGRAM Main
VAR a : S2; R1 : INT; END_VAR
R1 := a.r;
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("v0.R.bind(");
  });
});

describe("a library namespace named like a library FUNCTION", () => {
  it("qualifies a constant in an ARRAY bound (LN.NEG)", () => {
    const lib = library(
      "VAR_GLOBAL CONSTANT NEG : INT := 3; END_VAR\n",
      "lneg",
      "LN",
    );
    const d = diagnostics(
      `PROGRAM Main
VAR a : ARRAY[0..LN.NEG] OF INT; Y : DINT; END_VAR
Y := UPPER_BOUND(a, 1);
END_PROGRAM
`,
      {},
      [lib],
    );
    expect(d.errors).toEqual([]);
  });
});

describe("the address of a never-bound REFERENCE TO's referent in a global's initial value", () => {
  const SRC = `FUNCTION_BLOCK FB_R
VAR_OUTPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FB_R; gp : POINTER TO INT := ADR(gfb.r); gq : REF_TO INT := REF(gfb.r); END_VAR
PROGRAM Main
VAR V : INT; END_VAR
V := 1;
END_PROGRAM
`;
  const message = (g: string): string =>
    `The initial value of global '${g}' takes the address of what the REFERENCE TO 'gfb.r' refers to, which nothing binds before the globals are created: it faults at start-up; assign '${g}' in a program instead`;
  it("warns by default, an error under --strict", () => {
    expect(diagnostics(SRC).warnings).toEqual([message("gp"), message("gq")]);
    expect(diagnostics(SRC, MODES[2]![1]).errors).toEqual([
      message("gp"),
      message("gq"),
    ]);
  });

  it("stays silent for ADR of a never-bound global REFERENCE TO itself (its own storage)", () => {
    expect(
      diagnostics(`VAR_GLOBAL y : INT := 7; r : REFERENCE TO INT; gp : POINTER TO INT := ADR(r); END_VAR
PROGRAM Main
VAR V : INT; END_VAR
r REF= y; V := r;
END_PROGRAM
`).warnings,
    ).toEqual([]);
  });

  it("stays silent for a SIZEOF and for a reference a program binds first", () => {
    expect(
      diagnostics(`FUNCTION_BLOCK FB_R
VAR_OUTPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FB_R; gs : UDINT := SIZEOF(gfb.r); END_VAR
PROGRAM Main
VAR V : INT; END_VAR
V := 1;
END_PROGRAM
`).warnings,
    ).toEqual([]);
  });
});

describe("a member named like the C++ name of a library type its scope uses", () => {
  it("is renamed in a STRUCT and an FB", () => {
    const lib = library(
      `TYPE LT : STRUCT a : INT := 7; END_STRUCT; END_TYPE
FUNCTION_BLOCK LIMIT
VAR_OUTPUT o : INT := 3; END_VAR
END_FUNCTION_BLOCK
`,
      "lnames",
      "LA",
    );
    const r = compiled(
      `TYPE U : STRUCT LT__L : INT := 4; s : LT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR LIMIT__L : INT := 2; h : LIMIT; END_VAR
VAR_OUTPUT o : INT; END_VAR
h(); o := h.o + LIMIT__L;
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : U; f : FB; R1 : INT; END_VAR
f(); R1 := u.s.a + u.LT__L + f.o;
END_PROGRAM
`,
      {},
      [lib],
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("LT__L_");
    expect(r.headerCode).toContain("LIMIT__L_");
  });
});

describe("initial values and a REFERENCE TO only an FB_init binds", () => {
  const PROG = `TYPE ST : STRUCT v : INT := 3; END_STRUCT; END_TYPE
VAR_GLOBAL g : ST; END_VAR
FUNCTION_BLOCK FB2
VAR_OUTPUT r : REFERENCE TO ST; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
r REF= g;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f2 : FB2; R2 : INT := f2.r.v; END_VAR
R2 := R2 + 1;
END_PROGRAM
`;
  it("warns that FB_init runs after them, with the feature fb_init (error under --strict)", () => {
    const message =
      "The initial value of 'R2' reads through the REFERENCE TO 'f2.r', which only an FB_init binds, and FB_init runs after PROGRAM 'Main' is created: it faults at start-up; assign 'R2' in the program's body instead";
    const on = { features: [...FEATURES, "+fb_init"] };
    expect(diagnostics(PROG, on).warnings).toEqual([message]);
    expect(diagnostics(PROG, { ...on, strict: true }).errors).toEqual([
      message,
    ]);
  });

  it("gives the never-bound warning without the feature (FB_init does not run)", () => {
    expect(diagnostics(PROG).warnings).toContain(
      "The initial value of 'R2' reads through the REFERENCE TO 'f2.r', which nothing binds before PROGRAM 'Main' is created: it faults at start-up; assign 'R2' in the program's body instead",
    );
  });

  it("stays silent for a global created after the FB_init that binds its reference", () => {
    const d = diagnostics(
      `FUNCTION_BLOCK Binder
VAR_EXTERNAL y : INT; r : REFERENCE TO INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
r REF= y;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL y : INT := 7; r : REFERENCE TO INT; b : Binder; gx : INT := r; END_VAR
PROGRAM Main
VAR V : INT; END_VAR
V := gx;
END_PROGRAM
`,
      { features: [...FEATURES, "+fb_init"] },
    );
    expect(d.errors).toEqual([]);
    expect(d.warnings).toEqual([]);
  });
});

describe("ADR or REF of a never-bound REFERENCE TO in a PROGRAM initial value", () => {
  it("keeps the reference's own storage and warns nothing", () => {
    const r = compiled(`FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; lr : REFERENCE TO INT; p : POINTER TO INT := ADR(f.r); q : POINTER TO INT := ADR(lr); END_VAR
p := q;
END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.cppCode).not.toContain("iec_ref(");
  });
});
