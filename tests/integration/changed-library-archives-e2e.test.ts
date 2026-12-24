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
    expect(messages(call, [LA, LB])).toEqual([wrong]);
    expect(
      messages(program("b(i := a);", "a : Xa; b : Bb;"), [LA, LB]),
    ).toEqual([wrong]);
    expect(messages(call, [LB, LA])).toEqual([
      "Cannot assign Xa to I: Xa does not implement I",
    ]);
    const right = program("r := Fb(b);", "b : Xb; a : Xa;");
    expect(run(right, [LA, LB])).toBe(8);
    expect(run(right, [LB, LA])).toBe(8);
  });
});
