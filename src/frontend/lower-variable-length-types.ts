// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower a parameter of a named `ARRAY[*]` TYPE to the inline form.
 *
 *   TYPE T : ARRAY[*] OF INT; END_TYPE
 *   VAR_IN_OUT a : T; END_VAR      →  VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR
 *
 * The C++ of an ARRAY[*] is a view of the caller's array, which only a
 * parameter has: the VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT of a FUNCTION or
 * METHOD and the VAR_IN_OUT of a FUNCTION_BLOCK. Any other use keeps the name
 * and is refused by the analyzer. Compilation calls this once on the merged
 * unit, before semantic analysis.
 */

import type {
  ArrayDefinition,
  CompilationUnit,
  TypeDefinition,
  TypeReference,
  VarBlock,
} from "./ast.js";

const PARAMETERS: ReadonlySet<string> = new Set([
  "VAR_INPUT",
  "VAR_OUTPUT",
  "VAR_IN_OUT",
]);
const IN_OUTS: ReadonlySet<string> = new Set(["VAR_IN_OUT"]);

function isPlain(type: TypeReference): boolean {
  return (
    (type.referenceKind ?? "none") === "none" &&
    type.referenceChain === undefined &&
    type.arrayDimensions === undefined
  );
}

/**
 * Replace the type of each parameter in `unit` that names an `ARRAY[*]` TYPE,
 * through aliases, by the inline form. `libraryType` gives a library's TYPE by
 * its upper-case name. Mutates `unit`.
 */
export function lowerVariableLengthTypes(
  unit: CompilationUnit,
  libraryType: (upper: string) => TypeDefinition | undefined,
): void {
  const own = new Map(
    unit.types.map((t) => [t.name.toUpperCase(), t.definition]),
  );
  /** The `ARRAY[*]` that `type` names; undefined for any other type. */
  const named = (type: TypeReference): ArrayDefinition | undefined => {
    let current = type;
    const seen = new Set<string>();
    while (isPlain(current)) {
      const upper = current.name.toUpperCase();
      if (seen.has(upper)) return undefined;
      seen.add(upper);
      const def = own.get(upper) ?? libraryType(upper);
      if (def?.kind === "ArrayDefinition") {
        return def.dimensions.some((d) => d.isVariableLength) ? def : undefined;
      }
      if (def?.kind !== "TypeReference") return undefined;
      current = def;
    }
    return undefined;
  };
  const lower = (
    blocks: readonly VarBlock[],
    kinds: ReadonlySet<string>,
  ): void => {
    for (const block of blocks) {
      if (!kinds.has(block.blockType)) continue;
      for (const decl of block.declarations) {
        const array = named(decl.type);
        // Elements of variable length are refused at the TYPE
        if (array === undefined || named(array.elementType) !== undefined) {
          continue;
        }
        const { elementType: element } = array;
        const chain =
          element.referenceChain ??
          ((element.referenceKind ?? "none") === "none"
            ? undefined
            : [element.referenceKind]);
        decl.type = {
          kind: "TypeReference",
          sourceSpan: decl.type.sourceSpan,
          name: `__VLA_${array.dimensions.length}D_${element.name}`,
          isReference: false,
          referenceKind: "none",
          ...(chain !== undefined ? { elementReferenceChain: chain } : {}),
          ...(element.maxLength !== undefined
            ? { elementMaxLength: element.maxLength }
            : {}),
          ...(element.lengthExpression !== undefined
            ? { elementLengthExpression: element.lengthExpression }
            : {}),
        };
      }
    }
  };
  for (const func of unit.functions) lower(func.varBlocks, PARAMETERS);
  for (const fb of unit.functionBlocks) lower(fb.varBlocks, IN_OUTS);
  for (const owner of [
    ...unit.programs,
    ...unit.functionBlocks,
    ...unit.interfaces,
  ]) {
    for (const method of owner.methods) lower(method.varBlocks, PARAMETERS);
  }
}
