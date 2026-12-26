// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: the arguments of an Instruction List call are read in the order they
 * are written, also before one whose value instructions with stores give; a
 * VAR_IN_OUT is still bound to the variable itself.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SETS: ReadonlyArray<readonly [string, CompileOptions]> = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
  [
    "twincat",
    {
      dialectIO: nodeDialectIO,
      dialect: JSON.parse(
        fs.readFileSync(
          new URL("../../dialects/twincat3.json", import.meta.url),
          "utf8",
        ),
      ) as DialectProfile,
    },
  ],
];

const POUS = `TYPE ST : STRUCT q : INT := 3; END_STRUCT; AR : ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK F
VAR_INPUT v, w, x : INT; s : ST; ar : AR; r : REAL; t : STRING; END_VAR
VAR_OUTPUT o, sq, first : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT v, w : INT; END_VAR M := v * 100 + w; END_METHOD
sq := s.q; first := ar[0]; o := v * 100 + w + x * 10; IF t = 'ab' THEN o := o + 1000; END_IF
END_FUNCTION_BLOCK
FUNCTION_BLOCK K VAR_IN_OUT v : INT; END_VAR VAR_INPUT w : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
o := v * 100 + w; v := 77; END_FUNCTION_BLOCK
FUNCTION H : INT VAR_INPUT v, w : INT; END_VAR H := v * 100 + w; END_FUNCTION
FUNCTION HI : INT VAR_IN_OUT v : INT; END_VAR VAR_INPUT w : INT; END_VAR HI := v * 100 + w; v := 77; END_FUNCTION
`;
const program = (body: string): string => `PROGRAM Main
VAR a : INT := 3; b : INT := 4; f : F; k : K; s : ST; ar : AR := [3, 4]; t : STRING := 'ab'; END_VAR
VAR_OUTPUT o : INT; END_VAR
${body}
END_PROGRAM
`;
/** The value 5 for w, with 9 stored in a first. */
const W = "w := (\nLD 9\nST a\nLD 5\n)";

const CASES: ReadonlyArray<readonly [string, string, string]> = [
  ["a block's input", `CAL f(v := a, ${W})\nLD f.o\nST o`, "305"],
  ["a FUNCTION's input", `H(v := a, ${W})\nST o`, "305"],
  ["a METHOD's input", `f.M(v := a, ${W})\nST o`, "305"],
  [
    "a standard FUNCTION's input",
    "MAX(IN1 := a, IN2 := (\nLD 4\nST a\nLD 2\n))\nST o",
    "3",
  ],
  ["inputs on both sides", `CAL f(v := a, ${W}, x := a)\nLD f.o\nST o`, "395"],
  ["two inputs before", `CAL f(v := a, x := b, ${W})\nLD f.o\nST o`, "345"],
  [
    "a value given by instructions",
    `CAL f(v := (\nLD a\nADD b\n), ${W})\nLD f.o\nST o`,
    "705",
  ],
  ["under a condition", `LD TRUE\nCALC f(v := a, ${W})\nLD f.o\nST o`, "305"],
  ["in a loop", `L: CAL f(v := a, ${W})\nLD f.o\nST o\nGT 9000\nJMPC L`, "305"],
  [
    "one call in another",
    "CAL f(v := a, w := (\nH(v := a, w := (\nLD 8\nST a\nLD 1\n))\nST b\nLD b\n))\nLD f.o\nST o",
    "601",
  ],
  [
    "an element",
    "CAL f(v := ar[0], w := (\nLD 9\nST ar[0]\nLD 5\n))\nLD f.o\nST o",
    "305",
  ],
  [
    "a whole STRUCT",
    "CAL f(s := s, w := (\nLD 9\nST s.q\nLD 5\n))\nLD f.sq\nST o",
    "3",
  ],
  [
    "a whole ARRAY",
    "CAL f(ar := ar, w := (\nLD 9\nST ar[0]\nLD 5\n))\nLD f.first\nST o",
    "3",
  ],
  [
    "a STRING",
    "CAL f(t := t, w := (\nLD 'x'\nST t\nLD 5\n))\nLD f.o\nST o",
    "1005",
  ],
  // Bound, not copied: 9 * 100 + 5, and the 77 the callee stores
  ["a block's VAR_IN_OUT", `CAL k(v := a, ${W})\nLD k.o\nADD a\nST o`, "982"],
  ["a FUNCTION's VAR_IN_OUT", `HI(v := a, ${W})\nADD a\nST o`, "982"],
  [
    "a VAR_IN_OUT under a condition",
    `LD TRUE\nCALC k(v := a, ${W})\nLD k.o\nADD a\nST o`,
    "982",
  ],
];

describe.skipIf(!hasGpp)("order of IL arguments — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-il-arguments-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (source: string, options: CompileOptions): string => {
    const r = compile(source, { headerFileName: "generated.hpp", ...options });
    expect(r.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `il_arguments_${count++}`,
      extraFlags: ["-O0"],
      mainCode: `#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout << p.O; return 0; }
`,
    });
  };

  it.each(CASES)("%s", (_, body, value) => {
    for (const [name, options] of SETS) {
      expect(run(POUS + program(body), options), name).toBe(value);
    }
  });

  it("a library's inputs are read so and its VAR_IN_OUTs bound", () => {
    const lib = compileStlib([{ source: POUS, fileName: "l.st" }], {
      name: "l",
      version: "1.0.0",
      namespace: "strucpp",
    });
    expect(lib.errors).toEqual([]);
    const libraries = [lib.archive];
    expect(
      run(program(`CAL f(v := a, ${W})\nLD f.o\nST o`), { libraries }),
    ).toBe("305");
    expect(run(program(`H(v := a, ${W})\nST o`), { libraries })).toBe("305");
    expect(
      run(program(`CAL k(v := a, ${W})\nLD k.o\nADD a\nST o`), { libraries }),
    ).toBe("982");
  });
});

describe("errors in IL arguments before instructions", () => {
  it.each([
    [`CAL f(v := nope, ${W})`, "2:12 Undeclared variable 'nope'"],
    [`CAL f(v := t, ${W})`, "2:12 Cannot assign STRING to INT"],
    [`CAL f(vv := a, ${W})`, "2:7 F has no input or output named vv"],
  ])("%s", (body, message) => {
    const offset = program("").split("\n").indexOf("") - 1;
    expect(
      compile(program(`${body}\nLD f.o\nST o`) + POUS).errors.map(
        (e) => `${e.line - offset}:${e.column} ${e.message}`,
      ),
    ).toEqual([message]);
  });
});
