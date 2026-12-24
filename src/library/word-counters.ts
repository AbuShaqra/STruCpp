// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The counters with WORD values (feature word_counters): the bundled library
 * declares `CTU__WORD`, `CTD__WORD` and `CTUD__WORD` beside its INT counters.
 * With the feature on, a name that means the bundled `CTU` is lowered to
 * `CTU__WORD` (library-namespaces.ts), so a library records in its archive
 * which of the two it was compiled with, and both live in one program.
 */

import type { CompileError } from "../types.js";
import {
  YIELDING_FUNCTIONS_LIBRARY,
  type StlibArchive,
} from "./library-manifest.js";

/** Ends the name of a counter with WORD values. */
export const WORD_COUNTER_SUFFIX = "__WORD";

const COUNTERS: ReadonlySet<string> = new Set(["CTU", "CTD", "CTUD"]);

/** The bundled counters by upper-cased name, each with its WORD form where `archives` declare it. */
export function wordCounterNames(
  archives: readonly StlibArchive[],
): Map<string, string> {
  const blocks = new Set(
    archives
      .find((a) => a.manifest.name === YIELDING_FUNCTIONS_LIBRARY)
      ?.manifest.functionBlocks.map((fb) => fb.name.toUpperCase()),
  );
  return new Map(
    [...COUNTERS]
      .map((name) => [name, `${name}${WORD_COUNTER_SUFFIX}`] as const)
      .filter(([, word]) => blocks.has(word)),
  );
}

/** `diagnostics` with `CTU__WORD` shown as `CTU`, or `CTU (WORD)` beside the INT counter of that name. */
export function respellWordCounters(diagnostics: CompileError[]): void {
  for (const d of diagnostics) {
    const written = d.message;
    d.message = written.replace(
      /\b(CTUD|CTU|CTD)__WORD\b(['"]?)/gi,
      (_, name: string, quote: string) =>
        new RegExp(`\\b${name}\\b`, "i").test(written)
          ? `${name}${quote} (WORD)`
          : `${name}${quote}`,
    );
  }
}
