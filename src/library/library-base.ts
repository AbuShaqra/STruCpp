// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library archives as a set and the bases of their FUNCTION_BLOCKs:
 * duplicate archives dropped, and each library block's EXTENDS resolved in
 * the library its archive records (`libraryBaseLibraries`).
 */

import type { LibraryFBEntry, StlibArchive } from "./library-manifest.js";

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
  return result;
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
    if (declares(archive, base)) {
      recordOwner(archive.manifest.name);
      continue;
    }
    let owner: StlibArchive | undefined;
    const emittedName = (fb.cppName ?? fb.name).toUpperCase();
    const chunk = archive.chunks.find(
      (c) => c.kind === "functionBlock" && c.name.toUpperCase() === emittedName,
    );
    for (const dep of chunk?.deps ?? []) {
      if (dep.name.toUpperCase() !== base) continue;
      const candidate = byUpper.get(dep.library.toUpperCase());
      if (candidate !== undefined && declares(candidate, base)) {
        owner = candidate;
        break;
      }
    }
    owner ??= dependencyArchives.find((candidate) => declares(candidate, base));
    if (owner !== undefined) {
      recordOwner(owner.manifest.name);
    }
  }
  return owners;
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
