// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Resolve the bounds of every ARRAY to integers before analysis.
 *
 * A bound is an integer constant expression: literals, constants (a POU's
 * VAR CONSTANT, a VAR_GLOBAL CONSTANT of any file, a caller-supplied global
 * constant), enumeration values and `+ - * / MOD` on them. The AST builder
 * resolves what one POU can know while it is built; this pass runs on the
 * merged unit and resolves the rest, for named array types and for arrays
 * written inline. A bound it cannot resolve is an error. The bounds of a
 * subrange are folded the same way, exactly past 2^53, as is one with a typed
 * literal (`INT#1 + 2`).
 */

import {
  blockNamed,
  typeNamed,
  declarationNamed,
} from "../frontend/declaration-index.js";
import {
  canonicalElementaryName,
  constantIntegerPower,
  ELEMENTARY_TYPES,
  getTypeBits,
} from "./type-utils.js";
import type {
  ASTNode,
  AccessStep,
  BinaryExpression,
  CompilationUnit,
  EnumDefinition,
  EnumMember,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  InlineElementScope,
  LiteralExpression,
  UnaryExpression,
  SubrangeDefinition,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type {
  LibraryConstantValue,
  LibraryTypeEntry,
  StlibArchive,
} from "../library/library-manifest.js";
import type { CompileError } from "../types.js";
import { leftChain, walkAST } from "../ast-utils.js";
import { mergeInlineElementTypes } from "../frontend/lower-inline-array-elements.js";
import { listQualifiedName } from "./global-lists.js";
import { FEATURES, hasFeature } from "../dialect.js";
import {
  arrayElementType,
  constantLookupOf,
  recordedEnumNumbers,
} from "../library/constant-lookup.js";
import {
  accessSteps,
  constantPathInitializer,
  type ConstantLookup,
} from "../library/constant-values.js";
import { acceptedWith } from "./feature-hints.js";
import { bitConversionOf, bitsOfReal, realOfBits } from "./bit-conversions.js";
import { platformTypeTarget } from "./platform-types.js";
import { TypeSizes, type TypeSizeOptions } from "./type-sizes.js";
import {
  charLiteralUnits,
  exactIntegerValue,
  exactNumber,
  integerTypeRange,
  untypedIntegerConstant,
} from "../literal-utils.js";

/**
 * A SHL/SHR/ROL/ROR call anywhere in `expr`, by its written name.
 * `initializerOf` gives a constant's initial value and the scope it is read in.
 */
function shiftRotateCall<S>(
  expr: Expression,
  scope: S,
  initializerOf: (
    name: string,
    scope: S,
  ) => { initial: Expression; scope: S } | undefined,
  depth = 0,
): string | undefined {
  if (depth > 32) return undefined;
  let found: string | undefined;
  walkAST(expr, (node): boolean => {
    if (found !== undefined) return false;
    if (node.kind === "FunctionCallExpression") {
      const name = (node as FunctionCallExpression).functionName;
      if (["SHL", "SHR", "ROL", "ROR"].includes(name.toUpperCase())) {
        found = name;
        return false;
      }
      return true;
    }
    if (node.kind !== "VariableExpression") return true;
    const v = node as VariableExpression;
    if (
      v.fieldAccess.length > 0 ||
      v.subscripts.length > 0 ||
      v.isDereference
    ) {
      return true;
    }
    const named = initializerOf(v.name, scope);
    if (named === undefined) return true;
    const inner = shiftRotateCall(
      named.initial,
      named.scope,
      initializerOf,
      depth + 1,
    );
    if (inner !== undefined) {
      found = inner;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * A value, or the name that is no constant with a value (`shared`: a name several
 * libraries declare, the first of them as no constant with a value).
 */
type Evaluated =
  /** `exact`: the integer where its double is another. */
  | { value: number; exact?: bigint }
  | {
      unknown: string;
      shared?: true;
      /** A constant of a library FUNCTION_BLOCK whose archive records no value. */
      libraryMember?: true;
    };

/** What an archive records of a constant's value: `value` a safe integer, else `constantValue`. */
export interface RecordedConstant {
  value?: number;
  constantValue?: LibraryConstantValue;
}

/** The recorded value of a manifest entry. */
export function recordOf(entry: RecordedConstant): RecordedConstant {
  const { value, constantValue } = entry;
  return {
    ...(value !== undefined ? { value } : {}),
    ...(constantValue !== undefined ? { constantValue } : {}),
  };
}

/** The type and value of a recorded literal (`LINT#5`, `BOOL#TRUE`). */
function recordedLiteral(
  text: string,
): { type: string; value: bigint } | undefined {
  const [, type, digits] = /^(\w+)#(-?\d+|TRUE|FALSE)$/.exec(text) ?? [];
  return type === undefined || digits === undefined
    ? undefined
    : {
        type,
        value:
          digits === "TRUE" ? 1n : digits === "FALSE" ? 0n : BigInt(digits),
      };
}

/** The most elements and members of a constant an archive records. */
const RECORDED_PARTS = 65536;

/**
 * A name some library declares as a constant, by upper case, with the value
 * recorded for the first library's declaration, which the name reaches; none
 * when that one is no constant.
 */
export interface LibraryConstant extends RecordedConstant {
  /** More than one library declares the name: a bare reference takes the first one's value. */
  shared: boolean;
  /** Some library records a value for a constant of this name. */
  recorded: boolean;
  /** The declared type of that declaration, an alias or subrange as its base type. */
  type?: string;
  /** That type is an enumeration. */
  enumeration?: true;
}

/**
 * The library constants of `archives` by upper-case name. A name reaches the
 * first declaring library's declaration, as the symbols and a namespace
 * qualifier take it; a library FUNCTION of the name is no declaration here.
 */
export function libraryConstantTable(
  archives: readonly StlibArchive[],
): Map<string, LibraryConstant> {
  const declaredBy = new Map<string, Set<string>>();
  /** The first declaration's recorded value, or null when it is no constant. */
  const first = new Map<string, RecordedConstant | null>();
  const constantNames = new Set<string>();
  const recorded = new Set<string>();
  const types = new Map<string, { name: string; archive: StlibArchive }>();
  const byName = new Map(archives.map((a) => [a.manifest.name, a] as const));
  /** The type `upper` names in `archive`: its own, a dependency's, or the only one of the name. */
  const typeIn = (
    archive: StlibArchive,
    upper: string,
  ): { entry: LibraryTypeEntry; archive: StlibArchive } | undefined => {
    const find = (
      a: StlibArchive,
      matches: (t: LibraryTypeEntry) => boolean,
    ): { entry: LibraryTypeEntry; archive: StlibArchive } | undefined => {
      const entry = (a.manifest.types ?? []).find(matches);
      return entry === undefined ? undefined : { entry, archive: a };
    };
    const emitted = (t: LibraryTypeEntry): boolean =>
      (t.cppName ?? t.name).toUpperCase() === upper;
    const named = (t: LibraryTypeEntry): boolean =>
      t.name.toUpperCase() === upper;
    const own = find(archive, emitted);
    if (own !== undefined) return own;
    for (const { name } of archive.dependencies ?? []) {
      const dependency = byName.get(name);
      const found = dependency && find(dependency, emitted);
      if (found !== undefined) return found;
    }
    const anywhere = archives.flatMap((a) => find(a, emitted) ?? []);
    return (
      find(archive, named) ?? (anywhere.length === 1 ? anywhere[0] : undefined)
    );
  };
  /** The type `name` stands for, through aliases and subranges. */
  const standsFor = (declared: {
    name: string;
    archive: StlibArchive;
  }): Pick<LibraryConstant, "type" | "enumeration"> => {
    let { name: type, archive } = declared;
    for (let i = 0; i < 32; i++) {
      const found = typeIn(archive, type);
      if (found === undefined) break;
      const { entry } = found;
      if (entry.kind === "enum") return { type, enumeration: true };
      if (entry.kind !== "alias" || entry.baseType === undefined) break;
      type = entry.baseType.toUpperCase();
      archive = found.archive;
    }
    return { type };
  };
  for (const archive of archives) {
    const m = archive.manifest;
    const constants = new Map<string, RecordedConstant>();
    for (const g of m.globals ?? []) {
      if (g.constant !== true) continue;
      for (const written of [g.name, g.cppName]) {
        if (written === undefined) continue;
        const upper = written.toUpperCase();
        if (!constants.has(upper)) constants.set(upper, recordOf(g));
        constantNames.add(upper);
        if (!types.has(upper)) {
          types.set(upper, { name: g.type.toUpperCase(), archive });
        }
        if (g.value !== undefined || g.constantValue !== undefined) {
          recorded.add(upper);
        }
      }
    }
    // A FUNCTION of the name (iec-std-functions' NEG) gives way to the constant
    for (const d of [...m.functionBlocks, ...m.types, ...(m.globals ?? [])]) {
      for (const written of [d.name, d.cppName]) {
        if (written === undefined) continue;
        const upper = written.toUpperCase();
        const libraries = declaredBy.get(upper) ?? new Set<string>();
        libraries.add(m.name);
        declaredBy.set(upper, libraries);
        if (!first.has(upper)) {
          first.set(upper, constants.get(upper) ?? null);
        }
      }
    }
  }
  const out = new Map<string, LibraryConstant>();
  for (const name of constantNames) {
    out.set(name, {
      ...first.get(name),
      shared: (declaredBy.get(name)?.size ?? 0) > 1,
      recorded: recorded.has(name),
      ...((first.get(name) ?? null) !== null
        ? standsFor(types.get(name)!)
        : {}),
    });
  }
  return out;
}

/** The number of a library enumeration's value: a bigint when a double does not hold it. */
type LibraryEnumValue = number | bigint;

/** `value` as an evaluation gives it. */
function recordedValue(value: LibraryEnumValue): {
  value: number;
  exact?: bigint;
} {
  return typeof value === "bigint"
    ? { value: Number(value), exact: value }
    : { value };
}

/**
 * The recorded values of library enumeration members by upper-case name, and
 * by `TYPE.MEMBER` and `LIBRARY:TYPE.MEMBER`, aliases of the type included. `null` means a name is
 * ambiguous or its value is not recorded.
 */
export function libraryEnumValueTable(
  archives: readonly StlibArchive[],
): Map<string, LibraryEnumValue | null> {
  const out = new Map<string, LibraryEnumValue | null>();
  const add = (name: string, value: LibraryEnumValue): void => {
    const upper = name.toUpperCase();
    if (out.has(upper)) {
      if (out.get(upper) !== value) out.set(upper, null);
      return;
    }
    out.set(upper, value);
  };
  /** What each library's names of enumerations and aliases stand for. */
  const declared = archives.map(({ manifest: m }) => {
    const byName = new Map<string, LibraryTypeEntry>();
    for (const t of m.types ?? []) {
      if (t.kind !== "enum" && t.kind !== "alias") continue;
      byName.set(t.name.toUpperCase(), t);
      if (t.cppName !== undefined) byName.set(t.cppName.toUpperCase(), t);
    }
    return byName;
  });
  /** The enumerations `t` of the library `own` is an alias of: that library's own, else each of the name. */
  const enumerationsOf = (
    t: LibraryTypeEntry,
    own: ReadonlyMap<string, LibraryTypeEntry>,
    depth = 0,
  ): LibraryTypeEntry[] => {
    if (t.kind === "enum") return [t];
    if (typeof t.baseType !== "string" || depth > 32) return [];
    const base = t.baseType.toUpperCase();
    return (own.has(base) ? [own] : declared).flatMap((names) => {
      const entry = names.get(base);
      return entry === undefined ? [] : enumerationsOf(entry, names, depth + 1);
    });
  };
  const aliasesOf = new Map<LibraryTypeEntry, Set<string>>();
  for (const [i, names] of declared.entries()) {
    const library = archives[i]!.manifest.name;
    for (const [name, t] of names) {
      if (t.kind !== "alias") continue;
      for (const e of enumerationsOf(t, names)) {
        const known = aliasesOf.get(e) ?? new Set<string>();
        aliasesOf.set(e, known.add(name).add(`${library}:${name}`));
      }
    }
  }
  for (const { manifest: m } of archives) {
    for (const t of m.types ?? []) {
      if (t.kind !== "enum" || !Array.isArray(t.members)) continue;
      const names = [t.name, ...(aliasesOf.get(t) ?? [])];
      // Lowered from `NS.E` it is named by its C++ name
      if (t.cppName !== undefined && t.cppName !== t.name) {
        names.push(t.cppName);
      }
      names.push(...[t.name, t.cppName ?? t.name].map((n) => `${m.name}:${n}`));
      const numbers = recordedEnumNumbers(t.members);
      for (const [i, member] of t.members.entries()) {
        const exact = numbers[i]!;
        const value = Number.isSafeInteger(Number(exact))
          ? Number(exact)
          : exact;
        if (t.qualifiedOnly !== true) add(member.name, value);
        for (const name of names) {
          // Bare it is the copy's
          if (t.besideCopy === true && name === t.name) continue;
          add(`${name}.${member.name}`, value);
        }
      }
    }
  }
  return out;
}

/** Constants by upper-case name; a lazy entry is evaluated on first use. */
type Constants = Map<string, number | Expression | null | typeof VARIABLE>;

/** A variable's name: it hides the constants of that name, not an enumeration value. */
const VARIABLE = "variable";

/** Each constant's declaration (VARIABLE for a variable), by upper-case name. */
type Declared = Map<string, VarDeclaration | typeof VARIABLE>;

/**
 * The member names of one library FUNCTION_BLOCK, by upper case: a CONSTANT's
 * recorded value (empty when the archive has none), VARIABLE for a variable.
 */
type LibraryMembers = ReadonlyMap<string, RecordedConstant | typeof VARIABLE>;

/** The names one declaration level adds: a POU's, a METHOD's or a library base's. */
type ScopeLevel =
  | { blocks: readonly VarBlock[]; members?: undefined }
  | { blocks?: undefined; members: LibraryMembers };

/**
 * Nested declaration levels, the outermost first: the furthest EXTENDS base,
 * ..., the POU, its METHOD or accessor. A name is the innermost level's, and a
 * constant's initial value is read at its own level.
 */
type Scope = readonly ScopeLevel[];

/** A constant's declaration and the levels its initial value is read in. */
interface ScopedDeclaration {
  root: VarDeclaration;
  levels: readonly LocalLevel[];
}

/** A path into a constant, without a list's name. */
interface ScopedPath extends ScopedDeclaration {
  path: VariableExpression;
}

/** A level's tables, as {@link BoundResolver} looks names up. */
interface LocalLevel {
  constants: Constants;
  decls: Declared;
  /** The global declaration of each name this level declares VAR_EXTERNAL CONSTANT. */
  externals?: ReadonlyMap<string, ScopedDeclaration>;
  /** Names this level declares a variable (VAR_EXTERNAL included). */
  variables?: ReadonlySet<string>;
  /** The level of a library FUNCTION_BLOCK: its constants' recorded values. */
  library?: ReadonlyMap<string, RecordedConstant>;
}

/** Values of the FUNCTION_BLOCK constants the last `resolveArrayBounds` of their unit folded. */
const LOCAL_VALUES = new WeakMap<VarDeclaration, RecordedConstant>();

/** The value of a FUNCTION_BLOCK's constant for the manifest, when its initial value folds to one. */
export function localConstantValue(
  decl: VarDeclaration,
): RecordedConstant | undefined {
  return LOCAL_VALUES.get(decl);
}

/** The features that give `-` and NOT of a typed integer another value. */
export interface SignRules {
  /** unsigned_not: NOT of a signed integer is unsigned in its width. */
  unsignedNot?: boolean;
  /** signed_negation: `-` of a 32 or 64 bit unsigned integer is signed. */
  signedNegation?: boolean;
}

/** The {@link SignRules} of `features`; `--strict` leaves NOT signed, as in a statement. */
export function signRules(
  features: ReadonlySet<string>,
  strict = false,
): SignRules {
  return {
    unsignedNot: !strict && hasFeature(features, FEATURES.unsigned_not),
    signedNegation: hasFeature(features, FEATURES.signed_negation),
  };
}

/** The value range of an integer or bit-string type, by upper-case name. */
function valueRange(name: string): { min: bigint; max: bigint } | undefined {
  const bits = BIT_STRING_BITS[name];
  return (
    integerTypeRange(name) ??
    (bits === undefined
      ? undefined
      : { min: 0n, max: (1n << BigInt(bits)) - 1n })
  );
}

/**
 * What a `type` holds of `value` past its range: its low bits, or undefined
 * where `value` is in the range or needs more bits than the type has.
 */
function storedBitPattern(type: string, value: bigint): bigint | undefined {
  const range = valueRange(type);
  if (range === undefined || (value >= range.min && value <= range.max)) {
    return undefined;
  }
  const count = range.max - range.min + 1n;
  if (value >= count || value < -(count / 2n)) return undefined;
  return value > range.max ? value - count : value + count;
}

/** The text of `expr` as a character literal (`CHAR#'a'`) when it is a string or character literal. */
function characterLiteral(expr: Expression): string | undefined {
  let literal = expr;
  while (literal.kind === "ParenthesizedExpression") {
    literal = literal.expression;
  }
  if (literal.kind !== "LiteralExpression") return undefined;
  switch (literal.literalType) {
    case "CHAR":
    case "WCHAR":
      return literal.rawValue;
    case "STRING":
      return `CHAR#${literal.rawValue}`;
    case "WSTRING":
      return `WCHAR#${literal.rawValue}`;
    default:
      return undefined;
  }
}

/** The integer an archive records for a constant; undefined for any other value. */
function recordedInteger(
  entry: RecordedConstant,
): { value: number; exact?: bigint } | undefined {
  if (entry.value !== undefined) return { value: entry.value };
  const literal =
    typeof entry.constantValue === "string"
      ? recordedLiteral(entry.constantValue)
      : undefined;
  return literal === undefined || literal.type === "BOOL"
    ? undefined
    : { value: Number(literal.value), exact: literal.value };
}

/** The type of a constant whose declaration is not known here. */
const UNKNOWN_TYPE = "?";

/** A result's value as an exact integer, when its double holds one (2^53 included). */
function safe(result: Evaluated): bigint | undefined {
  if (!("value" in result)) return undefined;
  if (result.exact !== undefined) return result.exact;
  if (!Number.isInteger(result.value)) return undefined;
  return BigInt(result.value);
}

/**
 * The integer or bit-string type `typeName` comes to through the aliases and
 * subranges of `unit` and of `libraries`, upper-cased.
 */
function baseTypeName(
  unit: CompilationUnit,
  typeName: string,
  libraries: readonly StlibArchive[] = [],
): string {
  let name = typeName.toUpperCase();
  for (let depth = 0; depth < 16; depth++) {
    const def = typeNamed(unit, name)?.definition;
    if (def === undefined) {
      const of = libraryTypeEntry(name, libraries);
      if (
        of?.kind !== "alias" ||
        of.baseType === undefined ||
        of.arrayDimensions !== undefined ||
        (of.referenceKind ?? "none") !== "none"
      ) {
        break;
      }
      name = of.baseType.toUpperCase();
    } else if (def.kind === "TypeReference") name = def.name.toUpperCase();
    else if (def.kind === "SubrangeDefinition") {
      name = def.baseType.name.toUpperCase();
    } else break;
  }
  return name;
}

/** The type `upper` names in the first of `libraries` declaring it. */
function libraryTypeEntry(
  upper: string,
  libraries: readonly StlibArchive[],
): LibraryTypeEntry | undefined {
  for (const { manifest } of libraries) {
    const found = manifest.types.find(
      (t) => (t.cppName ?? t.name).toUpperCase() === upper,
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

/** A recorded value as a literal of its type at `at`'s place. */
function recordedExpression(
  at: Expression,
  { type, value }: { type: string; value: bigint },
): Expression {
  const literal = {
    kind: "LiteralExpression",
    sourceSpan: at.sourceSpan,
  } as const;
  return type === "BOOL"
    ? {
        ...literal,
        literalType: "BOOL",
        value: value === 1n,
        rawValue: value === 1n ? "TRUE" : "FALSE",
      }
    : {
        ...literal,
        literalType: "INT",
        value: Number(value),
        rawValue: `${type}#${value}`,
        typePrefix: type,
      };
}

/** `value` as an integer literal at `at`'s place, its text exact (signed, as `literal` writes one). */
function exactLiteral(at: Expression, value: bigint): Expression {
  return {
    kind: "LiteralExpression",
    sourceSpan: at.sourceSpan,
    literalType: "INT",
    value: Number(value),
    rawValue: value.toString(),
  };
}

interface CollectedEnum {
  key: string;
  name: string;
  named: boolean;
  qualifiedOnly: boolean;
  def: EnumDefinition;
}

class BoundResolver {
  private readonly globals: Constants = new Map();
  /** `TYPE.MEMBER` → value. */
  private readonly enumValues = new Map<string, number>();
  /** The members of `enumValues` whose double is another integer, by the same key. */
  private readonly enumExact = new Map<string, bigint>();
  /** `TYPE.MEMBER` fallback values used only for cycle detection. */
  private readonly enumFallback = new Map<string, number>();
  /** `TYPE.MEMBER` keys whose value is known (not an ordinal fallback). */
  private readonly enumKnown = new Set<string>();
  /** Bare member → value, or null when several enumerations declare it. */
  private readonly bareMembers = new Map<string, number | null>();
  /** Bare member fallback values used only for cycle detection. */
  private readonly bareFallback = new Map<string, number | null>();
  /** Bare member names with a known, unambiguous value. */
  private readonly bareKnown = new Set<string>();
  /** Use fallback enumeration values while checking fixed-point convergence. */
  private allowFallbackEnums = false;
  private readonly enumNames = new Set<string>();
  /** Upper-case names of the global variable lists of the unit. */
  private readonly globalListNames = new Set<string>();
  /** Internal `LIST__NAME` names of qualified-only globals, hidden from bare references. */
  private readonly hiddenInternalNames = new Set<string>();
  private readonly enumDefKey = new WeakMap<EnumDefinition, string>();
  /** Bare member name → upper-case enum keys declaring it. */
  private readonly enumMemberOwners = new Map<string, Set<string>>();
  /** `TYPE.MEMBER` key → its declared value expression. */
  private readonly enumMemberExpr = new Map<string, Expression | undefined>();
  /** Member keys on a reference cycle (reported as the unsettled enumeration). */
  private readonly cyclicKeys = new Set<string>();
  /** Bare library enum member values; null when ambiguous or unknown. */
  private readonly libraryEnum: ReadonlyMap<string, LibraryEnumValue | null>;
  /** The unit's aliases of a TYPE it does not declare -> that TYPE, upper case. */
  private readonly libraryAliases = new Map<
    string,
    { name: string; library: string | undefined }
  >();
  /** The enumerations a library's constants are of. */
  private readonly libraryEnumerations: ReadonlySet<string>;
  /** The member names of the enumeration whose value is being evaluated. */
  private enumContext: ReadonlyMap<string, string> | undefined;
  /** Internal key of the enumeration whose member names `enumContext` holds. */
  private enumContextKey: string | undefined;
  /** Where an enumeration's values did not settle after every pass (a reference cycle). */
  enumUnsettled: { name: string; span: Expression["sourceSpan"] } | undefined;
  /** Library constants, under the sources' declarations (enumeration values included). */
  private readonly library: ReadonlyMap<string, LibraryConstant>;
  /** The declaration levels in scope, the outermost first. */
  private locals: readonly LocalLevel[] = [];
  /** The initial values being evaluated (a cycle has none). */
  private readonly evaluating = new Set<Expression>();
  /** Names of the caller-supplied constants, emitted as C++ constants. */
  private readonly suppliedNames = new Set<string>();
  /** Each constant's declaration, kept for `exact` (the tables above cache doubles). */
  private readonly globalDecls: Declared = new Map();
  /** The POU whose declarations are being resolved (for its own METHOD names). */
  private owner: string | undefined;
  private readonly sizes: TypeSizes | undefined;
  private readonly vendorOperators: boolean;
  /** The variables of each scope table, for `SIZEOF(v)`. */
  private readonly variablesOf = new WeakMap<
    Constants,
    Map<string, VarDeclaration>
  >();
  /** The variables being measured: one whose type names its own size has none. */
  private readonly measuring = new Set<VarDeclaration>();

  constructor(
    private readonly ast: CompilationUnit,
    supplied: Readonly<Record<string, number>>,
    library: ReadonlyMap<string, LibraryConstant> = new Map(),
    private readonly libraryFunctions: ReadonlyMap<
      string,
      ReadonlyArray<ReadonlyArray<{ type: string; direction: string }>>
    > = new Map(),
    libraryEnum: ReadonlyMap<string, LibraryEnumValue | null> = new Map(),
    private readonly namedGlobalLists = true,
    /** Feature sizeof_bounds: `SIZEOF(T)` is a constant. */
    sizes?: TypeSizeOptions,
    /** The libraries whose types the constants may have. */
    private readonly libraries: readonly StlibArchive[] = [],
    private readonly signs: SignRules = {},
    /** Feature enum_bit_patterns: a value past the base type is its low bits. */
    private readonly enumBitPatterns = false,
  ) {
    this.vendorOperators = sizes?.vendorOperators === true;
    if (sizes !== undefined) {
      this.sizes = new TypeSizes(
        ast,
        sizes,
        (expr) => this.inGlobalScope(() => this.evaluate(expr)),
        (name) => this.inGlobalScope(() => this.constant(name)),
      );
    }
    this.library = library;
    this.libraryEnum = libraryEnum;
    this.libraryEnumerations = new Set(
      [...library.values()].flatMap((c) =>
        c.enumeration === true && c.type !== undefined ? [c.type] : [],
      ),
    );
    for (const block of ast.globalVarBlocks) {
      if (block.globalListName !== undefined) {
        this.globalListNames.add(block.globalListName.toUpperCase());
      }
      if (block.qualifiedOnly !== true) continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          this.hiddenInternalNames.add(name.toUpperCase());
        }
        for (const internal of Object.keys(decl.listRenames ?? {})) {
          this.hiddenInternalNames.add(internal.toUpperCase());
        }
      }
    }
    for (const [name, value] of Object.entries(supplied)) {
      this.globals.set(name.toUpperCase(), value);
      this.suppliedNames.add(name.toUpperCase());
    }
    this.addConstants(
      ast.globalVarBlocks,
      this.globals,
      this.suppliedNames,
      this.globalDecls,
    );

    // Named and inline enumerations, each with a stable internal key.
    const enums: CollectedEnum[] = [];
    const seenDefs = new Set<EnumDefinition>();
    for (const type of ast.types) {
      if (type.definition.kind !== "EnumDefinition") continue;
      seenDefs.add(type.definition);
      enums.push({
        key: type.name.toUpperCase(),
        name: type.name,
        named: true,
        qualifiedOnly: type.qualifiedOnly === true,
        def: type.definition,
      });
    }
    // `ALIAS.v` and `ALIAS#v`; a bare value is the enumeration's
    for (const type of ast.types) {
      let def = type.definition;
      const seen = new Set<string>();
      while (
        def.kind === "TypeReference" &&
        def.referenceKind === "none" &&
        def.arrayDimensions === undefined &&
        !seen.has(def.name.toUpperCase())
      ) {
        seen.add(def.name.toUpperCase());
        const base = typeNamed(ast, def.name.toUpperCase());
        if (base === undefined) {
          this.libraryAliases.set(type.name.toUpperCase(), {
            name: def.name.toUpperCase(),
            library: def.libraryQualified,
          });
          break;
        }
        def = base.definition;
      }
      if (seen.size === 0 || def.kind !== "EnumDefinition") continue;
      enums.push({
        key: type.name.toUpperCase(),
        name: type.name,
        named: true,
        qualifiedOnly: true,
        def,
      });
    }
    let inlineCount = 0;
    walkAST(ast, (node) => {
      this.noteStoredTypes(node);
      if (node.kind !== "TypeReference") return;
      const { inlineDefinition, elementEnum } = node as TypeReference;
      for (const def of [inlineDefinition, elementEnum]) {
        if (def?.kind !== "EnumDefinition" || seenDefs.has(def)) continue;
        seenDefs.add(def);
        enums.push({
          key: `__INLINE_ENUM_${inlineCount++}`,
          name: "",
          named: false,
          qualifiedOnly: false,
          def,
        });
      }
    });
    const listNames = new Set(
      ast.globalVarBlocks
        .filter((b) => b.enumWithName !== undefined)
        .flatMap((b) => b.declarations)
        .flatMap((d) => Object.values(d.listRenames ?? {}))
        .map((n) => n.toUpperCase()),
    );
    for (const entry of enums) {
      // An alias shares its enumeration's definition
      if (!this.enumDefKey.has(entry.def)) {
        this.enumDefKey.set(entry.def, entry.key);
      }
      this.noteStoredTypes(entry.def);
      if (entry.named) this.enumNames.add(entry.key);
      if (!entry.named || entry.qualifiedOnly) continue;
      for (const member of entry.def.members) {
        const upper = member.name.toUpperCase();
        const owners = this.enumMemberOwners.get(upper) ?? new Set<string>();
        owners.add(entry.key);
        // A list's variable has the name too: bare, it is neither
        if (listNames.has(upper)) owners.add("");
        this.enumMemberOwners.set(upper, owners);
      }
    }
    for (const entry of enums) {
      for (const member of entry.def.members) {
        const upper = member.name.toUpperCase();
        this.enumMemberExpr.set(`${entry.key}.${upper}`, member.value);
      }
    }

    // Values may name an enum declared later, another file's or another
    // member: compute until two passes agree. Each pass settles one
    // dependency level, so the members bound the depth.
    const members = enums.reduce((n, e) => n + e.def.members.length, 0);
    const limit = Math.min(1024, Math.max(16, members + 8));
    let changed = true;
    let unsettled: { name: string; span: Expression["sourceSpan"] } | undefined;
    for (let pass = 0; pass < limit && changed; pass++) {
      const nextValues = new Map<string, number>();
      const nextExact = new Map<string, bigint>();
      const nextFallback = new Map<string, number>();
      const nextKnown = new Set<string>();
      const bare = new Map<string, number | null>();
      const bareFallback = new Map<string, number | null>();
      const bareKnown = new Set<string>();
      changed = false;
      for (const entry of enums) {
        this.enumContextKey = entry.key;
        this.enumContext = new Map(
          entry.def.members.map((m) => [
            m.name.toUpperCase(),
            `${entry.key}.${m.name.toUpperCase()}`,
          ]),
        );
        let next = 0;
        let exactNext: bigint | undefined = 0n;
        let fallbackNext = 0;
        let prevKnown = true;
        const base = this.enumBase(entry.def);
        for (const member of entry.def.members) {
          const upper = member.name.toUpperCase();
          const key = `${entry.key}.${upper}`;
          let value = next;
          let fallback = fallbackNext;
          let known = false;
          let exact: bigint | undefined;
          if (member.value === undefined) {
            known = prevKnown;
            exact = exactNext;
            if (exact !== undefined) value = Number(exact);
            fallback = fallbackNext;
          } else {
            // A typed literal is a bit pattern (`SINT#16#FF` is -1), as `exact` reads it
            exact = this.stored(base, this.exact(member.value));
            const explicit = this.storedResult(
              base,
              this.evaluate(member.value),
            );
            if (exact !== undefined) {
              value = Number(exact);
              known = true;
            } else if ("value" in explicit) {
              value = explicit.value;
              known = true;
            }
            // Convergence check follows fallback values through constants.
            this.allowFallbackEnums = true;
            const fallbackExact = this.stored(base, this.exact(member.value));
            const fallbackExplicit = this.storedResult(
              base,
              this.evaluate(member.value),
            );
            this.allowFallbackEnums = false;
            if (
              fallbackExact !== undefined &&
              Number.isSafeInteger(Number(fallbackExact))
            ) {
              fallback = Number(fallbackExact);
            } else if ("value" in fallbackExplicit) {
              fallback = fallbackExplicit.value;
            }
          }
          next = value + 1;
          exactNext = exact === undefined ? undefined : exact + 1n;
          fallbackNext = fallback + 1;
          prevKnown = known;
          // A name written twice is refused; two values of one would never settle
          if (nextValues.has(key)) continue;
          if (known) nextKnown.add(key);
          nextValues.set(key, value);
          if (exact !== undefined && !Number.isSafeInteger(value)) {
            nextExact.set(key, exact);
          }
          nextFallback.set(key, fallback);
          if (this.enumFallback.get(key) !== fallback) {
            changed = true;
            if (member.value !== undefined) {
              unsettled = {
                name: entry.named ? entry.name : "inline enumeration",
                span: member.value.sourceSpan,
              };
            }
          }
          if (entry.named && !entry.qualifiedOnly) {
            const existing = bare.get(upper);
            if (existing !== undefined || listNames.has(upper)) {
              bare.set(upper, null);
            } else bare.set(upper, value);
            const existingFallback = bareFallback.get(upper);
            if (existingFallback !== undefined || listNames.has(upper)) {
              bareFallback.set(upper, null);
            } else bareFallback.set(upper, fallback);
            if (known) bareKnown.add(upper);
          }
        }
        this.enumContext = undefined;
        this.enumContextKey = undefined;
      }
      for (const [upper, value] of bare) {
        if (value === null) {
          bareKnown.delete(upper);
          continue;
        }
        const owners = this.enumMemberOwners.get(upper);
        if (owners?.size !== 1) {
          bareKnown.delete(upper);
          continue;
        }
        const only = [...owners][0]!;
        if (!nextKnown.has(`${only}.${upper}`)) bareKnown.delete(upper);
      }
      if (this.enumValues.size !== nextValues.size) changed = true;
      for (const [key, value] of nextValues) {
        if (
          this.enumValues.get(key) !== value ||
          this.enumExact.get(key) !== nextExact.get(key) ||
          this.enumKnown.has(key) !== nextKnown.has(key) ||
          this.enumFallback.get(key) !== nextFallback.get(key)
        ) {
          changed = true;
        }
      }
      for (const key of this.enumKnown) {
        if (!nextKnown.has(key)) changed = true;
      }
      if (this.bareMembers.size !== bare.size) changed = true;
      for (const [name, value] of bare) {
        if (this.bareMembers.get(name) !== value) changed = true;
        if (this.bareFallback.get(name) !== bareFallback.get(name)) {
          changed = true;
        }
      }
      for (const name of bareKnown) {
        if (!this.bareKnown.has(name)) changed = true;
      }
      for (const name of this.bareKnown) {
        if (!bareKnown.has(name)) changed = true;
      }
      this.enumValues.clear();
      for (const [key, value] of nextValues) this.enumValues.set(key, value);
      this.enumExact.clear();
      for (const [key, value] of nextExact) this.enumExact.set(key, value);
      this.enumFallback.clear();
      for (const [key, value] of nextFallback) {
        this.enumFallback.set(key, value);
      }
      this.enumKnown.clear();
      for (const key of nextKnown) this.enumKnown.add(key);
      this.bareMembers.clear();
      for (const [name, value] of bare) this.bareMembers.set(name, value);
      this.bareFallback.clear();
      for (const [name, value] of bareFallback) {
        this.bareFallback.set(name, value);
      }
      this.bareKnown.clear();
      for (const name of bareKnown) this.bareKnown.add(name);
    }
    this.detectEnumCycles(enums);
    if (
      this.enumUnsettled === undefined &&
      changed &&
      unsettled !== undefined
    ) {
      this.enumUnsettled = unsettled;
    }
  }

  /** The elementary base type written for `def` whose bit patterns are values (enum_bit_patterns). */
  private enumBase(def: EnumDefinition): string | undefined {
    if (!this.enumBitPatterns || def.baseType === undefined) return undefined;
    const base = canonicalElementaryName(
      baseTypeName(this.ast, def.baseType.name, this.libraries),
    );
    return base === "CHAR" || base === "WCHAR" ? undefined : base;
  }

  /** `value` as `base` stores it. */
  private stored<T extends bigint | undefined>(
    base: string | undefined,
    value: T,
  ): T | bigint {
    if (base === undefined || value === undefined) return value;
    return storedBitPattern(base, value) ?? value;
  }

  /** {@link stored} of a value read as a double. */
  private storedResult<T extends object>(
    base: string | undefined,
    result: T,
  ): T | { value: number } {
    if (
      base === undefined ||
      !("value" in result) ||
      !Number.isSafeInteger(result.value)
    ) {
      return result;
    }
    return { value: Number(this.stored(base, BigInt(result.value as number))) };
  }

  /** The low bits `def`'s base type keeps of a member's `value` past its range. */
  enumBitPattern(def: EnumDefinition, value: bigint): bigint | undefined {
    const base = this.enumBase(def);
    return base === undefined ? undefined : storedBitPattern(base, value);
  }

  /** Record a cycle among enum member values as the unsettled enumeration. */
  private detectEnumCycles(enums: readonly CollectedEnum[]): void {
    const graph = new Map<string, Set<string>>();
    for (const entry of enums) {
      const ownMembers = new Set(
        entry.def.members.map((m) => m.name.toUpperCase()),
      );
      for (const member of entry.def.members) {
        if (member.value === undefined) continue;
        const key = `${entry.key}.${member.name.toUpperCase()}`;
        const refs = new Set<string>();
        walkAST(member.value, (node) => {
          if (node.kind !== "VariableExpression") return;
          const v = node as VariableExpression;
          if (v.subscripts.length > 0 || v.isDereference) return;
          if (v.fieldAccess.length === 1) {
            const head = v.name.toUpperCase();
            if (this.enumNames.has(head)) {
              const target = `${head}.${v.fieldAccess[0]!.toUpperCase()}`;
              if (this.enumValues.has(target)) refs.add(target);
            }
            return;
          }
          if (v.fieldAccess.length > 0) return;
          const upper = v.name.toUpperCase();
          if (ownMembers.has(upper)) {
            refs.add(`${entry.key}.${upper}`);
            return;
          }
          const owners = this.enumMemberOwners.get(upper);
          if (owners?.size === 1) refs.add(`${[...owners][0]!}.${upper}`);
        });
        graph.set(key, refs);
      }
    }
    const color = new Map<string, number>();
    const path: string[] = [];
    let cycleKey: string | undefined;
    const visit = (key: string): void => {
      if (cycleKey !== undefined) return;
      color.set(key, 1);
      path.push(key);
      for (const next of graph.get(key) ?? []) {
        const state = color.get(next);
        if (state === 1) {
          cycleKey = next;
          const start = path.lastIndexOf(next);
          if (start >= 0)
            for (const member of path.slice(start)) this.cyclicKeys.add(member);
          return;
        }
        if (state === undefined) visit(next);
        if (cycleKey !== undefined) return;
      }
      path.pop();
      color.set(key, 2);
    };
    for (const key of graph.keys()) {
      if (color.has(key)) continue;
      visit(key);
      if (cycleKey !== undefined) break;
    }
    if (cycleKey === undefined) return;
    const dot = cycleKey.indexOf(".");
    const enumKey = cycleKey.slice(0, dot);
    const memberName = cycleKey.slice(dot + 1);
    const entry = enums.find((e) => e.key === enumKey);
    const member = entry?.def.members.find(
      (m) => m.name.toUpperCase() === memberName,
    );
    if (entry === undefined || member === undefined) return;
    const span = (member.value ?? member).sourceSpan;
    this.enumUnsettled = {
      name: entry.named ? entry.name : "inline enumeration",
      span,
    };
  }

  /** The internal key of an enumeration definition (inline included). */
  enumKeyFor(def: EnumDefinition): string | undefined {
    return this.enumDefKey.get(def);
  }

  /** Make the member names of `def` resolve to its own members; undefined clears. */
  setEnumContext(def: EnumDefinition | undefined): void {
    if (def === undefined) {
      this.enumContext = undefined;
      this.enumContextKey = undefined;
      return;
    }
    const key = this.enumDefKey.get(def);
    if (key === undefined) return;
    this.enumContextKey = key;
    this.enumContext = new Map(
      def.members.map((m) => [
        m.name.toUpperCase(),
        `${key}.${m.name.toUpperCase()}`,
      ]),
    );
  }

  /** The `TYPE.MEMBER` key of a member of `def`. */
  enumMemberKey(def: EnumDefinition, name: string): string | undefined {
    const key = this.enumDefKey.get(def);
    return key === undefined ? undefined : `${key}.${name.toUpperCase()}`;
  }

  /** The declared value expression of the `TYPE.MEMBER` key. */
  enumMemberExpression(key: string): Expression | undefined {
    return this.enumMemberExpr.get(key);
  }

  /** Update the known value of an enum member folded during checking. */
  recordEnumMember(def: EnumDefinition, name: string, exact: bigint): void {
    const key = this.enumDefKey.get(def);
    if (key === undefined) return;
    const upper = name.toUpperCase();
    const memberKey = `${key}.${upper}`;
    const value = Number(exact);
    this.enumValues.set(memberKey, value);
    if (Number.isSafeInteger(value)) this.enumExact.delete(memberKey);
    else this.enumExact.set(memberKey, exact);
    this.enumKnown.add(memberKey);
    const owners = this.enumMemberOwners.get(upper);
    if (owners?.size === 1 && owners.has(key)) {
      this.bareMembers.set(upper, value);
      this.bareKnown.add(upper);
    }
  }

  /** The known value of the member `key`, exact past 2^53. */
  private enumValue(key: string): { value: number; exact?: bigint } {
    const exact = this.enumExact.get(key);
    return {
      value: this.enumValues.get(key)!,
      ...(exact !== undefined ? { exact } : {}),
    };
  }

  /** The known value of the enumeration member `upper` named alone, exact past 2^53. */
  private bareValue(
    upper: string,
    value: number,
  ): { value: number; exact?: bigint } {
    const owners = this.enumMemberOwners.get(upper);
    const only = owners?.size === 1 ? [...owners][0] : undefined;
    const exact =
      only === undefined ? undefined : this.enumExact.get(`${only}.${upper}`);
    return { value, ...(exact !== undefined ? { exact } : {}) };
  }

  /**
   * How a variable expression names an enum member and whether it has a
   * known value; undefined when it is no enum member reference.
   */
  enumReference(v: VariableExpression):
    | {
        known: boolean;
        value?: number;
        cyclic?: boolean;
        own?: boolean;
        key?: string;
        library?: true;
      }
    | undefined {
    if (v.subscripts.length > 0 || v.isDereference) return undefined;
    if (v.fieldAccess.length === 1) {
      const head = v.name.toUpperCase();
      const key = `${head}.${v.fieldAccess[0]!.toUpperCase()}`;
      if (!this.enumNames.has(head)) {
        const value = this.libraryEnumMember(v);
        return value === undefined
          ? undefined
          : value === null
            ? { known: false, library: true }
            : { known: true, value: Number(value), library: true };
      }
      const own = head === this.enumContextKey;
      if (this.enumKnown.has(key)) {
        return { known: true, value: this.enumValues.get(key)!, own, key };
      }
      return {
        known: false,
        cyclic: this.cyclicKeys.has(key),
        own,
        key,
      };
    }
    if (v.fieldAccess.length > 0) return undefined;
    const upper = v.name.toUpperCase();
    const contextKey = this.enumContext?.get(upper);
    if (contextKey !== undefined) {
      return this.enumKnown.has(contextKey)
        ? {
            known: true,
            value: this.enumValues.get(contextKey)!,
            own: true,
            key: contextKey,
          }
        : {
            known: false,
            cyclic: this.cyclicKeys.has(contextKey),
            own: true,
            key: contextKey,
          };
    }
    if (this.bareMembers.has(upper)) {
      const owners = this.enumMemberOwners.get(upper);
      const only = owners?.size === 1 ? [...owners][0]! : undefined;
      const key = only === undefined ? undefined : `${only}.${upper}`;
      const cyclic =
        owners !== undefined &&
        [...owners].some((owner) => this.cyclicKeys.has(`${owner}.${upper}`));
      return this.bareKnown.has(upper)
        ? {
            known: true,
            value: this.bareMembers.get(upper) as number,
            ...(key !== undefined ? { key } : {}),
          }
        : {
            known: false,
            ...(cyclic ? { cyclic: true } : {}),
            ...(key !== undefined ? { key } : {}),
          };
    }
    if (!this.library.has(upper) && this.libraryEnum.has(upper)) {
      const value = this.libraryEnum.get(upper);
      return value !== undefined && value !== null
        ? { known: true, value: Number(value), library: true }
        : { known: false, library: true };
    }
    return undefined;
  }

  /**
   * Each name `blocks` declare: a constant's initial value (null without
   * one), else VARIABLE (it hides a constant of the same name). A VAR_EXTERNAL
   * variable names the global itself; `keep` are names a variable does not
   * replace.
   */
  private addConstants(
    blocks: readonly VarBlock[],
    into: Constants,
    keep: ReadonlySet<string> = new Set(),
    decls: Declared = new Map(),
    externals?: Map<string, ScopedDeclaration>,
    variables?: Set<string>,
  ): void {
    for (const block of blocks) {
      const external = block.blockType === "VAR_EXTERNAL";
      if (external && !block.isConstant) {
        for (const decl of block.declarations) {
          for (const name of decl.names) variables?.add(name.toUpperCase());
        }
        continue;
      }
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const upper = name.toUpperCase();
          const declared: Map<string, VarDeclaration> =
            this.variablesOf.get(into) ?? new Map<string, VarDeclaration>();
          declared.set(upper, decl);
          this.variablesOf.set(into, declared);
          if (external && decl.initialValue === undefined) {
            into.set(upper, this.externalConstant(upper) ?? null);
            const global = this.externalDeclaration(upper);
            if (global !== undefined) externals?.set(upper, global);
          } else if (block.isConstant) {
            into.set(upper, decl.initialValue ?? null);
            decls.set(upper, decl);
          } else if (!keep.has(upper)) {
            into.set(upper, VARIABLE);
            decls.set(upper, VARIABLE);
            variables?.add(upper);
          }
        }
      }
    }
  }

  /**
   * The global constant a `VAR_EXTERNAL CONSTANT` names: the file-level one,
   * else the one a single CONFIGURATION declares.
   */
  private externalDeclaration(upper: string): ScopedDeclaration | undefined {
    const file = this.globalDecls.get(upper);
    if (file !== undefined) {
      return file === VARIABLE ? undefined : { root: file, levels: [] };
    }
    if (this.globals.has(upper)) return undefined;
    const owners = this.configurationsOf(upper);
    if (owners.length !== 1) return undefined;
    const level = this.levelOf({ blocks: owners[0]!.varBlocks });
    const root = level.decls.get(upper);
    return root === undefined || root === VARIABLE
      ? undefined
      : { root, levels: [level] };
  }

  /** The CONFIGURATIONs that declare a constant `upper`. */
  private configurationsOf(upper: string): CompilationUnit["configurations"] {
    return this.ast.configurations.filter((c) =>
      c.varBlocks.some(
        (b) =>
          b.isConstant &&
          b.blockType !== "VAR_EXTERNAL" &&
          b.declarations.some((d) =>
            d.names.some((n) => n.toUpperCase() === upper),
          ),
      ),
    );
  }

  /** The value of the global constant a `VAR_EXTERNAL CONSTANT` names. */
  externalConstant(upper: string): number | undefined {
    const outer = this.locals;
    this.locals = [];
    let result: Evaluated | undefined;
    if (this.globals.has(upper)) {
      if (this.globals.get(upper) !== VARIABLE) result = this.constant(upper);
    } else {
      const found = this.externalDeclaration(upper);
      if (found !== undefined) {
        this.locals = found.levels;
        result = this.constant(upper);
      } else if (this.configurationsOf(upper).length === 0) {
        result = this.libraryConstant(upper, false);
      }
    }
    this.locals = outer;
    return result !== undefined && "value" in result ? result.value : undefined;
  }

  /** Use the names of `scope` until the next call. */
  enter(scope: Scope): void {
    this.locals = scope.map((level) => this.levelOf(level));
  }

  /** The tables of one declaration level. */
  private levelOf(level: ScopeLevel): LocalLevel {
    if (level.members !== undefined) {
      const library = new Map<string, RecordedConstant>();
      const constants: Constants = new Map();
      for (const [name, member] of level.members) {
        constants.set(
          name,
          member === VARIABLE ? VARIABLE : (member.value ?? null),
        );
        if (member !== VARIABLE) library.set(name, member);
      }
      return { constants, decls: new Map(), library };
    }
    const externals = new Map<string, ScopedDeclaration>();
    const variables = new Set<string>();
    const local: LocalLevel = {
      constants: new Map(),
      decls: new Map(),
      externals,
      variables,
    };
    this.addConstants(
      level.blocks,
      local.constants,
      new Set(),
      local.decls,
      externals,
      variables,
    );
    return local;
  }

  /** Whether `name` is declared in the levels `enter` set. */
  namesLocal(name: string): boolean {
    const upper = name.toUpperCase();
    return this.locals.some((level) => level.constants.has(upper));
  }

  /** Whether a variable of `name` is declared in the levels `enter` set, VAR_EXTERNAL included. */
  namesLocalVariable(name: string): boolean {
    const upper = name.toUpperCase();
    return this.locals.some((level) => level.variables?.has(upper) === true);
  }

  /** Whether `name` is a caller-supplied constant. */
  namesSupplied(name: string): boolean {
    return this.suppliedNames.has(name.toUpperCase());
  }

  /** The value of the caller-supplied constant `name`. */
  suppliedValue(name: string): number | undefined {
    const value = this.globals.get(name.toUpperCase());
    return this.namesSupplied(name) && typeof value === "number"
      ? value
      : undefined;
  }

  /** Whether a library declares a constant `name`, and whether several do. */
  libraryConstantKind(name: string): "none" | "single" | "shared" {
    const entry = this.library.get(name.toUpperCase());
    if (entry === undefined) return "none";
    return entry.shared ? "shared" : "single";
  }

  /** Whether `name` is the name of a global variable list of the unit. */
  namesGlobalList(name: string): boolean {
    return this.globalListNames.has(name.toUpperCase());
  }

  /** Whether `name` is the internal symbol of a qualified-only global. */
  isQualifiedOnlyInternal(name: string): boolean {
    return this.hiddenInternalNames.has(name.toUpperCase());
  }

  /** Whether `name` is a bare value of an enumeration of the sources or libraries. */
  namesEnumValue(name: string): boolean {
    const upper = name.toUpperCase();
    return this.bareMembers.has(upper) || this.libraryEnum.has(upper);
  }

  /** Whether a variable of `name` is in scope (a local or a file-level global), hiding constants. */
  namesVariable(name: string): boolean {
    const upper = name.toUpperCase();
    return (
      this.locals.some((level) => level.constants.get(upper) === VARIABLE) ||
      this.globals.get(upper) === VARIABLE
    );
  }

  /** Whether the sources declare a file-level global `name`, constant or not, the caller supplies no value for. */
  namesSourceGlobal(name: string): boolean {
    const upper = name.toUpperCase();
    return this.globalDecls.has(upper) && !this.suppliedNames.has(upper);
  }

  /** Constants of the sources a variable hid where they were taken, since the last call. */
  takeHidden(): string[] {
    const names = [...this.hidden];
    this.hidden.clear();
    return names;
  }

  private readonly hidden = new Set<string>();

  /** `result` as the integer type `decl` declares holds it: `INT := 16#FFFF` is -1. */
  private asDeclared(
    result: Evaluated,
    decl: VarDeclaration | typeof VARIABLE | undefined,
  ): Evaluated {
    if (
      !("value" in result) ||
      !Number.isSafeInteger(result.value) ||
      decl === undefined ||
      decl === VARIABLE ||
      decl.type.arrayDimensions !== undefined ||
      (decl.type.referenceKind ?? "none") !== "none"
    ) {
      return result;
    }
    const range = valueRange(
      baseTypeName(this.ast, decl.type.name, this.libraries),
    );
    const value = BigInt(result.value);
    if (range === undefined || (value >= range.min && value <= range.max)) {
      return result;
    }
    const span = range.max - range.min + 1n;
    const wrapped = (((value - range.min) % span) + span) % span;
    return { ...result, value: Number(wrapped + range.min) };
  }

  /**
   * The value of the constant `name` names. `scope`: "global" (`LIST.K`)
   * takes the sources' own globals before the POU's names and no library's,
   * "dotted" (`.K`) never the POU's, "library" is a namespace-qualified
   * library name.
   */
  private constant(
    name: string,
    scope: "any" | "global" | "dotted" | "library" = "any",
    allowHidden = false,
  ): Evaluated {
    const upper = name.toUpperCase();
    if (scope === "library") return this.libraryConstant(upper, true);
    // An enumeration's own member names win over same-named globals.
    const contextKey =
      scope === "global" || scope === "dotted"
        ? undefined
        : this.enumContext?.get(upper);
    if (contextKey !== undefined) {
      if (this.enumKnown.has(contextKey)) {
        return this.enumValue(contextKey);
      }
      if (this.allowFallbackEnums && this.enumFallback.has(contextKey)) {
        return { value: this.enumFallback.get(contextKey)! };
      }
      return { unknown: upper };
    }
    // Each table with the levels its initial values are read in
    const locals = this.locals
      .map((level, i) => ({
        table: level.constants,
        levels: this.locals.slice(0, i + 1),
      }))
      .reverse();
    const globals = {
      table: this.globals,
      levels: [] as readonly LocalLevel[],
    };
    // A variable hides the constants of its name; a constant of the
    // sources it hides is still taken (as before), and reported
    let hidden = false;
    for (const { table, levels } of scope === "global"
      ? [globals, ...locals]
      : scope === "dotted"
        ? [globals]
        : [...locals, globals]) {
      if (
        !allowHidden &&
        table === this.globals &&
        this.hiddenInternalNames.has(upper)
      ) {
        continue;
      }
      const entry = table.get(upper);
      if (entry === undefined) continue;
      if (entry === VARIABLE) {
        hidden = true;
        continue;
      }
      let result: Evaluated;
      if (typeof entry === "number") result = { value: entry };
      else if (entry === null) {
        const library = levels[levels.length - 1]?.library?.get(upper);
        if (library === undefined) return { unknown: upper };
        return (
          recordedInteger(library) ?? {
            unknown: upper,
            ...(library.constantValue === undefined
              ? { libraryMember: true as const }
              : {}),
          }
        );
      } else if (this.evaluating.has(entry)) {
        return { unknown: upper };
      } else {
        this.evaluating.add(entry);
        const outer = this.locals;
        this.locals = levels;
        result = this.asDeclared(
          this.evaluate(entry),
          table === this.globals
            ? this.globalDecls.get(upper)
            : levels[levels.length - 1]?.decls.get(upper),
        );
        this.locals = outer;
        this.evaluating.delete(entry);
        if ("value" in result && !this.allowFallbackEnums) {
          table.set(upper, result.value);
        }
      }
      if (!("value" in result)) return { unknown: upper };
      if (hidden) this.hidden.add(upper);
      return result;
    }
    // A library constant without a usable value leaves the name as before;
    // a value of an enumeration of the sources is not a library's name
    const library =
      scope !== "global" && !hidden && !this.bareMembers.has(upper)
        ? this.libraryConstant(upper, false)
        : undefined;
    if (library !== undefined && "value" in library) return library;
    if (
      scope !== "global" &&
      !hidden &&
      !this.bareMembers.has(upper) &&
      !this.library.has(upper) &&
      this.libraryEnum.has(upper)
    ) {
      const value = this.libraryEnum.get(upper);
      return value !== undefined && value !== null
        ? recordedValue(value)
        : { unknown: upper };
    }
    const member = this.bareMembers.get(upper);
    if (typeof member === "number") {
      if (this.bareKnown.has(upper)) return this.bareValue(upper, member);
      if (this.allowFallbackEnums) {
        const fallback = this.bareFallback.get(upper);
        if (typeof fallback === "number") return { value: fallback };
      }
    }
    return library ?? { unknown: upper };
  }

  /**
   * A library constant's recorded value. A bare name several libraries
   * declare is the first one's (`shared` when only another records a value).
   */
  private libraryConstant(upper: string, qualified: boolean): Evaluated {
    const entry = this.library.get(upper);
    if (entry === undefined) return { unknown: upper };
    const result = recordedInteger(entry);
    if (result === undefined) {
      return entry.shared && entry.recorded && !qualified
        ? { unknown: upper, shared: true }
        : { unknown: upper };
    }
    this.usedLibrary = true;
    return result;
  }

  /** Set when an evaluation took a library constant's value. */
  usedLibrary = false;

  /**
   * What a list's own declarations name bare (`ownList`, set by markOwnNames);
   * undefined for a name that is none of its qualified-only variables.
   */
  private ownConstant(
    name: string,
    ownList: string | undefined,
  ): Evaluated | undefined {
    if (ownList === undefined) return undefined;
    const internal = listQualifiedName(ownList, name);
    const entry = this.globals.get(internal);
    if (entry === undefined) return undefined;
    const upper = name.toUpperCase();
    if (entry === VARIABLE) {
      // A variable hides the constants of its name, not an enumeration value
      const member = this.bareMembers.get(upper);
      return typeof member === "number" && this.bareKnown.has(upper)
        ? this.bareValue(upper, member)
        : { unknown: upper };
    }
    const result = this.constant(internal, "global", true);
    return "value" in result ? result : { ...result, unknown: upper };
  }

  /** The value of `LA_E.V0`, a library's enumeration value; null when it records none, undefined for any other name. */
  private libraryEnumMember(
    v: VariableExpression,
  ): LibraryEnumValue | null | undefined {
    const head = v.name.toUpperCase();
    if (
      v.fieldAccess.length !== 1 ||
      this.enumNames.has(head) ||
      this.globalListNames.has(head) ||
      (v.globalDot === undefined && this.namesVariable(head))
    ) {
      return undefined;
    }
    const { name, library } = this.libraryAliases.get(head) ?? {
      name: head,
      library: v.libraryQualified,
    };
    const value = `${name}.${v.fieldAccess[0]!.toUpperCase()}`;
    const own =
      library === undefined
        ? undefined
        : this.libraryEnum.get(`${library.toUpperCase()}:${value}`);
    return own ?? this.libraryEnum.get(value);
  }

  /** The value of `v` where it is a name its own list declares; undefined for any other. */
  ownValue(v: VariableExpression): Evaluated | undefined {
    const upper = v.name.toUpperCase();
    // An enumeration's own member names win over its list's
    if (this.enumContext?.has(upper) === true) return undefined;
    const own = this.ownConstant(v.name, v.ownList);
    if (own === undefined || v.fieldAccess.length === 0) return own;
    return this.enumNames.has(upper)
      ? undefined
      : { unknown: `${upper}.${(v.fieldAccess[0] ?? "").toUpperCase()}` };
  }

  /** Whether `name` is one `ownList` declares. */
  isOwnName(name: string, ownList: string | undefined): boolean {
    return this.ownConstant(name, ownList) !== undefined;
  }

  /**
   * The value of a STRING length written as a constant's name, when it names
   * an ST constant in scope; undefined for a caller-supplied constant (the
   * C++ names it) or anything else.
   */
  stringLength(name: string, ownList?: string): number | undefined {
    if (name.startsWith(".")) {
      const global = this.constant(name.slice(1), "dotted");
      return "value" in global ? global.value : undefined;
    }
    const upper = name.toUpperCase();
    const own = this.ownConstant(name, ownList);
    if (own !== undefined) return "value" in own ? own.value : undefined;
    const local = this.namesLocal(upper);
    if (!local && this.suppliedNames.has(upper)) return undefined;
    if (!local && !this.globals.has(upper) && !this.library.has(upper)) {
      return undefined;
    }
    const result = this.constant(upper);
    return "value" in result ? result.value : undefined;
  }

  /**
   * The exact value of `expr`, as `evaluate` reads it but in integers of any
   * size, for a value past 2^53 that a double cannot hold. Undefined when a
   * part has no exact value: a recorded (double) value past 2^53, a typed
   * literal or a constant outside its type, or a part `evaluate` refuses.
   */
  exact(expr: Expression, depth = 0): bigint | undefined {
    if (depth > 32) return undefined;
    switch (expr.kind) {
      case "LiteralExpression": {
        if (expr.literalType !== "INT") return undefined;
        const value = exactIntegerValue(expr);
        if (value === undefined || expr.typePrefix === undefined) return value;
        const range = valueRange(expr.typePrefix);
        return range !== undefined && value >= range.min && value <= range.max
          ? value
          : undefined;
      }
      case "ParenthesizedExpression":
        return this.exact(expr.expression, depth + 1);
      case "UnaryExpression": {
        const operand = this.exact(expr.operand, depth + 1);
        if (operand === undefined) return undefined;
        if (expr.operator === "-" || expr.operator === "NOT") {
          return this.signed(expr, operand);
        }
        return expr.operator === "+" ? operand : undefined;
      }
      case "BinaryExpression": {
        const chain = leftChain(expr);
        let l = this.exact(chain[0]!.left, depth + 1);
        for (const { operator, right } of chain) {
          const r = this.exact(right, depth + 1);
          if (l === undefined || r === undefined) return undefined;
          l = foldExact(operator, l, r);
        }
        return l;
      }
      case "FunctionCallExpression": {
        const size = this.sizeofType(expr);
        if (size !== undefined) return BigInt(size);
        const standard = this.standardCall(expr);
        if (standard !== undefined) {
          const args: bigint[] = [];
          for (const arg of standard.args) {
            const value = this.exact(arg, depth + 1);
            if (value === undefined) return undefined;
            args.push(value);
          }
          return standard.fold(args);
        }
        const bits = this.bitCopy(expr);
        if (bits !== undefined) return this.copiedBits(bits, depth);
        const conv = this.conversionCall(expr);
        if (conv === undefined) return this.truncated(expr);
        const value =
          this.heldInReal(conv.arg, this.exact(conv.arg, depth + 1)) ??
          this.rounded(conv.arg, conv.target, conv.lreal || undefined);
        return value === undefined
          ? undefined
          : this.convertExact(value, conv.target);
      }
      case "VariableExpression": {
        const element = this.exactElement(expr, depth);
        if (element !== undefined) return element;
        if (this.constantElement(expr) !== undefined) return undefined;
        if (expr.subscripts.length > 0 || expr.isDereference) return undefined;
        if (expr.libraryQualified !== undefined)
          return safe(this.evaluate(expr));
        const own = this.ownValue(expr);
        if (own !== undefined) {
          if (!("value" in own)) return undefined;
          const internal = listQualifiedName(expr.ownList ?? "", expr.name);
          return this.globals.get(internal) === VARIABLE
            ? safe(own)
            : this.exactConstant(internal, depth, "global", true);
        }
        if (expr.fieldAccess.length === 0) {
          return this.exactConstant(
            expr.name.toUpperCase(),
            depth,
            expr.globalDot === undefined ? "any" : "dotted",
          );
        }
        if (
          expr.fieldAccess.length === 1 &&
          !this.enumNames.has(expr.name.toUpperCase()) &&
          this.libraryEnumMember(expr) === undefined &&
          (expr.globalDot !== undefined || !this.namesVariable(expr.name))
        ) {
          // `LIST.K`: a constant of a global variable list, global scope
          const head = expr.name.toUpperCase();
          const member = expr.fieldAccess[0]!.toUpperCase();
          if (this.globalListNames.has(head)) {
            if (!this.namedGlobalLists) return undefined;
            const internal = `${head}__${member}`;
            if (this.globals.has(internal)) {
              return this.exactConstant(internal, depth, "global", true);
            }
          }
          return this.exactConstant(member, depth, "global");
        }
        return safe(this.evaluate(expr));
      }
      default:
        return undefined;
    }
  }

  /** The exact value of the constant `upper` names, as `constant` finds it. */
  private exactConstant(
    upper: string,
    depth: number,
    scope: "any" | "global" | "dotted" = "any",
    allowHidden = false,
  ): bigint | undefined {
    const contextKey =
      scope === "any" ? this.enumContext?.get(upper) : undefined;
    if (contextKey !== undefined) {
      if (this.enumKnown.has(contextKey)) {
        return safe(this.enumValue(contextKey));
      }
      if (this.allowFallbackEnums && this.enumFallback.has(contextKey)) {
        return BigInt(this.enumFallback.get(contextKey)!);
      }
      return undefined;
    }
    const tables: Array<{
      decls: Declared;
      constants: Constants;
      levels: readonly LocalLevel[];
      externals?: ReadonlyMap<string, ScopedDeclaration>;
    }> =
      scope !== "any"
        ? []
        : this.locals
            .map((level, i) => ({
              ...level,
              levels: this.locals.slice(0, i + 1),
            }))
            .reverse();
    tables.push({
      decls: this.globalDecls,
      constants: this.globals,
      levels: [],
    });
    for (const { decls, constants, levels, externals } of tables) {
      if (
        !allowHidden &&
        decls === this.globalDecls &&
        this.hiddenInternalNames.has(upper)
      ) {
        continue;
      }
      const decl = decls.get(upper);
      if (decl === VARIABLE) continue;
      if (decl === undefined) {
        // A library base's constant or an external one: its recorded value
        const entry = constants.get(upper);
        if (entry === undefined || entry === VARIABLE) continue;
        // A VAR_EXTERNAL CONSTANT names a global's declaration, read in its scope
        const global = externals?.get(upper);
        if (global !== undefined) {
          const value = this.exactDeclaration(
            global.root,
            global.levels,
            depth,
          );
          if (value !== undefined) return value;
        }
        break;
      }
      return this.exactDeclaration(decl, levels, depth);
    }
    // A supplied, library or enumeration value: the double recorded for it
    return safe(this.constant(upper, scope, allowHidden));
  }

  /** The exact value of `decl`'s initializer, read in `levels`. */
  private exactDeclaration(
    decl: VarDeclaration,
    levels: readonly LocalLevel[],
    depth: number,
  ): bigint | undefined {
    const initial = decl.initialValue;
    if (initial === undefined || this.evaluating.has(initial)) {
      return undefined;
    }
    this.evaluating.add(initial);
    const outer = this.locals;
    this.locals = levels;
    const value = this.exact(initial, depth + 1);
    this.locals = outer;
    this.evaluating.delete(initial);
    // A value its own type does not hold wraps: no exact value
    const range = valueRange(decl.type.name.toUpperCase());
    if (
      value === undefined ||
      (range !== undefined && (value < range.min || value > range.max))
    ) {
      return undefined;
    }
    return this.heldInType(decl.type.name, value);
  }

  /**
   * What an archive records for constant `decl`, read in the entered levels:
   * its integer value, else a literal or its parts' values.
   */
  record(decl: VarDeclaration): RecordedConstant | undefined {
    const initial = decl.initialValue;
    if (initial === undefined) return undefined;
    const result = this.evaluate(initial);
    // A typed literal is exact (`SINT#16#FF` is -1); the double path reads its digits
    const exact = this.exact(initial);
    const value =
      exact !== undefined && Number.isSafeInteger(Number(exact))
        ? Number(exact)
        : "value" in result
          ? result.value
          : undefined;
    if (value !== undefined && Number.isSafeInteger(value)) {
      return holdsValue(this.ast, decl.type.name, value, this.libraries)
        ? { value }
        : undefined;
    }
    const constantValue = this.recordParts(decl);
    return constantValue === undefined ? undefined : { constantValue };
  }

  /** The value of `decl` as a literal or, for an ARRAY or STRUCT, by its parts. */
  private recordParts(decl: VarDeclaration): LibraryConstantValue | undefined {
    const levels = this.locals;
    const lookup = this.elementLookup();
    let left = RECORDED_PARTS;
    const partAt = (
      type: TypeReference,
      steps: readonly AccessStep[],
    ): LibraryConstantValue | undefined => {
      if ((type.referenceKind ?? "none") !== "none" || --left < 0) {
        return undefined;
      }
      const array = lookup.array(type);
      if (array !== undefined) {
        const { bounds, element } = array;
        const count = bounds.reduce(
          (n, [low, high]) => n * (high - low + 1n),
          1n,
        );
        if (count > BigInt(left)) {
          left = -1;
          return undefined;
        }
        const elements: Array<LibraryConstantValue | null> = [];
        for (let i = 0n; i < count; i++) {
          const indices: Expression[] = [];
          let rest = i;
          for (const [low, high] of [...bounds].reverse()) {
            const size = high - low + 1n;
            indices.unshift(
              exactLiteral(decl.initialValue!, low + (rest % size)),
            );
            rest /= size;
          }
          elements.push(
            partAt(element, [...steps, { kind: "subscript", indices }]) ?? null,
          );
        }
        const last = JSON.stringify(elements.at(-1));
        while (
          elements.length > 1 &&
          JSON.stringify(elements.at(-2)) === last
        ) {
          elements.pop();
        }
        return elements.length === 1 && elements[0] === null
          ? undefined
          : {
              bounds: bounds.map(([low, high]) => [Number(low), Number(high)]),
              elements,
            };
      }
      const names = this.memberNames(type.name);
      if (names === undefined)
        return this.recordLeaf(decl, levels, type, steps);
      const members: Record<string, LibraryConstantValue> = {};
      for (const name of names) {
        const member = lookup.member(type, name);
        const value =
          member && partAt(member.type, [...steps, { kind: "field", name }]);
        if (value !== undefined) members[name.toUpperCase()] = value;
      }
      return Object.keys(members).length === 0 ? undefined : { members };
    };
    const value = partAt(decl.type, []);
    return left < 0 ? undefined : value;
  }

  /** The typed literal of the part of `decl` at `steps`; undefined where its value or type is no integer or BOOL. */
  private recordLeaf(
    decl: VarDeclaration,
    levels: readonly LocalLevel[],
    type: TypeReference,
    steps: readonly AccessStep[],
  ): string | undefined {
    const base = this.baseType(type.name);
    const def = typeNamed(this.ast, base)?.definition;
    const library =
      def === undefined ? libraryTypeEntry(base, this.libraries) : undefined;
    const number =
      def?.kind === "EnumDefinition"
        ? this.baseType(def.baseType?.name ?? "INT")
        : library?.kind === "enum"
          ? this.baseType(library.baseType ?? "INT")
          : base;
    const range = valueRange(number);
    if (base !== "BOOL" && range === undefined) return undefined;
    const read = (value: Expression): bigint | undefined =>
      base === "BOOL" ? this.truth(value) : this.exact(value);
    const path: VariableExpression = {
      kind: "VariableExpression",
      sourceSpan: decl.sourceSpan,
      name: decl.names[0]!,
      subscripts: steps.flatMap((s) =>
        s.kind === "subscript" ? s.indices : [],
      ),
      fieldAccess: steps.flatMap((s) => (s.kind === "field" ? [s.name] : [])),
      isDereference: false,
      accessChain: [...steps],
    };
    const value =
      steps.length === 0
        ? read(decl.initialValue!)
        : this.readPath(
            { root: decl, levels, path },
            read,
            base === "BOOL" ? "BOOL" : "number",
          );
    if (value === undefined) return undefined;
    if (range === undefined) return `BOOL#${value === 1n ? "TRUE" : "FALSE"}`;
    return value < range.min || value > range.max
      ? undefined
      : `${number}#${value}`;
  }

  /** The members of STRUCT `name`, its bases' and those of an alias included; undefined for another type. */
  private memberNames(name: string): string[] | undefined {
    const names: string[] = [];
    let upper = name.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      const type = typeNamed(this.ast, upper);
      if (type === undefined) {
        const of = libraryTypeEntry(upper, this.libraries);
        if (of?.kind === "alias" && of.baseType !== undefined) {
          upper = of.baseType.toUpperCase();
          continue;
        }
        if (of?.kind !== "struct") break;
        return [...names, ...(of.fields ?? []).map((f) => f.name)];
      }
      const def = type.definition;
      if (def.kind === "TypeReference") upper = def.name.toUpperCase();
      else if (def.kind === "StructDefinition" && def.isUnion !== true) {
        names.push(...def.fields.flatMap((f) => f.names));
        if (type.extends === undefined) return names;
        upper = type.extends.name.toUpperCase();
      } else return undefined;
    }
    return names.length === 0 ? undefined : names;
  }

  /** Set the POU whose methods may shadow a standard conversion name. */
  setOwner(name: string | undefined): void {
    this.owner = name;
  }

  /** Whether `owner` (or a base) declares a METHOD or ACTION of `name`. */
  private ownerHasMember(owner: string, name: string): boolean {
    let current: string | undefined = owner.toUpperCase();
    const seen = new Set<string>();
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      if (seen.has(current)) return false;
      seen.add(current);
      const ownerName: string = current;
      const fb = blockNamed(this.ast, ownerName);
      const prog = declarationNamed(this.ast.programs, ownerName);
      const pou = fb ?? prog;
      if (pou === undefined) return false;
      if (declarationNamed(pou.methods, name) !== undefined) return true;
      if (declarationNamed(pou.actions, name) !== undefined) {
        return true;
      }
      current = fb?.extends?.toUpperCase();
    }
    return false;
  }

  /** Whether a library FUNCTION of `name` takes one integer-compatible input. */
  private libraryShadowsConversion(name: string): boolean {
    const overloads = this.libraryFunctions.get(name);
    if (overloads === undefined) return false;
    const integerAny = new Set([
      "ANY",
      "ANY_NUM",
      "ANY_INT",
      "ANY_BIT",
      "ANY_ELEMENTARY",
    ]);
    return overloads.some((params) => {
      if (params.length !== 1 || params[0]!.direction !== "input") {
        return false;
      }
      const type = params[0]!.type.toUpperCase();
      return INTEGER_CONVERSION_TYPES.has(type) || integerAny.has(type);
    });
  }

  /**
   * The value of `KA[1]`, `KS.m` or `LIST.KA[1].m`, a member or element of a
   * constant of the sources; undefined where `expr` names no such one.
   */
  private constantElement(expr: VariableExpression): Evaluated | undefined {
    return this.readElement(expr, (value, type) => {
      const read = this.evaluate(value);
      const whole = "value" in read ? safe(read) : undefined;
      const result =
        whole === undefined
          ? read
          : { value: Number(this.storedIn(type, value, whole)) };
      return "value" in result &&
        !holdsValue(this.ast, type, result.value, this.libraries)
        ? undefined
        : result;
    });
  }

  /** {@link constantElement} as an exact integer. */
  private exactElement(
    expr: VariableExpression,
    depth: number,
  ): bigint | undefined {
    return this.readElement(expr, (initial, type) => {
      const read = this.exact(initial, depth + 1);
      const value =
        read === undefined ? undefined : this.storedIn(type, initial, read);
      const range = valueRange(this.baseType(type));
      return value !== undefined &&
        range !== undefined &&
        (value < range.min || value > range.max)
        ? undefined
        : value;
    });
  }

  /** What `read` gives for the value `expr` ends at, in the scope it is written in, and its type. */
  private readElement<T>(
    expr: VariableExpression,
    read: (value: Expression, type: string) => T | undefined,
    of: "number" | "BOOL" = "number",
  ): T | undefined {
    if (
      expr.isDereference ||
      (expr.fieldAccess.length === 0 && expr.subscripts.length === 0)
    ) {
      return undefined;
    }
    const found =
      expr.libraryQualified === undefined ? this.constantRoot(expr) : undefined;
    if (found === undefined) {
      const recorded = this.recordedLeaf(expr);
      if (
        recorded === undefined ||
        (recorded.type === "BOOL") !== (of === "BOOL")
      )
        return undefined;
      this.usedLibrary = true;
      return read(recordedExpression(expr, recorded), recorded.type);
    }
    if (found.path.fieldAccess.length + found.path.subscripts.length === 0) {
      return undefined;
    }
    return this.readPath(found, read, of);
  }

  /** The type and value an archive records where `expr` ends at, a constant of a library or a part of one. */
  private recordedLeaf(
    expr: VariableExpression,
  ): { type: string; value: bigint } | undefined {
    if (expr.isDereference) return undefined;
    let at = this.recordedConstant(expr)?.constantValue;
    for (const step of accessSteps(expr)) {
      if (at === undefined || typeof at === "string") return undefined;
      if (step.kind === "field" && "members" in at) {
        at = at.members[step.name.toUpperCase()];
      } else if (step.kind === "subscript" && "elements" in at) {
        const { bounds, elements } = at;
        if (step.indices.length !== bounds.length) return undefined;
        let place = 0n;
        for (const [i, index] of step.indices.entries()) {
          const n = this.exact(index);
          const [low, high] = bounds[i]!;
          if (n === undefined || n < low || n > high) return undefined;
          place = place * BigInt(high - low + 1) + n - BigInt(low);
        }
        const last = elements.length - 1;
        at = elements[Math.min(Number(place), last)] ?? undefined;
      } else return undefined;
    }
    return typeof at === "string" ? recordedLiteral(at) : undefined;
  }

  /** The library constant `expr` starts at, as `constant` finds a bare name. */
  private recordedConstant(
    expr: VariableExpression,
  ): RecordedConstant | undefined {
    const head = expr.name.toUpperCase();
    if (expr.libraryQualified === undefined) {
      if (expr.globalDot === undefined) {
        const level = [...this.locals]
          .reverse()
          .find((l) => l.constants.has(head));
        if (level !== undefined) return level.library?.get(head);
        if (this.enumContext?.has(head) === true) return undefined;
      }
      if (
        this.isOwnName(expr.name, expr.ownList) ||
        (this.globals.has(head) && !this.hiddenInternalNames.has(head)) ||
        this.globalListNames.has(head) ||
        this.enumNames.has(head) ||
        this.bareMembers.has(head)
      ) {
        return undefined;
      }
    }
    return this.library.get(head);
  }

  /** What `read` gives for the value the path of a constant of the sources ends at. */
  private readPath<T>(
    { root, levels, path }: ScopedPath,
    read: (value: Expression, type: string) => T | undefined,
    of: "number" | "BOOL" = "number",
  ): T | undefined {
    const at = constantPathInitializer(path, root, this.elementLookup());
    if (at === undefined) {
      const copied = copiedPath(path, root, (index) => {
        const value = this.exact(index);
        return value === undefined ? undefined : exactLiteral(index, value);
      });
      if (copied === undefined || this.evaluating.has(copied.of)) {
        return undefined;
      }
      this.evaluating.add(copied.of);
      const outer = this.locals;
      this.locals = levels;
      try {
        return this.readElement(copied.path, read, of);
      } finally {
        this.locals = outer;
        this.evaluating.delete(copied.of);
      }
    }
    if (this.evaluating.has(at.value)) return undefined;
    const base = this.baseType(at.type.name);
    if (of === "BOOL" ? base !== "BOOL" : /^(BOOL|L?REAL)$/.test(base)) {
      return undefined;
    }
    this.evaluating.add(at.value);
    const outer = this.locals;
    // A TYPE's default names no constant of the POU
    this.locals = at.typeDefault ? [] : levels;
    try {
      return read(at.value, at.type.name);
    } finally {
      this.locals = outer;
      this.evaluating.delete(at.value);
    }
  }

  /** The constant a path starts at, the levels its value is read in and the path without a list's name. */
  private constantRoot(expr: VariableExpression): ScopedPath | undefined {
    const head = expr.name.toUpperCase();
    const global = (
      name: string,
      path = expr,
    ): ReturnType<BoundResolver["constantRoot"]> => {
      const root = this.globalDecls.get(name);
      return root === undefined || root === VARIABLE
        ? undefined
        : { root, levels: [], path };
    };
    if (expr.ownList !== undefined) {
      const own = global(listQualifiedName(expr.ownList, expr.name));
      if (own !== undefined) return own;
    }
    if (expr.globalDot === undefined) {
      for (let i = this.locals.length - 1; i >= 0; i--) {
        const root = this.locals[i]!.decls.get(head);
        if (root === undefined) {
          const external = this.locals[i]!.externals?.get(head);
          if (external !== undefined) return { ...external, path: expr };
          if (this.locals[i]!.constants.has(head)) return undefined;
          continue;
        }
        return root === VARIABLE
          ? undefined
          : { root, levels: this.locals.slice(0, i + 1), path: expr };
      }
    }
    if (!this.hiddenInternalNames.has(head)) {
      if (this.globalDecls.has(head)) return global(head);
    }
    const member = expr.fieldAccess[0]?.toUpperCase();
    if (
      member === undefined ||
      !this.namedGlobalLists ||
      !this.globalListNames.has(head) ||
      this.enumNames.has(head) ||
      (expr.subscripts.length > 0 && expr.accessChain === undefined)
    ) {
      return undefined;
    }
    const { accessChain, ...rest } = expr;
    const internal = listQualifiedName(head, member);
    return global(this.globalDecls.has(internal) ? internal : member, {
      ...rest,
      name: member,
      fieldAccess: expr.fieldAccess.slice(1),
      ...(accessChain !== undefined
        ? { accessChain: accessChain.slice(1) }
        : {}),
    });
  }

  private baseType(name: string): string {
    return baseTypeName(this.ast, name, this.libraries);
  }

  private elements: ConstantLookup | undefined;

  /** How the constants' types are read, with the bounds and indices this resolver folds. */
  private elementLookup(): ConstantLookup {
    const lookup = constantLookupOf(
      this.ast,
      { dependencies: this.libraries },
      (value) => value,
    );
    this.elements ??= {
      ...lookup,
      index: (index): bigint | undefined => this.exact(index),
      array: (type): ReturnType<ConstantLookup["array"]> => {
        const element = arrayElementType(type, this.ast);
        const bounds = this.boundsOf(type);
        // An ARRAY type of a library has its bounds in the archive
        return element === undefined || bounds === undefined
          ? lookup.array(type)
          : { bounds, element };
      },
    };
    return this.elements;
  }

  /** The bounds of ARRAY `type`, through aliases; undefined where one is not known. */
  private boundsOf(type: TypeReference): Array<[bigint, bigint]> | undefined {
    let current = type;
    for (let depth = 0; depth < 32; depth++) {
      if (current.arrayDimensions !== undefined) {
        return current.arrayDimensions.map((d) => [
          BigInt(d.start),
          BigInt(d.end),
        ]);
      }
      const def = typeNamed(this.ast, current.name)?.definition;
      const written =
        current.unresolvedArray?.dimensions ??
        (def?.kind === "ArrayDefinition" ? def.dimensions : undefined);
      if (written !== undefined) {
        const bounds: Array<[bigint, bigint]> = [];
        for (const { start, end } of written) {
          const low = start && this.exact(start);
          const high = end && this.exact(end);
          if (low === undefined || high === undefined) return undefined;
          bounds.push([low, high]);
        }
        return bounds;
      }
      if (def?.kind !== "TypeReference") return undefined;
      current = def;
    }
    return undefined;
  }

  /** The type of an operation on types `a` and `b`: the wider of one kind, else UNKNOWN_TYPE. */
  private joinedType(
    a: string | undefined,
    b: string | undefined,
  ): string | undefined {
    if (a === undefined || b === undefined || a === b) return a ?? b;
    const [x, y] = [valueRange(a), valueRange(b)];
    if (x === undefined || y === undefined) return UNKNOWN_TYPE;
    const same =
      a in BIT_STRING_BITS === b in BIT_STRING_BITS &&
      (x.min === 0n) === (y.min === 0n);
    return same ? (x.max > y.max ? a : b) : UNKNOWN_TYPE;
  }

  /**
   * The type `values` have together, UNKNOWN_TYPE where an untyped number
   * among them does not fit it or, with `chosen`, may be the result as written.
   */
  private commonType(
    values: readonly Expression[],
    chosen = false,
    types = values.map((v) => this.writtenType(v)),
  ): string | undefined {
    const type = types.reduce((a, b) => this.joinedType(a, b), undefined);
    if (type === undefined || types.every((t) => t !== undefined)) return type;
    const range = valueRange(type);
    const fits = values.every((v, i) => {
      if (types[i] !== undefined) return true;
      const value = this.exact(v);
      return (
        value !== undefined &&
        range !== undefined &&
        value >= range.min &&
        value <= range.max
      );
    });
    return fits && !chosen ? type : UNKNOWN_TYPE;
  }

  /**
   * The integer operands of the bit operations in `expr` (`K AND 3`,
   * `SHL(K, 2)` of an INT K), which take ANY_BIT (Ed. 3 Tables 30 and 31),
   * each with its refusal: the one a statement gives.
   */
  integerBitOperands(
    expr: Expression,
  ): Array<{ operand: Expression; message: string }> {
    const found: Array<{ operand: Expression; message: string }> = [];
    const check = (name: string, operand: Expression): void => {
      let inner = operand;
      while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
      const nested =
        // Checked at its own operands, or a comparison's BOOL
        (inner.kind === "BinaryExpression" &&
          !/^(\+|-|\*|\/|MOD|\*\*)$/i.test(inner.operator)) ||
        (inner.kind === "UnaryExpression" && inner.operator === "NOT");
      const type = nested ? undefined : this.writtenType(operand);
      if (type !== undefined && this.isEnumeration(type)) {
        found.push({
          operand,
          message: `Operator '${name}' cannot be applied to the enumeration ${type}; convert it first, for example with TO_INT`,
        });
        return;
      }
      const range = type === undefined ? undefined : valueRange(type);
      if (type === undefined || range === undefined) return;
      if (type in BIT_STRING_BITS) return;
      const shift = !BITWISE.has(name) && name !== "NOT";
      // SHL of an unsigned integer is accepted in statements too
      if (shift && range.min === 0n) return;
      const width = range.max.toString(2).length + (range.min < 0n ? 1 : 0);
      const bits = Object.keys(BIT_STRING_BITS).find(
        (b) => BIT_STRING_BITS[b] === width,
      );
      found.push({
        operand,
        message: shift
          ? `${name} takes a bit string (ANY_BIT, IEC 61131-3 Table 30), not ${type}; convert it with ${type}_TO_${bits ?? "WORD"}`
          : `${name} takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not ${type}; convert it with ${type}_TO_WORD or the like`,
      });
    };
    walkAST(expr, (node) => {
      if (node.kind === "BinaryExpression") {
        const { operator, left, right } = node as BinaryExpression;
        if (!BITWISE.has(operator)) return;
        check(operator, left);
        check(operator, right);
      } else if (node.kind === "UnaryExpression") {
        const { operator, operand } = node as UnaryExpression;
        if (operator === "NOT") check(operator, operand);
      } else if (node.kind === "FunctionCallExpression") {
        const call = this.standardCall(node as FunctionCallExpression);
        const name = (node as FunctionCallExpression).functionName;
        const upper = name.toUpperCase();
        if (call?.args === undefined) return;
        if (/^(SHL|SHR|ROL|ROR|NOT)$/.test(upper)) check(upper, call.args[0]!);
        else if (BITWISE.has(upper)) call.args.forEach((a) => check(upper, a));
      }
    });
    return found;
  }

  /** Whether `v` is an enumeration's constant or value, one of the enumeration being checked excepted. */
  private isEnumerationValue(v: VariableExpression): boolean {
    const upper = v.name.toUpperCase();
    const bare = v.fieldAccess.length === 0;
    // Its own values may define others (Ed. 3 Table 11)
    if (bare && this.enumContext?.has(upper) === true) return false;
    const type = this.writtenType(v);
    if (type !== undefined && this.isEnumeration(type)) return true;
    if (this.constantRoot(v) !== undefined) return false;
    const constant = (table: Constants): boolean => {
      const entry = table.get(upper);
      return entry !== undefined && entry !== VARIABLE;
    };
    if (
      bare &&
      (this.locals.some((l) => constant(l.constants)) || constant(this.globals))
    ) {
      return false;
    }
    const value = this.enumReference(v);
    return value !== undefined && value.own !== true;
  }

  private isEnumeration(type: string): boolean {
    return (
      typeNamed(this.ast, type)?.definition.kind === "EnumDefinition" ||
      this.libraryEnumerations.has(type)
    );
  }

  /** The first operator or numeric function in `expr` applied to an enumeration's value, and that value. */
  enumerationOperation(
    expr: Expression,
  ): { operator: string; operand: VariableExpression } | undefined {
    let found: { operator: string; operand: VariableExpression } | undefined;
    const value = (operand: Expression): VariableExpression | undefined => {
      let inner = operand;
      while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
      return inner.kind === "VariableExpression" &&
        this.isEnumerationValue(inner)
        ? inner
        : undefined;
    };
    const check = (operator: string, operands: readonly Expression[]): void => {
      const enums = operands.map(value);
      const first = enums.find((e) => e !== undefined);
      if (first === undefined) return;
      // Two enumeration values compare (Ed. 3 Table 38)
      const compares = /^(=|<>|<|>|<=|>=)$/.test(operator);
      if (compares && enums.every((e) => e !== undefined)) return;
      found = { operator, operand: first };
    };
    walkAST(expr, (node) => {
      if (found !== undefined) return false;
      if (node.kind === "BinaryExpression") {
        const { operator, left, right } = node as BinaryExpression;
        check(operator, [left, right]);
      } else if (node.kind === "UnaryExpression") {
        const { operator, operand } = node as UnaryExpression;
        check(operator, [operand]);
      } else if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        const name = call.functionName.toUpperCase();
        const args = this.standardCall(call)?.args ?? [];
        // SEL and MUX select a value of any type; MUX's K is a number
        if (name === "MUX") check(name, args.slice(0, 1));
        else if (name !== "SEL") check(name, args);
      }
      return found === undefined;
    });
    return found;
  }

  /**
   * The integer or bit-string type `expr` is written with, or its constant's;
   * undefined for an untyped number, UNKNOWN_TYPE where it is not known.
   */
  private writtenType(expr: Expression): string | undefined {
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.writtenType(expr.expression);
      case "LiteralExpression":
        return expr.typePrefix?.toUpperCase();
      case "UnaryExpression":
        return this.writtenType(expr.operand);
      case "BinaryExpression": {
        const chain = leftChain(expr);
        let type = this.writtenType(chain[0]!.left);
        for (const { operator, left, right } of chain) {
          type = this.commonType([left, right], false, [
            type,
            this.writtenType(right),
          ]);
          // Calculated in 32 bits at run time, past these types' ends
          if (
            /^US?INT$/.test(type ?? "") &&
            /^(\+|-|\*|\/|MOD)$/.test(operator)
          ) {
            type = UNKNOWN_TYPE;
          }
        }
        return type;
      }
      case "FunctionCallExpression": {
        const args = this.standardCall(expr)?.args;
        const name = expr.functionName.toUpperCase();
        if (args === undefined) {
          return /^X?SIZEOF$/.test(name)
            ? undefined
            : (this.bitCopy(expr)?.to ??
                this.conversionCall(expr)?.target ??
                UNKNOWN_TYPE);
        }
        if (/^(SHL|SHR|ROL|ROR)$/.test(name)) return this.writtenType(args[0]!);
        // MUX's selector gives no type
        return this.commonType(
          name === "MUX" ? args.slice(1) : args,
          name === "MUX" || name === "SEL",
        );
      }
      case "VariableExpression": {
        const found = this.constantRoot(expr);
        if (found === undefined) {
          const plain =
            expr.fieldAccess.length === 0 && expr.subscripts.length === 0;
          return plain &&
            (expr.libraryQualified !== undefined ||
              !this.namesVariable(expr.name))
            ? (this.library.get(expr.name.toUpperCase())?.type ?? UNKNOWN_TYPE)
            : (this.recordedLeaf(expr)?.type ?? UNKNOWN_TYPE);
        }
        const { path, root } = found;
        const type =
          path.fieldAccess.length === 0 && path.subscripts.length === 0
            ? root.type
            : constantPathInitializer(path, root, this.elementLookup())?.type;
        return type ? this.baseType(type.name) : UNKNOWN_TYPE;
      }
      default:
        return undefined;
    }
  }

  /**
   * The first `+`, `-` or `*` in `expr` whose exact value is outside the DINT,
   * LINT, UDINT or ULINT a statement computes it in, where it would wrap.
   */
  overflow(expr: Expression): { value: bigint; type: string } | undefined {
    let found: { value: bigint; type: string } | undefined;
    walkAST(expr, (node) => {
      if (found !== undefined) return false;
      if (node.kind !== "BinaryExpression") return undefined;
      const operation = node as BinaryExpression;
      if (!["+", "-", "*"].includes(operation.operator)) return undefined;
      const type = this.writtenType(operation);
      const range = /^U?[DL]INT$/.test(type ?? "")
        ? integerTypeRange(type!)
        : undefined;
      const value = range && this.exact(operation);
      if (
        range !== undefined &&
        value !== undefined &&
        (value < range.min || value > range.max)
      ) {
        found = { value, type: type! };
      }
      return undefined;
    });
    return found;
  }

  /** The type of `expr` where it is known to be no integer or bit string (`1.5`, `TRUE`, a REAL constant); else undefined. */
  nonIntegerType(expr: Expression): string | undefined {
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.nonIntegerType(expr.expression);
      case "LiteralExpression": {
        const type = expr.typePrefix?.toUpperCase();
        if (type === undefined) {
          return expr.literalType === "INT" ? undefined : expr.literalType;
        }
        return valueRange(canonicalElementaryName(type)) === undefined
          ? type
          : undefined;
      }
      case "UnaryExpression":
        return this.nonIntegerType(expr.operand);
      case "BinaryExpression":
        // A comparison is folded to 0 or 1
        return /^(=|<>|<|>|<=|>=)$/.test(expr.operator)
          ? undefined
          : (this.nonIntegerType(expr.left) ?? this.nonIntegerType(expr.right));
      case "VariableExpression": {
        if (this.ownValue(expr) === undefined) {
          const reference = this.enumReference(expr);
          if (reference !== undefined && reference.library !== true) {
            return undefined;
          }
        }
        const type = this.writtenType(expr);
        if (type === undefined || type === UNKNOWN_TYPE) return undefined;
        const elementary = canonicalElementaryName(type);
        return ELEMENTARY_TYPES[elementary] !== undefined &&
          valueRange(elementary) === undefined
          ? elementary
          : undefined;
      }
      default:
        return undefined;
    }
  }

  /** Whether `expr`, or a constant it names, divides by an integer constant 0. */
  dividesByZero(expr: Expression, depth = 0): boolean {
    if (depth > 32) return false;
    let found = false;
    walkAST(expr, (node) => {
      if (found) return false;
      if (node.kind === "BinaryExpression") {
        const { operator, right } = node as BinaryExpression;
        found = operator === "/" && this.exact(right) === 0n;
      } else if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        const args = this.standardCall(call)?.args;
        found =
          call.functionName.toUpperCase() === "DIV" &&
          args?.[1] !== undefined &&
          this.exact(args[1]) === 0n;
      } else if (node.kind === "VariableExpression") {
        const v = node as VariableExpression;
        if (v.fieldAccess.length > 0 || v.subscripts.length > 0) return true;
        if (this.enumReference(v) !== undefined) return false;
        const root = this.constantRoot(v);
        if (root?.root.initialValue === undefined) return true;
        const outer = this.locals;
        this.locals = root.levels;
        found = this.dividesByZero(root.root.initialValue, depth + 1);
        this.locals = outer;
      }
      return !found;
    });
    return found;
  }

  /** `SHL(IN, N)` and the like in the width of IN's type; undefined where the type matters and is not written. */
  private shifted(
    name: string,
    input: Expression,
    value: bigint,
    count: bigint,
  ): bigint | undefined {
    if (count < 0n || value < 0n) return undefined;
    const type = this.writtenType(input);
    const range = type === undefined ? undefined : valueRange(type);
    if (range === undefined && type !== undefined) return undefined;
    if (range === undefined) {
      // An untyped number: its bits stay clear of any type's end
      if (name === "SHR") return count > 64n ? 0n : value >> count;
      const moved = count > 31n ? undefined : value << count;
      return name === "SHL" && moved !== undefined && moved < 1n << 31n
        ? moved
        : undefined;
    }
    if (value > range.max) return undefined;
    const bits = BigInt(range.max.toString(2).length);
    if (range.min !== 0n) {
      // A signed number: only bits that stay clear of its sign
      if (count > bits) return undefined;
      if (name === "SHR") return value >> count;
      const moved = value << count;
      return name === "SHL" && moved <= range.max ? moved : undefined;
    }
    if (name === "SHR") return count >= bits ? 0n : value >> count;
    if (name === "SHL")
      return count >= bits ? 0n : (value << count) & range.max;
    const by = name === "ROL" ? count % bits : (bits - (count % bits)) % bits;
    return ((value << by) & range.max) | (value >> (bits - by));
  }

  /** The BOOL `expr` as 1 or 0, where it is a constant. */
  private truth(expr: Expression): bigint | undefined {
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.truth(expr.expression);
      case "LiteralExpression":
        if (expr.literalType === "BOOL") return expr.value === true ? 1n : 0n;
        return expr.literalType === "INT" &&
          expr.typePrefix === undefined &&
          (expr.value === 0 || expr.value === 1)
          ? BigInt(expr.value)
          : undefined;
      case "FunctionCallExpression": {
        const name = expr.functionName.toUpperCase();
        if (BITWISE.has(name) && expr.instance === undefined) {
          const bits = expr.arguments.map((a) => this.truth(a.value));
          const known = bits.filter((b): b is bigint => b !== undefined);
          return known.length === bits.length && known.length > 1
            ? INTEGER_FUNCTIONS.get(name)!.fold(known)
            : undefined;
        }
        // `NOT (a > b)`
        const not =
          expr.functionName.toUpperCase() === "NOT" &&
          expr.instance === undefined &&
          expr.arguments.length === 1
            ? this.truth(expr.arguments[0]!.value)
            : undefined;
        return not === undefined ? undefined : 1n - not;
      }
      case "UnaryExpression": {
        const operand =
          expr.operator === "NOT" ? this.truth(expr.operand) : undefined;
        return operand === undefined ? undefined : 1n - operand;
      }
      case "BinaryExpression": {
        const compares = (e: BinaryExpression): boolean =>
          ["=", "<>", "<", ">", "<=", ">="].includes(e.operator);
        if (compares(expr)) return this.exact(expr);
        // From the last comparison of the chain on: `a = b AND c OR d`
        const chain = leftChain(expr);
        const from = chain.map(compares).lastIndexOf(true) + 1;
        let left =
          from > 0 ? this.exact(chain[from - 1]!) : this.truth(chain[0]!.left);
        for (const { operator, right: operand } of chain.slice(from)) {
          const right = this.truth(operand);
          if (left === undefined || right === undefined) return undefined;
          if (operator === "AND" || operator === "AND_THEN") left &= right;
          else if (operator === "OR" || operator === "OR_ELSE") left |= right;
          else if (operator === "XOR") left ^= right;
          else return undefined;
        }
        return left;
      }
      case "VariableExpression": {
        const element = this.readElement(
          expr,
          (value) => this.truth(value),
          "BOOL",
        );
        if (element !== undefined) return element;
        const bit = expr.fieldAccess[expr.fieldAccess.length - 1];
        if (bit !== undefined && /^\d+$/.test(bit)) {
          // `W.3` of an integer or bit-string constant
          const { accessChain, ...rest } = expr;
          const owner: VariableExpression = {
            ...rest,
            fieldAccess: expr.fieldAccess.slice(0, -1),
            ...(accessChain !== undefined && accessChain.length > 1
              ? { accessChain: accessChain.slice(0, -1) }
              : {}),
          };
          const width = getTypeBits(this.writtenType(owner) ?? "");
          if (width !== undefined && Number(bit) >= width) return undefined;
          const word = this.exact(owner);
          return word === undefined
            ? undefined
            : (BigInt.asUintN(64, word) >> BigInt(bit)) & 1n;
        }
        const found =
          expr.libraryQualified === undefined
            ? this.constantRoot(expr)
            : undefined;
        if (found === undefined) {
          const recorded = this.recordedLeaf(expr);
          if (recorded?.type !== "BOOL") return undefined;
          this.usedLibrary = true;
          return recorded.value;
        }
        const { root, levels, path } = found;
        const value = root.initialValue;
        if (
          path.fieldAccess.length > 0 ||
          path.subscripts.length > 0 ||
          this.baseType(root.type.name) !== "BOOL"
        ) {
          return undefined;
        }
        if (value === undefined) return 0n;
        if (this.evaluating.has(value)) return undefined;
        this.evaluating.add(value);
        const outer = this.locals;
        this.locals = levels;
        const result = this.truth(value);
        this.locals = outer;
        this.evaluating.delete(value);
        return result;
      }
      default:
        return undefined;
    }
  }

  /** The value `read` gives outside every POU. */
  private inGlobalScope(read: () => Evaluated): number | undefined {
    const { locals } = this;
    this.locals = [];
    try {
      const result = read();
      return "value" in result ? result.value : undefined;
    } finally {
      this.locals = locals;
    }
  }

  /** The operand of `SIZEOF(T)` / `XSIZEOF(T)`, when it is a plain name. */
  private sizeofOperand(expr: FunctionCallExpression): string | undefined {
    const arg = expr.arguments[0]?.value;
    return /^X?SIZEOF$/i.test(expr.functionName) &&
      expr.instance === undefined &&
      expr.libraryFunction === undefined &&
      expr.arguments.length === 1 &&
      arg?.kind === "VariableExpression" &&
      arg.fieldAccess.length === 0 &&
      arg.subscripts.length === 0 &&
      !arg.isDereference
      ? arg.name
      : undefined;
  }

  /** The value of `SIZEOF(T)` of a type or a variable whose size is known here. */
  private sizeofType(expr: FunctionCallExpression): number | undefined {
    const name = this.sizeofOperand(expr);
    if (name === undefined || this.sizes === undefined) return undefined;
    if (!this.vendorOperators && /^X/i.test(expr.functionName)) {
      return undefined;
    }
    const upper = name.toUpperCase();
    const level = [...this.locals]
      .reverse()
      .find((l) => l.constants.has(upper));
    const decl = this.variablesOf
      .get(level?.constants ?? this.globals)
      ?.get(upper);
    if (decl === undefined) {
      return this.namesVariable(name) ? undefined : this.sizes.sizeOf(name);
    }
    const { type } = decl;
    // A local's own bounds are read in its scope: only settled ones count
    if (
      this.measuring.has(decl) ||
      (level !== undefined &&
        (type.unresolvedArray !== undefined ||
          type.lengthExpression !== undefined ||
          type.elementLengthExpression !== undefined ||
          typeof type.maxLength === "string" ||
          typeof type.elementMaxLength === "string"))
    ) {
      return undefined;
    }
    this.measuring.add(decl);
    try {
      return this.sizes.sizeOfVariable(type);
    } finally {
      this.measuring.delete(decl);
    }
  }

  /**
   * A call of a standard numeric function of integers, `MAX(a, b)`, with
   * unnamed arguments; undefined for any other call, a FUNCTION or METHOD
   * declared with the name included.
   */
  private standardCall(expr: FunctionCallExpression):
    | {
        args: Expression[];
        fold: (values: readonly bigint[]) => bigint | undefined;
      }
    | undefined {
    const name = expr.functionName.toUpperCase();
    const written = argumentsInOrder(name, expr.arguments);
    if (written === undefined) return undefined;
    const arg = (i: number): Expression => written[i]!;
    const standard =
      INTEGER_FUNCTIONS.get(name) ??
      (["SHL", "SHR", "ROL", "ROR"].includes(name)
        ? {
            min: 2,
            max: 2,
            fold: (v: readonly bigint[]): bigint | undefined =>
              this.shifted(name, arg(0), v[0]!, v[1]!),
          }
        : name === "NOT"
          ? {
              min: 1,
              max: 1,
              fold: (v: readonly bigint[]): bigint | undefined =>
                this.inverted(arg(0), v[0]!),
            }
          : name === "SEL"
            ? {
                min: 3,
                max: 3,
                fold: (v: readonly bigint[]): bigint | undefined => {
                  const second = this.truth(arg(0));
                  return second === undefined ? undefined : v[Number(second)];
                },
              }
            : undefined);
    if (
      standard === undefined ||
      expr.instance !== undefined ||
      expr.libraryFunction !== undefined ||
      expr.arguments.length < standard.min ||
      expr.arguments.length > standard.max ||
      expr.arguments.some((a) => a.isOutput) ||
      this.libraryFunctions.has(name) ||
      declarationNamed(this.ast.functions, name) !== undefined ||
      (this.owner !== undefined && this.ownerHasMember(this.owner, name))
    ) {
      return undefined;
    }
    return {
      // SEL's BOOL is read by `truth`
      args: written.slice(name === "SEL" ? 1 : 0),
      fold: standard.fold,
    };
  }

  /** The one argument of `expr`, a call by a conversion's name that names no other function here. */
  private convertedArgument(
    expr: FunctionCallExpression,
  ): Expression | undefined {
    if (expr.instance !== undefined || expr.libraryFunction !== undefined) {
      return undefined;
    }
    const args = expr.arguments.filter((a) => !a.isOutput);
    if (args.length !== 1) return undefined;
    const name = expr.functionName.toUpperCase();
    if (
      this.libraryShadowsConversion(name) ||
      declarationNamed(this.ast.functions, name) !== undefined ||
      (this.owner !== undefined && this.ownerHasMember(this.owner, name))
    ) {
      return undefined;
    }
    return args[0]!.value;
  }

  /** The types a call copies the bits between, and its argument (bit-conversions.ts). */
  private bitCopy(
    expr: FunctionCallExpression,
  ): { from: string; to: string; arg: Expression } | undefined {
    if (expr.copiesBits !== true) return undefined;
    const arg = this.convertedArgument(expr);
    const types = bitConversionOf(expr, arg, (e) => this.numberType(e));
    return arg === undefined || types === undefined
      ? undefined
      : { ...types, arg };
  }

  /** The type of a constant or literal written with one, through a sign; undefined when not known. */
  private numberType(expr: Expression): string | undefined {
    if (expr.kind === "ParenthesizedExpression") {
      return this.numberType(expr.expression);
    }
    if (expr.kind === "UnaryExpression") return this.numberType(expr.operand);
    if (expr.kind === "LiteralExpression") return expr.typePrefix;
    if (expr.kind === "FunctionCallExpression") {
      return this.bitCopy(expr)?.to ?? this.conversionCall(expr)?.target;
    }
    const type =
      expr.kind === "VariableExpression"
        ? this.constantRoot(expr)?.root.type.name
        : undefined;
    return type === undefined ? undefined : this.baseType(type);
  }

  /** The DWORD or LWORD with the bits of the constant `arg`, a REAL or LREAL. */
  private copiedBits(
    { to, arg }: { to: string; arg: Expression },
    depth = 0,
  ): bigint | undefined {
    if (to.endsWith("REAL")) return undefined;
    const whole = this.exact(arg, depth + 1);
    const value =
      this.realValue(arg) ?? (whole === undefined ? undefined : Number(whole));
    return value === undefined ? undefined : bitsOfReal(value, to);
  }

  /** An integer conversion call over one expression, e.g. `USINT_TO_UINT(x)` or `TO_INT(x)`. */
  private conversionCall(
    expr: FunctionCallExpression,
  ): { target: string; arg: Expression; lreal: boolean } | undefined {
    const arg = this.convertedArgument(expr);
    if (arg === undefined) return undefined;
    const name = expr.functionName.toUpperCase();
    let target: string | undefined;
    const sep = name.lastIndexOf("_TO_");
    if (sep >= 0) {
      const from = name.slice(0, sep);
      const to = name.slice(sep + 4);
      if (
        (INTEGER_CONVERSION_TYPES.has(from) ||
          (/^L?REAL$/.test(from) &&
            this.rounded(arg, undefined, from === "LREAL") !== undefined)) &&
        INTEGER_CONVERSION_TYPES.has(to)
      ) {
        target = to;
      }
    } else if (
      name.startsWith("TO_") &&
      INTEGER_CONVERSION_TYPES.has(name.slice(3))
    ) {
      target = name.slice(3);
    }
    return target === undefined
      ? undefined
      : {
          target,
          arg,
          lreal: name.startsWith("LREAL_TO_"),
        };
  }

  /** The value of `expr`, a `-` or NOT of the constant `operand`: in the width a statement gives it. */
  private signed(expr: UnaryExpression, operand: bigint): bigint {
    const value =
      expr.operator === "NOT"
        ? this.inverted(expr.operand, operand)
        : this.negated(expr.operand, operand);
    const type = this.storedTypes.get(expr);
    return type === undefined ? value : this.storedIn(type, expr, value);
  }

  /**
   * `value` of the initial value `expr` stored in `type`: a `-` or NOT of a
   * typed integer that `type` does not hold wraps, as in a statement.
   */
  private storedIn(type: string, expr: Expression, value: bigint): bigint {
    let inner = expr;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    const range = valueRange(this.baseType(type));
    if (
      inner.kind !== "UnaryExpression" ||
      (inner.operator !== "-" && inner.operator !== "NOT") ||
      range === undefined ||
      (value >= range.min && value <= range.max) ||
      this.operandType(inner.operand) === undefined
    ) {
      return value;
    }
    return this.convertExact(value, type) ?? value;
  }

  /** The integer type of the operand of a `-` or NOT, an enumeration's base included; undefined when untyped or not known. */
  private operandType(operand: Expression): string | undefined {
    const type = this.writtenType(operand);
    if (type !== undefined && valueRange(type) !== undefined) return type;
    let inner = operand;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    if (inner.kind !== "VariableExpression") return undefined;
    const base = this.enumerationBase(inner, type);
    return base !== undefined && valueRange(base) !== undefined
      ? base
      : undefined;
  }

  /** The base type of the enumeration `expr` is a value (`E.a`, `E#a`) or a constant (`written`) of. */
  private enumerationBase(
    expr: VariableExpression,
    written: string | undefined,
  ): string | undefined {
    const name =
      expr.fieldAccess.length === 1 ? expr.name.toUpperCase() : written;
    const def =
      name === undefined ? undefined : typeNamed(this.ast, name)?.definition;
    return def?.kind === "EnumDefinition"
      ? this.baseType(def.baseType?.name ?? "INT")
      : undefined;
  }

  /**
   * `NOT` of `value`, which `operand` has: a bit string keeps its width
   * (`NOT BYTE#16#F0` is 15), a signed integer with unsigned_not.
   */
  private inverted(operand: Expression, value: bigint): bigint {
    const type = this.operandType(operand);
    const range = type === undefined ? undefined : valueRange(type);
    if (type === undefined || range === undefined) return ~value;
    const bits =
      BIT_STRING_BITS[type] ??
      (range.min < 0n && this.signs.unsignedNot === true
        ? (range.max - range.min).toString(2).length
        : undefined);
    return bits === undefined ? ~value : BigInt.asUintN(bits, ~value);
  }

  /**
   * `-` of `value`, which `operand` has, as a statement computes it: by value
   * for 32 bits, unsigned for 64; signed in its width with signed_negation.
   */
  private negated(operand: Expression, value: bigint): bigint {
    const type = this.operandType(operand);
    const bits =
      type === "UDINT" || type === "DWORD"
        ? 32
        : type === "ULINT" || type === "LWORD"
          ? 64
          : undefined;
    if (bits === undefined) return -value;
    return this.signs.signedNegation === true
      ? BigInt.asIntN(bits, -value)
      : bits === 32
        ? -value
        : BigInt.asUintN(bits, -value);
  }

  /** The declared types the `-` and NOT of constants, enumeration values and subrange bounds are stored in. */
  private readonly storedTypes = new WeakMap<Expression, string>();

  noteStoredTypes(node: ASTNode): void {
    const note = (value: Expression | undefined, type: string): void => {
      let inner = value;
      while (inner?.kind === "ParenthesizedExpression") {
        inner = inner.expression;
      }
      if (inner?.kind === "UnaryExpression") this.storedTypes.set(inner, type);
    };
    if (node.kind === "VarDeclaration") {
      const { type, initialValue } = node as VarDeclaration;
      if (type.arrayDimensions === undefined) note(initialValue, type.name);
    } else if (node.kind === "EnumDefinition") {
      const { baseType, members } = node as EnumDefinition;
      for (const m of members) note(m.value, baseType?.name ?? "INT");
    } else if (node.kind === "SubrangeDefinition") {
      const def = node as SubrangeDefinition;
      note(def.lowerBound, def.baseType.name);
      note(def.upperBound, def.baseType.name);
    }
  }

  /**
   * The integer nearest a REAL value, a half away from zero; undefined where
   * REAL and LREAL differ, past 2^31 and outside `target`, where the run time clamps.
   */
  private rounded(
    expr: Expression,
    target?: string,
    lreal = this.isLreal(expr),
  ): bigint | undefined {
    if (target !== undefined) {
      const value = this.rounded(expr, undefined, lreal);
      const range = valueRange(this.baseType(target));
      return value !== undefined &&
        range !== undefined &&
        value >= range.min &&
        value <= range.max
        ? value
        : undefined;
    }
    const value = this.realValue(expr);
    if (value === undefined) return undefined;
    // The sum `v + 0.5` would round 0.49999999999999994 up to 1
    const nearest = (v: number): number => {
      const whole = Math.floor(Math.abs(v));
      return Math.sign(v) * (Math.abs(v) - whole >= 0.5 ? whole + 1 : whole);
    };
    const result = nearest(value);
    return (!lreal && result !== nearest(Math.fround(value))) ||
      !(Math.abs(result) < 2 ** 31)
      ? undefined
      : BigInt(result);
  }

  /** `TRUNC(3.9)` of the standard function; undefined for any other call and past 2^31. */
  private truncated(expr: FunctionCallExpression): bigint | undefined {
    const arg = expr.arguments[0];
    if (
      expr.functionName.toUpperCase() !== "TRUNC" ||
      expr.instance !== undefined ||
      expr.libraryFunction !== undefined ||
      expr.arguments.length !== 1 ||
      arg === undefined ||
      this.libraryFunctions.has("TRUNC") ||
      declarationNamed(this.ast.functions, "TRUNC") !== undefined ||
      (this.owner !== undefined && this.ownerHasMember(this.owner, "TRUNC"))
    ) {
      return undefined;
    }
    const value = this.realValue(arg.value);
    return value !== undefined &&
      Math.abs(value) < 2 ** 31 &&
      (this.isLreal(arg.value) ||
        Math.trunc(value) === Math.trunc(Math.fround(value)))
      ? BigInt(Math.trunc(value))
      : undefined;
  }

  /** The integer `value` as the REAL or LREAL constant `expr` holds it; of any other type as it is. */
  private heldInReal(
    expr: Expression,
    value: bigint | undefined,
  ): bigint | undefined {
    if (value === undefined) return undefined;
    if (expr.kind === "ParenthesizedExpression") {
      return this.heldInReal(expr.expression, value);
    }
    const type =
      expr.kind === "VariableExpression"
        ? this.constantRoot(expr)?.root.type.name
        : undefined;
    return type === undefined ? value : this.heldInType(type, value);
  }

  /** The integer `value` as a constant of `type` holds it: rounded by REAL and LREAL. */
  private heldInType(type: string, value: bigint): bigint {
    const base = this.baseType(type);
    if (base === "REAL") return BigInt(Math.fround(Number(value)));
    return base === "LREAL" ? BigInt(Number(value)) : value;
  }

  /** Whether `expr` is an LREAL constant or literal: the run time holds its value unrounded. */
  private isLreal(expr: Expression): boolean {
    if (expr.kind === "ParenthesizedExpression") {
      return this.isLreal(expr.expression);
    }
    if (expr.kind === "UnaryExpression") return this.isLreal(expr.operand);
    const type =
      expr.kind === "LiteralExpression"
        ? expr.typePrefix
        : expr.kind === "VariableExpression"
          ? this.constantRoot(expr)?.root.type.name
          : undefined;
    return type !== undefined && this.isLrealType(type);
  }

  private isLrealType(name: string): boolean {
    return this.baseType(name) === "LREAL";
  }

  /** The value of a REAL literal or of a constant that is or copies one, a sign before it included. */
  private realValue(expr: Expression): number | undefined {
    if (expr.kind === "ParenthesizedExpression") {
      return this.realValue(expr.expression);
    }
    if (expr.kind === "UnaryExpression" && expr.operator === "-") {
      const operand = this.realValue(expr.operand);
      return operand === undefined ? undefined : -operand;
    }
    if (expr.kind === "VariableExpression") {
      const found = this.constantRoot(expr);
      const initial = found?.root.initialValue;
      if (
        found === undefined ||
        found.path.fieldAccess.length + found.path.subscripts.length > 0 ||
        !/^L?REAL$/.test(this.baseType(found.root.type.name)) ||
        initial === undefined ||
        this.evaluating.has(initial)
      ) {
        return undefined;
      }
      this.evaluating.add(initial);
      const outer = this.locals;
      this.locals = found.levels;
      try {
        const value = this.realValue(initial);
        return value === undefined || this.isLrealType(found.root.type.name)
          ? value
          : Math.fround(value);
      } finally {
        this.locals = outer;
        this.evaluating.delete(initial);
      }
    }
    if (expr.kind === "FunctionCallExpression") {
      const bits = this.bitCopy(expr);
      const from =
        bits?.to.endsWith("REAL") === true ? this.exact(bits.arg) : undefined;
      return bits === undefined || from === undefined
        ? undefined
        : realOfBits(from, bits.to);
    }
    if (expr.kind !== "LiteralExpression" || expr.literalType !== "REAL") {
      return undefined;
    }
    return expr.typePrefix !== undefined && !this.isLrealType(expr.typePrefix)
      ? Math.fround(Number(expr.value))
      : Number(expr.value);
  }

  /** `value` converted to integer type `target`, truncating to its width. */
  private convertExact(value: bigint, target: string): bigint | undefined {
    const range = valueRange(this.baseType(target));
    if (range === undefined) return undefined;
    const span = range.max - range.min + 1n;
    if (span <= 0n || (span & (span - 1n)) !== 0n) return undefined;
    return ((((value - range.min) % span) + span) % span) + range.min;
  }

  /** `value` converted to integer type `target`, when it is a safe integer. */
  private convertValue(value: number, target: string): number | undefined {
    if (!Number.isSafeInteger(value)) return undefined;
    const exact = this.convertExact(BigInt(value), target);
    if (
      exact === undefined ||
      exact > BigInt(Number.MAX_SAFE_INTEGER) ||
      exact < BigInt(Number.MIN_SAFE_INTEGER)
    ) {
      return undefined;
    }
    return Number(exact);
  }

  evaluate(expr: Expression): Evaluated {
    switch (expr.kind) {
      case "FunctionCallExpression": {
        const size = this.sizeofType(expr);
        if (size !== undefined) return { value: size };
        const operand = this.sizeofOperand(expr);
        if (operand !== undefined) {
          return { unknown: `${expr.functionName}(${operand})` };
        }
        const standard = this.standardCall(expr);
        if (standard !== undefined) {
          const args: bigint[] = [];
          for (const arg of standard.args) {
            const value = this.evaluate(arg);
            if ("unknown" in value) return value;
            const whole = this.exact(arg) ?? safe(value);
            if (whole === undefined)
              return { unknown: `${expr.functionName}(...)` };
            args.push(whole);
          }
          const value = standard.fold(args);
          return value !== undefined && Number.isSafeInteger(Number(value))
            ? { value: Number(value) }
            : { unknown: `${expr.functionName}(...)` };
        }
        const bits = this.bitCopy(expr);
        if (bits !== undefined) {
          const copied = this.copiedBits(bits);
          return copied !== undefined && Number.isSafeInteger(Number(copied))
            ? { value: Number(copied) }
            : { unknown: `${expr.functionName}(...)` };
        }
        const conv = this.conversionCall(expr);
        if (conv === undefined) {
          const whole = this.truncated(expr);
          return whole === undefined
            ? { unknown: `${expr.functionName}(...)` }
            : { value: Number(whole) };
        }
        const arg = this.evaluate(conv.arg);
        const exactArg =
          this.heldInReal(conv.arg, this.exact(conv.arg)) ??
          this.rounded(conv.arg, conv.target, conv.lreal || undefined);
        if (exactArg !== undefined) {
          const converted = this.convertExact(exactArg, conv.target);
          if (
            converted !== undefined &&
            converted <= BigInt(Number.MAX_SAFE_INTEGER) &&
            converted >= BigInt(Number.MIN_SAFE_INTEGER)
          ) {
            return { value: Number(converted) };
          }
          return { unknown: expr.functionName };
        }
        if ("value" in arg && Number.isSafeInteger(arg.value)) {
          const value = this.convertValue(arg.value, conv.target);
          if (value !== undefined) return { value };
        }
        return "value" in arg ? { unknown: expr.functionName } : arg;
      }
      case "LiteralExpression": {
        // A typed literal is a bit pattern (`SINT#16#FF` is -1)
        const exact = exactIntegerValue(expr);
        const value = exact !== undefined ? Number(exact) : Number(expr.value);
        return expr.literalType === "INT" && Number.isInteger(value)
          ? { value }
          : { unknown: String(expr.rawValue ?? expr.value) };
      }
      case "ParenthesizedExpression":
        return this.evaluate(expr.expression);
      case "UnaryExpression": {
        const operand = this.evaluate(expr.operand);
        if ("unknown" in operand) return operand;
        if (expr.operator === "+") return operand;
        const value = safe(operand);
        if (expr.operator === "-" && value === undefined) {
          return { value: -operand.value };
        }
        return value === undefined ||
          (expr.operator !== "-" && expr.operator !== "NOT")
          ? { unknown: expr.operator }
          : { value: Number(this.signed(expr, value)) };
      }
      case "BinaryExpression": {
        const chain = leftChain(expr);
        let left = this.evaluate(chain[0]!.left);
        for (const e of chain) {
          if ("unknown" in left) return left;
          const right = this.evaluate(e.right);
          if ("unknown" in right) return right;
          left = foldNumbers(e.operator, left.value, right.value);
        }
        return left;
      }
      case "VariableExpression": {
        const element = this.constantElement(expr);
        if (element !== undefined) return element;
        if (expr.subscripts.length > 0 || expr.isDereference) {
          return { unknown: expr.name.toUpperCase() };
        }
        const own = this.ownValue(expr);
        if (own !== undefined) return own;
        if (expr.fieldAccess.length === 0) {
          return this.constant(
            expr.name,
            expr.libraryQualified !== undefined
              ? "library"
              : expr.globalDot !== undefined
                ? "dotted"
                : "any",
          );
        }
        const head = expr.name.toUpperCase();
        const member = (expr.fieldAccess[0] ?? "").toUpperCase();
        const dotted = `${head}.${member}`;
        if (expr.fieldAccess.length !== 1) return { unknown: dotted };
        if (this.enumNames.has(head)) {
          if (this.enumKnown.has(dotted)) {
            return this.enumValues.has(dotted)
              ? this.enumValue(dotted)
              : { unknown: dotted };
          }
          if (this.allowFallbackEnums && this.enumFallback.has(dotted)) {
            return { value: this.enumFallback.get(dotted)! };
          }
          return { unknown: dotted };
        }
        const libraryValue = this.libraryEnumMember(expr);
        if (libraryValue !== undefined) {
          return libraryValue === null
            ? { unknown: dotted }
            : recordedValue(libraryValue);
        }
        // `s.K`: a member of a variable is no constant
        if (expr.globalDot === undefined && this.namesVariable(head)) {
          return { unknown: dotted };
        }
        // `LIST.K`: a constant of a global variable list
        if (this.globalListNames.has(head)) {
          if (!this.namedGlobalLists) return { unknown: dotted };
          const internal = `${head}__${member}`;
          if (this.globals.has(internal)) {
            return this.constant(internal, "global", true);
          }
        }
        const listed = this.constant(member, "global");
        return "value" in listed ? listed : { unknown: dotted };
      }
      default:
        return { unknown: "the expression" };
    }
  }
}

/** `l operator r` of two whole numbers; undefined for a division by 0 or no integer operator. */
function foldExact(operator: string, l: bigint, r: bigint): bigint | undefined {
  switch (operator) {
    case "+":
      return l + r;
    case "-":
      return l - r;
    case "*":
      return l * r;
    case "/":
      return r === 0n ? undefined : l / r;
    case "MOD":
      return r === 0n ? 0n : l % r;
    case "**":
      return constantIntegerPower(l, r);
    case "AND":
      return l & r;
    case "OR":
      return l | r;
    case "XOR":
      return l ^ r;
    case "=":
      return l === r ? 1n : 0n;
    case "<>":
      return l !== r ? 1n : 0n;
    case "<":
      return l < r ? 1n : 0n;
    case ">":
      return l > r ? 1n : 0n;
    case "<=":
      return l <= r ? 1n : 0n;
    case ">=":
      return l >= r ? 1n : 0n;
    default:
      return undefined;
  }
}

/** As foldExact in doubles, naming what has no value. */
function foldNumbers(operator: string, l: number, r: number): Evaluated {
  switch (operator) {
    case "+":
      return { value: l + r };
    case "-":
      return { value: l - r };
    case "*":
      return { value: l * r };
    case "/":
      return r === 0 ? { unknown: "/ 0" } : { value: Math.trunc(l / r) };
    case "MOD":
      // Table 29 note e: MOD by 0 is 0
      return { value: r === 0 ? 0 : l % r };
    case "**": {
      const value =
        Number.isSafeInteger(l) && Number.isSafeInteger(r)
          ? constantIntegerPower(BigInt(l), BigInt(r))
          : undefined;
      return value !== undefined && Number.isSafeInteger(Number(value))
        ? { value: Number(value) }
        : { unknown: operator };
    }
    case "AND":
      return { value: l & r };
    case "OR":
      return { value: l | r };
    case "XOR":
      return { value: l ^ r };
    case "=":
      return { value: l === r ? 1 : 0 };
    case "<>":
      return { value: l !== r ? 1 : 0 };
    case "<":
      return { value: l < r ? 1 : 0 };
    case ">":
      return { value: l > r ? 1 : 0 };
    case "<=":
      return { value: l <= r ? 1 : 0 };
    case ">=":
      return { value: l >= r ? 1 : 0 };
    default:
      return { unknown: operator };
  }
}

/** Bit-string widths: a constant of one holds an unsigned value. */
const BITWISE: ReadonlySet<string> = new Set(["AND", "OR", "XOR"]);
const BIT_STRING_BITS: Readonly<Record<string, number>> = {
  BYTE: 8,
  WORD: 16,
  DWORD: 32,
  LWORD: 64,
};

/** The standard functions a constant expression of integers folds, by name. */
const INTEGER_FUNCTIONS: ReadonlyMap<
  string,
  {
    min: number;
    max: number;
    fold: (v: readonly bigint[]) => bigint | undefined;
  }
> = new Map([
  ["ABS", { min: 1, max: 1, fold: (v) => (v[0]! < 0n ? -v[0]! : v[0]!) }],
  [
    "MAX",
    { min: 2, max: Infinity, fold: (v) => v.reduce((a, b) => (a > b ? a : b)) },
  ],
  [
    "MIN",
    { min: 2, max: Infinity, fold: (v) => v.reduce((a, b) => (a < b ? a : b)) },
  ],
  [
    "LIMIT",
    {
      min: 3,
      max: 3,
      // MIN(MAX(IN, MN), MX)
      fold: (v): bigint => {
        const low = v[1]! > v[0]! ? v[1]! : v[0]!;
        return low < v[2]! ? low : v[2]!;
      },
    },
  ],
  ["ADD", { min: 2, max: Infinity, fold: (v) => v.reduce((a, b) => a + b) }],
  ["MUL", { min: 2, max: Infinity, fold: (v) => v.reduce((a, b) => a * b) }],
  ["SUB", { min: 2, max: 2, fold: (v) => v[0]! - v[1]! }],
  // Table 29 note e: MOD by 0 is 0
  ["MOD", { min: 2, max: 2, fold: (v) => (v[1]! === 0n ? 0n : v[0]! % v[1]!) }],
  ["AND", { min: 2, max: Infinity, fold: (v) => v.reduce((a, b) => a & b) }],
  ["OR", { min: 2, max: Infinity, fold: (v) => v.reduce((a, b) => a | b) }],
  ["XOR", { min: 2, max: Infinity, fold: (v) => v.reduce((a, b) => a ^ b) }],
  ["MOVE", { min: 1, max: 1, fold: (v) => v[0]! }],
  ["EXPT", { min: 2, max: 2, fold: (v) => constantIntegerPower(v[0]!, v[1]!) }],
  [
    "MUX",
    {
      min: 2,
      max: Infinity,
      fold: (v) =>
        v[0]! < 0n || v[0]! > BigInt(v.length - 2)
          ? undefined
          : v[Number(v[0]!) + 1],
    },
  ],
  [
    "DIV",
    {
      min: 2,
      max: 2,
      fold: (v) => (v[1] === 0n ? undefined : v[0]! / v[1]!),
    },
  ],
]);

/** Integer and bit-string type names a conversion function can name. */
const INTEGER_CONVERSION_TYPES = new Set([
  "SINT",
  "USINT",
  "INT",
  "UINT",
  "DINT",
  "UDINT",
  "LINT",
  "ULINT",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
]);

/** `path` of a constant whose value is another constant (`KB := KA`) as a path of that one. */
function copiedPath(
  path: VariableExpression,
  root: VarDeclaration,
  /** An index of `path` as a number, read where `path` is written. */
  index: (e: Expression) => Expression | undefined,
): { path: VariableExpression; of: Expression } | undefined {
  let of = root.initialValue;
  while (of?.kind === "ParenthesizedExpression") of = of.expression;
  if (of?.kind !== "VariableExpression" || of.isDereference) return undefined;
  const steps = (e: VariableExpression): AccessStep[] | undefined =>
    e.accessChain ??
    (e.subscripts.length === 0
      ? e.fieldAccess.map((name) => ({ kind: "field", name }))
      : e.fieldAccess.length === 0
        ? [{ kind: "subscript", indices: e.subscripts }]
        : undefined);
  const before = steps(of);
  const after: AccessStep[] = [];
  const subscripts: Expression[] = [];
  for (const step of steps(path) ?? []) {
    if (step.kind !== "subscript") {
      after.push(step);
      continue;
    }
    const indices = step.indices.map(index);
    if (!indices.every((i): i is Expression => i !== undefined)) {
      return undefined;
    }
    subscripts.push(...indices);
    after.push({ ...step, indices });
  }
  if (before === undefined || after.length === 0) return undefined;
  return {
    of,
    path: {
      ...of,
      subscripts: [...of.subscripts, ...subscripts],
      fieldAccess: [...of.fieldAccess, ...path.fieldAccess],
      accessChain: [...before, ...after],
    },
  };
}

/** The parameters of the standard functions of integers that take no IN1, IN2, ... */
const PARAMETERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["SEL", ["G", "IN0", "IN1"]],
  ["LIMIT", ["MN", "IN", "MX"]],
  ["ABS", ["IN"]],
  ...["SHL", "SHR", "ROL", "ROR"].map((f): [string, string[]] => [
    f,
    ["IN", "N"],
  ]),
]);

/**
 * The arguments of a call of the standard function `name` in its parameters'
 * order; undefined where some are named and do not fill the first ones once.
 */
function argumentsInOrder(
  name: string,
  args: FunctionCallExpression["arguments"],
): Expression[] | undefined {
  if (args.every((a) => a.name === undefined)) return args.map((a) => a.value);
  const names =
    PARAMETERS.get(name) ??
    (name === "MUX"
      ? args.map((_, i) => (i === 0 ? "K" : `IN${i - 1}`))
      : args.map((_, i) => `IN${i + 1}`));
  const ordered = names.map(
    (n) => args.find((a) => a.name?.toUpperCase() === n)?.value,
  );
  return ordered.length === args.length &&
    ordered.every((v): v is Expression => v !== undefined)
    ? ordered
    : undefined;
}

/**
 * Whether `value` is what a variable of the type `typeName` holds: false when
 * it is outside the range of the integer or bit-string type the name comes to
 * (through `unit`'s aliases and subranges), so it would wrap.
 */
function holdsValue(
  unit: CompilationUnit,
  typeName: string,
  value: number,
  libraries: readonly StlibArchive[],
): boolean {
  const range = valueRange(baseTypeName(unit, typeName, libraries));
  if (range === undefined) return true;
  const v = BigInt(value);
  return v >= range.min && v <= range.max;
}

/**
 * The value of each `VAR_GLOBAL CONSTANT` of `unit` whose initial value folds
 * to one (constants, enumeration values and `supplied` included), by
 * upper-case name. A value outside the constant's integer type (it wraps) is
 * left out.
 */
export function globalConstantValues(
  unit: CompilationUnit,
  supplied: Readonly<Record<string, number>> = {},
  sizes?: TypeSizeOptions,
  /** The libraries whose constants the values may name. */
  libraries: readonly StlibArchive[] = [],
  signs: SignRules = {},
): Map<string, RecordedConstant> {
  const resolver = new BoundResolver(
    unit,
    supplied,
    libraryConstantTable(libraries),
    undefined,
    libraryEnumValueTable(libraries),
    undefined,
    sizes,
    libraries,
    signs,
  );
  const out = new Map<string, RecordedConstant>();
  for (const block of unit.globalVarBlocks) {
    if (!block.isConstant) continue;
    for (const decl of block.declarations) {
      const value = resolver.record(decl);
      if (value === undefined) continue;
      for (const name of decl.names) out.set(name.toUpperCase(), value);
    }
  }
  return out;
}

/** The length a refused STRING goes on with: the default one, so no literal is called too long. */
const REFUSED_LENGTH = 254;

/** The longest text whose length and positions LEN and FIND give, as an INT. */
const MAX_INT_LENGTH = 32767;

/** How `resolveArrayBounds` treats what the sources leave to it. */
export interface BoundOptions {
  /** A constant hidden by a variable of its name is an error (iec-3, --strict), else a warning. */
  hiddenConstantIsError?: boolean;
  /** Upper-cased names of the libraries' C++ constants (an archive's `globalConstants`). */
  libraryConstantNames?: ReadonlySet<string>;
  /** Upper-cased library FUNCTION names → their parameter lists (to detect conversion shadows). */
  libraryFunctionParams?: ReadonlyMap<
    string,
    ReadonlyArray<ReadonlyArray<{ type: string; direction: string }>>
  >;
  /** Upper-cased library enumeration member names → recorded values (null when unavailable). */
  libraryEnumValues?: ReadonlyMap<string, LibraryEnumValue | null>;
  /** What the error on an ARRAY without elements adds, without the feature empty_arrays. */
  emptyArrayRefusal?: string | undefined;
  /** Whether list-qualified global-list access is enabled (named_global_lists). */
  namedGlobalLists?: boolean;
  /** The loaded libraries, whose types constants and their elements may have. */
  libraries?: readonly StlibArchive[] | undefined;
  /** Set with the feature sizeof_bounds. */
  sizes?: TypeSizeOptions | undefined;
  /** The message for an operator on an enumeration's value without the feature enum_integer_ops. */
  enumOperationRefusal?: ((construct: string) => string) | undefined;
  /** How `-` and NOT of a typed integer constant are computed. */
  signs?: SignRules | undefined;
  /** An enumeration value past its base type is stored by its low bits (enum_bit_patterns). */
  enumBitPatterns?: boolean | undefined;
  /** The message for `STRING(n + 1)` without the feature string_length_expressions. */
  stringLengthRefusal?: string | undefined;
  /** The message for `STRING(K)` where a length is a number only (iec-3). */
  stringLengthNameRefusal?: string | undefined;
  /**
   * A library FUNCTION_BLOCK's member names, base and declaring library, by
   * upper-case name; `fromLibrary` is the library naming the block whose base
   * is asked for.
   */
  libraryBase?: (
    upper: string,
    fromLibrary?: string,
    fromBlock?: string,
  ) =>
    | {
        members: readonly string[];
        /** Its constants by upper-case name, empty when the archive records no value. */
        constants?: ReadonlyMap<string, RecordedConstant>;
        extends?: string;
        library?: string;
      }
    | undefined;
}

/**
 * The declaration level of `base` and of each further EXTENDS base (the
 * furthest first), in the sources and the libraries: a member of a base is in
 * scope in the derived block.
 */
function inheritedScope(
  base: string | undefined,
  unit: CompilationUnit,
  libraryBase: BoundOptions["libraryBase"],
): ScopeLevel[] {
  const levels: ScopeLevel[] = [];
  const seen = new Set<string>();
  let library: string | undefined;
  let ownerBlock: string | undefined;
  let current = base?.toUpperCase();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const upper: string = current;
    const own = blockNamed(unit, upper);
    if (own !== undefined) {
      levels.unshift({ blocks: own.varBlocks });
      library = undefined;
      ownerBlock = undefined;
      current = own.extends?.toUpperCase();
      continue;
    }
    const lib = libraryBase?.(upper, library, ownerBlock);
    if (lib === undefined) break;
    const members = new Map<string, RecordedConstant | typeof VARIABLE>();
    for (const m of lib.members) members.set(m.toUpperCase(), VARIABLE);
    for (const [name, value] of lib.constants ?? []) members.set(name, value);
    levels.unshift({ members });
    library = lib.library;
    ownerBlock = upper;
    current = lib.extends?.toUpperCase();
  }
  return levels;
}

/**
 * Give every ARRAY of `unit` integer bounds. Mutates `unit`. `supplied` are
 * the caller's global constants. Returns one error per bound that is not a
 * constant.
 */
export function resolveArrayBounds(
  unit: CompilationUnit,
  supplied: Readonly<Record<string, number>> = {},
  /** Library constants by upper-case name (`libraryConstantTable`). */
  libraryConstants: ReadonlyMap<string, LibraryConstant> = new Map(),
  options: BoundOptions = {},
): CompileError[] {
  const errors: CompileError[] = [];
  const resolver = new BoundResolver(
    unit,
    supplied,
    libraryConstants,
    options.libraryFunctionParams,
    options.libraryEnumValues,
    options.namedGlobalLists ?? true,
    options.sizes,
    options.libraries,
    options.signs,
    options.enumBitPatterns === true,
  );
  const sharedNote = (name: string): string =>
    `'${name}' is declared by more than one library, so it carries no value here`;
  const memberNote = (name: string): string =>
    `'${name}' is a constant of a library FUNCTION_BLOCK, which carries no value here`;
  const noValue = (name: string): string =>
    libraryConstants.get(name.split(".")[0]!.toUpperCase())?.recorded === false
      ? `'${name}' is a library constant, which carries no value here`
      : notConstant(name);
  const sizeofNote = (unknown: string): string | undefined =>
    !/^X?SIZEOF\(/i.test(unknown)
      ? undefined
      : options.sizes === undefined
        ? `${unknown} in a constant expression needs the feature sizeof_bounds`
        : /^X/i.test(unknown) && !options.sizes.vendorOperators
          ? `XSIZEOF needs the feature ${FEATURES.vendor_operators.id}`
          : `the size of ${unknown} is not known here`;
  /** `the size of SIZEOF(PVOID) is not known here`, without the feature. */
  const namesPlatformType = (message: string): boolean => {
    const type = /the size of \w+\((\w+)\) is not known here$/.exec(message);
    return (
      type !== null &&
      options.sizes?.platformTypes === false &&
      platformTypeTarget(type[1]!) !== undefined
    );
  };
  const diagnostic = (
    expr: { sourceSpan: Expression["sourceSpan"] },
    message: string,
    severity: "error" | "warning" = "error",
  ): CompileError => ({
    message,
    line: expr.sourceSpan.startLine,
    column: expr.sourceSpan.startCol,
    severity,
    ...(expr.sourceSpan.file !== undefined
      ? { file: expr.sourceSpan.file }
      : {}),
    ...(namesPlatformType(message)
      ? { suggestion: acceptedWith(FEATURES.platform_types) }
      : {}),
  });
  // An enumeration whose members never settle names no value: a cycle
  if (resolver.enumUnsettled !== undefined) {
    errors.push(
      diagnostic(
        { sourceSpan: resolver.enumUnsettled.span },
        `The value of an enumeration member of '${resolver.enumUnsettled.name}' depends on itself: it has no constant value`,
      ),
    );
  }
  /** Refuse an operator on an enumeration's value in constant `expr`, with the feature off. */
  const refuseEnumOperation = (expr: Expression): boolean => {
    const refusal = options.enumOperationRefusal;
    const found = refusal && resolver.enumerationOperation(expr);
    if (found === undefined) return false;
    const { operator, operand } = found;
    // An inline enumeration's value was written by its bare name
    const names = [operand.name, ...operand.fieldAccess].filter(
      (n) => !n.toUpperCase().startsWith("__INLINE_ENUM_"),
    );
    const written = names.join(operand.typedLiteral === true ? "#" : ".");
    errors.push(
      diagnostic(
        operand,
        refusal!(
          `'${operator}' on the enumeration value '${written}' in a constant`,
        ),
      ),
    );
    return true;
  };
  // A constant of the sources hidden by a variable gives the bound as before:
  // a warning, an error under iec-3 and --strict
  const evaluate = (expr: Expression, what: string): Evaluated => {
    resolver.takeHidden();
    const result = resolver.evaluate(expr);
    if (!("value" in result)) return result;
    for (const name of resolver.takeHidden()) {
      errors.push(
        options.hiddenConstantIsError === true
          ? diagnostic(
              expr,
              `The bounds of ${what} must be integer constants: '${name}' is a variable here, which hides the constant '${name}'`,
            )
          : diagnostic(
              expr,
              `'${name}' in the bounds of ${what} is a variable here, which hides the constant '${name}'; the constant's value is used`,
              "warning",
            ),
      );
    }
    if (refuseEnumOperation(expr)) return result;
    if (options.hiddenConstantIsError === true) {
      for (const { operand, message } of resolver.integerBitOperands(expr)) {
        errors.push(diagnostic(operand, message));
      }
    }
    return result;
  };
  const warnedBounds = new WeakSet<Expression>();
  const bound = (expr: Expression): number | undefined => {
    const result = evaluate(expr, "an ARRAY");
    // A bound of constants is used exactly (a sum past 2^53 is not a double)
    const exact = resolver.exact(expr);
    const value =
      exact !== undefined
        ? exactNumber(exact)
        : "value" in result && Number.isSafeInteger(result.value)
          ? result.value
          : undefined;
    if (value !== undefined) {
      const past = warnedBounds.has(expr) ? undefined : resolver.overflow(expr);
      if (past !== undefined) {
        warnedBounds.add(expr);
        errors.push(
          diagnostic(
            expr,
            `The ARRAY bound computes ${past.value}, outside ${past.type}, the type of its constants: a statement wraps it, a bound does not`,
            "warning",
          ),
        );
      }
      return value;
    }
    if (exact !== undefined || "value" in result) {
      errors.push(
        diagnostic(
          expr,
          `The ARRAY bound ${exact ?? "here"} is not supported: past 2^53 (9007199254740992) not every bound can be held exactly`,
        ),
      );
      return undefined;
    }
    const reason =
      sizeofNote(result.unknown) ??
      (result.shared === true
        ? sharedNote(result.unknown)
        : result.libraryMember === true
          ? memberNote(result.unknown)
          : noValue(result.unknown));
    errors.push(
      diagnostic(
        expr,
        `The bounds of an ARRAY must be integer constants: ${reason}`,
      ),
    );
    return undefined;
  };
  const literal = (expr: Expression, value: number): Expression => ({
    kind: "LiteralExpression",
    sourceSpan: expr.sourceSpan,
    literalType: "INT",
    value,
    rawValue: String(value),
  });
  /** A dimension whose upper bound is one below its lower one has no element (empty_arrays); further below is an error. */
  const checkRange = (
    { startLine, startCol, file }: Expression["sourceSpan"],
    start: number,
    end: number,
  ): void => {
    const refusal = options.emptyArrayRefusal;
    if (end >= start || (refusal === undefined && end === start - 1)) return;
    errors.push({
      message:
        `The upper bound ${end} of an ARRAY dimension is below its lower bound ${start}` +
        (end < start - 1 ? "" : `; ${refusal}`),
      line: startLine,
      column: startCol,
      severity: "error",
      ...(file !== undefined ? { file } : {}),
    });
  };
  const inline = (type: TypeReference): void => {
    const pending = type.unresolvedArray;
    if (pending === undefined) return;
    delete type.unresolvedArray;
    const dims: Array<{ start: number; end: number }> = [];
    for (const dim of pending.dimensions) {
      const start = bound(dim.start);
      const end = bound(dim.end);
      if (start === undefined || end === undefined) {
        delete type.elementTypeName;
        return;
      }
      dims.push({ start, end });
    }
    type.arrayDimensions = dims;
  };
  // STRING(N) / WSTRING(N) with N an ST constant: its value, which the C++
  // type needs as a constant expression.
  // In a TYPE or a VAR_GLOBAL only a global constant is in scope.
  let globalScope = false;
  /** The POU whose names the element TYPE being resolved reads (lower-inline-array-elements.ts). */
  let elementScope: string | undefined;
  /** The CONFIGURATION declaring a constant `name`, if any. */
  const configurationOf = (name: string): string | undefined => {
    const upper = name.toUpperCase();
    return unit.configurations.find((c) =>
      c.varBlocks.some(
        (b) =>
          b.isConstant &&
          b.declarations.some((d) =>
            d.names.some((n) => n.toUpperCase() === upper),
          ),
      ),
    )?.name;
  };
  /** Why `name` of a CONFIGURATION's constant cannot be used where it is written. */
  const configurationNote = (name: string, config: string): string =>
    `'${name}' is a constant of CONFIGURATION '${config}', which a ${
      globalScope
        ? "TYPE or file-level VAR_GLOBAL cannot name"
        : "POU names only through VAR_EXTERNAL CONSTANT"
    }`;
  const notConstant = (name: string): string => {
    const config =
      resolver.namesVariable(name) || resolver.namesLocalVariable(name)
        ? undefined
        : configurationOf(name);
    return config !== undefined
      ? configurationNote(name, config)
      : `'${name}' is not a constant`;
  };
  /** The value of a constant that stays a name in the C++, a supplied one or a library's. */
  const namedLength = (name: string): number | undefined => {
    const upper = name.toUpperCase();
    for (const constants of [
      supplied,
      ...(options.libraries ?? []).map((a) => a.globalConstants ?? {}),
    ]) {
      const entry = Object.entries(constants).find(
        ([key]) => key.toUpperCase() === upper,
      );
      if (entry !== undefined) return Number(entry[1]);
    }
    return undefined;
  };
  /** Warn of a string longer than the INT of LEN and FIND counts. */
  const warnPastInt = (
    type: TypeReference,
    written: number | string | undefined,
    name: string,
  ): void => {
    const length = typeof written === "string" ? namedLength(written) : written;
    if (length === undefined || length <= MAX_INT_LENGTH) return;
    errors.push(
      diagnostic(
        type,
        `A ${name.toUpperCase()} of ${length} characters is longer than LEN and FIND can count: they give an INT, which stays at ${MAX_INT_LENGTH} for a longer text or a position behind that`,
        "warning",
      ),
    );
  };
  const stringLength = (type: TypeReference): void => {
    const length = (name: string, written: string): number | string => {
      if (options.stringLengthNameRefusal !== undefined) {
        errors.push(diagnostic(type, options.stringLengthNameRefusal));
        const refused = resolver.stringLength(name, type.ownList) ?? 0;
        return refused > 0 ? refused : REFUSED_LENGTH;
      }
      const value = resolver.stringLength(name, type.ownList);
      if (value !== undefined) return value;
      if (name.startsWith(".")) {
        const bare = name.slice(1);
        if (!resolver.namesLocal(bare) && !resolver.namesLocalVariable(bare)) {
          return length(bare, written);
        }
      }
      if (resolver.isOwnName(name, type.ownList)) {
        errors.push(
          diagnostic(
            type,
            `The length of ${written}(${name}) must be an integer constant whose value is known here: '${name}' has none`,
          ),
        );
        return REFUSED_LENGTH;
      }
      // The element TYPE of an array of arrays is declared outside its POU,
      // where none of the POU's names is in scope
      if (elementScope !== undefined && resolver.namesLocal(name)) {
        errors.push(
          diagnostic(
            type,
            `The length of ${written}(${name}) in the element of an array of arrays must be an integer constant whose value is known here: '${name}' of '${elementScope}' has none`,
          ),
        );
        return REFUSED_LENGTH;
      }
      // The C++ template argument must be a constant expression, which the
      // C++ of no declared name is (a supplied constant's is)
      if (
        name.startsWith(".") ||
        resolver.namesLocal(name) ||
        resolver.namesLocalVariable(name) ||
        (resolver.namesSourceGlobal(name) &&
          options.libraryConstantNames?.has(name.toUpperCase()) !== true)
      ) {
        errors.push(
          diagnostic(
            type,
            `The length of ${written}(${name}) must be an integer constant whose value is known here: '${name}' has none`,
          ),
        );
        return REFUSED_LENGTH;
      }
      const libraryKind = resolver.libraryConstantKind(name);
      const cppConstant =
        options.libraryConstantNames?.has(name.toUpperCase()) === true &&
        libraryKind !== "shared";
      const libraryNote =
        libraryKind === "shared"
          ? `'${name}' is declared by more than one library, so it carries no value here`
          : libraryKind === "single"
            ? `'${name}' is a library constant, which carries no value here`
            : undefined;
      if (globalScope && !resolver.namesSupplied(name) && !cppConstant) {
        const config = configurationOf(name);
        errors.push(
          diagnostic(
            type,
            `The length of ${written}(${name}) must be an integer constant: ${
              config !== undefined
                ? configurationNote(name, config)
                : libraryNote !== undefined
                  ? libraryNote
                  : `'${name}' is no file-level or library global constant, the only constants a TYPE or file-level VAR_GLOBAL can name`
            }`,
          ),
        );
      }
      // In a POU only a supplied or library C++ constant can stand as a
      // template argument by its name.
      if (!globalScope && !resolver.namesSupplied(name) && !cppConstant) {
        const config = configurationOf(name);
        errors.push(
          diagnostic(
            type,
            `The length of ${written}(${name}) must be an integer constant whose value is known here: ${
              resolver.namesEnumValue(name)
                ? `'${name}' is an enumeration value`
                : config !== undefined
                  ? configurationNote(name, config)
                  : libraryNote !== undefined
                    ? libraryNote
                    : `'${name}' is not declared`
            }`,
          ),
        );
        return REFUSED_LENGTH;
      }
      const given = resolver.suppliedValue(name);
      if (given !== undefined && given < 1) {
        errors.push(
          diagnostic(
            type,
            `The length of ${written}(${name}) must be at least 1, not ${given}`,
          ),
        );
        return REFUSED_LENGTH;
      }
      return name;
    };
    const written = (expr: Expression): number => {
      if (options.stringLengthRefusal !== undefined) {
        errors.push(diagnostic(expr, options.stringLengthRefusal));
        const refused = resolver.evaluate(expr);
        return "value" in refused &&
          Number.isInteger(refused.value) &&
          refused.value > 0
          ? refused.value
          : REFUSED_LENGTH;
      }
      const result = evaluate(expr, "a STRING");
      if ("value" in result && Number.isInteger(result.value)) {
        if (result.value > 0) return result.value;
        errors.push(
          diagnostic(
            expr,
            `The length of a STRING must be at least 1, not ${result.value}`,
          ),
        );
        return REFUSED_LENGTH;
      }
      errors.push(
        diagnostic(
          expr,
          `The length of a STRING must be an integer constant whose value is known here: ${
            "unknown" in result
              ? (sizeofNote(result.unknown) ??
                (result.shared === true
                  ? sharedNote(result.unknown)
                  : result.libraryMember === true
                    ? memberNote(result.unknown)
                    : noValue(result.unknown)))
              : `it is ${result.value}`
          }`,
        ),
      );
      return REFUSED_LENGTH;
    };
    if (type.lengthExpression !== undefined) {
      type.maxLength = written(type.lengthExpression);
      delete type.lengthExpression;
    }
    if (type.elementLengthExpression !== undefined) {
      type.elementMaxLength = written(type.elementLengthExpression);
      delete type.elementLengthExpression;
    }
    if (typeof type.maxLength === "string") {
      type.maxLength = length(type.maxLength, type.name.toUpperCase());
    }
    if (typeof type.elementMaxLength === "string") {
      type.elementMaxLength = length(
        type.elementMaxLength,
        (type.elementTypeName ?? "STRING").toUpperCase(),
      );
    }
    const atLeastOne = (
      value: number | string | undefined,
      name: string,
    ): number | string | undefined => {
      if (typeof value !== "number" || value > 0) return value;
      errors.push(
        diagnostic(
          type,
          `The length of a ${name.toUpperCase()} must be at least 1, not ${value}`,
        ),
      );
      return REFUSED_LENGTH;
    };
    const own = atLeastOne(type.maxLength, type.name);
    if (own !== undefined) type.maxLength = own;
    const element = atLeastOne(
      type.elementMaxLength,
      type.elementTypeName ?? "STRING",
    );
    if (element !== undefined) type.elementMaxLength = element;
    warnPastInt(type, type.maxLength, type.name);
    warnPastInt(type, type.elementMaxLength, type.elementTypeName ?? "STRING");
  };
  // A subrange's bounds naming constants: their values, which the C++
  // `constexpr` bounds need. A name that is no constant is an error.
  const reported = new Set<Expression>();
  const subrange = (def: SubrangeDefinition): void => {
    resolver.noteStoredTypes(def);
    const range = valueRange(
      baseTypeName(unit, def.baseType.name, options.libraries),
    );
    // A value past 2^53, exact; undefined when its base type does not hold it
    const exact = (expr: Expression): Expression | undefined => {
      const value = resolver.exact(expr);
      return value === undefined ||
        range === undefined ||
        value < range.min ||
        value > range.max
        ? undefined
        : exactLiteral(expr, value);
    };
    for (const key of ["lowerBound", "upperBound"] as const) {
      const expr = def[key];
      // A plain literal is its own value; a typed one may be a bit pattern
      if (reported.has(expr)) continue;
      if (
        expr.kind === "LiteralExpression" &&
        expr.literalType === "INT" &&
        expr.typePrefix === undefined
      ) {
        continue;
      }
      // A bound naming a constant or with a typed literal (`INT#1 + 2`) is
      // folded; one of untyped literals keeps its exact text
      let named = false;
      let typed = false;
      walkAST(expr, (node) => {
        // A name, a call (`INT_TO_DINT(4)`) or a literal that is no integer
        if (
          node.kind === "VariableExpression" ||
          node.kind === "FunctionCallExpression" ||
          (node.kind === "LiteralExpression" &&
            (node as LiteralExpression).literalType !== "INT")
        ) {
          named = true;
        }
        if (
          node.kind === "LiteralExpression" &&
          (node as LiteralExpression).typePrefix !== undefined
        ) {
          typed = true;
        }
      });
      if (!named) {
        const folded = typed ? exact(expr) : undefined;
        if (folded !== undefined) def[key] = folded;
        continue;
      }
      const result = evaluate(expr, "a subrange");
      if ("value" in result) {
        // A constant's exact value may differ from its double (`SINT#16#FF`)
        const folded =
          exact(expr) ??
          (Number.isSafeInteger(result.value)
            ? literal(expr, result.value)
            : undefined);
        if (folded !== undefined) def[key] = folded;
        else {
          // Past 2^53 with no exact value its base type holds: the C++
          // `constexpr` bound could not be written
          reported.add(expr);
          errors.push(
            diagnostic(
              expr,
              `The bounds of a subrange must be integer constants of its base type ${def.baseType.name}: this bound has no exact value in it`,
            ),
          );
        }
        continue;
      }
      reported.add(expr);
      const entry = libraryConstants.get(result.unknown.toUpperCase());
      errors.push({
        message: `The bounds of a subrange must be integer constants: ${
          sizeofNote(result.unknown) ??
          (entry !== undefined && !entry.recorded
            ? `'${result.unknown}' is a library constant, which carries no value here`
            : result.shared === true
              ? sharedNote(result.unknown)
              : result.libraryMember === true
                ? memberNote(result.unknown)
                : notConstant(result.unknown))
        }`,
        line: expr.sourceSpan.startLine,
        column: expr.sourceSpan.startCol,
        severity: "error",
        ...(expr.sourceSpan.file !== undefined
          ? { file: expr.sourceSpan.file }
          : {}),
      });
    }
  };
  /** A file-level VAR_GLOBAL CONSTANT's initial value, an enum value may name it. */
  const globalConstantInitializer = (name: string): Expression | undefined => {
    const upper = name.toUpperCase();
    for (const block of unit.globalVarBlocks) {
      if (!block.isConstant) continue;
      for (const decl of block.declarations) {
        if (decl.names.some((n) => n.toUpperCase() === upper)) {
          return decl.initialValue;
        }
      }
    }
    return undefined;
  };
  /** The literal behind the name of a global constant of the character type `type`. */
  const characterConstant = (
    expr: Expression,
    type: string,
  ): Expression | undefined => {
    let value: Expression | undefined = expr;
    for (let depth = 0; value !== undefined && depth < 32; depth++) {
      while (value.kind === "ParenthesizedExpression") value = value.expression;
      if (value.kind === "LiteralExpression") {
        return depth > 0 && characterLiteral(value) !== undefined
          ? { ...value, sourceSpan: expr.sourceSpan }
          : undefined;
      }
      if (
        value.kind !== "VariableExpression" ||
        value.fieldAccess.length > 0 ||
        value.subscripts.length > 0 ||
        value.isDereference ||
        resolver.nonIntegerType(value) !== type
      ) {
        return undefined;
      }
      value = globalConstantInitializer(value.name);
    }
    return undefined;
  };
  /**
   * What `name` is in `scope`, at the innermost level declaring it: null for a
   * variable or a constant without a value; for a constant its initial value
   * and the levels that is read in, or the value itself of a library base's
   * and of a `VAR_EXTERNAL CONSTANT`.
   */
  const localConstant = (
    name: string,
    scope: Scope,
  ):
    | { initial: Expression; scope: Scope }
    | { value: number }
    | null
    | undefined => {
    const upper = name.toUpperCase();
    for (let i = scope.length - 1; i >= 0; i--) {
      const level = scope[i]!;
      const member = level.members?.get(upper);
      if (member !== undefined) {
        return member === VARIABLE ? null : (recordedInteger(member) ?? null);
      }
      for (const block of level.blocks ?? []) {
        const decl = block.declarations.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (decl === undefined) continue;
        if (!block.isConstant) return null;
        if (decl.initialValue !== undefined) {
          return { initial: decl.initialValue, scope: scope.slice(0, i + 1) };
        }
        const value =
          block.blockType === "VAR_EXTERNAL"
            ? resolver.externalConstant(upper)
            : undefined;
        return value === undefined ? null : { value };
      }
    }
    return undefined;
  };
  /** The initial value `name` stands for in `scope` and the levels it is read in. */
  const constantInitializer = (
    name: string,
    scope: Scope,
  ): { initial: Expression; scope: Scope } | undefined => {
    const local = localConstant(name, scope);
    if (local !== undefined) {
      return local !== null && "initial" in local ? local : undefined;
    }
    const initial = globalConstantInitializer(name);
    return initial === undefined ? undefined : { initial, scope: [] };
  };
  /** The integer a constant expression of the owning POU's scope evaluates to. */
  const localInteger = (
    expr: Expression,
    scope: Scope,
    depth = 0,
  ): number | undefined => {
    if (depth > 32) return undefined;
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return localInteger(expr.expression, scope, depth + 1);
      case "UnaryExpression": {
        const v = localInteger(expr.operand, scope, depth + 1);
        if (v === undefined) return undefined;
        return expr.operator === "-"
          ? -v
          : expr.operator === "+"
            ? v
            : undefined;
      }
      case "LiteralExpression": {
        if (expr.literalType !== "INT") return undefined;
        // A typed literal is a bit pattern (`SINT#16#FF` is -1)
        const exact = exactIntegerValue(expr);
        if (exact !== undefined && Number.isSafeInteger(Number(exact))) {
          return Number(exact);
        }
        return Number.isInteger(expr.value) ? Number(expr.value) : undefined;
      }
      case "VariableExpression": {
        if (expr.fieldAccess.length > 0 || expr.subscripts.length > 0) {
          return undefined;
        }
        const local = localConstant(expr.name, scope);
        if (local !== undefined && local !== null && "value" in local) {
          return local.value;
        }
        const named = constantInitializer(expr.name, scope);
        return named === undefined
          ? undefined
          : localInteger(named.initial, named.scope, depth + 1);
      }
      case "BinaryExpression": {
        const chain = leftChain(expr);
        let l = localInteger(chain[0]!.left, scope, depth + 1);
        for (const { operator, right } of chain) {
          const r = localInteger(right, scope, depth + 1);
          if (l === undefined || r === undefined) return undefined;
          if (operator === "+") l += r;
          else if (operator === "-") l -= r;
          else if (operator === "*") l *= r;
          else if (operator === "MOD" && r !== 0) l %= r;
          else if (operator === "**" && r >= 0) l **= r;
          else if (operator === "/" && r !== 0) l = Math.trunc(l / r);
          else return undefined;
        }
        return l;
      }
      default:
        return undefined;
    }
  };
  /** Whether `name` is declared by the sources at `scope` (hiding a library name). */
  const sourceDeclaration = (name: string, scope: Scope): boolean =>
    localConstant(name, scope) !== undefined ||
    constantInitializer(name, scope) !== undefined ||
    resolver.namesVariable(name) ||
    resolver.namesLocalVariable(name) ||
    resolver.namesLocal(name) ||
    resolver.namesSourceGlobal(name);
  /** Whether `expr` reaches a cyclic member of the enumeration being checked. */
  const dependsOnEnumCycle = (
    expr: Expression,
    scope: Scope,
    depth = 0,
    seen: Set<Expression> = new Set(),
    ownPath: ReadonlySet<string> = new Set(),
  ): boolean => {
    if (depth > 32) return false;
    let cyclic = false;
    walkAST(expr, (node) => {
      if (cyclic) return false;
      if (node.kind !== "VariableExpression") return true;
      const v = node as VariableExpression;
      const enumRef = resolver.enumReference(v);
      if (enumRef !== undefined) {
        if (!enumRef.known) {
          if (enumRef.cyclic === true) {
            cyclic = true;
            return false;
          }
          const key = enumRef.key;
          if (key !== undefined) {
            if (ownPath.has(key)) {
              cyclic = true;
              return false;
            }
            const memberExpr = resolver.enumMemberExpression(key);
            if (memberExpr !== undefined && !seen.has(memberExpr)) {
              const nextPath = new Set(ownPath);
              nextPath.add(key);
              const nextSeen = new Set(seen);
              nextSeen.add(memberExpr);
              if (
                dependsOnEnumCycle(
                  memberExpr,
                  scope,
                  depth + 1,
                  nextSeen,
                  nextPath,
                )
              ) {
                cyclic = true;
                return false;
              }
            }
          }
        }
        return false;
      }
      if (
        v.fieldAccess.length > 0 ||
        v.subscripts.length > 0 ||
        v.isDereference
      ) {
        return true;
      }
      const named = constantInitializer(v.name, scope);
      if (named === undefined || seen.has(named.initial)) return true;
      seen.add(named.initial);
      if (
        dependsOnEnumCycle(named.initial, named.scope, depth + 1, seen, ownPath)
      ) {
        cyclic = true;
        return false;
      }
      return true;
    });
    return cyclic;
  };
  /** The first source constant/variable in `expr` whose value cannot fold, if any. */
  const invalidConstantName = (
    expr: Expression,
    scope: Scope,
    depth = 0,
    seen: Set<Expression> = new Set(),
  ): string | undefined => {
    if (depth > 32) return undefined;
    let bad: string | undefined;
    walkAST(expr, (node) => {
      if (bad !== undefined) return false;
      if (node.kind !== "VariableExpression") return true;
      const v = node as VariableExpression;
      let enumRef = resolver.enumReference(v);
      if (enumRef?.library === true && sourceDeclaration(v.name, scope)) {
        enumRef = undefined;
      }
      if (enumRef !== undefined) {
        if (!enumRef.known && enumRef.cyclic !== true) {
          bad =
            v.fieldAccess.length === 1
              ? `${v.name}.${v.fieldAccess[0]}`
              : v.name;
          return false;
        }
        return false;
      }
      if (
        v.fieldAccess.length > 0 &&
        resolver.namesGlobalList(v.name) &&
        resolver.exact(v) === undefined
      ) {
        bad = [v.name, ...v.fieldAccess].join(".");
        return false;
      }
      // `X.K` that names no list, enumeration or constant's member
      if (
        v.fieldAccess.length > 0 &&
        v.subscripts.length === 0 &&
        !v.isDereference &&
        resolver.exact(v) === undefined &&
        "unknown" in resolver.evaluate(v)
      ) {
        bad = [v.name, ...v.fieldAccess].join(".");
        return false;
      }
      if (
        v.fieldAccess.length > 0 ||
        v.subscripts.length > 0 ||
        v.isDereference
      ) {
        return true;
      }
      const local = localConstant(v.name, scope);
      if (local === null) {
        bad = v.name;
        return false;
      }
      let initial: Expression | undefined;
      let initScope: Scope = scope;
      if (local !== undefined) {
        if ("value" in local) return true;
        initial = local.initial;
        initScope = local.scope;
      } else {
        if (
          resolver.namesVariable(v.name) ||
          resolver.namesLocalVariable(v.name)
        ) {
          bad = v.name;
          return false;
        }
        initial = globalConstantInitializer(v.name);
        initScope = [];
        if (initial === undefined) {
          if (resolver.namesSourceGlobal(v.name)) {
            bad = v.name;
            return false;
          }
          return true;
        }
      }
      if (seen.has(initial)) return true;
      seen.add(initial);
      if (
        invalidConstantName(initial, initScope, depth + 1, seen) !== undefined
      ) {
        bad = v.name;
        return false;
      }
      return true;
    });
    return bad;
  };
  const reportedEnumValue = new Set<string>();
  const checkedEnums = new WeakSet<EnumDefinition>();
  const checkEnum = (
    def: EnumDefinition,
    where: string,
    scope: Scope = [],
  ): void => {
    // The full-unit walk reaches a POU's enum again with no scope
    if (checkedEnums.has(def)) return;
    checkedEnums.add(def);
    const reportedBefore = errors.length;
    resolver.setEnumContext(def);
    let previousResolved: bigint | undefined = undefined;
    const report = (
      at: Expression | EnumMember,
      message: string,
      suggestion?: string,
    ): void => {
      const span = at.sourceSpan;
      const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
      if (reportedEnumValue.has(key)) return;
      reportedEnumValue.add(key);
      errors.push({
        ...diagnostic(at, message),
        ...(suggestion !== undefined ? { suggestion } : {}),
      });
    };
    const names = new Set<string>();
    for (const member of def.members) {
      const upper = member.name.toUpperCase();
      if (names.has(upper)) {
        report(member, `'${member.name}' is named twice in ${where}`);
      }
      names.add(upper);
    }
    // A base that is no integer type is refused by the analyzer. Without a
    // base the values are stored in an INT, or in a DINT where one needs it
    const base = def.baseType?.name ?? "DINT";
    const stored = canonicalElementaryName(
      baseTypeName(unit, base, options.libraries),
    );
    // A character base holds codes: `E : CHAR (A := 'a', B := 66)`
    const characters = stored === "CHAR" || stored === "WCHAR";
    const range = characters
      ? { min: 0n, max: stored === "CHAR" ? 0xffn : 0xffffn }
      : valueRange(stored);
    /** The exact value of the member before; undefined where it is not known. */
    let last: bigint | undefined = -1n;
    let outside = false;
    const checkValue = (
      member: EnumMember,
      value: bigint | undefined,
    ): void => {
      last = value;
      if (value === undefined || range === undefined || outside) return;
      if (value >= range.min && value <= range.max) return;
      outside = true;
      report(
        member.value ?? member,
        `The value ${value} of '${member.name}' in ${where} is outside ${base}`,
        member.value !== undefined &&
          def.baseType !== undefined &&
          !characters &&
          options.enumBitPatterns !== true &&
          storedBitPattern(stored, value) !== undefined
          ? acceptedWith(FEATURES.enum_bit_patterns)
          : undefined,
      );
    };
    /** The value the base type stores for the `written` one. */
    const storedValue = (member: EnumMember, written: bigint): bigint => {
      const bits = resolver.enumBitPattern(def, written);
      if (bits === undefined) return written;
      if (written < 0n) {
        const message = `The value ${written} of '${member.name}' in ${where} is negative: ${base} stores ${bits}`;
        errors.push(diagnostic(member.value ?? member, message, "warning"));
      }
      return bits;
    };
    const fold = (
      member: EnumDefinition["members"][number],
      written: bigint,
    ): void => {
      const value = storedValue(member, written);
      checkValue(member, value);
      member.value = exactLiteral(member.value!, value);
      resolver.recordEnumMember(def, member.name, value);
      previousResolved = value;
    };
    for (const member of def.members) {
      if (member.value === undefined) {
        checkValue(member, last === undefined ? undefined : last + 1n);
        if (previousResolved !== undefined) {
          const value: bigint = previousResolved + 1n;
          resolver.recordEnumMember(def, member.name, value);
          previousResolved = value;
        }
        continue;
      }
      last = undefined;
      if (characters) {
        member.value = characterConstant(member.value, stored) ?? member.value;
      }
      const text = characters ? characterLiteral(member.value) : undefined;
      if (text !== undefined) {
        // Its length and kind are the type checker's (checkEnumTextValues)
        const { units } = charLiteralUnits(text);
        if (units.length === 1) last = BigInt(units[0]!);
        previousResolved = undefined;
        continue;
      }
      const notInteger = resolver.nonIntegerType(member.value);
      if (notInteger !== undefined) {
        report(
          member.value,
          `The value of '${member.name}' in ${where} must be an integer${characters ? " or a character literal" : ""}, not ${notInteger}`,
        );
        previousResolved = undefined;
        continue;
      }
      if (resolver.dividesByZero(member.value)) {
        report(
          member.value,
          `The value of '${member.name}' in ${where} divides by 0: it has no value`,
        );
        previousResolved = undefined;
        continue;
      }
      refuseEnumOperation(member.value);
      resolver.usedLibrary = false;
      const result = resolver.evaluate(member.value);
      let ownName = false;
      walkAST(member.value, (node) => {
        if (node.kind === "VariableExpression") {
          const v = node as VariableExpression;
          ownName ||=
            resolver.ownValue(v) !== undefined ||
            (v.fieldAccess.length === 0 && resolver.namesSupplied(v.name));
        }
      });
      if (
        "value" in result &&
        (resolver.usedLibrary || ownName) &&
        Number.isSafeInteger(result.value)
      ) {
        fold(member, BigInt(result.value));
        continue;
      }
      // A POU-local variable where the C++ enumerator needs a constant
      let localVariable: string | undefined;
      walkAST(member.value, (node) => {
        if (localVariable !== undefined) return false;
        if (node.kind !== "VariableExpression") return true;
        const v = node as VariableExpression;
        const own = resolver.ownValue(v);
        if (own !== undefined) {
          if (!("value" in own)) localVariable = own.unknown;
          return false;
        }
        let enumRef = resolver.enumReference(v);
        if (enumRef?.library === true && sourceDeclaration(v.name, scope)) {
          enumRef = undefined;
        }
        if (enumRef !== undefined) {
          if (!enumRef.known && enumRef.cyclic !== true) {
            localVariable = v.name;
            return false;
          }
          return true;
        }
        if (
          resolver.isQualifiedOnlyInternal(v.name) &&
          localConstant(v.name, scope) === undefined
        ) {
          localVariable = v.name;
          return false;
        }
        if (v.fieldAccess.length > 0 && resolver.namesGlobalList(v.name)) {
          if (resolver.exact(v) === undefined) {
            localVariable = [v.name, ...v.fieldAccess].join(".");
            return false;
          }
          return true;
        }
        // `s.K`: a member of a variable is no constant (`GVL.K` names no variable)
        if (v.fieldAccess.length > 0) {
          if (resolver.namesVariable(v.name)) {
            localVariable = v.name;
            return false;
          }
          return true;
        }
        if (v.subscripts.length > 0) return true;
        const local = localConstant(v.name, scope);
        const constant =
          local === null
            ? false
            : local !== undefined
              ? true
              : constantInitializer(v.name, scope) !== undefined;
        if (!constant) {
          localVariable = v.name;
          return false;
        }
        return true;
      });
      if (localVariable !== undefined) {
        const upper = localVariable.toUpperCase();
        const sourceDeclared =
          resolver.namesVariable(localVariable) ||
          resolver.namesLocalVariable(localVariable) ||
          resolver.namesLocal(localVariable) ||
          resolver.namesSourceGlobal(localVariable) ||
          resolver.namesEnumValue(localVariable);
        const libraryKind =
          !sourceDeclared && libraryConstants.has(upper)
            ? resolver.libraryConstantKind(localVariable)
            : "none";
        const libraryNote =
          "unknown" in result && result.libraryMember === true
            ? memberNote(result.unknown)
            : libraryKind === "shared"
              ? sharedNote(localVariable)
              : libraryKind === "single" &&
                  libraryConstants.get(upper)?.recorded !== true
                ? `'${localVariable}' is a library constant, which carries no value here`
                : undefined;
        const message = `The value of '${member.name}' in ${where} must be a constant expression: ${
          libraryNote ??
          (localConstant(localVariable, scope) === undefined
            ? notConstant(localVariable)
            : `'${localVariable}' is not a constant`)
        }`;
        const span = member.value.sourceSpan;
        const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
        if (!reportedEnumValue.has(key)) {
          reportedEnumValue.add(key);
          errors.push(diagnostic(member.value, message));
        }
        previousResolved = undefined;
        continue;
      }
      const ownKey = resolver.enumMemberKey(def, member.name);
      const ownPath =
        ownKey === undefined ? new Set<string>() : new Set([ownKey]);
      if (dependsOnEnumCycle(member.value, scope, 0, new Set(), ownPath)) {
        if (resolver.enumUnsettled === undefined) {
          const nameMatch = /^enumeration '(.+)'$/.exec(where);
          const enumName = nameMatch?.[1] ?? "inline enumeration";
          const message = `The value of an enumeration member of '${enumName}' depends on itself: it has no constant value`;
          const span = member.value.sourceSpan;
          const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
          if (!reportedEnumValue.has(key)) {
            reportedEnumValue.add(key);
            errors.push(diagnostic(member.value, message));
          }
        }
        previousResolved = undefined;
        continue;
      }
      // The exact value, as the enum's own bound table reads it (`SINT#16#FF`
      // is -1, and a sum past 2^53 keeps its digits)
      const exact = resolver.exact(member.value);
      if (exact !== undefined) {
        fold(member, exact);
        continue;
      }
      // A POU-local name is not in scope where the C++ enumerator is emitted:
      // an integer expression of the POU's constants is folded to its value
      const folded = localInteger(member.value, scope);
      if (folded !== undefined && Number.isSafeInteger(folded)) {
        fold(member, BigInt(folded));
        continue;
      }
      previousResolved = undefined;
      const invalidName = invalidConstantName(member.value, scope);
      if (invalidName !== undefined) {
        const message = `The value of '${member.name}' in ${where} must be a constant expression: '${invalidName}' is not a constant`;
        const span = member.value.sourceSpan;
        const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
        if (!reportedEnumValue.has(key)) {
          reportedEnumValue.add(key);
          errors.push(diagnostic(member.value, message));
        }
        continue;
      }
      // A shift/rotate call (directly or through a constant) is no C++ constant
      const call = shiftRotateCall(member.value, scope, constantInitializer);
      if (call !== undefined) {
        const message = `The value of '${member.name}' in ${where} must be a constant expression: '${call}' is not a C++ constant`;
        const span = member.value.sourceSpan;
        const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
        if (reportedEnumValue.has(key)) continue;
        reportedEnumValue.add(key);
        errors.push(diagnostic(member.value, message));
        continue;
      }
      // Any other call (also through a local constant) is no C++ constant
      let called: string | undefined;
      const findCall = (expr: Expression, at: Scope, depth: number): void => {
        if (called !== undefined || depth > 32) return;
        walkAST(expr, (node) => {
          if (called !== undefined) return false;
          if (node.kind === "FunctionCallExpression") {
            called = (node as FunctionCallExpression).functionName;
            return false;
          }
          if (node.kind === "VariableExpression") {
            const v = node as VariableExpression;
            if (v.fieldAccess.length > 0 || v.subscripts.length > 0)
              return true;
            const named = constantInitializer(v.name, at);
            if (named !== undefined) {
              findCall(named.initial, named.scope, depth + 1);
            }
          }
          return called === undefined;
        });
      };
      findCall(member.value, scope, 0);
      if (called !== undefined) {
        report(
          member.value,
          `The value of '${member.name}' in ${where} must be a constant expression: '${called}' is not a C++ constant`,
        );
        continue;
      }
      const written =
        exactIntegerValue(member.value) ??
        untypedIntegerConstant(member.value)?.value;
      if (
        written !== undefined &&
        resolver.enumBitPattern(def, written) !== undefined
      ) {
        fold(member, written);
        continue;
      }
      checkValue(member, written);
    }
    resolver.setEnumContext(undefined);
    if (
      def.baseType === undefined &&
      errors.slice(reportedBefore).some((e) => e.severity !== "warning")
    ) {
      def.unknownBase = true;
    }
  };
  /** Keep the integer values of `fb`'s constants for a library's manifest (`localConstantValue`). */
  const recordConstants = (
    fb: FunctionBlockDeclaration,
    scope: Scope,
  ): void => {
    resolver.enter(scope);
    for (const block of fb.varBlocks) {
      if (!block.isConstant || block.blockType === "VAR_EXTERNAL") continue;
      for (const decl of block.declarations) {
        LOCAL_VALUES.delete(decl);
        const value = resolver.record(decl);
        if (value !== undefined) LOCAL_VALUES.set(decl, value);
      }
    }
    resolver.takeHidden();
  };

  // A type is resolved once, in the innermost scope that reaches it first
  const resolved = new WeakSet<object>();
  /** Resolve the types under `root` in `scope`. */
  const visit = (
    root: Parameters<typeof walkAST>[0] | undefined,
    scope: Scope,
  ): void => {
    if (root === undefined) return;
    resolver.enter(scope);
    walkAST(root, (node) => {
      if (node.kind !== "TypeReference" || resolved.has(node)) return;
      resolved.add(node);
      inline(node as TypeReference);
      stringLength(node as TypeReference);
      const def = (node as TypeReference).inlineDefinition;
      if (def?.kind === "SubrangeDefinition") subrange(def);
      for (const inlined of [def, (node as TypeReference).elementEnum]) {
        if (inlined?.kind === "EnumDefinition") {
          checkEnum(inlined, "an inline enumeration", scope);
        }
      }
    });
  };

  type Owner = (typeof unit.programs)[number] | FunctionBlockDeclaration;
  /** The levels in scope in a PROGRAM or FUNCTION_BLOCK. */
  const ownerScope = (pou: Owner): Scope => [
    ...inheritedScope(
      "extends" in pou ? pou.extends : undefined,
      unit,
      options.libraryBase,
    ),
    { blocks: pou.varBlocks },
  ];
  /** The levels in scope where a hoisted element TYPE was written, as the loops below enter them. */
  const writtenScope = (at: InlineElementScope): Scope | undefined => {
    const named = <T extends { name: string }>(
      list: readonly T[],
      name: string,
    ): T | undefined =>
      list.find((n) => n.name.toUpperCase() === name.toUpperCase());
    if (at.configuration === true) {
      const config = named(unit.configurations, at.pou);
      return config && [{ blocks: config.varBlocks }];
    }
    const fn = named(unit.functions, at.pou);
    if (fn !== undefined) return [{ blocks: fn.varBlocks }];
    const owner =
      named<Owner>(unit.programs, at.pou) ??
      named<Owner>(unit.functionBlocks, at.pou);
    if (owner === undefined) return undefined;
    const outer = ownerScope(owner);
    if (at.accessor !== undefined) {
      const property =
        "properties" in owner
          ? named(owner.properties, at.accessor.property)
          : undefined;
      const blocks =
        at.accessor.kind === "get"
          ? property?.getterVarBlocks
          : property?.setterVarBlocks;
      return [...outer, { blocks: blocks ?? [] }];
    }
    const method =
      at.method === undefined ? undefined : named(owner.methods, at.method);
    return method === undefined
      ? outer
      : [...outer, { blocks: method.varBlocks }];
  };

  const ownerNamed = (name: string | undefined): string | undefined => {
    if (name === undefined) return undefined;
    const upper = name.toUpperCase();
    return (
      declarationNamed(unit.programs, upper)?.name ??
      blockNamed(unit, upper)?.name
    );
  };
  for (const type of unit.types) {
    // The element of an array of arrays naming a constant: the scope it was
    // written in (lower-inline-array-elements.ts)
    const scoped =
      type.inlineScope === undefined
        ? undefined
        : writtenScope(type.inlineScope);
    resolver.setOwner(
      type.inlineScope?.configuration === true
        ? undefined
        : ownerNamed(type.inlineScope?.pou),
    );
    resolver.enter(scoped ?? []);
    globalScope = scoped === undefined;
    const def = type.definition;
    if (def.kind === "SubrangeDefinition") subrange(def);
    // An enumeration value naming a library constant: its value, as the C++
    // enumerator needs a constant expression
    if (def.kind === "EnumDefinition") {
      checkEnum(def, `enumeration '${type.name}'`);
    }
    if (def.kind === "ArrayDefinition") {
      for (const dim of def.dimensions) {
        if (dim.isVariableLength || !dim.start || !dim.end) continue;
        const start = bound(dim.start);
        const end = bound(dim.end);
        if (start !== undefined) dim.start = literal(dim.start, start);
        if (end !== undefined) dim.end = literal(dim.end, end);
        if (start !== undefined && end !== undefined) {
          checkRange(dim.end.sourceSpan, start, end);
        }
      }
    }
    elementScope = scoped === undefined ? undefined : type.inlineScope!.pou;
    visit(type, scoped ?? []);
    globalScope = false;
    elementScope = undefined;
  }
  globalScope = true;
  resolver.setOwner(undefined);
  for (const block of unit.globalVarBlocks) visit(block, []);
  globalScope = false;
  for (const fn of unit.functions) visit(fn, [{ blocks: fn.varBlocks }]);
  for (const pou of [...unit.programs, ...unit.functionBlocks]) {
    resolver.setOwner(pou.name);
    const scope = ownerScope(pou);
    for (const method of pou.methods) {
      visit(method, [...scope, { blocks: method.varBlocks }]);
    }
    for (const property of "properties" in pou ? pou.properties : []) {
      for (const [blocks, body] of [
        [property.getterVarBlocks, property.getter],
        [property.setterVarBlocks, property.setter],
      ] as const) {
        for (const part of [...(blocks ?? []), ...(body ?? [])]) {
          visit(part, [...scope, { blocks: blocks ?? [] }]);
        }
      }
    }
    visit(pou, scope);
  }
  for (const fb of unit.functionBlocks) {
    resolver.setOwner(fb.name);
    recordConstants(fb, ownerScope(fb));
  }
  for (const config of unit.configurations) {
    resolver.setOwner(undefined);
    visit(config, [{ blocks: config.varBlocks }]);
  }
  // Interfaces and anything else: global constants only.
  resolver.setOwner(undefined);
  visit(unit, []);
  // Every inline ARRAY's resolved bounds
  walkAST(unit, (node) => {
    if (node.kind !== "TypeReference") return;
    const type = node as TypeReference;
    for (const dim of type.arrayDimensions ?? []) {
      checkRange(type.sourceSpan, dim.start, dim.end);
    }
  });
  mergeInlineElementTypes(unit);
  return errors;
}
