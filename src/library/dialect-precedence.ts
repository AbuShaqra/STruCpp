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
 * Where another library declares a name of the dialect's, code compiled with
 * the dialect's FUNCTION keeps it, as `LEN__TWINCAT3_STANDARD`; so for a block
 * the other's does not fit. In a dialect that does not load the library it only
 * serves the archives compiled with it: all its names are such.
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

/**
 * The archives with each name of a dialect's library declared by it alone,
 * among the bundled ones; `loads` are the libraries the dialect in use loads.
 */
export function withDialectLibraries(
  archives: readonly StlibArchive[],
  loads: readonly string[],
): {
  archives: StlibArchive[];
  errors: string[];
} {
  if (!archives.some(isDialectLibrary)) {
    return { archives: [...archives], errors: [] };
  }
  const loaded = new Set(loads.map((name) => name.toUpperCase()));
  const isLoaded = (a: StlibArchive): boolean =>
    isDialectLibrary(a) && loaded.has(a.manifest.name.toUpperCase());
  const dialects = archives.filter(isLoaded);
  const settled = replaceDeclarations(archives, {
    replaces: isLoaded,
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
  const beside = replaceDeclarations(settled.archives, {
    replaces: (a) => !a.manifest.isBuiltin,
    replaced: isLoaded,
    keepMismatched: true,
    keepNamed: true,
  });
  for (const [, { name, bundled }] of beside.blocked) {
    addClashRename(renames, bundled, name.toUpperCase());
  }
  for (const a of archives) {
    if (!isDialectLibrary(a) || isLoaded(a)) continue;
    for (const name of declaredNames(a.manifest)) {
      if (declaredBeside(name, a.manifest.name) === name) {
        addClashRename(renames, a.manifest.name, name);
      }
    }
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

/** True where `bundled` is a bundled block kept for the archives compiled with it, beside the `own` of new code. */
export function isBundledFormOf(bundled: string, own: string): boolean {
  const name = declaredBeside(bundled, YIELDING_FUNCTIONS_LIBRARY);
  const upper = own.toUpperCase();
  return (
    name.toUpperCase() === `${upper}${WORD_COUNTER_SUFFIX}` ||
    (name !== bundled && name.toUpperCase() === upper) ||
    // Of a dialect's library: they are named `<dialect>-standard`
    (bundled.toUpperCase().startsWith(`${upper}__`) &&
      bundled.toUpperCase().endsWith("_STANDARD"))
  );
}

/** `renames` with the declarations of the dialects' libraries that {@link withDialectLibraries} renamed. */
export function withRenamedOfDialects(
  renames: ClashRenames,
  archives: readonly StlibArchive[],
): ClashRenames {
  const all: ClashRenames = new Map(
    [...renames].map(([library, names]) => [library, new Set(names)]),
  );
  for (const [library, names] of dialectRenames(
    archives.filter(isDialectLibrary),
  )) {
    for (const name of names) addClashRename(all, library, name.toUpperCase());
  }
  return all;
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
