// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TYPEs and INTERFACEs several libraries of a group declare identically
 * (`HRESULT`, `ITcUnknown`): one type, declared by the first library that has
 * it. Two declarations are identical when they are written alike and each name
 * in them reaches an identical declaration. A FUNCTION_BLOCK is never merged.
 */

import type {
  ASTNode,
  CompilationUnit,
  InterfaceDeclaration,
  TypeDeclaration,
} from "../frontend/ast.js";
import type {
  LibraryGroupCompileMetadata,
  LibraryGroupLibrary,
} from "./library-group.js";
import type {
  LibraryChunk,
  LibraryManifest,
  StlibArchive,
} from "./library-manifest.js";
import { StdFunctionRegistry } from "../semantic/std-function-registry.js";
import { isElementaryType } from "../semantic/type-registry.js";
import { declarationNamed } from "../frontend/declaration-index.js";

type Mergeable = TypeDeclaration | InterfaceDeclaration;

/** Upper-cased library name → upper-cased declared name → the upper-cased library whose declaration stands for it. */
export type MergedDeclarations = ReadonlyMap<
  string,
  ReadonlyMap<string, string>
>;

/** What a name none of the compared libraries declares is, for {@link identicalDeclarations}. */
export interface OutsideNames {
  /**
   * The declaration `upper`, written in `library`, reaches in a loaded
   * archive, as text that is equal only for the same one.
   */
  resolve: (library: string, upper: string) => string | undefined;
  /** The length of a STRING without one in `library`. */
  stringLength: (library: string) => number;
}

/** The names `archive` exports, its enumeration members in reach of a bare name included. */
function exportedNames(archive: StlibArchive): ReadonlySet<string> {
  const known = EXPORTED.get(archive);
  if (known !== undefined) return known;
  const m = archive.manifest;
  const names = new Set(
    [
      ...m.types,
      ...(m.interfaces ?? []),
      ...m.functionBlocks,
      ...m.functions,
      ...(m.globals ?? []),
      ...m.types.flatMap((t) =>
        t.qualifiedOnly === true ? [] : (t.members ?? []),
      ),
    ].map((d) => d.name.toUpperCase()),
  );
  EXPORTED.set(archive, names);
  return names;
}
const EXPORTED = new WeakMap<StlibArchive, ReadonlySet<string>>();

/** `archives` in the order a name resolves: the bundled ones last. */
function ranked(archives: readonly StlibArchive[]): StlibArchive[] {
  return [
    ...archives.filter((a) => !a.manifest.isBuiltin),
    ...archives.filter((a) => a.manifest.isBuiltin),
  ];
}

/** `upper` as the first of `archives` declaring it has it. */
function outsideName(
  archives: readonly StlibArchive[],
  upper: string,
): string | undefined {
  const declarer = ranked(archives).find((a) => exportedNames(a).has(upper));
  return declarer === undefined
    ? undefined
    : `${declarer.manifest.name.toUpperCase()}:${upper}`;
}

/** {@link OutsideNames} of a group, whose libraries all see `archives`. */
export function outsideOfGroup(
  archives: readonly StlibArchive[],
  stringLength: number,
): OutsideNames {
  return {
    resolve: (_library, upper) => outsideName(archives, upper),
    stringLength: () => stringLength,
  };
}

const STANDARD_FUNCTIONS = new StdFunctionRegistry();

/** Whether `upper`, called bare, is a standard function unless something declares it. */
export function isStandardFunctionName(upper: string): boolean {
  return STANDARD_FUNCTIONS.isStandardFunction(upper);
}

/** Fields whose string names a type. */
const TYPE_FIELDS: ReadonlySet<string> = new Set([
  "typePrefix",
  "typeName",
  "elementTypeName",
]);

/** Nodes whose own names are written, not looked up. */
const DECLARING_KINDS: ReadonlySet<string> = new Set([
  "TypeDeclaration",
  "InterfaceDeclaration",
  "VarDeclaration",
  "EnumMember",
  "MethodDeclaration",
  "PropertyDeclaration",
  "StructElementInitializer",
]);

/** The members of the enumerations written in place in `node`. */
function inlineMembers(node: ASTNode): ReadonlySet<string> {
  const names = new Set<string>();
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    for (const [key, held] of Object.entries(value)) {
      if (key === "inlineDefinition") {
        const def = held as { members?: ReadonlyArray<{ name: string }> };
        for (const m of def.members ?? []) names.add(m.name.toUpperCase());
      }
      visit(held);
    }
  };
  visit(node);
  return names;
}

/** Node fields that say where a declaration is, not what it declares. */
const POSITION_KEYS: ReadonlySet<string> = new Set([
  "libraryOwner",
  "fileName",
  "file",
]);

/** The library owning a top-level node of a group compile, upper-cased. */
export function groupOwnerOf(
  metadata: LibraryGroupCompileMetadata,
): (node: ASTNode) => string | undefined {
  const files = new Map(
    metadata.sourceOwners.map((o) => [o.fileName, o.library.toUpperCase()]),
  );
  return (node) =>
    node.libraryOwner?.toUpperCase() ??
    (node.sourceSpan.file === undefined
      ? undefined
      : files.get(node.sourceSpan.file));
}

/** Find the identical declarations of `ast`, before any lowering. */
export function identicalDeclarations(
  ast: CompilationUnit,
  metadata: LibraryGroupCompileMetadata,
  outside: OutsideNames,
  ownerOf: (node: ASTNode) => string | undefined = groupOwnerOf(metadata),
): MergedDeclarations {
  const order = metadata.libraries.map((l) => l.name.toUpperCase());
  const namespaces = new Map(
    metadata.libraries.map((l) => [
      (l.stNamespace ?? l.name).toUpperCase(),
      l.name.toUpperCase(),
    ]),
  );
  // Upper-cased name → library → its declarations of that name, any kind
  const declared = new Map<string, Map<string, ASTNode[]>>();
  const add = (node: ASTNode, name: string): void => {
    const library = ownerOf(node);
    if (library === undefined) return;
    const byLibrary =
      declared.get(name.toUpperCase()) ?? new Map<string, ASTNode[]>();
    const list = byLibrary.get(library) ?? [];
    list.push(node);
    byLibrary.set(library, list);
    declared.set(name.toUpperCase(), byLibrary);
  };
  for (const d of [
    ...ast.types,
    ...ast.interfaces,
    ...ast.functionBlocks,
    ...ast.functions,
    ...ast.programs,
  ]) {
    add(d, d.name);
  }
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) add(block, name);
    }
  }

  // Upper-cased member → library → its enumerations with that member
  const memberOf = new Map<string, Map<string, Set<string>>>();
  for (const t of ast.types) {
    if (t.definition.kind !== "EnumDefinition" || t.qualifiedOnly === true) {
      continue;
    }
    const library = ownerOf(t);
    if (library === undefined) continue;
    for (const m of t.definition.members) {
      const upper = m.name.toUpperCase();
      const byLibrary = memberOf.get(upper) ?? new Map<string, Set<string>>();
      const types = byLibrary.get(library) ?? new Set<string>();
      types.add(t.name.toUpperCase());
      byLibrary.set(library, types);
      memberOf.set(upper, byLibrary);
    }
  }

  const mergeable = (node: ASTNode): node is Mergeable =>
    (node.kind === "TypeDeclaration" &&
      (node as TypeDeclaration).systemType !== true) ||
    (node.kind === "InterfaceDeclaration" &&
      (node as InterfaceDeclaration).library === undefined);
  /** Name and library → the class of identical declarations it is in. */
  const classes = new Map<string, string>();
  const key = (library: string, name: string): string => `${library}.${name}`;
  const candidates: Array<{ library: string; name: string; node: Mergeable }> =
    [];
  for (const [name, byLibrary] of declared) {
    if (byLibrary.size < 2) continue;
    for (const [library, nodes] of byLibrary) {
      const only = nodes.length === 1 ? nodes[0] : undefined;
      if (only === undefined || !mergeable(only)) continue;
      candidates.push({ library, name, node: only });
      classes.set(key(library, name), name);
    }
  }
  if (candidates.length < 2) return new Map();

  const declaredAs = (library: string, upper: string): string =>
    `${classes.get(key(library, upper)) ?? key(library, upper)}@${upper}`;
  const memberAs = (library: string, upper: string): string | undefined => {
    const types = memberOf.get(upper)?.get(library);
    return types === undefined
      ? undefined
      : `${[...types]
          .map((t) => declaredAs(library, t))
          .sort()
          .join("|")}.${upper}`;
  };
  /** What `name`, written in `library`, reaches; text of its own when that is unknown. */
  const reached = (
    library: string,
    name: string,
    use: "type" | "value" | "call",
  ): string => {
    const upper = name.toUpperCase();
    const embedded = /^(__INLINE_ARRAY_|__VLA_\d+D_)(.+)$/.exec(upper);
    if (embedded !== null) {
      return `${embedded[1]!}${reached(library, embedded[2]!, use)}`;
    }
    const dot = upper.indexOf(".");
    if (dot > 0) {
      const from = namespaces.get(upper.slice(0, dot));
      const plain = upper.slice(dot + 1);
      return from !== undefined && declared.get(plain)?.has(from) === true
        ? declaredAs(from, plain)
        : `?${library}.${upper}`;
    }
    const byLibrary = declared.get(upper);
    if (byLibrary?.has(library) === true) return declaredAs(library, upper);
    const own = memberAs(library, upper);
    if (own !== undefined) return own;
    if (
      use === "type" &&
      (isElementaryType(upper) || /^(__|ANY|BIT$)/.test(upper))
    ) {
      return upper;
    }
    const elsewhere = outside.resolve(library, upper);
    if (elsewhere !== undefined) return elsewhere;
    if (use === "call" && isStandardFunctionName(upper)) return upper;
    if (use === "value" && upper === "NULL") return upper;
    for (const sibling of order) {
      if (byLibrary?.has(sibling) === true) return declaredAs(sibling, upper);
    }
    for (const sibling of order) {
      const member = memberAs(sibling, upper);
      if (member !== undefined) return member;
    }
    return `?${library}.${upper}`;
  };
  const isString = (name: unknown): boolean =>
    typeof name === "string" && /^W?STRING$/i.test(name);
  const shape = (library: string, node: Mergeable): string => {
    const inline = inlineMembers(node);
    return JSON.stringify(
      node,
      function (this: unknown, field, value: unknown) {
        if (typeof value === "object" && value !== null) {
          // Where a declaration is written is not part of what it declares
          if ("startLine" in value) return undefined;
          return field === "extends" && Array.isArray(value)
            ? value.map((name) => reached(library, String(name), "type"))
            : value;
        }
        if (POSITION_KEYS.has(field)) return undefined;
        if (typeof value !== "string" || Array.isArray(this)) return value;
        const holder = this as {
          kind?: string;
          maxLength?: unknown;
          elementMaxLength?: unknown;
        };
        const kind = holder.kind ?? "";
        if (DECLARING_KINDS.has(kind) && field === "name") return value;
        if (
          TYPE_FIELDS.has(field) ||
          (kind === "TypeReference" && field === "name")
        ) {
          const type = reached(library, value, "type");
          const length =
            field === "elementTypeName"
              ? holder.elementMaxLength
              : holder.maxLength;
          return isString(value) && length === undefined
            ? `${type}(${outside.stringLength(library)})`
            : type;
        }
        if (field === "maxLength" || field === "elementMaxLength") {
          return reached(library, value, "value");
        }
        if (kind === "FunctionCallExpression" && field === "functionName") {
          return reached(library, value, "call");
        }
        if (kind === "VariableExpression" && field === "name") {
          return inline.has(value.toUpperCase())
            ? value
            : reached(library, value, "value");
        }
        return value;
      },
    );
  };
  // Split classes until each holds only declarations of one shape
  for (;;) {
    const next = new Map<string, string>();
    for (const { library, name, node } of candidates) {
      next.set(key(library, name), `${name} ${shape(library, node)}`);
    }
    const ids = new Map<string, string>();
    let changed = false;
    const before = new Set(classes.values()).size;
    for (const [at, text] of next) {
      let id = ids.get(text);
      if (id === undefined) {
        id = `#${ids.size}`;
        ids.set(text, id);
      }
      next.set(at, id);
    }
    if (ids.size !== before) changed = true;
    for (const [at, id] of next) classes.set(at, id);
    if (!changed) break;
  }

  const merged = new Map<string, Map<string, string>>();
  const first = new Map<string, string>();
  const byOrder = [...candidates].sort(
    (a, b) => order.indexOf(a.library) - order.indexOf(b.library),
  );
  for (const { library, name } of byOrder) {
    const id = `${name} ${classes.get(key(library, name))!}`;
    const owner = first.get(id);
    if (owner === undefined) {
      first.set(id, library);
      continue;
    }
    const names = merged.get(library) ?? new Map<string, string>();
    names.set(name, owner);
    merged.set(library, names);
  }
  return merged;
}

/** A library as {@link identicalDeclarations} needs it. */
function member(name: string, stNamespace: string): LibraryGroupLibrary {
  return { name, stNamespace, version: "", namespace: "", files: [] };
}

/** An export of a library that is another library's declaration. */
export interface LibraryReexport {
  library: string;
  /** Declared name. */
  name: string;
  /** The library declaring it. */
  from: string;
}

/**
 * Take out of `ast`, a library being compiled, each TYPE and INTERFACE a
 * dependency declares identically: the dependency's stands for it. Only the
 * first dependency declaring the name counts, which a bare name reaches, and
 * only one whose archive carries its sources. `parse` gives their AST.
 */
export function mergeWithDependencies(
  ast: CompilationUnit,
  libraryName: string,
  dependencies: readonly StlibArchive[],
  parse: (archive: StlibArchive) => CompilationUnit | undefined,
  stringLength: number,
): LibraryReexport[] {
  const own = new Set(
    [...ast.types, ...ast.interfaces].map((d) => d.name.toUpperCase()),
  );
  const declarers = new Map<string, StlibArchive>();
  for (const archive of dependencies) {
    const m = archive.manifest;
    for (const d of [...m.types, ...(m.interfaces ?? [])]) {
      const upper = d.name.toUpperCase();
      if (own.has(upper) && !declarers.has(upper)) {
        declarers.set(upper, archive);
      }
    }
  }
  const merged = new Map<string, string>();
  for (const archive of new Set(declarers.values())) {
    const unit = parse(archive);
    if (unit === undefined) continue;
    const from = archive.manifest.name;
    if (from.toUpperCase() === libraryName.toUpperCase()) continue;
    // As its archive records them: the attribute may not be read here
    const qualified = new Set(
      archive.manifest.types
        .filter((t) => t.qualifiedOnly === true)
        .map((t) => t.name.toUpperCase()),
    );
    for (const t of unit.types) {
      if (qualified.has(t.name.toUpperCase())) t.qualifiedOnly = true;
      else delete t.qualifiedOnly;
    }
    const seenByIt = dependencies.filter((d) =>
      archive.dependencies.some((r) => r.name === d.manifest.name),
    );
    const outside: OutsideNames = {
      resolve: (library, upper) => {
        if (library === from.toUpperCase()) {
          // Two candidates: which one its compile took is not recorded here
          const all = seenByIt.filter((d) => exportedNames(d).has(upper));
          return all.length > 1 ? undefined : outsideName(all, upper);
        }
        const name = outsideName(dependencies, upper);
        return name === `${from.toUpperCase()}:${upper}` ? undefined : name;
      },
      stringLength: (library) =>
        library === from.toUpperCase()
          ? (archive.manifest.stringDefaultLength ?? 254)
          : stringLength,
    };
    const metadata: LibraryGroupCompileMetadata = {
      libraries: [
        member(from, archive.manifest.stNamespace ?? from),
        member(libraryName, libraryName),
      ],
      sourceOwners: [],
    };
    const both = {
      ...ast,
      types: [...unit.types, ...ast.types],
      interfaces: [...unit.interfaces, ...ast.interfaces],
      functionBlocks: [...unit.functionBlocks, ...ast.functionBlocks],
      functions: [...unit.functions, ...ast.functions],
      programs: [...unit.programs, ...ast.programs],
      globalVarBlocks: [...unit.globalVarBlocks, ...ast.globalVarBlocks],
    };
    const theirs = new Set<ASTNode>([
      ...unit.types,
      ...unit.interfaces,
      ...unit.functionBlocks,
      ...unit.functions,
      ...unit.programs,
      ...unit.globalVarBlocks,
    ]);
    const same = identicalDeclarations(both, metadata, outside, (node) =>
      theirs.has(node) ? from.toUpperCase() : libraryName.toUpperCase(),
    );
    for (const name of same.get(libraryName.toUpperCase())?.keys() ?? []) {
      if (declarers.get(name) === archive) merged.set(name, from);
    }
  }
  if (merged.size === 0) return [];
  const stays = (d: { name: string }): boolean =>
    !merged.has(d.name.toUpperCase());
  const reexports = [...ast.types, ...ast.interfaces]
    .filter((d) => !stays(d))
    .map((d) => ({
      library: libraryName,
      name: d.name,
      from: merged.get(d.name.toUpperCase()) ?? "",
    }));
  ast.types = ast.types.filter(stays);
  ast.interfaces = ast.interfaces.filter(stays);
  return reexports;
}

/**
 * Add to `manifest` each of its re-exports as `sources`, the declaring
 * libraries' archives, records it, and to `chunks` a copy of its C++, with
 * which the archive also works alone.
 */
export function addReexports(
  manifest: LibraryManifest,
  chunks: LibraryChunk[],
  reexports: readonly LibraryReexport[],
  sources: ReadonlyArray<Pick<StlibArchive, "manifest" | "chunks">>,
): void {
  const library = manifest.name.toUpperCase();
  for (const { library: exporter, name, from } of reexports) {
    if (exporter.toUpperCase() !== library) continue;
    const owner = sources.find(
      (a) => a.manifest.name.toUpperCase() === from.toUpperCase(),
    );
    if (owner === undefined) continue;
    const source = owner.manifest;
    const upper = name.toUpperCase();
    const copy = (cppName: string): void => {
      if (
        chunks.some(
          (c) =>
            c.kind === "type" &&
            c.copyOf === source.name &&
            c.name.toUpperCase() === cppName.toUpperCase(),
        )
      ) {
        return;
      }
      const chunk = owner.chunks?.find(
        (c) =>
          c.kind === "type" && c.name.toUpperCase() === cppName.toUpperCase(),
      );
      if (chunk === undefined) return;
      // The element TYPE of an ARRAY of ARRAYs, named by the compiler
      for (const dep of chunk.deps) {
        if (dep.library !== source.name || !/^__INLINE_/i.test(dep.name))
          continue;
        const element = source.types.find(
          (t) => (t.cppName ?? t.name).toUpperCase() === dep.name.toUpperCase(),
        );
        if (
          element !== undefined &&
          !manifest.types.some((t) => t.name === element.name)
        ) {
          manifest.types.push({ ...element, reexportedFrom: source.name });
        }
        copy(dep.name);
      }
      chunks.push({ ...chunk, copyOf: source.name });
    };
    const type = declarationNamed(source.types, upper);
    if (type !== undefined) {
      manifest.types.push({ ...type, reexportedFrom: source.name });
      copy(type.cppName ?? type.name);
      continue;
    }
    const itf = declarationNamed(source.interfaces, upper);
    if (itf !== undefined) {
      manifest.interfaces = [
        ...(manifest.interfaces ?? []),
        { ...itf, reexportedFrom: source.name },
      ];
      copy(itf.cppName ?? itf.name);
    }
  }
}
