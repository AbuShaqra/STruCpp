// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The parser's own lookahead tables against those chevrotain computes. */

import {
  Alternation,
  EMPTY_ALT,
  EmbeddedActionsParser,
  Lexer,
  NonTerminal,
  Option,
  Repetition,
  RepetitionMandatory,
  RepetitionMandatoryWithSeparator,
  RepetitionWithSeparator,
  Terminal,
  createToken,
  getLookaheadPaths,
  type IProduction,
  type LookaheadProductionType,
  type Rule,
} from "chevrotain";
import { describe, expect, it } from "vitest";
import {
  LazyLookaheadStrategy,
  lookaheadPaths,
} from "../../src/frontend/lookahead.js";
import { allTestTokens, allTokens } from "../../src/frontend/lexer.js";
import { STParser } from "../../src/frontend/parser.js";

const KINDS = {
  Alternation,
  Option,
  Repetition,
  RepetitionMandatory,
  RepetitionMandatoryWithSeparator,
  RepetitionWithSeparator,
} as const;

/** Each production of `rule` that needs a lookahead, by kind and number. */
function decisions(
  rule: Rule,
): Array<{ prodType: LookaheadProductionType; occurrence: number }> {
  const found: Array<{
    prodType: LookaheadProductionType;
    occurrence: number;
  }> = [];
  const visit = (productions: readonly IProduction[]): void => {
    for (const production of productions) {
      if (production instanceof Terminal || production instanceof NonTerminal) {
        continue;
      }
      for (const [prodType, kind] of Object.entries(KINDS)) {
        if (production instanceof kind) {
          found.push({
            prodType: prodType as LookaheadProductionType,
            occurrence: production.idx,
          });
        }
      }
      visit((production as Option).definition);
    }
  };
  visit(rule.definition);
  return found;
}

/** The number of compared productions, and those whose table differs. */
function compare(rules: readonly Rule[]): {
  compared: number;
  different: string[];
} {
  const different: string[] = [];
  let compared = 0;
  for (const rule of rules) {
    for (const decision of decisions(rule)) {
      const options = { ...decision, rule, maxLookahead: 3 };
      const names = (tables: ReturnType<typeof getLookaheadPaths>): string =>
        tables
          .map((paths) =>
            paths.map((path) => path.map((t) => t.name).join(" ")).join("\n"),
          )
          .join("\n|\n");
      compared++;
      if (
        names(lookaheadPaths(options)) !== names(getLookaheadPaths(options))
      ) {
        different.push(
          `${rule.name} ${decision.prodType} ${decision.occurrence}`,
        );
      }
    }
  }
  return { compared, different };
}

describe("lookahead tables", () => {
  it.each([
    ["source files", allTokens],
    ["test files", allTestTokens],
  ])(
    "equal chevrotain's for every production of the parser of %s",
    (_, tokens) => {
      const parser = new STParser(tokens);
      const { compared, different } = compare(
        Object.values(parser.getGAstProductions()),
      );
      expect(different).toEqual([]);
      expect(compared).toBeGreaterThan(250);
    },
    60_000,
  );

  const Word = createToken({ name: "Word", pattern: /[a-z]+/ });
  const Key = createToken({ name: "Key", pattern: /KEY/, categories: [Word] });
  const Comma = createToken({ name: "Comma", pattern: /,/ });
  const Dot = createToken({ name: "Dot", pattern: /\./ });
  const Space = createToken({
    name: "Space",
    pattern: /\s+/,
    group: Lexer.SKIPPED,
  });
  const vocabulary = [Space, Key, Word, Comma, Dot];
  const lexer = new Lexer(vocabulary);

  /** Rules with each kind of repetition, an empty alternative and gates. */
  class SmallParser extends EmbeddedActionsParser {
    open = true;
    asked = 0;
    constructor() {
      super(vocabulary, {
        maxLookahead: 3,
        recoveryEnabled: false,
        lookaheadStrategy: new LazyLookaheadStrategy({ maxLookahead: 3 }),
      });
      this.performSelfAnalysis();
    }
    lists = this.RULE("lists", () => {
      let words = 0;
      this.AT_LEAST_ONE_SEP({
        SEP: Comma,
        DEF: () => {
          this.CONSUME(Word);
          words++;
        },
      });
      this.AT_LEAST_ONE(() => this.CONSUME(Dot));
      this.MANY_SEP({
        SEP: Comma,
        DEF: () => {
          this.CONSUME2(Word);
          words++;
          this.MANY(() => this.CONSUME2(Dot));
        },
      });
      return words;
    });
    choice = this.RULE("choice", () =>
      this.OR([
        {
          GATE: (): boolean => {
            this.asked++;
            return this.open;
          },
          ALT: (): string => {
            this.CONSUME(Word);
            this.CONSUME(Dot);
            return "gated";
          },
        },
        {
          ALT: (): string => {
            this.CONSUME2(Word);
            this.OPTION(() => this.CONSUME2(Dot));
            return "word";
          },
        },
        { ALT: EMPTY_ALT("empty") },
      ]),
    );
  }

  it("equal chevrotain's for repetitions with a separator and token categories", () => {
    const parser = new SmallParser();
    const { compared, different } = compare(
      Object.values(parser.getGAstProductions()),
    );
    expect(different).toEqual([]);
    expect(compared).toBe(6);
  });

  it("choose by the first fitting alternative whose gate is open", () => {
    const parser = new SmallParser();
    const parse = (text: string, open = true): string => {
      parser.input = lexer.tokenize(text).tokens;
      parser.open = open;
      const result = parser.choice();
      expect(parser.errors).toEqual([]);
      return result;
    };
    expect(parse("a .")).toBe("gated");
    expect(parse("KEY .")).toBe("gated");
    expect(parse("a .", false)).toBe("word");
    expect(parse("a")).toBe("word");
    expect(parse("")).toBe("empty");
    parser.input = lexer.tokenize("a , KEY . . b , c .").tokens;
    expect(parser.lists()).toBe(4);
    expect(parser.errors).toEqual([]);
  });

  it("are built when a production is first reached", () => {
    const strategy = new LazyLookaheadStrategy({ maxLookahead: 3 });
    const parser = new SmallParser();
    const rule = parser.getGAstProductions()["choice"]!;
    // A number no OR of the rule has: only building the table notices
    const chosen = strategy.buildLookaheadForAlternation({
      prodOccurrence: 7,
      rule,
      maxLookahead: 3,
      hasPredicates: false,
      dynamicTokensEnabled: false,
    });
    expect(() => chosen.call(parser)).toThrow(
      "No Alternation 7 in the rule choice",
    );
  });
});
