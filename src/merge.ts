// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ AST Merge Utility
 *
 * Merges multiple CompilationUnits (from separate ST source files)
 * into a single CompilationUnit for unified semantic analysis and codegen.
 */

import type { CompilationUnit } from "./frontend/ast.js";
import { createCompilationUnit } from "./frontend/ast.js";
import { applyTypeDefaults } from "./frontend/type-defaults.js";
import { byCode } from "./literal-utils.js";
import type { SourceSpan } from "./types.js";

/**
 * The declarations of one name in `list` in the order of their files' names
 * and their places, in the slots they have: which of them is reported, and
 * which one the rest is checked with, is then the same for every file order.
 */
function orderClashes<T extends { name: string; sourceSpan: SourceSpan }>(
  list: T[],
): void {
  const slots = new Map<string, number[]>();
  for (const [i, { name }] of list.entries()) {
    const upper = name.toUpperCase();
    const at = slots.get(upper);
    if (at === undefined) slots.set(upper, [i]);
    else at.push(i);
  }
  for (const at of slots.values()) {
    if (at.length < 2) continue;
    const ordered = at
      .map((i) => list[i]!)
      .sort(
        ({ sourceSpan: a }, { sourceSpan: b }) =>
          byCode(a.file, b.file) ||
          a.startLine - b.startLine ||
          a.startCol - b.startCol,
      );
    for (const [k, i] of at.entries()) list[i] = ordered[k]!;
  }
}

/**
 * Merge multiple CompilationUnits into a single unit.
 * Concatenates all programs, functions, function blocks, types, and configurations.
 * Duplicate detection is deferred to semantic analysis.
 */
export function mergeCompilationUnits(
  units: CompilationUnit[],
  /** The library of each unit of a group compile, whose TYPE names are still its own. */
  libraryOf?: (unit: CompilationUnit) => string | undefined,
): CompilationUnit {
  if (units.length === 0) {
    return createCompilationUnit();
  }

  if (units.length === 1) {
    return units[0]!;
  }

  const merged = createCompilationUnit();

  for (const unit of units) {
    merged.programs.push(...unit.programs);
    merged.functions.push(...unit.functions);
    merged.functionBlocks.push(...unit.functionBlocks);
    merged.interfaces.push(...unit.interfaces);
    merged.types.push(...unit.types);
    merged.configurations.push(...unit.configurations);
    merged.globalVarBlocks.push(...unit.globalVarBlocks);
    merged.actions.push(...unit.actions);
  }

  for (const list of [
    merged.programs,
    merged.functions,
    merged.functionBlocks,
    merged.interfaces,
    merged.types,
  ]) {
    orderClashes<{ name: string; sourceSpan: SourceSpan }>(list);
  }

  const orphanLabels = units.flatMap(
    (unit) => unit.orphanStatementLabels ?? [],
  );
  if (orphanLabels.length > 0) {
    merged.orphanStatementLabels = orphanLabels;
  }

  // Use the source span from the first unit
  merged.sourceSpan = units[0]!.sourceSpan;

  // A TYPE with a default value (`Origin : Point := (x := 0.0)`) and the
  // declarations that use it may live in different files, so the per-unit pass
  // run by the AST builder can't see across. Re-run it on the merged unit; the
  // pass only fills declarations that still have no initialiser, so declarations
  // already resolved per-unit are untouched.
  if (libraryOf === undefined) {
    applyTypeDefaults(merged);
    return merged;
  }
  // Two libraries of a group may declare one name: each library's own TYPEs
  // here, those of its siblings once the shared names are told apart
  const byLibrary = new Map<string | undefined, CompilationUnit[]>();
  for (const unit of units) {
    const library = libraryOf(unit);
    const own = byLibrary.get(library);
    if (own === undefined) byLibrary.set(library, [unit]);
    else own.push(unit);
  }
  for (const own of byLibrary.values()) mergeCompilationUnits(own);

  return merged;
}
