// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S20 item 82: FB inputs whose EXTENDS chain runs through library
 * blocks. A derived block, of the project or of the library, given to a base
 * input of either builds and runs on a FUNCTION, a library FUNCTION, an FB
 * call and a METHOD. An unrelated block (a user block extending a library
 * one into a user input, a library block into a user or library input)
 * failed g++ unrefused before (`could not convert 'UD' to 'UB'`) and is
 * refused now.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIB = `FUNCTION_BLOCK LB
VAR_OUTPUT q : INT; END_VAR
q := 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK LD EXTENDS LB
q := 2;
END_FUNCTION_BLOCK
FUNCTION_BLOCK LU
VAR_OUTPUT q : INT; END_VAR
q := 9;
END_FUNCTION_BLOCK
FUNCTION LFB : INT
VAR_INPUT x : LB; END_VAR
LFB := x.q;
END_FUNCTION
FUNCTION_BLOCK LH
VAR_INPUT f : LB; END_VAR
VAR_OUTPUT r : INT; END_VAR
r := f.q;
END_FUNCTION_BLOCK`;

const SOURCE = `FUNCTION_BLOCK UD EXTENDS LB
q := 3;
END_FUNCTION_BLOCK
FUNCTION_BLOCK UD2 EXTENDS UD
q := 4;
END_FUNCTION_BLOCK
FUNCTION_BLOCK UB
VAR_OUTPUT q : INT; END_VAR
q := 5;
END_FUNCTION_BLOCK
FUNCTION_BLOCK UH
VAR_INPUT f : UB; END_VAR
METHOD M : INT
VAR_INPUT f : LD; END_VAR
M := f.q;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Fu : INT
VAR_INPUT x : UB; END_VAR
Fu := x.q;
END_FUNCTION
FUNCTION Fb : INT
VAR_INPUT x : LB; END_VAR
Fb := x.q;
END_FUNCTION
FUNCTION Fd : INT
VAR_INPUT x : LD; END_VAR
Fd := x.q;
END_FUNCTION
PROGRAM Main
VAR ud : UD; ud2 : UD2; ub : UB; uh : UH; ld : LD; lu : LU; lh : LH;
  r : ARRAY[1..8] OF INT; END_VAR
ud();
ud2();
ub();
ld();
lu();
r[1] := Fb(x := ud);
r[2] := Fb(ud2);
r[3] := Fb(x := ld);
r[4] := LFB(x := ud2);
r[5] := Fd(x := ld);
lh(f := ud);
r[6] := lh.r;
r[7] := uh.M(f := ld);
r[8] := Fu(x := ub);
END_PROGRAM`;

describe.skipIf(!hasGpp)("S20 item 82: FB inputs through library bases", () => {
  let tempDir: string;
  let pchPath: string;
  let lib: StlibArchive;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-82-"));
    pchPath = createPCH(tempDir);
    const built = compileStlib([{ source: LIB, fileName: "lib.st" }], {
      name: "s20-82-lib",
      version: "1.0.0",
      namespace: "strucpp",
    });
    expect(built.errors).toEqual([]);
    lib = built.archive!;
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  for (const [label, options] of [
    ["default", {}],
    ["strict", { strict: true }],
  ] as const) {
    it(`builds and runs the accepted forms (${label})`, () => {
      const result = compile(SOURCE, {
        ...options,
        headerFileName: "generated.hpp",
        libraries: [lib],
      });
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `s20_82_${label}`,
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN prog;
    prog.run();
    for (int i = 1; i <= 8; ++i) std::cout << static_cast<int>(prog.R[i]) << " ";
    return 0;
}
`,
      });
      expect(stdout).toBe("3 4 2 4 2 3 2 5");
    });
  }

  it("refuses the forms g++ cannot build", () => {
    for (const body of [
      "r[1] := Fu(x := ud);",
      "r[1] := Fd(x := ud);",
      "r[1] := Fu(x := ld);",
      "r[1] := LFB(x := lu);",
      "lh(f := lu);",
      "r[1] := uh.M(f := ud);",
    ]) {
      const source = SOURCE.replace(
        /ud\(\);[\s\S]*END_PROGRAM/,
        `${body}\nEND_PROGRAM`,
      );
      expect({
        body,
        errors: compile(source, { libraries: [lib] }).errors.length,
      }).toEqual({ body, errors: 1 });
    }
  });
});
