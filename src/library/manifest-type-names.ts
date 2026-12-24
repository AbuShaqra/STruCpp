// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The names a manifest gives the types of the libraries it was built with:
 * the declared ones, which a program and a third library compare, not those
 * the types have in C++ (`Max`, not `MAX__L`).
 */
import type { CompilationUnit } from "../frontend/ast.js";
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
 * Upper-case C++ name → declared name of each type of `dependencies` with a
 * C++ name of its own. One whose declared name `ast` or a second dependency
 * declares too keeps its C++ name, which alone tells it apart.
 */
function declaredTypeNames(
  dependencies: readonly StlibArchive[],
  ast: CompilationUnit,
): Map<string, string> {
  const entries = dependencies.flatMap(({ manifest }) => [
    ...manifest.types,
    ...manifest.functionBlocks,
    ...(manifest.interfaces ?? []),
  ]);
  const owners = new Map<string, number>();
  for (const { name } of entries) {
    const upper = name.toUpperCase();
    owners.set(upper, (owners.get(upper) ?? 0) + 1);
  }
  const own = new Set(
    [
      ...ast.types,
      ...ast.functionBlocks,
      ...ast.interfaces.filter((i) => i.library === undefined),
    ].map((d) => d.name.toUpperCase()),
  );
  const names = new Map<string, string>();
  for (const { name, cppName } of entries) {
    const upper = name.toUpperCase();
    if (
      cppName !== undefined &&
      cppName.toUpperCase() !== upper &&
      owners.get(upper) === 1 &&
      !own.has(upper)
    ) {
      names.set(cppName.toUpperCase(), name);
    }
  }
  return names;
}

/** Give the types of `dependencies` that `manifest` names their declared names. */
export function nameDependencyTypes(
  manifest: LibraryManifest,
  dependencies: readonly StlibArchive[],
  ast: CompilationUnit,
): void {
  const names = declaredTypeNames(dependencies, ast);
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
