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
 * One emitted under a C++ name of its own (`MID` as `MID__L`) is renamed when
 * an earlier library has that C++ name too, its C++ name to `MID__NS`.
 *
 * A library's declaration is renamed the same way when the program declares
 * its name too and either writes `NS.X` or uses what depends on it.
 *
 * Archives with nothing renamed are handed back unchanged, so a program
 * without such a clash compiles exactly as before.
 */

import { UNION_HELPER_GUARD } from "../backend/union-codegen.js";
import {
  libraryStNamespace,
  stNamespaceOfName,
} from "../semantic/library-namespaces.js";
import type { CompileError } from "../types.js";
import type {
  LibraryChunk,
  LibraryManifest,
  StlibArchive,
} from "./library-manifest.js";
import { LibraryBlockResolver } from "./library-base.js";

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

/** `archive`'s FUNCTION, FUNCTION_BLOCK or TYPE declared as `upper`. */
function clashEntry(
  archive: StlibArchive,
  upper: string,
): { name: string; cppName?: string } | undefined {
  const m = archive.manifest;
  return [...m.functions, ...m.functionBlocks, ...m.types].find(
    (d) => d.name.toUpperCase() === upper,
  );
}

/** The upper-cased C++ name of `archive`'s declaration `upper`: its chunk's name. */
function emittedName(archive: StlibArchive | undefined, upper: string): string {
  const entry = archive && clashEntry(archive, upper);
  return entry?.cppName?.toUpperCase() ?? upper;
}

/** The declared name of `archive`'s declaration emitted as `emitted` (upper-cased). */
export function declaredNameOfEmitted(
  archive: StlibArchive,
  emitted: string,
): string {
  const m = archive.manifest;
  const entry = [...m.functions, ...m.functionBlocks, ...m.types].find(
    (d) => d.cppName?.toUpperCase() === emitted,
  );
  return entry?.name.toUpperCase() ?? emitted;
}

/** Whether a library loaded before `archive` emits a declaration under the C++ name of `archive`'s `upper`. */
export function sharesCppName(
  archives: readonly StlibArchive[],
  archive: StlibArchive,
  upper: string,
): boolean {
  const emitted = emittedName(archive, upper);
  if (emitted === upper) return false;
  for (const other of archives) {
    if (other.manifest.name === archive.manifest.name) return false;
    if ((other.chunks ?? []).some((c) => c.name.toUpperCase() === emitted)) {
      return true;
    }
  }
  return false;
}

/**
 * Why `archive`'s declaration `upper` cannot be renamed, or undefined when it
 * can: a FUNCTION, FUNCTION_BLOCK or TYPE with a chunk of its own, and no C++
 * name of its own unless another library of `archives` emits that one too.
 */
export function clashRenameRefusal(
  archive: StlibArchive,
  upper: string,
  archives: readonly StlibArchive[],
  /** The program declares the name itself: a C++ name of its own is replaced too. */
  hidden = false,
): string | undefined {
  const m = archive.manifest;
  const is = (d: { name: string }): boolean => d.name.toUpperCase() === upper;
  if ((m.globals ?? []).some(is)) return "a global";
  if ((m.interfaces ?? []).some(is)) return "an INTERFACE";
  const entry = clashEntry(archive, upper);
  if (entry === undefined) return "not a FUNCTION, FUNCTION_BLOCK or TYPE";
  if (
    entry.cppName !== undefined &&
    !hidden &&
    !sharesCppName(archives, archive, upper)
  ) {
    return "emitted under a C++ name of its own";
  }
  const emitted = emittedName(archive, upper);
  const chunk = (archive.chunks ?? []).find(
    (c) => c.name.toUpperCase() === emitted,
  );
  if (chunk === undefined || chunk.kind === "inlineGlobal") {
    return "not emitted as a declaration of its own";
  }
  return undefined;
}

/**
 * `upper` as `archive`'s sources spell its declaration (a manifest keeps
 * names upper-cased) or its manifest records it, else as the manifest has it.
 */
export function declaredSpelling(archive: StlibArchive, upper: string): string {
  const sources = (archive.sources ?? [])
    .map((f) => f.source)
    .join("\n")
    .replace(/\(\*[\s\S]*?\*\)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ");
  const name = upper.replace(/[^A-Za-z0-9_]/g, "");
  const pou = new RegExp(
    `\\b(?:FUNCTION_BLOCK(?:\\s+(?:ABSTRACT|FINAL|PUBLIC|INTERNAL))*|FUNCTION|TYPE)\\s+(${name})\\b`,
    "i",
  ).exec(sources)?.[1];
  if (pou !== undefined) return pou;
  // A later type of a TYPE ... END_TYPE block: `...; E_X : (...)`
  for (const block of sources.match(/\bTYPE\b[\s\S]*?\bEND_TYPE\b/gi) ?? []) {
    const later = new RegExp(
      `(?:;|\\bEND_STRUCT\\b)\\s*(${name})\\s*:`,
      "i",
    ).exec(block)?.[1];
    if (later !== undefined) return later;
  }
  const m = archive.manifest;
  return (
    m.spellings?.[upper] ??
    [...m.functions, ...m.functionBlocks, ...m.types].find(
      (d) => d.name.toUpperCase() === upper,
    )?.name ??
    upper
  );
}

/**
 * The library among `archives` that declares the name `library`'s `upper`
 * would be renamed to, if one does.
 */
export function clashRenameTakenBy(
  archives: readonly StlibArchive[],
  upper: string,
  library: string,
): string | undefined {
  const renamed = clashRenamedName(upper, library);
  for (const a of archives) {
    const m = a.manifest;
    // Its own C++ name already
    if (m.name === library && emittedName(a, upper) === renamed) continue;
    if (
      (a.chunks ?? []).some((c) => c.name.toUpperCase() === renamed) ||
      [
        ...m.functions,
        ...m.functionBlocks,
        ...m.types,
        ...(m.globals ?? []),
        ...(m.interfaces ?? []),
      ].some((d) => d.name.toUpperCase() === renamed)
    ) {
      return m.name;
    }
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

/**
 * `text` with each identifier in `names` replaced (keys upper-cased, or as
 * written in C++). In C++ (`cpp`), a member name is kept (see
 * {@link isMemberPosition}): the member may be another library's.
 */
function renameIdentifiers(
  text: string,
  names: ReadonlyMap<string, string>,
  cpp: boolean,
): string {
  // String and character literals are kept as written; ST escapes with `$`
  return text.replace(
    cpp
      ? /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_][A-Za-z0-9_]*/g
      : /"(?:\$.|[^"$])*"|'(?:\$.|[^'$])*'|[A-Za-z_][A-Za-z0-9_]*/g,
    (tok: string, offset: number) => {
      if (tok.startsWith('"') || tok.startsWith("'")) return tok;
      const renamed = names.get(cpp ? tok : tok.toUpperCase());
      if (renamed === undefined) {
        // The compiler's name of an inline ARRAY holds its element's
        const inline = cpp
          ? null
          : /^(__INLINE_ARRAY_|__VLA_\d+D_)(.+)$/i.exec(tok);
        const element = inline && names.get(inline[2]!.toUpperCase());
        return element ? `${inline[1]!}${element}` : tok;
      }
      // A name followed by `::` names a class (`INST.FB_X::FB_INIT(...)`)
      const qualifies = /^[ \t]*::/.test(
        text.slice(offset + tok.length, offset + tok.length + 16),
      );
      if (
        cpp &&
        !qualifies &&
        isMemberPosition(text.slice(Math.max(0, offset - 128), offset), names)
      ) {
        return tok;
      }
      return renamed;
    },
  );
}

/**
 * True when the C++ text `before` ends where a member name follows: after
 * `.`, `->` or `T::` on its line, T neither `strucpp` nor a renamed name
 * (`FB_X::FB_X()`).
 */
function isMemberPosition(
  before: string,
  names: ReadonlyMap<string, string>,
): boolean {
  // `-> T` with a blank is a lambda's result type
  if (/->[ \t]+$/.test(before)) return false;
  const m = /(\.|->|([A-Za-z_][A-Za-z0-9_]*)?[ \t]*::)[ \t]*$/.exec(before);
  if (m === null) return false;
  if (m[1] === "." || m[1] === "->") return true;
  return m[2] !== undefined && m[2] !== "strucpp" && !names.has(m[2]);
}

/**
 * The C++ names declaration `x` of `kind` gives, each with its renamed form
 * `s`: a TYPE also has `IEC_X`, a subrange `X_MIN` / `X_MAX` and a STRUCT
 * its BIT runs (when `header` declares them) and its UNION helpers. A derived name some library declares itself is left out.
 */
function cppNamesOf(
  x: string,
  s: string,
  kind: LibraryChunk["kind"] | undefined,
  header: string,
  declared: ReadonlySet<string>,
): Array<[string, string]> {
  const derived: Array<[string, string]> = [];
  if (kind === "type") {
    derived.push([`IEC_${x}`, `IEC_${s}`]);
    for (const end of ["_MIN", "_MAX"]) {
      if (new RegExp(`\\b${x}${end}\\b`, "i").test(header)) {
        derived.push([`${x}${end}`, `${s}${end}`]);
      }
    }
    // Its BIT runs, and the UNION helpers, which a dependent may carry instead
    for (const [, run] of header.matchAll(
      new RegExp(`\\b${x}_bits(\\d+)\\b`, "gi"),
    )) {
      derived.push([`${x}_BITS${run}`, `${s}_bits${run}`]);
    }
    for (const end of ["uplain", "uref", "uview"]) {
      derived.push([`${x}_${end.toUpperCase()}`, `${s}_${end}`]);
    }
    derived.push([`${UNION_HELPER_GUARD}${x}`, `${UNION_HELPER_GUARD}${s}`]);
  }
  return [[x, s], ...derived.filter(([d]) => !declared.has(d))];
}

/** `manifest` with every type-naming string renamed; `own` declarations renamed too. */
function renamedManifest(
  manifest: LibraryManifest,
  names: ReadonlyMap<string, string>,
  own: ReadonlySet<string>,
  library: string,
): LibraryManifest {
  const walk = (value: unknown, key: string | undefined): unknown => {
    if (typeof value === "string") {
      return key !== undefined && TYPE_KEYS.has(key)
        ? renameIdentifiers(value, names, false)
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
      if (!own.has(upper)) continue;
      d.name = clashRenamedName(upper, library);
      delete d.cppName;
    }
  }
  for (const [i, t] of copy.types.entries()) {
    const declared = manifest.types[i]!.name;
    if (t.name !== declared) t.declaredName ??= declared;
  }
  return copy;
}

/**
 * Upper-cased member names of `manifest`'s blocks, STRUCTs and enumerations,
 * and of each base its blocks inherit from another archive of `archives`.
 */
function memberNames(
  archive: StlibArchive,
  archives: readonly StlibArchive[],
): Set<string> {
  const names = new Set<string>();
  const addBlock = (fb: LibraryManifest["functionBlocks"][number]): void => {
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
  };
  const resolver = new LibraryBlockResolver(archives);
  for (const fb of archive.manifest.functionBlocks) {
    addBlock(fb);
    // Inherited members, a base of another library's included, resolved in
    // the library its extending archive records
    const seen = new Set<string>();
    let ref = resolver.base({ archive, fb });
    while (ref !== undefined) {
      const key = `${ref.archive.manifest.name.toUpperCase()}\u0000${ref.fb.name.toUpperCase()}`;
      if (seen.has(key)) break;
      seen.add(key);
      addBlock(ref.fb);
      ref = resolver.base(ref);
    }
  }
  for (const t of archive.manifest.types) {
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
  /** Upper-cased names every archive declares: chunks and manifest entries. */
  const declared = new Set<string>();
  for (const a of archives) {
    for (const c of a.chunks ?? []) declared.add(c.name.toUpperCase());
    const m = a.manifest;
    for (const d of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.globals ?? []),
      ...(m.interfaces ?? []),
    ]) {
      declared.add(d.name.toUpperCase());
    }
  }
  /** The chunk declaring `upper` in library `lib`. */
  const chunkOf = (lib: string, upper: string): LibraryChunk | undefined =>
    archives
      .find((a) => a.manifest.name === lib)
      ?.chunks?.find((c) => c.name.toUpperCase() === upper);
  /** The declared name of what library `lib` emits as `emitted`. */
  const declaredIn = (lib: string, emitted: string): string => {
    const archive = archives.find((a) => a.manifest.name === lib);
    return archive === undefined
      ? emitted
      : declaredNameOfEmitted(archive, emitted);
  };
  const result: StlibArchive[] = [];
  for (const archive of archives) {
    const lib = archive.manifest.name;
    const own = renames.get(lib) ?? new Set<string>();
    /** Upper-cased C++ name → its new name, own and depended on. */
    const names = new Map<string, string>();
    /** The same by declared name too, as a manifest names a type. */
    const typeNames = new Map<string, string>();
    /** The library each renamed name is depended on from. */
    const from = new Map<string, string>();
    /** The C++ names the archive's chunks and dependencies are emitted under. */
    const emittedHere = new Set(
      (archive.chunks ?? []).flatMap((c) => [
        c.name.toUpperCase(),
        ...c.deps.map((d) => d.name.toUpperCase()),
      ]),
    );
    const rename = (emitted: string, declaredAs: string, of: string): void => {
      const to = clashRenamedName(declaredAs, of);
      names.set(emitted, to);
      typeNames.set(emitted, to);
      // A bare `X` is what is emitted as `X`, beside an `X` emitted as `X__LB`
      if (!emittedHere.has(declaredAs)) typeNames.set(declaredAs, to);
      from.set(emitted, of);
    };
    for (const upper of own) rename(emittedName(archive, upper), upper, lib);
    for (const chunk of archive.chunks ?? []) {
      for (const dep of chunk.deps) {
        const upper = dep.name.toUpperCase();
        const declaredAs = declaredIn(dep.library, upper);
        if (
          dep.library === lib ||
          renames.get(dep.library)?.has(declaredAs) !== true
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
        rename(upper, declaredAs, dep.library);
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
    const members = memberNames(archive, archives);
    for (const [upper, renamed] of names) {
      const owner = archives.find((a) => a.manifest.name === from.get(upper));
      const spelled =
        owner === undefined
          ? upper
          : declaredSpelling(owner, declaredNameOfEmitted(owner, upper));
      if (members.has(upper)) {
        errors.push(
          `Library '${lib}' has a member named '${spelled}', like the '${spelled}' of library '${from.get(upper)}' ` +
            `that is renamed beside another library's: not supported`,
        );
      }
      // The new name is not shown: diagnostics show it as the declaration
      if (declared.has(renamed) && renamed !== upper) {
        errors.push(
          `'${spelled}' of library '${from.get(upper)}' cannot be renamed beside another library's: ` +
            `a library declares the name it would take`,
        );
      }
    }
    const cppNames = new Map<string, string>();
    for (const chunk of archive.chunks ?? []) {
      for (const tok of `${chunk.header}\n${chunk.cpp}`.match(
        /[A-Za-z_][A-Za-z0-9_]*/g,
      ) ?? []) {
        for (const [upper, renamed] of names) {
          const decl = chunkOf(from.get(upper)!, upper);
          for (const [cpp, out] of cppNamesOf(
            upper,
            renamed,
            decl?.kind,
            decl?.header ?? "",
            declared,
          )) {
            if (tok.toUpperCase() === cpp) cppNames.set(tok, out);
          }
        }
      }
    }
    const chunks: LibraryChunk[] = (archive.chunks ?? []).map((c) => ({
      ...c,
      name:
        from.get(c.name.toUpperCase()) === lib
          ? names.get(c.name.toUpperCase())!
          : c.name,
      header: renameIdentifiers(c.header, cppNames, true),
      cpp: renameIdentifiers(c.cpp, cppNames, true),
      deps: c.deps.map((d) => {
        const upper = d.name.toUpperCase();
        return from.get(upper) === d.library
          ? { ...d, library: d.library, name: names.get(upper)! }
          : d;
      }),
    }));
    result.push({
      ...archive,
      manifest: renamedManifest(archive.manifest, typeNames, own, lib),
      chunks,
    });
  }
  return { archives: result, errors };
}

/** `diagnostics` with each renamed library declaration shown as `NS.X`. */
export function respellClashRenames(
  diagnostics: CompileError[],
  renames: ReadonlyMap<string, ReadonlySet<string>>,
  archives: readonly StlibArchive[],
): void {
  const shown = new Map<string, string>();
  for (const [lib, names] of renames) {
    const archive = archives.find((a) => a.manifest.name === lib);
    if (archive === undefined) continue;
    for (const upper of names) {
      const declared = declaredSpelling(archive, upper);
      shown.set(
        clashRenamedName(upper, lib),
        `${libraryStNamespace(archive)}.${declared}`,
      );
    }
  }
  // Of one group compile, two libraries' declarations of a name are recorded so
  for (const archive of archives) {
    const { name: lib, functions, functionBlocks, types } = archive.manifest;
    for (const { name, cppName } of [
      ...functions,
      ...functionBlocks,
      ...types,
    ]) {
      const renamed = clashRenamedName(name, lib);
      if (cppName !== renamed || shown.has(renamed)) continue;
      shown.set(
        renamed,
        `${libraryStNamespace(archive)}.${declaredSpelling(archive, name.toUpperCase())}`,
      );
    }
  }
  if (shown.size === 0) return;
  const re = new RegExp(`\\b(${[...shown.keys()].join("|")})\\b`, "g");
  for (const d of diagnostics) {
    d.message = d.message.replace(re, (m) => shown.get(m) ?? m);
  }
}
