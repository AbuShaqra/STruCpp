// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 156: a getter whose pointer assignment is nested deeper
 * than 8 conditionals still builds and runs through a constant receiver.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D
PROPERTY PK : POINTER TO B
GET
IF TRUE THEN
  IF TRUE THEN
    IF TRUE THEN
      IF TRUE THEN
        IF TRUE THEN
          IF TRUE THEN
            IF TRUE THEN
              IF TRUE THEN
                IF TRUE THEN
                  PK := ADR(gext);
                END_IF
              END_IF
            END_IF
          END_IF
        END_IF
      END_IF
    END_IF
  END_IF
END_IF
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D; END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PK^.v := 20;
out := kc.PK^.v;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 156: getter expansion limits — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-156-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs a deeply nested getter pointer assignment", () => {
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
        testName: "getter_expansion_limits",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("20");
    });
  },
);
