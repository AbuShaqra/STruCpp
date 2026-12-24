// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Multi-library group manifest (`--compile-libs`): strict JSON schema,
 * defaults and validation. Pure module: no filesystem access.
 */

import type { LibraryCompileError } from "./library-manifest.js";

/** One library entry of a multi-library group manifest. */
export interface LibraryGroupLibrary {
  name: string;
  version: string;
  namespace: string;
  stNamespace: string;
  files: string[];
}

/** Validated multi-library group manifest with defaults filled in. */
export interface LibraryGroupManifest {
  libraries: LibraryGroupLibrary[];
}

/** Source text for one file of one library in a multi-library compile. */
export interface LibraryGroupSourceFile {
  /** Library name from the manifest; matched case-insensitively. */
  library: string;
  /** Logical file name from the manifest's `files` list. */
  fileName: string;
  source: string;
  category?: string;
  documentation?: string;
}

/** Explicit owner of one logical source file in a shared group compile. */
export interface LibraryGroupSourceOwner {
  fileName: string;
  library: string;
}

/** Membership metadata passed through CompileOptions for a shared group compile. */
export interface LibraryGroupCompileMetadata {
  /** Member libraries in manifest order. */
  libraries: readonly LibraryGroupLibrary[];
  /** Explicit logical file -> owning library mapping (never inferred from a path). */
  sourceOwners: readonly LibraryGroupSourceOwner[];
}

/** Result of validating a group manifest and its source coverage. */
export interface LibraryGroupValidation {
  manifest?: LibraryGroupManifest;
  errors: LibraryCompileError[];
}

const GROUP_FIELDS: ReadonlySet<string> = new Set(["libraries"]);
const LIBRARY_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "version",
  "namespace",
  "stNamespace",
  "files",
]);
const DEFAULT_VERSION = "1.0.0";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function rejectUnknownFields(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  where: string,
  sourceLabel: string,
): void {
  const prefix = where === "" ? "" : `${where}: `;
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`${sourceLabel}: ${prefix}unknown field "${key}"`);
    }
  }
}

function requireNonEmptyString(
  value: unknown,
  field: string,
  where: string,
  sourceLabel: string,
): string {
  if (!isNonEmptyString(value)) {
    throw new Error(
      `${sourceLabel}: ${where}: "${field}" must be a non-empty string`,
    );
  }
  return value;
}

/** Why `name` cannot name a library, whose archive is the file `<name>.stlib`; undefined when it can. */
export function libraryNameProblem(name: string): string | undefined {
  return /[\\/]/.test(name) || name === "." || name === ".."
    ? `"${name}" is not a library name: it names a path, and the archive is written as <name>.stlib in the output folder`
    : undefined;
}

/** Whether a normalized file path is empty or names a directory marker. */
function isDirectoryOrEmptyPath(file: string, key: string): boolean {
  if (key === "" || key === "/" || /^[A-Za-z]:$/.test(key)) return true;
  const slash = file.replace(/\\/g, "/");
  const last = slash.slice(slash.lastIndexOf("/") + 1);
  return last === "" || last === "." || last === "..";
}

/**
 * Logical path comparison key: forward slashes, `.` and `..` segments
 * folded. Relative names stay relative; absolute names stay absolute.
 */
function logicalFilePathKey(value: string): string {
  const slash = value.replace(/\\/g, "/");
  const absolute = slash.startsWith("/");
  const segments: string[] = [];
  for (const segment of slash.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      const last = segments[segments.length - 1];
      if (last !== undefined && last !== "..") segments.pop();
      else if (!absolute) segments.push("..");
      continue;
    }
    segments.push(segment);
  }
  const joined = segments.join("/");
  return absolute ? `/${joined}` : joined;
}

const ST_NAMESPACE_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Validate a parsed multi-library group manifest, filling defaults:
 * `version` "1.0.0", `namespace` and `stNamespace` sanitized names.
 * Throws with a source-labeled message on any schema or duplicate error.
 */
export function validateLibraryGroupManifest(
  raw: unknown,
  sourceLabel: string,
): LibraryGroupManifest {
  if (!isRecord(raw)) {
    throw new Error(`${sourceLabel}: top-level value must be an object`);
  }
  rejectUnknownFields(raw, GROUP_FIELDS, "", sourceLabel);
  if (raw.libraries === undefined) {
    throw new Error(`${sourceLabel}: missing required field "libraries"`);
  }
  if (!Array.isArray(raw.libraries)) {
    throw new Error(`${sourceLabel}: "libraries" must be an array`);
  }
  if (raw.libraries.length === 0) {
    throw new Error(`${sourceLabel}: "libraries" must not be empty`);
  }

  const libraries: LibraryGroupLibrary[] = [];
  const names = new Map<string, string>();
  const stNamespaces = new Map<string, string>();
  const files = new Map<string, { library: string; file: string }>();
  for (let index = 0; index < raw.libraries.length; index++) {
    const entry: unknown = raw.libraries[index];
    const where = `libraries[${index}]`;
    if (!isRecord(entry)) {
      throw new Error(`${sourceLabel}: ${where} must be an object`);
    }
    rejectUnknownFields(entry, LIBRARY_FIELDS, where, sourceLabel);

    const name = requireNonEmptyString(entry.name, "name", where, sourceLabel);
    const nameProblem = libraryNameProblem(name);
    if (nameProblem !== undefined) {
      throw new Error(`${sourceLabel}: ${where}: ${nameProblem}`);
    }
    const nameKey = name.toUpperCase();
    const priorName = names.get(nameKey);
    if (priorName !== undefined) {
      throw new Error(
        `${sourceLabel}: ${where}: duplicate library name "${name}" (already declared as "${priorName}")`,
      );
    }
    names.set(nameKey, name);

    const version =
      entry.version === undefined
        ? DEFAULT_VERSION
        : requireNonEmptyString(entry.version, "version", where, sourceLabel);
    const namespace =
      entry.namespace === undefined
        ? name.replace(/[^A-Za-z0-9_]/g, "_")
        : requireNonEmptyString(
            entry.namespace,
            "namespace",
            where,
            sourceLabel,
          );
    const defaultStNamespace = name.replace(/[^A-Za-z0-9_]/g, "_");
    const stNamespace =
      entry.stNamespace === undefined
        ? /^[0-9]/.test(defaultStNamespace)
          ? `_${defaultStNamespace}`
          : defaultStNamespace
        : requireNonEmptyString(
            entry.stNamespace,
            "stNamespace",
            where,
            sourceLabel,
          );
    if (!ST_NAMESPACE_RE.test(stNamespace)) {
      throw new Error(
        `${sourceLabel}: ${where}: "stNamespace" must be an identifier (got "${stNamespace}")`,
      );
    }
    const stNamespaceKey = stNamespace.toUpperCase();
    const priorNamespace = stNamespaces.get(stNamespaceKey);
    if (priorNamespace !== undefined) {
      throw new Error(
        `${sourceLabel}: ${where}: duplicate stNamespace "${stNamespace}" (already declared by library "${priorNamespace}")`,
      );
    }
    stNamespaces.set(stNamespaceKey, name);

    if (entry.files === undefined) {
      throw new Error(
        `${sourceLabel}: ${where}: missing required field "files"`,
      );
    }
    if (!Array.isArray(entry.files)) {
      throw new Error(`${sourceLabel}: ${where}: "files" must be an array`);
    }
    if (entry.files.length === 0) {
      throw new Error(`${sourceLabel}: ${where}: "files" must not be empty`);
    }

    const libraryFiles: string[] = [];
    for (let fileIndex = 0; fileIndex < entry.files.length; fileIndex++) {
      const file = requireNonEmptyString(
        entry.files[fileIndex],
        `files[${fileIndex}]`,
        where,
        sourceLabel,
      );
      const fileKey = logicalFilePathKey(file);
      if (isDirectoryOrEmptyPath(file, fileKey)) {
        throw new Error(
          `${sourceLabel}: ${where}: "files[${fileIndex}]" must name a file, got "${file}"`,
        );
      }
      const prior = files.get(fileKey);
      if (prior !== undefined) {
        throw new Error(
          `${sourceLabel}: ${where}: duplicate source file "${file}" (already listed by library "${prior.library}" as "${prior.file}")`,
        );
      }
      files.set(fileKey, { library: name, file });
      libraryFiles.push(file);
    }

    libraries.push({
      name,
      version,
      namespace,
      stNamespace,
      files: libraryFiles,
    });
  }
  return { libraries };
}

/** Parse and validate a multi-library group manifest JSON payload. */
export function parseLibraryGroupManifest(
  json: string,
  sourceLabel: string,
): LibraryGroupManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${sourceLabel}: invalid JSON — ${message}`);
  }
  return validateLibraryGroupManifest(raw, sourceLabel);
}

/**
 * Validate a group manifest and check that `sources` covers every listed
 * file exactly once, keeping the Phase 1 error messages unchanged.
 */
export function validateLibraryGroupSources(
  manifest: unknown,
  sources: readonly LibraryGroupSourceFile[],
): LibraryGroupValidation {
  let group: LibraryGroupManifest;
  try {
    group = validateLibraryGroupManifest(manifest, "library group manifest");
  } catch (error: unknown) {
    return {
      errors: [
        { message: error instanceof Error ? error.message : String(error) },
      ],
    };
  }

  const errors: LibraryCompileError[] = [];
  const expected = new Map<string, { library: string; fileName: string }>();
  for (const library of group.libraries) {
    for (const fileName of library.files) {
      expected.set(`${library.name.toUpperCase()}\0${fileName}`, {
        library: library.name,
        fileName,
      });
    }
  }
  const seen = new Set<string>();
  for (const source of sources) {
    const key = `${source.library.toUpperCase()}\0${source.fileName}`;
    const entry = expected.get(key);
    if (entry === undefined) {
      errors.push({
        message: `source file "${source.fileName}" is not listed for library "${source.library}"`,
      });
      continue;
    }
    if (seen.has(key)) {
      errors.push({
        message: `duplicate source for library "${entry.library}" file "${entry.fileName}"`,
      });
      continue;
    }
    seen.add(key);
  }
  for (const [key, entry] of expected) {
    if (!seen.has(key)) {
      errors.push({
        message: `missing source for library "${entry.library}" file "${entry.fileName}"`,
      });
    }
  }
  if (errors.length > 0) return { errors };
  return { manifest: group, errors: [] };
}

/** Build the explicit group compile metadata for a validated manifest. */
export function libraryGroupCompileMetadata(
  manifest: LibraryGroupManifest,
): LibraryGroupCompileMetadata {
  const sourceOwners: LibraryGroupSourceOwner[] = [];
  for (const library of manifest.libraries) {
    for (const fileName of library.files) {
      sourceOwners.push({ fileName, library: library.name });
    }
  }
  return { libraries: manifest.libraries, sourceOwners };
}
