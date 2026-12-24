// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A REAL output into an alias of an integer, defaults of types no variable has, constants and
 * operations that wrap, IL told from ST by its first instruction, and sources with CR line ends.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Parameters<typeof compile>[1];

const TWINCAT: Options = {
  dialect: "iec-3",
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features,
};
const IEC3: Options = { dialect: "iec-3" };

const check = (source: string, options: Options = {}) => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    ...r,
    messages: r.errors.map((e) => e.message),
    warned: r.warnings.map((w) => w.message),
  };
};

describe("the default of a TYPE no variable has", () => {
  const F1 =
    "FUNCTION F1 : INT VAR_INPUT x : INT; END_VAR F1 := x; END_FUNCTION\n";
  const unused = (type: string) =>
    `${F1}TYPE ${type}; END_TYPE\nPROGRAM Main VAR a : INT; END_VAR a := 1; END_PROGRAM\n`;
  const used = (type: string) =>
    `${F1}TYPE ${type}; END_TYPE\nPROGRAM Main VAR v, w : AL; END_VAR END_PROGRAM\n`;

  for (const [type, message] of [
    ["AL : INT := F1()", "'F1' is missing required input: X"],
    ["AL : INT := 1 + F1()", "'F1' is missing required input: X"],
    [
      "AL : INT := UPPER_BOUND()",
      "'UPPER_BOUND' requires 2 argument(s), got 0",
    ],
    ["AL : INT := SHL(1, 2, 3)", "'SHL' requires 2 argument(s), got 3"],
    ["AL : INT := NOPE", "Undeclared variable 'NOPE'"],
    ["AL : INT := NOF(1)", "Undeclared function 'NOF'"],
    [
      "AL : ARRAY[0..1] OF INT := [F1(), 2]",
      "'F1' is missing required input: X",
    ],
    ["AL : ARRAY[0..1] OF INT := [NOPE, 2]", "Undeclared variable 'NOPE'"],
    ["AL : INT(1..5) := NOPE", "Undeclared variable 'NOPE'"],
    [
      "S : STRUCT m : INT; END_STRUCT; AL : S := (m := F1())",
      "'F1' is missing required input: X",
    ],
    [
      "S : STRUCT m : INT; END_STRUCT; AL : S := (m := NOPE)",
      "Undeclared variable 'NOPE'",
    ],
  ] as const) {
    it(`refuses ${type} once, as a variable of it does`, () => {
      for (const options of [{}, IEC3, TWINCAT]) {
        const { messages, warned } = check(unused(type), options);
        // TwinCAT compiles no TYPE that no PROGRAM uses: a warning there
        if (options === TWINCAT) {
          expect(messages).toEqual([]);
          expect(warned.filter((w) => w.startsWith(message))).toHaveLength(1);
        } else expect(messages).toEqual([message]);
        expect(check(used(type), options).messages).toEqual([message]);
      }
    });
  }

  it("takes calls, constants and enumeration values there", () => {
    const source = `${F1}VAR_GLOBAL CONSTANT K : INT := 3; END_VAR
TYPE
  E : (ea, eb); E2 : (ea, ec);
  S : STRUCT a : INT; e : E; END_STRUCT;
  A1 : INT := F1(3) + K; A2 : E := ea; A3 : S := (a := F1(x := 2), e := ea);
  A4 : ARRAY[0..2] OF E := [2(ea), eb]; A5 : INT(1..5) := K; A6 : LREAL := SIN(1.0);
  A7 : UDINT := SIZEOF(S); A8 : E := E#ea;
END_TYPE
PROGRAM Main VAR a : INT; END_VAR a := 1; END_PROGRAM
`;
    for (const options of [{}, TWINCAT]) {
      expect(check(source, options).messages).toEqual([]);
    }
  });
});

describe("a source with lone CR line ends", () => {
  const source = (text: string, end: string) => text.replace(/\n/g, end);
  for (const [name, end] of [
    ["CR", "\r"],
    ["CR LF", "\r\n"],
    ["LF", "\n"],
  ] as const) {
    it(`names what the user wrote, at its place (${name})`, () => {
      const st = source(
        "PROGRAM Main // Nope\nVAR\n  Kx : BOOL; // Nope\n  Ab_c : Unknown_T;\nEND_VAR\nKx := Nope;\nKx := 'Nope';\nEND_PROGRAM\n",
        end,
      );
      const { errors } = check(st);
      expect(errors.map((e) => [e.message, e.line, e.column])).toContainEqual([
        "Undeclared variable 'Nope'",
        6,
        7,
      ]);
      expect(errors.map((e) => e.message).join("\n")).toContain("Unknown_T");
    });

    it(`locates a refused declared name (${name})`, () => {
      const st = source(
        "PROGRAM Main // a__b\nVAR\n  a__b : BOOL;\nEND_VAR\na__b := TRUE;\nEND_PROGRAM\n",
        end,
      );
      const { errors } = check(st, IEC3);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors[0]!.message).toContain("a__b");
      expect([errors[0]!.line, errors[0]!.column]).toEqual([3, 3]);
    });

    it(`reads an attribute after a line comment (${name})`, () => {
      const st = source(
        "TYPE\n{attribute 'qualified_only'}\n// the colors\nCo : (red, green);\nEND_TYPE\nPROGRAM Main VAR c : Co; END_VAR\nc := red;\nEND_PROGRAM\n",
        end,
      );
      expect(check(st).messages.join("\n")).toMatch(/red/i);
      expect(check(st.replace(":= red", ":= Co.red")).messages).toEqual([]);
    });
  }
});

describe.skipIf(!hasGpp)("values", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-oad-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** `names` of Main after one run. */
  const run = (
    source: string,
    names: readonly string[],
    options: Options = {},
  ): Record<string, number> => {
    const r = check(source, options);
    expect(r.messages).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `oad_${count++}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  ${names.map((n) => `std::cout << static_cast<long long>(p.${n.toUpperCase()}) << "\\n";`).join("\n  ")}
}`,
    });
    const values = out.trim().split("\n").map(Number);
    return Object.fromEntries(names.map((n, i) => [n, values[i]!]));
  };

  it("saturates a REAL output in an alias of an integer at every kind of target", () => {
    const source = `
TYPE AI : INT; AAI : AI; AB : BYTE; ST1 : STRUCT m : AI; END_STRUCT; AR : ARRAY[0..1] OF AI; END_TYPE
VAR_GLOBAL ga : AI; END_VAR
FUNCTION_BLOCK FB VAR_INPUT EN : BOOL := TRUE; END_VAR VAR_OUTPUT o : REAL := 40000.5; END_VAR
METHOD PUBLIC M : INT VAR_OUTPUT q : LREAL; END_VAR q := -70000.0; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK H VAR a : AI; END_VAR
PROPERTY PUBLIC P : AI GET P := a; END_GET SET a := P; END_SET END_PROPERTY
METHOD PUBLIC G : INT G := a; END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : INT VAR_OUTPUT q : REAL; END_VAR q := 40000.5; END_FUNCTION
PROGRAM Main
VAR_EXTERNAL ga : AI; END_VAR
VAR plain : INT; a, b, c, d, e : AI; aa : AAI; ab1 : AB; s : ST1; r : AR; f1 : FB; f2 : ARRAY[0..1] OF FB;
  h1, h2 : H; x, m, el, p1, p2, g1, g2 : INT; p : POINTER TO AI; END_VAR
f1(o => plain); f1(o => a); f1(EN := TRUE, o => aa); f1(o => ab1); f1(o => s.m); f1(o => r[1]);
f1(o => h1.P); p := ADR(d); f1(o => p^); f2[1](o => e);
x := F(q => b); x := f1.M(q => c); x := F(q => h2.P);
f1(o => ga); g1 := ga; ga := 0; x := F(q => ga); g2 := ga;
m := s.m; el := r[1]; p1 := h1.G(); p2 := h2.G();
END_PROGRAM
`;
    for (const options of [{}, TWINCAT]) {
      const high = 32767;
      expect(
        run(
          source,
          [
            "plain",
            "a",
            "aa",
            "ab1",
            "m",
            "el",
            "p1",
            "d",
            "e",
            "b",
            "c",
            "p2",
            "g1",
            "g2",
          ],
          options,
        ),
      ).toEqual({
        plain: high,
        a: high,
        aa: high,
        ab1: 255,
        m: high,
        el: high,
        p1: high,
        d: high,
        e: high,
        b: high,
        c: -32768,
        p2: high,
        g1: high,
        g2: high,
      });
    }
  });

  it("reads IL whose first operand starts with a dot or a bracket", () => {
    const main = (body: string) =>
      `VAR_GLOBAL k : INT := 7; END_VAR
PROGRAM Main
VAR v : ARRAY[0..1] OF INT; n : INT; END_VAR
${body}
END_PROGRAM
`;
    expect(run(main("LD .k\nADD 1\nST n"), ["n"], TWINCAT)).toEqual({ n: 8 });
    expect(run(main("start: LD .k\nST n"), ["n"], TWINCAT)).toEqual({ n: 7 });
    for (const options of [{}, TWINCAT]) {
      expect(
        run(
          main("LD [1,\n 2]\nST v\nLD v[1]\nST n".replace("\n 2", "2")),
          ["n"],
          options,
        ),
      ).toEqual({ n: 2 });
    }
  });

  it("reads ST on a variable named as an IL operator as ST", () => {
    const source = `
FUNCTION_BLOCK FB VAR_INPUT x : INT; a : ARRAY[0..2] OF INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT q : INT; END_VAR x := q; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main
VAR S : FB; n : INT; END_VAR
S .M(
  q := 4);
S
  .a[
  1]
  := S.x + 1;
n := S.a[1];
END_PROGRAM
`;
    expect(run(source, ["n"])).toEqual({ n: 5 });
  });
});
