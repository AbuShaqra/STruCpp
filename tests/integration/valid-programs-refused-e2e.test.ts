// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Valid programs that were refused: a block's own METHOD named like a
 * PROGRAM, subranges as duration factors, selections of an alias, PROPERTYs
 * of a call result and in/outs of a REFERENCE TO.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const file = (relative: string): string =>
  fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const STD = JSON.parse(
  fs.readFileSync(file("libs/iec-std-functions.stlib"), "utf-8"),
) as StlibArchive;
const SETS = {
  default: {},
  twincat3: {
    dialectFiles: [file("dialects/twincat3.json")],
    dialectIO: nodeDialectIO,
  },
  "iec-3": { dialect: "iec-3" },
} satisfies Record<string, Options>;
type SetName = keyof typeof SETS;
const ALL: SetName[] = ["default", "twincat3", "iec-3"];
const VENDOR: SetName[] = ["default", "twincat3"];

const build = (
  source: string,
  set: SetName = "default",
  libraries: StlibArchive[] = [],
) =>
  compile(source, {
    headerFileName: "generated.hpp",
    ...SETS[set],
    libraries: [STD, ...libraries],
  });
const errorsOf = (...args: Parameters<typeof build>): string[] =>
  build(...args).errors.map((e) => e.message);
const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-valid-refused-"));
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

const PROGRAM_NM =
  "PROGRAM Nm VAR_INPUT a : INT; END_VAR a := 100; END_PROGRAM\n";
const COUNTER = `FUNCTION_BLOCK A0 VAR v : INT; END_VAR
METHOD PUBLIC nm v := v + 1; END_METHOD
END_FUNCTION_BLOCK
`;
const DERIVED = `FUNCTION_BLOCK B EXTENDS A0
METHOD PUBLIC go : INT nm(); go := v; END_METHOD
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("a block's own member named like a PROGRAM", () => {
  it.each(ALL)("calls the inherited METHOD (%s)", (set) => {
    const source = `${PROGRAM_NM}${COUNTER}${DERIVED}${main("b1 : B; r : INT;", "r := b1.go();")}`;
    expect(run(["R"], source, set)).toBe("1");
  });

  it.each(ALL)("calls a library base's METHOD (%s)", (set) => {
    const lib = compileStlib([{ source: COUNTER, fileName: "l.st" }], {
      name: "L1",
      version: "1.0.0",
      namespace: "l1",
    });
    expect(lib.errors.map((e) => e.message)).toEqual([]);
    const source = `${PROGRAM_NM}${DERIVED}${main("b1 : B; r : INT;", "r := b1.go();")}`;
    expect(run(["R"], source, set, [lib.archive])).toBe("1");
  });

  it.each(ALL)("calls it with arguments and for its value (%s)", (set) => {
    const source = `${PROGRAM_NM}FUNCTION_BLOCK B
METHOD PUBLIC nm : INT VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR nm := i * 2; o := 1; END_METHOD
METHOD PUBLIC go : INT VAR k : INT; END_VAR go := nm(i := 4, o => k) + nm(2) + k; nm(1); END_METHOD
END_FUNCTION_BLOCK
${main("b1 : B; r : INT;", "r := b1.go();")}`;
    expect(run(["R"], source, set)).toBe("13");
  });

  it.each(VENDOR)("calls an ACTION, also from the body (%s)", (set) => {
    const source = `${PROGRAM_NM}FUNCTION_BLOCK B VAR_OUTPUT v : INT; END_VAR
METHOD PUBLIC go nm(); END_METHOD
nm();
ACTION nm : v := v + 1; END_ACTION
END_FUNCTION_BLOCK
${main("b1 : B; r : INT;", "b1(); b1.go(); r := b1.v;")}`;
    expect(run(["R"], source, set)).toBe("2");
  });

  it("calls a PROGRAM's own METHOD", () => {
    const source = `${PROGRAM_NM}PROGRAM Main VAR r : INT; END_VAR
METHOD nm r := r + 1; END_METHOD
nm();
END_PROGRAM
`;
    expect(run(["R"], source, "twincat3")).toBe("1");
  });

  it("writes a METHOD's result and reads a PROPERTY of that name", () => {
    const source = `TYPE S : STRUCT a : INT; END_STRUCT; END_TYPE
${PROGRAM_NM}FUNCTION_BLOCK B
METHOD PUBLIC nm : S nm.a := 4; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C VAR s1 : S; END_VAR
PROPERTY PUBLIC nm : S GET nm := s1; END_GET END_PROPERTY
METHOD PUBLIC go : INT s1.a := 9; go := nm.a; END_METHOD
END_FUNCTION_BLOCK
${main("b1 : B; c1 : C; o : S; r, q, w : INT;", "o := b1.nm(); r := o.a; q := c1.go(); w := Nm.a;")}`;
    expect(run(["R", "Q", "W"], source, "twincat3")).toBe("4 9 0");
  });

  it("still reaches a PROGRAM no member hides", () => {
    const source = `PROGRAM Nm VAR_OUTPUT q : INT; END_VAR q := q + 1; END_PROGRAM
FUNCTION_BLOCK B
METHOD PUBLIC go : INT Nm(); go := Nm.q; END_METHOD
END_FUNCTION_BLOCK
${main("b1 : B; r : INT;", "r := b1.go();")}`;
    expect(run(["R"], source, "twincat3")).toBe("1");
    expect(errorsOf(source).join("\n")).toContain(
      "a call of PROGRAM NM from another POU needs the feature program_methods",
    );
  });
});
