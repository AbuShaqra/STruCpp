// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of in/outs passed by copy (their index read once), arguments bound to a
 * returned pointer's target, and enumeration values used as variables.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const errorsOf = (source: string, libraries: StlibArchive[] = []): string[] =>
  compile(source, { features: FEATURES, libraries }).errors.map(
    (e) => e.message,
  );

const library = (name: string, source: string): StlibArchive => {
  const built = compileStlib([{ fileName: `${name}.st`, source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    stNamespace: name,
    features: FEATURES,
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
};

const TYPES = `TYPE E1 : INT (A0, A1, A2); END_TYPE
TYPE E2 : INT (B0, B1, B2); END_TYPE
TYPE AI : INT; END_TYPE
TYPE T8 : STRING(8); END_TYPE
`;

const program = (vars: string, body: string): string =>
  `PROGRAM Main
VAR r : ARRAY[0..15] OF INT; ${vars} END_VAR
${body}
END_PROGRAM
`;

describe("enumeration values and REAL pointers in the checker", () => {
  const E = `TYPE E1 : INT (A0, A1, A2); END_TYPE
FUNCTION FO : INT
VAR_OUTPUT o : E1; END_VAR
END_FUNCTION
`;
  it.each([
    ["A1 := A2;", "'A1' is an enumeration value and cannot be assigned"],
    ["E1.A1 := A2;", "'E1.A1' is an enumeration value and cannot be assigned"],
    [".A1 := A2;", "'A1' is an enumeration value and cannot be assigned"],
    ["FO(o => A1);", "'A1' is an enumeration value and cannot be assigned"],
    [
      "FOR A1 := 0 TO 2 DO ; END_FOR",
      "'A1' is an enumeration value and cannot be assigned",
    ],
    ["p := ADR(A1);", "'A1' is an enumeration value, which has no address"],
    [
      "i := .A1.x;",
      "'A1' is an enumeration value, which has no members or elements",
    ],
  ])("refuses %s", (body, message) => {
    expect(errorsOf(E + program("i : INT; p : POINTER TO INT;", body))).toEqual(
      [message],
    );
  });

  it("takes returned pointers to REAL, and refuses a REAL as an address", () => {
    const source = (body: string): string =>
      `TYPE S1 : STRUCT p : POINTER TO REAL; END_STRUCT END_TYPE
VAR_GLOBAL x : REAL; END_VAR
FUNCTION FS : S1
FS.p := ADR(x);
END_FUNCTION
FUNCTION FP : POINTER TO REAL
FP := ADR(x);
END_FUNCTION
FUNCTION FT : INT
VAR_INPUT p : POINTER TO REAL; END_VAR
END_FUNCTION
${program("p : POINTER TO REAL;", body)}`;
    expect(
      errorsOf(
        source("p := FS().p; p := FP() + 4; p := MOVE(FP()); FT(FP());"),
      ),
    ).toEqual([]);
    const refusal =
      "A REAL is not an address; a POINTER TO takes ADR(...), another pointer or 0";
    expect(errorsOf(source("FT(x);"))).toEqual([refusal]);
    expect(errorsOf(source("p := x + 1.0;"))).toEqual([refusal]);
  });

  it("refuses a METHOD called on a library block's type", () => {
    const la = library(
      "LA",
      `FUNCTION_BLOCK Motor
METHOD M : INT
END_METHOD
END_FUNCTION_BLOCK
`,
    );
    expect(errorsOf(program("", "r[0] := LA.Motor.M();"), [la])).toEqual([
      "Cannot call 'M' of function block 'Motor' directly — declare a variable of type 'Motor' first.",
    ]);
  });

  it("refuses a bit of a returned STRUCT as a FUNCTION's output", () => {
    const [message] = errorsOf(`TYPE S1 : STRUCT x : BIT; END_STRUCT END_TYPE
VAR_GLOBAL s : S1; END_VAR
FUNCTION GS : POINTER TO S1
GS := ADR(s);
END_FUNCTION
FUNCTION FB : INT
VAR_OUTPUT b : BOOL; END_VAR
END_FUNCTION
${program("", "FB(b => GS()^.x);")}`);
    expect(message).toMatch(/cannot be bound to a bit reached through/);
  });
});

describe.skipIf(!hasGpp)("copied in/outs and returned targets (g++)", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-copied-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  let programs = 0;
  const run = (
    source: string,
    count: number,
    libraries: StlibArchive[] = [],
  ): string => {
    const r = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `copied_${programs++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
    }).trim();
  };

  it("reads the index of a copied in/out and of a called instance once", () => {
    expect(
      run(
        `${TYPES}VAR_GLOBAL n : INT; END_VAR
FUNCTION Nx : INT
Nx := n; n := n + 1;
END_FUNCTION
FUNCTION FE : INT
VAR_IN_OUT x : E1; END_VAR
x := A2;
END_FUNCTION
FUNCTION FA : INT
VAR_IN_OUT x : AI; t : LTIME; s : STRING(8); END_VAR
x := x + 5; t := LTIME#7MS; s := 'abc';
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT x : E1; END_VAR
METHOD M : INT
VAR_IN_OUT y : E1; END_VAR
y := A2;
END_METHOD
x := A2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FI
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i;
END_FUNCTION_BLOCK
${program(
  `f : FB; fi : ARRAY[0..3] OF FI; ae : ARRAY[0..3] OF E2; ai : ARRAY[0..3] OF INT;
tm : ARRAY[0..3] OF TIME; st : ARRAY[0..3] OF STRING(4);`,
  `FE(ae[Nx()]); r[0] := n; r[1] := ae[0];
n := 1; f(x := ae[Nx()]); r[2] := n; r[3] := ae[1];
f.M(y := ae[Nx()]); r[4] := n; r[5] := ae[2];
n := 0; FA(ai[Nx()], tm[Nx()], st[Nx()]); r[6] := n; r[7] := ai[0]; r[8] := TIME_TO_INT(tm[1]); r[9] := LEN(st[2]);
n := 1; fi[Nx()](i := 7, o => r[10]); r[11] := n; r[12] := fi[1].o;`,
)}`,
        13,
      ),
    ).toBe("1 2 2 2 3 2 3 5 7 3 7 2 7");
  }, 180_000);

  it("copies in/outs of instances in arrays and pointers, references and SUPER", () => {
    expect(
      run(
        `${TYPES}FUNCTION_BLOCK BE
VAR_IN_OUT x : E1; END_VAR
METHOD IM : INT
VAR_IN_OUT y : E1; END_VAR
IM := y; y := A2;
END_METHOD
x := A2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK BD EXTENDS BE
METHOD Sup : INT
VAR e : E2 := 1; END_VAR
Sup := SUPER^.IM(e) * 10; Sup := Sup + e;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FE : INT
VAR_IN_OUT x : E1; END_VAR
FE := x; x := A2;
END_FUNCTION
FUNCTION FC : INT
VAR_IN_OUT CONSTANT x : E1; END_VAR
FC := x;
END_FUNCTION
${program(
  `ab : ARRAY[0..1] OF BE; b : BE; pb : POINTER TO BE; d : BD; q, q2, q3, e2 : E2; rf : REFERENCE TO E2; i : INT := 1; w : INT;`,
  `ab[1](x := q); r[0] := q;
pb := ADR(b); pb^(x := q2); r[1] := q2;
rf REF= q3; r[2] := FE(rf); r[3] := q3; q3 := B0; b(x := rf); r[4] := q3;
r[5] := d.Sup(); r[6] := FE(i); r[7] := i; b(x := w); r[8] := w;
r[9] := FC(E2.B2);`,
)}`,
        10,
      ),
    ).toBe("2 2 0 2 2 12 1 2 2 2");
  }, 180_000);

  const POINTERS = `FUNCTION IOI : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; IOI := x;
END_FUNCTION
FUNCTION FO : INT
VAR_OUTPUT i : INT; ai : AI; t8 : T8; END_VAR
i := 3; ai := 4; t8 := 'abcd';
END_FUNCTION
FUNCTION_BLOCK FQ
VAR_IN_OUT x : INT; END_VAR
x := x + 1;
END_FUNCTION_BLOCK
`;

  it.each(["in the sources", "in a library"])(
    "binds a returned pointer's target to callees %s",
    (where) => {
      const inLibrary = where === "in a library";
      const la = inLibrary ? [library("LA", TYPES + POINTERS)] : [];
      expect(
        run(
          `${inLibrary ? "" : TYPES + POINTERS}TYPE S1 : STRUCT x : BIT; w : WORD; d : INT; END_STRUCT END_TYPE
TYPE EN : INT (N0, N1, N2); END_TYPE
FUNCTION_BLOCK FP
VAR vi : INT := 7; va : AI; vt : STRING(8); s : S1; END_VAR
METHOD GI : POINTER TO INT
GI := ADR(vi);
END_METHOD
METHOD GA : POINTER TO AI
GA := ADR(va);
END_METHOD
METHOD GT : POINTER TO STRING(8)
GT := ADR(vt);
END_METHOD
METHOD GS : POINTER TO S1
GS := ADR(s);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB
VAR_OUTPUT b : BOOL := TRUE; e : EN := N2; END_VAR
END_FUNCTION_BLOCK
${program(
  "f : FP; q : FQ; o : FB;",
  `r[0] := IOI(f.GI()^); r[1] := f.GI()^; q(x := f.GI()^); r[2] := f.GI()^;
FO(ai => f.GI()^); r[3] := f.GI()^; FO(i => f.GA()^); r[4] := f.GA()^; FO(ai => f.GA()^); r[5] := f.GA()^;
FO(t8 => f.GT()^); r[6] := LEN(f.GT()^);
o(b => f.GS()^.w.3, e => f.GS()^.d); r[7] := f.GS()^.w; r[8] := f.GS()^.d;
o(b => f.GS()^.x); r[9] := BOOL_TO_INT(f.GS()^.x);`,
)}`,
          10,
          la,
        ),
      ).toBe("8 8 9 4 3 4 4 8 2 1");
    },
    180_000,
  );

  it("keeps names apart: a dotted length, own results, a member and TYPE named alike", () => {
    expect(
      run(
        `TYPE E1 : (A0, A1, A2); END_TYPE
TYPE CHAR : STRUCT a : INT; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
FUNCTION FD : INT
VAR CONSTANT K : INT := 6; END_VAR
VAR s : STRING(.K); t : STRING(K); END_VAR
s := 'abcdefgh'; t := 'abcdefgh'; FD := LEN(s) * 10 + LEN(t);
END_FUNCTION
FUNCTION FR : INT
VAR k : E1 := A2; END_VAR
FR := 1; FR := FR * 10 + k; IF FR > k THEN FR := FR + E1#A1; END_IF
END_FUNCTION
FUNCTION_BLOCK Motor
VAR n : INT; END_VAR
METHOD M : INT
n := n + 1; M := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FX
VAR Motor : Motor; END_VAR
METHOD E1 : INT
E1 := 3;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FY EXTENDS FX
METHOD Z : INT
VAR k : E1; END_VAR
k := E1#A2; Motor.M(); Z := Motor.M() * 10 + k;
END_METHOD
END_FUNCTION_BLOCK
${program("y : FY; c : CHAR;", "r[0] := FD(); r[1] := FR(); r[2] := y.Z(); c.a := 5; r[3] := c.a;")}`,
        4,
      ),
    ).toBe("36 13 22 5");
  }, 180_000);
});
