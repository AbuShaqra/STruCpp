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
} from "./frontend/ast.js";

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

/**
 * Find the deepest AST node whose sourceSpan contains the given position.
 */
export function findNodeAtPosition(
  ast: CompilationUnit,
  file: string,
  line: number,
  column: number,
): ASTNode | undefined {
  let best: ASTNode | undefined;

  walkAST(ast, (node): boolean | void => {
    if (!containsPosition(node, file, line, column)) {
      return false; // prune subtrees that can't contain the position
    }
    best = node;
  });

  return best;
}

/**
 * Find the innermost Expression node at the given position.
 */
export function findInnermostExpression(
  ast: CompilationUnit,
  file: string,
  line: number,
  column: number,
): Expression | undefined {
  let best: Expression | undefined;

  walkAST(ast, (node): boolean | void => {
    if (!containsPosition(node, file, line, column)) {
      return false; // prune subtrees that can't contain the position
    }
    if (isExpression(node)) {
      best = node as Expression;
    }
  });

  return best;
}

/**
 * Collect all AST nodes that reference a given symbol name.
 * Optionally filter by scope (e.g., "MyProgram" or "MyFB").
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
  const upperName = symbolName.toUpperCase();
  const upperScope = scope?.toUpperCase();

  function visit(node: ASTNode, currentScope: string | undefined): void {
    // Determine the scope for this node and its children
    let nodeScope = currentScope;
    if (
      node.kind === "ProgramDeclaration" ||
      node.kind === "FunctionDeclaration" ||
      node.kind === "FunctionBlockDeclaration" ||
      node.kind === "MethodDeclaration"
    ) {
      nodeScope = (
        node as
          | ProgramDeclaration
          | FunctionDeclaration
          | FunctionBlockDeclaration
          | MethodDeclaration
      ).name;
    }

    // Check scope filter
    if (upperScope && nodeScope && nodeScope.toUpperCase() !== upperScope) {
      // Still recurse into children — a matching POU may be nested inside
      for (const child of getChildren(node)) {
        visit(child, nodeScope);
      }
      return;
    }

    // Check if this node is a reference to the symbol
    switch (node.kind) {
      case "VariableExpression": {
        if ((node as VariableExpression).name.toUpperCase() === upperName) {
          refs.push(node);
        }
        break;
      }
      case "FunctionCallExpression": {
        if (
          (node as FunctionCallExpression).functionName.toUpperCase() ===
          upperName
        ) {
          refs.push(node);
        }
        break;
      }
      case "MethodCallExpression": {
        if (
          (node as MethodCallExpression).methodName.toUpperCase() === upperName
        ) {
          refs.push(node);
        }
        break;
      }
      case "TypeReference": {
        if ((node as TypeReference).name.toUpperCase() === upperName) {
          refs.push(node);
        }
        break;
      }
      case "VarDeclaration": {
        const vd = node as VarDeclaration;
        if (vd.names.some((n) => n.toUpperCase() === upperName)) {
          refs.push(node);
        }
        break;
      }
      case "ProgramDeclaration":
      case "FunctionDeclaration":
      case "FunctionBlockDeclaration":
      case "MethodDeclaration": {
        if (
          (
            node as
              | ProgramDeclaration
              | FunctionDeclaration
              | FunctionBlockDeclaration
              | MethodDeclaration
          ).name.toUpperCase() === upperName
        ) {
          refs.push(node);
        }
        break;
      }
    }

    // Recurse into children with the correct scope
    for (const child of getChildren(node)) {
      visit(child, nodeScope);
    }
  }

  visit(ast, undefined);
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

/** Whether `expr` is a product or division of mixed signs (`divideAs`), or integer arithmetic on one: a LINT in C++. */
export function dividesMixedSigns(expr: Expression): boolean {
  switch (expr.kind) {
    case "ParenthesizedExpression":
      return dividesMixedSigns(expr.expression);
    case "UnaryExpression":
      return expr.operator !== "NOT" && dividesMixedSigns(expr.operand);
    case "BinaryExpression":
      return (
        expr.divideAs !== undefined ||
        (["+", "-", "*", "/", "MOD"].includes(expr.operator) &&
          (dividesMixedSigns(expr.left) || dividesMixedSigns(expr.right)))
      );
    case "FunctionCallExpression":
      return (
        expr.comparisonOperator !== undefined &&
        dividesMixedSigns(expr.comparisonOperator)
      );
    default:
      return false;
  }
}

/** The signed type an integer operation has in C++, whatever unsigned type it was checked as. */
export function signedComputeType(
  expr: Expression,
): "DINT" | "LINT" | undefined {
  if (dividesMixedSigns(expr)) return "LINT";
  const inner = withoutParentheses(expr);
  if (inner.signedAs !== undefined) return inner.signedAs;
  switch (inner.kind) {
    case "BinaryExpression":
      return inner.narrowUnsignedAs === "DINT" ? "DINT" : undefined;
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

/** Whether `expr` is arithmetic of narrow unsigned types computed as UDINT (feature unsigned_arithmetic). */
export function isNarrowUnsigned(expr: Expression): boolean {
  const inner = withoutParentheses(expr);
  return (
    inner.kind === "BinaryExpression" &&
    (inner.narrowUnsignedAs === "UDINT" || inner.narrowBitwise === true)
  );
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
