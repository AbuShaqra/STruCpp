// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Fold the global constants a STRUCT field default names into the default.
 *
 * A STRUCT type is emitted before the globals, so a field default naming a
 * global does not compile. A field default is a constant expression (Ed. 3
 * 6.4.4.2): a VAR_GLOBAL CONSTANT, plain or qualified by its global variable
 * list, is replaced by its initial value, itself folded; a caller-supplied
 * constant by its value. A global that is not a constant is an error.
 */

import { StdFunctionRegistry } from "./std-function-registry.js";
import { typeNamed } from "../frontend/declaration-index.js";
import type {
  CompilationUnit,
  Expression,
  IECType,
  LiteralExpression,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import type { CompileError } from "../types.js";
import type {
  LibraryTypeEntry,
  StlibArchive,
} from "../library/library-manifest.js";
import { listQualifiedName } from "./global-lists.js";
import { ELEMENTARY_TYPES, resolveArrayShape } from "./type-utils.js";
import { typeUntypedNot } from "./untyped-not.js";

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
  /** Upper-case names of the unit's FUNCTIONs, and of the libraries' that share no standard function's name. */
  functions: Set<string>;
  /** Upper-case enumeration type names -> their upper-case member names. */
  enumMembers: Map<string, Set<string>>;
  /** Internal `LIST__NAME` identifiers of qualified-only globals. */
  hiddenInternal: Set<string>;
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

class Folder {
  private readonly evaluating = new Set<string>();
  /** The fields of the STRUCT being folded: a bare name naming one is no global. */
  shadowed: ReadonlySet<string> = new Set();

  constructor(
    private readonly globals: Globals,
    private readonly supplied: Readonly<Record<string, number>>,
    private readonly errors: CompileError[],
    private readonly namedGlobalLists = true,
    private readonly unit?: CompilationUnit,
    private readonly libraries: readonly StlibArchive[] = [],
  ) {}

  /** Whether a field of the STRUCT hides the global `upper` that `expr` names. */
  private hides(expr: VariableExpression, upper: string): boolean {
    return expr.globalDot === undefined && this.shadowed.has(upper);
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
    switch (expr.kind) {
      case "VariableExpression": {
        if (this.refuseDottedField(expr)) return expr;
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
        const bit = this.bitOfConstant(expr, field);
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
            const member = expr.fieldAccess[0]!.toUpperCase();
            if (this.globals.variables.has(member)) {
              this.constant(member, expr, field);
            } else {
              this.refuseConstantAccess(member, expr, field);
            }
          } else if (!this.hides(expr, root)) {
            if (this.globals.variables.has(root)) {
              this.constant(root, expr, field);
            } else {
              this.refuseConstantAccess(root, expr, field);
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
      case "BinaryExpression":
        return {
          ...expr,
          left: this.fold(expr.left, field),
          right: this.fold(expr.right, field),
        };
      case "FunctionCallExpression":
        // A FUNCTION call is no constant expression (its body runs at run time)
        if (this.globals.functions.has(expr.functionName.toUpperCase())) {
          this.errors.push({
            message: `The default of STRUCT field '${field}' must be a constant expression: '${expr.functionName}' is a FUNCTION call`,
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
            value: this.fold(a.value, field),
          })),
        };
      case "ArrayLiteralExpression":
        return {
          ...expr,
          elements: expr.elements.map((e) => this.fold(e, field)),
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
    const name = globalName(owner, this.globals, this.namedGlobalLists);
    if (name === undefined || !this.globals.constants.has(name)) {
      return undefined;
    }
    if (owner.fieldAccess.length === 0 && this.hides(owner, name)) {
      return undefined;
    }
    const value = this.constant(name, owner, field);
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

  /** Refuse a default that reads a source constant through a member, element or dereference. */
  private refuseConstantAccess(
    name: string,
    expr: VariableExpression,
    field: string,
  ): void {
    if (!this.globals.constants.has(name)) return;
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
  }

  /** The folded value of global `name`; undefined when it is no constant. */
  private constant(
    name: string,
    at: VariableExpression,
    field: string,
  ): Expression | undefined {
    const entry = this.globals.constants.get(name);
    if (entry !== undefined) {
      if (entry === null || this.evaluating.has(name)) return undefined;
      this.evaluating.add(name);
      const folded = this.fold(entry, field);
      this.evaluating.delete(name);
      // The constant keeps its declared type (NOT GB of a BYTE is bitwise)
      const typeName = this.globals.types.get(name);
      const type =
        typeName !== undefined
          ? (ELEMENTARY_TYPES[typeName] ??
            numberTypeOf(this.unit, typeName, this.libraries))
          : undefined;
      return {
        kind: "ParenthesizedExpression",
        sourceSpan: at.sourceSpan,
        expression: { ...folded, sourceSpan: at.sourceSpan },
        ...(type !== undefined
          ? { resolvedType: type, foldedConstant: true }
          : {}),
      };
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
 * Fold the global constants in the field defaults of every STRUCT of `unit`.
 * Mutates `unit`. Returns one error per global variable a default names.
 */
export function foldStructFieldDefaults(
  unit: CompilationUnit,
  supplied: Readonly<Record<string, number>> = {},
  libraries: readonly StlibArchive[] = [],
  namedGlobalLists = true,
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
        .flatMap((a) => a.manifest.functions.map((f) => f.name.toUpperCase()))
        .filter((name) => !standard.isStandardFunction(name)),
    ]),
    enumMembers: new Map<string, Set<string>>(),
    hiddenInternal: new Set<string>(),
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
    globals.enumMembers.set(
      type.name.toUpperCase(),
      new Set(type.definition.members.map((m) => m.name.toUpperCase())),
    );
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
    }
  }
  const errors: CompileError[] = [];
  const folder = new Folder(
    globals,
    supplied,
    errors,
    namedGlobalLists,
    unit,
    libraries,
  );
  for (const type of unit.types) {
    if (type.definition.kind !== "StructDefinition") continue;
    // A default may name another field of the STRUCT (own or inherited,
    // including a library base): that is no global.
    const fields = new Set<string>();
    const seenTypes = new Set<string>();
    let currentName: string | undefined = type.name.toUpperCase();
    while (currentName !== undefined && !seenTypes.has(currentName)) {
      seenTypes.add(currentName);
      const current = typeNamed(unit, currentName);
      if (current !== undefined) {
        if (current.definition.kind === "StructDefinition") {
          for (const f of current.definition.fields) {
            for (const n of f.names) fields.add(n.toUpperCase());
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
        for (const f of library.fields ?? []) fields.add(f.name.toUpperCase());
        currentName = library.extends?.toUpperCase();
        continue;
      }
      currentName = undefined;
    }
    folder.shadowed = fields;
    for (const field of type.definition.fields) {
      // A POINTER TO / REF_TO / REFERENCE TO default is refused by the type checker.
      if (
        field.initialValue === undefined ||
        field.type.referenceKind !== "none" ||
        field.type.referenceChain !== undefined
      ) {
        continue;
      }
      const name = `${type.name}.${field.names[0] ?? ""}`.toUpperCase();
      field.initialValue = folder.fold(field.initialValue, name);
      let folded: Expression = field.initialValue;
      while (folded.kind === "ParenthesizedExpression") {
        folded = folded.expression;
      }
      if (
        folded.kind === "ArrayLiteralExpression" &&
        fieldIsArray(field.type, unit, libraryTypes) === false
      ) {
        const span = field.initialValue.sourceSpan;
        errors.push({
          message: "Cannot assign an array to a single value",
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
  }
  return errors;
}
