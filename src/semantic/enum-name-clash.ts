// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A bare name that is both a variable of the POU (own, inherited or
 * VAR_EXTERNAL) or of a CONFIGURATION and a value of one or more of the
 * enumerations in scope (this compile's or a library's). In a statement it
 * names the variable; in an initial value the enumerator, when the variable
 * is of that enumeration. `TE#E2` and `TE.E2` are never bare.
 */

import type {
  Argument,
  AssignmentStatement,
  CaseLabel,
  CompilationUnit,
  Expression,
  FunctionCallExpression,
  RefAssignStatement,
  RefExpression,
  Statement,
  TypeDefinition,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";

/**
 * A name (upper-cased by the lexer) and the span its spelling is found in;
 * no span for a library's declaration, whose spelling is the name.
 */
export interface SpelledName {
  name: string;
  span?: SourceSpan | undefined;
}

/** An enumeration value: its enumeration and itself, where each is declared. */
export interface Enumerator {
  enumType: SpelledName;
  member: SpelledName;
}

/** One bare name that has both meanings. */
export interface EnumNameClash {
  /** The name as written, and the expression that writes it. */
  name: SpelledName;
  expression: VariableExpression;
  /** The variable, where it is declared. */
  variable: SpelledName;
  /**
   * The enumerators of that name: the one it means where `initialValue`,
   * else every enumeration in scope that has one.
   */
  enumerators: Enumerator[];
  /**
   * True where it means the enumerator: an initial value, with the variable
   * of that enumeration. Elsewhere (a statement, or a variable of another type) the variable.
   */
  initialValue: boolean;
  /** A CASE label: what it means is settled by the selector's type. */
  caseLabel: boolean;
  span: SourceSpan;
}

/** What the compile's libraries declare, for names the sources do not. */
export interface LibraryNames {
  /** The library enumeration a bare value `upper` is of and its spelling, if it is one. */
  valueOwner(upper: string): { enumType: string; member: string } | undefined;
  /** The name of the library enumeration TYPE `upper`, if it is one. */
  enumNamed(upper: string): string | undefined;
  /** The member declarations and base of library FUNCTION_BLOCK `upper`. */
  functionBlock(
    upper: string,
  ): { declarations: VarDeclaration[]; extends?: string } | undefined;
}

/**
 * Every bare value read in `ast` whose name is a variable in its scope and a
 * value of a non-inline enumeration TYPE of the sources, or of a library's
 * where no enumeration of the sources has it. Assignment and output targets
 * and ADR/REF operands name only the variable and are skipped.
 */
export function enumNameClashes(
  ast: CompilationUnit,
  library?: LibraryNames,
): EnumNameClash[] {
  const members = new Map<string, Enumerator[]>();
  for (const td of ast.types) {
    if (td.definition.kind !== "EnumDefinition" || td.inline !== undefined) {
      continue;
    }
    for (const m of td.definition.members) {
      const key = m.name.toUpperCase();
      const list = members.get(key) ?? [];
      if (!list.some((e) => e.enumType.name === td.name)) {
        list.push({
          enumType: { name: td.name, span: td.sourceSpan },
          member: { name: m.name, span: m.sourceSpan },
        });
      }
      members.set(key, list);
    }
  }
  /** The enumerators named `upper`: the sources', else a library's. */
  const enumeratorsOf = (upper: string): Enumerator[] => {
    const own = members.get(upper);
    if (own !== undefined) return own;
    const owner = library?.valueOwner(upper);
    return owner === undefined
      ? []
      : [
          {
            enumType: { name: owner.enumType },
            member: { name: owner.member },
          },
        ];
  };
  const hits: EnumNameClash[] = [];

  /** The enumeration a TYPE names (upper-cased), through aliases; undefined for anything else. */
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
      const td = ast.types.find((t) => t.name.toUpperCase() === upper);
      if (td === undefined) {
        return library?.enumNamed(upper)?.toUpperCase();
      }
      const def: TypeDefinition = td.definition;
      if (def.kind === "EnumDefinition") return upper;
      current = def.kind === "TypeReference" ? def : undefined;
    }
    return undefined;
  };

  type Variable = SpelledName & { enumType: string | undefined };
  const addVariables = (
    vars: Map<string, Variable>,
    declarations: VarDeclaration[],
    fromLibrary: boolean,
  ): void => {
    for (const decl of declarations) {
      for (const name of decl.names) {
        vars.set(name.toUpperCase(), {
          name,
          span: fromLibrary ? undefined : decl.sourceSpan,
          enumType: enumOf(decl.type),
        });
      }
    }
  };
  const variablesOf = (
    blocks: VarBlock[],
    inherited?: Map<string, Variable>,
  ): Map<string, Variable> => {
    const vars = new Map<string, Variable>(inherited);
    addVariables(
      vars,
      blocks.flatMap((b) => b.declarations),
      false,
    );
    return vars;
  };
  /** The members of the bases of FB `fb`, the nearest one's last so it wins. */
  const inheritedOf = (fb: {
    name: string;
    extends?: string;
  }): Map<string, Variable> => {
    const chain: Array<{ declarations: VarDeclaration[]; library: boolean }> =
      [];
    const seen = new Set<string>([fb.name.toUpperCase()]);
    let current = fb.extends?.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const base: string = current;
      const own = ast.functionBlocks.find((f) => f.name.toUpperCase() === base);
      if (own !== undefined) {
        chain.push({
          declarations: own.varBlocks.flatMap((b) => b.declarations),
          library: false,
        });
        current = own.extends?.toUpperCase();
        continue;
      }
      const lib = library?.functionBlock(base);
      if (lib === undefined) break;
      chain.push({ declarations: lib.declarations, library: true });
      current = lib.extends?.toUpperCase();
    }
    const vars = new Map<string, Variable>();
    for (const link of chain.reverse()) {
      addVariables(vars, link.declarations, link.library);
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
    const labels = new Set<Expression>();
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
        case "CaseLabel": {
          const label = node as CaseLabel;
          labels.add(label.start);
          if (label.end !== undefined) labels.add(label.end);
          break;
        }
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
          if (variable === undefined) break;
          const enumerators = enumeratorsOf(key);
          if (enumerators.length === 0) break;
          const its = enumerators.find(
            (e) => e.enumType.name.toUpperCase() === variable.enumType,
          );
          const meansEnumerator = initialValue && its !== undefined;
          hits.push({
            name: { name: v.name, span: v.sourceSpan },
            expression: v,
            variable,
            enumerators: meansEnumerator ? [its] : enumerators,
            initialValue: meansEnumerator,
            caseLabel: labels.has(v),
            span: v.sourceSpan,
          });
          break;
        }
      }
    });
  };

  const pouWithMethods = (
    pou: {
      varBlocks: VarBlock[];
      body: Statement[];
      methods: Array<{ varBlocks: VarBlock[]; body: Statement[] }>;
      actions: Array<{ body: Statement[] }>;
    },
    inherited?: Map<string, Variable>,
  ): Map<string, Variable> => {
    const vars = variablesOf(pou.varBlocks, inherited);
    scan(vars, pou.varBlocks, [pou.body, ...pou.actions.map((a) => a.body)]);
    for (const method of pou.methods) {
      scan(variablesOf(method.varBlocks, vars), method.varBlocks, [
        method.body,
      ]);
    }
    return vars;
  };

  const pouVariables = new Map<string, Map<string, Variable>>();
  for (const prog of ast.programs) {
    pouVariables.set(prog.name.toUpperCase(), pouWithMethods(prog));
  }
  for (const fb of ast.functionBlocks) {
    const vars = pouWithMethods(fb, inheritedOf(fb));
    pouVariables.set(fb.name.toUpperCase(), vars);
    for (const prop of fb.properties) {
      for (const [blocks, body] of [
        [prop.getterVarBlocks ?? [], prop.getter],
        [prop.setterVarBlocks ?? [], prop.setter],
      ] as const) {
        scan(variablesOf(blocks, vars), blocks, [body]);
      }
    }
  }
  for (const func of ast.functions) {
    scan(variablesOf(func.varBlocks), func.varBlocks, [func.body]);
  }
  for (const action of ast.actions) {
    const vars = pouVariables.get(action.owner?.toUpperCase() ?? "");
    if (vars !== undefined) scan(vars, [], [action.body]);
  }
  // A CONFIGURATION's globals: one's initial value can name another
  for (const config of ast.configurations) {
    scan(variablesOf(config.varBlocks), config.varBlocks, []);
  }
  return hits;
}
