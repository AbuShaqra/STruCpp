// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A bare name that is both a variable of the POU and a value of one of this
 * compile's enumerations. In a statement it names the variable; in an initial
 * value it names the enumerator. `TE#E2` and `TE.E2` are never bare.
 */

import type {
  Argument,
  ArrayLiteralExpression,
  AssignmentStatement,
  CompilationUnit,
  Expression,
  FunctionCallExpression,
  RefAssignStatement,
  RefExpression,
  Statement,
  StructInitializerExpression,
  TypeDeclaration,
  TypeDefinition,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";

/** SEL/MUX skip their selector; MAX/MIN/LIMIT pass every operand through. */
const ENUM_PASSING_CALLS: ReadonlyMap<string, number> = new Map([
  ["SEL", 1],
  ["MUX", 1],
  ["MAX", 0],
  ["MIN", 0],
  ["LIMIT", 0],
]);

/**
 * The bare names of initial values (declarations and TYPE defaults) at a
 * position whose expected type is an enumeration (or alias) with that value:
 * the whole value, an element of an ARRAY OF it, a STRUCT field of it, an
 * operand of SEL/MUX/MAX/MIN/LIMIT giving it. Each names the enumerator,
 * whatever variable shares the name. Types of this compile only.
 */
export function enumeratorInitialNames(
  ast: CompilationUnit,
): Set<VariableExpression> {
  const found = new Set<VariableExpression>();
  const byName = new Map<string, TypeDeclaration>();
  for (const td of ast.types) byName.set(td.name.toUpperCase(), td);

  /** The definition `type` names through aliases, or an inline ARRAY's element. */
  const shapeOf = (
    type: TypeReference,
  ):
    | { members: Set<string> }
    | { element: TypeReference }
    | { fields: VarDeclaration[] }
    | undefined => {
    let current: TypeReference | undefined = type;
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      if ((current.referenceKind ?? "none") !== "none") return undefined;
      if (current.arrayDimensions !== undefined) {
        return current.elementTypeName === undefined
          ? undefined
          : {
              element: {
                kind: "TypeReference",
                name: current.elementTypeName,
                isReference: false,
                referenceKind: "none",
                sourceSpan: current.sourceSpan,
              },
            };
      }
      const def: TypeDefinition | undefined = byName.get(
        current.name.toUpperCase(),
      )?.definition;
      switch (def?.kind) {
        case "EnumDefinition":
          return {
            members: new Set(def.members.map((m) => m.name.toUpperCase())),
          };
        case "ArrayDefinition":
          return { element: def.elementType };
        case "StructDefinition":
          return { fields: def.fields };
        case "TypeReference":
          current = def;
          break;
        default:
          return undefined;
      }
    }
    return undefined;
  };

  const mark = (value: Expression, type: TypeReference): void => {
    while (value.kind === "ParenthesizedExpression") value = value.expression;
    const shape = shapeOf(type);
    if (shape === undefined) return;
    if ("members" in shape) {
      if (value.kind === "VariableExpression") {
        const v = value;
        if (
          v.typedLiteral !== true &&
          !v.isDereference &&
          v.fieldAccess.length === 0 &&
          v.subscripts.length === 0 &&
          (v.accessChain?.length ?? 0) === 0 &&
          shape.members.has(v.name.toUpperCase())
        ) {
          found.add(v);
        }
      } else if (value.kind === "FunctionCallExpression") {
        const skip = ENUM_PASSING_CALLS.get(value.functionName.toUpperCase());
        if (skip === undefined) return;
        value.arguments.forEach((arg, i) => {
          if (arg.isOutput) return;
          const named = arg.name?.toUpperCase();
          if (named !== undefined ? named === "G" || named === "K" : i < skip) {
            return;
          }
          mark(arg.value, type);
        });
      }
    } else if ("element" in shape) {
      if (value.kind !== "ArrayLiteralExpression") return;
      const list: ArrayLiteralExpression = value;
      for (const el of list.elements) mark(el, shape.element);
      if (list.fillRest !== undefined) mark(list.fillRest, shape.element);
    } else if (value.kind === "StructInitializerExpression") {
      const init: StructInitializerExpression = value;
      for (const el of init.elements) {
        const upper = el.name.toUpperCase();
        const field = shape.fields.find((f) =>
          f.names.some((n) => n.toUpperCase() === upper),
        );
        if (field !== undefined) mark(el.value, field.type);
      }
    }
  };

  walkAST(ast, (node) => {
    if (node.kind === "VarDeclaration") {
      const decl = node as VarDeclaration;
      if (decl.initialValue !== undefined) mark(decl.initialValue, decl.type);
    } else if (node.kind === "TypeDeclaration") {
      const td = node as TypeDeclaration;
      if (td.defaultValue !== undefined) {
        mark(td.defaultValue, {
          kind: "TypeReference",
          name: td.name,
          isReference: false,
          referenceKind: "none",
          sourceSpan: td.sourceSpan,
        });
      }
    }
  });
  return found;
}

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
   * of that enumeration or the name at a position expecting that enumeration
   * ({@link enumeratorInitialNames}). Elsewhere (a statement, or a variable of
   * another type in any other position) the variable.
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
  const enumerators = enumeratorInitialNames(ast);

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
          visit(decl.initialValue, vars, true);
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
                  enumerators.has(v)),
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
