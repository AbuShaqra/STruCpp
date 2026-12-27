// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Names in diagnostics as the user declared them.
 *
 * The lexer upper-cases identifiers, so a message built from the AST names
 * `FB_MOTOR` for a block declared `Fb_Motor`. This pass re-spells a quoted
 * name in a message (`'FB_MOTOR'`, `'FB_MOTOR.NCNT'`, ``identifier `R2` ``)
 * with its declared spelling, and the unquoted type names and paths of a few
 * messages (`Cannot assign ST_A to ST_B`, a cycle `A -> B -> A`, a suggested
 * `ADR(O) = ADR(O2)`), and those of an ARRAY type (`ARRAY[0..N] OF T`). Names a library's ST source declares are re-spelled
 * from its archive source, or as its manifest records them; elementary type names, keywords,
 * names with no source and names declared twice in different cases keep the
 * message's spelling.
 */

import { displayInlineElementTypes } from "../frontend/lower-inline-array-elements.js";
import type {
  CompilationUnit,
  TestFile,
  VarDeclaration,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { blanked, replaceStretches } from "../frontend/source-scanner.js";
import { allTokens, tokenize } from "../frontend/lexer.js";
import { respellBundledForms } from "../library/bundled-forms.js";
import { displayDirectAddresses } from "./lower-direct-addresses.js";
import type { CompileError } from "../types.js";
import { ELEMENTARY_TYPES } from "./type-utils.js";
import { StdFunctionRegistry } from "./std-function-registry.js";
import {
  type DeclaredName,
  sourceNameLocator,
  unitDeclaredNames,
  varBlockNames,
} from "./iec3-rules.js";

/** Keyword token names: a quoted keyword in a message is not a declared name. */
let keywordNames: ReadonlySet<string> | undefined;
function isKeyword(upper: string): boolean {
  keywordNames ??= new Set(
    allTokens
      .map((t) => t.name)
      .filter((n) => /^[A-Z_][A-Z0-9_]*$/.test(n) && n !== n.toLowerCase()),
  );
  return keywordNames.has(upper);
}

/** Upper-cased name → declared spelling; `null` when declared in two spellings. */
export type DeclaredSpellings = ReadonlyMap<string, string | null>;

/** The spellings, located in the sources on first use (most runs report no name). */
export type LazySpellings = () => DeclaredSpellings;

/**
 * What the pass needs of a compilation: the spellings, and whether an
 * upper-cased name is a member or parameter of a library POU or standard
 * function (also upper-cased): in a message naming that POU it keeps its
 * spelling, the POU's and not a user declaration of that name.
 */
export interface SpellingContext {
  spellings: LazySpellings;
  /** The unit's names including those that shadow a library name. */
  allSpellings?: LazySpellings;
  isLibraryMember: (pou: string, member: string) => boolean;
  /** A library declares a FUNCTION, FUNCTION_BLOCK, TYPE or INTERFACE of this name. */
  isLibraryPou?: (upper: string) => boolean;
  /** The spelling of the TYPE or POU of this name in the unit, whatever else has the name. */
  typeSpelling?: (upper: string) => string | undefined;
  /** A user STRUCT field or FUNCTION_BLOCK member has this name. */
  isUserMember?: (upper: string) => boolean;
  /** Whether a variable names a user type, a library type, or neither. */
  rootKind?: (upper: string) => "user" | "library" | "unknown";
  /** A name as a library declares it, when its archive has the source or records it. */
  librarySpelling?: (upper: string) => string | null | undefined;
  /** A member or parameter as the library declaring its POU or TYPE spells it. */
  libraryMemberSpelling?: (pou: string, member: string) => string | undefined;
}

/** What one library's archive has of the spellings of its declarations. */
export interface LibrarySpellingSource {
  /** Upper-cased names of its FUNCTIONs, FUNCTION_BLOCKs, TYPEs and INTERFACEs. */
  pous: ReadonlySet<string>;
  /** Its ST source texts. */
  sources: readonly string[];
  /** Manifest `spellings`. */
  recorded?: Readonly<Record<string, string>>;
}

/** The text of the POU, STRUCT or enumeration `upper` in a library's source. */
function declarationText(source: string, upper: string): string | undefined {
  const masked = maskCommentsAndStrings(source);
  const pou = new RegExp(
    `\\b(FUNCTION_BLOCK|FUNCTION|INTERFACE)\\s+(?:(?:ABSTRACT|FINAL|PUBLIC|INTERNAL)\\s+)*${upper}\\b`,
    "i",
  ).exec(masked);
  const type = new RegExp(
    `\\b${upper}\\s*(?:EXTENDS\\s+[\\w.]+\\s*)?:\\s*(STRUCT\\b|UNION\\b|\\()`,
    "i",
  ).exec(masked);
  const found = pou ?? type;
  if (found === null) return undefined;
  const end = found[1] === "(" ? ")" : `END_${found[1]!.toUpperCase()}`;
  const at = masked.toUpperCase().indexOf(end, found.index);
  return at < 0 ? undefined : source.slice(found.index, at + end.length);
}

/** The spelling of `member` of the declaration `pou`, by the library that has it. */
function memberSpelling(
  libraries: readonly LibrarySpellingSource[],
  pou: string,
  member: string,
): string | undefined {
  for (const { pous, sources, recorded } of libraries) {
    if (!pous.has(pou)) continue;
    for (const source of sourcesWith(sources, pou)) {
      const text = declarationText(source, pou);
      if (text === undefined) continue;
      const own = sourceIdentifierSpellings(text).get(member);
      if (own !== undefined) return own.spelling;
    }
    // An inherited member, or an archive without sources
    const any = mergedSpellings(
      sourcesWith(sources, member).map(sourceIdentifierSpellings),
      [member],
    ).get(member);
    return any ?? recorded?.[member];
  }
  return undefined;
}

/**
 * The declared spelling of the upper-cased `upper` in code of the unit: its
 * own, or a library's; none where the two differ.
 */
export function nameSpelling(
  context: SpellingContext | undefined,
  upper: string,
): string | undefined {
  const own = (context?.allSpellings ?? context?.spellings)?.().get(upper);
  const library = context?.librarySpelling?.(upper);
  if (own === undefined) return library ?? undefined;
  if (context?.spellings().get(upper) !== undefined) return own ?? undefined;
  return own === library ? (own ?? undefined) : undefined;
}

/** The context of each compilation unit, set where it is parsed (a function does not clone with it). */
const byUnit = new WeakMap<CompilationUnit, SpellingContext>();

/** The context `declaredSpellings` gave for `unit`, if any. */
export function spellingsOf(
  unit: CompilationUnit,
): SpellingContext | undefined {
  return byUnit.get(unit);
}

let stdRegistry: StdFunctionRegistry | undefined;
/** `member` is a parameter of standard function `pou` (LEN's IN, MAX's IN1…). */
function isStandardParameter(pou: string, member: string): boolean {
  stdRegistry ??= new StdFunctionRegistry();
  if (!stdRegistry.isStandardFunction(pou)) return false;
  const params =
    stdRegistry.lookup(pou)?.params ??
    stdRegistry.resolveTypedTrunc(pou)?.params ??
    [];
  return (
    params.some((p) => p.name.toUpperCase() === member) ||
    /^IN\d*$/.test(member)
  );
}

/** `compute` run once, on the first call. */
function once(compute: () => DeclaredSpellings): LazySpellings {
  let value: DeclaredSpellings | undefined;
  return () => (value ??= compute());
}

/** Add each of `names`, located in `sources`, to `into`. */
function addSpellings(
  names: readonly DeclaredName[],
  sources: ReadonlyMap<string, string>,
  into: Map<string, string | null>,
  isLibraryName: (upper: string) => boolean = () => false,
): void {
  const locate = sourceNameLocator(sources);
  for (const d of names) {
    const upper = d.name.toUpperCase();
    if (
      ELEMENTARY_TYPES[upper] !== undefined ||
      isKeyword(upper) ||
      isLibraryName(upper)
    ) {
      continue;
    }
    const spelling = locate(d.name, d.span).spelling;
    if (spelling.toUpperCase() !== upper) continue;
    const known = into.get(upper);
    if (known === undefined) into.set(upper, spelling);
    else if (known !== null && known !== spelling) into.set(upper, null);
  }
}

/** A library source's spelling of one name, marked when it is a STRUCT/UNION field. */
interface SourceSpelling {
  spelling: string;
  field: boolean;
}

/** Identifier spellings of each library source, cached by its text. */
const sourceSpellingsCache = new Map<
  string,
  ReadonlyMap<string, SourceSpelling>
>();

/** Each identifier of a library source in its written spelling, by upper case. */
function sourceIdentifierSpellings(
  source: string,
): ReadonlyMap<string, SourceSpelling> {
  const cached = sourceSpellingsCache.get(source);
  if (cached !== undefined) return cached;
  const out = new Map<string, SourceSpelling>();
  if (/[a-z]/.test(source)) {
    const masked = maskCommentsAndStrings(source);
    const add = (spelling: string, field = false): void => {
      const upper = spelling.toUpperCase();
      if (ELEMENTARY_TYPES[upper] !== undefined || isKeyword(upper)) return;
      const known = out.get(upper);
      if (known === undefined) {
        out.set(upper, { spelling, field });
        return;
      }
      if (field && !known.field) {
        out.set(upper, { spelling, field: true });
      } else if (!field && known.field) {
        return;
      } else if (known.spelling !== spelling) {
        out.set(upper, { spelling: known.spelling, field: known.field });
      }
    };
    for (const block of masked.matchAll(
      /\b(?:STRUCT|UNION)\b([\s\S]*?)\bEND_(?:STRUCT|UNION)\b/gi,
    )) {
      for (const m of block[1]!.matchAll(
        /([A-Za-z_][A-Za-z0-9_]*)\s*:(?!=)/g,
      )) {
        add(m[1]!, true);
      }
    }
    for (const m of masked.matchAll(
      /\b(?:FUNCTION_BLOCK|FUNCTION|PROGRAM|INTERFACE|METHOD|PROPERTY|ACTION)\s+([A-Za-z_][A-Za-z0-9_]*)|([A-Za-z_][A-Za-z0-9_]*)\s*:(?!=)|:\s*\(([^()]*)\)/gi,
    )) {
      if (m[1] !== undefined) add(m[1]);
      else if (m[2] !== undefined) add(m[2]);
      else if (m[3] !== undefined) {
        for (const id of m[3].matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
          add(id[0]);
        }
      }
    }
    for (const token of tokenize(source).tokens) {
      if (token.tokenType.name !== "Identifier") continue;
      add(
        source.slice(
          token.startOffset,
          (token.endOffset ?? token.startOffset) + 1,
        ),
      );
    }
  }
  sourceSpellingsCache.set(source, out);
  return out;
}

/** Upper-cased library sources, by source. */
const upperSources = new Map<string, string>();

/**
 * Those of `sources` that hold the upper-cased `upper`: no other can spell it,
 * and reading the identifiers of a source is slow.
 */
function sourcesWith(sources: readonly string[], upper: string): string[] {
  return sources.filter((source) => {
    let text = upperSources.get(source);
    if (text === undefined) {
      text = source.toUpperCase();
      upperSources.set(source, text);
    }
    return text.includes(upper);
  });
}

/** The spellings a library manifest records, as {@link sourceIdentifierSpellings} gives a source's. */
function recordedIdentifierSpellings(
  recorded: Readonly<Record<string, string>>,
): ReadonlyMap<string, SourceSpelling> {
  return new Map(
    Object.entries(recorded).map(([upper, spelling]) => [
      upper,
      { spelling, field: false },
    ]),
  );
}

/**
 * The spellings of the `wanted` names over several sources: a STRUCT field's
 * wins over another declaration's, two different ones of a kind give `null`.
 */
function mergedSpellings(
  sources: ReadonlyArray<ReadonlyMap<string, SourceSpelling>>,
  wanted: Iterable<string>,
): ReadonlyMap<string, string | null> {
  const merged = new Map<string, SourceSpelling | null>();
  for (const upper of wanted) {
    for (const source of sources) {
      const info = source.get(upper);
      if (info === undefined) continue;
      const known = merged.get(upper);
      if (known === undefined) {
        merged.set(upper, info);
      } else if (known !== null) {
        if (known.spelling === info.spelling) {
          if (info.field && !known.field) merged.set(upper, info);
        } else if (known.field && !info.field) {
          continue;
        } else if (!known.field && info.field) {
          merged.set(upper, info);
        } else {
          merged.set(upper, null);
        }
      }
    }
  }
  return new Map(
    [...merged].map(([upper, info]) => [upper, info?.spelling ?? null]),
  );
}

/**
 * The declared spelling of each of `names` (upper-cased) that `sources`, a
 * library's ST files, do not write in upper case; for its manifest.
 */
export function manifestSpellings(
  sources: readonly string[],
  names: ReadonlySet<string>,
): Record<string, string> {
  const spellings = mergedSpellings(
    sources.map(sourceIdentifierSpellings),
    names,
  );
  const out: Record<string, string> = {};
  for (const upper of [...names].sort()) {
    const spelling = spellings.get(upper);
    if (typeof spelling === "string" && spelling !== upper) {
      out[upper] = spelling;
    }
  }
  return out;
}

/**
 * The spellings of every name `unit` declares in `sources`, but for the names
 * a library declares too; also kept for {@link spellingsOf}. Run before
 * lowering, which adds and renames names: the names are collected now, their
 * spellings read when first needed.
 */
export function declaredSpellings(
  unit: CompilationUnit,
  sources: ReadonlyMap<string, string>,
  isLibraryName: (upper: string) => boolean = () => false,
  /** Upper-cased library POU → the upper-cased names of its members and parameters. */
  libraryMembers: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
  /** Original ST source texts of the libraries, for the spellings they declare. */
  librarySources: readonly string[] = [],
  /** Upper-cased names of library FUNCTIONs, FUNCTION_BLOCKs, TYPEs and INTERFACEs. */
  libraryPous: ReadonlySet<string> = new Set(),
  /** Manifest `spellings` of the libraries whose archive carries no ST source. */
  recordedSpellings: ReadonlyArray<Readonly<Record<string, string>>> = [],
  /** Each library's own spellings, in load order. */
  libraries: readonly LibrarySpellingSource[] = [],
): SpellingContext {
  const names = unitDeclaredNames(unit);
  const userMembers = new Set<string>();
  for (const td of unit.types) {
    if (td.definition.kind !== "StructDefinition") continue;
    for (const field of td.definition.fields) {
      for (const name of field.names) userMembers.add(name.toUpperCase());
    }
  }
  for (const fb of unit.functionBlocks) {
    for (const block of fb.varBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) userMembers.add(name.toUpperCase());
      }
    }
  }
  const userTypes = new Set<string>([
    ...unit.types.map((t) => t.name.toUpperCase()),
    ...unit.functionBlocks.map((fb) => fb.name.toUpperCase()),
    ...unit.functions.map((f) => f.name.toUpperCase()),
  ]);
  const rootKinds = new Map<string, "user" | "library" | "unknown">();
  walkAST(unit, (node) => {
    if (node.kind !== "VarDeclaration") return;
    const decl = node as VarDeclaration;
    const typeUpper = decl.type.name.toUpperCase();
    const kind = userTypes.has(typeUpper)
      ? "user"
      : libraryPous.has(typeUpper)
        ? "library"
        : "unknown";
    for (const name of decl.names) {
      const upper = name.toUpperCase();
      const known = rootKinds.get(upper);
      rootKinds.set(
        upper,
        known === undefined || known === kind ? kind : "unknown",
      );
    }
  });
  const libraryMemberNames = new Set<string>();
  for (const members of libraryMembers.values()) {
    for (const member of members) libraryMemberNames.add(member);
  }
  let recordedMaps: Array<ReadonlyMap<string, SourceSpelling>> | undefined;
  const foundSpellings = new Map<string, string | null | undefined>();
  const librarySpelling = (upper: string): string | null | undefined => {
    if (foundSpellings.has(upper)) return foundSpellings.get(upper);
    recordedMaps ??= recordedSpellings.map(recordedIdentifierSpellings);
    const found = mergedSpellings(
      [
        ...sourcesWith(librarySources, upper).map(sourceIdentifierSpellings),
        ...recordedMaps,
      ],
      [upper],
    ).get(upper);
    foundSpellings.set(upper, found);
    return found;
  };
  const allSpellings = once(() => {
    const out = new Map<string, string | null>();
    addSpellings(names, sources, out);
    return out;
  });
  const typeNames: DeclaredName[] = [
    ...unit.types,
    ...unit.functionBlocks,
    ...unit.interfaces,
    ...unit.programs,
  ].map(({ name, sourceSpan }) => ({ name, span: sourceSpan }));
  const typeSpellings = once(() => {
    const out = new Map<string, string | null>();
    addSpellings(typeNames, sources, out, (upper) => libraryPous.has(upper));
    return out;
  });
  const context: SpellingContext = {
    typeSpelling: (upper) => typeSpellings().get(upper) ?? undefined,
    spellings: once(() => {
      const out = new Map<string, string | null>();
      addSpellings(names, sources, out, isLibraryName);
      return out;
    }),
    allSpellings,
    isLibraryMember: (pou, member) =>
      libraryMembers.get(pou)?.has(member) === true ||
      isStandardParameter(pou, member),
    isLibraryPou: (upper) => libraryPous.has(upper),
    isUserMember: (upper) => userMembers.has(upper),
    rootKind: (upper) => rootKinds.get(upper) ?? "unknown",
    librarySpelling: (upper) => {
      if (!isLibraryName(upper) && !libraryMemberNames.has(upper)) {
        return undefined;
      }
      return librarySpelling(upper);
    },
    libraryMemberSpelling: (pou, member) =>
      memberSpelling(libraries, pou, member),
  };
  byUnit.set(unit, context);
  return context;
}

/** The values of the inline enumerations a test file declares. */
export function testInlineEnumerators(testFile: TestFile): DeclaredName[] {
  return (testFile.inlineTypes ?? []).flatMap(({ definition }) =>
    definition.kind === "EnumDefinition"
      ? definition.members.map((m) => ({ name: m.name, span: m.sourceSpan }))
      : [],
  );
}

/** The spellings of the names a test file declares, over those of `base`. */
export function testFileSpellings(
  testFile: TestFile,
  base: SpellingContext | undefined,
): SpellingContext {
  const names: DeclaredName[] = [...testInlineEnumerators(testFile)];
  varBlockNames(testFile.setup?.varBlocks ?? [], names);
  for (const tc of testFile.testCases) varBlockNames(tc.varBlocks, names);
  const source = testFile.source;
  return {
    spellings: once(() => {
      const out = new Map(base?.spellings() ?? []);
      if (source !== undefined) {
        addSpellings(names, new Map([[testFile.fileName, source]]), out);
      }
      return out;
    }),
    allSpellings: once(() => {
      const out = new Map(base?.allSpellings?.() ?? base?.spellings() ?? []);
      if (source !== undefined) {
        addSpellings(names, new Map([[testFile.fileName, source]]), out);
      }
      return out;
    }),
    isLibraryMember: base?.isLibraryMember ?? isStandardParameter,
    ...(base?.isLibraryPou !== undefined
      ? { isLibraryPou: base.isLibraryPou }
      : {}),
    ...(base?.typeSpelling !== undefined
      ? { typeSpelling: base.typeSpelling }
      : {}),
    ...(base?.isUserMember !== undefined
      ? { isUserMember: base.isUserMember }
      : {}),
    ...(base?.rootKind !== undefined ? { rootKind: base.rootKind } : {}),
    ...(base?.librarySpelling !== undefined
      ? { librarySpelling: base.librarySpelling }
      : {}),
    ...(base?.libraryMemberSpelling !== undefined
      ? { libraryMemberSpelling: base.libraryMemberSpelling }
      : {}),
  };
}

/** A quoted name: dotted and indexed paths (`'A.B'`, `'A[1].B'`), or a call of one (`'M(...)'`). */
const QUOTED_NAME =
  /'([A-Za-z_][A-Za-z0-9_]*(?:\^|\.(?:[A-Za-z_][A-Za-z0-9_]*|\d+)|\[[^\]'\n]*\])*(?:\(\.\.\.\))?)'/g;

/** A message that tells which value of an enumeration to write. */
const VALUE_TO_WRITE = /\bwrite [A-Z_]\w*#[A-Z_]/i;

/** Quoted constant paths in diagnostics, the one name read at the diagnostic position. */
const CONSTANT_PATH_PATTERNS: readonly RegExp[] = [
  /^Cannot assign to CONSTANT variable '([^']+)'/,
  /^Cannot call the CONSTANT (?:function block|program) instance '([^']+)'/,
  /^REF= cannot rebind '([^']+)': the reference is part of a constant/,
  / the constant '([^']+)'/,
  /^CONSTANT variable '([^']+)' has no initializer/,
  /^The CONSTANT instance '([^']+)'/,
];

/** The quoted paths of the constant diagnostics `message` matches. */
function constantPaths(message: string): string[] {
  const paths: string[] = [];
  for (const re of CONSTANT_PATH_PATTERNS) {
    const m = re.exec(message);
    if (m !== null) paths.push(m[1]!);
  }
  return paths;
}

/** The quoted paths of `message` that line spelling may read (multi-part paths and constants). */
function spelledPaths(message: string): string[] {
  const paths = constantPaths(message);
  for (const m of message.matchAll(QUOTED_NAME)) {
    if (message[m.index - 1] === "#") continue;
    const path = m[1]!;
    const words = path
      .replace(/\[[^\]]*\]/g, "")
      .match(/[A-Za-z_][A-Za-z0-9_]*/g);
    if (words !== null && words.length > 1) paths.push(path);
  }
  return paths;
}

/** The first word of each quoted name of `message` that is not inside a literal. */
function quotedHeads(message: string): string[] {
  const heads: string[] = [];
  for (const m of message.matchAll(QUOTED_NAME)) {
    if (message[m.index - 1] === "#") continue;
    heads.push(/^[A-Za-z0-9_]+/.exec(m[1]!)![0]);
  }
  return heads;
}

/**
 * `message` with each quoted declared name in its declared spelling. A quoted
 * text that is the body of a typed literal (`CHAR#'MOTOR'`) is left as it is.
 */
export function withDeclaredSpelling(
  message: string,
  spellings: Pick<DeclaredSpellings, "get">,
): string {
  const respell = (word: string): string =>
    word === word.toUpperCase() ? (spellings.get(word) ?? word) : word;
  return message.replace(
    QUOTED_NAME,
    (whole: string, path: string, offset: number) => {
      if (message[offset - 1] === "#") return whole;
      // Index expressions inside `[...]` are left as written
      let out = "";
      let depth = 0;
      let word = "";
      const flush = (): void => {
        out += depth === 0 ? respell(word) : word;
        word = "";
      };
      for (const ch of path) {
        if (/[A-Za-z0-9_]/.test(ch)) {
          word += ch;
          continue;
        }
        flush();
        if (ch === "[") depth++;
        if (ch === "]") depth--;
        out += ch;
      }
      flush();
      return `'${out}'`;
    },
  );
}

/** The inputs a call leaves out: only a library POU's or standard function's are spelled here. */
const MISSING_INPUTS =
  /^'[^'\n]*' is missing required inputs?: ([^;\n]+)(?:; this compiler does not fill \{[^}\n]*\} inputs \(([^)\n]*)\))?/d;

/**
 * Messages that name types or declarations unquoted: each group is a part
 * whose words are names (the assigned and target types; a cycle's path).
 */
const BARE_NAME_PARTS: readonly RegExp[] = [
  /^Operator '[^'\n]+' does not apply to (.+?)(?=;|$)/d,
  /^\S+ cannot order values of (.+?);/d,
  /^Cannot assign (.+?) to (?:parameter '[^'\n]*' of type )?(.+?)(?=: |$)(?:: ([A-Za-z_][A-Za-z0-9_]*) does not implement ([A-Za-z_][A-Za-z0-9_]*)$)?/d,
  /^Argument '[^'\n]*' of '[^'\n]*' expects (.+?), got (.+?)(?=: |$| without )(?:: ([A-Za-z_][A-Za-z0-9_]*) does not implement ([A-Za-z_][A-Za-z0-9_]*)$)?/d,
  /^FOR control variable '[^'\n]*' must be an integer type, got (?:REF_TO )?(.+)$/d,
  /^Cannot store (.+?) in a variable of type (.+?)(?=;|$)/d,
  /depend on each other \(([^()]*)\)$/d,
  /^(?:TYPE|PROGRAM|FUNCTION_BLOCK) '[^'\n]*' (?:holds (?:an instance of )?|refers to nothing but )itself \(([^()\n]*)\);/d,
  /^Circular EXTENDS in (?:STRUCT|FUNCTION_BLOCK|INTERFACE) '[^'\n]*': (.+)$/d,
  /^Circular dependency detected: (.+)$/d,
  /; compare their addresses instead: (.+)$/d,
  /^Cannot compare (.+?) with (.+?): the targets are unrelated types$/d,
  /, which the ([A-Za-z_][A-Za-z0-9_]*) input '[^'\n]*' cannot take(?:; pass its address: (.+))?$/d,
  MISSING_INPUTS,
  /^'(?:SEL|MUX)' mixes (.+?); a selection of an instance takes/d,
  /^([A-Za-z_][A-Za-z0-9_]*) has no input or output named /d,
  /^PROGRAM ([A-Za-z_][A-Za-z0-9_]*) has no method or action '/d,
  /^'[^'\n]+' is not a value of enumeration ([A-Za-z_][A-Za-z0-9_]*)/d,
];

/** The bounds, STRING length and element type name of ARRAY types in a message, quoted or not. */
const ARRAY_TYPE_PARTS =
  /(?<=\bARRAY\[)[^\]\n]+(?=\] OF )|(?<=\bARRAY(?:\[[^\]\n]*\])? OF (?:(?:POINTER TO|REF_TO|REFERENCE TO) )*)(?!(?:ARRAY|POINTER|REF_TO|REFERENCE)\b)[A-Za-z_][A-Za-z0-9_]*(?:\([^()\n]*\))?/g;

/** The [start, end) offsets of the names in the ARRAY types of `message`. */
function arrayTypeParts(message: string): Array<[number, number]> {
  if (!message.includes("ARRAY")) return [];
  return [...message.matchAll(ARRAY_TYPE_PARTS)].map((m) => [
    m.index,
    m.index + m[0].length,
  ]);
}

/** The [start, end) offsets of the unquoted name parts of `message`. */
function bareNameParts(message: string): Array<[number, number]> {
  for (const re of BARE_NAME_PARTS) {
    const m = re.exec(message);
    if (m?.indices === undefined) continue;
    return m.indices
      .slice(1)
      .filter((r): r is [number, number] => r !== undefined);
  }
  return [];
}

/**
 * `message` with each upper-cased word of `parts` that is a declared name in
 * its declared spelling; a word in quotes or next to a `#` (a typed literal)
 * is left as it is.
 */
function withBareSpellings(
  message: string,
  parts: ReadonlyArray<[number, number]>,
  spellings: Pick<DeclaredSpellings, "get">,
): string {
  let out = "";
  let from = 0;
  for (const [start, end] of parts) {
    out += message.slice(from, start);
    let quoted = false;
    let last = start;
    const part = message.slice(start, end);
    for (const m of part.matchAll(/'|[A-Za-z_][A-Za-z0-9_]*/g)) {
      const at = start + m.index;
      out += message.slice(last, at);
      last = at + m[0].length;
      if (m[0] === "'") {
        quoted = !quoted;
        out += m[0];
        continue;
      }
      const word = m[0];
      const literal = message[at - 1] === "#" || message[last] === "#";
      const spelled =
        !quoted && !literal && word === word.toUpperCase()
          ? spellings.get(word)
          : undefined;
      out += typeof spelled === "string" ? spelled : word;
    }
    out += message.slice(last, end);
    from = end;
  }
  return out + message.slice(from);
}

/**
 * Messages that quote a name not declared as what they call it, read at the
 * diagnostic's position: a name written on that line keeps the spelling
 * written there, over a declaration of another kind with that name.
 */
const NAMED_AT_POSITION = [
  /^Undeclared variable '/,
  / has no member '/,
  /^Undefined type '/,
  /^Undeclared function '/,
  /^The label '/,
  /^Unknown (?:program type|task) '/,
  /' is a REFERENCE TO: assigning /,
  /^MOCK_FUNCTION (?:replaces a FUNCTION|cannot replace) /,
];

/**
 * Messages with a name (each group) that nothing declares as what it is used
 * for: spelled as written there, whatever another declaration of it says.
 */
const UNDECLARED_NAMES: readonly RegExp[] = [
  / has no (?:parameter named|FB_init input) '([A-Za-z_][A-Za-z0-9_]*)'/d,
  / has no method (?:or action )?'([A-Za-z_][A-Za-z0-9_]*)'/d,
  / has no input or output named '?([A-Za-z_][A-Za-z0-9_]*)/d,
  /^Cannot call method '([A-Za-z_][A-Za-z0-9_]*)' on /d,
  /^ACTION ([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*): ([A-Za-z_][A-Za-z0-9_]*) is not a PROGRAM or /d,
  /^'([A-Za-z_][A-Za-z0-9_]*)' is not a value of enumeration /d,
];

/** The constant a STRING length or an ARRAY bound names (each group): as declared, else as written. */
const CONSTANT_NAMES: readonly RegExp[] = [
  /^The length of W?STRING\(([A-Za-z_][A-Za-z0-9_]*)\) must be .*?(?:'([A-Za-z_][A-Za-z0-9_]*)'|$)/d,
  /^The (?:length of a STRING|bounds of an ARRAY) must be .*?: '([A-Za-z_][A-Za-z0-9_]*)' is not a constant$/d,
];

/** `message` with each group of `match` that is all upper case replaced by `spelled` of it. */
function withGroups(
  message: string,
  match: RegExpExecArray,
  spelled: (upper: string) => string,
): string {
  let out = "";
  let from = 0;
  for (const range of match.indices?.slice(1) ?? []) {
    if (range === undefined) continue;
    const name = message.slice(range[0], range[1]);
    out += message.slice(from, range[0]);
    out += name === name.toUpperCase() ? spelled(name) : name;
    from = range[1];
  }
  return out + message.slice(from);
}

/** Stands for a name in a message while its other names are respelled. */
const HELD_NAME = "\u0001";

/** Stands for the name of a TYPE or POU, spelled as declared. */
const HELD_TYPE = "\u0002";

/** A quoted name called a type or POU by the word before it. */
const NAMED_TYPE =
  /(?<=\b(?:enumeration|STRUCT|UNION|FUNCTION_BLOCK|[Ff]unction block|INTERFACE|[Ii]nterface|PROGRAM|TYPE|type) ')[A-Z_][A-Z0-9_]*(?=')/g;

/** Messages whose unquoted names are variables, not types. */
const BARE_VARIABLES =
  /; compare their addresses instead: |; pass its address: |^'[^'\n]*' is missing required input/;

function firstMatch(
  patterns: readonly RegExp[],
  message: string,
): RegExpExecArray | undefined {
  for (const re of patterns) {
    const match = re.exec(message);
    if (match !== null) return match;
  }
  return undefined;
}

/** How many lines past a diagnostic's a name of it is looked for. */
const NAME_LINES = 32;

/** Messages reported at a METHOD's name whose first quoted name is that METHOD. */
const METHOD_AT_POSITION =
  /^METHOD '([A-Za-z_][A-Za-z0-9_]*)'(?= of '[^'\n]*' (?:has the C\+\+ name|is named like its block))/;

/** A path-like sequence of identifiers on a line (`THIS^.PK^.b.kf`, `ps^.fa[1].kc`). */
interface PathChain {
  words: string[];
  start: number;
}

/** A line of a source and the offsets of each word in it, upper-cased, read once. */
interface LineText {
  text: string;
  maskedText: string;
  words: ReadonlyMap<string, readonly number[]>;
  chains?: PathChain[];
}

/** `text` with the offsets of its words (identifier-like runs), in order. */
function lineText(text: string, maskedText = text): LineText {
  const words = new Map<string, number[]>();
  for (const m of maskedText.matchAll(/[A-Za-z0-9_]+/g)) {
    const key = m[0].toUpperCase();
    const at = words.get(key);
    if (at === undefined) words.set(key, [m.index]);
    else at.push(m.index);
  }
  return { text, maskedText, words };
}

/** The lines of each source, split and upper-cased once per line read. */
class SourceLines {
  private readonly starts = new Map<string, number[]>();
  private readonly read = new Map<string, LineText>();
  private readonly masked = new Map<string, string[]>();
  constructor(private readonly sources: ReadonlyMap<string, string>) {}

  private maskedLines(file: string): readonly string[] | undefined {
    const known = this.masked.get(file);
    if (known !== undefined) return known;
    const text = this.sources.get(file);
    if (text === undefined) return undefined;
    const lines = maskCommentsAndStrings(text).split(/\r\n|\r|\n/);
    this.masked.set(file, lines);
    return lines;
  }

  /** Line `line` (1-based) of `file`, without its line break. */
  line(file: string, line: number): LineText | undefined {
    const key = `${line}\u0000${file}`;
    const known = this.read.get(key);
    if (known !== undefined) return known;
    const text = this.sources.get(file);
    if (text === undefined || line < 1) return undefined;
    let starts = this.starts.get(file);
    if (starts === undefined) {
      starts = [0];
      // A lone CR ends a line, as in the lexer
      for (const end of text.matchAll(/\r\n|\r|\n/g)) {
        starts.push(end.index + end[0].length);
      }
      this.starts.set(file, starts);
    }
    const start = starts[line - 1];
    if (start === undefined) return undefined;
    const end = starts[line];
    const raw = text.slice(start, end === undefined ? undefined : end - 1);
    const result = lineText(raw, this.maskedLines(file)?.[line - 1] ?? raw);
    this.read.set(key, result);
    return result;
  }
}

/**
 * The spelling of `upper` as written in `line`: the first occurrence from
 * `column` on, else the first on the line; with `exact`, only one at `column`.
 */
function writtenOnLine(
  upper: string,
  line: LineText | undefined,
  column: number,
  exact = false,
): string | undefined {
  const at = line?.words.get(upper);
  if (line === undefined || at === undefined) return undefined;
  const spelled = (i: number): string => line.text.slice(i, i + upper.length);
  if (exact) return at.includes(column - 1) ? spelled(column - 1) : undefined;
  return spelled(at.find((i) => i >= column - 1) ?? at[0]!);
}

/** The spelling of the last `upper` in `line` that ends before `column`, if any. */
function writtenBefore(
  upper: string,
  line: LineText | undefined,
  column: number,
): string | undefined {
  const at = line?.words.get(upper);
  if (line === undefined || at === undefined) return undefined;
  let found: number | undefined;
  for (const i of at) {
    if (i + upper.length > column - 1) break;
    found = i;
  }
  return found !== undefined
    ? line.text.slice(found, found + upper.length)
    : undefined;
}

/**
 * The spelling of `upper` as written at a diagnostic, or on a later line of
 * what it is about (`inst(` and the argument below it).
 */
function writtenFrom(
  upper: string,
  lines: SourceLines,
  file: string,
  d: CompileError,
): string | undefined {
  const here = writtenOnLine(upper, lines.line(file, d.line), d.column);
  if (here !== undefined) return here;
  for (let i = d.line + 1; i <= d.line + NAME_LINES; i++) {
    const found = writtenOnLine(upper, lines.line(file, i), 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** `text` with comments, pragmas and quoted strings blanked, keeping UTF-16 offsets and line breaks. */
function maskCommentsAndStrings(text: string): string {
  return replaceStretches(text, (_kind, written) => blanked(written));
}

/** The identifier runs of path-like expressions on `line`, with their start offsets. */
function linePathChains(line: LineText): readonly PathChain[] {
  if (line.chains !== undefined) return line.chains;
  const text = line.maskedText;
  const chains: PathChain[] = [];
  const identStart = (at: number): boolean =>
    at < text.length && /[A-Za-z_]/.test(text[at]!);
  const identChar = (at: number): boolean =>
    at < text.length && /[A-Za-z0-9_]/.test(text[at]!);
  const scan = (from: number, to: number): void => {
    let i = from;
    while (i < to) {
      if (!identStart(i)) {
        i++;
        continue;
      }
      const start = i;
      let end = i + 1;
      while (end < to && identChar(end)) end++;
      const words = [text.slice(i, end)];
      i = end;
      for (;;) {
        let next = i;
        while (next < to && (text[next] === "." || text[next] === "^")) {
          next++;
        }
        if (identStart(next)) {
          let wordEnd = next + 1;
          while (wordEnd < to && identChar(wordEnd)) wordEnd++;
          words.push(text.slice(next, wordEnd));
          i = wordEnd;
          continue;
        }
        if (text[next] !== "[") break;
        let depth = 0;
        let p = next;
        for (; p < to; p++) {
          if (text[p] === "[") depth++;
          else if (text[p] === "]") {
            depth--;
            if (depth === 0) {
              p++;
              break;
            }
          }
        }
        scan(next + 1, Math.min(p - 1, to));
        i = p;
      }
      chains.push({ words, start });
    }
  };
  scan(0, text.length);
  line.chains = chains;
  return chains;
}

/**
 * The line spellings, by upper-cased name, of the constant paths `paths`: the
 * path-like chain whose identifiers best align from the end, matched word by
 * word so an unrelated identifier on the line never renames a path segment.
 */
function pathWrittenWords(
  paths: readonly string[],
  line: LineText | undefined,
  column: number,
): Map<string, string> {
  const out = new Map<string, string>();
  if (line === undefined) return out;
  const chains = linePathChains(line);
  for (const path of paths) {
    const words = path
      .replace(/\[[^\]]*\]/g, "")
      .match(/[A-Za-z_][A-Za-z0-9_]*/g);
    if (words === null || words.length === 0) continue;
    const uppers = words.map((w) => w.toUpperCase());
    const alignmentMatches = (
      chain: readonly string[],
      offset: number,
    ): number => {
      let matches = 0;
      for (let i = 0; i < uppers.length; i++) {
        const j = i + offset;
        if (
          j >= 0 &&
          j < chain.length &&
          chain[j]!.toUpperCase() === uppers[i]
        ) {
          matches++;
        }
      }
      return matches;
    };
    let best:
      | { chain: string[]; matches: number; after: boolean; start: number }
      | undefined;
    for (const chain of chains) {
      let matches = 0;
      for (
        let offset = -(uppers.length - 1);
        offset < chain.words.length;
        offset++
      ) {
        matches = Math.max(matches, alignmentMatches(chain.words, offset));
      }
      const after = chain.start >= column - 1;
      if (
        best === undefined ||
        matches > best.matches ||
        (matches === best.matches &&
          ((after && !best.after) ||
            (after === best.after && chain.start < best.start)))
      ) {
        best = { chain: chain.words, matches, after, start: chain.start };
      }
    }
    if (best === undefined || best.matches === 0) continue;
    for (
      let offset = -(uppers.length - 1);
      offset < best.chain.length;
      offset++
    ) {
      if (alignmentMatches(best.chain, offset) !== best.matches) continue;
      for (let i = 0; i < uppers.length; i++) {
        const j = i + offset;
        if (
          j < 0 ||
          j >= best.chain.length ||
          best.chain[j]!.toUpperCase() !== uppers[i]
        ) {
          continue;
        }
        const upper = uppers[i]!;
        const written = best.chain[j]!;
        const known = out.get(upper);
        if (known === undefined) out.set(upper, written);
        else if (known !== written) out.set(upper, upper);
      }
    }
  }
  return out;
}

/**
 * Each diagnostic's message with declared spellings, in place. With
 * `sources`, an undeclared name in a message of {@link NAMED_AT_POSITION} is
 * spelled as written at the diagnostic, and so is a parse error's echo of the
 * identifier at its position (``identifier `FOO` ``). A message that names a
 * library POU or a standard function keeps its other names: they are that
 * POU's members and parameters.
 */
export function respellDiagnostics(
  diagnostics: CompileError[],
  context: SpellingContext | undefined,
  sources?: ReadonlyMap<string, string>,
  /** The file of a diagnostic that names none. */
  defaultFile?: string,
): void {
  // An array of arrays' element as written, not its hoisted TYPE's name
  displayInlineElementTypes(diagnostics);
  respellBundledForms(diagnostics);
  displayDirectAddresses(diagnostics);
  const lines = sources !== undefined ? new SourceLines(sources) : undefined;
  /** The undeclared names of each message, held out of it as {@link HELD_NAME}. */
  const held = new Map<CompileError, string[]>();
  const heldTypes = new Map<CompileError, string[]>();
  for (const d of diagnostics) {
    // `STRUCT 'S'` beside a variable `s` is the type, not what the line writes
    const types: string[] = [];
    d.message = d.message.replace(NAMED_TYPE, (upper) => {
      const spelled = context?.typeSpelling?.(upper);
      if (spelled === undefined) return upper;
      types.push(spelled);
      return HELD_TYPE;
    });
    if (types.length > 0) heldTypes.set(d, types);
    const file = d.file ?? defaultFile;
    if (lines !== undefined && file !== undefined) {
      const match = firstMatch(UNDECLARED_NAMES, d.message);
      if (match !== undefined) {
        const names: string[] = [];
        d.message = withGroups(d.message, match, (upper) => {
          names.push(writtenFrom(upper, lines, file, d) ?? upper);
          return HELD_NAME;
        });
        held.set(d, names);
      }
    }
    if (/identifier `[A-Za-z_]/.test(d.message)) {
      // A parse error echoes tokens: the one at its position, and the one before it
      const at = file !== undefined ? lines?.line(file, d.line) : undefined;
      d.message = d.message.replace(
        /identifier `([A-Za-z_][A-Za-z0-9_]*)`/g,
        (whole: string, name: string) => {
          const written =
            writtenOnLine(name, at, d.column, true) ??
            writtenBefore(name, at, d.column);
          return written !== undefined ? `identifier \`${written}\`` : whole;
        },
      );
      continue;
    }
    const spellings = context?.spellings();
    const ownSpellings = context?.allSpellings?.() ?? spellings;
    const pathMembers = new Set<string>();
    const userPathMembers = new Set<string>();
    const libraryPathMembers = new Set<string>();
    for (const m of d.message.matchAll(QUOTED_NAME)) {
      if (d.message[m.index - 1] === "#") continue;
      const words = m[1]!
        .replace(/\[[^\]]*\]/g, "")
        .match(/[A-Za-z_][A-Za-z0-9_]*/g);
      if (words === null || words.length < 2) continue;
      const rootKind = context?.rootKind?.(words[0].toUpperCase()) ?? "unknown";
      for (const word of words.slice(1)) {
        const upper = word.toUpperCase();
        pathMembers.add(upper);
        if (rootKind === "user") userPathMembers.add(upper);
        else if (rootKind === "library") libraryPathMembers.add(upper);
      }
    }
    const declaredOf = (upper: string): string | null | undefined => {
      const own = ownSpellings?.get(upper);
      if (context?.isLibraryPou?.(upper) === true) {
        return context.librarySpelling?.(upper);
      }
      if (own === null) return null;
      if (own !== undefined) {
        if (libraryPathMembers.has(upper)) {
          const library = context?.librarySpelling?.(upper);
          if (library !== undefined && library !== null) return library;
        }
        if (userPathMembers.has(upper)) return own;
        if (
          pathMembers.has(upper) &&
          context?.isUserMember?.(upper) !== true &&
          libraryPathMembers.size === 0
        ) {
          const library = context?.librarySpelling?.(upper);
          if (
            library !== undefined &&
            library !== null &&
            library !== own &&
            own === upper
          ) {
            return library;
          }
        }
        return own;
      }
      return context?.librarySpelling?.(upper);
    };
    const constant = firstMatch(CONSTANT_NAMES, d.message);
    if (constant !== undefined && lines !== undefined && file !== undefined) {
      d.message = withGroups(
        d.message,
        constant,
        (upper) =>
          declaredOf(upper) ?? writtenFrom(upper, lines, file, d) ?? upper,
      );
    }
    /** `member` as the library POU or standard function `pou` spells it. */
    const memberOf = (pou: string, member: string): string | undefined => {
      const upper = pou.toUpperCase();
      return context?.isLibraryMember(upper, member) === true
        ? (context.libraryMemberSpelling?.(upper, member) ??
            context.librarySpelling?.(member) ??
            member)
        : undefined;
    };
    const bare = bareNameParts(d.message);
    if (bare.length > 0 && context !== undefined) {
      // `Argument 'i' of 'F' expects I, got X` names types, no member of F
      const pous = d.message.startsWith("Argument '")
        ? []
        : quotedHeads(d.message);
      d.message = withBareSpellings(d.message, bare, {
        get: (upper) => {
          for (const pou of pous) {
            const member = memberOf(pou, upper);
            if (member !== undefined) return member;
          }
          if (MISSING_INPUTS.test(d.message)) return undefined;
          return (
            declaredOf(upper) ??
            (BARE_VARIABLES.test(d.message)
              ? undefined
              : context.typeSpelling?.(upper))
          );
        },
      });
    }
    const arrays = context !== undefined ? arrayTypeParts(d.message) : [];
    if (arrays.length > 0) {
      d.message = withBareSpellings(d.message, arrays, { get: declaredOf });
    }
    // `write E#Q1`, `the enumerator E#Q1`: a value to write stands outside quotes
    if (context !== undefined && VALUE_TO_WRITE.test(d.message)) {
      d.message = d.message.replace(
        /(?<!')\b([A-Z_][A-Z0-9_]*)#([A-Z_][A-Z0-9_]*)\b/g,
        (whole: string, type: string, value: string) => {
          if (ELEMENTARY_TYPES[type] !== undefined) return whole;
          return context.isLibraryPou?.(type) === true
            ? `${type}#${context.libraryMemberSpelling?.(type, value) ?? value}`
            : `${context.typeSpelling?.(type) ?? declaredOf(type) ?? type}#${declaredOf(value) ?? value}`;
        },
      );
    }
    // Only a message quoting a name with a capital reads the spellings
    if (!/'[^'\n]*[A-Z][^'\n]*'/.test(d.message)) continue;
    if (/^CONSTANT variable '[^']+' has no initializer/.test(d.message)) {
      d.message = d.message.replace(
        /^(CONSTANT variable ')([^']+)(' has no initializer)/,
        (_whole: string, before: string, list: string, after: string) => {
          let searchLine = d.line;
          let cursor = d.column - 1;
          const names = list.split(", ").map((name) => {
            const upper = name.toUpperCase();
            const declared = declaredOf(upper);
            let written: string | undefined;
            if (lines !== undefined && file !== undefined) {
              for (let k = 0; k < 512; k++) {
                const lt = lines.line(file, searchLine);
                if (lt === undefined) break;
                const offsets = lt.words.get(upper);
                const offset = offsets?.find((i) =>
                  searchLine === d.line ? i >= cursor : true,
                );
                if (offset !== undefined) {
                  written = lt.text.slice(offset, offset + upper.length);
                  cursor = offset + upper.length;
                  break;
                }
                searchLine++;
                cursor = 0;
              }
            }
            if (
              written !== undefined &&
              (written !== written.toUpperCase() || declared == null)
            ) {
              return written;
            }
            return typeof declared === "string" ? declared : name;
          });
          return `${before}${names.join(", ")}${after}`;
        },
      );
    }
    const heads = quotedHeads(d.message);
    const extra = new Map<string, string | null>();
    // A member or parameter of a library POU or standard function the message
    // names keeps that POU's spelling
    if (context !== undefined) {
      for (const pou of heads) {
        for (const member of heads) {
          const spelled = member !== pou ? memberOf(pou, member) : undefined;
          if (spelled !== undefined) extra.set(member, spelled);
        }
      }
    }
    if (
      lines !== undefined &&
      file !== undefined &&
      NAMED_AT_POSITION.some((re) => re.test(d.message))
    ) {
      const at = lines.line(file, d.line);
      for (const upper of heads) {
        if (upper !== upper.toUpperCase()) continue;
        const written = writtenOnLine(upper, at, d.column);
        if (written !== undefined) extra.set(upper, written);
      }
    }
    const paths = spelledPaths(d.message);
    const line =
      paths.length > 0 && lines !== undefined && file !== undefined
        ? lines.line(file, d.line)
        : undefined;
    const pathWritten = pathWrittenWords(paths, line, d.column);
    if (spellings !== undefined || extra.size > 0 || pathWritten.size > 0) {
      d.message = withDeclaredSpelling(d.message, {
        get: (upper: string): string | null | undefined => {
          if (extra.has(upper)) return extra.get(upper);
          const declared = declaredOf(upper);
          const written = pathWritten.get(upper);
          if (
            written !== undefined &&
            (written !== written.toUpperCase() || declared == null)
          ) {
            return written;
          }
          // Libraries spell it differently and the message names none: as written there
          if (declared === null && ownSpellings?.get(upper) === undefined) {
            const at =
              file !== undefined ? lines?.line(file, d.line) : undefined;
            return writtenOnLine(upper, at, d.column);
          }
          return declared;
        },
      });
    }
    // The METHOD as written at its declaration, though a library spells it otherwise
    const method = METHOD_AT_POSITION.exec(d.message);
    if (method !== null && lines !== undefined && file !== undefined) {
      const written = writtenOnLine(
        method[1]!.toUpperCase(),
        lines.line(file, d.line),
        d.column,
        true,
      );
      if (written !== undefined) {
        d.message = `METHOD '${written}'${d.message.slice(method[0].length)}`;
      }
    }
  }
  for (const [d, names] of held) {
    d.message = d.message.replaceAll(HELD_NAME, () => names.shift() ?? "");
  }
  for (const [d, names] of heldTypes) {
    d.message = d.message.replaceAll(HELD_TYPE, () => names.shift() ?? "");
  }
}
