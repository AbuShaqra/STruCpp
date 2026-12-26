// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The archives a library compile may use, where some of them were compiled
 * with an earlier build of the library itself: that build is left out, and
 * what the others name in it is the declaration of the sources.
 */
import { dedupeStlibArchives } from "./library-base.js";
import { manifestNames } from "./library-shared-declarations.js";
import { declaredBeside, renamedManifest } from "./clash-renames.js";
import { withDialectLibraries } from "./dialect-precedence.js";
import type { LibraryManifest, StlibArchive } from "./library-manifest.js";

/** `archive` with its copies of what `isOwn` libraries declare left out. */
function withoutCopies(
  archive: StlibArchive,
  isOwn: (library: string | undefined) => boolean,
): StlibArchive {
  const m = archive.manifest;
  const stays = (d: { reexportedFrom?: string }): boolean =>
    !isOwn(d.reexportedFrom);
  if ([...m.types, ...(m.interfaces ?? [])].every(stays)) return archive;
  return {
    ...archive,
    manifest: {
      ...m,
      types: m.types.filter(stays),
      ...(m.interfaces !== undefined
        ? { interfaces: m.interfaces.filter(stays) }
        : {}),
    },
    chunks: archive.chunks.filter((c) => !isOwn(c.copyOf)),
  };
}

/** Upper-cased C++ name → declared name of all that `manifest` declares under another. */
function cppNamed(manifest: LibraryManifest): Array<[string, string]> {
  return [
    ...manifest.types,
    ...manifest.functionBlocks,
    ...(manifest.interfaces ?? []),
    ...(manifest.globals ?? []),
  ].flatMap((d) =>
    d.cppName === undefined
      ? []
      : [[d.cppName.toUpperCase(), d.name] as [string, string]],
  );
}

/**
 * `archives` as dependencies of a compile of the libraries `names`, each name
 * once: without earlier builds of these, and with every declaration of theirs
 * named as declared (`X`, not the `X__NS` it had in C++), unless the archive
 * declares an X too.
 */
export function dependenciesOf(
  names: readonly string[],
  archives: readonly StlibArchive[],
  /** The libraries the dialect in use loads. */
  loads: readonly string[],
): StlibArchive[] {
  const compiled = new Set(names.map((n) => n.toUpperCase()));
  const isOwn = (library: string | undefined): boolean =>
    library !== undefined && compiled.has(library.toUpperCase());
  const earlier = archives.filter((a) => isOwn(a.manifest.name));
  const known = earlier.flatMap((a) => cppNamed(a.manifest));
  // The names mean a dialect's declarations, as in the compile
  const others = withDialectLibraries(
    archives.filter((a) => !isOwn(a.manifest.name)),
    loads,
  ).archives;
  return dedupeStlibArchives(
    others.map((archive) => {
      const declared = new Map<string, string>();
      const used = new Set<string>();
      for (const chunk of archive.chunks) {
        for (const { library, name } of chunk.deps) {
          if (!isOwn(library)) continue;
          used.add(name.toUpperCase());
          const plain = declaredBeside(name, library).toUpperCase();
          if (plain !== name.toUpperCase()) {
            declared.set(name.toUpperCase(), plain);
          }
        }
      }
      for (const [cpp, name] of known) {
        if (used.has(cpp)) declared.set(cpp, name);
      }
      const kept = withoutCopies(archive, isOwn);
      // Beside its own X, only `X__NS` tells the other library's apart
      const its = manifestNames(kept.manifest);
      for (const [cpp, name] of declared) {
        if (its.has(name.toUpperCase())) declared.delete(cpp);
      }
      return declared.size === 0
        ? kept
        : {
            ...kept,
            manifest: renamedManifest(kept.manifest, declared, declared, []),
          };
    }),
  );
}
