// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature fb_exit: `__DELETE` runs the FB_exit of the object, of the instances
 * it holds and of its bases. Each FB_exit appends a number to the global TR,
 * so the order of the calls is compared.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features
  // The blocks here have no enable_dynamic_creation
  .filter((f) => f !== "dynamic_creation_attribute")
  .map((f) => `+${f}`);
const OFF = FEATURES.filter((f) => f !== "+fb_exit");

const TRACE = `VAR_GLOBAL TR : ARRAY[0..63] OF INT; N : INT; END_VAR
FUNCTION T : BOOL VAR_INPUT x : INT; END_VAR TR[N] := x; N := N + 1; END_FUNCTION
`;
/** FL traces its `id`, with a FALSE flag; FA and FB_ hold some. */
const BLOCKS = `${TRACE}FUNCTION_BLOCK FL
VAR_INPUT id : INT := 7; END_VAR
METHOD FB_exit : BOOL
VAR_INPUT bInCopyCode : BOOL; END_VAR
T(id); IF bInCopyCode THEN T(-1); END_IF
END_METHOD
END_FUNCTION_BLOCK
TYPE ST : STRUCT a : INT; f1 : FL := (id := 21); fa : ARRAY[0..1] OF FL := [(id := 22), (id := 23)]; END_STRUCT; END_TYPE
TYPE AR : ARRAY[0..1] OF FL; END_TYPE
FUNCTION_BLOCK FA
VAR_INPUT i1 : FL := (id := 11); END_VAR
VAR m : ARRAY[1..2] OF FL := [(id := 12), (id := 13)]; s : ST; r : REFERENCE TO FL; p : POINTER TO FL; END_VAR
VAR_STAT shared : FL; END_VAR
METHOD FB_exit : BOOL
VAR_INPUT bInCopyCode : BOOL; END_VAR
T(1);
END_METHOD
METHOD MM : INT
VAR_INST vi : FL := (id := 14); END_VAR
MM := 1;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_ EXTENDS FA
VAR z : FL := (id := 31); END_VAR
METHOD FB_exit
T(2);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB_ END_FUNCTION_BLOCK
FUNCTION_BLOCK NX END_FUNCTION_BLOCK
FUNCTION_BLOCK FD EXTENDS NX
METHOD FB_exit
T(99);
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK HO VAR l : FL := (id := 41); END_VAR END_FUNCTION_BLOCK
`;
const OF_A = "1 11 12 13 21 22 23 14";
const OF_B = `2 31 ${OF_A}`;

/** Title, declarations before the PROGRAM, its variables, its body, the trace. */
const RUNS: Array<[string, string, string, string, string]> = [
  [
    "own, then held in declaration order; NULL after it",
    BLOCKS,
    "p : POINTER TO FA;",
    "p := __NEW(FA); __DELETE(p); IF p <> 0 THEN T(-5); END_IF __DELETE(p); T(1000);",
    `${OF_A} 1000`,
  ],
  [
    "a derived block behind a pointer to its base",
    BLOCKS,
    "p : POINTER TO FA;",
    "p := __NEW(FB_); __DELETE(p);",
    OF_B,
  ],
  [
    "an inherited FB_exit",
    BLOCKS,
    "p : POINTER TO FC;",
    "p := __NEW(FC); __DELETE(p);",
    OF_B,
  ],
  [
    "a block that only holds one",
    BLOCKS,
    "p : POINTER TO HO;",
    "p := __NEW(HO); __DELETE(p);",
    "41",
  ],
  [
    "that of the object where the declared block has none",
    BLOCKS,
    "p : POINTER TO NX; i : POINTER TO INT;",
    "p := __NEW(FD); __DELETE(p); i := __NEW(INT, 3); __DELETE(i); T(1000);",
    "99 1000",
  ],
  [
    "THIS in a METHOD, of a derived object and by an INTERFACE too, and in a body",
    `${TRACE}INTERFACE IE METHOD Dispose : BOOL END_METHOD END_INTERFACE
FUNCTION_BLOCK ABSTRACT EB IMPLEMENTS IE
VAR k : INT := 5; END_VAR
METHOD FINAL Dispose : BOOL
k := k + 1; T(k); __DELETE(THIS); Dispose := TRUE;
END_METHOD
METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR T(1); END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK ED EXTENDS EB
METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR T(2); END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK EO
METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR T(3); END_METHOD
IF TRUE THEN __DELETE((THIS)); END_IF
END_FUNCTION_BLOCK
`,
    "p : POINTER TO ED; i : IE; o : POINTER TO EO;",
    `p := __NEW(ED); IF p^.Dispose() THEN T(1000); END_IF
p := __NEW(ED); i := p^; IF i.Dispose() THEN T(1001); END_IF
o := __NEW(EO); o^(); T(1002);`,
    "6 2 1 1000 6 2 1 1001 3 1002",
  ],
  [
    "THIS and a pointer member in a GET, a SET and an ACTION",
    `${TRACE}FUNCTION_BLOCK EG
VAR m : POINTER TO INT; me : POINTER TO EG; END_VAR
METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR T(1); END_METHOD
PROPERTY G : INT GET G := 3; __DELETE(THIS); END_GET SET __DELETE(THIS); END_SET END_PROPERTY
PROPERTY GM : INT GET __DELETE(m); __DELETE(THIS^.m); GM := 4; END_GET END_PROPERTY
METHOD Act : INT __DELETE(THIS); Act := 5; END_METHOD
METHOD Own : INT me := THIS; __DELETE(me); Own := 6; END_METHOD
END_FUNCTION_BLOCK
`,
    "p : POINTER TO EG;",
    `p := __NEW(EG); T(p^.GM); T(p^.G);
p := __NEW(EG); p^.G := 1; p := __NEW(EG); T(p^.Act()); p := __NEW(EG); T(p^.Own());`,
    "4 1 3 1 1 5 1 6",
  ],
  [
    "a STRUCT and an ARRAY TYPE",
    BLOCKS,
    "s : POINTER TO ST; a : POINTER TO AR;",
    "s := __NEW(ST); __DELETE(s); T(1000); a := __NEW(AR); __DELETE(a);",
    "21 22 23 1000 7 7",
  ],
  [
    "a global pointer, an element and a REFERENCE TO one",
    `${BLOCKS}VAR_GLOBAL gp : POINTER TO FA; END_VAR
FUNCTION FF : INT VAR_IN_OUT q : POINTER TO FL; END_VAR __DELETE(q); FF := 1; END_FUNCTION
`,
    "q : ARRAY[0..1] OF POINTER TO FL; r : REFERENCE TO POINTER TO FL;",
    `gp := __NEW(FB_); __DELETE(gp); T(1000);
q[1] := __NEW(FL); __DELETE(q[1]); T(1001);
q[0] := __NEW(FL); r REF= q[0]; __DELETE(r); T(1002); q[0] := __NEW(FL); FF(q[0]);
IF gp <> 0 OR q[0] <> 0 OR q[1] <> 0 THEN T(-5); END_IF`,
    `${OF_B} 1000 7 1001 7 1002 7`,
  ],
  [
    "an ABSTRACT one, PRIVATE ones and an explicit call",
    `${TRACE}FUNCTION_BLOCK ABSTRACT BA METHOD ABSTRACT FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK FINAL BF EXTENDS BA METHOD OVERRIDE FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR T(1); END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK P1 METHOD PRIVATE FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR T(2); END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK P2 EXTENDS P1 METHOD PROTECTED FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR T(3); END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK P3 EXTENDS P2 METHOD FB_exit SUPER^.FB_exit(FALSE); T(4); END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK P4 EXTENDS P3 VAR h : P1; END_VAR METHOD FB_exit T(5); END_METHOD END_FUNCTION_BLOCK
`,
    "a : POINTER TO BA; p : POINTER TO P1; x : P4;",
    "a := __NEW(BF); __DELETE(a); T(1000); p := __NEW(P2); __DELETE(p); T(1001); p := __NEW(P3); __DELETE((p)); T(1002); x.FB_exit();",
    "1 1000 3 2 1001 3 4 3 2 1002 5",
  ],
  [
    "an FB_exit that frees the next object",
    `${TRACE}FUNCTION_BLOCK NODE
VAR_INPUT id : INT; next : POINTER TO NODE; END_VAR
METHOD FB_exit
T(id); __DELETE(next); T(id + 10);
END_METHOD
END_FUNCTION_BLOCK
`,
    "n : POINTER TO NODE;",
    "n := __NEW(NODE); n^.id := 1; n^.next := __NEW(NODE); n^.next^.id := 2; __DELETE(n);",
    "1 2 12 11",
  ],
  [
    "nothing at the end of a FUNCTION, nor for an ACTION of the name",
    `${BLOCKS}FUNCTION FF : INT VAR l : FL; END_VAR VAR_TEMP t1 : FL; END_VAR FF := l.id; END_FUNCTION
FUNCTION_BLOCK AC VAR n1 : INT; END_VAR END_FUNCTION_BLOCK
ACTION AC.FB_exit T(8); END_ACTION
`,
    "a : POINTER TO AC;",
    "FF(); a := __NEW(AC); __DELETE(a); T(1000);",
    "1000",
  ],
];

const L1 = `${TRACE}FUNCTION_BLOCK LA VAR_INPUT id : INT := 7; END_VAR METHOD FB_exit : BOOL VAR_INPUT bInCopyCode : BOOL; END_VAR T(id); END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK LH VAR m : LA := (id := 8); END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK LI EXTENDS LH END_FUNCTION_BLOCK
TYPE LS : STRUCT f : LA := (id := 9); k : INT; END_STRUCT; END_TYPE
TYPE LAR : ARRAY[0..1] OF LA; END_TYPE
FUNCTION FREE : BOOL VAR_IN_OUT p : POINTER TO LA; END_VAR __DELETE(p); END_FUNCTION
`;
const L2 = `FUNCTION_BLOCK MA EXTENDS LA VAR h : LI; END_VAR METHOD FB_exit T(50); END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK MP EXTENDS LH END_FUNCTION_BLOCK
FUNCTION_BLOCK MN END_FUNCTION_BLOCK
TYPE MS EXTENDS LS : STRUCT g : LH; END_STRUCT; END_TYPE
`;
const USER = `FUNCTION_BLOCK PA EXTENDS MA VAR s : MS; END_VAR METHOD FB_exit T(60); END_METHOD END_FUNCTION_BLOCK
TYPE PS EXTENDS LS : STRUCT q : LA := (id := 70); END_STRUCT; END_TYPE
PROGRAM Main
VAR a : POINTER TO LA; h : POINTER TO LH; s : POINTER TO LS; ar : POINTER TO LAR; ms : POINTER TO MS; ps : POINTER TO PS; mp : POINTER TO MP; END_VAR
a := __NEW(PA); __DELETE(a); T(1000);
h := __NEW(LI); __DELETE(h); T(1001);
s := __NEW(LS); __DELETE(s); T(1002);
ar := __NEW(LAR); __DELETE(ar); T(1003);
ms := __NEW(MS); __DELETE(ms); T(1004);
ps := __NEW(PS); __DELETE(ps); T(1005);
mp := __NEW(MP); __DELETE(mp); T(1006);
a := __NEW(MA); FREE(a);
END_PROGRAM
`;
const LIBRARY_ORDER =
  "60 9 8 50 8 7 1000 8 1001 9 1002 7 7 1003 9 8 1004 9 70 1005 8 1006 50 8 7";
const NO_CALLS = "1000 1001 1002 1003 1004 1005 1006";

function library(
  name: string,
  source: string,
  features: string[],
  dependencies: StlibArchive[] = [],
): StlibArchive {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    dependencies,
    features,
  });
  if (r.errors.length > 0) {
    throw new Error(r.errors.map((e) => e.message).join("\n"));
  }
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
}

describe.skipIf(!hasGpp)("FB_exit on __DELETE (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  let on: StlibArchive[];
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-fb-exit-"));
    pchPath = createPCH(tempDir);
    const l1 = library("L1", L1, FEATURES);
    on = [l1, library("L2", L2, FEATURES, [l1])];
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const trace = (
    testName: string,
    source: string,
    options: Parameters<typeof compile>[1],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      ...(options?.threaded === true
        ? { extraFlags: ["-DSTRUCPP_THREADED", "-pthread"] }
        : {}),
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < strucpp::N.get(); i++) std::cout << (i ? " " : "") << strucpp::TR[i].get();
}
`,
    }).trim();
  };

  it.each(RUNS)("%s", (title, declarations, vars, body, expected) => {
    const source = `${declarations}PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;
    const name = `t_${title.replace(/\W/g, "_")}`;
    expect(trace(name, source, { features: FEATURES })).toBe(expected);
  });

  it("never runs with the feature off", () => {
    const source = `${BLOCKS}PROGRAM Main VAR p : POINTER TO FA; END_VAR p := __NEW(FB_); __DELETE(p); T(1000); END_PROGRAM`;
    expect(trace("off", source, { features: OFF })).toBe("1000");
  });

  it("library blocks and STRUCTs, also below the program's own", () => {
    expect(
      trace("libraries", USER, { features: FEATURES, libraries: on }),
    ).toBe(LIBRARY_ORDER);
    expect(trace("one_unit", L1 + L2 + USER, { features: FEATURES })).toBe(
      LIBRARY_ORDER,
    );
  });

  it("in a threaded build", () => {
    const source = `${BLOCKS}VAR_GLOBAL gp : POINTER TO FA; END_VAR
PROGRAM Main gp := __NEW(FB_); __DELETE(gp); IF gp <> 0 THEN T(-5); END_IF END_PROGRAM`;
    expect(
      trace("threaded", source, { features: FEATURES, threaded: true }),
    ).toBe(OF_B);
  });

  it("does not run in the program with the feature off, but in a library compiled with it", () => {
    expect(trace("user_off", USER, { features: OFF, libraries: on })).toBe(
      `${NO_CALLS} 50 8 7`,
    );
  });

  it("runs the program's own over blocks whose archive records none", () => {
    const l1 = library("L1", L1, OFF);
    expect(
      trace("unrecorded", USER, {
        features: FEATURES,
        libraries: [l1, library("L2", L2, OFF, [l1])],
      }),
    ).toBe(`60 ${NO_CALLS}`);
  });

  it("runs at a __DELETE in a test file", () => {
    const { stdout, exitCode } = runE2ETestPipeline({
      sourceST: `${BLOCKS}PROGRAM Main END_PROGRAM`,
      testST: `TEST 'delete'
VAR p : POINTER TO FD; l : FL; END_VAR
p := __NEW(FD); __DELETE(p);
ASSERT_EQ(N, 1); ASSERT_EQ(TR[0], 99);
END_TEST`,
      isTestBuild: true,
      compileOptions: { features: FEATURES },
      passSourceAst: true,
      testFeatures: FEATURES,
    });
    expect(stdout).toContain("1 passed, 0 failed");
    expect(exitCode).toBe(0);
  });
});
