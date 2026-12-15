// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 125: a nested REFERENCE TO (`rr^^`) and a whole ARRAY
 * through a pointer (`pa^`) are typed as their target, so the checks apply
 * and correct code builds and runs. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `PROGRAM Main
VAR v : INT := 0; ri : REF_TO INT; rr : REF_TO REF_TO INT;
    ai : ARRAY[0..1] OF INT := [3, 4]; p : POINTER TO INT;
    pa : POINTER TO ARRAY[0..1] OF INT; r : ARRAY[0..1] OF INT;
    out : ARRAY[0..3] OF LINT; END_VAR
ri := REF(v);
rr := REF(ri);
rr^^ := 7;
out[0] := v;
p := ADR(v);
out[1] := p^;
pa := ADR(ai);
r := pa^;
out[2] := r[0];
out[3] := r[1];
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S21 item 125: dereference types", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-125-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs a write through a nested reference and an array through a pointer", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run(); auto& p = c;
    for (int i = 0; i < 4; ++i) std::cout << (i ? " " : "") << +(p.OUT[i]);
    std::cout << std::endl;
    return 0;
}
`;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode!,
      cppCode: r.cppCode!,
      testName: "s21_125_dereftypes",
      mainCode: main,
    }).trim();
    expect(out).toBe("7 7 3 4");
  });

  it("refuses a whole ARRAY of another type through a pointer", () => {
    const r = compile(
      `PROGRAM Main
VAR pa : POINTER TO ARRAY[0..1] OF INT; r : ARRAY[0..1] OF REAL; END_VAR
r := pa^;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes(
          "Cannot store ARRAY[0..1] OF INT in a variable of type ARRAY[0..1] OF REAL",
        ),
      ),
    ).toBe(true);
  });
});
