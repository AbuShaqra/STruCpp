// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Pointer and reference members reached through a returned pointer
 * (`f.GS()^.p := ADR(i)`, `f.GS()^.p^`), and METHODs returning a POINTER TO
 * a subrange: refusals and g++ runs, from sources and from a library.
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

const POINTERS = `TYPE LA_E : (E0, E1, E2); END_TYPE
TYPE LA_SR : INT (0..10); END_TYPE
TYPE LA_AP : POINTER TO INT; END_TYPE
TYPE LA_N : STRUCT p : POINTER TO INT; k : INT := 6; END_STRUCT END_TYPE
TYPE LA_S : STRUCT p : POINTER TO INT; q : LA_AP; ps : POINTER TO LA_N; a : ARRAY[0..1] OF POINTER TO INT; pp : POINTER TO POINTER TO INT; rf : REFERENCE TO INT; n : LA_N; x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK LA_B
VAR s : LA_S; v : LA_SR := 4; e : LA_E := E1; END_VAR
VAR_OUTPUT pO : POINTER TO INT; END_VAR
METHOD GS : POINTER TO LA_S
GS := ADR(s);
END_METHOD
METHOD G : POINTER TO LA_SR
G := ADR(v);
END_METHOD
METHOD GE : POINTER TO LA_E
GE := ADR(e);
END_METHOD
METHOD Me : POINTER TO LA_B
Me := THIS;
END_METHOD
PROPERTY Q : POINTER TO LA_S
GET
Q := ADR(s);
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;
const NESTED = `TYPE LA_N : STRUCT k : INT := 6; w : WORD; END_STRUCT END_TYPE
TYPE LA_S : STRUCT ps : POINTER TO LA_N; pa : POINTER TO ARRAY[0..2] OF INT; pp : POINTER TO POINTER TO INT; s : STRING := 'abc'; pst : POINTER TO STRING; rn : REFERENCE TO LA_N; an : ARRAY[0..1] OF POINTER TO LA_N; pb : POINTER TO BYTE; END_STRUCT END_TYPE
FUNCTION_BLOCK LA_I
VAR_OUTPUT q : INT := 77; END_VAR
VAR n : INT; END_VAR
METHOD Me : INT
n := n + 1; Me := n;
END_METHOD
END_FUNCTION_BLOCK
TYPE LA_H : STRUCT pf : POINTER TO LA_I; END_STRUCT END_TYPE
FUNCTION_BLOCK LA_B
VAR s : LA_S; h : LA_H; f : LA_I; n : INT; END_VAR
METHOD GS : POINTER TO LA_S
n := n + 1; GS := ADR(s);
END_METHOD
METHOD GH : POINTER TO LA_H
h.pf := ADR(f); GH := ADR(h);
END_METHOD
METHOD Cnt : INT
Cnt := n;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION LA_IO : INT
VAR_IN_OUT x : INT; END_VAR
x := x + 1; LA_IO := x;
END_FUNCTION
`;

const messages = (statement: string): string[] => {
  const r = compile(
    `${NESTED}PROGRAM Main
VAR f : LA_B; i : INT; d : DINT; pd : POINTER TO DINT; a4 : ARRAY[0..3] OF INT; b : BOOL; END_VAR
${statement}
END_PROGRAM
`,
    { features: FEATURES },
  );
  return [...r.errors, ...r.warnings].map((e) => e.message);
};

describe("members reached through a returned pointer, in the checker", () => {
  it.each([
    ["f.GS()^.ps.k := 1;", "not a POINTER TO"],
    ["f.GS()^.s^ := 1;", "not STRING"],
    ["f.GS()^.rn^.k := 1;", "not LA_N"],
    ["f.GS()^.ps^.zz := 1;", "STRUCT 'LA_N' has no member 'zz'"],
    ["f.GS()^.pp^^ := 'a';", "Cannot assign STRING to INT"],
    [
      "f.GS()^.pb^.9 := TRUE;",
      "Bit index 9 is out of range for type BYTE (0..7)",
    ],
    ["f.GS()^.pa^ := a4;", "the bounds differ"],
    [
      "i := f.GS()^.ps;",
      "A POINTER TO value gives a 64-bit address, which INT cannot hold",
    ],
    [
      "i := f.GS()^.ps + 1;",
      "__XWORD gives a 64-bit address, which INT cannot hold",
    ],
  ])("reports %s", (statement, part) => {
    expect(messages(statement).join("\n")).toContain(part);
  });
});

const CASES = [
  {
    name: "pointer members",
    library: POINTERS,
    declarations:
      "f : LA_B; i : INT := 3; j : INT := 40; n : LA_N; pi : POINTER TO INT; sr : LA_SR; e : LA_E;",
    body: `f.GS()^.p := ADR(i); r[0] := f.GS()^.p^; f.GS()^.p^ := 9; r[1] := i;
f.GS()^.q := ADR(j); r[2] := f.GS()^.q^; f.GS()^.ps := ADR(n); n.p := ADR(i); r[3] := f.GS()^.ps^.p^ + f.GS()^.ps^.k;
f.GS()^.a[1] := ADR(j); r[4] := f.GS()^.a[1]^; f.GS()^.n.p := ADR(i); r[5] := f.GS()^.n.p^;
pi := f.GS()^.p; r[6] := pi^; pi := f.Q^.a[1]; r[7] := pi^; 
IF f.GS()^.p = ADR(i) AND f.GS()^.p <> 0 THEN r[8] := 1; END_IF
f.GS()^.p := f.GS()^.q; f.GS()^.p := 0; IF f.GS()^.p = 0 THEN r[9] := 1; END_IF
f.GS()^.rf REF= j; r[10] := f.GS()^.rf; f.GS()^.rf := 41; r[11] := j; f.GS()^.x := f.GS()^.q^ + 1; r[12] := f.GS()^.x;`,
    count: 13,
    expected: "3 9 40 15 40 9 9 40 1 1 40 41 42",
  },
  {
    name: "pointers to a subrange or an enumeration",
    library: POINTERS,
    declarations:
      "f : LA_B; sr : LA_SR; e : LA_E; p : POINTER TO LA_SR; pe : POINTER TO LA_E;",
    body: `r[0] := f.G()^; f.G()^ := 7; r[1] := f.G()^ + 1; sr := f.G()^; r[2] := sr; p := f.G(); r[3] := p^; p^ := 2; r[4] := f.G()^;
r[5] := f.GE()^; f.GE()^ := E2; r[6] := f.GE()^; e := f.GE()^; r[7] := e; IF f.GE()^ = E2 THEN r[8] := 1; END_IF`,
    count: 9,
    expected: "4 8 7 7 2 1 2 2 1",
  },
  {
    name: "STRUCTs, arrays and blocks behind them",
    library: NESTED,
    declarations:
      "f : LA_B; n, m : LA_N; a : ARRAY[0..2] OF INT := [1, 2, 3]; i : INT := 5; pi : POINTER TO INT; st : STRING := 'xyz'; b : BYTE;",
    body: `f.GS()^.ps := ADR(n); f.GS()^.ps^.k := 8; r[0] := n.k; f.GS()^.ps^.w.3 := TRUE; r[1] := n.w;
f.GS()^.pa := ADR(a); f.GS()^.pa^[1] := 20; r[2] := a[1] + f.GS()^.pa^[2]; pi := ADR(i); f.GS()^.pp := ADR(pi); r[3] := f.GS()^.pp^^;
f.GS()^.pp^^ := 6; r[4] := i; f.GS()^.pst := ADR(st); IF f.GS()^.pst^ = 'xyz' THEN r[5] := 1; END_IF
f.GS()^.rn REF= m; f.GS()^.rn.k := 33; r[6] := m.k + f.GS()^.rn.k; f.GS()^.an[1] := ADR(m); r[7] := f.GS()^.an[1]^.k;
IF f.GS()^.ps^.w.3 THEN r[8] := f.Cnt(); END_IF
r[9] := LA_IO(f.GS()^.ps^.k); r[10] := LA_IO(f.GS()^.pp^^) + i; r[11] := f.GH()^.pf^.q; a := f.GS()^.pa^; a[0] := 50; r[12] := f.GS()^.pa^[0]; f.GS()^.pa^ := a; pi := f.GS()^.pp^ + 0; r[13] := pi^; pi := ADR(f.GS()^.pa^[2]); r[14] := pi^; f.GS()^.pp^ := ADR(a[0]) + SIZEOF(INT); r[15] := f.GS()^.pp^^; r[16] := f.GH()^.pf^.Me() + f.GH()^.pf^.Me();`,
    count: 17,
    expected: "8 8 23 5 6 1 66 33 17 9 14 77 50 7 3 20 3",
  },
];

describe.skipIf(!hasGpp)(
  "members reached through a returned pointer (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-returned-"));
      pchPath = createPCH(tempDir);
    }, 120_000);
    afterAll(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    const run = (
      source: string,
      libraries: StlibArchive[],
      count: number,
      testName: string,
    ): string => {
      const r = compile(source, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        libraries,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  try {
    p.run();
    for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << p.R[i].get();
  } catch (const std::exception& e) {
    std::cout << e.what();
  }
}
`,
      }).trim();
    };

    it.each(
      CASES.flatMap((c) =>
        [false, true].map((library) => ({ ...c, archived: library })),
      ),
    )(
      "$name (from a library: $archived)",
      ({ library, archived, declarations, body, count, expected }) => {
        const main = `PROGRAM Main
VAR r : ARRAY[0..${count - 1}] OF DINT; ${declarations} END_VAR
${body}
END_PROGRAM
`;
        const libraries: StlibArchive[] = [];
        if (archived) {
          const built = compileStlib([{ fileName: "LA.st", source: library }], {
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
        expect(
          run(
            archived ? main : library + main,
            libraries,
            count,
            `ret_${CASES.findIndex((c) => c.body === body)}_${archived ? 1 : 0}`,
          ),
        ).toBe(expected);
      },
      180_000,
    );

    it("checks the range of a store through the returned pointer", () => {
      const main = `${POINTERS}PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : LA_B; i : INT := 99; END_VAR
f.G()^ := i;
END_PROGRAM
`;
      expect(run(main, [], 1, "ret_range")).toContain("99 outside 0..10");
    }, 180_000);
  },
);
