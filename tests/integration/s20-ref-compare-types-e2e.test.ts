// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 78): the REF_TO comparisons the checker accepts build and
 * give the right answer. A derived block's REF_TO against a base REF_TO,
 * `ADR` or `REF` of a base instance (`rd = rb`, `rd = ADR(f)`, failed g++), a
 * REF_TO against a POINTER TO of the same or a related target (`ri = pi`,
 * `rb = pd`, `pf = rd`, failed g++), and REF_TOs of elementary types C++
 * holds alike (`REF_TO DWORD = REF_TO UDINT`, built before).
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE ST : STRUCT a : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FBBase
VAR_OUTPUT q : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer EXTENDS FBBase
END_FUNCTION_BLOCK
FUNCTION_BLOCK FDer2 EXTENDS FDer
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FBBase; d : FDer; d2 : FDer; e : FDer2; i : INT; i2 : INT; s : ST;
  ud : UDINT; dw : DWORD;
  rb : REF_TO FBBase; rd : REF_TO FDer; re : REF_TO FDer2;
  pd : POINTER TO FDer; pf : POINTER TO FBBase; ri : REF_TO INT;
  pi : POINTER TO INT; rs : REF_TO ST; ps : POINTER TO ST;
  rdw : REF_TO DWORD; rud : REF_TO UDINT;
  b : ARRAY[1..16] OF BOOL; END_VAR
rb := REF(d);
rd := REF(d);
re := REF(e);
pd := ADR(d);
pf := ADR(f);
ri := REF(i);
pi := ADR(i);
rs := REF(s);
ps := ADR(s);
rud := REF(ud);
b[1] := rd = rb;
b[2] := rd <> rb;
b[3] := EQ(rd, rb);
b[4] := rd = ADR(f);
b[5] := NE(ADR(f), rd);
b[6] := rd = REF(d2);
b[7] := re = rb;
b[8] := rb = pd;
b[9] := pf = rd;
b[10] := ri = pi;
b[11] := pi <> ri;
b[12] := rs = ps;
b[13] := rdw = rud;
rdw := REF(dw);
b[14] := rdw <> rud;
b[15] := rb = ADR(d);
b[16] := rd = rd;
END_PROGRAM`;

describe.skipIf(!hasGpp)(
  "S20 item 78: REF_TO comparisons of related targets, built and run",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refcmp-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    for (const strict of [false, true]) {
      it(`compares the addresses (${strict ? "--strict" : "default"})`, () => {
        const result = compile(SOURCE, {
          headerFileName: "generated.hpp",
          strict,
        });
        expect(result.errors).toEqual([]);
        const stdout = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: `s20_refcmp_${strict ? "strict" : "default"}`,
          mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 16; ++i) std::cout << m.B[i].get();
    std::cout << std::endl;
    return 0;
}
`,
        });
        // 1 rd = rb (both d), 2 FALSE, 3, 4 FALSE (f), 5 TRUE, 6 FALSE (d2),
        // 7 FALSE (e vs d), 8 TRUE, 9 FALSE, 10, 11 FALSE, 12, 13 FALSE
        // (rdw NULL), 14 TRUE (dw vs ud), 15, 16
        expect(stdout.trim()).toBe("1010100101010111");
      });
    }
  },
);
