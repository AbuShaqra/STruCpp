// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The counters with WORD values (feature word_counters): the bundled library
 * declares `CTU__WORD`, `CTD__WORD` and `CTUD__WORD` beside its INT counters.
 * With the feature on, a name that means the bundled `CTU` is lowered to
 * `CTU__WORD` (library-namespaces.ts), so a library records in its archive
 * which of the two it was compiled with, and both live in one program.
 *
 * `F_TRIG__IEC` stands beside F_TRIG in the same way: it starts with M FALSE,
 * as IEC 61131-3 has it, and is what F_TRIG names without the feature
 * no_first_falling_edge.
 */

import { FEATURES, hasFeature } from "../dialect.js";
import type { CompileError } from "../types.js";
import {
  YIELDING_FUNCTIONS_LIBRARY,
  type StlibArchive,
} from "./library-manifest.js";

/** Ends the name of a counter with WORD values. */
export const WORD_COUNTER_SUFFIX = "__WORD";

const COUNTERS: ReadonlySet<string> = new Set(["CTU", "CTD", "CTUD"]);

const IEC_F_TRIG = "F_TRIG__IEC";

/** Which of its blocks' forms the names of the bundled library mean. */
export interface BundledForms {
  /** The feature word_counters is on: CTU, CTD and CTUD are those with WORD values. */
  wordCounters?: boolean;
  /** The feature no_first_falling_edge is off: F_TRIG sees an edge in a first call with CLK FALSE. */
  firstFallingEdge?: boolean;
}

/** The forms the names mean under `features`. */
export function bundledForms(
  features: ReadonlySet<string> | undefined,
): BundledForms {
  return {
    wordCounters: hasFeature(features, FEATURES.word_counters),
    firstFallingEdge: !hasFeature(features, FEATURES.no_first_falling_edge),
  };
}

/** The bundled blocks by upper-cased name that `forms` give another form, each with it where `archives` declare it. */
export function bundledFormNames(
  archives: readonly StlibArchive[],
  forms: BundledForms,
): Map<string, string> {
  const blocks = new Set(
    archives
      .find((a) => a.manifest.name === YIELDING_FUNCTIONS_LIBRARY)
      ?.manifest.functionBlocks.map((fb) => fb.name.toUpperCase()),
  );
  const names: Array<[string, string]> = [];
  if (forms.wordCounters === true) {
    for (const n of COUNTERS) names.push([n, `${n}${WORD_COUNTER_SUFFIX}`]);
  }
  if (forms.firstFallingEdge === true) names.push(["F_TRIG", IEC_F_TRIG]);
  // A dialect's library has the one block that its name means
  const ofDialect = new Set(
    archives
      .filter((a) => a.manifest.isBuiltin && a.manifest.standsFor !== undefined)
      .flatMap((a) =>
        a.manifest.functionBlocks.map((b) => b.name.toUpperCase()),
      ),
  );
  return new Map(
    names.filter(([n, form]) => blocks.has(form) && !ofDialect.has(n)),
  );
}

/** `diagnostics` with `CTU__WORD` shown as `CTU`, or `CTU (WORD)` beside the INT counter of that name; so `F_TRIG__IEC`. */
export function respellBundledForms(diagnostics: CompileError[]): void {
  for (const d of diagnostics) {
    const written = d.message;
    d.message = written.replace(
      /\b(?:(CTUD|CTU|CTD)__(WORD)|(F_TRIG)__(IEC))\b(['"]?)/gi,
      (
        _,
        counter: string | undefined,
        word: string | undefined,
        trigger: string,
        iec: string,
        quote: string,
      ) => {
        const name = counter ?? trigger;
        return new RegExp(`\\b${name}\\b`, "i").test(written)
          ? `${name}${quote} (${word ?? iec})`
          : `${name}${quote}`;
      },
    );
  }
}
