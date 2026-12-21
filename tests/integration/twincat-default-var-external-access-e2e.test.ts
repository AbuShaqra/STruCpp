// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Default VAR external access end to end (g++): under the TwinCAT profile an
 * external POU reads and writes default VAR members of an FB instance and of a
 * PROGRAM (named and program-typed); under iec-3 the same access is refused.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { resolve } from "node:path";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;
const PROFILE = resolve(__dirname, "../../dialects/twincat3.json");
const TWINCAT = {
  dialectFiles: [PROFILE],
  dialectIO: nodeDialectIO,
};

const FB_AND_TYPED_PROGRAM = `FUNCTION_BLOCK FB_Counter
VAR value : INT := 3; END_VAR
END_FUNCTION_BLOCK
PROGRAM P
VAR x : INT := 5; END_VAR
VAR f : FB_Counter; END_VAR
END_PROGRAM
PROGRAM MAIN
VAR f : FB_Counter; prog : P; total : INT; END_VAR
f.value := 10;
total := f.value;
prog.x := 7;
prog.f.value := 8;
total := total + prog.x + prog.f.value;
END_PROGRAM
`;

const NAMED_PROGRAM = `PROGRAM P
VAR x : INT := 5; END_VAR
END_PROGRAM
PROGRAM MAIN
VAR total : INT; END_VAR
P.x := 9;
total := P.x + 1;
END_PROGRAM
`;

const errorsOf = (source: string, opts = {}): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...opts }).errors.map(
    (e) => e.message,
  );

describe("default VAR external access — iec-3 refusal", () => {
  it("refuses FB and PROGRAM default VAR access under iec-3", () => {
    expect(errorsOf(FB_AND_TYPED_PROGRAM, { dialect: "iec-3" })).toEqual(
      expect.arrayContaining([
        "'value' is an internal variable of FUNCTION_BLOCK 'FB_Counter' and cannot be accessed from outside",
        "'x' is an internal variable of PROGRAM 'P' and cannot be accessed from outside",
        "'f' is an internal variable of PROGRAM 'P' and cannot be accessed from outside",
      ]),
    );
    expect(
      errorsOf(NAMED_PROGRAM, {
        dialect: "iec-3",
        features: ["+program_methods"],
      }),
    ).toEqual([
      "'x' is an internal variable of PROGRAM 'P' and cannot be accessed from outside",
      "'x' is an internal variable of PROGRAM 'P' and cannot be accessed from outside",
    ]);
  });
});

describeIfGpp("default VAR external access — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-default-var-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("reads and writes FB and program-typed PROGRAM default VAR members under TwinCAT", () => {
    const r = compile(FB_AND_TYPED_PROGRAM, {
      headerFileName: "generated.hpp",
      ...TWINCAT,
    });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "default_var_fb_typed_program",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.TOTAL << " " << (int)m.PROG.X << " "
            << (int)m.PROG.F.VALUE << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("25 7 8");
  });

  it("reads and writes a named PROGRAM's default VAR under TwinCAT", () => {
    const r = compile(NAMED_PROGRAM, {
      headerFileName: "generated.hpp",
      ...TWINCAT,
    });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "default_var_named_program",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << (int)m.TOTAL << std::endl;
  return 0;
}
`,
    });
    expect(out).toBe("10");
  });
});
