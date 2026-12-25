// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * INTERNAL declarations of a library (IEC 61131-3 Ed. 3, 6.9.2): open to
 * their own library only. Only a name the compiled source writes is checked,
 * never one a loaded library's declaration has: a block whose base, field or
 * parameter is INTERNAL to its library is used as before. A library that
 * names another library's is warned with the feature library_internal_access.
 * An archive older than the record (`internal`) refuses nothing.
 */

import { walkAST } from "../ast-utils.js";
import type {
  ASTNode,
  CompilationUnit,
  TestFile,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import {
  addClashRename,
  clashRenameRefusal,
  clashRenameTakenBy,
  clashRenamedName,
  declaredBeside,
  type ClashRenames,
} from "../library/clash-renames.js";
import {
  isStandardFunctionName,
  type LibraryReexport,
} from "../library/library-merged-declarations.js";
import { librarySpelling } from "../library/override-library.js";
import { withLibraryOverrides } from "../library/override-library.js";
import { withYieldedFunctions } from "../library/yield-library.js";
import type { CompileError } from "../types.js";
import type { NameLocator } from "./iec3-rules.js";
import {
  libraryStNamespace,
  type SiblingLibraryNamespace,
} from "./library-namespaces.js";
import {
  collectTestFileUses,
  collectUses,
  declaredNames,
  namespaceNames,
  ownedBy,
  testFileDeclaredNames,
  UseCollector,
  type NamePosition,
  type NameRule,
  type PathNode,
} from "./library-name-uses.js";
import { ELEMENTARY_TYPES } from "./type-utils.js";

type Kind = "function" | "type" | "global" | "enumeration value";

/** One declaration of a library, as far as its access goes. */
interface Declared {
  name: string;
  /** `INTERNAL FUNCTION 'F'`, `value 'e' of INTERNAL TYPE 'E'`, for the message. */
  what: string;
  kind: Kind;
  /** Of a value: its enumeration. */
  enumeration?: string;
  library: string;
  namespace: string;
  internal: boolean;
  /** Its name as the library's sources spell it, when `name` may not be. */
  archive?: StlibArchive;
}

/** Upper-cased name → the libraries' declarations of it, in load order. */
type Declarations = Map<string, Declared[]>;

function add(to: Declarations, declared: Declared): void {
  const upper = declared.name.toUpperCase();
  const list = to.get(upper) ?? [];
  list.push(declared);
  to.set(upper, list);
}

/** What `archives` declare, as analysis sees them. */
const archiveDeclarations = (archives: readonly StlibArchive[]): Declarations =>
  declarationsIn(withLibraryOverrides(withYieldedFunctions(archives)).archives);

/** What each of `archives` declares, those a later step replaces too. */
function declarationsIn(archives: readonly StlibArchive[]): Declarations {
  const result: Declarations = new Map();
  for (const archive of archives) {
    const m = archive.manifest;
    if (m.name === STD_FUNCTIONS_LIBRARY) continue;
    const at = {
      library: m.name,
      namespace: libraryStNamespace(archive),
      archive,
    };
    const all = (
      kind: Kind,
      what: string,
      entries: ReadonlyArray<{ name: string; internal?: true }>,
    ): void => {
      for (const e of entries) {
        add(result, {
          ...at,
          kind,
          what: `INTERNAL ${what} '${e.name}'`,
          name: e.name,
          internal: e.internal === true,
        });
      }
    };
    all("function", "FUNCTION", m.functions);
    all("type", "FUNCTION_BLOCK", m.functionBlocks);
    all("type", "INTERFACE", m.interfaces ?? []);
    all("type", "TYPE", m.types);
    all("global", "global variable", m.globals ?? []);
    for (const t of m.types) {
      if (t.qualifiedOnly === true) continue;
      for (const member of t.members ?? []) {
        add(result, {
          ...at,
          kind: "enumeration value",
          what: `value '${member.name}' of INTERNAL TYPE '${t.name}'`,
          name: member.name,
          enumeration: t.name,
          internal: t.internal === true,
        });
      }
    }
  }
  return result;
}

/** What the libraries of a group declare. */
function groupDeclarations(
  ast: CompilationUnit,
  siblings: readonly SiblingLibraryNamespace[],
  ownerOf: (node: ASTNode) => string | undefined,
): Declarations {
  const result: Declarations = new Map();
  for (const sibling of siblings) {
    const own = ownedBy(ast, sibling.name.toUpperCase(), ownerOf);
    const at = { library: sibling.name, namespace: sibling.stNamespace };
    for (const block of own.globalVarBlocks) {
      if (isQualifiedList(block)) continue;
      for (const name of block.declarations.flatMap(namesInList)) {
        add(result, {
          ...at,
          kind: "global",
          what: `INTERNAL global variable '${name}'`,
          name,
          internal: false,
        });
      }
    }
    for (const [what, nodes] of [
      ["FUNCTION", own.functions],
      ["FUNCTION_BLOCK", own.functionBlocks],
      ["INTERFACE", own.interfaces],
      ["PROGRAM", own.programs],
      ["TYPE", own.types],
    ] as const) {
      for (const node of nodes) {
        const internal = node.access?.specifier === "INTERNAL";
        add(result, {
          ...at,
          kind: what === "FUNCTION" ? "function" : "type",
          what: `INTERNAL ${what} '${node.name}'`,
          name: node.name,
          internal,
        });
        if (
          node.kind !== "TypeDeclaration" ||
          node.definition.kind !== "EnumDefinition" ||
          node.qualifiedOnly === true
        ) {
          continue;
        }
        for (const member of node.definition.members) {
          add(result, {
            ...at,
            kind: "enumeration value",
            what: `value '${member.name}' of INTERNAL TYPE '${node.name}'`,
            name: member.name,
            enumeration: node.name,
            internal,
          });
        }
      }
    }
  }
  return result;
}

const hasInternal = (declarations: Declarations): boolean =>
  [...declarations.values()].some((list) => list.some((d) => d.internal));

/** The kinds a name may be of at each position. */
const KINDS: Record<NamePosition, readonly Kind[]> = {
  type: ["type"],
  call: ["function"],
  path: ["type", "global"],
  value: ["type", "global", "function", "enumeration value"],
};

/** Tells of the uses of an INTERNAL declaration by `user`, a library other than `user` declaring it. */
function internalRule(
  declarations: Declarations,
  user: string | undefined,
  /** Whether the bare name does not reach the declaration. */
  isHidden: (d: Declared, upper: string) => boolean = () => false,
  /** Declarations of `user` that another library's stand for. */
  copies: readonly LibraryReexport[] = [],
): NameRule {
  const isOwnCopy = (d: Declared): boolean =>
    copies.some(
      (c) =>
        c.from.toUpperCase() === d.library.toUpperCase() &&
        c.name.toUpperCase() === (d.enumeration ?? d.name).toUpperCase(),
    );
  const candidates = (upper: string, position: NamePosition): Declared[] =>
    (declarations.get(upper) ?? []).filter(
      (d) =>
        KINDS[position].includes(d.kind) &&
        d.library.toUpperCase() !== user?.toUpperCase() &&
        !isOwnCopy(d),
    );
  const message = (d: Declared, hint = ""): string =>
    (user === undefined
      ? `${d.what} of library '${d.library}' cannot be used: it is open to '${d.library}' only`
      : `Library '${user}' uses ${d.what} of library '${d.library}', which is open to '${d.library}' only`) +
    hint;
  const isValue = (d: Declared): boolean => d.kind === "enumeration value";
  return {
    bare: (upper, position) => {
      const isOwn = (d: Declared): boolean =>
        d.library.toUpperCase() === user?.toUpperCase() &&
        KINDS[position].includes(d.kind);
      if (declarations.get(upper)?.some(isOwn) === true) return undefined;
      const list = candidates(upper, position).filter(
        (d) => isValue(d) || !d.internal || !isHidden(d, upper),
      );
      // The type a value is for chooses among enumerations: an open one may be meant
      if (list.some((d) => isValue(d) && !d.internal)) return undefined;
      const used = list.find((d) => !isValue(d)) ?? list[0];
      if (used?.internal !== true) return undefined;
      const open = list.find((d) => !d.internal);
      if (open === undefined) return message(used);
      const name =
        open.archive === undefined
          ? open.name
          : librarySpelling(open.archive, upper);
      return message(
        used,
        `. Write ${open.namespace}.${name} for that of '${open.library}'`,
      );
    },
    qualified: (namespace, upper, position) => {
      const named = candidates(upper, position).filter(
        (d) => d.namespace.toUpperCase() === namespace,
      );
      const [first] = named;
      return first !== undefined && named.every((d) => d.internal)
        ? message(first)
        : undefined;
    },
  };
}

/** Upper-cased namespace → the upper-cased names `NS.X` reaches, enumeration values too. */
function namespacesOf(declarations: Declarations): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const [upper, list] of declarations) {
    for (const { namespace } of list) {
      const ns = namespace.toUpperCase();
      const names = result.get(ns) ?? new Set<string>();
      names.add(upper);
      result.set(ns, names);
    }
  }
  return result;
}

/** Whether the sources ask for `LIST.x`: not where only a value of the name does (separateEnumNames). */
const isQualifiedList = (block: VarBlock): boolean =>
  block.qualifiedOnly === true && block.enumWithName === undefined;

/** The names `d` declares in its list: one several lists or a value share was renamed. */
const namesInList = (d: VarDeclaration): string[] =>
  d.names.map((n) => d.listRenames?.[n.toUpperCase()] ?? n);

/** What the libraries of a group compile are, for the names they use. */
export interface GroupLibraries {
  ast: CompilationUnit;
  siblings: readonly SiblingLibraryNamespace[];
  ownerOf: (node: ASTNode) => string | undefined;
}

/** Whether `copies` tell that the library compiled declares `upper` of `library` too. */
const isCopy = (
  copies: readonly LibraryReexport[],
  library: string,
  upper: string,
): boolean =>
  copies.some(
    (c) =>
      c.from.toUpperCase() === library.toUpperCase() &&
      c.name.toUpperCase() === upper,
  );

/** Whether `list` has an open declaration, an enumeration's value aside. */
const isOpenIn = (list: readonly Declared[] | undefined): boolean =>
  list?.some((d) => !d.internal && d.kind !== "enumeration value") === true;

/**
 * The INTERNAL declarations of `archives` whose name another library, one of
 * `group` too, declares openly, or a standard function or block has: renamed,
 * they leave the bare name to that one. The lowering of `NS.X` follows.
 */
export function hiddenInternalNames(
  archives: readonly StlibArchive[],
  group?: GroupLibraries,
  /** Copies taken out of the library compiled: their bare name means the archive's. */
  copies: readonly LibraryReexport[] = [],
): ClashRenames {
  const renames: ClashRenames = new Map();
  const declarations = declarationsIn(archives);
  if (!hasInternal(declarations)) return renames;
  const siblings =
    group && groupDeclarations(group.ast, group.siblings, group.ownerOf);
  for (const [upper, all] of declarations) {
    if (
      !isStandardFunctionName(upper) &&
      !isOpenIn(all) &&
      !isOpenIn(siblings?.get(upper))
    ) {
      continue;
    }
    for (const { internal, archive, library, kind } of all) {
      if (
        !internal ||
        kind === "enumeration value" ||
        archive === undefined ||
        isCopy(copies, library, upper) ||
        clashRenameRefusal(archive, upper, archives, true) !== undefined ||
        clashRenameTakenBy(archives, upper, library) !== undefined
      ) {
        continue;
      }
      addClashRename(renames, library, upper);
    }
  }
  return renames;
}

/**
 * The globals of `archives` whose name a value of an enumeration of the
 * library compiled, or of one of `group`, has: renamed, they leave the bare
 * name to the value. The other libraries of the group follow the rename.
 */
export function globalsBehindOwnValues(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  group?: GroupLibraries,
): ClashRenames {
  const renames: ClashRenames = new Map();
  const units = (
    group?.siblings.map((s) =>
      ownedBy(ast, s.name.toUpperCase(), group.ownerOf),
    ) ?? [ast]
  ).map((unit) => {
    /** Each value's name → whether an open enumeration has it. */
    const values = new Map<string, boolean>();
    for (const t of unit.types) {
      if (
        t.definition.kind !== "EnumDefinition" ||
        t.qualifiedOnly === true ||
        t.inline?.owner !== undefined
      ) {
        continue;
      }
      for (const m of t.definition.members) {
        const upper = m.name.toUpperCase();
        values.set(
          upper,
          values.get(upper) === true || t.access?.specifier !== "INTERNAL",
        );
      }
    }
    return { unit, values };
  });
  const declares = (unit: CompilationUnit, upper: string): boolean =>
    unit.globalVarBlocks.some(
      (b) =>
        !isQualifiedList(b) &&
        b.declarations
          .flatMap(namesInList)
          .some((n) => n.toUpperCase() === upper),
    );
  const isExternal = (unit: CompilationUnit, upper: string): boolean =>
    [...unit.programs, ...unit.functions, ...unit.functionBlocks].some((pou) =>
      pou.varBlocks.some(
        (b) =>
          b.blockType === "VAR_EXTERNAL" &&
          b.declarations.some((d) =>
            d.names.some((n) => n.toUpperCase() === upper),
          ),
      ),
    );
  /** The names each unit writes that nothing in it declares, collected once needed. */
  const written = new Map<CompilationUnit, Set<string>>();
  const mentions = (unit: CompilationUnit, upper: string): boolean => {
    let heads = written.get(unit);
    if (heads === undefined) {
      const found = new Set<string>();
      collectUses(
        new UseCollector(
          { bare: () => undefined },
          namespaceNames(archives),
          declaredNames(unit),
          undefined,
          undefined,
          undefined,
          (_, head) => found.add(head.toUpperCase()),
        ),
        unit,
        ast,
        archives,
      );
      written.set(unit, (heads = found));
    }
    return heads.has(upper);
  };
  for (const [upper, all] of declarationsIn(archives)) {
    const globals = all.filter((d) => d.kind === "global" && !d.internal);
    const having = units.filter(({ values }) => values.has(upper));
    if (
      globals.length === 0 ||
      having.length === 0 ||
      having.some(({ unit }) => declares(unit, upper))
    ) {
      continue;
    }
    const isSeveral =
      globals.length > 1 || units.some(({ unit }) => declares(unit, upper));
    // Which of several a VAR_EXTERNAL names is not told, but in the library of one
    if (
      isSeveral &&
      units.some(
        ({ unit }) => !declares(unit, upper) && isExternal(unit, upper),
      )
    ) {
      continue;
    }
    // Elsewhere in the group the name means the global, if nothing else open has it
    const isShared =
      isSeveral ||
      having.some(({ values }) => values.get(upper) === true) ||
      all.some((d) => d.kind === "enumeration value" && !d.internal);
    if (
      isShared &&
      units.some(
        ({ unit, values }) =>
          !values.has(upper) && !declares(unit, upper) && mentions(unit, upper),
      )
    ) {
      continue;
    }
    for (const { archive, library } of globals) {
      if (
        archive !== undefined &&
        clashRenameRefusal(archive, upper, archives, true) === undefined &&
        clashRenameTakenBy(archives, upper, library) === undefined
      ) {
        addClashRename(renames, library, upper);
      }
    }
  }
  return renames;
}

/**
 * The INTERNAL declarations of the libraries of `group` whose name another of
 * them or one of `archives` declares openly, or a standard function has, by
 * upper-cased library: a bare name elsewhere means the open one.
 */
export function hiddenSiblingNames(
  group: GroupLibraries,
  archives: readonly StlibArchive[],
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  const declarations = groupDeclarations(
    group.ast,
    group.siblings,
    group.ownerOf,
  );
  if (!hasInternal(declarations)) return result;
  const loaded = declarationsIn(archives);
  for (const [upper, list] of declarations) {
    if (
      !isStandardFunctionName(upper) &&
      !isOpenIn(list) &&
      !isOpenIn(loaded.get(upper))
    ) {
      continue;
    }
    for (const { internal, kind, library } of list) {
      if (!internal || kind === "enumeration value") continue;
      const key = library.toUpperCase();
      result.set(key, (result.get(key) ?? new Set<string>()).add(upper));
    }
  }
  return result;
}

/** An enumeration whose values bare names may mean, by its emitted name. */
interface ValueOwner {
  enumeration: string;
  library: string;
  internal: boolean;
}

/** The enumeration a bare value in `library` means, where it differs from the usual lookup. */
function valueMeant(
  list: readonly ValueOwner[],
  library: string,
  /** A global of the group has the name too. */
  besideGlobal: boolean,
): ValueOwner | undefined {
  if (list.length < 2) {
    const [only] = list;
    return besideGlobal && only?.library === library ? only : undefined;
  }
  const own = list.filter((o) => o.library === library);
  const left = own.length > 0 ? own : list.filter((o) => !o.internal);
  return new Set(left.map((o) => o.enumeration.toUpperCase())).size === 1
    ? left[0]
    : undefined;
}

/** A global with the name of an enumeration's value (separateEnumNames). */
interface GlobalOwner {
  library: string;
  list: string;
  /** Its name after the renames. */
  name: string;
}

/**
 * Upper-cased name → the global a bare name of `library` means
 * though an enumeration has a value of the name: its own global's, else the
 * only one of its group where the others' enumerations are INTERNAL.
 */
function globalsMeant(
  library: string,
  globals: ReadonlyMap<string, readonly GlobalOwner[]>,
  owners: ReadonlyMap<string, readonly ValueOwner[]>,
): Map<string, GlobalOwner> {
  const meant = new Map<string, GlobalOwner>();
  for (const [upper, list] of globals) {
    const values = owners.get(upper) ?? [];
    const own = list.filter((g) => g.library === library);
    if (
      values.length === 0 ||
      values.some(
        (o) => o.library === library || (own.length === 0 && !o.internal),
      )
    ) {
      continue;
    }
    const [only, ...more] = own.length > 0 ? own : list;
    if (only !== undefined && more.length === 0) meant.set(upper, only);
  }
  return meant;
}

/**
 * Sets `defaultEnumType` on each bare value that several enumerations have:
 * the library's own, else the only one that is not INTERNAL in another. In a
 * group, resolves the uses of a global whose name a value has too.
 * Call once the declarations have their emitted names.
 */
export function settleValuesBesideInternal(
  ast: CompilationUnit,
  library: { name: string } | GroupLibraries,
  archives: readonly StlibArchive[],
  /** Copies taken out of the sources: another library's declaration is theirs too. */
  copies: readonly LibraryReexport[] = [],
  /** The emitted name of a declaration of the group. */
  emittedName: (library: string, name: string) => string = (_, name) => name,
  /** The renamed declarations of `archives`. */
  renames: ClashRenames = new Map(),
): void {
  const isCopied = (enumeration: string, from: string): string[] =>
    copies
      .filter(
        (c) =>
          c.from.toUpperCase() === from &&
          [c.name, emittedName(c.from, c.name)].some(
            (n) => n.toUpperCase() === enumeration.toUpperCase(),
          ),
      )
      .map((c) => c.library.toUpperCase());
  const globals = new Map<string, GlobalOwner[]>();
  const owners = new Map<string, ValueOwner[]>();
  const add = (members: readonly { name: string }[], o: ValueOwner): void => {
    for (const { name } of members) {
      const upper = name.toUpperCase();
      const list = owners.get(upper) ?? [];
      list.push(o);
      owners.set(upper, list);
    }
  };
  const compiled =
    "siblings" in library
      ? library.siblings.map(({ name }) => ({
          name: name.toUpperCase(),
          view: ownedBy(ast, name.toUpperCase(), library.ownerOf),
        }))
      : [{ name: library.name.toUpperCase(), view: ast }];
  for (const { name, view } of compiled) {
    for (const t of view.types) {
      if (
        t.definition.kind !== "EnumDefinition" ||
        t.qualifiedOnly === true ||
        t.inline?.owner !== undefined
      ) {
        continue;
      }
      for (const holder of new Set([name, ...isCopied(t.name, name)])) {
        add(t.definition.members, {
          enumeration: t.name,
          library: holder,
          internal: t.access?.specifier === "INTERNAL",
        });
      }
    }
    if (!("siblings" in library)) continue;
    for (const block of view.globalVarBlocks) {
      const list = block.globalListName;
      if (list === undefined || block.enumWithName === undefined) continue;
      for (const d of block.declarations) {
        for (const [i, declared] of namesInList(d).entries()) {
          const upper = declared.toUpperCase();
          const known = globals.get(upper) ?? [];
          known.push({ library: name, list, name: d.names[i]! });
          globals.set(upper, known);
        }
      }
    }
  }
  /** The open globals renamed (globalsBehindOwnValues): declared name → name. */
  const loadedAs = new Map<string, string>();
  for (const { manifest } of archives) {
    for (const upper of renames.get(manifest.name) ?? []) {
      const name = clashRenamedName(upper, manifest.name);
      const g = manifest.globals?.find((d) => d.name.toUpperCase() === name);
      if (g !== undefined) loadedAs.set(upper, name);
    }
  }
  for (const { manifest } of archives) {
    for (const t of manifest.types) {
      if (t.qualifiedOnly === true) continue;
      const from = manifest.name.toUpperCase();
      for (const holder of new Set([from, ...isCopied(t.name, from)])) {
        add(t.members ?? [], {
          enumeration: t.cppName ?? t.name,
          library: holder,
          internal: t.internal === true,
        });
      }
    }
  }
  /** The uses of each library: settled once every VAR_EXTERNAL has its new name, a base's too. */
  const settleUses: (() => void)[] = [];
  for (const { name, view } of compiled) {
    const meant = new Map<string, string>();
    const globalOf = globalsMeant(name, globals, owners);
    for (const [upper, list] of owners) {
      const owner = valueMeant(list, name, globals.has(upper));
      if (owner !== undefined && !globalOf.has(upper)) {
        meant.set(upper, owner.enumeration);
      }
    }
    if (
      meant.size === 0 &&
      globalOf.size === 0 &&
      loadedAs.size === 0 &&
      globals.size === 0
    ) {
      continue;
    }
    // An enumeration's own declaration names no value of another
    const others: CompilationUnit = {
      ...view,
      types: view.types.filter((t) => t.definition.kind !== "EnumDefinition"),
    };
    const ownGlobals = new Set(
      others.globalVarBlocks
        .filter((b) => !isQualifiedList(b))
        .flatMap((b) =>
          b.declarations.flatMap(namesInList).map((n) => n.toUpperCase()),
        ),
    );
    /** The globals of other libraries that the library names bare, by their names now. */
    const loadedOf = new Map(
      [...loadedAs].filter(
        ([upper]) =>
          !ownGlobals.has(upper) &&
          !owners.get(upper)?.some((o) => o.library === name),
      ),
    );
    const withoutGlobals = declaredNames({ ...others, globalVarBlocks: [] });
    const markGlobal = (
      node: PathNode,
      head: string,
      /** A name now, or a variable of a list of the group. */
      global: GlobalOwner | string,
    ): void => {
      // `LD.red` of the group is that list's already
      if (node.kind !== "ForStatement" && node.ownList !== undefined) return;
      if (typeof global !== "string" && node.kind !== "ForStatement") {
        // As a name of the list's own declarations
        node.ownList = global.list;
      } else if (node.kind === "ForStatement") {
        node.controlVariable =
          typeof global === "string" ? global : global.name;
        if (typeof global !== "string") node.globalList = global.list;
      } else if (typeof global === "string") {
        if (node.kind === "VariableExpression") node.name = global;
        else node.functionName = global + node.functionName.slice(head.length);
      }
    };
    /** By POU: the globals its VAR_EXTERNALs name where a bare name is not theirs. */
    const externals = new Map<string, Map<string, GlobalOwner | string>>();
    const pous = [
      ...others.programs,
      ...others.functions,
      ...others.functionBlocks,
    ];
    for (const pou of pous) {
      const named = new Map<string, GlobalOwner | string>();
      for (const block of pou.varBlocks) {
        if (block.blockType !== "VAR_EXTERNAL") continue;
        for (const d of block.declarations) {
          d.names = d.names.map((n) => {
            const upper = n.toUpperCase();
            const meantHere = globalOf.get(upper)?.name ?? loadedOf.get(upper);
            if (meantHere !== undefined) return meantHere;
            if (ownGlobals.has(upper)) return n;
            const list = globals.get(upper) ?? [];
            const global =
              list.length === 1
                ? list[0]!
                : list.length === 0
                  ? loadedAs.get(upper)
                  : undefined;
            if (global === undefined) return n;
            named.set(upper, global);
            return typeof global === "string" ? global : global.name;
          });
        }
      }
      if (named.size > 0) externals.set(pou.name.toUpperCase(), named);
    }
    settleUses.push(() => {
      const blocks = new Map(
        others.functionBlocks.map((fb) => [fb.name.toUpperCase(), fb]),
      );
      for (const pou of externals.size === 0 ? [] : pous) {
        // A derived block has its base's too
        const named = new Map(externals.get(pou.name.toUpperCase()));
        let base =
          pou.kind === "FunctionBlockDeclaration" ? pou.extends : undefined;
        const seen = new Set<string>();
        while (base !== undefined && !seen.has(base.toUpperCase())) {
          const upper = base.toUpperCase();
          seen.add(upper);
          for (const [n, global] of externals.get(upper) ?? []) {
            if (!named.has(n)) named.set(n, global);
          }
          base = blocks.get(upper)?.extends;
        }
        if (named.size === 0) continue;
        // The uses, no longer hidden by the declaration
        collectUses(
          new UseCollector(
            { bare: () => undefined },
            namespaceNames(archives),
            withoutGlobals,
            undefined,
            undefined,
            undefined,
            (node, head) => {
              const global = named.get(head.toUpperCase());
              if (global !== undefined) markGlobal(node, head, global);
            },
          ),
          {
            ...others,
            types: [],
            globalVarBlocks: [],
            programs: pou.kind === "ProgramDeclaration" ? [pou] : [],
            functions: pou.kind === "FunctionDeclaration" ? [pou] : [],
            functionBlocks:
              pou.kind === "FunctionBlockDeclaration" ? [pou] : [],
          },
          ast,
          archives,
        );
      }
      const collector = new UseCollector(
        { bare: () => undefined },
        namespaceNames(archives),
        // A global of its own is what `globalOf` tells of
        withoutGlobals,
        undefined,
        undefined,
        (v) => {
          if (v.ownList !== undefined) return;
          const upper = v.name.toUpperCase();
          if (globalOf.has(upper) || ownGlobals.has(upper)) return;
          const enumeration = meant.get(upper);
          if (enumeration !== undefined) v.defaultEnumType = enumeration;
          else if (globals.has(upper) && owners.has(upper))
            v.besideGlobal = true;
        },
        (node, head) => {
          const upper = head.toUpperCase();
          const global = globalOf.get(upper) ?? loadedOf.get(upper);
          if (global !== undefined) markGlobal(node, head, global);
        },
      );
      collectUses(collector, others, ast, archives);
    });
  }
  for (const settle of settleUses) settle();
  spellConstantValues(ast);
}

/**
 * Writes `E#v` for the settled values in bounds, lengths and constants of an
 * elementary type: these are computed by name, and expect no enumeration.
 */
function spellConstantValues(ast: CompilationUnit): void {
  const spell = (root: ASTNode): void =>
    walkAST(root, (node) => {
      if (node.kind !== "VariableExpression") return;
      const v = node as VariableExpression;
      if (v.defaultEnumType === undefined) return;
      v.fieldAccess = [v.name];
      v.accessChain = [{ kind: "field", name: v.name }];
      v.name = v.defaultEnumType;
      v.typedLiteral = true;
      delete v.defaultEnumType;
    });
  walkAST(ast, (node) => {
    if (node.kind === "TypeReference") {
      // walkAST does not enter these
      const type = node as TypeReference;
      for (const e of [
        ...(type.unresolvedArray?.dimensions ?? []).flatMap((d) => [
          d.start,
          d.end,
        ]),
        type.lengthExpression,
        type.elementLengthExpression,
      ]) {
        if (e !== undefined) spell(e);
      }
    } else if (
      node.kind === "ArrayDefinition" ||
      node.kind === "SubrangeDefinition"
    ) {
      spell(node);
    } else if (node.kind === "VarBlock" && (node as VarBlock).isConstant) {
      for (const d of (node as VarBlock).declarations) {
        if (
          d.initialValue !== undefined &&
          ELEMENTARY_TYPES[d.type.name.toUpperCase()] !== undefined
        ) {
          spell(d.initialValue);
        }
      }
    }
  });
}

/**
 * `archives` with each INTERNAL enumeration that shares a value with an open
 * one, with one of `ast` or with another open declaration, as qualified-only:
 * the bare name is the other's, unless the expected type is the enumeration.
 * One of which `uses` tell that another value is used keeps them all.
 */
export function withInternalValuesHidden(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  uses: readonly CompileError[],
  /** Copies taken out of the library compiled: the archive's stays its own. */
  copies: readonly LibraryReexport[] = [],
): StlibArchive[] {
  const isBesideCopy = (library: string, upper: string): boolean =>
    copies.some((c) => c.name.toUpperCase() === upper) &&
    !isCopy(copies, library, upper);
  const open = new Set<string>();
  for (const { definition, qualifiedOnly } of ast.types) {
    if (definition.kind !== "EnumDefinition" || qualifiedOnly === true) {
      continue;
    }
    for (const m of definition.members) open.add(m.name.toUpperCase());
  }
  const types = archives.flatMap((a) =>
    a.manifest.types.map((t) => ({ t, library: a.manifest.name })),
  );
  // A use is told by the declared name, a renamed enumeration's too
  const told = (library: string, name: string): string =>
    ` of INTERNAL TYPE '${declaredBeside(name, library)}'`;
  for (const { t } of types) {
    if (t.internal === true || t.qualifiedOnly === true) continue;
    for (const m of t.members ?? []) open.add(m.name.toUpperCase());
  }
  for (const [upper, list] of declarationsIn(archives)) {
    if (list.some((d) => !d.internal)) open.add(upper);
  }
  const hiding = types.filter(
    ({ t, library }) =>
      t.internal === true &&
      t.qualifiedOnly !== true &&
      !isCopy(copies, library, t.name.toUpperCase()) &&
      !uses.some((u) => u.message.includes(told(library, t.name))) &&
      t.members?.some((m) => open.has(m.name.toUpperCase())) === true,
  );
  if (hiding.length === 0 && copies.length === 0) return [...archives];
  const hidden = new Set(hiding.map(({ t }) => t));
  return archives.map((a) =>
    a.manifest.types.some(
      (t) =>
        hidden.has(t) || isBesideCopy(a.manifest.name, t.name.toUpperCase()),
    )
      ? {
          ...a,
          manifest: {
            ...a.manifest,
            types: a.manifest.types.map((t) =>
              hidden.has(t)
                ? {
                    ...t,
                    qualifiedOnly: true as const,
                    valuesByType: true as const,
                  }
                : isBesideCopy(a.manifest.name, t.name.toUpperCase())
                  ? { ...t, besideCopy: true as const }
                  : t,
            ),
          },
        }
      : a,
  );
}

/**
 * The uses in `ast` of what `archives` declare INTERNAL. `library` is the
 * library being compiled, undefined for a program.
 */
export function internalLibraryNameUses(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  library: string | undefined,
  /** Those of {@link hiddenInternalNames}, `archives` being as loaded. */
  hidden: ClashRenames,
  locate?: NameLocator,
  copies: readonly LibraryReexport[] = [],
): CompileError[] {
  const declarations = archiveDeclarations(archives);
  if (!hasInternal(declarations)) return [];
  const c = new UseCollector(
    internalRule(
      declarations,
      library,
      (d, upper) => hidden.get(d.library)?.has(upper) === true,
      copies,
    ),
    namespacesOf(declarations),
    declaredNames(ast),
    locate,
  );
  collectUses(c, ast, ast, archives);
  return c.warnings;
}

/** The uses, in a group compile, of what another library of the group or an archive declares INTERNAL. */
export function siblingInternalNameUses(
  { ast, siblings, ownerOf }: GroupLibraries,
  archives: readonly StlibArchive[],
  /** Those of {@link hiddenInternalNames}, `archives` being as loaded. */
  hidden: ClashRenames,
  /** Those of {@link hiddenSiblingNames}. */
  hiddenSiblings: ReadonlyMap<string, ReadonlySet<string>>,
  locate?: NameLocator,
): CompileError[] {
  // A library of the group comes before an archive
  const declarations = groupDeclarations(ast, siblings, ownerOf);
  for (const list of archiveDeclarations(archives).values()) {
    for (const d of list) add(declarations, d);
  }
  if (!hasInternal(declarations)) return [];
  const namespaces = namespacesOf(declarations);
  return siblings.flatMap((sibling) => {
    const view = ownedBy(ast, sibling.name.toUpperCase(), ownerOf);
    const c = new UseCollector(
      internalRule(declarations, sibling.name, (d, upper) =>
        d.archive === undefined
          ? hiddenSiblings.get(d.library.toUpperCase())?.has(upper) === true
          : hidden.get(d.library)?.has(upper) === true,
      ),
      namespaces,
      declaredNames(view),
      locate,
    );
    collectUses(c, view, ast, archives);
    return c.warnings;
  });
}

/** The same uses in a `--test` file, which is outside every loaded library. */
export function testFileInternalNameUses(
  testFile: TestFile,
  archives: readonly StlibArchive[],
  sourceAst: CompilationUnit | undefined,
  locate?: NameLocator,
): CompileError[] {
  const declarations = archiveDeclarations(archives);
  if (!hasInternal(declarations)) return [];
  const c = new UseCollector(
    internalRule(declarations, undefined),
    namespacesOf(declarations),
    testFileDeclaredNames(testFile, sourceAst),
    locate,
  );
  collectTestFileUses(c, testFile);
  return c.warnings;
}
