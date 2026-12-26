// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A dialect's own standard library (manifest `standsFor`) beside the bundled
 * IEC blocks: its declaration is the one a name means.
 *
 * The bundled block of the same name is left out, and what depended on it is
 * bound to the dialect's, where the two offer the same members. Where they do
 * not (`SR` with S1 and R, or with SET1 and RESET), an archive compiled with
 * the bundled one keeps it as `SR__IEC_STANDARD_FB`.
 *
 * Settled before anything looks a name up, so no later pass sees two
 * declarations of one name.
 */

import {
  STD_FUNCTIONS_LIBRARY,
  YIELDING_FUNCTIONS_LIBRARY,
  type StlibArchive,
} from "./library-manifest.js";
import {
  addClashRename,
  declaredBeside,
  renameClashingDeclarations,
  type ClashRenames,
} from "./clash-renames.js";
import { WORD_COUNTER_SUFFIX } from "./bundled-forms.js";
import { declaredNames, replaceDeclarations } from "./override-library.js";

/** A bundled library that a dialect loads in place of a vendor's (manifest `standsFor`). */
export function isDialectLibrary(archive: StlibArchive): boolean {
  const { isBuiltin, standsFor } = archive.manifest;
  return isBuiltin && standsFor !== undefined;
}

/** The archives with each name of a dialect's library declared by it alone, among the bundled ones. */
export function withDialectLibraries(archives: readonly StlibArchive[]): {
  archives: StlibArchive[];
  errors: string[];
} {
  const dialects = archives.filter(isDialectLibrary);
  if (dialects.length === 0) return { archives: [...archives], errors: [] };
  const settled = replaceDeclarations(archives, {
    replaces: isDialectLibrary,
    replaced: (a) =>
      a.manifest.isBuiltin &&
      !isDialectLibrary(a) &&
      a.manifest.name !== STD_FUNCTIONS_LIBRARY,
    keepMismatched: true,
  });
  const renames: ClashRenames = new Map();
  for (const [, { name, bundled }] of settled.blocked) {
    addClashRename(renames, bundled, name.toUpperCase());
  }
  const renamed = renameClashingDeclarations(settled.archives, renames);
  return {
    archives: renamed.archives.map((a) => withDialectNames(a, dialects)),
    errors: renamed.errors,
  };
}

/** `archive` with the dialect libraries' names found through its namespace, where it is a bundled or a stood-for one. */
function withDialectNames(
  archive: StlibArchive,
  dialects: readonly StlibArchive[],
): StlibArchive {
  const { manifest } = archive;
  if (isDialectLibrary(archive) || manifest.name === STD_FUNCTIONS_LIBRARY) {
    return archive;
  }
  const own = declaredNames(manifest);
  const found: Record<string, string> = {};
  for (const { manifest: d } of dialects) {
    const isStoodFor = d.standsFor?.some(
      (n) => n.toUpperCase() === manifest.name.toUpperCase(),
    );
    if (isStoodFor !== true && !manifest.isBuiltin) continue;
    for (const name of declaredNames(d)) {
      if (own.has(name)) continue;
      // Of a bundled library, only what it declared itself
      const wasOwn = (archive.sources ?? []).some((s) =>
        new RegExp(`\\bFUNCTION(?:_BLOCK)?\\s+${name}\\b`, "i").test(s.source),
      );
      if (isStoodFor === true || wasOwn) found[name] = d.name;
    }
  }
  if (Object.keys(found).length === 0) return archive;
  return { ...archive, reexports: { ...found, ...archive.reexports } };
}

/** True where `bundled` is the block of the bundled library that a dialect's `own` replaces for new code. */
export function isBundledFormOf(bundled: string, own: string): boolean {
  const name = declaredBeside(bundled, YIELDING_FUNCTIONS_LIBRARY);
  const upper = own.toUpperCase();
  return (
    name.toUpperCase() === `${upper}${WORD_COUNTER_SUFFIX}` ||
    (name !== bundled && name.toUpperCase() === upper)
  );
}

/** The bundled declarations {@link withDialectLibraries} renamed, for messages. */
export function dialectRenames(
  archives: readonly StlibArchive[],
): ClashRenames {
  const renames: ClashRenames = new Map();
  if (!archives.some(isDialectLibrary)) return renames;
  for (const { manifest } of archives) {
    if (!manifest.isBuiltin) continue;
    for (const name of declaredNames(manifest)) {
      const declared = declaredBeside(name, manifest.name);
      if (declared !== name) addClashRename(renames, manifest.name, declared);
    }
  }
  return renames;
}
