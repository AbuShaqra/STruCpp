// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * no_ltime_timer_presets: IEC 61131-3 overloads TP, TON and TOF on LTIME, the
 * TwinCAT set has them on TIME only.
 */
import * as path from "path";
import { describe, expect, it } from "vitest";
import {
  analyzeTestFile,
  compile,
  compileStlib,
  type CompileOptions,
} from "../../src/index.js";
import { resolveDialect, type ResolvedDialect } from "../../src/dialect.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import {
  TWINCAT_PROFILE,
  TWINCAT_WITHOUT_LIBRARIES,
} from "../support/twincat-profile.js";

type Options = Partial<CompileOptions>;
const libraries = discoverStlibs(path.resolve(__dirname, "../../libs")).filter(
  (l) => l.manifest.name === "iec-standard-fb",
);

const DECLARATIONS = `FUNCTION_BLOCK Der EXTENDS TON
END_FUNCTION_BLOCK
TYPE MyTon : TON; ST_A : STRUCT t : TOF; END_STRUCT; END_TYPE
PROGRAM Main
VAR
  t : TON; m : MyTon; a : ARRAY[0..1] OF TP; s : ST_A; d : Der; k : TOF_TIME;
  p : POINTER TO TON; r : REFERENCE TO TON; lt1 : LTON; l : LTIME; ti : TIME; w : TON;
END_VAR
`;
const messages = (body: string, options: Options): string[] =>
  compile(`${DECLARATIONS}${body}\nEND_PROGRAM\n`, {
    libraries,
    ...options,
  }).errors.map((e) => e.message);
const refusal = (timer: string): string =>
  `The LTIME preset PT of a ${timer} is refused by the feature no_ltime_timer_presets; use an L${timer}, which takes an LTIME, or convert it with LTIME_TO_TIME`;

const OVERLOADED: Array<[string, string]> = [
  ["t(IN := TRUE, PT := LTIME#1s);", "TON"],
  ["t(IN := TRUE, PT := l);", "TON"],
  ["t(PT := TIME_TO_LTIME(T#1s));", "TON"],
  ["t.PT := LTIME#1s;", "TON"],
  ["m(PT := l);", "TON"],
  ["a[1](PT := l);", "TP"],
  ["a[1].PT := l;", "TP"],
  ["s.t.PT := l;", "TOF"],
  ["LD l\nST t.PT", "TON"],
];

describe("no_ltime_timer_presets", () => {
  it.each([
    ...OVERLOADED,
    ["p^.PT := l;", "TON"],
    ["r(PT := l);", "TON"],
    ["d(PT := l);", "TON"],
    ["d.PT := l;", "TON"],
    ["k(PT := l);", "TOF"],
  ] as Array<[string, string]>)(
    "refuses %s in the TwinCAT set",
    (body, timer) => {
      expect(messages(body, TWINCAT_PROFILE)).toEqual([refusal(timer)]);
      expect(messages(body, TWINCAT_WITHOUT_LIBRARIES)).toEqual([
        refusal(timer),
      ]);
    },
  );

  it("refuses one of the profile's TON beside another library's", () => {
    const other = compileStlib(
      [
        {
          source:
            "FUNCTION_BLOCK TON VAR_INPUT PT : LTIME; END_VAR END_FUNCTION_BLOCK",
          fileName: "o.st",
        },
      ],
      { name: "Other", version: "1.0.0", namespace: "other" },
    ).archive;
    const { errors } = compile(
      `PROGRAM Main VAR o : TON; t : Tc2_Standard.TON; l : LTIME; END_VAR
o(PT := l);
t(PT := l);
END_PROGRAM`,
      { ...TWINCAT_PROFILE, libraries: [...libraries, other] },
    );
    expect(errors.map((e) => [e.line, e.message])).toEqual([
      [3, refusal("TON")],
    ]);
  });

  it.each(OVERLOADED)("takes %s without the feature", (body) => {
    for (const options of [
      {},
      { dialect: "iec-3" },
      { ...TWINCAT_PROFILE, features: ["-no_ltime_timer_presets"] },
    ] as Options[]) {
      // The declarations hold vendor forms, which iec-3 names
      const without = messages("t();", options);
      expect(messages(body, options)).toEqual(
        body.startsWith("LD") ? messages("LD l\nST lt1.PT", options) : without,
      );
    }
  });

  it("refuses an initial value", () => {
    const source = `TYPE T_S : STRUCT t : TP := (PT := LTIME#1s); END_STRUCT; END_TYPE
PROGRAM Main VAR t : TON := (PT := LTIME#1s); s : T_S; END_VAR END_PROGRAM`;
    const errors = (options: Options) =>
      compile(source, { libraries, ...options })
        .errors.map((e) => e.message)
        .sort();
    expect(errors(TWINCAT_PROFILE)).toEqual([refusal("TON"), refusal("TP")]);
    expect(errors({})).toEqual([]);
    expect(errors({ dialect: "iec-3" })).toEqual([]);
  });

  it("refuses one in a test file", () => {
    const parsed = (dialect: ResolvedDialect) =>
      parseTestFile(
        "TEST 'a'\nVAR T : TON; L : LTIME; END_VAR\nT(PT := L);\nT.PT := L;\nEND_TEST",
        "t.st",
        dialect,
      ).testFile!;
    const { ast, symbolTables, resolvedLibraries } = compile(
      "FUNCTION_BLOCK F END_FUNCTION_BLOCK",
      { libraries },
    );
    const errors = (features: string[]) => {
      const dialect = resolveDialect({ features });
      return analyzeTestFile(
        parsed(dialect),
        symbolTables!,
        ast,
        dialect,
        undefined,
        resolvedLibraries,
      ).errors.map((e) => e.message);
    };
    expect(errors([])).toEqual([]);
    expect(errors(["+no_ltime_timer_presets"])).toEqual([
      refusal("TON"),
      refusal("TON"),
    ]);
  });

  it("takes a TIME preset, a converted one and an LTIME timer", () => {
    expect(
      messages(
        "t(PT := T#1s); t.PT := ti; w(PT := LTIME_TO_TIME(l)); lt1(PT := l); d(PT := ti); lt1.PT := LTIME#1s;",
        TWINCAT_PROFILE,
      ),
    ).toEqual([]);
  });

  it("refuses the bare PT in the body of a derived timer, not a local of the name", () => {
    const { errors } = compile(
      `FUNCTION_BLOCK T2 EXTENDS TON VAR l : LTIME; END_VAR
METHOD PUBLIC M VAR PT : LTIME; END_VAR PT := l; END_METHOD
METHOD PUBLIC N PT := l; END_METHOD
PT := l; END_FUNCTION_BLOCK
PROGRAM Main VAR f : T2; END_VAR f(); END_PROGRAM`,
      { libraries, ...TWINCAT_PROFILE },
    );
    expect(errors.map((e) => [e.line, e.message]).sort()).toEqual([
      [3, refusal("TON")],
      [4, refusal("TON")],
    ]);
  });
});
