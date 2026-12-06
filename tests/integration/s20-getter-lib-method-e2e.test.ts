// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a PROPERTY getter is a const C++ member, so a GET that calls a METHOD
 * or writes a variable of its instance runs as a method of its own. Only an
 * in-unit base was looked at: through a library base, `P := GR(k := 4)` failed
 * g++ ("passing 'const D' as 'this' argument discards qualifiers"). Library
 * bases are now followed too, two levels deep. Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBRARY = `FUNCTION_BLOCK B0
VAR cnt : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS B0
VAR v : INT := 3; END_VAR
METHOD GR : INT
VAR_INPUT k : INT; END_VAR
v := v + k;
GR := v;
END_METHOD
END_FUNCTION_BLOCK`;

const PROGRAM = `FUNCTION_BLOCK D EXTENDS B
PROPERTY P : INT
GET P := GR(k := 4); END_GET
END_PROPERTY
PROPERTY C : INT
GET cnt := cnt + 1; C := cnt; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; x : INT; y : INT; c : INT; END_VAR
x := d.P;
y := d.P;
c := d.C + d.C;
END_PROGRAM`;

const MAIN = `
#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.X.get() << " " << p.Y.get() << " " << p.C.get() << std::endl;
    return 0;
}
`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "bl",
    version: "1.0.0",
    namespace: "bl",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
};

describe.skipIf(!hasGpp)(
  "S20 item 41: a getter calling a library base METHOD",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-getlib-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    const run = (
      result: ReturnType<typeof compile>,
      testName: string,
    ): string => {
      expect(result.errors).toEqual([]);
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName,
        mainCode: MAIN,
      });
    };

    it("runs the getter as a method through a library base", () => {
      const result = compile(PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library()],
      });
      expect(result.cppCode).toContain("->__GET_D_P(P_result)");
      expect(run(result, "s20_getter_lib")).toBe("7 11 3");
    });

    it("gives what the same blocks give in one unit", () => {
      const result = compile(`${LIBRARY}\n${PROGRAM}`, {
        headerFileName: "generated.hpp",
      });
      expect(run(result, "s20_getter_unit")).toBe("7 11 3");
    });
  },
);
