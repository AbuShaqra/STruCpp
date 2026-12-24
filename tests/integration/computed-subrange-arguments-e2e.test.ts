// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Arguments and PROPERTY values of a subrange type that are computed below 0 or past the base type. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const TWINCAT: Options = {
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const PROPERTIES: Options = { dialect: "iec-3", features: ["+fb_property"] };
const SETS: [string, Options][] = [
  ["the default set", {}],
  ["iec-3", PROPERTIES],
  ["the TwinCAT set", TWINCAT],
];

const TYPES = `
TYPE SU : USINT(1..5) := 1; Alias : SU; SW : UINT(0..65535); SD : UDINT(1..5) := 1; SI : INT(-10..10); END_TYPE
FUNCTION F : INT VAR_INPUT x : SU; END_VAR F := x; END_FUNCTION
FUNCTION FW : UINT VAR_INPUT x : SW; END_VAR FW := x; END_FUNCTION
FUNCTION FD : UDINT VAR_INPUT x : SD; END_VAR FD := x; END_FUNCTION
FUNCTION FI : INT VAR_INPUT x : SI; END_VAR FI := x; END_FUNCTION
FUNCTION_BLOCK Block
VAR_INPUT x : SU; END_VAR
VAR v : SU; END_VAR
PROPERTY PUBLIC P : SU GET P := v; END_GET SET v := P; END_SET END_PROPERTY
METHOD PUBLIC M : INT VAR_INPUT x : Alias; END_VAR M := x; END_METHOD
v := x;
END_FUNCTION_BLOCK`;

const OUTSIDE = "outside";

describe.skipIf(!hasGpp)("computed values for a subrange", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-computed-sub-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** What `r` holds after each statement list, or OUTSIDE for a subrange fault. */
  function results(statements: readonly string[], options: Options): string[] {
    const result = compile(
      `${TYPES}
PROGRAM Main
VAR n : INT; r : LINT; us : USINT := 3; ui : UINT := 3; ud : UDINT := 3; s : SU := 3; b : Block; t : BOOL := TRUE; END_VAR
CASE n OF
${statements.map((s, i) => `${i}: ${s}`).join("\n")}
END_CASE
END_PROGRAM`,
      options,
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode!,
      cppCode: result.cppCode!,
      testName: `computed_subrange${count++}`,
      mainCode: `#include <iostream>
#include <exception>
#include <string>
int main() {
  for (int i = 0; i < ${statements.length}; i++) {
    strucpp::Program_MAIN p; p.N = i;
    try { p.run(); std::cout << static_cast<long long>(static_cast<strucpp::LINT_t>(p.R)) << "\\n"; }
    catch (const std::exception& e) {
      const std::string what = e.what();
      std::cout << (what.find(" outside ") != std::string::npos ? "${OUTSIDE}" : what) << "\\n";
    }
  }
}`,
    }).split("\n");
  }

  it.each(SETS)("outside the range faults in %s", (_name, options) => {
    const statements = [
      "r := F(us - 254);",
      "r := F(x := us - 254);",
      "r := F(SUB(us, 254));",
      "r := F(SEL(t, us, us - 254));",
      "r := F(us * 86);",
      "r := F(ABS(us - 254));",
      "r := F(s + 5);",
      "r := FW(ui - 5);",
      "r := FW(ui + 65535);",
      "r := FD(ud - 4294967294);",
      "b(x := us - 254); r := b.P;",
      "r := b.M(us - 254);",
      "b.P := us - 254; r := b.P;",
    ];
    // TwinCAT cuts an unsigned difference to the base type before the check
    const cut = new Map([
      ["r := FW(ui - 5);", "65534"],
      ...statements
        .filter((s) =>
          /^(?!.*(?:SEL|ABS)).*(?:us - 254|ud - 4294967294|SUB)/.test(s),
        )
        .map((s): [string, string] => [s, "5"]),
    ]);
    expect(results(statements, options)).toEqual(
      statements.map((s) =>
        options === TWINCAT ? (cut.get(s) ?? OUTSIDE) : OUTSIDE,
      ),
    );
  });

  it.each(SETS)("inside the range keeps its value in %s", (_name, options) => {
    expect(
      results(
        [
          "r := F(us + 1);",
          "r := F(s - 1);",
          "r := F(MAX(us - 1, 1));",
          "r := FW(ui + 5);",
          "r := FD(ud + 2);",
          "b(x := us - 1); r := b.P;",
          "r := b.M(us + 2);",
          "b.P := us - 2; r := b.P;",
          // A signed base takes the difference as a variable of it does
          "r := FI(us - 5);",
        ],
        options,
      ),
    ).toEqual(["4", "2", "2", "8", "5", "2", "5", "1", "-2"]);
  });

  it("MIN of a value below 0 is that value", () => {
    expect(
      results(["r := F(MIN(us - 254, us));", "b.P := MIN(us, us - 254);"], {}),
    ).toEqual([OUTSIDE, OUTSIDE]);
  });
});
