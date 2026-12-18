// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 148: a source global or PROGRAM named like a library
 * enumeration's type is refused when the program reads that enumeration's
 * bare value, instead of emitting `EA::LA` against the shadowed type name.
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
    { name: "LEnum", version: "1.0.0", namespace: "lenum" },
  ).archive;

const errorMessages = (source: string): string[] =>
  compile(source, {
    headerFileName: "generated.hpp",
    libraries: [LIBRARY()],
  }).errors.map((e) => e.message);

describe("S21 item 148: a source name shadowing a library enum type", () => {
  it("refuses a global named like the enumeration whose bare value is read", () => {
    const r = compile(
      `VAR_GLOBAL EA : INT := 1; END_VAR
PROGRAM Main
VAR v : DINT; END_VAR
v := LA;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [LIBRARY()] },
    );
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({
      message:
        "'EA' is declared here and also by library 'LEnum', whose enumeration this program uses. Rename the declaration.",
      line: 1,
      column: 12,
      severity: "error",
    });
    expect(r.cppCode ?? "").not.toContain("EA::LA");
  });

  it("refuses a PROGRAM named like the enumeration whose bare value is read", () => {
    const r = compile(
      `PROGRAM EA
VAR v : DINT; END_VAR
v := LA;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [LIBRARY()] },
    );
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({
      message:
        "'EA' is declared here and also by library 'LEnum', whose enumeration this program uses. Rename the declaration.",
      line: 1,
      column: 1,
      severity: "error",
    });
    expect(r.cppCode ?? "").not.toContain("EA::LA");
  });

  it("accepts the source name when the library enumeration is not used", () => {
    expect(
      errorMessages(`VAR_GLOBAL EA : INT := 1; END_VAR
PROGRAM Main
VAR v : DINT; END_VAR
v := EA;
END_PROGRAM`),
    ).toEqual([]);
  });

  it("uses the checker's resolved enumeration when another shares the member name", () => {
    const library = compileStlib(
      [
        {
          source: `TYPE EA : (LA, LB); END_TYPE
TYPE EB : (LA, LC); END_TYPE`,
          fileName: "enums.st",
        },
      ],
      { name: "LBoth", version: "1.0.0", namespace: "lboth" },
    ).archive;
    const r = compile(
      `VAR_GLOBAL EA : INT := 1; END_VAR
PROGRAM Main
VAR v : EB; END_VAR
v := LA;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [library] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("EB::LA");
    expect(r.cppCode).not.toContain("EA::LA");
  });

  it("leaves a source variable over a library enumerator alone", () => {
    const r = compile(
      `PROGRAM Main
VAR b : BOOL; LA : BOOL := TRUE; END_VAR
b := LA;
END_PROGRAM`,
      { headerFileName: "generated.hpp", libraries: [LIBRARY()] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("B = LA;");
    expect(r.cppCode).not.toContain("EA::LA");
  });
});
