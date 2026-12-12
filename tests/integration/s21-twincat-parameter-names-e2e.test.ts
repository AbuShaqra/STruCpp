// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TwinCAT's parameter names of the standard counters, bistables and string
 * functions (`ctu(RESET := x)`, `LEFT(STR := s, SIZE := 2)`) mean the IEC ones:
 * the same program written with either gives the same C++. A name declared by
 * the sources is left alone, and a parameter given under both is refused.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, parseTestFile, analyzeTestFile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBS_DIR = path.resolve(__dirname, "../../libs");
const libraries = discoverStlibs(LIBS_DIR).filter(
  (a) => a.manifest.name !== "oscat-basic",
);

const options = {
  headerFileName: "generated.hpp",
  libraries,
  features: [
    "self_caret",
    "struct_extends",
    "program_methods",
    "property",
    "named_global_lists",
    "call_result_access",
  ],
};

const build = (source: string) => compile(source, options);
const messages = (source: string): string[] =>
  build(source).errors.map((e) => `${e.line}:${e.column} ${e.message}`);

/** `«TwinCAT|IEC»` in a source gives one program per spelling. */
const spelled = (source: string): [string, string] => [
  source.replace(/«(\w+)\|\w+»/g, "$1"),
  source.replace(/«\w+\|(\w+)»/g, "$1"),
];

const code = (source: string): string => {
  const result = build(source);
  expect(result.errors).toEqual([]);
  return `${result.headerCode}\n${result.cppCode}`;
};

const expectSame = (source: string): void => {
  const [twincat, iec] = spelled(source);
  expect(twincat).not.toBe(iec);
  expect(code(twincat)).toBe(code(iec));
};

const RUN = `PROGRAM Main
VAR
  c : CTU; d : CTD; ud : CTUD; s : SR; r : RS; v : ARRAY[0..8] OF INT;
  t : STRING; ok : BOOL;
END_VAR
c(CU := TRUE, PV := 1); v[0] := c.CV;
c(CU := FALSE, RESET := TRUE, PV := 1); v[1] := c.CV;
d(CD := FALSE, LOAD := TRUE, PV := 7); v[2] := d.CV;
ud(CU := FALSE, CD := FALSE, RESET := FALSE, LOAD := TRUE, PV := 5); v[3] := ud.CV;
ud.LOAD := FALSE; ud.RESET := TRUE; ud(); v[4] := ud.CV;
s(SET1 := TRUE, RESET := TRUE); v[5] := BOOL_TO_INT(s.Q1);
r(SET := TRUE, RESET1 := TRUE); v[6] := BOOL_TO_INT(r.Q1);
t := REPLACE(STR1 := CONCAT(STR1 := LEFT(STR := 'SUSI', SIZE := 2), STR2 := RIGHT(STR := 'abXY', SIZE := 2)),
  STR2 := 'K', L := 1, P := 1);
v[7] := FIND(STR1 := t, STR2 := 'X') * 10 + LEN(STR := t);
ok := t = 'KUXY' AND MID(STR := t, LEN := 2, POS := 3) = 'XY' AND DELETE(STR := t, LEN := 2, POS := 1) = 'XY'
  AND INSERT(STR1 := t, STR2 := '-', POS := 1) = 'K-UXY';
v[8] := BOOL_TO_INT(ok);
END_PROGRAM
`;

describe("TwinCAT's names of standard parameters", () => {
  it("are the IEC ones on every counter and bistable", () => {
    const types = ["", "_DINT", "_LINT", "_UDINT", "_ULINT"];
    expectSame(`PROGRAM Main
VAR
  ${types.map((t, i) => `u${i} : CTU${t}; d${i} : CTD${t}; ud${i} : CTUD${t};`).join(" ")}
  s : SR; r : RS;
END_VAR
${types
  .map(
    (_, i) => `u${i}(CU := TRUE, «RESET|R» := TRUE); u${i}.«RESET|R» := FALSE;
d${i}(«LOAD|LD» := TRUE); d${i}.«load|ld» := FALSE;
ud${i}(«RESET|R» := TRUE, «LOAD|LD» := FALSE); ud${i}.«RESET|R» := FALSE; ud${i}.«LOAD|LD» := TRUE;`,
  )
  .join("\n")}
s(«SET1|S1» := TRUE, «RESET|R» := FALSE); s.«SET1|S1» := FALSE; s.«RESET|R» := TRUE;
r(«SET|S» := TRUE, «RESET1|R1» := FALSE); r.«SET|S» := FALSE; r.«RESET1|R1» := TRUE;
END_PROGRAM`);
  });

  it("are the IEC ones on every string function", () => {
    expectSame(`PROGRAM Main
VAR t : STRING; n : INT; END_VAR
n := LEN(«STR|IN» := t) + FIND(«STR2|IN2» := 'K', «STR1|IN1» := t);
t := LEFT(«SIZE|L» := 3, «STR|IN» := t); t := RIGHT(«STR|IN» := t, «SIZE|L» := LEN(«STR|IN» := t));
t := MID(«STR|IN» := t, «LEN|L» := 2, «POS|P» := 1); t := DELETE(«STR|IN» := t, «LEN|L» := 1, «POS|P» := 2);
t := CONCAT(«STR1|IN1» := t, «STR2|IN2» := 'x', «STR3|IN3» := 'y');
t := INSERT(«STR1|IN1» := t, «STR2|IN2» := 'XY', «POS|P» := 1);
t := REPLACE(«STR1|IN1» := t, «STR2|IN2» := 'K', L := 1, P := 1);
END_PROGRAM`);
  });

  it("are the IEC ones however the instance is reached", () => {
    expectSame(`VAR_GLOBAL g : CTU; END_VAR
TYPE
  MyCtu : CTU;
  PC : POINTER TO CTU;
  Arr : ARRAY[0..1] OF CTU;
  Holder : STRUCT up : CTU := («RESET|R» := TRUE, PV := 4); list : Arr; END_STRUCT;
  Sub EXTENDS Holder : STRUCT x : INT; END_STRUCT;
END_TYPE
FUNCTION_BLOCK Derived EXTENDS CTU
VAR_OUTPUT seen : BOOL; END_VAR
seen := «RESET|R»;
«RESET|R» := FALSE;
SUPER^(«RESET|R» := seen);
END_FUNCTION_BLOCK
FUNCTION_BLOCK Wrap
VAR c : CTU; END_VAR
METHOD PUBLIC Go : BOOL
VAR_INPUT x : BOOL; END_VAR
c(CU := FALSE, «RESET|R» := x, PV := 2);
THIS^.c.«RESET|R» := x;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION Pass : BOOL
VAR_IN_OUT c : CTU; END_VAR
c(«RESET|R» := TRUE);
END_FUNCTION
PROGRAM Main
VAR
  c : CTU := («RESET|R» := TRUE, PV := 3); m : MyCtu; p : PC; q : POINTER TO CTU; dv : Derived; w : Wrap; b : BOOL;
  a : ARRAY[0..1] OF CTU := [(«RESET|R» := TRUE), (PV := 2)]; h : Sub; hs : ARRAY[0..1, 0..1] OF Holder;
  hi : Sub := (up := («RESET|R» := FALSE)); rr : REFERENCE TO CTU;
END_VAR
m(«RESET|R» := TRUE); m.«RESET|R» := b;
p := ADR(c); q := ADR(c); q^(«RESET|R» := TRUE); p^.«RESET|R» := FALSE; q^.«RESET|R» := FALSE;
a[1](«RESET|R» := TRUE); a[0].«RESET|R» := b;
h.up(«RESET|R» := TRUE); h.up.«RESET|R» := FALSE;
h.list[1](«RESET|R» := TRUE); h.list[1].«RESET|R» := TRUE; hs[0, 1].list[0].«RESET|R» := TRUE;
rr REF= c; rr(«RESET|R» := TRUE); rr.«RESET|R» := FALSE;
dv(«RESET|R» := TRUE); dv.«RESET|R» := dv.seen;
b := w.Go(x := b); b := Pass(c := c); g(«RESET|R» := b);
END_PROGRAM`);
  });

  it("leave a name the sources declare alone", () => {
    const result = code(`TYPE Mode : (RESET, RUN); END_TYPE
FUNCTION_BLOCK CTD
VAR_INPUT LOAD : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK Own EXTENDS CTU
VAR_INPUT RESET : INT; END_VAR
R := RESET > 0;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Stepper EXTENDS CTU
VAR m : Mode; END_VAR
m := RESET;
END_FUNCTION_BLOCK
FUNCTION LEFT : INT
VAR_INPUT STR : INT; SIZE : INT; END_VAR
LEFT := STR + SIZE;
END_FUNCTION
PROGRAM Main
VAR d : CTD; o : Own; st : Stepper; n : INT; END_VAR
d(LOAD := 4); d.LOAD := 5; o(RESET := 1); o.RESET := 2; st();
n := LEFT(STR := 1, SIZE := 2);
END_PROGRAM`);
    expect(result).toMatch(/O\.RESET = /);
    expect(result).toMatch(/D\.LOAD = /);
  });

  it.each([
    ["a STRUCT", "TYPE SR : STRUCT RESET : BOOL; END_STRUCT; END_TYPE"],
    ["a PROGRAM", "PROGRAM SR VAR_INPUT RESET : BOOL; END_VAR ; END_PROGRAM"],
  ])("leave %s named like a block alone", (_, declaration) => {
    expect(
      code(`${declaration}
PROGRAM Main
VAR x : SR; END_VAR
x.RESET := TRUE;
END_PROGRAM`),
    ).toMatch(/X\.RESET = /);
  });

  it("leave an interface named like a block alone", () => {
    expect(
      messages(`INTERFACE CTU
PROPERTY RESET : BOOL
SET
END_SET
END_PROPERTY
END_INTERFACE
PROGRAM Main
VAR i : CTU; END_VAR
i.RESET := TRUE;
END_PROGRAM`),
    ).toEqual([]);
  });

  it.each(["first", "last"])(
    "leave another library's block alone, loaded %s",
    (position) => {
      const other = compileStlib(
        [
          {
            fileName: "ctu.st",
            source: `FUNCTION_BLOCK CTU
VAR_INPUT RESET : BOOL; END_VAR
END_FUNCTION_BLOCK`,
          },
        ],
        { name: "mylib", version: "1.0.0", namespace: "mylib" },
      );
      expect(other.errors).toEqual([]);
      const source = `PROGRAM Main
VAR x : CTU; END_VAR
x(RESET := TRUE);
x.RESET := FALSE;
END_PROGRAM`;
      const result = compile(source, {
        ...options,
        libraries:
          position === "first"
            ? [other.archive, ...libraries]
            : [...libraries, other.archive],
      });
      expect(result.errors).toEqual([]);
      expect(result.cppCode).toMatch(/X\.RESET = /);
    },
  );

  it("leave a METHOD named like a string function alone", () => {
    const method = `METHOD LEFT : INT
VAR_INPUT STR : INT; SIZE : INT; END_VAR
LEFT := STR;
END_METHOD`;
    expect(
      messages(`FUNCTION_BLOCK Base
${method}
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS Base
VAR i : INT; END_VAR
i := LEFT(STR := 1, SIZE := 2);
END_FUNCTION_BLOCK
PROGRAM Main
VAR i : INT; d : Der; END_VAR
${method}
i := LEFT(STR := 1, SIZE := 2);
d();
END_PROGRAM`),
    ).toEqual([]);
  });

  it("leave a type named like a parameter alone in a derived block", () => {
    expect(
      code(`TYPE RESET : STRUCT a, b, c, d : LINT; END_STRUCT; END_TYPE
FUNCTION_BLOCK D EXTENDS CTU
VAR n : DINT; END_VAR
n := SIZEOF(RESET);
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : D; END_VAR
x();
END_PROGRAM`),
    ).not.toMatch(/SIZEOF\(R\)/);
  });

  it("mean the input where a METHOD has its own variable of the IEC name", () => {
    const method = (name: string) => `FUNCTION_BLOCK D EXTENDS CTU
METHOD M : BOOL
VAR_INPUT R : BOOL; END_VAR
${name} := TRUE;
M := R;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d1 : D; b : BOOL; END_VAR
b := d1.M(R := FALSE);
END_PROGRAM`;
    expect(code(method("RESET"))).toBe(code(method("THIS.R")));
  });

  it("are refused where a derived block hides the input", () => {
    expect(
      messages(`FUNCTION_BLOCK D EXTENDS CTU
VAR_INPUT R : REAL; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR d1 : D; END_VAR
d1(RESET := TRUE);
d1.RESET := TRUE;
END_PROGRAM`),
    ).toEqual([
      "6:4 D has no input or output named RESET",
      "7:1 Function block 'D' has no member 'RESET'",
    ]);
  });

  it("are the IEC ones through a global variable list", () => {
    const [twincat, iec] = spelled(`PROGRAM Main
GVL.c.«RESET|R» := TRUE;
GVL.c(«RESET|R» := TRUE);
GVL.p^.«RESET|R» := TRUE;
END_PROGRAM`).map((source) => {
      const result = compile(source, {
        ...options,
        additionalSources: [
          {
            fileName: "GVL.st",
            source: "VAR_GLOBAL c : CTU; p : POINTER TO CTU; END_VAR",
            globalListName: "GVL",
          },
        ],
      });
      expect(result.errors).toEqual([]);
      return result.cppCode;
    });
    expect(twincat).toBe(iec);
  });

  it("are the IEC ones on a pointer's element and on a call result", () => {
    expectSame(`INTERFACE I1
PROPERTY c : REFERENCE TO CTU
GET
END_GET
END_PROPERTY
METHOD P : POINTER TO CTU
END_METHOD
END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I1
VAR k : CTU; END_VAR
PROPERTY c : REFERENCE TO CTU
GET
c REF= k;
END_GET
END_PROPERTY
METHOD P : POINTER TO CTU
P := ADR(k);
P^.«RESET|R» := TRUE;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL g : CTU; END_VAR
FUNCTION GG : POINTER TO CTU
GG := ADR(g);
GG^.«RESET|R» := TRUE;
END_FUNCTION
PROGRAM Main
VAR c : CTU; p : POINTER TO CTU; f1 : F; i : I1; END_VAR
p := ADR(c); p[0].«RESET|R» := TRUE;
i := f1;
i.c.«RESET|R» := TRUE;
i.P()^.«RESET|R» := TRUE;
GG()^.«RESET|R» := TRUE;
END_PROGRAM`);
  });

  it("are the IEC ones on what a library's function and block return", () => {
    const lib = compileStlib(
      [
        {
          fileName: "lib.st",
          source: `FUNCTION GG : POINTER TO CTU
VAR_INPUT q : POINTER TO CTU; END_VAR
GG := q;
END_FUNCTION
FUNCTION_BLOCK Q
VAR k : CTU; END_VAR
METHOD P : POINTER TO CTU
P := ADR(k);
END_METHOD
END_FUNCTION_BLOCK`,
        },
      ],
      {
        name: "mylib",
        version: "1.0.0",
        namespace: "mylib",
        dependencies: libraries,
      },
    );
    expect(lib.errors).toEqual([]);
    const [twincat, iec] = spelled(`PROGRAM Main
VAR c : CTU; b : Q; END_VAR
GG(q := ADR(c))^.«RESET|R» := TRUE;
b.P()^.«RESET|R» := TRUE;
END_PROGRAM`).map((source) => {
      const result = compile(source, {
        ...options,
        libraries: [...libraries, lib.archive],
      });
      expect(result.errors).toEqual([]);
      return result.cppCode;
    });
    expect(twincat).toBe(iec);
  });

  it("are refused together with the IEC name, and on a block without them", () => {
    expect(
      messages(`PROGRAM Main
VAR c : CTU; i : CTU := (R := TRUE, RESET := TRUE); s : STRING; END_VAR
c(R := TRUE, RESET := TRUE);
c(RESET := TRUE, RESET := TRUE);
c(LOAD := TRUE);
c.LOAD := TRUE;
s := LEFT(IN := s, STR := s, SIZE := 1);
END_PROGRAM`),
    ).toEqual([
      "2:37 Parameter 'R' of 'CTU' is given more than once: 'R' and 'RESET' are the same parameter",
      "3:14 Parameter 'R' of 'CTU' is given more than once: 'R' and 'RESET' are the same parameter",
      "4:18 Parameter 'R' of 'CTU' is given more than once",
      "5:3 CTU has no input or output named LOAD",
      "6:1 Function block 'CTU' has no member 'LOAD'",
      "7:20 Parameter 'IN' of 'LEFT' is given more than once",
    ]);
  });

  it("are the IEC ones in a test file", () => {
    const source = build(`PROGRAM Main
VAR x : INT; END_VAR
x := x + 1;
END_PROGRAM`);
    const check = (test: string) => {
      const parsed = parseTestFile(test, "t.st");
      expect(parsed.errors).toEqual([]);
      return analyzeTestFile(
        parsed.testFile!,
        source.symbolTables!,
        source.ast,
      ).errors.map((e) => e.message);
    };
    const test = `SETUP
  VAR c : CTU; END_VAR
  c(RESET := FALSE);
END_SETUP
TEST 'a'
  VAR s : SR; END_VAR
  c(CU := TRUE, RESET := FALSE, PV := 1); c.RESET := TRUE; s(SET1 := TRUE);
  ASSERT_EQ(LEN(STR := 'abc'), 3);
END_TEST`;
    expect(check(test)).toEqual([]);
    expect(
      check(test.replace("s(SET1 := TRUE)", "s(SET1 := TRUE, S1 := TRUE)")),
    ).toEqual([
      "Parameter 'S1' of 'SR' is given more than once: 'SET1' and 'S1' are the same parameter",
    ]);
  });
});

describe.skipIf(!hasGpp)("TwinCAT's names of standard parameters (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-twincat-names-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("count, load, set and cut as TwinCAT documents", () => {
    const result = build(RUN);
    expect(result.errors).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s21_twincat_names",
        mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    for (int i = 0; i < 9; i++) std::cout << p.V[i].get() << " ";
    std::cout << std::endl;
    return 0;
}
`,
      }),
    ).toBe("1 0 7 5 0 1 0 34 1");
  });
});
