// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The loaded libraries' declarations as a unit's own would be: a library
 * symbol keeps its parameters and members beside an empty declaration, here
 * they are its VAR blocks.
 */

import type { VarBlock, VarBlockType } from "../frontend/ast.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import type { LibraryDeclarations } from "../frontend/lower-inline-types.js";
import type { Scope, VariableSymbol } from "./symbol-table.js";
import { orderedInputs } from "../library/block-parameter-order.js";

/** The words on a library's use of one that is not loaded. */
export function needsUnloaded(name: string, library: string): string {
  // The C++ name of a FUNCTION named like a standard one
  const declared = name.replace(/__L$/i, "");
  return `needs '${declared}' of library '${library}', which is not loaded: `;
}

/** One VAR block per variable, so a call's inputs keep their order. */
function blocksOf(
  variables: readonly VariableSymbol[],
  blockType?: VarBlockType,
): VarBlock[] {
  return variables.flatMap((v) => {
    const { declaration } = v;
    if (declaration === undefined) return [];
    return [
      {
        kind: "VarBlock" as const,
        sourceSpan: declaration.sourceSpan,
        blockType:
          blockType ??
          (v.isInOut ? "VAR_IN_OUT" : v.isOutput ? "VAR_OUTPUT" : "VAR_INPUT"),
        isConstant: false,
        isRetain: false,
        isNonRetain: false,
        declarations: [declaration],
      },
    ];
  });
}

/**
 * What the libraries registered in `globals` declare, each under the name it
 * is registered by (its C++ name too). A program's own symbols are among them;
 * the standard functions are not.
 */
export function libraryDeclarationsIn(globals: Scope): LibraryDeclarations {
  const found: LibraryDeclarations = {
    types: [],
    functions: [],
    functionBlocks: [],
    globalVarBlocks: [],
  };
  for (const sym of globals.getAllSymbols()) {
    if (sym.kind === "enumValue" || sym.declaration === undefined) continue;
    if (globals.definingLibrary(sym.name) === STD_FUNCTIONS_LIBRARY) continue;
    const { name } = sym;
    switch (sym.kind) {
      case "type":
        found.types.push({ ...sym.declaration, name });
        break;
      case "function":
        found.functions.push({
          ...sym.declaration,
          name,
          varBlocks: blocksOf(sym.parameters),
        });
        break;
      case "functionBlock":
        found.functionBlocks.push({
          ...sym.declaration,
          name,
          varBlocks: [
            ...orderedInputs(sym).flatMap(({ member, inOut }) =>
              blocksOf([member], inOut ? "VAR_IN_OUT" : "VAR_INPUT"),
            ),
            ...blocksOf(sym.outputs, "VAR_OUTPUT"),
          ],
          methods: sym.libraryMethods?.() ?? [],
        });
        break;
      case "variable":
        found.globalVarBlocks.push(...blocksOf([sym], "VAR_GLOBAL"));
        break;
    }
  }
  return found;
}
