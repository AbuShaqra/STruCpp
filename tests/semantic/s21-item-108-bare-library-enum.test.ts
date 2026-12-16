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
});
