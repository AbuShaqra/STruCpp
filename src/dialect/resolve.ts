// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Dialect profile loading and resolution. Validates profiles and resolves the
 * feature set of a compile. Never touches the file system: callers hand in
 * `readFile`/`listDir` (`strucpp/node` exports `nodeDialectIO`). See docs/DIALECTS.md.
 */

import { FEATURES, KNOWN_FEATURES, type FeatureId } from "./features.js";
import type { FeatureDef } from "./types.js";
import { DEFAULT_FEATURES, DEFAULT_PROFILE, IEC_PROFILE } from "./profiles.js";
import type {
  DialectProfile,
  DialectRequest,
  ResolvedDialect,
} from "./types.js";

/** The retired id of the built-in profile; refused as a selection, a parent and a profile id. */
const RETIRED_IEC_ID = "iec";

/** Suffix for an error about `id`: names `iec-3` when `id` is the retired `iec`. */
function retiredIdHint(id: string): string {
  return id === RETIRED_IEC_ID
    ? `; the IEC 61131-3 Ed. 3 profile is '${IEC_PROFILE.id}'`
    : "";
}

/** A profile that cannot be read, is invalid, or a selection that cannot be resolved. */
export class DialectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DialectError";
  }
}

const KNOWN_FEATURE_SET: ReadonlySet<string> = new Set(KNOWN_FEATURES);
const PROFILE_KEYS = new Set([
  "id",
  "name",
  "extends",
  "features",
  "libraries",
  "semantics",
]);

function unknownFeature(id: string, where: string): DialectError {
  return new DialectError(
    `unknown feature '${id}' in ${where} (known: ${KNOWN_FEATURES.join(", ")})`,
  );
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Check a parsed profile; `where` prefixes every message (e.g. `dialect file x.json`). */
function validateProfile(raw: unknown, where: string): DialectProfile {
  if (!isRecord(raw)) {
    throw new DialectError(`${where}: a profile must be a JSON object`);
  }
  for (const key of Object.keys(raw)) {
    if (!PROFILE_KEYS.has(key)) {
      throw new DialectError(`${where}: key '${key}' is not known`);
    }
  }
  const { id, name, features, libraries, semantics } = raw;
  const parent = raw["extends"];
  if (typeof id !== "string" || id.length === 0) {
    throw new DialectError(`${where}: 'id' must be a non-empty string`);
  }
  if (id === RETIRED_IEC_ID) {
    throw new DialectError(
      `${where}: the id '${id}' is reserved${retiredIdHint(id)}`,
    );
  }
  if (id === DEFAULT_PROFILE.id) {
    throw new DialectError(
      `${where}: the id '${id}' is reserved for the built-in default feature set`,
    );
  }
  if (id === IEC_PROFILE.id) {
    // The built-in profile itself (IEC_PROFILE, or `{"id":"iec-3"}` with no
    // feature) is accepted as it; any other profile of that id is refused.
    const same =
      (name === undefined || name === IEC_PROFILE.name) &&
      raw["extends"] === undefined &&
      (features === undefined ||
        (Array.isArray(features) && features.length === 0)) &&
      (libraries === undefined ||
        (Array.isArray(libraries) && libraries.length === 0)) &&
      (semantics === undefined ||
        (isRecord(semantics) && Object.keys(semantics).length === 0));
    if (same) return IEC_PROFILE;
    throw new DialectError(
      `${where}: the id '${id}' is the built-in profile's; a profile that differs from it needs its own id and "extends": "${IEC_PROFILE.id}"`,
    );
  }
  if (name !== undefined && typeof name !== "string") {
    throw new DialectError(`${where}: 'name' must be a string`);
  }
  if (parent !== undefined && (typeof parent !== "string" || parent === "")) {
    throw new DialectError(`${where}: 'extends' must be a non-empty string`);
  }
  if (
    features !== undefined &&
    (!Array.isArray(features) ||
      !features.every((f): f is string => typeof f === "string"))
  ) {
    throw new DialectError(`${where}: 'features' must be an array of strings`);
  }
  const featureList: string[] = features ?? [];
  const unknown = featureList.find((f) => !KNOWN_FEATURE_SET.has(f));
  if (unknown !== undefined) throw unknownFeature(unknown, where);
  if (
    libraries !== undefined &&
    (!Array.isArray(libraries) ||
      !libraries.every((l): l is string => typeof l === "string" && l !== ""))
  ) {
    throw new DialectError(
      `${where}: 'libraries' must be an array of library names`,
    );
  }
  const path = libraries?.find(
    (l) => /[\\/:]|\.stlib$|^\.+$|^\s|\s$/i.test(l) || l.includes("\0"),
  );
  if (path !== undefined) {
    throw new DialectError(
      `${where}: 'libraries' holds names of libraries, not files: '${path}'`,
    );
  }
  if (semantics !== undefined && !isRecord(semantics)) {
    throw new DialectError(`${where}: 'semantics' must be an object`);
  }
  const semanticsKey = Object.keys(semantics ?? {})[0];
  if (semanticsKey !== undefined) {
    throw new DialectError(
      `${where}: semantics key '${semanticsKey}' is not known`,
    );
  }
  const profile: DialectProfile = {
    id,
    name: name ?? id,
    features: [...new Set(featureList as FeatureId[])],
    semantics: {},
  };
  if (libraries !== undefined) profile.libraries = uniqueLibraries(libraries);
  if (typeof parent === "string") profile.extends = parent;
  return profile;
}

/** `a/./b//c/` as `a/b/c`: one spelling of a path when no real path is known. */
function normalisePath(p: string): string {
  const parts: string[] = [];
  for (const part of p.replace(/\\/g, "/").split("/")) {
    if (part === "." || (part === "" && parts.length > 0)) continue;
    if (part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/") || ".";
}

/** The items of `list` whose key was not seen before, in order. */
function uniqueBy<T>(list: readonly T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  return list.filter((t) => {
    const k = key(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Library names, each once: they differ by more than letter case. */
function uniqueLibraries(names: readonly string[]): string[] {
  return uniqueBy(names, (name) => name.toUpperCase());
}

function joinPath(dir: string, name: string): string {
  return dir.endsWith("/") || dir.endsWith("\\")
    ? `${dir}${name}`
    : `${dir}/${name}`;
}

function readProfile(
  path: string,
  readFile: (p: string) => string,
  expectedId?: string,
): DialectProfile {
  const where = `dialect file ${path}`;
  let text: string;
  let raw: unknown;
  try {
    text = readFile(path);
  } catch (e) {
    throw new DialectError(`${where}: ${errorText(e)}`);
  }
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new DialectError(`${where}: ${errorText(e)}`);
  }
  const profile = validateProfile(raw, where);
  if (expectedId !== undefined && profile.id !== expectedId) {
    throw new DialectError(
      `${where}: id '${profile.id}' does not match the file name`,
    );
  }
  return profile;
}

/** Look a profile up: built-in `iec-3` first, then loaded profiles in load order. */
function findProfile(
  id: string,
  loaded: readonly DialectProfile[],
): DialectProfile | undefined {
  if (id === IEC_PROFILE.id) return IEC_PROFILE;
  return loaded.find((p) => p.id === id);
}

/** A profile's own features and libraries plus those it inherits through `extends`. */
function effectiveContents(
  profile: DialectProfile,
  loaded: readonly DialectProfile[],
  skipped?: ReadonlyMap<string, string>,
): { features: Set<FeatureId>; libraries: string[] } {
  const chain: string[] = [];
  const features = new Set<FeatureId>();
  let libraries: string[] = [];
  let current: DialectProfile = profile;
  for (;;) {
    const seen = chain.indexOf(current.id);
    if (seen >= 0) {
      const cycle = [...chain.slice(seen), current.id].join(" -> ");
      throw new DialectError(`dialect '${profile.id}': extends cycle ${cycle}`);
    }
    chain.push(current.id);
    for (const f of current.features) features.add(f);
    libraries = [...(current.libraries ?? []), ...libraries];
    const parentId: string | undefined = current.extends;
    if (parentId === undefined) break;
    const parent = findProfile(parentId, loaded);
    if (!parent) {
      const why = skipped?.get(parentId);
      throw new DialectError(
        why === undefined
          ? `dialect '${current.id}': extends '${parentId}', which is not loaded${retiredIdHint(parentId)}`
          : `dialect '${current.id}': extends '${parentId}', which is skipped (${why})`,
      );
    }
    current = parent;
  }
  return { features, libraries: uniqueLibraries(libraries) };
}

function applyFeatureOverrides(
  features: Set<FeatureId>,
  overrides: readonly string[],
): void {
  for (const spec of overrides) {
    const remove = spec.startsWith("-");
    const id = spec.startsWith("+") || remove ? spec.slice(1) : spec;
    if (id === "") {
      throw new DialectError(
        `--feature '${spec}' names no feature: write +id, -id or id (known: ${KNOWN_FEATURES.join(", ")})`,
      );
    }
    if (!KNOWN_FEATURE_SET.has(id)) throw unknownFeature(id, "--feature");
    if (remove) features.delete(id as FeatureId);
    else features.add(id as FeatureId);
  }
}

/**
 * Resolve the dialect a compile runs under. Every loaded profile is
 * validated, including `extends` targets and cycles, whether or not it is
 * selected. Throws {@link DialectError} on any problem.
 */
export function resolveDialect(
  req: DialectRequest,
  readFile?: (p: string) => string,
  listDir?: (d: string) => string[],
  realPath?: (p: string) => string,
  foldCase?: boolean,
): ResolvedDialect {
  /** One spelling per file or folder: its real path when known, else a normalised one. */
  const spelling = (p: string): string => {
    try {
      if (realPath) return realPath(p);
    } catch {
      // an unreadable path is reported where it is read
    }
    return normalisePath(p);
  };
  const key = (p: string): string =>
    foldCase === true ? spelling(p).toLowerCase() : spelling(p);
  const files = uniqueBy(req.dialectFiles ?? [], key);
  const dirs = uniqueBy(req.dialectPath ?? [], key);
  if ((files.length > 0 || dirs.length > 0) && !readFile) {
    throw new DialectError("dialect files need a file reader");
  }
  if (dirs.length > 0 && !listDir) {
    throw new DialectError("dialect folders need a folder reader");
  }

  const loaded: DialectProfile[] = [];
  const warnings: string[] = [];
  /** Where each loaded profile id comes from, for a duplicate's error. */
  const source = new Map<string, string>();
  /** The real path of the file each loaded profile id was read from. */
  const sourceKey = new Map<string, string>();
  /** Add a profile; the same file reached again is the same profile. True when added. */
  const add = (
    profile: DialectProfile,
    where: string,
    fileKey?: string,
  ): boolean => {
    if (profile === IEC_PROFILE) return false;
    const first = source.get(profile.id);
    if (first !== undefined) {
      if (fileKey !== undefined && sourceKey.get(profile.id) === fileKey) {
        return false;
      }
      throw new DialectError(
        `dialect '${profile.id}' is defined twice: by ${first} and by ${where}`,
      );
    }
    source.set(profile.id, where);
    if (fileKey !== undefined) sourceKey.set(profile.id, fileKey);
    loaded.push(profile);
    return true;
  };
  let selected: DialectProfile | undefined;
  let selectedId = typeof req.dialect === "string" ? req.dialect : undefined;

  if (typeof req.dialect === "object") {
    const where = `dialect '${String((req.dialect as { id?: unknown }).id)}'`;
    selected = validateProfile(req.dialect, where);
    add(selected, "the dialect option");
    selectedId = selected.id;
  }
  /** The profile read from each --dialect-file, in order. */
  const fromFiles: Array<{ path: string; profile: DialectProfile }> = [];
  for (const path of files) {
    const profile = readProfile(path, readFile!);
    add(profile, `dialect file ${path}`, key(path));
    fromFiles.push({ path, profile });
  }
  // One --dialect-file and no --dialect selects it, for the folders too.
  if (req.dialect === undefined && fromFiles.length === 1) {
    selectedId = fromFiles[0]!.profile.id;
  }
  /** Profiles of a dialect path, which only stop the resolution when selected. */
  const fromPath = new Set<DialectProfile>();
  const skipped = new Map<string, string>();
  for (const dir of dirs) {
    let names: string[];
    try {
      names = listDir!(dir);
    } catch (e) {
      throw new DialectError(`dialect path ${dir}: ${errorText(e)}`);
    }
    for (const name of [...names].sort()) {
      if (!name.toLowerCase().endsWith(".json")) continue;
      const id = name.slice(0, -".json".length);
      const path = joinPath(dir, name);
      let profile: DialectProfile;
      try {
        profile = readProfile(path, readFile!, id);
      } catch (e) {
        if (!(e instanceof DialectError) || id === selectedId) throw e;
        skipped.set(id, e.message);
        warnings.push(`${e.message}; it is not selected, so it is skipped`);
        continue;
      }
      if (add(profile, `dialect file ${path}`, key(path))) {
        fromPath.add(profile);
      }
    }
  }

  // Every loaded profile is checked; one from a dialect path that is not
  // selected and does not resolve is skipped with a warning.
  for (const profile of [...loaded]) {
    try {
      effectiveContents(profile, loaded, skipped);
    } catch (e) {
      if (
        !(e instanceof DialectError) ||
        !fromPath.has(profile) ||
        profile.id === selectedId
      ) {
        throw e;
      }
      skipped.set(profile.id, e.message);
      warnings.push(
        `${source.get(profile.id)}: ${e.message}; it is not selected, so it is skipped`,
      );
      loaded.splice(loaded.indexOf(profile), 1);
    }
  }

  if (selectedId !== undefined) {
    selected = findProfile(selectedId, loaded);
    if (!selected) {
      const known = [
        IEC_PROFILE.id,
        ...[...new Set(loaded.map((p) => p.id))]
          .filter((id) => id !== IEC_PROFILE.id)
          .sort(),
      ];
      throw new DialectError(
        `unknown dialect '${selectedId}' (known: ${known.join(", ")})${retiredIdHint(selectedId)}`,
      );
    }
  } else if (req.dialect === undefined && fromFiles.length > 1) {
    warnings.push(
      `${fromFiles.length} dialect files and no --dialect: none is selected, so the default features apply; select one with --dialect (${fromFiles
        .map(({ path, profile }) => `${profile.id} from ${path}`)
        .join(", ")})`,
    );
  }

  const { features, libraries } = selected
    ? effectiveContents(selected, loaded)
    : {
        features: new Set(DEFAULT_FEATURES),
        libraries: [...(DEFAULT_PROFILE.libraries ?? [])],
      };
  applyFeatureOverrides(features, req.features ?? []);
  const ofFeatures = Object.values<FeatureDef>(FEATURES).flatMap((f) =>
    f.library !== undefined && features.has(f.id as FeatureId)
      ? [f.library]
      : [],
  );

  return {
    id: selected ? selected.id : null,
    features,
    libraries: uniqueLibraries([...libraries, ...ofFeatures]),
    loaded,
    warnings,
  };
}

/** Ids of the loaded profiles whose effective features include `f`, sorted. */
export function profilesWithFeature(
  d: ResolvedDialect,
  f: FeatureId | FeatureDef,
): string[] {
  const id = typeof f === "string" ? f : (f.id as FeatureId);
  const ids = new Set<string>();
  for (const profile of d.loaded) {
    if (effectiveContents(profile, d.loaded).features.has(id))
      ids.add(profile.id);
  }
  return [...ids].sort();
}
