// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Type Code Generator
 *
 * Generates C++ type definitions from user-defined types (TYPE...END_TYPE blocks).
 * Handles structs, enums, arrays, subranges, and type aliases.
 */

import type {
  TypeDeclaration,
  StructDefinition,
  EnumDefinition,
  ArrayDefinition,
  SubrangeDefinition,
  TypeReference,
  Expression,
  LiteralExpression,
  AccessStep,
  VariableExpression,
  BinaryExpression,
  UnaryExpression,
  FunctionCallExpression,
  ElementaryType,
} from "../frontend/ast.js";
import {
  charLiteralUnits,
  stringBodyBeforeNul,
  untypedIntegerConstant,
  exactIntegerValue,
  type UntypedIntegerCache,
} from "../literal-utils.js";
import { accessIndices, leftChain, walkAST } from "../ast-utils.js";
import { TypeRegistry, isElementaryType } from "../semantic/type-registry.js";
import {
  temporalArithmeticCpp,
  signedCpp,
  longTemporalCpp,
  temporalLiteralCpp,
  formatArrayType,
  formatIntegerLiteral,
  pastDintConstantCpp,
  isBoolLogic,
  isComparison,
  isComparisonExpr,
  divisionOperands,
  mixedSignComparisonCpp,
  stringComparisonCpp,
  parenthesizedCpp,
  isNonZeroIntegerLiteral,
  literalTemporalType,
  translateIECString,
  WRAPPING_ARITHMETIC,
  WRAPPING_COMPUTE_TYPE,
} from "./codegen-utils.js";
import { wrapReferenceChain } from "./reference-types.js";
import { mangledMemberName } from "./member-mangling.js";
import {
  bitPlaceOf,
  bitRunMemberName,
  bitRunTypeName,
  bitRuns,
  type BitRun,
} from "./bit-runs.js";
import {
  buildEnumMemberMap,
  implicitEnumBaseName,
  type EnumMemberEntry,
  enumBehindAlias,
  getTypeCategory,
} from "../semantic/type-utils.js";
import {
  generateInitializerValue,
  type StructInitEmitter,
} from "./struct-init-codegen.js";
import {
  libraryStructsStored,
  libraryUnionHelperLines,
  unionHelperLines,
  typesStoredBy,
  unionStoredTypes,
  unionTypeLines,
  type LibraryStruct,
  type UnionMemberSpelling,
} from "./union-codegen.js";
import {
  isUntypedIntegerConstant,
  untypedNotCpp,
  untypedNotTarget,
} from "../semantic/untyped-not.js";

/**
 * Options for type code generation
 */
export interface TypeCodeGenOptions {
  indent: string;
  lineEnding: string;
  /** Wrap each generated type's emission with `//@chunk:begin/end:type:<NAME>`
   *  marker comments. Off by default; the library compiler enables it so
   *  it can slice per-symbol chunks for tree-shaking. See
   *  `CodeGenOptions.emitChunkMarkers`. */
  emitChunkMarkers: boolean;
  /** Whether a type name is user-defined, for the shared member-mangling rule
   *  (see `member-mangling.ts`). `CodeGenerator` injects its own resolution,
   *  which also recognises function blocks and programs; standalone use falls
   *  back to "anything that is not elementary", all a bare TypeCodeGenerator
   *  can tell from a list of type declarations. */
  isUserDefinedType: (typeName: string) => boolean;
  /** `code` of a value this generator writes itself, checked against the subrange of its place. */
  checkedValue?: (value: Expression, code: string) => string;
  /** Lines to put before a STRUCT: what its fields' defaults call. */
  beforeStruct?: (def: StructDefinition, typeName: string) => string[];
  /** Lines to put after STRUCT `typeName`. */
  afterStruct?: (typeName: string, def: StructDefinition) => string[];
  /** Member functions of STRUCT `typeName`, after its fields. */
  structMembers?: (typeName: string, def: StructDefinition) => string[];
  /** The field names of a STRUCT that hide a user type of their scope (member-mangling.ts). */
  shadowingNames?:
    | ((structName: string | undefined) => ReadonlySet<string> | undefined)
    | undefined;
  /** The name of a type a field's is compared with (member-mangling.ts). */
  declaredTypeName?: ((typeName: string) => string) | undefined;
  /** A STRUCT's fields written as another field's renamed name (member-mangling.ts). */
  collisionsOf?:
    | ((structName: string) => ReadonlySet<string> | undefined)
    | undefined;
  /** Whether a type name is an INTERFACE: a field or element of one holds a reference (`IEC_ITF`). */
  isInterfaceType?: ((typeName: string) => boolean) | undefined;
  /** The INTERFACE class a type alias (chain) resolves to, for SIZEOF's `class` spelling. */
  interfaceClassOf?: ((typeName: string) => string | undefined) | undefined;
  /** Upper-cased names of library enumerations: a field of one gets its `IEC_` wrapper. */
  libraryEnumNames?: ReadonlySet<string> | undefined;
  /** The library enumeration an upper-cased bare value belongs to, when no name of this unit is it. */
  libraryEnumOfValue?: ((value: string) => string | undefined) | undefined;
  /** Whether a type name this unit does not declare is a library subrange, held as its raw number. */
  isLibrarySubrange?: ((typeName: string) => boolean) | undefined;
  /** The C++ of a call or operator in a STRUCT default, as a body would emit it (`INT_TO_REAL(3)` as `TO_REAL(3)`). */
  valueToCpp?: ((value: Expression) => string) | undefined;
  /** The elementary type a call yields, in a default no type checker saw. */
  callType?: ((call: FunctionCallExpression) => string | undefined) | undefined;
  /** The C++ name of a STRUCT type or alias of one this unit or a library declares. */
  structCppName?: ((typeName: string) => string | undefined) | undefined;
  /** The C++ class of a PROGRAM a type names; undefined for another type. */
  programClass?: ((typeName: string) => string | undefined) | undefined;
  /** The PROPERTY `field` of block `owner`, as declared; undefined when it names none. */
  propertyName?:
    | ((field: string, owner: string | undefined) => string | undefined)
    | undefined;
  /** The library STRUCT or UNION a type name stands for, as `library` names it. */
  libraryStruct?:
    | ((name: string, library?: string) => LibraryStruct | undefined)
    | undefined;
  /** The declared type of that PROPERTY. */
  propertyType?:
    | ((field: string, owner: string | undefined) => TypeReference | undefined)
    | undefined;
  /** The C++ name of member `field` of `owner`. */
  memberCppName?:
    | ((field: string, owner: string | undefined) => string)
    | undefined;
  /** Member `field` of `owner` is a REFERENCE TO. */
  memberIsReference?:
    | ((field: string, owner: string | undefined) => boolean)
    | undefined;
}

/**
 * Default type code generation options
 */
/** The member an enumeration TYPE names as its default (`:= B`, `:= E#B`, `:= E.B`); undefined without one. */
export function enumDefaultName(type: TypeDeclaration): string | undefined {
  if (type.definition.kind !== "EnumDefinition") return undefined;
  if (type.definition.defaultValue !== undefined) {
    return type.definition.defaultValue;
  }
  const v = type.defaultValue;
  if (v?.kind !== "VariableExpression" || v.subscripts.length > 0) {
    return undefined;
  }
  return v.fieldAccess.length === 0
    ? v.name
    : v.fieldAccess[v.fieldAccess.length - 1];
}

export const defaultTypeCodeGenOptions: TypeCodeGenOptions = {
  indent: "    ",
  lineEnding: "\n",
  emitChunkMarkers: false,
  isUserDefinedType: (typeName: string) =>
    !isElementaryType(typeName.toUpperCase()),
};

/**
 * Map IEC elementary type names to C++ type names
 */
const IEC_TO_CPP_TYPE: Record<string, string> = {
  BOOL: "BOOL_t",
  BYTE: "BYTE_t",
  WORD: "WORD_t",
  DWORD: "DWORD_t",
  LWORD: "LWORD_t",
  SINT: "SINT_t",
  INT: "INT_t",
  DINT: "DINT_t",
  LINT: "LINT_t",
  USINT: "USINT_t",
  UINT: "UINT_t",
  UDINT: "UDINT_t",
  ULINT: "ULINT_t",
  __XWORD: "XWORD_t",
  REAL: "REAL_t",
  LREAL: "LREAL_t",
  TIME: "TIME_t",
  DATE: "DATE_t",
  TIME_OF_DAY: "TOD_t",
  TOD: "TOD_t",
  DATE_AND_TIME: "DT_t",
  DT: "DT_t",
  LTIME: "LTIME_t",
  LDATE: "LDATE_t",
  LTOD: "LTOD_t",
  LTIME_OF_DAY: "LTOD_t",
  LDT: "LDT_t",
  LDATE_AND_TIME: "LDT_t",
  CHAR: "CHAR_t",
  WCHAR: "WCHAR_t",
  STRING: "IECString<254>",
  WSTRING: "IECWString<254>",
};

/**
 * Map IEC elementary type names to their IECVar-wrapped C++ type names.
 * Used for struct fields and array elements that need per-element forcing.
 */
export const IEC_TO_CPP_VAR_TYPE: Record<string, string> = {
  BOOL: "IEC_BOOL",
  BYTE: "IEC_BYTE",
  WORD: "IEC_WORD",
  DWORD: "IEC_DWORD",
  LWORD: "IEC_LWORD",
  SINT: "IEC_SINT",
  INT: "IEC_INT",
  DINT: "IEC_DINT",
  LINT: "IEC_LINT",
  USINT: "IEC_USINT",
  UINT: "IEC_UINT",
  UDINT: "IEC_UDINT",
  ULINT: "IEC_ULINT",
  __XWORD: "IEC_XWORD",
  REAL: "IEC_REAL",
  LREAL: "IEC_LREAL",
  TIME: "IEC_TIME",
  DATE: "IEC_DATE",
  TIME_OF_DAY: "IEC_TOD",
  TOD: "IEC_TOD",
  DATE_AND_TIME: "IEC_DT",
  DT: "IEC_DT",
  LTIME: "IEC_LTIME",
  LDATE: "IEC_LDATE",
  LTOD: "IEC_LTOD",
  LTIME_OF_DAY: "IEC_LTOD",
  LDT: "IEC_LDT",
  LDATE_AND_TIME: "IEC_LDT",
  CHAR: "IEC_CHAR",
  WCHAR: "IEC_WCHAR",
};

/**
 * The decimal payload of a typed integer literal (`LINT#-5` → `-5`), or
 * undefined for an untyped or based one, which keep their existing lowering.
 */
function typedDecimalPayload(expr: LiteralExpression): string | undefined {
  if ((expr.typePrefix ?? "") === "") return undefined;
  const payload = expr.rawValue.substring(expr.rawValue.indexOf("#") + 1);
  return /^[+-]?[0-9][0-9_]*$/.test(payload) ? payload : undefined;
}

/** BYTE, WORD, DWORD or LWORD: a bit string other than BOOL. */
/** Bit string types, narrowest first. */
const BIT_STRING_WIDTHS: readonly string[] = ["BYTE", "WORD", "DWORD", "LWORD"];

/** The integer types: NOT of one is its complement in it. */
const INTEGER_NAMES: ReadonlySet<string> = new Set([
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
]);

function isBitStringName(name: string): boolean {
  const upper = name.toUpperCase();
  return getTypeCategory(upper) === "BIT" && upper !== "BOOL";
}

/** What operandTypes tells of the operands of an arithmetic expression. */
interface OperandTypes {
  typed: boolean;
  integers: boolean;
  wide: boolean;
}

/** Whether `value` names a variable: not an enumeration's value settled by its target. */
function readsVariable(value: Expression): boolean {
  let reads = false;
  walkAST(value, (node) => {
    reads ||=
      node.kind === "VariableExpression" &&
      (node as VariableExpression).enumType === undefined;
  });
  return reads;
}

/**
 * Type Code Generator for user-defined types
 */
export class TypeCodeGenerator {
  private options: TypeCodeGenOptions;
  private output: string[] = [];
  /** Track known enum type names (uppercase) so struct fields can use IEC_ wrapper */
  private knownEnumNames: Set<string> = new Set();
  /** Reverse map: enum member name (upper case) → owning enum type */
  private enumMemberToType: Map<string, EnumMemberEntry> = new Map();
  /** STRUCTs and UNIONs stored inside a UNION (upper case), see union-codegen.ts. */
  private unionStored: Set<string> = new Set();
  /** Library STRUCTs whose UNION helpers were emitted. */
  private readonly libraryUnionHelpers = new Set<string>();

  /**
   * Hooks for structure-initializer lowering (a STRUCT element whose own default
   * is a structure initializer: `origin : Point := (x := 0.0);`).
   *
   * The type generator works from one type definition at a time and has no
   * cross-type field index, so it cannot resolve nested element types or the
   * member-name collision mangle. Nested levels take their type from
   * `decltype(...)` of the member being assigned, which needs no metadata.
   */
  /** Each alias of the unit (upper case) to the type it names, for NOT. */
  private aliasTargets: Map<string, string> = new Map();

  private structInitEmitter: StructInitEmitter = {
    emitValue: (value: Expression): string => this.fieldValueToCpp(value),
    memberName: (fieldName: string, owner: string | undefined): string =>
      this.bitInitMember(fieldName, owner) ??
      this.options.memberCppName?.(fieldName, owner) ??
      fieldName,
    fieldIsReference: (fieldName: string, owner: string | undefined): boolean =>
      this.options.memberIsReference?.(fieldName, owner) === true,
    propertyName: (fieldName: string, owner: string | undefined) =>
      this.options.propertyName?.(fieldName, owner),
    propertyType: (fieldName: string, owner: string | undefined) =>
      this.options.propertyType?.(fieldName, owner),
    fieldTypeName: (fieldName: string, owner: string | undefined) =>
      this.bitInitFieldType(fieldName, owner),
    arrayElementTypeName: (typeName: string | undefined) =>
      this.bitInitElementType(typeName),
    arrayElementIsInterface: (typeName: string | undefined): boolean => {
      const element = this.bitInitElementType(typeName);
      return (
        element !== undefined &&
        this.options.isInterfaceType?.(element) === true
      );
    },
    emitArrayInterface: (
      value: Expression,
      elementCppType: string | undefined,
    ): string | undefined => {
      if (elementCppType === undefined) return undefined;
      if (
        value.kind === "LiteralExpression" &&
        (value.literalType === "NULL" || value.asNull === true)
      ) {
        return `static_cast<${elementCppType}>(IEC_NULL)`;
      }
      return `static_cast<${elementCppType}>(${this.fieldValueToCpp(value)})`;
    },
    typeCppName: (typeName: string): string | undefined => {
      const known = this.options.structCppName?.(typeName);
      if (known !== undefined) return known;
      let upper = typeName.toUpperCase();
      const seen = new Set<string>();
      for (let depth = 0; depth < 32 && !seen.has(upper); depth++) {
        seen.add(upper);
        const def = this.typesByName.get(upper)?.definition;
        if (def?.kind === "StructDefinition") {
          return this.mapStructFieldTypeToCpp(typeName);
        }
        if (
          def?.kind === "TypeReference" &&
          def.arrayDimensions === undefined &&
          (def.referenceKind ?? "none") === "none"
        ) {
          upper = def.name.toUpperCase();
          continue;
        }
        return undefined;
      }
      return undefined;
    },
  };
  /** Every type of the unit by upper-case name, for BIT members in initializers. */
  private typesByName: Map<string, TypeDeclaration> = new Map();

  constructor(options: Partial<TypeCodeGenOptions> = {}) {
    this.options = { ...defaultTypeCodeGenOptions, ...options };
  }

  /**
   * Generate C++ type definitions from a type registry.
   * Types are generated in dependency order.
   */
  generateFromRegistry(registry: TypeRegistry): string {
    this.output = [];
    const types = registry.getTypesInDependencyOrder();
    return this.generateTypes(types);
  }

  /**
   * Generate C++ type definitions from an array of type declarations.
   * Assumes types are already in dependency order.
   */
  generateTypes(types: TypeDeclaration[]): string {
    this.useTypeScope(types);
    return this.emitTypeDeclarations(types);
  }

  /**
   * Build the enum lookups (bare member qualification, enum field wrappers)
   * from every type of the unit. Done once, so a type emitted on its own later
   * (codegen emits a STRUCT holding a function block after the FB classes)
   * still qualifies a bare enum member in its initialisers.
   */
  useTypeScope(types: readonly TypeDeclaration[]): void {
    const enums = types.filter((t) => t.definition.kind === "EnumDefinition");
    // Qualified-only enumeration members are not bare values of the type scope.
    // An alias of an enumeration is declared with the enumeration's wrapper.
    const own = new Set(types.map((t) => t.name.toUpperCase()));
    this.knownEnumNames = new Set([
      ...types
        .filter((t) => enumBehindAlias(types, t) !== undefined)
        .map((t) => t.name.toUpperCase()),
      ...[...(this.options.libraryEnumNames ?? [])].filter((n) => !own.has(n)),
    ]);
    this.enumMemberToType = buildEnumMemberMap(
      enums
        .filter(
          (t) => t.inline?.owner === undefined && t.qualifiedOnly !== true,
        )
        .map((t) => ({
          name: t.name,
          members: (
            t.definition as import("../frontend/ast.js").EnumDefinition
          ).members.map((m) => m.name),
        })),
    );
    this.unionStored = unionStoredTypes(types);
    this.typesByName = new Map(types.map((t) => [t.name.toUpperCase(), t]));
    this.aliasTargets = new Map(
      types.flatMap((t) =>
        t.definition.kind === "TypeReference" &&
        t.definition.arrayDimensions === undefined
          ? [[t.name.toUpperCase(), t.definition.name.toUpperCase()]]
          : [],
      ),
    );
    // An alias of a library enumeration (`TYPE A : LColor`), through aliases
    const library = this.options.libraryEnumNames ?? new Set<string>();
    for (const t of types) {
      let name: string | undefined = t.name.toUpperCase();
      for (let depth = 0; name !== undefined && depth < 32; depth++) {
        if (!own.has(name)) {
          if (library.has(name)) this.knownEnumNames.add(t.name.toUpperCase());
          break;
        }
        name = this.aliasTargets.get(name);
      }
    }
  }

  /** The STRUCT or UNION a type name stands for, through aliases. */
  private bitInitStruct(
    typeName: string | undefined,
  ): StructDefinition | undefined {
    let name = typeName;
    for (let depth = 0; depth < 16 && name !== undefined; depth++) {
      const def = this.typesByName.get(name.toUpperCase())?.definition;
      if (def?.kind === "StructDefinition") return def;
      if (def === undefined) {
        return this.options.libraryStruct?.(name)?.definition;
      }
      if (def.kind !== "TypeReference") return undefined;
      name = def.name;
    }
    return undefined;
  }

  /** `bits_<n>_.NAME` for a BIT member of `owner` in an initializer. */
  private bitInitMember(
    fieldName: string,
    owner: string | undefined,
  ): string | undefined {
    const def = this.bitInitStruct(owner);
    if (def === undefined || def.isUnion === true) return undefined;
    const place = bitPlaceOf(def.fields, fieldName.toUpperCase());
    if (place === undefined) return undefined;
    const decl = def.fields.find((f) =>
      f.names.some((n) => n.toUpperCase() === fieldName.toUpperCase()),
    )!;
    return `${bitRunMemberName(place.run)}.${decl.libraryCppName ?? this.structFieldEmitName(fieldName, decl.type, owner)}`;
  }

  /** The type of member `fieldName` of `owner`, to find BIT members below it. */
  private bitInitFieldType(
    fieldName: string,
    owner: string | undefined,
  ): string | undefined {
    const decl = this.bitInitStruct(owner)?.fields.find((f) =>
      f.names.some((n) => n.toUpperCase() === fieldName.toUpperCase()),
    );
    if (decl === undefined) return undefined;
    return decl.type.arrayDimensions && decl.type.elementTypeName !== undefined
      ? `__INLINE_ARRAY_${decl.type.elementTypeName}`
      : decl.type.name;
  }

  /** The element type of an ARRAY type name, through aliases. */
  private bitInitElementType(typeName: string | undefined): string | undefined {
    let name = typeName;
    for (let depth = 0; depth < 16 && name !== undefined; depth++) {
      if (name.toUpperCase().startsWith("__INLINE_ARRAY_")) {
        return name.slice("__INLINE_ARRAY_".length);
      }
      const def = this.typesByName.get(name.toUpperCase())?.definition;
      if (def?.kind === "ArrayDefinition") return def.elementType.name;
      // `libraryStruct` looks through a library's ARRAY types itself
      if (def === undefined) return this.options.libraryStruct?.(name)?.cppName;
      if (def.kind !== "TypeReference") return undefined;
      name = def.name;
    }
    return undefined;
  }

  /** A subrange TYPE of the unit or a library, through aliases: its variables are held as the raw number. */
  private isSubrangeType(name: string): boolean {
    const base = this.comparedAliasBase(name);
    const def = this.typesByName.get(base)?.definition;
    if (def !== undefined) return def.kind === "SubrangeDefinition";
    return this.options.isLibrarySubrange?.(base) ?? false;
  }

  /** A type name through the unit's aliases, upper case, stopping at a POINTER TO or REFERENCE TO alias. */
  private comparedAliasBase(name: string): string {
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const def = this.typesByName.get(upper)?.definition;
      if (def?.kind === "TypeReference" && def.referenceKind !== "none") {
        return upper;
      }
      const next = this.aliasTargets.get(upper);
      if (next === undefined) return upper;
      upper = next.toUpperCase();
    }
    return upper;
  }

  /** The elementary type `expr` resolved to, through the unit's aliases, upper case. */
  private elementaryBase(expr: Expression): string | undefined {
    const t = expr.resolvedType;
    if (t?.typeKind !== "elementary") return undefined;
    let upper = (t as ElementaryType).name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const next = this.aliasTargets.get(upper);
      if (next === undefined) return upper;
      upper = next;
    }
    return upper;
  }

  /** The integer an enumeration's value is cast to as an operand. */
  private enumOperandBase(expr: Expression): string | undefined {
    return expr.enumBaseCast === undefined
      ? undefined
      : this.bitStringBase(expr.enumBaseCast);
  }

  /** The integer or bit string (BYTE..LWORD) a type name is, through aliases. */
  private bitStringBase(name: string): string | undefined {
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      if (isBitStringName(upper) || INTEGER_NAMES.has(upper)) return upper;
      const next = this.aliasTargets.get(upper);
      if (next === undefined) return undefined;
      upper = next;
    }
    return undefined;
  }

  /**
   * Emit the given types, in the order given, with the lookups set by
   * `useTypeScope`. `banner` adds the "User-defined types" heading.
   */
  emitTypeDeclarations(
    types: readonly TypeDeclaration[],
    banner = true,
  ): string {
    this.output = [];
    if (types.length === 0) {
      return "";
    }

    if (banner) {
      this.emit("// User-defined types");
      this.emit("");
    }

    for (const type of types) {
      if (this.options.emitChunkMarkers) {
        this.emit(`//@chunk:begin:type:${type.name}`);
      }
      this.generateTypeDeclaration(type);
      if (this.options.emitChunkMarkers) {
        this.emit(`//@chunk:end:type:${type.name}`);
      }
    }

    return this.output.join(this.options.lineEnding);
  }

  /**
   * The STRUCTs of the other libraries of a group compile that `type` stores.
   * An archive of such a library built apart from the group has no UNION
   * helpers for them, so the chunk of `type` carries them too.
   */
  private groupStructsStored(
    type: TypeDeclaration,
  ): Pick<LibraryStruct, "cppName" | "definition">[] {
    const owner = type.libraryOwner?.toUpperCase();
    if (this.options.emitChunkMarkers !== true || owner === undefined) {
      return [];
    }
    const out: Pick<LibraryStruct, "cppName" | "definition">[] = [];
    for (const name of typesStoredBy(type, this.typesByName)) {
      const other = this.typesByName.get(name);
      if (
        other?.definition.kind === "StructDefinition" &&
        other.definition.isUnion !== true &&
        other.libraryOwner !== undefined &&
        other.libraryOwner.toUpperCase() !== owner
      ) {
        out.push({ cppName: other.name, definition: other.definition });
      }
    }
    return out;
  }

  /**
   * Generate a single type declaration
   */
  private generateTypeDeclaration(type: TypeDeclaration): void {
    const def = type.definition;
    const lookup = this.options.libraryStruct;
    if (
      lookup !== undefined &&
      def.kind === "StructDefinition" &&
      (def.isUnion === true || this.unionStored.has(type.name.toUpperCase()))
    ) {
      const stored = [
        ...libraryStructsStored(def, lookup),
        ...this.groupStructsStored(type),
      ];
      for (const struct of stored) {
        // A library's chunks are used one by one: each carries what it needs
        if (this.options.emitChunkMarkers !== true) {
          if (this.libraryUnionHelpers.has(struct.cppName)) continue;
          this.libraryUnionHelpers.add(struct.cppName);
        }
        for (const line of libraryUnionHelperLines(
          struct,
          this.unionSpelling,
          this.options.indent,
        )) {
          this.emit(line);
        }
      }
    }

    switch (def.kind) {
      case "StructDefinition":
        if (def.isUnion === true) {
          for (const line of unionTypeLines(
            type.name,
            def,
            this.unionSpelling,
            this.options.indent,
          )) {
            this.emit(line);
          }
        } else {
          for (const line of this.options.beforeStruct?.(def, type.name) ??
            []) {
            this.emit(line);
          }
          this.generateStructType(type.name, def);
        }
        // Struct fields already contain IECVar leaves — identity alias
        this.emit(`using IEC_${type.name} = ${type.name};`);
        for (const line of this.options.afterStruct?.(type.name, def) ?? []) {
          this.emit(line);
        }
        this.emit("");
        if (
          def.isUnion === true ||
          this.unionStored.has(type.name.toUpperCase())
        ) {
          const helpers =
            this.options.emitChunkMarkers && def.isUnion !== true
              ? libraryUnionHelperLines(
                  { cppName: type.name, definition: def },
                  this.unionSpelling,
                  this.options.indent,
                  true,
                )
              : unionHelperLines(
                  type.name,
                  def,
                  this.unionSpelling,
                  this.options.indent,
                );
          for (const line of helpers) {
            this.emit(line);
          }
        }
        break;
      case "EnumDefinition":
        this.generateEnumType(type.name, def, enumDefaultName(type));
        // Generate IEC_ wrapper for enum variables using IEC_ENUM
        this.emit(`using IEC_${type.name} = IEC_ENUM<${type.name}>;`);
        this.emit("");
        break;
      case "ArrayDefinition":
        this.generateArrayType(type.name, def);
        // Array elements already contain IECVar leaves — identity alias
        this.emit(`using IEC_${type.name} = ${type.name};`);
        this.emit("");
        break;
      case "SubrangeDefinition":
        this.generateSubrangeType(type.name, def);
        // Generate IEC_ wrapper aliasing to base type's wrapper
        this.generateIecWrapperForSubrange(type.name, def);
        break;
      case "TypeReference":
        this.generateTypeAlias(type.name, def);
        // Generate IEC_ wrapper aliasing to base type's wrapper
        this.generateIecWrapperForAlias(type.name, def);
        break;
    }
  }

  /**
   * Generate IEC_ wrapper for a type alias
   */
  private generateIecWrapperForAlias(name: string, def: TypeReference): void {
    const baseName = def.name.toUpperCase();
    if (
      (def.referenceKind ?? "none") !== "none" ||
      (def.referenceChain?.length ?? 0) > 0
    ) {
      // A POINTER TO / REF_TO alias is already the wrapper a variable gets.
      this.emit(`using IEC_${name} = ${name};`);
    } else if (IEC_TO_CPP_VAR_TYPE[baseName] !== undefined) {
      // The named wrapper (a platform type's differs from `IEC_` + its name)
      this.emit(`using IEC_${name} = ${IEC_TO_CPP_VAR_TYPE[baseName]};`);
    } else if (isElementaryType(baseName)) {
      // Alias to elementary type - use the existing IEC_ wrapper
      this.emit(`using IEC_${name} = IEC_${baseName};`);
    } else if (
      this.knownEnumNames.has(name.toUpperCase()) &&
      def.referenceKind === "none"
    ) {
      // Alias of an enumeration - the wrapper an enumeration variable gets
      this.emit(`using IEC_${name} = IEC_ENUM<${name}>;`);
    } else {
      // Alias to user-defined type - use IECVar wrapper
      this.emit(`using IEC_${name} = IECVar<${name}>;`);
    }
    this.emit("");
  }

  /**
   * Generate IEC_ wrapper for a subrange type
   */
  private generateIecWrapperForSubrange(
    name: string,
    def: SubrangeDefinition,
  ): void {
    const baseName = def.baseType.name.toUpperCase();
    if (isElementaryType(baseName)) {
      // Subrange of elementary type - use the existing IEC_ wrapper
      this.emit(`using IEC_${name} = IEC_${baseName};`);
    } else {
      // Subrange of user-defined type - use IECVar wrapper
      this.emit(`using IEC_${name} = IECVar<${name}>;`);
    }
    this.emit("");
  }

  /** Member spelling for the UNION lowering (union-codegen.ts). */
  private readonly unionSpelling: UnionMemberSpelling = {
    fieldCppType: (type) => this.structFieldCppType(type),
    memberName: (fieldName, type) => this.structFieldEmitName(fieldName, type),
  };

  /** The C++ type of a STRUCT or UNION member: IECVar leaves, arrays, references. */
  private structFieldCppType(type: TypeReference): string {
    let cppType: string;
    if (type.arrayDimensions && type.elementTypeName) {
      // Inline array type: emit Array1D/2D/3D<WrappedElementType, bounds...>
      const elemCpp = this.arrayElementTypeToCpp(
        type.elementTypeName,
        type.elementReferenceChain,
        type.elementMaxLength,
      );
      cppType = formatArrayType(elemCpp, type.arrayDimensions);
    } else {
      cppType = this.mapStructFieldTypeToCpp(type.name, type.maxLength);
    }
    const rawType = type.arrayDimensions ? cppType : this.mapTypeRefToCpp(type);
    // POINTER TO / REF_TO / REFERENCE TO: the same wrapper a variable gets.
    return (type.referenceKind ?? "none") !== "none"
      ? wrapReferenceChain(
          type.referenceChain ?? [type.referenceKind],
          rawType,
          !type.arrayDimensions && this.isSubrangeType(type.name),
          type.arrayDimensions ? undefined : this.interfaceClass(type.name),
        )
      : cppType;
  }

  /**
   * The C++ name of a STRUCT or UNION member. One rule, shared with the class
   * definition and the debug table — see member-mangling.ts. Compared against
   * the ST type name, not the C++ type (which may carry a pointer '*' suffix).
   * A STRUCT implements no interfaces, so only the type collision can apply.
   */
  private structFieldEmitName(
    fieldName: string,
    type: TypeReference,
    owner?: string,
  ): string {
    return mangledMemberName(fieldName, type.name, {
      isUserDefinedType: this.options.isUserDefinedType,
      shadowingNames: this.options.shadowingNames?.(owner),
      declaredTypeName: this.options.declaredTypeName,
      collisions:
        owner !== undefined ? this.options.collisionsOf?.(owner) : undefined,
    });
  }

  /**
   * Generate a struct type definition
   *
   * ST:
   *   MyStruct : STRUCT
   *     x : INT;
   *     y : REAL;
   *   END_STRUCT;
   *
   * C++:
   *   struct STRUCPP_MAY_ALIAS MyStruct {
   *       INT_t x;
   *       REAL_t y;
   *   };
   *
   * STRUCPP_MAY_ALIAS lets a POINTER TO of another shape read and write the
   * struct's bytes without alias analysis reordering the accesses.
   */
  private generateStructType(name: string, def: StructDefinition): void {
    const runs = bitRuns(def.fields);
    for (const run of runs) this.emitBitRun(name, run);
    this.emit(`struct STRUCPP_MAY_ALIAS ${name} {`);

    for (const field of def.fields) {
      // A run of BIT members: one member holding their bitfields (feature bit_type).
      if (field.type.bit) {
        for (const run of runs.filter((r) => r.first === field)) {
          this.emit(
            `${this.options.indent}${bitRunTypeName(name, run.index)} ${bitRunMemberName(run.index)}{};`,
          );
        }
        continue;
      }
      const cppType = this.structFieldCppType(field.type);
      for (const fieldName of field.names) {
        const emitName = this.structFieldEmitName(fieldName, field.type, name);
        if (field.libraryDefault !== undefined) {
          // Inherited from a library STRUCT: the default its C++ struct holds
          const from = this.mapTypeRefToCpp({
            name: field.libraryDefault.struct,
          });
          this.emit(
            `${this.options.indent}${cppType} ${emitName} = ${from}{}.${field.libraryDefault.field};`,
          );
        } else if (field.initialValue) {
          // Routes composite initialisers (array literals, structure
          // initializers) through the shared lowering and everything else
          // through expressionToCpp. Before this, an array-literal default on a
          // STRUCT element fell through to expressionToCpp's `0` fallback and
          // the `isArrayType` guard below turned it into `{}` — the declared
          // values were dropped with no diagnostic.
          const lowered = generateInitializerValue(
            field.initialValue,
            cppType,
            field.type.name,
            this.structInitEmitter,
          );
          // An address converts from an integer only when written out
          let value = field.initialValue;
          while (
            value.integerAddress !== true &&
            value.kind === "ParenthesizedExpression"
          ) {
            value = value.expression;
          }
          let initVal =
            value.integerAddress === true
              ? `strucpp::selected_address(${lowered})`
              : lowered;
          // `(x := i)`: the initializer reads a field of this STRUCT
          if (readsVariable(field.initialValue)) {
            initVal = initVal.replace(
              /\[\]\(auto& v(\d+)\)/g,
              "[&](auto& v$1)",
            );
          }
          // Array types can't be initialized with = 0; use {} instead
          const isArrayType = /^Array[123]D</.test(cppType);
          if (isArrayType && initVal === "0") {
            this.emit(`${this.options.indent}${cppType} ${emitName}{};`);
          } else {
            this.emit(
              `${this.options.indent}${cppType} ${emitName} = ${initVal};`,
            );
          }
        } else {
          if (field.type.referenceKind === "pointer_to") {
            this.emit(
              `${this.options.indent}${cppType} ${emitName} = nullptr;`,
            );
          } else {
            this.emit(`${this.options.indent}${cppType} ${emitName}{};`);
          }
        }
      }
    }

    for (const line of this.options.structMembers?.(name, def) ?? []) {
      this.emit(`${this.options.indent}${line}`);
    }
    this.emit("};");
    this.emit("");
  }

  /**
   * The struct holding one byte of BIT members as `bool` bitfields, packed
   * from the least significant bit; its constructor zeroes the byte and sets
   * their initial values.
   */
  private emitBitRun(owner: string, run: BitRun): void {
    const type = bitRunTypeName(owner, run.index);
    const inits: string[] = [];
    this.emit(`struct STRUCPP_MAY_ALIAS ${type} {`);
    for (const { field, name: fieldName } of run.members) {
      const value = field.libraryDefault
        ? // Inherited from a library STRUCT, whose bits lie at the same places
          `${this.mapTypeRefToCpp({ name: field.libraryDefault.struct })}{}.${bitRunMemberName(run.index)}.${field.libraryDefault.field}`
        : field.initialValue
          ? `static_cast<bool>(${this.fieldValueToCpp(field.initialValue)})`
          : "false";
      const member = this.structFieldEmitName(fieldName, field.type, owner);
      this.emit(`${this.options.indent}bool ${member} : 1;`);
      inits.push(`${member} = ${value};`);
    }
    // The unused bits of the byte are zero too.
    this.emit(
      `${this.options.indent}${type}() noexcept { std::memset(static_cast<void*>(this), 0, sizeof(*this)); ${inits.join(" ")} }`,
    );
    this.emit("};");
    this.emit("");
  }

  /**
   * Generate an enum type definition
   *
   * Simple enum (stored as INT, or DINT when its values need it):
   *   TrafficLight : (RED, YELLOW, GREEN);
   * C++:
   *   enum class TrafficLight : INT_t { RED, YELLOW, GREEN };
   *
   * Typed enum with explicit values:
   *   State : INT (IDLE := 0, RUNNING := 1, STOPPED := 2);
   * C++:
   *   enum class State : INT_t { IDLE = 0, RUNNING = 1, STOPPED = 2 };
   */
  private generateEnumType(
    name: string,
    def: EnumDefinition,
    defaultName: string | undefined,
  ): void {
    // No declared base: INT (DINT when the values need it), as the debug
    // table assumes; C++ would otherwise pick a 4-byte int.
    const baseType = ` : ${this.mapTypeToCpp(
      def.baseType?.name ?? implicitEnumBaseName(def.members),
    )}`;

    // Codes above 127 do not fit a signed `char` without a cast
    const character = /^ : (W?CHAR_t)$/.exec(baseType)?.[1];
    const members = def.members.map((member, i) => {
      const before = def.members[i - 1];
      const val =
        member.value !== undefined
          ? this.expressionToCpp(member.value)
          : character !== undefined && before !== undefined
            ? `${before.name} + 1`
            : undefined;
      if (val === undefined) return member.name;
      return `${member.name} = ${character !== undefined ? `static_cast<${character}>(${val})` : val}`;
    });

    this.emit(`enum class ${name}${baseType} { ${members.join(", ")} };`);
    // Variables without an initial value start at the type's default
    // (`(A, B) := B`), else at the first member, when that is not 0
    const first = def.members[0];
    const initial =
      defaultName !== undefined
        ? def.members.find(
            (m) => m.name.toUpperCase() === defaultName.toUpperCase(),
          )
        : undefined;
    if (initial !== undefined && initial !== first) {
      this.emit(
        `constexpr ${name} iec_enum_first(const ${name}*) noexcept { return ${name}::${initial.name}; }`,
      );
    } else if (
      first?.value !== undefined &&
      !this.isZeroConstant(first.value)
    ) {
      this.emit(
        `constexpr ${name} iec_enum_first(const ${name}*) noexcept { return ${name}::${first.name}; }`,
      );
    }
    this.emit("");
  }

  /** True when `expr` is the integer literal 0 (in parentheses or signed). */
  private isZeroConstant(expr: Expression): boolean {
    if (expr.kind === "ParenthesizedExpression") {
      return this.isZeroConstant(expr.expression);
    }
    if (expr.kind === "UnaryExpression" && expr.operator !== "NOT") {
      return this.isZeroConstant(expr.operand);
    }
    return (
      expr.kind === "LiteralExpression" &&
      expr.literalType === "INT" &&
      /^([A-Za-z_]+#)?(0+|(2|8|16)#0+)$/.test(expr.rawValue.replace(/_/g, ""))
    );
  }

  /**
   * Generate an array type definition
   *
   * ST:
   *   IntArray : ARRAY[0..9] OF INT;
   *   Matrix : ARRAY[0..2, 0..2] OF REAL;
   *   OffsetArray : ARRAY[3..7] OF INT;
   *
   * C++:
   *   using IntArray = Array1D<INT_t, 0, 9>;
   *   using Matrix = Array2D<REAL_t, 0, 2, 0, 2>;
   *   using OffsetArray = Array1D<INT_t, 3, 7>;
   *
   * Uses Array1D/2D/3D templates which preserve index bounds for proper
   * IEC 61131-3 array semantics (arrays can have arbitrary start indices).
   */
  private generateArrayType(name: string, def: ArrayDefinition): void {
    const elementKind = def.elementType.referenceKind;
    const elementType = this.arrayElementTypeToCpp(
      def.elementType.name,
      elementKind === undefined || elementKind === "none"
        ? undefined
        : (def.elementType.referenceChain ?? [elementKind]),
      def.elementType.maxLength,
    );
    const numDims = def.dimensions.length;

    // Collect bounds for all dimensions (skip variable-length dimensions)
    const bounds: Array<{ start: number; end: number }> = [];
    for (const dim of def.dimensions) {
      if (dim && !dim.isVariableLength && dim.start && dim.end) {
        const start = this.evaluateConstantExpression(dim.start);
        const end = this.evaluateConstantExpression(dim.end);
        bounds.push({ start, end });
      }
    }

    // Generate appropriate Array template based on dimensions
    let cppType: string;
    if (bounds.length === numDims) {
      cppType = formatArrayType(elementType, bounds);
    } else {
      // Fallback for higher dimensions: use nested std::array (loses bounds info)
      // This maintains backwards compatibility but loses arbitrary index support
      cppType = elementType;
      for (let i = def.dimensions.length - 1; i >= 0; i--) {
        const dim = def.dimensions[i];
        if (dim && !dim.isVariableLength && dim.start && dim.end) {
          const start = this.evaluateConstantExpression(dim.start);
          const end = this.evaluateConstantExpression(dim.end);
          const size = end - start + 1;
          cppType = `std::array<${cppType}, ${size}>`;
        }
      }
    }

    this.emit(`using ${name} = ${cppType};`);
    this.emit("");
  }

  /**
   * Generate a subrange type definition
   *
   * ST:
   *   Percentage : INT(0..100);
   *
   * C++:
   *   using Percentage = INT_t;
   *
   * Note: Runtime bounds checking would be implemented separately.
   * For now, we just create a type alias.
   */
  private generateSubrangeType(name: string, def: SubrangeDefinition): void {
    const baseType = this.mapTypeToCpp(def.baseType.name);
    const lower = this.expressionToCpp(def.lowerBound);
    const upper = this.expressionToCpp(def.upperBound);

    this.emit(`using ${name} = ${baseType};`);
    this.emit(`constexpr ${baseType} ${name}_MIN = ${lower};`);
    this.emit(`constexpr ${baseType} ${name}_MAX = ${upper};`);
    this.emit("");
  }

  /**
   * Generate a type alias
   *
   * ST:
   *   MyInt : INT;
   *
   * C++:
   *   using MyInt = INT_t;
   */
  private generateTypeAlias(name: string, def: TypeReference): void {
    let cppType: string;
    if (def.arrayDimensions && def.elementTypeName) {
      // POINTER TO ARRAY[...] OF T — use array template
      // The element a variable's inline array holds (`IEC_INT`), so a
      // dereference reads the same type through an alias as through a variable.
      const elemCpp = this.arrayElementTypeToCpp(
        def.elementTypeName,
        def.elementReferenceChain,
        def.elementMaxLength,
      );
      cppType = formatArrayType(elemCpp, def.arrayDimensions);
    } else {
      cppType = this.mapTypeRefToCpp(def);
    }
    const rawType = def.arrayDimensions ? cppType : this.mapTypeRefToCpp(def);
    // Every reference level is the wrapper a variable declared so gets
    // (`IEC_Ptr<INT_t>`): ADR(x) converts to it and its arithmetic is in bytes.
    if ((def.referenceKind ?? "none") !== "none") {
      cppType = wrapReferenceChain(
        def.referenceChain ?? [def.referenceKind],
        rawType,
        !def.arrayDimensions && this.isSubrangeType(def.name),
        def.arrayDimensions ? undefined : this.interfaceClass(def.name),
      );
    }
    this.emit(`using ${name} = ${cppType};`);
    this.emit("");
  }

  /**
   * The C++ element type of an array: the IECVar-wrapped type for a value
   * element, or for an element declared POINTER TO / REF_TO the wrapper a
   * variable of that type gets (`IEC_Ptr<INT_t>`).
   */
  private arrayElementTypeToCpp(
    typeName: string,
    referenceChain: readonly string[] | undefined,
    maxLength?: number | string,
  ): string {
    return referenceChain
      ? wrapReferenceChain(
          referenceChain,
          this.mapTypeRefToCpp({
            name: typeName,
            ...(maxLength !== undefined ? { maxLength } : {}),
          }),
          this.isSubrangeType(typeName),
          this.interfaceClass(typeName),
        )
      : this.mapStructFieldTypeToCpp(typeName, maxLength);
  }

  /** The class of the INTERFACE a type name or alias names, else undefined. */
  private interfaceClass(name: string): string | undefined {
    return this.options.isInterfaceType?.(name) === true
      ? (this.options.interfaceClassOf?.(name) ?? name)
      : undefined;
  }

  /**
   * Map an IEC type name to its C++ equivalent (raw/unwrapped)
   */
  mapTypeToCpp(typeName: string): string {
    const upperName = typeName.toUpperCase();

    if (isElementaryType(upperName)) {
      return IEC_TO_CPP_TYPE[upperName] ?? `${upperName}_t`;
    }

    return this.options.programClass?.(typeName) ?? typeName;
  }

  /**
   * The raw C++ type a reference names, keeping a declared STRING(n) or
   * WSTRING(n) length: `IECString<10>` for `STRING(10)`.
   */
  mapTypeRefToCpp(type: { name: string; maxLength?: number | string }): string {
    if (type.maxLength !== undefined) {
      const upperName = type.name.toUpperCase();
      if (upperName === "STRING") return `IECString<${type.maxLength}>`;
      if (upperName === "WSTRING") return `IECWString<${type.maxLength}>`;
    }
    return this.mapTypeToCpp(type.name);
  }

  /**
   * Map a type name to its IECVar-wrapped C++ equivalent for struct fields
   * and array elements. Wraps elementary types with IECVar for per-field forcing.
   * Composites (structs, arrays, FBs) use bare names since their fields
   * already contain IECVar leaves.
   */
  mapStructFieldTypeToCpp(
    typeName: string,
    maxLength?: number | string,
  ): string {
    const upperName = typeName.toUpperCase();

    // STRING/WSTRING with optional length → IECStringVar/IECWStringVar (forceable)
    if (upperName === "STRING") {
      const len = maxLength ?? 254;
      return `IECStringVar<${len}>`;
    }
    if (upperName === "WSTRING") {
      const len = maxLength ?? 254;
      return `IECWStringVar<${len}>`;
    }

    // Elementary types → IEC_<TYPE> (IECVar-wrapped)
    if (isElementaryType(upperName)) {
      return IEC_TO_CPP_VAR_TYPE[upperName] ?? `IEC_${upperName}`;
    }

    // Enum types → IEC_<Name> (resolves to IEC_ENUM<Name> via alias)
    if (this.knownEnumNames.has(upperName)) {
      return `IEC_${typeName}`;
    }

    // An INTERFACE field or element holds a nullable reference, as a variable does
    if (this.options.isInterfaceType?.(typeName) === true) {
      return `IEC_ITF<${typeName}>`;
    }

    // Composite types (struct, array, FB) → bare name, but for a PROGRAM's class
    return this.options.programClass?.(typeName) ?? typeName;
  }

  /** Casts the type checker attached to an expression (enumeration conversions). */
  private enumCastsToCpp(expr: Expression, code: string): string {
    if (expr.enumWide === "operand") return code;
    if (expr.enumResultCast !== undefined && expr.enumWide === undefined) {
      if (expr.enumResultBase !== undefined) {
        code = `static_cast<${this.mapTypeToCpp(expr.enumResultBase)}>(${code})`;
      }
      code = `static_cast<${expr.enumResultCast}>(${code})`;
    }
    if (expr.enumBaseCast !== undefined) {
      const base = this.mapTypeToCpp(expr.enumBaseCast);
      const inner =
        expr.enumBaseFrom !== undefined && expr.enumWide === undefined
          ? `static_cast<${expr.enumBaseFrom}>(${code})`
          : code;
      code = `static_cast<${base}>(${inner})`;
    }
    if (expr.enumTargetCast !== undefined) {
      code = `static_cast<${expr.enumTargetCast}>(${code})`;
    }
    return code;
  }

  /** A STRUCT field's default (or a value in it): literals, operators and calls as a body emits them. */
  private fieldValueToCpp(value: Expression): string {
    // The field's own emission converts an integer into an address
    let inner = value;
    while (
      inner.integerAddress !== true &&
      inner.kind === "ParenthesizedExpression"
    ) {
      inner = inner.expression;
    }
    if (
      this.options.valueToCpp !== undefined &&
      inner.integerAddress !== true &&
      (value.kind === "LiteralExpression" ||
        value.kind === "BinaryExpression" ||
        value.kind === "UnaryExpression" ||
        value.kind === "ParenthesizedExpression" ||
        value.kind === "FunctionCallExpression" ||
        // `n.1`: a bit of a field; `n[i]`: an element, its index checked
        (value.kind === "VariableExpression" &&
          (value.namedBitIndex === true ||
            accessIndices(value).length > 0 ||
            /^\d+$/.test(value.fieldAccess.at(-1) ?? ""))))
    ) {
      return this.options.valueToCpp(value);
    }
    const code = this.expressionToCpp(value);
    return this.options.checkedValue?.(value, code) ?? code;
  }

  /**
   * Convert an AST expression to C++ code
   */
  private expressionToCpp(expr: Expression): string {
    const code = this.enumCastsToCpp(expr, this.expressionToCppRaw(expr));
    // Braces refuse a C++ double for an integer
    return expr.realIntoInteger === true
      ? `static_cast<IEC_LREAL>(${code})`
      : code;
  }

  private expressionToCppRaw(expr: Expression): string {
    switch (expr.kind) {
      case "LiteralExpression":
        return expr.literalType === "NULL"
          ? "IEC_NULL"
          : this.literalToCpp(expr);
      case "VariableExpression":
        return this.variableToCpp(expr);
      case "BinaryExpression":
        return (
          pastDintConstantCpp(expr, this.untypedConstants) ??
          this.binaryExprToCpp(expr)
        );
      case "UnaryExpression":
        return pastDintConstantCpp(expr) ?? this.unaryExprToCpp(expr);
      case "ParenthesizedExpression":
        return parenthesizedCpp(expr, this.expressionToCpp(expr.expression));
      case "FunctionCallExpression":
        if (expr.constantValue !== undefined) {
          const constant = pastDintConstantCpp(expr, this.untypedConstants);
          if (constant !== undefined) return constant;
        }
        // `NOT (x)` is parsed as a call: it is the operator NOT on x
        {
          const notType = untypedNotTarget(expr);
          if (notType !== undefined) {
            return untypedNotCpp(
              notType,
              this.expressionToCpp(expr.arguments[0]!.value),
            );
          }
        }
        if (
          expr.functionName.toUpperCase() === "NOT" &&
          expr.arguments.length === 1 &&
          expr.arguments[0]!.name === undefined
        ) {
          const arg = expr.arguments[0]!.value;
          return this.notToCpp(
            arg,
            `(${this.expressionToCpp(arg)})`,
            expr.unsignedNot,
          );
        }
        {
          // SIZEOF(T) / XSIZEOF(T) of a type: its size, as in a body
          const name = expr.functionName.toUpperCase();
          const arg = expr.arguments[0]?.value;
          if (
            (name === "SIZEOF" || name === "XSIZEOF") &&
            expr.arguments.length === 1 &&
            arg?.kind === "VariableExpression" &&
            arg.namesType === true
          ) {
            const declared = this.typesByName.get(arg.name.toUpperCase());
            const itfClass =
              this.options.isInterfaceType?.(arg.name) === true
                ? (this.options.interfaceClassOf?.(arg.name) ?? arg.name)
                : undefined;
            return sizeOfTypeCpp(
              itfClass !== undefined
                ? `IEC_ITF<${itfClass}>`
                : this.mapTypeRefToCpp({
                    name: arg.name,
                    ...(arg.typeLength !== undefined && {
                      maxLength: arg.typeLength,
                    }),
                  }),
              declared?.definition.kind === "StructDefinition"
                ? "struct"
                : undefined,
            );
          }
        }
        // The body's emission maps the name (a conversion, LEN) and its arguments
        if (this.options.valueToCpp !== undefined) {
          return this.options.valueToCpp(expr);
        }
        // Positional arguments are kept (`LEN('abc')`)
        return expr.arguments.some((a) => a.name !== undefined || a.isOutput)
          ? `${expr.functionName}()`
          : `${expr.functionName}(${expr.arguments
              .map((a) => this.expressionToCpp(a.value))
              .join(", ")})`;
      default:
        return "0";
    }
  }

  private literalToCpp(expr: LiteralExpression): string {
    switch (expr.literalType) {
      case "BOOL":
        return expr.value === true ? "true" : "false";
      case "INT":
        // Same lowering the expression path uses, so a STRUCT element default
        // and the identical literal in a body can't disagree — and so a 64-bit
        // default keeps every digit (`String(expr.value)` rounds above 2^53).
        return formatIntegerLiteral(
          typedDecimalPayload(expr) ?? expr.rawValue,
          expr.value as number,
        );
      case "STRING": {
        // IEC STRING literals carry their surrounding single quotes
        // in `rawValue` (`'wide hello'`); strip them before wrapping
        // in C++ double quotes — otherwise we end up with `"'…'"`.
        // The body then goes through the same `$`-escape translation the
        // expression emitter uses: a literal containing `"` or `\` (OSCAT's
        // HTML-entity tables, for one) would otherwise terminate the C++ string
        // early and fail to compile.
        const inner = expr.rawValue.replace(/^'|'$/g, "");
        return `"${translateIECString(stringBodyBeforeNul(inner).body)}"`;
      }
      case "WSTRING": {
        // IEC WSTRING literals are double-quoted; strip either form
        // for safety. The C++ prefix is `u` (char16_t) — `L"…"`
        // (wchar_t) is 32-bit on Linux/AVR and wouldn't bind to
        // IECWStringVar's char16_t* ctor.
        const inner = expr.rawValue.replace(/^["']|["']$/g, "");
        return `u"${translateIECString(stringBodyBeforeNul(inner, true).body, true)}"`;
      }
      case "REAL": {
        // A decimal point keeps `3.0 / 2.0` a REAL division, as in a body.
        const str = String(expr.value);
        return str.includes(".") || /[eE]/.test(str) ? str : `${str}.0`;
      }
      case "CHAR":
      case "WCHAR": {
        const { wide, units } = charLiteralUnits(expr.rawValue);
        return `static_cast<${wide ? "WCHAR_t" : "CHAR_t"}>(${Math.max(units[0] ?? 0, 0)})`;
      }
      case "TIME":
      case "LTIME":
      case "DATE":
      case "LDATE":
      case "TIME_OF_DAY":
      case "LTIME_OF_DAY":
      case "DATE_AND_TIME":
      case "LDATE_AND_TIME":
        return temporalLiteralCpp(expr.literalType, String(expr.value))!;
      default:
        return String(expr.value);
    }
  }

  private variableToCpp(expr: VariableExpression): string {
    let result = expr.name;
    const nameUpper = expr.name.toUpperCase();

    // A member of several enums, settled by its target's type.
    if (expr.enumType !== undefined) return `${expr.enumType}::${expr.name}`;

    // Bare enum member: Stopped → Irrigation_State::Stopped
    const enumEntry = this.enumMemberToType.get(nameUpper);
    const enumName =
      enumEntry === undefined
        ? this.options.libraryEnumOfValue?.(nameUpper)
        : (expr.defaultEnumType ?? enumEntry.typeName);
    if (
      enumName &&
      expr.fieldAccess.length === 0 &&
      // A library's global the checker read the name as
      expr.libraryGlobal !== true
    ) {
      return `${enumName}::${expr.name}`;
    }

    // Enum qualified access: TrafficState.RED → TrafficState::RED
    if (this.knownEnumNames.has(nameUpper) && expr.fieldAccess.length === 1) {
      return `${expr.name}::${expr.fieldAccess[0]}`;
    }

    const steps: readonly AccessStep[] = expr.accessChain ?? [
      ...(expr.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: expr.subscripts }]
        : []),
      ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ];
    for (const step of steps) {
      if (step.kind === "field") result += `.${step.name}`;
      else if (step.kind === "subscript") {
        const indices = step.indices.map((i) => this.expressionToCpp(i));
        result +=
          indices.length === 1 ? `[${indices[0]!}]` : `(${indices.join(", ")})`;
      }
    }

    if (expr.isDereference) {
      result = `*${result}`;
    }

    return result;
  }

  /** Folded untyped integer constants of this emission. */
  private untypedConstants: UntypedIntegerCache = {
    plain: new WeakMap(),
    excluded: new WeakMap(),
  };

  private binaryExprToCpp(expr: BinaryExpression): string {
    const chain = leftChain(expr);
    let code = this.expressionToCpp(chain[0]!.left);
    for (const e of chain) {
      const folded =
        e === expr ? undefined : pastDintConstantCpp(e, this.untypedConstants);
      code =
        folded ?? this.binaryNodeToCpp(e, code, this.expressionToCpp(e.right));
      // The caller casts the whole
      if (e !== expr) code = this.enumCastsToCpp(e, code);
    }
    return code;
  }

  /** C++ for `expr` with its operands already emitted. */
  private binaryNodeToCpp(
    expr: BinaryExpression,
    leftCode: string,
    rightCode: string,
  ): string {
    const [left, right] = divisionOperands(expr, leftCode, rightCode);
    // An integer power stored in a REAL or LREAL (markRealPowers); else a
    // constant integer power is its exact value
    if (expr.operator === "**") {
      const exact =
        expr.realPower === true
          ? undefined
          : untypedIntegerConstant(expr, false, this.untypedConstants);
      return exact !== undefined
        ? formatIntegerLiteral(exact.value.toString(), Number(exact.value))
        : `std::pow(static_cast<double>(${left}), static_cast<double>(${right}))`;
    }
    // Date arithmetic in a default goes by days, as in a body.
    const temporal = (e: Expression): string | undefined => {
      const t = e.resolvedType;
      return t?.typeKind === "elementary"
        ? (t as ElementaryType).name.toUpperCase()
        : literalTemporalType(e);
    };
    const dated = temporalArithmeticCpp(
      expr.operator,
      temporal(expr.left),
      temporal(expr.right),
      left,
      right,
    );
    if (dated !== undefined) return dated;
    // An LTIME times an integer wraps, as in a body
    const integer = (e: Expression): boolean =>
      isUntypedIntegerConstant(e) ||
      WRAPPING_COMPUTE_TYPE[this.elementaryBase(e) ?? ""] !== undefined;
    if (
      expr.operator === "*" &&
      ((temporal(expr.left) === "LTIME" && integer(expr.right)) ||
        (temporal(expr.right) === "LTIME" && integer(expr.left)))
    ) {
      return longTemporalCpp("*", left, right);
    }

    const opMap: Record<string, string> = {
      "+": "+",
      "-": "-",
      "*": "*",
      "/": "/",
      MOD: "%",
      "**": "/* pow */",
      AND: "&",
      AND_THEN: "&&",
      OR: "|",
      OR_ELSE: "||",
      XOR: "^",
      "=": "==",
      "<>": "!=",
      "<": "<",
      ">": ">",
      "<=": "<=",
      ">=": ">=",
    };

    const cppOp = opMap[expr.operator] ?? expr.operator;
    if (expr.operator === "AND_THEN" || expr.operator === "OR_ELSE") {
      return `(static_cast<bool>(${left})) ${cppOp} (static_cast<bool>(${right}))`;
    }
    // AND/OR/XOR are bitwise, as in a POU body (BOOL operands included).
    if (["AND", "OR", "XOR"].includes(expr.operator)) {
      if (expr.computeAs !== undefined) {
        const t = `${expr.computeAs}_t`;
        return `static_cast<${t}>(${left}) ${cppOp} static_cast<${t}>(${right})`;
      }
      // BOOL operands: C++ gives `bool & bool` an int, which NOT() rejects
      if (isBoolLogic(expr, (e) => this.elementaryBase(e))) {
        return `static_cast<bool>((${left}) ${cppOp} (${right}))`;
      }
      return `(${left}) ${cppOp} (${right})`;
    }
    // Parenthesise a comparison nested in a comparison (a chain).
    if (isComparison(expr.operator)) {
      // A POINTER TO or REF_TO STRING compared itself is no text comparison
      const texts =
        expr.comparesReferences === true
          ? undefined
          : stringComparisonCpp(
              expr.left,
              expr.right,
              left,
              right,
              cppOp,
              (name) => this.comparedAliasBase(name),
            );
      if (texts !== undefined) return texts;
      const mixed = mixedSignComparisonCpp(expr, left, right, cppOp);
      if (mixed !== undefined) return mixed;
      const l = isComparisonExpr(expr.left) ? `(${left})` : left;
      const r = isComparisonExpr(expr.right) ? `(${right})` : right;
      return `${l} ${cppOp} ${r}`;
    }
    if (expr.operator === "MOD") {
      // A TOD or DT MOD a TIME: the time within that period; a TIME, DATE,
      // TOD or DT MOD a number or duration: unsigned (as in a body)
      const lk = literalTemporalType(expr.left);
      const rk = literalTemporalType(expr.right);
      if ((lk === "TIME_OF_DAY" || lk === "DATE_AND_TIME") && rk === "TIME") {
        return `iec_temporal_mod_period(${left}, ${right})`;
      }
      if (
        lk === "TIME" ||
        lk === "DATE" ||
        lk === "TIME_OF_DAY" ||
        lk === "DATE_AND_TIME"
      ) {
        return `iec_temporal_mod(${left}, ${right})`;
      }
    }
    if (expr.divideByValue !== undefined && expr.operator === "/") {
      return `iec_quotient(${left}, ${right})`;
    }
    // MOD by a divisor that may be 0 gives 0 (Table 29, note e)
    if (
      expr.operator === "MOD" &&
      (expr.divideByValue !== undefined || !isNonZeroIntegerLiteral(expr.right))
    ) {
      return `iec_mod(${left}, ${right})`;
    }
    const wrapped = WRAPPING_ARITHMETIC[expr.operator];
    const computed = wrapped === undefined ? undefined : this.computeType(expr);
    if (computed !== undefined) {
      return `strucpp::${wrapped}<${computed}_t>({${left}, ${right}})`;
    }
    return `${left} ${cppOp} ${right}`;
  }

  /** operandTypes of the binary expressions met. */
  private operandTypesCache = new WeakMap<Expression, OperandTypes>();

  /** The operands of the arithmetic of `e`: one typed, all integers, one of 64 bits. */
  private operandTypes(e: Expression): OperandTypes {
    // `2000000000 * 2` beside a typed operand: wide by its own value
    const constant = untypedIntegerConstant(e, false, this.untypedConstants);
    if (constant !== undefined) {
      const { value } = constant;
      return {
        typed: false,
        integers: true,
        wide: value > 2147483647n || value < -2147483648n,
      };
    }
    if (e.kind === "ParenthesizedExpression" && e.foldedConstant !== true) {
      return this.operandTypes(e.expression);
    }
    if (e.kind === "UnaryExpression" && e.operator !== "NOT") {
      return this.operandTypes(e.operand);
    }
    const arithmetic = (b: Expression): b is BinaryExpression =>
      b.kind === "BinaryExpression" &&
      ["+", "-", "*", "/", "MOD"].includes(b.operator);
    if (arithmetic(e)) {
      const chain = [e];
      let first = e.left;
      while (
        arithmetic(first) &&
        !this.operandTypesCache.has(first) &&
        untypedIntegerConstant(first, false, this.untypedConstants) ===
          undefined
      ) {
        chain.push(first);
        first = first.left;
      }
      let types = this.operandTypesCache.get(first) ?? this.operandTypes(first);
      for (const b of chain.reverse()) {
        const right = this.operandTypes(b.right);
        types = {
          typed: types.typed || right.typed,
          integers: types.integers && right.integers,
          wide: types.wide || right.wide || b.divideAs !== undefined,
        };
        this.operandTypesCache.set(b, types);
      }
      return types;
    }
    const base =
      this.enumOperandBase(e) ??
      this.elementaryBase(e) ??
      (e.kind === "FunctionCallExpression"
        ? this.options.callType?.(e)
        : undefined) ??
      "";
    return {
      typed: true,
      integers: WRAPPING_COMPUTE_TYPE[base] !== undefined,
      wide: base === "LINT",
    };
  }

  /**
   * The type +, - and * of integers with a typed operand are computed in, as in
   * a body; undefined for literals only, which C++ computes as written.
   */
  private computeType(expr: Expression): string | undefined {
    const { typed, integers, wide } = this.operandTypes(expr);
    if (!integers || !typed) return undefined;
    return wide ? "LINT" : "DINT";
  }

  /**
   * NOT of a typed bit string other than BOOL (an alias included) is its
   * complement in that width, as in a body; any other operand keeps `!`.
   */
  private notToCpp(
    operandExpr: Expression,
    operand: string,
    unsigned?: string,
  ): string {
    // NOT of an untyped constant that untypedNotTarget gives no type is logical
    const base = isUntypedIntegerConstant(operandExpr)
      ? undefined
      : (this.enumOperandBase(operandExpr) ??
        this.operandBitString(operandExpr));
    // A sum or product, not typed here: its C++ type decides
    if (base === undefined && this.isTypedArithmetic(operandExpr)) {
      return `strucpp::iec_not(${operand})`;
    }
    // NOT of an integer is its complement in its type, as in a body
    return base === undefined
      ? `!${operand}`
      : `static_cast<${unsigned ?? base}_t>(~static_cast<${base}_t>(${operand}))`;
  }

  /** `a + 1`, `a MOD b`, in parentheses or not, but no untyped constant. */
  private isTypedArithmetic(expr: Expression): boolean {
    let inner = expr;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    return (
      inner.kind === "BinaryExpression" &&
      ["+", "-", "*", "/", "MOD"].includes(inner.operator) &&
      !isUntypedIntegerConstant(inner)
    );
  }

  /** The integer or bit-string type an operand is known to have: its type, or a typed literal's prefix. */
  private operandBitString(expr: Expression): string | undefined {
    const t = expr.resolvedType;
    if (t?.typeKind === "elementary") {
      return this.bitStringBase((t as ElementaryType).name);
    }
    if (expr.kind === "ParenthesizedExpression") {
      return this.operandBitString(expr.expression);
    }
    // NOT, AND, OR, XOR of a bit string keep its type
    if (expr.kind === "UnaryExpression" && expr.operator === "NOT") {
      return this.operandBitString(expr.operand);
    }
    if (
      expr.kind === "BinaryExpression" &&
      ["AND", "OR", "XOR"].includes(expr.operator)
    ) {
      // The wider of the two, whatever their order
      const l = this.operandBitString(expr.left);
      const r = this.operandBitString(expr.right);
      if (l === undefined || r === undefined) return l ?? r;
      return BIT_STRING_WIDTHS.indexOf(r) > BIT_STRING_WIDTHS.indexOf(l)
        ? r
        : l;
    }
    if (expr.kind === "FunctionCallExpression") {
      const name = expr.functionName.toUpperCase();
      const first = expr.arguments[0]?.value;
      // SHL, SHR, ROL, ROR and NOT (x) give IN's type
      if (
        ["SHL", "SHR", "ROL", "ROR", "NOT"].includes(name) &&
        first !== undefined
      ) {
        return this.operandBitString(first);
      }
    }
    if (expr.kind === "LiteralExpression" && (expr.typePrefix ?? "") !== "") {
      return this.bitStringBase(expr.typePrefix!);
    }
    return undefined;
  }

  private unaryExprToCpp(expr: UnaryExpression): string {
    const minimum = this.negativeLiteralMin(expr);
    if (minimum !== undefined) return minimum;
    const operand = this.expressionToCpp(expr.operand);
    // NOT of an untyped constant typed from the element (`w : WORD := NOT 16#0F`)
    const contextType = untypedNotTarget(expr);
    if (contextType !== undefined) {
      return untypedNotCpp(contextType, operand);
    }
    if (expr.operator === "NOT") {
      return this.notToCpp(expr.operand, operand, expr.unsignedNot);
    }

    const computed =
      expr.operator === "-"
        ? (expr.signedNegation ??
          (expr.signedAs === "LINT" ? "LINT" : this.computeType(expr.operand)))
        : undefined;
    if (computed !== undefined && expr.operand.kind !== "LiteralExpression") {
      return `strucpp::iec_neg<${computed}_t>(${operand})`;
    }
    return signedCpp(expr.operator, operand);
  }

  /** `-9223372036854775808` as a C++ constant expression: its magnitude needs unsigned. */
  private negativeLiteralMin(expr: UnaryExpression): string | undefined {
    if (expr.operator !== "-") return undefined;
    let operand = expr.operand;
    while (operand.kind === "ParenthesizedExpression") {
      operand = operand.expression;
    }
    if (
      operand.kind !== "LiteralExpression" ||
      operand.literalType !== "INT" ||
      operand.typePrefix !== undefined
    ) {
      return undefined;
    }
    const exact = exactIntegerValue(expr);
    return exact === -9223372036854775808n
      ? formatIntegerLiteral(exact.toString(), Number(exact))
      : undefined;
  }

  /**
   * Evaluate a constant expression to a number.
   * Used for array dimension calculations.
   */
  private evaluateConstantExpression(expr: Expression): number {
    const exact = this.evaluateConstantBig(expr);
    return exact === undefined ? 0 : Number(exact);
  }

  /** Constant arithmetic on integer literals, exact past the precision of a double. */
  private evaluateConstantBig(expr: Expression): bigint | undefined {
    if (expr.kind === "LiteralExpression") {
      const literal = exactIntegerValue(expr);
      if (literal !== undefined) return literal;
      return typeof expr.value === "number"
        ? BigInt(Math.trunc(expr.value))
        : undefined;
    }
    if (expr.kind === "UnaryExpression") {
      const inner = this.evaluateConstantBig(expr.operand);
      if (inner === undefined) return undefined;
      return expr.operator === "-" ? -inner : inner;
    }
    if (expr.kind !== "BinaryExpression") return undefined;
    const left = this.evaluateConstantBig(expr.left);
    const right = this.evaluateConstantBig(expr.right);
    if (left === undefined || right === undefined) return undefined;
    switch (expr.operator) {
      case "+":
        return left + right;
      case "-":
        return left - right;
      case "*":
        return left * right;
      case "/":
        return right === 0n ? undefined : left / right;
      case "MOD":
        return right === 0n ? 0n : left % right;
      default:
        return undefined;
    }
  }

  /**
   * Emit a line of output
   */
  private emit(line: string): void {
    this.output.push(line);
  }
}

/**
 * Generate C++ type definitions from a type registry
 */
export function generateTypeCode(
  registry: TypeRegistry,
  options?: Partial<TypeCodeGenOptions>,
): string {
  const generator = new TypeCodeGenerator(options);
  return generator.generateFromRegistry(registry);
}

/**
 * `iec_size_of_type<T>::value`, with `T` spelt so that no member, FUNCTION,
 * METHOD or ACTION of the same name hides it. `classKey` names a STRUCT
 * (`struct`) or a FUNCTION_BLOCK (`class`).
 */
export function sizeOfTypeCpp(
  cppType: string,
  classKey: "struct" | "class" | undefined,
): string {
  // Qualified already where a member has the type's name
  cppType = cppType.replace(/^::strucpp::/, "");
  const itf = /^IEC_ITF<(\w+)>$/.exec(cppType);
  const spelt =
    itf !== null
      ? `::strucpp::IEC_ITF<class ::strucpp::${itf[1]}>`
      : classKey !== undefined
        ? `${classKey} ::strucpp::${cppType}`
        : /^\w+$/.test(cppType)
          ? `::strucpp::${cppType}`
          : cppType;
  return `strucpp::iec_size_of_type<${spelt}>::value`;
}
