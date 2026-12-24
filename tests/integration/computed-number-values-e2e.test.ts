// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Values of computed operands: the grouping of a function's arguments, REAL
 * constants beside unsigned integers, constants past DINT, narrow unsigned
 * differences and integer powers inside a selection.
 */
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
const IEC3: Options = { dialect: "iec-3" };

const DECLARATIONS = `
TYPE Grouped : STRUCT f : LREAL := MUL(LREAL#3.0, REAL#2.0 + 1.0); END_STRUCT; END_TYPE
TYPE Wide : STRUCT f : LINT := 5000000000 - DINT#3 - DINT#1; END_STRUCT; END_TYPE
TYPE Alias : USINT; END_TYPE
TYPE SignedDefaults : STRUCT
f : LINT := UDINT#3 * -1; g : BOOL := USINT#1 - USINT#3 < UDINT#0; h : LINT := MIN(USINT#1 - USINT#3, UDINT#0);
END_STRUCT; END_TYPE
VAR_GLOBAL CONSTANT GroupedConst : LREAL := MUL(LREAL#3.0, REAL#2.0 + 1.0); END_VAR
FUNCTION Product : LREAL
VAR_INPUT a : LREAL; b : REAL; END_VAR
Product := MUL(a, b + 1.0);
END_FUNCTION
FUNCTION_BLOCK Scaler
VAR_INPUT a : LREAL; b : REAL; END_VAR
VAR_OUTPUT q : LREAL; END_VAR
METHOD PUBLIC Less : LREAL
Less := SUB(a, b - 1.0);
END_METHOD
q := DIV(a, b + 1.0);
END_FUNCTION_BLOCK`;

const VARIABLES = `
y : LREAL := 3.0; x : REAL := 2.0; k : INT := 3; j : INT := 4; t : TIME := T#2s;
d : DINT := -3; ul : ULINT := 7; w1 : WORD := 16#FF; w3 : WORD := 16#0F;
grouped : Grouped; local : LREAL := MUL(LREAL#3.0, REAL#2.0 + 1.0); sc : Scaler;
alias1 : Alias := 1; signedDefaults : SignedDefaults; ulz : ULINT;
wide : Wide; wideLocal : LINT := 5000000000 - DINT#3 - DINT#1;
ud3 : UDINT := 3; ud0 : UDINT; ul3 : ULINT := 3; dw0 : DWORD; w0 : WORD; u0 : UINT;
d3 : DINT := 3; d1 : DINT := 1; i2 : INT := 2; ud5 : UDINT := 5;
us1 : USINT := 1; us3 : USINT := 3; u5 : UINT := 5; us0 : USINT; l3 : LINT := 3; l1 : LINT := 1;
sn : SINT := -127; us254 : USINT := 254; s1 : SINT := 1; l10 : LINT := 10;`;

type Case = readonly [expression: string, value: number];

describe.skipIf(!hasGpp)("values of computed operands", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-computed-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Compile and run `into := expression` of every case, and compare the values. */
  const check = (
    into: "LREAL" | "LINT" | "TIME" | "BOOL",
    cases: readonly Case[],
    options: Options,
  ): string[] => {
    const body = cases.map(([e], i) => `v[${i}] := ${e};`).join("\n");
    const ms =
      into === "TIME"
        ? cases.map((_, i) => `n[${i}] := TIME_TO_DINT(v[${i}]);`).join("\n")
        : "";
    const result = compile(
      `${DECLARATIONS}
PROGRAM Main
VAR ${VARIABLES}
v : ARRAY[0..${cases.length}] OF ${into}; n : ARRAY[0..${cases.length}] OF DINT; END_VAR
sc(a := 3.0, b := 2.0);
${body}
${ms}
END_PROGRAM`,
      options,
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const shown = into === "TIME" ? "N" : "V";
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `computed_${count++}`,
      mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout.precision(15);
for (int i = 0; i < ${cases.length}; ++i) std::cout << +p.${shown}[i].get() << " "; }`,
    });
    const found = out.trim().split(/\s+/).map(Number);
    expect(cases.map(([e], i) => `${e} = ${found[i]}`)).toEqual(
      cases.map(([e, value]) => `${e} = ${value}`),
    );
    return result.warnings.map((w) => w.message);
  };

  const SETS = [
    ["default", {}],
    ["TwinCAT", TWINCAT],
    ["iec-3", IEC3],
  ] as const;

  describe.each(SETS)("arguments keep their grouping, %s set", (set, opts) => {
    it("of REAL operands", () => {
      check(
        "LREAL",
        [
          ["MUL(y, x + 1.0)", 9],
          ["MUL(x + 1.0, y)", 9],
          ["DIV(y, x + 1.0)", 1],
          ["DIV(y, x / 4.0)", 6],
          ["SUB(y, x - 1.0)", 2],
          ["SUB(y, -x)", 5],
          ["MUL(y, x + 1.0, 2.0)", 18],
          ["MUL(IN1 := y, IN2 := x + 1.0)", 9],
          ["ADD(1.0, MUL(y, x + 1.0))", 10],
          ["grouped.f", 9],
          ["GroupedConst", 9],
          ["local", 9],
          ["Product(3.0, 2.0)", 9],
          ["sc.q", 1],
          ["sc.Less()", 2],
          ...(set === "iec-3" ? [] : [["MUL(k, x + 1.0)", 9] as const]),
        ],
        opts,
      );
    });

    it("of durations", () => {
      check(
        "TIME",
        [
          ["SUB(T#5s, T#2s - T#1s)", 4000],
          ["SUB_TIME(T#5s, T#2s - T#1s)", 4000],
          ["SUB(t, t - T#1s)", 1000],
          ["MUL(t + T#1s, 2)", 6000],
          ["DIV(t + T#1s, 3)", 1000],
          ["MUL_TIME(t + T#1s, k + 1)", 12000],
        ],
        opts,
      );
    });

    it("of integers", () => {
      check(
        "LINT",
        [
          ["MOD(17, k + 1)", 1],
          ["SUB(k, j - 1)", 0],
          ["DIV(20, k + 1)", 5],
          ["NEG(k + j)", -7],
          ["EXPT(k - 1, j - 1)", 8],
        ],
        opts,
      );
    });
  });

  describe.each(SETS)("a negative REAL constant, %s set", (set, opts) => {
    it("beside an unsigned integer is divided as a REAL", () => {
      const warnings = check(
        "LREAL",
        [
          ["ud3 / -10.0", -0.3],
          ["ud3 / -2.5", -1.2],
          ["ud3 / -0.5", -6],
          ["-2.4 / ud3", -0.8],
          ["ud3 / LREAL#-2.5", -1.2],
          ["ud3 / (-2.5)", -1.2],
          ["TO_UDINT(x) / -2.5", -0.8],
          ["DIV(ud3, -0.5)", -6],
          ["ul3 / -0.5", -6],
          ["DIV(ul3, -10.0)", -0.3],
          ["ud3 * -0.5", -1.5],
        ],
        opts,
      );
      expect(warnings.filter((w) => w.includes("mixes"))).toEqual([]);
    });

    it("beside an unsigned integer is compared as a REAL", () => {
      const warnings = check(
        "BOOL",
        [
          ["ud0 > -0.5", 1],
          ["ud0 = -0.5", 0],
          ["-0.5 < ul3", 1],
          ["ul3 <= -0.5", 0],
          ["u0 > -0.5", 1],
          ["ud0 > LREAL#-0.5", 1],
          ["GT(ud0, -0.5)", 1],
          ...(set === "iec-3"
            ? []
            : ([
                ["dw0 = -0.5", 0],
                ["w0 = -0.5", 0],
              ] as const)),
        ],
        opts,
      );
      expect(warnings.filter((w) => w.includes("mixes"))).toEqual([]);
    });
  });

  it.each(SETS)(
    "a constant past DINT makes the whole a LINT, %s set",
    (_, opts) => {
      check(
        "LINT",
        [
          ["5000000000 - d3 - d1", 4999999996],
          ["d1 + 5000000000 - d3", 4999999998],
          ["d1 + (5000000000 - d3)", 4999999998],
          ["d1 * (5000000000 - d3)", 4999999997],
          ["d1 + d3 * 5000000000", 15000000001],
          ["5000000000 * i2 + d3", 10000000003],
          ["d1 + 2147483648 + d3", 2147483652],
          ["5000000000 / d1 - d3", 4999999997],
          ["-(5000000000 - d3) - d1", -4999999998],
          ["5000000000 + u5 - d3", 5000000002],
          ["u5 - 5000000000 - u5", -5000000000],
          ["5000000000 - d3 - ud5", 4999999992],
          ["MAX(5000000000, d3) - d1", 4999999999],
          ["SEL(TRUE, d3, 5000000000 - d3) - d1", 4999999996],
          ["MOVE(5000000000 - d3) - d1", 4999999996],
          ["ABS(d3 - 5000000000) - d3", 4999999994],
          ["LIMIT(d3, 5000000000 - d3 - d1, 6000000000)", 4999999996],
          ["ADD(5000000000, d3) - d1", 5000000002],
          ["ADD(d3, d1, 5000000000)", 5000000004],
          ["SUB(d3, 5000000000)", -4999999997],
          ["MUL(5000000000, d3)", 15000000000],
          ["DIV(5000000000, d3)", 1666666666],
          ["MOD(5000000000, d3)", 2],
          ["wide.f", 4999999996],
          ["wideLocal", 4999999996],
          ["d3 - 7 - d1", -5],
        ],
        opts,
      );
      check(
        "BOOL",
        [
          ["5000000000 - d3 - d1 = 4999999996", 1],
          ["5000000000 - d3 > u5", 1],
        ],
        opts,
      );
    },
  );

  it.each(SETS)(
    "a CASE of such a LINT matches its label, %s set",
    (_, opts) => {
      const result = compile(
        `PROGRAM Main
VAR r : INT; d, e : DINT := 1; END_VAR
CASE 5000000000 - d - e OF 4999999998: r := 1; ELSE r := 2; END_CASE;
END_PROGRAM`,
        opts,
      );
      expect(result.errors).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `computed_${count++}`,
        mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); }`,
      });
      expect(out.trim()).toBe("1");
    },
  );

  it.each([SETS[0], SETS[2]])(
    "a narrow unsigned difference below 0 is a signed value, %s set",
    (_, opts) => {
      const compared = check(
        "BOOL",
        [
          ["us1 - us3 < ud0", 1],
          ["ud0 > us1 - us3", 1],
          ["us1 - us3 < ulz", 1],
          ["(us1 - us3) * 2 < ud0", 1],
          ["-us1 < ud0", 1],
          ["alias1 - us3 < ud0", 1],
          ["LT(us1 - us3, u0)", 1],
          ["LT(us1 - us3, ud0)", 1],
          ["LT(u0 - 5, ud0)", 1],
          ["GE(us1 - us3, u0)", 0],
          ["MIN(us1 - us3, u0) < ud0", 1],
          ["signedDefaults.g", 1],
          ["us1 + us3 > ud0", 1],
        ],
        opts,
      );
      expect(compared).toEqual([]);
      check(
        "LINT",
        [
          ["MAX(us1 - us3, u0)", 0],
          ["MIN(us1 - us3, u0)", -2],
          ["MUX(0, us1 - us3, u0)", -2],
          ["MUX(0, us1 - us3, ud0)", -2],
          ["SEL(FALSE, us1 - us3, ud0)", -2],
          ["LIMIT(us1 - us3, us1, u5)", 1],
          ["MAX(us1 - us3, ud0)", 0],
          ["MIN(ud0, us1 - us3)", -2],
          ["(us1 - us3) + ud0", -2],
          ["ud3 * (us1 - us3)", -6],
          ["(us1 - us3) / ud3", 0],
          ["(us1 - us3) MOD ud3", -2],
          ["ud3 / (us1 - us3)", -1],
          ["MUL(us1 - us3, ud3)", -6],
          ["signedDefaults.f", -3],
          ["signedDefaults.h", -2],
        ],
        opts,
      );
    },
  );

  it.each([SETS[0], SETS[2]])(
    "a UDINT beside an untyped negative constant is computed by value, %s set",
    (_, opts) => {
      check(
        "LINT",
        [
          ["-1 + ud0", -1],
          ["ud0 + -1", -1],
          ["ud3 * -1", -3],
          ["-1 * ud3", -3],
          ["-5 - ud3", -8],
          ["-5 + ud0 - 1", -6],
          ["ud3 * (1 - 3)", -6],
          ["LIMIT(0, -1 + ud0, 9)", 0],
          ["(-1 + ud0) / 2", 0],
          ["MUL(ud3, -1)", -3],
          ["ADD(-1, ud0)", -1],
          ["SUB(-5, ud3)", -8],
          ["ud0 - 1", 4294967295],
        ],
        opts,
      );
    },
  );

  it("a REAL made of a LINT operation is selected as a REAL", () => {
    check(
      "LREAL",
      [
        ["MIN((ud3 * d3) * 0.5, y)", 3],
        ["MAX((ud3 * d3) * 0.5, y)", 4.5],
        ["MAX((us1 - us3) * 0.25, -1.0)", -0.5],
      ],
      {},
    );
  });

  it("a narrow unsigned difference beside a ULINT warns", () => {
    const warnings = check(
      "LINT",
      [["ULINT_TO_LINT(MAX(us3 - us1, ul3))", 3]],
      {},
    );
    expect(warnings).toContain(
      "MAX takes a computed value that may be negative as ULINT, where it counts as a large number; convert one of them",
    );
  });

  it("a result of such a selection keeps the checked type", () => {
    const { errors } = compile(
      `PROGRAM Main
VAR a, b : USINT; u : UINT; END_VAR
u := MAX(a - b, u);
END_PROGRAM`,
      IEC3,
    );
    expect(errors).toEqual([]);
  });

  it("arithmetic with a signed operand stays signed in the TwinCAT set", () => {
    check(
      "LINT",
      [
        ["us0 - sn - us254", -127],
        ["us0 - sn MOD s1 - us254", -254],
        ["MOVE(us0) + sn - us254", -381],
        ["MOVE(us0 + sn) - us3", -130],
        ["us0 - sn - us254 - us254", -381],
        ["us254 * (us0 - sn - us254)", -32258],
        ["(us0 - sn - us254) / us3", -42],
        ["(us0 - sn - us254) MOD us3", -1],
        ["us0 + sn - 5", -132],
        ["us0 + sn - ud5", -132],
        ["-(us0 - sn) - us254", -381],
        ["SUB(us0 + sn, us254)", -381],
        ["MAX(us0 - sn - us254, 0)", 0],
        ["MIN(us0 + sn, us3) - us3", -130],
        ["us0 + sn + 5000000000 - us254", 4999999619],
        ["us1 - us3", 4294967294],
        ["us1 - us3 - us3", 4294967291],
      ],
      TWINCAT,
    );
    check(
      "BOOL",
      [
        ["us0 - sn - us254 < 0", 1],
        ["us0 - sn - us254 < u5", 1],
        ["us0 + sn < ud5", 1],
        ["us1 - us3 < 0", 0],
      ],
      TWINCAT,
    );
  });

  it.each(SETS)(
    "an integer power inside a selection stays an integer, %s set",
    (_, opts) => {
      check(
        "LINT",
        [
          ["MAX(l10, l10 ** 2) MOD 7", 2],
          ["MIN(l10, l10 ** 2) MOD 7", 3],
          ["LIMIT(0, l10 ** 2, 50) MOD 7", 1],
          ["SEL(TRUE, l10, l10 ** 2) MOD 7", 2],
          ["MUX(1, l10, l10 ** 2) MOD 7", 2],
          ["ABS(l10 ** 2) MOD 7", 2],
          ["MOVE(l10 ** 2) MOD 7", 2],
          ["1007 MOD MAX(l10, l10 ** 2)", 7],
          ["MAX(l10, MIN(l10 ** 2, 60)) MOD 7", 4],
          ["MAX(l10, l10 ** 2, l10 ** 3) MOD 7", 6],
          ["MAX(l10, EXPT(l10, 2)) MOD 7", 2],
          ["MAX(k, k ** 2) MOD j", 1],
          ["MAX(l10, l10 ** 2) - l10", 90],
          ["MAX(k, (k + 297) ** 5)", 2430000000000],
          ["MUX(2, k, k, (k + 297) ** 5)", 2430000000000],
        ],
        opts,
      );
    },
  );

  it("negates a whole bitwise argument, and subtracts a whole ULINT one", () => {
    check(
      "LINT",
      [
        ["NEG(w1 AND w3)", -15],
        ["SUB(d, ul - 1)", -9],
      ],
      {},
    );
  });
});
