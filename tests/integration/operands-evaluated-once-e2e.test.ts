// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Terms of an address sum, indices and getters run once each and from left to
 * right, whatever C++ would do with them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;
/** The feature sets by name; `default` leaves the option out. */
const SETS = { default: undefined, twincat, "iec-3": [] } as const;
type SetName = keyof typeof SETS;

const COUNT = `FUNCTION N : INT VAR_IN_OUT c : INT; END_VAR c := c + 1; N := c; END_FUNCTION
`;

const COUNTER = `FUNCTION_BLOCK C VAR n : INT; END_VAR
METHOD PUBLIC M : INT M := n; n := n + 1; END_METHOD
METHOD PUBLIC Peek : INT Peek := n; END_METHOD
PROPERTY P : INT GET P := n; n := n + 1; END_GET END_PROPERTY
PROPERTY Q : INT GET Q := n; END_GET SET n := Q; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;
/** The one place of `a` that is not 0, as two digits, then `a` cleared. */
const FIND = `r := 99; FOR i := 0 TO 5 DO FOR j := 0 TO 5 DO
IF a[i, j] <> 0 THEN r := i * 10 + j; a[i, j] := 0; END_IF END_FOR END_FOR`;

describe.skipIf(!hasGpp)("operands evaluated once and in order", () => {
  let dir: string;
  let pch: string;
  let count = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-evaluated-once-"));
    pch = createPCH(dir);
  }, 60_000);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** The variables `names` of the PROGRAM Main after one cycle; `instance` declares it as `m`. */
  const values = (
    source: string,
    names: readonly string[],
    set: SetName,
    libraries: StlibArchive[] = [],
    instance = "strucpp::Program_MAIN m;",
  ): string => {
    const features = SETS[set];
    const r = compile(source, {
      libraries,
      ...(features !== undefined ? { features: [...features] } : {}),
    });
    expect(r.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `t${count++}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  ${instance}
  m.run();
  ${names.map((n) => `std::cout << +m.${n.toUpperCase()}.get() << " ";`).join("\n  ")}
}
`,
    }).trim();
  };

  describe("the terms of an address sum", () => {
    /** Each statement's `r` and `c`, all in one program. */
    const results = (cases: readonly string[], set: SetName): string[] => {
      const lines = cases.map(
        (body, i) => `c := 0; r := 0; ${body} r${i} := r; c${i} := c;`,
      );
      const names = cases.flatMap((_, i) => [`r${i}`, `c${i}`]);
      const out = values(
        `${COUNT}PROGRAM Main
VAR c : INT; r : DINT; x : LREAL; ${names.map((n) => `${n} : DINT;`).join(" ")}
  a : ARRAY[0..9] OF BYTE := [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  p, q, s : POINTER TO BYTE; ap : ARRAY[0..3] OF POINTER TO BYTE; END_VAR
p := ADR(a[3]); q := ADR(a[1]); ap[1] := ADR(a[5]);
${lines.join("\n")}
END_PROGRAM
`,
        names,
        set,
      ).split(" ");
      return cases.map((_, i) => `${out[2 * i]} ${out[2 * i + 1]}`);
    };
    const CASES: ReadonlyArray<readonly [string, string]> = [
      ["r := ADD(ADR(a), N(c)) - ADR(a) + c * 10;", "11 1"],
      ["r := (ADR(a) + N(c)) - ADR(a) + c * 10;", "11 1"],
      ["r := ADR(a) + c * 10 + N(c) - ADR(a);", "1 1"],
      ["r := (p + N(c)) - (q + c * 3);", "0 1"],
      ["r := (ADR(a) + (N(c) + c)) - ADR(a);", "2 1"],
      ["r := ADR(a) + N(c) * 10 - ADR(a) - N(c);", "8 2"],
      ["r := (ADR(a[4]) - ADR(a) + N(c)) * 10 + c;", "51 1"],
      ["r := ap[N(c)] - q + c;", "5 1"],
      ["s := ADR(a) + N(c) + c; r := s^;", "2 1"],
      ["r := a[(p - q) + N(c) + c];", "4 1"],
      ["x := (p - q) + 0.5 + N(c) + c; r := LREAL_TO_DINT(x * 10.0);", "45 1"],
      ["IF ADR(a) + N(c) = ADR(a) + c THEN r := 7; END_IF", "7 1"],
      ["WHILE (p + N(c)) - q + c < 10 DO r := r + 1; END_WHILE", "3 4"],
    ];

    it.each(["default", "twincat"] as const)("in the %s set", (set) => {
      expect(
        results(
          CASES.map(([body]) => body),
          set,
        ),
      ).toEqual(CASES.map(([, expected]) => expected));
    });
  });

  it("counts a FOR by the code of a character and the raw value of a long time", () => {
    const loops = (["v", "s1.u"] as const).flatMap((target, i) =>
      ["c TO 230", "225 TO c", "1 TO 500 BY c", "t TO 68", "64 TO t"].map(
        (header, j) =>
          `n := 0; FOR ${target} := ${header} DO n := n + 1; END_FOR r${i}${j} := n;`,
      ),
    );
    const names = [0, 1].flatMap((i) =>
      [0, 1, 2, 3, 4].map((j) => `r${i}${j}`),
    );
    expect(
      values(
        `TYPE S : STRUCT u : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR s1 : S; v, n : INT; c : CHAR := CHAR#'ä'; t : LTIME := LTIME#66NS; ${names.join(", ")} : INT; END_VAR
${loops.join("\n")}
END_PROGRAM
`,
        names,
        "twincat",
      ),
    ).toBe("3 4 3 3 3 3 4 3 3 3");
  });

  /** Where each statement writes, each with counters of its own at 0. */
  const places = (
    statements: readonly string[],
    before: string,
    declared: string,
    set: SetName,
    libraries: StlibArchive[] = [],
  ): string[] => {
    const names = statements.map((_, i) => `r${i}`);
    return values(
      `${before}PROGRAM Main
VAR a : ARRAY[0..5, 0..5] OF INT; b : ARRAY[0..5] OF INT; i, j, r : INT; ${names.join(", ")} : INT;
${statements.map((_, i) => declared.replace(/#/g, String(i))).join("\n")} END_VAR
${statements.map((s, i) => `${s.replace(/#/g, String(i))} ${FIND} r${i} := r;`).join("\n")}
END_PROGRAM
`,
      names,
      set,
      libraries,
    ).split(" ");
  };

  it.each(["default", "twincat", "iec-3"] as const)(
    "runs METHODs as indices as written in the %s set",
    (set) => {
      const cases = [
        ["a[c#.M(), c#.M()] := 1;", "1"],
        ["a[c#.M(), c#.M()].0 := TRUE;", "1"],
        ["a[c#.M(), c#.Peek()] := 1;", "1"],
        ["a[c#.Peek(), c#.M()] := 1;", "0"],
        ["a[c#.M(), c#.Q] := 1;", "1"],
        ["a[c#.M(), c#.M()] := c#.M() + 1;", "12"],
        ["a[c#.P, c#.P] := c#.P + 1;", "12"],
        ["a[f#[1].M(), f#[1].M()] := 1;", "1"],
      ] as const;
      expect(
        places(
          cases.map(([statement]) => statement),
          COUNTER,
          "c# : C; f# : ARRAY[0..2] OF C;",
          set,
        ),
      ).toEqual(cases.map(([, place]) => place));
    },
  );

  it("runs the METHODs and PROPERTYs of the own block as written", () => {
    const run = (statement: string): string =>
      `n := 0; ${statement} ${FIND} out := out * 100 + r;`;
    expect(
      values(
        `${COUNT}FUNCTION_BLOCK B
VAR n, i, j, r : INT; a : ARRAY[0..5, 0..5] OF INT; END_VAR
VAR_OUTPUT out : LINT; END_VAR
METHOD PUBLIC M : INT M := n; n := n + 1; END_METHOD
METHOD PUBLIC Peek : INT Peek := n; END_METHOD
PROPERTY P : INT GET P := n; END_GET END_PROPERTY
out := 1;
${["a[M(), M()] := 1;", "a[M(), P] := 1;", "a[P, M()] := 1;", "a[N(n), Peek()] := 1;", "a[N(n), P] := 1;"].map(run).join("\n")}
END_FUNCTION_BLOCK
PROGRAM Main VAR b : B; r : LINT; END_VAR b(out => r); END_PROGRAM
`,
        ["r"],
        "default",
      ),
    ).toBe("10101001111");
  });

  it("runs the index of an output as it runs one with a PROPERTY", () => {
    const run = (index: string): string =>
      values(
        `${COUNTER}FUNCTION O2 : INT VAR_INPUT a : INT; END_VAR VAR_OUTPUT q : INT; END_VAR O2 := a; q := 7; END_FUNCTION
PROGRAM Main
VAR c : C; g : ARRAY[0..5] OF INT := [10, 11, 12, 13, 14, 15]; h : ARRAY[0..5] OF DINT; h1 : DINT; g2 : INT; END_VAR
g[${index}] := O2(g[${index}], q => h[${index}]); h1 := h[1]; g2 := g[2];
END_PROGRAM
`,
        ["h1", "g2"],
        "default",
      );
    expect(run("c.M()")).toBe("7 10");
    expect(run("c.P")).toBe("7 10");
  });

  describe("the getters of a library's block", () => {
    const library = (): StlibArchive => {
      const { archive, errors } = compileStlib(
        [{ source: COUNTER, fileName: "c.st" }],
        { name: "CountLib", version: "1.0.0", namespace: "CountLib" },
      );
      expect(errors).toEqual([]);
      return archive;
    };
    const CASES = [
      ["a[c#.P, c#.P] := 1;", "1"],
      ["a[c#.P, c#.Q] := 1;", "1"],
      ["a[d#.P, d#.P] := 1;", "1"],
      ["a[0, U(c#.P, c#.P)] := 1;", "1"],
      ["a[0, SEL(c#.P < c#.P, 4, 1)] := 1;", "1"],
    ] as const;
    const run = (archive: StlibArchive, set: SetName): string[] =>
      places(
        CASES.map(([statement]) => statement),
        `FUNCTION U : INT VAR_INPUT a, b : INT; END_VAR U := a * 10 + b; END_FUNCTION
FUNCTION_BLOCK D EXTENDS C END_FUNCTION_BLOCK
`,
        "c# : C; d# : D;",
        set,
        [archive],
      );
    const expected = CASES.map(([, place]) => place);

    it("have their effects in the archive", () => {
      const [p, q] = library().manifest.functionBlocks[0]!.properties!;
      expect(p).toMatchObject({ name: "P", getEffects: { instance: true } });
      expect(p!.setEffects).toBeUndefined();
      expect(q!.getEffects?.instance).toBeUndefined();
      expect(q).toMatchObject({ name: "Q", setEffects: { instance: true } });
    });

    it.each(["default", "twincat"] as const)(
      "run as written in the %s set",
      (set) => {
        expect(run(library(), set)).toEqual(expected);
      },
    );

    it("of an archive without their effects run as written too", () => {
      const older = structuredClone(library());
      for (const p of older.manifest.functionBlocks[0]!.properties!) {
        delete p.getEffects;
        delete p.setEffects;
      }
      expect(run(older, "default")).toEqual(expected);
    });
  });

  it("starts a VAR_INST from a member of a global block", () => {
    const inst: ReadonlyArray<readonly [string, string, string]> = [
      ["INT := gc.n + 1", "k", "6"],
      ["INT := gc.P", "k", "15"],
      ["INT := gc.M()", "k", "5"],
      ["INT := gi", "k", "4"],
      ["INT := KC", "k", "9"],
      ["INT := own + 1", "k", "4"],
      ["S := (x := gc.n, y := gi)", "k.x * 10 + k.y", "54"],
      ["ARRAY[0..1] OF INT := [gc.n, gi]", "k[0] * 10 + k[1]", "54"],
      ["SR := gc.n", "k", "5"],
      ["E := E.e2", "TO_INT(k)", "2"],
      ["POINTER TO INT := ADR(gi)", "k^", "4"],
    ];
    const names = inst.map((_, i) => `r${i}`);
    expect(
      values(
        `TYPE E : (e0, e1, e2); S : STRUCT x : INT; y : INT; END_STRUCT SR : INT(0..20); END_TYPE
VAR_GLOBAL gc : G; gi : INT := 4; END_VAR
VAR_GLOBAL CONSTANT KC : INT := 9; END_VAR
FUNCTION_BLOCK G VAR n : INT := 5; END_VAR
METHOD PUBLIC M : INT M := n; END_METHOD
PROPERTY P : INT GET P := n + 10; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK B VAR own : INT := 3; END_VAR
${inst.map(([decl, read], i) => `METHOD PUBLIC M${i} : INT VAR_INST k : ${decl}; END_VAR M${i} := ${read}; END_METHOD`).join("\n")}
END_FUNCTION_BLOCK
PROGRAM Main VAR b : B; ${names.join(", ")} : INT; END_VAR
${names.map((n, i) => `${n} := b.M${i}();`).join("\n")}
END_PROGRAM
`,
        names,
        "twincat",
      ),
    ).toBe(inst.map(([, , value]) => value).join(" "));
  });

  describe("the index of an element of a CONFIGURATION's global", () => {
    const run = (set: SetName, cxxFlags: string[] = []): string => {
      const refs = set === "twincat" ? "r : REFERENCE TO WORD;" : "";
      const GLOBALS =
        "aw : ARRAY[0..5] OF WORD; s : ARRAY[0..5] OF S; t : ARRAY[0..5, 0..5] OF WORD;";
      const cases = [
        ["aw[N(c)].3 := TRUE;", "aw[1]", "aw[2]"],
        ["s[N(c)].w.3 := TRUE;", "s[1].w", "s[2].w"],
        ["n := ADD(EN := TRUE, 1, 2, ENO => aw[N(c)].4);", "aw[1]", "aw[2]"],
        ["q(o => aw[N(c)].5);", "aw[1]", "aw[2]"],
        ["t[N(c), N(c)].1 := TRUE;", "t[1, 2]", "t[2, 1]"],
        ...(set === "twincat"
          ? [
              [
                "s[1].r REF= x1; s[2].r REF= x2; s[N(c)].r.3 := TRUE;",
                "x1",
                "x2",
              ],
            ]
          : []),
      ];
      const names = cases.flatMap((_, i) => [`c${i}`, `u${i}`, `v${i}`]);
      const features = SETS[set];
      const r = compile(
        `${COUNT}TYPE S : STRUCT w : WORD; ${refs} END_STRUCT END_TYPE
FUNCTION_BLOCK Q VAR_OUTPUT o : BOOL; END_VAR o := TRUE; END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL ${GLOBALS} END_VAR
VAR c : INT; n : DINT; q : Q; x1, x2 : WORD; ${names.map((n) => `${n} : WORD;`).join(" ")} END_VAR
aw[2] := 16#100;
${cases.map(([body, u, v], i) => `c := 0; ${body} c${i} := INT_TO_WORD(c); u${i} := ${u}; v${i} := ${v};`).join("\n")}
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL ${GLOBALS} END_VAR
RESOURCE Res ON PLC TASK T1(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH T1 : Main; END_RESOURCE
END_CONFIGURATION
`,
        features !== undefined ? { features: [...features] } : {},
      );
      expect(r.errors).toEqual([]);
      return compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `t${count++}`,
        extraFlags: cxxFlags,
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Configuration_CFG c;
  auto& m = *static_cast<strucpp::Program_MAIN*>(c.get_resources()[0].tasks[0].programs[0]);
  m.run();
  ${names.map((n) => `std::cout << +m.${n.toUpperCase()}.get() << " ";`).join("\n  ")}
}
`,
      });
    };
    const EXPECTED = "1 8 256 1 8 0 1 24 256 1 56 256 2 2 0";

    it.each(["default", "iec-3"] as const)(
      "runs once where a bit is stored, in the %s set",
      (set) => {
        expect(run(set)).toBe(EXPECTED);
      },
    );

    it("runs once through a REFERENCE TO member, and with tasks as threads", () => {
      expect(run("twincat")).toBe(`${EXPECTED} 1 8 0`);
      expect(run("twincat", ["-DSTRUCPP_THREADED", "-pthread"])).toBe(
        `${EXPECTED} 1 8 0`,
      );
    });
  });
});
