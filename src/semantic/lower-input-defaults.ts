// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower an input default that names something to a FUNCTION of its own.
 *
 *   METHOD M : INT  VAR_INPUT a : INT := Calc(C); END_VAR
 *     →  FUNCTION __DEF_K__M__A : INT  (* Calc(C) *)
 *        METHOD M : INT  VAR_INPUT a : INT := __DEF_K__M__A(); END_VAR
 *
 * A call that leaves the input out evaluates its default at the call, where
 * `C` may be a local of the caller, and a library's manifest records a default
 * as ST text, which cannot say everything. The FUNCTION is evaluated where the
 * input is declared, and is part of the library that declares it.
 *
 * So is a STRUCT field's default that reads a global, calls a FUNCTION or binds
 * a REFERENCE TO: the STRUCT's C++ stands before every variable's.
 *
 * Runs on the analysed tree, before code generation. A default of literals and
 * standard functions stays as it is, as does one that reads what only the call
 * has: a variable or METHOD of the instance, another parameter.
 */

import {
  blockNamed,
  typeNamed,
  declarationNamed,
} from "../frontend/declaration-index.js";
import type {
  CompilationUnit,
  EnumType,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  FunctionDeclaration,
  InterfaceDeclaration,
  MethodDeclaration,
  ProgramDeclaration,
  RefExpression,
  Statement,
  StructDefinition,
  TypeDeclaration,
  TypeDefinition,
  TypeReference,
  VarBlock,
  VarBlockType,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { writtenInitializer } from "../frontend/type-defaults.js";
import { StdFunctionRegistry } from "./std-function-registry.js";
import { ownFields, shareInheritedDefaults } from "./struct-extends.js";
import type { AnySymbol, SymbolTables } from "./symbol-table.js";

const PREFIX = "__DEF_";
const VALUE = "__V";
const STD_FUNCTIONS = new StdFunctionRegistry();

/** Whether `name` is a FUNCTION this lowering made. */
export function isInputDefaultFunction(name: string): boolean {
  return name.toUpperCase().startsWith(PREFIX);
}

/**
 * The variable whose value the FUNCTION or METHOD `pou` made for a default
 * returns as it is: a result variable would evaluate its type's default too.
 * Undefined for another POU, and for a default that binds a reference.
 */
export function inputDefaultValue(
  pou: FunctionDeclaration | MethodDeclaration,
): string | undefined {
  return isInputDefaultFunction(pou.name) &&
    pou.body[0]?.kind === "AssignmentStatement"
    ? VALUE
    : undefined;
}

/** An input whose default only the call can evaluate, if anything can. */
export interface InstanceDefault {
  input: string;
  /** `METHOD 'K.M'` or `FUNCTION 'F'`. */
  pou: string;
  sourceSpan: SourceSpan;
}

/** A declaration at library or program level that has a default. */
type TopLevel = Owner | FunctionDeclaration | TypeDeclaration;

type Owner =
  | FunctionBlockDeclaration
  | ProgramDeclaration
  | InterfaceDeclaration;

/** A declaration a default may name, and the block it is in. */
interface Declared {
  block: VarBlock;
  decl: VarDeclaration;
}

/** What a POU's names are looked up in: the POU, then its block and each base. */
type Level =
  | FunctionDeclaration
  | MethodDeclaration
  | FunctionBlockDeclaration
  | ProgramDeclaration;

/** A use of a name in a default. */
type Use = VariableExpression | FunctionCallExpression;

/** A declaration the generated FUNCTION copies, as it declares it. */
interface Copied {
  blockType: VarBlockType;
  isConstant: boolean;
  /** A constant whose address the default takes: it must outlive the FUNCTION. */
  isStatic?: true;
  decl: VarDeclaration;
}

/** An instance or another-input root passed to the generated FUNCTION. */
interface InstanceParam {
  name: string;
  argName: string;
  type: TypeReference;
  /** Its address is taken or a reference bound to it: passed as the variable itself. */
  byReference?: true;
}

/** What the generated FUNCTION of a default carries. */
interface LoweredDefault {
  copies: Copied[];
  params: InstanceParam[];
}

/** What an instance use names in the POU, its block or its bases. */
interface InstanceRootInfo {
  type?: TypeReference;
  level: number;
  blockType?: VarBlockType;
  method?: true;
  property?: true;
}

/** Whether `expr` means the same at every call: literals and standard functions of them. */
function isSelfContained(expr: Expression): boolean {
  switch (expr.kind) {
    case "LiteralExpression":
      return true;
    case "ParenthesizedExpression":
      return isSelfContained(expr.expression);
    case "UnaryExpression":
      return isSelfContained(expr.operand);
    case "BinaryExpression":
      return isSelfContained(expr.left) && isSelfContained(expr.right);
    case "FunctionCallExpression":
      return (
        expr.instance === undefined &&
        expr.libraryFunction === undefined &&
        (STD_FUNCTIONS.lookup(expr.functionName) !== undefined ||
          STD_FUNCTIONS.resolveConversion(expr.functionName) !== undefined) &&
        expr.arguments.every(
          (a) =>
            a.name === undefined && !a.isOutput && isSelfContained(a.value),
        )
      );
    default:
      return false;
  }
}

function declaredIn(
  blocks: readonly VarBlock[],
  upper: string,
): Declared | undefined {
  for (const block of blocks) {
    for (const decl of block.declarations) {
      if (decl.names.some((n) => n.toUpperCase() === upper)) {
        return { block, decl };
      }
    }
  }
  return undefined;
}

/** The variables an expression names and the FUNCTIONs and METHODs it calls. */
function usesIn(expr: Expression): Use[] {
  const uses: Use[] = [];
  walkAST(expr, (node) => {
    if (node.kind === "VariableExpression") {
      const use = node as VariableExpression;
      if (use.typedLiteral !== true) uses.push(use);
    } else if (node.kind === "FunctionCallExpression") {
      uses.push(node as FunctionCallExpression);
    }
  });
  return uses;
}

/** `REF(value)`. */
function refTo(value: Expression): RefExpression {
  return {
    kind: "RefExpression",
    sourceSpan: value.sourceSpan,
    operand: value,
  };
}

/** Whether `value` calls a FUNCTION the sources or a library declare. */
function callsDeclared(value: Expression): boolean {
  let calls = false;
  walkAST(value, (node) => {
    if (node.kind !== "FunctionCallExpression") return;
    const call = node as FunctionCallExpression;
    calls ||=
      call.instance === undefined &&
      !isInputDefaultFunction(call.functionName) &&
      (call.libraryFunction !== undefined ||
        (STD_FUNCTIONS.lookup(call.functionName) === undefined &&
          STD_FUNCTIONS.resolveConversion(call.functionName) === undefined));
  });
  return calls;
}

/** What a part of a TYPE's default is for: a value of a type, or the list of an ARRAY of `list`. */
type ValuePlace =
  | { value: TypeReference; list?: undefined }
  | { list: TypeReference; value?: undefined };

/** The name a use is looked up by, upper-cased: `K` of `K.M()`. */
function usedName(use: Use): string {
  const name = use.kind === "VariableExpression" ? use.name : use.functionName;
  return (name.split(".")[0] ?? name).toUpperCase();
}

/** The library a declaration of a library compile is in, and its name as declared there. */
export type DeclaringLibrary = (
  declaration: TopLevel,
) => { library: string; name: string } | undefined;

class InputDefaults {
  private readonly taken: Set<string>;
  private readonly made: FunctionDeclaration[] = [];
  private typeDefaults: Set<Expression> | undefined;
  /** FUNCTION made → the POU whose input it is for, as a fault names it. */
  readonly pous = new Map<string, string>();
  /** Inputs whose default reads the instance or another input, left as they are. */
  readonly left: InstanceDefault[] = [];

  constructor(
    private readonly ast: CompilationUnit,
    private readonly tables: SymbolTables | undefined,
    private readonly libraryOf: DeclaringLibrary | undefined,
  ) {
    this.taken = new Set(ast.functions.map((f) => f.name.toUpperCase()));
  }

  run(): void {
    for (const fn of this.ast.functions) this.lowerPou(fn, undefined);
    for (const owner of [
      ...this.ast.functionBlocks,
      ...this.ast.programs,
      // A library's interface comes lowered from its archive
      ...this.ast.interfaces.filter((i) => i.library === undefined),
    ]) {
      for (const method of owner.methods) this.lowerPou(method, owner);
    }
    if (this.libraryOf !== undefined) {
      for (const type of this.ast.types) this.lowerTypeDefault(type);
    }
    for (const type of this.ast.types) this.lowerFieldDefaults(type);
    shareInheritedDefaults(this.ast);
    this.ast.functions.push(...this.made);
  }

  /** The STRUCT field defaults that need the globals: each the call of a FUNCTION made for it. */
  private lowerFieldDefaults(type: TypeDeclaration): void {
    const def = type.definition;
    if (def.kind !== "StructDefinition" || def.isUnion === true) return;
    const written = new Map(
      def.fields.flatMap((f) =>
        f.names.map((n) => [n.toUpperCase(), { ...f }] as const),
      ),
    );
    /** The fields a default reads before they are set, each a variable of the FUNCTION. */
    const copies = (names: readonly string[]): Copied[] =>
      names.flatMap((name) => {
        const decl = written.get(name);
        return decl === undefined
          ? []
          : {
              blockType: "VAR" as const,
              isConstant: false,
              decl: { ...structuredClone(decl), names: [name] },
            };
      });
    for (const field of ownFields(def)) {
      const value = field.initialValue;
      if (
        value === undefined ||
        (value.kind !== "RefExpression" &&
          field.defaultNeedsGlobals !== true &&
          field.defaultReadsFields === undefined &&
          !this.needsGlobals(value))
      ) {
        continue;
      }
      field.initialValue = this.hoistValue(
        field,
        value,
        { copies: copies(field.defaultReadsFields ?? []), params: [] },
        type.name,
        type,
        [field.names[0] ?? ""],
      );
    }
  }

  /** Whether a field default holds, as padding, a TYPE's default that reads a global or calls a FUNCTION. */
  private needsGlobals(value: Expression, inTypeDefault = false): boolean {
    this.typeDefaults ??= new Set(
      this.ast.types.flatMap((t) => t.defaultValue ?? []),
    );
    const own = inTypeDefault || this.typeDefaults.has(value);
    if (value.kind === "ArrayLiteralExpression") {
      return (
        value.elements.some((e) => this.needsGlobals(e, own)) ||
        (value.fillRest !== undefined && this.needsGlobals(value.fillRest, own))
      );
    }
    if (value.kind === "StructInitializerExpression") {
      return value.elements.some((e) => this.needsGlobals(e.value, own));
    }
    return (
      own &&
      (callsDeclared(value) ||
        usesIn(value).some(
          (use) => use.kind === "VariableExpression" && this.readsVariable(use),
        ))
    );
  }

  /** Whether `use`, in a TYPE's default, reads a global that is no constant. */
  private readsVariable(use: VariableExpression): boolean {
    const upper = use.name.toUpperCase();
    if (this.namesEnumeration(use, upper)) return false;
    for (const blocks of [
      this.ast.globalVarBlocks,
      ...this.ast.configurations.map((c) => c.varBlocks),
    ]) {
      const found = declaredIn(blocks, upper);
      if (found !== undefined) return !found.block.isConstant;
    }
    return this.tables?.globalScope.lookup(upper)?.kind === "variable";
  }

  /**
   * `TYPE T : INT := Calc(1)` in a library: `libraryDefault` is the call of a
   * FUNCTION made for it, which a program's variables of the type start at.
   */
  private lowerTypeDefault(type: TypeDeclaration): void {
    const { definition: def, defaultValue } = type;
    if (defaultValue === undefined) return;
    const base =
      def.kind === "TypeReference"
        ? def
        : def.kind === "SubrangeDefinition"
          ? def.baseType
          : undefined;
    const place: ValuePlace | undefined =
      def.kind === "ArrayDefinition"
        ? { list: def.elementType }
        : base && { value: base };
    if (place === undefined) return;
    const written = writtenInitializer(defaultValue);
    const value = this.withDefaultFunctions(written, place, type);
    if (value !== written) type.libraryDefault = value;
  }

  /**
   * `value` at `place` with a FUNCTION for each part that calls one or binds a
   * REFERENCE TO; a part whose type is not known stays as it is.
   */
  private withDefaultFunctions(
    given: Expression,
    place: ValuePlace,
    owner: TypeDeclaration,
  ): Expression {
    let bound = given;
    if (given.kind === "ArrayLiteralExpression") {
      const element = this.elementPlace(place);
      if (element === undefined) return given;
      const elements = given.elements.map((e) =>
        this.withDefaultFunctions(
          e,
          // A row of one ARRAY[..., ...] holds the elements of the whole
          e.kind === "ArrayLiteralExpression" &&
            this.elementPlace(element) === undefined
            ? place
            : element,
          owner,
        ),
      );
      return elements.every((e, i) => e === given.elements[i])
        ? given
        : { ...given, elements };
    }
    if (place.value === undefined) return given;
    if (given.kind === "StructInitializerExpression") {
      const fields = this.structOf(place.value)?.fields;
      const typeOf = (member: string): TypeReference | undefined =>
        fields?.find((f) =>
          f.names.some((n) => n.toUpperCase() === member.toUpperCase()),
        )?.type;
      const references = given.elements.map((e) => {
        const type = typeOf(e.name);
        return type !== undefined && this.isReferenceTo(type);
      });
      if (!references.includes(true)) {
        const elements = given.elements.map((e) => {
          const type = typeOf(e.name);
          const part =
            type === undefined
              ? e.value
              : this.withDefaultFunctions(e.value, { value: type }, owner);
          return part === e.value ? e : { ...e, value: part };
        });
        return elements.every((e, i) => e === given.elements[i])
          ? given
          : { ...given, elements };
      }
      bound = {
        ...given,
        elements: given.elements.map((e, i) =>
          references[i] === true && e.value.kind === "VariableExpression"
            ? { ...e, value: refTo(e.value) }
            : e,
        ),
      };
    } else if (!callsDeclared(given)) {
      return given;
    }
    // The type under aliases with a default: its result would start by calling the FUNCTION again
    const type = this.withoutDefault(place.value);
    if (type === undefined) return given;
    return this.hoistValue(
      {
        kind: "VarDeclaration",
        sourceSpan: given.sourceSpan,
        names: [],
        type,
        initialValue: bound,
      },
      bound,
      { copies: [], params: [] },
      owner.name,
      owner,
      [],
    );
  }

  /** What an element of the list at `place` is for. */
  private elementPlace(place: ValuePlace): ValuePlace | undefined {
    if (place.list !== undefined) return { value: place.list };
    let type = place.value;
    for (let depth = 0; depth < 32; depth++) {
      if ((type.referenceKind ?? "none") !== "none") return undefined;
      if (type.arrayDimensions !== undefined) {
        return type.elementTypeName === undefined ||
          type.elementReferenceChain !== undefined
          ? undefined
          : {
              value: {
                kind: "TypeReference",
                sourceSpan: type.sourceSpan,
                name: type.elementTypeName,
                isReference: false,
                referenceKind: "none",
                ...(type.elementMaxLength !== undefined
                  ? { maxLength: type.elementMaxLength }
                  : {}),
              },
            };
      }
      const def = this.definitionOf(type.name);
      if (def?.kind === "ArrayDefinition") return { value: def.elementType };
      if (def?.kind !== "TypeReference") return undefined;
      type = def;
    }
    return undefined;
  }

  private definitionOf(name: string): TypeDefinition | undefined {
    return (
      typeNamed(this.ast, name.toUpperCase()) ??
      this.tables?.lookupType(name.toUpperCase())?.declaration
    )?.definition;
  }

  private structOf(type: TypeReference): StructDefinition | undefined {
    let def = this.definitionOf(type.name);
    for (let depth = 0; def?.kind === "TypeReference" && depth < 32; depth++) {
      def = this.definitionOf(def.name);
    }
    return def?.kind === "StructDefinition" ? def : undefined;
  }

  /** `type` past each alias or subrange that has a default of its own. */
  private withoutDefault(type: TypeReference): TypeReference | undefined {
    let current = type;
    for (let depth = 0; depth < 32; depth++) {
      if (
        (current.referenceKind ?? "none") !== "none" ||
        current.arrayDimensions !== undefined
      ) {
        return current;
      }
      const def = this.definitionOf(current.name);
      if (def?.kind === "SubrangeDefinition") current = def.baseType;
      else if (def?.kind === "TypeReference") current = def;
      else return current;
    }
    return undefined;
  }

  private lowerPou(
    pou: FunctionDeclaration | MethodDeclaration,
    owner: Owner | undefined,
  ): void {
    for (const block of pou.varBlocks) {
      if (block.blockType !== "VAR_INPUT") continue;
      for (const decl of block.declarations) {
        const value = decl.initialValue;
        if (value === undefined || isSelfContained(value)) continue;
        if (
          value.kind === "FunctionCallExpression" &&
          isInputDefaultFunction(value.functionName)
        ) {
          continue;
        }
        let locals = this.localsOf(value, decl, pou, owner);
        if (locals === undefined) {
          const params: InstanceParam[] = [];
          locals = this.localsOf(value, decl, pou, owner, params);
          if (
            locals === undefined &&
            (owner?.kind === "FunctionBlockDeclaration" ||
              owner?.kind === "ProgramDeclaration")
          ) {
            const methodParams: InstanceParam[] = [];
            const methodLocals = this.localsOf(
              value,
              decl,
              pou,
              owner,
              methodParams,
              true,
            );
            if (methodLocals !== undefined) {
              decl.initialValue = this.hoistMethod(
                decl,
                value,
                methodLocals,
                pou,
                owner,
              );
              continue;
            }
          }
        }
        if (locals === undefined) {
          // Only a call inside the block reaches a METHOD that is not PUBLIC
          if (
            pou.kind === "FunctionDeclaration" ||
            pou.visibility === "PUBLIC"
          ) {
            this.left.push({
              input: decl.names[0] ?? "",
              pou:
                owner === undefined
                  ? `FUNCTION '${pou.name}'`
                  : `METHOD '${owner.name}.${pou.name}'`,
              sourceSpan: value.sourceSpan,
            });
          }
          if (owner === undefined) decl.defaultAtCall = true;
          continue;
        }
        decl.initialValue = this.hoist(decl, value, locals, pou, owner);
      }
    }
  }

  /**
   * The constants and VAR_EXTERNALs of the POU or its block that `value`
   * reads, each before its readers, with `value` made to name them; undefined
   * when it reads anything else of them. Each constant's own value is looked
   * up where that constant is declared.
   */
  private localsOf(
    value: Expression,
    input: VarDeclaration,
    pou: FunctionDeclaration | MethodDeclaration,
    owner: Owner | undefined,
    instanceParams?: InstanceParam[],
    methodMode = false,
  ): LoweredDefault | undefined {
    const levels = this.levelsOf(pou, owner);
    /** By declaration and name: a copy declares the one name used. */
    const known = new Map<VarDeclaration, Map<string, Copied>>();
    const copies: Copied[] = [];
    /** What each name means where it is used: a constant, or undefined for a global. */
    const meanings = new Map<string, Set<Copied | undefined>>();
    const bound: Array<{ use: Use; copy: Copied }> = [];
    const instanceByName = new Map<string, InstanceParam>();
    const instanceBound: Array<{ apply: () => void }> = [];
    let freshInstance = 0;
    // Operands of ADR() and REF(), and what a REFERENCE TO input is bound to
    const referred = new Set<Expression>();
    if (this.isReferenceTo(input.type)) referred.add(value);
    walkAST(value, (n) => {
      if (n.kind === "RefExpression") {
        referred.add((n as RefExpression).operand);
      } else if (n.kind === "FunctionCallExpression") {
        const call = n as FunctionCallExpression;
        if (call.functionName.toUpperCase() !== "ADR") return;
        for (const a of call.arguments) referred.add(a.value);
      }
    });
    const visit = (
      expr: Expression,
      from: number,
      self: VarDeclaration,
    ): boolean => {
      for (const use of usesIn(expr)) {
        const name = usedName(use);
        if (name === "THIS" || name === "SUPER") {
          if (methodMode) continue;
          return false;
        }
        const local = this.localNamed(use, levels, from, self);
        if (local === "instance") {
          if (instanceParams === undefined) return false;
          const info = this.instanceRootInfo(use, levels, from, self);
          if (info === undefined) return false;
          if (use.kind === "FunctionCallExpression") {
            if (
              methodMode &&
              (info.method === true || info.property === true || info.level > 0)
            ) {
              continue;
            }
            return false;
          }
          if (methodMode) {
            if (info.method === true) continue;
            if (info.property === true) continue;
            if (info.level > 0) continue;
            if (info.blockType !== "VAR_INPUT") return false;
          }
          if (info.type === undefined || use.kind !== "VariableExpression") {
            return false;
          }
          const key = name;
          let param = instanceByName.get(key);
          if (param === undefined) {
            param = {
              name: `__I_${freshInstance++}_${name}`,
              argName: name,
              type: structuredClone(info.type),
            };
            instanceByName.set(key, param);
            instanceParams.push(param);
          }
          if (referred.has(use)) param.byReference = true;
          const paramName = param.name;
          const target = use;
          instanceBound.push({
            apply: () => {
              target.name = paramName;
            },
          });
          continue;
        }
        const byName =
          local === undefined
            ? undefined
            : (known.get(local.decl) ?? new Map<string, Copied>());
        let copy: Copied | undefined = byName?.get(name);
        if (local !== undefined && byName !== undefined && !copy) {
          copy = {
            blockType:
              local.block.blockType === "VAR_EXTERNAL" ? "VAR_EXTERNAL" : "VAR",
            isConstant: local.block.isConstant,
            decl: { ...structuredClone(local.decl), names: [name] },
          };
          known.set(local.decl, byName.set(name, copy));
          const { initialValue } = copy.decl;
          if (
            initialValue !== undefined &&
            !visit(initialValue, local.level, local.decl)
          ) {
            return false;
          }
          copies.push(copy);
        } else if (copy !== undefined && !copies.includes(copy)) {
          // Its own value reads it
          return false;
        }
        if (copy?.blockType === "VAR" && referred.has(use)) {
          copy.isStatic = true;
        }
        meanings.set(name, (meanings.get(name) ?? new Set()).add(copy));
        if (copy !== undefined) bound.push({ use, copy });
      }
      return true;
    };
    if (!visit(value, 0, input)) return undefined;
    for (const { apply } of instanceBound) apply();
    // One name with two meanings: each constant of it takes a name of its own
    let fresh = 0;
    for (const [name, meaning] of meanings) {
      if (meaning.size < 2) continue;
      for (const copy of meaning) {
        if (copy?.blockType !== "VAR") continue;
        copy.decl.names = [`${VALUE}_${fresh++}_${name}`];
      }
    }
    for (const { use, copy } of bound) {
      const [name] = copy.decl.names;
      if (name !== undefined && use.kind === "VariableExpression") {
        use.name = name;
      }
    }
    return { copies, params: instanceParams ?? [] };
  }

  /** What an instance variable/property/method root `use` names in the POU or block. */
  private instanceRootInfo(
    use: Use,
    levels: readonly Level[],
    from: number,
    self: VarDeclaration,
  ): InstanceRootInfo | undefined {
    const name = usedName(use);
    for (let level = from; level < levels.length; level++) {
      const pou = levels[level]!;
      const found = declaredIn(pou.varBlocks, name);
      if (found !== undefined && found.decl !== self) {
        const { blockType, isConstant } = found.block;
        if (
          blockType === "VAR_EXTERNAL" ||
          (isConstant && blockType !== "VAR_INPUT")
        ) {
          return undefined;
        }
        return { type: found.decl.type, level, blockType };
      }
      if (pou.kind === "FunctionDeclaration") continue;
      if (pou.kind === "MethodDeclaration") {
        if (pou.name.toUpperCase() === name) return { level, method: true };
        continue;
      }
      if (pou.kind === "FunctionBlockDeclaration") {
        const prop = declarationNamed(pou.properties, name);
        if (prop !== undefined) {
          return { type: prop.type, level, property: true };
        }
        if (declarationNamed(pou.methods, name) !== undefined) {
          return { level, method: true };
        }
        continue;
      }
      if (declarationNamed(pou.methods, name) !== undefined) {
        return { level, method: true };
      }
    }
    return undefined;
  }

  /** The POU, then its block or PROGRAM and each base block in this compile. */
  private levelsOf(
    pou: FunctionDeclaration | MethodDeclaration,
    owner: Owner | undefined,
  ): Level[] {
    const levels: Level[] = [pou];
    let current = owner?.kind === "InterfaceDeclaration" ? undefined : owner;
    while (current !== undefined && !levels.includes(current)) {
      levels.push(current);
      const base: string | undefined =
        current.kind === "FunctionBlockDeclaration"
          ? current.extends?.toUpperCase()
          : undefined;
      current = blockNamed(this.ast, base);
    }
    return levels;
  }

  /**
   * What `use`, written at level `from`, names in the POU or its block: a
   * constant or VAR_EXTERNAL, "instance" for the rest; undefined for a global.
   * The declaration `self` does not name itself.
   */
  private localNamed(
    use: Use,
    levels: readonly Level[],
    from: number,
    self: VarDeclaration,
  ): (Declared & { level: number }) | "instance" | undefined {
    const name = usedName(use);
    if (this.namesEnumeration(use, name)) return undefined;
    for (let level = from; level < levels.length; level++) {
      const pou = levels[level]!;
      const found = declaredIn(pou.varBlocks, name);
      if (found !== undefined && found.decl !== self) {
        const { blockType, isConstant } = found.block;
        return blockType === "VAR_EXTERNAL" ||
          (isConstant && blockType !== "VAR_INPUT")
          ? { ...found, level }
          : "instance";
      }
      if (pou.kind === "FunctionDeclaration") continue;
      if (pou.kind === "MethodDeclaration") {
        if (pou.name.toUpperCase() === name) return "instance";
        continue;
      }
      const members: ReadonlyArray<{ name: string }> =
        pou.kind === "FunctionBlockDeclaration"
          ? [...pou.methods, ...pou.properties]
          : pou.methods;
      if (members.some((m) => m.name.toUpperCase() === name)) {
        return "instance";
      }
    }
    const last = levels[levels.length - 1];
    return last?.kind === "FunctionBlockDeclaration" &&
      last.extends !== undefined
      ? this.libraryMember(last.extends.toUpperCase(), name)
      : undefined;
  }

  /** Whether `use` is `E.Value` of an enumeration `name`, which a member of that name does not hide. */
  private namesEnumeration(use: Use, name: string): boolean {
    if (use.kind !== "VariableExpression") return false;
    const value = use.fieldAccess[0]?.toUpperCase();
    if (value === undefined) return false;
    const own = typeNamed(this.ast, name);
    if (own !== undefined) {
      return (
        own.definition.kind === "EnumDefinition" &&
        own.definition.members.some((m) => m.name.toUpperCase() === value)
      );
    }
    const type = this.tables?.lookupType(name)?.resolvedType;
    return (
      type?.typeKind === "enum" &&
      (type as EnumType).values.some((v) => v.toUpperCase() === value)
    );
  }

  /** "instance" when the library block `base` or a base of it has a member `name`. */
  private libraryMember(base: string, name: string): "instance" | undefined {
    const symbol = this.tables?.lookupFunctionBlock(base);
    if (symbol === undefined) return undefined;
    const has = (names: ReadonlyArray<{ name: string }>): boolean =>
      names.some((n) => n.name.toUpperCase() === name);
    for (const fb of this.tables?.libraryFunctionBlockChain(symbol) ?? []) {
      if (
        [fb.inputs, fb.outputs, fb.inouts, fb.locals].some(has) ||
        has(fb.declaration.methods ?? []) ||
        has(fb.declaration.properties ?? []) ||
        fb.libraryMethodNames?.some((m) => m.toUpperCase() === name) === true
      ) {
        return "instance";
      }
    }
    return undefined;
  }

  /** Add the FUNCTION of the default `value` of `decl`; returns its call. */
  private hoist(
    decl: VarDeclaration,
    value: Expression,
    locals: LoweredDefault,
    pou: FunctionDeclaration | MethodDeclaration,
    owner: Owner | undefined,
  ): FunctionCallExpression {
    return this.hoistValue(
      decl,
      value,
      locals,
      owner === undefined ? pou.name : `${owner.name}.${pou.name}`,
      owner ?? (pou as FunctionDeclaration),
      [...(owner !== undefined ? [pou.name] : []), decl.names[0] ?? ""],
    );
  }

  /** The FUNCTION `__DEF_` of `value`, of the type of `decl`; returns its call. */
  private hoistValue(
    decl: VarDeclaration,
    value: Expression,
    locals: LoweredDefault,
    /** What a fault in it names. */
    pouName: string,
    /** The top-level declaration that has the default. */
    owner: TopLevel,
    parts: readonly string[],
  ): FunctionCallExpression {
    // A TYPE's default may be of another library's file
    const span =
      value.sourceSpan.file === owner.sourceSpan.file
        ? value.sourceSpan
        : decl.sourceSpan.file === owner.sourceSpan.file
          ? decl.sourceSpan
          : owner.sourceSpan;
    const name = this.freeName(owner, parts);
    const library = this.libraryOf?.(owner)?.library;
    const read = (n: string): VariableExpression => ({
      kind: "VariableExpression",
      sourceSpan: span,
      name: n,
      subscripts: [],
      fieldAccess: [],
      isDereference: false,
      ...(value.resolvedType !== undefined
        ? { resolvedType: value.resolvedType }
        : {}),
    });
    // A reference is bound, every other value is assigned
    const bound = this.isReferenceTo(decl.type);
    const blocks = locals.copies.map((l) => ({
      ...varBlock(l.blockType, l.isConstant, l.decl, span),
      ...(l.isStatic === true ? { isStatic: true as const } : {}),
    }));
    for (const param of locals.params) {
      blocks.push(
        varBlock(
          param.byReference === true ? "VAR_IN_OUT" : "VAR_INPUT",
          false,
          {
            kind: "VarDeclaration",
            sourceSpan: span,
            names: [param.name],
            type: structuredClone(param.type),
          },
          span,
        ),
      );
    }
    blocks.push(varBlock("VAR", false, { ...decl, names: [VALUE] }, span));
    const result: Statement = bound
      ? {
          kind: "RefAssignStatement",
          sourceSpan: span,
          target: read(name),
          source: read(VALUE),
        }
      : {
          kind: "AssignmentStatement",
          sourceSpan: span,
          target: read(name),
          value: read(VALUE),
        };
    this.made.push({
      kind: "FunctionDeclaration",
      sourceSpan: span,
      name,
      returnType: structuredClone(decl.type),
      varBlocks: blocks,
      body: [result],
      ...(library !== undefined ? { libraryOwner: library } : {}),
    });
    this.pous.set(name, pouName);
    return {
      kind: "FunctionCallExpression",
      sourceSpan: span,
      functionName: name,
      arguments: locals.params.map((param) => ({
        kind: "Argument" as const,
        sourceSpan: span,
        isOutput: false,
        value: {
          kind: "VariableExpression" as const,
          sourceSpan: span,
          name: param.argName,
          subscripts: [],
          fieldAccess: [],
          isDereference: false,
        },
      })),
      ...(value.resolvedType !== undefined
        ? { resolvedType: value.resolvedType }
        : {}),
    };
  }

  /** Add a generated METHOD on `owner` for an instance default; returns its call. */
  private hoistMethod(
    decl: VarDeclaration,
    value: Expression,
    locals: LoweredDefault,
    pou: FunctionDeclaration | MethodDeclaration,
    owner: FunctionBlockDeclaration | ProgramDeclaration,
  ): FunctionCallExpression {
    const span = value.sourceSpan;
    const name = this.freeName(owner, [pou.name, decl.names[0] ?? ""]);
    const read = (n: string): VariableExpression => ({
      kind: "VariableExpression",
      sourceSpan: span,
      name: n,
      subscripts: [],
      fieldAccess: [],
      isDereference: false,
      ...(value.resolvedType !== undefined
        ? { resolvedType: value.resolvedType }
        : {}),
    });
    const bound = this.isReferenceTo(decl.type);
    const blocks = locals.copies.map((l) => ({
      ...varBlock(l.blockType, l.isConstant, l.decl, span),
      ...(l.isStatic === true ? { isStatic: true as const } : {}),
    }));
    for (const param of locals.params) {
      blocks.push(
        varBlock(
          param.byReference === true ? "VAR_IN_OUT" : "VAR_INPUT",
          false,
          {
            kind: "VarDeclaration",
            sourceSpan: span,
            names: [param.name],
            type: structuredClone(param.type),
          },
          span,
        ),
      );
    }
    blocks.push(varBlock("VAR", false, { ...decl, names: [VALUE] }, span));
    const result: Statement = bound
      ? {
          kind: "RefAssignStatement",
          sourceSpan: span,
          target: read(name),
          source: read(VALUE),
        }
      : {
          kind: "AssignmentStatement",
          sourceSpan: span,
          target: read(name),
          value: read(VALUE),
        };
    owner.methods.push({
      kind: "MethodDeclaration",
      sourceSpan: span,
      name,
      visibility: "PUBLIC",
      isAbstract: false,
      isFinal: false,
      isOverride: false,
      returnType: structuredClone(decl.type),
      varBlocks: blocks,
      body: [result],
    });
    this.pous.set(name, `${owner.name}.${pou.name}`);
    return {
      kind: "FunctionCallExpression",
      sourceSpan: span,
      functionName: name,
      arguments: locals.params.map((param) => ({
        kind: "Argument" as const,
        sourceSpan: span,
        isOutput: false,
        value: {
          kind: "VariableExpression" as const,
          sourceSpan: span,
          name: param.argName,
          subscripts: [],
          fieldAccess: [],
          isDereference: false,
        },
      })),
      ...(value.resolvedType !== undefined
        ? { resolvedType: value.resolvedType }
        : {}),
    };
  }

  /**
   * `__DEF_<owner>__<parts>`, numbered when a FUNCTION here or in a library has
   * it; in a library compile `__DEF_<library>__...` with the name declared
   * there, the same alone and in a group.
   */
  private freeName(owner: TopLevel, parts: readonly string[]): string {
    const declared = this.libraryOf?.(owner);
    const base =
      PREFIX +
      [
        ...(declared === undefined
          ? [owner.name]
          : [declared.library, declared.name]),
        ...parts,
      ]
        .map((p) => p.toUpperCase().replace(/\W/g, "_"))
        .join("__");
    let name = base;
    for (let n = 2; this.isTaken(name, declared?.library); n++) {
      name = `${base}__${n}`;
    }
    this.taken.add(name);
    return name;
  }

  /** Whether a FUNCTION has `name`, one of an earlier archive of `library` aside. */
  private isTaken(name: string, library: string | undefined): boolean {
    if (this.taken.has(name)) return true;
    const isOther = (symbol: AnySymbol | undefined): boolean =>
      symbol !== undefined &&
      (library === undefined ||
        symbol.kind !== "function" ||
        symbol.libraryName?.toUpperCase() !== library.toUpperCase());
    return (
      isOther(this.tables?.globalScope.lookup(name)) ||
      (this.tables?.libraryFunctionsNamed(name) ?? []).some(isOther)
    );
  }

  /** Whether `type` is a REFERENCE TO, through aliases. */
  private isReferenceTo(type: TypeReference): boolean {
    let current = type;
    for (let depth = 0; depth < 32; depth++) {
      if (current.referenceKind === "reference_to") return true;
      if (
        current.referenceKind !== "none" ||
        current.arrayDimensions !== undefined
      ) {
        return false;
      }
      const upper = current.name.toUpperCase();
      const definition = (
        typeNamed(this.ast, upper) ??
        this.tables?.lookupType(upper)?.declaration
      )?.definition;
      if (definition?.kind !== "TypeReference") return false;
      current = definition;
    }
    return false;
  }
}

function varBlock(
  blockType: VarBlockType,
  isConstant: boolean,
  decl: VarDeclaration,
  sourceSpan: SourceSpan,
): VarBlock {
  return {
    kind: "VarBlock",
    sourceSpan,
    blockType,
    isConstant,
    isRetain: false,
    isNonRetain: false,
    declarations: [decl],
  };
}

/**
 * Lower the input defaults of `ast`'s FUNCTIONs and METHODs (see the file
 * header). `libraryOf` gives the library of each declaration when libraries
 * are being compiled.
 * Returns each FUNCTION made with the POU a fault in it is reported in, and
 * the inputs left as they are.
 */
export function lowerInputDefaults(
  ast: CompilationUnit,
  tables: SymbolTables | undefined,
  libraryOf?: DeclaringLibrary,
): {
  pous: ReadonlyMap<string, string>;
  left: readonly InstanceDefault[];
} {
  const lowering = new InputDefaults(ast, tables, libraryOf);
  lowering.run();
  return { pous: lowering.pous, left: lowering.left };
}
