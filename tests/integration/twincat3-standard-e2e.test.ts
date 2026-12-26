// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of the library `twincat3-standard`, which the profile `twincat3` loads:
 * its results, and which declaration a name means beside the bundled blocks,
 * the vendor's own library, other libraries and archives built before it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileLibraries,
  compileStlib,
  type CompileOptions,
} from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";
import {
  TWINCAT_PROFILE,
  TWINCAT_WITHOUT_LIBRARIES,
} from "../support/twincat-profile.js";

const ROOT = path.resolve(__dirname, "../..");
const bundled = discoverStlibs(path.join(ROOT, "libs")).filter(
  (a) => a.manifest.name !== "oscat-basic",
);

const build = (
  source: string,
  libraries: StlibArchive[] = [],
  dialect: Partial<CompileOptions> = TWINCAT_PROFILE,
) =>
  compile(source, {
    headerFileName: "generated.hpp",
    libraries: [...bundled, ...libraries],
    ...dialect,
  });

const messages = (r: {
  errors: Array<{ message: string }>;
  warnings?: Array<{ message: string }>;
}): string[] => [...r.errors, ...(r.warnings ?? [])].map((e) => e.message);

const library = (
  name: string,
  source: string,
  dialect: Partial<Parameters<typeof compileStlib>[1]> = TWINCAT_PROFILE,
  expected: readonly string[] = [],
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    dependencies: bundled,
    ...dialect,
  });
  expect(
    messages(lib).filter((m) => !expected.some((e) => m.includes(e))),
  ).toEqual([]);
  return JSON.parse(JSON.stringify(lib.archive)) as StlibArchive;
};

/** An archive built before the profile loaded the library. */
const oldLibrary = (source: string): StlibArchive =>
  library("OldLib", source, TWINCAT_WITHOUT_LIBRARIES);

const main = (vars: string, body: string): string =>
  `PROGRAM Main VAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("the names of twincat3-standard", () => {
  it.each([
    "TON",
    "SR",
    "CTU",
    "F_TRIG",
    "Tc2_Standard.TON",
    "tc2_standard.CTU",
  ])("%s means its block, without a warning", (type) => {
    const result = build(main(`b : ${type};`, "b();"));
    expect(messages(result)).toEqual([]);
    expect(result.headerCode).not.toMatch(/CTU__WORD|IEC_STANDARD_FB/);
  });

  it("are found by the names of the bundled library too", () => {
    const vars = "a : iec_standard_fb.TON; b : TON; c : iec_standard_fb.SEMA;";
    expect(messages(build(main(vars, "a := b; c();")))).toEqual([]);
  });

  it.each([
    ["LEN(IN := 'abc')", "no parameter named 'IN'"],
    ["LEN()", "'LEN' is missing required input: STR"],
    ['LEN("abc")', "WSTRING"],
    [
      "LEN(CONCAT('a', 'b', 'c'))",
      "Too many arguments: 'CONCAT' has 2 parameters",
    ],
  ])("refuse %s, which the standard function would take", (call, named) => {
    const errors = messages(build(main("i : INT;", `i := ${call};`)));
    expect(errors.join("\n")).toContain(named);
    const without = build(
      main("i : INT;", `i := ${call};`),
      [],
      TWINCAT_WITHOUT_LIBRARIES,
    );
    if (call !== "LEN()") expect(messages(without)).toEqual([]);
  });

  it("are not those of iec-3", () => {
    const iec = { dialect: "iec-3" };
    const errors = messages(
      build(
        main("c : CTU; i : INT;", 'c(RESET := TRUE); i := WLEN("ab");'),
        [],
        iec,
      ),
    ).join("\n");
    expect(errors).toContain("RESET");
    expect(errors).toContain("WLEN");
    const own = build(main("c : CTU;", "c(R := TRUE, PV := 3);"), [], iec);
    expect(messages(own)).toEqual([]);
  });

  it("give way to a declaration of the program", () => {
    const own =
      "FUNCTION LEN : LREAL VAR_INPUT a : LREAL; END_VAR LEN := a; END_FUNCTION\n" +
      "FUNCTION_BLOCK SR VAR_INPUT mine : LREAL; END_VAR END_FUNCTION_BLOCK\n";
    const use = main("s : SR; x : LREAL;", "s(mine := 1.5); x := LEN(2.5);");
    expect(messages(build(own + use))).toEqual([]);
  });

  it("give way to the vendor's own library, without a warning", () => {
    const vendor = library(
      "Tc2_Standard",
      "FUNCTION_BLOCK SR VAR_INPUT theirs : LREAL; END_VAR END_FUNCTION_BLOCK",
    );
    for (const type of ["SR", "Tc2_Standard.SR"]) {
      const use = main(`s : ${type};`, "s(theirs := 1.5);");
      expect(messages(build(use, [vendor]))).toEqual([]);
    }
    // What that library lacks is still found by its name
    const rest = main(
      "t : Tc2_Standard.TON; i : INT;",
      "t(IN := TRUE); i := Tc2_Standard.LEN('abc');",
    );
    expect(messages(build(rest, [vendor]))).toEqual([]);
  });

  it("give way to another library's, with a warning that names both", () => {
    const other = library(
      "Other",
      "FUNCTION_BLOCK SR VAR_INPUT theirs : LREAL; END_VAR END_FUNCTION_BLOCK",
    );
    expect(
      messages(build(main("s : SR;", "s(theirs := 1.5);"), [other])),
    ).toEqual([
      "'SR' from library 'Other' replaces the one in the bundled library 'twincat3-standard'",
    ]);
  });

  it("are recorded as a dependency of a library that uses them", () => {
    const source =
      "FUNCTION_BLOCK Box VAR c : CTU; END_VAR c(RESET := TRUE); END_FUNCTION_BLOCK";
    const deps = (a: StlibArchive): string[] =>
      a.chunks.flatMap((c) => c.deps.map((d) => `${d.library}:${d.name}`));
    expect(deps(library("Box", source))).toEqual(["twincat3-standard:CTU"]);
    const group = compileLibraries(
      { libraries: [{ name: "Box", files: ["b.st"] }] },
      [{ library: "Box", fileName: "b.st", source }],
      { dependencies: bundled, ...TWINCAT_PROFILE },
    );
    expect(messages(group)).toEqual([]);
    expect(deps(group.archives[0]!)).toEqual(["twincat3-standard:CTU"]);
  });
});

describe("an archive built before it", () => {
  const passing = (type: string): string =>
    `FUNCTION_BLOCK Old VAR_IN_OUT b : ${type}; END_VAR b(); END_FUNCTION_BLOCK`;

  it.each(["TON", "LTP", "R_TRIG", "F_TRIG"])(
    "takes a %s of the program",
    (type) => {
      const use = main(`o : Old; b : ${type};`, "o(b := b);");
      expect(messages(build(use, [oldLibrary(passing(type))]))).toEqual([]);
    },
  );

  it.each(["SR", "RS", "CTU", "CTD", "CTUD"])(
    "is to be built again to take a %s of the program",
    (type) => {
      const use = main(`o : Old; b : ${type};`, "o(b := b);");
      const errors = messages(build(use, [oldLibrary(passing(type))]));
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(
        `the library that declares 'b' was compiled with another ${type}; compile it again with this dialect`,
      );
      expect(errors[0]).not.toContain("__");
      const again = library("OldLib", passing(type));
      expect(messages(build(use, [again]))).toEqual([]);
    },
  );
});

describe.skipIf(!hasGpp)("the results of twincat3-standard", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-tc3-standard-"));
    pchPath = createPCH(tempDir);
  }, 120000);

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** `value` after `scans` runs of a program, one millisecond apart. */
  const run = (
    testName: string,
    vars: string,
    body: string,
    printed: string,
    libraries: StlibArchive[] = [],
    scans = 1,
    dialect: Partial<CompileOptions> = TWINCAT_PROFILE,
  ): string => {
    const result = build(main(vars, body), libraries, dialect);
    const others = messages(result).filter((m) => !/' replaces the /.test(m));
    expect(others).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN p;
  for (int i = 0; i < ${scans}; i++) { __CURRENT_TIME_NS += 1000000; p.run(); }
  ${printed}
  return 0;
}
`,
    });
  };

  const CASES: ReadonlyArray<readonly [string, string]> = [
    ["LEFT('abcd', 2)", "ab"],
    ["LEFT('abcd', -1)", ""],
    ["RIGHT('abcd', 2)", "cd"],
    ["RIGHT('abcd', 9)", "abcd"],
    ["MID('abcd', 2, 2)", "bc"],
    ["MID('abcd', 9, 3)", "cd"],
    // No characters from a position below 1
    ["MID('abcd', 2, 0)", ""],
    ["CONCAT('ab', 'cd')", "abcd"],
    ["INSERT('abcd', 'xy', 2)", "abxycd"],
    ["INSERT('abcd', 'xy', 0)", "xyabcd"],
    ["INSERT('abcd', 'xy', 4)", "abcdxy"],
    // Past the end and below 0: unchanged
    ["INSERT('abcd', 'xy', 5)", "abcd"],
    ["INSERT('abcd', 'xy', -1)", "abcd"],
    ["DELETE('abcd', 2, 2)", "ad"],
    ["DELETE('abcd', 2, 0)", "bcd"],
    ["DELETE('abcd', 9, 3)", "ab"],
    ["DELETE('abcd', -1, 3)", "abcd"],
    ["REPLACE('abcd', 'xy', 2, 2)", "axyd"],
    ["REPLACE('abcd', 'xy', 1, 5)", "abcdxy"],
    ["REPLACE('abcd', 'xy', 0, 3)", "abcd"],
    ["REPLACE('abcd', 'xy', 1, 9)", "abcd"],
  ];

  it("gives TwinCAT's strings, also for positions outside the text", () => {
    const wide = (call: string): string => `W${call.replace(/'/g, '"')}`;
    const calls = CASES.flatMap(([call, text], i) => [
      `r[${i}] := ${call};`,
      `IF ${wide(call)} <> "${text}" THEN wrong := wrong + 1; END_IF;`,
    ]);
    const printed = CASES.map(
      (_, i) => `std::cout << p.R[${i}].get().c_str() << ",";`,
    ).join("\n");
    const out = run(
      "strings",
      `r : ARRAY[0..${CASES.length - 1}] OF STRING; wrong : INT;`,
      calls.join("\n"),
      `${printed} std::cout << p.WRONG.get();`,
    );
    expect(out).toBe(`${CASES.map(([, text]) => text).join(",")},0`);
  });

  it("holds 255 characters and finds the first place", () => {
    const out = run(
      "lengths",
      "s : STRING(255); t : STRING(400); r : ARRAY[0..7] OF INT; i : INT;",
      `FOR i := 0 TO 299 DO t[i] := 97; END_FOR
s := CONCAT(STR1 := t, STR2 := 'b');
r[0] := LEN(STR := t); r[1] := LEN(s); r[2] := s[254];
r[3] := FIND('abcabc', 'ca'); r[4] := FIND('abc', 'd'); r[5] := FIND('abc', '');
r[6] := WLEN("abc"); r[7] := WFIND("abcabc", "bc");`,
      'for (int i = 0; i < 8; i++) std::cout << p.R[i].get() << " ";',
    );
    expect(out.trim()).toBe("255 255 97 3 0 0 3 2");
  });

  it("counts in WORD past PV, and sets and resets by TwinCAT's names", () => {
    const out = run(
      "blocks",
      "u : CTU; d : CTD; b : CTUD; s : SR; r : RS; f : F_TRIG; n : INT; r1 : ARRAY[0..7] OF UDINT;",
      `n := n + 1;
u(CU := n MOD 2 = 0, RESET := FALSE, PV := 2);
d(CD := n MOD 2 = 0, LOAD := n = 1, PV := 40000);
b(CU := n MOD 2 = 0, CD := FALSE, RESET := FALSE, LOAD := n = 1, PV := 65534);
s(SET1 := TRUE, RESET := TRUE); r(SET := TRUE, RESET1 := TRUE); f(CLK := FALSE);
r1[0] := u.CV; r1[1] := BOOL_TO_UDINT(u.Q); r1[2] := d.CV; r1[3] := b.CV;
r1[4] := BOOL_TO_UDINT(b.QU); r1[5] := BOOL_TO_UDINT(s.Q1); r1[6] := BOOL_TO_UDINT(r.Q1);
IF f.Q THEN r1[7] := 1; END_IF;`,
      'for (int i = 0; i < 8; i++) std::cout << p.R1[i].get() << " ";',
      [],
      10,
    );
    expect(out.trim()).toBe("5 1 39995 65535 1 1 0 0");
  });

  it("times with TIME and LTIME", () => {
    const out = run(
      "timers",
      "a : TON; b : TOF; c : TP; d : LTON; n : INT; q : ARRAY[0..3] OF INT;",
      `n := n + 1;
a(IN := TRUE, PT := T#5ms); b(IN := n < 3, PT := T#5ms); c(IN := TRUE, PT := T#5ms);
d(IN := TRUE, PT := LTIME#5ms);
IF a.Q AND q[0] = 0 THEN q[0] := n; END_IF; IF NOT b.Q AND q[1] = 0 THEN q[1] := n; END_IF;
IF NOT c.Q AND q[2] = 0 THEN q[2] := n; END_IF; IF d.Q AND q[3] = 0 THEN q[3] := n; END_IF;`,
      'for (int i = 0; i < 4; i++) std::cout << p.Q[i].get() << " ";',
      [],
      20,
    );
    expect(out.trim()).toBe("6 8 6 6");
  });

  // Another library's LEN and CTU beside code that uses the dialect's own
  const LEN =
    "FUNCTION LEN : INT VAR_INPUT STR : STRING(255); END_VAR LEN := 99; END_FUNCTION\n";
  const CTU =
    "FUNCTION_BLOCK CTU VAR_INPUT k : INT; END_VAR VAR_OUTPUT m : INT; END_VAR m := 77; END_FUNCTION_BLOCK\n";
  const USER = `FUNCTION_BLOCK User VAR_OUTPUT n : INT; w : WSTRING; END_VAR VAR c : CTU; END_VAR
c(CU := TRUE); n := WORD_TO_INT(c.CV) + LEN('ab'); w := WDELETE("abcd", 2, 0);
END_FUNCTION_BLOCK`;

  it.each(["before", "after"])(
    "keeps its declarations for the code compiled with them, the other library loaded %s",
    (order) => {
      const user = library("UserLib", USER);
      const other = library(
        "Other",
        `${LEN}${CTU}${LEN.replaceAll("LEN", "WDELETE").replace("INPUT", "INPUT a, b : INT;")}`,
      );
      const libs = order === "before" ? [other, user] : [user, other];
      const vars =
        "u : User; c : CTU; d : Tc2_Standard.CTU; r : ARRAY[0..6] OF INT;";
      const body = `u(); c(k := 1); d(CU := TRUE, RESET := FALSE); r[0] := u.n; r[1] := LEN('ab');
r[2] := Tc2_Standard.LEN('ab'); r[3] := FIND('ab', 'b'); r[4] := c.m; r[5] := WORD_TO_INT(d.CV); r[6] := WLEN(u.w);`;
      const { warnings } = build(main(vars, body), libs);
      expect(warnings.map((w) => w.message).sort()).toEqual(
        ["CTU", "LEN", "WDELETE"].map(
          (name) =>
            `'${name}' from library 'Other' replaces the one in the bundled library 'twincat3-standard'`,
        ),
      );
      const out = run(
        `beside_${order}`,
        vars,
        body,
        'for (int i = 0; i < 7; i++) std::cout << p.R[i].get() << " ";',
        libs,
      );
      expect(out.trim()).toBe("3 99 2 2 77 1 3");
    },
  );

  it("keeps a block that a library names past another library's", () => {
    const TON =
      "FUNCTION_BLOCK TON VAR_INPUT IN : BOOL; PT : TIME; END_VAR VAR_OUTPUT Q : BOOL; ET : TIME; END_VAR Q := FALSE; END_FUNCTION_BLOCK\n";
    const other = library("Other", `${TON}${CTU}`);
    const user = library(
      "UserLib",
      `FUNCTION_BLOCK User VAR_OUTPUT a, b, c : INT; END_VAR
VAR k : Tc2_Standard.TON; o : TON; d : Tc2_Standard.CTU; e : CTU; END_VAR
k(IN := TRUE, PT := T#1ms); o(IN := TRUE, PT := T#1ms); d(CU := TRUE); e(k := 1);
a := 10 * BOOL_TO_INT(k.Q) + BOOL_TO_INT(o.Q); b := WORD_TO_INT(d.CV); c := e.m;
END_FUNCTION_BLOCK`,
      { ...TWINCAT_PROFILE, dependencies: [...bundled, other] },
      ["replaces"],
    );
    for (const [name, libs] of [
      ["named_before", [other, user]],
      ["named_after", [user, other]],
    ] as const) {
      const out = run(
        name,
        "u : User;",
        "u();",
        'std::cout << p.U.A.get() << " " << p.U.B.get() << " " << p.U.C.get();',
        [...libs],
        3,
      );
      expect(out.trim()).toBe("10 1 77");
    }
  });

  it("keeps a plain name in a library compiled beside one that names a block past another's", () => {
    const TON =
      "FUNCTION_BLOCK TON VAR_INPUT IN : BOOL; PT : TIME; END_VAR VAR_OUTPUT Q : BOOL; ET : TIME; END_VAR Q := FALSE; END_FUNCTION_BLOCK";
    const past = library(
      "Past",
      "FUNCTION_BLOCK P VAR k : Tc2_Standard.TON; END_VAR k(); END_FUNCTION_BLOCK",
      {
        ...TWINCAT_PROFILE,
        dependencies: [...bundled, library("Other", TON)],
      },
      ["replaces"],
    );
    const plain = library(
      "Plain",
      "FUNCTION_BLOCK U VAR_IN_OUT k : TON; END_VAR k(IN := TRUE, PT := T#1ms); END_FUNCTION_BLOCK",
      { ...TWINCAT_PROFILE, dependencies: [...bundled, past] },
    );
    expect(plain.chunks![0]!.deps).toEqual([
      { library: "twincat3-standard", name: "TON" },
    ]);
    for (const [name, libs] of [
      ["plain_alone", [plain]],
      ["plain_beside", [past, plain]],
    ] as const) {
      const out = run(
        name,
        "u : U; t : TON;",
        "u(k := t);",
        "std::cout << p.T.Q.get();",
        [...libs],
        3,
      );
      expect(out.trim()).toBe("1");
    }
  });

  it("is named past another library's in a test file", () => {
    const dir = fs.mkdtempSync(path.join(tempDir, "names-"));
    const file = (name: string, text: string): string => {
      fs.writeFileSync(path.join(dir, name), text);
      return path.join(dir, name);
    };
    file("Other.stlib", JSON.stringify(library("Other", `${LEN}${CTU}`)));
    const r = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "dist/node/cli.js"),
        file("fb.st", "FUNCTION_BLOCK FB END_FUNCTION_BLOCK\n"),
        "--test",
        file(
          "fb.test.st",
          `TEST 'names'
VAR c : Tc2_Standard.CTU; o : CTU; END_VAR
c(CU := TRUE, RESET := FALSE); o(k := 1);
ASSERT_EQ(c.CV, 1); ASSERT_EQ(o.m, 77);
ASSERT_EQ(Tc2_Standard.LEN('ab'), 2); ASSERT_EQ(LEN('ab'), 99);
END_TEST`,
        ),
        ...["-L", path.join(ROOT, "libs"), "-L", dir],
        ...["--dialect-file", path.join(ROOT, "dialects/twincat3.json")],
      ],
      { encoding: "utf-8" },
    );
    expect(r.stdout + r.stderr).toContain("1 test, 1 passed, 0 failed");
  });

  it("completes a part of a vendor's library, in a group and by itself", () => {
    const part = `${LEN}FUNCTION_BLOCK Part VAR_OUTPUT n : INT; END_VAR VAR c : Tc2_Standard.CTU; END_VAR
c(CU := TRUE); n := WORD_TO_INT(c.CV) + Tc2_Standard.LEN('') + Tc2_Standard.FIND('ab', 'b'); END_FUNCTION_BLOCK`;
    const alone = library("Tc2_Standard", part);
    const sources = [
      { library: "Tc2_Standard", fileName: "a.st", source: part },
      { library: "User", fileName: "b.st", source: USER },
    ];
    const group = compileLibraries(
      {
        libraries: sources.map((s) => ({
          name: s.library,
          files: [s.fileName],
        })),
      },
      sources,
      { dependencies: bundled, ...TWINCAT_PROFILE },
    );
    expect(messages(group)).toEqual([]);
    for (const [name, libs] of [
      ["part", [alone]],
      ["part_group", group.archives],
    ] as const) {
      const out = run(name, "x : Part;", "x();", "std::cout << p.X.N.get();", [
        ...libs,
      ]);
      expect(out.trim()).toBe("102");
    }
  });

  it.each([
    ["default", {}, "3 2 0"],
    ["iec-3", { dialect: "iec-3" }, "3 2 1"],
  ])(
    "only serves the archives compiled with it in the %s set",
    (name, options, expected) => {
      const user = library("UserLib", USER);
      const own = discoverStlibs(path.join(ROOT, "libs/dialects"));
      const vars =
        "u : User; c : CTU; s : SR; f : F_TRIG; r : ARRAY[0..2] OF INT;";
      const body = `u(); c(CU := TRUE, R := FALSE, PV := 1); s(S1 := TRUE, R := FALSE);
f(CLK := FALSE); r[0] := u.n; r[1] := LEN(IN := 'ab'); IF f.Q THEN r[2] := 1; END_IF;`;
      expect(
        messages(build(main(vars, body), [user], options)).join("\n"),
      ).toMatch(/of library 'twincat3-standard', which is not loaded/);
      const out = run(
        `serves_${name.replace("-", "_")}`,
        vars,
        body,
        'for (int i = 0; i < 3; i++) std::cout << p.R[i].get() << " ";',
        [user, ...own],
        1,
        options,
      );
      expect(out.trim()).toBe(expected);
    },
  );

  it("runs beside an archive that has the bundled blocks", () => {
    const old = oldLibrary(`FUNCTION_BLOCK Old
VAR_INPUT x : BOOL; END_VAR
VAR_OUTPUT s : SR; c : CTU; t : TON; n : INT; END_VAR
s(SET1 := x, RESET := FALSE); c(CU := x, RESET := FALSE, PV := 40000); t(IN := x, PT := T#0s);
n := LEN('abcd');
END_FUNCTION_BLOCK
FUNCTION_BLOCK OldSr EXTENDS SR SUPER^(); END_FUNCTION_BLOCK`);
    const out = run(
      "old",
      "o : Old; e : OldSr; s : SR; c : CTU; t : TON; r : ARRAY[0..6] OF INT;",
      `o(x := TRUE); e(SET1 := TRUE, RESET := FALSE); s(SET1 := TRUE, RESET := FALSE);
c(CU := TRUE, RESET := FALSE, PV := 40000); t := o.t;
r[0] := BOOL_TO_INT(o.s.Q1); r[1] := WORD_TO_INT(o.c.CV); r[2] := o.n;
r[3] := BOOL_TO_INT(e.Q1); r[4] := BOOL_TO_INT(s.Q1); r[5] := WORD_TO_INT(c.CV);
IF o.s.RESET OR o.c.RESET THEN r[6] := 1; END_IF;`,
      'for (int i = 0; i < 7; i++) std::cout << p.R[i].get() << " ";',
      [old],
    );
    expect(out.trim()).toBe("1 1 4 1 1 1 0");
  });
});
