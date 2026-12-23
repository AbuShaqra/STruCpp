// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The feature differing_signatures: which types a METHOD's input or a PROPERTY
 * may have where the INTERFACE it stands for declares another.
 */

import type { TypeReference } from "../frontend/ast.js";

const CLASSES: ReadonlyArray<ReadonlySet<string>> = [
  new Set([
    ...["SINT", "INT", "DINT", "LINT", "USINT", "UINT", "UDINT", "ULINT"],
    ...["BYTE", "WORD", "DWORD", "LWORD"],
  ]),
  new Set(["REAL", "LREAL"]),
  new Set(["STRING"]),
  new Set(["WSTRING"]),
];

/** Whether a value of `a` converts to `b` and back; both with their aliases followed. */
export function convertibleInSignature(
  a: TypeReference,
  b: TypeReference,
): boolean {
  const plain = (t: TypeReference): boolean =>
    (t.referenceKind ?? "none") === "none" &&
    (t.referenceChain?.length ?? 0) === 0 &&
    t.arrayDimensions === undefined;
  if (!plain(a) || !plain(b)) return false;
  return CLASSES.some(
    (c) => c.has(a.name.toUpperCase()) && c.has(b.name.toUpperCase()),
  );
}
