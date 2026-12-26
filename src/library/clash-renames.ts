// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Two libraries declaring one name (a FUNCTION, FUNCTION_BLOCK, TYPE,
 * INTERFACE or global), each needed by the program (feature library_namespaces): `LA.FB_X` beside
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
 * A library being compiled keeps the names in the manifests and records the
 * new C++ name only (`cppName`), as a library group does. Its chunks then
 * depend on `X__NS` of a library whose archive emits `X`:
 * {@link withRecordedCppNames} gives that declaration the name again where
 * both are loaded.
 *
 * Archives with nothing renamed are handed back unchanged, so a program
 * without such a clash compiles exactly as before.
 */

import { replaceStretches } from "../frontend/source-scanner.js";
import { RUNTIME_NAMESPACE_NAMES } from "../backend/global-naming.js";
import { UNION_HELPER_GUARD } from "../backend/union-codegen.js";
import {
  libraryStNamespace,
  stNamespaceOfName,
} from "../semantic/library-namespaces.js";
import type { CompileError } from "../types.js";
import type {
  LibraryChunk,
  LibraryChunkDep,
  LibraryManifest,
  StlibArchive,
} from "./library-manifest.js";
import { isRuntimeWord } from "./cpp-words.js";
import { isRuntimeLibrary } from "./runtime-library.js";
import { LibraryBlockResolver } from "./library-base.js";

/** Each library's upper-cased declaration names to rename. */
export type ClashRenames = Map<string, Set<string>>;

/** The ST and C++ name of `library`'s declaration `name` once renamed. */
export function clashRenamedName(name: string, library: string): string {
  return `${name.toUpperCase()}__${stNamespaceOfName(library).toUpperCase()}`;
}

/** `cppName` is the C++ name `X__L` of a declaration `X` (see pou-naming.ts). */
function isBesideRuntime(cppName: string, name: string): boolean {
  const upper = name.toUpperCase();
  return (
    cppName.startsWith(`${upper}__L`) &&
    /^_*$/.test(cppName.slice(upper.length + 3))
  );
}

/** The declared name behind `name`, a declaration of `library` renamed or not. */
export function declaredBeside(name: string, library: string): string {
  const suffix = clashRenamedName("", library);
  const upper = name.toUpperCase().replace(/_$/, "");
  return upper.length > suffix.length && upper.endsWith(suffix)
    ? name.slice(0, upper.length - suffix.length)
    : name;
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

/** A manifest's declaration, as far as a rename needs it. */
interface DeclaredEntry {
  name: string;
  cppName?: string;
}

/** The declarations of `m` that are not globals. */
function nonGlobals(m: LibraryManifest): DeclaredEntry[] {
  return [
    ...m.functions,
    ...m.functionBlocks,
    ...m.types,
    ...(m.interfaces ?? []),
  ];
}

/** Every declaration of `m`; a global comes after a TYPE or block of its name. */
function allDeclarations(m: LibraryManifest): DeclaredEntry[] {
  return [...nonGlobals(m), ...(m.globals ?? [])];
}

/** `archive`'s declaration `upper`. */
function clashEntry(
  archive: StlibArchive,
  upper: string,
): DeclaredEntry | undefined {
  return allDeclarations(archive.manifest).find(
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
  const entry = allDeclarations(archive.manifest).find(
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
 * can: a declaration with a chunk of its own, and no C++ name of its own
 * unless another library of `archives` emits that one too. A global's C++ name
 * beside the runtime's (`SQRT_`) is replaced: its chunk is named as declared.
 */
export function clashRenameRefusal(
  archive: StlibArchive,
  upper: string,
  archives: readonly StlibArchive[],
  /** The program declares the name itself: a C++ name of its own is replaced too. */
  hidden = false,
): string | undefined {
  const entry = clashEntry(archive, upper);
  if (entry === undefined) return "not a declaration of the library";
  // The runtime's own function: only its name in the sources changes
  if (isRuntimeLibrary(archive)) return undefined;
  const emitted = emittedName(archive, upper);
  const chunkNamed = (name: string): boolean =>
    (archive.chunks ?? []).some((c) => c.name.toUpperCase() === name);
  const ownCppName =
    entry.cppName !== undefined && (emitted === upper || chunkNamed(emitted));
  if (ownCppName && !hidden && !sharesCppName(archives, archive, upper)) {
    return "emitted under a C++ name of its own";
  }
  if (!chunkNamed(emitted) && !chunkNamed(upper)) {
    return "not emitted as a declaration of its own";
  }
  return undefined;
}

/** The code of each library's sources, without comments, pragmas and literals; read once. */
const codeByArchive = new WeakMap<
  StlibArchive,
  { sources: StlibArchive["sources"]; code: string }
>();

function codeOf(archive: StlibArchive): string {
  const known = codeByArchive.get(archive);
  if (known !== undefined && known.sources === archive.sources) {
    return known.code;
  }
  const code = (archive.sources ?? [])
    .map((f) => replaceStretches(f.source, () => " "))
    .join("\n");
  codeByArchive.set(archive, { sources: archive.sources, code });
  return code;
}

/**
 * `upper` as `archive`'s sources spell its declaration (a manifest keeps
 * names upper-cased) or its manifest records it, else as the manifest has it.
 */
export function declaredSpelling(archive: StlibArchive, upper: string): string {
  const sources = codeOf(archive);
  const name = upper.replace(/[^A-Za-z0-9_]/g, "");
  const pou = new RegExp(
    `\\b(?:FUNCTION_BLOCK|FUNCTION|TYPE|INTERFACE)\\s+(?:(?:ABSTRACT|FINAL|PUBLIC|PRIVATE|PROTECTED|INTERNAL)\\s+)*(${name})\\b`,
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
  for (const block of sources.match(/\bVAR_GLOBAL\b[\s\S]*?\bEND_VAR\b/gi) ??
    []) {
    const global = new RegExp(
      `\\b(${name})\\b[\\w\\s,]*(?::|\\bAT\\b)`,
      "i",
    ).exec(block)?.[1];
    if (global !== undefined) return global;
  }
  return (
    archive.manifest.spellings?.[upper] ??
    clashEntry(archive, upper)?.name ??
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
      allDeclarations(m).some((d) => d.name.toUpperCase() === renamed)
    ) {
      return m.name;
    }
  }
  return undefined;
}

/** Keys of a manifest whose values name a type, block or INTERFACE. */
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
]);

/** Keys of a manifest whose values are ST expressions or name a global. */
const VALUE_KEYS = new Set(["initialValue", "defaultValue", "fbInitReads"]);

/**
 * True for an identifier of an ST expression that names no declaration: a
 * member (`.x`), an enumeration's value (`E#x`), a named argument or field
 * (`x := 1`) or the prefix of a literal (`T#5s`).
 */
function isStMember(text: string, offset: number, tok: string): boolean {
  return (
    /[.#]\s*$/.test(text.slice(0, offset)) ||
    /^\s*(?::=|=>|#[\d+-])/.test(text.slice(offset + tok.length))
  );
}

/**
 * `text` with each identifier in `names` replaced (keys upper-cased, or as
 * written in C++). In C++ (`cpp`), a member name is kept (see
 * {@link isMemberPosition}): the member may be another library's. A name in
 * `qualified` is replaced only where C++ writes it `strucpp::X`, as it does
 * where a member of the class hides the declaration.
 */
function renameIdentifiers(
  text: string,
  names: ReadonlyMap<string, string>,
  cpp: boolean,
  qualified: ReadonlySet<string> = new Set(),
): string {
  // String and character literals are kept as written; ST escapes with `$`
  return text.replace(
    cpp
      ? /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_][A-Za-z0-9_]*/g
      : /"(?:\$.|[^"$])*"|'(?:\$.|[^'$])*'|[A-Za-z_][A-Za-z0-9_]*/g,
    (tok: string, offset: number) => {
      if (tok.startsWith('"') || tok.startsWith("'")) return tok;
      const renamed = names.get(cpp ? tok : tok.toUpperCase());
      if (renamed !== undefined && !cpp && isStMember(text, offset, tok)) {
        return tok;
      }
      if (renamed === undefined) {
        // The compiler's name of an inline ARRAY holds its element's
        const inline = cpp
          ? null
          : /^(__INLINE_ARRAY_|__VLA_\d+D_)(.+)$/i.exec(tok);
        const element = inline && names.get(inline[2]!.toUpperCase());
        return element ? `${inline[1]!}${element}` : tok;
      }
      if (
        qualified.has(tok) &&
        !/\bstrucpp::$/.test(text.slice(Math.max(0, offset - 9), offset))
      ) {
        return tok;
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

/** One declaration to rename: its chunk and its C++ name, old and new. */
interface Renaming {
  /** Its library emits it under the new name already: only the references to it change. */
  emittedAlready?: true;
  /** The library declaring it. */
  library: string;
  /** Upper-cased declared name. */
  declared: string;
  /** Its name in the manifest from now on. */
  name: string;
  isGlobal: boolean;
  /** Upper-cased name of its chunk, now and renamed. */
  chunk: string;
  newChunk: string;
  /** Upper-cased C++ name, now, and the new one. */
  cpp: string;
  newCpp: string;
  /** The chunk's kind and header, for the C++ names derived from it. */
  kind: LibraryChunk["kind"] | undefined;
  header: string;
}

/**
 * The renamings of `archive`'s declaration `upper`: two where a global shares
 * the name of a TYPE or block, whose C++ names then differ by a `_`.
 */
function renamingsOf(
  archive: StlibArchive,
  upper: string,
  keepNames: boolean,
): Renaming[] {
  const m = archive.manifest;
  const library = m.name;
  const renamed = clashRenamedName(upper, library);
  const named = (d: DeclaredEntry): boolean => d.name.toUpperCase() === upper;
  const chunks = archive.chunks ?? [];
  const of = (entry: DeclaredEntry | undefined, isGlobal: boolean) => {
    const cpp = entry?.cppName?.toUpperCase() ?? upper;
    const chunk = [cpp, upper]
      .map((name) =>
        chunks.find(
          (c) =>
            c.name.toUpperCase() === name &&
            (c.kind === "inlineGlobal") === isGlobal,
        ),
      )
      .find((c) => c !== undefined);
    const newCpp =
      isGlobal && nonGlobal !== undefined ? `${renamed}_` : renamed;
    return {
      library,
      declared: upper,
      name: keepNames ? upper : renamed,
      isGlobal,
      chunk: chunk?.name.toUpperCase() ?? cpp,
      newChunk: keepNames ? newCpp : renamed,
      cpp,
      newCpp,
      kind: chunk?.kind,
      header: chunk?.header ?? "",
    };
  };
  const nonGlobal = nonGlobals(m).find(named);
  const global = (m.globals ?? []).find(named);
  return [
    ...(nonGlobal !== undefined || global === undefined
      ? [of(nonGlobal, false)]
      : []),
    ...(global !== undefined ? [of(global, true)] : []),
  ];
}

/** Whether `dep` is on the chunk `r` renames. */
function dependsOn(dep: LibraryChunkDep, r: Renaming): boolean {
  return (
    dep.library === r.library &&
    dep.name.toUpperCase() === r.chunk &&
    (dep.kind === undefined || (dep.kind === "inlineGlobal") === r.isGlobal)
  );
}

/** `manifest` with every type-naming string renamed; `own` declarations renamed too. */
export function renamedManifest(
  manifest: LibraryManifest,
  typeNames: ReadonlyMap<string, string>,
  valueNames: ReadonlyMap<string, string>,
  own: readonly Renaming[],
): LibraryManifest {
  const walk = (value: unknown, key: string | undefined): unknown => {
    if (typeof value === "string") {
      if (key === undefined) return value;
      if (TYPE_KEYS.has(key)) return renameIdentifiers(value, typeNames, false);
      if (VALUE_KEYS.has(key)) {
        return renameIdentifiers(value, valueNames, false);
      }
      return value;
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
  const rename = (list: readonly DeclaredEntry[], isGlobal: boolean): void => {
    for (const d of list) {
      const upper = d.name.toUpperCase();
      const r = own.find(
        (o) => o.declared === upper && o.isGlobal === isGlobal,
      );
      if (r === undefined) continue;
      if (r.name !== upper) d.name = r.name;
      if (r.newCpp === d.name.toUpperCase()) delete d.cppName;
      else d.cppName = r.newCpp;
    }
  };
  rename(nonGlobals(copy), false);
  rename(copy.globals ?? [], true);
  for (const [i, t] of copy.types.entries()) {
    const declared = manifest.types[i]!.name;
    if (t.name !== declared) t.declaredName ??= declared;
  }
  return copy;
}

/** A member as far as its C++ name goes. */
interface NamedMember {
  name: string;
  cppName?: string;
}

/** The upper-cased C++ names of `members`. */
function cppMemberNames(members: readonly NamedMember[]): string[] {
  return members.map((m) => (m.cppName ?? m.name).toUpperCase());
}

/**
 * Upper-cased C++ member names of each of `archive`'s blocks, STRUCTs and
 * enumerations, by upper-cased chunk name; a block's include those of each
 * base, another archive of `archives` included.
 */
function memberNames(
  archive: StlibArchive,
  archives: readonly StlibArchive[],
): Map<string, Set<string>> {
  const byChunk = new Map<string, Set<string>>();
  const blockMembers = (
    fb: LibraryManifest["functionBlocks"][number],
  ): string[] =>
    cppMemberNames([
      ...fb.inputs,
      ...fb.outputs,
      ...fb.inouts,
      ...(fb.locals ?? []),
      ...(fb.methods ?? []),
      ...(fb.properties ?? []),
    ]);
  const resolver = new LibraryBlockResolver(archives);
  for (const fb of archive.manifest.functionBlocks) {
    const names = new Set(blockMembers(fb));
    byChunk.set((fb.cppName ?? fb.name).toUpperCase(), names);
    // Inherited members, a base of another library's included, resolved in
    // the library its extending archive records
    const seen = new Set<string>();
    let ref = resolver.base({ archive, fb });
    while (ref !== undefined) {
      const key = `${ref.archive.manifest.name.toUpperCase()}\u0000${ref.fb.name.toUpperCase()}`;
      if (seen.has(key)) break;
      seen.add(key);
      for (const name of blockMembers(ref.fb)) names.add(name);
      ref = resolver.base(ref);
    }
  }
  for (const t of archive.manifest.types) {
    byChunk.set(
      (t.cppName ?? t.name).toUpperCase(),
      new Set(cppMemberNames([...(t.fields ?? []), ...(t.members ?? [])])),
    );
  }
  return byChunk;
}

/** Whether C++ in `chunk` writes `name` past a member of the class (`strucpp::X`). */
function writtenQualified(chunk: LibraryChunk, name: string): boolean {
  return new RegExp(`\\bstrucpp::${name}\\b`, "i").test(
    `${chunk.header}\n${chunk.cpp}`,
  );
}

/**
 * The archives with the declarations `renames` names renamed, and the
 * references to them in every archive's chunks; `errors` for a rename that
 * cannot be made. Of an archive that `keepNames` takes, only their C++ names change.
 */
export function renameClashingDeclarations(
  archives: readonly StlibArchive[],
  renames: ReadonlyMap<string, ReadonlySet<string>>,
  keepNames: (archive: StlibArchive) => boolean = () => false,
): { archives: StlibArchive[]; errors: string[] } {
  if ([...renames.values()].every((s) => s.size === 0)) {
    return { archives: [...archives], errors: [] };
  }
  const all = archives.flatMap((archive) =>
    [...(renames.get(archive.manifest.name) ?? [])].flatMap((upper) =>
      renamingsOf(archive, upper, keepNames(archive)),
    ),
  );
  return applyRenamings(archives, all);
}

/** {@link renameClashingDeclarations} for the renamings `all`. */
function applyRenamings(
  archives: readonly StlibArchive[],
  all: readonly Renaming[],
): { archives: StlibArchive[]; errors: string[] } {
  const errors: string[] = [];
  /** Upper-cased names every archive declares: chunks and manifest entries. */
  const declared = new Set<string>();
  for (const a of archives) {
    for (const c of a.chunks ?? []) declared.add(c.name.toUpperCase());
    for (const d of allDeclarations(a.manifest)) {
      declared.add(d.name.toUpperCase());
    }
  }
  const result: StlibArchive[] = [];
  for (const archive of archives) {
    const lib = archive.manifest.name;
    const archiveChunks = archive.chunks ?? [];
    const own = all.filter(
      (r) => r.library === lib && r.emittedAlready !== true,
    );
    const used = [...own];
    const depended = new Set(
      archiveChunks.flatMap((c) =>
        c.deps.map((d) => `${d.library}:${d.name.toUpperCase()}`),
      ),
    );
    for (const chunk of archiveChunks) {
      for (const dep of chunk.deps) {
        if (dep.library === lib) continue;
        for (const r of all) {
          if (!dependsOn(dep, r) || used.includes(r)) continue;
          // Known by its new name here: the other is a member's of its name
          if (
            r.emittedAlready === true &&
            depended.has(`${r.library}:${r.newChunk}`)
          ) {
            continue;
          }
          const known = used.find((u) => u.cpp === r.cpp);
          if (known !== undefined) {
            errors.push(
              `Library '${lib}' needs the '${dep.name}' of library '${dep.library}' and of library '${known.library}': ` +
                `a library needing two libraries' declarations of one name is not supported`,
            );
            continue;
          }
          used.push(r);
        }
      }
    }
    if (used.length === 0) {
      result.push(archive);
      continue;
    }
    // A dependency on the name as the first library declares it, beside the renamed one
    for (const chunk of archiveChunks) {
      for (const dep of chunk.deps) {
        const upper = dep.name.toUpperCase();
        const r = used.find((u) => u.chunk === upper && u.cpp === upper);
        if (r !== undefined && dep.library !== r.library) {
          errors.push(
            `Library '${lib}' needs the '${dep.name}' of library '${dep.library}' and of library '${r.library}': ` +
              `a library needing two libraries' declarations of one name is not supported`,
          );
        }
      }
    }
    /** The C++ names the archive's chunks and dependencies are emitted under. */
    const emittedHere = new Set(
      archiveChunks.flatMap((c) => [
        c.name.toUpperCase(),
        ...c.deps.map((d) => d.name.toUpperCase()),
      ]),
    );
    /** Upper-cased name → the new one, as a manifest names a type or a value. */
    const typeNames = new Map<string, string>();
    const valueNames = new Map<string, string>();
    for (const r of used) {
      // A bare `X` is what is emitted as `X`, beside an `X` emitted as `X__LB`
      const names =
        r.cpp === r.declared ||
        emittedHere.has(r.declared) ||
        (r.emittedAlready === true && declaresType(archive, r.declared))
          ? [r.cpp]
          : [r.cpp, r.declared];
      for (const name of names) {
        if (!r.isGlobal) typeNames.set(name, r.newCpp);
        valueNames.set(name, r.newCpp);
      }
      // The new name is not shown: diagnostics show it as the declaration
      if (
        declared.has(r.newCpp) &&
        r.newCpp !== r.cpp &&
        r.emittedAlready !== true
      ) {
        const owner = archives.find((a) => a.manifest.name === r.library)!;
        errors.push(
          `'${declaredSpelling(owner, r.declared)}' of library '${r.library}' cannot be renamed beside another library's: ` +
            `a library declares the name it would take`,
        );
      }
    }
    const members = memberNames(archive, archives);
    const memberOfAny = new Set([...members.values()].flatMap((n) => [...n]));
    const refused = new Set<Renaming>();
    const chunks = archiveChunks.map((chunk): LibraryChunk => {
      const inChunk = members.get(chunk.name.toUpperCase());
      const cppNames = new Map<string, string>();
      const qualified = new Set<string>();
      for (const r of used) {
        const declares =
          r.library === lib &&
          chunk.name.toUpperCase() === r.chunk &&
          (chunk.kind === "inlineGlobal") === r.isGlobal;
        let onlyQualified = false;
        if (memberOfAny.has(r.cpp) && !declares) {
          // Without a dependency on the declaration, the name is a member's
          if (!chunk.deps.some((d) => dependsOn(d, r))) continue;
          if (inChunk?.has(r.cpp) === true) {
            if (
              (!r.isGlobal && r.kind !== "function") ||
              !writtenQualified(chunk, r.cpp)
            ) {
              refused.add(r);
              continue;
            }
            onlyQualified = true;
          }
        } else if (declares && inChunk?.has(r.cpp) === true) {
          refused.add(r);
          continue;
        }
        const names = new Map(
          cppNamesOf(r.cpp, r.newCpp, r.kind, r.header, declared),
        );
        for (const tok of `${chunk.header}\n${chunk.cpp}`.match(
          /[A-Za-z_][A-Za-z0-9_]*/g,
        ) ?? []) {
          if (isRuntimeWord(tok)) continue;
          const out = names.get(tok.toUpperCase());
          if (out === undefined) continue;
          cppNames.set(tok, out);
          if (onlyQualified) qualified.add(tok);
        }
      }
      return {
        ...chunk,
        name:
          own.find(
            (r) =>
              r.chunk === chunk.name.toUpperCase() &&
              r.isGlobal === (chunk.kind === "inlineGlobal"),
          )?.newChunk ?? chunk.name,
        header: renameIdentifiers(chunk.header, cppNames, true, qualified),
        cpp: renameIdentifiers(chunk.cpp, cppNames, true, qualified),
        deps: chunk.deps.flatMap((d) => {
          const targets = used.filter((r) => dependsOn(d, r));
          return targets.length === 0
            ? [d]
            : [...new Set(targets.map((r) => r.newChunk))].map((name) => ({
                ...d,
                name,
              }));
        }),
      };
    });
    for (const r of refused) {
      const owner = archives.find((a) => a.manifest.name === r.library)!;
      const spelled = declaredSpelling(owner, r.declared);
      errors.push(
        `Library '${lib}' has a member named '${spelled}', like the '${spelled}' of library '${r.library}' ` +
          `that is renamed beside another library's: not supported`,
      );
    }
    result.push({
      ...archive,
      manifest: renamedManifest(archive.manifest, typeNames, valueNames, own),
      chunks,
    });
  }
  return { archives: result, errors };
}

/**
 * The archives with one C++ name for each declaration and its uses in other
 * archives. An `X` that another archive names `X__NS` is emitted as `X__NS`;
 * any other name its own archive does not emit is replaced where it is used.
 */
export function withRecordedCppNames(archives: readonly StlibArchive[]): {
  archives: StlibArchive[];
  errors: string[];
} {
  const recorded = recordedCppRenames(archives, archives);
  // A dialect's library has such a name only beside another library's
  for (const { manifest } of archives) {
    if (!manifest.isBuiltin || manifest.standsFor === undefined) continue;
    for (const name of recorded.get(manifest.name) ?? []) {
      const isTaken = archives.some(
        (a) =>
          !a.manifest.isBuiltin &&
          allDeclarations(a.manifest).some(
            (d) => d.name.toUpperCase() === name.toUpperCase(),
          ),
      );
      if (!isTaken) recorded.get(manifest.name)!.delete(name);
    }
  }
  const named = renameClashingDeclarations(archives, recorded, () => true);
  const outdated = outdatedReferences(named.archives);
  if (outdated.length === 0) return named;
  const updated = applyRenamings(named.archives, outdated);
  return {
    archives: updated.archives,
    errors: [...named.errors, ...updated.errors],
  };
}

/**
 * The declared names that a dependency on the chunk `name` of `library` can
 * mean, upper-cased: `X` itself, `X__NS`, or `X__L` of a runtime name.
 */
function declaredNamesOfDependency(name: string, library: string): string[] {
  const upper = name.toUpperCase();
  return [
    upper,
    declaredBeside(upper, library),
    upper.replace(/__L_*$/, ""),
  ].filter((n, i, all) => n !== "" && all.indexOf(n) === i);
}

/** The declarations a chunk of another archive depends on under a name their archive does not emit them under. */
function outdatedReferences(archives: readonly StlibArchive[]): Renaming[] {
  const byName = new Map(archives.map((a) => [a.manifest.name, a]));
  const chunksOf = new Map(
    archives.map((a) => [
      a.manifest.name,
      new Map((a.chunks ?? []).map((c) => [c.name.toUpperCase(), c])),
    ]),
  );
  const found = new Map<string, Renaming>();
  for (const { manifest, chunks } of archives) {
    for (const { deps } of chunks ?? []) {
      for (const dep of deps) {
        const upper = dep.name.toUpperCase();
        const key = `${dep.library}:${upper}`;
        const owner = byName.get(dep.library);
        const emittedChunks = chunksOf.get(dep.library);
        if (
          owner === undefined ||
          emittedChunks === undefined ||
          dep.library === manifest.name ||
          emittedChunks.has(upper) ||
          found.has(key)
        ) {
          continue;
        }
        for (const declared of declaredNamesOfDependency(upper, dep.library)) {
          const entry = clashEntry(owner, declared);
          if (entry === undefined) continue;
          const newCpp = emittedName(owner, declared);
          const target =
            emittedChunks.get(newCpp) ?? emittedChunks.get(declared);
          if (target === undefined) continue;
          const isGlobal = target.kind === "inlineGlobal";
          // A global's chunk has its declared name beside the runtime's too
          const plain =
            isGlobal && RUNTIME_NAMESPACE_NAMES.has(declared)
              ? `${declared}_`
              : declared;
          const cpp = upper === declared ? plain : upper;
          found.set(key, {
            emittedAlready: true,
            library: dep.library,
            declared,
            name: declared,
            isGlobal,
            chunk: upper,
            newChunk: target.name.toUpperCase(),
            cpp,
            newCpp: entry.cppName === undefined ? plain : newCpp,
            kind: target.kind,
            // As the dependent was compiled with it
            header: target.header.replace(
              new RegExp(`(?<=\\b|IEC_)${newCpp}(?=\\b|_)`, "gi"),
              cpp,
            ),
          });
          break;
        }
      }
    }
  }
  return [...found.values()];
}

/** The upper-case type names `manifest`'s declarations use, an inline ARRAY's element included. */
function namedTypes(manifest: LibraryManifest): Set<string> {
  const names = new Set<string>();
  const walk = (value: unknown, key: string | undefined): void => {
    if (typeof value === "string") {
      if (key === undefined || !TYPE_KEYS.has(key)) return;
      const element = /^(?:__INLINE_ARRAY_|__VLA_\d+D_)(.+)$/i.exec(value)?.[1];
      names.add((element ?? value).toUpperCase());
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item, key);
    } else if (value !== null && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) walk(v, k);
    }
  };
  walk(manifest, undefined);
  return names;
}

/** The declarations of `archives` that `dependents` name `X__NS`, in a chunk's dependency or a manifest, while the archive emits `X`. */
export function recordedCppRenames(
  dependents: ReadonlyArray<Pick<StlibArchive, "chunks" | "manifest">>,
  archives: readonly StlibArchive[],
): ClashRenames {
  const renames: ClashRenames = new Map();
  const emits = (owner: StlibArchive, name: string): boolean =>
    (owner.chunks ?? []).some((c) => c.name.toUpperCase() === name);
  const byName = new Map(archives.map((a) => [a.manifest.name, a]));
  for (const { chunks } of dependents) {
    for (const chunk of chunks ?? []) {
      for (const dep of chunk.deps) {
        const owner = byName.get(dep.library);
        if (owner === undefined) continue;
        const upper = declaredBeside(dep.name, dep.library).toUpperCase();
        if (emits(owner, dep.name.toUpperCase()) || !emits(owner, upper)) {
          continue;
        }
        addClashRename(renames, dep.library, upper);
      }
    }
  }
  const named = new Set(
    dependents.flatMap(({ manifest }) =>
      [...namedTypes(manifest)].filter((name) => name.includes("__")),
    ),
  );
  if (named.size === 0) return renames;
  const declared = new Set(
    [...dependents, ...archives].flatMap(({ manifest }) =>
      nonGlobals(manifest).flatMap((d) =>
        [d.name, d.cppName ?? d.name].map((name) => name.toUpperCase()),
      ),
    ),
  );
  for (const owner of archives) {
    const library = owner.manifest.name;
    for (const name of named) {
      if (declared.has(name)) continue;
      const upper = declaredBeside(name, library).toUpperCase();
      if (upper !== name && declaresType(owner, upper) && emits(owner, upper)) {
        addClashRename(renames, library, upper);
      }
    }
  }
  return renames;
}

/** Whether `archive` declares a TYPE, FUNCTION_BLOCK or INTERFACE `upper`. */
function declaresType({ manifest: m }: StlibArchive, upper: string): boolean {
  return [...m.types, ...m.functionBlocks, ...(m.interfaces ?? [])].some(
    (d) => d.name.toUpperCase() === upper,
  );
}

/** `diagnostics` with each renamed library declaration shown as `NS.X`. */
export function respellClashRenames(
  diagnostics: CompileError[],
  renames: ReadonlyMap<string, ReadonlySet<string>>,
  archives: readonly StlibArchive[],
): void {
  if (diagnostics.length === 0) return;
  // Read from the sources only for a name a message holds
  const shown = new Map<string, () => string>();
  for (const [lib, names] of renames) {
    const archive = archives.find((a) => a.manifest.name === lib);
    if (archive === undefined) continue;
    for (const upper of names) {
      shown.set(
        clashRenamedName(upper, lib),
        () => {
          // The runtime's is known by the vendor's library
          const vendor = isRuntimeLibrary(archive)
            ? archive.manifest.standsFor?.[0]
            : undefined;
          return `${vendor ?? libraryStNamespace(archive)}.${declaredSpelling(archive, upper)}`;
        },
      );
    }
  }
  // Of one group compile, two libraries' declarations of a name are recorded so
  for (const archive of archives) {
    const lib = archive.manifest.name;
    for (const { name, cppName } of allDeclarations(archive.manifest)) {
      // `CONCAT__L`: beside a name of the runtime, shown as declared
      if (cppName !== undefined && isBesideRuntime(cppName, name)) {
        shown.set(cppName, () => declaredSpelling(archive, name.toUpperCase()));
        continue;
      }
      const renamed = clashRenamedName(name, lib);
      if (cppName !== renamed || shown.has(renamed)) continue;
      shown.set(
        renamed,
        () =>
          `${libraryStNamespace(archive)}.${declaredSpelling(archive, name.toUpperCase())}`,
      );
    }
  }
  if (shown.size === 0) return;
  // A message about the C++ name itself keeps it
  const re = new RegExp(
    `(?<!C\\+\\+ name )\\b(${[...shown.keys()].join("|")})\\b(?!' is the name the compiler)`,
    "g",
  );
  for (const d of diagnostics) {
    d.message = d.message.replace(re, (m) => shown.get(m)?.() ?? m);
  }
}
