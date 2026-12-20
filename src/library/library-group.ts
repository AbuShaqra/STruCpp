// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Multi-library group manifest (`--compile-libs`): strict JSON schema,
 * defaults and validation. Pure module: no filesystem access.
 */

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

/**
 * Validate a parsed multi-library group manifest, filling defaults:
 * `version` "1.0.0", `namespace` sanitized name, `stNamespace` name.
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
  const files = new Map<string, { library: string; file: string }>();
  for (let index = 0; index < raw.libraries.length; index++) {
    const entry: unknown = raw.libraries[index];
    const where = `libraries[${index}]`;
    if (!isRecord(entry)) {
      throw new Error(`${sourceLabel}: ${where} must be an object`);
    }
    rejectUnknownFields(entry, LIBRARY_FIELDS, where, sourceLabel);

    const name = requireNonEmptyString(entry.name, "name", where, sourceLabel);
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
    const stNamespace =
      entry.stNamespace === undefined
        ? name
        : requireNonEmptyString(
            entry.stNamespace,
            "stNamespace",
            where,
            sourceLabel,
          );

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
