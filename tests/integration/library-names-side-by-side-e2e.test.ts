// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a library's declaration reached beside another one of its name.
 * INTERFACEs and globals that two libraries, or a library and the sources,
 * declare; a member named like a renamed declaration; a bundled block beside a
 * user library's; a library compiled with a non-first library's declaration;
 * and TwinCAT's name of a standard block's input beside an enumeration's value.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  compileStlib,
  loadStlibArchive,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs");
const ON = ["+library_namespaces"];

const buildLibrary = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
  features: string[] = ON,
) =>
  compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name,
    dependencies: [...dependencies, ...BUNDLED],
    features,
  });

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
  features: string[] = ON,
): StlibArchive => {
  const r = buildLibrary(name, source, dependencies, features);
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
};

const build = (
  source: string,
  libraries: StlibArchive[],
  bundledFirst = false,
  features: string[] = ON,
) =>
  compile(source, {
    features,
    libraries: bundledFirst
      ? [...BUNDLED, ...libraries]
      : [...libraries, ...BUNDLED],
  });

const errorsOf = (source: string, libraries: StlibArchive[]): string[] =>
  build(source, libraries).errors.map((e) => e.message);

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-side-by-side-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (hasGpp) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The INT outputs `o1` .. `on` of PROGRAM Main after one cycle. */
const run = (
  source: string,
  libraries: StlibArchive[],
  outputs: number,
  bundledFirst = false,
  features: string[] = ON,
): string => {
  const r = build(source, libraries, bundledFirst, features);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  const values = Array.from(
    { length: outputs },
    (_, i) => `(long long)p.O${i + 1}`,
  ).join(' << " " << ');
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `beside_${++count}`,
    mainCode: `#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << ${values} << std::endl;
    return 0;
}
`,
  });
};

const interfaces = (k: number, method: string): string => `INTERFACE IB
METHOD Bm : INT END_METHOD
END_INTERFACE
INTERFACE IX EXTENDS IB
METHOD ${method} : INT VAR_INPUT i : IX; END_VAR END_METHOD
END_INTERFACE
TYPE SI : STRUCT i : IX; END_STRUCT; END_TYPE
FUNCTION_BLOCK F${k} IMPLEMENTS IX
METHOD Bm : INT Bm := ${k}; END_METHOD
METHOD ${method} : INT VAR_INPUT i : IX; END_VAR ${method} := ${k * 2} + i.Bm(); END_METHOD
END_FUNCTION_BLOCK
FUNCTION Use${k} : INT VAR_INPUT i : IX; END_VAR Use${k} := i.${method}(i); END_FUNCTION
`;

const globals = (
  k: number,
  n: string,
): string => `TYPE X : STRUCT q : INT := ${k}; END_STRUCT; END_TYPE
VAR_GLOBAL
  Sqrt : INT := ${k}; X : INT := ${k * 2}; arr : ARRAY[0..2] OF INT := [${k}, 2, 3];
  s : X; fb : FBG; str : STRING(N) := 'a${k}';
END_VAR
VAR_GLOBAL CONSTANT N : INT := ${k + 3}; END_VAR
FUNCTION_BLOCK FBG
VAR_INPUT X : INT; arr : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD Sqrt : INT Sqrt := ${k}; END_METHOD
o := X + arr;
END_FUNCTION_BLOCK
FUNCTION Rd${n} : INT Rd${n} := Sqrt * 100 + arr[0] * 10 + s.q; END_FUNCTION
FUNCTION_BLOCK Up${n}
VAR_INPUT i : INT := N; END_VAR
VAR_OUTPUT o : INT; END_VAR
Sqrt := Sqrt + 1; o := i;
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("an INTERFACE declared twice", () => {
  const PROGRAM = `INTERFACE IC EXTENDS LIB.IX METHOD Mc : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FC IMPLEMENTS IC
METHOD Bm : INT Bm := 7; END_METHOD
METHOD Mb : INT VAR_INPUT i : LIB.IX; END_VAR Mb := 8 + i.Bm(); END_METHOD
METHOD Mc : INT Mc := 10; END_METHOD
END_FUNCTION_BLOCK
FUNCTION Loc : INT VAR_INPUT i : LIA.IX; END_VAR Loc := i.Bm(); END_FUNCTION
PROGRAM Main
VAR c : FC; f1 : F1; f2 : F2; ix : LIB.IX; ax : ARRAY[0..1] OF LIB.IX;
  sa : LIA.SI; sb : LIB.SI; b : LIB.IB; o1, o2, o3, o4, o5 : INT; END_VAR
ix := c; o1 := Use2(ix);
ax[1] := f2; o2 := Use2(ax[1]);
sa.i := f1; sb.i := c; o3 := sa.i.Bm() * 10 + sb.i.Bm();
o4 := Use1(f1) * 10 + Loc(f1);
b := ix; o5 := b.Bm();
END_PROGRAM
`;

  it("by two libraries is reached through each namespace, in either load order", () => {
    const a = library("LIA", interfaces(1, "Ma"));
    const b = library("LIB", interfaces(2, "Mb"));
    const expected = "15 6 17 31 7";
    expect(run(PROGRAM, [a, b], 5)).toBe(expected);
    expect(run(PROGRAM, [b, a], 5)).toBe(expected);
  });

  it("by the sources too: IMPLEMENTS LK.IX is the library's", () => {
    const out = run(
      `INTERFACE IX METHOD Z : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS LK.IX
METHOD Bm : INT Bm := 7; END_METHOD
METHOD Ma : INT VAR_INPUT i : LK.IX; END_VAR Ma := 8; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FZ IMPLEMENTS IX METHOD Z : INT Z := 9; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FA; z : FZ; i : LK.IX; j : IX; o1, o2, o3 : INT; END_VAR
i := a; o1 := i.Bm(); o2 := Use1(a); j := z; o3 := j.Z();
END_PROGRAM
`,
      [library("LK", interfaces(1, "Ma"))],
      3,
    );
    expect(out).toBe("7 8 9");
  });
});

describe("an INTERFACE declared twice, wrong uses", () => {
  it("keeps the two apart", () => {
    const a = library("LIA", interfaces(1, "Ma"));
    const b = library("LIB", interfaces(2, "Mb"));
    expect(
      errorsOf(
        `FUNCTION_BLOCK FC IMPLEMENTS LIB.IX METHOD Bm : INT END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR f1 : F1; ix : LIB.IX; no : LIB.NOPE; END_VAR
ix := f1;
END_PROGRAM
`,
        [a, b],
      ),
    ).toEqual([
      "Library LIB (namespace 'LIB') declares no 'NOPE'",
      "Cannot assign F1 to LIB.IX: F1 does not implement LIB.IX",
      "FUNCTION_BLOCK 'FC' implements 'LIB.IX' but does not provide method 'Mb'.",
    ]);
  });
});

describe.skipIf(!hasGpp)("a global two libraries declare", () => {
  it("is reached through each namespace beside a TYPE, a member and a runtime function of its name", () => {
    const a = library("LA", globals(3, "A"));
    const b = library("LB", globals(5, "B"));
    const source = `PROGRAM Main
VAR t : LB.X; ta : LA.X; f : LB.FBG; ub : UpB; a2 : ARRAY[0..LB.N] OF INT;
  o1, o2, o3, o4, o5, o6, o7, o8, o9 : INT; END_VAR
o1 := LB.Sqrt * 10 + LA.Sqrt; o2 := RdB(); o3 := RdA();
ub(); o4 := LB.Sqrt * 10 + ub.o;
f(X := 1, arr := 2); o5 := f.o + f.Sqrt() * 10;
LB.arr[1] := 7; LB.s.q := 9; o6 := RdB();
LB.fb(X := 5, arr := LB.arr[1]); o7 := LB.fb.o + t.q * 100 + ta.q * 1000;
o8 := LEN(LB.str) + UPPER_BOUND(a2, 1) * 10 + LB.X * 100;
CASE o1 - 45 OF LA.N: o9 := 1; LB.N: o9 := 2; END_CASE;
END_PROGRAM
`;
    // LA's values are built from 3, LB's from 5
    const expected = "53 555 333 68 53 659 3512 1082 2";
    expect(run(source, [a, b], 9)).toBe(expected);
    expect(run(source, [b, a], 9)).toBe(expected);
  });

  it("is the library's own beside a global of the sources", () => {
    expect(
      run(
        `VAR_GLOBAL N : INT := 77; arr : INT := 1; END_VAR
PROGRAM Main VAR o1, o2, o3, o4 : INT; END_VAR
o1 := LA.N; o2 := N; o3 := LA.arr[0] + arr; o4 := RdA();
END_PROGRAM
`,
        [library("LA", globals(3, "A"))],
        4,
      ),
    ).toBe("6 77 4 333");
  });
});

describe.skipIf(!hasGpp)("global instances two libraries declare", () => {
  const FB_INIT = [...ON, "+fb_init"];
  const source = (k: number): string => `FUNCTION_BLOCK FI
VAR v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; a : INT; END_VAR
v := a * ${k};
END_METHOD
METHOD Get : INT Get := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FJ
VAR w : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
w := gi.Get() + g;
END_METHOD
METHOD Get : INT Get := w; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL g : INT := ${k}; gi : FI(a := 10); gj : FJ; END_VAR
`;

  it("run their own library's FB_init, also under a library built on the second", () => {
    const a = library("GIA", source(1), [], FB_INIT);
    const b = library("GIB", source(2), [], FB_INIT);
    const user = library(
      "GIU",
      `FUNCTION_BLOCK LX
VAR i : GIB.FJ; END_VAR
METHOD Q : INT
GIB.g := GIB.g + 1; Q := i.Get() * 10 + GIB.g + GIB.gi.Get() * 1000;
END_METHOD
END_FUNCTION_BLOCK
`,
      [a, b],
      FB_INIT,
    );
    const program = `PROGRAM Main
VAR l : GIB.FI(a := 7); q : LX; o1, o2, o3, o4, o5, o6 : INT; END_VAR
o1 := GIA.gi.Get(); o2 := GIB.gi.Get(); o3 := GIA.gj.Get(); o4 := GIB.gj.Get();
o5 := l.Get(); o6 := q.Q();
END_PROGRAM
`;
    const expected = "10 20 11 22 14 20223";
    expect(run(program, [a, b, user], 6, false, FB_INIT)).toBe(expected);
    expect(run(program, [user, b, a], 6, false, FB_INIT)).toBe(expected);
  });
});

describe("a global two libraries declare, wrong uses", () => {
  it("is still a CONSTANT", () => {
    expect(
      errorsOf("PROGRAM Main VAR x : INT; END_VAR LB.N := 1; END_PROGRAM", [
        library("LA", globals(3, "A")),
        library("LB", globals(5, "B")),
      ]),
    ).toEqual(["Cannot assign to CONSTANT variable 'LB.N'"]);
  });
});

describe.skipIf(!hasGpp)("a member named like a renamed declaration", () => {
  const first = `FUNCTION G_S : INT VAR_INPUT x : INT; END_VAR G_S := x + 1; END_FUNCTION
VAR_GLOBAL K : INT := 11; END_VAR
`;
  const second = `FUNCTION G_S : INT VAR_INPUT x : INT; END_VAR G_S := x + 2; END_FUNCTION
VAR_GLOBAL K : INT := 22; END_VAR
TYPE SG : STRUCT G_S : INT := 4; K : INT := 5; END_STRUCT; END_TYPE
FUNCTION_BLOCK FQ
VAR_INPUT G_S : INT; K : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
o := G_S * 10 + K;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC
VAR_INPUT G_S : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
o := G_S(G_S);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FM
VAR_OUTPUT o : INT; END_VAR
METHOD K : INT K := 3; END_METHOD
o := K * 100 + THIS.K();
END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS FQ
VAR_OUTPUT p : INT; END_VAR
SUPER^(); p := o + G_S + G_S(1);
END_FUNCTION_BLOCK
FUNCTION H : INT
VAR s : SG; f : FQ; END_VAR
f(G_S := 1, K := 2); H := G_S(100) + s.G_S + s.K * 10 + f.o * 1000;
END_FUNCTION
`;

  it("stays a member while the declaration of its library is reached", () => {
    expect(
      run(
        `PROGRAM Main
VAR q : LQD.FQ; c : FC; m : FM; d : FD; s : SG; o1, o2, o3, o4, o5, o6, o7 : INT; END_VAR
o1 := LQC.G_S(0) * 10 + LQD.G_S(0) + LQC.K * 100 + LQD.K * 1000;
q(G_S := 5, K := 1); o2 := q.o;
c(G_S := 5); o3 := c.o;
m(); o4 := m.o;
d(G_S := 5); o5 := d.p;
o6 := H(); o7 := s.G_S * 10 + s.K;
END_PROGRAM
`,
        [library("LQC", first), library("LQD", second)],
        7,
      ),
    ).toBe("23112 51 7 2203 58 12156 45");
  });
});

describe.skipIf(!hasGpp)("a bundled block a user library replaces", () => {
  const ctl = (): StlibArchive =>
    library(
      "CTL",
      `FUNCTION_BLOCK CTU VAR_INPUT X : INT; END_VAR VAR_OUTPUT Y : INT; END_VAR Y := X + 1; END_FUNCTION_BLOCK
FUNCTION UseIt : INT VAR c : CTU; END_VAR c(X := 4); UseIt := c.Y; END_FUNCTION
`,
    );
  const SOURCE = `FUNCTION_BLOCK D EXTENDS iec_standard_fb.CTU
VAR_OUTPUT z : INT; END_VAR
RESET := FALSE; PV := 1; CU := TRUE; SUPER^(); z := CV + 40;
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : iec_standard_fb.CTU; e : CTL.CTU; b : CTU; d : D; o1, o2, o3, o4, o5 : INT; END_VAR
c(CU := TRUE, RESET := FALSE, PV := 3); o1 := c.CV;
e(X := 1); o2 := e.Y; b(X := 2); o3 := b.Y; o4 := UseIt(); d(); o5 := d.z;
END_PROGRAM
`;

  it("is reached through iec_standard_fb, in either load order", () => {
    expect(run(SOURCE, [ctl()], 5)).toBe("1 2 3 5 41");
    expect(run(SOURCE, [ctl()], 5, true)).toBe("1 2 3 5 41");
  });
});

describe.skipIf(!hasGpp)("a library built on a non-first library", () => {
  const base = (
    k: number,
  ): string => `TYPE T : STRUCT a : INT := ${k}; END_STRUCT;
  EN : (E1 := ${k}, E2); END_TYPE
INTERFACE IX METHOD M : INT END_METHOD END_INTERFACE
VAR_GLOBAL g : INT := ${k * 10}; END_VAR
VAR_GLOBAL CONSTANT N : INT := ${k}; END_VAR
FUNCTION F : INT VAR_INPUT x : INT := ${k}; END_VAR F := x * ${k}; END_FUNCTION
FUNCTION_BLOCK FQ IMPLEMENTS IX
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT M := ${k * 7}; END_METHOD
o := ${k} + g;
END_FUNCTION_BLOCK
FUNCTION Tr${k} : INT VAR q : FQ; END_VAR q(); Tr${k} := q.o + F(); END_FUNCTION
`;
  const using = `FUNCTION U3 : INT
VAR f : C2.FQ; q : C1.FQ; t : C2.T; a : ARRAY[0..C2.N] OF INT; e : C2.EN := C2.EN#E1; i : C2.IX; END_VAR
f(); q(); i := f;
U3 := f.o * 10 + q.o + C2.F() * 1000 + t.a + UPPER_BOUND(a, 1) + i.M() + C1.F(3);
IF e = C2.EN#E1 THEN U3 := U3 + 1; END_IF;
END_FUNCTION
FUNCTION_BLOCK B3 EXTENDS C2.FQ
VAR_INPUT u : C2.T; END_VAR VAR_OUTPUT z : INT; END_VAR
SUPER^(); C2.g := C2.g + 1; z := o + u.a * 100 + C1.g;
END_FUNCTION_BLOCK
FUNCTION_BLOCK I3 IMPLEMENTS C2.IX METHOD M : INT M := 5; END_METHOD END_FUNCTION_BLOCK
FUNCTION Tk : INT
VAR_INPUT i : C2.IX; t : C2.T; n : INT := C2.N; END_VAR
Tk := i.M() + t.a * 10 + n * 100;
END_FUNCTION
TYPE S3 : STRUCT m : C2.T; n : C1.T; END_STRUCT; END_TYPE
`;
  const c1 = library("C1", base(1));
  const c2 = library("C2", base(2));

  it("uses its FUNCTION, block, TYPE, INTERFACE and global, whatever the program's load order", () => {
    const l3 = library("L3", using, [c1, c2]);
    // An older compiler refuses it: C2's archive emits FQ, not FQ__C2
    expect(l3.formatVersion).toBe(5);
    expect(l3.chunks.find((c) => c.name === "B3")!.deps).toContainEqual({
      library: "C2",
      name: "FQ__C2",
    });
    const source = `PROGRAM Main
VAR b : B3; i3 : I3; t : C2.T; s : S3; o1, o2, o3, o4, o5 : INT; END_VAR
o1 := U3(); b(); o2 := b.z; o3 := Tk(i3, t);
o4 := s.m.a * 10 + s.n.a; o5 := C2.g * 100 + C1.g; s.m := t;
END_PROGRAM
`;
    const expected = "4253 232 225 21 2110";
    for (const libs of [
      [c1, c2, l3],
      [c2, c1, l3],
      [l3, c2, c1],
    ]) {
      expect(run(source, libs, 5)).toBe(expected);
    }
    const l4 = library(
      "L4",
      "FUNCTION U4 : INT VAR b : B3; END_VAR b(); U4 := b.z + U3(); END_FUNCTION",
      [c1, c2, l3],
    );
    expect(
      run(
        "PROGRAM Main VAR o1 : INT; END_VAR o1 := U4(); END_PROGRAM",
        [c1, c2, l3, l4],
        1,
      ),
    ).toBe("4495");
  });

  it("may need both only through what it calls", () => {
    const l5 = library(
      "L5",
      "FUNCTION U5 : INT VAR q : FQ; END_VAR q(); U5 := q.o + Tr2(); END_FUNCTION",
      [c1, c2],
    );
    expect(
      run(
        "PROGRAM Main VAR o1 : INT; END_VAR o1 := U5(); END_PROGRAM",
        [c1, c2, l5],
        1,
      ),
    ).toBe("37");
  });

  it("may be a member of a library group", () => {
    const group = compileLibraries(
      {
        libraries: [
          { name: "GA", stNamespace: "GA", files: ["a.st"] },
          { name: "GB", stNamespace: "GB", files: ["b.st"] },
        ],
      },
      [
        {
          library: "GA",
          fileName: "a.st",
          source:
            "FUNCTION Ga : INT VAR f : C2.FQ; END_VAR f(); Ga := f.o + C1.F(3); END_FUNCTION",
        },
        {
          library: "GB",
          fileName: "b.st",
          source:
            "FUNCTION Gb : INT VAR f : C2.FQ; q : C1.FQ; END_VAR f(); q(); Gb := f.o * 100 + q.o + Ga(); END_FUNCTION",
        },
      ],
      { features: ON, dependencies: [c1, c2, ...BUNDLED] },
    );
    expect(group.errors).toEqual([]);
    expect(
      run(
        "PROGRAM Main VAR o1 : INT; END_VAR o1 := Gb(); END_PROGRAM",
        [c1, c2, ...group.archives],
        1,
      ),
    ).toBe("2236");
  });

  it("refuses a name the library lacks, and names a library not loaded", () => {
    expect(
      buildLibrary("BAD", "FUNCTION Z : INT Z := C2.NOPE(); END_FUNCTION", [
        c1,
        c2,
      ]).errors.map((e) => e.message),
    ).toEqual(["Library C2 (namespace 'C2') declares no 'NOPE'"]);
    expect(
      errorsOf("PROGRAM Main VAR x : INT; END_VAR x := U3(); END_PROGRAM", [
        c1,
        library("L3", using, [c1, c2]),
      ]),
    ).toEqual([
      expect.stringMatching(
        /^Library 'L3', which this program uses, needs '(?!\w+__C2)\w+' of library 'C2', which is not loaded: load 'C2' too$/,
      ),
    ]);
  });
});

describe("TwinCAT's name of a counter's input beside an enumeration's value", () => {
  const ENUM = "TYPE M : (RESET, RUN); END_TYPE\n";
  const block = (vars: string, body: string, methods = ""): string =>
    `${ENUM}FUNCTION Fb : INT
VAR_INPUT x : BOOL; y : M; END_VAR
Fb := SEL(x, 0, 1) + SEL(y = RUN, 0, 10);
END_FUNCTION
FUNCTION_BLOCK D EXTENDS CTU
VAR_OUTPUT o : INT; END_VAR VAR ${vars} END_VAR
${methods}
${body}
END_FUNCTION_BLOCK
PROGRAM Main VAR d1 : D; o1, o2 : INT; END_VAR
d1(CU := TRUE, PV := 5); o1 := d1.CV; o2 := d1.o;
END_PROGRAM
`;

  it.skipIf(!hasGpp)(
    "is the input where it is stored to or a BOOL is needed",
    () => {
      expect(
        run(
          block("", "RESET := TRUE; SUPER^(); IF RESET THEN o := 5; END_IF;"),
          [],
          2,
        ),
      ).toBe("0 5");
      expect(
        run(
          block(
            "b : BOOL; p : POINTER TO BOOL; c : CTU;",
            `S(); b := RESET OR b; p := ADR(RESET); o := SEL(b AND p^, 0, 1);
o := o + SEL(RESET = TRUE, 0, 10) + SEL(Mb(), 100, 0) + Fb(RESET, RESET) * 1000;
c(CU := TRUE, RESET := RESET, PV := 1); o := o + c.CV * 10000;`,
            `METHOD S RESET := TRUE; END_METHOD
METHOD Mb : BOOL Mb := NOT RESET; END_METHOD`,
          ),
          [],
          2,
        ),
      ).toBe("0 1111");
    },
  );

  it.skipIf(!hasGpp)("stays the value where one can stand", () => {
    expect(
      run(
        block(
          "mm : M := RUN;",
          `mm := RESET; IF mm = RESET THEN o := 1; END_IF;
CASE mm OF RESET: o := o + 10; RUN: o := 0; END_CASE;`,
        ),
        [],
        2,
      ),
    ).toBe("0 11");
  });

  it("is refused as a target outside such a block", () => {
    expect(
      errorsOf(
        `${ENUM}PROGRAM Main VAR x : INT; END_VAR RESET := TRUE; END_PROGRAM\n`,
        [],
      ),
    ).toContain("'RESET' is an enumeration value and cannot be assigned");
  });
});
