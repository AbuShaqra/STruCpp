// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A block's own PROPERTY of REFERENCE TO type read as its value, returned
 * references in global initial values, the type of an index and of the
 * elements of a list stored in a statement.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const main = (declarations: string, body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..13] OF DINT; ${declarations} END_VAR ${body} END_PROGRAM\n`;
const block = (body: string): string =>
  `FUNCTION NX : INT VAR_IN_OUT z : INT; END_VAR z := z + 1; NX := z; END_FUNCTION FUNCTION_BLOCK FBASE VAR qb : INT := -6; END_VAR PROPERTY PB : REFERENCE TO INT GET PB REF= qb; END_GET END_PROPERTY END_FUNCTION_BLOCK FUNCTION_BLOCK FA EXTENDS FBASE VAR q : INT := -4; pa : POINTER TO INT; rr : REFERENCE TO INT; END_VAR PROPERTY PR : REFERENCE TO INT GET PR REF= q; END_GET END_PROPERTY PROPERTY PN : REFERENCE TO INT GET ; END_GET END_PROPERTY METHOD T : DINT ${body} END_METHOD END_FUNCTION_BLOCK\n` +
  main("g : FA;", "r[0] := g.T();");
const TYPES =
  "TYPE SA : STRUCT m : INT := 5; END_STRUCT AI : ARRAY[0..1] OF INT; E1 : (e0, e1); KT : INT; END_TYPE VAR_GLOBAL gs : SA; gi : INT := 3; END_VAR FUNCTION FS : REFERENCE TO SA FS REF= gs; END_FUNCTION FUNCTION FI : REFERENCE TO INT FI REF= gi; END_FUNCTION FUNCTION FN : INT FN := 3; END_FUNCTION FUNCTION_BLOCK FBX END_FUNCTION_BLOCK\n";

describe("own reference properties, returned references and lists", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-own-refs-"));
    if (hasGpp) pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (name: string, source: string, count: number): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W+/g, "_"),
      mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
}`,
    }).trim();
  };

  it.skipIf(!hasGpp).each([
    ["ABS and MIN", "T := ABS(PR) * 10 + MIN(PR, THIS^.PR);", "36"],
    ["a base's", "T := ABS(PB) * 10 + ABS(SUPER^.PB);", "66"],
    [
      "ADR",
      "pa := ADR(PR); pa^ := 9; T := q; pa := ADR(THIS^.PR); pa^ := 8; T := T * 10 + q;",
      "98",
    ],
    ["a conversion", "T := LEN(INT_TO_STRING(PR));", "2"],
    ["VAR_IN_OUT", "T := NX(PR); T := T * 10 + q;", "-33"],
    [
      "REF= and __ISVALIDREF",
      "rr REF= PR; rr := 8; T := q; IF __ISVALIDREF(PR) AND NOT __ISVALIDREF(PN) THEN T := T + 1; END_IF",
      "9",
    ],
  ])("a block's own reference PROPERTY in %s", (name, body, expected) => {
    expect(run(name, block(body), 1)).toBe(expected);
  });

  it.skipIf(!hasGpp)("returned references in global initial values", () => {
    expect(
      run(
        "globals",
        TYPES +
          "VAR_GLOBAL gx : INT := FI(); gy : INT := FS().m; gl : ARRAY[0..3] OF INT := [2(FS().m), 1, FI()]; gz : SA := (m := FS().m); END_VAR\n" +
          main(
            "",
            "r[0] := gx; r[1] := gy; r[2] := gl[1]; r[3] := gl[3]; r[4] := gz.m;",
          ),
        5,
      ),
    ).toBe("3 5 5 3 5");
  });

  it.skipIf(!hasGpp)("indexes of integer types and lists that fit", () => {
    expect(
      run(
        "fits",
        TYPES +
          main(
            "a : ARRAY[0..3] OF INT := [1, 2, 3, 4]; k : KT := 1; w : WORD := 3; ri : REFERENCE TO INT; i : INT := 2; e : E1 := E1.e1; m : ARRAY[0..1, 0..1] OF INT; n : ARRAY[0..1] OF AI; b : AI; q : ARRAY[0..1] OF REAL; t : ARRAY[0..1] OF TIME; s : ARRAY[0..1] OF STRING; p : ARRAY[0..1] OF POINTER TO INT;",
            "ri REF= i; r[0] := a[k]; r[1] := a[w]; r[2] := a[ri]; r[3] := a[FI()]; r[4] := a[e]; r[5] := a[SEL(TRUE, 0, 3)]; b := [i, i + 1]; m := [[1, 2], [3, i]]; n := [[1, 2], b]; q := [1.5, i]; t := [T#1s, T#2s]; s := ['xy', 'a']; p := [ADR(i), 0]; r[6] := m[1, 1]; r[7] := n[1][1]; r[8] := REAL_TO_DINT(q[1]); r[9] := TIME_TO_DINT(t[1]); r[10] := LEN(s[0]); r[11] := p[0]^;",
          ),
        12,
      ),
    ).toBe("2 4 3 4 2 4 2 3 2 2000 2 2");
  });

  it.skipIf(!hasGpp)(
    "LTIME elements into an ARRAY OF TIME, as one store",
    () => {
      expect(
        run(
          "ltime",
          main(
            "x : ARRAY[0..1] OF TIME; l : LTIME := LTIME#2S;",
            "x := [l, LTIME#1S]; r[0] := TIME_TO_DINT(x[0]); r[1] := TIME_TO_DINT(x[1]);",
          ),
          2,
        ),
      ).toBe("2000 1000");
    },
  );

  const VARIABLES =
    "a : ARRAY[0..3] OF INT; st : STRING; re : REAL; b : BOOL; t : TIME; s : SA; f : FBX; i : INT; ls : ARRAY[0..1] OF STRING; li : ARRAY[0..1] OF INT; lt : ARRAY[0..1] OF TIME; la : ARRAY[0..1] OF SA; lm : ARRAY[0..1, 0..1] OF INT;";
  const REFUSED: Array<[string, string]> = [
    ["i := a[st];", "Array index must be an integer, got STRING"],
    ["i := a['1'];", "Array index must be an integer, got STRING"],
    ["i := a[re + 1];", "Array index must be an integer, got REAL"],
    ["i := a[b];", "Array index must be an integer, got BOOL"],
    ["i := a[TRUE];", "Array index must be an integer, got BOOL"],
    ["i := a[t];", "Array index must be an integer, got TIME"],
    ["i := a[s];", "Array index must be an integer, got SA"],
    ["i := a[f];", "Array index must be an integer, got FBX"],
    ["i := a[a];", "Array index must be an integer, got an ARRAY"],
    ["ls := [i, 'a'];", "Cannot assign INT to STRING"],
    ["ls := [FI(), 'a'];", "Cannot assign INT to STRING"],
    ["li := [1, st];", "Cannot assign STRING to INT"],
    ["lt := [t, i];", "Cannot assign INT to TIME"],
    ["la := [s, i];", "Cannot assign INT to SA"],
    ["lm := [[1, 2], [3, st]];", "Cannot assign STRING to INT"],
  ];
  it.each(["TwinCAT", "iec-3"])("refused in %s", (dialect) => {
    for (const [body, message] of REFUSED) {
      if (dialect === "iec-3" && body.includes("FI()")) continue;
      const types =
        dialect === "iec-3"
          ? "TYPE SA : STRUCT m : INT; END_STRUCT; END_TYPE FUNCTION_BLOCK FBX END_FUNCTION_BLOCK\n"
          : TYPES;
      const result = compile(
        types + main(VARIABLES, body),
        dialect === "iec-3" ? { dialect } : { features: FEATURES },
      );
      expect(
        result.errors.map((e) => e.message),
        body,
      ).toEqual([message]);
    }
  });

  it("elements of an ARRAY OF an INTERFACE and an address", () => {
    const types =
      "INTERFACE IQ END_INTERFACE FUNCTION_BLOCK FQ IMPLEMENTS IQ END_FUNCTION_BLOCK FUNCTION_BLOCK FZ END_FUNCTION_BLOCK\n";
    for (const [body, message] of [
      ["q := [g, z];", "Cannot assign FZ to IQ: FZ does not implement IQ"],
      ["q := [g, 5];", "Cannot assign INT to IQ"],
      ["i := a[j];", "Array index must be an integer, got INTERFACE IQ"],
      [
        "a := [ADR(i), 1];",
        "ADR gives a 64-bit address, which DINT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT",
      ],
      ["q := [g, 0]; q := [j, NULL];", undefined],
    ] as const) {
      const result = compile(
        types +
          main(
            "q : ARRAY[0..1] OF IQ; g : FQ; z : FZ; j : IQ; a : ARRAY[0..1] OF DINT; i : INT;",
            body,
          ),
        { features: FEATURES },
      );
      expect(
        result.errors.map((e) => e.message),
        body,
      ).toEqual(message === undefined ? [] : [message]);
    }
  });

  it("refused in a declared list", () => {
    for (const [declaration, message] of [
      ["x : ARRAY[0..1] OF SA := [5, 5];", "Cannot assign INT to SA"],
      [
        "x : ARRAY[0..1] OF STRING := [FN(), 'a'];",
        "Cannot assign INT to STRING",
      ],
      [
        "x : ARRAY[0..1] OF STRING := [FI(), 'a'];",
        "Cannot assign INT to STRING",
      ],
    ] as const) {
      const result = compile(TYPES + main(declaration, ""), {
        features: FEATURES,
      });
      expect(
        [...new Set(result.errors.map((e) => e.message))],
        declaration,
      ).toEqual([message]);
    }
  });
});
