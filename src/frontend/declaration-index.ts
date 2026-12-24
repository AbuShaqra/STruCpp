// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Declarations of a unit by name, for lookups repeated per expression. */

import type {
  FunctionBlockDeclaration,
  InterfaceDeclaration,
  TypeDeclaration,
} from "./ast.js";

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

/** Call after renaming a declaration (a POU, METHOD, INTERFACE or TYPE) in place. */
export function declarationsRenamed(): void {
  renames++;
}

/** Changes with each {@link declarationsRenamed}, for indexes kept elsewhere. */
export function declarationRenames(): number {
  return renames;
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

const groups = new WeakMap<
  readonly Named[],
  {
    renames: number;
    length: number;
    byName: ReadonlyMap<string, readonly Named[]>;
  }
>();

/** Every declaration of `list` named `upper` (upper-cased), in order. */
export function declarationsNamed<T extends Named>(
  list: readonly T[],
  upper: string,
): readonly T[] {
  let group = groups.get(list);
  if (
    group === undefined ||
    group.renames !== renames ||
    group.length !== list.length
  ) {
    const byName = new Map<string, T[]>();
    for (const declaration of list) {
      const name = declaration.name.toUpperCase();
      const same = byName.get(name);
      if (same === undefined) byName.set(name, [declaration]);
      else same.push(declaration);
    }
    group = { renames, length: list.length, byName };
    groups.set(list, group);
  }
  return (group.byName.get(upper) ?? []) as readonly T[];
}

/** The first declaration of `list` named `upper` (upper-cased). */
export function declarationNamed<T extends Named>(
  list: readonly T[] | undefined,
  upper: string | undefined,
): T | undefined {
  return list === undefined || upper === undefined
    ? undefined
    : declarationsByName(list).get(upper);
}

const interfaceIndexes = new WeakMap<
  readonly InterfaceDeclaration[],
  {
    renames: number;
    length: number;
    byName: ReadonlyMap<string, InterfaceDeclaration>;
  }
>();

/** The first INTERFACE of `list` with the name or alias `upper` (upper-cased). */
export function interfaceNamed(
  list: readonly InterfaceDeclaration[],
  upper: string,
): InterfaceDeclaration | undefined {
  let index = interfaceIndexes.get(list);
  if (
    index === undefined ||
    index.renames !== renames ||
    index.length !== list.length
  ) {
    const byName = new Map<string, InterfaceDeclaration>();
    for (const declaration of list) {
      for (const name of [declaration.name, ...(declaration.aliases ?? [])]) {
        const key = name.toUpperCase();
        if (!byName.has(key)) byName.set(key, declaration);
      }
    }
    index = { renames, length: list.length, byName };
    interfaceIndexes.set(list, index);
  }
  return index.byName.get(upper);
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
