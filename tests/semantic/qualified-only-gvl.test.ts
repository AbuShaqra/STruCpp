// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `{attribute 'qualified_only'}` on a top-level VAR_GLOBAL block: its
 * variables are not in the bare global namespace and are reached only as
 * `GVL.name` under named_global_lists.
 */
import { describe, it, expect } from "vitest";
import { compile, parseTestFile, analyzeTestFile } from "../../src/index.js";
import { resolveDialect } from "../../src/dialect.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { resolveTestFileArrayBounds } from "../../src/semantic/test-file-bounds.js";

const ON = { features: ["+named_global_lists"] } as const;

describe("qualified_only global variable list", () => {
  it("reaches its variables only through the list name", () => {
    const r = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
gap_Backup : INT := 3;
eDutType : INT := 4;
END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := GVL.gap_Backup + GVL.eDutType;
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
    expect(r.cppCode).toContain("GVL__GAP_BACKUP");
  });

  it("refuses unqualified reads of its variables", () => {
    const r = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
gap_Backup : INT := 3;
eDutType : INT := 4;
END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := gap_Backup + eDutType;
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'gap_Backup'",
      "Undeclared variable 'eDutType'",
    ]);
  });

  it("keeps a local variable of the same name reachable beside the list", () => {
    const r = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
x : INT := 3;
END_VAR
PROGRAM Main
VAR x : INT := 5; y : INT; END_VAR
y := GVL.x + x;
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("GVL__X");
  });

  it("accepts a qualified-only constant in an array bound", () => {
    const r = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT
K : INT := 3;
END_VAR
PROGRAM Main
VAR a : ARRAY[0..GVL.K] OF INT; END_VAR
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("Array1D<IEC_INT, 0, 3>");
  });

  it("handles stacked attributes and nested comments before the list", () => {
    const r = compile(
      `{attribute 'qualified_only'} (* outer (* inner *) outer *)
{attribute 'other'}
VAR_GLOBAL
gap_Backup : INT := 3;
END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := gap_Backup;
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'gap_Backup'",
    ]);
  });

  it("refuses qualified access while still hiding the bare name with the GVL feature off", () => {
    const r = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
gap_Backup : INT := 3;
END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := GVL.gap_Backup + gap_Backup;
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp" },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Global variable list access 'GVL.gap_Backup' needs the feature named_global_lists",
      "Undeclared variable 'gap_Backup'",
    ]);
  });

  it("rewrites configuration global initializers but rejects bare qualified-only names", () => {
    const ok = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
xv : INT := 5;
END_VAR
CONFIGURATION C
VAR_GLOBAL
z : INT := GVL.xv;
END_VAR
END_CONFIGURATION
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(ok.errors.map((e) => e.message)).toEqual([]);
    expect(ok.headerCode).toContain("GlobalVar<IEC_INT> Z{GVL__XV}");
    const bad = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
xv : INT := 5;
END_VAR
CONFIGURATION C
VAR_GLOBAL
z : INT := xv;
END_VAR
END_CONFIGURATION
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(bad.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'xv'",
    ]);
  });

  it("hides qualified-only constants from pre-analysis enum, bound and STRUCT-default folding", () => {
    const bound = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE Arr : ARRAY[0..K] OF INT; END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(bound.errors.map((e) => e.message)).toEqual([
      "The bounds of an ARRAY must be integer constants: 'K' is not a constant",
    ]);
    const def = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE S : STRUCT x : INT := K; END_STRUCT END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(def.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'K'",
    ]);
    const en = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE E : INT (A := K); END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(en.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in enumeration 'E' must be a constant expression: 'K' is not a constant",
    ]);
  });

  it("refuses list-qualified constants in pre-analysis contexts when the GVL feature is off", () => {
    const bound = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE Arr : ARRAY[0..GVL.K] OF INT; END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp" },
    );
    expect(bound.errors.map((e) => e.message)).toEqual([
      "The bounds of an ARRAY must be integer constants: 'GVL.K' is not a constant",
    ]);
    const def = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE S : STRUCT x : INT := GVL.K; END_STRUCT END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp" },
    );
    expect(def.errors.map((e) => e.message)).toEqual([
      "The default of STRUCT field 'S.x' must be a constant expression: 'GVL.K' reads a global variable list, which needs the feature named_global_lists",
    ]);
  });

  it("reports a duplicate declaration in one list even when one block is qualified-only", () => {
    const r = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
xv : INT := 1;
END_VAR
VAR_GLOBAL
xv : INT := 2;
END_VAR
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Symbol 'xv' already defined in scope 'global'",
    ]);
  });

  it("keeps the GVL qualifier in STRUCT-default diagnostics and warns on non-GVL placement", () => {
    const spelling = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
gap_Backup : INT := 3;
END_VAR
TYPE S : STRUCT x : INT := GVL.gap_Backup; END_STRUCT END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(spelling.errors.map((e) => e.message)).toEqual([
      "The default of STRUCT field 'S.x' must be a constant expression: 'GVL.gap_Backup' is a global variable, not a constant",
    ]);
    const misplaced = compile(
      `CONFIGURATION C
{attribute 'qualified_only'}
VAR_GLOBAL
xv : INT := 3;
END_VAR
END_CONFIGURATION
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(misplaced.warnings.map((w) => w.message)).toEqual([
      "Pragma ignored: {attribute 'qualified_only'}",
    ]);
  });

  it("reports a qualified-only list whose name is not an identifier", () => {
    const r = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
xv : INT := 3;
END_VAR
PROGRAM Main VAR x : INT; END_VAR x := xv; END_PROGRAM
`,
      { fileName: "my-gvl.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toContain(
      "The global variable list 'my-gvl' uses {attribute 'qualified_only'} but its list name is not an identifier; set a valid name with --global-list <file>=<name> or the globalListName option",
    );
  });

  it("rejects bare qualified-only roots behind members, indexes and dereferences in configuration initializers", () => {
    const r = compile(
      `TYPE ST : STRUCT f : INT; END_STRUCT END_TYPE
{attribute 'qualified_only'}
VAR_GLOBAL
S : ST;
arr : ARRAY[0..1] OF INT;
p : POINTER TO INT;
END_VAR
CONFIGURATION C
VAR_GLOBAL
z1 : INT := S.f;
z2 : INT := arr[0];
z3 : INT := p^;
END_VAR
END_CONFIGURATION
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'S'",
      "Undeclared variable 'arr'",
      "Undeclared variable 'p'",
    ]);
  });

  it("rejects list-qualified enum values that are not known constants", () => {
    const featureOff = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE E : INT (A := GVL.K); END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp" },
    );
    expect(featureOff.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in enumeration 'E' must be a constant expression: 'GVL.K' is not a constant",
    ]);
    for (const member of ["X", "NOPE"]) {
      const r = compile(
        `{attribute 'qualified_only'}
VAR_GLOBAL X : INT := 5; END_VAR
TYPE E : INT (A := GVL.${member}); END_TYPE
`,
        { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
      );
      expect(
        r.errors.map((e) => e.message),
        member,
      ).toEqual([
        `The value of 'A' in enumeration 'E' must be a constant expression: 'GVL.${member}' is not a constant`,
      ]);
    }
    const chains = compile(
      `TYPE ST : STRUCT f : INT; END_STRUCT END_TYPE
{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT S : ST; K : WORD := 16#F0; END_VAR
TYPE E : INT (A := GVL.S.f, B := GVL.K.4); END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(chains.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in enumeration 'E' must be a constant expression: 'GVL.S.f' is not a constant",
      "The value of 'B' in enumeration 'E' must be a constant expression: 'GVL.K.4' is not a constant",
    ]);
  });

  it("rejects access through the internal list-qualified identifier", () => {
    const bare = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
xv : INT := 3;
END_VAR
PROGRAM Main VAR y : INT; END_VAR y := GVL__XV; END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(bare.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'GVL.XV'",
    ]);
    const external = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
xv : INT := 3;
END_VAR
PROGRAM Main
VAR_EXTERNAL GVL__XV : INT; END_VAR
VAR y : INT; END_VAR
y := GVL__XV;
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(external.errors.map((e) => e.message)).toEqual([
      "VAR_EXTERNAL 'GVL__XV' in program 'Main' names a variable of qualified-only global variable list 'GVL'; access it as GVL.xv instead",
    ]);
  });

  it("rejects bare internal names in pre-analysis bounds, STRUCT defaults and enum values", () => {
    const bound = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE Arr : ARRAY[0..GVL__K] OF INT; END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(bound.errors.map((e) => e.message)).toEqual([
      "The bounds of an ARRAY must be integer constants: 'GVL__K' is not a constant",
    ]);
    const def = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE S : STRUCT x : INT := GVL__K; END_STRUCT END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(def.errors.map((e) => e.message)).toEqual([
      "The default of STRUCT field 'S.x' must be a constant expression: 'GVL__K' is not a constant",
    ]);
    const en = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
TYPE E : INT (A := GVL__K); END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(en.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in enumeration 'E' must be a constant expression: 'GVL__K' is not a constant",
    ]);
  });

  it("allows local constants and STRUCT fields that shadow an internal list identifier", () => {
    const local = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL xv : INT := 3; END_VAR
PROGRAM Main
VAR CONSTANT GVL__XV : INT := 4;
    arr : ARRAY[0..GVL__XV] OF INT;
END_VAR
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(local.errors.map((e) => e.message)).toEqual([]);
    const inlineEnum = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL xv : INT := 3; END_VAR
PROGRAM Main
VAR
  CONSTANT GVL__XV : INT := 4;
  mode : (A := GVL__XV);
END_VAR
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(inlineEnum.errors.map((e) => e.message)).toEqual([]);
    const field = compile(
      `TYPE S : STRUCT
GVL__XV : INT := 2;
y : INT := GVL__XV;
END_STRUCT; END_TYPE
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(field.errors.map((e) => e.message)).toEqual([]);
  });

  it("allows POU members whose name shadows an internal list identifier inside METHODs", () => {
    const fb = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL xv : INT := 3; END_VAR
FUNCTION_BLOCK FB
VAR GVL__XV : INT := 7; END_VAR
METHOD M : INT
M := GVL__XV;
END_METHOD
END_FUNCTION_BLOCK
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(fb.errors.map((e) => e.message)).toEqual([]);
    const prog = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL xv : INT := 3; END_VAR
PROGRAM Main
VAR GVL__XV : INT := 7; END_VAR
METHOD M : INT
M := GVL__XV;
END_METHOD
END_PROGRAM
`,
      {
        fileName: "GVL.st",
        headerFileName: "generated.hpp",
        features: ["+named_global_lists", "+program_methods"],
      },
    );
    expect(prog.errors.map((e) => e.message)).toEqual([]);
  });

  it("rejects bare internal names in test-file bodies and bounds", () => {
    const source = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
PROGRAM Main VAR x : INT; END_VAR x := GVL.K; END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    const body = parseTestFile(
      `TEST 't'
VAR y : INT; END_VAR
y := GVL__K;
END_TEST`,
      "t.st",
    );
    expect(body.errors).toEqual([]);
    const analyzed = analyzeTestFile(
      body.testFile!,
      source.symbolTables!,
      source.ast,
      [],
    );
    expect(analyzed.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'GVL.K'",
    ]);
    const bound = parseTestFile(
      `TEST 't'
VAR a : ARRAY[0..GVL__K] OF INT; END_VAR
END_TEST`,
      "t.st",
    );
    expect(
      resolveTestFileArrayBounds(bound.testFile!, source.ast, [], {
        namedGlobalLists: true,
      }).map((d) => d.message),
    ).toEqual([
      "The bounds of an ARRAY must be integer constants: 'GVL__K' is not a constant",
    ]);
  });

  it("keeps the qualified-only hint for VAR_EXTERNAL and drops only same-file pragma warnings", () => {
    const ext = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL
xv : INT := 5;
END_VAR
PROGRAM Main
VAR_EXTERNAL xv : INT; END_VAR
VAR y : INT; END_VAR
y := xv;
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(ext.errors[0]?.message).toContain(
      "names a variable of qualified-only global variable list 'GVL'",
    );
    const warnings = compile(
      `{attribute 'qualified_only'}
PROGRAM Main END_PROGRAM`,
      {
        fileName: "main.st",
        headerFileName: "generated.hpp",
        ...ON,
        additionalSources: [
          {
            fileName: "lib.st",
            source: `{ attribute 'QUALIFIED_ONLY' }
VAR_GLOBAL
xv : INT := 3;
END_VAR`,
          },
        ],
      },
    );
    expect(warnings.warnings.map((w) => `${w.file}:${w.message}`)).toEqual([
      "main.st:Pragma ignored: {attribute 'qualified_only'}",
    ]);
  });

  it("passes the named_global_lists gate to test-file array bounds", () => {
    const source = compile(
      `{attribute 'qualified_only'}
VAR_GLOBAL CONSTANT K : INT := 5; END_VAR
PROGRAM Main VAR x : INT; END_VAR x := GVL.K; END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    const parsed = parseTestFile(
      `TEST 't'
VAR a : ARRAY[0..GVL.K] OF INT; END_VAR
END_TEST`,
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    const diagnostics = resolveTestFileArrayBounds(
      parsed.testFile!,
      source.ast,
      [],
      { namedGlobalLists: false },
    );
    expect(diagnostics.map((d) => d.message)).toEqual([
      "The bounds of an ARRAY must be integer constants: 'GVL.K' is not a constant",
    ]);
  });

  const METHOD_FB = `FUNCTION_BLOCK FB_Counter
VAR_INPUT start : INT; END_VAR
VAR_OUTPUT total : INT; END_VAR
METHOD PUBLIC Cyclic
total := total + 1;
END_METHOD
METHOD PUBLIC Add : INT
VAR_INPUT a : INT; b : INT; END_VAR
total := total + a * b;
Add := total;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Derived EXTENDS FB_Counter
END_FUNCTION_BLOCK
TYPE ST_Cell : STRUCT fb : FB_Counter; END_STRUCT END_TYPE
{attribute 'qualified_only'}
VAR_GLOBAL
fbStation : FB_Counter;
fbDerived : FB_Derived;
cell : ST_Cell;
units : ARRAY[0..2] OF FB_Counter;
END_VAR
`;
  const compileCall = (body: string, features = ["+named_global_lists"]) =>
    compile(
      `${METHOD_FB}PROGRAM Main
VAR x : INT; END_VAR
${body}
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", features },
    );

  it.each([
    ["GVL.fbStation.Cyclic();", "GVL__FBSTATION.CYCLIC()"],
    ["GVL.fbDerived.Cyclic();", "GVL__FBDERIVED.CYCLIC()"],
    ["x := GVL.fbStation.Add(2, 3);", "GVL__FBSTATION.ADD(2, 3)"],
    ["x := GVL.fbStation.Add(b := 3, a := 2);", "GVL__FBSTATION.ADD(2, 3)"],
    ["GVL.cell.fb.Cyclic();", "GVL__CELL.FB.CYCLIC()"],
    ["GVL.cell.fb(start := 1);", "GVL__CELL.FB.START = 1"],
    ["GVL.units[1].Cyclic();", ".CYCLIC()"],
    [
      "IF GVL.fbStation.Add(1, 1) > 0 THEN x := 1; END_IF;",
      "GVL__FBSTATION.ADD(1, 1)",
    ],
  ])("calls through a qualified-only member: %s", (body, cpp) => {
    const r = compileCall(body);
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain(cpp);
  });

  it("still checks the arguments of a call through a qualified-only member", () => {
    const r = compileCall(
      "x := GVL.fbStation.Add(GVL.fbStation.Add(1, 1), missing);",
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Undeclared variable 'missing'",
    ]);
  });

  it.each([
    ["fbStation.Cyclic();", "Undeclared variable 'fbStation'"],
    ["fbStation();", "Undeclared function 'fbStation'"],
    ["GVL__FBSTATION.Cyclic();", "Undeclared variable 'GVL.FBSTATION'"],
    [
      "GVL.nope.Cyclic();",
      "'NOPE' is not a variable of global variable list 'GVL'",
    ],
    [
      "GVL.fbStation.Nope();",
      "Function block 'FB_Counter' has no method 'NOPE'",
    ],
  ])("refuses with one error: %s", (body, message) => {
    const r = compileCall(body);
    expect(r.errors.map((e) => e.message)).toEqual([message]);
  });

  it("reports only the feature refusal for a method call with the GVL feature off", () => {
    const r = compileCall("GVL.fbStation.Cyclic();", []);
    expect(r.errors.map((e) => e.message)).toEqual([
      "Global variable list access 'GVL.fbStation' needs the feature named_global_lists",
    ]);
  });

  it("calls methods through a qualified-only member in a test file", () => {
    const source = compileCall("x := 1;");
    expect(source.errors).toEqual([]);
    const errorsOf = (body: string): string[] => {
      const parsed = parseTestFile(`TEST 't'\n${body}\nEND_TEST`, "t.st");
      expect(parsed.errors).toEqual([]);
      return analyzeTestFile(
        parsed.testFile!,
        source.symbolTables!,
        source.ast,
        resolveDialect({ features: ["+named_global_lists"] }),
      ).errors.map((e) => e.message);
    };
    expect(errorsOf("GVL.fbStation.Cyclic();")).toEqual([]);
    expect(errorsOf("GVL__FBSTATION.Cyclic();")).toEqual([
      "Undeclared variable 'GVL.FBSTATION'",
    ]);
  });

  const messages = (source: string, extra: object = {}) =>
    compile(source, {
      fileName: "GVL.st",
      headerFileName: "generated.hpp",
      ...ON,
      ...extra,
    }).errors.map((e) => e.message);
  const Q = "{attribute 'qualified_only'}\n";
  const MAIN = "\nPROGRAM Main\nVAR x : INT; END_VAR\nx := 1;\nEND_PROGRAM\n";

  it.each([
    ["an initial value", "v : INT := N + 1;"],
    ["an ARRAY bound", "a : ARRAY[1..N] OF INT;"],
    ["a STRING length", "s : STRING(N);"],
    ["the STRING length of an ARRAY element", "s : ARRAY[0..1] OF STRING(N);"],
    ["a subrange bound", "r : INT(0..N);"],
    ["an ARRAY initialiser", "a : ARRAY[0..1] OF INT := [N, N];"],
    ["the address of a variable", "n2 : INT; p : POINTER TO INT := ADR(n2);"],
    ["a STRUCT initialiser", "s : ST_A := (N := N);"],
  ])("lets a list name its own variables bare in %s", (_what, decl) => {
    const types = "TYPE ST_A : STRUCT N : INT; END_STRUCT END_TYPE\n";
    expect(
      messages(
        `${types}${Q}VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
${Q}VAR_GLOBAL
${decl}
END_VAR${MAIN}`,
      ),
    ).toEqual([]);
  });

  it.each([
    ["nested ARRAY bounds", "g : ARRAY[0..1] OF ARRAY[1..N] OF INT;"],
    ["nested STRING lengths", "g : ARRAY[0..1] OF ARRAY[0..1] OF STRING(N);"],
    ["an inline enumeration's value", "g : (A := N, B);"],
    ["a call through an instance", "f : FB_A; v : INT := f.Get();"],
    ["a subscript", "a : ARRAY[0..3] OF INT; v : INT := a[N];"],
    ["another constant's value", "v : ARRAY[0..GVL.M] OF INT;"],
  ])("also in %s, beside plain lists that share the name", (_what, decl) => {
    const list = `FUNCTION_BLOCK FB_A
METHOD PUBLIC Get : INT
Get := 1;
END_METHOD
END_FUNCTION_BLOCK
${Q}VAR_GLOBAL CONSTANT N : INT := 3; M : INT := N * 2; END_VAR
${Q}VAR_GLOBAL
${decl}
END_VAR${MAIN}`;
    const other = "VAR_GLOBAL CONSTANT N : INT := 1; END_VAR";
    expect(messages(list)).toEqual([]);
    expect(
      messages(list, {
        additionalSources: [
          { fileName: "A.st", source: other },
          { fileName: "B.st", source: other },
        ],
      }),
    ).toEqual([]);
  });

  it("needs no named_global_lists for a list's own bare names", () => {
    expect(
      messages(
        `${Q}VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
${Q}VAR_GLOBAL v : INT := N; a : ARRAY[1..N] OF INT; s : STRING(N); END_VAR${MAIN}`,
        { features: [] },
      ),
    ).toEqual([]);
  });

  it.each([
    ["the program", { fileName: "Main.st" }],
    ["a TYPE", { fileName: "E_A.st" }],
    [
      "another list's variable",
      {
        additionalSources: [
          { fileName: "B.st", source: "VAR_GLOBAL GVL : INT; END_VAR" },
        ],
      },
    ],
  ])("reads its own names when the list is named like %s", (_what, extra) => {
    const r = compile(
      `TYPE E_A : (X1, X2); END_TYPE
${Q}VAR_GLOBAL w : INT := 1; z : INT := w; END_VAR${MAIN}`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON, ...extra },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode + r.cppCode).toMatch(/__Z\b[^\n]*__W\b/);
  });

  it("folds a list's constant that names another in a STRUCT default", () => {
    const r = compile(
      `TYPE ST_A : STRUCT a : INT := GVL.M; END_STRUCT END_TYPE
${Q}VAR_GLOBAL CONSTANT N : INT := 3; M : INT := N * 2; END_VAR${MAIN}`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).not.toMatch(/\bN \*/);
  });

  it.each([
    ["", "m : E := Run;"],
    ["in an ARRAY", "m : ARRAY[0..1] OF E := [Run, Idle];"],
    ["in a STRUCT", "m : ST_E := (e := Run);"],
    ["qualified by an alias", "Mode : INT; m : E := Mode.Run;"],
  ])("prefers the value of the target's enumeration %s", (_what, decl) => {
    const r = compile(
      `TYPE E : (Idle, Run, Stop); END_TYPE
TYPE Mode : E; END_TYPE
TYPE ST_E : STRUCT e : E; END_STRUCT END_TYPE
${Q}VAR_GLOBAL
Run : E := Stop;
${decl}
END_VAR${MAIN}`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode + r.cppCode).toContain("E::RUN");
    expect(r.headerCode + r.cppCode).not.toMatch(/GVL__M\b[^\n]*GVL__RUN/);
  });

  it("folds a constant to the value it has at run time", () => {
    const r = compile(
      `TYPE E : (Idle := 1, Run := 3); END_TYPE
TYPE ST_K : STRUCT f : E := GVL.K; END_STRUCT END_TYPE
${Q}VAR_GLOBAL CONSTANT Run : INT := 7; K : E := Run; END_VAR
PROGRAM Main
VAR b : ARRAY[1..GVL.K] OF INT; s : ST_K; END_VAR
b[1] := 1;
END_PROGRAM
`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode).toContain("Array1D<IEC_INT, 1, 3>");
    expect(r.headerCode).not.toMatch(/\bF\b[^\n]*7/);
  });

  it.each([
    ["an ARRAY bound", "a : ARRAY[1..n] OF INT;"],
    ["a STRING length", "s : STRING(n);"],
    ["a subrange bound", "r : INT(0..n);"],
    ["an inline enumeration's value", "g : (AA := n, BB);"],
  ])(
    "refuses its own variable in %s, not reading another list's constant",
    (_what, decl) => {
      const errors = messages(
        `${Q}VAR_GLOBAL n : INT := 2; ${decl} END_VAR${MAIN}`,
        {
          additionalSources: [
            {
              fileName: "B.st",
              source: "VAR_GLOBAL CONSTANT n : INT := 9; END_VAR",
            },
          ],
        },
      );
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/'n'/i);
    },
  );

  it("folds a STRUCT default through its own list only", () => {
    const other = {
      additionalSources: [
        {
          fileName: "B.st",
          source: "VAR_GLOBAL CONSTANT n : INT := 4; END_VAR",
        },
      ],
    };
    const type = "TYPE ST_A : STRUCT f : INT := GVL.K; END_STRUCT END_TYPE\n";
    expect(
      messages(
        `${type}${Q}VAR_GLOBAL n : INT := 2; END_VAR
${Q}VAR_GLOBAL CONSTANT K : INT := n; END_VAR${MAIN}`,
        other,
      ),
    ).toEqual([
      "The default of STRUCT field 'ST_A.f' must be a constant expression: 'n' is a global variable, not a constant",
    ]);
    const bit = compile(
      `TYPE ST_B : STRUCT f : BOOL := GVL.K; END_STRUCT END_TYPE
${Q}VAR_GLOBAL CONSTANT n : INT := 3; K : BOOL := n.2; END_VAR${MAIN}`,
      { fileName: "GVL.st", headerFileName: "generated.hpp", ...ON, ...other },
    );
    expect(bit.errors.map((e) => e.message)).toEqual([]);
    expect(bit.headerCode).toMatch(/\bF\b[^\n]*false/i);
  });

  it.each([
    ["a FUNCTION", "v : INT := FE(Run);", "FE(E::RUN)"],
    ["a named FUNCTION", "v : INT := FE(e := Run);", "FE(E::RUN)"],
    ["a METHOD", "f : FB_A; v : INT := f.Get(Run);", ".GET(E::RUN)"],
    ["FB_init", "f : FB_A(c := Run);", "E::RUN"],
    ["SEL", "v : E := SEL(TRUE, Idle, Run);", "E::RUN"],
  ])("passes an enumeration value to %s", (_what, decl, cpp) => {
    const r = compile(
      `TYPE E : (Idle, Run, Stop); END_TYPE
FUNCTION FE : INT
VAR_INPUT e : E; END_VAR
FE := e;
END_FUNCTION
FUNCTION_BLOCK FB_A
VAR k : E; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; c : E; END_VAR
k := c;
END_METHOD
METHOD PUBLIC Get : INT
VAR_INPUT e : E; END_VAR
Get := e;
END_METHOD
END_FUNCTION_BLOCK
${Q}VAR_GLOBAL
Run : BOOL;
${_what === "a METHOD" ? decl.replace("FB_A;", "FB_A(c := Idle);") : decl}
END_VAR${MAIN}`,
      {
        fileName: "GVL.st",
        headerFileName: "generated.hpp",
        features: ["+named_global_lists", "+fb_init"],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.headerCode + r.cppCode).toContain(cpp);
    expect(r.headerCode + r.cppCode).not.toMatch(/[(, ]GVL__RUN[),]/);
  });

  it("calls the FUNCTION a variable of the list is named like", () => {
    expect(
      messages(
        `FUNCTION Scale : INT
VAR_INPUT a : INT; END_VAR
Scale := a * 2;
END_FUNCTION
${Q}VAR_GLOBAL Max : INT := 100; Scale : INT := 3; v : INT := MAX(1, 2); w : INT := Scale(4); END_VAR${MAIN}`,
      ),
    ).toEqual([]);
  });

  it("still refuses a constant as a repeat count", () => {
    expect(
      messages(
        `${Q}VAR_GLOBAL CONSTANT N : INT := 3; END_VAR
${Q}VAR_GLOBAL a : ARRAY[0..2] OF INT := [N(7)]; END_VAR${MAIN}`,
      ),
    ).toEqual(["Undeclared function 'N'"]);
  });

  it.each([
    ["a library STRUCT's field", "LSS", "(md := LRun, n := 4)"],
    ["a library ARRAY's element", "LARR", "[LRun, LIdle]"],
    ["a library enumeration by its namespace", "L1.LP", "LRun"],
    ["an alias of a library enumeration", "PA", "LRun"],
    ["an inherited field", "TT", "(md := LRun, m := 4)"],
  ])("folds and stores the enumeration value in %s", (_what, type, init) => {
    const lib = compileStlib(
      [
        {
          source: `TYPE LP : (LIdle := 1, LRun := 3); END_TYPE
TYPE LSS : STRUCT md : LP; n : INT; END_STRUCT END_TYPE
TYPE LARR : ARRAY[0..1] OF LP; END_TYPE`,
          fileName: "l1.st",
        },
      ],
      { name: "L1", version: "1.0.0", namespace: "strucpp", stNamespace: "L1", dependencies: [] },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `TYPE PA : LP; END_TYPE
TYPE T0 : STRUCT md : LP; END_STRUCT END_TYPE
TYPE TT EXTENDS T0 : STRUCT m : INT; END_STRUCT END_TYPE
TYPE SS : STRUCT f : ${type} := GVL.K; END_STRUCT END_TYPE
${Q}VAR_GLOBAL CONSTANT LRun : LP := LP.LIdle; K : ${type} := ${init}; END_VAR
PROGRAM Main
VAR s : SS; END_VAR
s.f := GVL.K;
END_PROGRAM
`,
      {
        fileName: "GVL.st",
        headerFileName: "generated.hpp",
        libraries: [lib.archive],
        features: [
          "+named_global_lists",
          "+library_namespaces",
          "+struct_extends",
        ],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    // The own variable is of the enumeration too: reading it would give 1 unnoticed
    const field = /^.*\bF\b.*$/m.exec(r.headerCode)?.[0] ?? "";
    expect(field).toMatch(/LRUN/);
    expect(field).not.toMatch(/GVL__LRUN|LIDLE.*LIDLE/);
  });

  it.each([
    ["through the list name", "GVL.f.Get(Run)"],
    ["with a named argument", "GVL.f.Get(e := Run)"],
    ["of a STRUCT's member", "GVL.h.f.Get(Run)"],
    ["of another list's block", "B.g.Get(Run)"],
  ])("passes an enumeration value to a METHOD %s", (_what, call) => {
    const r = compile(
      `TYPE E : (Idle := 1, Run := 3); END_TYPE
FUNCTION_BLOCK FM
METHOD PUBLIC Get : INT
VAR_INPUT e : E; END_VAR
Get := TO_INT(e);
END_METHOD
METHOD PUBLIC Num : INT
VAR_INPUT i : INT; END_VAR
Num := i;
END_METHOD
END_FUNCTION_BLOCK
TYPE ST_H : STRUCT f : FM; END_STRUCT END_TYPE
${Q}VAR_GLOBAL Run : INT := 7; f : FM; h : ST_H; v : INT := ${call}; w : INT := GVL.f.Num(Run); END_VAR${MAIN}`,
      {
        fileName: "GVL.st",
        headerFileName: "generated.hpp",
        ...ON,
        additionalSources: [
          { fileName: "B.st", source: "VAR_GLOBAL g : FM; END_VAR" },
        ],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const code = r.headerCode + r.cppCode;
    expect(code).toMatch(/GET\(E::RUN\)/);
    expect(code).toMatch(/NUM\(GVL__RUN/);
  });

  it("names a constant as written in a refusal", () => {
    expect(
      messages(
        `${Q}VAR_GLOBAL n1 : INT; a : ARRAY[0..n1] OF INT; s : STRING(n1); END_VAR${MAIN}`,
      ).filter((m) => m.includes("__") || m.includes("GVL.")),
    ).toEqual([]);
  });

  it("lets a FUNCTION_BLOCK call its own method named like an internal name", () => {
    expect(
      messages(
        `FUNCTION_BLOCK FB_A
VAR t : INT; END_VAR
METHOD PUBLIC GVL__FB : INT
GVL__FB := 1;
END_METHOD
METHOD PUBLIC Go : INT
Go := GVL__FB();
END_METHOD
END_FUNCTION_BLOCK
${Q}VAR_GLOBAL fb : FB_A; END_VAR${MAIN}`,
      ),
    ).toEqual([]);
  });

  it("keeps another list's qualified-only names out of a list's declarations", () => {
    expect(
      messages(`${Q}VAR_GLOBAL v : INT := M; END_VAR${MAIN}`, {
        additionalSources: [
          {
            fileName: "OTHER.st",
            source: `${Q}VAR_GLOBAL CONSTANT M : INT := 3; END_VAR`,
          },
        ],
      }),
    ).toEqual(["Undeclared variable 'M'"]);
  });

  it("reads an enumeration value, not the variable named like it or like its type", () => {
    const types = "TYPE Mode : (Idle, Run); END_TYPE\n";
    expect(
      messages(
        `${types}${Q}VAR_GLOBAL
Mode : Mode := Mode.Run;
Idle : Mode := Idle;
other : Mode := Mode.Idle;
END_VAR${MAIN}`,
      ),
    ).toEqual([]);
  });

  it("resolves a bare name to the plain list when a qualified-only list has it too", () => {
    const r = compile(
      `VAR_GLOBAL v : INT := 1; END_VAR
PROGRAM Main
VAR x : INT; END_VAR
x := v + PLAIN.v + GVL.v;
END_PROGRAM
`,
      {
        fileName: "PLAIN.st",
        headerFileName: "generated.hpp",
        ...ON,
        additionalSources: [
          {
            fileName: "GVL.st",
            source: `${Q}VAR_GLOBAL v : INT := 2; END_VAR`,
          },
        ],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    expect(r.cppCode).toContain("iec_add<DINT_t>({V, V}), GVL__V})");
  });

  it("still calls a name two plain lists declare ambiguous, naming only those", () => {
    const plain = "VAR_GLOBAL v : INT; END_VAR\n";
    expect(
      messages(`${plain}PROGRAM Main\nv := 1;\nEND_PROGRAM\n`, {
        fileName: "A.st",
        additionalSources: [
          { fileName: "B.st", source: plain },
          { fileName: "GVL.st", source: Q + plain },
        ],
      }),
    ).toEqual(["'v' is declared in lists A and B; qualify it as A.V or B.V"]);
  });

  it("reports a bare name only qualified-only lists declare as undeclared", () => {
    const list = `${Q}VAR_GLOBAL v : INT; END_VAR\n`;
    expect(
      messages(`${list}PROGRAM Main\nv := 1;\nEND_PROGRAM\n`, {
        additionalSources: [{ fileName: "B.st", source: list }],
      }),
    ).toEqual(["Undeclared variable 'v'"]);
  });

  it("lets VAR_EXTERNAL name the plain global a qualified-only list also declares", () => {
    expect(
      messages(
        `VAR_GLOBAL v : INT; END_VAR
PROGRAM Main
VAR_EXTERNAL v : INT; END_VAR
v := 1;
END_PROGRAM
`,
        {
          fileName: "PLAIN.st",
          additionalSources: [
            { fileName: "GVL.st", source: `${Q}VAR_GLOBAL v : INT; END_VAR` },
          ],
        },
      ),
    ).toEqual([]);
  });

  it("rejects a direct call through the internal name", () => {
    expect(
      messages(
        `FUNCTION_BLOCK FB_A END_FUNCTION_BLOCK
${Q}VAR_GLOBAL fb : FB_A; END_VAR
PROGRAM Main
GVL.fb();
GVL__FB();
END_PROGRAM
`,
      ),
    ).toEqual(["Undeclared function 'GVL.FB'"]);
  });
});
