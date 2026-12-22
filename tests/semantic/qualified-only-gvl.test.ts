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
      expect(r.errors.map((e) => e.message), member).toEqual([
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
});
