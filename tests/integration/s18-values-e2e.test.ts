// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: untyped constant rotations and shifts in their target's width inside
 * arithmetic, conversions and MOVE, a negative rotated constant, ADR of a
 * global REFERENCE TO in a body and REAL arithmetic through a dereferenced
 * pointer (ASan/UBSan too), a global hidden by a renamed member, and the
 * FB_init order its warnings describe.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

/** `(long long)p.A << " " << ...` for the program members named. */
const members = (...names: string[]): string =>
  names.map((n) => `(long long)p.${n}`).join(` << " " << `);

const SANITIZE = [
  "-fsanitize=address,undefined",
  "-fno-sanitize-recover=undefined",
  "-fno-omit-frame-pointer",
];

describe.skipIf(!hasGpp)("S18 values — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s18v-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    mainBody: string,
    options: Partial<CompileOptions> = {},
    extraFlags: string[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: BUNDLED,
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s18v_${++n}`,
      mainCode: `#include <iostream>
int main() {
${mainBody}
    return 0;
}
`,
      ...(extraFlags.length > 0 ? { extraFlags } : {}),
      timeout: 60000,
    });
  };

  /** Runs PROGRAM Main once and prints `print`. */
  const build = (
    source: string,
    print: string,
    options: Partial<CompileOptions> = {},
    extraFlags: string[] = [],
  ): string =>
    run(
      source,
      `    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${print} << std::endl;`,
      options,
      extraFlags,
    );

  it("rotates an untyped constant in its target's width in arithmetic, a conversion and MOVE", () => {
    const src = `PROGRAM Main
VAR L1, L2, L3, L4 : LWORD; D1, D2 : DWORD; W1 : WORD; END_VAR
L1 := ROL(16#1, 40) + 1;
D1 := ROL(1, 31) + 0;
L2 := ROR(1, 1) OR 0;
L3 := DWORD_TO_LWORD(ROL(1, 31));
D2 := MOVE(ROR(1, 1));
L4 := ROL(1, 40) * 2;
W1 := ROL(1, 17) + 0;
END_PROGRAM
`;
    const print = `(unsigned long long)p.L1 << " " << (unsigned long long)p.L2 << " " << ${members("L3", "L4", "D1", "D2", "W1")}`;
    const expected =
      "1099511627777 9223372036854775808 2147483648 2199023255552 2147483648 2147483648 2";
    for (const options of [{}, { dialect: "iec-3" }, { strict: true }]) {
      expect(build(src, print, options as Partial<CompileOptions>)).toBe(
        expected,
      );
    }
  });

  it("rotates a negative untyped constant as its two's complement in the target's width", () => {
    const src = `PROGRAM Main
VAR D1 : DWORD; L1 : LWORD; W1 : WORD; I1 : DINT; END_VAR
D1 := ROL(-2, 1);
L1 := ROR(-2, 1);
W1 := ROL(-2, 1);
I1 := ROL(-2, 1);
END_PROGRAM
`;
    expect(
      build(
        src,
        `${members("D1")} << " " << (unsigned long long)p.L1 << " " << ${members("W1", "I1")}`,
      ),
    ).toBe("4294967293 9223372036854775807 65533 -3");
  });

  it("shifts an untyped constant into LREAL, nested, or multiplied in 64 bits", () => {
    const src = `PROGRAM Main
VAR R1, R2 : LREAL; L1, L2, L3, L4, L5, L6 : LINT; D1 : DINT; END_VAR
R1 := SHL(1, 40) + 1;
R2 := SHL(1, 40);
L1 := SHR(SHL(1, 40), 1) + 1;
L2 := SHL(1, 30) * 4;
L3 := SHR(SHL(1, 40), 20);
L4 := (SHL(1, 30) * 4) * 2 - 1;
L5 := SHL(1, 20) * 4;
D1 := SHL(1, 20) * 4;
L6 := SHL(1, 30) * 2 * 2 / 8;
END_PROGRAM
`;
    const print = `(long long)p.R1 << " " << (long long)p.R2 << " " << ${members("L1", "L2", "L3", "L4", "L5", "D1", "L6")}`;
    const expected =
      "1099511627777 1099511627776 549755813889 4294967296 1048576 8589934591 4194304 4194304 536870912";
    for (const options of [{}, { dialect: "iec-3" }, { strict: true }]) {
      expect(build(src, print, options as Partial<CompileOptions>)).toBe(
        expected,
      );
    }
    expect(build(src, print, {}, SANITIZE)).toBe(expected);
  });

  const POINTERS = ["+pointer_to", "+reference_to", "+ref_assign"];

  it("takes ADR of a global REFERENCE TO as the address of what it is bound to (ASan/UBSan)", () => {
    const src = `VAR_GLOBAL x : INT := 5; r : REFERENCE TO INT; END_VAR
FUNCTION_BLOCK FB
VAR q : POINTER TO INT; END_VAR
VAR_OUTPUT o : DINT; END_VAR
q := ADR(r); o := q^;
END_FUNCTION_BLOCK
FUNCTION FN : DINT
VAR p : POINTER TO INT; END_VAR
p := ADR(r); FN := p^;
END_FUNCTION
PROGRAM Main
VAR R1, R2, R3, R4 : DINT; p : POINTER TO INT; f : FB; END_VAR
r REF= x;
p := ADR(r); R1 := p^;
IF ADR(r) = ADR(x) THEN R2 := 1; END_IF;
f(); R3 := f.o;
R4 := FN();
p^ := 7;
END_PROGRAM
`;
    const print = `${members("R1", "R2", "R3", "R4")} << " " << (long long)strucpp::X`;
    for (const options of [{}, { strict: true }]) {
      expect(
        build(src, print, { ...options, features: POINTERS }, SANITIZE),
      ).toBe("5 1 5 5 7");
    }
  });

  it("computes REAL plus LINT through a dereferenced STRUCT pointer as real (ASan/UBSan)", () => {
    const src = `TYPE ST : STRUCT r : REAL := 7.5; END_STRUCT; END_TYPE
PROGRAM Main
VAR R1, R2, R3 : LREAL; s : ST; ps : POINTER TO ST; li : LINT := 0; di : DINT := 0; END_VAR
ps := ADR(s);
R1 := ps^.r + li;
R2 := li + ps^.r;
R3 := ps^.r + di;
END_PROGRAM
`;
    const print = `(double)p.R1 << " " << (double)p.R2 << " " << (double)p.R3`;
    for (const options of [{}, { strict: true }]) {
      expect(
        build(src, print, { ...options, features: ["+pointer_to"] }, SANITIZE),
      ).toBe("7.5 7.5 7.5");
    }
  });

  it("reads a global VAR_EXTERNAL beside a member renamed for a METHOD", () => {
    const src = `VAR_GLOBAL start_ : INT := 4; END_VAR
FUNCTION_BLOCK FB
VAR start : INT := 1; END_VAR
VAR_EXTERNAL start_ : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Start : INT
Start := 5;
END_METHOD
o := start * 100 + Start() * 10 + start_;
start_ := start_ + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBD EXTENDS FB
VAR_EXTERNAL start_ : INT; END_VAR
VAR_OUTPUT od : INT; END_VAR
od := start_ + start;
END_FUNCTION_BLOCK
PROGRAM Main
VAR R1, R2, R3 : DINT; f : FB; d : FBD; END_VAR
f(); R1 := f.o; R2 := start_;
d(); R3 := d.od;
END_PROGRAM
`;
    for (const options of [{}, { strict: true }]) {
      expect(build(src, members("R1", "R2", "R3"), options)).toBe("154 5 6");
    }
  });

  it("faults on ADR of an unbound global REFERENCE TO in a body", () => {
    const src = `VAR_GLOBAL r : REFERENCE TO INT; END_VAR
PROGRAM Main
VAR p : POINTER TO INT; END_VAR
p := ADR(r);
END_PROGRAM
`;
    expect(() => build(src, `"ran"`, { features: POINTERS })).toThrow(
      /Unbound REFERENCE TO r in MAIN, line 4/,
    );
  });

  it("compares an untyped constant rotation or shift in the typed operand's width", () => {
    const src = `PROGRAM Main
VAR R1, R2, R3, R4, R5 : DINT; k : DINT := 1048576; li : LINT := 4294967296; w : WORD := 16; lw : LWORD := 1099511627776; END_VAR
IF ROL(1, 20) + 0 = k THEN R1 := 1; END_IF;
IF SHL(1, 30) * 4 = li THEN R2 := 1; END_IF;
IF ROL(1, 20) + 0 = w THEN R3 := 1; END_IF;
IF ROL(1, 20) + 0 = 16 THEN R4 := 1; END_IF;
IF lw <> ROL(1, 40) THEN R5 := 1; END_IF;
END_PROGRAM
`;
    for (const options of [{}, { dialect: "iec-3" }, { strict: true }]) {
      expect(
        build(
          src,
          members("R1", "R2", "R3", "R4", "R5"),
          options as Partial<CompileOptions>,
        ),
      ).toBe("1 1 1 1 0");
    }
  });

  const FBS = `VAR_GLOBAL g : INT := 1; END_VAR
FUNCTION_BLOCK FBA
VAR_EXTERNAL g : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
g := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBB
VAR_EXTERNAL g : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
o := g;
END_METHOD
END_FUNCTION_BLOCK
`;

  it("keeps the FB_init declaration order the warning describes", () => {
    const src = `${FBS}VAR_GLOBAL b1 : FBB; a : FBA; b2 : FBB; END_VAR
PROGRAM Main
VAR R1, R2, R3, R4 : DINT; c1 : FBB; c : FBA; c2 : FBB; END_VAR
R1 := b1.o; R2 := b2.o; R3 := c1.o; R4 := c2.o;
END_PROGRAM
`;
    const result = compile(src, { features: ["+fb_init"] });
    expect(result.warnings.map((w) => w.message)).toHaveLength(2);
    expect(
      build(src, members("R1", "R2", "R3", "R4"), { features: ["+fb_init"] }),
    ).toBe("1 5 5 5");
  });

  it("creates a global reading a PROGRAM instance member's FB_init store before it, as the warning says", () => {
    const src = `${FBS}VAR_GLOBAL gv : INT := g; END_VAR
PROGRAM PW
VAR a : FBA; END_VAR
END_PROGRAM
PROGRAM Main
VAR_EXTERNAL gv : INT; END_VAR
VAR R1 : DINT; END_VAR
R1 := gv;
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P0 WITH T : PW;
PROGRAM P1 WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;
    const result = compile(src, { features: ["+fb_init"] });
    expect(result.warnings.map((w) => w.message)).toEqual([
      "The initial value of global 'gv' reads 'g' before the FB_init of 'P0.a' stores into it (the PROGRAM instances are created after the globals); assign 'gv' in a program instead",
    ]);
    expect(
      run(
        src,
        `    static strucpp::Configuration_C c;
    (void)c;
    std::cout << (long long)strucpp::GV << " " << (long long)strucpp::G << std::endl;`,
        { features: ["+fb_init"] },
      ),
    ).toBe("1 5");
  });
});
