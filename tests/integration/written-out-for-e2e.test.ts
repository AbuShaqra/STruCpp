// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What the compiler writes out for the user is seen neither by editor queries
 * nor by the checks: a FOR over a member, element, `p^` or PROPERTY, a chained
 * assignment, S= and R=.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import {
  analyze,
  collectReferences,
  compile,
  findInnermostExpression,
  findNodeAtPosition,
} from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const { features } = JSON.parse(
  fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
) as { features: string[] };

const messages = (source: string, strict = false): string[] => {
  const r = compile(source, { features, strict });
  return [...r.errors, ...r.warnings].map((m) => `${m.line}: ${m.message}`);
};

/** `line:column` of each reference to `name`, in the order of the source. */
function places(source: string, name: string): string[] {
  const { ast } = analyze(source, { features, fileName: "m.st" });
  return collectReferences(ast!, name)
    .map((n) => n.sourceSpan)
    .sort((a, b) => a.startLine - b.startLine || a.startCol - b.startCol)
    .map((s) => `${s.startLine}:${s.startCol}`);
}

describe("editor queries", () => {
  const LOOPS = `TYPE S : STRUCT a : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR s : S; i, st, n : INT; ar : ARRAY[0..3] OF INT; END_VAR
FOR s.a := i TO n BY st DO
  ar[i] := s.a;
END_FOR
FOR ar[n] := 1 TO 3 DO
  FOR s.a := 1 TO 2 DO i := i + 1; END_FOR
END_FOR
END_PROGRAM
`;
  it.each([
    ["s", ["1:6", "3:5", "3:9", "4:5", "5:12", "8:7"]],
    ["ar", ["3:28", "5:3", "7:5"]],
    ["n", ["3:12", "4:17", "7:8"]],
    ["st", ["3:12", "4:22"]],
    ["i", ["3:12", "4:12", "5:6", "8:24", "8:29"]],
  ])("give each place of %s once", (name, expected) => {
    expect(places(LOOPS, name)).toEqual(expected);
  });

  it.each([
    [4, 5, "S"],
    [4, 12, "I"],
    [4, 17, "N"],
    [4, 22, "ST"],
    [5, 3, "AR"],
    [7, 5, "AR"],
    [7, 8, "N"],
    [8, 7, "S"],
    [8, 24, "I"],
  ])("find the variable at %i:%i", (line, column, name) => {
    const { ast } = analyze(LOOPS, { features, fileName: "m.st" });
    for (const find of [findNodeAtPosition, findInnermostExpression]) {
      expect(find(ast!, "m.st", line, column)).toMatchObject({
        kind: "VariableExpression",
        name,
        resolvedType: expect.anything(),
      });
    }
  });

  it("find no expression at the words of the loop", () => {
    const { ast } = analyze(LOOPS, { features, fileName: "m.st" });
    expect(findInnermostExpression(ast!, "m.st", 4, 1)).toBeUndefined();
    expect(findNodeAtPosition(ast!, "m.st", 4, 1)?.kind).toBe("WhileStatement");
  });

  it("know the PROPERTY a FOR counts in", () => {
    const source = `FUNCTION_BLOCK F
VAR v, k : INT; END_VAR
PROPERTY P : INT
GET P := v; END_GET
SET v := P; END_SET
END_PROPERTY
FOR P := 1 TO 3 DO k := k + 1; END_FOR
END_FUNCTION_BLOCK
`;
    expect(places(source, "P")).toEqual(["3:1", "4:5", "5:10", "7:5"]);
    expect(places(source, "THIS")).toEqual([]);
    const { ast } = analyze(source, { features, fileName: "m.st" });
    expect(findInnermostExpression(ast!, "m.st", 7, 5)).toMatchObject({
      kind: "VariableExpression",
      name: "P",
    });
  });

  it("give the parts of other forms written out once", () => {
    const source = `PROGRAM Main
VAR a, b, c : BOOL; i, x, y : INT; p : TON; t : ARRAY[0..1] OF TON; END_VAR
a S= b;
a R= NOT c;
i := x := y;
FOR i := 1 TO x := 5 DO ; END_FOR
t[x](IN := a);
END_PROGRAM
`;
    expect(places(source, "a")).toEqual(["2:5", "3:1", "4:1", "7:12"]);
    expect(places(source, "x")).toEqual(["2:21", "5:6", "6:15", "7:3"]);
    expect(places(source, "t")).toHaveLength(2);
    const { ast } = analyze(source, { features, fileName: "m.st" });
    for (const [line, column, name] of [
      [3, 6, "B"],
      [4, 10, "C"],
      [5, 6, "X"],
      [5, 11, "Y"],
      [6, 15, "X"],
    ] as const) {
      expect(findNodeAtPosition(ast!, "m.st", line, column)).toMatchObject({
        kind: "VariableExpression",
        name,
      });
    }
  });

  it("give an initial value and a PROPERTY once", () => {
    const source = `VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
TYPE T : INT := K; END_TYPE
FUNCTION_BLOCK F
VAR a, b : T; END_VAR
PROPERTY Q : INT GET Q := a; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;
    expect(places(source, "K")).toEqual(["1:21", "2:17"]);
    expect(places(source, "Q")).toEqual(["5:1", "5:22"]);
  });
});

describe("the step of a FOR written out", () => {
  const program = (type: string, header: string): string =>
    `TYPE AL : USINT; SR : USINT(0..10); E : (A0, B0, C0, D0); S : STRUCT u : ${type}; END_STRUCT END_TYPE
PROGRAM Main
VAR s : S; ar : ARRAY[0..1] OF ${type}; p : POINTER TO ${type}; b : INT := -1; d : DINT := 1; n : INT; END_VAR
p := ADR(s.u);
FOR ${header} DO n := n; END_FOR
END_PROGRAM
`;
  it.each([
    ["USINT", "s.u := 3 TO 1 BY -1"],
    ["USINT", "ar[1] := 3 TO 1 BY -1"],
    ["USINT", "p^ := 3 TO 1 BY -1"],
    ["USINT", "s.u := 1 TO 3 BY d"],
    ["AL", "s.u := 1 TO 3"],
    ["SR", "s.u := 3 TO 1 BY b"],
    ["INT", "s.u := 1 TO 3 BY d"],
  ])("is no store that narrows: %s, %s", (type, header) => {
    expect(messages(program(type, header))).toEqual([]);
    expect(messages(program(type, header), true)).toEqual([]);
  });

  it("takes a wider step for an enumeration, as a plain variable does", () => {
    expect(messages(program("E", "s.u := A0 TO C0 BY d"))).toEqual([]);
  });

  it("still warns of a REAL step and of a store in the body", () => {
    expect(messages(program("USINT", "s.u := 1 TO 3 BY 1.0"))).toEqual([
      "5: Implicit narrowing conversion from REAL to USINT",
    ]);
    expect(
      messages(
        program("USINT", "s.u := 1 TO 3").replace(
          "b := b;",
          "ar[0] := s.u + b;",
        ),
      ),
    ).toEqual(["5: Implicit narrowing conversion from INT to USINT"]);
  });

  it("says once that the control variable is no integer", () => {
    expect(messages(program("BOOL", "s.u := 1 TO 3"))).toEqual([
      "5: FOR control variable 's.u' must be an integer type, got BOOL",
    ]);
  });
});

describe.skipIf(!hasGpp)("built with g++", () => {
  let dir: string;
  let pch: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-written-for-"));
    pch = createPCH(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("steps members by wider and negative values", () => {
    const r = compile(
      `TYPE E : (A0, B0, C0, D0); S : STRUCT u : USINT; e : E; END_STRUCT END_TYPE
FUNCTION_BLOCK F
VAR v : USINT; n : INT; END_VAR
PROPERTY P : USINT GET P := v; END_GET SET v := P; END_SET END_PROPERTY
FOR P := 3 TO 1 BY -1 DO n := n * 10 + P; END_FOR
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S; f : F; d : DINT := 2; r1, r2, r3, r4 : INT; b : BOOL; END_VAR
FOR s.u := 3 TO 1 BY -1 DO r1 := r1 * 10 + s.u; END_FOR
FOR s.u := 1 TO 5 BY d DO r2 := r2 * 10 + s.u; END_FOR
FOR s.e := A0 TO C0 BY d DO r3 := r3 + 1; END_FOR
f(); r4 := f.n;
r4 := r1 := r1 + r4; b S= r1 > 0;
END_PROGRAM
`,
      { features },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  m.run();
  std::cout << m.R1.get() << " " << m.R2.get() << " " << m.R3.get() << " "
            << m.R4.get() << " " << m.B.get() << std::endl;
}
`,
      testName: "steps",
    });
    expect(out.trim()).toBe("642 135 2 642 1");
  });
});
