// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 77): the forms the checker accepts around FB instances and
 * references build and run. A REF_TO input given REF(f), REF(d) or ADR(d)
 * (the last failed g++ for a FUNCTION input); a base REF_TO compared with
 * the address of a derived instance (`rb = ADR(d)`, `ADR(d) <> rb`, failed
 * g++); a METHOD and PROPERTY reached through a VAR_IN_OUT FB of a block,
 * own, inherited and from the block's METHOD (`io.Add(1)` failed g++
 * "IEC_INOUT<FB1> has no member named 'ADD'"), acting on the caller's
 * instance.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const REFS = `FUNCTION_BLOCK FB1
VAR_INPUT k : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
METHOD Id : INT
VAR_INPUT rm : REF_TO FB1; END_VAR
Id := rm^.q;
END_METHOD
q := k;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FB1
SUPER^();
END_FUNCTION_BLOCK
FUNCTION Fn : INT
VAR_INPUT rf : REF_TO FB1; END_VAR
Fn := rf^.q;
END_FUNCTION
FUNCTION_BLOCK T
VAR_INPUT rt : REF_TO FB1; END_VAR
VAR_OUTPUT n : INT; END_VAR
n := rt^.q;
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB1; d : FD; d2 : FD; t : T; rb : REF_TO FB1; rd : REF_TO FD;
  v : ARRAY[1..5] OF INT; b : ARRAY[1..8] OF BOOL; END_VAR
f(k := 3);
d(k := 4);
t(rt := REF(f));
v[1] := t.n;
t(rt := REF(d));
v[2] := t.n;
v[3] := Fn(ADR(d));
v[4] := Fn(rf := REF(d));
v[5] := f.Id(REF(d));
rb := REF(d);
rd := REF(d);
b[1] := rb = ADR(d);
b[2] := rb <> ADR(d);
b[3] := rb = ADR(d2);
b[4] := ADR(d) = rb;
b[5] := ADR(d2) <> rb;
b[6] := EQ(rb, ADR(d));
b[7] := NE(ADR(f), rb);
b[8] := rb = rd;
END_PROGRAM`;

const INOUT = `FUNCTION_BLOCK FBase
VAR_OUTPUT n : INT; END_VAR
METHOD Inh
VAR_INPUT k : INT; END_VAR
n := n + k * 100;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB1 EXTENDS FBase
VAR v : INT; END_VAR
METHOD Add : INT
VAR_INPUT k : INT; END_VAR
v := v + k;
n := v;
Add := v;
END_METHOD
PROPERTY P : INT
GET
P := v;
END_GET
SET
v := P;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Fx : INT
VAR_IN_OUT io : FB1; END_VAR
Fx := io.Add(1);
io.Add(2);
io.P := io.P + 10;
io.Inh(1);
END_FUNCTION
FUNCTION_BLOCK UBase
VAR_IN_OUT io : FB1; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK User EXTENDS UBase
VAR r : INT; END_VAR
METHOD Mx : INT
VAR_IN_OUT mio : FB1; END_VAR
mio.Add(3);
Mx := mio.P + io.Add(0);
END_METHOD
r := io.Add(5) + io.Add(0);
io.P := io.P + 1;
io.Inh(2);
END_FUNCTION_BLOCK
FUNCTION_BLOCK Own
VAR_IN_OUT io : FB1; END_VAR
io.Add(7);
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB1; g : FB1; u : User; o : Own; r1, r2 : INT; END_VAR
r1 := Fx(f);
u(io := f);
r2 := u.Mx(f);
o(io := g);
END_PROGRAM`;

describe.skipIf(!hasGpp)(
  "S20 item 77: instances and references, built and run",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-instref-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    for (const strict of [false, true]) {
      it(`passes REF/ADR to REF_TO inputs and compares rb with ADR(d) (${strict ? "--strict" : "default"})`, () => {
        const result = compile(REFS, {
          headerFileName: "generated.hpp",
          strict,
        });
        expect(result.errors).toEqual([]);
        const stdout = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: `s20_instref_refs_${strict ? "strict" : "default"}`,
          mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    for (int i = 1; i <= 5; ++i) std::cout << m.V[i].get() << " ";
    for (int i = 1; i <= 8; ++i) std::cout << m.B[i].get();
    std::cout << std::endl;
    return 0;
}
`,
        });
        // FALSE: b[2] (rb is d) and b[3] (d2)
        expect(stdout.trim()).toBe("3 4 4 4 4 10011111");
      });
    }

    it("calls methods and properties on the caller's instance through a VAR_IN_OUT", () => {
      const result = compile(INOUT, { headerFileName: "generated.hpp" });
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_instref_inout",
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::cout << m.R1.get() << " " << m.R2.get() << " " << m.U.R.get() << " "
              << m.F.N.get() << " " << m.F.get_P() << " " << m.G.get_P() << std::endl;
    return 0;
}
`,
      });
      // Fx: v 1, 3, P 13, n 103; User body: v 18 (r 36), P 19, n 218;
      // Mx: v 22, Mx 22 + 22; Own adds 7 to g
      expect(stdout.trim()).toBe("1 44 36 22 22 7");
    });
  },
);
