// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: subrange checks of captured outputs, arguments, PROPERTY stores,
 * read-only in-outs, defaults of TYPEs and STRUCT fields, and CONFIGURATION
 * globals, from the sources and from a library.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TYPES = `TYPE S1 : INT(-100..100); SU : USINT(1..250); SF : INT(0..32767); END_TYPE
`;
const POUS = `FUNCTION FO : INT VAR_OUTPUT o : SU; END_VAR o := 7; FO := 1; END_FUNCTION
FUNCTION FI : INT VAR_INPUT x : S1; END_VAR FI := x; END_FUNCTION
FUNCTION FF : INT VAR_INPUT x : SF; END_VAR FF := x; END_FUNCTION
FUNCTION FL : INT VAR_INPUT x : ARRAY[0..1] OF S1; END_VAR FL := x[1]; END_FUNCTION
FUNCTION FC : INT VAR_IN_OUT CONSTANT c : S1; END_VAR FC := c; END_FUNCTION
FUNCTION FU : INT VAR_OUTPUT o : UINT; END_VAR o := 65535; END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT x : S1; END_VAR
VAR v : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT x1 : S1; END_VAR VAR_OUTPUT o : SU; END_VAR o := 7; M := x1; END_METHOD
METHOD PUBLIC C : INT VAR_IN_OUT CONSTANT c1 : S1; END_VAR C := c1; END_METHOD
PROPERTY PUBLIC P : S1 GET P := v; END_GET SET v := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("subrange stores and defaults — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-subrange-args-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Run each statement list as a CASE branch of its own on a new instance: "r" or the fault, per branch. */
  const runCases = (
    source: string,
    vars: string,
    cases: readonly string[],
    options: CompileOptions = {},
  ): string[] => {
    const body = cases.map((c, i) => `${i + 1}: ${c}`).join("\n");
    const result = compile(
      `${source}PROGRAM Main VAR k : INT; r : LINT; ${vars} END_VAR
CASE k OF
${body}
END_CASE;
END_PROGRAM
`,
      { headerFileName: "generated.hpp", ...options },
    );
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `subrange_args_${count++}`,
      mainCode: `
#include <iostream>
int main() {
    for (int k = 1; k <= ${cases.length}; ++k) {
        try { strucpp::Program_MAIN p; p.K = k; p.run(); std::cout << p.R << "|"; }
        catch (const std::exception& e) { std::string t = e.what(); std::cout << t.substr(0, t.find(" in MAIN")) << "|"; }
    }
    return 0;
}
`,
    })
      .trim()
      .split("|")
      .filter((l) => l !== "");
  };

  const VARS = `u8 : USINT; d : DINT; a : ARRAY[0..1] OF USINT; u : UINT := 65535; w : DINT := 65536; q : LREAL := -40000.5; h : LREAL := 40000.5; ok : LREAL := 7.9; i : INT := 400; s : S1 := 40; ad : ARRAY[0..1] OF DINT := [1, 65536]; b1 : FB; fo : DINT;`;

  const sources = { "from the sources": false, "from a library": true };
  for (const [label, fromLibrary] of Object.entries(sources)) {
    const setUp = (): [string, CompileOptions] => {
      if (!fromLibrary) return [TYPES + POUS, {}];
      const lib = compileStlib([{ source: TYPES + POUS, fileName: "l.st" }], {
        name: "LA",
        version: "1.0.0",
        namespace: "LA",
      });
      expect(lib.errors).toEqual([]);
      return ["", { libraries: [lib.archive] }];
    };

    it(`captures an output without checking the caller's old value (${label})`, () => {
      const [source, options] = setUp();
      expect(
        runCases(
          source,
          VARS,
          [
            "FO(o => u8); r := u8;",
            "FO(o => d); r := d;",
            "IF TRUE THEN FO(o => a[1]); END_IF; r := a[1];",
            "b1.M(x1 := 1, o => u8); r := u8;",
            "FO(EN := FALSE, o => u8); r := u8;",
            "r := FO(o => u8) + u8;",
          ],
          options,
        ),
      ).toEqual(["7", "7", "7", "7", "0", "8"]);
    });

    it(`checks an argument before it is cut to the base type (${label})`, () => {
      const [source, options] = setUp();
      const out = runCases(
        source,
        VARS,
        [
          "r := FI(u);",
          "r := FI(x := w);",
          "r := FF(q);",
          "r := FF(h);",
          "r := FF(ok);",
          "b1(x := u);",
          "r := b1.M(x1 := u);",
          "r := FL([1, u]);",
          "r := FL(ad);",
          "b1.P := u;",
          "b1.P := q;",
          "FU(o => b1.P);",
          "b1.P := ok; r := b1.P;",
          "r := FI(s + 1);",
        ],
        options,
      ).map((l) => l.toUpperCase());
      expect(out).toEqual([
        "VALUE 65535 OUTSIDE -100..100 STORED IN X",
        "VALUE 65536 OUTSIDE -100..100 STORED IN X",
        "VALUE -40000 OUTSIDE 0..32767 STORED IN X",
        "VALUE 40000 OUTSIDE 0..32767 STORED IN X",
        "7",
        "VALUE 65535 OUTSIDE -100..100 STORED IN X",
        "VALUE 65535 OUTSIDE -100..100 STORED IN X1",
        "VALUE 65535 OUTSIDE -100..100 STORED IN X",
        "VALUE 65536 OUTSIDE -100..100 STORED IN X",
        "VALUE 65535 OUTSIDE -100..100 STORED IN P",
        "VALUE -40000 OUTSIDE -100..100 STORED IN P",
        "VALUE 65535 OUTSIDE -100..100 STORED IN P",
        "7",
        "41",
      ]);
    });

    it(`checks a VAR_IN_OUT CONSTANT (${label})`, () => {
      const [source, options] = setUp();
      expect(
        runCases(
          source,
          VARS,
          [
            "r := FC(c := i);",
            "r := FC(c := w);",
            "r := b1.C(c1 := i);",
            "r := FC(c := s) + FC(c := 2);",
          ],
          options,
        ).map((l) => l.toUpperCase()),
      ).toEqual([
        "VALUE 400 OUTSIDE -100..100 STORED IN C",
        "VALUE 65536 OUTSIDE -100..100 STORED IN C",
        "VALUE 400 OUTSIDE -100..100 STORED IN C1",
        "42",
      ]);
      const refused = compile(
        `${source}PROGRAM Main VAR r : INT; b1 : FB; END_VAR r := FC(c := 200); r := b1.C(c1 := 300); END_PROGRAM`,
        options,
      );
      expect(refused.errors.map((e) => e.message.toUpperCase())).toEqual([
        "THE VALUE 200 IS OUTSIDE THE SUBRANGE -100..100 OF VAR_IN_OUT 'C'",
        "THE VALUE 300 IS OUTSIDE THE SUBRANGE -100..100 OF VAR_IN_OUT 'C1'",
      ]);
    });
  }

  it("checks an FB_init argument and a PROPERTY in an initializer before they are cut", () => {
    const profile = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as DialectProfile;
    const initBlock = `FUNCTION_BLOCK FN VAR v : INT; END_VAR
METHOD FB_init : BOOL VAR_INPUT bInitRetains, bInCopyCode : BOOL; x : S1; END_VAR v := x; END_METHOD
END_FUNCTION_BLOCK
`;
    const starts = (vars: string): string =>
      runCases(`${TYPES}${POUS}${initBlock}`, vars, ["r := 1;"], {
        dialect: profile,
      }).join();
    expect(starts("u : UINT := 65535; n1 : FN(x := u);")).toBe(
      "Value 65535 outside -100..100 stored in X",
    );
    expect(starts("u : UINT := 65535; b2 : FB := (P := u);")).toBe(
      "Value 65535 outside -100..100 stored in P",
    );
  });
});
