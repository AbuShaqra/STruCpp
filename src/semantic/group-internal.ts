// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * INTERNAL methods and properties of a library's blocks: open to the library
 * that declares them, closed to a program and to other libraries, a derived
 * block's own calls included. Another library's use is a warning with the
 * feature library_internal_access, so that such libraries still build.
 */

import type {
  CompilationUnit,
  FunctionBlockDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import { declarationNamed } from "../frontend/declaration-index.js";
import { accessorAccess } from "./accessor-access.js";
import { isLifecycle } from "./oop-rules.js";

const ownersOfFiles = new WeakMap<CompilationUnit, Map<string, string>>();

/** The library of the group that declares what source file `file` holds. */
export function libraryOfFile(
  ast: CompilationUnit,
  file: string | undefined,
): string | undefined {
  if (file === undefined) return undefined;
  let owners = ownersOfFiles.get(ast);
  if (owners === undefined) {
    owners = new Map();
    for (const node of [
      ...ast.functionBlocks,
      ...ast.functions,
      ...ast.programs,
      ...ast.interfaces,
      ...ast.types,
      ...ast.globalVarBlocks,
    ]) {
      const from = node.sourceSpan.file;
      if (from !== undefined && node.libraryOwner !== undefined) {
        owners.set(from, node.libraryOwner);
      }
    }
    ownersOfFiles.set(ast, owners);
  }
  return owners.get(file);
}

/** What a compile is, as far as INTERNAL members go. */
export interface InternalAccess {
  /** The one library being compiled; undefined for a program and for a group. */
  library?: string;
  /** Another library's use is a warning (library_internal_access). */
  librariesWarn: boolean;
}

/**
 * Whether the INTERNAL member of `fb` may provide an INTERFACE's, with a
 * warning: a library's, whose archive then closes it to a program.
 */
export function libraryMayCloseMembers(
  fb: { libraryOwner?: string },
  access: InternalAccess,
): boolean {
  return (
    access.librariesWarn &&
    (access.library !== undefined || fb.libraryOwner !== undefined)
  );
}

const toldPlaces = new WeakMap<InternalAccess, Set<string>>();

/** Whether `message` at `span` is new to this compile: two passes may find one use. */
export function firstTold(
  access: InternalAccess,
  message: string,
  span: { startLine: number; startCol: number; file?: string },
): boolean {
  const told = toldPlaces.get(access) ?? new Set<string>();
  toldPlaces.set(access, told);
  const key = `${span.file ?? ""}:${span.startLine}:${span.startCol}:${message}`;
  if (told.has(key)) return false;
  told.add(key);
  return true;
}

export interface InternalRefusal {
  message: string;
  severity: "error" | "warning";
}

/**
 * Why code of source file `file` cannot reach the member `member` of the
 * block `fb`: it is INTERNAL to the library that declares `fb`, an archive
 * (`archive`) or a library of the group. Undefined when it can.
 */
export function internalToOtherLibrary(
  ast: CompilationUnit | undefined,
  fb: { name: string; libraryOwner?: string },
  member: { kind: string; name: string; internal?: true; accessor?: string },
  file: string | undefined,
  access: InternalAccess,
  archive?: string,
): InternalRefusal | undefined {
  if (ast === undefined || member.internal !== true) return undefined;
  const library = archive ?? fb.libraryOwner;
  if (library === undefined) return undefined;
  const from = libraryOfFile(ast, file) ?? access.library;
  if (from?.toUpperCase() === library.toUpperCase()) return undefined;
  const what =
    member.kind === "MethodDeclaration"
      ? "call INTERNAL method"
      : `access INTERNAL ${member.accessor === undefined ? "" : `${member.accessor} of `}property`;
  const by = from === undefined ? "" : ` from library '${from}'`;
  return {
    message: `Cannot ${what} '${member.name}' of '${fb.name}'${by}: it is open to library '${library}' only.`,
    severity: from !== undefined && access.librariesWarn ? "warning" : "error",
  };
}

/** An INTERNAL member of another library a block replaces. */
export interface InternalOverride extends InternalRefusal {
  span: SourceSpan;
  own: MethodDeclaration | PropertyDeclaration;
}

/** The METHODs of `fb`, and its GETs and SETs, that replace another library's INTERNAL ones. */
export function internalOverrides(
  ast: CompilationUnit,
  fb: FunctionBlockDeclaration,
  bases: readonly FunctionBlockDeclaration[],
  access: InternalAccess,
): InternalOverride[] {
  const refusal = (
    own: MethodDeclaration | PropertyDeclaration,
    base: FunctionBlockDeclaration,
    what: string,
  ): InternalOverride[] => {
    const refused = internalToOtherLibrary(
      ast,
      base,
      { kind: own.kind, name: own.name, internal: true },
      own.sourceSpan.file ?? fb.sourceSpan.file,
      access,
    );
    if (refused === undefined) return [];
    return [
      {
        severity: refused.severity,
        message: `${what} '${own.name}' of FUNCTION_BLOCK '${fb.name}' cannot override the one of '${base.name}', which is INTERNAL to library '${base.libraryOwner}'`,
        span: own.sourceSpan,
        own,
      },
    ];
  };
  const methods = fb.methods.flatMap((own) => {
    // Each block of a chain has its own FB_init and FB_exit
    if (isLifecycle(own)) return [];
    const upper = own.name.toUpperCase();
    for (const base of bases) {
      const found = declarationNamed(base.methods, upper);
      if (found === undefined || found.visibility === "PRIVATE") continue;
      return found.internal === true ? refusal(own, base, "Method") : [];
    }
    return [];
  });
  const properties = fb.properties.flatMap((own) => {
    const upper = own.name.toUpperCase();
    const refused = (["getter", "setter"] as const).flatMap((accessor) => {
      if (own[accessor] === undefined) return [];
      for (const base of bases) {
        const found = declarationNamed(base.properties, upper);
        if (found?.[accessor] === undefined) continue;
        const { visibility, internal } = accessorAccess(found, accessor);
        if (visibility === "PRIVATE") continue;
        if (internal !== true) return [];
        const whole =
          found.getterAccess === undefined && found.setterAccess === undefined;
        const name = accessor === "getter" ? "GET" : "SET";
        return refusal(own, base, whole ? "Property" : `${name} of property`);
      }
      return [];
    });
    // A PROPERTY INTERNAL as a whole is told of once
    return refused.filter(
      (r, n) => refused.findIndex((o) => o.message === r.message) === n,
    );
  });
  return [...methods, ...properties];
}
