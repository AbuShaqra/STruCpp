// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Stores between pointers and integers by assignment:
 * - a POINTER TO or REF_TO assigned to an integer narrower than an address
 *   (`n := p`) warns by default and is refused under iec-3 and --strict; into
 *   LWORD, ULINT or LINT it is accepted (a REF_TO there builds as its address);
 * - an integer narrower than an address, or a difference of two addresses,
 *   assigned to a POINTER TO is refused in every dialect; a 64-bit integer
 *   there is accepted without a narrowing warning;
 * - a misaligning move of a POINTER TO is refused also in a global's initial
 *   value and for a POINTER TO ARRAY or STRUCT;
 * - `pb := pb + 1` on a POINTER TO BYTE is no BYTE arithmetic under --strict.
 * Pinned: REF of an INT member of a library STRUCT into REF_TO DINT is
 * refused, REF of a STRING(20) into a library REF_TO STRING(20) input is
 * accepted, and a namespace-qualified library call is refused.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

type Options = Parameters<typeof compile>[1];

const run = (
  decls: string,
  vars: string,
  body: string,
  options: Options,
): { errors: string[]; warnings: string[] } => {
  const header = `${decls}PROGRAM Main\nVAR ${vars} END_VAR\n`;
  const first = header.split("\n").length;
  const r = compile(`${header}${body}\nEND_PROGRAM\n`, options);
  const show = (e: { line: number; message: string }): string =>
    `${e.line - first + 1}: ${e.message}`;
  return { errors: r.errors.map(show), warnings: r.warnings.map(show) };
};

const holds = (what: string, into: string): string =>
  `${what} gives a 64-bit address, which ${into} cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;

describe("a POINTER TO or REF_TO assigned to an integer", () => {
  const decls = "TYPE S_A : STRUCT a : DWORD; b : LWORD; END_STRUCT END_TYPE\n";
  const vars =
    "p : POINTER TO INT; r : REF_TO INT; x : INT; dw : DWORD; i : INT; ud : UDINT; lw : LWORD; ul : ULINT; li : LINT; f : S_A;";
  const narrow = "dw := p;\ni := p;\nud := r;\nf.a := p;\ndw := r;";
  const expected = [
    `1: ${holds("A POINTER TO value", "DWORD")}`,
    `2: ${holds("A POINTER TO value", "INT")}`,
    `3: ${holds("A REF_TO value", "UDINT")}`,
    `4: ${holds("A POINTER TO value", "DWORD")}`,
    `5: ${holds("A REF_TO value", "DWORD")}`,
  ];

  it("warns when it is narrower than an address (no dialect)", () => {
    expect(run(decls, vars, narrow, {})).toEqual({
      errors: [],
      warnings: expected,
    });
  });

  it("refuses it under --strict", () => {
    expect(run(decls, vars, narrow, { strict: true }).errors).toEqual(expected);
  });

  it("refuses a REF_TO under iec-3", () => {
    expect(
      run("", "r : REF_TO INT; dw : DWORD; ud : UDINT;", "dw := r;\nud := r;", {
        dialect: "iec-3",
      }).errors,
    ).toEqual([
      `1: ${holds("A REF_TO value", "DWORD")}`,
      `2: ${holds("A REF_TO value", "UDINT")}`,
    ]);
  });

  for (const options of [{}, { strict: true }] as Options[]) {
    it(`accepts LWORD, ULINT and LINT (${JSON.stringify(options)})`, () => {
      expect(
        run(
          decls,
          vars,
          "lw := p;\nul := r;\nli := p;\nf.b := p;\nlw := r;",
          options,
        ),
      ).toEqual({ errors: [], warnings: [] });
    });
  }

  it("keeps an ADR into a narrow integer an error in every mode", () => {
    expect(run(decls, vars, "dw := ADR(x);", {}).errors).toEqual([
      `1: ${holds("ADR", "DWORD")}`,
    ]);
  });
});

describe("an integer assigned to a POINTER TO", () => {
  const vars =
    "d : DINT; d2 : DINT; p : POINTER TO DINT; p2 : POINTER TO DINT; i : INT; di : DINT; lw : LWORD; ul : ULINT;";
  const body =
    "p := ADR(d) - ADR(d2);\np := p - p2;\np := di;\np := i + 4;\np := 4;";
  const difference =
    "A difference of two addresses is a byte count, not an address; a POINTER TO takes ADR(...), another pointer or 0";
  const integer =
    "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0";
  const expected = [
    `1: ${difference}`,
    `2: ${difference}`,
    `3: ${integer}`,
    `4: ${integer}`,
    `5: ${integer}`,
  ];

  it("refuses it in every dialect", () => {
    expect(run("", vars, body, {})).toEqual({
      errors: expected,
      warnings: [],
    });
    expect(run("", vars, body, { strict: true })).toEqual({
      errors: expected,
      warnings: [],
    });
    expect(
      run("", vars, body, { dialect: "iec-3" }).errors.filter((e) =>
        e.includes("address"),
      ),
    ).toEqual(expected);
  });

  for (const options of [{}, { strict: true }] as Options[]) {
    it(`accepts 0, an address, a pointer and a 64-bit integer (${JSON.stringify(options)})`, () => {
      expect(
        run(
          "",
          vars,
          "p := 0;\np := ADR(d) + 4;\np := p2 + 4;\np := lw;\np := ul + 8;",
          options,
        ),
      ).toEqual({ errors: [], warnings: [] });
    });
  }
});

describe("misaligned pointer moves", () => {
  const misaligned = (target: string, by: number, multiple: number): string =>
    `Moving a POINTER TO ${target} by ${by} byte(s) would make its dereference misaligned; move it by a multiple of ${multiple} bytes`;

  for (const options of [{}, { strict: true }] as Options[]) {
    it(`are refused in a global's initial value (${JSON.stringify(options)})`, () => {
      const r = compile(
        "VAR_GLOBAL gd : DINT; gp : POINTER TO DINT := ADR(gd) + 1; gq : POINTER TO DINT := ADR(gd) + 4; END_VAR\nPROGRAM Main\nVAR d : DINT; END_VAR\nd := gq^;\nEND_PROGRAM\n",
        options,
      );
      expect(r.errors.map((e) => `${e.line}: ${e.message}`)).toEqual([
        `1: ${misaligned("DINT", 1, 4)}`,
      ]);
    });

    it(`are refused for a POINTER TO ARRAY or STRUCT (${JSON.stringify(options)})`, () => {
      const r = run(
        "TYPE ST2 : STRUCT a : DINT; b : DINT; END_STRUCT END_TYPE\nTYPE AR : ARRAY[0..3] OF LINT; END_TYPE\n",
        "arr : ARRAY[0..3] OF DINT; s : ST2; ar : AR; b : ARRAY[0..7] OF BYTE; pa : POINTER TO ARRAY[0..3] OF DINT; ps : POINTER TO ST2; pr : POINTER TO AR;",
        "pa := ADR(arr) + 1;\npa := ADR(arr) + 4;\nps := ADR(s) + 2;\nps := ADR(s) + 8;\npr := ADR(ar) + 4;\npa := ADR(b) + 1;",
        options,
      );
      expect(r.errors).toEqual([
        `1: ${misaligned("ARRAY OF DINT", 1, 4)}`,
        `3: ${misaligned("ST2", 2, 4)}`,
        `5: ${misaligned("AR", 4, 8)}`,
      ]);
    });
  }
});

describe("POINTER TO BYTE arithmetic under --strict", () => {
  it("moves the address, with no BYTE arithmetic refused", () => {
    const r = run(
      "",
      "pb : POINTER TO BYTE; pw : POINTER TO WORD; b : BYTE; i : INT; di : DINT;",
      "pb := pb + 1;\npb := pb + i;\npw := pw + 2;\npb := ADR(b) + di;",
      { strict: true },
    );
    expect(r.errors).toEqual([]);
  });

  it("still refuses arithmetic on a BYTE value", () => {
    const r = run(
      "",
      "pb : POINTER TO BYTE; b : BYTE;",
      "pb := pb + 1;\nb := b + b;",
      { strict: true },
    );
    expect(r.errors).toEqual([
      "2: Arithmetic on BYTE is not allowed; convert it to an integer type first",
    ]);
  });
});

describe("an integer in a POINTER TO array literal or STRUCT initializer", () => {
  const decls = "TYPE S : STRUCT p : POINTER TO INT; END_STRUCT END_TYPE\n";
  const integer =
    "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0";
  const source = `${decls}PROGRAM Main
VAR arr : ARRAY[0..1] OF POINTER TO INT := [5, 5]; s : S := (p := 7); END_VAR
END_PROGRAM
`;

  it("is refused in every dialect", () => {
    for (const options of [{}, { strict: true }]) {
      expect(
        compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message),
        JSON.stringify(options),
      ).toEqual([integer, integer, integer]);
    }
    expect(
      compile(source, {
        headerFileName: "generated.hpp",
        dialect: "iec-3",
      }).errors.filter((e) => e.message === integer).length,
    ).toBe(3);
  });

  it("accepts 0, a pointer, an address and a 64-bit integer", () => {
    const accepted = `${decls}PROGRAM Main
VAR x : INT; lw : LWORD; px : POINTER TO INT;
  arr : ARRAY[0..1] OF POINTER TO INT := [0, ADR(x)];
  arr2 : ARRAY[0..1] OF POINTER TO INT := [lw, ADR(x)];
  s : S := (p := px);
END_VAR
END_PROGRAM
`;
    for (const options of [{}, { strict: true }]) {
      expect(
        compile(accepted, { headerFileName: "generated.hpp", ...options })
          .errors,
        JSON.stringify(options),
      ).toEqual([]);
    }
  });
});

describe("an integer or address difference on every POINTER TO store path", () => {
  const integer =
    "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0";
  const difference =
    "A difference of two addresses is a byte count, not an address; a POINTER TO takes ADR(...), another pointer or 0";
  const messages = (source: string, options: Options = {}): string[] =>
    compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
      (e) => e.message,
    );

  it("refuses them for ARRAY, STRUCT, FB and enum pointees", () => {
    const source = `TYPE AR : ARRAY[0..1] OF INT; END_TYPE
TYPE E : (A, B); END_TYPE
TYPE ST : STRUCT par : POINTER TO AR; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT; d : DINT; d2 : DINT; p : POINTER TO AR; s : ST;
  pe : POINTER TO E; pst : POINTER TO ST; pfb : POINTER TO FB; END_VAR
p := i;
p := 5;
p := ADR(d) - ADR(d2);
s.par := 5;
pe := 5;
pst := ADR(d) - ADR(d2);
pfb := ADR(d) - ADR(d2);
END_PROGRAM
`;
    const expected = [
      integer,
      integer,
      difference,
      integer,
      integer,
      difference,
      difference,
    ];
    expect(messages(source)).toEqual(expected);
    expect(messages(source, { strict: true })).toEqual(expected);
    expect(
      messages(source, { dialect: "iec-3" }).filter(
        (m) => m === integer || m === difference,
      ),
    ).toEqual(expected);
  });

  it("refuses them for inline POINTER TO ARRAY targets and their aliases", () => {
    const source = `TYPE PAR : POINTER TO ARRAY[0..1] OF INT; END_TYPE
TYPE S : STRUCT p : POINTER TO ARRAY[0..1] OF INT; pa : PAR; END_STRUCT END_TYPE
FUNCTION F : INT
VAR_INPUT p : POINTER TO ARRAY[0..1] OF INT; END_VAR
F := 1;
END_FUNCTION
FUNCTION BP : INT
VAR_INPUT p : PAR; END_VAR
BP := 1;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT; d : DINT; d2 : DINT; p : POINTER TO ARRAY[0..1] OF INT;
  pa : PAR; s : S; n : INT; fb : FB; END_VAR
p := i;
pa := 5;
s.p := ADR(d) - ADR(d2);
n := F(i);
n := BP(i);
fb(o => p);
fb(o => pa);
END_PROGRAM
`;
    const input =
      "An integer cannot be passed to the POINTER TO input 'p'; pass an address (ADR) or 0";
    const expected = [
      integer,
      integer,
      difference,
      input,
      input,
      integer,
      integer,
    ];
    expect(messages(source)).toEqual(expected);
    expect(messages(source, { strict: true })).toEqual(expected);
    expect(
      messages(source, { dialect: "iec-3" }).filter(
        (m) => m === integer || m === difference || m === input,
      ),
    ).toEqual(expected);
  });

  it("refuses an address difference passed to a POINTER TO input", () => {
    const source = `TYPE PINT : POINTER TO INT; END_TYPE
FUNCTION F : INT
VAR_INPUT p : POINTER TO INT; END_VAR
F := 1;
END_FUNCTION
FUNCTION FP : INT
VAR_INPUT p : PINT; END_VAR
FP := 1;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT p : POINTER TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : DINT; d2 : DINT; n : INT; fb : FB; END_VAR
n := F(ADR(d) - ADR(d2));
n := FP(ADR(d) - ADR(d2));
fb(p := ADR(d) - ADR(d2));
END_PROGRAM
`;
    const input =
      "An integer cannot be passed to the POINTER TO input 'p'; pass an address (ADR) or 0";
    const expected = [input, input, input];
    expect(messages(source)).toEqual(expected);
    expect(messages(source, { strict: true })).toEqual(expected);
    expect(
      messages(source, { dialect: "iec-3" }).filter((m) => m === input),
    ).toEqual(expected);
  });

  it("refuses integer outputs captured into a POINTER TO target", () => {
    const source = `TYPE PI : POINTER TO INT; END_TYPE
TYPE S : STRUCT p : POINTER TO INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT n : INT; END_VAR
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
M := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FO : INT
VAR_OUTPUT o : INT; END_VAR
FO := 1;
END_FUNCTION
PROGRAM Main
VAR fb : FB; p : POINTER TO INT; pa : PI; s : S; n : INT; END_VAR
fb(n => p);
fb(n => pa);
fb(n => s.p);
n := FO(o => p);
n := fb.M(o => p);
END_PROGRAM
`;
    const expected = Array.from({ length: 5 }, () => integer);
    expect(messages(source)).toEqual(expected);
    expect(messages(source, { strict: true })).toEqual(expected);
    expect(
      messages(source, { dialect: "iec-3" }).filter((m) => m === integer),
    ).toEqual(expected);
  });

  it("refuses function results, conversions and address differences initialising an alias", () => {
    const source = `TYPE PI : POINTER TO INT; END_TYPE
FUNCTION F_DW : DWORD
F_DW := 0;
END_FUNCTION
FUNCTION F : INT
VAR a : PI := F_DW(); END_VAR
F := 0;
END_FUNCTION
PROGRAM Main
VAR i : INT; d : DINT; d2 : DINT;
  a : PI := F_DW();
  b : PI := INT_TO_DINT(i);
  c : PI := ADR(d) - ADR(d2);
  e : PI := ADR(d);
  z : PI := 0;
END_VAR
END_PROGRAM
`;
    const init = (name: string): string =>
      `An integer cannot initialise the POINTER TO '${name}'; use 0 or ADR(...), or assign it in the body`;
    const expected = [init("a"), init("a"), init("b"), init("c")].sort();
    expect(messages(source).sort()).toEqual(expected);
    expect(messages(source, { strict: true }).sort()).toEqual(expected);
    expect(
      messages(source, { dialect: "iec-3" })
        .filter((m) => m.startsWith("An integer cannot initialise"))
        .sort(),
    ).toEqual(expected);
  });

  it("refuses pointer-alias and nested array pointer defaults in a STRUCT", () => {
    const source = `TYPE PI : POINTER TO INT; END_TYPE
TYPE S1 : STRUCT pa : PI := 5; END_STRUCT END_TYPE
TYPE S2 : STRUCT a : ARRAY[0..1] OF ARRAY[0..1] OF POINTER TO INT := [[5, 5], [5, 5]]; END_STRUCT END_TYPE
PROGRAM Main
VAR s1 : S1; s2 : S2; END_VAR
END_PROGRAM
`;
    const expected = Array.from({ length: 5 }, () => integer);
    expect(messages(source)).toEqual(expected);
    expect(messages(source, { strict: true })).toEqual(expected);
    expect(
      messages(source, { dialect: "iec-3" }).filter((m) => m === integer),
    ).toEqual(expected);
  });

  it("accepts 64-bit integer outputs captured into a POINTER TO target", () => {
    const source = `FUNCTION_BLOCK FB
VAR_OUTPUT o : LWORD; u : ULINT; l : LINT; END_VAR
END_FUNCTION_BLOCK
TYPE S : STRUCT p : POINTER TO INT; END_STRUCT END_TYPE
TYPE PAR : POINTER TO ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR fb : FB; p : POINTER TO INT; ps : POINTER TO S; s : S;
  par : PAR; pin : POINTER TO ARRAY[0..1] OF INT; END_VAR
fb(o => p);
fb(o => s.p);
fb(o => ps);
fb(o => par);
fb(o => pin);
fb(u => p);
fb(l => p);
END_PROGRAM
`;
    for (const options of [{}, { strict: true }]) {
      const r = compile(source, {
        headerFileName: "generated.hpp",
        ...options,
      });
      expect(r.errors, JSON.stringify(options)).toEqual([]);
      expect(r.warnings, JSON.stringify(options)).toEqual([]);
    }
    const iec3 = compile(source, {
      headerFileName: "generated.hpp",
      dialect: "iec-3",
    });
    expect(
      iec3.errors.filter(
        (e) => !e.message.includes("needs the feature pointer_to"),
      ),
    ).toEqual([]);
    expect(iec3.warnings).toEqual([]);
  });

  it("reports one error for a STRUCT pointer default", () => {
    expect(
      messages(`TYPE S : STRUCT p : POINTER TO INT := 5; END_STRUCT END_TYPE
PROGRAM Main END_PROGRAM
`),
    ).toEqual([
      "POINTER TO initializers are not supported in a STRUCT; assign 'S.p' in the body instead",
    ]);
  });
});

describe("library references (pinned)", () => {
  const LIB = `TYPE LS : STRUCT i : INT; d : DINT; END_STRUCT END_TYPE
FUNCTION F_R : INT
VAR_INPUT r : REF_TO DINT; END_VAR
F_R := 1;
END_FUNCTION
FUNCTION F_RS : INT
VAR_INPUT r : REF_TO STRING(20); END_VAR
F_RS := LEN(r^);
END_FUNCTION
FUNCTION_BLOCK FB_RS
VAR_INPUT r : REF_TO STRING(20); END_VAR
VAR_OUTPUT n : INT; END_VAR
n := LEN(r^);
END_FUNCTION_BLOCK
`;
  const library = (): StlibArchive => {
    const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
      name: "plib",
      version: "1.0.0",
      namespace: "plib",
    });
    expect(lib.errors).toEqual([]);
    return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
  };
  const errors = (vars: string, body: string): string[] =>
    compile(
      `PROGRAM Main\nVAR x : INT; n : INT; ${vars} END_VAR\n${body}\nEND_PROGRAM\n`,
      { libraries: [loadStlibArchive(library())] },
    ).errors.map((e) => e.message);

  it("refuses REF of an INT member of a library STRUCT into REF_TO DINT", () => {
    expect(errors("ls : LS;", "n := F_R(REF(ls.i));")).toEqual([
      "Argument 'r' of 'F_R' expects REF_TO DINT, got REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
    expect(errors("ls : LS;", "n := F_R(REF(ls.d));")).toEqual([]);
  });

  it("accepts REF of a STRING(20) into a library REF_TO STRING(20) input", () => {
    expect(
      errors(
        "s20 : STRING(20); fb : FB_RS;",
        "fb(r := REF(s20));\nn := F_RS(REF(s20));",
      ),
    ).toEqual([]);
  });

  it("refuses a namespace-qualified library call without the feature library_namespaces", () => {
    expect(errors("", "n := plib.F_R(REF(x));")).toEqual([
      "Qualifying 'F_R' by the namespace of library plib needs the feature library_namespaces",
    ]);
  });
});

describe("an integer into a POINTER TO reached through a STRUCT, an alias or a result", () => {
  const decls = `TYPE ST_Q : STRUCT p : POINTER TO DINT; a : ARRAY[0..1] OF POINTER TO DINT; END_STRUCT END_TYPE
TYPE PDI : POINTER TO DINT; END_TYPE
FUNCTION F_DW : DWORD
F_DW := 0;
END_FUNCTION
`;
  const vars =
    "d : DINT; q : ST_Q; qa : ARRAY[0..1] OF ST_Q; pst : POINTER TO ST_Q; lw : LWORD; udi : UDINT; dw : DWORD; ppd : PDI; pd : POINTER TO DINT;";
  const integer =
    "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0";
  const body =
    "pst := ADR(q);\nq.p := lw;\nq.p := udi;\npst^.p := dw;\npst^.p := lw;\nqa[1].p := lw;";

  it("refuses an integer into a STRUCT member as into a variable (it is the same IEC_Ptr)", () => {
    expect(run(decls, vars, body, {})).toEqual({
      errors: [`3: ${integer}`, `4: ${integer}`],
      warnings: [],
    });
    expect(run(decls, vars, body, { strict: true }).errors).toEqual([
      `3: ${integer}`,
      `4: ${integer}`,
    ]);
  });

  it("refuses a narrow integer into a pointer alias or from a function result", () => {
    expect(run(decls, vars, "ppd := udi;\npd := F_DW();", {})).toEqual({
      errors: [`1: ${integer}`, `2: ${integer}`],
      warnings: [],
    });
    expect(
      run(decls, vars, "ppd := udi;\npd := F_DW();", { strict: true }).errors,
    ).toEqual([`1: ${integer}`, `2: ${integer}`]);
  });

  it("accepts 0 and an address into a STRUCT member, and a 64-bit integer into an element", () => {
    expect(
      run(decls, vars, "q.p := 0;\nq.p := ADR(d);\nq.a[0] := lw;\nppd := lw;", {
        strict: true,
      }),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe("STRUCT members: a POINTER TO alias, and a STRUCT through a REFERENCE TO", () => {
  const decls = `TYPE PINT : POINTER TO INT; END_TYPE
TYPE ST_Q : STRUCT p : POINTER TO DINT; pa : PINT; END_STRUCT END_TYPE
`;
  const vars =
    "q : ST_Q; qa : ARRAY[0..1] OF ST_Q; rq : REFERENCE TO ST_Q; lw : LWORD; udi : UDINT;";
  const integer =
    "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0";

  it("follows the alias rule for a member of a POINTER TO alias type (it converts)", () => {
    expect(
      run(decls, vars, "q.pa := lw;\nqa[1].pa := lw;\nq.pa := udi;", {}),
    ).toEqual({ errors: [`3: ${integer}`], warnings: [] });
    expect(
      run(decls, vars, "q.pa := lw;\nq.pa := udi;", { strict: true }).errors,
    ).toEqual([`2: ${integer}`]);
  });

  it("refuses an integer into a member reached through a REFERENCE TO as into a variable", () => {
    expect(run(decls, vars, "rq REF= q;\nrq.p := lw;\nrq.p := 7;", {})).toEqual(
      {
        errors: [`3: ${integer}`],
        warnings: [],
      },
    );
    expect(
      run(decls, vars, "rq REF= q;\nrq.p := lw;\nrq.p := 7;", { strict: true })
        .errors,
    ).toEqual([`3: ${integer}`]);
  });
});
