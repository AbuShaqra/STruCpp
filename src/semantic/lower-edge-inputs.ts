// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower the edge inputs of Ed. 3 (`VAR_INPUT x : BOOL R_EDGE; END_VAR`) of a
 * FUNCTION_BLOCK or PROGRAM. The body reads whether the input rose (R_EDGE) or
 * fell (F_EDGE) since the call before, as R_TRIG and F_TRIG tell it:
 *
 *   VAR __EDGE_X : BOOL; __LAST_X : BOOL; END_VAR
 *   __EDGE_X := X AND NOT __LAST_X;  __LAST_X := X;  ... __EDGE_X ...
 *
 * The caller still writes and reads `x` itself.
 */

import { blockNamed } from "../frontend/declaration-index.js";
import type {
  AssignmentStatement,
  ASTNode,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  LiteralExpression,
  MethodDeclaration,
  ProgramDeclaration,
  Statement,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import type { CompileError, SourceSpan } from "../types.js";

const EDGE_PREFIX = "__EDGE_";
const LAST_PREFIX = "__LAST_";

/** The parts of a library's block this pass reads. */
interface LibraryBlock {
  locals?: ReadonlyArray<{ name: string }>;
  extends?: string;
  library: string;
}

type LibraryBlockLookup = (
  upper: string,
  fromLibrary?: string,
  fromBlock?: string,
) => LibraryBlock | undefined;

const errorAt = (message: string, span: SourceSpan): CompileError => ({
  message,
  line: span.startLine,
  column: span.startCol,
  severity: "error",
  ...(span.file !== undefined ? { file: span.file } : {}),
});

const inputsOf = (
  owner: FunctionBlockDeclaration | ProgramDeclaration,
): VarDeclaration[] =>
  owner.varBlocks
    .filter((b) => b.blockType === "VAR_INPUT")
    .flatMap((b) => b.declarations)
    .filter((d) => d.edge !== undefined);

/** An error for each edge qualifier under `roots` on a declaration outside `allowed`. */
export function misplacedEdges(
  roots: readonly ASTNode[],
  allowed: ReadonlySet<VarDeclaration> = new Set(),
): CompileError[] {
  const errors: CompileError[] = [];
  for (const root of roots) {
    walkAST(root, (node) => {
      if (node.kind !== "VarDeclaration") return;
      const decl = node as VarDeclaration;
      if (decl.edge === undefined) return;
      const { kind, span } = decl.edge;
      if (!allowed.has(decl)) {
        errors.push(
          errorAt(
            `${kind} is written only on a BOOL in the VAR_INPUT of a FUNCTION_BLOCK or PROGRAM`,
            span,
          ),
        );
      } else if (
        decl.type.name.toUpperCase() !== "BOOL" ||
        (decl.type.referenceKind ?? "none") !== "none" ||
        decl.type.arrayDimensions !== undefined
      ) {
        errors.push(errorAt(`${kind} needs an input of type BOOL`, span));
      } else if (decl.initialValue !== undefined) {
        errors.push(
          errorAt(`An input with ${kind} takes no initial value`, span),
        );
      }
    });
  }
  return errors;
}

/** The upper-case names of the edge inputs `fb` has from the blocks it extends. */
function inheritedEdges(
  fb: FunctionBlockDeclaration,
  unit: CompilationUnit,
  edgesOf: ReadonlyMap<string, readonly string[]>,
  libraryBlock: LibraryBlockLookup,
): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  let library: string | undefined;
  let from: string | undefined;
  let base = fb.extends?.toUpperCase();
  while (base !== undefined && !seen.has(base)) {
    seen.add(base);
    const own = library === undefined ? blockNamed(unit, base) : undefined;
    if (own !== undefined) {
      names.push(...(edgesOf.get(base) ?? []));
      base = own.extends?.toUpperCase();
      continue;
    }
    const block: LibraryBlock | undefined = libraryBlock(base, library, from);
    for (const { name } of block?.locals ?? []) {
      const upper = name.toUpperCase();
      if (upper.startsWith(EDGE_PREFIX)) {
        names.push(upper.slice(EDGE_PREFIX.length));
      }
    }
    library = block?.library;
    from = base;
    base = block?.extends?.toUpperCase();
  }
  return names;
}

const declares = (blocks: readonly VarBlock[], upper: string): boolean =>
  blocks.some((b) =>
    b.declarations.some((d) => d.names.some((n) => n.toUpperCase() === upper)),
  );

/** Make `body` read the edge of each input in `edges`; writing one is an error. */
function readEdges(
  body: readonly Statement[],
  edges: ReadonlySet<string>,
  errors: CompileError[],
): void {
  const written = new Set<Expression>();
  /** The input `node` names, `x` or `THIS.x`. */
  const inputOf = (node: VariableExpression): string | undefined => {
    const own = node.name.toUpperCase() === "THIS";
    const name = (own ? node.fieldAccess[0] : node.name)?.toUpperCase();
    return name !== undefined && edges.has(name) && node.globalDot === undefined
      ? name
      : undefined;
  };
  for (const statement of body) {
    walkAST(statement, (node) => {
      if (node.kind === "AssignmentStatement") {
        written.add((node as AssignmentStatement).target);
      }
      if (node.kind !== "VariableExpression") return;
      const variable = node as VariableExpression;
      const upper = inputOf(variable);
      if (upper === undefined) return;
      if (written.has(variable)) {
        errors.push(
          errorAt(
            `The edge input '${upper}' cannot be written: the block reads its edge, not its value`,
            variable.sourceSpan,
          ),
        );
        return;
      }
      if (variable.name.toUpperCase() !== "THIS") {
        variable.name = EDGE_PREFIX + upper;
        return;
      }
      variable.fieldAccess = [
        EDGE_PREFIX + upper,
        ...variable.fieldAccess.slice(1),
      ];
      const step = variable.accessChain?.findIndex((s) => s.kind === "field");
      if (step !== undefined && step >= 0) {
        variable.accessChain![step] = {
          kind: "field",
          name: EDGE_PREFIX + upper,
        };
      }
    });
  }
}

/** The members and the statements before the body that `decl` stands for. */
function evaluateEdge(
  decl: VarDeclaration,
  firstFallingEdge: boolean,
): {
  members: VarDeclaration[];
  statements: Statement[];
} {
  const members: VarDeclaration[] = [];
  const statements: Statement[] = [];
  const { startLine, startCol, file } = decl.sourceSpan;
  // A point, so no diagnostic of the body is placed here
  const sourceSpan: SourceSpan = {
    ...decl.sourceSpan,
    endLine: startLine,
    endCol: startCol,
    ...(file !== undefined ? { file } : {}),
  };
  const falling = decl.edge?.kind === "F_EDGE";
  const variable = (name: string): VariableExpression => ({
    kind: "VariableExpression",
    sourceSpan,
    name,
    subscripts: [],
    fieldAccess: [],
    isDereference: false,
  });
  const not = (operand: Expression): Expression => ({
    kind: "UnaryExpression",
    sourceSpan,
    operator: "NOT",
    operand,
  });
  const start: LiteralExpression = {
    kind: "LiteralExpression",
    sourceSpan,
    literalType: "BOOL",
    value: true,
    rawValue: "TRUE",
  };
  const member = (name: string, value?: Expression): VarDeclaration => ({
    kind: "VarDeclaration",
    sourceSpan,
    names: [name],
    type: {
      kind: "TypeReference",
      sourceSpan,
      name: "BOOL",
      isReference: false,
      referenceKind: "none",
    },
    ...(value !== undefined ? { initialValue: value } : {}),
  });
  const assign = (name: string, value: Expression): Statement => ({
    kind: "AssignmentStatement",
    sourceSpan,
    target: variable(name),
    value,
  });
  for (const name of decl.names) {
    const upper = name.toUpperCase();
    const last = LAST_PREFIX + upper;
    const now = (): Expression =>
      falling ? not(variable(name)) : variable(name);
    // As F_TRIG (no_first_falling_edge): an input that is FALSE in the first call did not fall
    members.push(member(EDGE_PREFIX + upper));
    members.push(
      member(last, falling && !firstFallingEdge ? start : undefined),
    );
    statements.push(
      assign(EDGE_PREFIX + upper, {
        kind: "BinaryExpression",
        sourceSpan,
        operator: "AND",
        left: now(),
        right: not(variable(last)),
      }),
      assign(last, now()),
    );
  }
  return { members, statements };
}

/**
 * Lower the edge inputs of `unit`, once its actions are methods. Returns the
 * refusals. With `firstFallingEdge` an F_EDGE input that is FALSE in the first
 * call fell, as IEC 61131-3 has it.
 */
export function lowerEdgeInputs(
  unit: CompilationUnit,
  libraryBlock: LibraryBlockLookup,
  firstFallingEdge = false,
): CompileError[] {
  const owners = [...unit.functionBlocks, ...unit.programs];
  const errors = misplacedEdges([unit], new Set(owners.flatMap(inputsOf)));
  if (errors.length > 0) return errors;
  const edgesOf = new Map(
    unit.functionBlocks.map((fb) => [
      fb.name.toUpperCase(),
      inputsOf(fb).flatMap((d) => d.names.map((n) => n.toUpperCase())),
    ]),
  );
  for (const owner of owners) {
    const own = inputsOf(owner);
    const edges = new Set([
      ...own.flatMap((d) => d.names.map((n) => n.toUpperCase())),
      ...(owner.kind === "FunctionBlockDeclaration"
        ? inheritedEdges(owner, unit, edgesOf, libraryBlock)
        : []),
    ]);
    if (edges.size === 0) continue;
    readEdges(owner.body, edges, errors);
    const readIn = (
      body: readonly Statement[],
      blocks: readonly VarBlock[],
    ): void =>
      readEdges(
        body,
        new Set([...edges].filter((e) => !declares(blocks, e))),
        errors,
      );
    const methods: readonly MethodDeclaration[] = owner.methods;
    for (const method of methods) readIn(method.body, method.varBlocks);
    if (owner.kind === "FunctionBlockDeclaration") {
      for (const property of owner.properties) {
        readIn(property.getter ?? [], property.getterVarBlocks ?? []);
        readIn(property.setter ?? [], property.setterVarBlocks ?? []);
      }
    }
    if (own.length === 0) continue;
    const lowered = own.map((d) => evaluateEdge(d, firstFallingEdge));
    owner.varBlocks.push({
      kind: "VarBlock",
      sourceSpan: owner.varBlocks[0]!.sourceSpan,
      blockType: "VAR",
      isConstant: false,
      isRetain: false,
      isNonRetain: false,
      declarations: lowered.flatMap((l) => l.members),
    });
    owner.body.unshift(...lowered.flatMap((l) => l.statements));
  }
  return errors;
}
