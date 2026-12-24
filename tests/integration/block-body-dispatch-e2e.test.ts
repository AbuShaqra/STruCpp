// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A block called through a reference of its base's type runs its own body:
 * the call of a FUNCTION_BLOCK is bound dynamically, as a METHOD's is.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const BASE = `FUNCTION_BLOCK FA
VAR_INPUT i : INT; END_VAR VAR_OUTPUT n : INT; END_VAR
n := i + 1;
END_FUNCTION_BLOCK
FUNCTION FIO : INT VAR_IN_OUT p : FA; END_VAR p(i := 2); FIO := p.n; END_FUNCTION
`;
const DERIVED = `FUNCTION_BLOCK FB EXTENDS FA
n := i + 100;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB
VAR_TEMP t : INT := 5; END_VAR
n := i + 1000 + t; t := 9;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FC
SUPER();
n := n + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FINAL FE EXTENDS FA
n := i + 50;
END_FUNCTION_BLOCK
FUNCTION FREF : INT VAR_INPUT p : REF_TO FA; END_VAR p^(i := 2, n => FREF); END_FUNCTION
`;
const MAIN = `PROGRAM Main VAR a : FA; b : FB; c : FC; d : FD; e : FE; r : ARRAY[0..9] OF INT; END_VAR
r[0] := FIO(a); r[1] := FIO(b); r[2] := FIO(c); r[3] := FIO(d); r[4] := FIO(e);
r[5] := FREF(REF(a)); r[6] := FREF(REF(b)); r[7] := FREF(REF(c)); r[8] := FREF(REF(d)); r[9] := FREF(REF(e));
END_PROGRAM`;

describe.skipIf(!hasGpp)("a block body called through its base", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-body-dispatch-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (source: string, options: Parameters<typeof compile>[1]) => {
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
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 10; ++i) std::cout << static_cast<int>(p.R.at(i)) << " ";
}`,
      testName: `body_${n++}`,
    }).trim();
  };
  const expected = "3 102 1007 1008 52 3 102 1007 1008 52";

  it.each([[{}], [{ dialect: "iec-3" }]])(
    "runs the derived block's body, %o",
    (options) => {
      expect(run(BASE + DERIVED + MAIN, options)).toBe(expected);
    },
  );

  it("runs it for a block that extends a library's", () => {
    const lib = compileStlib([{ source: BASE, fileName: "la.st" }], {
      name: "LA",
      version: "1.0.0",
      namespace: "LA",
    });
    expect(lib.success).toBe(true);
    expect(run(DERIVED + MAIN, { libraries: [lib.archive] })).toBe(expected);
  });
});
