// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A PROPERTY read runs code as a call does: an index or argument that reads
 * one runs once, and in the order the source gives.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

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
const SETS = {
  default: undefined,
  twincat,
  "iec-3": [],
} as const;
type SetName = keyof typeof SETS;
const ALL = ["default", "twincat", "iec-3"] as const;
/** The sets that take a PROPERTY. */
const OOP = ["default", "twincat"] as const;

/** P and M count from 0; F holds a WORD behind a PROPERTY. */
const BLOCKS = `FUNCTION_BLOCK C VAR n : INT := -1; END_VAR
PROPERTY PUBLIC P : INT GET n := n + 1; P := n; END_GET END_PROPERTY
PROPERTY PUBLIC PS : CS GET n := n + 1; PS.i := n; END_GET END_PROPERTY
METHOD PUBLIC M : INT n := n + 1; M := n; END_METHOD
END_FUNCTION_BLOCK
TYPE CS : STRUCT i : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK F VAR v : WORD; END_VAR VAR_OUTPUT w : WORD; END_VAR
PROPERTY PUBLIC PW : WORD GET PW := v; END_GET SET v := PW; END_SET END_PROPERTY
METHOD PUBLIC MV VAR_OUTPUT q : INT; END_VAR q := 7; END_METHOD
METHOD PUBLIC MV2 VAR_INPUT i : INT; END_VAR VAR_OUTPUT q, r : INT; END_VAR q := i; r := 2; END_METHOD
END_FUNCTION_BLOCK
`;

vi.setConfig({ testTimeout: 120_000 });

describe.skipIf(!hasGpp)("built with g++", () => {
  let dir: string;
  let pch: string;
  let count = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-evaluation-"));
    pch = createPCH(dir);
  }, 60_000);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** The variables `names` of Main after one cycle. */
  const values = (
    source: string,
    names: readonly string[],
    set: SetName,
    libraries: StlibArchive[] = [],
    instance = "strucpp::Program_MAIN m;",
  ): string => {
    const features = SETS[set];
    const r = compile(source, {
      ...(features !== undefined ? { features: [...features] } : {}),
      ...(libraries.length > 0 ? { libraries } : {}),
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

  /**
   * Main with `variables` run once for each of `steps`, whose digits follow:
   * each step ends with the values of its expressions, in DINTs.
   */
  const steps = (
    declarations: string,
    variables: string,
    list: ReadonlyArray<readonly [step: string, ...shown: string[]]>,
    set: SetName,
    libraries: StlibArchive[] = [],
  ): string[] => {
    const names = list.flatMap(([, ...shown], i) =>
      shown.map((_, k) => `r${i}_${k}`),
    );
    const out = values(
      `${declarations}PROGRAM Main
VAR ${names.join(", ")} : DINT; ${list.map((_, i) => variables.replace(/@/g, String(i))).join("\n")} END_VAR
${list.map(([step, ...shown], i) => `${step}\n${shown.map((e, k) => `r${i}_${k} := ${e};`).join(" ")}`.replace(/@/g, String(i))).join("\n")}
END_PROGRAM
`,
      names,
      set,
      libraries,
    ).split(" ");
    return list.map(([, ...shown]) => out.splice(0, shown.length).join(" "));
  };

  it.each(ALL)("runs IN1 of a typed time function first: %s", (set) => {
    const list = [
      "TIME_TO_DINT(SUB_TIME(T(c@), T(c@)))",
      "TIME_TO_DINT(MUL_TIME(T(c@), c@))",
      "TIME_TO_DINT(DIV_TIME(T(c@), N(c@)))",
      "TIME_TO_DINT(ADD_TIME(T(c@), INT_TO_TIME(c@)))",
      "TIME_TO_DINT(SUB_TOD_TOD(O(c@), O(c@)) + T#5s)",
      "TIME_TO_DINT(SUB_TOD_TIME(O(c@), INT_TO_TIME(c@)) - TOD#0:0:0)",
      "TIME_TO_DINT(SUB_DT_DT(X(c@), X(c@)) + T#5s)",
      "TIME_TO_DINT(SUB_DATE_DATE(Y(c@), Y(c@)) + T#3d)",
    ];
    expect(
      steps(
        `FUNCTION N : INT VAR_IN_OUT c : INT; END_VAR c := c + 1; N := c; END_FUNCTION
FUNCTION T : TIME VAR_IN_OUT c : INT; END_VAR c := c + 1; T := INT_TO_TIME(c * 1000); END_FUNCTION
FUNCTION O : TOD VAR_IN_OUT c : INT; END_VAR c := c + 1; O := TOD#0:0:0 + INT_TO_TIME(c * 1000); END_FUNCTION
FUNCTION X : DT VAR_IN_OUT c : INT; END_VAR c := c + 1; X := DT#2020-1-1-0:0:0 + INT_TO_TIME(c * 1000); END_FUNCTION
FUNCTION Y : DATE VAR_IN_OUT c : INT; END_VAR c := c + 1; IF c = 1 THEN Y := D#2020-1-1; ELSE Y := D#2020-1-2; END_IF END_FUNCTION
`,
        "c@ : INT;",
        list.map((e) => ["", e] as const),
        set,
      ),
    ).toEqual([
      "-1000",
      "1000",
      "500",
      "1001",
      "4000",
      "999",
      "4000",
      "172800000",
    ]);
  });

  it.each(OOP)("reaches a bit through a PROPERTY once: %s", (set) => {
    const list = (["P", "PS.i", "M()"] as const).flatMap((ix) => [
      [
        `a@[1].PW := 16#10; a@[c@.${ix}].PW.3 := TRUE;`,
        "a@[0].PW",
        "a@[1].PW",
        "c@.n1()",
      ] as const,
      [
        `s@[1].w := 16#10; s@[c@.${ix}].w.3 := TRUE;`,
        "s@[0].w",
        "s@[1].w",
        "c@.n1()",
      ] as const,
      [
        `s@[1].f.PW := 16#10; s@[c@.${ix}].f.PW.3 := TRUE;`,
        "s@[0].f.PW",
        "s@[1].f.PW",
        "c@.n1()",
      ] as const,
    ]);
    const blocks = BLOCKS.replace(
      "METHOD PUBLIC M :",
      "METHOD PUBLIC n1 : INT n1 := n; END_METHOD\nMETHOD PUBLIC M :",
    );
    const one = ["8 16 0", "8 16 0", "8 16 0"];
    expect(
      steps(
        `${blocks}TYPE S : STRUCT w : WORD; f : F; END_STRUCT END_TYPE\n`,
        "a@ : ARRAY[0..5] OF F; s@ : ARRAY[0..5] OF S; c@ : C;",
        list,
        set,
      ),
    ).toEqual([...one, ...one, ...one]);
  });

  it.each(OOP)("copies two in/outs of unlike elements apart: %s", (set) => {
    const list = (["P", "PS.i", "M()"] as const).flatMap((ix) =>
      [
        `z@ := F2(x := a@[c@.${ix}], y := a@[c@.${ix}]);`,
        `b@(x := a@[c@.${ix}], y := a@[c@.${ix}]);`,
        `b@.M2(x := a@[c@.${ix}], y := a@[c@.${ix}]);`,
        `FV(x := a@[c@.${ix}], y := a@[c@.${ix}]);`,
        `F2(x := s@[c@.${ix}].i, y := s@[c@.${ix}].i); a@[0] := s@[0].i; a@[1] := s@[1].i;`,
      ].map((step) => [step, "a@[0]", "a@[1]", "a@[2]"] as const),
    );
    expect(
      steps(
        `${BLOCKS}TYPE S : STRUCT i : INT; END_STRUCT END_TYPE
FUNCTION F2 : INT VAR_IN_OUT x, y : DINT; END_VAR x := 1; y := 2; END_FUNCTION
FUNCTION FV VAR_IN_OUT x, y : DINT; END_VAR x := 1; y := 2; END_FUNCTION
FUNCTION_BLOCK B2 VAR_IN_OUT x, y : DINT; END_VAR
METHOD PUBLIC M2 VAR_IN_OUT x, y : DINT; END_VAR x := 1; y := 2; END_METHOD
x := 1; y := 2; END_FUNCTION_BLOCK
`,
        "a@ : ARRAY[0..5] OF INT; s@ : ARRAY[0..5] OF S; c@ : C; z@ : INT; b@ : B2;",
        list,
        set,
      ),
    ).toEqual(Array(15).fill("1 2 0"));
  });

  it.each(OOP)("gives the output of a METHOD without a result: %s", (set) => {
    expect(
      steps(
        BLOCKS,
        "b@ : ARRAY[0..5] OF INT := [6(3)]; c@ : C; f@ : ARRAY[0..5] OF F; z@ : INT;",
        [
          ["z@ := f@[5].MV(q => b@[c@.P]);", "z@", "b@[0]", "b@[1]", "c@.M()"],
          [
            "z@ := f@[5].MV(q => b@[c@.M()]);",
            "z@",
            "b@[0]",
            "b@[1]",
            "c@.M()",
          ],
          [
            "z@ := f@[c@.P].MV(q => b@[c@.P]);",
            "z@",
            "b@[0]",
            "b@[1]",
            "c@.M()",
          ],
          [
            "z@ := f@[c@.M()].MV(q => b@[c@.M()]);",
            "z@",
            "b@[0]",
            "b@[1]",
            "c@.M()",
          ],
          ["z@ := f@[5].MV(b@[c@.P]);", "z@", "b@[0]", "b@[1]", "c@.M()"],
          [
            "z@ := f@[5].MV2(5, b@[1], r => b@[0]);",
            "z@",
            "b@[0]",
            "b@[1]",
            "c@.M()",
          ],
          [
            "z@ := f@[5].MV2(r => b@[c@.P], q => b@[c@.P], i := 5);",
            "z@",
            "b@[0]",
            "b@[1]",
            "c@.M()",
          ],
        ],
        set,
      ),
    ).toEqual([
      "7 7 3 1",
      "7 7 3 1",
      "7 3 7 2",
      "7 3 7 2",
      "7 7 3 1",
      "5 2 5 0",
      "5 2 5 2",
    ]);
  });

  it.each(ALL)("runs METHODs as indices from left to right: %s", (set) => {
    const property =
      set === "iec-3" ? BLOCKS.replace(/^PROPERTY.*\n/gm, "") : BLOCKS;
    expect(
      steps(
        `${property}FUNCTION O2 : INT VAR_INPUT i : INT; END_VAR VAR_OUTPUT q : INT; END_VAR q := 9; O2 := i; END_FUNCTION
FUNCTION_BLOCK E EXTENDS C
VAR a, b : ARRAY[0..5, 0..5] OF INT; w : ARRAY[0..5, 0..5] OF WORD; END_VAR
METHOD PUBLIC Own : DINT a[M(), M()] := 1; b[THIS.M(), SUPER.M()] := 1;
Own := a[0, 1] * 10 + b[2, 3]; END_METHOD
END_FUNCTION_BLOCK
`,
        "a@ : ARRAY[0..5, 0..5] OF INT; w@ : ARRAY[0..5, 0..5] OF WORD; c@ : C; e@ : E; g@ : ARRAY[0..5] OF INT := [0, 5, 6, 7, 8, 9]; h@ : ARRAY[0..5] OF DINT;",
        [
          ["a@[c@.M(), c@.M()] := 1;", "a@[0, 1]", "a@[1, 0]"],
          ["w@[c@.M(), c@.M()].0 := TRUE;", "w@[0, 1]", "w@[1, 0]"],
          ["a@[c@.M(), c@.M() + 1] := 1;", "a@[0, 2]", "a@[1, 1]"],
          ["a@[0, 1] := 4; a@[1, 0] := 5;", "a@[c@.M(), c@.M()]"],
          ["", "e@.Own()"],
          [
            "g@[c@.M()] := O2(g@[c@.M()], q => h@[c@.M()]);",
            "g@[0]",
            "g@[1]",
            "g@[2]",
            "h@[0]",
            "h@[1]",
            "h@[2]",
          ],
        ],
        set,
      ),
    ).toEqual(["1 0", "1 0", "1 0", "4", "11", "0 5 0 0 9 0"]);
  });

  /** A library of `source`; without `effects`, as an older compiler wrote it. */
  const library = (source: string, effects: boolean): StlibArchive => {
    const lib = compileStlib([{ source, fileName: "lib.st" }], {
      name: "lib",
      version: "1.0.0",
      namespace: "lib",
    });
    expect(lib.errors).toEqual([]);
    const archive = JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
    for (const fb of archive.manifest.functionBlocks) {
      for (const p of fb.properties ?? []) {
        if (p.get === true) expect(p.getEffects).toBeDefined();
        if (effects) continue;
        delete p.getEffects;
        delete p.setEffects;
      }
    }
    return archive;
  };

  it.each([
    ["default", true],
    ["twincat", true],
    ["default", false],
  ] as const)(
    "orders the getters of a library block: %s, effects recorded: %s",
    (set, effects) => {
      const list = (["c@.P", "d@.P", "e@.c.P", "c@.M()"] as const).flatMap(
        (p) =>
          [
            [`r@ := U(${p}, ${p});`, "r@"],
            [`b@ := ${p} < ${p};`, "BOOL_TO_DINT(b@)"],
            [`a@[${p}, ${p}] := 1;`, "a@[0, 1] - a@[1, 0]"],
            [`r@ := ${p} - ${p} * 10;`, "r@"],
          ] as const,
      );
      expect(
        steps(
          `FUNCTION U : INT VAR_INPUT a, b : INT; END_VAR U := a - b; END_FUNCTION
FUNCTION_BLOCK D EXTENDS C END_FUNCTION_BLOCK
FUNCTION_BLOCK E VAR_OUTPUT c : C; END_VAR END_FUNCTION_BLOCK
`,
          "c@ : C; d@ : D; e@ : E; a@ : ARRAY[0..5, 0..5] OF INT; b@ : BOOL; r@ : INT;",
          list,
          set,
          [
            library(
              `FUNCTION_BLOCK C VAR n : INT; END_VAR
PROPERTY PUBLIC P : INT GET P := n; n := n + 1; END_GET END_PROPERTY
METHOD PUBLIC M : INT M := n; n := n + 1; END_METHOD
END_FUNCTION_BLOCK
`,
              effects,
            ),
          ],
        ),
      ).toEqual(Array(4).fill(["-1", "1", "1", "-10"]).flat());
    },
  );

  it("starts a VAR_INST at a member or PROPERTY of a global block", () => {
    expect(
      values(
        `VAR_GLOBAL gc : C; ga : ARRAY[0..1] OF INT := [3, 4]; gi : INT := 9; END_VAR
VAR_GLOBAL CONSTANT K : INT := 2; END_VAR
TYPE S : STRUCT i, j : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK C VAR_OUTPUT n : INT := 5; END_VAR
PROPERTY PUBLIC P : INT GET P := n * 2; END_GET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK B VAR m : INT := 8; END_VAR
METHOD PUBLIC M : DINT
VAR_INST a : INT := gc.n + 1; b : INT := gc.P; c : INT := ga[1]; d : ARRAY[0..1] OF INT := [gc.n, 7];
e : S := (i := gc.n, j := K); f : POINTER TO INT := ADR(gi); g : INT := m + a; h : INT := K; END_VAR
M := ((a * 100 + b) * 10 + c) * 10 + f^;
M := M * 100 + d[0] * 10 + d[1];
IF e.i <> 5 OR e.j <> 2 OR g <> 14 OR h <> 2 THEN M := -1; END_IF
a := a + 1;
END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR b : B; r, q : DINT; END_VAR r := b.M(); q := b.M() - r; END_PROGRAM
`,
        ["r", "q"],
        "twincat",
      ),
    ).toBe("6104957 1000000");
  });

  it.each(ALL)(
    "reaches a bit of a CONFIGURATION global's element once: %s",
    (set) => {
      const list = [
        "aw[N(c)].3 := TRUE;",
        "s[N(c)].w.3 := TRUE; aw[0] := s[0].w; aw[1] := 16 + s[1].w;",
        "r := O(EN := TRUE, ENO => aw[N(c)].3);",
        "b(q => aw[N(c)].3);",
        "a2[N(c), c].3 := TRUE; aw[0] := a2[0, 1]; aw[1] := 16 + a2[1, 0];",
        "a2[c, N(c)].3 := TRUE; aw[0] := a2[0, 0]; aw[1] := 16 + a2[1, 0];",
      ];
      for (const step of list) {
        expect(
          values(
            `TYPE S : STRUCT w : WORD; END_STRUCT END_TYPE
FUNCTION N : INT VAR_IN_OUT c : INT; END_VAR N := c; c := c + 1; END_FUNCTION
FUNCTION O : INT O := 1; END_FUNCTION
FUNCTION_BLOCK B VAR_OUTPUT q : BOOL := TRUE; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR_EXTERNAL aw : ARRAY[0..5] OF WORD; s : ARRAY[0..5] OF S; a2 : ARRAY[0..5, 0..5] OF WORD; END_VAR
VAR c, r : INT; b : B; w0, w1 : WORD; END_VAR
aw[1] := 16#10;
${step}
w0 := aw[0]; w1 := aw[1];
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL aw : ARRAY[0..5] OF WORD; s : ARRAY[0..5] OF S; a2 : ARRAY[0..5, 0..5] OF WORD; END_VAR
RESOURCE Res ON PLC TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH T : Main; END_RESOURCE
END_CONFIGURATION
`,
            ["c", "w0", "w1"],
            set,
            [],
            "strucpp::Configuration_CFG cfg; auto& m = cfg.P1;",
          ),
          step,
        ).toBe("1 8 16");
      }
    },
  );

  it("computes the index of a chained assignment in a TEST once", () => {
    const chain = (n: string): string => `x := a[N(${n})] := y := 4;
ASSERT_EQ(x, 4); ASSERT_EQ(y, 4); ASSERT_EQ(a[0], 4); ASSERT_EQ(${n}, 0);
`;
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `FUNCTION N : INT VAR_IN_OUT c : INT; END_VAR c := c + 1; N := c; END_FUNCTION
PROGRAM Main VAR v : INT; END_VAR v := 1; END_PROGRAM
`,
      testST: `SETUP
VAR a : ARRAY[0..5] OF INT; c : INT := -1; x, y : INT; END_VAR
x := a[N(c)] := y := 4;
END_SETUP
TEARDOWN
c := -1; x := a[N(c)] := y := 5;
ASSERT_EQ(x, 5); ASSERT_EQ(c, 0);
END_TEARDOWN
TEST 'chain in SETUP'
ASSERT_EQ(x, 4); ASSERT_EQ(y, 4); ASSERT_EQ(c, 0);
END_TEST
TEST 'chain'
VAR d : INT := -1; END_VAR
a[0] := 0; x := 1; y := 2;
${chain("d")}END_TEST
`,
    });
    expect(stdout).toContain("2 passed");
    expect(exitCode).toBe(0);
  });
});
