// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Library Compiler
 *
 * Compiles ST source files into a library: manifest + C++ output.
 * Libraries expose their functions, FBs, and types for use by other compilations.
 */

import { CODE_KEYS } from "../semantic/call-reads.js";
import { edgeInputsOf } from "../semantic/lower-edge-inputs.js";
import { typeSizeOptions } from "../semantic/type-sizes.js";
import { typeNamed, declarationNamed } from "../frontend/declaration-index.js";
import { writtenInitializer } from "../frontend/type-defaults.js";
import type {
  LibraryChunk,
  LibraryCompileError,
  LibraryCompileResult,
  LibraryEffects,
  LibraryFunctionEntry,
  StlibCompileResult,
  StlibArchive,
} from "./library-manifest.js";
import type {
  LibraryGroupOwnership,
  LibraryTopLevelKind,
} from "./library-ownership.js";
import {
  libraryDeclaredListOf,
  libraryDeclaredNameOf,
  libraryDeclaredNamesOf,
} from "./library-shared-declarations.js";
import { compile } from "../index.js";
import {
  globalConstantValues,
  signRules,
  localConstantValue,
  type RecordedConstant,
} from "../semantic/array-bounds.js";
import {
  manifestSpellings,
  spellingsOf,
} from "../semantic/declared-spellings.js";
import type { CompileError, CompileResult } from "../types.js";
import {
  DialectError,
  FEATURES,
  hasFeature,
  resolveDialect,
} from "../dialect.js";
import { missingDialectLibraries } from "./dialect-libraries.js";
import { defaultStringLength } from "../semantic/string-default-length.js";
import { buildChunks, buildGroupChunks } from "./library-chunks.js";
import type { LibraryGroupSourceFile } from "./library-group.js";
import { addReexports } from "./library-merged-declarations.js";
import { compileLibraryGroup } from "./library-group-compiler.js";
import { isLtimeConstantExpression } from "../semantic/type-checker.js";
import { type ConstantLookup, withConstantValues } from "./constant-values.js";
import { givenEnOf } from "../semantic/standard-parameter-names.js";
import { archivedFunctionName } from "../semantic/bit-conversions.js";
import { isElementaryType } from "../semantic/type-registry.js";
import {
  globalDeclaration,
  memberDeclaration,
  aliasElementary,
  arrayElementType,
  enumMembers,
  constantBound,
  constantLookupOf,
} from "./constant-lookup.js";
import { StdFunctionRegistry } from "../semantic/std-function-registry.js";
import { exactIntegerValue, untypedIntegerConstant } from "../literal-utils.js";
import { nameDependencyTypes } from "./manifest-type-names.js";
import { headerSubrangeLow } from "./library-utils.js";
import { enumDefaultName } from "../backend/type-codegen.js";
import { isInputDefaultFunction } from "../semantic/lower-input-defaults.js";
import { stNamespaceOfName } from "../semantic/library-namespaces.js";
import { isGlobalListName } from "../semantic/global-lists.js";
import {
  RUNTIME_NAMESPACE_NAMES,
  wrapperNameIsTaken,
} from "../backend/global-naming.js";
import {
  globalCppNamesOf,
  libraryCppName,
  libraryDeclaredCppNames,
  libraryGlobalCppNames,
} from "../backend/pou-naming.js";
import type { MemberManglingContext } from "../backend/member-mangling.js";
import { methodRenamingOf } from "../semantic/method-mangling.js";
import { dependenciesOf } from "./own-library-references.js";
import {
  isRuntimeLibrary,
  withoutRuntimeFunctions,
} from "./runtime-library.js";
import { usesOf } from "./used-declarations.js";
import { recordedCppRenames } from "./clash-renames.js";
import { giveRoles, type FunctionRole } from "../semantic/memory-roles.js";
import {
  mangledMemberName,
  collisionsIn,
  memberFunctionNamesByFB,
  typeShadowingMemberNames,
  declaredTypeNamesOf,
  userDefinedTypeNames,
  methodVariablesOf,
} from "../backend/member-mangling.js";
import {
  nativeLanguageFor,
  type NativeSource,
  partitionLibrarySources,
  projectNativeHeaderToSt,
} from "./native-sources.js";
import type {
  LibraryFBEntry,
  LibraryManifest,
  LibraryMethodEntry,
  LibraryPropertyEntry,
  LibraryTypeEntry,
  LibraryVarType,
} from "./library-manifest.js";
import { inoutPositionsOf } from "./block-parameter-order.js";
import type {
  ASTNode,
  DeclaredAccess,
  ArrayDefinition,
  BinaryExpression,
  CompilationUnit,
  InterfaceDeclaration,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  MethodDeclaration,
  PropertyDeclaration,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VarBlockType,
  VarDeclaration,
  VariableExpression,
  Visibility,
} from "../frontend/ast.js";
import { accessorAccess, type Accessor } from "../semantic/accessor-access.js";

/**
 * Serialize a VAR_INPUT initial-value expression back into an ST string for the
 * manifest (e.g. `255`, `-1`, `10.0`, `T#100ms`, `TRUE`, `MY_CONST`). Parameter
 * defaults are almost always literals or simple expressions; the cases below
 * cover them. Returns undefined for anything it can't faithfully render, so the
 * caller omits the field rather than emit a wrong default.
 */
function serializeInitialValue(
  expr: Expression,
  /** The text a bare name stands for (a constant's value); the name otherwise. */
  constant?: (name: string) => string | undefined,
): string | undefined {
  switch (expr.kind) {
    case "LiteralExpression":
      return expr.rawValue;
    case "VariableExpression":
      // A bare named constant/enum used as a default. A global or a member
      // path is folded to a literal by the caller (`foldLiteralValue`); one
      // that reaches here is dropped.
      return expr.subscripts.length === 0 &&
        expr.fieldAccess.length === 0 &&
        !expr.isDereference
        ? (constant?.(expr.name) ?? expr.name)
        : undefined;
    case "UnaryExpression": {
      const operand = serializeInitialValue(expr.operand, constant);
      if (operand === undefined) return undefined;
      const text =
        expr.operand.kind === "BinaryExpression" ||
        expr.operand.kind === "UnaryExpression"
          ? `(${operand})`
          : operand;
      return expr.operator === "NOT"
        ? `NOT ${text}`
        : `${expr.operator}${text}`;
    }
    case "ParenthesizedExpression": {
      const inner = serializeInitialValue(expr.expression, constant);
      return inner === undefined ? undefined : `(${inner})`;
    }
    case "BinaryExpression": {
      const left = serializeInitialValue(expr.left, constant);
      const right = serializeInitialValue(expr.right, constant);
      return left === undefined || right === undefined
        ? undefined
        : `${operandText(expr, expr.left, left)} ${expr.operator} ${operandText(expr, expr.right, right)}`;
    }
    case "ArrayLiteralExpression": {
      if (expr.fill === true || expr.fillRest !== undefined) return undefined;
      const parts = expr.elements.map((e) =>
        serializeInitialValue(e, constant),
      );
      return parts.some((p) => p === undefined)
        ? undefined
        : `[${parts.join(", ")}]`;
    }
    case "FunctionCallExpression": {
      // A standard function or conversion with positional arguments
      // (`LTIME_TO_TIME(LTIME#4s)`): a consumer resolves it the same way; or
      // the library's FUNCTION of a default (lower-input-defaults.ts)
      if (
        expr.instance !== undefined ||
        takesAddress(expr) ||
        expr.arguments.some((a) => a.name !== undefined || a.isOutput) ||
        (!isInputDefaultFunction(expr.functionName) &&
          !STD_FUNCTIONS.isStandardFunction(expr.functionName))
      ) {
        return undefined;
      }
      const args = expr.arguments.map((a) =>
        serializeInitialValue(a.value, constant),
      );
      return args.some((a) => a === undefined)
        ? undefined
        : `${archivedFunctionName(expr)}(${args.join(", ")})`;
    }
    default:
      return undefined;
  }
}

/** ST's binary operators, the loosest first. */
const OPERATOR_LEVELS: ReadonlyArray<readonly string[]> = [
  ["OR", "OR_ELSE"],
  ["XOR"],
  ["AND", "AND_THEN", "&"],
  ["=", "<>"],
  ["<", ">", "<=", ">="],
  ["+", "-"],
  ["*", "/", "MOD"],
  ["**"],
];

/** The text of an operand of `expr`, in parentheses where the operator would otherwise split it. */
function operandText(
  expr: BinaryExpression,
  operand: Expression,
  text: string,
): string {
  const level = (operator: string): number =>
    OPERATOR_LEVELS.findIndex((l) => l.includes(operator.toUpperCase()));
  if (operand.kind === "UnaryExpression") {
    return expr.operator === "**" || operand.operator === "NOT"
      ? `(${text})`
      : text;
  }
  if (operand.kind !== "BinaryExpression") return text;
  const own = level(expr.operator);
  const inner = level(operand.operator);
  return inner > own || (inner === own && inner >= 0 && operand === expr.left)
    ? text
    : `(${text})`;
}

/** Whether `expr` is or contains an array literal (a parameter default cannot pad one). */
function containsArrayLiteral(expr: Expression): boolean {
  switch (expr.kind) {
    case "ArrayLiteralExpression":
      return true;
    case "ParenthesizedExpression":
      return containsArrayLiteral(expr.expression);
    case "UnaryExpression":
      return containsArrayLiteral(expr.operand);
    case "BinaryExpression":
      return (
        containsArrayLiteral(expr.left) || containsArrayLiteral(expr.right)
      );
    case "FunctionCallExpression":
      return expr.arguments.some((a) => containsArrayLiteral(a.value));
    default:
      return false;
  }
}

/** The name a global is declared by, where one past a local of its name was given its list's (`GVL__Z`). */
function globalName(expr: VariableExpression): string {
  const prefix = `${expr.globalList?.toUpperCase()}__`;
  return expr.globalList !== undefined &&
    expr.name.toUpperCase().startsWith(prefix)
    ? expr.name.slice(prefix.length)
    : expr.name;
}

/** The declaration a global's name or member path (`lg.q`) ends at. */
function globalMemberDeclaration(
  expr: VariableExpression,
  ast: CompilationUnit,
): VarDeclaration | undefined {
  if (expr.subscripts.length > 0 || expr.isDereference) return undefined;
  let declaration = globalDeclaration(globalName(expr), ast);
  if (declaration === undefined) return undefined;
  for (const field of expr.fieldAccess) {
    const next = memberDeclaration(declaration.type, field, ast);
    if (next === undefined) return undefined;
    declaration = next;
  }
  return declaration;
}

/** Whether `expr` names a global, directly or through a member path. */
function isGlobalReference(expr: Expression, ast: CompilationUnit): boolean {
  switch (expr.kind) {
    case "VariableExpression":
      return (
        expr.subscripts.length === 0 &&
        !expr.isDereference &&
        globalDeclaration(globalName(expr), ast) !== undefined
      );
    case "ParenthesizedExpression":
      return isGlobalReference(expr.expression, ast);
    case "UnaryExpression":
      return isGlobalReference(expr.operand, ast);
    case "BinaryExpression":
      return (
        isGlobalReference(expr.left, ast) || isGlobalReference(expr.right, ast)
      );
    case "ArrayLiteralExpression":
      return expr.elements.some((e) => isGlobalReference(e, ast));
    case "FunctionCallExpression":
      return expr.arguments.some((a) => isGlobalReference(a.value, ast));
    default:
      return false;
  }
}

/**
 * `expr` with every global or member path replaced by the constant initial
 * value it ends at. Undefined when any part is not a literal (a bare name, a
 * non-constant value or a cycle), so the caller drops the default rather than
 * let a consumer read a different object or a wrong value.
 */
function foldLiteralValue(
  expr: Expression,
  ast: CompilationUnit,
  seen: Set<VarDeclaration>,
  /** A bare name at the type's own level is a global; inside a member's initial value it may be an FB member. */
  bareAllowed = false,
): Expression | undefined {
  switch (expr.kind) {
    case "LiteralExpression":
      return expr;
    case "VariableExpression": {
      if (expr.subscripts.length > 0 || expr.isDereference) return undefined;
      // Inside a member's initial value any name may be an FB member, whose
      // own value the type-level fold cannot see.
      if (!bareAllowed) return undefined;
      const declaration = globalMemberDeclaration(expr, ast);
      if (
        declaration === undefined ||
        declaration.initialValue === undefined ||
        seen.has(declaration)
      ) {
        return undefined;
      }
      seen.add(declaration);
      const folded = foldLiteralValue(
        declaration.initialValue,
        ast,
        seen,
        // A global's own initial value names globals too
        expr.fieldAccess.length === 0,
      );
      seen.delete(declaration);
      return folded;
    }
    case "UnaryExpression": {
      const operand = foldLiteralValue(expr.operand, ast, seen, bareAllowed);
      return operand === undefined ? undefined : { ...expr, operand };
    }
    case "ParenthesizedExpression": {
      const inner = foldLiteralValue(expr.expression, ast, seen, bareAllowed);
      return inner === undefined ? undefined : { ...expr, expression: inner };
    }
    case "BinaryExpression": {
      const left = foldLiteralValue(expr.left, ast, seen, bareAllowed);
      const right = foldLiteralValue(expr.right, ast, seen, bareAllowed);
      return left === undefined || right === undefined
        ? undefined
        : { ...expr, left, right };
    }
    case "ArrayLiteralExpression": {
      if (expr.fill === true || expr.fillRest !== undefined) return undefined;
      const elements = expr.elements.map((e) =>
        foldLiteralValue(e, ast, seen, bareAllowed),
      );
      return elements.some((e) => e === undefined)
        ? undefined
        : { ...expr, elements: elements as Expression[] };
    }
    case "FunctionCallExpression": {
      if (
        expr.instance !== undefined ||
        takesAddress(expr) ||
        expr.arguments.some((a) => a.name !== undefined || a.isOutput) ||
        !STD_FUNCTIONS.isStandardFunction(expr.functionName)
      ) {
        return undefined;
      }
      const args = expr.arguments.map((a) => {
        const value = foldLiteralValue(a.value, ast, seen, bareAllowed);
        return value === undefined ? undefined : { ...a, value };
      });
      return args.some((a) => a === undefined)
        ? undefined
        : { ...expr, arguments: args as typeof expr.arguments };
    }
    default:
      return undefined;
  }
}

const STD_FUNCTIONS = new StdFunctionRegistry();

/** `ADR(g)`: its operand is a variable, which no value or bare name stands for in a consumer. */
function takesAddress(call: FunctionCallExpression): boolean {
  return /^(ADR|BITADR)$/i.test(call.functionName);
}

/**
 * An LTIME constant expression, also through the library's own LTIME
 * CONSTANTs (`KTC`, `-KTC`, `(KTC)`).
 */
function isLtimeDefault(expr: Expression, ast: CompilationUnit): boolean {
  if (isLtimeConstantExpression(expr)) return true;
  switch (expr.kind) {
    case "ParenthesizedExpression":
      return isLtimeDefault(expr.expression, ast);
    case "UnaryExpression":
      return (
        (expr.operator === "-" || expr.operator === "+") &&
        isLtimeDefault(expr.operand, ast)
      );
    case "VariableExpression": {
      if (
        expr.subscripts.length > 0 ||
        expr.fieldAccess.length > 0 ||
        expr.isDereference
      ) {
        return false;
      }
      const upper = expr.name.toUpperCase();
      return ast.globalVarBlocks.some(
        (b) =>
          b.isConstant &&
          b.declarations.some(
            (d) =>
              d.names.some((n) => n.toUpperCase() === upper) &&
              (d.type.referenceKind ?? "none") === "none" &&
              d.type.arrayDimensions === undefined &&
              aliasElementary(d.type.name, ast) === "LTIME",
          ),
      );
    }
    default:
      return false;
  }
}

/** The alias TYPE entry a dependency library declares under `name`, else undefined. */
function dependencyTypeAlias(
  name: string,
  dependencies: readonly StlibArchive[],
): LibraryTypeEntry | undefined {
  const upper = name.toUpperCase();
  for (const archive of dependencies) {
    const t = archive.manifest.types.find(
      (x) =>
        x.name.toUpperCase() === upper || x.cppName?.toUpperCase() === upper,
    );
    if (t !== undefined) return t.kind === "alias" ? t : undefined;
  }
  return undefined;
}

/** The element type name of the array `name` aliases, own or from a dependency, else undefined. */
function arrayElementOfType(
  name: string,
  ast: CompilationUnit,
  dependencies: readonly StlibArchive[],
  seen: Set<string> = new Set(),
): string | undefined {
  const upper = name.toUpperCase();
  if (seen.has(upper)) return undefined;
  seen.add(upper);
  const own = declarationNamed(ast.types, upper);
  if (own !== undefined) {
    const def = own.definition;
    if (def.kind === "ArrayDefinition") return def.elementType.name;
    if (
      def.kind === "TypeReference" &&
      (def.referenceKind ?? "none") === "none" &&
      def.arrayDimensions === undefined
    ) {
      return arrayElementOfType(def.name, ast, dependencies, seen);
    }
    return undefined;
  }
  const dep = dependencyTypeAlias(name, dependencies);
  if (dep === undefined) return undefined;
  if (
    (Array.isArray(dep.arrayDimensions) || Array.isArray(dep.arrayShape)) &&
    typeof dep.elementTypeName === "string"
  ) {
    return dep.elementTypeName;
  }
  if (typeof dep.baseType === "string") {
    return arrayElementOfType(dep.baseType, ast, dependencies, seen);
  }
  return undefined;
}

/** Whether an array `name`'s leaf element type is TIME, through aliases and nested arrays. */
function isTimeArrayType(
  name: string,
  ast: CompilationUnit,
  dependencies: readonly StlibArchive[],
  seen: Set<string> = new Set(),
): boolean {
  const element = arrayElementOfType(name, ast, dependencies, seen);
  return (
    element !== undefined &&
    isTimeArrayElementType(element, ast, dependencies, new Set())
  );
}

/** Whether an array element's type chain reaches TIME, nested arrays and aliases included. */
function isTimeArrayElementType(
  name: string,
  ast: CompilationUnit,
  dependencies: readonly StlibArchive[],
  seen: Set<string> = new Set(),
): boolean {
  const upper = name.toUpperCase();
  if (upper === "TIME") return true;
  if (seen.has(upper)) return false;
  seen.add(upper);
  const own = declarationNamed(ast.types, upper);
  if (own !== undefined) {
    const def = own.definition;
    if (def.kind === "TypeReference") {
      if (
        (def.referenceKind ?? "none") !== "none" ||
        def.arrayDimensions !== undefined
      ) {
        return false;
      }
      return isTimeArrayElementType(def.name, ast, dependencies, seen);
    }
    if (def.kind === "ArrayDefinition") {
      return isTimeArrayElementType(
        def.elementType.name,
        ast,
        dependencies,
        seen,
      );
    }
    return false;
  }
  const dep = dependencyTypeAlias(name, dependencies);
  if (dep === undefined) return false;
  if (
    (Array.isArray(dep.arrayDimensions) || Array.isArray(dep.arrayShape)) &&
    typeof dep.elementTypeName === "string"
  ) {
    return isTimeArrayElementType(dep.elementTypeName, ast, dependencies, seen);
  }
  if (typeof dep.baseType === "string") {
    return isTimeArrayElementType(dep.baseType, ast, dependencies, seen);
  }
  return false;
}

/** Serialize a TIME ARRAY default with each LTIME leaf wrapped as LTIME_TO_TIME. */
function serializeTimeArrayValue(
  expr: Expression,
  constant: (name: string) => string | undefined,
  ast: CompilationUnit,
): string | undefined {
  if (expr.kind === "ArrayLiteralExpression") {
    if (expr.fill === true || expr.fillRest !== undefined) return undefined;
    const parts = expr.elements.map((e) =>
      serializeTimeArrayValue(e, constant, ast),
    );
    return parts.some((p) => p === undefined)
      ? undefined
      : `[${parts.join(", ")}]`;
  }
  const inner = serializeInitialValue(expr, constant);
  return inner !== undefined && isLtimeDefault(expr, ast)
    ? `LTIME_TO_TIME(${inner})`
    : inner;
}

/**
 * Serialize a variable's type reference into the manifest format,
 * preserving array dimensions and reference qualifiers.
 */
function serializeVarType(
  name: string,
  typeRef: TypeReference,
): LibraryVarType {
  // An ANY input keeps its generic type; the consumer builds the descriptor
  const entry: LibraryVarType =
    typeRef.anyConstraint !== undefined
      ? { name, type: typeRef.anyConstraint, anyInput: true }
      : { name, type: typeRef.name };
  if (typeRef.bitVariable === true) entry.bit = true;
  if (typeRef.arrayDimensions && typeRef.arrayDimensions.length > 0) {
    entry.arrayDimensions = typeRef.arrayDimensions;
  }
  if (typeRef.elementTypeName) {
    entry.elementTypeName = typeRef.elementTypeName;
  }
  if (typeRef.elementReferenceChain) {
    entry.elementReferenceChain = typeRef.elementReferenceChain;
  }
  if (typeRef.referenceKind && typeRef.referenceKind !== "none") {
    entry.referenceKind = typeRef.referenceKind;
  }
  if (typeRef.referenceChain) {
    entry.referenceChain = typeRef.referenceChain;
  }
  return { ...entry, ...writtenStringLengths(typeRef) };
}

/**
 * The STRING / WSTRING lengths written in `typeRef`, its own and its array
 * element's; a default length is left out (the manifest's `stringDefaultLength`
 * carries it).
 */
function writtenStringLengths(typeRef: TypeReference): {
  maxLength?: number | string;
  elementMaxLength?: number | string;
} {
  return {
    ...(typeRef.maxLength !== undefined && typeRef.defaultLength !== true
      ? { maxLength: typeRef.maxLength }
      : {}),
    ...(typeRef.elementMaxLength !== undefined &&
    typeRef.elementDefaultLength !== true
      ? { elementMaxLength: typeRef.elementMaxLength }
      : {}),
  };
}

/** The upper-case name and C++ name of each TYPE, FUNCTION_BLOCK and INTERFACE of `dependencies`. */
function dependencyTypeNames(
  dependencies: readonly StlibArchive[],
): Set<string> {
  return new Set(
    dependencies.flatMap(({ manifest: m }) =>
      [...m.types, ...m.functionBlocks, ...(m.interfaces ?? [])].flatMap(
        ({ name, cppName = name }) => [
          name.toUpperCase(),
          cppName.toUpperCase(),
        ],
      ),
    ),
  );
}

/** The TYPEs a library declares: the __SYSTEM types (any-inputs.ts) are the runtime's. */
function libraryOwnTypes(ast: CompilationUnit): TypeDeclaration[] {
  return ast.types.filter((t) => t.systemType !== true);
}

/** The format of an archive: an older compiler refuses what it would misread (see StlibArchive). */
function archiveFormatVersion(
  manifest: LibraryManifest,
  chunks: LibraryChunk[],
  dependencies: readonly StlibArchive[],
): StlibArchive["formatVersion"] {
  if (recordedCppRenames([{ chunks, manifest }], dependencies).size > 0)
    return 5;
  if (manifest.types.some((t) => t.fields?.some((f) => f.bit === true))) {
    return 4;
  }
  if (hasAnyInput(manifest)) return 3;
  return libraryGlobalCppNames([{ manifest }]).size > 0 ? 2 : 1;
}

/** Whether a FUNCTION, FUNCTION_BLOCK or METHOD of the library takes an ANY/ANY_<type> input. */
function hasAnyInput(manifest: LibraryManifest): boolean {
  return (
    manifest.functions.some((f) =>
      f.parameters.some((p) => p.anyInput === true),
    ) ||
    manifest.functionBlocks.some(
      (fb) =>
        fb.inputs.some((i) => i.anyInput === true) ||
        (fb.methods ?? []).some((m) =>
          m.parameters.some((p) => p.anyInput === true),
        ),
    ) ||
    (manifest.interfaces ?? []).some((itf) =>
      itf.methods.some((m) => m.parameters.some((p) => p.anyInput === true)),
    )
  );
}

/**
 * The reference levels and inline-array shape of a FUNCTION parameter that is
 * not a plain by-reference REFERENCE TO, for the manifest.
 */
function parameterShape(
  type: TypeReference,
): Partial<LibraryFunctionEntry["parameters"][number]> {
  const shape = serializeVarType("", type);
  return {
    ...(shape.referenceKind !== undefined
      ? { referenceKind: shape.referenceKind }
      : {}),
    ...(shape.referenceChain !== undefined
      ? { referenceChain: shape.referenceChain }
      : {}),
    ...(shape.arrayDimensions !== undefined
      ? { arrayDimensions: shape.arrayDimensions }
      : {}),
    ...(shape.elementTypeName !== undefined
      ? { elementTypeName: shape.elementTypeName }
      : {}),
    ...(shape.elementReferenceChain !== undefined
      ? { elementReferenceChain: shape.elementReferenceChain }
      : {}),
  };
}

/**
 * The STRING / WSTRING lengths of a FUNCTION or METHOD parameter for the
 * manifest: every written one, and a plain output's or in/out's default.
 */
function parameterStringLengths(
  direction: "input" | "output" | "inout",
  type: TypeReference,
): { maxLength?: number | string; elementMaxLength?: number | string } {
  const written = writtenStringLengths(type);
  const byReference = byReferenceStringLength(direction, type);
  return {
    ...written,
    ...(byReference !== undefined ? { maxLength: byReference } : {}),
  };
}

/**
 * The manifest entry of one FUNCTION parameter: a plain REFERENCE TO is
 * recorded as `referenceKind` alone (the form every archive reads), every
 * other reference or ARRAY shape in full, a REFERENCE TO one included.
 */
export function functionParameterEntry(
  name: string,
  direction: "input" | "output" | "inout",
  decl: Pick<VarDeclaration, "type" | "initialValue" | "defaultAtCall">,
  readOnly = false,
): LibraryFunctionEntry["parameters"][number] {
  const initialValue =
    decl.initialValue !== undefined &&
    decl.defaultAtCall !== true &&
    !containsArrayLiteral(decl.initialValue)
      ? serializeInitialValue(decl.initialValue)
      : undefined;
  const byReference =
    decl.type.referenceKind === "reference_to" &&
    (decl.type.referenceChain?.length ?? 1) === 1 &&
    decl.type.arrayDimensions === undefined;
  // An ANY input keeps its generic type; the consumer builds the descriptor
  const generic = decl.type.anyConstraint;
  return {
    name,
    type: generic ?? decl.type.name,
    direction,
    ...(generic !== undefined ? { anyInput: true as const } : {}),
    ...(readOnly && direction === "inout" ? { readOnly: true as const } : {}),
    ...parameterStringLengths(direction, decl.type),
    // Present ⇒ optional input (default supplied); absent ⇒
    // mandatory. Preserved from user ST and CODESYS-imported ST.
    ...(initialValue !== undefined ? { initialValue } : {}),
    ...(byReference
      ? { referenceKind: "reference_to" as const }
      : parameterShape(decl.type)),
  };
}

/** The declared length of a STRING / WSTRING output or in/out (passed by reference). */
function byReferenceStringLength(
  direction: "input" | "output" | "inout",
  type: TypeReference,
): number | string | undefined {
  if (direction === "input") return undefined;
  const upper = type.name.toUpperCase();
  if (upper !== "STRING" && upper !== "WSTRING") return undefined;
  if (type.arrayDimensions !== undefined) return undefined;
  if (type.referenceKind !== undefined && type.referenceKind !== "none") {
    return undefined;
  }
  return type.maxLength;
}

/**
 * The base type (and STRING length) of an alias of a named or elementary
 * type; empty for any other definition, an ARRAY or a reference included.
 */
function aliasBase(
  def: TypeDeclaration["definition"],
): Pick<
  LibraryTypeEntry,
  "baseType" | "maxLength" | "pointerTarget" | "refTarget" | "referenceTarget"
> {
  if (def.kind !== "TypeReference") return {};
  if (def.arrayDimensions !== undefined || def.referenceChain !== undefined) {
    return {};
  }
  if (def.referenceKind === "pointer_to") {
    // A single-level POINTER TO alias: its target, so a consumer knows it.
    const { maxLength } = writtenStringLengths(def);
    return {
      pointerTarget: def.name,
      ...(maxLength !== undefined ? { maxLength } : {}),
    };
  }
  if (def.referenceKind === "ref_to") {
    // A single-level REF_TO alias: its target, as for a POINTER TO.
    const { maxLength } = writtenStringLengths(def);
    return {
      refTarget: def.name,
      ...(maxLength !== undefined ? { maxLength } : {}),
    };
  }
  if (def.referenceKind === "reference_to") {
    // A single-level REFERENCE TO alias: its target, so a consumer can bind it.
    const { maxLength } = writtenStringLengths(def);
    return {
      referenceTarget: def.name,
      ...(maxLength !== undefined ? { maxLength } : {}),
    };
  }
  if (def.referenceKind !== "none") return {};
  const { maxLength } = writtenStringLengths(def);
  return {
    baseType: def.name,
    ...(maxLength !== undefined ? { maxLength } : {}),
  };
}

/**
 * The value of the library's VAR_GLOBAL CONSTANT `name` as ST text, in
 * parentheses, so a consumer's names cannot capture it; undefined otherwise.
 */
function libraryConstantText(
  name: string,
  ast: CompilationUnit,
  depth: number,
): string | undefined {
  if (depth > 16) return undefined;
  const upper = name.toUpperCase();
  for (const block of ast.globalVarBlocks) {
    if (!block.isConstant) continue;
    for (const decl of block.declarations) {
      if (!decl.names.some((n) => n.toUpperCase() === upper)) continue;
      if (decl.initialValue === undefined) return undefined;
      const text = serializeInitialValue(decl.initialValue, (n) =>
        libraryConstantText(n, ast, depth + 1),
      );
      return text === undefined
        ? undefined
        : text.startsWith("[")
          ? text
          : `(${text})`;
    }
  }
  return undefined;
}

/**
 * The default of an alias of an enumeration (`TYPE LEB : LEA := Q2`) as the
 * typed value `LEA#Q2`, so a consumer reads it whatever its own names are;
 * undefined for any other alias or default.
 */
function enumAliasDefault(
  base: string,
  value: Expression,
  ast: CompilationUnit,
  dependencies: readonly StlibArchive[] = [],
): string | undefined {
  let enumType: string | undefined;
  let current = base.toUpperCase();
  for (let depth = 0; depth < 32 && enumType === undefined; depth++) {
    const upper = current;
    const t = declarationNamed(ast.types, upper);
    if (t === undefined) {
      // An enumeration of a library this one uses, or an alias of one there
      const entry = dependencies
        .flatMap((d) => d.manifest.types)
        .find((x) =>
          [x.name, x.cppName].some((n) => n?.toUpperCase() === upper),
        );
      if (entry?.kind === "enum") enumType = entry.name;
      else if (entry?.kind === "alias" && entry.baseType !== undefined)
        current = entry.baseType.toUpperCase();
      else return undefined;
      continue;
    }
    if (t.definition.kind === "EnumDefinition") enumType = t.name;
    else if (t.definition.kind === "TypeReference")
      current = t.definition.name.toUpperCase();
    else return undefined;
  }
  if (enumType === undefined || value.kind !== "VariableExpression") {
    return undefined;
  }
  const member =
    value.fieldAccess.length === 0
      ? value.name
      : value.fieldAccess.length === 1
        ? value.fieldAccess[0]
        : undefined;
  return member !== undefined && value.subscripts.length === 0
    ? `${enumType}#${member}`
    : undefined;
}

/** The text of a list of values of enumeration `element`; undefined for another list. */
function enumArrayDefault(
  element: string,
  value: Expression,
  ast: CompilationUnit,
  dependencies: readonly StlibArchive[],
): string | undefined {
  if (value.kind !== "ArrayLiteralExpression") {
    return enumAliasDefault(element, value, ast, dependencies);
  }
  if (value.fill === true || value.fillRest !== undefined) return undefined;
  const parts = value.elements.map((e) =>
    enumArrayDefault(element, e, ast, dependencies),
  );
  return parts.includes(undefined) ? undefined : `[${parts.join(", ")}]`;
}

/** Whether `value` is a structure initializer or a list holding one. */
function holdsStructInitializer(value: Expression): boolean {
  return (
    value.kind === "StructInitializerExpression" ||
    (value.kind === "ArrayLiteralExpression" &&
      value.elements.some(holdsStructInitializer))
  );
}

/** Whether `type` is a REFERENCE TO, through the unit's aliases. */
function isReferenceTo(type: TypeReference, ast: CompilationUnit): boolean {
  let current: TypeReference = type;
  for (let depth = 0; depth < 32; depth++) {
    if (current.referenceKind === "reference_to") return true;
    const def = typeNamed(ast, current.name)?.definition;
    if (def?.kind !== "TypeReference" || current.referenceKind !== "none") {
      return false;
    }
    current = def;
  }
  return false;
}

function namedType(
  name: string,
  sourceSpan: TypeReference["sourceSpan"],
): TypeReference {
  return {
    kind: "TypeReference",
    sourceSpan,
    name,
    isReference: false,
    referenceKind: "none",
  };
}

/** The warning of a TYPE whose default a program using the library does not get. */
function lostDefault(type: TypeDeclaration): LibraryCompileError {
  const { file, startLine, startCol } = type.sourceSpan;
  return {
    message: `The default of TYPE '${type.name}' cannot be stored in the library: a program's variables of the type do not start at it; write it with literals`,
    line: startLine,
    column: startCol,
    ...(file !== undefined ? { file } : {}),
  };
}

/** What a structured default's names may mean beyond the library's own declarations. */
interface DefaultContext {
  stNamespace: string;
  /** The dependencies' enumerations not declared here too, by upper-case name. */
  enumerations: ReadonlyMap<string, string>;
  dependencies: readonly StlibArchive[];
}

/** `value` without the library's own ST namespace `own` in front (`LA.KP`), unless a global has that name. */
function withoutNamespace(
  value: Expression,
  own: string,
  ast: CompilationUnit,
): Expression {
  if (
    value.kind !== "VariableExpression" ||
    value.name.toUpperCase() !== own.toUpperCase() ||
    value.fieldAccess.length === 0 ||
    value.subscripts.length > 0 ||
    globalDeclaration(value.name, ast) !== undefined
  ) {
    return value;
  }
  const { accessChain, ...rest } = value;
  return {
    ...rest,
    name: value.fieldAccess[0]!,
    fieldAccess: value.fieldAccess.slice(1),
    ...(accessChain !== undefined ? { accessChain: accessChain.slice(1) } : {}),
  };
}

/**
 * The text of default `value` of `type` holding structure initializers, each
 * element written by its own type: a constant or global as its value, an
 * enumeration member as `EN#E1`. Undefined when an element has no such text.
 */
function structuredDefaultText(
  type: TypeReference | undefined,
  value: Expression,
  ast: CompilationUnit,
  own: DefaultContext,
  depth = 0,
): string | undefined {
  if (depth > 32) return undefined;
  if (value.kind === "StructInitializerExpression") {
    const parts = value.elements.map((e) => {
      const member =
        type === undefined
          ? undefined
          : memberDeclaration(type, e.name, ast, own.dependencies);
      // Its value would name an object of the program, or none
      if (member !== undefined && isReferenceTo(member.type, ast)) {
        return undefined;
      }
      const text = structuredDefaultText(
        member?.type,
        e.value,
        ast,
        own,
        depth + 1,
      );
      return text === undefined ? undefined : `${e.name} := ${text}`;
    });
    return parts.includes(undefined) ? undefined : `(${parts.join(", ")})`;
  }
  if (value.kind === "ArrayLiteralExpression") {
    if (value.fill === true || value.fillRest !== undefined) return undefined;
    // The rows of one ARRAY[..., ...] share its element type
    const element =
      type === undefined ? undefined : (arrayElementType(type, ast) ?? type);
    const parts = value.elements.map((e) =>
      structuredDefaultText(element, e, ast, own, depth + 1),
    );
    return parts.includes(undefined) ? undefined : `[${parts.join(", ")}]`;
  }
  const named = withoutNamespace(value, own.stNamespace, ast);
  if (named !== value) {
    return structuredDefaultText(type, named, ast, own, depth + 1);
  }
  // A constant is its own value, written by the element's type
  const declared =
    value.kind === "VariableExpression" && !value.typedLiteral
      ? globalMemberDeclaration(value, ast)
      : undefined;
  if (
    declared?.initialValue !== undefined &&
    value.kind === "VariableExpression" &&
    value.fieldAccess.length === 0
  ) {
    return structuredDefaultText(
      type ?? declared.type,
      declared.initialValue,
      ast,
      own,
      depth + 1,
    );
  }
  // A member of a dependency's enumeration (`EN.E2`, `LA.EN.E2`, `EN#E2`)
  if (value.kind === "VariableExpression" && declared === undefined) {
    const path = [value.name, ...value.fieldAccess];
    const enumeration = own.enumerations.get(
      (path[path.length - 2] ?? "").toUpperCase(),
    );
    if (enumeration !== undefined) {
      return `${enumeration}#${path[path.length - 1]}`;
    }
  }
  const constant = (name: string): string | undefined =>
    libraryConstantText(name, ast, 0);
  const global = isGlobalReference(value, ast);
  const effective = global
    ? foldLiteralValue(value, ast, new Set(), true)
    : value;
  if (effective === undefined) return undefined;
  const enumText =
    global || type === undefined
      ? undefined
      : enumAliasDefault(type.name, value, ast, own.dependencies);
  const text = enumText ?? serializeInitialValue(effective, constant);
  // An LTIME given to a TIME is converted, as the library's own variables are
  return text !== undefined &&
    type !== undefined &&
    aliasElementary(type.name, ast) === "TIME" &&
    isLtimeDefault(effective, ast)
    ? `LTIME_TO_TIME(${text})`
    : text;
}

/**
 * The initial value of constant `decl` as ST text that names no other
 * constant; undefined for a reference and for a value without such a text.
 */
function constantInitialValue(
  decl: VarDeclaration,
  ast: CompilationUnit,
  lookup: ConstantLookup,
  own: DefaultContext,
): string | undefined {
  if (
    decl.initialValue === undefined ||
    (decl.type.referenceKind ?? "none") !== "none"
  ) {
    return undefined;
  }
  const value = withConstantValues(
    writtenInitializer(decl.initialValue),
    decl.type,
    lookup,
  );
  if (value === undefined) return undefined;
  return structuredDefaultText(decl.type, value, ast, own);
}

/** The STRING length and reference kind of a FUNCTION result, for the manifest. */
function returnShape(
  type: TypeReference,
): Pick<
  LibraryFunctionEntry,
  | "returnMaxLength"
  | "returnReferenceKind"
  | "returnReferenceChain"
  | "returnArray"
> {
  const { maxLength, elementMaxLength } = writtenStringLengths(type);
  const { referenceKind: kind, referenceChain: chain } = type;
  return {
    ...(maxLength !== undefined ? { returnMaxLength: maxLength } : {}),
    ...(kind !== undefined && kind !== "none"
      ? { returnReferenceKind: kind }
      : {}),
    ...(chain !== undefined ? { returnReferenceChain: chain } : {}),
    ...(type.arrayDimensions !== undefined && type.elementTypeName !== undefined
      ? {
          returnArray: {
            arrayDimensions: type.arrayDimensions,
            elementTypeName: type.elementTypeName,
            ...(type.elementReferenceChain !== undefined
              ? { elementReferenceChain: type.elementReferenceChain }
              : {}),
            ...(elementMaxLength !== undefined ? { elementMaxLength } : {}),
          },
        }
      : {}),
  };
}

/** The constant bounds and element type of an ARRAY TYPE, for the manifest; empty when a bound is not a constant. */
function arrayAliasShape(
  def: ArrayDefinition,
  ast: CompilationUnit,
): Pick<
  LibraryTypeEntry,
  | "arrayDimensions"
  | "arrayShape"
  | "elementTypeName"
  | "elementReferenceChain"
  | "elementMaxLength"
> {
  if (def.elementType.arrayDimensions !== undefined) {
    return {};
  }
  const elementKind = def.elementType.referenceKind ?? "none";
  const elementChain =
    def.elementType.referenceChain ??
    (elementKind !== "none" ? [elementKind] : undefined);
  const shape: Array<{ start: number; end: number } | null> = [];
  let variable = false;
  for (const d of def.dimensions) {
    if (d.isVariableLength) {
      shape.push(null);
      variable = true;
      continue;
    }
    const start =
      d.start === undefined ? undefined : constantBound(d.start, ast);
    const end = d.end === undefined ? undefined : constantBound(d.end, ast);
    if (start === undefined || end === undefined) return {};
    shape.push({ start, end });
  }
  const { maxLength } = writtenStringLengths(def.elementType);
  return {
    ...(variable
      ? { arrayShape: shape }
      : { arrayDimensions: shape as Array<{ start: number; end: number }> }),
    elementTypeName: def.elementType.name,
    ...(elementChain !== undefined
      ? { elementReferenceChain: elementChain }
      : {}),
    ...(maxLength !== undefined ? { elementMaxLength: maxLength } : {}),
  };
}

/** The parameter direction of a POU var block; undefined for a block of locals. */
function parameterDirection(
  blockType: VarBlockType,
): "input" | "output" | "inout" | undefined {
  switch (blockType) {
    case "VAR_INPUT":
      return "input";
    case "VAR_OUTPUT":
      return "output";
    case "VAR_IN_OUT":
      return "inout";
    default:
      return undefined;
  }
}

/** The visibility a program that loads the library sees, when not PUBLIC. */
function manifestVisibility(member: MethodDeclaration | PropertyDeclaration): {
  visibility?: "PRIVATE" | "PROTECTED";
  internal?: true;
} {
  if (member.internal === true) {
    return { visibility: "PROTECTED", internal: true };
  }
  return member.visibility === "PUBLIC"
    ? {}
    : { visibility: member.visibility };
}

/** The access of GET and SET for the manifest, where one has a specifier of its own. */
function accessorVisibilities(
  prop: PropertyDeclaration,
): Pick<
  LibraryPropertyEntry,
  "getVisibility" | "setVisibility" | "getInternal" | "setInternal"
> {
  const exported = (accessor: Accessor): Visibility => {
    const access = accessorAccess(prop, accessor);
    return access.internal === true ? "PROTECTED" : access.visibility;
  };
  return {
    ...(prop.getterAccess !== undefined
      ? { getVisibility: exported("getter") }
      : {}),
    ...(prop.setterAccess !== undefined
      ? { setVisibility: exported("setter") }
      : {}),
    ...(prop.getterAccess?.specifier === "INTERNAL"
      ? { getInternal: true as const }
      : {}),
    ...(prop.setterAccess?.specifier === "INTERNAL"
      ? { setInternal: true as const }
      : {}),
  };
}

/** A property of a library FB for the manifest: its type, accessors and visibility when not PUBLIC. */
function serializeProperty(prop: PropertyDeclaration): LibraryPropertyEntry {
  return {
    name: prop.name,
    type: serializeVarType(prop.name, prop.type),
    ...resultReferences(prop.type),
    ...(prop.getter !== undefined ? { get: true as const } : {}),
    ...(prop.setter !== undefined ? { set: true as const } : {}),
    ...manifestVisibility(prop),
    ...accessorVisibilities(prop),
    ...(prop.isFinal === true ? { isFinal: true as const } : {}),
    ...(prop.isAbstract === true ? { isAbstract: true as const } : {}),
  };
}

/** The block's VAR_TEMP members for the manifest, when it has any. */
function serializeTemps(
  fb: FunctionBlockDeclaration,
  ctx: MemberManglingContext,
): { temps?: LibraryVarType[] } {
  const temps = fb.varBlocks
    .filter((b) => b.blockType === "VAR_TEMP")
    .flatMap((b) =>
      b.declarations.flatMap((d) =>
        d.names.map((n) => {
          const cppName = mangledMemberName(n, d.type.name, ctx);
          return {
            ...serializeVarType(n, d.type),
            ...(cppName !== n ? { cppName } : {}),
          };
        }),
      ),
    );
  return temps.length > 0 ? { temps } : {};
}

/** The inputs of `fb` declared R_EDGE or F_EDGE, when any. */
function serializeEdgeInputs(
  fb: FunctionBlockDeclaration,
): Pick<LibraryFBEntry, "edgeInputs"> {
  const edges = edgeInputsOf(fb);
  return edges.size > 0 ? { edgeInputs: Object.fromEntries(edges) } : {};
}

/** What an interface result may refer to, when anything. */
function resultReferences(type: TypeReference): { resultRefersTo?: string[] } {
  const names = type.resultRefersTo ?? [];
  return names.length > 0 ? { resultRefersTo: [...names] } : {};
}

/** The VAR_INST variables of `fb`'s methods, which each instance holds. */
function serializeMethodVariables(fb: FunctionBlockDeclaration): {
  methodVariables?: LibraryVarType[];
} {
  const methodVariables = methodVariablesOf(fb)
    .filter(({ block }) => !block.isNonRetain)
    .map(({ key, cppName, decl, block }) => ({
      ...serializeVarType(key, decl.type),
      cppName,
      ...(block.isConstant ? { readOnly: true as const } : {}),
    }));
  return methodVariables.length > 0 ? { methodVariables } : {};
}

/** A method of a library FB for the manifest: its signature, no body, and its C++ name when another. */
function serializeMethod(
  method: MethodDeclaration,
  cppName?: string,
  declaredName?: (name: string) => string,
): LibraryMethodEntry {
  const parameters = method.varBlocks.flatMap((block) => {
    const direction = parameterDirection(block.blockType);
    if (direction === undefined) return [];
    return block.declarations.flatMap((decl) => {
      const initialValue =
        direction === "input" &&
        decl.initialValue !== undefined &&
        !containsArrayLiteral(decl.initialValue)
          ? serializeInitialValue(decl.initialValue)
          : undefined;
      const lengths = parameterStringLengths(direction, decl.type);
      return decl.names.map((name) => ({
        ...serializeVarType(declaredName?.(name) ?? name, decl.type),
        direction,
        ...(block.isConstant && direction === "inout"
          ? { readOnly: true as const }
          : {}),
        ...(initialValue !== undefined ? { initialValue } : {}),
        ...lengths,
      }));
    });
  });
  return {
    name: method.name,
    ...(cppName !== undefined && cppName !== method.name ? { cppName } : {}),
    ...(method.returnType
      ? {
          returnType: serializeVarType(method.name, method.returnType),
          ...resultReferences(method.returnType),
        }
      : {}),
    parameters,
    ...manifestVisibility(method),
    ...(method.fromAction === true ? { fromAction: true as const } : {}),
    ...(method.isFinal ? { isFinal: true as const } : {}),
    ...(method.isAbstract ? { isAbstract: true as const } : {}),
  };
}

/**
 * Serialize one `VAR` member of a function block for the manifest.
 *
 * Same shape as the interface entries, plus three things only the declaring
 * library can answer:
 *
 *   • `cppName` when codegen mangled the member. Both mangling rules are
 *     decided against this compilation unit — whether the member's type is
 *     user-defined HERE, and which interface methods the block implements —
 *     so a consumer cannot always re-derive them. Emitted only when it
 *     differs, which across the bundled archives is never; the field exists so
 *     the case that does occur is carried rather than guessed at.
 *
 *   • `readOnly` / `retain` from the declaring block's qualifiers. A
 *     `VAR RETAIN` inside a function block is retained in every instance of
 *     it, however the instance itself was declared.
 */
function serializeLocal(
  name: string,
  decl: VarDeclaration,
  block: VarBlock,
  ctx: MemberManglingContext,
): LibraryVarType {
  const entry = serializeVarType(name, decl.type);
  const cppName = mangledMemberName(name, decl.type.name, ctx);
  if (cppName !== name) entry.cppName = cppName;
  if (block.isConstant) {
    entry.readOnly = true;
    Object.assign(entry, localConstantValue(decl));
  }
  if (block.isRetain) entry.retain = true;
  if (block.isNonRetain) entry.nonRetain = true;
  if (block.isStatic === true) entry.static = true;
  const access = block.access?.[0];
  if (access === "PUBLIC" || access === "PRIVATE") entry.access = access;
  return entry;
}

/** Match a top-of-line POU header. */
const POU_HEADER_RE =
  /^[ \t]*(FUNCTION_BLOCK|FUNCTION|PROGRAM|TYPE)[ \t]+(?:(?:PUBLIC|PRIVATE|PROTECTED|INTERNAL|ABSTRACT|FINAL)[ \t]+(?=\w))*(\w+)/gm;

/**
 * Build a "POU name → category" map from categorized source inputs.
 *
 * Each .st file may declare multiple POUs (counter.st in iec-standard-fb
 * holds 15 counter variants in one file). All POUs declared in the same
 * source file inherit that file's category — by construction each input
 * file lives in exactly one folder.
 *
 * Uses a regex over top-of-line POU declarations rather than running the
 * parser, which keeps the lookup cheap (~600 sources × cheap regex vs.
 * Chevrotain re-parse per source).
 */
function buildCategoryByPouName(
  sources: ReadonlyArray<{
    source: string;
    fileName: string;
    category?: string;
  }>,
): Map<string, string> {
  // Manifest entry names come from the parser, which uppercases POU
  // identifiers. Source-text names preserve original casing (CODESYS
  // happily exports "FT_Profile" as mixed case). Normalize both sides
  // by uppercasing the map keys, so we match regardless of the casing
  // used in the original source.
  const map = new Map<string, string>();
  for (const src of sources) {
    if (!src.category) continue;
    let m: RegExpExecArray | null;
    POU_HEADER_RE.lastIndex = 0;
    while ((m = POU_HEADER_RE.exec(src.source)) !== null) {
      const name = m[2]!.toUpperCase();
      if (!map.has(name)) map.set(name, src.category);
    }
  }
  return map;
}

/**
 * Build a "POU name → documentation" map from caller-supplied per-source
 * documentation strings.
 *
 * Documentation lives in the source entry rather than in the source text
 * — only the upstream importer (V3 codesys-importer in particular) knows
 * which `(* … *)` block in a source is structurally the POU doc and which
 * is an inline variable annotation. The compiler trusts what the importer
 * already determined; if `source.documentation` is set, it's the doc.
 *
 * For hand-authored .st files (e.g. when `--compile-lib` is pointed at a
 * directory of .st files without going through the codesys-importer),
 * `documentation` is unset and the map stays empty — those libraries get
 * their docs from the `library.json` `blocks` / `functions` maps via
 * `applyLibraryConfigDocumentation`, which still runs as a post-step.
 *
 * Each input source maps to all POU names it declares; the strucpp parser
 * uppercases identifiers, so we uppercase keys to bridge cases like
 * OSCAT's `FT_Profile` → manifest `FT_PROFILE`.
 */
function buildDocByPouName(
  sources: ReadonlyArray<{
    source: string;
    fileName: string;
    documentation?: string;
  }>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const src of sources) {
    if (!src.documentation) continue;
    let m: RegExpExecArray | null;
    POU_HEADER_RE.lastIndex = 0;
    while ((m = POU_HEADER_RE.exec(src.source)) !== null) {
      const name = m[2]!.toUpperCase();
      if (!map.has(name)) map.set(name, src.documentation);
    }
  }
  return map;
}

/**
 * Optionally tag a manifest entry with its category. The field is omitted
 * entirely when no category was assigned, so an .stlib built from a flat
 * source layout serializes byte-identical to the pre-hierarchy format.
 */
function tagCategory<T extends { name: string; category?: string }>(
  entry: T,
  catByName: Map<string, string>,
): T {
  const cat = catByName.get(entry.name);
  if (cat) entry.category = cat;
  return entry;
}

/**
 * Optionally tag a manifest entry with documentation extracted from its
 * inline source doc-block. Same omit-when-empty contract as `tagCategory`
 * — entries without a doc block in their source serialize identically to
 * the pre-extraction shape, so library.json's
 * `applyLibraryConfigDocumentation` post-processor still works as the
 * authoritative override mechanism for hand-curated docs.
 */
function tagDocumentation<T extends { name: string; documentation?: string }>(
  entry: T,
  docByName: Map<string, string>,
): T {
  const doc = docByName.get(entry.name);
  if (doc) entry.documentation = doc;
  return entry;
}

/** Inputs for building one library manifest from a shared or single compile. */
interface LibraryManifestBuildInput {
  /** Told of each TYPE whose default the manifest cannot hold. */
  defaultLost: (type: TypeDeclaration) => void;
  identity: {
    name: string;
    version: string;
    namespace: string;
    stNamespace: string;
  };
  /** AST with declared names (and group ownership tags). */
  ast: CompilationUnit;
  /** AST as emitted (C++ names after runtime-collision renaming). */
  emittedAst: CompilationUnit;
  renamed: ReadonlyMap<string, string>;
  result: Pick<
    CompileResult,
    | "pouEffects"
    | "fbInitBlocks"
    | "fbInitCodeReads"
    | "fbInitGlobals"
    | "fbExitTypes"
  >;
  chunks: readonly LibraryChunk[];
  dependencies: readonly StlibArchive[];
  sources: ReadonlyArray<{
    source: string;
    fileName: string;
    category?: string;
    documentation?: string;
  }>;
  globalConstants?: Record<string, number>;
  /** `globalConstantValues` of `ast`, when the caller has them. */
  constantValues?: ReadonlyMap<string, RecordedConstant>;
  /** The features the library is compiled under. */
  features: ReadonlySet<string>;
  nativeFunctionBlocks?: readonly LibraryFBEntry[];
  /** Group compile: restrict exported declarations to this owning library. */
  scope?: { library: string; ownership: LibraryGroupOwnership };
}

/** Build the manifest of one library from a compile result and AST. */
function buildLibraryManifest(
  input: LibraryManifestBuildInput,
): LibraryManifest {
  const ast = input.ast;
  const catByName = buildCategoryByPouName(input.sources);
  const docByName = buildDocByPouName(input.sources);
  const scope = input.scope;
  const wantedLibrary = scope?.library.toUpperCase();
  const ownerOfDeclaration = (
    kind: LibraryTopLevelKind,
    name: string,
    tagged: string | undefined,
  ): string | undefined =>
    tagged ?? scope?.ownership.ownerOfDeclaration(kind, name);
  const owns = (
    kind: LibraryTopLevelKind,
    name: string,
    tagged?: string,
  ): boolean => {
    if (scope === undefined) return true;
    return (
      ownerOfDeclaration(kind, name, tagged)?.toUpperCase() === wantedLibrary
    );
  };
  const ownsGlobal = (decl: VarDeclaration, block: VarBlock): boolean => {
    if (scope === undefined) return true;
    const owner =
      decl.libraryOwner ??
      block.libraryOwner ??
      scope.ownership.ownerOfDeclaration("global", decl.names[0] ?? "");
    return owner?.toUpperCase() === wantedLibrary;
  };
  const exportedInterfaces = ownInterfaces(ast).filter((itf) =>
    owns("interface", itf.name, itf.libraryOwner),
  );
  // The globals' C++ names as the emitted code spells them
  const globalCppNames = globalCppNamesOf(input.emittedAst);
  const withCppName = <
    T extends { name: string; cppName?: string; internal?: true },
  >(
    entry: T,
    node?: ASTNode & { name: string; access?: DeclaredAccess },
  ): T => {
    if (node === undefined) {
      const cppName = input.renamed.get(entry.name.toUpperCase());
      if (cppName !== undefined) entry.cppName = cppName;
      return entry;
    }
    const declared = libraryDeclaredNameOf(node) ?? node.name;
    const cppName = input.renamed.get(node.name.toUpperCase()) ?? node.name;
    entry.name = declared;
    if (node.access?.specifier === "INTERNAL") entry.internal = true;
    if (cppName !== declared) entry.cppName = cppName;
    return entry;
  };

  const headerFileName = `${input.identity.name}.hpp`;

  // METHOD C++ names, as codegen gave them in the emitted compile
  const methodNames = methodRenamingOf(input.emittedAst, input.dependencies);
  const methodCppName = (owner: string, method: string): string =>
    methodNames.cppName(
      input.renamed.get(owner.toUpperCase()) ?? owner,
      method,
      method,
    );

  // Mangling inputs, computed once against this compilation unit. Members are
  // named as emitted, against the C++ names of renamed types.
  const userTypes = userDefinedTypeNames(ast);
  const shadowingNames = typeShadowingMemberNames(
    input.emittedAst,
    input.identity.name,
  );
  const declaredTypeName = declaredTypeNamesOf(input.emittedAst);
  const memberFunctions = memberFunctionNamesByFB(input.emittedAst);
  const libraryTypes = dependencyTypeNames(input.dependencies);
  const cppTypeName = (n: string): string =>
    input.renamed.get(n.toUpperCase()) ?? n;
  const isUserDefinedType = (n: string): boolean =>
    userTypes.has(n.toUpperCase()) || libraryTypes.has(n.toUpperCase());
  const manglingCtx = (
    fb: FunctionBlockDeclaration,
  ): MemberManglingContext => ({
    isUserDefinedType,
    memberFunctions: memberFunctions.get(cppTypeName(fb.name).toUpperCase()),
    shadowingNames,
    collisions: collisionsIn(input.emittedAst, fb.name),
    declaredTypeName,
  });

  const declaredParameterName = (name: string): string =>
    spellingsOf(ast)?.spellings().get(name.toUpperCase()) ?? name;
  // An integer constant's value, for consumers' bounds and labels
  const constantValues =
    input.constantValues ??
    globalConstantValues(
      ast,
      input.globalConstants ?? {},
      typeSizeOptions(
        input.features,
        input.dependencies,
        defaultStringLength(input.features),
      ),
      input.dependencies,
      signRules(input.features),
    );
  const stNamespace =
    input.identity.stNamespace ?? stNamespaceOfName(input.identity.name);
  const defaultContext: DefaultContext = {
    stNamespace,
    enumerations: new Map(
      input.dependencies
        .flatMap((d) => d.manifest.types)
        .filter(
          (d) => d.kind === "enum" && typeNamed(ast, d.name) === undefined,
        )
        .map((d) => [d.name.toUpperCase(), d.name]),
    ),
    dependencies: input.dependencies,
  };
  const ownPath = (value: Expression): Expression =>
    withoutNamespace(value, stNamespace, ast);
  const constantLookup = constantLookupOf(ast, input, ownPath, true);
  // Leaves another library's constant by its name, where its value has no text
  const ownLookup = constantLookupOf(ast, input, ownPath);
  const listVariableNames = plainListVariableNames(ast);
  const givenEn = givenEnOf(input.emittedAst);
  const manifest: LibraryManifest = {
    name: input.identity.name,
    version: input.identity.version,
    parameterShapes: true,
    stringLengthsRecorded: true,
    namespace: input.identity.namespace,
    stNamespace,
    functions: ast.functions
      .filter((fn) => owns("function", fn.name, fn.libraryOwner))
      .map((fn) =>
        tagDocumentation(
          tagCategory(
            withCppName(
              {
                name: fn.name,
                ...(fn.returnType !== undefined
                  ? {
                      returnType: fn.returnType.name,
                      ...returnShape(fn.returnType),
                      ...resultReferences(fn.returnType),
                    }
                  : {}),
                ...recordedEffects(
                  input.result.pouEffects,
                  fn.name.toUpperCase(),
                ),
                ...functionFbInitReads(input.result.fbInitCodeReads, fn.name),
                parameters: fn.varBlocks.flatMap((block) => {
                  const direction = parameterDirection(block.blockType);
                  // VAR / VAR_TEMP are the function's locals, not parameters.
                  if (direction === undefined) return [];
                  return block.declarations.flatMap((decl) =>
                    decl.names.map((name) =>
                      functionParameterEntry(
                        declaredParameterName(name),
                        direction,
                        decl,
                        block.isConstant,
                      ),
                    ),
                  );
                }),
              },
              fn,
            ),
            catByName,
          ),
          docByName,
        ),
      ),
    functionBlocks: [
      ...ast.functionBlocks
        .filter((fb) => owns("functionBlock", fb.name, fb.libraryOwner))
        .map((fb) =>
          tagDocumentation(
            tagCategory(
              withCppName(
                {
                  ...buildFBEntry(fb, manglingCtx(fb), declaredParameterName),
                  ...(fb.varBlocks.some((b) => b.blockType === "VAR_IN_OUT")
                    ? { inoutByReference: true as const }
                    : {}),
                  // Not those that hold an accessor's body or an inherited PROPERTY hides: they are not callable.
                  methods: fb.methods
                    .filter(
                      (m) =>
                        m.fromAccessor !== true && m.hiddenName === undefined,
                    )
                    .map((m) => ({
                      ...serializeMethod(
                        m,
                        methodCppName(fb.name, m.name),
                        declaredParameterName,
                      ),
                      ...recordedEffects(
                        input.result.pouEffects,
                        `${fb.name.toUpperCase()}.${m.name.toUpperCase()}`,
                      ),
                    })),
                  // The block's own VAR members, declared the same way the
                  // interface arrays above are. A RETAINed instance retains these
                  // too; without them a retained TON keeps Q and ET and loses the
                  // state that makes them mean anything.
                  properties: fb.properties.map((p) => ({
                    ...serializeProperty(p),
                    ...accessorEffects(input.result.pouEffects, fb.name, p),
                  })),
                  ...serializeEdgeInputs(fb),
                  ...serializeTemps(fb, manglingCtx(fb)),
                  ...serializeMethodVariables(fb),
                  ...fbInitFields(input.result.fbInitBlocks, fb.name),
                  ...(input.result.fbExitTypes?.has(fb.name.toUpperCase()) ===
                  true
                    ? { fbExit: true as const }
                    : {}),
                  ...blockFbInitCodeReads(
                    input.result.fbInitCodeReads,
                    fb.name,
                  ),
                  ...(fb.isFinal ? { isFinal: true as const } : {}),
                  ...(fb.isAbstract ? { isAbstract: true as const } : {}),
                  ...(fb.extends !== undefined ? { extends: fb.extends } : {}),
                  ...(fb.implements !== undefined && fb.implements.length > 0
                    ? { implements: [...fb.implements] }
                    : {}),
                  locals: fb.varBlocks
                    .filter((b) => b.blockType === "VAR")
                    .flatMap((b) =>
                      b.declarations.flatMap((d) =>
                        d.names.map((n) =>
                          serializeLocal(n, d, b, manglingCtx(fb)),
                        ),
                      ),
                    ),
                },
                fb,
              ),
              catByName,
            ),
            docByName,
          ),
        ),
      ...(input.nativeFunctionBlocks ?? []),
    ],
    types: [
      ...libraryOwnTypes(ast)
        .filter((t) => owns("type", t.name, t.libraryOwner))
        .map((t) => {
          const kind: "struct" | "union" | "enum" | "alias" =
            t.definition.kind === "StructDefinition"
              ? t.definition.isUnion === true
                ? "union"
                : "struct"
              : t.definition.kind === "EnumDefinition"
                ? "enum"
                : "alias";
          const entry: LibraryTypeEntry = withCppName(
            { name: t.name, kind },
            t,
          );
          // What creating one reads of the globals with FB_init work (fbInitReads)
          const block = input.result.fbInitBlocks?.get(t.name.toUpperCase());
          if (block?.struct !== undefined) entry.fbInit = block.struct;
          if (input.result.fbExitTypes?.has(t.name.toUpperCase()) === true) {
            entry.fbExit = true;
          }
          const reads = block?.reads;
          if (reads !== undefined) entry.fbInitReads = [...reads];
          // Export struct (and UNION) member fields so consumers can type
          // `x.field` access on a dependency struct.
          if (t.definition.kind === "StructDefinition") {
            if (t.extends !== undefined) entry.extends = t.extends.name;
            // Each field with its ARRAY and reference shape, as an FB member's
            entry.fields = t.definition.fields.flatMap((decl) =>
              decl.names.map((name) => {
                const field: NonNullable<LibraryTypeEntry["fields"]>[number] =
                  serializeVarType(name, decl.type);
                if (decl.type.bit === true) field.bit = true;
                // Renamed as its STRUCT declares it (a member named like a type)
                const cppName = mangledMemberName(name, decl.type.name, {
                  isUserDefinedType,
                  shadowingNames,
                  collisions: collisionsIn(input.emittedAst, t.name),
                  declaredTypeName,
                });
                if (cppName !== name) field.cppName = cppName;
                return field;
              }),
            );
          }
          if (t.definition.kind === "EnumDefinition") {
            const members = enumMembers(t.definition);
            if (members !== undefined) entry.members = members;
            if (t.qualifiedOnly === true) entry.qualifiedOnly = true;
            if (t.strictEnum === true) entry.strict = true;
            const defaultMember = enumDefaultName(t);
            if (defaultMember !== undefined)
              entry.defaultMember = defaultMember;
            if (t.definition.baseType !== undefined) {
              entry.baseType = t.definition.baseType.name;
            }
          }
          if (t.definition.kind === "ArrayDefinition") {
            Object.assign(entry, arrayAliasShape(t.definition, ast));
          }
          if (
            t.definition.kind === "TypeReference" &&
            t.definition.arrayDimensions !== undefined &&
            t.definition.elementTypeName !== undefined
          ) {
            entry.arrayDimensions = t.definition.arrayDimensions;
            entry.elementTypeName = t.definition.elementTypeName;
            if (t.definition.elementReferenceChain !== undefined) {
              entry.elementReferenceChain = [
                ...t.definition.elementReferenceChain,
              ];
            }
            if (t.definition.elementMaxLength !== undefined) {
              entry.elementMaxLength = t.definition.elementMaxLength;
            }
            if (
              t.definition.referenceKind !== undefined &&
              t.definition.referenceKind !== "none"
            ) {
              entry.referenceKind = t.definition.referenceKind;
            }
          }
          if (
            t.definition.kind === "TypeReference" &&
            t.definition.bitVariable === true
          ) {
            entry.bit = true;
          }
          if (
            t.definition.kind === "TypeReference" &&
            t.definition.referenceChain !== undefined &&
            t.definition.arrayDimensions === undefined
          ) {
            entry.referenceShape = serializeVarType(t.name, t.definition);
          }
          Object.assign(entry, aliasBase(t.definition));
          // The default with its constants' values; a list as written, since a
          // consumer gives its other elements their default
          const asWritten =
            t.libraryDefault ??
            (t.defaultValue && writtenInitializer(t.defaultValue));
          const defaultValue =
            asWritten &&
            (withConstantValues(
              asWritten,
              namedType(t.name, t.sourceSpan),
              constantLookup,
            ) ??
              withConstantValues(
                asWritten,
                namedType(t.name, t.sourceSpan),
                ownLookup,
              ));
          if (t.definition.kind === "SubrangeDefinition") {
            // Its base, so a consumer resolves the subrange to an elementary type
            entry.baseType = t.definition.baseType.name;
            // A bound of literals (`1 + 1`) folds, as the header's `_MIN` does
            const low =
              exactIntegerValue(t.definition.lowerBound) ??
              untypedIntegerConstant(t.definition.lowerBound)?.value ??
              headerSubrangeLow(
                input.chunks.find(
                  (c) =>
                    c.kind === "type" &&
                    c.name.toUpperCase() ===
                      (entry.cppName ?? t.name).toUpperCase(),
                )?.header,
                entry.cppName ?? t.name,
              );
            if (low !== undefined) entry.subrangeLow = low.toString();
            const high =
              exactIntegerValue(t.definition.upperBound) ??
              untypedIntegerConstant(t.definition.upperBound)?.value;
            if (high !== undefined) entry.subrangeHigh = high.toString();
            // A subrange's own default (`INT(4..8) := 6`), where its variables start
            const constant = (name: string) =>
              libraryConstantText(name, ast, 0);
            if (defaultValue !== undefined) {
              const inline =
                defaultValue.kind === "VariableExpression" &&
                defaultValue.fieldAccess.length === 0 &&
                defaultValue.subscripts.length === 0 &&
                !defaultValue.isDereference
                  ? constant(defaultValue.name)
                  : undefined;
              const global =
                inline === undefined && isGlobalReference(defaultValue, ast);
              const folded = global
                ? foldLiteralValue(defaultValue, ast, new Set(), true)
                : undefined;
              const text =
                global && folded === undefined
                  ? undefined
                  : serializeInitialValue(folded ?? defaultValue, constant);
              if (text !== undefined) entry.defaultValue = text;
            }
          }
          // An ARRAY TYPE's own default (`ARRAY[0..1] OF INT := [11, 12]`)
          if (t.definition.kind === "ArrayDefinition" && defaultValue) {
            const written = defaultValue;
            const constant = (name: string) =>
              libraryConstantText(name, ast, 0);
            const global = isGlobalReference(written, ast);
            const folded = global
              ? foldLiteralValue(written, ast, new Set(), true)
              : undefined;
            const effective = folded ?? written;
            let text: string | undefined;
            if (holdsStructInitializer(written)) {
              text = structuredDefaultText(
                t.definition.elementType,
                written,
                ast,
                defaultContext,
              );
            } else if (!global || folded !== undefined) {
              // An LTIME leaf of a TIME ARRAY (nested or through an alias) is
              // converted, as the library's own variables are
              const elementType =
                t.definition.kind === "ArrayDefinition"
                  ? t.definition.elementType.name
                  : undefined;
              if (
                effective.kind === "ArrayLiteralExpression" &&
                elementType !== undefined &&
                isTimeArrayElementType(elementType, ast, input.dependencies)
              ) {
                text = serializeTimeArrayValue(effective, constant, ast);
              } else if (
                elementType !== undefined &&
                effective.kind === "ArrayLiteralExpression"
              ) {
                text =
                  enumArrayDefault(
                    elementType,
                    effective,
                    ast,
                    input.dependencies,
                  ) ?? serializeInitialValue(effective, constant);
              } else {
                text = serializeInitialValue(effective, constant);
              }
            }
            if (text !== undefined) entry.defaultValue = text;
          }
          // An alias TYPE's own default, so a consumer's variables start at it
          if (t.definition.kind === "TypeReference" && defaultValue) {
            const written = defaultValue;
            const constant = (name: string) =>
              libraryConstantText(name, ast, 0);
            // A global or member path is folded to its literal value: the
            // library's unqualified name would let a consumer read its own
            // object of that name instead.
            const enumText = isGlobalReference(written, ast)
              ? undefined
              : enumAliasDefault(
                  t.definition.name,
                  written,
                  ast,
                  input.dependencies,
                );
            const inline =
              enumText === undefined &&
              written.kind === "VariableExpression" &&
              written.fieldAccess.length === 0 &&
              written.subscripts.length === 0 &&
              !written.isDereference
                ? constant(written.name)
                : undefined;
            const global =
              enumText === undefined &&
              inline === undefined &&
              isGlobalReference(written, ast);
            const folded = global
              ? foldLiteralValue(written, ast, new Set(), true)
              : undefined;
            let text: string | undefined;
            if (holdsStructInitializer(written)) {
              text = structuredDefaultText(
                t.definition,
                written,
                ast,
                defaultContext,
              );
            } else if (global) {
              text =
                folded === undefined
                  ? undefined
                  : serializeInitialValue(folded, constant);
            } else {
              text =
                enumText ?? inline ?? serializeInitialValue(written, constant);
            }
            const effective = folded ?? written;
            // An alias of a TIME ARRAY is wrapped at each LTIME leaf, as a
            // direct ARRAY OF TIME is
            if (
              text !== undefined &&
              effective.kind === "ArrayLiteralExpression" &&
              isTimeArrayType(t.definition.name, ast, input.dependencies)
            ) {
              text = serializeTimeArrayValue(effective, constant, ast);
            }
            // An LTIME default of a TIME alias is converted, as the library's own
            // variables are
            if (
              text !== undefined &&
              isLtimeDefault(effective, ast) &&
              aliasElementary(t.definition.name, ast) === "TIME"
            ) {
              text = `LTIME_TO_TIME(${text})`;
            }
            if (text !== undefined) entry.defaultValue = text;
          }
          if (
            asWritten !== undefined &&
            entry.defaultValue === undefined &&
            ["SubrangeDefinition", "ArrayDefinition", "TypeReference"].includes(
              t.definition.kind,
            )
          ) {
            input.defaultLost(t);
          }
          return tagDocumentation(tagCategory(entry, catByName), docByName);
        }),
      // REFERENCE TO ARRAY aliases, lowered to the inline form where used
      ...(ast.referenceArrayAliases ?? [])
        .filter((t) => owns("type", t.name, t.libraryOwner))
        .flatMap((t) =>
          t.definition.kind === "TypeReference"
            ? [
                tagDocumentation(
                  tagCategory(
                    withCppName(
                      {
                        name: t.name,
                        kind: "alias" as const,
                        referenceArray: serializeVarType(t.name, t.definition),
                      },
                      t,
                    ),
                    catByName,
                  ),
                  docByName,
                ),
              ]
            : [],
        ),
    ],
    // Exported VAR_GLOBAL variables — their storage is emitted as inlineGlobal
    // chunks; this list lets consumers' analyzers resolve the symbols. Every
    // importing program merges all libraries' globals into one global scope.
    // The library's own INTERFACEs, not those of a dependency
    ...(exportedInterfaces.length > 0
      ? {
          interfaces: exportedInterfaces.map((itf) =>
            tagDocumentation(
              tagCategory(
                withCppName(
                  {
                    name: itf.name,
                    ...(itf.extends !== undefined && itf.extends.length > 0
                      ? { extends: [...itf.extends] }
                      : {}),
                    methods: itf.methods.map((m) =>
                      serializeMethod(
                        m,
                        methodCppName(itf.name, m.name),
                        declaredParameterName,
                      ),
                    ),
                    ...(itf.properties.length > 0
                      ? { properties: itf.properties.map(serializeProperty) }
                      : {}),
                  },
                  itf,
                ),
                catByName,
              ),
              docByName,
            ),
          ),
        }
      : {}),
    globals: ast.globalVarBlocks.flatMap((block) =>
      block.declarations
        .filter((decl) => ownsGlobal(decl, block))
        .flatMap((decl) => {
          const { maxLength, elementMaxLength } = writtenStringLengths(
            decl.type,
          );
          const shape = serializeVarType("", decl.type);
          const declaredNames = libraryDeclaredNamesOf(decl) ?? decl.names;
          const initialValue = block.isConstant
            ? constantInitialValue(decl, ast, constantLookup, defaultContext)
            : undefined;
          return decl.names.map((name, index) => {
            const value = block.isConstant
              ? constantValues.get(name.toUpperCase())
              : undefined;
            const originalName =
              listVariableNames.get(name.toUpperCase()) ??
              declaredNames[index] ??
              name;
            const emittedName =
              globalCppNames.get(name.toUpperCase()) ??
              (RUNTIME_NAMESPACE_NAMES.has(name.toUpperCase())
                ? `${name}_`
                : name);
            const cppName =
              emittedName !== originalName ? { cppName: emittedName } : {};
            const listVariable =
              decl.listRenames?.[name.toUpperCase()] ?? originalName;
            return tagCategory(
              {
                name: originalName,
                ...cppName,
                type: decl.type.name,
                ...((decl.type.referenceKind ?? "none") !== "none"
                  ? { referenceKind: decl.type.referenceKind }
                  : {}),
                ...(decl.type.referenceChain !== undefined &&
                decl.type.referenceChain.length > 1
                  ? { referenceChain: [...decl.type.referenceChain] }
                  : {}),
                ...(maxLength !== undefined ? { maxLength } : {}),
                ...(shape.arrayDimensions !== undefined &&
                shape.elementTypeName !== undefined
                  ? {
                      arrayDimensions: shape.arrayDimensions,
                      elementTypeName: shape.elementTypeName,
                      ...(shape.elementReferenceChain !== undefined
                        ? { elementReferenceChain: shape.elementReferenceChain }
                        : {}),
                      ...(elementMaxLength !== undefined
                        ? { elementMaxLength }
                        : {}),
                    }
                  : {}),
                ...(block.isConstant ? { constant: true } : {}),
                ...(block.globalListName !== undefined &&
                isGlobalListName(block.globalListName)
                  ? {
                      list:
                        libraryDeclaredListOf(block) ?? block.globalListName,
                      ...(listVariable.toUpperCase() !==
                      originalName.toUpperCase()
                        ? { listVariable }
                        : {}),
                    }
                  : {}),
                ...value,
                ...(initialValue !== undefined &&
                (!isElementaryType(decl.type.name) ||
                  (value?.value === undefined &&
                    typeof value?.constantValue !== "string"))
                  ? { initialValue }
                  : {}),
                ...(block.isRetain && !block.isConstant
                  ? { retain: true as const }
                  : {}),
                ...(input.result.fbInitGlobals?.has(name.toUpperCase()) === true
                  ? {
                      fbInit: true as const,
                      ...(decl.fbInitUnread === true
                        ? { fbInitUnread: true as const }
                        : {}),
                    }
                  : {}),
              },
              catByName,
            );
          });
        }),
    ),
    ...(givenEn.length > 0 ? { givenEn } : {}),
    headers: [headerFileName],
    isBuiltin: false,
    sourceFiles: input.sources.map((s) => s.fileName),
  };
  nameDependencyTypes(manifest, input.dependencies, ast);
  const spellings = manifestSpellings(
    input.sources
      .filter((s) => nativeLanguageFor(s.fileName) === null)
      .map((s) => s.source),
    manifestNames(manifest),
  );
  if (Object.keys(spellings).length > 0) manifest.spellings = spellings;
  return manifest;
}

/** The upper-cased name of everything `manifest` declares, members and parameters included. */
function manifestNames(manifest: LibraryManifest): Set<string> {
  const names = new Set<string>();
  const add = (entries: ReadonlyArray<{ name: string }> | undefined): void => {
    for (const e of entries ?? []) names.add(e.name.toUpperCase());
  };
  const addMethods = (methods: readonly LibraryMethodEntry[]): void => {
    add(methods);
    for (const m of methods) add(m.parameters);
  };
  add(manifest.functions);
  for (const f of manifest.functions) add(f.parameters);
  add(manifest.functionBlocks);
  for (const fb of manifest.functionBlocks) {
    for (const vars of [
      fb.inputs,
      fb.outputs,
      fb.inouts,
      fb.locals,
      fb.temps,
    ]) {
      add(vars);
    }
    addMethods(fb.methods ?? []);
    add(fb.properties);
  }
  add(manifest.types);
  for (const t of manifest.types) {
    add(t.fields);
    add(t.members);
  }
  add(manifest.interfaces);
  for (const itf of manifest.interfaces ?? []) {
    addMethods(itf.methods);
    add(itf.properties);
  }
  add(manifest.globals);
  return names;
}

/**
 * The declared name (upper-cased) of each variable of a list that was renamed
 * `LIST__NAME` beside an enumeration's value of its name, where no other
 * global of the library has it; a consumer reaches it by that name.
 */
function plainListVariableNames(ast: CompilationUnit): Map<string, string> {
  const renamed = new Map<string, { own: string; key: string }>();
  const count = new Map<string, number>();
  for (const block of ast.globalVarBlocks) {
    // One beside an enumeration's value is marked qualified-only for that alone
    if (block.qualifiedOnly === true && block.enumWithName === undefined) {
      continue;
    }
    // The libraries of a group each have names of their own
    const at = (own: string): string => `${block.libraryOwner ?? ""}:${own}`;
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        const upper = name.toUpperCase();
        const own = decl.listRenames?.[upper]?.toUpperCase();
        if (own !== undefined) renamed.set(upper, { own, key: at(own) });
        const key = at(own ?? upper);
        count.set(key, (count.get(key) ?? 0) + 1);
      }
    }
  }
  return new Map(
    [...renamed]
      .filter(([, { key }]) => count.get(key) === 1)
      .map(([upper, { own }]) => [upper, own]),
  );
}

/**
 * Compile ST source files into a library.
 *
 * @param sources - Array of ST source files
 * @param options - Library metadata
 * @returns The compiled library with manifest and C++ code
 */
/** Manifest for a library that produced no symbols — used on the error paths. */
function emptyManifest(options: {
  name: string;
  version: string;
  namespace: string;
}): LibraryManifest {
  return {
    name: options.name,
    version: options.version,
    namespace: options.namespace,
    functions: [],
    functionBlocks: [],
    types: [],
    headers: [],
    isBuiltin: false,
  };
}

/**
 * Build a manifest entry for one function block from its AST node.
 *
 * Shared by the ST pass and the native-header pass so both describe an
 * interface identically — the native path differs only in what it adds
 * afterwards (`implementation`, `sourceFile`).
 */
function buildFBEntry(
  fb: {
    name: string;
    varBlocks: Array<{
      blockType: string;
      isConstant?: boolean;
      isRetain?: boolean;
      isNonRetain?: boolean;
      declarations: VarDeclaration[];
    }>;
  },
  ctx?: MemberManglingContext,
  declaredName?: (name: string) => string,
): LibraryFBEntry {
  // With the block's mangling inputs, a renamed member records its C++ name
  const varsOfBlock = (blockType: string): LibraryVarType[] =>
    fb.varBlocks
      .filter((b) => b.blockType === blockType)
      .flatMap((b) =>
        b.declarations.flatMap((d) =>
          d.names.map((n) => {
            const entry = serializeVarType(declaredName?.(n) ?? n, d.type);
            const cppName =
              ctx === undefined ? n : mangledMemberName(n, d.type.name, ctx);
            if (cppName !== n) entry.cppName = cppName;
            if (b.isRetain === true) entry.retain = true;
            if (b.isNonRetain === true) entry.nonRetain = true;
            if (blockType !== "VAR_OUTPUT" && b.isConstant === true) {
              entry.readOnly = true;
              if (blockType === "VAR_INPUT") {
                Object.assign(entry, localConstantValue(d));
              }
            }
            return entry;
          }),
        ),
      );

  const inoutPositions = inoutPositionsOf(fb.varBlocks);
  return {
    name: fb.name,
    inputs: varsOfBlock("VAR_INPUT"),
    initialInputs: fb.varBlocks
      .filter((b) => b.blockType === "VAR_INPUT")
      .flatMap((b) => b.declarations)
      .filter((d) => d.initialValue !== undefined)
      .flatMap((d) => d.names.map((n) => declaredName?.(n) ?? n)),
    outputs: varsOfBlock("VAR_OUTPUT"),
    inouts: varsOfBlock("VAR_IN_OUT"),
    ...(inoutPositions !== undefined ? { inoutPositions } : {}),
  };
}

/**
 * Recover manifest entries for native (C/C++, Python) library sources.
 *
 * Each file is projected down to its ST header and run through the ordinary
 * front end, so the interface is parsed and type-checked by exactly the code
 * that handles an ST block — there is no second declaration parser to drift.
 * The native body never reaches the parser, and no chunk is produced: the body
 * is transported in `sources` and lowered by the consumer. See
 * `native-sources.ts`.
 *
 * All headers are projected into ONE synthetic translation unit so a native
 * block may reference a type another native block declares, matching how ST
 * sources in the same library already see each other.
 */
function compileNativeEntries(
  native: readonly NativeSource[],
  options: {
    dependencies?: StlibArchive[];
    globalConstants?: Record<string, number>;
  },
): {
  functionBlocks: LibraryFBEntry[];
  errors: LibraryCompileError[];
} {
  // Native blocks are always FUNCTION_BLOCKs — `projectNativeHeaderToSt`
  // rejects FUNCTION and PROGRAM — so there is no function list to return.
  const empty = { functionBlocks: [], errors: [] };
  if (native.length === 0) return empty;

  const projected: string[] = [];
  const languageByName = new Map<string, NativeSource>();
  const docByFile = new Map<string, string>();
  const errors: LibraryCompileError[] = [];

  for (const source of native) {
    const outcome = projectNativeHeaderToSt(source);
    if ("message" in outcome) {
      errors.push({ message: outcome.message, file: outcome.fileName });
      continue;
    }
    projected.push(outcome.st);
    // Upper-cased: the front end normalises identifiers, so that is the key
    // the AST will come back with.
    languageByName.set(outcome.name.toUpperCase(), source);
    if (outcome.documentation !== undefined) {
      docByFile.set(source.fileName, outcome.documentation);
    }
  }

  if (errors.length > 0) return { ...empty, errors };
  if (projected.length === 0) return empty;

  const compileOpts: Partial<import("../types.js").CompileOptions> = {
    cppNamesAsDeclared: true,
  };
  if (options.dependencies) compileOpts.libraries = options.dependencies;
  if (options.globalConstants)
    compileOpts.globalConstants = options.globalConstants;

  // Codegen output is discarded — this pass exists only for the AST. Running
  // the full `compile` (rather than parsing alone) means a native block with a
  // bad declaration fails here, with the same diagnostics an ST block gets.
  const result = compile(projected.join("\n"), compileOpts);
  if (!result.success || !result.ast) {
    return {
      ...empty,
      errors: result.errors.map((e) => {
        const entry: LibraryCompileError = {
          message: `native block header: ${e.message}`,
          line: e.line,
        };
        return entry;
      }),
    };
  }

  const tagNative = <T extends { name: string }>(entry: T): T => {
    const source = languageByName.get(entry.name.toUpperCase());
    if (!source) return entry;
    const documentation = docByFile.get(source.fileName);
    return {
      ...entry,
      implementation: source.language,
      sourceFile: source.fileName,
      ...(source.category !== undefined ? { category: source.category } : {}),
      ...(documentation !== undefined && documentation.length > 0
        ? { documentation }
        : {}),
    };
  };

  return {
    functionBlocks: result.ast.functionBlocks.map((fb) =>
      tagNative(buildFBEntry(fb)),
    ),
    errors: [],
  };
}

/** Dialect options a library compile forwards to the ST compiler. */
export type LibraryDialectOptions = Pick<
  import("../types.js").CompileOptions,
  | "dialect"
  | "dialectFiles"
  | "dialectPath"
  | "features"
  | "dialectIO"
  | "pragmaDefines"
>;

function libraryDialect(
  options: LibraryDialectOptions,
): ReturnType<typeof resolveDialect> {
  return resolveDialect(
    {
      ...(options.dialect !== undefined ? { dialect: options.dialect } : {}),
      ...(options.dialectFiles ? { dialectFiles: options.dialectFiles } : {}),
      ...(options.dialectPath ? { dialectPath: options.dialectPath } : {}),
      ...(options.features ? { features: options.features } : {}),
    },
    options.dialectIO?.readFile,
    options.dialectIO?.listDir,
    options.dialectIO?.realPath,
    options.dialectIO?.foldCase,
  );
}

/**
 * Every exported name in a manifest that is claimed by more than one symbol.
 *
 * A library exports one thing per name. STruC++'s own duplicate detection only
 * fires within a single kind and a single translation unit — two
 * `FUNCTION_BLOCK Foo` in one compile is caught, but `FUNCTION Foo` beside
 * `FUNCTION_BLOCK Foo` is not, and native headers compile in a separate unit
 * so nothing there is compared against the ST at all.
 *
 * The result is a manifest with two entries under one name, no error, and a
 * consumer picking whichever it happens to read last. Nothing downstream
 * currently validates against these entries, so today it goes unnoticed — but
 * a published `.stlib` is immutable, and the next reader that does validate
 * inherits the ambiguity. Cheaper to refuse to emit it.
 */
function findDuplicateExports(manifest: LibraryManifest): string[] {
  const kindsByName = new Map<string, string[]>();
  const claim = (name: string, kind: string): void => {
    const key = name.toUpperCase();
    const kinds = kindsByName.get(key);
    if (kinds) kinds.push(kind);
    else kindsByName.set(key, [kind]);
  };

  for (const fn of manifest.functions) claim(fn.name, "function");
  for (const fb of manifest.functionBlocks) {
    claim(
      fb.name,
      fb.implementation
        ? `${fb.implementation} function block`
        : "function block",
    );
  }
  for (const type of manifest.types) claim(type.name, "type");
  for (const global of manifest.globals ?? [])
    claim(global.name, "global variable");

  const messages: string[] = [];
  for (const [name, kinds] of kindsByName) {
    if (kinds.length < 2) continue;
    // A global and its own library's type/FB may share a name (Global type/value namespace separation):
    // consumers resolve the type in declarations and the global in expressions.
    const global = kinds.indexOf("global variable");
    const other = global < 0 ? undefined : kinds[1 - global];
    if (
      kinds.length === 2 &&
      other !== undefined &&
      (other === "type" || other === "function block")
    ) {
      continue;
    }
    messages.push(
      `"${name}" is exported ${kinds.length} times by this library (as ${kinds.join(", ")}). ` +
        "A library exports one symbol per name — rename or remove one of them.",
    );
  }
  return messages;
}

/** The libraries the dialect of `options` loads; none where it is in error, which the compile reports. */
function loadedByDialect(options: LibraryDialectOptions): readonly string[] {
  try {
    return libraryDialect(options).libraries;
  } catch (e) {
    if (e instanceof DialectError) return [];
    throw e;
  }
}

/** `options` with the libraries their dialect loads, but those of `building`, among the dependencies. */
function withDialectDependencies<
  T extends LibraryDialectOptions & { dependencies?: StlibArchive[] },
>(options: T, building: readonly string[]): T {
  let dialect: ReturnType<typeof resolveDialect>;
  try {
    dialect = libraryDialect(options);
  } catch (e) {
    // The compile reports it
    if (e instanceof DialectError) return options;
    throw e;
  }
  const given = withoutRuntimeFunctions(options.dependencies ?? []);
  const { archives } = missingDialectLibraries(
    dialect,
    given,
    building,
    options.dialectIO,
  );
  return archives.length === 0
    ? options
    : { ...options, dependencies: [...given, ...archives] };
}

export function compileLibrary(
  sources: Array<{
    source: string;
    fileName: string;
    category?: string;
    documentation?: string;
  }>,
  given: {
    name: string;
    version: string;
    namespace: string;
    /** The ST namespace qualifying the library's symbols (default: from `name`). */
    stNamespace?: string;
    /** Its FUNCTIONs named like standard ones overload them (manifest `overloadsStandard`). */
    overloadsStandard?: boolean;
    /** Library archives this library depends on */
    dependencies?: StlibArchive[];
    /** Global constants available during compilation (e.g., STRING_LENGTH) */
    globalConstants?: Record<string, number>;
    /** Check the ST sources with --strict rules */
    strict?: boolean;
  } & LibraryDialectOptions,
): LibraryCompileResult {
  const options = withDialectDependencies(given, [given.name]);
  if (
    options.stNamespace !== undefined &&
    !/^[A-Za-z_][A-Za-z0-9_]*$/.test(options.stNamespace)
  ) {
    return {
      success: false,
      manifest: emptyManifest(options),
      headerCode: "",
      cppCode: "",
      errors: [
        {
          message: `Invalid stNamespace '${options.stNamespace}': must be an identifier`,
        },
      ],
    };
  }
  const dependencies = dependenciesOf(
    [options.name],
    options.dependencies ?? [],
    loadedByDialect(options),
  );

  // Native (C/C++, Python) sources are transported, not compiled: their ST
  // header yields a manifest entry and their body rides in `sources`. Only
  // the ST/IL inputs go to the compiler below, so a library may legitimately
  // consist entirely of native blocks and hand the compiler nothing.
  const { st: stSources, native: nativeSources } =
    partitionLibrarySources(sources);
  const nativeEntries = compileNativeEntries(nativeSources, {
    ...(options.dependencies !== undefined ? { dependencies } : {}),
    ...(options.globalConstants !== undefined
      ? { globalConstants: options.globalConstants }
      : {}),
  });
  if (nativeEntries.errors.length > 0) {
    return {
      success: false,
      manifest: emptyManifest(options),
      headerCode: "",
      cppCode: "",
      errors: nativeEntries.errors,
    };
  }

  if (sources.length === 0) {
    return {
      success: false,
      manifest: emptyManifest(options),
      headerCode: "",
      cppCode: "",
      errors: [{ message: "No source files provided" }],
    };
  }

  // Every input was a native block. There is nothing for the compiler to do,
  // so it is not called: the manifest is the native entries, and the bodies
  // ride in `sources`. Asking the compiler to compile an empty translation
  // unit would fail, which is what used to make an all-native library
  // unbuildable.
  if (stSources.length === 0) {
    const nativeOnlyManifest: LibraryManifest = {
      ...emptyManifest(options),
      functionBlocks: nativeEntries.functionBlocks,
      headers: [`${options.name}.hpp`],
      sourceFiles: sources.map((s) => s.fileName),
    };
    const duplicates = findDuplicateExports(nativeOnlyManifest);
    if (duplicates.length > 0) {
      return {
        success: false,
        manifest: emptyManifest(options),
        headerCode: "",
        cppCode: "",
        errors: duplicates.map((message) => ({ message })),
      };
    }
    return {
      success: true,
      manifest: nativeOnlyManifest,
      headerCode: "",
      cppCode: "",
      chunks: [],
      errors: [],
    };
  }

  // Compile the ST sources together
  const primarySource = stSources[0]!;
  const additionalSources = stSources.slice(1);

  const compileOpts: Partial<import("../types.js").CompileOptions> = {
    fileName: primarySource.fileName,
    additionalSources,
    // Always emit chunk markers when compiling a library — the
    // archive's `chunks[]` is derived from them. The markers are
    // stripped from the final `headerCode` / `cppCode` blobs before
    // they're persisted, so downstream consumers (legacy and
    // chunk-aware alike) see clean output.
    emitChunkMarkers: true,
    libraryName: options.name,
    libraryStNamespace: options.stNamespace ?? stNamespaceOfName(options.name),
    cppNamesAsDeclared: true,
  };
  if (options.strict === true) compileOpts.strict = true;
  if (options.dialect !== undefined) compileOpts.dialect = options.dialect;
  if (options.dialectFiles) compileOpts.dialectFiles = options.dialectFiles;
  if (options.dialectPath) compileOpts.dialectPath = options.dialectPath;
  if (options.features) compileOpts.features = options.features;
  if (options.dialectIO) compileOpts.dialectIO = options.dialectIO;
  if (options.pragmaDefines) compileOpts.pragmaDefines = options.pragmaDefines;
  if (options.dependencies !== undefined) {
    compileOpts.libraries = dependencies;
  }
  if (options.globalConstants) {
    compileOpts.globalConstants = options.globalConstants;
  }
  const result = compile(primarySource.source, compileOpts);
  const warnings = result.warnings.map(toLibraryError);

  if (!result.success) {
    return {
      success: false,
      manifest: {
        name: options.name,
        version: options.version,
        namespace: options.namespace,
        functions: [],
        functionBlocks: [],
        types: [],
        headers: [],
        isBuiltin: false,
        sourceFiles: sources.map((s) => s.fileName),
      },
      headerCode: "",
      cppCode: "",
      errors: result.errors.map(toLibraryError),
      warnings,
    };
  }

  // Extract manifest entries from the AST
  const ast = result.ast!;

  // Declarations that cannot keep their name in C++ are emitted under another:
  // their C++ comes from a second compile that renames them, the manifest from this one.
  const renamed = runtimeCollidingNames(
    ast,
    dependencies,
    options.overloadsStandard === true,
  );
  const emitted =
    renamed.size > 0
      ? compile(primarySource.source, {
          ...compileOpts,
          ownCppNames: Object.fromEntries(renamed),
        })
      : result;
  if (!emitted.success || !emitted.ast) {
    return {
      success: false,
      manifest: emptyManifest(options),
      headerCode: "",
      cppCode: "",
      errors: emitted.errors.map(toLibraryError),
      warnings,
    };
  }
  // As the compile named them: `X__NS` is a dependency's declaration
  const usedLibraries = [...(emitted.usedLibraries ?? dependencies)];
  // Slice emitted code into per-symbol chunks via the boundary markers.
  const { chunks, cleanHeader, cleanCpp } = buildChunks(
    emitted.headerCode,
    emitted.cppCode,
    "\n",
    emitted.ast,
    options.name,
    usedLibraries,
    emitted.fbInitGlobals,
  );

  const dialect = libraryDialect(options);
  const builtManifest = buildLibraryManifest({
    identity: {
      name: options.name,
      version: options.version,
      namespace: options.namespace,
      stNamespace: options.stNamespace ?? stNamespaceOfName(options.name),
    },
    defaultLost: (type) => warnings.push(lostDefault(type)),
    ast,
    emittedAst: emitted.ast,
    renamed,
    result,
    chunks,
    dependencies: usedLibraries,
    sources,
    features: dialect.features,
    ...(options.globalConstants !== undefined
      ? { globalConstants: options.globalConstants }
      : {}),
    nativeFunctionBlocks: nativeEntries.functionBlocks,
  });

  addReexports(
    builtManifest,
    chunks,
    emitted.libraryReexports ?? [],
    usedLibraries,
  );

  // Guard AFTER both lists are assembled: the ST symbols and the native ones
  // come from separate compiles, so this is the first point where a collision
  // between them is visible.
  const duplicates = findDuplicateExports(builtManifest);
  if (duplicates.length > 0) {
    return {
      success: false,
      manifest: emptyManifest(options),
      headerCode: "",
      cppCode: "",
      errors: duplicates.map((message) => ({ message })),
      warnings,
    };
  }

  const uses = usesOf(
    { formatVersion: 1, manifest: builtManifest, chunks, dependencies: [] },
    usedLibraries,
    emitted.constantReads?.get(options.name.toUpperCase()),
    dependencies,
  );
  return {
    success: true,
    manifest: builtManifest,
    headerCode: cleanHeader,
    cppCode: cleanCpp,
    chunks,
    ...(uses.length > 0 ? { uses } : {}),
    errors: [],
    warnings,
  };
}

/** The INTERFACEs `ast` declares itself: not those a dependency's archive gave it. */
function ownInterfaces(ast: CompilationUnit): InterfaceDeclaration[] {
  return ast.interfaces.filter((itf) => itf.library === undefined);
}

/**
 * The C++ names of the declarations of `ast` that cannot keep their name, by
 * upper-cased name: each FUNCTION, FUNCTION_BLOCK, INTERFACE and TYPE named
 * like a runtime name. The runtime's function would hide a type, and beside a
 * FUNCTION it would take the calls its overloads match better. With
 * `overloadsStandard` a FUNCTION named like a standard one stays an overload.
 */
function runtimeCollidingNames(
  ast: CompilationUnit,
  dependencies: readonly StlibArchive[],
  overloadsStandard = false,
): Map<string, string> {
  const colliding = [
    ...ast.functions.filter(
      (fn) => !overloadsStandard || STD_FUNCTIONS.lookup(fn.name) === undefined,
    ),
    ...ast.functionBlocks,
    ...ownInterfaces(ast),
    ...ast.types,
  ].filter((d) => {
    const upper = d.name.toUpperCase();
    return (
      RUNTIME_NAMESPACE_NAMES.has(upper) ||
      (d.kind === "TypeDeclaration" && wrapperNameIsTaken(upper))
    );
  });
  const names = new Map<string, string>();
  if (colliding.length === 0) return names;
  const taken = new Set<string>([
    ...RUNTIME_NAMESPACE_NAMES,
    ...[
      ...ast.functions,
      ...ast.functionBlocks,
      ...ast.interfaces,
      ...ast.types,
    ].map((d) => d.name.toUpperCase()),
    ...ast.globalVarBlocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    ),
    ...libraryDeclaredCppNames(dependencies).keys(),
  ]);
  for (const d of colliding) {
    const upper = d.name.toUpperCase();
    if (names.has(upper)) continue;
    const cpp = libraryCppName(d.name, taken);
    taken.add(cpp.toUpperCase());
    names.set(upper, cpp);
  }
  return names;
}

/** A compile diagnostic as a library diagnostic: message, hint and location. */
function toLibraryError(e: CompileError): LibraryCompileError {
  const entry: LibraryCompileError = {
    message: e.message,
    line: e.line,
    column: e.column,
  };
  if (e.file !== undefined) entry.file = e.file;
  if (e.library !== undefined) entry.library = e.library;
  if (e.suggestion !== undefined) entry.suggestion = e.suggestion;
  return entry;
}

/**
 * Compile ST source files into a single `.stlib` archive.
 *
 * Wraps `compileLibrary()` and packages the result into a `StlibArchive`
 * with extracted namespace bodies for the C++ code.
 *
 * @param sources - Array of ST source files
 * @param options - Library metadata and compilation options
 * @returns The compiled `.stlib` archive result
 */
/** The manifest's `fbInit`/`fbInitMembers` of FUNCTION_BLOCK `name`, from the compile's FB_init plan. */
function fbInitFields(
  blocks: CompileResult["fbInitBlocks"],
  name: string,
): Pick<LibraryFBEntry, "fbInit" | "fbInitMembers" | "fbInitReads"> {
  const block = blocks?.get(name.toUpperCase());
  return {
    ...(block?.method === true ? { fbInit: true as const } : {}),
    ...(block?.members === true ? { fbInitMembers: true as const } : {}),
    ...(block?.reads !== undefined ? { fbInitReads: [...block.reads] } : {}),
  };
}

/** The manifest's `fbInitReads` of FUNCTION `name`. */
function functionFbInitReads(
  reads: CompileResult["fbInitCodeReads"],
  name: string,
): Pick<LibraryFunctionEntry, "fbInitReads"> {
  const found = reads?.get(name.toUpperCase())?.[CODE_KEYS.body];
  return found === undefined ? {} : { fbInitReads: found };
}

/** The manifest's `fbInitCodeReads` of FUNCTION_BLOCK `name`. */
function blockFbInitCodeReads(
  reads: CompileResult["fbInitCodeReads"],
  name: string,
): Pick<LibraryFBEntry, "fbInitCodeReads"> {
  const found = reads?.get(name.toUpperCase());
  return found === undefined ? {} : { fbInitCodeReads: found };
}

/** The `effects` of a manifest entry from the compile's analysis of `key`. */
function recordedEffects(
  effects: CompileResult["pouEffects"],
  key: string,
): { effects?: LibraryEffects } {
  const e = effects?.get(key);
  if (e === undefined) return {};
  return {
    effects: {
      ...(e.reads ? { reads: true as const } : {}),
      ...(e.writes ? { writes: true as const } : {}),
      ...(e.instance ? { instance: true as const } : {}),
    },
  };
}

/** The effects of the accessors of PROPERTY `prop` of block `fb`, for its manifest entry. */
function accessorEffects(
  effects: CompileResult["pouEffects"],
  fb: string,
  prop: PropertyDeclaration,
): Pick<LibraryPropertyEntry, "getEffects" | "setEffects"> {
  const key = `${fb.toUpperCase()}.${prop.name.toUpperCase()}`;
  const get = recordedEffects(effects, `${key}#GET`).effects;
  const set = recordedEffects(effects, `${key}#SET`).effects;
  return {
    ...(prop.getter !== undefined && get !== undefined
      ? { getEffects: get }
      : {}),
    ...(prop.setter !== undefined && set !== undefined
      ? { setEffects: set }
      : {}),
  };
}

export function compileStlib(
  sources: Array<{
    source: string;
    fileName: string;
    category?: string;
    documentation?: string;
  }>,
  given: {
    name: string;
    version: string;
    namespace: string;
    /** The ST namespace qualifying the library's symbols (default: from `name`). */
    stNamespace?: string;
    noSource?: boolean;
    /** Mark this library as a built-in runtime library */
    builtin?: boolean;
    /** The vendors' libraries it takes the place of (manifest `standsFor`); with `builtin`. */
    standsFor?: string[];
    /** Its FUNCTIONs named like standard ones overload them (manifest `overloadsStandard`). */
    overloadsStandard?: boolean;
    /** What its FUNCTIONs do to memory, by name (manifest `role`). */
    roles?: Record<string, FunctionRole>;
    /** Library archives this library depends on */
    dependencies?: StlibArchive[];
    /** Global constants available during compilation (e.g., STRING_LENGTH) */
    globalConstants?: Record<string, number>;
    /** Check the ST sources with --strict rules */
    strict?: boolean;
  } & LibraryDialectOptions,
): StlibCompileResult {
  const options = withDialectDependencies(given, [given.name]);
  const libResult = compileLibrary(sources, options);
  if (options.builtin) {
    libResult.manifest.isBuiltin = true;
  }
  if (options.overloadsStandard === true) {
    libResult.manifest.overloadsStandard = true;
  }
  if (options.standsFor !== undefined) {
    libResult.manifest.standsFor = options.standsFor;
  }
  if (libResult.success) {
    const problems = giveRoles(
      libResult.manifest.functions,
      options.roles ?? {},
    );
    if (problems.length > 0) {
      libResult.success = false;
      libResult.errors.push(
        ...problems.map((message) => ({ message, file: "library.json" })),
      );
    }
  }

  if (!libResult.success) {
    return {
      success: false,
      archive: {
        formatVersion: 1,
        manifest: libResult.manifest,
        chunks: [],
        dependencies: [],
      },
      errors: libResult.errors,
      ...(libResult.warnings !== undefined
        ? { warnings: libResult.warnings }
        : {}),
    };
  }

  // Clear manifest.headers — the .stlib archive inlines its C++ code
  // directly into the consumer's output via addLibraryChunks(), so
  // there are no external .hpp files to #include.
  const manifest = { ...libResult.manifest, headers: [] as string[] };

  // Chunks own each declared symbol's emit slices, so the dep-preamble
  // strip that used to operate on the library-wide blob is no longer
  // needed: a chunk only emits its own declaration text, never a
  // dependency's, by construction.
  const dependencies = dependenciesOf(
    [options.name],
    options.dependencies ?? [],
    loadedByDialect(options),
  );
  const archive: StlibCompileResult["archive"] = {
    formatVersion: archiveFormatVersion(
      manifest,
      libResult.chunks ?? [],
      dependencies,
    ),
    manifest,
    chunks: libResult.chunks ?? [],
    dependencies: dependencies
      .filter((d) => !isRuntimeLibrary(d))
      .map((d) => ({
        name: d.manifest.name,
        version: d.manifest.version,
      })),
  };
  if (libResult.uses !== undefined) archive.uses = libResult.uses;
  // `noSource` is closed-source distribution: drop the ST, whose symbols are
  // already compiled into `chunks` and usable without it.
  //
  // Native (C/C++, Python) bodies are exempt, and must be. They have no chunk
  // — nothing compiled them — so the source IS the deliverable, and stripping
  // it would produce an archive no consumer can build against. A native block
  // simply cannot be shipped closed-source in this format.
  const persisted = options.noSource
    ? sources.filter((s) => nativeLanguageFor(s.fileName) !== null)
    : sources;
  if (persisted.length > 0) {
    archive.sources = persisted.map((s) => {
      const entry: { fileName: string; source: string; category?: string } = {
        fileName: s.fileName,
        source: s.source,
      };
      if (s.category) entry.category = s.category;
      return entry;
    });
  }
  if (
    options.globalConstants &&
    Object.keys(options.globalConstants).length > 0
  ) {
    archive.globalConstants = options.globalConstants;
  }
  const dialect = libraryDialect(options);
  // Present exactly when the sources were compiled with conditional pragmas
  // resolved, so a reader of `sources` can resolve them the same way.
  if (hasFeature(dialect.features, FEATURES.conditional_pragmas)) {
    archive.pragmaDefines = { ...(options.pragmaDefines ?? {}) };
  }
  if (hasFeature(dialect.features, FEATURES.string_default_80)) {
    archive.manifest.stringDefaultLength = defaultStringLength(
      dialect.features,
    );
  }

  return {
    success: true,
    archive,
    errors: [],
    ...(libResult.warnings !== undefined
      ? { warnings: libResult.warnings }
      : {}),
  };
}

export type { LibraryGroupSourceFile };

/** Options for compiling a multi-library group. */
export type CompileLibrariesOptions = LibraryDialectOptions & {
  noSource?: boolean;
  strict?: boolean;
  dependencies?: StlibArchive[];
  globalConstants?: Record<string, number>;
};

/** Result of compiling a multi-library group. */
export interface CompileLibrariesResult {
  success: boolean;
  /** Compiled archives in manifest order (empty on failure). */
  archives: StlibArchive[];
  errors: LibraryCompileError[];
  warnings: LibraryCompileError[];
}

/**
 * Derive one group archive's `dependencies` from its chunks' cross-library
 * edges. Edges are deduplicated and sorted case-insensitively by library name;
 * self-edges and unused archives are omitted. Unknown library names are
 * reported as hard errors.
 */
function deriveGroupDependencies(
  libraryName: string,
  chunks: readonly LibraryChunk[],
  memberVersions: ReadonlyMap<string, { name: string; version: string }>,
  externalVersions: ReadonlyMap<string, { name: string; version: string }>,
  errors: LibraryCompileError[],
): StlibArchive["dependencies"] {
  const self = libraryName.toUpperCase();
  const dependencies = new Map<string, { name: string; version: string }>();
  const reported = new Set<string>();
  for (const chunk of chunks) {
    for (const dep of chunk.deps) {
      const key = dep.library.toUpperCase();
      if (key === self) continue;
      const resolved = memberVersions.get(key) ?? externalVersions.get(key);
      if (resolved === undefined) {
        const reportKey = `${chunk.kind}:${chunk.name}:${key}`;
        if (!reported.has(reportKey)) {
          reported.add(reportKey);
          errors.push({
            message:
              `Library '${libraryName}' chunk '${chunk.name}' depends on ` +
              `unknown library '${dep.library}' in a multi-library group compile`,
            library: libraryName,
          });
        }
        continue;
      }
      if (!dependencies.has(key)) dependencies.set(key, resolved);
    }
  }
  return [...dependencies.values()].sort((a, b) => {
    const lowerA = a.name.toLowerCase();
    const lowerB = b.name.toLowerCase();
    if (lowerA !== lowerB) return lowerA < lowerB ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

/** The archives a compile of the group of `sources` may use. */
function groupDependencies(
  sources: readonly LibraryGroupSourceFile[],
  options: CompileLibrariesOptions,
): StlibArchive[] {
  return dependenciesOf(
    [...new Set(sources.map((s) => s.library))],
    options.dependencies ?? [],
    loadedByDialect(options),
  );
}

/**
 * Parse and analyse a library group as {@link compileLibraries} does, without
 * generating C++ or building archives.
 */
export function checkLibraries(
  manifest: unknown,
  sources: readonly LibraryGroupSourceFile[],
  given: CompileLibrariesOptions = {},
): Omit<CompileLibrariesResult, "archives"> {
  const options = withDialectDependencies(
    given,
    sources.map((s) => s.library),
  );
  const { success, errors, warnings } = compileLibraryGroup(manifest, sources, {
    ...options,
    ...(options.dependencies !== undefined
      ? { dependencies: groupDependencies(sources, options) }
      : {}),
    analyzeOnly: true,
  });
  return { success, errors, warnings };
}

/**
 * Validate a multi-library group manifest and its source coverage, then
 * compile the group and partition the shared result into one archive per
 * library in manifest order.
 */
export function compileLibraries(
  manifest: unknown,
  sources: readonly LibraryGroupSourceFile[],
  written: CompileLibrariesOptions = {},
): CompileLibrariesResult {
  const given = withDialectDependencies(
    written,
    sources.map((s) => s.library),
  );
  const dependencies = groupDependencies(sources, given);
  const options = given.dependencies ? { ...given, dependencies } : given;
  const initial = compileLibraryGroup(manifest, sources, options);
  const initialWarnings = initial.warnings;
  if (initial.manifest === undefined || !initial.success) {
    return {
      success: false,
      archives: [],
      errors: initial.errors,
      warnings: initialWarnings,
    };
  }
  const declaredAst = initial.compileResult.ast;
  if (declaredAst === undefined) {
    return {
      success: false,
      archives: [],
      errors: initial.errors,
      warnings: initialWarnings,
    };
  }
  const renamed = runtimeCollidingNames(declaredAst, dependencies);
  const emitted =
    renamed.size > 0
      ? compileLibraryGroup(manifest, sources, {
          ...options,
          ownCppNames: Object.fromEntries(renamed),
        })
      : initial;
  const emittedWarnings = emitted.warnings;
  if (!emitted.success || emitted.compileResult.ast === undefined) {
    return {
      success: false,
      archives: [],
      errors: emitted.errors,
      warnings: emittedWarnings,
    };
  }
  const group = emitted.manifest ?? initial.manifest;
  const emittedAst = emitted.compileResult.ast;
  const emittedResult = emitted.compileResult;
  const ownership = emitted.ownership;
  const usedLibraries = [...(emittedResult.usedLibraries ?? dependencies)];
  const sourceByKey = new Map(
    sources.map((source) => [
      `${source.library.toUpperCase()}\u0000${source.fileName}`,
      source,
    ]),
  );
  const sourcesByLibrary = new Map<string, LibraryGroupSourceFile[]>();
  for (const library of group.libraries) {
    const list: LibraryGroupSourceFile[] = [];
    for (const fileName of library.files) {
      const source = sourceByKey.get(
        `${library.name.toUpperCase()}\u0000${fileName}`,
      );
      if (source !== undefined) list.push(source);
    }
    sourcesByLibrary.set(library.name, list);
  }
  const fbInitByLibrary = new Map<string, Set<string>>();
  if (emittedResult.fbInitGlobals !== undefined) {
    for (const declaration of ownership.declarations) {
      if (declaration.kind !== "global") continue;
      const upper = declaration.name.toUpperCase();
      if (!emittedResult.fbInitGlobals.has(upper)) continue;
      const library = declaration.library;
      const set = fbInitByLibrary.get(library) ?? new Set<string>();
      set.add(upper);
      fbInitByLibrary.set(library, set);
    }
  }
  const groupChunks = buildGroupChunks(
    emittedResult.headerCode,
    emittedResult.cppCode,
    "\n",
    emittedAst,
    group.libraries.map((library) => library.name),
    ownership,
    usedLibraries,
    fbInitByLibrary,
  );
  if (groupChunks.errors.length > 0) {
    return {
      success: false,
      archives: [],
      errors: groupChunks.errors.map(toLibraryError),
      warnings: emittedWarnings,
    };
  }
  const dialect = libraryDialect(options);
  const archives: StlibArchive[] = [];
  const manifestErrors: LibraryCompileError[] = [];
  const dependencyErrors: LibraryCompileError[] = [];
  const memberVersions = new Map(
    group.libraries.map(
      (library) =>
        [
          library.name.toUpperCase(),
          { name: library.name, version: library.version },
        ] as const,
    ),
  );
  const externalVersions = new Map<string, { name: string; version: string }>();
  for (const dependency of dependencies) {
    const key = dependency.manifest.name.toUpperCase();
    if (!externalVersions.has(key)) {
      externalVersions.set(key, {
        name: dependency.manifest.name,
        version: dependency.manifest.version,
      });
    }
  }
  const constantValues = globalConstantValues(
    declaredAst,
    options.globalConstants ?? {},
    typeSizeOptions(
      dialect.features,
      usedLibraries,
      defaultStringLength(dialect.features),
    ),
    usedLibraries,
    signRules(dialect.features),
  );
  for (const library of group.libraries) {
    const librarySources = sourcesByLibrary.get(library.name) ?? [];
    const chunks = groupChunks.chunksByLibrary.get(library.name) ?? [];
    const builtManifest = buildLibraryManifest({
      identity: {
        name: library.name,
        version: library.version,
        namespace: library.namespace,
        stNamespace: library.stNamespace,
      },
      defaultLost: (type) =>
        emittedWarnings.push({ ...lostDefault(type), library: library.name }),
      ast: declaredAst,
      emittedAst,
      renamed,
      result: initial.compileResult,
      chunks,
      dependencies: usedLibraries,
      sources: librarySources,
      constantValues,
      features: dialect.features,
      ...(options.globalConstants !== undefined
        ? { globalConstants: options.globalConstants }
        : {}),
      scope: { library: library.name, ownership: initial.ownership },
    });
    const duplicates = findDuplicateExports(builtManifest);
    if (duplicates.length > 0) {
      for (const message of duplicates) {
        manifestErrors.push({ message, library: library.name });
      }
      continue;
    }
    const builtWithHeaders = { ...builtManifest, headers: [] as string[] };
    if (hasFeature(dialect.features, FEATURES.string_default_80)) {
      builtWithHeaders.stringDefaultLength = defaultStringLength(
        dialect.features,
      );
    }
    const archiveDependencies = deriveGroupDependencies(
      library.name,
      chunks,
      memberVersions,
      externalVersions,
      dependencyErrors,
    );
    const archive: StlibArchive = {
      formatVersion: archiveFormatVersion(
        builtWithHeaders,
        chunks,
        dependencies,
      ),
      manifest: builtWithHeaders,
      chunks,
      dependencies: archiveDependencies,
    };
    const persisted = options.noSource
      ? librarySources.filter(
          (source) => nativeLanguageFor(source.fileName) !== null,
        )
      : librarySources;
    if (persisted.length > 0) {
      archive.sources = persisted.map((source) => {
        const entry: {
          fileName: string;
          source: string;
          category?: string;
        } = { fileName: source.fileName, source: source.source };
        if (source.category) entry.category = source.category;
        return entry;
      });
    }
    if (
      options.globalConstants &&
      Object.keys(options.globalConstants).length > 0
    ) {
      archive.globalConstants = options.globalConstants;
    }
    if (hasFeature(dialect.features, FEATURES.conditional_pragmas)) {
      archive.pragmaDefines = { ...(options.pragmaDefines ?? {}) };
    }
    archives.push(archive);
  }
  const reexports = emittedResult.libraryReexports ?? [];
  for (const archive of archives) {
    addReexports(archive.manifest, archive.chunks, reexports, archives);
    for (const { library, from } of reexports) {
      const version = memberVersions.get(from.toUpperCase());
      if (
        library.toUpperCase() === archive.manifest.name.toUpperCase() &&
        version !== undefined &&
        !archive.dependencies.some((d) => d.name === version.name)
      ) {
        archive.dependencies.push(version);
      }
    }
  }
  for (const archive of archives) {
    const uses = usesOf(
      archive,
      [...archives, ...usedLibraries],
      emittedResult.constantReads?.get(archive.manifest.name.toUpperCase()),
      dependencies,
    );
    if (uses.length > 0) archive.uses = uses;
  }
  if (
    manifestErrors.length > 0 ||
    dependencyErrors.length > 0 ||
    archives.length !== group.libraries.length
  ) {
    return {
      success: false,
      archives: [],
      errors: [...manifestErrors, ...dependencyErrors],
      warnings: emittedWarnings,
    };
  }
  return {
    success: true,
    archives,
    errors: [],
    warnings: emittedWarnings,
  };
}
