// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The debug table and string_default_80: a STRING or WSTRING of another
 * length than 254 (the plain one under the feature, an explicit STRING(n)
 * scalar or ARRAY element) is a leaf of its own length (`maxLength`,
 * LEAF_FLAG_SIZED_STRING), never registered as 254 characters, with no
 * warning. The feature reached through a dialect profile behaves as the
 * --feature form. A library compiled with the feature has its array elements
 * and STRUCT fields at 80 too.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";

const SRC = `TYPE ST_D : STRUCT s : STRING; w : WSTRING; END_STRUCT; END_TYPE
TYPE T_AS : ARRAY[0..1] OF STRING; END_TYPE
PROGRAM Main
VAR s : STRING := 'hi'; w : WSTRING := "wide"; st : ST_D; arr : ARRAY[0..1] OF STRING;
  tas : T_AS; e : ARRAY[0..1] OF STRING(10); k : STRING(254); END_VAR
s := 'a';
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

const PROFILE: DialectProfile = {
  id: "vendor80",
  name: "vendor80",
  extends: "iec-3",
  features: ["string_default_80"],
  semantics: {},
};

function debug(opts: Partial<CompileOptions>): {
  leaves: string[];
  skipped: string[];
} {
  const r = compile(SRC, { headerFileName: "generated.hpp", ...opts });
  expect(r.errors).toEqual([]);
  return {
    leaves: (r.debugMap?.leaves ?? []).map(
      (l) =>
        `${l.path} ${l.type} ${l.size}${l.maxLength !== undefined ? ` n=${l.maxLength}` : ""}`,
    ),
    skipped: r.warnings
      .map((w) => w.message)
      .filter((m) => m.includes("not debuggable")),
  };
}

describe("debug table and STRING lengths", () => {
  for (const [label, opts] of [
    ["--feature", { features: ["+string_default_80"] }],
    ["a dialect profile", { dialect: PROFILE }],
  ] as const) {
    it(`lists every 80-character string at its length, array elements included (${label})`, () => {
      const d = debug(opts);
      expect(d.leaves).toEqual([
        "I.S STRING 127 n=80",
        "I.W WSTRING 253 n=80",
        "I.ST.S STRING 127 n=80",
        "I.ST.W WSTRING 253 n=80",
        "I.ARR[0] STRING 127 n=80",
        "I.ARR[1] STRING 127 n=80",
        "I.TAS[0] STRING 127 n=80",
        "I.TAS[1] STRING 127 n=80",
        "I.E[0] STRING 127 n=10",
        "I.E[1] STRING 127 n=10",
        "I.K STRING 127",
      ]);
      expect(d.skipped).toEqual([]);
    });
  }

  it("without the feature registers the plain strings and STRING(10) elements", () => {
    const d = debug({});
    expect(d.leaves).toEqual([
      "I.S STRING 127",
      "I.W WSTRING 253",
      "I.ST.S STRING 127",
      "I.ST.W WSTRING 253",
      "I.ARR[0] STRING 127",
      "I.ARR[1] STRING 127",
      "I.TAS[0] STRING 127",
      "I.TAS[1] STRING 127",
      "I.E[0] STRING 127 n=10",
      "I.E[1] STRING 127 n=10",
      "I.K STRING 127",
    ]);
    expect(d.skipped).toEqual([]);
  });

  it("lists every element of a large ARRAY OF STRING(80)", () => {
    const r = compile(
      `PROGRAM Main
VAR big : ARRAY[0..1999] OF STRING; END_VAR
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`,
      { headerFileName: "generated.hpp", features: ["+string_default_80"] },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.warnings
        .map((w) => w.message)
        .filter((m) => m.includes("not debuggable")),
    ).toEqual([]);
    const leaves = r.debugMap?.leaves ?? [];
    expect(leaves).toHaveLength(2000);
    expect(leaves[1999]).toMatchObject({ path: "I.BIG[1999]", maxLength: 80 });
  });

  for (const [label, opts] of [
    ["with the feature", { features: ["+string_default_80"] }],
    ["without it", {}],
  ] as const) {
    it(`lists the array elements and STRUCT fields of a library compiled with the feature at 80 (${label})`, () => {
      const lib = compileStlib(
        [
          {
            source: `TYPE LT : STRUCT s : STRING; n : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_Lib80
VAR_INPUT si : STRING; ai : ARRAY[0..1] OF STRING; st : LT; END_VAR
END_FUNCTION_BLOCK
`,
            fileName: "l.st",
          },
        ],
        {
          name: "l80",
          version: "1.0.0",
          namespace: "l80",
          features: ["+string_default_80"],
        },
      );
      expect(lib.errors).toEqual([]);
      const archive = loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
      const r = compile(
        `PROGRAM Main
VAR lfb80 : FB_Lib80; lt : LT; END_VAR
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`,
        { headerFileName: "generated.hpp", libraries: [archive], ...opts },
      );
      expect(r.errors).toEqual([]);
      expect(
        (r.debugMap?.leaves ?? []).map((l) => [l.path, l.maxLength]),
      ).toEqual([
        ["I.LFB80.SI", 80],
        ["I.LFB80.AI[0]", 80],
        ["I.LFB80.AI[1]", 80],
        ["I.LFB80.ST.S", 80],
        ["I.LFB80.ST.N", undefined],
        ["I.LT.S", 80],
        ["I.LT.N", undefined],
      ]);
      expect(
        r.warnings
          .map((w) => w.message)
          .filter((m) => m.includes("not debuggable")),
      ).toEqual([]);
    });
  }
});
