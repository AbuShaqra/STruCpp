// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * How IL bodies are read: line ends, pragmas, POUs without variables, long
 * bodies, and operands checked whether or not their value is used.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { analyze, compile, parse } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Parameters<typeof compile>[1];

const TWINCAT: Options = {
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};
const SETS: Array<[string, Options]> = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", TWINCAT],
];

/** Line 1 of every source below: what the bodies use. */
const BLOCKS =
  "FUNCTION_BLOCK Fb VAR_INPUT i : INT; b : BOOL; END_VAR VAR_OUTPUT o : INT; END_VAR o := i; END_FUNCTION_BLOCK ";
const main = (body: string): string =>
  `${BLOCKS}PROGRAM Main VAR a : INT := 3; b : INT := 2; n : INT; m : INT; x : BOOL := TRUE; s : STRING; f : Fb; g : ARRAY[0..1] OF Fb; v : ARRAY[0..2] OF INT; END_VAR\n${body}\nEND_PROGRAM\n`;

const repeat = (text: string, times: number): string => text.repeat(times);

interface Case {
  name: string;
  source: string;
  n: number;
}

const CASES: Case[] = [
  {
    name: "lone CR line ends",
    source: main("LD 4 // four\nST n").replace(/\n/g, "\r"),
    n: 4,
  },
  {
    name: "CR LF line ends",
    source: main("LD 4 (* four\n*)\nST n").replace(/\n/g, "\r\n"),
    n: 4,
  },
  {
    name: "a pragma on a line of its own, before the body and in an operand",
    source: main("{region 'x'}\nLD 4\n{region\n'y'}\nADD {z} 1\nST n"),
    n: 5,
  },
  {
    name: "quotes and comment marks in pragmas",
    source:
      `{don't}\n{5" pipe}\n{ http://x }\n${main("LD 4\n{ (* }\nST n")}`.toUpperCase(),
    n: 4,
  },
  {
    name: "C++ code of an earlier POU",
    source: `FUNCTION E : INT VAR i : INT; END_VAR\n{external int k = 4; int *p = &k; int c = (*p); I = c; }\nE := i;\nEND_FUNCTION\n${main("LD 0\nE()\nST n")}`,
    n: 4,
  },
  {
    name: "a POU without variables, in ST and in IL, with a jump",
    source: `FUNCTION G : INT\nG := 1;\nEND_FUNCTION\nFUNCTION H : INT\nLD TRUE\nJMPC L\nLD 7\nST H\nJMP E\nL: LD 4\nST H\nE:\nEND_FUNCTION\n${main("n := G() * 10 + H();")}`,
    n: 14,
  },
  {
    name: "a long sum",
    source: main(`LD 0\n${repeat("ADD a\n", 1000)}ST n`),
    n: 3000,
  },
  {
    name: "a long chain of alternating operators",
    source: main(`LD 0\n${repeat("ADD a\nDIV 2\n", 300)}ST n`),
    n: 2,
  },
  {
    name: "functions, NOTs and parentheses, one in another",
    source: main(
      `LD -4\n${repeat("ABS\n", 300)}ST n\nLD x\n${repeat("NOT\n", 301)}ST x\nLD a\n${repeat("ADD( 1\n", 200)}${repeat(")\n", 200)}ST m\nLD n\nMUL m\nST n`,
    ),
    n: 812,
  },
  {
    name: "operators of one precedence from the left",
    source: main(
      "LD 20\nSUB a\nSUB b\nADD 1\nDIV 5\nMUL a\nMOD 4\nSUB( a\nSUB b\n)\nST n",
    ),
    n: 0,
  },
  {
    name: "values nothing reads",
    source: main("LD a\nLD v\nLD f\nLD g[1]\nLD s\nLD v[1]\nLD 4\nST n\nLD n"),
    n: 4,
  },
];

describe.skipIf(!hasGpp)("values of IL bodies", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-il-scan-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(CASES.map((c, i) => [c.name, i] as const))(
    "%s",
    (_name, i) => {
      const { source, n } = CASES[i]!;
      for (const [, options] of SETS) {
        expect(compile(source, options).errors).toEqual([]);
      }
      const result = compile(source, { headerFileName: "generated.hpp" });
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        mainCode: `#include <iostream>\n#include "generated.hpp"\nint main() { strucpp::${/Program_Main/i.exec(result.headerCode)![0]} p; p.run(); std::cout << +p.N.get(); }`,
        testName: `il_scan_${i}`,
      });
      expect(out.trim()).toBe(String(n));
    },
    120_000,
  );
});

describe("IL operands", () => {
  const errorsOf = (body: string, options: Options = {}): string[] =>
    compile(main(body), { fileName: "il.st", ...options }).errors.map(
      (e) => `${e.line - 1}:${e.column} ${e.message}`,
    );
  const one = (found: string, operator: string): string =>
    `Unexpected '${found}' in the operand of ${operator}: an IL instruction has one operand and a line of its own`;

  it.each([
    ["LD 4 ST n", `1:6 ${one("ST", "LD")}`],
    ["LD 4 garbage ! ?\nLD 5\nST n", `1:14 ${one("!", "LD")}`],
    ["LD n n\nST m", `1:6 ${one("n", "LD")}`],
    ["LD a\nADD END_STRUCT\nST n", `2:5 ${one("END_STRUCT", "ADD")}`],
    ["LD a\nADD( b b )\nST n", `2:8 ${one("b", "ADD")}`],
    ["LD a, b\nST n", `1:5 ${one(",", "LD")}`],
    ["LD a\nST n := a", `2:6 ${one(":=", "ST")}`],
    ["LD a\nST n;", `2:5 ${one(";", "ST")}`],
    ["LD a +\nST n", "1:4 The operand of LD is incomplete: a +"],
    ["LD a\nST 4", "2:4 ST needs a variable, not 4"],
    ["LD x\nS a + b", "2:3 S needs a variable, not a + b"],
    ["CAL f(\n  i := a b,\n  b := x)", `2:10 ${one("b", "CAL")}`],
    ["CAL f(i := a,\n  o => 4)", "2:8 CAL needs a variable, not 4"],
    ["LD a\nMAX b b", `2:7 ${one("b", "MAX")}`],
    ["LD nope", "1:4 Undeclared variable 'nope'"],
    ["LD nope\nLD 5\nST n", "1:4 Undeclared variable 'nope'"],
    ["LD a\nADD nope\nCAL f(i := 1)", "2:5 Undeclared variable 'nope'"],
    ["LD g[nope]\nLD 5\nST n", "1:6 Undeclared variable 'nope'"],
    ["JMP E\nLD nope\nE:", "2:4 Undeclared variable 'nope'"],
  ])("%j", (body, message) => {
    for (const [, options] of SETS) {
      expect(errorsOf(body, options)).toEqual([message]);
    }
  });

  it("types of a value nothing reads", () => {
    expect(errorsOf("LD a\nADD s")).toEqual([
      expect.stringMatching(/^2:5 Operator '\+' does not apply to STRING/),
    ]);
  });

  it("counts lone CR line ends", () => {
    expect(
      compile(main("LD 4 // c\nST nope").replace(/\n/g, "\r")).errors.map(
        (e) => `${e.line}:${e.column} ${e.message}`,
      ),
    ).toEqual(["3:4 Undeclared variable 'nope'"]);
  });

  it("C++ code in a body", () => {
    expect(errorsOf("LD 4\n{external int c; }\nST n")).toEqual([
      expect.stringMatching(/^2:1 \{external\} is not supported in an IL body/),
    ]);
  });

  it("only a warning in a FUNCTION no PROGRAM uses, in the TwinCAT set", () => {
    const source = `FUNCTION Lone : INT\nVAR n : INT; END_VAR\nLD n n\nST Lone\nEND_FUNCTION\n${main("n := 1;")}`;
    const result = compile(source, TWINCAT);
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      expect.stringContaining("no PROGRAM uses FUNCTION 'Lone'"),
    ]);
    expect(compile(source).errors).toHaveLength(1);
    expect(
      compile(source.replace("n := 1;", "n := Lone();"), TWINCAT).errors.map(
        (e) => `${e.line}:${e.column}`,
      ),
    ).toEqual(["3:6"]);
  });
});

describe("pragmas of IL bodies", () => {
  it("are reported as ignored where they are written", () => {
    const { warnings } = compile(main("{region 'x'}\nLD {y} 4\nST n\n{don't}"));
    expect(
      warnings.map((w) => `${w.line - 1}:${w.column} ${w.message}`),
    ).toEqual([
      "1:1 Pragma ignored: {region 'x'}",
      "2:4 Pragma ignored: {y}",
      "4:1 Pragma ignored: {don't}",
    ]);
  });

  it("choose the instructions, or are refused", () => {
    const source = main("LD 4\n{IF defined (X)}\nLD 5\n{END_IF}\nST n");
    expect(compile(source, TWINCAT).errors).toEqual([]);
    for (const options of [{}, { dialect: "iec-3" }]) {
      expect(
        compile(source, options).errors.map((e) => `${e.line - 1}:${e.column}`),
      ).toEqual(["2:1", "4:1"]);
      expect(compile(source, options).errors[0]!.message).toMatch(
        /^Conditional compilation pragmas are not supported: \{IF defined \(X\)\}; they need the feature/,
      );
    }
  });
});

describe("nesting too deep for the parser", () => {
  const calls = `${repeat("ABS(", 2000)}a${repeat(")", 2000)}`;
  const TOO_DEEP = /^Nested too deeply to be compiled/;

  it("is one error at a line, in ST", () => {
    const source = main(`n := 1;\nn := ${calls};`);
    for (const errors of [
      compile(source).errors,
      analyze(source).errors,
      parse(source).errors,
    ]) {
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({
        line: 3,
        message: expect.stringMatching(TOO_DEEP) as string,
      });
    }
    expect(compile(main("n := 1;")).errors).toEqual([]);
  });

  it("in an additional file and in a test file", () => {
    const deep = `FUNCTION D : INT VAR a : INT; END_VAR\nD := ${calls};\nEND_FUNCTION\n`;
    expect(
      compile(main("n := 1;"), {
        additionalSources: [{ source: deep, fileName: "deep.st" }],
      }).errors,
    ).toEqual([
      expect.objectContaining({
        file: "deep.st",
        line: 2,
        message: expect.stringMatching(TOO_DEEP) as string,
      }),
    ]);
    const { errors } = parseTestFile(
      `TEST 'deep'\nVAR a : INT; END_VAR\na := ${calls};\nEND_TEST\n`,
      "deep_test.st",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toMatch(TOO_DEEP);
  });

  it("and in an IL operand", () => {
    expect(compile(main(`LD ${calls}\nST n`)).errors).toEqual([
      expect.objectContaining({
        line: 2,
        column: 4,
        message: "The operand of LD is nested too deeply",
      }),
    ]);
  });
});
