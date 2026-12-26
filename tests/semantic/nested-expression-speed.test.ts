/**
 * Compile time of deeply nested accesses and calls, and of a source with many
 * syntax errors: both must grow with the size of the source, not double at
 * every level.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile } from "../../src/index.js";
import { parse } from "../../src/frontend/parser.js";
import type { DialectProfile } from "../../src/dialect.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { buildAST } from "../../src/frontend/ast-builder.js";
import { walkAST } from "../../src/ast-utils.js";

const TWINCAT = JSON.parse(
  readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf-8",
  ),
) as DialectProfile;

const DEPTH = 40;
/** Well above the time of a compile, far below that of a doubling at each level. */
const LIMIT_MS = 15_000;

const nested = (open: string, close: string, seed: string): string =>
  open.repeat(DEPTH) + seed + close.repeat(DEPTH);

const program = (body: string): string => `
TYPE H : STRUCT m : ARRAY[0..3] OF INT; END_STRUCT END_TYPE
VAR_GLOBAL g : ARRAY[0..3] OF INT; END_VAR
FUNCTION FF : INT VAR_INPUT x : INT; END_VAR FF := x; END_FUNCTION
PROGRAM Main
VAR i : INT; a : ARRAY[0..3] OF INT; b : ARRAY[0..3, 0..3] OF INT; h : H;
  p : REF_TO ARRAY[0..3] OF INT; END_VAR
${body}
END_PROGRAM`;

describe("nested accesses and calls compile in even time", () => {
  const forms: Array<[string, string]> = [
    ["an index", `i := ${nested("a[", "]", "0")};`],
    ["an index of a member", `i := ${nested("h.m[", "]", "0")};`],
    ["an index of a global", `i := ${nested("g[", "]", "0")};`],
    ["an index behind a dereference", `i := ${nested("p^[", "]", "0")};`],
    ["two indices", `i := ${nested("b[1, ", "]", "0")};`],
    ["an index on the left side", `${nested("a[", "]", "0")} := 1;`],
    ["an index in arithmetic", `i := ${nested("(a[1 + ", "] - 1)", "0")};`],
    ["a call in an index", `i := ${nested("a[FF(", ")]", "0")};`],
    [
      "a comparison converted",
      `i := ${nested("BOOL_TO_INT(a[", "] = 1)", "0")};`,
    ],
    ["LEN of a conversion", `i := ${nested("LEN(INT_TO_STRING(", "))", "1")};`],
    ["conversions", `i := ${nested("DINT_TO_INT(INT_TO_DINT(", "))", "i")};`],
    ["TO_ conversions", `i := ${nested("TO_INT(TO_DINT(", "))", "i")};`],
    ["ADD", `i := ${nested("ADD(1, ", ")", "i")};`],
    ["ADD, first operand", `i := ${nested("ADD(", ", 1)", "i")};`],
    ["MUL", `i := ${nested("MUL(1, ", ")", "i")};`],
    ["NEG", `i := ${nested("NEG(", ")", "i")};`],
  ];
  for (const [name, body] of forms) {
    it(name, { timeout: LIMIT_MS }, () => {
      for (const options of [
        {},
        { dialectIO: nodeDialectIO, dialect: TWINCAT },
      ]) {
        const result = compile(program(body), options);
        expect(result.errors).toEqual([]);
      }
    });
  }

  it("a conversion of an undeclared call", { timeout: LIMIT_MS }, () => {
    const body = `i := ${nested("INT_TO_DINT(Nope(", "))", "i")};`;
    const { errors } = compile(program(body));
    expect(errors[0]!.message).toContain("Undeclared function 'Nope'");
  });

  it("an index in a test file", { timeout: LIMIT_MS }, () => {
    const source = `TEST 'deep'
VAR a : ARRAY[0..3] OF INT; END_VAR
ASSERT_EQ(${nested("a[", "]", "0")}, 0);
END_TEST`;
    const { errors } = parseTestFile(source, "deep_test.st");
    expect(errors).toEqual([]);
  });

  it("each index is one node of the tree", () => {
    const { cst } = parse(program("i := a[a[a[a[0]]]];"));
    const names: string[] = [];
    walkAST(buildAST(cst!), (node) => {
      if (node.kind !== "VariableExpression") return;
      const access =
        node as import("../../src/frontend/ast.js").VariableExpression;
      if (access.name !== "A") return;
      names.push(access.name);
      const step = access.accessChain![0]!;
      expect(step.kind === "subscript" && step.indices[0]).toBe(
        access.subscripts[0],
      );
    });
    expect(names).toHaveLength(4);
  });
});

describe("syntax errors cost little", () => {
  it("300 of them", { timeout: LIMIT_MS }, () => {
    const { errors } = compile(program("i := ;\n".repeat(300)));
    expect(errors.length).toBeGreaterThanOrEqual(300);
    expect(errors[0]!.message).toBe(
      "Unexpected `;` after `:=` while parsing an expression.",
    );
  });
});
