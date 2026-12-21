// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for HPR Venice Phase B1: METHOD On on an FB, called on an instance,
 * through a member chain and through a named global list, builds and runs.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK FB_DutPowerRelay
VAR PUBLIC xCalls : INT; END_VAR
METHOD On : BOOL
xCalls := xCalls + 1;
On := TRUE;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Contacting
VAR PUBLIC relay : FB_DutPowerRelay; END_VAR
METHOD RelayOn : BOOL
RelayOn := relay.On();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR localRelay : FB_DutPowerRelay; contactor : FB_Contacting; a, b, c : BOOL; n : INT; END_VAR
a := localRelay.On();
b := contactor.RelayOn();
c := GVL_System.fbDut12vRelais.On();
GVL_System.fbDut12vRelais.On();
n := localRelay.xCalls + contactor.relay.xCalls + GVL_System.fbDut12vRelais.xCalls;
END_PROGRAM`;

const GVL = `VAR_GLOBAL
fbDut12vRelais : FB_DutPowerRelay;
END_VAR`;

describe.skipIf(!hasGpp)("HPR B1: METHOD On — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-hpr-b1-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs instance, member-chain and global-list On() calls", () => {
    const r = compile(SOURCE, {
      headerFileName: "generated.hpp",
      fileName: "Main.st",
      features: ["+named_global_lists"],
      additionalSources: [
        {
          fileName: "GVL_System.st",
          source: GVL,
          globalListName: "GVL_System",
        },
      ],
    });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "hpr_b1_method_on",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.A.get() << p.B.get() << p.C.get() << " " << p.N.get() << std::endl;
    return 0;
}
`,
    });
    expect(stdout).toBe("111 4");
  });
});
