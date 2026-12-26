// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The libraries a dialect loads (`libraries` of its profile): the check that a
 * compile was given them. `strucpp/node` reads them (`loadDialectLibraries`).
 */

import type { ResolvedDialect } from "../dialect.js";
import type { CompileOptions } from "../types.js";

/** How a message names `dialect`. */
export function dialectText(dialect: Pick<ResolvedDialect, "id">): string {
  return dialect.id === null
    ? "the default feature set"
    : `dialect '${dialect.id}'`;
}

/** The libraries `dialect` loads that are not in `present`; names have no letter case. */
export function librariesNotIn(
  dialect: Pick<ResolvedDialect, "libraries">,
  present: readonly string[],
): string[] {
  const has = new Set(present.map((name) => name.toUpperCase()));
  return dialect.libraries.filter((name) => !has.has(name.toUpperCase()));
}

/** The error for the libraries `dialect` loads that a compile was not given and is not building. */
export function missingDialectLibraries(
  dialect: ResolvedDialect,
  options: Pick<CompileOptions, "libraries" | "libraryName" | "libraryGroup">,
): string | undefined {
  const missing = librariesNotIn(dialect, [
    ...(options.libraries ?? []).map((a) => a.manifest.name),
    ...(options.libraryGroup?.libraries ?? []).map((l) => l.name),
    ...(options.libraryName !== undefined ? [options.libraryName] : []),
  ]);
  if (missing.length === 0) return undefined;
  const names = missing.map((name) => `'${name}'`).join(", ");
  return (
    `${dialectText(dialect)} loads ${missing.length > 1 ? "the libraries" : "the library"} ${names}, ` +
    `which this compile was not given: add what loadDialectLibraries() of strucpp/node returns to its libraries`
  );
}
