// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The libraries a dialect loads (`libraries` of its profile), added to those
 * a compile was given. `strucpp/node` reads them (`loadDialectLibraries`), for
 * a compile through its `dialectIO`.
 */

import type { DialectIO, ResolvedDialect } from "../dialect.js";
import type { StlibArchive } from "./library-manifest.js";
import { runtimeLibrary } from "./runtime-library.js";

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

/**
 * The libraries `dialect` loads that are neither `given` nor being built
 * (`building`), read through `io`; `error` when it cannot give them.
 */
export function missingDialectLibraries(
  dialect: Pick<ResolvedDialect, "id" | "libraries">,
  given: readonly StlibArchive[],
  building: readonly string[],
  io: DialectIO | undefined,
): { archives: StlibArchive[]; error?: string } {
  const wanted = librariesNotIn(dialect, [
    ...given.map((a) => a.manifest.name),
    ...building,
  ]);
  const own = wanted.flatMap((name) => runtimeLibrary(name) ?? []);
  const missing = wanted.filter((name) => runtimeLibrary(name) === undefined);
  if (missing.length === 0) return { archives: own };
  if (io?.libraries !== undefined) {
    try {
      return {
        archives: [...own, ...io.libraries({ ...dialect, libraries: missing })],
      };
    } catch (e) {
      if (!(e instanceof Error)) throw e;
      return { archives: own, error: e.message };
    }
  }
  const names = missing.map((name) => `'${name}'`).join(", ");
  return {
    archives: own,
    error:
      `${dialectText(dialect)} loads ${missing.length > 1 ? "the libraries" : "the library"} ${names}, ` +
      `which this compile was not given: pass nodeDialectIO of strucpp/node as its dialectIO, or add what loadDialectLibraries() returns to its libraries`,
  };
}
