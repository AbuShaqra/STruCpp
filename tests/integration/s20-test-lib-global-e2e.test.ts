// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a TEST naming a library global the library emits under another C++
 * name (`Sqrt` beside `Sqrt_` is `SQRT__`) spelled it by its declared name:
 * `ASSERT_EQ(Sqrt, 4)` emitted `SQRT`, the runtime function (g++ "unresolved
 * overloaded function type"). The test now reaches the global the program
 * reads; a plain library global and the `Sqrt_` beside it are unchanged.
 */

import { describe, it, expect } from "vitest";
import { compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

const LIBRARY = `VAR_GLOBAL
  Sqrt : INT := 4;
  Sqrt_ : INT := 9;
  Plain : INT := 2;
END_VAR
FUNCTION LibF : INT
LibF := Sqrt * 100 + Sqrt_ * 10 + Plain;
END_FUNCTION`;

const SOURCE = `PROGRAM Main
VAR r : INT; END_VAR
r := LibF();
END_PROGRAM`;

describe.skipIf(!hasGpp)("S20 item 50: a library global in a TEST", () => {
  it("reads and writes it through the C++ name the program uses", () => {
    const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
      name: "sq",
      version: "1.0.0",
      namespace: "sq",
    });
    expect(lib.errors).toEqual([]);
    const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: SOURCE,
      testST: `
TEST 'library globals'
  VAR m : Main; END_VAR
  ASSERT_EQ(Sqrt, 4);
  ASSERT_EQ(Sqrt_, 9);
  ASSERT_EQ(Plain, 2);
  Sqrt := 5;
  m();
  ASSERT_EQ(m.r, 592);
END_TEST
`,
      testFileName: "test_lib_global.st",
      isTestBuild: true,
      tempDirPrefix: "strucpp-s20-testlibglob-",
      compileOptions: { libraries: [archive] },
    });
    expect(stdout).toContain("1 passed");
    expect(exitCode).toBe(0);
  });
});
