// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Declarations of a unit by name, for lookups repeated per expression. */

import type { FunctionBlockDeclaration, TypeDeclaration } from "./ast.js";

interface Named {
  name: string;
}

interface NameIndex {
  renames: number;
  length: number;
  byName: ReadonlyMap<string, Named>;
}

const indexes = new WeakMap<readonly Named[], NameIndex>();
let renames = 0;

/** Call after renaming a TYPE or FUNCTION_BLOCK declaration in place. */
export function declarationsRenamed(): void {
  renames++;
}

/** The declarations of `list` by upper-case name; the first of a name wins. */
export function declarationsByName<T extends Named>(
  list: readonly T[],
): ReadonlyMap<string, T> {
  let index = indexes.get(list);
  if (
    index === undefined ||
    index.renames !== renames ||
    index.length !== list.length
  ) {
    const byName = new Map<string, T>();
    for (const declaration of list) {
      const name = declaration.name.toUpperCase();
      if (!byName.has(name)) byName.set(name, declaration);
    }
    index = { renames, length: list.length, byName };
    indexes.set(list, index);
  }
  return index.byName as ReadonlyMap<string, T>;
}

/** The first TYPE of `unit` named `upper` (upper-cased). */
export function typeNamed(
  unit: { readonly types: readonly TypeDeclaration[] } | undefined,
  upper: string | undefined,
): TypeDeclaration | undefined {
  if (unit === undefined || upper === undefined) return undefined;
  return declarationsByName(unit.types).get(upper);
}

/** The first FUNCTION_BLOCK of `unit` named `upper` (upper-cased). */
export function blockNamed(
  unit:
    | { readonly functionBlocks: readonly FunctionBlockDeclaration[] }
    | undefined,
  upper: string | undefined,
): FunctionBlockDeclaration | undefined {
  if (unit === undefined || upper === undefined) return undefined;
  return declarationsByName(unit.functionBlocks).get(upper);
}
