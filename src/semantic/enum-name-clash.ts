// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A bare name that is both a variable of the POU and a value of one of this
 * compile's enumerations. In a statement it names the variable; in an initial
 * value it names the enumerator. `TE#E2` and `TE.E2` are never bare.
 */

import type {
  Argument,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  FunctionCallExpression,
  RefAssignStatement,
  RefExpression,
  Statement,
  TypeDefinition,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";

/** A name (upper-cased by the lexer) and the span its spelling is found in. */
export interface SpelledName {
  name: string;
  span: SourceSpan;
}

/** One bare name that has both meanings. */
export interface EnumNameClash {
  /** The name as written. */
  name: SpelledName;
  /** The variable, its enumeration and its value, where each is declared. */
  variable: SpelledName;
  enumType: SpelledName;
  member: SpelledName;
  /**
   * True where it means the enumerator: an initial value, with the variable
   * of that enumeration or the name the whole initial value of a variable of
   * that enumeration. Elsewhere (a statement, or a variable of another type
   * inside a larger initial value) the variable.
   */
  initialValue: boolean;
  span: SourceSpan;
}

/**
 * Every bare value read in `ast` whose name is a variable of its POU and a
 * value of exactly one non-inline enumeration TYPE of the sources. Assignment
 * and output targets and ADR/REF operands name only the variable and are skipped.
 */
export function enumNameClashes(ast: CompilationUnit): EnumNameClash[] {
  const members = new Map<
    string,
    { type: SpelledName; member: SpelledName } | null
  >();
  for (const td of ast.types) {
    if (td.definition.kind !== "EnumDefinition" || td.inline !== undefined) {
      continue;
    }
    for (const m of td.definition.members) {
      const key = m.name.toUpperCase();
      // A value of two enumerations is resolved by its target, not here
      members.set(
        key,
        members.has(key)
          ? null
          : {
              type: { name: td.name, span: td.sourceSpan },
              member: { name: m.name, span: m.sourceSpan },
            },
      );
    }
  }
  const hits: EnumNameClash[] = [];
  if (members.size === 0) return hits;

  /** The enumeration a TYPE names, through aliases; undefined for anything else. */
  const enumOf = (type: TypeReference): string | undefined => {
    let current: TypeReference | undefined = type;
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      if (
        (current.referenceKind ?? "none") !== "none" ||
        current.arrayDimensions !== undefined
      ) {
        return undefined;
      }
      const upper: string = current.name.toUpperCase();
      const def: TypeDefinition | undefined = ast.types.find(
        (t) => t.name.toUpperCase() === upper,
      )?.definition;
      if (def?.kind === "EnumDefinition") return upper;
      current = def?.kind === "TypeReference" ? def : undefined;
    }
    return undefined;
  };

  type Variable = SpelledName & { enumType: string | undefined };
  const variablesOf = (blocks: VarBlock[]): Map<string, Variable> => {
    const vars = new Map<string, Variable>();
    for (const block of blocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          vars.set(name.toUpperCase(), {
            name,
            span: decl.sourceSpan,
            enumType: enumOf(decl.type),
          });
        }
      }
    }
    return vars;
  };

  const scan = (
    vars: Map<string, Variable>,
    own: VarBlock[],
    bodies: Array<Statement[] | undefined>,
  ): void => {
    for (const block of own) {
      for (const decl of block.declarations) {
        if (decl.initialValue !== undefined) {
          visit(decl.initialValue, vars, true, enumOf(decl.type));
        }
      }
    }
    for (const body of bodies) {
      for (const stmt of body ?? []) visit(stmt, vars, false);
    }
  };

  const visit = (
    root: Expression | Statement,
    vars: Map<string, Variable>,
    initialValue: boolean,
    expectedEnum?: string,
  ): void => {
    const variableOnly = new Set<Expression>();
    walkAST(root, (node) => {
      switch (node.kind) {
        case "AssignmentStatement":
          variableOnly.add((node as AssignmentStatement).target);
          break;
        case "RefAssignStatement":
          variableOnly.add((node as RefAssignStatement).target);
          variableOnly.add((node as RefAssignStatement).source);
          break;
        case "RefExpression":
          variableOnly.add((node as RefExpression).operand);
          break;
        case "Argument":
          if ((node as Argument).isOutput) {
            variableOnly.add((node as Argument).value);
          }
          break;
        case "FunctionCallExpression": {
          const call = node as FunctionCallExpression;
          const callee = call.functionName.toUpperCase();
          if (callee === "ADR" || callee === "REF") {
            for (const arg of call.arguments) variableOnly.add(arg.value);
          }
          break;
        }
        case "VariableExpression": {
          const v = node as VariableExpression;
          if (
            variableOnly.has(v) ||
            v.typedLiteral === true ||
            v.isDereference ||
            v.fieldAccess.length > 0 ||
            v.subscripts.length > 0 ||
            (v.accessChain?.length ?? 0) > 0
          ) {
            break;
          }
          const key = v.name.toUpperCase();
          const variable = vars.get(key);
          const member = members.get(key);
          if (variable !== undefined && member) {
            hits.push({
              name: { name: v.name, span: v.sourceSpan },
              variable,
              enumType: member.type,
              member: member.member,
              initialValue:
                initialValue &&
                (variable.enumType === member.type.name.toUpperCase() ||
                  (v === root &&
                    expectedEnum === member.type.name.toUpperCase())),
              span: v.sourceSpan,
            });
          }
          break;
        }
      }
    });
  };

  const pouWithMethods = (pou: {
    varBlocks: VarBlock[];
    body: Statement[];
    methods: Array<{ varBlocks: VarBlock[]; body: Statement[] }>;
    actions: Array<{ body: Statement[] }>;
  }): void => {
    const vars = variablesOf(pou.varBlocks);
    scan(vars, pou.varBlocks, [pou.body, ...pou.actions.map((a) => a.body)]);
    for (const method of pou.methods) {
      scan(
        variablesOf([...pou.varBlocks, ...method.varBlocks]),
        method.varBlocks,
        [method.body],
      );
    }
  };

  for (const prog of ast.programs) pouWithMethods(prog);
  for (const fb of ast.functionBlocks) {
    pouWithMethods(fb);
    for (const prop of fb.properties) {
      for (const [blocks, body] of [
        [prop.getterVarBlocks ?? [], prop.getter],
        [prop.setterVarBlocks ?? [], prop.setter],
      ] as const) {
        scan(variablesOf([...fb.varBlocks, ...blocks]), blocks, [body]);
      }
    }
  }
  for (const func of ast.functions) {
    scan(variablesOf(func.varBlocks), func.varBlocks, [func.body]);
  }
  for (const action of ast.actions) {
    const owner = action.owner?.toUpperCase();
    const pou =
      ast.programs.find((p) => p.name.toUpperCase() === owner) ??
      ast.functionBlocks.find((f) => f.name.toUpperCase() === owner);
    if (pou !== undefined) {
      scan(variablesOf(pou.varBlocks), [], [action.body]);
    }
  }
  return hits;
}
