// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower TYPE aliases of `REFERENCE TO ARRAY[..] OF T` to the inline form.
 *
 *   TYPE RA : REFERENCE TO ARRAY[0..2] OF INT; END_TYPE
 *   ra : RA;                       →  ra : REFERENCE TO ARRAY[0..2] OF INT;
 *
 * The inline form is supported as a variable, an input, a STRUCT member or a
 * PROPERTY result, so a declaration of the alias becomes the inline form and
 * is checked and generated as it is (a VAR_IN_OUT of it is refused as the
 * inline one is). Anywhere else the inline form is refused (a FUNCTION or
 * METHOD result, an array element, a pointer's target, another TYPE), the use
 * becomes the inline form marked as misplaced, refused at that use. The TYPE
 * itself is then removed: it has no C++ form of its own. Compilation calls
 * this once on the merged unit, before semantic analysis.
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  TypeDeclaration,
  TypeReference,
  VarDeclaration,
} from "./ast.js";
import { walkAST } from "../ast-utils.js";

/** The `REFERENCE TO ARRAY[..]` alias TYPEs of `unit`, by upper-cased name. */
function referenceArrayAliases(
  unit: CompilationUnit,
): Map<string, TypeReference> {
  const aliases = new Map<string, TypeReference>();
  for (const t of unit.types) {
    const def = t.definition;
    if (
      def.kind === "TypeReference" &&
      def.misplacedReferenceArray === true &&
      def.referenceKind === "reference_to" &&
      def.arrayDimensions !== undefined &&
      def.elementReferenceChain === undefined &&
      !def.name.toUpperCase().startsWith("__VLA_") &&
      t.defaultValue === undefined
    ) {
      aliases.set(t.name.toUpperCase(), def);
    }
  }
  return aliases;
}

/** The inline form of `alias` written at `use`; `misplaced` where it is refused. */
function inlineForm(
  alias: TypeReference,
  use: TypeReference,
  misplaced: boolean,
): TypeReference {
  const copy: TypeReference = {
    ...alias,
    arrayDimensions: alias.arrayDimensions!.map((d) => ({ ...d })),
    sourceSpan: use.sourceSpan,
  };
  if (misplaced) copy.misplacedReferenceArray = true;
  else delete copy.misplacedReferenceArray;
  return copy;
}

/** `type` names one of `aliases` with no reference level or dimension of its own. */
function plainUse(
  type: TypeReference,
  aliases: ReadonlyMap<string, TypeReference>,
): TypeReference | undefined {
  if (
    (type.referenceKind ?? "none") !== "none" ||
    type.referenceChain !== undefined ||
    type.arrayDimensions !== undefined
  ) {
    return undefined;
  }
  return aliases.get(type.name.toUpperCase());
}

/** A use of an alias the inline form is refused at (`POINTER TO RA`, `ARRAY OF RA`), else undefined. */
function misplacedUse(
  type: TypeReference,
  aliases: ReadonlyMap<string, TypeReference>,
): TypeReference | undefined {
  const named = aliases.get(type.name.toUpperCase());
  if (named !== undefined) return inlineForm(named, type, true);
  // Refused as the inline element is; named by the alias's element so it is not also undefined
  const element = aliases.get(type.elementTypeName?.toUpperCase() ?? "");
  if (element !== undefined) {
    return {
      ...type,
      elementTypeName: element.elementTypeName ?? element.name,
      misplacedReferenceArray: true,
    };
  }
  return undefined;
}

/**
 * Replace each use of a `REFERENCE TO ARRAY[..]` alias TYPE in `unit`, and of
 * one of `library` (by upper-cased name, a library's), by the inline form and
 * remove the unit's TYPE, kept in `referenceArrayAliases`. Mutates `unit`; a
 * unit with none is untouched.
 */
export function lowerReferenceArrayAliases(
  unit: CompilationUnit,
  library: ReadonlyMap<string, TypeReference> = new Map(),
): void {
  const own = referenceArrayAliases(unit);
  const declared = new Set(
    [...unit.types, ...unit.functionBlocks, ...unit.interfaces].map((d) =>
      d.name.toUpperCase(),
    ),
  );
  const aliases = new Map(own);
  // A library's, unless the unit declares the name
  for (const [name, def] of library) {
    if (!declared.has(name)) aliases.set(name, def);
  }
  if (aliases.size === 0) return;
  const isAlias = (t: TypeDeclaration): boolean =>
    own.get(t.name.toUpperCase()) === t.definition;
  walkAST(unit, (node: ASTNode) => {
    switch (node.kind) {
      case "VarDeclaration": {
        const decl = node as VarDeclaration;
        const alias = plainUse(decl.type, aliases);
        if (alias !== undefined) {
          decl.type = inlineForm(alias, decl.type, false);
          return;
        }
        decl.type = misplacedUse(decl.type, aliases) ?? decl.type;
        return;
      }
      case "FunctionDeclaration":
      case "MethodDeclaration": {
        const pou = node as FunctionDeclaration | MethodDeclaration;
        if (pou.returnType === undefined) return;
        pou.returnType =
          misplacedUse(pou.returnType, aliases) ?? pou.returnType;
        return;
      }
      case "PropertyDeclaration": {
        const prop = node as PropertyDeclaration;
        const alias = plainUse(prop.type, aliases);
        if (alias !== undefined) {
          prop.type = inlineForm(alias, prop.type, false);
          return;
        }
        prop.type = misplacedUse(prop.type, aliases) ?? prop.type;
        return;
      }
      case "TypeDeclaration": {
        const t = node as TypeDeclaration;
        if (t.definition.kind === "TypeReference" && !isAlias(t)) {
          t.definition = misplacedUse(t.definition, aliases) ?? t.definition;
        } else if (t.definition.kind === "ArrayDefinition") {
          const element = t.definition.elementType;
          t.definition.elementType = misplacedUse(element, aliases) ?? element;
        }
        return;
      }
      default:
        return;
    }
  });
  const removed = unit.types.filter(isAlias);
  if (removed.length > 0) {
    unit.referenceArrayAliases = [
      ...(unit.referenceArrayAliases ?? []),
      ...removed,
    ];
  }
  unit.types = unit.types.filter((t) => !isAlias(t));
}
