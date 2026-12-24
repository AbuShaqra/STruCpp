// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a value stored into a place C++ holds without its wrapper (an alias of
 * the sources or of a library, what a pointer reaches, a global) is converted
 * as one stored into a plain variable is; so are lists and defaults.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

type Options = NonNullable<Parameters<typeof compile>[1]>;

const library = (source: string): StlibArchive => {
  const built = compileStlib([{ source, fileName: "la.st" }], {
    name: "la",
    version: "1.0.0",
    namespace: "la",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
};

let tempDir = "";
let pchPath = "";
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-stores-"));
  pchPath = createPCH(tempDir);
}, 60_000);

afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The values `Main` leaves in `names` (`s:X` for a STRING), with `shared` in the sources or in a library. */
const run = (
  shared: string,
  source: string,
  names: readonly string[],
  where: "sources" | "library" = "sources",
  options: Options = {},
  instance = "static strucpp::Program_MAIN m;",
): string => {
  const inLibrary = where === "library";
  const result = compile(inLibrary ? source : `${shared}\n${source}`, {
    ...options,
    ...(inLibrary ? { libraries: [library(shared)] } : {}),
  });
  expect(result.errors).toEqual([]);
  const dir = path.join(tempDir, `t${count++}`);
  fs.mkdirSync(dir);
  const print = names
    .map((n) =>
      n.startsWith("s:")
        ? `std::cout << m.${n.slice(2)}.get().c_str() << " ";`
        : `std::cout << (long long)m.${n} << " ";`,
    )
    .join("\n");
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: "main",
    mainCode: `int main() { ${instance} m.run();\n${print}\n}`,
  });
};

const WHERE = ["sources", "library"] as const;

const ALIASES = `TYPE AI : INT; AW : WORD; AL : LTIME; ATO : LTOD; ALD : LDT; ADA : LDATE;
  ST : STRUCT a : AI; l : AL; END_STRUCT;
  AA : ARRAY[0..1] OF AI; AAL : ARRAY[0..1] OF AL;
END_TYPE
FUNCTION_BLOCK FB1
VAR_INPUT x : AI; a : ARRAY[0..1] OF AI; END_VAR
VAR z : AI; w : AL; END_VAR
PROPERTY PUBLIC P : AI GET P := z; END_GET SET z := P; END_SET END_PROPERTY
PROPERTY PUBLIC L : AL GET L := w; END_GET SET w := L; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION G : BOOL VAR_OUTPUT o : LREAL; q : TIME; END_VAR
o := 40000.5; q := T#5ms; G := TRUE; END_FUNCTION
FUNCTION_BLOCK GB VAR_OUTPUT o : LREAL; q : TIME; END_VAR
METHOD PUBLIC M : BOOL VAR_OUTPUT o : LREAL; END_VAR o := 40000.5; END_METHOD
o := 40000.5; q := T#5ms; END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("a REAL stored into an integer saturates", () => {
  it.each(WHERE)(
    "in a place of an alias of the %s",
    (where) => {
      expect(
        run(
          ALIASES,
          `PROGRAM Main
VAR l : LREAL := 40000.5; n : LREAL := 70000.0; a, b, c : AI; w : AW; m : ST;
  y : AA; g : ARRAY[0..1, 0..1] OF AI; e : ARRAY[0..1] OF AI; f : FB1;
  r1, r2, r3, r4, r5, r6, r7, r8 : INT; END_VAR
a := l; b := c := l; w := n; m.a := l; r1 := m.a; y[1] := l; r2 := y[1];
y := [l, l]; r3 := y[0]; g := [[1, l], [l, 2]]; r4 := g[1, 0]; e := [l]; r5 := e[0];
f.x := l; r6 := f.x; f.a[1] := l; r7 := f.a[1]; f.P := l; r8 := f.P;
END_PROGRAM`,
          "A B C W R1 R2 R3 R4 R5 R6 R7 R8".split(" "),
          where,
        ),
      ).toBe(
        "32767 32767 32767 65535 32767 32767 32767 32767 32767 32767 32767 32767",
      );
    },
    30_000,
  );

  it.each(WHERE)(
    "captured from an output into an alias of the %s",
    (where) => {
      expect(
        run(
          ALIASES,
          `PROGRAM Main
VAR a, b, c : AI; k, n : AL; y : AA; m : ST; f : GB; p : FB1; q : BOOL;
  r1, r2, r3, r4 : INT; t1, t2, t3, t4 : LINT; END_VAR
q := G(o => a, q => k); f(o => b, q => n); q := f.M(o => c);
f(o => y[1]); f(o => m.a); r1 := y[1]; r2 := m.a;
f(o => p.P, q => p.L); r3 := p.P; t1 := LTIME_TO_LINT(p.L);
p.P := 0; p.L := LT#0s; q := G(o => p.P, q => p.L); r4 := p.P; t2 := LTIME_TO_LINT(p.L);
t3 := LTIME_TO_LINT(k); t4 := LTIME_TO_LINT(n);
END_PROGRAM`,
          "A B C R1 R2 R3 R4 T1 T2 T3 T4".split(" "),
          where,
        ),
      ).toBe(
        "32767 32767 32767 32767 32767 32767 32767 5000000 5000000 5000000 5000000",
      );
    },
    30_000,
  );

  it("through a POINTER TO", () => {
    expect(
      run(
        ALIASES,
        `TYPE PI : POINTER TO INT; END_TYPE
FUNCTION_BLOCK HOLD VAR_INPUT p : POINTER TO INT; END_VAR VAR y : INT; END_VAR
METHOD PUBLIC AT0 : POINTER TO INT AT0 := ADR(y); END_METHOD
METHOD PUBLIC V : INT V := y; END_METHOD
METHOD PUBLIC S : BOOL VAR_INPUT l : LREAL; END_VAR THIS^.p^ := l; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR l : LREAL := 40000.5; big : LREAL := 1.0E10; neg : LREAL := -2.7;
  i, j, k, o, u, v, x : INT; d : DINT; us : USINT; w : WORD; a : AI; b : BOOL; t : INT;
  p : POINTER TO INT; pp : POINTER TO POINTER TO INT; pd : POINTER TO DINT; pus : POINTER TO USINT;
  pw : POINTER TO WORD; pa : POINTER TO AI; pt : PI; ar : ARRAY[0..1] OF POINTER TO INT; h : HOLD;
  f : GB; END_VAR
p := ADR(i); pp := ADR(p); pp^^ := l;
p := ADR(j); p^ := l; p := ADR(k); p^ := neg;
pd := ADR(d); pd^ := big; pus := ADR(us); pus^ := l; pw := ADR(w); pw^ := big;
pa := ADR(a); pa^ := l; pt := ADR(o); pt^ := l; ar[1] := ADR(u); ar[1]^ := l;
h.p := ADR(v); h.S(l); h.AT0()^ := l; t := h.V(); p := ADR(x); f(o => p^);
END_PROGRAM`,
        "I J K D US W A O U V T X".split(" "),
        "sources",
        { features: TWINCAT },
      ),
    ).toBe(
      "32767 32767 -2 2147483647 255 65535 32767 32767 32767 32767 32767 32767",
    );
  }, 30_000);

  it.each(WHERE)(
    "as the initial value of a global of an alias of the %s",
    (where) => {
      expect(
        run(
          ALIASES,
          `VAR_GLOBAL CONSTANT K : LREAL := 40000.5; ck : AI := K; END_VAR
VAR_GLOBAL v : LREAL := 40000.5; ga : AI := K; gb : AI := LREAL#1.0E10; gc : AI := v; gd : INT := K; END_VAR
PROGRAM Main VAR_EXTERNAL ca : AI; cb : AI; END_VAR
VAR r1, r2, r3, r4, r5, r6, r7 : INT; END_VAR
r1 := ck; r2 := ga; r3 := gb; r4 := gc; r5 := gd; r6 := ca; r7 := cb;
END_PROGRAM
CONFIGURATION C VAR_GLOBAL ca : AI := K; cb : AI := 1.0E10; END_VAR
RESOURCE R ON PLC TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH T : Main; END_RESOURCE
END_CONFIGURATION`,
          "R1 R2 R3 R4 R5 R6 R7".split(" "),
          where,
          {},
          "static strucpp::Configuration_C cfg; auto& m = cfg.P1;",
        ),
      ).toBe("32767 32767 32767 32767 32767 32767 32767");
    },
    30_000,
  );
});

describe.skipIf(!hasGpp)("the elements of a list are converted", () => {
  it.each(WHERE)(
    "into a result, and into an ARRAY of an alias of the %s",
    (where) => {
      expect(
        run(
          `${ALIASES}FUNCTION SUM : LTIME VAR_INPUT v : AAL; END_VAR SUM := v[0] + v[1]; END_FUNCTION
`,
          `FUNCTION F : AA VAR_INPUT l : LREAL; END_VAR F := [l]; END_FUNCTION
FUNCTION FT : AAL VAR_INPUT t : TIME; END_VAR FT := [T#5ms, t]; END_FUNCTION
FUNCTION_BLOCK B METHOD PUBLIC M : AA VAR_INPUT l : LREAL; END_VAR M := [1, l]; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR b : B; y : AA; k : AAL; n : ARRAY[0..1] OF AL; a : ARRAY[0..1] OF ATO; d : ARRAY[0..1] OF ALD;
  c : ARRAY[0..1] OF ADA; t : TIME := T#6ms;
  r1, r2 : INT; t1, t2, t3, t4, t5 : LINT; e1, e2, e3 : BOOL; END_VAR
y := F(40000.5); r1 := y[0]; y := b.M(40000.5); r2 := y[1];
k := FT(t); t1 := LTIME_TO_LINT(k[0]); t2 := LTIME_TO_LINT(k[1]);
n := [T#5ms, t]; t3 := LTIME_TO_LINT(n[0]); t4 := LTIME_TO_LINT(n[1]); t5 := LTIME_TO_LINT(SUM([t, T#5ms]));
a := [TOD#00:00:01]; d := [DT#1970-01-02-00:00:00]; c := [D#1970-01-02];
e1 := a[0] = LTOD#00:00:01; e2 := d[0] = LDT#1970-01-02-00:00:00; e3 := c[0] = LDATE#1970-01-02;
END_PROGRAM`,
          "R1 R2 T1 T2 T3 T4 T5 E1 E2 E3".split(" "),
          where,
        ),
      ).toBe("32767 32767 5000000 6000000 5000000 6000000 11000000 1 1 1");
    },
    30_000,
  );
});

describe.skipIf(!hasGpp)("the elements a list leaves out", () => {
  it.each(WHERE)(
    "take the constant their TYPE's default names, in a STRUCT of the %s",
    (where) => {
      expect(
        run(
          `VAR_GLOBAL CONSTANT K : INT := 6; KS : STRING := 'abc'; KT : TIME := T#5ms; KA : ARRAY[0..1] OF INT := [6, 8]; END_VAR
VAR_GLOBAL gv : INT := 9; END_VAR
TYPE D : INT := K; DX : INT := K + 1; DS : STRING := KS; DT1 : LTIME := KT; DA : INT := KA[1]; DV : INT := gv;
  I : STRUCT h : ARRAY[0..2] OF D; END_STRUCT;
  S : STRUCT h : ARRAY[0..2] OF D := [5]; x : ARRAY[0..2] OF DX := [5]; s : ARRAY[0..1] OF DS := ['x'];
    t : ARRAY[0..1] OF DT1 := [LT#1ms]; a : ARRAY[0..1] OF DA := [5]; v : ARRAY[0..1] OF DV := [5];
    m : ARRAY[0..1, 0..1] OF D := [[5]]; i : I := (h := [5]); K : INT := 3; END_STRUCT;
END_TYPE`,
          `PROGRAM Main
VAR s : S; r1, r2, r3, r4, r5, r6, r7, r8 : INT; t : LINT; c : STRING; END_VAR
r1 := s.h[0]; r2 := s.h[2]; r3 := s.x[2]; r4 := s.a[1]; r5 := s.v[1]; r6 := s.m[0, 1]; r7 := s.m[1, 0];
r8 := s.i.h[2]; t := LTIME_TO_LINT(s.t[1]); c := s.s[1];
END_PROGRAM`,
          "R1 R2 R3 R4 R5 R6 R7 R8 T s:C".split(" "),
          where,
        ),
      ).toBe("5 6 7 8 9 6 6 6 5000000 abc");
    },
    30_000,
  );

  it.each(WHERE)(
    "take what a FUNCTION of the %s gives",
    (where) => {
      expect(
        run(
          `FUNCTION G : INT G := 7; END_FUNCTION
TYPE D : INT := G(); A : ARRAY[0..1] OF D := [5]; S : STRUCT g : ARRAY[0..1] OF D; END_STRUCT; END_TYPE
FUNCTION H : INT VAR_INPUT v : ARRAY[0..1] OF D; END_VAR H := v[1]; END_FUNCTION`,
          `VAR_GLOBAL v : ARRAY[0..1] OF D := [5]; w : S := (g := [3]); END_VAR
VAR_GLOBAL CONSTANT c : ARRAY[0..1] OF D := [5]; END_VAR
PROGRAM Main
VAR p : ARRAY[0..1] OF D := [5]; q : S := (g := [3]); a : A; r1, r2, r3, r4, r5, r6, r7 : INT; END_VAR
r1 := v[1]; r2 := w.g[1]; r3 := c[1]; r4 := p[1]; r5 := q.g[1]; r6 := a[1]; r7 := H([5]);
END_PROGRAM`,
          "R1 R2 R3 R4 R5 R6 R7".split(" "),
          where,
        ),
      ).toBe("7 7 7 7 7 7 7");
    },
    30_000,
  );
});
