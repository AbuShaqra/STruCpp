// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Node-only file-shaped wrappers around the pure library-loader.
 *
 * Browser / worker consumers fetch bytes themselves and use the
 * pure `loadStlibArchive` / `loadStlibFromString` /
 * `loadStlibFromBuffer` / `loadLibraryManifest` helpers exported
 * from `strucpp`.  This module provides the convenience surface
 * for tooling that runs on disk — the CLI, the openplc-editor
 * compile pipeline, the rebuild scripts.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  LibraryManifestError,
  loadLibraryManifest,
  loadStlibFromString,
} from "../library/library-loader.js";
import type {
  LibraryManifest,
  StlibArchive,
} from "../library/library-manifest.js";
import { dedupeStlibArchives } from "../library/library-base.js";
import { dialectText } from "../library/dialect-libraries.js";
import type { ResolvedDialect } from "../dialect.js";
import { findBundledLibsDir } from "./build-utils.js";

/**
 * Load a library manifest from a `.stlib.json` file on disk.
 */
export function loadLibraryFromFile(manifestPath: string): LibraryManifest {
  let raw: string;
  try {
    raw = readFileSync(manifestPath, "utf-8");
  } catch (e) {
    throw new LibraryManifestError(
      `Cannot read library manifest: ${manifestPath}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    throw new LibraryManifestError(
      `Invalid JSON in library manifest: ${manifestPath}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  return loadLibraryManifest(json);
}

/**
 * Discover and load all library manifests (`*.stlib.json`) in a directory.
 */
export function discoverLibraries(dirPath: string): LibraryManifest[] {
  const resolvedDir = resolve(dirPath);
  let entries: string[];
  try {
    entries = readdirSync(resolvedDir);
  } catch (e) {
    throw new LibraryManifestError(
      `Cannot read library directory: ${resolvedDir}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  const manifests: LibraryManifest[] = [];
  for (const entry of entries) {
    if (entry.endsWith(".stlib.json")) {
      manifests.push(loadLibraryFromFile(join(resolvedDir, entry)));
    }
  }
  return manifests;
}

/**
 * Load a `.stlib` archive from a file on disk.
 */
export function loadStlibFromFile(path: string): StlibArchive {
  let raw: string;
  try {
    raw = readFileSync(path, "utf-8");
  } catch (e) {
    throw new LibraryManifestError(
      `Cannot read stlib archive: ${path}: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return loadStlibFromString(raw, path);
}

/** The archives of the libraries a dialect loads: `<name>.stlib` in this folder of the bundled libraries. */
const DIALECT_LIBRARIES_FOLDER = "dialects";

/**
 * The libraries `dialect` names, from `folder` (default: the bundled ones),
 * without those `loaded` has: a library given by the user replaces the bundled one.
 */
export function loadDialectLibraries(
  dialect: Pick<ResolvedDialect, "id" | "libraries">,
  loaded: readonly StlibArchive[] = [],
  folder?: string,
): StlibArchive[] {
  const has = new Set(loaded.map((a) => a.manifest.name));
  const wanted = dialect.libraries.filter((name) => !has.has(name));
  if (wanted.length === 0) return [];
  const bundled = findBundledLibsDir();
  const from =
    folder ??
    (bundled === null ? undefined : join(bundled, DIALECT_LIBRARIES_FOLDER));
  return wanted.map((name) => {
    const path = from === undefined ? undefined : join(from, `${name}.stlib`);
    if (path === undefined || !existsSync(path)) {
      throw new LibraryManifestError(
        `${dialectText(dialect)} loads the library '${name}', which is not found` +
          (path === undefined ? "" : `: there is no ${path}`),
      );
    }
    const archive = loadStlibFromFile(path);
    if (archive.manifest.name !== name) {
      throw new LibraryManifestError(
        `${path} holds the library '${archive.manifest.name}', not '${name}'`,
      );
    }
    return archive;
  });
}

/** Each `.stlib` archive in a directory (non-recursive) with its path. */
function stlibFiles(
  dirPath: string,
): Array<{ path: string; archive: StlibArchive }> {
  const resolvedDir = resolve(dirPath);
  let entries: string[];
  try {
    entries = readdirSync(resolvedDir);
  } catch (e) {
    const isFile = e instanceof Error && "code" in e && e.code === "ENOTDIR";
    const reason = isFile
      ? "it is a file, give the folder that holds it"
      : e instanceof Error
        ? e.message
        : String(e);
    throw new LibraryManifestError(
      `Cannot read library directory: ${resolvedDir}: ${reason}`,
    );
  }
  return entries
    .filter((entry) => entry.endsWith(".stlib"))
    .map((entry) => {
      const path = join(resolvedDir, entry);
      return { path, archive: loadStlibFromFile(path) };
    });
}

/**
 * Discover and load all `.stlib` archives in a directory (non-recursive).
 */
export function discoverStlibs(dirPath: string): StlibArchive[] {
  return stlibFiles(dirPath).map(({ archive }) => archive);
}

/** An archive left out for an earlier one of the same library name and other content. */
export interface DroppedStlib {
  name: string;
  /** The path of the archive that is loaded. */
  kept: string;
  dropped: string;
}

/**
 * Discover `.stlib` archives in `dirPaths` in order, a library name already
 * found earlier left out, so a library present in two folders loads once.
 * `onDropped` is told of each one left out that is not a copy of the one loaded.
 */
export function discoverStlibsFromPaths(
  dirPaths: readonly string[],
  onDropped?: (dropped: DroppedStlib) => void,
): StlibArchive[] {
  const found = dirPaths.flatMap(stlibFiles);
  if (onDropped !== undefined) {
    const first = new Map<string, (typeof found)[number]>();
    for (const file of found) {
      const { name } = file.archive.manifest;
      const kept = first.get(name);
      if (kept === undefined) first.set(name, file);
      else if (JSON.stringify(kept.archive) !== JSON.stringify(file.archive)) {
        onDropped({ name, kept: kept.path, dropped: file.path });
      }
    }
  }
  return dedupeStlibArchives(found.map(({ archive }) => archive));
}
