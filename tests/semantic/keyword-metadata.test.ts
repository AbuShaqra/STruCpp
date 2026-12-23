// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Keyword metadata drives the lexer token order, contextual-name sets and the
 * parser's identifierOrKeyword rule without hand-maintained token lists.
 */
import { describe, it, expect } from "vitest";
import * as tokens from "../../src/frontend/lexer.js";
import { KEYWORD_SPECS } from "../../src/dialect/keywords.js";
import { FEATURES } from "../../src/dialect/features.js";
import { parse } from "../../src/frontend/parser.js";
import { compile } from "../../src/index.js";

describe("keyword metadata", () => {
  it("builds the lexer keyword tokens in KEYWORD_SPECS order", () => {
    const keywordTokens = tokens.allTokens.filter((token) =>
      KEYWORD_SPECS.some((spec) => spec.name === token.name),
    );
    expect(keywordTokens.map((token) => token.name)).toEqual(
      KEYWORD_SPECS.map((spec) => spec.name),
    );
    for (const spec of KEYWORD_SPECS) {
      const token = keywordTokens.find((t) => t.name === spec.name);
      expect(token).toBeDefined();
      expect(token!.PATTERN.source).toBe(spec.pattern.source);
      expect(token!.PATTERN.flags).toBe(spec.pattern.flags);
    }
  });

  it("derives contextual, identifier-category and operator token sets", () => {
    const byName = new Map(
      tokens.allTokens.map((token) => [token.name, token] as const),
    );
    const contextual = KEYWORD_SPECS.filter((spec) => spec.contextual).map(
      (spec) => byName.get(spec.name),
    );
    expect(tokens.CONTEXTUAL_KEYWORDS).toEqual(contextual);
    const category = KEYWORD_SPECS.filter(
      (spec) => spec.identifierCategory,
    ).map((spec) => byName.get(spec.name));
    expect([...tokens.IDENTIFIER_CATEGORY_TOKENS]).toEqual(category);
    for (const token of category) {
      expect(token!.CATEGORIES).toContain(tokens.Identifier);
    }
    const operators = KEYWORD_SPECS.filter((spec) => spec.operator).map(
      (spec) => byName.get(spec.name),
    );
    expect([...tokens.OPERATOR_KEYWORDS]).toEqual(operators);
  });

  it("names only known feature ids in keyword metadata", () => {
    for (const spec of KEYWORD_SPECS) {
      if (spec.feature !== undefined) {
        expect(Object.keys(FEATURES)).toContain(spec.feature);
      }
      if (spec.nameFeature !== undefined) {
        expect(Object.keys(FEATURES)).toContain(spec.nameFeature);
        expect(spec.contextual ?? spec.nameByPosition).toBe(true);
      }
    }
  });

  it("gates every keyword nameFeature from the metadata alone", () => {
    for (const spec of KEYWORD_SPECS) {
      if (spec.nameFeature === undefined) continue;
      const source = `PROGRAM P VAR ${spec.name} : INT; END_VAR ${spec.name} := 1; END_PROGRAM`;
      const errors = compile(source, {
        headerFileName: "generated.hpp",
        features: [`-${spec.nameFeature}`],
      }).errors.map((e) => e.message);
      expect(errors).toContain(
        `Keyword '${spec.name}' used as a name needs the feature ${spec.nameFeature}`,
      );
    }
  });

  it("parses every contextual keyword as a variable name", () => {
    for (const token of tokens.CONTEXTUAL_KEYWORDS) {
      const name = token.name;
      const source = `PROGRAM P VAR ${name} : INT; END_VAR ${name} := 1; END_PROGRAM`;
      const result = parse(source);
      expect(
        result.errors,
        `${name}: ${JSON.stringify(result.errors)}`,
      ).toEqual([]);
    }
  });
});
