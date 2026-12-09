// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An array of arrays, `ARRAY[0..2] OF ARRAY[0..1] OF INT` (TwinCAT, CODESYS):
 * the parser keeps the element as an ArrayDefinition with its written text,
 * and `parse()` adds no TYPE (compilation hoists it).
 */
import { describe, it, expect } from "vitest";
import { parse } from "../../src/index.js";
import type {
  ArrayDefinition,
  CompilationUnit,
  TypeReference,
} from "../../src/frontend/ast.js";

function unit(source: string): CompilationUnit {
  const r = parse(source);
  expect(r.errors).toEqual([]);
  return r.ast!;
}

const varType = (source: string, i = 0): TypeReference =>
  unit(source).programs[0]!.varBlocks[0]!.declarations[i]!.type;

describe("S20 item 94: parsing an array of arrays", () => {
  it("keeps the element of an inline array with its written text", () => {
    const t = varType(`PROGRAM P
VAR a : ARRAY[0..2] OF ARRAY[0..1] OF INT; END_VAR
END_PROGRAM`);
    expect(t.name).toBe("__INLINE_ARRAY___INLINE_ELEMENT");
    expect(t.elementTypeName).toBe("__INLINE_ELEMENT");
    expect(t.arrayDimensions).toEqual([{ start: 0, end: 2 }]);
    expect(t.elementArray?.written).toBe("ARRAY[0..1] OF INT");
    expect(t.elementArray?.definition.elementType.name).toBe("INT");
  });

  it("nests three deep, each level its own definition", () => {
    const t = varType(`PROGRAM P
VAR a : ARRAY[0..1] OF ARRAY[1..2, 0..1] OF ARRAY[-1..1] OF STRING(10); END_VAR
END_PROGRAM`);
    const middle = t.elementArray!;
    expect(middle.written).toBe(
      "ARRAY[1..2, 0..1] OF ARRAY[-1..1] OF STRING(10)",
    );
    expect(middle.definition.dimensions).toHaveLength(2);
    const inner = middle.definition.elementArray!;
    expect(inner.written).toBe("ARRAY[-1..1] OF STRING(10)");
    expect(inner.definition.elementType.name).toBe("STRING");
    expect(middle.definition.elementType.name).toBe("__INLINE_ELEMENT");
  });

  it("reads it in a TYPE, a STRUCT field, a FUNCTION result and inputs", () => {
    const u = unit(`TYPE T_G : ARRAY[0..1] OF ARRAY[0..2] OF INT; END_TYPE
TYPE T_S : STRUCT m : ARRAY[0..1] OF ARRAY[0..1] OF DINT; END_STRUCT END_TYPE
FUNCTION F : ARRAY[0..1] OF ARRAY[0..1] OF INT
VAR_IN_OUT io : ARRAY[*] OF ARRAY[0..1] OF INT; END_VAR
END_FUNCTION`);
    const g = u.types[0]!.definition as ArrayDefinition;
    expect(g.elementArray?.written).toBe("ARRAY[0..2] OF INT");
    expect(g.elementType.name).toBe("__INLINE_ELEMENT");
    const s = u.types[1]!.definition;
    expect(
      s.kind === "StructDefinition" && s.fields[0]!.type.elementArray,
    ).toMatchObject({ written: "ARRAY[0..1] OF DINT" });
    expect(u.types).toHaveLength(2);
    const fn = u.functions[0]!;
    expect(fn.returnType.elementArray?.written).toBe("ARRAY[0..1] OF INT");
    const io = fn.varBlocks[0]!.declarations[0]!.type;
    expect(io.name).toBe("__VLA_1D___INLINE_ELEMENT");
    expect(io.elementArray?.written).toBe("ARRAY[0..1] OF INT");
  });

  it("reads a POINTER TO an array of arrays", () => {
    const t = varType(`PROGRAM P
VAR p : POINTER TO ARRAY[0..1] OF ARRAY[0..3] OF BYTE; END_VAR
END_PROGRAM`);
    expect(t.referenceKind).toBe("pointer_to");
    expect(t.elementArray?.written).toBe("ARRAY[0..3] OF BYTE");
  });

  it("leaves an array of a type name as before", () => {
    const t = varType(`PROGRAM P
VAR a : ARRAY[0..2] OF T_IN; END_VAR
END_PROGRAM`);
    expect(t.elementTypeName).toBe("T_IN");
    expect(t.elementArray).toBeUndefined();
  });
});
