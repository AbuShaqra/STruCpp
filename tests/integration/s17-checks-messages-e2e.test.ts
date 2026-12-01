// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: forms the checks now accept, run with g++ (FB_init callee stores, a
 * POINTER TO a pointer alias, constant shifts, library pointer globals and
 * constants, inherited members named like a type), the run-time faults the
 * new warnings name, and a test-file FUNCTION call by its named arguments.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  runE2ETestPipeline,
} from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = ["+reference_to", "+ref_assign", "+library_namespaces"];

/** A library archive compiled from `source`, as a consumer loads it. */
function library(
  source: string,
  name: string,
  dependencies: StlibArchive[] = [],
): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name.toUpperCase(),
    dependencies: [...BUNDLED, ...dependencies],
    features: FEATURES,
  });
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
}

describe.skipIf(!hasGpp)("S17 checks and messages — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s17c-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    names: string[],
    options: { libraries?: StlibArchive[]; features?: string[] } = {},
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...(options.libraries ?? [])],
      features: [...FEATURES, ...(options.features ?? [])],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s17c_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${names.map((m) => `(long long)p.${m}`).join(` << " " << `)} << std::endl;
    return 0;
}
`,
    });
  };

  it("creates a global reading a member whose FB_init calls a METHOD and a member FB", () => {
    const out = run(
      `FUNCTION_BLOCK FB_C
VAR_OUTPUT q : INT; END_VAR
q := q + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_A
VAR_OUTPUT m : INT := 1; END_VAR
VAR k : INT := 3; c : FB_C; END_VAR
METHOD Calc : INT
Calc := 2;
END_METHOD
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
k := Calc();
c();
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  ga : FB_A;
  gv : INT := ga.m;
END_VAR
PROGRAM Main
VAR_EXTERNAL gv : INT; ga : FB_A; END_VAR
VAR V : INT; M : INT; END_VAR
V := gv; M := ga.m;
END_PROGRAM
`,
      ["V", "M"],
      { features: ["+fb_init"] },
    );
    expect(out).toBe("1 1");
  });

  it("stores an address through a POINTER TO a pointer alias", () => {
    const out = run(
      `TYPE PI : POINTER TO INT; END_TYPE
PROGRAM Main
VAR pp : POINTER TO PI; p : PI; y : INT := 4; R1 : INT; R2 : INT; END_VAR
pp := ADR(p);
pp^ := ADR(y);
R1 := p^;
pp^^ := 9;
R2 := y;
END_PROGRAM
`,
      ["R1", "R2"],
    );
    expect(out).toBe("4 9");
  });

  it("shifts untyped constants as the checker reads them", () => {
    const out = run(
      `PROGRAM Main
VAR UD : UDINT := SHL(1, 31); U2 : UDINT; L : LINT := SHL(1, 40); L2 : LINT; L3 : LINT := SHL(1, 31);
  U : ULINT := SHR(16#10000000000, 8); W : WORD; B : BYTE; DW : DWORD; X : DINT := 1; L4 : LINT; END_VAR
U2 := SHL(1, 31);
L2 := SHL(1, 40);
W := SHL(16#8001, 1);
B := SHL(16#81, 1);
DW := SHL(16#80000001, 1);
L4 := SHL(X, 40);
END_PROGRAM
`,
      ["UD", "U2", "L", "L2", "L3", "U", "W", "B", "DW", "L4"],
    );
    // SHL of a DINT variable shifts in its own 32 bits (IEC 61131-3 Table 30)
    expect(out).toBe(
      "2147483648 2147483648 1099511627776 1099511627776 2147483648 4294967296 2 2 2 0",
    );
  });

  it("shifts an untyped constant SHR into a LINT with zero fill", () => {
    const out = run(
      `PROGRAM Main
VAR A : LINT; B : LINT; C : LINT; D : UDINT := SHL(1, 100); END_VAR
A := SHR(16#8000000000000000, 63);
B := SHR(16#FFFFFFFFFFFFFFFF, 60);
C := SHR(16#F000000000000000, 4);
END_PROGRAM
`,
      ["A", "B", "C", "D"],
    );
    expect(out).toBe("1 15 1080863910568919040 0");
  });

  it("stores through a library POINTER TO and REFERENCE TO global", () => {
    const lib = library(
      "VAR_GLOBAL LP : POINTER TO INT; LV : INT := 9; LR : REFERENCE TO INT; END_VAR",
      "lptr",
    );
    const out = run(
      `PROGRAM Main
VAR R1 : INT; R2 : INT; R3 : INT; v : INT := 6; w : INT := 8; END_VAR
LP := ADR(v);
R1 := LP^;
LPTR.LP := ADR(w);
R2 := LPTR.LP^;
LR REF= w;
R3 := LR + LPTR.LV;
END_PROGRAM
`,
      ["R1", "R2", "R3"],
      { libraries: [lib] },
    );
    expect(out).toBe("6 8 17");
  });

  it("sizes an ARRAY by a library constant named like a standard FUNCTION", () => {
    const lib = library("VAR_GLOBAL CONSTANT NEG : INT := 4; END_VAR", "lneg");
    const out = run(
      `PROGRAM Main
VAR a : ARRAY[1..NEG] OF INT; R1 : DINT; END_VAR
R1 := UPPER_BOUND(a, 1);
END_PROGRAM
`,
      ["R1"],
      { libraries: [lib] },
    );
    expect(out).toBe("4");
  });

  it("reads an inherited member named like a type, also of a library base", () => {
    const local = run(
      `TYPE LT2 : STRUCT a : INT := 7; END_STRUCT; END_TYPE
FUNCTION_BLOCK HOLD
VAR LT2 : LT2; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := LT2.a;
END_FUNCTION_BLOCK
FUNCTION_BLOCK HOLD2 EXTENDS HOLD
VAR_OUTPUT o2 : INT; END_VAR
o2 := LT2.a + 1;
SUPER^();
END_FUNCTION_BLOCK
PROGRAM Main
VAR h : HOLD2; R1 : INT; R2 : INT; END_VAR
h(); R1 := h.o; R2 := h.o2;
END_PROGRAM
`,
      ["R1", "R2"],
      { features: ["+bare_self_caret"] },
    );
    expect(local).toBe("7 8");
    // `LT : LT` in a library base, the derived FB compiled into a second library
    const base = library(
      `TYPE LT : STRUCT a : INT := 7; END_STRUCT; END_TYPE
FUNCTION_BLOCK HOLD
VAR LT : LT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := LT.a;
END_FUNCTION_BLOCK
`,
      "la",
    );
    const derived = library(
      `FUNCTION_BLOCK HOLD2 EXTENDS HOLD
VAR_OUTPUT o2 : INT; END_VAR
o2 := LT.a + 1;
END_FUNCTION_BLOCK
`,
      "lb",
      [base],
    );
    const out = run(
      `PROGRAM Main
VAR h : HOLD2; R1 : INT; R2 : INT; END_VAR
h(); R2 := h.o2;
END_PROGRAM
`,
      ["R2"],
      { libraries: [base, derived] },
    );
    expect(out).toBe("8");
  });

  // The new warnings name real faults: the program aborts as they say
  it("faults at start-up reading through a never-bound REFERENCE TO member", () => {
    expect(() =>
      run(
        `TYPE ST : STRUCT v : INT := 3; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO ST; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FB; gx : INT := gfb.r.v; END_VAR
PROGRAM Main
VAR_EXTERNAL gx : INT; END_VAR
VAR R1 : INT; END_VAR
R1 := gx;
END_PROGRAM
`,
        ["R1"],
      ),
    ).toThrow(/Unbound REFERENCE TO/);
  });

  it("faults storing into an unbound ARRAY[*] output with EN := TRUE or a short positional call", () => {
    for (const call of ["FO(EN := TRUE, k := TRUE)", "FO(TRUE)"]) {
      expect(() =>
        run(
          `FUNCTION FO : INT
VAR_INPUT k : BOOL; END_VAR
VAR_OUTPUT o : ARRAY[*] OF INT; END_VAR
o[0] := 1;
FO := 0;
END_FUNCTION
PROGRAM Main
VAR R1 : INT; END_VAR
R1 := ${call};
END_PROGRAM
`,
          ["R1"],
        ),
      ).toThrow(/Null reference dereference in VAR_OUTPUT/);
    }
  });

  it("runs a test-file FUNCTION call by its named arguments", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `FUNCTION F1 : INT
VAR_INPUT n : INT; END_VAR
F1 := n * 2;
END_FUNCTION
PROGRAM Main
END_PROGRAM
`,
      testST:
        "TEST 'named'\nVAR r : INT; END_VAR\nr := F1(n := 3);\nASSERT_EQ(r, 6);\nEND_TEST\n",
      tempDirPrefix: "strucpp-s17c-t-",
      passSourceAst: true,
    });
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  });

  it("refuses a test-file FUNCTION call with an unknown named argument", () => {
    expect(() =>
      runE2ETestPipeline({
        sourceST: `FUNCTION F1 : INT
VAR_INPUT n : INT; END_VAR
F1 := n * 2;
END_FUNCTION
PROGRAM Main
END_PROGRAM
`,
        testST:
          "TEST 'named'\nVAR r : INT; END_VAR\nr := F1(qq := 3);\nASSERT_EQ(r, 6);\nEND_TEST\n",
        tempDirPrefix: "strucpp-s17c-t-",
        passSourceAst: true,
      }),
    ).toThrow("Function 'F1' has no parameter named 'QQ'");
  });
});
