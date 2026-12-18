// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 130: g++ builds and runs the valid forms the item
 * accepted — REFERENCE TO CHAR and STRUCT aliases, REF(SUPER^.x), an inline
 * REF_TO ARRAY and an element of a library's ARRAY OF REF_TO alias.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)(
  "S21 item 130: valid reference, alias and REF_TO ARRAY forms",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-130-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("binds char/struct aliases, REF(SUPER^.x), REF_TO ARRAY and a library REF_TO array element", () => {
      const lib = compileStlib(
        [
          {
            source: `TYPE RFARR : ARRAY[0..1] OF REF_TO INT; END_TYPE
VAR_GLOBAL glrx : RFARR; END_VAR
TYPE LC : CHAR; END_TYPE
TYPE RFLC : ARRAY[0..1] OF REF_TO LC; END_TYPE
VAR_GLOBAL glrc : RFLC; END_VAR
TYPE LS : STRUCT a : INT; END_STRUCT END_TYPE
TYPE RRS : ARRAY[0..1] OF REFERENCE TO LS; END_TYPE
VAR_GLOBAL grrs : RRS; END_VAR
TYPE LI : INT; END_TYPE
TYPE PRS : ARRAY[0..1] OF POINTER TO LI; END_TYPE
VAR_GLOBAL gprs : PRS; END_VAR
TYPE RLA : REF_TO ARRAY[0..1] OF INT; END_TYPE`,
            fileName: "lib.st",
          },
        ],
        { name: "L130", version: "1.0.0", namespace: "L130" },
      );
      expect(lib.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
      const source = `TYPE C1 : CHAR; END_TYPE
TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
TYPE SA : S; END_TYPE
TYPE RA : REF_TO ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK B
VAR x : INT; c2 : C1; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT y : INT; z : INT; ch : CHAR; ch2 : CHAR; END_VAR
VAR
  p : REF_TO INT; arr : ARRAY[0..1] OF INT; r : RA; sa : SA;
  c : C1; rc : REFERENCE TO CHAR; rs : REFERENCE TO S;
  pc2 : REF_TO CHAR; rc2 : REFERENCE TO CHAR := REF(SUPER^.c2);
END_VAR
p := REF(SUPER^.x);
p^ := 5;
r := REF(arr);
r^[1] := 6;
rc REF= c;
rc := 'A';
rs REF= sa;
rs.a := 4;
pc2 := REF(SUPER^.c2);
pc2^ := 'Q';
ch2 := rc2;
y := SUPER^.x + r^[1] + sa.a;
z := p^;
ch := c;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  d : D; x : INT; outy : INT; outz : INT; outch : CHAR; outg : INT; outch2 : CHAR;
  c3 : LC; s3 : LS; li3 : LI; pc3 : REF_TO REF_TO LC; ps3 : REF_TO LS;
  pp3 : REF_TO POINTER TO LI; arr3 : ARRAY[0..1] OF INT; rla : RLA;
  outc3 : CHAR; outa : INT; outrla : INT;
END_VAR
d();
outy := d.y;
outz := d.z;
outch := d.ch;
outch2 := d.ch2;
x := 2;
glrx[0] := REF(x);
glrx[0]^ := 9;
outg := x;
c3 := 'B';
glrc[0] := REF(c3);
pc3 := REF(glrc[0]);
outc3 := glrc[0]^;
s3.a := 4;
grrs[0] REF= s3;
ps3 := REF(grrs[0]);
outa := ps3^.a;
li3 := 3;
gprs[0] := ADR(li3);
pp3 := REF(gprs[0]);
arr3[1] := 8;
rla := REF(arr3);
outrla := rla^[1];
END_PROGRAM
`;
      const r = compile(source, {
        headerFileName: "generated.hpp",
        libraries: [archive],
      });
      expect(r.errors).toEqual([]);
      const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.OUTY.get()) << " " << (+c.OUTZ.get()) << " "
              << static_cast<char>(+c.OUTCH.get()) << " "
              << (+c.OUTG.get()) << " " << static_cast<char>(+c.OUTCH2.get())
              << " " << static_cast<char>(+c.OUTC3.get()) << " "
              << (+c.OUTA.get()) << " " << (+c.OUTRLA.get()) << std::endl;
    return 0;
}
`;
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode!,
          cppCode: r.cppCode!,
          testName: "s21_130_valid",
          mainCode: main,
        }).trim(),
      ).toBe("15 5 A 9 Q B 4 8");
    });
  },
);
