// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What an archive declares, as text that is equal for the same declaration
 * whatever it was compiled together with: C++ names, positions and
 * documentation are left out, names are as declared and in upper case.
 */
import { clashRenamedName, declaredBeside } from "./clash-renames.js";
import type {
  LibraryFBEntry,
  LibraryFunctionEntry,
  LibraryGlobalEntry,
  LibraryInterfaceEntry,
  LibraryTypeEntry,
  StlibArchive,
} from "./library-manifest.js";

/** Upper-cased C++ name → upper-cased declared name, of what has a C++ name of its own. */
export type DeclaredNames = ReadonlyMap<string, string>;

const NAMES = new WeakMap<StlibArchive, DeclaredNames>();

/** The {@link DeclaredNames} `archive` uses: its declarations' and those its chunks depend on. */
export function declaredNamesOf(archive: StlibArchive): DeclaredNames {
  const known = NAMES.get(archive);
  if (known !== undefined) return known;
  const names = new Map<string, string>();
  const add = (cpp: string | undefined, name: string): void => {
    if (cpp !== undefined && cpp.toUpperCase() !== name.toUpperCase()) {
      names.set(cpp.toUpperCase(), name.toUpperCase());
    }
  };
  for (const chunk of archive.chunks ?? []) {
    for (const { library, name } of chunk.deps) {
      const declared = declaredBeside(name, library);
      add(name, declared);
      // As a manifest names it where it is emitted under its own name
      add(clashRenamedName(declared, library), declared);
    }
  }
  const m = archive.manifest;
  for (const d of [
    ...m.types,
    ...m.functionBlocks,
    ...m.functions,
    ...(m.interfaces ?? []),
    ...(m.globals ?? []),
  ]) {
    add(d.cppName, d.name);
  }
  NAMES.set(archive, names);
  return names;
}

const PATTERNS = new WeakMap<DeclaredNames, RegExp>();

/**
 * `text` with each name of `names` as declared, one held in another name too
 * (`IEC_X`, `X_MIN`, `__INLINE_ARRAY_X`), and each of `members` too.
 */
export function withDeclaredNames(
  text: string,
  names: DeclaredNames,
  members: DeclaredNames = new Map(),
): string {
  if (names.size === 0 && members.size === 0) return text;
  let held = PATTERNS.get(names);
  if (held === undefined && names.size > 0) {
    const longest = [...names.keys()].sort((a, b) => b.length - a.length);
    held = new RegExp(longest.join("|"), "gi");
    PATTERNS.set(names, held);
  }
  const pattern = held;
  return text.replace(
    /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_]\w*/g,
    (token) => {
      if (/^["']/.test(token)) return token;
      const member = members.get(token.toUpperCase());
      if (member !== undefined) return member;
      return pattern === undefined
        ? token
        : token.replace(pattern, (cpp) => names.get(cpp.toUpperCase()) ?? cpp);
    },
  );
}

/** A declaration of a manifest with its kind. */
export type ManifestDeclaration =
  | { kind: "function"; entry: LibraryFunctionEntry }
  | { kind: "functionBlock"; entry: LibraryFBEntry }
  | { kind: "type"; entry: LibraryTypeEntry }
  | { kind: "interface"; entry: LibraryInterfaceEntry }
  | { kind: "global"; entry: LibraryGlobalEntry };

/**
 * Manifest keys that declare something. One not listed, as a later compiler
 * may add, does not change the text, so that a rebuild with it is no change.
 */
const DECLARING_KEYS: ReadonlySet<string> = new Set([
  "name",
  "kind",
  "type",
  "direction",
  "returnType",
  "returnReferenceKind",
  "returnReferenceChain",
  "returnArray",
  "elementTypeName",
  "elementReferenceChain",
  "referenceKind",
  "referenceChain",
  "referenceArray",
  "referenceShape",
  "arrayDimensions",
  "arrayShape",
  "start",
  "end",
  "baseType",
  "pointerTarget",
  "refTarget",
  "referenceTarget",
  "anyInput",
  "bit",
  "strict",
  "initialValue",
  "defaultMember",
  "defaultValue",
  "subrangeLow",
  "subrangeHigh",
  "extends",
  "implements",
  "fields",
  "parameters",
  "constant",
  "access",
  "readOnly",
  "static",
  "visibility",
  "isFinal",
  "isAbstract",
  "get",
  "set",
]);

/** Keys that count only where a constant expression read the declaration. */
const VALUE_KEYS: ReadonlySet<string> = new Set([
  "value",
  "constantValue",
  "maxLength",
  "elementMaxLength",
  "returnMaxLength",
]);

/** `value` with every string in it by `spell`. */
function spelled(value: unknown, spell: (text: string) => string): unknown {
  if (typeof value === "string") return spell(value);
  if (Array.isArray(value)) return value.map((v) => spelled(v, spell));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, spelled(v, spell)]),
  );
}

/** `value` as canonical JSON: the declaring keys, sorted, its names by `spell`. */
function canonical(
  value: unknown,
  values: boolean,
  spell: (text: string) => string,
): unknown {
  if (typeof value === "string") return spell(value);
  if (Array.isArray(value)) {
    return value.map((v) => canonical(v, values, spell));
  }
  if (typeof value !== "object" || value === null) return value;
  const inout = "direction" in value && value.direction === "inout";
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, v]) =>
          v !== undefined &&
          (DECLARING_KEYS.has(key) ||
            (VALUE_KEYS.has(key) &&
              (values || (inout && key.endsWith("axLength"))))),
      )
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, v]) => {
        if (key === "constantValue") return [key, spelled(v, spell)];
        // The value a function made for the default gives is read when it runs
        if (
          (key === "initialValue" || key === "defaultValue") &&
          typeof v === "string" &&
          /^__DEF_/i.test(v)
        ) {
          return [key, "()"];
        }
        return [key, canonical(v, values, spell)];
      }),
  );
}

/** Whether `name` is one the compiler made: a TYPE written in place, an input default's FUNCTION. */
export function isMadeName(name: string): boolean {
  return /^__(?!INLINE_ARRAY_|VLA_)/i.test(name);
}

/** The TYPE of `archive` the compiler named `upper`. */
function madeType(
  archive: StlibArchive,
  upper: string,
): LibraryTypeEntry | undefined {
  return archive.manifest.types.find((t) => t.name.toUpperCase() === upper);
}

/** The parts of a declaration a use of it was compiled with, so that later additions beside them are none of its. */
export interface DigestedParts {
  /** The first inputs and outputs of a block, by number. */
  inputs?: number;
  outputs?: number;
  /** Its METHODs and PROPERTYs, a STRUCT's fields or an enumeration's values. */
  members?: readonly string[];
}

/** All the parts `declared` has now. */
export function partsOf(declared: ManifestDeclaration): DigestedParts {
  const names = (list: ReadonlyArray<{ name: string }> | undefined): string[] =>
    (list ?? []).map((m) => m.name.toUpperCase());
  if (declared.kind === "functionBlock") {
    const fb = declared.entry;
    const visible = [...(fb.methods ?? []), ...(fb.properties ?? [])].filter(
      (m) => m.visibility !== "PRIVATE",
    );
    return {
      inputs: fb.inputs.length,
      outputs: fb.outputs.length,
      members: names(visible),
    };
  }
  if (declared.kind === "type") {
    const { fields, members } = declared.entry;
    if (fields !== undefined || members !== undefined) {
      return { members: names(fields ?? members) };
    }
  }
  return {};
}

/**
 * The text of `declared` of `archive`, reduced to `parts`; with `values` what
 * a constant expression reads of it too: values, order and lengths.
 */
export function declarationText(
  archive: StlibArchive,
  declared: ManifestDeclaration,
  values: boolean,
  parts: DigestedParts = partsOf(declared),
): string {
  const names = declaredNamesOf(archive);
  const spell = (text: string): string =>
    withDeclaredNames(text, names).replace(
      /"(?:\\.|[^"\\])*"|'(?:\$.|[^'$])*'|[A-Za-z_]\w*/g,
      (token) => {
        if (/^["']/.test(token)) return token;
        const upper = token.toUpperCase();
        const written = isMadeName(upper) && madeType(archive, upper);
        // A TYPE written in place: its name is made of where it is, too
        return written && written !== declared.entry
          ? `(${declarationText(archive, { kind: "type", entry: written }, values)})`
          : upper;
      },
    );
  const text = (value: unknown): string =>
    JSON.stringify(canonical(value, values, spell)).replace(
      isMadeName(declared.entry.name) ? /"name":"__\w*"/ : /$^/,
      "",
    );
  /** The entries named in `parts`, `-` for one no longer there. */
  const kept = (
    list: ReadonlyArray<{ name: string }> | undefined,
    each: (entry: { name: string }, at: number) => unknown = (e) => e,
  ): unknown[] => {
    const at = new Map(
      (list ?? []).map((e, i) => [e.name.toUpperCase(), each(e, i)]),
    );
    return (parts.members ?? []).map((name) => at.get(name) ?? `-${name}`);
  };
  const { kind, entry } = declared;
  if (kind === "functionBlock") {
    const { inputs, outputs, inouts, methods, properties } = entry;
    return `${kind} ${text({
      name: entry.name,
      ...(entry.extends !== undefined ? { extends: entry.extends } : {}),
      ...(entry.implements !== undefined
        ? { implements: entry.implements }
        : {}),
      ...(entry.isFinal ? { isFinal: true } : {}),
      ...(entry.isAbstract ? { isAbstract: true } : {}),
      parameters: [
        // A derived block computes the edge of an inherited input itself
        inputs.slice(0, parts.inputs).map((v) => {
          const edge = entry.edgeInputs?.[v.name.toUpperCase()];
          return edge === undefined ? v : { ...v, kind: edge };
        }),
        outputs.slice(0, parts.outputs),
        inouts.map((v) => ({ ...v, direction: "inout" })),
        kept([...(methods ?? []), ...(properties ?? [])]),
      ],
    })}`;
  }
  if (kind === "interface") {
    return `${kind} ${text({
      name: entry.name,
      ...(entry.extends !== undefined ? { extends: entry.extends } : {}),
      parameters: [entry.methods, entry.properties ?? []],
    })}`;
  }
  if (kind === "type" && !values) {
    if (entry.fields !== undefined) {
      return `${kind} ${text({ ...entry, fields: kept(entry.fields) })}`;
    }
    if (entry.members !== undefined) {
      return `${kind} ${text({ ...entry, fields: kept(entry.members, (m) => m.name) })}`;
    }
  }
  if (kind === "type" && entry.members !== undefined) {
    return `${kind} ${text({ ...entry, fields: entry.members })}`;
  }
  return `${kind} ${text(entry)}`;
}

/** A short digest of `text`: two 32-bit multiplicative hashes, in hexadecimal. */
export function digestOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, "0");
  return `${hex(b)}${hex(a)}`;
}
