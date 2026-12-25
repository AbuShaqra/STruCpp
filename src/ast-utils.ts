// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * AST Traversal Utilities
 *
 * General-purpose utilities for walking and querying the AST.
 * Used by the LSP server for hover, go-to-definition, find references, etc.
 */

import type {
  ASTNode,
  CompilationUnit,
  Expression,
  VarBlock,
  VarDeclaration,
  ProgramDeclaration,
  FunctionDeclaration,
  FunctionBlockDeclaration,
  InterfaceDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  ConfigurationDeclaration,
  ResourceDeclaration,
  TaskDeclaration,
  TypeDeclaration,
  StructDefinition,
  EnumDefinition,
  EnumMember,
  SubrangeDefinition,
  ArrayDefinition,
  ArrayDimension,
  AssignmentStatement,
  RefAssignStatement,
  IfStatement,
  ElsifClause,
  CaseStatement,
  CaseElement,
  CaseLabel,
  ForStatement,
  WhileStatement,
  RepeatStatement,
  FunctionCallStatement,
  DeleteStatement,
  BinaryExpression,
  UnaryExpression,
  FunctionCallExpression,
  MethodCallExpression,
  CallResultAccessExpression,
  Argument,
  VariableExpression,
  ParenthesizedExpression,
  RefExpression,
  DrefExpression,
  NewExpression,
  ArrayLiteralExpression,
  StructInitializerExpression,
  StructElementInitializer,
  AssertCall,
  MockFBStatement,
  MockFunctionStatement,
  MockVerifyCallCountStatement,
  AdvanceTimeStatement,
  TypeReference,
  ActionDeclaration,
} from "./frontend/ast.js";
import {
  nodeOfName,
  sourceNames,
  type NameRole,
  type SourceName,
} from "./source-names.js";

/**
 * Predicate: is this argument the implicit IEC EN input (`EN := <bool>`)?
 * EN gates whether the call body executes — it is not part of the function's
 * declared signature, so callers that validate or type-check arg counts
 * against a signature must filter it out first. One the callee declares is an
 * ordinary parameter (Argument.declaredEnEno).
 */
export function isEnArgument(arg: Argument): boolean {
  return (
    !arg.isOutput &&
    arg.declaredEnEno === undefined &&
    arg.name?.toUpperCase() === "EN"
  );
}

/**
 * Predicate: is this argument the implicit IEC ENO output (`ENO => <var>`)?
 * Same reasoning as `isEnArgument`: ENO is bound by the runtime wrapper,
 * not by the function itself.
 */
export function isEnoArgument(arg: Argument): boolean {
  return (
    arg.isOutput &&
    arg.declaredEnEno === undefined &&
    arg.name?.toUpperCase() === "ENO"
  );
}

/**
 * Predicate: either EN input or ENO output.
 */
export function isEnEnoArgument(arg: Argument): boolean {
  return isEnArgument(arg) || isEnoArgument(arg);
}

/**
 * The implicit EN or ENO, or `EN :=` of a callee that declares EN: such a call
 * may not run. One of plain_en_eno is an ordinary parameter; a declared ENO is
 * an output like any other.
 */
export function controlsCall(arg: Argument): boolean {
  return (
    isEnEnoArgument(arg) ||
    (arg.declaredEnEno === "EN" && arg.name !== undefined)
  );
}

/**
 * Filter EN/ENO out of an argument list. Returns the user-supplied arguments
 * that the function's declared parameters should be matched against.
 */
export function stripEnEno(args: Argument[]): Argument[] {
  return args.filter((a) => !isEnEnoArgument(a));
}

/** Whether a FUNCTION, METHOD or instance is called in `root`. */
export function holdsCall(root: ASTNode): boolean {
  let found = false;
  walkAST(root, (n) => {
    if (
      n.kind === "FunctionCallExpression" ||
      n.kind === "MethodCallExpression"
    ) {
      found = true;
    }
    return !found;
  });
  return found;
}

/**
 * `expr` and the binary expressions down its left operands, innermost first.
 * `a + b + c ...` nests as deep as it has terms, so a pass folds this list in
 * a loop instead of calling itself for each left operand.
 */
export function leftChain(expr: BinaryExpression): BinaryExpression[] {
  const chain = [expr];
  for (let e = expr.left; e.kind === "BinaryExpression"; e = e.left) {
    chain.push(e);
  }
  return chain.reverse();
}

/**
 * Recursively walk an AST subtree, calling visitor for each node.
 * If visitor returns false, children of that node are skipped.
 */
export function walkAST(
  root: ASTNode,
  visitor: (node: ASTNode) => boolean | void,
): void {
  const stack: ASTNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const result = visitor(node);
    if (result === false) continue;
    const children = getChildren(node);
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      // A part the parser could not recover (`IF := 1;`) is missing.
      if (child === undefined || child === null) continue;
      stack.push(child);
    }
  }
}

/** Nodes whose names the tree holds as text or by value only. */
const HOLDS_NAMES_AS_TEXT: ReadonlySet<string> = new Set([
  "CompilationUnit",
  "ForStatement",
  "TypeReference",
  "ArrayDefinition",
  "ArrayDimension",
  "SubrangeDefinition",
  "VarBlock",
  "VarDeclaration",
  "TypeDeclaration",
  "StructDefinition",
  "FunctionBlockDeclaration",
  "InterfaceDeclaration",
]);

/** Whether `node` can hold a name at a position as text only. */
function holdsNamesAsText(node: ASTNode): boolean {
  return (
    HOLDS_NAMES_AS_TEXT.has(node.kind) ||
    // A FOR written out
    (node as WhileStatement).forLoop !== undefined
  );
}

/** Whether the ACTIONs of `pou` became METHODs, as `compile()` and `analyze()` make them. */
function actionsAreMethods(
  pou: ProgramDeclaration | FunctionBlockDeclaration,
): boolean {
  return pou.methods.some((m) => m.fromAction === true);
}

/** `getChildren`, and the ACTIONs the tree still holds on their own only. */
function queryChildren(node: ASTNode): ASTNode[] {
  const children = getChildren(node);
  switch (node.kind) {
    case "CompilationUnit": {
      const { programs, functionBlocks, actions } = node as CompilationUnit;
      return [...programs, ...functionBlocks].some(actionsAreMethods)
        ? children
        : [...children, ...actions];
    }
    case "ProgramDeclaration":
    case "FunctionBlockDeclaration": {
      const pou = node as ProgramDeclaration | FunctionBlockDeclaration;
      return actionsAreMethods(pou) ? children : [...children, ...pou.actions];
    }
    case "ActionDeclaration":
      return (node as ActionDeclaration).body;
    default:
      return children;
  }
}

/** The parts of `parent` the source wrote: a node the compiler made stands for its own parts, a copy for none. */
function writtenChildren(parent: ASTNode): ASTNode[] {
  return queryChildren(parent).flatMap((node) =>
    node?.made === "copy"
      ? []
      : node?.made === "node"
        ? writtenChildren(node)
        : [node],
  );
}

/** Whether `a` spans less than `b`. */
function isNarrower(
  { sourceSpan: a }: ASTNode,
  { sourceSpan: b }: ASTNode,
): boolean {
  const lines = a.endLine - a.startLine - (b.endLine - b.startLine);
  return lines !== 0
    ? lines < 0
    : a.endCol - a.startCol < b.endCol - b.startCol;
}

/**
 * The nodes at a position, outermost first; the unit is left out, as its span
 * is its first file's. Where two that lie side by side both hold it (the
 * statements of an IL body share an operand), the way to the narrowest node.
 */
function nodesAtPosition(
  ast: CompilationUnit,
  file: string,
  line: number,
  column: number,
): ASTNode[] {
  let best: ASTNode[] = [];
  /** A node and the ones that hold it, inside out. */
  interface Way {
    node: ASTNode;
    from: Way | undefined;
  }
  const childrenAt = (parent: ASTNode, from: Way | undefined): Way[] =>
    writtenChildren(parent)
      .filter(
        // A part the parser could not recover (`IF := 1;`) is missing.
        (node) =>
          node !== undefined &&
          node !== null &&
          containsPosition(node, file, line, column),
      )
      .map((node) => ({ node, from }));
  const stack = childrenAt(ast, undefined).reverse();
  while (stack.length > 0) {
    const way = stack.pop()!;
    const inner = childrenAt(way.node, way);
    if (inner.length > 0) {
      stack.push(...inner.reverse());
      continue;
    }
    const last = best.at(-1);
    if (last !== undefined && isNarrower(last, way.node)) continue;
    best = [];
    for (let at: Way | undefined = way; at !== undefined; at = at.from) {
      best.push(at.node);
    }
    best.reverse();
  }
  return best;
}

/** The name of a value or a base at a position. */
function textNameAt(
  ast: CompilationUnit,
  file: string,
  line: number,
  column: number,
): SourceName | undefined {
  return sourceNames(ast).find(
    ({ role, sourceSpan: span }) =>
      (role === "value" || role === "base") &&
      span.file === file &&
      span.startLine === line &&
      span.startCol <= column &&
      column <= span.endCol,
  );
}

/**
 * Find the deepest AST node whose sourceSpan contains the given position.
 *
 * A name the tree holds without a node of its own gives one made for it: a VariableExpression for the variable of a FOR or a
 * constant in a bound, a NameReference behind EXTENDS and IMPLEMENTS.
 */
export function findNodeAtPosition(
  ast: CompilationUnit,
  file: string,
  line: number,
  column: number,
): ASTNode | undefined {
  const best =
    nodesAtPosition(ast, file, line, column).at(-1) ??
    (containsPosition(ast, file, line, column) ? ast : undefined);
  if (best !== undefined && !holdsNamesAsText(best)) return best;
  const name = textNameAt(ast, file, line, column);
  return name !== undefined ? nodeOfName(name) : best;
}

/**
 * Find the innermost Expression node at the given position. The variable of a
 * FOR and a constant in a bound give a VariableExpression, as in
 * `findNodeAtPosition`.
 */
export function findInnermostExpression(
  ast: CompilationUnit,
  file: string,
  line: number,
  column: number,
): Expression | undefined {
  const nodes = nodesAtPosition(ast, file, line, column);
  const best = nodes.filter(isExpression).at(-1);
  if (best !== undefined) return best as Expression;
  const deepest = nodes.at(-1);
  if (deepest !== undefined && !holdsNamesAsText(deepest)) {
    return undefined;
  }
  const name = textNameAt(ast, file, line, column);
  const made = name !== undefined ? nodeOfName(name) : undefined;
  return made?.kind === "VariableExpression" ? made : undefined;
}

/** Declarations whose name is a scope for `collectReferences`. */
const SCOPE_KINDS: ReadonlySet<string> = new Set([
  "ProgramDeclaration",
  "FunctionDeclaration",
  "FunctionBlockDeclaration",
  "MethodDeclaration",
  "ActionDeclaration",
]);

/** Declarations `collectReferences` finds by their one name. */
const NAMED_KINDS: ReadonlySet<string> = new Set([
  ...SCOPE_KINDS,
  "InterfaceDeclaration",
  "PropertyDeclaration",
  "TypeDeclaration",
  "EnumMember",
]);

/** Whether `node` itself declares, reads, writes or calls `upperName`. */
function namesSymbol(node: ASTNode, upperName: string): boolean {
  switch (node.kind) {
    case "VariableExpression":
      return (node as VariableExpression).name.toUpperCase() === upperName;
    case "FunctionCallExpression":
      return (
        (node as FunctionCallExpression).functionName.toUpperCase() ===
        upperName
      );
    case "MethodCallExpression":
      return (
        (node as MethodCallExpression).methodName.toUpperCase() === upperName
      );
    case "TypeReference":
      return (node as TypeReference).name.toUpperCase() === upperName;
    case "VarDeclaration":
      return (node as VarDeclaration).names.some(
        (n) => n.toUpperCase() === upperName,
      );
    default:
      return (
        NAMED_KINDS.has(node.kind) &&
        // A declaration the compiler made has no place in the source
        node.sourceSpan.startLine > 0 &&
        (node as ASTNode & { name: string }).name.toUpperCase() === upperName
      );
  }
}

/** The name among `names`, all spelled alike, that `node` stands for. */
function nameOfNode(
  node: ASTNode,
  names: readonly SourceName[],
): SourceName | undefined {
  const own =
    node.kind === "MethodCallExpression"
      ? (node as MethodCallExpression).methodNameSpan
      : node.kind === "MethodDeclaration"
        ? (node as MethodDeclaration).nameSpan
        : undefined;
  const span = own ?? node.sourceSpan;
  return names.find(({ sourceSpan: at }) =>
    containsPosition(
      { kind: node.kind, sourceSpan: span },
      at.file,
      at.startLine,
      at.startCol,
    ),
  );
}

/** Drop from `refs` a second use at one place: `IN tmr` of IL writes and calls `tmr`. */
function dropRepeated(refs: ASTNode[]): void {
  const seen = new Set<string>();
  const kept = refs.filter(({ kind, sourceSpan: s }) => {
    if (kind !== "VariableExpression" && kind !== "FunctionCallExpression") {
      return true;
    }
    const key = `${s.file}\u0000${s.startLine}:${s.startCol}`;
    return !seen.has(key) && seen.add(key) !== undefined;
  });
  if (kept.length < refs.length) refs.splice(0, refs.length, ...kept);
}

/** Roles of a name that belongs to something else than the scope it is written in. */
const FOREIGN_ROLES: ReadonlySet<NameRole> = new Set(["member", "argument"]);

/**
 * Collect all AST nodes that reference a given symbol name, by name alone:
 * two symbols of one name are not told apart.
 * Optionally filter by scope (e.g., "MyProgram" or "MyFB").
 *
 * A name the tree holds without a node of its own gives one made for it, after the others: a VariableExpression for the variable
 * of a FOR or a constant in a bound, else a NameReference whose `role` says
 * what it is (a member, an argument, a base). With a scope, the members and
 * arguments of anything but `THIS^` and `SUPER^` are left out, as they name
 * no symbol of the scope.
 *
 * Each place in the source is given once.
 *
 * Uses a scope stack to correctly handle nested scopes (methods inside FBs).
 * When code appears in a FB body after method declarations, the scope is the
 * FB — not the last-visited method.
 */
export function collectReferences(
  ast: CompilationUnit,
  symbolName: string,
  scope?: string,
): ASTNode[] {
  const refs: ASTNode[] = [];
  /** Place of a reference → its index: passes repeat an initial value, a PROPERTY's result or an instance. */
  const places = new Map<string, number>();
  const add = (node: ASTNode): void => {
    const { file, startLine, startCol } = node.sourceSpan;
    const place = `${startLine}:${startCol}:${file}`;
    const at = startLine > 0 ? places.get(place) : undefined;
    if (at === undefined) {
      places.set(place, refs.push(node) - 1);
    } else if (node.kind === "PropertyDeclaration") {
      refs[at] = node;
    }
  };
  const upperName = symbolName.toUpperCase();
  const upperScope = scope?.toUpperCase();
  /** Every POU, METHOD and ACTION, an inner one behind its outer one. */
  const scopes: ASTNode[] = [];
  const inScope = (name: string | undefined): boolean =>
    upperScope === undefined ||
    upperScope === "" ||
    name === undefined ||
    name.toUpperCase() === upperScope;
  const nameOf = (node: ASTNode): string =>
    (node as ASTNode & { name: string }).name;

  function visit(node: ASTNode, currentScope: string | undefined): void {
    let nodeScope = currentScope;
    if (SCOPE_KINDS.has(node.kind)) {
      scopes.push(node);
      nodeScope = nameOf(node);
    }
    // A matching POU may be nested inside one that does not match
    if (inScope(nodeScope) && namesSymbol(node, upperName)) add(node);
    for (const child of queryChildren(node)) {
      // A part the parser could not recover (`IF := 1;`) is missing.
      if (child === undefined || child === null) continue;
      if (child.made !== "copy") visit(child, nodeScope);
    }
  }

  visit(ast, undefined);
  dropRepeated(refs);

  const names = sourceNames(ast).filter((n) => n.name === upperName);
  if (names.length === 0) return refs;
  const covered = new Set<SourceName | undefined>();
  for (const ref of refs) {
    if (ref.kind === "VarDeclaration") {
      const spans = (ref as VarDeclaration).nameSpans ?? [];
      for (const n of names) {
        const { file, startLine, startCol } = n.sourceSpan;
        if (
          spans.some(
            (s) =>
              s.file === file &&
              s.startLine === startLine &&
              s.startCol === startCol,
          )
        ) {
          covered.add(n);
        }
      }
    }
    covered.add(nameOfNode(ref, names));
  }
  for (const n of names) {
    if (covered.has(n)) continue;
    const { file, startLine, startCol } = n.sourceSpan;
    const around = scopes
      .filter((s) => containsPosition(s, file, startLine, startCol))
      .at(-1);
    if (!inScope(around && nameOf(around))) continue;
    if (upperScope && FOREIGN_ROLES.has(n.role) && n.ofSelf !== true) continue;
    refs.push(nodeOfName(n));
  }
  return refs;
}

// ---------------------------------------------------------------------------
// Enclosing scope resolution
// ---------------------------------------------------------------------------

export interface EnclosingScope {
  kind: "program" | "function" | "functionBlock" | "method" | "global";
  name: string;
  parentName?: string; // FB or PROGRAM name when kind === 'method'
}

/**
 * Determine which POU contains a given source position.
 * Returns the most specific match (method > FB > function > program > global).
 */
export function findEnclosingPOU(
  ast: CompilationUnit,
  file: string,
  line: number,
  column: number,
): EnclosingScope {
  // Check programs (and their methods)
  for (const prog of ast.programs) {
    if (containsPosition(prog, file, line, column)) {
      for (const method of prog.methods) {
        if (containsPosition(method, file, line, column)) {
          return { kind: "method", name: method.name, parentName: prog.name };
        }
      }
      return { kind: "program", name: prog.name };
    }
  }

  // Check functions
  for (const func of ast.functions) {
    if (containsPosition(func, file, line, column)) {
      return { kind: "function", name: func.name };
    }
  }

  // Check function blocks (and nested methods)
  for (const fb of ast.functionBlocks) {
    if (containsPosition(fb, file, line, column)) {
      // Check methods first (more specific)
      for (const method of fb.methods) {
        if (containsPosition(method, file, line, column)) {
          return { kind: "method", name: method.name, parentName: fb.name };
        }
      }
      return { kind: "functionBlock", name: fb.name };
    }
  }

  return { kind: "global", name: "global" };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function containsPosition(
  node: ASTNode,
  file: string,
  line: number,
  column: number,
): boolean {
  const span = node.sourceSpan;
  if (!span || span.file !== file) return false;
  if (line < span.startLine || line > span.endLine) return false;
  if (line === span.startLine && column < span.startCol) return false;
  if (line === span.endLine && column > span.endCol) return false;
  return true;
}

const EXPRESSION_KINDS = new Set([
  "BinaryExpression",
  "UnaryExpression",
  "FunctionCallExpression",
  "MethodCallExpression",
  "VariableExpression",
  "LiteralExpression",
  "ParenthesizedExpression",
  "RefExpression",
  "DrefExpression",
  "NewExpression",
  "ArrayLiteralExpression",
  "StructInitializerExpression",
  "CallResultAccessExpression",
]);

function isExpression(node: ASTNode): boolean {
  return EXPRESSION_KINDS.has(node.kind);
}

/**
 * Returns the direct child ASTNodes of a given node.
 * This is the central dispatch for the recursive walker.
 */
export function getChildren(node: ASTNode): ASTNode[] {
  const children: ASTNode[] = [];

  switch (node.kind) {
    // --- Top-level ---
    case "CompilationUnit": {
      const cu = node as CompilationUnit;
      children.push(
        ...cu.programs,
        ...cu.functions,
        ...cu.functionBlocks,
        ...cu.interfaces,
        ...cu.types,
        ...cu.configurations,
        ...cu.globalVarBlocks,
      );
      break;
    }

    case "ProgramDeclaration": {
      const pd = node as ProgramDeclaration;
      children.push(...pd.varBlocks, ...pd.methods, ...pd.body);
      break;
    }

    case "FunctionDeclaration": {
      const fd = node as FunctionDeclaration;
      if (fd.returnType) children.push(fd.returnType);
      children.push(...fd.varBlocks, ...fd.body);
      break;
    }

    case "FunctionBlockDeclaration": {
      const fbd = node as FunctionBlockDeclaration;
      children.push(
        ...fbd.varBlocks,
        ...fbd.methods,
        ...fbd.properties,
        ...fbd.body,
      );
      break;
    }

    case "InterfaceDeclaration": {
      const id = node as InterfaceDeclaration;
      children.push(...id.methods, ...id.properties);
      break;
    }

    case "MethodDeclaration": {
      const md = node as MethodDeclaration;
      if (md.returnType) children.push(md.returnType);
      children.push(...md.varBlocks, ...md.body);
      break;
    }

    case "PropertyDeclaration": {
      const prop = node as PropertyDeclaration;
      children.push(prop.type);
      if (prop.getterVarBlocks) children.push(...prop.getterVarBlocks);
      if (prop.setterVarBlocks) children.push(...prop.setterVarBlocks);
      if (prop.getter) children.push(...prop.getter);
      if (prop.setter) children.push(...prop.setter);
      break;
    }

    // --- Configuration ---
    case "ConfigurationDeclaration": {
      const cd = node as ConfigurationDeclaration;
      children.push(...cd.varBlocks, ...cd.resources);
      break;
    }

    case "ResourceDeclaration": {
      const rd = node as ResourceDeclaration;
      children.push(...rd.tasks, ...rd.programInstances);
      break;
    }

    case "TaskDeclaration": {
      const td = node as TaskDeclaration;
      for (const expr of td.properties.values()) {
        children.push(expr);
      }
      break;
    }

    // --- Variables & Types ---
    case "VarBlock": {
      const vb = node as VarBlock;
      children.push(...vb.declarations);
      break;
    }

    case "VarDeclaration": {
      const vd = node as VarDeclaration;
      children.push(vd.type);
      if (vd.initialValue) children.push(vd.initialValue);
      if (vd.fbInitArguments) children.push(...vd.fbInitArguments);
      break;
    }

    case "TypeDeclaration": {
      const td = node as TypeDeclaration;
      if (td.extends) children.push(td.extends);
      children.push(td.definition);
      if (td.defaultValue) children.push(td.defaultValue);
      break;
    }

    case "StructDefinition": {
      const sd = node as StructDefinition;
      // Fields as written: the copies inherited through EXTENDS are skipped.
      children.push(...sd.fields.slice(sd.inheritedDeclarations ?? 0));
      break;
    }

    case "EnumDefinition": {
      const ed = node as EnumDefinition;
      if (ed.baseType) children.push(ed.baseType);
      children.push(...ed.members);
      break;
    }

    case "EnumMember": {
      const em = node as EnumMember;
      if (em.value) children.push(em.value);
      break;
    }

    case "SubrangeDefinition": {
      const srd = node as SubrangeDefinition;
      children.push(srd.baseType, srd.lowerBound, srd.upperBound);
      break;
    }

    case "ArrayDefinition": {
      const ad = node as ArrayDefinition;
      children.push(...ad.dimensions, ad.elementType);
      break;
    }

    case "ArrayDimension": {
      const dim = node as ArrayDimension;
      if (dim.start) children.push(dim.start);
      if (dim.end) children.push(dim.end);
      break;
    }

    // --- Statements ---
    case "AssignmentStatement": {
      const as_ = node as AssignmentStatement;
      children.push(as_.target, as_.value);
      break;
    }

    case "RefAssignStatement": {
      const ras = node as RefAssignStatement;
      children.push(ras.target, ras.source);
      break;
    }

    case "IfStatement": {
      const ifs = node as IfStatement;
      children.push(
        ifs.condition,
        ...ifs.thenStatements,
        ...ifs.elsifClauses,
        ...ifs.elseStatements,
      );
      break;
    }

    case "ElsifClause": {
      const ec = node as ElsifClause;
      children.push(ec.condition, ...ec.statements);
      break;
    }

    case "CaseStatement": {
      const cs = node as CaseStatement;
      children.push(cs.selector, ...cs.cases, ...cs.elseStatements);
      break;
    }

    case "CaseElement": {
      const ce = node as CaseElement;
      children.push(...ce.labels, ...ce.statements);
      break;
    }

    case "CaseLabel": {
      const cl = node as CaseLabel;
      children.push(cl.start);
      if (cl.end) children.push(cl.end);
      break;
    }

    case "ForStatement": {
      const fs = node as ForStatement;
      children.push(fs.start, fs.end);
      if (fs.step) children.push(fs.step);
      children.push(...fs.body);
      break;
    }

    case "WhileStatement": {
      const ws = node as WhileStatement;
      children.push(ws.condition, ...ws.body);
      break;
    }

    case "RepeatStatement": {
      const rs = node as RepeatStatement;
      children.push(rs.condition, ...rs.body);
      break;
    }

    case "FunctionCallStatement": {
      const fcs = node as FunctionCallStatement;
      children.push(fcs.call);
      break;
    }

    case "DeleteStatement": {
      const ds = node as DeleteStatement;
      children.push(ds.pointer);
      break;
    }

    // --- Expressions ---
    case "BinaryExpression": {
      const be = node as BinaryExpression;
      children.push(be.left, be.right);
      break;
    }

    case "UnaryExpression": {
      const ue = node as UnaryExpression;
      children.push(ue.operand);
      break;
    }

    case "FunctionCallExpression": {
      const fce = node as FunctionCallExpression;
      if (fce.instance) children.push(fce.instance);
      children.push(...fce.arguments);
      break;
    }

    case "MethodCallExpression": {
      const mce = node as MethodCallExpression;
      children.push(mce.object, ...mce.arguments);
      break;
    }

    case "CallResultAccessExpression": {
      const cra = node as CallResultAccessExpression;
      children.push(cra.call);
      for (const step of cra.accessChain) {
        if (step.kind === "subscript") children.push(...step.indices);
      }
      break;
    }

    case "Argument": {
      const arg = node as Argument;
      children.push(arg.value);
      break;
    }

    case "VariableExpression": {
      const ve = node as VariableExpression;
      // `subscripts` and `accessChain` hold the same index nodes: visit each once.
      children.push(...accessIndices(ve));
      break;
    }

    case "ParenthesizedExpression": {
      const pe = node as ParenthesizedExpression;
      children.push(pe.expression);
      break;
    }

    case "RefExpression": {
      const re = node as RefExpression;
      children.push(re.operand);
      break;
    }

    case "DrefExpression": {
      const dre = node as DrefExpression;
      children.push(dre.operand);
      break;
    }

    case "NewExpression": {
      const ne = node as NewExpression;
      children.push(ne.allocationType);
      if (ne.arraySize) children.push(ne.arraySize);
      if (ne.init?.fbInitArguments) children.push(...ne.init.fbInitArguments);
      break;
    }

    case "ArrayLiteralExpression": {
      const ale = node as ArrayLiteralExpression;
      children.push(...ale.elements);
      if (ale.fillRest) children.push(ale.fillRest);
      break;
    }

    case "StructInitializerExpression": {
      const sie = node as StructInitializerExpression;
      children.push(...sie.elements);
      break;
    }

    case "StructElementInitializer": {
      const sei = node as StructElementInitializer;
      children.push(sei.value);
      break;
    }

    // --- Test framework ---
    case "AssertCall": {
      const ac = node as AssertCall;
      children.push(...ac.args);
      if (ac.messageLiteral) children.push(ac.messageLiteral);
      break;
    }

    case "MockFunctionStatement": {
      const mfs = node as MockFunctionStatement;
      children.push(mfs.returnValue);
      break;
    }

    case "MockVerifyCallCountStatement": {
      const mvcc = node as MockVerifyCallCountStatement;
      children.push(mvcc.instance, mvcc.expectedCount);
      break;
    }

    case "MockFBStatement":
    case "MockVerifyCalledStatement": {
      children.push((node as MockFBStatement).instance);
      break;
    }

    case "AdvanceTimeStatement": {
      const ats = node as AdvanceTimeStatement;
      children.push(ats.duration);
      break;
    }

    // Leaf nodes: ExitStatement, ContinueStatement, ReturnStatement, ProgramInstance,
    // TypeReference, LiteralExpression, ExternalCodePragma
  }

  return children;
}

/** The index expressions of a variable access, each once and in order (`a[i].b[j]`: i and j). */
export function accessIndices(expr: VariableExpression): Expression[] {
  if (expr.accessChain === undefined) return expr.subscripts;
  return expr.accessChain.flatMap((step) =>
    step.kind === "subscript" ? step.indices : [],
  );
}

/** `e` without the parentheses around it. */
export function withoutParentheses(e: Expression): Expression {
  let inner = e;
  while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
  return inner;
}

/** `e` as an operand of an operator built for a call: an operation keeps the grouping it has as an argument. */
export function groupedOperand(e: Expression): Expression {
  return e.kind === "BinaryExpression"
    ? {
        kind: "ParenthesizedExpression",
        expression: e,
        sourceSpan: e.sourceSpan,
        ...(e.resolvedType !== undefined
          ? { resolvedType: e.resolvedType }
          : {}),
      }
    : e;
}

/**
 * The signed type an integer operation has in C++, whatever unsigned or
 * narrower type it was checked as. The type checker marks each operation from
 * its operands, so a long chain is not walked again.
 */
export function signedComputeType(
  expr: Expression,
): "DINT" | "LINT" | undefined {
  const inner = withoutParentheses(expr);
  if (inner.signedAs !== undefined) return inner.signedAs;
  switch (inner.kind) {
    case "BinaryExpression":
      return (
        inner.divideAs ??
        (inner.narrowUnsignedAs === "DINT" ? "DINT" : undefined)
      );
    case "UnaryExpression":
      return inner.operator === "NOT"
        ? undefined
        : signedComputeType(inner.operand);
    case "FunctionCallExpression":
      return inner.comparisonOperator === undefined
        ? undefined
        : signedComputeType(inner.comparisonOperator);
    default:
      return undefined;
  }
}

/** Whether `expr` is a product or division of mixed signs (`divideAs`), or integer arithmetic on one: a LINT in C++. */
export function dividesMixedSigns(expr: Expression): boolean {
  return signedComputeType(expr) === "LINT";
}

/** Whether `expr` is arithmetic of narrow unsigned types computed as UDINT (feature unsigned_arithmetic). */
export function isNarrowUnsigned(expr: Expression): boolean {
  const inner = withoutParentheses(expr);
  return (
    inner.kind === "BinaryExpression" &&
    (inner.narrowUnsignedAs === "UDINT" || inner.narrowBitwise === true)
  );
}

/**
 * Whether C++ computes `expr` in a type past its checked one, so that its
 * value may lie outside that type (`us - 254`, `MIN(us - 254, us)`).
 * `passed` gives the arguments a standard selection, MOVE or ABS hands on.
 */
export function computedPastItsType(
  expr: Expression,
  passed: (call: FunctionCallExpression) => readonly Expression[],
): boolean {
  const stack = [expr];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const e = withoutParentheses(next);
    if (e.kind === "UnaryExpression") {
      if (e.operator !== "NOT") return true;
    } else if (e.kind === "BinaryExpression") {
      if (["+", "-", "*", "/", "MOD", "**"].includes(e.operator)) return true;
      if (["AND", "OR", "XOR"].includes(e.operator)) {
        stack.push(e.left, e.right);
      }
    } else if (e.kind === "FunctionCallExpression") {
      if (e.comparisonOperator !== undefined) stack.push(e.comparisonOperator);
      else stack.push(...passed(e));
    }
  }
  return false;
}

/**
 * Whether the value of `expr` may leave the base type `base` of the subrange
 * it is given to, though its checked type fits. A number of 32 unsigned bits
 * (feature unsigned_arithmetic) is cut to a signed base as an assignment cuts it.
 */
export function mayLeaveSubrangeBase(
  expr: Expression,
  base: string,
  passed: (call: FunctionCallExpression) => readonly Expression[],
): boolean {
  return (
    !(isNarrowUnsigned(expr) && /^[SDL]?INT$/.test(base)) &&
    computedPastItsType(expr, passed)
  );
}

/** The type `unsignedDifference` holds for `expr`, in parentheses or written as SUB() too; undefined for any other value. */
export function unsignedDifferenceOf(expr: Expression): string | undefined {
  const inner = withoutParentheses(expr);
  if (inner.kind === "FunctionCallExpression") {
    return inner.comparisonOperator === undefined
      ? undefined
      : unsignedDifferenceOf(inner.comparisonOperator);
  }
  return inner.kind === "BinaryExpression"
    ? inner.unsignedDifference
    : undefined;
}

/**
 * As `unsignedDifferenceOf`, for a difference a standard selection or MOVE
 * hands on (`MAX(us - 5, us - 6)`) too: the call's own type then. Not ABS.
 * `passed` gives the arguments such a call hands on.
 */
export function selectedDifferenceOf(
  expr: Expression,
  passed: (call: FunctionCallExpression) => readonly Expression[],
): string | undefined {
  const inner = withoutParentheses(expr);
  if (
    inner.kind !== "FunctionCallExpression" ||
    inner.comparisonOperator !== undefined
  ) {
    return unsignedDifferenceOf(inner);
  }
  return inner.functionName.toUpperCase() !== "ABS" &&
    inner.resolvedType?.typeKind === "elementary" &&
    passed(inner).some((e) => selectedDifferenceOf(e, passed) !== undefined)
    ? (inner.resolvedType as { name?: string }).name
    : undefined;
}

/** Whether `expr` is `-x` or NEG(x), negative in C++ even for a narrow unsigned x. */
export function isNegation(expr: Expression): boolean {
  if (expr.kind === "ParenthesizedExpression") {
    return isNegation(expr.expression);
  }
  if (expr.kind === "FunctionCallExpression") {
    return (
      expr.comparisonOperator !== undefined &&
      isNegation(expr.comparisonOperator)
    );
  }
  return expr.kind === "UnaryExpression" && expr.operator === "-";
}

/** `w.C_BIT`: the name of the constant that selects the bit, when the type checker found one. */
export function namedBitConstant(
  access: VariableExpression | CallResultAccessExpression,
): string | undefined {
  if (access.namedBitIndex !== true) return undefined;
  const step = access.accessChain?.at(-1);
  if (step?.kind === "field") return step.name;
  return access.kind === "VariableExpression"
    ? access.fieldAccess.at(-1)
    : undefined;
}
