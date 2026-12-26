// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of word_counters: the bundled CTU, CTD and CTUD count in WORD with the
 * feature and in INT without it, however the block is named. A CTU of the
 * sources or another library is left alone, and a library keeps the counters
 * it was compiled with.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib, type CompileOptions } from "../../src/index.js";
import { resolveDialect } from "../../src/dialect.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";
import { TWINCAT_WITHOUT_LIBRARIES } from "../support/twincat-profile.js";

const ROOT = path.resolve(__dirname, "../..");
const bundled = discoverStlibs(path.join(ROOT, "libs")).filter(
  (a) => a.manifest.name !== "oscat-basic",
);
const WORD = TWINCAT_WITHOUT_LIBRARIES;
const INT = { ...TWINCAT_WITHOUT_LIBRARIES, features: ["-word_counters"] };
type Dialect = Partial<CompileOptions>;

const build = (
  source: string,
  dialect: Dialect = WORD,
  libraries: StlibArchive[] = bundled,
) =>
  compile(source, { headerFileName: "generated.hpp", libraries, ...dialect });

const errorsOf = (...args: Parameters<typeof build>): string[] =>
  build(...args).errors.map((e) => e.message);

const library = (
  name: string,
  source: string,
  dialect: Dialect,
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies: bundled,
    ...dialect,
  });
  expect(lib.errors).toEqual([]);
  return lib.archive;
};

const main = (vars: string, body: string, before = ""): string => `${before}
PROGRAM Main
VAR w : ARRAY[0..9] OF DINT; ${vars} END_VAR
${body}
END_PROGRAM
`;

/** Whether a counter's PV holds 40000 (WORD) or -25536 (INT). */
const WRAPPED = 40000 - 65536;

describe("word_counters in the compiler", () => {
  it("is on in the TwinCAT profile only", () => {
    const source = main("c : CTU;", "c(PV := 5);");
    expect(build(source).headerCode).toContain("CTU__WORD");
    for (const dialect of [INT, {}, { dialect: "iec-3" }]) {
      const result = build(source, dialect);
      expect(result.errors).toEqual([]);
      expect(result.headerCode).not.toContain("CTU__WORD");
    }
  });

  it("works without the feature library_namespaces", () => {
    const only = { dialect: "iec-3", features: ["word_counters"] };
    const result = build(main("c : CTU;", "c(PV := 5);"), only);
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("CTU__WORD");
  });

  it("names the block CTU in messages", () => {
    const source = main(
      "c : CTU; d : ctd; i : INT;",
      "c := 5; c(FOO := 1); d.BAR := 2; i := c; c.CV := 1; c := d;",
    );
    const errors = errorsOf(source);
    expect(errors).toHaveLength(6);
    expect(errors).toEqual(errorsOf(source, INT));
    expect(errors.join("\n")).not.toContain("WORD");
  });

  it("tells the INT and the WORD counter apart in one message", () => {
    const old = library(
      "OldLib",
      "FUNCTION_BLOCK Box VAR_OUTPUT c : CTU; END_VAR END_FUNCTION_BLOCK",
      INT,
    );
    const errors = errorsOf(
      main("b : Box; r : REFERENCE TO CTU;", "r REF= b.c;"),
      WORD,
      [...bundled, old],
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/CTU'? \(WORD\)/);
    expect(errors[0]).not.toContain("__WORD");
  });

  it.each([
    [
      "FUNCTION_BLOCK",
      "FUNCTION_BLOCK CTU VAR_INPUT PV : LREAL; END_VAR END_FUNCTION_BLOCK",
    ],
    ["STRUCT", "TYPE CTU : STRUCT PV : LREAL; END_STRUCT END_TYPE"],
  ])("leaves a %s CTU of the sources alone", (_, own) => {
    const result = build(
      main(
        "c : CTU; a : ARRAY[0..1] OF CTU;",
        "c.PV := 1.5; a[1].PV := 2.5;",
        own,
      ),
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).not.toContain("CTU__WORD");
  });

  it.each(["first", "last"])(
    "leaves another library's CTU alone, loaded %s",
    (position) => {
      const other = library(
        "Other",
        "FUNCTION_BLOCK CTU VAR_INPUT PV : LREAL; END_VAR END_FUNCTION_BLOCK",
        WORD,
      );
      const result = build(
        main("c : CTU;", "c.PV := 1.5;"),
        WORD,
        position === "first" ? [other, ...bundled] : [...bundled, other],
      );
      expect(result.errors).toEqual([]);
      expect(result.headerCode).not.toContain("CTU__WORD");
    },
  );

  it("lists WORD values in the debug table", () => {
    const typesOf = (dialect: Dialect): (string | undefined)[] => {
      const { debugMap } = build(
        `${main("c : CTU;", "c();")}
CONFIGURATION Cfg
RESOURCE Res ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION`,
        dialect,
      );
      const leaves = (debugMap?.leaves ?? []) as {
        path: string;
        type: string;
      }[];
      return ["PV", "CV"].map(
        (n) =>
          leaves.find((l) => l.path.toUpperCase().endsWith(`C.${n}`))?.type,
      );
    };
    expect(typesOf(WORD)).toEqual(["WORD", "WORD"]);
    expect(typesOf(INT)).toEqual(["INT", "INT"]);
  });
});

describe.skipIf(!hasGpp)("word_counters at run time", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-word-counters-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** w[0..n-1] after one call of Main. */
  const run = (
    source: string,
    n: number,
    dialect: Dialect = WORD,
    libraries: StlibArchive[] = bundled,
  ): number[] => {
    const result = build(source, dialect, libraries);
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `word_counters_${count++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${n}; i++) std::cout << static_cast<long>(p.W[i]) << " ";
}`,
    })
      .split(/\s+/)
      .map(Number);
  };

  it("holds a preset above 32767 however the block is named", () => {
    const source = main(
      `c : CTU := (PV := 40000); h1 : H; m : MyC; e : Der; d : CTD; q : iec_standard_fb.CTUD;
  a : ARRAY[0..1] OF CTU; p : POINTER TO CTU; r : REFERENCE TO CTU;`,
      `w[0] := c.PV; w[1] := Load(d); w[2] := h1.up.PV;
p := ADR(c); p^.PV := 40000; w[3] := c.PV;
r REF= a[1]; r.PV := 40000; w[4] := a[1].PV;
q(LOAD := TRUE, PV := 40000); w[5] := q.CV;
e(CU := TRUE, PV := 40000); w[6] := e.seen; m.PV := 40000; w[7] := m.PV;
ctu.PV := 40000; w[8] := ctu.PV; h1.list[0].PV := 40000; w[9] := h1.list[0].PV;`,
      `TYPE
  MyC : CTU;
  Arr : ARRAY[0..1] OF CTU;
  H : STRUCT up : CTU := (RESET := FALSE, PV := 40000); list : Arr; END_STRUCT;
END_TYPE
VAR_GLOBAL ctu : CTU; END_VAR
FUNCTION_BLOCK Der EXTENDS CTU
VAR_OUTPUT seen : DINT; END_VAR
SUPER^(CU := CU, RESET := RESET, PV := PV); seen := PV;
END_FUNCTION_BLOCK
FUNCTION Load : DINT
VAR_IN_OUT x : CTD; END_VAR
x(CD := FALSE, LOAD := TRUE, PV := 40000); Load := x.CV;
END_FUNCTION`,
    );
    expect(run(source, 10)).toEqual(Array(10).fill(40000));
  });

  const LIMITS = main(
    "u : CTU; d : CTD; ud : CTUD; i : DINT;",
    `FOR i := 1 TO 70000 DO
  u(CU := TRUE, PV := TOP); u(CU := FALSE);
END_FOR
w[0] := u.CV; w[1] := BOOL_TO_DINT(u.Q);
u(PV := 0); w[2] := u.CV; u(R := TRUE); w[3] := u.CV;
d(LD := TRUE, PV := 1); w[4] := d.CV; w[5] := BOOL_TO_DINT(d.Q);
d(LD := FALSE); FOR i := 1 TO 3 DO d(CD := TRUE); d(CD := FALSE); END_FOR
w[6] := d.CV; w[7] := BOOL_TO_DINT(d.Q);
ud(LD := TRUE, PV := TOP); ud(LD := FALSE); FOR i := 1 TO 3 DO ud(CU := TRUE); ud(CU := FALSE); END_FOR
w[8] := ud.CV; ud(R := TRUE); ud(R := FALSE); ud(CD := TRUE); w[9] := ud.CV;`,
  );

  it("stops at the end of the type and at 0 without wrapping, in both types", () => {
    const at = (top: number): number[] => [top, 1, top, 0, 1, 0, 0, 1, top, 0];
    expect(run(LIMITS.replaceAll("TOP", "65535"), 10)).toEqual(at(65535));
    for (const dialect of [INT, { dialect: "iec-3" }]) {
      expect(run(LIMITS.replaceAll("TOP", "32767"), 10, dialect)).toEqual(
        at(32767),
      );
    }
  });

  it("counts on past PV, in both types", () => {
    const source = main(
      "u : CTU; ud : CTUD; i : DINT;",
      `FOR i := 1 TO 5 DO
  u(CU := TRUE, PV := 2); u(CU := FALSE); ud(CU := TRUE, PV := 2); ud(CU := FALSE);
END_FOR
w[0] := u.CV; w[1] := BOOL_TO_DINT(u.Q); w[2] := ud.CV; w[3] := BOOL_TO_DINT(ud.QU);`,
    );
    for (const dialect of [WORD, INT, { dialect: "iec-3" }]) {
      expect(run(source, 4, dialect)).toEqual([5, 1, 5, 1]);
    }
  });

  it("reaches the bundled block past a CTU of the sources", () => {
    const own =
      "FUNCTION_BLOCK CTU VAR_INPUT PV : DINT := 7; END_VAR END_FUNCTION_BLOCK";
    const source = main(
      "c : CTU; b : iec_standard_fb.CTU;",
      "b.PV := 40000; w[0] := c.PV; w[1] := b.PV;",
      own,
    );
    expect(run(source, 2)).toEqual([7, 40000]);
  });

  const LIB = (
    n: string,
  ): string => `TYPE ST${n} : STRUCT c : CTU; END_STRUCT END_TYPE
FUNCTION_BLOCK Box${n}
VAR_INPUT n : DINT; END_VAR
VAR_OUTPUT c : CTU; r : DINT; END_VAR
c(PV := DINT_TO_${n}(n)); r := c.PV;
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der${n} EXTENDS CTU
END_FUNCTION_BLOCK`;

  it.each([
    ["with", WORD, 40000],
    ["without", INT, WRAPPED],
  ])(
    "keeps each library's counters in a program compiled %s it",
    (_, dialect, own) => {
      const libs = [
        ...bundled,
        library("IntLib", LIB("INT"), INT),
        library("WordLib", LIB("WORD"), WORD),
      ];
      const source = main(
        `bi : BoxINT; bw : BoxWORD; di : DerINT; dw : DerWORD; si : STINT; sw : STWORD; c : CTU; n : DINT := 40000;`,
        `bi(n := n); bw(n := n); w[0] := bi.r; w[1] := bw.r; w[2] := bi.c.PV; w[3] := bw.c.PV;
di.PV := DINT_TO_INT(n); dw.PV := DINT_TO_WORD(n); w[4] := di.PV; w[5] := dw.PV;
si.c.PV := DINT_TO_INT(n); sw.c.PV := DINT_TO_WORD(n); w[6] := si.c.PV; w[7] := sw.c.PV;
c.PV := DINT_TO_${own > 0 ? "WORD" : "INT"}(n); w[8] := c.PV;`,
      );
      expect(run(source, 9, dialect, libs)).toEqual([
        WRAPPED,
        40000,
        WRAPPED,
        40000,
        WRAPPED,
        40000,
        WRAPPED,
        40000,
        own,
      ]);
    },
  );

  it("holds in test files", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: main("c : CTU;", "c(PV := 40000);"),
      testST: `TEST 'word'
VAR m : Main; c : CTU; d : iec_standard_fb.CTD; a : ARRAY[0..1] OF CTU; END_VAR
m(); ASSERT_EQ(m.c.PV, WORD#40000);
c(RESET := FALSE, PV := 40000); ASSERT_EQ(c.PV, WORD#40000);
d(LOAD := TRUE, PV := 65535); ASSERT_EQ(d.CV, WORD#65535);
a[1].PV := 50000; ASSERT_EQ(a[1].PV, WORD#50000);
END_TEST`,
      compileOptions: { ...WORD, libraries: bundled },
      isTestBuild: true,
      testFeatures: [
        ...resolveDialect(WORD, WORD.dialectIO.readFile).features,
      ].map((f) => `+${f}`),
      passSourceAst: true,
    });
    expect(stdout).toContain("PASS");
    expect(exitCode).toBe(0);
  });
});
