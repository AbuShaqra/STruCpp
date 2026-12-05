// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S18 batch H, built with g++ and run: a REFERENCE TO a base FB bound to a
 * derived instance (REF=, a call input, an FB_init argument and REF_TO), and
 * the query operators returning values, and NULL for a NULL source.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S18 batch H e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s18h-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(
    source: string,
    name: string,
    options: Parameters<typeof compile>[1] = {},
  ): string {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT << std::endl;
    return 0;
}
`,
    });
  }

  const DERIVED = `FUNCTION_BLOCK FB_Base
VAR_OUTPUT x : INT; END_VAR
METHOD SetX : BOOL
x := 7;
SetX := TRUE;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Motor EXTENDS FB_Base
VAR_OUTPUT y : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_User
VAR_INPUT m : REFERENCE TO FB_Base; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; m : REFERENCE TO FB_Base; END_VAR
THIS^.m REF= m;
FB_init := TRUE;
END_METHOD
METHOD GetM : INT
GetM := m.x;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR motor : FB_Motor; rb : REFERENCE TO FB_Base; p : REF_TO FB_Base; u : FB_User(m := motor); w : FB_User; rv : REFERENCE TO FB_Motor; rb2 : REFERENCE TO FB_Base; ok : BOOL; out : INT; END_VAR
motor.SetX();
rb REF= motor;
p := REF(motor);
w(m := motor);
rb2 REF= rv;
ok := __ISVALIDREF(rb2);
out := rb.x + p^.x + w.GetM() + u.GetM();
IF NOT ok THEN out := out + 100; END_IF;
END_PROGRAM`;

  it("binds a derived instance to its base in every form", () => {
    const out = run(DERIVED, "s18h_derived", {
      features: ["+reference_to", "+ref_assign", "+fb_init", "+self_caret"],
    });
    expect(out).toBe("128");
  });

  const QUERY = `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface
METHOD GetA : INT
END_METHOD
END_INTERFACE
INTERFACE IB EXTENDS __SYSTEM.IQueryInterface
METHOD GetB : INT
END_METHOD
END_INTERFACE
INTERFACE IC EXTENDS __SYSTEM.IQueryInterface
METHOD GetC : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Base
VAR_OUTPUT tag : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FB_Base IMPLEMENTS IA, IB
METHOD GetA : INT
GetA := 11;
END_METHOD
METHOD GetB : INT
GetB := 22;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Plain EXTENDS FB_Base
VAR_OUTPUT p : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; a : IA; b : IB; c : IC; p : REF_TO FB; r : REF_TO FB_Plain; ok1, ok2, ok3, ok4 : BOOL; out : INT; END_VAR
a := f;
ok1 := __QUERYINTERFACE(a, b);
ok2 := __QUERYINTERFACE(a, c);
ok3 := __QUERYPOINTER(a, p);
ok4 := __QUERYPOINTER(a, r);
out := 0;
IF ok1 THEN out := out + 1; END_IF;
IF NOT ok2 THEN out := out + 10; END_IF;
IF c = 0 THEN out := out + 100; END_IF;
IF ok3 THEN out := out + p^.GetA(); END_IF;
IF ok4 AND r <> 0 THEN out := out + 1000; END_IF;
END_PROGRAM`;

  it("queries interfaces and pointers", () => {
    const out = run(QUERY, "s18h_query", {
      features: [
        "+reference_to",
        "+query_interface",
        "+query_pointer",
        "+interface_zero",
      ],
    });
    expect(out).toBe("1122");
  });

  it("binds any typed pointer to the instance, as TwinCAT does; NULL and FALSE for a NULL source", () => {
    const out = run(
      `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface
METHOD GetA : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Base
VAR_OUTPUT tag : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FB_Base IMPLEMENTS IA
METHOD GetA : INT
GetA := 11;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_Plain
VAR_OUTPUT p : INT; END_VAR
END_FUNCTION_BLOCK
TYPE PFB : POINTER TO FB; PAR : POINTER TO ARRAY[0..1] OF INT; PPF : POINTER TO POINTER TO FB; END_TYPE
PROGRAM MAIN
VAR f : FB; a, none : IA; r : POINTER TO FB_Plain; pi, pn : POINTER TO INT; al : PFB; ri : REF_TO INT; pia : POINTER TO IA; par : PAR; ppf : PPF; ok1, ok2, ok3, ok4, ok5, ok6, ok7, ok8 : BOOL; out : INT; END_VAR
a := f;
pn := ADR(out);
ok1 := __QUERYPOINTER(a, r);
ok2 := __QUERYPOINTER(a, pi);
ok3 := __QUERYPOINTER(none, pn);
out := 0;
IF ok1 AND r = ADR(f) THEN out := out + 1; END_IF;
IF ok2 AND pi = ADR(f) THEN out := out + 10; END_IF;
IF NOT ok3 AND pn = 0 THEN out := out + 100; END_IF;
ok4 := __QUERYPOINTER(a, al);
IF ok4 AND al = ADR(f) THEN out := out + al^.GetA() * 100; END_IF;
ok5 := __QUERYPOINTER(a, ri);
IF ok5 AND ri <> 0 THEN out := out + 2000; END_IF;
ok6 := __QUERYPOINTER(a, pia);
IF ok6 THEN out := out + 4000; END_IF;
ok7 := __QUERYPOINTER(a, par);
ok8 := __QUERYPOINTER(a, ppf);
IF ok7 AND ok8 AND par = ADR(f) AND ppf = ADR(f) THEN out := out + 8000; END_IF;
END_PROGRAM`,
      "s18h_query_pointee",
      {
        features: [
          "+reference_to",
          "+query_interface",
          "+query_pointer",
          "+interface_zero",
        ],
      },
    );
    expect(out).toBe("15211");
  });
});
