/**
 * E2E: later global initializers and FB_init arguments use earlier declared
 * global FB instances (REFERENCE TO bindings, value reads and chained
 * instances); generated C++ runs each earlier FB_init before the later
 * creation uses its state, in a project and across library group archives.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileLibraries } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const FEATURES = ["+fb_init", "+reference_to"];

const DEVICE_BLOCKS = `FUNCTION_BLOCK FB_DeviceA
VAR_INPUT seed : INT := 1; END_VAR
VAR_OUTPUT ready : BOOL; END_VAR
VAR_OUTPUT amount : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; seed : INT; END_VAR
amount := seed * 10;
ready := TRUE;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_DeviceB
VAR_INPUT peer : REFERENCE TO FB_DeviceA; END_VAR
VAR_OUTPUT ok : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; peer : REFERENCE TO FB_DeviceA; v : BOOL; END_VAR
ok := __ISVALIDREF(peer) AND peer.ready AND v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_DeviceC
VAR_INPUT peer : REFERENCE TO FB_DeviceB; END_VAR
VAR_OUTPUT chainOk : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; peer : REFERENCE TO FB_DeviceB; check : BOOL; END_VAR
chainOk := __ISVALIDREF(peer) AND peer.ok AND check;
END_METHOD
END_FUNCTION_BLOCK
`;

const PROJECT = `${DEVICE_BLOCKS}
VAR_GLOBAL
  devA : FB_DeviceA(seed := 3);
  devB : FB_DeviceB(peer := devA, v := devA.ready);
  devC : FB_DeviceC(peer := devB, check := devB.ok);
  flagA : BOOL := devA.ready;
  amountA : INT := devA.amount;
  flagB : BOOL := devB.ok;
  flagC : BOOL := devC.chainOk;
  chainFlag : BOOL := flagA;
END_VAR
PROGRAM Main
VAR_EXTERNAL
  devA : FB_DeviceA; devB : FB_DeviceB; devC : FB_DeviceC;
  flagA, flagB, flagC, chainFlag : BOOL; amountA : INT;
END_VAR
VAR_OUTPUT r : INT; END_VAR
r := 0;
IF flagA THEN r := r + 1; END_IF
IF amountA = 30 THEN r := r + 2; END_IF
IF devA.ready THEN r := r + 4; END_IF
IF devB.ok THEN r := r + 8; END_IF
IF flagB THEN r := r + 16; END_IF
IF devC.chainOk THEN r := r + 32; END_IF
IF flagC THEN r := r + 64; END_IF
IF chainFlag THEN r := r + 128; END_IF
END_PROGRAM
`;

describe.skipIf(!hasGpp)("global FB_init reference order — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-gfborder-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("project globals bind and read earlier FB instances after their FB_init", () => {
    const r = compile(PROJECT, {
      features: FEATURES,
      headerFileName: "generated.hpp",
    });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "global_fb_order_project",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.R.get() << std::endl;
  return 0;
}
`,
    });
    expect(out.trim()).toBe("255");
  });

  it("library group global FB_init functions run earlier instances first across libraries", () => {
    const result = compileLibraries(
      {
        libraries: [
          { name: "LibA", files: ["a.st"] },
          { name: "LibB", files: ["b.st"] },
        ],
      },
      [
        {
          library: "LibA",
          fileName: "a.st",
          source: `FUNCTION ReadReady : BOOL
VAR_EXTERNAL readyA : BOOL; END_VAR
ReadReady := readyA;
END_FUNCTION
FUNCTION Pass : BOOL
VAR_INPUT v : BOOL; END_VAR
Pass := v;
END_FUNCTION
FUNCTION_BLOCK FB_DeviceA
VAR_INPUT seed : INT := 1; END_VAR
VAR_OUTPUT ready : BOOL; END_VAR
VAR_OUTPUT amount : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; seed : INT; END_VAR
amount := seed * 10;
ready := TRUE;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  devA : FB_DeviceA(seed := 3);
  readyA : BOOL := devA.ready;
  fromReady : BOOL := readyA;
  fromCall : BOOL := ReadReady();
  fromArg : BOOL := Pass(readyA);
END_VAR
`,
        },
        {
          library: "LibB",
          fileName: "b.st",
          source: `FUNCTION_BLOCK FB_DeviceB
VAR_OUTPUT ok : BOOL; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; peer : REFERENCE TO LibA.FB_DeviceA; v : BOOL; END_VAR
ok := __ISVALIDREF(peer) AND peer.ready AND v;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL
  devB : FB_DeviceB(peer := LibA.devA, v := LibA.readyA);
  flagB : BOOL := devB.ok;
  fromCross : BOOL := LibA.readyA;
END_VAR
`,
        },
      ],
      { features: [...FEATURES, "+library_namespaces"] },
    );
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    const program = `PROGRAM Main
VAR_OUTPUT r : INT; END_VAR
r := 0;
IF LibA.readyA THEN r := r + 1; END_IF
IF LibA.devA.ready THEN r := r + 2; END_IF
IF LibB.devB.ok THEN r := r + 4; END_IF
IF LibB.flagB THEN r := r + 8; END_IF
IF LibA.fromReady THEN r := r + 16; END_IF
IF LibA.fromCall THEN r := r + 32; END_IF
IF LibA.fromArg THEN r := r + 64; END_IF
IF LibB.fromCross THEN r := r + 128; END_IF
END_PROGRAM
`;
    const r = compile(program, {
      libraries: result.archives,
      features: [...FEATURES, "+library_namespaces"],
      headerFileName: "generated.hpp",
    });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "global_fb_order_group",
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.R.get() << std::endl;
  return 0;
}
`,
    });
    expect(out.trim()).toBe("255");
  });
});
