// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: members reached through an alias of a block or STRUCT, dates computed
 * in a STRUCT field's default, texts converted to BOOL, and CASE labels of
 * enumeration values past 2^53.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBS_DIR = path.resolve(__dirname, "../../libs");
const standard = discoverStlibs(LIBS_DIR).filter(
  (l) => l.manifest.name === "iec-standard-fb",
);

type Options = NonNullable<Parameters<typeof compile>[1]>;

let tempDir: string;
let pchPath: string;
let builds = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-aliased-members-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The INT `n` of PROGRAM Main after one scan. */
function result(source: string, options: Options = {}): number {
  const r = compile(source, {
    headerFileName: "generated.hpp",
    libraries: standard,
    ...options,
  });
  expect(r.errors).toEqual([]);
  return Number(
    compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `aliased_members_${builds++}`,
      mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout << (int)p.N;
}
`,
    }).trim(),
  );
}

describe.skipIf(!hasGpp)("a member reached through an alias", () => {
  /** `s : S` beside `sa : ARRAY OF S` renames the PROGRAM's s, not a block's S. */
  const hidingName = "s : S; sa : ARRAY[0..1] OF S;";

  it("of a library block keeps its name", () => {
    expect(
      result(`TYPE
  D : RS; D2 : D; S : STRUCT t : RS; END_STRUCT;
  H : STRUCT d : D2; k : ARRAY[0..1] OF D2; END_STRUCT;
END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF D; h1 : H; i, n : INT; b : BOOL; ${hidingName} END_VAR
i := 1;
a[i].S := TRUE; a[i](Q1 => b); IF b THEN n := n + 1; END_IF
h1.d.S := TRUE; IF h1.d.S THEN n := n + 10; END_IF
h1.k[i](S := TRUE); IF h1.k[1].Q1 THEN n := n + 100; END_IF
END_PROGRAM`),
    ).toBe(111);
  });

  it("of a block derived from a library block, in a METHOD", () => {
    expect(
      result(`TYPE DB : B; S : STRUCT t : RS; END_STRUCT; END_TYPE
FUNCTION_BLOCK B EXTENDS RS END_FUNCTION_BLOCK
FUNCTION_BLOCK F
VAR a : ARRAY[0..1] OF DB; ${hidingName} END_VAR
METHOD PUBLIC M : INT
a[1].S := TRUE;
IF a[1].S AND NOT a[0].S THEN M := 5; END_IF
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR f1 : F; n : INT; END_VAR n := f1.M(); END_PROGRAM`),
    ).toBe(5);
  });

  it("of a library's block and STRUCT, with aliases of both units", () => {
    const lib = compileStlib(
      [
        {
          fileName: "l.st",
          source: `FUNCTION_BLOCK LF VAR_INPUT s : INT; END_VAR END_FUNCTION_BLOCK
TYPE LS : STRUCT s : INT; END_STRUCT; LA : LF; LSA : LS; END_TYPE`,
        },
      ],
      { name: "l1", version: "1.0.0", namespace: "l1" },
    );
    expect(lib.errors).toEqual([]);
    expect(
      result(
        `TYPE S : STRUCT t : LF; END_STRUCT; DA : LA; DS : LS; END_TYPE
PROGRAM Main
VAR
  a : ARRAY[0..1] OF LA; b : ARRAY[0..1] OF DA; c : ARRAY[0..1] OF DS;
  e : ARRAY[0..1] OF LSA; n : INT; ${hidingName}
END_VAR
a[1].s := 1; b[1].s := 20; c[1].s := 300; e[1].s := 4000;
n := a[1].s + b[1].s + c[1].s + e[1].s;
END_PROGRAM`,
        { libraries: [lib.archive] },
      ),
    ).toBe(4321);
  });

  it("hidden by a METHOD of a derived block is the base's", () => {
    expect(
      result(`TYPE DB : B1; END_TYPE
FUNCTION_BLOCK B0 VAR_INPUT v : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK B1 EXTENDS B0 METHOD PUBLIC v : INT v := 7; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR a : ARRAY[0..1] OF DB; n : INT; END_VAR
a[1].v := 3; n := a[1].v;
END_PROGRAM`),
    ).toBe(3);
  });
});

const twincat = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features;

const messages = (source: string, options: Options = {}) => {
  const r = compile(source, { libraries: standard, ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((e) => e.message),
  };
};

describe("a STRUCT field's default that reads another field", () => {
  const FIELDS = `x : DATE := D#2024-01-01; ld : LDATE := LDATE#2024-01-01;
    dt1 : DT := DT#2024-01-01-10:00:00; td : TOD := TOD#1:00:00;
    t : TIME := T#1h; lt : LTIME := LTIME#1h; i : INT := 3; d : DINT := 70000;
    r : LREAL := 1.5; s : STRING(5) := 'ab'; ws : WSTRING(5) := "ab";
    e : EN := g2; a : ARRAY[0..1] OF DATE := [D#2024-01-01];`;
  const TYPES = "EN : (g1, g2);";
  const field = (type: string, value: string): string =>
    `TYPE ${TYPES} S1 : STRUCT ${FIELDS} y : ${type} := ${value}; END_STRUCT; END_TYPE
PROGRAM Main VAR s1 : S1; END_VAR END_PROGRAM`;
  const statement = (type: string, value: string): string =>
    `TYPE ${TYPES} END_TYPE PROGRAM Main VAR ${FIELDS} y : ${type}; END_VAR y := ${value}; END_PROGRAM`;

  it.skipIf(!hasGpp).each([
    ["default", {}],
    ["TwinCAT", { features: twincat }],
  ] as Array<[string, Options]>)("computes as a statement (%s)", (_, set) => {
    const cases: Array<[string, string]> = [
      ["DATE", "x + T#1d"],
      ["DATE", "x - T#1d"],
      ["DATE", "a[0] + T#1d"],
      ["TIME", "x - D#2023-12-31"],
      ["DT", "dt1 + t"],
      ["TOD", "td + t"],
      ["TIME", "td - TOD#0:30:00"],
      ["LTIME", "lt + t"],
      ["LDATE", "ld + LTIME#1d"],
      ["TIME", "t * i"],
      ["TIME", "t * 1.5"],
      ["INT", "e"],
      ["DINT", "d * i"],
    ];
    expect(
      result(
        `TYPE ${TYPES} S1 : STRUCT ${FIELDS}
${cases.map(([type, value], k) => `y${k} : ${type} := ${value};`).join("\n")}
END_STRUCT; END_TYPE
PROGRAM Main
VAR n : INT; s1 : S1; ${FIELDS}
${cases.map(([type], k) => `v${k} : ${type};`).join("\n")}
END_VAR
${cases
  .map(
    ([, value], k) =>
      `v${k} := ${value}; IF s1.y${k} = v${k} THEN n := n + 1; END_IF`,
  )
  .join("\n")}
END_PROGRAM`,
        set,
      ),
    ).toBe(cases.length);
  });

  it.skipIf(!hasGpp)("reads one declared later", () => {
    expect(
      result(`TYPE S1 : STRUCT y : DATE := x + T#1d; x : DATE := D#2024-01-01; END_STRUCT; END_TYPE
PROGRAM Main VAR s1 : S1; n : INT; END_VAR
IF s1.y = D#2024-01-02 THEN n := 1; END_IF
END_PROGRAM`),
    ).toBe(1);
  });

  it.each([
    ["DATE", "x + 5"],
    ["DATE", "x + x"],
    ["TIME", "t + 5"],
    ["TIME", "t + x"],
    ["STRING(5)", "ws"],
    ["BOOL", "s = ws"],
  ])("%s := %s is refused as in a statement", (type, value) => {
    const refused = messages(statement(type, value)).errors;
    expect(refused).toHaveLength(1);
    expect(messages(field(type, value)).errors).toEqual(refused);
  });

  it.each([
    ["INT", "d"],
    ["INT", "r"],
    ["SINT", "i + 1"],
  ])("%s := %s warns as in a statement", (type, value) => {
    const warned = messages(statement(type, value));
    expect(warned.errors).toEqual([]);
    expect(warned.warnings).toHaveLength(1);
    expect(messages(field(type, value))).toEqual(warned);
  });

  it("stays an error under iec-3, which wants a constant", () => {
    expect(
      messages(field("DATE", "x + T#1d"), { dialect: "iec-3" }).errors,
    ).toEqual([
      expect.stringContaining("'x' is a field of the STRUCT, not a constant"),
    ]);
  });

  it.skipIf(!hasGpp)(
    "has the type of the field, not of a global constant of the name, in the TwinCAT set",
    () => {
      expect(
        result(
          `VAR_GLOBAL CONSTANT k : TIME := T#1s; END_VAR
TYPE S1 : STRUCT k : INT := 2; t : TIME := T#1s * k; END_STRUCT; END_TYPE
PROGRAM Main VAR s1 : S1; n : INT; END_VAR
IF s1.t = T#2s THEN n := 1; END_IF
END_PROGRAM`,
          { features: twincat },
        ),
      ).toBe(1);
    },
  );
});

describe.skipIf(!hasGpp)("a text converted to BOOL", () => {
  const TRUE_TEXTS = ["TRUE", "true", "True", "1"];
  const FALSE_TEXTS = [
    ...["Tomorrow", "T", "t", "10", "1x", "TRUE1", "TRU", "", "FALSE", "0"],
    ...["BOOL#1", "tru\u00e5", "TRUE "],
  ];
  const texts = [...TRUE_TEXTS, ...FALSE_TEXTS];

  it("is TRUE where the whole text is TRUE or 1", () => {
    const convert = (call: string, type: string, quote: string): string =>
      texts
        .map(
          (t, k) => `s := ${quote}${t}${quote}; ${type} := s;
IF ${call}(${type}) <> ${k < TRUE_TEXTS.length ? "TRUE" : "FALSE"} THEN n := n + 1; END_IF
IF ${call}(${quote}${t}${quote}) <> ${k < TRUE_TEXTS.length ? "TRUE" : "FALSE"} THEN n := n + 100; END_IF`,
        )
        .join("\n")
        .replace(/\bs := /g, `${type}0 := `)
        .replace(/:= s;/g, `:= ${type}0;`);
    expect(
      result(`PROGRAM Main
VAR n : INT; a, a0 : STRING(12); w, w0 : WSTRING(12); END_VAR
${convert("STRING_TO_BOOL", "a", "'")}
${convert("TO_BOOL", "a", "'")}
${convert("WSTRING_TO_BOOL", "w", '"')}
END_PROGRAM`),
    ).toBe(0);
  });

  it("in a constant, an initial value and a STRUCT field's default", () => {
    expect(
      result(`VAR_GLOBAL CONSTANT k : BOOL := STRING_TO_BOOL('Tomorrow'); END_VAR
TYPE S1 : STRUCT a : BOOL := STRING_TO_BOOL('10'); b : BOOL := TO_BOOL('true'); END_STRUCT; END_TYPE
PROGRAM Main
VAR CONSTANT c : BOOL := TO_BOOL('tx'); END_VAR
VAR s1 : S1; v : BOOL := STRING_TO_BOOL('1'); n : INT; END_VAR
IF k OR c OR s1.a THEN n := 10; END_IF
IF s1.b AND v THEN n := n + 1; END_IF
END_PROGRAM`),
    ).toBe(1);
  });
});

describe("enumeration values and CASE labels past 2^53", () => {
  const DECLARED = `VAR_GLOBAL CONSTANT k1 : LINT := 9007199254740992; k2 : LINT := 9007199254740993; END_VAR
TYPE
  EB : LINT (a := 9007199254740992, b, c := 9007199254740993);
  EU : ULINT (u1 := 18446744073709551614, u2);
END_TYPE`;
  const program = (type: string, labels: string): string =>
    `${DECLARED}
PROGRAM Main VAR v : ${type}; n : INT; END_VAR
CASE v OF ${labels} END_CASE;
END_PROGRAM`;
  const overlaps = (label: string): string =>
    `CASE label ${label} overlaps an earlier label; only the first that matches runs`;

  it.each([
    ["EB", "a: n := 1; b: n := 2;"],
    ["EB", "EB.b: n := 1; EB.a: n := 2;"],
    ["EU", "u1: n := 1; u2: n := 2;"],
    ["LINT", "k1: n := 1; k2: n := 2;"],
    ["LINT", "k1: n := 1; 9007199254740993: n := 2;"],
    ["LINT", "9007199254740992: n := 1; 9007199254740993: n := 2;"],
    ["LINT", "-9007199254740993: n := 1; -9007199254740992: n := 2;"],
    ["ULINT", "18446744073709551614: n := 1; 18446744073709551615: n := 2;"],
    [
      "LINT",
      "9007199254740990..9007199254740992: n := 1; 9007199254740993: n := 2;",
    ],
  ])("%s: %s differ", (type, labels) => {
    const none = { errors: [], warnings: [] };
    expect(messages(program(type, labels))).toEqual(none);
    expect(messages(program(type, labels), { strict: true })).toEqual(none);
  });

  it.each([
    ["EB", "b: n := 1; c: n := 2;", "C"],
    ["EB", "a..b: n := 1; c: n := 2;", "C"],
    ["LINT", "k2: n := 1; 9007199254740993: n := 2;", "9007199254740993"],
  ])("%s: %s share a value", (type, labels, label) => {
    expect(messages(program(type, labels)).warnings).toEqual([overlaps(label)]);
    expect(messages(program(type, labels), { strict: true }).errors).toEqual([
      `Duplicate CASE label ${label}`,
    ]);
  });

  it("a strict enumeration takes its own value only", () => {
    const store = (value: string): string[] =>
      messages(
        `{attribute 'strict'} TYPE E : (a := 9007199254740992) LINT; END_TYPE
PROGRAM Main VAR v : E; END_VAR v := ${value}; END_PROGRAM`,
        { features: twincat },
      ).errors;
    expect(store("9007199254740992")).toEqual([]);
    expect(store("9007199254740993")).toEqual([
      "Cannot store 9007199254740993 in E: with {attribute 'strict'} an enumeration takes its own values only",
    ]);
  });

  it.skipIf(!hasGpp)("run the branch of their value", () => {
    expect(
      result(`${DECLARED}
PROGRAM Main VAR v : EB := b; l : LINT := 9007199254740993; n : INT; END_VAR
CASE v OF a: n := 1; b: n := 2; END_CASE;
CASE l OF k1: n := n + 10; k2: n := n + 20; END_CASE;
END_PROGRAM`),
    ).toBe(22);
  });
});
