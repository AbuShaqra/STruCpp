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
VAR_GLOBAL glrx : RFARR; END_VAR`,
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
VAR x : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR_OUTPUT y : INT; z : INT; ch : CHAR; END_VAR
VAR
  p : REF_TO INT; arr : ARRAY[0..1] OF INT; r : RA; sa : SA;
  c : C1; rc : REFERENCE TO CHAR; rs : REFERENCE TO S;
END_VAR
p := REF(SUPER^.x);
p^ := 5;
r := REF(arr);
r^[1] := 6;
rc REF= c;
rc := 'A';
rs REF= sa;
rs.a := 4;
y := SUPER^.x + r^[1] + sa.a;
z := p^;
ch := c;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; x : INT; outy : INT; outz : INT; outch : CHAR; outg : INT; END_VAR
d();
outy := d.y;
outz := d.z;
outch := d.ch;
x := 2;
glrx[0] := REF(x);
glrx[0]^ := 9;
outg := x;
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
              << (+c.OUTG.get()) << std::endl;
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
      ).toBe("15 5 A 9");
    });
  },
);
