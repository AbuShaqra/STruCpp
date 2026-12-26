// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy
/**
 * E2E for what a call binds: calls through CONSTANT instances, the arguments
 * of VAR_IN_OUT and VAR_OUTPUT parameters, and when they are evaluated.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

interface Options {
  /** Source of a library `l` the program uses. */
  lib?: string;
  /** Compile with the TwinCAT feature set. */
  twincat?: true;
  dialect?: string;
}

const SETS: readonly [string, Options][] = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", { twincat: true }],
];

function build(source: string, options: Options = {}) {
  const common = {
    ...(options.twincat === true ? { features: TWINCAT } : {}),
    ...(options.dialect !== undefined ? { dialect: options.dialect } : {}),
  };
  const libraries = [];
  if (options.lib !== undefined) {
    const lib = compileStlib([{ source: options.lib, fileName: "l.st" }], {
      name: "l",
      version: "1.0.0",
      namespace: "l",
      ...common,
    });
    expect(lib.errors).toEqual([]);
    libraries.push(loadStlibArchive(JSON.parse(JSON.stringify(lib.archive))));
  }
  return compile(source, {
    ...common,
    headerFileName: "generated.hpp",
    libraries,
  });
}

/** Each error as `line: message`. */
const errorsOf = (source: string, options: Options = {}): string[] =>
  build(source, options).errors.map((e) => `${e.line}: ${e.message}`);

describe("CONSTANT instances", () => {
  const BLOCKS = `FUNCTION_BLOCK K
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK K2
VAR_IN_OUT bio : K; END_VAR
END_FUNCTION_BLOCK
TYPE BOX : STRUCT f : K2; END_STRUCT END_TYPE
`;
  const refused =
    "'bio' is a VAR_IN_OUT of FUNCTION_BLOCK 'K2'; from outside it is bound in the call, not accessed through the instance";

  it.each(SETS)("refuses a call through an in-out member in %s", (_, set) => {
    for (const constant of ["CONSTANT", ""]) {
      expect(
        errorsOf(
          `${BLOCKS}PROGRAM Main
VAR ${constant} kb : K2; ka : ARRAY[0..1] OF K2; ks : BOX; END_VAR
kb.bio();
ka[1].bio();
ks.f.bio();
END_PROGRAM`,
          set,
        ),
      ).toEqual([`10: ${refused}`, `11: ${refused}`, `12: ${refused}`]);
    }
  });

  it("refuses it on a library block and a global", () => {
    expect(
      errorsOf(
        `VAR_GLOBAL CONSTANT gk : K2; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT gk : K2; END_VAR
VAR n : K2; END_VAR
gk.bio();
n.bio();
END_PROGRAM`,
        { lib: BLOCKS },
      ),
    ).toEqual([`5: ${refused}`, `6: ${refused}`]);
  });

  it("keeps the call of an in-out member inside its own block", () => {
    expect(
      errorsOf(`${BLOCKS}FUNCTION_BLOCK D EXTENDS K2
VAR_IN_OUT o : D; END_VAR
bio();
o.bio();
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : D; b : D; k : K; END_VAR
END_PROGRAM`),
    ).toEqual([]);
  });

  it.each(SETS)("refuses the call of a CONSTANT program in %s", (_, set) => {
    const message = (name: string): string =>
      `Cannot call the CONSTANT program instance '${name}': a call changes its inputs, outputs and state`;
    expect(
      errorsOf(
        `PROGRAM Q
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT b : INT; END_VAR
b := a;
END_PROGRAM
TYPE AQ : Q; END_TYPE
PROGRAM Main
VAR CONSTANT kq : AQ; ka : ARRAY[0..1] OF Q; END_VAR
VAR n : Q; r : INT; END_VAR
kq(a := 1);
ka[1](a := 1);
n(a := 4);
r := kq.b;
END_PROGRAM`,
        set,
      ),
    ).toEqual([`10: ${message("kq")}`, `11: ${message("ka[..]")}`]);
  });
});

describe("the type of a VAR_IN_OUT's argument", () => {
  const TYPES = `TYPE
  S : STRUCT a : DINT; END_STRUCT
  E : (EA, EB);
  PI : POINTER TO INT;
  AR : ARRAY[0..1] OF INT;
END_TYPE
INTERFACE ITF
END_INTERFACE
FUNCTION_BLOCK B1
VAR q : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK B2 EXTENDS B1
VAR q2 : INT; END_VAR
END_FUNCTION_BLOCK
`;
  const callees = (type: string): string => `FUNCTION Fn : INT
VAR_IN_OUT p : ${type}; END_VAR
Fn := 5;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_IN_OUT p : ${type}; END_VAR
METHOD M : INT
VAR_IN_OUT p : ${type}; END_VAR
M := 5;
END_METHOD
;
END_FUNCTION_BLOCK
`;
  const main = (type: string): string => `PROGRAM Main
VAR x : ${type}; r : INT; f : FB; END_VAR
r := Fn(p := x);
f(p := x);
r := f.M(p := x);
END_PROGRAM
`;

  /** The distinct messages of the three calls, in this source and in a library. */
  const messages = (param: string, arg: string, set: Options = {}) => {
    const calls = (source: string, options: Options) => {
      const found = build(source, options).errors;
      return {
        count: found.length,
        // The TwinCAT set gives a plain STRING its length
        texts: new Set(
          found.map((e) => e.message.replaceAll("STRING(80)", "STRING")),
        ),
      };
    };
    const own = calls(TYPES + callees(param) + main(arg), set);
    const library = calls(main(arg), { ...set, lib: TYPES + callees(param) });
    expect([own.count, library.count]).toEqual([3, 3]);
    return [...new Set([...own.texts, ...library.texts])];
  };

  it.each([
    ["INT", "STRING"],
    ["STRING", "INT"],
    ["STRING", "WSTRING"],
    ["E", "STRING"],
    ["REAL", "E"],
    ["INT", "S"],
    ["S", "INT"],
    ["INT", "B1"],
    ["INT", "AR"],
    ["TIME", "DINT"],
    ["DINT", "TIME"],
    ["DT", "DATE"],
    ["INT", "REF_TO INT"],
    ["B2", "B1"],
    ["POINTER TO POINTER TO INT", "REF_TO REF_TO INT"],
    ["POINTER TO ARRAY[0..1] OF INT", "POINTER TO INT"],
  ])("refuses an in-out %s given a %s", (param, arg) => {
    for (const set of [{}, { twincat: true }] as const) {
      expect(messages(param, arg, set)).toEqual([
        `VAR_IN_OUT 'p' of type ${param} cannot be bound to a variable of type ${arg}`,
      ]);
    }
  });

  it.each([
    ["S", "POINTER TO DINT", "a POINTER TO DINT"],
    ["E", "POINTER TO INT", "a POINTER TO INT"],
    ["BYTE", "POINTER TO S", "a POINTER TO S"],
    ["AR", "POINTER TO INT", "a POINTER TO INT"],
    ["S", "S", "of type S"],
    ["S", "DINT", "of type DINT"],
  ])("refuses an in-out POINTER TO %s given a %s", (target, arg, what) => {
    expect(messages(`POINTER TO ${target}`, arg)).toEqual([
      `VAR_IN_OUT 'p' of type POINTER TO ${target} cannot be bound to 'x', ${what}: pass a POINTER TO ${target} variable, set with ADR(...)`,
    ]);
  });

  it("refuses an interface in-out given a block without the interface", () => {
    expect(messages("ITF", "B1")).toEqual([
      "Cannot assign B1 to ITF: B1 does not implement ITF",
      // The library's FUNCTION
      "Argument 'p' of 'Fn' expects ITF, got B1: B1 does not implement ITF",
    ]);
  });
});

describe.skipIf(!hasGpp)("what a call binds, run", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-call-bindings-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Compile, run Main once and return its DINT array `o` of `size` values. */
  const run = (source: string, size: number, options: Options = {}): string => {
    const r = build(source, options);
    expect(r.errors).toEqual([]);
    const inConfiguration = /^CONFIGURATION /m.test(source);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `bindings_${count++}`,
      mainCode: `#include <iostream>
int main() {
    ${inConfiguration ? "static strucpp::Configuration_C c; auto& m = c.P1;" : "static strucpp::Program_MAIN m;"}
    m.run();
    for (int i = 0; i < ${size}; ++i) std::cout << (i ? " " : "") << m.O.at(i).get();
    return 0;
}
`,
    }).trim();
  };

  const COUNT = `FUNCTION Cnt : INT
VAR_IN_OUT c : DINT; END_VAR
VAR_INPUT w : INT; END_VAR
c := c * 10 + w; Cnt := 1;
END_FUNCTION
`;

  it("leaves an in-out's path alone with EN FALSE", () => {
    const block = (kind: string, name: string, type: string): string =>
      `${kind} ${name}
VAR_INPUT i : INT; END_VAR
VAR_IN_OUT io : ${type}; END_VAR
VAR_OUTPUT r : INT; END_VAR
r := r + 1;
END_${kind}
`;
    const lib = block("FUNCTION_BLOCK", "LFB", "INT");
    const source = `${COUNT}${block("FUNCTION_BLOCK", "FB", "INT")}${block("FUNCTION_BLOCK", "FBR", "REAL")}${block("FUNCTION_BLOCK", "FBV", "ARRAY[*] OF INT")}${block("PROGRAM", "PQ", "INT")}TYPE SH : STRUCT f : FB; END_STRUCT END_TYPE
PROGRAM Main
VAR
  f : FB; af : ARRAY[0..1] OF FB; h : SH; fr : FBR; fv : FBV; pq1 : PQ; l : LFB;
  b : ARRAY[0..2] OF INT; aa : ARRAY[0..1] OF ARRAY[0..1] OF INT;
  p : POINTER TO INT; ref : REFERENCE TO INT;
  c : DINT; o : ARRAY[0..4] OF DINT;
END_VAR
f(EN := FALSE, i := 7, io := b[Cnt(c, 1)]);
af[1](EN := FALSE, io := b[Cnt(c, 2)]);
h.f(EN := FALSE, io := b[Cnt(c, 3)]);
fr(EN := FALSE, io := b[Cnt(c, 4)]);
fv(EN := FALSE, io := aa[Cnt(c, 5)]);
pq1(EN := FALSE, io := b[Cnt(c, 6)]);
l(EN := FALSE, io := b[Cnt(c, 7)]);
f(EN := p <> 0, io := p^);
f(EN := __ISVALIDREF(ref), io := ref);
o[0] := c;
o[1] := f.i;
f(EN := TRUE, io := b[Cnt(c, 1)]);
af[1](EN := TRUE, io := b[Cnt(c, 2)]);
h.f(EN := TRUE, io := b[Cnt(c, 3)]);
fr(EN := TRUE, io := b[Cnt(c, 4)]);
fv(EN := TRUE, io := aa[Cnt(c, 5)]);
pq1(EN := TRUE, io := b[Cnt(c, 6)]);
l(EN := TRUE, io := b[Cnt(c, 7)]);
o[2] := c;
o[3] := f.r + af[1].r + h.f.r + fr.r + fv.r + pq1.r + l.r;
END_PROGRAM`;
    for (const set of [{}, { twincat: true }] as const) {
      expect(run(source, 4, { lib, ...set })).toBe("0 7 1234567 7");
    }
  });

  /** A Main and a second program in tasks of their own, sharing the globals. */
  const shared = (globals: string, declarations: string, body: string) =>
    `CONFIGURATION C
VAR_GLOBAL ${globals} END_VAR
RESOURCE R1 ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
TASK T2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM P1 WITH T1 : Main;
PROGRAM P2 WITH T2 : Other;
END_RESOURCE
END_CONFIGURATION
PROGRAM Other
VAR_EXTERNAL ${globals} END_VAR
END_PROGRAM
PROGRAM Main
VAR_EXTERNAL ${globals} END_VAR
VAR ${declarations} o : ARRAY[0..19] OF DINT; END_VAR
${body}
END_PROGRAM
`;
  const SET = `FUNCTION NAME : INT
VAR_IN_OUT v : INT; END_VAR
v := v + 1; NAME := 1;
END_FUNCTION
`;
  const SETFB = `FUNCTION_BLOCK NAME
VAR_IN_OUT v : INT; END_VAR
METHOD M : INT
VAR_IN_OUT v : INT; END_VAR
v := v + 1; M := 1;
END_METHOD
v := v + 1;
END_FUNCTION_BLOCK
`;
  const named = (source: string, name: string): string =>
    source.replaceAll("NAME", name);

  it("computes the indices of a shared global's element in order", () => {
    const calls = [
      "SetF(v := g[Nx(k), Nx(k)]);",
      "x := SetF(g[Nx(k), Nx(k)]);",
      "IF 1 + SetF(g[Nx(k), Nx(k)]) = 2 THEN x := 1; END_IF",
      "SetF(EN := x < 9, v := g[Nx(k), Nx(k)]);",
      "SetL(v := g[Nx(k), Nx(k)]);",
      "fb(v := g[Nx(k), Nx(k)]);",
      "fbs[1](g[Nx(k), Nx(k)]);",
      "fb.M(v := g[Nx(k), Nx(k)]);",
      "lb(v := g[Nx(k), Nx(k)]);",
      "x := lb.M(v := g[Nx(k), Nx(k)]);",
      "x := ByRef(g[Nx(k), Nx(k)]);",
      "p := ADR(g[Nx(k), Nx(k)]); p^ := p^ + 1;",
      "SetF(v := g[Nx(k), k + 1]);",
      "SetF(v := h[Nx(k)].a[Nx(k)]);",
    ];
    const source = `FUNCTION Nx : INT
VAR_IN_OUT k : INT; END_VAR
k := k + 1; Nx := k;
END_FUNCTION
FUNCTION ByRef : INT
VAR_INPUT v : REFERENCE TO INT; END_VAR
v := v + 1; ByRef := 1;
END_FUNCTION
TYPE SA : STRUCT a : ARRAY[1..2] OF INT; END_STRUCT END_TYPE
${named(SET, "SetF")}${named(SETFB, "SetFb")}${shared(
      "g : ARRAY[1..2, 1..2] OF INT; h : ARRAY[1..2] OF SA;",
      "k, x : INT; p : POINTER TO INT; fb : SetFb; fbs : ARRAY[0..1] OF SetFb; lb : SetLb;",
      `${calls.map((c) => `k := 0; ${c}`).join("\n")}
o[0] := g[1, 2]; o[1] := g[2, 1]; o[2] := h[1].a[2]; o[3] := h[2].a[1];`,
    )}`;
    const lib = named(SET, "SetL") + named(SETFB, "SetLb");
    expect(run(source, 4, { lib })).toBe("13 0 1 0");
  });

  it("binds a shared global to a library function's in-outs", () => {
    const lib = `${named(SET, "SetL")}FUNCTION SetS : INT
VAR_IN_OUT s : STRING; END_VAR
s := CONCAT(s, 'x'); SetS := 1;
END_FUNCTION
FUNCTION SetA : INT
VAR_IN_OUT a : ARRAY[1..2] OF INT; END_VAR
a[2] := 5; SetA := 1;
END_FUNCTION
FUNCTION OutL : INT
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := i * 2;
END_FUNCTION
`;
    const source = `TYPE SI : STRUCT m : INT; END_STRUCT END_TYPE
${shared(
  "i : INT; s : STRING; a : ARRAY[1..2] OF INT; t : SI; sa : ARRAY[1..2] OF STRING;",
  "x : INT;",
  `x := SetL(i); SetL(v := i); SetL(a[1]); SetL(t.m);
SetS(s); SetS(sa[2]); SetS(sa[2]); SetA(a);
o[0] := i; o[1] := a[1]; o[2] := t.m; o[3] := LEN(s); o[4] := LEN(sa[2]); o[5] := a[2];
OutL(3, q => i); OutL(4, q => a[1]);
o[6] := i; o[7] := a[1];`,
)}`;
    for (const set of [{}, { twincat: true }] as const) {
      expect(run(source, 8, { lib, ...set })).toBe("2 1 1 1 2 5 6 8");
    }
  });

  it("copies an address or a time held in another type, and back", () => {
    const callees = (prefix: string): string => `FUNCTION ${prefix}F : INT
VAR_IN_OUT p : POINTER TO SQ; END_VAR
p^.a := p^.a + 1; p := p + SIZEOF(p^); ${prefix}F := 1;
END_FUNCTION
FUNCTION_BLOCK ${prefix}B
VAR_IN_OUT p : POINTER TO SQ; END_VAR
p^.a := p^.a + 10; p := p + SIZEOF(p^);
END_FUNCTION_BLOCK
FUNCTION_BLOCK ${prefix}T
VAR_IN_OUT t : TIME; END_VAR
t := t + T#2s;
END_FUNCTION_BLOCK
FUNCTION ${prefix}D : INT
VAR_IN_OUT p : POINTER TO Base; END_VAR
p^.i := 7; ${prefix}D := 1;
END_FUNCTION
`;
    const types = `TYPE SQ : STRUCT a : DINT; END_STRUCT END_TYPE
FUNCTION_BLOCK Base
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
`;
    const source = `${callees("Own")}FUNCTION_BLOCK Derived EXTENDS Base
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  s : ARRAY[0..4] OF SQ; w : LWORD; lt : LTIME := LTIME#1s;
  ob : OwnB; lb : LibB; ot : OwnT; lt2 : LibT;
  d : Derived; pd : POINTER TO Base;
  r : REF_TO SQ; o : ARRAY[0..10] OF DINT;
END_VAR
w := ADR(s[0]);
OwnF(w); ob(p := w); LibF(p := w); lb(w);
o[0] := s[0].a; o[1] := s[1].a; o[2] := s[2].a; o[3] := s[3].a;
o[4] := TO_DINT(w = ADR(s[4]));
ot(t := lt); lt2(t := lt);
o[5] := TO_DINT(lt = LTIME#5s);
pd := ADR(d); OwnD(pd); o[6] := d.i; d.i := 0; LibD(pd); o[7] := d.i;
r := REF(s[2]); r^.a := 0; OwnF(r); lb(r); LibF(r); r := REF(s[3]); r^.a := 5; ob(r);
o[8] := s[2].a + s[4].a; o[9] := s[3].a; o[10] := TO_DINT(r = REF(s[4]));
END_PROGRAM
`;
    expect(run(source, 11, { lib: types + callees("Lib") })).toBe(
      "1 10 1 10 1 1 7 7 2 15 1",
    );
  });

  it("captures a STRING output into a string of any length or alias", () => {
    const types = `TYPE
  T254 : STRING(254); T10 : STRING(10); T80 : STRING(80); TS : STRING;
END_TYPE
`;
    const strings = [
      "STRING",
      "STRING(254)",
      "STRING(80)",
      "T254",
      "T10",
      "TS",
    ];
    const callees = (prefix: string): string =>
      strings
        .map(
          (type, i) => `FUNCTION ${prefix}${i} : INT
VAR_OUTPUT a : ${type}; END_VAR
a := 'hello'; ${prefix}${i} := 1;
END_FUNCTION
`,
        )
        .join("");
    const targets = [...strings, "STRING(3)"];
    const calls = targets.flatMap((_, t) =>
      strings.flatMap((_s, i) => [
        `v${t} := ''; Own${i}(a => v${t}); n := n + LEN(v${t});`,
        `e${t}[1] := ''; n := n + Lib${i}(a => e${t}[1]); n := n + LEN(e${t}[1]);`,
      ]),
    );
    const source = `${callees("Own")}PROGRAM Main
VAR
${targets.map((type, t) => `  v${t} : ${type}; e${t} : ARRAY[0..1] OF ${type};`).join("\n")}
  n : DINT; o : ARRAY[0..0] OF DINT;
END_VAR
${calls.join("\n")}
o[0] := n;
END_PROGRAM
`;
    // Six targets hold 'hello', one 'hel'; each library call adds its result, 1
    const expected = 6 * 6 * (5 + 6) + 6 * (3 + 4);
    for (const set of [{}, { twincat: true }] as const) {
      expect(run(source, 1, { lib: types + callees("Lib"), ...set })).toBe(
        String(expected),
      );
    }
  });

  it("fills a library function's unbound ANY input as a source one's", () => {
    const callee = (name: string): string => `FUNCTION ${name} : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
VAR_INPUT v : ANY_INT; END_VAR
q := a + 1; ${name} := a;
END_FUNCTION
`;
    const source = `${callee("OwnF")}PROGRAM Main
VAR x : INT; o : ARRAY[0..3] OF DINT; END_VAR
o[0] := OwnF(1, x); o[1] := x;
o[2] := LibF(5, x); o[3] := x;
END_PROGRAM
`;
    expect(run(source, 4, { lib: callee("LibF") })).toBe("1 2 5 6");
  });

  it("computes a VAR_TEMP's initial value at the call, not at start-up", () => {
    const source = `VAR_GLOBAL ticks : INT; END_VAR
FUNCTION Tick : INT
VAR_EXTERNAL ticks : INT; END_VAR
ticks := ticks + 1; Tick := ticks;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT p : POINTER TO INT; d : INT; END_VAR
VAR_TEMP
  s : REFERENCE TO INT REF= p^; v : INT := p^; q : INT := 100 / d; t : INT := Tick();
  c : INT := 5; a : ARRAY[0..1] OF INT := [1, 2]; w : INT := a[d - 9];
END_VAR
VAR_OUTPUT r : INT; END_VAR
s := s + v; r := q + c * 100 + t * 1000 + w * 10000;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS FB
VAR_TEMP v2 : INT := p^ + 1; END_VAR
VAR_OUTPUT r2 : INT; END_VAR
r2 := v2;
END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL ticks : INT; END_VAR
VAR i : INT := 2; f : FB; g : Derived; o : ARRAY[0..4] OF DINT; END_VAR
VAR_TEMP u : INT := Tick(); END_VAR
o[0] := ticks; o[1] := u;
f(p := ADR(i), d := 10);
o[2] := f.r; o[3] := i;
g(p := ADR(i), d := 10);
o[4] := g.r2;
END_PROGRAM
`;
    for (const set of [{}, { twincat: true }] as const) {
      expect(run(source, 5, set)).toBe("1 1 22510 4 5");
    }
  });

  it("shows a write through one in-out in another bound to the same variable", () => {
    const types = `TYPE
  EA : INT (A0, A1, A2); EB : INT (B0, B1, B2); EL : DINT (L0, L1, L2);
  SE : STRUCT m : EA; END_STRUCT
END_TYPE
`;
    const callees = (prefix: string): string => `FUNCTION ${prefix}F : INT
VAR_IN_OUT x : EA; y : EB; END_VAR
x := A1; ${prefix}F := y; y := B2; ${prefix}F := ${prefix}F * 10 + x;
END_FUNCTION
FUNCTION ${prefix}I : INT
VAR_IN_OUT x : INT; y : EB; END_VAR
x := 1; ${prefix}I := y; y := B2; ${prefix}I := ${prefix}I * 10 + x;
END_FUNCTION
FUNCTION ${prefix}L : INT
VAR_IN_OUT x : EL; END_VAR
${prefix}L := TO_INT(x); x := L2;
END_FUNCTION
FUNCTION_BLOCK ${prefix}B
VAR_IN_OUT x : EA; y : EB; END_VAR
VAR_OUTPUT r : INT; END_VAR
METHOD M : INT
VAR_IN_OUT x : EA; y : EB; END_VAR
x := A1; M := y; y := B2; M := M * 10 + x;
END_METHOD
x := A1; r := y; y := B2; r := r * 10 + x;
END_FUNCTION_BLOCK
`;
    const body = ["Own", "Lib"]
      .map(
        (p, i) => `v := A0; o[${i * 8}] := ${p}F(x := v, y := v) * 10 + v;
v := A0; b${i}(x := v, y := v); o[${i * 8 + 1}] := b${i}.r * 10 + v;
v := A0; o[${i * 8 + 2}] := b${i}.M(x := v, y := v) * 10 + v;
e[1] := A0; o[${i * 8 + 3}] := ${p}F(e[1], e[1]) * 10 + e[1];
s.m := A0; o[${i * 8 + 4}] := ${p}F(s.m, s.m) * 10 + s.m;
n := 0; o[${i * 8 + 5}] := ${p}I(n, n) * 10 + n;
v := A0; p := ADR(v); o[${i * 8 + 6}] := ${p}F(v, p^) * 10 + v;
n := 1; o[${i * 8 + 7}] := ${p}L(n) * 10 + n;`,
      )
      .join("\n");
    const source = `${callees("Own")}PROGRAM Main
VAR
  v : EA; e : ARRAY[0..1] OF EA; s : SE; n : INT; p : POINTER TO EA;
  b0 : OwnB; b1 : LibB; o : ARRAY[0..15] OF DINT;
END_VAR
${body}
END_PROGRAM
`;
    const lib = types + callees("Lib");
    const values = "122 122 122 122 122 122 122 12";
    expect(run(source, 16, { lib, twincat: true })).toBe(`${values} ${values}`);
    const warnings = build(source, { lib, twincat: true }).warnings.map(
      (w) => w.message,
    );
    expect(new Set(warnings.filter((w) => w.startsWith("VAR_IN_OUT")))).toEqual(
      new Set([
        "VAR_IN_OUT 'y' of type EB is bound to a variable of type EA; the two have the same storage, so it is bound by reference",
        "VAR_IN_OUT 'y' of type EB is bound to a variable of type INT; the two have the same storage, so it is bound by reference",
        "VAR_IN_OUT 'x' of type EL is bound to a variable of type INT; it is passed by copy-in / copy-out, not by reference",
      ]),
    );
  });
});
