// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 126: the fixed ARRAY forms build and run with g++: a STRUCT
 * field default from a constant ARRAY, mixed-literal 2-D REAL rows, a TIME row
 * with an LTIME value, and a four-dimensional ARRAY initial value and access.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `VAR_GLOBAL CONSTANT CA : ARRAY[0..1] OF INT := [1, 2]; END_VAR
TYPE S : STRUCT a : ARRAY[0..1] OF INT := CA; END_STRUCT END_TYPE
TYPE A4 : ARRAY[0..1, 0..1, 0..1, 0..1] OF INT; END_TYPE
PROGRAM MAIN
VAR
  s : S;
  r : ARRAY[0..1, 0..1] OF REAL := [[1, 2.5], [3, 4]];
  t : ARRAY[0..1, 0..1] OF TIME := [[T#1s, T#2s], [T#3s, LTIME#4s]];
  a4 : A4 := [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  out : INT;
END_VAR
out := s.a[0] + s.a[1];
IF r[0, 1] = 2.5 THEN out := out + 10; END_IF
IF t[1, 1] = T#4s THEN out := out + 100; END_IF
out := out + a4[0, 1, 0, 1];
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 126: ARRAY forms", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-126-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs four-dimensional bounds, mixed flat initializers, struct elements and subrange stores", () => {
    const source = `TYPE A4 : ARRAY[0..1, 2..4, 3..5, 4..7] OF INT; END_TYPE
TYPE P2 : STRUCT x : INT; END_STRUCT END_TYPE
TYPE Sub : INT(0..20); END_TYPE
PROGRAM MAIN
VAR
  a : A4;
  d : DINT;
  r4 : ARRAY[0..1,0..1,0..1,0..1] OF REAL :=
    [1, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  t4 : ARRAY[0..1,0..1,0..1,0..1] OF TIME :=
    [T#1s, LTIME#2s, T#3s, T#4s, T#5s, T#6s, T#7s, T#8s,
     T#9s, T#10s, T#11s, T#12s, T#13s, T#14s, T#15s, LTIME#16s];
  p4 : ARRAY[0..1,0..1,0..1,0..1] OF P2 :=
    [[[[(x:=1),(x:=2)],[(x:=3),(x:=4)]],[[(x:=5),(x:=6)],[(x:=7),(x:=8)]]],
     [[[(x:=9),(x:=10)],[(x:=11),(x:=12)]],[[(x:=13),(x:=14)],[(x:=15),(x:=16)]]]];
  sub : ARRAY[0..1,0..1,0..1,0..1] OF Sub;
  ints : ARRAY[0..1,0..1,0..1,0..1] OF INT :=
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  out : ARRAY[0..5] OF INT;
END_VAR
d := 2;
out[0] := UPPER_BOUND(a, 2);
out[1] := LOWER_BOUND(a, 3);
out[2] := UPPER_BOUND(a, 4);
out[3] := UPPER_BOUND(a, d);
IF r4[0, 1, 0, 1] = 6 THEN out[4] := 1; END_IF
IF t4[0, 0, 0, 1] = T#2s THEN out[5] := 1; END_IF
IF p4[0, 1, 0, 1].x = 6 THEN out[4] := out[4] + 10; END_IF
sub := ints;
out[5] := out[5] + sub[0, 1, 0, 1];
END_PROGRAM
`;
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    for (int i = 0; i < 6; ++i) std::cout << (i ? " " : "") << (+p.OUT[i]);
    std::cout << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_126_array_bounds4",
        mainCode: main,
      }).trim(),
    ).toBe("4 3 7 4 11 7");
  });

  it("runs a STRUCT field default holding a 4D array of a library STRUCT", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE LIBP : STRUCT x : INT; END_STRUCT END_TYPE`,
          fileName: "p.st",
        },
      ],
      { name: "LP", version: "1.0.0", namespace: "LP" },
    );
    expect(lib.errors).toEqual([]);
    const r = compile(
      `TYPE S : STRUCT
  a : ARRAY[0..1,0..1,0..1,0..1] OF LIBP :=
    [[[[(x:=1),(x:=2)],[(x:=3),(x:=4)]],[[(x:=5),(x:=6)],[(x:=7),(x:=8)]]],
     [[[(x:=9),(x:=10)],[(x:=11),(x:=12)]],[[(x:=13),(x:=14)],[(x:=15),(x:=16)]]]];
END_STRUCT END_TYPE
PROGRAM MAIN
VAR s : S; o : INT; END_VAR
o := s.a[0,1,0,1].x;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries: [lib.archive] },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.O) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_126_library_struct_field",
        mainCode: main,
      }).trim(),
    ).toBe("6");
  });

  it("runs the fixed array initializers and four-dimensional access", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.OUT) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_126_array_forms",
        mainCode: main,
      }).trim(),
    ).toBe("119");
  });
});
