// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A FOR whose step is a REAL goes in the step's direction and ends. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

describe.skipIf(!hasGpp)("a FOR with a REAL step", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-real-step-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("goes down by a negative one and ends at large values", () => {
    // Loop header, times run, value after it
    const loops: [string, number, number][] = [
      ["i := 10 TO 1 BY down", 5, 0],
      ["i := 10 TO 1 BY -3.0", 4, -2],
      ["i := 1 TO 10 BY up", 5, 11],
      ["i := 1 TO 10 BY 4.0", 3, 13],
      ["i := 10 TO 1 BY down * 2", 3, -2],
      ["d := 16777216 TO 16777219 BY one", 4, 16777220],
      ["g := 10 TO 1 BY down", 5, 0],
    ];
    const result = compile(
      `VAR_GLOBAL g : INT; END_VAR
PROGRAM Main
VAR i : INT; d : DINT; n : INT; down : REAL := -2.0; up : LREAL := 2.0; one : REAL := 1.0; r : ARRAY[0..${loops.length * 2}] OF DINT; END_VAR
${loops
  .map(
    ([head], k) =>
      `n := 0; FOR ${head} DO n := n + 1; IF n > 20 THEN EXIT; END_IF; END_FOR; r[${2 * k}] := n; r[${2 * k + 1}] := ${head.slice(0, 1)};`,
  )
  .join("\n")}
END_PROGRAM
`,
      TWINCAT_PROFILE,
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath: createPCH(tempDir),
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "real_step",
      mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < ${loops.length * 2}; i++) std::cout << p.R[i].get() << ' '; }
`,
    });
    expect(out.trim().split(" ").map(Number)).toEqual(
      loops.flatMap(([, times, last]) => [times, last]),
    );
  });
});
