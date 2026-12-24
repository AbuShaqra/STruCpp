// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Checks and messages: test-file FUNCTION argument names, FB_init callee
 * stores, POINTER TO a pointer alias, never-bound REFERENCE TO members read
 * at start-up, Table 35 messages, constant shifts, library pointer globals and
 * constants, refused NS.N bounds, unbound ARRAY[*] outputs and inherited
 * members named like a type.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import type { CompileOptions } from "../../src/types.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = ["+reference_to", "+ref_assign", "+library_namespaces"];

const MODES: Array<[string, Partial<CompileOptions>]> = [
  ["default", { features: FEATURES }],
  ["iec-3", { dialect: "iec-3", features: FEATURES }],
  ["--strict", { strict: true, features: FEATURES }],
];

function diagnostics(
  source: string,
  options: Partial<CompileOptions> = {},
  libraries: StlibArchive[] = [],
): { errors: string[]; warnings: string[] } {
  const r = compile(source, {
    features: FEATURES,
    ...options,
    libraries: [...BUNDLED, ...libraries],
  });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
  };
}

/** A library archive compiled from `source`, as a consumer loads it. */
function library(
  source: string,
  name: string,
  edit?: (archive: StlibArchive) => void,
): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name.toUpperCase(),
    dependencies: BUNDLED,
  });
  expect(r.errors).toEqual([]);
  const archive = JSON.parse(JSON.stringify(r.archive)) as StlibArchive;
  edit?.(archive);
  return loadStlibArchive(archive);
}

describe("a FUNCTION call in a test file with an unknown named argument", () => {
  it("names the parameter it does not have, as in a POU", () => {
    const src = compile(`FUNCTION F1 : INT
VAR_INPUT n : INT; END_VAR
F1 := n;
END_FUNCTION
PROGRAM P
END_PROGRAM
`);
    expect(src.errors).toEqual([]);
    const parsed = parseTestFile(
      "TEST 'c'\nVAR r : INT; END_VAR\nr := F1(qq := 2);\nr := F1(n := 2);\nASSERT_EQ(r, 2);\nEND_TEST\n",
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    expect(
      analyzeTestFile(parsed.testFile!, src.symbolTables!, src.ast).errors.map(
        (e) => `${e.line}: ${e.message}`,
      ),
    ).toEqual(["3: Function 'F1' has no parameter named 'QQ'"]);
  });
});

describe("a global reading a member of a global instance whose FB_init calls", () => {
  const source = (fbInit: string, method = ""): string => `FUNCTION_BLOCK FB_C
VAR_OUTPUT q : INT; END_VAR
q := 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A
VAR_OUTPUT m : INT := 1; END_VAR
VAR k : INT := 3; c : FB_C; END_VAR
METHOD Calc : INT
${method}
Calc := 2;
END_METHOD
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
${fbInit}
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  gv : INT := ga.m;
  ga : FB_A;
END_VAR
PROGRAM Main
VAR_EXTERNAL gv : INT; END_VAR
END_PROGRAM
`;
  const refusal =
    "The initial value of global 'gv' reads 'ga' before its FB_init runs (right after the globals created with it); assign 'gv' in a program instead";
  const options = { features: [...FEATURES, "+fb_init"] };

  it("follows an own METHOD and a member FB, which store no member read", () => {
    expect(diagnostics(source("k := Calc();\nc();"), options).errors).toEqual(
      [],
    );
  });

  it("still refuses one whose METHOD stores the member read", () => {
    expect(
      diagnostics(source("k := Calc();", "m := 7;"), options).errors,
    ).toEqual([refusal]);
  });

  it("still refuses an output of the member FB captured into it", () => {
    expect(diagnostics(source("c(q => m);"), options).errors).toEqual([
      refusal,
    ]);
  });

  it("still refuses a member FB that holds a pointer", () => {
    expect(
      diagnostics(
        source("c();").replace(
          "VAR_OUTPUT q : INT; END_VAR",
          "VAR_OUTPUT q : INT; END_VAR\nVAR p : POINTER TO INT; END_VAR",
        ),
        { features: [...FEATURES, "+fb_init", "+pointer_to"] },
      ).errors,
    ).toEqual([refusal]);
  });
});

describe("a POINTER TO a pointer alias", () => {
  const SOURCE = `TYPE PI : POINTER TO INT; END_TYPE
PROGRAM Main
VAR pp : POINTER TO PI; p : PI; q : PI; y : INT := 4; s : STRING; t : TIME; END_VAR
pp := ADR(p);
pp^ := ADR(y);
pp^ := q;
p := pp^;
y := pp^^;
pp^^ := 3;
END_PROGRAM
`;

  it("takes an address through the dereference", () => {
    expect(diagnostics(SOURCE)).toEqual({ errors: [], warnings: [] });
  });

  it("refuses a STRING or TIME stored into the alias, named by it", () => {
    expect(
      diagnostics(SOURCE.replace("pp^^ := 3;", "pp^ := s;\npp^ := t;\np := s;"))
        .errors,
    ).toEqual([
      "Cannot assign STRING to PI",
      "Cannot assign TIME to PI",
      "Cannot assign STRING to PI",
    ]);
  });
});

describe("a global initial value reading through a never-bound REFERENCE TO", () => {
  const SOURCE = `TYPE ST : STRUCT v : INT := 3; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO ST; END_VAR
END_FUNCTION_BLOCK
TYPE SR : STRUCT r : REFERENCE TO ST; END_STRUCT; END_TYPE
VAR_GLOBAL gfb : FB; gs : SR; gt : ST; gx : INT := gfb.r.v; gy : INT := gs.r.v; END_VAR
PROGRAM Main
VAR_EXTERNAL gx : INT; gy : INT; END_VAR
END_PROGRAM
`;
  const message = (g: string, path: string): string =>
    `The initial value of global '${g}' reads through the REFERENCE TO '${path}', which nothing binds before the globals are created: it faults at start-up; assign '${g}' in a program instead`;

  it("warns by default", () => {
    expect(diagnostics(SOURCE)).toEqual({
      errors: [],
      warnings: [message("gx", "gfb.r"), message("gy", "gs.r")],
    });
  });

  it.each(MODES.slice(1))("is an error under %s", (_, mode) => {
    const { errors } = diagnostics(SOURCE, mode);
    expect(errors).toContain(message("gx", "gfb.r"));
    expect(errors).toContain(message("gy", "gs.r"));
  });

  it("is silent where start-up code may bind it, and for a validity test", () => {
    const bound = SOURCE.replace(
      "PROGRAM Main",
      `FUNCTION Bind : INT
VAR_EXTERNAL gs : SR; gt : ST; END_VAR
gs.r REF= gt;
END_FUNCTION
VAR_GLOBAL gz : BOOL := __ISVALIDREF(gfb.r); END_VAR
PROGRAM Main`,
    );
    expect(
      diagnostics(bound, { features: [...FEATURES, "+vendor_operators"] })
        .warnings,
    ).toEqual([message("gx", "gfb.r")]);
  });
});

describe("date and time ADD, SUB, MUL and DIV with no Table 35 row", () => {
  it("names the rows the function has, once per call", () => {
    expect(
      diagnostics(`PROGRAM Main
VAR d1 : DATE; d2 : DATE; t : TIME; tod1 : TOD; dt1 : DT; END_VAR
d1 := ADD(d1, d2);
t := SUB(tod1, d1);
t := ADD(t, d1, d2);
dt1 := MUL(dt1, 2);
END_PROGRAM
`).errors,
    ).toEqual([
      "'ADD' has no IEC 61131-3 Table 35 row for DATE and DATE; with a date or time it takes TIME + TIME, TOD + TIME or DT + TIME (or their long forms)",
      "'SUB' has no IEC 61131-3 Table 35 row for TOD and DATE; with a date or time it takes TIME - TIME, DATE - DATE, TOD - TIME, TOD - TOD, DT - TIME or DT - DT (or their long forms)",
      "'ADD' has no IEC 61131-3 Table 35 row for 3 inputs; with a date or time it takes TIME + TIME, TOD + TIME or DT + TIME (or their long forms)",
      "'MUL' has no IEC 61131-3 Table 35 row for DT and INT; with a date or time it takes IN1 : TIME or LTIME and IN2 : a number",
    ]);
  });

  it("keeps the rows that exist", () => {
    expect(
      diagnostics(`PROGRAM Main
VAR d1 : DATE; t : TIME; tod1 : TOD; END_VAR
t := SUB(d1, d1);
tod1 := ADD(tod1, t);
t := MUL(t, 2);
END_PROGRAM
`),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe("untyped constant shifts", () => {
  it("into a bit string are silent, as the typed form", () => {
    expect(
      diagnostics(`PROGRAM Main
VAR w : WORD; b : BYTE; i : INT; END_VAR
w := SHL(16#8000, 1);
w := SHL(WORD#16#8000, 1);
b := SHL(16#80, 1);
b := SHL(BYTE#16#80, 1);
i := SHL(16#4000, 1);
END_PROGRAM
`).warnings,
    ).toEqual([
      "The constant expression is 32768, outside INT (-32768..32767): it wraps",
    ]);
  });

  it.each(MODES)("a non-negative one fits UDINT (%s)", (_, mode) => {
    expect(
      diagnostics(
        `PROGRAM Main
VAR ud : UDINT := SHL(1, 31); u2 : UDINT; END_VAR
u2 := SHL(1, 31);
END_PROGRAM
`,
        mode,
      ),
    ).toEqual({ errors: [], warnings: [] });
  });
});

describe("a library POINTER TO global", () => {
  const LIB = "VAR_GLOBAL LP : POINTER TO INT; LR : REFERENCE TO INT; END_VAR";
  const SOURCE = `PROGRAM Main
VAR v : INT := 6; END_VAR
LP := ADR(v);
LR REF= v;
END_PROGRAM
`;

  it("records its reference level in the manifest", () => {
    const lib = library(LIB, "lptr");
    expect(lib.manifest.globals?.map((g) => [g.name, g.referenceKind])).toEqual(
      [
        ["LP", "pointer_to"],
        ["LR", "reference_to"],
      ],
    );
  });

  it("is a pointer to consumers", () => {
    expect(diagnostics(SOURCE, {}, [library(LIB, "lptr")])).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it("is read as before from an archive that records no level", () => {
    const old = library(LIB, "lptr", (a) => {
      for (const g of a.manifest.globals ?? []) delete g.referenceKind;
    });
    expect(diagnostics(SOURCE, {}, [old]).errors).toEqual([
      "ADR gives a 64-bit address, which INT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT",
      "REF= requires a REF_TO or REFERENCE TO target; 'LR' is not a reference",
    ]);
  });
});

describe("a library constant in bounds", () => {
  it("wins over a FUNCTION of the same name", () => {
    const lib = library("VAR_GLOBAL CONSTANT NEG : INT := 4; END_VAR", "lneg");
    expect(
      diagnostics(
        `PROGRAM Main
VAR a : ARRAY[1..NEG] OF INT; END_VAR
END_PROGRAM
`,
        {},
        [lib],
      ),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("is the first library's, with a warning, when two declare it", () => {
    const a = library("VAR_GLOBAL CONSTANT KN : INT := 4; END_VAR", "lka");
    const b = library("VAR_GLOBAL CONSTANT KN : INT := 5; END_VAR", "lkb");
    expect(
      diagnostics(
        `PROGRAM Main
VAR a : ARRAY[1..KN] OF INT; END_VAR
END_PROGRAM
`,
        {},
        [a, b],
      ),
    ).toEqual({
      errors: [],
      warnings: [
        "'kn' is ambiguous: the libraries 'lka' and 'lkb' declare it, and the bare name takes the declaration of 'lka', the first loaded. Write LKA.KN or LKB.KN to choose one",
      ],
    });
  });

  it("refused as NS.N with no recorded value is reported once", () => {
    const stripped = library(
      "VAR_GLOBAL CONSTANT N : INT := 4; END_VAR",
      "lc",
      (a) => {
        for (const g of a.manifest.globals ?? []) delete g.value;
      },
    );
    const source = `PROGRAM P
VAR N : INT := 7; a : ARRAY[0..LC.N] OF INT; END_VAR
END_PROGRAM
`;
    expect(diagnostics(source, {}, [stripped]).errors).toEqual([
      "The bounds of an ARRAY must be integer constants: 'LC.N' is a library constant, which carries no value here",
    ]);
    expect(diagnostics(source, { features: [] }, [stripped]).errors).toEqual([
      "Qualifying 'N' by the namespace of library lc needs the feature library_namespaces",
    ]);
  });
});

describe("a FUNCTION call leaving a VAR_OUTPUT ARRAY[*] unbound", () => {
  const SOURCE = (calls: string): string => `FUNCTION FO : INT
VAR_INPUT k : BOOL; END_VAR
VAR_OUTPUT o : ARRAY[*] OF INT; END_VAR
o[0] := 1;
FO := 0;
END_FUNCTION
PROGRAM Main
VAR x : INT; b : BOOL; END_VAR
${calls}
END_PROGRAM
`;
  const message =
    "'FO' always stores into its VAR_OUTPUT ARRAY[*] 'o', which this call leaves unbound: the store faults at run time; bind it to an array with an output capture";

  it("warns with EN := TRUE and with positional arguments short of the output", () => {
    expect(
      diagnostics(SOURCE("x := FO(EN := TRUE, k := TRUE);\nx := FO(TRUE);"))
        .warnings,
    ).toEqual([message, message]);
  });

  it("is silent where EN may be FALSE", () => {
    expect(
      diagnostics(
        SOURCE(
          "x := FO(EN := b, k := TRUE);\nx := FO(EN := FALSE, k := TRUE);",
        ),
      ).warnings,
    ).toEqual([]);
  });

  it.each(MODES.slice(1))("is an error under %s", (_, mode) => {
    expect(diagnostics(SOURCE("x := FO(TRUE);"), mode).errors).toContain(
      message,
    );
  });
});

describe("an inherited member named like a type", () => {
  it("is the member in the derived FB", () => {
    expect(
      diagnostics(`TYPE LT2 : STRUCT a : INT := 7; END_STRUCT; END_TYPE
FUNCTION_BLOCK HOLD
VAR LT2 : LT2; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := LT2.a;
END_FUNCTION_BLOCK
FUNCTION_BLOCK HOLD2 EXTENDS HOLD
VAR_OUTPUT o2 : INT; END_VAR
o2 := LT2.a + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : HOLD2; END_VAR
h();
END_PROGRAM
`),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("is still refused where no base declares it", () => {
    expect(
      diagnostics(`TYPE LT2 : STRUCT a : INT := 7; END_STRUCT; END_TYPE
FUNCTION_BLOCK HOLD2
VAR_OUTPUT o2 : INT; END_VAR
o2 := LT2.a + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : HOLD2; END_VAR
h();
END_PROGRAM
`).errors,
    ).toEqual([
      "Cannot access members of type 'LT2' directly — declare a variable of type 'LT2' first.",
    ]);
  });
});

describe("review follow-ups", () => {
  const FBINIT = (fb: string): string => `${fb}
VAR_GLOBAL
  gv : INT := ga.m;
  ga : FB_A;
END_VAR
PROGRAM Main
VAR_EXTERNAL gv : INT; ga : FB_A; END_VAR
END_PROGRAM
`;
  const refusal =
    "The initial value of global 'gv' reads 'ga' before its FB_init runs (right after the globals created with it); assign 'gv' in a program instead";
  const fbInit = { features: [...FEATURES, "+fb_init"] };

  it("refuses a followed METHOD storing a PROPERTY or a global", () => {
    for (const store of ["P := 9;", "ga.m := 12;"]) {
      expect(
        diagnostics(
          FBINIT(`FUNCTION_BLOCK FB_A
VAR_OUTPUT m : INT := 1; END_VAR
PROPERTY P : INT
SET
m := P;
END_SET
END_PROPERTY
METHOD Set : INT
${store}
END_METHOD
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
Set();
END_METHOD
END_FUNCTION_BLOCK`),
          { features: [...FEATURES, "+fb_init", "+property"] },
        ).errors,
      ).toEqual([refusal]);
    }
  });

  it("refuses a member FB naming anything but its own variables", () => {
    expect(
      diagnostics(
        FBINIT(`FUNCTION_BLOCK FB_C
VAR_OUTPUT q : INT; END_VAR
ga.m := 9;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A
VAR_OUTPUT m : INT := 1; END_VAR
VAR c : FB_C; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
c();
END_METHOD
END_FUNCTION_BLOCK`),
        fbInit,
      ).errors,
    ).toContain(refusal);
  });

  it("reads no referent in SIZEOF", () => {
    expect(
      diagnostics(`FUNCTION_BLOCK FB_R
VAR_OUTPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FB_R; gv : UDINT := SIZEOF(gfb.r); END_VAR
PROGRAM Main
VAR_EXTERNAL gv : UDINT; END_VAR
END_PROGRAM
`),
    ).toEqual({ errors: [], warnings: [] });
  });

  it("checks a long date or time, and refuses a REAL or a BOOL, into `pp^` of a pointer alias", () => {
    const source = (v: string): string => `TYPE PI : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : PI; v : ${v}; pp : POINTER TO PI; END_VAR
pp := ADR(p);
pp^ := v;
END_PROGRAM
`;
    expect(diagnostics(source("LTIME")).errors).toEqual([
      "Cannot assign LTIME to INT",
    ]);
    expect(diagnostics(source("LDT")).errors).toEqual([
      "Cannot assign LDT to INT",
    ]);
    expect(diagnostics(source("REAL")).errors).toEqual([
      "A REAL is not an address; a POINTER TO takes ADR(...), another pointer or 0",
    ]);
    expect(
      diagnostics(source("BOOL"), { strict: true, features: FEATURES }).errors,
    ).toEqual([
      "A BOOL is not an address; a POINTER TO takes ADR(...), another pointer or 0",
    ]);
  });

  it("gives SUB of three TIMEs the errors it had, one Table 35 message none", () => {
    expect(
      diagnostics(`PROGRAM Main
VAR t : TIME; END_VAR
t := SUB(t, t, t);
END_PROGRAM
`).errors,
    ).toEqual([
      "Argument 'IN1' of 'SUB' expects ANY_NUM, got TIME",
      "Argument 'IN2' of 'SUB' expects ANY_NUM, got TIME",
      "'SUB' requires 2 argument(s), got 3",
    ]);
  });

  it("takes a constant shifted past every width as 0", () => {
    expect(
      diagnostics(`PROGRAM Main
VAR u : UDINT := SHL(1, 100); END_VAR
END_PROGRAM
`),
    ).toEqual({ errors: [], warnings: [] });
  });
});
