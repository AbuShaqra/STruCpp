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
 * The caller still writes and reads `x` itself. A block computes the edges of
 * the inputs it inherits as well, since its body runs in place of the base's.
 * The base's body, run by SUPER(), computes them again: before the call,
 *   __LAST_X := X AND NOT __EDGE_X;
 * makes it come to the same edge.
 */

import { blockNamed } from "../frontend/declaration-index.js";
import type {
  AssignmentStatement,
  ASTNode,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallStatement,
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
import { rewriteStatementLists } from "./lower-super-call.js";

const EDGE_PREFIX = "__EDGE_";
const LAST_PREFIX = "__LAST_";

type EdgeKind = NonNullable<VarDeclaration["edge"]>["kind"];

/** The parts of a library's block this pass reads. */
interface LibraryBlock {
  locals?: ReadonlyArray<{ name: string }>;
  edgeInputs?: Readonly<Record<string, EdgeKind>>;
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

/** The upper-case names of the inputs `owner` declares with an edge, and which. */
export function edgeInputsOf(
  owner: FunctionBlockDeclaration | ProgramDeclaration,
): Map<string, EdgeKind> {
  return new Map(
    inputsOf(owner).flatMap((d) =>
      d.names.map((n) => [n.toUpperCase(), d.edge!.kind] as const),
    ),
  );
}

/**
 * The upper-case names of the edge inputs `fb` has from the blocks it extends;
 * undefined for the edge of one from an archive that does not tell it.
 */
function inheritedEdges(
  fb: FunctionBlockDeclaration,
  unit: CompilationUnit,
  libraryBlock: LibraryBlockLookup,
): Map<string, EdgeKind | undefined> {
  const edges = new Map<string, EdgeKind | undefined>();
  const seen = new Set<string>();
  let library: string | undefined;
  let from: string | undefined;
  let base = fb.extends?.toUpperCase();
  while (base !== undefined && !seen.has(base)) {
    seen.add(base);
    const own = library === undefined ? blockNamed(unit, base) : undefined;
    if (own !== undefined) {
      for (const [name, kind] of edgeInputsOf(own)) edges.set(name, kind);
      base = own.extends?.toUpperCase();
      continue;
    }
    const block: LibraryBlock | undefined = libraryBlock(base, library, from);
    for (const { name } of block?.locals ?? []) {
      const upper = name.toUpperCase();
      if (upper.startsWith(EDGE_PREFIX)) {
        const input = upper.slice(EDGE_PREFIX.length);
        edges.set(input, block?.edgeInputs?.[input]);
      }
    }
    library = block?.library;
    from = base;
    base = block?.extends?.toUpperCase();
  }
  return edges;
}

/** Whether `stmt` runs the base's body: `SUPER()` or `SUPER^()`. */
const runsBase = (stmt: Statement): boolean =>
  stmt.kind === "FunctionCallStatement" &&
  stmt.call.kind === "FunctionCallExpression" &&
  stmt.call.functionName.toUpperCase() === "SUPER" &&
  stmt.call.instance === undefined;

/** Whether a METHOD, ACTION or PROPERTY of `fb` runs the base's body, in its body's call or out of it. */
function runsBaseElsewhere(fb: FunctionBlockDeclaration): boolean {
  let found = false;
  for (const root of [...fb.methods, ...fb.properties]) {
    walkAST(root, (node) => {
      found ||= runsBase(node as Statement);
      return !found;
    });
  }
  return found;
}

const declares = (blocks: readonly VarBlock[], upper: string): boolean =>
  blocks.some((b) =>
    b.declarations.some((d) => d.names.some((n) => n.toUpperCase() === upper)),
  );

/** Make `body` read the edge of each input in `edges`; writing one is an error. The first read of each, by name. */
function readEdges(
  body: readonly Statement[],
  edges: ReadonlySet<string>,
  errors: CompileError[],
): Map<string, SourceSpan> {
  const read = new Map<string, SourceSpan>();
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
      if (!read.has(upper)) read.set(upper, variable.sourceSpan);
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
  return read;
}

/** The start of `span`: a point, so no diagnostic of the body is placed there. */
const pointAt = (span: SourceSpan): SourceSpan => ({
  ...span,
  endLine: span.startLine,
  endCol: span.startCol,
});

const variableAt = (
  name: string,
  sourceSpan: SourceSpan,
): VariableExpression => ({
  kind: "VariableExpression",
  sourceSpan,
  name,
  subscripts: [],
  fieldAccess: [],
  isDereference: false,
});

const notOf = (operand: Expression): Expression => ({
  kind: "UnaryExpression",
  sourceSpan: operand.sourceSpan,
  operator: "NOT",
  operand,
});

/** `target := now AND NOT other`, or `target := now`: `now` is the input, or its complement for F_EDGE. */
function edgeStore(
  target: string,
  input: string,
  kind: EdgeKind,
  sourceSpan: SourceSpan,
  other?: string,
): Statement {
  const value = variableAt(input, sourceSpan);
  const now = kind === "F_EDGE" ? notOf(value) : value;
  return {
    kind: "AssignmentStatement",
    sourceSpan,
    made: "copy",
    target: variableAt(target, sourceSpan),
    value:
      other === undefined
        ? now
        : {
            kind: "BinaryExpression",
            sourceSpan,
            operator: "AND",
            left: now,
            right: notOf(variableAt(other, sourceSpan)),
          },
  };
}

/** The statements before a body that compute the edge of `input`. */
const edgeStatements = (
  input: string,
  kind: EdgeKind,
  span: SourceSpan,
): Statement[] => [
  edgeStore(EDGE_PREFIX + input, input, kind, span, LAST_PREFIX + input),
  edgeStore(LAST_PREFIX + input, input, kind, span),
];

/** The members that hold the edge of each input of `decl`. */
function edgeMembers(
  decl: VarDeclaration,
  firstFallingEdge: boolean,
): VarDeclaration[] {
  const sourceSpan = pointAt(decl.sourceSpan);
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
  // As F_TRIG (no_first_falling_edge): an input that is FALSE in the first call did not fall
  const last =
    decl.edge?.kind === "F_EDGE" && !firstFallingEdge ? start : undefined;
  return decl.names.flatMap((name) => [
    member(EDGE_PREFIX + name.toUpperCase()),
    member(LAST_PREFIX + name.toUpperCase(), last),
  ]);
}

/** Compute the edges `fb` inherits before its body, and let SUPER() come to the same. */
function computeInherited(
  fb: FunctionBlockDeclaration,
  edges: ReadonlyMap<string, EdgeKind>,
): void {
  rewriteStatementLists({ body: fb.body }, (stmt) => {
    if (!runsBase(stmt)) return undefined;
    const { statementLabels, ...call } = stmt as FunctionCallStatement;
    const at = pointAt(stmt.sourceSpan);
    const [first, ...others] = [...edges].map(([name, kind]) =>
      edgeStore(LAST_PREFIX + name, name, kind, at, EDGE_PREFIX + name),
    );
    // A jump to the call comes in before the stores
    return [
      { ...first!, ...(statementLabels ? { statementLabels } : {}) },
      ...others,
      call,
    ];
  });
  const span = pointAt(fb.sourceSpan);
  fb.body.unshift(
    ...[...edges].flatMap(([name, kind]) => edgeStatements(name, kind, span)),
  );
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
  warnings: CompileError[] = [],
): CompileError[] {
  const owners = [...unit.functionBlocks, ...unit.programs];
  const errors = misplacedEdges([unit], new Set(owners.flatMap(inputsOf)));
  if (errors.length > 0) return errors;
  for (const owner of owners) {
    const own = inputsOf(owner);
    const inherited =
      owner.kind === "FunctionBlockDeclaration"
        ? inheritedEdges(owner, unit, libraryBlock)
        : new Map<string, EdgeKind | undefined>();
    const edges = new Set([...edgeInputsOf(owner).keys(), ...inherited.keys()]);
    if (edges.size === 0) continue;
    const read = readEdges(owner.body, edges, errors);
    const readIn = (
      body: readonly Statement[],
      blocks: readonly VarBlock[],
    ): unknown =>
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
    const known = new Map(
      [...inherited].flatMap(([name, kind]) =>
        kind === undefined ? [] : [[name, kind] as const],
      ),
    );
    // A METHOD that runs the base's body may be called when this body is not
    // running: the base computes the edges of such a call, as with an archive
    // that does not tell them
    if (
      owner.kind === "FunctionBlockDeclaration" &&
      known.size > 0 &&
      known.size === inherited.size
    ) {
      if (!runsBaseElsewhere(owner)) {
        computeInherited(owner, known);
      } else {
        for (const [name, span] of read) {
          if (!known.has(name)) continue;
          warnings.push({
            ...errorAt(
              `The edge of '${name}' is computed only where the base's body runs, and a METHOD, ACTION or PROPERTY of '${owner.name}' runs it: here it may be that of an earlier call`,
              span,
            ),
            severity: "warning",
          });
        }
      }
    }
    if (own.length === 0) continue;
    owner.varBlocks.push({
      kind: "VarBlock",
      sourceSpan: owner.varBlocks[0]!.sourceSpan,
      blockType: "VAR",
      isConstant: false,
      isRetain: false,
      isNonRetain: false,
      declarations: own.flatMap((d) => edgeMembers(d, firstFallingEdge)),
    });
    owner.body.unshift(
      ...own.flatMap((d) =>
        d.names.flatMap((n) =>
          edgeStatements(n.toUpperCase(), d.edge!.kind, pointAt(d.sourceSpan)),
        ),
      ),
    );
  }
  return errors;
}
