// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 120: constant messages spell a path as written, not upper-cased
 * through the lexer; a test file names its instance, not the type.
 */
import { describe, it, expect } from "vitest";
import { compile, parseTestFile, analyzeTestFile } from "../../src/index.js";

const errors = (source: string): string[] =>
  compile(source, { headerFileName: "generated.hpp" }).errors.map(
    (e) => e.message,
  );

describe("S21 item 120: constant path spelling", () => {
  it("keeps the source spelling of members and pointer dereferences", () => {
    expect(
      errors(`TYPE St : STRUCT fld : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK Fb
VAR PUBLIC CONSTANT cVal : INT := 1; END_VAR
VAR PUBLIC CONSTANT s : St := (fld := 1); END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : Fb; ptr : POINTER TO Fb; END_VAR
fb.cVal := 1;
fb.s.fld := 2;
ptr^.cVal := 3;
END_PROGRAM`),
    ).toEqual([
      "Cannot assign to CONSTANT variable 'fb.cVal'",
      "Cannot assign to CONSTANT variable 'fb.s'",
      "Cannot assign to CONSTANT variable 'ptr^.cVal'",
    ]);
  });

  it("ignores identifiers in a string literal and spells multi-name declarations", () => {
    const uninitialized = compile(
      `PROGRAM Main
VAR CONSTANT firstOne, secondTwo : INT; END_VAR
END_PROGRAM`,
      { headerFileName: "generated.hpp" },
    );
    expect(uninitialized.errors).toEqual([]);
    expect(uninitialized.warnings.map((e) => e.message)).toEqual([
      "CONSTANT variable 'firstOne, secondTwo' has no initializer; it gets the default value of its type",
    ]);
    const r = compile(
      `TYPE S : STRUCT b : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR s : S; END_VAR
PROPERTY PK : POINTER TO S
GET
VAR t : REFERENCE TO S; END_VAR
t REF= THIS^.s;
PK := ADR(t);
END_GET
END_PROPERTY
METHOD m
VAR s2 : STRING; END_VAR
s2 := 'this^.s.b.kf';
THIS^.PK^.b.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        features: ["fb_property", "self_caret"],
      },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign to CONSTANT variable 'THIS^.S.b.kf'",
    ]);
    for (const line of [
      "s2 := 'x$' THIS^.s.b.KF';",
      "(* nested (* THIS^.s.b.KF *) *)",
    ]) {
      const masked = compile(
        `TYPE S : STRUCT b : B; END_STRUCT END_TYPE
FUNCTION_BLOCK B
VAR CONSTANT kf : INT := 5; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C
VAR s : S; END_VAR
PROPERTY PK : POINTER TO S
GET
VAR t : REFERENCE TO S; END_VAR
t REF= THIS^.s;
PK := ADR(t);
END_GET
END_PROPERTY
METHOD m
VAR s2 : STRING; END_VAR
${line}
THIS^.PK^.b.kf := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR c : C; END_VAR c(); c.m(); END_PROGRAM`,
        {
          headerFileName: "generated.hpp",
          features: ["fb_property", "self_caret"],
        },
      );
      expect(masked.errors.map((e) => e.message)).toEqual([
        "Cannot assign to CONSTANT variable 'THIS^.S.b.kf'",
      ]);
    }
  });

  it("names the test instance, with its source spelling", () => {
    const compiled = compile(
      `FUNCTION_BLOCK Fb
VAR CONSTANT cVal : INT := 1; END_VAR
END_FUNCTION_BLOCK`,
      { headerFileName: "generated.hpp" },
    );
    expect(compiled.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 't'
VAR fb : Fb; END_VAR
fb.cVal := 3;
END_TEST`,
      "t.test.st",
      {},
    );
    expect(parsed.errors).toEqual([]);
    expect(
      analyzeTestFile(
        parsed.testFile!,
        compiled.symbolTables!,
        compiled.ast,
      ).errors.map((e) => e.message),
    ).toEqual(["Cannot assign to CONSTANT variable 'fb.cVal'"]);
  });
});
