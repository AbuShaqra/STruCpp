// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `{attribute 'qualified_only'}` on a list of several blocks,
 * `{attribute 'linkalways'}` on what no PROGRAM uses, and a STRING length
 * named by a constant under iec-3.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const check = (
  source: string,
  options: Partial<CompileOptions> = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, options);
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-attr-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir !== "") fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The value of `x` of PROGRAM Main after one run. */
const run = (
  testName: string,
  source: string,
  options: Partial<CompileOptions>,
): string => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  expect(r.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName,
    mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << static_cast<long>(p.X.get()) << std::endl;
    return 0;
}
`,
  });
};

const QUALIFIED = "{attribute 'qualified_only'}\n";
const main = (expression: string): string =>
  `PROGRAM Main\nVAR x : INT; END_VAR\nx := ${expression};\nEND_PROGRAM\n`;

describe("{attribute 'qualified_only'} on a list of several blocks", () => {
  const LIST = `${QUALIFIED}VAR_GLOBAL a : INT := 1; END_VAR
VAR_GLOBAL CONSTANT b : INT := 2; END_VAR
VAR_GLOBAL c : ARRAY[1..b] OF INT := [3, 4]; END_VAR
`;
  const gvl = {
    fileName: "GVL.st",
    features: ["+named_global_lists"],
  };

  it("hides the bare names of every block", () => {
    expect(check(LIST + main("a + b + c[1]"), gvl).errors).toEqual([
      "Undeclared variable 'a'",
      "Undeclared variable 'b'",
      "Undeclared variable 'c'",
    ]);
  });

  it("does so in an additional source and in the default set", () => {
    expect(
      check(main("b"), {
        fileName: "Main.st",
        additionalSources: [{ fileName: "GVL.st", source: LIST }],
      }).errors,
    ).toEqual(["Undeclared variable 'b'"]);
  });

  it("is ignored with a warning under iec-3", () => {
    const r = check(LIST + main("a + b"), { ...gvl, dialect: "iec-3" });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toContain(
      "Pragma ignored: {attribute 'qualified_only'}",
    );
  });

  it("leaves other lists and blocks before the attribute bare", () => {
    const other = "VAR_GLOBAL d : INT := 1; END_VAR\n";
    expect(
      check(`${other}${LIST}${main("d + e")}`, {
        ...gvl,
        additionalSources: [
          {
            fileName: "PLAIN.st",
            source: "VAR_GLOBAL e : INT; END_VAR",
          },
        ],
      }).errors,
    ).toEqual([]);
  });

  it("does not reach the lists of a TYPE's attribute", () => {
    expect(
      check(
        `${QUALIFIED}TYPE E : (Aa, Bb); END_TYPE
VAR_GLOBAL f : INT; END_VAR
${main("f")}`,
        gvl,
      ).errors,
    ).toEqual([]);
  });

  it.skipIf(!hasGpp)("reads every block through the list name", () => {
    expect(
      run(
        "list_blocks",
        LIST + main("GVL.a + 10 * GVL.b + 100 * GVL.c[2]"),
        gvl,
      ),
    ).toBe("421");
  });
});
