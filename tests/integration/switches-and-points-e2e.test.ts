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

  it("is refused where two libraries have a list of the name", () => {
    const own = `VAR_GLOBAL own : INT; END_VAR\n${LB}`;
    for (const [, options] of WITH) {
      const found = group(options, "other", "other", own).errors;
      expect(found.length).toBeGreaterThan(0);
      for (const e of found) {
        expect(e.message).toMatch(
          /^'LA\.\w+' names the '\w+' of library LA, which a declaration of the same name hides here$/,
        );
      }
    }
  });

  it("still needs library_namespaces", () => {
    expect(group({}, "LA").errors.map((e) => e.message)).toContain(
      "Global variable list access 'LA.g' needs the feature named_global_lists",
    );
  });
});
