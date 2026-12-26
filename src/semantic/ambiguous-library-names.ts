// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A bare name two loaded libraries declare: it resolves to the first loaded
 * library's declaration, and a warning says so once per name per POU (per
 * TEST, SETUP or TEARDOWN of a test file), naming every declaring library.
 * A qualified `NS.X` (feature library_namespaces) chooses one and does not
 * warn. Read before the namespace lowering, which makes `NS.X` bare, and
 * from the archives as analysis sees them: a bundled declaration a user
 * library replaces and a yielded Table 36 FUNCTION are gone. The standard
 * functions' library is left out: its FUNCTIONs overload. With the feature
 * off, two non-bundled libraries declaring one name are already an error
 * (override-library.ts `duplicateLibraryNames`), so only the rest warn.
 * See docs/DIALECTS.md "Library namespaces".
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionCallExpression,
  FunctionDeclaration,
  TestFile,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import type { CompileError } from "../types.js";
import { clashRenameRefusal } from "../library/clash-renames.js";
import {
  librarySpelling,
  withLibraryOverrides,
} from "../library/override-library.js";
import { withYieldedFunctions } from "../library/yield-library.js";
import {
  libraryStNamespace,
  type SiblingLibraryNamespace,
} from "./library-namespaces.js";
import { isStandardFunctionName } from "../library/library-merged-declarations.js";
import { fitsDeclaredFunction } from "./library-overload.js";
import { spellingsOf } from "./declared-spellings.js";
import type { NameLocator } from "./iec3-rules.js";
import {
  collectTestFileUses,
  collectUses,
  declaredNames,
  namespaceNames,
  ownedBy,
  testFileDeclaredNames,
  UseCollector,
  type NameRule,
} from "./library-name-uses.js";

/** One library declaring an ambiguous name. */
interface Declarer {
  /** The library's name. */
  library: string;
  /** Its ST namespace as the library records it. */
  namespace: string;
  /** `namespace.X` reaches this declaration (the feature on). */
  qualifiable: boolean;
}

/** A name more than one library declares. */
export interface AmbiguousName {
  /** As the first library spells it. */
  name: string;
  /** The declaring libraries, in load order: the first is the one used. */
  declarers: readonly Declarer[];
  /** A call the first's FUNCTION does not fit: it calls the standard one. */
  callsStandard?: true;
}

/** Each upper-cased ambiguous name → how it is declared. */
export type AmbiguousLibraryNames = ReadonlyMap<string, AmbiguousName>;

export interface AmbiguousNameOptions {
  /** The feature library_namespaces is on. */
  namespaces: boolean;
  /** Sibling libraries of a multi-library group compile: their qualifiers are known. */
  siblings?: readonly SiblingLibraryNamespace[];
}

/** True when `archive` records a distinct emitted C++ name for its declaration `upper`. */
function archiveHasCppName(archive: StlibArchive, upper: string): boolean {
  const m = archive.manifest;
  return [
    ...m.functions,
    ...m.functionBlocks,
    ...m.types,
    ...(m.interfaces ?? []),
    ...(m.globals ?? []),
  ].some(
    (d) =>
      d.name.toUpperCase() === upper &&
      d.cppName !== undefined &&
      d.cppName.toUpperCase() !== upper,
  );
}

/**
 * The names more than one library declares, as analysis sees them (bundled
 * replacements and yields applied), in `archives`' load order. With the
 * feature off, a name two non-bundled libraries declare is left out: it is
 * refused on its own.
 */
export function ambiguousLibraryNames(
  archives: readonly StlibArchive[],
  options: AmbiguousNameOptions,
): AmbiguousLibraryNames {
  const effective = withLibraryOverrides(
    withYieldedFunctions(archives),
  ).archives;
  const byName = new Map<
    string,
    Array<Declarer & { builtin: boolean; archive: StlibArchive }>
  >();
  for (const archive of effective) {
    const m = archive.manifest;
    if (m.name === STD_FUNCTIONS_LIBRARY) continue;
    for (const d of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
      ...(m.globals ?? []),
    ]) {
      // An INTERNAL one is no choice (internal-library-names.ts)
      if ("internal" in d && d.internal === true) continue;
      const upper = d.name.toUpperCase();
      const list = byName.get(upper) ?? [];
      if (list.some((e) => e.library === m.name)) continue;
      const first = list.length === 0;
      list.push({
        library: m.name,
        namespace: libraryStNamespace(archive),
        builtin: m.isBuiltin,
        archive,
        // Past the first: renamed beside it (clash-renames.ts), or its archive
        // already records a cppName of its own
        qualifiable:
          options.namespaces &&
          (first ||
            archiveHasCppName(archive, upper) ||
            clashRenameRefusal(archive, upper, effective) === undefined),
      });
      byName.set(upper, list);
    }
  }
  const result = new Map<string, AmbiguousName>();
  for (const [upper, list] of byName) {
    if (list.length < 2) continue;
    if (!options.namespaces && list.filter((e) => !e.builtin).length > 1) {
      continue;
    }
    result.set(upper, {
      name: librarySpelling(list[0]!.archive, upper),
      declarers: list.map(({ library, namespace, qualifiable }) => ({
        library,
        namespace,
        qualifiable,
      })),
    });
  }
  return result;
}

/** The warning for a bare use of `ambiguous`. */
export function ambiguousNameWarning(ambiguous: AmbiguousName): string {
  const { name, declarers } = ambiguous;
  const libs = declarers.map((d) => `'${d.library}'`);
  const listed =
    libs.length === 2
      ? libs.join(" and ")
      : `${libs.slice(0, -1).join(", ")} and ${libs[libs.length - 1]!}`;
  const qualified = declarers
    .filter((d) => d.qualifiable)
    .map((d) => `${d.namespace}.${name}`);
  const hint =
    qualified.length > 1
      ? `. Write ${qualified.slice(0, -1).join(", ")} or ${qualified[qualified.length - 1]!} to choose one`
      : qualified.length === 1
        ? `. Write ${qualified[0]!} to name it explicitly`
        : "";
  return (
    `'${name}' is ambiguous: the libraries ${listed} declare it, and the bare name ` +
    (ambiguous.callsStandard === true
      ? "calls the standard function, as the arguments do not fit the first loaded"
      : `takes the declaration of '${declarers[0]!.library}', the first loaded`) +
    hint
  );
}

/** Warns of each bare use of one of `ambiguous`. */
function warningsFor(ambiguous: AmbiguousLibraryNames): NameRule {
  return {
    bare: (upper) => {
      const name = ambiguous.get(upper);
      return name && ambiguousNameWarning(name);
    },
  };
}

/**
 * The warnings for the bare names in `ast` that more than one of `archives`
 * declares. Call before the namespace lowering, with the archives as loaded.
 * `locate` places a warning at a type or base name whose span starts before it.
 */
export function ambiguousBareNameWarnings(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  options: AmbiguousNameOptions,
  locate?: NameLocator,
): CompileError[] {
  if (archives.length < 2) return [];
  const ambiguous = ambiguousLibraryNames(archives, options);
  if (ambiguous.size === 0) return [];
  const namespaces = namespaceNames(archives);
  const siblingNamespaces = new Set<string>();
  for (const sibling of options.siblings ?? []) {
    const ns = sibling.stNamespace.toUpperCase();
    siblingNamespaces.add(ns);
    const names = namespaces.get(ns) ?? new Set<string>();
    for (const name of sibling.names) names.add(name);
    namespaces.set(ns, names);
  }
  const c = new UseCollector(
    warningsFor(ambiguous),
    namespaces,
    declaredNames(ast),
    locate,
    siblingNamespaces,
  );
  collectUses(c, ast, ast, archives);
  return c.warnings;
}

/**
 * The same warnings inside a multi-library group: a bare name a library does
 * not declare but two of its siblings do. `standsFor` gives the library whose
 * declaration a sibling's is: identical copies are one and do not warn.
 */
export function siblingBareNameWarnings(
  ast: CompilationUnit,
  siblings: readonly SiblingLibraryNamespace[],
  ownerOf: (node: ASTNode) => string | undefined,
  standsFor: (upper: string, library: string) => string,
  archives: readonly StlibArchive[],
  locate?: NameLocator,
  elsewhere: (upper: string) => boolean = () => false,
): CompileError[] {
  const internal = new Set(
    [...ast.functions, ...ast.functionBlocks, ...ast.interfaces, ...ast.types]
      .filter((d) => d.access?.specifier === "INTERNAL")
      .map((d) => `${ownerOf(d)} ${d.name.toUpperCase()}`),
  );
  const declarers = new Map<string, SiblingLibraryNamespace[]>();
  const namespaces = new Map<string, ReadonlySet<string>>();
  for (const sibling of siblings) {
    namespaces.set(sibling.stNamespace.toUpperCase(), sibling.names);
    for (const upper of sibling.names) {
      if (internal.has(`${sibling.name.toUpperCase()} ${upper}`)) continue;
      const list = declarers.get(upper) ?? [];
      list.push(sibling);
      declarers.set(upper, list);
    }
  }
  const ambiguous = new Map<string, AmbiguousName>();
  for (const [upper, list] of declarers) {
    const distinct = new Set(
      list.map((s) => standsFor(upper, s.name).toUpperCase()),
    );
    if (distinct.size < 2 || elsewhere(upper)) continue;
    ambiguous.set(upper, {
      name: spellingsOf(ast)?.spellings().get(upper) ?? upper,
      declarers: list.map((s) => ({
        library: s.name,
        namespace: s.stNamespace,
        qualifiable: true,
      })),
    });
  }
  if (ambiguous.size === 0) return [];
  // Upper-cased `library name` of what a call may mean: no type or block
  const functions = new Map<string, FunctionDeclaration>();
  for (const fn of ast.functions) {
    functions.set(`${ownerOf(fn)} ${fn.name.toUpperCase()}`, fn);
  }
  const globals = new Set(
    ast.globalVarBlocks.flatMap((b) =>
      b.declarations.flatMap((d) =>
        d.names.map((n) => `${ownerOf(b)} ${n.toUpperCase()}`),
      ),
    ),
  );
  /** `name` as `call` may mean it; undefined where only one is meant, or a standard FUNCTION. */
  const asCalled = (
    upper: string,
    name: AmbiguousName,
    call: FunctionCallExpression,
  ): AmbiguousName | undefined => {
    const keyOf = (d: Declarer): string =>
      `${d.library.toUpperCase()} ${upper}`;
    const meant = name.declarers.filter(
      (d) => functions.has(keyOf(d)) || globals.has(keyOf(d)),
    );
    const [first] = meant;
    if (
      first === undefined ||
      new Set(meant.map((d) => standsFor(upper, d.library).toUpperCase()))
        .size < 2
    ) {
      return undefined;
    }
    const isFitting = (d: Declarer): boolean => {
      const fn = functions.get(keyOf(d));
      return fn === undefined || fitsDeclaredFunction(call, fn);
    };
    if (!isStandardFunctionName(upper) || isFitting(first)) {
      return { ...name, declarers: meant };
    }
    return meant.some(isFitting)
      ? { ...name, declarers: meant, callsStandard: true }
      : undefined;
  };
  const rule: NameRule = {
    bare: (upper, _position, call) => {
      const name = ambiguous.get(upper);
      const used =
        name && call !== undefined && !call.functionName.includes(".")
          ? asCalled(upper, name, call)
          : name;
      return used && ambiguousNameWarning(used);
    },
  };
  const warnings: CompileError[] = [];
  for (const sibling of siblings) {
    const view = ownedBy(ast, sibling.name.toUpperCase(), ownerOf);
    const c = new UseCollector(
      rule,
      namespaces,
      declaredNames(view),
      locate,
      new Set(namespaces.keys()),
    );
    collectUses(c, view, ast, archives);
    warnings.push(...c.warnings);
  }
  return warnings;
}

/**
 * The same warnings for a `--test` file: one scope per SETUP, TEARDOWN and
 * TEST. `sourceAst` is the compiled program's, whose declarations win.
 */
export function testFileAmbiguousNameWarnings(
  testFile: TestFile,
  archives: readonly StlibArchive[],
  sourceAst: CompilationUnit | undefined,
  options: AmbiguousNameOptions,
  locate?: NameLocator,
): CompileError[] {
  if (archives.length < 2) return [];
  const ambiguous = ambiguousLibraryNames(archives, options);
  if (ambiguous.size === 0) return [];
  const declared = testFileDeclaredNames(testFile, sourceAst);
  const c = new UseCollector(
    warningsFor(ambiguous),
    namespaceNames(archives),
    declared,
    locate,
  );
  collectTestFileUses(c, testFile);
  return c.warnings;
}
