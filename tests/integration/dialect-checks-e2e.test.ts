// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Forms of IEC 61131-3 Ed. 3 and of single dialect features, accepted and refused as their feature says.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const DEFAULT: Partial<CompileOptions> = {};
const TC: Partial<CompileOptions> = { features: TWINCAT };
const iec = (...features: string[]): Partial<CompileOptions> => ({
  dialect: "iec-3",
  features,
});

const errorsOf = (source: string, options: Partial<CompileOptions>): string[] =>
  compile(source, options).errors.map(
    (e) => `${e.line}:${e.column} ${e.message}`,
  );

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

/** Programs whose variable `r` holds `expected` after three cycles. */
interface Case {
  name: string;
  source: string;
  expected: string;
  options?: Partial<CompileOptions>[];
}

const RUNS: Case[] = [
  {
    name: "/* */ comments, nested, with quotes and marks of the other kind",
    source: `/* head /* nested */ still (* */
PROGRAM Main
VAR r : INT; /* it's r */ s : STRING := '/*'; w : WSTRING := "/*"; END_VAR
(* a /* b *) r := r + 6 /* div */ / 2; /* END_PROGRAM
FUNCTION x */ // /*
IF s = '/*' THEN r := r + 1; END_IF;
END_PROGRAM
`,
    expected: "12",
    options: [iec(), DEFAULT, TC],
  },
  {
    name: "/* */ and nested comments in an IL body",
    source: main(
      "r : INT;",
      `/* first ST 1; */
  LD r /* x */
  ADD 2 /* multi
  line LD 5 */
(* a (* b *) c *)
  ST r`,
    ),
    expected: "6",
    options: [iec(), DEFAULT],
  },
  {
    name: "C++ code with (*p) in an external pragma",
    source: main(
      "r : INT;",
      "{external int q = 3; int *p = &q; R = (*p) + 1; /* it's /* x */ }",
    ),
    expected: "4",
  },
];

describe.skipIf(!hasGpp)("dialect checks: programs that run", () => {
  let dir: string;
  let pchPath: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-dialect-checks-"));
    pchPath = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  RUNS.forEach(({ name, source, expected, options = [DEFAULT] }, i) => {
    it(
      name,
      () => {
        const built = new Map<string, string>();
        for (const option of options) {
          const result = compile(source, option);
          expect(result.errors).toEqual([]);
          // The same C++ is built once
          const code = result.headerCode + result.cppCode;
          const out =
            built.get(code) ??
            compileAndRunStandalone({
              tempDir: dir,
              pchPath,
              headerCode: result.headerCode,
              cppCode: result.cppCode,
              testName: `dialect_checks_${i}_${built.size}`,
              mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  for (int i = 0; i < 3; i++) p.run();
  std::cout << (long long)p.R.get() << "\\n";
  return 0;
}
`,
            }).trim();
          built.set(code, out);
          expect(out).toBe(expected);
        }
      },
      60_000,
    );
  });
});

describe("dialect checks: refusals", () => {
  it("reports an unclosed /* at its start", () => {
    for (const body of ["/* x", "/* x *) r := 1;"]) {
      expect(errorsOf(main("r : INT;", body), iec())[0]).toBe(
        "3:1 Unclosed block comment",
      );
    }
  });
});
