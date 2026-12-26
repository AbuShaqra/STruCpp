// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a program does with a library's declarations is checked, and works, as
 * with the same declarations in its own sources.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions, CompileResult } from "../../src/types.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

type Dialect = Pick<CompileOptions, "features" | "dialect">;

// Without the refusal of positional block arguments, which has a test of its own
const TWINCAT: Dialect = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features
    .filter((f) => f !== "no_positional_block_arguments")
    .map((f) => `+${f.replace(/^\+/, "")}`),
};
const STANDARD: Dialect = { dialect: "iec-3" };
const SETS: ReadonlyArray<readonly [string, Dialect]> = [
  ["default", {}],
  ["iec-3", STANDARD],
  ["twincat3", TWINCAT],
];

interface Source {
  fileName: string;
  source: string;
}

function buildLibrary(
  sources: string | Source[],
  dialect: Dialect = {},
  name = "LA",
  dependencies: StlibArchive[] = [],
): ReturnType<typeof compileStlib> {
  return compileStlib(
    typeof sources === "string"
      ? [{ fileName: `${name}.st`, source: sources }]
      : sources,
    {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      dependencies,
      ...dialect,
    },
  );
}

function library(...args: Parameters<typeof buildLibrary>): StlibArchive {
  const built = buildLibrary(...args);
  expect(built.errors.map((e) => e.message)).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
}

function build(
  source: string,
  libraries: StlibArchive[] = [],
  dialect: Dialect = {},
): CompileResult {
  return compile(source, {
    ...dialect,
    headerFileName: "generated.hpp",
    libraries,
  });
}

const messages = (list: ReadonlyArray<{ message: string }>): string[] =>
  list.map((e) => e.message);

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-library-use-"));
  pchPath = createPCH(tempDir);
}, 60000);
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

let runs = 0;
/** The values of Main's `r : ARRAY[0..count - 1]` after one cycle. */
function run(result: CompileResult, count: number): string {
  expect(messages(result.errors)).toEqual([]);
  const testName = `use_${runs++}`;
  const dir = path.join(tempDir, testName);
  fs.mkdirSync(dir);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName,
    mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << static_cast<long long>(p.R[i].get()) << ' ';
  return 0;
}`,
  });
}

describe("The interface inputs of a library FUNCTION", () => {
  const LIBRARY = `INTERFACE It METHOD M : INT END_METHOD END_INTERFACE
INTERFACE Iw EXTENDS It METHOD W : INT END_METHOD END_INTERFACE
INTERFACE Iu METHOD U : INT END_METHOD END_INTERFACE
TYPE Al : It; Sx : STRUCT i : It; END_STRUCT; En : (E1, E2); END_TYPE
FUNCTION_BLOCK Fok IMPLEMENTS It METHOD PUBLIC M : INT M := 7; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK Fw IMPLEMENTS Iw METHOD PUBLIC M : INT M := 8; END_METHOD METHOD PUBLIC W : INT W := 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK Fc END_FUNCTION_BLOCK
FUNCTION Fp : INT VAR_INPUT i : It; END_VAR IF i <> NULL THEN Fp := i.M(); END_IF; END_FUNCTION
FUNCTION Fal : INT VAR_INPUT i : Al; END_VAR Fal := i.M(); END_FUNCTION
FUNCTION Fio : INT VAR_IN_OUT i : It; END_VAR Fio := i.M(); END_FUNCTION
FUNCTION Fset : INT VAR_IN_OUT i : It; o : Fw; END_VAR i := o; Fset := 1; END_FUNCTION
FUNCTION_BLOCK Fb VAR_IN_OUT i : It; END_VAR
METHOD PUBLIC Q : INT VAR_IN_OUT i : It; END_VAR Q := i.M(); END_METHOD
END_FUNCTION_BLOCK
`;
  const VARS =
    "b : Fb; c : Fc; n : INT; s : Sx; e : En; u : Iu; ok : Fok; p : REF_TO Fok; r : INT;";

  it.each(
    SETS.flatMap(([set, dialect]) =>
      (["library", "source"] as const).map(
        (from) => [set, from, dialect] as const,
      ),
    ),
  )("refuses what is no instance of it, %s, %s", (_set, from, dialect) => {
    const libraries = from === "library" ? [library(LIBRARY, dialect)] : [];
    const own = from === "library" ? "" : LIBRARY;
    const of = (body: string): string[] =>
      messages(build(own + main(VARS, body), libraries, dialect).errors);
    // A library's FUNCTION is named; a METHOD, a block and the sources' are not
    const refused = (call: string, got: string, why = ""): string =>
      from === "library" && call.startsWith("F")
        ? `Argument 'i' of '${call.replace(/\(.*/, "")}' expects It, got ${got}${why}`
        : `Cannot assign ${got} to It${why}`;
    const noInstance = ": Fc does not implement It";
    for (const call of ["Fp(", "Fp(i := ", "Fal(", "Fio(", "b.Q("]) {
      expect(of(`r := ${call}c);`)).toEqual([refused(call, "Fc", noInstance)]);
      expect(of(`r := ${call}n);`)).toEqual([refused(call, "INT")]);
      expect(of(`r := ${call}s);`)).toEqual([refused(call, "Sx")]);
      expect(of(`r := ${call}e);`)).toEqual([refused(call, "En")]);
      expect(of(`r := ${call}u);`)).toEqual([
        refused(call, "Iu", ": IU does not extend IT"),
      ]);
      expect(of(`r := ${call}ok);`)).toEqual([]);
    }
    expect(of("b(i := c);")).toEqual([refused("b(", "Fc", noInstance)]);
    expect(of("r := Fp(3);")).toEqual([refused("Fp(", "INT")]);
    expect(of("r := Fp(p);")).toHaveLength(1);
  });

  it.runIf(hasGpp)(
    "takes instances, interfaces and NULL",
    () => {
      const program = main(
        "ok : Fok; w : Fw; i, j : It; iw : Iw; a : Al; q : ARRAY[0..1] OF It; s : Sx; b : Fb; r : ARRAY[0..12] OF INT;",
        `i := ok; iw := w; a := ok; q[1] := w; s.i := ok;
r[0] := Fp(ok); r[1] := Fp(i := w); r[2] := Fp(iw); r[3] := Fp(a); r[4] := Fp(NULL); r[5] := Fal(ok);
r[6] := Fio(ok); r[7] := Fio(iw); r[8] := Fio(q[1]); r[9] := Fio(s.i); r[10] := b.Q(ok); r[11] := Fset(j, w); r[12] := j.M();`,
      );
      expect(run(build(program, [library(LIBRARY)]), 13)).toBe(
        "7 8 8 7 0 7 7 8 8 7 7 1 8",
      );
    },
    60000,
  );
});

describe("Values of a library's enumerations as defaults", () => {
  const LIBRARY = `TYPE En : (E1, E2); Eo : (O1, O2); Eb : INT (V1 := 5, V2 := 6); END_TYPE\n`;
  const TYPES = `TYPE D : STRUCT m : En := O2; a : ARRAY[0..1] OF En := [O2, O1]; b : En := V2; END_STRUCT; END_TYPE\n`;

  it("refuses a value of another enumeration in a STRUCT field", () => {
    for (const dialect of [{}, STANDARD]) {
      expect(
        messages(
          build(TYPES + main("d : D;", ""), [library(LIBRARY)], dialect).errors,
        ),
      ).toEqual([
        "Cannot assign Eo to En",
        "Cannot assign Eo to En",
        "Cannot assign Eo to En",
        "Cannot assign Eb to En",
      ]);
    }
  });

  it.runIf(hasGpp)(
    "converts it where the TwinCAT set only warns",
    () => {
      const program = main(
        "d : D; r : ARRAY[0..2] OF INT;",
        "r[0] := TO_INT(d.m); r[1] := TO_INT(d.a[0]); r[2] := TO_INT(d.b);",
      );
      const first = library(LIBRARY, TWINCAT);
      const direct = build(TYPES + program, [first], TWINCAT);
      expect(messages(direct.warnings)).toContain(
        "Implicit conversion from one enumeration type (EO) to another (EN)",
      );
      expect(run(direct, 3)).toBe("1 1 6");
      const second = library(TYPES, TWINCAT, "LB", [first]);
      expect(run(build(program, [first, second], TWINCAT), 3)).toBe("1 1 6");
    },
    60000,
  );

  it.runIf(hasGpp)(
    "takes a value as the default of an integer field",
    () => {
      const result = build(
        `TYPE D : STRUCT m : INT := O2; n : DINT := V2; END_STRUCT; END_TYPE\n${main(
          "d : D; r : ARRAY[0..1] OF INT;",
          "r[0] := d.m; r[1] := TO_INT(d.n);",
        )}`,
        [library(LIBRARY)],
      );
      expect(run(result, 2)).toBe("1 6");
    },
    60000,
  );
});

describe("A FUNCTION input of a library's enumeration with a default", () => {
  const TYPES = `TYPE E : (P1, P2, P3) := P2; Eb : DINT (Q1 := 4, Q2 := 9) := Q2; Al : E; Am : E := P3; Max : (X1, X2) := X2; Nd : (N1, N2); END_TYPE\n`;
  const input = (name: string, type: string, value = "e"): string =>
    `FUNCTION ${name} : INT VAR_INPUT e : ${type}; END_VAR ${name} := TO_INT(${value}); END_FUNCTION\n`;
  const FUNCTIONS =
    input("Fe", "E") +
    input("Fb", "Eb") +
    input("Fa", "Al") +
    input("Fm", "Am") +
    input("Fr", "ARRAY[0..1] OF E", "e[1]") +
    input("Fx", "Max");
  const PROGRAM = main(
    "r : ARRAY[0..6] OF INT;",
    "r[0] := Fe(); r[1] := Fb(); r[2] := Fa(); r[3] := Fm(); r[4] := Fr(); r[5] := Fx(); r[6] := Fe(P3);",
  );

  it.runIf(hasGpp)(
    "can be left out, wherever the FUNCTION is declared",
    () => {
      const types = library(TYPES);
      const functions = library(FUNCTIONS, {}, "LB", [types]);
      const expected = "1 9 1 2 1 1 2";
      expect(run(build(PROGRAM, [types, functions]), 7)).toBe(expected);
      expect(run(build(FUNCTIONS + PROGRAM, [types]), 7)).toBe(expected);
      expect(run(build(PROGRAM, [library(TYPES + FUNCTIONS)]), 7)).toBe(
        expected,
      );
    },
    60000,
  );

  it("stays required for an enumeration without a default", () => {
    expect(
      messages(
        build(input("Fn", "Nd") + main("r : INT;", "r := Fn();"), [
          library(TYPES),
        ]).errors,
      ),
    ).toEqual(["'Fn' is missing required input: E"]);
  });

  it("finds the TYPE beside a global of its name", () => {
    expect(
      messages(
        build(`VAR_GLOBAL E : E; END_VAR\n${main("", "")}`, [library(TYPES)])
          .errors,
      ),
    ).toEqual([]);
  });
});

describe("A library enumeration named like a bundled block", () => {
  it.runIf(hasGpp).each(["SR", "Ton"])(
    "is meant by %s#value",
    (name) => {
      const bundled = loadStlibArchive(
        JSON.parse(
          fs.readFileSync(
            new URL("../../libs/iec-standard-fb.stlib", import.meta.url),
            "utf8",
          ),
        ) as StlibArchive,
      );
      const own = library(`TYPE ${name} : (Za, Zb); END_TYPE
FUNCTION U : INT VAR v : ${name}; END_VAR v := ${name}#Zb; U := TO_INT(v); END_FUNCTION
`);
      const result = build(main("r : ARRAY[0..0] OF INT;", "r[0] := U();"), [
        own,
        bundled,
      ]);
      expect(run(result, 1)).toBe("1");
    },
    60000,
  );
});

describe("The initial value of a global that reads a library's", () => {
  const LIBRARY = `TYPE S : STRUCT a : INT := 3; END_STRUCT; E : (e1, e2); Ar : ARRAY[0..2] OF INT; END_TYPE
VAR_GLOBAL gv : INT := 5; ga : Ar := [1, 2, 3]; gs : S; END_VAR
VAR_GLOBAL CONSTANT kc : INT := 7; ka : ARRAY[0..1] OF INT := [4, 5]; END_VAR
`;
  const global = (type: string, value: string): string =>
    `VAR_GLOBAL pg : ${type} := ${value}; END_VAR\n`;
  const refusal = (name: string): string =>
    `The initial value of global 'pg' reads global '${name}', which is no CONSTANT: an initial value is a constant expression`;

  it("is refused under iec-3 unless it is a constant", () => {
    const libraries = [library(LIBRARY, STANDARD)];
    const of = (type: string, value: string): string[] =>
      messages(
        build(global(type, value) + main("", ""), libraries, STANDARD).errors,
      );
    expect(of("INT", "gv")).toEqual([refusal("gv")]);
    expect(of("INT", "gv + 1")).toEqual([refusal("gv")]);
    expect(of("INT", "ga[1]")).toEqual([refusal("ga")]);
    expect(of("INT", "gs.a")).toEqual([refusal("gs")]);
    expect(of("ARRAY[0..1] OF INT", "[gv, 2]")).toEqual([refusal("gv")]);
    expect(of("INT", "kc")).toEqual([]);
    expect(of("INT", "ka[1]")).toEqual([]);
    expect(of("E", "e2")).toEqual([]);
    expect(of("REF_TO INT", "REF(gv)")).toEqual([]);
    expect(of("DINT", "UPPER_BOUND(ga, 1)")).toEqual([]);
    // The sources' own global of the name is the one read
    expect(
      messages(
        build(
          `VAR_GLOBAL CONSTANT gv : INT := 2; END_VAR\n${global("INT", "gv")}${main("", "")}`,
          libraries,
          STANDARD,
        ).errors,
      ),
    ).toEqual([]);
  });

  it("is refused in a second library too, and accepted in the other sets", () => {
    const source = global("INT", "gv");
    expect(
      messages(
        buildLibrary(source, STANDARD, "LB", [library(LIBRARY, STANDARD)])
          .errors,
      ),
    ).toEqual([refusal("gv")]);
    for (const dialect of [{}, TWINCAT]) {
      expect(
        messages(
          build(source + main("", ""), [library(LIBRARY, dialect)], dialect)
            .errors,
        ),
      ).toEqual([]);
    }
  });
});

describe("A STRING literal longer than a library's STRING(n)", () => {
  const LIBRARY = `TYPE Ss : STRING[5]; Sw : WSTRING[5]; As : ARRAY[0..1] OF STRING[5]; Aa : ARRAY[0..1] OF Ss; END_TYPE
TYPE St : STRUCT s : STRING[5]; n : Ss; a : As; END_STRUCT; Su : St; END_TYPE
FUNCTION Fs : INT VAR_INPUT n : INT; s : STRING[5]; END_VAR Fs := LEN(s); END_FUNCTION
FUNCTION_BLOCK Bs VAR_INPUT s : STRING[5]; END_VAR
METHOD PUBLIC M : INT VAR_INPUT q : STRING[5]; END_VAR M := LEN(q); END_METHOD
PROPERTY PUBLIC P : STRING[5] GET P := s; END_GET SET s := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Bd EXTENDS Bs VAR_INPUT u : Ss; END_VAR END_FUNCTION_BLOCK
`;
  const L = "'abcdefgh'";
  const cut =
    "A STRING literal of 8 characters is longer than STRING(5): it is cut to 5";
  const cases: ReadonlyArray<readonly [string, string, string, number]> = [
    ["an alias", "a : Ss;", `a := ${L};`, 1],
    ["an initial value", `a : Ss := ${L};`, "", 1],
    ["elements", "a : As; b : Aa;", `a[0] := ${L};\nb[1] := ${L};`, 2],
    [
      "members",
      "a : St; b : Su;",
      `a.s := ${L};\na.n := ${L};\na.a[0] := ${L};\nb.s := ${L};`,
      4,
    ],
    ["a structure initializer", `a : St := (s := ${L});`, "", 1],
    [
      "FUNCTION inputs",
      "r : INT;",
      `r := Fs(1, ${L});\nr := Fs(n := 1, s := ${L});`,
      2,
    ],
    [
      "FUNCTION_BLOCK and METHOD inputs",
      "a : Bs; r : INT;",
      `a(s := ${L});\na(${L});\na.s := ${L};\nr := a.M(${L});\na.P := ${L};`,
      5,
    ],
    [
      "inherited inputs",
      "a : Bd; r : INT;",
      `a(s := ${L});\na(u := ${L});\nr := a.M(q := ${L});`,
      3,
    ],
    ["what fits", "a : Ss; r : INT;", "a := 'abcde'; r := Fs(1, 'abcde');", 0],
    ["a STRING of the default length", "s : STRING;", `s := ${L};`, 0],
  ];

  it.each(cases)("warns for %s", (_what, vars, body, count) => {
    for (const dialect of [{}, TWINCAT]) {
      const program = main(vars, body);
      const expected = new Array<string>(count).fill(cut);
      const own = build(LIBRARY + program, [], dialect);
      const used = build(program, [library(LIBRARY, dialect)], dialect);
      expect(messages(own.errors)).toEqual([]);
      expect(messages(used.errors)).toEqual([]);
      expect(messages(own.warnings).filter((m) => m === cut)).toEqual(expected);
      expect(messages(used.warnings).filter((m) => m === cut)).toEqual(
        expected,
      );
    }
  });

  it("warns in a FUNCTION_BLOCK that extends a library's", () => {
    const result = build(
      `FUNCTION_BLOCK Ub EXTENDS Bs
VAR n : INT; END_VAR
s := ${L};
n := M(${L});
END_FUNCTION_BLOCK
${main("u : Ub;", `u(s := ${L});`)}`,
      [library(LIBRARY)],
    );
    expect(messages(result.warnings)).toEqual([cut, cut, cut]);
  });

  it("counts a WSTRING in code units", () => {
    expect(
      messages(
        build(main("a : Sw;", 'a := "abcdefgh";'), [library(LIBRARY)]).warnings,
      ),
    ).toEqual([
      "A WSTRING literal of 8 UTF-16 code units is longer than WSTRING(5): it is cut to 5",
    ]);
  });
});

describe("Declarations a library cannot export", () => {
  it("warns for a PROGRAM and a CONFIGURATION, at each", () => {
    const built = buildLibrary(`FUNCTION F : INT F := 1; END_FUNCTION
PROGRAM Pq VAR x : INT; END_VAR x := F(); END_PROGRAM
CONFIGURATION Cq RESOURCE R ON PLC TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM I WITH T : Pq; END_RESOURCE END_CONFIGURATION
`);
    expect(built.success).toBe(true);
    expect(built.warnings?.map((w) => [w.line, w.message])).toEqual([
      [
        2,
        "PROGRAM 'Pq' is not exported by the library: a program that uses the library cannot name it; write it as a FUNCTION_BLOCK, or declare it in the program",
      ],
      [
        3,
        "CONFIGURATION 'Cq' is left out of the library, with its tasks and global variables: the program that uses the library declares its own",
      ],
    ]);
  });

  it("does not warn in a program", () => {
    expect(messages(build(main("", "")).warnings)).toEqual([]);
  });
});

describe("A REF_TO an alias of STRING(n)", () => {
  const LIBRARY = `TYPE Ss : STRING[5]; S7 : STRING[7]; Sw : WSTRING[5]; Pr : REF_TO Ss; H : STRUCT p : REF_TO Ss; END_STRUCT; END_TYPE
FUNCTION Fr : REF_TO Ss VAR_INPUT x : REF_TO Ss; END_VAR VAR_OUTPUT o : REF_TO Ss; END_VAR Fr := x; o := x; END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT i : REF_TO Ss; END_VAR VAR_OUTPUT q : REF_TO Ss; END_VAR q := i; END_FUNCTION_BLOCK
`;

  it.runIf(hasGpp).each(["library", "source"])(
    "takes another of its type, %s",
    (from) => {
      const program = main(
        "x : Ss := 'abc'; p, q, q2, q3 : REF_TO Ss; z : REF_TO STRING[5]; h : H; k : Pr; b : B; a : ARRAY[0..1] OF REF_TO Ss; r : ARRAY[0..7] OF INT;",
        `p := REF(x); q := p; h.p := q; k := h.p; a[1] := k; z := a[1]; b(i := q); q2 := Fr(b.q, o => q3);
r[0] := LEN(q^); r[1] := LEN(h.p^); r[2] := LEN(k^); r[3] := LEN(a[1]^); r[4] := LEN(z^); r[5] := LEN(b.q^); r[6] := LEN(q2^); r[7] := LEN(q3^);`,
      );
      const result =
        from === "library"
          ? build(program, [library(LIBRARY)])
          : build(LIBRARY + program);
      expect(run(result, 8)).toBe("3 3 3 3 3 3 3 3");
    },
    60000,
  );

  it("refuses one of another length or character type", () => {
    for (const target of ["S7", "Sw", "STRING[7]"]) {
      const errors = messages(
        build(main(`p : REF_TO Ss; q : REF_TO ${target};`, "q := p;"), [
          library(LIBRARY),
        ]).errors,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(
        /^Cannot assign REF_TO STRING\(5\) to REF_TO .*: a REF_TO can only hold/,
      );
    }
  });
});

describe("What a conversion takes", () => {
  const TYPES = `INTERFACE It METHOD M : INT END_METHOD END_INTERFACE
TYPE S : STRUCT a : INT := 2; END_STRUCT; U : UNION a : INT; b : BYTE; END_UNION; Pt : POINTER TO S; END_TYPE
FUNCTION_BLOCK B IMPLEMENTS It METHOD PUBLIC M : INT M := 5; END_METHOD END_FUNCTION_BLOCK
`;
  const one = "a conversion takes one value";

  it("refuses an ANY input's descriptor", () => {
    const of = (type: string, value: string): string[] =>
      messages(
        build(
          `FUNCTION G : INT VAR_INPUT x : ANY_INT; END_VAR VAR y : ${type}; END_VAR y := ${value}; G := 1; END_FUNCTION
${main("a, r : INT;", "r := G(a);")}`,
        ).errors,
      );
    for (const [type, call] of [
      ["INT", "TO_INT"],
      ["LREAL", "TO_LREAL"],
      ["STRING", "TO_STRING"],
      ["INT", "DINT_TO_INT"],
    ]) {
      const message = `Argument 'IN' of '${call}' is a __SYSTEM.AnyType, the descriptor an ANY input holds: ${one}; read it through the descriptor's pValue`;
      expect(of(type!, `${call}(x)`)).toEqual([message]);
      expect(of(type!, `${call}((x))`)).toEqual([message]);
    }
    expect(of("DINT", "TO_DINT(x.diSize)")).toEqual([]);
  });

  it.each(["library", "source"])(
    "refuses a STRUCT or an instance, %s",
    (from) => {
      const libraries = from === "library" ? [library(TYPES, TWINCAT)] : [];
      const of = (operand: string): string[] =>
        messages(
          build(
            (from === "library" ? "" : TYPES) +
              main(
                "s : S; u : U; b : B; i : It; p : POINTER TO S; a : ARRAY[0..1] OF S; r : INT;",
                `r := TO_INT(${operand});`,
              ),
            libraries,
            TWINCAT,
          ).errors,
        );
      const struct = `Argument 'IN' of 'TO_INT' is of type S: ${one}; convert a member`;
      for (const operand of ["s", "a[0]", "p^"]) {
        expect(of(operand)).toEqual([struct]);
      }
      expect(of("u")).toEqual([
        `Argument 'IN' of 'TO_INT' is of type U: ${one}; convert a member`,
      ]);
      for (const operand of ["b", "i"]) {
        const errors = of(operand);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(
          /is an instance of (B|IT): a conversion takes/,
        );
      }
      expect(of("p")).toEqual([]);
    },
  );

  it.runIf(hasGpp)(
    "takes members, results and addresses",
    () => {
      const program = main(
        "s : S; b : B; i : It; p : POINTER TO S; q : Pt; r : ARRAY[0..5] OF INT;",
        `p := ADR(s); q := p; i := b; r[0] := TO_INT(s.a); r[1] := TO_INT(b.M()); r[2] := TO_INT(i.M()); r[3] := TO_INT(p^.a);
r[4] := BOOL_TO_INT(TO_LWORD(p) = TO_LWORD(ADR(s))); r[5] := BOOL_TO_INT(TO_LWORD(q) <> 0);`,
      );
      expect(run(build(TYPES + program, [], TWINCAT), 6)).toBe("2 5 5 2 1 1");
    },
    60000,
  );
});

describe("SUPER^(...) with an ANY input", () => {
  const BASE = `FUNCTION_BLOCK Ba VAR_INPUT x : ANY; y : ANY_INT; END_VAR VAR PUBLIC z : DINT; END_VAR z := x.diSize; END_FUNCTION_BLOCK\n`;
  const derived = (body: string): string =>
    `FUNCTION_BLOCK Co EXTENDS Ba VAR w : LINT; s : STRING[9]; END_VAR ${body} END_FUNCTION_BLOCK\n`;

  it.runIf(hasGpp).each(["library", "source"])(
    "passes the variable, base from a %s",
    (from) => {
      const libraries = from === "library" ? [library(BASE)] : [];
      const own = from === "library" ? "" : BASE;
      for (const [body, size] of [
        ["SUPER^(x := w);", "8"],
        ["SUPER^(x := s);", "10"],
        ["x := w; SUPER^();", "8"],
      ]) {
        const result = build(
          `${own}${derived(body!)}${main("c : Co; r : ARRAY[0..0] OF DINT;", "c(); r[0] := c.z;")}`,
          libraries,
        );
        expect(run(result, 1)).toBe(size);
      }
    },
    60000,
  );

  it("refuses what the input does not take", () => {
    const of = (body: string): string[] =>
      messages(build(BASE + derived(body) + main("c : Co;", "c();")).errors);
    expect(of("SUPER^(y := s);")).toEqual([
      "Argument 'y' of 'SUPER' expects ANY_INT, got STRING",
    ]);
    expect(of("SUPER^(x := w + 1);")[0]).toMatch(
      /^Argument 'x' of 'SUPER' is no variable/,
    );
  });
});

describe("A library's global variable list", () => {
  const QUALIFIED = "{attribute 'qualified_only'} ";
  const sources = (mark: string): Source[] => [
    {
      fileName: "blocks.st",
      source: `TYPE S : STRUCT a : INT := 3; END_STRUCT; END_TYPE
FUNCTION_BLOCK B VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT M := 9; END_METHOD
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION Fq : INT Fq := GVL.a; END_FUNCTION
`,
    },
    {
      fileName: "GVL.st",
      source: `${mark}VAR_GLOBAL a : INT := 4; s : S; q : ARRAY[0..2] OF INT := [1, 2, 3]; b : B; END_VAR\n`,
    },
    {
      fileName: "GC.st",
      source: `${mark}VAR_GLOBAL CONSTANT N : INT := 2; END_VAR\n`,
    },
  ];
  const list = (mark: string, name: string, vars: string): StlibArchive =>
    library(
      [
        {
          fileName: "GVL.st",
          source: `${mark}VAR_GLOBAL ${vars} END_VAR\n`,
        },
      ],
      TWINCAT,
      name,
    );

  it.runIf(hasGpp).each([
    ["qualified_only", QUALIFIED],
    ["plain", ""],
  ])(
    "qualifies its variables, %s",
    (_what, mark) => {
      const program = `TYPE T : STRUCT k : INT := GC.N; END_STRUCT; END_TYPE
VAR_GLOBAL pg : INT := GVL.a; END_VAR
FUNCTION_BLOCK F VAR a : INT := 1; END_VAR VAR_OUTPUT o : INT; END_VAR
o := GVL.a * 10 + a;
END_FUNCTION_BLOCK
${main(
  "x : ARRAY[0..GC.N] OF INT; y : INT := LA.GVL.s.a; t : T; f : F; p : REF_TO INT; r : ARRAY[0..12] OF INT;",
  `r[0] := GVL.a; r[1] := LA.GVL.q[2]; r[2] := pg; r[3] := y; r[4] := t.k; r[5] := TO_INT(UPPER_BOUND(x, 1));
f(); r[6] := f.o; GVL.b(i := 5); r[7] := GVL.b.o; LA.GVL.b(i := 6, o => r[8]); r[9] := LA.GVL.b.M();
p := REF(GVL.a); p^ := 7; r[10] := Fq(); GVL.a := 8; r[11] := Fq();
CASE r[5] OF GC.N: r[12] := 11; END_CASE;`,
)}`;
      const result = build(program, [library(sources(mark), TWINCAT)], TWINCAT);
      expect(run(result, 13)).toBe("4 3 4 3 2 2 41 6 7 9 7 8 11");
    },
    60000,
  );

  // A local `a` renames the library's in C++: every other use follows
  it.runIf(hasGpp)(
    "leaves the bare names beside a local of the name",
    () => {
      const result = build(
        `FUNCTION_BLOCK F VAR a, s, b, N : INT := 1; END_VAR VAR_OUTPUT o : INT; END_VAR
o := GVL.a * 10 + a + GVL.s.a + GC.N + LA.GVL.b.o;
END_FUNCTION_BLOCK
FUNCTION Fx : INT
VAR_EXTERNAL a : INT; END_VAR
Fx := a;
END_FUNCTION
${main(
  "f : F; x : ARRAY[0..N] OF INT; y : INT := a; p : REF_TO INT; r : ARRAY[0..9] OF INT;",
  `f(); r[0] := f.o; r[1] := a; r[2] := s.a; b(i := 5); r[3] := b.o; r[4] := b.M(); r[5] := TO_INT(UPPER_BOUND(x, 1)); r[6] := y;
p := REF(a); p^ := 7; r[7] := Fq(); FOR a := 1 TO 3 DO r[8] := r[8] + a; END_FOR; r[9] := Fx();`,
)}`,
        [library(sources(""), TWINCAT)],
        TWINCAT,
      );
      expect(run(result, 10)).toBe("46 4 3 6 9 2 4 7 6 4");
    },
    60000,
  );

  it.runIf(hasGpp)(
    "is told apart from another library's of its name",
    () => {
      const first = list(QUALIFIED, "LA", "a : INT := 4;");
      const second = list(QUALIFIED, "LB", "a : INT := 40; only : INT := 6;");
      const program = (value: string): CompileResult =>
        build(
          main("r : ARRAY[0..0] OF INT;", `r[0] := ${value};`),
          [first, second],
          TWINCAT,
        );
      expect(run(program("LA.GVL.a + LB.GVL.a + GVL.only"), 1)).toBe("50");
      expect(messages(program("GVL.a").errors)).toEqual([
        "'GVL.a' is in the global variable lists 'GVL' of the libraries LA and LB; qualify it as LA.GVL.A or LB.GVL.A",
      ]);
    },
    60000,
  );

  it.runIf(hasGpp)(
    "gives way to the sources' names",
    () => {
      const libraries = [
        library(
          [
            {
              fileName: "GVL.st",
              source: `${QUALIFIED}VAR_GLOBAL a : INT := 4; END_VAR\n`,
            },
          ],
          TWINCAT,
        ),
      ];
      const result = build(
        `TYPE S : STRUCT a : INT := 3; END_STRUCT; END_TYPE\n${main(
          "GVL : S; r : ARRAY[0..1] OF INT;",
          "r[0] := GVL.a; r[1] := LA.GVL.a;",
        )}`,
        libraries,
        TWINCAT,
      );
      expect(run(result, 2)).toBe("3 4");
    },
    60000,
  );

  it("reports what the list does not hold, once", () => {
    const libraries = [library(sources(QUALIFIED), TWINCAT)];
    const of = (body: string): string[] =>
      messages(build(main("r : INT;", body), libraries, TWINCAT).errors);
    const unknown =
      "'ZZ' is not a variable of global variable list 'GVL' of library LA";
    expect(of("r := GVL.zz;")).toEqual([unknown]);
    expect(of("r := LA.GVL.zz;")).toEqual([unknown]);
    expect(of("GVL.zz();")).toEqual([unknown]);
    expect(of("LA.GVL.zz();")).toEqual([unknown]);
    expect(of("GC.N := 3;")).toEqual([
      "Cannot assign to CONSTANT variable 'GC.N'",
    ]);
  });

  it("leaves an unknown name to the namespace of the list's name", () => {
    const libraries = [
      library(`${QUALIFIED}VAR_GLOBAL a : INT := 4; END_VAR\n`, TWINCAT),
    ];
    const of = (value: string): string[] =>
      messages(
        build(main("r : INT;", `r := ${value};`), libraries, TWINCAT).errors,
      );
    expect(of("LA.a")).toEqual([]);
    expect(of("LA.zz")).toEqual([
      "Library LA (namespace 'LA') declares no 'ZZ'",
    ]);
  });

  it("needs the features the sources' lists and namespaces need", () => {
    const libraries = [
      library([
        { fileName: "GVL.st", source: "VAR_GLOBAL a : INT := 4; END_VAR\n" },
      ]),
    ];
    const of = (value: string, features: string[] = []): string[] =>
      messages(
        build(main("r : INT;", `r := ${value};`), libraries, { features })
          .errors,
      );
    const lists =
      /^Global variable list access 'GVL\.a' needs the feature named_global_lists/;
    const spaces =
      /^Qualifying 'GVL' by the namespace of library LA needs the feature library_namespaces/;
    expect(of("a")).toEqual([]);
    expect(of("GVL.a")).toEqual([expect.stringMatching(lists)]);
    expect(of("GVL.a", ["+named_global_lists"])).toEqual([]);
    expect(of("LA.GVL.a", ["+named_global_lists"])).toEqual([
      expect.stringMatching(spaces),
    ]);
    expect(of("LA.GVL.a", ["+library_namespaces"])).toEqual([
      expect.stringMatching(lists),
    ]);
  });

  it.runIf(hasGpp)(
    "is reached from a test file",
    () => {
      const output = runE2ETestPipeline({
        sourceST: main("r : INT;", "r := GVL.a;"),
        testST: `TEST 'lists'
VAR m : Main; x : INT := GVL.a; END_VAR
m(); ASSERT_EQ(m.r, 4); ASSERT_EQ(LA.GVL.a, 4); ASSERT_EQ(x, 4);
GVL.a := 5; m(); ASSERT_EQ(m.r, 5);
END_TEST
`,
        compileOptions: {
          ...TWINCAT,
          libraries: [library(sources(QUALIFIED), TWINCAT)],
        },
        testFeatures: TWINCAT.features!,
        passSourceAst: true,
      });
      expect(output.stdout).toMatch(/1 passed, 0 failed/);
    },
    120000,
  );
});

describe("A library's own namespace", () => {
  const BASE = `INTERFACE It METHOD M : INT END_METHOD END_INTERFACE
TYPE T : STRUCT a : INT := 1; END_STRUCT; E : (e1, e2, e3); Al : LA.T; En : STRUCT x : LA.E := LA.E.e3; END_STRUCT; END_TYPE
VAR_GLOBAL g : INT := 3; END_VAR
VAR_GLOBAL CONSTANT K : INT := 2; END_VAR
FUNCTION_BLOCK Bb IMPLEMENTS LA.It VAR_OUTPUT o : INT; END_VAR METHOD PUBLIC M : INT M := 5; END_METHOD o := 6; END_FUNCTION_BLOCK
FUNCTION_BLOCK Bd EXTENDS LA.Bb END_FUNCTION_BLOCK
FUNCTION F : INT VAR_INPUT x : LA.T; END_VAR F := x.a + LA.g; END_FUNCTION
`;
  const zed = (vars: string, body: string): string =>
    `FUNCTION Zed : INT VAR ${vars} END_VAR ${body} END_FUNCTION\n`;
  const PROGRAM = main("r : ARRAY[0..0] OF INT;", "r[0] := Zed();");

  // A list named like the library is no declaration that hides the namespace
  it.runIf(hasGpp).each(["LA.st", "own.st"])(
    "qualifies its declarations, sources in %s",
    (fileName) => {
      const own = (rest: string): StlibArchive =>
        library([{ fileName, source: BASE + rest }], TWINCAT);
      for (const [vars, body, expected] of [
        ["t : LA.T;", "t.a := 4; Zed := LA.F(t);", "7"],
        [
          "b : LA.Bd; i : LA.It; x : ARRAY[0..LA.K] OF LA.E; n : LA.En;",
          "i := b; x[LA.K] := LA.E#e2; LA.g := LA.g + 1; Zed := i.M() + TO_INT(x[2]) + LA.g + TO_INT(n.x);",
          "12",
        ],
        ["g : INT := 50;", "Zed := LA.g + g;", "53"],
        ["LA : T;", "LA.a := 9; Zed := LA.a;", "9"],
      ] as const) {
        const result = build(PROGRAM, [own(zed(vars, body))], TWINCAT);
        expect(run(result, 1)).toBe(expected);
      }
    },
    120000,
  );

  it.runIf(hasGpp)(
    "reaches its own beside a dependency's of the name",
    () => {
      const first = library(
        "TYPE T : STRUCT q : INT := 100; END_STRUCT; END_TYPE\nFUNCTION F : INT F := 10; END_FUNCTION\n",
        TWINCAT,
      );
      const second = library(
        `TYPE T : STRUCT a : INT := 1; END_STRUCT; END_TYPE
FUNCTION F : INT F := 2; END_FUNCTION
${zed("x : LB.T; y : LA.T;", "Zed := x.a + LB.F() + LA.F() + y.q;")}`,
        TWINCAT,
        "LB",
        [first],
      );
      expect(run(build(PROGRAM, [first, second], TWINCAT), 1)).toBe("113");
    },
    60000,
  );

  it("reports what the library does not declare", () => {
    const of = (source: string, dialect: Dialect = TWINCAT): string[] =>
      messages(buildLibrary(source, dialect).errors);
    expect(of(BASE + zed("", "Zed := LA.nope;"))).toEqual([
      "Library LA (namespace 'LA') declares no 'NOPE'",
    ]);
    expect(of(BASE + zed("x : LA.Nope;", "Zed := 1;"))).toEqual([
      "Library LA (namespace 'LA') declares no 'NOPE'",
    ]);
  });

  it("needs the feature library_namespaces", () => {
    const errors = messages(
      buildLibrary([
        {
          fileName: "own.st",
          source: `FUNCTION F : INT F := 1; END_FUNCTION\n${zed("", "Zed := LA.F();")}`,
        },
      ]).errors,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(
      /^Qualifying 'F' by the namespace of library LA needs the feature library_namespaces/,
    );
  });
});
