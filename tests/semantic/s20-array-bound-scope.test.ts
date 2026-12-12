// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 105: a constant in an ARRAY bound or a STRING length is the one of
 * the innermost declaration level (METHOD or accessor, FUNCTION_BLOCK, EXTENDS
 * bases, global), and its own initial value is read at the level declaring it.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const run = (
  source: string,
  libraries: StlibArchive[] = [],
  features: string[] = [],
): { errors: string[]; warnings: string[]; code: string } => {
  const r = compile(source, { libraries, features });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
    code: `${r.headerCode}\n${r.cppCode}`,
  };
};

const library = (
  source: string,
  name: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const built = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
  });
  if (!built.success) {
    throw new Error(built.errors.map((e) => e.message).join("\n"));
  }
  return built.archive;
};

const MAIN = `PROGRAM MAIN
VAR u : FB; END_VAR
END_PROGRAM`;

describe("S20 item 105: the scope of a constant in a bound", () => {
  it("takes a METHOD's own constant before its FUNCTION_BLOCK's", () => {
    const r = run(`FUNCTION_BLOCK FB
VAR CONSTANT N : INT := 2; END_VAR
VAR f : ARRAY[0..N] OF INT; END_VAR
METHOD m : INT
VAR CONSTANT N : INT := 7; END_VAR
VAR a : ARRAY[0..N] OF DINT; b : ARRAY[0..N + 1] OF SINT; s : STRING(N);
    x : ARRAY[0..1] OF ARRAY[0..N] OF LINT; END_VAR
m := 0;
END_METHOD
END_FUNCTION_BLOCK
${MAIN}`);
    expect(r.errors).toEqual([]);
    expect(r.code).toContain("Array1D<IEC_INT, 0, 2> F;");
    expect(r.code).toContain("Array1D<IEC_DINT, 0, 7> A;");
    expect(r.code).toContain("Array1D<IEC_SINT, 0, 8> B;");
    expect(r.code).toContain("Array1D<IEC_LINT, 0, 7>");
    expect(r.code).toContain("IECStringVar<7> S");
  });

  it("reads a constant's initial value at the level that declares it", () => {
    const r = run(`VAR_GLOBAL CONSTANT G : INT := K; K : INT := 9; END_VAR
FUNCTION_BLOCK FB
VAR CONSTANT M : INT := 5; FM : INT := M; K : INT := 3; END_VAR
METHOD m1 : INT
VAR CONSTANT M : INT := 1; OWN : INT := M; END_VAR
VAR a : ARRAY[0..FM] OF DINT; b : ARRAY[0..OWN] OF SINT; c : ARRAY[0..G] OF LINT; END_VAR
m1 := 0;
END_METHOD
END_FUNCTION_BLOCK
${MAIN}`);
    expect(r.errors).toEqual([]);
    expect(r.code).toContain("Array1D<IEC_DINT, 0, 5> A;");
    expect(r.code).toContain("Array1D<IEC_SINT, 0, 1> B;");
    expect(r.code).toContain("Array1D<IEC_LINT, 0, 9> C;");
  });

  it("takes the nearest EXTENDS base's constant, each read in its own block", () => {
    const r = run(`VAR_GLOBAL CONSTANT N : INT := 9; END_VAR
FUNCTION_BLOCK B0
VAR CONSTANT X : INT := 2; N : INT := X; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS B0
VAR CONSTANT X2 : INT := 6; END_VAR
VAR a : ARRAY[0..N] OF DINT; END_VAR
METHOD m : INT
VAR CONSTANT X : INT := 8; END_VAR
VAR b : ARRAY[0..N] OF SINT; END_VAR
m := 0;
END_METHOD
END_FUNCTION_BLOCK
${MAIN}`);
    expect(r.errors).toEqual([]);
    expect(r.code).toContain("Array1D<IEC_DINT, 0, 2> A;");
    expect(r.code).toContain("Array1D<IEC_SINT, 0, 2> B;");
  });

  it("takes a PROPERTY accessor's own constant", () => {
    const r = run(`FUNCTION_BLOCK FB
VAR CONSTANT N : INT := 2; END_VAR
PROPERTY P : INT
GET
VAR CONSTANT N : INT := 7; END_VAR
VAR a : ARRAY[0..N] OF DINT; x : ARRAY[0..1] OF ARRAY[0..N] OF LINT; END_VAR
P := 0;
END_GET
SET
VAR b : ARRAY[0..N] OF SINT; END_VAR
b[0] := 0;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
${MAIN}`);
    expect(r.errors).toEqual([]);
    expect(r.code).toContain("Array1D<IEC_DINT, 0, 7> A;");
    expect(r.code).toContain("Array1D<IEC_LINT, 0, 7>");
    expect(r.code).toContain("Array1D<IEC_SINT, 0, 2> B;");
  });

  it("folds an inline enumeration's value with the METHOD's constant", () => {
    const r = run(`FUNCTION_BLOCK FB
VAR CONSTANT N : INT := 2; M : INT := N; END_VAR
METHOD m1 : INT
VAR CONSTANT N : INT := 7; END_VAR
VAR e : (EA := N, EB); f : (EC := M, ED); END_VAR
m1 := 0;
END_METHOD
END_FUNCTION_BLOCK
${MAIN}`);
    expect(r.errors).toEqual([]);
    expect(r.code).toMatch(/EA = 7/);
    expect(r.code).toMatch(/EC = 2/);
  });

  it("does not carry one POU's constant into another declaration", () => {
    const r = run(`FUNCTION_BLOCK FB
VAR CONSTANT N : INT := 2; END_VAR
END_FUNCTION_BLOCK
${MAIN}
INTERFACE IT
METHOD m : INT
VAR_INPUT a : ARRAY[0..N] OF INT; END_VAR
END_METHOD
END_INTERFACE`);
    expect(r.errors).toEqual([
      "The bounds of an ARRAY must be integer constants: 'N' is not a constant",
    ]);
  });

  it("refuses a METHOD whose ARRAY parameter differs from the interface's by a local constant", () => {
    const r = run(`VAR_GLOBAL CONSTANT GN : INT := 3; END_VAR
INTERFACE IT
METHOD m : INT
VAR_INPUT a : ARRAY[0..GN] OF INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IT
VAR CONSTANT GN : INT := 1; END_VAR
METHOD PUBLIC m : INT
VAR_INPUT a : ARRAY[0..GN] OF INT; END_VAR
m := a[0];
END_METHOD
END_FUNCTION_BLOCK
${MAIN}`);
    expect(r.errors).toEqual([
      "Method 'm' of FUNCTION_BLOCK 'FB' does not match interface 'IT': parameter 1 'a' is ARRAY[0..1] OF INT, the interface's 'a' is ARRAY[0..3] OF INT",
    ]);
  });

  it("keeps a POINTER TO ARRAY type whose bound names a global constant an array", () => {
    const r = run(`VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
TYPE PA : POINTER TO ARRAY[0..N] OF INT; END_TYPE
PROGRAM MAIN
VAR p : PA; a : ARRAY[0..3] OF INT; END_VAR
p := ADR(a);
p^[1] := 2;
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.code).toContain("IEC_Ptr<Array1D<IEC_INT, 0, 3>>");
  });
});

describe("S20 item 105: CONFIGURATION and VAR_EXTERNAL", () => {
  const config = (globals: string): string => `CONFIGURATION CFG
VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
VAR_GLOBAL ${globals} END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION
`;

  it("resolves a CONFIGURATION's globals with its own constants", () => {
    const r = run(`FUNCTION F : INT
VAR CONSTANT N : INT := 2; END_VAR
F := N;
END_FUNCTION
${config("p : ARRAY[0..N] OF INT; s : STRING(N); x : ARRAY[0..1] OF ARRAY[0..N] OF DINT;")}
PROGRAM MAIN
VAR_EXTERNAL p : ARRAY[0..3] OF INT; END_VAR
p[3] := F();
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.code).toContain("GlobalVar<Array1D<IEC_INT, 0, 3>> P{}");
    expect(r.code).toContain("GlobalVar<IECStringVar<3>> S");
    expect(r.code).toContain("Array1D<IEC_DINT, 0, 3>");
  });

  it("gives a VAR_EXTERNAL CONSTANT its global's value", () => {
    const file = run(`VAR_GLOBAL CONSTANT N : INT := 4; END_VAR
PROGRAM MAIN
VAR_EXTERNAL CONSTANT N : INT; END_VAR
VAR a : ARRAY[0..N] OF INT; END_VAR
END_PROGRAM`);
    expect(file.errors).toEqual([]);
    expect(file.code).toContain("Array1D<IEC_INT, 0, 4> A;");
    const cfg = run(`${config("g : INT;")}
PROGRAM MAIN
VAR_EXTERNAL CONSTANT N : INT; END_VAR
VAR a : ARRAY[0..N] OF INT; END_VAR
END_PROGRAM`);
    expect(cfg.errors).toEqual([]);
    expect(cfg.code).toContain("Array1D<IEC_INT, 0, 3> A;");
  });

  it("folds an enumeration value naming a VAR_EXTERNAL CONSTANT", () => {
    const r = run(`${config("g : INT;")}
PROGRAM MAIN
VAR_EXTERNAL CONSTANT N : INT; END_VAR
VAR CONSTANT K : INT := N + 1; END_VAR
VAR e : (EA := N, EB); f : (EC := K, ED); END_VAR
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.code).toMatch(/EA = 3/);
    expect(r.code).toMatch(/EC = 4/);
  });

  it("refuses a VAR_EXTERNAL whose STRING elements a local constant makes another length", () => {
    const program = `PROGRAM MAIN
VAR CONSTANT N : INT := 1; END_VAR
VAR_EXTERNAL p : ARRAY[0..1] OF STRING(N); END_VAR
END_PROGRAM`;
    const message =
      "Type mismatch for VAR_EXTERNAL 'p' in program 'MAIN': expected 'ARRAY[0..1] OF STRING(3)' but found 'ARRAY[0..1] OF STRING(1)'";
    expect(
      run(`${config("p : ARRAY[0..1] OF STRING(N);")}${program}`).errors,
    ).toEqual([message]);
    expect(
      run(`VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
VAR_GLOBAL p : ARRAY[0..1] OF STRING(N); END_VAR
${program}`).errors,
    ).toEqual([message]);
  });

  it("refuses a VAR_EXTERNAL whose bounds a local constant makes others than its global's", () => {
    const message =
      "Type mismatch for VAR_EXTERNAL 'p' in program 'MAIN': expected 'ARRAY[0..3] OF INT' but found 'ARRAY[0..1] OF INT'";
    const program = `PROGRAM MAIN
VAR CONSTANT N : INT := 1; END_VAR
VAR_EXTERNAL p : ARRAY[0..N] OF INT; END_VAR
p[0] := 1;
END_PROGRAM`;
    expect(
      run(`${config("p : ARRAY[0..N] OF INT;")}${program}`).errors,
    ).toEqual([message]);
    expect(
      run(`VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
VAR_GLOBAL p : ARRAY[0..N] OF INT; END_VAR
${program}`).errors,
    ).toEqual([message]);
  });
});

describe("S20 item 105: an element type beside a named bound", () => {
  const LT = library(
    `TYPE LTY : STRUCT v : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK LF
VAR x : INT; END_VAR
END_FUNCTION_BLOCK`,
    "mylib",
  );

  it.each([
    ["a POU's constant", "", "VAR CONSTANT N : INT := 3; END_VAR"],
    ["a global one", "VAR_GLOBAL CONSTANT N : INT := 3; END_VAR", ""],
  ])("keeps a library-qualified element under %s", (_w, global, local) => {
    const r = run(
      `${global}
PROGRAM MAIN
${local}
VAR a : ARRAY[0..N] OF mylib.LTY; b : ARRAY[0..N] OF mylib.LF; p : POINTER TO ARRAY[0..N] OF mylib.LTY; END_VAR
a[0].v := 1;
END_PROGRAM`,
      [LT],
      ["+library_namespaces"],
    );
    expect(r.errors).toEqual([]);
    expect(r.code).toContain("Array1D<LTY, 0, 3> A;");
    expect(r.code).toContain("Array1D<LF, 0, 3> B;");
  });

  it("keeps a __SYSTEM element", () => {
    const r = run(`PROGRAM MAIN
VAR CONSTANT N : INT := 3; END_VAR
VAR a : ARRAY[0..N] OF __SYSTEM.TYPE_CLASS; END_VAR
END_PROGRAM`);
    expect(r.errors).toEqual([]);
  });
});

describe("S20 item 105: a library base's constants", () => {
  const BASE = library(
    `VAR_GLOBAL CONSTANT LG : INT := 4; END_VAR
FUNCTION_BLOCK LB
VAR CONSTANT N : INT := 2; M : INT := N + LG; R : REAL := 1.5; T : INT := SIZEOF(INT); END_VAR
VAR x : INT; END_VAR
END_FUNCTION_BLOCK`,
    "lb",
  );
  const DERIVED = `VAR_GLOBAL CONSTANT N : INT := 9; M : INT := 9; T : INT := 9; END_VAR
FUNCTION_BLOCK FB EXTENDS LB
VAR CONSTANT OWN : INT := N; END_VAR
VAR a : ARRAY[0..N] OF DINT; b : ARRAY[0..M] OF SINT; c : ARRAY[0..OWN] OF LINT; s : STRING(M); END_VAR
END_FUNCTION_BLOCK
${MAIN}`;

  it("records each integer constant's value in the manifest", () => {
    const fb = BASE.manifest.functionBlocks.find((f) => f.name === "LB");
    expect(
      fb?.locals?.map((l) => [l.name.toUpperCase(), l.value, l.readOnly]),
    ).toEqual([
      ["N", 2, true],
      ["M", 6, true],
      ["R", undefined, true],
      ["T", undefined, true],
      ["X", undefined, undefined],
    ]);
  });

  it("takes the base's constant before a global of the name", () => {
    const r = run(DERIVED, [BASE]);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.code).toContain("Array1D<IEC_DINT, 0, 2> A;");
    expect(r.code).toContain("Array1D<IEC_SINT, 0, 6> B;");
    expect(r.code).toContain("Array1D<IEC_LINT, 0, 2> C;");
    expect(r.code).toContain("IECStringVar<6> S");
  });

  it("refuses a base's constant the archive gives no value", () => {
    const message = (n: string): string =>
      `The bounds of an ARRAY must be integer constants: '${n}' is a constant of a library FUNCTION_BLOCK, which carries no value here`;
    expect(
      run(
        `VAR_GLOBAL CONSTANT T : INT := 9; END_VAR
FUNCTION_BLOCK FB EXTENDS LB
VAR a : ARRAY[0..T] OF INT; END_VAR
END_FUNCTION_BLOCK
${MAIN}`,
        [BASE],
      ).errors,
    ).toEqual([message("T")]);
    const old = structuredClone(BASE);
    for (const l of old.manifest.functionBlocks[0]!.locals ?? []) {
      delete l.value;
    }
    expect(run(DERIVED, [old]).errors).toContain(message("N"));
  });

  it("folds an inline enumeration's value with the base's constant", () => {
    const r = run(
      `VAR_GLOBAL CONSTANT N : INT := 9; END_VAR
FUNCTION_BLOCK FB EXTENDS LB
VAR CONSTANT OWN : INT := N; END_VAR
VAR e : (EA := N, EB); f : (EC := N + 1, ED); g : (EE := OWN, EF); END_VAR
END_FUNCTION_BLOCK
${MAIN}`,
      [BASE],
    );
    expect(r.errors).toEqual([]);
    expect(r.code).toMatch(/EA = 2/);
    expect(r.code).toMatch(/EC = 3/);
    expect(r.code).toMatch(/EE = 2/);
  });

  it("refuses an enumeration value naming a base's variable a global constant is named like", () => {
    const r = run(
      `VAR_GLOBAL CONSTANT X : INT := 9; END_VAR
FUNCTION_BLOCK FB EXTENDS LB
VAR e : (EA := X, EB); END_VAR
END_FUNCTION_BLOCK
${MAIN}`,
      [BASE],
    );
    expect(r.errors).toEqual([
      "The value of 'EA' in an inline enumeration must be a constant expression: 'X' is not a constant",
    ]);
  });

  it("follows a library base into another library", () => {
    const mid = library(
      `FUNCTION_BLOCK LM EXTENDS LB
VAR CONSTANT P : INT := N + 1; END_VAR
VAR q : ARRAY[0..N] OF INT; END_VAR
END_FUNCTION_BLOCK`,
      "lm",
      [BASE],
    );
    const r = run(
      `FUNCTION_BLOCK FB EXTENDS LM
VAR a : ARRAY[0..N] OF DINT; b : ARRAY[0..P] OF SINT; END_VAR
END_FUNCTION_BLOCK
${MAIN}`,
      [BASE, mid],
    );
    expect(r.errors).toEqual([]);
    expect(r.code).toContain("Array1D<IEC_DINT, 0, 2> A;");
    expect(r.code).toContain("Array1D<IEC_SINT, 0, 3> B;");
  });
});

describe("S20 item 105: a STRING length without a compile-time value", () => {
  it.each([
    [
      "a global",
      `VAR_GLOBAL CONSTANT GM : INT := SIZEOF(INT); END_VAR
PROGRAM MAIN
VAR s : STRING(GM); END_VAR
END_PROGRAM`,
      "STRING(GM)",
      "GM",
    ],
    [
      "a POU's",
      `PROGRAM MAIN
VAR CONSTANT GM : INT := SIZEOF(INT); END_VAR
VAR s : WSTRING(GM); END_VAR
END_PROGRAM`,
      "WSTRING(GM)",
      "GM",
    ],
    [
      "a variable",
      `PROGRAM MAIN
VAR GM : INT := 3; a : ARRAY[0..1] OF STRING(GM); END_VAR
END_PROGRAM`,
      "STRING(GM)",
      "GM",
    ],
  ])("is refused: %s", (_what, source, written, name) => {
    expect(run(source).errors).toEqual([
      `The length of ${written} must be an integer constant whose value is known here: '${name}' has none`,
    ]);
  });

  it("keeps a supplied constant's name", () => {
    const r = compile(
      `PROGRAM MAIN
VAR s : STRING(SLEN); a : ARRAY[0..SLEN] OF INT; END_VAR
END_PROGRAM`,
      { globalConstants: { SLEN: 12 } },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("IECStringVar<SLEN> S");
    expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 12> A;");
  });
});
