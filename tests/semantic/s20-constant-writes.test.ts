// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 96: no write reaches a constant, in every mode.
 *
 * - A VAR_EXTERNAL that names a VAR_GLOBAL CONSTANT must be declared
 *   VAR_EXTERNAL CONSTANT, even when it is only read.
 * - ADR(), REF_LINK() and REF() of a constant (a VAR CONSTANT, a VAR_GLOBAL
 *   or VAR_EXTERNAL CONSTANT, a library's constant), or of an element or
 *   member of one, are refused, except ADR(constant) passed directly to a
 *   read-only memory built-in operand (MEMCPY SRC, MEMMOVE SRCADDR, MEMCMP
 *   PBUF1/PBUF2) under memory_builtins.
 * - A library's constant is written by no assignment, `=>`, FOR, REF= or
 *   VAR_IN_OUT, as a source constant is not; a METHOD, ACTION or PROPERTY
 *   body and a FOR loop variable are checked as a POU body is.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import type { CompileOptions } from "../../src/types.js";

const MODES: ReadonlyArray<[string, Partial<CompileOptions>]> = [
  ["default", {}],
  ["strict", { strict: true }],
  ["iec-3", { dialect: "iec-3" }],
];

const GLOBALS = `TYPE S : STRUCT m : INT; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT
  gc : INT := 5;
  garr : ARRAY[1..3] OF INT := [1, 2, 3];
  gs : S := (m := 1);
END_VAR
VAR_GLOBAL gv : INT; END_VAR
`;

const LIB = `TYPE LS : STRUCT m : INT; END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT
  LK : INT := 7;
  LA : ARRAY[0..1] OF INT := [1, 2];
  LSC : LS := (m := 1);
END_VAR
VAR_GLOBAL LV : INT; END_VAR
FUNCTION LF : INT
LF := LK;
END_FUNCTION`;

let archive: StlibArchive | undefined;
const library = (): StlibArchive => {
  if (archive === undefined) {
    const lib = compileStlib([{ source: LIB, fileName: "lib.st" }], {
      name: "s20-96-lib",
      version: "1.0.0",
      namespace: "strucpp",
    });
    expect(lib.errors).toEqual([]);
    archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
  }
  return archive;
};

/** `line:col message` of each error of `source` under `options`. */
function errors(
  source: string,
  options: Partial<CompileOptions> = {},
): string[] {
  return compile(source, options).errors.map(
    (e) => `${e.line}:${e.column} ${e.message}`,
  );
}

/** The error messages of `source` (with GLOBALS and the library) under `options`. */
function messages(
  source: string,
  options: Partial<CompileOptions> = {},
): string[] {
  return compile(GLOBALS + source, {
    libraries: [library()],
    ...options,
  }).errors.map((e) => e.message);
}

const EXTERNAL = (name: string): string =>
  `VAR_EXTERNAL '${name}' names the VAR_GLOBAL CONSTANT '${name}': declare it VAR_EXTERNAL CONSTANT`;
const ADDRESS = (what: string, name: string): string =>
  `${what} cannot take the constant '${name}': a write through the address would change it`;
const ASSIGN = (name: string): string =>
  `Cannot assign to CONSTANT variable '${name}'`;

const CFG = (globals: string, resource = ""): string => `CONFIGURATION C
${globals}
RESOURCE R ON PLC
${resource}
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH t : MAIN;
END_RESOURCE
END_CONFIGURATION`;

describe("S20 item 96: a VAR_EXTERNAL of a VAR_GLOBAL CONSTANT", () => {
  it.each(MODES)(
    "is refused without CONSTANT in every POU, also when only read (%s)",
    (_m, o) => {
      expect(
        errors(
          `VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
FUNCTION_BLOCK FB
VAR_EXTERNAL gc : INT; END_VAR
VAR x : INT; END_VAR
x := gc;
END_FUNCTION_BLOCK
FUNCTION FN : INT
VAR_EXTERNAL gc : INT; END_VAR
FN := gc;
END_FUNCTION
PROGRAM MAIN
VAR_EXTERNAL gc : INT; END_VAR
VAR f : FB; y : INT; END_VAR
f();
y := FN() + gc;
END_PROGRAM`,
          o,
        ).sort(),
      ).toEqual([
        `12:14 ${EXTERNAL("gc")}`,
        `3:14 ${EXTERNAL("gc")}`,
        `8:14 ${EXTERNAL("gc")}`,
      ]);
    },
  );

  it("is refused for a write too, at the declaration (it was undefined behaviour)", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
FUNCTION_BLOCK FB
VAR_EXTERNAL gc : INT; END_VAR
gc := 3;
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; END_VAR f(); END_PROGRAM`),
    ).toEqual([`3:14 ${EXTERNAL("gc")}`]);
  });

  it.each(MODES)(
    "covers CONFIGURATION and RESOURCE constants (%s)",
    (_m, o) => {
      expect(
        errors(
          `PROGRAM MAIN
VAR_EXTERNAL cc : INT; rc : INT; END_VAR
VAR x : INT; END_VAR
x := cc + rc;
END_PROGRAM
${CFG("VAR_GLOBAL CONSTANT cc : INT := 3; END_VAR", "VAR_GLOBAL CONSTANT rc : INT := 4; END_VAR")}`,
          o,
        ),
      ).toEqual([`2:14 ${EXTERNAL("cc")}`, `2:24 ${EXTERNAL("rc")}`]);
    },
  );

  it("covers a constant of a named global list", () => {
    expect(
      errors(
        `PROGRAM MAIN
VAR_EXTERNAL k : INT; END_VAR
VAR x : INT; END_VAR
x := k;
END_PROGRAM`,
        {
          fileName: "main.st",
          features: ["+named_global_lists"],
          additionalSources: [
            {
              source: "VAR_GLOBAL CONSTANT k : INT := 7; END_VAR",
              fileName: "GVL_A.st",
            },
          ],
        },
      ),
    ).toEqual([`2:14 ${EXTERNAL("k")}`]);
  });

  it.each(MODES)("accepts VAR_EXTERNAL CONSTANT and reads it (%s)", (_m, o) => {
    expect(
      errors(
        `VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
FUNCTION_BLOCK FB
VAR_EXTERNAL CONSTANT gc : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := gc * 2;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR_EXTERNAL CONSTANT cc : INT; END_VAR
VAR f : FB; y : INT; END_VAR
f();
y := f.o + cc;
END_PROGRAM
${CFG("VAR_GLOBAL CONSTANT cc : INT := 3; END_VAR")}`,
        o,
      ),
    ).toEqual([]);
  });

  it("keeps VAR_EXTERNAL CONSTANT of a variable global: read accepted, write refused", () => {
    expect(
      errors(`VAR_GLOBAL gv : INT; END_VAR
PROGRAM MAIN
VAR_EXTERNAL CONSTANT gv : INT; END_VAR
VAR x : INT; END_VAR
x := gv;
END_PROGRAM`),
    ).toEqual([]);
    expect(
      errors(`VAR_GLOBAL gv : INT; END_VAR
PROGRAM MAIN
VAR_EXTERNAL CONSTANT gv : INT; END_VAR
gv := 1;
END_PROGRAM`),
    ).toEqual([`4:1 ${ASSIGN("gv")}`]);
  });

  it("accepts a VAR_EXTERNAL of a library global, constant declared CONSTANT", () => {
    expect(
      messages(`PROGRAM MAIN
VAR_EXTERNAL CONSTANT LK : INT; END_VAR
VAR x : INT; END_VAR
x := LK;
END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("S20 item 96: the address of a constant", () => {
  it.each([MODES[0]!, MODES[1]!])(
    "refuses ADR of every kind of constant (%s)",
    (_m, o) => {
      const body = (stmt: string, decls = ""): string =>
        `PROGRAM MAIN
VAR p : POINTER TO INT; END_VAR
${decls}
${stmt}
END_PROGRAM`;
      expect(messages(body("p := ADR(gc);"), o)).toEqual([
        ADDRESS("ADR()", "gc"),
      ]);
      expect(messages(body("p := ADR(garr[2]);"), o)).toEqual([
        ADDRESS("ADR()", "garr"),
      ]);
      expect(messages(body("p := ADR(gs.m);"), o)).toEqual([
        ADDRESS("ADR()", "gs"),
      ]);
      expect(
        messages(
          body("p := ADR(kc);", "VAR CONSTANT kc : INT := 1; END_VAR"),
          o,
        ),
      ).toEqual([ADDRESS("ADR()", "kc")]);
      expect(
        messages(
          body("p := ADR(gc);", "VAR_EXTERNAL CONSTANT gc : INT; END_VAR"),
          o,
        ),
      ).toEqual([ADDRESS("ADR()", "gc")]);
      expect(messages(body("p := ADR(LK);"), o)).toEqual([
        ADDRESS("ADR()", "LK"),
      ]);
      expect(messages(body("p := ADR(LA[1]);"), o)).toEqual([
        ADDRESS("ADR()", "LA"),
      ]);
      expect(messages(body("p := ADR(LSC.m);"), o)).toEqual([
        ADDRESS("ADR()", "LSC"),
      ]);
      // ADR in an expression, and MEMCPY's destination
      expect(
        messages(body("lw := ADR(gc) + 2;", "VAR lw : LWORD; END_VAR"), o),
      ).toEqual([ADDRESS("ADR()", "gc")]);
      expect(messages(body("MEMCPY(ADR(gc), ADR(gv), 2);"), o)).toEqual([
        ADDRESS("ADR()", "gc"),
      ]);
    },
  );

  it("refuses ADR of an FB's VAR CONSTANT, also as THIS^.member", () => {
    expect(
      messages(
        `FUNCTION_BLOCK FB
VAR CONSTANT kc : INT := 1; END_VAR
VAR p : POINTER TO INT; END_VAR
p := ADR(kc);
p := ADR(THIS^.kc);
END_FUNCTION_BLOCK
PROGRAM MAIN END_PROGRAM`,
        { features: ["+self_caret"] },
      ),
    ).toEqual([ADDRESS("ADR()", "kc"), ADDRESS("ADR()", "THIS^.kc")]);
  });

  it("refuses REF() and REF_LINK() of a constant", () => {
    expect(
      messages(`PROGRAM MAIN
VAR r : REF_TO INT; END_VAR
r := REF(gc);
r := REF(gs.m);
r := REF(LK);
r := REF_LINK(gc);
END_PROGRAM`),
    ).toEqual([
      ADDRESS("REF()", "gc"),
      ADDRESS("REF()", "gs"),
      ADDRESS("REF()", "LK"),
      ADDRESS("REF_LINK()", "gc"),
    ]);
  });

  it("refuses the address of a constant in an initial value", () => {
    expect(
      messages(`PROGRAM MAIN
VAR p : POINTER TO INT := ADR(gc); END_VAR
END_PROGRAM`),
    ).toEqual([ADDRESS("ADR()", "gc")]);
    expect(
      messages(`VAR_GLOBAL gp : POINTER TO INT := ADR(gc); gr : REF_TO INT := REF(LK); END_VAR
PROGRAM MAIN END_PROGRAM`),
    ).toEqual([ADDRESS("ADR()", "gc"), ADDRESS("REF()", "LK")]);
    expect(
      errors(`PROGRAM MAIN END_PROGRAM
${CFG(`VAR_GLOBAL CONSTANT cc : INT := 3; END_VAR
VAR_GLOBAL q : POINTER TO INT := ADR(cc); r : REF_TO INT := REF(cc); END_VAR`)}`),
    ).toEqual([
      `4:38 ${ADDRESS("ADR()", "cc")}`,
      `4:65 ${ADDRESS("REF()", "cc")}`,
    ]);
    // A REFERENCE TO bound to a constant keeps its one message
    expect(
      messages(`PROGRAM MAIN
VAR r : REFERENCE TO INT REF= gc; END_VAR
END_PROGRAM`),
    ).toEqual(["REFERENCE TO 'r' cannot be bound to the constant 'gc'"]);
  });

  it.each(MODES)("refuses REF() of a constant under %s", (_m, o) => {
    expect(
      errors(
        `VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
PROGRAM MAIN
VAR r : REF_TO INT; END_VAR
r := REF(gc);
END_PROGRAM`,
        o,
      ),
    ).toEqual([`4:10 ${ADDRESS("REF()", "gc")}`]);
  });

  it("accepts the address of a variable, of what a constant pointer points to, and SIZEOF of a constant", () => {
    expect(
      messages(`PROGRAM MAIN
VAR CONSTANT kp : POINTER TO INT := ADR(gv); END_VAR
VAR p : POINTER TO INT; n : UDINT; y : INT; r : REF_TO INT; END_VAR
p := ADR(gv);
p := ADR(kp^);
r := REF(LV);
n := SIZEOF(gc) + SIZEOF(garr[1]);
y := gc * 2 + garr[2] + gs.m + LK + LA[1] + LSC.m;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("accepts the address of a local that hides a constant", () => {
    expect(
      messages(`PROGRAM MAIN
VAR gc : INT; p : POINTER TO INT; END_VAR
p := ADR(gc);
gc := 1;
FOR gc := 1 TO 2 DO p := 0; END_FOR;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("keeps the in-out and ANY refusals of a constant", () => {
    expect(
      messages(`FUNCTION F : INT VAR_IN_OUT x : INT; END_VAR x := 1; F := 1; END_FUNCTION
FUNCTION FA : INT VAR_INPUT v : ANY; END_VAR FA := 1; END_FUNCTION
PROGRAM MAIN
VAR y : INT; END_VAR
y := F(gc) + F(garr[1]) + FA(gc);
END_PROGRAM`),
    ).toEqual([
      "VAR_IN_OUT 'x' must be bound to a variable, not the constant 'gc'",
      "VAR_IN_OUT 'x' must be bound to a variable, not the constant 'garr'",
      "Argument 'v' of 'FA' is the constant 'gc': an ANY input passes the address of a variable, through which the callee can write; a constant is refused",
    ]);
  });
});

describe("S20 item 96: every write to a constant", () => {
  const FBO = `FUNCTION_BLOCK FBO VAR_OUTPUT o : INT; END_VAR o := 1; END_FUNCTION_BLOCK
FUNCTION FO : INT VAR_OUTPUT o : INT; END_VAR o := 1; FO := 1; END_FUNCTION
FUNCTION FIO : INT VAR_IN_OUT x : INT; END_VAR x := 1; FIO := 1; END_FUNCTION
`;

  it.each(["gc", "LK"])("refuses each write form of %s", (k) => {
    const prog = (body: string, decls = ""): string =>
      `${FBO}PROGRAM MAIN
VAR f : FBO; y : INT; ${decls} END_VAR
${body}
END_PROGRAM`;
    expect(messages(prog(`${k} := 1;`))).toEqual([ASSIGN(k)]);
    expect(messages(prog(`IF y = 0 THEN ${k} := 1; END_IF`))).toEqual([
      ASSIGN(k),
    ]);
    expect(messages(prog(`f(o => ${k});`))).toEqual([ASSIGN(k)]);
    expect(messages(prog(`y := FO(o => ${k});`))).toEqual([ASSIGN(k)]);
    expect(messages(prog(`FOR ${k} := 1 TO 3 DO y := 1; END_FOR;`))).toEqual([
      ASSIGN(k),
    ]);
    expect(messages(prog(`${k} := MOVE(3);`))).toEqual([ASSIGN(k)]);
    expect(messages(prog(`y := FIO(${k});`))).toEqual([
      `VAR_IN_OUT 'x' must be bound to a variable, not the constant '${k}'`,
    ]);
    expect(messages(prog(`r REF= ${k};`, "r : REFERENCE TO INT;"))).toEqual([
      `REF= cannot be bound to the constant '${k}'`,
    ]);
  });

  it("refuses writes to a library constant's element and member", () => {
    expect(
      messages(`PROGRAM MAIN
LA[0] := 1;
LSC.m := 1;
END_PROGRAM`),
    ).toEqual([ASSIGN("LA"), ASSIGN("LSC")]);
  });

  it("refuses a PROGRAM output captured into a constant", () => {
    expect(
      messages(
        `PROGRAM PO VAR_OUTPUT o : INT; END_VAR o := 1; END_PROGRAM
PROGRAM MAIN
PO(o => gc);
PO(o => LK);
END_PROGRAM`,
        { features: ["+program_methods"] },
      ),
    ).toEqual([ASSIGN("gc"), ASSIGN("LK")]);
  });

  it("checks METHOD, ACTION and PROPERTY bodies", () => {
    expect(
      messages(`FUNCTION_BLOCK FB
VAR CONSTANT kc : INT := 1; END_VAR
VAR v : INT; END_VAR
METHOD M
gc := 1;
kc := 2;
LK := 3;
END_METHOD
PROPERTY P : INT
GET P := v; END_GET
SET gc := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM MAIN END_PROGRAM
ACTION MAIN.A :
LK := 1;
END_ACTION`).sort(),
    ).toEqual([
      ASSIGN("LK"),
      ASSIGN("LK"),
      ASSIGN("gc"),
      ASSIGN("gc"),
      ASSIGN("kc"),
    ]);
  });

  it("refuses THIS^.member := of an FB's VAR CONSTANT", () => {
    expect(
      messages(
        `FUNCTION_BLOCK FB
VAR CONSTANT kc : INT := 1; END_VAR
THIS^.kc := 2;
END_FUNCTION_BLOCK
PROGRAM MAIN END_PROGRAM`,
        { features: ["+self_caret"] },
      ),
    ).toEqual([ASSIGN("THIS^.kc")]);
  });

  it("refuses a write and ADR of a base FB's VAR CONSTANT from a derived FB", () => {
    expect(
      messages(`FUNCTION_BLOCK B
VAR CONSTANT kb : INT := 1; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR p : POINTER TO INT; x : INT; END_VAR
METHOD M
p := ADR(kb);
END_METHOD
kb := 2;
x := kb;
END_FUNCTION_BLOCK
PROGRAM MAIN VAR d : D; END_VAR d(); END_PROGRAM`).sort(),
    ).toEqual([ADDRESS("ADR()", "kb"), ASSIGN("kb")]);
  });

  it("does not take a METHOD's or PROPERTY's result for a global constant of its name", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT M : INT := 5; P : INT := 6; END_VAR
FUNCTION_BLOCK FB
VAR v : INT; END_VAR
METHOD M : INT
M := 1;
END_METHOD
PROPERTY P : INT
GET P := v; END_GET
SET v := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM MAIN END_PROGRAM`),
    ).toEqual([]);
  });

  it("does not take a member or a parameter for a global constant it hides", () => {
    expect(
      errors(`VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
FUNCTION_BLOCK B VAR gc : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
METHOD M
VAR_INPUT q : INT; END_VAR
gc := q;
END_METHOD
gc := 2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK E
METHOD N
VAR_INPUT gc : INT; END_VAR
gc := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR d : D; END_VAR d(); END_PROGRAM`),
    ).toEqual([]);
  });
});

describe("S20 item 96: in a test file", () => {
  const SOURCE = `VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
VAR_GLOBAL gv : INT; END_VAR
PROGRAM MAIN END_PROGRAM`;

  const testErrors = (test: string): string[] => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const parsed = parseTestFile(test, "t.test.st", {});
    expect(parsed.errors).toEqual([]);
    return analyzeTestFile(
      parsed.testFile!,
      result.symbolTables!,
      result.ast,
    ).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
  };

  it("refuses a VAR_EXTERNAL without CONSTANT, ADR(), REF() and writes of a constant", () => {
    expect(
      testErrors(`TEST 'a'
VAR_EXTERNAL gc : INT; END_VAR
ASSERT_EQ(gc, 5);
END_TEST`),
    ).toEqual([`2:14 ${EXTERNAL("gc")}`]);
    expect(
      testErrors(`TEST 'a'
VAR p : POINTER TO INT; r : REF_TO INT; END_VAR
p := ADR(gc);
r := REF(gc);
gc := 1;
FOR gc := 1 TO 2 DO gv := 1; END_FOR;
END_TEST`).sort(),
    ).toEqual([
      `3:10 ${ADDRESS("ADR()", "gc")}`,
      `4:10 ${ADDRESS("REF()", "gc")}`,
      `5:1 ${ASSIGN("gc")}`,
      `6:1 ${ASSIGN("gc")}`,
    ]);
  });

  it("accepts reading a constant and the address of a variable", () => {
    expect(
      testErrors(`TEST 'a'
VAR p : POINTER TO INT; END_VAR
p := ADR(gv);
ASSERT_EQ(gc, 5);
END_TEST`),
    ).toEqual([]);
  });
});

describe("S20 item 96 review: what a constant check must not take, and more paths to a constant", () => {
  const CALLS = `FUNCTION Inc : INT VAR_IN_OUT x : INT; END_VAR x := x + 1; Inc := x; END_FUNCTION
FUNCTION_BLOCK FO VAR_OUTPUT o : INT; END_VAR o := 2; END_FUNCTION_BLOCK
`;

  it.each(["gc", "LK"])(
    "takes a PROPERTY's own name %s in its SET for the value, not the constant",
    (k) => {
      expect(
        messages(`${CALLS}FUNCTION_BLOCK FB
VAR v : INT; p : POINTER TO INT; r : REF_TO INT; rr : REFERENCE TO INT; fo : FO; END_VAR
PROPERTY ${k} : INT
GET ${k} := v; END_GET
SET
v := ${k}; p := ADR(${k}); r := REF(${k}); v := Inc(${k});
fo(o => ${k}); rr REF= ${k}; ${k} := 4;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; END_VAR f.${k} := 3; END_PROGRAM`),
      ).toEqual([]);
    },
  );

  it("refuses the address of a constant nested in a structured initial value", () => {
    expect(
      messages(`TYPE SP : STRUCT pp : POINTER TO INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FBP VAR_INPUT ip : POINTER TO INT; END_VAR END_FUNCTION_BLOCK
PROGRAM MAIN
VAR CONSTANT k : INT := 5; END_VAR
VAR
  s : SP := (pp := ADR(k));
  ra : ARRAY[0..1] OF REF_TO INT := [REF(gc), REF(LA[0])];
  a : ARRAY[0..1] OF POINTER TO INT := [ADR(k), ADR(LK)];
  f : FBP := (ip := ADR(garr[1]));
  n : ARRAY[0..1] OF SP := [(pp := ADR(gs.m)), (pp := ADR(LSC.m))];
END_VAR
END_PROGRAM`),
    ).toEqual([
      ADDRESS("ADR()", "k"),
      ADDRESS("REF()", "gc"),
      ADDRESS("REF()", "LA"),
      ADDRESS("ADR()", "k"),
      ADDRESS("ADR()", "LK"),
      ADDRESS("ADR()", "garr"),
      ADDRESS("ADR()", "gs"),
      ADDRESS("ADR()", "LSC"),
    ]);
  });

  it("reports an enumeration value named like a library constant once, as ambiguous", () => {
    const found = messages(`TYPE E : (LK, EX); END_TYPE
PROGRAM MAIN
VAR p : POINTER TO INT; END_VAR
LK := 1;
p := ADR(LK);
END_PROGRAM`);
    expect(found).toEqual([
      "'LK' is both a value of enumeration E and a library global; write E#LK for the value",
      "'LK' is both a value of enumeration E and a library global; write E#LK for the value",
    ]);
    // A loop variable gets no ambiguity message: the constant is refused
    expect(
      messages(`TYPE E : (LK, EX); END_TYPE
PROGRAM MAIN VAR v : INT; END_VAR
FOR LK := 1 TO 2 DO v := v + 1; END_FOR;
END_PROGRAM`),
    ).toEqual([ASSIGN("LK")]);
  });

  it("leaves a global of two CONFIGURATIONs to the duplicate error", () => {
    const cfg = (n: string, block: string): string => `CONFIGURATION ${n}
${block}
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION`;
    expect(
      errors(`PROGRAM MAIN
VAR_EXTERNAL x : DINT; END_VAR
x := 3;
END_PROGRAM
${cfg("C1", "VAR_GLOBAL CONSTANT x : DINT := 1; END_VAR")}
${cfg("C2", "VAR_GLOBAL x : DINT := 1; END_VAR")}`),
    ).toEqual([
      "13:12 Global 'x' of CONFIGURATION C2 is also declared in CONFIGURATION C1; rename one of them",
    ]);
  });

  it("refuses a base FB's VAR CONSTANT through SUPER^ and THIS^", () => {
    expect(
      messages(
        `FUNCTION_BLOCK B VAR CONSTANT kb : INT := 3; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR p : POINTER TO INT; v : INT; END_VAR
METHOD M
SUPER^.kb := 2;
p := ADR(SUPER^.kb);
p := ADR(THIS^.kb);
THIS^.kb := 4;
v := SUPER^.kb + THIS^.kb;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN VAR d : D; END_VAR d.M(); END_PROGRAM`,
        { features: ["+self_caret"] },
      ).sort(),
    ).toEqual([
      ADDRESS("ADR()", "SUPER^.kb"),
      ADDRESS("ADR()", "THIS^.kb"),
      ASSIGN("SUPER^.kb"),
      ASSIGN("THIS^.kb"),
    ]);
  });

  it("refuses a PROGRAM's VAR CONSTANT through an instance and the PROGRAM's name", () => {
    expect(
      messages(`${CALLS}PROGRAM P1
VAR CONSTANT k : INT := 5; END_VAR
VAR r : INT; END_VAR
r := k;
END_PROGRAM
PROGRAM MAIN
VAR m : P1; p : POINTER TO INT; r : REF_TO INT; v : INT; fo : FO; END_VAR
m.k := 1;
p := ADR(m.k);
r := REF(m.k);
v := Inc(m.k);
fo(o => m.k);
v := m.k;
END_PROGRAM`),
    ).toEqual([
      ADDRESS("ADR()", "m.k"),
      ADDRESS("REF()", "m.k"),
      "VAR_IN_OUT 'x' must be bound to a variable, not the constant 'm.k'",
      ASSIGN("m.k"),
      ASSIGN("m.k"),
    ]);
    expect(
      messages(
        `PROGRAM P1 VAR CONSTANT k : INT := 5; END_VAR END_PROGRAM
PROGRAM MAIN VAR p : POINTER TO INT; END_VAR
p := ADR(P1.k);
END_PROGRAM`,
        { features: ["+program_methods"] },
      ),
    ).toEqual([ADDRESS("ADR()", "P1.k")]);
  });

  it("refuses a call of an FB instance declared CONSTANT, and keeps reading it", () => {
    expect(
      messages(`FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M END_METHOD
o := i;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR CONSTANT kfb : FB := (i := 1); END_VAR
VAR r : INT; END_VAR
kfb(i := 4);
kfb();
kfb.M();
kfb.i := 2;
r := kfb.o;
END_PROGRAM`),
    ).toEqual([
      ASSIGN("kfb"),
      "Cannot call the CONSTANT function block instance 'kfb': a call changes its inputs, outputs and state",
      "Cannot call the CONSTANT function block instance 'kfb': a call changes its inputs, outputs and state",
      "Cannot call the CONSTANT function block instance 'kfb': a call changes its inputs, outputs and state",
    ]);
  });

  it("keeps ADR() through a VAR_EXTERNAL CONSTANT of a variable and of a VAR_INPUT CONSTANT refused", () => {
    expect(
      messages(`PROGRAM MAIN
VAR_EXTERNAL CONSTANT gv : INT; END_VAR
VAR p : POINTER TO INT; END_VAR
p := ADR(gv);
END_PROGRAM`),
    ).toEqual([ADDRESS("ADR()", "gv")]);
    expect(
      messages(`FUNCTION F : INT
VAR_INPUT CONSTANT ki : INT; END_VAR
VAR p : POINTER TO INT; END_VAR
p := ADR(ki);
F := ki;
END_FUNCTION
PROGRAM MAIN END_PROGRAM`),
    ).toEqual([ADDRESS("ADR()", "ki")]);
  });
});

describe("S20 item 96 review: a test file", () => {
  const SOURCE = `VAR_GLOBAL CONSTANT gc : INT := 5; END_VAR
FUNCTION Inc : INT VAR_IN_OUT x : INT; END_VAR x := x + 1; Inc := x; END_FUNCTION
PROGRAM MAIN END_PROGRAM`;

  const testErrors = (test: string): string[] => {
    const result = compile(SOURCE, {
      headerFileName: "generated.hpp",
      libraries: [library()],
    });
    expect(result.errors).toEqual([]);
    const parsed = parseTestFile(test, "t.test.st", {});
    expect(parsed.errors).toEqual([]);
    return analyzeTestFile(
      parsed.testFile!,
      result.symbolTables!,
      result.ast,
    ).errors.map((e) => `${e.line}:${e.column} ${e.message}`);
  };

  it("refuses REF= of a constant, a constant bound to a VAR_IN_OUT and a REFERENCE TO bound to one", () => {
    expect(
      testErrors(`TEST 'a'
VAR r : REFERENCE TO INT; v : INT; END_VAR
r REF= gc;
r REF= LK;
v := Inc(gc) + Inc(x := LK);
END_TEST`),
    ).toEqual([
      "3:8 REF= cannot be bound to the constant 'gc'",
      "4:8 REF= cannot be bound to the constant 'LK'",
      "5:10 VAR_IN_OUT 'x' must be bound to a variable, not the constant 'gc'",
      "5:25 VAR_IN_OUT 'x' must be bound to a variable, not the constant 'LK'",
    ]);
    expect(
      testErrors(`TEST 'b'
VAR r : REFERENCE TO INT := REF(gc); END_VAR
r := 9;
END_TEST`),
    ).toEqual(["2:33 REFERENCE TO 'r' cannot be bound to the constant 'gc'"]);
  });
});

describe("S20 item 96 review 2: member paths to a constant", () => {
  const CALLS = `FUNCTION Inc : INT VAR_IN_OUT x : INT; END_VAR x := x + 1; Inc := x; END_FUNCTION
FUNCTION_BLOCK FO VAR_OUTPUT q : INT; END_VAR q := 9; END_FUNCTION_BLOCK
`;
  const G = `FUNCTION_BLOCK G
VAR CONSTANT kf : INT := 4; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := kf;
END_FUNCTION_BLOCK
`;

  it("accepts setting another instance's VAR_INPUT CONSTANT, and refuses a PROGRAM's", () => {
    expect(
      errors(`FUNCTION_BLOCK B
VAR_INPUT CONSTANT ic : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ic;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR inner : B; END_VAR
inner.ic := 3;
inner();
o := inner.o;
END_FUNCTION_BLOCK
FUNCTION_BLOCK X
VAR_INPUT CONSTANT ic : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Copy : INT
VAR_IN_OUT other : X; END_VAR
other.ic := ic;
Copy := 0;
END_METHOD
o := ic;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR d : D; b : B; x : X; y : X; v : INT; END_VAR
b.ic := 2; b(); d(); v := x.Copy(y);
END_PROGRAM`),
    ).toEqual([]);
    expect(
      errors(`PROGRAM Prg
VAR_INPUT CONSTANT ic : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := ic;
END_PROGRAM
PROGRAM MAIN
VAR pr : Prg; v : INT; END_VAR
pr.ic := 3;
pr();
v := pr.o;
END_PROGRAM`),
    ).toEqual([`8:1 ${ASSIGN("pr.ic")}`]);
  });

  it("follows a dereference, a STRUCT field and nested array elements to an FB's VAR CONSTANT", () => {
    expect(
      messages(`${CALLS}${G}TYPE SG : STRUCT g : G; END_STRUCT; END_TYPE
TYPE AG : ARRAY[0..1] OF G; END_TYPE
FUNCTION_BLOCK D EXTENDS G
VAR pg : POINTER TO G; sg : SG; g3 : ARRAY[0..1] OF ARRAY[0..1] OF G; ag : AG;
  i : INT; p : POINTER TO INT; x : INT; fo : FO; END_VAR
pg^.kf := 1;
sg.g.kf := 1;
g3[i][1].kf := 1;
ag[1].kf := 1;
p := ADR(pg^.kf);
p := ADR(sg.g.kf);
x := Inc(g3[0][0].kf);
fo(q => ag[0].kf);
END_FUNCTION_BLOCK
PROGRAM MAIN VAR d : D; END_VAR d(); END_PROGRAM`),
    ).toEqual([
      ADDRESS("ADR()", "pg^.kf"),
      ADDRESS("ADR()", "sg.g.kf"),
      "VAR_IN_OUT 'x' must be bound to a variable, not the constant 'g3[..][..].kf'",
      ASSIGN("ag[..].kf"),
      ASSIGN("pg^.kf"),
      ASSIGN("sg.g.kf"),
      ASSIGN("g3[..][..].kf"),
      ASSIGN("ag[..].kf"),
    ]);
  });

  it("follows a POINTER TO a PROGRAM, and leaves what a constant pointer member points to", () => {
    expect(
      messages(`PROGRAM Prg
VAR CONSTANT k : INT := 5; kp : POINTER TO INT := ADR(gv); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := k + kp^;
END_PROGRAM
PROGRAM MAIN
VAR pr : Prg; pp : POINTER TO Prg; p : POINTER TO INT; END_VAR
pp := ADR(pr);
pp^.k := 1;
p := ADR(pp^.k);
pr.kp^ := 5;
p := ADR(pr.kp^);
pr();
END_PROGRAM`),
    ).toEqual([ADDRESS("ADR()", "pp^.k"), ASSIGN("pp^.k")]);
  });

  it("refuses a call of a CONSTANT FB instance reached through THIS^, SUPER^ and a PROGRAM instance", () => {
    expect(
      messages(
        `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR CONSTANT kb : C := (i := 1); END_VAR
VAR_OUTPUT ob : INT; END_VAR
ob := kb.o;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS Base
VAR CONSTANT kd : C := (i := 2); END_VAR
VAR x : INT; END_VAR
THIS^.kd();
SUPER^.kb(i := 3);
kb();
x := kd.o + THIS^.kd.o;
END_FUNCTION_BLOCK
PROGRAM Prg
VAR CONSTANT kc : C := (i := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := kc.o;
END_PROGRAM
PROGRAM MAIN
VAR pr : Prg; d : D; x : INT; END_VAR
pr.kc();
x := pr.kc.o;
pr(); d();
END_PROGRAM`,
        { features: ["+self_caret"] },
      ),
    ).toEqual(
      ["pr.kc", "THIS^.kd", "SUPER^.kb", "kb"].map(
        (k) =>
          `Cannot call the CONSTANT function block instance '${k}': a call changes its inputs, outputs and state`,
      ),
    );
  });
});

describe("S20 item 96 review 2: a test file reaches an FB's internals", () => {
  const SOURCE = `FUNCTION_BLOCK G
VAR CONSTANT kf : INT := 4; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := kf;
END_FUNCTION_BLOCK
FUNCTION Inc : INT VAR_IN_OUT x : INT; END_VAR x := x + 1; Inc := x; END_FUNCTION
FUNCTION_BLOCK FO VAR_OUTPUT q : INT; END_VAR q := 9; END_FUNCTION_BLOCK
PROGRAM MAIN END_PROGRAM`;

  it("refuses every write form and ADR() of an FB's VAR CONSTANT through an instance", () => {
    const result = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(result.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 'a'
VAR g : G; p : POINTER TO INT; x : INT; r : REFERENCE TO INT; fo : FO; END_VAR
g.kf := 1;
p := ADR(g.kf);
x := Inc(g.kf);
r REF= g.kf;
fo(q => g.kf);
x := g.o;
END_TEST`,
      "t.test.st",
      {},
    );
    expect(parsed.errors).toEqual([]);
    expect(
      analyzeTestFile(parsed.testFile!, result.symbolTables!, result.ast)
        .errors.map((e) => `${e.line}:${e.column} ${e.message}`)
        .sort(),
    ).toEqual([
      `3:1 ${ASSIGN("g.kf")}`,
      `4:10 ${ADDRESS("ADR()", "g.kf")}`,
      "5:10 VAR_IN_OUT 'x' must be bound to a variable, not the constant 'g.kf'",
      "6:8 REF= cannot be bound to the constant 'g.kf'",
      `7:9 ${ASSIGN("g.kf")}`,
    ]);
  });
});

describe("S20 item 96 review 3: calls through and into constants", () => {
  const CALL = (k: string): string =>
    `Cannot call the CONSTANT function block instance '${k}': a call changes its inputs, outputs and state`;

  it("accepts calling an FB through a constant REF_TO, POINTER TO or REFERENCE TO", () => {
    expect(
      errors(`FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
VAR_GLOBAL
  gc : C; gr : REF_TO C; gp : POINTER TO C;
END_VAR
FUNCTION F : INT
VAR_INPUT CONSTANT r : REF_TO C; p : POINTER TO C; END_VAR
r^(i := 1);
p^(i := 2);
F := r^.o;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT CONSTANT r : REF_TO C; END_VAR
VAR_OUTPUT o : INT; END_VAR
r^(i := 3);
o := r^.o;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL CONSTANT gr : REF_TO C; gp : POINTER TO C; END_VAR
VAR x : INT; fb : FB; END_VAR
gr^(i := 4);
gp^(i := 5);
x := F(r := REF(gc), p := ADR(gc));
fb(r := REF(gc));
END_PROGRAM
PROGRAM Init
VAR_EXTERNAL gr : REF_TO C; gp : POINTER TO C; END_VAR
gr := REF(gc); gp := ADR(gc);
END_PROGRAM`),
    ).toEqual([]);
    expect(
      errors(`INTERFACE I
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK C IMPLEMENTS I
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
o := o + 1; M := o;
END_METHOD
o := o + i;
END_FUNCTION_BLOCK
VAR_GLOBAL
  gc : C;
END_VAR
FUNCTION_BLOCK FB
VAR_INPUT CONSTANT itf : I; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := itf.M();
END_FUNCTION_BLOCK
FUNCTION F : INT
VAR_INPUT CONSTANT r : REFERENCE TO C; END_VAR
r(i := 1);
F := r.M();
END_FUNCTION
PROGRAM Main
VAR x : INT; fb : FB; END_VAR
x := F(r := gc);
fb(itf := gc);
END_PROGRAM`),
    ).toEqual([]);
  });

  it("refuses a method call or a call of a constant FB reached through a subscript, a dereference or a STRUCT", () => {
    expect(
      errors(
        `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
o := o + 1; M := o;
END_METHOD
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT kc : C := (i := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := kc.o;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS G
VAR gs : ARRAY[0..1] OF G; x : INT; END_VAR
(*A*) gs[1].kc();
(*B*) x := gs[0].kc.M();
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; x : INT; END_VAR
VAR CONSTANT kfbs : ARRAY[0..1] OF C := [(i := 1), (i := 2)]; kfb : C := (i := 1); END_VAR
(*D*) x := kfbs[1].M();
(*E*) x := kfb.M();
(*F*) kfbs[0]();
d();
END_PROGRAM`,
        { features: ["+self_caret"] },
      ).sort(),
    ).toEqual([
      `16:7 ${CALL("gs[..].kc")}`,
      `17:12 ${CALL("gs[..].kc")}`,
      `22:12 ${CALL("kfbs[..]")}`,
      `23:12 ${CALL("kfb")}`,
      `24:7 ${CALL("kfbs[..]")}`,
    ]);
  });

  it("refuses calls of a constant FB inside a STRUCT constant", () => {
    expect(
      errors(`TYPE SC : STRUCT c : C; END_STRUCT; END_TYPE
FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT ks : SC := (c := (i := 1)); END_VAR
VAR_OUTPUT o : INT; END_VAR
ks.c();
o := ks.c.o;
END_FUNCTION_BLOCK
PROGRAM Main
VAR g : G; END_VAR
VAR CONSTANT ks : SC := (c := (i := 1)); END_VAR
ks.c(i := 2);
g();
END_PROGRAM`).sort(),
    ).toEqual([`10:1 ${CALL("ks.c")}`, `16:1 ${CALL("ks.c")}`]);
  });

  it("refuses calls through a pointer to a STRUCT and keeps an inline ARRAY OF POINTER TO's pointer level", () => {
    expect(
      errors(`TYPE SH : STRUCT fa : ARRAY[0..1] OF G; nn : ARRAY[0..1] OF SI; END_STRUCT; END_TYPE
TYPE SI : STRUCT g : G; END_STRUCT; END_TYPE
FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT kf : INT := 4; kc : C := (i := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := kf + kc.o;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS G
VAR ps : POINTER TO SH; aps : ARRAY[0..1] OF POINTER TO SH; s : SH; END_VAR
ps := ADR(s); aps[1] := ps;
(*F*) ps^.fa[1].kc();
(*G*) ps^.nn[0].g.kc(i := 2);
(*H*) aps[1]^.fa[0].kf := 3;
(*K*) s.fa[1].kc();
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; END_VAR
d();
END_PROGRAM`).sort(),
    ).toEqual([
      `16:7 ${CALL("ps^.fa[..].kc")}`,
      `17:7 ${CALL("ps^.nn[..].g.kc")}`,
      `18:7 ${ASSIGN("aps[..]^.fa[..].kf")}`,
      `19:7 ${CALL("s.fa[..].kc")}`,
    ]);
  });

  it("refuses method calls on SUPER^ and THIS^ constant members", () => {
    expect(
      errors(
        `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
o := o + 1; M := o;
END_METHOD
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR CONSTANT kb : C := (i := 1); END_VAR
VAR_OUTPUT ob : INT; END_VAR
ob := kb.o;
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS Base
VAR CONSTANT kd : C := (i := 2); END_VAR
VAR x : INT; END_VAR
x := SUPER^.kb.M();
x := THIS^.kd.M();
x := kb.M();
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; END_VAR
d();
END_PROGRAM`,
        { features: ["+self_caret"] },
      ).sort(),
    ).toEqual([
      `17:6 ${CALL("SUPER^.kb")}`,
      `18:6 ${CALL("THIS^.kd")}`,
      `19:6 ${CALL("kb")}`,
    ]);
  });

  it("refuses calling a PROGRAM's constant FB through a REF_TO the PROGRAM", () => {
    expect(
      errors(`TYPE S : STRUCT m : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
FUNCTION Inc : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; Inc := x;
END_FUNCTION
FUNCTION_BLOCK FO
VAR_OUTPUT q : INT; END_VAR
q := 9;
END_FUNCTION_BLOCK
PROGRAM Prg
VAR CONSTANT k : INT := 5; ks : S := (m := 2); kc : C := (i := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := k + ks.m + kc.o;
END_PROGRAM
PROGRAM Main
VAR pr : Prg; rp : REFERENCE TO Prg; rr : REF_TO Prg; x : INT; p : POINTER TO INT; fo : FO; r : REFERENCE TO INT; END_VAR
rp REF= pr; rr := REF(pr);
(*H*) rr^.kc(i := 2);
pr();
END_PROGRAM`).sort(),
    ).toEqual([`23:7 ${CALL("rr^.kc")}`]);
  });

  it("refuses a test file's method call and call of an FB's constant FB through a subscript", () => {
    const result = compile(
      `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
o := o + 1; M := o;
END_METHOD
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT kc : C := (i := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := kc.o;
END_FUNCTION_BLOCK
TYPE SH : STRUCT fa : ARRAY[0..1] OF G; END_STRUCT; END_TYPE
PROGRAM MAIN END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 'a'
VAR s : SH; x : INT; END_VAR
s.fa[1].kc();
x := s.fa[0].kc.M();
x := s.fa[0].o;
END_TEST`,
      "t.test.st",
      {},
    );
    expect(parsed.errors).toEqual([]);
    expect(
      analyzeTestFile(parsed.testFile!, result.symbolTables!, result.ast)
        .errors.map((e) => `${e.line}:${e.column} ${e.message}`)
        .sort(),
    ).toEqual([`3:1 ${CALL("s.fa[..].kc")}`, `4:6 ${CALL("s.fa[..].kc")}`]);
  });
});

describe("S20 item 96 review 4: a REFERENCE TO inside a constant", () => {
  it("accepts calling an FB through a REFERENCE TO member or field of a constant", () => {
    expect(
      errors(`FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
M := i;
END_METHOD
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_INPUT d : INT; END_VAR
VAR_OUTPUT rc : REFERENCE TO C; pc : REF_TO C; END_VAR
d := d;
END_FUNCTION_BLOCK
TYPE SR : STRUCT rc : REFERENCE TO C; n : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK G
VAR CONSTANT kh : H := (d := 1); ks : SR := (n := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
kh.rc();
kh.rc(i := 2);
kh.rc.M();
kh.pc^.M();
ks.rc();
ks.rc.M();
o := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR g : G; END_VAR
g();
END_PROGRAM`),
    ).toEqual([]);
    expect(
      errors(`FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
M := i;
END_METHOD
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_INPUT d : INT; END_VAR
VAR rc : REFERENCE TO C; END_VAR
d := d;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G EXTENDS H
VAR CONSTANT kh : H := (d := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
kh.rc.M();
o := 1;
END_FUNCTION_BLOCK
TYPE SR : STRUCT rc : REFERENCE TO C; pc : REF_TO C; n : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR g : G; c : C; END_VAR
VAR CONSTANT ks : SR := (n := 1); END_VAR
g();
END_PROGRAM`),
    ).toEqual([]);
  });

  it("still refuses calling the constant FB that holds the REFERENCE TO", () => {
    expect(
      errors(`FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_INPUT d : INT; END_VAR
VAR_OUTPUT rc : REFERENCE TO C; END_VAR
d := d;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT kh : H := (d := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
kh(d := 2);
o := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR g : G; END_VAR
g();
END_PROGRAM`),
    ).toEqual([
      "14:1 Cannot call the CONSTANT function block instance 'kh': a call changes its inputs, outputs and state",
    ]);
  });
});

describe("S20 item 96 review 5: REF= rebinding a REFERENCE TO inside a constant", () => {
  const REBIND = (k: string): string =>
    `REF= cannot rebind '${k}': the reference is part of a constant`;

  it("refuses REF= to a constant REFERENCE TO, or to one inside a constant FB or STRUCT", () => {
    expect(
      errors(`FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_INPUT d : INT; rc : REFERENCE TO INT; END_VAR
d := d;
END_FUNCTION_BLOCK
TYPE SR : STRUCT rc : REFERENCE TO INT; n : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK G
VAR CONSTANT kh : H := (d := 1); ks : SR := (n := 1); END_VAR
VAR y : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
kh.rc REF= y;
ks.rc REF= y;
o := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR g : G; y : INT; END_VAR
VAR CONSTANT ks : SR := (n := 1); kh : H := (d := 1); END_VAR
g();
END_PROGRAM`),
    ).toEqual([`15:1 ${REBIND("kh.rc")}`, `16:1 ${REBIND("ks.rc")}`]);
    expect(
      errors(
        `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_INPUT d : INT; rc : REFERENCE TO INT; END_VAR
d := d;
END_FUNCTION_BLOCK
TYPE SR : STRUCT rc : REFERENCE TO INT; n : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK G
VAR CONSTANT kh : H := (d := 1); ks : SR := (n := 1); END_VAR
VAR y : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
THIS^.kh.rc REF= y;
THIS^.ks.rc REF= y;
o := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR g : G; y : INT; END_VAR
VAR CONSTANT ks : SR := (n := 1); kh : H := (d := 1); END_VAR
g();
END_PROGRAM`,
        { features: ["+self_caret"] },
      ),
    ).toEqual([
      `15:1 ${REBIND("THIS^.kh.rc")}`,
      `16:1 ${REBIND("THIS^.ks.rc")}`,
    ]);
    expect(
      errors(`TYPE SR : STRUCT rc : REFERENCE TO INT; n : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR y : INT; z : INT; END_VAR
VAR CONSTANT kr : REFERENCE TO INT REF= z; ks : SR := (n := 1); kn : INT := 1; END_VAR
kr REF= y;
ks.rc REF= y;
END_PROGRAM`),
    ).toEqual([`5:1 ${REBIND("kr")}`, `6:1 ${REBIND("ks.rc")}`]);
  });

  it("accepts a write through such a REFERENCE TO, and a call through it", () => {
    expect(
      errors(
        `FUNCTION_BLOCK C
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + i;
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_INPUT d : INT; rc : REFERENCE TO INT; END_VAR
d := d;
END_FUNCTION_BLOCK
TYPE SR : STRUCT rc : REFERENCE TO INT; n : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK G
VAR CONSTANT kh : H := (d := 1); ks : SR := (n := 1); END_VAR
VAR y : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
THIS^.kh.rc := 3;
THIS^.ks.rc := 3;
o := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR g : G; y : INT; END_VAR
VAR CONSTANT ks : SR := (n := 1); kh : H := (d := 1); END_VAR
g();
END_PROGRAM`,
        { features: ["+self_caret"] },
      ),
    ).toEqual([]);
  });

  it("refuses a test file's REF= to a REFERENCE TO inside an FB's constant", () => {
    const result = compile(
      `FUNCTION_BLOCK H
VAR_INPUT d : INT; rc : REFERENCE TO INT; END_VAR
d := d;
END_FUNCTION_BLOCK
FUNCTION_BLOCK G
VAR CONSTANT kh : H := (d := 1); END_VAR
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
PROGRAM MAIN END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 'a'
VAR g : G; y : INT; END_VAR
g.kh.rc REF= y;
g.kh.rc := 3;
END_TEST`,
      "t.test.st",
      {},
    );
    expect(parsed.errors).toEqual([]);
    expect(
      analyzeTestFile(
        parsed.testFile!,
        result.symbolTables!,
        result.ast,
      ).errors.map((e) => `${e.line}:${e.column} ${e.message}`),
    ).toEqual([`3:1 ${REBIND("g.kh.rc")}`]);
  });
});
