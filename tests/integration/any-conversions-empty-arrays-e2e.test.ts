// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Features any_to_conversions (`ANY_TO_UDINT(x)`) and empty_arrays
 * (`ARRAY[1..0] OF INT`): accepted with the TwinCAT set, refused without them,
 * and the C++ of both runs.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { resolveDialect } from "../../src/dialect.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const messages = (
  source: string,
  options: Partial<CompileOptions> = TWINCAT_PROFILE,
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};

/** The values of `print` after one cycle of the PROGRAM MAIN of `source`. */
function run(
  source: string,
  print: string[],
  options: Partial<CompileOptions> = {},
): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-any-empty-"));
  try {
    const r = compile(source, {
      headerFileName: "generated.hpp",
      ...TWINCAT_PROFILE,
      ...options,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: createPCH(dir),
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  ${print.map((n) => `std::cout << +(p.${n}.get()) << " ";`).join("\n  ")}
}
`,
      testName: "any_empty",
    }).trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const program = (vars: string, body = "", before = ""): string =>
  `${before}\nPROGRAM MAIN\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("ANY_TO_<type>(x)", () => {
  const TYPES = [
    ..."BOOL BYTE WORD DWORD LWORD SINT USINT INT UINT DINT UDINT LINT ULINT".split(
      " ",
    ),
    ..."REAL LREAL TIME LTIME DATE DT TOD LDATE LDT LTOD STRING WSTRING".split(
      " ",
    ),
  ];

  it.each(TYPES)("is TO_%s", (type) => {
    const source = (name: string): string =>
      program(`u : UDINT := 3; q : ${type};`, `q := ${name}(u);`);
    const any = compile(source(`ANY_TO_${type}`), TWINCAT_PROFILE);
    const to = compile(source(`TO_${type}`), TWINCAT_PROFILE);
    expect(any.errors).toEqual([]);
    expect(any.cppCode).toBe(to.cppCode);
  });

  it.each([
    ["TIMEOFDAY", "TOD"],
    ["TIME_OF_DAY", "TOD"],
    ["DATEANDTIME", "DT"],
    ["DATE_AND_TIME", "DT"],
  ])("takes %s with a warning: TwinCAT names it %s", (long, short) => {
    expect(
      messages(program(`u : UDINT; q : ${short};`, `q := ANY_TO_${long}(u);`)),
    ).toEqual({
      errors: [],
      warnings: [`TwinCAT does not know ANY_TO_${long}; write ANY_TO_${short}`],
    });
  });

  it("is refused without the feature", () => {
    const source = program("u : UDINT; r : LREAL;", "u := ANY_TO_UDINT(r);");
    for (const options of [
      { dialect: "iec-3" },
      {},
      { ...TWINCAT_PROFILE, features: ["-any_to_conversions"] },
    ]) {
      expect(messages(source, options).errors).toEqual([
        expect.stringMatching(
          /^ANY_TO_UDINT needs the feature any_to_conversions.*; write TO_UDINT$/,
        ),
      ]);
    }
  });

  it("is refused once, with the same message, where a constant is asked for", () => {
    for (const vars of [
      "w : ARRAY[1..ANY_TO_INT(2)] OF INT;",
      "s : STRING(ANY_TO_INT(2));",
      "r : INT(0..ANY_TO_INT(2));",
      "e : (A := ANY_TO_INT(2), B);",
    ]) {
      expect(
        messages(program(vars), {
          ...TWINCAT_PROFILE,
          features: ["-any_to_conversions"],
        }).errors,
      ).toEqual([
        expect.stringMatching(
          /^ANY_TO_INT needs the feature any_to_conversions.*; write TO_INT$/,
        ),
      ]);
    }
  });

  it("is undeclared for what is no type", () => {
    for (const name of ["ANY_TO_FOO", "ANY_TO_BIG_ENDIAN", "ANY_TO_BCD_WORD"]) {
      expect(messages(program("i : INT;", `i := ${name}(i);`)).errors).toEqual([
        `Undeclared function '${name}'`,
      ]);
    }
  });

  it("is lowered in a test file, and refused there without the feature", () => {
    const source = program("i : INT;", "i := 1;");
    const test = `TEST 'any'
VAR u : UDINT; END_VAR
u := ANY_TO_UDINT(2.5);
ASSERT_EQ(ANY_TO_INT(u), 3);
END_TEST
`;
    const errors = (options: Partial<CompileOptions>): string[] => {
      const r = compile(source, options);
      const parsed = parseTestFile(test, "t.st", options);
      expect(parsed.errors).toEqual([]);
      return analyzeTestFile(
        parsed.testFile!,
        r.symbolTables!,
        r.ast,
        resolveDialect(options),
      ).errors.map((e) => e.message);
    };
    expect(errors({ features: ["+any_to_conversions"] })).toEqual([]);
    expect(errors({})).toEqual([
      expect.stringContaining("ANY_TO_UDINT needs the feature"),
      expect.stringContaining("ANY_TO_INT needs the feature"),
    ]);
  });
});

describe("an ARRAY without elements", () => {
  const FORMS: Array<[string, string]> = [
    ["literals", "a : ARRAY[1..0] OF INT;"],
    ["a constant of 0", "a : ARRAY[1..K] OF INT;"],
    ["an expression", "a : ARRAY[0..K - 1] OF INT;"],
    ["one dimension of two", "a : ARRAY[1..2, 1..0] OF INT;"],
    ["an ARRAY of them", "a : ARRAY[1..2] OF ARRAY[1..0] OF INT;"],
    ["a named type", "a : T_E;"],
  ];
  const BEFORE = (decl: string): string =>
    `VAR_GLOBAL CONSTANT K : INT := 0; END_VAR\n${
      decl.includes("T_E") ? "TYPE T_E : ARRAY[1..0] OF INT; END_TYPE" : ""
    }`;

  it.each(FORMS)("takes %s without a message", (_name, decl) => {
    expect(messages(program(decl, "", BEFORE(decl)))).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it.each(FORMS.filter(([name]) => name !== "an ARRAY of them"))(
    "refuses %s without the feature",
    (_name, decl) => {
      for (const options of [
        { dialect: "iec-3" },
        {},
        { ...TWINCAT_PROFILE, features: ["-empty_arrays"] },
      ]) {
        expect(
          messages(program(decl, "", BEFORE(decl)), options).errors,
        ).toEqual([
          expect.stringMatching(
            /^The upper bound (0|-1) of an ARRAY dimension is below its lower bound (1|0); an ARRAY without elements needs the feature empty_arrays/,
          ),
        ]);
      }
    },
  );

  it.each([
    [
      "5..1",
      "The upper bound 1 of an ARRAY dimension is below its lower bound 5",
    ],
    [
      "1..-1",
      "The upper bound -1 of an ARRAY dimension is below its lower bound 1",
    ],
  ])("refuses [%s] in every set (XAE 4026: C0163)", (bounds, message) => {
    for (const options of [TWINCAT_PROFILE, {}, { dialect: "iec-3" }]) {
      expect(
        messages(program(`a : ARRAY[${bounds}] OF INT;`), options).errors,
      ).toEqual([message]);
    }
  });

  it("refuses a value for it", () => {
    expect(messages(program("a : ARRAY[1..0] OF INT := [1];")).errors).toEqual([
      "Initializer for 'a' has 1 values but the array holds 0. The extra values would be discarded.",
    ]);
    expect(
      messages(program("d : ARRAY[1..2, 1..0] OF INT;", "d := [[1], [2]];"))
        .errors.length,
    ).toBeGreaterThan(0);
  });

  it("has no entry in the debug table", () => {
    const r = compile(
      `${program("a : ARRAY[1..0] OF INT; b : ARRAY[1..2, 1..0] OF INT; n : INT;")}
CONFIGURATION c
RESOURCE r1 ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH t : MAIN;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp", ...TWINCAT_PROFILE },
    );
    expect(r.errors).toEqual([]);
    expect(r.debugMap?.leaves.map((l) => l.path)).toEqual(["INST.N"]);
  });
});

describe("a constant index outside its ARRAY", () => {
  const vars = `a : ARRAY[1..3] OF INT; b : ARRAY[1..3, 1..2] OF INT; c : ARRAY[1..3] OF ARRAY[1..2] OF INT;
t : T3; sv : STV; p : POINTER TO T3; q : POINTER TO INT; f : FB; r : REFERENCE TO T3; e : ARRAY[1..0] OF INT; i : INT; END_VAR
VAR CONSTANT K : INT := 4;`;
  const before = `TYPE T3 : ARRAY[1..3] OF INT; END_TYPE
TYPE EN : (ea := 9, eb); END_TYPE
TYPE STV : STRUCT v : ARRAY[0..2] OF INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT o : T3; END_VAR
METHOD M : T3 M[1] := 1; END_METHOD
END_FUNCTION_BLOCK`;

  it.each([
    ["a[5] := 1;", "The index 5 is outside the bounds 1..3 of the ARRAY"],
    ["i := a[0];", "The index 0 is outside the bounds 1..3 of the ARRAY"],
    ["a[-1] := 1;", "The index -1 is outside the bounds 1..3 of the ARRAY"],
    ["a[K] := 1;", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["a[K + 1] := 1;", "The index 5 is outside the bounds 1..3 of the ARRAY"],
    ["b[1, 3] := 1;", "The index 3 is outside the bounds 1..2 of the ARRAY"],
    ["i := b[4, 1];", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["c[1][3] := 1;", "The index 3 is outside the bounds 1..2 of the ARRAY"],
    ["c[4][1] := 1;", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["t[4] := 1;", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["sv.v[3] := 1;", "The index 3 is outside the bounds 0..2 of the ARRAY"],
    ["p^[4] := 1;", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["r[4] := 1;", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["q := ADR(a[4]);", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["i := f.o[4];", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["i := f.M()[5];", "The index 5 is outside the bounds 1..3 of the ARRAY"],
    [
      "e[1] := 1;",
      "The index 1 is outside the bounds 1..0 of the ARRAY, which has no element",
    ],
  ])("refuses %s", (body, message) => {
    expect(messages(program(vars, body, before)).errors).toEqual([message]);
  });

  it("takes one inside them, a variable one and an index of a pointer", () => {
    expect(
      messages(
        program(
          vars,
          "a[1] := 1; a[3] := 1; b[3, 2] := 1; c[3][2] := 1; sv.v[0] := 1; p^[3] := 1; q[9] := 1; i := 7; a[i] := 1; e[i] := 1;",
          before,
        ),
      ),
    ).toEqual({ errors: [], warnings: [] });
  });

  it.each([
    ["a[EN.ea] := 1;", "The index 9 is outside the bounds 1..3 of the ARRAY"],
    ["a[ea] := 1;", "The index 9 is outside the bounds 1..3 of the ARRAY"],
    [
      "a[K + K / 2] := 1;",
      "The index 6 is outside the bounds 1..3 of the ARRAY",
    ],
    ["a[2 ** 3] := 1;", "The index 8 is outside the bounds 1..3 of the ARRAY"],
    [
      "a[MAX(5, 6) + 1] := 1;",
      "The index 7 is outside the bounds 1..3 of the ARRAY",
    ],
    ["i := KA[4];", "The index 4 is outside the bounds 1..3 of the ARRAY"],
    ["ra[4] := 1;", "The index 4 is outside the bounds 1..3 of the ARRAY"],
  ])(
    "refuses %s: enumeration values, /, constant ARRAYs, aliases",
    (body, message) => {
      expect(
        messages(
          program(
            `ra : RT; ${vars} KA : ARRAY[1..3] OF INT := [1, 2, 3];`,
            body,
            `${before}
TYPE RT : REFERENCE TO T3; END_TYPE`,
          ),
        ).errors,
      ).toEqual([message]);
    },
  );

  it("reads a base block's constant before a global, and no value that leaves its type", () => {
    const source = `TYPE EN : (ea := 9, eb); END_TYPE
TYPE STM : STRUCT ea : INT; eb : EN; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT N : INT := 9; END_VAR
FUNCTION_BLOCK BASE VAR CONSTANT N : INT := 2; END_VAR VAR a : ARRAY[1..N] OF INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK MID EXTENDS BASE VAR CONSTANT N2 : INT := N - 1; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS MID VAR ex : STM; END_VAR
a[N] := 1; a[N2] := 2; IF ex.ea > 0 THEN a[ex.ea] := 1; a[ex.eb] := 1; END_IF
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FD; a : ARRAY[0..3] OF INT; END_VAR
f(); a[UDINT#4294967295 + UDINT#2] := 5;
END_PROGRAM
`;
    expect(messages(source).errors).toEqual([]);
    expect(
      messages(source.replace("a[N2] := 2", "a[N + 1] := 2")).errors,
    ).toEqual(["The index 3 is outside the bounds 1..2 of the ARRAY"]);
  });

  it("follows THIS^.K and SUPER^.K", () => {
    expect(
      messages(`FUNCTION_BLOCK BASE VAR CONSTANT KB : INT := 4; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS BASE VAR CONSTANT K : INT := 9; KIN : INT := 3; END_VAR VAR a : ARRAY[1..3] OF INT; END_VAR
a[THIS^.KIN] := 1; a[THIS^.K] := 1; a[THIS^.KB] := 1; a[SUPER^.KB] := 1;
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FD; END_VAR f(); END_PROGRAM
`).errors,
    ).toEqual([
      "The index 9 is outside the bounds 1..3 of the ARRAY",
      "The index 4 is outside the bounds 1..3 of the ARRAY",
      "The index 4 is outside the bounds 1..3 of the ARRAY",
    ]);
  });

  it("gives one message for an enumeration index under iec-3", () => {
    expect(
      messages(
        program(
          "a : ARRAY[1..3] OF INT;",
          "a[EN#ea] := 1;",
          "TYPE EN : (ea := 9, eb); END_TYPE",
        ),
        { dialect: "iec-3" },
      ).errors,
    ).toEqual(["Array index must be an integer, got EN"]);
  });

  it("is an error in the default set and under iec-3 too", () => {
    for (const options of [{}, { dialect: "iec-3" }]) {
      expect(
        messages(program("a : ARRAY[1..3] OF INT;", "a[5] := 1;"), options)
          .errors,
      ).toEqual(["The index 5 is outside the bounds 1..3 of the ARRAY"]);
    }
  });
});

describe.skipIf(!hasGpp)("the C++ runs", () => {
  it("no FB_init and no initial value runs for a missing element", () => {
    const body = (
      n: number,
    ): string => `VAR_GLOBAL CONSTANT NUM : INT := ${n}; END_VAR
VAR_GLOBAL cnt : INT; END_VAR
FUNCTION_BLOCK FBI
VAR v : INT := 3; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR cnt := cnt + 1; END_METHOD
END_FUNCTION_BLOCK
TYPE STF : STRUCT inner : ARRAY[1..NUM] OF FBI; n : INT := 5; END_STRUCT; END_TYPE
FUNCTION_BLOCK OWN VAR m : ARRAY[1..NUM] OF FBI; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL pool : ARRAY[1..NUM] OF FBI; END_VAR
PROGRAM MAIN
VAR loc : ARRAY[1..NUM] OF FBI; o : OWN; sf : ARRAY[1..NUM] OF STF; one : STF; n, k : INT; END_VAR
n := cnt; k := one.n;
END_PROGRAM
`;
    expect(run(body(0), ["N", "K"])).toBe("0 5");
    // pool, loc, o.m, sf[..].inner and one.inner
    expect(run(body(2), ["N", "K"])).toBe("12 5");
  }, 60000);

  it("a test run builds and passes, and a computed index faults", () => {
    const { stdout } = runE2ETestPipeline({
      sourceST: `VAR_GLOBAL CONSTANT nPool : UINT := 0; END_VAR
TYPE STX : STRUCT h : INT := 1; a : ARRAY[1..nPool] OF INT; b : INT := 2; END_STRUCT; END_TYPE
TYPE STZ : STRUCT a : ARRAY[1..nPool] OF INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_AI VAR_OUTPUT q : INT := 4; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL aPool : ARRAY[1..nPool] OF FB_AI; aST : ARRAY[1..nPool] OF STX; END_VAR
FUNCTION_BLOCK FB_Own
VAR before1 : INT := 7; m : ARRAY[1..nPool] OF INT; after1 : INT := 8; i : UINT; END_VAR
VAR_INPUT k : INT; w : BOOL; END_VAR
VAR_OUTPUT total : INT; END_VAR
IF w THEN m[k] := 99; END_IF
total := before1 * 10 + after1;
FOR i := 1 TO nPool DO total := total + aPool[i].q; END_FOR
END_FUNCTION_BLOCK
`,
      testST: `SETUP VAR se : ARRAY[1..0] OF INT; END_VAR END_SETUP
TEST 'values' VAR f : FB_Own; s : STX; z : STZ; e : ARRAY[1..0] OF INT; b : ARRAY[1..0] OF FB_AI; END_VAR
f(); ASSERT_EQ(f.total, 78); ASSERT_EQ(s.h * 10 + s.b, 12);
END_TEST
TEST 'fault' VAR f : FB_Own; END_VAR f(k := 1, w := TRUE); END_TEST
`,
      isTestBuild: true,
      compileOptions: { ...TWINCAT_PROFILE },
      testFeatures: ["+empty_arrays"],
    });
    expect(stdout).toContain("[PASS] values");
    expect(stdout).toMatch(/\[FAIL\] fault.*Array index out of bounds: 1/);
  }, 60000);

  it("one on the heap, in a UNION, retained and as an ARRAY[*]", () => {
    expect(
      run(
        `{attribute 'enable_dynamic_creation'}
TYPE STE : STRUCT a : ARRAY[1..0] OF INT; END_STRUCT; END_TYPE
TYPE UE : UNION a : ARRAY[1..0] OF INT; b : INT; END_UNION; END_TYPE
TYPE UZ : UNION a : ARRAY[1..0] OF INT; END_UNION; END_TYPE
FUNCTION FA : INT VAR_INPUT v : ARRAY[*] OF INT; END_VAR FA := TO_INT(UPPER_BOUND(v, 1) - LOWER_BOUND(v, 1)); END_FUNCTION
PROGRAM MAIN
VAR p : POINTER TO STE; u : UE; z : UZ; e, e2 : ARRAY[1..0] OF INT; n, lo, up, d, sz : INT; ok : BOOL; END_VAR
VAR RETAIN ru : UE; rz : UZ; re : ARRAY[1..0] OF INT; rs : STE; END_VAR
p := __NEW(STE); ok := p <> 0; sz := TO_INT(SIZEOF(z) + SIZEOF(p^)); __DELETE(p);
u.b := 5; n := u.b; e2 := e; d := FA(e);
lo := TO_INT(LOWER_BOUND(e, 1)); up := TO_INT(UPPER_BOUND(e, 1));
END_PROGRAM
`,
        ["OK", "N", "LO", "UP", "D", "SZ"],
      ),
    ).toBe("1 5 1 0 -1 0");
  }, 60000);

  it("the debug table builds and the fields around an empty array are right", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-empty-dbg-"));
    try {
      const r = compile(
        `TYPE S : STRUCT h : INT := 1; a : ARRAY[1..0] OF INT; b : INT := 2; END_STRUCT; END_TYPE
FUNCTION_BLOCK FBX VAR x : INT := 6; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL gE : ARRAY[1..0] OF FBX; gN : INT := 9; END_VAR
PROGRAM MAIN
VAR a : ARRAY[1..0] OF INT; s1 : S; f : ARRAY[1..0] OF FBX; t : ARRAY[1..0] OF S; n : INT; END_VAR
n := s1.h * 10 + s1.b;
END_PROGRAM
CONFIGURATION c
RESOURCE r1 ON PLC
TASK t1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH t1 : MAIN;
END_RESOURCE
END_CONFIGURATION
`,
        { headerFileName: "generated.hpp", ...TWINCAT_PROFILE },
      );
      expect(r.errors).toEqual([]);
      const names = r.debugMap!.leaves.map((l) => l.path);
      expect(names.some((n) => /\bN$/i.test(n))).toBe(true);
      expect(names.some((n) => n.includes("["))).toBe(false);
      const out = compileAndRunStandalone({
        tempDir: dir,
        pchPath: createPCH(dir),
        headerCode: r.headerCode,
        cppCode: `${r.cppCode}\n${r.debugTableCpp!.replace(/#include "generated\.hpp"/, "")}`,
        mainCode: `#include "generated.hpp"
#include <iostream>
strucpp::Configuration_C g_config;
int main() { g_config.INST.run(); std::cout << g_config.INST.N.get(); }
`,
        testName: "empty_debug",
      });
      expect(out.trim()).toBe("12");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a library compiled with a raised parameter has that size", () => {
    const sizes = [0, 3].map((n) => {
      const lib = compileStlib(
        [
          {
            fileName: "l.st",
            source: `VAR_GLOBAL CONSTANT nPool : UINT := ${n}; END_VAR
FUNCTION_BLOCK FB_AI VAR v : INT := 4; END_VAR VAR_OUTPUT q : INT; END_VAR q := v; END_FUNCTION_BLOCK
TYPE ST_AI : STRUCT k : INT := 5; END_STRUCT; END_TYPE
VAR_GLOBAL aPool_AI : ARRAY[1..nPool] OF FB_AI; aPool_ST : ARRAY[1..nPool] OF ST_AI; aPool_I : ARRAY[1..nPool] OF INT; END_VAR
FUNCTION_BLOCK FB_Sum
VAR i : UINT; END_VAR
VAR_OUTPUT total : INT; size : UDINT; END_VAR
total := 0;
FOR i := 1 TO nPool DO aPool_AI[i](); aPool_I[i] := 1; total := total + aPool_AI[i].q + aPool_ST[i].k + aPool_I[i]; END_FOR
size := SIZEOF(aPool_I);
END_FUNCTION_BLOCK
`,
          },
        ],
        {
          name: "LibP",
          version: "1.0.0",
          namespace: "libp",
          ...TWINCAT_PROFILE,
        },
      );
      expect(lib.errors).toEqual([]);
      return run(
        program(
          "f : FB_Sum; n : INT; u : UDINT;",
          "f(); n := f.total; u := f.size;",
        ),
        ["N", "U"],
        { libraries: [lib.archive] },
      );
    });
    expect(sizes).toEqual(["0 0", "30 6"]);
  }, 60000);

  it("ANY_TO_<type> in bodies, initial values, bounds and lengths", () => {
    expect(
      run(
        program(
          "r : LREAL := 2.5; u : UDINT; i, n : INT; dd : DINT := ANY_TO_DINT(7); w : ARRAY[1..ANY_TO_UINT(3)] OF INT; s : STRING(ANY_TO_INT(9)); t : TIME; b : BOOL;",
          "u := ANY_TO_UDINT(r); i := any_to_int('12'); n := TO_INT(UPPER_BOUND(w, 1)); t := ANY_TO_TIME(1500); b := t = T#1500ms;",
        ),
        ["U", "I", "N", "DD", "B"],
      ),
    ).toBe("3 12 3 7 1");
  });

  it("a declared FUNCTION of the name wins", () => {
    expect(
      run(
        program(
          "n : INT;",
          "n := ANY_TO_INT(5);",
          "FUNCTION ANY_TO_INT : INT VAR_INPUT x : INT; END_VAR ANY_TO_INT := x + 100; END_FUNCTION",
        ),
        ["N"],
      ),
    ).toBe("105");
  });

  it("a METHOD or a variable of the name counts in its scope only", () => {
    expect(
      run(
        `FUNCTION_BLOCK FBM
METHOD ANY_TO_INT : INT VAR_INPUT x : INT; END_VAR ANY_TO_INT := x + 100; END_METHOD
METHOD Own : INT Own := ANY_TO_INT(1); END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBD EXTENDS FBM
METHOD Inherited : INT Inherited := ANY_TO_INT(2); END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT VAR_INPUT any_to_int : INT; END_VAR F := any_to_int + 200; END_FUNCTION
PROGRAM MAIN
VAR m : FBM; d : FBD; a, b, c, e : INT; END_VAR
a := m.Own(); b := d.Inherited(); c := ANY_TO_INT(3.0); e := F(4);
END_PROGRAM
`,
        ["A", "B", "C", "E"],
      ),
    ).toBe("101 102 3 204");
  });

  it("a METHOD of the name inherited from a library wins too", () => {
    const lib = compileStlib(
      [
        {
          fileName: "l.st",
          source: `FUNCTION_BLOCK Conv
METHOD PUBLIC ANY_TO_DINT : DINT VAR_INPUT x : INT; END_VAR ANY_TO_DINT := x + 100; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Conv2 EXTENDS Conv END_FUNCTION_BLOCK
`,
        },
      ],
      {
        name: "LibC",
        version: "1.0.0",
        namespace: "libc_",
        ...TWINCAT_PROFILE,
      },
    );
    expect(lib.errors).toEqual([]);
    expect(
      run(
        program(
          "d : C3; a, b : DINT;",
          "a := d.R(); b := ANY_TO_DINT(5);",
          "FUNCTION_BLOCK C3 EXTENDS Conv2 METHOD PUBLIC R : DINT R := ANY_TO_DINT(5); END_METHOD END_FUNCTION_BLOCK",
        ),
        ["A", "B"],
        { libraries: [lib.archive] },
      ),
    ).toBe("105 5");
  });

  it("an empty array takes no byte of a STRUCT, at compile time and at run time", () => {
    expect(
      run(
        `TYPE S : STRUCT h : BYTE; a : ARRAY[1..0] OF BYTE; b : BYTE; END_STRUCT; END_TYPE
TYPE L : STRUCT h : BYTE; a : ARRAY[1..0] OF LREAL; b : BYTE; END_STRUCT; END_TYPE
TYPE O : STRUCT a : ARRAY[1..0] OF INT; END_STRUCT; END_TYPE
FUNCTION SZ : UDINT VAR_IN_OUT a : ARRAY[*] OF ARRAY[1..0] OF INT; END_VAR SZ := SIZEOF(a); END_FUNCTION
PROGRAM MAIN
VAR sv : S; lv : L; ov : ARRAY[1..3] OF O; w : ARRAY[1..3] OF ARRAY[1..0] OF INT;
cs : ARRAY[1..SIZEOF(S)] OF INT; cl : ARRAY[1..SIZEOF(L)] OF INT; raw : ARRAY[0..1] OF BYTE := [1, 2];
b : BYTE; same : BOOL; z, z2 : UDINT; END_VAR
MEMCPY(ADR(sv), ADR(raw), 2); b := sv.b;
same := SIZEOF(sv) = TO_UDINT(UPPER_BOUND(cs, 1)) AND SIZEOF(lv) = TO_UDINT(UPPER_BOUND(cl, 1));
z := SIZEOF(sv); z2 := SIZEOF(ov) + SZ(w);
END_PROGRAM
`,
        ["B", "SAME", "Z", "Z2"],
      ),
    ).toBe("2 1 2 0");
  });

  it("a located one", () => {
    expect(
      run(
        program(
          "a AT %MW10 : ARRAY[1..0] OF INT; b AT %MW10 : INT; n : INT;",
          "b := 4; n := b;",
        ),
        ["N"],
      ),
    ).toBe("4");
  });

  it("empty arrays: stores, SIZEOF, loops, ARRAY[*], members, blocks, RETAIN", () => {
    expect(
      run(
        `FUNCTION_BLOCK FB_X
VAR n : INT := 3; END_VAR
END_FUNCTION_BLOCK
TYPE T_E : ARRAY[1..0] OF INT; END_TYPE
TYPE ST_E : STRUCT a : ARRAY[1..0] OF INT; b : INT := 7; END_STRUCT; END_TYPE
FUNCTION SumOf : DINT
VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR
VAR i : DINT; END_VAR
FOR i := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO SumOf := SumOf + a[i]; END_FOR
SumOf := SumOf + 100 + TO_DINT(SIZEOF(a));
END_FUNCTION
FUNCTION Rows : DINT
VAR_IN_OUT a : ARRAY[*, *] OF INT; END_VAR
Rows := UPPER_BOUND(a, 1) * 10 + UPPER_BOUND(a, 2);
END_FUNCTION
VAR_GLOBAL CONSTANT K : INT := 0; END_VAR
VAR_GLOBAL gA : ARRAY[1..K] OF INT; gB : ARRAY[0..K - 1] OF FB_X; END_VAR
PROGRAM MAIN
VAR RETAIN kept : ARRAY[1..0] OF INT; kept2 : INT := 4; END_VAR
VAR a, c : ARRAY[1..K] OF INT; e : T_E; s, s2 : ST_E; low : ARRAY[0..-1] OF INT;
m : ARRAY[1..2, 1..0] OF INT; m3 : ARRAY[1..2, 1..0, 1..2] OF INT; m4 : ARRAY[1..2, 1..0, 1..2, 1..2] OF INT;
n : ARRAY[1..3] OF ARRAY[1..0] OF INT; t : ARRAY[1..0] OF STRING; f : ARRAY[1..0] OF FB_X;
i, cnt, sb : INT; p : POINTER TO INT; z : UDINT; sm : DINT; none : ARRAY[1..0] OF INT := [0(1)]; END_VAR
FOR i := 1 TO K DO a[i] := i; cnt := cnt + 1; END_FOR
a := c; s := s2; p := ADR(a); m := m; n[2] := a; e := e;
z := SIZEOF(a) + SIZEOF(m) + SIZEOF(m3) + SIZEOF(m4) + SIZEOF(n) + SIZEOF(e) + SIZEOF(low) + SIZEOF(f);
sm := SumOf(a) + SumOf(gA) + Rows(m); sb := s.b;
END_PROGRAM
`,
        ["CNT", "Z", "SM", "SB", "KEPT2"],
      ),
    ).toBe("0 0 220 7 4");
  });

  it("an index of one is a fault that names its place", () => {
    const dir = program(
      "a : ARRAY[1..0] OF INT; i : INT := 1; c : INT;",
      "c := View(a);",
      "FUNCTION View : INT VAR_IN_OUT v : ARRAY[*] OF INT; END_VAR View := v[1]; END_FUNCTION",
    );
    expect(() => run(dir, ["C"])).toThrow(/Array index out of bounds: 1/);
  });

  it("a library's arrays sized by its constant of 0", () => {
    const lib = compileStlib(
      [
        {
          fileName: "l.st",
          source: `VAR_GLOBAL CONSTANT nMax : INT := 0; END_VAR
VAR_GLOBAL aGlob : ARRAY[1..nMax] OF INT; aPtr : ARRAY[0..nMax - 1] OF POINTER TO INT; END_VAR
FUNCTION_BLOCK FB_L
VAR a : ARRAY[1..nMax] OF INT; i : INT; END_VAR
VAR_OUTPUT n : INT; u : UDINT; END_VAR
FOR i := 1 TO nMax DO a[i] := i; aGlob[i] := i; n := n + 1; END_FOR
u := ANY_TO_UDINT(SIZEOF(a)) + 1;
END_FUNCTION_BLOCK
`,
        },
      ],
      { name: "LibE", version: "1.0.0", namespace: "libe", ...TWINCAT_PROFILE },
    );
    expect(lib.errors).toEqual([]);
    expect(
      run(
        program("f : FB_L; n : INT; u : UDINT;", "f(); n := f.n; u := f.u;"),
        ["N", "U"],
        { libraries: [lib.archive] },
      ),
    ).toBe("0 1");
  });
});
