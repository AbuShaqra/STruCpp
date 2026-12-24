// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Instances and their arguments: the parameter order of a library's block,
 * interfaces beside ARRAYs, block members of a POU's own result, a library's
 * instance in a global's initial value, and addresses given to a conversion.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions, CompileResult } from "../../src/types.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  inoutPositionsOf,
  orderedInputs,
} from "../../src/library/block-parameter-order.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Dialect = Pick<CompileOptions, "features" | "dialect">;

const TWINCAT: Dialect = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const SETS: ReadonlyArray<readonly [string, Dialect]> = [
  ["default", {}],
  ["twincat3", TWINCAT],
];

function library(source: string): StlibArchive {
  const built = compileStlib([{ fileName: "LA.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
  });
  expect(built.errors.map((e) => e.message)).toEqual([]);
  return JSON.parse(JSON.stringify(built.archive)) as StlibArchive;
}

function build(
  source: string,
  libraries: StlibArchive[] = [],
  dialect: Dialect = {},
): CompileResult {
  return compile(source, {
    ...dialect,
    headerFileName: "generated.hpp",
    libraries: libraries.map((l) => loadStlibArchive(l)),
  });
}

const messages = (list: ReadonlyArray<{ message: string }>): string[] =>
  list.map((e) => e.message);

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-binding-"));
  pchPath = createPCH(tempDir);
}, 60000);
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

let runs = 0;
/** The values of Main's `r : ARRAY[0..n] OF ...` after one cycle. */
function run(result: CompileResult, count: number): string {
  expect(messages(result.errors)).toEqual([]);
  const testName = `binding_${runs++}`;
  const dir = path.join(tempDir, testName);
  fs.mkdirSync(dir);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName,
    mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << static_cast<long long>(p.R[i].get()) << ' ';
  return 0;
}`,
  }).trim();
}

describe("Positional arguments of a library's block", () => {
  const BLOCKS = `FUNCTION_BLOCK FO
VAR_IN_OUT q : INT; END_VAR VAR_INPUT s : STRING; END_VAR VAR_OUTPUT o : INT; END_VAR
q := q + 1; o := LEN(s); END_FUNCTION_BLOCK
FUNCTION_BLOCK F3
VAR_INPUT a : INT; END_VAR VAR_IN_OUT q : INT; END_VAR VAR_OUTPUT o : INT; END_VAR VAR_INPUT b : INT; END_VAR
q := q + 1; o := a * 10 + b; END_FUNCTION_BLOCK
FUNCTION_BLOCK FX EXTENDS F3
VAR_IN_OUT t : INT; END_VAR VAR_INPUT c : INT; END_VAR
SUPER^(); t := t + c; END_FUNCTION_BLOCK
`;
  const USE = `FUNCTION_BLOCK FY EXTENDS F3
VAR_IN_OUT t : INT; END_VAR VAR_INPUT c : INT; END_VAR
SUPER^(); t := t + c; END_FUNCTION_BLOCK
TYPE SB : STRUCT f : F3; END_STRUCT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..11] OF INT; fo : FO; f3 : F3; fx : FX; fy : FY; fa : ARRAY[0..1] OF F3; s : SB;
  u, v, w, x : INT; END_VAR
fo(u, 'abc'); r[0] := u; r[1] := fo.o;
f3(4, v, 5); r[2] := v; r[3] := f3.o;
fx(1, w, 2, x, 30); r[4] := w; r[5] := x; r[6] := fx.o;
fy(3, w, 4, x, 40); r[7] := w; r[8] := x; r[9] := fy.o;
fa[1](6, v, 7); r[10] := fa[1].o;
s.f(8, v, 9); r[11] := s.f.o;
END_PROGRAM
`;
  const VALUES = "1 3 1 45 1 30 12 2 70 34 67 89";

  it.skipIf(!hasGpp)("bind in declaration order, as in the sources", () => {
    expect(run(build(BLOCKS + USE), 12)).toBe(VALUES);
    const result = build(USE, [library(BLOCKS)]);
    expect(messages(result.warnings).join()).not.toContain("does not record");
    expect(run(result, 12)).toBe(VALUES);
  });

  it("are checked against the parameter they bind", () => {
    const use = (call: string): string[] =>
      messages(
        build(`PROGRAM Main VAR b : FO; q : INT; END_VAR ${call} END_PROGRAM`, [
          library(BLOCKS),
        ]).errors,
      );
    expect(use("b(q, 'abc');")).toEqual([]);
    expect(use("b('abc', q);").length).toBeGreaterThan(0);
  });

  it("records positions only for a block with both kinds", () => {
    const blocks = library(
      `${BLOCKS}FUNCTION_BLOCK FI VAR_INPUT a, b : INT; END_VAR END_FUNCTION_BLOCK`,
    ).manifest.functionBlocks;
    expect(blocks.map((b) => [b.name, b.inoutPositions])).toEqual([
      ["FO", [0]],
      ["F3", [1]],
      ["FX", [0]],
      ["FI", undefined],
    ]);
  });

  it("of an archive without the order warn, unless they are named", () => {
    const old = library(BLOCKS);
    for (const fb of old.manifest.functionBlocks) delete fb.inoutPositions;
    const warnings = (call: string): string =>
      messages(
        build(`PROGRAM Main VAR b : F3; q : INT; END_VAR ${call} END_PROGRAM`, [
          old,
        ]).warnings,
      ).join();
    expect(warnings("b(1, 2, q);")).toContain(
      "does not record the order of the VAR_INPUT and VAR_IN_OUT of 'F3'",
    );
    expect(warnings("b(a := 1, b := 2, q := q);")).not.toContain("record");
    expect(warnings("b(1, 2, q := q);")).not.toContain("record");
  });

  it("puts inputs first where the positions are missing or no order", () => {
    const names = (inoutPositions?: number[]): string =>
      orderedInputs({
        inputs: ["a", "b"],
        inouts: ["p", "q"],
        ...(inoutPositions !== undefined ? { inoutPositions } : {}),
      })
        .map(({ member }) => member)
        .join("");
    expect(names([0, 2])).toBe("paqb");
    expect(names([1, 3])).toBe("apbq");
    for (const bad of [undefined, [0], [2, 1], [0, 4], [0.5, 1], [-1, 0]]) {
      expect(names(bad)).toBe("abpq");
    }
    const decl = (blockType: string, ...n: string[]) => ({
      blockType,
      declarations: [{ names: n }],
    });
    expect(
      inoutPositionsOf([
        decl("VAR_IN_OUT", "p"),
        decl("VAR_OUTPUT", "o"),
        decl("VAR_INPUT", "a"),
        decl("VAR_IN_OUT", "q"),
      ]),
    ).toEqual([0, 2]);
  });
});
