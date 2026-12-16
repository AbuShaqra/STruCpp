// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 108: a library enumeration's value used bare, when the program
 * never names the enumeration's type, still brings the enumeration's
 * declaration into the generated C++ (the value is qualified `EA::LA`).
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const LIBRARY = (): StlibArchive =>
  compileStlib(
    [
      {
        source: `TYPE EA : (X1, LA, LB); END_TYPE
VAR_GLOBAL gv : EA; END_VAR`,
        fileName: "ea.st",
      },
    ],
    { name: "L", version: "1.0.0", namespace: "L" },
  ).archive;

describe("S21 item 108: a bare library enum value", () => {
  it("brings the enumeration's declaration into the generated code", () => {
    const result = compile(
      `PROGRAM Main
VAR b : BOOL; END_VAR
IF X1 = X1 THEN b := TRUE; END_IF
b := LA = LB;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [LIBRARY()] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(result.headerCode).toContain("enum class EA");
    expect(result.cppCode).toContain("EA::X1");
    expect(result.cppCode).toContain("EA::LA");
    expect(result.cppCode).toContain("EA::LB");
  });

  it("leaves a source name over a library enumerator alone", () => {
    // `LA` is a source variable here: no enumeration is needed for it
    const result = compile(
      `PROGRAM Main
VAR b : BOOL; LA : BOOL; END_VAR
b := LA;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [LIBRARY()] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(result.headerCode ?? "").not.toContain("enum class EA");
    expect(result.cppCode).toContain("B = LA;");
  });

  it("does not seed from a POU local of the enumerator's name", () => {
    // The initial value's operands keep no resolved type; the local `LA`
    // names the program's variable, not the library enumeration
    const result = compile(
      `VAR_GLOBAL MyInt : INT; END_VAR
TYPE SB : STRUCT flag : BOOL; END_STRUCT END_TYPE
PROGRAM Main
VAR LA : BOOL := TRUE; s : SB := (flag := LA = LA); b : BOOL; END_VAR
b := s.flag;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [LIBRARY()] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(result.headerCode ?? "").not.toContain("enum class EA");
  });

  it("follows a library body's enum values to the enum's chunk", () => {
    const library = compileStlib(
      [
        {
          source: `TYPE EA : (X1, LA, LB); END_TYPE
FUNCTION FBARE : BOOL
FBARE := LA = LB;
END_FUNCTION
FUNCTION FTYP : BOOL
FTYP := EA#LA = EA#LB;
END_FUNCTION`,
          fileName: "ea.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const result = compile(
      `PROGRAM Main
VAR b1, b2 : BOOL; END_VAR
b1 := FBARE();
b2 := FTYP();
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(result.headerCode).toContain("enum class EA");
    expect(result.cppCode).toContain("EA::LA == EA::LB");
  });

  it("keeps the qualified enumeration when another enum shares its member names", () => {
    const library = compileStlib(
      [
        {
          source: `TYPE EA : (LA, LB); END_TYPE
TYPE EB : (LA, LB); END_TYPE
FUNCTION F : BOOL
F := EA#LA = EA#LB;
END_FUNCTION`,
          fileName: "ea.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    ).archive;
    const result = compile(
      `PROGRAM Main
VAR b : BOOL; END_VAR
b := F();
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library] },
    );
    expect(result.errors.map((e) => e.message)).toEqual([]);
    expect(result.headerCode).toContain("enum class EA");
    expect(result.cppCode).toContain("EA::LA == EA::LB");
  });
});
