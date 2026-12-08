// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 85): the REF_TO comparisons item 85 accepts build and give
 * the right answer. A subrange's REF_TO beside a REF_TO, POINTER TO, ADR or
 * REF of its base (C++ holds the subrange raw, the base in an IECVar of the
 * same layout), two subranges of one base, an INT alias beside INT, REF_TOs of
 * two interfaces (compared by the instance) and NULL beside NULL; each failed
 * g++. Same-bound ARRAY targets, two-level REF_TOs and REF of one interface
 * variable built before and are kept.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE SR : INT(0..10); END_TYPE
TYPE SR2 : INT(0..5); END_TYPE
TYPE MI : INT; END_TYPE
TYPE A3 : ARRAY[1..3] OF INT; END_TYPE
TYPE A3B : ARRAY[1..3] OF INT; END_TYPE
INTERFACE ITF
END_INTERFACE
INTERFACE ITF2
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS ITF, ITF2
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBBase
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT := 3; s : SR := 3; s2 : SR2; mi : MI;
  rsr : REF_TO SR; rs2 : REF_TO SR2; ri : REF_TO INT; pi : POINTER TO INT;
  psr : POINTER TO SR; rmi : REF_TO MI;
  a3 : ARRAY[1..3] OF INT; ai3 : A3; ai3b : A3B; rai : REF_TO A3; rai3b : REF_TO A3B;
  f : FB; f2 : FB; itf : ITF; ritf : REF_TO ITF; ritf2 : REF_TO ITF2;
  fb : FBBase; rb : REF_TO FBBase; rrb : REF_TO REF_TO FBBase;
  b : ARRAY[1..18] OF BOOL; END_VAR
rsr := REF(s);
ri := REF(i);
pi := ADR(i);
psr := ADR(s);
rs2 := REF(s2);
rai := REF(ai3);
rai3b := REF(ai3b);
ritf := REF(f);
ritf2 := REF(f);
rb := REF(fb);
rrb := REF(rb);
itf := f;
b[1] := rsr = ri;
b[2] := ri <> rsr;
b[3] := EQ(rsr, REF(s));
b[4] := ri = ADR(s);
b[5] := rsr = psr;
b[6] := pi = rsr;
b[7] := rs2 = rsr;
b[8] := ri = REF(mi);
rmi := ri;
b[9] := NE(rmi, REF(mi));
b[10] := rai = REF(ai3);
b[11] := rai = rai3b;
b[12] := rai = REF(a3);
b[13] := ritf = ritf2;
ritf2 := REF(f2);
b[14] := ritf = ritf2;
b[15] := rrb = REF(rb);
b[16] := REF(itf) = REF(itf);
rsr := 0;
ri := 0;
b[17] := rsr = ri;
ritf := 0;
ritf2 := 0;
b[18] := ritf = ritf2;
END_PROGRAM`;

describe.skipIf(!hasGpp)(
  "S20 item 85: REF_TO comparisons of targets held alike, built and run",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-refrest-"));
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
          testName: `s20_refrest_${strict ? "strict" : "default"}`,
          mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 18; ++i) std::cout << m.B[i].get();
    std::cout << std::endl;
    return 0;
}
`,
        });
        // 1 rsr = ri FALSE (s vs i), 2 TRUE, 3 TRUE, 4 FALSE, 5 TRUE (psr is
        // s), 6 FALSE, 7 FALSE (s2 vs s), 8 FALSE (i vs mi), 9 TRUE, 10 TRUE,
        // 11 FALSE (ai3 vs ai3b), 12 FALSE, 13 TRUE (both f), 14 FALSE (f vs
        // f2), 15 TRUE, 16 TRUE, 17 TRUE (both NULL), 18 TRUE (both NULL)
        expect(stdout.trim()).toBe("011010001100101111");
      });
    }
  },
);
