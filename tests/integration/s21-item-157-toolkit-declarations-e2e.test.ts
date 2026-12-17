// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (test runner), S21 item 157: a program from a TwinCAT project with
 * `AT %Q*` wildcard locations, a property named like its STRUCT type, an
 * enumeration value assigned to a base-typed member, and a REFERENCE TO
 * property getter that declares locals builds with g++ and prints `5`.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE E_Run_State : UINT (
  nIdle := 0,
  nRun := 1,
  nStop := 2
);
END_TYPE
TYPE ST_AXIS_FLAGS : STRUCT x : INT; END_STRUCT END_TYPE
TYPE ST_SENSOR_FRAME : STRUCT x : INT; END_STRUCT END_TYPE
TYPE ST_AXIS_OUT : STRUCT wState : UINT; END_STRUCT END_TYPE
FUNCTION_BLOCK AxisControl
VAR
  stState : ST_AXIS_FLAGS;
  stGo : ST_SENSOR_FRAME;
  d : ST_AXIS_OUT;
  v : E_Run_State;
END_VAR
PROPERTY ST_AXIS_FLAGS : REFERENCE TO ST_AXIS_FLAGS
GET
  VAR t : ST_AXIS_FLAGS; END_VAR
  t.x := 7;
  ST_AXIS_FLAGS REF= stState;
END_GET
END_PROPERTY
PROPERTY ST_AXIS_OUT : REFERENCE TO ST_SENSOR_FRAME
GET
  VAR t : ST_SENSOR_FRAME; END_VAR
  t.x := 1;
  ST_AXIS_OUT REF= stGo;
END_GET
END_PROPERTY
METHOD M_Run : UINT
  ST_AXIS_FLAGS.x := 5;
  d.wState := E_Run_State.nRun;
  v := E_Run_State.nRun;
  d.wState := v;
  ST_AXIS_OUT.x := 3;
  M_Run := d.wState + UINT#4;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  f : AxisControl;
  wOutput0 AT %Q* : ARRAY[2..7] OF UINT;
  wOutput1 AT %Q* : ARRAY[0..7] OF UINT;
  r : UINT;
END_VAR
wOutput0[2] := 1;
wOutput1[0] := 2;
r := wOutput0[2] + f.M_Run();
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S21 item 157: toolkit declarations build and run",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-157-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs the program", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "s21_157_toolkit_decls",
        mainCode: `#include <iostream>\nint main() {\n using namespace strucpp;\n Program_MAIN p; p.run();\n std::cout << static_cast<int>(p.R);\n return 0;\n}\n`,
      });
      expect(out.trim()).toBe("6");
    });
  },
);
