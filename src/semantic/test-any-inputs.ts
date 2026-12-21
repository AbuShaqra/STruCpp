// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A `--test` file's ANY / ANY_<type> inputs (any-inputs.ts): each argument
 * bound to one, at a call of a FUNCTION, FUNCTION_BLOCK or METHOD or at a
 * store into an FB input, is wrapped as a POU's is by the callback (the type
 * checker classifies it). The callee is resolved through the symbol tables
 * and source INTERFACEs; type aliases are followed to the block, STRUCT or
 * element they name.
 */

import type {
  Argument,
  ASTNode,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  FunctionCallExpression,
  MethodCallExpression,
  MethodDeclaration,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import type { CompileError } from "../types.js";
import type {
  AnySymbol,
  FunctionBlockSymbol,
  ProgramSymbol,
  Scope,
  SymbolTables,
} from "./symbol-table.js";
import { walkAST } from "../ast-utils.js";
import { ANY_TYPE_NAME } from "./any-inputs.js";

/** One input of a callee (or a member): its name, generic ANY or explicit descriptor. */
interface Input {
  name: string;
  generic: boolean;
  /** The generic type name when `generic` (ANY / ANY_<type>). */
  constraint?: string;
  /** The declared type, for an explicit descriptor input (direct, no reference or array). */
  typeName: string;
  direct: boolean;
}

/** Wraps a test file's value for a generic input; returns the wrapped value and errors. */
export type TestAnyWrapper = (
  value: Expression,
  constraint: string,
  input: string,
  callee: string,
) => { value: Expression; errors: CompileError[] };

/** `name` typed `type`, generic when lowered from ANY / ANY_<type>. */
function inputOf(name: string, type: TypeReference): Input {
  return {
    name,
    generic: type.anyConstraint !== undefined,
    ...(type.anyConstraint !== undefined
      ? { constraint: type.anyConstraint }
      : {}),
    typeName: type.name,
    direct:
      type.anyConstraint === undefined &&
      (type.referenceKind ?? "none") === "none" &&
      type.arrayDimensions === undefined,
  };
}

/** The refusal of a plain value given to the explicit descriptor input `input` in a test file. */
export function testDescriptorInputMessage(input: string): string {
  return `Passing a value to the input '${input}' of type __SYSTEM.AnyType is not supported in a test file yet`;
}

/** The refusal of a value given to the generic input `input` in a test file. */
export function testAnyInputMessage(input: string): string {
  return `Passing a value to the generic (ANY) input '${input}' is not supported in a test file yet`;
}

/**
 * The VAR_INPUT and VAR_IN_OUT of `blocks`, and the VAR_OUTPUT with
 * `outputs` (a FUNCTION's or METHOD's positional call counts them, an FB
 * instance's does not), in call order.
 */
function parametersOf(blocks: readonly VarBlock[], outputs: boolean): Input[] {
  return blocks
    .filter(
      (b) =>
        b.blockType === "VAR_INPUT" ||
        (outputs && b.blockType === "VAR_OUTPUT") ||
        b.blockType === "VAR_IN_OUT",
    )
    .flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => inputOf(n, d.type))),
    );
}

/**
 * The refusals of a test file's arguments and stores bound to an ANY input.
 * `roots` are its statements; `scope` holds the test's and the sources' names.
 */
export function testAnyInputErrors(
  roots: readonly ASTNode[],
  scope: Scope,
  ast: CompilationUnit | undefined,
  wrap?: TestAnyWrapper,
  tables?: SymbolTables,
): CompileError[] {
  const errors: CompileError[] = [];
  const upper = (s: string): string => s.toUpperCase();
  const symbolOf = (name: string): AnySymbol | undefined => scope.lookup(name);
  // A POU or type name, which a test variable of the same name (`h : H`) hides
  let global = scope;
  while (global.parent !== undefined) global = global.parent;
  const pouOf = (name: string): AnySymbol | undefined =>
    global.lookupTypeLike(name);

  // `typeName` with its aliases followed (`TYPE FAL : FBA;`), an ARRAY
  // type's to its element
  const resolveType = (typeName: string): string => {
    let t = typeName;
    for (let d = 0; d < 32; d++) {
      const sym = pouOf(t);
      const definition =
        sym?.kind === "type"
          ? (sym.declaration as TypeDeclaration | undefined)?.definition
          : undefined;
      if (definition?.kind === "ArrayDefinition") {
        t = definition.elementType.name;
      } else if (
        definition?.kind === "TypeReference" &&
        (definition.referenceKind ?? "none") === "none"
      ) {
        t = definition.elementTypeName ?? definition.name;
      } else {
        break;
      }
    }
    return t;
  };

  // A block's own and inherited members, and its methods
  const blockOf = (
    typeName: string,
  ): FunctionBlockSymbol | ProgramSymbol | undefined => {
    const sym = pouOf(resolveType(typeName));
    return sym?.kind === "functionBlock" || sym?.kind === "program"
      ? sym
      : undefined;
  };
  /** The base of a block, resolved in the library its archive records. */
  const baseBlockOf = (
    sym: FunctionBlockSymbol,
  ): FunctionBlockSymbol | undefined => {
    if (tables !== undefined) return tables.lookupFunctionBlockBase(sym);
    const base = sym.declaration.extends;
    if (base === undefined) return undefined;
    const hit = pouOf(base);
    return hit?.kind === "functionBlock" ? hit : undefined;
  };
  // A member's name and declared type, of a block or a STRUCT
  const memberOf = (
    typeName: string,
    member: string,
  ): { name: string; type: TypeReference } | undefined => {
    const struct = pouOf(resolveType(typeName));
    const definition =
      struct?.kind === "type"
        ? (struct.declaration as TypeDeclaration | undefined)?.definition
        : undefined;
    if (definition?.kind === "StructDefinition") {
      for (const dc of definition.fields) {
        const name = dc.names.find((n) => upper(n) === upper(member));
        if (name !== undefined) return { name, type: dc.type };
      }
      return undefined;
    }
    let sym = blockOf(typeName);
    for (let d = 0; sym !== undefined && d < 32; d++) {
      const vars =
        sym.kind === "functionBlock"
          ? [...sym.inputs, ...sym.outputs, ...sym.inouts, ...sym.locals]
          : sym.variables;
      const hit = vars.find((v) => upper(v.name) === upper(member));
      if (hit?.declaration !== undefined) {
        return { name: hit.name, type: hit.declaration.type };
      }
      for (const dc of sym.declaration.varBlocks.flatMap(
        (b) => b.declarations,
      )) {
        const name = dc.names.find((n) => upper(n) === upper(member));
        if (name !== undefined) return { name, type: dc.type };
      }
      sym = sym.kind === "functionBlock" ? baseBlockOf(sym) : undefined;
    }
    return undefined;
  };
  const methodOf = (
    typeName: string,
    method: string,
  ): MethodDeclaration | undefined => {
    const resolved = resolveType(typeName);
    const matchesIface = (
      i: { name: string; aliases?: string[] },
      name: string,
    ): boolean =>
      upper(i.name) === upper(name) ||
      i.aliases?.some((alias) => upper(alias) === upper(name)) === true;
    const itf = ast?.interfaces.find((i) => matchesIface(i, resolved));
    if (itf !== undefined) {
      // Its own METHODs, then those of the INTERFACEs it extends
      const queue = [itf];
      for (let k = 0; k < queue.length && k < 64; k++) {
        const hit = queue[k]!.methods.find(
          (m) => upper(m.name) === upper(method),
        );
        if (hit !== undefined) return hit;
        for (const base of queue[k]!.extends ?? []) {
          const next = ast?.interfaces.find((i) => matchesIface(i, base));
          if (next !== undefined && !queue.includes(next)) queue.push(next);
        }
      }
      return undefined;
    }
    let sym = blockOf(typeName);
    for (let d = 0; sym !== undefined && d < 32; d++) {
      const methods =
        sym.kind === "functionBlock"
          ? [...sym.declaration.methods, ...(sym.libraryMethods?.() ?? [])]
          : sym.declaration.methods;
      const hit = methods.find((m) => upper(m.name) === upper(method));
      if (hit !== undefined) return hit;
      sym = sym.kind === "functionBlock" ? baseBlockOf(sym) : undefined;
    }
    return undefined;
  };
  // The inputs of an FB type, its inherited ones first
  const blockInputs = (typeName: string): Input[] | undefined => {
    const chain: FunctionBlockSymbol[] = [];
    const first = pouOf(resolveType(typeName));
    let sym: FunctionBlockSymbol | undefined =
      first?.kind === "functionBlock" ? first : undefined;
    for (let d = 0; sym !== undefined && d < 32; d++) {
      chain.unshift(sym);
      sym = baseBlockOf(sym);
    }
    if (chain.length === 0) return undefined;
    return chain.flatMap((block) => {
      const own = parametersOf(block.declaration.varBlocks, false);
      return own.length > 0
        ? own
        : [...block.inputs, ...block.inouts].flatMap((v) =>
            v.declaration !== undefined
              ? [inputOf(v.name, v.declaration.type)]
              : [],
          );
    });
  };
  // The type a path of names reaches (`m.f`), an element's for an ARRAY
  const typeOf = (path: readonly string[]): string | undefined => {
    const first = symbolOf(path[0]!);
    let type: TypeReference | undefined =
      first?.kind === "variable" ? first.declaration?.type : undefined;
    let name =
      type === undefined
        ? first?.kind === "program"
          ? first.name
          : undefined
        : (type.elementTypeName ?? type.name);
    for (const step of path.slice(1)) {
      if (name === undefined) return undefined;
      type = memberOf(name, step)?.type;
      name =
        type === undefined ? undefined : (type.elementTypeName ?? type.name);
    }
    return name;
  };
  // The inputs a call of `path` (`F`, `fb`, `m.f`, `fb.M`, `m.f.M`) binds
  const calleeInputs = (path: readonly string[]): Input[] | undefined => {
    if (path.length === 1) {
      const sym = symbolOf(path[0]!);
      if (sym?.kind === "function") {
        const own = parametersOf(sym.declaration?.varBlocks ?? [], true);
        if (own.length > 0) return own;
        return sym.parameters.flatMap((p) =>
          p.declaration !== undefined
            ? [inputOf(p.name, p.declaration.type)]
            : [],
        );
      }
    }
    const owner = path.length > 1 ? typeOf(path.slice(0, -1)) : undefined;
    const method =
      owner !== undefined ? methodOf(owner, path[path.length - 1]!) : undefined;
    if (method !== undefined) return parametersOf(method.varBlocks, true);
    const instance = typeOf(path);
    return instance !== undefined ? blockInputs(instance) : undefined;
  };
  const refuse = (input: string, at: ASTNode): void => {
    const { startLine, startCol, file } = at.sourceSpan;
    errors.push({
      message: testAnyInputMessage(input),
      line: startLine,
      column: startCol,
      severity: "error",
      ...(file !== undefined ? { file } : {}),
    });
  };
  const isDescriptorInput = (input: Input): boolean =>
    input.direct && upper(resolveType(input.typeName)) === ANY_TYPE_NAME;
  const checkArguments = (
    args: readonly Argument[],
    inputs: readonly Input[] | undefined,
    argumentsOwner: string,
  ): void => {
    if (
      inputs === undefined ||
      !inputs.some((i) => i.generic || isDescriptorInput(i))
    ) {
      return;
    }
    const claimed = new Set(
      args.flatMap((a) => {
        if (a.name === undefined) return [];
        const name = a.name.toUpperCase();
        return name === "EN" || name === "ENO" ? [] : [name];
      }),
    );
    const free = inputs.filter((i) => !claimed.has(upper(i.name)));
    let position = 0;
    for (const arg of args) {
      const argName = arg.name?.toUpperCase();
      if (argName === "EN" || argName === "ENO") continue;
      const input =
        argName !== undefined
          ? inputs.find((i) => upper(i.name) === argName)
          : free[position];
      if (argName === undefined) position++;
      if (arg.isOutput || input === undefined) continue;
      if (input.generic) {
        if (wrap === undefined || input.constraint === undefined) {
          refuse(input.name, arg.value);
          continue;
        }
        const wrapped = wrap(
          arg.value,
          input.constraint,
          input.name,
          argumentsOwner,
        );
        errors.push(...wrapped.errors);
        if (wrapped.errors.length === 0) arg.value = wrapped.value;
        continue;
      }
      if (isDescriptorInput(input)) {
        const v = arg.value;
        const path = v.kind === "VariableExpression" ? pathOf(v) : undefined;
        const type = path !== undefined ? typeOf(path) : undefined;
        if (type !== undefined && upper(resolveType(type)) === ANY_TYPE_NAME) {
          continue;
        }
        const { startLine, startCol, file } = v.sourceSpan;
        errors.push({
          message: testDescriptorInputMessage(input.name),
          line: startLine,
          column: startCol,
          severity: "error",
          ...(file !== undefined ? { file } : {}),
        });
      }
    }
  };
  const pathOf = (v: VariableExpression): string[] => [
    v.name,
    ...v.fieldAccess,
  ];

  for (const root of roots) {
    walkAST(root, (node: ASTNode) => {
      if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        // `s.fbs[1](...)`: the instance's path is in `instance`
        const path =
          call.instance?.kind === "VariableExpression"
            ? pathOf(call.instance)
            : call.functionName.split(".");
        checkArguments(call.arguments, calleeInputs(path), path.join("."));
      } else if (node.kind === "MethodCallExpression") {
        const call = node as MethodCallExpression;
        if (call.object.kind !== "VariableExpression") return;
        const methodPath = [...pathOf(call.object), call.methodName];
        checkArguments(
          call.arguments,
          calleeInputs(methodPath),
          methodPath.join("."),
        );
      } else if (node.kind === "AssignmentStatement") {
        const target = (node as AssignmentStatement).target;
        if (target.kind !== "VariableExpression") return;
        const path = pathOf(target);
        if (path.length < 2) return;
        const owner = typeOf(path.slice(0, -1));
        const member =
          owner !== undefined
            ? memberOf(owner, path[path.length - 1]!)
            : undefined;
        if (member?.type.anyConstraint !== undefined) {
          const constraint = member.type.anyConstraint;
          if (wrap === undefined) {
            refuse(member.name, target);
          } else {
            const wrapped = wrap(
              (node as AssignmentStatement).value,
              constraint,
              member.name,
              path.slice(0, -1).join("."),
            );
            errors.push(...wrapped.errors);
            if (wrapped.errors.length === 0) {
              (node as AssignmentStatement).value = wrapped.value;
            }
          }
        }
      }
    });
  }
  return errors;
}
