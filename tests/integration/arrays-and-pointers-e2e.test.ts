// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Pointer aliases, ARRAY pointees, references to ARRAYs and array literals
 * where a named or inline type was refused though its sibling form worked.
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

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

interface Case {
  name: string;
  /** Declarations before the PROGRAM; with `archived`, also run from a library. */
  library?: string;
  archived?: boolean;
  declarations: string;
  body: string;
  expected: string;
  /** Compiled with the default feature set instead of the TwinCAT one. */
  defaults?: boolean;
}

const count = (c: Case): number => c.expected.split(" ").length;
const program = (c: Case): string => `TYPE A1 : ARRAY[0..1] OF INT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..${count(c) - 1}] OF DINT; ${c.declarations} END_VAR
${c.body}
END_PROGRAM
`;

const FOR_POINTER_ALIAS: Case[] = [
  {
    name: "FOR over an alias of POINTER TO",
    archived: true,
    library: `TYPE PINT : POINTER TO INT; PP : PINT; RI : REFERENCE TO INT; END_TYPE
FUNCTION F : INT
VAR_INPUT s, e : PP; END_VAR
VAR q : PP; END_VAR
FOR q := s TO e BY SIZEOF(INT) DO F := F + q^; END_FOR
END_FUNCTION
FUNCTION_BLOCK B
VAR a : ARRAY[0..3] OF INT := [1, 2, 3, 4]; q : PINT; END_VAR
METHOD M : INT
FOR q := ADR(a[0]) TO ADR(a[3]) BY 2 DO M := M + q^; END_FOR
END_METHOD
END_FUNCTION_BLOCK
`,
    declarations:
      "a : ARRAY[0..3] OF INT := [1, 2, 3, 4]; b : B; q : PINT; ri : RI; i : INT;",
    body: `r[0] := F(ADR(a[0]), ADR(a[3])); r[1] := b.M();
FOR q := ADR(a[3]) TO ADR(a[0]) BY -2 DO r[2] := r[2] * 10 + q^; END_FOR
FOR q := ADR(a[0]) TO ADR(a[0]) + 6 BY 2 DO r[3] := r[3] * 10 + q^; END_FOR
ri REF= i; FOR ri := 0 TO 10 BY 2 DO r[4] := r[4] + 1; END_FOR`,
    expected: "10 10 4321 1234 6",
  },
];

const ADDRESS_SUMS: Case[] = [
  {
    name: "sums of addresses that balance as a whole",
    declarations:
      "y : INT := 6; z : INT := 7; xw : __XWORD; u : ULINT; p, p2 : POINTER TO INT; a : ARRAY[0..3] OF INT := [1, 2, 3, 4];",
    body: `xw := ADR(y) - 5; xw := ADR(y) - xw + ADR(y) - ADR(y); u := xw; r[0] := ULINT_TO_DINT(u);
u := ADR(y) + ADR(z) - ADR(y); IF u = ADR(z) THEN r[1] := 1; END_IF
u := 4 - ADR(y) + ADR(y); r[2] := ULINT_TO_DINT(u);
p := ADR(a[0]); p2 := ADR(a[2]); u := p2 - p + p2 - p; r[3] := ULINT_TO_DINT(u);
p2 := p + p2 - p; r[4] := p2^; p2 := (p + p2) - (p + 2); r[5] := p2^;
xw := ADR(y); p := ADR(y) + ADR(z) - xw; r[6] := p^; p := xw - ADR(y) + xw; r[7] := p^;
p := SEL(TRUE, ADR(y), ADR(y) + ADR(z) - ADR(y)); r[8] := p^;
IF p + ADR(y) - p = ADR(y) THEN r[9] := 1; END_IF`,
    expected: "5 1 4 8 3 2 7 6 7 1",
  },
  {
    name: "sums of addresses that balance as a whole, by default",
    defaults: true,
    declarations: "y : INT := 6; z : INT := 7; p, p2 : POINTER TO INT;",
    body: `p := ADR(y) + ADR(z) - ADR(y); r[0] := p^; p2 := ADR(y) - p + ADR(z); r[1] := p2^;`,
    expected: "7 6",
  },
];

const SAME_ARRAYS: Case[] = [
  {
    name: "references to ARRAY types of one shape",
    defaults: true,
    archived: true,
    library: `TYPE L1 : ARRAY[0..1] OF INT; L2 : ARRAY[0..1] OF INT; LR : REF_TO L2; END_TYPE
TYPE LS : STRUCT m : REF_TO L2; END_STRUCT END_TYPE
FUNCTION FI : INT
VAR_INPUT p : REF_TO L1; END_VAR
FI := p^[1];
END_FUNCTION
FUNCTION GR : REF_TO L2
VAR_INPUT p : REF_TO L2; END_VAR
GR := p;
END_FUNCTION
FUNCTION_BLOCK BR
VAR_INPUT i : REF_TO L1; END_VAR
VAR_OUTPUT o : REF_TO L1; END_VAR
o := i;
END_FUNCTION_BLOCK
`,
    declarations:
      "x : A1 := [1, 2]; y : L2 := [3, 4]; a : REF_TO A1; b : REF_TO L2; r2 : LR; s : LS; ar : ARRAY[0..1] OF REF_TO A1; f : BR; pa : REF_TO REF_TO A1; pb : REF_TO REF_TO L2;",
    body: `b := REF(y); a := b; r[0] := a^[1]; r2 := b; a := r2; r[1] := a^[0]; s.m := a; r[2] := s.m^[0]; ar[1] := s.m; r[3] := ar[1]^[1];
r[4] := FI(b); a := GR(REF(x)); r[5] := a^[1]; IF a <> b THEN r[6] := 1; END_IF
f(i := a, o => b); r[7] := b^[0]; pb := REF(b); pa := pb; r[8] := pa^^[1];`,
    expected: "4 3 3 4 4 2 1 1 2",
  },
  {
    name: "references to ARRAYs of STRUCTs, strings, enumerations and arrays, and inline ones",
    library: `TYPE S : STRUCT x : INT; END_STRUCT; E : (E0, E1); SA : INT(0..3); SB : INT(0..3); END_TYPE
TYPE B1 : ARRAY[0..1, 0..1] OF S; B2 : ARRAY[0..1, 0..1] OF S; C1 : ARRAY[0..1] OF B1; C2 : ARRAY[0..1] OF B2; END_TYPE
TYPE E1A : ARRAY[0..1] OF E; E2A : ARRAY[0..1] OF E; T1 : ARRAY[0..1] OF STRING(5); T2 : ARRAY[0..1] OF STRING(5); END_TYPE
TYPE U1 : ARRAY[0..1] OF SA; U2 : ARRAY[0..1] OF SB; END_TYPE
`,
    declarations:
      "c : C2; ca : REF_TO C1; cb : REF_TO C2; e : E2A := [E1, E1]; ea : REF_TO E1A; eb : REF_TO E2A; t : T2 := ['ab', 'cde']; ta : REF_TO T1; tb : REF_TO T2; u : U2; ua : REF_TO U1; ub : REF_TO U2; x : A1 := [8, 9]; xa : REF_TO A1; xi : REF_TO ARRAY[0..1] OF INT;",
    body: `cb := REF(c); ca := cb; ca^[1][0, 1].x := 7; r[0] := c[1][0, 1].x; eb := REF(e); ea := eb; r[1] := ea^[0]; tb := REF(t); ta := tb; r[2] := LEN(ta^[1]);
u[1] := 3; ub := REF(u); ua := ub; r[3] := ua^[1]; xa := REF(x); xi := xa; r[4] := xi^[0]; x[1] := 10; xa := xi; r[5] := xa^[1];`,
    expected: "7 1 3 3 8 10",
  },
];

const CASES: Case[] = [...FOR_POINTER_ALIAS, ...ADDRESS_SUMS, ...SAME_ARRAYS];

const diagnostics = (source: string, features = TWINCAT): string[] => {
  const r = compile(source, { features });
  return [...r.errors, ...r.warnings].map((e) => e.message);
};

describe("arrays and pointers, in the checker", () => {
  it("treats a FOR over an alias as the type it names", () => {
    const messages =
      diagnostics(`TYPE PINT : POINTER TO INT; RT : REF_TO INT; RI : REFERENCE TO INT; END_TYPE
PROGRAM Main
VAR p : PINT; t : RT; f : RI; n : INT; END_VAR
FOR p := 0 TO 10 DO n := n + 1; END_FOR
FOR t := 0 TO 10 DO n := n + 1; END_FOR
FOR f := 0 TO 10 DO n := n + 1; END_FOR
END_PROGRAM
`);
    expect(messages).toEqual([
      "FOR control variable 't' must be an integer type, got REF_TO INT",
      "FOR control variable 'f' is a REFERENCE TO INT: it steps only with BY",
      "FOR control variable 'p' is a POINTER TO INT, not an integer, and its end value is not an address",
    ]);
  });

  it.each([
    ["u := ADR(y) + ADR(y);", "can only be offset by + or - an integer"],
    ["u := 4 - ADR(y);", "can only be offset by + or - an integer"],
    ["u := ADR(y) + p + 4;", "can only be offset by + or - an integer"],
    ["u := (ADR(y) * 2) + ADR(y);", "can only be offset by + or - an integer"],
    [
      "u := ADR(y) + ADR(y) + ADR(y) - ADR(y);",
      "can only be offset by + or - an integer",
    ],
    ["i := ADR(y) - xw + ADR(y) - ADR(y);", "which INT cannot hold"],
    ["i := p + p - p;", "which INT cannot hold"],
    ["p := ADR(y) + ADR(i) - ADR(y) - ADR(i);", "is a byte count"],
  ])("refuses the address sum %s", (statement, part) => {
    expect(
      diagnostics(`PROGRAM Main
VAR y, i : INT; xw : __XWORD; u : ULINT; p : POINTER TO INT; END_VAR
${statement}
END_PROGRAM
`).join("\n"),
    ).toContain(part);
  });

  it.each([
    "a := REF(raw);",
    "a := ADR(raw);",
    "a := REF(sub);",
    "a := raws;",
    "a := subs;",
    "a := shifted;",
    "a := wide;",
    "a := scalar;",
    "scalar := a;",
  ])("refuses a REF_TO of an ARRAY stored otherwise: %s", (statement) => {
    const messages =
      diagnostics(`TYPE MI : INT; SR : INT(0..3); A1 : ARRAY[0..1] OF INT; AM : ARRAY[0..1] OF MI; AU : ARRAY[0..1] OF SR; AH : ARRAY[1..2] OF INT; AD : ARRAY[0..1] OF DINT; END_TYPE
PROGRAM Main
VAR a : REF_TO A1; raw : AM; sub : AU; raws : REF_TO AM; subs : REF_TO AU; shifted : REF_TO AH; wide : REF_TO AD; scalar : REF_TO INT; END_VAR
${statement}
END_PROGRAM
`);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/^Cannot assign REF_TO \w+ to REF_TO \w+: /);
  });
});

describe.skipIf(!hasGpp)("arrays and pointers (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  let built = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-arrays-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(
    CASES.flatMap((c) =>
      (c.archived === true ? [false, true] : [false]).map((fromLibrary) => ({
        ...c,
        fromLibrary,
      })),
    ),
  )("$name (from a library: $fromLibrary)", ({ fromLibrary, ...c }) => {
    const features = c.defaults === true ? [] : TWINCAT;
    const libraries: StlibArchive[] = [];
    if (fromLibrary) {
      const lib = compileStlib(
        [{ fileName: "LA.st", source: c.library ?? "" }],
        { name: "LA", version: "1.0.0", namespace: "la", features },
      );
      expect(lib.errors).toEqual([]);
      libraries.push(
        loadStlibArchive(
          JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
        ),
      );
    }
    const r = compile((fromLibrary ? "" : (c.library ?? "")) + program(c), {
      features,
      headerFileName: "generated.hpp",
      libraries,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `arrays_${built++}`,
      mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try {
    p.run();
    for (int i = 0; i < ${count(c)}; i++) std::cout << (i ? " " : "") << p.R[i].get();
  } catch (const std::exception& e) {
    std::cout << e.what();
  }
}
`,
    });
    expect(output.trim()).toBe(c.expected);
  });
});
