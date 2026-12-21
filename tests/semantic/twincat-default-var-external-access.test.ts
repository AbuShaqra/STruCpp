// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Default `VAR` members (no access specifier) of source FUNCTION_BLOCKs and
 * PROGRAMs are externally readable, writable, callable and traversable in the
 * default/TwinCAT flavour (feature default_var_external_access); refused
 * under iec-3, --strict and with the feature disabled. Explicit PRIVATE,
 * PROTECTED and INTERNAL sections keep their rules in every profile, and
 * library blocks keep their archive access rules (the manifest omits the
 * default/PROTECTED distinction).
 */
import { describe, it, expect } from "vitest";
import { resolve } from "node:path";
import {
  compile,
  compileStlib,
  parseTestFile,
  analyzeTestFile,
} from "../../src/index.js";
import { resolveDialect } from "../../src/dialect.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";

const PROFILE = resolve(__dirname, "../../dialects/twincat3.json");
const TWINCAT_DIALECT = resolveDialect(
  { dialectFiles: [PROFILE] },
  nodeDialectIO.readFile,
  nodeDialectIO.listDir,
  nodeDialectIO.realPath,
  nodeDialectIO.foldCase,
);
const TWINCAT = {
  dialectFiles: [PROFILE],
  dialectIO: nodeDialectIO,
};
const OFF = { features: ["-default_var_external_access"] } as const;
const IEC3 = { dialect: "iec-3" } as const;
const STRICT = { strict: true } as const;

const messages = (source: string, opts = {}): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...opts }).errors.map(
    (e) => e.message,
  );

const FB_SOURCE = `VAR_GLOBAL g : INT; END_VAR
FUNCTION_BLOCK FB_Leaf
VAR v : INT := 7; END_VAR
VAR CONSTANT c : INT := 9; END_VAR
VAR_TEMP t : INT; END_VAR
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
VAR_EXTERNAL g : INT; END_VAR
VAR PUBLIC pub : INT; END_VAR
VAR PRIVATE priv : INT; END_VAR
VAR PROTECTED prot : INT; END_VAR
VAR INTERNAL intl : INT; END_VAR
METHOD bump : INT
bump := v + c;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Der EXTENDS FB_Leaf
END_FUNCTION_BLOCK
TYPE ST_Holder : STRUCT leaf : FB_Leaf; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_Holder
VAR leaf : FB_Leaf; END_VAR
VAR arr : ARRAY[0..1] OF FB_Leaf; END_VAR
VAR st : ST_Holder; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB_Leaf; d : FB_Der; h : FB_Holder; x : INT; p : POINTER TO FB_Leaf; r : REFERENCE TO FB_Leaf; END_VAR
BODY
END_PROGRAM
`;

const FB_POSITIVE = `x := f.v; f.v := 10; x := d.v; d.v := 11; x := f.c; x := f.bump();
x := h.leaf.v; h.leaf.v := 12; h.leaf(); x := h.leaf.bump();
x := h.arr[1].v; h.arr[1].v := 13; h.arr[1]();
x := h.st.leaf.v; h.st.leaf.v := 14;
p := ADR(f); x := p^.v; p^.v := 15;
r REF= f; x := r.v; r.v := 16;
`;

const PROGRAM_TYPED_SOURCE = `VAR_GLOBAL g : INT; END_VAR
FUNCTION_BLOCK FB_Leaf
VAR v : INT := 7; END_VAR
END_FUNCTION_BLOCK
PROGRAM P
VAR x : INT := 1; END_VAR
VAR f : FB_Leaf; END_VAR
VAR arr : ARRAY[0..1] OF FB_Leaf; END_VAR
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
VAR_TEMP tmp : INT; END_VAR
VAR_EXTERNAL g : INT; END_VAR
END_PROGRAM
TYPE ST_PHolder : STRUCT p : P; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_P
VAR PUBLIC p : P; END_VAR
VAR PUBLIC pp : P; END_VAR
VAR PUBLIC arrp : ARRAY[0..1] OF P; END_VAR
VAR PUBLIC ptr : POINTER TO P; END_VAR
VAR PUBLIC rf : REF_TO P; END_VAR
VAR PUBLIC st : ST_PHolder; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR p : P; h : FB_P; y : INT; pp : POINTER TO P; rp : REFERENCE TO P; END_VAR
BODY
END_PROGRAM
`;

const PROGRAM_TYPED_POSITIVE = `y := p.x; p.x := 2; y := p.f.v; p.f.v := 3;
y := p.arr[0].v; p.arr[0].v := 4;
y := h.p.x; h.pp.x := 5; y := h.arrp[0].x;
y := h.ptr^.x; h.ptr^.x := 6; y := h.rf^.x; y := h.st.p.x;
pp := ADR(p); y := pp^.x; rp REF= p; y := rp.x; rp.x := 7;
`;

const PROGRAM_NAMED_SOURCE = `FUNCTION_BLOCK FB_Leaf
VAR v : INT := 7; END_VAR
END_FUNCTION_BLOCK
PROGRAM P
VAR x : INT := 1; END_VAR
VAR f : FB_Leaf; END_VAR
VAR arr : ARRAY[0..1] OF FB_Leaf; END_VAR
VAR CONSTANT c : INT := 9; END_VAR
END_PROGRAM
PROGRAM MAIN
VAR y : INT; END_VAR
BODY
END_PROGRAM
`;

const PROGRAM_NAMED_POSITIVE = `y := P.x; P.x := 2; y := P.f.v; P.f.v := 3;
y := P.arr[0].v; P.arr[0].v := 4; y := P.c;
`;

describe("default VAR external access (feature default_var_external_access)", () => {
  it("accepts FB default VAR read/write/member/call, derived, array, struct, pointer and reference access by default and under TwinCAT", () => {
    const source = FB_SOURCE.replace("BODY", FB_POSITIVE);
    expect(messages(source)).toEqual([]);
    expect(messages(source, TWINCAT)).toEqual([]);
  });

  it("accepts PROGRAM default VAR access through a program-typed variable and nested/array/reference paths by default and under TwinCAT", () => {
    const source = PROGRAM_TYPED_SOURCE.replace("BODY", PROGRAM_TYPED_POSITIVE);
    expect(messages(source)).toEqual([]);
    expect(messages(source, TWINCAT)).toEqual([]);
  });

  it("accepts PROGRAM default VAR named access with program_methods by default and under TwinCAT", () => {
    const source = PROGRAM_NAMED_SOURCE.replace("BODY", PROGRAM_NAMED_POSITIVE);
    expect(messages(source, { features: ["+program_methods"] })).toEqual([]);
    expect(messages(source, TWINCAT)).toEqual([]);
  });

  it("accepts default VAR access in a test file (project POU internals stay open to tests)", () => {
    const source = compile(
      `FUNCTION_BLOCK FB_T
VAR v : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM PRG
VAR x : INT; END_VAR
VAR f : FB_T; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(source.errors).toEqual([]);
    const test = `TEST 'default vars'
VAR t : FB_T; p : PRG; y : INT; END_VAR
y := t.v; t.v := 3;
y := PRG.x; PRG.x := 4;
y := PRG.f.v; PRG.f.v := 5;
y := p.x; p.x := 6;
END_TEST
`;
    for (const opts of [{}, TWINCAT]) {
      const parsed = parseTestFile(test, "t.test.st", opts);
      expect(parsed.errors).toEqual([]);
      const dialect = opts === TWINCAT ? TWINCAT_DIALECT : resolveDialect({});
      const result = analyzeTestFile(
        parsed.testFile!,
        source.symbolTables!,
        source.ast,
        dialect,
      );
      expect(result.errors).toEqual([]);
    }
  });

  it("keeps explicit PRIVATE, PROTECTED, INTERNAL, VAR_TEMP and VAR_EXTERNAL refused in the default flavour", () => {
    const source = FB_SOURCE.replace(
      "BODY",
      "x := f.priv; x := f.prot; x := f.intl; x := f.t; x := f.g;",
    );
    expect(messages(source)).toEqual([
      "'priv' is a PRIVATE variable of FUNCTION_BLOCK 'FB_Leaf'; only 'FB_Leaf' itself can access it",
      "'prot' is an internal variable of FUNCTION_BLOCK 'FB_Leaf' and cannot be accessed from outside",
      "'intl' is an internal variable of FUNCTION_BLOCK 'FB_Leaf' and cannot be accessed from outside",
      "'t' is an internal variable of FUNCTION_BLOCK 'FB_Leaf' and cannot be accessed from outside",
      "'g' is a VAR_EXTERNAL of FUNCTION_BLOCK 'FB_Leaf', not a member it exposes, and cannot be accessed from outside",
    ]);
  });

  it("refuses FB default VAR access with iec-3, --strict, the feature off and strict with the feature forced on", () => {
    const source = `FUNCTION_BLOCK FB_Leaf
VAR v : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Der EXTENDS FB_Leaf
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB_Leaf; d : FB_Der; x : INT; END_VAR
x := f.v; f.v := 1; x := d.v;
END_PROGRAM
`;
    const msg =
      "'v' is an internal variable of FUNCTION_BLOCK 'FB_Leaf' and cannot be accessed from outside";
    for (const opts of [
      IEC3,
      STRICT,
      OFF,
      { strict: true, features: ["+default_var_external_access"] },
    ]) {
      expect(messages(source, opts), JSON.stringify(opts)).toEqual([
        msg,
        msg,
        msg,
      ]);
    }
    expect(
      messages(source, {
        dialect: "iec-3",
        features: ["+default_var_external_access"],
      }),
    ).toEqual([]);
  });

  it("refuses PROGRAM default VAR access through a program-typed variable with iec-3, --strict and the feature off", () => {
    const source = `PROGRAM P
VAR x : INT; END_VAR
END_PROGRAM
PROGRAM MAIN
VAR p : P; y : INT; END_VAR
y := p.x; p.x := 2;
END_PROGRAM
`;
    const msg =
      "'x' is an internal variable of PROGRAM 'P' and cannot be accessed from outside";
    for (const opts of [IEC3, STRICT, OFF]) {
      expect(messages(source, opts), JSON.stringify(opts)).toEqual([msg, msg]);
    }
    expect(
      messages(source, {
        dialect: "iec-3",
        features: ["+default_var_external_access"],
      }),
    ).toEqual([]);
  });

  it("refuses named PROGRAM default VAR access with the feature off and accepts it when forced on", () => {
    const source = PROGRAM_NAMED_SOURCE.replace("BODY", "y := P.x; P.x := 2;");
    const msg =
      "'x' is an internal variable of PROGRAM 'P' and cannot be accessed from outside";
    expect(
      messages(source, {
        features: ["+program_methods", "-default_var_external_access"],
      }),
    ).toEqual([msg, msg]);
    expect(
      messages(source, {
        dialect: "iec-3",
        features: ["+program_methods"],
      }),
    ).toEqual([msg, msg]);
    expect(
      messages(source, {
        dialect: "iec-3",
        features: ["+program_methods", "+default_var_external_access"],
      }),
    ).toEqual([]);
  });

  it("keeps reads of a default VAR CONSTANT accepted while refusing direct, output, pointer and reference writes", () => {
    const source = `FUNCTION_BLOCK FB
VAR CONSTANT c : INT := 9; END_VAR
END_FUNCTION_BLOCK
FUNCTION FAssign : INT
VAR_OUTPUT o : INT; END_VAR
o := 1; FAssign := 0;
END_FUNCTION
PROGRAM Main
VAR f : FB; p : POINTER TO FB; r : REFERENCE TO FB; x : INT; END_VAR
x := f.c;
f.c := 1;
x := FAssign(o => f.c);
p := ADR(f);
p^.c := 2;
r REF= f;
r.c := 3;
END_PROGRAM
`;
    for (const opts of [{}, TWINCAT]) {
      expect(messages(source, opts), JSON.stringify(opts)).toEqual([
        "Cannot assign to CONSTANT variable 'f.c'",
        "Cannot assign to CONSTANT variable 'f.c'",
        "Cannot assign to CONSTANT variable 'p^.c'",
        "Cannot assign to CONSTANT variable 'r.c'",
      ]);
    }
  });

  it("refuses default VAR CONSTANT writes in FB instance initializers, including arrays and nested initializers", () => {
    const source = `FUNCTION_BLOCK FB_C
VAR CONSTANT c : INT := 9; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Inner
VAR holder : FB_C; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Outer
VAR inner : FB_Inner; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR
h : FB_C := (c := 1);
arr : ARRAY[0..1] OF FB_C := [(c := 2), (c := 3)];
outer : FB_Outer := (inner := (holder := (c := 4)));
END_VAR
END_PROGRAM
`;
    for (const opts of [{}, TWINCAT]) {
      expect(messages(source, opts), JSON.stringify(opts)).toEqual([
        "Cannot assign to CONSTANT variable 'c'",
        "Cannot assign to CONSTANT variable 'c'",
        "Cannot assign to CONSTANT variable 'c'",
        "Cannot assign to CONSTANT variable 'c'",
      ]);
    }
    const simple = `FUNCTION_BLOCK FB_C
VAR CONSTANT c : INT := 9; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR h : FB_C := (c := 1); END_VAR
END_PROGRAM
`;
    const internal =
      "'c' is an internal variable of FUNCTION_BLOCK 'FB_C' and cannot be accessed from outside";
    for (const opts of [
      OFF,
      IEC3,
      STRICT,
      { strict: true, features: ["+default_var_external_access"] },
    ]) {
      expect(messages(simple, opts), JSON.stringify(opts)).toEqual([internal]);
    }
  });

  it("refuses VAR PUBLIC CONSTANT writes in FB instance initializers in every profile", () => {
    const source = `FUNCTION_BLOCK FB_Pub
VAR PUBLIC CONSTANT c : INT := 9; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR h : FB_Pub := (c := 1); END_VAR
END_PROGRAM
`;
    for (const opts of [{}, TWINCAT, IEC3, STRICT, OFF]) {
      expect(messages(source, opts), JSON.stringify(opts)).toEqual([
        "Cannot assign to CONSTANT variable 'c'",
      ]);
    }
  });

  it("keeps VAR PUBLIC accepted in every profile and refuses access specifiers on a PROGRAM", () => {
    const publicSource = `FUNCTION_BLOCK FB
VAR PUBLIC pub : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; x : INT; END_VAR
x := f.pub;
f.pub := 1;
END_PROGRAM`;
    for (const opts of [{}, IEC3, STRICT, OFF, TWINCAT]) {
      expect(messages(publicSource, opts), JSON.stringify(opts)).toEqual([]);
    }
    for (const spec of ["PUBLIC", "PRIVATE", "PROTECTED", "INTERNAL"]) {
      expect(
        messages(
          `PROGRAM P
VAR ${spec} x : INT; END_VAR
END_PROGRAM`,
        ),
      ).toEqual([
        `${spec} applies only to a VAR section of a FUNCTION_BLOCK, not to VAR here`,
      ]);
    }
  });

  it("keeps library default VAR refused because the manifest cannot distinguish it from PROTECTED", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK FB_L
VAR plain : INT; END_VAR
VAR PUBLIC pub : INT; END_VAR
VAR PUBLIC CONSTANT kc : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
          fileName: "l.st",
        },
      ],
      { name: "default-var-lib", version: "1.0.0", namespace: "strucpp" },
    );
    expect(lib.success).toBe(true);
    expect(
      lib.archive!.manifest.functionBlocks[0]!.locals!.map((l) => [
        l.name,
        l.access,
      ]),
    ).toEqual([
      ["PLAIN", undefined],
      ["PUB", "PUBLIC"],
      ["KC", "PUBLIC"],
    ]);
    const use = (body: string, opts = {}): string[] =>
      compile(
        `PROGRAM Main
VAR l : FB_L; x : INT; END_VAR
${body}
END_PROGRAM`,
        { headerFileName: "generated.hpp", libraries: [lib.archive!], ...opts },
      ).errors.map((e) => e.message);
    expect(use("x := l.pub;")).toEqual([]);
    const refused =
      "'plain' is an internal variable of FUNCTION_BLOCK 'FB_L' and cannot be accessed from outside";
    for (const opts of [
      {},
      TWINCAT,
      IEC3,
      { features: ["+default_var_external_access"] },
    ]) {
      expect(use("x := l.plain;", opts), JSON.stringify(opts)).toEqual([
        refused,
      ]);
    }
    for (const opts of [{}, TWINCAT, IEC3, STRICT]) {
      expect(
        compile(
          `PROGRAM Main
VAR h : FB_L := (kc := 1); END_VAR
END_PROGRAM`,
          {
            headerFileName: "generated.hpp",
            libraries: [lib.archive!],
            ...opts,
          },
        ).errors.map((e) => e.message),
        JSON.stringify(opts),
      ).toEqual(["Cannot assign to CONSTANT variable 'kc'"]);
    }
  });
});
