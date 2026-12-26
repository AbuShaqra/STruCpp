// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: libraries give a program the same values however their archives were
 * built: as one group, each alone, some of each, or one compiled again beside
 * the group's others; in both load orders.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileLibraries, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

// A test builds and runs a program per mix of archives
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const BUNDLED = discoverStlibs("libs").filter((a) =>
  a.manifest.name.startsWith("iec-st"),
);
const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as DialectProfile;

interface DialectOptions {
  features?: string[];
  dialect?: string | DialectProfile;
}
const SETS = {
  default: {},
  iec3: { dialect: "iec-3" },
  namespaces: { features: ["+library_namespaces"] },
  twincat: { dialectIO: nodeDialectIO, dialect: TWINCAT },
} satisfies Record<string, DialectOptions>;
type SetName = keyof typeof SETS;

/** The sources of libraries LA, LB, ... in the order they are compiled. */
type Sources = readonly string[];

const nameOf = (i: number): string => `L${"ABC"[i]!}`;

/** As written to a file and read again. */
const reloaded = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)));

const alone = (
  i: number,
  source: string,
  dependencies: StlibArchive[],
  options: DialectOptions,
): StlibArchive => {
  const name = nameOf(i);
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name,
    dependencies: [...dependencies, ...BUNDLED],
    ...options,
  });
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return reloaded(r.archive);
};

const group = (sources: Sources, options: DialectOptions): StlibArchive[] => {
  const file = (i: number): string => `${nameOf(i)}.st`;
  const r = compileLibraries(
    {
      libraries: sources.map((_, i) => ({ name: nameOf(i), files: [file(i)] })),
    },
    sources.map((source, i) => ({
      library: nameOf(i),
      fileName: file(i),
      source,
    })),
    { ...options, dependencies: BUNDLED },
  );
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return r.archives.map(reloaded);
};

/** The archives of `sources` in every mix of builds, by what was done. */
const mixes = (
  sources: Sources,
  options: DialectOptions,
): Map<string, StlibArchive[]> => {
  const grouped = group(sources, options);
  const single: StlibArchive[] = [];
  sources.forEach((s, i) => single.push(alone(i, s, [...single], options)));
  const result = new Map<string, StlibArchive[]>();
  for (let bits = 0; bits < 1 << sources.length; bits++) {
    const from = sources.map((_, i) => ((bits >> i) & 1 ? single : grouped));
    result.set(
      from.map((f) => (f === single ? "alone" : "group")).join("+"),
      from.map((f, i) => f[i]!),
    );
  }
  sources.forEach((s, i) => {
    const others = grouped.filter((_, k) => k !== i);
    const again = alone(i, s, others, options);
    result.set(
      `${nameOf(i)} again`,
      grouped.map((a, k) => (k === i ? again : a)),
    );
  });
  return result;
};

describe.skipIf(!hasGpp)("names in archives of any build — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  const outputs = new Map<string, string>();
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-archive-names-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The LREAL output `o` of PROGRAM Main; equal C++ is built once. */
  const run = (headerCode: string, cppCode: string): string => {
    const key = `${headerCode}\n${cppCode}`;
    let output = outputs.get(key);
    if (output === undefined) {
      output = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode,
        cppCode,
        testName: `names_${++count}`,
        extraFlags: ["-O0"],
        mainCode: `#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout << (double)p.O; return 0; }
`,
      });
      outputs.set(key, output);
    }
    return output;
  };

  /** What `body` leaves in `o` with each mix of `sources`' archives, as told apart. */
  const everyMix = (
    set: SetName,
    sources: Sources,
    vars: string,
    body: string,
  ): Record<string, string> => {
    const options: DialectOptions = SETS[set];
    const program = `PROGRAM Main
VAR ${vars} END_VAR
VAR_OUTPUT o : LREAL; END_VAR
${body}
END_PROGRAM
`;
    const seen: Record<string, string> = {};
    for (const [mix, archives] of mixes(sources, options)) {
      for (const order of ["", " reversed"]) {
        const loaded = order === "" ? archives : [...archives].reverse();
        const r = compile(program, {
          ...options,
          libraries: [...loaded, ...BUNDLED],
        });
        let result = r.errors.map((e) => e.message).join("; ");
        if (r.success) {
          try {
            result = run(r.headerCode, r.cppCode);
          } catch (e) {
            result = /error: .*|undefined ref.*/.exec(String(e))?.[0] ?? `${e}`;
          }
        }
        seen[result] = `${seen[result] ?? ""}${mix}${order}, `;
      }
    }
    return seen;
  };

  const same = (
    set: SetName,
    sources: Sources,
    vars: string,
    body: string,
    value: string,
  ): void => {
    const seen = everyMix(set, sources, vars, body);
    expect(Object.keys(seen), JSON.stringify(seen, null, 1)).toEqual([value]);
  };

  it.each(["namespaces", "twincat"] as const)(
    "a library's bare call is of its own FUNCTION (%s)",
    (set) => {
      const f = (k: number, more: string): string =>
        `FUNCTION F : INT VAR_INPUT x : INT := ${k}; END_VAR F := x + ${k}; END_FUNCTION ${more}`;
      same(
        set,
        [
          f(1, "FUNCTION Ga : INT Ga := F(); END_FUNCTION"),
          f(
            20,
            `FUNCTION Gb : INT Gb := F() + F(x := 1); END_FUNCTION
FUNCTION_BLOCK B METHOD PUBLIC M : INT M := F(2); END_METHOD END_FUNCTION_BLOCK`,
          ),
        ],
        "b : B;",
        "o := Ga() * 10000 + Gb() * 100 + b.M();",
        "26122",
      );
    },
  );

  it.each(["namespaces", "twincat"] as const)(
    "a manifest names another library's TYPE as that library's (%s)",
    (set) => {
      same(
        set,
        [
          `TYPE S : INT := 5; END_TYPE
TYPE N : INT := 17; END_TYPE
TYPE R : LREAL; END_TYPE
TYPE D : DWORD; END_TYPE`,
          `TYPE S : INT := 7; END_TYPE
TYPE R : INT; END_TYPE
TYPE D : BYTE; END_TYPE
TYPE A : LA.S; L : ARRAY[0..1] OF LA.S; N : ARRAY[0..1] OF LA.N; END_TYPE
TYPE W : STRUCT s : LA.S; own : S; d : LA.D := 16#1FF; END_STRUCT; END_TYPE
FUNCTION_BLOCK B VAR_INPUT x : LA.R; END_VAR
METHOD PUBLIC M : LA.R VAR_INPUT y : LA.R; END_VAR M := y / 2; END_METHOD
END_FUNCTION_BLOCK`,
        ],
        "a : A; l : L; n : LB.N; w : W; b : B;",
        `b(x := 2.5);
o := a + l[1] * 10 + n[1] * 100 + (w.s + w.own) * 10000 + b.x + b.M(3.5) / 8;
IF (NOT w.d) = 16#FFFFFE00 THEN o := o + 1000000; END_IF;`,
        "1.12176e+06",
      );
    },
  );

  it.each(["namespaces", "twincat"] as const)(
    "a STRUCT, enumeration, block and INTERFACE of a name both declare (%s)",
    (set) => {
      same(
        set,
        [
          `TYPE S : STRUCT q : INT := 4; END_STRUCT; END_TYPE
TYPE E : (P1, P2, P3); END_TYPE
INTERFACE I METHOD A : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK X IMPLEMENTS I METHOD PUBLIC A : INT A := 3; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK C VAR_OUTPUT q : INT := 1; END_VAR END_FUNCTION_BLOCK`,
          `TYPE S : STRUCT r : INT := 5; END_STRUCT; END_TYPE
TYPE E : (Q1, Q2, Q3) := Q3; END_TYPE
INTERFACE I METHOD B : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK C VAR_OUTPUT r : INT := 5; END_VAR END_FUNCTION_BLOCK
FUNCTION Fs : INT VAR_INPUT x : LA.S; y : S; END_VAR Fs := x.q + y.r; END_FUNCTION
FUNCTION Fi : INT VAR_INPUT i : LA.I; END_VAR Fi := i.A(); END_FUNCTION
FUNCTION_BLOCK Be VAR_INPUT e : LA.E; f : E; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := TO_INT(e) * 10 + TO_INT(f);
END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS LA.C VAR_OUTPUT k : LA.C; own : C; END_VAR END_FUNCTION_BLOCK`,
        ],
        "x : LA.S; y : LB.S; i : X; b : Be; d : D;",
        `b(e := P3);
o := Fs(x, y) + Fi(i) * 10 + b.o * 100 + (d.q + d.k.q + d.own.r) * 10000;`,
        "72239",
      );
    },
  );

  it("a value of the wrong library's TYPE stays refused with each mix", () => {
    const seen = everyMix(
      "namespaces",
      [
        `TYPE S : STRUCT q : INT := 4; END_STRUCT; END_TYPE`,
        `TYPE S : STRUCT r : INT := 5; END_STRUCT; END_TYPE
FUNCTION Fs : INT VAR_INPUT x : LA.S; END_VAR Fs := x.q; END_FUNCTION`,
      ],
      "y : LB.S;",
      "o := Fs(y);",
    );
    expect(Object.keys(seen)).toHaveLength(1);
    expect(Object.keys(seen)[0]).toMatch(
      /^Argument 'x' of 'Fs' expects LA\.S, got LB\.S$/,
    );
  });

  it.each(["namespaces", "twincat"] as const)(
    "an archive built against `X` finds it emitted as `X__LA` (%s)",
    (set) => {
      same(
        set,
        [
          `TYPE S : STRUCT a : INT := 1; END_STRUCT; END_TYPE
TYPE E : (P1, P2, P3) := P3; END_TYPE
TYPE R : INT(1..9) := 4; END_TYPE
VAR_GLOBAL g : INT := 6; END_VAR
FUNCTION F : INT F := g; END_FUNCTION
INTERFACE I METHOD A : INT END_METHOD END_INTERFACE`,
          `TYPE S : STRUCT a : INT := 2; END_STRUCT; END_TYPE
TYPE E : (Q1, Q2); END_TYPE
TYPE R : INT(0..3); END_TYPE
VAR_GLOBAL g : INT := 7; END_VAR
FUNCTION F : INT F := g; END_FUNCTION
INTERFACE I METHOD B : INT END_METHOD END_INTERFACE
TYPE U : STRUCT c : LA.S; d : S; END_STRUCT; END_TYPE
FUNCTION Fb : INT
VAR e : LA.E; r : LA.R; END_VAR
Fb := LA.F() * 1000 + F() * 100 + TO_INT(e) * 10 + r;
END_FUNCTION
FUNCTION_BLOCK X IMPLEMENTS LA.I METHOD PUBLIC A : INT A := 8; END_METHOD END_FUNCTION_BLOCK`,
        ],
        "u : U; x : X; i : LA.I;",
        "i := x; o := Fb() + (u.c.a * 100 + u.d.a * 10 + i.A()) * 10000 - 1280000;",
        "6724",
      );
    },
  );

  it("three libraries, the last using the first's", () => {
    same(
      "twincat",
      [
        `TYPE S : INT := 1; END_TYPE FUNCTION F : INT F := 30; END_FUNCTION`,
        `TYPE S : INT := 2; END_TYPE FUNCTION F : INT F := 2; END_FUNCTION`,
        `FUNCTION G : INT VAR s : LA.S; t : LB.S; END_VAR G := s * 100 + t * 10 + LA.F() - LB.F(); END_FUNCTION`,
      ],
      "",
      "o := G();",
      "148",
    );
  });

  it.each(["namespaces", "twincat"] as const)(
    "a call's cast finds the parameter's TYPE of another library (%s)",
    (set) => {
      same(
        set,
        [
          `TYPE S : INT := 5; END_TYPE
FUNCTION F : S VAR_INPUT s : S; END_VAR F := s; END_FUNCTION`,
          `TYPE S : INT := 7; END_TYPE
FUNCTION Fb : INT Fb := LA.F(1); END_FUNCTION`,
        ],
        "",
        "o := Fb();",
        "1",
      );
    },
  );

  it.each(["default", "iec3", "namespaces", "twincat"] as const)(
    "an input's default is one FUNCTION in each build (%s)",
    (set) => {
      same(
        set,
        [
          `VAR_GLOBAL CONSTANT K : INT := 7; END_VAR
TYPE E : (P1, P2, P3) := P2; END_TYPE
FUNCTION F : INT VAR_INPUT a : INT := K; END_VAR F := a; END_FUNCTION
FUNCTION_BLOCK C METHOD PUBLIC M : INT VAR_INPUT a : INT := K + 1; END_VAR M := a; END_METHOD END_FUNCTION_BLOCK`,
          `TYPE EB : E; END_TYPE
FUNCTION G : INT G := F(); END_FUNCTION
FUNCTION_BLOCK D VAR c : C; END_VAR METHOD PUBLIC N : INT N := c.M(); END_METHOD END_FUNCTION_BLOCK
FUNCTION H : INT VAR_INPUT e : EB; END_VAR IF e = E#P2 THEN H := 2; END_IF; END_FUNCTION`,
        ],
        "d : D;",
        "o := G() * 100 + d.N() * 10 + H();",
        "782",
      );
    },
  );

  it.each(["namespaces", "twincat"] as const)(
    "the defaults of two libraries' FUNCTIONs of one name (%s)",
    (set) => {
      same(
        set,
        [
          `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
FUNCTION F : INT VAR_INPUT a : INT := K; END_VAR F := a; END_FUNCTION`,
          `VAR_GLOBAL CONSTANT K2 : INT := 9; END_VAR
FUNCTION F : INT VAR_INPUT a : INT := K2; END_VAR F := a; END_FUNCTION
FUNCTION G : INT G := F() * 10 + LA.F(); END_FUNCTION`,
        ],
        "",
        "o := G();",
        "93",
      );
    },
  );

  it("a library made with an enumeration default joins a later group", () => {
    const options = SETS.default;
    const la = alone(
      0,
      `TYPE E : (P1, P2, P3) := P2; END_TYPE
FUNCTION F : INT VAR_INPUT e : E; END_VAR F := TO_INT(e); END_FUNCTION`,
      [],
      options,
    );
    const r = compileLibraries(
      { libraries: [{ name: "LB", files: ["LB.st"] }] },
      [
        {
          library: "LB",
          fileName: "LB.st",
          source: `TYPE EB : E; END_TYPE
FUNCTION G : INT VAR_INPUT e : EB; END_VAR G := TO_INT(e) * 10 + F(); END_FUNCTION`,
        },
      ],
      { ...options, dependencies: [la, ...BUNDLED] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const program = compile(
      `PROGRAM Main VAR_OUTPUT o : LREAL; END_VAR o := G(); END_PROGRAM`,
      { libraries: [la, ...r.archives.map(reloaded), ...BUNDLED] },
    );
    expect(program.errors).toEqual([]);
    expect(run(program.headerCode, program.cppCode)).toBe("11");
  });

  it.each(["namespaces", "twincat"] as const)(
    "a member keeps its C++ name whatever its type is emitted as (%s)",
    (set) => {
      same(
        set,
        [
          `TYPE I : STRUCT q : INT := 3; END_STRUCT; S : STRUCT i : I; END_STRUCT; END_TYPE
TYPE Max : STRUCT q : INT := 5; END_STRUCT; H : STRUCT max : Max; END_STRUCT; END_TYPE
FUNCTION_BLOCK B VAR_OUTPUT i : I; k : S; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK C VAR_OUTPUT c : INT := 3; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK K METHOD PUBLIC K : INT K := 4; END_METHOD END_FUNCTION_BLOCK`,
          `TYPE I : STRUCT w : INT := 5; END_STRUCT; Z : STRUCT i : I; s : LA.I; l : S; END_STRUCT; END_TYPE
TYPE Max : STRUCT w : INT := 6; END_STRUCT; J : STRUCT max : LA.Max; END_STRUCT; END_TYPE
FUNCTION_BLOCK C END_FUNCTION_BLOCK
FUNCTION_BLOCK K END_FUNCTION_BLOCK
FUNCTION_BLOCK X
VAR s : S; b : B; i : LA.I; own : I; h : H; j : J; max : Max; c : LA.C; k : LA.K; END_VAR
METHOD PUBLIC M : INT
VAR z : Z; END_VAR
M := s.i.q + b.i.q + b.k.i.q + i.q + own.w + z.i.w + z.s.q + z.l.i.q;
END_METHOD
METHOD PUBLIC N : INT N := (h.max.q + j.max.q + max.w) * 10 + c.c + k.K(); END_METHOD
END_FUNCTION_BLOCK`,
        ],
        "x : X; s : S;",
        "o := (x.M() + s.i.q) * 1000 + x.N();",
        "31167",
      );
    },
  );

  const speed = `TYPE Speed : STRUCT q : INT := 4; END_STRUCT; END_TYPE`;

  it("a STRUCT's field named like a later library's TYPE", () => {
    same(
      "twincat",
      [
        `TYPE S1 : STRUCT speed : INT := 2; END_STRUCT; END_TYPE
FUNCTION Fa : INT VAR s : S1; END_VAR Fa := s.speed; END_FUNCTION
FUNCTION_BLOCK Ba VAR_OUTPUT speed : INT := 2; END_VAR END_FUNCTION_BLOCK`,
        `${speed}
TYPE S2 EXTENDS S1 : STRUCT s : Speed; END_STRUCT; END_TYPE
TYPE S3 : STRUCT speed : INT := 1; s : Speed; END_STRUCT; END_TYPE
FUNCTION Fb : INT VAR x : S2; y : S1; z : S3; END_VAR y := x; Fb := x.speed + y.speed + z.speed + z.s.q; END_FUNCTION
FUNCTION_BLOCK Bb EXTENDS Ba VAR_OUTPUT s : Speed; b : Ba; END_VAR
METHOD PUBLIC M : INT M := speed + s.q + b.speed; END_METHOD
END_FUNCTION_BLOCK`,
      ],
      "s : S2; b : Bb;",
      "o := (s.speed + s.s.q) * 100 + Fb() * 10 + b.M() - b.speed + Fa();",
      "698",
    );
  });

  it.each(["default", "twincat"] as const)(
    "a METHOD named like a later library's TYPE (%s)",
    (set) => {
      same(
        set,
        [
          `FUNCTION_BLOCK Ba METHOD PUBLIC Speed : INT Speed := 1; END_METHOD END_FUNCTION_BLOCK
INTERFACE Ia METHOD Speed : INT END_METHOD END_INTERFACE
FUNCTION Fa : INT VAR_INPUT i : Ia; END_VAR Fa := i.Speed(); END_FUNCTION`,
          `${speed}
FUNCTION Mk : Speed Mk.q := 7; END_FUNCTION
INTERFACE Ib EXTENDS Ia METHOD G : INT VAR_INPUT v : Speed; speed : INT; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK Bb EXTENDS Ba
VAR s : Speed := (q := 9); a : ARRAY[0..1] OF Speed; p : REF_TO Speed; END_VAR
METHOD PUBLIC R : Speed VAR_INPUT speed : INT; x : Speed := (q := 2); END_VAR R.q := speed + x.q; END_METHOD
METHOD PUBLIC M : INT
VAR t : Speed; END_VAR
t := R(speed := 3); p := REF(s); M := p^.q + t.q + a[1].q + Speed(); t := Mk(); M := M + t.q;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Bi IMPLEMENTS Ib
VAR s : Speed; END_VAR
METHOD PUBLIC Speed : INT Speed := s.q + 1; END_METHOD
METHOD PUBLIC G : INT VAR_INPUT v : Speed; speed : INT; END_VAR G := v.q + speed; END_METHOD
END_FUNCTION_BLOCK`,
        ],
        "b : Bb; c : Bi; i : Ib; v : Speed;",
        "i := c; o := b.M() * 1000 + b.Speed() * 100 + Fa(c) * 10 + i.G(v, 2);",
        "26156",
      );
    },
  );

  it.each([
    [
      "enumeration",
      "(V1, V2 := 5) := V2",
      "TO_INT(Speed#V2) + TO_INT(s) - TO_INT(t)",
    ],
    ["subrange", "INT(2..9) := 5", "s + t - a[0]"],
    ["ARRAY", "ARRAY[0..1] OF INT := [5, 0]", "s[0] + t[1] + a[1][1]"],
    ["STRING", "STRING(5)", "5 + LEN(s) + LEN(t)"],
  ])("a METHOD named like a later library's %s", (_, type, value) => {
    same(
      "twincat",
      [
        `FUNCTION_BLOCK Ba METHOD PUBLIC Speed : INT Speed := 1; END_METHOD END_FUNCTION_BLOCK`,
        `TYPE Speed : ${type}; END_TYPE
FUNCTION_BLOCK Bb EXTENDS Ba
VAR s : Speed; a : ARRAY[0..1] OF Speed; END_VAR
METHOD PUBLIC M : INT
VAR t : Speed; END_VAR
M := ${value} + Speed() * 10 + THIS^.Speed() * 10 + SUPER^.Speed() * 10;
END_METHOD
END_FUNCTION_BLOCK`,
      ],
      "b : Bb;",
      "o := b.M();",
      "35",
    );
  });
});
