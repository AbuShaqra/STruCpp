// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S22: writes through GET-only REFERENCE TO properties on an FB and
 * through an interface, built and run with g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE Point : STRUCT x : INT; y : INT; END_STRUCT END_TYPE
INTERFACE IFb
PROPERTY P : REFERENCE TO Point
GET END_GET
END_PROPERTY
PROPERTY N : REFERENCE TO INT
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IFb
VAR PUBLIC targetP : Point := (x := 1, y := 2); targetN : INT := 3; END_VAR
PROPERTY P : REFERENCE TO Point
GET P REF= targetP; END_GET
END_PROPERTY
PROPERTY N : REFERENCE TO INT
GET N REF= targetN; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; it : IFb; q : Point; out : ARRAY[0..2] OF INT; END_VAR
f.P.x := 10;
f.N := 7;
it := f;
it.P.y := 20;
it.N := 9;
out[0] := f.P.x + f.P.y;
out[1] := f.N;
q.x := 30;
q.y := 40;
it.P := q;
out[2] := f.P.x + f.P.y;
END_PROGRAM
`;

describe.skipIf(!hasGpp)(
  "S22: GET-only REFERENCE TO property writes — g++ e2e",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s22-refprop-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("writes members and whole values through reference properties", () => {
      const r = compile(SOURCE, {
        headerFileName: "generated.hpp",
        features: ["property"],
      });
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "ref_property_writes",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.at(0).get() << " " << p.OUT.at(1).get() << " " << p.OUT.at(2).get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("30 9 70");
    });

    it("writes through nested reference property chains on THIS, SUPER, bare and root variables", () => {
      const r = compile(
        `FUNCTION_BLOCK Z
VAR PUBLIC v : INT := 0; END_VAR
PROPERTY Q : INT
GET Q := v; END_GET
SET v := v + Q; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR PUBLIC z : Z; END_VAR
PROPERTY R : REFERENCE TO Z
GET R REF= z; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Base
VAR PUBLIC h : H; END_VAR
PROPERTY P : REFERENCE TO H
GET P REF= h; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Base
METHOD m
THIS.h.R.Q := 1;
THIS.P.R.Q := 2;
SUPER.h.R.Q := 4;
SUPER.P.R.Q := 5;
h.R.Q := 8;
P.R.Q := 16;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : Derived; out : INT; END_VAR
d();
d.m();
d.h.R.Q := 32;
d.P.R.Q := 64;
out := d.h.z.v;
END_PROGRAM
`,
        {
          headerFileName: "generated.hpp",
          features: ["property", "struct_extends"],
        },
      );
      expect(r.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: "ref_property_nested_writes",
        mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT.get() << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe("132");
    });
  },
);
