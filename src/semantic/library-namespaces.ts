// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library namespaces (feature library_namespaces): a library's POUs, types,
 * globals and enumerations named through its namespace, `NS.F(...)`,
 * `t : NS.TON`, `NS.G`, `NS.E.Member`. With the feature on, each qualified
 * name is replaced by the bare name before semantic analysis, so it is then
 * checked and generated as the bare name is; one naming a library's
 * declaration that another library's of the same name hides is replaced by
 * its renamed name instead (clash-renames.ts). A namespace is the manifest's
 * `stNamespace`, or for an archive without one its name with every character
 * other than a letter, digit or underscore as `_`. See docs/DIALECTS.md.
 */

import { blockNamed } from "../frontend/declaration-index.js";
import type {
  ActionDeclaration,
  AccessStep,
  ASTNode,
  CompilationUnit,
  ForStatement,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  MockFunctionStatement,
  MethodCallExpression,
  FunctionDeclaration,
  InterfaceDeclaration,
  ProgramDeclaration,
  Statement,
  TestFile,
  TypeReference,
  VarDeclaration,
  VariableExpression,
  VarBlock,
} from "../frontend/ast.js";
import type {
  LibraryGlobalEntry,
  LibraryManifest,
  LibraryTypeEntry,
  StlibArchive,
} from "../library/library-manifest.js";
import {
  STD_FUNCTIONS_LIBRARY,
  YIELDING_FUNCTIONS_LIBRARY,
} from "../library/library-manifest.js";
import type { LibraryGroupCompileMetadata } from "../library/library-group.js";
import { LibraryBlockResolver } from "../library/library-base.js";
import {
  bundledFormNames,
  type BundledForms,
} from "../library/bundled-forms.js";
import type { CompileError, SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { declaredPouNames } from "../backend/pou-naming.js";
import { isElementaryType } from "./type-registry.js";
import { INTEGER_TYPES } from "./calculation-type.js";
import { StdFunctionRegistry } from "./std-function-registry.js";
import { MemberLookup, type MemberNames } from "./library-member-names.js";
import {
  libraryDeclaredListOf,
  libraryDeclaredNameOf,
  libraryDeclaredNamesOf,
} from "../library/library-shared-declarations.js";
import { resolveFieldDeclaration } from "./type-utils.js";
import {
  addClashRename,
  clashRenameRefusal,
  clashRenameTakenBy,
  clashRenamedName,
  declaredBeside,
  sharesCppName,
  type ClashRenames,
} from "../library/clash-renames.js";

/** The vendors' libraries of the IEC 61131-3 standard blocks and FUNCTIONs. */
const STANDARD_LIBRARIES: ReadonlySet<string> = new Set([
  "TC2_STANDARD",
  "STANDARD",
]);

/** What those libraries declare, as far as the bundled ones have it. */
const STANDARD_NAMES: ReadonlySet<string> = new Set(
  (
    "TON TOF TP LTON LTOF LTP R_TRIG F_TRIG CTU CTD CTUD SR RS " +
    "CONCAT DELETE FIND INSERT LEFT LEN MID REPLACE RIGHT " +
    "WCONCAT WDELETE WFIND WINSERT WLEFT WLEN WMID WREPLACE WRIGHT"
  ).split(" "),
);

/** The bundled libraries that hold them here. */
const BUILT_IN_LIBRARIES: ReadonlySet<string> = new Set([
  STD_FUNCTIONS_LIBRARY,
  YIELDING_FUNCTIONS_LIBRARY,
]);

/** The ST namespace of a library archive (manifest `stNamespace`, else from its name). */
export function libraryStNamespace(archive: StlibArchive): string {
  const recorded = archive.manifest.stNamespace;
  return typeof recorded === "string" && recorded.length > 0
    ? recorded
    : stNamespaceOfName(archive.manifest.name);
}

/** The ST namespace a library name gives: non-identifier characters become `_`; a leading digit gets `_`. */
export function stNamespaceOfName(name: string): string {
  const sanitized = name.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[0-9]/.test(sanitized) ? `_${sanitized}` : sanitized;
}

/** A library's global variable list. */
interface NamespaceList {
  /** Its name as the library records it, for messages. */
  spelled: string;
  /** Upper-cased declared name of each variable -> the name the library exports it under. */
  variables: Map<string, string>;
  /** Upper-cased names of those that share theirs with an enumeration's value (separateEnumNames). */
  besideValues?: Set<string>;
}

/** Names starting with a list of a library's, lowered. */
interface ListAccess {
  path: string[];
  /** Nothing is left to lower. */
  settled: boolean;
  /** A namespace was written: the list only reaches its global past a local name. */
  forNamespace?: true;
  /** The path starts at a variable of this list of a sibling's, named bare. */
  ownList?: string;
  /** The path starts at a list of the sources that a local or global of its name hides. */
  hiddenList?: true;
  /** The list's library, where the access was refused. */
  library?: string;
}

interface NamespaceInfo {
  /** The library's name, for messages. */
  library: string;
  /** The namespace as the library records it, for messages. */
  spelled: string;
  /** Upper-cased names the library declares: POUs, types, globals. */
  names: Set<string>;
  /** Upper-cased enumeration names. */
  enums: Set<string>;
  /** Upper-cased enumeration name -> upper-cased member names. */
  enumMembers: Map<string, Set<string>>;
  /** Upper-cased names of its qualified_only enumerations, whose values no bare name reaches. */
  qualifiedOnlyEnums: Set<string>;
  /** Upper-cased FUNCTION and global names: what a qualified call can name. */
  functions: Set<string>;
  /** Upper-cased global names of an archive. */
  globals?: ReadonlySet<string>;
  /** Upper-cased names of an archive's types, blocks and INTERFACEs. */
  types?: ReadonlySet<string>;
  /** Upper-cased names the archive emits under a `cppName`. */
  cppNamed: Set<string>;
  /** Upper-cased declared type/interface/FB name -> emitted C++ name (`cppName`). */
  emittedTypeNames: Map<string, string>;
  /** Upper-cased declared global name -> emitted C++ name (`cppName`). */
  emittedValueNames: Map<string, string>;
  /** Upper-cased declared FUNCTION name -> emitted C++ name (`cppName`). */
  emittedFunctionNames: Map<string, string>;
  /** Its global variable lists that are told by name, by upper-cased name. */
  lists?: Map<string, NamespaceList>;
  /** A library of the compiled sources, not an external archive. */
  source?: true;
  /** First declaration span of a sibling library, when known. */
  span?: SourceSpan;
}

/** Emitted names of one shared declaration, by namespace kind. */
export interface SiblingEmittedName {
  types?: string;
  values?: string;
  functions?: string;
}

/** Namespace metadata of one sibling library built from its parsed declarations. */
export interface SiblingLibraryNamespace {
  name: string;
  stNamespace: string;
  /** Upper-cased top-level names the library declares, including lists. */
  declared: ReadonlySet<string>;
  names: ReadonlySet<string>;
  enums: ReadonlySet<string>;
  enumMembers?: ReadonlyMap<string, ReadonlySet<string>>;
  qualifiedOnlyEnums?: ReadonlySet<string>;
  functions: ReadonlySet<string>;
  nonFunctionNames: ReadonlySet<string>;
  cppNamed?: ReadonlySet<string>;
  /** Upper-cased declared name -> emitted C++ name, by declaration kind. */
  emittedNames?: ReadonlyMap<string, SiblingEmittedName>;
  /** Its global variable lists by upper-cased name, each with its variables. */
  lists?: ReadonlyMap<string, NamespaceList>;
  /** Span of the library's first parsed top-level declaration, when it has one. */
  span?: SourceSpan;
}

export interface LibraryNamespaceOptions {
  /** The feature library_namespaces is on. */
  enabled: boolean;
  /** The forms of its blocks the bundled library's names mean. */
  bundledForms?: BundledForms;
  /** Receives what is odd but usable. */
  warn?: (message: string, span: SourceSpan) => void;
  /** The message for a qualified name written without the feature. */
  featureMessage: (construct: string) => string;
  /** A test file: lower a known name even after reporting the missing feature, so no follow-ups follow. */
  lowerWhenDisabled?: boolean;
  /**
   * Filled with each library declaration a qualified name reaches past the
   * one its bare name resolves to: it is lowered to its renamed name
   * (see clash-renames.ts). Without it such a name is refused.
   */
  clashRenames?: ClashRenames;
  /** Declarations of the archives renamed beforehand, which `NS.X` still names. */
  renamedBefore?: ClashRenames;
  /** Declarations renamed whatever else names them, by library (`hiddenDeclarationRenames`). */
  renamedAnyway?: ClashRenames;
  /** Upper-cased variable names of the test files and the program compiled with them. */
  testVariables?: ReadonlySet<string>;
  /** The program is compiled already, with these renames: a name takes only one of them, or one its archives hold. */
  compiled?: ReadonlyMap<string, ReadonlySet<string>>;
  /** The feature named_global_lists: a library's list qualifies its variables. Absent: on. */
  globalLists?: {
    enabled: boolean;
    /** The message for `LIST.x` written without the feature. */
    featureMessage: (construct: string) => string;
  };
  /** The one library the sources are, whose namespace its own names may be qualified by. */
  own?: SiblingLibraryNamespace;
  /** Sibling libraries sharing a multi-library group compile. */
  siblings?: readonly SiblingLibraryNamespace[];
  /** Filled with each declaration of the sources that `NS.X` names past a variable X, by upper-cased library. */
  hiddenBySources?: Map<string, Set<string>>;
  /** Explicit logical source file -> owning library for a group compile. */
  sourceOwners?: ReadonlyMap<string, string>;
}

/** Add the variables of `block` to its list in `lists`. */
function addListVariables(
  lists: Map<string, NamespaceList>,
  block: VarBlock,
): void {
  if (block.globalListName === undefined) return;
  const upper = block.globalListName.toUpperCase();
  const list = lists.get(upper) ?? {
    spelled: block.globalListName,
    variables: new Map<string, string>(),
  };
  for (const decl of block.declarations) {
    for (const name of decl.names) {
      const declared = decl.listRenames?.[name.toUpperCase()] ?? name;
      list.variables.set(declared.toUpperCase(), name);
      if (block.enumWithName !== undefined) {
        (list.besideValues ??= new Set()).add(declared.toUpperCase());
      }
    }
  }
  lists.set(upper, list);
}

/**
 * Namespace metadata for each sibling library of a group compile, built from
 * the parsed top-level declarations owned by that library.
 */
export function buildSiblingLibraryNamespaces(
  ast: CompilationUnit,
  metadata: LibraryGroupCompileMetadata,
  emittedByLibrary?: ReadonlyMap<
    string,
    ReadonlyMap<string, SiblingEmittedName>
  >,
): SiblingLibraryNamespace[] {
  const canonical = new Map<string, string>();
  const ownerByFile = new Map<string, string>();
  for (const library of metadata.libraries) {
    canonical.set(library.name.toUpperCase(), library.name);
  }
  for (const entry of metadata.sourceOwners) {
    const library = canonical.get(entry.library.toUpperCase());
    if (library !== undefined) ownerByFile.set(entry.fileName, library);
  }
  interface SiblingSets {
    declared: Set<string>;
    names: Set<string>;
    enums: Set<string>;
    enumMembers: Map<string, Set<string>>;
    qualifiedOnlyEnums: Set<string>;
    functions: Set<string>;
    nonFunctionNames: Set<string>;
    lists: Map<string, NamespaceList>;
    span?: SourceSpan;
  }
  const sets = new Map<string, SiblingSets>();
  for (const library of metadata.libraries) {
    sets.set(library.name.toUpperCase(), {
      declared: new Set<string>(),
      names: new Set<string>(),
      enums: new Set<string>(),
      enumMembers: new Map<string, Set<string>>(),
      qualifiedOnlyEnums: new Set<string>(),
      functions: new Set<string>(),
      nonFunctionNames: new Set<string>(),
      lists: new Map<string, NamespaceList>(),
    });
  }
  const ownerOf = (node: {
    libraryOwner?: string;
    sourceSpan: SourceSpan;
  }): string | undefined => {
    const tagged =
      node.libraryOwner !== undefined
        ? canonical.get(node.libraryOwner.toUpperCase())
        : undefined;
    if (tagged !== undefined) return tagged;
    return node.sourceSpan.file !== undefined
      ? ownerByFile.get(node.sourceSpan.file)
      : undefined;
  };
  const target = (node: {
    libraryOwner?: string;
    sourceSpan: SourceSpan;
  }): SiblingSets | undefined => {
    const library = ownerOf(node);
    return library === undefined ? undefined : sets.get(library.toUpperCase());
  };
  const add = (
    node: { libraryOwner?: string; sourceSpan: SourceSpan },
    name: string,
    parts: {
      declared?: boolean;
      names?: boolean;
      functions?: boolean;
      nonFunctionNames?: boolean;
    },
  ): void => {
    const set = target(node);
    if (set === undefined) return;
    if (set.span === undefined) set.span = node.sourceSpan;
    const upper = name.toUpperCase();
    if (parts.declared !== false) set.declared.add(upper);
    if (parts.names === true) set.names.add(upper);
    if (parts.functions === true) set.functions.add(upper);
    if (parts.nonFunctionNames === true) set.nonFunctionNames.add(upper);
  };
  for (const program of ast.programs) {
    add(program, program.name, { declared: true });
  }
  for (const fn of ast.functions) {
    add(fn, fn.name, { names: true, functions: true });
  }
  for (const fb of ast.functionBlocks) {
    add(fb, fb.name, { names: true, nonFunctionNames: true });
  }
  for (const iface of ast.interfaces) {
    if (iface.library !== undefined) continue;
    add(iface, iface.name, { names: true, nonFunctionNames: true });
  }
  for (const type of ast.types) {
    if (type.systemType === true) continue;
    add(type, type.name, { names: true, nonFunctionNames: true });
    if (type.definition.kind === "EnumDefinition") {
      const targetSet = target(type);
      if (targetSet !== undefined) {
        const name = type.name.toUpperCase();
        targetSet.enums.add(name);
        if (type.qualifiedOnly === true) targetSet.qualifiedOnlyEnums.add(name);
        targetSet.enumMembers.set(
          name,
          new Set(type.definition.members.map((m) => m.name.toUpperCase())),
        );
      }
    }
  }
  for (const type of ast.referenceArrayAliases ?? []) {
    add(type, type.name, { names: true, nonFunctionNames: true });
  }
  for (const block of ast.globalVarBlocks) {
    if (block.globalListName !== undefined) {
      add(block, block.globalListName, { declared: true });
    }
    const lists = target(block)?.lists;
    if (lists !== undefined) addListVariables(lists, block);
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        add(decl, name, {
          names: true,
          functions: true,
          nonFunctionNames: true,
        });
      }
    }
  }
  for (const config of ast.configurations) {
    add(config, config.name, { declared: true });
    for (const block of config.varBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) add(decl, name, { declared: true });
      }
    }
  }
  return metadata.libraries.map((library) => {
    const set = sets.get(library.name.toUpperCase())!;
    const emitted = emittedByLibrary?.get(library.name.toUpperCase());
    return {
      name: library.name,
      stNamespace: library.stNamespace,
      declared: set.declared,
      names: set.names,
      enums: set.enums,
      enumMembers: set.enumMembers,
      qualifiedOnlyEnums: set.qualifiedOnlyEnums,
      functions: set.functions,
      nonFunctionNames: set.nonFunctionNames,
      lists: set.lists,
      ...(set.span !== undefined ? { span: set.span } : {}),
      ...(emitted !== undefined && emitted.size > 0
        ? { emittedNames: emitted }
        : {}),
    };
  });
}

/** The upper-cased names of the variables, other than globals, of `varBlocks`. */
function addVariableNames(
  names: Set<string>,
  varBlocks: readonly VarBlock[],
): void {
  for (const block of varBlocks) {
    if (block.blockType === "VAR_GLOBAL") continue;
    for (const decl of block.declarations) {
      for (const name of decl.names) names.add(name.toUpperCase());
    }
  }
}

/** The upper-cased names of the unit's variables other than globals, and of the members its blocks can inherit from `archives`. */
function variableNamesOf(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
): ReadonlySet<string> {
  const names = new Set<string>();
  walkAST(ast, (n) => {
    if (n.kind === "VarBlock") addVariableNames(names, [n as VarBlock]);
  });
  if (ast.functionBlocks.some((fb) => fb.extends !== undefined)) {
    for (const { manifest } of archives) {
      for (const fb of manifest.functionBlocks) {
        for (const v of [
          ...fb.inputs,
          ...fb.outputs,
          ...fb.inouts,
          ...(fb.locals ?? []),
        ]) {
          names.add(v.name.toUpperCase());
        }
      }
    }
  }
  return names;
}

/** The upper-cased variable names of `testFiles` and of the program they test; none without a test file. */
export function testVariableNames(
  testFiles: readonly TestFile[],
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
): ReadonlySet<string> {
  const names = new Set<string>(
    testFiles.length > 0 ? variableNamesOf(ast, archives) : [],
  );
  for (const file of testFiles) {
    addVariableNames(names, file.setup?.varBlocks ?? []);
    for (const test of file.testCases) addVariableNames(names, test.varBlocks);
  }
  return names;
}

/**
 * Replace each library-namespace-qualified name in `ast` by its bare name
 * (the feature on), or report it (the feature off). A namespace that names a
 * declaration of the sources (a variable, POU, type or global list) is not
 * taken as one.
 */
export function lowerLibraryNamespaces(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  options: LibraryNamespaceOptions,
): CompileError[] {
  const namespaces = new Map<string, NamespaceInfo>();
  const collidedNamespaces = new Set<string>();
  const errors: CompileError[] = [];
  const pushDiagnostic = (message: string, span?: SourceSpan): void => {
    errors.push({
      message,
      line: span?.startLine ?? 0,
      column: span?.startCol ?? 0,
      ...(span?.file !== undefined && span.file !== ""
        ? { file: span.file }
        : {}),
      severity: "error",
    });
  };
  const spanAt = (span: SourceSpan | undefined): string => {
    if (span === undefined) return "";
    const file =
      span.file !== undefined && span.file !== "" ? `${span.file}:` : "";
    return ` declared at ${file}${span.startLine}:${span.startCol}`;
  };
  /** The namespace `ns`, or that of the library whose declaration its `upper` is. */
  const declaringNamespace = (
    ns: string,
    upper: string,
  ): NamespaceInfo | undefined => {
    const info = namespaces.get(ns);
    const from = archives.find((a) => a.manifest.name === info?.library)
      ?.reexports?.[upper];
    if (from === undefined) {
      if (info?.source !== true) return info;
      if (info.names.has(upper) || info.functions.has(upper)) return info;
      // A part of a vendor's library in the sources: the rest is the dialect's
      const rest = archives.find(({ manifest: m }) =>
        m.standsFor?.some(
          (n) => n.toUpperCase() === info.library.toUpperCase(),
        ),
      );
      const dialects = [...namespaces.values()].find(
        (n) => n.library === rest?.manifest.name,
      );
      return dialects !== undefined &&
        (dialects.names.has(upper) || dialects.functions.has(upper))
        ? dialects
        : info;
    }
    return [...namespaces.values()].find((n) => n.library === from) ?? info;
  };
  /** The name the declaration `name` of `info` has since `renamedBefore`. */
  const renamedIn = (info: NamespaceInfo, name: string): string =>
    info.source !== true &&
    options.renamedBefore?.get(info.library)?.has(name.toUpperCase()) === true
      ? clashRenamedName(name, info.library)
      : name;
  /** The bundled libraries whose declarations a user library's replace. */
  const overridable = new Set(
    archives
      .filter(
        ({ manifest: m }) => m.isBuiltin && m.name !== STD_FUNCTIONS_LIBRARY,
      )
      .map((a) => a.manifest.name),
  );
  /** Each upper-cased name → the library whose declaration is used (the first). */
  const owner = new Map<string, string>();
  /** The same, among the libraries other than the standard functions'. */
  const libraryOwner = new Map<string, string>();
  /** Upper-cased names some archive declares as other than a FUNCTION. */
  const nonFunctionNames = new Set<string>();
  /** Of these, the names that may have members: more than a global of an elementary type. */
  const membersOf = new Set<string>();
  /** Of these, each global and its members, those of all libraries' together; undefined: not all are known. */
  const structMembers = new Map<string, MemberNames | undefined>();
  const memberLookup = new MemberLookup(undefined, archives);
  /** Upper-cased integer constants of the archives: `g.K` is the bit K of a global g. */
  const constants = new Set<string>();
  /** Upper-cased globals of the archives that have bits. */
  const withBits = new Set<string>();
  /** Upper-cased names a sibling library declares -> its library name. */
  const sourceOwnerByName = new Map<string, string>();
  const declaredByOwner = new Map<string, Set<string>>();
  const typeNamed = libraryTypeLookup(archives);
  for (const archive of archives) {
    const ns = libraryStNamespace(archive).toUpperCase();
    const m = archive.manifest;
    for (const d of [
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
      ...(m.globals ?? []),
    ]) {
      const upper = d.name.toUpperCase();
      nonFunctionNames.add(upper);
      if (!("type" in d)) {
        membersOf.add(upper);
        structMembers.set(upper, undefined);
      }
    }
    for (const g of m.globals ?? []) {
      const upper = g.name.toUpperCase();
      const type = elementaryTypeOfGlobal(g, m, typeNamed);
      if (type === undefined) {
        membersOf.add(upper);
        const members = memberLookup.ofGlobal(g, m);
        const before = structMembers.has(upper)
          ? structMembers.get(upper)
          : new Map<string, boolean>();
        structMembers.set(
          upper,
          members === undefined || before === undefined
            ? undefined
            : new Map([...before, ...members]),
        );
      } else if (INTEGER_TYPES[type] !== undefined) {
        withBits.add(upper);
        if (g.constant === true) constants.add(upper);
      }
    }
    const info = namespaces.get(ns) ?? {
      library: m.name,
      spelled: libraryStNamespace(archive),
      names: new Set<string>(),
      enums: new Set<string>(),
      enumMembers: new Map<string, Set<string>>(),
      qualifiedOnlyEnums: new Set<string>(),
      functions: new Set<string>(),
      cppNamed: new Set<string>(),
      emittedTypeNames: new Map<string, string>(),
      emittedValueNames: new Map<string, string>(),
      emittedFunctionNames: new Map<string, string>(),
    };
    for (const d of [...m.functions, ...(m.globals ?? [])]) {
      info.functions.add(d.name.toUpperCase());
    }
    info.globals = new Set((m.globals ?? []).map((g) => g.name.toUpperCase()));
    for (const g of m.globals ?? []) {
      if (typeof g.list !== "string") continue;
      info.lists ??= new Map<string, NamespaceList>();
      const list = info.lists.get(g.list.toUpperCase()) ?? {
        spelled: g.list,
        variables: new Map<string, string>(),
      };
      // One renamed beforehand is still written, and resolved, by its declared name
      const declared = [...(options.renamedBefore?.get(m.name) ?? [])].find(
        (n) => clashRenamedName(n, m.name) === g.name.toUpperCase(),
      );
      list.variables.set(
        (g.listVariable ?? declared ?? g.name).toUpperCase(),
        declared ?? g.name,
      );
      info.lists.set(g.list.toUpperCase(), list);
    }
    info.types = new Set(
      [...m.types, ...m.functionBlocks, ...(m.interfaces ?? [])].map((d) =>
        d.name.toUpperCase(),
      ),
    );
    const recordCppName = (
      d: { name: string; cppName?: string },
      kind: "type" | "value" | "function",
    ): void => {
      const upper = d.name.toUpperCase();
      if (d.cppName === undefined) return;
      info.cppNamed.add(upper);
      if (d.cppName.toUpperCase() === upper) return;
      if (kind === "type") info.emittedTypeNames.set(upper, d.cppName);
      else if (kind === "value") info.emittedValueNames.set(upper, d.cppName);
      else info.emittedFunctionNames.set(upper, d.cppName);
    };
    for (const d of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
      ...(m.globals ?? []),
    ]) {
      const upper = d.name.toUpperCase();
      info.names.add(upper);
      const before = owner.get(upper);
      // A user library's declaration replaces a bundled one (override-library.ts)
      const replaces =
        before !== undefined && !m.isBuiltin && overridable.has(before);
      if (before === undefined || replaces) owner.set(upper, m.name);
      if (
        (!libraryOwner.has(upper) || replaces) &&
        m.name !== STD_FUNCTIONS_LIBRARY
      ) {
        libraryOwner.set(upper, m.name);
      }
    }
    for (const d of m.functions) recordCppName(d, "function");
    for (const d of [
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
    ]) {
      recordCppName(d, "type");
    }
    for (const d of m.globals ?? []) recordCppName(d, "value");
    for (const t of m.types) {
      if (t.kind === "enum") {
        const upper = t.name.toUpperCase();
        info.enums.add(upper);
        if (t.qualifiedOnly === true) info.qualifiedOnlyEnums.add(upper);
        info.enumMembers.set(
          upper,
          new Set((t.members ?? []).map((m) => m.name.toUpperCase())),
        );
      }
    }
    namespaces.set(ns, info);
  }
  const archiveNames = new Set(libraryOwner.keys());
  // A dependency of the own library's namespace keeps it
  const own =
    options.own !== undefined &&
    !namespaces.has(options.own.stNamespace.toUpperCase())
      ? options.own
      : undefined;
  for (const sibling of [
    ...(options.siblings ?? []),
    ...(own !== undefined ? [own] : []),
  ]) {
    const ns = sibling.stNamespace.toUpperCase();
    const existing = namespaces.get(ns);
    if (
      existing !== undefined &&
      existing.library.toUpperCase() !== sibling.name.toUpperCase()
    ) {
      collidedNamespaces.add(ns);
      pushDiagnostic(
        `Library '${sibling.name}' declares stNamespace '${sibling.stNamespace}'${spanAt(sibling.span)}, ` +
          `which collides with library '${existing.library}' (stNamespace '${existing.spelled}'${spanAt(existing.span)}) ` +
          `in this multi-library group; rename one of them`,
        sibling.span,
      );
      continue;
    }
    const info = existing ?? {
      library: sibling.name,
      spelled: sibling.stNamespace,
      names: new Set<string>(),
      enums: new Set<string>(),
      enumMembers: new Map<string, Set<string>>(),
      qualifiedOnlyEnums: new Set<string>(),
      functions: new Set<string>(),
      cppNamed: new Set<string>(),
      emittedTypeNames: new Map<string, string>(),
      emittedValueNames: new Map<string, string>(),
      emittedFunctionNames: new Map<string, string>(),
      source: true as const,
      ...(sibling.span !== undefined ? { span: sibling.span } : {}),
    };
    if (existing !== undefined) {
      info.source = true;
      if (info.span === undefined && sibling.span !== undefined) {
        info.span = sibling.span;
      }
    }
    for (const name of sibling.functions) info.functions.add(name);
    for (const name of sibling.names) info.names.add(name);
    for (const name of sibling.enums) info.enums.add(name);
    for (const name of sibling.qualifiedOnlyEnums ?? []) {
      info.qualifiedOnlyEnums.add(name);
    }
    for (const [name, members] of sibling.enumMembers ?? []) {
      info.enumMembers.set(name.toUpperCase(), new Set(members));
    }
    for (const [name, list] of sibling.lists ?? []) {
      info.lists ??= new Map<string, NamespaceList>();
      if (!info.lists.has(name)) info.lists.set(name, list);
    }
    for (const name of sibling.cppNamed ?? []) info.cppNamed.add(name);
    for (const [name, emitted] of sibling.emittedNames ?? []) {
      const upper = name.toUpperCase();
      if (
        emitted.types !== undefined &&
        emitted.types.toUpperCase() !== upper
      ) {
        info.emittedTypeNames.set(upper, emitted.types);
      }
      if (
        emitted.values !== undefined &&
        emitted.values.toUpperCase() !== upper
      ) {
        info.emittedValueNames.set(upper, emitted.values);
      }
      if (
        emitted.functions !== undefined &&
        emitted.functions.toUpperCase() !== upper
      ) {
        info.emittedFunctionNames.set(upper, emitted.functions);
      }
    }
    let declared = declaredByOwner.get(sibling.name.toUpperCase());
    if (declared === undefined) {
      declared = new Set<string>();
      declaredByOwner.set(sibling.name.toUpperCase(), declared);
    }
    // Emitted under a name of its own, it leaves the bare name to a loaded library
    const besideArchive = (name: string): boolean =>
      archiveNames.has(name) &&
      (info.emittedTypeNames.has(name) ||
        info.emittedValueNames.has(name) ||
        info.emittedFunctionNames.has(name));
    for (const name of sibling.declared) {
      declared.add(name);
      if (!sourceOwnerByName.has(name) && !besideArchive(name)) {
        sourceOwnerByName.set(name, sibling.name);
      }
    }
    for (const name of sibling.names) {
      if (besideArchive(name)) continue;
      owner.set(name, sibling.name);
      if (sibling.name !== STD_FUNCTIONS_LIBRARY) {
        libraryOwner.set(name, sibling.name);
      }
    }
    namespaces.set(ns, info);
  }
  if (namespaces.size === 0) return [];
  // `Tc2_Standard.TON` without that library: of the one a dialect has for it
  for (const { manifest: m } of archives) {
    const info = [...namespaces.values()].find((n) => n.library === m.name);
    if (info === undefined || !m.isBuiltin) continue;
    // In a dialect that does not load it, it has no name to offer
    const declared = [...m.functions, ...m.functionBlocks];
    if (declared.every((d) => declaredBeside(d.name, m.name) !== d.name)) {
      continue;
    }
    for (const name of m.standsFor ?? []) {
      const ns = stNamespaceOfName(name).toUpperCase();
      if (!namespaces.has(ns)) namespaces.set(ns, info);
    }
  }

  // Names a qualifier could otherwise be: the sources' and every library's,
  // but a library FUNCTION's (a FUNCTION has no members: `LN.NEG`)
  const declared = sourceDeclaredNames(ast);
  const taken = new Set([...declared, ...nonFunctionNames]);
  const ownNamespace = own?.stNamespace.toUpperCase();
  const declaredBesideLists: ReadonlySet<string> =
    ownNamespace === undefined ? new Set() : sourceDeclaredNames(ast, false);
  if (
    options.enabled &&
    ownNamespace !== undefined &&
    !nonFunctionNames.has(ownNamespace) &&
    !declaredBesideLists.has(ownNamespace)
  ) {
    // Only a list has the library's name: `LA.x` is that list's x, else the library's
    taken.delete(ownNamespace);
  }
  const groupMode =
    options.siblings !== undefined || options.sourceOwners !== undefined;
  const emptyNames: ReadonlySet<string> = new Set();
  /** The answers of {@link takesOthersName}, and the names it looks among. */
  const othersNames = new Map<string, boolean>();
  const standardFunctions = new StdFunctionRegistry();
  let unitVariables: ReadonlySet<string> | undefined;
  const ownerOfSpan = (span: SourceSpan): string | undefined =>
    span.file !== undefined
      ? options.sourceOwners?.get(span.file)?.toUpperCase()
      : undefined;
  const declaredForSpan = (span: SourceSpan): ReadonlySet<string> => {
    if (!groupMode) return declared;
    const library = ownerOfSpan(span);
    return library === undefined
      ? declared
      : (declaredByOwner.get(library) ?? emptyNames);
  };
  /** Upper-cased names of the group's sources that are not only a list's. */
  const groupNames: ReadonlySet<string> = groupMode
    ? sourceDeclaredNames(ast, false)
    : emptyNames;
  const takenForSpan = (span: SourceSpan): ReadonlySet<string> => {
    if (!groupMode) return taken;
    const names = new Set([...declaredForSpan(span), ...nonFunctionNames]);
    const library = ownerOfSpan(span);
    for (const [ns, info] of options.enabled ? namespaces : []) {
      // As for one library alone: only a list has the library's name
      if (
        info.source === true &&
        info.library.toUpperCase() === library &&
        !nonFunctionNames.has(ns) &&
        !info.names.has(ns)
      ) {
        names.delete(ns);
      }
    }
    return names;
  };
  /** The globals of the group's sources that have members, as {@link structMembers}. */
  const groupStructs = new Map<string, MemberNames>();
  if (groupMode) {
    /** `LIBRARY:T` as declared → the name now, of each type two libraries declare. */
    const renamedTypes = new Map<string, string>();
    for (const t of [...ast.types, ...ast.functionBlocks, ...ast.interfaces]) {
      const written = libraryDeclaredNameOf(t);
      const library = ownerOfSpan(t.sourceSpan);
      if (written === undefined || library === undefined) continue;
      renamedTypes.set(`${library}:${written.toUpperCase()}`, t.name);
    }
    const lookup = new MemberLookup(ast, archives, (name) => {
      const [space, type] = name.toUpperCase().split(".").slice(-2);
      if (type === undefined) return undefined;
      const library = namespaces.get(space!)?.library.toUpperCase();
      return renamedTypes.get(`${library}:${type}`);
    });
    for (const d of ast.globalVarBlocks.flatMap((b) => b.declarations)) {
      const members = lookup.ofReference(d.type);
      if (members === undefined) continue;
      for (const n of d.names) {
        const upper = n.toUpperCase();
        groupStructs.set(
          upper,
          new Map([...(groupStructs.get(upper) ?? []), ...members]),
        );
      }
    }
  }
  const declaredOutsideLists = sourceDeclaredNames(ast, false);
  /** `LIBRARY:LIST.x` as declared, of each list of the sources → the list and variable now. */
  const listVariables = new Map<string, [string, string]>();
  const libraryKey = (span: SourceSpan): string =>
    groupMode ? (ownerOfSpan(span) ?? "") : "";
  for (const b of ast.globalVarBlocks) {
    if (b.globalListName === undefined) continue;
    const list = libraryDeclaredListOf(b) ?? b.globalListName;
    for (const d of b.declarations) {
      for (const [i, name] of d.names.entries()) {
        const declared =
          libraryDeclaredNamesOf(d)?.[i] ??
          d.listRenames?.[name.toUpperCase()] ??
          name;
        const library = libraryKey(d.sourceSpan);
        // A group's list accesses may be renamed already
        for (const known of [
          `${list}.${declared}`,
          `${b.globalListName}.${name}`,
        ]) {
          listVariables.set(`${library}:${known}`.toUpperCase(), [
            b.globalListName,
            name,
          ]);
        }
      }
    }
  }
  /** Whether the library or program at `span` declares `name` other than as a list. */
  const declaresBesideLists = (name: string, span: SourceSpan): boolean => {
    if (!groupMode) return declaredOutsideLists.has(name);
    const library = ownerOfSpan(span);
    return [...namespaces.values()].some(
      (n) => n.library.toUpperCase() === library && n.names.has(name),
    );
  };
  /** `list.member` of a list of the library or program at `span`, by the names it has now. */
  const ownListVariable = (
    list: string,
    member: string,
    span: SourceSpan,
  ): [string, string] | undefined =>
    listVariables.get(`${libraryKey(span)}:${list}.${member}`.toUpperCase());
  const formNames = bundledFormNames(archives, options.bundledForms ?? {});
  /** What the bundled library's `name` is lowered to: a counter's form with WORD values, say. */
  const bundledName = (name: string): string =>
    formNames.get(name.toUpperCase()) ?? name;
  // A bare name is the sources' or another library's first
  const blockNames = new Set(
    [
      ...ast.programs,
      ...ast.functions,
      ...ast.functionBlocks,
      ...ast.interfaces,
      ...ast.types,
    ].map((d) => d.name.toUpperCase()),
  );
  const bareFormNames = new Map(
    [...formNames].filter(
      ([upper]) =>
        !blockNames.has(upper) &&
        ![...namespaces.values()].some(
          (n) => n.names.has(upper) && !BUILT_IN_LIBRARIES.has(n.library),
        ),
    ),
  );
  /** Each renamed name → the library and upper-cased name it was lowered from. */
  const renamedDeclarations = new Map<
    string,
    { library: string; upper: string }
  >();
  const report = (message: string, span: SourceSpan): void => {
    pushDiagnostic(message, span);
  };

  /** The compiler's own standard block or FUNCTION `upper` is that of `info`, whose archive lacks it. */
  const standsForStandard = (info: NamespaceInfo, upper: string): boolean =>
    !info.names.has(upper) &&
    STANDARD_NAMES.has(upper) &&
    STANDARD_LIBRARIES.has(info.library.toUpperCase()) &&
    BUILT_IN_LIBRARIES.has(owner.get(upper) ?? "") &&
    // Another library's block of the name replaces the bundled one
    ![...namespaces.values()].some(
      (n) => n.names.has(upper) && !BUILT_IN_LIBRARIES.has(n.library),
    );

  /** `LA.LB.T`: LA is a library that references LB, whose T is meant. */
  const checkOuterNamespaces = (type: TypeReference): void => {
    const { outerNamespaces: outer, sourceSpan: span } = type;
    if (outer === undefined || !options.enabled) return;
    delete type.outerNamespaces;
    const inner = (type.elementTypeName ?? type.name)
      .replace(/^(__INLINE_ARRAY_|__VLA_\d+D_)/, "")
      .split(".")[0]!;
    checkNamespacePath([...outer, inner], span);
  };

  /** Each namespace of `path` is one the library before it references. */
  const checkNamespacePath = (
    path: readonly string[],
    span: SourceSpan,
  ): void => {
    for (const [i, name] of path.slice(0, -1).entries()) {
      const info = namespaces.get(name.toUpperCase());
      const next = path[i + 1]!;
      if (info === undefined) {
        report(`No library has the namespace '${name}'`, span);
        return;
      }
      const archive = archives.find((a) => a.manifest.name === info.library);
      const target = namespaces.get(next.toUpperCase())?.library;
      if (
        archive !== undefined &&
        !(archive.dependencies ?? []).some(
          (d) => d.name.toUpperCase() === target?.toUpperCase(),
        )
      ) {
        // A stub's archive may list no dependencies: the name is found all the same
        options.warn?.(
          `Library ${info.library} (namespace '${info.spelled}') references no library with the namespace '${next}'`,
          span,
        );
      }
    }
  };

  /** Spans of names written `LA.LB.X`: a variable named LB does not hide that LB. */
  const throughOuter = new WeakSet<SourceSpan>();

  /** Whether a variable or declaration in reach at `span` is named like namespace `ns`. */
  const hidden = (
    ns: string,
    span: SourceSpan,
    locals: ReadonlySet<string>,
    /** What follows it. */
    member: string,
    /** `ns.member(...)`: no variable of an elementary type is called. */
    called = false,
  ): boolean =>
    !throughOuter.has(span) &&
    (locals.has(ns) ||
      // `g.0` is a bit, and names nothing of a library
      /^\d/.test(member) ||
      siblingMember(ns, member.toUpperCase(), span, called) ||
      (takenForSpan(span).has(ns) &&
        !pastOwnList(ns, member.toUpperCase(), span) &&
        !reachesPastValue(ns, member.toUpperCase(), span, called)));
  /** Whether only the own list is called `ns` too, and `member` is the library's. */
  const pastOwnList = (
    ns: string,
    member: string,
    span: SourceSpan,
  ): boolean => {
    const info = namespaces.get(ns);
    return (
      options.enabled &&
      info !== undefined &&
      (info.names.has(member) || info.lists?.has(member) === true) &&
      !nonFunctionNames.has(ns) &&
      !declaresBesideLists(ns, span) &&
      ownListVariable(ns, member, span) === undefined
    );
  };
  /** Whether `member`, or a call of it, is certainly none of `members`. */
  const pastMembers = (
    members: MemberNames | undefined,
    member: string,
    called: boolean,
  ): boolean =>
    members !== undefined &&
    (!members.has(member) || (called && members.get(member) === false));
  /** Whether `ns.member` is a member of another group library's STRUCT global `ns`. */
  const siblingMember = (
    ns: string,
    member: string,
    span: SourceSpan,
    called: boolean,
  ): boolean => {
    const found = groupStructs.get(ns)?.get(member);
    if (found === undefined || (called && !found)) return false;
    const info = namespaces.get(ns);
    return (
      info?.library.toUpperCase() !== ownerOfSpan(span) ||
      !(
        info?.names.has(member) ||
        ownListVariable(ns, member, span) !== undefined
      )
    );
  };
  const bitsWarned = new WeakSet<SourceSpan>();
  /**
   * `ns.member` where only a library's global is called `ns` too, and it is of
   * an elementary type or a STRUCT without that member, or `ns` is the own
   * library's list: the library's declaration is meant.
   */
  const reachesPastValue = (
    ns: string,
    member: string,
    span: SourceSpan,
    called: boolean,
  ): boolean => {
    const info = namespaces.get(ns);
    if (info === undefined || !options.enabled || !nonFunctionNames.has(ns)) {
      return false;
    }
    const isOwn = groupMode
      ? info.library.toUpperCase() === ownerOfSpan(span)
      : ns === ownNamespace;
    if (
      membersOf.has(ns) &&
      !pastMembers(structMembers.get(ns), member, called) &&
      !(isOwn && info.lists?.get(ns)?.variables.has(member) === true)
    ) {
      return false;
    }
    // A list of the library's own name is no declaration of it
    if (isOwn ? info.names.has(ns) : declaresBesideLists(ns, span)) {
      return false;
    }
    const enumValue = [...info.enumMembers].some(
      ([type, members]) =>
        members.has(member) && !info.qualifiedOnlyEnums.has(type),
    );
    const reaches =
      enumValue || info.names.has(member) || info.lists?.has(member) === true;
    // A type, a FUNCTION or a value with members is in no doubt
    const plainValue =
      enumValue ||
      (info.globals?.has(member) === true && !membersOf.has(member));
    if (
      reaches &&
      plainValue &&
      withBits.has(ns) &&
      constants.has(member) &&
      !bitsWarned.has(span)
    ) {
      bitsWarned.add(span);
      options.warn?.(
        `'${ns}.${member}' is the '${member}' of library ${info.library}, not a bit of the global variable '${ns}'`,
        span,
      );
    }
    return reaches;
  };

  /** Spans of names reached through a library's list: no namespace was written there. */
  const throughList = new WeakSet<SourceSpan>();

  /**
   * `LIST.x...` or `NS.LIST.x...` of a library's global variable list as
   * `NS.<global>...`; a list of the sources stays, as `LIST.x...`. Undefined
   * where `path` names no such list; `settled`: nothing is left to lower.
   */
  const throughListName = (
    path: readonly string[],
    span: SourceSpan,
    locals: ReadonlySet<string>,
  ): ListAccess | undefined => {
    const [first, second, third] = path;
    if (first === undefined || second === undefined) return undefined;
    const upper = first.toUpperCase();
    const member = second.toUpperCase();
    // The own list comes before another library's global of its name
    if (
      options.enabled &&
      options.globalLists?.enabled !== false &&
      !locals.has(upper) &&
      (groupNames.has(upper) || nonFunctionNames.has(upper)) &&
      !declaresBesideLists(upper, span) &&
      (groupMode
        ? namespaces.get(upper)?.library.toUpperCase() !== ownerOfSpan(span)
        : upper !== ownNamespace) &&
      ownListVariable(upper, member, span) !== undefined
    ) {
      return {
        path: [...ownListVariable(upper, member, span)!, ...path.slice(2)],
        settled: true,
        hiddenList: true,
      };
    }
    if (hidden(upper, span, locals, second) || collidedNamespaces.has(upper)) {
      return undefined;
    }
    const space = declaringNamespace(upper, member);
    const listed =
      space?.source === true
        ? space.lists?.get(upper)?.variables.get(member)
        : undefined;
    if (listed !== undefined) {
      // A list named like its library: `LA.g` is the library's global g either way
      if (options.enabled && listed.toUpperCase() === member) {
        if (!locals.has(member)) return undefined;
        // Without lists the library's g is reached by a C++ name of its own
        if (
          options.globalLists?.enabled === false &&
          (options.hiddenBySources !== undefined ||
            space?.emittedValueNames.has(member) === true)
        ) {
          return undefined;
        }
        const emitted = space?.emittedValueNames.get(member) ?? second;
        return {
          path: [first, emitted, ...path.slice(2)],
          settled: true,
          forNamespace: true,
        };
      }
      return { path: [...path], settled: true };
    }
    // `LB.g` of a sibling whose g has the name of another library's enumeration value
    if (
      space?.source === true &&
      !space.names.has(member) &&
      ![...space.enumMembers].some(
        ([type, members]) =>
          members.has(member) && !space.qualifiedOnlyEnums.has(type),
      )
    ) {
      const beside = [...(space.lists?.values() ?? [])].filter(
        (l) => l.besideValues?.has(member) === true,
      );
      if (beside.length === 1) {
        if (!options.enabled) {
          report(
            options.featureMessage(
              `Qualifying '${second}' by the namespace of library ${space.library}`,
            ),
            span,
          );
        }
        return {
          path: path.slice(1),
          settled: true,
          ownList: beside[0]!.spelled,
        };
      }
    }
    if (space?.names.has(member) === true) {
      // `LA.g` of the own library, or another of the group, beside a local g:
      // the list reaches it, unless another library has one of its name
      const list =
        (upper === ownNamespace || (groupMode && space.source === true)) &&
        locals.has(member) &&
        options.enabled
          ? [...(space.lists ?? [])].find(
              ([name, l]) =>
                l.variables.has(member) &&
                !locals.has(name) &&
                !(groupMode ? groupNames : declaredBesideLists).has(name) &&
                ![...namespaces.values()].some(
                  (n) =>
                    n !== space &&
                    n.source === true &&
                    n.lists?.has(name) === true,
                ),
            )
          : undefined;
      return list === undefined
        ? undefined
        : {
            path: [
              list[1].spelled,
              space.emittedValueNames.get(member) ?? second,
              ...path.slice(2),
            ],
            settled: true,
            forNamespace: true,
            // A loaded library's declaration of the list's name is not meant
            ...(owner.has(list[0]) ? { hiddenList: true as const } : {}),
          };
    }
    const inSpace = space?.lists?.get(member);
    if (inSpace !== undefined && third !== undefined) {
      if (!options.enabled) return undefined;
      if (space?.source === true) {
        return {
          path: path.slice(1),
          settled: true,
          ...(locals.has(member) ||
          owner.has(member) ||
          (groupMode ? groupNames : declaredBesideLists).has(member)
            ? { hiddenList: true as const }
            : {}),
        };
      }
      return listVariable([space!], member, path.slice(1), span);
    }
    // Of a list and a namespace of one name, the namespace reports what neither has
    const having = [...namespaces.values()].filter((n) => {
      const list = n.source === true ? undefined : n.lists?.get(upper);
      return (
        list !== undefined &&
        (space === undefined || list.variables.has(member))
      );
    });
    return having.length === 0
      ? undefined
      : listVariable(having, upper, path, span);
  };

  /** `list.x...` in `path` as `NS.<global>...`, `list` being one of `owners`; reported where it is none's. */
  const listVariable = (
    owners: readonly NamespaceInfo[],
    list: string,
    path: readonly string[],
    span: SourceSpan,
  ): ListAccess => {
    const refused = {
      path: [...path],
      settled: true,
      library: owners[0]!.library,
    };
    const member = path[1]!;
    const spelled = owners[0]!.lists!.get(list)!.spelled;
    if (options.globalLists?.enabled === false) {
      report(
        options.globalLists.featureMessage(
          `Global variable list access '${spelled}.${member}'`,
        ),
        span,
      );
      refusedLists.add(span);
    }
    const found = owners.flatMap((info) => {
      const name = info.lists!.get(list)!.variables.get(member.toUpperCase());
      return name === undefined ? [] : [{ info, name }];
    });
    const [at] = found;
    if (at === undefined) {
      if (!refusedLists.has(span)) {
        report(
          `'${member}' is not a variable of global variable list '${spelled}' of library ${owners.map((o) => o.library).join(" or ")}`,
          span,
        );
        refusedLists.add(span);
      }
      return refused;
    }
    if (found.length > 1) {
      if (!refusedLists.has(span)) {
        report(
          `'${spelled}.${member}' is in the global variable lists '${spelled}' of the libraries ${found.map((f) => f.info.library).join(" and ")}; qualify it as ${found.map((f) => `${f.info.spelled}.${spelled}.${member}`).join(" or ")}`,
          span,
        );
        refusedLists.add(span);
      }
      return refused;
    }
    throughList.add(span);
    throughOuter.add(span);
    return {
      path: [at.info.spelled, at.name, ...path.slice(2)],
      settled: false,
    };
  };

  /** Spans of list accesses reported here. */
  const refusedLists = new WeakSet<SourceSpan>();

  /** {@link throughListName} of the names `v` starts with; true when nothing is left to lower. */
  const lowerListVariable = (
    v: VariableExpression,
    locals: ReadonlySet<string>,
  ): boolean => {
    if (v.typedLiteral === true) return false;
    const chain = v.accessChain;
    const dotted =
      chain === undefined
        ? v.fieldAccess.length
        : chain.findIndex((step) => step.kind !== "field");
    const fields = v.fieldAccess.slice(0, dotted < 0 ? undefined : dotted);
    const written = [v.name, ...fields];
    const at = throughListName(written, v.sourceSpan, locals);
    if (at === undefined) return false;
    // Refused: no undeclared name is reported for it too
    if (at.library !== undefined) v.libraryQualified = at.library;
    if (at.forNamespace === true) v.listForNamespace = true;
    if (at.ownList !== undefined) v.ownList = at.ownList;
    if (at.hiddenList === true) {
      v.globalDot = v.sourceSpan;
      v.namesList = true;
    }
    const [name, ...rest] = at.path;
    v.name = name!;
    v.fieldAccess = [...rest, ...v.fieldAccess.slice(fields.length)];
    if (chain !== undefined) {
      const steps: AccessStep[] = [
        ...rest.map((field) => ({ kind: "field" as const, name: field })),
        ...chain.slice(fields.length),
      ];
      if (steps.length > 0) v.accessChain = steps;
      else delete v.accessChain;
    }
    return at.settled;
  };

  /** How many names lead `path` before its last namespace: 1 of `LA.LB.T`, 0 of `LB.T`. */
  const outerNamespaceCount = (
    path: readonly string[],
    span: SourceSpan,
    locals: ReadonlySet<string>,
  ): number => {
    const first = path[0]!.toUpperCase();
    if (
      !options.enabled ||
      !namespaces.has(first) ||
      path[1] === undefined ||
      hidden(first, span, locals, path[1])
    ) {
      return 0;
    }
    /** Whether `path[at]` is a declaration or a list of the library `path[at - 1]`. */
    const isMember = (at: number): boolean => {
      const info = namespaces.get(path[at - 1]!.toUpperCase());
      const upper = path[at]!.toUpperCase();
      return (
        info?.names.has(upper) === true ||
        info?.lists?.get(upper)?.variables.has(path[at + 1]!.toUpperCase()) ===
          true
      );
    };
    let count = 0;
    while (
      count + 2 < path.length &&
      namespaces.has(path[count + 1]!.toUpperCase()) &&
      !isMember(count + 1)
    ) {
      count += 1;
    }
    if (count > 0) {
      checkNamespacePath(path.slice(0, count + 1), span);
      throughOuter.add(span);
    }
    return count;
  };

  /** `LA.LB.X` as `LB.X`; see {@link outerNamespaceCount}. */
  const dropOuterNamespaces = (
    v: VariableExpression,
    locals: ReadonlySet<string>,
  ): void => {
    const chain = v.accessChain;
    const dotted =
      chain === undefined
        ? v.fieldAccess.length
        : chain.findIndex((step) => step.kind !== "field");
    const fields = v.fieldAccess.slice(0, dotted < 0 ? undefined : dotted);
    const count = outerNamespaceCount(
      [v.name, ...fields],
      v.sourceSpan,
      locals,
    );
    if (count === 0) return;
    v.name = fields[count - 1]!;
    v.fieldAccess = v.fieldAccess.slice(count);
    if (chain !== undefined) v.accessChain = chain.slice(count);
  };

  /**
   * The bare name for `ns.name`, or undefined (not a namespace, or refused).
   * `locals` are the variable names of the POU the reference is in.
   */
  const resolve = (
    ns: string,
    declaredName: string,
    span: SourceSpan,
    locals: ReadonlySet<string>,
    expected: "type" | "call" | "value" = "value",
  ): string | undefined => {
    const nsUpper = ns.toUpperCase();
    const info = declaringNamespace(nsUpper, declaredName.toUpperCase());
    const name =
      info === undefined ? declaredName : renamedIn(info, declaredName);
    const ownDeclared = declaredForSpan(span);
    if (
      info === undefined ||
      collidedNamespaces.has(nsUpper) ||
      hidden(nsUpper, span, locals, declaredName, expected === "call")
    ) {
      return undefined;
    }
    const upper = name.toUpperCase();
    // `Tc2_System.MEMCPY`: by the vendor's name of the library, where written so
    const vendorName = archives
      .find((a) => a.manifest.name === info.library)
      ?.manifest.standsFor?.find((n) => n.toUpperCase() === nsUpper);
    const written = `${vendorName ?? info.spelled}.${declaredName}`;
    if (!options.enabled && !throughList.has(span)) {
      report(
        options.featureMessage(
          `Qualifying '${name}' by the namespace of library ${info.library}`,
        ),
        span,
      );
      if (
        options.lowerWhenDisabled === true &&
        info.names.has(upper) &&
        (groupMode || !ownDeclared.has(upper)) &&
        !locals.has(upper)
      ) {
        return info.library === YIELDING_FUNCTIONS_LIBRARY
          ? bundledName(name)
          : name;
      }
      return undefined;
    }
    // Under a name of its own, no declaration called CTU hides it
    const formName =
      info.library === YIELDING_FUNCTIONS_LIBRARY
        ? formNames.get(upper)
        : undefined;
    if (formName !== undefined) {
      renamedDeclarations.set(formName, {
        library: info.library,
        upper: formName,
      });
      return formName;
    }
    if (
      standsForStandard(info, upper) &&
      !locals.has(upper) &&
      !ownDeclared.has(upper)
    ) {
      return bundledName(name);
    }
    if (!info.names.has(upper)) {
      report(
        `Library ${info.library} (namespace '${info.spelled}') declares no '${name}'`,
        span,
      );
      return undefined;
    }
    const recordedEmitted =
      expected === "type"
        ? (info.emittedTypeNames.get(upper) ??
          // The C++ name of a global beside the type is not the type's
          (info.types?.has(upper) === true
            ? undefined
            : (info.emittedValueNames.get(upper) ??
              info.emittedFunctionNames.get(upper))))
        : expected === "call"
          ? (info.emittedFunctionNames.get(upper) ??
            info.emittedValueNames.get(upper) ??
            info.emittedTypeNames.get(upper))
          : (info.emittedValueNames.get(upper) ??
            info.emittedFunctionNames.get(upper) ??
            info.emittedTypeNames.get(upper));
    if (info.source === true && locals.has(upper)) {
      if (
        recordedEmitted !== undefined &&
        !locals.has(recordedEmitted.toUpperCase())
      ) {
        renamedDeclarations.set(recordedEmitted, {
          library: info.library,
          upper,
        });
        return recordedEmitted;
      }
      const library = info.library.toUpperCase();
      const found = options.hiddenBySources?.get(library) ?? new Set<string>();
      options.hiddenBySources?.set(library, found.add(upper));
    }
    const refOwner = ownerOfSpan(span);
    const selfTarget =
      nsUpper === ownNamespace ||
      (refOwner !== undefined &&
        info.library.toUpperCase() === refOwner.toUpperCase());
    if (
      locals.has(upper) ||
      isRenamedAnyway(info.library, upper) ||
      (!groupMode && ownDeclared.has(upper) && !selfTarget)
    ) {
      const hidden = archives.find((a) => a.manifest.name === info.library);
      if (
        options.clashRenames !== undefined &&
        hidden !== undefined &&
        info.library !== STD_FUNCTIONS_LIBRARY &&
        clashRenameRefusal(hidden, upper, archives, true) === undefined &&
        clashRenameTakenBy(archives, upper, info.library) === undefined &&
        !ownDeclared.has(clashRenamedName(upper, info.library))
      ) {
        return renameBeside(info.library, upper, written, span);
      }
      report(
        `'${written}' names the '${name}' of library ${info.library}, which a declaration of the same name hides here`,
        span,
      );
      return undefined;
    }
    if (groupMode && info.source !== true) {
      const siblingOwner = sourceOwnerByName.get(upper);
      if (
        siblingOwner !== undefined &&
        siblingOwner.toUpperCase() !== (refOwner ?? "")
      ) {
        report(
          `'${written}' names the '${name}' of library ${info.library}, but sibling library ${siblingOwner} declares '${name}' in this group`,
          span,
        );
        return undefined;
      }
    }
    const owning = archives.find((a) => a.manifest.name === info.library);
    const firstOwner = owner.get(upper);
    // `shr` is `SHR_` in C++, which a local or another declaration may be called
    const emittedUpper = recordedEmitted?.toUpperCase();
    const isOthersName =
      emittedUpper !== undefined &&
      emittedUpper !== upper &&
      owning !== undefined &&
      isGlobalOf(info.library, upper) &&
      (locals.has(emittedUpper) ||
        isDeclaredElsewhere(info.library, emittedUpper));
    // Its C++ name is an earlier library's too (`MID__L`, `SQRT_`): renamed beside it
    if (
      recordedEmitted !== undefined &&
      owning !== undefined &&
      (sharesCppName(archives, owning, upper) ||
        (firstOwner !== info.library &&
          firstOwner !== STD_FUNCTIONS_LIBRARY)) &&
      options.clashRenames !== undefined &&
      clashRenameRefusal(owning, upper, archives) === undefined &&
      clashRenameTakenBy(archives, upper, info.library) === undefined
    ) {
      return renameBeside(info.library, upper, written, span);
    }
    if (recordedEmitted !== undefined) {
      if (isOthersName) {
        report(
          `'${written}' names the '${name}' of library ${info.library}, whose C++ name ${recordedEmitted} another declaration here has; rename that one`,
          span,
        );
        return undefined;
      }
      renamedDeclarations.set(recordedEmitted, {
        library: info.library,
        upper,
      });
      return recordedEmitted;
    }
    const used = owner.get(upper);
    // A declaration emitted under its cppName is qualified past a standard function of its name
    const pastStandard =
      used === STD_FUNCTIONS_LIBRARY &&
      info.cppNamed.has(upper) &&
      libraryOwner.get(upper) === info.library;
    if (used !== undefined && used !== info.library && !pastStandard) {
      // Renamed beside the first library's, unless that one is the standard functions'
      const archive = archives.find((a) => a.manifest.name === info.library);
      const renamable =
        used !== STD_FUNCTIONS_LIBRARY &&
        archive !== undefined &&
        clashRenameRefusal(archive, upper, archives) === undefined;
      // Its new name taken: refused here, so analysis never binds it to the other declaration
      const takenBy = renamable
        ? (clashRenameTakenBy(archives, upper, info.library) ??
          (ownDeclared.has(clashRenamedName(upper, info.library))
            ? "the sources"
            : undefined))
        : undefined;
      if (takenBy !== undefined) {
        report(
          `'${written}' names the '${name}' of library ${info.library}, which needs a C++ name of its own ` +
            `beside library ${used}'s, but ${takenBy === "the sources" ? takenBy : `library ${takenBy}`} declares the name it would take`,
          span,
        );
        return undefined;
      }
      if (renamable && options.clashRenames !== undefined) {
        return renameBeside(info.library, upper, written, span);
      }
      report(
        `'${written}' names the '${name}' of library ${info.library}, but library ${used} also declares '${name}' and its one is used; a name two libraries declare cannot be qualified`,
        span,
      );
      return undefined;
    }
    return name;
  };

  /**
   * Report a variable named `X__LB` where a library LB declares X: LB's X has
   * that C++ name beside another X. Ed. 3 (6.1.2) and TwinCAT allow no such name.
   */
  function refuseVariablesNamedLikeRenames(): void {
    walkAST(ast, (n) => {
      if (n.kind !== "VarBlock") return;
      const block = n as VarBlock;
      if (/^VAR_(GLOBAL|EXTERNAL)$/.test(block.blockType)) return;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const upper = name.toUpperCase();
          if (!upper.includes("__") || upper.startsWith("__")) continue;
          for (const info of namespaces.values()) {
            const declaredName = declaredBeside(upper, info.library);
            if (
              declaredName === upper ||
              (!info.names.has(declaredName) && !info.names.has(upper))
            ) {
              continue;
            }
            report(
              `'${name}' is the name the compiler gives the '${declaredName}' of library ${info.library}; rename the variable: a name may not contain two consecutive underscores`,
              decl.sourceSpan,
            );
            break;
          }
        }
      }
    });
  }

  /** Whether `upper` is a global of the archive `library`. */
  function isGlobalOf(library: string, upper: string): boolean {
    return [...namespaces.values()].some(
      (n) => n.library === library && n.globals?.has(upper) === true,
    );
  }

  /** Whether `upper` is a FUNCTION of the archive `library`. */
  function isFunctionOf(library: string, upper: string): boolean {
    return [...namespaces.values()].some(
      (n) => n.library === library && n.functions.has(upper),
    );
  }

  /** Whether the sources or a library other than `library` declare `upper`. */
  function isDeclaredElsewhere(library: string, upper: string): boolean {
    return (
      declared.has(upper) ||
      [...namespaces.values()].some(
        (n) => n.library !== library && n.names.has(upper),
      )
    );
  }

  /**
   * Whether the C++ name of the loaded `library`'s global `upper` (`SHR_` of
   * `shr`) is another declaration's or any block's variable. Decided once for
   * the unit, so that every use takes the same name.
   */
  function takesOthersName(library: string, upper: string): boolean {
    const key = `${library}.${upper}`;
    const known = othersNames.get(key);
    if (known !== undefined) return known;
    const archive = archives.find((a) => a.manifest.name === library);
    const emitted = archive?.manifest.globals
      ?.find((g) => g.name.toUpperCase() === upper)
      ?.cppName?.toUpperCase();
    const isVariable = (cpp: string): boolean =>
      (unitVariables ??= variableNamesOf(ast, archives)).has(cpp) ||
      options.testVariables?.has(cpp) === true;
    const taken =
      archive !== undefined &&
      options.enabled &&
      options.compiled === undefined &&
      options.clashRenames !== undefined &&
      emitted !== undefined &&
      emitted !== upper &&
      (isDeclaredElsewhere(library, emitted) || isVariable(emitted)) &&
      !declared.has(clashRenamedName(upper, library)) &&
      !isVariable(clashRenamedName(upper, library)) &&
      clashRenameRefusal(archive, upper, archives, true) === undefined &&
      clashRenameTakenBy(archives, upper, library) === undefined;
    othersNames.set(key, taken);
    return taken;
  }

  /** Whether a use elsewhere renames `library`'s `upper`: every other use takes the new name too. */
  function isRenamedAnyway(library: string, upper: string): boolean {
    return (
      options.renamedAnyway?.get(library)?.has(upper) === true ||
      takesOthersName(library, upper) ||
      // A global or FUNCTION of a compiled program has the one name its uses were given
      (options.compiled?.get(library)?.has(upper) === true &&
        (isGlobalOf(library, upper) || isFunctionOf(library, upper)))
    );
  }

  /** Library `library`'s `upper` under its name beside another declaration; undefined (reported) where a compiled program lacks it. */
  function renameBeside(
    library: string,
    upper: string,
    written: string,
    span: SourceSpan,
  ): string | undefined {
    const renamed = clashRenamedName(upper, library);
    const manifest = archives.find(
      (a) => a.manifest.name === library,
    )?.manifest;
    if (
      options.compiled !== undefined &&
      options.compiled.get(library)?.has(upper) !== true &&
      ![
        ...(manifest?.types ?? []),
        ...(manifest?.functionBlocks ?? []),
        ...(manifest?.functions ?? []),
        ...(manifest?.interfaces ?? []),
        ...(manifest?.globals ?? []),
      ].some((d) => (d.cppName ?? d.name).toUpperCase() === renamed)
    ) {
      report(
        `'${written}' names a declaration of library ${library} beside another '${upper}': a test file can name it only where the program's sources write '${written}' too`,
        span,
      );
      return undefined;
    }
    addClashRename(options.clashRenames!, library, upper);
    renamedDeclarations.set(renamed, { library, upper });
    return renamed;
  }

  // A qualified call names a FUNCTION; a TYPE or FUNCTION_BLOCK is refused
  const reportTypeCall = (
    info: NamespaceInfo,
    ns: string,
    name: string,
    span: SourceSpan,
  ): void => {
    report(
      `'${ns}.${name}' calls '${name}' of library ${info.library}, which is not a FUNCTION`,
      span,
    );
  };

  /** `NS.Value`: the one enumeration of the library whose value a bare name reaches, written in as `NS.E.Value`. */
  const nameEnumeration = (
    v: VariableExpression,
    locals: ReadonlySet<string>,
  ): void => {
    const nsUpper = v.name.toUpperCase();
    const upper = v.fieldAccess[0]!.toUpperCase();
    const info = declaringNamespace(nsUpper, upper);
    if (
      info === undefined ||
      info.names.has(upper) ||
      v.typedLiteral === true ||
      hidden(nsUpper, v.sourceSpan, locals, upper)
    ) {
      return;
    }
    const owners = [...info.enumMembers].filter(
      ([name, members]) =>
        members.has(upper) && !info.qualifiedOnlyEnums.has(name),
    );
    if (owners.length !== 1) return;
    const name = owners[0]![0];
    v.fieldAccess = [name, ...v.fieldAccess];
    if (v.accessChain !== undefined) {
      v.accessChain = [{ kind: "field", name }, ...v.accessChain];
    }
  };

  /** The globals of the sources whose name no TYPE or POU of theirs has. */
  const sourceValues = new Map<string, TypeReference>();
  if (!groupMode) {
    const others = new Set(
      [
        ...ast.programs,
        ...ast.functions,
        ...ast.functionBlocks,
        ...ast.interfaces,
        ...ast.types,
        ...ast.configurations,
      ].map((d) => d.name.toUpperCase()),
    );
    for (const block of [
      ...ast.globalVarBlocks,
      ...ast.configurations.flatMap((c) => c.varBlocks),
    ]) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const upper = name.toUpperCase();
          if (!others.has(upper)) sourceValues.set(upper, decl.type);
        }
      }
    }
  }

  /**
   * The name of the first library's TYPE, FUNCTION_BLOCK or INTERFACE `upper` in a type
   * position beside a global of the sources: a global names no type, so the
   * library's declaration is renamed beside it; undefined where none can be.
   */
  const typeBesideValue = (
    upper: string,
    name: string,
    span: SourceSpan,
  ): string | undefined => {
    const archive = archives.find((a) =>
      [
        ...a.manifest.types,
        ...a.manifest.functionBlocks,
        ...(a.manifest.interfaces ?? []),
      ].some((d) => d.name.toUpperCase() === upper),
    );
    if (archive === undefined || options.clashRenames === undefined) {
      return undefined;
    }
    const library = archive.manifest.name;
    if (
      library === STD_FUNCTIONS_LIBRARY ||
      clashRenameRefusal(archive, upper, archives, true) !== undefined ||
      clashRenameTakenBy(archives, upper, library) !== undefined ||
      declared.has(clashRenamedName(upper, library))
    ) {
      return undefined;
    }
    return renameBeside(library, upper, name, span);
  };

  /** `EE.v`, `EE#v`: a value of a library's enumeration EE, not a member of the global EE. */
  const namesLibraryEnumValue = (v: VariableExpression): boolean => {
    const upper = v.name.toUpperCase();
    const field = v.fieldAccess[0];
    const type = sourceValues.get(upper);
    if (type === undefined || field === undefined) return false;
    const info = [...namespaces.values()].find((n) => n.enums.has(upper));
    return (
      info?.enumMembers.get(upper)?.has(field.toUpperCase()) === true &&
      (v.typedLiteral === true ||
        resolveFieldDeclaration(type.name, field, ast) === undefined)
    );
  };

  /**
   * A bare `X` of a program under the name `LA.X` is lowered to, LA being the
   * first library declaring it: its archive names its own X so (`X__LA`).
   */
  const bareLibraryType = (
    name: string,
    typeSpan?: SourceSpan,
    library = owner.get(name.toUpperCase()),
  ): string => {
    const upper = name.toUpperCase();
    const formName = bareFormNames.get(upper);
    if (formName !== undefined) return formName;
    if (typeSpan !== undefined && sourceValues.has(upper)) {
      return typeBesideValue(upper, name, typeSpan) ?? name;
    }
    if (
      library === undefined ||
      !options.enabled ||
      groupMode ||
      options.clashRenames === undefined ||
      declared.has(upper)
    ) {
      return name;
    }
    if (isRenamedAnyway(library, upper)) {
      const renamed = clashRenamedName(upper, library);
      addClashRename(options.clashRenames, library, upper);
      renamedDeclarations.set(renamed, { library, upper });
      return renamed;
    }
    const emitted = [...namespaces.values()]
      .find((n) => n.library === library)
      ?.emittedTypeNames.get(upper);
    if (emitted?.toUpperCase() !== clashRenamedName(upper, library)) {
      return name;
    }
    renamedDeclarations.set(emitted, { library, upper });
    return emitted;
  };

  let instances: ReadonlySet<string> | undefined;
  /** Upper-cased globals of the archives that are FUNCTION_BLOCK instances. */
  const instanceNames = (): ReadonlySet<string> => {
    if (instances !== undefined) return instances;
    const blocks = new Set<string>();
    const aliases = new Map<string, string>();
    for (const { manifest } of archives) {
      for (const fb of manifest.functionBlocks) {
        blocks.add(fb.name.toUpperCase());
      }
      for (const t of manifest.types) {
        if (t.kind === "alias" && t.baseType !== undefined) {
          aliases.set(t.name.toUpperCase(), t.baseType.toUpperCase());
        }
      }
    }
    const isBlock = (type: string): boolean => {
      const seen = new Set<string>();
      let name = type.toUpperCase();
      while (aliases.has(name) && !seen.has(name)) {
        seen.add(name);
        name = aliases.get(name)!;
      }
      return blocks.has(name);
    };
    instances = new Set(
      archives.flatMap(({ manifest }) =>
        (manifest.globals ?? [])
          .filter(
            (g) =>
              g.arrayDimensions === undefined &&
              (g.referenceKind === undefined ||
                g.referenceKind === "none" ||
                g.referenceKind === "reference_to") &&
              isBlock(g.type),
          )
          .map((g) => g.name.toUpperCase()),
      ),
    );
    return instances;
  };

  /** The library a bare call `upper(...)` reaches: a user library's FUNCTION comes before the standard one. */
  const calledOwner = (upper: string): string | undefined => {
    const first = owner.get(upper);
    if (first !== STD_FUNCTIONS_LIBRARY) return first;
    const library = libraryOwner.get(upper);
    const manifest = archives.find(
      (a) => a.manifest.name === library,
    )?.manifest;
    return manifest?.isBuiltin === false && isFunctionOf(manifest.name, upper)
      ? library
      : first;
  };

  /** A bare call's FUNCTION or instance `name` under the name a use elsewhere gives it. */
  const bareLibraryFunction = (
    name: string,
    locals: ReadonlySet<string>,
  ): string => {
    const upper = name.toUpperCase();
    const library = calledOwner(upper);
    // `sel(i := 1)` calls the instance, which hides the standard function
    if (instanceNames().has(upper)) {
      return renamedLibraryGlobal(name, locals) ?? name;
    }
    // `SHR(...)` beside a global `shr` is the standard function
    if (
      library !== undefined &&
      standardFunctions.isStandardFunction(upper) &&
      takesOthersName(library, upper) &&
      archives
        .find((a) => a.manifest.name === library)
        ?.manifest.functions.some((f) => f.name.toUpperCase() === upper) !==
        true
    ) {
      return name;
    }
    return library !== undefined && isRenamedAnyway(library, upper)
      ? bareLibraryType(name, undefined, library)
      : name;
  };

  const none: ReadonlySet<string> = new Set();
  /** Upper-cased values of the sources' enumerations: a bare name of one is no library global. */
  const sourceEnumValues = new Set(
    ast.types.flatMap((t) =>
      t.definition.kind === "EnumDefinition"
        ? t.definition.members.map((m) => m.name.toUpperCase())
        : [],
    ),
  );
  /** A bare library global `name` under the name a use elsewhere gives it; undefined where it keeps its own. */
  const renamedLibraryGlobal = (
    name: string,
    locals: ReadonlySet<string>,
  ): string | undefined => {
    const upper = name.toUpperCase();
    // A value named like a standard function is a library's global
    const first = owner.get(upper);
    const library =
      first === STD_FUNCTIONS_LIBRARY ? libraryOwner.get(upper) : first;
    if (
      library === undefined ||
      (groupMode && !takesOthersName(library, upper)) ||
      options.clashRenames === undefined ||
      locals.has(upper) ||
      declared.has(upper) ||
      sourceEnumValues.has(upper) ||
      !isGlobalOf(library, upper) ||
      !isRenamedAnyway(library, upper)
    ) {
      return undefined;
    }
    const renamed = clashRenamedName(upper, library);
    addClashRename(options.clashRenames, library, upper);
    renamedDeclarations.set(renamed, { library, upper });
    return renamed;
  };
  /** The locals of a POU without the VAR_EXTERNALs of renamed library globals, which take the new name. */
  const withoutRenamedExternals = (
    pou: ASTNode,
    locals: ReadonlySet<string>,
  ): ReadonlySet<string> => {
    const left = new Set(locals);
    // In a library compile the global keeps its ST name: only its C++ name changes
    if (options.renamedAnyway === undefined && options.compiled === undefined) {
      return left;
    }
    walkAST(pou, (n) => {
      if (n.kind !== "VarBlock" || (n as VarBlock).blockType !== "VAR_EXTERNAL")
        return;
      for (const decl of (n as VarBlock).declarations) {
        decl.names = decl.names.map((name) => {
          const renamed = renamedLibraryGlobal(name, none);
          if (renamed !== undefined) left.delete(name.toUpperCase());
          return renamed ?? name;
        });
      }
    });
    return left;
  };

  /** The types of the variables of the POU being lowered that may have no members, as written. */
  let localTypes: ReadonlyMap<string, string> = new Map();
  /** `E.B` beside a variable E without members: a value of a library's enumeration E. */
  const namesValuePastLocal = (v: VariableExpression): boolean => {
    const upper = v.name.toUpperCase();
    const field = v.fieldAccess[0]?.toUpperCase();
    const library = owner.get(upper);
    const type = localTypes.get(upper);
    if (
      field === undefined ||
      type === undefined ||
      library === undefined ||
      !isRenamedAnyway(library, upper)
    ) {
      return false;
    }
    const bare = type.slice(type.lastIndexOf(".") + 1).toUpperCase();
    const infos = [...namespaces.values()];
    return (
      infos
        .find((n) => n.library === library)
        ?.enumMembers.get(upper)
        ?.has(field) === true &&
      (isElementaryType(bare) || infos.some((n) => n.enums.has(bare)))
    );
  };
  /** Lower a POU whose variables are `locals`. */
  const lowerPou = (
    pou: ProgramDeclaration | FunctionDeclaration | FunctionBlockDeclaration,
    locals: ReadonlySet<string>,
  ): void => {
    const types = new Map<string, string>();
    walkAST(pou, (n) => {
      if (n.kind !== "VarDeclaration") return;
      const { names, type } = n as VarDeclaration;
      if (type.referenceKind !== "none" || type.arrayDimensions !== undefined) {
        return;
      }
      for (const name of names) types.set(name.toUpperCase(), type.name);
    });
    localTypes = types;
    const names = withoutRenamedExternals(pou, locals);
    lowerNode(pou, names);
    // walkAST does not enter these
    for (const action of actionsOf(pou, ast)) {
      for (const statement of action.body) lowerNode(statement, names);
    }
    localTypes = new Map();
  };

  /** `LA.GVL` of a call `LA.GVL.x()` reported as no instance of the list. */
  const refusedObjects = new WeakSet<VariableExpression>();
  /** The operands of SIZEOF: a name there may be a type's. */
  const typeOperands = new WeakSet<VariableExpression>();
  /**
   * `bound`: an inline ARRAY bound, where a `LIST.K` naming a declaration of
   * the sources stays as written; only a name a library declares is lowered.
   */
  const lowerNode = (
    node: ASTNode,
    locals: ReadonlySet<string>,
    bound = false,
  ): void => {
    walkAST(node, (n) => {
      switch (n.kind) {
        case "MethodCallExpression": {
          // `LA.LB.F()` reads as a METHOD F of LB in LA
          const {
            object,
            methodName,
            arguments: args,
            sourceSpan,
          } = n as MethodCallExpression;
          if (
            object.kind !== "VariableExpression" ||
            object.subscripts.length > 0 ||
            object.isDereference
          ) {
            break;
          }
          let path = [object.name, ...object.fieldAccess, methodName];
          // `LA.GVL.fb()` calls an instance of LA's list GVL
          const listed =
            path.length === 3 &&
            namespaces
              .get(path[0]!.toUpperCase())
              ?.lists?.has(path[1]!.toUpperCase()) === true
              ? throughListName(path, sourceSpan, locals)
              : undefined;
          if (listed?.library !== undefined) {
            object.libraryQualified = listed.library;
            refusedObjects.add(object);
            break;
          }
          if (listed?.path.length === 2) path = listed.path;
          else if (
            outerNamespaceCount(path, sourceSpan, locals) !==
            path.length - 2
          ) {
            // `LA.LB.fb.M()`: the object is lowered as a value of its own
            throughOuter.delete(sourceSpan);
            break;
          }
          const node = n as unknown as Record<string, unknown>;
          for (const key of Object.keys(node)) delete node[key];
          Object.assign(node, {
            kind: "FunctionCallExpression",
            functionName: path.slice(-2).join("."),
            arguments: args,
            sourceSpan,
            ...(listed?.hiddenList === true
              ? { globalDot: sourceSpan, namesList: true }
              : {}),
          });
          lowerNode(n, locals, bound);
          break;
        }
        case "MockFunctionStatement": {
          const mock = n as MockFunctionStatement;
          // Resolved as a call; a variable of the test does not hide a FUNCTION here
          const call: FunctionCallExpression = {
            kind: "FunctionCallExpression",
            functionName: mock.functionName,
            arguments: [],
            sourceSpan: mock.sourceSpan,
          };
          const [ns = "", name, ...rest] = mock.functionName.split(".");
          const visible = new Set(name === undefined ? none : locals);
          // Nor does a variable named like the library: only a FUNCTION is mocked
          if (
            name !== undefined &&
            rest.length === 0 &&
            namespaces
              .get(ns.toUpperCase())
              ?.functions.has(name.toUpperCase()) === true
          ) {
            visible.delete(ns.toUpperCase());
            throughOuter.add(call.sourceSpan);
          }
          lowerNode(call, visible);
          mock.functionName = call.functionName;
          if (call.namespaceLibrary !== undefined) {
            mock.namespaceLibrary = call.namespaceLibrary;
          }
          break;
        }
        case "FunctionCallExpression": {
          const call = n as FunctionCallExpression;
          const fnUpper = call.functionName.toUpperCase();
          if (
            (fnUpper === "SIZEOF" || fnUpper === "XSIZEOF") &&
            call.instance === undefined &&
            call.arguments.length === 1
          ) {
            const arg = call.arguments[0]?.value;
            if (arg?.kind === "VariableExpression") {
              const v = arg;
              typeOperands.add(v);
              dropOuterNamespaces(v, locals);
              if (lowerListVariable(v, locals)) break;
              const first = v.fieldAccess[0];
              const step = v.accessChain?.[0];
              if (
                first !== undefined &&
                (step === undefined || step.kind === "field")
              ) {
                const upper = first.toUpperCase();
                const reported = errors.length;
                let bare = resolve(v.name, first, v.sourceSpan, locals, "type");
                if (bare === undefined && bound && errors.length > reported) {
                  bare = locals.has(upper) ? first : undefined;
                }
                if (bare === undefined) {
                  const nsUpper = v.name.toUpperCase();
                  const info = namespaces.get(nsUpper);
                  if (
                    info !== undefined &&
                    !hidden(nsUpper, v.sourceSpan, locals, first)
                  ) {
                    v.libraryQualified = info.library;
                  }
                } else {
                  const targetInfo = namespaces.get(v.name.toUpperCase());
                  v.name = bare;
                  const library =
                    renamedDeclarations.get(bare)?.library ?? owner.get(upper);
                  if (targetInfo?.source !== true && library !== undefined) {
                    v.libraryQualified = library;
                  }
                  v.fieldAccess = v.fieldAccess.slice(1);
                  if (v.accessChain !== undefined) {
                    const rest = v.accessChain.slice(1);
                    if (rest.length > 0) v.accessChain = rest;
                    else delete v.accessChain;
                  }
                }
                break;
              }
            }
          }
          if (call.namesList === true) break;
          const written = call.functionName.split(".");
          const parts = written.slice(
            outerNamespaceCount(written, call.sourceSpan, locals),
          );
          const listed =
            parts.length > 1
              ? throughListName(parts, call.sourceSpan, locals)
              : undefined;
          call.functionName = (listed?.path ?? parts).join(".");
          if (listed?.settled === true) {
            if (listed.library !== undefined) {
              call.namespaceLibrary = listed.library;
            }
            if (listed.forNamespace === true) call.listForNamespace = true;
            if (listed.ownList !== undefined) call.ownList = listed.ownList;
            if (listed.hiddenList === true) {
              call.globalDot = call.sourceSpan;
              call.namesList = true;
            }
            break;
          }
          const dot = call.functionName.indexOf(".");
          if (
            dot < 0 &&
            call.instance === undefined &&
            !locals.has(call.functionName.toUpperCase())
          ) {
            call.functionName = bareLibraryFunction(call.functionName, locals);
          }
          const instance =
            dot > 0
              ? renamedLibraryGlobal(call.functionName.slice(0, dot), locals)
              : undefined;
          if (instance !== undefined) {
            call.functionName = `${instance}${call.functionName.slice(dot)}`;
            break;
          }
          if (dot <= 0 || call.functionName.indexOf(".", dot + 1) !== -1) {
            break;
          }
          const ns = call.functionName.slice(0, dot);
          const called = call.functionName.slice(dot + 1);
          const bare = resolve(ns, called, call.sourceSpan, locals, "call");
          if (bare !== undefined) {
            const info = declaringNamespace(
              ns.toUpperCase(),
              called.toUpperCase(),
            )!;
            // A refused call stays qualified: no check of it follows
            if (
              !info.functions.has(renamedIn(info, called).toUpperCase()) &&
              !standsForStandard(info, called.toUpperCase())
            ) {
              if (options.enabled) {
                reportTypeCall(info, ns, called, call.sourceSpan);
              }
              call.namespaceLibrary = info.library;
              break;
            }
            call.functionName = bare;
            if (
              info.source !== true &&
              !standsForStandard(info, called.toUpperCase())
            ) {
              call.namespaceLibrary = info.library;
            }
          } else {
            const nsUpper = ns.toUpperCase();
            const info = namespaces.get(nsUpper);
            if (
              info !== undefined &&
              !hidden(nsUpper, call.sourceSpan, locals, called, true)
            ) {
              call.namespaceLibrary = info.library;
            }
          }
          break;
        }
        case "VariableExpression": {
          const v = n as VariableExpression;
          if (refusedObjects.has(v) || v.namesList === true) break;
          dropOuterNamespaces(v, locals);
          if (lowerListVariable(v, locals)) break;
          const global =
            v.typedLiteral === true
              ? undefined
              : renamedLibraryGlobal(v.name, locals);
          if (global !== undefined) {
            v.name = global;
            break;
          }
          const step = v.accessChain?.[0];
          // `EE.v`, `SIZEOF(T)`: a library type named bare; `EE#v` is no local's
          const named = v.name.toUpperCase();
          if (
            (v.fieldAccess.length > 0 || typeOperands.has(v)) &&
            (v.typedLiteral === true ||
              !locals.has(named) ||
              namesValuePastLocal(v)) &&
            // A global `ctu` is not the block
            !(bareFormNames.has(named) && declared.has(named))
          ) {
            v.name = bareLibraryType(
              v.name,
              namesLibraryEnumValue(v) ? v.sourceSpan : undefined,
            );
          }
          if (
            v.fieldAccess[0] === undefined ||
            (step !== undefined && step.kind !== "field")
          ) {
            break;
          }
          if (!bound) nameEnumeration(v, locals);
          const first = v.fieldAccess[0];
          const upper = first.toUpperCase();
          const qualifierInfo = declaringNamespace(v.name.toUpperCase(), upper);
          /** Its name since `renamedBefore`. */
          const present =
            qualifierInfo === undefined
              ? upper
              : renamedIn(qualifierInfo, first).toUpperCase();
          if (bound && qualifierInfo?.names.has(present) !== true) break;
          const reported = errors.length;
          const memberField =
            v.fieldAccess[1] ??
            (v.accessChain?.[1]?.kind === "field"
              ? v.accessChain[1].name
              : undefined);
          const enumDot =
            qualifierInfo !== undefined &&
            qualifierInfo.enums.has(upper) &&
            memberField !== undefined &&
            qualifierInfo.enumMembers
              .get(upper)
              ?.has(memberField.toUpperCase()) === true;
          let bare = resolve(
            v.name,
            first,
            v.sourceSpan,
            locals,
            v.typedLiteral === true || enumDot ? "type" : "value",
          );
          // A bound refused for a POU's variable of the name is reported once
          if (bare === undefined && bound && errors.length > reported) {
            bare = locals.has(upper) ? first : undefined;
          }
          if (bare === undefined) {
            const nsUpper = v.name.toUpperCase();
            const info = namespaces.get(nsUpper);
            if (
              info !== undefined &&
              !hidden(nsUpper, v.sourceSpan, locals, first)
            ) {
              v.libraryQualified = info.library;
            }
            break;
          }
          const targetInfo = namespaces.get(v.name.toUpperCase());
          v.name = bare;
          const library =
            renamedDeclarations.get(bare)?.library ??
            (present !== upper ? qualifierInfo?.library : owner.get(upper));
          if (targetInfo?.source !== true && library !== undefined) {
            v.libraryQualified = library;
            if (targetInfo?.globals?.has(present) === true)
              v.libraryGlobal = true;
          }
          v.fieldAccess = v.fieldAccess.slice(1);
          if (v.accessChain !== undefined) {
            const rest = v.accessChain.slice(1);
            if (rest.length > 0) v.accessChain = rest;
            else delete v.accessChain;
          }
          break;
        }
        case "ForStatement": {
          const loop = n as ForStatement;
          loop.controlVariable =
            renamedLibraryGlobal(loop.controlVariable, locals) ??
            loop.controlVariable;
          break;
        }
        case "TypeReference": {
          const t = n as TypeReference;
          // `x : LB.T(0..3)`: declared as a TYPE later
          if (t.inlineDefinition?.baseType !== undefined) {
            lowerNode(t.inlineDefinition.baseType, locals, bound);
          }
          checkOuterNamespaces(t);
          // An inline ARRAY's synthetic name carries its element type too.
          for (const key of ["name", "elementTypeName"] as const) {
            const text = t[key];
            if (text === undefined) continue;
            const m = /^(__INLINE_ARRAY_|__VLA_\d+D_)?([^.]+)\.([^.]+)$/.exec(
              text,
            );
            if (m === null) {
              const [, made = "", name = ""] =
                /^(__INLINE_ARRAY_|__VLA_\d+D_)?([\s\S]*)$/.exec(text)!;
              t[key] = `${made}${bareLibraryType(name, t.sourceSpan)}`;
              continue;
            }
            const bare = resolve(m[2]!, m[3]!, t.sourceSpan, none, "type");
            if (bare !== undefined) {
              t[key] = `${m[1] ?? ""}${bare}`;
              const info = declaringNamespace(
                m[2]!.toUpperCase(),
                m[3]!.toUpperCase(),
              );
              const library =
                renamedDeclarations.get(bare)?.library ??
                info?.library ??
                owner.get(m[3]!.toUpperCase());
              if (info?.source !== true && library !== undefined) {
                t.libraryQualified = library;
              }
            } else {
              const nsUpper = m[2]!.toUpperCase();
              const info = namespaces.get(nsUpper);
              if (
                info !== undefined &&
                !takenForSpan(t.sourceSpan).has(nsUpper)
              ) {
                t.libraryQualified = info.library;
              }
            }
          }
          // An inline ARRAY's bounds the AST builder left unresolved
          for (const dim of t.unresolvedArray?.dimensions ?? []) {
            lowerNode(dim.start, locals, true);
            lowerNode(dim.end, locals, true);
          }
          for (const bound of [
            t.lengthExpression,
            t.elementLengthExpression,
            ...(t.inlineDefinition?.kind === "SubrangeDefinition"
              ? [t.inlineDefinition.lowerBound, t.inlineDefinition.upperBound]
              : []),
          ]) {
            if (bound !== undefined) lowerNode(bound, locals, true);
          }
          break;
        }
      }
    });
  };

  if (options.enabled) refuseVariablesNamedLikeRenames();
  for (const p of ast.programs) lowerPou(p, variableNames(p.varBlocks, p));
  for (const f of ast.functions) lowerPou(f, variableNames(f.varBlocks, f));
  // `EXTENDS NS.X` / `IMPLEMENTS NS.I`: a library block or interface named
  // through its namespace. Refused for the feature only, it is still that
  // one, so its members are not reported again as undeclared.
  const lowerBase = (whole: string, span: SourceSpan): string => {
    const parts = whole.split(".");
    const written = parts
      .slice(outerNamespaceCount(parts, span, none))
      .join(".");
    const dot = written.indexOf(".");
    if (dot <= 0) return bareLibraryType(written, span);
    const reported = errors.length;
    const bare = resolve(
      written.slice(0, dot),
      written.slice(dot + 1),
      span,
      none,
      "type",
    );
    if (bare !== undefined) return bare;
    return !options.enabled && errors.length > reported
      ? written.slice(dot + 1)
      : written;
  };
  for (const fb of ast.functionBlocks) {
    if (fb.extends !== undefined) {
      fb.extends = lowerBase(fb.extends, fb.sourceSpan);
    }
    if (fb.implements !== undefined) {
      fb.implements = fb.implements.map((i) => lowerBase(i, fb.sourceSpan));
    }
  }
  for (const itf of ast.interfaces) {
    if (itf.extends !== undefined) {
      itf.extends = itf.extends.map((i) => lowerBase(i, itf.sourceSpan));
    }
  }
  // `TYPE S EXTENDS NS.ST`: the base is a library STRUCT named the same way
  for (const t of ast.types) {
    const base = t.extends;
    if (base !== undefined) {
      const parts = base.name.split(".");
      const count = outerNamespaceCount(parts, base.sourceSpan, none);
      base.name = parts.slice(count).join(".");
    }
    const dot = base?.name.indexOf(".") ?? -1;
    if (base !== undefined && dot < 0) {
      base.name = bareLibraryType(base.name, base.sourceSpan);
    }
    if (base === undefined || dot <= 0) continue;
    const reported = errors.length;
    const bare = resolve(
      base.name.slice(0, dot),
      base.name.slice(dot + 1),
      base.sourceSpan,
      none,
      "type",
    );
    // Reported once: the base then keeps its bare name
    if (bare !== undefined) base.name = bare;
    else if (errors.length > reported) base.name = base.name.slice(dot + 1);
  }
  for (const fb of ast.functionBlocks) {
    lowerPou(fb, blockMemberNames(fb, ast, archives, renamedDeclarations));
  }
  for (const i of ast.interfaces) lowerNode(i, none);
  for (const t of ast.types) lowerNode(t, none);
  for (const b of ast.globalVarBlocks) lowerNode(b, none);
  for (const c of ast.configurations) lowerNode(c, none);
  return reportedOnce(errors);
}

/** The ACTIONs of `pou`, those written `ACTION POU.name` outside it included. */
function actionsOf(
  pou: ProgramDeclaration | FunctionDeclaration | FunctionBlockDeclaration,
  ast: CompilationUnit,
): ActionDeclaration[] {
  if (pou.kind === "FunctionDeclaration") return [];
  const upper = pou.name.toUpperCase();
  return [
    ...pou.actions,
    ...ast.actions.filter((a) => a.owner?.toUpperCase() === upper),
  ];
}

/** `errors` without repeats: each variable of a TYPE holds a copy of its default, at one place in the source. */
function reportedOnce(errors: readonly CompileError[]): CompileError[] {
  const seen = new Set<string>();
  return errors.filter((e) => {
    const key = `${e.file ?? ""}:${e.line}:${e.column}:${e.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The declarations of a group's (or one library's own) sources that a
 * qualified name reaches past a variable of their name (`LA.g` beside a local
 * g), by upper-cased library: each needs a C++ name of its own. Found on a copy.
 */
export function declarationsHiddenByVariables(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  options: Pick<
    LibraryNamespaceOptions,
    "siblings" | "own" | "sourceOwners" | "globalLists"
  >,
): ReadonlyMap<string, ReadonlySet<string>> {
  const found = new Map<string, Set<string>>();
  const declared = new Set(
    [...(options.siblings ?? []), ...(options.own ? [options.own] : [])]
      .flatMap((s) => [...s.names])
      .map((n) => n.toUpperCase()),
  );
  let hides = false;
  walkAST(ast, (n) => {
    if (n.kind === "VarBlock") {
      return !hides && (n as VarBlock).blockType !== "VAR_GLOBAL";
    }
    hides ||=
      n.kind === "VarDeclaration" &&
      (n as VarDeclaration).names.some((v) => declared.has(v.toUpperCase()));
    return !hides;
  });
  // A base from an archive may have a member of such a name
  const blocks = new Set(ast.functionBlocks.map((b) => b.name.toUpperCase()));
  hides ||= ast.functionBlocks.some(
    (b) => b.extends !== undefined && !blocks.has(b.extends.toUpperCase()),
  );
  if (!hides) return found;
  lowerLibraryNamespaces(structuredClone(ast), archives, {
    ...options,
    clashRenames: new Map(),
    enabled: true,
    featureMessage: () => "",
    hiddenBySources: found,
  });
  return found;
}

/**
 * The library declarations that lowering the sources and `testFiles` renames
 * beside a variable of their name (`e` beside `LA.E.B`), found on copies. The
 * pass then gives every use of one the new name, also a use before it.
 */
export function hiddenDeclarationRenames(
  ast: CompilationUnit,
  testFiles: readonly TestFile[],
  archives: readonly StlibArchive[],
  featureMessage: (construct: string) => string,
): ClashRenames {
  const renames: ClashRenames = new Map();
  const declared = new Set(
    archives.flatMap(({ manifest: m }) =>
      [
        ...m.types,
        ...m.functionBlocks,
        ...m.functions,
        ...(m.globals ?? []),
      ].map((d) => d.name.toUpperCase()),
    ),
  );
  if (declared.size === 0) return renames;
  const own = new Set(ast.functionBlocks.map((b) => b.name.toUpperCase()));
  // A library base's members are not read here: one may have such a name
  let hides = ast.functionBlocks.some(
    (b) => b.extends !== undefined && !own.has(b.extends.toUpperCase()),
  );
  const visit = (node: ASTNode): void => {
    if (hides) return;
    walkAST(node, (n) => {
      if (
        n.kind === "VarDeclaration" &&
        (n as VarDeclaration).names.some((v) => declared.has(v.toUpperCase()))
      ) {
        hides = true;
      }
      return !hides;
    });
  };
  visit(ast);
  for (const file of testFiles) {
    for (const block of [
      ...(file.setup?.varBlocks ?? []),
      ...file.testCases.flatMap((tc) => tc.varBlocks),
    ]) {
      visit(block);
    }
  }
  if (!hides) return renames;
  const options: LibraryNamespaceOptions = {
    clashRenames: renames,
    enabled: true,
    featureMessage,
  };
  lowerLibraryNamespaces(structuredClone(ast), archives, options);
  for (const file of testFiles) {
    lowerTestFileLibraryNamespaces(
      structuredClone(file),
      structuredClone(ast),
      archives,
      options,
    );
  }
  return renames;
}

/**
 * Lower the library-namespace-qualified names of a test file (`NS.X`) as
 * `lowerLibraryNamespaces` lowers the sources'. Its SETUP, TEARDOWN and TEST
 * bodies and variables are lowerable roots of their own.
 */
export function lowerTestFileLibraryNamespaces(
  testFile: TestFile,
  sourceAst: CompilationUnit | undefined,
  archives: readonly StlibArchive[],
  options: LibraryNamespaceOptions,
): CompileError[] {
  if (archives.length === 0) {
    testFile.libraryNamespacesLowered = true;
    return [];
  }
  const at: SourceSpan = testFile.setup?.sourceSpan ??
    testFile.testCases[0]?.sourceSpan ?? {
      file: testFile.fileName,
      startLine: 1,
      startCol: 1,
      endLine: 1,
      endCol: 1,
    };
  const intType = (span: SourceSpan): TypeReference => ({
    kind: "TypeReference",
    sourceSpan: span,
    name: "INT",
    isReference: false,
    referenceKind: "none",
  });
  const testPrograms: ProgramDeclaration[] = [];
  const program = (
    name: string,
    varBlocks: VarBlock[],
    body: readonly Statement[],
    span: SourceSpan,
  ): ProgramDeclaration => ({
    kind: "ProgramDeclaration",
    name,
    varBlocks,
    methods: [],
    actions: [],
    body: body as Statement[],
    sourceSpan: span,
  });
  // Only the SETUP program lowers the SETUP declarations: other roots get
  // name-only placeholders so their locals include the setup variables.
  const setupNameBlocks = (): VarBlock[] =>
    (testFile.setup?.varBlocks ?? []).map((block) => ({
      ...block,
      declarations: block.declarations.map((decl) => {
        const nameOnly: VarDeclaration = {
          ...decl,
          names: [...decl.names],
          type: intType(decl.sourceSpan),
        };
        delete nameOnly.initialValue;
        delete nameOnly.fbInitArguments;
        return nameOnly;
      }),
    }));
  if (testFile.setup) {
    testPrograms.push(
      program(
        "__TESTFILE_SETUP",
        testFile.setup.varBlocks,
        testFile.setup.body as unknown as Statement[],
        testFile.setup.sourceSpan,
      ),
    );
  }
  if (testFile.teardown) {
    testPrograms.push(
      program(
        "__TESTFILE_TEARDOWN",
        setupNameBlocks(),
        testFile.teardown.body as unknown as Statement[],
        testFile.teardown.sourceSpan,
      ),
    );
  }
  testFile.testCases.forEach((tc, i) => {
    testPrograms.push(
      program(
        `__TESTFILE_TEST_${i + 1}`,
        [...setupNameBlocks(), ...tc.varBlocks],
        tc.body as unknown as Statement[],
        tc.sourceSpan,
      ),
    );
  });
  // A compiled program's own `ABS` is `ABS_` by now; a test writes the declared name
  const written =
    sourceAst === undefined ? undefined : declaredPouNames(sourceAst);
  const declaredName = (name: string): string =>
    written?.get(name.toUpperCase()) ?? name;
  const sourcePrograms: ProgramDeclaration[] = (sourceAst?.programs ?? []).map(
    (p) => ({
      kind: "ProgramDeclaration",
      name: declaredName(p.name),
      varBlocks: [],
      methods: [],
      actions: [],
      body: [],
      sourceSpan: p.sourceSpan,
    }),
  );
  const sourceFunctions: FunctionDeclaration[] = (
    sourceAst?.functions ?? []
  ).map((f) => ({
    kind: "FunctionDeclaration",
    name: declaredName(f.name),
    returnType: intType(f.sourceSpan),
    varBlocks: [],
    body: [],
    sourceSpan: f.sourceSpan,
  }));
  const sourceFbs: FunctionBlockDeclaration[] = (
    sourceAst?.functionBlocks ?? []
  ).map((f) => ({
    kind: "FunctionBlockDeclaration",
    name: declaredName(f.name),
    isAbstract: false,
    isFinal: false,
    varBlocks: [],
    methods: [],
    properties: [],
    actions: [],
    body: [],
    sourceSpan: f.sourceSpan,
  }));
  // A library's INTERFACE joined to the unit is no declaration of the sources
  const sourceInterfaces: InterfaceDeclaration[] = (
    sourceAst?.interfaces.filter((i) => i.library === undefined) ?? []
  ).map((i) => ({
    kind: "InterfaceDeclaration",
    name: declaredName(i.name),
    varBlocks: [],
    methods: [],
    properties: [],
    sourceSpan: i.sourceSpan,
  }));
  const synthetic: CompilationUnit = {
    kind: "CompilationUnit",
    sourceSpan: at,
    programs: [...sourcePrograms, ...testPrograms],
    functions: sourceFunctions,
    functionBlocks: sourceFbs,
    interfaces: sourceInterfaces,
    types: [
      ...(sourceAst?.types ?? []).map((t) => ({
        ...t,
        name: declaredName(t.name),
      })),
      ...(testFile.inlineTypes ?? []),
    ],
    configurations: sourceAst?.configurations ?? [],
    globalVarBlocks: sourceAst?.globalVarBlocks ?? [],
    actions: [],
  };
  const errors = lowerLibraryNamespaces(synthetic, archives, {
    ...options,
    ...(options.clashRenames === undefined
      ? { clashRenames: new Map(), compiled: options.compiled ?? new Map() }
      : {}),
  });
  testFile.libraryNamespacesLowered = true;
  return reportedOnce(errors);
}

/**
 * Upper-cased names a function block reaches as members: its variables,
 * methods, properties and actions and those of each EXTENDS base, a
 * library block's included.
 */
function blockMemberNames(
  fb: FunctionBlockDeclaration,
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  renamed: ReadonlyMap<string, { library: string; upper: string }>,
): Set<string> {
  const names = variableNames(fb.varBlocks, fb);
  const seen = new Set<string>();
  let current: string | undefined = fb.name.toUpperCase();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const upper: string = current;
    const own = blockNamed(ast, upper);
    if (own === undefined) break;
    for (const n of variableNames(own.varBlocks, own)) names.add(n);
    for (const m of [...own.methods, ...own.properties, ...own.actions]) {
      names.add(m.name.toUpperCase());
    }
    current = own.extends?.toUpperCase();
  }
  if (current === undefined) return names;
  const resolver = new LibraryBlockResolver(archives);
  // A renamed block (`EXTENDS LB.FB_X`) is its library's; each base is the
  // library its extending archive records
  const from = renamed.get(current);
  let ref =
    from !== undefined
      ? resolver.find(from.upper, from.library)
      : resolver.find(current);
  const seenBlocks = new Set<string>();
  while (ref !== undefined) {
    const key = `${ref.archive.manifest.name.toUpperCase()}\u0000${ref.fb.name.toUpperCase()}`;
    if (seenBlocks.has(key)) break;
    seenBlocks.add(key);
    const lib = ref.fb;
    for (const m of [
      ...lib.inputs,
      ...lib.outputs,
      ...lib.inouts,
      ...(lib.locals ?? []),
      ...(lib.methods ?? []),
      ...(lib.properties ?? []),
    ]) {
      names.add(m.name.toUpperCase());
    }
    ref = resolver.base(ref);
  }
  return names;
}

/** Upper-cased names of the variables of `blocks` and of every block nested in `pou` (methods, accessors). */
function variableNames(blocks: readonly VarBlock[], pou: ASTNode): Set<string> {
  const names = new Set<string>();
  const add = (list: readonly VarBlock[]): void => {
    for (const b of list) {
      for (const d of b.declarations) {
        for (const n of d.names) names.add(n.toUpperCase());
      }
    }
  };
  add(blocks);
  walkAST(pou, (n) => {
    if (n.kind === "VarBlock") add([n as VarBlock]);
  });
  return names;
}

/** Finds the type `name` for a global of `manifest`: its library's, else the first of the others'. */
export type LibraryTypeLookup = (
  name: string,
  manifest: LibraryManifest,
) => LibraryTypeEntry | undefined;

/** The {@link LibraryTypeLookup} of `archives`. */
export function libraryTypeLookup(
  archives: readonly StlibArchive[],
): LibraryTypeLookup {
  const byLibrary = new Map<LibraryManifest, Map<string, LibraryTypeEntry>>();
  for (const { manifest } of archives) {
    byLibrary.set(
      manifest,
      new Map(manifest.types.map((t) => [t.name.toUpperCase(), t])),
    );
  }
  return (name, manifest) => {
    const upper = name.toUpperCase();
    const own = byLibrary.get(manifest)?.get(upper);
    if (own !== undefined) return own;
    for (const types of byLibrary.values()) {
      const found = types.get(upper);
      if (found !== undefined) return found;
    }
    return undefined;
  };
}

/**
 * The elementary type of the library global `g`, through aliases and
 * subranges: `g.x` names nothing of it. Undefined for any other type.
 */
export function elementaryTypeOfGlobal(
  g: LibraryGlobalEntry,
  manifest: LibraryManifest,
  typeNamed: LibraryTypeLookup,
): string | undefined {
  if (
    g.arrayDimensions !== undefined ||
    (g.referenceKind ?? "none") !== "none"
  ) {
    return undefined;
  }
  const seen = new Set<string>();
  let name = g.type.toUpperCase();
  while (!isElementaryType(name)) {
    const type = seen.has(name) ? undefined : typeNamed(name, manifest);
    if (
      type?.kind !== "alias" ||
      type.baseType === undefined ||
      type.arrayDimensions !== undefined
    ) {
      return undefined;
    }
    seen.add(name);
    name = type.baseType.toUpperCase();
  }
  return name;
}

/** Upper-cased names the sources declare at the top: POUs, types, globals, global lists. */
export function sourceDeclaredNames(
  ast: CompilationUnit,
  withLists = true,
): Set<string> {
  const names = new Set<string>();
  for (const d of [
    ...ast.programs,
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.interfaces,
    ...ast.types,
    ...ast.configurations,
  ]) {
    names.add(d.name.toUpperCase());
  }
  const blocks = [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ];
  for (const b of blocks) {
    if (withLists && b.globalListName !== undefined) {
      names.add(b.globalListName.toUpperCase());
    }
    for (const d of b.declarations) {
      for (const n of d.names) names.add(n.toUpperCase());
    }
  }
  return names;
}
