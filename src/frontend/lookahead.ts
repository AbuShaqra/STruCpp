// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The parser's lookahead: the tables chevrotain's own LL(k) strategy computes,
 * found with hash keys instead of path comparisons, each built when its
 * production is first reached, and searched token by token instead of path by
 * path. The tables equal those of chevrotain's `getLookaheadPaths`.
 */

import {
  Alternation,
  Alternative,
  LLkLookaheadStrategy,
  NonTerminal,
  Option,
  Repetition,
  RepetitionMandatory,
  RepetitionMandatoryWithSeparator,
  RepetitionWithSeparator,
  Terminal,
  type ILookaheadStrategy,
  type IOrAlt,
  type IProduction,
  type IToken,
  type LookaheadProductionType,
  type LookaheadSequence,
  type OptionalProductionType,
  type Rule,
  type TokenType,
} from "chevrotain";

/** What is left of a rule, as a linked list: following it copies no array. */
interface Rest {
  readonly production: IProduction;
  readonly next: Rest | null;
}

/** The tokens that begin an alternative, and what follows them. */
interface PartialPath {
  readonly tokens: readonly TokenType[];
  /** {@link pathKey} of `tokens`. */
  readonly key: number;
  readonly rest: Rest | null;
}

/** Above any token type's index; three digits of this base are exact in a double. */
const KEY_BASE = 2 ** 17;
const MAX_TOKENS = 3;

function indexOf(type: TokenType): number {
  return type.tokenTypeIdx!;
}

/** The key of a path one token longer than the one of `key`. */
function pathKey(key: number, typeIndex: number): number {
  return key * KEY_BASE + typeIndex + 1;
}

/** `definition`, then `rest`. */
function before(definition: readonly IProduction[], rest: Rest | null): Rest {
  let all = rest;
  for (let i = definition.length - 1; i >= 0; i--) {
    all = { production: definition[i]!, next: all };
  }
  return all!;
}

/** The further turns of each repetition, one production per repetition. */
const furtherTurns = new WeakMap<IProduction, Repetition>();

function furtherTurn(
  loop:
    | Repetition
    | RepetitionMandatory
    | RepetitionWithSeparator
    | RepetitionMandatoryWithSeparator,
): Repetition {
  let turn = furtherTurns.get(loop);
  if (turn === undefined) {
    turn = new Repetition({
      definition:
        loop instanceof RepetitionWithSeparator ||
        loop instanceof RepetitionMandatoryWithSeparator
          ? [new Terminal({ terminalType: loop.separator }), ...loop.definition]
          : loop.definition,
    });
    furtherTurns.set(loop, turn);
  }
  return turn;
}

/** Add to `out` each way to go on from `from` until its path has `length` tokens, or the rule ends. */
function extendPath(
  from: PartialPath,
  length: number,
  out: PartialPath[],
): void {
  let { tokens, key, rest } = from;
  while (tokens.length < length && rest !== null) {
    const { production, next }: Rest = rest;
    const enter = (definition: readonly IProduction[], after = next): void =>
      extendPath({ tokens, key, rest: before(definition, after) }, length, out);
    if (production instanceof Terminal) {
      tokens = [...tokens, production.terminalType];
      key = pathKey(key, indexOf(production.terminalType));
      rest = next;
    } else if (production instanceof NonTerminal) {
      rest = before(production.referencedRule.definition, next);
    } else if (production instanceof Alternative) {
      rest = before(production.definition, next);
    } else if (production instanceof Option) {
      enter(production.definition);
      rest = next;
    } else if (
      production instanceof Repetition ||
      production instanceof RepetitionWithSeparator
    ) {
      enter(production.definition, {
        production: furtherTurn(production),
        next,
      });
      rest = next;
    } else if (
      production instanceof RepetitionMandatory ||
      production instanceof RepetitionMandatoryWithSeparator
    ) {
      rest = before(production.definition, {
        production: furtherTurn(production),
        next,
      });
    } else if (production instanceof Alternation) {
      for (const { definition } of production.definition as Alternative[]) {
        if (definition.length > 0) enter(definition);
      }
      return;
    } else {
      throw new Error("Unknown kind of grammar production");
    }
  }
  out.push({ tokens, key, rest });
}

/** The keys of `path` with each token itself or one of its category. */
function matchedKeys(path: readonly TokenType[]): number[] {
  let keys = [0];
  for (const type of path) {
    const indexes = [indexOf(type), ...type.categoryMatches!];
    keys = keys.flatMap((key) => indexes.map((index) => pathKey(key, index)));
  }
  return keys;
}

/** Whether `known` has `path`, itself or with tokens replaced by their categories. */
function isCovered(
  known: ReadonlySet<number>,
  path: readonly TokenType[],
  from = 0,
  key = 0,
): boolean {
  if (from === path.length) return known.has(key);
  const type = path[from]!;
  return [type, ...(type.CATEGORIES ?? [])].some((t) =>
    isCovered(known, path, from + 1, pathKey(key, indexOf(t))),
  );
}

/** More than one alternative begins with a path. */
const SHARED = -1;

/**
 * The shortest token paths, of at most `maxTokens`, that tell each of
 * `alternatives` from the others, in the order chevrotain finds them.
 */
function lookaheadSequences(
  alternatives: ReadonlyArray<readonly IProduction[]>,
  maxTokens: number,
): LookaheadSequence[] {
  if (maxTokens > MAX_TOKENS) {
    throw new Error(`A lookahead of more than ${MAX_TOKENS} tokens`);
  }
  const found = alternatives.map((): TokenType[][] => []);
  const foundKeys = alternatives.map(() => new Set<number>());
  /** The alternative that begins with a path, by the path's keys. */
  const owners = new Map<number, number>();
  const own = (path: PartialPath, alternative: number): void => {
    // A path of full length is looked up no more
    if (path.tokens.length === maxTokens) return;
    for (const key of matchedKeys(path.tokens)) {
      const owner = owners.get(key);
      if (owner === undefined) owners.set(key, alternative);
      else if (owner !== alternative) owners.set(key, SHARED);
    }
  };
  let current = alternatives.map((definition, i) => {
    const paths: PartialPath[] = [];
    const rest = definition.length > 0 ? before(definition, null) : null;
    extendPath({ tokens: [], key: 0, rest }, 1, paths);
    for (const path of paths) own(path, i);
    return paths;
  });
  for (let length = 1; length <= maxTokens; length++) {
    const longer = alternatives.map((): PartialPath[] => []);
    current.forEach((paths, i) => {
      for (const path of paths) {
        const complete =
          path.rest === null ||
          path.tokens.length === maxTokens ||
          matchedKeys(path.tokens).every((key) => {
            const owner = owners.get(key);
            return owner === undefined || owner === i;
          });
        if (complete) {
          if (isCovered(foundKeys[i]!, path.tokens)) continue;
          foundKeys[i]!.add(path.key);
          found[i]!.push([...path.tokens]);
          own(path, i);
        } else {
          const extended: PartialPath[] = [];
          extendPath(path, length + 1, extended);
          for (const next of extended) {
            longer[i]!.push(next);
            own(next, i);
          }
        }
      }
    });
    current = longer;
  }
  return found;
}

/** A production of a rule that the parser decides at, and what follows it in the rule. */
interface Decision {
  readonly production: Alternation | Option;
  readonly after: readonly IProduction[];
}

const PRODUCTION_CLASSES = {
  Alternation,
  Option,
  Repetition,
  RepetitionMandatory,
  RepetitionMandatoryWithSeparator,
  RepetitionWithSeparator,
} as const;

/** The production of kind `type` and number `occurrence` in `definition`, which `after` follows. */
function findDecision(
  definition: readonly IProduction[],
  after: readonly IProduction[],
  type: LookaheadProductionType,
  occurrence: number,
): Decision | undefined {
  for (const [i, production] of definition.entries()) {
    if (production instanceof Terminal || production instanceof NonTerminal) {
      continue;
    }
    const rest = [...definition.slice(i + 1), ...after];
    if (
      production instanceof PRODUCTION_CLASSES[type] &&
      production.idx === occurrence
    ) {
      return { production, after: rest };
    }
    // The alternatives of an OR do not follow each other. What follows a
    // production in a repetition leaves out the next turn, as chevrotain does.
    const parts =
      production instanceof Alternation
        ? production.definition.map((alternative) => [alternative])
        : [(production as Alternative).definition];
    for (const part of parts) {
      const found = findDecision(part, rest, type, occurrence);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/**
 * The lookahead table of one production, equal to chevrotain's
 * `getLookaheadPaths`: a list of token paths for each alternative of an OR;
 * for any other production those that enter it, then those that pass it.
 */
export function lookaheadPaths(options: {
  occurrence: number;
  rule: Rule;
  prodType: LookaheadProductionType;
  maxLookahead: number;
}): LookaheadSequence[] {
  const { rule, prodType, occurrence, maxLookahead } = options;
  const decision = findDecision(rule.definition, [], prodType, occurrence);
  if (decision === undefined) {
    throw new Error(`No ${prodType} ${occurrence} in the rule ${rule.name}`);
  }
  const { production, after } = decision;
  return lookaheadSequences(
    prodType === "Alternation"
      ? production.definition.map((alternative) => [alternative])
      : [production.definition, after],
    maxLookahead,
  );
}

/** The tokens that go on with a path, by type index; `true` where a path ends. */
type PathTree = true | Map<number, PathTree>;

/** `tree` with `path` from its token `from` on; a path that ends covers all longer ones. */
function withPath(
  tree: PathTree | undefined,
  path: readonly TokenType[],
  from = 0,
): PathTree {
  if (tree === true || from === path.length) return true;
  const branches = tree ?? new Map<number, PathTree>();
  const type = path[from]!;
  for (const index of [indexOf(type), ...type.categoryMatches!]) {
    branches.set(index, withPath(branches.get(index), path, from + 1));
  }
  return branches;
}

function pathTree(paths: LookaheadSequence): PathTree {
  let tree: PathTree = new Map();
  for (const path of paths) tree = withPath(tree, path);
  return tree;
}

/** The parser a lookahead function is called on. */
interface TokenSource {
  LA(howMuch: number): IToken;
}

/** Whether the next tokens of `parser`, from number `from` on, are a path of `tree`. */
function matches(tree: PathTree, parser: TokenSource, from: number): boolean {
  let node: PathTree | undefined = tree;
  for (let i = from; node !== true; i++) {
    node = node.get(parser.LA(i).tokenTypeIdx);
    if (node === undefined) return false;
  }
  return true;
}

/** An alternative that a first token may begin, and the paths after that token. */
interface Candidate {
  readonly alternative: number;
  readonly tree: PathTree;
}

/** The alternatives of an OR in order, by the index of the token they begin with. */
interface Choice {
  readonly byToken: ReadonlyMap<number, readonly Candidate[]>;
  /** The alternatives without a token, for a token that begins no other. */
  readonly empty: readonly Candidate[];
}

function choiceOf(alternatives: readonly LookaheadSequence[]): Choice {
  const trees = alternatives.map(pathTree);
  const firsts = new Set(
    trees.flatMap((tree) => (tree === true ? [] : [...tree.keys()])),
  );
  const candidates = (first?: number): Candidate[] =>
    trees.flatMap((tree, alternative) => {
      const rest: PathTree | undefined =
        tree === true
          ? true
          : first === undefined
            ? undefined
            : tree.get(first);
      return rest === undefined ? [] : [{ alternative, tree: rest }];
    });
  return {
    byToken: new Map([...firsts].map((first) => [first, candidates(first)])),
    empty: candidates(),
  };
}

/** Chevrotain's LL(k) lookahead with the tables of {@link lookaheadPaths}, each built on first use. */
export class LazyLookaheadStrategy
  extends LLkLookaheadStrategy
  implements ILookaheadStrategy
{
  /**
   * The function that chooses an alternative of an OR: the first one whose
   * path the next tokens follow and whose gate is open. A gate is asked only
   * where the tokens fit, so it must have no side effect.
   */
  buildLookaheadForAlternation(options: {
    prodOccurrence: number;
    rule: Rule;
    maxLookahead: number;
    hasPredicates: boolean;
    dynamicTokensEnabled: boolean;
  }): (orAlts?: IOrAlt<unknown>[]) => number | undefined {
    const { prodOccurrence, rule, maxLookahead, hasPredicates } = options;
    let choice: Choice | undefined;
    return function (
      this: TokenSource,
      orAlts?: IOrAlt<unknown>[],
    ): number | undefined {
      choice ??= choiceOf(
        lookaheadPaths({
          occurrence: prodOccurrence,
          rule,
          prodType: "Alternation",
          maxLookahead,
        }),
      );
      const candidates =
        choice.byToken.get(this.LA(1).tokenTypeIdx) ?? choice.empty;
      for (const { alternative, tree } of candidates) {
        if (!matches(tree, this, 2)) continue;
        const gate = hasPredicates ? orAlts?.[alternative]?.GATE : undefined;
        if (gate === undefined || gate.call(this) !== false) return alternative;
      }
      return undefined;
    };
  }

  /** The function that tells whether to enter an OPTION, MANY or AT_LEAST_ONE. */
  buildLookaheadForOptional(options: {
    prodOccurrence: number;
    prodType: OptionalProductionType;
    rule: Rule;
    maxLookahead: number;
    dynamicTokensEnabled: boolean;
  }): () => boolean {
    const { prodOccurrence, prodType, rule, maxLookahead } = options;
    let tree: PathTree | undefined;
    return function (this: TokenSource): boolean {
      tree ??= pathTree(
        lookaheadPaths({
          occurrence: prodOccurrence,
          rule,
          prodType,
          maxLookahead,
        })[0]!,
      );
      return matches(tree, this, 1);
    };
  }
}
