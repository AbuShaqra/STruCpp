// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: outputs and in/outs bound to what a returned pointer points to and to
 * UNION members, FB_init of instances declared through an alias of an ARRAY,
 * and methods called on a block's type name.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = ["+call_result_access", "+union", "+fb_init"];
const DECLARATIONS = `TYPE E_A : (A0, A1, A2); END_TYPE
TYPE U1 : UNION t : STRING(8); a : ARRAY[0..3] OF INT; w : ARRAY[0..3] OF WORD; END_UNION END_TYPE
TYPE S1 : STRUCT a : INT; b : INT; l : LINT; w : WORD; t : STRING(8); u : U1; END_STRUCT END_TYPE
TYPE AF : ARRAY[0..1] OF FC; END_TYPE
TYPE AG : AF; END_TYPE
VAR_GLOBAL gi : INT := 7; gs : S1; ge : E_A; cnt : INT; END_VAR
FUNCTION_BLOCK FC
VAR i : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
i := 5;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FP
METHOD GetP : POINTER TO INT
cnt := cnt + 1; GetP := ADR(gi);
END_METHOD
METHOD GetS : POINTER TO S1
cnt := cnt + 1; GetS := ADR(gs);
END_METHOD
METHOD GetE : POINTER TO E_A
GetE := ADR(ge);
END_METHOD
METHOD Val : S1
Val := gs;
END_METHOD
PROPERTY PP : POINTER TO INT
GET
PP := ADR(gi);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION FO : INT
VAR_OUTPUT o : INT; t : STRING(3); s : S1; e : E_A; b : BOOL; END_VAR
o := 3; t := 'abc'; s.a := 4; e := E_A.A2; FO := 1;
END_FUNCTION
FUNCTION IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; IO := x;
END_FUNCTION
FUNCTION_BLOCK FQ
VAR_OUTPUT o : INT; END_VAR
VAR_IN_OUT x : INT; END_VAR
METHOD M : INT
VAR_OUTPUT o : INT; END_VAR
o := 6; M := 1;
END_METHOD
o := 5; x := x + 1;
END_FUNCTION_BLOCK
FUNCTION Nx : INT
cnt := cnt + 1; Nx := 1;
END_FUNCTION
`;
const program = (body: string, variables = ""): string =>
  `${DECLARATIONS}PROGRAM Main
VAR r : ARRAY[0..19] OF INT; d : INT; f : FP; q : FQ; k : AG; u : U1; ${variables} END_VAR
${body}
END_PROGRAM
`;
const errorsOf = (
  body: string,
  options: Parameters<typeof compile>[1] = { features: FEATURES },
): string[] => compile(program(body), options).errors.map((e) => e.message);

describe("targets of outputs and in/outs in the checker", () => {
  it.each([
    ["d := FO(o => f.GetS()^.l);", "a variable of type LINT"],
    ["d := FO(t => f.GetS()^.t);", "a variable of type STRING(8)"],
    ["d := FO(b => f.GetS()^.w.3);", "a bit"],
    ["d := FO(o => f.GetS()^.u.a[0]);", "a UNION member"],
    ["d := IO(f.GetS()^.l);", "a variable of type LINT"],
  ])("refuses a target of another type: %s", (body, target) => {
    expect(errorsOf(body)).toEqual([
      expect.stringContaining(
        `cannot be bound to ${target} reached through a call result`,
      ),
    ]);
  });

  it("refuses a member of the returned value itself", () => {
    expect(errorsOf("d := IO(f.Val().a);")).toEqual([
      "VAR_IN_OUT 'x' must be bound to a variable, not an expression",
    ]);
  });

  it("needs call_result_access", () => {
    for (const body of ["d := FO(o => f.GetP()^);", "d := IO(f.GetP()^);"]) {
      expect(
        errorsOf(body, { features: ["+union", "+fb_init"] }).join("\n"),
      ).toContain("call_result_access");
      expect(errorsOf(body, { dialect: "iec-3" }).join("\n")).toContain(
        "call_result_access",
      );
    }
  });

  it.each([{ features: FEATURES }, { features: FEATURES, strict: true }])(
    "refuses a method called on a block's type name (%o)",
    (options) => {
      for (const body of ["d := FQ.M();", "FQ.M();"]) {
        expect(errorsOf(body, options)).toContain(
          "Cannot call 'M' of function block 'FQ' directly — declare a variable of type 'FQ' first.",
        );
      }
    },
  );

  it("reports FB_init of an aliased ARRAY local to a FUNCTION", () => {
    const { errors } = compile(
      `${DECLARATIONS}FUNCTION FL : INT
VAR k : AG; END_VAR
FL := k[0].i;
END_FUNCTION
PROGRAM Main
END_PROGRAM
`,
      { features: FEATURES },
    );
    expect(errors.map((e) => e.message)).toEqual([
      "FB_init of 'k' is not supported yet: it is local to FUNCTION 'FL'",
    ]);
  });
});

describe.skipIf(!hasGpp)("targets of outputs and in/outs at run time", () => {
  let dir = "";
  let pchPath = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-targets-"));
    pchPath = createPCH(dir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("stores through the pointer, calling it once", () => {
    const result = compile(
      program(`d := FO(o => f.GetP()^); r[0] := gi; r[1] := cnt;
FO(o => f.GetS()^.b); r[2] := gs.b;
d := FO(s => f.GetS()^); r[3] := gs.a;
d := FO(e => f.GetE()^); r[4] := BOOL_TO_INT(ge = E_A.A2);
d := q.M(o => f.GetP()^); r[5] := gi;
q(o => d, x := f.GetP()^); r[6] := gi;
cnt := 0; r[7] := IO(f.GetP()^) + IO(f.GetS()^.a); r[8] := gi; r[9] := gs.a; r[10] := cnt;
d := IO(f.PP^); r[11] := gi;
d := FO(t => u.t); r[12] := LEN(u.t);
u.a[1] := 0; cnt := 0; d := IO(u.a[Nx()]); r[13] := u.a[1]; r[14] := cnt;
cnt := 0; d := FO(o => u.a[Nx()]); r[15] := u.a[1]; r[16] := cnt;
r[17] := k[0].i + k[1].i;`),
      { headerFileName: "generated.hpp", features: FEATURES },
    );
    expect(result.errors).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir: dir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "targets",
        mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < 18; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
      }).trim(),
    ).toBe("3 1 3 4 1 6 7 13 8 5 2 9 3 1 1 3 1 10");
  }, 120_000);
});
