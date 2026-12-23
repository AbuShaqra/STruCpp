// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library features: a STRUCT base named through its library's namespace
 * (`TYPE S EXTENDS NS.ST`) is that library STRUCT. A library constant's
 * recorded value: reached through its namespace, hidden by a declaration of
 * the same name, and only when the constant holds it.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

describe("TYPE S EXTENDS NS.ST", () => {
  const lib = compileStlib(
    [
      {
        source: "TYPE SB : STRUCT a : INT := 2; END_STRUCT; END_TYPE",
        fileName: "lns.st",
      },
    ],
    { name: "lns", version: "1.0.0", namespace: "strucpp" },
  );
  const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
  const errors = (base: string): string[] =>
    compile(
      `TYPE SD EXTENDS ${base} : STRUCT b : INT := 3; END_STRUCT; END_TYPE
PROGRAM P
VAR s : SD; END_VAR
END_PROGRAM`,
      {
        libraries: [archive],
        features: ["+library_namespaces", "+struct_extends"],
      },
    ).errors.map((e) => e.message);

  it("parses and names the library STRUCT, as the bare name does", () => {
    expect(lib.errors).toEqual([]);
    expect(errors("LNS.SB")).toEqual(errors("SB"));
    // A library STRUCT is a base since S17 (s17-unsupported-forms.test.ts)
    expect(errors("LNS.SB")).toEqual([]);
  });

  it("a namespace that declares no such STRUCT is named", () => {
    expect(errors("LNS.SX")).toEqual([
      "Library lns (namespace 'lns') declares no 'SX'",
    ]);
  });
});

describe("library constants: namespaces, shadowing and held values", () => {
  const BUNDLED = discoverStlibs("libs");
  /** A library of `source`, its ST namespace its name; `strip` drops the recorded values. */
  const lib = (name: string, source: string, strip = false): StlibArchive => {
    const r = compileStlib([{ source, fileName: `${name}.st` }], {
      name,
      version: "1.0.0",
      namespace: name,
      dependencies: BUNDLED,
    });
    expect(r.errors).toEqual([]);
    const archive = JSON.parse(JSON.stringify(r.archive)) as StlibArchive;
    if (strip) for (const g of archive.manifest.globals ?? []) delete g.value;
    return loadStlibArchive(archive);
  };
  const LA = "VAR_GLOBAL CONSTANT N : INT := 3; END_VAR";
  const LB = "VAR_GLOBAL CONSTANT N : INT := 5; END_VAR";
  const LC = "VAR_GLOBAL CONSTANT N : INT := 4; END_VAR";
  const run = (
    source: string,
    libs: StlibArchive[],
    options: { features?: string[]; strict?: boolean } = {},
  ): { errors: string[]; warnings: string[] } => {
    const r = compile(source, { ...options, libraries: [...BUNDLED, ...libs] });
    return {
      errors: r.errors.map((e) => e.message),
      warnings: r.warnings.map((w) => w.message),
    };
  };
  const program = (vars: string, body = ""): string =>
    `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM`;
  const ns = { features: ["+library_namespaces"] };

  it("two libraries declaring a name: the qualifier picks the one used, a bare name has no value", () => {
    const two = [lib("la", LA), lib("lb", LB)];
    expect(run(program("a : ARRAY[0..LA.N] OF INT;"), two, ns).errors).toEqual(
      [],
    );
    expect(run(program("a : ARRAY[0..LB.N] OF INT;"), two, ns).errors).toEqual([
      "'lb.N' names the 'N' of library lb, but library la also declares 'N' and its one is used; a name two libraries declare cannot be qualified",
    ]);
    expect(run(program("a : ARRAY[0..N] OF INT;"), two, ns).errors).toEqual([
      "The bounds of an ARRAY must be integer constants: 'N' is declared by more than one library, so it carries no value here",
    ]);
    expect(run(program("s : INT(0..N);"), two, ns).errors).toEqual([
      "The bounds of a subrange must be integer constants: 'N' is declared by more than one library, so it carries no value here",
    ]);
    // Without the feature, two libraries may not declare one name at all
    expect(run(program("a : INT;"), two).errors).toEqual([
      "'N' is declared by the libraries 'la' and 'lb': two libraries cannot declare one name unless the feature library_namespaces is on. Rename it in one of them, or load only one",
    ]);
    // Without recorded values, as before
    const stripped = [lib("la", LA, true), lib("lb", LB, true)];
    expect(
      run(program("a : ARRAY[0..N] OF INT;"), stripped, ns).errors,
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 'N' is a library constant, which carries no value here",
    ]);
    expect(run(program("s : INT(0..N);"), stripped, ns).errors).toEqual([
      "The bounds of a subrange must be integer constants: 'N' is a library constant, which carries no value here",
    ]);
  });

  it("an ARRAY bound's qualifier is checked as a subrange's is", () => {
    const one = [lib("lc", LC)];
    expect(run(program("a : ARRAY[0..BOGUS.N] OF INT;"), one).errors).toEqual([
      "The bounds of an ARRAY must be integer constants: 'BOGUS.N' is not a constant",
    ]);
    const featureOff = run(program("a : ARRAY[0..LC.N] OF INT;"), one).errors;
    expect(featureOff[0]).toMatch(
      /^Qualifying 'N' by the namespace of library lc needs the feature library_namespaces/,
    );
    // The refused qualifier is the one error at the bound
    expect(featureOff).toHaveLength(1);
    expect(run(program("a : ARRAY[0..LC.N] OF INT;"), one, ns).errors).toEqual(
      [],
    );
  });

  it("a variable of the same name hides a constant", () => {
    const one = [lib("lc", LC)];
    const notConstant =
      "The bounds of an ARRAY must be integer constants: 'N' is not a constant";
    expect(
      run(program("N : INT := 7; a : ARRAY[0..N] OF INT;"), one).errors,
    ).toEqual([notConstant]);
    expect(
      run(
        `FUNCTION_BLOCK FB1
VAR_INPUT N : INT; END_VAR
VAR a : ARRAY[0..N] OF INT; END_VAR
END_FUNCTION_BLOCK`,
        one,
      ).errors,
    ).toEqual([notConstant]);
    expect(
      run(
        `VAR_GLOBAL N : INT := 7; END_VAR\n${program("a : ARRAY[0..N] OF INT;")}`,
        one,
      ).errors,
    ).toEqual([notConstant]);
    expect(
      run(program("N : INT := 7; s : INT(0..N) := 3;"), one).errors,
    ).toEqual([
      "The bounds of a subrange must be integer constants: 'N' is not a constant",
    ]);
    // `LIST.K` names the global constant, not the variable
    expect(
      run(
        `VAR_GLOBAL CONSTANT K : INT := 4; END_VAR
${program("K : INT := 9; a : ARRAY[0..X.K] OF INT;")}`,
        [],
      ).errors,
    ).toEqual([]);
  });

  it("a variable hiding a constant of the sources: its value as before, a warning; an error under iec-3 and --strict", () => {
    const warning =
      "'N' in the bounds of an ARRAY is a variable here, which hides the constant 'N'; the constant's value is used";
    const error =
      "The bounds of an ARRAY must be integer constants: 'N' is a variable here, which hides the constant 'N'";
    const sources = [
      `VAR_GLOBAL CONSTANT N : INT := 4; END_VAR\n${program("N : INT := 7; a : ARRAY[0..N] OF INT;")}`,
      `VAR_GLOBAL CONSTANT N : INT := 4; END_VAR
FUNCTION_BLOCK FB1
VAR_INPUT N : INT; END_VAR
VAR a : ARRAY[0..N] OF INT; END_VAR
END_FUNCTION_BLOCK`,
      `VAR_GLOBAL CONSTANT N : INT := 4; END_VAR
FUNCTION F : INT
VAR_INPUT N : INT; END_VAR
VAR a : ARRAY[0..N] OF INT; END_VAR
F := 0;
END_FUNCTION`,
      // A member inherited through EXTENDS
      `VAR_GLOBAL CONSTANT N : INT := 4; END_VAR
FUNCTION_BLOCK B
VAR N : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR a : ARRAY[0..N] OF INT; END_VAR
END_FUNCTION_BLOCK`,
    ];
    for (const source of sources) {
      expect(run(source, [])).toEqual({ errors: [], warnings: [warning] });
      expect(run(source, [], { strict: true }).errors).toEqual([error]);
      expect(
        compile(source, { dialect: "iec-3" }).errors.map((e) => e.message),
      ).toContain(error);
    }
    expect(
      run(
        `VAR_GLOBAL CONSTANT N : INT := 4; END_VAR\n${program("N : INT := 7; s : INT(0..N) := 3;")}`,
        [],
      ).warnings,
    ).toEqual([
      "'N' in the bounds of a subrange is a variable here, which hides the constant 'N'; the constant's value is used",
    ]);
  });

  it("a member inherited through EXTENDS hides a library constant", () => {
    expect(
      run(
        `FUNCTION_BLOCK B
VAR N : INT := 7; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR a : ARRAY[0..N] OF INT; END_VAR
END_FUNCTION_BLOCK`,
        [lib("lc", LC)],
      ).errors,
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 'N' is not a constant",
    ]);
  });

  it("NS.N in a bound hidden by a variable is named once, as in an expression", () => {
    expect(
      run(
        program("N : INT := 7; a : ARRAY[0..LC.N] OF INT;"),
        [lib("lc", LC)],
        ns,
      ).errors,
    ).toEqual([
      "'lc.N' names the 'N' of library lc, which a declaration of the same name hides here",
    ]);
  });

  it("a CASE label naming a variable that hides a library constant is no constant", () => {
    const source = program(
      "N : INT := 4; x : INT := 3; r : INT;",
      "N := 2;\nCASE x OF 1..N: r := 1; 3..5: r := 2; ELSE r := 3; END_CASE;",
    );
    for (const strip of [false, true]) {
      const one = [lib("lc", LC, strip)];
      const refused = [
        "CASE label is not a constant expression: 'N' is a variable",
      ];
      expect(run(source, one)).toEqual({ errors: refused, warnings: [] });
      expect(run(source, one, { strict: true }).errors).toEqual(refused);
    }
    const single = program(
      "N : INT := 7; x : INT := 7; r : INT;",
      "CASE x OF N: r := 1; 7: r := 2; ELSE r := 3; END_CASE;",
    );
    expect(run(single, [lib("lc", LC)]).warnings).toEqual([]);
  });

  it("a constant's value outside its type is not recorded", () => {
    const r = compileStlib(
      [
        {
          source:
            "VAR_GLOBAL CONSTANT O : SINT := 100 + 100; H : INT := 16#FFFF; W : WORD := 16#FFFF; U : USINT := 200; END_VAR",
          fileName: "lo.st",
        },
      ],
      { name: "lo", version: "1.0.0", namespace: "lo" },
    );
    expect(
      (r.archive.manifest.globals ?? []).map((g) => [g.name, g.value]),
    ).toEqual([
      ["O", undefined],
      ["H", undefined],
      ["W", 65535],
      ["U", 200],
    ]);
  });
});
