// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Returned references inside array and structure lists, a library block naming
 * a global past its own variable, and library TYPE defaults that are addresses.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

type Files = Array<{ fileName: string; source: string }>;

const library = (files: Files): ReturnType<typeof compileStlib> =>
  compileStlib(files, {
    name: "LB",
    version: "1.0.0",
    namespace: "LB",
    features: FEATURES,
  });

const main = (declarations: string, body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..7] OF DINT; ${declarations} END_VAR ${body} END_PROGRAM\n`;

const STRUCTURE =
  "TYPE SA : STRUCT m : INT := 5; a : ARRAY[0..1] OF INT := [6, 7]; END_STRUCT END_TYPE VAR_GLOBAL gs : SA; END_VAR FUNCTION FS : REFERENCE TO SA FS REF= gs; END_FUNCTION\n";
const BLOCK =
  "FUNCTION_BLOCK FA VAR n : INT := 4; f : ARRAY[0..1] OF INT; END_VAR METHOD MR : REFERENCE TO INT MR REF= n; END_METHOD PROPERTY PR : REFERENCE TO INT GET PR REF= n; END_GET END_PROPERTY METHOD G : INT f := [PR, 1]; G := f[0]; END_METHOD METHOD H : INT f := [THIS^.PR, 1]; H := f[0]; END_METHOD END_FUNCTION_BLOCK VAR_GLOBAL ga : FA; END_VAR FUNCTION FF : REFERENCE TO FA FF REF= ga; END_FUNCTION\n";
const LIST = {
  fileName: "GVL.st",
  source: "VAR_GLOBAL z : INT := 9; END_VAR",
};

const RUNS: Array<{
  title: string;
  source: string;
  expected: string;
  lib?: Files;
}> = [
  {
    title: "instances stored in a list of an ARRAY OF an INTERFACE",
    source:
      "INTERFACE IQ METHOD MI : INT END_METHOD END_INTERFACE FUNCTION_BLOCK FA IMPLEMENTS IQ VAR n : INT := 21; ia : ARRAY[0..0] OF IQ; END_VAR METHOD MI : INT MI := n; n := n + 1; END_METHOD PROPERTY PF : REFERENCE TO FA GET PF REF= THIS^; END_GET END_PROPERTY METHOD T : INT ia := [PF]; T := ia[0].MI(); ia := [THIS^]; T := T * 100 + ia[0].MI(); END_METHOD END_FUNCTION_BLOCK\n" +
      main(
        "g : FA; h : FA; ib : ARRAY[0..1] OF IQ; m : ARRAY[0..1, 0..1] OF IQ;",
        "r[0] := g.T(); r[1] := g.n; ib := [g, h]; r[2] := ib[0].MI(); m := [g, h, ib[1], g]; r[3] := m[1, 0].MI(); r[4] := h.n;",
      ),
    expected: "2122 23 23 21 22",
  },
  {
    title: "members of a returned REFERENCE TO in lists",
    source:
      STRUCTURE +
      main(
        "a : ARRAY[0..1] OF INT := [FS().m, 1]; b : ARRAY[0..1] OF INT; s : SA := (m := FS().m); p : ARRAY[0..0] OF POINTER TO INT := [ADR(FS().m)];",
        "b := [FS().m, FS().a[1]]; r[0] := a[0]; r[1] := b[0]; r[2] := b[1]; r[3] := s.m; r[4] := p[0]^;",
      ),
    expected: "5 5 7 5 5",
  },
  {
    title: "a METHOD and a PROPERTY of a returned block in lists",
    source:
      BLOCK +
      main(
        "a : ARRAY[0..1] OF INT := [FF().MR(), 1]; b : ARRAY[0..1] OF INT := [FF().PR, 1]; c, d : ARRAY[0..1] OF INT;",
        "c := [FF().MR(), 1]; d := [FF().PR, 1]; r[0] := a[0]; r[1] := b[0]; r[2] := c[0]; r[3] := d[0];",
      ),
    expected: "4 4 4 4",
  },
  {
    title: "the block's own reference PROPERTY in a list",
    source: BLOCK + main("", "r[0] := ga.G(); r[1] := ga.H();"),
    expected: "4 4",
  },
  {
    title: "a library block naming a global past its own variable",
    source: main("f : LB.FB;", "r[0] := f.G(); r[1] := LB.F();"),
    lib: [
      LIST,
      {
        fileName: "m.st",
        source:
          "FUNCTION_BLOCK FB VAR z : INT := 2; a : INT := GVL.z; END_VAR METHOD G : INT G := a * 10 + GVL.z; END_METHOD END_FUNCTION_BLOCK\n" +
          "FUNCTION F : INT VAR z : INT := 2; END_VAR F := z + GVL.z; END_FUNCTION",
      },
    ],
    expected: "99 11",
  },
  {
    title: "a library TYPE default naming a global a block hides",
    source: main("f : LB.FB; b : LB.TB;", "r[0] := f.G(); r[1] := b;"),
    lib: [
      LIST,
      {
        fileName: "m.st",
        source:
          "TYPE TB : INT := GVL.z; END_TYPE FUNCTION_BLOCK FB VAR z : INT; a : TB; END_VAR METHOD G : INT G := a; END_METHOD END_FUNCTION_BLOCK",
      },
    ],
    expected: "9 9",
  },
];

it("a library TYPE default that is an address is reported as not stored", () => {
  const { archive, errors, warnings } = library([
    {
      fileName: "m.st",
      source:
        "VAR_GLOBAL CONSTANT K : INT := 3; END_VAR TYPE TC : POINTER TO INT := ADR(K); TE : ARRAY[0..1] OF POINTER TO INT := [ADR(K), 0]; END_TYPE FUNCTION_BLOCK FB END_FUNCTION_BLOCK",
    },
  ]);
  expect(errors).toEqual([]);
  expect(archive?.manifest.types.map((t) => t.defaultValue)).toEqual([
    undefined,
    undefined,
  ]);
  const lost = (type: string): string =>
    `The default of TYPE '${type}' cannot be stored in the library: a program's variables of the type do not start at it; write it with literals`;
  expect(warnings.map((w) => w.message)).toEqual([lost("TC"), lost("TE")]);
});

describe.skipIf(!hasGpp)("returned references in lists (g++)", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-lists-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(RUNS)("$title", ({ title, source, expected, lib }) => {
    const archive = lib === undefined ? undefined : library(lib).archive;
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries: archive === undefined ? [] : [archive],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const count = expected.split(" ").length;
    const output = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: title.replace(/\W+/g, "_").slice(0, 40),
      mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
}`,
    });
    expect(output.trim()).toBe(expected);
  });
});
