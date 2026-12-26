// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library archives as a set and the bases of their FUNCTION_BLOCKs:
 * duplicate archives dropped, and each library block's EXTENDS resolved in
 * the library its archive records (`libraryBaseLibraries`).
 */

import {
  declarationText,
  declaredNamesOf,
  withDeclaredNames,
  type ManifestDeclaration,
} from "./declaration-digest.js";
import { changedUses } from "./used-declarations.js";
import type {
  LibraryFBEntry,
  LibraryInterfaceEntry,
  LibraryTypeEntry,
  StlibArchive,
} from "./library-manifest.js";

/**
 * `archives` with any library name already seen left out, the first kept.
 * The same library found in two directories is loaded once and emitted once.
 */
export function dedupeStlibArchives(
  archives: readonly StlibArchive[],
): StlibArchive[] {
  const seen = new Set<string>();
  const result: StlibArchive[] = [];
  for (const archive of archives) {
    const name = archive.manifest.name;
    if (seen.has(name)) continue;
    seen.add(name);
    result.push(archive);
  }
  return withStaleUses(withReexportsResolved(result));
}

/** `archives`, each with what another declares otherwise than it was compiled with (`staleUses`). */
function withStaleUses(archives: StlibArchive[]): StlibArchive[] {
  if (archives.every((a) => a.uses === undefined)) return archives;
  const byName = new Map(archives.map((a) => [a.manifest.name, a]));
  return archives.map((archive) => {
    const changed = changedUses(archive, byName);
    if (changed.length > 0) return { ...archive, staleUses: changed };
    if (archive.staleUses === undefined) return archive;
    const rest = { ...archive };
    delete rest.staleUses;
    return rest;
  });
}

/** The declaration `d` of a manifest's `types` or `interfaces`. */
function exportedDeclaration(
  d: LibraryTypeEntry | LibraryInterfaceEntry,
): ManifestDeclaration {
  return "kind" in d
    ? { kind: "type", entry: d }
    : { kind: "interface", entry: d };
}

/** The C++ of `d` of `archive` with every name as declared, and what its manifest says of it. */
function exportedText(
  archive: StlibArchive,
  d: LibraryTypeEntry | LibraryInterfaceEntry,
): { header: string; declared: string } | undefined {
  const name = (d.cppName ?? d.name).toUpperCase();
  const chunk = archive.chunks.find(
    (c) => c.kind === "type" && c.name.toUpperCase() === name,
  );
  if (chunk === undefined) return undefined;
  const members = new Map<string, string>();
  const named: ReadonlyArray<{ name: string; cppName?: string }> =
    "kind" in d ? (d.fields ?? []) : d.methods;
  for (const m of named) {
    if (m.cppName !== undefined) {
      members.set(m.cppName.toUpperCase(), m.name.toUpperCase());
    }
  }
  return {
    header: withDeclaredNames(
      chunk.header.trim(),
      declaredNamesOf(archive),
      members,
    ),
    declared: declarationText(archive, exportedDeclaration(d), true),
  };
}

/** Whether `copy`, exported by `archive`, is not what `owner` declares as `theirs` now; what they were compiled with does not matter. */
function differs(
  archive: StlibArchive,
  copy: LibraryTypeEntry | LibraryInterfaceEntry,
  owner: StlibArchive | undefined,
  theirs: LibraryTypeEntry | LibraryInterfaceEntry | undefined,
): boolean {
  if (owner === undefined || theirs === undefined) return false;
  const a = exportedText(archive, copy);
  const b = exportedText(owner, theirs);
  return (
    a !== undefined &&
    b !== undefined &&
    (a.header !== b.header || a.declared !== b.declared)
  );
}

/**
 * Leave each declaration several of `archives` export as one
 * (`reexportedFrom`) to one of them: the library declaring it or, that one not
 * loaded, the first with a copy. The others name it in `reexports`.
 */
function withReexportsResolved(archives: StlibArchive[]): StlibArchive[] {
  const isCopy = (d: { reexportedFrom?: string }): boolean =>
    d.reexportedFrom !== undefined;
  const exportsCopies = (a: StlibArchive): boolean =>
    a.manifest.types.some(isCopy) || (a.manifest.interfaces ?? []).some(isCopy);
  if (!archives.some(exportsCopies)) return archives;
  const loaded = new Set(archives.map((a) => a.manifest.name));
  /** Declaring library and name → the library whose declaration is used. */
  const used = new Map<string, string>();
  const key = (library: string, name: string): string =>
    `${library}:${name.toUpperCase()}`;
  const byName = new Map(archives.map((a) => [a.manifest.name, a]));
  const exported = (
    library: string,
    name: string,
  ): LibraryTypeEntry | LibraryInterfaceEntry | undefined => {
    const m = byName.get(library)?.manifest;
    const upper = name.toUpperCase();
    return [...(m?.types ?? []), ...(m?.interfaces ?? [])].find(
      (d) => d.name.toUpperCase() === upper,
    );
  };
  const userOf = (library: string, name: string, exporter: string): string => {
    // The declaring library may itself have it from another
    const seen = new Set<string>();
    while (loaded.has(library) && !seen.has(library)) {
      seen.add(library);
      const theirs = exported(library, name);
      // No longer declared there: the exporter's copy is used
      if (theirs === undefined) return exporter;
      if (theirs.reexportedFrom === undefined) return library;
      library = theirs.reexportedFrom;
    }
    const at = key(library, name);
    const first = used.get(at) ?? exporter;
    used.set(at, first);
    return first;
  };
  const resolved = archives.map((archive) => {
    if (!exportsCopies(archive)) return archive;
    const m = archive.manifest;
    const reexports: Record<string, string> = {};
    const stale: Array<{ name: string; library: string }> = [];
    const keep = <T extends LibraryTypeEntry | LibraryInterfaceEntry>(
      entries: readonly T[],
    ): T[] =>
      entries.flatMap((entry) => {
        if (entry.reexportedFrom === undefined) return [entry];
        const user = userOf(entry.reexportedFrom, entry.name, m.name);
        if (user !== m.name) {
          if (
            loaded.has(user) &&
            differs(
              archive,
              entry,
              byName.get(user),
              exported(user, entry.name),
            )
          ) {
            stale.push({ name: entry.name, library: user });
          }
          reexports[entry.name.toUpperCase()] = user;
          return [];
        }
        const own = { ...entry };
        delete own.reexportedFrom;
        return [own];
      });
    const types = keep(m.types);
    const interfaces = m.interfaces && keep(m.interfaces);
    const owned = new Set(
      [...types, ...(interfaces ?? [])].map((d) =>
        (d.cppName ?? d.name).toUpperCase(),
      ),
    );
    return {
      ...archive,
      reexports,
      ...(stale.length > 0 ? { staleReexports: stale } : {}),
      manifest: {
        ...m,
        types,
        ...(interfaces !== undefined ? { interfaces } : {}),
      },
      chunks: archive.chunks.flatMap((chunk) => {
        const { copyOf, ...own } = chunk;
        if (copyOf === undefined) return [chunk];
        return owned.has(chunk.name.toUpperCase()) ? [own] : [];
      }),
    };
  });
  // A dependency on a declaration not used is on the one used in its place
  const holder = new Map<string, string>();
  for (const archive of archives) {
    const m = archive.manifest;
    for (const d of [...m.types, ...(m.interfaces ?? [])]) {
      if (d.reexportedFrom === undefined) continue;
      const user = userOf(d.reexportedFrom, d.name, m.name);
      const cpp = d.cppName ?? d.name;
      if (user !== d.reexportedFrom) {
        const at = key(d.reexportedFrom, cpp);
        if (!holder.has(at)) holder.set(at, user);
      }
      if (user !== m.name) holder.set(key(m.name, cpp), user);
    }
  }
  if (holder.size === 0) return resolved;
  return resolved.map((archive) => ({
    ...archive,
    chunks: archive.chunks.map((chunk) => ({
      ...chunk,
      deps: chunk.deps.map((dep) => {
        const library = holder.get(key(dep.library, dep.name));
        return library === undefined ? dep : { ...dep, library };
      }),
    })),
  }));
}

/**
 * The library that declares each FUNCTION_BLOCK that `archive`'s blocks
 * extend, by upper-case block name. The base's chunk dependency names its
 * library; an archive without that records the load-order list in
 * `dependencies`, searched nearest first. A base none of them declares is left
 * out, so the global symbol of its name is used as before.
 */
export function libraryBaseLibraries(
  archive: StlibArchive,
  archivesByName: ReadonlyMap<string, StlibArchive>,
): Map<string, string> {
  const byUpper = new Map<string, StlibArchive>();
  for (const [name, other] of archivesByName) {
    byUpper.set(name.toUpperCase(), other);
  }
  const declares = (candidate: StlibArchive, upper: string): boolean =>
    candidate.manifest.functionBlocks.some(
      (fb) =>
        fb.name.toUpperCase() === upper || fb.cppName?.toUpperCase() === upper,
    );
  /** A breadth-first walk of `archive`'s dependencies, nearest first. */
  const dependencies = (): StlibArchive[] => {
    const found: StlibArchive[] = [];
    const seen = new Set<string>([archive.manifest.name.toUpperCase()]);
    const queue = [...(archive.dependencies ?? [])];
    while (queue.length > 0) {
      const dep = queue.shift()!;
      const key = dep.name.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const candidate = byUpper.get(key);
      if (candidate === undefined) continue;
      found.push(candidate);
      queue.push(...(candidate.dependencies ?? []));
    }
    return found;
  };
  const owners = new Map<string, string>();
  const dependencyArchives = dependencies();
  for (const fb of archive.manifest.functionBlocks) {
    // A chain step names the block as the archive records it, the C++ name
    // when the block was renamed.
    const recordOwner = (library: string): void => {
      owners.set(fb.name.toUpperCase(), library);
      if (fb.cppName !== undefined) {
        owners.set(fb.cppName.toUpperCase(), library);
      }
    };
    const base = fb.extends?.toUpperCase();
    if (base === undefined) continue;
    const own = archive.manifest.name.toUpperCase();
    let owner: StlibArchive | undefined;
    const emittedName = (fb.cppName ?? fb.name).toUpperCase();
    const chunk = archive.chunks.find(
      (c) => c.kind === "functionBlock" && c.name.toUpperCase() === emittedName,
    );
    for (const dep of chunk?.deps ?? []) {
      if (dep.name.toUpperCase() !== base) continue;
      if (dep.library.toUpperCase() === own) continue;
      const candidate = byUpper.get(dep.library.toUpperCase());
      if (candidate !== undefined && declares(candidate, base)) {
        owner = candidate;
        break;
      }
    }
    // Its own block, unless that one's C++ name is another and the base's is a dependency's
    const ownEmits = archive.manifest.functionBlocks.some(
      (b) => (b.cppName ?? b.name).toUpperCase() === base,
    );
    if (ownEmits || (owner === undefined && declares(archive, base))) {
      recordOwner(archive.manifest.name);
      continue;
    }
    owner ??= dependencyArchives.find((candidate) => declares(candidate, base));
    if (owner !== undefined) {
      recordOwner(owner.manifest.name);
    }
  }
  return owners;
}

/**
 * The library of the block each of `archive`'s blocks extends, by upper-case
 * block name, where that library is not one of `archivesByName`.
 */
export function unloadedBaseLibraries(
  archive: StlibArchive,
  archivesByName: ReadonlyMap<string, StlibArchive>,
): Map<string, string> {
  const loaded = new Set(
    [...archivesByName.keys()].map((name) => name.toUpperCase()),
  );
  const chunks = new Map(
    (archive.chunks ?? [])
      .filter((c) => c.kind === "functionBlock")
      .map((c) => [c.name.toUpperCase(), c] as const),
  );
  const unloaded = new Map<string, string>();
  for (const fb of archive.manifest.functionBlocks) {
    const base = fb.extends?.toUpperCase();
    if (base === undefined) continue;
    const from = chunks
      .get((fb.cppName ?? fb.name).toUpperCase())
      ?.deps.filter((d) => d.name.toUpperCase() === base);
    if (from?.[0] === undefined) continue;
    if (from.some((d) => loaded.has(d.library.toUpperCase()))) continue;
    unloaded.set(fb.name.toUpperCase(), from[0].library);
  }
  return unloaded;
}

/** A library FUNCTION_BLOCK entry and the archive declaring it. */
export interface LibraryBlockRef {
  archive: StlibArchive;
  fb: LibraryFBEntry;
}

/**
 * Library FUNCTION_BLOCK lookups: a base of a library block is found in the
 * library the extending archive records, else by the first loaded library.
 */
export class LibraryBlockResolver {
  private readonly byName = new Map<string, StlibArchive>();
  private readonly baseOwners = new Map<string, Map<string, string>>();

  constructor(private readonly archives: readonly StlibArchive[]) {
    for (const archive of archives) {
      const key = archive.manifest.name.toUpperCase();
      if (!this.byName.has(key)) this.byName.set(key, archive);
    }
  }

  private baseOwnersOf(archive: StlibArchive): ReadonlyMap<string, string> {
    const key = archive.manifest.name.toUpperCase();
    let owners = this.baseOwners.get(key);
    if (owners === undefined) {
      owners = libraryBaseLibraries(archive, this.byName);
      this.baseOwners.set(key, owners);
    }
    return owners;
  }

  /** `name` in `library` when given, else the first loaded library declaring it. */
  find(name: string, library?: string): LibraryBlockRef | undefined {
    const upper = name.toUpperCase();
    const candidates =
      library === undefined
        ? this.archives
        : (() => {
            const archive = this.byName.get(library.toUpperCase());
            return archive === undefined ? [] : [archive];
          })();
    for (const archive of candidates) {
      const fb = archive.manifest.functionBlocks.find(
        (f) =>
          f.name.toUpperCase() === upper || f.cppName?.toUpperCase() === upper,
      );
      if (fb !== undefined) return { archive, fb };
    }
    return undefined;
  }

  /** The base of `ref`, in the library its archive records; else the first loaded. */
  base(ref: LibraryBlockRef): LibraryBlockRef | undefined {
    const base = ref.fb.extends;
    if (base === undefined) return undefined;
    const owner = this.baseOwnersOf(ref.archive).get(ref.fb.name.toUpperCase());
    if (owner !== undefined) {
      const found = this.find(base, owner);
      if (found !== undefined) return found;
    }
    return this.find(base);
  }
}
