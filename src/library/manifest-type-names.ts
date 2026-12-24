// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The names a manifest gives the types of the libraries it was built with:
 * the declared ones, which a program and a third library compare, not those
 * the types have in C++ (`Max`, not `MAX__L`).
 */
import type { CompilationUnit } from "../frontend/ast.js";
import { clashRenamedName } from "./clash-renames.js";
import type { LibraryManifest, StlibArchive } from "./library-manifest.js";

/** The manifest fields that hold the name of a type. */
const TYPE_NAME_FIELDS: ReadonlySet<string> = new Set([
  "type",
  "returnType",
  "elementTypeName",
  "baseType",
  "pointerTarget",
  "refTarget",
  "referenceTarget",
]);

/** A synthesised type name that embeds an element type: an inline or open array. */
const EMBEDDED_NAME = /^(__INLINE_ARRAY_|__VLA_\d+D_)(.+)$/i;

/**
 * Upper-case name in `ast` → name in the manifest of each type of
 * `dependencies`: its declared one, or its C++ name of its own. A type whose
 * declared name the library or a second dependency declares too is `X__NS`,
 * which alone tells it apart, also where the dependency emits it as `X`.
 */
function dependencyTypeNames(
  manifest: LibraryManifest,
  dependencies: readonly StlibArchive[],
  ast: CompilationUnit,
): Map<string, string> {
  const entries = dependencies.flatMap(({ manifest: m }) =>
    [...m.types, ...m.functionBlocks, ...(m.interfaces ?? [])].map((e) => ({
      ...e,
      upper: e.name.toUpperCase(),
      library: m.name,
      isCopy: (e as { reexportedFrom?: string }).reexportedFrom !== undefined,
      isBuiltin: m.isBuiltin === true,
    })),
  );
  const owners = new Map<string, number>();
  /** The declarations of a name that no other library's replaces. */
  const declarers = new Map<string, number>();
  for (const { upper, isBuiltin, isCopy } of entries) {
    owners.set(upper, (owners.get(upper) ?? 0) + 1);
    if (isBuiltin || isCopy) continue;
    declarers.set(upper, (declarers.get(upper) ?? 0) + 1);
  }
  // What a name of the tree is, unless renamed there, and what the manifest declares
  const own = new Set(
    [
      ...ast.types,
      ...ast.functionBlocks,
      ...ast.interfaces.filter((i) => i.library === undefined),
    ].map((d) => d.name.toUpperCase()),
  );
  const declared = new Set(
    [
      ...manifest.types,
      ...manifest.functionBlocks,
      ...(manifest.interfaces ?? []),
    ].map((d) => d.name.toUpperCase()),
  );
  const names = new Map<string, string>();
  for (const { name, upper, cppName, library, isBuiltin, isCopy } of entries) {
    const emitted = cppName?.toUpperCase() ?? upper;
    if (own.has(emitted) || names.has(emitted)) continue;
    const shared = declared.has(upper) || own.has(upper);
    if (owners.get(upper) === 1 && !shared) {
      names.set(emitted, emitted === upper ? emitted : name);
    } else if (
      emitted === upper &&
      !isBuiltin &&
      !isCopy &&
      (shared || (declarers.get(upper) ?? 0) > 1)
    ) {
      names.set(emitted, clashRenamedName(upper, library));
    } else {
      names.set(emitted, emitted);
    }
  }
  for (const [emitted, name] of names) {
    if (emitted === name) names.delete(emitted);
  }
  return names;
}

/** Give the types of `dependencies` that `manifest` names the names it knows them by. */
export function nameDependencyTypes(
  manifest: LibraryManifest,
  dependencies: readonly StlibArchive[],
  ast: CompilationUnit,
): void {
  const names = dependencyTypeNames(manifest, dependencies, ast);
  if (names.size === 0) return;
  const declared = (name: string): string => {
    const [, prefix = "", element = name] = EMBEDDED_NAME.exec(name) ?? [];
    const known = names.get(element.toUpperCase());
    return known === undefined ? name : `${prefix}${known}`;
  };
  const visit = (node: object): void => {
    for (const [key, value] of Object.entries(node) as Array<
      [string, unknown]
    >) {
      if (key === "constantValue") continue;
      if (typeof value === "string") {
        if (TYPE_NAME_FIELDS.has(key)) Reflect.set(node, key, declared(value));
      } else if (typeof value === "object" && value !== null) visit(value);
    }
  };
  for (const entries of [
    manifest.functions,
    manifest.functionBlocks,
    manifest.types,
    manifest.globals ?? [],
    manifest.interfaces ?? [],
  ]) {
    visit(entries);
  }
}
