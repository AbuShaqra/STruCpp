// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The C++ of an array of arrays: each element is a TYPE alias of its own,
 * declared before the STRUCT that holds it, and `fbs[i][j](…)` calls the
 * element instance.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

function header(source: string): { hpp: string; cpp: string } {
  const r = compile(source, { headerFileName: "generated.hpp" });
  expect(r.errors).toEqual([]);
  return { hpp: r.headerCode, cpp: r.cppCode };
}

/** The alias name declared for `cpp`, e.g. `Array1D<IEC_INT, 0, 1>`. */
function aliasOf(hpp: string, cpp: string): string {
  const m = new RegExp(
    `using (__INLINE_ELEMENT_[0-9A-F]{8}) = ${cpp.replace(/[<>]/g, "\\$&")};`,
  ).exec(hpp);
  expect(m).not.toBeNull();
  return m![1]!;
}

describe("S20 item 94: codegen of an array of arrays", () => {
  it("declares each element as an alias and the array over it", () => {
    const { hpp } = header(`PROGRAM MAIN
VAR
  a : ARRAY[0..2] OF ARRAY[0..1] OF INT := [[1, 2], [3, 4], [5, 6]];
  d : ARRAY[0..1] OF ARRAY[1..2] OF ARRAY[0..2] OF SINT;
END_VAR
END_PROGRAM`);
    const inner = aliasOf(hpp, "Array1D<IEC_INT, 0, 1>");
    expect(hpp).toContain(`Array1D<${inner}, 0, 2> A;`);
    const deepest = aliasOf(hpp, "Array1D<IEC_SINT, 0, 2>");
    const middle = aliasOf(hpp, `Array1D<${deepest}, 1, 2>`);
    expect(hpp).toContain(`Array1D<${middle}, 0, 1> D`);
    expect(hpp.indexOf(`using ${deepest} =`)).toBeLessThan(
      hpp.indexOf(`using ${middle} =`),
    );
  });

  it("declares a STRUCT field's element before the STRUCT", () => {
    const { hpp } = header(`TYPE T_S : STRUCT
  m : ARRAY[0..1] OF ARRAY[0..1] OF INT;
  n : ARRAY[0..1] OF T_IN;
END_STRUCT END_TYPE
TYPE T_IN : ARRAY[0..2] OF INT; END_TYPE
PROGRAM MAIN VAR s : T_S; END_VAR END_PROGRAM`);
    const inner = aliasOf(hpp, "Array1D<IEC_INT, 0, 1>");
    const struct = hpp.indexOf("struct STRUCPP_MAY_ALIAS T_S");
    expect(hpp.indexOf(`using ${inner} =`)).toBeLessThan(struct);
    // A named element declared after the STRUCT comes first too
    expect(hpp.indexOf("using T_IN =")).toBeLessThan(struct);
  });

  it("calls an FB element of an array of arrays", () => {
    const { cpp } = header(`FUNCTION_BLOCK FB_C
VAR_INPUT k : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := k + 1;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR fbs : ARRAY[0..1] OF ARRAY[0..1] OF FB_C; END_VAR
fbs[1][0](k := 3);
END_PROGRAM`);
    expect(cpp).not.toMatch(/\bFBS\(3\)/);
    expect(cpp).toMatch(/iec_at\(iec_at\(FBS|iec_at\(strucpp::iec_at\(FBS/);
  });

  it("emits nothing new for an array of a named type", () => {
    const { hpp } = header(`TYPE T_IN : ARRAY[0..1] OF INT; END_TYPE
PROGRAM MAIN VAR a : ARRAY[0..2] OF T_IN; END_VAR END_PROGRAM`);
    expect(hpp).not.toContain("__INLINE_ELEMENT");
    expect(hpp).toContain("Array1D<T_IN, 0, 2> A");
  });
});
