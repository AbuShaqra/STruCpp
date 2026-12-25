// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A bare name that is both a variable of the POU (own, inherited or
 * VAR_EXTERNAL) or of a CONFIGURATION and a value of one or more of the
 * enumerations in scope (this compile's or a library's). In a statement it
 * names the variable; in an initial value the enumerator, when the variable
 * is of that enumeration. `TE#E2` and `TE.E2` are never bare.
 */

import { blockNamed, typeNamed } from "../frontend/declaration-index.js";
import type {
  Argument,
  ArrayLiteralExpression,
  AssignmentStatement,
  CaseLabel,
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
 * the whole value, an element of an ARRAY OF it, a STRUCT field or block input of it, an
 * operand of SEL/MUX/MAX/MIN/LIMIT giving it. Each names the enumerator,
 * whatever variable shares the name; mapped to that enumeration's name,
 * upper-cased. `library` gives the TYPEs and blocks the sources do not declare.
 */
export function enumeratorInitialNames(
  ast: CompilationUnit,
  library?: LibraryNames,
): Map<VariableExpression, string> {
  const found = new Map<VariableExpression, string>();
  const byName = new Map<string, TypeDeclaration>();
  for (const td of ast.types) byName.set(td.name.toUpperCase(), td);

  /** The members of FUNCTION_BLOCK `upper`, the nearest base's first; undefined for no block. */
  const blockFields = (upper: string): VarDeclaration[] | undefined => {
    const fields: VarDeclaration[] = [];
    const seen = new Set<string>();
    let found = false;
    let current: string | undefined = upper;
    let fromLibrary: string | undefined;
    let fromBlock: string | undefined;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const name: string = current;
      const own = blockNamed(ast, name);
      const lib =
        own === undefined
          ? library?.functionBlock(name, fromLibrary, fromBlock)
          : undefined;
      if (own === undefined && lib === undefined) break;
      found = true;
      fields.push(
        ...(own?.varBlocks.flatMap((b) => b.declarations) ??
          lib?.declarations ??
          []),
      );
      fromLibrary = lib?.library;
      fromBlock = lib === undefined ? undefined : name;
      current = (own?.extends ?? lib?.extends)?.toUpperCase();
    }
    return found ? fields : undefined;
  };

  /** The definition `type` names through aliases, or an inline ARRAY's element. */
  const shapeOf = (
    type: TypeReference,
  ):
    | { enumType: string; members: Set<string> }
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
      const upper: string = current.name.toUpperCase();
      const td: TypeDeclaration | undefined =
        byName.get(upper) ?? library?.typeNamed(upper);
      if (td === undefined) {
        const fields = blockFields(upper);
        return fields === undefined ? undefined : { fields };
      }
      const def: TypeDefinition = td.definition;
      switch (def.kind) {
        case "EnumDefinition":
          if (td.qualifiedOnly === true) return undefined;
          return {
            enumType: current.name.toUpperCase(),
            members: new Set(def.members.map((m) => m.name.toUpperCase())),
          };
        case "ArrayDefinition":
          return { element: def.elementType };
        case "StructDefinition":
          return { fields: def.fields };
        case "TypeReference":
          // A library's opaque type is an alias of its own name
          if (def.name.toUpperCase() === upper) return undefined;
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
          found.set(v, shape.enumType);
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
  /** The enumeration is written in a declaration and has no name to qualify by. */
  inline?: true;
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
   * of that enumeration or the name at a position expecting that enumeration
   * ({@link enumeratorInitialNames}). Elsewhere (a statement, or a variable of
   * another type in any other position) the variable.
   */
  initialValue: boolean;
  /** A CASE label: what it means is settled by the selector's type. */
  caseLabel: boolean;
  /** `Red : (Red, Blue) := Red`: only the value can be meant, nothing to report. */
  ownValue?: true;
  span: SourceSpan;
}

/** What the compile's libraries declare, for names the sources do not. */
export interface LibraryNames {
  /** The library enumeration a bare value `upper` is of and its spelling, if it is one. */
  valueOwner(upper: string): { enumType: string; member: string } | undefined;
  /** The library TYPE `upper` as its library declares it. */
  typeNamed(upper: string): TypeDeclaration | undefined;
  /** The name of the library enumeration TYPE `upper`, if it is one. */
  enumNamed(upper: string): string | undefined;
  /** The member declarations, base and library of library FUNCTION_BLOCK `upper`. */
  functionBlock(
    upper: string,
    fromLibrary?: string,
    fromBlock?: string,
  ):
    | {
        declarations: VarDeclaration[];
        extends?: string;
        library?: string;
      }
    | undefined;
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
  /** Scan the PROGRAMs only: the bodies of a test file beside the project's units. */
  programsOnly = false,
): EnumNameClash[] {
  const members = new Map<string, Enumerator[]>();
  /** The libraries of a group whose INTERNAL enumeration each is of. */
  const internalOf = new Map<Enumerator, string>();
  /** The library whose declarations are scanned. */
  let user: string | undefined;
  for (const td of ast.types) {
    if (
      td.definition.kind !== "EnumDefinition" ||
      td.inline !== undefined ||
      td.qualifiedOnly === true
    ) {
      continue;
    }
    for (const m of td.definition.members) {
      const key = m.name.toUpperCase();
      const list = members.get(key) ?? [];
      if (!list.some((e) => e.enumType.name === td.name)) {
        const enumerator: Enumerator = {
          enumType: { name: td.name, span: td.sourceSpan },
          member: { name: m.name, span: m.sourceSpan },
        };
        list.push(enumerator);
        if (
          td.access?.specifier === "INTERNAL" &&
          td.libraryOwner !== undefined
        ) {
          internalOf.set(enumerator, td.libraryOwner);
        }
      }
      members.set(key, list);
    }
  }
  /** The enumerators named `upper`: the sources', else a library's. */
  const enumeratorsOf = (upper: string): Enumerator[] => {
    const own = members.get(upper);
    if (own !== undefined) {
      return own.filter((e) => {
        const internal = internalOf.get(e);
        return (
          internal === undefined || user === undefined || internal === user
        );
      });
    }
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
  const positions = enumeratorInitialNames(ast, library);
  /** The value `upper` of the enumeration `enumType` (upper-cased) a position expects. */
  const expectedEnumerator = (
    enumType: string,
    upper: string,
  ): Enumerator | undefined => {
    const own = typeNamed(ast, enumType);
    const td = own ?? library?.typeNamed(enumType);
    if (td?.definition.kind !== "EnumDefinition") return undefined;
    const member = td.definition.members.find(
      (m) => m.name.toUpperCase() === upper,
    );
    if (member === undefined) return undefined;
    return {
      enumType: own
        ? { name: td.name, span: td.sourceSpan }
        : { name: td.name },
      member: own
        ? { name: member.name, span: member.sourceSpan }
        : { name: member.name },
      ...(td.inline !== undefined ? { inline: true as const } : {}),
    };
  };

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
      const td = typeNamed(ast, upper);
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
  // The file-level globals: only a position expecting the enumeration reads past one
  const fileGlobals = new Map<string, Variable>();
  addVariables(
    fileGlobals,
    ast.globalVarBlocks.flatMap((b) => b.declarations),
    false,
  );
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
  /** The members of the bases of FB `fb` it sees, no PRIVATE ones, the nearest one's last so it wins. */
  const inheritedOf = (fb: {
    name: string;
    extends?: string;
  }): Map<string, Variable> => {
    const chain: Array<{ declarations: VarDeclaration[]; library: boolean }> =
      [];
    const seen = new Set<string>([fb.name.toUpperCase()]);
    let current = fb.extends?.toUpperCase();
    let fromLibrary: string | undefined;
    let fromBlock: string | undefined;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const base: string = current;
      const own = blockNamed(ast, base);
      if (own !== undefined) {
        chain.push({
          declarations: own.varBlocks
            .filter((b) => b.blockType !== "VAR" || b.access?.[0] !== "PRIVATE")
            .flatMap((b) => b.declarations),
          library: false,
        });
        fromLibrary = undefined;
        fromBlock = undefined;
        current = own.extends?.toUpperCase();
        continue;
      }
      const lib = library?.functionBlock(base, fromLibrary, fromBlock);
      if (lib === undefined) break;
      chain.push({ declarations: lib.declarations, library: true });
      fromLibrary = lib.library;
      fromBlock = base;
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
          // The enumeration its position expects, else the variable's own
          const position = initialValue ? positions.get(v) : undefined;
          const expected =
            position === undefined
              ? undefined
              : expectedEnumerator(position, key);
          const variable =
            vars.get(key) ??
            (expected === undefined ? undefined : fileGlobals.get(key));
          if (variable === undefined) break;
          const enumerators = enumeratorsOf(key);
          if (enumerators.length === 0 && expected === undefined) break;
          const its =
            expected ??
            enumerators.find(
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
            ...(its?.inline === true &&
            variable.enumType === its.enumType.name.toUpperCase()
              ? { ownValue: true as const }
              : {}),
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
  if (programsOnly) return hits;
  for (const fb of ast.functionBlocks) {
    user = fb.libraryOwner;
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
    user = func.libraryOwner;
    scan(variablesOf(func.varBlocks), func.varBlocks, [func.body]);
  }
  for (const action of ast.actions) {
    user = action.libraryOwner;
    const vars = pouVariables.get(action.owner?.toUpperCase() ?? "");
    if (vars !== undefined) scan(vars, [], [action.body]);
  }
  user = undefined;
  scan(new Map(), ast.globalVarBlocks, []);
  // A CONFIGURATION's globals: one's initial value can name another
  for (const config of ast.configurations) {
    scan(variablesOf(config.varBlocks), config.varBlocks, []);
  }
  return hits;
}
