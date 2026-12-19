// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S22 item 6: library VAR_IN_OUT literal and expression arguments
 * pass through C++ temporaries and run under g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIB = `FUNCTION FS : INT
VAR_IN_OUT s : STRING(20); END_VAR
s := CONCAT(s, '!');
FS := LEN(s);
END_FUNCTION
FUNCTION FA : INT
VAR_IN_OUT a : ARRAY[0..2] OF INT; END_VAR
FA := a[0];
END_FUNCTION
FUNCTION_BLOCK LB
VAR_IN_OUT s : STRING(20); END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_IN_OUT s : STRING(20); END_VAR
M := LEN(s);
END_METHOD
o := LEN(s);
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)(
  "S22 item 6: library VAR_IN_OUT arguments — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s22-libinout-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs literal, expression and constant library in-out arguments", () => {
      const lib = compileStlib([{ source: LIB, fileName: "l.st" }], {
        name: "l",
        version: "1.0.0",
        namespace: "l",
      });
      expect(lib.errors).toEqual([]);
      const r = compile(
        `TYPE BOX : STRUCT fb : LB; END_STRUCT END_TYPE
PROGRAM Main
VAR
  b : LB;
  sbox : BOX;
  fbs : ARRAY[0..0] OF LB;
  p : POINTER TO LB;
  s : STRING(20) := 'hi';
  out : ARRAY[0..7] OF INT;
END_VAR
out[0] := FS('abc');
out[1] := b.M(s := 'member');
out[2] := FS(s);
out[3] := LEN(s);
out[4] := FS(CONCAT(s, 'z'));
out[5] := LEN(s);
out[6] := FS(k);
b('fb');
sbox.fb(s := 'abc');
fbs[0]('xyz');
p := ADR(b);
p^('q');
out[7] := FA(karr);
END_PROGRAM
VAR_GLOBAL CONSTANT
  k : STRING(20) := 'key';
  karr : ARRAY[0..2] OF INT := [1, 2, 3];
END_VAR`,
        {
          headerFileName: "generated.hpp",
          libraries: [
            loadStlibArchive(JSON.parse(JSON.stringify(lib.archive))),
          ],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "library_inout_args",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < 8; ++i)
        std::cout << p.OUT.at(i).get() << (i == 7 ? "\\n" : " ");
    return 0;
}
`,
      });
      expect(stdout).toBe("4 6 3 3 5 3 4 1");
    });
  },
);
