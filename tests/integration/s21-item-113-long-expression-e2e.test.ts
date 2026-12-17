// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (test runner), S21 item 113: a program with a long AND chain and a long
 * subtraction chain builds with g++ and prints its values.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TERMS = 500;
const SOURCE = `PROGRAM Main
VAR k : INT; y : BOOL; z : DINT; END_VAR
y := ${Array.from({ length: TERMS }, () => "k = 1").join(" AND ")};
z := ${Array.from({ length: TERMS }, () => "1").join(" - ")};
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 113: long expression builds and runs",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-113-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("evaluates a long AND chain and subtraction chain", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "s21_113_long_expr",
        mainCode: `#include <iostream>\nint main() {\n using namespace strucpp;\n Program_MAIN p; p.run();\n std::cout << static_cast<int>(p.Y) << " " << static_cast<int>(p.Z);\n return 0;\n}\n`,
      });
      expect(out.trim()).toBe(`0 ${1 - (TERMS - 1)}`);
    });
  },
);
