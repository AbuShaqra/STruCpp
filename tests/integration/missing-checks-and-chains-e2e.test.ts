// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Checks of indices, lists, DREF operands, in/outs that are only read,
 * instances that end with a call and FB_init reads through a METHOD; the
 * debug entries of a PROGRAM held as a member; the time of long chains.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import {
  compileAndRunStandalone,
  compileWithGpp,
  createPCH,
  hasGpp,
} from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const SETS = {
  default: {},
  twincat3: {
    dialectFiles: [
      fileURLToPath(new URL("../../dialects/twincat3.json", import.meta.url)),
    ],
    dialectIO: nodeDialectIO,
  },
  strict: { strict: true },
} satisfies Record<string, Options>;
type SetName = keyof typeof SETS;
const VENDOR: SetName[] = ["default", "twincat3"];

const build = (source: string, set: SetName = "default") =>
  compile(source, { headerFileName: "generated.hpp", ...SETS[set] });
const errorsOf = (...args: Parameters<typeof build>): string[] =>
  build(...args).errors.map((e) => e.message);
const warningsOf = (...args: Parameters<typeof build>): string[] => {
  const r = build(...args);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return r.warnings.map((w) => w.message);
};
const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-missing-checks-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

/** The members `results` of Main after one run. */
const run = (results: string[], ...args: Parameters<typeof build>): string => {
  const r = build(...args);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `t${count++}`,
    mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${results.map((n) => `+p.${n}.get()`).join(' << " " << ')};
}
`,
  });
};

describe("a long chain of constants", () => {
  const terms = (n: number, term: string, op: string): string =>
    Array<string>(n).fill(term).join(op);

  // Evaluating the left side anew at each operator takes minutes at this length
  it("compiles in a time that grows with its length", () => {
    const sum = terms(8000, "1", " + ");
    const start = performance.now();
    for (const source of [
      main(`n : INT := ${sum};`, ""),
      main("d : DINT;", `d := TO_DINT(${sum});`),
      `${main("", "")}VAR_GLOBAL CONSTANT K : INT := ${sum}; END_VAR\n`,
    ]) {
      expect(errorsOf(source)).toEqual([]);
    }
    expect(performance.now() - start).toBeLessThan(25_000);
  }, 120_000);

  it("still refuses a BOOL in it, and takes 0 and 1 beside one", () => {
    expect(warningsOf(main("b : BOOL; i : INT;", "i := 1 + 1 + b;"))).toEqual([
      expect.stringContaining("'+' takes numbers, and a BOOL is none"),
    ]);
    expect(warningsOf(main("b : BOOL;", "b := b = (0 + 1);"))).toEqual([]);
    expect(warningsOf(main("b : BOOL;", "b := b = (1 + 1);"))).toEqual([
      expect.stringContaining("a BOOL is no INT"),
    ]);
  });
});

describe("an index on a value that is no ARRAY", () => {
  const FB = `FUNCTION_BLOCK FB
VAR v : INT; a : A2; END_VAR
PROPERTY PUBLIC PP : INT GET PP := v; END_GET END_PROPERTY
PROPERTY PUBLIC PA : A2 GET PA := a; END_GET END_PROPERTY
METHOD PUBLIC M : INT M := @; END_METHOD
END_FUNCTION_BLOCK
TYPE A2 : ARRAY[0..1] OF INT := [3, 4]; END_TYPE
`;
  const message = (name: string): string =>
    `Cannot index '${name}': a value of type 'INT' is not an ARRAY`;

  it.each(VENDOR)("is refused for a variable and a PROPERTY (%s)", (set) => {
    expect(errorsOf(main("i : INT;", "i[1] := 3;"), set)).toEqual([
      message("i"),
    ]);
    expect(
      errorsOf(
        FB.replace("@", "1") + main("f : FB; n : INT;", "n := f.PP[0];"),
        set,
      ),
    ).toEqual([message("f.PP")]);
    expect(
      errorsOf(FB.replace("@", "PP[0]") + main("f : FB;", "f.M();"), set),
    ).toEqual([message("PP")]);
  });

  it.skipIf(!hasGpp)("is taken for a PROPERTY of an ARRAY type", () => {
    const source =
      FB.replace("@", "PA[0]") +
      main("f : FB; n : INT; m : INT;", "n := f.PA[1]; m := f.M();");
    expect(run(["N", "M"], source)).toBe("4 3");
  });
});

describe("a list with more values than the ARRAY holds", () => {
  it.each(VENDOR)("is refused in an assignment (%s)", (set) => {
    expect(
      errorsOf(main("a : ARRAY[0..1] OF INT;", "a := [1, 2, 3];"), set),
    ).toEqual([
      "Initializer for 'a' has 3 values but the array holds 2. The extra values would be discarded.",
    ]);
  });
});
