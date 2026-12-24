// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The dialect feature that would accept a refused form, named at the end of its
 * message. A pass records it beside its error; it is written last, since passes
 * between read the messages of others.
 */

import { hasFeature, type FeatureDef } from "../dialect.js";
import type { CompileError } from "../types.js";

const hints = new WeakMap<CompileError, string>();

/** ` (accepted with the feature x)`, or the empty text for no feature. */
export function acceptedWith(features: readonly FeatureDef[]): string {
  if (features.length === 0) return "";
  const ids = features.map((f) => f.id).join(" and ");
  return ` (accepted with the feature${features.length > 1 ? "s" : ""} ${ids})`;
}

/** `message` with `hint` at its end, inside a closing full stop. */
export function withHint(message: string, hint: string): string {
  return message.endsWith(".")
    ? `${message.slice(0, -1)}${hint}.`
    : `${message}${hint}`;
}

/** Record that the last of `errors` is accepted with `needed`, as far as they are off. */
export function hintFeatures(
  errors: readonly CompileError[],
  enabled: ReadonlySet<string> | undefined,
  needed: readonly FeatureDef[],
): void {
  const last = errors[errors.length - 1];
  const off = needed.filter((f) => !hasFeature(enabled, f));
  if (last !== undefined && off.length > 0) hints.set(last, acceptedWith(off));
}

/** Give `to`, a copy of `from`, what is recorded beside it. */
export function copyFeatureHint(from: CompileError, to: CompileError): void {
  const hint = hints.get(from);
  if (hint !== undefined) hints.set(to, hint);
}

/** Write each recorded hint at the end of its message, once. */
export function applyFeatureHints(errors: readonly CompileError[]): void {
  for (const error of errors) {
    const hint = hints.get(error);
    if (hint === undefined) continue;
    error.message = withHint(error.message, hint);
    hints.delete(error);
  }
}
