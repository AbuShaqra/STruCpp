// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of PROPERTYs in chained assignments, and of STRUCT defaults that name
 * a constant or another field of the STRUCT.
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

const messages = (
  source: string,
  options: Record<string, unknown> = {},
): string[] => compile(source, options).errors.map((e) => e.message);

const BLOCK = (method = ""): string => `FUNCTION_BLOCK B VAR a : INT; END_VAR
PROPERTY PUBLIC P : INT GET P := a * 10; END_GET SET a := P; END_SET END_PROPERTY
METHOD PUBLIC M : INT VAR x : INT; END_VAR ${method} M := x; END_METHOD
END_FUNCTION_BLOCK`;
const MAIN = (body: string): string => `PROGRAM Main
VAR R : ARRAY[0..3] OF INT; b, c : B; p : POINTER TO B; ar : ARRAY[0..1] OF B; x, y : INT; rf : REFERENCE TO B; END_VAR
p := ADR(b); rf REF= b; ${body}
END_PROGRAM`;
const LATER =
  "PROPERTY 'P' can only be the first target of a chained assignment; write an assignment of its own for it";
const FIELD = (field: string, read: string): string =>
  `The default of STRUCT field '${field}' must be a constant expression: '${read}' is a field of the STRUCT, not a constant`;

describe("a PROPERTY in a chained assignment", () => {
  it.each([
    "x := b.P := 4;",
    "x := y := b.P := 4;",
    "b.P := c.P := 4;",
    "x := b.P := y := 4;",
    "x := p^.P := 4;",
    "x := ar[1].P := 4;",
    "x := rf.P := 4;",
  ])("is refused past the first target: %s", (body) => {
    for (const options of [{}, { features: TWINCAT }]) {
      expect(messages(`${BLOCK()}\n${MAIN(body)}`, options)).toEqual([LATER]);
    }
  });

  it("is refused by its bare name in its own block", () => {
    expect(messages(BLOCK("x := P := 4;"))).toEqual([LATER]);
    expect(messages(BLOCK("P := x := 4;"))).toEqual([]);
  });
});

describe("a STRUCT default that names another field", () => {
  const S = `TYPE S : STRUCT d : INT := k * 2; k : INT := 1; e : INT := k; END_STRUCT; END_TYPE`;

  it("is an error under iec-3 and --strict", () => {
    for (const options of [{ dialect: "iec-3" }, { strict: true }]) {
      expect(messages(S, options)).toEqual([
        FIELD("S.d", "k"),
        FIELD("S.e", "k"),
      ]);
      expect(
        messages(
          `VAR_GLOBAL CONSTANT K : INT := 8; END_VAR
TYPE S : STRUCT d : INT := K * 2; k : INT := 1; END_STRUCT; END_TYPE`,
          options,
        ),
      ).toEqual([]);
    }
  });

  it("is refused where the value cannot be known", () => {
    const main = "PROGRAM Main VAR s : S; END_VAR END_PROGRAM";
    const refused = (types: string): string[] =>
      messages(`VAR_GLOBAL cnt : INT; END_VAR
FUNCTION NX : INT VAR_EXTERNAL cnt : INT; END_VAR cnt := cnt + 1; NX := cnt; END_FUNCTION
TYPE AL : INT := NX(); ${types} END_TYPE
${main}`);
    expect(
      refused("S : STRUCT d : INT := k; k : INT := d; END_STRUCT;"),
    ).toEqual([
      "The default of STRUCT field 'S.d' needs its own value, through field 'k'",
      "The default of STRUCT field 'S.k' needs its own value, through field 'd'",
    ]);
    expect(refused("S : STRUCT d : INT := k + 1; k : AL; END_STRUCT;")).toEqual(
      [expect.stringContaining("field 'k' gets its value from a FUNCTION")],
    );
    expect(refused("S : STRUCT k : AL; d : INT := k + 1; END_STRUCT;")).toEqual(
      [],
    );
  });
});

describe.skipIf(!hasGpp)("chained PROPERTYs and field reads (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-fields-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  let programs = 0;
  /** The elements of `R` after one run of PROGRAM Main. */
  const values = (
    source: string,
    options: Record<string, unknown> = {},
  ): number[] => {
    const r = compile(source, { ...options, headerFileName: "generated.hpp" });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `fields_${programs++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  for (auto& v : p.R) std::cout << static_cast<long long>(v.get()) << " ";
}
`,
    })
      .trim()
      .split(/\s+/)
      .map(Number);
  };

  it("sets a PROPERTY that is the first target to the value", () => {
    expect(
      values(
        `${BLOCK()}\n${MAIN("b.P := x := y := 4; R[0] := x; R[1] := y; R[2] := b.P; R[3] := b.a;")}`.replace(
          "VAR a : INT;",
          "VAR PUBLIC a : INT;",
        ),
      ),
    ).toEqual([4, 4, 40, 4]);
  }, 60_000);

  it("takes the constant of a name a field has too", () => {
    expect(
      values(`VAR_GLOBAL v : INT := 100; END_VAR
VAR_GLOBAL CONSTANT C : INT := 8; CP : ARRAY[0..1] OF INT := [4, 5]; END_VAR
TYPE Color : (Red := 3, Green := 4);
S : STRUCT f : INT := C; c : INT := 2; g : INT := C + c; q : Color := Red; red : INT := 9;
  o : INT := CP[1]; cp : INT; w : INT := v; v : INT := 6; END_STRUCT; END_TYPE
PROGRAM Main VAR R : ARRAY[0..5] OF INT; s : S; END_VAR
R[0] := s.f; R[1] := s.g; R[2] := s.c; R[3] := TO_INT(s.q); R[4] := s.o; R[5] := s.w;
END_PROGRAM`),
    ).toEqual([8, 16, 2, 3, 5, 6]);
  }, 60_000);

  it("takes the value a field declared later starts at", () => {
    expect(
      values(`TYPE Pt : STRUCT x : INT := 3; END_STRUCT; SR : INT(3..9); E : (E1 := 4, E2);
S : STRUCT d : INT := K * 2; k : INT := 1; j : INT := m + 1; m : INT := l; l : INT := 20;
  h : INT := p.x + p2.x; p : Pt := (x := 6); p2 : Pt; i : INT := u; u : INT; n : INT := sr1; sr1 : SR;
  x : INT := ar[1]; ar : ARRAY[0..1] OF INT := [6, 7]; b : BOOL := t = T#2s; t : TIME := T#2s;
  st : STRING(9) := tt; tt : STRING(5) := 'abcde'; e : INT := 9; y : INT := e; END_STRUCT;
O : STRUCT s : S; a : ARRAY[0..1] OF S; END_STRUCT; END_TYPE
PROGRAM Main VAR R : ARRAY[0..11] OF INT; s : S; o : O; END_VAR
R[0] := s.d; R[1] := s.j; R[2] := s.m; R[3] := s.h; R[4] := s.i; R[5] := s.n; R[6] := s.x;
R[7] := BOOL_TO_INT(s.b); R[8] := LEN(s.st); R[9] := s.y; R[10] := o.s.d; R[11] := o.a[1].j;
END_PROGRAM`),
    ).toEqual([2, 21, 20, 9, 0, 3, 7, 1, 5, 9, 2, 21]);
  }, 60_000);

  it("reads the fields a STRUCT inherits", () => {
    expect(
      values(
        `TYPE A : STRUCT a : INT := z; z : INT := 4; END_STRUCT;
C EXTENDS A : STRUCT d : INT := z + e; e : INT := a * 10; END_STRUCT; END_TYPE
PROGRAM Main VAR R : ARRAY[0..2] OF INT; c : C; END_VAR
R[0] := c.a; R[1] := c.d; R[2] := c.e;
END_PROGRAM`,
        { features: TWINCAT },
      ),
    ).toEqual([4, 44, 40]);
  }, 60_000);

  it("does so in a library, and beside a library's constant", () => {
    const built = compileStlib(
      [
        {
          fileName: "la.st",
          source: `VAR_GLOBAL CONSTANT LC : INT := 42; LT : ARRAY[0..1] OF INT := [5, 6]; END_VAR
TYPE LS : STRUCT d : INT := k * 2; k : INT := m; m : INT := 5; l : INT := LC; lc : INT := 1; END_STRUCT; END_TYPE
FUNCTION LF : INT VAR s : LS; END_VAR LF := s.d; END_FUNCTION`,
        },
      ],
      { name: "LA", version: "1.0.0", namespace: "la", stNamespace: "LA" },
    );
    expect(built.errors).toEqual([]);
    const archive = loadStlibArchive(
      JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
    );
    expect(
      values(
        `TYPE Z : STRUCT a : INT := LC; lc : INT := 2; b : INT := LT[1]; lt : INT; END_STRUCT; END_TYPE
PROGRAM Main VAR R : ARRAY[0..5] OF INT; s : LS; z : Z; END_VAR
R[0] := s.d; R[1] := s.k; R[2] := s.l; R[3] := LF(); R[4] := z.a; R[5] := z.b;
END_PROGRAM`,
        { libraries: [archive] },
      ),
    ).toEqual([10, 5, 42, 10, 42, 6]);
  }, 60_000);
});
