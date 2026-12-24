// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A block's VAR_STAT variables have their start values before a global
 * instance is created, before its FB_init runs, and before a global's initial
 * value calls code that uses them.
 */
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

const COUNTER = `FUNCTION_BLOCK FA
VAR_STAT n : INT := 5; END_VAR
VAR_OUTPUT i : INT := n + 1; END_VAR
${init("n := n + 1;")}METHOD Get : INT Get := n; END_METHOD
END_FUNCTION_BLOCK
`;
const HOLDER = `FUNCTION_BLOCK FA
VAR_STAT n : INT := 5; END_VAR
METHOD Get : INT Get := n; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC
METHOD G : INT
VAR a : FA; END_VAR
G := a.Get();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION FI1 : INT
VAR a : FC; END_VAR
FI1 := a.G();
END_FUNCTION
FUNCTION FU : INT FU := FI1(); END_FUNCTION
`;
const KINDS = `TYPE
  LS : STRUCT a : INT := 4; b : ARRAY[0..2] OF INT := [7, 8, 9]; END_STRUCT;
  E1 : (e0, e2 := 3);
END_TYPE
FUNCTION_BLOCK FI
VAR z : INT := 2; END_VAR
METHOD PUBLIC Z1 : INT z := z + 1; Z1 := z; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FA
VAR_STAT CONSTANT K : INT := 3; END_VAR
VAR CONSTANT KI : INT := 10; END_VAR
VAR_STAT
  f : FI; m : INT := K + KI; st : LS; ar : ARRAY[0..K] OF INT := [1, 2, 3, 4];
  p : POINTER TO INT := ADR(st.b[1]); s : STRING := 'ab'; e : E1 := E1.e2;
  reg : ARRAY[0..3] OF POINTER TO FA; cnt : INT;
END_VAR
VAR id : INT; END_VAR
${init(`reg[cnt] := THIS; cnt := cnt + 1; id := cnt; m := m + e; st.a := st.a + 1;
ar[1] := ar[1] + 1; p^ := p^ + 1; f.Z1(); s := CONCAT(s, 'c');`)}METHOD Get : INT
VAR_INPUT i : INT; END_VAR
CASE i OF
  0: Get := m;
  1: Get := st.a * 10 + st.b[1];
  2: Get := ar[1];
  3: Get := f.Z1();
  4: Get := LEN(s);
  5: Get := reg[1]^.id * 10 + reg[0]^.id;
END_CASE
END_METHOD
END_FUNCTION_BLOCK
`;

interface RunCase {
  name: string;
  blocks: string;
  /** The globals and further POUs of the program. */
  source: string;
  main: string;
  expected: string;
}

const CASES: RunCase[] = [
  {
    name: "FB_init of a global instance, and its members' initial values",
    blocks: COUNTER,
    source: `TYPE LS : STRUCT b : FA; END_STRUCT END_TYPE
VAR_GLOBAL g : FA; h : LS; a : ARRAY[0..1] OF FA; END_VAR
`,
    main: "r[0] := g.Get(); r[1] := g.i;",
    expected: "9 6 0 0 0 0",
  },
  {
    name: "every kind of variable",
    blocks: KINDS,
    source: "VAR_GLOBAL g, h : FA; END_VAR\n",
    main: "FOR k := 0 TO 5 DO r[k] := g.Get(k); END_FOR",
    expected: "19 70 4 5 4 21",
  },
  {
    name: "a derived block",
    blocks: COUNTER,
    source: `FUNCTION_BLOCK FD EXTENDS FA
VAR_STAT m : INT := 50; END_VAR
${init("m := m + n;")}METHOD G2 : INT G2 := m; END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL g : FD; END_VAR
`,
    main: "r[0] := g.Get(); r[1] := g.G2();",
    expected: "6 56 0 0 0 0",
  },
  {
    name: "a global's initial value, by a METHOD and by FUNCTIONs",
    blocks: HOLDER,
    source:
      "VAR_GLOBAL g : FA; v : INT := g.Get(); w : INT := FU(); x : INT := w + 1; END_VAR\n",
    main: "r[0] := v; r[1] := w; r[2] := x;",
    expected: "5 5 6 0 0 0",
  },
  {
    name: "a block declared later, and an instance of the block itself",
    blocks: `FUNCTION_BLOCK FA
VAR_STAT z : FZ; one : FA; n : INT := 3; END_VAR
VAR_OUTPUT q : INT := 2; END_VAR
${init("z.k := z.k + n;")}METHOD Get : INT Get := z.k * 10 + one.q; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FZ
VAR_INPUT k : INT := 20; END_VAR
END_FUNCTION_BLOCK
`,
    source: "VAR_GLOBAL g : FA; END_VAR\n",
    main: "r[0] := g.Get();",
    expected: "262 0 0 0 0 0",
  },
];

const POINTS_AT_GLOBALS: RunCase = {
  name: "the address of a global variable and of a global instance",
  blocks: "",
  source: `FUNCTION_BLOCK FZ
VAR_INPUT k : INT := 20; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL x : INT := 9; z : FZ; END_VAR
FUNCTION_BLOCK FA
VAR_STAT p : POINTER TO INT := ADR(x); pz : POINTER TO FZ := ADR(z); END_VAR
${init("p^ := p^ + 1; pz^.k := pz^.k + 1;")}END_FUNCTION_BLOCK
VAR_GLOBAL g : FA; END_VAR
`,
  main: "r[0] := x; r[1] := z.k;",
  expected: "10 21 0 0 0 0",
};

describe.skipIf(!hasGpp)("VAR_STAT start values of global blocks", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-static-start-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each([
    ...CASES.flatMap((c, id) =>
      [false, true].map((library) => ({ ...c, id, library })),
    ),
    { ...POINTS_AT_GLOBALS, id: CASES.length, library: false },
  ])(
    "$name (blocks in a library: $library)",
    ({ blocks, source, main, expected, id, library }) => {
      const libraries: StlibArchive[] = [];
      if (library) {
        const built = compileStlib([{ fileName: "LA.st", source: blocks }], {
          name: "LA",
          version: "1.0.0",
          namespace: "la",
          features: FEATURES,
        });
        expect(built.errors).toEqual([]);
        libraries.push(
          loadStlibArchive(
            JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
          ),
        );
      }
      const program = `${source}PROGRAM Main
VAR_OUTPUT r : ARRAY[0..5] OF INT; END_VAR
VAR k : INT; END_VAR
${main}
END_PROGRAM
`;
      const r = compile(library ? program : blocks + program, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        libraries,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `static_start_${id}_${library}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 6; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out).toBe(expected);
    },
    120_000,
  );
});
