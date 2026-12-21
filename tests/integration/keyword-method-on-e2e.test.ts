// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for Contextual keyword method names: METHOD On on an FB, called on an instance,
 * through a member chain and through a named global list, builds and runs.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK FB_Relay
VAR PUBLIC xCalls : INT; END_VAR
METHOD On : BOOL
xCalls := xCalls + 1;
On := TRUE;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Module
VAR PUBLIC relay : FB_Relay; END_VAR
METHOD RelayOn : BOOL
RelayOn := relay.On();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR localRelay : FB_Relay; contactor : FB_Module; a, b, c : BOOL; n : INT; END_VAR
a := localRelay.On();
b := contactor.RelayOn();
c := GVL_Devices.fbRelay.On();
GVL_Devices.fbRelay.On();
n := localRelay.xCalls + contactor.relay.xCalls + GVL_Devices.fbRelay.xCalls;
END_PROGRAM`;

const GVL = `VAR_GLOBAL
fbRelay : FB_Relay;
END_VAR`;

describe.skipIf(!hasGpp)("Contextual keyword method names: METHOD On — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-method-keyword-"));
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
          fileName: "GVL_Devices.st",
          source: GVL,
          globalListName: "GVL_Devices",
        },
      ],
    });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "contextual_method_on",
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
