// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a property of the FB a base's `REFERENCE TO` member refers to, read or
 * written in a derived FB (`rf.P := 7` in `D EXTENDS Mid`), went to the
 * reference wrapper (g++ "has no member named 'set_P'"). It now reaches the
 * bound FB, as an own reference does, for an in-unit or a library base.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BASES = `FUNCTION_BLOCK LocFB
VAR v : INT; END_VAR
PROPERTY P : INT
GET P := v; END_GET
SET v := P; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base0
VAR_INPUT rf : REFERENCE TO LocFB; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Mid EXTENDS Base0
END_FUNCTION_BLOCK`;

const DERIVED = `FUNCTION_BLOCK D EXTENDS Mid
VAR_OUTPUT o : INT; END_VAR
METHOD Bump : INT
rf.P := rf.P + 5;
Bump := rf.P;
END_METHOD
METHOD Loc : INT
VAR rf : LocFB; END_VAR
rf.P := 3;
Loc := rf.P;
END_METHOD
rf.P := 7;
o := rf.P + 1;
o := o + Bump() + Loc();
END_FUNCTION_BLOCK
PROGRAM Main
VAR l : LocFB; d : D; r : INT; END_VAR
d.rf REF= l;
d();
r := l.P * 100 + d.o;
END_PROGRAM`;

const MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.R.get() << std::endl;
    return 0;
}
`;

describe("S20 item 37: a property through an inherited REFERENCE TO", () => {
  it("reaches the bound FB, not the wrapper", () => {
    const result = compile(`${BASES}\n${DERIVED}`);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toMatch(/iec_ref\(RF, "rf", [^)]*\)\.set_P\(7\)/);
    expect(result.cppCode).not.toMatch(/^\s*RF\.set_P\(7\)/m);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-inhref-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (
      source: string,
      name: string,
      libraries: StlibArchive[] = [],
    ): string => {
      const result = compile(source, {
        headerFileName: "generated.hpp",
        libraries,
      });
      expect(result.errors).toEqual([]);
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: name,
        mainCode: MAIN,
      });
    };

    it("with the bases in the unit", () => {
      expect(run(`${BASES}\n${DERIVED}`, "s20_inhref_unit")).toBe("1223");
    });

    it("with the bases in a library", () => {
      const lib = compileStlib([{ source: BASES, fileName: "lib.st" }], {
        name: "lb",
        version: "1.0.0",
        namespace: "lb",
      });
      expect(lib.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
      expect(run(DERIVED, "s20_inhref_lib", [archive])).toBe("1223");
    });
  });
});
