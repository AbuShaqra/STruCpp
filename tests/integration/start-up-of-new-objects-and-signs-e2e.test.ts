// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * FB_init of the objects `__NEW` makes and of the instances a result holds, and
 * the sign of a negated unsigned integer.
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
).features
  // Its blocks and STRUCTs have no enable_dynamic_creation, and it creates arrays of them
  .filter(
    (f) =>
      f !== "dynamic_creation_attribute" && f !== "no_new_user_type_arrays",
  )
  .map((f) => `+${f.replace(/^\+/, "")}`);

/** Title, libraries (each may use the ones before it), program, printed `r`. */
const RUNS: Array<[string, Array<[string, string]>, string, string]> = [
  [
    "a negated unsigned integer",
    [],
    `TYPE T : STRUCT a : LINT := -KU; b : BOOL := -KU < 0; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KU : UDINT := 5; KN : LINT := -KU; END_VAR
PROGRAM Main
VAR r : ARRAY[0..18] OF DINT; ud : UDINT := 5; ul : ULINT := 7; dw : DWORD := 5; u : UINT := 5; us : USINT := 5; ue : UDINT := 2; l : LINT; d : DINT; m : LINT; k : DINT; re : LREAL; t : T; END_VAR
l := -ud; r[0] := LINT_TO_DINT(l); r[1] := BOOL_TO_INT(-ud < 0); l := -ul; r[2] := LINT_TO_DINT(l); r[3] := BOOL_TO_INT(-ul < 0); l := -(ud + ue); r[4] := LINT_TO_DINT(l); l := -dw; r[5] := LINT_TO_DINT(l); d := -u; r[6] := d; r[7] := BOOL_TO_INT(-u < 0); d := -us; r[8] := d; d := -5; r[9] := BOOL_TO_INT(-ud = d); re := -ud; r[10] := LREAL_TO_INT(re); r[11] := LINT_TO_DINT(t.a); r[12] := BOOL_TO_INT(t.b); r[13] := LINT_TO_DINT(KN); d := -KU; r[14] := d; ud := 4294967291; d := -ud; r[15] := d; FOR k := 0 TO -ue BY -1 DO r[16] := r[16] + 1; END_FOR; l := MAX(-ue, 0); r[17] := LINT_TO_DINT(l); l := ABS(-ue); r[18] := LINT_TO_DINT(l);
END_PROGRAM
`,
    "-5 1 -7 1 -7 -5 -5 1 -5 1 -5 -5 1 -5 -5 5 3 0 2",
  ],
  [
    "a STRUCT __NEW makes",
    [],
    `TYPE ST : STRUCT n : INT := 3; END_STRUCT END_TYPE FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FBN VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 4; END_METHOD END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; n : INT := 2; END_STRUCT END_TYPE TYPE SJ : STRUCT f : FBI(p := 9); END_STRUCT END_TYPE
FUNCTION FSI : SI FSI.n := 7; END_FUNCTION
FUNCTION_BLOCK FO VAR_INPUT f : FBI; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; p : POINTER TO SI; END_VAR
p := __NEW(SI); r[0] := p^.f.q; r[1] := p^.n; __DELETE(p);
END_PROGRAM
`,
    "4 2",
  ],
  [
    "a STRUCT with init arguments",
    [],
    `TYPE ST : STRUCT n : INT := 3; END_STRUCT END_TYPE FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FBN VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 4; END_METHOD END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; n : INT := 2; END_STRUCT END_TYPE TYPE SJ : STRUCT f : FBI(p := 9); END_STRUCT END_TYPE
FUNCTION FSI : SI FSI.n := 7; END_FUNCTION
FUNCTION_BLOCK FO VAR_INPUT f : FBI; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; p : POINTER TO SJ; END_VAR
p := __NEW(SJ); r[0] := p^.f.q; __DELETE(p);
END_PROGRAM
`,
    "9",
  ],
  [
    "a STRUCT a FUNCTION returns",
    [],
    `TYPE ST : STRUCT n : INT := 3; END_STRUCT END_TYPE FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FBN VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 4; END_METHOD END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; n : INT := 2; END_STRUCT END_TYPE TYPE SJ : STRUCT f : FBI(p := 9); END_STRUCT END_TYPE
FUNCTION FSI : SI FSI.n := 7; END_FUNCTION
FUNCTION_BLOCK FO VAR_INPUT f : FBI; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : SI; END_VAR
x := FSI(); r[0] := x.f.q; r[1] := x.n;
END_PROGRAM
`,
    "4 7",
  ],
  [
    "an ARRAY __NEW makes, and none",
    [],
    `TYPE ST : STRUCT n : INT := 3; END_STRUCT END_TYPE FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK FUNCTION_BLOCK FBN VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 4; END_METHOD END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; n : INT := 2; END_STRUCT END_TYPE TYPE SJ : STRUCT f : FBI(p := 9); END_STRUCT END_TYPE
FUNCTION FSI : SI FSI.n := 7; END_FUNCTION
FUNCTION_BLOCK FO VAR_INPUT f : FBI; END_VAR END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; p : POINTER TO SI; END_VAR
p := __NEW(SI, 3); r[0] := p[2].f.q; p := __NEW(SI, 0); r[1] := BOOL_TO_INT(p = 0);
END_PROGRAM
`,
    "4 1",
  ],
  [
    "a library's blocks and STRUCTs",
    [
      [
        "LA",
        `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 4; END_METHOD END_FUNCTION_BLOCK TYPE SI : STRUCT f : FBN; n : INT := 2; END_STRUCT END_TYPE FUNCTION FL : SI FL.n := 7; END_FUNCTION FUNCTION FM : INT VAR p : POINTER TO SI; END_VAR p := __NEW(SI); FM := p^.f.q; __DELETE(p); END_FUNCTION
`,
      ],
    ],
    `PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; x : LA.SI; p : POINTER TO LA.SI; pf : POINTER TO LA.FBN; END_VAR
x := LA.FL(); r[0] := x.f.q + x.n; r[1] := LA.FM(); p := __NEW(LA.SI); r[2] := p^.f.q; pf := __NEW(LA.FBN); r[3] := pf^.q;
END_PROGRAM
`,
    "11 4 4 4",
  ],
  [
    "a block a FUNCTION returns",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 4; END_METHOD END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; n : INT := 2; END_STRUCT END_TYPE
FUNCTION FV : FBN ; END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; x : FBN; END_VAR
x := FV(); r[0] := x.q;
END_PROGRAM
`,
    "4",
  ],
  [
    "a STRUCT a METHOD and a PROPERTY return",
    [],
    `FUNCTION_BLOCK FBN VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR q := 4; END_METHOD END_FUNCTION_BLOCK
TYPE SI : STRUCT f : FBN; n : INT := 2; END_STRUCT END_TYPE
FUNCTION_BLOCK O METHOD FV : SI ; END_METHOD PROPERTY pp : SI GET ; END_GET END_PROPERTY END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; x : SI; o1 : O; END_VAR
x := o1.FV(); r[0] := x.f.q; x := o1.pp; r[1] := x.f.q;
END_PROGRAM
`,
    "4 4",
  ],
  [
    "init arguments in __NEW",
    [],
    `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; p1 : POINTER TO FBI; k : INT := 6; END_VAR
p1 := __NEW(FBI(p := k + 1)); r[0] := p1^.q; p1 := __NEW(FBI(8)); r[1] := p1^.q; p1 := __NEW(FBI(p := 3), 2); r[2] := p1[1].q;
END_PROGRAM
`,
    "7 8 3",
  ],
  [
    "one argument list for each element",
    [],
    `FUNCTION_BLOCK FBI VAR_OUTPUT q : INT; END_VAR METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR q := p; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..1] OF FBI[(p := 1), (p := 2)]; END_VAR
r[0] := a[1].q;
END_PROGRAM
`,
    "2",
  ],
];

const librariesOf = (sources: Array<[string, string]>): StlibArchive[] => {
  const archives: StlibArchive[] = [];
  for (const [name, source] of sources) {
    const built = compileStlib([{ fileName: `${name}.st`, source }], {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      stNamespace: name,
      dependencies: [...archives],
      features: FEATURES,
    });
    expect(built.errors).toEqual([]);
    archives.push(
      loadStlibArchive(
        JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
      ),
    );
  }
  return archives;
};

describe.skipIf(!hasGpp)("start up of new objects and signs (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-start-up-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(RUNS)("%s", (title, libraries, source, expected) => {
    const result = compile(source, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries: librariesOf(libraries),
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const count = expected.split(" ").length;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `t_${title.replace(/\W/g, "_")}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
    });
    expect(out.trim()).toBe(expected);
  });
});
