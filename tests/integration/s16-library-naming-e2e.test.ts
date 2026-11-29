// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: library declarations named like a runtime function (a FUNCTION
 * ADD_TIME, TYPEs LT/GT/LE, a FUNCTION_BLOCK SUB, a global LN) emitted as
 * NAME_ and used bare and through the namespace; calls qualified by a
 * library namespace call its FUNCTION of a standard function's name, bare
 * calls keep the standard one. Library INTERFACEs: implemented by library
 * and user blocks, extended, with properties, called through, bare and
 * through the namespace. A library REFERENCE TO ARRAY alias. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");

function library(name: string, ns: string, source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: ns,
    dependencies: BUNDLED,
    features: ["+property", "+fb_property", "+reference_to", "+ref_assign"],
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

const NAMES = `TYPE LT : STRUCT a : INT := 7; END_STRUCT; END_TYPE
TYPE LE : INT; END_TYPE
TYPE GT : (RED, GREEN := 5, BLUE); END_TYPE
VAR_GLOBAL LN : INT := 9; END_VAR
FUNCTION ADD_TIME : TIME
VAR_INPUT a : TIME; b : TIME; END_VAR
ADD_TIME := a + b + T#1ms;
END_FUNCTION
FUNCTION_BLOCK SUB
VAR_INPUT x : LT; END_VAR
VAR_OUTPUT y : INT; c : GT := GT#BLUE; END_VAR
y := x.a * 2 + LN;
END_FUNCTION_BLOCK
FUNCTION MkLt : LT
VAR_INPUT v : INT; END_VAR
MkLt.a := v;
END_FUNCTION
`;

const STD = `FUNCTION ADD : INT VAR_INPUT a : INT; b : INT; END_VAR ADD := a + b + 100; END_FUNCTION
FUNCTION SUB : INT VAR_INPUT a : INT; b : INT; END_VAR SUB := 55; END_FUNCTION
FUNCTION MUL : INT VAR_INPUT a : INT; b : INT; END_VAR MUL := 42; END_FUNCTION
FUNCTION LIMIT : INT VAR_INPUT mn : INT; v : INT; mx : INT; END_VAR LIMIT := 66; END_FUNCTION
FUNCTION MAX : INT VAR_INPUT a : INT; b : INT; END_VAR MAX := 88; END_FUNCTION
`;

const INTERFACES = `INTERFACE I_Base
METHOD Get : INT
END_METHOD
END_INTERFACE
INTERFACE I_C EXTENDS I_Base
METHOD Bump : INT
END_METHOD
PROPERTY Val : INT
GET
END_GET
SET
END_SET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK LC IMPLEMENTS I_C
VAR n : INT; END_VAR
METHOD Get : INT Get := n * 3; END_METHOD
METHOD Bump : INT
n := n + 1;
Bump := n;
END_METHOD
PROPERTY Val : INT
GET Val := n; END_GET
SET n := Val; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION Twice : INT
VAR_INPUT i : I_C; END_VAR
Twice := i.Bump() + i.Bump();
END_FUNCTION
`;

const USER_BLOCKS = `FUNCTION_BLOCK UC IMPLEMENTS I_C
VAR n : INT := 10; END_VAR
METHOD Get : INT Get := 1; END_METHOD
METHOD Bump : INT Bump := n; END_METHOD
PROPERTY Val : INT
GET Val := n; END_GET
SET n := Val; END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK UX EXTENDS LC
METHOD Bump : INT Bump := 500; END_METHOD
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("library names like runtime functions — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s16g5-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    names: string[],
    libraries: StlibArchive[],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: [
        "+library_namespaces",
        "+property",
        "+fb_property",
        "+reference_to",
        "+ref_assign",
      ],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s16g5_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${names.map((m) => `(long long)p.${m}`).join(` << " " << `)} << std::endl;
    return 0;
}
`,
    });
  };

  it("uses them by the bare name", () => {
    const out = run(
      `PROGRAM Main
VAR s : LT; f : SUB; t : TIME; e : LE := 5; g : GT := GT#GREEN;
  o : INT; p : DINT; q : INT; r : INT; u : INT; b : BOOL; l : INT; END_VAR
s := MkLt(21);
f(x := s); o := f.y;
t := ADD_TIME(T#1s, T#2s); p := TIME_TO_DINT(t);
q := e;
IF g = GT#GREEN AND f.c = GT#BLUE THEN r := 1; END_IF;
b := LT(1, 2); IF b THEN u := 1; END_IF;
l := LN;
END_PROGRAM
`,
      ["O", "P", "Q", "R", "U", "L"],
      [library("rn1", "NSN", NAMES)],
    );
    expect(out).toBe("51 3001 5 1 1 9");
  });

  it("uses them through the namespace", () => {
    const out = run(
      `PROGRAM Main
VAR s : NSN.LT; f : NSN.SUB; t : TIME; g : NSN.GT := NSN.GT#BLUE;
  o : INT; p : DINT; r : INT; l : INT; END_VAR
s := NSN.MkLt(4);
f(x := s); o := f.y;
t := NSN.ADD_TIME(T#1s, T#1s); p := TIME_TO_DINT(t);
IF g = NSN.GT#BLUE THEN r := 1; END_IF;
l := NSN.LN;
END_PROGRAM
`,
      ["O", "P", "R", "L"],
      [library("rn2", "NSN", NAMES)],
    );
    expect(out).toBe("17 2001 1 9");
  });

  it("a qualified call of a standard function's name calls the library's; the bare one the standard", () => {
    const out = run(
      `PROGRAM Main
VAR a : INT; b : INT; c : INT; d : INT; e : INT; f : INT; g : INT; h : INT; i : INT; j : INT; END_VAR
a := ADD(1, 2); b := NSW.ADD(1, 2);
c := SUB(5, 2); d := NSW.SUB(5, 2);
e := MUL(3, 4); f := NSW.MUL(3, 4);
g := LIMIT(0, 50, 10); h := NSW.LIMIT(0, 50, 10);
i := MAX(1, 2); j := NSW.MAX(1, 2);
END_PROGRAM
`,
      ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"],
      [library("rn3", "NSW", STD)],
    );
    expect(out).toBe("3 103 3 55 12 42 10 66 2 88");
  });

  it("calls through a library interface: library and user implementers, bases, properties", () => {
    const out = run(
      `${USER_BLOCKS}
PROGRAM Main
VAR a : LC; u : UC; x : UX; i : I_C; j : I_Base;
  o : INT; p : INT; q : INT; r : INT; s : INT; t : INT; END_VAR
i := a;
o := i.Bump() + i.Bump() * 10;
i.Val := 7; j := i; p := j.Get();
i := u; q := i.Bump() + i.Val;
i := x; r := i.Bump();
s := Twice(a);
j := u; t := j.Get();
END_PROGRAM
`,
      ["O", "P", "Q", "R", "S", "T"],
      [library("ri1", "NSI", INTERFACES)],
    );
    expect(out).toBe("21 21 20 500 17 1");
  });

  it("names a library interface through the namespace", () => {
    const out = run(
      `PROGRAM Main
VAR a : NSI.LC; i : NSI.I_C; j : NSI.I_Base; o : INT; p : INT; END_VAR
i := a; o := i.Bump();
j := i; p := j.Get() + NSI.Twice(a);
END_PROGRAM
`,
      ["O", "P"],
      [library("ri2", "NSI", INTERFACES)],
    );
    expect(out).toBe("1 8");
  });

  it("IMPLEMENTS and interface EXTENDS a library interface through the namespace", () => {
    const out = run(
      `INTERFACE I_U EXTENDS NSI.I_C
METHOD K : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK U1 EXTENDS NSI.LC
METHOD Get : INT Get := 40; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK U3 IMPLEMENTS NSI.I_Base
METHOD Get : INT Get := 5; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK U2 IMPLEMENTS I_U
METHOD Get : INT Get := 1; END_METHOD
METHOD Bump : INT Bump := 2; END_METHOD
METHOD K : INT K := 30; END_METHOD
PROPERTY Val : INT
GET Val := 3; END_GET
SET END_SET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : U1; b : U2; e : U3; j : NSI.I_Base; c : NSI.I_C; u : I_U;
  o : INT; p : INT; q : INT; r : INT; END_VAR
j := a; o := j.Get() + a.Bump();
u := b; p := u.K() + u.Bump();
c := u; q := c.Val + NSI.Twice(b);
j := e; r := j.Get();
END_PROGRAM
`,
      ["O", "P", "Q", "R"],
      [library("ri3", "NSI", INTERFACES)],
    );
    expect(out).toBe("41 32 7 5");
  });

  it("declares a library REFERENCE TO ARRAY alias, bare and through the namespace", () => {
    const out = run(
      `PROGRAM Main
VAR arr : ARRAY[0..2] OF INT := [1, 2, 3]; ra : RA; rb : NSA.RA; f : Summer;
  o : INT; p : INT; q : INT; END_VAR
ra REF= arr; rb REF= arr;
o := ra[1] + rb[2];
f(r := ra); p := f.s;
arr[0] := 10; q := Sum3(rb);
END_PROGRAM
`,
      ["O", "P", "Q"],
      [
        library(
          "rr1",
          "NSA",
          `TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
FUNCTION_BLOCK Summer
VAR_INPUT r : RA; END_VAR
VAR_OUTPUT s : INT; END_VAR
s := r[0] + r[1] + r[2];
END_FUNCTION_BLOCK
FUNCTION Sum3 : INT
VAR_INPUT r : RA; END_VAR
Sum3 := r[0] + r[1] + r[2];
END_FUNCTION
`,
        ),
      ],
    );
    expect(out).toBe("5 6 15");
  });

  it("a library FUNCTION of a standard function's name: the call that fits only it calls it", () => {
    const out = run(
      `PROGRAM Main VAR o : INT; p : INT; END_VAR
o := LIMIT(0, 50, 10); p := LIMIT(3);
END_PROGRAM
`,
      ["O", "P"],
      [
        library(
          "rn4",
          "NSL",
          `FUNCTION LIMIT : INT VAR_INPUT a : INT; END_VAR LIMIT := a + 1000; END_FUNCTION`,
        ),
      ],
    );
    expect(out).toBe("10 1003");
  });
});
