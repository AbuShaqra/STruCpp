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
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Dialect = Pick<CompileOptions, "features" | "dialect">;

const TWINCAT: Dialect = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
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
    const noInstance = "Cannot assign Fc to It: Fc does not implement It";
    for (const call of ["Fp(", "Fp(i := ", "Fal(", "Fio(", "b.Q("]) {
      expect(of(`r := ${call}c);`)).toEqual([noInstance]);
      expect(of(`r := ${call}n);`)).toEqual(["Cannot assign INT to It"]);
      expect(of(`r := ${call}s);`)).toEqual(["Cannot assign Sx to It"]);
      expect(of(`r := ${call}e);`)).toEqual(["Cannot assign En to It"]);
      expect(of(`r := ${call}u);`)).toEqual([
        "Cannot assign Iu to It: IU does not extend IT",
      ]);
      expect(of(`r := ${call}ok);`)).toEqual([]);
    }
    expect(of("b(i := c);")).toEqual([noInstance]);
    expect(of("r := Fp(3);")).toEqual(["Cannot assign INT to It"]);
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

  it("reports a global that hides the TYPE once", () => {
    expect(
      messages(
        build(`VAR_GLOBAL E : E; END_VAR\n${main("", "")}`, [library(TYPES)])
          .errors,
      ),
    ).toEqual(["Undefined type 'E' in VAR_GLOBAL"]);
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
