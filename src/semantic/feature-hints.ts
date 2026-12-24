// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The dialect feature that would accept a refused form, given as the error's
 * suggestion: the message says what is wrong, the note which feature takes it.
 */

import { hasFeature, type FeatureDef } from "../dialect.js";
import type { CompileError } from "../types.js";

/** `accepted with the feature x`, or `... the features x and y`. */
export function acceptedWith(...features: FeatureDef[]): string {
  const ids = features.map((f) => f.id).join(" and ");
  return `accepted with the feature${features.length > 1 ? "s" : ""} ${ids}`;
}

/** Note on the last of `errors` that `needed` accepts it, as far as they are off. */
export function hintFeatures(
  errors: readonly CompileError[],
  enabled: ReadonlySet<string> | undefined,
  needed: readonly FeatureDef[],
): void {
  const last = errors[errors.length - 1];
  const off = needed.filter((f) => !hasFeature(enabled, f));
  if (last !== undefined && off.length > 0) {
    last.suggestion = acceptedWith(...off);
  }
}
