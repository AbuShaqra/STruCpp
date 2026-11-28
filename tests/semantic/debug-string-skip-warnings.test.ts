// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * STRINGs of another length than the dispatch's 254 (a default of 80, a
 * written STRING(n)) are debug leaves of that length (LEAF_FLAG_SIZED_STRING),
 * in arrays, STRUCTs and library types alike, with no "not debuggable"
 * warning; the collapse of element skips into one warning per member.
 */
import { describe, it, expect } from "vitest";
import type { DebugLeaf } from "../../src/backend/debug-table-gen.js";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { collapseElementSkips } from "../../src/backend/debug-table-gen.js";

const CONFIG = `CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

/** The leaves of `source`, by path, and the "not debuggable" warnings. */
function leavesOf(
  source: string,
  opts: Partial<CompileOptions>,
): { leaves: Map<string, DebugLeaf>; skipped: string[] } {
  const r = compile(source + CONFIG, {
    headerFileName: "generated.hpp",
    ...opts,
  });
  expect(r.errors).toEqual([]);
  return {
    leaves: new Map((r.debugMap?.leaves ?? []).map((l) => [l.path, l])),
    skipped: r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("not debuggable")),
  };
}

describe("debug table: STRINGs of another length are sized leaves", () => {
  it("lists STRUCT fields of a STRING(80) in arrays as leaves of that length", () => {
    const { leaves, skipped: warned } = leavesOf(
      `TYPE ST_S : STRUCT a : STRING; b : STRING; n : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR arr : ARRAY[0..2] OF ST_S; m : ARRAY[0..1, 0..1] OF ST_S; one : ST_S; END_VAR
END_PROGRAM
`,
      { features: ["+string_default_80"] },
    );
    expect(warned).toEqual([]);
    for (const p of ["I.ARR[2].A", "I.M[1][0].B", "I.ONE.A"]) {
      expect(leaves.get(p)).toMatchObject({ type: "STRING", maxLength: 80 });
    }
    expect(leaves.get("I.ONE.N")?.maxLength).toBeUndefined();
  });

  it("keeps one element's warning as it is, and separates different reasons", () => {
    expect(
      collapseElementSkips([
        { path: "I.A[0].S", reason: "r1" },
        { path: "I.B[0].S", reason: "r1" },
        { path: "I.B[1].S", reason: "r1" },
        { path: "I.B[2].S", reason: "r2" },
      ]),
    ).toEqual([
      { path: "I.A[0].S", reason: "r1" },
      { path: "I.B[*].S", reason: "r1" },
      { path: "I.B[2].S", reason: "r2" },
    ]);
  });
});

describe("debug table: a library's STRING members", () => {
  const lib = compileStlib(
    [
      {
        source: `TYPE ST_L : STRUCT s : STRING; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_L
VAR_INPUT s : STRING; arr : ARRAY[0..1] OF STRING; END_VAR
VAR_OUTPUT rec : ST_L; END_VAR
END_FUNCTION_BLOCK
`,
        fileName: "l.st",
      },
    ],
    {
      name: "l",
      version: "1.0.0",
      namespace: "l",
      features: ["+string_default_80"],
    },
  );
  const libraries = [loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)))];

  it("lists a library's STRING(80) members as leaves of that length", () => {
    const { leaves, skipped: warned } = leavesOf(
      `PROGRAM Main
VAR fb : FB_L; rec : ST_L; s : STRING; END_VAR
END_PROGRAM
`,
      { features: ["+string_default_80"], libraries },
    );
    expect(warned).toEqual([]);
    for (const p of ["I.FB.S", "I.FB.ARR[1]", "I.FB.REC.S", "I.REC.S", "I.S"]) {
      expect(leaves.get(p)).toMatchObject({ type: "STRING", maxLength: 80 });
    }
  });
});

describe("debug table: a library's STRING members of a written length", () => {
  for (const [mode, features] of [
    ["254", []],
    ["string_default_80", ["+string_default_80"]],
  ] as const) {
    it(`lists a library FB output and STRUCT field STRING(20) as leaves of that length (${mode})`, () => {
      const lib = compileStlib(
        [
          {
            source: `TYPE ST_L : STRUCT s : STRING(20); END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_L
VAR_OUTPUT o : STRING(20); e : STRING(254); END_VAR
END_FUNCTION_BLOCK
`,
            fileName: "l.st",
          },
        ],
        {
          name: "l",
          version: "1.0.0",
          namespace: "l",
          features: [...features],
        },
      );
      expect(lib.errors).toEqual([]);
      const r = compile(
        `PROGRAM Main
VAR fb : FB_L; rec : ST_L; END_VAR
END_PROGRAM
` + CONFIG,
        {
          headerFileName: "generated.hpp",
          features: [...features],
          libraries: [
            loadStlibArchive(JSON.parse(JSON.stringify(lib.archive))),
          ],
        },
      );
      expect(r.errors).toEqual([]);
      expect(
        (r.debugMap?.leaves ?? []).map((l) => [l.path, l.maxLength]),
      ).toEqual([
        ["I.FB.O", 20],
        ["I.FB.E", undefined],
        ["I.REC.S", 20],
      ]);
      expect(
        r.warnings
          .map((w) => w.message)
          .filter((m) => m.includes("not debuggable")),
      ).toEqual([]);
    });
  }
});
