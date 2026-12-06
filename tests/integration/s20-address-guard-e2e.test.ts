// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 14, built with g++ and run: the comparison functions compare a
 * pointer or address as the operators do, and an address offset typed as an
 * address keeps all 64 bits in a ULINT. An ADR on the left of a pointer
 * comparison builds (it failed g++ before).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

describeIfGpp("S20 item 14 e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-guard-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("compares through EQ/NE/GT/LE and offsets at full width", () => {
    const result = compile(
      `PROGRAM MAIN
VAR x, y : INT; p, q : POINTER TO INT; rf : REF_TO INT; xw : __XWORD;
  l : LWORD; u, a : ULINT; b1, b2, b3, b4, b5, b6, b7, b8, b9 : BOOL;
  o1, o2, o3 : BOOL; END_VAR
p := ADR(x); q := ADR(y); rf := REF(x); xw := ADR(x); l := TO_LWORD(ADR(x));
b1 := EQ(ADR(x), p);
b2 := NE(p, ADR(x));
b3 := EQ(p, q);
b4 := GT(ADR(x), p);
b5 := EQ(rf, REF(x));
b6 := EQ(xw, p);
b7 := EQ(l, p);
b8 := NE(p, 0);
b9 := LE(p, xw + 2);
o1 := ADR(x) = p;
o2 := ADR(x) > p;
o3 := ADR(y) <> p;
u := ADD(ADR(x), 1) + 1;
a := TO_ULINT(ADR(x));
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "address_guard",
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    bool b[] = {p.B1, p.B2, p.B3, p.B4, p.B5, p.B6, p.B7, p.B8, p.B9,
                p.O1, p.O2, p.O3};
    for (bool v : b) std::cout << (v ? "T" : "F");
    std::cout << " " << (static_cast<unsigned long long>(p.U) -
                         static_cast<unsigned long long>(p.A)) << std::endl;
    return 0;
}
`,
    });
    expect(out.trim()).toBe("TFFFTTTTTTFT 2");
  });
});
