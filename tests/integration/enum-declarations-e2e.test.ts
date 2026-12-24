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
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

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
    ["(A := NOT TRUE, B)", "'A'", "BOOL"],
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

  it.each(["REAL", "BOOL", "TIME", "STRING", "X", "S", "FB"])(
    "refuses the base type %s",
    (base) => {
      expect(
        errorsInEverySet(
          `FUNCTION_BLOCK FB END_FUNCTION_BLOCK\n${using(`TYPE X : (C, D); S : STRUCT a : INT; END_STRUCT END_TYPE\nTYPE E : ${base} (A, B); END_TYPE`)}`,
        ),
      ).toEqual([
        `An enumeration needs an integer, bit string or character type for its values, not ${base}`,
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

describe("an enumeration in conversions and in EQ and NE", () => {
  const TYPES = `TYPE E : (A, B, C := 7); F : LINT (L := 9000000000); G : BYTE (H := 200);
X : (P, Q); S : STRUCT m : E; END_STRUCT END_TYPE
`;

  it.skipIf(!hasGpp).each(SETS)(
    "converts the number to a STRING, a TIME and a date (%s)",
    (_name, options) => {
      const libraries = [
        library(
          `TYPE LE : (LA0, LA1); END_TYPE
FUNCTION LF : STRING VAR_INPUT e : LE; END_VAR LF := TO_STRING(e); END_FUNCTION`,
          options,
        ),
      ];
      expect(
        run(
          `${TYPES}PROGRAM Main
VAR e : E := C; f : F; g : G; r : ARRAY[0..7] OF STRING; t : TIME; lt : LTIME; d : DT;
w : ARRAY[0..1] OF E := [B, C]; le : LE := LA1; END_VAR
r[0] := TO_STRING(e); r[1] := INT_TO_STRING(e); r[2] := TO_STRING(f);
r[3] := TO_STRING(g); r[4] := CONCAT('x', TO_STRING(w[0])); r[5] := TO_STRING(E#C);
r[6] := TO_STRING(le); r[7] := LF(le);
t := TO_TIME(e); lt := TO_LTIME(f); d := TO_DT(e);
END_PROGRAM
`,
          [
            ...[0, 1, 2, 3, 4, 5, 6, 7].map(
              (i) => `prog.R[${i}].get().c_str()`,
            ),
            "prog.T.get().raw",
            "prog.LT.get()",
            "prog.D.get().raw",
          ],
          { ...options, libraries },
        ),
      ).toBe("7 7 9000000000 200 x1 7 1 1 7 9000000000 7");
    },
    120_000,
  );

  it.skipIf(!hasGpp).each(SETS)(
    "compares values of one enumeration (%s)",
    (_name, options) => {
      expect(
        run(
          `${TYPES}FUNCTION FE : E VAR_INPUT i : E; END_VAR FE := i; END_FUNCTION
FUNCTION FI : BOOL VAR_IN_OUT io : E; END_VAR FI := EQ(io, B); END_FUNCTION
PROGRAM Main
VAR e : E := B; s : S; g : (I1, I2); w : ARRAY[0..1] OF E := [B, C]; r : ARRAY[0..7] OF BOOL; END_VAR
r[0] := EQ(e, w[0]); r[1] := NE(e, C); r[2] := EQ(s.m, A); r[3] := NE(FE(C), w[1]);
r[4] := EQ(B, e, w[0]); r[5] := EQ(IN1 := e, IN2 := E#A); r[6] := FI(e); r[7] := NE(g, I1);
END_PROGRAM
`,
          [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `prog.R[${i}].get()`),
          options,
        ),
      ).toBe("1 1 1 0 1 0 1 0");
    },
    120_000,
  );

  it.skipIf(!hasGpp)(
    "takes a reference, a pointer's target and a sum",
    () => {
      expect(
        run(
          `${TYPES}PROGRAM Main
VAR e : E := B; p : POINTER TO E; q : REFERENCE TO E; r1, r2, r3 : BOOL; r4 : STRING; END_VAR
p := ADR(e); q REF= e;
r1 := EQ(p^, B); r2 := NE(q, C); r3 := EQ(p^, q); r4 := TO_STRING(e + B);
END_PROGRAM
`,
          [
            "prog.R1.get()",
            "prog.R2.get()",
            "prog.R3.get()",
            "prog.R4.get().c_str()",
          ],
          TWINCAT,
        ),
      ).toBe("1 1 1 2");
    },
    120_000,
  );

  it.skipIf(!hasGpp)(
    "works in a test file",
    () => {
      const { stdout, exitCode } = runE2ETestPipeline({
        sourceST: `${TYPES}PROGRAM Main VAR e : E := C; END_VAR END_PROGRAM\n`,
        testST: `TEST 'enumeration'
VAR m : Main; e : E := E#B; s : STRING; g : (T1, T2) := T2; END_VAR
m();
s := TO_STRING(m.e);
ASSERT_EQ(s, '7');
ASSERT_TRUE(EQ(e, E#B));
ASSERT_TRUE(NE(m.e, e));
s := TO_STRING(e);
ASSERT_EQ(s, '1');
END_TEST
`,
        passSourceAst: true,
      });
      expect(stdout).toContain("1 passed");
      expect(exitCode).toBe(0);
    },
    120_000,
  );

  it.each(["EQ(e, x)", "EQ(e, 1)", "NE(1, e)", "GT(e, B)", "LE(e, e)"])(
    "refuses %s",
    (call) => {
      const errors = errorsInEverySet(
        `${TYPES}PROGRAM Main
VAR e : E; x : X; ok : BOOL; END_VAR
ok := ${call};
END_PROGRAM
`,
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("an enumeration is not ANY_ELEMENTARY");
    },
  );

  it("reports only the ambiguity of a value two enumerations have", () => {
    expect(
      errorsInEverySet(`TYPE E : (A, B); X : (B, Q); END_TYPE
PROGRAM Main VAR e : E; ok : BOOL; END_VAR ok := EQ(e, B); END_PROGRAM
`),
    ).toEqual(["Ambiguous enum member 'B' — qualify as 'E' or 'X'"]);
  });
});

describe("VAR_EXTERNAL of an enumeration or subrange written in place", () => {
  const configuration = (globals: string): string => `CONFIGURATION Cfg
VAR_GLOBAL ${globals} END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
`;

  it.skipIf(!hasGpp).each(SETS)(
    "is the type of a global written alike (%s)",
    (_name, options) => {
      expect(
        run(
          `VAR_GLOBAL CONSTANT K : INT := 4; END_VAR
TYPE S : INT(1..4); END_TYPE
VAR_GLOBAL s : INT(1..K) := 2; e, f : (X1, Y1) := Y1; g : (Z1 := K, Z2) := Z2; n : S := 4; u : INT(1..4); END_VAR
FUNCTION_BLOCK FB
VAR_EXTERNAL e : (X1, Y1); s : INT(1..4); END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : BOOL M := e = Y1; END_METHOD
s := 3; e := X1; o := TO_INT(e) * 10 + s;
END_FUNCTION_BLOCK
FUNCTION FU : INT
VAR_EXTERNAL e : (X1, Y1); END_VAR
e := Y1; FU := TO_INT(e);
END_FUNCTION
PROGRAM Main
VAR_EXTERNAL e, f : (X1, Y1); g : (Z1 := 4, Z2 := 5); s : INT(1..4); n : INT(1..4); u : S; END_VAR
VAR fb1 : FB; r : ARRAY[0..6] OF INT; END_VAR
fb1(); r[0] := fb1.o; r[1] := TO_INT(fb1.M()); r[2] := FU();
CASE e OF X1: r[3] := 1; Y1: r[3] := 2; END_CASE
r[4] := TO_INT(f); r[5] := TO_INT(g); r[6] := s * 100 + n * 10 + u;
END_PROGRAM
`,
          [0, 1, 2, 3, 4, 5, 6].map((i) => `prog.R[${i}].get()`),
          options,
        ),
      ).toBe("3 0 1 2 1 5 341");
    },
    120_000,
  );

  it.skipIf(!hasGpp).each(SETS)(
    "is the type of a CONFIGURATION's and a library's global (%s)",
    (_name, options) => {
      const result = compile(
        `${configuration("s : INT(1..4) := 2; t : (red, green);")}PROGRAM Main
VAR_EXTERNAL s : INT(1..4); t : (red, green); END_VAR
s := 4;
CASE t OF red: t := green; green: t := red; END_CASE
END_PROGRAM
`,
        { headerFileName: "generated.hpp", ...options },
      );
      expect(result.errors).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir: dir,
          pchPath,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: `enumdecl_${runs++}`,
          mainCode: `int main() { return 0; }`,
        }),
      ).toBe("");
      const libraries = [
        library(
          `TYPE S : INT(1..4); END_TYPE
VAR_GLOBAL s : INT(1..4) := 2; t : (red, green) := green; n : S := 3; END_VAR`,
          options,
        ),
      ];
      expect(
        run(
          `PROGRAM Main
VAR_EXTERNAL s : INT(1..4); t : (red, green); n : INT(1..4); END_VAR
VAR r : INT; END_VAR
r := s * 100 + TO_INT(t) * 10 + n;
END_PROGRAM
`,
          ["prog.R.get()"],
          { ...options, libraries },
        ),
      ).toBe("213");
    },
    120_000,
  );

  it.skipIf(!hasGpp)(
    "holds for the element of an ARRAY",
    () => {
      expect(
        run(
          `VAR_GLOBAL c : ARRAY[0..2] OF (X1, Y1); d : ARRAY[0..1] OF INT(2..4); END_VAR
PROGRAM Main
VAR_EXTERNAL c : ARRAY[0..2] OF (X1, Y1); d : ARRAY[0..1] OF INT(2..4); END_VAR
VAR r : INT; END_VAR
c[1] := Y1; r := TO_INT(c[1]) * 10 + d[1];
END_PROGRAM
`,
          ["prog.R.get()"],
          TWINCAT,
        ),
      ).toBe("12");
    },
    120_000,
  );

  it.each([
    ["INT(1..4)", "INT(1..5)", "INT(1..4)", "INT(1..5)"],
    ["INT(1..4)", "INT", "INT(1..4)", "INT"],
    ["INT(1..4)", "DINT(1..4)", "INT(1..4)", "DINT(1..4)"],
    ["(X1, Y1)", "(Y1, X1)", "(X1, Y1)", "(Y1, X1)"],
    ["(X1, Y1)", "(X1, Y1 := 5)", "(X1, Y1)", "(X1, Y1 := 5)"],
    ["(X1, Y1)", "INT", "(X1, Y1)", "INT"],
    ["E", "(P1, P2)", "E", "(P1, P2)"],
    ["A", "ARRAY[0..3] OF INT", "A", "ARRAY[0..3] OF INT"],
  ])(
    "refuses a global %s declared %s, as written",
    (global, ext, want, got) => {
      const types = "TYPE E : (P1, P2); A : ARRAY[0..3] OF INT; END_TYPE\n";
      const main = `PROGRAM Main VAR_EXTERNAL c : ${ext}; END_VAR END_PROGRAM\n`;
      const message = `Type mismatch for VAR_EXTERNAL 'c' in program 'Main': expected '${want}' but found '${got}'`;
      expect(
        errorsInEverySet(`${types}VAR_GLOBAL c : ${global}; END_VAR\n${main}`),
      ).toEqual([message]);
      expect(
        errorsInEverySet(`${types}${configuration(`c : ${global};`)}${main}`),
      ).toEqual([message]);
    },
  );
});

describe("a located variable of a declared type", () => {
  const TYPES = `TYPE E : INT (Aa, Bb, Cc); S : INT(0..9); A1 : INT; D : (Da, Db := 70000);
R : REAL; B : BOOL; Y : BYTE (Y0, Y1); AW : ARRAY[0..1] OF E; END_TYPE
`;

  it.skipIf(!hasGpp).each(SETS)(
    "is bound to its raw value (%s)",
    (_name, options) => {
      const libraries = [
        library("TYPE LE : INT (LA0, LA1); LS : INT(1..5); END_TYPE", options),
      ];
      expect(
        run(
          `${TYPES}PROGRAM Main
VAR e AT %QW1 : E; s AT %QW2 : S; a AT %QW3 : A1; i AT %QW4 : INT(1..4); p AT %QW5 : (P1, Q1);
l AT %QW6 : LE; ls AT %QW7 : LS; w AT %QW10 : ARRAY[0..1] OF E; n AT %QW12 : AW;
d AT %MD1 : D; f AT %MD2 : R; b AT %MX20.1 : B; y AT %MB30 : Y; res : INT; END_VAR
res := TO_INT(e) * 100 + s;
e := Cc; s := 3; a := 4; i := 2; p := Q1; l := LA1; w[1] := Bb; n[0] := Cc;
d := Db; b := TRUE; y := Y1;
END_PROGRAM
`,
          [
            "*static_cast<int16_t*>(locatedVars[0].pointer)",
            "*static_cast<int16_t*>(locatedVars[1].pointer)",
            "*static_cast<int16_t*>(locatedVars[2].pointer)",
            "*static_cast<int16_t*>(locatedVars[3].pointer)",
            "*static_cast<int16_t*>(locatedVars[4].pointer)",
            "*static_cast<int16_t*>(locatedVars[5].pointer)",
            "*static_cast<int16_t*>(locatedVars[6].pointer)",
            "*static_cast<int16_t*>(locatedVars[8].pointer)",
            "*static_cast<int16_t*>(locatedVars[9].pointer)",
            "*static_cast<int32_t*>(locatedVars[11].pointer)",
            "*static_cast<bool*>(locatedVars[13].pointer)",
            "(int)*static_cast<uint8_t*>(locatedVars[14].pointer)",
            "(*static_cast<int16_t*>(locatedVars[0].pointer) = 1, *static_cast<int16_t*>(locatedVars[1].pointer) = 7, prog.run(), prog.RES.get())",
          ],
          { ...options, libraries },
        ),
      ).toBe("2 3 4 2 1 1 1 1 2 70000 1 1 107");
    },
    120_000,
  );

  it.skipIf(!hasGpp)(
    "is one of a CONFIGURATION too, threaded or not",
    () => {
      const result = compile(
        `${TYPES}CONFIGURATION Cfg
VAR_GLOBAL ge AT %QW1 : E := Cc; gs AT %QW2 : S := 3; gw AT %QW3 : ARRAY[0..1] OF E := [Bb, Cc]; gi AT %QW5 : (P1, Q1) := Q1; END_VAR
RESOURCE Res ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
PROGRAM Main VAR_EXTERNAL ge : E; gs : S; END_VAR gs := 4; END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(result.errors).toEqual([]);
      for (const extraFlags of [[], ["-DSTRUCPP_THREADED", "-pthread"]]) {
        expect(
          compileAndRunStandalone({
            tempDir: dir,
            // The flag changes the runtime headers, so a precompiled one does not fit
            pchPath: extraFlags.length === 0 ? pchPath : "generated.hpp",
            headerCode: result.headerCode,
            cppCode: result.cppCode,
            testName: `enumdecl_${runs++}`,
            extraFlags,
            mainCode: `#include <iostream>
int main() {
  static strucpp::Configuration_CFG config;
  for (uint32_t i = 0; i < strucpp::locatedVarsCount; i++)
    std::cout << *static_cast<int16_t*>(strucpp::locatedVars[i].pointer) << " ";
}`,
          }),
        ).toBe("2 3 1 2 1");
      }
    },
    180_000,
  );

  it.each([
    [
      "e AT %QW1 : D",
      "Type 'D' (DINT) is not compatible with address size W of '%QW1'. Expected one of: WORD, INT, UINT",
    ],
    [
      "e AT %QB1 : S",
      "Type 'S' (INT) is not compatible with address size B of '%QB1'. Expected one of: BYTE, USINT, SINT",
    ],
    [
      "e AT %QB1 : INT(1..4)",
      "Type 'INT(1..4)' is not compatible with address size B of '%QB1'. Expected one of: BYTE, USINT, SINT",
    ],
    [
      "e AT %QW1 : ST",
      "Type 'ST' is not compatible with address size W of '%QW1'. Expected one of: WORD, INT, UINT",
    ],
    [
      "e AT %QW1 : ARRAY[0..1] OF REF_TO INT",
      "Located variable 'e' at %QW1 cannot be placed: a pointer or reference holds an address of this program, which has no place in the process image.",
    ],
    [
      "e AT %QW1 : REF_TO INT",
      "Located variable 'e' at %QW1 cannot be placed: a pointer or reference holds an address of this program, which has no place in the process image.",
    ],
  ])("refuses %s", (declaration, message) => {
    expect(
      errorsInEverySet(
        `TYPE D : DINT (Da); S : INT(0..9); ST : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main VAR ${declaration}; END_VAR END_PROGRAM
`,
      ),
    ).toEqual([message]);
  });
});

describe("smaller points of enumerations and subranges", () => {
  it.skipIf(!hasGpp)(
    "steps a FOR by an enumeration's number, down too",
    () => {
      const source = `TYPE E : (N := -2, Z := 0, P := 2); U : USINT (U1 := 3); END_TYPE
FUNCTION FS : E FS := N; END_FUNCTION
PROGRAM Main
VAR i : INT; w : UINT; e : E := N; r : ARRAY[0..5] OF INT; END_VAR
FOR i := 0 TO 6 BY P DO r[0] := r[0] + 1; END_FOR
FOR i := 6 TO 0 BY N DO r[1] := r[1] + 1; END_FOR
FOR i := 6 TO 0 BY e DO r[2] := r[2] + 1; END_FOR
FOR w := 6 TO 2 BY E#N DO r[3] := r[3] + 1; END_FOR
FOR w := 0 TO 9 BY U1 DO r[4] := r[4] + 1; END_FOR
FOR i := 6 TO 1 BY FS() DO r[5] := r[5] + 1; END_FOR
END_PROGRAM
`;
      const print = [0, 1, 2, 3, 4, 5].map((i) => `prog.R[${i}].get()`);
      expect(run(source, print)).toBe("4 4 4 3 4 3");
      expect(run(source, print, TWINCAT)).toBe("4 4 4 3 4 3");
      expect(errorsOf(source, { dialect: "iec-3" })).toContain(
        "The step (BY) of a FOR loop must be an integer, not 'E': convert it with TO_INT or the like",
      );
    },
    120_000,
  );

  it("names the TYPE an enumeration with a base type needs", () => {
    const message = (name: string, base: string): string =>
      `'${name}' is declared with an enumeration of ${base} values: one with a base type needs a TYPE of its own (TYPE E : ${base} (A, B); END_TYPE)`;
    expect(
      errorsInEverySet(`TYPE ST : STRUCT f : INT (P := 4, Q); END_STRUCT END_TYPE
PROGRAM Main VAR e : INT (A := 4, B) := B; g : DINT (C, D); s : ST; END_VAR END_PROGRAM
`).sort(),
    ).toEqual([message("e", "INT"), message("f", "INT"), message("g", "DINT")]);
    expect(() =>
      runE2ETestPipeline({
        sourceST: "PROGRAM Main END_PROGRAM\n",
        testST: "TEST 'a'\nVAR e : INT (A, B) := B; END_VAR\nEND_TEST\n",
        passSourceAst: true,
      }),
    ).toThrow(message("E", "INT"));
  });

  it("says what a UNION's member would start at", () => {
    const union = (members: string): string[] =>
      errorsOf(
        `TYPE S : INT(3..8); Z : INT(0..8); D : INT := 3; END_TYPE
TYPE V : UNION ${members} END_UNION END_TYPE
PROGRAM Main VAR u : V; END_VAR END_PROGRAM
`,
        TWINCAT,
      );
    const starts = (member: string, type: string): string =>
      `Member '${member}' of UNION 'V' would start at the initial value of its type '${type}': initial values in a UNION are not supported yet`;
    expect(union("a : S; b : D; c : INT(2..3);")).toEqual([
      starts("a", "S"),
      starts("b", "D"),
      starts("c", "INT(2..3)"),
    ]);
    expect(union("a : INT := 4;")).toEqual([
      "Member 'a' of UNION 'V' has an initial value: initial values in a UNION are not supported yet",
    ]);
    // One that starts at 0 needs none
    expect(union("a : Z; b : INT;")).toEqual([]);
  });

  it.skipIf(!hasGpp)(
    "warns of a CASE label of another enumeration",
    () => {
      const source = `TYPE E : (A, B); F : (X, Y); END_TYPE
PROGRAM Main
VAR e : E := B; r : ARRAY[0..2] OF INT; END_VAR
CASE e OF X: r[0] := 1; Y: r[0] := 2; END_CASE
CASE e OF 0: r[1] := 1; Y: r[1] := 2; END_CASE
CASE e OF A: r[2] := 1; B: r[2] := 2; END_CASE
END_PROGRAM
`;
      expect(
        compile(source, TWINCAT).warnings.map((w) => `${w.line}: ${w.message}`),
      ).toEqual(
        [4, 4, 5].map(
          (line) =>
            `${line}: CASE label of the enumeration 'F' for a selector of the enumeration 'E': they are compared by number`,
        ),
      );
      expect(
        run(
          source,
          [0, 1, 2].map((i) => `prog.R[${i}].get()`),
          TWINCAT,
        ),
      ).toBe("2 2 2");
    },
    120_000,
  );
});
