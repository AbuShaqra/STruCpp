// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 132: test-file declarations and names. A test file resolves
 * ARRAY bounds naming source or test constants, lowers an array of arrays,
 * and resolves library-namespace names (`LIB.X`).
 */
import { describe, it, expect } from "vitest";
import {
  compile,
  compileStlib,
  parseTestFile,
  analyzeTestFile,
  generateTestMain,
  buildPOUInfoFromAST,
} from "../../src/index.js";

const SOURCE = `VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := 1;
END_PROGRAM`;

const testMain = (
  sourceST: string,
  testST: string,
  opts: {
    analyze?: boolean;
    libraries?: ReturnType<typeof compileStlib>["archive"][];
    features?: string[];
    testFeatures?: string[];
  } = {},
): { errors: string[]; main: string } => {
  const c = compile(sourceST, {
    isTestBuild: true,
    headerFileName: "generated.hpp",
    ...(opts.libraries !== undefined ? { libraries: opts.libraries } : {}),
    ...(opts.features !== undefined ? { features: opts.features } : {}),
  });
  const p = parseTestFile(testST, "t.st", {
    ...(opts.features !== undefined ? { features: opts.features } : {}),
  });
  const errors = [
    ...c.errors.map((e) => e.message),
    ...p.errors.map((e) => e.message),
  ];
  let testFile = p.testFile!;
  if (opts.analyze === true) {
    const a = analyzeTestFile(
      testFile,
      c.symbolTables!,
      c.ast,
      opts.testFeatures !== undefined
        ? {
            id: null,
            features: new Set(opts.testFeatures),
            loaded: [],
            warnings: [],
          }
        : undefined,
    );
    errors.push(...a.errors.map((e) => e.message));
  }
  const { pous } = buildPOUInfoFromAST(c.ast!);
  let main = "";
  try {
    main = generateTestMain([testFile], {
      headerFileName: "generated.hpp",
      pous,
      isTestBuild: true,
      ast: c.ast,
      symbolTables: c.symbolTables,
      ...(c.resolvedLibraries !== undefined
        ? { libraryArchives: c.resolvedLibraries }
        : {}),
    });
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  }
  void testFile;
  return { errors, main };
};

describe("S21 item 132: test-file declarations", () => {
  it("resolves ARRAY[0..N] with a source global constant", () => {
    const r = testMain(
      SOURCE,
      `TEST 't'
VAR a : ARRAY[0..N] OF INT; END_VAR
a[2] := 7;
ASSERT_EQ(a[2], 7);
END_TEST
`,
      { analyze: true },
    );
    expect(r.errors).toEqual([]);
    expect(r.main).toContain("Array1D<IEC_INT, 0, 3>& A = *__own_A;");
  });

  it("resolves bounds with a test-local constant, also without analysis", () => {
    const r = testMain(
      SOURCE,
      `SETUP
VAR CONSTANT S : INT := 2; END_VAR
END_SETUP
TEST 't'
VAR CONSTANT M : INT := 3; END_VAR
VAR a : ARRAY[0..S] OF INT; b : ARRAY[0..M] OF INT; c : ARRAY[0..M-1] OF INT; END_VAR
a[1] := 1; b[2] := 2; c[1] := 3;
END_TEST
`,
    );
    expect(r.errors).toEqual([]);
    expect(r.main).toContain("Array1D<IEC_INT, 0, 2>& A = *__own_A;");
    expect(r.main).toContain("Array1D<IEC_INT, 0, 3>& B = *__own_B;");
    expect(r.main).toContain("Array1D<IEC_INT, 0, 2>& C = *__own_C;");
  });

  it("lowers and resolves an array of arrays in SETUP and TEST", () => {
    const r = testMain(
      SOURCE,
      `SETUP
VAR CONSTANT S : INT := 2; END_VAR
VAR sa : ARRAY[0..1] OF ARRAY[0..S] OF INT; END_VAR
END_SETUP
TEST 't'
VAR a : ARRAY[0..1] OF ARRAY[0..N-1] OF INT; END_VAR
sa[1][2] := 4;
a[0][1] := 5;
ASSERT_TRUE(UPPER_BOUND(a[0], 1) = 2);
END_TEST
`,
      { analyze: true },
    );
    expect(r.errors).toEqual([]);
    expect(r.main).toMatch(
      /using __INLINE_ELEMENT_[0-9A-F]{8} = Array1D<IEC_INT, 0, 2>;/,
    );
    expect(r.main).toMatch(/Array1D<__INLINE_ELEMENT_[0-9A-F]{8}, 0, 1>& A = /);
    expect(r.main).toMatch(/Array1D<__INLINE_ELEMENT_[0-9A-F]{8}, 0, 1> SA;/);
  });

  it("refuses an array of arrays in a test file under iec-3", () => {
    const p = parseTestFile(
      "TEST 't'\nVAR a : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_VAR\nEND_TEST\n",
      "t.st",
      { dialect: "iec-3" },
    );
    expect(p.errors.map((e) => e.message)).toEqual([
      "ARRAY[0..1] OF INT as the element type of an ARRAY is not IEC 61131-3 Ed. 3: an element type is a type name; declare it as a TYPE",
    ]);
  });
});

describe("S21 item 132: library namespace names in a test file", () => {
  const lib = compileStlib(
    [
      {
        source: `INTERFACE LI
METHOD Get : INT
END_METHOD
END_INTERFACE
FUNCTION LF : INT
LF := 9;
END_FUNCTION
FUNCTION_BLOCK LFB
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := v + 1;
END_FUNCTION_BLOCK
TYPE LT : INT; END_TYPE
VAR_GLOBAL lg : INT := 4; END_VAR
VAR_GLOBAL CONSTANT K : INT := 2; END_VAR`,
        fileName: "l.st",
      },
    ],
    { name: "mylib", version: "1.0.0", namespace: "mylib" },
  );
  const PROG = `PROGRAM Main VAR x : INT; END_VAR x := 1; END_PROGRAM`;
  const TEST = `TEST 'ns'
VAR z : INT; t : mylib.LT; fb : mylib.LFB; END_VAR
z := mylib.LF();
fb(v := 2);
ASSERT_EQ(z, 9);
ASSERT_EQ(fb.o, 3);
ASSERT_EQ(mylib.lg, 4);
END_TEST
`;

  it("lowers qualified calls, types, FB instances and globals", () => {
    const r = testMain(PROG, TEST, {
      libraries: [lib.archive],
      features: ["library_namespaces"],
      analyze: true,
    });
    expect(r.errors).toEqual([]);
    expect(r.main).toContain("Z = LF();");
    expect(r.main).toContain("LT__L& T = *__own_T;");
    expect(r.main).toContain("LFB& FB = *__own_FB;");
  });

  it("checks reference features on lowered library types", () => {
    const dialect = {
      id: "ln",
      name: "ln",
      extends: "iec-3",
      features: ["library_namespaces"],
      semantics: {},
    };
    const r = compile(
      `PROGRAM Main
VAR r : REFERENCE TO mylib.LT; p : POINTER TO mylib.LT; END_VAR
END_PROGRAM`,
      { libraries: [lib.archive], dialect },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "REFERENCE TO needs the feature reference_to",
      "POINTER TO needs the feature pointer_to",
    ]);
  });

  it("lowers namespace names inside hoisted inline array types", () => {
    const r = testMain(
      PROG,
      `TEST 't'
VAR a : ARRAY[0..1] OF ARRAY[0..mylib.K] OF mylib.LT; END_VAR
a[0][1] := 1;
END_TEST
`,
      {
        libraries: [lib.archive],
        features: ["library_namespaces"],
        analyze: true,
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.main).toMatch(
      /using __INLINE_ELEMENT_[0-9A-F]{8} = Array1D<LT__L, 0, 2>;/,
    );
  });

  it("reports a SETUP namespace error once across TEST cases", () => {
    const r = testMain(
      PROG,
      `SETUP
VAR t : mylib.NOPE; END_VAR
END_SETUP
TEST 'a' ASSERT_TRUE(TRUE); END_TEST
TEST 'b' ASSERT_TRUE(TRUE); END_TEST
`,
      {
        libraries: [lib.archive],
        features: ["library_namespaces"],
        analyze: true,
      },
    );
    expect(r.errors).toEqual([
      "Library mylib (namespace 'mylib') declares no 'NOPE'",
    ]);
  });

  it.each([
    [
      true,
      "z := mylib.LT();",
      "'mylib.LT' calls 'LT' of library mylib, which is not a FUNCTION",
    ],
    [
      false,
      "z := mylib.LT();",
      "Qualifying 'LT' by the namespace of library mylib needs the feature library_namespaces",
    ],
    [
      true,
      "z := mylib.NOPE();",
      "Library mylib (namespace 'mylib') declares no 'NOPE'",
    ],
    [
      false,
      "z := mylib.NOPE();",
      "Qualifying 'NOPE' by the namespace of library mylib needs the feature library_namespaces",
    ],
  ] as const)(
    "keeps one error for a refused qualified call (feature %s, %s)",
    (on, body, message) => {
      const features = on ? ["library_namespaces"] : [];
      const r = testMain(
        PROG,
        `TEST 't'
VAR z : INT; END_VAR
${body}
END_TEST
`,
        {
          libraries: [lib.archive],
          features,
          analyze: true,
        },
      );
      expect(r.errors).toEqual([message]);
    },
  );

  it("lowers without analysis, and reports the feature when off", () => {
    const on = testMain(PROG, TEST, {
      libraries: [lib.archive],
      features: ["library_namespaces"],
    });
    expect(on.errors).toEqual([]);
    expect(on.main).toContain("Z = LF();");
    expect(on.main).toContain("LFB& FB = *__own_FB;");
    const off = compile(PROG, {
      isTestBuild: true,
      libraries: [lib.archive],
    });
    const parsed = parseTestFile(TEST, "t.st");
    const analyzed = analyzeTestFile(
      parsed.testFile!,
      off.symbolTables!,
      off.ast,
    );
    expect(analyzed.errors.map((e) => e.message)).toEqual([
      "Qualifying 'LT' by the namespace of library mylib needs the feature library_namespaces",
      "Qualifying 'LFB' by the namespace of library mylib needs the feature library_namespaces",
      "Qualifying 'LF' by the namespace of library mylib needs the feature library_namespaces",
      "Qualifying 'lg' by the namespace of library mylib needs the feature library_namespaces",
    ]);
  });
});
