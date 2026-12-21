// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy

/**
 * E2E for bitwise AND, OR and XOR on enumeration values under enum_integer_ops.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE E_Flags : INT (None := 0, FlagA := 1, FlagB := 2, FlagC := 4); END_TYPE
TYPE E_Bits : WORD (Zero := 0, One := 1); END_TYPE
PROGRAM Main
VAR f : E_Flags; i : INT; eb : E_Bits; w : WORD; END_VAR
f := E_Flags#FlagA OR E_Flags#FlagC;
i := f AND E_Flags#FlagB;
f := (E_Flags#FlagA OR E_Flags#FlagB) XOR E_Flags#FlagA;
i := i + TO_INT(f);
eb := E_Bits#One OR E_Bits#One;
w := eb XOR E_Bits#One;
i := i * 10 + TO_INT(eb);
i := i * 10 + TO_INT(w);
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "enum bitwise operations under enum_integer_ops - g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enum-bitwise-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("runs AND, OR and XOR on enum values", () => {
      const r = compile(SOURCE, { headerFileName: "generated.hpp" });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "enum_bitwise_ops",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_INT(p.I) << std::endl;
    return 0;
}
`,
      });
      // f = A|C = 5; i = f & B = 0; f = (A|B)^A = 2; i = 2;
      // eb = One|One = 1; w = eb^One = 0; i = 210
      expect(stdout).toBe("210");
    });

    it("runs enum bitwise in initializer elements and functional forms", () => {
      const r = compile(
        `TYPE E : INT (A := 1, B := 2, C := 4); END_TYPE
TYPE S : STRUCT g : INT := E#A OR E#B; END_STRUCT END_TYPE
FUNCTION_BLOCK FB VAR_INPUT g : INT; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR
  d : S;
  s : S := (g := E#A AND E#C);
  fb : FB := (g := E#A OR E#C);
  r : E;
  i : INT;
END_VAR
r := NOT (E#A OR E#B);
i := TO_INT(r);
r := AND(E#A OR E#C, E#B);
i := i + 10 + TO_INT(r);
r := OR(E#A, E#B);
i := i + TO_INT(r);
r := XOR(E#A, E#C);
i := i + TO_INT(r);
i := i + d.g + s.g + fb.g;
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "enum_bitwise_init_forms",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_INT(p.I) << std::endl;
    return 0;
}
`,
      });
      // NOT(A|B) = ~3 = -4 (r), i = -4; AND(A|C, B) = 5 & 2 = 0, i += 10 -> 6;
      // OR(A, B) = 3 -> 9; XOR(A, C) = 5 -> 14; d.g = A|B = 3, s.g = A&C = 0,
      // fb.g = A|C = 5 -> 22
      expect(stdout).toBe("22");
    });

    it("runs functional enum bitwise calls with literals, integers and bit strings", () => {
      const r = compile(
        `TYPE E : INT (A := 1, B := 2, C := 4); END_TYPE
TYPE EB : WORD (C := 1); END_TYPE
PROGRAM Main
VAR e : E := E#A; eb : EB := EB#C; i : DINT; w : WORD; END_VAR
i := TO_INT(OR(e, 3));
i := i * 10 + TO_INT(AND(e, 3));
i := i * 10 + TO_INT(OR(e, i));
i := i * 10 + TO_INT(XOR(E#C, 3));
w := AND(eb, WORD#16#F0);
i := i * 10 + TO_INT(w);
w := OR(eb, WORD#16#00F0);
i := i * 10 + TO_INT(w);
w := AND(eb, w);
i := i * 10 + TO_INT(w);
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "enum_bitwise_functional_mixed",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // OR(1, 3) = 3; AND(1, 3) = 1 -> 31; OR(1, 31) = 31 -> 341;
      // XOR(4, 3) = 7 -> 3417; AND(1, 16#F0) = 0 -> 34170;
      // OR(1, 16#00F0) = 241 -> 341941; AND(1, 241) = 1 -> 3419411
      expect(stdout).toBe("3419411");
    });

    it("runs aliased enum literals, methods and aliased enum bases", () => {
      const r = compile(
        `TYPE MYINT : INT; END_TYPE
TYPE E : MYINT (A := 1, B := 2); END_TYPE
TYPE EA : E; END_TYPE
TYPE SUBI : INT(0..10); END_TYPE
TYPE ESUB : SUBI (SA := 1, SB := 2); END_TYPE
FUNCTION_BLOCK FB
METHOD Get : E
Get := E#A OR E#B;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  fb : FB;
  e : E := E#A;
  esub : ESUB := ESUB#SA;
  a : ARRAY[0..0] OF INT := [EA#A AND 2];
  m : ARRAY[0..0] OF INT := [fb.Get() AND 2];
  i : DINT;
END_VAR
i := TO_INT(OR(e, 3));
i := i * 10 + a[0];
i := i * 10 + m[0];
i := i * 10 + TO_INT(OR(esub, 2));
i := i * 10 + TO_INT(esub OR 2);
END_PROGRAM
`,
        { headerFileName: "generated.hpp" },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "enum_bitwise_alias_method",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // OR(1, 3) = 3; EA#A & 2 = 1 & 2 = 0 -> 30;
      // fb.Get() = A|B = 3, & 2 = 2 -> 302;
      // OR(1, 2) = 3 functionally -> 3023, infix -> 30233
      expect(stdout).toBe("30233");
    });

    it("runs functional enum bitwise calls with library alias and subrange bases", () => {
      const built = compileStlib(
        [
          {
            source: `TYPE LBASE : INT; END_TYPE
TYPE ELI : LBASE (X := 1, Y := 2); END_TYPE
TYPE LSUB : INT(0..10); END_TYPE
TYPE ELS : LSUB (X := 1, Y := 2); END_TYPE`,
            fileName: "L.st",
          },
        ],
        { name: "L", version: "1.0.0", namespace: "l" },
      );
      expect(built.success).toBe(true);
      const r = compile(
        `PROGRAM Main
VAR e : ELI := ELI#X; s : ELS := ELS#X; i : DINT; END_VAR
i := TO_INT(OR(e, 3));
i := i * 10 + TO_INT(OR(s, 2));
END_PROGRAM
`,
        { headerFileName: "generated.hpp", libraries: [built.archive!] },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "enum_bitwise_library_bases",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << TO_DINT(p.I) << std::endl;
    return 0;
}
`,
      });
      // OR(1, 3) = 3; OR(1, 2) = 3 -> 33
      expect(stdout).toBe("33");
    });
  },
);
