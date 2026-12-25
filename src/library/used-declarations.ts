// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a library was compiled with of the libraries it depends on. Argument
 * order, default and constant values, bounds and types are settled then, while
 * its C++ takes what the names stand for now: an archive records a digest of
 * each declaration used, so that a change of one is noticed.
 */
import { declaredBeside } from "./clash-renames.js";
import {
  declarationText,
  declaredNamesOf,
  digestOf,
  isMadeName,
  partsOf,
  withDeclaredNames,
  type ManifestDeclaration,
} from "./declaration-digest.js";
import type {
  LibraryChunk,
  LibraryManifest,
  LibraryUse,
  StlibArchive,
} from "./library-manifest.js";

/** Every declaration of `manifest`, in the order a chunk without a kind is looked up. */
function declarationsOf(manifest: LibraryManifest): ManifestDeclaration[] {
  return [
    ...manifest.types.map((entry) => ({ kind: "type" as const, entry })),
    ...manifest.functionBlocks.map((entry) => ({
      kind: "functionBlock" as const,
      entry,
    })),
    ...(manifest.interfaces ?? []).map((entry) => ({
      kind: "interface" as const,
      entry,
    })),
    ...manifest.functions.map((entry) => ({
      kind: "function" as const,
      entry,
    })),
    ...(manifest.globals ?? []).map((entry) => ({
      kind: "global" as const,
      entry,
    })),
  ];
}

/** The declarations of an archive by name. */
interface DeclarationIndex {
  /** By upper-cased C++ name, else declared name. */
  emitted: ReadonlyMap<string, readonly ManifestDeclaration[]>;
  /** By upper-cased declared name. */
  declared: ReadonlyMap<string, readonly ManifestDeclaration[]>;
}

const INDEXES = new WeakMap<StlibArchive, DeclarationIndex>();

function indexOf(archive: StlibArchive): DeclarationIndex {
  const known = INDEXES.get(archive);
  if (known !== undefined) return known;
  const emitted = new Map<string, ManifestDeclaration[]>();
  const declared = new Map<string, ManifestDeclaration[]>();
  const add = (
    map: Map<string, ManifestDeclaration[]>,
    name: string,
    d: ManifestDeclaration,
  ): void => {
    const upper = name.toUpperCase();
    map.set(upper, [...(map.get(upper) ?? []), d]);
  };
  for (const d of declarationsOf(archive.manifest)) {
    add(emitted, d.entry.cppName ?? d.entry.name, d);
    add(declared, d.entry.name, d);
  }
  const index = { emitted, declared };
  INDEXES.set(archive, index);
  return index;
}

/** The chunk kind of a declaration. */
function chunkKind(d: ManifestDeclaration): LibraryChunk["kind"] {
  if (d.kind === "global") return "inlineGlobal";
  return d.kind === "interface" ? "type" : d.kind;
}

/** What `name` (as emitted, else as declared) of a chunk of `kind` is in `archive`. */
function declarationOf(
  archive: StlibArchive,
  name: string,
  kind?: LibraryChunk["kind"],
): ManifestDeclaration | undefined {
  const { emitted, declared } = indexOf(archive);
  const upper = name.toUpperCase();
  const fits = (d: ManifestDeclaration): boolean =>
    kind === undefined || chunkKind(d) === kind;
  return emitted.get(upper)?.find(fits) ?? declared.get(upper)?.find(fits);
}

/** Keys of a manifest entry that name a type. */
const TYPE_KEYS: ReadonlySet<string> = new Set([
  "type",
  "returnType",
  "elementTypeName",
  "extends",
  "implements",
  "baseType",
  "pointerTarget",
  "refTarget",
  "referenceTarget",
]);

/** The upper-cased type names `d` of `archive` is declared with, as declared; none of a block's own storage. */
function typeNamesOf(
  archive: StlibArchive,
  d: ManifestDeclaration,
): ReadonlySet<string> {
  const names = new Set<string>();
  const spelled = declaredNamesOf(archive);
  const walk = (value: unknown, key: string): void => {
    if (typeof value === "string") {
      if (!TYPE_KEYS.has(key)) return;
      const name = withDeclaredNames(value, spelled).toUpperCase();
      names.add(name.replace(/^(__INLINE_ARRAY_|__VLA_\d+D_)/, ""));
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, key);
    } else if (typeof value === "object" && value !== null) {
      for (const [k, v] of Object.entries(value)) {
        if (k === "locals" || k === "temps" || k === "methodVariables") {
          continue;
        }
        walk(v, k);
      }
    }
  };
  walk(d.entry, "");
  return names;
}

/** A declaration in use: `values` where a constant expression reads it. */
interface Used {
  owner: StlibArchive;
  declaration: ManifestDeclaration;
  values: boolean;
}

/** What `name`, read in a constant expression of `archive`, is in another library. */
function constantRead(
  archive: StlibArchive,
  name: string,
  others: readonly StlibArchive[],
): Omit<Used, "values"> | undefined {
  const [first, second] = name.split(".") as [string, string?];
  const isConstant = (d: ManifestDeclaration): boolean =>
    d.kind === "type" || (d.kind === "global" && d.entry.constant === true);
  const withMember = (d: ManifestDeclaration, member: string): boolean =>
    d.kind === "type" &&
    d.entry.qualifiedOnly !== true &&
    (d.entry.members ?? []).some((m) => m.name.toUpperCase() === member);
  const inList = (d: ManifestDeclaration): boolean =>
    d.kind === "global" &&
    d.entry.constant === true &&
    d.entry.list?.toUpperCase() === first;
  const find = (
    a: StlibArchive,
    by: "emitted" | "declared",
  ): ManifestDeclaration | undefined => {
    const names = indexOf(a)[by];
    const found = names.get(first)?.find(isConstant);
    // `LIST.x`
    return found ?? names.get(second ?? "")?.find(inList);
  };
  if (find(archive, "emitted") !== undefined) return undefined;
  for (const by of ["emitted", "declared"] as const) {
    for (const owner of others) {
      const declaration = find(owner, by);
      if (declaration !== undefined) return { owner, declaration };
    }
  }
  if (second !== undefined) return undefined;
  if (declarationsOf(archive.manifest).some((d) => withMember(d, first))) {
    return undefined;
  }
  for (const owner of others) {
    const declaration = declarationsOf(owner.manifest).find((d) =>
      withMember(d, first),
    );
    if (declaration !== undefined) return { owner, declaration };
  }
  return undefined;
}

/**
 * The declarations of `others` that `archive` was compiled with: those its
 * chunks depend on, those `reads` names in constant expressions, and the types
 * these are declared with. The bundled libraries, which come with the
 * compiler, are left out.
 */
export function usesOf(
  archive: StlibArchive,
  others: readonly StlibArchive[],
  reads: Iterable<string> = [],
  /** `others` as loaded: one renamed for this compile is recorded as declared. */
  loaded: readonly StlibArchive[] = [],
): LibraryUse[] {
  const own = archive.manifest.name;
  const asLoaded = (use: Used): Used => {
    const { name } = use.owner.manifest;
    const owner = loaded.find((a) => a.manifest.name === name);
    if (owner === undefined || owner === use.owner) return use;
    const declared = declaredBeside(use.declaration.entry.name, name);
    const declaration = indexOf(owner)
      .declared.get(declared.toUpperCase())
      ?.find((d) => d.kind === use.declaration.kind);
    return declaration === undefined ? use : { ...use, owner, declaration };
  };
  const byName = new Map(others.map((a) => [a.manifest.name, a]));
  const used = new Map<ManifestDeclaration, Used>();
  const queue: Used[] = [];
  const add = (use: Used): void => {
    if (use.owner.manifest.isBuiltin || use.owner.manifest.name === own) return;
    const known = used.get(use.declaration);
    if (known !== undefined && (known.values || !use.values)) return;
    used.set(use.declaration, use);
    if (known === undefined) queue.push(use);
  };
  for (const name of reads) {
    const read = constantRead(archive, name, others);
    if (read !== undefined) add({ ...read, values: true });
  }
  for (const chunk of archive.chunks) {
    for (const dep of chunk.deps) {
      const owner = byName.get(dep.library);
      if (owner === undefined || dep.library === own) continue;
      const declaration = declarationOf(owner, dep.name, dep.kind);
      if (declaration !== undefined) add({ owner, declaration, values: false });
    }
  }
  while (queue.length > 0) {
    const { owner, declaration } = queue.pop()!;
    if (declaration.kind === "global" && declaration.entry.constant === true) {
      continue;
    }
    const names = typeNamesOf(owner, declaration);
    const emitted = declaration.entry.cppName ?? declaration.entry.name;
    const chunk = owner.chunks.find(
      (c) =>
        c.kind === chunkKind(declaration) &&
        c.name.toUpperCase() === emitted.toUpperCase(),
    );
    for (const dep of chunk?.deps ?? []) {
      const from =
        dep.library === owner.manifest.name ? owner : byName.get(dep.library);
      const type = from && declarationOf(from, dep.name, dep.kind);
      if (
        from !== undefined &&
        type !== undefined &&
        names.has(type.entry.name.toUpperCase())
      ) {
        add({ owner: from, declaration: type, values: false });
      }
    }
  }
  return [...used.values()]
    .map(asLoaded)
    .filter(({ declaration }) => !isMadeName(declaration.entry.name))
    .map(({ owner, declaration, values }): LibraryUse => {
      const parts = partsOf(declaration);
      return {
        library: owner.manifest.name,
        name: declaration.entry.name.toUpperCase(),
        kind: declaration.kind,
        ...(values ? { values } : parts),
        digest: digestOf(declarationText(owner, declaration, values, parts)),
      };
    })
    .sort((a, b) => {
      const at = `${a.library}:${a.name}:${a.kind}`;
      const bt = `${b.library}:${b.name}:${b.kind}`;
      return at < bt ? -1 : at > bt ? 1 : 0;
    });
}

/** The uses of `archive` that its libraries among `archives` declare otherwise now, or no longer. */
export function changedUses(
  archive: StlibArchive,
  archives: ReadonlyMap<string, StlibArchive>,
): Array<{ name: string; library: string; missing?: true }> {
  return (archive.uses ?? []).flatMap((use) => {
    const { library, name, kind, values, digest, ...parts } = use;
    let owner = archives.get(library);
    if (owner === undefined || owner.manifest.isBuiltin) return [];
    // One the library has from another now
    const holder = owner.reexports?.[name];
    if (holder !== undefined) owner = archives.get(holder) ?? owner;
    const inArchive = (a: StlibArchive): ManifestDeclaration | undefined =>
      indexOf(a)
        .declared.get(name)
        ?.find((d) => d.kind === kind);
    const same = (a: StlibArchive, now: ManifestDeclaration): boolean =>
      digest ===
      digestOf(
        declarationText(
          a,
          now,
          values === true,
          values === true ? partsOf(now) : parts,
        ),
      );
    const now = inArchive(owner);
    if (now === undefined) {
      // Another library's copy of it is used in its place
      for (const other of archives.values()) {
        const copy = inArchive(other);
        if (copy !== undefined && same(other, copy)) return [];
      }
      return [{ name, library, missing: true as const }];
    }
    return same(owner, now) ? [] : [{ name: now.entry.name, library }];
  });
}
