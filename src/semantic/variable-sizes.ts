// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Variables too large to link: a program's static data is addressed with
 * signed 32-bit offsets, so one variable may take 2 GB at most.
 */

import type {
  CompilationUnit,
  TypeReference,
  VarBlock,
} from "../frontend/ast.js";
import type { CompileError } from "../types.js";
import { constantBound } from "../library/constant-lookup.js";
import { TypeSizes, type TypeSizeOptions } from "./type-sizes.js";

/** The bytes one variable may take. */
const MAX_VARIABLE_BYTES = 2_000_000_000;

/** Sections whose variables are stored elsewhere, or refer to one stored elsewhere. */
const REFERRING: ReadonlySet<string> = new Set(["VAR_EXTERNAL", "VAR_IN_OUT"]);

/** One error per variable of `unit` that takes more than 2 GB. Bounds are resolved. */
export function refuseHugeVariables(
  unit: CompilationUnit,
  layout: TypeSizeOptions,
): CompileError[] {
  const sizes = new TypeSizes(
    unit,
    layout,
    (bound) => constantBound(bound, unit),
    () => undefined,
  );
  const blocks = new Map(
    [...unit.functionBlocks, ...unit.programs].map((b) => [
      b.name.toUpperCase(),
      b,
    ]),
  );
  const open = new Set<string>();
  const instances = new Map<string, number>();

  /** What the variables of an instance of block `name` take at least. */
  const instanceSize = (name: string): number => {
    const upper = name.toUpperCase();
    const known = instances.get(upper);
    if (known !== undefined) return known;
    const block = blocks.get(upper);
    if (block === undefined || open.has(upper)) return 0;
    open.add(upper);
    let size =
      block.kind === "FunctionBlockDeclaration" && block.extends
        ? instanceSize(block.extends)
        : 0;
    for (const { blockType, isStatic, declarations } of block.varBlocks) {
      if (REFERRING.has(blockType) || isStatic === true) continue;
      for (const decl of declarations) {
        const each = sizeOf(decl.type);
        // Reported where it is declared
        if (each <= MAX_VARIABLE_BYTES) size += each * decl.names.length;
      }
    }
    open.delete(upper);
    instances.set(upper, size);
    return size;
  };

  /** The bytes of a variable of `type`, or those known of it. */
  const sizeOf = (type: TypeReference): number => {
    if (type.referenceKind !== "none") return 0;
    const size = sizes.sizeOfVariable(type);
    if (size !== undefined) return size;
    if (type.elementTypeName === undefined) return instanceSize(type.name);
    if (type.elementReferenceChain !== undefined) return 0;
    const count =
      type.arrayDimensions?.reduce((n, d) => n * (d.end - d.start + 1), 1) ?? 0;
    return count * instanceSize(type.elementTypeName);
  };

  const errors: CompileError[] = [];
  const check = (varBlocks: readonly VarBlock[]): void => {
    for (const block of varBlocks) {
      if (REFERRING.has(block.blockType)) continue;
      for (const decl of block.declarations) {
        const size = sizeOf(decl.type);
        if (size <= MAX_VARIABLE_BYTES) continue;
        const { startLine, startCol, file } = decl.sourceSpan;
        errors.push({
          message: `'${decl.names.join("', '")}' ${decl.names.length > 1 ? "take" : "takes"} ${gigabytes(size)}${decl.names.length > 1 ? " each" : ""}: a variable may take 2 GB at most`,
          line: startLine,
          column: startCol,
          ...(file !== undefined ? { file } : {}),
          severity: "error",
        });
      }
    }
  };
  check(unit.globalVarBlocks);
  for (const config of unit.configurations) {
    check(config.varBlocks);
  }
  for (const pou of [...unit.programs, ...unit.functionBlocks]) {
    check(pou.varBlocks);
    for (const method of pou.methods) check(method.varBlocks);
  }
  for (const fn of unit.functions) check(fn.varBlocks);
  return errors;
}

/** `6.0 GB`, `1200000 GB`. */
function gigabytes(bytes: number): string {
  const size = bytes / 1e9;
  return `${size < 1000 ? size.toFixed(1) : Math.round(size).toLocaleString("en-US", { useGrouping: false })} GB`;
}
