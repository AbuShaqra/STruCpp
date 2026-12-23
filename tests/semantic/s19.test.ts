// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S19: a REF_TO target takes no raw value (direct, output binding, alias),
 * a library TYPE alias of REFERENCE TO works, the F operand forms that failed
 * g++ are refused, a POU-local constant in an inline enum is folded or
 * followed, and a variable named like a vendor operator is a clear error.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const REFS = ["+reference_to", "+ref_assign"];

const BASE = `FUNCTION_BLOCK FB_Base END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor EXTENDS FB_Base END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Out
VAR_OUTPUT o : FB_Motor; END_VAR
END_FUNCTION_BLOCK`;

describe("S19-1: a REF_TO takes REF(...), another reference or 0", () => {
  it("refuses a value in a direct store and an output binding", () => {
    const message =
      "Cannot assign FB_Motor to REF_TO FB_Motor: a REF_TO takes REF(...), another reference or 0";
    expect(
      compile(
        `${BASE}
PROGRAM MAIN
VAR motor : FB_Motor; q : REF_TO FB_Motor; END_VAR
q := motor;
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign FB_Motor to REF_TO FB_Motor: take the variable's address with REF(...)",
    ]);
    expect(
      compile(
        `${BASE}
PROGRAM MAIN
VAR u : FB_Out; q : REF_TO FB_Motor; END_VAR
u(o => q);
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([message]);
  });

  it("refuses scalar values and captures, keeps references", () => {
    expect(
      compile(
        `PROGRAM M
VAR b : BOOL; q : REF_TO BOOL; END_VAR
q := b;
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign BOOL to REF_TO BOOL: a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      compile(
        `FUNCTION_BLOCK FBO
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM M
VAR u : FBO; q : REF_TO INT; END_VAR
u(o => q);
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      compile(
        `FUNCTION_BLOCK FBR
VAR_OUTPUT o : REF_TO FB_Motor; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor END_FUNCTION_BLOCK
PROGRAM M
VAR u : FBR; m : FB_Motor; END_VAR
u(o => m);
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign REF_TO FB_Motor to 'M': a function block's REF_TO output needs a REF_TO variable or a 64-bit integer",
    ]);
  });

  it("refuses address misuse and an address difference", () => {
    const src = (body: string): string => `PROGRAM M
VAR x, y : INT; q : REF_TO INT; END_VAR
q := ${body};
END_PROGRAM`;
    expect(
      compile(src("ADR(x) * 2"), { features: ["+pointer_to"] }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([
      "Cannot assign INT to REF_TO INT: a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      compile(src("ADR(x) - ADR(y)"), {
        features: ["+pointer_to"],
      }).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign __XWORD to REF_TO INT: a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      compile(src("ADR(x) + 2"), { features: ["+pointer_to"] }).errors,
    ).toEqual([]);
  });

  it("checks the target type of a REF_TO output capture", () => {
    const r = compile(
      `FUNCTION_BLOCK FBR
VAR_OUTPUT o : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM M
VAR u : FBR; q : REF_TO DINT; END_VAR
u(o => q);
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign REF_TO INT to REF_TO DINT: a function block's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });

  it("checks STRING lengths of REF_TO targets", () => {
    expect(
      compile(
        `VAR_GLOBAL a : REF_TO STRING(20); q : REF_TO STRING(10) := a; END_VAR
PROGRAM M
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign 'q' in the body instead",
    ]);
    expect(
      compile(
        `FUNCTION FOD : INT
VAR_OUTPUT o : REF_TO STRING(20); END_VAR
FOD := 1;
END_FUNCTION
PROGRAM M
VAR q : REF_TO STRING(10); n : INT; END_VAR
n := FOD(o => q);
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign REF_TO STRING(20) to REF_TO STRING(10): a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });

  it("expands an alias of the output's STRING type before comparing", () => {
    const r = compile(
      `TYPE S20 : STRING(20); END_TYPE
FUNCTION_BLOCK FBS
VAR_OUTPUT o : REF_TO S20; END_VAR
END_FUNCTION_BLOCK
PROGRAM M
VAR u : FBS; q : REF_TO S20; END_VAR
u(o => q);
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors).toEqual([]);
    const target = (type: string): string[] =>
      compile(
        `TYPE S20 : STRING(20); END_TYPE
FUNCTION_BLOCK FBS
VAR_OUTPUT o : REF_TO S20; END_VAR
END_FUNCTION_BLOCK
PROGRAM M
VAR u : FBS; q : REF_TO ${type}; END_VAR
u(o => q);
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message);
    expect(target("STRING")).toEqual([
      "Cannot assign REF_TO STRING(20) to REF_TO STRING: a function block's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
    expect(target("STRING(10)")).toEqual([
      "Cannot assign REF_TO STRING(20) to REF_TO STRING(10): a function block's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });

  it("is the cross-type message for a FUNCTION output of another base", () => {
    const r = compile(
      `FUNCTION FOI : INT
VAR_OUTPUT o : REF_TO INT; END_VAR
FOI := 1;
END_FUNCTION
PROGRAM M
VAR q : REF_TO DINT; n : INT; END_VAR
n := FOI(o => q);
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign REF_TO INT to REF_TO DINT: a function or method's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });

  it("refuses a derived FB global REF_TO initial value", () => {
    const r = compile(
      `FUNCTION_BLOCK B END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B END_FUNCTION_BLOCK
VAR_GLOBAL a : REF_TO D; q : REF_TO B := a; END_VAR
PROGRAM M
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign 'q' in the body instead",
    ]);
  });

  it("refuses a user ADR offset into a REF_TO", () => {
    const r = compile(
      `FUNCTION ADR : INT
VAR_INPUT z : INT; END_VAR
ADR := z;
END_FUNCTION
PROGRAM M
VAR i : INT; q : REF_TO INT; END_VAR
q := ADR(i) + 2;
END_PROGRAM`,
      { features: REFS },
    );
    // As `q := ADR(i)` and `q := i + 2`: the user ADR returns an integer
    expect(r.errors.map((e) => e.message)).toEqual([
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
  });

  it("refuses a cross-type REF_TO global initial value and accepts an alias of the same type", () => {
    const bad = compile(
      `VAR_GLOBAL p : POINTER TO INT; q : REF_TO INT := p; END_VAR
PROGRAM M
END_PROGRAM`,
      { features: REFS },
    );
    expect(bad.errors.map((e) => e.message)).toEqual([
      "A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign 'q' in the body instead",
    ]);
    const alias = compile(
      `TYPE PI : REF_TO INT; END_TYPE
VAR_GLOBAL a : PI; q : REF_TO INT := a; END_VAR
PROGRAM M
END_PROGRAM`,
      { features: REFS },
    );
    expect(alias.errors).toEqual([]);
  });

  it("refuses an ADR offset of the wrong pointee type", () => {
    const r = compile(
      `PROGRAM M
VAR i : INT; q : REF_TO DINT; END_VAR
q := ADR(i) + 2;
END_PROGRAM`,
      { features: ["+pointer_to"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
  });

  it("applies the same rules to a two-level REF_TO", () => {
    expect(
      compile(
        `VAR_GLOBAL q : REF_TO REF_TO INT := 5; END_VAR
PROGRAM M
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign 'q' in the body instead",
    ]);
    expect(
      compile(
        `PROGRAM M
VAR b : BOOL; q : REF_TO REF_TO INT; END_VAR
q := b;
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign BOOL to REF_TO REF_TO INT: a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      compile(
        `PROGRAM M
VAR r : REF_TO INT; q : REF_TO REF_TO INT; END_VAR
q := r;
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Cannot assign REF_TO INT to REF_TO REF_TO INT: a REF_TO can only hold a reference to its declared type",
    ]);
    expect(
      compile(
        `FUNCTION_BLOCK FBM
VAR_OUTPUT o : REF_TO REF_TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM M
VAR u : FBM; q : REF_TO REF_TO INT; END_VAR
u(o => q);
END_PROGRAM`,
        { features: REFS },
      ).errors,
    ).toEqual([]);
  });

  it("does not convert a derived FB through two reference levels", () => {
    const r = compile(
      `FUNCTION_BLOCK B END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B END_FUNCTION_BLOCK
FUNCTION_BLOCK FBM
VAR_OUTPUT o : REF_TO REF_TO D; END_VAR
END_FUNCTION_BLOCK
PROGRAM M
VAR u : FBM; q : REF_TO REF_TO B; END_VAR
u(o => q);
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign REF_TO REF_TO D to REF_TO REF_TO B: a function block's REF_TO output can only be captured into a REF_TO of its declared type",
    ]);
  });

  it("refuses a REF_TO output captured into a REFERENCE TO", () => {
    const r = compile(
      `FUNCTION_BLOCK FBO
VAR_OUTPUT o : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
TYPE MR : REFERENCE TO INT; END_TYPE
PROGRAM M
VAR u : FBO; i : INT; r : MR; END_VAR
r REF= i;
u(o => r);
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign REF_TO INT to 'r': a function block's REF_TO output needs a REF_TO variable or a 64-bit integer",
    ]);
  });

  it("accepts another reference and a computed zero as a global initial value", () => {
    const r = compile(
      `VAR_GLOBAL q2 : REF_TO INT; q : REF_TO INT := q2; q3 : REF_TO INT := 1 - 1; END_VAR
PROGRAM M
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors).toEqual([]);
  });

  it("refuses REF_TO initializers with a value", () => {
    expect(
      compile(
        `VAR_GLOBAL q : REF_TO INT := 5; END_VAR
PROGRAM M
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign 'q' in the body instead",
    ]);
    expect(
      compile(
        `TYPE PR : REF_TO INT; END_TYPE
PROGRAM M
VAR p : PR := 5; END_VAR
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual([
      "REF_TO initializers are not supported; assign 'p' in the body instead",
    ]);
    expect(
      compile(
        `TYPE ST : STRUCT r : REF_TO INT; END_STRUCT END_TYPE
PROGRAM M
VAR s : ST := (r := 5); END_VAR
END_PROGRAM`,
        { features: REFS },
      ).errors.map((e) => e.message),
    ).toEqual(["Element 'r' of ST is a REF_TO: an initializer takes only 0"]);
  });

  it("refuses an alias REF_TO target, keeps references", () => {
    const src = (body: string): string => `TYPE PR : REF_TO INT; END_TYPE
FUNCTION FR : REF_TO INT
END_FUNCTION
PROGRAM MAIN
VAR p : PR; q : REF_TO INT; END_VAR
${body}
END_PROGRAM`;
    expect(
      compile(src("p := 5;"), { features: REFS }).errors.map((e) => e.message),
    ).toEqual([
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(
      compile(src("p := q;\np := FR();"), { features: REFS }).errors,
    ).toEqual([]);
  });
});

describe("S19-2: a library TYPE alias of REFERENCE TO", () => {
  const library = (): StlibArchive => {
    const lib = compileStlib(
      [
        {
          fileName: "l.st",
          source: `TYPE MR : REFERENCE TO INT; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT x : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK`,
        },
      ],
      {
        name: "l",
        version: "1.0.0",
        namespace: "l",
        features: ["+reference_to"],
      },
    );
    expect(lib.errors).toEqual([]);
    expect(
      lib.archive.manifest.types.find((t) => t.name === "MR"),
    ).toMatchObject({ kind: "alias", referenceTarget: "INT" });
    return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
  };

  it("refuses an initial value that is no variable, as a local alias does", () => {
    const r = compile(
      `PROGRAM MAIN
VAR i : INT; r : MR := i + 1; END_VAR
END_PROGRAM`,
      { features: REFS, libraries: [library()] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "REFERENCE TO 'r' is bound by its initial value only to a variable: REF= x, := x or := REF(x)",
    ]);
  });

  it("binds a REF(x) initial value as the local alias does", () => {
    const r = compile(
      `PROGRAM MAIN
VAR i : INT; r : MR := REF(i); END_VAR
i := 1;
END_PROGRAM`,
      { features: REFS, libraries: [library()] },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode + r.cppCode).toContain("R(MR(I))");
  });

  it("binds in REF= and a REFERENCE TO input", () => {
    const r = compile(
      `PROGRAM MAIN
VAR i : INT; r : MR; fb : FB; END_VAR
r REF= i;
fb(x := r);
END_PROGRAM`,
      { features: REFS, libraries: [library()] },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("IEC_REFERENCE_TO<INT_t>");
  });
});

describe("S19-3: F's uncovered operand forms", () => {
  it("refuses an address operand of ABS and a pointer operand of a bit function", () => {
    expect(
      compile(
        `PROGRAM MAIN
VAR x : INT; li : LINT; END_VAR
li := ABS(ADR(x));
END_PROGRAM`,
        { features: ["+pointer_to"] },
      ).errors.map((e) => e.message),
    ).toEqual([
      "Argument 'IN' of 'ABS' expects ANY_NUM, got __XWORD (an address)",
    ]);
    expect(
      compile(
        `PROGRAM MAIN
VAR p : POINTER TO INT; v : INT; END_VAR
v := SHL(p, 2);
END_PROGRAM`,
        { features: ["+pointer_to"] },
      ).errors.map((e) => e.message),
    ).toEqual(["Argument 'IN' of 'SHL' expects ANY_BIT, got POINTER TO INT"]);
    expect(
      compile(
        `PROGRAM MAIN
VAR p : POINTER TO INT; v : INT; END_VAR
v := p AND 16#FF;
END_PROGRAM`,
        { features: ["+pointer_to"] },
      ).errors.map((e) => e.message),
    ).toEqual([
      "A AND operand is a pointer or an address; a bit operator takes a bit string or BOOL",
    ]);
  });

  it("does not treat a user FUNCTION ADR as an address", () => {
    const r = compile(
      `FUNCTION ADR : INT
VAR_INPUT q : INT; END_VAR
ADR := q;
END_FUNCTION
PROGRAM M
VAR x : INT; v : INT; q : REF_TO INT; END_VAR
v := ABS(ADR(x));
END_PROGRAM`,
      { features: REFS },
    );
    expect(r.errors).toEqual([]);
    const ref = compile(
      `FUNCTION ADR : INT
VAR_INPUT q : INT; END_VAR
ADR := q;
END_FUNCTION
PROGRAM M
VAR x : INT; q : REF_TO INT; END_VAR
q := ADR(x);
END_PROGRAM`,
      { features: REFS },
    );
    expect(ref.errors.map((e) => e.message)).toEqual([
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
  });

  it("compares an address with an __XWORD at address width", () => {
    const r = compile(
      `PROGRAM M
VAR x : INT; w : __XWORD; b : BOOL; END_VAR
b := ADR(x) = w;
END_PROGRAM`,
      { features: ["+pointer_to"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("address_bits(W)");
  });

  it("accepts a CASE lowered by a library constant with a SHL constant", () => {
    const lib = compileStlib(
      [
        {
          fileName: "l.st",
          source: `VAR_GLOBAL CONSTANT LK : DINT := 3; END_VAR`,
        },
      ],
      { name: "l", version: "1.0.0", namespace: "l" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `PROGRAM P
VAR CONSTANT C : DINT := SHL(1, 4); END_VAR
VAR x : DINT; r : INT; END_VAR
CASE x OF
LK: r := 1;
C: r := 2;
END_CASE;
END_PROGRAM`,
      {
        libraries: [loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)))],
      },
    );
    expect(r.errors).toEqual([]);
  });

  it("folds a literal POU constant in an inline enum, refuses a SHL one", () => {
    const src = (value: string): string => `PROGRAM P
VAR CONSTANT C : DINT := ${value}; END_VAR
VAR e : (A := C, B); r : INT; END_VAR
r := 0;
END_PROGRAM`;
    const ok = compile(src("16"), {});
    expect(ok.errors).toEqual([]);
    expect(ok.headerCode).toContain("A = 16");
    expect(compile(src("SHL(1, 4)"), {}).errors.map((e) => e.message)).toEqual([
      "The value of 'A' in an inline enumeration must be a constant expression: 'SHL' is not a C++ constant",
    ]);
  });

  it("refuses a function call reached through a POU constant in an inline enum", () => {
    const r = compile(
      `FUNCTION F : INT
F := 1;
END_FUNCTION
PROGRAM P
VAR CONSTANT C : DINT := F(); END_VAR
VAR e : (A := C, B); END_VAR
END_PROGRAM`,
      {},
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in an inline enumeration must be a constant expression: 'F' is not a C++ constant",
    ]);
  });

  it("refuses a function call in an inline enum", () => {
    const r = compile(
      `FUNCTION F : INT
F := 1;
END_FUNCTION
PROGRAM P
VAR e : (A := F(), B); END_VAR
END_PROGRAM`,
      {},
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in an inline enumeration must be a constant expression: 'F' is not a C++ constant",
    ]);
  });

  it("compares an address with an alias of __XWORD", () => {
    const r = compile(
      `TYPE XA : __XWORD; END_TYPE
PROGRAM M
VAR x : INT; xa : XA; b : BOOL; END_VAR
b := ADR(x) = xa;
END_PROGRAM`,
      { features: ["+pointer_to"] },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("using IEC_XA = IEC_XWORD;");
  });

  it("scopes a POU constant to its own POU and folds expressions", () => {
    const two = compile(
      `PROGRAM P1
VAR CONSTANT C : DINT := 16; END_VAR
END_PROGRAM
PROGRAM P2
VAR CONSTANT C : DINT := SHL(1, 4); END_VAR
VAR e : (A := C, B); END_VAR
END_PROGRAM`,
      {},
    );
    expect(two.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in an inline enumeration must be a constant expression: 'SHL' is not a C++ constant",
    ]);
    const variable = compile(
      `PROGRAM P1
VAR CONSTANT C : DINT := 16; END_VAR
END_PROGRAM
PROGRAM P2
VAR C : INT; END_VAR
VAR e : (A := C, B); END_VAR
END_PROGRAM`,
      {},
    );
    expect(variable.errors.map((e) => e.message)).toEqual([
      "The value of 'A' in an inline enumeration must be a constant expression: 'C' is not a constant",
    ]);
    const folded = compile(
      `VAR_GLOBAL CONSTANT G : INT := 16; END_VAR
PROGRAM P
VAR CONSTANT C : DINT := 16; END_VAR
VAR e : (A := C + 1, B); END_VAR
END_PROGRAM`,
      {},
    );
    expect(folded.errors).toEqual([]);
    expect(folded.headerCode).toContain("A = 17");
  });
});

describe("S19-4: a variable named like a vendor operator", () => {
  it("is a clear error, not a call of the operator", () => {
    const r = compile(
      `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IA
METHOD M : INT
M := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; a : IA; b : IA; ok : BOOL; __QUERYINTERFACE : INT; END_VAR
a := f;
ok := __QUERYINTERFACE(a, b);
END_PROGRAM`,
      { features: [...REFS, "+query_interface"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot call '__QUERYINTERFACE': it is a variable here, not a function; rename the variable to use the system operator",
    ]);
  });
});
