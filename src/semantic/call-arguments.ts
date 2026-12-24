// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Shared call-argument slot claims: a named argument, including an omitted
 * placeholder (`X := ,`), reserves its parameter slot before positional
 * arguments fill the remaining slots.
 */
import type { Argument } from "../frontend/ast.js";

/** Upper-cased names that claim a parameter slot, omitted placeholders included. */
export function claimedArgumentSlots(
  args: readonly Argument[],
  omitted?: readonly Argument[],
): Set<string> {
  const claimed = new Set<string>();
  for (const arg of args) {
    addClaimedSlot(claimed, arg);
  }
  for (const arg of omitted ?? []) {
    addClaimedSlot(claimed, arg);
  }
  return claimed;
}

function addClaimedSlot(claimed: Set<string>, arg: Argument): void {
  const name = arg.name?.toUpperCase();
  if (name === undefined) return;
  if (arg.declaredEnEno === undefined && (name === "EN" || name === "ENO")) {
    return;
  }
  claimed.add(name);
}
