// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 153: a declared STRUCT pointee property writes a normal
 * member and runs, while a constant member through it is still refused.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE S : STRUCT v : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK C
VAR PUBLIC s : S; END_VAR
PROPERTY PK : POINTER TO S
GET PK := ADR(THIS^.s); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : C; out : INT; END_VAR
c();
c.PK^.v := 42;
out := c.PK^.v;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 153: declared pointee gaps — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-153-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("writes through a declared STRUCT pointee and refuses a constant member", () => {
      const r = compile(SOURCE, {
        headerFileName: "generated.hpp",
        features: ["fb_property", "self_caret"],
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "constant_pointee_gaps",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("42");
      const bad = compile(
        SOURCE.replace(
          "TYPE S : STRUCT v : INT; END_STRUCT END_TYPE",
          `FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
TYPE S : STRUCT v : INT; b : B; END_STRUCT END_TYPE`,
        ).replace("c.PK^.v := 42;", "c.PK^.b.kf := 3;"),
        {
          headerFileName: "generated.hpp",
          features: ["fb_property", "self_caret"],
        },
      );
      expect(bad.errors.map((e) => e.message)).toEqual([
        "Cannot assign to CONSTANT variable 'THIS^.S.b.kf'",
      ]);
    });
  },
);
