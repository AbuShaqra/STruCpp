// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Declarations of enumerations and subranges: the base type and the values,
 * conversions and EQ/NE, VAR_EXTERNAL of an inline type, located variables.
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
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const profile = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as { features: string[] };
const TWINCAT = { features: profile.features.map((f) => `+${f}`) };
const SETS: Array<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["TwinCAT", TWINCAT],
];

const errorsOf = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] => compile(source, options).errors.map((e) => e.message);

/** The errors of `source`, the same in every set. */
const errorsInEverySet = (source: string): string[] => {
  const [first, ...rest] = SETS.map(([, options]) => errorsOf(source, options));
  for (const other of rest) expect(other).toEqual(first);
  return first!;
};

const library = (
  source: string,
  options: Partial<CompileOptions> = {},
): StlibArchive => {
  const result = compileStlib([{ fileName: "LA.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
    stNamespace: "LA",
    dependencies: [],
    ...options,
  });
  expect(result.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(result.archive)));
};

const using = (types: string, type = "E"): string =>
  `${types}\nPROGRAM Main\nVAR e : ${type}; END_VAR\nEND_PROGRAM\n`;

let dir = "";
let pchPath = "";
let runs = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enumdecl-"));
  pchPath = createPCH(dir);
}, 120_000);
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});

/** Run `source` and print the C++ expressions `print` after one cycle of Main. */
function run(
  source: string,
  print: readonly string[],
  options: Partial<CompileOptions> = {},
): string {
  const result = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
  });
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `enumdecl_${runs++}`,
    mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  static Program_MAIN prog;
  prog.run();
  std::cout << ${print.join(' << " " << ')};
}
`,
  }).trim();
}

describe("the values of an enumeration", () => {
  it.each([
    [
      "USINT (A := 255, B)",
      "The value 256 of 'B' in enumeration 'E' is outside USINT",
    ],
    [
      "SINT (A := 200)",
      "The value 200 of 'A' in enumeration 'E' is outside SINT",
    ],
    [
      "UINT (A := -1)",
      "The value -1 of 'A' in enumeration 'E' is outside UINT",
    ],
    [
      "INT (A := DINT#70000)",
      "The value 70000 of 'A' in enumeration 'E' is outside INT",
    ],
    [
      "INT (A := K)",
      "The value 70000 of 'A' in enumeration 'E' is outside INT",
    ],
    [
      "(A := 3000000000)",
      "The value 3000000000 of 'A' in enumeration 'E' is outside DINT",
    ],
    [
      "ULINT (A := 18446744073709551615, B)",
      "The value 18446744073709551616 of 'B' in enumeration 'E' is outside ULINT",
    ],
  ])("refuses %s, past the base type", (definition, message) => {
    expect(
      errorsInEverySet(
        `VAR_GLOBAL CONSTANT K : DINT := 70000; END_VAR\n${using(`TYPE E : ${definition}; END_TYPE`)}`,
      ),
    ).toEqual([message]);
  });

  it.each([
    ["(A, B := 1.5)", "'B'", "REAL"],
    ["(A, B := 1.0 + 1)", "'B'", "REAL"],
    ["(A := TRUE, B)", "'A'", "BOOL"],
    ["(A := 1 > 0, B)", "'A'", "BOOL"],
    ["(A := T#5ms)", "'A'", "TIME"],
    ["(A := 'a')", "'A'", "STRING"],
    ["(A := D#2020-01-01)", "'A'", "DATE"],
    ["(A := KR)", "'A'", "REAL"],
    ["(A := KB)", "'A'", "BOOL"],
  ])("refuses INT %s, no integer", (values, member, type) => {
    expect(
      errorsInEverySet(
        `VAR_GLOBAL CONSTANT KR : REAL := 2.0; KB : BOOL := TRUE; END_VAR\n${using(`TYPE E : INT ${values}; END_TYPE`)}`,
      ),
    ).toEqual([
      `The value of ${member} in enumeration 'E' must be an integer, not ${type}`,
    ]);
  });

  it.each(["1 / 0", "5 / Z", "Q", "DIV(1, 0)"])(
    "refuses a value of %s",
    (value) => {
      const errors = errorsInEverySet(
        `VAR_GLOBAL CONSTANT Z : INT := 0; Q : INT := 4 / Z; END_VAR\n${using(`TYPE E : INT (A := ${value}, B); END_TYPE`)}`,
      );
      expect(errors).toEqual([
        "The value of 'A' in enumeration 'E' divides by 0: it has no value",
      ]);
    },
  );

  it("does not call a division in a value one that faults when it runs", () => {
    const { warnings } = compile(using("TYPE E : INT (A := 1 / 0); END_TYPE"));
    expect(warnings).toEqual([]);
  });

  it.each([
    [
      using("TYPE E : (A, B, a); END_TYPE"),
      "'A' is named twice in enumeration 'E'",
    ],
    [using("", "(A, A)"), "'A' is named twice in an inline enumeration"],
    [
      using("TYPE S : STRUCT m : (A, B, A); END_STRUCT END_TYPE", "S"),
      "'A' is named twice in an inline enumeration",
    ],
  ])("refuses a name written twice", (source, message) => {
    expect(errorsInEverySet(source)).toEqual([message]);
  });

  it("refuses them in an array's element, a METHOD and a library", () => {
    expect(
      errorsOf(using("", "ARRAY[0..1] OF (A, B := 1.5, A)"), TWINCAT),
    ).toEqual([
      "'A' is named twice in an inline enumeration",
      "The value of 'B' in an inline enumeration must be an integer, not REAL",
    ]);
    expect(
      errorsOf(`FUNCTION F : INT
VAR_INPUT m : (A, B, A); END_VAR
END_FUNCTION
FUNCTION_BLOCK FB
METHOD PUBLIC M
VAR e : (C := 1.5); END_VAR
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM
`).sort(),
    ).toEqual([
      "'A' is named twice in an inline enumeration",
      "The value of 'C' in an inline enumeration must be an integer, not REAL",
    ]);
    const lib = compileStlib(
      [
        {
          fileName: "LA.st",
          source: "TYPE E : USINT (A, B := 256, A); END_TYPE",
        },
      ],
      {
        name: "LA",
        version: "1.0.0",
        namespace: "la",
        stNamespace: "LA",
        dependencies: [],
      },
    );
    expect(lib.errors.map((e) => e.message)).toEqual([
      "'A' is named twice in enumeration 'E'",
      "The value 256 of 'B' in enumeration 'E' is outside USINT",
    ]);
  });

  it.each(["REAL", "BOOL", "CHAR", "TIME", "STRING", "X", "S", "FB"])(
    "refuses the base type %s",
    (base) => {
      expect(
        errorsInEverySet(
          `FUNCTION_BLOCK FB END_FUNCTION_BLOCK\n${using(`TYPE X : (C, D); S : STRUCT a : INT; END_STRUCT END_TYPE\nTYPE E : ${base} (A, B); END_TYPE`)}`,
        ),
      ).toEqual([
        `An enumeration needs an integer type for its values, not ${base}`,
      ]);
    },
  );

  it.skipIf(!hasGpp)(
    "keeps the limits, bit strings, aliases and constants",
    () => {
      expect(
        run(
          `VAR_GLOBAL CONSTANT K : DINT := 7; END_VAR
TYPE AI : INT; END_TYPE
TYPE E1 : ULINT (U1 := 18446744073709551614, U2); END_TYPE
TYPE E2 : LINT (L1 := -9223372036854775808, L2); END_TYPE
TYPE E3 : INT (I1 := INT#16#FFFF, I2, I3 := K, I4, I5 := 2**3); END_TYPE
TYPE E4 : BYTE (B1 := 255); END_TYPE
TYPE E5 : AI (N1 := 32767); END_TYPE
TYPE E6 : (D1 := 32767, D2); END_TYPE
PROGRAM Main
VAR a : E1 := U2; b : E2 := L2; r : ARRAY[0..5] OF DINT; END_VAR
r[0] := TO_DINT(E3#I2); r[1] := TO_DINT(E3#I4); r[2] := TO_DINT(E3#I5);
r[3] := TO_DINT(E4#B1); r[4] := TO_DINT(E5#N1); r[5] := TO_DINT(E6#D2);
END_PROGRAM
`,
          [
            "static_cast<ULINT_t>(static_cast<E1>(prog.A.get()))",
            "static_cast<LINT_t>(static_cast<E2>(prog.B.get()))",
            ...[0, 1, 2, 3, 4, 5].map((i) => `prog.R[${i}].get()`),
          ],
        ),
      ).toBe("18446744073709551615 -9223372036854775807 0 8 8 255 32767 32768");
    },
    120_000,
  );
});

describe("a subrange of a subrange", () => {
  it("holds its bounds in its base's", () => {
    expect(
      errorsInEverySet(using("TYPE S : INT(1..5); T : S(2..9); END_TYPE", "T")),
    ).toEqual(["The bound 9 of a subrange is outside S (1..5)"]);
    expect(
      errorsInEverySet(
        using("TYPE S : INT(1..5); A : S; T : A(2..4); END_TYPE", "T"),
      ),
    ).toEqual([]);
    for (const [, options] of SETS) {
      const libraries = [library("TYPE S : INT(1..5); END_TYPE", options)];
      expect(
        errorsOf(using("TYPE T : S(0..5); END_TYPE", "T"), {
          ...options,
          libraries,
        }),
      ).toEqual(["The bound 0 of a subrange is outside S (1..5)"]);
    }
  });
});
