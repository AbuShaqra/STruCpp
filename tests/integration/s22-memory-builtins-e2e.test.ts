// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S22 item 5: MEMSET, MEMMOVE and MEMCMP run under g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE Buf : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
TYPE PB : POINTER TO BYTE; END_TYPE
TYPE RB : REF_TO BYTE; END_TYPE
PROGRAM Main
VAR
  buf : ARRAY[0..7] OF BYTE;
  src : ARRAY[0..3] OF BYTE := [1, 2, 3, 4];
  dst : ARRAY[0..3] OF BYTE := [0, 0, 0, 0];
  arr : ARRAY[0..5] OF BYTE := [1, 2, 3, 4, 5, 6];
  s : Buf;
  n : UDINT;
  c : DINT;
  p : POINTER TO BYTE;
  fill : USINT := 7;
  pb : PB;
  rb : RB;
  out : ARRAY[0..15] OF INT;
END_VAR
n := MEMSET(ADR(buf), 16#AA, SIZEOF(buf));
out[0] := TO_INT(n);
out[1] := buf[0];
MEMSET(destAddr := ADR(s), fillByte := 0, n := SIZEOF(s));
out[2] := s.a + s.b;
n := MEMSET(ADR(buf), 0, 0);
out[3] := TO_INT(n);
n := MEMMOVE(ADR(dst), ADR(src), SIZEOF(src));
out[4] := TO_INT(n);
out[5] := dst[2];
MEMMOVE(destAddr := ADR(arr) + 2, srcAddr := ADR(arr), n := 4);
out[6] := arr[2] + arr[4];
c := MEMCMP(ADR(dst), ADR(src), SIZEOF(src));
out[7] := TO_INT(c);
c := MEMCMP(pBuf1 := ADR(dst), pBuf2 := ADR(arr), n := 4);
out[8] := TO_INT(c);
c := MEMCMP(ADR(arr), ADR(dst), 0);
out[9] := TO_INT(c);
p := ADR(buf);
n := MEMSET(p, 5, 2);
out[10] := buf[1];
c := MEMCMP(ADR(arr), ADR(dst), 4);
out[11] := TO_INT(c);
n := MEMSET(ADR(buf), fill, 2);
out[12] := buf[0];
n := MEMSET(NULL, 0, 4);
out[13] := TO_INT(n);
c := MEMCMP(ADR(dst), NULL, 2);
out[14] := TO_INT(c);
n := MEMMOVE(ADR(dst), NULL, 2);
out[15] := TO_INT(n);
pb := ADR(buf);
n := MEMSET(pb, 1, 1);
rb := REF(buf[0]);
n := MEMMOVE(rb, pb, 1);
c := MEMCMP(REF(dst[0]), pb, 1);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S22 item 5: memory built-ins — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s22-mem-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("sets, moves and compares memory", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "memory_builtins",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < 16; ++i)
        std::cout << p.OUT.at(i).get() << (i == 15 ? "\\n" : " ");
    return 0;
}
`,
    });
    expect(stdout).toBe("8 170 0 0 4 3 4 0 1 255 5 -1 7 0 255 0");
  });
});
