// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 7, built with g++ and run: SEL and MUX of `ADR(x)` beside a pointer
 * of x's type select the right address, and a query whose source interface
 * does not EXTEND __SYSTEM.IQueryInterface (a warning by default) queries as
 * one that does.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S20 item 7 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-sev-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(
    source: string,
    name: string,
    options: Parameters<typeof compile>[1] = {},
  ): { out: string; warnings: string[] } {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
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
    return { out, warnings: result.warnings.map((w) => w.message) };
  }

  it("selects ADR beside a pointer of its type with SEL and MUX", () => {
    const { out } = run(
      `TYPE TD : DWORD; END_TYPE
PROGRAM MAIN
VAR x : DWORD := 1; y : DWORD := 20; z : DWORD := 300; td : TD := 4000;
  p, o : POINTER TO DWORD; k : INT; out : DWORD; END_VAR
p := ADR(y);
o := SEL(TRUE, p, ADR(x)); out := o^;
o := SEL(FALSE, p, ADR(x)); out := out + o^;
o := MUX(0, ADR(z), p); out := out + o^;
k := 1;
o := MUX(k, ADR(z), p, ADR(x)); out := out + o^;
k := 2;
o := MUX(k, ADR(z), p, ADR(x)); out := out + o^;
o := SEL(G := FALSE, IN0 := (ADR(td)), IN1 := p); out := out + o^;
END_PROGRAM`,
      "s20_sel_adr",
    );
    // 1 + 20 + 300 + 20 + 1 + 4000
    expect(out).toBe("4342");
  });

  it("queries through a source interface that does not extend the marker", () => {
    const { out, warnings } = run(
      `INTERFACE IB EXTENDS __SYSTEM.IQueryInterface
METHOD GetB : INT
END_METHOD
END_INTERFACE
INTERFACE IC EXTENDS __SYSTEM.IQueryInterface
METHOD GetC : INT
END_METHOD
END_INTERFACE
INTERFACE IPlain
METHOD GetP : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IPlain, IB
METHOD GetP : INT
GetP := 1;
END_METHOD
METHOD GetB : INT
GetB := 22;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; plain : IPlain; b : IB; c : IC; p : REF_TO FB; ok1, ok2, ok3 : BOOL; out : INT; END_VAR
plain := f;
ok1 := __QUERYINTERFACE(plain, b);
ok2 := __QUERYINTERFACE(plain, c);
ok3 := __QUERYPOINTER(plain, p);
out := 0;
IF ok1 THEN out := out + b.GetB(); END_IF;
IF NOT ok2 AND c = 0 THEN out := out + 100; END_IF;
IF ok3 THEN out := out + p^.GetP() * 1000; END_IF;
END_PROGRAM`,
      "s20_query_plain_source",
      {
        features: [
          "+reference_to",
          "+query_interface",
          "+query_pointer",
          "+interface_zero",
        ],
      },
    );
    expect(warnings).toEqual([
      "The source interface 'IPlain' of __QUERYINTERFACE must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query",
      "The source interface 'IPlain' of __QUERYINTERFACE must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query",
      "The source interface 'IPlain' of __QUERYPOINTER must EXTEND __SYSTEM.IQueryInterface; TwinCAT XAE refuses the query",
    ]);
    expect(out).toBe("1122");
  });
});
