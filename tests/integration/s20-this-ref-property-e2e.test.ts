// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: `THIS.rf.P := 4` and `o := THIS.rf.P`, with `rf` a `REFERENCE TO`
 * member (own or inherited), called the property on the reference wrapper
 * (g++ "has no member named 'set_P'"). They now reach the bound FB, as
 * `rf.P` does, for an in-unit or a library base; `SUPER.rf.P` too.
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
FUNCTION_BLOCK Mid
VAR_INPUT rm : REFERENCE TO LocFB; END_VAR
END_FUNCTION_BLOCK`;

const DERIVED = `FUNCTION_BLOCK D EXTENDS Mid
VAR_INPUT rf : REFERENCE TO LocFB; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Go : INT
THIS.rf.P := 4;
Go := THIS.rf.P;
END_METHOD
THIS.rm.P := 30;
o := Go() + THIS.rm.P + SUPER.rm.P;
SUPER.rm.P := SUPER.rm.P + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : LocFB; b : LocFB; d : D; r : DINT; END_VAR
d.rf REF= a;
d.rm REF= b;
d();
r := d.o * 1000 + a.P * 100 + b.P;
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

describe("S20 item 48: a property through THIS.rf, a REFERENCE TO member", () => {
  it("reaches the bound FB, not the wrapper", () => {
    const result = compile(`${BASES}\n${DERIVED}`);
    expect(result.errors).toEqual([]);
    expect(result.cppCode).toMatch(
      /iec_ref\(this->RF, "rf", [^)]*\)\)?\.set_P\(4\)/,
    );
    expect(result.cppCode).toMatch(
      /iec_ref\(this->RF, "rf", [^)]*\)\)?\.get_P\(\)/,
    );
    expect(result.cppCode).not.toMatch(/this->RF\.(set|get)_P/);
    expect(result.cppCode).not.toMatch(/this->RM\.(set|get)_P/);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-thisref-"));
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

    // o = 4 + 30 + 30; a.P = 4; b.P = 31
    it("with the base in the unit", () => {
      expect(run(`${BASES}\n${DERIVED}`, "s20_thisref_unit")).toBe("64431");
    });

    it("with the base in a library", () => {
      const lib = compileStlib([{ source: BASES, fileName: "lib.st" }], {
        name: "lb",
        version: "1.0.0",
        namespace: "lb",
      });
      expect(lib.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
      expect(run(DERIVED, "s20_thisref_lib", [archive])).toBe("64431");
    });
  });
});
