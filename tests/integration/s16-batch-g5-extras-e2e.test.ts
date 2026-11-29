// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a METHOD called through a REFERENCE TO property, MUX inputs of
 * different integer widths, and a library block with an interface VAR_IN_OUT.
 * g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = ["+property", "+fb_property", "+reference_to", "+ref_assign"];

describe.skipIf(!hasGpp)("batch G part 5 extras — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16g5x-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    names: string[],
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: FEATURES,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s16g5x_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${names.map((m) => `(long long)p.${m}`).join(` << " " << `)} << std::endl;
    return 0;
}
`,
    });
  };

  it("calls a METHOD through a REFERENCE TO property", () => {
    const out = run(
      `FUNCTION_BLOCK Inner
VAR v : INT := 5; END_VAR
METHOD Get : INT Get := v; END_METHOD
METHOD Add : INT VAR_INPUT k : INT; END_VAR v := v + k; Add := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Outer
VAR i : Inner; END_VAR
PROPERTY P : REFERENCE TO Inner
GET P REF= i; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR o : Outer; r : INT; s : INT; END_VAR
r := o.P.Get();
s := o.P.Add(2) + o.P.Get();
END_PROGRAM
`,
      ["R", "S"],
    );
    expect(out).toBe("5 14");
  });

  it("selects MUX inputs of different integer widths at the widest", () => {
    const out = run(
      `PROGRAM Main
VAR o : LINT; q : LINT; r : DINT; i : INT := 1; l : LINT := 5000000000; END_VAR
o := MUX(2, 1, 2, -9223372036854775807);
q := MUX(2, 1, 2, LINT#5000000000) + MUX(2, i, i, l);
r := MUX(1, i, 70000, i);
END_PROGRAM
`,
      ["O", "Q", "R"],
    );
    expect(out).toBe("-9223372036854775807 10000000000 70000");
  });

  it("passes an interface to a library block's VAR_IN_OUT", () => {
    const lib = compileStlib(
      [
        {
          source: `INTERFACE I_V
METHOD V : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK LUse
VAR_IN_OUT i : I_V; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i.V();
END_FUNCTION_BLOCK
`,
          fileName: "lx.st",
        },
      ],
      {
        name: "lx",
        version: "1.0.0",
        namespace: "strucpp",
        dependencies: BUNDLED,
      },
    );
    expect(lib.errors).toEqual([]);
    const out = run(
      `FUNCTION_BLOCK UV IMPLEMENTS I_V
METHOD V : INT V := 9; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : UV; i : I_V; f : LUse; o : INT; END_VAR
i := u;
f(i := i); o := f.o;
END_PROGRAM
`,
      ["O"],
      [loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)))],
    );
    expect(out).toBe("9");
  });
});
