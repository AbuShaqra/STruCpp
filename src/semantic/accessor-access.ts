// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The access of a PROPERTY's GET and SET, each with its own specifier or the PROPERTY's. */

import type { PropertyDeclaration, Visibility } from "../frontend/ast.js";

export type Accessor = "getter" | "setter";

export interface AccessorAccess {
  visibility: Visibility;
  internal?: true;
}

/** The access of one accessor: its own specifier, else the PROPERTY's. */
export function accessorAccess(
  prop: PropertyDeclaration,
  accessor: Accessor,
): AccessorAccess {
  const own = accessor === "getter" ? prop.getterAccess : prop.setterAccess;
  if (own === undefined) {
    return {
      visibility: prop.visibility,
      ...(prop.internal === true ? { internal: true as const } : {}),
    };
  }
  return own.specifier === "INTERNAL"
    ? { visibility: "PUBLIC", internal: true }
    : { visibility: own.specifier };
}

/** An access as a message names it. */
export const accessorAccessText = (a: AccessorAccess): string =>
  a.internal === true ? "INTERNAL" : a.visibility;
