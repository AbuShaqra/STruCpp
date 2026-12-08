// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Two libraries declaring one FUNCTION, FUNCTION_BLOCK or TYPE name, each
 * needed by the program (feature library_namespaces): `LA.FB_X` beside
 * `LB.FB_X`, or `LA.F_X` beside an `LB.G_B` that calls LB's own `F_X`.
 *
 * Every library's C++ shares namespace `strucpp`, so the two declarations
 * cannot keep one C++ name. The first library declaring the name keeps it, as
 * a bare `X` resolves to that one. Each other library's declaration is renamed
 * to `X__NS` (NS: its ST namespace, upper-cased), in its manifest and in the
 * C++ text of its chunks, along with the C++ names derived from it
 * (`IEC_X`, `X_MIN`, `X_MAX`); so are the references to it in the chunks of
 * every library that depends on it. A qualified `NS.X` is lowered to `X__NS`.
 *
 * Archives with nothing renamed are handed back unchanged, so a program
 * without such a clash compiles exactly as before.
 */

import { stNamespaceOfName } from "../semantic/library-namespaces.js";
import type {
  LibraryChunk,
  LibraryManifest,
  StlibArchive,
} from "./library-manifest.js";

/** Each library's upper-cased declaration names to rename. */
export type ClashRenames = Map<string, Set<string>>;

/** The ST and C++ name of `library`'s declaration `name` once renamed. */
export function clashRenamedName(name: string, library: string): string {
  return `${name.toUpperCase()}__${stNamespaceOfName(library).toUpperCase()}`;
}

/** Add `library`'s `upper` to `renames`; true when it was not there yet. */
export function addClashRename(
  renames: ClashRenames,
  library: string,
  upper: string,
): boolean {
  const names = renames.get(library) ?? new Set<string>();
  renames.set(library, names);
  if (names.has(upper)) return false;
  names.add(upper);
  return true;
}

/**
 * Why `archive`'s declaration `upper` cannot be renamed, or undefined when it
 * can: a FUNCTION, FUNCTION_BLOCK or TYPE with a chunk of its own and no C++
 * name of its own.
 */
export function clashRenameRefusal(
  archive: StlibArchive,
  upper: string,
): string | undefined {
  const m = archive.manifest;
  const is = (d: { name: string }): boolean => d.name.toUpperCase() === upper;
  if ((m.globals ?? []).some(is)) return "a global";
  if ((m.interfaces ?? []).some(is)) return "an INTERFACE";
  const entry = [...m.functions, ...m.functionBlocks, ...m.types].find(is);
  if (entry === undefined) return "not a FUNCTION, FUNCTION_BLOCK or TYPE";
  if (entry.cppName !== undefined) return "emitted under a C++ name of its own";
  const chunk = (archive.chunks ?? []).find(
    (c) => c.name.toUpperCase() === upper,
  );
  if (chunk === undefined || chunk.kind === "inlineGlobal") {
    return "not emitted as a declaration of its own";
  }
  return undefined;
}

/** Type-naming keys of a manifest: their values name a type or a constant. */
const TYPE_KEYS = new Set([
  "type",
  "returnType",
  "elementTypeName",
  "extends",
  "implements",
  "baseType",
  "pointerTarget",
  "refTarget",
  "referenceTarget",
  "initialValue",
  "defaultValue",
]);

/** `text` with each identifier in `names` (upper-cased keys) replaced. */
function renameIdentifiers(
  text: string,
  names: ReadonlyMap<string, string>,
  upperCase: boolean,
): string {
  // String and character literals are kept as written
  return text.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_][A-Za-z0-9_]*/g,
    (tok) => {
      if (tok.startsWith('"') || tok.startsWith("'")) return tok;
      return names.get(upperCase ? tok.toUpperCase() : tok) ?? tok;
    },
  );
}

/** The C++ names `X` gives, each with its renamed form `S`. */
function cppNamesOf(x: string, s: string): Array<[string, string]> {
  return [
    [x, s],
    [`IEC_${x}`, `IEC_${s}`],
    [`${x}_MIN`, `${s}_MIN`],
    [`${x}_MAX`, `${s}_MAX`],
  ];
}

/** `manifest` with every type-naming string renamed; `own` declarations renamed too. */
function renamedManifest(
  manifest: LibraryManifest,
  names: ReadonlyMap<string, string>,
  own: ReadonlySet<string>,
): LibraryManifest {
  const walk = (value: unknown, key: string | undefined): unknown => {
    if (typeof value === "string") {
      return key !== undefined && TYPE_KEYS.has(key)
        ? renameIdentifiers(value, names, true)
        : value;
    }
    if (Array.isArray(value)) return value.map((v) => walk(v, key));
    if (value !== null && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) out[k] = walk(v, k);
      return out;
    }
    return value;
  };
  const copy = walk(manifest, undefined) as LibraryManifest;
  for (const list of [copy.functions, copy.functionBlocks, copy.types]) {
    for (const d of list) {
      const upper = d.name.toUpperCase();
      if (own.has(upper)) d.name = names.get(upper)!;
    }
  }
  return copy;
}

/** Upper-cased member names of `manifest`'s blocks, STRUCTs and enumerations. */
function memberNames(manifest: LibraryManifest): Set<string> {
  const names = new Set<string>();
  for (const fb of manifest.functionBlocks) {
    for (const m of [
      ...fb.inputs,
      ...fb.outputs,
      ...fb.inouts,
      ...(fb.locals ?? []),
      ...(fb.methods ?? []),
      ...(fb.properties ?? []),
    ]) {
      names.add(m.name.toUpperCase());
    }
  }
  for (const t of manifest.types) {
    for (const m of [...(t.fields ?? []), ...(t.members ?? [])]) {
      names.add(m.name.toUpperCase());
    }
  }
  return names;
}

/**
 * The archives with the declarations `renames` names renamed, and the
 * references to them in every archive's chunks; `errors` for a rename that
 * cannot be made.
 */
export function renameClashingDeclarations(
  archives: readonly StlibArchive[],
  renames: ReadonlyMap<string, ReadonlySet<string>>,
): { archives: StlibArchive[]; errors: string[] } {
  const errors: string[] = [];
  if ([...renames.values()].every((s) => s.size === 0)) {
    return { archives: [...archives], errors };
  }
  const declared = new Set<string>();
  for (const a of archives) {
    for (const c of a.chunks ?? []) declared.add(c.name.toUpperCase());
  }
  const result: StlibArchive[] = [];
  for (const archive of archives) {
    const lib = archive.manifest.name;
    const own = renames.get(lib) ?? new Set<string>();
    /** Upper-cased declaration name → its new name, own and depended on. */
    const names = new Map<string, string>();
    /** The library each renamed name is depended on from. */
    const from = new Map<string, string>();
    for (const upper of own) {
      names.set(upper, clashRenamedName(upper, lib));
      from.set(upper, lib);
    }
    for (const chunk of archive.chunks ?? []) {
      for (const dep of chunk.deps) {
        const upper = dep.name.toUpperCase();
        if (
          dep.library === lib ||
          renames.get(dep.library)?.has(upper) !== true
        ) {
          continue;
        }
        const known = from.get(upper);
        if (known !== undefined && known !== dep.library) {
          errors.push(
            `Library '${lib}' needs the '${dep.name}' of library '${dep.library}' and of library '${known}': ` +
              `a library needing two libraries' declarations of one name is not supported`,
          );
          continue;
        }
        names.set(upper, clashRenamedName(upper, dep.library));
        from.set(upper, dep.library);
      }
    }
    if (names.size === 0) {
      result.push(archive);
      continue;
    }
    // A dependency on the name as the first library declares it, beside the renamed one
    for (const chunk of archive.chunks ?? []) {
      for (const dep of chunk.deps) {
        const upper = dep.name.toUpperCase();
        const renamedFrom = from.get(upper);
        if (renamedFrom !== undefined && dep.library !== renamedFrom) {
          errors.push(
            `Library '${lib}' needs the '${dep.name}' of library '${dep.library}' and of library '${renamedFrom}': ` +
              `a library needing two libraries' declarations of one name is not supported`,
          );
        }
      }
    }
    const members = memberNames(archive.manifest);
    for (const [upper, renamed] of names) {
      if (members.has(upper)) {
        errors.push(
          `Library '${lib}' has a member named '${upper}', like the '${upper}' of library '${from.get(upper)}' ` +
            `that is renamed '${renamed}' beside another library's: not supported`,
        );
      }
      if (declared.has(renamed)) {
        errors.push(
          `'${upper}' of library '${from.get(upper)}' cannot be renamed '${renamed}': a library declares that name`,
        );
      }
    }
    const cppNames = new Map<string, string>();
    for (const chunk of archive.chunks ?? []) {
      for (const tok of `${chunk.header}\n${chunk.cpp}`.match(
        /[A-Za-z_][A-Za-z0-9_]*/g,
      ) ?? []) {
        for (const [upper, renamed] of names) {
          for (const [cpp, out] of cppNamesOf(upper, renamed)) {
            if (tok.toUpperCase() === cpp) cppNames.set(tok, out);
          }
        }
      }
    }
    const chunks: LibraryChunk[] = (archive.chunks ?? []).map((c) => ({
      ...c,
      name: own.has(c.name.toUpperCase())
        ? names.get(c.name.toUpperCase())!
        : c.name,
      header: renameIdentifiers(c.header, cppNames, false),
      cpp: renameIdentifiers(c.cpp, cppNames, false),
      deps: c.deps.map((d) => {
        const upper = d.name.toUpperCase();
        return from.get(upper) === d.library
          ? { library: d.library, name: names.get(upper)! }
          : d;
      }),
    }));
    result.push({
      ...archive,
      manifest: renamedManifest(archive.manifest, names, own),
      chunks,
    });
  }
  return { archives: result, errors };
}
