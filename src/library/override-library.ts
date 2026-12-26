// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A declaration in a library the user loads replaces a bundled library's
 * declaration of the same name: a FUNCTION, FUNCTION_BLOCK, TYPE, INTERFACE
 * or global. The bundled declaration is dropped from the manifest (it is
 * neither type-checked against nor emitted) and its chunk from the archive.
 *
 * Every chunk that depended on the bundled declaration (in a bundled library
 * or another) is bound to the user's declaration when that one is
 * interface-compatible (see {@link overrideMismatch}). Otherwise the
 * dependency is left pointing at the dropped chunk and recorded in `blocked`:
 * a program that needs such a chunk is refused, and a test build, which
 * emits every chunk, leaves it out.
 *
 * Two user libraries declaring one name, or a user library and the
 * program's own sources, are not overrides: those keep their own rules.
 * The std-functions library (no chunks) is not overridden either.
 */
import { declaredBeside } from "./clash-renames.js";
import {
  STD_FUNCTIONS_LIBRARY,
  type LibraryChunk,
  type LibraryChunkDep,
  type LibraryFBEntry,
  type LibraryFunctionEntry,
  type LibraryGlobalEntry,
  type LibraryInterfaceEntry,
  type LibraryManifest,
  type LibraryMethodEntry,
  type LibraryPropertyEntry,
  type LibraryTypeEntry,
  type LibraryVarType,
  type StlibArchive,
} from "./library-manifest.js";

/** A bundled declaration a user library's declaration replaces. */
export interface LibraryOverride {
  /** The name as the user library declares it. */
  name: string;
  /** The user library. */
  library: string;
  /** The bundled library whose declaration is dropped. */
  bundled: string;
}

/** Why the user's declaration cannot stand in for the bundled one. */
export interface OverrideMismatch extends LibraryOverride {
  /** What differs, e.g. "output 'Q' is missing". */
  reason: string;
}

/** The archives with the overrides applied. */
export interface LibraryOverrides {
  archives: StlibArchive[];
  overrides: LibraryOverride[];
  /**
   * `<bundled library>:<dropped chunk>` of each override whose user
   * declaration is not compatible, while chunks still depend on it.
   */
  blocked: Map<string, OverrideMismatch>;
}

export type DeclKind =
  | "function"
  | "functionBlock"
  | "type"
  | "interface"
  | "global";

/** One global-level declaration of a manifest. */
export interface Decl {
  kind: DeclKind;
  name: string;
  cppName?: string;
  entry:
    | LibraryFunctionEntry
    | LibraryFBEntry
    | LibraryTypeEntry
    | LibraryInterfaceEntry
    | LibraryGlobalEntry;
}

/** Every global-level declaration of a manifest. */
function declarationsOf(m: LibraryManifest): Decl[] {
  const decls: Decl[] = [];
  const add = (kind: DeclKind, entries: readonly Decl["entry"][]): void => {
    for (const entry of entries) {
      decls.push({
        kind,
        name: entry.name,
        ...(entry.cppName !== undefined ? { cppName: entry.cppName } : {}),
        entry,
      });
    }
  };
  add("function", m.functions);
  add("functionBlock", m.functionBlocks);
  add("type", m.types);
  add("interface", m.interfaces ?? []);
  add("global", m.globals ?? []);
  return decls;
}

/** The archive's chunk holding `decl`, if any. */
function chunkOf(archive: StlibArchive, decl: Decl): LibraryChunk | undefined {
  const upper = (decl.cppName ?? decl.name).toUpperCase();
  return (archive.chunks ?? []).find((c) => c.name.toUpperCase() === upper);
}

const KIND_WORDS: Record<DeclKind, string> = {
  function: "a FUNCTION",
  functionBlock: "a FUNCTION_BLOCK",
  type: "a TYPE",
  interface: "an INTERFACE",
  global: "a global variable",
};

/** A variable's type as written, for a message. */
function typeText(v: LibraryVarType | { type: string }): string {
  const t = v as LibraryVarType;
  if (t.arrayDimensions !== undefined) {
    const dims = t.arrayDimensions.map((d) => `${d.start}..${d.end}`);
    return `ARRAY[${dims.join(", ")}] OF ${t.elementTypeName ?? t.type}`;
  }
  const refs = t.referenceChain ?? (t.referenceKind ? [t.referenceKind] : []);
  const prefix = refs
    .map((r) =>
      r === "pointer_to"
        ? "POINTER TO "
        : r === "ref_to"
          ? "REF_TO "
          : "REFERENCE TO ",
    )
    .join("");
  const len = t.maxLength !== undefined ? `(${String(t.maxLength)})` : "";
  return `${prefix}${t.type}${len}`;
}

/** True when two recorded variable types are the same. */
function sameType(
  a: LibraryVarType | { type: string },
  b: LibraryVarType | { type: string },
): boolean {
  const norm = (v: LibraryVarType | { type: string }): string => {
    const t = v as LibraryVarType;
    return JSON.stringify([
      t.type.toUpperCase(),
      t.referenceChain ?? (t.referenceKind ? [t.referenceKind] : []),
      t.arrayDimensions ?? null,
      t.elementTypeName?.toUpperCase() ?? null,
      t.elementReferenceChain ?? null,
      t.maxLength !== undefined ? String(t.maxLength).toUpperCase() : null,
      t.elementMaxLength !== undefined
        ? String(t.elementMaxLength).toUpperCase()
        : null,
    ]);
  };
  return norm(a) === norm(b);
}

const findNamed = <T extends { name: string }>(
  list: readonly T[] | undefined,
  name: string,
): T | undefined =>
  (list ?? []).find((x) => x.name.toUpperCase() === name.toUpperCase());

/** The first difference between two variable lists, or undefined. */
function varsMismatch(
  label: string,
  replaced: readonly LibraryVarType[] | undefined,
  user: readonly LibraryVarType[] | undefined,
): string | undefined {
  for (const v of replaced ?? []) {
    if (v.access === "PRIVATE") continue;
    const u = findNamed(user, v.name);
    if (u === undefined) return `${label} '${v.name}' is missing`;
    if (!sameType(v, u)) {
      return `${label} '${v.name}' is ${typeText(u)}, not ${typeText(v)}`;
    }
  }
  return undefined;
}

/** The first difference between two parameter lists, in order. */
function paramsMismatch(
  owner: string,
  replaced: ReadonlyArray<{ name: string; type: string; direction: string }>,
  user: ReadonlyArray<{ name: string; type: string; direction: string }>,
): string | undefined {
  for (let i = 0; i < replaced.length; i++) {
    const p = replaced[i]!;
    const u = user[i];
    if (u === undefined || u.name.toUpperCase() !== p.name.toUpperCase()) {
      return `${owner}parameter ${i + 1} is not '${p.name}'`;
    }
    if (u.direction !== p.direction) {
      return `${owner}parameter '${p.name}' is not an ${p.direction}`;
    }
    if (!sameType(p, u)) {
      return `${owner}parameter '${p.name}' is ${typeText(u)}, not ${typeText(p)}`;
    }
  }
  if (user.length > replaced.length) {
    return `${owner}it has more parameters (${user.length}, not ${replaced.length})`;
  }
  return undefined;
}

/** The first difference between two method lists. */
function methodsMismatch(
  replaced: readonly LibraryMethodEntry[] | undefined,
  user: readonly LibraryMethodEntry[] | undefined,
): string | undefined {
  for (const m of replaced ?? []) {
    if (m.visibility === "PRIVATE") continue;
    const u = findNamed(user, m.name);
    if (u === undefined) return `METHOD '${m.name}' is missing`;
    const r = m.returnType;
    if (
      (r === undefined) !== (u.returnType === undefined) ||
      (r !== undefined && !sameType(r, u.returnType!))
    ) {
      return `METHOD '${m.name}' returns another type`;
    }
    const p = paramsMismatch(
      `METHOD '${m.name}': `,
      m.parameters,
      u.parameters,
    );
    if (p !== undefined) return p;
  }
  return undefined;
}

/** The first difference between two property lists. */
function propertiesMismatch(
  replaced: readonly LibraryPropertyEntry[] | undefined,
  user: readonly LibraryPropertyEntry[] | undefined,
): string | undefined {
  for (const p of replaced ?? []) {
    if (p.visibility === "PRIVATE") continue;
    const u = findNamed(user, p.name);
    if (u === undefined) return `PROPERTY '${p.name}' is missing`;
    if (!sameType(p.type, u.type)) {
      return `PROPERTY '${p.name}' is ${typeText(u.type)}, not ${typeText(p.type)}`;
    }
    if ((p.get && !u.get) || (p.set && !u.set)) {
      return `PROPERTY '${p.name}' lacks a ${p.get && !u.get ? "GET" : "SET"}`;
    }
  }
  return undefined;
}

/**
 * Why `user` cannot replace `replaced` for the chunks that depend on it, or
 * undefined when it can. Compatible means the same kind and every member
 * the bundled declaration offers other code present with the same type and
 * direction: a block's inputs, outputs, in-outs, public METHODs and
 * PROPERTYs, base block and interfaces (its other variables too when a
 * dependent block extends it); a FUNCTION's return type and parameters, in
 * order; a STRUCT's fields, in order; an enumeration's values; an alias's
 * definition; an INTERFACE's METHODs and PROPERTYs; a global's type. The
 * user's declaration may have more members, except a FUNCTION or METHOD
 * parameter.
 */
function overrideMismatch(
  replaced: Decl,
  user: Decl,
  extended: boolean,
): string | undefined {
  if (replaced.kind !== user.kind) {
    return `it is ${KIND_WORDS[user.kind]}, not ${KIND_WORDS[replaced.kind]}`;
  }
  switch (replaced.kind) {
    case "functionBlock": {
      const r = replaced.entry as LibraryFBEntry;
      const u = user.entry as LibraryFBEntry;
      const mismatch =
        varsMismatch("input", r.inputs, u.inputs) ??
        varsMismatch("output", r.outputs, u.outputs) ??
        varsMismatch("in-out", r.inouts, u.inouts) ??
        (extended ? varsMismatch("variable", r.locals, u.locals) : undefined) ??
        methodsMismatch(r.methods, u.methods) ??
        propertiesMismatch(r.properties, u.properties);
      if (mismatch !== undefined) return mismatch;
      if (
        r.extends !== undefined &&
        r.extends.toUpperCase() !== u.extends?.toUpperCase()
      ) {
        return `it does not extend '${r.extends}'`;
      }
      for (const i of r.implements ?? []) {
        if (
          !(u.implements ?? []).some((x) => x.toUpperCase() === i.toUpperCase())
        ) {
          return `it does not implement '${i}'`;
        }
      }
      return undefined;
    }
    case "function": {
      const r = replaced.entry as LibraryFunctionEntry;
      const u = user.entry as LibraryFunctionEntry;
      if (
        r.returnType?.toUpperCase() !== u.returnType?.toUpperCase() ||
        r.returnReferenceKind !== u.returnReferenceKind ||
        // An older archive does not record the levels
        (r.returnReferenceChain !== undefined &&
          r.returnReferenceChain.join() !== u.returnReferenceChain?.join())
      ) {
        return `it returns ${u.returnType ?? "nothing"}, not ${r.returnType ?? "nothing"}`;
      }
      return paramsMismatch("", r.parameters, u.parameters);
    }
    case "type": {
      const r = replaced.entry as LibraryTypeEntry;
      const u = user.entry as LibraryTypeEntry;
      if (r.kind !== u.kind)
        return `it is ${u.kind === "alias" ? "an" : "a"} ${u.kind}, not ${r.kind === "alias" ? "an" : "a"} ${r.kind}`;
      if (r.kind === "struct" || r.kind === "union") {
        const rf = r.fields ?? [];
        const uf = u.fields ?? [];
        for (let i = 0; i < rf.length; i++) {
          const f = rf[i]!;
          const g = uf[i];
          if (
            g === undefined ||
            g.name.toUpperCase() !== f.name.toUpperCase()
          ) {
            return `field ${i + 1} is not '${f.name}'`;
          }
          if (!sameType(f, g)) {
            return `field '${f.name}' is ${typeText(g)}, not ${typeText(f)}`;
          }
        }
        if (
          (r.extends ?? "").toUpperCase() !== (u.extends ?? "").toUpperCase()
        ) {
          return `it does not extend '${r.extends ?? ""}'`;
        }
        return undefined;
      }
      if (r.kind === "enum") {
        for (const m of r.members ?? []) {
          const v = findNamed(u.members, m.name);
          if (v === undefined) return `value '${m.name}' is missing`;
          if (m.value !== undefined && v.value !== m.value) {
            return `value '${m.name}' is ${String(v.value)}, not ${m.value}`;
          }
        }
        if (
          (r.baseType ?? "").toUpperCase() !== (u.baseType ?? "").toUpperCase()
        ) {
          return `its base type is ${u.baseType ?? "the default"}, not ${r.baseType ?? "the default"}`;
        }
        return undefined;
      }
      const shape = (t: LibraryTypeEntry): string =>
        JSON.stringify([
          t.baseType?.toUpperCase(),
          t.pointerTarget?.toUpperCase(),
          t.refTarget?.toUpperCase(),
          t.referenceTarget?.toUpperCase(),
          t.arrayDimensions,
          t.arrayShape ?? null,
          t.elementTypeName?.toUpperCase(),
          t.elementMaxLength,
          t.maxLength,
          t.subrangeLow,
          // An older archive does not record it
          r.subrangeHigh !== undefined && u.subrangeHigh !== undefined
            ? t.subrangeHigh
            : undefined,
          t.referenceArray,
        ]);
      return shape(r) === shape(u) ? undefined : "its definition differs";
    }
    case "interface": {
      const r = replaced.entry as LibraryInterfaceEntry;
      const u = user.entry as LibraryInterfaceEntry;
      return (
        methodsMismatch(r.methods, u.methods) ??
        propertiesMismatch(r.properties, u.properties)
      );
    }
    case "global": {
      const r = replaced.entry as LibraryGlobalEntry;
      const u = user.entry as LibraryGlobalEntry;
      return sameType(r, u)
        ? undefined
        : `it is ${typeText(u)}, not ${typeText(r)}`;
    }
  }
}

/** Regex source matching `name` literally. */
const literal = (name: string): string =>
  name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The upper-cased `upper` as `archive`'s sources spell its declaration (a
 * POU, TYPE, INTERFACE or global), else as the manifest has it.
 */
export function librarySpelling(archive: StlibArchive, upper: string): string {
  const decl = declarationsOf(archive.manifest).find(
    (d) => d.name.toUpperCase() === upper,
  );
  return decl === undefined ? upper : declaredSpelling(archive, decl);
}

/**
 * `decl`'s name as the archive's ST sources spell it (manifests keep it
 * upper-cased), else as its manifest records it, else the manifest's name.
 */
function declaredSpelling(archive: StlibArchive, decl: Decl): string {
  const n = literal(decl.name);
  const named = new RegExp(`^[ \\t]*(${n})[ \\t]*(?::|\\()`, "im");
  const section =
    decl.kind === "type"
      ? /\bTYPE\b([\s\S]*?)\bEND_TYPE\b/gi
      : decl.kind === "global"
        ? /\bVAR_GLOBAL\b([\s\S]*?)\bEND_VAR\b/gi
        : undefined;
  const pou = new RegExp(
    `\\b(?:FUNCTION_BLOCK|FUNCTION|INTERFACE)[ \\t]+(?:(?:PUBLIC|INTERNAL|ABSTRACT|FINAL)[ \\t]+)*(${n})\\b`,
    "i",
  );
  for (const src of archive.sources ?? []) {
    if (section === undefined) {
      const m = pou.exec(src.source);
      if (m?.[1] !== undefined) return m[1];
      continue;
    }
    for (const block of src.source.matchAll(section)) {
      const m = named.exec(block[1] ?? "");
      if (m?.[1] !== undefined) return m[1];
    }
  }
  return archive.manifest.spellings?.[decl.name.toUpperCase()] ?? decl.name;
}

/**
 * The name of the declaration emitted as chunk `chunkName` of `archive`, as
 * its sources spell it, or undefined when the manifest has no such entry.
 */
export function declaredChunkName(
  archive: StlibArchive,
  chunkName: string,
): string | undefined {
  const upper = chunkName.toUpperCase();
  const decl = declarationsOf(archive.manifest).find(
    (d) => (d.cppName ?? d.name).toUpperCase() === upper,
  );
  return decl === undefined ? undefined : declaredSpelling(archive, decl);
}

/** The upper-cased names `manifest` declares. */
export function declaredNames(manifest: LibraryManifest): Set<string> {
  return new Set(declarationsOf(manifest).map((d) => d.name.toUpperCase()));
}

/** Which archives' declarations replace those of which others. */
interface ReplacementRule {
  replaces: (archive: StlibArchive) => boolean;
  replaced: (archive: StlibArchive) => boolean;
  /** One that others depend on and the replacing one does not fit stays, listed in `blocked` only. */
  keepMismatched?: boolean;
  /** With it, a FUNCTION that others depend on, or a block they name past the other's, stays though the other fits. */
  keepNamed?: boolean;
}

/**
 * The archives with each bundled declaration that a user library also
 * declares dropped, and the chunks that depended on it bound to the user's.
 * With no such name, the archives are returned as they are.
 */
export function withLibraryOverrides(
  archives: readonly StlibArchive[],
): LibraryOverrides {
  const result = replaceDeclarations(archives, {
    replaces: (a) => !a.manifest.isBuiltin,
    // A bundled library whose declarations a user library can replace
    replaced: (a) =>
      a.manifest.isBuiltin && a.manifest.name !== STD_FUNCTIONS_LIBRARY,
  });
  // A dialect's declaration kept under a name of its own is replaced all the same
  const kept: LibraryOverride[] = [];
  const ofDialect = archives.some((a) => a.manifest.standsFor !== undefined);
  for (const { manifest } of archives) {
    if (!manifest.isBuiltin) continue;
    // Beside a dialect's, the bundled one was replaced by that already
    if (ofDialect && manifest.standsFor === undefined) continue;
    for (const name of declaredNames(manifest)) {
      const declared = declaredBeside(name, manifest.name);
      if (declared === name) continue;
      for (const user of archives) {
        if (user.manifest.isBuiltin) continue;
        const decl = declarationsOf(user.manifest).find(
          (d) => d.name.toUpperCase() === declared,
        );
        if (decl === undefined) continue;
        kept.push({
          name: declaredSpelling(user, decl),
          library: user.manifest.name,
          bundled: manifest.name,
        });
        break;
      }
    }
  }
  // The vendor's own library in place of the bundled one that stands for it
  const stoodFor = new Set(
    archives.flatMap((a) =>
      (a.manifest.standsFor ?? []).map((n) => n.toUpperCase()),
    ),
  );
  return {
    ...result,
    overrides: [...result.overrides, ...kept].filter(
      (o) => !stoodFor.has(o.library.toUpperCase()),
    ),
  };
}

/** The archives with the declarations that `rule` replaces dropped. */
export function replaceDeclarations(
  archives: readonly StlibArchive[],
  rule: ReplacementRule,
): LibraryOverrides {
  const none: LibraryOverrides = {
    archives: [...archives],
    overrides: [],
    blocked: new Map(),
  };
  // The first user library's declaration of each name, as it resolves.
  const userDecls = new Map<string, { archive: StlibArchive; decl: Decl }>();
  for (const archive of archives) {
    if (!rule.replaces(archive)) continue;
    for (const decl of declarationsOf(archive.manifest)) {
      const upper = decl.name.toUpperCase();
      if (!userDecls.has(upper)) userDecls.set(upper, { archive, decl });
    }
  }
  if (userDecls.size === 0) return none;

  const overrides: LibraryOverride[] = [];
  const blocked = new Map<string, OverrideMismatch>();
  /** Bundled library → upper-cased names it loses. */
  const dropped = new Map<string, Set<string>>();
  /** `<library>:<chunk>` → the dependency it is bound to instead. */
  const rebound = new Map<string, LibraryChunkDep | null>();
  /** `<library>:<chunk>` of the dropped chunks. */
  const droppedChunks = new Set<string>();
  const pending: Array<{
    key: string;
    replaced: Decl;
    user: { archive: StlibArchive; decl: Decl };
    override: LibraryOverride;
  }> = [];

  // The upper-cased block names that a block of any library extends.
  const extendedNames = new Set<string>();
  /** `<library>:<chunk>` that a chunk depends on. */
  const usedChunks = new Set<string>();
  for (const archive of archives) {
    for (const fb of archive.manifest.functionBlocks) {
      if (fb.extends !== undefined) {
        extendedNames.add(fb.extends.toUpperCase());
      }
    }
    for (const chunk of archive.chunks ?? []) {
      for (const d of chunk.deps) usedChunks.add(`${d.library}:${d.name}`);
    }
  }

  for (const archive of archives) {
    if (!rule.replaced(archive)) continue;
    const libName = archive.manifest.name;
    for (const decl of declarationsOf(archive.manifest)) {
      const user = userDecls.get(decl.name.toUpperCase());
      if (user === undefined) continue;
      const override: LibraryOverride = {
        name: declaredSpelling(user.archive, user.decl),
        library: user.archive.manifest.name,
        bundled: libName,
      };
      const chunk = chunkOf(archive, decl);
      if (rule.keepMismatched === true && chunk !== undefined) {
        const key = `${libName}:${chunk.name}`;
        const reason =
          rule.keepNamed === true &&
          (decl.kind === "function" ||
            (decl.cppName !== undefined &&
              declaredBeside(decl.cppName, libName) !== decl.cppName))
            ? "its own code names it"
            : overrideMismatch(
                decl,
                user.decl,
                extendedNames.has(decl.name.toUpperCase()),
              );
        if (reason !== undefined && usedChunks.has(key)) {
          blocked.set(key, { ...override, reason });
          continue;
        }
      }
      overrides.push(override);
      let names = dropped.get(libName);
      if (names === undefined) dropped.set(libName, (names = new Set()));
      names.add(decl.name.toUpperCase());
      if (chunk === undefined) continue;
      const key = `${libName}:${chunk.name}`;
      droppedChunks.add(key);
      pending.push({ key, replaced: decl, user, override });
    }
  }
  if (overrides.length === 0) return { ...none, blocked };

  const dependedOn = new Set<string>();
  for (const archive of archives) {
    for (const chunk of archive.chunks ?? []) {
      if (droppedChunks.has(`${archive.manifest.name}:${chunk.name}`)) continue;
      for (const d of chunk.deps) dependedOn.add(`${d.library}:${d.name}`);
    }
  }
  for (const { key, replaced, user, override } of pending) {
    if (!dependedOn.has(key)) continue;
    const reason = overrideMismatch(
      replaced,
      user.decl,
      extendedNames.has(replaced.name.toUpperCase()),
    );
    if (reason !== undefined) {
      blocked.set(key, { ...override, reason });
      continue;
    }
    const target = chunkOf(user.archive, user.decl);
    rebound.set(
      key,
      target === undefined
        ? null
        : { library: user.archive.manifest.name, name: target.name },
    );
  }

  const rewire = (chunk: LibraryChunk): LibraryChunk => {
    if (!chunk.deps.some((d) => rebound.has(`${d.library}:${d.name}`))) {
      return chunk;
    }
    const deps: LibraryChunkDep[] = [];
    for (const d of chunk.deps) {
      const to = rebound.get(`${d.library}:${d.name}`);
      if (to === undefined) deps.push(d);
      else if (to !== null) {
        deps.push({
          ...to,
          ...(d.kind !== undefined ? { kind: d.kind } : {}),
        });
      }
    }
    return { ...chunk, deps };
  };
  const result = archives.map((archive): StlibArchive => {
    const libName = archive.manifest.name;
    const names = dropped.get(libName);
    const chunks = (archive.chunks ?? [])
      .filter((c) => !droppedChunks.has(`${libName}:${c.name}`))
      .map(rewire);
    const chunksChanged =
      chunks.length !== (archive.chunks ?? []).length ||
      chunks.some((c, i) => c !== archive.chunks[i]);
    if (names === undefined && !chunksChanged) return archive;
    if (names === undefined) return { ...archive, chunks };
    const keep = (e: { name: string }): boolean =>
      !names.has(e.name.toUpperCase());
    const m = archive.manifest;
    return {
      ...archive,
      manifest: {
        ...m,
        functions: m.functions.filter(keep),
        functionBlocks: m.functionBlocks.filter(keep),
        types: m.types.filter(keep),
        ...(m.interfaces !== undefined
          ? { interfaces: m.interfaces.filter(keep) }
          : {}),
        ...(m.globals !== undefined ? { globals: m.globals.filter(keep) } : {}),
      },
      chunks,
    };
  });
  return { archives: result, overrides, blocked };
}

/** The warning for one override. */
export function overrideWarning(o: LibraryOverride): string {
  return `'${o.name}' from library '${o.library}' replaces the one in the bundled library '${o.bundled}'`;
}

/** A name that more than one library the user loads declares. */
export interface DuplicateLibraryName {
  /** The name as the first of them spells it. */
  name: string;
  /** The libraries, in load order. */
  libraries: string[];
}

/**
 * The names that more than one non-bundled library declares (a FUNCTION,
 * FUNCTION_BLOCK, TYPE, INTERFACE or global). A bundled library's
 * declarations are left out: a user library replaces those.
 */
export function duplicateLibraryNames(
  archives: readonly StlibArchive[],
): DuplicateLibraryName[] {
  const byName = new Map<
    string,
    { first: { archive: StlibArchive; decl: Decl }; libraries: string[] }
  >();
  for (const archive of archives) {
    if (archive.manifest.isBuiltin) continue;
    const libName = archive.manifest.name;
    for (const decl of declarationsOf(archive.manifest)) {
      const upper = decl.name.toUpperCase();
      const seen = byName.get(upper);
      if (seen === undefined) {
        byName.set(upper, { first: { archive, decl }, libraries: [libName] });
      } else if (!seen.libraries.includes(libName)) {
        seen.libraries.push(libName);
      }
    }
  }
  return [...byName.values()]
    .filter((d) => d.libraries.length > 1)
    .map((d) => ({
      name: declaredSpelling(d.first.archive, d.first.decl),
      libraries: d.libraries,
    }));
}

const DUPLICATE_NAME_ERROR =
  /^'[^']*' is declared by the libraries (.+?): two libraries cannot declare one name /;

/** The libraries a {@link duplicateLibraryNameError} message names, else undefined. */
export function duplicateLibraryNameLibraries(
  message: string,
): string[] | undefined {
  const listed = DUPLICATE_NAME_ERROR.exec(message)?.[1];
  return listed === undefined
    ? undefined
    : [...listed.matchAll(/'([^']*)'/g)].map((m) => m[1]!);
}

/** The error for one {@link DuplicateLibraryName}, the feature library_namespaces off. */
export function duplicateLibraryNameError(d: DuplicateLibraryName): string {
  const libs = d.libraries.map((l) => `'${l}'`);
  const listed =
    libs.length === 2
      ? libs.join(" and ")
      : `${libs.slice(0, -1).join(", ")} and ${libs[libs.length - 1]!}`;
  return (
    `'${d.name}' is declared by the libraries ${listed}: two libraries cannot declare one name ` +
    `unless the feature library_namespaces is on. Rename it in one of them, or load only one`
  );
}
