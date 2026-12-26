// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Libraries of one group and libraries compiled alone, mixed: one of them
 * rebuilt or changed after the other was compiled, and names two of them share.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  compileStlib,
  loadStlibFromString,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const NAMESPACES = ["+library_namespaces"];

const reload = (archive: StlibArchive): StlibArchive =>
  loadStlibFromString(JSON.stringify(archive));

function tryLibrary(
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
  features: string[] = NAMESPACES,
): { archive: StlibArchive; errors: string[] } {
  const r = compileStlib([{ fileName: `${name}.st`, source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    dependencies,
    features,
  });
  return { archive: r.archive, errors: r.errors.map((e) => e.message) };
}

function library(
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
  features: string[] = NAMESPACES,
): StlibArchive {
  const r = tryLibrary(name, source, dependencies, features);
  expect(r.errors).toEqual([]);
  return reload(r.archive);
}

/** The archives of one group compile, in order. */
function group(
  sources: Record<string, string>,
  features: string[] = NAMESPACES,
): StlibArchive[] {
  const names = Object.keys(sources);
  const r = compileLibraries(
    { libraries: names.map((name) => ({ name, files: [`${name}.st`] })) },
    names.map((name) => ({
      library: name,
      fileName: `${name}.st`,
      source: sources[name]!,
    })),
    { features },
  );
  expect(r.errors).toEqual([]);
  return r.archives.map(reload);
}

const program = (body: string, vars = ""): string =>
  `PROGRAM Main VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM\n`;

const messages = (
  source: string,
  libraries: StlibArchive[],
  features: string[] = NAMESPACES,
): string[] =>
  compile(source, { features, libraries }).errors.map((e) => e.message);

describe.skipIf(!hasGpp)("mixed library archives", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-changed-libs-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The value of `r` after one cycle of `source`. */
  function run(
    source: string,
    libraries: StlibArchive[],
    features: string[] = NAMESPACES,
  ): number {
    const r = compile(source, { features, libraries });
    expect(r.errors).toEqual([]);
    return Number(
      compileAndRunStandalone({
        tempDir,
        pchPath,
        testName: `mixed_${count++}`,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << static_cast<int>(p.R.get());
}
`,
      }),
    );
  }

  describe("a global of a sibling library named by its namespace", () => {
    const G = "VAR_GLOBAL g : INT := 1; END_VAR\n";
    const OWN = "VAR_GLOBAL g : INT := 2; END_VAR\n";
    const FB = "FUNCTION Fb : INT Fb := LA.g * 10; END_FUNCTION\n";
    const LISTS = [...NAMESPACES, "+named_global_lists"];

    it.each([
      ["of one name in both", OWN, NAMESPACES],
      ["of one library only", "", NAMESPACES],
      ["of one name in both, with named lists", OWN, LISTS],
      ["of one library only, with named lists", "", LISTS],
    ])("is reached: %s", (_, own, features) => {
      const libraries = group({ LA: G, LB: own + FB }, features);
      expect(run(program("r := Fb();"), libraries, features)).toBe(10);
    });

    it("is reached through the list of the library's name", () => {
      const fb = FB.replace("LA.g", "LA.LA.g");
      const libraries = group({ LA: G, LB: OWN + fb }, LISTS);
      expect(run(program("r := Fb();"), libraries, LISTS)).toBe(10);
    });

    it("bounds an ARRAY as a constant", () => {
      const constant = (n: number): string =>
        `VAR_GLOBAL CONSTANT g : INT := ${n}; END_VAR\n`;
      const libraries = group({
        LA: constant(1),
        LB: `${constant(2)}FUNCTION Fb : INT VAR a : ARRAY[0..LA.g] OF INT; END_VAR
Fb := LA.g * 10 + UPPER_BOUND(a, 1); END_FUNCTION\n`,
      });
      expect(run(program("r := Fb();"), libraries)).toBe(11);
    });

    it("may be written so in its own library", () => {
      const fa = (vars: string): string =>
        `${G}FUNCTION Fa : INT ${vars} Fa := LA.g; END_FUNCTION\n`;
      const plain = group({ LA: fa(""), LB: OWN });
      expect(run(program("r := Fa();"), plain)).toBe(1);
      const local = group(
        { LA: fa("VAR g : INT := 7; END_VAR"), LB: OWN },
        LISTS,
      );
      expect(run(program("r := Fa();"), local, LISTS)).toBe(1);
    });

    it("is refused where the library has none", () => {
      const r = compileLibraries(
        {
          libraries: [
            { name: "LA", files: ["LA.st"] },
            { name: "LB", files: ["LB.st"] },
          ],
        },
        [
          { library: "LA", fileName: "LA.st", source: G },
          {
            library: "LB",
            fileName: "LB.st",
            source: FB.replace("LA.g", "LA.h"),
          },
        ],
        { features: NAMESPACES },
      );
      expect(r.errors.map((e) => e.message)).toEqual([
        "Library LA (namespace 'LA') declares no 'H'",
      ]);
    });
  });

  describe("a TYPE two libraries declare alike", () => {
    const H = "TYPE H : DINT := 3; END_TYPE\n";
    const FB = `FUNCTION Fb : INT VAR h : H; END_VAR Fb := DINT_TO_INT(h); END_FUNCTION\n`;

    it.each([
      ["without namespaces", []],
      ["with namespaces", NAMESPACES],
    ])("is the same after its library is compiled alone %s", (_, features) => {
      const [, LB] = group({ LA: H, LB: H + FB }, features);
      const LA = library("LA", H, [], features);
      const main = program("r := Fb();");
      expect(run(main, [LA, LB!], features)).toBe(3);
      expect(run(main, [LB!, LA], features)).toBe(3);
    });

    it("is the same where a field is named like a TYPE", () => {
      const both = `TYPE E : (P1, P2) := P2; S : STRUCT e : E; n : INT := 4; END_STRUCT; END_TYPE\n`;
      const [, LB] = group({
        LA: both,
        LB: `${both}FUNCTION Fb : INT VAR s : S; END_VAR Fb := s.n; END_FUNCTION\n`,
      });
      const LA = library("LA", both);
      const main = program("r := s.n;", "s : LA.S;");
      expect(messages(main, [LA, LB!])).toEqual([]);
    });

    it("is refused where its library declares another now", () => {
      const [, LB] = group({ LA: H, LB: H + FB });
      for (const now of ["DINT := 4", "INT := 3"]) {
        const LA = library("LA", `TYPE H : ${now}; END_TYPE\n`);
        expect(messages(program("r := Fb();"), [LA, LB!])).toEqual([
          "Library 'LB' was compiled with 'H' of library 'LA', which declares it differently now: recompile 'LB'",
        ]);
      }
    });
  });

  describe("a library compiled again with archives that use its earlier build", () => {
    const P = "TYPE P : STRUCT r : INT := 2; END_STRUCT; END_TYPE\n";
    const I = "INTERFACE I METHOD A : INT END_METHOD END_INTERFACE\n";
    const X = (n: number): string =>
      `FUNCTION_BLOCK X IMPLEMENTS I METHOD PUBLIC A : INT A := ${n}; END_METHOD END_FUNCTION_BLOCK\n`;

    /** The group with `name` compiled alone beside the others, its earlier archive among them or not. */
    const rebuilt = (
      sources: Record<string, string>,
      name: string,
      withEarlier: boolean,
      features: string[],
    ): StlibArchive[] => {
      const archives = group(sources, features);
      const others = archives.filter((a) => a.manifest.name !== name);
      const again = library(
        name,
        sources[name]!,
        withEarlier ? archives : others,
        features,
      );
      expect(again.dependencies.map((d) => d.name)).not.toContain(name);
      return archives.map((a) => (a.manifest.name === name ? again : a));
    };

    it.each([
      ["LA", false, []],
      ["LA", true, []],
      ["LB", true, []],
      ["LC", true, []],
      ["LA", false, NAMESPACES],
      ["LA", true, NAMESPACES],
      ["LB", true, NAMESPACES],
      ["LC", true, NAMESPACES],
    ])(
      "stays the one to declare what others share: %s, earlier build there: %s, %j",
      (name, withEarlier, features) => {
        const use = (f: string, factor: number): string =>
          `FUNCTION ${f} : INT VAR_INPUT p : P; i : I; END_VAR ${f} := p.r * ${factor} + i.A(); END_FUNCTION\n`;
        const libraries = rebuilt(
          {
            LA: P + I + X(1),
            LB: P + I + use("Fb", 10),
            LC: P + I + use("Fc", 100),
          },
          name,
          withEarlier,
          features,
        );
        const main = program("r := Fb(p, x) + Fc(p, x);", "p : P; x : X;");
        expect(run(main, libraries, features)).toBe(222);
      },
    );

    it("takes its sources' INTERFACE for the one another's block implements", () => {
      const sources = {
        LA: `${I}FUNCTION G : INT VAR i : I; x : X; END_VAR i := x; G := i.A(); END_FUNCTION\n`,
        LB: X(5),
      };
      for (const features of [[], NAMESPACES]) {
        for (const withEarlier of [false, true]) {
          const libraries = rebuilt(sources, "LA", withEarlier, features);
          expect(run(program("r := G();"), libraries, features)).toBe(5);
        }
      }
    });

    it.each(["LA", "LB"])(
      "extends an INTERFACE of its name in the other: %s",
      (name) => {
        const sources = {
          LA: `${I}FUNCTION U : INT VAR_INPUT i : I; END_VAR U := i.A(); END_FUNCTION
FUNCTION V : INT VAR x : LB.X; END_VAR V := U(x) + x.B(); END_FUNCTION\n`,
          LB: `INTERFACE I EXTENDS LA.I METHOD B : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK X IMPLEMENTS I METHOD PUBLIC A : INT A := 3; END_METHOD
METHOD PUBLIC B : INT B := 40; END_METHOD END_FUNCTION_BLOCK\n`,
        };
        const libraries = rebuilt(sources, name, true, NAMESPACES);
        expect(run(program("r := V();"), libraries)).toBe(43);
      },
    );

    it("tells its STRUCT from the other library's of the name", () => {
      const sources = {
        LA: `TYPE S : STRUCT a : INT := 5; END_STRUCT; END_TYPE
FUNCTION W : INT VAR b : LB.Bb; s : S; END_VAR b(s := s); W := b.q; END_FUNCTION\n`,
        LB: `TYPE S : STRUCT z : LREAL; END_STRUCT; END_TYPE
FUNCTION_BLOCK Bb VAR_INPUT s : LA.S; END_VAR VAR_OUTPUT q : INT; END_VAR q := s.a; END_FUNCTION_BLOCK\n`,
      };
      const libraries = rebuilt(sources, "LA", true, NAMESPACES);
      expect(run(program("r := W();"), libraries)).toBe(5);
    });

    it("is compiled as a group beside the group's earlier archives", () => {
      const sources = { LA: P + I, LB: P + I + X(4) };
      const first = group(sources, []);
      const names = Object.keys(sources) as Array<keyof typeof sources>;
      const again = compileLibraries(
        { libraries: names.map((name) => ({ name, files: [`${name}.st`] })) },
        names.map((name) => ({
          library: name,
          fileName: `${name}.st`,
          source: sources[name],
        })),
        { dependencies: first },
      );
      expect(again.errors).toEqual([]);
      const main = program("i := x; r := i.A() + p.r;", "p : P; i : I; x : X;");
      expect(run(main, again.archives.map(reload), [])).toBe(6);
    });
  });

  describe("a name two libraries declare as different things", () => {
    const INTERFACE = "INTERFACE N METHOD M : INT END_METHOD END_INTERFACE\n";
    const THEIRS: Record<string, [source: string, use: string]> = {
      STRUCT: [
        "TYPE N : STRUCT q : INT := 4; END_STRUCT; END_TYPE\n",
        "r := v.q;",
      ],
      block: [
        "FUNCTION_BLOCK N VAR_OUTPUT q : INT := 4; END_VAR END_FUNCTION_BLOCK\n",
        "r := v.q;",
      ],
      enumeration: [
        "TYPE N : (K1, K2 := 4) := K2; END_TYPE\n",
        "IF v = LA.N#K2 THEN r := 4; END_IF;",
      ],
    };
    const OURS: Record<string, [source: string, use: string, value: number]> = {
      enumeration: [
        "TYPE N : (M1, M2, M3) := M3; END_TYPE\n",
        "SEL(x = N#M3, 0, 1)",
        1,
      ],
      ARRAY: ["TYPE N : ARRAY[0..1] OF INT := [8, 9]; END_TYPE\n", "x[1]", 9],
      subrange: ["TYPE N : INT(5..9); END_TYPE\n", "x", 5],
      alias: [
        "TYPE N0 : STRUCT z : INT := 3; END_STRUCT; N : N0 := (z := 6); END_TYPE\n",
        "x.z",
        6,
      ],
    };
    const pairs = Object.keys(THEIRS).flatMap((a) =>
      Object.keys(OURS).map((b) => [a, b] as const),
    );
    const libraries = (theirs: string, ours: string): StlibArchive[] => {
      const [source, use] = OURS[ours]!;
      const LA = library("LA", theirs);
      const fb = `FUNCTION Fb : INT VAR x : N; END_VAR Fb := ${use}; END_FUNCTION\n`;
      return [LA, library("LB", `${source}TYPE Q : N; END_TYPE\n${fb}`, [LA])];
    };

    it.each(pairs)("keeps LA's %s beside LB's %s", (theirs, ours) => {
      const [source, use] = THEIRS[theirs]!;
      const both = libraries(source, ours);
      expect(run(program(use, "v : LA.N;"), both)).toBe(4);
    });

    it.each(pairs)("uses, beside LA's %s, LB's %s", (theirs, ours) => {
      const both = libraries(THEIRS[theirs]![0], ours);
      expect(run(program("r := Fb();"), both)).toBe(OURS[ours]![2]);
    });

    it.each(Object.keys(OURS))("uses, beside an INTERFACE, LB's %s", (ours) => {
      const both = libraries(INTERFACE, ours);
      const main = program("r := Fb();", "q : LB.Q;");
      expect(run(main, both)).toBe(OURS[ours]![2]);
      expect(run(main, [...both].reverse())).toBe(OURS[ours]![2]);
    });

    it.each([[NAMESPACES], [[...NAMESPACES, "+named_global_lists"]]])(
      "takes LB's enumeration beside a global of LA: %j",
      (features) => {
        const LA = library(
          "LA",
          "VAR_GLOBAL mode : INT := 6; END_VAR FUNCTION Fa : INT Fa := mode; END_FUNCTION\n",
          [],
          features,
        );
        const LB = library(
          "LB",
          `TYPE Mode : (M1, M2); END_TYPE
FUNCTION Fb : INT VAR m : Mode := Mode#M2; END_VAR Fb := Fa(); IF m = Mode.M2 THEN Fb := Fb + 1; END_IF; END_FUNCTION\n`,
          [LA],
          features,
        );
        const deps = LB.chunks.flatMap((c) => c.deps);
        expect(
          deps.filter((d) => d.library === "LA").map((d) => d.name),
        ).toEqual(["FA"]);
        expect(run(program("r := Fb();"), [LA, LB], features)).toBe(7);
        expect(run(program("r := Fb();"), [LB, LA], features)).toBe(7);
      },
    );
  });

  it("refuses an instance for another library's INTERFACE of the name", () => {
    const I = "INTERFACE I METHOD A : INT END_METHOD END_INTERFACE\n";
    const LA = library(
      "LA",
      `${I}FUNCTION_BLOCK Xa IMPLEMENTS I METHOD PUBLIC A : INT A := 3; END_METHOD END_FUNCTION_BLOCK\n`,
    );
    const LB = library(
      "LB",
      `INTERFACE I METHOD A : INT END_METHOD METHOD B : INT END_METHOD END_INTERFACE
FUNCTION Fb : INT VAR_INPUT i : I; END_VAR Fb := i.A(); END_FUNCTION
FUNCTION_BLOCK Bb VAR_INPUT i : I; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Xb IMPLEMENTS I METHOD PUBLIC A : INT A := 8; END_METHOD METHOD PUBLIC B : INT END_METHOD END_FUNCTION_BLOCK\n`,
      [LA],
    );
    const wrong = "Cannot assign Xa to LB.I: Xa does not implement LB.I";
    const call = program("r := Fb(a);", "a : Xa;");
    expect(messages(call, [LA, LB])).toEqual([
      "Argument 'i' of 'Fb' expects LB.I, got Xa: Xa does not implement LB.I",
    ]);
    expect(
      messages(program("b(i := a);", "a : Xa; b : Bb;"), [LA, LB]),
    ).toEqual([wrong]);
    expect(messages(call, [LB, LA])).toEqual([
      "Argument 'i' of 'Fb' expects I, got Xa: Xa does not implement I",
    ]);
    const right = program("r := Fb(b);", "b : Xb; a : Xa;");
    expect(run(right, [LA, LB])).toBe(8);
    expect(run(right, [LB, LA])).toBe(8);
  });

  describe("a dependency changed after its dependent was compiled", () => {
    const changed = (name: string, how = "declares it differently now") =>
      `Library 'LB' was compiled with '${name}' of library 'LA', which ${how}: recompile 'LB'`;
    const constant = (n: number): string =>
      `VAR_GLOBAL CONSTANT K : INT := ${n}; END_VAR\n`;
    const f = (inputs: string): string =>
      `FUNCTION F : INT VAR_INPUT ${inputs} : INT; END_VAR F := a - b; END_FUNCTION\n`;
    const c = (inputs: string): string =>
      `FUNCTION_BLOCK C METHOD PUBLIC F : INT VAR_INPUT ${inputs} : INT; END_VAR F := a - b; END_METHOD END_FUNCTION_BLOCK\n`;
    const g = (body: string, vars = ""): string =>
      `FUNCTION G : INT VAR ${vars} END_VAR ${body} END_FUNCTION\n`;
    const main = program("r := G();");
    /** LB, alone with the `before` of LA and from a group with it. */
    const builds = (before: string, lb: string): StlibArchive[] => [
      library("LB", lb, [library("LA", before)]),
      group({ LA: before, LB: lb })[1]!,
    ];

    it.each<[string, string, string, string, string]>([
      [
        "argument order",
        "F",
        f("a, b"),
        f("b, a"),
        g("G := F(a := 10, b := 3);"),
      ],
      [
        "a METHOD's argument order",
        "C",
        c("a, b"),
        c("b, a"),
        g("G := x.F(a := 10, b := 3);", "x : C;"),
      ],
      [
        "a constant bounding an ARRAY",
        "K",
        constant(3),
        constant(7),
        g("x[K] := K; G := x[K];", "x : ARRAY[0..K] OF INT;"),
      ],
      [
        "a constant as a TYPE's default",
        "K",
        constant(3),
        constant(7),
        `TYPE B : INT := K; END_TYPE\n${g("G := b;", "b : B;")}`,
      ],
      [
        "an input's default",
        "F",
        "FUNCTION F : INT VAR_INPUT a : INT := 4; END_VAR F := a; END_FUNCTION\n",
        "FUNCTION F : INT VAR_INPUT a : INT := 9; END_VAR F := a; END_FUNCTION\n",
        g("G := F();"),
      ],
      [
        "a result type",
        "F",
        "FUNCTION F : INT END_FUNCTION\n",
        "FUNCTION F : LREAL END_FUNCTION\n",
        g("G := LREAL_TO_INT(F() * 2.0);"),
      ],
      [
        "a TYPE's default",
        "A",
        "TYPE A : INT := 4; END_TYPE\n",
        "TYPE A : INT := 9; END_TYPE\n",
        `TYPE S : STRUCT c : A; END_STRUCT; END_TYPE\n${g("G := s.c;", "s : S;")}`,
      ],
      [
        "the bounds of an ARRAY",
        "A",
        "TYPE A : ARRAY[0..2] OF INT; END_TYPE\n",
        "TYPE A : ARRAY[0..5] OF INT; END_TYPE\n",
        g("G := UPPER_BOUND(x, 1);", "x : A;"),
      ],
      [
        "a subrange",
        "R",
        "TYPE R : INT (0..10) := 5; END_TYPE\n",
        "TYPE R : INT (0..100) := 50; END_TYPE\n",
        `TYPE W : STRUCT lim : R; END_STRUCT; END_TYPE\n${g("G := w.lim;", "w : W;")}`,
      ],
      [
        "an enumeration's value in a bound",
        "E",
        "TYPE E : (P1, P2); END_TYPE\n",
        "TYPE E : (P1, PX, P2); END_TYPE\n",
        g("G := UPPER_BOUND(x, 1);", "x : ARRAY[0..E#P2] OF INT;"),
      ],
      [
        "a METHOD more in an INTERFACE",
        "I",
        "INTERFACE I METHOD M : INT END_METHOD END_INTERFACE\n",
        "INTERFACE I METHOD M : INT END_METHOD METHOD N : INT END_METHOD END_INTERFACE\n",
        `FUNCTION_BLOCK X IMPLEMENTS I METHOD PUBLIC M : INT M := 3; END_METHOD END_FUNCTION_BLOCK\n${g("G := x.M();", "x : X;")}`,
      ],
    ])("is an error: %s", (_, name, before, now, lb) => {
      for (const LB of builds(before, lb)) {
        expect(messages(main, [library("LA", before), LB])).toEqual([]);
        expect(messages(main, [library("LA", now), LB])).toEqual([
          changed(name),
        ]);
        const older = { ...LB };
        delete older.uses;
        const accepted = messages(main, [library("LA", now), older]);
        expect(accepted).not.toContain(changed(name));
      }
    });

    it("is an error where a declaration is gone", () => {
      const other = "FUNCTION Z : INT END_FUNCTION\n";
      const before = `FUNCTION F : INT END_FUNCTION\n${other}`;
      for (const LB of builds(before, g("G := F();"))) {
        expect(messages(main, [library("LA", other), LB])).toEqual([
          changed("F", "no longer declares it"),
        ]);
      }
    });

    it.each<[string, string, string, string, number]>([
      [
        "another body",
        "FUNCTION F : INT F := 2; END_FUNCTION\n",
        "(* *)\nFUNCTION F : INT VAR z : LREAL; END_VAR F := 3; END_FUNCTION\n",
        g("G := F();"),
        3,
      ],
      [
        "a constant read when it runs",
        constant(3),
        constant(7),
        g("G := K;"),
        7,
      ],
      [
        "an enumeration's value more",
        "TYPE E : (P1, P2) := P2; END_TYPE\n",
        "TYPE E : (P1, PX, P2) := P2; END_TYPE\n",
        g("G := SEL(e = E#P2, 0, 1);", "e : E;"),
        1,
      ],
      [
        "a STRUCT's field more",
        "TYPE S : STRUCT a : INT := 3; END_STRUCT; END_TYPE\n",
        "TYPE S : STRUCT z : INT; a : INT := 4; END_STRUCT; END_TYPE\n",
        g("t := s; G := t.a;", "s, t : S;"),
        4,
      ],
      [
        "a longer STRING",
        "TYPE T : STRING(3); END_TYPE\n",
        "TYPE T : STRING(10); END_TYPE\n",
        g("s := 'abcdef'; G := LEN(s);", "s : T;"),
        6,
      ],
      [
        "inputs, outputs and a METHOD more",
        "FUNCTION_BLOCK C VAR_INPUT a : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := a; END_FUNCTION_BLOCK\n",
        `FUNCTION_BLOCK C VAR_INPUT a : INT; b : INT := 5; END_VAR VAR_OUTPUT q, o : INT; END_VAR
METHOD PUBLIC M : INT END_METHOD
q := a + b; END_FUNCTION_BLOCK\n`,
        g("x(a := 1); G := x.q;", "x : C;"),
        6,
      ],
      [
        "a declaration not used",
        "FUNCTION F : INT F := 2; END_FUNCTION\nFUNCTION Z : INT END_FUNCTION\n",
        "FUNCTION F : INT F := 2; END_FUNCTION\nFUNCTION Z : LREAL END_FUNCTION\n",
        g("G := F();"),
        2,
      ],
    ])("is none with %s", (_, before, now, lb, value) => {
      for (const LB of builds(before, lb)) {
        expect(run(main, [library("LA", now), LB])).toBe(value);
      }
    });

    it("counts for a library whose constant only a bound reads", () => {
      const lb = "VAR_GLOBAL CONSTANT N : INT := K + 1; END_VAR\n";
      const LA = library("LA", constant(7));
      for (const LB of builds(constant(3), lb)) {
        const reader = program(
          "r := UPPER_BOUND(a, 1);",
          "a : ARRAY[0..N] OF INT;",
        );
        expect(messages(reader, [LA, LB])).toEqual([changed("K")]);
        expect(run(program("r := K;"), [LA, LB])).toBe(7);
      }
    });

    it("is a warning to a library compiled with both", () => {
      const lb = g("G := UPPER_BOUND(x, 1);", "x : ARRAY[0..K] OF INT;");
      const LA = library("LA", constant(7));
      const [LB] = builds(constant(3), lb);
      const LC = compileStlib(
        [
          {
            fileName: "LC.st",
            source: "FUNCTION H : INT H := G(); END_FUNCTION\n",
          },
        ],
        {
          name: "LC",
          version: "1.0.0",
          namespace: "lc",
          dependencies: [LA, LB!],
          features: NAMESPACES,
        },
      );
      expect(LC.errors).toEqual([]);
      expect(LC.warnings?.map((w) => w.message)).toEqual([changed("K")]);
    });

    it("compares what the source says, not what the build made of it", () => {
      const lists = [...NAMESPACES, "+array_of_arrays"];
      const la = `TYPE E : (P1, P2) := P2; H : DINT := 3; AA : ARRAY[0..1] OF ARRAY[0..2] OF E;
S : STRUCT e : E; h : H; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_INPUT s : S; l : ARRAY[0..1] OF INT := [3, 4]; END_VAR F := l[1]; END_FUNCTION\n`;
      const lb = `TYPE H : INT; E : LREAL; END_TYPE
FUNCTION G : INT VAR s : LA.S; a : AA; END_VAR a[1][2] := s.e; G := F(s := s) + LA.F(s := s); END_FUNCTION\n`;
      const [ofGroup, LB] = group({ LA: la, LB: lb }, lists);
      const alone = library("LA", la, [], lists);
      expect(LB!.uses?.map((u) => u.name)).toEqual(["AA", "E", "F", "H", "S"]);
      expect(messages(main, [alone, LB!], lists)).toEqual([]);
      const again = library("LB", lb, [ofGroup!], lists);
      expect(again.uses).toEqual(LB!.uses);
    });
  });
});

describe("the edge of a library block's input", () => {
  const block = (edge: string): string =>
    `FUNCTION_BLOCK B VAR_INPUT x : BOOL ${edge}; END_VAR VAR_OUTPUT n : INT; END_VAR IF x THEN n := n + 1; END_IF END_FUNCTION_BLOCK`;
  const DERIVED =
    "FUNCTION_BLOCK D EXTENDS B VAR_OUTPUT m : INT; END_VAR IF x THEN m := m + 10; END_IF SUPER(); END_FUNCTION_BLOCK";

  it.each([
    ["R_EDGE", "F_EDGE"],
    ["", "R_EDGE"],
    ["R_EDGE", ""],
  ])("from '%s' to '%s' makes a derived block out of date", (before, after) => {
    const derived = library("LB", DERIVED, [library("LA", block(before))]);
    const use = program("d(x := TRUE); r := d.n + d.m;", "d : D;");
    expect(messages(use, [library("LA", block(before)), derived])).toEqual([]);
    expect(messages(use, [library("LA", block(after)), derived])).toEqual([
      expect.stringMatching(/^Library 'LB' was compiled with 'B' .*recompile/),
    ]);
  });
});
