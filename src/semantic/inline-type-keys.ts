// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * TYPEs hoisted from where they were written (`ARRAY[0..1] OF INT(0..3)`)
 * compared by what they are: each library, and the program, declares one of
 * its own for the same text. In C++ they are aliases, so two alike bind.
 */

import type { TypeReference } from "../frontend/ast.js";
import { isInlineElementType } from "../frontend/lower-inline-array-elements.js";
import { exactIntegerValue } from "../literal-utils.js";
import { emittedLibraryTypeName } from "./interface-signature-aliases.js";
import type { SymbolTables } from "./symbol-table.js";

/** What a TYPE that names a pointer, an ARRAY or a subrange stands for, written in place; undefined for another type. */
export function aliasedDeclaration(
  type: TypeReference,
  symbolTables: SymbolTables,
): TypeReference | undefined {
  if (
    (type.referenceKind ?? "none") !== "none" ||
    type.arrayDimensions !== undefined
  ) {
    return undefined;
  }
  const range = subrangeKey(type.name, symbolTables);
  if (range !== undefined) return { ...type, name: range };
  const definition = symbolTables.lookupType(type.name)?.declaration
    ?.definition;
  if (definition?.kind === "TypeReference") return definition;
  if (definition?.kind !== "ArrayDefinition") return undefined;
  const arrayDimensions: Array<{ start: number; end: number }> = [];
  for (const { start, end } of definition.dimensions) {
    const low = start && exactIntegerValue(start);
    const high = end && exactIntegerValue(end);
    if (low === undefined || high === undefined) return undefined;
    arrayDimensions.push({ start: Number(low), end: Number(high) });
  }
  const { elementType } = definition;
  const levels =
    elementType.referenceChain ??
    (elementType.referenceKind === "none" ? [] : [elementType.referenceKind]);
  return {
    ...type,
    name: `__INLINE_ARRAY_${elementType.name}`,
    arrayDimensions,
    elementTypeName: elementType.name,
    ...(elementType.maxLength !== undefined
      ? { elementMaxLength: elementType.maxLength }
      : {}),
    ...(levels.length > 0 ? { elementReferenceChain: levels } : {}),
  };
}

const LEVELS: Readonly<Record<string, string>> = {
  pointer_to: "POINTER TO ",
  reference_to: "REFERENCE TO ",
  ref_to: "REF_TO ",
};

/** The text of the subrange TYPE `name`, hoisted or not; undefined for another TYPE. */
export function subrangeKey(
  name: string,
  symbolTables: SymbolTables,
): string | undefined {
  const type = symbolTables.lookupType(name)?.declaration;
  const def = type?.definition;
  if (def?.kind === "SubrangeDefinition") {
    const low = exactIntegerValue(def.lowerBound);
    const high = exactIntegerValue(def.upperBound);
    return low === undefined || high === undefined
      ? undefined
      : `${def.baseType.name.toUpperCase()}(${low}..${high})`;
  }
  const range = type?.librarySubrange;
  return def?.kind !== "TypeReference" || range?.high === undefined
    ? undefined
    : `${def.name.toUpperCase()}(${range.low}..${range.high})`;
}

/** The text of the hoisted TYPE `name`, or undefined where it is another TYPE or not known here. */
export function inlineTypeKey(
  name: string,
  symbolTables: SymbolTables,
  depth = 0,
): string | undefined {
  if (!isInlineElementType(name) || depth > 32) return undefined;
  const def = symbolTables.lookupType(name)?.declaration?.definition;
  if (def?.kind !== "ArrayDefinition") return subrangeKey(name, symbolTables);
  const dims = def.dimensions.map(({ start, end }) => {
    const low = start && exactIntegerValue(start);
    const high = end && exactIntegerValue(end);
    return low === undefined || high === undefined
      ? undefined
      : `${low}..${high}`;
  });
  if (dims.includes(undefined)) return undefined;
  const element = elementText(def.elementType, symbolTables, depth + 1);
  return `ARRAY[${dims.join(", ")}] OF ${element}`;
}

function elementText(
  type: TypeReference,
  symbolTables: SymbolTables,
  depth: number,
): string {
  const levels = (type.referenceChain ?? [type.referenceKind])
    .map((k) => LEVELS[k] ?? "")
    .join("");
  const name =
    inlineTypeKey(type.name, symbolTables, depth) ??
    emittedLibraryTypeName(type.name, symbolTables).toUpperCase();
  const length = type.maxLength === undefined ? "" : `(${type.maxLength})`;
  return `${levels}${name}${length}`;
}

/** `text` with every hoisted TYPE's name in it replaced by its {@link inlineTypeKey}. */
export function withInlineTypeKeys(
  text: string,
  symbolTables: SymbolTables,
): string {
  return text.replace(
    /__INLINE_(?:ELEMENT|SUBRANGE)_\w+/gi,
    (name) =>
      inlineTypeKey(name, symbolTables) ??
      (/^__INLINE_SUBRANGE_/i.test(name)
        ? subrangeKey(name, symbolTables)
        : undefined) ??
      name,
  );
}
