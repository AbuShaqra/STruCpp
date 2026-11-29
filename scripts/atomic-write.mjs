/**
 * Writes that a concurrent reader never sees half-done: each file is
 * written next to its target under a temporary name and renamed over it,
 * and a file whose content is unchanged is left alone. Used by
 * rebuild-libs.mjs (vitest's globalSetup), so a second run in the same
 * worktree does not break the first one's reads of `dist/` and `libs/`.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { dirname, join } from "path";

/** A name beside `target` no other process writes. */
function tempName(target) {
  return `${target}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
}

/** `target`'s content equals `contents` (a string or a Buffer). */
function sameContent(target, contents) {
  if (!existsSync(target)) return false;
  const old = readFileSync(target);
  const next = typeof contents === "string" ? Buffer.from(contents) : contents;
  return old.equals(next);
}

/** Write `contents` to `target` by rename; unchanged content is not rewritten. */
export function writeFileAtomic(target, contents) {
  if (sameContent(target, contents)) return;
  mkdirSync(dirname(target), { recursive: true });
  const tmp = tempName(target);
  writeFileSync(tmp, contents);
  renameSync(tmp, target);
}

/** Copy `source` to `target` by rename; unchanged content is not rewritten. */
export function copyFileAtomic(source, target) {
  if (sameContent(target, readFileSync(source))) return;
  mkdirSync(dirname(target), { recursive: true });
  const tmp = tempName(target);
  copyFileSync(source, tmp);
  renameSync(tmp, target);
}

/** Copy every file under `fromDir` into `toDir`, each by rename. */
export function syncTreeAtomic(fromDir, toDir) {
  for (const entry of readdirSync(fromDir)) {
    const from = join(fromDir, entry);
    const to = join(toDir, entry);
    if (statSync(from).isDirectory()) syncTreeAtomic(from, to);
    else copyFileAtomic(from, to);
  }
}

/** A fresh directory for one build's output, beside `dir`. */
export function scratchDirBeside(dir) {
  const scratch = tempName(dir);
  mkdirSync(scratch, { recursive: true });
  return scratch;
}

/** Remove a scratch directory. */
export function removeDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}
