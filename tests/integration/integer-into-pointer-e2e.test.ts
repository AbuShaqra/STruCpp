// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature integer_into_pointer: which integers a POINTER TO takes, as
 * TwinCAT 4026 does, with a warning; and the addresses stored at run time.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = ["+pointer_to", "+integer_into_pointer"];
const PLACE_FEATURES = (
  JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);
const DECLARATIONS = `TYPE PI : POINTER TO INT; END_TYPE
TYPE AI : INT; END_TYPE
TYPE SP : STRUCT p : POINTER TO INT; END_STRUCT END_TYPE
FUNCTION FP : LWORD
VAR_INPUT p : POINTER TO INT; END_VAR
FP := TO_LWORD(p);
END_FUNCTION
FUNCTION FO : INT
VAR_OUTPUT o : INT; d : DINT; END_VAR
o := 7; d := 8;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT p : POINTER TO INT; END_VAR
END_FUNCTION_BLOCK
`;
const VARIABLES = `p, p2 : POINTER TO INT; pa : PI; f : FB; lwr : LWORD; g : BOOL;
b : BYTE := 200; ui : UINT := 60000; i : INT := -2; al : AI := 3; di : DINT; ud : UDINT; dw : DWORD;
li : LINT := 9; lw : LWORD := 10;`;

const program = (body: string, extra = ""): string =>
  `${DECLARATIONS}PROGRAM Main
VAR ${VARIABLES} ${extra} END_VAR
VAR CONSTANT K1 : DINT := 5; END_VAR
${body}
END_PROGRAM
`;

const check = (body: string, extra = "", features = FEATURES) => {
  const r = compile(program(body, extra), { features });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};
const warning = (what: string): string =>
  `${what} is stored as an address in a POINTER TO; take ADR(...) of a variable, or 0`;

describe("integer_into_pointer", () => {
  it.each([
    ["p := b;", "An integer (BYTE)"],
    ["p := ui;", "An integer (UINT)"],
    ["p := i;", "An integer (INT)"],
    ["pa := al;", "An integer (INT)"],
    ["p := 5;", "An integer constant"],
    ["p := K1;", "An integer constant"],
    ["p := -1;", "An integer constant"],
    ["f(p := ui);", "An integer (UINT)"],
    ["f.p := b;", "An integer (BYTE)"],
    ["lwr := FP(b);", "An integer (BYTE)"],
    ["lwr := FP(5);", "An integer constant"],
    ["lwr := FP(SEL(g, ADR(i), ui));", "An integer (UINT)"],
    ["i := FO(o => p);", "An integer (INT)"],
  ])("takes `%s` with one warning", (body, what) => {
    expect(check(body)).toEqual({ errors: [], warnings: [warning(what)] });
    expect(check(body, "", ["+pointer_to"]).errors).toHaveLength(1);
  });

  it.each(["q : PI := 5;", "q : SP := (p := 5);"])(
    "takes `%s` with one warning",
    (declaration) => {
      expect(check("", declaration)).toEqual({
        errors: [],
        warnings: [warning("An integer constant")],
      });
      expect(check("", declaration, ["+pointer_to"]).errors).toHaveLength(1);
    },
  );

  it("takes 64-bit integers without a warning", () => {
    expect(check("p := li; p := lw; lwr := FP(li); f(p := lw);")).toEqual({
      errors: [],
      warnings: [],
    });
  });

  it.each([
    "p := di;",
    "p := ud;",
    "p := dw;",
    "p := di + 4;",
    "p := p2 - p;",
    "f(p := di);",
    "lwr := FP(ud);",
    "lwr := FP(p2 - p);",
    "lwr := FP(SEL(g, ADR(i), di));",
    "i := FO(d => p);",
  ])("refuses `%s`", (body) => {
    expect(check(body).errors).toHaveLength(1);
  });
});

const PLACE_DECLARATIONS = `TYPE PI : POINTER TO INT; END_TYPE
TYPE PJ : PI; END_TYPE
VAR_GLOBAL CONSTANT K : INT := 77; KL : LINT := 78; END_VAR
FUNCTION L : LWORD
VAR_INPUT p : POINTER TO INT; END_VAR
L := TO_LWORD(p);
END_FUNCTION
`;

/** [place, declarations, variables of Main, statements setting r1 to r4, their values] */
const PLACES: Array<[string, string, string, string, string]> = [
  [
    "assignments",
    "",
    "p : PI; j : PJ; a : ARRAY[0..1] OF PI; pp : POINTER TO PI;",
    "p := u; r1 := L(p); j := li; r2 := L(j); a[1] := 3; r3 := L(a[1]); pp := ADR(p); pp^ := 7; r4 := L(p);",
    "60000 9 3 7",
  ],
  [
    "locals of a FUNCTION and a METHOD",
    `FUNCTION F1 : LWORD
VAR_INPUT u : UINT; li : LINT; END_VAR
VAR p : PI := 5; p2 : PI := u; p3 : PI := li; END_VAR
VAR_TEMP p4 : PJ := 3; END_VAR
F1 := L(p) + L(p2) + L(p3) + L(p4);
END_FUNCTION
FUNCTION_BLOCK FM
METHOD M : LWORD
VAR p : PI := 5; END_VAR
VAR_INST p2 : PI := 6; END_VAR
M := L(p) * 10 + L(p2);
END_METHOD
END_FUNCTION_BLOCK
`,
    "f : FM;",
    "r1 := F1(100, 1000); r2 := f.M();",
    "1108 56 0 0",
  ],
  [
    "omitted inputs",
    `FUNCTION FP : LWORD
VAR_INPUT p : PI := 5; END_VAR
FP := L(p);
END_FUNCTION
FUNCTION_BLOCK FM
METHOD M : LWORD
VAR_INPUT p : PI := K; END_VAR
M := L(p);
END_METHOD
END_FUNCTION_BLOCK
`,
    "f : FM;",
    "r1 := FP(); r2 := f.M(); r3 := FP(u); r4 := FP(K);",
    "5 77 60000 77",
  ],
  [
    "STRUCT fields given a CONSTANT",
    "TYPE ST : STRUCT p : PI := K; p2 : PI := (KL); p3 : PJ := K + 1; END_STRUCT END_TYPE\n",
    "s : ST; t : ST := (p2 := K);",
    "r1 := L(s.p); r2 := L(s.p2); r3 := L(s.p3); r4 := L(t.p2);",
    "77 78 78 77",
  ],
  [
    "array lists of mixed values",
    "",
    "a : ARRAY[0..1] OF PI := [ADR(i), 5]; b : ARRAY[0..1] OF PI := [5, u]; c : ARRAY[0..1] OF PI := [li, u]; d : ARRAY[0..1] OF PI := [16#FFFFFFFFFF, 5];",
    "r1 := L(a[1]); r2 := L(b[1]); r3 := L(c[0]); r4 := L(d[0]);",
    "5 60000 9 1099511627775",
  ],
  [
    "a PROPERTY",
    `FUNCTION_BLOCK FQ
VAR x : PI; END_VAR
PROPERTY Q : PI
GET
Q := x;
END_GET
SET
x := Q;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    "f : FQ;",
    "f.Q := 5; r1 := L(f.Q); f.Q := u; r2 := L(f.Q); f.Q := li; r3 := L(f.Q);",
    "5 60000 9 0",
  ],
  [
    "UNION members",
    "TYPE U1 : UNION a : PI; b : LWORD; END_UNION END_TYPE\n",
    "s : U1; t : U1 := (a := 6);",
    "s.a := 5; r1 := s.b; s.a := u; r2 := s.b; s.a := li; r3 := s.b; r4 := t.b;",
    "5 60000 9 6",
  ],
  [
    "results and selections",
    `FUNCTION FR : PI
VAR_INPUT u : UINT; END_VAR
FR := u;
END_FUNCTION
`,
    "",
    "r1 := L(FR(7)); r2 := L(SEL(TRUE, ADR(i), u)); r3 := L(SEL(TRUE, ADR(i), 4));",
    "7 60000 4 0",
  ],
];

describe.skipIf(!hasGpp)("integer_into_pointer (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-int-pointer-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("stores the value, sign-extended to an address", () => {
    const names = Array.from({ length: 11 }, (_, n) => `r${n}`);
    const r = compile(
      program(
        `p := b; r0 := TO_LWORD(p);
p := ui; r1 := TO_LWORD(p);
p := i; r2 := TO_LWORD(p);
p := K1; r3 := TO_LWORD(p);
pa := al; r4 := TO_LWORD(pa);
r5 := FP(b);
r6 := FP(i);
r7 := FP(li);
f(p := ui); r8 := TO_LWORD(f.p);
g := TRUE; r9 := FP(SEL(g, ADR(i), ui));
i := FO(o => p); r10 := TO_LWORD(p);`,
        `${names.join(", ")} : LWORD;`,
      ),
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "integer_into_pointer",
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << ${names.map((n) => `(long long)m.${n.toUpperCase()}.get()`).join(' << " " << ')};
  return 0;
}
`,
    });
    expect(out.trim()).toBe("200 60000 -2 5 3 200 -2 9 60000 60000 7");
  });

  const run = (
    source: string,
    testName: string,
    names: readonly string[],
    libraries: StlibArchive[] = [],
  ): string => {
    const r = compile(source, {
      features: PLACE_FEATURES,
      headerFileName: "generated.hpp",
      libraries,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName,
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << ${names.map((n) => `(long long)m.${n.toUpperCase()}.get()`).join(' << " " << ')};
  return 0;
}
`,
    }).trim();
  };

  it.each(PLACES)(
    "stores integers in %s",
    (place, declarations, variables, body, values) => {
      const source = `${PLACE_DECLARATIONS}${declarations}PROGRAM Main
VAR i : INT; u : UINT := 60000; li : LINT := 9; ${variables} r1, r2, r3, r4 : LWORD; END_VAR
${body}
END_PROGRAM
`;
      const names = ["r1", "r2", "r3", "r4"];
      expect(run(source, place.replace(/\W+/g, "_"), names)).toBe(values);
    },
  );

  it("takes a library's DINT CONSTANT and its default for an omitted input", () => {
    const built = compileStlib(
      [
        {
          fileName: "LA.st",
          source: `TYPE PI : POINTER TO INT; END_TYPE
VAR_GLOBAL CONSTANT LK : DINT := 6; END_VAR
FUNCTION LF : LWORD
VAR_INPUT p : PI := 5; END_VAR
LF := TO_LWORD(p);
END_FUNCTION
`,
        },
      ],
      {
        name: "LA",
        version: "1.0.0",
        namespace: "la",
        features: PLACE_FEATURES,
      },
    );
    expect(built.errors).toEqual([]);
    const source = `PROGRAM Main
VAR q : PI := LK; p : POINTER TO INT; r1, r2, r3, r4 : LWORD; END_VAR
p := LK + 1; r1 := TO_LWORD(p); r2 := LF(LK); r3 := LF(); r4 := LF(q);
END_PROGRAM
`;
    const names = ["r1", "r2", "r3", "r4"];
    expect(run(source, "library_constant", names, [built.archive])).toBe(
      "7 6 5 6",
    );
  });

  it("stores integer constants given as defaults and initial values", () => {
    const names = Array.from({ length: 8 }, (_, n) => `r${n}`);
    const r = compile(
      `TYPE PI : POINTER TO INT; END_TYPE
TYPE PJ : PI; END_TYPE
TYPE S1 : STRUCT a : PI := 5; b : PJ := -1; c : PI := 0; d : PI; END_STRUCT END_TYPE
TYPE S2 : STRUCT s : S1 := (a := 6); e : PI := 8; END_STRUCT END_TYPE
PROGRAM Main
VAR s : S1; t : S2; u : S1 := (d := 9); v : PJ := 4; p : POINTER TO INT; ${names.join(", ")} : LWORD; END_VAR
r0 := TO_LWORD(s.a); p := s.b; r1 := TO_LWORD(p); r2 := TO_LWORD(s.c); r3 := TO_LWORD(t.s.a);
r4 := TO_LWORD(t.e); r5 := TO_LWORD(u.a); r6 := TO_LWORD(u.d); p := v; r7 := TO_LWORD(p);
END_PROGRAM
`,
      { features: FEATURES, headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "integer_pointer_defaults",
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << ${names.map((n) => `(long long)m.${n.toUpperCase()}.get()`).join(' << " " << ')};
  return 0;
}
`,
    });
    expect(out.trim()).toBe("5 -1 0 6 8 5 9 4");
  });
});
