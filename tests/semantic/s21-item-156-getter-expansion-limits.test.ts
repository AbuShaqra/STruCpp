// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 156: getter expansion follows deeply nested conditionals and caps
 * the may-set of getter paths.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const features = ["fb_property", "self_caret"];

const deepGetter = (depth: number): string => {
  let body = "PK := ADR(gext);";
  for (let i = 0; i < depth; i++) body = `IF TRUE THEN ${body} END_IF`;
  return `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D
PROPERTY PK : POINTER TO B
GET
${body}
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D; END_VAR
PROGRAM Main
VAR out : INT; END_VAR
kc.PK^.v := 20;
out := kc.PK^.v;
END_PROGRAM`;
};

const getterChain = (length: number): string => {
  let source = `FUNCTION_BLOCK FB
VAR PUBLIC v : INT; b : BOOL; END_VAR
PROPERTY P0 : POINTER TO FB
GET
IF b THEN P0 := ADR(THIS^); ELSE P0 := gp; END_IF
END_GET
END_PROPERTY
`;
  for (let i = 1; i <= length; i++) {
    source += `PROPERTY P${i} : POINTER TO FB
GET
IF b THEN P${i} := THIS^.P${i - 1}; ELSE P${i} := THIS^.P${i - 1}; END_IF
END_GET
END_PROPERTY
`;
  }
  return `${source}END_FUNCTION_BLOCK
VAR_GLOBAL gp : POINTER TO FB; END_VAR
VAR_GLOBAL CONSTANT kc : FB; END_VAR
PROGRAM Main
kc.P${length}^.v := 1;
END_PROGRAM`;
};

describe("S21 item 156: getter expansion limits", () => {
  it("merges a getter assignment nested deeper than 8 conditionals", () => {
    for (const depth of [9, 12]) {
      const r = compile(deepGetter(depth), {
        headerFileName: "generated.hpp",
        features,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
    }
  });

  it("caps a long chain of two-valued getters", () => {
    const started = Date.now();
    const r = compile(getterChain(24), {
      headerFileName: "generated.hpp",
      features,
    });
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign to CONSTANT variable 'kc'",
    ]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("merges local getter values across branches at depth", () => {
    const r = compile(
      `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK D
VAR PUBLIC b : B; c, d0, d1, d2, d3, d4, d5, d6, d7, d8 : BOOL; END_VAR
PROPERTY PK : POINTER TO B
GET
VAR p : POINTER TO B; END_VAR
IF d0 THEN IF d1 THEN IF d2 THEN IF d3 THEN IF d4 THEN IF d5 THEN IF d6 THEN IF d7 THEN IF d8 THEN
  IF c THEN p := ADR(THIS^.b); ELSE p := ADR(gext); END_IF
END_IF END_IF END_IF END_IF END_IF END_IF END_IF END_IF END_IF
PK := p;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D; END_VAR
PROGRAM Main
kc.PK^.v := 1;
END_PROGRAM`,
      { headerFileName: "generated.hpp", features },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Cannot assign to CONSTANT variable 'kc'",
    ]);
  });

  it("keeps a local initializer on paths that do not assign the local", () => {
    const source = (d: string): string => `FUNCTION_BLOCK B
VAR PUBLIC v : INT := 10; END_VAR
END_FUNCTION_BLOCK
${d}
VAR_GLOBAL gext : B; END_VAR
VAR_GLOBAL CONSTANT kc : D; END_VAR
PROGRAM Main
kc.PK^.v := 1;
END_PROGRAM`;
    const nested = `FUNCTION_BLOCK D
VAR PUBLIC b : B; c, d0, d1, d2, d3, d4, d5, d6, d7, d8 : BOOL; END_VAR
PROPERTY PK : POINTER TO B
GET
VAR p : POINTER TO B := ADR(THIS^.b); END_VAR
IF d0 THEN IF d1 THEN IF d2 THEN IF d3 THEN IF d4 THEN IF d5 THEN IF d6 THEN IF d7 THEN IF d8 THEN
  IF c THEN p := ADR(gext); END_IF
END_IF END_IF END_IF END_IF END_IF END_IF END_IF END_IF END_IF
PK := p;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK`;
    expect(
      compile(source(nested), {
        headerFileName: "generated.hpp",
        features,
      }).errors.map((e) => e.message),
    ).toEqual(["Cannot assign to CONSTANT variable 'kc'"]);
    const loop = `FUNCTION_BLOCK D
VAR PUBLIC b : B; c : BOOL; END_VAR
PROPERTY PK : POINTER TO B
GET
VAR p : POINTER TO B := ADR(THIS^.b); END_VAR
WHILE c DO p := ADR(gext); END_WHILE
PK := p;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK`;
    expect(
      compile(source(loop), {
        headerFileName: "generated.hpp",
        features,
      }).errors.map((e) => e.message),
    ).toEqual(["Cannot assign to CONSTANT variable 'kc'"]);
  });

  it("accepts repeated external getter values beyond the may-set cap", () => {
    let chain = `FUNCTION_BLOCK FB
VAR PUBLIC v : INT; b : BOOL; END_VAR
PROPERTY P0 : POINTER TO FB
GET P0 := gp; END_GET
END_PROPERTY
`;
    for (let i = 1; i <= 16; i++) {
      chain += `PROPERTY P${i} : POINTER TO FB GET IF b THEN P${i} := THIS^.P${i - 1}; ELSE P${i} := THIS^.P${i - 1}; END_IF END_GET END_PROPERTY
`;
    }
    const source = `${chain}END_FUNCTION_BLOCK
VAR_GLOBAL gt : FB; END_VAR
VAR_GLOBAL gp : POINTER TO FB := ADR(gt); END_VAR
VAR_GLOBAL CONSTANT kc : FB; END_VAR
PROGRAM Main
kc.P16^.v := 1;
END_PROGRAM`;
    expect(
      compile(source, { headerFileName: "generated.hpp", features }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
    const flags = Array.from({ length: 70 }, (_, i) => `b${i}`).join(", ");
    const branches = Array.from(
      { length: 70 },
      (_, i) => `IF b${i} THEN PK := gp; ELSE PK := gp; END_IF`,
    ).join("\n");
    const many = `FUNCTION_BLOCK FB
VAR PUBLIC v : INT; ${flags} : BOOL; END_VAR
PROPERTY PK : POINTER TO FB
GET
${branches}
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gt : FB; END_VAR
VAR_GLOBAL gp : POINTER TO FB := ADR(gt); END_VAR
VAR_GLOBAL CONSTANT kc : FB; END_VAR
PROGRAM Main
kc.PK^.v := 1;
END_PROGRAM`;
    expect(
      compile(many, { headerFileName: "generated.hpp", features }).errors.map(
        (e) => e.message,
      ),
    ).toEqual([]);
  });
});
