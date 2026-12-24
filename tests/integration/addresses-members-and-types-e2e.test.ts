// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: addresses, members, function results and TYPE declarations, from the
 * sources and from libraries. Built with g++ and run where a value matters.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features;

type Set3 = "default" | "iec-3" | "twincat";
const options = (set: Set3): { dialect?: string; features?: string[] } =>
  set === "default"
    ? {}
    : set === "iec-3"
      ? { dialect: "iec-3" }
      : { dialect: "iec-3", features: TWINCAT };

const library = (
  name: string,
  source: string,
  set: Set3,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
    ...options(set),
  });
  expect(lib.errors).toEqual([]);
  return lib.archive;
};

const build = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): ReturnType<typeof compile> =>
  compile(source, {
    headerFileName: "generated.hpp",
    libraries,
    ...options(set),
  });

const errorsOf = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): string =>
  build(source, set, libraries)
    .errors.map((e) => e.message)
    .join("\n");

const warningsOf = (source: string, set: Set3 = "default"): string =>
  build(source, set)
    .warnings.map((w) => w.message)
    .join("\n");

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-addrmembers-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The value of Main's `r` after one scan, or the message of its fault. */
const run = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): string => {
  const result = build(source, set, libraries);
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `addr_members_${count++}`,
    mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  try { strucpp::Program_MAIN p; p.run(); std::cout << (long long)p.R.get(); }
  catch (const std::exception& e) { std::cout << "fault: " << e.what(); }
  return 0;
}
`,
  });
};

/** A PROGRAM of the declarations and the body, after `before`. */
const program = (vars: string, body: string, before = ""): string =>
  `${before}
PROGRAM MAIN VAR ${vars} r : INT; END_VAR
${body}
END_PROGRAM`;

describe.skipIf(!hasGpp)("ADR of an alias's variable into a REF_TO", () => {
  it.each([
    ["INT", "7", "r := q^;", "7"],
    ["BOOL", "TRUE", "q^ := FALSE; IF NOT a THEN r := 3; END_IF;", "3"],
    ["TIME", "T#2s", "r := TIME_TO_INT(q^);", "2000"],
    ["LREAL", "2.0", "r := LREAL_TO_INT(q^);", "2"],
    ["STRING(10)", "'abc'", "r := LEN(q^);", "3"],
    ["WSTRING(10)", '"abc"', "r := LEN(q^);", "3"],
  ])("reaches a variable of TYPE AI : %s", (type, value, body, expected) => {
    const source = program(
      `a : AI := ${value}; q : REF_TO AI;`,
      `q := ADR(a); ${body}`,
      `TYPE AI : ${type}; END_TYPE`,
    );
    expect(run(source)).toBe(expected);
  });

  it("as an argument, a member, an element, a result and a global's initial value", () => {
    const source = `TYPE AI : INT; END_TYPE
TYPE S : STRUCT p : REF_TO AI; END_STRUCT END_TYPE
FUNCTION F : INT VAR_INPUT p : REF_TO AI; END_VAR F := p^; END_FUNCTION
FUNCTION G : REF_TO AI VAR_IN_OUT p : AI; END_VAR G := ADR(p); END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT p : REF_TO AI; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT p : REF_TO AI; END_VAR M := p^; END_METHOD
o := p^; END_FUNCTION_BLOCK
VAR_GLOBAL ga : AI := 1000; gq : REF_TO AI := ADR(ga); END_VAR
${program(
  "a : ARRAY[0..1] OF AI := [1, 2]; s1 : S; z : ARRAY[0..1] OF REF_TO AI; q : REF_TO INT; b1 : B;",
  `s1.p := ADR(a[0]); z[1] := ADR(a[1]); q := G(a[0]);
b1(p := ADR(a[1]));
r := s1.p^ + z[1]^ * 10 + q^ * 100 + gq^ + F(ADR(a[1])) + b1.M(p := ADR(a[0])) + b1.o;`,
)}`;
    expect(run(source)).toBe("1126");
  });

  it("in and from a library", () => {
    const lib = library(
      "AliasLib",
      `TYPE AI : INT; END_TYPE
FUNCTION_BLOCK B VAR a : AI := 3; q : REF_TO AI; END_VAR VAR_OUTPUT o : INT; END_VAR
q := ADR(a); o := q^; END_FUNCTION_BLOCK`,
      "default",
    );
    const source = program(
      "a : AI := 7; q : REF_TO AI; b1 : B;",
      "q := ADR(a); b1(); r := q^ + b1.o;",
    );
    expect(run(source, "default", [lib])).toBe("10");
  });
});
