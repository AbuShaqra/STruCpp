// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower a property accessor that declares locals to a method of its
 * FUNCTION_BLOCK.
 *
 *   PROPERTY Value : INT
 *   GET  VAR t : INT; END_VAR  t := _v * 2; Value := t;  END_GET
 *   SET  VAR t : INT; END_VAR  t := Value;  _v := t;     END_SET
 *     →  METHOD PRIVATE __GET_FB_Value  VAR_OUTPUT Value : INT; END_VAR
 *                                       VAR t : INT; END_VAR ... END_METHOD
 *        METHOD PRIVATE __SET_FB_Value  VAR_INPUT Value : INT; END_VAR
 *                                       VAR t : INT; END_VAR ... END_METHOD
 *
 * The accessor keeps an empty body and names its method (`getterMethod`,
 * `setterMethod`); code generation calls it from the accessor. The locals
 * are then scoped, checked and generated as any method's locals are. The
 * method name carries the FB's name, so it never overrides a base accessor.
 * An accessor without declarations is left alone.
 */

import {
  blockNamed,
  typeNamed,
  declarationNamed,
} from "../frontend/declaration-index.js";
import type {
  Argument,
  AssignmentStatement,
  CompilationUnit,
  DeleteStatement,
  ForStatement,
  FunctionCallExpression,
  MethodCallExpression,
  RefAssignStatement,
  RefExpression,
  FunctionBlockDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  Statement,
  TypeDefinition,
  TypeReference,
  VarBlock,
  VarBlockType,
} from "../frontend/ast.js";
import type { CompileError } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { FEATURES } from "../dialect/features.js";
import { StdFunctionRegistry } from "./std-function-registry.js";

const ACCESSOR_BLOCKS: ReadonlySet<VarBlockType> = new Set<VarBlockType>([
  "VAR",
  "VAR_TEMP",
  "VAR_INST",
]);

/** The blocks feature accessor_parameters adds. */
const PARAMETER_BLOCKS: ReadonlySet<VarBlockType> = new Set<VarBlockType>([
  "VAR_INPUT",
  "VAR_OUTPUT",
]);

/** No call reaches an accessor's own VAR_INPUT or VAR_OUTPUT: they are locals. */
function asLocals(block: VarBlock): VarBlock {
  return block.blockType === "VAR_INPUT" || block.blockType === "VAR_OUTPUT"
    ? { ...block, blockType: "VAR" }
    : block;
}

/** The name of the method that holds an accessor's body. */
export function accessorMethodName(
  fbName: string,
  propertyName: string,
  accessor: "GET" | "SET",
): string {
  return `__${accessor}_${fbName}_${propertyName}`;
}

function lowerOne(
  fb: FunctionBlockDeclaration,
  prop: PropertyDeclaration,
  accessor: "GET" | "SET",
  blocks: VarBlock[],
  body: Statement[],
  errors: CompileError[],
  parameters: boolean,
): string | undefined {
  const refused = blocks.find(
    (b) =>
      !ACCESSOR_BLOCKS.has(b.blockType) &&
      !(parameters && PARAMETER_BLOCKS.has(b.blockType)),
  );
  if (refused) {
    const hint = PARAMETER_BLOCKS.has(refused.blockType)
      ? `; ${refused.blockType} needs the feature ${FEATURES.accessor_parameters.id}`
      : "";
    errors.push({
      message: `A property accessor declares only VAR, VAR_TEMP or VAR_INST variables, not ${refused.blockType} (${accessor} of '${prop.name}')${hint}`,
      line: refused.sourceSpan.startLine,
      column: refused.sourceSpan.startCol,
      severity: "error",
      ...(refused.sourceSpan.file !== undefined
        ? { file: refused.sourceSpan.file }
        : {}),
    });
    return undefined;
  }
  const name = accessorMethodName(fb.name, prop.name, accessor);
  // A point, so no diagnostic in the accessor is placed in this block.
  const head = {
    ...prop.sourceSpan,
    endLine: prop.sourceSpan.startLine,
    endCol: prop.sourceSpan.startCol,
  };
  // The property's own name: the value a GET returns, the value a SET receives.
  const value: VarBlock = {
    kind: "VarBlock",
    sourceSpan: head,
    blockType: accessor === "GET" ? "VAR_OUTPUT" : "VAR_INPUT",
    isConstant: false,
    isRetain: false,
    isNonRetain: false,
    declarations: [
      {
        kind: "VarDeclaration",
        sourceSpan: head,
        names: [prop.name],
        type: { ...prop.type },
      },
    ],
  };
  const method: MethodDeclaration = {
    kind: "MethodDeclaration",
    sourceSpan: prop.sourceSpan,
    name,
    visibility: "PRIVATE",
    isAbstract: false,
    isFinal: false,
    isOverride: false,
    varBlocks: [value, ...blocks.map(asLocals)],
    body,
    fromAccessor: true,
  };
  fb.methods.push(method);
  return name;
}

/**
 * Whether a value of `type` holds an INTERFACE of the unit or a library: it is
 * one, or an ARRAY, STRUCT or block of the sources with one in it, through
 * aliases. A pointer or reference holds none.
 */
function holdsInterface(
  unit: CompilationUnit,
  type: TypeReference,
  libraryInterface: (upper: string) => boolean,
  libraryTypeDefinition?: (upper: string) => TypeDefinition | undefined,
): boolean {
  const seen = new Set<string>();
  const pending: string[] = [];
  const addType = (t: TypeReference): void => {
    if ((t.referenceKind ?? "none") !== "none") return;
    if (t.elementArray !== undefined) {
      addDefinition(t.elementArray.definition);
    } else if (t.elementTypeName === undefined) {
      pending.push(t.name.toUpperCase());
    } else if ((t.elementReferenceChain?.length ?? 0) === 0) {
      pending.push(t.elementTypeName.toUpperCase());
    }
  };
  const addDefinition = (definition: TypeDefinition | undefined): void => {
    if (definition?.kind === "TypeReference") {
      addType(definition);
    } else if (definition?.kind === "ArrayDefinition") {
      if (definition.elementArray !== undefined) {
        addDefinition(definition.elementArray.definition);
      } else {
        addType(definition.elementType);
      }
    } else if (definition?.kind === "StructDefinition") {
      for (const field of definition.fields) addType(field.type);
    }
  };
  addType(type);
  for (let upper = pending.pop(); upper !== undefined; upper = pending.pop()) {
    if (seen.has(upper)) continue;
    seen.add(upper);
    const own = unit.interfaces.some(
      (i) =>
        i.name.toUpperCase() === upper ||
        i.aliases?.some((alias) => alias.toUpperCase() === upper) === true,
    );
    if (own) return true;
    const definition = typeNamed(unit, upper)?.definition;
    if (definition === undefined && libraryInterface(upper)) return true;
    addDefinition(definition ?? libraryTypeDefinition?.(upper));
    for (const block of blockNamed(unit, upper)?.varBlocks ?? []) {
      for (const d of block.declarations) addType(d.type);
    }
  }
  return false;
}

/** Whether `type` is a REF_TO, by itself or through TYPE aliases. */
function namesRefTo(
  unit: CompilationUnit,
  type: TypeReference,
  libraryTypeDefinition?: (upper: string) => TypeDefinition | undefined,
): boolean {
  let current = type;
  for (let depth = 0; depth < 32; depth++) {
    if (current.arrayDimensions !== undefined) return false;
    const kind = current.referenceChain?.[0] ?? current.referenceKind ?? "none";
    if (kind !== "none") return kind === "ref_to";
    const upper = current.name.toUpperCase();
    const next =
      typeNamed(unit, upper)?.definition ?? libraryTypeDefinition?.(upper);
    if (next?.kind !== "TypeReference") return false;
    current = next;
  }
  return false;
}

/** A library FUNCTION_BLOCK as a GET body sees it through EXTENDS. */
export interface LibraryBaseShape {
  /** Its variables and properties. */
  members: string[];
  methods: string[];
  extends?: string;
  /** The library that declares it, so its own base is resolved there. */
  library?: string;
}

/**
 * Move every accessor body that declares locals into a method of its FB.
 * Mutates `unit`. Returns the errors found; a refused accessor keeps its
 * body and loses its declarations. `libraryBase` gives a library base by
 * upper-cased name, resolved in `fromLibrary` when one is given.
 */
export function lowerAccessorLocals(
  unit: CompilationUnit,
  libraryBase: (
    upper: string,
    fromLibrary?: string,
    fromBlock?: string,
  ) => LibraryBaseShape | undefined = () => undefined,
  libraryTypeDefinition?: (upper: string) => TypeDefinition | undefined,
  parameters = false,
  libraryInterface: (upper: string) => boolean = () => false,
): CompileError[] {
  const errors: CompileError[] = [];
  for (const fb of unit.functionBlocks) {
    let names: InstanceNames | undefined;
    for (const prop of fb.properties) {
      // A GET is a const C++ member: one that changes or calls the instance
      // runs as a method too, as one with locals does.
      if (
        prop.getterVarBlocks === undefined &&
        prop.getter !== undefined &&
        prop.getter.length > 0 &&
        getterChangesInstance(
          unit,
          (names ??= instanceNames(unit, fb, libraryBase)),
          prop,
          libraryTypeDefinition,
          libraryInterface,
        )
      ) {
        prop.getterVarBlocks = [];
      }
      if (prop.getterVarBlocks !== undefined && prop.getter !== undefined) {
        const name = lowerOne(
          fb,
          prop,
          "GET",
          prop.getterVarBlocks,
          prop.getter,
          errors,
          parameters,
        );
        if (name !== undefined) {
          prop.getter = [];
          prop.getterMethod = name;
        }
      }
      if (prop.setterVarBlocks !== undefined && prop.setter !== undefined) {
        const name = lowerOne(
          fb,
          prop,
          "SET",
          prop.setterVarBlocks,
          prop.setter,
          errors,
          parameters,
        );
        if (name !== undefined) {
          prop.setter = [];
          prop.setterMethod = name;
        }
      }
      delete prop.getterVarBlocks;
      delete prop.setterVarBlocks;
    }
  }
  return errors;
}

const STD = new StdFunctionRegistry();

/**
 * Whether `call` binds a member of the instance to an output capture or to a
 * VAR_IN_OUT or INTERFACE input of a FUNCTION of `unit` (named, or positional
 * in declaration order), or passes one to a callee whose parameters are not
 * known here.
 */
function bindsMember(
  unit: CompilationUnit,
  call: FunctionCallExpression,
  isInstance: (root: string) => boolean,
  libraryInterface: (upper: string) => boolean,
  libraryTypeDefinition?: (upper: string) => TypeDefinition | undefined,
): boolean {
  const member = (a: Argument): boolean =>
    a.value.kind === "VariableExpression" &&
    isInstance(a.value.name.toUpperCase());
  if (!call.arguments.some(member)) return false;
  if (call.arguments.some((a) => a.isOutput && member(a))) return true;
  const upper = call.functionName.toUpperCase();
  const fn = declarationNamed(unit.functions, upper);
  if (fn === undefined) {
    // A standard function binds by reference only where it says so; any
    // other callee (a library FUNCTION, an FB, a method) is not known here
    const std = STD.lookup(upper);
    if (std !== undefined) return std.params.some((p) => p.isByRef);
    return (
      STD.resolveConversion(upper) === undefined &&
      STD.resolveTypedTrunc(upper) === undefined
    );
  }
  const referenceTo = (type: TypeReference): boolean => {
    let current = type;
    for (let depth = 0; depth < 16; depth++) {
      const kinds =
        current.referenceChain ??
        (current.referenceKind === undefined || current.referenceKind === "none"
          ? []
          : [current.referenceKind]);
      if (kinds.includes("reference_to")) return true;
      if (kinds.some((k) => k === "pointer_to" || k === "ref_to")) return false;
      if (current.arrayDimensions !== undefined) return false;
      const def =
        typeNamed(unit, current.name.toUpperCase())?.definition ??
        libraryTypeDefinition?.(current.name.toUpperCase());
      if (def?.kind !== "TypeReference") return false;
      current = def;
    }
    return false;
  };
  const params: Array<{ name: string; inOut: boolean }> = [];
  for (const block of fn.varBlocks) {
    if (
      block.blockType !== "VAR_INPUT" &&
      block.blockType !== "VAR_IN_OUT" &&
      block.blockType !== "VAR_OUTPUT"
    ) {
      continue;
    }
    for (const decl of block.declarations) {
      for (const n of decl.names) {
        params.push({
          name: n.toUpperCase(),
          inOut:
            block.blockType === "VAR_IN_OUT" ||
            referenceTo(decl.type) ||
            holdsInterface(
              unit,
              decl.type,
              libraryInterface,
              libraryTypeDefinition,
            ),
        });
      }
    }
  }
  const claimed = new Set(
    call.arguments.flatMap((a) =>
      a.name === undefined ? [] : [a.name.toUpperCase()],
    ),
  );
  const free = params.filter((p) => !claimed.has(p.name));
  let positional = 0;
  return call.arguments.some((a) => {
    const p =
      a.name === undefined
        ? free[positional++]
        : params.find((q) => q.name === a.name!.toUpperCase());
    return p?.inOut === true && member(a);
  });
}

interface InstanceNames {
  /** Variables and PROPERTYs, upper-cased. */
  members: ReadonlySet<string>;
  methods: ReadonlySet<string>;
}

/** The names of a block's members and METHODs, its bases' included. */
function instanceNames(
  unit: CompilationUnit,
  fb: FunctionBlockDeclaration,
  libraryBase: (
    upper: string,
    fromLibrary?: string,
    fromBlock?: string,
  ) => LibraryBaseShape | undefined,
): InstanceNames {
  const members = new Set<string>();
  const methods = new Set<string>();
  const seen = new Set<string>();
  let library: string | undefined;
  let ownerBlock: string | undefined;
  let current: FunctionBlockDeclaration | undefined = fb;
  while (current !== undefined && !seen.has(current.name.toUpperCase())) {
    seen.add(current.name.toUpperCase());
    for (const block of current.varBlocks) {
      for (const decl of block.declarations) {
        for (const n of decl.names) members.add(n.toUpperCase());
      }
    }
    for (const m of current.methods) methods.add(m.name.toUpperCase());
    // Writing another property calls its (non-const) setter.
    for (const p of current.properties) members.add(p.name.toUpperCase());
    let base: string | undefined = current.extends?.toUpperCase();
    library = undefined;
    ownerBlock = undefined;
    current = base === undefined ? undefined : blockNamed(unit, base);
    // A library base, and its own bases
    while (current === undefined && base !== undefined && !seen.has(base)) {
      seen.add(base);
      const shape = libraryBase(base, library, ownerBlock);
      if (shape === undefined) break;
      for (const n of shape.members) members.add(n.toUpperCase());
      for (const n of shape.methods) methods.add(n.toUpperCase());
      library = shape.library;
      ownerBlock = base;
      base = shape.extends?.toUpperCase();
      current = base === undefined ? undefined : blockNamed(unit, base);
    }
  }
  return { members, methods };
}

/**
 * Whether a GET body writes a member of its FB (a base's included), calls a
 * method of it, invokes a member, stores one in a global, or returns an
 * interface: what a const C++ getter cannot do.
 */
function getterChangesInstance(
  unit: CompilationUnit,
  { members, methods }: InstanceNames,
  prop: PropertyDeclaration,
  libraryTypeDefinition?: (upper: string) => TypeDefinition | undefined,
  libraryInterface: (upper: string) => boolean = () => false,
): boolean {
  // An interface in the result refers to an instance: bound in a const getter,
  // the instance would be const (`PJ := inner`, `PJ[1] := inner`).
  if (holdsInterface(unit, prop.type, libraryInterface, libraryTypeDefinition))
    return true;
  const self = prop.name.toUpperCase();
  const rootOf = (name: string): string => name.split(".")[0]!.toUpperCase();
  const isInstance = (root: string): boolean =>
    root === "THIS" || root === "SUPER" || members.has(root);
  let changes = false;
  for (const stmt of prop.getter ?? []) {
    walkAST(stmt, (node) => {
      if (changes) return false;
      if (
        node.kind === "AssignmentStatement" ||
        node.kind === "RefAssignStatement"
      ) {
        const target = (node as AssignmentStatement | RefAssignStatement)
          .target;
        if (target.kind === "VariableExpression") {
          const root = target.name.toUpperCase();
          if (root !== self && isInstance(root)) changes = true;
          // A global INTERFACE takes the address of a member's instance
          const { value } = node as Partial<AssignmentStatement>;
          if (
            root !== self &&
            value?.kind === "VariableExpression" &&
            isInstance(value.name.toUpperCase())
          ) {
            changes = true;
          }
        }
        // A REF_TO result bound to a member holds its address, not a const one
        if (
          node.kind === "RefAssignStatement" &&
          namesRefTo(unit, prop.type, libraryTypeDefinition)
        ) {
          const { source } = node as RefAssignStatement;
          if (
            source.kind === "VariableExpression" &&
            isInstance(source.name.toUpperCase())
          ) {
            changes = true;
          }
        }
      } else if (node.kind === "DeleteStatement") {
        // Frees the instance, or clears a pointer member
        let operand = (node as DeleteStatement).pointer;
        while (operand.kind === "ParenthesizedExpression") {
          operand = operand.expression;
        }
        if (
          operand.kind === "VariableExpression" &&
          isInstance(operand.name.toUpperCase())
        ) {
          changes = true;
        }
      } else if (node.kind === "ForStatement") {
        const control = rootOf((node as ForStatement).controlVariable);
        if (control !== self && isInstance(control)) changes = true;
      } else if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        const root = rootOf(call.functionName);
        if (
          call.instance !== undefined ||
          isInstance(root) ||
          (!call.functionName.includes(".") && methods.has(root)) ||
          bindsMember(
            unit,
            call,
            isInstance,
            libraryInterface,
            libraryTypeDefinition,
          )
        ) {
          changes = true;
        }
      } else if (node.kind === "MethodCallExpression") {
        const call = node as MethodCallExpression;
        const object = call.object;
        if (
          (object.kind === "VariableExpression" &&
            isInstance(object.name.toUpperCase())) ||
          call.arguments.some(
            (a) =>
              a.value.kind === "VariableExpression" &&
              isInstance(a.value.name.toUpperCase()),
          )
        ) {
          changes = true;
        }
      } else if (node.kind === "RefExpression") {
        const operand = (node as RefExpression).operand;
        if (
          operand.kind === "VariableExpression" &&
          isInstance(operand.name.toUpperCase())
        ) {
          changes = true;
        }
      }
      return undefined;
    });
    if (changes) return true;
  }
  return changes;
}
