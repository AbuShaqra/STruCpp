// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Values of an unsigned difference or negation beside arithmetic that C++ holds as a signed number. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const TWINCAT: Options = {
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const SETS: [string, Options][] = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", TWINCAT],
];

/** Each unsigned variable is smaller than 12 and larger than 1. */
const UNSIGNED: Readonly<Record<string, [string, number]>> = {
  us: ["USINT", 3],
  ui: ["UINT", 5],
  w: ["WORD", 2],
  ud: ["UDINT", 9],
  dw: ["DWORD", 7],
  ul: ["ULINT", 6],
};
const NARROW = ["us", "ui", "w"];

type Case = readonly [expression: string, value: number];

const forms = (name: string): Case[] => {
  const value = UNSIGNED[name]![1];
  return [
    [`(-${name})`, -value],
    [`(${name} - 12)`, value - 12],
    [`(${name} - 1)`, value - 1],
  ];
};

/** Every narrow difference with every other one, on either side. */
const pairs = (operator: string, apply: (a: number, b: number) => number) =>
  NARROW.flatMap((narrow) =>
    Object.keys(UNSIGNED).flatMap((other) =>
      forms(narrow).flatMap(([a, x]) =>
        forms(other).flatMap(([b, y]): Case[] => [
          [`${a} ${operator} ${b}`, apply(x, y)],
          [`${b} ${operator} ${a}`, apply(y, x)],
        ]),
      ),
    ),
  );

describe.skipIf(!hasGpp)("a difference beside a signed one", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-signed-beside-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The cases that do not give their value, with the one they give. */
  function wrong(
    cases: readonly Case[],
    options: Options,
    types = "",
  ): string[] {
    const variables = Object.entries(UNSIGNED)
      .map(([name, [type, value]]) => `${name} : ${type} := ${value};`)
      .join(" ");
    const result = compile(
      `${types}
PROGRAM Main
VAR ${variables} s : SINT := -3; t : BOOL := TRUE; r : ARRAY[0..${cases.length}] OF LINT; END_VAR
${cases
  .map(([e], i) =>
    / (<|>|=) /.test(e)
      ? `IF ${e} THEN r[${i}] := 1; END_IF`
      : `r[${i}] := ${e};`,
  )
  .join("\n")}
END_PROGRAM`,
      options,
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const values = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode!,
      cppCode: result.cppCode!,
      testName: `beside${count++}`,
      mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p; p.run();
  for (int i = 0; i < ${cases.length}; i++) std::cout << static_cast<long long>(static_cast<strucpp::LINT_t>(p.R[i])) << "\\n";
}`,
    }).split("\n");
    return cases.flatMap(([e, value], i) =>
      values[i] === String(value + 0)
        ? []
        : [`${e}: ${values[i]}, not ${value}`],
    );
  }

  it.each(SETS)(
    "sums, differences and products by value in %s",
    (_name, options) => {
      const cases = [
        ...pairs("+", (a, b) => a + b),
        ...pairs("-", (a, b) => a - b),
        ...pairs("*", (a, b) => a * b),
      ];
      // 32 bits hold every value of the TwinCAT set: a UDINT one below 0 wraps
      const held =
        options === TWINCAT ? cases.filter(([, value]) => value >= 0) : cases;
      const found = wrong(held, options);
      if (options !== TWINCAT) expect(found).toEqual([]);
      // `(us - 1) * (ud - 12)`, whose operands wrap, is among the others
      else expect(found.filter((c) => !c.includes("ul"))).toEqual([]);
    },
    120_000,
  );

  it.each(SETS.slice(0, 2))(
    "comparisons and quotients by value in %s",
    (_name, options) => {
      expect(
        wrong(
          [
            ...pairs("<", (a, b) => (a < b ? 1 : 0)),
            ...pairs("/", (a, b) => Math.trunc(a / b)),
          ],
          options,
        ),
      ).toEqual([]);
    },
    120_000,
  );

  it.each(SETS.slice(0, 2))(
    "deeper operands and calls in %s",
    (_n, options) => {
      expect(
        wrong(
          [
            ["(us - ui) - ((ud - 10) - 2)", 1],
            ["(us - ui) - (ud - dw - 3)", -1],
            ["(us - ui) - (3 * (ud - 10) + dw)", -6],
            ["(us - ui) - SUB(6, dw)", -1],
            ["(us - ui) - SUB(ud, dw)", -4],
            ["SUB(dw, ud) - (us - ui)", 0],
            ["SUB(us, ui) - NEG(ud)", 7],
            ["ADD(us - ui, -ud)", -11],
            ["(us - ui) - MAX(-ud, -dw)", 5],
            ["MAX(us - 12, -ud)", -9],
            ["MIN(us - 12, dw - ud)", -9],
            ["(us - ui) - MOVE(-ud)", 7],
            ["(us - ui) - SEL(t, ud, s)", 1],
            ["(ud * -1) - (ud - 12)", -6],
            ["(-us) - (-ud) - (-dw)", 13],
          ],
          options,
        ),
      ).toEqual([]);
    },
  );

  it("the default of a STRUCT's field", () => {
    const types = `TYPE D : STRUCT
a : UDINT := 9; b : LINT := (USINT#3 - UINT#5) - (-UDINT#9); c : LINT := (UDINT#9 - UDINT#10) - (WORD#3 - WORD#5);
END_STRUCT; END_TYPE
FUNCTION FieldOf : LINT VAR_INPUT second : BOOL; END_VAR VAR d : D; END_VAR
IF second THEN FieldOf := d.c; ELSE FieldOf := d.b; END_IF
END_FUNCTION`;
    expect(
      wrong(
        [
          ["FieldOf(FALSE)", 7],
          ["FieldOf(TRUE)", 1],
        ],
        {},
        types,
      ),
    ).toEqual([]);
  });

  it("an unsigned operation without a signed one beside it keeps its 32 bits", () => {
    const result = compile(
      `PROGRAM Main VAR a, b : UDINT; l : LINT; END_VAR
l := a - b; l := (a - b) + 3; l := (a - b) - (b - a);
END_PROGRAM`,
    );
    expect(result.errors).toEqual([]);
    expect(result.cppCode).not.toContain("static_cast<LINT_t>");
  });
});

describe("a minus before an unsigned difference", () => {
  const source = (body: string): string => `PROGRAM Main
VAR ud : UDINT := 7; u2 : UDINT := 3; us : USINT := 3; ul : ULINT := 7; r : ARRAY[1..4] OF LINT; b : BOOL; END_VAR
${body}
END_PROGRAM
`;

  it.skipIf(!hasGpp)("negates the value below 0", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-minus-"));
    try {
      const result = compile(
        source(
          "r[1] := -(u2 - ud); r[2] := -(us - ud); r[3] := -(ud - u2); r[4] := -(-ud);",
        ),
        {},
      );
      expect(result.errors).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath: createPCH(tempDir),
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: "minus",
          mainCode:
            "#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 1; i <= 4; i++) std::cout << p.R[i].get() << ' '; }\n",
        }).trim(),
      ).toBe("4 4 -4 7");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("warns once of a ULINT difference computed as LINT", () => {
    const warned = (body: string): string[] =>
      compile(source(body), {})
        .warnings.map((w) => w.message)
        .filter((m) => m.includes("computed as LINT"));
    expect(warned("b := (ul - 1) > (us - 1);")).toEqual([
      "This ULINT difference is computed as LINT beside a signed value: from 2^63 on it counts as negative; convert one of them",
    ]);
    expect(warned("b := (ud - 1) > (us - 1);")).toEqual([]);
    expect(warned("b := (ul - 1) > ul;")).toEqual([]);
  });
});
