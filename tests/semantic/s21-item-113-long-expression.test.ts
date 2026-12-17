// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 113: an expression of a few thousand binary terms must not overflow
 * the compiler stack (semantic analysis or code generation).
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

describe("S21 item 113: long binary expressions", () => {
  it("compiles a 6000-term AND chain", () => {
    const terms = Array.from({ length: 6000 }, () => "k = 1").join(" AND ");
    const r = compile(
      `PROGRAM P
VAR k : INT; y : BOOL; END_VAR
y := ${terms};
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("Y =");
  });

  it("compiles a long subtraction chain and CASE label expression", () => {
    const chain = Array.from({ length: 3000 }, () => "1").join(" - ");
    const r = compile(
      `PROGRAM P
VAR y : DINT; END_VAR
y := ${chain};
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.errors).toEqual([]);
    const label = Array.from({ length: 1500 }, () => "-1").join(" - ");
    const c = compile(
      `PROGRAM P
VAR k : DINT; y : DINT; END_VAR
CASE k OF
1 - ${label}:
  y := 1;
END_CASE;
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(c.errors).toEqual([]);
  });
});
