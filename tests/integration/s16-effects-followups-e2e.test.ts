// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: evaluation order with a METHOD storing its VAR_INST, a getter storing
 * into its instance and an indexed in-out bound before a later argument's
 * effect; bit and element store targets naming a by-copy argument; TYPE
 * defaults of a long date and time kind into the short one; and the fit
 * warning of SHL/SHR of untyped constants.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

/** `(long long)p.A << " " << ...` for the program members named. */
const members = (...names: string[]): string =>
  names.map((n) => `(long long)p.${n}`).join(` << " " << `);

describe("SHL and SHR of untyped constants", () => {
  it("warn when the value does not fit the target, as other constants do", () => {
    const r = compile(
      `PROGRAM P
VAR i : INT; w : WORD; END_VAR
i := SHL(16#4000, 1);
w := SHL(16#4000, 1);
i := SHR(16#4000, 1);
END_PROGRAM`,
      {},
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "The constant expression is 32768, outside INT (-32768..32767): it wraps",
    ]);
  });
});

describe.skipIf(!hasGpp)("effects and copy-outs — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16g3-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const build = (source: string, print: string): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: BUNDLED,
      features: ["+property", "+fb_property"],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s16g3_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${print} << std::endl;
    return 0;
}
`,
    });
  };

  it("a METHOD storing its VAR_INST and a getter storing into its instance run in ST order", () => {
    const out = build(
      `FUNCTION_BLOCK A
VAR n : INT; END_VAR
METHOD M : INT
VAR_INST k : INT; END_VAR
k := k + 1;
M := k;
END_METHOD
PROPERTY P : INT
GET
n := n + 1;
P := n;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR a : A; R1 : INT; R2 : INT; END_VAR
R1 := SUB(a.M(), a.M());
R2 := SUB(a.P, a.P);
END_PROGRAM`,
      members("R1", "R2"),
    );
    expect(out).toBe("-1 -1");
  });

  it("an indexed in-out is bound before a later argument changes its index", () => {
    const out = build(
      `FUNCTION Put : INT
VAR_IN_OUT x : INT; END_VAR
VAR_INPUT a : INT; END_VAR
x := a * 10;
Put := 0;
END_FUNCTION
FUNCTION Wg : INT
VAR_EXTERNAL g : INT; END_VAR
g := 1;
Wg := 7;
END_FUNCTION
VAR_GLOBAL g : INT; END_VAR
PROGRAM MAIN
VAR_EXTERNAL g : INT; END_VAR
VAR arr : ARRAY[0..1] OF INT; r : INT; R1 : INT; R2 : INT; END_VAR
r := Put(x := arr[g], a := Wg());
R1 := arr[0]; R2 := arr[1];
END_PROGRAM`,
      members("R1", "R2"),
    );
    expect(out).toBe("70 0");
  });

  it("a bit or element store target naming a by-copy argument is stored after the copy-out, its index read first", () => {
    const out = build(
      `TYPE WA : WORD; END_TYPE
FUNCTION FW : BOOL
VAR_IN_OUT x : WA; END_VAR
x := x OR 16#0001;
FW := TRUE;
END_FUNCTION
FUNCTION FI : INT
VAR_IN_OUT x : WA; END_VAR
x := 2;
FI := 7;
END_FUNCTION
PROGRAM MAIN
VAR w : WORD := 16#0010; a : ARRAY[0..3] OF INT; v : WORD := 1;
  R1 : WORD; R2 : INT; R3 : INT; END_VAR
w.3 := FW(x := w);
R1 := w;
a[v] := FI(x := v);
R2 := a[1]; R3 := a[2];
END_PROGRAM`,
      members("R1", "R2", "R3"),
    );
    // The index is read before the value, as without a by-copy argument
    expect(out).toBe("25 7 0");
  });

  it("an LDATE, LTOD or LDT TYPE default of a short form is converted", () => {
    const out = build(
      `TYPE TD : DATE := LDATE#2020-01-01; END_TYPE
TYPE TT : TOD := LTOD#10:00:00.5; END_TYPE
TYPE TDT : DT := LDT#2020-01-01-00:00:00; END_TYPE
PROGRAM MAIN
VAR d : TD; t : TT; x : TDT; R1 : UDINT; R2 : UDINT; R3 : UDINT; END_VAR
R1 := DATE_TO_UDINT(d); R2 := TOD_TO_UDINT(t); R3 := DT_TO_UDINT(x);
END_PROGRAM`,
      members("R1", "R2", "R3"),
    );
    expect(out).toBe("1577836800 36000500 1577836800");
  });
});
