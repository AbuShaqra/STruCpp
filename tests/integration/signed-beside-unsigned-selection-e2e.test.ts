// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** SEL and MUX of signed and unsigned inputs keep a negative one's value. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { loadStlibFromFile } from "../../src/node/library-loader.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const SETS: [string, Options][] = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", TWINCAT_PROFILE],
];

const program = (
  statements: readonly string[],
): string => `TYPE SR : INT(-10..10); USR : UDINT(0..100); END_TYPE
PROGRAM Main
VAR t : BOOL := TRUE; ud : UDINT := 7; big : UDINT := 4000000000; ul : ULINT := 7;
si : SINT := -5; i : INT := -5; d : DINT := -5; dw : DWORD := 7; b : BOOL;
sr : SR := -5; usr : USR := 7; l : LINT; r : ARRAY[0..${statements.length}] OF LREAL; END_VAR
${statements.map((s, n) => s.replace(/@/g, `r[${n}]`)).join("\n")}
END_PROGRAM
`;
const FORMS: [string, number][] = [
  ["l := SEL(t, ud, si); @ := LINT_TO_LREAL(l);", -5],
  ["l := SEL(t, ud, d); @ := LINT_TO_LREAL(l);", -5],
  ["l := SEL(t, si, ud); @ := LINT_TO_LREAL(l);", 7],
  ["l := MUX(1, ud, i); @ := LINT_TO_LREAL(l);", -5],
  ["l := MUX(2, d, ud, i); @ := LINT_TO_LREAL(l);", -5],
  ["l := SEL(G := t, IN0 := ud, IN1 := si); @ := LINT_TO_LREAL(l);", -5],
  ["l := SEL(t, ud, si) - 5; @ := LINT_TO_LREAL(l);", -10],
  ["l := SEL(t, ud, (si)); @ := LINT_TO_LREAL(l);", -5],
  ["b := SEL(t, ud, d) < 0; @ := SEL(b, 0.0, 1.0);", 1],
  ["l := SEL(t, ud, SEL(t, ud, si)); @ := LINT_TO_LREAL(l);", -5],
  ["@ := SEL(t, ud, si);", -5],
  ["d := SEL(t, ud, si); @ := DINT_TO_LREAL(d);", -5],
  ["l := SEL(t, usr, sr); @ := LINT_TO_LREAL(l);", -5],
  ["l := SEL(t, ud, sr); @ := LINT_TO_LREAL(l);", -5],
  ["l := MUX(1, usr, sr); @ := LINT_TO_LREAL(l);", -5],
  ["b := SEL(t, ud, d) < ud; @ := SEL(b, 0.0, 1.0);", 1],
  ["@ := SEL(t, ud, d) - ud;", -12],
  ["@ := MAX(SEL(t, ud, d), ud);", 7],
  ["CASE SEL(t, ud, d) OF -5: @ := 1; ELSE @ := 2; END_CASE", 1],
  ["CASE MUX(1, ud, i) OF -5: @ := 1; ELSE @ := 2; END_CASE", 1],
  ["@ := SEL(FALSE, SEL(t, ud, d), ud);", -5],
];

describe("SEL and MUX of a ULINT beside a signed input", () => {
  it.each(SETS.slice(0, 2))("is a warning in %s", (_name, options) => {
    const { errors, warnings } = compile(
      program(["l := SEL(t, ul, d);"]),
      options,
    );
    expect(errors).toEqual([]);
    expect(warnings.map((w) => w.message)).toContain(
      "SEL takes a value that may be negative as ULINT, where it counts as a large number; convert one of them",
    );
  });
});

describe.skipIf(!hasGpp)("SEL and MUX of mixed signs, run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-mixed-sel-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (forms: readonly string[], options: Options, name: string) => {
    const result = compile(program(forms), options);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include <iostream>
int main() { std::cout.precision(12); strucpp::Program_MAIN p; p.run(); for (int i = 0; i < ${forms.length}; i++) std::cout << p.R[i].get() << ' '; }
`,
    })
      .trim()
      .split(" ")
      .map(Number);
  };

  it.each(SETS)("keep a negative input's value in %s", (name, options) => {
    expect(
      run(
        FORMS.map(([s]) => s),
        options,
        `forms_${name.replace(/\W/g, "_")}`,
      ),
    ).toEqual(FORMS.map(([, value]) => value));
  });

  // The command line compiles with it: the calls resolve to its declarations
  it.each(SETS)(
    "keep it with the bundled standard functions in %s",
    (name, options) => {
      const std = loadStlibFromFile(
        path.resolve(__dirname, "../../libs/iec-std-functions.stlib"),
      );
      expect(
        run(
          FORMS.map(([s]) => s),
          { ...options, libraries: [std] },
          `bundled_${name.replace(/\W/g, "_")}`,
        ),
      ).toEqual(FORMS.map(([, value]) => value));
    },
  );

  // TwinCAT converts the unsigned input to the signed type of its width
  it.each([
    ["the default set", {}, 4000000000],
    ["the TwinCAT set", TWINCAT_PROFILE, -294967296],
  ] as [string, Options, number][])(
    "take a large UDINT beside a DINT in %s",
    (name, options, value) => {
      expect(
        run(
          ["l := SEL(FALSE, big, d); @ := LINT_TO_LREAL(l);"],
          options,
          `big_${name.replace(/\W/g, "_")}`,
        ),
      ).toEqual([value]);
    },
  );
});
