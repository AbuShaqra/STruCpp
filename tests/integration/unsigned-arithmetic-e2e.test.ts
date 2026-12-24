// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Arithmetic of USINT, UINT, BYTE and WORD: by value, or as 32 bits unsigned
 * with the feature unsigned_arithmetic (values measured in TwinCAT 4026.22).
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

describe.skipIf(!hasGpp)("arithmetic of narrow unsigned integers", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-unsigned-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The LINT array `l` after one run of the statements. */
  const values = (statements: string[], options: Options): string[] => {
    const body = statements
      .map((s, i) =>
        s.replace(/^@ := /, `l[${i}] := `).replaceAll("@", `l[${i}]`),
      )
      .join("\n");
    const result = compile(
      `FUNCTION Take : LINT VAR_INPUT x : LINT; END_VAR Take := x; END_FUNCTION
PROGRAM Main
VAR u : UINT := 100; u3 : UINT := 300; m : UINT := 65535; us : USINT := 1; us3 : USINT := 3; w : WORD := 100;
ud : UDINT := 50; udb : UDINT := 100; i : INT := -7; d : DINT := 3; x : REAL := 0.025; lr : LREAL; t : TIME;
aa : ARRAY[-300..5] OF LINT; ul : ULINT := 10000000000000000000; ten : INT := 10; one : INT := 1; dw : DWORD;
i8 : SINT := -8; u8 : USINT := 129; l : ARRAY[0..39] OF LINT; lx : LINT := 1; END_VAR
VAR CONSTANT K : UINT := 300; Ki : INT := 300; Kt : INT := 10; END_VAR
aa[-200] := 77;
${body}
END_PROGRAM`,
      options,
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `unsigned_${count++}`,
      mainCode: `#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < ${statements.length}; ++i) std::cout << static_cast<long long>(p.L[i].get()) << " "; }`,
    });
    return out.trim().split(/\s+/);
  };

  const check = (
    cases: readonly (readonly [string, string])[],
    options: Options,
  ): void => {
    const found = values(
      cases.map(([s]) => s),
      options,
    );
    expect(cases.map(([s], i) => `${s} ${found[i]}`)).toEqual(
      cases.map(([s, v]) => `${s} ${v}`),
    );
  };

  it("is 32 bits unsigned in the TwinCAT set", () => {
    check(
      [
        ["@ := u - u3;", "4294967096"],
        ["@ := u - 300;", "4294967096"],
        ["@ := 50 - u;", "4294967246"],
        ["@ := us - us3;", "4294967294"],
        ["@ := w - 300;", "4294967096"],
        ["@ := u - K;", "4294967096"],
        ["@ := (u - u3) + 1;", "4294967097"],
        ["@ := (u - u3) / 2;", "2147483548"],
        ["@ := (u - u3) MOD 7;", "0"],
        ["@ := (u - u3) * 2;", "4294966896"],
        ["@ := (u - u3) / (-1);", "0"],
        ["@ := (u - u3) + ud;", "4294967146"],
        ["@ := (u - u3) + lx;", "4294967097"],
        ["@ := (u + 1) / (u - u3);", "0"],
        ["@ := us * 100 - 500;", "4294966896"],
        ["@ := m * m;", "4294836225"],
        ["@ := MAX(u - u3, 5);", "4294967096"],
        ["@ := LIMIT(0, u - u3, 5);", "5"],
        ["@ := Take(u - u3);", "4294967096"],
        ["@ := UINT_TO_LINT(u - u3);", "65336"],
        ["@ := TO_LINT(u - u3);", "65336"],
        ["lr := u - u3; @ := LREAL_TO_LINT(lr);", "4294967096"],
        ["IF (u - u3) > 5 THEN @ := 1; END_IF", "1"],
        ["IF (u - u3) < 0 THEN @ := 1; END_IF", "0"],
        ["IF (u - u3) > -5 THEN @ := 1; END_IF", "0"],
        ["IF (u - u3) = 65336 THEN @ := 1; END_IF", "0"],
      ],
      TWINCAT,
    );
  });

  it("is signed beside a signed variable in the TwinCAT set", () => {
    check(
      [
        ["@ := (u - u3) + i;", "-207"],
        ["@ := (u - u3) / i;", "28"],
        ["@ := (u - u3) / 2 + i;", "2147483541"],
        ["@ := (u - u3) + INT#1;", "-199"],
        ["@ := u - Ki;", "-200"],
        ["@ := u - i;", "107"],
        ["@ := i - u;", "-107"],
        ["@ := -u;", "-100"],
        ["@ := -(u - u3);", "200"],
        ["@ := -(u3 - u);", "-200"],
        ["IF (u - u3) > i THEN @ := 1; END_IF", "0"],
        ["IF (u - u3) > INT#5 THEN @ := 1; END_IF", "0"],
        ["IF d > (u - u3) THEN @ := 1; END_IF", "1"],
        ["d := u - u3; @ := d;", "-200"],
        ["i := us - us3; @ := i;", "-2"],
        ["@ := aa[u - u3];", "77"],
        ["CASE u - u3 OF -200: @ := 1; END_CASE", "1"],
        ["FOR d := 0 TO u - u3 DO @ := 1; END_FOR", "0"],
      ],
      TWINCAT,
    );
  });

  it.each([
    ["default", {}],
    ["iec-3", { dialect: "iec-3" }],
  ] as const)("is by value in the set %s", (_set, options) => {
    check(
      [
        ["@ := u - u3;", "-200"],
        ["@ := (u - u3) / 2;", "-100"],
        ["@ := (u - u3) MOD 7;", "-4"],
        ["@ := us * 100 - 500;", "-400"],
        ["IF (u - u3) > 5 THEN @ := 1; END_IF", "0"],
        ["@ := aa[u - u3];", "77"],
        ["@ := m * m;", "4294836225"],
        ["@ := m * 40000;", "2621400000"],
        ["@ := m * m - m;", "4294770690"],
        ["@ := (u - u) * m - m;", "-65535"],
        ["IF m * m > 5 THEN @ := 1; END_IF", "1"],
        ["u := m * m; @ := u; u := 100;", "1"],
        ["@ := MAX(m * m, 5);", "4294836225"],
      ],
      options,
    );
  });

  const shifts: [string, string][] = [
    ["@ := SHR(u - u3, 1);", "32668"],
    ["@ := ROL(u - u3, 1);", "65137"],
    ["@ := ROR(u - u3, 1);", "32668"],
    ["@ := ROL(u8 + u8, 1);", "4"],
    ["@ := SHR(INT#-32768 - one, 1);", "16383"],
  ];
  it("shifts and rotates a sum in the width of its type", () => {
    check([...shifts, ["@ := SHL(u - u3, 1);", "-400"]], {});
    check([...shifts, ["@ := SHL(u - u3, 1);", "4294966896"]], TWINCAT);
  });

  it("AND, OR and XOR with a signed operand are unsigned in the TwinCAT set", () => {
    const cases = (values: string[]): [string, string][] =>
      [
        "@ := i8 OR u;",
        "@ := i OR (u - u3);",
        "@ := i8 OR u8;",
        "@ := u OR -1;",
        "@ := udb XOR i;",
        "IF (u OR i) > 0 THEN @ := 1; END_IF",
        "@ := (u OR i) + d;",
        "@ := lx OR i;",
      ].map((s, n) => [s, values[n]!]);
    check(cases(["-4", "-7", "-7", "-1", "-99", "0", "0", "-7"]), {});
    check(
      cases([
        "4294967292",
        "4294967289",
        "4294967289",
        "4294967295",
        "4294967197",
        "1",
        "0",
        "-7",
      ]),
      TWINCAT,
    );
  });

  it("computes UDINT with a signed integer by value, in 32 bits signed in the TwinCAT set", () => {
    const both: [string, string][] = [
      ["@ := ud + i * 10;", "-20"],
      ["@ := i * 10 + ud;", "-20"],
      ["@ := d - ud;", "-47"],
      ["@ := ud * i;", "-350"],
      ["@ := ud / i;", "-7"],
      ["@ := d - ud MOD i;", "2"],
      ["@ := SUB(d, ud);", "-47"],
      ["lr := (ud + i * 10) * 0.5; @ := LREAL_TO_LINT(lr);", "-10"],
    ];
    check([...both, ["@ := (ud - udb) * i;", "-30064770722"]], {});
    check(
      [
        ...both,
        ["@ := (ud - udb) * i;", "350"],
        ["dw := 16#80000010; dw := SHR(SHL(dw * one, 1), 1); @ := dw;", "16"],
      ],
      TWINCAT,
    );
  });

  it("divides a ULINT by a signed integer by value, as LINT in the TwinCAT set", () => {
    const cases = (values: string[]): [string, string][] =>
      [
        "ul := 10000000000000000000; ul := ul / ten; @ := ul;",
        "ul := 10000000000000000000; @ := ul / INT#-10;",
        "ul := 10000000000000000001; @ := ul MOD ten;",
        "ul := 10000000000000000001; ul := ul / Kt; @ := ul;",
        "ul := 3; @ := i / ul;",
        "ul := 4; @ := i MOD ul;",
      ].map((s, n) => [s, values[n]!]);
    check(
      cases([
        "1000000000000000000",
        "-1000000000000000000",
        "1",
        "1000000000000000000",
        "-2",
        "-3",
      ]),
      {},
    );
    check(
      cases([
        "-844674407370955161",
        "844674407370955161",
        "-5",
        "-844674407370955161",
        "-2",
        "-3",
      ]),
      TWINCAT,
    );
  });

  it("takes a constant that is not negative as a divisor of a ULINT under iec-3", () => {
    const errors = (divisor: string): string[] =>
      compile(
        `PROGRAM Main VAR c : ULINT := 1000; n : INT := 10; END_VAR
VAR CONSTANT K : INT := 10; M : INT := -10; END_VAR c := c / ${divisor}; END_PROGRAM`,
        { dialect: "iec-3" },
      ).errors.map((e) => e.message);
    expect(errors("K")).toEqual([]);
    for (const divisor of ["M", "n"]) {
      expect(errors(divisor)).toEqual([
        "'/' mixes unsigned ULINT and signed INT: the result is a LINT; convert one of them",
      ]);
    }
  });

  it("takes a product of mixed signs beside a REAL or a duration", () => {
    for (const options of [{}, TWINCAT]) {
      check(
        [
          ["lr := x * (udb * d); @ := LREAL_TO_LINT(lr * 10.0);", "75"],
          ["lr := x + x * (udb / d); @ := LREAL_TO_LINT(lr * 1000.0);", "850"],
          ["t := T#1s * (udb * d); @ := TIME_TO_LINT(t);", "300000"],
          ["t := T#1s; t := t * (udb / d); @ := TIME_TO_LINT(t);", "33000"],
          ["lr := x * (m * m); IF lr > 1.0 THEN @ := 1; END_IF", "1"],
        ],
        options,
      );
    }
  });
});
