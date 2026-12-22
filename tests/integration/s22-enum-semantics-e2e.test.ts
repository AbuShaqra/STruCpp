// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S22 item 4: relaxed enum assignments, comparisons, array indexes
 * and initializers compile to working C++ and run under g++.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const SOURCE = `TYPE E_INT : INT (A := 0, B := 1); END_TYPE
TYPE E_DINT : DINT (X := 0, Y := 2); END_TYPE
TYPE E_WORD : WORD (W0 := 0, W1 := 1); END_TYPE
TYPE S : STRUCT e : E_INT; END_STRUCT END_TYPE
TYPE SD : STRUCT
  a : E_INT := 2;
  b : E_DINT := 2;
  c : E_INT := E_INT#B;
END_STRUCT END_TYPE
TYPE Range : INT (0..10); END_TYPE
FUNCTION TakeInt : INT
VAR_INPUT v : INT; END_VAR
TakeInt := v + 1;
END_FUNCTION
FUNCTION TakeEnum : INT
VAR_INPUT v : E_INT; END_VAR
TakeEnum := TO_INT(v);
END_FUNCTION
PROGRAM Main
VAR
  e : E_INT;
  r : E_DINT;
  w : E_WORD;
  i : INT;
  ok : BOOL;
  arr : ARRAY[0..3] OF INT := [10, 20, 30, 40];
  initInt : E_INT := 1;
  initOther : E_DINT := 2;
  initArr : ARRAY[0..1] OF E_INT := [1, E_INT#B];
  initStruct : S := (e := 2);
  sd : SD;
  rng : Range;
  fromRange : E_INT := rng;
  wd : WORD;
  out : ARRAY[0..14] OF INT;
END_VAR
e := 2;
i := e;
i := i + TakeInt(E_INT#B);
i := i + TakeEnum(1);
ok := e = E_DINT#Y;
IF ok THEN i := i + 10; END_IF;
arr[e] := 99;
out[0] := i;
out[1] := arr[2];
out[2] := initInt;
out[3] := initOther;
out[4] := initArr[0] + initArr[1];
out[5] := initStruct.e;
e := E_INT#B;
out[6] := e;
e := i;
wd := e;
ok := e = wd;
out[7] := wd;
out[8] := 0;
IF ok THEN out[8] := 1; END_IF;
out[9] := TakeEnum(i);
out[10] := TakeInt(e);
out[11] := sd.a;
out[12] := sd.b;
out[13] := sd.c;
rng := 4;
e := rng;
out[14] := e;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("S22 item 4: enumeration semantics — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s22-enum-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("runs relaxed enum conversions and indexes", () => {
    const r = compile(SOURCE, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const stdout = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "enum_semantics",
      mainCode: `#include <iostream>
int main() {
    strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < 15; ++i)
        std::cout << p.OUT.at(i).get() << (i == 14 ? "\\n" : " ");
    return 0;
}
`,
    });
    expect(stdout).toBe("15 99 1 2 2 2 1 15 1 15 16 2 2 1 4");
  });

  it("refuses cross-enumeration initializers, assignments, arguments and in-outs", () => {
    const types = `TYPE E_INT : INT (A := 0, B := 1); END_TYPE
TYPE E_DINT : DINT (X := 0, Y := 2); END_TYPE
FUNCTION TakeEnum : INT
VAR_INPUT v : E_INT; END_VAR
TakeEnum := TO_INT(v);
END_FUNCTION
FUNCTION TakeInOut : INT
VAR_IN_OUT v : E_INT; END_VAR
TakeInOut := TO_INT(v);
END_FUNCTION
PROGRAM Main
`;
    const initSource = `${types}VAR
  initOther : E_DINT := E_INT#B;
  initArr : ARRAY[0..1] OF E_INT := [E_INT#A, E_DINT#Y];
END_VAR
END_PROGRAM
`;
    const bodySource = `${types}VAR e : E_INT; r : E_DINT; i : INT; END_VAR
e := r;
r := e;
i := TakeEnum(E_DINT#Y);
i := TakeInOut(r);
END_PROGRAM
`;
    for (const options of [
      {},
      { dialect: "iec-3" as const },
      { strict: true },
    ]) {
      const messages = (source: string): string[] =>
        compile(source, {
          headerFileName: "generated.hpp",
          ...options,
        }).errors.map((e) => e.message);
      expect(messages(initSource), JSON.stringify(options)).toEqual([
        "Cannot assign E_INT to E_DINT",
        "Cannot assign E_DINT to E_INT",
      ]);
      expect(messages(bodySource), JSON.stringify(options)).toEqual([
        "Cannot assign E_DINT to E_INT",
        "Cannot assign E_INT to E_DINT",
        "Cannot assign E_DINT to parameter 'v' of type E_INT",
        "Cannot assign E_DINT to parameter 'v' of type E_INT",
      ]);
    }
  });
});
