// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 5: an access through a file-level REFERENCE TO global reaches the
 * bound object (`strucpp::iec_ref`), as through a local one, not the wrapper.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const SOURCE = `TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK Counter
VAR_OUTPUT o : INT := 3; END_VAR
VAR s : INT := 1; END_VAR
METHOD M : INT
M := 5;
END_METHOD
PROPERTY IsOn : BOOL
GET
IsOn := s > 0;
END_GET
SET
s := 0;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL g : Counter; gr : REFERENCE TO Counter; st : S; sr : REFERENCE TO S; END_VAR
PROGRAM MAIN
VAR b : BOOL; i : INT; END_VAR
gr REF= g; sr REF= st;
b := gr.IsOn;
i := gr.o;
i := gr.M();
gr.IsOn := TRUE;
gr();
sr.x := 4;
END_PROGRAM
`;

describe("access through a global REFERENCE TO", () => {
  const result = compile(SOURCE);
  const ref = (name: string, line: number): string =>
    `strucpp::iec_ref(${name.toUpperCase()}, "${name}", strucpp::iec_site{"MAIN", ${line}})`;

  it("compiles", () => {
    expect(result.errors.map((e) => e.message)).toEqual([]);
  });

  it("reads a property, a member and a method on the bound instance", () => {
    expect(result.cppCode).toContain(`B = ${ref("gr", 21)}.get_ISON();`);
    expect(result.cppCode).toContain(`I = ${ref("gr", 22)}.O;`);
    expect(result.cppCode).toContain(`I = ${ref("gr", 23)}.M();`);
  });

  it("writes a property, calls the instance and stores a field on the bound object", () => {
    expect(result.cppCode).toContain(`${ref("gr", 24)}.set_ISON(true);`);
    expect(result.cppCode).toContain(`${ref("gr", 25)}();`);
    expect(result.cppCode).toMatch(
      /strucpp::iec_ref\(SR, "sr", [^)]*\)\.X = 4;/,
    );
    expect(result.cppCode).not.toMatch(/\bGR\.(get_|set_|O\b|M\()/);
  });
});
