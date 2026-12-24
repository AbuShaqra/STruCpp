// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 103: a named `ARRAY[*]` as an element of an ARRAY has no fixed
 * size (`ARRAY[0..1] OF T` with `TYPE T : ARRAY[*] OF INT`); refusing it
 * everywhere, while a VLA parameter and an array of a fixed named ARRAY
 * type stay accepted.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const errors = (source: string): string[] =>
  compile(source).errors.map((e) => e.message);

const DECL = "TYPE T : ARRAY[*] OF INT; END_TYPE\n";

describe("S20 item 103: a named ARRAY[*] as an ARRAY element", () => {
  it("refuses a local of an inline ARRAY of a named ARRAY[*]", () => {
    expect(
      errors(
        `${DECL}PROGRAM Main
VAR a : ARRAY[0..1] OF T; END_VAR
END_PROGRAM`,
      ),
    ).toContain(
      "'a' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    );
  });

  it("refuses an ARRAY TYPE whose element is a named ARRAY[*]", () => {
    expect(errors(`${DECL}TYPE A2 : ARRAY[0..1] OF T; END_TYPE`)).toContain(
      "TYPE 'A2' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    );
  });

  it("refuses a STRUCT field of a named ARRAY[*]", () => {
    expect(
      errors(
        `${DECL}TYPE ST : STRUCT f : ARRAY[0..1] OF T; END_STRUCT END_TYPE`,
      ),
    ).toContain(
      "'f' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    );
  });

  it("refuses FUNCTION and METHOD results, and a METHOD VAR_IN_OUT", () => {
    const found = errors(
      `${DECL}FUNCTION F1 : ARRAY[0..1] OF T
END_FUNCTION
FUNCTION_BLOCK FB
METHOD M : ARRAY[0..1] OF T
END_METHOD
METHOD N : INT
VAR_IN_OUT x : ARRAY[0..1] OF T; END_VAR
  N := 0;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    expect(found).toContain(
      "FUNCTION 'F1' returns an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    );
    expect(found).toContain(
      "METHOD 'M' returns an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    );
    expect(found).toContain(
      "'x' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    );
  });

  it("reports once for a variable of a refused ARRAY TYPE", () => {
    const found = errors(
      `${DECL}TYPE A2 : ARRAY[0..1] OF T; END_TYPE
PROGRAM Main VAR a : A2; END_VAR END_PROGRAM`,
    );
    expect(
      found.filter((m) => m.startsWith("TYPE 'A2' is an ARRAY of 'T'")),
    ).toHaveLength(1);
    expect(
      found.filter((m) => m.startsWith("'a' is an ARRAY of 'T'")),
    ).toHaveLength(0);
  });

  it("keeps a VLA parameter and an array of a fixed named ARRAY type", () => {
    expect(
      errors(
        `TYPE A1 : ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : INT
VAR_IN_OUT x : ARRAY[*] OF INT; END_VAR
  F := x[0];
END_FUNCTION
PROGRAM Main
VAR b : ARRAY[0..1] OF A1; r : INT; END_VAR
  r := b[0][0];
END_PROGRAM`,
      ),
    ).toEqual([]);
  });

  it("refuses a POINTER TO element of a VLA target, as a POINTER TO one", () => {
    expect(
      errors(
        `${DECL}PROGRAM Main
VAR a : ARRAY[0..1] OF POINTER TO T; END_VAR
END_PROGRAM`,
      ),
    ).toEqual([
      "POINTER TO ARRAY[*] is not supported in PROGRAM 'Main'; declare a VAR_IN_OUT ARRAY[*] instead",
    ]);
  });

  it("leaves item 94's inline element refusal as the only error", () => {
    const r = compile(
      "PROGRAM Main VAR a : ARRAY[0..1] OF ARRAY[*] OF INT; END_VAR END_PROGRAM",
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "ARRAY[*] OF INT cannot be the element of an ARRAY: only the outer ARRAY of an array of arrays may be variable-length (ARRAY[*])",
    ]);
    expect(r.warnings ?? []).toEqual([]);
  });

  it("reports a METHOD result once, without inline-result advice in any mode", () => {
    const source = `${DECL}FUNCTION_BLOCK FB
METHOD M : ARRAY[0..1] OF T
END_METHOD
END_FUNCTION_BLOCK`;
    for (const strict of [false, true]) {
      const r = compile(source, { strict });
      expect(r.errors.map((e) => e.message)).toEqual([
        "METHOD 'M' returns an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
      ]);
      expect(r.warnings ?? []).toEqual([]);
    }
  });

  it("reports a VAR_EXTERNAL's global once", () => {
    const r = compile(
      `${DECL}VAR_GLOBAL g : ARRAY[0..1] OF T; END_VAR
PROGRAM Main
VAR_EXTERNAL g : ARRAY[0..1] OF T; END_VAR
END_PROGRAM`,
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'g' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
    ]);
  });

  it("does not exempt a user TYPE named with a __VLA_ prefix", () => {
    expect(
      errors(
        `TYPE __VLA_1D_INT : ARRAY[*] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF __VLA_1D_INT; END_VAR
END_PROGRAM`,
      ),
    ).toEqual([
      "'a' is an ARRAY of 'ARRAY[*] OF INT', a variable-length ARRAY[*]: an element needs fixed bounds",
    ]);
  });

  it("does not exempt a user TYPE named with an __INLINE_ELEMENT_ prefix", () => {
    expect(
      errors(
        `TYPE __INLINE_ELEMENT_deadbeef : ARRAY[*] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1] OF __INLINE_ELEMENT_deadbeef; END_VAR
END_PROGRAM`,
      ),
    ).toEqual([
      "'a' is an ARRAY of '__INLINE_ELEMENT_deadbeef', a variable-length ARRAY[*]: an element needs fixed bounds",
    ]);
  });

  it("reports a nested inline result once, without inline-result advice", () => {
    const source = `${DECL}FUNCTION_BLOCK FB
METHOD M : ARRAY[0..1] OF ARRAY[0..2] OF T
END_METHOD
END_FUNCTION_BLOCK
FUNCTION F : ARRAY[0..1] OF ARRAY[0..2] OF T
END_FUNCTION`;
    for (const strict of [false, true]) {
      const r = compile(source, { strict });
      expect(r.errors.map((e) => e.message)).toEqual([
        "TYPE 'ARRAY[0..2] OF T' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
      ]);
      expect(r.warnings ?? []).toEqual([]);
    }
  });

  it("does not recurse on a self-containing ARRAY type", () => {
    const r = compile(
      `TYPE AA : ARRAY[0..1] OF AA; END_TYPE
FUNCTION F : ARRAY[0..1] OF AA
END_FUNCTION`,
    );
    expect(r.errors.map((e) => e.message)).toContain(
      "TYPE 'AA' holds itself (AA[] -> AA); a STRUCT or alias may refer to itself only through POINTER TO or REFERENCE TO",
    );
    expect(r.errors.some((e) => e.message.includes("Maximum call stack"))).toBe(
      false,
    );
  });

  it("refuses an ARRAY[*] whose element is a named ARRAY[*]", () => {
    for (const block of ["VAR_IN_OUT", "VAR_INPUT"]) {
      const found = errors(
        `${DECL}FUNCTION F : INT
${block} x : ARRAY[*] OF T; END_VAR
  F := 0;
END_FUNCTION`,
      );
      expect(found).toEqual([
        "'x' is an ARRAY of 'T', a variable-length ARRAY[*]: an element needs fixed bounds",
      ]);
    }
  });

  it("keeps the inline-result advice for a pointer element", () => {
    const source = `${DECL}TYPE A2 : ARRAY[0..1] OF T; END_TYPE
FUNCTION F : ARRAY[0..1] OF POINTER TO A2
END_FUNCTION`;
    const r = compile(source);
    expect(r.warnings.map((w) => w.message)).toContain(
      "FUNCTION 'F' has an inline ARRAY result type, which IEC 61131-3 does not allow: declare an ARRAY type and return that",
    );
  });

  it("keeps the inline-result advice for a fixed named ARRAY element", () => {
    const r = compile(
      `TYPE A1 : ARRAY[0..1] OF INT; END_TYPE
FUNCTION F : ARRAY[0..1] OF A1
END_FUNCTION`,
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "FUNCTION 'F' has an inline ARRAY result type, which IEC 61131-3 does not allow: declare an ARRAY type and return that",
    ]);
  });

  it("leaves the inline element in a TYPE to item 94", () => {
    expect(errors("TYPE X : ARRAY[0..1] OF ARRAY[*] OF INT; END_TYPE")).toEqual(
      [
        "ARRAY[*] OF INT cannot be the element of an ARRAY: only the outer ARRAY of an array of arrays may be variable-length (ARRAY[*])",
      ],
    );
  });
});
