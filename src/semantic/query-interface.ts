// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The TwinCAT query operators (features query_interface and query_pointer):
 * `__QUERYINTERFACE(itfSource, itfDest)` and `__QUERYPOINTER(itfSource, pDest)`.
 * An interface opts in by extending `__SYSTEM.IQueryInterface`; the marker
 * has no methods in the ST source and maps to the runtime's marker class.
 */

import type { CompilationUnit, InterfaceDeclaration } from "../frontend/ast.js";

/** True when `iface` is declared under `name` or as a bare alias of it. */
export function interfaceDeclarationMatches(
  iface: InterfaceDeclaration,
  name: string,
): boolean {
  const upper = name.toUpperCase();
  return (
    iface.name.toUpperCase() === upper ||
    iface.aliases?.some((alias) => alias.toUpperCase() === upper) === true
  );
}

/** The ST base interface that marks an interface as queryable. */
export const QUERY_INTERFACE_BASE = "__SYSTEM.IQUERYINTERFACE";

/** `name` is the `__SYSTEM.IQueryInterface` marker (any case). */
export function isQueryInterfaceBase(name: string): boolean {
  return name.toUpperCase() === QUERY_INTERFACE_BASE;
}

/** The ST spelling of a queryable interface's marker. */
export function queryInterfaceBaseSpelling(name: string): string {
  return isQueryInterfaceBase(name) ? "__SYSTEM.IQueryInterface" : name;
}

/** `iface` extends the marker, directly or through an interface base. */
export function interfaceIsQueryable(
  iface: InterfaceDeclaration,
  ast: CompilationUnit,
  depth = 0,
): boolean {
  if (depth >= 32) return false;
  for (const base of iface.extends ?? []) {
    if (isQueryInterfaceBase(base)) return true;
    const declared = ast.interfaces.find((i) =>
      interfaceDeclarationMatches(i, base),
    );
    if (
      declared !== undefined &&
      interfaceIsQueryable(declared, ast, depth + 1)
    ) {
      return true;
    }
  }
  return false;
}

/** The interface `name` declares, if it is one of this compile. */
export function interfaceNamedIn(
  name: string,
  ast: CompilationUnit,
): InterfaceDeclaration | undefined {
  return ast.interfaces.find((i) => interfaceDeclarationMatches(i, name));
}
