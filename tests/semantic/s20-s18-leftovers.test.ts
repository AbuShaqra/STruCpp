// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 11: (S18 G7) a METHOD that cannot be renamed because a library
 * declares its slot is named as written, even when the library spells it in
 * another case; (S18 G9) a typed p^ softened at every level of a nesting.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

function library(source: string, stNamespace?: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: "li.st" }], {
    name: "li",
    version: "1.0.0",
    namespace: "strucpp",
    ...(stNamespace !== undefined ? { stNamespace } : {}),
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

const errors = (
  source: string,
  lib: StlibArchive,
  features: string[] = [],
): string[] =>
  compile(source, { features, libraries: [lib] }).errors.map((e) => e.message);

describe("S20-11: library-slot METHOD errors spell the METHOD as written", () => {
  const slot = library(
    `FUNCTION_BLOCK FBB
METHOD start_ : INT
start_ := 3;
END_METHOD
END_FUNCTION_BLOCK
`,
    "LI",
  );
  const source = (method: string): string => `FUNCTION_BLOCK Fb EXTENDS LI.FBB
VAR start : INT := 1; END_VAR
METHOD Start : INT
Start := 4;
END_METHOD
METHOD ${method} : INT
${method} := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : Fb; END_VAR
f();
END_PROGRAM
`;

  it.each(["Start_", "sTart_", "START_"])("names METHOD %s as written", (m) => {
    expect(errors(source(m), slot, ["+library_namespaces"])).toEqual([
      `METHOD '${m}' of 'Fb' has the C++ name a renamed member of 'Fb' takes, and cannot be renamed: 'FBB' of library li declares it under that name; rename the member or the METHOD`,
    ]);
  });

  it("names a METHOD named like its block as written", () => {
    const keeps = library(`INTERFACE I_M
METHOD FB_C : INT END_METHOD
END_INTERFACE
`);
    expect(
      errors(
        `FUNCTION_BLOCK Fb_C IMPLEMENTS I_M
METHOD fb_c : INT
  fb_c := 3;
END_METHOD
END_FUNCTION_BLOCK`,
        keeps,
      ),
    ).toEqual([
      // The block's name is written in two cases here, so it keeps the upper-cased form
      "METHOD 'fb_c' of 'FB_C' is named like its block, which C++ cannot build, and cannot be renamed: a library's 'I_M' declares it under that name",
    ]);
  });
});

describe("S20-11: typed p^ softening through nested statements", () => {
  it("softens each nested condition and store on its own", () => {
    const r = compile(`PROGRAM MAIN
VAR lt : LTIME; plt : POINTER TO LTIME; pi : POINTER TO INT; x : DINT; s : STRING; END_VAR
plt := ADR(lt);
IF plt^ THEN
  WHILE plt^ DO
    CASE plt^ OF
      1: pi^ := lt;
    ELSE
      x := s;
    END_CASE;
  END_WHILE;
ELSIF plt^ THEN
  pi^ := lt;
END_IF;
END_PROGRAM
`);
    const at = (d: { line: number; column: number; message: string }): string =>
      `${d.line}:${d.column}: ${d.message}`;
    const SOFT =
      " (through a pointer dereference; refused under iec-3 and --strict)";
    expect(r.errors.map(at)).toEqual(["9:12: Cannot assign STRING to DINT"]);
    expect(r.warnings.map(at).sort()).toEqual([
      `12:7: Condition must be a boolean or bit type, got LTIME${SOFT}`,
      `13:10: Cannot assign LTIME to INT${SOFT}`,
      `4:4: Condition must be a boolean or bit type, got LTIME${SOFT}`,
      `5:9: Condition must be a boolean or bit type, got LTIME${SOFT}`,
      `6:10: CASE selector must be an integer, bit, or enum type, got LTIME${SOFT}`,
      `7:17: Cannot assign LTIME to INT${SOFT}`,
    ]);
  });
});
