// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What references, pointers and library types stand for: a program g++ cannot
 * build is refused, with types of the sources and of a library, and the forms
 * beside it build and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `TYPE SR : INT(0..5); SR2 : INT(0..9); AI : INT; AAI : AI; EN : (e1, e2); TS : STRING(10);
ST : STRUCT a : INT; END_STRUCT; AST : ST; ST2 : STRUCT a : INT; END_STRUCT; RI : REF_TO INT; END_TYPE
FUNCTION GetV : INT GetV := 1; END_FUNCTION
FUNCTION GetR : REF_TO INT GetR := NULL; END_FUNCTION
FUNCTION GetA : RI GetA := NULL; END_FUNCTION
FUNCTION GetD : REF_TO DINT GetD := NULL; END_FUNCTION
`;

const build = (
  from: string,
  program: string,
  types = TYPES,
): ReturnType<typeof compile> => {
  const options = { features: FEATURES, headerFileName: "generated.hpp" };
  if (from === "sources") return compile(types + program, options);
  const { archive, errors } = compileStlib(
    [{ fileName: "l.st", source: types }],
    { name: "LT", version: "1.0.0", namespace: "lt", features: FEATURES },
  );
  expect(errors).toEqual([]);
  return compile(program, { ...options, libraries: [archive] });
};
const main = (vars: string, body: string): string =>
  `PROGRAM Main VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM\n`;
const errorsOf = (from: string, program: string, types?: string): string[] =>
  build(from, program, types).errors.map((e) => e.message);

let dir = "";
let pch = "";
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ref-targets-"));
  pch = createPCH(dir);
});
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});
const run = (from: string, program: string, types?: string): string => {
  const result = build(from, program, types);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath: pch,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `target${count++}`,
    mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); }\n`,
  }).trim();
};

describe.each(["sources", "library"])("types of the %s", (from) => {
  const unrelated = (a: string, b: string): string =>
    `Cannot compare REF_TO ${a} with REF_TO ${b}: the targets are unrelated types`;
  const held = (a: string, b: string): string =>
    `Cannot assign REF_TO ${a} to REF_TO ${b}: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type`;

  it.each([
    ["SR", "DINT"],
    ["AI", "DINT"],
    ["AAI", "WORD"],
    ["AST", "ST2"],
    ["EN", "INT"],
    ["TS", "INT"],
  ])("REF_TO %s is no REF_TO %s", (a, b) => {
    const vars = `v : ${b}; p : REF_TO ${a}; q : REF_TO ${b};`;
    const shown = a === "TS" ? "STRING(10)" : a;
    expect(errorsOf(from, main(vars, "p := REF(v);"))).toEqual([
      held(b, shown),
    ]);
    const compared = errorsOf(from, main(vars, "IF p = q THEN ; END_IF"));
    expect(compared).toEqual([
      expect.stringMatching(
        /^Cannot compare .*the targets are unrelated types$/,
      ),
    ]);
    expect(errorsOf(from, main(vars, "p := q;"))).toHaveLength(1);
  });

  it("a subrange's variable is held apart from its base's", () => {
    const vars = "i : INT; s : SR; p : REF_TO SR; q : REF_TO INT;";
    expect(errorsOf(from, main(vars, "p := REF(i);"))).toHaveLength(1);
    expect(errorsOf(from, main(vars, "q := REF(s);"))).toHaveLength(1);
    expect(errorsOf(from, main(vars, "p := q;"))).toHaveLength(1);
    expect(errorsOf(from, main(vars, "q := p;"))).toHaveLength(1);
  });

  it("an ARRAY of another element is no target of REF_TO ARRAY", () => {
    for (const [a, b] of [
      ["SR", "INT"],
      ["AI", "INT"],
      ["EN", "INT"],
      ["ST", "ST2"],
      ["INT", "SR"],
    ] as const) {
      const [x, y] = [`ARRAY[0..1] OF ${a}`, `ARRAY[0..1] OF ${b}`];
      expect(
        errorsOf(
          from,
          main(`v : ${x}; p : REF_TO ${y};`, "IF p = REF(v) THEN ; END_IF"),
        ),
      ).toEqual([unrelated(y, x)]);
      const named = `TYPE X : ${x}; Y : ${y}; END_TYPE `;
      expect(
        errorsOf(from, named + main("v : X; p : REF_TO Y;", "p := REF(v);")),
      ).toHaveLength(1);
    }
  });

  it("the initial value of a global REF_TO is a reference of its type", () => {
    const only =
      "A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign 'p' in the body instead";
    const global = (value: string): string[] =>
      errorsOf(
        from,
        `VAR_GLOBAL i : INT; d : DINT; p : REF_TO INT := ${value}; END_VAR ` +
          main("", "r := 1;"),
      );
    expect(global("GetV()")).toEqual([only]);
    expect(global("ABS(i)")).toEqual([only]);
    expect(global("GetD()")).toEqual([held("DINT", "INT")]);
    expect(global("REF(d)")).toEqual([held("DINT", "INT")]);
    expect(global("ADR(d)")).toEqual([held("DINT", "INT")]);
    for (const value of ["GetR()", "GetA()", "REF(i)", "ADR(i)", "NULL"]) {
      expect(global(value)).toEqual([]);
    }
  });

  it.skipIf(!hasGpp)("related references build and run", () => {
    expect(
      run(
        from,
        `VAR_GLOBAL i : INT := 40; g : REF_TO AI := REF(i); END_VAR ` +
          main(
            `a : AAI := 3; p : REF_TO AI; s : SR; t : REF_TO SR2; v : ARRAY[0..1] OF SR; w : REF_TO ARRAY[0..1] OF SR2;
c : ARRAY[0..1] OF AI; x : REF_TO ARRAY[0..1] OF AI; l : ARRAY[0..1] OF STRING; y : REF_TO ARRAY[0..1] OF STRING(80);`,
            `p := REF(a); r := p^ + g^; IF t = REF(s) THEN r := 0; END_IF IF w = REF(v) THEN r := 0; END_IF
x := REF(c); IF x = REF(c) THEN r := r + 100; END_IF y := REF(l); IF y = REF(l) THEN r := r + 200; END_IF`,
          ),
      ),
    ).toBe("343");
  });
});

const ARRAYS = `TYPE M : ARRAY[0..1, 0..1] OF INT; TV : ARRAY[*] OF INT; PM : POINTER TO M;
S : STRUCT a : ARRAY[0..1, 0..1] OF INT; v : ARRAY[0..1] OF INT; END_STRUCT;
S2 : STRUCT s : S; q : ARRAY[0..1] OF S; END_STRUCT; END_TYPE
FUNCTION_BLOCK B VAR_INPUT a : ARRAY[0..1, 0..1] OF INT; v : ARRAY[0..1] OF INT; s : S; END_VAR END_FUNCTION_BLOCK
`;
describe.each(["sources", "library"])("ARRAYs in types of the %s", (from) => {
  const count2 = (path: string): string =>
    `'${path}' has 2 dimensions but is indexed with 1 index.`;
  const count1 = (path: string): string =>
    `'${path}' has 1 dimension but is indexed with 2 indices.`;

  it.each([
    ["x : S;", "x.a", 2],
    ["x : S;", "x.v", 1],
    ["x : B;", "x.a", 2],
    ["x : B;", "x.v", 1],
    ["x : B;", "x.s.a", 2],
    ["x : S2;", "x.s.a", 2],
    ["x : S2;", "x.q[1].v", 1],
    ["x : POINTER TO S;", "x^.a", 2],
    ["x : POINTER TO M;", "x^", 2],
    ["x : PM;", "x^", 2],
    ["x : ARRAY[0..1] OF POINTER TO S;", "x[0]^.a", 2],
    ["x : REF_TO ARRAY[0..1] OF INT;", "x^", 1],
  ])("%s %s takes an index per dimension", (vars, access, rank) => {
    const shown = access.replace(/\[\d\]/g, "[...]");
    const errors = (index: string): string[] =>
      errorsOf(from, main(vars, `r := ${access}[${index}];`), ARRAYS);
    expect(errors(rank === 2 ? "1" : "0, 1")).toEqual([
      rank === 2 ? count2(shown) : count1(shown),
    ]);
    expect(errors(rank === 2 ? "0, 1" : "1")).toEqual([]);
  });

  it("so does a member of the block itself or its base", () => {
    const block = (value: string): string[] =>
      errorsOf(
        from,
        `FUNCTION_BLOCK D EXTENDS B METHOD PUBLIC X : INT X := ${value}; END_METHOD
PROPERTY PUBLIC Y : INT GET Y := ${value}; END_GET END_PROPERTY END_FUNCTION_BLOCK ` +
          main("d : D;", "r := d.X() + d.Y;"),
        ARRAYS,
      );
    expect(block("a[0]")).toEqual([count2("a"), count2("a")]);
    expect(block("THIS^.v[0, 1]")).toHaveLength(2);
    expect(block("SUPER^.a[0]")).toHaveLength(2);
    expect(block("a[0, 1] + THIS^.v[0] + SUPER^.s.a[1, 1]")).toEqual([]);
  });

  it("an ARRAY of variable-length elements is no target", () => {
    for (const kind of ["POINTER TO", "REF_TO", "REFERENCE TO"]) {
      expect(
        errorsOf(from, main(`p : ${kind} ARRAY[0..1] OF TV;`, ";"), ARRAYS),
      ).toEqual([
        `${kind} an ARRAY of 'TV', a variable-length ARRAY[*] in PROGRAM 'Main': an element needs fixed bounds`,
      ]);
    }
    expect(
      errorsOf(from, main("p : POINTER TO ARRAY[0..1] OF M;", ";"), ARRAYS),
    ).toEqual([]);
  });
});

describe.each(["sources", "library"])("recursive types of the %s", (from) => {
  it.each([
    ["A : POINTER TO A;", "A -> A"],
    ["A : REF_TO A;", "A -> A"],
    ["A : ARRAY[0..1] OF POINTER TO A;", "A -> A"],
    ["A : POINTER TO ARRAY[0..1] OF A;", "A -> A"],
    ["A : POINTER TO C; C : REFERENCE TO A;", "A -> C -> A"],
  ])("%s refers to nothing but itself", (types, cycle) => {
    const source = `TYPE ${types} END_TYPE\n`;
    const { errors } =
      from === "sources"
        ? compile(source + main("x : A;", "r := 1;"), { features: FEATURES })
        : compileStlib([{ fileName: "l.st", source }], {
            name: "LC",
            version: "1.0.0",
            namespace: "lc",
            features: FEATURES,
          });
    expect(errors.map((e) => e.message)).toEqual([
      `TYPE 'A' refers to nothing but itself (${cycle}); only a member of a STRUCT, UNION or FUNCTION_BLOCK may refer back to the type it is in`,
    ]);
  });

  it.skipIf(!hasGpp).each([
    ["U : UNION p : POINTER TO U; n : LWORD; END_UNION;", "x.p := ADR(y);"],
    ["U : UNION p : REF_TO U; n : LWORD; END_UNION;", "x.p := REF(y);"],
    [
      "PU : POINTER TO U; U : UNION p : PU; n : LWORD; END_UNION;",
      "x.p := ADR(y);",
    ],
    [
      "PU : POINTER TO U; U : STRUCT p : PU; n : LWORD; END_STRUCT;",
      "x.p := ADR(y);",
    ],
  ])("%s runs", (types, bind) => {
    expect(
      run(
        from,
        main("x, y : U;", `${bind} y.n := 5; r := LWORD_TO_INT(x.p^.n);`),
        `TYPE ${types} END_TYPE\n`,
      ),
    ).toBe("5");
  });
});

describe.each(["sources", "library"])("addresses, types of the %s", (from) => {
  const COMPOSITES = `TYPE AR : ARRAY[0..1] OF INT; ST : STRUCT a : INT; END_STRUCT; EN : (e1, e2); PI : POINTER TO INT; RAR : REFERENCE TO AR; END_TYPE
FUNCTION_BLOCK FB VAR_INPUT v : INT; END_VAR END_FUNCTION_BLOCK
`;
  it.each(["ARRAY[0..1] OF INT", "ARRAY[0..1] OF ST", "AR", "ST", "EN", "FB"])(
    "an address is not assigned to a REFERENCE TO %s",
    (type) => {
      for (const op of type === "EN" ? ["REF"] : ["REF", "ADR"]) {
        expect(
          errorsOf(
            from,
            main(`a : ${type}; x : REFERENCE TO ${type};`, `x := ${op}(a);`),
            COMPOSITES,
          ),
        ).toEqual([
          `'x' is a REFERENCE TO: assigning ${op}() to it writes the address into what it refers to; rebind it with REF=`,
        ]);
      }
    },
  );

  it("nor to an alias of one, nor a REF to a reference to a pointer", () => {
    for (const body of ["x := REF(a);", "x := ADR(a);"]) {
      expect(
        errorsOf(from, main("a : AR; x : RAR;", body), COMPOSITES),
      ).toHaveLength(1);
    }
    expect(
      errorsOf(
        from,
        main("a : INT; x : REFERENCE TO PI;", "x := REF(a);"),
        COMPOSITES,
      ),
    ).toEqual([
      "Cannot assign REF_TO INT to POINTER TO INT: a POINTER TO takes ADR(...) or a pointer, not a REF_TO",
    ]);
  });

  it.skipIf(!hasGpp)("a value, or an address for a pointer, is", () => {
    expect(
      run(
        from,
        main(
          "a : AR := [1, 2]; b : AR; x : REFERENCE TO AR; i : INT := 40; p : PI; y : REFERENCE TO PI;",
          "x REF= b; x := a; y REF= p; y := ADR(i); r := b[1] + p^;",
        ),
        COMPOSITES,
      ),
    ).toBe("42");
  });

  const PROPERTIES = `TYPE ST : STRUCT m : INT; END_STRUCT; END_TYPE
INTERFACE I PROPERTY kf : INT GET END_GET END_PROPERTY PROPERTY kr : REFERENCE TO INT GET END_GET END_PROPERTY
PROPERTY kp : POINTER TO INT GET END_GET END_PROPERTY PROPERTY ks : ST GET END_GET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I VAR v : INT := 7; s : ST; END_VAR
PROPERTY PUBLIC kf : INT GET kf := v; END_GET END_PROPERTY PROPERTY PUBLIC kr : REFERENCE TO INT GET kr REF= v; END_GET END_PROPERTY
PROPERTY PUBLIC kp : POINTER TO INT GET kp := ADR(v); END_GET END_PROPERTY PROPERTY PUBLIC ks : ST GET ks := s; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
  const VARS =
    "f : F; i : I; a : ARRAY[0..1] OF F; p : POINTER TO INT; q : REF_TO INT; y : REFERENCE TO INT; l : LWORD;";
  const refused = (op: string, value: string): string =>
    `${op}() needs a variable, not the value PROPERTY '${/k\w/.exec(value)?.[0]}' gives: its getter returns a copy; assign it to a variable first`;

  it.each(["f.kf", "i.kf", "a[1].kf", "f.ks.m", "i.ks.m", "i.kp"])(
    "the value of the PROPERTY %s has none",
    (value) => {
      const errors = (body: string): string[] =>
        errorsOf(from, main(VARS, `i := f; ${body}`), PROPERTIES);
      expect(errors(`l := ADR(${value});`)).toEqual([refused("ADR", value)]);
      if (value === "i.kp") return;
      expect(errors(`p := ADR(${value});`)).toEqual([refused("ADR", value)]);
      expect(errors(`q := REF(${value});`)).toEqual([refused("REF", value)]);
    },
  );

  it("nor in the block itself", () => {
    for (const value of ["kf", "THIS^.kf", "ks.m"]) {
      expect(
        errorsOf(
          from,
          `FUNCTION_BLOCK D EXTENDS F METHOD PUBLIC X VAR p : POINTER TO INT; END_VAR p := ADR(${value}); END_METHOD END_FUNCTION_BLOCK ` +
            main("d : D;", "d.X();"),
          PROPERTIES,
        ),
      ).toEqual([refused("ADR", value)]);
    }
  });

  it("a REF_TO in the value has none, reached through a pointer or not", () => {
    const refs = `TYPE SQ : STRUCT q : REF_TO INT; p : POINTER TO INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK G VAR s : SQ; v : INT; END_VAR PROPERTY PUBLIC kq : SQ GET kq := s; END_GET END_PROPERTY PROPERTY PUBLIC kb : INT GET kb := v; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
    const vars = "g : G; pg : POINTER TO G; l : LWORD; p : POINTER TO INT;";
    for (const value of ["g.kq.q", "pg^.kq.q"]) {
      expect(errorsOf(from, main(vars, `l := ADR(${value});`), refs)).toEqual([
        refused("ADR", value),
      ]);
    }
    expect(
      errorsOf(
        from,
        `FUNCTION_BLOCK D EXTENDS G METHOD PUBLIC X VAR l : LWORD; END_VAR l := ADR(kb.1); END_METHOD END_FUNCTION_BLOCK ` +
          main("d : D;", "d.X();"),
        refs,
      ),
    ).toHaveLength(1);
    // What a pointer in the value points at is a variable
    for (const body of ["p := ADR(g.kq.p[1]);", "g.kq.p[1] := 3;"]) {
      expect(errorsOf(from, main(vars, body), refs)).toEqual([]);
    }
  });

  it.skipIf(!hasGpp)("what a PROPERTY refers or points to has", () => {
    expect(
      run(
        from,
        main(
          VARS,
          "i := f; p := ADR(i.kr); q := REF(f.kr); r := p^ + q^; p := ADR(i.kp^); r := r + p^; p := ADR(f.kp[0]); r := r + p^; q := REF(i.kp[0]); r := r + q^; y REF= f.kp[0]; r := r + y;",
        ),
        PROPERTIES,
      ),
    ).toBe("42");
  });
});
