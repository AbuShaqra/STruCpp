// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 121: a STRUCT field default naming a global through a member or a
 * library's non-constant global is refused like a plain global variable.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";

const errors = (
  source: string,
  options: Parameters<typeof compile>[1] = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

describe("S21 item 121: STRUCT field defaults and globals", () => {
  it("refuses a global FB instance read through a member", () => {
    expect(
      errors(`FUNCTION_BLOCK H
VAR q : INT := 3; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL LH : H; END_VAR
TYPE S : STRUCT a : INT := LH.Q; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : S; END_VAR END_PROGRAM
`),
    ).toEqual([
      "The default of STRUCT field 'S.a' must be a constant expression: 'LH.q' is a global variable, not a constant",
    ]);
  });

  it("refuses a global indexed by an element", () => {
    expect(
      errors(`VAR_GLOBAL G : ARRAY[0..1] OF INT; END_VAR
TYPE S : STRUCT a : INT := G[0]; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : S; END_VAR END_PROGRAM
`),
    ).toEqual([
      "The default of STRUCT field 'S.a' must be a constant expression: 'G' is a global variable, not a constant",
    ]);
  });

  it("refuses a non-constant library global but keeps a library constant", () => {
    const lib = compileStlib(
      [
        {
          source: `VAR_GLOBAL CONSTANT LK : INT := 7; END_VAR
VAR_GLOBAL LG1 : INT := 9; END_VAR`,
          fileName: "g.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    );
    expect(lib.errors).toEqual([]);
    expect(
      errors(
        `TYPE S : STRUCT a : INT := LG1; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : S; END_VAR END_PROGRAM
`,
        { libraries: [lib.archive] },
      ),
    ).toEqual([
      "The default of STRUCT field 'S.a' must be a constant expression: 'LG1' is a global variable, not a constant",
    ]);
    expect(
      errors(
        `TYPE S : STRUCT a : INT := LK; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : S; END_VAR END_PROGRAM
`,
        { libraries: [lib.archive] },
      ),
    ).toEqual([]);
  });

  it("refuses a constant read through a member or element, and keeps inherited fields as fields", () => {
    expect(
      errors(`TYPE S2 : STRUCT x : INT; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KC : S2 := (x := 5); END_VAR
TYPE S : STRUCT a : INT := KC.X; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : S; END_VAR END_PROGRAM
`),
    ).toEqual([
      "The default of STRUCT field 'S.a' must be a constant expression: 'KC.x' reads a constant through a member or element, which is not folded",
    ]);
    expect(
      errors(`VAR_GLOBAL CONSTANT GARR : ARRAY[0..1] OF INT := [7, 8]; END_VAR
TYPE S : STRUCT a : INT := GARR[0]; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : S; END_VAR END_PROGRAM
`),
    ).toEqual([
      "The default of STRUCT field 'S.a' must be a constant expression: 'GARR' reads a constant through a member or element, which is not folded",
    ]);
    const extendsOptions = {
      headerFileName: "generated.hpp",
      features: ["+struct_extends"],
    };
    expect(
      errors(
        `TYPE Rec : STRUCT q : INT; END_STRUCT END_TYPE
VAR_GLOBAL CFG : INT := 1; END_VAR
TYPE Base : STRUCT CFG : Rec; END_STRUCT END_TYPE
TYPE Der EXTENDS Base : STRUCT a : INT := CFG.Q; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : Der; END_VAR END_PROGRAM
`,
        extendsOptions,
      ),
    ).toEqual([]);
  });

  it("keeps a field inherited from a library STRUCT base as a field", () => {
    const lib = compileStlib(
      [
        {
          source: `TYPE Rec : STRUCT q : INT; END_STRUCT END_TYPE
TYPE LBase : STRUCT CFG : Rec; END_STRUCT END_TYPE`,
          fileName: "g.st",
        },
      ],
      { name: "L3", version: "1.0.0", namespace: "L3" },
    );
    expect(lib.errors).toEqual([]);
    const options = {
      headerFileName: "generated.hpp",
      features: ["+struct_extends"],
      libraries: [lib.archive],
    };
    expect(
      errors(
        `VAR_GLOBAL CFG : INT := 1; END_VAR
TYPE DER EXTENDS LBase : STRUCT a : INT := CFG.Q; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : DER; END_VAR END_PROGRAM
`,
        options,
      ),
    ).toEqual([]);
    expect(
      errors(
        `VAR_GLOBAL CFG : INT := 1; END_VAR
TYPE Mid EXTENDS LBase : STRUCT b : INT; END_STRUCT END_TYPE
TYPE DER EXTENDS Mid : STRUCT a : INT := CFG.Q; END_STRUCT END_TYPE
PROGRAM MAIN VAR s : DER; END_VAR END_PROGRAM
`,
        options,
      ),
    ).toEqual([]);
  });

  it("refuses a global member read in a library's own STRUCT default", () => {
    const lib = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK H
VAR q : INT := 3; END_VAR
END_FUNCTION_BLOCK
VAR_GLOBAL LH : H; END_VAR
TYPE LS : STRUCT a : INT := LH.Q; END_STRUCT END_TYPE`,
          fileName: "g.st",
        },
      ],
      { name: "L2", version: "1.0.0", namespace: "L2" },
    );
    expect(lib.errors.map((e) => e.message)).toEqual([
      "The default of STRUCT field 'LS.a' must be a constant expression: 'LH.q' is a global variable, not a constant",
    ]);
  });
});
