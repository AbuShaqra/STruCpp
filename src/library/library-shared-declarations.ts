// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Shared top-level declarations in a multi-library group compile: a name
 * exported by more than one member library is emitted under a library-scoped
 * C++ name (`NAME__STNS`), while each archive's manifest keeps the ST name
 * and records the emitted name as `cppName`.
 */

import { declarationsRenamed } from "../frontend/declaration-index.js";
import { replaceStretches } from "../frontend/source-scanner.js";
import type {
  ASTNode,
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionDeclaration,
  LiteralExpression,
  ProgramDeclaration,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
  FunctionCallExpression,
  MethodCallExpression,
  ForStatement,
  InterfaceDeclaration,
  ActionDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
} from "../frontend/ast.js";
import { getChildren } from "../ast-utils.js";
import type { SourceSpan } from "../types.js";
import {
  groupOwnerOf,
  type MergedDeclarations,
  isStandardFunctionName,
} from "./library-merged-declarations.js";
import { fitsDeclaredFunction } from "../semantic/library-overload.js";
import type {
  LibraryGroupCompileMetadata,
  LibraryGroupLibrary,
} from "./library-group.js";
import type {
  LibraryDeclarationOwner,
  LibraryGroupOwnership,
  LibraryTopLevelKind,
} from "./library-ownership.js";
import type {
  LibraryFBEntry,
  LibraryManifest,
  StlibArchive,
} from "./library-manifest.js";
import { clashRenamedName } from "./clash-renames.js";
import { listQualifiedName } from "../semantic/global-lists.js";
import {
  MemberLookup,
  type MemberNames,
} from "../semantic/library-member-names.js";
import {
  elementaryTypeOfGlobal,
  libraryTypeLookup,
  libraryStNamespace,
} from "../semantic/library-namespaces.js";
import {
  assignLibraryGroupOwnership,
  LibraryOwnershipIndex,
} from "./library-ownership.js";

/** One duplicated declaration renamed for the shared group compile. */
export interface SharedDeclarationRename {
  library: string;
  /** Declared ST name. */
  name: string;
  /** Emitted C++ name. */
  emittedName: string;
  kinds: ReadonlySet<LibraryTopLevelKind>;
  /** The library whose identical declaration stands for this one, which is not emitted. */
  mergedInto?: string;
}

interface NamePlan {
  types?: SharedDeclarationRename;
  globals?: SharedDeclarationRename;
  functions?: SharedDeclarationRename;
  /** The library's global variable list of the name. */
  lists?: SharedDeclarationRename;
}

/** Computed shared-name plan for one group compile. */
export interface SharedDeclarationPlan {
  /** Upper-cased library name -> upper-cased declared name -> entry. */
  byLibrary: ReadonlyMap<string, ReadonlyMap<string, NamePlan>>;
  /** As {@link byLibrary}, the names a library does not declare but may use bare: the first declaring library's. */
  borrowed: ReadonlyMap<string, ReadonlyMap<string, NamePlan>>;
  /** Upper-cased emitted name -> declaring library, its ST namespace and declared name. */
  byEmitted: ReadonlyMap<
    string,
    { library: string; stNamespace: string; name: string }
  >;
  renames: readonly SharedDeclarationRename[];
}

const EXPORT_KINDS: ReadonlySet<LibraryTopLevelKind> = new Set([
  "function",
  "functionBlock",
  "interface",
  "type",
  "global",
]);

const TYPE_KINDS: ReadonlySet<LibraryTopLevelKind> = new Set([
  "type",
  "interface",
  "functionBlock",
]);

const declaredNameByNode = new WeakMap<ASTNode, string>();
const declaredNamesByVar = new WeakMap<VarDeclaration, readonly string[]>();
const declaredListByBlock = new WeakMap<VarBlock, string>();

/** The global variable list of a block as declared, when a group compile renamed it. */
export function libraryDeclaredListOf(block: VarBlock): string | undefined {
  return declaredListByBlock.get(block);
}

/** The declared ST name of a top-level node renamed for a shared group compile. */
export function libraryDeclaredNameOf(node: ASTNode): string | undefined {
  return declaredNameByNode.get(node);
}

/** The declared ST names of a global VarDeclaration renamed for a shared group compile. */
export function libraryDeclaredNamesOf(
  decl: VarDeclaration,
): readonly string[] | undefined {
  return declaredNamesByVar.get(decl);
}

/** A C++-safe upper-case namespace segment for an ST namespace. */
function namespaceSegment(library: LibraryGroupLibrary): string {
  let text = (library.stNamespace ?? library.name)
    .replace(/[^A-Za-z0-9_]/g, "_")
    .toUpperCase();
  if (text === "" || /^[0-9]/.test(text)) text = `_${text}`;
  return text;
}

/** Whether a bare name reaches a loaded archive before a sibling or, as a list's, a standard function. */
export type NamedElsewhere = (
  upper: string,
  /** "call": only what a call may mean, no type or block. */
  kind: "function" | "other" | "call",
) => boolean;

/**
 * `ownership` with the names loaded `archives` declare that a member declares
 * too, so that the member's is planned a name of its own. The bundled
 * libraries are left out: a member's block of such a name replaces theirs,
 * and a FUNCTION named like a standard one is renamed when it is emitted.
 */
export function besideLoadedLibraries(
  ownership: LibraryGroupOwnership,
  archives: readonly StlibArchive[],
): LibraryGroupOwnership {
  const own = new Set(ownership.declarations.map((d) => d.name.toUpperCase()));
  const theirs = archives.flatMap(({ manifest }) =>
    manifest.isBuiltin
      ? []
      : [...manifestNames(manifest)]
          .filter((upper) => own.has(upper))
          .map((name) => foreignDeclaration(name, manifest.name)),
  );
  return theirs.length === 0
    ? ownership
    : new LibraryOwnershipIndex(ownership.libraries, ownership.sourceOwners, [
        ...ownership.declarations,
        ...theirs,
      ]);
}

/** A loaded library's declaration as an entry of an ownership index. */
function foreignDeclaration(
  name: string,
  library: string,
): LibraryDeclarationOwner {
  return { kind: "type", name, library, line: 0, column: 0 };
}

/** Plan library-scoped names for names more than one member exports. */
export function planSharedDeclarationNames(
  ownership: LibraryGroupOwnership,
  metadata: LibraryGroupCompileMetadata,
  merged: MergedDeclarations = new Map(),
  elsewhere: NamedElsewhere = () => false,
  /** Names to give a C++ name of their own although one library declares them, by upper-cased library. */
  hidden: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
  /** Of these, the names a bare use in another library does not mean. */
  notBorrowed: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): SharedDeclarationPlan {
  const canonical = new Map<string, LibraryGroupLibrary>();
  for (const library of metadata.libraries) {
    canonical.set(library.name.toUpperCase(), library);
  }
  const declarationsByUpper = new Map<string, LibraryDeclarationOwner[]>();
  const taken = new Set<string>();
  /** Upper-cased list name -> the libraries that have one. */
  const listOwners = new Map<string, Set<string>>();
  const otherNames = new Set<string>();
  for (const declaration of ownership.declarations) {
    taken.add(declaration.name.toUpperCase());
    if (declaration.kind === "globalList") {
      const upper = declaration.name.toUpperCase();
      const owners = listOwners.get(upper) ?? new Set<string>();
      owners.add(declaration.library.toUpperCase());
      listOwners.set(upper, owners);
    } else if (declaration.kind !== "global") {
      otherNames.add(declaration.name.toUpperCase());
    }
    if (!EXPORT_KINDS.has(declaration.kind)) continue;
    const upper = declaration.name.toUpperCase();
    const list = declarationsByUpper.get(upper) ?? [];
    list.push(declaration);
    declarationsByUpper.set(upper, list);
  }

  const byLibrary = new Map<string, Map<string, NamePlan>>();
  const byEmitted = new Map<
    string,
    { library: string; stNamespace: string; name: string }
  >();
  const renames: SharedDeclarationRename[] = [];
  for (const library of metadata.libraries) {
    const libUpper = library.name.toUpperCase();
    const segment = namespaceSegment(library);
    const libraryDeclarations = new Map<
      string,
      { name: string; kinds: Set<LibraryTopLevelKind> }
    >();
    for (const declaration of ownership.declarations) {
      if (declaration.library.toUpperCase() !== libUpper) continue;
      if (!EXPORT_KINDS.has(declaration.kind)) continue;
      const upper = declaration.name.toUpperCase();
      const entry = libraryDeclarations.get(upper) ?? {
        name: declaration.name,
        kinds: new Set<LibraryTopLevelKind>(),
      };
      entry.kinds.add(declaration.kind);
      libraryDeclarations.set(upper, entry);
    }
    const allocate = (base: string): string => {
      let emitted = base;
      while (taken.has(emitted)) emitted += "_";
      taken.add(emitted);
      return emitted;
    };
    const names = new Map<string, NamePlan>();
    for (const [upper, declaration] of libraryDeclarations) {
      const all = declarationsByUpper.get(upper) ?? [];
      const libraries = new Set(all.map((d) => d.library.toUpperCase()));
      if (
        libraries.size < 2 &&
        hidden.get(libUpper)?.has(upper) !== true &&
        notBorrowed.get(libUpper)?.has(upper) !== true
      ) {
        continue;
      }
      const base = `${upper}__${segment}`;
      const hasTypes = [...declaration.kinds].some((k) => TYPE_KINDS.has(k));
      const hasGlobals = declaration.kinds.has("global");
      const hasFunctions = declaration.kinds.has("function");
      const plan: NamePlan = {};
      const addEntry = (
        kinds: ReadonlySet<LibraryTopLevelKind>,
        emittedName: string,
      ): SharedDeclarationRename => {
        const entry: SharedDeclarationRename = {
          library: library.name,
          name: declaration.name,
          emittedName,
          kinds,
        };
        renames.push(entry);
        byEmitted.set(emittedName, {
          library: library.name,
          stNamespace: library.stNamespace ?? library.name,
          name: declaration.name,
        });
        return entry;
      };
      if (hasTypes) {
        const kinds = new Set(
          [...declaration.kinds].filter((k) => TYPE_KINDS.has(k)),
        );
        const owner = merged.get(libUpper)?.get(upper);
        const standsFor =
          owner === undefined
            ? undefined
            : byLibrary.get(owner)?.get(upper)?.types;
        if (standsFor !== undefined) {
          plan.types = {
            library: library.name,
            name: declaration.name,
            emittedName: standsFor.emittedName,
            kinds,
            mergedInto: standsFor.library,
          };
          renames.push(plan.types);
        } else {
          plan.types = addEntry(kinds, allocate(base));
        }
      }
      if (hasGlobals) {
        const kinds = new Set<LibraryTopLevelKind>(["global"]);
        plan.globals = addEntry(
          kinds,
          allocate(
            plan.types !== undefined ? `${plan.types.emittedName}_` : base,
          ),
        );
      }
      if (hasFunctions) {
        const kinds = new Set<LibraryTopLevelKind>(["function"]);
        plan.functions = addEntry(kinds, allocate(base));
      }
      names.set(upper, plan);
    }
    // Each library has its own list of a name, unless the name is a POU's or type's
    for (const { kind, name, library: owner } of ownership.declarations) {
      if (kind !== "globalList" || owner.toUpperCase() !== libUpper) continue;
      const upper = name.toUpperCase();
      if (
        (listOwners.get(upper)?.size ?? 0) < 2 ||
        otherNames.has(upper) ||
        elsewhere(upper, "function")
      ) {
        continue;
      }
      const emittedName = allocate(`${upper}__${segment}`);
      const lists: SharedDeclarationRename = {
        library: library.name,
        name,
        emittedName,
        kinds: new Set<LibraryTopLevelKind>(["globalList"]),
      };
      renames.push(lists);
      byEmitted.set(emittedName, {
        library: library.name,
        stNamespace: library.stNamespace ?? library.name,
        name,
      });
      names.set(upper, { ...names.get(upper), lists });
    }
    // A library with a duplicate name not in EXPORT_KINDS keeps no entries.
    if (names.size > 0) byLibrary.set(libUpper, names);
    else if (canonical.has(libUpper)) byLibrary.set(libUpper, new Map());
  }
  // A name two libraries declare, written bare in one that does not: the first's
  const borrowed = new Map<string, Map<string, NamePlan>>();
  const everyName = new Map<string, Set<string>>();
  /** Of these, the names of more than a global or a list. */
  const hidingTypes = new Map<string, Set<string>>();
  for (const declaration of ownership.declarations) {
    const libUpper = declaration.library.toUpperCase();
    const own = everyName.get(libUpper) ?? new Set<string>();
    own.add(declaration.name.toUpperCase());
    everyName.set(libUpper, own);
    if (declaration.kind === "global" || declaration.kind === "globalList") {
      continue;
    }
    const hiding = hidingTypes.get(libUpper) ?? new Set<string>();
    hiding.add(declaration.name.toUpperCase());
    hidingTypes.set(libUpper, hiding);
  }
  for (const library of metadata.libraries) {
    const libUpper = library.name.toUpperCase();
    const own = everyName.get(libUpper);
    const names = new Map<string, NamePlan>();
    for (const declarer of metadata.libraries) {
      if (declarer === library) continue;
      for (const [upper, plan] of byLibrary.get(declarer.name.toUpperCase()) ??
        []) {
        if (notBorrowed.get(declarer.name.toUpperCase())?.has(upper) === true) {
          continue;
        }
        const known = names.get(upper);
        if (known !== undefined) {
          // The first declares a block or type, which a call does not mean
          if (
            plan.functions !== undefined &&
            known.functions === undefined &&
            known.globals === undefined &&
            own?.has(upper) !== true
          ) {
            names.set(upper, { ...known, functions: plan.functions });
          }
          continue;
        }
        if (elsewhere(upper, "other")) {
          // A block or type of a loaded library is not what a call means
          if (plan.functions !== undefined && !elsewhere(upper, "call")) {
            names.set(upper, { functions: plan.functions });
          }
          continue;
        }
        if (own?.has(upper) === true) {
          // `VAR_GLOBAL fb1 : FB1` of another library's FB1: the type alone
          if (
            plan.types !== undefined &&
            hidingTypes.get(libUpper)?.has(upper) !== true
          ) {
            names.set(upper, { types: plan.types });
          }
          continue;
        }
        // A library's FUNCTION hides a standard one of its name
        names.set(upper, plan);
      }
    }
    if (names.size > 0) borrowed.set(libUpper, names);
  }
  return { byLibrary, borrowed, byEmitted, renames };
}

/** Upper-cased top-level names `manifest` declares. */
export function manifestNames(manifest: LibraryManifest): Set<string> {
  return new Set(
    [
      ...manifest.functions,
      ...manifest.functionBlocks,
      ...manifest.types,
      ...(manifest.interfaces ?? []),
      ...(manifest.globals ?? []),
    ].map((d) => d.name.toUpperCase()),
  );
}

/**
 * Give each declaration of the library `name` whose dependency's namesake
 * its `sources` write as `NS.X` a C++ name of its own (`X__NAME`), as a
 * group's shared names have, so that `NS.X` can be lowered to `X`. Returns
 * the plan, undefined when nothing is written so.
 */
export function separateFromDependencies(
  ast: CompilationUnit,
  name: string,
  sources: ReadonlyMap<string, string>,
  dependencies: readonly StlibArchive[],
  /** As planSharedDeclarationNames takes them. */
  hidden: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): SharedDeclarationPlan | undefined {
  const metadata: LibraryGroupCompileMetadata = {
    libraries: [
      { name, version: "", namespace: name, stNamespace: name, files: [] },
    ],
    sourceOwners: [...sources.keys()].map((fileName) => ({
      fileName,
      library: name,
    })),
  };
  const text = replaceStretches(
    [...sources.values()].join("\n"),
    () => " ",
  ).toUpperCase();
  const written = new Set(
    [...text.matchAll(/([A-Z_]\w*)\s*\.\s*(?=([A-Z_]\w*))/g)].map(
      (m) => `${m[1]}.${m[2]}`,
    ),
  );
  const theirs: LibraryDeclarationOwner[] = [];
  for (const { manifest, ...archive } of dependencies) {
    const ns = libraryStNamespace({ manifest, ...archive }).toUpperCase();
    // Built with an earlier `name`, it calls that one's X `X__NAME` beside its own
    const usedHere = new Set(
      archive.chunks.flatMap((c) =>
        c.deps
          .filter((d) => d.library.toUpperCase() === name.toUpperCase())
          .map((d) => d.name.toUpperCase()),
      ),
    );
    for (const upper of manifestNames(manifest)) {
      if (
        !written.has(`${ns}.${upper}`) &&
        !usedHere.has(clashRenamedName(upper, name))
      ) {
        continue;
      }
      theirs.push(foreignDeclaration(upper, manifest.name));
    }
  }
  if (theirs.length === 0 && hidden.size === 0) return undefined;
  const { ownership, errors } = assignLibraryGroupOwnership(ast, metadata);
  if (errors.length > 0) return undefined;
  const plan = planSharedDeclarationNames(
    new LibraryOwnershipIndex(ownership.libraries, ownership.sourceOwners, [
      ...ownership.declarations,
      ...theirs,
    ]),
    metadata,
    undefined,
    undefined,
    hidden,
  );
  if (plan.renames.length === 0) return undefined;
  applySharedDeclarationNames(ast, metadata, plan, dependencies, {
    namespaces: true,
  });
  return plan;
}

/** The names a library sees: a borrowed type stands beside its own global of the name. */
function withOwnNames(
  borrowed: ReadonlyMap<string, NamePlan> | undefined,
  own: ReadonlyMap<string, NamePlan> | undefined,
): Map<string, NamePlan> {
  const names = new Map(borrowed);
  for (const [upper, entry] of own ?? []) {
    names.set(upper, { ...names.get(upper), ...entry });
  }
  return names;
}

/** Whether `SIZEOF(X)` measures the library's own global X, the type X being another library's. */
function measuresOwnGlobal(entry: NamePlan | undefined): boolean {
  return (
    entry?.globals !== undefined &&
    entry.types?.library !== entry.globals.library
  );
}

/** Rewrite a type-like name in `map`, including an inline-array prefix. */
function mappedTypeName(
  map: ReadonlyMap<string, NamePlan> | undefined,
  text: string,
): string {
  if (map === undefined) return text;
  const embedded = /^(__INLINE_ARRAY_|__VLA_\d+D_)(.+)$/.exec(text);
  if (embedded !== null) {
    const entry = map.get(embedded[2]!.toUpperCase())?.types;
    return entry !== undefined ? `${embedded[1]}${entry.emittedName}` : text;
  }
  const entry = map.get(text.toUpperCase())?.types;
  return entry !== undefined ? entry.emittedName : text;
}

function mappedGlobalName(
  map: ReadonlyMap<string, NamePlan> | undefined,
  text: string,
): string {
  const entry = map?.get(text.toUpperCase())?.globals;
  return entry !== undefined ? entry.emittedName : text;
}

function mappedListName(
  map: ReadonlyMap<string, NamePlan>,
  text: string,
): string {
  return map.get(text.toUpperCase())?.lists?.emittedName ?? text;
}

/** The fields that follow the name of `v`, up to the first other step. */
function leadingFields(v: VariableExpression): string[] {
  if (v.accessChain === undefined) return [...v.fieldAccess];
  const fields: string[] = [];
  for (const step of v.accessChain) {
    if (step.kind !== "field") break;
    fields.push(step.name);
  }
  return fields;
}

/** Write `path` over the name of `v` and its first `count` fields. */
function setLeadingFields(
  v: VariableExpression,
  count: number,
  path: readonly string[],
): void {
  const [name, ...fields] = path;
  v.name = name!;
  v.fieldAccess = [...fields, ...v.fieldAccess.slice(count)];
  if (v.accessChain !== undefined) {
    v.accessChain = [
      ...fields.map((field) => ({ kind: "field" as const, name: field })),
      ...v.accessChain.slice(count),
    ];
  }
}

function varNames(blocks: readonly VarBlock[] | undefined): string[] {
  const names: string[] = [];
  for (const block of blocks ?? []) {
    if (block.blockType === "VAR_EXTERNAL") continue;
    for (const decl of block.declarations) {
      for (const name of decl.names) names.push(name.toUpperCase());
    }
  }
  return names;
}

function programShadowNames(
  program: ProgramDeclaration,
  ast: CompilationUnit,
): Set<string> {
  const names = new Set<string>();
  for (const n of varNames(program.varBlocks)) names.add(n);
  for (const m of [...program.methods, ...program.actions]) {
    names.add(m.name.toUpperCase());
  }
  for (const a of ast.actions) {
    if (a.owner?.toUpperCase() === program.name.toUpperCase()) {
      names.add(a.name.toUpperCase());
    }
  }
  return names;
}

export interface SharedNameOptions {
  /** The feature library_namespaces: `NS.LIST.x` names a member library's list. */
  namespaces?: boolean;
  /** Receives a bare list name of two other libraries. */
  warn?: (message: string, span: SourceSpan) => void;
}

/**
 * Apply the shared-name plan to every top-level declaration and reference of
 * its own library. Qualified sibling names are already lowered to the target
 * library's emitted name; bare references own-library declarations use the
 * library's emitted name.
 */
export function applySharedDeclarationNames(
  ast: CompilationUnit,
  metadata: LibraryGroupCompileMetadata,
  plan: SharedDeclarationPlan,
  dependencies: readonly StlibArchive[] = [],
  options: SharedNameOptions = {},
): void {
  if (plan.renames.length === 0) return;
  const canonicalLibrary = new Map<string, string>();
  for (const library of metadata.libraries) {
    canonicalLibrary.set(library.name.toUpperCase(), library.name);
  }
  const ownerByFile = new Map<string, string>();
  for (const owner of metadata.sourceOwners) {
    const canonical = canonicalLibrary.get(owner.library.toUpperCase());
    if (canonical !== undefined) ownerByFile.set(owner.fileName, canonical);
  }
  const libraryOf = (node: ASTNode): string | undefined => {
    const tagged = node.libraryOwner;
    if (tagged !== undefined) {
      const canonical = canonicalLibrary.get(tagged.toUpperCase());
      if (canonical !== undefined) return canonical;
    }
    const file = node.sourceSpan.file;
    if (file === undefined) return undefined;
    return ownerByFile.get(file);
  };
  const mapFor = (node: ASTNode): ReadonlyMap<string, NamePlan> | undefined => {
    const library = libraryOf(node);
    return library === undefined
      ? undefined
      : visibleNames.get(library.toUpperCase());
  };
  const visibleNames = new Map(
    metadata.libraries.map((library) => {
      const upper = library.name.toUpperCase();
      return [
        upper,
        withOwnNames(plan.borrowed.get(upper), plan.byLibrary.get(upper)),
      ] as const;
    }),
  );

  // Upper-cased `library.name`, as declared
  const functionByOwner = new Map<string, FunctionDeclaration>();
  for (const fn of ast.functions) {
    const library = libraryOf(fn);
    if (library !== undefined) {
      functionByOwner.set(`${library}.${fn.name}`.toUpperCase(), fn);
    }
  }
  /** Whether `call` is one of a standard function that the library's FUNCTION of the name does not fit. */
  const meansStandard = (
    call: FunctionCallExpression,
    entry: SharedDeclarationRename,
  ): boolean => {
    if (!isStandardFunctionName(call.functionName.toUpperCase())) return false;
    const fn = functionByOwner.get(
      `${entry.library}.${entry.name}`.toUpperCase(),
    );
    return fn !== undefined && !fitsDeclaredFunction(call, fn);
  };

  const enumMembersByLibrary = new Map<string, Map<string, Set<string>>>();
  for (const type of ast.types) {
    if (type.definition.kind !== "EnumDefinition" || type.systemType === true) {
      continue;
    }
    const library = libraryOf(type);
    if (library === undefined) continue;
    const libUpper = library.toUpperCase();
    const byName =
      enumMembersByLibrary.get(libUpper) ?? new Map<string, Set<string>>();
    byName.set(
      type.name.toUpperCase(),
      new Set(type.definition.members.map((m) => m.name.toUpperCase())),
    );
    enumMembersByLibrary.set(libUpper, byName);
  }

  // A copy of an identical declaration goes: the one it stands for is emitted
  const ownerOf = groupOwnerOf(metadata);
  const isCopy = (node: ASTNode & { name: string }): boolean => {
    const library = ownerOf(node);
    return (
      library !== undefined &&
      plan.byLibrary.get(library)?.get(node.name.toUpperCase())?.types
        ?.mergedInto !== undefined
    );
  };
  ast.types = ast.types.filter((t) => !isCopy(t));
  ast.interfaces = ast.interfaces.filter((i) => !isCopy(i));
  if (ast.referenceArrayAliases !== undefined) {
    ast.referenceArrayAliases = ast.referenceArrayAliases.filter(
      (t) => !isCopy(t),
    );
  }

  const sourceFbByUpper = new Map<string, FunctionBlockDeclaration[]>();
  for (const fb of ast.functionBlocks) {
    const key = fb.name.toUpperCase();
    const list = sourceFbByUpper.get(key) ?? [];
    list.push(fb);
    sourceFbByUpper.set(key, list);
  }
  /** Upper-cased library and list -> the names its variables have before renaming. */
  const listVariables = new Map<string, Map<string, Set<string>>>();
  /** Upper-cased library -> its globals: `NS.x.y` is a member of its global x, not of a list x. */
  const globalsOf = new Map<string, Set<string>>();
  for (const block of ast.globalVarBlocks) {
    const list = block.globalListName?.toUpperCase();
    const library = libraryOf(block)?.toUpperCase();
    if (library !== undefined && block.qualifiedOnly !== true) {
      const known = globalsOf.get(library) ?? new Set<string>();
      for (const n of varNames([block])) known.add(n);
      globalsOf.set(library, known);
    }
    if (list === undefined || library === undefined) continue;
    const lists = listVariables.get(library) ?? new Map<string, Set<string>>();
    const variables = lists.get(list) ?? new Set<string>();
    for (const n of varNames([block])) variables.add(n);
    lists.set(list, variables);
    listVariables.set(library, lists);
  }
  /** What a list name gives way to, as in GlobalListResolver. */
  const notLists = new Set(
    [
      ...ast.programs,
      ...ast.functions,
      ...ast.functionBlocks,
      ...ast.interfaces,
      ...ast.types,
      ...ast.configurations,
    ].map((d) => d.name.toUpperCase()),
  );
  const globalNames = new Set(varNames(ast.globalVarBlocks));
  const typeNamed = libraryTypeLookup(dependencies);
  for (const { manifest } of dependencies) {
    const globals = manifest.globals ?? [];
    const hiding = globals.filter(
      (g) => elementaryTypeOfGlobal(g, manifest, typeNamed) === undefined,
    );
    for (const n of manifestNames({ ...manifest, globals: hiding })) {
      notLists.add(n);
    }
    for (const g of globals) globalNames.add(g.name.toUpperCase());
  }
  /** Each group library's globals and their members, before any is renamed; undefined: not known. */
  const globalMembers = new Map<string, MemberNames | undefined>();
  /** Upper-cased library -> the names it declares. */
  const declaredBy = new Map<string, Set<string>>();
  if (options.namespaces === true) {
    const declare = (library: string | undefined, name: string): void => {
      if (library === undefined) return;
      const names = declaredBy.get(library.toUpperCase()) ?? new Set<string>();
      names.add(name.toUpperCase());
      declaredBy.set(library.toUpperCase(), names);
    };
    for (const d of [
      ...ast.functions,
      ...ast.functionBlocks,
      ...ast.interfaces,
      ...ast.types,
    ]) {
      declare(libraryOf(d), d.name);
      if (
        d.kind === "TypeDeclaration" &&
        d.definition.kind === "EnumDefinition" &&
        d.qualifiedOnly !== true
      ) {
        for (const value of d.definition.members) {
          declare(libraryOf(d), value.name);
        }
      }
    }
    const lookups = new Map<string, MemberLookup>();
    /** Two libraries may have a type of one name: the global's own library's comes first. */
    const lookupOf = (library: string): MemberLookup => {
      const known = lookups.get(library);
      if (known !== undefined) return known;
      const ownFirst = <T extends ASTNode>(nodes: readonly T[]): T[] => [
        ...nodes.filter((n) => libraryOf(n) === library),
        ...nodes.filter((n) => libraryOf(n) !== library),
      ];
      const lookup = new MemberLookup(
        {
          types: ownFirst(ast.types),
          interfaces: ownFirst(ast.interfaces),
          functionBlocks: ownFirst(ast.functionBlocks),
        },
        dependencies,
      );
      lookups.set(library, lookup);
      return lookup;
    };
    const spaces = new Set(
      metadata.libraries.map((l) => (l.stNamespace ?? l.name).toUpperCase()),
    );
    for (const block of ast.globalVarBlocks) {
      const library = libraryOf(block);
      if (library === undefined) continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          declare(library, name);
          if (!spaces.has(name.toUpperCase())) continue;
          // `LE.T` is LE's, also where this library has a T
          const space = decl.type.name.includes(".")
            ? decl.type.name.split(".").at(-2)!.toUpperCase()
            : undefined;
          const typeOwner = metadata.libraries.find(
            (l) => (l.stNamespace ?? l.name).toUpperCase() === space,
          )?.name;
          globalMembers.set(
            `${library}:${name}`.toUpperCase(),
            lookupOf(typeOwner ?? library).ofReference(decl.type),
          );
        }
      }
    }
  }
  /** Whether `head.member` is a library's declaration, not a member of another library's global `head`. */
  const pastBorrowedGlobal = (
    head: string,
    member: string | undefined,
    called: boolean,
    ctx: Pick<VisitContext, "map" | "library">,
  ): boolean => {
    const upper = head.toUpperCase();
    const global = ctx.map?.get(upper)?.globals;
    const own = ctx.library?.toUpperCase() ?? "";
    if (
      global === undefined ||
      member === undefined ||
      plan.byLibrary.get(own)?.get(upper)?.globals !== undefined
    ) {
      return false;
    }
    const space = [...namespaceOf].find(([, ns]) => ns === upper)?.[0];
    if (space === undefined) return false;
    const name = member.toUpperCase();
    const members = globalMembers.get(
      `${global.library}:${upper}`.toUpperCase(),
    );
    return (
      members !== undefined &&
      (!members.has(name) || (called && members.get(name) === false)) &&
      declaredBy.get(space)?.has(name) === true
    );
  };
  /** Whether `first` names no list in `own`: another library's global hides neither its list nor a namespace. */
  const isNoList = (first: string, own: string): boolean =>
    notLists.has(first) ||
    (globalNames.has(first) &&
      (globalsOf.get(own)?.has(first) === true ||
        (listVariables.get(own)?.has(first) !== true &&
          ![...namespaceOf.values()].includes(first))));
  /**
   * The path `LIST.x...` or `NS.LIST.x...` with the emitted names of the list
   * and its variable, the namespace dropped; undefined for any other path.
   */
  const listPath = (
    path: readonly string[],
    ctx: Pick<VisitContext, "map" | "library">,
    span: SourceSpan,
  ): string[] | undefined => {
    const [first, second, third] = path.map((p) => p.toUpperCase());
    const own = ctx.library?.toUpperCase() ?? "";
    if (first === undefined || second === undefined || isNoList(first, own)) {
      return undefined;
    }
    const resolved = (
      library: string,
      list: string,
      at: number,
    ): string[] | undefined => {
      const variables = listVariables.get(library)?.get(list);
      const member = path[at];
      if (variables === undefined || member === undefined) return undefined;
      const names = plan.byLibrary.get(library);
      const upper = member.toUpperCase();
      return [
        names?.get(list)?.lists?.emittedName ?? path[at - 1]!,
        (variables.has(upper) ? names?.get(upper)?.globals : undefined)
          ?.emittedName ?? member,
        ...path.slice(at + 1),
      ];
    };
    const spaceOf = [...namespaceOf].find(([, ns]) => ns === first)?.[0];
    // Of the library's own global x, `NS.x.y` stays for the namespace lowering
    const isGlobal =
      spaceOf !== undefined && globalsOf.get(spaceOf)?.has(second) === true;
    if (
      options.namespaces === true &&
      spaceOf !== undefined &&
      listVariables.get(spaceOf)?.has(first) === true &&
      (own === spaceOf || listVariables.get(own)?.has(first) !== true)
    ) {
      // A list named like its library: `LA.g` is lowered as the library's g
      if (third === undefined || isGlobal) return undefined;
      if (
        second === first &&
        !globalNames.has(second) &&
        plan.byLibrary.get(spaceOf)?.get(second)?.lists === undefined
      ) {
        return path.slice(1);
      }
      return listVariables.get(spaceOf)?.has(second) === true
        ? resolved(spaceOf, second, 2)
        : undefined;
    }
    if (listVariables.get(own)?.has(first) === true) {
      return resolved(own, first, 1);
    }
    const holders = [...listVariables].filter(([, l]) => l.has(first));
    if (holders.length > 0) {
      const borrowed = ctx.map?.get(first)?.lists;
      if (holders.length > 1) {
        if (borrowed === undefined) return undefined;
        const names = holders.map(([l]) => canonicalLibrary.get(l) ?? l);
        const list = path[0]!;
        options.warn?.(
          `'${list}' is ambiguous: the libraries ${names.map((n) => `'${n}'`).join(" and ")} declare it, and the bare name takes the declaration of '${borrowed.library}', the first loaded. Write ${holders.map(([l], i) => `${stNamespaces.get(l) ?? names[i]}.${list}`).join(" or ")} to choose one`,
          span,
        );
      }
      return resolved(
        borrowed?.library.toUpperCase() ?? holders[0]![0],
        first,
        1,
      );
    }
    if (options.namespaces !== true || third === undefined || isGlobal) {
      return undefined;
    }
    return spaceOf === undefined ? undefined : resolved(spaceOf, second, 2);
  };
  /** `NS.LIST.x` lost its namespace: past a local or global of the list's name it still means the list. */
  const keepList = (
    node: VariableExpression | FunctionCallExpression,
    written: readonly string[],
    path: readonly string[],
    shadow: ReadonlySet<string>,
  ): void => {
    const list = written[1]?.toUpperCase();
    if (path.length >= written.length || list === undefined) return;
    if (!shadow.has(list) && !notLists.has(list) && !globalNames.has(list))
      return;
    node.globalDot = node.sourceSpan;
    node.namesList = true;
  };
  const stNamespaces = new Map(
    metadata.libraries.map((l) => [
      l.name.toUpperCase(),
      l.stNamespace ?? l.name,
    ]),
  );
  /** Upper-cased library name → its upper-cased ST namespace. */
  const namespaceOf = new Map(
    metadata.libraries.map((l) => [
      l.name.toUpperCase(),
      (l.stNamespace ?? l.name).toUpperCase(),
    ]),
  );
  /** `NS.X` not lowered yet, or a bare `X`. */
  const qualified = (written: string): { ns?: string; upper: string } => {
    const text = written.toUpperCase();
    const dot = text.lastIndexOf(".");
    return dot < 0
      ? { upper: text }
      : { ns: text.slice(0, dot), upper: text.slice(dot + 1) };
  };
  const libraryFbEntry = (
    written: string,
  ): { entry: LibraryFBEntry; archive: StlibArchive } | undefined => {
    const { ns, upper } = qualified(written);
    for (const archive of dependencies) {
      if (
        ns !== undefined &&
        libraryStNamespace(archive).toUpperCase() !== ns
      ) {
        continue;
      }
      const entry = archive.manifest.functionBlocks.find(
        (fb) =>
          fb.name.toUpperCase() === upper ||
          fb.cppName?.toUpperCase() === upper,
      );
      if (entry !== undefined) return { entry, archive };
    }
    return undefined;
  };
  const resolveSourceBase = (
    written: string,
    fromLibrary: string | undefined,
  ): FunctionBlockDeclaration | undefined => {
    const { ns, upper } = qualified(written);
    const direct = sourceFbByUpper.get(upper);
    if (ns !== undefined) {
      return direct?.find((fb) => {
        const library = libraryOf(fb)?.toUpperCase();
        return library !== undefined && namespaceOf.get(library) === ns;
      });
    }
    if (direct !== undefined && direct.length > 0) {
      if (fromLibrary !== undefined) {
        const same = direct.find(
          (fb) => libraryOf(fb)?.toUpperCase() === fromLibrary.toUpperCase(),
        );
        if (same !== undefined) return same;
      }
      return direct[0];
    }
    const emitted = plan.byEmitted.get(upper);
    if (emitted === undefined) return undefined;
    const candidates = sourceFbByUpper.get(emitted.name.toUpperCase()) ?? [];
    return (
      candidates.find(
        (fb) => libraryOf(fb)?.toUpperCase() === emitted.library.toUpperCase(),
      ) ?? candidates[0]
    );
  };
  const addSourceMembers = (
    fb: FunctionBlockDeclaration,
    names: Set<string>,
  ): void => {
    for (const n of varNames(fb.varBlocks)) names.add(n);
    for (const m of [...fb.methods, ...fb.properties, ...fb.actions]) {
      names.add(m.name.toUpperCase());
    }
    const declared = libraryDeclaredNameOf(fb) ?? fb.name;
    const fbLibrary = libraryOf(fb)?.toUpperCase();
    for (const a of ast.actions) {
      const owner = a.owner?.toUpperCase();
      if (
        owner === undefined ||
        (owner !== fb.name.toUpperCase() && owner !== declared.toUpperCase())
      ) {
        continue;
      }
      if (
        fbLibrary !== undefined &&
        libraryOf(a)?.toUpperCase() !== fbLibrary
      ) {
        continue;
      }
      names.add(a.name.toUpperCase());
    }
  };
  const addLibraryMembers = (
    entry: LibraryFBEntry,
    names: Set<string>,
  ): void => {
    for (const m of [
      ...entry.inputs,
      ...entry.outputs,
      ...entry.inouts,
      ...(entry.locals ?? []),
      ...(entry.temps ?? []),
      ...(entry.methods ?? []),
      ...(entry.properties ?? []),
    ]) {
      names.add(m.name.toUpperCase());
    }
  };
  const fbShadowCache = new WeakMap<
    FunctionBlockDeclaration,
    ReadonlySet<string>
  >();
  const shadowForFb = (root: FunctionBlockDeclaration): ReadonlySet<string> => {
    const cached = fbShadowCache.get(root);
    if (cached !== undefined) return cached;
    const names = new Set<string>();
    const seenSource = new Set<FunctionBlockDeclaration>();
    const seenLibrary = new Set<string>();
    const collectSource = (fb: FunctionBlockDeclaration): void => {
      if (seenSource.has(fb)) return;
      seenSource.add(fb);
      addSourceMembers(fb, names);
      if (fb.extends === undefined) return;
      const sourceBase = resolveSourceBase(fb.extends, libraryOf(fb));
      if (sourceBase !== undefined) {
        collectSource(sourceBase);
        return;
      }
      const libraryBase = libraryFbEntry(fb.extends);
      if (libraryBase !== undefined) {
        collectLibrary(libraryBase.entry, libraryBase.archive);
      }
    };
    const collectLibrary = (
      entry: LibraryFBEntry,
      archive: StlibArchive,
    ): void => {
      const key = `${archive.manifest.name.toUpperCase()}:${entry.name.toUpperCase()}`;
      if (seenLibrary.has(key)) return;
      seenLibrary.add(key);
      addLibraryMembers(entry, names);
      if (entry.extends === undefined) return;
      const sourceBase = resolveSourceBase(entry.extends, undefined);
      if (sourceBase !== undefined) {
        collectSource(sourceBase);
        return;
      }
      const libraryBase = libraryFbEntry(entry.extends);
      if (libraryBase !== undefined) {
        collectLibrary(libraryBase.entry, libraryBase.archive);
      }
    };
    collectSource(root);
    fbShadowCache.set(root, names);
    return names;
  };

  const record = (node: ASTNode & { name: string }, original: string): void => {
    if (node.name !== original) declaredNameByNode.set(node, original);
  };

  const rewriteTypeRef = (
    map: ReadonlyMap<string, NamePlan> | undefined,
    ref: TypeReference | undefined,
    shadow?: ReadonlySet<string>,
  ): void => {
    if (ref === undefined || map === undefined) return;
    if (ref.ownList !== undefined) {
      ref.ownList = mappedListName(map, ref.ownList);
    }
    ref.name = mappedTypeName(map, ref.name);
    if (ref.elementTypeName !== undefined) {
      ref.elementTypeName = mappedTypeName(map, ref.elementTypeName);
    }
    if (
      typeof ref.maxLength === "string" &&
      shadow?.has(ref.maxLength.toUpperCase()) !== true
    ) {
      ref.maxLength = mappedGlobalName(map, ref.maxLength);
    }
    if (
      typeof ref.elementMaxLength === "string" &&
      shadow?.has(ref.elementMaxLength.toUpperCase()) !== true
    ) {
      ref.elementMaxLength = mappedGlobalName(map, ref.elementMaxLength);
    }
  };

  const rewriteBaseName = (
    map: ReadonlyMap<string, NamePlan> | undefined,
    written: string,
  ): string => {
    if (map === undefined || written.includes(".")) return written;
    const entry = map.get(written.toUpperCase())?.types;
    return entry !== undefined ? entry.emittedName : written;
  };

  interface VisitContext {
    map: ReadonlyMap<string, NamePlan> | undefined;
    shadow: ReadonlySet<string>;
    library?: string | undefined;
    /** Original name of the enclosing FUNCTION when its own declaration was renamed. */
    selfFunction?: { original: string; emitted: string };
  }

  const visit = (
    node: ASTNode,
    ctx: VisitContext,
    shadowOverride?: ReadonlySet<string>,
  ): void => {
    const map = ctx.map;
    if (map === undefined) return;
    let shadow = shadowOverride ?? ctx.shadow;
    switch (node.kind) {
      case "ForStatement": {
        const loop = node as ForStatement;
        if (!shadow.has(loop.controlVariable.toUpperCase())) {
          loop.controlVariable = mappedGlobalName(map, loop.controlVariable);
        }
        break;
      }
      case "MethodDeclaration": {
        const method = node as MethodDeclaration;
        const own = method.name.toUpperCase();
        shadow = new Set([...shadow, own, ...varNames(method.varBlocks)]);
        if (method.returnType !== undefined) {
          visit(method.returnType, ctx, shadow);
        }
        for (const block of method.varBlocks) visit(block, ctx, shadow);
        for (const stmt of method.body) visit(stmt, ctx, shadow);
        return;
      }
      case "PropertyDeclaration": {
        const prop = node as PropertyDeclaration;
        const own = prop.name.toUpperCase();
        const getterShadow = new Set([
          ...shadow,
          own,
          ...varNames(prop.getterVarBlocks),
        ]);
        const setterShadow = new Set([
          ...shadow,
          own,
          ...varNames(prop.setterVarBlocks),
        ]);
        if (prop.type !== undefined) visit(prop.type, ctx, shadow);
        for (const block of prop.getterVarBlocks ?? []) {
          visit(block, ctx, getterShadow);
        }
        for (const block of prop.setterVarBlocks ?? []) {
          visit(block, ctx, setterShadow);
        }
        for (const stmt of prop.getter ?? []) visit(stmt, ctx, getterShadow);
        for (const stmt of prop.setter ?? []) visit(stmt, ctx, setterShadow);
        return;
      }
      case "ActionDeclaration": {
        const action = node as ActionDeclaration;
        if (action.owner !== undefined) {
          action.owner = rewriteBaseName(map, action.owner);
        }
        const actionShadow = new Set([...shadow, action.name.toUpperCase()]);
        for (const stmt of action.body) visit(stmt, ctx, actionShadow);
        return;
      }
      case "VarBlock": {
        const block = node as VarBlock;
        const external = block.blockType === "VAR_EXTERNAL";
        for (const decl of block.declarations) {
          if (external) {
            decl.names = decl.names.map((n) => mappedGlobalName(map, n));
          }
          visit(decl.type, ctx, shadow);
          if (decl.initialValue !== undefined) {
            visit(decl.initialValue, ctx, shadow);
          }
          for (const arg of [
            ...(decl.fbInitArguments ?? []),
            ...(decl.omittedInitArguments ?? []),
          ]) {
            visit(arg, ctx, shadow);
          }
          if (decl.fbInitBeforeGlobals !== undefined) {
            decl.fbInitBeforeGlobals = decl.fbInitBeforeGlobals.map((n) =>
              mappedGlobalName(map, n),
            );
          }
        }
        return;
      }
      case "VarDeclaration": {
        const decl = node as VarDeclaration;
        visit(decl.type, ctx, shadow);
        if (decl.initialValue !== undefined)
          visit(decl.initialValue, ctx, shadow);
        for (const arg of [
          ...(decl.fbInitArguments ?? []),
          ...(decl.omittedInitArguments ?? []),
        ]) {
          visit(arg, ctx, shadow);
        }
        if (decl.fbInitBeforeGlobals !== undefined) {
          decl.fbInitBeforeGlobals = decl.fbInitBeforeGlobals.map((n) =>
            mappedGlobalName(map, n),
          );
        }
        return;
      }
      case "TypeReference": {
        const ref = node as TypeReference;
        rewriteTypeRef(map, ref, shadow);
        for (const dim of ref.unresolvedArray?.dimensions ?? []) {
          visit(dim.start, ctx, shadow);
          visit(dim.end, ctx, shadow);
        }
        if (ref.lengthExpression !== undefined) {
          visit(ref.lengthExpression, ctx, shadow);
        }
        if (ref.elementLengthExpression !== undefined) {
          visit(ref.elementLengthExpression, ctx, shadow);
        }
        if (ref.inlineDefinition !== undefined) {
          visit(ref.inlineDefinition, ctx, shadow);
        }
        return;
      }
      case "MethodCallExpression": {
        // `NS.LIST.fb(...)` reads as a METHOD of `NS.LIST`
        const { object, methodName, sourceSpan } = node as MethodCallExpression;
        if (
          object.kind !== "VariableExpression" ||
          (object.globalDot === undefined &&
            shadow.has(object.name.toUpperCase()))
        ) {
          break;
        }
        const fields = leadingFields(object);
        if (
          fields.length !== 1 ||
          (object.accessChain?.length ?? 1) !== 1 ||
          object.subscripts.length > 0 ||
          object.isDereference
        ) {
          break;
        }
        const written = [object.name, ...fields, methodName];
        const path = listPath(written, ctx, sourceSpan);
        if (path?.length !== 2) break;
        const { arguments: args, omittedArguments } =
          node as MethodCallExpression;
        const call: FunctionCallExpression = {
          kind: "FunctionCallExpression",
          functionName: path.join("."),
          arguments: args,
          sourceSpan,
          ...(omittedArguments !== undefined ? { omittedArguments } : {}),
        };
        keepList(call, written, path, shadow);
        const target = node as unknown as Record<string, unknown>;
        for (const key of Object.keys(target)) delete target[key];
        Object.assign(target, call);
        break;
      }
      case "FunctionCallExpression": {
        const call = node as FunctionCallExpression;
        const parts = call.functionName.split(".");
        const head = parts[0]!.toUpperCase();
        if (call.ownList !== undefined) {
          call.ownList = mappedListName(map, call.ownList);
        } else if (call.globalDot !== undefined || !shadow.has(head)) {
          const path = listPath(parts, ctx, call.sourceSpan);
          const instance = map.get(head);
          if (path !== undefined) {
            keepList(call, parts, path, shadow);
            call.functionName = path.join(".");
          } else if (
            instance?.globals !== undefined &&
            (parts.length > 1 || instance.functions === undefined) &&
            !pastBorrowedGlobal(head, parts[1], parts.length === 2, ctx)
          ) {
            parts[0] = instance.globals.emittedName;
            call.functionName = parts.join(".");
          }
        }
        const callUpper = call.functionName.toUpperCase();
        if (!call.functionName.includes(".") && !shadow.has(callUpper)) {
          const entry = map.get(callUpper)?.functions;
          if (entry !== undefined && !meansStandard(call, entry)) {
            call.functionName = entry.emittedName;
          }
          if (callUpper === "SIZEOF" || callUpper === "XSIZEOF") {
            const arg = call.arguments[0]?.value;
            if (
              arg?.kind === "VariableExpression" &&
              arg.fieldAccess.length === 0 &&
              arg.subscripts.length === 0 &&
              !arg.isDereference &&
              (arg.accessChain?.length ?? 0) === 0 &&
              !shadow.has(arg.name.toUpperCase()) &&
              !measuresOwnGlobal(map.get(arg.name.toUpperCase()))
            ) {
              arg.name = mappedTypeName(map, arg.name);
            }
          }
        }
        break;
      }
      case "VariableExpression": {
        const v = node as VariableExpression;
        const upper = v.name.toUpperCase();
        const isHidden = v.globalDot === undefined && shadow.has(upper);
        if (v.ownList !== undefined) {
          v.ownList = mappedListName(map, v.ownList);
          break;
        }
        if (v.typedLiteral !== true && !isHidden) {
          const fields = leadingFields(v);
          const written = [v.name, ...fields];
          const path = listPath(written, ctx, v.sourceSpan);
          if (path !== undefined) {
            keepList(v, written, path, shadow);
            setLeadingFields(v, fields.length, path);
            break;
          }
        }
        const entry = map.get(upper);
        if (v.typedLiteral === true && entry?.types !== undefined) {
          v.name = entry.types.emittedName;
        } else if (!isHidden) {
          if (entry !== undefined) {
            const fieldName =
              v.fieldAccess[0] ??
              v.accessChain?.find((step) => step.kind === "field")?.name;
            const enumMembers =
              ctx.library === undefined
                ? undefined
                : enumMembersByLibrary
                    .get((entry.types?.library ?? ctx.library).toUpperCase())
                    ?.get(upper);
            const enumDot =
              entry.types !== undefined &&
              fieldName !== undefined &&
              enumMembers?.has(fieldName.toUpperCase()) === true;
            const typeContext =
              entry.types !== undefined &&
              (v.typedLiteral === true || v.namesType === true || enumDot);
            if (typeContext) {
              v.name = entry.types!.emittedName;
            } else if (entry.globals !== undefined) {
              if (!pastBorrowedGlobal(upper, fieldName, false, ctx)) {
                v.name = entry.globals.emittedName;
              }
            } else if (ctx.selfFunction?.original === upper) {
              v.name = ctx.selfFunction.emitted;
            } else if (
              entry.types !== undefined &&
              (v.fieldAccess.length > 0 || (v.accessChain?.length ?? 0) > 0)
            ) {
              v.name = entry.types.emittedName;
            }
          }
        } else if (
          ctx.selfFunction !== undefined &&
          ctx.selfFunction.original === upper
        ) {
          v.name = ctx.selfFunction.emitted;
        }
        if (v.enumType !== undefined) {
          v.enumType = mappedTypeName(map, v.enumType);
        }
        break;
      }
      case "LiteralExpression": {
        const lit = node as LiteralExpression as LiteralExpression & {
          typePrefix?: string;
        };
        if (lit.typePrefix !== undefined) {
          lit.typePrefix = mappedTypeName(map, lit.typePrefix);
        }
        break;
      }
      case "FunctionBlockDeclaration": {
        const fb = node as FunctionBlockDeclaration;
        if (fb.extends !== undefined) {
          fb.extends = rewriteBaseName(map, fb.extends);
        }
        if (fb.implements !== undefined) {
          fb.implements = fb.implements.map((n) => rewriteBaseName(map, n));
        }
        const memberShadow = new Set([...shadow, ...shadowForFb(fb)]);
        for (const block of fb.varBlocks) visit(block, ctx, memberShadow);
        for (const method of fb.methods) visit(method, ctx, memberShadow);
        for (const prop of fb.properties) visit(prop, ctx, memberShadow);
        for (const action of fb.actions) visit(action, ctx, memberShadow);
        for (const stmt of fb.body) visit(stmt, ctx, memberShadow);
        return;
      }
      case "InterfaceDeclaration": {
        const itf = node as InterfaceDeclaration;
        if (itf.extends !== undefined) {
          itf.extends = itf.extends.map((n) => rewriteBaseName(map, n));
        }
        for (const method of itf.methods) visit(method, ctx, shadow);
        for (const prop of itf.properties) visit(prop, ctx, shadow);
        return;
      }
      case "ProgramDeclaration": {
        const program = node as ProgramDeclaration;
        const memberShadow = new Set([
          ...shadow,
          ...programShadowNames(program, ast),
        ]);
        for (const block of program.varBlocks) visit(block, ctx, memberShadow);
        for (const method of program.methods) visit(method, ctx, memberShadow);
        for (const action of program.actions) visit(action, ctx, memberShadow);
        for (const stmt of program.body) visit(stmt, ctx, memberShadow);
        return;
      }
      case "FunctionDeclaration": {
        const fn = node as FunctionDeclaration;
        if (fn.returnType !== undefined) visit(fn.returnType, ctx, shadow);
        for (const block of fn.varBlocks) visit(block, ctx, shadow);
        for (const stmt of fn.body) visit(stmt, ctx, shadow);
        return;
      }
      case "TypeDeclaration": {
        const td = node as TypeDeclaration;
        if (td.extends !== undefined) visit(td.extends, ctx, shadow);
        if (td.defaultValue !== undefined) visit(td.defaultValue, ctx, shadow);
        const definition = td.definition;
        if (definition.kind === "StructDefinition") {
          const fieldNames = new Set(
            definition.fields
              .slice(definition.inheritedDeclarations ?? 0)
              .flatMap((f) => f.names.map((n) => n.toUpperCase())),
          );
          const fieldShadow = new Set([...shadow, ...fieldNames]);
          for (const field of definition.fields.slice(
            definition.inheritedDeclarations ?? 0,
          )) {
            if (field.type !== undefined) visit(field.type, ctx, shadow);
            if (field.initialValue !== undefined) {
              visit(field.initialValue, ctx, fieldShadow);
            }
            for (const arg of [
              ...(field.fbInitArguments ?? []),
              ...(field.omittedInitArguments ?? []),
            ]) {
              visit(arg, ctx, fieldShadow);
            }
          }
          return;
        }
        if (definition.kind === "EnumDefinition") {
          const memberNames = new Set(
            definition.members.map((m) => m.name.toUpperCase()),
          );
          const memberShadow = new Set([...shadow, ...memberNames]);
          if (definition.baseType !== undefined) {
            visit(definition.baseType, ctx, memberShadow);
          }
          for (const member of definition.members) {
            if (member.value !== undefined) {
              visit(member.value, ctx, memberShadow);
            }
          }
          return;
        }
        break;
      }
    }
    for (const child of getChildren(node)) {
      visit(child, ctx, shadow);
    }
  };

  for (const fn of ast.functions) {
    const map = mapFor(fn);
    if (map === undefined) continue;
    const original = fn.name;
    const entry = map.get(original.toUpperCase())?.functions;
    const shadow = new Set(varNames(fn.varBlocks));
    const ctx: VisitContext = {
      map,
      shadow,
      library: libraryOf(fn),
      ...(entry !== undefined
        ? {
            selfFunction: {
              original: original.toUpperCase(),
              emitted: entry.emittedName,
            },
          }
        : {}),
    };
    fn.name = entry?.emittedName ?? original;
    declarationsRenamed();
    record(fn, original);
    visit(fn, ctx);
  }
  for (const fb of ast.functionBlocks) {
    const map = mapFor(fb);
    if (map === undefined) continue;
    const original = fb.name;
    const entry = map.get(original.toUpperCase())?.types;
    fb.name = entry?.emittedName ?? original;
    declarationsRenamed();
    record(fb, original);
    visit(fb, { map, shadow: new Set(), library: libraryOf(fb) });
  }
  for (const program of ast.programs) {
    const map = mapFor(program);
    if (map === undefined) continue;
    visit(program, { map, shadow: new Set(), library: libraryOf(program) });
  }
  for (const itf of ast.interfaces) {
    if (itf.library !== undefined) continue;
    const map = mapFor(itf);
    if (map === undefined) continue;
    const original = itf.name;
    const entry = map.get(original.toUpperCase())?.types;
    itf.name = entry?.emittedName ?? original;
    declarationsRenamed();
    record(itf, original);
    visit(itf, { map, shadow: new Set(), library: libraryOf(itf) });
  }
  for (const type of ast.types) {
    if (type.systemType === true) continue;
    const map = mapFor(type);
    if (map === undefined) continue;
    const original = type.name;
    const entry = map.get(original.toUpperCase())?.types;
    type.name = entry?.emittedName ?? original;
    declarationsRenamed();
    record(type, original);
    visit(type, { map, shadow: new Set(), library: libraryOf(type) });
  }
  for (const type of ast.referenceArrayAliases ?? []) {
    const map = mapFor(type);
    if (map === undefined) continue;
    const original = type.name;
    const entry = map.get(original.toUpperCase())?.types;
    type.name = entry?.emittedName ?? original;
    declarationsRenamed();
    record(type, original);
    visit(type, { map, shadow: new Set(), library: libraryOf(type) });
  }
  for (const config of ast.configurations) {
    const map = mapFor(config);
    if (map === undefined) continue;
    for (const block of config.varBlocks) {
      visit(block, {
        map,
        shadow: new Set(),
        library: libraryOf(block),
      });
    }
  }
  /** A variable reached through its list only: its internal name follows the list's. */
  const renameInList = (decl: VarDeclaration, list: string): void => {
    decl.names = decl.names.map((name) => {
      const own = decl.listRenames?.[name];
      if (own === undefined) return name;
      const renamed = listQualifiedName(list, own);
      const rest = { ...decl.listRenames };
      delete rest[name];
      decl.listRenames = { ...rest, [renamed]: own };
      return renamed;
    });
  };
  const rewriteGlobals = (blocks: readonly VarBlock[]): void => {
    for (const block of blocks) {
      const map = mapFor(block);
      if (map === undefined) continue;
      if (block.globalListName !== undefined) {
        const list = mappedListName(map, block.globalListName);
        if (list !== block.globalListName) {
          declaredListByBlock.set(block, block.globalListName);
          block.globalListName = list;
          for (const decl of block.declarations) renameInList(decl, list);
        }
      }
      for (const decl of block.declarations) {
        const originals = [...decl.names];
        decl.names = decl.names.map((n) => mappedGlobalName(map, n));
        if (decl.names.some((n, i) => n !== originals[i])) {
          declaredNamesByVar.set(decl, originals);
        }
        visit(decl, {
          map,
          shadow: new Set(),
          library: libraryOf(decl),
        });
      }
    }
  };
  rewriteGlobals(ast.globalVarBlocks);
  for (const config of ast.configurations) rewriteGlobals(config.varBlocks);
  const actionOwnerShadow = (
    action: ActionDeclaration,
  ): ReadonlySet<string> => {
    const written = action.owner;
    if (written === undefined) return new Set();
    const library = libraryOf(action);
    const fb = resolveSourceBase(written, library);
    if (fb !== undefined) return shadowForFb(fb);
    const upper = written.toUpperCase();
    const programs = ast.programs.filter((p) => p.name.toUpperCase() === upper);
    const program =
      programs.find(
        (p) => libraryOf(p)?.toUpperCase() === library?.toUpperCase(),
      ) ?? programs[0];
    return program === undefined ? new Set() : programShadowNames(program, ast);
  };
  for (const action of ast.actions) {
    const map = mapFor(action);
    if (map === undefined) continue;
    const ownerShadow = actionOwnerShadow(action);
    if (action.owner !== undefined) {
      action.owner = rewriteBaseName(map, action.owner);
    }
    visit(action, {
      map,
      shadow: ownerShadow,
      library: libraryOf(action),
    });
  }
}
