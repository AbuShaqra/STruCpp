// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: constants that come from outside the sources (`-D`, a library's
 * constants), a library's globals and types beside the program's own, and
 * pointers given to standard functions that take a value. Built and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;

const IEC3: Options = { dialect: "iec-3" };
const TWINCAT: Options = {
  dialectFiles: [path.resolve("dialects/twincat3.json")],
  dialectIO: { readFile: (p) => fs.readFileSync(p, "utf8") },
};

const messages = (
  source: string,
  options: Options = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};
const CLEAN = { errors: [], warnings: [] };

const library = (source: string, options: Options = {}): StlibArchive => {
  const r = compileStlib([{ source, fileName: "outer.st" }], {
    name: "outer",
    version: "1.0.0",
    namespace: "outer",
    ...options,
  });
  expect(r.errors).toEqual([]);
  return JSON.parse(JSON.stringify(r.archive)) as StlibArchive;
};

let tempDir = "";
let pchPath = "";
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-outside-"));
  pchPath = createPCH(tempDir);
}, 120_000);

afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The variables `names` of PROGRAM Main after one scan. */
const run = (
  source: string,
  names: string[],
  options: Options = {},
): string => {
  const r = compile(source, options);
  expect(r.errors).toEqual([]);
  const shown = names.map((n) => `<< " " << +p.${n}.get()`).join(" ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `outside${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout ${shown};
}`,
  });
};

describe("an enumeration whose values name constants", () => {
  const ENUMS = `VAR_GLOBAL CONSTANT W : INT := 5; NG : INT := -3; BG : DINT := 100000; END_VAR
TYPE E : (A := W, B := 0); F : (C := NG, D); G : (H := BG, I); END_TYPE
PROGRAM Main VAR e1 : E := E#A; f1 : F := F#D; g1 : G := G#I; i, j : INT; k : DINT; END_VAR
`;

  it.skipIf(!hasGpp)("is stored as INT when the values fit", () => {
    const source = `${ENUMS}i := e1; j := f1; k := g1; END_PROGRAM`;
    expect(messages(source)).toEqual(CLEAN);
    expect(messages(source, TWINCAT)).toEqual(CLEAN);
    expect(run(source, ["I", "J", "K"])).toBe("5 -2 100001");
  });

  it("is a DINT when one does not", () => {
    expect(
      messages(`${ENUMS}i := g1; END_PROGRAM`, TWINCAT).errors,
    ).toHaveLength(1);
  });
});

describe("a pointer given to a standard function that takes a value", () => {
  const main = (type: string, statement: string, kind = "POINTER TO"): string =>
    `PROGRAM Main VAR x : ${type}; q : ${kind} ${type}; lt : LTIME; ld : LDATE; r : REAL; i : DINT; t : TIME; END_VAR
q := ${kind === "REF_TO" ? "REF" : "ADR"}(x); ${statement} END_PROGRAM`;

  it.each([
    ["TIME", "lt := TIME_TO_LTIME(q);", "'IN' of 'TIME_TO_LTIME' expects TIME"],
    ["INT", "lt := TIME_TO_LTIME(q);", "'IN' of 'TIME_TO_LTIME' expects TIME"],
    ["TIME", "i := TIME_TO_DINT(q);", "'IN' of 'TIME_TO_DINT' expects TIME"],
    ["DATE", "ld := DATE_TO_LDATE(q);", "'IN' of 'DATE_TO_LDATE' expects DATE"],
    ["REAL", "r := SQRT(q);", "'IN' of 'SQRT' expects ANY_REAL"],
    ["REAL", "i := TRUNC(q);", "'IN' of 'TRUNC' expects ANY_REAL"],
    ["STRING(9)", "i := LEN(q);", "'IN' of 'LEN' expects ANY_STRING"],
    ["TIME", "t := ADD_TIME(q, t);", "'IN1' of 'ADD_TIME' expects TIME"],
    ["TIME", "t := MUL_TIME(q, 2);", "'IN1' of 'MUL_TIME' expects TIME"],
  ])("%s: %s is refused once", (type, statement, message) => {
    for (const options of [{}, TWINCAT, { strict: true }]) {
      const { errors } = messages(main(type, statement), options);
      expect(errors).toEqual([`Argument ${message}, got POINTER TO ${type}`]);
    }
  });

  it("a REF_TO is refused too, under iec-3 as well", () => {
    const source = main("TIME", "lt := TIME_TO_LTIME(q);", "REF_TO");
    for (const options of [{}, IEC3]) {
      expect(messages(source, options).errors).toEqual([
        "Argument 'IN' of 'TIME_TO_LTIME' expects TIME, got REF_TO TIME",
      ]);
    }
  });

  it("what it points to, and a REFERENCE TO, are values", () => {
    expect(messages(main("TIME", "lt := TIME_TO_LTIME(q^);"))).toEqual(CLEAN);
    expect(
      messages(`PROGRAM Main VAR x : TIME; q : REFERENCE TO TIME; lt : LTIME; END_VAR
q REF= x; lt := TIME_TO_LTIME(q); END_PROGRAM`),
    ).toEqual(CLEAN);
  });
});

describe("a FOR over a subrange or alias", () => {
  const loop = (control: string, bound: string): string =>
    `TYPE S1 : INT(1..5); S2 : S1; AI : INT; END_TYPE
PROGRAM Main VAR s : ${control}; a : ${bound} := 1; z : ${bound} := 3; n : INT; END_VAR
FOR s := a TO z DO n := n + s; END_FOR; END_PROGRAM`;

  it.each([
    ["S1", "INT"],
    ["S2", "INT"],
    ["AI", "INT"],
    ["INT", "S1"],
    ["S1", "S2"],
    ["S1", "SINT"],
  ])("%s takes %s bounds without a warning", (control, bound) => {
    for (const options of [{}, IEC3, TWINCAT]) {
      expect(messages(loop(control, bound), options)).toEqual(CLEAN);
    }
  });

  it("a wider type still warns", () => {
    expect(messages(loop("S1", "DINT")).warnings).toEqual([
      "FOR start value type DINT is not compatible with control variable type S1",
      "FOR end value type DINT is not compatible with control variable type S1",
    ]);
  });

  it.skipIf(!hasGpp)("counts", () => {
    expect(run(loop("S1", "INT"), ["N"])).toBe("6");
  });
});

describe("VAR_EXTERNAL of a library's global", () => {
  const DECLARED = `g : STRING; k : ARRAY[0..1] OF STRING; ws : WSTRING; s9 : STRING(9);
  h : ARRAY[0..1] OF ARRAY[0..2] OF DINT; w : ARRAY[0..1] OF ARRAY[0..2] OF STRING;
  p : ARRAY[0..1] OF ARRAY[0..2] OF POINTER TO INT;`;
  const LIB = `VAR_GLOBAL ${DECLARED} END_VAR`;
  const main = (declared: string, body = ""): string =>
    `PROGRAM Main VAR_EXTERNAL ${declared} END_VAR VAR r1, r2, r3 : DINT; END_VAR ${body} END_PROGRAM`;

  it("matches the same declaration, whatever the default STRING length of either", () => {
    for (const own of [{}, TWINCAT]) {
      for (const other of [{}, TWINCAT]) {
        const libraries = [library(LIB, own)];
        expect(messages(main(DECLARED), { ...other, libraries })).toEqual(
          CLEAN,
        );
      }
    }
  });

  it.skipIf(!hasGpp)("is that global", () => {
    for (const options of [{}, TWINCAT]) {
      expect(
        run(
          main(
            DECLARED,
            "g := 'abc'; k[1] := 'de'; h[1][2] := 7; w[1][0] := 'fghi'; r1 := LEN(g) * 10 + LEN(k[1]); r2 := h[1][2]; r3 := LEN(w[1][0]);",
          ),
          ["R1", "R2", "R3"],
          { ...options, libraries: [library(LIB, options)] },
        ),
      ).toBe("32 7 4");
    }
  });

  it.each([
    ["h : ARRAY[0..1] OF ARRAY[0..3] OF DINT;", "ARRAY[0..2] OF DINT"],
    ["h : ARRAY[0..1] OF ARRAY[0..2] OF INT;", "ARRAY[0..2] OF DINT"],
    ["g : STRING(9);", "STRING"],
    ["s9 : STRING;", "STRING(9)"],
    ["p : ARRAY[0..1] OF ARRAY[0..2] OF INT;", "POINTER TO INT"],
  ])("%s is another type", (declared, expected) => {
    for (const options of [{}, TWINCAT]) {
      const { errors } = messages(main(declared), {
        ...options,
        libraries: [library(LIB, options)],
      });
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/^Type mismatch for VAR_EXTERNAL/);
      expect(errors[0]).toContain(expected);
    }
  });

  it("a written length is compared with the library's default", () => {
    const libraries = [library(LIB, TWINCAT)];
    expect(messages(main("g : STRING(80);"), { libraries })).toEqual(CLEAN);
    expect(
      messages(main("g : STRING(254);"), { libraries }).errors,
    ).toHaveLength(1);
  });
});
