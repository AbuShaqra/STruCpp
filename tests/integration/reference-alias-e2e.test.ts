// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A TYPE alias of REFERENCE TO T is used as T, as the inline spelling is: in
 * calculations, comparisons, standard FUNCTIONs, CASE, inputs and results. A
 * call giving a REFERENCE TO is an argument of a REFERENCE TO input, and a
 * REF_TO result takes REF=.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `TYPE SR : INT(1..10); E1 : (Ea, Eb, Ec); E2 : (Ex, Ey) DINT; RI : REFERENCE TO INT; RB : REFERENCE TO BOOL;
  RS : REFERENCE TO STRING; RSR : REFERENCE TO SR; RE : REFERENCE TO E1; RP : REFERENCE TO POINTER TO INT; PI : POINTER TO INT; RT : REF_TO INT; END_TYPE
FUNCTION FI : INT VAR_INPUT x : RI; END_VAR FI := x; x := x + 1; END_FUNCTION
FUNCTION FS : INT VAR_INPUT x : RS; END_VAR FS := LEN(x); END_FUNCTION
FUNCTION FE : E1 VAR_INPUT x : RE; END_VAR FE := x; x := Ec; END_FUNCTION
FUNCTION FSR : SR VAR_INPUT x : RSR; END_VAR FSR := x; x := 9; END_FUNCTION
FUNCTION FP : INT VAR_INPUT x : RP; END_VAR FP := x^; END_FUNCTION
FUNCTION FB : BOOL VAR_INPUT x : RB; END_VAR FB := x; END_FUNCTION
FUNCTION GI : RI VAR_IN_OUT x : INT; END_VAR GI REF= x; END_FUNCTION
FUNCTION GT : RT VAR_IN_OUT x : INT; END_VAR GT REF= x; END_FUNCTION
FUNCTION_BLOCK HB VAR PUBLIC s : STRING := 'z'; n : INT := 8; END_VAR
METHOD PUBLIC MS : RS MS REF= s; END_METHOD
PROPERTY PUBLIC PT : RT GET PT REF= n; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
const VARS = `r : ARRAY[0..19] OF INT; i : INT := 7; s : STRING := 'abc'; w : BOOL := TRUE; e : E1 := Eb; v : SR := 3; h : HB;
  ri : RI; rs : RS; rb : RB; re : RE; p : PI; t : RT;`;
const BODY = `ri REF= i; rs REF= s; rb REF= w; re REF= e; p := ADR(i);
r[0] := MAX(ri, 9); r[1] := SEL(rb, 1, ri);
CASE ri OF 7: r[2] := 1; END_CASE
CASE re OF Eb: r[3] := 1; END_CASE
IF rs = 'abc' AND 'abd' > rs THEN r[4] := 1; END_IF
r[5] := FS(rs) + FS('ab');
IF FE(e) = Eb AND re = Ec THEN r[6] := 1; END_IF
r[7] := FSR(v) * 10 + v;
r[8] := FP(p);
r[9] := FI(GI(i)); r[10] := i;
IF h.MS() = 'z' THEN r[11] := LEN(h.MS()); END_IF
t := GT(i); r[12] := t^; t := h.PT; r[13] := t^;
`;
const WANT = "9 7 1 1 1 5 1 39 7 7 8 1 8 8";

const errorsOf = (body: string): string[] =>
  compile(
    `${TYPES}PROGRAM Main VAR d : DINT; k : INT; o : E2; q : WORD; ${VARS} END_VAR ${body} END_PROGRAM`,
    {
      features: FEATURES,
    },
  ).errors.map((m) => m.message);

describe("aliases of REFERENCE TO", () => {
  it.each([
    ["r[0] := FI(d);", "REFERENCE TO INT cannot refer to a DINT variable"],
    [
      "r[0] := FI(k + 1);",
      "REFERENCE TO input 'x' needs a variable to refer to, not an expression",
    ],
    ["e := FE(o);", "REFERENCE TO E1 cannot refer to an E2 variable"],
    [
      "w := FB(q.2);",
      "REFERENCE TO input 'x' cannot be bound to a bit of a variable: a bit has no address of its own",
    ],
    [
      "w := rs = 5;",
      "Cannot compare STRING with INT; a STRING compares only with a STRING",
    ],
  ])("%s is refused", (body, message) => {
    expect(errorsOf(body)).toEqual([message]);
  });
});

describe.skipIf(!hasGpp)("aliases of REFERENCE TO, run", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-refalias-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each([["own"], ["library"]])(
    "are used as their target, %s types",
    (where) => {
      const main = `PROGRAM Main VAR ${VARS} END_VAR ${BODY} END_PROGRAM\n`;
      const library =
        where === "library"
          ? compileStlib([{ source: TYPES, fileName: "types.st" }], {
              name: "reflib",
              version: "1.0.0",
              namespace: "reflib",
              features: FEATURES,
            })
          : undefined;
      expect(library?.errors ?? []).toEqual([]);
      const result = compile(library === undefined ? TYPES + main : main, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        ...(library === undefined ? {} : { libraries: [library.archive] }),
      });
      expect(result.errors.map((m) => m.message)).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir: dir,
          pchPath: pch,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: where,
          mainCode:
            '#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < 14; i++) std::cout << (long long)p.R[i].get() << " "; }\n',
        }).trim(),
      ).toBe(WANT);
    },
  );
});

describe("an alias of REFERENCE TO an ARRAY as an input", () => {
  const TYPES = `TYPE AR : ARRAY[0..1] OF INT; AR2 : AR; AR3 : AR2; RAR : REFERENCE TO AR; RI : REFERENCE TO INT;
PAR : POINTER TO AR; RPAR : REFERENCE TO PAR; A2 : ARRAY[0..1, 0..1] OF INT; A3 : A2; RA2 : REFERENCE TO A2; AD : ARRAY[0..1] OF DINT; UU : UNION i : INT; w : WORD; END_UNION END_TYPE
FUNCTION G : INT VAR_INPUT x : RAR; END_VAR G := x[1]; END_FUNCTION
FUNCTION GP : INT VAR_INPUT x : RPAR; END_VAR GP := x^[1]; END_FUNCTION
FUNCTION GM : INT VAR_INPUT x : RA2; END_VAR GM := x[1, 1]; END_FUNCTION
FUNCTION GI : INT VAR_INPUT x : RI; END_VAR GI := x; END_FUNCTION
`;
  const errorsOf = (type: string, call: string): string[] =>
    compile(
      `${TYPES}PROGRAM Main VAR i : INT; v : ${type}; END_VAR i := ${call}; END_PROGRAM`,
      { features: FEATURES },
    ).errors.map((e) => e.message);

  it.each([
    ["AR", "G(v)"],
    ["AR2", "G(v)"],
    ["AR3", "G(v)"],
    ["ARRAY[0..1] OF INT", "G(v)"],
    ["A3", "GM(v)"],
    ["PAR", "GP(v)"],
    ["POINTER TO AR", "GP(v)"],
  ])("takes a variable of %s", (type, call) => {
    expect(errorsOf(type, call)).toEqual([]);
  });

  it("refuses another array and a UNION member", () => {
    expect(errorsOf("AD", "G(v)")).toEqual([
      "REFERENCE TO AR cannot refer to an AD variable",
    ]);
    expect(errorsOf("UU", "GI(v.i)")).toEqual([
      "REFERENCE TO input 'x': a reference to a UNION member is not supported yet",
    ]);
  });
});
