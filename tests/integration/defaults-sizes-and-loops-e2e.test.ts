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
    "kl := 0 TO u - u1",
  ];
  const ENDING = [
    "ku := 0 TO u - 1",
    "i := 0 TO u - 1",
    "l := 0 TO ul - 1",
    "l := 0 TO i - ud - 1",
    "d := 0 TO MAX(ud, 1) - 1",
    "kd := 1 TO ud",
    "kd := 0 TO u - u1",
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

describe("a bit or an element of a field in a STRUCT default", () => {
  const CONSTANTS =
    "VAR_GLOBAL CONSTANT KB : INT := 1; KV : INT := 2; K20 : INT := 20; KA : ARRAY[0..1] OF INT := [1, 2]; END_VAR\n";
  const TYPES = `TYPE E : (ea, eb); T : STRUCT x : INT; n : ARRAY[0..1] OF WORD := [5, 6]; END_STRUCT;
S : STRUCT n : INT := 2; a : BOOL := n.KB; b : BOOL := KV.KB; t : T; c : BOOL := t.n[KB].KB; d : WORD := t.n[KB - 1];
e : E := eb; m : ARRAY[0..1, 1..2] OF INT := [1, 2, 3, 4]; f : INT := m[KB, 2]; g : INT := m[eb, 1]; h : INT := m[e, 1];
i : T := (x := m[KB, 1]); j : ARRAY[0..1] OF T := [(x := n)]; END_STRUCT; END_TYPE\n`;
  const SOURCE = main(
    "v : S; r : ARRAY[0..8] OF INT;",
    `r[0] := BOOL_TO_INT(v.a); r[1] := BOOL_TO_INT(v.b); r[2] := BOOL_TO_INT(v.c); r[3] := WORD_TO_INT(v.d);
r[4] := v.f; r[5] := v.g; r[6] := v.h; r[7] := v.i.x; r[8] := v.j[0].x;`,
  );

  it.skipIf(!hasGpp).each(VENDOR)(
    "takes constants and enumeration values (%s)",
    (_s, o) => {
      expect(run(CONSTANTS + TYPES + SOURCE, o)).toBe("1 1 1 5 4 3 3 3 2");
    },
  );

  it.skipIf(!hasGpp)("also in a library", () => {
    expect(run(SOURCE, { libraries: [library(CONSTANTS + TYPES)] })).toBe(
      "1 1 1 5 4 3 3 3 2",
    );
  });

  const refused = (field: string, options: Options): string[] =>
    errorsOf(
      `${CONSTANTS}TYPE A2 : ARRAY[0..1] OF INT; T : STRUCT n : A2; END_STRUCT;
S : STRUCT n : INT; q : REAL; a : A2; m : ARRAY[0..1, 1..2] OF INT; t : ARRAY[0..1] OF T; z : ${field}; END_STRUCT; END_TYPE\n` +
        main("v : S;", ""),
      options,
    );

  it.each(VENDOR)("is refused past the bounds (%s)", (_s, o) => {
    const at = (path: string, index: number, bounds: string): string[] => [
      `The default of STRUCT field 'S.z' reads '${path}' at index ${index}, outside ${bounds}`,
    ];
    expect(refused("INT := a[7]", o)).toEqual(at("a", 7, "0..1"));
    expect(refused("INT := a[-1] + 1", o)).toEqual(at("a", -1, "0..1"));
    expect(refused("INT := a[K20]", o)).toEqual(at("a", 20, "0..1"));
    expect(refused("INT := m[1, 0]", o)).toEqual(at("m", 0, "1..2"));
    expect(refused("INT := t[1].n[2]", o)).toEqual(at("t[...].n", 2, "0..1"));
    expect(refused("ARRAY[0..1] OF INT := [a[1], a[2]]", o)).toEqual(
      at("a", 2, "0..1"),
    );
    expect(refused("INT := KA[2]", o)).toEqual(at("KA", 2, "0..1"));
    const bit = "Bit index 20 is out of range for type INT (0..15)";
    for (const path of ["n.20", "n.K20", "a[1].K20", "KV.20", "KV.K20"]) {
      expect([path, refused(`BOOL := ${path}`, o)]).toEqual([path, [bit]]);
    }
    expect(refused("INT := a[q]", o)).toEqual([
      "Array index must be an integer, got REAL",
    ]);
  });
});

describe("a ULINT divided by an expression of signed constants", () => {
  const SOURCE =
    "VAR_GLOBAL CONSTANT KI : INT := 10; KN : INT := -10; KD : DINT := 2000000000; END_VAR\n" +
    `PROGRAM Main VAR CONSTANT LI : INT := 5; END_VAR
VAR c : ULINT := 10000000000000000000; r : ARRAY[0..4] OF ULINT; END_VAR
r[0] := c / (KI * 2); r[1] := c / (KI + LI); r[2] := c / -KN; r[3] := c MOD (KI * 2 - 3); r[4] := DIV(c, KI * 2);
END_PROGRAM`;

  it("is divided as LINT in the TwinCAT set, as TwinCAT does", () => {
    expect(warningsOf(SOURCE, TC)).toHaveLength(5);
  });

  it.skipIf(!hasGpp).each(EVERY.filter(([, o]) => o !== TC))(
    "is divided by value (%s)",
    (_s, o) => {
      expect(warningsOf(SOURCE, o)).toEqual([]);
      expect(run(SOURCE, o)).toBe(
        "500000000000000000 666666666666666666 1000000000000000000 14 500000000000000000",
      );
    },
  );

  it("is told where the divisor is negative or leaves its type", () => {
    for (const divisor of ["(KN + 5)", "(KD * 2)", "(KI * i)"]) {
      const warnings = warningsOf(
        SOURCE.replace("r : ARRAY", "i : INT; r : ARRAY").replace(
          "(KI * 2);",
          `${divisor};`,
        ),
        DEFAULT,
      );
      expect([divisor, warnings]).toEqual([
        divisor,
        [
          `'/' mixes unsigned ULINT and signed ${divisor.includes("KD") ? "DINT" : "INT"}: the result is a LINT; convert one of them`,
        ],
      ]);
    }
  });
});

describe("a list with a constant its element type does not hold as written", () => {
  it.skipIf(!hasGpp).each(EVERY)("wraps it in every place (%s)", (_s, o) => {
    expect(
      run(
        `TYPE A2 : ARRAY[0..1] OF INT; T : STRUCT a : A2 := [16#FFFF, 1]; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT gi : INT := 3; END_VAR VAR_GLOBAL g : ARRAY[0..1] OF INT := [gi, 16#FFFF]; END_VAR
FUNCTION F : INT VAR_INPUT i : INT; END_VAR VAR a : A2 := [i, 16#FFFE]; END_VAR F := a[1]; END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT i : INT; END_VAR VAR a : A2 := [i, 16#FFFD]; END_VAR
METHOD PUBLIC M : INT VAR a1 : A2 := [i, 16#FFFC]; END_VAR M := a1[1] + a[1]; END_METHOD END_FUNCTION_BLOCK\n` +
          main(
            `i : INT := 4; f1 : B; b : ARRAY[0..2] OF INT := [i, 2(16#FFFF)]; c : ARRAY[0..1, 0..1] OF INT := [i, 16#FFFF, 1, 2];
t : T := (a := [i, 16#FFFB]); d : ARRAY[0..1] OF DINT := [1, 16#FFFFFFFF]; e : ARRAY[0..1] OF LINT := [i, 16#FFFFFFFFFFFFFFFF]; r : ARRAY[0..7] OF LINT;`,
            "r[0] := g[1]; r[1] := F(1); r[2] := f1.M(); r[3] := b[2]; r[4] := c[0, 1]; r[5] := t.a[1]; r[6] := d[1]; r[7] := e[1];",
          ),
        o,
      ),
    ).toBe("-1 -2 -7 -1 -1 -5 -1 -1");
  });

  it.skipIf(!hasGpp)(
    "beside a REAL, in a STRUCT field and rounded in a REAL list",
    () => {
      expect(
        run(
          `TYPE S : STRUCT i : INT := 3; a : ARRAY[0..1] OF INT := [i, 16#FFFF]; END_STRUCT; END_TYPE\n` +
            main(
              "v : S; x : REAL := 1.5; a : ARRAY[0..1] OF INT := [2.7, 16#FFFF]; b : ARRAY[0..1] OF REAL := [x, 16777217]; r : ARRAY[0..4] OF LINT;",
              "r[0] := v.a[0]; r[1] := v.a[1]; r[2] := a[0]; r[3] := a[1]; r[4] := REAL_TO_LINT(b[1]);",
            ),
        ),
      ).toBe("3 -1 2 -1 16777216");
    },
  );

  it.skipIf(!hasGpp).each(VENDOR)("also in a statement (%s)", (_s, o) => {
    expect(
      run(
        "FUNCTION F : INT VAR_INPUT a : ARRAY[0..1] OF INT; END_VAR F := a[1]; END_FUNCTION\n" +
          main(
            "i : INT; a : ARRAY[0..1] OF INT; r : ARRAY[0..1] OF INT;",
            "a := [i, 16#FFFF]; r[0] := a[1]; r[1] := F([i, 16#FFFE]);",
          ),
        o,
      ),
    ).toBe("-1 -2");
  });
});

describe("a library TYPE's default that names a constant given a REAL call", () => {
  const TYPES = `VAR_GLOBAL CONSTANT K : INT := SQRT(7.0); KM : DINT := -SQRT(7.0); KB : BYTE := SQRT(7.0); KS : SINT := EXP(12.0); END_VAR
TYPE D : LREAL := K; DM : LREAL := KM; DB : LREAL := KB; DS : LREAL := KS; DH : LREAL := K / 2; DT1 : INT := LREAL_TRUNC_INT(LREAL#2.7); S : STRUCT a : LREAL := K; END_STRUCT; END_TYPE\n`;
  const SOURCE = main(
    "a : D; b : DM; c : DB; d : DS; e : DH; f : DT1; s : S; r : ARRAY[0..6] OF LREAL;",
    "r[0] := a; r[1] := b; r[2] := c; r[3] := d; r[4] := e; r[5] := f; r[6] := s.a;",
  );
  const EXPECTED = "2 -2 2 127 1 2 2";

  it.skipIf(!hasGpp)("is cut as a store cuts it", () => {
    expect(run(SOURCE, { libraries: [library(TYPES)] })).toBe(EXPECTED);
    expect(run(TYPES + SOURCE)).toBe(EXPECTED);
  });
});

describe("the debug table of a program with large ARRAYs", () => {
  const configuration = (
    globals: string,
    externals: string,
    vars = "x : INT;",
  ): string =>
    `CONFIGURATION C ${globals}
RESOURCE R1 ON PLC TASK t(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH t : Main; END_RESOURCE END_CONFIGURATION
TYPE Pair : STRUCT a : INT; b : BOOL; END_STRUCT; Row : ARRAY[0..999] OF Pair; Ptr : STRUCT p : REF_TO INT; END_STRUCT; END_TYPE
PROGRAM Main ${externals} VAR ${vars} END_VAR ; END_PROGRAM`;
  const paths = (result: ReturnType<typeof compile>): string[] =>
    (result.debugMap?.leaves ?? []).map((l) => l.path);
  const messages = (result: ReturnType<typeof compile>): string[] =>
    result.warnings.map((w) => w.message);

  it("leaves out an ARRAY of more than 250000 values, with a warning", () => {
    const result = compile(
      configuration(
        "VAR_GLOBAL big : ARRAY[1..100000000] OF BYTE; ok : INT; END_VAR",
        "",
        "rows : ARRAY[1..200, 1..2] OF Row; few : ARRAY[1..2, 0..1] OF Pair; refs : ARRAY[1..100000000] OF Ptr;",
      ),
    );
    expect(result.errors).toEqual([]);
    expect(paths(result)).toEqual([
      "OK",
      ...["[1][0]", "[1][1]", "[2][0]", "[2][1]"].flatMap((i) => [
        `P1.FEW${i}.A`,
        `P1.FEW${i}.B`,
      ]),
    ]);
    const limit = "an ARRAY lists for the debugger.";
    const told = messages(result);
    expect(told).toHaveLength(3);
    expect(told[0]).toMatch(/^big is not debuggable: /i);
    expect(told[0]).toContain(
      `its 100000000 values are more than the 250000 ${limit}`,
    );
    expect(told[1]).toContain(
      `its 800000 values are more than the 250000 ${limit}`,
    );
    expect(told[2]).toMatch(/refs\[\*\]\.p is not debuggable: a REF_TO/i);
  }, 30_000);

  it("says that a RETAIN ARRAY past the table is not kept", () => {
    const result = compile(
      configuration(
        "VAR_GLOBAL RETAIN big : ARRAY[1..3000000] OF BYTE; kept : INT; END_VAR",
        "",
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.debugMap?.retainVars?.map((v) => v.path)).toEqual(["KEPT"]);
    expect(messages(result).join("\n")).toContain(
      "its 3000000 values do not fit the debug table, which holds 2040000. RETAIN does not keep it.",
    );
  }, 30_000);
});

describe("variables that are too large together", () => {
  const big = "ARRAY[1..1500000000] OF BYTE";
  const past = (name: string, size = "3.0"): string[] => [
    `'${name}' does not fit: the variables of all programs and the globals take ${size} GB, and may take 2.1 GB at most together`,
  ];
  const instances = (programs: string): string =>
    `CONFIGURATION C RESOURCE R1 ON PLC TASK t(INTERVAL := T#10ms, PRIORITY := 1); ${programs} END_RESOURCE END_CONFIGURATION
PROGRAM Main VAR a : ${big}; END_VAR a[1] := 1; END_PROGRAM
PROGRAM Other VAR b : ${big}; END_VAR b[1] := 1; END_PROGRAM`;

  it.each(EVERY)("are refused at the first that does not fit (%s)", (_s, o) => {
    expect(errorsOf(main(`a : ${big}; b : ${big};`, ";"), o)).toEqual(
      past("b"),
    );
    expect(
      errorsOf(
        `VAR_GLOBAL g : ${big}; END_VAR\n${main(`a : ${big};`, ";")}`,
        o,
      ),
    ).toEqual(past("a"));
    expect(
      errorsOf(
        `FUNCTION_BLOCK F VAR s : ${big}; END_VAR END_FUNCTION_BLOCK\n` +
          main("x, y : F;", ";"),
        o,
      ),
    ).toEqual(past("y"));
    expect(
      errorsOf(
        instances("PROGRAM P1 WITH t : Main; PROGRAM P2 WITH t : Main;"),
        o,
      ),
    ).toEqual(past("a"));
  });

  it("are counted for the instances of the CONFIGURATION, and a VAR_STAT once", () => {
    expect(errorsOf(instances("PROGRAM P1 WITH t : Main;"))).toEqual([]);
    const stat = (size: number): string =>
      `FUNCTION_BLOCK F VAR_STAT s : ARRAY[1..${size}] OF BYTE; END_VAR END_FUNCTION_BLOCK\n` +
      main("a : ARRAY[1..1000000000] OF BYTE; x, y : F;", ";");
    expect(errorsOf(stat(900000000), TC)).toEqual([]);
    expect(errorsOf(stat(1200000000), TC)).toEqual(past("a", "2.2"));
  });
});
