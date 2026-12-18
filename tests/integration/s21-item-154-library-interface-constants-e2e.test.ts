// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 154: a POINTER TO a library FB writes a normal member and
 * runs, while its VAR CONSTANT member is refused.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBRARY = compileStlib(
  [
    {
      source: `FUNCTION_BLOCK LB
VAR CONSTANT lk : INT := 5; END_VAR
VAR PUBLIC v : INT := 0; END_VAR
END_FUNCTION_BLOCK`,
      fileName: "lb.st",
    },
  ],
  { name: "L", version: "1.0.0", namespace: "L" },
).archive;

const SOURCE = `PROGRAM Main
VAR lb : LB; p : POINTER TO LB; out : INT; END_VAR
p := ADR(lb);
p^.v := 7;
out := p^.v;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 154: library pointer constants — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-154-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("writes a library FB member through a pointer and refuses its constant", () => {
      const r = compile(SOURCE, {
        headerFileName: "generated.hpp",
        libraries: [LIBRARY],
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "library_interface_constants",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << m.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("7");
      const bad = compile(SOURCE.replace("p^.v := 7;", "p^.lk := 3;"), {
        headerFileName: "generated.hpp",
        libraries: [LIBRARY],
      });
      expect(bad.errors.map((e) => e.message)).toEqual([
        "Cannot assign to CONSTANT variable 'P^.LK'",
      ]);
    });
  },
);
