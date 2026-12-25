// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The call of a FUNCTION without a result used as a value: its first VAR_OUTPUT (void_call_results, g++). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FUNCTIONS = `FUNCTION F VAR_INPUT i : INT; END_VAR VAR_OUTPUT bOk : BOOL; nErr : INT; END_VAR
bOk := i > 0; nErr := 7; END_FUNCTION
FUNCTION G VAR_INPUT i : INT; END_VAR VAR_IN_OUT q : INT; END_VAR VAR_OUTPUT n : INT; END_VAR
n := i * 2; q := q + 1; END_FUNCTION
FUNCTION Txt VAR_INPUT i : INT; END_VAR VAR_OUTPUT s : STRING(10); END_VAR s := 'abc'; END_FUNCTION
`;
const NONE = "FUNCTION E VAR_INPUT i : INT; END_VAR i := i + 1; END_FUNCTION\n";
const BODY = `FUNCTION_BLOCK FB
VAR F : INT; END_VAR
METHOD PUBLIC M : BOOL M := F(3); END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR b, c, d : BOOL; n, r1, r2, r3, r4, q, l : INT; k : INT := 10; a : ARRAY[0..3] OF BOOL; x : FB; t : STRING(10); END_VAR
b := F(1);
c := F(1, bOk => d, nErr => n);
IF F(-2) THEN r1 := 1; ELSE r1 := 2; END_IF
r2 := G(i := 4, q := q) + G(5, q);
r3 := G(G(1, q), q);
a[1] := F(i := 1, bOk => a[2]);
F(3);
WHILE F(k - 8) DO k := k - 1; END_WHILE
r4 := SEL(x.M(), 1, 2);
t := Txt(1);
l := LEN(t);
END_PROGRAM
`;

const errors = (
  source: string,
  options: Parameters<typeof compile>[1] = TWINCAT_PROFILE,
): string[] => compile(source, options).errors.map((e) => e.message);
const main = (body: string): string =>
  `PROGRAM Main VAR b : BOOL; n : INT; END_VAR ${body} END_PROGRAM`;

describe("the value of a FUNCTION without a result", () => {
  it("is its first VAR_OUTPUT, with that one's type", () => {
    expect(errors(FUNCTIONS + main("b := F(1);"))).toEqual([]);
    const { errors: none, warnings } = compile(
      FUNCTIONS + main("n := F(1);"),
      TWINCAT_PROFILE,
    );
    expect(none).toEqual([]);
    expect(warnings.map((w) => w.message)).toEqual([
      "Implicit conversion from BOOL to INT; convert it with BOOL_TO_INT",
    ]);
  });

  it("does not exist without a VAR_OUTPUT", () => {
    expect(errors(NONE + main("n := E(1);"))).toEqual([
      "FUNCTION 'E' returns no value: call it as a statement",
    ]);
    expect(errors(NONE + main("E(1);"))).toEqual([]);
  });

  it("needs void_call_results", () => {
    const refusal = "FUNCTION 'F' returns no value: call it as a statement";
    const source = FUNCTIONS + main("b := F(1);");
    expect(errors(source, {})).toEqual([]);
    expect(errors(source, { dialect: "iec-3" })).toEqual([refusal]);
    expect(
      errors(source, { ...TWINCAT_PROFILE, features: ["-void_call_results"] }),
    ).toEqual([refusal]);
  });

  it("is the same for a library's FUNCTION", () => {
    const library = compileStlib([{ source: FUNCTIONS, fileName: "f.st" }], {
      name: "voidf",
      version: "1.0.0",
      namespace: "voidf",
    });
    expect(library.errors).toEqual([]);
    const result = compile(BODY, { libraries: [library.archive] });
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toContain("__output_ret_");
  });
});

const POINTERS = `TYPE ST : STRUCT x : INT; END_STRUCT PI : POINTER TO INT; END_TYPE
FUNCTION FQ VAR_INPUT p : POINTER TO INT; END_VAR VAR_OUTPUT o : POINTER TO INT; END_VAR o := p; END_FUNCTION
FUNCTION FA VAR_INPUT p : PI; END_VAR VAR_OUTPUT o : PI; END_VAR o := p; END_FUNCTION
FUNCTION FS VAR_INPUT p : POINTER TO ST; END_VAR VAR_OUTPUT o : POINTER TO ST; END_VAR o := p; END_FUNCTION
FUNCTION FR VAR_INPUT p : REF_TO INT; END_VAR VAR_OUTPUT o : REF_TO INT; END_VAR o := p; END_FUNCTION
FUNCTION_BLOCK FM
METHOD PUBLIC Q VAR_INPUT p : POINTER TO INT; END_VAR VAR_OUTPUT o : POINTER TO INT; END_VAR o := p; END_METHOD
END_FUNCTION_BLOCK
`;

describe("the first VAR_OUTPUT in initial values and from a library", () => {
  const ARRAYS =
    "FUNCTION FAR VAR_INPUT p : INT; END_VAR VAR_OUTPUT o : ARRAY[0..1] OF INT; END_VAR o[0] := p; o[1] := p + 1; END_FUNCTION\n";

  it("is refused in an ARRAY's initial value where it is no value", () => {
    const source = `${ARRAYS}PROGRAM Main VAR y : ARRAY[0..1] OF INT := FAR(6); END_VAR ; END_PROGRAM`;
    expect(errors(source)).toEqual([]);
    expect(errors(source, { dialect: "iec-3" })).toEqual([
      "FUNCTION 'FAR' returns no value: call it as a statement",
    ]);
    expect(
      errors(
        `${NONE}PROGRAM Main VAR y : ARRAY[0..1] OF INT := E(6); END_VAR ; END_PROGRAM`,
      ),
    ).toEqual(["FUNCTION 'E' returns no value: call it as a statement"]);
  });

  it("keeps the enumeration of a library's output", () => {
    const library = compileStlib(
      [
        {
          source:
            "TYPE K : (k0, k1, k2); END_TYPE FUNCTION KE VAR_INPUT p : K; END_VAR VAR_OUTPUT o : K; END_VAR o := p; END_FUNCTION",
          fileName: "k.st",
        },
      ],
      { name: "kinds", version: "1.0.0", namespace: "kinds" },
    );
    expect(library.errors).toEqual([]);
    const { errors: found } = compile(
      "PROGRAM Main VAR k : K; n : INT; END_VAR k := KE(k2); CASE KE(k1) OF k1: n := 1; END_CASE END_PROGRAM",
      { libraries: [library.archive] },
    );
    expect(found).toEqual([]);
  });
});

describe("a first VAR_OUTPUT that is a pointer", () => {
  const variables =
    "a : INT; p : POINTER TO INT; t, u : ST; q : POINTER TO ST; r : REF_TO INT; m : FM; b : BOOL;";
  const check = (
    body: string,
    options: Parameters<typeof compile>[1] = TWINCAT_PROFILE,
  ): string[] => {
    const r = compile(
      `${POINTERS}PROGRAM Main VAR ${variables} END_VAR ${body} END_PROGRAM`,
      options,
    );
    return [...r.errors, ...r.warnings].map((e) => e.message);
  };

  it.each([
    ["default", {}],
    ["twincat3", TWINCAT_PROFILE],
  ])("is stored as one (%s)", (_name, options) => {
    for (const body of [
      "p := FQ(ADR(a));",
      "p := FA(ADR(a));",
      "p := m.Q(ADR(a));",
      "q := FS(ADR(t));",
      "r := FR(REF(a));",
    ]) {
      expect(check(body, options), body).toEqual([]);
    }
  });

  it("is dereferenced, compared and moved as one", () => {
    for (const body of [
      "a := FS(ADR(t))^.x;",
      "b := FS(ADR(t)) = q;",
      "b := FS(ADR(t)) <> 0;",
      "p := FQ(ADR(a)) + 2;",
    ]) {
      expect(check(body), body).toEqual([]);
    }
  });

  it("is not a value of the type it points to", () => {
    expect(check("u := FS(ADR(t));")).toEqual([
      "Cannot assign POINTER TO ST to ST: write '^' after the pointer to take what it points to",
    ]);
    expect(check("a := FQ(ADR(a));")).toEqual([
      expect.stringContaining("gives a 64-bit address, which INT cannot hold"),
    ]);
  });
});

describe.skipIf(!hasGpp)(
  "the value of a FUNCTION without a result, g++",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-first-output-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it.each([
      ["default", {}],
      ["twincat3", TWINCAT_PROFILE],
    ])("runs (%s)", (name, options) => {
      const r = compile(FUNCTIONS + BODY, {
        ...options,
        headerFileName: "generated.hpp",
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `first_output_${name}`,
        mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run();
std::cout << p.B.get() << p.C.get() << p.D.get() << p.A[1].get() << p.A[2].get();
for (int v : {(int)p.N.get(), (int)p.R1.get(), (int)p.R2.get(), (int)p.R3.get(), (int)p.R4.get(), (int)p.Q.get(), (int)p.K.get(), (int)p.L.get()}) std::cout << " " << v; }`,
      });
      expect(stdout.trim()).toBe("11111 7 2 18 4 2 4 8 3");
    });

    it("runs in initial values, before a METHOD call and as an address", () => {
      const r = compile(
        `FUNCTION FAR VAR_INPUT p : INT; END_VAR VAR_OUTPUT o : ARRAY[0..1] OF INT; END_VAR o[0] := p; o[1] := p + 1; END_FUNCTION
TYPE ST : STRUCT a : ARRAY[0..1] OF INT; END_STRUCT END_TYPE
INTERFACE I_K METHOD Y VAR_OUTPUT o : I_K; END_VAR END_METHOD METHOD V : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK K IMPLEMENTS I_K VAR_OUTPUT q : ARRAY[0..1] OF INT := FAR(3); END_VAR
METHOD PUBLIC Y VAR_OUTPUT o : I_K; END_VAR o := THIS^; END_METHOD METHOD PUBLIC V : INT V := 5; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR y : ARRAY[0..1] OF INT := FAR(6); s : ST := (a := FAR(8)); m : K; i : I_K; r1, r2, r3, r4, r5 : INT;
p : POINTER TO INT; pv : PVOID := 16#123456789; xw : __XWORD := 16#123456789; u : ULINT := 16#123456789; END_VAR
p := pv;
r1 := y[1]; r2 := s.a[1]; r3 := m.q[1]; i := m; r4 := i.Y().V() + m.Y().Y().V();
IF TO_DATE(pv) = TO_DATE(u) AND TO_LDATE(xw) = TO_LDATE(u) AND ULINT_TO_DATE(p) = ULINT_TO_DATE(u) AND TO_DATE(p) = TO_DATE(u) THEN r5 := 1; END_IF
END_PROGRAM`,
        { ...TWINCAT_PROFILE, headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "first_output_initial",
        mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run();
for (int v : {(int)p.R1.get(), (int)p.R2.get(), (int)p.R3.get(), (int)p.R4.get(), (int)p.R5.get()}) std::cout << v << " "; }`,
      });
      expect(stdout.trim()).toBe("7 9 4 10 1");
    });

    it("runs with pointers", () => {
      const r = compile(
        POINTERS +
          `PROGRAM Main
VAR a : ARRAY[0..1] OF INT := [5, 6]; p : POINTER TO INT; t : ST := (x := 7); m : FM; r1, r2, r3, r4, r5 : INT; END_VAR
p := FQ(ADR(a[0])); r1 := p^;
p := FQ(ADR(a[0])) + 2; r2 := p^;
r3 := FS(ADR(t))^.x;
p := m.Q(ADR(a[1])); r4 := p^;
IF FS(ADR(t)) <> 0 THEN r5 := 1; END_IF
END_PROGRAM`,
        { ...TWINCAT_PROFILE, headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "first_output_pointers",
        mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run();
for (int v : {(int)p.R1.get(), (int)p.R2.get(), (int)p.R3.get(), (int)p.R4.get(), (int)p.R5.get()}) std::cout << v << " "; }`,
      });
      expect(stdout.trim()).toBe("5 6 7 6 1");
    });
  },
);
