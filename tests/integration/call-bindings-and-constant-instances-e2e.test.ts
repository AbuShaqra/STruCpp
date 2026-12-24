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
});
