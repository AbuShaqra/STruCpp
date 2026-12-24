// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Global variable lists and variables of one name in the libraries of a
 * group, SINGLE tasks, the spelling of library members in messages, and what
 * the command line refuses.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import {
  analyze,
  compile,
  compileLibraries,
  compileStlib,
} from "../../src/index.js";
import { generateReplMain } from "../../src/backend/repl-main-gen.js";
import type { CompileResult } from "../../src/types.js";
import type { CompileLibrariesResult } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = [
  "+named_global_lists",
  "+library_namespaces",
  "+qualified_only_attribute",
  "+string_length_expressions",
];

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const texts = (list: ReadonlyArray<{ message: string }> = []): string[] =>
  list.map((e) => e.message);

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-lists-cli-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe("Lists and variables two libraries of a group both have", () => {
  /** A group of the libraries LibX, LibY and so on, by their files. */
  const group = (
    libraries: Record<string, Record<string, string>>,
    features = FEATURES,
  ): CompileLibrariesResult =>
    compileLibraries(
      {
        libraries: Object.entries(libraries).map(([name, files]) => ({
          name,
          files: Object.keys(files).map((file) => `${name}/${file}`),
        })),
      },
      Object.entries(libraries).flatMap(([library, files]) =>
        Object.entries(files).map(([file, source]) => ({
          library,
          fileName: `${library}/${file}`,
          source,
        })),
      ),
      { features },
    );
  /** `r[0]`, `r[1]`, ... after one cycle of `body` with the group's archives. */
  const run = (
    built: CompileLibrariesResult,
    name: string,
    count: number,
    body: string,
  ): string => {
    expect(texts(built.errors)).toEqual([]);
    const result: CompileResult = compile(
      `PROGRAM Main VAR r : ARRAY[0..${count - 1}] OF INT; END_VAR ${body} END_PROGRAM`,
      {
        libraries: built.archives,
        features: FEATURES,
        headerFileName: "generated.hpp",
      },
    );
    expect(texts(result.errors)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (int)p.R[i];
}`,
    }).trim();
  };

  it.runIf(hasGpp).each([
    ["plain", ""],
    ["qualified_only", "{attribute 'qualified_only'} "],
  ])(
    "keep each library's own, %s",
    (what, mark) => {
      const files = (n: number): Record<string, string> => ({
        "GVL.st": `${mark}VAR_GLOBAL both : INT := ${n}0; a : ARRAY[0..3] OF INT := [${n}, 2, 3, 4]; b : FB_${n}; i${n} : INT := 1; END_VAR\n`,
        "GC.st": `${mark}VAR_GLOBAL CONSTANT N : INT := ${n}; END_VAR\n`,
        "pous.st": `FUNCTION_BLOCK FB_${n} VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT M := ${n}00; END_METHOD
o := i + ${n};
END_FUNCTION_BLOCK
FUNCTION Bounds${n} : INT VAR x : ARRAY[0..GC.N] OF INT; s : STRING(GC.N); END_VAR s := CONCAT('abc', 'def');
Bounds${n} := TO_INT(UPPER_BOUND(x, 1)) * 10 + TO_INT(LEN(s));
END_FUNCTION
FUNCTION Read${n} : INT VAR both : INT := 1000; END_VAR Read${n} := GVL.both + both + GVL.a[GVL.i${n} - 1]; END_FUNCTION
FUNCTION Call${n} : INT GVL.b(i := 5); Call${n} := GVL.b.o + GVL.b.M(); END_FUNCTION
FUNCTION Local${n} : INT VAR GVL : FB_${n}; END_VAR GVL(i := 7); Local${n} := GVL.o; END_FUNCTION
`,
      });
      const built = group({
        LibX: files(1),
        LibY: files(2),
        LibZ: {
          "z.st":
            "FUNCTION Fz : INT Fz := LibX.GVL.both * 100 + LibY.GVL.both; END_FUNCTION\n",
        },
      });
      expect(texts(built.warnings)).toEqual([]);
      const output = run(
        built,
        `lists-${what}`,
        9,
        `r[0] := Bounds1(); r[1] := Bounds2(); r[2] := Read1(); r[3] := Read2();
r[4] := Call1(); r[5] := Call2(); r[6] := Local1(); r[7] := Local2(); r[8] := Fz();`,
      );
      expect(output).toBe("11 22 1011 1022 106 207 8 9 1020");
    },
    120000,
  );

  it.runIf(hasGpp)(
    "are reached bare: an instance, its METHOD and a FOR variable",
    () => {
      const files = (n: number): Record<string, string> => ({
        [`L${n}.st`]: `FUNCTION_BLOCK FBi${n} VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT M := ${n}0; END_METHOD
o := ${n};
END_FUNCTION_BLOCK
VAR_GLOBAL inst : FBi${n}; N : INT; END_VAR
FUNCTION Fi${n} : INT inst(); Fi${n} := inst.o + inst.M(); FOR N := 1 TO 3 DO ; END_FOR; Fi${n} := Fi${n} + N * 100; END_FUNCTION
`,
      });
      const built = group({ LibX: files(1), LibY: files(2) });
      expect(run(built, "bare", 2, "r[0] := Fi1(); r[1] := Fi2();")).toBe(
        "411 422",
      );
    },
    120000,
  );

  const lists = {
    LibX: { "GVL.st": "VAR_GLOBAL xv : INT := 1; END_VAR\n" },
    LibY: { "GVL.st": "VAR_GLOBAL yv : INT := 2; END_VAR\n" },
  };
  const third = (value: string) =>
    group({
      ...lists,
      LibZ: { "z.st": `FUNCTION Fz : INT Fz := ${value}; END_FUNCTION\n` },
    });

  it("warns where a third library names one bare", () => {
    const built = third("GVL.xv");
    expect(texts(built.errors)).toEqual([]);
    expect(texts(built.warnings)).toEqual([
      "'GVL' is ambiguous: the libraries 'LibX' and 'LibY' declare it, and the bare name takes the declaration of 'LibX', the first loaded. Write LibX.GVL or LibY.GVL to choose one",
    ]);
  });

  it("names the list as declared where it lacks a variable", () => {
    expect(texts(third("LibY.GVL.xv").errors)).toEqual([
      "'xv' is not a variable of global variable list 'GVL'",
    ]);
  });

  it("still refuses one list name in two files of one library", () => {
    const built = group({
      LibX: {
        "GVL.st": "VAR_GLOBAL xv : INT := 1; END_VAR\n",
        "sub/GVL.st": "VAR_GLOBAL yv : INT := 2; END_VAR\n",
      },
    });
    expect(texts(built.errors)).toEqual([
      expect.stringMatching(/^Global variable list 'GVL' is declared in both/),
    ]);
  });
});

describe("SINGLE of a TASK", () => {
  const source = (properties: string): string => `VAR_GLOBAL
  trig : BOOL := TRUE; w : INT; loc AT %IX0.1 : BOOL;
END_VAR
PROGRAM P
VAR n : INT; END_VAR
VAR_OUTPUT q : BOOL; END_VAR
n := n + 1;
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL ct : BOOL; END_VAR
RESOURCE R ON PLC
TASK t1(${properties});
TASK t2(INTERVAL := T#10ms, PRIORITY := 2);
PROGRAM a WITH t1 : P;
PROGRAM b WITH t2 : P;
PROGRAM c : P;
END_RESOURCE
END_CONFIGURATION
`;
  /** The counts of a, b and c after two rounds over every task of the CONFIGURATION. */
  const run = (result: CompileResult, name: string): string =>
    compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Configuration_C c;
  auto* r = c.get_resources();
  for (int round = 0; round < 2; round++)
    for (size_t t = 0; t < r[0].task_count; t++)
      for (size_t p = 0; p < r[0].tasks[t].program_count; p++) r[0].tasks[t].programs[p]->run();
  std::cout << (int)c.A.N << " " << (int)c.B.N << " " << (int)c.C.N;
}`,
    }).trim();
  const compiled = (properties: string): CompileResult =>
    compile(source(properties), { headerFileName: "generated.hpp" });
  const singles = (result: CompileResult): string[] =>
    texts(result.warnings).filter((m) => m.includes("SINGLE"));
  const NEVER =
    "Task 't1' is not started by the rising edge of its SINGLE, which is not supported: its programs never run";

  it.runIf(hasGpp)(
    "does not run its programs in every cycle, nor one without a task",
    () => {
      const result = compiled("SINGLE := trig, PRIORITY := 1");
      expect(texts(result.errors)).toEqual([]);
      expect(singles(result)).toEqual([NEVER]);
      expect(run(result, "single")).toBe("0 2 2");
      const main = generateReplMain(result.ast!, result.projectModel!, {
        headerFileName: "generated.hpp",
        stSource: "",
        cppCode: result.cppCode,
        headerCode: result.headerCode,
        lineMap: result.lineMap,
        headerLineMap: result.headerLineMap,
      });
      expect(main).toMatch(/\{"A", .*"T1", true\},/);
      expect(main).toMatch(/\{"B", .*"T2"\},/);
    },
    60000,
  );

  it.runIf(hasGpp)(
    "leaves a task its INTERVAL",
    () => {
      const result = compiled("SINGLE := trig, INTERVAL := T#5ms");
      expect(singles(result)).toEqual([
        "Task 't1' is not started by the rising edge of its SINGLE, which is not supported: it runs by its INTERVAL only",
      ]);
      expect(run(result, "interval")).toBe("2 2 2");
    },
    60000,
  );

  it.each([
    "ct",
    "C.ct",
    "b.q",
    "loc",
    "%IX0.0",
    "(trig)",
    "TRUE",
    "TRUE, INTERVAL := T#5ms",
  ])("takes %s", (value) => {
    const result = compiled(`SINGLE := ${value}`);
    expect(texts(result.errors)).toEqual([]);
    expect(singles(result)).toEqual([NEVER]);
  });

  it.each(["w", "nope", "1", "NOT trig", "%IW0", "b.n", "T#1s"])(
    "refuses %s",
    (value) => {
      expect(texts(compiled(`SINGLE := ${value}`).errors)).toEqual([
        "Task 't1' SINGLE takes a constant, a global variable or a program output of type BOOL, or a direct address of a bit",
      ]);
    },
  );
});

describe("A library member in a message", () => {
  const block = (name: string, spell: (s: string) => string): string =>
    `FUNCTION_BLOCK ${name}
VAR_INPUT ${spell("iVal")} : INT; END_VAR
VAR_OUTPUT ${spell("qVal")} : INT; END_VAR
METHOD PUBLIC mPub : INT mPub := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION F${name} : INT VAR_INPUT ${spell("aArg")} : INT; END_VAR F${name} := 1; END_FUNCTION
`;
  const library = (name: string, source: string, noSource: boolean) => {
    const built = compileStlib([{ source, fileName: `${name}.st` }], {
      name,
      version: "1.0.0",
      namespace: name,
      noSource,
    });
    expect(texts(built.errors)).toEqual([]);
    return built.archive;
  };

  // The other library, or the other block of the file, spells each name otherwise
  it.each([
    ["with sources", false],
    ["without sources", true],
  ])("is spelled as its own library does, %s", (_what, noSource) => {
    const { errors, warnings } = analyze(
      `PROGRAM Main
VAR f : FbOne; g : FbTwo; i : INT; END_VAR
f.qVal := 3;
g.QVal := 3;
f(iVal => i);
i := f.mPub;
i := FFbOne();
END_PROGRAM
`,
      {
        libraries: [
          library(
            "One",
            block("FbOne", (s) => s),
            noSource,
          ),
          library(
            "Two",
            block("FbTwo", (s) => s[0]!.toUpperCase() + s.slice(1)),
            noSource,
          ),
        ],
      },
    );
    const all = texts([...errors, ...warnings]);
    for (const part of [
      "'qVal' is a VAR_OUTPUT of FUNCTION_BLOCK 'FbOne'",
      "'QVal' is a VAR_OUTPUT of FUNCTION_BLOCK 'FbTwo'",
      "'iVal' is no VAR_OUTPUT",
      "call it with 'mPub(...)'",
      "'FFbOne' is missing required input: aArg",
    ]) {
      expect(all).toContainEqual(expect.stringContaining(part));
    }
  });
});

describe("The command line", () => {
  const cli = (...args: string[]) => {
    const r = spawnSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      cwd: path.join(tempDir, "cli"),
      timeout: 60000,
    });
    return { status: r.status, out: r.stdout, err: r.stderr };
  };
  beforeAll(() => {
    const write = (file: string, text: string): void => {
      const to = path.join(tempDir, "cli", file);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, text);
    };
    write("s.st", "PROGRAM P VAR x : INT; END_VAR x := x + 1; END_PROGRAM\n");
    write("t.st", "TEST 'a'\nVAR p : P; END_VAR\np();\nEND_TEST\n");
    write("empty.st", "SETUP\nEND_SETUP\n");
    write("a/m.st", "FUNCTION FA : INT\nFA := 1;\nEND_FUNCTION\n");
    write("b/m.st", "FUNCTION FB2 : INT\n\n\nFB2 := bogus;\nEND_FUNCTION\n");
    write("c/m.st", "FUNCTION FC : INT\nFC := 1;\nEND_FUNCTION\n");
  });

  it.each([
    ["-L"],
    ["-o"],
    ["-O"],
    ["--gpp"],
    ["--cc"],
    ["--cxx-flags"],
    ["--lib-name"],
    ["--decompile-lib"],
    ["--import-lib"],
    ["-L", "--strict"],
  ])("refuses %s without its value", (...option) => {
    const r = cli("s.st", ...option);
    expect(r.status).toBe(2);
    expect(r.err).toBe(`error: ${option[0]} needs a value\n`);
  });

  it("refuses an unknown optimization level and option", () => {
    const level = cli("s.st", "-O", "5");
    expect(level.status).toBe(2);
    expect(level.err).toBe("error: -O takes the level 0, 1 or 2, got '5'\n");
    const option = cli("s.st", "--strcit");
    expect(option.status).toBe(2);
    expect(option.err).toBe("error: unknown option '--strcit'\n");
    const test = cli("s.st", "--test");
    expect(test.status).toBe(2);
    expect(test.err).toBe("error: --test needs a test file\n");
  });

  it("reports a library folder it cannot read", () => {
    const plain = cli("s.st", "-o", "o.cpp", "-L", "nope");
    expect(plain.status).toBe(1);
    expect(plain.err).toMatch(/^Error: Cannot read library directory: /);
    expect(plain.err).not.toContain("    at ");
    const json = cli("s.st", "-L", "nope", "--json", "--test", "t.st");
    expect(json.status).toBe(2);
    const report = JSON.parse(json.out) as {
      diagnostics: Array<{ message: string }>;
    };
    expect(texts(report.diagnostics)).toEqual([
      expect.stringContaining("Cannot read library directory"),
    ]);
    const file = cli("--import-lib", "nope.lib", "--lib-name", "q");
    expect(file.status).toBe(1);
    expect(file.err).toMatch(/^Error: Cannot read library file: /);
  });

  it.each([
    ["a compile", ["-o", "o.cpp"]],
    ["--test", ["--test", "t.st"]],
    ["--compile-lib", ["--compile-lib", "--lib-name", "q", "-o", "lib"]],
  ])("tells two files of one name apart in %s", (_what, options) => {
    for (const files of [
      ["a/m.st", "b/m.st"],
      ["b/m.st", "a/m.st"],
    ]) {
      const r = cli(...files, ...options);
      expect(r.status).toBe(1);
      // --compile-lib shows the path with the separators of the system
      expect(r.err.replaceAll("\\", "/")).toContain(
        "b/m.st:4:8: error: Undeclared variable 'bogus'\n   4 | FB2 := bogus;",
      );
    }
  });

  it("keeps base names in a library's archive", () => {
    const r = cli(
      "--compile-lib",
      "a/m.st",
      "c/m.st",
      "--lib-name",
      "two",
      "-o",
      "lib",
    );
    expect(r.err).toBe("");
    const archive = JSON.parse(
      fs.readFileSync(path.join(tempDir, "cli/lib/two.stlib"), "utf-8"),
    ) as {
      manifest: { sourceFiles: string[] };
      sources: Array<{ fileName: string }>;
    };
    expect(archive.manifest.sourceFiles).toEqual(["m.st", "m.st"]);
    expect(archive.sources.map((s) => s.fileName)).toEqual(["m.st", "m.st"]);
  });

  it("says that a test file has no test, as text and JSON", () => {
    const message = "Error: No test cases found in test files";
    const plain = cli("s.st", "--test", "empty.st");
    expect(plain.status).toBe(1);
    expect(plain.err).toContain(message);
    const json = cli("s.st", "--json", "--test", "empty.st");
    expect(json.status).toBe(2);
    expect(json.out).toContain(message);
  });
});
