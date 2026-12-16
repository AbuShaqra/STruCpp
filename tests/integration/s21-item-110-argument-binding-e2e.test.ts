// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 110: a named argument claims its slot and the positional
 * ones fill the rest, as codegen binds them; before the fix this call was
 * refused (the STRING was checked against the named BOOL input).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION fa : INT
VAR_INPUT a : STRING(80); c : BOOL; b : INT; END_VAR
fa := b + LEN(a);
END_FUNCTION
PROGRAM Main
VAR s : STRING(80); r : INT; END_VAR
s := 'abc';
r := fa(c := TRUE, s, 7);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 110: positional argument binding", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-110-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("binds the positional arguments to the slots codegen fills", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    std::cout << +p.R << std::endl;
    return 0;
}
`;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode!,
      cppCode: r.cppCode!,
      testName: "s21_110_arg_binding",
      mainCode: main,
    }).trim();
    expect(out).toBe("10");
  });
});
