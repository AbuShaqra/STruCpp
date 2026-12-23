// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: accepted uses of a library's FUNCTIONs and STRUCTs that g++ refused:
 * a FUNCTION called in a global's initial value, `=` and `<>` of STRUCTs, and
 * a UNION member given to an in-out or output.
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

const LIBRARY = `TYPE EN : (E0, E1 := 5); END_TYPE
TYPE IN1 : STRUCT x : INT; y : REAL; END_STRUCT END_TYPE
TYPE AI : ARRAY[0..1] OF IN1; END_TYPE
TYPE ST : STRUCT a : INT := 1; s : STRING(5); e : EN; i : IN1; v : ARRAY[0..2] OF INT; w : AI; END_STRUCT END_TYPE
TYPE ST2 : ST; END_TYPE
TYPE SB : STRUCT f1 : BIT; f2 : BIT; n : BYTE; END_STRUCT END_TYPE
TYPE UU : UNION a : INT; b : WORD; s : IN1; v : ARRAY[0..1] OF INT; END_UNION END_TYPE
FUNCTION LF : INT
VAR_INPUT x, y : INT; END_VAR
LF := x + y;
END_FUNCTION
FUNCTION LS : IN1
VAR_INPUT x : INT; END_VAR
LS.x := x;
END_FUNCTION
FUNCTION LI : INT
VAR_INPUT i : INT; END_VAR
VAR_IN_OUT x : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
x := x + i; o := x * 2;
END_FUNCTION
FUNCTION LA1 : INT
VAR_IN_OUT x : ARRAY[0..1] OF INT; END_VAR
x[1] := x[0] + 2;
END_FUNCTION
`;
const library = (): StlibArchive => {
  const r = compileStlib([{ source: LIBRARY, fileName: "LA.st" }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
    stNamespace: "LA",
    features: ["+union", "+bit_type"],
  });
  expect(r.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(r.archive)));
};
const changes = [
  "q.a := 2",
  "q.s := 'x'",
  "q.e := EN.E1",
  "q.i.y := 1.5",
  "q.v[2] := 3",
  "q.w[1].x := 4",
];

const PROGRAMS: Array<[string, string, string]> = [
  [
    "a library FUNCTION in the initial value of a global",
    `VAR_GLOBAL
  w : INT := v + 1; v : INT := LF(1, 2); u : INT := LF(w, w);
  s : IN1 := LS(2); a : ARRAY[0..1] OF INT := [LA.LF(3, 4), 1];
END_VAR
VAR_GLOBAL CONSTANT k : INT := LF(4, 5); END_VAR
PROGRAM Main
VAR r : ARRAY[0..5] OF INT; END_VAR
r[0] := v; r[1] := w; r[2] := u; r[3] := s.x; r[4] := a[0]; r[5] := k;
END_PROGRAM
`,
    "3 4 8 2 7 9",
  ],
  [
    "`=` and `<>` of library STRUCTs",
    `TYPE SW : STRUCT k : ST; END_STRUCT END_TYPE
PROGRAM Main
VAR p, q, z : ST; p2 : ST2; b1, b2 : SB; o1, o2 : SW; n : INT; r : ARRAY[0..5] OF INT; END_VAR
r[0] := SEL(p = q AND p = p2 AND b1 = b2 AND o1 = o2, 0, 1);
${changes.map((c) => `${c}; IF p <> q AND NOT (p = q) THEN n := n + 1; END_IF q := z;`).join("\n")}
r[1] := n;
b2.f2 := TRUE; r[2] := SEL(b1 = b2, 0, 1);
o2.k.w[0].y := 5.0; r[3] := SEL(o1 = o2, 0, 1);
END_PROGRAM
`,
    `1 ${changes.length} 0 0 0 0`,
  ],
  [
    "a UNION member given to an in-out or output",
    `PROGRAM Main
VAR u, u2 : UU; ar : ARRAY[0..1] OF UU; r : ARRAY[0..5] OF INT; END_VAR
u.a := 5; LI(i := 2, x := u.a, o => u2.a); r[0] := u.a; r[1] := u2.a;
ar[1].s.x := 5; LI(i := 1, x := ar[1].s.x); r[2] := ar[1].s.x;
u.v[0] := 3; LA1(u.v); r[3] := u.v[1];
END_PROGRAM
`,
    "7 14 6 5 0 0",
  ],
];

it("refuses a library FUNCTION in a STRUCT field's default, as the program's own", () => {
  const r = compile(
    "TYPE S : STRUCT q : INT := LF(1, 2); END_STRUCT END_TYPE\nPROGRAM Main\nVAR s : S; END_VAR\nEND_PROGRAM\n",
    { libraries: [library()] },
  );
  expect(r.errors.map((e) => e.message)).toEqual([
    "The default of STRUCT field 'S.q' must be a constant expression: 'LF' is a FUNCTION call",
  ]);
});

describe.skipIf(!hasGpp)("a library's values in a program (g++)", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-lib-values-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(PROGRAMS.map(([title, st, out], i) => ({ title, st, out, i })))(
    "$title",
    ({ st, out, i }) => {
      const r = compile(st, {
        headerFileName: "generated.hpp",
        libraries: [library()],
        features: [
          "+struct_compare",
          "+union",
          "+bit_type",
          "+library_namespaces",
        ],
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `library_values_${i}`,
        mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 6; i++) std::cout << p.R[i].get() << " ";
  return 0;
}
`,
      });
      expect(stdout.trim()).toBe(out);
    },
  );
});
