// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 128: g++ builds and runs REF_TO binding to ADR(px^),
 * MAX(ADR(x), ADR(y)) passed to a POINTER TO input, and comparisons of the
 * address of interface variables.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

describe.skipIf(!hasGpp)("S21 item 128: address and REF_TO forms", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-128-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("binds a REF_TO to ADR(px^) and passes it to an input", () => {
    const r = compile(
      `FUNCTION FRD : INT
VAR_INPUT r : REF_TO INT; END_VAR
FRD := r^;
END_FUNCTION
PROGRAM MAIN
VAR x : INT := 3; px : POINTER TO INT; rd : REF_TO INT;
  r : REF_TO INT; rr : REF_TO INT; ppx : POINTER TO POINTER TO INT; rp : REF_TO POINTER TO INT;
  out, out2, out3, out4 : INT; END_VAR
px := ADR(x);
rd := ADR(px^);
rd^ := 11;
out := x;
out2 := FRD(ADR(px^));
r := REF(x);
rr := ADR(r^);
out3 := FRD(ADR(r^));
ppx := ADR(px);
rp := ADR(ppx^);
out4 := rp^^;
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        features: ["+pointer_to", "+reference_to", "+ref_assign"],
      },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.OUT) << " " << (+c.OUT2) << " " << (+c.OUT3) << " " << (+c.OUT4) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_128_adr_deref",
        mainCode: main,
      }).trim(),
    ).toBe("11 11 11 11");
  });

  it("passes MAX of addresses to a POINTER TO input", () => {
    const r = compile(
      `FUNCTION F : INT
VAR_INPUT p : POINTER TO INT; END_VAR
F := p^;
END_FUNCTION
PROGRAM MAIN
VAR x : INT := 3; y : INT := 7; out : INT; END_VAR
out := F(MAX(ADR(x), ADR(y)));
IF out = 3 OR out = 7 THEN out := 100; END_IF
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        features: ["+pointer_to", "+reference_to"],
      },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.OUT) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_128_max_adr",
        mainCode: main,
      }).trim(),
    ).toBe("100");
  });

  it("compares interface variable addresses and a REF_TO beside one", () => {
    const r = compile(
      `INTERFACE ITF END_INTERFACE
INTERFACE ITF2 END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS ITF END_FUNCTION_BLOCK
PROGRAM MAIN
VAR f : FB; itf : ITF; it2 : ITF2; rf : REF_TO FB; b1, b2, b3, b4 : BOOL; END_VAR
itf := f; rf := REF(f);
b1 := rf = ADR(itf);
b2 := ADR(itf) = ADR(itf);
b3 := ADR(itf) = ADR(it2);
b4 := REF(itf) = ADR(itf);
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        features: ["+pointer_to", "+reference_to"],
      },
    );
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    strucpp::Program_MAIN c; c.run();
    std::cout << (+c.B1) << (+c.B2) << (+c.B3) << (+c.B4) << std::endl;
    return 0;
}
`;
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode!,
        cppCode: r.cppCode!,
        testName: "s21_128_itf_adr",
        mainCode: main,
      }).trim(),
    ).toBe("0101");
  });
});
