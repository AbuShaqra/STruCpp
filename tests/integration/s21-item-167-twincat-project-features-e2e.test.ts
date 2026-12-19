// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 167: postfix enum base and conditional pragmas under a
 * vendor profile, built and run with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const PROFILE: DialectProfile = {
  id: "twincat3",
  name: "TwinCAT 3",
  extends: "iec-3",
  features: ["postfix_enum_base", "conditional_pragmas"],
  semantics: {},
};

const SOURCE = `{IF defined (VELUM_RIGHT)}
TYPE E_Mode : (nIdle := 2, nRun := 3) UINT; END_TYPE
{ELSE}
TYPE E_Mode : (nIdle := 4, nStop := 5) UINT; END_TYPE
{END_IF}
PROGRAM Main
VAR m : E_Mode; out : UINT; END_VAR
{IF hasvalue(Pruefstand_Version, 'HPR_40_1')}
m := E_Mode#nRun;
{ELSIF hasvalue(Pruefstand_Version, 'HPR_40_2')}
m := E_Mode#nStop;
{END_IF}
out := TO_UINT(m);
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 167: TwinCAT project features — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-167-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs the selected pragma branch and postfix enum base", () => {
      const r = compile(SOURCE, {
        headerFileName: "generated.hpp",
        dialect: PROFILE,
        pragmaDefines: { VELUM_RIGHT: "", Pruefstand_Version: "HPR_40_1" },
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "twincat_project_features",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("3");
    });
  },
);
