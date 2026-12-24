// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * SEL, MUX and LIMIT have the type of the inputs they select from: STRINGs
 * and durations are refused where a value of another type is taken.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const program = (body: string): string => `TYPE TS : STRING(10); END_TYPE
FUNCTION TakesReal : INT VAR_INPUT x : LREAL; END_VAR TakesReal := 1; END_FUNCTION
PROGRAM Main
VAR r : INT; b : BOOL := TRUE; k : INT; s : STRING := 'abc'; t : STRING := 'de'; a, c : TS; w, v : WSTRING;
  x : LREAL := 2.5; i : INT; d1, d2 : TIME; ch : CHAR; END_VAR
${body}
END_PROGRAM
`;
const errorsOf = (body: string): string[] =>
  compile(program(body)).errors.map((e) => e.message);

describe("SEL, MUX and LIMIT of STRINGs", () => {
  it.each(["SEL(b, s, t)", "MUX(k, s, t)", "LIMIT(s, s, t)", "SEL(b, a, c)"])(
    "%s is no number, time or BOOL",
    (call) => {
      expect(errorsOf(`x := ${call};`)).toEqual([
        "Cannot assign STRING to LREAL",
      ]);
      expect(errorsOf(`i := ${call};`)).toEqual([
        "Cannot assign STRING to INT",
      ]);
      expect(errorsOf(`d1 := ${call};`)).toEqual([
        "Cannot assign STRING to TIME",
      ]);
      expect(errorsOf(`b := ${call};`)).toEqual([
        "Cannot assign STRING to BOOL",
      ]);
      expect(errorsOf(`w := ${call};`)).toEqual([
        "Cannot assign STRING to WSTRING",
      ]);
      expect(errorsOf(`r := TakesReal(${call});`)).toEqual([
        "Cannot assign STRING to LREAL",
      ]);
    },
  );

  it("nor are literals, WSTRINGs and nested calls", () => {
    expect(errorsOf("i := SEL(b, '1', '2');")).toEqual([
      "Cannot assign STRING to INT",
    ]);
    expect(errorsOf("x := SEL(b, w, v);")).toEqual([
      "Cannot assign WSTRING to LREAL",
    ]);
    expect(errorsOf("x := MUX(k, s, SEL(b, s, t));")).toEqual([
      "Cannot assign STRING to LREAL",
    ]);
  });

  it("LIMIT of durations is a duration", () => {
    expect(errorsOf("x := LIMIT(d1, d2, d1);")).toEqual([
      "Cannot assign TIME to LREAL",
    ]);
    expect(errorsOf("d1 := LIMIT(T#1s, d2, T#2s);")).toEqual([]);
  });

  it.skipIf(!hasGpp)("a STRING or CHAR takes them", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-selected-"));
    try {
      const result = compile(
        program(`t := SEL(b, s, t); r := LEN(t); a := MUX(k, s, 'x'); r := r + 10 * LEN(a);
s := LIMIT('a', 'bcd', 'c'); r := r + 100 * LEN(s); ch := SEL(b, 'a', 'b'); IF ch = SEL(b, 'a', 'b') THEN r := r + 1000; END_IF
x := LIMIT(0.0, x, 1.0); r := r + REAL_TO_INT(LREAL_TO_REAL(x)) * 10000;`),
        { headerFileName: "generated.hpp" },
      );
      expect(result.errors).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir: dir,
          pchPath: createPCH(dir),
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: "selected",
          mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); }\n`,
        }).trim(),
      ).toBe("11332");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
