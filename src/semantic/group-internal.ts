// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * INTERNAL members between the libraries of one group compile: open to the
 * library that declares them and closed to the others, a derived block's own
 * calls included. An archive exports them PROTECTED: compiled one by one, a
 * derived block of another library may call them.
 */

import type {
  CompilationUnit,
  FunctionBlockDeclaration,
} from "../frontend/ast.js";

const ownersOfFiles = new WeakMap<CompilationUnit, Map<string, string>>();

/** The library of the group that declares what source file `file` holds. */
function libraryOfFile(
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

/**
 * Why code of source file `file` cannot reach the member `member` of `fb`:
 * it is INTERNAL to another library of the group. Undefined when it can.
 */
export function internalToOtherLibrary(
  ast: CompilationUnit | undefined,
  fb: FunctionBlockDeclaration,
  member: { kind: string; name: string; internal?: true },
  file: string | undefined,
): string | undefined {
  if (ast === undefined || member.internal !== true) return undefined;
  const library = fb.libraryOwner;
  const from = libraryOfFile(ast, file);
  if (
    library === undefined ||
    from === undefined ||
    from.toUpperCase() === library.toUpperCase()
  ) {
    return undefined;
  }
  const what =
    member.kind === "MethodDeclaration"
      ? "call INTERNAL method"
      : "access INTERNAL property";
  return `Cannot ${what} '${member.name}' of '${fb.name}' from library '${from}': it is open to library '${library}' only.`;
}
