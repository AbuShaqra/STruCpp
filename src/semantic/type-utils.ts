// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Shared Type Utilities
 *
 * Single source of truth for IEC 61131-3 type data, compatibility logic,
 * and member resolution. Pure functions and constant data — no classes, no state.
 *
 * Consolidates type information previously duplicated across:
 * - type-checker.ts (ELEMENTARY_TYPES, TYPE_CATEGORIES, areTypesCompatible)
 * - analyzer.ts (IEC_TYPE_BITS, resolveStructFieldType, resolveArrayElementType)
 * - codegen.ts (IEC_TYPE_BITS, IEC_TYPE_CAT, canImplicitWiden, resolveMemberType)
 */

import {
  blockNamed,
  typeNamed,
  declarationNamed,
} from "../frontend/declaration-index.js";
import type {
  AccessStep,
  IECType,
  ElementaryType,
  ArrayType,
  CompilationUnit,
  Expression,
  ReferenceKind,
  ReferenceType,
  StructType,
  EnumType,
  FunctionBlockType,
  TypeDeclaration,
  TypeDefinition,
  TypeReference,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { TypeConstraint } from "./std-function-registry.js";
import { IEC_BASE_TYPES, lookupBaseType } from "./iec-types-data.js";

/**
 * Map an IEC type name to its canonical spelling, collapsing aliases
 * (`TIME_OF_DAY` → `TOD`, `DATE_AND_TIME` → `DT`). Returns the input
 * unchanged for non-elementary names. Pure passthrough for upper-cased
 * canonical names (saves the registry lookup).
 *
 * Used by assignability / implicit-conversion checks so callers don't
 * have to remember to normalise on every comparison.
 */
export function canonicalElementaryName(name: string): string {
  return lookupBaseType(name)?.name ?? name.toUpperCase();
}

/**
 * Canonical elementary types whose aliases (`TYPE MI : INT`, `TYPE S : STRING(10)`)
 * a REFERENCE TO or REF_TO binds: C++ holds such a variable as the raw value,
 * which a reference reaches as the IECVar / IECStringVar / IECWStringVar a
 * variable of the base is (`iec_var_at`).
 */
export const REFERABLE_ALIAS_BASES: ReadonlySet<string> = new Set([
  "BOOL",
  "CHAR",
  "WCHAR",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
  "REAL",
  "LREAL",
  "TIME",
  "LTIME",
  "DATE",
  "TOD",
  "DT",
  "LDATE",
  "LTOD",
  "LDT",
  "STRING",
  "WSTRING",
]);

// =============================================================================
// Elementary Type Data
// =============================================================================

/**
 * Built-in elementary types as `ElementaryType` AST nodes, indexed by
 * canonical name AND every alias the parser accepts.
 *
 * Source of truth is `IEC_BASE_TYPES` in `iec-types-data.ts` (also
 * shipped as `libs/iec-types.json`). This map is just an AST-shaped
 * projection: each entry borrows the `bits` field as `sizeBits`
 * (the IEC logical width — `1` for BOOL, `8` for SINT, …, `0` for
 * variable-width strings).
 *
 * Each alias gets its own row pointing at an ElementaryType whose
 * name matches the alias spelling — so callers that read back
 * `.name` get the same string they looked up with.
 */
export const ELEMENTARY_TYPES: Record<string, ElementaryType> = (() => {
  const out: Record<string, ElementaryType> = {};
  for (const t of IEC_BASE_TYPES) {
    out[t.name] = { typeKind: "elementary", name: t.name, sizeBits: t.bits };
    for (const alias of t.aliases) {
      out[alias] = {
        typeKind: "elementary",
        name: alias,
        sizeBits: t.bits,
      };
    }
  }
  return out;
})();

// =============================================================================
// Type Categories
// =============================================================================

/**
 * Type category for IEC 61131-3 generic types.
 */
export type TypeCategory =
  | "ANY"
  | "ANY_DERIVED"
  | "ANY_ELEMENTARY"
  | "ANY_MAGNITUDE"
  | "ANY_NUM"
  | "ANY_REAL"
  | "ANY_INT"
  | "ANY_BIT"
  | "ANY_STRING"
  | "ANY_DATE";

/**
 * Map of type names to their categories.
 */
export const TYPE_CATEGORIES: Record<string, TypeCategory[]> = {
  BOOL: ["ANY", "ANY_ELEMENTARY", "ANY_BIT"],
  BYTE: ["ANY", "ANY_ELEMENTARY", "ANY_BIT"],
  WORD: ["ANY", "ANY_ELEMENTARY", "ANY_BIT"],
  DWORD: ["ANY", "ANY_ELEMENTARY", "ANY_BIT"],
  LWORD: ["ANY", "ANY_ELEMENTARY", "ANY_BIT"],
  __XWORD: ["ANY", "ANY_ELEMENTARY", "ANY_BIT"],
  SINT: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_INT"],
  INT: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_INT"],
  DINT: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_INT"],
  LINT: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_INT"],
  USINT: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_INT"],
  UINT: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_INT"],
  UDINT: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_INT"],
  ULINT: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_INT"],
  REAL: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_REAL"],
  LREAL: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_NUM", "ANY_REAL"],
  TIME: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_DATE"],
  LTIME: ["ANY", "ANY_ELEMENTARY", "ANY_MAGNITUDE", "ANY_DATE"],
  DATE: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  TOD: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  TIME_OF_DAY: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  DT: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  DATE_AND_TIME: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  LDATE: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  LTOD: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  LTIME_OF_DAY: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  LDT: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  LDATE_AND_TIME: ["ANY", "ANY_ELEMENTARY", "ANY_DATE"],
  CHAR: ["ANY", "ANY_ELEMENTARY"],
  WCHAR: ["ANY", "ANY_ELEMENTARY"],
  STRING: ["ANY", "ANY_ELEMENTARY", "ANY_STRING"],
  WSTRING: ["ANY", "ANY_ELEMENTARY", "ANY_STRING"],
};

/** A temporal type and the long form it converts to implicitly (Ed. 3). */
const LONG_TEMPORAL: Record<string, string> = {
  TIME: "LTIME",
  DATE: "LDATE",
  TOD: "LTOD",
  DT: "LDT",
};

/**
 * Widening category groups for implicit conversion checks.
 * Types in the same group can be widened to a wider type in the same group.
 */
const WIDENING_CATEGORY: Record<string, string> = {
  BOOL: "BIT",
  BYTE: "BIT",
  WORD: "BIT",
  DWORD: "BIT",
  LWORD: "BIT",
  // __XWORD is a platform-width address type. We model it as a 64-bit
  // bit-string for category purposes (its sizeBits is 64); the explicit
  // free-conversion rule in isImplicitlyConvertible keeps address round-trips
  // (ADR()/REF_LINK() into integers/pointers) warning-free.
  __XWORD: "BIT",
  SINT: "SINT",
  INT: "SINT",
  DINT: "SINT",
  LINT: "SINT",
  USINT: "UINT",
  UINT: "UINT",
  UDINT: "UINT",
  ULINT: "UINT",
  REAL: "REAL",
  LREAL: "REAL",
};

// =============================================================================
// Type Data Accessors
// =============================================================================

/**
 * Get the bit width of an IEC elementary type by name.
 * Returns undefined for non-elementary or unknown types.
 */
export function getTypeBits(name: string): number | undefined {
  return ELEMENTARY_TYPES[name.toUpperCase()]?.sizeBits;
}

/** Types that support bit access (integer and bit types only — not REAL/LREAL). */
const BIT_ACCESSIBLE_TYPES: Record<string, number> = {
  BOOL: 1,
  BYTE: 8,
  WORD: 16,
  DWORD: 32,
  LWORD: 64,
  SINT: 8,
  INT: 16,
  DINT: 32,
  LINT: 64,
  USINT: 8,
  UINT: 16,
  UDINT: 32,
  ULINT: 64,
};

/**
 * Get the bit width for bit access validation.
 * Returns undefined for types that don't support bit access (REAL, STRING, etc.).
 */
export function getBitAccessWidth(name: string): number | undefined {
  return BIT_ACCESSIBLE_TYPES[name.toUpperCase()];
}

/**
 * Get the primary widening category for an IEC type.
 * Returns "BIT", "SINT", "UINT", or "REAL" — or undefined for non-elementary types.
 */
export function getTypeCategory(name: string): string | undefined {
  return WIDENING_CATEGORY[name.toUpperCase()];
}

// =============================================================================
// Category Matching
// =============================================================================

/**
 * Check if a type belongs to a given IEC type category.
 */
export function isTypeInCategory(
  type: IECType,
  category: TypeCategory,
): boolean {
  if (type.typeKind !== "elementary") {
    return category === "ANY" || category === "ANY_DERIVED";
  }

  const elemType = type as ElementaryType;
  const categories = TYPE_CATEGORIES[elemType.name];
  return categories?.includes(category) ?? false;
}

/** The IEC generic type-group names (ANY, ANY_BIT, ANY_NUM, ...). */
const GENERIC_TYPE_NAMES: ReadonlySet<string> = new Set([
  "ANY",
  "ANY_DERIVED",
  "ANY_ELEMENTARY",
  "ANY_MAGNITUDE",
  "ANY_NUM",
  "ANY_REAL",
  "ANY_INT",
  "ANY_BIT",
  "ANY_STRING",
  "ANY_DATE",
]);

/**
 * Whether a resolved type is one of the IEC generic type groups rather than a
 * concrete type. Overloaded standard functions are published with one of these
 * as their declared return type (e.g. NOT -> ANY_BIT); such a result must be
 * refined to a concrete type at the call site before it can be used.
 */
export function isGenericGroupType(type: IECType): boolean {
  return (
    type.typeKind === "elementary" &&
    GENERIC_TYPE_NAMES.has((type as ElementaryType).name.toUpperCase())
  );
}

/**
 * Check if a type name matches a StdFunctionRegistry TypeConstraint.
 */
export function matchesConstraint(
  typeName: string,
  constraint: TypeConstraint,
): boolean {
  const upper = typeName.toUpperCase();

  // "specific" constraints are checked by the caller against specificType
  if (constraint === "specific") return true;

  // "BOOL" is a special single-type constraint
  if (constraint === "BOOL") return upper === "BOOL";

  // Map constraint to TypeCategory and check membership
  const elem = ELEMENTARY_TYPES[upper];
  if (!elem) {
    // Non-elementary types match ANY and ANY_DERIVED
    return constraint === "ANY" || (constraint as string) === "ANY_DERIVED";
  }

  const categories = TYPE_CATEGORIES[upper];
  if (!categories) return constraint === "ANY";

  // TypeConstraint values map directly to TypeCategory values
  return categories.includes(constraint as TypeCategory);
}

// =============================================================================
// Type Compatibility
// =============================================================================

/**
 * Check if a source type can be assigned to a target type.
 * Allows same type, widening conversions within numeric types,
 * and cross-category promotions (BIT→INT, INT→REAL).
 */
export function isAssignable(target: IECType, source: IECType): boolean {
  // Same typeKind check
  if (target.typeKind !== source.typeKind) {
    // Allow elementary-to-elementary only
    if (target.typeKind !== "elementary" || source.typeKind !== "elementary") {
      return false;
    }
  }

  if (target.typeKind === "elementary" && source.typeKind === "elementary") {
    const t = target as ElementaryType;
    const s = source as ElementaryType;

    // Resolve aliases (TIME_OF_DAY ↔ TOD, DATE_AND_TIME ↔ DT) before
    // comparison so the parser/AST tag form doesn't matter.
    const tCanon = canonicalElementaryName(t.name);
    const sCanon = canonicalElementaryName(s.name);

    // Same canonical type is always assignable
    if (tCanon === sCanon) return true;

    // Use implicit conversion check (includes widening + cross-category)
    return (
      isImplicitlyConvertible(sCanon, tCanon) ||
      isUnsignedToWiderSigned(sCanon, tCanon)
    );
  }

  // For reference types, check referenced type compatibility
  if (target.typeKind === "reference" && source.typeKind === "reference") {
    const tRef = target as ReferenceType;
    const sRef = source as ReferenceType;
    return isAssignable(tRef.referencedType, sRef.referencedType);
  }

  // For other types (struct, array, FB), require exact match
  return JSON.stringify(target) === JSON.stringify(source);
}

/**
 * An unsigned integer into a wider signed one (USINT to INT, DINT or LINT, UINT
 * to DINT or LINT, UDINT to LINT): implicit in Ed. 3 Figures 11 and 12, as it
 * keeps every value. Only assignment checks use it; codegen casts are unchanged.
 */
export function isUnsignedToWiderSigned(
  source: string,
  target: string,
): boolean {
  const s = source.toUpperCase();
  const t = target.toUpperCase();
  const sBits = ELEMENTARY_TYPES[s]?.sizeBits;
  const tBits = ELEMENTARY_TYPES[t]?.sizeBits;
  return (
    WIDENING_CATEGORY[s] === "UINT" &&
    WIDENING_CATEGORY[t] === "SINT" &&
    sBits !== undefined &&
    tBits !== undefined &&
    tBits > sBits
  );
}

/**
 * Check if a source type name can be implicitly converted to a target type name.
 * Covers CODESYS rules:
 * - Same-category widening (BYTE→DWORD, INT→DINT, REAL→LREAL)
 * - BIT→INT crossover (BYTE→INT, WORD→DINT)
 * - Integer/BIT→REAL promotion (INT→REAL, BYTE→REAL)
 */
export function isImplicitlyConvertible(
  source: string,
  target: string,
): boolean {
  const s = source.toUpperCase();
  const t = target.toUpperCase();
  if (s === t) return true;

  // Ed. 3 implicit conversion of a duration or instant to its long form
  if (LONG_TEMPORAL[s] === t) return true;

  // __XWORD is a platform-width address type (CODESYS __XWORD semantics).
  // It is freely convertible — in either direction, without a narrowing
  // warning — with any bit-string or integer type, since ADR()/REF_LINK()
  // produce __XWORD and that address is routinely stored into BYTE/DWORD/...
  // and back. POINTER/REF assignments are handled separately by the caller.
  if (s === "__XWORD" || t === "__XWORD") {
    const other = s === "__XWORD" ? t : s;
    const otherCat = WIDENING_CATEGORY[other];
    if (otherCat === "BIT" || otherCat === "SINT" || otherCat === "UINT")
      return true;
  }

  const sBits = ELEMENTARY_TYPES[s]?.sizeBits;
  const tBits = ELEMENTARY_TYPES[t]?.sizeBits;
  const sCat = WIDENING_CATEGORY[s];
  const tCat = WIDENING_CATEGORY[t];

  if (sBits === undefined || tBits === undefined || !sCat || !tCat)
    return false;

  // Same category, wider target
  if (sCat === tCat && tBits >= sBits) return true;

  // BIT → signed/unsigned integer (CODESYS: BYTE→INT)
  if (sCat === "BIT" && (tCat === "SINT" || tCat === "UINT") && tBits >= sBits)
    return true;

  // Integer/unsigned → BIT (CODESYS: INT→DWORD when target is wide enough)
  if ((sCat === "SINT" || sCat === "UINT") && tCat === "BIT" && tBits >= sBits)
    return true;

  // Integer/unsigned/BIT → REAL promotion
  if (
    (sCat === "SINT" || sCat === "UINT" || sCat === "BIT") &&
    tCat === "REAL" &&
    tBits >= sBits
  )
    return true;

  return false;
}

/**
 * Check if converting from source to target is a narrowing conversion.
 * A narrowing conversion loses precision or changes the value range.
 */
export function isNarrowingConversion(target: string, source: string): boolean {
  const s = source.toUpperCase();
  const t = target.toUpperCase();
  if (s === t) return false;

  const sBits = ELEMENTARY_TYPES[s]?.sizeBits;
  const tBits = ELEMENTARY_TYPES[t]?.sizeBits;
  const sCat = WIDENING_CATEGORY[s];
  const tCat = WIDENING_CATEGORY[t];

  if (sBits === undefined || tBits === undefined || !sCat || !tCat)
    return false;

  // Same category, narrower target
  if (sCat === tCat && tBits < sBits) return true;

  // REAL → INT is always narrowing
  if (sCat === "REAL" && (tCat === "SINT" || tCat === "UINT" || tCat === "BIT"))
    return true;

  // Signed ↔ Unsigned of same width is narrowing (different value range)
  if (
    ((sCat === "SINT" && tCat === "UINT") ||
      (sCat === "UINT" && tCat === "SINT")) &&
    tBits <= sBits
  )
    return true;

  // INT → BIT is narrowing when target is smaller
  if ((sCat === "SINT" || sCat === "UINT") && tCat === "BIT" && tBits <= sBits)
    return true;

  // BIT → INT narrowing when target is smaller
  if (sCat === "BIT" && (tCat === "SINT" || tCat === "UINT") && tBits < sBits)
    return true;

  // INT/UINT → REAL is narrowing when target bits < source bits (e.g., ULINT→REAL)
  if (
    (sCat === "SINT" || sCat === "UINT" || sCat === "BIT") &&
    tCat === "REAL" &&
    tBits < sBits
  )
    return true;

  return false;
}

/**
 * Get the common (wider) type for binary expressions.
 * Returns undefined if the types are incompatible for arithmetic.
 */
export function getCommonType(a: IECType, b: IECType): IECType | undefined {
  if (a.typeKind !== "elementary" || b.typeKind !== "elementary") {
    return undefined;
  }

  const aElem = a as ElementaryType;
  const bElem = b as ElementaryType;

  // Same type
  if (aElem.name === bElem.name) return a;

  // A temporal type and its long form: the long form
  const aName = canonicalElementaryName(aElem.name);
  const bName = canonicalElementaryName(bElem.name);
  if (LONG_TEMPORAL[aName] === bName) return b;
  if (LONG_TEMPORAL[bName] === aName) return a;

  const aCat = WIDENING_CATEGORY[aElem.name];
  const bCat = WIDENING_CATEGORY[bElem.name];
  if (!aCat || !bCat) return undefined;

  // REAL types are wider than INT types
  if (aElem.name === "LREAL" || bElem.name === "LREAL") {
    return ELEMENTARY_TYPES["LREAL"];
  }
  if (aElem.name === "REAL" || bElem.name === "REAL") {
    return ELEMENTARY_TYPES["REAL"];
  }

  // Use canonical bit widths from ELEMENTARY_TYPES
  const aBits = ELEMENTARY_TYPES[aElem.name]?.sizeBits ?? aElem.sizeBits;
  const bBits = ELEMENTARY_TYPES[bElem.name]?.sizeBits ?? bElem.sizeBits;

  // Both must be in compatible numeric categories
  const aCategories = TYPE_CATEGORIES[aElem.name];
  const bCategories = TYPE_CATEGORIES[bElem.name];
  if (!aCategories || !bCategories) return undefined;

  const aIsNum = aCategories.includes("ANY_NUM");
  const bIsNum = bCategories.includes("ANY_NUM");
  const aIsBit = aCategories.includes("ANY_BIT");
  const bIsBit = bCategories.includes("ANY_BIT");

  // Both numeric → return the wider one
  if (aIsNum && bIsNum) {
    return aBits >= bBits ? a : b;
  }

  // BIT + NUM → promote BIT to the numeric type (or wider)
  if (aIsBit && bIsNum) return b;
  if (bIsBit && aIsNum) return a;

  // Both BIT → return wider
  if (aIsBit && bIsBit) {
    return aBits >= bBits ? a : b;
  }

  return undefined;
}

// =============================================================================
// Member Resolution
// =============================================================================

/**
 * The declaration of a struct, FB or program member, looked up in the AST.
 */
/**
 * The first EXTENDS ancestor of function block `typeName` (declared in `ast`)
 * that `ast` does not declare: a library block it extends. Undefined when
 * `typeName` is not declared here or its whole chain is.
 */
export function undeclaredFbAncestor(
  typeName: string,
  ast: CompilationUnit,
): string | undefined {
  const seen = new Set<string>();
  let current: string | undefined = typeName.toUpperCase();
  let declared = false;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const upper: string = current;
    const fb = blockNamed(ast, upper);
    if (!fb) return declared ? upper : undefined;
    declared = true;
    current = fb.extends?.toUpperCase();
  }
  return undefined;
}

export function resolveFieldDeclaration(
  typeName: string,
  fieldName: string,
  ast: CompilationUnit,
): VarDeclaration | undefined {
  const typeUpper = typeName.toUpperCase();
  const fieldUpper = fieldName.toUpperCase();
  const named = (decl: VarDeclaration): boolean =>
    decl.names.some((name) => name.toUpperCase() === fieldUpper);

  // Struct type definitions
  const struct = typeNamed(ast, typeUpper)?.definition;
  if (struct?.kind === "StructDefinition") {
    const field = struct.fields.find(named);
    if (field) return field;
  }

  // FB members, then the members each EXTENDS ancestor adds
  const seen = new Set<string>();
  let fbName: string | undefined = typeUpper;
  while (fbName !== undefined && !seen.has(fbName)) {
    seen.add(fbName);
    const upper: string = fbName;
    const fb = blockNamed(ast, upper);
    if (!fb) break;
    for (const block of fb.varBlocks) {
      const decl = block.declarations.find(named);
      if (decl) return decl;
    }
    fbName = fb.extends?.toUpperCase();
  }

  // Program members (instance member access)
  const prog = declarationNamed(ast.programs, typeUpper);
  if (prog) {
    for (const block of prog.varBlocks) {
      const decl = block.declarations.find(named);
      if (decl) return decl;
    }
  }

  return undefined;
}

/** The declared type of whatever an access path lands on. */
export type AccessType = Pick<TypeReference, "name" | "referenceKind"> &
  Partial<
    Pick<
      TypeReference,
      | "referenceChain"
      | "arrayDimensions"
      | "elementTypeName"
      | "elementReferenceChain"
      | "maxLength"
      | "elementMaxLength"
      | "anyConstraint"
      | "resultRefersTo"
    >
  >;

/** What a member lookup needs to know about the member it finds. */
export interface MemberDeclaration {
  type: AccessType;
}

/** How an access path finds members and array elements. */
export interface AccessLookup {
  /** One member of a struct, FB or program type. */
  field(typeName: string, fieldName: string): MemberDeclaration | undefined;
  /** The element type of a named ARRAY type. */
  arrayElement(typeName: string): AccessType | undefined;
  /** The TypeReference a plain TYPE alias names, when aliases are followed. */
  typeAlias?(typeName: string): AccessType | undefined;
  /** `s[i]` is a BYTE or WORD, not a CHAR or WCHAR (feature string_byte_index). */
  stringUnits?: () => boolean;
}

/** The type of `s[i]` for a STRING or WSTRING. */
export function stringElementName(
  string: "STRING" | "WSTRING",
  units: boolean,
): string {
  if (string === "STRING") return units ? "BYTE" : "CHAR";
  return units ? "WORD" : "WCHAR";
}

function referenceLevels(type: AccessType): ReferenceKind[] {
  if (type.referenceChain) return type.referenceChain;
  return type.referenceKind === undefined || type.referenceKind === "none"
    ? []
    : [type.referenceKind];
}

/** `type` with its outermost reference level removed. */
export function dereferenced(type: AccessType): AccessType {
  const rest = referenceLevels(type).slice(1);
  const next: AccessType = { ...type, referenceKind: rest[0] ?? "none" };
  if (rest.length > 1) next.referenceChain = rest;
  else delete next.referenceChain;
  return next;
}

/** The type of an element of the array `type`. */
export function elementOf(
  type: AccessType,
  lookup: AccessLookup,
): AccessType | undefined {
  if (
    type.arrayDimensions !== undefined &&
    type.elementTypeName !== undefined
  ) {
    const chain = type.elementReferenceChain ?? [];
    return {
      name: type.elementTypeName,
      referenceKind: chain[0] ?? "none",
      ...(chain.length > 1 ? { referenceChain: chain } : {}),
      ...(type.elementMaxLength !== undefined
        ? { maxLength: type.elementMaxLength }
        : {}),
    };
  }
  const element = lookup.arrayElement(type.name);
  // An ARRAY[*] carries its element's reference levels on the array itself.
  const chain = type.elementReferenceChain;
  if (element === undefined || chain === undefined) return element;
  return {
    name: element.name,
    referenceKind: chain[0] ?? "none",
    ...(chain.length > 1 ? { referenceChain: chain } : {}),
  };
}

/**
 * The declared type an access path lands on: for `s.inner.r`, `arr[1]` or
 * `p^.x`, starting from the declared type of the base variable. Undefined
 * when a step cannot be resolved.
 */
export function resolveAccessType(
  base: AccessType,
  expr: VariableExpression,
  lookup: AccessLookup,
): AccessType | undefined {
  const steps: AccessStep[] = expr.accessChain ?? [
    ...(expr.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: expr.subscripts }]
      : []),
    ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ...(expr.isDereference ? [{ kind: "dereference" as const }] : []),
  ];
  // A plain TYPE alias naming another type is followed first.
  const unaliased = (type: AccessType): AccessType => {
    let cur = type;
    const seenAlias = new Set<string>();
    for (let depth = 0; depth < 32; depth++) {
      if (
        (cur.referenceKind ?? "none") !== "none" ||
        cur.arrayDimensions !== undefined
      ) {
        break;
      }
      const upper: string = cur.name.toUpperCase();
      if (seenAlias.has(upper)) break;
      const alias = lookup.typeAlias?.(cur.name);
      if (alias === undefined) break;
      seenAlias.add(upper);
      cur = { ...alias };
    }
    return cur;
  };
  let current: AccessType | undefined = base;
  for (const step of steps) {
    if (current === undefined) return undefined;
    let cur: AccessType = unaliased(current);
    // A REFERENCE TO is used as its target.
    if (step.kind !== "dereference" && cur.referenceKind === "reference_to") {
      cur = unaliased(dereferenced(cur));
    }
    if (step.kind === "dereference") {
      // `rp^` of a REFERENCE TO a pointer: the pointer it refers to
      if (referenceLevels(cur)[0] === "reference_to") {
        cur = unaliased(dereferenced(cur));
      }
      const outer = referenceLevels(cur)[0];
      if (outer !== "pointer_to" && outer !== "ref_to") return undefined;
      cur = dereferenced(cur);
    } else if (cur.referenceKind === "pointer_to") {
      // `p[i]`: pointer arithmetic reaches the pointer's target type.
      if (step.kind !== "subscript") return undefined;
      cur = dereferenced(cur);
    } else if (cur.referenceKind !== "none") {
      return undefined;
    } else if (step.kind === "subscript") {
      const upper: string = cur.name.toUpperCase();
      if (upper === "STRING" || upper === "WSTRING") {
        const name = stringElementName(upper, lookup.stringUnits?.() === true);
        cur = { name, referenceKind: "none" };
      } else {
        const element = elementOf(cur, lookup);
        if (element === undefined) return undefined;
        cur = element;
      }
    } else {
      const field = lookup.field(cur.name, step.name);
      if (field === undefined) return undefined;
      cur = field.type;
    }
    current = cur;
  }
  return current;
}

/**
 * Resolve the type of a struct or FB field by looking up the type definition in the AST.
 */
export function resolveFieldType(
  typeName: string,
  fieldName: string,
  ast: CompilationUnit,
): string | undefined {
  return resolveFieldDeclaration(typeName, fieldName, ast)?.type.name;
}

/** `__VLA_<rank>D_<ElementType>`, the AST builder's name for an `ARRAY [*]`. */
const VLA_NAME = /^__VLA_\d+D_(.+)$/;

/** The element type of a named ARRAY type (or alias of one), with its reference levels. */
export function resolveArrayElementAccessType(
  typeName: string,
  ast: CompilationUnit,
  depth = 0,
): AccessType | undefined {
  if (depth >= MAX_TYPE_ALIAS_DEPTH) return undefined;
  const typeUpper = typeName.toUpperCase();
  const vla = VLA_NAME.exec(typeUpper);
  if (vla) return { name: vla[1]!, referenceKind: "none" };
  const definition = typeNamed(ast, typeUpper)?.definition;
  if (definition?.kind === "ArrayDefinition") return definition.elementType;
  return definition?.kind === "TypeReference"
    ? resolveArrayElementAccessType(definition.name, ast, depth + 1)
    : undefined;
}

/** An `AccessLookup` over this compile's AST. */
export function astAccessLookup(ast: CompilationUnit): AccessLookup {
  return {
    field: (typeName, fieldName) =>
      resolveFieldDeclaration(typeName, fieldName, ast),
    arrayElement: (typeName) => resolveArrayElementAccessType(typeName, ast),
    typeAlias: (typeName) => {
      const upper = typeName.toUpperCase();
      const def = typeNamed(ast, upper)?.definition;
      return def?.kind === "TypeReference" ? def : undefined;
    },
  };
}

/**
 * Resolve the element type of an array type.
 * Handles __INLINE_ARRAY_* and __VLA_*D_* internal types, user-defined array
 * TYPE definitions, and aliases that eventually name one.
 */
export function resolveArrayElementType(
  typeName: string,
  ast: CompilationUnit,
  depth = 0,
): string | undefined {
  if (depth >= MAX_TYPE_ALIAS_DEPTH) return undefined;
  const typeUpper = typeName.toUpperCase();

  // Handle __INLINE_ARRAY_<ElementType> internal types
  if (typeUpper.startsWith("__INLINE_ARRAY_")) {
    return typeUpper.substring("__INLINE_ARRAY_".length);
  }

  const vla = VLA_NAME.exec(typeUpper);
  if (vla) return vla[1];

  // Check user-defined array type definitions
  for (const td of ast.types) {
    if (td.name.toUpperCase() !== typeUpper) continue;
    if (td.definition.kind === "ArrayDefinition") {
      return td.definition.elementType.name.toUpperCase();
    }
    if (td.definition.kind === "TypeReference") {
      // Alias — keep walking toward the underlying array, if any.
      return resolveArrayElementType(td.definition.name, ast, depth + 1);
    }
    return undefined;
  }

  return undefined;
}

/**
 * Evaluate a compile-time integer expression; undefined when it isn't one.
 *
 * Deliberately narrow — array bounds and similar declaration-time integers are
 * literals or a negated literal in practice, and anything else is better left
 * unresolved than guessed at.
 */
export function evalIntConst(e: unknown): number | undefined {
  if (e === null || e === undefined || typeof e !== "object") return undefined;
  const expr = e as {
    kind?: string;
    value?: unknown;
    operand?: unknown;
    operator?: string;
  };
  if (expr.kind === "LiteralExpression") {
    if (typeof expr.value === "number") return expr.value;
    if (typeof expr.value === "bigint") {
      const n = Number(expr.value);
      if (Number.isSafeInteger(n)) return n;
    }
  }
  if (expr.kind === "UnaryExpression" && expr.operator === "-") {
    const inner = evalIntConst(expr.operand);
    return inner === undefined ? undefined : -inner;
  }
  return undefined;
}

/**
 * The base an enumeration without a declared one is stored as: INT, or DINT
 * when a value lies outside the INT range or is not a constant this can fold.
 * Implicit values continue from the previous member, as in C++.
 */
export function implicitEnumBaseName(
  members: ReadonlyArray<{ value?: unknown }>,
): "INT" | "DINT" {
  let next = 0;
  for (const member of members) {
    const value =
      member.value === undefined ? next : evalIntConst(member.value);
    if (value === undefined || value < -32768 || value > 32767) return "DINT";
    next = value + 1;
  }
  return "INT";
}

/** One declared array dimension; `null` when its extent isn't known statically. */
export type ArrayDimExtent = { start: number; end: number } | null;

/** The declared shape of an array type: its dimensions and element type name. */
export interface ArrayShape {
  /** One entry per dimension. `null` for a variable-length (`ARRAY[*]`) or
   *  non-constant bound — the rank is still known, the extent isn't. */
  dims: ArrayDimExtent[];
  elementTypeName: string;
  /** Set when the elements are pointers or references to `elementTypeName`. */
  elementIsReference?: true;
}

/** Guard against a cyclic alias chain while resolving a type name. */
export const MAX_TYPE_ALIAS_DEPTH = 32;

/**
 * Resolve the declared shape of an array-typed reference, following type
 * aliases. Returns undefined when the reference is not an array.
 *
 * Covers both spellings: an inline `ARRAY[…] OF T` (whose bounds the AST builder
 * has already resolved onto the TypeReference) and a named ARRAY type.
 */
export function resolveArrayShape(
  type: {
    name: string;
    arrayDimensions?: Array<{ start: number; end: number }>;
    elementTypeName?: string;
    elementReferenceChain?: readonly ReferenceKind[];
  },
  ast: CompilationUnit,
): ArrayShape | undefined {
  if (type.arrayDimensions && type.arrayDimensions.length > 0) {
    return {
      dims: type.arrayDimensions.map((d) => ({ start: d.start, end: d.end })),
      elementTypeName: type.elementTypeName ?? "",
      ...((type.elementReferenceChain?.length ?? 0) > 0
        ? { elementIsReference: true as const }
        : {}),
    };
  }
  return resolveArrayShapeByName(type.name, ast);
}

/**
 * Resolve the declared shape of a named type, following alias chains.
 * Returns undefined when the name doesn't (transitively) name an array.
 */
export function resolveArrayShapeByName(
  typeName: string,
  ast: CompilationUnit,
  depth = 0,
): ArrayShape | undefined {
  if (depth >= MAX_TYPE_ALIAS_DEPTH) return undefined;
  const upper = typeName.toUpperCase();

  // Internal marker for an inline array whose bounds live on the declaration;
  // the rank isn't recoverable from the name alone.
  if (upper.startsWith("__INLINE_ARRAY_")) return undefined;

  for (const td of ast.types) {
    if (td.name.toUpperCase() !== upper) continue;
    const def = td.definition;
    if (def.kind === "ArrayDefinition") {
      return {
        dims: def.dimensions.map((d) => {
          if (d.isVariableLength) return null;
          const start = evalIntConst(d.start);
          const end = evalIntConst(d.end);
          return start === undefined || end === undefined
            ? null
            : { start, end };
        }),
        elementTypeName: def.elementType.name,
        ...((def.elementType.referenceKind ?? "none") !== "none"
          ? { elementIsReference: true as const }
          : {}),
      };
    }
    if (def.kind === "TypeReference") {
      // Alias — keep walking toward the underlying array, if any.
      return resolveArrayShapeByName(def.name, ast, depth + 1);
    }
    return undefined;
  }
  return undefined;
}

/** How many lists deep an initializer nests (`[[1, 2], [3]]`: 2); 0 for any other value. */
export function arrayListDepth(value: Expression): number {
  if (value.kind !== "ArrayLiteralExpression") return 0;
  return 1 + Math.max(0, ...value.elements.map(arrayListDepth));
}

/** Number of elements a dimension holds, or undefined when its extent is unknown. */
export function arrayDimSize(dim: ArrayDimExtent): number | undefined {
  if (!dim) return undefined;
  const size = dim.end - dim.start + 1;
  return size >= 0 ? size : undefined;
}

/** Total element count across every dimension, or undefined if any is unknown. */
export function arrayTotalSize(dims: ArrayDimExtent[]): number | undefined {
  let total = 1;
  for (const d of dims) {
    const size = arrayDimSize(d);
    if (size === undefined) return undefined;
    total *= size;
  }
  return total;
}

// =============================================================================
// Display Helper
// =============================================================================

/**
 * Get a display name for an IECType.
 */
export function typeName(type: IECType): string {
  switch (type.typeKind) {
    case "elementary":
      return (type as ElementaryType).name;
    case "array":
      return "ARRAY";
    case "struct":
      return (type as StructType).name;
    case "enum":
      return (type as EnumType).name;
    case "reference":
      return `REF_TO ${typeName((type as ReferenceType).referencedType)}`;
    case "functionBlock":
      return (type as FunctionBlockType).name;
    default:
      return type.typeKind;
  }
}

// =============================================================================
// Enum Member Reverse Lookup
// =============================================================================

/**
 * Entry in the enum member reverse map.
 * `typeName` is the owning enum's original-case name, or `null` when the
 * member appears in more than one enum (ambiguous).
 * `conflictingTypes` lists all enum types that define this member (only
 * populated when ambiguous, for error messages).
 */
export interface EnumMemberEntry {
  typeName: string | null;
  conflictingTypes: string[];
}

/**
 * `own` (the map of this compile's enumerations) with the members of library
 * enumerations added: only those no name of `taken` (this compile's
 * declarations and enumeration members) is, each member ambiguous only among
 * the libraries that declare it. A declaration of the sources always wins.
 */
export function withLibraryEnumMembers(
  own: Map<string, EnumMemberEntry>,
  libraryEnums: Iterable<LibraryEnumValues>,
  taken: ReadonlySet<string>,
): Map<string, EnumMemberEntry> {
  const library = buildEnumMemberMap(
    firstLibraryValues(libraryEnums).map((e) => ({
      name: e.name,
      members: e.members.filter(
        (m) => !taken.has(m.toUpperCase()) && !own.has(m.toUpperCase()),
      ),
    })),
  );
  const merged = new Map(own);
  for (const [name, entry] of library) merged.set(name, entry);
  return merged;
}

/** Whether a bare value never means `declaration`'s, an enumeration, not even where its type is expected. */
export function reachedOnlyQualified(declaration: object | undefined): boolean {
  const type = declaration as
    | { qualifiedOnly?: true; valuesByType?: true }
    | undefined;
  return type?.qualifiedOnly === true && type.valuesByType !== true;
}

/** An enumeration of a library, by its emitted name and the one it is declared under. */
export interface LibraryEnumValues {
  name: string;
  members: string[];
  declaredName?: string;
}

/**
 * Of several libraries' enumerations declared under one name, a bare value
 * is the first library's that has it, as the bare TYPE name is.
 */
export function firstLibraryValues(
  enums: Iterable<LibraryEnumValues>,
): LibraryEnumValues[] {
  const taken = new Set<string>();
  return [...enums].map((e) => {
    const declared = (e.declaredName ?? e.name).toUpperCase();
    const members = e.members.filter(
      (m) => !taken.has(`${declared}.${m.toUpperCase()}`),
    );
    for (const m of members) taken.add(`${declared}.${m.toUpperCase()}`);
    return { ...e, members };
  });
}

/**
 * Upper-cased names a compile declares that a library enumeration value must
 * not take: globals (CONFIGURATION ones included), POUs, types and the values
 * of its own enumerations.
 */
export function sourceNamesOverLibraryEnums(ast: CompilationUnit): Set<string> {
  const names = new Set<string>();
  for (const d of [
    ...ast.programs,
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.interfaces,
    ...ast.types,
  ]) {
    names.add(d.name.toUpperCase());
  }
  for (const t of ast.types) {
    if (t.definition.kind !== "EnumDefinition") continue;
    // An inline enumeration's values are names of its own POU only
    if (t.qualifiedOnly === true || t.inline?.owner !== undefined) continue;
    for (const m of t.definition.members) names.add(m.name.toUpperCase());
  }
  for (const b of [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ]) {
    for (const d of b.declarations) {
      for (const n of d.names) names.add(n.toUpperCase());
    }
  }
  return names;
}

/**
 * Build a reverse lookup map from enum member names to their owning enum type.
 * When a member name exists in multiple enum types the entry is marked
 * ambiguous (`typeName: null`) and `conflictingTypes` lists all owners.
 *
 * @param enumTypes Iterable of `{ name, members }` descriptors.
 *   `name` is the original-case enum type name; `members` are the
 *   original-case member names.
 * @returns Map keyed by uppercase member name.
 */
export function buildEnumMemberMap(
  enumTypes: Iterable<{ name: string; members: string[] }>,
): Map<string, EnumMemberEntry> {
  const map = new Map<string, EnumMemberEntry>();
  for (const enumType of enumTypes) {
    for (const member of enumType.members) {
      const key = member.toUpperCase();
      const existing = map.get(key);
      if (existing) {
        // Mark ambiguous and track all conflicting types
        existing.typeName = null;
        if (!existing.conflictingTypes.includes(enumType.name)) {
          existing.conflictingTypes.push(enumType.name);
        }
      } else {
        map.set(key, {
          typeName: enumType.name,
          conflictingTypes: [enumType.name],
        });
      }
    }
  }
  return map;
}

/**
 * Render an IECType as a short human-readable string for diagnostic
 * messages. Names the offending type without leaking internal field
 * structure: "INT", "STRUCT 'MyType'", "ARRAY", "REF_TO INT", etc.
 *
 * Falls back to the typeKind tag if the variant carries no name.
 */
export function describeType(t: IECType): string {
  switch (t.typeKind) {
    case "elementary":
      return (t as ElementaryType).name;
    case "struct":
      return `STRUCT '${(t as StructType).name}'`;
    case "enum":
      return `ENUM '${(t as EnumType).name}'`;
    case "functionBlock":
      return `FUNCTION_BLOCK '${(t as FunctionBlockType).name}'`;
    case "array":
      return `ARRAY OF ${describeType((t as ArrayType).elementType)}`;
    case "reference":
      return `REF_TO ${describeType((t as ReferenceType).referencedType)}`;
    default:
      return t.typeKind;
  }
}

/**
 * The type names a declaration holds by value: its own type, or an inline
 * array's element type. A POINTER TO, REF_TO or REFERENCE TO holds nothing by
 * value (a declared class is enough for it), so it gives none.
 */
export function typeNamesHeldByValue(typeRef: TypeReference): string[] {
  if (typeRef.referenceKind !== "none") return [];
  if (typeRef.elementTypeName !== undefined) {
    return (typeRef.elementReferenceChain?.length ?? 0) > 0
      ? []
      : [typeRef.elementTypeName];
  }
  return [typeRef.name];
}

/**
 * Upper-case names of the user TYPEs that hold a function block by value,
 * directly or through other user types: a STRUCT with an FB field, an ARRAY OF
 * an FB, a STRUCT holding such a STRUCT, an alias of one. An FB is whatever
 * `isFunctionBlock` says (user FBs and library FBs such as TON). The C++ of
 * such a type needs the FB class complete, so codegen emits it after the FB
 * classes ("late" types), and a CONFIGURATION VAR_GLOBAL cannot hold one.
 */
export function typesHoldingFunctionBlocks(
  types: readonly TypeDeclaration[],
  isFunctionBlock: (upperName: string) => boolean,
): Set<string> {
  const held = new Map<string, string[]>();
  for (const t of types) {
    held.set(
      t.name.toUpperCase(),
      typeNamesHeldByTypeDefinition(t.definition).map((n) => n.toUpperCase()),
    );
  }
  const late = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const [name, names] of held) {
      if (late.has(name)) continue;
      if (names.some((n) => late.has(n) || isFunctionBlock(n))) {
        late.add(name);
        grew = true;
      }
    }
  }
  return late;
}

/** The type names a TYPE definition holds by value (see typeNamesHeldByValue). */
export function typeNamesHeldByTypeDefinition(def: TypeDefinition): string[] {
  switch (def.kind) {
    case "StructDefinition":
      // A field inherited from a library STRUCT starts from a value of it
      return def.fields.flatMap((f) => [
        ...typeNamesHeldByValue(f.type),
        ...(f.libraryDefault !== undefined ? [f.libraryDefault.struct] : []),
      ]);
    case "ArrayDefinition":
      return typeNamesHeldByValue(def.elementType);
    case "TypeReference":
      return typeNamesHeldByValue(def);
    default:
      return [];
  }
}

/**
 * The enumeration `type` is: itself, or the one a chain of plain aliases
 * (`TYPE E2A : E2;`) ends at. Undefined for any other type.
 */
export function enumBehindAlias(
  types: readonly TypeDeclaration[],
  type: TypeDeclaration,
): TypeDeclaration | undefined {
  let current: TypeDeclaration | undefined = type;
  for (let depth = 0; current !== undefined && depth < 32; depth++) {
    const def: TypeDeclaration["definition"] = current.definition;
    if (def.kind === "EnumDefinition") return current;
    if (
      def.kind !== "TypeReference" ||
      def.referenceKind !== "none" ||
      def.arrayDimensions !== undefined ||
      def.unresolvedArray !== undefined
    ) {
      return undefined;
    }
    const target = def.name.toUpperCase();
    current = declarationNamed(types, target);
  }
  return undefined;
}

/**
 * The exact value of an integer `base ** exponent`, as the runtime's iec_expt
 * computes it before it wraps: a negative exponent gives 0, or 1 / -1 for a
 * base of 1 / -1. Undefined for 0 to a negative power and huge exponents.
 */
export function constantIntegerPower(
  base: bigint,
  exponent: bigint,
): bigint | undefined {
  if (exponent < 0n) {
    if (base === 0n) return undefined;
    if (base === 1n) return 1n;
    if (base === -1n) return exponent % 2n === 0n ? 1n : -1n;
    return 0n;
  }
  if (base !== 0n && base !== 1n && base !== -1n && exponent > 256n) {
    return undefined;
  }
  return base ** exponent;
}
