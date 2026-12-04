// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch G, built with g++ and run: comparison width in the function forms
 * and a subrange operand, REF of a global REFERENCE TO, and a STRUCT extending
 * a library STRUCT with a renamed field.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S18 batch G e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s18g-"));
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

  it("widens a compared constant in operator and function forms", () => {
    const out = run(
      `PROGRAM MAIN
VAR
  b1, b2, b3, b4, b5, b6, b7, b8 : BOOL;
  lw : LWORD := 16#10000000000;
  li : LINT := 1099511627776;
  out : LINT;
END_VAR
b1 := SHL(1, 40) = lw;
b2 := EQ(SHL(1, 40), lw);
b3 := GT(SHL(1, 40), li - 1);
b4 := EQ(MAX(SHL(1, 40), li), li);
b5 := EQ(MIN(SHL(1, 40) + 1, li), li);
b6 := EQ(LIMIT(0, SHL(1, 40), li + 1), li);
b7 := EQ(SEL(TRUE, li, SHL(1, 40)), li);
b8 := EQ(MUX(FALSE, li, SHL(1, 40)), li);
out := 0;
IF b1 THEN out := out + 1; END_IF;
IF b2 THEN out := out + 10; END_IF;
IF b3 THEN out := out + 100; END_IF;
IF b4 THEN out := out + 1000; END_IF;
IF b5 THEN out := out + 10000; END_IF;
IF b6 THEN out := out + 100000; END_IF;
IF b7 THEN out := out + 1000000; END_IF;
IF b8 THEN out := out + 10000000; END_IF;
END_PROGRAM`,
      "s18g_width",
    );
    expect(out).toBe("11111111");
  });

  it("widens an untyped selection nested in a comparison", () => {
    const out = run(
      `PROGRAM MAIN
VAR b : BOOL; li : LINT := 1099511627776; out : LINT; END_VAR
b := EQ(MAX(SHL(1, 40), 1), li);
out := 0;
IF b THEN out := 1; END_IF;
END_PROGRAM`,
      "s18g_nested",
    );
    expect(out).toBe("1");
  });

  it("widens a subrange operand", () => {
    const out = run(
      `TYPE S : DINT(0..2000000); END_TYPE
PROGRAM MAIN
VAR s : S := 1048576; b : BOOL; out : INT; END_VAR
b := ROL(1, 20) = s;
out := 0;
IF b THEN out := 1; END_IF;
END_PROGRAM`,
      "s18g_subrange",
    );
    expect(out).toBe("1");
  });

  it("takes the referent for REF of a global REFERENCE TO", () => {
    const out = run(
      `VAR_GLOBAL
  i : INT := 7;
  r : REFERENCE TO INT;
END_VAR
PROGRAM MAIN
VAR p : REF_TO INT; out : INT; END_VAR
r REF= i;
p := REF(r);
out := p^;
END_PROGRAM`,
      "s18g_ref",
      { features: ["+ref_assign"] },
    );
    expect(out).toBe("7");
  });

  it("extends a library STRUCT with a renamed field", () => {
    const lib = compileStlib(
      [
        {
          fileName: "g.st",
          source: `TYPE S3 : STRUCT x : INT; END_STRUCT END_TYPE
TYPE ST : STRUCT
  a : S3;
  s3 : STRING(3);
END_STRUCT END_TYPE`,
        },
      ],
      {
        name: "glib",
        version: "1.0.0",
        namespace: "glib",
        features: ["+struct_extends"],
      },
    );
    expect(lib.errors).toEqual([]);
    const result = compile(
      `TYPE B EXTENDS ST : STRUCT b : INT; END_STRUCT END_TYPE
PROGRAM MAIN
VAR x : B; out : INT; END_VAR
x.b := 1; x.s3 := 'abc'; out := x.b;
END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        libraries: [lib.archive],
        features: ["+struct_extends"],
      },
    );
    expect(result.errors).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s18g_struct",
        mainCode: `int main() { return 0; }`,
      }),
    ).toBe("");
  });
});
