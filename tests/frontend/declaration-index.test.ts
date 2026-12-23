// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Lookups by name follow changes of the unit's declaration lists. */
import { describe, expect, it } from "vitest";
import { parse } from "../../src/index.js";
import {
  blockNamed,
  declarationsRenamed,
  typeNamed,
} from "../../src/frontend/declaration-index.js";
import { nestedScope } from "../../src/semantic/nested-scope.js";

function unit(source: string) {
  const { ast, errors } = parse(source);
  expect(errors).toEqual([]);
  return ast!;
}

describe("typeNamed", () => {
  it("finds the first TYPE of a name, whatever its case", () => {
    const ast = unit("TYPE Aa : INT; END_TYPE\nTYPE AA : DINT; END_TYPE\n");
    expect(typeNamed(ast, "AA")).toBe(ast.types[0]);
    expect(typeNamed(ast, "BB")).toBeUndefined();
    expect(typeNamed(undefined, "AA")).toBeUndefined();
  });

  it("sees added, removed and renamed TYPEs", () => {
    const ast = unit("TYPE A : INT; END_TYPE\nTYPE B : INT; END_TYPE\n");
    const [a, b] = ast.types;
    expect(typeNamed(ast, "C")).toBeUndefined();
    ast.types.push({ ...a!, name: "C" });
    expect(typeNamed(ast, "C")).toBe(ast.types[2]);
    ast.types = ast.types.filter((t) => t !== a);
    expect(typeNamed(ast, "A")).toBeUndefined();
    b!.name = "D";
    declarationsRenamed();
    expect(typeNamed(ast, "B")).toBeUndefined();
    expect(typeNamed(ast, "D")).toBe(b);
  });
});

describe("blockNamed", () => {
  it("finds a FUNCTION_BLOCK, also after a rename", () => {
    const ast = unit("FUNCTION_BLOCK Fb\nEND_FUNCTION_BLOCK\n");
    expect(blockNamed(ast, "FB")).toBe(ast.functionBlocks[0]);
    ast.functionBlocks[0]!.name = "Other";
    declarationsRenamed();
    expect(blockNamed(ast, "FB")).toBeUndefined();
    expect(blockNamed(ast, "OTHER")).toBe(ast.functionBlocks[0]);
  });
});

describe("nestedScope", () => {
  it("hides outer names without changing the outer scope", () => {
    const outer = new Map([
      ["A", 1],
      ["B", 2],
    ]);
    const scope = nestedScope(outer);
    scope.set("A", 3);
    expect([scope.get("A"), scope.get("B"), scope.has("C")]).toEqual([
      3,
      2,
      false,
    ]);
    expect(outer.get("A")).toBe(1);
  });
});
