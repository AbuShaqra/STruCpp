// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 95 review: a `--test` file writes `__SYSTEM.TYPE_CLASS` and its
 * values as the sources do (`__SYSTEM.TYPE_CLASS.TYPE_INT`,
 * `__SYSTEM.TYPE_CLASS#TYPE_INT`, a TEST variable of the type); a bare
 * `TYPE_INT` is no value of it, as in the sources. Built with g++ and run.
 */
import { describe, it, expect } from "vitest";
import { hasGpp, runE2ETestPipeline } from "./test-helpers.js";

const SOURCE = `
FUNCTION_BLOCK FB
VAR_INPUT v : ANY; END_VAR
VAR_OUTPUT tc : __SYSTEM.TYPE_CLASS; END_VAR
tc := v.typeclass;
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT; f : FB; END_VAR
f(v := i);
END_PROGRAM
`;

const run = (body: string, vars = ""): { stdout: string; exitCode: number } =>
  runE2ETestPipeline({
    sourceST: SOURCE,
    testST: `TEST 'type class'\n VAR m : Main;${vars} END_VAR\n m();\n${body}\nEND_TEST\n`,
    testFileName: "test_typeclass.st",
    isTestBuild: true,
    tempDirPrefix: "strucpp-s20-anytc-",
  });

describe.skipIf(!hasGpp)("S20 item 95: TYPE_CLASS in a test file", () => {
  it.each([["__SYSTEM.TYPE_CLASS.TYPE_INT"], ["__SYSTEM.TYPE_CLASS#TYPE_INT"]])(
    "compares with %s",
    (value) => {
      const r = run(` ASSERT_TRUE(m.f.tc = ${value});
 ASSERT_FALSE(m.f.tc = __SYSTEM.TYPE_CLASS.TYPE_DINT);`);
      expect(r.exitCode).toBe(0);
    },
  );

  it("declares a TEST variable of the type", () => {
    const r = run(
      ` t := m.f.tc;
 ASSERT_TRUE(t = __SYSTEM.TYPE_CLASS.TYPE_INT);`,
      " t : __SYSTEM.TYPE_CLASS;",
    );
    expect(r.exitCode).toBe(0);
  });

  it("refuses a bare TYPE_INT, as the sources do", () => {
    expect(() => run(" ASSERT_TRUE(m.f.tc = TYPE_INT);")).toThrow(
      "Undeclared variable 'TYPE_INT'",
    );
  });
});
