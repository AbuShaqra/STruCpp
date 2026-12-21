// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Contextual keyword method names: contextual keyword names in METHOD, interface METHOD
 * and PROPERTY declarations, with reserved keywords still refused.
 */
import { describe, it, expect } from "vitest";
import { parse } from "../../src/index.js";

describe("Contextual keyword method names: contextual keyword method names", () => {
  it("parses METHOD On : BOOL and builds the ON method", () => {
    const source = `FUNCTION_BLOCK FB_Relay
METHOD On : BOOL
On := TRUE;
END_METHOD
END_FUNCTION_BLOCK`;
    const result = parse(source);
    expect(result.errors).toEqual([]);
    const method = result.ast?.functionBlocks[0]?.methods[0];
    expect(method?.name).toBe("ON");
    expect(method?.returnType?.name).toBe("BOOL");
    expect(method?.nameSpan?.startLine).toBe(2);
    expect(method?.nameSpan?.startCol).toBe(8);
  });

  it("parses contextual keyword names in interface methods and properties", () => {
    const source = `INTERFACE I
METHOD On : BOOL
END_METHOD
PROPERTY On : BOOL
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB
PROPERTY Continue : BOOL
GET
END_GET
END_PROPERTY
END_FUNCTION_BLOCK`;
    const result = parse(source);
    expect(result.errors).toEqual([]);
    expect(result.ast?.interfaces[0]?.methods[0]?.name).toBe("ON");
    expect(result.ast?.interfaces[0]?.properties[0]?.name).toBe("ON");
    expect(result.ast?.functionBlocks[0]?.properties[0]?.name).toBe("CONTINUE");
  });

  it("refuses reserved keywords as method and property names", () => {
    for (const [decl, end] of [
      ["METHOD IF : BOOL", "END_METHOD"],
      ["METHOD END_METHOD : BOOL", "END_METHOD"],
      ["PROPERTY FOR : BOOL", "END_PROPERTY"],
    ] as const) {
      const source = `FUNCTION_BLOCK FB
${decl}
${end}
END_FUNCTION_BLOCK`;
      expect(parse(source).errors.length, decl).toBeGreaterThan(0);
    }
  });
});
