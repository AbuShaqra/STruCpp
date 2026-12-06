// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: forms that passed the check and then failed g++, built and run with
 * g++ (initial values through a REFERENCE TO, a POINTER TO a STRING alias
 * compared, in-outs in a PROPERTY GET, a type named like an inherited member,
 * REFERENCE TO elements bound by a structure initializer, a library namespace
 * named like a FUNCTION, members named like a library type's C++ name, with
 * their debug tables), and the start-up faults the warnings name.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import { compile, compileStlib } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
  RUNTIME_INCLUDE_PATH,
} from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");
const FEATURES = [
  "+reference_to",
  "+ref_assign",
  "+library_namespaces",
  "+property",
  "+fb_property",
];

const CFG = `
CONFIGURATION Config0
  RESOURCE Res0 ON PLC
    TASK task0(INTERVAL := T#20ms, PRIORITY := 0);
    PROGRAM instance0 WITH task0 : Main;
  END_RESOURCE
END_CONFIGURATION`;

/** A library archive compiled from `source`, as a consumer loads it. */
function library(source: string, name: string, ns: string): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: ns,
    dependencies: BUNDLED,
    features: FEATURES,
  });
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
}

describe.skipIf(!hasGpp)("S17 forms that failed g++ — e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s17f-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    names: string[],
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: FEATURES,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s17f_${++n}`,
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

  /** g++ syntax check of the program and its debug table; "" when both compile. */
  const debugTable = (
    source: string,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(`${source}${CFG}`, {
      headerFileName: "generated.hpp",
      libraries: [...BUNDLED, ...libraries],
      features: FEATURES,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(result.debugTableCpp).toBeTruthy();
    const dir = path.join(tempDir, `dbg_${++n}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "generated.hpp"), result.headerCode);
    fs.writeFileSync(path.join(dir, "generated.cpp"), result.cppCode);
    fs.writeFileSync(path.join(dir, "debug.cpp"), result.debugTableCpp!);
    for (const file of ["generated.cpp", "debug.cpp"]) {
      try {
        execSync(
          `g++ -std=c++17 -fsyntax-only -I"${RUNTIME_INCLUDE_PATH}" -I"${dir}" "${path.join(dir, file)}" 2>&1`,
          { encoding: "utf-8" },
        );
      } catch (e) {
        return (e as { stdout?: string }).stdout ?? String(e);
      }
    }
    return "";
  };

  it("reads a bound REFERENCE TO member in program, FB and global initial values", () => {
    const out = run(
      `TYPE ST : STRUCT v : INT := 3; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO ST := REF(g); END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR f : FB; x : INT := f.r.v; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := x;
END_FUNCTION_BLOCK
VAR_GLOBAL g : ST; gf : FB; gx : INT := gf.r.v; END_VAR
PROGRAM Main
VAR f : FB; h : H; R1 : INT := f.r.v; R2 : INT; END_VAR
h(); R2 := h.o + gx;
END_PROGRAM
`,
      ["R1", "R2"],
    );
    expect(out).toBe("3 6");
  });

  // The never-bound references: the program builds and faults as the warning says
  it("faults at start-up on a never-bound global or member REFERENCE TO", () => {
    for (const src of [
      `VAR_GLOBAL r : REFERENCE TO INT; gx : INT := r; END_VAR
PROGRAM Main
VAR R1 : INT; END_VAR
R1 := gx;
END_PROGRAM
`,
      `TYPE ST : STRUCT v : INT := 3; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO ST; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; R1 : INT := f.r.v; END_VAR
R1 := R1 + 1;
END_PROGRAM
`,
      `FUNCTION_BLOCK FB_R
VAR_OUTPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL gfb : FB_R; gp : POINTER TO INT := ADR(gfb.r); END_VAR
PROGRAM Main
VAR R1 : INT; END_VAR
R1 := 1;
END_PROGRAM
`,
    ]) {
      expect(() => run(src, ["R1"])).toThrow(/Unbound REFERENCE TO/);
    }
  });

  it("runs a full positional call of a FUNCTION whose VAR_OUTPUT comes first", () => {
    const out = run(
      `FUNCTION F : INT
VAR_OUTPUT o : ARRAY[*] OF INT; END_VAR
VAR_INPUT a : INT; END_VAR
o[LOWER_BOUND(o, 1)] := a; F := a;
END_FUNCTION
PROGRAM Main
VAR Y : INT; arr : ARRAY[0..2] OF INT; END_VAR
Y := F(arr, 5); Y := Y + arr[0];
END_PROGRAM
`,
      ["Y"],
    );
    expect(out).toBe("10");
  });

  it("compares a subrange with LTIME by the raw values", () => {
    const out = run(
      `PROGRAM Main
VAR x : INT(0..10) := 3; t : LTIME := LTIME#5ns; R1 : INT; END_VAR
IF x < t THEN R1 := 1; END_IF;
END_PROGRAM
`,
      ["R1"],
    );
    expect(out).toBe("1");
  });

  it("compares a POINTER TO a STRING alias with 0", () => {
    const out = run(
      `TYPE SS2 : STRING; END_TYPE
TYPE PSS2 : POINTER TO SS2; END_TYPE
PROGRAM Main
VAR s : SS2; ps : PSS2; R0 : INT; R1 : INT; END_VAR
R0 := BOOL_TO_INT(ps = 0);
ps := ADR(s);
R1 := BOOL_TO_INT(ps = 0);
END_PROGRAM
`,
      ["R0", "R1"],
    );
    expect(out).toBe("1 0");
  });

  it("runs a PROPERTY GET binding a member to an in-out, also of an alias, a library FUNCTION and another instance's METHOD", () => {
    const lib = library(
      `FUNCTION LF : INT
VAR_IN_OUT io : INT; END_VAR
io := io + 1; LF := io;
END_FUNCTION
`,
      "lio",
      "LI",
    );
    for (const call of [
      "FJ(io := v)",
      "FI(io := v)",
      "FJ(v)",
      "LF(io := v)",
      "go.M(io := v)",
    ]) {
      const out = run(
        `TYPE AI : INT; END_TYPE
FUNCTION FJ : INT
VAR_IN_OUT io : INT; END_VAR
io := io + 1; FJ := io;
END_FUNCTION
FUNCTION FI : INT
VAR_IN_OUT io : AI; END_VAR
io := io + 1; FI := io;
END_FUNCTION
FUNCTION_BLOCK O
METHOD M : INT
VAR_IN_OUT io : INT; END_VAR
io := io + 1; M := io;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL go : O; END_VAR
FUNCTION_BLOCK FBP
VAR v : INT := 4; END_VAR
PROPERTY P : INT
GET
P := ${call};
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR fp : FBP; R1 : INT; R2 : INT; END_VAR
R1 := fp.P; R2 := fp.P;
END_PROGRAM
`,
        ["R1", "R2"],
        [lib],
      );
      expect(out, call).toBe("5 6");
    }
  });

  it("sizes a STRING alias by a global constant", () => {
    const out = run(
      `VAR_GLOBAL CONSTANT N : INT := 6; END_VAR
TYPE ASN : STRING(N); END_TYPE
PROGRAM Main
VAR s : ASN; R1 : DINT; END_VAR
s := 'abcdefghijkl'; R1 := LEN(s);
END_PROGRAM
`,
      ["R1"],
    );
    expect(out).toBe("6");
  });

  const INHERITED = `TYPE Sp : INT; END_TYPE
TYPE St : STRUCT a : INT := 3; END_STRUCT; END_TYPE
FUNCTION_BLOCK Cnt
VAR_OUTPUT q : INT := 2; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR Cnt : INT := 5; Sp : INT := 1; St : INT := 10; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS B
VAR c2 : Cnt; ca : ARRAY[0..1] OF Cnt; s : Sp := 4; t : St; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_INPUT x : Sp; END_VAR
VAR l : Cnt; u : St; END_VAR
l(); M := l.q + x + u.a;
END_METHOD
c2(); ca[1](); o := c2.q + Cnt + ca[1].q + s + Sp + M(x := 7) + t.a + St;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; R1 : INT; END_VAR
d(); R1 := d.o;
END_PROGRAM
`;

  it("uses types named like inherited members in a derived FB, with its debug table", () => {
    expect(run(INHERITED, ["R1"])).toBe("39");
    expect(debugTable(INHERITED)).toBe("");
  });

  it("uses a type named like a member of a library base", () => {
    const lib = library(
      `FUNCTION_BLOCK LB
VAR Cnt : INT := 5; END_VAR
END_FUNCTION_BLOCK
`,
      "lbase",
      "LBN",
    );
    const out = run(
      `FUNCTION_BLOCK Cnt
VAR_OUTPUT q : INT := 2; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS LB
VAR c2 : Cnt; END_VAR
VAR_OUTPUT o : INT; END_VAR
c2(); o := c2.q + Cnt;
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : D; R1 : INT; END_VAR
d(); R1 := d.o;
END_PROGRAM
`,
      ["R1"],
      [lib],
    );
    expect(out).toBe("7");
  });

  it("binds REFERENCE TO elements of structure initializers", () => {
    const out = run(
      `TYPE S : STRUCT r : REFERENCE TO INT; k : INT := 1; END_STRUCT; END_TYPE
VAR_GLOBAL x : INT := 4; gs : S := (r := REF(x), k := 2); END_VAR
PROGRAM Main
VAR y : INT := 9; s : S := (r := REF(y)); nn : S := (r := NULL); V : INT; W : INT; N : INT; END_VAR
V := gs.r + gs.k; W := s.r; IF __ISVALIDREF(nn.r) THEN N := 1; END_IF;
s.r := 11;
W := W + y;
END_PROGRAM
`,
      ["V", "W", "N"],
    );
    expect(out).toBe("6 20 0");
  });

  it("sizes an ARRAY by a constant through a namespace named like a FUNCTION", () => {
    const lib = library(
      "VAR_GLOBAL CONSTANT NEG : INT := 3; END_VAR\n",
      "lneg",
      "LN",
    );
    const out = run(
      `PROGRAM Main
VAR a : ARRAY[0..LN.NEG] OF INT; Y : DINT; END_VAR
Y := UPPER_BOUND(a, 1);
END_PROGRAM
`,
      ["Y"],
      [lib],
    );
    expect(out).toBe("3");
  });

  it("renames members named like a library type's C++ name, with the debug table", () => {
    const lib = library(
      `TYPE LT : STRUCT a : INT := 7; END_STRUCT; END_TYPE
FUNCTION_BLOCK LIMIT
VAR_OUTPUT o : INT := 3; END_VAR
END_FUNCTION_BLOCK
`,
      "lnames",
      "LA",
    );
    const src = `TYPE U : STRUCT LT__L : INT := 4; s : LT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR LIMIT__L : INT := 2; h : LIMIT; END_VAR
VAR_OUTPUT o : INT; END_VAR
h(); o := h.o + LIMIT__L;
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : U; f : FB; TON : INT := 1; t : TON; R1 : INT; END_VAR
f(); t(IN := TRUE, PT := T#1ms); R1 := u.s.a + u.LT__L + f.o + TON;
END_PROGRAM
`;
    expect(run(src, ["R1"], [lib])).toBe("17");
    expect(debugTable(src, [lib])).toBe("");
  });
  it("sizes STRINGs by a library's C++ constants in a TYPE, a STRUCT field and a VAR_GLOBAL", () => {
    const out = run(
      `TYPE ASN : STRING(STRING_LENGTH); END_TYPE
TYPE MSG : STRUCT txt : STRING(STRING_LENGTH); n : INT; END_STRUCT END_TYPE
VAR_GLOBAL gs : STRING(STRING_LENGTH); gl : ARRAY[0..1] OF STRING(LIST_LENGTH); END_VAR
PROGRAM Main
VAR s : ASN; m : MSG; R1 : DINT; R2 : DINT; END_VAR
s := 'abcdefghijkl'; m.txt := 'hello'; gl[0] := m.txt; gs := s;
R1 := LEN(gs); R2 := LEN(gl[0]);
END_PROGRAM
`,
      ["R1", "R2"],
    );
    expect(out).toBe("12 5");
  });

  it("binds a REFERENCE TO element in a TYPE default of a STRUCT alias", () => {
    const out = run(
      `VAR_GLOBAL gx : INT := 6; END_VAR
TYPE S : STRUCT r : REFERENCE TO INT; END_STRUCT; END_TYPE
TYPE S2 : S := (r := REF(gx)); END_TYPE
PROGRAM Main
VAR a : S2; R1 : INT; R2 : INT; END_VAR
R1 := a.r; a.r := 9; R2 := gx;
END_PROGRAM
`,
      ["R1", "R2"],
    );
    expect(out).toBe("6 9");
  });

  it("reaches a library STRUCT field its archive renamed, with the debug table", () => {
    const lib = library(
      `FUNCTION_BLOCK LT2
VAR_OUTPUT TON : INT := 7; t : TON; END_VAR
TON := TON + 1;
END_FUNCTION_BLOCK
TYPE LS : STRUCT TON : INT := 9; t : TON; END_STRUCT; END_TYPE
`,
      "libton",
      "LTN",
    );
    const src = `PROGRAM Main
VAR f : LT2; s : LS := (TON := 4); R1 : INT; R2 : INT; END_VAR
f(); R1 := f.TON; s.TON := s.TON + 1; R2 := s.TON;
END_PROGRAM
`;
    expect(run(src, ["R1", "R2"], [lib])).toBe("8 5");
    expect(debugTable(src, [lib])).toBe("");
  });
  it("reads and addresses a bound global REFERENCE TO's referent in global initial values", () => {
    const out = run(
      `VAR_GLOBAL y : INT := 7; r : REFERENCE TO INT := REF(y); gx : INT := r;
  r2 : REFERENCE TO INT := REF(r); gp : POINTER TO INT := ADR(r); gq : REF_TO INT := REF(r); END_VAR
PROGRAM Main
VAR V : INT; W : INT; X : INT; Z : INT; END_VAR
y := 9; V := r2; W := gp^; X := gq^; Z := gx;
END_PROGRAM
`,
      ["V", "W", "X", "Z"],
    );
    expect(out).toBe("9 9 9 7");
  });

  it("keeps ADR of a never-bound global REFERENCE TO as before (no start-up fault)", () => {
    const out = run(
      `VAR_GLOBAL y : INT := 7; r : REFERENCE TO INT; gp : POINTER TO INT := ADR(r); END_VAR
PROGRAM Main
VAR V : INT; W : INT; END_VAR
r REF= y; IF gp = 0 THEN V := 1; ELSE V := 2; END_IF; W := r;
END_PROGRAM
`,
      ["V", "W"],
    );
    expect(out).toBe("2 7");
  });
  it("runs ADR of never-bound and bound REFERENCE TO members in PROGRAM initial values", () => {
    const out = run(
      `VAR_GLOBAL g : INT := 5; END_VAR
FUNCTION_BLOCK FB
VAR_OUTPUT r : REFERENCE TO INT := REF(g); END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBN
VAR_OUTPUT r : REFERENCE TO INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; fn : FBN; lr : REFERENCE TO INT; p : POINTER TO INT := ADR(f.r);
  q : POINTER TO INT := ADR(fn.r); w : POINTER TO INT := ADR(lr); R1 : INT; R2 : INT; R3 : INT; END_VAR
R1 := p^; IF q = 0 THEN R2 := 1; ELSE R2 := 2; END_IF; IF w = 0 THEN R3 := 1; ELSE R3 := 2; END_IF;
END_PROGRAM
`,
      ["R1", "R2", "R3"],
    );
    expect(out).toBe("5 2 2");
  });

  it("binds a REFERENCE TO ARRAY element of a structure initializer", () => {
    const out = run(
      `TYPE SA : STRUCT r : REFERENCE TO ARRAY[0..2] OF INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR arr : ARRAY[0..2] OF INT := [1, 2, 3]; a : SA := (r := REF(arr)); R1 : INT; END_VAR
a.r[1] := 9; R1 := a.r[2] + arr[1];
END_PROGRAM
`,
      ["R1"],
    );
    expect(out).toBe("12");
  });
  it("binds a REFERENCE TO element of a structure initializer to what a pointer points to", () => {
    const out = run(
      `TYPE S : STRUCT r : REFERENCE TO INT; END_STRUCT; END_TYPE
VAR_GLOBAL g : INT := 6; p : POINTER TO INT := ADR(g); END_VAR
PROGRAM Main
VAR s : S := (r := REF(p^)); R1 : INT; R2 : INT; END_VAR
R1 := s.r; g := 8; R2 := s.r;
END_PROGRAM
`,
      ["R1", "R2"],
    );
    expect(out).toBe("6 8");
  });
  it("reads a global REFERENCE TO an FB_init binds, the reader created after that FB_init", () => {
    const result = compile(
      `FUNCTION_BLOCK Binder
VAR_EXTERNAL y : INT; r : REFERENCE TO INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
r REF= y;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL y : INT := 7; r : REFERENCE TO INT; b : Binder; gx : INT := r; END_VAR
PROGRAM Main
VAR V : INT; END_VAR
V := gx;
END_PROGRAM
`,
      {
        headerFileName: "generated.hpp",
        libraries: BUNDLED,
        features: [...FEATURES, "+fb_init"],
      },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `s17f_${++n}`,
      mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << (long long)p.V << std::endl;
    return 0;
}
`,
    });
    expect(out).toBe("7");
  });
});
