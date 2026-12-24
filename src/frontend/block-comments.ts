// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Block comments of IEC 61131-3 Ed. 3, `(* ... *)` and `/* ... *\/`, shared by
 * every pass that scans source text. Each kind nests in itself; the other
 * kind's marks are text inside it.
 */

/**
 * The offset after the block comment that starts at `text[at]`: undefined when
 * none starts there, -1 when it is never closed.
 */
export function blockCommentEnd(text: string, at: number): number | undefined {
  const open = text.startsWith("(*", at)
    ? "(*"
    : text.startsWith("/*", at)
      ? "/*"
      : undefined;
  if (open === undefined) return undefined;
  const close = open === "(*" ? "*)" : "*/";
  let depth = 1;
  let i = at + 2;
  while (i < text.length) {
    if (text.startsWith(open, i)) {
      depth++;
      i += 2;
    } else if (text.startsWith(close, i)) {
      i += 2;
      if (--depth === 0) return i;
    } else {
      i++;
    }
  }
  return -1;
}
