// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A name two libraries declare means the same whether the libraries are
 * compiled one by one or as a group, and in which order: a FUNCTION named like
 * a standard one, and a member only one of two globals has.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import {
  compileLibraries,
  compileStlib,
} from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Sources = Record<string, string>;

const reload = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)) as StlibArchive);

/** `LA+LB|LC LD`: LA and LB one by one, then LC and LD as a group. */
function build(
  sources: Sources,
  order: string,
): { archives: StlibArchive[]; warnings: string[] } {
  const [singles = "", group = ""] = order.split("|");
  const archives: StlibArchive[] = [];
  const warnings: string[] = [];
  for (const name of singles.split("+").filter(Boolean)) {
    const built = compileStlib(
      [{ fileName: `${name}.st`, source: sources[name]! }],
      {
        name,
        version: "1.0.0",
        namespace: name.toLowerCase(),
        stNamespace: name,
        dependencies: [...archives],
        ...TWINCAT_PROFILE,
      },
    );
    expect(built.errors.map((e) => e.message)).toEqual([]);
    warnings.push(...built.warnings.map((w) => w.message));
    archives.push(reload(built.archive));
  }
  const names = group.split(" ").filter(Boolean);
  if (names.length > 0) {
    const built = compileLibraries(
      {
        libraries: names.map((name) => ({ name, files: [`${name}.st`] })),
      },
      names.map((name) => ({
        library: name,
        fileName: `${name}.st`,
        source: sources[name]!,
      })),
      { dependencies: [...archives], ...TWINCAT_PROFILE },
    );
    expect(built.errors.map((e) => e.message)).toEqual([]);
    warnings.push(...built.warnings.map((w) => w.message));
    archives.push(...built.archives.map(reload));
  }
  return { archives, warnings };
}

const sum = (n: number): string =>
  `FUNCTION max : INT\nVAR_INPUT i1, i2 : INT; END_VAR\nmax := i1 + i2 + ${n};\nEND_FUNCTION\n`;
const BLOCK_MAX =
  "FUNCTION_BLOCK max\nVAR_OUTPUT q : INT; END_VAR\nEND_FUNCTION_BLOCK\n";
const result = (value: string): string =>
  `FUNCTION F_LC : INT\nF_LC := ${value};\nEND_FUNCTION\n`;
const record = (type: string, field: string, value: number): string => `
TYPE ${type} : STRUCT ${field} : INT := ${value}; sh : INT := ${value + 1}; END_STRUCT END_TYPE
VAR_GLOBAL ld : ${type}; END_VAR
`;
const RECORDS = { LB: record("ST_B", "red", 7), LE: record("ST_E", "e", 80) };
const MAIN = "PROGRAM Main\nVAR r : INT; END_VAR\nr := F_LC();\nEND_PROGRAM\n";

const ORDERS = ["LB+LE+LC", "LE+LB+LC", "LE|LB LC", "|LB LE LC", "|LE LB LC"];

const RUNS: Array<[string, Sources, string, string]> = [
  ...ORDERS.map((order): [string, Sources, string, string] => [
    "a FUNCTION max beside another library's block max",
    { LB: sum(50), LE: BLOCK_MAX, LC: result("MAX(1, 2)") },
    order,
    "53",
  ]),
  ...ORDERS.map((order): [string, Sources, string, string] => [
    "a member only one of two globals has",
    { ...RECORDS, LC: result("ld.e") },
    order,
    "80",
  ]),
  ...["LB+LE+LC", "|LB LE LC"].map(
    (order): [string, Sources, string, string] => [
      "a bit a constant names is no member",
      {
        LB: "VAR_GLOBAL ld : WORD := 6; END_VAR\nVAR_GLOBAL CONSTANT e : INT := 1; END_VAR\n",
        LE: RECORDS.LE,
        LC: result("SEL(ld.e, 10, 20)"),
      },
      order,
      "20",
    ],
  ),
  ...["LB+LE+LC", "|LB LE LC"].map(
    (order): [string, Sources, string, string] => [
      "a member with the name of a local variable",
      {
        LB: "VAR_GLOBAL ld : WORD := 6; END_VAR\n",
        LE: RECORDS.LE,
        LC: "FUNCTION F_LC : INT\nVAR e : INT; END_VAR\ne := ld.e;\nF_LC := e;\nEND_FUNCTION\n",
      },
      order,
      "80",
    ],
  ),
  [
    "a FUNCTION max alone, as a group",
    { LB: sum(50), LC: result("MAX(1, 2)") },
    "|LB LC",
    "53",
  ],
  [
    "the first of two FUNCTIONs max",
    { LB: sum(50), LE: sum(70), LC: result("MAX(1, 2)") },
    "|LE LB LC",
    "73",
  ],
  [
    "a call the FUNCTION max does not fit",
    { LB: sum(50), LE: BLOCK_MAX, LC: result("MAX(1, 2, 3)") },
    "|LB LE LC",
    "3",
  ],
  [
    "no FUNCTION max, only a block",
    { LE: BLOCK_MAX, LC: result("MAX(1, 2)") },
    "|LE LC",
    "2",
  ],
  [
    "a member both globals have is the first library's",
    { ...RECORDS, LC: result("ld.sh") },
    "|LE LB LC",
    "81",
  ],
];

describe.skipIf(!hasGpp)("a name two libraries declare (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-two-libraries-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const run = (source: string, archives: StlibArchive[]): string => {
    const compiled = compile(source, {
      ...TWINCAT_PROFILE,
      headerFileName: "generated.hpp",
      libraries: archives,
    });
    expect(compiled.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: compiled.headerCode,
      cppCode: compiled.cppCode,
      testName: `t_${count++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.R.get();
}
`,
    }).trim();
  };

  it.each(RUNS)("%s [%#]", (_title, sources, order, expected) => {
    expect(run(MAIN, build(sources, order).archives)).toBe(expected);
  });

  it("a program reads the member only the second library's global has", () => {
    const { archives } = build(RECORDS, "LB+LE");
    expect(run(MAIN.replace("F_LC()", "ld.e + ld.red"), archives)).toBe("87");
  });
});

describe("the warning at a call in a group", () => {
  const warned = (sources: Sources, order: string): string[] =>
    build(sources, order).warnings.filter((w) => w.includes("ambiguous"));
  const two = { LB: sum(50), LE: sum(70) };

  it("is given where two FUNCTIONs fit", () => {
    expect(
      warned({ ...two, LC: result("MAX(1, 2)") }, "|LE LB LC").join(),
    ).toContain("takes the declaration of 'LE'");
  });

  it("tells that the standard function is called where only the second fits", () => {
    const LE = sum(70).replace("i1, i2 :", "i1, i2, i3 :");
    const sources = { LB: sum(50), LE, LC: result("MAX(1, 2, 3)") };
    expect(warned(sources, "|LB LE LC").join()).toContain(
      "calls the standard function",
    );
  });

  it("is not given where the standard function is called", () => {
    for (const sources of [
      { LB: BLOCK_MAX, LE: BLOCK_MAX, LC: result("MAX(1, 2)") },
      { ...two, LC: result("MAX(1, 2, 3)") },
      { ...two, LC: result("MAX(IN1 := 1, IN2 := 2)") },
    ]) {
      expect(warned(sources, "|LB LE LC")).toEqual([]);
    }
  });

  it("is not given where only one FUNCTION can be meant", () => {
    const sources = { LB: sum(50), LE: BLOCK_MAX, LC: result("MAX(1, 2)") };
    expect(warned(sources, "|LE LB LC")).toEqual([]);
  });
});

describe("a member only one of two globals has", () => {
  it("warns which library's global is taken", () => {
    const { archives } = build(RECORDS, "LB+LE");
    const compiled = compile(MAIN.replace("F_LC()", "ld.e"), {
      ...TWINCAT_PROFILE,
      libraries: archives,
    });
    expect(compiled.errors).toEqual([]);
    expect(compiled.warnings.map((w) => w.message)).toEqual([
      expect.stringMatching(
        /^'ld' is ambiguous: the libraries 'LB' and 'LE' declare it, and 'ld\.e' takes the declaration of 'LE'/i,
      ),
    ]);
  });

  it("is an error where no global has the member", () => {
    const { archives } = build(RECORDS, "LB+LE");
    const compiled = compile(MAIN.replace("F_LC()", "ld.nope"), {
      ...TWINCAT_PROFILE,
      libraries: archives,
    });
    expect(compiled.errors).not.toEqual([]);
  });

  it("is not looked for without library namespaces", () => {
    const { archives } = build(RECORDS, "LB+LE");
    const compiled = compile(MAIN.replace("F_LC()", "ld.e"), {
      dialect: "iec-3",
      libraries: archives,
    });
    expect(compiled.errors).not.toEqual([]);
  });
});
