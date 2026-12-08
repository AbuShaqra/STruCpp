// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: `THIS^` as an operand. `REF(THIS^)` and `r REF= THIS^` were parse
 * errors; they now give the instance's reference, as `REF(fb)` does, into a
 * REF_TO of the block or a base. `ADR(THIS^)`, `ADR(THIS)` and `ADR(fb)`
 * into a REF_TO of an FB read "Cannot assign __XWORD to FDer"; they are taken
 * as `REF(...)` and checked by type, as `ADR(x)` into a REF_TO INT is. A bare
 * THIS (a POINTER TO the block) or `REF(THIS)` into a REF_TO is refused like
 * a POINTER TO variable, with a hint naming `REF(THIS^)`; before, a bare THIS
 * given to a REF_TO input reached g++.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `FUNCTION_BLOCK FBase
VAR v : INT; END_VAR
METHOD Add
VAR_INPUT d : INT; END_VAR
v := v + d;
END_METHOD
METHOD Get : INT
Get := v;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Take
VAR_IN_OUT io : FBase; END_VAR
VAR pb : POINTER TO FBase; END_VAR
pb := ADR(io);
pb^.Add(1);
END_FUNCTION_BLOCK
FUNCTION_BLOCK TakeRT
VAR_INPUT rt : REF_TO FBase; END_VAR
rt^.Add(100);
END_FUNCTION_BLOCK
FUNCTION GetR : INT
VAR_INPUT rt : REF_TO FDer; END_VAR
GetR := rt^.Get();
END_FUNCTION
FUNCTION_BLOCK FDer EXTENDS FBase
VAR r : REF_TO FDer; rb : REF_TO FBase; p : POINTER TO FDer;
  tk : Take; trt : TakeRT; rt : REF_TO Take; END_VAR
VAR_OUTPUT o : REF_TO FDer; ok : ARRAY[1..10] OF BOOL; got : INT; END_VAR
r := REF(THIS^);
ok[1] := r = ADR(THIS);
rb := REF(THIS^);
ok[2] := ADR(rb^) = ADR(THIS);
r := 0;
r REF= THIS^;
ok[3] := r = ADR(THIS);
o := ADR(THIS^);
ok[4] := o = ADR(THIS);
r := ADR(THIS);
ok[5] := r = ADR(THIS);
rb := ADR(THIS^);
ok[6] := ADR(rb^) = ADR(THIS);
p := ADR(THIS^);
ok[7] := p = ADR(THIS);
rt := ADR(tk);
ok[8] := rt = ADR(tk);
rt := REF(THIS.tk);
ok[9] := rt = ADR(tk);
trt(rt := REF(THIS^));
tk(io := THIS^);
r^.Add(1000);
got := GetR(REF(THIS^));
ok[10] := got = THIS.Get();
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FDer; END_VAR
f();
END_PROGRAM`;

const PREFIX = `FUNCTION_BLOCK FBase
END_FUNCTION_BLOCK
FUNCTION_BLOCK Other
END_FUNCTION_BLOCK
FUNCTION_BLOCK TakeRT
VAR_INPUT rt : REF_TO FBase; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBase
VAR r : REF_TO FDer; ro : REF_TO Other; o : Other; t : TakeRT; END_VAR
`;

const errorsOf = (body: string, dialect?: string): string[] =>
  compile(
    `${PREFIX}${body}\nEND_FUNCTION_BLOCK`,
    dialect === undefined ? {} : { dialect },
  ).errors.map((e) => `${e.line}:${e.column}: ${e.message}`);

const GIVEN =
  "a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type";
const HINT = "THIS is a pointer to the instance, use REF(THIS^)";

describe("S20 item 28: THIS^ as an operand", () => {
  it("compiles REF(THIS^), REF= THIS^ and ADR(THIS^) into a REF_TO", () => {
    const result = compile(SOURCE, { strict: true });
    expect(result.errors).toEqual([]);
  });

  it.each([
    [
      "ro := REF(THIS^);",
      `10:7: Cannot assign REF_TO FDer to REF_TO Other: ${GIVEN}`,
    ],
    [
      "ro := ADR(THIS^);",
      `10:7: Cannot assign REF_TO FDer to REF_TO Other: ${GIVEN}`,
    ],
    [
      "ro := ADR(THIS);",
      `10:7: Cannot assign REF_TO FDer to REF_TO Other: ${GIVEN}`,
    ],
    [
      "r := ADR(o);",
      `10:6: Cannot assign REF_TO Other to REF_TO FDer: ${GIVEN}`,
    ],
    ["ro REF= THIS^;", "10:9: REF_TO OTHER cannot refer to a FDER variable"],
    [
      "r := THIS;",
      `10:6: Cannot assign POINTER TO FDer to REF_TO FDer: a REF_TO can only hold a reference to its declared type; ${HINT}`,
    ],
    [
      "r := REF(THIS);",
      `10:6: Cannot assign REF_TO POINTER TO FDer to REF_TO FDer: ${GIVEN}; ${HINT}`,
    ],
    [
      "r REF= THIS;",
      "10:8: REF_TO FDER cannot refer to a POINTER TO FDER variable; THIS is a pointer to the instance, use THIS^",
    ],
    [
      "t(rt := THIS);",
      `10:9: Cannot assign POINTER TO FDer to REF_TO FBase: ${GIVEN}; ${HINT}`,
    ],
  ])("refuses %s", (body, error) => {
    expect(errorsOf(body)).toEqual([error]);
  });

  it("takes REF(THIS) as the instance's reference under iec-3, where THIS is the instance", () => {
    expect(errorsOf("r := REF(THIS);", "iec-3")).toEqual([]);
    expect(errorsOf("r := THIS;", "iec-3")).toEqual([
      "10:6: Cannot assign a value to REF_TO FDer: a REF_TO takes REF(...), another reference or 0",
    ]);
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(
        path.join(os.tmpdir(), "strucpp-s20-thisderef-"),
      );
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("binds the instance's reference through REF, REF= and ADR", () => {
      const result = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_this_deref_operand",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 10; ++i) std::cout << m.F.OK[i].get();
    std::cout << " " << m.F.GOT.get() << std::endl;
    return 0;
}
`,
      });
      console.log(`THIS^ operands ok[1..10] got: ${stdout}`);
      expect(stdout).toBe("1111111111 1101");
    });
  });
});
