// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Variables too large to link: a program's static data is addressed with
 * signed 32-bit offsets, so one variable may take 2 GB at most, and all
 * that live as long as the program little more.
 */

import type {
  CompilationUnit,
  TypeReference,
  VarBlock,
} from "../frontend/ast.js";
import type { CompileError, SourceSpan } from "../types.js";
import { constantBound } from "../library/constant-lookup.js";
import { TypeSizes, type TypeSizeOptions } from "./type-sizes.js";

/** The bytes one variable may take. */
const MAX_VARIABLE_BYTES = 2_000_000_000;

/** The bytes all static variables may take, which leaves room for the code. */
const MAX_STATIC_BYTES = 2_100_000_000;

/** Sections whose variables are stored elsewhere, or refer to one stored elsewhere. */
const REFERRING: ReadonlySet<string> = new Set(["VAR_EXTERNAL", "VAR_IN_OUT"]);

/**
 * One error per variable of `unit` that takes more than 2 GB, and one for the
 * variable that brings all static ones past 2.1 GB. Bounds are resolved.
 */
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
  const report = (
    message: string,
    { startLine, startCol, file }: SourceSpan,
  ): void => {
    errors.push({
      message,
      line: startLine,
      column: startCol,
      ...(file !== undefined ? { file } : {}),
      severity: "error",
    });
  };
  const check = (varBlocks: readonly VarBlock[]): void => {
    for (const block of varBlocks) {
      if (REFERRING.has(block.blockType)) continue;
      for (const decl of block.declarations) {
        const size = sizeOf(decl.type);
        if (size <= MAX_VARIABLE_BYTES) continue;
        report(
          `'${decl.names.join("', '")}' ${decl.names.length > 1 ? "take" : "takes"} ${gigabytes(size)}${decl.names.length > 1 ? " each" : ""}: a variable may take 2 GB at most`,
          decl.sourceSpan,
        );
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
  if (errors.length > 0) return errors;

  let total = 0;
  let past: { name: string; at: SourceSpan } | undefined;
  const add = (varBlocks: readonly VarBlock[], statics: boolean): void => {
    for (const { blockType, isStatic, declarations } of varBlocks) {
      if (REFERRING.has(blockType) || (isStatic === true) !== statics) continue;
      for (const decl of declarations) {
        const size = sizeOf(decl.type);
        for (const [i, name] of decl.names.entries()) {
          total += size;
          if (total > MAX_STATIC_BYTES) {
            past ??= { name, at: decl.nameSpans?.[i] ?? decl.sourceSpan };
          }
        }
      }
    }
  };
  add(unit.globalVarBlocks, false);
  for (const config of unit.configurations) add(config.varBlocks, false);
  for (const pou of [...unit.programs, ...unit.functionBlocks]) {
    for (const { varBlocks } of [pou, ...pou.methods]) add(varBlocks, true);
  }
  for (const fn of unit.functions) add(fn.varBlocks, true);
  // Without a CONFIGURATION each PROGRAM has one instance
  const instantiated = unit.configurations[0]?.resources.flatMap((r) =>
    r.programInstances.map((p) => p.programType.toUpperCase()),
  );
  for (const program of unit.programs) {
    const name = program.name.toUpperCase();
    const count = instantiated?.filter((p) => p === name).length ?? 1;
    for (let i = 0; i < count; i++) add(program.varBlocks, false);
  }
  if (past !== undefined) {
    report(
      `'${past.name}' does not fit: the variables of all programs and the globals take ${gigabytes(total)}, and may take 2.1 GB at most together`,
      past.at,
    );
  }
  return errors;
}

/** `6.0 GB`, `1200000 GB`. */
function gigabytes(bytes: number): string {
  const size = bytes / 1e9;
  return `${size < 1000 ? size.toFixed(1) : Math.round(size).toLocaleString("en-US", { useGrouping: false })} GB`;
}
