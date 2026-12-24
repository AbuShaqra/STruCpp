// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 74: a STRUCT, UNION, FB instance or ARRAY bound to an input it
 * does not convert to (`Fl(x := s)`, `Fc(x := o)`, `Ff(x := s)`, `Fa(x := s)`) failed g++
 * unrefused on every call form. Each is refused in every mode, once, on a
 * FUNCTION, an FB call, a METHOD and a library FUNCTION alike, as the
 * assignment of the same types is. A derived FB into a base FB input builds
 * and stays accepted.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

type Options = Parameters<typeof compile>[1];
const MODES: Array<[string, Options]> = [
  ["default", { features: ["union"] }],
  ["iec-3", { dialect: "iec-3", features: ["union"] }],
  ["strict", { strict: true, features: ["union"] }],
];

const DECLS = `TYPE ST : STRUCT a : INT; END_STRUCT; END_TYPE
TYPE U : UNION a : INT; b : DINT; END_UNION; END_TYPE
TYPE E : (E1, E2); END_TYPE
TYPE AI : ARRAY[1..3] OF INT; END_TYPE
FUNCTION_BLOCK FB2
VAR_OUTPUT q : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB3 EXTENDS FB2
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_INPUT x : LWORD; c : ST; f : FB2; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT x : LWORD; c : ST; f : FB2; END_VAR
M := 0;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fl : INT
VAR_INPUT x : LWORD; END_VAR
Fl := 0;
END_FUNCTION
FUNCTION Fa : INT
VAR_INPUT x : ARRAY[1..3] OF INT; END_VAR
Fa := x[1];
END_FUNCTION
FUNCTION Fn : INT
VAR_INPUT x : AI; END_VAR
Fn := x[1];
END_FUNCTION
FUNCTION Fi : INT
VAR_INPUT x : INT; END_VAR
Fi := x;
END_FUNCTION
FUNCTION Fc : INT
VAR_INPUT x : ST; END_VAR
Fc := x.a;
END_FUNCTION
FUNCTION Ff : INT
VAR_INPUT x : FB2; END_VAR
Ff := x.q;
END_FUNCTION
`;
const VARS =
  "s : ST; un : U; e : E; ai : AI; ia : ARRAY[1..3] OF INT; i : INT; o : FB; o2 : FB2; o3 : FB3; lw : LWORD; r : INT;";

/** Errors and warnings of `body` in a program after DECLS. */
const run = (
  body: string,
  options: Options,
): { errors: string[]; warnings: string[] } => {
  const r = compile(
    `${DECLS}PROGRAM P\nVAR ${VARS} END_VAR\n${body}\nEND_PROGRAM\n`,
    options,
  );
  return {
    errors: r.errors.map((e) => e.message),
    // The calls of M name the one input under test
    warnings: r.warnings
      .map((w) => w.message)
      .filter((w) => !w.startsWith("'M' is called without its inputs")),
  };
};

describe("S20-74: composite arguments an input does not convert to", () => {
  const cases: Array<[string, string]> = [
    // A STRUCT into an elementary or FB input
    ["r := Fl(x := s);", "Cannot assign ST to parameter 'x' of type LWORD"],
    ["r := Fl(s);", "Cannot assign ST to parameter 'x' of type LWORD"],
    ["r := Ff(x := s);", "Cannot assign ST to parameter 'x' of type FB2"],
    // An FB instance into a STRUCT input, or an unrelated FB's
    ["r := Fc(x := o2);", "Cannot assign FB2 to parameter 'x' of type ST"],
    ["r := Fc(o2);", "Cannot assign FB2 to parameter 'x' of type ST"],
    ["r := Ff(x := o);", "Cannot assign FB to parameter 'x' of type FB2"],
    // An ARRAY, named or inline, into a single value
    [
      "r := Fl(x := ai);",
      "Cannot assign an ARRAY to parameter 'x' of type LWORD",
    ],
    ["r := Fc(x := ia);", "Cannot assign an ARRAY to parameter 'x' of type ST"],
    [
      "r := Ff(x := ai);",
      "Cannot assign an ARRAY to parameter 'x' of type FB2",
    ],
    // A scalar, an enumeration or a UNION into an FB input
    [
      "r := Ff(x := i);",
      "Cannot pass a value of type INT to input 'x', which takes a FUNCTION_BLOCK",
    ],
    ["r := Ff(x := e);", "Cannot assign E to parameter 'x' of type FB2"],
    ["r := Ff(x := un);", "Cannot assign U to parameter 'x' of type FB2"],
    // A STRUCT or an instance into an ARRAY input, inline or named
    [
      "r := Fa(x := s);",
      "Cannot pass a value of type ST to input 'x', which takes an ARRAY",
    ],
    [
      "r := Fn(x := o2);",
      "Cannot pass a value of type FB2 to input 'x', which takes an ARRAY",
    ],
    // The same on an FB call and a METHOD
    ["o(x := s);", "Cannot assign ST to parameter 'x' of type LWORD"],
    ["o(c := o2);", "Cannot assign FB2 to parameter 'c' of type ST"],
    ["o(f := s);", "Cannot assign ST to parameter 'f' of type FB2"],
    ["o(f := o);", "Cannot assign FB to parameter 'f' of type FB2"],
    ["r := o.M(x := s);", "Cannot assign ST to parameter 'x' of type LWORD"],
    ["r := o.M(c := o2);", "Cannot assign FB2 to parameter 'c' of type ST"],
    ["r := o.M(f := s);", "Cannot assign ST to parameter 'f' of type FB2"],
    [
      "r := o.M(x := ai);",
      "Cannot assign an ARRAY to parameter 'x' of type LWORD",
    ],
  ];
  for (const [label, options] of MODES) {
    it(`refuses each once, with no warning (${label})`, () => {
      for (const [body, message] of cases) {
        expect({ body, ...run(body, options) }).toEqual({
          body,
          errors: [message],
          warnings: [],
        });
      }
    });
  }

  it("matches the assignment of the same types", () => {
    const pairs: Array<[string, string]> = [
      ["lw := s;", "r := Fl(x := s);"],
      ["s := o2;", "r := Fc(x := o2);"],
      ["o2 := s;", "r := Ff(x := s);"],
      ["o2 := o;", "r := Ff(x := o);"],
    ];
    for (const [assignment, call] of pairs) {
      for (const [, options] of MODES) {
        expect(run(assignment, options).errors).toHaveLength(1);
        expect(run(call, options).errors).toHaveLength(1);
      }
    }
  });

  it("keeps what builds: same types, a derived FB, elements and members", () => {
    for (const [, options] of MODES) {
      for (const body of [
        "r := Fc(x := s);",
        "r := Ff(x := o2);",
        "r := Ff(x := o3);",
        "o(f := o3);",
        "r := o.M(f := o3);",
        "r := Fl(x := lw);",
        "r := Fi(x := ai[1]);",
        "r := Fi(x := s.a);",
        "r := Fi(x := ia[2]);",
        "r := Fa(x := ia);",
        "r := Fn(x := ai);",
      ]) {
        expect({ body, ...run(body, options) }).toEqual({
          body,
          errors: [],
          warnings: [],
        });
      }
    }
  });

  it("leaves elementary arguments to their own check (no second diagnostic)", () => {
    // The elementary checks report these; nothing is added
    expect(run("r := Fl(x := 'abc');", MODES[0]![1])).toEqual({
      errors: ["Cannot assign STRING to LWORD"],
      warnings: [],
    });
    expect(run("r := Fc(x := i);", MODES[0]![1]).errors).toEqual([
      "Cannot pass a value of type INT to input 'x', which takes a STRUCT",
    ]);
    expect(run("r := Fc(x := un);", MODES[0]![1]).errors).toEqual([
      "Cannot assign U to parameter 'x' of type ST",
    ]);
  });
});

describe("S20-74: a library FUNCTION's inputs", () => {
  const LIB = `TYPE LST : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK LFB
VAR_OUTPUT q : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION F_LL : INT
VAR_INPUT x : LWORD; END_VAR
F_LL := 0;
END_FUNCTION
FUNCTION F_LS : INT
VAR_INPUT x : LST; END_VAR
F_LS := x.a;
END_FUNCTION
FUNCTION F_LF : INT
VAR_INPUT x : LFB; END_VAR
F_LF := x.q;
END_FUNCTION
`;
  const library = (): StlibArchive => {
    const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
      name: "s20fit",
      version: "1.0.0",
      namespace: "s20fit",
    });
    expect(lib.errors).toEqual([]);
    return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
  };

  it("are checked as a FUNCTION of the project's are", () => {
    const libraries = [loadStlibArchive(library())];
    const errors = (body: string, options: Options = {}): string[] =>
      compile(
        `PROGRAM Main\nVAR s : LST; o : LFB; r : INT; lw : LWORD; END_VAR\n${body}\nEND_PROGRAM\n`,
        { ...options, libraries },
      ).errors.map((e) => e.message);
    for (const options of [{}, { strict: true }] as Options[]) {
      expect(errors("r := F_LL(x := s);", options)).toEqual([
        "Cannot assign LST to parameter 'x' of type LWORD",
      ]);
      expect(errors("r := F_LS(x := o);", options)).toEqual([
        "Cannot assign LFB to parameter 'x' of type LST",
      ]);
      expect(errors("r := F_LF(x := s);", options)).toEqual([
        "Cannot assign LST to parameter 'x' of type LFB",
      ]);
      expect(
        errors(
          "r := F_LL(x := lw); r := F_LS(x := s); r := F_LF(x := o);",
          options,
        ),
      ).toEqual([]);
    }
  });
});
