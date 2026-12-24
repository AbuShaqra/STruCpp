// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy
/**
 * A doubled `;` after a declaration stays a parse error: one clear error at
 * the extra `;`, with no duplicate diagnostics and no cascade from the block
 * or POU terminator.
 */
import { describe, it, expect } from "vitest";
import { compile, parse } from "../../src/index.js";

const MESSAGE =
  "Unexpected extra ';' after a declaration; remove the duplicate ';'";

const CASES: Array<[string, string, number, number]> = [
  [
    "PROGRAM VAR",
    `PROGRAM Main
VAR x : INT;;
END_VAR
END_PROGRAM
`,
    2,
    13,
  ],
  [
    "FUNCTION_BLOCK VAR",
    `FUNCTION_BLOCK FB
VAR x : INT;;
END_VAR
END_FUNCTION_BLOCK
`,
    2,
    13,
  ],
  [
    "VAR_GLOBAL",
    `VAR_GLOBAL x : INT;;
END_VAR
PROGRAM Main END_PROGRAM
`,
    1,
    20,
  ],
  [
    "VAR_INPUT",
    `FUNCTION F : INT
VAR_INPUT x : INT;;
END_VAR
F := 0;
END_FUNCTION
PROGRAM Main END_PROGRAM
`,
    2,
    19,
  ],
  [
    "VAR_OUTPUT",
    `FUNCTION F : INT
VAR_OUTPUT x : INT;;
END_VAR
F := 0;
END_FUNCTION
PROGRAM Main END_PROGRAM
`,
    2,
    20,
  ],
  [
    "METHOD VAR_INST",
    `FUNCTION_BLOCK FB
METHOD M : INT
VAR_INST x : INT;;
END_VAR
M := 0;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM
`,
    3,
    18,
  ],
  [
    "STRUCT field",
    `TYPE S : STRUCT
x : INT;;
END_STRUCT END_TYPE
PROGRAM Main END_PROGRAM
`,
    2,
    9,
  ],
];

const SUGGESTION = "accepted with the feature repeated_semicolons";

describe("doubled semicolon in a declaration", () => {
  for (const [label, source, line, column] of CASES) {
    it(`reports one error at the extra ; for ${label}`, () => {
      expect(parse(source).errors, label).toEqual([
        {
          message: MESSAGE,
          line,
          column,
          severity: "error",
          suggestion: SUGGESTION,
        },
      ]);
      expect(
        compile(source, { headerFileName: "generated.hpp" }).errors,
        label,
      ).toEqual([
        {
          message: MESSAGE,
          line,
          column,
          severity: "error",
          suggestion: SUGGESTION,
        },
      ]);
    });
  }

  it("reports one error at the extra ; for a PROPERTY header", () => {
    const error = {
      message:
        "Unexpected extra ';' after a property header; remove the duplicate ';'",
      line: 2,
      column: 18,
      severity: "error",
      suggestion: SUGGESTION,
    };
    for (const extras of [";;", ";;;"]) {
      const source = `FUNCTION_BLOCK FB
PROPERTY P : INT${extras}
GET
P := 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main END_PROGRAM
`;
      expect(parse(source).errors, extras).toEqual([error]);
      expect(
        compile(source, { headerFileName: "generated.hpp" }).errors,
        extras,
      ).toEqual([error]);
    }
  });

  it("reports one error for several extra semicolons and keeps parsing", () => {
    const source = `PROGRAM Main
VAR x : INT;;; y : INT;
END_VAR
x := 1;
END_PROGRAM
`;
    expect(parse(source).errors).toEqual([
      {
        message: MESSAGE,
        line: 2,
        column: 13,
        severity: "error",
        suggestion: SUGGESTION,
      },
    ]);
  });

  it("accepts one semicolon after each declaration", () => {
    const source = `TYPE S : STRUCT
x : INT;
END_STRUCT END_TYPE
FUNCTION F : INT
VAR_INPUT x : INT; END_VAR
VAR_OUTPUT y : INT; END_VAR
F := x;
END_FUNCTION
FUNCTION_BLOCK FB
VAR x : INT; END_VAR
METHOD M : INT
VAR_INST x : INT; END_VAR
M := 0;
END_METHOD
END_FUNCTION_BLOCK
VAR_GLOBAL g : INT; END_VAR
PROGRAM Main
VAR x : INT; y : INT; END_VAR
x := 1;
END_PROGRAM
`;
    expect(parse(source).errors).toEqual([]);
    expect(compile(source, { headerFileName: "generated.hpp" }).errors).toEqual(
      [],
    );
  });
});
