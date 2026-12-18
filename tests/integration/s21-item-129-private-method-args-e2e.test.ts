// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 129: g++ builds and runs the valid forms around the
 * refusals — an own PRIVATE method called in an FB call argument and in a
 * property setter, an inherited PROTECTED method called in an argument, and a
 * library PUBLIC method called through an ARRAY element.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)(
  "S21 item 129: PRIVATE methods in arguments and property bodies",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-129-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs own PRIVATE, inherited PROTECTED and library PUBLIC calls through arrays", () => {
      const lib = compileStlib(
        [
          {
            source: `FUNCTION_BLOCK LF
METHOD PUBLIC P : INT
P := 40;
END_METHOD
METHOD PUBLIC Self : LF
Self := THIS;
END_METHOD
END_FUNCTION_BLOCK`,
            fileName: "lib.st",
          },
        ],
        { name: "L129", version: "1.0.0", namespace: "L129" },
      );
      expect(lib.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
      const source = `FUNCTION_BLOCK E
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR e1 : E; a : ARRAY[0..1] OF LF; END_VAR
VAR_OUTPUT x : INT; y : INT; END_VAR
METHOD PRIVATE H : INT
H := 7;
END_METHOD
METHOD PROTECTED Q : INT
Q := 8;
END_METHOD
PROPERTY P : INT
SET
x := H();
e1(i := H());
y := e1.o + a[0].Self().P();
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR e2 : E; END_VAR
PROPERTY P2 : INT
SET
e2(i := Q());
x := Q() + e2.o;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; v : INT; outx, outy : INT; END_VAR
d.P := v;
d.P2 := v;
d();
outx := d.x;
outy := d.y;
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
    std::cout << (+c.OUTX) << " " << (+c.OUTY) << std::endl;
    return 0;
}
`;
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode!,
          cppCode: r.cppCode!,
          testName: "s21_129_private_valid",
          mainCode: main,
        }).trim(),
      ).toBe("17 48");
    });
  },
);
