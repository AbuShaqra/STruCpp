/**
 * Global initial values: what an iec-3 / --strict constant expression reads,
 * the order a method call on a global FB imposes, the type check every
 * elementary global's initial value gets (as a POU variable's), and
 * VAR_EXTERNAL CONSTANT without an initial value.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const located = (r: ReturnType<typeof compile>): string[] =>
  r.errors.map((e) => `${e.line}:${e.column} ${e.message}`);

const refusal = (global: string, read: string): string =>
  `The initial value of global '${global}' reads global '${read}', which is no CONSTANT: an initial value is a constant expression`;

const STRICT_MODES = [
  ["iec-3", { dialect: "iec-3" }],
  ["strict", { strict: true }],
] as const;

const METHOD_CALL = `FUNCTION_BLOCK FB_A
VAR v : INT := 3; END_VAR
METHOD PUBLIC M : INT
M := v;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  x : INT := f.M();
  f : FB_A;
END_VAR
PROGRAM Main VAR n : INT; END_VAR n := x; END_PROGRAM
`;

describe("global initial values", () => {
  it("accept a dereference inside ADR, and a method call on an FB global, with no dialect flag", () => {
    expect(
      compile(`VAR_GLOBAL x : INT := 5; p : POINTER TO INT := ADR(x);
pa : POINTER TO ARRAY[1..3] OF INT; q1 : POINTER TO INT := ADR(p^); q2 : POINTER TO INT := ADR(pa^[1]); END_VAR
PROGRAM Main VAR n : INT; END_VAR n := q1^; END_PROGRAM
`).errors,
    ).toEqual([]);
    expect(compile(METHOD_CALL).errors).toEqual([]);
  });

  it("emit a global calling a method of an FB global after it", () => {
    const r = compile(METHOD_CALL);
    expect(r.errors).toEqual([]);
    const f = r.headerCode.indexOf("FB_A F{}");
    const x = r.headerCode.indexOf("IEC_INT X = F.M()");
    expect(f).toBeGreaterThan(0);
    expect(x).toBeGreaterThan(f);
  });

  for (const [label, options] of STRICT_MODES) {
    it(`refuse a dereference of a non-CONSTANT pointer inside ADR (${label})`, () => {
      expect(
        located(
          compile(
            `VAR_GLOBAL x : INT := 5; p : POINTER TO INT := ADR(x);
pa : POINTER TO ARRAY[1..3] OF INT; q1 : POINTER TO INT := ADR(p^); q2 : POINTER TO INT := ADR(pa^[1]); END_VAR
PROGRAM Main VAR n : INT; END_VAR n := q1^; END_PROGRAM
`,
            { ...options, features: ["+pointer_to"] },
          ),
        ),
      ).toEqual([`2:64 ${refusal("q1", "p")}`, `2:96 ${refusal("q2", "pa")}`]);
    });

    it(`refuse a dereference of a non-CONSTANT reference inside REF (${label})`, () => {
      expect(
        located(
          compile(
            `VAR_GLOBAL x : INT := 5; r : REF_TO INT := REF(x); r2 : REF_TO INT := REF(r^); END_VAR
PROGRAM Main VAR n : INT; END_VAR n := r2^; END_PROGRAM
`,
            options,
          ),
        ),
      ).toEqual([`1:75 ${refusal("r2", "r")}`]);
    });

    it(`refuse a method call on a non-CONSTANT FB global (${label})`, () => {
      expect(located(compile(METHOD_CALL, options))).toEqual([
        `8:14 ${refusal("x", "f")}`,
      ]);
    });

    it(`accept standard functions with named arguments in any order (${label})`, () => {
      expect(
        compile(
          `VAR_GLOBAL CONSTANT d : DINT := 1; END_VAR
VAR_GLOBAL arr : ARRAY[1..3] OF INT; m2 : ARRAY[1..3, 0..5] OF INT;
u1 : DINT := UPPER_BOUND(DIM := d, ARR := arr);
u2 : DINT := LOWER_BOUND(DIM := 2, ARR := m2);
u3 : DINT := UPPER_BOUND(DIM := d + 1, ARR := m2);
l1 : INT := LIMIT(MX := 10, IN := 5, MN := 0);
s1 : INT := SEL(IN1 := 3, G := TRUE, IN0 := 2);
x1 : INT := MUX(IN1 := 3, K := 0, IN0 := 2);
m1 : INT := MAX(IN2 := 3, IN1 := 4);
END_VAR
PROGRAM Main VAR n : DINT; END_VAR n := u1 + u2 + u3; END_PROGRAM
`,
          options,
        ).errors,
      ).toEqual([]);
    });

    it(`report a duplicate RESOURCE global once, not as a non-CONSTANT read (${label})`, () => {
      const config = (outer: string, inner: string): string =>
        `VAR_GLOBAL CONSTANT k : INT := 1; END_VAR
CONFIGURATION C
${outer}
RESOURCE R ON PLC
${inner}
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main END_PROGRAM
`;
      const messages = (src: string): string[] =>
        compile(src, options).errors.map((e) => e.message);
      expect(
        messages(
          config(
            "",
            "VAR_GLOBAL CONSTANT a : INT := 1; END_VAR VAR_GLOBAL a : INT := 2; b : INT := a; END_VAR",
          ),
        ),
      ).toEqual(["Symbol 'a' already defined in scope 'C.R'"]);
      expect(
        messages(
          config(
            "VAR_GLOBAL CONSTANT a : INT := 1; END_VAR",
            "VAR_GLOBAL a : INT := 2; b : INT := a; END_VAR",
          ),
        ),
      ).toEqual([
        "Global 'a' of RESOURCE 'R' is also declared by CONFIGURATION 'C'; the globals of a configuration and its resources need distinct names",
      ]);
      expect(
        messages(config("", "VAR_GLOBAL k : INT := 2; b : INT := k; END_VAR")),
      ).toEqual([
        "Global 'k' of CONFIGURATION C is also declared in a top-level VAR_GLOBAL; rename one of them",
      ]);
    });
  }
});

describe("a call in a global's initial value", () => {
  const FBS = `INTERFACE I_A
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_A IMPLEMENTS I_A
METHOD M : INT
M := gy;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_I
VAR it : I_A; END_VAR
METHOD M : INT
M := it.M();
END_METHOD
END_FUNCTION_BLOCK
`;

  it("creates the global after the globals the called method reads", () => {
    const r =
      compile(`${FBS}VAR_GLOBAL x : INT := f.M(); f : FB_A; gy : INT := 4; END_VAR
PROGRAM Main END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.headerCode.indexOf("IEC_INT X = F.M()")).toBeGreaterThan(
      r.headerCode.indexOf("IEC_INT GY = 4"),
    );
  });

  it("follows a call through an interface to its implementers or bound instance", () => {
    const r = compile(`${FBS}VAR_GLOBAL
  z : INT := fi.M();
  i : I_A := f;
  v : INT := i.M();
  f : FB_A; fi : FB_I; gy : INT := 4;
END_VAR
PROGRAM Main END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    const gy = r.headerCode.indexOf("IEC_INT GY = 4");
    expect(r.headerCode.indexOf("IEC_INT Z =")).toBeGreaterThan(gy);
    expect(r.headerCode.indexOf("IEC_INT V =")).toBeGreaterThan(gy);
  });

  it("refuses a method called on a call result", () => {
    expect(
      located(
        compile(`FUNCTION_BLOCK FB_A
METHOD Self : REFERENCE TO FB_A
Self REF= gfa;
END_METHOD
METHOD M : INT
M := 2;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL f : FB_A; gfa : FB_A; x : INT := f.Self().M(); END_VAR
PROGRAM Main END_PROGRAM
`),
      ).filter((m) => m.includes("call result")),
    ).toEqual([
      "9:45 The initial value of global 'x' leads to a method called on a call result (line 9), whose reads of other globals cannot be followed: the globals cannot be created in a known order; assign 'x' in a program instead",
    ]);
  });

  it("follows a call through a pointer to a known function block", () => {
    const r =
      compile(`${FBS}VAR_GLOBAL w : INT := pa^.M(); f : FB_A; pa : POINTER TO FB_A := ADR(f); gy : INT := 4; END_VAR
PROGRAM Main END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.headerCode.indexOf("IEC_INT W =")).toBeGreaterThan(
      r.headerCode.indexOf("IEC_INT GY = 4"),
    );
  });

  it("gives the same result in either order of mutually recursive methods", () => {
    const src = (first: string, second: string): string => `FUNCTION_BLOCK FB_M
METHOD M1 : INT
VAR_INPUT n : INT; END_VAR
IF n > 0 THEN M1 := M2(n - 1); ELSE M1 := gk + 1; END_IF
END_METHOD
METHOD M2 : INT
VAR_INPUT n : INT; END_VAR
M2 := M1(n);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  o : FB_M;
  ${first}
  ${second}
END_VAR
PROGRAM Main END_PROGRAM
`;
    const a = "g0 : INT := o.M1(0);";
    const b = "gk : INT := o.M2(0);";
    const messages = (text: string): string[] =>
      compile(text).errors.map((e) => e.message);
    const expected = [
      "The initial value of global 'gk' reads 'gk' itself, through the code it calls",
    ];
    expect(messages(src(a, b))).toEqual(expected);
    expect(messages(src(b, a))).toEqual(expected);
  });

  it("follows a call chain a thousand functions deep", () => {
    const functions = Array.from(
      { length: 1000 },
      (_, i) => `FUNCTION F${i} : DINT
VAR_INPUT a : DINT; END_VAR
F${i} := ${i < 999 ? `F${i + 1}(a) + ` : ""}a + g0;
END_FUNCTION
`,
    ).join("");
    const r = compile(`${functions}FUNCTION_BLOCK FB0
METHOD M : DINT
M := F0(1);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL i0 : FB0; h0 : DINT := i0.M(); g0 : DINT := 1; END_VAR
PROGRAM Main END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.headerCode.indexOf("IEC_DINT H0 =")).toBeGreaterThan(
      r.headerCode.indexOf("IEC_DINT G0 = 1"),
    );
  });

  it("reads what a dereferenced pointer may point to: a real cycle is reported", () => {
    expect(
      compile(`FUNCTION_BLOCK FB_K
METHOD Get : INT
Get := gp^ + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A
METHOD Addr : POINTER TO INT
Addr := ADR(gb);
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  a : FB_A;
  k : FB_K;
  gb : INT := k.Get();
  gp : POINTER TO INT := a.Addr();
END_VAR
PROGRAM Main
VAR_EXTERNAL gb : INT; END_VAR
VAR o1 : INT; END_VAR
o1 := gb;
END_PROGRAM
`).errors.map((e) => e.message),
    ).toEqual([
      "The initial value of global 'gb' reads 'gb' itself, through the code it calls",
    ]);
    expect(
      compile(`FUNCTION_BLOCK FB_F
METHOD M : INT
VAR p : POINTER TO INT; END_VAR
p := ADR(gb);
M := p^ + 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_K
METHOD Get : INT
Get := 42 + x * 0;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  f : FB_F;
  k : FB_K;
  x : INT := f.M();
  gb : INT := k.Get();
END_VAR
PROGRAM Main
VAR_EXTERNAL x : INT; END_VAR
VAR o1 : INT; END_VAR
o1 := x;
END_PROGRAM
`).errors.map((e) => e.message),
    ).toEqual([
      "The initial values of the globals 'x' and 'gb' depend on each other (x -> gb -> x)",
    ]);
  });

  it("refuses a call that reads the global itself", () => {
    expect(
      located(
        compile(`${FBS}FUNCTION_BLOCK FB_S
METHOD M : INT
M := xs;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL xs : INT := fs.M(); fs : FB_S; gy : INT; END_VAR
PROGRAM Main END_PROGRAM
`),
      ),
    ).toEqual([
      "21:12 The initial value of global 'xs' reads 'xs' itself, through the code it calls",
    ]);
  });
});

describe("the type of a global's initial value", () => {
  const GLOBALS = `VAR_GLOBAL CONSTANT LC : LTIME := LTIME#2ms; END_VAR
VAR_GLOBAL
  t1 : TIME := LTIME#3ms;
  t2 : TIME := LC;
  d1 : DATE := LDATE#2020-01-01;
  r1 : REAL := LREAL#1.5;
  i1 : INT := DINT#7;
END_VAR
CONFIGURATION C
VAR_GLOBAL c1 : TIME := LTIME#3ms; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main
VAR
  p1 : TIME := LTIME#3ms;
  p2 : TIME := LC;
  p3 : DATE := LDATE#2020-01-01;
  p4 : REAL := LREAL#1.5;
  p5 : INT := DINT#7;
END_VAR
END_PROGRAM
`;
  const diagnostics = (options: Parameters<typeof compile>[1]): string[] => {
    const r = compile(GLOBALS, options);
    return [
      ...r.errors.map((e) => `E ${e.line} ${e.message}`),
      ...r.warnings.map((w) => `W ${w.line} ${w.message}`),
    ];
  };

  // An LTIME into a TIME is converted: a warning by default (in any order)
  it("is checked as a POU variable's is, with no dialect flag", () => {
    expect(diagnostics({}).sort()).toEqual(
      [
        "E 5 Cannot assign LDATE to DATE",
        "E 20 Cannot assign LDATE to DATE",
        "W 3 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "W 4 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "W 10 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "W 18 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "W 19 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "W 6 Implicit narrowing conversion from LREAL to REAL",
        "W 7 Implicit narrowing conversion from DINT to INT",
        "W 21 Implicit narrowing conversion from LREAL to REAL",
        "W 22 Implicit narrowing conversion from DINT to INT",
      ].sort(),
    );
  });

  it("is checked as a POU variable's is, under --strict", () => {
    expect(diagnostics({ strict: true }).sort()).toEqual(
      [
        "E 3 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "E 4 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "E 5 Cannot assign LDATE to DATE",
        "E 6 Implicit conversion from LREAL to REAL is not allowed; use LREAL_TO_REAL",
        "E 7 Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT",
        "E 10 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "E 18 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "E 19 Cannot assign LTIME to TIME without a conversion; use LTIME_TO_TIME",
        "E 20 Cannot assign LDATE to DATE",
        "E 21 Implicit conversion from LREAL to REAL is not allowed; use LREAL_TO_REAL",
        "E 22 Implicit conversion from DINT to INT is not allowed; use DINT_TO_INT",
      ].sort(),
    );
  });

  it("leaves an address stored in an integer to its own check", () => {
    const r =
      compile(`VAR_GLOBAL x : INT; n : LWORD := ADR(x); s : UDINT := SIZEOF(x); END_VAR
PROGRAM Main END_PROGRAM
`);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
});

describe("VAR_EXTERNAL CONSTANT", () => {
  for (const [label, options] of [
    ["no dialect flag", {}],
    ...STRICT_MODES,
  ] as const) {
    it(`takes no initial value: it names the global's (${label})`, () => {
      expect(
        compile(
          `VAR_GLOBAL CONSTANT K : INT := 7; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT K : INT; END_VAR
VAR y : INT; END_VAR
y := K;
END_PROGRAM
`,
          options,
        ).errors,
      ).toEqual([]);
    });
  }

  it("is still read-only", () => {
    expect(
      compile(`VAR_GLOBAL CONSTANT K : INT := 7; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT K : INT; END_VAR
K := 3;
END_PROGRAM
`).errors.length,
    ).toBeGreaterThan(0);
  });
});
