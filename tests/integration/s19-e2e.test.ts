// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S19 built with g++ and run: a library TYPE alias of REFERENCE TO writes
 * through to its target, a CASE lowered by a library constant runs, and an
 * inline enum folds a literal POU-local constant.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S19 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s19-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(
    source: string,
    name: string,
    options: Parameters<typeof compile>[1] = {},
  ): string {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT << std::endl;
    return 0;
}
`,
    });
  }

  const lib = compileStlib(
    [
      {
        fileName: "l.st",
        source: `TYPE MR : REFERENCE TO INT; END_TYPE
VAR_GLOBAL CONSTANT LK : DINT := 3; END_VAR`,
      },
    ],
    {
      name: "l",
      version: "1.0.0",
      namespace: "l",
      features: ["+reference_to"],
    },
  );
  const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));

  it("writes through a library REFERENCE TO alias", () => {
    const out = run(
      `PROGRAM MAIN
VAR i : INT; r : MR; out : INT; END_VAR
r REF= i;
r := 7;
out := i;
END_PROGRAM`,
      "s19_alias",
      { libraries: [archive], features: ["+reference_to", "+ref_assign"] },
    );
    expect(out).toBe("7");
  });

  it("binds a library REFERENCE TO alias by its REF initial value", () => {
    const out = run(
      `PROGRAM MAIN
VAR i : INT; r : MR := REF(i); out : INT; END_VAR
i := 0;
r := 9;
out := i;
END_PROGRAM`,
      "s19_alias_init",
      { libraries: [archive], features: ["+reference_to", "+ref_assign"] },
    );
    expect(out).toBe("9");
  });

  it("runs a CASE lowered by a library constant", () => {
    const out = run(
      `PROGRAM MAIN
VAR x : DINT; out : INT; END_VAR
x := 3;
out := 0;
CASE x OF LK: out := 1; END_CASE;
END_PROGRAM`,
      "s19_case",
      { libraries: [archive] },
    );
    expect(out).toBe("1");
  });

  it("folds a literal POU constant in an inline enum", () => {
    const out = run(
      `PROGRAM MAIN
VAR CONSTANT C : DINT := 16; END_VAR
VAR e : (A := C, B); out : INT; END_VAR
out := 5;
END_PROGRAM`,
      "s19_enum",
    );
    expect(out).toBe("5");
  });
});
