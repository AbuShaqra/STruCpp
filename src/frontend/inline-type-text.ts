// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Enumerations and subranges as text: two written in place are one type when
 * their text is the same, and a message shows it in place of a hoisted name.
 */

import type { EnumDefinition, TypeDeclaration } from "./ast.js";
import { exactIntegerValue } from "../literal-utils.js";

/** A type declaration by its name, of the sources or of a library. */
export type TypeLookup = (
  name: string,
) => Pick<TypeDeclaration, "definition" | "librarySubrange"> | undefined;

/** `(X1, Y1 := 4) DINT`: the values that do not count on from the one before are shown. */
export function enumText(def: EnumDefinition): string {
  let next: bigint | undefined = 0n;
  const members = def.members.map(({ name, value }) => {
    const written: bigint | undefined =
      value === undefined ? next : exactIntegerValue(value);
    const shown =
      value !== undefined && (written === undefined || written !== next);
    next = written === undefined ? undefined : written + 1n;
    return shown ? `${name} := ${written ?? "?"}` : name;
  });
  const base =
    def.baseType === undefined ? "" : ` ${def.baseType.name.toUpperCase()}`;
  return `(${members.join(", ")})${base}`;
}

/** Whether two enumerations written in place have the same names, values and base. */
export function sameEnumDefinition(
  a: EnumDefinition,
  b: EnumDefinition,
): boolean {
  const text = enumText(a).toUpperCase();
  return !text.includes("?") && text === enumText(b).toUpperCase();
}

/** `INT(1..4)` of the subrange `name` stands for, through aliases; undefined for another type. */
export function subrangeText(
  name: string,
  typeOf: TypeLookup,
): string | undefined {
  let current = name;
  for (let depth = 0; depth < 32; depth++) {
    const type = typeOf(current);
    const def = type?.definition;
    if (type === undefined || def === undefined) return undefined;
    if (def.kind === "SubrangeDefinition") {
      const low = exactIntegerValue(def.lowerBound);
      const high = exactIntegerValue(def.upperBound);
      return low === undefined || high === undefined
        ? undefined
        : `${def.baseType.name.toUpperCase()}(${low}..${high})`;
    }
    if (
      def.kind !== "TypeReference" ||
      def.arrayDimensions !== undefined ||
      (def.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    const range = type.librarySubrange;
    if (range !== undefined) {
      return range.high === undefined
        ? undefined
        : `${def.name.toUpperCase()}(${range.low}..${range.high})`;
    }
    if (def.name.toUpperCase() === current.toUpperCase()) return undefined;
    current = def.name;
  }
  return undefined;
}

/** `name`, or the text of the enumeration or subrange hoisted under it. */
export function writtenTypeName(name: string, typeOf: TypeLookup): string {
  if (/^__INLINE_SUBRANGE_/i.test(name)) {
    return subrangeText(name, typeOf) ?? name;
  }
  if (!/^__INLINE_ENUM_/i.test(name)) return name;
  const def = typeOf(name)?.definition;
  return def?.kind === "EnumDefinition" ? enumText(def) : name;
}
