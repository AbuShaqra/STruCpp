// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Fold the global constants a STRUCT field default names into the default.
 *
 * A STRUCT type is emitted before the globals, so a field default naming a
 * global does not compile. A field default is a constant expression (Ed. 3
 * 6.4.4.2): a VAR_GLOBAL CONSTANT, plain or qualified by its global variable
 * list, is replaced by its initial value, itself folded; a caller-supplied
 * constant by its value. A global that is not a constant is an error, except
 * in the default of the field's own TYPE: that one stays as written, and a
 * FUNCTION made for the field evaluates it (lower-input-defaults.ts).
 *
 * A name that is only a field is an error where a default must be constant;
 * elsewhere it stands for the value that field starts at, wherever declared.
 */

import { StdFunctionRegistry } from "./std-function-registry.js";
import { accessIndices, leftChain, walkAST } from "../ast-utils.js";
import { blockNamed, typeNamed } from "../frontend/declaration-index.js";
import type {
  AccessStep,
  ArrayLiteralExpression,
  ASTNode,
  CompilationUnit,
  Expression,
  FunctionCallExpression,
  IECType,
  LiteralExpression,
  PropertyDeclaration,
  RefExpression,
  ReferenceKind,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import {
  takenFromVariables,
  withoutInheritedMembers,
} from "../frontend/type-defaults.js";
import type { CompileError } from "../types.js";
import {
  type LibraryFunctionEntry,
  type LibraryTypeEntry,
  type StlibArchive,
  YIELDING_FUNCTIONS_LIBRARY,
} from "../library/library-manifest.js";
import { constantBound, constantLookupOf } from "../library/constant-lookup.js";
import {
  type ConstantLookup,
  constantPathType,
  constantPathValue,
  heldConstant,
} from "../library/constant-values.js";
import { TypeSizes, type TypeSizeOptions } from "./type-sizes.js";
import { listQualifiedName } from "./global-lists.js";
import { ownFields } from "./struct-extends.js";
import {
  ELEMENTARY_TYPES,
  getBitAccessWidth,
  resolveArrayShape,
  typeName,
} from "./type-utils.js";
import { typeUntypedNot } from "./untyped-not.js";
import { isRuntimeLibrary } from "../library/runtime-library.js";

/** The global variables a field default may name, by upper-case name. */
interface Globals {
  /** A constant's initial value; null when it has none. */
  constants: Map<string, Expression | null>;
  /** Names of the globals that are not constants. */
  variables: Set<string>;
  /** Upper-case names of the global variable lists. */
  lists: Set<string>;
  /** A constant's declared elementary type name, upper case, when it has one. */
  types: Map<string, string>;
  /** Upper-case names of the unit's FUNCTIONs, and of the libraries' but the standard functions. */
  functions: Set<string>;
  /** Upper-case names of the Table 36 functions a default may call (isTable36Value). */
  table36: Set<string>;
  /** Upper-case enumeration type names -> their upper-case member names. */
  enumMembers: Map<string, Set<string>>;
  /** Upper-case names an enumeration value has without its type's name. */
  enumValues: Set<string>;
  /** Upper-case names of the libraries' constants. */
  libraryConstants: Set<string>;
  /** Internal `LIST__NAME` identifiers of qualified-only globals. */
  hiddenInternal: Set<string>;
  /** A field's name is the field, not the constant of that name (feature sibling_field_defaults). */
  fieldsFirst: boolean;
}

function collect(blocks: readonly VarBlock[], into: Globals): void {
  for (const block of blocks) {
    if (block.blockType !== "VAR_GLOBAL") continue;
    if (block.globalListName !== undefined) {
      into.lists.add(block.globalListName.toUpperCase());
    }
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        const upper = name.toUpperCase();
        if (block.isConstant) {
          into.constants.set(upper, decl.initialValue ?? null);
          if (decl.type.arrayDimensions === undefined) {
            into.types.set(upper, decl.type.name.toUpperCase());
          }
        } else {
          into.variables.add(upper);
        }
      }
    }
  }
}

/** The internal name of the variable a list's own declarations name bare (`ownList`). */
function ownName(
  expr: VariableExpression,
  globals: Globals,
): string | undefined {
  if (expr.ownList === undefined) return undefined;
  const internal = listQualifiedName(expr.ownList, expr.name);
  return globals.constants.has(internal) || globals.variables.has(internal)
    ? internal
    : undefined;
}

/** The global a plain or list-qualified name refers to, upper case. */
function globalName(
  expr: VariableExpression,
  globals: Globals,
  namedGlobalLists: boolean,
): string | undefined {
  if (expr.subscripts.length > 0 || expr.isDereference) return undefined;
  const own = ownName(expr, globals);
  if (own !== undefined) return expr.fieldAccess.length === 0 ? own : undefined;
  if (expr.fieldAccess.length === 0) return expr.name.toUpperCase();
  if (
    expr.fieldAccess.length === 1 &&
    globals.lists.has(expr.name.toUpperCase())
  ) {
    if (!namedGlobalLists) return undefined;
    const list = expr.name.toUpperCase();
    const member = (expr.fieldAccess[0] ?? "").toUpperCase();
    const internal = `${list}__${member}`;
    return globals.constants.has(internal) || globals.variables.has(internal)
      ? internal
      : member;
  }
  return undefined;
}

/** A constant's value with its structures marked whole: they take no default of the place they are folded into. */
function wholeStructures(value: Expression): Expression {
  if (value.kind === "StructInitializerExpression") {
    return { ...value, whole: true };
  }
  return value.kind === "ArrayLiteralExpression"
    ? { ...value, elements: value.elements.map(wholeStructures) }
    : value;
}

class Folder {
  private readonly evaluating = new Set<string>();
  /** The fields of the STRUCT being folded: a bare name naming one is no global. */
  shadowed: ReadonlySet<string> = new Set();
  /** Whether a path with members or elements can be read on the field it starts with. */
  readsField: (expr: VariableExpression) => boolean = () => true;
  /** The STRUCT being folded, whose fields the paths start at. */
  struct: TypeReference | undefined;
  /** The names of the field whose default is folded: `K : INT := K` reads the global K. */
  own: ReadonlySet<string> = new Set();
  /** Leave a constant whose value is a structure or an array by its name. */
  keepLists = false;
  /** Read the values of the libraries' constants too, where a name hides them. */
  libraryValues = false;
  /** Set when a default names a library's constant that a field of the STRUCT hides in C++. */
  hiddenConstant = false;
  private lookup: ConstantLookup | undefined;
  private readonly sizes: TypeSizes | undefined;

  constructor(
    private readonly globals: Globals,
    private readonly supplied: Readonly<Record<string, number>>,
    private readonly errors: CompileError[],
    private readonly namedGlobalLists = true,
    private readonly unit?: CompilationUnit,
    private readonly libraries: readonly StlibArchive[] = [],
    layout?: TypeSizeOptions,
  ) {
    if (unit !== undefined && layout !== undefined) {
      this.sizes = new TypeSizes(
        unit,
        layout,
        (bound) => constantBound(bound, unit),
        () => undefined,
      );
    }
  }

  /** Whether `expr` names a field of the STRUCT, by the name `upper`, and no constant. */
  hides(expr: VariableExpression, upper: string): boolean {
    return (
      expr.globalDot === undefined &&
      this.shadowed.has(upper) &&
      !this.namesConstant(expr, upper)
    );
  }

  /** Whether `upper` names a constant, an enumeration or its value at type level, or a list. */
  private namesConstant(expr: VariableExpression, upper: string): boolean {
    const { constants, enumMembers, enumValues, libraryConstants, lists } =
      this.globals;
    const fieldFirst = this.globals.fieldsFirst && !this.own.has(upper);
    if (fieldFirst && expr.fieldAccess.length === 0) return false;
    if (
      !fieldFirst &&
      (constants.has(upper) ||
        libraryConstants.has(upper) ||
        Object.keys(this.supplied).some((key) => key.toUpperCase() === upper))
    ) {
      return true;
    }
    const member = expr.fieldAccess[0]?.toUpperCase();
    if (this.own.has(upper)) {
      return (
        enumMembers.has(upper) || enumValues.has(upper) || lists.has(upper)
      );
    }
    return member === undefined
      ? enumValues.has(upper)
      : enumMembers.get(upper)?.has(member) === true ||
          (lists.has(upper) &&
            (constants.has(listQualifiedName(upper, member)) ||
              constants.has(member)));
  }

  private constantsOf(unit: CompilationUnit): ConstantLookup {
    this.lookup ??= constantLookupOf(
      unit,
      { dependencies: this.libraries },
      (value) =>
        value.kind === "VariableExpression" ? this.withoutList(value) : value,
      this.libraryValues,
    );
    return this.lookup;
  }

  /** `KS.b[0]` of a constant KS: the value there; undefined when it has none. */
  private memberOfConstant(expr: VariableExpression): Expression | undefined {
    if (this.unit === undefined) return undefined;
    const found = constantPathValue(
      this.withoutList(expr),
      this.constantsOf(this.unit),
    );
    return found === undefined
      ? undefined
      : this.typedConstant(
          found.value,
          found.type.arrayDimensions === undefined &&
            (found.type.referenceKind ?? "none") === "none"
            ? found.type.name.toUpperCase()
            : undefined,
          expr,
        );
  }

  /** `GVL.KA[1]` as the path of the variable itself; any other path as it is. */
  private withoutList(expr: VariableExpression): VariableExpression {
    const own = ownName(expr, this.globals);
    if (own !== undefined) return { ...expr, name: own };
    const list = expr.name.toUpperCase();
    const member = expr.fieldAccess[0]?.toUpperCase();
    if (
      member === undefined ||
      !this.namedGlobalLists ||
      !this.globals.lists.has(list) ||
      (expr.subscripts.length > 0 && expr.accessChain === undefined)
    ) {
      return expr;
    }
    const internal = listQualifiedName(list, member);
    const known = (name: string): boolean =>
      this.globals.constants.has(name) || this.globals.variables.has(name);
    const name = known(internal) ? internal : member;
    if (!known(name)) return expr;
    const { accessChain, ...rest } = expr;
    return {
      ...rest,
      name,
      fieldAccess: expr.fieldAccess.slice(1),
      ...(accessChain !== undefined
        ? { accessChain: accessChain.slice(1) }
        : {}),
    };
  }

  /** A constant's value in place of its name: it keeps its declared type (NOT GB of a BYTE is bitwise). */
  private typedConstant(
    value: Expression,
    typeName: string | undefined,
    at: VariableExpression,
  ): Expression {
    // A list stands as written: `((a := 3))` is no initial value
    if (
      value.kind === "StructInitializerExpression" ||
      value.kind === "ArrayLiteralExpression"
    ) {
      return { ...wholeStructures(value), sourceSpan: at.sourceSpan };
    }
    const type =
      typeName !== undefined
        ? (ELEMENTARY_TYPES[typeName] ??
          numberTypeOf(this.unit, typeName, this.libraries))
        : undefined;
    return {
      kind: "ParenthesizedExpression",
      sourceSpan: at.sourceSpan,
      expression: { ...value, sourceSpan: at.sourceSpan },
      ...(type !== undefined
        ? { resolvedType: type, foldedConstant: true }
        : {}),
    };
  }

  /** `SIZEOF(K)` or `SIZEOF(K.a)` of a global constant: its size. */
  private sizeOfConstant(call: FunctionCallExpression): Expression | undefined {
    const value = call.arguments[0]?.value;
    if (
      !/^X?SIZEOF$/i.test(call.functionName) ||
      call.arguments.length !== 1 ||
      value?.kind !== "VariableExpression" ||
      value.isDereference ||
      this.unit === undefined
    ) {
      return undefined;
    }
    const path = this.withoutList(value);
    if (
      !this.globals.constants.has(path.name.toUpperCase()) ||
      this.hides(value, value.name.toUpperCase())
    ) {
      return undefined;
    }
    const type = constantPathType(path, this.constantsOf(this.unit));
    const size = type && this.sizes?.sizeOfVariable(type);
    return size === undefined
      ? undefined
      : {
          kind: "LiteralExpression",
          sourceSpan: call.sourceSpan,
          literalType: "INT",
          value: size,
          rawValue: String(size),
        };
  }

  /** Refuse `.x` naming a field, or nothing at all: true when refused. */
  private refuseDottedField(expr: VariableExpression): boolean {
    const upper = expr.name.toUpperCase();
    const { constants, variables, lists } = this.globals;
    if (
      expr.globalDot === undefined ||
      !this.shadowed.has(upper) ||
      constants.has(upper) ||
      variables.has(upper) ||
      lists.has(upper) ||
      Object.keys(this.supplied).some((key) => key.toUpperCase() === upper)
    ) {
      return false;
    }
    this.errors.push({
      message: `'.${expr.name}' names no global variable: '${expr.name}' is a field of the STRUCT`,
      line: expr.sourceSpan.startLine,
      column: expr.sourceSpan.startCol,
      severity: "error",
      ...(expr.sourceSpan.file !== undefined
        ? { file: expr.sourceSpan.file }
        : {}),
    });
    return true;
  }

  /** `expr` with every global constant it names replaced by its value. */
  fold(expr: Expression, field: string): Expression {
    if (this.keepLists && expr.kind === "VariableExpression") {
      const folded = this.foldNames(expr, field);
      let value = folded;
      while (value.kind === "ParenthesizedExpression") value = value.expression;
      return value.kind === "StructInitializerExpression" ||
        value.kind === "ArrayLiteralExpression"
        ? expr
        : folded;
    }
    return this.foldNames(expr, field);
  }

  private foldNames(expr: Expression, field: string): Expression {
    switch (expr.kind) {
      case "VariableExpression": {
        if (this.refuseDottedField(expr)) return expr;
        if (
          this.libraryValues &&
          expr.globalDot === undefined &&
          !expr.isDereference &&
          this.globals.libraryConstants.has(expr.name.toUpperCase())
        ) {
          return this.memberOfConstant(expr) ?? expr;
        }
        // Named in the STRUCT, it would be the field
        if (
          !this.globals.fieldsFirst &&
          expr.globalDot === undefined &&
          !this.own.has(expr.name.toUpperCase()) &&
          this.shadowed.has(expr.name.toUpperCase()) &&
          this.globals.libraryConstants.has(expr.name.toUpperCase())
        ) {
          this.hiddenConstant = true;
          return expr;
        }
        if (
          expr.globalDot === undefined &&
          this.own.has(expr.name.toUpperCase()) &&
          this.hides(expr, expr.name.toUpperCase())
        ) {
          this.errors.push({
            message: `The default of STRUCT field '${field}' names the field itself`,
            line: expr.sourceSpan.startLine,
            column: expr.sourceSpan.startCol,
            severity: "error",
            ...(expr.sourceSpan.file !== undefined
              ? { file: expr.sourceSpan.file }
              : {}),
          });
          return expr;
        }
        if (
          this.globals.hiddenInternal.has(expr.name.toUpperCase()) &&
          !this.hides(expr, expr.name.toUpperCase())
        ) {
          this.errors.push({
            message: `The default of STRUCT field '${field}' must be a constant expression: '${expr.name}' is not a constant`,
            line: expr.sourceSpan.startLine,
            column: expr.sourceSpan.startCol,
            severity: "error",
            ...(expr.sourceSpan.file !== undefined
              ? { file: expr.sourceSpan.file }
              : {}),
          });
          return expr;
        }
        const upper = expr.name.toUpperCase();
        if (
          this.struct !== undefined &&
          this.hides(expr, upper) &&
          (expr.fieldAccess.length > 0 || accessIndices(expr).length > 0)
        ) {
          if (
            this.globals.constants.has(upper) ||
            this.globals.libraryConstants.has(upper)
          ) {
            this.refuseHiddenConstant(expr, field);
          }
          return this.foldPath(expr, this.fieldType(expr.name), field);
        }
        const bit = this.bitOfConstant(this.withBitNumber(expr, field), field);
        if (bit !== undefined) return bit;
        if (
          expr.subscripts.length === 0 &&
          !expr.isDereference &&
          expr.fieldAccess.length === 1
        ) {
          const root = expr.name.toUpperCase();
          const member = expr.fieldAccess[0]!.toUpperCase();
          if (
            !this.hides(expr, root) &&
            this.globals.enumMembers.get(root)?.has(member) === true
          ) {
            return expr;
          }
          if (
            !this.namedGlobalLists &&
            expr.ownList === undefined &&
            this.globals.lists.has(root)
          ) {
            const path = `${expr.name}.${expr.fieldAccess[0]}`;
            this.errors.push({
              message: `The default of STRUCT field '${field}' must be a constant expression: '${path}' reads a global variable list, which needs the feature named_global_lists`,
              line: expr.sourceSpan.startLine,
              column: expr.sourceSpan.startCol,
              severity: "error",
              ...(expr.sourceSpan.file !== undefined
                ? { file: expr.sourceSpan.file }
                : {}),
            });
            return expr;
          }
        }
        const name = globalName(expr, this.globals, this.namedGlobalLists);
        if (name === undefined) {
          // A global variable reached through a member or element (`lh.q`)
          const own = ownName(expr, this.globals);
          const root = own ?? expr.name.toUpperCase();
          if (
            own === undefined &&
            expr.fieldAccess.length > 0 &&
            this.globals.lists.has(root)
          ) {
            const member = this.withoutList(expr).name.toUpperCase();
            if (this.globals.variables.has(member)) {
              this.constant(member, expr, field);
            } else {
              return this.constantAccess(member, expr, field);
            }
          } else if (!this.hides(expr, root)) {
            if (this.globals.variables.has(root)) {
              this.constant(root, expr, field);
            } else {
              return this.constantAccess(root, expr, field);
            }
          }
          return expr;
        }
        if (expr.fieldAccess.length === 0 && this.hides(expr, name)) {
          return expr;
        }
        const value = this.constant(name, expr, field);
        return value ?? expr;
      }
      case "ParenthesizedExpression":
        return { ...expr, expression: this.fold(expr.expression, field) };
      case "UnaryExpression":
        return { ...expr, operand: this.fold(expr.operand, field) };
      case "BinaryExpression": {
        const chain = leftChain(expr);
        let left = this.fold(chain[0]!.left, field);
        for (const e of chain) {
          left = { ...e, left, right: this.fold(e.right, field) };
        }
        return left;
      }
      case "FunctionCallExpression": {
        const size = this.sizeOfConstant(expr);
        if (size !== undefined) return size;
        // A FUNCTION call is no constant expression (its body runs at run time), nor is `gfb.M()`
        const method = expr.functionName.includes(".");
        if (
          method ||
          this.globals.functions.has(expr.functionName.toUpperCase())
        ) {
          this.errors.push({
            message: `The default of STRUCT field '${field}' must be a constant expression: '${expr.functionName}' is a ${method ? "METHOD" : "FUNCTION"} call`,
            line: expr.sourceSpan.startLine,
            column: expr.sourceSpan.startCol,
            severity: "error",
            ...(expr.sourceSpan.file !== undefined
              ? { file: expr.sourceSpan.file }
              : {}),
          });
          return expr;
        }
        return {
          ...expr,
          arguments: expr.arguments.map((a) => ({
            ...a,
            // `e : UDINT := SIZEOF(E)` measures the type, not the field
            // and `ADR(K)` takes the constant's own address
            value:
              a.value.kind === "VariableExpression" &&
              (/^(ADR|BITADR)$/i.test(expr.functionName) ||
                (/^X?SIZEOF$/i.test(expr.functionName) &&
                  this.own.has(a.value.name.toUpperCase())))
                ? a.value
                : this.fold(a.value, field),
          })),
        };
      }
      case "CallResultAccessExpression": {
        const call = this.foldNames(expr.call, field);
        return call.kind === "FunctionCallExpression" ||
          call.kind === "MethodCallExpression"
          ? { ...expr, call }
          : expr;
      }
      case "MethodCallExpression":
        this.errors.push({
          message: `The default of STRUCT field '${field}' must be a constant expression: '${expr.methodName}' is a METHOD call`,
          line: expr.sourceSpan.startLine,
          column: expr.sourceSpan.startCol,
          severity: "error",
          ...(expr.sourceSpan.file !== undefined
            ? { file: expr.sourceSpan.file }
            : {}),
        });
        return expr;
      case "ArrayLiteralExpression":
        return {
          ...expr,
          elements: expr.elements.map((e) => this.fold(e, field)),
          ...(expr.fillRest !== undefined
            ? { fillRest: this.fold(expr.fillRest, field) }
            : {}),
        };
      case "StructInitializerExpression":
        return {
          ...expr,
          elements: expr.elements.map((e) => ({
            ...e,
            value: this.fold(e.value, field),
          })),
        };
      default:
        return expr;
    }
  }

  /**
   * `GC.3` of a global constant: its folded value's bit, as a BOOL literal.
   * Undefined when `expr` is no bit read of a global constant.
   */
  private bitOfConstant(
    expr: VariableExpression,
    field: string,
  ): Expression | undefined {
    const last = expr.fieldAccess[expr.fieldAccess.length - 1];
    if (last === undefined || !/^\d+$/.test(last)) return undefined;
    if (expr.accessChain?.some((s) => s.kind !== "field") === true) {
      return undefined;
    }
    const owner: VariableExpression = {
      ...expr,
      fieldAccess: expr.fieldAccess.slice(0, -1),
    };
    delete owner.accessChain;
    const plain = globalName(owner, this.globals, this.namedGlobalLists);
    const name = plain ?? this.withoutList(owner).name.toUpperCase();
    if (!this.globals.constants.has(name)) return undefined;
    if (
      (owner.fieldAccess.length === 0 || plain === undefined) &&
      this.hides(owner, owner.name.toUpperCase())
    ) {
      return undefined;
    }
    if (this.refuseBitPast(last, this.constantType(owner), expr)) return expr;
    const value =
      plain === undefined
        ? this.memberOfConstant(owner)
        : this.constant(name, owner, field);
    const bits = value === undefined ? undefined : integerValue(value);
    if (bits === undefined) {
      this.errors.push({
        message: `The default of STRUCT field '${field}' reads bit ${last} of '${name}', whose value is not an integer literal; use a BOOL constant instead`,
        line: expr.sourceSpan.startLine,
        column: expr.sourceSpan.startCol,
        severity: "error",
        ...(expr.sourceSpan.file !== undefined
          ? { file: expr.sourceSpan.file }
          : {}),
      });
      return expr;
    }
    const set = ((BigInt.asUintN(64, bits) >> BigInt(last)) & 1n) === 1n;
    return {
      kind: "LiteralExpression",
      sourceSpan: expr.sourceSpan,
      literalType: "BOOL",
      value: set,
      rawValue: set ? "TRUE" : "FALSE",
    };
  }

  /** Report `message` where `at` stands. */
  private refuseDefault(message: string, at: Expression): void {
    const { startLine, startCol, file } = at.sourceSpan;
    this.errors.push({
      message,
      line: startLine,
      column: startCol,
      severity: "error",
      ...(file !== undefined ? { file } : {}),
    });
  }

  /** The declared type of field `name` of the STRUCT, or of one it extends. */
  private fieldType(name: string): TypeReference | undefined {
    return this.unit === undefined || this.struct === undefined
      ? undefined
      : this.constantsOf(this.unit).member(this.struct, name)?.type;
  }

  /** The declared type of global constant `name`. */
  private constantDeclared(name: string): TypeReference | undefined {
    return this.unit === undefined
      ? undefined
      : this.constantsOf(this.unit).global(name)?.type;
  }

  /** The type of the constant, or part of one, that `expr` names. */
  private constantType(expr: VariableExpression): TypeReference | undefined {
    return this.unit === undefined
      ? undefined
      : constantPathType(this.withoutList(expr), this.constantsOf(this.unit));
  }

  /** The integer type a value of `type` has and its bits; undefined for a value without bits. */
  private bitsOf(
    type: TypeReference | undefined,
  ): { type: string; bits: number } | undefined {
    if (
      type === undefined ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    const base = numberTypeOf(this.unit, type.name, this.libraries);
    const name = base === undefined ? "BOOL" : typeName(base);
    const bits = name === "BOOL" ? undefined : getBitAccessWidth(name);
    return bits === undefined ? undefined : { type: name, bits };
  }

  /** Refuse bit `index` of a value of `type` that has fewer: true when refused. */
  private refuseBitPast(
    index: string,
    type: TypeReference | undefined,
    at: Expression,
  ): boolean {
    const held = /^\d+$/.test(index) ? this.bitsOf(type) : undefined;
    if (held === undefined || BigInt(index) < BigInt(held.bits)) return false;
    this.refuseDefault(
      `Bit index ${index} is out of range for type ${held.type} (0..${held.bits - 1})`,
      at,
    );
    return true;
  }

  /** The number of the bit that `name` of a value of `type` selects: that of an integer constant. */
  private bitNumber(
    name: string,
    type: TypeReference | undefined,
    at: VariableExpression,
    field: string,
  ): string | undefined {
    const upper = name.toUpperCase();
    const declared = this.globals.types.get(upper);
    if (
      this.bitsOf(type) === undefined ||
      declared === undefined ||
      (this.globals.fieldsFirst && this.shadowed.has(upper)) ||
      this.bitsOf({ ...type!, name: declared }) === undefined
    ) {
      return undefined;
    }
    const value = this.constant(upper, at, field);
    const index = value === undefined ? undefined : integerValue(value);
    return index === undefined || index < 0n ? undefined : String(index);
  }

  /** `KV.KB` of two constants with the number of the bit KB. */
  private withBitNumber(
    expr: VariableExpression,
    field: string,
  ): VariableExpression {
    const last = expr.fieldAccess[expr.fieldAccess.length - 1];
    if (
      last === undefined ||
      /^\d+$/.test(last) ||
      expr.accessChain?.some((s) => s.kind !== "field") === true ||
      !this.globals.constants.has(this.withoutList(expr).name.toUpperCase())
    ) {
      return expr;
    }
    const owner = { ...expr, fieldAccess: expr.fieldAccess.slice(0, -1) };
    delete owner.accessChain;
    const bit = this.bitNumber(last, this.constantType(owner), expr, field);
    if (bit === undefined) return expr;
    return { ...owner, fieldAccess: [...owner.fieldAccess, bit] };
  }

  /**
   * `n[K].KB` on a field of `type`: the constants in its indices and the one
   * that selects its bit by their values. Refuses an index past the bounds.
   */
  private foldPath(
    expr: VariableExpression,
    type: TypeReference | undefined,
    field: string,
  ): VariableExpression {
    if (this.unit === undefined || expr.isDereference) return expr;
    const lookup = this.constantsOf(this.unit);
    const written: readonly AccessStep[] = expr.accessChain ?? [
      ...(expr.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: expr.subscripts }]
        : []),
      ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ];
    let current = type;
    let path = expr.name;
    const steps = written.map((step, i): AccessStep => {
      if ((current?.referenceKind ?? "none") !== "none") current = undefined;
      if (step.kind === "field") {
        const bit =
          i === written.length - 1
            ? this.bitNumber(step.name, current, expr, field)
            : undefined;
        this.refuseBitPast(bit ?? step.name, current, expr);
        path += `.${step.name}`;
        current = current && lookup.member(current, step.name)?.type;
        return bit === undefined ? step : { ...step, name: bit };
      }
      if (step.kind === "dereference") {
        current = undefined;
        return step;
      }
      const indices = step.indices.map((index) => this.fold(index, field));
      const shape = current && lookup.array(current);
      current = undefined;
      if (shape !== undefined && shape.bounds.length === indices.length) {
        current = shape.element;
        indices.forEach((index, at) => {
          const value = this.literalIndex(index);
          const [low, high] = shape.bounds[at]!;
          if (value === undefined || (value >= low && value <= high)) return;
          this.refuseDefault(
            `The default of STRUCT field '${field}' reads '${path}' at index ${value}, outside ${low}..${high}`,
            step.indices[at]!,
          );
        });
      }
      path += "[...]";
      return { ...step, indices };
    });
    return {
      ...expr,
      fieldAccess: steps.flatMap((s) => (s.kind === "field" ? [s.name] : [])),
      subscripts: expr.subscripts.map((index) => {
        for (const [i, step] of written.entries()) {
          const at =
            step.kind === "subscript" ? step.indices.indexOf(index) : -1;
          const folded = steps[i]!;
          if (at >= 0 && folded.kind === "subscript")
            return folded.indices[at]!;
        }
        return index;
      }),
      ...(expr.accessChain !== undefined ? { accessChain: steps } : {}),
    };
  }

  /** The value of an index of literals; undefined where it names a variable or a function. */
  private literalIndex(index: Expression): bigint | undefined {
    let named = false;
    walkAST(index, (node) => {
      named ||=
        node.kind === "VariableExpression" ||
        node.kind === "FunctionCallExpression";
    });
    const value =
      named || this.unit === undefined
        ? undefined
        : constantBound(index, this.unit);
    return value === undefined ? undefined : BigInt(value);
  }

  /** Refuse `CP[1]` where the field CP, which has no element, hides a constant CP. */
  private refuseHiddenConstant(expr: VariableExpression, field: string): void {
    if (this.readsField(expr)) return;
    this.errors.push({
      message: `The default of STRUCT field '${field}' reads a member or element of the field '${expr.name}'; write '.${expr.name}' for the global constant`,
      line: expr.sourceSpan.startLine,
      column: expr.sourceSpan.startCol,
      severity: "error",
      ...(expr.sourceSpan.file !== undefined
        ? { file: expr.sourceSpan.file }
        : {}),
    });
  }

  /** A source constant read through a member or element: its value, or refused when it has none. */
  private constantAccess(
    name: string,
    expr: VariableExpression,
    field: string,
  ): Expression {
    if (!this.globals.constants.has(name)) return expr;
    const value = this.memberOfConstant(expr);
    if (value !== undefined) return value;
    const refused = this.errors.length;
    const constant = this.withoutList(expr);
    this.foldPath(constant, this.constantDeclared(constant.name), field);
    if (this.errors.length > refused) return expr;
    const path = [expr.name, ...expr.fieldAccess].join(".");
    this.errors.push({
      message: `The default of STRUCT field '${field}' must be a constant expression: '${path}' reads a constant through a member or element, which is not folded`,
      line: expr.sourceSpan.startLine,
      column: expr.sourceSpan.startCol,
      severity: "error",
      ...(expr.sourceSpan.file !== undefined
        ? { file: expr.sourceSpan.file }
        : {}),
    });
    return expr;
  }

  /** What a constant declared without a value holds; undefined where it is not known. */
  private unsetConstant(
    name: string,
    at: VariableExpression,
  ): Expression | undefined {
    if (this.unit === undefined) return undefined;
    const type = constantPathType(
      { ...at, name, fieldAccess: [], subscripts: [] },
      this.constantsOf(this.unit),
    );
    return type !== undefined &&
      typeNamed(this.unit, aliasBaseOf(this.unit, type.name))?.definition
        .kind === "StructDefinition" &&
      type.arrayDimensions === undefined &&
      (type.referenceKind ?? "none") === "none"
      ? {
          kind: "StructInitializerExpression",
          sourceSpan: at.sourceSpan,
          elements: [],
        }
      : this.memberOfConstant({ ...at, name, fieldAccess: [] });
  }

  /** `value`, given to constant `name`, as its declared type holds it. */
  private heldBy(name: string, value: Expression): Expression {
    if (this.unit === undefined) return value;
    const lookup = this.constantsOf(this.unit);
    const type = lookup.global(name)?.type;
    if (
      type === undefined ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind ?? "none") !== "none"
    ) {
      return value;
    }
    const base = numberTypeOf(this.unit, type.name, this.libraries);
    return base === undefined
      ? value
      : (heldConstant(value, typeName(base), lookup.stringLength(type)) ??
          value);
  }

  /** The folded value of global `name`; undefined when it is no constant. */
  private constant(
    name: string,
    at: VariableExpression,
    field: string,
  ): Expression | undefined {
    const entry = this.globals.constants.get(name);
    if (entry !== undefined) {
      if (entry === null) return this.unsetConstant(name, at);
      if (this.evaluating.has(name)) return undefined;
      this.evaluating.add(name);
      const folded = this.heldBy(name, this.fold(entry, field));
      this.evaluating.delete(name);
      return this.typedConstant(folded, this.globals.types.get(name), at);
    }
    const supplied = Object.entries(this.supplied).find(
      ([key]) => key.toUpperCase() === name,
    );
    if (supplied !== undefined) {
      const literal: LiteralExpression = {
        kind: "LiteralExpression",
        sourceSpan: at.sourceSpan,
        literalType: "INT",
        value: supplied[1],
        rawValue: String(supplied[1]),
      };
      return literal;
    }
    if (this.globals.variables.has(name)) {
      const written =
        at.fieldAccess.length > 0
          ? [at.name, ...at.fieldAccess].join(".")
          : at.ownList !== undefined
            ? at.name
            : name;
      this.errors.push({
        message: `The default of STRUCT field '${field}' must be a constant expression: '${written}' is a global variable, not a constant`,
        line: at.sourceSpan.startLine,
        column: at.sourceSpan.startCol,
        severity: "error",
        ...(at.sourceSpan.file !== undefined
          ? { file: at.sourceSpan.file }
          : {}),
      });
    }
    return undefined;
  }
}

/** The value of an integer literal, through parentheses and a unary minus. */
function integerValue(expr: Expression): bigint | undefined {
  if (expr.kind === "ParenthesizedExpression") {
    return integerValue(expr.expression);
  }
  if (expr.kind === "UnaryExpression" && expr.operator === "-") {
    const v = integerValue(expr.operand);
    return v === undefined ? undefined : -v;
  }
  if (expr.kind !== "LiteralExpression" || expr.literalType !== "INT") {
    return undefined;
  }
  // `WORD#16#00F0`, `16#F0`, `INT#-5`, `1_000`
  const parts = expr.rawValue.replace(/_/g, "").split("#");
  let digits = parts[parts.length - 1] ?? "";
  const radix = parts.length >= 2 ? parts[parts.length - 2] : undefined;
  const prefix =
    radix === "16" ? "0x" : radix === "8" ? "0o" : radix === "2" ? "0b" : "";
  const negative = digits.startsWith("-");
  digits = digits.replace(/^[+-]/, "");
  try {
    const v = BigInt(`${prefix}${digits}`);
    return negative ? -v : v;
  } catch {
    return undefined;
  }
}

/** The elementary type an alias or subrange TYPE of the unit holds. */
function numberTypeOf(
  unit: CompilationUnit | undefined,
  name: string,
  libraries: readonly StlibArchive[],
): IECType | undefined {
  let upper = name.toUpperCase();
  for (let i = 0; i < 32; i++) {
    const def = typeNamed(unit, upper)?.definition;
    const type = def?.kind === "SubrangeDefinition" ? def.baseType : def;
    if (
      type?.kind !== "TypeReference" ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind ?? "none") !== "none"
    ) {
      const base = def === undefined && libraryAliasBase(upper, libraries);
      if (!base) break;
      upper = base.toUpperCase();
      continue;
    }
    upper = type.name.toUpperCase();
  }
  return ELEMENTARY_TYPES[upper];
}

/** The base type of the alias or subrange `name` (`LA.AD` or `AD`) of a library. */
function libraryAliasBase(
  name: string,
  libraries: readonly StlibArchive[],
): string | undefined {
  const dot = name.lastIndexOf(".");
  const bare = name.slice(dot + 1);
  for (const { manifest } of libraries) {
    if (
      dot >= 0 &&
      (manifest.stNamespace ?? manifest.name).toUpperCase() !==
        name.slice(0, dot)
    ) {
      continue;
    }
    const entry = manifest.types.find(
      (t) =>
        t.kind === "alias" &&
        [t.name, t.cppName].some((n) => n?.toUpperCase() === bare),
    );
    if (entry?.baseType !== undefined) return entry.baseType;
  }
  return undefined;
}

/** A type name through the unit's aliases, upper case. */
function aliasBaseOf(unit: CompilationUnit, name: string): string {
  let upper = name.toUpperCase();
  for (let i = 0; i < 32; i++) {
    const current = upper;
    const def = typeNamed(unit, current)?.definition;
    if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
      return upper;
    }
    upper = def.name.toUpperCase();
  }
  return upper;
}

/**
 * Whether a STRUCT field's declared type is an ARRAY (inline, local alias,
 * library array or alias of one); "unknown" when the archive records too little.
 */
function fieldIsArray(
  type: Parameters<typeof resolveArrayShape>[0],
  unit: CompilationUnit,
  libraryTypes: ReadonlyMap<string, LibraryTypeEntry>,
): boolean | "unknown" {
  if (type.arrayDimensions !== undefined) return true;
  if (resolveArrayShape(type, unit) !== undefined) return true;
  let upper = type.name.toUpperCase();
  const seen = new Set<string>();
  for (let depth = 0; depth < 32 && !seen.has(upper); depth++) {
    seen.add(upper);
    const decl = typeNamed(unit, upper);
    if (decl !== undefined) {
      const def = decl.definition;
      if (def.kind === "ArrayDefinition") return true;
      if (def.kind !== "TypeReference") return false;
      if (def.arrayDimensions !== undefined) return true;
      if ((def.referenceKind ?? "none") !== "none") return false;
      upper = def.name.toUpperCase();
      continue;
    }
    if (ELEMENTARY_TYPES[upper] !== undefined) return false;
    const lib = libraryTypes.get(upper);
    if (lib === undefined) return "unknown";
    if (lib.kind === "struct" || lib.kind === "union" || lib.kind === "enum") {
      return false;
    }
    if (lib.arrayDimensions !== undefined) return true;
    if (
      lib.pointerTarget !== undefined ||
      lib.refTarget !== undefined ||
      lib.referenceTarget !== undefined
    ) {
      return false;
    }
    if (lib.baseType !== undefined) {
      upper = lib.baseType.toUpperCase();
      continue;
    }
    return "unknown";
  }
  return "unknown";
}

/**
 * Whether `fn` of `library` is a standard function of IEC 61131-3 Table 36
 * that only gives a value (CONCAT_DATE, DAY_OF_WEEK): as constant as its
 * arguments. A FUNCTION of its name elsewhere hides it and is no such one.
 */
function isTable36Value(library: string, fn: LibraryFunctionEntry): boolean {
  return (
    library === YIELDING_FUNCTIONS_LIBRARY &&
    fn.parameters.every((p) => p.direction === "input")
  );
}

/**
 * Fold the global constants in the field defaults of every STRUCT of `unit`.
 * Mutates `unit`. Returns one error per global variable a default names.
 */
export function foldStructFieldDefaults(
  unit: CompilationUnit,
  supplied: Readonly<Record<string, number>> = {},
  libraries: readonly StlibArchive[] = [],
  namedGlobalLists = true,
  layout?: TypeSizeOptions,
  /** Refuse a default that reads another field, which is no constant. */
  constantsOnly = false,
  /** A field's name is the field, not the constant of that name. */
  fieldsFirst = false,
): CompileError[] {
  const standard = new StdFunctionRegistry();
  const globals: Globals = {
    constants: new Map(),
    variables: new Set(),
    lists: new Set(),
    types: new Map(),
    functions: new Set([
      ...unit.functions.map((f) => f.name.toUpperCase()),
      ...libraries
        .filter((a) => !isRuntimeLibrary(a))
        .flatMap((a) =>
          a.manifest.functions
            .filter((f) => !isTable36Value(a.manifest.name, f))
            .map((f) => f.name.toUpperCase()),
        )
        .filter((name) => !standard.isStandardFunction(name)),
    ]),
    table36: new Set(
      libraries.flatMap((a) =>
        a.manifest.functions
          .filter((f) => isTable36Value(a.manifest.name, f))
          .map((f) => f.name.toUpperCase()),
      ),
    ),
    enumMembers: new Map<string, Set<string>>(),
    enumValues: new Set<string>(),
    libraryConstants: new Set<string>(),
    hiddenInternal: new Set<string>(),
    fieldsFirst,
  };
  for (const block of unit.globalVarBlocks) {
    if (block.qualifiedOnly !== true) continue;
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        globals.hiddenInternal.add(name.toUpperCase());
      }
      for (const internal of Object.keys(decl.listRenames ?? {})) {
        globals.hiddenInternal.add(internal.toUpperCase());
      }
    }
  }
  for (const type of unit.types) {
    if (type.definition.kind !== "EnumDefinition") continue;
    const members = type.definition.members.map((m) => m.name.toUpperCase());
    globals.enumMembers.set(type.name.toUpperCase(), new Set(members));
    if (type.qualifiedOnly === true) continue;
    for (const member of members) globals.enumValues.add(member);
  }
  collect(unit.globalVarBlocks, globals);
  for (const config of unit.configurations) collect(config.varBlocks, globals);
  // A library's non-constant global named by a field default is no constant
  const seen = new Set<string>([
    ...globals.constants.keys(),
    ...globals.variables,
    ...globals.lists,
  ]);
  const libraryTypes = new Map<string, LibraryTypeEntry>();
  for (const archive of libraries) {
    for (const entry of archive.manifest.types) {
      const upper = entry.name.toUpperCase();
      if (!libraryTypes.has(upper)) libraryTypes.set(upper, entry);
      if (entry.kind === "enum" && Array.isArray(entry.members)) {
        const members = new Set(entry.members.map((m) => m.name.toUpperCase()));
        globals.enumMembers.set(upper, members);
        if (entry.qualifiedOnly !== true) {
          for (const member of members) globals.enumValues.add(member);
        }
        if (entry.cppName !== undefined && entry.cppName !== entry.name) {
          globals.enumMembers.set(entry.cppName.toUpperCase(), members);
        }
      }
    }
    for (const entry of archive.manifest.globals ?? []) {
      const upper = entry.name.toUpperCase();
      if (seen.has(upper)) continue;
      seen.add(upper);
      if (entry.constant !== true) globals.variables.add(upper);
      else globals.libraryConstants.add(upper);
    }
  }
  const errors: CompileError[] = [];
  const folderFor = (into: CompileError[]): Folder =>
    new Folder(
      globals,
      supplied,
      into,
      namedGlobalLists,
      unit,
      libraries,
      layout,
    );
  const folder = folderFor(errors);
  const typeDefaults = new Set(unit.types.flatMap((t) => t.defaultValue ?? []));
  // First, as a field without a value of its own shares its TYPE's
  foldHiddenTypeDefaults(unit, libraries, globals, folderFor);
  for (const type of unit.types) {
    if (type.definition.kind !== "StructDefinition") continue;
    // A default may name another field of the STRUCT (own or inherited,
    // including a library base): that is no global.
    const fields = new Set<string>();
    const fieldTypes = new Map<string, FieldType>();
    const seenTypes = new Set<string>();
    let currentName: string | undefined = type.name.toUpperCase();
    while (currentName !== undefined && !seenTypes.has(currentName)) {
      seenTypes.add(currentName);
      const current = typeNamed(unit, currentName);
      if (current !== undefined) {
        if (current.definition.kind === "StructDefinition") {
          for (const f of current.definition.fields) {
            for (const n of f.names) {
              fields.add(n.toUpperCase());
              fieldTypes.set(n.toUpperCase(), f.type);
            }
          }
        }
        currentName = current.extends?.name.toUpperCase();
        continue;
      }
      const library = libraryTypes.get(currentName);
      if (
        library !== undefined &&
        (library.kind === "struct" || library.kind === "union")
      ) {
        for (const f of library.fields ?? []) {
          fields.add(f.name.toUpperCase());
          fieldTypes.set(f.name.toUpperCase(), { ...f, name: f.type });
        }
        currentName = library.extends?.toUpperCase();
        continue;
      }
      currentName = undefined;
    }
    folder.shadowed = fields;
    folder.struct = {
      kind: "TypeReference",
      sourceSpan: type.sourceSpan,
      isReference: false,
      referenceKind: "none",
      name: type.name,
    };
    folder.readsField = (expr): boolean => {
      const type = fieldTypes.get(expr.name.toUpperCase());
      const member =
        expr.accessChain !== undefined
          ? expr.accessChain[0]?.kind === "field"
          : expr.subscripts.length === 0;
      if (
        type === undefined ||
        expr.isDereference ||
        (type.referenceKind ?? "none") !== "none" ||
        (member && /^\d+$/.test(expr.fieldAccess[0] ?? ""))
      ) {
        return true;
      }
      const name = member ? expr.fieldAccess[0] : undefined;
      const base = aliasBaseOf(unit, type.name);
      // A block's members are checked where the default is typed
      if (
        ELEMENTARY_TYPES[base] === undefined &&
        typeNamed(unit, base) === undefined &&
        !libraryTypes.has(base) &&
        type.elementTypeName === undefined
      ) {
        return true;
      }
      return (
        (!member && /^W?STRING$/.test(base)) ||
        partType(type, name, unit, libraryTypes) !== undefined
      );
    };
    const order = new FieldOrder(type, unit, globals, folder, (name) =>
      libraryTypes.has(name),
    );
    for (const field of type.definition.fields) {
      delete field.defaultReadsFields;
      // A POINTER TO / REF_TO / REFERENCE TO default is refused by the type checker.
      if (
        field.initialValue === undefined ||
        field.type.referenceKind !== "none" ||
        field.type.referenceChain !== undefined ||
        isReferenceAlias(field.type.name, unit, libraryTypes)
      ) {
        continue;
      }
      const name = `${type.name}.${field.names[0] ?? ""}`.toUpperCase();
      folder.own = new Set(field.names.map((n) => n.toUpperCase()));
      const written = field.initialValue;
      if (bindsReference(written, field.type, unit, libraryTypes)) {
        field.defaultNeedsGlobals = true;
        continue;
      }
      const own = withoutInheritedMembers(written);
      const ownRefused: CompileError[] = [];
      if (own !== written) {
        const check = folderFor(ownRefused);
        check.own = folder.own;
        check.fold(own, name);
      }
      if (
        type.definition.isUnion !== true &&
        ownRefused.length === 0 &&
        (own !== written || isTypeDefault(written, typeDefaults))
      ) {
        const refused: CompileError[] = [];
        folderFor(refused).fold(written, name);
        if (refused.length > 0) {
          field.defaultNeedsGlobals = true;
          continue;
        }
      }
      // An error in the members written, not in those taken from a TYPE
      folder.hiddenConstant = false;
      field.initialValue = folder.fold(
        ownRefused.length > 0 ? own : written,
        name,
      );
      if (folder.hiddenConstant) field.defaultReadsFields = [];
      let folded: Expression = field.initialValue;
      while (folded.kind === "ParenthesizedExpression") {
        folded = folded.expression;
      }
      const single =
        folded.kind === "ArrayLiteralExpression"
          ? fieldIsArray(field.type, unit, libraryTypes) === false
          : folded.kind === "StructInitializerExpression" &&
            written.kind === "VariableExpression" &&
            field.type.arrayDimensions === undefined &&
            numberTypeOf(unit, field.type.name, libraries) !== undefined;
      if (single) {
        const span = field.initialValue.sourceSpan;
        errors.push({
          message: `Cannot assign ${folded.kind === "ArrayLiteralExpression" ? "an array" : "a structure"} to a single value`,
          line: span.startLine,
          column: span.startCol,
          severity: "error",
          ...(span.file !== undefined ? { file: span.file } : {}),
        });
      }
      // NOT of an untyped constant takes the element's bit string type
      const element = aliasBaseOf(
        unit,
        field.type.elementTypeName ?? field.type.name,
      );
      if (field.initialValue.kind === "ArrayLiteralExpression") {
        for (const e of field.initialValue.elements) typeUntypedNot(e, element);
      } else if (field.type.arrayDimensions === undefined) {
        typeUntypedNot(field.initialValue, element);
      }
    }
    errors.push(...order.settle(constantsOnly));
  }
  paddingFolds.set(unit, () => foldPadding(unit, typeDefaults, folderFor));
  return errors;
}

/** For each unit foldStructFieldDefaults ran on, the same for the padding its lists get later. */
const paddingFolds = new WeakMap<CompilationUnit, () => void>();

/**
 * Fold the global constants in the element defaults that complete the lists of
 * a STRUCT's field defaults (completePartialInitializers): the STRUCT stands
 * before the constants in C++.
 */
export function foldStructPadding(unit: CompilationUnit): void {
  paddingFolds.get(unit)?.();
  paddingFolds.delete(unit);
}

function foldPadding(
  unit: CompilationUnit,
  typeDefaults: ReadonlySet<Expression>,
  folderFor: (errors: CompileError[]) => Folder,
): void {
  /** A TYPE's default folded; one that needs a global variable stays, and is given later. */
  const folded = (value: Expression): Expression => {
    if (!isTypeDefault(value, typeDefaults)) return value;
    const refused: CompileError[] = [];
    const result = folderFor(refused).fold(value, "");
    return refused.length > 0 ? value : result;
  };
  for (const type of unit.types) {
    if (type.definition.kind !== "StructDefinition") continue;
    for (const { initialValue } of type.definition.fields) {
      if (initialValue === undefined) continue;
      walkAST(initialValue, (node) => {
        if (node.kind !== "ArrayLiteralExpression") return;
        const list = node as ArrayLiteralExpression;
        list.elements = list.elements.map(folded);
        if (list.fillRest !== undefined) list.fillRest = folded(list.fillRest);
      });
    }
  }
}

/** The fields the defaults of one STRUCT read, and the order their values are needed in. */
class FieldOrder {
  private readonly fields = new Map<
    string,
    { decl: VarDeclaration; at: number }
  >();
  private readonly own: readonly VarDeclaration[];

  constructor(
    private readonly type: TypeDeclaration,
    private readonly unit: CompilationUnit,
    private readonly globals: Globals,
    private readonly folder: Folder,
    private readonly isLibraryType: (upper: string) => boolean,
  ) {
    const chain: VarDeclaration[][] = [];
    const seen = new Set<TypeDeclaration>();
    let current: TypeDeclaration | undefined = type;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      if (current.definition.kind === "StructDefinition") {
        chain.unshift(ownFields(current.definition));
      }
      current = current.extends && typeNamed(unit, current.extends.name);
    }
    this.own = chain[chain.length - 1] ?? [];
    chain.flat().forEach((decl, at) => {
      for (const n of decl.names)
        this.fields.set(n.toUpperCase(), { decl, at });
    });
  }

  /** Name for each default the fields it needs first; returns the errors of those that cannot be settled. */
  settle(constantsOnly: boolean): CompileError[] {
    const { definition } = this.type;
    if (definition.kind !== "StructDefinition") return [];
    const errors: CompileError[] = [];
    for (const decl of this.own) {
      // C++ declares the library's functions after the STRUCT
      if (this.callsTable36(decl.initialValue)) decl.defaultNeedsGlobals = true;
      const { reads, addressed, addressesGlobal } = this.namedIn(decl);
      const field = `${this.type.name}.${decl.names[0] ?? ""}`.toUpperCase();
      const refuse = (at: ASTNode, message: string): void => {
        const { startLine, startCol, file } = at.sourceSpan;
        errors.push({
          message: `The default of STRUCT field '${field}' ${message}`,
          line: startLine,
          column: startCol,
          severity: "error",
          ...(file !== undefined ? { file } : {}),
        });
      };
      const first = reads.find((r) => !r.measured)?.expr;
      if (addressesGlobal && definition.isUnion !== true) {
        // The globals are declared after the STRUCT in C++
        decl.defaultNeedsGlobals = true;
        if (addressed) {
          refuse(
            decl.initialValue!,
            `takes the address of a field and of a global variable; assign '${field}' in the body instead`,
          );
          continue;
        }
      }
      if (first === undefined) continue;
      if (constantsOnly) {
        refuse(
          first,
          `must be a constant expression: '${first.name}' is a field of the STRUCT, not a constant`,
        );
        continue;
      }
      if (definition.isUnion === true) continue;
      const at = this.fields.get((decl.names[0] ?? "").toUpperCase())?.at ?? 0;
      const needed: string[] = [];
      let later = decl.defaultNeedsGlobals === true;
      let circular = false;
      let calling: string | undefined;
      let fromLibrary: string | undefined;
      let takesAddress = addressed;
      const need = (from: VarDeclaration, path: readonly string[]): void => {
        for (const { expr, measured } of this.namedIn(from).reads) {
          const name = expr.name.toUpperCase();
          const found = this.fields.get(name);
          if (path.includes(name) || found?.decl === decl) {
            circular ||= !measured;
            continue;
          }
          if (needed.includes(name)) continue;
          if (found === undefined) {
            fromLibrary ??= name;
            continue;
          }
          // The name of a TYPE is another one in C++, which the FUNCTION knows
          later ||=
            (!measured && found.at > at) ||
            typeNamed(this.unit, name) !== undefined ||
            this.isLibraryType(name);
          if (this.callsFunction(found.decl)) calling ??= name;
          takesAddress ||= this.namedIn(found.decl).addressed;
          need(found.decl, [...path, name]);
          needed.push(name);
        }
      };
      need(decl, []);
      if (circular) {
        refuse(first, `needs its own value, through field '${first.name}'`);
      } else if (later && calling !== undefined) {
        refuse(
          first,
          `reads a field declared after it, and field '${calling}' gets its value from a FUNCTION; declare the fields it reads before it`,
        );
      } else if (later && fromLibrary !== undefined) {
        refuse(
          first,
          `reads a field declared after it and '${fromLibrary}' of the library's STRUCT it extends; declare the fields it reads before it`,
        );
      } else if (later && takesAddress) {
        refuse(
          first,
          `reads a field declared after it and needs the address of a field; declare the fields it reads before it`,
        );
      } else if (
        addressesGlobal &&
        (calling ?? fromLibrary) !== undefined &&
        !later
      ) {
        refuse(
          first,
          `takes the address of a global variable and reads field '${first.name}'; assign '${field}' in the body instead`,
        );
      } else if (addressesGlobal && takesAddress) {
        refuse(
          first,
          `takes the address of a global variable and needs that of a field; assign '${field}' in the body instead`,
        );
      } else if (later || addressesGlobal) {
        decl.defaultReadsFields = needed;
      }
    }
    return errors;
  }

  /** The fields `decl`'s default names: `measured` in SIZEOF only, `addressed` when ADR or REF takes one, `addressesGlobal` when they take another variable. */
  private namedIn(decl: VarDeclaration): {
    reads: Array<{ expr: VariableExpression; measured: boolean }>;
    addressed: boolean;
    addressesGlobal: boolean;
  } {
    const reads: Array<{ expr: VariableExpression; measured: boolean }> = [];
    let addressed = false;
    let addressesGlobal = false;
    if (decl.initialValue === undefined) {
      return { reads, addressed, addressesGlobal };
    }
    const names = (e: ASTNode): e is VariableExpression =>
      e.kind === "VariableExpression" &&
      (e as VariableExpression).typedLiteral !== true &&
      this.folder.hides(
        e as VariableExpression,
        (e as VariableExpression).name.toUpperCase(),
      );
    this.folder.own = new Set(decl.names.map((n) => n.toUpperCase()));
    walkAST(decl.initialValue, (node) => {
      if (node.kind === "RefExpression") {
        const { operand } = node as RefExpression;
        addressed ||= names(operand);
        addressesGlobal ||=
          operand.kind === "VariableExpression" && !names(operand);
        return operand.kind !== "VariableExpression";
      }
      if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        const operand = call.arguments[0]?.value;
        if (operand?.kind !== "VariableExpression") return true;
        if (/^(ADR|BITADR)$/i.test(call.functionName)) {
          addressed ||= names(operand);
          addressesGlobal ||= !names(operand);
          return false;
        }
        if (/^X?SIZEOF$/i.test(call.functionName)) {
          if (names(operand)) reads.push({ expr: operand, measured: true });
          return false;
        }
      }
      if (names(node)) reads.push({ expr: node, measured: false });
      return true;
    });
    return { reads, addressed, addressesGlobal };
  }

  private callsTable36(value: Expression | undefined): boolean {
    let calls = false;
    if (value === undefined) return calls;
    walkAST(value, (node) => {
      if (node.kind !== "FunctionCallExpression") return;
      const name = (node as FunctionCallExpression).functionName.toUpperCase();
      calls ||= this.globals.table36.has(name);
    });
    return calls;
  }

  /** Whether making a value for `decl` calls a FUNCTION, in its default or a default of its type's members. */
  private callsFunction(decl: VarDeclaration, depth = 0): boolean {
    if (decl.initialValue !== undefined) {
      let calls = false;
      walkAST(decl.initialValue, (node) => {
        if (node.kind === "MethodCallExpression") calls = true;
        if (node.kind !== "FunctionCallExpression") return;
        const name = (node as FunctionCallExpression).functionName;
        calls ||=
          name.includes(".") || this.globals.functions.has(name.toUpperCase());
      });
      if (calls) return true;
    }
    if ((decl.type.referenceKind ?? "none") !== "none" || depth > 16) {
      return false;
    }
    const base = aliasBaseOf(
      this.unit,
      decl.type.elementTypeName ?? decl.type.name,
    );
    const def = typeNamed(this.unit, base)?.definition;
    return (
      def?.kind === "StructDefinition" &&
      def.fields.some((f) => this.callsFunction(f, depth + 1))
    );
  }
}

/** Whether `name` is an alias (through aliases) of a REFERENCE TO. */
function isReferenceAlias(
  name: string,
  unit: CompilationUnit,
  libraryTypes: ReadonlyMap<string, LibraryTypeEntry>,
): boolean {
  let upper = name.toUpperCase();
  for (let depth = 0; depth < 32; depth++) {
    const def = typeNamed(unit, upper)?.definition;
    if (def === undefined) {
      const entry = libraryTypes.get(upper);
      if (entry?.referenceTarget !== undefined) return true;
      if (entry?.kind !== "alias" || entry.baseType === undefined) return false;
      upper = entry.baseType.toUpperCase();
      continue;
    }
    if (def.kind !== "TypeReference") return false;
    if (def.referenceKind === "reference_to") return true;
    if ((def.referenceKind ?? "none") !== "none") return false;
    upper = def.name.toUpperCase();
  }
  return false;
}

/** The type of member `member` of STRUCT `type`, or of an element of ARRAY `type` without one. */
function partType(
  type: FieldType,
  member: string | undefined,
  unit: CompilationUnit,
  libraryTypes: ReadonlyMap<string, LibraryTypeEntry>,
): FieldType | undefined {
  const elementOf = (t: FieldType): FieldType | undefined =>
    t.elementTypeName === undefined
      ? undefined
      : {
          name: t.elementTypeName,
          referenceKind: t.elementReferenceChain?.[0] ?? "none",
        };
  if (member === undefined && type.elementTypeName !== undefined) {
    return elementOf(type);
  }
  const upper = member?.toUpperCase();
  let name = aliasBaseOf(unit, type.name);
  for (let depth = 0; depth < 32; depth++) {
    const def = typeNamed(unit, name)?.definition;
    if (def?.kind === "ArrayDefinition") {
      return member === undefined ? def.elementType : undefined;
    }
    if (def?.kind === "StructDefinition") {
      return def.fields.find((f) =>
        f.names.some((n) => n.toUpperCase() === upper),
      )?.type;
    }
    if (def !== undefined) return undefined;
    const entry = libraryTypes.get(name);
    if (entry?.elementTypeName !== undefined) {
      return member === undefined
        ? { name: entry.elementTypeName, referenceKind: "none" }
        : undefined;
    }
    const field = entry?.fields?.find((f) => f.name.toUpperCase() === upper);
    if (field !== undefined) return { ...field, name: field.type };
    const base = entry?.kind === "alias" ? entry.baseType : entry?.extends;
    if (base === undefined) return undefined;
    name = base.toUpperCase();
  }
  return undefined;
}

/** What of a declared type partType reads. */
interface FieldType {
  name: string;
  referenceKind?: ReferenceKind;
  elementTypeName?: string;
  elementReferenceChain?: ReferenceKind[];
}

/** Whether the list or structure initializer `value` of `type` binds a REFERENCE TO. */
function bindsReference(
  value: Expression,
  type: FieldType,
  unit: CompilationUnit,
  libraryTypes: ReadonlyMap<string, LibraryTypeEntry>,
): boolean {
  const binds = (v: Expression, t: FieldType | undefined): boolean =>
    t !== undefined &&
    (t.referenceKind === "reference_to" ||
      isReferenceAlias(t.name, unit, libraryTypes) ||
      bindsReference(v, t, unit, libraryTypes));
  if (value.kind === "StructInitializerExpression") {
    return value.elements.some((e) =>
      binds(e.value, partType(type, e.name, unit, libraryTypes)),
    );
  }
  if (value.kind !== "ArrayLiteralExpression") return false;
  // The rows of one ARRAY[..., ...] share its element type
  const element = partType(type, undefined, unit, libraryTypes) ?? type;
  return value.elements.some(
    (e) =>
      e.kind === "StructInitializerExpression" ||
      e.kind === "ArrayLiteralExpression"
        ? bindsReference(e, element, unit, libraryTypes)
        : false, // an ARRAY OF REFERENCE TO takes no default
  );
}

/** Whether `value` is a TYPE's default, or the fill of an ARRAY with one. */
function isTypeDefault(
  value: Expression,
  typeDefaults: ReadonlySet<Expression>,
): boolean {
  if (typeDefaults.has(value)) return true;
  return (
    value.kind === "ArrayLiteralExpression" &&
    value.fill === true &&
    value.elements.every((e) => isTypeDefault(e, typeDefaults))
  );
}

/**
 * The upper-case names the POUs of `unit` declare: variables and PROPERTYs,
 * with those of every library block where a block extends one.
 */
function pouNames(
  unit: CompilationUnit,
  libraries: readonly StlibArchive[],
): Set<string> {
  // A METHOD and a FUNCTION hold their result under their own name
  const names = new Set<string>(
    [
      ...unit.functions,
      ...[...unit.programs, ...unit.functionBlocks].flatMap((p) => p.methods),
    ].map((p) => p.name.toUpperCase()),
  );
  const extendsLibrary = unit.functionBlocks.some(
    (f) => f.extends !== undefined && !blockNamed(unit, f.extends),
  );
  if (extendsLibrary) {
    for (const block of libraries.flatMap((l) => l.manifest.functionBlocks)) {
      for (const { name } of [
        ...block.inputs,
        ...block.outputs,
        ...block.inouts,
        ...(block.locals ?? []),
        ...(block.properties ?? []),
      ]) {
        names.add(name.toUpperCase());
      }
    }
  }
  for (const pou of [
    ...unit.programs,
    ...unit.functionBlocks,
    ...unit.functions,
  ]) {
    walkAST(pou, (node) => {
      if (node.kind === "PropertyDeclaration") {
        names.add((node as PropertyDeclaration).name.toUpperCase());
      }
      if (node.kind !== "VarBlock") return;
      const block = node as VarBlock;
      if (block.blockType === "VAR_EXTERNAL") return;
      for (const d of block.declarations) {
        for (const n of d.names) names.add(n.toUpperCase());
      }
    });
  }
  return names;
}

/** The upper-case names of the fields the STRUCTs of `unit` have, a library base's included. */
function structFieldNames(
  unit: CompilationUnit,
  libraries: readonly StlibArchive[],
): string[] {
  const names = unit.types.flatMap((t) =>
    t.definition.kind === "StructDefinition"
      ? t.definition.fields.flatMap((f) => f.names)
      : [],
  );
  if (unit.types.some((t) => t.extends && !typeNamed(unit, t.extends.name))) {
    names.push(
      ...libraries.flatMap((l) =>
        l.manifest.types.flatMap((t) => (t.fields ?? []).map((f) => f.name)),
      ),
    );
  }
  return names.map((n) => n.toUpperCase());
}

/** `value` becomes `folded`; an initializer that took over one of its members (type-defaults) shares the member. */
function replaceInPlace(value: Expression, folded: Expression): void {
  if (folded === value) return;
  if (
    value.kind === "StructInitializerExpression" &&
    folded.kind === "StructInitializerExpression" &&
    value.elements.length === folded.elements.length
  ) {
    value.elements.forEach((el, i) =>
      replaceInPlace(el.value, folded.elements[i]!.value),
    );
    return;
  }
  for (const key of Object.keys(value)) Reflect.deleteProperty(value, key);
  Object.assign(value, folded);
}

/**
 * A TYPE's default names the globals, but its copies stand in POUs and STRUCTs
 * whose own names may hide them: fold such a default, in place, as the copies share the
 * expression. A global that stays in it is named as `.K` names it.
 */
function foldHiddenTypeDefaults(
  unit: CompilationUnit,
  libraries: readonly StlibArchive[],
  globals: Globals,
  folderFor: (errors: CompileError[]) => Folder,
): void {
  const written = unit.types.flatMap((t) =>
    t.defaultValue === undefined
      ? []
      : [t.defaultValue, ...takenFromVariables(t.defaultValue)],
  );
  if (written.length === 0) return;
  const hidden = pouNames(unit, libraries);
  for (const name of structFieldNames(unit, libraries)) hidden.add(name);
  /** The global variable `node` reads or calls through, where a POU's name hides it. */
  const hiddenGlobal = (
    node: ASTNode,
  ): VariableExpression | FunctionCallExpression | undefined => {
    if (node.kind === "VariableExpression") {
      const variable = node as VariableExpression;
      return hidden.has(variable.name.toUpperCase()) ? variable : undefined;
    }
    if (node.kind !== "FunctionCallExpression") return undefined;
    // `f.M()` of a global instance f
    const call = node as FunctionCallExpression;
    const [head, member] = call.functionName.toUpperCase().split(".");
    return member !== undefined && hidden.has(head!) ? call : undefined;
  };
  for (const value of new Set(written)) {
    let names = false;
    walkAST(value, (node) => {
      names ||= hiddenGlobal(node) !== undefined;
    });
    if (!names) continue;
    // What the folder refuses it leaves as written
    const folder = folderFor([]);
    folder.keepLists = true;
    folder.libraryValues = true;
    replaceInPlace(value, folder.fold(value, ""));
    walkAST(value, (node) => {
      const named = hiddenGlobal(node);
      if (named === undefined || named.globalDot !== undefined) return;
      const upper = (
        named.kind === "VariableExpression"
          ? named.name
          : named.functionName.split(".")[0]!
      ).toUpperCase();
      if (
        globals.constants.has(upper) ||
        globals.variables.has(upper) ||
        globals.libraryConstants.has(upper) ||
        globals.lists.has(upper)
      ) {
        named.globalDot = named.sourceSpan;
      }
    });
  }
}
