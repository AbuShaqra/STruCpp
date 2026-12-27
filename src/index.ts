// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ - IEC 61131-3 Structured Text to C++ Compiler
 *
 * Main entry point for the STruC++ compiler library.
 * This module exports the public API for programmatic usage.
 */

import { typeLayoutOptions, typeSizeOptions } from "./semantic/type-sizes.js";
import { refuseHugeVariables } from "./semantic/variable-sizes.js";
import { libraryMemoryFunctions } from "./semantic/memory-roles.js";
import {
  declarationAt,
  unusedDeclarations,
  withDependents,
  withoutDeclarations,
  type UnusedDeclaration,
} from "./semantic/unused-declarations.js";
import {
  CompileOptions,
  CompileResult,
  CompileError,
  SourceSpan,
  AnalysisResult,
} from "./types.js";
import { withYieldedFunctions } from "./library/yield-library.js";
import { missingDialectLibraries } from "./library/dialect-libraries.js";
import {
  MEMORY_LIBRARY,
  withoutRuntimeFunctions,
} from "./library/runtime-library.js";
import {
  dialectRenames,
  withDialectLibraries,
  withRenamedOfDialects,
} from "./library/dialect-precedence.js";
import { chooseGlobalsByMember } from "./semantic/ambiguous-global-members.js";
import {
  ambiguousBareNameWarnings,
  siblingBareNameWarnings,
} from "./semantic/ambiguous-library-names.js";
import type { InternalAccess } from "./semantic/group-internal.js";
import {
  globalsBehindOwnValues,
  hiddenInternalNames,
  hiddenSiblingNames,
  internalLibraryNameUses,
  settleValuesBesideInternal,
  type GroupLibraries,
  withInternalValuesHidden,
  siblingInternalNameUses,
} from "./semantic/internal-library-names.js";
import { sourceNamesOverLibraryEnums } from "./semantic/type-utils.js";
import {
  withLibraryOverrides,
  overrideWarning,
  declaredChunkName,
  duplicateLibraryNames,
  duplicateLibraryNameError,
  type OverrideMismatch,
} from "./library/override-library.js";
import { parse as parseSource } from "./frontend/parser.js";
import { markGlobalScopeDots } from "./frontend/global-scope-operator.js";
import {
  multilineLiteralErrors,
  endOfText,
  toCompileErrors,
  pragmaWarnings,
} from "./frontend/parse-errors.js";
import { buildAST } from "./frontend/ast-builder.js";
import { transpileILSource } from "./il/il-transpiler.js";
import {
  buildProjectModel,
  updateAccumulatorTypes,
  type ProjectModel,
} from "./project-model.js";
import {
  libraryDeclarationsIn,
  needsUnloaded,
} from "./semantic/library-declarations.js";
import { SymbolTables } from "./semantic/symbol-table.js";
import { ELEMENTARY_TYPES } from "./semantic/type-utils.js";
import {
  globalConstantDeclaration,
  globalConstantType,
  normalizedGlobalConstants,
} from "./global-constants.js";
import {
  rewriteAmbiguousRefCalls,
  SemanticAnalyzer,
} from "./semantic/analyzer.js";
import {
  defaultGlobalListName,
  isGlobalListName,
  nameGlobalLists,
  renameQualifiedOnlyGlobals,
  separateEnumNames,
} from "./semantic/global-lists.js";
import {
  CodeGenerator,
  isSharedGlobalRaceWarning,
  tasksMayRace,
} from "./backend/codegen.js";
import {
  generateDebugTable,
  retainedGlobalsOf,
  type DebugMapV2,
  type DebugTableResult,
  type RetainedLibraryGlobal,
} from "./backend/debug-table-gen.js";
import { StdFunctionRegistry } from "./semantic/std-function-registry.js";
import {
  dropOverriddenArguments,
  lowerStandardParameterNames,
} from "./semantic/standard-parameter-names.js";
import type {
  CompilationUnit,
  EnumMember,
  EnumType,
  TestFile,
  CallResultAccessExpression,
  ForStatement,
  FunctionCallExpression,
  MockFunctionStatement,
  FunctionBlockDeclaration,
  InterfaceDeclaration,
  TypeReference,
  ASTNode,
  VariableExpression,
  VarBlock,
  Expression,
  BinaryExpression,
  FunctionCallStatement,
  IfStatement,
  MethodCallExpression,
  RefExpression,
  RefAssignStatement,
} from "./frontend/ast.js";
import { createDefaultSourceSpan } from "./frontend/ast.js";
import { declarationNamed } from "./frontend/declaration-index.js";
import { mergeCompilationUnits } from "./merge.js";
import { lowerVariableLengthTypes } from "./frontend/lower-variable-length-types.js";
import { unlockedTaskRaces } from "./semantic/task-races.js";
import { lowerReferenceArrayAliases } from "./frontend/lower-reference-array-aliases.js";
import {
  inlineElementRefusal,
  lowerInlineTypes,
} from "./frontend/lower-inline-types.js";
import {
  lowerInlineArrayElements,
  registerLibraryElementTypes,
} from "./frontend/lower-inline-array-elements.js";
import {
  libraryConstantTable,
  libraryEnumValueTable,
  recordOf,
  resolveArrayBounds,
  signRules,
} from "./semantic/array-bounds.js";
import {
  dynamicCreationPragmas,
  linkAlwaysPragmas,
  markDynamicCreation,
  markLinkAlways,
  markQualifiedOnly,
  markStrictEnums,
  qualifiedOnlyPragmas,
  strictEnumPragmas,
} from "./semantic/qualified-only.js";
import { foldStructFieldDefaults } from "./semantic/struct-defaults.js";
import { lowerDirectAddresses } from "./semantic/lower-direct-addresses.js";
import { lowerActions } from "./semantic/lower-actions.js";
import { resolveClauseAliases } from "./semantic/oop-clauses.js";
import { HiddenMethods } from "./semantic/hidden-methods.js";
import { lowerEdgeInputs } from "./semantic/lower-edge-inputs.js";
import {
  isInputDefaultFunction,
  lowerInputDefaults,
  type DeclaringLibrary,
} from "./semantic/lower-input-defaults.js";
import { lowerAccessorLocals } from "./semantic/lower-accessor-locals.js";
import {
  blankRanges,
  unusedUnparsed,
  type ParsedText,
  type TextRange,
} from "./semantic/unparsed-declarations.js";
import { lowerPropertyCalls } from "./semantic/lower-property-calls.js";
import {
  markFunctionsPastPrivate,
  qualifyOwnPropertyNames,
  writeOutPropertyLoops,
} from "./semantic/own-property-names.js";
import { nameDeclaredNulls } from "./semantic/null-names.js";
import { lowerSuperCallArguments } from "./semantic/lower-super-call.js";
import { lowerProgramSelfMembers } from "./semantic/program-access.js";
import { lowerPlatformTypes } from "./semantic/platform-types.js";
import {
  defaultStringLength,
  IEC_DEFAULT_STRING_LENGTH,
  lowerDefaultStringLength,
} from "./semantic/string-default-length.js";
import {
  implicitParameterPragmas,
  markImplicitParameters,
} from "./semantic/implicit-parameters.js";
import { lowerPouOperators } from "./semantic/vendor-pou-operators.js";
import {
  buildSiblingLibraryNamespaces,
  declarationsHiddenByVariables,
  hiddenDeclarationRenames,
  lowerLibraryNamespaces,
  lowerTestFileLibraryNamespaces,
  testVariableNames,
  sourceDeclaredNames,
  stNamespaceOfName,
  type SiblingEmittedName,
  type SiblingLibraryNamespace,
} from "./semantic/library-namespaces.js";
import {
  assignLibraryGroupOwnership,
  attributeLibraryGroupDiagnostics,
  collectLibraryChunkOwnership,
  LibraryOwnershipIndex,
  libraryGroupDuplicateExportErrors,
  type LibraryGroupOwnership,
} from "./library/library-ownership.js";
import { lowerAnyConversions } from "./semantic/any-conversions.js";
import { lowerAssignmentExpressions } from "./semantic/assignment-expressions.js";
import { constantReads, type ConstantReads } from "./library/constant-reads.js";
import { nativeLanguageFor } from "./library/native-sources.js";
import { alignSignatureAliases } from "./semantic/interface-signature-aliases.js";
import {
  groupOwnerOf,
  identicalDeclarations,
  isStandardFunctionName,
  mergeWithDependencies,
  outsideOfGroup,
  type LibraryReexport,
} from "./library/library-merged-declarations.js";
import {
  applySharedDeclarationNames,
  besideLoadedLibraries,
  separateFromDependencies,
  planSharedDeclarationNames,
  type NamedElsewhere,
  type SharedDeclarationPlan,
  libraryDeclaredNameOf,
} from "./library/library-shared-declarations.js";
import {
  addClashRename,
  clashRenameRefusal,
  clashRenameTakenBy,
  clashRenamedName,
  declaredBeside,
  declaredNameOfEmitted,
  renameClashingDeclarations,
  respellClashRenames,
  withRecordedCppNames,
  type ClashRenames,
} from "./library/clash-renames.js";
import { lowerAnyInputs } from "./semantic/any-inputs.js";
import {
  applyTypeDefaults,
  inheritStructDefaults,
  type ArrayShape,
} from "./frontend/type-defaults.js";
import { libraryTypeDefault } from "./library/library-methods.js";
import { lowerBitType } from "./semantic/bit-type.js";
import { unionLoweringErrors } from "./semantic/union.js";
import {
  fbInitLoweringErrors,
  libraryGlobalsFbInitName,
  symbolTableFbInitLookup,
} from "./semantic/fb-init.js";
import { namedBitConstant, walkAST } from "./ast-utils.js";
import { bundledForms } from "./library/bundled-forms.js";
import { markBitConversions } from "./semantic/bit-conversions.js";
import {
  buildLibraryTypeDefinition,
  dedupeStlibArchives,
  libraryBaseLibraries,
  makeTypeRef,
  registerLibrarySymbols,
  settleLibraryAliases,
  unloadedBaseLibraries,
} from "./library/library-loader.js";
import { headerSubrangeLow } from "./library/library-utils.js";
import { libraryInterfaceDeclaration } from "./library/library-methods.js";
import {
  archivesWithCppNames,
  globalCppNamesOf,
  libraryCppNames,
  libraryDeclaredCppNames,
  ownCppNames,
  ownGlobalCppNames,
  libraryGlobalCppNames,
  renameRuntimeCollidingPous,
} from "./backend/pou-naming.js";
import { withGlobalCppNames } from "./backend/global-naming.js";
import type {
  LibraryChunk,
  LibraryFBEntry,
  StlibArchive,
} from "./library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "./library/library-manifest.js";
import { recordSourceTokens } from "./source-names.js";
import { annotateErrorsWithPouContext } from "./diagnostic-pou-context.js";
import {
  iec3IdentifierErrors,
  iec3IlLabelErrors,
  iec3IlWarningMessage,
  literalUnderscoreErrors,
  sourceNameLocator,
} from "./semantic/iec3-rules.js";
import {
  DialectError,
  FEATURES,
  IEC_PROFILE,
  featureRefusalMessage,
  hasFeature,
  profilesWithFeature,
  resolveDialect,
  type DialectRequest,
  type ResolvedDialect,
} from "./dialect.js";
import type { ILexingResult, IToken } from "chevrotain";
import {
  declaredSpellings,
  nameSpelling,
  respellDiagnostics,
  spellingsOf,
} from "./semantic/declared-spellings.js";
import {
  isConditionalPragma,
  shortPragmaText,
  tokenize,
} from "./frontend/lexer.js";
import { movePlacesToIl, type ILFilePlaces } from "./il/il-positions.js";
import { loneCrAsLf } from "./frontend/source-scanner.js";
import {
  applyConditionalPragmas,
  conditionalPragmaHint,
  sourcePrepFor,
  validatePragmaDefines,
  addPragmaHint,
  type SourcePrep,
} from "./frontend/conditional-pragmas.js";

/**
 * Default compilation options
 */
export const defaultOptions: CompileOptions = {
  debug: false,
  lineMapping: true,
  optimizationLevel: 0,
};

/** Conservative include-path character set: alphanumerics, dot, slash,
 *  hyphen, underscore, plus.  Disallows quotes, backslashes, and newlines
 *  so a `pouIncludes` entry can never break out of `#include "..."` and
 *  splice unintended directives into a generated TU. */
const INCLUDE_PATH_RE = /^[\w./+-]+$/;

/**
 * Reject obviously-malformed option values up front so misuse surfaces as
 * a thrown error from the API entry point, not as broken C++ later in
 * the pipeline.  Keep the checks narrow: the goal is to close foot-guns
 * without becoming a schema validator.
 */
function validateCompileOptions(options: CompileOptions): void {
  for (const include of options.pouIncludes ?? []) {
    if (typeof include !== "string" || !INCLUDE_PATH_RE.test(include)) {
      throw new TypeError(
        `pouIncludes entry ${JSON.stringify(include)} is not a valid include filename ` +
          `(allowed characters: alphanumerics, '.', '/', '-', '_', '+').`,
      );
    }
  }
  const listNames = [
    options.globalListName,
    ...(options.additionalSources ?? []).map((s) => s.globalListName),
  ];
  for (const name of listNames) {
    if (name !== undefined && !isGlobalListName(name)) {
      throw new TypeError(
        `globalListName ${JSON.stringify(name)} is not an identifier`,
      );
    }
  }
  validatePragmaDefines(options.pragmaDefines);
  validatePragmaDefines(options.filePragmaDefines);
  for (const addl of options.additionalSources ?? []) {
    validatePragmaDefines(addl.pragmaDefines);
  }
}

/** The dialect fields of the compile options, as a resolveDialect request. */
function dialectRequestFromOptions(
  options: Partial<CompileOptions>,
): DialectRequest {
  const req: DialectRequest = {};
  if (options.dialect !== undefined) req.dialect = options.dialect;
  if (options.dialectFiles) req.dialectFiles = options.dialectFiles;
  if (options.dialectPath) req.dialectPath = options.dialectPath;
  if (options.features) req.features = options.features;
  return req;
}

// ---------------------------------------------------------------------------
// Library tree-shaking: only include libraries whose symbols are referenced
// ---------------------------------------------------------------------------

/**
 * Function-level tree-shake: determine which library chunks are
 * reachable from the user's AST and need to be emitted into the
 * final `generated.hpp` / `generated.cpp`.
 *
 * Walks every kind of cross-symbol reference the codegen relies on
 * (function calls, variable & inline-global reads, type references,
 * FB inheritance / interface implements), maps each name through a
 * symbol→chunk index built across all archives, then BFS-traverses
 * the chunk dep graph baked into each archive at library compile
 * time.
 *
 * Returns a `Map<libraryName, Set<chunkName>>` describing the
 * reachable subset of each archive. Archives whose entry is empty
 * (or absent) contribute nothing to the user's output.
 *
 * Test builds bypass the shake: every chunk of every archive is
 * declared reachable so the test harness sees the full symbol set
 * regardless of what the source AST happens to reference.
 */
/**
 * `archives` with each after the archives it depends on (manifest-level
 * `dependencies`, by name), otherwise in load order: a stable topological
 * order, the same array order when it already is one.
 */
function inDependencyOrder(archives: StlibArchive[]): StlibArchive[] {
  const byName = new Map(archives.map((a) => [a.manifest.name, a] as const));
  const ordered: StlibArchive[] = [];
  const seen = new Set<StlibArchive>();
  const visit = (archive: StlibArchive): void => {
    if (seen.has(archive)) return;
    seen.add(archive);
    for (const dep of archive.dependencies ?? []) {
      const found = byName.get(dep.name);
      if (found !== undefined) visit(found);
    }
    ordered.push(archive);
  };
  for (const archive of archives) visit(archive);
  return ordered;
}

function collectUsedSymbols(
  ast: CompilationUnit,
  archives: StlibArchive[],
  includeEverything: boolean,
  blocked: ReadonlyMap<string, OverrideMismatch> = new Map(),
  fbInit = false,
): Map<string, Set<string>> {
  // A test file may name what a declaration of the program hides, where its C++ name differs
  const shadowed = userDeclaredNames(ast, archives, includeEverything);
  // When asked to include everything (test builds), short-circuit, leaving out
  // the library chunks a user declaration shadows and every chunk needing one,
  // or needing a bundled declaration a user library replaces incompatibly.
  if (includeEverything) {
    const all = new Map<string, Set<string>>();
    const byKey = new Map<string, LibraryChunk[]>();
    for (const archive of archives) {
      const names = new Set<string>();
      for (const c of archive.chunks ?? []) {
        const key = `${archive.manifest.name}:${c.name}`;
        const list = byKey.get(key) ?? [];
        list.push(c);
        byKey.set(key, list);
        names.add(c.name);
      }
      all.set(archive.manifest.name, names);
    }
    // One C++ name in two libraries: the one the program needs, else the first loaded
    const left = libraryClashLosers(ast, archives, all, shadowed, blocked);
    for (const key of chunksLackingLibrary(ast, archives, shadowed)) {
      left.add(key);
    }
    const excluded = {
      has: (key: string): boolean => blocked.has(key) || left.has(key),
    };
    for (const archive of archives) {
      const chunkNames = new Set<string>();
      for (const chunk of archive.chunks ?? []) {
        if (
          (shadowed.size === 0 && blocked.size === 0 && left.size === 0) ||
          (!left.has(`${archive.manifest.name}:${chunk.name}`) &&
            !needsShadowedChunk(chunk, byKey, shadowed, excluded))
        ) {
          chunkNames.add(chunk.name);
        }
      }
      all.set(archive.manifest.name, chunkNames);
    }
    return all;
  }
  return shakeLibraryChunks(ast, archives, shadowed, blocked, fbInit).byLibrary;
}

/**
 * For a test build, which emits every chunk: the `<library>:<chunk>` keys of
 * those that name a declaration of a library that is not loaded, unless one of
 * the sources takes its place. One the program needs is reported before
 * ({@link libraryShadowErrors}).
 */
function chunksLackingLibrary(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  shadowed: ReadonlySet<string>,
): string[] {
  const loaded = new Set(archives.map((a) => a.manifest.name));
  const sourceBlocks = sourceBlockNames(ast);
  const lacking: string[] = [];
  for (const archive of archives) {
    for (const chunk of archive.chunks ?? []) {
      const absent = chunk.deps
        .filter((d) => !loaded.has(d.library))
        .map((d) => d.name.toUpperCase());
      if (absent.length === 0) continue;
      // A block of the sources is declared after the library's classes
      const incomplete = absent.filter((name) => sourceBlocks.has(name));
      if (
        absent.some((name) => !shadowed.has(name)) ||
        (incomplete.length > 0 &&
          needsCompleteBlock(
            chunk,
            withArrayAliases(archives, new Set(incomplete)),
          ))
      ) {
        lacking.push(`${archive.manifest.name}:${chunk.name}`);
      }
    }
  }
  return lacking;
}

/** Upper-cased names of the blocks and interfaces the sources declare. */
function sourceBlockNames(ast: CompilationUnit): Set<string> {
  return new Set(
    [
      ...ast.functionBlocks,
      ...ast.interfaces.filter((i) => i.library === undefined),
    ].map((d) => d.name.toUpperCase()),
  );
}

/**
 * For a test build, which emits every chunk: the `<library>:<chunk>` keys left
 * out where chunks of two libraries share one C++ name. The one kept is the
 * one the program needs (as {@link shakeLibraryChunks} finds it), else the
 * first loaded, which is the one a bare name resolves to.
 */
function libraryClashLosers(
  ast: CompilationUnit,
  archives: StlibArchive[],
  all: ReadonlyMap<string, ReadonlySet<string>>,
  shadowed: Set<string>,
  blocked: ReadonlyMap<string, OverrideMismatch>,
): Set<string> {
  const losers = new Set<string>();
  const groups = cppNameClashes(archives, all);
  if (groups.length === 0) return losers;
  const needed = shakeLibraryChunks(ast, archives, shadowed, blocked).byLibrary;
  for (const { decls } of groups) {
    const keep =
      decls.find((d) => needed.get(d.library)?.has(d.name) === true) ??
      decls[0]!;
    for (const d of decls) {
      if (d !== keep) losers.add(`${d.library}:${d.name}`);
    }
  }
  return losers;
}

/**
 * Upper-cased names the user's AST declares at global level: POUs,
 * interfaces, types and top-level / CONFIGURATION globals. A library chunk of
 * the same name is shadowed: it is never emitted, since its C++ declaration
 * would collide with the user's.
 */
function userDeclaredNames(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  /** Only what the sources declare under the library's C++ name. */
  collidingOnly = false,
): Set<string> {
  const names = new Set<string>();
  const add = (n: string): void => {
    names.add(n.toUpperCase());
  };
  for (const pou of [
    ...ast.programs,
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.interfaces.filter((i) => i.library === undefined),
    ...ast.types,
  ]) {
    add(pou.name);
  }
  const blocks = [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ];
  for (const block of blocks) {
    for (const decl of block.declarations) decl.names.forEach(add);
  }
  // A library declaration emitted under a C++ name of its own is shadowed by
  // its declared name, and only by it.
  const cppNames = libraryDeclaredCppNames(archives);
  const shadowed = new Set<string>();
  for (const n of names) {
    const declared = cppNames.get(n);
    if (declared === undefined || declared === n || names.has(declared)) {
      shadowed.add(n);
    }
  }
  for (const [cpp, declared] of collidingOnly ? [] : cppNames) {
    if (names.has(declared)) shadowed.add(cpp);
  }
  return shadowed;
}

/**
 * True when `chunk` is shadowed by a user declaration, or reaches one, or a
 * `blocked` override, through its dependency edges.
 */
function needsShadowedChunk(
  chunk: LibraryChunk,
  byKey: Map<string, LibraryChunk[]>,
  shadowed: Set<string>,
  blocked: { has(key: string): boolean } = new Set<string>(),
): boolean {
  const seen = new Set<LibraryChunk>();
  const stack = [chunk];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    if (shadowed.has(cur.name.toUpperCase())) return true;
    for (const dep of cur.deps) {
      const key = `${dep.library}:${dep.name}`;
      if (blocked.has(key)) return true;
      for (const next of byKey.get(key) ?? []) {
        if (!seen.has(next)) stack.push(next);
      }
    }
  }
  return false;
}

/**
 * A library chunk the program needs whose name a user declaration shadows:
 * `needer` is the reachable chunk that depends on it.
 */
interface ShadowConflict {
  name: string;
  library: string;
  needer: string;
  /** The sources read a value of the library enumeration `name` directly. */
  directEnum?: true;
}

/** What a reachable chunk needs of a library that is not loaded. */
interface MissingDependency {
  name: string;
  /** The library that needs it. */
  needer: string;
  /**
   * The sources declare the name, which stands in for it: "used" by the
   * library's C++, or "refused" where a class of it needs the block complete.
   */
  standIn?: "used" | "refused";
}

/**
 * Whether the C++ declaration of `chunk` needs a class of `blocks` complete: a
 * base, or a member or global held by value, not a pointer or reference to it.
 */
function needsCompleteBlock(
  chunk: LibraryChunk,
  blocks: ReadonlySet<string>,
): boolean {
  if (chunk.kind === "function" || blocks.size === 0) return false;
  const name = `(?:${[...blocks].join("|")})\\b`;
  return new RegExp(
    `^\\s*(?:class \\w+[^{;]*[:,][^{;]*\\b${name}|(?:inline )?(?:Array\\dD<)*${name}[^(*&]*;\\s*$)`,
    "m",
  ).test(chunk.header);
}

/** `blocks` with the library TYPEs that are ARRAYs of one of them (`using T = Array1D<B, 0, 1>;`). */
function withArrayAliases(
  archives: readonly StlibArchive[],
  blocks: ReadonlySet<string>,
): Set<string> {
  const names = new Set(blocks);
  if (names.size === 0) return names;
  for (let size = -1; size !== names.size; ) {
    size = names.size;
    const alias = new RegExp(
      `^\\s*using (\\w+) = (?:Array\\dD<)*(?:${[...names].join("|")})\\b[^*&]*;`,
      "gm",
    );
    for (const archive of archives) {
      for (const chunk of archive.chunks ?? []) {
        if (chunk.kind !== "type") continue;
        for (const match of chunk.header.matchAll(alias)) names.add(match[1]!);
      }
    }
  }
  return names;
}

/**
 * The upper-cased names a test file calls and uses as types; not a call of one
 * of its own variables.
 */
function testFileUses(testFile: TestFile): {
  calls: Set<string>;
  types: Set<string>;
  /** Names read or written that neither SETUP nor the TEST declares. */
  globals: Set<string>;
} {
  const globals = new Set<string>();
  const calls = new Set<string>();
  const types = new Set<string>();
  const { setup, teardown, testCases } = testFile;
  const namesOf = (blocks: readonly VarBlock[]): string[] =>
    blocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    );
  const shared = setup?.varBlocks ?? [];
  const parts = [
    { own: shared, body: [...(setup?.body ?? []), ...(teardown?.body ?? [])] },
    ...testCases.map((tc) => ({ own: tc.varBlocks, body: tc.body })),
  ];
  for (const { own, body } of parts) {
    const variables = new Set([...namesOf(shared), ...namesOf(own)]);
    for (const root of [...own, ...body] as ASTNode[]) {
      walkAST(root, (node) => {
        if (node.kind === "FunctionCallExpression") {
          const call = node as FunctionCallExpression;
          const upper = call.functionName.toUpperCase();
          if (!variables.has(upper)) calls.add(upper);
        } else if (node.kind === "MockFunctionStatement") {
          calls.add((node as MockFunctionStatement).functionName.toUpperCase());
        } else if (node.kind === "VariableExpression") {
          const upper = (node as VariableExpression).name.toUpperCase();
          if (!variables.has(upper)) globals.add(upper);
        } else if (node.kind === "ForStatement") {
          const upper = (node as ForStatement).controlVariable.toUpperCase();
          if (!variables.has(upper)) globals.add(upper);
        } else if (node.kind === "TypeReference") {
          const type = node as TypeReference;
          types.add(type.name.toUpperCase());
          if (type.elementTypeName !== undefined) {
            types.add(type.elementTypeName.toUpperCase());
          }
        }
      });
    }
  }
  return { calls, types, globals };
}

/**
 * Tree-shake the archives from the names the user's AST references. A name
 * the user declares never seeds a library chunk; a reachable chunk that still
 * depends on one is reported as a conflict and left out.
 */
function shakeLibraryChunks(
  ast: CompilationUnit,
  archives: StlibArchive[],
  shadowed: Set<string>,
  blocked: ReadonlyMap<string, OverrideMismatch> = new Map(),
  /** Keep each library's global FB_init function (libraryGlobalsFbInitName) and what it needs. */
  fbInit = false,
  /** Test files whose uses count as the program's. */
  testFiles: readonly TestFile[] = [],
): {
  byLibrary: Map<string, Set<string>>;
  conflicts: ShadowConflict[];
  /** A reachable chunk needing a bundled declaration a user library replaces incompatibly. */
  overrideConflicts: Array<{
    mismatch: OverrideMismatch;
    needer: string;
    neederLibrary: string;
  }>;
  /**
   * A name declared by more than one library that the program needs from
   * each; `declared` and `cppName` when different names share one C++ name.
   */
  clashes: Array<{
    name: string;
    libraries: string[];
    declared?: string[];
    cppName?: string;
  }>;
  /** What reachable chunks need of libraries that are not loaded, by library. */
  missing: Map<string, MissingDependency>;
} {
  const missing = new Map<string, MissingDependency>();
  /** Each name of a library not loaded that the sources declare too. */
  const standIns = new Map<
    string,
    readonly [library: string, at: MissingDependency]
  >();
  const sourceBlocks = sourceBlockNames(ast);
  const loaded = new Set(archives.map((a) => a.manifest.name));
  const conflicts: ShadowConflict[] = [];
  const overrideConflicts: Array<{
    mismatch: OverrideMismatch;
    needer: string;
    neederLibrary: string;
  }> = [];

  // Build symbol→{library, chunk} index across every archive.  Names
  // are uppercased to match how chunks are keyed (the codegen
  // normalises every emitted identifier to uppercase before sealing
  // chunk boundaries).
  const symbolIndex = new Map<
    string,
    { library: string; chunk: string; kind: LibraryChunk["kind"] }
  >();
  // Per-library chunk-name lookup so the dep BFS can resolve chunks
  // it already named when the consumer didn't reference them directly.
  // One key can name a TYPE/FB chunk and an inline global chunk (Global type/value namespace separation).
  const chunkByKey = new Map<
    string,
    Array<{ library: string; chunk: string; kind: LibraryChunk["kind"] }>
  >();
  // A name used as a TYPE may be a library's enum value elsewhere: the type's
  // own chunk is the one a type reference needs
  const typeIndex = new Map<
    string,
    { library: string; chunk: string; kind: LibraryChunk["kind"] }
  >();

  for (const archive of archives) {
    const libName = archive.manifest.name;
    for (const chunk of archive.chunks ?? []) {
      const entry = { library: libName, chunk: chunk.name };
      // A name two libraries declare is the first one's, as it resolves
      if (!symbolIndex.has(chunk.name.toUpperCase())) {
        symbolIndex.set(chunk.name.toUpperCase(), {
          ...entry,
          kind: chunk.kind,
        });
      }
      if (
        (chunk.kind === "type" || chunk.kind === "functionBlock") &&
        !typeIndex.has(chunk.name.toUpperCase())
      ) {
        typeIndex.set(chunk.name.toUpperCase(), { ...entry, kind: chunk.kind });
      }
      const key = `${libName}:${chunk.name}`;
      chunkByKey.set(key, [
        ...(chunkByKey.get(key) ?? []),
        { ...entry, kind: chunk.kind },
      ]);
    }
    // A declaration emitted under its `cppName` is also reached by its declared name.
    const m = archive.manifest;
    for (const decl of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
    ]) {
      const upper = decl.name.toUpperCase();
      const target =
        decl.cppName !== undefined
          ? symbolIndex.get(decl.cppName.toUpperCase())
          : undefined;
      if (target?.library === libName && !symbolIndex.has(upper)) {
        symbolIndex.set(upper, target);
      }
      const typeKind =
        target?.kind === "type" || target?.kind === "functionBlock";
      if (typeKind && target?.library === libName && !typeIndex.has(upper)) {
        typeIndex.set(upper, target);
      }
    }
    // `LA.G` names a global by its C++ name, which its chunk does not carry
    for (const { name, cppName } of m.globals ?? []) {
      const declared = name.toUpperCase();
      const upper = cppName?.toUpperCase();
      // A list's variable has its chunk named `LIST__NAME`
      const emitted =
        upper === undefined ? undefined : chunkByKey.get(`${libName}:${upper}`);
      if (emitted !== undefined && !chunkByKey.has(`${libName}:${declared}`)) {
        chunkByKey.set(`${libName}:${declared}`, emitted);
        if (!symbolIndex.has(declared)) symbolIndex.set(declared, emitted[0]!);
      }
      const target = symbolIndex.get(declared);
      if (
        upper !== undefined &&
        target?.library === libName &&
        !symbolIndex.has(upper)
      ) {
        symbolIndex.set(upper, target);
      }
    }
  }

  // Seed the reachable set from names the user AST references.
  const referencedNames = new Set<string>();
  // Names read as variables: they seed only a global or a type, never a
  // function or block that merely shares a local's or parameter's name.
  const variableNames = new Set<string>();
  // Names used as a type: they seed the chunk declaring the type, even when
  // another library declares a function, global or enum value of the name
  const typeNames = new Set<string>();
  // A library enumeration's members: a bare read of one is the enum's value,
  // not another library's global of the name
  const enumMembers = new Set<string>();
  for (const archive of archives) {
    for (const t of archive.manifest.types) {
      if (t.kind !== "enum" || t.qualifiedOnly === true) continue;
      for (const m of t.members ?? []) enumMembers.add(m.name.toUpperCase());
    }
  }
  // A bare read of a library enumeration's value needs the chunk declaring
  // that enumeration, so the value can be qualified (`EA::LA`). Names the
  // sources declare take precedence over a library enumerator.
  const enumOwners = new Map<
    string,
    Array<{ typeName: string; library: string }>
  >();
  const enumTypeOwners = new Map<string, string>();
  for (const archive of archives) {
    for (const t of archive.manifest.types) {
      if (t.kind !== "enum") continue;
      const typeName = t.name.toUpperCase();
      if (!enumTypeOwners.has(typeName)) {
        enumTypeOwners.set(typeName, archive.manifest.name);
      }
      if (t.qualifiedOnly === true) continue;
      for (const m of t.members ?? []) {
        const key = m.name.toUpperCase();
        const owners = enumOwners.get(key) ?? [];
        owners.push({ typeName: t.name, library: archive.manifest.name });
        enumOwners.set(key, owners);
      }
    }
  }
  const sourceNames = sourceNamesOverLibraryEnums(ast);
  const bareEnumMembers = new Set<string>();
  /** Bare reads the checker resolved to a library enumeration, by member name. */
  const resolvedBareEnums = new Map<string, Set<string>>();
  /** The variables a program, function, block or interface declares (methods too). */
  const declaredVars = (pou: {
    varBlocks?: VarBlock[];
    methods?: Array<{ varBlocks?: VarBlock[] }>;
  }): Set<string> => {
    const names = new Set<string>();
    for (const blocks of [
      pou.varBlocks ?? [],
      ...(pou.methods ?? []).map((m) => m.varBlocks ?? []),
    ]) {
      for (const b of blocks) {
        for (const d of b.declarations) {
          for (const n of d.names) names.add(n.toUpperCase());
        }
      }
    }
    return names;
  };
  const addNamedBit = (
    access: VariableExpression | CallResultAccessExpression,
    localVars: ReadonlySet<string>,
  ): void => {
    const upper = namedBitConstant(access)?.toUpperCase();
    if (upper !== undefined && !localVars.has(upper)) variableNames.add(upper);
  };
  const visit = (node: ASTNode, localVars: ReadonlySet<string>): void => {
    switch (node.kind) {
      case "FunctionCallExpression": {
        const fc = node as FunctionCallExpression;
        referencedNames.add(fc.functionName.toUpperCase());
        // `G.M()` calls a METHOD of the global G
        const dot = fc.functionName.indexOf(".");
        if (dot > 0) {
          const head = fc.functionName.slice(0, dot).toUpperCase();
          if (!localVars.has(head)) variableNames.add(head);
        }
        // ADR(name) of a library FUNCTION: a callback operand is a function,
        // not a variable read of that name.
        if (fc.functionName.toUpperCase() === "ADR") {
          for (const arg of fc.arguments) {
            let operand = arg.value;
            while (operand.kind === "ParenthesizedExpression") {
              operand = operand.expression;
            }
            if (operand.kind !== "VariableExpression") continue;
            const upper = operand.name.toUpperCase();
            if (localVars.has(upper)) continue;
            if (symbolIndex.get(upper)?.kind === "function") {
              referencedNames.add(upper);
            }
          }
        }
        break;
      }
      case "VarBlock": {
        const block = node as VarBlock;
        if (block.blockType !== "VAR_EXTERNAL") break;
        for (const name of block.declarations.flatMap((d) => d.names)) {
          variableNames.add(name.toUpperCase());
        }
        break;
      }
      case "VariableExpression": {
        // Inline-global reads (e.g. `MATH.PI2`) show up as
        // VariableExpression with name="MATH".
        const ve = node as VariableExpression;
        // A bare read of an enum member is the enum's value, not a global of
        // the name; a field or index needs that global
        const bare =
          !ve.isDereference &&
          ve.fieldAccess.length === 0 &&
          ve.subscripts.length === 0 &&
          (ve.accessChain?.length ?? 0) === 0;
        if (
          ve.libraryGlobal === true ||
          !bare ||
          !enumMembers.has(ve.name.toUpperCase())
        ) {
          variableNames.add(ve.name.toUpperCase());
        } else {
          const resolved = ve.resolvedType;
          if (resolved?.typeKind === "enum") {
            // Its enumeration's C++ declaration is needed to qualify the value
            const enumName = (resolved as EnumType).name.toUpperCase();
            typeNames.add(enumName);
            const member = ve.name.toUpperCase();
            const names = resolvedBareEnums.get(member) ?? new Set<string>();
            names.add(enumName);
            resolvedBareEnums.set(member, names);
          } else if (
            resolved === undefined &&
            !localVars.has(ve.name.toUpperCase())
          ) {
            // An operand type the checker did not keep (an initial value): a
            // library enumerator unless this POU declares the name
            bareEnumMembers.add(ve.name.toUpperCase());
          }
        }
        // `SIZEOF(T)` of a library type needs its class
        if (ve.namesType === true) typeNames.add(ve.name.toUpperCase());
        addNamedBit(ve, localVars);
        break;
      }
      case "CallResultAccessExpression":
        addNamedBit(node as CallResultAccessExpression, localVars);
        break;
      case "ForStatement": {
        const upper = (node as ForStatement).controlVariable.toUpperCase();
        if (!localVars.has(upper)) variableNames.add(upper);
        break;
      }
      case "TypeReference": {
        const tr = node as TypeReference;
        typeNames.add(tr.name.toUpperCase());
        if (tr.elementTypeName) {
          typeNames.add(tr.elementTypeName.toUpperCase());
        }
        // An ARRAY[*] (`__VLA_1D_ST`) names its element
        const element = /^__VLA_\d+D_(.+)$/i.exec(tr.name)?.[1];
        if (element !== undefined) typeNames.add(element.toUpperCase());
        break;
      }
      case "FunctionBlockDeclaration": {
        const fbd = node as FunctionBlockDeclaration;
        if (fbd.extends) typeNames.add(fbd.extends.toUpperCase());
        if (fbd.implements) {
          for (const iface of fbd.implements) {
            typeNames.add(iface.toUpperCase());
          }
        }
        break;
      }
      case "InterfaceDeclaration": {
        const id = node as InterfaceDeclaration;
        if (id.extends) {
          for (const base of id.extends) {
            typeNames.add(base.toUpperCase());
          }
        }
        break;
      }
    }
  };
  const walkWith = (root: ASTNode, localVars: ReadonlySet<string>): void =>
    walkAST(root, (node: ASTNode) => visit(node, localVars));
  for (const prog of ast.programs) walkWith(prog, declaredVars(prog));
  for (const fn of ast.functions) walkWith(fn, declaredVars(fn));
  for (const fb of ast.functionBlocks) walkWith(fb, declaredVars(fb));
  for (const itf of ast.interfaces) {
    if (itf.library === undefined) walkWith(itf, declaredVars(itf));
  }
  for (const t of ast.types) walkWith(t, new Set());
  for (const c of ast.configurations) walkWith(c, new Set());
  for (const block of ast.globalVarBlocks) walkWith(block, new Set());
  for (const action of ast.actions) walkWith(action, new Set());
  for (const fb of ast.functionBlocks) {
    for (const { name } of fb.globalAliases ?? []) {
      variableNames.add(name.toUpperCase());
    }
  }
  for (const t of ast.referenceArrayAliases ?? []) walkWith(t, new Set());
  for (const uses of testFiles.map(testFileUses)) {
    for (const name of uses.calls) referencedNames.add(name);
    for (const name of uses.types) typeNames.add(name);
    for (const name of uses.globals) variableNames.add(name);
  }

  // BFS through the chunk dep graph.
  const reachable = new Set<string>(); // keys: "<library>:<chunk>"
  const queue: Array<{ library: string; chunk: string }> = [];

  const seed = (name: string, asVariable: boolean): void => {
    if (shadowed.has(name)) return;
    const entry = symbolIndex.get(name);
    if (!entry) return;
    if (asVariable) {
      const chunks = chunkByKey.get(`${entry.library}:${entry.chunk}`) ?? [
        entry,
      ];
      if (
        !chunks.some(
          (chunk) => chunk.kind === "inlineGlobal" || chunk.kind === "type",
        )
      ) {
        return;
      }
    }
    const key = `${entry.library}:${entry.chunk}`;
    if (!reachable.has(key)) {
      reachable.add(key);
      queue.push({ library: entry.library, chunk: entry.chunk });
    }
  };
  for (const [member, enumNames] of resolvedBareEnums) {
    if (sourceNames.has(member)) continue;
    for (const enumName of enumNames) {
      if (!shadowed.has(enumName)) continue;
      const library = enumTypeOwners.get(enumName);
      if (library !== undefined) {
        conflicts.push({
          name: enumName,
          library,
          needer: "",
          directEnum: true,
        });
      }
    }
  }
  for (const member of bareEnumMembers) {
    if (sourceNames.has(member)) continue;
    for (const owner of enumOwners.get(member) ?? []) {
      const typeName = owner.typeName.toUpperCase();
      if (shadowed.has(typeName)) {
        conflicts.push({
          name: typeName,
          library: owner.library,
          needer: "",
          directEnum: true,
        });
      } else {
        typeNames.add(typeName);
      }
    }
  }
  for (const name of typeNames) {
    const entry = shadowed.has(name) ? undefined : typeIndex.get(name);
    if (entry === undefined) continue;
    const key = `${entry.library}:${entry.chunk}`;
    if (!reachable.has(key)) {
      reachable.add(key);
      queue.push({ library: entry.library, chunk: entry.chunk });
    }
  }
  for (const name of referencedNames) seed(name, false);
  for (const name of variableNames) seed(name, true);
  // A loaded library's global instances run their FB_init, used or not
  if (fbInit) {
    for (const archive of archives) {
      const chunk = libraryGlobalsFbInitName(archive.manifest.name);
      const key = `${archive.manifest.name}:${chunk}`;
      if (
        !reachable.has(key) &&
        (archive.chunks ?? []).some((c) => c.name === chunk)
      ) {
        reachable.add(key);
        queue.push({ library: archive.manifest.name, chunk });
      }
    }
  }

  // Build a fast lookup from "<library>:<chunk>" → chunk objects so
  // the BFS can read every chunk's pre-computed deps under one name.
  const chunkLookup = new Map<
    string,
    Array<{
      archive: StlibArchive;
      chunk: NonNullable<StlibArchive["chunks"]>[number];
    }>
  >();
  for (const archive of archives) {
    for (const chunk of archive.chunks ?? []) {
      const key = `${archive.manifest.name}:${chunk.name}`;
      chunkLookup.set(key, [
        ...(chunkLookup.get(key) ?? []),
        { archive, chunk },
      ]);
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const lookups = chunkLookup.get(`${cur.library}:${cur.chunk}`) ?? [];
    for (const lookup of lookups) {
      for (const dep of lookup.chunk.deps) {
        const depKey = `${dep.library}:${dep.name}`;
        if (reachable.has(depKey)) continue;
        const mismatch = blocked.get(depKey);
        if (mismatch !== undefined) {
          overrideConflicts.push({
            mismatch,
            needer: cur.chunk,
            neederLibrary: cur.library,
          });
          continue;
        }
        const targets = chunkByKey.get(depKey);
        if (!targets || targets.length === 0) {
          if (!loaded.has(dep.library)) {
            const upper = dep.name.toUpperCase();
            const at = { name: dep.name, needer: cur.library };
            if (shadowed.has(upper)) {
              standIns.set(`${dep.library}:${upper}`, [dep.library, at]);
            } else if (!missing.has(dep.library)) {
              missing.set(dep.library, at);
            }
          }
          continue;
        }
        if (shadowed.has(dep.name.toUpperCase())) {
          conflicts.push({
            name: dep.name,
            library: dep.library,
            needer: cur.chunk,
          });
          continue;
        }
        // The chunk's own name, where the dependency has the declared one
        const chunk = targets[0]!.chunk;
        const chunkKey = `${dep.library}:${chunk}`;
        if (reachable.has(chunkKey)) continue;
        reachable.add(chunkKey);
        queue.push({ library: dep.library, chunk });
      }
    }
  }

  // A block needed complete stops the build: it is reported before one that stands in
  const refused = [...standIns.values()].filter(([, { name }]) => {
    const upper = name.toUpperCase();
    if (!sourceBlocks.has(upper)) return false;
    const names = withArrayAliases(archives, new Set([upper]));
    return [...reachable].some((key) =>
      (chunkLookup.get(key) ?? []).some(({ chunk }) =>
        needsCompleteBlock(chunk, names),
      ),
    );
  });
  for (const [library, at] of refused) {
    if (!missing.has(library)) {
      missing.set(library, { ...at, standIn: "refused" });
    }
  }
  for (const [library, at] of standIns.values()) {
    if (!missing.has(library)) missing.set(library, { ...at, standIn: "used" });
  }

  // Group reachable chunks by library.
  const byLibrary = new Map<string, Set<string>>();
  for (const key of reachable) {
    const sepIdx = key.indexOf(":");
    const lib = key.slice(0, sepIdx);
    const name = key.slice(sepIdx + 1);
    let set = byLibrary.get(lib);
    if (!set) {
      set = new Set();
      byLibrary.set(lib, set);
    }
    set.add(name);
  }

  const clashes = cppNameClashes(archives, byLibrary).map((group) => ({
    name: group.decls[0]!.name.toUpperCase(),
    libraries: group.decls.map((d) => d.library),
    ...(group.decls.some((d) => d.name.toUpperCase() !== group.cppName)
      ? {
          declared: group.decls.map((d) => d.name.toUpperCase()),
          cppName: group.cppName,
        }
      : {}),
  }));

  return { byLibrary, conflicts, overrideConflicts, clashes, missing };
}

/**
 * The C++ names that chunks of more than one library in `byLibrary` are
 * emitted under (a global under its recorded `cppName`, `Sqrt` as `SQRT__`),
 * each with its chunks in `byLibrary`'s order.
 */
function cppNameClashes(
  archives: readonly StlibArchive[],
  byLibrary: ReadonlyMap<string, ReadonlySet<string>>,
): Array<{ cppName: string; decls: Array<{ library: string; name: string }> }> {
  const globalCppName = new Map<string, string>();
  for (const archive of archives) {
    for (const g of archive.manifest.globals ?? []) {
      if (g.cppName === undefined) continue;
      globalCppName.set(
        `${archive.manifest.name}:${g.name.toUpperCase()}`,
        g.cppName.toUpperCase(),
      );
    }
  }
  const owners = new Map<string, Array<{ library: string; name: string }>>();
  for (const [lib, names] of byLibrary) {
    for (const name of names) {
      const upper = name.toUpperCase();
      const emitted = globalCppName.get(`${lib}:${upper}`) ?? upper;
      owners.set(emitted, [
        ...(owners.get(emitted) ?? []),
        { library: lib, name },
      ]);
    }
  }
  return [...owners]
    .filter(([, decls]) => decls.length > 1)
    .map(([cppName, decls]) => ({ cppName, decls }));
}

/** The text of {@link needsUnloaded} in an error. */
const NEEDS_UNLOADED =
  /needs '[^']*' of library '[^']*', which is not loaded: /;

/** A library-wide error, at no source position. */
function libraryError(message: string): CompileError {
  return { message, line: 0, column: 0, severity: "error" };
}

/**
 * Rename each declaration of a name the program needs from more than one
 * library, but the first library's, in `archives` (replaced in place) and
 * record it in `renames`. Errors for a rename that cannot be made; a clash
 * left is reported by {@link libraryShadowErrors}.
 *
 * It runs after analysis, which stays valid: a declaration renamed here is
 * never the first library's, which is the one a bare name resolves to (the
 * symbol table keeps the first library's symbol of a name), and the program
 * does not name it qualified (that was renamed in the lowering). Only library
 * chunks reach it, and they are what is renamed.
 */
function renameNeededClashes(
  ast: CompilationUnit,
  archives: StlibArchive[],
  blocked: ReadonlyMap<string, OverrideMismatch>,
  renames: ClashRenames,
  /** A library is being compiled: its dependencies keep their declared names. */
  keepNames: boolean,
  /** The libraries' global instances run their FB_init. */
  fbInit: boolean,
): CompileError[] {
  // A rename can make a renamed chunk's dependencies needed: a few rounds
  for (let round = 0; round < 8; round++) {
    const shake = shakeLibraryChunks(
      ast,
      archives,
      userDeclaredNames(ast, archives),
      blocked,
      fbInit,
    );
    const more: ClashRenames = new Map();
    for (const clash of shake.clashes) {
      const { declared: names } = clash;
      // `Sqrt` and `SQRT_`: the program may name either, so neither is renamed
      if (names?.some((n) => n.toUpperCase() !== names[0]!.toUpperCase())) {
        continue;
      }
      const first = archives.find((a) =>
        names === undefined
          ? (a.chunks ?? []).some((c) => c.name.toUpperCase() === clash.name)
          : clash.libraries.includes(a.manifest.name),
      );
      if (
        first === undefined ||
        first.manifest.name === STD_FUNCTIONS_LIBRARY
      ) {
        continue;
      }
      for (const lib of clash.libraries) {
        if (lib === first.manifest.name) continue;
        const archive = archives.find((a) => a.manifest.name === lib);
        const declared =
          names !== undefined
            ? names[0]!.toUpperCase()
            : archive === undefined
              ? clash.name
              : declaredNameOfEmitted(archive, clash.name);
        // Not renamable, or its new name taken: the clash is reported as before
        if (
          archive === undefined ||
          clashRenameRefusal(archive, declared, archives) !== undefined ||
          clashRenameTakenBy(archives, declared, lib) !== undefined
        ) {
          continue;
        }
        addClashRename(more, lib, declared);
      }
    }
    if (more.size === 0) return [];
    const renamed = renameClashingDeclarations(archives, more, () => keepNames);
    archives.splice(0, archives.length, ...renamed.archives);
    for (const [lib, names] of more) {
      for (const n of names) addClashRename(renames, lib, n);
    }
    if (renamed.errors.length > 0) return renamed.errors.map(libraryError);
  }
  return [];
}

/** The upper-case type names `archive`'s recorded declarations use for a member, parameter, result, element or alias. */
function recordedTypeNames(archive: StlibArchive): Set<string> {
  const names = new Set<string>();
  const walk = (value: unknown, key: string): void => {
    if (typeof value === "string") {
      if (/type(name)?$/i.test(key)) names.add(value.toUpperCase());
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, key);
    } else if (typeof value === "object" && value !== null) {
      for (const [k, v] of Object.entries(value)) walk(v, k);
    }
  };
  walk(archive.manifest, "");
  return names;
}

/**
 * TYPEs, FUNCTION_BLOCKs and INTERFACEs the program needs from a library while an earlier
 * one declares the name too: the symbol table would bind the name inside the
 * later library's declarations (a STRUCT's field) to the earlier library's.
 * Likewise what the program needs of a library whose name it declares itself.
 * Added to `renames`; those given are already renamed.
 */
function addHiddenLibraryTypes(
  ast: CompilationUnit,
  archives: StlibArchive[],
  renames: ClashRenames,
): boolean {
  const owners = new Map<string, string>();
  const hidden = new Map<string, string>();
  /** Names of INTERFACEs, which the program is given as declarations: any use counts. */
  const interfaces = new Set<string>();
  for (const { manifest } of archives) {
    // A bundled block of the name is replaced, not hidden (withLibraryOverrides)
    if (manifest.isBuiltin) continue;
    const itfs = manifest.interfaces ?? [];
    for (const { name } of itfs) interfaces.add(name.toUpperCase());
    for (const { name } of [
      ...manifest.types,
      ...manifest.functionBlocks,
      ...itfs,
    ]) {
      const upper = name.toUpperCase();
      const first = owners.get(upper);
      if (first === undefined) owners.set(upper, manifest.name);
      else if (first !== manifest.name) hidden.set(upper, first);
    }
  }
  let added = false;
  const own = userDeclaredNames(ast, archives);
  const { byLibrary, conflicts } = shakeLibraryChunks(ast, archives, own);
  for (const { name, library } of conflicts) {
    const archive = archives.find((a) => a.manifest.name === library);
    if (archive === undefined || library === STD_FUNCTIONS_LIBRARY) continue;
    const upper = declaredNameOfEmitted(archive, name.toUpperCase());
    if (
      clashRenameRefusal(archive, upper, archives, true) !== undefined ||
      clashRenameTakenBy(archives, upper, library) !== undefined ||
      // Its own C++ name already, or one the sources declare
      (name.toUpperCase() !== clashRenamedName(upper, library) &&
        own.has(clashRenamedName(upper, library)))
    ) {
      continue;
    }
    if (addClashRename(renames, library, upper)) added = true;
  }
  if (hidden.size === 0) return added;
  // The type names the recorded declarations of each library or of one that
  // depends on it use
  const used = new Map<string, Set<string>>();
  for (const archive of archives) {
    const names = recordedTypeNames(archive);
    for (const library of new Set([
      archive.manifest.name,
      ...(archive.chunks ?? []).flatMap((c) => c.deps.map((d) => d.library)),
    ])) {
      const all = used.get(library) ?? new Set<string>();
      for (const name of names) all.add(name);
      used.set(library, all);
    }
  }
  for (const archive of archives) {
    const library = archive.manifest.name;
    for (const name of byLibrary.get(library) ?? []) {
      const upper = declaredNameOfEmitted(archive, name.toUpperCase());
      const first = hidden.get(upper);
      if (
        first === undefined ||
        (used.get(library)?.has(upper) !== true && !interfaces.has(upper)) ||
        first === library ||
        first === STD_FUNCTIONS_LIBRARY ||
        clashRenameRefusal(archive, upper, archives) !== undefined ||
        clashRenameTakenBy(archives, upper, library) !== undefined
      ) {
        continue;
      }
      if (addClashRename(renames, library, upper)) added = true;
    }
  }
  return added;
}

/** `diagnostics` with each shared group declaration emitted under its library-scoped C++ name shown by its ST name. */
function respellSharedDeclarationNames(
  diagnostics: CompileError[],
  plan: SharedDeclarationPlan | undefined,
  spellings: ReadonlyMap<string, string | null> | undefined,
): void {
  if (plan === undefined || plan.byEmitted.size === 0) return;
  const shown = new Map<string, string>();
  for (const [emitted, entry] of plan.byEmitted) {
    shown.set(emitted, spellings?.get(entry.name.toUpperCase()) ?? entry.name);
  }
  const re = new RegExp(`\\b(${[...shown.keys()].join("|")})\\b`, "g");
  for (const d of diagnostics) {
    // Two libraries' declarations of one name in a message: `NS.X` tells them apart
    const used = new Set(d.message.match(re) ?? []);
    const names = [...used].map((m) => shown.get(m)?.toUpperCase());
    d.message = d.message.replace(re, (m) => {
      const name = shown.get(m) ?? m;
      const same = names.filter((n) => n === name.toUpperCase()).length;
      return same > 1
        ? `${plan.byEmitted.get(m)?.stNamespace ?? ""}.${name}`
        : name;
    });
  }
}

/**
 * Add each INTERFACE an archive declares to `ast`, marked with its library,
 * so analysis and code generation see it as declared; a declaration of the
 * name in the sources, or an earlier library's, is kept instead.
 */
function addLibraryInterfaces(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
): void {
  const taken = new Set(
    [
      ...ast.programs,
      ...ast.functions,
      ...ast.functionBlocks,
      ...ast.interfaces,
      ...ast.types,
    ].map((d) => d.name.toUpperCase()),
  );
  const libraryNameTaken = new Set(taken);
  const declarers = typeNameDeclarers(archives);
  for (const archive of archives) {
    for (const entry of archive.manifest.interfaces ?? []) {
      const emittedUpper = (entry.cppName ?? entry.name).toUpperCase();
      if (taken.has(emittedUpper)) continue;
      // The name is an earlier library's TYPE or block
      if (declarers.get(emittedUpper) !== archive) continue;
      const decl = libraryInterfaceDeclaration(
        entry,
        archive.manifest.name,
        archive.manifest.stringDefaultLength,
      );
      if (decl === undefined) continue;
      const declaredUpper = entry.name.toUpperCase();
      if (
        emittedUpper !== declaredUpper &&
        !libraryNameTaken.has(declaredUpper)
      ) {
        decl.aliases = [entry.name];
        taken.add(declaredUpper);
      }
      taken.add(emittedUpper);
      libraryNameTaken.add(declaredUpper);
      libraryNameTaken.add(emittedUpper);
      ast.interfaces.push(decl);
    }
  }
}

/** The definition of the archives' TYPE of the upper-case declared or C++ name `upper`: the first one's. */
function libraryTypeDefinition(
  archives: readonly StlibArchive[],
  upper: string,
): ReturnType<typeof buildLibraryTypeDefinition> | undefined {
  for (const { manifest } of archives) {
    const entry = manifest.types.find(
      (t) =>
        t.name.toUpperCase() === upper || t.cppName?.toUpperCase() === upper,
    );
    if (entry !== undefined) {
      return buildLibraryTypeDefinition(entry, manifest.stringDefaultLength);
    }
  }
  return undefined;
}

/** The `REFERENCE TO ARRAY` alias TYPEs the archives declare, by upper-cased declared and C++ name: the first one's. */
function libraryReferenceArrayAliases(
  archives: readonly StlibArchive[],
): Map<string, TypeReference> {
  const aliases = new Map<string, TypeReference>();
  for (const archive of archives) {
    for (const t of archive.manifest.types) {
      if (t.referenceArray === undefined) continue;
      const def = makeTypeRef(
        t.referenceArray,
        archive.manifest.stringDefaultLength,
      );
      def.misplacedReferenceArray = true;
      for (const written of [t.name, t.cppName]) {
        if (written === undefined) continue;
        const upper = written.toUpperCase();
        if (!aliases.has(upper)) aliases.set(upper, def);
      }
    }
  }
  return aliases;
}

/** `message` with each C++ name of a renamed POU shown as declared. */
function withDeclaredNames(
  message: string,
  names: ReadonlyMap<string, string>,
): string {
  if (names.size === 0) return message;
  const re = new RegExp(`\\b(${[...names.keys()].join("|")})\\b`, "gi");
  return message.replace(re, (m) => names.get(m.toUpperCase()) ?? m);
}

/** The libraries whose constants or TYPEs `reads` names, which leave no trace in the C++. */
function constantOwners(
  archives: readonly StlibArchive[],
  reads: ConstantReads,
): string[] {
  const names = [...reads.values()].flatMap((r) => [...r]);
  return names.flatMap((name) => {
    const parts = name.split(".");
    const owner = archives.find(({ manifest: m }) =>
      [...m.types, ...(m.globals ?? [])].some((d) =>
        [d.name, d.cppName].some((n) => parts.includes(n?.toUpperCase() ?? "")),
      ),
    );
    return owner === undefined ? [] : [owner.manifest.name];
  });
}

/**
 * Errors for libraries compiled with a declaration of another one that has
 * changed since; for a library being compiled a warning, as the libraries of a
 * group that use each other are compiled one after the other.
 */
function staleLibraryErrors(
  archives: readonly StlibArchive[],
  inUse: ReadonlySet<string>,
  compilingLibrary: boolean,
): CompileError[] {
  return archives.flatMap((archive) => {
    const library = archive.manifest.name;
    const reexports = archive.staleReexports ?? [];
    const uses = (inUse.has(library) ? (archive.staleUses ?? []) : []).filter(
      (u) =>
        !reexports.some(
          (r) =>
            r.library === u.library &&
            r.name.toUpperCase() === u.name.toUpperCase(),
        ),
    );
    const message = (u: {
      name: string;
      library: string;
      missing?: true;
    }): string =>
      `Library '${library}' was compiled with '${u.name}' of library '${u.library}', ` +
      `which ${u.missing === true ? "no longer declares it" : "declares it differently now"}: recompile '${library}'`;
    return [
      ...reexports.map((u) => libraryError(message(u))),
      ...uses.map((u) => ({
        ...libraryError(message(u)),
        ...(compilingLibrary ? { severity: "warning" as const } : {}),
      })),
    ];
  });
}

/**
 * A warning for each library in use whose own value of a global constant is not
 * the one this build has: `given`, else that of the first library with the name.
 */
function constantValueWarnings(
  given: Readonly<Record<string, number>>,
  archives: readonly StlibArchive[],
  shake: () => Pick<ReturnType<typeof shakeLibraryChunks>, "byLibrary">,
): CompileError[] {
  const used = new Map<string, { value: number; from: string }>();
  for (const [name, value] of Object.entries(given)) {
    used.set(name.toUpperCase(), { value, from: "given for this build (-D)" });
  }
  const differing: Array<{ library: string; message: string }> = [];
  for (const { manifest, globalConstants } of archives) {
    for (const [name, value] of Object.entries(globalConstants ?? {})) {
      const first = used.get(name.toUpperCase());
      if (first === undefined) {
        used.set(name.toUpperCase(), {
          value,
          from: `of library '${manifest.name}'`,
        });
      } else if (first.value !== value) {
        differing.push({
          library: manifest.name,
          message:
            `Library '${manifest.name}' was compiled with the constant ${name} = ${value}, but its code gets ` +
            `the value ${first.value} ${first.from}, while its array bounds and lengths keep ${value}: use one value for all`,
        });
      }
    }
  }
  if (differing.length === 0) return [];
  const { byLibrary } = shake();
  return differing
    .filter(({ library }) => (byLibrary.get(library)?.size ?? 0) > 0)
    .map(({ message }) => ({
      message,
      line: 0,
      column: 0,
      severity: "warning",
    }));
}

/**
 * Errors for library chunks the program needs but a user declaration shadows:
 * both would be emitted under one C++ name.
 */
function libraryShadowErrors(
  ast: CompilationUnit,
  archives: StlibArchive[],
  blocked: ReadonlyMap<string, OverrideMismatch> = new Map(),
  reportedNames: ReadonlySet<string> = new Set(),
  /** A library is being compiled: it, not a program, needs the declarations. */
  compilingLibrary = false,
  /** The libraries' global instances run their FB_init. */
  fbInit = false,
  testFiles: readonly TestFile[] = [],
  /** What the sources' constant expressions read. */
  reads: ConstantReads = new Map(),
): CompileError[] {
  const needer = compilingLibrary
    ? "the library being compiled needs"
    : "this program needs";
  const shake = shakeLibraryChunks(
    ast,
    archives,
    userDeclaredNames(ast, archives),
    blocked,
    fbInit,
  );
  // Two libraries' declarations of one name the program needs from both
  // (one refused already as declared by two libraries is not reported again)
  const clashErrors: CompileError[] = shake.clashes
    .filter((c) => c.declared !== undefined || !reportedNames.has(c.name))
    .map((c) => ({
      message:
        c.declared !== undefined && c.cppName !== undefined
          ? `${c.declared.map((n, i) => `'${n}' of library '${c.libraries[i]}'`).join(" and ")} ` +
            `are both '${c.cppName}' in C++, and ${needer} each: they cannot share one C++ name`
          : `'${c.name}' is declared by the libraries ${c.libraries.map((l) => `'${l}'`).join(" and ")}, ` +
            `and ${needer} each one's: they cannot share one C++ name`,
      line: 0,
      column: 0,
      severity: "error" as const,
    }));
  // What only a test file uses is needed too
  const missing =
    testFiles.length === 0
      ? shake.missing
      : shakeLibraryChunks(
          ast,
          archives,
          userDeclaredNames(ast, archives),
          blocked,
          fbInit,
          testFiles,
        ).missing;
  const missingErrors = compilingLibrary
    ? []
    : [...missing].map(([library, { name, needer: by, standIn }]) => {
        const written = declaredBeside(name, library);
        const needs = `Library '${by}', which this program uses, ${needsUnloaded(written, library)}`;
        if (standIn === undefined) {
          return libraryError(`${needs}load '${library}' too`);
        }
        return standIn === "refused"
          ? libraryError(
              `${needs}load '${library}' too and rename the '${written}' declared here, which cannot take its place`,
            )
          : {
              ...libraryError(
                `${needs}the '${written}' declared here takes its place; load '${library}' and rename this one to use the library's`,
              ),
              severity: "warning" as const,
            };
      });
  return [
    ...clashErrors,
    ...missingErrors,
    ...staleLibraryErrors(
      archives,
      new Set([
        ...[...shake.byLibrary].flatMap(([l, names]) =>
          names.size > 0 ? [l] : [],
        ),
        ...constantOwners(archives, reads),
      ]),
      compilingLibrary,
    ),
    ...libraryOverrideErrors(
      testFiles.length === 0 || blocked.size === 0
        ? shake.overrideConflicts
        : shakeLibraryChunks(
            ast,
            archives,
            userDeclaredNames(ast, archives),
            blocked,
            fbInit,
            testFiles,
          ).overrideConflicts,
      archives,
    ),
    ...libraryShadowErrorsOnly(ast, archives, compilingLibrary, testFiles),
  ];
}

/**
 * Errors for chunks the program needs that depend on a bundled declaration a
 * user library replaces with one they cannot use; one per dependent and name.
 */
function libraryOverrideErrors(
  conflicts: ReturnType<typeof shakeLibraryChunks>["overrideConflicts"],
  archives: readonly StlibArchive[],
): CompileError[] {
  const errors: CompileError[] = [];
  const reported = new Set<string>();
  for (const c of conflicts) {
    const key = `${c.neederLibrary}:${c.needer}:${c.mismatch.name.toUpperCase()}`;
    if (reported.has(key)) continue;
    reported.add(key);
    const archive = archives.find((a) => a.manifest.name === c.neederLibrary);
    const m = archive?.manifest;
    const needer = defaultOwner(archives, c.needer);
    const declared =
      archive === undefined ? undefined : declaredChunkName(archive, needer);
    const owner = m?.isBuiltin === true ? "the bundled library" : "library";
    errors.push({
      message:
        `'${declared ?? needer}' of ${owner} '${c.neederLibrary}', which this program uses, ` +
        `needs '${c.mismatch.name}' of the bundled library '${c.mismatch.bundled}', which library ` +
        `'${c.mismatch.library}' replaces with a declaration it cannot use: ${c.mismatch.reason}. ` +
        `Declare it in '${c.mismatch.library}' as the bundled library does, or rename it.`,
      line: 0,
      column: 0,
      severity: "error",
    });
  }
  return errors;
}

/** The chunk `needer`, or for an input default's FUNCTION the one that declares the input. */
function defaultOwner(
  archives: readonly StlibArchive[],
  needer: string,
): string {
  if (!isInputDefaultFunction(needer)) return needer;
  for (const archive of archives) {
    const owner = archive.chunks?.find((c) =>
      c.deps.some((d) => d.name === needer),
    );
    if (owner !== undefined) return owner.name;
  }
  return needer;
}

/** {@link libraryShadowErrors} for a user declaration shadowing a needed chunk. */
function libraryShadowErrorsOnly(
  ast: CompilationUnit,
  archives: StlibArchive[],
  /** A library being compiled: its own declaration wins over a dependency's of the name. */
  compilingLibrary = false,
  testFiles: readonly TestFile[] = [],
): CompileError[] {
  const shadowed = userDeclaredNames(ast, archives);
  if (shadowed.size === 0) return [];
  const ownDeclared = compilingLibrary
    ? sourceDeclaredNames(ast)
    : new Set<string>();
  const errors: CompileError[] = [];
  const reported = new Set<string>();
  const declaredNames = libraryDeclaredCppNames(archives);
  const { conflicts } = shakeLibraryChunks(
    ast,
    archives,
    shadowed,
    undefined,
    undefined,
    testFiles,
  );
  for (const c of conflicts) {
    // The name written in the sources, not a C++ name of its own
    const written = declaredNames.get(c.name.toUpperCase()) ?? c.name;
    const key = written.toUpperCase();
    if (compilingLibrary && ownDeclared.has(key)) continue;
    if (reported.has(key)) continue;
    reported.add(key);
    const decl = userDeclarationSpan(ast, key);
    const needer = defaultOwner(archives, c.needer);
    errors.push({
      message:
        c.directEnum === true
          ? `'${written}' is declared here and also by library '${c.library}', ` +
            `whose enumeration this program uses. Rename the declaration.`
          : `'${written}' is declared here and also by library '${c.library}', ` +
            `where '${needer}', which this program uses, depends on it. ` +
            `Rename the declaration.`,
      line: decl?.startLine ?? 0,
      column: decl?.startCol ?? 0,
      severity: "error",
      ...(decl?.file !== undefined ? { file: decl.file } : {}),
    });
  }
  return errors;
}

/** Source span of the user's global-level declaration of `upperName`. */
function userDeclarationSpan(
  ast: CompilationUnit,
  upperName: string,
): ASTNode["sourceSpan"] | undefined {
  for (const pou of [
    ...ast.programs,
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.interfaces,
    ...ast.types,
  ]) {
    if (pou.name.toUpperCase() === upperName) return pou.sourceSpan;
  }
  const blocks = [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ];
  for (const block of blocks) {
    for (const decl of block.declarations) {
      if (decl.names.some((n) => n.toUpperCase() === upperName)) {
        return decl.sourceSpan;
      }
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Source preparation: conditional pragmas, then IL
// ---------------------------------------------------------------------------

/**
 * One source file before parsing: conditional pragmas resolved (when the
 * feature is on), then IL bodies transpiled to ST, so IL only sees active
 * text. `stopsOnError` is true when either step had something to report or
 * rewrite; compile mode stops there on errors.
 */
function prepareFile(
  text: string,
  fileName: string | undefined,
  prep: SourcePrep,
  lex: (s: string) => ILexingResult,
  fileDefines?: Record<string, string>,
  /** The iec-3 rules: warn at each IL body, check IL label spelling. `--dialect iec-3` only. */
  warnIl = false,
): {
  text: string;
  errors: CompileError[];
  warnings: CompileError[];
  /** Ed. 3 spelling errors of IL labels, which stop no later phase. */
  labelErrors: CompileError[];
  stopsOnError: boolean;
  /** Every error is one of an IL body. */
  onlyIlErrors: boolean;
  /** Where the IL bodies lie and the text before IL→ST, when the file has IL. */
  ilPlaces?: ILFilePlaces;
  /** IL operands in the generated ST and the IL positions naming them. */
  operandOrigins: NonNullable<
    ReturnType<typeof transpileILSource>["operandOrigins"]
  >;
} {
  const errors: CompileError[] = [];
  const warnings: CompileError[] = [];
  const labelErrors: CompileError[] = [];
  let out = text;
  let stopsOnError = false;
  let operandOrigins: NonNullable<
    ReturnType<typeof transpileILSource>["operandOrigins"]
  > = [];
  if (prep.enabled) {
    const pragmaResult = applyConditionalPragmas(
      text,
      prep.defines,
      lex,
      new Map(Object.entries(fileDefines ?? {})),
    );
    out = pragmaResult.text;
    if (pragmaResult.errors.length > 0) {
      errors.push(...toCompileErrors(pragmaResult.errors, fileName, text));
      stopsOnError = true;
    }
  }
  const pragmaErrors = errors.length;
  const ilResult = transpileILSource(out, fileName);
  const beforeIl = out;
  if (ilResult.hasIL) {
    out = ilResult.stSource;
    operandOrigins = ilResult.operandOrigins ?? [];
    stopsOnError = true;
    for (const err of ilResult.errors) {
      const entry: CompileError = {
        message: err.message,
        line: err.line,
        column: err.column,
        severity: err.severity,
      };
      if (err.file) entry.file = err.file;
      else if (fileName !== undefined) entry.file = fileName;
      errors.push(entry);
    }
    for (const { text: pragma, line, column } of ilResult.pragmas ?? []) {
      const end = endOfText(pragma, line, column);
      const at = {
        line,
        column,
        ...(end.line > line ? { endLine: end.line } : {}),
        endColumn: end.column,
        ...(fileName !== undefined ? { file: fileName } : {}),
      };
      if (isConditionalPragma(pragma)) {
        const refused = toCompileErrors(lex(pragma).errors);
        errors.push(...refused.map((e) => ({ ...e, ...at })));
      } else {
        warnings.push({
          message: `Pragma ignored: ${shortPragmaText(pragma)}`,
          severity: "warning",
          ...at,
        });
      }
    }
    for (const body of warnIl ? (ilResult.ilBodies ?? []) : []) {
      warnings.push({
        message: iec3IlWarningMessage(body.pou),
        line: body.line,
        column: body.column,
        severity: "warning",
        ...(fileName !== undefined ? { file: fileName } : {}),
      });
    }
    if (warnIl) {
      labelErrors.push(...iec3IlLabelErrors(ilResult.ilLabels ?? [], fileName));
    }
  }
  return {
    text: out,
    errors,
    warnings,
    labelErrors,
    stopsOnError,
    onlyIlErrors: pragmaErrors === 0,
    operandOrigins,
    ...(ilResult.hasIL
      ? {
          ilPlaces: {
            bodies: ilResult.bodyRanges ?? [],
            origins: operandOrigins,
            source: loneCrAsLf(beforeIl),
          },
        }
      : {}),
  };
}

type OperandOriginList = ReturnType<typeof prepareFile>["operandOrigins"];

/** Origins of IL operands by file, as prepareFile gives them. */
type OperandOrigins = Map<string, OperandOriginList>;

/** No IL operand origins (a pipeline that stopped before analysis). */
function noOperandOrigins(): OperandOrigins {
  return new Map<string, OperandOriginList>();
}

/**
 * Each diagnostic at an IL operand of the generated ST moved to the IL line
 * and column naming that operand; a statement's own diagnostics stay on the
 * line of the IL instruction that ends it. An accumulator stored twice is
 * written twice in the ST, its diagnostics given once.
 */
function moveToIlOperands(
  diagnostics: CompileError[],
  origins: OperandOrigins,
  primaryFile: string,
): void {
  if (origins.size === 0) return;
  const seen = new Set<string>();
  const repeated = new Set<CompileError>();
  for (const d of diagnostics) {
    const list = origins.get(d.file ?? primaryFile);
    const o = list?.find(
      (x) =>
        x.line === d.line &&
        d.column >= x.column &&
        d.column < x.column + x.length,
    );
    if (o === undefined) continue;
    const from = d.column;
    d.line = o.ilLine;
    d.column =
      o.operator === true ? o.ilColumn : o.ilColumn + (from - o.column);
    if (d.endColumn !== undefined && d.endLine === undefined) {
      d.endColumn += d.column - from;
    }
    const key = `${d.file ?? primaryFile}\u0000${d.line}:${d.column}\u0000${d.message}`;
    if (seen.has(key)) repeated.add(d);
    seen.add(key);
  }
  if (repeated.size === 0) return;
  const kept = diagnostics.filter((d) => !repeated.has(d));
  diagnostics.splice(0, diagnostics.length, ...kept);
}

/**
 * A binary expression an IL body generated starts at its operator, whose
 * origin is the IL instruction applying it: an error of the operation is
 * reported there, not at the `LD` or the store of the whole expression.
 * The statement of an `S` or `R`, whose TRUE or FALSE has such an origin, is
 * marked as that operator's, and so is the call of a CAL.
 */
function anchorIlOperators(
  ast: CompilationUnit,
  origins: OperandOrigins,
  primaryFile: string,
): void {
  const operators = new Map<string, OperandOriginList>();
  for (const [file, list] of origins) {
    const found = list.filter((o) => o.operator === true || o.called === true);
    if (found.length > 0) operators.set(file, found);
  }
  if (operators.size === 0) return;
  walkAST(ast, (node) => {
    if (node.kind === "IfStatement") {
      const stmt = node as IfStatement;
      const store = stmt.thenStatements[0];
      if (store?.kind !== "AssignmentStatement") return;
      const { value } = store;
      if (value.kind !== "LiteralExpression") return;
      const { startLine, startCol } = value.sourceSpan;
      const marked = operators
        .get(stmt.sourceSpan.file || primaryFile)
        ?.some((o) => o.line === startLine && o.column === startCol);
      if (marked === true) stmt.ilOperator = value.value === true ? "S" : "R";
      return;
    }
    if (node.kind === "FunctionCallStatement") {
      const stmt = node as FunctionCallStatement;
      const { startLine, startCol, file } = stmt.sourceSpan;
      const called = operators
        .get(file || primaryFile)
        ?.some(
          (o) =>
            o.called === true && o.line === startLine && o.column === startCol,
        );
      if (called === true) stmt.ilCall = true;
      return;
    }
    if (node.kind !== "BinaryExpression") return;
    const expr = node as BinaryExpression;
    // The spans of a chain without parentheses all end where the chain does
    let last = expr.left;
    while (last.kind === "BinaryExpression") last = last.right;
    const left = last.sourceSpan;
    const right = expr.right.sourceSpan;
    // The operator alone stands between its operands; `AND NOT x` holds the
    // start of its right one
    const own = operators
      .get(expr.sourceSpan.file || primaryFile)
      ?.find(
        (o) =>
          o.operator === true &&
          o.line === left.endLine &&
          o.line === right.startLine &&
          o.column >= left.endCol &&
          o.column < right.startCol,
      );
    if (own === undefined) return;
    expr.sourceSpan = {
      ...expr.sourceSpan,
      startLine: own.line,
      startCol: own.column,
    };
  });
}

/**
 * True when some POU passes a VAR_EXTERNAL it declares as a call argument
 * (a VAR_IN_OUT binding, `ADR(g)`, `REF(g)`) or takes its reference: only
 * then can code generation give a shared-global race warning.
 */
function mayBindSharedGlobal(ast: CompilationUnit): boolean {
  for (const pou of [
    ...ast.programs,
    ...ast.functionBlocks,
    ...ast.functions,
  ]) {
    const blocks = [
      ...pou.varBlocks,
      ...("methods" in pou ? pou.methods.flatMap((m) => m.varBlocks) : []),
    ];
    const externals = new Set(
      blocks
        .filter((b) => b.blockType === "VAR_EXTERNAL")
        .flatMap((b) => b.declarations.flatMap((d) => d.names))
        .map((n) => n.toUpperCase()),
    );
    if (externals.size === 0) continue;
    const isExternal = (e: Expression | undefined): boolean =>
      e?.kind === "VariableExpression" && externals.has(e.name.toUpperCase());
    let found = false;
    walkAST(pou, (node) => {
      if (
        ((node.kind === "FunctionCallExpression" ||
          node.kind === "MethodCallExpression") &&
          (
            node as FunctionCallExpression | MethodCallExpression
          ).arguments.some((a) => isExternal(a.value))) ||
        (node.kind === "RefExpression" &&
          isExternal((node as RefExpression).operand)) ||
        (node.kind === "RefAssignStatement" &&
          isExternal((node as RefAssignStatement).source))
      ) {
        found = true;
      }
      return !found;
    });
    if (found) return true;
  }
  return false;
}

/**
 * The starts (`file:line:column`) of the names in a declaration that the
 * lexer read without a character it refused, or that are spelled as one
 * such name: `ıx : INT` is read as `x`, and what analysis says at a
 * declaration of `x` (declared twice, an undefined type `NT` for `ınt`)
 * follows from the refused character, which is reported.
 */
function refusedNameDeclarations(
  ast: CompilationUnit,
  sources: ReadonlyMap<string, string>,
  lexErrors: ReadonlyMap<string, readonly CompileError[]>,
): Set<string> {
  const starts: Array<{ file: string; line: number; col: number }> = [];
  for (const [file, errs] of lexErrors) {
    const text = sources.get(file);
    if (text === undefined) continue;
    const lineStart = [0];
    const lines = loneCrAsLf(text);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === "\n") lineStart.push(i + 1);
    }
    const refusedAt = errs.filter((e) => {
      const code =
        text.codePointAt((lineStart[e.line - 1] ?? 0) + e.column - 1) ?? 0;
      return code >= 0x7f || (code < 0x20 && code !== 0x09);
    });
    if (refusedAt.length === 0) continue;
    const names = tokenize(text).tokens.filter(
      (t) => t.tokenType.name === "Identifier",
    );
    // A name read without a refused character, and every other token of
    // that name: the declaration it now collides with is one of them.
    const touched = new Set(
      names
        .filter((t) => {
          const start = t.startColumn ?? 0;
          const end = t.endColumn ?? start;
          return refusedAt.some(
            (e) =>
              t.startLine === e.line &&
              start <= e.column + 1 &&
              e.column <= end + 1,
          );
        })
        .map((t) => t.image.toUpperCase()),
    );
    for (const t of names) {
      if (touched.has(t.image.toUpperCase())) {
        starts.push({ file, line: t.startLine ?? 0, col: t.startColumn ?? 0 });
      }
    }
  }
  const declared = new Set<string>();
  if (starts.length === 0) return declared;
  walkAST(ast, (node) => {
    if (node.kind !== "VarDeclaration" && node.kind !== "TypeDeclaration") {
      return;
    }
    const span = node.sourceSpan;
    for (const { file, line: l, col: c } of starts) {
      if (
        file === span.file &&
        (l > span.startLine || (l === span.startLine && c >= span.startCol)) &&
        (l < span.endLine || (l === span.endLine && c <= span.endCol))
      ) {
        declared.add(`${file}:${l}:${c}`);
      }
    }
  });
  return declared;
}

/**
 * The declarations of one scope: a POU's, a method's, or the global lists',
 * each its own scope with `ownLists` (feature named_global_lists).
 */
function declarationScopes(
  ast: CompilationUnit,
  ownLists: boolean,
): VarBlock[][] {
  const lists = new Map<string | undefined, VarBlock[]>();
  for (const block of ast.globalVarBlocks) {
    const name = ownLists ? block.globalListName?.toUpperCase() : undefined;
    const list = lists.get(name);
    if (list === undefined) lists.set(name, [block]);
    else list.push(block);
  }
  return [
    ...lists.values(),
    ...[...ast.programs, ...ast.functionBlocks].flatMap((pou) => [
      pou.varBlocks,
      ...pou.methods.map((m) => m.varBlocks),
    ]),
    ...ast.functions.map((f) => f.varBlocks),
  ];
}

/**
 * Each variable one scope declares twice with two types (the symbol table
 * keeps the first, and its type checks run against that one): its scope's
 * index in {@link declarationScopes} and its upper-case name. Two
 * CONFIGURATIONs declaring a global are not one scope and are not listed;
 * nor, with `ownLists`, are two global lists.
 */
function variablesDeclaredTwice(
  ast: CompilationUnit,
  ownLists: boolean,
): Array<{ scope: number; name: string }> {
  const found: Array<{ scope: number; name: string }> = [];
  declarationScopes(ast, ownLists).forEach((blocks, scope) => {
    const shapes = new Map<string, string[]>();
    for (const block of blocks) {
      for (const d of block.declarations) {
        const shape = `${d.type.name.toUpperCase()}|${d.type.referenceKind ?? ""}|${d.type.arrayDimensions?.length ?? 0}`;
        for (const n of d.names) {
          const upper = n.toUpperCase();
          shapes.set(upper, [...(shapes.get(upper) ?? []), shape]);
        }
      }
    }
    for (const [name, list] of shapes) {
      if (new Set(list).size > 1) found.push({ scope, name });
    }
  });
  return found;
}

/**
 * The type errors of `result` that depend on which declaration of a doubled
 * variable the analysis took: `other` (the tree before analysis) is checked
 * again with the first declaration of each such variable left out, and a
 * type error it does not give at the same position, with the same text, is
 * one. The duplicate itself, and every error both checks give, stay.
 */
function pickedEchoes(
  result: { typeErrors?: ReadonlySet<CompileError> },
  other: CompilationUnit,
  ownLists: boolean,
  analyze: (unit: CompilationUnit) => { errors: CompileError[] },
): Set<CompileError> {
  const echoes = new Set<CompileError>();
  const typeErrors = result.typeErrors;
  if (typeErrors === undefined || typeErrors.size === 0) return echoes;
  const scopes = declarationScopes(other, ownLists);
  for (const { scope, name } of variablesDeclaredTwice(other, ownLists)) {
    const blocks = scopes[scope] ?? [];
    const decl = blocks
      .flatMap((b) => b.declarations)
      .find((d) => d.names.some((n) => n.toUpperCase() === name));
    if (decl === undefined) continue;
    decl.names = decl.names.filter((n) => n.toUpperCase() !== name);
    if (decl.names.length === 0) {
      for (const b of blocks) {
        b.declarations = b.declarations.filter((d) => d !== decl);
      }
    }
  }
  const key = (e: CompileError): string =>
    `${e.file ?? ""}:${e.line}:${e.column}:${e.message}`;
  let again: Set<string>;
  try {
    again = new Set(analyze(other).errors.map(key));
  } catch {
    return echoes;
  }
  for (const e of typeErrors) if (!again.has(key(e))) echoes.add(e);
  return echoes;
}

/**
 * Drop the diagnostics from `start` on at the position of an error in
 * `earlier` (lowering and project-model errors): there the later phase finds
 * the same problem again (a negative task INTERVAL is the task's error, not
 * also the literal's). The same for a declared name in `refusedNames`.
 */
function dropEchoes(
  diags: CompileError[],
  start: number,
  earlier: readonly CompileError[],
  primaryFile: string,
  /** Positions of names read without a refused character (refusedNameDeclarations). */
  refusedNames: ReadonlySet<string>,
): void {
  if (earlier.length === 0 && refusedNames.size === 0) return;
  const at = (d: CompileError): string =>
    `${d.file ?? primaryFile}:${d.line}:${d.column}`;
  const taken = new Set([
    ...earlier.filter((d) => d.line > 0).map(at),
    ...refusedNames,
  ]);
  const kept = diags.slice(start).filter((d) => !taken.has(at(d)));
  diags.splice(start, diags.length - start, ...kept);
}

/**
 * Drop the syntax error of `y.M;`, a METHOD or ACTION as a statement without
 * parentheses: the error that asks for the call says more.
 */
function dropUncalledStatements(
  errors: CompileError[],
  parseErrorsByFile: ReadonlyMap<string, CompileError[]>,
  primaryFile: string,
): void {
  for (const uncalled of [...errors]) {
    const name =
      /^'(\w+)' is an? (?:METHOD|ACTION) of '.*', not a variable: call it /.exec(
        uncalled.message,
      )?.[1];
    if (name === undefined) continue;
    const syntax = `after identifier \`${name}\` while parsing an assignment.`;
    const next = (
      parseErrorsByFile.get(uncalled.file ?? primaryFile) ?? []
    ).find(
      (e) =>
        e.line > uncalled.line ||
        (e.line === uncalled.line && e.column > uncalled.column),
    );
    if (next?.message.toUpperCase().endsWith(syntax.toUpperCase()) !== true) {
      continue;
    }
    const at = errors.findIndex(
      (e) =>
        e.message === next.message &&
        e.line === next.line &&
        e.column === next.column &&
        e.file === next.file,
    );
    if (at >= 0) errors.splice(at, 1);
  }
}

// ---------------------------------------------------------------------------
// Shared pipeline
// ---------------------------------------------------------------------------

/** The text of each source as the caller gave it, by file name. */
function givenSources(
  source: string,
  options: Partial<CompileOptions>,
): Map<string, string> {
  return new Map([
    ...(options.additionalSources ?? []).map((s): [string, string] => [
      s.fileName,
      s.source,
    ]),
    [options.fileName ?? "main.st", source],
  ]);
}

interface PipelineResult {
  ast: CompilationUnit | undefined;
  projectModel: import("./project-model.js").ProjectModel | undefined;
  symbolTables: SymbolTables | undefined;
  errors: CompileError[];
  warnings: CompileError[];
  allArchives: StlibArchive[];
  mergedOptions: CompileOptions;
  /** The names of the global constants as given, where not in upper case (set once analysis ran). */
  constantSpellings?: readonly string[];
  /** True when the resolved dialect has the feature fb_init. */
  fbInit: boolean;
  /** True when the resolved dialect has the feature fb_exit. */
  fbExit?: boolean;
  /** The feature string_byte_index is on (set once analysis ran). */
  stringByteIndex?: boolean;
  /** The length of a STRING or WSTRING declared without one. */
  stringDefaultLength: number;
  /** IL operand origins by file, for diagnostics found after analysis (set once analysis ran). */
  ilOrigins?: OperandOrigins;
  /** The IL bodies of each file, to move the places of `ast` to them. */
  ilByFile?: ReadonlyMap<string, ILFilePlaces>;
  /** Bundled declarations a user library replaces incompatibly (see override-library.ts). */
  blockedOverrides?: ReadonlyMap<string, OverrideMismatch>;
  /** Multi-library group ownership assigned before analysis and codegen. */
  libraryOwnership?: LibraryGroupOwnership;
  /** Declarations of a library being compiled that are another library's. */
  libraryReexports?: readonly LibraryReexport[];
  constantReads?: ConstantReads;
}

/** The values of the sources' own enumerations that a bare name means, by upper-case name. */
function ownEnumValues(ast: CompilationUnit): Map<string, OwnEnumValue> {
  const values = new Map<string, OwnEnumValue>();
  for (const t of ast.types) {
    if (t.definition.kind !== "EnumDefinition") continue;
    // An inline enumeration's values are names of its own POU only
    if (t.qualifiedOnly === true || t.inline?.owner !== undefined) continue;
    for (const member of t.definition.members) {
      const upper = member.name.toUpperCase();
      if (!values.has(upper)) values.set(upper, { type: t.name, member });
    }
  }
  return values;
}

interface OwnEnumValue {
  type: string;
  member: EnumMember;
}

/** The constants of `given` whose names `hiding` does not take. */
function withoutNames(
  given: Readonly<Record<string, number>>,
  hiding: ReadonlyMap<string, unknown>,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(given).filter(([name]) => !hiding.has(name.toUpperCase())),
  );
}

/** A warning at each enumeration value that hides a constant given for the build (`-D`). */
function hiddenConstantWarnings(
  given: Readonly<Record<string, number>>,
  values: ReadonlyMap<string, OwnEnumValue>,
): CompileError[] {
  return Object.keys(given).flatMap((name) => {
    const value = values.get(name.toUpperCase());
    if (value === undefined) return [];
    const { type, member } = value;
    const { startLine, startCol, file } = member.sourceSpan;
    return [
      {
        message: `'${member.name}' is a value of ${type} and a constant given for this build (-D); the sources mean ${type}#${member.name} by it: rename one of them`,
        line: startLine,
        column: startCol,
        severity: "warning" as const,
        ...(file !== undefined ? { file } : {}),
      },
    ];
  });
}

/** `diagnostics`' errors; each warning among them goes to `warnings`. */
function withoutWarnings(
  diagnostics: CompileError[],
  warnings: CompileError[],
): CompileError[] {
  warnings.push(...diagnostics.filter((d) => d.severity === "warning"));
  return diagnostics.filter((d) => d.severity !== "warning");
}

/** FUNCTION_BLOCK `name` of a library; as the base of `fromBlock` of `fromLibrary`, that block's own. */
type LibraryBlockLookup = (
  name: string,
  fromLibrary?: string,
  fromBlock?: string,
) => (LibraryFBEntry & { library: string }) | undefined;

/** A warning at each file-level global or VAR_STAT two tasks use at the same time without a lock. */
function taskRaceWarnings(
  ast: CompilationUnit,
  projectModel: ProjectModel,
  symbolTables: SymbolTables | undefined,
  libraryBlock: LibraryBlockLookup,
): CompileError[] {
  const storesInstance = (block: string, method: string): boolean => {
    let entry = libraryBlock(block);
    for (let depth = 0; entry !== undefined && depth < 32; depth++) {
      const found = declarationNamed(entry.methods, method);
      if (found !== undefined) return found.effects?.instance === true;
      if (entry.extends === undefined) return false;
      entry = libraryBlock(entry.extends, entry.library, entry.name);
    }
    return false;
  };
  const libraryBlocks = {
    isBlock: (upper: string): boolean =>
      symbolTables?.lookupFunctionBlock(upper) !== undefined,
    storesInstance,
  };
  return unlockedTaskRaces(ast, projectModel, libraryBlocks).map(
    ({ name, decl, writer, other, kind }) => {
      const { startLine, startCol, file } = decl.sourceSpan;
      const tasks = `The tasks '${writer}' and '${other}' both`;
      const unlocked =
        "in a build with STRUCPP_THREADED no lock serializes them";
      const messages = {
        instance: `${tasks} run the function block instance '${name}': ${unlocked}; run it in one task`,
        held: `${tasks} run a function block instance held in '${name}': ${unlocked}; run it in one task`,
        static: `${tasks} use the VAR_STAT '${name}', which is one for all instances and calls: ${unlocked}; use it in one task`,
        value: `The global '${name}' is stored by task '${writer}' and used by task '${other}': in a build with STRUCPP_THREADED only a CONFIGURATION global has a lock, so '${name}' can be read half written; declare it in the CONFIGURATION`,
      };
      return {
        message: messages[kind],
        line: startLine,
        column: startCol,
        severity: "warning" as const,
        ...(file !== undefined && file !== "" ? { file } : {}),
      };
    },
  );
}

/**
 * Run phases 1-5 of the compilation pipeline (parse → AST → project model →
 * library loading → semantic analysis).
 *
 * Both modes run every phase the input allows, so a file's errors are
 * reported together (docs/CLI.md, "Reported in one pass", lists what stops a later phase).
 *
 * @param continueOnError - When true (analyze mode), a file whose conditional
 *   pragmas or IL failed is still parsed, and an AST build that throws leaves
 *   the phases after it running. When false (compile mode), both stop there.
 */
function runPipeline(
  source: string,
  options: Partial<CompileOptions>,
  continueOnError: boolean,
  unused?: UnusedPass,
): PipelineResult {
  const mergedOptions = { ...defaultOptions, ...options };
  validateCompileOptions(mergedOptions);
  // A copy: the libraries' constants are added below
  mergedOptions.globalConstants = normalizedGlobalConstants(
    mergedOptions.globalConstants ?? {},
  );
  const errors: CompileError[] = [];
  /** The libraries as given, under the C++ names the others name them by. */
  let namedLibraries: readonly StlibArchive[] = [];
  const warnings: CompileError[] = [];
  let ast: CompilationUnit | undefined;
  let libraryBlockNamed: LibraryBlockLookup = () => undefined;
  let projectModel: import("./project-model.js").ProjectModel | undefined;
  let hiddenMethods: HiddenMethods | undefined;
  let symbolTables: SymbolTables | undefined;
  const allArchives: StlibArchive[] = [];
  let namespaceLibraries: StlibArchive[] = [];
  /** Library declarations renamed past another library's of their name. */
  const clashRenames: ClashRenames = new Map();
  /** INTERNAL ones renamed first, so that the bare name means an open one. */
  let internalRenames: ClashRenames = new Map();
  /** Multi-library group ownership, once assigned after the AST merge. */
  let groupOwnership: LibraryGroupOwnership | undefined;
  /** Shared top-level names of a group compile, under library-scoped C++ names. */
  let groupSharedPlan: SharedDeclarationPlan | undefined;
  let namedElsewhere: NamedElsewhere = () => false;
  let libraryReexports: readonly LibraryReexport[] = [];
  let libraryConstantReads: ConstantReads | undefined;
  /** A group compile stopped before project model, analysis and codegen. */
  let groupRejected = false;

  let dialect: ResolvedDialect;
  let fbInit = false;
  let stringByteIndex = false;
  let stringDefaultLength = IEC_DEFAULT_STRING_LENGTH;
  try {
    dialect = resolveDialect(
      dialectRequestFromOptions(mergedOptions),
      mergedOptions.dialectIO?.readFile,
      mergedOptions.dialectIO?.listDir,
      mergedOptions.dialectIO?.realPath,
      mergedOptions.dialectIO?.foldCase,
    );
  } catch (e) {
    if (!(e instanceof DialectError)) throw e;
    errors.push({ message: e.message, line: 0, column: 0, severity: "error" });
    return {
      ast,
      projectModel,
      symbolTables,
      errors,
      warnings,
      allArchives,
      mergedOptions,
      fbInit,
      stringDefaultLength,
    };
  }
  for (const message of dialect.warnings) {
    warnings.push({
      message,
      line: 0,
      column: 0,
      severity: "warning",
      code: "dialect",
    });
  }
  const missing = missingDialectLibraries(
    dialect,
    mergedOptions.libraries ?? [],
    [
      ...(mergedOptions.libraryGroup?.libraries ?? []).map((l) => l.name),
      ...(mergedOptions.libraryName !== undefined
        ? [mergedOptions.libraryName]
        : []),
    ],
    mergedOptions.dialectIO,
  );
  if (mergedOptions.libraries !== undefined || missing.archives.length > 0) {
    const named = withRecordedCppNames(
      dedupeStlibArchives([
        ...withoutRuntimeFunctions(mergedOptions.libraries ?? []),
        ...missing.archives,
      ]),
    );
    const settled = withDialectLibraries(named.archives, dialect.libraries);
    mergedOptions.libraries = settled.archives;
    namedLibraries = named.archives;
    errors.push(...[...named.errors, ...settled.errors].map(libraryError));
  }
  if (missing.error !== undefined) {
    errors.push({
      message: missing.error,
      line: 0,
      column: 0,
      severity: "error",
    });
    if (!continueOnError) {
      return {
        ast,
        projectModel,
        symbolTables,
        errors,
        warnings,
        allArchives,
        mergedOptions,
        fbInit,
        stringDefaultLength,
      };
    }
  }
  fbInit = hasFeature(dialect.features, FEATURES.fb_init);
  stringByteIndex = hasFeature(dialect.features, FEATURES.string_byte_index);
  stringDefaultLength = defaultStringLength(dialect.features);
  const qualifiedOnlyEnabled = hasFeature(
    dialect.features,
    FEATURES.qualified_only_attribute,
  );

  const internalAccess: InternalAccess = {
    ...(mergedOptions.libraryGroup === undefined &&
    mergedOptions.libraryName !== undefined
      ? { library: mergedOptions.libraryName }
      : {}),
    librariesWarn:
      mergedOptions.strict !== true &&
      hasFeature(dialect.features, FEATURES.library_internal_access),
  };
  const strictEnumsEnabled = hasFeature(
    dialect.features,
    FEATURES.strict_enumerations,
  );

  const unusedDeclarationsEnabled = hasFeature(
    dialect.features,
    FEATURES.unused_declarations,
  );

  /** The rules of the built-in iec-3 profile itself (not of one extending it). */
  const iec3Rules = dialect.id === IEC_PROFILE.id;
  const prep = sourcePrepFor(dialect, mergedOptions.pragmaDefines);
  const pragmaHint = prep.enabled ? "" : conditionalPragmaHint(dialect);

  // Phase 0: conditional pragmas, then IL→ST transpilation
  let effectiveSource = source;
  /** The values of the sources' enumerations: a constant of the build or a library gives way to one. */
  let enumValues: ReadonlyMap<string, OwnEnumValue> = new Map();
  /** File name → its IL operands in the generated ST. */
  const ilOrigins: OperandOrigins = new Map();
  /** File name → its IL bodies, with its text as written: the parsed one differs. */
  const ilByFile = new Map<string, ILFilePlaces>();
  /** File name → its lexer and parse errors, and those of its IL bodies. */
  const parseErrorsByFile = new Map<string, CompileError[]>();
  /** Whether an IL body in error is only parsed on to learn what is unused. */
  let ilRejected = false;
  const addParseErrors = (file: string, found: CompileError[]): void => {
    parseErrorsByFile.set(file, [
      ...(parseErrorsByFile.get(file) ?? []),
      ...found,
    ]);
  };
  /** The errors of `prepared` that are not of a declaration left out. */
  const syntaxErrorsOf = (
    prepared: ReturnType<typeof prepareFile>,
    file: string,
  ): CompileError[] => {
    const own = addPragmaHint(prepared.errors, pragmaHint).filter(
      (e) => unused?.skippedErrors.has(errorKey(file, e)) !== true,
    );
    if (own.length > 0 && goesOnAfter(prepared)) {
      parseErrorsByFile.set(file, [...own]);
      ilRejected = true;
    }
    return own;
  };
  const goesOnAfter = (prepared: ReturnType<typeof prepareFile>): boolean =>
    unused !== undefined && unusedDeclarationsEnabled && prepared.onlyIlErrors;
  {
    const prepared = prepareFile(
      source,
      mergedOptions.fileName,
      prep,
      tokenize,
      mergedOptions.filePragmaDefines,
      iec3Rules,
    );
    effectiveSource = blankRanges(
      prepared.text,
      unused?.skipped.get(mergedOptions.fileName ?? "main.st"),
    );
    if (prepared.operandOrigins.length > 0) {
      ilOrigins.set(
        mergedOptions.fileName ?? "main.st",
        prepared.operandOrigins,
      );
    }
    if (prepared.ilPlaces !== undefined) {
      ilByFile.set(mergedOptions.fileName ?? "main.st", prepared.ilPlaces);
    }
    warnings.push(...prepared.warnings);
    const own = syntaxErrorsOf(prepared, mergedOptions.fileName ?? "main.st");
    errors.push(...own);
    if (
      prepared.stopsOnError &&
      errors.length > 0 &&
      !continueOnError &&
      !(own.length > 0 && goesOnAfter(prepared))
    ) {
      return {
        ast,
        projectModel,
        symbolTables,
        errors,
        warnings,
        allArchives,
        mergedOptions,
        fbInit,
        stringDefaultLength,
      };
    }
    errors.push(...prepared.labelErrors);
  }

  // Phase 1: Parse ST source to CST. Lexer errors do not stop the parse,
  // so analyze mode still sees the rest of the file.
  const parseOptions = {
    globalScopeOperator: hasFeature(
      dialect.features,
      FEATURES.global_scope_operator,
    ),
    repeatedSemicolons: hasFeature(
      dialect.features,
      FEATURES.repeated_semicolons,
    ),
    caseElseAnywhere: hasFeature(dialect.features, FEATURES.case_else_anywhere),
    forAnyVariable: hasFeature(dialect.features, FEATURES.for_any_variable),
  };
  const parseResult = parseSource(effectiveSource, parseOptions);
  /** The text for the passes that find a line by its LF. */
  const sourceLines = loneCrAsLf(effectiveSource);
  const implicitPragmas = implicitParameterPragmas(
    parseResult.pragmas,
    sourceLines,
    mergedOptions.fileName ?? "main.st",
  );
  /** File name → the text the parser read, for spellings the AST upper-cases. */
  const sourcesByFile = new Map<string, string>([
    [mergedOptions.fileName ?? "main.st", sourceLines],
  ]);
  /** File name → the parser's tokens of that text, so no check lexes it again. */
  const tokensByFile = new Map<string, readonly IToken[]>([
    [mergedOptions.fileName ?? "main.st", parseResult.tokens],
  ]);
  warnings.push(
    ...pragmaWarnings(parseResult.pragmas, sourceLines, mergedOptions.fileName),
  );
  /** Mark the enumerations a file declares strict. */
  const applyStrictEnums = (
    unit: CompilationUnit,
    parsed: typeof parseResult,
    source: string,
    fileName: string,
    warnedAs: string | undefined,
  ): void => {
    if (!strictEnumsEnabled) return;
    const pragmas = strictEnumPragmas(parsed.pragmas, source, fileName);
    const applied = markStrictEnums(unit, pragmas, source, parsed.tokens);
    dropAppliedPragmaWarnings(pragmas, applied, warnedAs);
  };
  /** Mark what a file's `linkalways` attributes keep compiled. */
  const applyLinkAlways = (
    unit: CompilationUnit,
    parsed: typeof parseResult,
    source: string,
    fileName: string,
    warnedAs: string | undefined,
  ): void => {
    if (!unusedDeclarationsEnabled) return;
    const pragmas = linkAlwaysPragmas(parsed.pragmas, source, fileName);
    const applied = markLinkAlways(unit, pragmas, source);
    dropAppliedPragmaWarnings(pragmas, applied, warnedAs);
  };
  /** Mark what a file's `enable_dynamic_creation` attributes let `__NEW` create. */
  const applyDynamicCreation = (
    unit: CompilationUnit,
    parsed: typeof parseResult,
    source: string,
    fileName: string,
    warnedAs: string | undefined,
  ): void => {
    if (!hasFeature(dialect.features, FEATURES.dynamic_creation_attribute)) {
      return;
    }
    const pragmas = dynamicCreationPragmas(parsed.pragmas, source, fileName);
    const applied = markDynamicCreation(unit, pragmas, source, parsed.tokens);
    dropAppliedPragmaWarnings(pragmas, applied, warnedAs);
  };
  const dropAppliedPragmaWarnings = (
    pragmas: ReturnType<typeof qualifiedOnlyPragmas>,
    applied: ReadonlySet<number>,
    file: string | undefined,
  ): void => {
    if (pragmas.length === 0 || applied.size === 0) return;
    const drop = new Set(
      pragmas
        .filter((p) => applied.has(p.startOffset))
        .map((p) => `${p.startLine}:${p.startColumn}`),
    );
    for (let i = warnings.length - 1; i >= 0; i--) {
      const w = warnings[i]!;
      if (
        w.file === file &&
        w.message.startsWith("Pragma ignored:") &&
        drop.has(`${w.line}:${w.column}`)
      ) {
        warnings.splice(i, 1);
      }
    }
  };
  /** True when a file's parse recovered: analysis sees a repaired tree. */
  let recovered = false;
  /** Lowering and project-model errors, which semantic analysis may find again. */
  const echoed: CompileError[] = [];
  if (parseResult.errors.length > 0) {
    const parseErrors = toCompileErrors(
      parseResult.errors,
      mergedOptions.fileName,
      effectiveSource,
    );
    moveToIlOperands(
      parseErrors,
      ilOrigins,
      mergedOptions.fileName ?? "main.st",
    );
    errors.push(...addPragmaHint(parseErrors, pragmaHint));
    recovered = true;
    addParseErrors(mergedOptions.fileName ?? "main.st", parseErrors);
    // Both modes go on with the CST Chevrotain recovered.
  }
  errors.push(
    ...multilineLiteralErrors(
      parseResult.tokens,
      parseErrorsByFile.get(mergedOptions.fileName ?? "main.st") ?? [],
      dialect,
      mergedOptions.fileName,
    ),
  );

  // Phase 2: Build AST from CST (supports multi-file via additionalSources)
  if (!parseResult.cst) {
    if (parseResult.errors.length === 0) {
      errors.push({
        message: "Parse failed: no CST produced",
        line: 0,
        column: 0,
        severity: "error",
      });
    }
    return {
      ast,
      projectModel,
      symbolTables,
      errors,
      warnings,
      allArchives,
      mergedOptions,
      fbInit,
      stringDefaultLength,
    };
  }

  try {
    const primaryFileName = mergedOptions.fileName ?? "main.st";
    const primaryAst = buildAST(parseResult.cst, primaryFileName);
    errors.push(
      ...markGlobalScopeDots(
        primaryAst,
        parseResult.globalDots,
        primaryFileName,
      ),
    );
    if (qualifiedOnlyEnabled) {
      const qualifiedPragmas = qualifiedOnlyPragmas(
        parseResult.pragmas,
        sourceLines,
        primaryFileName,
      );
      const applied = markQualifiedOnly(
        primaryAst,
        qualifiedPragmas,
        sourceLines,
        parseResult.tokens,
        hasFeature(dialect.features, FEATURES.named_global_lists),
      );
      dropAppliedPragmaWarnings(
        qualifiedPragmas,
        applied,
        mergedOptions.fileName,
      );
    }
    applyStrictEnums(
      primaryAst,
      parseResult,
      sourceLines,
      primaryFileName,
      mergedOptions.fileName,
    );
    applyLinkAlways(
      primaryAst,
      parseResult,
      sourceLines,
      primaryFileName,
      mergedOptions.fileName,
    );
    applyDynamicCreation(
      primaryAst,
      parseResult,
      sourceLines,
      primaryFileName,
      mergedOptions.fileName,
    );
    nameGlobalLists(
      primaryAst,
      mergedOptions.globalListName ?? defaultGlobalListName(primaryFileName),
    );
    const units: CompilationUnit[] = [primaryAst];

    // Parse additional source files. Each gets the same Phase 0
    // IL→ST transpilation as the primary source — without it, an IL
    // POU surfaced through `additionalSources` (e.g. the editor's
    // per-POU split of program.st) would reach the ST parser as
    // raw IL and fail with a confusing "expecting Identifier but
    // found 'LD'" error.
    /** A file whose conditional pragmas or IL failed: compile mode analyses none. */
    let prepStopped = false;
    if (mergedOptions.additionalSources) {
      for (const addlSource of mergedOptions.additionalSources) {
        const prepared = prepareFile(
          addlSource.source,
          addlSource.fileName,
          prep,
          tokenize,
          addlSource.pragmaDefines,
          iec3Rules,
        );
        const effectiveAddlSource = blankRanges(
          prepared.text,
          unused?.skipped.get(addlSource.fileName),
        );
        if (prepared.operandOrigins.length > 0) {
          ilOrigins.set(addlSource.fileName, prepared.operandOrigins);
        }
        if (prepared.ilPlaces !== undefined) {
          ilByFile.set(addlSource.fileName, prepared.ilPlaces);
        }
        warnings.push(...prepared.warnings);
        const own = syntaxErrorsOf(prepared, addlSource.fileName);
        errors.push(...own);
        if (prepared.stopsOnError && own.length > 0) {
          if (!continueOnError && !goesOnAfter(prepared)) {
            prepStopped = true;
            continue;
          }
        }
        errors.push(...prepared.labelErrors);

        const addlParseResult = parseSource(effectiveAddlSource, parseOptions);
        const addlSourceLines = loneCrAsLf(effectiveAddlSource);
        implicitPragmas.push(
          ...implicitParameterPragmas(
            addlParseResult.pragmas,
            addlSourceLines,
            addlSource.fileName,
          ),
        );
        sourcesByFile.set(addlSource.fileName, addlSourceLines);
        tokensByFile.set(addlSource.fileName, addlParseResult.tokens);
        warnings.push(
          ...pragmaWarnings(
            addlParseResult.pragmas,
            addlSourceLines,
            addlSource.fileName,
          ),
        );
        if (addlParseResult.errors.length > 0) {
          const parseErrors = toCompileErrors(
            addlParseResult.errors,
            addlSource.fileName,
            effectiveAddlSource,
          );
          moveToIlOperands(parseErrors, ilOrigins, primaryFileName);
          errors.push(...addPragmaHint(parseErrors, pragmaHint));
          recovered = true;
          addParseErrors(addlSource.fileName, parseErrors);
          // Built from the CST Chevrotain recovered, in both modes.
        }
        errors.push(
          ...multilineLiteralErrors(
            addlParseResult.tokens,
            parseErrorsByFile.get(addlSource.fileName) ?? [],
            dialect,
            addlSource.fileName,
          ),
        );
        if (addlParseResult.cst) {
          try {
            const addlAst = buildAST(addlParseResult.cst, addlSource.fileName);
            errors.push(
              ...markGlobalScopeDots(
                addlAst,
                addlParseResult.globalDots,
                addlSource.fileName,
              ),
            );
            if (qualifiedOnlyEnabled) {
              const qualifiedPragmas = qualifiedOnlyPragmas(
                addlParseResult.pragmas,
                addlSourceLines,
                addlSource.fileName,
              );
              const applied = markQualifiedOnly(
                addlAst,
                qualifiedPragmas,
                addlSourceLines,
                addlParseResult.tokens,
                hasFeature(dialect.features, FEATURES.named_global_lists),
              );
              dropAppliedPragmaWarnings(
                qualifiedPragmas,
                applied,
                addlSource.fileName,
              );
            }
            applyStrictEnums(
              addlAst,
              addlParseResult,
              addlSourceLines,
              addlSource.fileName,
              addlSource.fileName,
            );
            applyLinkAlways(
              addlAst,
              addlParseResult,
              addlSourceLines,
              addlSource.fileName,
              addlSource.fileName,
            );
            applyDynamicCreation(
              addlAst,
              addlParseResult,
              addlSourceLines,
              addlSource.fileName,
              addlSource.fileName,
            );
            nameGlobalLists(
              addlAst,
              addlSource.globalListName ??
                defaultGlobalListName(addlSource.fileName),
            );
            units.push(addlAst);
          } catch (e) {
            errors.push({
              message: `AST build failed for ${addlSource.fileName}: ${e instanceof Error ? e.message : String(e)}`,
              line: 0,
              column: 0,
              severity: "error",
              file: addlSource.fileName,
            });
          }
        }
      }
    }

    if (prepStopped) {
      return {
        ast,
        projectModel,
        symbolTables,
        errors,
        warnings,
        allArchives,
        mergedOptions,
        fbInit,
        stringDefaultLength,
      };
    }

    ast = mergeCompilationUnits(
      units,
      mergedOptions.libraryGroup !== undefined
        ? groupOwnerOf(mergedOptions.libraryGroup)
        : undefined,
    );
    recordSourceTokens(ast, tokensByFile);
    if (hasFeature(dialect.features, FEATURES.assignment_expressions)) {
      errors.push(
        ...lowerAssignmentExpressions(
          ast,
          (mergedOptions.libraries ?? []).map((a) => a.manifest),
        ),
      );
    }
    const leavesUnusedOut =
      unusedDeclarationsEnabled &&
      mergedOptions.emitChunkMarkers !== true &&
      (mergedOptions.usedNames !== undefined ||
        (ast.programs.length > 0 && mergedOptions.isTestBuild !== true));
    if (unused !== undefined && (recovered || ilRejected) && leavesUnusedOut) {
      unused.unparsed = new Map(
        [...tokensByFile].map(([file, fileTokens]) => [
          file,
          {
            text: sourcesByFile.get(file) ?? "",
            tokens: fileTokens,
            errors: parseErrorsByFile.get(file) ?? [],
          },
        ]),
      );
    }
    if (ilRejected && !continueOnError) {
      return {
        ast,
        projectModel,
        symbolTables,
        errors,
        warnings,
        allArchives,
        mergedOptions,
        fbInit,
        stringDefaultLength,
      };
    }
    // A repaired tree may lack the use of a declaration
    if (unused !== undefined && !recovered && !ilRejected && leavesUnusedOut) {
      unused.found = unusedDeclarations(ast, mergedOptions.usedNames ?? []);
      withoutDeclarations(
        ast,
        unused.found.filter((d) => unused.leftOut.has(d.text)),
      );
    }
    markImplicitParameters(ast, implicitPragmas);
    const ownerOfGroup =
      mergedOptions.libraryGroup === undefined
        ? undefined
        : groupOwnerOf(mergedOptions.libraryGroup);
    const groupGlobals = ast.globalVarBlocks;
    const separated = hasFeature(dialect.features, FEATURES.named_global_lists)
      ? separateEnumNames(ast)
      : ownerOfGroup !== undefined &&
        // Two libraries' names, each in a scope of its own
        separateEnumNames(
          ast,
          (l, t, name) =>
            ownerOfGroup(l) !== ownerOfGroup(t) &&
            // One two libraries declare needs their namespaces
            (hasFeature(dialect.features, FEATURES.library_namespaces) ||
              groupGlobals.every(
                (b) =>
                  ownerOfGroup(b) === ownerOfGroup(l) ||
                  b.declarations.every((d) =>
                    d.names.every((n) => n.toUpperCase() !== name),
                  ),
              )),
        );
    if (qualifiedOnlyEnabled || separated) {
      for (const d of renameQualifiedOnlyGlobals(
        ast,
        sourcesByFile,
        mergedOptions.libraries ?? [],
      )) {
        if (d.featureRefusal) continue;
        errors.push({
          message: d.message,
          line: d.span.startLine,
          column: d.span.startCol,
          severity: "error",
          ...(d.span.file !== undefined ? { file: d.span.file } : {}),
        });
      }
    }
    // A multi-library group compile tags every top-level declaration with its
    // explicit source owner and refuses duplicate exports within one library
    // before lowering, semantic analysis or code generation.
    const groupMetadata = mergedOptions.libraryGroup;
    // Before lowering, which adds names of its own: messages name them as declared.
    {
      // The names a library declares (POUs, types, globals) keep the library's spelling,
      // and so do the members and parameters of its POUs where a message names the POU
      const libraryNames = new Set<string>();
      const libraryPous = new Set<string>();
      const libraryMembers = new Map<string, Set<string>>();
      const members = (pou: string, names: Array<{ name: string }>): void => {
        const set = libraryMembers.get(pou.toUpperCase()) ?? new Set<string>();
        for (const n of names) set.add(n.name.toUpperCase());
        libraryMembers.set(pou.toUpperCase(), set);
      };
      for (const a of mergedOptions.libraries ?? []) {
        const m = a.manifest;
        for (const d of [
          ...m.functions,
          ...m.functionBlocks,
          ...m.types,
          ...(m.interfaces ?? []),
        ]) {
          libraryPous.add(d.name.toUpperCase());
        }
        for (const d of [
          ...m.functions,
          ...m.functionBlocks,
          ...m.types,
          ...(m.interfaces ?? []),
          ...(m.globals ?? []),
        ]) {
          libraryNames.add(d.name.toUpperCase());
        }
        for (const f of m.functions) members(f.name, f.parameters);
        for (const fb of m.functionBlocks) {
          members(fb.name, [
            ...fb.inputs,
            ...fb.outputs,
            ...fb.inouts,
            ...(fb.locals ?? []),
            ...(fb.temps ?? []),
            ...(fb.methods ?? []),
            ...(fb.properties ?? []),
          ]);
        }
        for (const t of m.types) {
          members(t.name, [...(t.fields ?? []), ...(t.members ?? [])]);
        }
        for (const itf of m.interfaces ?? []) {
          members(itf.name, [...itf.methods, ...(itf.properties ?? [])]);
        }
      }
      const librarySources = (mergedOptions.libraries ?? []).flatMap((a) =>
        (a.sources ?? []).map((source) => source.source),
      );
      declaredSpellings(
        ast,
        sourcesByFile,
        (upper) => libraryNames.has(upper),
        libraryMembers,
        librarySources,
        libraryPous,
        (mergedOptions.libraries ?? []).flatMap((a) =>
          (a.sources ?? []).length === 0 && a.manifest.spellings !== undefined
            ? [a.manifest.spellings]
            : [],
        ),
        (mergedOptions.libraries ?? []).map((a) => ({
          pous: new Set(
            [
              ...a.manifest.functions,
              ...a.manifest.functionBlocks,
              ...a.manifest.types,
              ...(a.manifest.interfaces ?? []),
            ].map((d) => d.name.toUpperCase()),
          ),
          sources: (a.sources ?? []).map((source) => source.source),
          ...(a.manifest.spellings !== undefined
            ? { recorded: a.manifest.spellings }
            : {}),
        })),
      );
    }
    // The bare name of an INTERNAL declaration means an open one of the name
    const loadedLibraries = mergedOptions.libraries ?? [];
    const compiledUnit = ast;
    const hideInternalNames = (group?: GroupLibraries): void => {
      const hidden = hiddenInternalNames(
        loadedLibraries,
        group,
        group === undefined ? libraryReexports : [],
      );
      if (group !== undefined || mergedOptions.libraryName !== undefined) {
        for (const [library, names] of globalsBehindOwnValues(
          compiledUnit,
          loadedLibraries,
          group,
        )) {
          for (const name of names) addClashRename(hidden, library, name);
        }
      }
      if (hidden.size === 0) return;
      const renamed = renameClashingDeclarations(loadedLibraries, hidden);
      if (renamed.errors.length > 0) return;
      mergedOptions.libraries = renamed.archives;
      internalRenames = hidden;
    };
    let groupLibraries: GroupLibraries | undefined;
    let hiddenSiblings: ReadonlyMap<string, ReadonlySet<string>> = new Map();
    if (groupMetadata !== undefined) {
      const assigned = assignLibraryGroupOwnership(ast, groupMetadata);
      groupOwnership = assigned.ownership;
      const duplicateErrors = libraryGroupDuplicateExportErrors(
        assigned.ownership,
      );
      const groupErrors = [...assigned.errors, ...duplicateErrors];
      if (groupErrors.length > 0) {
        respellDiagnostics(groupErrors, spellingsOf(ast), sourcesByFile);
        errors.push(...groupErrors);
        return {
          ast,
          projectModel,
          symbolTables,
          errors,
          warnings,
          allArchives,
          mergedOptions,
          fbInit,
          stringDefaultLength,
          libraryOwnership: groupOwnership,
        };
      }
      groupLibraries = {
        ast,
        siblings: buildSiblingLibraryNamespaces(ast, groupMetadata),
        ownerOf: groupOwnerOf(groupMetadata),
      };
      hideInternalNames(groupLibraries);
      hiddenSiblings = hiddenSiblingNames(
        groupLibraries,
        mergedOptions.libraries ?? [],
      );
      // A bare name a loaded archive or a standard function has is not a sibling's
      const archives = mergedOptions.libraries ?? [];
      const outside = outsideOfGroup(
        // A library's FUNCTION hides a standard one of its name
        archives.filter((a) => a.manifest.name !== STD_FUNCTIONS_LIBRARY),
        0,
      );
      const called = new Set(
        archives
          .filter((a) => a.manifest.name !== STD_FUNCTIONS_LIBRARY)
          .flatMap(({ manifest: m }) => [...m.functions, ...(m.globals ?? [])])
          .map((d) => d.name.toUpperCase()),
      );
      namedElsewhere = (upper, kind): boolean =>
        kind === "call"
          ? called.has(upper)
          : outside.resolve("", upper) !== undefined ||
            (kind === "function" && isStandardFunctionName(upper));
      const hidden = hasFeature(dialect.features, FEATURES.library_namespaces)
        ? declarationsHiddenByVariables(ast, archives, {
            siblings: buildSiblingLibraryNamespaces(ast, groupMetadata),
            sourceOwners: groupOwnership.sourceOwners,
            globalLists: {
              enabled: hasFeature(
                dialect.features,
                FEATURES.named_global_lists,
              ),
              featureMessage: () => "",
            },
          })
        : undefined;
      groupSharedPlan = planSharedDeclarationNames(
        hasFeature(dialect.features, FEATURES.library_namespaces)
          ? besideLoadedLibraries(groupOwnership, archives)
          : groupOwnership,
        groupMetadata,
        identicalDeclarations(
          ast,
          groupMetadata,
          outsideOfGroup(mergedOptions.libraries ?? [], stringDefaultLength),
        ),
        namedElsewhere,
        hidden,
        hiddenSiblings,
      );
      libraryReexports = groupSharedPlan.renames.flatMap((r) =>
        r.mergedInto === undefined
          ? []
          : [{ library: r.library, name: r.name, from: r.mergedInto }],
      );
    } else if (
      mergedOptions.cppNamesAsDeclared === true &&
      mergedOptions.libraryName !== undefined
    ) {
      // A copy of a dependency's TYPE or INTERFACE is the dependency's
      libraryReexports = mergeWithDependencies(
        ast,
        mergedOptions.libraryName,
        mergedOptions.libraries ?? [],
        (archive) => {
          const units: CompilationUnit[] = [];
          for (const file of archive.sources ?? []) {
            if (nativeLanguageFor(file.fileName) !== null) continue;
            const prepared = prepareFile(
              file.source,
              file.fileName,
              sourcePrepFor(dialect, archive.pragmaDefines),
              tokenize,
            );
            const parsed = parseSource(prepared.text, parseOptions);
            if (
              prepared.errors.length > 0 ||
              parsed.errors.length > 0 ||
              !parsed.cst
            ) {
              return undefined;
            }
            units.push(buildAST(parsed.cst, file.fileName));
          }
          return units.length === 0 ? undefined : mergeCompilationUnits(units);
        },
        stringDefaultLength,
      );
    }
    if (mergedOptions.cppNamesAsDeclared === true) {
      warnings.push(...unexportedDeclarationWarnings(ast));
    }
    // Before a library's defaults join, which convert as their library does
    if (!hasFeature(dialect.features, FEATURES.bit_conversions_by_value)) {
      markBitConversions([ast]);
    }
    // Before lowering, which adds names of its own: only names as written.
    if (iec3Rules) {
      const primaryName = mergedOptions.fileName ?? "main.st";
      const spelling = iec3IdentifierErrors(
        ast,
        sourceNameLocator(sourcesByFile),
      );
      // After a syntax error the parser may take a type or keyword for a name
      errors.push(
        ...spelling.filter(
          (e) =>
            !(parseErrorsByFile.get(e.file ?? primaryName) ?? []).some(
              (p) =>
                p.line < e.line || (p.line === e.line && p.column <= e.column),
            ),
        ),
      );
    }
    // Ed. 3 Table 5: an underscore in a numeric literal stands between two digits.
    if (iec3Rules || mergedOptions.strict === true) {
      for (const [file, text] of sourcesByFile) {
        const literal = literalUnderscoreErrors(
          text,
          tokensByFile.get(file) ?? tokenize(text).tokens,
          file,
        );
        errors.push(...literal);
      }
    }
    // Actions first, so lowerInlineTypes qualifies inline enum members in
    // action bodies as it does in the owner's methods.
    const locateSuperArgument = sourceNameLocator(sourcesByFile);
    const siblingNamespacesForWarnings =
      groupMetadata === undefined
        ? undefined
        : buildSiblingLibraryNamespaces(ast, groupMetadata);
    if (groupMetadata === undefined) hideInternalNames();
    if (hasFeature(dialect.features, FEATURES.library_namespaces)) {
      warnings.push(
        ...chooseGlobalsByMember(
          ast,
          mergedOptions.libraries ?? [],
          mergedOptions.testFiles ?? [],
          groupLibraries,
        ),
      );
    }
    // A bare name two libraries declare is the first's: warned, before the
    // lowerings make `NS.X` bare and hoist an array of arrays' element out of
    // its POU (each use is seen in its own POU, with its locals)
    warnings.push(
      ...ambiguousBareNameWarnings(
        ast,
        mergedOptions.libraries ?? [],
        {
          namespaces: hasFeature(dialect.features, FEATURES.library_namespaces),
          ...(siblingNamespacesForWarnings !== undefined
            ? { siblings: siblingNamespacesForWarnings }
            : {}),
        },
        locateSuperArgument,
      ),
    );
    if (
      groupMetadata !== undefined &&
      groupSharedPlan !== undefined &&
      siblingNamespacesForWarnings !== undefined
    ) {
      const plan = groupSharedPlan;
      warnings.push(
        ...siblingBareNameWarnings(
          ast,
          siblingNamespacesForWarnings,
          groupOwnerOf(groupMetadata),
          (upper, library) =>
            plan.byLibrary.get(library.toUpperCase())?.get(upper)?.types
              ?.mergedInto ?? library,
          mergedOptions.libraries ?? [],
          locateSuperArgument,
          (upper) => namedElsewhere(upper, "other"),
        ),
      );
    }
    const internalUses =
      groupLibraries !== undefined
        ? siblingInternalNameUses(
            groupLibraries,
            loadedLibraries,
            internalRenames,
            hiddenSiblings,
            locateSuperArgument,
          )
        : internalLibraryNameUses(
            ast,
            loadedLibraries,
            mergedOptions.libraryName,
            internalRenames,
            locateSuperArgument,
            libraryReexports,
          );
    mergedOptions.libraries = withInternalValuesHidden(
      ast,
      mergedOptions.libraries ?? [],
      internalUses,
      groupMetadata === undefined ? libraryReexports : [],
    );
    // Libraries that share their INTERNAL items still build, with a warning
    if (
      (groupMetadata !== undefined ||
        mergedOptions.libraryName !== undefined) &&
      internalAccess.librariesWarn
    ) {
      warnings.push(...internalUses);
    } else {
      errors.push(
        ...internalUses.map((use) => ({ ...use, severity: "error" as const })),
      );
    }
    // Before every other lowering: an array of arrays is an ARRAY OF a TYPE.
    for (const archive of mergedOptions.libraries ?? []) {
      registerLibraryElementTypes(archive.manifest.types);
    }
    const groupFileOwner =
      groupOwnership === undefined
        ? undefined
        : (file: string | undefined): string | undefined =>
            groupOwnership?.ownerOfFile(file);
    errors.push(
      ...lowerInlineArrayElements(
        ast,
        iec3Rules,
        mergedOptions.libraryName ?? "",
        hasFeature(dialect.features, FEATURES.array_of_arrays),
        groupFileOwner,
        hasFeature(dialect.features, FEATURES.inline_subranges),
      ),
    );
    const siblingEmittedNames = plannedEmittedNames(groupSharedPlan);
    const siblingNamespaces =
      groupMetadata === undefined
        ? undefined
        : buildSiblingLibraryNamespaces(
            ast,
            groupMetadata,
            siblingEmittedNames,
          );
    // One library alone: its own names may be written `NS.X` too
    const ownNamespace =
      groupMetadata === undefined &&
      mergedOptions.cppNamesAsDeclared === true &&
      mergedOptions.libraryName !== undefined
        ? ownLibraryNamespace(
            ast,
            mergedOptions.libraryName,
            mergedOptions.libraryStNamespace,
            sourcesByFile,
          )
        : undefined;
    // Before `NS.X` is lowered: a bare name is still the library's own
    if (
      groupMetadata !== undefined &&
      groupSharedPlan !== undefined &&
      groupSharedPlan.renames.length > 0
    ) {
      applySharedDeclarationNames(
        ast,
        groupMetadata,
        groupSharedPlan,
        mergedOptions.libraries ?? [],
        {
          namespaces: hasFeature(dialect.features, FEATURES.library_namespaces),
          warn: (message, span) =>
            warnings.push({
              message,
              line: span.startLine,
              column: span.startCol,
              severity: "warning",
              file: span.file,
            }),
        },
      );
    } else if (
      groupMetadata === undefined &&
      mergedOptions.cppNamesAsDeclared === true &&
      mergedOptions.libraryName !== undefined &&
      hasFeature(dialect.features, FEATURES.library_namespaces)
    ) {
      groupSharedPlan = separateFromDependencies(
        ast,
        mergedOptions.libraryName,
        sourcesByFile,
        mergedOptions.libraries ?? [],
        ownNamespace !== undefined
          ? declarationsHiddenByVariables(ast, mergedOptions.libraries ?? [], {
              own: ownNamespace,
              globalLists: {
                enabled: hasFeature(
                  dialect.features,
                  FEATURES.named_global_lists,
                ),
                featureMessage: () => "",
              },
            })
          : undefined,
      );
      const emitted = plannedEmittedNames(groupSharedPlan)?.get(
        mergedOptions.libraryName.toUpperCase(),
      );
      if (ownNamespace !== undefined && emitted !== undefined) {
        ownNamespace.emittedNames = emitted;
      }
    }
    // A library's archive records the names other archives declare: only
    // their C++ names change
    // A bundled one would be dropped for the other library's under its own name
    const recordCppNames = (archive: StlibArchive): boolean =>
      mergedOptions.cppNamesAsDeclared === true && !archive.manifest.isBuiltin;
    // First: a qualified library name is its bare name for every pass after.
    namespaceLibraries = [...(mergedOptions.libraries ?? [])];
    const renamesHidden =
      mergedOptions.cppNamesAsDeclared !== true &&
      groupMetadata === undefined &&
      hasFeature(dialect.features, FEATURES.library_namespaces);
    const renamedAnyway = renamesHidden
      ? hiddenDeclarationRenames(
          ast,
          mergedOptions.testFiles ?? [],
          mergedOptions.libraries ?? [],
          () => "",
        )
      : undefined;
    const testVariables = testVariableNames(
      mergedOptions.testFiles ?? [],
      ast,
      mergedOptions.libraries ?? [],
    );
    const namespaceErrors = lowerLibraryNamespaces(
      ast,
      mergedOptions.libraries ?? [],
      {
        clashRenames,
        testVariables,
        renamedBefore: withRenamedOfDialects(
          internalRenames,
          mergedOptions.libraries ?? [],
        ),
        ...(renamedAnyway !== undefined ? { renamedAnyway } : {}),
        enabled: hasFeature(dialect.features, FEATURES.library_namespaces),
        bundledForms: bundledForms(dialect.features),
        warn: (message, span) =>
          warnings.push({
            message,
            line: span.startLine,
            column: span.startCol,
            severity: "warning",
            file: span.file,
          }),
        featureMessage: (construct) =>
          featureRefusalMessage(
            FEATURES.library_namespaces,
            construct,
            profilesWithFeature(dialect, FEATURES.library_namespaces),
          ),
        globalLists: {
          enabled: hasFeature(dialect.features, FEATURES.named_global_lists),
          featureMessage: (construct) =>
            featureRefusalMessage(
              FEATURES.named_global_lists,
              construct,
              profilesWithFeature(dialect, FEATURES.named_global_lists),
            ),
        },
        ...(ownNamespace !== undefined ? { own: ownNamespace } : {}),
        ...(siblingNamespaces !== undefined
          ? { siblings: siblingNamespaces }
          : {}),
        ...(groupOwnership !== undefined
          ? { sourceOwners: groupOwnership.sourceOwners }
          : {}),
      },
    );
    // What only a test file names so; its own analysis reports what is refused
    if (
      mergedOptions.cppNamesAsDeclared !== true &&
      hasFeature(dialect.features, FEATURES.library_namespaces)
    ) {
      for (const testFile of mergedOptions.testFiles ?? []) {
        lowerTestFileLibraryNamespaces(
          structuredClone(testFile),
          ast,
          mergedOptions.libraries ?? [],
          {
            clashRenames,
            testVariables,
            renamedBefore: withRenamedOfDialects(
              new Map(),
              mergedOptions.libraries ?? [],
            ),
            ...(renamedAnyway !== undefined ? { renamedAnyway } : {}),
            enabled: true,
            featureMessage: () => "",
          },
        );
      }
    }
    // A library declaration named past another library's of its name is renamed
    if (clashRenames.size > 0) {
      const renamed = renameClashingDeclarations(
        mergedOptions.libraries ?? [],
        clashRenames,
        recordCppNames,
      );
      mergedOptions.libraries = renamed.archives;
      namespaceErrors.push(...renamed.errors.map(libraryError));
    }
    for (const [library, names] of internalRenames) {
      for (const name of names) addClashRename(clashRenames, library, name);
    }
    // What a renamed declaration depends on may be hidden in turn: a few rounds
    for (let round = 0; round < 8; round++) {
      const hiddenTypes: ClashRenames = new Map();
      if (
        !hasFeature(dialect.features, FEATURES.library_namespaces) ||
        namespaceErrors.length > 0 ||
        !addHiddenLibraryTypes(ast, mergedOptions.libraries ?? [], hiddenTypes)
      ) {
        break;
      }
      const renamed = renameClashingDeclarations(
        mergedOptions.libraries ?? [],
        hiddenTypes,
        recordCppNames,
      );
      // One it cannot rename stays as before
      if (renamed.errors.length > 0) break;
      mergedOptions.libraries = renamed.archives;
      for (const [library, names] of hiddenTypes) {
        for (const name of names) addClashRename(clashRenames, library, name);
      }
    }
    if (
      groupLibraries !== undefined ||
      mergedOptions.libraryName !== undefined
    ) {
      settleValuesBesideInternal(
        ast,
        groupLibraries ?? { name: mergedOptions.libraryName! },
        mergedOptions.libraries ?? [],
        libraryReexports,
        (library, name) =>
          groupSharedPlan?.byLibrary
            .get(library.toUpperCase())
            ?.get(name.toUpperCase())?.types?.emittedName ?? name,
        internalRenames,
      );
    }
    // A refused `NS.N` bound is not reported again as no constant
    const refusedAt = new Set(
      namespaceErrors.map((e) => `${e.file ?? ""}:${e.line}:${e.column}`),
    );
    // A library FB's entry, and the library declaring it. The first hop from a
    // source block takes the bare name (the first loaded library, as always);
    // a base is then resolved in the library the extending archive records.
    const librariesByName = new Map(
      (mergedOptions.libraries ?? []).map(
        (a) => [a.manifest.name.toUpperCase(), a] as const,
      ),
    );
    const baseOwners = new Map<string, ReadonlyMap<string, string>>();
    // Once the actions are methods
    const hideMethods = (unit: CompilationUnit): CompileError[] => {
      if (hasFeature(dialect.features, FEATURES.method_under_property)) {
        hiddenMethods = new HiddenMethods(unit, libraryFbFor, warnings);
      }
      return [];
    };
    const libraryFbFor = (
      name: string,
      fromLibrary?: string,
      fromBlock?: string,
    ): (LibraryFBEntry & { library: string }) | undefined => {
      const upper = name.toUpperCase();
      let owner: StlibArchive | undefined;
      if (fromLibrary !== undefined && fromBlock !== undefined) {
        const from = librariesByName.get(fromLibrary.toUpperCase());
        if (from !== undefined) {
          const key = from.manifest.name.toUpperCase();
          let owners = baseOwners.get(key);
          if (owners === undefined) {
            owners = libraryBaseLibraries(from, librariesByName);
            baseOwners.set(key, owners);
          }
          const ownerName = owners.get(fromBlock.toUpperCase());
          owner =
            ownerName === undefined
              ? undefined
              : librariesByName.get(ownerName.toUpperCase());
        }
      }
      const findFb = (a: StlibArchive): LibraryFBEntry | undefined =>
        a.manifest.functionBlocks.find(
          (f) =>
            f.name.toUpperCase() === upper ||
            f.cppName?.toUpperCase() === upper,
        );
      if (owner !== undefined) {
        const fb = findFb(owner);
        if (fb !== undefined) return { ...fb, library: owner.manifest.name };
      }
      for (const a of mergedOptions.libraries ?? []) {
        const fb = findFb(a);
        if (fb !== undefined) return { ...fb, library: a.manifest.name };
      }
      return undefined;
    };
    libraryBlockNamed = libraryFbFor;
    // After the namespaces, before any pass follows an EXTENDS chain
    resolveClauseAliases(
      ast,
      (upper) => {
        for (const { manifest } of mergedOptions.libraries ?? []) {
          const type = manifest.types.find(
            (t) =>
              t.name.toUpperCase() === upper ||
              t.cppName?.toUpperCase() === upper,
          );
          if (type?.kind === "alias") return type.baseType;
        }
        return undefined;
      },
      (upper) =>
        (mergedOptions.libraries ?? []).some(({ manifest }) =>
          [...manifest.functionBlocks, ...(manifest.interfaces ?? [])].some(
            (d) =>
              d.name.toUpperCase() === upper ||
              d.cppName?.toUpperCase() === upper,
          ),
        ),
    );
    // Before the STRUCT default fold, which reads a `Ref(...)` call by name.
    rewriteAmbiguousRefCalls(ast, undefined, mergedOptions.libraries ?? []);
    if ([...sourcesByFile.values()].some((text) => /\bANY_TO_/i.test(text))) {
      const refused = !hasFeature(
        dialect.features,
        FEATURES.any_to_conversions,
      );
      const found = lowerAnyConversions(ast, {
        isFunction: (upper) =>
          (mergedOptions.libraries ?? []).some(({ manifest }) =>
            manifest.functions.some((f) => f.name.toUpperCase() === upper),
          ),
        libraryBlock: (name, fromLibrary, fromBlock) => {
          const fb = libraryFbFor(name, fromLibrary, fromBlock);
          return fb === undefined
            ? undefined
            : {
                names: [
                  ...fb.inputs,
                  ...fb.outputs,
                  ...fb.inouts,
                  ...(fb.locals ?? []),
                  ...(fb.methods ?? []),
                ].map((m) => m.name),
                extends: fb.extends,
                library: fb.library,
              };
        },
        ...(refused
          ? {
              refusal: (construct: string): string =>
                featureRefusalMessage(
                  FEATURES.any_to_conversions,
                  construct,
                  profilesWithFeature(dialect, FEATURES.any_to_conversions),
                ),
            }
          : {}),
      });
      (refused ? errors : warnings).push(...found);
    }
    // Before a constant's value is folded into a STRUCT field's default
    inheritStructDefaults(
      ast,
      libraryTypeDefaults(mergedOptions.libraries ?? []),
    );
    if (hasFeature(dialect.features, FEATURES.plain_en_eno)) {
      ast.plainEnEno = true;
    }
    if (
      mergedOptions.cppNamesAsDeclared === true ||
      (mergedOptions.libraries ?? []).some((a) => a.staleUses !== undefined)
    ) {
      // Before the bounds and lengths are replaced by their values
      const library = mergedOptions.libraryName ?? "";
      libraryConstantReads = constantReads(
        ast,
        groupMetadata !== undefined
          ? groupOwnerOf(groupMetadata)
          : () => library,
      );
    }
    enumValues = ownEnumValues(ast);
    const constantsByName = withoutNames(
      mergedOptions.globalConstants ?? {},
      enumValues,
    );
    warnings.push(
      ...hiddenConstantWarnings(
        mergedOptions.globalConstants ?? {},
        enumValues,
      ),
    );
    // Before any pass tells the calls of a block's own METHODs from others
    markFunctionsPastPrivate(
      ast,
      (mergedOptions.libraries ?? []).map((l) => l.manifest),
      libraryFbFor,
    );
    const loweringErrors = [
      ...namespaceErrors,
      // Before the operators, which look up the variable an argument names
      ...lowerDirectAddresses(ast, (address, span) => {
        if (!iec3Rules) return;
        warnings.push({
          message: `The direct address ${address} in a body is deprecated in IEC 61131-3 Ed. 3; declare a variable AT ${address} and use its name`,
          line: span.startLine,
          column: span.startCol,
          severity: "warning",
          ...(span.file !== undefined ? { file: span.file } : {}),
        });
      }),
      // After the namespaces: `NS.F(x)` of a generic input is a bare call
      ...lowerAnyInputs(
        ast,
        mergedOptions.libraries ?? [],
        iec3Rules,
        hasFeature(dialect.features, FEATURES.generic_inputs),
      ),
      ...(hasFeature(dialect.features, FEATURES.vendor_operators)
        ? lowerPouOperators(ast, {
            sources: sourcesByFile,
            declaredByLibrary: (name) =>
              (mergedOptions.libraries ?? []).some((a) =>
                [
                  ...a.manifest.functions,
                  ...a.manifest.functionBlocks,
                  ...a.manifest.types,
                  ...(a.manifest.globals ?? []),
                ].some((d) => d.name.toUpperCase() === name),
              ),
            libraryFB: (name, fromLibrary, fromBlock) => {
              const fb = libraryFbFor(name, fromLibrary, fromBlock);
              if (fb === undefined) return undefined;
              const members = [
                ...fb.inputs,
                ...fb.outputs,
                ...fb.inouts,
                ...(fb.locals ?? []),
                ...(fb.temps ?? []),
                ...(fb.methods ?? []),
              ].map((m) => m.name.toUpperCase());
              return {
                members,
                ...(fb.extends !== undefined ? { extends: fb.extends } : {}),
                library: fb.library,
              };
            },
          })
        : []),
      ...withoutWarnings(
        resolveArrayBounds(
          ast,
          constantsByName,
          libraryConstantTable(mergedOptions.libraries ?? []),
          {
            libraries: mergedOptions.libraries,
            hiddenConstantIsError: iec3Rules || mergedOptions.strict === true,
            ...(hasFeature(dialect.features, FEATURES.empty_arrays)
              ? {}
              : {
                  emptyArrayRefusal: featureRefusalMessage(
                    FEATURES.empty_arrays,
                    "an ARRAY without elements",
                    profilesWithFeature(dialect, FEATURES.empty_arrays),
                  ),
                }),
            namedGlobalLists: hasFeature(
              dialect.features,
              FEATURES.named_global_lists,
            ),
            ...(hasFeature(dialect.features, FEATURES.enum_integer_ops)
              ? {}
              : {
                  enumOperationRefusal: (construct: string): string =>
                    featureRefusalMessage(
                      FEATURES.enum_integer_ops,
                      construct,
                      profilesWithFeature(dialect, FEATURES.enum_integer_ops),
                    ),
                }),
            ...(hasFeature(dialect.features, FEATURES.string_length_expressions)
              ? {}
              : {
                  stringLengthRefusal: featureRefusalMessage(
                    FEATURES.string_length_expressions,
                    "a STRING length written as an expression",
                    profilesWithFeature(
                      dialect,
                      FEATURES.string_length_expressions,
                    ),
                  ),
                  ...(iec3Rules
                    ? {
                        stringLengthNameRefusal: featureRefusalMessage(
                          FEATURES.string_length_expressions,
                          "a STRING length written as the name of a constant",
                          profilesWithFeature(
                            dialect,
                            FEATURES.string_length_expressions,
                          ),
                        ),
                      }
                    : {}),
                }),
            enumBitPatterns: hasFeature(
              dialect.features,
              FEATURES.enum_bit_patterns,
            ),
            sizes: typeSizeOptions(
              dialect.features,
              mergedOptions.libraries ?? [],
              defaultStringLength(dialect.features),
            ),
            signs: signRules(dialect.features, mergedOptions.strict === true),
            libraryConstantNames: new Set(
              (mergedOptions.libraries ?? []).flatMap((a) =>
                Object.keys(
                  withoutNames(a.globalConstants ?? {}, enumValues),
                ).map((k) => k.toUpperCase()),
              ),
            ),
            libraryEnumValues: libraryEnumValueTable(
              mergedOptions.libraries ?? [],
            ),
            libraryFunctionParams: (() => {
              const map = new Map<
                string,
                Array<ReadonlyArray<{ type: string; direction: string }>>
              >();
              for (const archive of mergedOptions.libraries ?? []) {
                // The list of the standard functions themselves
                if (archive.manifest.name === STD_FUNCTIONS_LIBRARY) continue;
                for (const fn of archive.manifest.functions ?? []) {
                  const name = fn.name.toUpperCase();
                  const list = map.get(name) ?? [];
                  list.push(fn.parameters);
                  map.set(name, list);
                }
              }
              return map;
            })(),
            libraryBase: (upper, fromLibrary, fromBlock) => {
              const fb = libraryFbFor(upper, fromLibrary, fromBlock);
              if (fb === undefined) return undefined;
              const members = [
                ...fb.inputs,
                ...fb.outputs,
                ...fb.inouts,
                ...(fb.locals ?? []),
                ...(fb.temps ?? []),
              ].map((m) => m.name);
              const constants = new Map(
                [...fb.inputs, ...(fb.locals ?? [])]
                  .filter((m) => m.readOnly === true)
                  .map((m) => [m.name.toUpperCase(), recordOf(m)]),
              );
              return {
                members,
                constants,
                ...(fb.extends !== undefined ? { extends: fb.extends } : {}),
                library: fb.library,
              };
            },
          },
        ),
        warnings,
      ).filter((e) => !refusedAt.has(`${e.file ?? ""}:${e.line}:${e.column}`)),
      ...foldStructFieldDefaults(
        ast,
        constantsByName,
        mergedOptions.libraries ?? [],
        hasFeature(dialect.features, FEATURES.named_global_lists),
        typeLayoutOptions(
          dialect.features,
          mergedOptions.libraries ?? [],
          defaultStringLength(dialect.features),
        ),
        (iec3Rules &&
          !hasFeature(dialect.features, FEATURES.sibling_field_defaults)) ||
          mergedOptions.strict === true,
        hasFeature(dialect.features, FEATURES.sibling_field_defaults),
      ),
      ...refuseHugeVariables(
        ast,
        typeLayoutOptions(
          dialect.features,
          mergedOptions.libraries ?? [],
          defaultStringLength(dialect.features),
        ),
      ),
      ...lowerActions(
        ast,
        hasFeature(dialect.features, FEATURES.action_override),
        libraryFbFor,
      ),
      ...hideMethods(ast),
      ...lowerEdgeInputs(
        ast,
        libraryFbFor,
        !hasFeature(dialect.features, FEATURES.no_first_falling_edge),
        warnings,
      ),
      // After the actions are methods, before any pass reads a member's name
      ...lowerStandardParameterNames(
        ast,
        mergedOptions.libraries ?? [],
        libraryFbFor,
        Object.keys(mergedOptions.globalConstants ?? {}),
        hasFeature(dialect.features, FEATURES.repeated_named_args)
          ? warnings
          : undefined,
        hasFeature(dialect.features, FEATURES.standard_parameter_names)
          ? undefined
          : (construct): string =>
              featureRefusalMessage(
                FEATURES.standard_parameter_names,
                construct,
                profilesWithFeature(dialect, FEATURES.standard_parameter_names),
              ),
        warnings,
      ),
      // Before any pass reads what the statements of a body store
      ...(hasFeature(dialect.features, FEATURES.for_any_variable)
        ? writeOutPropertyLoops(
            ast,
            (mergedOptions.libraries ?? []).map((l) => l.manifest),
            libraryFbFor,
          )
        : []),
      // Before the accessors are lowered: one with a call gets a variable
      ...(hasFeature(dialect.features, FEATURES.reference_to) &&
      hasFeature(dialect.features, FEATURES.ref_assign)
        ? lowerPropertyCalls(
            ast,
            (mergedOptions.libraries ?? []).map((l) => l.manifest),
            libraryFbFor,
          )
        : []),
      // Before the accessors are lowered: one sharing its name runs as a method
      ...qualifyOwnPropertyNames(
        ast,
        (mergedOptions.libraries ?? []).map((l) => l.manifest),
        libraryFbFor,
      ),
      ...nameDeclaredNulls(ast, libraryFbFor),
      ...lowerAccessorLocals(
        ast,
        (upper, fromLibrary, fromBlock) => {
          const fb = libraryFbFor(upper, fromLibrary, fromBlock);
          if (fb === undefined) return undefined;
          return {
            members: [
              ...fb.inputs,
              ...fb.outputs,
              ...fb.inouts,
              ...(fb.locals ?? []),
              ...(fb.properties ?? []),
            ].map((m) => m.name),
            methods: (fb.methods ?? []).map((m) => m.name),
            ...(fb.extends !== undefined ? { extends: fb.extends } : {}),
            library: fb.library,
          };
        },
        (upper) => libraryTypeDefinition(mergedOptions.libraries ?? [], upper),
        hasFeature(dialect.features, FEATURES.accessor_parameters),
        (upper) =>
          (mergedOptions.libraries ?? []).some((archive) =>
            archive.manifest.interfaces?.some(
              (i) =>
                i.name.toUpperCase() === upper ||
                i.cppName?.toUpperCase() === upper,
            ),
          ),
      ),
      ...lowerSuperCallArguments(
        ast,
        (upper, fromLibrary, fromBlock) => {
          const fb = libraryFbFor(upper, fromLibrary, fromBlock);
          if (fb === undefined) return undefined;
          return {
            inputs: fb.inputs.map((v) => v.name),
            outputs: fb.outputs.map((v) => v.name),
            inouts: fb.inouts.map((v) => v.name),
            extends: fb.extends,
            library: fb.library,
          };
        },
        (name, span) => locateSuperArgument(name, span).spelling,
      ),
      ...lowerInlineTypes(
        ast,
        inlineElementRefusal(dialect.features),
        new Set(
          (mergedOptions.libraries ?? []).flatMap((l) =>
            l.manifest.types.map((t) => t.name.toUpperCase()),
          ),
        ),
        (unit) => {
          const tables = new SymbolTables();
          for (const { manifest } of mergedOptions.libraries ?? []) {
            registerLibrarySymbols(manifest, tables);
          }
          const withInterfaces = {
            ...unit,
            interfaces: [...unit.interfaces],
          };
          addLibraryInterfaces(withInterfaces, mergedOptions.libraries ?? []);
          return {
            ...libraryDeclarationsIn(tables.globalScope),
            interfaces: withInterfaces.interfaces,
          };
        },
      ),
    ];
    lowerReferenceArrayAliases(
      ast,
      libraryReferenceArrayAliases(mergedOptions.libraries ?? []),
    );
    lowerVariableLengthTypes(ast, (upper) =>
      libraryTypeDefinition(mergedOptions.libraries ?? [], upper),
    );
    // After the actions, so `PRG_A.x` in an action of PRG_A is lowered too.
    if (hasFeature(dialect.features, FEATURES.program_methods))
      lowerProgramSelfMembers(ast);
    if (hasFeature(dialect.features, FEATURES.string_default_80)) {
      lowerDefaultStringLength(ast, defaultStringLength(dialect.features));
    }
    if (hasFeature(dialect.features, FEATURES.platform_types)) {
      const libraryTypes = new Set<string>();
      for (const archive of mergedOptions.libraries ?? []) {
        for (const t of archive.manifest.types) {
          libraryTypes.add(t.name.toUpperCase());
        }
        for (const fb of archive.manifest.functionBlocks) {
          libraryTypes.add(fb.name.toUpperCase());
        }
      }
      lowerPlatformTypes(ast, (name) => libraryTypes.has(name));
    }
    // A library alias TYPE's default, onto this compile's declarations of it
    const libraryDefaults = libraryTypeDefaults(mergedOptions.libraries ?? []);
    // A global of the sources hides a library TYPE of its name
    for (const block of ast.globalVarBlocks) {
      for (const name of block.declarations.flatMap((d) => d.names)) {
        libraryDefaults.defaults.delete(name.toUpperCase());
      }
    }
    applyTypeDefaults(ast, libraryDefaults);
    loweringErrors.push(
      ...lowerBitType(
        ast,
        {
          members: hasFeature(dialect.features, FEATURES.bit_type),
          variables: hasFeature(dialect.features, FEATURES.bit_variables),
        },
        (name) =>
          (mergedOptions.libraries ?? []).some((a) =>
            [...a.manifest.types, ...a.manifest.functionBlocks].some(
              (d) => d.name.toUpperCase() === name,
            ),
          ),
        (feature) => profilesWithFeature(dialect, feature),
        (mergedOptions.libraries ?? []).flatMap((a) =>
          a.manifest.types
            .filter((t) => t.bit)
            .map((t) => t.name.toUpperCase()),
        ),
      ),
    );
    errors.push(...loweringErrors);
    echoed.push(...loweringErrors);
    if (groupMetadata !== undefined) {
      const reassigned = assignLibraryGroupOwnership(ast, groupMetadata);
      groupOwnership = reassigned.ownership;
      const duplicateErrors = libraryGroupDuplicateExportErrors(
        reassigned.ownership,
      );
      const groupErrors = [...reassigned.errors, ...duplicateErrors];
      if (groupErrors.length > 0) {
        respellDiagnostics(groupErrors, spellingsOf(ast), sourcesByFile);
        errors.push(...groupErrors);
        echoed.push(...groupErrors);
        groupRejected = true;
      }
    }
  } catch (e) {
    errors.push({
      message: `AST building failed: ${e instanceof Error ? e.message : String(e)}`,
      line: 0,
      column: 0,
      severity: "error",
    });
    if (!continueOnError) {
      return {
        ast,
        projectModel,
        symbolTables,
        errors,
        warnings,
        allArchives,
        mergedOptions,
        fbInit,
        stringDefaultLength,
      };
    }
    // In analyze mode, AST building failure is non-fatal — continue with
    // whatever partial ast is available (may be undefined)
  }

  if (groupRejected) {
    return {
      ast,
      projectModel,
      symbolTables,
      errors,
      warnings,
      allArchives,
      mergedOptions,
      fbInit,
      stringDefaultLength,
      ...(groupOwnership !== undefined
        ? { libraryOwnership: groupOwnership }
        : {}),
    };
  }

  // Phase 3: Build project model and validate
  if (!ast) {
    // No AST available (parse/build failed completely) — skip remaining phases
    return {
      ast,
      projectModel,
      symbolTables,
      errors,
      warnings,
      allArchives,
      mergedOptions,
      fbInit,
      stringDefaultLength,
    };
  }
  try {
    const projectModelResult = buildProjectModel(
      ast,
      withLibraryOverrides(withYieldedFunctions(mergedOptions.libraries ?? []))
        .archives,
      parseErrorsByFile.size > 0,
      withoutNames(mergedOptions.globalConstants, enumValues),
      stringDefaultLength,
    );
    projectModel = projectModelResult.model;
    for (const err of projectModelResult.errors) {
      const entry: CompileError = {
        message: err.message,
        line: err.line ?? 0,
        column: err.column ?? 0,
        severity: "error",
        ...(err.file ? { file: err.file } : {}),
      };
      errors.push(entry);
      echoed.push(entry);
    }
    for (const warn of projectModelResult.warnings) {
      warnings.push({
        message: warn.message,
        line: warn.line ?? 0,
        column: warn.column ?? 0,
        severity: "warning",
        ...(warn.file ? { file: warn.file } : {}),
      });
    }
  } catch (e) {
    // Reported; semantic analysis does not need the project model
    errors.push({
      message: `Project model failed: ${e instanceof Error ? e.message : String(e)}`,
      line: 0,
      column: 0,
      severity: "error",
    });
  }

  // Phase 4: Library loading.  Archives arrive pre-loaded;
  // fs-based discovery lives in `strucpp/node`.
  // The Table 36 FUNCTIONs of the bundled library give way to another library's name.
  // A user library's declaration replaces a bundled one of the same name.
  const overridden = withLibraryOverrides(
    withYieldedFunctions(mergedOptions.libraries ?? []),
  );
  allArchives.push(...overridden.archives);
  for (const o of overridden.overrides) {
    // A library's own MEMCPY has always been taken without a word
    if (o.bundled === MEMORY_LIBRARY) continue;
    warnings.push({
      message: overrideWarning(o),
      line: 0,
      column: 0,
      severity: "warning",
    });
  }
  // Without library namespaces, two libraries declaring one name are refused.
  const duplicateNames = hasFeature(
    dialect.features,
    FEATURES.library_namespaces,
  )
    ? []
    : duplicateLibraryNames(allArchives);
  for (const d of duplicateNames) {
    errors.push({
      message: duplicateLibraryNameError(d),
      line: 0,
      column: 0,
      severity: "error",
    });
  }
  addLibraryInterfaces(ast, allArchives);
  ast.memoryFunctions = libraryMemoryFunctions(allArchives);

  // Auto-merge library globalConstants into effective constants.
  // Library values provide defaults; user-provided values take priority.
  const givenConstants = { ...mergedOptions.globalConstants };
  const constants = mergedOptions.globalConstants;
  for (const archive of allArchives) {
    for (const [name, value] of Object.entries(archive.globalConstants ?? {})) {
      constants[name.toUpperCase()] ??= value;
    }
  }

  // Phase 5: Semantic analysis. Each run gets its own tables: analysis adds to them.
  const freshSymbolTables = (): SymbolTables | undefined => {
    let tables: SymbolTables | undefined;
    if (allArchives.length > 0) {
      tables = new SymbolTables();
      const shared = new Set(
        [...libraryConstantTable(allArchives)]
          .filter(([, c]) => c.shared)
          .map(([name]) => name),
      );
      const archivesByName = new Map(
        allArchives.map((a) => [a.manifest.name, a] as const),
      );
      for (const archive of allArchives) {
        registerLibrarySymbols(
          archive.manifest,
          tables,
          shared,
          libraryBaseLibraries(archive, archivesByName),
          archive.dependencies,
        );
        for (const [block, library] of unloadedBaseLibraries(
          archive,
          archivesByName,
        )) {
          const symbol = tables.lookupLibraryFunctionBlock(
            archive.manifest.name,
            block,
          );
          if (symbol !== undefined) symbol.libraryBaseUnloaded = library;
        }
      }
      settleLibraryAliases(tables);
    }
    // Register global constants in symbol tables
    if (Object.keys(constants).length > 0) {
      tables ??= new SymbolTables();
      tables.globalConstants = withoutNames(constants, enumValues);
      for (const [name, value] of Object.entries(tables.globalConstants)) {
        // A library's declaration of the name wins
        if (tables.globalScope.lookupLocal(name) !== undefined) continue;
        tables.globalScope.define({
          name,
          kind: "constant",
          supplied: true,
          declaration: globalConstantDeclaration(name, value),
          type: ELEMENTARY_TYPES[globalConstantType(value)]!,
        });
      }
    }
    if (tables !== undefined) {
      tables.resolvedLibraries =
        namespaceLibraries.length > 0 ? namespaceLibraries : allArchives;
      tables.clashRenames = clashRenames;
    }
    return tables;
  };
  const newAnalyzer = (): SemanticAnalyzer =>
    new SemanticAnalyzer({
      strict: mergedOptions.strict === true,
      internalAccess,
      features: dialect.features,
      dialect,
      sources: sourcesByFile,
    });
  anchorIlOperators(ast, ilOrigins, mergedOptions.fileName ?? "main.st");
  // A variable declared twice with two types: the tree as it is before
  // analysis, to check it again with the other declaration (pickedEchoes).
  const ownLists = hasFeature(dialect.features, FEATURES.named_global_lists);
  const doubled = variablesDeclaredTwice(ast, ownLists);
  let other: CompilationUnit | undefined;
  try {
    other = doubled.length > 0 ? structuredClone(ast) : undefined;
  } catch {
    // A tree that does not copy is checked once, as development did
  }

  // Semantic diagnostics start here; dropEchoes filters them.
  const earlierErrors = errors.length;
  const semanticWarnings = warnings.length;
  try {
    if (mergedOptions.cppNamesAsDeclared === true) {
      ast.declaredTypeNames = libraryDeclaredTypeNames(
        ast,
        mergedOptions.libraries ?? [],
      );
    }
    const semanticResult = newAnalyzer().analyze(ast, freshSymbolTables());
    const echoes =
      other === undefined
        ? new Set<CompileError>()
        : pickedEchoes(semanticResult, other, ownLists, (unit) =>
            newAnalyzer().analyze(unit, freshSymbolTables()),
          );
    // Incomplete tables after a pass threw are not handed on (as when it threw out)
    if (semanticResult.passFailed !== true) {
      symbolTables = semanticResult.symbolTables;
    }
    for (const err of semanticResult.errors) {
      // A pass that threw on a tree the parser repaired says nothing new
      if (recovered && err === semanticResult.failure) continue;
      if (echoes.has(err)) continue;
      errors.push({
        message: err.message,
        line: err.line ?? 0,
        column: err.column ?? 0,
        severity: "error",
        ...(err.file ? { file: err.file } : {}),
        ...(err.suggestion !== undefined ? { suggestion: err.suggestion } : {}),
      });
    }
    for (const warn of semanticResult.warnings) {
      warnings.push({
        message: warn.message,
        line: warn.line ?? 0,
        column: warn.column ?? 0,
        severity: "warning",
        ...(warn.file ? { file: warn.file } : {}),
      });
    }
  } catch (e) {
    // The analyzer reports a pass that throws itself; this is anything else
    errors.push({
      message: `Semantic analysis failed: ${e instanceof Error ? e.message : String(e)}`,
      line: 0,
      column: 0,
      severity: "error",
    });
  }

  hiddenMethods?.finish(errors, warnings);

  if (projectModel !== undefined) updateAccumulatorTypes(projectModel, ast);

  if (hasFeature(dialect.features, FEATURES.repeated_named_args)) {
    dropOverriddenArguments(ast);
  }

  // A name the program needs from two libraries: each but the first one's renamed
  if (hasFeature(dialect.features, FEATURES.library_namespaces)) {
    errors.push(
      ...renameNeededClashes(
        ast,
        allArchives,
        overridden.blocked,
        clashRenames,
        mergedOptions.cppNamesAsDeclared === true,
        hasFeature(dialect.features, FEATURES.fb_init),
      ),
    );
  }
  for (const found of libraryShadowErrors(
    ast,
    allArchives,
    overridden.blocked,
    new Set(duplicateNames.map((d) => d.name.toUpperCase())),
    mergedOptions.cppNamesAsDeclared === true,
    hasFeature(dialect.features, FEATURES.fb_init),
    mergedOptions.testFiles,
    libraryConstantReads,
  )) {
    // Told already at the block that extends one of the library's
    const unloaded = found.message.match(NEEDS_UNLOADED)?.[0];
    if (
      unloaded !== undefined &&
      errors.some((e) => e.line > 0 && e.message.includes(unloaded))
    ) {
      continue;
    }
    (found.severity === "warning" ? warnings : errors).push(found);
  }
  warnings.push(
    ...constantValueWarnings(givenConstants, allArchives, () =>
      shakeLibraryChunks(
        ast,
        allArchives,
        userDeclaredNames(ast, allArchives),
        overridden.blocked,
        hasFeature(dialect.features, FEATURES.fb_init),
        mergedOptions.testFiles,
      ),
    ),
  );
  const primaryFile = mergedOptions.fileName ?? "main.st";
  const refusedNames = refusedNameDeclarations(
    ast,
    sourcesByFile,
    parseErrorsByFile,
  );
  dropEchoes(errors, earlierErrors, echoed, primaryFile, refusedNames);
  dropEchoes(warnings, semanticWarnings, echoed, primaryFile, refusedNames);
  dropUncalledStatements(errors, parseErrorsByFile, primaryFile);

  // Only a threaded build runs two tasks at once
  if (mergedOptions.threaded === true && errors.length === 0 && projectModel) {
    warnings.push(
      ...taskRaceWarnings(ast, projectModel, symbolTables, libraryBlockNamed),
    );
  }

  // Annotate errors/warnings with POU + section context so programmatic
  // consumers (e.g. the OpenPLC Editor) can route diagnostics to the
  // right POU tab and remap body-line numbers to the user's view.
  // Skipped silently when no AST is available — the fields remain unset
  // and downstream code falls back to plain (file, line) display.
  moveToIlOperands(errors, ilOrigins, primaryFile);
  moveToIlOperands(warnings, ilOrigins, primaryFile);
  if (ast) {
    const given = givenSources(source, mergedOptions);
    annotateErrorsWithPouContext(errors, ast, given);
    annotateErrorsWithPouContext(warnings, ast, given);
    const written = new Map(sourcesByFile);
    for (const [file, { source: text }] of ilByFile) written.set(file, text);
    respellDiagnostics(errors, spellingsOf(ast), written, primaryFile);
    respellDiagnostics(warnings, spellingsOf(ast), written, primaryFile);
  }

  // Spelled as the caller's archives declare them
  const besideDialect = dialectRenames(mergedOptions.libraries ?? []);
  respellClashRenames(errors, besideDialect, namedLibraries);
  respellClashRenames(warnings, besideDialect, namedLibraries);
  respellClashRenames(errors, clashRenames, namedLibraries);
  respellClashRenames(warnings, clashRenames, namedLibraries);
  if (ast !== undefined) {
    const spellings = spellingsOf(ast)?.spellings();
    respellSharedDeclarationNames(errors, groupSharedPlan, spellings);
    respellSharedDeclarationNames(warnings, groupSharedPlan, spellings);
  }

  return {
    ast,
    projectModel,
    symbolTables,
    errors,
    warnings,
    allArchives,
    mergedOptions,
    constantSpellings: [
      options.globalConstants,
      ...allArchives.map((a) => a.globalConstants),
    ].flatMap((given) =>
      Object.keys(given ?? {}).filter((name) => name !== name.toUpperCase()),
    ),
    fbInit,
    fbExit: hasFeature(dialect.features, FEATURES.fb_exit),
    stringByteIndex,
    stringDefaultLength,
    ilOrigins,
    ilByFile,
    blockedOverrides: overridden.blocked,
    ...(groupOwnership !== undefined
      ? { libraryOwnership: groupOwnership }
      : {}),
    libraryReexports,
    ...(libraryConstantReads !== undefined
      ? { constantReads: libraryConstantReads }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compile IEC 61131-3 Structured Text source code to C++.
 *
 * @param source - The ST source code to compile
 * @param options - Compilation options
 * @returns The compilation result containing C++ code and metadata
 *
 * @example
 * ```typescript
 * import { compile } from 'strucpp';
 *
 * const stSource = `
 * PROGRAM Main
 *   VAR counter : INT; END_VAR
 *   counter := counter + 1;
 * END_PROGRAM
 * `;
 *
 * const result = compile(stSource, { debug: true, lineMapping: true });
 * console.log(result.cppCode);
 * console.log(result.lineMap);
 * ```
 */
/** The C++ names `plan` gives shared declarations, by upper-cased library and name. */
function plannedEmittedNames(
  plan: SharedDeclarationPlan | undefined,
): Map<string, Map<string, SiblingEmittedName>> | undefined {
  if (plan === undefined) return undefined;
  return new Map(
    [...plan.byLibrary].map(([library, entries]) => [
      library,
      new Map(
        [...entries].map(([upper, { types, globals, functions }]) => [
          upper,
          {
            ...(types !== undefined ? { types: types.emittedName } : {}),
            ...(globals !== undefined ? { values: globals.emittedName } : {}),
            ...(functions !== undefined
              ? { functions: functions.emittedName }
              : {}),
          },
        ]),
      ),
    ]),
  );
}

/** The namespace of the one library `ast` is compiled as. */
function ownLibraryNamespace(
  ast: CompilationUnit,
  name: string,
  stNamespace: string | undefined,
  sources: ReadonlyMap<string, string>,
): SiblingLibraryNamespace | undefined {
  const namespace = stNamespace ?? stNamespaceOfName(name);
  return buildSiblingLibraryNamespaces(ast, {
    libraries: [
      { name, version: "", namespace, stNamespace: namespace, files: [] },
    ],
    sourceOwners: [...sources.keys()].map((fileName) => ({
      fileName,
      library: name,
    })),
  })[0];
}

/** A warning for each PROGRAM and CONFIGURATION of a library's sources: its archive names neither. */
function unexportedDeclarationWarnings(ast: CompilationUnit): CompileError[] {
  const warning = (message: string, span: SourceSpan): CompileError => ({
    message,
    line: span.startLine,
    column: span.startCol,
    file: span.file,
    severity: "warning",
  });
  return [
    ...ast.programs.map((p) =>
      warning(
        `PROGRAM '${p.name}' is not exported by the library: a program that uses the library cannot name it; write it as a FUNCTION_BLOCK, or declare it in the program`,
        p.sourceSpan,
      ),
    ),
    ...ast.configurations.map((c) =>
      warning(
        `CONFIGURATION '${c.name}' is left out of the library, with its tasks and global variables: the program that uses the library declares its own`,
        c.sourceSpan,
      ),
    ),
  ];
}

/** The defaults and alias targets the library archives record for their alias TYPEs. */
function libraryTypeDefaults(archives: readonly StlibArchive[]): {
  defaults: Map<string, Expression>;
  aliasTargets: Map<string, string>;
  arrays: Map<string, ArrayShape>;
  subrangeLows: Map<string, Expression>;
} {
  const defaults = new Map<string, Expression>();
  const aliasTargets = new Map<string, string>();
  const arrays = new Map<string, ArrayShape>();
  const subrangeLows = new Map<string, Expression>();
  const declarers = typeNameDeclarers(archives);
  for (const archive of archives) {
    const typeHeaders = new Map(
      archive.chunks
        .filter((c) => c.kind === "type")
        .map((c) => [c.name.toUpperCase(), c.header]),
    );
    // A bare name two libraries declare is written as its C++ name
    for (const { t, key } of archive.manifest.types.flatMap((t) =>
      typeKeys(t).map((key) => ({ t, key })),
    )) {
      // Another library's block or TYPE has the name: it takes none of this one's
      if (declarers.get(key) !== archive) continue;
      if (
        t.kind === "alias" &&
        t.arrayDimensions !== undefined &&
        t.elementTypeName !== undefined &&
        !arrays.has(key)
      ) {
        arrays.set(key, {
          dims: t.arrayDimensions.map((d) =>
            d.end >= d.start - 1 ? d.end - d.start + 1 : undefined,
          ),
          element: t.elementTypeName.toUpperCase(),
        });
      }
      // An older archive records no `subrangeLow`: its header's `_MIN` gives it
      const low =
        t.subrangeLow ??
        (t.kind === "alias" && t.baseType !== undefined
          ? headerSubrangeLow(
              typeHeaders.get((t.cppName ?? t.name).toUpperCase()),
              t.cppName ?? t.name,
            )?.toString()
          : undefined);
      if (typeof low === "string" && !subrangeLows.has(key)) {
        subrangeLows.set(key, {
          ...integerLiteralExpression(low),
          withinSubrange: true,
        });
      }
      // An enumeration's own default, `E#member`
      if (
        t.kind === "enum" &&
        typeof t.defaultMember === "string" &&
        !defaults.has(key)
      ) {
        defaults.set(key, {
          kind: "VariableExpression",
          sourceSpan: createDefaultSourceSpan(),
          name: key === t.name.toUpperCase() ? t.name : (t.cppName ?? t.name),
          subscripts: [],
          fieldAccess: [t.defaultMember],
          isDereference: false,
          accessChain: [{ kind: "field", name: t.defaultMember }],
          typedLiteral: true,
        });
      }
      // A subrange's or ARRAY type's own default (no baseType is recorded for those)
      if (
        typeof t.defaultValue === "string" &&
        !defaults.has(key) &&
        (typeof t.subrangeLow === "string" || t.arrayDimensions !== undefined)
      ) {
        const base =
          t.arrayDimensions !== undefined && t.elementTypeName !== undefined
            ? `ARRAY[${t.arrayDimensions.map((d) => `${d.start}..${d.end}`).join(", ")}] OF ${t.elementTypeName}`
            : "LINT";
        const value = libraryTypeDefault(t.name, base, t.defaultValue);
        if (value !== undefined) defaults.set(key, value);
      }
      if (t.kind !== "alias" || typeof t.baseType !== "string") continue;
      if (!aliasTargets.has(key)) {
        aliasTargets.set(key, t.baseType.toUpperCase());
      }
      if (typeof t.defaultValue !== "string" || defaults.has(key)) continue;
      const value = libraryTypeDefault(t.name, t.baseType, t.defaultValue);
      if (value !== undefined) defaults.set(key, value);
    }
  }
  return { defaults, aliasTargets, arrays, subrangeLows };
}

/** Each upper-cased name of a TYPE, block or INTERFACE → the first archive declaring it, a bundled one last. */
function typeNameDeclarers(
  archives: readonly StlibArchive[],
): ReadonlyMap<string, StlibArchive> {
  const declarers = new Map<string, StlibArchive>();
  for (const archive of archives) {
    const m = archive.manifest;
    for (const d of [
      ...m.types,
      ...m.functionBlocks,
      ...(m.interfaces ?? []),
    ]) {
      for (const key of typeKeys(d)) {
        const before = declarers.get(key);
        if (
          before === undefined ||
          (before.manifest.isBuiltin && !m.isBuiltin)
        ) {
          declarers.set(key, archive);
        }
      }
    }
  }
  return declarers;
}

/** The names a library type is found by: its own and its C++ name, upper-cased. */
function typeKeys(t: { name: string; cppName?: string }): string[] {
  return [
    ...new Set([t.name, t.cppName ?? t.name].map((n) => n.toUpperCase())),
  ];
}

/** The integer literal of decimal `text` (negated when below 0), as the AST builder writes one. */
function integerLiteralExpression(text: string): Expression {
  const negative = text.startsWith("-");
  const digits = negative ? text.slice(1) : text;
  const literal: Expression = {
    kind: "LiteralExpression",
    sourceSpan: createDefaultSourceSpan(),
    literalType: "INT",
    value: Number(digits),
    rawValue: digits,
  };
  return negative
    ? {
        kind: "UnaryExpression",
        sourceSpan: createDefaultSourceSpan(),
        operator: "-",
        operand: literal,
      }
    : literal;
}

/**
 * Refresh group ownership after code generation: input-default lowering may
 * have added top-level functions, and emitted chunk markers are now known.
 */
function refreshGroupOwnershipAfterCodegen(
  pipeline: PipelineResult,
  ast: CompilationUnit,
  headerCode: string,
  cppCode: string,
  fbInitGlobalsLibraries?: readonly string[],
): { ownership?: LibraryOwnershipIndex; errors: CompileError[] } {
  const metadata = pipeline.mergedOptions.libraryGroup;
  if (metadata === undefined) return { errors: [] };
  const assigned = assignLibraryGroupOwnership(ast, metadata);
  const errors: CompileError[] = [
    ...assigned.errors,
    ...libraryGroupDuplicateExportErrors(assigned.ownership),
  ];
  const chunkResult = collectLibraryChunkOwnership(
    assigned.ownership,
    headerCode,
    cppCode,
    "\n",
    {
      ast,
      ...(fbInitGlobalsLibraries !== undefined
        ? { fbInitGlobalsLibraries }
        : {}),
    },
  );
  errors.push(...chunkResult.errors);
  const ownership = new LibraryOwnershipIndex(
    assigned.ownership.libraries,
    assigned.ownership.sourceOwners,
    assigned.ownership.declarations,
    chunkResult.chunks,
  );
  respellDiagnostics(errors, spellingsOf(ast));
  attributeLibraryGroupDiagnostics(errors, ownership);
  return { ownership, errors };
}

export function compile(
  source: string,
  options: Partial<CompileOptions> = {},
): CompileResult {
  return withoutUnused(options, (unused) =>
    compileOnce(source, options, unused),
  ).result;
}

/** What tells one error of a file from another. */
function errorKey(file: string, e: CompileError): string {
  return `${file}:${e.line}:${e.column}:${e.message}`;
}

/** One run of the pipeline: what it finds unused, and what it is to leave out. */
interface UnusedPass {
  found: UnusedDeclaration[];
  /** By {@link UnusedDeclaration.text}. */
  leftOut: ReadonlySet<string>;
  /** By file, the text with syntax errors that is left out. */
  skipped: ReadonlyMap<string, readonly TextRange[]>;
  /** The errors in it, by {@link errorKey}. */
  skippedErrors: ReadonlySet<string>;
  /** The files of a parse with syntax errors, where some may be left out. */
  unparsed?: ReadonlyMap<string, ParsedText>;
}

/**
 * `run`, and again without the declarations no PROGRAM reaches that have
 * errors (feature `unused_declarations`), these errors as warnings. `first` is
 * the result with every declaration.
 */
function withoutUnused<
  R extends { errors: CompileError[]; warnings: CompileError[] },
>(
  options: Partial<CompileOptions>,
  run: (unused: UnusedPass) => R,
): { first: R; result: R } {
  const primaryFile = options.fileName ?? defaultOptions.fileName ?? "main.st";
  const pass: UnusedPass = {
    found: [],
    leftOut: new Set(),
    skipped: new Map(),
    skippedErrors: new Set(),
  };
  const first = run(pass);
  let result = first;
  const reported = new Map<string, CompileError>();
  const keyOf = (e: CompileError): string =>
    `${e.file}:${e.line}:${e.column}:${e.message}`;
  const asWarning = (
    error: CompileError,
    declaration: string,
  ): CompileError => ({
    ...error,
    severity: "warning",
    message: `${error.message} (a warning: no PROGRAM uses ${declaration}, so it is not compiled)`,
  });
  // Syntax errors first: what a repaired tree reaches is not known
  if (pass.unparsed !== undefined) {
    const { skipped, errors } = unusedUnparsed(
      pass.unparsed,
      options.usedNames ?? [],
    );
    if (skipped.size > 0) {
      for (const { error, declaration } of errors) {
        reported.set(keyOf(error), asWarning(error, declaration));
      }
      pass.skipped = skipped;
      pass.skippedErrors = new Set(
        errors.map(({ file, error }) => errorKey(file, error)),
      );
      result = run(pass);
    }
  }
  const leftOut = new Set<string>();
  // The errors of later stages show once those of earlier ones are gone
  while (result.errors.length > 0) {
    const failing = new Set<UnusedDeclaration>();
    const left = withDependents(
      new Set(pass.found.filter((d) => leftOut.has(d.text))),
      pass.found,
    );
    for (const error of result.errors) {
      const at = declarationAt(pass.found, error, primaryFile);
      if (at === undefined || leftOut.has(at.text)) continue;
      failing.add(at);
      reported.set(keyOf(error), asWarning(error, at.text));
    }
    if (failing.size === 0) break;
    for (const d of withDependents(
      new Set([...left, ...failing]),
      pass.found,
    )) {
      leftOut.add(d.text);
    }
    pass.leftOut = leftOut;
    const next = run(pass);
    const gone = pass.found.filter((d) => leftOut.has(d.text));
    for (const w of result.warnings) {
      if (declarationAt(gone, w, primaryFile) !== undefined) {
        reported.set(keyOf(w), w);
      }
    }
    result = next;
  }
  // What the last run still reports is not of a declaration left out
  for (const d of [...result.errors, ...result.warnings]) {
    reported.delete(keyOf(d));
  }
  result.warnings.push(...reported.values());
  return { first, result };
}

function compileOnce(
  source: string,
  options: Partial<CompileOptions>,
  unused: UnusedPass,
): CompileResult {
  const pipeline = runPipeline(source, options, false, unused);
  attributeLibraryGroupDiagnostics(pipeline.errors, pipeline.libraryOwnership);
  attributeLibraryGroupDiagnostics(
    pipeline.warnings,
    pipeline.libraryOwnership,
  );

  if (pipeline.errors.length > 0 || !pipeline.ast) {
    return {
      success: false,
      cppFiles: [],
      cppCode: "",
      headerCode: "",
      lineMap: new Map(),
      headerLineMap: new Map(),
      errors: pipeline.errors,
      warnings: pipeline.warnings,
      ...(pipeline.libraryOwnership !== undefined
        ? { libraryOwnership: pipeline.libraryOwnership }
        : {}),
    };
  }

  const generated = generateCode(pipeline, pipeline.ast);
  const ilOrigins = pipeline.ilOrigins ?? noOperandOrigins();
  const primaryFile = pipeline.mergedOptions.fileName ?? "main.st";
  if (generated.loweringErrors !== undefined) {
    moveToIlOperands(generated.loweringErrors, ilOrigins, primaryFile);
    respellDiagnostics(generated.loweringErrors, spellingsOf(pipeline.ast));
    attributeLibraryGroupDiagnostics(
      generated.loweringErrors,
      pipeline.libraryOwnership,
    );
    return {
      success: false,
      cppFiles: [],
      cppCode: "",
      headerCode: "",
      lineMap: new Map(),
      headerLineMap: new Map(),
      errors: generated.loweringErrors,
      warnings: pipeline.warnings,
      ...(pipeline.libraryOwnership !== undefined
        ? { libraryOwnership: pipeline.libraryOwnership }
        : {}),
    };
  }
  const { codeResult, pouDisplayNames } = generated;
  if (codeResult.errors.length > 0) {
    const errors: CompileError[] = codeResult.errors.map((err) => ({
      message: withDeclaredNames(err.message, pouDisplayNames),
      line: err.line ?? 0,
      column: err.column ?? 0,
      severity: "error",
      ...(err.file !== undefined ? { file: err.file } : {}),
    }));
    moveToIlOperands(errors, ilOrigins, primaryFile);
    respellDiagnostics(errors, spellingsOf(pipeline.ast));
    attributeLibraryGroupDiagnostics(errors, pipeline.libraryOwnership);
    return {
      success: false,
      cppFiles: [],
      cppCode: "",
      headerCode: "",
      lineMap: new Map(),
      headerLineMap: new Map(),
      errors,
      warnings: pipeline.warnings,
      ...(pipeline.libraryOwnership !== undefined
        ? { libraryOwnership: pipeline.libraryOwnership }
        : {}),
    };
  }

  // Collect codegen warnings, each at its IL operand inside an IL body
  const codegenWarnings: CompileError[] = [];
  for (const warn of codeResult.warnings) {
    const entry: CompileError = {
      message: withDeclaredNames(warn.message, pouDisplayNames),
      line: warn.line ?? 0,
      column: warn.column ?? 0,
      severity: "warning",
    };
    if (warn.file !== undefined) {
      entry.file = warn.file;
    }
    codegenWarnings.push(entry);
  }
  moveToIlOperands(codegenWarnings, ilOrigins, primaryFile);
  pipeline.warnings.push(...codegenWarnings);

  respellDiagnostics(pipeline.warnings, spellingsOf(pipeline.ast));
  attributeLibraryGroupDiagnostics(
    pipeline.warnings,
    pipeline.libraryOwnership,
  );

  const refreshedOwnership = refreshGroupOwnershipAfterCodegen(
    pipeline,
    pipeline.ast,
    codeResult.headerCode,
    codeResult.cppCode,
    codeResult.libraryGlobalsFbInitLibraries,
  );
  if (refreshedOwnership.ownership !== undefined) {
    pipeline.libraryOwnership = refreshedOwnership.ownership;
  }
  if (refreshedOwnership.errors.length > 0) {
    return {
      success: false,
      cppFiles: [],
      cppCode: "",
      headerCode: "",
      lineMap: new Map(),
      headerLineMap: new Map(),
      errors: refreshedOwnership.errors,
      warnings: pipeline.warnings,
      ...(pipeline.libraryOwnership !== undefined
        ? { libraryOwnership: pipeline.libraryOwnership }
        : {}),
    };
  }

  // Emit debugger pointer tables + editor manifest. This is best-effort:
  // if projectModel or symbolTables are missing (malformed input), we still
  // return the primary compile output; the debug artifacts are just omitted.
  let debugTableCpp: string | undefined;
  let debugMap: DebugMapV2 | undefined;
  const ast = pipeline.ast;
  const dbg = withGlobalCppNames(globalCppNamesOf(ast), () =>
    debugTableOf(pipeline, ast, codeResult.retainedLibraryGlobals ?? []),
  );
  if (dbg !== undefined) {
    debugTableCpp = dbg.debugTableCpp;
    debugMap = dbg.debugMap;
    pipeline.warnings.push(
      ...leftOutWarnings(dbg, pipeline, ast, source, pouDisplayNames),
    );
  }

  moveTreeToIl(pipeline);
  return {
    success: true,
    cppFiles: codeResult.cppFiles,
    cppCode: codeResult.cppCode,
    headerCode: codeResult.headerCode,
    ...(codeResult.pouEffects !== undefined
      ? { pouEffects: codeResult.pouEffects }
      : {}),
    ...(codeResult.fbInitBlocks !== undefined
      ? { fbInitBlocks: codeResult.fbInitBlocks }
      : {}),
    ...(codeResult.fbInitCodeReads !== undefined
      ? { fbInitCodeReads: codeResult.fbInitCodeReads }
      : {}),
    ...(codeResult.fbInitGlobals !== undefined
      ? { fbInitGlobals: codeResult.fbInitGlobals }
      : {}),
    ...(codeResult.fbExitTypes !== undefined
      ? { fbExitTypes: codeResult.fbExitTypes }
      : {}),
    ...(pipeline.mergedOptions.lineMapping !== false
      ? {
          lineMap: codeResult.lineMap,
          headerLineMap: codeResult.headerLineMap,
          lineMapsByFile: codeResult.lineMapsByFile,
        }
      : { lineMap: new Map(), headerLineMap: new Map() }),
    errors: pipeline.errors,
    warnings: pipeline.warnings,
    ast: pipeline.ast,
    ...(pipeline.projectModel ? { projectModel: pipeline.projectModel } : {}),
    ...(pipeline.symbolTables ? { symbolTables: pipeline.symbolTables } : {}),
    ...(pipeline.allArchives.length > 0
      ? { resolvedLibraries: pipeline.allArchives }
      : {}),
    ...(pipeline.mergedOptions.cppNamesAsDeclared === true
      ? { usedLibraries: pipeline.mergedOptions.libraries ?? [] }
      : {}),
    ...(pipeline.libraryReexports !== undefined
      ? { libraryReexports: pipeline.libraryReexports }
      : {}),
    ...(pipeline.constantReads !== undefined
      ? { constantReads: pipeline.constantReads }
      : {}),
    ...(pipeline.libraryOwnership !== undefined
      ? { libraryOwnership: pipeline.libraryOwnership }
      : {}),
    ...(debugTableCpp !== undefined ? { debugTableCpp } : {}),
    ...(debugMap !== undefined ? { debugMap } : {}),
  };
}

/** The places of the tree handed out: those of the IL source in an IL body. */
function moveTreeToIl({ ast, ilByFile, mergedOptions }: PipelineResult): void {
  if (ast === undefined || ilByFile === undefined) return;
  movePlacesToIl(ast, ilByFile, mergedOptions.fileName ?? "main.st");
}

/** The debug table of an analysed pipeline; undefined without its tables. */
function debugTableOf(
  {
    projectModel,
    symbolTables,
    stringDefaultLength,
    ...pipeline
  }: PipelineResult,
  ast: CompilationUnit,
  libraryGlobals: RetainedLibraryGlobal[],
  leftOutOnly = false,
): DebugTableResult | undefined {
  if (projectModel === undefined || symbolTables === undefined) {
    return undefined;
  }
  const { md5, fileName, globalConstants } = pipeline.mergedOptions;
  return generateDebugTable(ast, projectModel, symbolTables, {
    md5: md5 ?? "",
    stringDefaultLength,
    primaryFile: fileName ?? "main.st",
    libraryGlobals,
    leftOutOnly,
    ...(globalConstants !== undefined ? { globalConstants } : {}),
  });
}

/**
 * The warnings for what `dbg` leaves out: a RETAIN not followed all the way
 * down, and a variable the debugger and OPC UA do not show. The program still
 * builds, so neither is an error.
 */
function leftOutWarnings(
  dbg: DebugTableResult,
  pipeline: PipelineResult,
  ast: CompilationUnit,
  source: string,
  displayNames: ReadonlyMap<string, string>,
): CompileError[] {
  const warningsOf = (
    items: DebugTableResult["skipped"],
    what: string,
  ): CompileError[] =>
    items.map(({ path, reason, span }) => ({
      message: withDeclaredNames(`${path} ${what}: ${reason}`, displayNames),
      line: span?.startLine ?? 0,
      column: span?.startCol ?? 0,
      severity: "warning",
      ...(span?.file ? { file: span.file } : {}),
    }));
  const found = [
    ...warningsOf(dbg.incomplete, "is retained in part"),
    ...warningsOf(dbg.skipped, "is not debuggable"),
  ];
  annotateErrorsWithPouContext(
    found,
    ast,
    givenSources(source, pipeline.mergedOptions),
  );
  return found;
}

/** The warnings of {@link leftOutWarnings} a build of `pipeline` gives, without generating its code. */
function leftOutOfAnalysis(
  pipeline: PipelineResult,
  ast: CompilationUnit,
  source: string,
): CompileError[] {
  const reachable = collectUsedSymbols(
    ast,
    pipeline.allArchives,
    pipeline.mergedOptions.isTestBuild ?? false,
    pipeline.blockedOverrides,
    pipeline.fbInit,
  );
  const dbg = debugTableOf(
    pipeline,
    ast,
    inDependencyOrder(pipeline.allArchives).flatMap((archive) =>
      retainedGlobalsOf(
        archive,
        reachable.get(archive.manifest.name) ?? new Set(),
      ),
    ),
    true,
  );
  return dbg === undefined
    ? []
    : leftOutWarnings(dbg, pipeline, ast, source, new Map());
}

/**
 * The declared names of the types a library compile emits under another name:
 * its own (`ownCppNames` by declared name) and those of `archives`.
 */
function libraryDeclaredTypeNames(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  ownCppNames: Readonly<Record<string, string>> = {},
): Map<string, string> {
  const names = new Map<string, string>();
  const add = (cppName: string, name: string): void => {
    if (cppName.toUpperCase() !== name.toUpperCase()) {
      names.set(cppName.toUpperCase(), name);
    }
  };
  for (const { manifest: m } of archives) {
    for (const { name, cppName } of [
      ...m.types,
      ...m.functionBlocks,
      ...(m.interfaces ?? []),
    ]) {
      if (cppName !== undefined) add(cppName, name);
    }
  }
  for (const d of [...ast.types, ...ast.functionBlocks, ...ast.interfaces]) {
    const name = libraryDeclaredNameOf(d);
    if (name !== undefined) add(d.name, name);
  }
  for (const [name, cppName] of Object.entries(ownCppNames)) add(cppName, name);
  return names;
}

/** The library of each declaration of a library compile, alone or of a group. */
function declaringLibraryOf(pipeline: PipelineResult): DeclaringLibrary {
  const { mergedOptions, libraryOwnership } = pipeline;
  return (declaration) => {
    const library =
      mergedOptions.libraryName ??
      declaration.libraryOwner ??
      libraryOwnership?.ownerOfFile(declaration.sourceSpan.file);
    if (library === undefined) return undefined;
    const name = libraryDeclaredNameOf(declaration) ?? declaration.name;
    return { library, name };
  };
}

/**
 * Phase 6 on an analysed pipeline: the lowering refusals of analysis-accepted
 * forms, or the generated code with the renamed POUs' declared names.
 * `keepNames` leaves the tree and tables unrenamed (the code is not used).
 */
function generateCode(
  pipeline: PipelineResult,
  ast: CompilationUnit,
  keepNames = false,
):
  | { loweringErrors: CompileError[] }
  | {
      loweringErrors?: undefined;
      codeResult: ReturnType<CodeGenerator["generate"]>;
      pouDisplayNames: Map<string, string>;
    } {
  // UNION, FB_init and alias-variable REFERENCE TO uses analysis accepts but code generation cannot lower yet.
  const unionErrors = [
    ...(pipeline.symbolTables !== undefined
      ? alignSignatureAliases(ast, pipeline.symbolTables)
      : []),
    ...unionCompileErrors(ast, pipeline.symbolTables),
    ...aliasReferenceCompileErrors(ast),
    ...(pipeline.fbInit ? fbInitCompileErrors(ast, pipeline.symbolTables) : []),
  ];
  if (unionErrors.length > 0) return { loweringErrors: unionErrors };

  // An input default that names something is evaluated where it is declared
  const compilingLibrary = pipeline.mergedOptions.emitChunkMarkers === true;
  const defaults = keepNames
    ? undefined
    : lowerInputDefaults(
        ast,
        pipeline.symbolTables,
        compilingLibrary ? declaringLibraryOf(pipeline) : undefined,
      );
  const defaultPous = defaults?.pous ?? new Map<string, string>();
  if (compilingLibrary) {
    for (const { input, pou, sourceSpan: span } of defaults?.left ?? []) {
      pipeline.warnings.push({
        message:
          `The default of input '${input}' of ${pou} reads ${pou.startsWith("METHOD") ? "the block itself or " : ""}another input: ` +
          `a program that uses the library must give '${input}' in each call`,
        line: span.startLine,
        column: span.startCol,
        severity: "warning",
        ...(span.file !== undefined ? { file: span.file } : {}),
      });
    }
  }

  // Phase 6: Generate C++ code
  // POUs and types named like a runtime function are emitted as NAME_, the
  // library ones under the C++ name their archive records.
  const libraryNames = libraryCppNames(pipeline.allArchives);
  const opts = pipeline.mergedOptions;
  let own: ReadonlyMap<string, string> = new Map();
  let globalNames: ReadonlyMap<string, string> = new Map();
  // A declaration whose C++ name a library declaration of another name has takes another.
  const library = libraryDeclaredCppNames(pipeline.allArchives);
  if (opts.ownCppNames !== undefined) {
    own = new Map(Object.entries(opts.ownCppNames));
  } else if (opts.cppNamesAsDeclared !== true && !keepNames) {
    own = ownCppNames(ast, library);
  }
  // A library's globals too: `Sqrt` and `Sqrt_` must not both be `SQRT_`
  if (!keepNames) {
    globalNames = ownGlobalCppNames(
      ast,
      library,
      own,
      libraryGlobalCppNames(pipeline.allArchives),
    );
  }
  const pouDisplayNames = keepNames
    ? new Map<string, string>()
    : renameRuntimeCollidingPous(
        ast,
        pipeline.symbolTables,
        pipeline.projectModel,
        libraryNames,
        own,
      );
  if (opts.cppNamesAsDeclared === true) {
    ast.declaredTypeNames = libraryDeclaredTypeNames(
      ast,
      pipeline.allArchives,
      opts.ownCppNames,
    );
  }
  const emittedArchives = archivesWithCppNames(
    pipeline.allArchives,
    libraryNames,
  );
  // Collect library headers for #include directives
  const libraryHeaders: string[] = [];
  for (const archive of pipeline.allArchives) {
    for (const header of archive.manifest.headers) {
      if (!libraryHeaders.includes(header)) {
        libraryHeaders.push(header);
      }
    }
  }

  // Pass semantic symbol tables to codegen so it can use type info from semantic analysis
  const spellings = spellingsOf(ast);
  const codegen = new CodeGenerator(pipeline.symbolTables, {
    spellings: (upper) => nameSpelling(spellings, upper),
    sourceComments: pipeline.mergedOptions.debug,
    lineDirectives: pipeline.mergedOptions.lineDirectives ?? false,
    headerFileName: pipeline.mergedOptions.headerFileName ?? "generated.hpp",
    cppFileName: pipeline.mergedOptions.cppFileName ?? "generated.cpp",
    fileName: pipeline.mergedOptions.fileName ?? "main.st",
    ...(pipeline.mergedOptions.lineDirectiveFileName
      ? { lineDirectiveFileName: pipeline.mergedOptions.lineDirectiveFileName }
      : {}),
    libraryHeaders,
    pouIncludes: pipeline.mergedOptions.pouIncludes ?? [],
    isTestBuild: pipeline.mergedOptions.isTestBuild ?? false,
    globalConstants: pipeline.mergedOptions.globalConstants ?? {},
    constantSpellings: pipeline.constantSpellings ?? [],
    ...(pipeline.mergedOptions.emitChunkMarkers
      ? { emitChunkMarkers: true }
      : {}),
    ...(pipeline.fbInit ? { fbInit: true } : {}),
    ...(pipeline.fbExit === true ? { fbExit: true } : {}),
    ...(pipeline.stringByteIndex ? { stringByteIndex: true } : {}),
    ...(pipeline.mergedOptions.libraryName !== undefined
      ? { libraryName: pipeline.mergedOptions.libraryName }
      : {}),
    ...(pipeline.mergedOptions.libraryGroup !== undefined
      ? {
          libraryGroupLibraries:
            pipeline.mergedOptions.libraryGroup.libraries.map(
              (library) => library.name,
            ),
        }
      : {}),
    ...(pipeline.mergedOptions.threaded === true ? { threaded: true } : {}),
    // A declaration emitted under another C++ name faults under its own
    ...(opts.ownCppNames !== undefined ||
    pouDisplayNames.size > 0 ||
    defaultPous.size > 0
      ? {
          faultSiteNames: new Map([
            ...defaultPous,
            ...pouDisplayNames,
            ...Object.entries(opts.ownCppNames ?? {}).map(
              ([st, cpp]): [string, string] => [cpp.toUpperCase(), st],
            ),
          ]),
        }
      : {}),
  });
  codegen.setProjectModel(pipeline.projectModel!);

  // Register all library metadata (FB types, field mappings, enum/struct types)
  codegen.registerLibraryArchives(emittedArchives);

  // Function-level tree-shake: figure out which library chunks the
  // user's AST actually reaches (transitively through chunk dep
  // edges), then hand the reachable subset of each archive to the
  // codegen for emission. Test builds bypass the shake — the test
  // harness may reference symbols not present in the source AST.
  const isTestBuild = pipeline.mergedOptions.isTestBuild ?? false;
  const reachableByArchive = collectUsedSymbols(
    ast,
    pipeline.allArchives,
    isTestBuild,
    pipeline.blockedOverrides,
    pipeline.fbInit && pipeline.mergedOptions.emitChunkMarkers !== true,
  );

  // A library's chunks after those of the libraries it depends on
  for (const archive of inDependencyOrder(emittedArchives)) {
    const reachable = reachableByArchive.get(archive.manifest.name);
    if (!reachable || reachable.size === 0) continue;
    codegen.addLibraryChunks(archive, reachable);
  }

  return {
    codeResult: withGlobalCppNames(globalNames, () => codegen.generate(ast)),
    pouDisplayNames,
  };
}

/** The UNION uses compile refuses as not supported yet (see unionLoweringErrors). */
function unionCompileErrors(
  ast: CompilationUnit,
  symbolTables: SymbolTables | undefined,
): CompileError[] {
  const errors: CompileError[] = [];
  unionLoweringErrors(
    ast,
    (upper) => symbolTables?.lookupType(upper)?.declaration?.definition,
    (message, span) =>
      errors.push({
        message,
        line: span.startLine,
        column: span.startCol,
        severity: "error",
        ...(span.file !== undefined ? { file: span.file } : {}),
      }),
  );
  return errors;
}

/** REFERENCE TO bindings to alias-typed variables, refused by compile (see aliasReferenceBinding). */
function aliasReferenceCompileErrors(ast: CompilationUnit): CompileError[] {
  const errors: CompileError[] = [];
  walkAST(ast, (node) => {
    if (node.kind !== "VariableExpression") return;
    const message = (node as VariableExpression).aliasReferenceBinding;
    if (message === undefined) return;
    const span = node.sourceSpan;
    errors.push({
      message,
      line: span.startLine,
      column: span.startCol,
      severity: "error",
      ...(span.file !== undefined ? { file: span.file } : {}),
    });
  });
  return errors;
}

/** The FB_init uses compile refuses as not supported yet (see fbInitLoweringErrors). */
function fbInitCompileErrors(
  ast: CompilationUnit,
  symbolTables: SymbolTables | undefined,
): CompileError[] {
  const errors: CompileError[] = [];
  fbInitLoweringErrors(
    ast,
    symbolTableFbInitLookup(symbolTables),
    (message, span) =>
      errors.push({
        message,
        line: span.startLine,
        column: span.startCol,
        severity: "error",
        ...(span.file !== undefined ? { file: span.file } : {}),
      }),
  );
  return errors;
}

/**
 * Analyze ST source code without code generation.
 * Unlike compile(), returns partial results (AST, symbol tables, project model)
 * even when errors are present, making it suitable for IDE/LSP integration.
 *
 * @param source - The ST source code to analyze
 * @param options - Compilation options (codegen options are ignored)
 * @returns Analysis result with AST, symbol tables, and diagnostics
 */
export function analyze(
  source: string,
  options: Partial<CompileOptions> = {},
): AnalysisResult {
  const { first, result } = withoutUnused(options, (unused) =>
    analyzeOnce(source, options, unused),
  );
  // Editors look names up in the declarations left out too
  return { ...first, errors: result.errors, warnings: result.warnings };
}

function analyzeOnce(
  source: string,
  options: Partial<CompileOptions>,
  unused: UnusedPass,
): AnalysisResult {
  const pipeline = runPipeline(source, options, true, unused);
  attributeLibraryGroupDiagnostics(pipeline.errors, pipeline.libraryOwnership);
  attributeLibraryGroupDiagnostics(
    pipeline.warnings,
    pipeline.libraryOwnership,
  );
  // Code generation finds a shared global's in-out or address use; run it
  // when tasks may race, so the analysis gives the warnings the build would.
  if (
    pipeline.errors.length === 0 &&
    pipeline.ast !== undefined &&
    tasksMayRace(pipeline.projectModel, options.threaded === true) &&
    mayBindSharedGlobal(pipeline.ast)
  ) {
    let racy: CompileError[] = [];
    try {
      // On this pipeline's tree: no second parse and analysis, no renaming
      const generated = generateCode(pipeline, pipeline.ast, true);
      if (generated.loweringErrors === undefined) {
        racy = generated.codeResult.warnings
          .filter((w) => isSharedGlobalRaceWarning(w.message))
          .map((w) => ({
            message: w.message,
            line: w.line ?? 0,
            column: w.column ?? 0,
            severity: "warning" as const,
            ...(w.file !== undefined ? { file: w.file } : {}),
          }));
      }
    } catch {
      // Code generation failing adds nothing the analysis can report
    }
    moveToIlOperands(
      racy,
      pipeline.ilOrigins ?? noOperandOrigins(),
      pipeline.mergedOptions.fileName ?? "main.st",
    );
    annotateErrorsWithPouContext(
      racy,
      pipeline.ast,
      givenSources(source, pipeline.mergedOptions),
    );
    respellDiagnostics(racy, spellingsOf(pipeline.ast));
    attributeLibraryGroupDiagnostics(racy, pipeline.libraryOwnership);
    pipeline.warnings.push(...racy);
  }
  if (pipeline.errors.length === 0 && pipeline.ast !== undefined) {
    try {
      pipeline.warnings.push(
        ...leftOutOfAnalysis(pipeline, pipeline.ast, source),
      );
    } catch {
      // A debug table that cannot be made adds nothing the analysis can report
    }
  }

  moveTreeToIl(pipeline);
  return {
    ...(pipeline.ast ? { ast: pipeline.ast } : {}),
    ...(pipeline.symbolTables ? { symbolTables: pipeline.symbolTables } : {}),
    ...(pipeline.projectModel ? { projectModel: pipeline.projectModel } : {}),
    errors: pipeline.errors,
    warnings: pipeline.warnings,
    stdFunctionRegistry: new StdFunctionRegistry(),
  };
}

/**
 * Parse ST source code and return the AST without code generation.
 * Useful for syntax checking and IDE integration.
 *
 * Takes ST as the default dialect parses it: an IL body is a syntax error, and
 * so are the directives of conditional pragmas. `analyze()` takes both.
 *
 * @param source - The ST source code to parse
 * @returns The parsed AST or parse errors
 */
export function parse(source: string): {
  ast?: CompilationUnit;
  errors: CompileError[];
} {
  const errors: CompileError[] = [];

  // Parse ST source to CST
  const parseResult = parseSource(source);
  if (parseResult.errors.length > 0) {
    errors.push(
      ...addPragmaHint(
        toCompileErrors(parseResult.errors, undefined, source),
        conditionalPragmaHint(resolveDialect({})),
      ),
    );
    return { errors };
  }

  // Build AST from CST
  if (!parseResult.cst) {
    errors.push({
      message: "Parse failed: no CST produced",
      line: 0,
      column: 0,
      severity: "error",
    });
    return { errors };
  }
  try {
    const ast = buildAST(parseResult.cst);
    recordSourceTokens(
      ast,
      new Map([[ast.sourceSpan.file, parseResult.tokens]]),
    );
    return { ast, errors };
  } catch (e) {
    errors.push({
      message: `AST building failed: ${e instanceof Error ? e.message : String(e)}`,
      line: 0,
      column: 0,
      severity: "error",
    });
    return { errors };
  }
}

/**
 * Resolve the conditional pragmas of one ST source as if the dialect had the
 * feature `conditional_pragmas`: directives and inactive branches are blanked
 * line-preservingly. For tools that show or search sources compiled with
 * defines (for example a library's persisted sources).
 *
 * @param source - The ST source text
 * @param pragmaDefines - Define names and values (`''` for a bare name)
 * @returns The blanked text and positioned errors
 */
export function resolveConditionalPragmas(
  source: string,
  pragmaDefines?: Record<string, string>,
): { text: string; errors: CompileError[] } {
  validatePragmaDefines(pragmaDefines);
  const defines = new Map(Object.entries(pragmaDefines ?? {}));
  const result = applyConditionalPragmas(source, defines, tokenize);
  return {
    text: result.text,
    errors: toCompileErrors(result.errors, undefined, source),
  };
}

export {
  isPragmaDefineName,
  validatePragmaDefines,
} from "./frontend/conditional-pragmas.js";

/**
 * Get the version of the STruC++ compiler.
 *
 * Three sources, in priority order:
 *   1. STRUCPP_VERSION — esbuild --define constant set by
 *      scripts/bundle.mjs for the standalone binary build.
 *   2. STRUCPP_VERSION_BUILD — value baked into src/version-build.ts
 *      by scripts/rebuild-libs.mjs before tsc runs; ships in the
 *      npm tarball and survives downstream bundling (webpack, asar).
 *   3. Runtime read of package.json — last-resort fallback for
 *      unbundled dev environments. Fails inside re-bundled consumers
 *      because import.meta.url no longer points at the strucpp
 *      module directory; kept only so a hand-built dist/ without
 *      version-build.ts still reports something.
 */
declare const STRUCPP_VERSION: string | undefined;

import { STRUCPP_VERSION_BUILD } from "./version-build.js";

export function getVersion(): string {
  if (typeof STRUCPP_VERSION !== "undefined") {
    return STRUCPP_VERSION;
  }
  if (STRUCPP_VERSION_BUILD) {
    return STRUCPP_VERSION_BUILD;
  }
  return "0.0.0";
}

// Re-export types
export type {
  CompileOptions,
  CompileResult,
  CompileError,
  AnalysisResult,
} from "./types.js";
export type {
  SourceSpan,
  LineMapEntry,
  SourceLineMaps,
  Severity,
} from "./types.js";

// Re-export diagnostic formatting helpers
export {
  buildSourceMap,
  formatDiagnostic,
  formatDiagnostics,
} from "./diagnostic-formatter.js";
export type { DiagnosticSource } from "./diagnostic-formatter.js";

// Re-export AST types for LSP integration
export type {
  ASTNode,
  TypedNode,
  CompilationUnit,
  ProgramDeclaration,
  FunctionDeclaration,
  FunctionBlockDeclaration,
  InterfaceDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  TypeDeclaration,
  VarDeclaration,
  VarBlock,
  VarBlockType,
  Statement,
  Expression,
  VariableExpression,
  FunctionCallExpression,
  MethodCallExpression,
  LiteralExpression,
  TypeReference,
  IECType,
  ElementaryType,
  ArrayType,
  StructType,
  EnumType,
  ReferenceType,
  FunctionBlockType,
  AccessStep,
  StructDefinition,
  EnumDefinition,
  EnumMember,
} from "./frontend/ast.js";

// Re-export symbol table types
export { SymbolTables, Scope } from "./semantic/symbol-table.js";
export type {
  AnySymbol,
  VariableSymbol,
  ConstantSymbol,
  FunctionSymbol,
  FunctionBlockSymbol,
  ProgramSymbol,
  TypeSymbol,
  EnumValueSymbol,
  SymbolKind,
} from "./semantic/symbol-table.js";

// Re-export standard function registry
export { StdFunctionRegistry } from "./semantic/std-function-registry.js";
export type {
  StdFunctionDescriptor,
  StdFunctionParam,
  TypeConstraint,
} from "./semantic/std-function-registry.js";

// Re-export type utilities
export { isInputDefaultFunction } from "./semantic/lower-input-defaults.js";
export {
  typeName,
  resolveFieldType,
  resolveArrayElementType,
  ELEMENTARY_TYPES,
  TYPE_CATEGORIES,
  matchesConstraint,
  isAssignable,
  isImplicitlyConvertible,
  getCommonType,
} from "./semantic/type-utils.js";
export { isElementaryType } from "./semantic/type-registry.js";

// Canonical IEC base-type registry — same data published as
// libs/iec-types.json. Downstream tooling that prefers a typed
// import over the JSON artefact can pull these directly.
export {
  IEC_BASE_TYPES,
  lookupBaseType,
  isBaseTypeName,
} from "./semantic/iec-types-data.js";
export type {
  IECTypeMetadata,
  IECWireFormat,
} from "./semantic/iec-types-data.js";

// Re-export project model
export type { ProjectModel } from "./project-model.js";

// Re-export AST utilities
export {
  walkAST,
  findNodeAtPosition,
  findInnermostExpression,
  collectReferences,
  findEnclosingPOU,
} from "./ast-utils.js";
export type { EnclosingScope } from "./ast-utils.js";
export type { NameReference, NameRole } from "./source-names.js";

// Re-export dialect profiles
export {
  FEATURES,
  KNOWN_FEATURES,
  DEFAULT_FEATURES,
  IEC_PROFILE,
  DEFAULT_PROFILE,
  DialectError,
  resolveDialect,
  profilesWithFeature,
} from "./dialect.js";
export type {
  FeatureId,
  FeatureDef,
  DialectProfile,
  DialectRequest,
  ResolvedDialect,
  DialectIO,
} from "./dialect.js";

// Conditional pragmas (feature conditional_pragmas)
export {
  applyConditionalPragmas,
  sourcePrepFor,
} from "./frontend/conditional-pragmas.js";
export type {
  PragmaDirectiveError,
  ConditionalPragmaResult,
  SourcePrep,
} from "./frontend/conditional-pragmas.js";

// Re-export library system
export { wordsInText } from "./semantic/unused-declarations.js";
export {
  checkLibraries,
  compileLibrary,
  compileLibraries,
  compileStlib,
} from "./library/library-compiler.js";
export { compileLibraryGroup } from "./library/library-group-compiler.js";
export type {
  CompileLibrariesOptions,
  CompileLibrariesResult,
} from "./library/library-compiler.js";
export type { LibraryGroupCompileResult } from "./library/library-group-compiler.js";
export {
  libraryGroupCompileMetadata,
  parseLibraryGroupManifest,
  validateLibraryGroupManifest,
  validateLibraryGroupSources,
} from "./library/library-group.js";
export {
  assignLibraryGroupOwnership,
  attributeLibraryGroupDiagnostics,
  collectLibraryChunkOwnership,
  LibraryOwnershipIndex,
  libraryGroupDuplicateExportErrors,
} from "./library/library-ownership.js";
export type {
  LibraryGroupCompileMetadata,
  LibraryGroupLibrary,
  LibraryGroupManifest,
  LibraryGroupSourceFile,
  LibraryGroupSourceOwner,
} from "./library/library-group.js";
export type {
  LibraryChunkKind,
  LibraryChunkOwnership,
  LibraryDeclarationOwner,
  LibraryGroupOwnership,
  LibraryTopLevelKind,
} from "./library/library-ownership.js";
export {
  loadLibraryManifest,
  loadStlibArchive,
  loadStlibFromBuffer,
  loadStlibFromString,
  registerLibrarySymbols,
  LibraryManifestError,
} from "./library/library-loader.js";
export { getBuiltinStdlibManifest } from "./library/builtin-stdlib.js";
export { extractNamespaceBody } from "./library/library-utils.js";
export type {
  LibraryManifest,
  LibraryCompileError,
  LibraryCompileResult,
  StlibArchive,
  StlibCompileResult,
  LibraryFunctionEntry,
  LibraryFBEntry,
  LibraryTypeEntry,
} from "./library/library-manifest.js";

// Re-export CODESYS import
export {
  detectFormat,
  importCodesysLibraryFromBytes,
} from "./library/codesys-import/index.js";
export type {
  CodesysFormat,
  CodesysImportResult,
} from "./library/codesys-import/index.js";

// REPL main generator (for build command)
export { generateReplMain } from "./backend/repl-main-gen.js";
export type { ReplMainGenOptions } from "./backend/repl-main-gen.js";

// Pure C++ flag parsers (Node-only build helpers live in `strucpp/node`).
export { extractIncludePaths, splitCxxFlags } from "./cxx-flags.js";

// Test framework
export { parseTestFile } from "./testing/test-parser.js";
export type { TestFileParseOptions } from "./testing/test-parser.js";
export { analyzeTestFile } from "./semantic/analyzer.js";
export { decodeStringLiteral } from "./literal-utils.js";
export {
  generateTestMain,
  buildPOUInfoFromAST,
  TestMainCodegenError,
} from "./backend/test-main-gen.js";
export type { TestMainGenOptions, POUInfo } from "./backend/test-main-gen.js";
export type {
  TestFile,
  TestCase,
  SetupBlock,
  TeardownBlock,
  AssertType,
  AssertCall,
  TestStatement,
} from "./testing/test-model.js";
