// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What the interface a FUNCTION, METHOD or PROPERTY gives may refer to: the instance
 * given to one of its interface inputs, or its own instance or a member of it.
 * A caller that gives an instance returned by value, which ends with the call,
 * is left with an interface that reaches nothing.
 */
import { walkAST } from "../ast-utils.js";
import { declarationNamed } from "../frontend/declaration-index.js";
import type {
  Argument,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  MethodDeclaration,
  Statement,
  TypeReference,
  VarBlock,
} from "../frontend/ast.js";

/** Stands for the instance a METHOD runs on, among the names of its inputs. */
export const OWN_INSTANCE = "THIS";

/** The types and library FUNCTIONs {@link markReturnedInstances} asks about. */
export interface ReturnedInstanceLookup {
  isInterface: (type: TypeReference) => boolean;
  isBlock: (type: TypeReference) => boolean;
  /** A library FUNCTION's result type and its parameters' names, in declaration order. */
  libraryFunction: (
    name: string,
  ) => { result: TypeReference | undefined; parameters: string[] } | undefined;
  implementsInterface: (block: string, itf: string) => boolean;
}

/** A FUNCTION, a METHOD or the GET of a PROPERTY. */
interface Pou {
  kind: "FunctionDeclaration" | "MethodDeclaration";
  name: string;
  returnType?: TypeReference;
  varBlocks: VarBlock[];
  body: Statement[];
}

const PARAMETER_BLOCKS = new Set(["VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT"]);

function inner(e: Expression): Expression {
  let value = e;
  while (value.kind === "ParenthesizedExpression") value = value.expression;
  return value;
}

function parameterNames(blocks: readonly VarBlock[]): string[] {
  return blocks
    .filter((b) => PARAMETER_BLOCKS.has(b.blockType))
    .flatMap((b) => b.declarations.flatMap((d) => d.names));
}

/** The arguments bound to the parameters `names`, by name or by position. */
function argumentsOf(
  args: readonly Argument[],
  parameters: readonly string[],
  names: readonly string[],
): Expression[] {
  const given = args.filter((a) => !/^ENO?$/i.test(a.name ?? ""));
  const named = new Set(given.map((a) => a.name?.toUpperCase()));
  const free = parameters.filter((p) => !named.has(p.toUpperCase()));
  let next = 0;
  return given.flatMap((a) => {
    const name = (a.name ?? free[next++])?.toUpperCase();
    return name !== undefined && names.includes(name) ? [a.value] : [];
  });
}

/** Records `resultRefersTo` on the result type of each FUNCTION, METHOD and PROPERTY that gives an interface. */
export function markReturnedInstances(
  ast: CompilationUnit,
  lookup: ReturnedInstanceLookup,
): void {
  const pous: Array<{
    pou: Pou;
    methods: readonly MethodDeclaration[];
    members: ReadonlySet<string>;
  }> = ast.functions.map((pou) => ({ pou, methods: [], members: new Set() }));
  for (const fb of ast.functionBlocks) {
    const chain: FunctionBlockDeclaration[] = [];
    for (
      let current: FunctionBlockDeclaration | undefined = fb;
      current !== undefined && !chain.includes(current);
      current = declarationNamed(
        ast.functionBlocks,
        current.extends?.toUpperCase(),
      )
    ) {
      chain.push(current);
    }
    const members = new Set(
      chain
        .flatMap((b) => b.varBlocks)
        .filter((b) => !["VAR_IN_OUT", "VAR_EXTERNAL"].includes(b.blockType))
        .filter((b) => b.isStatic !== true)
        .flatMap((b) => b.declarations)
        .filter((d) => lookup.isBlock(d.type))
        .flatMap((d) => d.names.map((n) => n.toUpperCase())),
    );
    const methods = chain.flatMap((b) => b.methods);
    for (const pou of fb.methods) pous.push({ pou, methods, members });
    for (const { name, type, getter, getterMethod } of fb.properties) {
      if (getter === undefined) continue;
      // The METHOD that holds the body of a GET
      const holder = declarationNamed(fb.methods, getterMethod?.toUpperCase());
      const pou: Pou = {
        kind: "MethodDeclaration",
        name,
        returnType: type,
        varBlocks: holder?.varBlocks ?? [],
        body: holder?.body ?? getter,
      };
      pous.push({ pou, methods, members });
    }
  }
  const returning = pous.filter(
    ({ pou }) =>
      pou.returnType !== undefined && lookup.isInterface(pou.returnType),
  );
  for (const { pou } of returning) delete pou.returnType!.resultRefersTo;
  // A result may pass through a FUNCTION further down: until nothing changes
  for (let changed = true; changed; ) {
    changed = false;
    for (const { pou, methods, members } of returning) {
      const names = referredBy(pou, methods, members, ast, lookup);
      const type = pou.returnType!;
      if (names.length > (type.resultRefersTo?.length ?? 0)) {
        type.resultRefersTo = names;
        changed = true;
      }
    }
  }
  // Called through an INTERFACE: what the METHOD of any block that implements it returns
  for (const itf of ast.interfaces) {
    if (itf.library !== undefined) continue;
    for (const { name, returnType } of itf.methods) {
      if (returnType === undefined || !lookup.isInterface(returnType)) continue;
      const names = new Set<string>();
      for (const fb of ast.functionBlocks) {
        const refersTo = declarationNamed(fb.methods, name.toUpperCase())
          ?.returnType?.resultRefersTo;
        if (refersTo && lookup.implementsInterface(fb.name, itf.name)) {
          refersTo.forEach((n) => names.add(n));
        }
      }
      if (names.size > 0) returnType.resultRefersTo = [...names].sort();
      else delete returnType.resultRefersTo;
    }
  }
}

function referredBy(
  pou: Pou,
  methods: readonly MethodDeclaration[],
  members: ReadonlySet<string>,
  ast: CompilationUnit,
  lookup: ReturnedInstanceLookup,
): string[] {
  /** What each interface variable of the POU, and its result, may refer to. */
  const held = new Map<string, Set<string>>();
  const declared = new Set<string>();
  const result = pou.name.toUpperCase();
  held.set(result, new Set());
  const stores: Array<{ target: string; value: Expression }> = [];
  for (const block of pou.varBlocks) {
    const input = block.blockType === "VAR_INPUT";
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        const upper = name.toUpperCase();
        declared.add(upper);
        if (block.isStatic === true || !lookup.isInterface(decl.type)) continue;
        if (input) held.set(upper, new Set([upper]));
        else if (block.blockType === "VAR" || block.blockType === "VAR_TEMP") {
          held.set(upper, new Set());
          if (decl.initialValue !== undefined) {
            stores.push({ target: upper, value: decl.initialValue });
          }
        }
      }
    }
  }
  for (const statement of pou.body) {
    walkAST(statement, (node) => {
      if (node.kind !== "AssignmentStatement") return;
      const { target, value } = node as AssignmentStatement;
      const name = plainName(target);
      if (name !== undefined && held.has(name)) {
        stores.push({ target: name, value });
      }
    });
  }

  const sources = (e: Expression): string[] => {
    const value = inner(e);
    if (value.kind === "VariableExpression") {
      const upper = value.name.toUpperCase();
      if (
        upper === OWN_INSTANCE &&
        !declared.has(upper) &&
        value.fieldAccess.length === 0
      ) {
        return pou.kind === "MethodDeclaration" ? [OWN_INSTANCE] : [];
      }
      const name = plainName(value);
      if (name === undefined) return [];
      if (held.has(name)) return [...held.get(name)!];
      return !declared.has(name) && members.has(name) ? [OWN_INSTANCE] : [];
    }
    if (value.kind !== "FunctionCallExpression" || value.instance) return [];
    const called = value.functionName.toUpperCase();
    if (called === "SEL" || called === "MUX") {
      return value.arguments.flatMap((a) => sources(a.value));
    }
    const method = declarationNamed(
      methods,
      called.startsWith("THIS.") ? called.slice(5) : called,
    );
    const callee = method ?? declarationNamed(ast.functions, called);
    const library =
      callee === undefined ? lookup.libraryFunction(called) : undefined;
    const names = (callee?.returnType ?? library?.result)?.resultRefersTo ?? [];
    if (names.length === 0) return [];
    const parameters =
      library?.parameters ?? parameterNames(callee?.varBlocks ?? []);
    return [
      ...(names.includes(OWN_INSTANCE) ? [OWN_INSTANCE] : []),
      ...argumentsOf(value.arguments, parameters, names).flatMap(sources),
    ];
  };

  for (let changed = true; changed; ) {
    changed = false;
    for (const { target, value } of stores) {
      const names = held.get(target)!;
      for (const source of sources(value)) {
        if (names.has(source)) continue;
        names.add(source);
        changed = true;
      }
    }
  }
  return [...held.get(result)!].sort();
}

/** The upper-case name of a variable written alone. */
function plainName(e: Expression): string | undefined {
  return e.kind === "VariableExpression" &&
    e.subscripts.length === 0 &&
    e.fieldAccess.length === 0 &&
    !e.isDereference &&
    (e.accessChain?.length ?? 0) === 0
    ? e.name.toUpperCase()
    : undefined;
}
