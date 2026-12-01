// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: untyped constant rotations and shifts in their target's width, store
 * target indices read before calls that may change them (ASan/UBSan too),
 * and globals created after the FB_init that stores what they read.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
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

describe.skipIf(!hasGpp)("S17 values, second batch — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s17e-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = (
    source: string,
    print: string,
    features: string[] = [],
    extraFlags: string[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: BUNDLED,
      features,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s17e_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${print} << std::endl;
    return 0;
}
`,
      ...(extraFlags.length > 0 ? { extraFlags } : {}),
      timeout: 60000,
    });
  };

  it("rotates an untyped constant in its target's width", () => {
    const src = `PROGRAM Main
VAR L1, L2, L3, L4 : LWORD; D1, D2, D3 : DWORD; W1 : WORD; B1 : BYTE; I1 : DINT; END_VAR
L1 := ROL(16#1, 40);
L2 := ROR(1, 1);
L3 := ROL(16#8000_0000, 1);
L4 := ROL(DWORD#1, 33);
D1 := ROL(1, 31);
D2 := ROR(1, 1);
D3 := ROL(WORD#16#8000, 1);
W1 := ROL(16#1, 17);
B1 := ROR(1, 1);
I1 := ROL(1, 31);
END_PROGRAM
`;
    expect(
      build(
        src,
        `(unsigned long long)p.L1 << " " << (unsigned long long)p.L2 << " " << (unsigned long long)p.L3 << " " << ${members("L4", "D1", "D2", "D3", "W1", "B1", "I1")}`,
      ),
    ).toBe(
      "1099511627776 9223372036854775808 4294967296 2 2147483648 2147483648 1 2 128 -2147483648",
    );
  });

  it("computes an untyped constant shift past DINT in 64-bit arithmetic in 64 bits", () => {
    const src = `PROGRAM Main
VAR Y : LINT := SHL(1, 40) + 1; Z, A, B, N : LINT; V : LINT := 5; DI : DINT := 5; LW : LWORD; E : DINT; END_VAR
Z := SHL(1, 40) * 2 + 1;
A := SHL(1, 40) + V;
B := SHL(1, 40) + DI;
LW := SHL(1, 40) OR 1;
E := SHL(1, 20) + DI;
N := -SHL(1, 40) + V;
END_PROGRAM
`;
    expect(build(src, members("Y", "Z", "A", "B", "LW", "E", "N"))).toBe(
      "1099511627777 2199023255553 1099511627781 1099511627781 1099511627777 1048581 -1099511627771",
    );
  });

  const indexSource = `VAR_GLOBAL g : INT := 1; END_VAR
FUNCTION FG : INT
VAR_EXTERNAL g : INT; END_VAR
g := g + 1;
FG := 7;
END_FUNCTION
FUNCTION_BLOCK FB1
VAR_OUTPUT k : INT := 1; END_VAR
METHOD M : INT
k := k + 1;
M := 9;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBX
VAR_IN_OUT io : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
io := io + 1;
q := 5;
END_FUNCTION_BLOCK
FUNCTION F2 : INT
VAR_IN_OUT io : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
io := io + 1;
q := 5;
F2 := 0;
END_FUNCTION
PROGRAM Main
VAR a, b, c, d, e : ARRAY[1..3] OF INT; fb : FB1; fx : FBX; i : INT := 1; j : INT := 1; r : INT; END_VAR
a[g] := FG();
b[fb.k] := fb.M();
g := 1;
c[g] := FG() + 1;
fx(io := i, q => d[i]);
r := F2(io := j, q => e[j]);
END_PROGRAM
`;
  const indexPrint = ["A", "B", "C", "D", "E"]
    .map((x) => `(long long)p.${x}[1] << " " << (long long)p.${x}[2]`)
    .join(` << " " << `);
  const indexExpected = "7 0 9 0 8 0 5 0 5 0";

  it("reads a store target's index before the call that changes it", () => {
    expect(build(indexSource, indexPrint)).toBe(indexExpected);
  });

  it("reads a store target's index before the call that changes it, under ASan and UBSan", () => {
    expect(build(indexSource, indexPrint, [], SANITIZE)).toBe(indexExpected);
  });

  const initSource = `TYPE SM : STRUCT m : INT; END_STRUCT END_TYPE
FUNCTION FS : INT
VAR_EXTERNAL g2 : SM; END_VAR
g2.m := 11;
FS := 0;
END_FUNCTION
FUNCTION_BLOCK FBE
VAR_EXTERNAL g1 : SM; g3 : SM; END_VAR
METHOD Put : INT
g3.m := 12;
END_METHOD
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
VAR d : INT; END_VAR
g1.m := 10;
d := FS();
Put();
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  r1 : INT := g1.m;
  r2 : INT := g2.m;
  r3 : INT := g3.m + 1;
  g1 : SM;
  g2 : SM;
  g3 : SM;
  gfe : FBE;
END_VAR
PROGRAM Main
VAR_EXTERNAL r1 : INT; r2 : INT; r3 : INT; END_VAR
VAR O1, O2, O3 : INT; END_VAR
O1 := r1; O2 := r2; O3 := r3;
END_PROGRAM
`;

  it("creates a global reading what an FB_init stores after that FB_init", () => {
    expect(build(initSource, members("O1", "O2", "O3"), ["+fb_init"])).toBe(
      "10 11 13",
    );
  });

  it("creates a global reading what an FB_init stores after that FB_init, under ASan and UBSan", () => {
    expect(
      build(initSource, members("O1", "O2", "O3"), ["+fb_init"], SANITIZE),
    ).toBe("10 11 13");
  });
});
