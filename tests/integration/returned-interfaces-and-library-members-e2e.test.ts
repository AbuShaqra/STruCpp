// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Interfaces that reach a returned instance, aliases of the long date and time
 * types, a library's bit constants and RETAIN members, comparisons of two
 * STRUCT types, calls of undeclared names, and these checks in test files.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const build = (source: string, options: Options = {}) =>
  compile(source, { headerFileName: "generated.hpp", ...options });
const errorsOf = (source: string, options?: Options): string[] =>
  build(source, options).errors.map((e) => e.message);
const library = (source: string): StlibArchive => {
  const l = compileStlib([{ source, fileName: "l.st" }], {
    name: "L1",
    version: "1.0.0",
    namespace: "l1",
  });
  expect(l.errors.map((e) => e.message)).toEqual([]);
  return JSON.parse(JSON.stringify(l.archive)) as StlibArchive;
};
const main = (vars: string, body = ""): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-returned-"));
  if (hasGpp) pchPath = createPCH(tempDir);
}, 60_000);
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

/** Builds `source`, runs one cycle and gives what `print` writes. */
const run = (
  testName: string,
  source: string,
  print: string,
  options: Options = {},
): string => {
  const r = build(source, options);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName,
    mainCode: `#include <iostream>
int main() { using namespace strucpp; Program_MAIN p; p.run(); std::cout ${print}; return 0; }`,
  }).trim();
};

describe("a call of a name that is no FUNCTION", () => {
  it.each(["F", "C", "T", "W", "KB", "WHY", "ANY_INT", "IS_ALPHA"])(
    "refuses %s(1)",
    (name) => {
      expect(errorsOf(main("n : INT;", `n := ${name}(1);`))).toEqual([
        `Undeclared function '${name}'`,
      ]);
    },
  );

  it.each(["INT", "DT", "DATE", "STRING"])("refuses the type %s(1)", (name) => {
    expect(errorsOf(main("n : INT;", `n := ${name}(1);`))).toEqual([
      `Cannot call '${name}': it is a type, not a function or function block instance`,
    ]);
  });

  it("keeps the runtime's functions and a FUNCTION of such a name", () => {
    expect(
      errorsOf(
        `FUNCTION F : INT VAR_INPUT i : INT; END_VAR F := i; END_FUNCTION
${main("n : INT; t : TIME; l : LINT;", "n := F(1); t := TIME(); l := TIME_TO_US(t);")}`,
      ),
    ).toEqual([]);
  });
});
