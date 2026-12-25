// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Characters behind pointers and for library functions, references to pointers
 * as in-outs, names of private members, and MOVE of 0 into a pointer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  compileStlib,
  type CompileOptions,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

type Options = Partial<CompileOptions>;
const IEC: Options = { dialect: "iec-3" };
const SETS: Array<[string, Options]> = [
  ["the default set", {}],
  ["the TwinCAT set", TWINCAT_PROFILE],
];

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-points-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

const build = (
  source: string,
  options: Options = {},
  libraries: StlibArchive[] = [],
) =>
  compile(source, { headerFileName: "generated.hpp", libraries, ...options });
const errorsOf = (source: string, options: Options = {}): string[] =>
  build(source, options).errors.map((e) => e.message);

/** The elements of `w : ARRAY[1..n] OF ...` of Main after one call. */
const run = (
  source: string,
  n: number,
  options: Options = {},
  libraries: StlibArchive[] = [],
): string => {
  const result = build(source, options, libraries);
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `points_${count++}`,
    mainCode: `#include <cstdio>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 1; i <= ${n}; i++) std::printf("%lld ", static_cast<long long>(p.W[i]));
}`,
  }).trim();
};
const library = (name: string, source: string, options: Options = {}) => {
  const { archive, errors } = compileStlib(
    [{ source, fileName: `${name}.st` }],
    { name, version: "1.0.0", namespace: name, ...options },
  );
  expect(errors).toEqual([]);
  return archive;
};

describe("characters behind pointers", () => {
  const DECLARATIONS = `FUNCTION F : INT
VAR p, p2 : REF_TO CHAR; q : REF_TO WCHAR; pi : REF_TO INT; i : INT; b : BOOL; aa : REF_TO ARRAY[0..1] OF WCHAR; END_VAR
`;
  const messages = (statement: string, options: Options) =>
    errorsOf(`${DECLARATIONS}${statement}\nEND_FUNCTION`, options);

  it.each([
    [
      "b := p^ < q^;",
      "Cannot compare CHAR with WCHAR; a CHAR compares only with a CHAR",
    ],
    [
      "b := q^ = p^;",
      "Cannot compare WCHAR with CHAR; a WCHAR compares only with a WCHAR",
    ],
    [
      "b := (p^) <> (aa^[0]);",
      "Cannot compare CHAR with WCHAR; a CHAR compares only with a CHAR",
    ],
    ["i := p^ + p2^;", "Operator '+' does not apply to CHAR"],
    [
      "b := LT(p^, q^);",
      "Argument of 'LT' is WCHAR where the others are CHAR; CHAR does not convert implicitly",
    ],
    [
      "b := GT(p^, p2^, q^);",
      "Argument of 'GT' is WCHAR where the others are CHAR; CHAR does not convert implicitly",
    ],
    [
      "b := SEL(b, p^, q^) = 'a';",
      "Argument of 'SEL' is WCHAR where the others are CHAR; CHAR does not convert implicitly",
    ],
  ])("refuses %s in every set", (statement, message) => {
    for (const options of [{}, IEC, TWINCAT_PROFILE] as Options[]) {
      expect(messages(statement, options)).toContain(message);
    }
  });

  it("goes by char_integer_compare for an integer beside one", () => {
    expect(messages("b := pi^ < p^;", {})).toEqual([]);
    expect(messages("b := pi^ < p^;", IEC)).toEqual([
      "Cannot compare INT with CHAR; a CHAR compares only with a CHAR",
    ]);
  });

  it.skipIf(!hasGpp).each(SETS)(
    "compares two of one type in %s",
    (_, options) => {
      expect(
        run(
          `PROGRAM Main
VAR w : ARRAY[1..6] OF BOOL; p, p2 : POINTER TO CHAR; q, q2 : POINTER TO WCHAR; pi : POINTER TO INT;
  a : CHAR := 'a'; h : CHAR := '$F0'; x : WCHAR := "x"; y : WCHAR := "y"; i : INT := 97; END_VAR
p := ADR(a); p2 := ADR(h); q := ADR(x); q2 := ADR(y); pi := ADR(i);
w[1] := p^ < p2^; w[2] := q^ < q2^; w[3] := pi^ = p^; w[4] := pi^ < p2^; w[5] := p2^ > pi^; w[6] := LT(p^, p2^);
END_PROGRAM`,
          6,
          options,
        ),
      ).toBe("1 1 1 1 1 1");
    },
  );

  it.skipIf(!hasGpp)(
    "a character literal is one for a library FUNCTION",
    () => {
      const lib = library(
        "lc",
        `FUNCTION LCMP : INT VAR_INPUT b : CHAR; END_VAR LCMP := BOOL_TO_INT(b = 'a'); END_FUNCTION
FUNCTION WCMP : INT VAR_INPUT b : WCHAR; END_VAR WCMP := BOOL_TO_INT(b = "a"); END_FUNCTION`,
      );
      expect(
        run(
          `PROGRAM Main VAR w : ARRAY[1..4] OF INT; END_VAR
w[1] := LCMP('a'); w[2] := LCMP(b := 'b'); w[3] := WCMP("a"); w[4] := LCMP(SEL(TRUE, 'b', 'a')); END_PROGRAM`,
          4,
          {},
          [lib],
        ),
      ).toBe("1 0 1 1");
    },
  );
});

describe("a pointer reached through a REFERENCE TO", () => {
  it.skipIf(!hasGpp).each(SETS)(
    "is the caller's own as VAR_IN_OUT in %s",
    (_, options) => {
      // The callee stores the pointer by its global name, then reads the in-out
      const source = `TYPE PI : POINTER TO INT; RPI : REFERENCE TO POINTER TO INT; ST : STRUCT p : POINTER TO INT; r : REFERENCE TO POINTER TO INT; END_STRUCT; END_TYPE
VAR_GLOBAL gp : POINTER TO INT; gal : PI; gc : POINTER TO CHAR; gk : INT; END_VAR
FUNCTION G : INT VAR_IN_OUT a : POINTER TO INT; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR gp := x; G := BOOL_TO_INT(a = x); gp := 0; a := x; END_FUNCTION
FUNCTION GA : INT VAR_IN_OUT a : PI; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR gal := x; GA := BOOL_TO_INT(a = x); END_FUNCTION
FUNCTION GPA : INT VAR_IN_OUT a : PI; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR gp := x; GPA := BOOL_TO_INT(a = x); END_FUNCTION
FUNCTION GRR : INT VAR_IN_OUT a : REFERENCE TO POINTER TO INT; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR gp := x; GRR := BOOL_TO_INT(a = x); END_FUNCTION
FUNCTION GO : INT VAR_OUTPUT o : POINTER TO INT; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR o := x; END_FUNCTION
FUNCTION_BLOCK FB VAR_IN_OUT a : POINTER TO INT; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR VAR_OUTPUT q : INT; END_VAR
METHOD M : INT VAR_IN_OUT a : POINTER TO INT; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR gp := x; M := BOOL_TO_INT(a = x); END_METHOD
gp := x; q := BOOL_TO_INT(a = x);
END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[1..14] OF INT; i : INT; rp : REFERENCE TO POINTER TO INT REF= gp; ra : REFERENCE TO PI REF= gal; rt : RPI; f : FB; s : ST; END_VAR
w[1] := G(rp, ADR(i)); IF gp = ADR(i) THEN w[2] := 1; END_IF
w[3] := GA(ra, ADR(i)); w[4] := GPA(rp, ADR(w[1])); w[5] := G(gal, ADR(i)); w[6] := GPA(gp, ADR(w[9])); w[7] := GRR(rp, ADR(i));
rt REF= gp; s.r REF= gp;
w[8] := G(rt, ADR(w[2]));
w[9] := G(s.r, ADR(w[3]));
f(a := rp, x := ADR(w[5])); w[11] := f.q;
w[12] := f.M(rp, ADR(w[6]));

w[10] := GRR(rt, ADR(w[1])); w[13] := GRR(gp, ADR(w[2]));
w[14] := G(ra, ADR(w[1]));
END_PROGRAM`;
      // The last call passes the pointer `gal`, which the callee does not store
      expect(run(source, 14, options)).toBe("1 1 1 1 1 1 1 1 1 1 1 1 1 0");
      const warnings = build(source, options).warnings.map((w) => w.message);
      expect(warnings.filter((w) => w.includes("copy-in"))).toEqual([]);
    },
  );

  it.skipIf(!hasGpp).each(SETS)("takes an output in %s", (_, options) => {
    expect(
      run(
        `TYPE PI : POINTER TO INT; END_TYPE
VAR_GLOBAL gp : POINTER TO INT; END_VAR
FUNCTION GO : INT VAR_OUTPUT o : POINTER TO INT; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR o := x; GO := BOOL_TO_INT(gp = x); END_FUNCTION
FUNCTION GOA : INT VAR_OUTPUT o : PI; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR o := x; GOA := BOOL_TO_INT(gp = x); END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT x : POINTER TO INT; END_VAR VAR_OUTPUT o : POINTER TO INT; END_VAR
METHOD M : INT VAR_OUTPUT o : POINTER TO INT; END_VAR VAR_INPUT x : POINTER TO INT; END_VAR o := x; M := BOOL_TO_INT(gp = x); END_METHOD
o := x;
END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[1..6] OF INT; i : INT; rp : REFERENCE TO POINTER TO INT REF= gp; f : FB; END_VAR
w[1] := GO(x := ADR(i), o => rp); w[2] := BOOL_TO_INT(gp = ADR(i)); w[3] := GOA(x := ADR(w[1]), o => rp); w[4] := f.M(x := ADR(w[2]), o => rp);
f(x := ADR(w[3]), o => rp); w[5] := BOOL_TO_INT(gp = ADR(w[3])); w[6] := GO(x := ADR(w[5]), o => gp);
END_PROGRAM`,
        6,
        options,
      ),
    ).toBe("0 1 0 0 1 0");
  });

  it("a pointer to another type is refused", () => {
    const source = `FUNCTION G : INT VAR_IN_OUT a : POINTER TO INT; END_VAR END_FUNCTION
FUNCTION GO : INT VAR_OUTPUT o : POINTER TO INT; END_VAR END_FUNCTION
PROGRAM Main VAR p : POINTER TO REAL; r : REFERENCE TO POINTER TO REAL REF= p; END_VAR
G(r); GO(o => r); END_PROGRAM`;
    for (const [, options] of SETS) {
      expect(errorsOf(source, options)).toEqual([
        "VAR_IN_OUT 'a' of type POINTER TO INT cannot be bound to 'r', a POINTER TO REAL: pass a POINTER TO INT variable, set with ADR(...)",
        "Cannot assign POINTER TO INT to POINTER TO REAL: a function or method's POINTER TO output can only be captured into a POINTER TO of its declared type",
      ]);
    }
  });
});

describe("`LA.g` in a POU with a local g, in a group of libraries", () => {
  const LA = `TYPE STA : STRUCT x : INT := 4; a : ARRAY[0..1] OF INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FBA VAR_OUTPUT q : INT := 6; END_VAR METHOD M : INT M := 8; END_METHOD q := q + 1; END_FUNCTION_BLOCK
VAR_GLOBAL g : INT := 1; s : STA; gfb : FBA; END_VAR
FUNCTION Fown : INT VAR g : INT := 50; END_VAR Fown := LA.g; END_FUNCTION`;
  const LB = `FUNCTION Fb : INT VAR g : INT; END_VAR g := 5; Fb := LA.g; END_FUNCTION
FUNCTION_BLOCK FBB VAR_INPUT g : INT; END_VAR VAR_OUTPUT q : INT; END_VAR
METHOD M : INT VAR g : INT; END_VAR g := 7; M := LA.g; END_METHOD
q := LA.g; LA.g := LA.g + 1;
END_FUNCTION_BLOCK
FUNCTION Fc : INT Fc := LA.g; END_FUNCTION
FUNCTION Fd : INT VAR s : INT; gfb : INT; END_VAR LA.s.a[1] := 3; LA.gfb(); Fd := LA.s.x + LA.s.a[1] + LA.gfb.q + LA.gfb.M(); END_FUNCTION`;
  /** `other`: the file name of LA, which names its global list. */
  const group = (options: Options, la: string, lb = "LB", source = LB) =>
    compileLibraries(
      {
        libraries: [
          { name: "LA", files: [`${la}.st`] },
          { name: "LB", files: [`b/${lb}.st`] },
        ],
      },
      [
        { library: "LA", fileName: `${la}.st`, source: LA },
        { library: "LB", fileName: `b/${lb}.st`, source },
      ],
      options,
    );
  const NAMESPACES: Options = { features: ["+library_namespaces"] };
  const WITH: Array<[string, Options]> = [
    ["the default set with library_namespaces", NAMESPACES],
    ["the TwinCAT set", TWINCAT_PROFILE],
  ];

  it
    .skipIf(!hasGpp)
    .each(
      WITH.flatMap(([set, options]) =>
        ["LA", "other"].map((file) => [file, set, options] as const),
      ),
    )("reaches the global of a file %s.st in %s", (file, _, options) => {
    const { archives, errors } = group(options, file);
    expect(errors).toEqual([]);
    expect(
      run(
        `PROGRAM Main VAR w : ARRAY[1..7] OF INT; f : FBB; END_VAR
w[1] := Fb(); f(g := 9); w[2] := f.q; w[3] := f.M(); w[4] := Fc(); w[5] := g; w[6] := Fd(); w[7] := Fown();
END_PROGRAM`,
        7,
        options,
        archives,
      ),
    ).toBe("1 1 2 2 2 22 2");
  });

  it.skipIf(!hasGpp).each(WITH)(
    "reaches it where two libraries have a list of the name in %s",
    (_, options) => {
      const own = `VAR_GLOBAL own : INT; END_VAR\n${LB}`;
      const { archives, errors } = group(options, "other", "other", own);
      expect(errors).toEqual([]);
      expect(
        run(
          `PROGRAM Main VAR w : ARRAY[1..7] OF INT; f : FBB; END_VAR
w[1] := Fb(); f(g := 9); w[2] := f.q; w[3] := f.M(); w[4] := Fc(); w[5] := g; w[6] := Fd(); w[7] := Fown();
END_PROGRAM`,
          7,
          options,
          archives,
        ),
      ).toBe("1 1 2 2 2 22 2");
    },
  );

  it("still needs library_namespaces", () => {
    expect(group({}, "LA").errors.map((e) => e.message)).toContain(
      "Global variable list access 'LA.g' needs the feature named_global_lists",
    );
  });
});

describe("a base's PRIVATE METHOD", () => {
  it.skipIf(!hasGpp).each(SETS)(
    "hides no FUNCTION in a derived block in %s",
    (_, options) => {
      // Bodies, declarations, METHOD, PROPERTY; user, standard and conversion FUNCTIONs
      const source = `FUNCTION Fun : INT VAR_INPUT x : INT; END_VAR VAR_OUTPUT o : INT; END_VAR VAR_IN_OUT z : INT; END_VAR Fun := x + 3; o := 5; z := z + 1; END_FUNCTION
FUNCTION FP VAR_IN_OUT z : INT; END_VAR z := 7; END_FUNCTION
FUNCTION FR : REF_TO INT VAR_INPUT p : REF_TO INT; END_VAR FR := p; END_FUNCTION
FUNCTION_BLOCK B VAR_OUTPUT z : INT; END_VAR
METHOD PRIVATE Fun : BOOL Fun := TRUE; END_METHOD
METHOD PRIVATE MAX : BOOL VAR_INPUT q : BOOL; END_VAR MAX := q; END_METHOD
METHOD PRIVATE FP : STRING FP := 'a'; END_METHOD
METHOD PRIVATE FR : STRING FR := 'a'; END_METHOD
METHOD PRIVATE INT_TO_DINT : STRING INT_TO_DINT := 'a'; END_METHOD
METHOD PRIVATE CONCAT : INT CONCAT := 2; END_METHOD
IF Fun() AND MAX(TRUE) THEN z := 1; END_IF
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B VAR_OUTPUT q : ARRAY[1..8] OF INT; END_VAR VAR a, b : INT; r : REF_TO INT; init : INT := MAX(3, 4); s : STRING; END_VAR
METHOD M : INT VAR k : INT := MAX(8, 2); END_VAR M := MAX(k, 7); END_METHOD
PROPERTY P : INT GET P := Fun(x := 1, z := b); END_GET END_PROPERTY
q[1] := Fun(x := 1, o => a, z := b); q[2] := a; q[3] := MAX(1, 2); FP(b); q[4] := b; r := FR(REF(a)); q[5] := r^; q[6] := DINT_TO_INT(INT_TO_DINT(6)); s := CONCAT('ab', 'c'); q[7] := LEN(s); q[8] := init;
END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[1..11] OF INT; d1 : D; i : INT; END_VAR d1(); FOR i := 1 TO 8 DO w[i] := d1.q[i]; END_FOR w[9] := d1.M(); w[10] := d1.P; END_PROGRAM`;
      expect(run(source, 11, options)).toBe("4 5 2 7 5 6 3 4 8 4 0");
    },
  );

  it.skipIf(!hasGpp)("hides none for a library's base and in IL", () => {
    const lib = library(
      "pl",
      `FUNCTION LF : INT LF := 11; END_FUNCTION
FUNCTION_BLOCK LB1 VAR z : INT; END_VAR METHOD PRIVATE Fun : INT Fun := 90; END_METHOD METHOD PRIVATE LF : INT LF := 80; END_METHOD z := Fun(); END_FUNCTION_BLOCK
FUNCTION_BLOCK LD EXTENDS LB1 VAR_OUTPUT o : INT; END_VAR o := LF(); END_FUNCTION_BLOCK`,
    );
    expect(
      run(
        `FUNCTION Fun : INT Fun := 3; END_FUNCTION
FUNCTION_BLOCK D EXTENDS LB1 VAR_OUTPUT q, q2 : INT; END_VAR q := Fun(); q2 := LF(); END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[1..3] OF INT; d1 : D; l : LD; END_VAR d1(); l(); w[1] := d1.q; w[2] := d1.q2; w[3] := l.o; END_PROGRAM`,
        3,
        {},
        [lib],
      ),
    ).toBe("3 11 11");
    expect(
      run(
        `FUNCTION Fun : INT VAR_INPUT x : INT; END_VAR Fun := x; END_FUNCTION
FUNCTION_BLOCK B METHOD PRIVATE Fun : INT VAR_INPUT a, b : INT; END_VAR Fun := 90; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B VAR_OUTPUT q : INT; END_VAR
LD 5
Fun
ST q
END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[1..1] OF INT; d1 : D; END_VAR d1(); w[1] := d1.q; END_PROGRAM`,
        1,
      ),
    ).toBe("5");
  });

  it("is refused where no FUNCTION has the name, or through THIS", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK B METHOD PRIVATE Only : INT Only := 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION Fun : INT Fun := 3; END_FUNCTION
FUNCTION_BLOCK D EXTENDS B VAR q : INT; END_VAR q := Only(); END_FUNCTION_BLOCK
PROGRAM Main VAR d1 : D; END_VAR d1(); END_PROGRAM`),
    ).toEqual(["Cannot call PRIVATE method 'Only' of 'B' from outside 'B'."]);
    const base = `FUNCTION Fun : INT VAR_INPUT x : INT; END_VAR Fun := x; END_FUNCTION
FUNCTION_BLOCK B METHOD PRIVATE Fun : INT Fun := 90; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B VAR q : INT; END_VAR `;
    const main = ` END_FUNCTION_BLOCK
PROGRAM Main VAR d1 : D; END_VAR d1(); END_PROGRAM`;
    expect(errorsOf(`${base}q := THIS.Fun();${main}`)).toEqual([
      "Cannot call PRIVATE method 'Fun' of 'B' from outside 'B'.",
    ]);
    expect(errorsOf(`${base}q := Fun(1, 2);${main}`)).toEqual([
      "Too many arguments: 'Fun' has 1 parameter",
    ]);
  });
});

describe("a base's PRIVATE member named like a value of two enumerations", () => {
  const PROPERTY = `TYPE Red_t : (Green, Red); Blue_t : (Blue, Green); One_t : (Uno); END_TYPE

FUNCTION_BLOCK B PROPERTY PRIVATE Green : INT GET Green := 90; END_GET SET ; END_SET END_PROPERTY PROPERTY PRIVATE Uno : INT GET Uno := 90; END_GET END_PROPERTY VAR z : INT; END_VAR z := Green; END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B VAR e, i2 : Blue_t := Green; r : Red_t; o : One_t; END_VAR VAR_OUTPUT q : ARRAY[1..5] OF INT; END_VAR
METHOD PUBLIC M : Blue_t VAR k : Blue_t := Green; END_VAR M := k; END_METHOD
e := Blue; e := Green; r := Green; o := Uno;
IF r = Red_t#Green THEN q[3] := 1; END_IF
IF i2 = Blue_t#Green THEN q[4] := 1; END_IF
IF M() = Blue_t#Green THEN q[5] := 1; END_IF
END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[1..5] OF INT; d1 : D; i : INT; END_VAR d1(); FOR i := 1 TO 5 DO w[i] := d1.q[i]; END_FOR END_PROGRAM`;
  const VARIABLE = PROPERTY.replace(
    /PROPERTY PRIVATE Green.*? END_PROPERTY/,
    "VAR PRIVATE Green : INT; END_VAR",
  );

  it.skipIf(!hasGpp).each(SETS)(
    "leaves the value to its target in %s",
    (_, options) => {
      expect(run(PROPERTY, 5, options)).toBe("0 0 1 1 1");
      expect(run(VARIABLE, 5, options)).toBe("0 0 1 1 1");
      // Only the base's own body, line 3, still reads the variable
      const lines = build(VARIABLE, options)
        .warnings.filter((w) => w.message.includes("names both"))
        .map((w) => w.line);
      expect(lines).toEqual([3]);
    },
  );

  it("is ambiguous where no target settles it", () => {
    const source = `TYPE Red_t : (Green, Red); Blue_t : (Blue, Green); END_TYPE
FUNCTION_BLOCK B PROPERTY PRIVATE Green : INT GET Green := 90; END_GET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B VAR i : INT; END_VAR i := Green; END_FUNCTION_BLOCK
PROGRAM Main VAR d1 : D; END_VAR d1(); END_PROGRAM`;
    expect(errorsOf(source)).toEqual([
      "Ambiguous enum member 'Green' — qualify as 'Red_t' or 'Blue_t'",
    ]);
    expect(errorsOf(source.replace("i := Green", "i := THIS.Green"))).toEqual([
      "Cannot access PRIVATE property 'Green' of 'B' from outside 'B'.",
    ]);
  });
});

describe("MOVE(0)", () => {
  it.skipIf(!hasGpp).each(SETS)(
    "is NULL for a pointer in %s, as 0 is",
    (_, options) => {
      const source = `TYPE PI : POINTER TO INT; ST : STRUCT p : POINTER TO INT; END_STRUCT; END_TYPE
FUNCTION F : POINTER TO INT VAR_INPUT p : POINTER TO INT; b : BOOL; END_VAR F := MOVE(0); IF p = MOVE(0) THEN F := p; END_IF END_FUNCTION
FUNCTION G : BOOL VAR_IN_OUT p : POINTER TO INT; END_VAR p := MOVE(0); G := TRUE; END_FUNCTION
FUNCTION_BLOCK FB VAR_INPUT p : POINTER TO INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[1..9] OF BOOL; i : INT; q : POINTER TO INT; al : PI; s : ST; a : ARRAY[0..1] OF POINTER TO INT; qi : POINTER TO INT; f1 : FB; b : BOOL; END_VAR
q := ADR(i); al := ADR(i); s.p := ADR(i); a[1] := ADR(i); f1.p := ADR(i);
q := MOVE(0); al := MOVE(0); s.p := MOVE(MOVE(0)); a[1] := (MOVE((0)));
w[1] := q = 0; w[2] := al = 0; w[3] := s.p = 0; w[4] := a[1] = 0; w[5] := qi = 0;
f1(p := MOVE(0)); w[6] := f1.p = 0;
w[7] := F(MOVE(0), b) = 0;
q := ADR(i); q := SEL(b, MOVE(0), ADR(i)); w[8] := q = 0;
q := ADR(i); q := MUX(1, ADR(i), MOVE(0)); w[9] := q = 0;
END_PROGRAM`;
      expect(run(source, 9, options)).toBe("1 1 1 1 1 1 1 1 1");
      expect(build(source, options).warnings).toEqual([]);
    },
  );

  it.skipIf(!hasGpp).each([...SETS, ["iec-3", IEC] as [string, Options]])(
    "stays a value elsewhere, and a METHOD named MOVE a METHOD, in %s",
    (_, options) => {
      expect(
        run(
          `INTERFACE I_A END_INTERFACE
FUNCTION_BLOCK FB METHOD PRIVATE MOVE : INT VAR_INPUT x : INT; END_VAR MOVE := 5; END_METHOD METHOD PUBLIC T : INT T := MOVE(0); END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR w : ARRAY[1..7] OF INT; r : REF_TO INT; i : INT := MOVE(0); f1 : FB; b : BOOL; ar : ARRAY[MOVE(0)..1] OF INT; s : SINT; re : REAL; END_VAR
r := REF(i); r := MOVE(0); w[1] := BOOL_TO_INT(r = NULL); w[2] := f1.T(); MOVE(0); w[3] := MOVE(0) + 3; b := MOVE(0) = 0; w[4] := BOOL_TO_INT(b); CASE MOVE(0) OF 0: w[5] := 1; END_CASE
s := MOVE(0); re := MOVE(IN := 0); w[ar[(0)] + 6] := 1 + s; w[7] := MOVE(EN := b, IN := 0);
END_PROGRAM`,
          7,
          options,
        ),
      ).toBe("1 5 3 1 1 1 0");
    },
  );

  it("another integer is still no address", () => {
    const main = (value: string) =>
      `PROGRAM Main VAR q : POINTER TO INT; END_VAR q := ${value}; END_PROGRAM`;
    for (const value of ["MOVE(16#1000)", "MOVE(INT#0 + 1)", "(1)"]) {
      expect(errorsOf(main(value))).toEqual([
        "An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0",
      ]);
    }
  });
});
