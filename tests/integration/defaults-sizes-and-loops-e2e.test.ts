// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: pointer sums on a VAR_EXTERNAL, defaults of LTIME types, STRUCT fields
 * and library types, pointers in narrow in/outs, the size of a program's data,
 * and FOR loops to an unsigned difference.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import {
  compileAndRunStandalone,
  compileWithGpp,
  createPCH,
  hasGpp,
} from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const DEFAULT: Options = {};
const TC: Options = TWINCAT_PROFILE;
const IEC3: Options = { dialect: "iec-3" };
const EVERY: Array<[string, Options]> = [
  ["default", DEFAULT],
  ["iec-3", IEC3],
  ["TwinCAT", TC],
];
const VENDOR: Array<[string, Options]> = [
  ["default", DEFAULT],
  ["TwinCAT", TC],
];

const errorsOf = (st: string, options: Options = DEFAULT): string[] =>
  compile(st, options).errors.map((e) => e.message);
const warningsOf = (st: string, options: Options = DEFAULT): string[] =>
  compile(st, options).warnings.map((e) => e.message);

const library = (source: string): StlibArchive => {
  const built = compileStlib([{ source, fileName: "lib.st" }], {
    name: "leftlib",
    version: "1.0.0",
    namespace: "leftlib",
    stNamespace: "LeftLib",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
};

let dir = "";
let pch = "";
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-defaults-sizes-"));
  pch = createPCH(dir);
}, 60_000);
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});

/** The values PROGRAM Main leaves in its ARRAY `r`. */
const run = (st: string, options: Options = DEFAULT): string => {
  const result = compile(st, { headerFileName: "generated.hpp", ...options });
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath: pch,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `t${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  for (auto& v : p.R) std::cout << +v.get() << " ";
}
`,
  });
};

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("a sum of a VAR_EXTERNAL POINTER TO and a size", () => {
  it.skipIf(!hasGpp).each(VENDOR)("builds in a CONFIGURATION (%s)", (_s, o) => {
    const result = compile(
      `CONFIGURATION C VAR_GLOBAL p : POINTER TO INT; END_VAR
RESOURCE R1 ON PLC TASK t(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH t : Main; END_RESOURCE END_CONFIGURATION
PROGRAM Main VAR_EXTERNAL p : POINTER TO INT; END_VAR VAR a : ARRAY[0..1] OF INT; END_VAR
p := ADR(a); p := p + SIZEOF(INT); p := p - SIZEOF(INT); END_PROGRAM`,
      { headerFileName: "generated.hpp", ...o },
    );
    expect(result.errors).toEqual([]);
    const built = compileWithGpp({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `t${count++}`,
    });
    expect(built.error).toBeUndefined();
  });
});

describe("the default of an LTIME type in the rest of an ARRAY", () => {
  const TYPES = `TYPE D5 : LTIME := T#5ms; D6 : D5; S : STRUCT a : D5; b : ARRAY[0..1] OF D5 := [T#1ms]; END_STRUCT; END_TYPE\n`;
  const SOURCE = main(
    "s1 : S; b : ARRAY[0..1] OF D6 := [T#1ms]; r : ARRAY[0..3] OF LINT;",
    "r[0] := LTIME_TO_LINT(s1.a); r[1] := LTIME_TO_LINT(s1.b[1]); r[2] := LTIME_TO_LINT(b[0]); r[3] := LTIME_TO_LINT(b[1]);",
  );
  it.skipIf(!hasGpp).each(EVERY)("is counted once in ns (%s)", (_s, o) => {
    expect(run(TYPES + SOURCE, o)).toBe("5000000 5000000 1000000 5000000");
  });
  it.skipIf(!hasGpp)("also from a library", () => {
    expect(run(SOURCE, { libraries: [library(TYPES)] })).toBe(
      "5000000 5000000 1000000 5000000",
    );
  });
});

describe("a POINTER TO in the in/out of a number", () => {
  const text = (type: string): string =>
    `VAR_IN_OUT 'i' of type ${type} cannot be bound to a variable of type POINTER TO INT: ${type} cannot hold a 64-bit address`;

  it.each(VENDOR)("is refused where the type is too narrow (%s)", (_s, o) => {
    for (const type of ["INT", "BYTE", "BOOL", "DINT", "UDINT", "DWORD"]) {
      expect(
        errorsOf(
          `FUNCTION F : INT VAR_IN_OUT i : ${type}; END_VAR F := 1; END_FUNCTION
FUNCTION_BLOCK FB VAR_IN_OUT i : ${type}; END_VAR
METHOD PUBLIC M VAR_IN_OUT i : ${type}; END_VAR END_METHOD
END_FUNCTION_BLOCK\n` +
            main(
              "p : POINTER TO INT; a : ARRAY[0..1] OF POINTER TO INT; f1 : FB; n : INT;",
              "n := F(p); n := F(a[1]); f1(i := p); f1.M(p);",
            ),
          o,
        ),
      ).toEqual([text(type), text(type), text(type), text(type)]);
    }
  });

  it("is refused for a library's in/out", () => {
    const libraries = [
      library(
        "FUNCTION F : INT VAR_IN_OUT i : INT; END_VAR F := 1; END_FUNCTION",
      ),
    ];
    expect(
      errorsOf(main("p : POINTER TO INT; n : INT;", "n := F(p);"), {
        libraries,
      }),
    ).toEqual([text("INT")]);
  });

  it.skipIf(!hasGpp).each(VENDOR)(
    "keeps an address in 64 bits (%s)",
    (_s, o) => {
      for (const type of ["LWORD", "LINT", "ULINT"]) {
        expect(
          run(
            `FUNCTION F : INT VAR_IN_OUT i : ${type}; END_VAR i := i + 2; F := 1; END_FUNCTION\n` +
              main(
                "p : POINTER TO INT; a : ARRAY[0..1] OF INT := [3, 4]; r : ARRAY[0..1] OF INT;",
                "p := ADR(a); r[0] := F(p); r[1] := p^;",
              ),
            o,
          ),
        ).toBe("1 4");
      }
    },
  );
});

describe("the path of a declaration that holds itself", () => {
  it("has the names as they are declared", () => {
    const messages = errorsOf(
      `TYPE Sab : STRUCT zed : ARRAY[0..1] OF Tab; END_STRUCT; Tab : STRUCT yed : Sab; END_STRUCT; END_TYPE
FUNCTION_BLOCK Fob VAR zed : Gob; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Gob EXTENDS Hob END_FUNCTION_BLOCK
FUNCTION_BLOCK Hob VAR xEd : ARRAY[0..1] OF Fob; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR zUp : Holder; END_VAR END_PROGRAM
FUNCTION_BLOCK Holder VAR mIn : Main; END_VAR END_FUNCTION_BLOCK`,
    ).join("\n");
    expect(messages).toContain("(Sab.zed -> Tab.yed -> Sab)");
    expect(messages).toContain("(Fob.zed -> Gob EXTENDS Hob.xEd -> Fob)");
    expect(messages).toMatch(
      /\((?:Main\.zUp -> Holder\.mIn -> Main|Holder\.mIn -> Main\.zUp -> Holder)\)/,
    );
  });

  it("also where a type refers to nothing but itself", () => {
    expect(
      errorsOf(
        `TYPE Ali : REF_TO Bli; Bli : REF_TO Ali; END_TYPE\n` +
          main("x : INT;", ""),
      ).join("\n"),
    ).toContain("(Ali -> Bli -> Ali)");
  });
});

describe("a FOR loop up to an unsigned difference", () => {
  const TEXT =
    "The end value of the FOR loop is an unsigned difference: below 0 it wraps to a large number, and the loop does not end there; test for that before the loop or count with a signed type";
  /** Counts to 70000, then faults: `n` starts at 0, as every unsigned operand. */
  const source = (header: string): string =>
    main(
      "u, u1 : UINT; ud, ud1 : UDINT; ul : ULINT; w : DWORD; i : INT; d : DINT; l : LINT; ku : UINT; kd : UDINT; kl : ULINT; n : DINT; r : ARRAY[0..0] OF DINT;",
      `u1 := 1; ud1 := 1; FOR ${header} DO n := n + 1; IF n > 70000 THEN r[0] := 1; n := n / 0; END_IF; END_FOR;`,
    );
  /** Whether the loop ends when the program runs. */
  const ends = (header: string, options: Options): boolean => {
    const result = compile(source(header), {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `t${count++}`,
      mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception&) { std::cout << "endless"; return 0; }
  std::cout << "ends";
}
`,
    });
    return out === "ends";
  };
  const told = (header: string, options: Options): string[] =>
    warningsOf(source(header), options).filter((m) => m === TEXT);
  const SETS: Array<[string, Options]> = [
    ["default", DEFAULT],
    ["iec-3", IEC3],
  ];
  const ENDLESS = [
    "kd := 0 TO ud - 1",
    "ku := 0 TO ud - ud1",
    "d := 0 TO ud - 1",
    "l := 0 TO (ud - 2) + 1",
    "kl := 0 TO ul - 1",
    "l := 0 TO (ul - 1) / 2",
    "kd := 0 TO u - u1",
  ];
  const ENDING = [
    "ku := 0 TO u - 1",
    "i := 0 TO u - 1",
    "l := 0 TO ul - 1",
    "l := 0 TO i - ud - 1",
    "d := 0 TO MAX(ud, 1) - 1",
    "kd := 1 TO ud",
  ];

  it.each(SETS)("is told where it may not end (%s)", (_s, o) => {
    for (const header of ENDLESS) {
      expect([header, told(header, o)]).toEqual([header, [TEXT]]);
    }
    expect(told("kd := 0 TO w - 1", DEFAULT)).toEqual([TEXT]);
    for (const header of [
      ...ENDING,
      "kd := 0 TO UDINT#5 - 1",
      "kd := 5 TO ud - 1 BY -1",
    ]) {
      expect([header, told(header, o)]).toEqual([header, []]);
    }
  });

  it.skipIf(!hasGpp)(
    "does not end there when it runs",
    () => {
      for (const header of ENDLESS) {
        expect([header, ends(header, DEFAULT)]).toEqual([header, false]);
      }
      for (const header of ENDING) {
        expect([header, ends(header, DEFAULT)]).toEqual([header, true]);
      }
    },
    90_000,
  );
});
