// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S22: TwinCAT property headers may end with `;`, property accessors accept
 * VAR_INST locals, and enum member lists accept a trailing comma.
 */
import { describe, it, expect } from "vitest";
import { parse } from "../../src/index.js";

describe("S22: TwinCAT property and enum declaration forms", () => {
  it("accepts a semicolon after a PROPERTY header", () => {
    const r = parse(`FUNCTION_BLOCK FB
PROPERTY P : INT;
GET
END_GET
END_PROPERTY
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    expect(r.ast?.functionBlocks[0]?.properties[0]?.name).toBe("P");
  });

  it("accepts VAR_INST in a PROPERTY SET accessor", () => {
    const r = parse(`FUNCTION_BLOCK FB
PROPERTY PUBLIC Override : INT
GET
VAR
END_VAR
Override:=1;
END_GET
SET
VAR_INST
_t : INT;
END_VAR
Override:=2;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK`);
    expect(r.errors).toEqual([]);
    const setter = r.ast?.functionBlocks[0]?.properties[0]?.setterVarBlocks;
    expect(setter?.[0]?.blockType).toBe("VAR_INST");
    expect(setter?.[0]?.declarations[0]?.names).toEqual(["_T"]);
  });

  it("accepts a trailing comma in inline and named enum member lists", () => {
    expect(
      parse(`PROGRAM P
VAR e : (A, B,); END_VAR
END_PROGRAM`).errors,
    ).toEqual([]);
    const named = parse(`TYPE E : (A, B,); END_TYPE`);
    expect(named.errors).toEqual([]);
    expect(
      named.ast?.types[0]?.definition.kind === "EnumDefinition"
        ? named.ast.types[0].definition.members.map((m) => m.name)
        : [],
    ).toEqual(["A", "B"]);
  });
});
