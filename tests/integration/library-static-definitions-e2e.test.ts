// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Where the VAR_STAT variables of a library's blocks are defined: after the classes, STRUCTs and globals they need. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const init = (body: string): string => `METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR
${body}
END_METHOD
`;

interface Case {
  name: string;
  /** In a library, or before the program in its sources. */
  blocks: string;
  source: string;
  main: string;
  expected: string;
}

const POINTERS = `FUNCTION_BLOCK FZ VAR_INPUT k : INT := 20; END_VAR END_FUNCTION_BLOCK
TYPE T : STRUCT f : FZ; n : INT := 4; END_STRUCT END_TYPE
VAR_GLOBAL z : FZ; t : T; x : INT := 3; END_VAR
FUNCTION_BLOCK FA
VAR_STAT p : POINTER TO FZ := ADR(z); q : ARRAY[0..1] OF POINTER TO INT := [ADR(t.f.k), ADR(x)]; w : INT := 2; END_VAR
${init("p^.k := p^.k + 1; q[0]^ := q[0]^ + w; q[1]^ := q[1]^ + 1;")}END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FA
VAR_STAT pc : POINTER TO T := ADR(t); END_VAR
${init("pc^.n := pc^.n + 100;")}END_FUNCTION_BLOCK
`;

const CASES: Case[] = [
  {
    name: "a block that holds the first one",
    blocks: `FUNCTION_BLOCK FA
VAR_STAT z : FZ; END_VAR
METHOD Get : INT Get := z.k; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FZ
VAR_INPUT k : INT := 20; END_VAR
VAR a : FA; END_VAR
END_FUNCTION_BLOCK
`,
    source: "",
    main: "VAR g : FA; END_VAR r[0] := g.Get();",
    expected: "20 0 0",
  },
  {
    name: "through a further block, an ARRAY and a STRUCT",
    blocks: `FUNCTION_BLOCK FA
VAR_STAT z : FZ; y : ARRAY[0..1] OF FZ; s : SZ; END_VAR
METHOD Get : INT Get := z.k + y[1].k + s.f.k + s.n; END_METHOD
END_FUNCTION_BLOCK
TYPE SZ : STRUCT f : FZ; n : INT := 3; END_STRUCT END_TYPE
FUNCTION_BLOCK FM VAR a : FA; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FZ
VAR_INPUT k : INT := 20; END_VAR
VAR m : FM; END_VAR
END_FUNCTION_BLOCK
`,
    source: "VAR_GLOBAL g : FA; END_VAR\n",
    main: "r[0] := g.Get();",
    expected: "63 0 0",
  },
  {
    name: "two blocks with a VAR_STAT of each other",
    blocks: `FUNCTION_BLOCK FA
VAR_STAT z : FZ; END_VAR
METHOD Get : INT Get := z.k; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FZ
VAR_INPUT k : INT := 20; END_VAR
VAR_STAT a : FA; END_VAR
METHOD Get : INT Get := a.Get() + 1; END_METHOD
END_FUNCTION_BLOCK
`,
    source: "FUNCTION_BLOCK FD EXTENDS FA END_FUNCTION_BLOCK\n",
    main: "VAR z : FZ; d : FD; END_VAR r[0] := z.Get(); r[1] := d.Get();",
    expected: "21 20 0",
  },
  {
    name: "the address of a global instance",
    blocks: `FUNCTION_BLOCK FZ VAR_INPUT k : INT := 20; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL z : FZ; END_VAR
FUNCTION_BLOCK FA
VAR_STAT p : POINTER TO FZ := ADR(z); END_VAR
${init("p^.k := p^.k + 1;")}END_FUNCTION_BLOCK
`,
    source: "VAR_GLOBAL g : FA; END_VAR\n",
    main: "r[0] := z.k;",
    expected: "21 0 0",
  },
  {
    name: "addresses of members and of a STRUCT, with a base",
    blocks: POINTERS,
    source: "VAR_GLOBAL g : FC; h : FA; END_VAR\n",
    main: "r[0] := z.k; r[1] := t.f.k; r[2] := t.n;",
    expected: "22 24 104",
  },
  {
    name: "a library global of the block too",
    blocks: `${POINTERS}VAR_GLOBAL own : FC; END_VAR\n`,
    source: "VAR_GLOBAL g : FC; h : FA; END_VAR\n",
    main: "r[0] := z.k; r[1] := t.f.k; r[2] := t.n;",
    expected: "23 26 204",
  },
];

function library(source: string): StlibArchive {
  const built = compileStlib([{ fileName: "LA.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
    features: FEATURES,
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
}

describe("the chunk of VAR_STAT definitions", () => {
  it("is not brought in by the global alone", () => {
    const result = compile(
      `PROGRAM Main VAR r : INT; END_VAR r := z.k; END_PROGRAM`,
      { features: FEATURES, libraries: [library(CASES[3]!.blocks)] },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).not.toContain("class FA");
    expect(result.headerCode).not.toContain("FA::P");
  });
});

describe.skipIf(!hasGpp)("VAR_STAT definitions", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-static-defs-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(
    CASES.flatMap((c, id) =>
      [true, false].map((inLibrary) => ({ ...c, id, inLibrary })),
    ),
  )(
    "$name (in a library: $inLibrary)",
    ({ blocks, source, main, expected, id, inLibrary }) => {
      const program = `${source}PROGRAM Main
VAR_OUTPUT r : ARRAY[0..2] OF INT; END_VAR
${main}
END_PROGRAM
`;
      const result = compile(inLibrary ? program : blocks + program, {
        features: FEATURES,
        libraries: inLibrary ? [library(blocks)] : [],
      });
      expect(result.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `static_defs_${id}_${inLibrary}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 3; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out).toBe(expected);
    },
    120_000,
  );
});
