// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ CST to AST Builder
 *
 * This module converts the Chevrotain Concrete Syntax Tree (CST) produced by
 * the parser into the Abstract Syntax Tree (AST) defined in ast.ts.
 */

import { writeOutFor } from "./for-target.js";
import { walkAST } from "../ast-utils.js";
import type { CstNode, IToken } from "chevrotain";
import {
  decodeStringLiteral,
  exactIntegerLiteralValue,
  exactIntegerValue,
  exactNumber,
} from "../literal-utils.js";
import type {
  CompilationUnit,
  ProgramDeclaration,
  ActionDeclaration,
  FunctionDeclaration,
  FunctionBlockDeclaration,
  InterfaceDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  DeclaredAccess,
  Visibility,
  TypeDeclaration,
  TypeDefinition,
  StructDefinition,
  EnumDefinition,
  EnumMember,
  ArrayDefinition,
  ArrayDimension,
  InlineArrayElement,
  SubrangeDefinition,
  ConfigurationDeclaration,
  ResourceDeclaration,
  VarAccess,
  TaskDeclaration,
  ProgramInstance,
  VarBlock,
  VarBlockType,
  VarDeclaration,
  TypeReference,
  ReferenceKind,
  Statement,
  Expression,
  LiteralExpression,
  VariableExpression,
  AccessStep,
  CallResultAccessExpression,
  AssignmentStatement,
  RefAssignStatement,
  RefExpression,
  DrefExpression,
  NewExpression,
  DeleteStatement,
  ArrayLiteralExpression,
  StructInitializerExpression,
  StructElementInitializer,
  FunctionCallExpression,
  MethodCallExpression,
  FunctionCallStatement,
  Argument,
  IfStatement,
  UnterminatedEnd,
  ElsifClause,
  ForStatement,
  WhileStatement,
  RepeatStatement,
  CaseStatement,
  CaseElement,
  CaseLabel,
  ExitStatement,
  ContinueStatement,
  ReturnStatement,
  ExternalCodePragma,
  BinaryExpression,
  UnaryExpression,
  BinaryOperator,
  UnaryOperator,
} from "./ast.js";
import { wholeCallResult } from "./ast.js";
import { applyTypeDefaults } from "./type-defaults.js";
import type { SourceSpan } from "../types.js";

// =============================================================================
// CST Node Types (from Chevrotain parser)
// =============================================================================

interface CstChildren {
  [key: string]: (CstNode | IToken)[];
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Create a source span from a token.
 */
function tokenToSourceSpan(token: IToken): SourceSpan {
  return {
    file: "",
    startLine: token.startLine ?? 0,
    endLine: token.endLine ?? 0,
    startCol: token.startColumn ?? 0,
    endCol: token.endColumn ?? 0,
  };
}

/**
 * Create a source span from a CST node.
 */
function nodeToSourceSpan(node: CstNode): SourceSpan {
  return { ...spanOfNode(node) };
}

const nodeSpans = new WeakMap<CstNode, Readonly<SourceSpan>>();

/** The span of a node, kept: every node around it asks for it again. */
function spanOfNode(node: CstNode): Readonly<SourceSpan> {
  const known = nodeSpans.get(node);
  if (known !== undefined) return known;
  const children = node.children as CstChildren;
  let startLine = Number.MAX_SAFE_INTEGER;
  let endLine = 0;
  let startCol = Number.MAX_SAFE_INTEGER;
  let endCol = 0;

  for (const key of Object.keys(children)) {
    const childArray = children[key];
    if (!childArray) continue;
    for (const child of childArray) {
      if ("image" in child) {
        // It's a token
        const sl = child.startLine;
        const sc = child.startColumn ?? 0;
        if (
          sl !== undefined &&
          (sl < startLine || (sl === startLine && sc < startCol))
        ) {
          startLine = sl;
          startCol = sc;
        }
        const el = child.endLine;
        const ec = child.endColumn ?? 0;
        if (
          el !== undefined &&
          (el > endLine || (el === endLine && ec > endCol))
        ) {
          endLine = el;
          endCol = ec;
        }
      } else {
        // It's a CstNode — recurse to find nested tokens
        const subSpan = spanOfNode(child);
        if (
          subSpan.startLine > 0 &&
          (subSpan.startLine < startLine ||
            (subSpan.startLine === startLine && subSpan.startCol < startCol))
        ) {
          startLine = subSpan.startLine;
          startCol = subSpan.startCol;
        }
        if (
          subSpan.endLine > endLine ||
          (subSpan.endLine === endLine && subSpan.endCol > endCol)
        ) {
          endLine = subSpan.endLine;
          endCol = subSpan.endCol;
        }
      }
    }
  }

  const span = {
    file: "",
    startLine: startLine === Number.MAX_SAFE_INTEGER ? 0 : startLine,
    endLine,
    startCol: startCol === Number.MAX_SAFE_INTEGER ? 0 : startCol,
    endCol,
  };
  nodeSpans.set(node, span);
  return span;
}

/** Type name of an anonymous enumeration until `lowerInlineTypes` names it. */
export const INLINE_ENUM_PLACEHOLDER = "__INLINE_ENUM";

/** Element type name of an array of arrays until `lowerInlineArrayElements` names it. */
export const INLINE_ARRAY_ELEMENT_PLACEHOLDER = "__INLINE_ELEMENT";

/** `maxLength` while the type's `lengthExpression` is not folded: no name a constant can have. */
export const UNRESOLVED_LENGTH = "?";

/** Every token under `node`, in source order. */
function tokensOf(node: CstNode, into: IToken[] = []): IToken[] {
  for (const childArray of Object.values(node.children as CstChildren)) {
    for (const child of childArray ?? []) {
      if ("image" in child) into.push(child);
      else tokensOf(child, into);
    }
  }
  return into.sort((a, b) => a.startOffset - b.startOffset);
}

/** A type as written, one space between words: `ARRAY[-1..1, 0..2] OF STRING(10)`. */
function writtenTypeText(node: CstNode): string {
  const noSpaceBefore = new Set(["[", "]", "(", ")", "..", ",", "#", "."]);
  const noSpaceAfter = new Set(["[", "(", "..", "#", "."]);
  const operandStart = new Set(["[", "(", "..", ","]);
  let text = "";
  const seen: string[] = [];
  for (const { image } of tokensOf(node)) {
    const previous = seen[seen.length - 1];
    const unarySign =
      (previous === "-" || previous === "+") &&
      operandStart.has(seen[seen.length - 2] ?? "");
    const space =
      previous !== undefined &&
      !noSpaceBefore.has(image) &&
      !noSpaceAfter.has(previous) &&
      !unarySign;
    text += (space ? " " : "") + image;
    seen.push(image);
  }
  return text;
}

/**
 * Widen a span so it starts at `token`.
 *
 * A type's prefix keywords (`POINTER TO`) are consumed by the enclosing rule,
 * not by the type's own rule, so the span built from the type's CST node alone
 * starts after them. Consumers slice the source by this span to read the type
 * as written, so the prefix must be inside it.
 */
function spanStartingAt(token: IToken, span: SourceSpan): SourceSpan {
  const line = token.startLine ?? 0;
  const col = token.startColumn ?? 0;
  const tokenFirst =
    line < span.startLine || (line === span.startLine && col < span.startCol);
  return tokenFirst ? { ...span, startLine: line, startCol: col } : span;
}

/**
 * Get the first token from a CST node children array.
 */
function getFirstToken(
  items: (CstNode | IToken)[] | undefined,
): IToken | undefined {
  if (!items || items.length === 0) return undefined;
  const first = items[0];
  if (first && "image" in first) return first;
  return undefined;
}

/**
 * Get the first CST node from a children array.
 */
function getFirstNode(
  items: (CstNode | IToken)[] | undefined,
): CstNode | undefined {
  if (!items || items.length === 0) return undefined;
  const first = items[0];
  if (first && "children" in first) return first;
  return undefined;
}

/** The access specifier written after a declaration's keyword, or after GET or SET; the first one. */
function declaredAccessOf(children: CstChildren): { access?: DeclaredAccess } {
  const node = getFirstNode(children.pouAccessSpecifier);
  if (node === undefined) return {};
  const parts = node.children as CstChildren;
  const token =
    getFirstToken(parts.PUBLIC) ??
    getFirstToken(parts.PRIVATE) ??
    getFirstToken(parts.PROTECTED) ??
    getFirstToken(parts.Identifier);
  return token === undefined
    ? {}
    : {
        access: {
          specifier: token.image.toUpperCase() as VarAccess,
          span: tokenToSourceSpan(token),
        },
      };
}

/**
 * The `;` between a POU's or METHOD's header and its declarations. With no
 * declaration after it, it is the body's empty statement (Ed. 3 Table 72),
 * which a METHOD prototype cannot have.
 */
function headerSemicolonOf(
  children: CstChildren,
  prototype = false,
): { headerSemicolon?: SourceSpan } {
  const token = getFirstToken(children.Semicolon);
  const declares =
    prototype ||
    children.varBlock !== undefined ||
    children.methodVarBlock !== undefined ||
    children.methodDeclaration !== undefined ||
    children.propertyDeclaration !== undefined;
  return token !== undefined && declares
    ? { headerSemicolon: tokenToSourceSpan(token) }
    : {};
}

/**
 * Get all CST nodes from a children array.
 */
function getAllNodes(items: (CstNode | IToken)[] | undefined): CstNode[] {
  if (!items) return [];
  return items.filter((item): item is CstNode => "children" in item);
}

/**
 * Get all tokens from a children array.
 */
function getAllTokens(items: (CstNode | IToken)[] | undefined): IToken[] {
  if (!items) return [];
  return items.filter((item): item is IToken => "image" in item);
}

/**
 * `identifiers` as names, in source order: two separated by one of `dots`
 * are one qualified name (`NS.X`). Each name with the offset of its first token.
 */
function qualifiedNames(
  identifiers: readonly IToken[],
  dots: readonly IToken[],
): Array<{ name: string; offset: number }> {
  const sorted = [...identifiers].sort((a, b) => a.startOffset - b.startOffset);
  const out: Array<{ name: string; offset: number; end: number }> = [];
  for (const id of sorted) {
    const last = out[out.length - 1];
    const joined =
      last !== undefined &&
      dots.some(
        (d) => d.startOffset > last.end && d.startOffset < id.startOffset,
      );
    if (joined) {
      last.name = `${last.name}.${id.image}`;
      last.end = id.startOffset;
    } else {
      out.push({ name: id.image, offset: id.startOffset, end: id.startOffset });
    }
  }
  return out.map(({ name, offset }) => ({ name, offset }));
}

/** Span from the start of `first` to the end of `last`. */
function spanBetween(first: CstNode, last: CstNode): SourceSpan {
  const start = nodeToSourceSpan(first);
  const end = nodeToSourceSpan(last);
  return {
    file: "",
    startLine: start.startLine,
    endLine: end.endLine,
    startCol: start.startCol,
    endCol: end.endCol,
  };
}

/**
 * The binary operators among `children`, in source order. `kinds` maps a
 * token's child key to the operator it spells.
 */
function sortedOperators(
  children: CstChildren,
  kinds: [string, BinaryOperator][],
): BinaryOperator[] {
  const found: { offset: number; op: BinaryOperator }[] = [];
  for (const [key, op] of kinds) {
    for (const tok of getAllTokens(children[key])) {
      found.push({ offset: tok.startOffset ?? 0, op });
    }
  }
  found.sort((a, b) => a.offset - b.offset);
  return found.map((f) => f.op);
}

/**
 * Get the start offset of a CST node by finding its earliest token.
 */
function getNodeStartOffset(node: CstNode): number {
  const children = node.children as CstChildren;
  let minOffset = Number.MAX_SAFE_INTEGER;
  for (const key of Object.keys(children)) {
    const childArray = children[key];
    if (!childArray) continue;
    for (const child of childArray) {
      if ("image" in child) {
        // It's a token
        if (child.startOffset < minOffset) minOffset = child.startOffset;
      } else if ("children" in child) {
        // It's a CST node — recurse
        const childOffset = getNodeStartOffset(child);
        if (childOffset < minOffset) minOffset = childOffset;
      }
    }
  }
  return minOffset;
}

/**
 * The token inside an identifierOrKeyword CST node: an Identifier or a
 * contextual keyword token.
 */
function getIdentifierOrKeywordToken(node: CstNode): IToken | undefined {
  for (const items of Object.values(node.children as CstChildren)) {
    const token = getFirstToken(items);
    if (token) return token;
  }
  return undefined;
}

/**
 * Extract the identifier string from an identifierOrKeyword CST node.
 */
function getIdentifierOrKeywordImage(node: CstNode): string {
  return getIdentifierOrKeywordToken(node)?.image ?? "";
}

/**
 * Extract all identifier strings from an array of identifierOrKeyword CST nodes.
 */
function getAllIdentifierOrKeywordImages(
  items: (CstNode | IToken)[] | undefined,
): string[] {
  if (!items) return [];
  const nodes = items.filter((item): item is CstNode => "children" in item);
  return nodes.map(getIdentifierOrKeywordImage);
}

/**
 * Span of every `identifierOrKeyword` node, positionally matching
 * {@link getAllIdentifierOrKeywordImages}.
 *
 * The lexer folds identifier case, so the AST's name is not the spelling the
 * user typed. A consumer that writes the declaration back out — the OpenPLC
 * Editor does — needs the span to read the original from the source.
 */
function getAllIdentifierOrKeywordSpans(
  items: (CstNode | IToken)[] | undefined,
): SourceSpan[] {
  if (!items) return [];
  return items
    .filter((item): item is CstNode => "children" in item)
    .map(nodeToSourceSpan);
}

/**
 * Upper bound on an array repetition count (`[N(value)]`).
 *
 * Repetition groups are expanded element by element, so the count directly sizes
 * the AST and the generated initialiser list. The limit is far above any
 * practical PLC array and exists only so a typo cannot exhaust memory.
 */
const MAX_ARRAY_REPETITION = 65536;

/**
 * True when an `arrayInitialElements` node is a repetition group `count(value)`
 * rather than a single value.
 */
function isRepetitionGroup(entry: CstNode): boolean {
  return (
    getFirstToken((entry.children as CstChildren).IntegerLiteral) !== undefined
  );
}

/**
 * Parse an IEC 61131-3 integer literal that may use based notation (16#FF, 8#77, 2#1010).
 */
function parseIECInteger(raw: string): number {
  const upper = raw.toUpperCase().replace(/_/g, "");
  if (upper.startsWith("16#")) return parseInt(upper.slice(3), 16);
  if (upper.startsWith("8#")) return parseInt(upper.slice(2), 8);
  if (upper.startsWith("2#")) return parseInt(upper.slice(2), 2);
  return parseInt(upper, 10);
}

/**
 * Parse an IEC 61131-3 numeric literal (integer or real) that may use based notation.
 * Handles 16#FF, 8#77, 2#1010, plain integers, and real literals (1.5, 1.5E10).
 */
function parseIECNumeric(raw: string): number {
  if (raw.includes(".") || /[eE]/.test(raw)) {
    return parseFloat(raw.replace(/_/g, ""));
  }
  return parseIECInteger(raw);
}

// =============================================================================
// AST Builder Class
// =============================================================================

/**
 * Builds an AST from a Chevrotain CST.
 */
/**
 * The name of a dataType node: `Type`, `Namespace.Type`, and of
 * `Outer.Namespace.Type` the last two, with the namespaces before them.
 */
function typeNameParts(children: CstChildren): {
  name: string;
  outer: string[];
  count: number;
} {
  const dots = getAllTokens(children.Dot).length;
  const parts = getAllTokens(children.Identifier)
    .slice(0, dots + 1)
    .map((t) => t.image);
  return {
    name: parts.slice(-2).join(".") || "INT",
    outer: parts.slice(0, -2),
    count: parts.length,
  };
}

/** The reference levels before a dataType node's type, outermost first. */
function referenceChainOf(children: CstChildren): ReferenceKind[] {
  // CST children are grouped by token type: their order comes from the offsets
  const at = (tokens: CstChildren[string] | undefined, kind: ReferenceKind) =>
    getAllTokens(tokens).map((t): [number, ReferenceKind] => [
      t.startOffset,
      kind,
    ]);
  return [
    ...at(children.REF_TO, "ref_to"),
    ...at(children.REFERENCE_TO, "reference_to"),
    ...at(children.POINTER, "pointer_to"),
  ]
    .sort((a, b) => a[0] - b[0])
    .map(([, kind]) => kind);
}

/** `UDINT#1 - 2`: calculated in a type of its own, which array-bounds.ts checks. */
function calculatesTypedLiteral(expr: Expression | undefined): boolean {
  let calculated = false;
  let typed = false;
  if (expr !== undefined) {
    walkAST(expr, (node) => {
      calculated ||= node.kind === "BinaryExpression";
      typed ||=
        node.kind === "LiteralExpression" &&
        (node as LiteralExpression).typePrefix !== undefined;
    });
  }
  return calculated && typed;
}

/** The dataType node of an ARRAY's element, without the bounds of a subrange; see buildInlineSubrange. */
function elementDataType(arrayChildren: CstChildren): CstNode | undefined {
  const element = getFirstNode(arrayChildren.dataTypeOrSubrange);
  // With bounds, the type is the subrange's base (see buildInlineSubrange)
  if (
    !element ||
    getFirstNode((element.children as CstChildren).subrangeBounds)
  ) {
    return undefined;
  }
  return getFirstNode((element.children as CstChildren).dataType);
}

/** A statement, or the several a chained assignment becomes. */
function single(stmts: AssignmentStatement[]): Statement | Statement[] {
  return stmts.length === 1 ? stmts[0]! : stmts;
}

export class ASTBuilder {
  /** Statement labels before a bare `;`, which leaves no statement node to carry them. */
  private orphanStatementLabels: SourceSpan[] = [];

  /**
   * Build a CompilationUnit from the root CST node.
   */
  buildCompilationUnit(cst: CstNode): CompilationUnit {
    this.orphanStatementLabels = [];
    const children = cst.children as CstChildren;
    const programs: ProgramDeclaration[] = [];
    const functions: FunctionDeclaration[] = [];
    const functionBlocks: FunctionBlockDeclaration[] = [];
    const interfaces: InterfaceDeclaration[] = [];
    const types: TypeDeclaration[] = [];
    const configurations: ConfigurationDeclaration[] = [];
    const actions: ActionDeclaration[] = [];

    // Process top-level ACTION blocks
    for (const node of getAllNodes(children.topLevelActionDeclaration)) {
      actions.push(this.buildActionDeclaration(node, true));
    }

    // Process program declarations
    for (const node of getAllNodes(children.programDeclaration)) {
      programs.push(this.buildProgramDeclaration(node));
    }

    // Process function declarations
    for (const node of getAllNodes(children.functionDeclaration)) {
      functions.push(this.buildFunctionDeclaration(node));
    }

    // Process function block declarations
    for (const node of getAllNodes(children.functionBlockDeclaration)) {
      functionBlocks.push(this.buildFunctionBlockDeclaration(node));
    }

    // Process interface declarations
    for (const node of getAllNodes(children.interfaceDeclaration)) {
      interfaces.push(this.buildInterfaceDeclaration(node));
    }

    // Process type declarations (TYPE...END_TYPE blocks can contain multiple types)
    for (const node of getAllNodes(children.typeDeclaration)) {
      types.push(...this.buildTypeDeclarationBlock(node));
    }

    // Process configuration declarations
    for (const node of getAllNodes(children.configurationDeclaration)) {
      configurations.push(this.buildConfigurationDeclaration(node));
    }

    // Process top-level VAR_GLOBAL blocks (GVL files)
    const globalVarBlocks: VarBlock[] = [];
    for (const node of getAllNodes(children.varBlock)) {
      globalVarBlocks.push(this.buildVarBlock(node));
    }

    const unit: CompilationUnit = {
      kind: "CompilationUnit",
      sourceSpan: nodeToSourceSpan(cst),
      programs,
      functions,
      functionBlocks,
      interfaces,
      types,
      configurations,
      globalVarBlocks,
      actions,
      ...(this.orphanStatementLabels.length > 0
        ? { orphanStatementLabels: this.orphanStatementLabels }
        : {}),
    };
    applyTypeDefaults(unit);
    return unit;
  }

  /**
   * Build a ProgramDeclaration from a CST node.
   */
  buildProgramDeclaration(node: CstNode): ProgramDeclaration {
    const children = node.children as CstChildren;
    const nameToken = getAllTokens(children.Identifier)[0];
    const name = nameToken?.image ?? "";

    const varBlocks: VarBlock[] = [];
    for (const varBlockNode of getAllNodes(children.varBlock)) {
      varBlocks.push(this.buildVarBlock(varBlockNode));
    }

    const methods: MethodDeclaration[] = [];
    for (const methodNode of getAllNodes(children.methodDeclaration)) {
      methods.push(this.buildMethodDeclaration(methodNode));
    }

    const body: Statement[] = [];
    // Statements are wrapped in a statementList node
    const stmtListNode = getFirstNode(children.statementList);
    if (stmtListNode) {
      const stmtListChildren = stmtListNode.children as CstChildren;
      for (const stmtNode of getAllNodes(stmtListChildren.statement)) {
        const stmt = this.buildStatement(stmtNode);
        if (stmt) body.push(...(Array.isArray(stmt) ? stmt : [stmt]));
      }
    }

    return {
      kind: "ProgramDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      ...declaredAccessOf(children),
      ...headerSemicolonOf(children),
      varBlocks,
      methods,
      actions: getAllNodes(children.actionDeclaration).map((a) =>
        this.buildActionDeclaration(a, false),
      ),
      body,
    };
  }

  /**
   * Build an ActionDeclaration from an actionDeclaration or
   * topLevelActionDeclaration CST node.
   */
  buildActionDeclaration(node: CstNode, topLevel: boolean): ActionDeclaration {
    const children = node.children as CstChildren;
    const names = getAllIdentifierOrKeywordImages(children.identifierOrKeyword);
    const body: Statement[] = [];
    const stmtListNode = getFirstNode(children.statementList);
    if (stmtListNode) {
      const stmtListChildren = stmtListNode.children as CstChildren;
      for (const stmtNode of getAllNodes(stmtListChildren.statement)) {
        const stmt = this.buildStatement(stmtNode);
        if (stmt) body.push(...(Array.isArray(stmt) ? stmt : [stmt]));
      }
    }
    return {
      kind: "ActionDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      ...(topLevel ? { owner: names[0] ?? "" } : {}),
      name: (topLevel ? names[1] : names[0]) ?? "",
      body,
    };
  }

  /**
   * Build a FunctionDeclaration from a CST node.
   */
  buildFunctionDeclaration(node: CstNode): FunctionDeclaration {
    const children = node.children as CstChildren;
    // Function name comes from identifierOrKeyword (allows OVERRIDE etc. as names)
    const idOrKwNodes = getAllNodes(children.identifierOrKeyword);
    const name = idOrKwNodes[0]
      ? getIdentifierOrKeywordImage(idOrKwNodes[0])
      : "";

    // Get return type from the dataType subrule, or an inline ARRAY
    const dataTypeNode = getFirstNode(children.dataTypeOrSubrange);
    const arrayTypeNode = getFirstNode(children.arrayType);
    let returnType: TypeReference | undefined;
    if (arrayTypeNode) {
      returnType = this.buildArrayResultType(arrayTypeNode);
    } else if (dataTypeNode) {
      returnType = this.buildResultType(dataTypeNode);
    }

    const varBlocks: VarBlock[] = [];
    for (const varBlockNode of getAllNodes(children.varBlock)) {
      varBlocks.push(this.buildVarBlock(varBlockNode));
    }

    const body: Statement[] = [];
    // Statements are wrapped in a statementList node
    const stmtListNode = getFirstNode(children.statementList);
    if (stmtListNode) {
      const stmtListChildren = stmtListNode.children as CstChildren;
      for (const stmtNode of getAllNodes(stmtListChildren.statement)) {
        const stmt = this.buildStatement(stmtNode);
        if (stmt) body.push(...(Array.isArray(stmt) ? stmt : [stmt]));
      }
    }

    return {
      kind: "FunctionDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      ...declaredAccessOf(children),
      ...headerSemicolonOf(children),
      ...(returnType !== undefined ? { returnType } : {}),
      varBlocks,
      body,
    };
  }

  /**
   * Build a FunctionBlockDeclaration from a CST node.
   */
  buildFunctionBlockDeclaration(node: CstNode): FunctionBlockDeclaration {
    const children = node.children as CstChildren;

    // FB name comes from identifierOrKeyword subrule (allows contextual keywords as names)
    const idOrKwNodes = getAllNodes(children.identifierOrKeyword);
    const name = idOrKwNodes[0]
      ? getIdentifierOrKeywordImage(idOrKwNodes[0])
      : "";

    // Check for ABSTRACT/FINAL modifiers
    const isAbstract = !!children.ABSTRACT;
    const isFinal = !!children.FINAL;

    // Remaining Identifier tokens are for EXTENDS and IMPLEMENTS clauses
    const allIdentifiers = getAllTokens(children.Identifier);

    // EXTENDS and IMPLEMENTS names, each qualified one (`NS.X`) joined by its Dot
    const implementsAt =
      getAllTokens(children.IMPLEMENTS)[0]?.startOffset ?? Infinity;
    const names = qualifiedNames(allIdentifiers, getAllTokens(children.Dot));
    let extendsName: string | undefined;
    if (children.EXTENDS) {
      extendsName = names.find((n) => n.offset < implementsAt)?.name;
    }
    let implementsList: string[] | undefined;
    if (children.IMPLEMENTS) {
      const implNames = names
        .filter((n) => n.offset > implementsAt)
        .map((n) => n.name);
      if (implNames.length > 0) {
        implementsList = implNames;
      }
    }

    const varBlocks: VarBlock[] = [];
    for (const varBlockNode of getAllNodes(children.varBlock)) {
      varBlocks.push(this.buildVarBlock(varBlockNode));
    }

    const methods: MethodDeclaration[] = [];
    for (const methodNode of getAllNodes(children.methodDeclaration)) {
      methods.push(this.buildMethodDeclaration(methodNode));
    }

    const properties: PropertyDeclaration[] = [];
    for (const propNode of getAllNodes(children.propertyDeclaration)) {
      properties.push(this.buildPropertyDeclaration(propNode));
    }

    const body: Statement[] = [];
    // Statements are wrapped in a statementList node
    const stmtListNode = getFirstNode(children.statementList);
    if (stmtListNode) {
      const stmtListChildren = stmtListNode.children as CstChildren;
      for (const stmtNode of getAllNodes(stmtListChildren.statement)) {
        const stmt = this.buildStatement(stmtNode);
        if (stmt) body.push(...(Array.isArray(stmt) ? stmt : [stmt]));
      }
    }

    return {
      kind: "FunctionBlockDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      ...declaredAccessOf(children),
      ...headerSemicolonOf(children),
      isAbstract,
      isFinal,
      varBlocks,
      methods,
      properties,
      actions: getAllNodes(children.actionDeclaration).map((a) =>
        this.buildActionDeclaration(a, false),
      ),
      body,
      ...(extendsName !== undefined ? { extends: extendsName } : {}),
      ...(implementsList !== undefined ? { implements: implementsList } : {}),
    };
  }

  /**
   * Build an InterfaceDeclaration from a CST node.
   */
  buildInterfaceDeclaration(node: CstNode): InterfaceDeclaration {
    const children = node.children as CstChildren;
    const allIdentifiers = getAllTokens(children.Identifier);
    const name = allIdentifiers[0]?.image ?? "";

    // Check for EXTENDS clause; a qualified base (`NS.I`) is joined by its Dot
    let extendsList: string[] | undefined;
    if (children.EXTENDS) {
      const extNames = qualifiedNames(
        allIdentifiers.slice(1),
        getAllTokens(children.Dot),
      ).map((n) => n.name);
      if (extNames.length > 0) {
        extendsList = extNames;
      }
    }

    // Build interface methods
    const methods: MethodDeclaration[] = [];
    for (const methodNode of getAllNodes(children.interfaceMethodDeclaration)) {
      methods.push(this.buildInterfaceMethodDeclaration(methodNode));
    }

    const properties: PropertyDeclaration[] = [];
    for (const propNode of getAllNodes(children.propertyDeclaration)) {
      properties.push(this.buildPropertyDeclaration(propNode));
    }

    return {
      kind: "InterfaceDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      ...declaredAccessOf(children),
      methods,
      properties,
      ...(extendsList !== undefined ? { extends: extendsList } : {}),
    };
  }

  /**
   * Build a MethodDeclaration from an interface method CST node.
   * Interface methods are abstract, and public without an access specifier.
   */
  buildInterfaceMethodDeclaration(node: CstNode): MethodDeclaration {
    const children = node.children as CstChildren;
    const nameNode = getFirstNode(children.identifierOrKeyword);
    const nameToken = nameNode
      ? getIdentifierOrKeywordToken(nameNode)
      : undefined;
    const name = nameToken?.image ?? "";

    // Optional return type; an inline ARRAY result as a FUNCTION's
    let returnType: TypeReference | undefined;
    const arrayTypeNode = getFirstNode(children.arrayType);
    const dataTypeNode = getFirstNode(children.dataTypeOrSubrange);
    if (arrayTypeNode) {
      returnType = this.buildArrayResultType(arrayTypeNode);
    } else if (dataTypeNode) {
      returnType = this.buildResultType(dataTypeNode);
    }

    // VAR blocks (VAR_INPUT)
    const varBlocks: VarBlock[] = [];
    for (const varBlockNode of getAllNodes(children.varBlock)) {
      varBlocks.push(this.buildVarBlock(varBlockNode));
    }

    const { access } = declaredAccessOf(children);
    return {
      kind: "MethodDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      ...headerSemicolonOf(children, true),
      visibility:
        access === undefined || access.specifier === "INTERNAL"
          ? "PUBLIC"
          : access.specifier,
      ...(access?.specifier === "INTERNAL" ? { internal: true as const } : {}),
      ...(access !== undefined ? { prototypeAccess: access } : {}),
      isAbstract: true,
      isFinal: false,
      isOverride: false,
      varBlocks,
      body: [],
      ...(returnType !== undefined ? { returnType } : {}),
    };
  }

  /**
   * Build a MethodDeclaration from a methodDeclaration CST node.
   */
  buildMethodDeclaration(node: CstNode): MethodDeclaration {
    const children = node.children as CstChildren;
    const nameNode = getFirstNode(children.identifierOrKeyword);
    const nameToken = nameNode
      ? getIdentifierOrKeywordToken(nameNode)
      : undefined;
    const name = nameToken?.image ?? "";

    // INTERNAL: the namespace is the program, or the library that declares it
    let visibility: Visibility = "PUBLIC";
    if (children.PRIVATE) visibility = "PRIVATE";
    else if (children.PROTECTED) visibility = "PROTECTED";
    const internal = getFirstNode(children.internalVisibility) !== undefined;
    const defaultAccess =
      visibility === "PUBLIC" && !internal && children.PUBLIC === undefined;

    // Modifiers
    const isAbstract = !!children.ABSTRACT;
    const isFinal = !!children.FINAL;
    const isOverride = !!children.OVERRIDE;

    // Optional return type; an inline ARRAY result as a FUNCTION's
    let returnType: TypeReference | undefined;
    const arrayTypeNode = getFirstNode(children.arrayType);
    const dataTypeNode = getFirstNode(children.dataTypeOrSubrange);
    if (arrayTypeNode) {
      returnType = this.buildArrayResultType(arrayTypeNode);
    } else if (dataTypeNode) {
      returnType = this.buildResultType(dataTypeNode);
    }

    // VAR blocks (uses methodVarBlock which supports VAR_INST)
    const varBlocks: VarBlock[] = [];
    for (const varBlockNode of getAllNodes(children.methodVarBlock)) {
      varBlocks.push(this.buildMethodVarBlock(varBlockNode));
    }

    // Method body
    const body: Statement[] = [];
    const stmtListNode = getFirstNode(children.statementList);
    if (stmtListNode) {
      const stmtListChildren = stmtListNode.children as CstChildren;
      for (const stmtNode of getAllNodes(stmtListChildren.statement)) {
        const stmt = this.buildStatement(stmtNode);
        if (stmt) body.push(...(Array.isArray(stmt) ? stmt : [stmt]));
      }
    }

    return {
      kind: "MethodDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      ...headerSemicolonOf(children),
      visibility,
      ...(internal ? { internal: true as const } : {}),
      ...(defaultAccess ? { defaultAccess: true as const } : {}),
      isAbstract,
      isFinal,
      isOverride,
      varBlocks,
      body,
      ...(returnType !== undefined ? { returnType } : {}),
      ...(nameToken !== undefined
        ? { nameSpan: tokenToSourceSpan(nameToken) }
        : {}),
    };
  }

  /**
   * Build a VarBlock from a methodVarBlock CST node (supports VAR_INST).
   */
  buildMethodVarBlock(node: CstNode): VarBlock {
    const children = node.children as CstChildren;

    let blockType: VarBlockType = "VAR";
    if (children.VAR_INPUT) blockType = "VAR_INPUT";
    else if (children.VAR_OUTPUT) blockType = "VAR_OUTPUT";
    else if (children.VAR_IN_OUT) blockType = "VAR_IN_OUT";
    else if (children.VAR_EXTERNAL) blockType = "VAR_EXTERNAL";
    else if (children.VAR_GLOBAL) blockType = "VAR_GLOBAL";
    else if (children.VAR_TEMP) blockType = "VAR_TEMP";
    else if (children.VAR_INST) blockType = "VAR_INST";

    const isConstant = !!children.CONSTANT;
    // PERSISTENT is RETAIN here — see the note on `VarBlock.isRetain`.
    const isRetain = !!children.RETAIN || !!children.PERSISTENT;
    const isNonRetain = !!children.NON_RETAIN;

    const declarations: VarDeclaration[] = [];
    for (const declNode of getAllNodes(children.varDeclaration)) {
      declarations.push(this.buildVarDeclaration(declNode));
    }

    return {
      kind: "VarBlock",
      sourceSpan: nodeToSourceSpan(node),
      blockType,
      isConstant,
      isRetain,
      isNonRetain,
      ...(children.VAR_STAT ? { isStatic: true as const } : {}),
      ...(children.PERSISTENT
        ? {
            persistentSpan: tokenToSourceSpan(
              getFirstToken(children.PERSISTENT)!,
            ),
          }
        : {}),
      declarations,
    };
  }

  /**
   * Build a PropertyDeclaration from a propertyDeclaration CST node.
   */
  buildPropertyDeclaration(node: CstNode): PropertyDeclaration {
    const children = node.children as CstChildren;
    const nameNode = getFirstNode(children.identifierOrKeyword);
    const nameToken = nameNode
      ? getIdentifierOrKeywordToken(nameNode)
      : undefined;
    const name = nameToken?.image ?? "";

    // INTERNAL: the namespace is the program, or the library that declares it
    let visibility: Visibility = "PUBLIC";
    if (children.PRIVATE) visibility = "PRIVATE";
    else if (children.PROTECTED) visibility = "PROTECTED";
    const internal = getFirstNode(children.internalVisibility) !== undefined;
    const isAbstract = children.ABSTRACT !== undefined;

    const headerSemicolonToken = getFirstToken(children.Semicolon);
    const headerSemicolon = headerSemicolonToken
      ? tokenToSourceSpan(headerSemicolonToken)
      : undefined;

    // Property type; an inline ARRAY is read as a TYPE of that shape
    const dataTypeNode = getFirstNode(children.dataTypeOrSubrange);
    const arrayTypeNode = getFirstNode(children.arrayType);
    const type: TypeReference = arrayTypeNode
      ? this.referenceToInlineArray(arrayTypeNode, arrayTypeNode, [])
      : dataTypeNode
        ? this.buildPropertyType(dataTypeNode)
        : {
            kind: "TypeReference",
            sourceSpan: nodeToSourceSpan(node),
            name: "INT",
            isReference: false,
            referenceKind: "none",
          };
    // A PROPERTY may return REFERENCE TO ARRAY (its getter returns the reference
    // wrapper); only REF_TO ARRAY stays misplaced in this position.
    if (type.referenceKind === "reference_to") {
      delete type.misplacedReferenceArray;
    }

    // GET block
    let getter: Statement[] | undefined;
    let getterVarBlocks: VarBlock[] = [];
    let setterVarBlocks: VarBlock[] = [];
    let getterAccess: DeclaredAccess | undefined;
    let setterAccess: DeclaredAccess | undefined;
    const getterNode = getFirstNode(children.propertyGetter);
    if (getterNode) {
      const getterChildren = getterNode.children as CstChildren;
      const getterStmtList = getFirstNode(getterChildren.statementList);
      getter = this.extractStatementsFromList(getterStmtList);
      getterVarBlocks = this.accessorVarBlocks(getterChildren);
      getterAccess = declaredAccessOf(getterChildren).access;
    }

    // SET block
    let setter: Statement[] | undefined;
    const setterNode = getFirstNode(children.propertySetter);
    if (setterNode) {
      const setterChildren = setterNode.children as CstChildren;
      const setterStmtList = getFirstNode(setterChildren.statementList);
      setter = this.extractStatementsFromList(setterStmtList);
      setterVarBlocks = this.accessorVarBlocks(setterChildren);
      setterAccess = declaredAccessOf(setterChildren).access;
    }

    return {
      kind: "PropertyDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      type,
      visibility,
      ...(internal ? { internal: true as const } : {}),
      ...(isAbstract ? { isAbstract: true as const } : {}),
      ...(children.FINAL !== undefined ? { isFinal: true as const } : {}),
      ...(children.OVERRIDE !== undefined ? { isOverride: true as const } : {}),
      ...(headerSemicolon !== undefined ? { headerSemicolon } : {}),
      ...(getter !== undefined ? { getter } : {}),
      ...(setter !== undefined ? { setter } : {}),
      ...(getterAccess !== undefined ? { getterAccess } : {}),
      ...(setterAccess !== undefined ? { setterAccess } : {}),
      ...(getterVarBlocks.length > 0 ? { getterVarBlocks } : {}),
      ...(setterVarBlocks.length > 0 ? { setterVarBlocks } : {}),
    };
  }

  /** The VAR blocks of a property accessor that declare a variable. */
  private accessorVarBlocks(accessor: CstChildren): VarBlock[] {
    return getAllNodes(accessor.methodVarBlock)
      .map((block) => this.buildMethodVarBlock(block))
      .filter((block) => block.declarations.length > 0);
  }

  /**
   * Build TypeDeclarations from a TYPE...END_TYPE block CST node.
   * A single TYPE block can contain multiple type declarations.
   */
  buildTypeDeclarationBlock(node: CstNode): TypeDeclaration[] {
    const children = node.children as CstChildren;
    const types: TypeDeclaration[] = [];

    for (const singleTypeNode of getAllNodes(children.singleTypeDeclaration)) {
      types.push(this.buildSingleTypeDeclaration(singleTypeNode));
    }

    return types;
  }

  /**
   * Build a single TypeDeclaration from a singleTypeDeclaration CST node.
   */
  buildSingleTypeDeclaration(node: CstNode): TypeDeclaration {
    const children = node.children as CstChildren;
    const [nameToken, baseToken, ...qualifiedBase] = getAllTokens(
      children.Identifier,
    );
    const name = nameToken?.image ?? "";
    // `EXTENDS NS.ST`: the namespace and the STRUCT
    const baseName =
      children.Dot !== undefined && baseToken !== undefined
        ? [baseToken, ...qualifiedBase].map((t) => t.image).join(".")
        : baseToken?.image;
    const extendsToken = getFirstToken(children.EXTENDS);
    // `TYPE X STRUCT` without the colon (feature type_colon_optional).
    const colonlessStruct = children.Colon
      ? undefined
      : getFirstToken(
          (getFirstNode(children.structType)?.children as CstChildren)?.STRUCT,
        );

    const definition = this.buildTypeDefinition(node);

    // Default value carried by the type itself (IEC 61131-3 Annex B.1.3.3
    // `initialized_*_type_declaration`). Simple enums keep their `:= MEMBER`
    // default inside the simpleEnumType rule, so look there too.
    const defaultValue =
      this.buildInitializerExpression(
        getFirstNode(children.initializerExpression),
      ) ?? this.buildSimpleEnumDefault(getFirstNode(children.simpleEnumType));

    return {
      kind: "TypeDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      ...declaredAccessOf(children),
      definition,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...(colonlessStruct
        ? { colonOmittedSpan: tokenToSourceSpan(colonlessStruct) }
        : {}),
      ...(extendsToken && baseToken
        ? {
            extends: {
              kind: "TypeReference" as const,
              sourceSpan: tokenToSourceSpan(baseToken),
              name: baseName ?? baseToken.image,
              isReference: false,
              referenceKind: "none" as const,
            },
            extendsKeywordSpan: tokenToSourceSpan(extendsToken),
          }
        : {}),
    };
  }

  /**
   * Extract the `:= MEMBER` default of a simple enum type, if any.
   * `TYPE Light : (RED, GREEN) := GREEN; END_TYPE`
   */
  private buildSimpleEnumDefault(
    simpleEnumNode: CstNode | undefined,
  ): Expression | undefined {
    if (!simpleEnumNode) return undefined;
    const children = simpleEnumNode.children as CstChildren;
    if (!children.Assign) return undefined;
    const qualified = getFirstToken(children.EnumLiteral);
    if (qualified) return this.buildEnumLiteralExpression(qualified);
    // The enum members are Identifier tokens too; the default is the last one,
    // the only Identifier that follows the Assign token.
    const assign = getFirstToken(children.Assign);
    const idents = getAllTokens(children.Identifier);
    const after = assign
      ? idents.filter((t) => t.startOffset > assign.startOffset)
      : [];
    const [defaultToken, memberToken] = after;
    if (!defaultToken) return undefined;
    // `:= Type.MEMBER`, shaped as `Type#MEMBER` is, without the literal mark.
    if (memberToken && children.Dot) {
      return {
        kind: "VariableExpression",
        sourceSpan: {
          ...tokenToSourceSpan(defaultToken),
          endLine: memberToken.endLine ?? defaultToken.startLine ?? 0,
          endCol: memberToken.endColumn ?? defaultToken.endColumn ?? 0,
        },
        name: defaultToken.image,
        subscripts: [],
        fieldAccess: [memberToken.image],
        isDereference: false,
        accessChain: [{ kind: "field", name: memberToken.image }],
      };
    }
    return {
      kind: "VariableExpression",
      sourceSpan: tokenToSourceSpan(defaultToken),
      name: defaultToken.image,
      subscripts: [],
      fieldAccess: [],
      isDereference: false,
    };
  }

  /**
   * Build a TypeDefinition from a singleTypeDeclaration CST node.
   * Handles struct, enum (simple or typed), array, subrange, and alias types.
   */
  buildTypeDefinition(node: CstNode): TypeDefinition {
    const children = node.children as CstChildren;

    // Check for struct type
    const structNode = getFirstNode(children.structType);
    if (structNode) {
      const def = this.buildStructDefinition(structNode);
      // `STRUCT OVERLAP`: the fields share storage, as in a UNION.
      return getFirstToken((structNode.children as CstChildren).Identifier)
        ? { ...def, isUnion: true, overlap: true }
        : def;
    }

    // `UNION ... END_UNION`: a STRUCT whose fields share storage.
    const unionNode = getFirstNode(children.unionType);
    if (unionNode) {
      return { ...this.buildStructDefinition(unionNode), isUnion: true };
    }

    // Check for simple enum type: (RED, YELLOW, GREEN)
    const simpleEnumNode = getFirstNode(children.simpleEnumType);
    if (simpleEnumNode) {
      return this.buildSimpleEnumDefinition(simpleEnumNode);
    }

    // Check for array type (may include POINTER TO prefix from singleTypeDeclaration)
    const arrayNode = getFirstNode(children.arrayType);
    if (arrayNode) {
      // If POINTER TO prefix present, represent as TypeReference with arrayDimensions
      const pointerToken = getFirstToken(children.POINTER);
      if (pointerToken) {
        const pointerType = this.buildPointerToArrayTypeReference(arrayNode);
        pointerType.sourceSpan = spanStartingAt(
          pointerToken,
          pointerType.sourceSpan,
        );
        return pointerType;
      }
      const refToToken = getFirstToken(children.REF_TO);
      if (refToToken) {
        const refType = this.buildInlineArrayTypeReference(arrayNode);
        refType.referenceKind = "ref_to";
        refType.isReference = true;
        refType.sourceSpan = spanStartingAt(refToToken, refType.sourceSpan);
        return refType;
      }
      return this.buildArrayDefinition(arrayNode);
    }

    // Check for typed enum, subrange, or alias
    const typedEnumOrSubrangeNode = getFirstNode(
      children.typedEnumOrSubrangeOrAlias,
    );
    if (typedEnumOrSubrangeNode) {
      return this.buildTypedEnumOrSubrangeOrAlias(typedEnumOrSubrangeNode);
    }

    // Fallback to a simple type reference
    return {
      kind: "TypeReference",
      sourceSpan: nodeToSourceSpan(node),
      name: "INT",
      isReference: false,
      referenceKind: "none",
    };
  }

  /**
   * Build a StructDefinition from a structType (or unionType) CST node.
   */
  buildStructDefinition(node: CstNode): StructDefinition {
    const children = node.children as CstChildren;
    const fields: VarDeclaration[] = [];

    for (const varDeclNode of getAllNodes(children.varDeclaration)) {
      fields.push(this.buildVarDeclaration(varDeclNode));
    }

    return {
      kind: "StructDefinition",
      sourceSpan: nodeToSourceSpan(node),
      fields,
    };
  }

  /** Span of a trailing comma after an enum member list, when written. */
  private enumTrailingComma(
    children: CstChildren,
    members: number,
  ): SourceSpan | undefined {
    const commas = getAllTokens(children.Comma);
    if (members === 0 || commas.length !== members) return undefined;
    return tokenToSourceSpan(commas[commas.length - 1]!);
  }

  /**
   * Build an EnumDefinition from a simpleEnumType CST node.
   * Handles: (RED, YELLOW, GREEN) or (A := 0, B := 1)
   */
  buildSimpleEnumDefinition(node: CstNode): EnumDefinition {
    const children = node.children as CstChildren;
    const members: EnumMember[] = [];

    for (const memberNode of getAllNodes(children.enumMember)) {
      members.push(this.buildEnumMember(memberNode));
    }
    const trailingComma = this.enumTrailingComma(children, members.length);

    // `(A, B) DINT`: the same definition as the base-first `DINT (A, B)`, whose
    // `:= member` default lives only on the TypeDeclaration, plus the marker.
    const postfixBaseNode = getFirstNode(children.dataType);
    if (postfixBaseNode) {
      return {
        kind: "EnumDefinition",
        sourceSpan: nodeToSourceSpan(node),
        baseType: this.buildTypeReference(postfixBaseNode),
        members,
        postfixBase: true,
        ...(trailingComma !== undefined ? { trailingComma } : {}),
      };
    }

    // Check for default value: := DefaultValue or := Type#DefaultValue
    let defaultValue: string | undefined;
    const identifiers = getAllTokens(children.Identifier);
    const qualified = getFirstToken(children.EnumLiteral);
    if (identifiers.length > 0) {
      // `:= MEMBER`, or the member of `:= Type.MEMBER`
      defaultValue = identifiers[identifiers.length - 1]?.image;
    } else if (qualified) {
      defaultValue = qualified.image.substring(
        qualified.image.indexOf("#") + 1,
      );
    }

    return {
      kind: "EnumDefinition",
      sourceSpan: nodeToSourceSpan(node),
      members,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...(trailingComma !== undefined ? { trailingComma } : {}),
    };
  }

  /**
   * Build an EnumMember from an enumMember CST node.
   */
  buildEnumMember(node: CstNode): EnumMember {
    const children = node.children as CstChildren;
    const nameNode = getFirstNode(children.identifierOrKeyword);
    const name =
      nameNode === undefined ? "" : getIdentifierOrKeywordImage(nameNode);

    // Check for explicit value: := expression
    let value: Expression | undefined;
    const exprNode = getFirstNode(children.expression);
    if (exprNode) {
      const expr = this.buildExpression(exprNode);
      if (expr) {
        value = expr;
      }
    }

    return {
      kind: "EnumMember",
      sourceSpan: nodeToSourceSpan(node),
      name,
      ...(value !== undefined ? { value } : {}),
    };
  }

  /**
   * Build an ArrayDefinition from an arrayType CST node.
   */
  buildArrayDefinition(node: CstNode): ArrayDefinition {
    const children = node.children as CstChildren;
    const dimensions: ArrayDimension[] = [];

    for (const dimNode of getAllNodes(children.arrayDimension)) {
      dimensions.push(this.buildArrayDimension(dimNode));
    }

    // Get element type from dataType
    const dataTypeNode = elementDataType(children);
    const elementArray = this.buildInlineArrayElement(children);
    const elementEnum = getFirstNode(children.inlineEnumType);
    const elementType: TypeReference = elementEnum
      ? this.buildInlineEnumTypeReference(elementEnum)
      : dataTypeNode
        ? this.buildTypeReference(dataTypeNode)
        : {
            kind: "TypeReference",
            sourceSpan: elementArray
              ? elementArray.definition.sourceSpan
              : nodeToSourceSpan(node),
            name: elementArray ? INLINE_ARRAY_ELEMENT_PLACEHOLDER : "INT",
            isReference: false,
            referenceKind: "none",
          };

    return {
      kind: "ArrayDefinition",
      sourceSpan: nodeToSourceSpan(node),
      dimensions,
      elementType,
      ...(elementArray ? { elementArray } : {}),
    };
  }

  /** `POINTER TO ARRAY[..] OF T` where no variable declares it, or a PROPERTY's ARRAY: the ARRAY is declared as a TYPE. */
  private referenceToInlineArray(
    node: CstNode,
    arrayNode: CstNode,
    chain: ReferenceKind[],
  ): TypeReference {
    return {
      kind: "TypeReference",
      sourceSpan: nodeToSourceSpan(node),
      name: INLINE_ARRAY_ELEMENT_PLACEHOLDER,
      isReference: chain.length > 0,
      referenceKind: chain[0] ?? "none",
      ...(chain.length > 1 ? { referenceChain: chain } : {}),
      elementArray: {
        definition: this.buildArrayDefinition(arrayNode),
        written: writtenTypeText(arrayNode),
        target: true,
      },
    };
  }

  /** An inline ARRAY as a result; one of an enumeration written in place becomes a TYPE, as a PROPERTY's does. */
  private buildArrayResultType(arrayNode: CstNode): TypeReference {
    return getFirstNode((arrayNode.children as CstChildren).inlineEnumType)
      ? this.referenceToInlineArray(arrayNode, arrayNode, [])
      : this.buildInlineArrayTypeReference(arrayNode);
  }

  /** A PROPERTY's type: a REFERENCE TO ARRAY stays one, whose getter returns the reference. */
  private buildPropertyType(node: CstNode): TypeReference {
    const type = this.buildResultType(node);
    const dataType = getFirstNode((node.children as CstChildren).dataType);
    return type.referenceKind === "reference_to" && dataType
      ? this.buildTypeReference(dataType)
      : type;
  }

  /** The type an inline array's element is hoisted from: an ARRAY, a subrange, or the ARRAY a POINTER TO element points to. */
  private buildInlineElement(
    arrayChildren: CstChildren,
  ): InlineArrayElement | undefined {
    const inline = this.buildInlineArrayElement(arrayChildren);
    if (inline !== undefined) return inline;
    const element = elementDataType(arrayChildren);
    return element && this.buildTypeReference(element).elementArray;
  }

  /** `UINT(1..5)` as an ARRAY's element or a result; undefined for a type without bounds. */
  private buildInlineSubrange(node: CstNode): InlineArrayElement | undefined {
    const { children } = node;
    const type = getFirstNode((children as CstChildren).dataType);
    const bounds = getFirstNode((children as CstChildren).subrangeBounds);
    if (!type || !bounds) return undefined;
    const { sourceSpan, name, kind, outerNamespaces } =
      this.buildTypeReference(type);
    const definition = this.buildSubrangeDefinition(bounds, {
      kind,
      sourceSpan,
      name,
      isReference: false,
      referenceKind: "none",
      ...(outerNamespaces !== undefined ? { outerNamespaces } : {}),
    });
    definition.sourceSpan = nodeToSourceSpan(node);
    return { definition, written: writtenTypeText(node) };
  }

  /** The type of a FUNCTION, METHOD or PROPERTY, perhaps an inline subrange. */
  private buildResultType(node: CstNode): TypeReference {
    const dataType = getFirstNode((node.children as CstChildren).dataType);
    const type = this.buildTypeReference(dataType ?? node);
    const target = getFirstNode((dataType?.children as CstChildren)?.arrayType);
    if (type.misplacedReferenceArray === true && dataType && target) {
      const chain = referenceChainOf(dataType.children as CstChildren);
      if (chain.length === 1) {
        return this.referenceToInlineArray(dataType, target, chain);
      }
    }
    const subrange = this.buildInlineSubrange(node);
    if (subrange === undefined) return type;
    // The subrange's base has them
    delete type.outerNamespaces;
    return {
      ...type,
      name: INLINE_ARRAY_ELEMENT_PLACEHOLDER,
      elementArray: subrange,
    };
  }

  /**
   * The element of an array of arrays (`ARRAY[0..1] OF INT` in
   * `ARRAY[0..2] OF ARRAY[0..1] OF INT`), from an arrayType node's children;
   * undefined when the element is a type name.
   */
  private buildInlineArrayElement(
    arrayChildren: CstChildren,
  ): InlineArrayElement | undefined {
    const inner = getFirstNode(arrayChildren.arrayType);
    if (!inner) {
      const element = getFirstNode(arrayChildren.dataTypeOrSubrange);
      return element && this.buildInlineSubrange(element);
    }
    return {
      definition: this.buildArrayDefinition(inner),
      written: writtenTypeText(inner),
    };
  }

  /**
   * Build a TypeReference for POINTER TO ARRAY[...] OF T in TYPE declarations.
   * Represents the pointer-to-array as a TypeReference with arrayDimensions,
   * matching the representation used by varDeclaration for inline array types.
   */
  buildPointerToArrayTypeReference(arrayNode: CstNode): TypeReference {
    const arrayChildren = arrayNode.children as CstChildren;

    // Get element type from nested dataType
    const elementTypeNode = elementDataType(arrayChildren);
    const elementArray = this.buildInlineElement(arrayChildren);
    const enumNode = getFirstNode(arrayChildren.inlineEnumType);
    const elementEnum =
      enumNode && this.buildInlineEnumTypeReference(enumNode).inlineDefinition;
    let elementTypeName = elementArray
      ? INLINE_ARRAY_ELEMENT_PLACEHOLDER
      : elementEnum
        ? INLINE_ENUM_PLACEHOLDER
        : "INT";
    if (elementTypeNode) {
      const elemChildren = elementTypeNode.children as CstChildren;
      const elemNameToken = getFirstToken(elemChildren.Identifier);
      if (elemNameToken) {
        elementTypeName = typeNameParts(elemChildren).name;
      }
    }

    // Extract integer bounds from dimensions
    const dimNodes = getAllNodes(arrayChildren.arrayDimension);
    const arrayDimensions: Array<{ start: number; end: number }> = [];
    const written: Array<{ start: Expression; end: Expression }> = [];
    for (const dimNode of dimNodes) {
      const dimChildren = dimNode.children as CstChildren;
      const exprNodes = getAllNodes(dimChildren.expression);
      if (exprNodes.length >= 2) {
        const startVal = this.extractIntegerFromExpression(exprNodes[0]!);
        const endVal = this.extractIntegerFromExpression(exprNodes[1]!);
        const start = this.buildExpression(exprNodes[0]!);
        const end = this.buildExpression(exprNodes[1]!);
        if (
          startVal !== undefined &&
          endVal !== undefined &&
          !calculatesTypedLiteral(start) &&
          !calculatesTypedLiteral(end)
        ) {
          arrayDimensions.push({ start: startVal, end: endVal });
        }
        if (start && end) written.push({ start, end });
      }
    }
    const pending =
      arrayDimensions.length < dimNodes.length &&
      written.length === dimNodes.length;

    const result: TypeReference = {
      kind: "TypeReference",
      sourceSpan: nodeToSourceSpan(arrayNode),
      name: elementTypeName,
      isReference: true,
      referenceKind: "pointer_to",
    };
    if (elementArray) result.elementArray = elementArray;
    if (elementEnum?.kind === "EnumDefinition")
      result.elementEnum = elementEnum;
    if (elementTypeNode) {
      const { outer } = typeNameParts(elementTypeNode.children as CstChildren);
      if (outer.length > 0) result.outerNamespaces = outer;
    }
    if (pending || arrayDimensions.length > 0) {
      if (pending) {
        result.unresolvedArray = { dimensions: written };
      } else {
        result.arrayDimensions = arrayDimensions;
      }
      result.elementTypeName = elementTypeName;
      const elementChain = this.elementReferenceChain(elementTypeNode);
      if (elementChain) result.elementReferenceChain = elementChain;
      this.setElementLength(result, elementTypeNode);
    }
    return result;
  }

  /**
   * Build an ArrayDimension from an arrayDimension CST node.
   */
  buildArrayDimension(node: CstNode): ArrayDimension {
    const children = node.children as CstChildren;

    // Check for variable-length dimension: ARRAY[*]
    const starTokens = getAllTokens(children.Star);
    if (starTokens.length > 0) {
      return {
        kind: "ArrayDimension",
        sourceSpan: nodeToSourceSpan(node),
        isVariableLength: true,
      };
    }

    // Fixed bounds: start..end
    const expressions = getAllNodes(children.expression);
    const startExpr = expressions[0]
      ? this.buildExpression(expressions[0])
      : undefined;
    const endExpr = expressions[1]
      ? this.buildExpression(expressions[1])
      : undefined;

    return {
      kind: "ArrayDimension",
      sourceSpan: nodeToSourceSpan(node),
      isVariableLength: false,
      start: startExpr ?? this.createDummyLiteral(node),
      end: endExpr ?? this.createDummyLiteral(node),
    };
  }

  /**
   * Build a TypeDefinition from a typedEnumOrSubrangeOrAlias CST node.
   * Handles:
   * - Typed enum: INT (IDLE := 0, RUNNING := 1)
   * - Subrange: INT(0..100)
   * - Alias: INT
   */
  buildTypedEnumOrSubrangeOrAlias(node: CstNode): TypeDefinition {
    const children = node.children as CstChildren;

    // Get the base type
    const dataTypeNode = getFirstNode(children.dataType);
    const baseType: TypeReference = dataTypeNode
      ? this.buildTypeReference(dataTypeNode)
      : {
          kind: "TypeReference",
          sourceSpan: nodeToSourceSpan(node),
          name: "INT",
          isReference: false,
          referenceKind: "none",
        };

    // Check for subrange bounds
    const subrangeBoundsNode = getFirstNode(children.subrangeBounds);
    if (subrangeBoundsNode) {
      // The definition is `INT (0..100)`, base type included, not only the
      // bounds the helper builds from.
      const subrange = this.buildSubrangeDefinition(
        subrangeBoundsNode,
        baseType,
      );
      subrange.sourceSpan = nodeToSourceSpan(node);
      return subrange;
    }

    // Check for typed enum members
    const enumMemberNodes = getAllNodes(children.enumMember);
    if (enumMemberNodes.length > 0) {
      const members: EnumMember[] = [];
      for (const memberNode of enumMemberNodes) {
        members.push(this.buildEnumMember(memberNode));
      }

      const trailingComma = this.enumTrailingComma(children, members.length);
      return {
        kind: "EnumDefinition",
        sourceSpan: nodeToSourceSpan(node),
        baseType,
        members,
        ...(trailingComma !== undefined ? { trailingComma } : {}),
      };
    }

    // Simple alias - just return the type reference
    return baseType;
  }

  /**
   * Build a SubrangeDefinition from a subrangeBounds CST node.
   */
  buildSubrangeDefinition(
    node: CstNode,
    baseType: TypeReference,
  ): SubrangeDefinition {
    const children = node.children as CstChildren;
    const expressions = getAllNodes(children.expression);

    const lowerExpr = expressions[0]
      ? this.buildExpression(expressions[0])
      : undefined;
    const upperExpr = expressions[1]
      ? this.buildExpression(expressions[1])
      : undefined;

    const lowerBound = lowerExpr ?? this.createDummyLiteral(node);
    const upperBound = upperExpr ?? this.createDummyLiteral(node);

    return {
      kind: "SubrangeDefinition",
      sourceSpan: nodeToSourceSpan(node),
      baseType,
      lowerBound,
      upperBound,
    };
  }

  /**
   * Build a ConfigurationDeclaration from a CST node.
   */
  buildConfigurationDeclaration(node: CstNode): ConfigurationDeclaration {
    const children = node.children as CstChildren;
    const nameToken = getAllTokens(children.Identifier)[0];
    const name = nameToken?.image ?? "";

    const varBlocks: VarBlock[] = [];
    for (const varBlockNode of getAllNodes(children.varBlock)) {
      varBlocks.push(this.buildVarBlock(varBlockNode));
    }

    const resources: ResourceDeclaration[] = [];
    for (const resourceNode of getAllNodes(children.resourceDeclaration)) {
      const resource = this.buildResourceDeclaration(resourceNode);
      resources.push(resource);
      const resourceChildren = resourceNode.children as CstChildren;
      for (const varBlockNode of getAllNodes(resourceChildren.varBlock)) {
        varBlocks.push({
          ...this.buildVarBlock(varBlockNode),
          resourceName: resource.name,
        });
      }
    }

    const unsupported = this.unsupportedConfigurationForms(children);
    return {
      kind: "ConfigurationDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      varBlocks,
      resources,
      ...(unsupported.length > 0 ? { unsupported } : {}),
    };
  }

  /** The forms of a CONFIGURATION (6.8.1) that parse and have no implementation. */
  private unsupportedConfigurationForms(
    children: CstChildren,
  ): NonNullable<ConfigurationDeclaration["unsupported"]> {
    const found: NonNullable<ConfigurationDeclaration["unsupported"]> = [];
    const refuse = (node: CstNode, message: string): void => {
      found.push({ message, sourceSpan: nodeToSourceSpan(node) });
    };
    for (const node of getAllNodes(children.accessVarBlock)) {
      refuse(node, "VAR_ACCESS is not supported");
    }
    for (const node of getAllNodes(children.configVarBlock)) {
      refuse(
        node,
        "VAR_CONFIG is not supported; give a variable its location and initial value where it is declared",
      );
    }
    const direct = [
      ...getAllNodes(children.taskDeclaration),
      ...getAllNodes(children.programInstance),
    ][0];
    if (direct !== undefined) {
      refuse(
        direct,
        "A TASK or PROGRAM directly in a CONFIGURATION is not supported; declare it in a RESOURCE",
      );
    }
    const instances = getAllNodes(children.resourceDeclaration).flatMap(
      (resource) =>
        getAllNodes((resource.children as CstChildren).programInstance),
    );
    for (const instance of instances) {
      const parts = instance.children as CstChildren;
      const name = getAllTokens(parts.Identifier)[0]?.image ?? "";
      if (parts.RETAIN !== undefined || parts.NON_RETAIN !== undefined) {
        const word = parts.RETAIN !== undefined ? "RETAIN" : "NON_RETAIN";
        refuse(
          instance,
          `${word} of program instance '${name}' is not supported; declare the variables of the PROGRAM ${word}`,
        );
      }
      const elements = getFirstNode(parts.programElements);
      if (elements !== undefined) {
        refuse(
          elements,
          `The connections of program instance '${name}' are not supported; connect the PROGRAM by VAR_EXTERNAL`,
        );
      }
    }
    return found;
  }

  /**
   * Build a ResourceDeclaration from a CST node.
   */
  buildResourceDeclaration(node: CstNode): ResourceDeclaration {
    const children = node.children as CstChildren;
    const identifiers = getAllTokens(children.Identifier);
    const name = identifiers[0]?.image ?? "";
    const onType = identifiers[1]?.image ?? "PLC";

    const tasks: TaskDeclaration[] = [];
    for (const taskNode of getAllNodes(children.taskDeclaration)) {
      tasks.push(this.buildTaskDeclaration(taskNode));
    }

    const programInstances: ProgramInstance[] = [];
    for (const instanceNode of getAllNodes(children.programInstance)) {
      programInstances.push(this.buildProgramInstance(instanceNode));
    }

    return {
      kind: "ResourceDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      onType,
      tasks,
      programInstances,
    };
  }

  /**
   * Build a TaskDeclaration from a CST node.
   */
  buildTaskDeclaration(node: CstNode): TaskDeclaration {
    const children = node.children as CstChildren;
    const nameToken = getAllTokens(children.Identifier)[0];
    const name = nameToken?.image ?? "";

    // Parse task properties (INTERVAL, PRIORITY, etc.)
    const properties = new Map<string, Expression>();
    const repeated: Array<{ name: string; sourceSpan: SourceSpan }> = [];
    const given = new Set<string>();
    const propIdentifiers = getAllTokens(children.Identifier);
    const expressions = getAllNodes(children.expression);

    // Skip the first identifier (task name), then pair remaining identifiers with expressions
    for (
      let i = 1;
      i < propIdentifiers.length && i - 1 < expressions.length;
      i++
    ) {
      const propToken = propIdentifiers[i];
      const exprNode = expressions[i - 1];
      if (propToken && exprNode) {
        const propName = propToken.image;
        const expr = this.buildExpression(exprNode);
        if (expr === undefined) continue;
        if (given.has(propName.toUpperCase())) {
          repeated.push({ name: propName, sourceSpan: expr.sourceSpan });
        } else {
          given.add(propName.toUpperCase());
          properties.set(propName, expr);
        }
      }
    }

    return {
      kind: "TaskDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      name,
      properties,
      ...(repeated.length > 0 ? { repeatedProperties: repeated } : {}),
    };
  }

  /**
   * Build a ProgramInstance from a CST node.
   */
  buildProgramInstance(node: CstNode): ProgramInstance {
    const children = node.children as CstChildren;
    const identifiers = getAllTokens(children.Identifier);

    // PROGRAM instanceName WITH taskName : programType
    // or PROGRAM instanceName : programType (no task)
    const instanceName = identifiers[0]?.image ?? "";
    let taskName: string | undefined;
    let programType: string;

    if (identifiers.length >= 3) {
      // Has WITH clause
      taskName = identifiers[1]?.image;
      programType = identifiers[2]?.image ?? "";
    } else {
      // No WITH clause
      programType = identifiers[1]?.image ?? "";
    }

    // Use conditional spreading for optional taskName to comply with exactOptionalPropertyTypes
    return {
      kind: "ProgramInstance",
      sourceSpan: nodeToSourceSpan(node),
      instanceName,
      programType,
      ...(taskName !== undefined ? { taskName } : {}),
    };
  }

  /**
   * Build a VarBlock from a CST node.
   */
  buildVarBlock(node: CstNode): VarBlock {
    const children = node.children as CstChildren;

    // Determine block type from keywords
    let blockType: VarBlockType = "VAR";
    if (children.VAR_INPUT) blockType = "VAR_INPUT";
    else if (children.VAR_OUTPUT) blockType = "VAR_OUTPUT";
    else if (children.VAR_IN_OUT) blockType = "VAR_IN_OUT";
    else if (children.VAR_EXTERNAL) blockType = "VAR_EXTERNAL";
    else if (children.VAR_GLOBAL) blockType = "VAR_GLOBAL";
    else if (children.VAR_TEMP) blockType = "VAR_TEMP";

    const isConstant = !!children.CONSTANT;
    // PERSISTENT is RETAIN here — see the note on `VarBlock.isRetain`.
    const isRetain = !!children.RETAIN || !!children.PERSISTENT;
    const isNonRetain = !!children.NON_RETAIN;
    // Access specifiers in source order (INTERNAL lexes as an identifier).
    const access = [
      ...getAllTokens(children.PUBLIC),
      ...getAllTokens(children.PRIVATE),
      ...getAllTokens(children.PROTECTED),
      ...getAllTokens(children.Identifier),
    ]
      .sort((a, b) => a.startOffset - b.startOffset)
      .map((t) => t.image.toUpperCase() as VarAccess);

    const declarations: VarDeclaration[] = [];
    for (const declNode of getAllNodes(children.varDeclaration)) {
      declarations.push(this.buildVarDeclaration(declNode));
    }

    return {
      kind: "VarBlock",
      sourceSpan: nodeToSourceSpan(node),
      blockType,
      isConstant,
      isRetain,
      isNonRetain,
      ...(children.VAR_STAT ? { isStatic: true as const } : {}),
      ...(children.PERSISTENT
        ? {
            persistentSpan: tokenToSourceSpan(
              getFirstToken(children.PERSISTENT)!,
            ),
          }
        : {}),
      declarations,
      ...(access.length > 0 ? { access } : {}),
    };
  }

  /**
   * Build the expression behind an `initializerExpression` CST node.
   *
   * A single value is used as-is; the bracket-less comma-separated form
   * (`arr : ARRAY[0..3] OF INT := 0, 31, 59, 90;`) collapses into an
   * ArrayLiteralExpression, as does a lone repetition group (`:= 4(0)`).
   * Structure initializers need no special handling here — they are ordinary
   * primary expressions.
   *
   * Returns undefined when there is no initialiser.
   */
  /**
   * A REFERENCE TO declaration binds its initial value: `REF= x`, and `:= x`
   * when x is a variable, both stand for `:= REF(x)`. Any other value is kept
   * for the checker, which also binds through a TYPE alias of a REFERENCE TO.
   */
  private bindingInitialValue(
    value: Expression | undefined,
    refAssign: boolean,
    referenceTo: boolean,
  ): Expression | undefined {
    if (value === undefined || value.kind === "RefExpression") return value;
    const variable =
      value.kind === "VariableExpression" && value.typedLiteral !== true;
    if (!referenceTo || !(refAssign || variable)) return value;
    return {
      kind: "RefExpression",
      sourceSpan: value.sourceSpan,
      operand: value,
    };
  }

  private buildInitializerExpression(
    initExprNode: CstNode | undefined,
  ): Expression | undefined {
    if (!initExprNode) return undefined;
    const initChildren = initExprNode.children as CstChildren;
    const entryNodes = getAllNodes(initChildren.arrayInitialElements);
    const elements = this.buildArrayInitialElements(entryNodes);
    // A single plain value is the variable's initialiser, not a one-element
    // array. A repetition group always means an array, even on its own.
    if (
      elements.length === 1 &&
      entryNodes.length === 1 &&
      !isRepetitionGroup(entryNodes[0]!)
    ) {
      return elements[0];
    }
    if (elements.length === 0) return undefined;
    return {
      kind: "ArrayLiteralExpression",
      sourceSpan: nodeToSourceSpan(initExprNode),
      elements,
    };
  }

  /**
   * Expand a list of `arrayInitialElements` CST nodes into the element values
   * they stand for.
   *
   * A repetition group `count(value)` (IEC 61131-3 Annex B.1.4.3) contributes
   * `count` copies of the value. Expanding here keeps every consumer —
   * semantic analysis, the project model, codegen — working on a plain list of
   * element expressions, so the repetition form needs no support of its own
   * downstream.
   */
  private buildArrayInitialElements(entryNodes: CstNode[]): Expression[] {
    const elements: Expression[] = [];
    for (const entry of entryNodes) {
      const entryChildren = entry.children as CstChildren;
      const valueNode = getFirstNode(entryChildren.expression);
      if (!valueNode) continue;
      const value = this.buildExpression(valueNode);
      if (!value) continue;

      const countToken = getFirstToken(entryChildren.IntegerLiteral);
      if (!countToken) {
        elements.push(value);
        continue;
      }
      const count = parseIECInteger(countToken.image);
      if (!Number.isFinite(count) || count < 0) continue;
      if (count > MAX_ARRAY_REPETITION) {
        // Expansion is linear in the count, so a runaway count would exhaust
        // memory. Fail loudly rather than silently dropping the tail — the
        // compile driver turns this into a reported error.
        throw new Error(
          `Array repetition count ${count} exceeds the supported maximum of ${MAX_ARRAY_REPETITION}`,
        );
      }
      for (let i = 0; i < count; i++) {
        // Each repeat gets its own node: consumers may annotate elements
        // (resolvedType, and codegen's per-element lowering), and sharing one
        // object across positions would make those annotations collide.
        elements.push(i === 0 ? value : this.buildExpression(valueNode)!);
      }
    }
    return elements;
  }

  /**
   * Build a VarDeclaration from a CST node.
   */
  buildVarDeclaration(node: CstNode): VarDeclaration {
    const children = node.children as CstChildren;
    // Variable names come from identifierOrKeyword subrule nodes (allows SET, ON, etc. as names)
    const names = getAllIdentifierOrKeywordImages(children.identifierOrKeyword);
    const nameSpans = getAllIdentifierOrKeywordSpans(
      children.identifierOrKeyword,
    );

    // Check for POINTER TO prefix at varDeclaration level (handles POINTER TO ARRAY[...] OF T)
    const hasPointerTo = !!children.POINTER;

    // Check for inline array type first (ARRAY[...] OF type)
    const arrayTypeNode = getFirstNode(children.arrayType);
    const inlineEnumNode = getFirstNode(children.inlineEnumType);
    let type: TypeReference;
    if (arrayTypeNode) {
      type = this.buildInlineArrayTypeReference(arrayTypeNode);
    } else if (inlineEnumNode) {
      type = this.buildInlineEnumTypeReference(inlineEnumNode);
    } else {
      // Get type reference from the dataType subrule
      const dataTypeNode = getFirstNode(children.dataType);
      if (dataTypeNode) {
        type = this.buildTypeReference(dataTypeNode);
      } else {
        // Fallback: default to INT if no type found
        type = {
          kind: "TypeReference",
          sourceSpan: nodeToSourceSpan(node),
          name: "INT",
          isReference: false,
          referenceKind: "none",
        };
      }
      const boundsNode = getFirstNode(children.subrangeBounds);
      const closeParen = getAllTokens(children.RParen).at(-1);
      if (boundsNode && closeParen) {
        type = this.buildInlineSubrangeTypeReference(
          type,
          boundsNode,
          closeParen,
        );
      }
    }

    // `REFERENCE TO ARRAY[...] OF T` / `REF_TO ARRAY[...] OF T`: the array is
    // what the reference refers to.
    const referenceToToken = getFirstToken(children.REFERENCE_TO);
    const refToToken = getFirstToken(children.REF_TO);
    const referenceToken = referenceToToken ?? refToToken;
    if (referenceToken) {
      type.referenceKind = referenceToToken ? "reference_to" : "ref_to";
      type.isReference = true;
      type.sourceSpan = spanStartingAt(referenceToken, type.sourceSpan);
    }

    // This POINTER TO is the outermost level, wrapping any the type rule read.
    // The span starts at POINTER so it covers the type as written.
    const pointerToken = getFirstToken(children.POINTER);
    if (hasPointerTo && pointerToken) {
      if (type.referenceKind !== "none") {
        type.referenceChain = [
          "pointer_to",
          ...(type.referenceChain ?? [type.referenceKind]),
        ];
      }
      type.referenceKind = "pointer_to";
      type.isReference = true;
      type.sourceSpan = spanStartingAt(pointerToken, type.sourceSpan);
    }

    // Get initial value if present (from initializerExpression rule)
    const refAssign = getFirstToken(children.RefAssign) !== undefined;
    const initialValue = this.bindingInitialValue(
      this.buildInitializerExpression(
        getFirstNode(children.initializerExpression),
      ),
      refAssign,
      type.referenceKind === "reference_to",
    );

    const edgeToken = getFirstToken(
      (getFirstNode(children.edgeQualifier)?.children as CstChildren)
        ?.Identifier,
    );

    // Get address if present (AT %IX0.0, or AT Motor_Start for an editor alias)
    let address: string | undefined;
    let addressKind: "direct" | "alias" | undefined;
    let addressSpan: SourceSpan | undefined;
    const atToken = getFirstToken(children.AT);
    if (atToken) {
      const directAddrToken = getFirstToken(children.DirectAddress);
      if (directAddrToken) {
        address = directAddrToken.image;
        addressKind = "direct";
        addressSpan = tokenToSourceSpan(directAddrToken);
      } else {
        // The alias form. `children.Identifier` also holds the declaration's
        // own name(s) when they were lexed as plain identifiers, so take the
        // LAST one: the names are consumed before the AT clause, so the alias
        // is always the most recent identifier in this rule.
        const identifierTokens = children.Identifier;
        if (Array.isArray(identifierTokens) && identifierTokens.length > 0) {
          const aliasToken = identifierTokens[identifierTokens.length - 1];
          if (aliasToken && "image" in aliasToken) {
            address = aliasToken.image;
            addressKind = "alias";
            addressSpan = tokenToSourceSpan(aliasToken);
          }
        }
      }
    }

    // `AT %IW6 : INT;`: the address is its name, until lowerDirectAddresses
    if (
      names.length === 0 &&
      addressKind === "direct" &&
      address &&
      addressSpan
    ) {
      names.push(address.toUpperCase());
      nameSpans.push(addressSpan);
    }

    // Init arguments of an FB instance (feature fb_init)
    const fbInitLists = getFirstNode(children.fbInitArgumentLists);
    const fbInitNodes = getAllNodes(
      fbInitLists !== undefined
        ? (fbInitLists.children as CstChildren).fbInitArguments
        : children.fbInitArguments,
    );
    let fbInitArguments: Argument[] | undefined;
    let fbInitSpan: SourceSpan | undefined;
    let omittedInitArguments: Argument[] | undefined;
    let initTrailingComma: SourceSpan | undefined;
    let emptyInitParens = false;
    for (const [element, fbInitNode] of fbInitNodes.entries()) {
      const fbInitChildren = fbInitNode.children as CstChildren;
      const listNode = getFirstNode(fbInitChildren.argumentList);
      const open = getFirstToken(fbInitChildren.LParen);
      fbInitSpan ??= open
        ? tokenToSourceSpan(open)
        : nodeToSourceSpan(fbInitNode);
      if (listNode !== undefined) {
        const args = this.buildArguments(listNode);
        const omitted = this.buildOmittedArguments(listNode);
        if (fbInitLists !== undefined) {
          for (const arg of [...args, ...omitted]) arg.initElement = element;
        }
        fbInitArguments = [...(fbInitArguments ?? []), ...args];
        if (omitted.length > 0) {
          omittedInitArguments = [...(omittedInitArguments ?? []), ...omitted];
        }
        initTrailingComma ??= this.argumentListTrailingComma(listNode);
      } else if (fbInitLists !== undefined) {
        fbInitArguments ??= [];
      } else {
        emptyInitParens = true;
      }
    }

    // Use conditional spreading for optional properties to comply with exactOptionalPropertyTypes
    return {
      kind: "VarDeclaration",
      sourceSpan: nodeToSourceSpan(node),
      names,
      type,
      ...(initialValue !== undefined ? { initialValue } : {}),
      ...(refAssign ? { refAssign: true as const } : {}),
      ...(edgeToken !== undefined
        ? {
            edge: {
              kind:
                edgeToken.image.toUpperCase() === "R_EDGE"
                  ? ("R_EDGE" as const)
                  : ("F_EDGE" as const),
              span: tokenToSourceSpan(edgeToken),
            },
          }
        : {}),
      ...(address !== undefined ? { address } : {}),
      ...(addressKind !== undefined ? { addressKind } : {}),
      ...(addressSpan !== undefined ? { addressSpan } : {}),
      ...(nameSpans.length > 0 ? { nameSpans } : {}),
      ...(fbInitArguments !== undefined ? { fbInitArguments } : {}),
      ...(fbInitLists !== undefined ? { fbInitLists: fbInitNodes.length } : {}),
      ...(omittedInitArguments !== undefined ? { omittedInitArguments } : {}),
      ...(initTrailingComma !== undefined ? { initTrailingComma } : {}),
      ...(emptyInitParens ? { emptyInitParens: true as const } : {}),
      ...(fbInitSpan !== undefined ? { fbInitSpan } : {}),
    };
  }

  /**
   * `(Idle, Running := 5)` written as a declaration's type. `name` is a
   * placeholder until `lowerInlineTypes` declares the enumeration and names it.
   */
  private buildInlineEnumTypeReference(node: CstNode): TypeReference {
    const children = node.children as CstChildren;
    const sourceSpan = nodeToSourceSpan(node);
    const members = getAllNodes(children.enumMember).map((m) =>
      this.buildEnumMember(m),
    );
    const trailingComma = this.enumTrailingComma(children, members.length);
    return {
      kind: "TypeReference",
      sourceSpan,
      name: INLINE_ENUM_PLACEHOLDER,
      isReference: false,
      referenceKind: "none",
      inlineDefinition: {
        kind: "EnumDefinition",
        sourceSpan,
        members,
        ...(trailingComma !== undefined ? { trailingComma } : {}),
      },
    };
  }

  /**
   * `INT(0..100)` written as a declaration's type. The reference keeps the
   * base type's name until `lowerInlineTypes` declares the subrange, and its
   * span covers the base type and the bounds.
   */
  private buildInlineSubrangeTypeReference(
    baseType: TypeReference,
    boundsNode: CstNode,
    closeParen: IToken,
  ): TypeReference {
    const sourceSpan: SourceSpan = {
      ...baseType.sourceSpan,
      endLine: closeParen.endLine ?? baseType.sourceSpan.endLine,
      endCol: closeParen.endColumn ?? baseType.sourceSpan.endCol,
    };
    const subrange = this.buildSubrangeDefinition(boundsNode, { ...baseType });
    subrange.sourceSpan = sourceSpan;
    return { ...baseType, sourceSpan, inlineDefinition: subrange };
  }

  /**
   * Build a TypeReference from a CST node.
   */
  buildTypeReference(node: CstNode): TypeReference {
    const children = node.children as CstChildren;
    // `REFERENCE TO ARRAY[..]` as a result, an element or a TYPE: refused by the analyzer
    const arrayNode = getFirstNode(children.arrayType);
    const chain = referenceChainOf(children);
    if (arrayNode && chain[chain.length - 1] === "pointer_to") {
      return this.referenceToInlineArray(node, arrayNode, chain);
    }
    if (arrayNode) {
      const type = this.buildInlineArrayTypeReference(arrayNode);
      const refTo =
        getFirstToken(children.REF_TO) !== undefined &&
        getFirstToken(children.REFERENCE_TO) === undefined;
      type.referenceKind = refTo ? "ref_to" : "reference_to";
      type.isReference = true;
      if (refTo) type.misplacedRefToArray = true;
      else type.misplacedReferenceArray = true;
      type.sourceSpan = nodeToSourceSpan(node);
      return type;
    }

    // `Namespace.Type` keeps both names
    const { name, outer, count } = typeNameParts(children);

    const referenceKind: ReferenceKind = chain[0] ?? "none";
    const isReference = referenceKind !== "none";

    // Extract optional parameterized length: STRING(n) / WSTRING(n) / STRING(CONSTANT)
    let maxLength: number | string | undefined;
    const lengthToken = getFirstToken(children.IntegerLiteral);
    if (lengthToken) {
      // An Unsigned_Int may hold underscores (1_0) and, in parentheses, a base (16#20).
      const exact = exactIntegerLiteralValue(lengthToken.image);
      maxLength =
        exact !== undefined ? Number(exact) : parseInt(lengthToken.image, 10);
    } else {
      // Check for identifier-based length (STRING(CONSTANT_NAME))
      // Note: children.Identifier[0] is the type name itself; [1] would be the length constant
      const allIdents = getAllTokens(children.Identifier);
      const lengthAt = count;
      if (allIdents.length > lengthAt) {
        maxLength = allIdents[lengthAt]!.image;
      }
    }

    const result: TypeReference = {
      kind: "TypeReference",
      sourceSpan: nodeToSourceSpan(node),
      name,
      isReference,
      referenceKind,
    };
    if (chain.length > 1) {
      result.referenceChain = chain;
    }
    if (outer.length > 0) result.outerNamespaces = outer;
    const lengthNode = getFirstNode(children.expression);
    if (maxLength !== undefined) {
      result.maxLength = maxLength;
    } else if (lengthNode !== undefined) {
      result.maxLength = UNRESOLVED_LENGTH;
      const length = this.buildExpression(lengthNode);
      if (length !== undefined) result.lengthExpression = length;
    }
    return result;
  }

  /**
   * Build a TypeReference for an inline ARRAY type.
   * For VLA: ARRAY[*] OF INT → name "__VLA_1D_INT"
   * For fixed: ARRAY[1..10] OF INT → name "__INLINE_ARRAY_INT"
   */
  private buildInlineArrayTypeReference(arrayTypeNode: CstNode): TypeReference {
    const arrayChildren = arrayTypeNode.children as CstChildren;

    // Get dimensions to check for variable-length
    const dimNodes = getAllNodes(arrayChildren.arrayDimension);
    const ndims = dimNodes.length;
    let isVLA = false;
    for (const dimNode of dimNodes) {
      const dimChildren = dimNode.children as CstChildren;
      if (getAllTokens(dimChildren.Star).length > 0) {
        isVLA = true;
      }
    }

    // Get element type from nested dataType
    const elementTypeNode = elementDataType(arrayChildren);
    const elementArray = this.buildInlineElement(arrayChildren);
    const enumNode = getFirstNode(arrayChildren.inlineEnumType);
    const elementEnum =
      enumNode && this.buildInlineEnumTypeReference(enumNode).inlineDefinition;
    let elementTypeName = elementArray
      ? INLINE_ARRAY_ELEMENT_PLACEHOLDER
      : elementEnum
        ? INLINE_ENUM_PLACEHOLDER
        : "INT";
    if (elementTypeNode) {
      const elemChildren = elementTypeNode.children as CstChildren;
      const elemNameToken = getFirstToken(elemChildren.Identifier);
      if (elemNameToken) {
        // `Namespace.Type` keeps both names (see buildTypeReference)
        elementTypeName = typeNameParts(elemChildren).name;
      }
    }

    // Create synthetic name based on whether it's VLA or fixed
    const dimSuffix = ndims > 1 ? `${ndims}D` : "1D";
    const name = isVLA
      ? `__VLA_${dimSuffix}_${elementTypeName}`
      : `__INLINE_ARRAY_${elementTypeName}`;

    // For fixed arrays, extract integer bounds from dimension expressions
    let arrayDimensions: Array<{ start: number; end: number }> | undefined;
    // Set when a bound is not an integer this POU can know yet.
    let unresolved: TypeReference["unresolvedArray"];
    if (!isVLA) {
      arrayDimensions = [];
      const written: Array<{ start: Expression; end: Expression }> = [];
      for (const dimNode of dimNodes) {
        const dimChildren = dimNode.children as CstChildren;
        const exprNodes = getAllNodes(dimChildren.expression);
        if (exprNodes.length >= 2) {
          const startVal = this.extractIntegerFromExpression(exprNodes[0]!);
          const endVal = this.extractIntegerFromExpression(exprNodes[1]!);
          const start = this.buildExpression(exprNodes[0]!);
          const end = this.buildExpression(exprNodes[1]!);
          if (
            startVal !== undefined &&
            endVal !== undefined &&
            !calculatesTypedLiteral(start) &&
            !calculatesTypedLiteral(end)
          ) {
            arrayDimensions.push({ start: startVal, end: endVal });
          }
          if (start && end) written.push({ start, end });
        }
      }
      if (
        arrayDimensions.length < dimNodes.length &&
        written.length === dimNodes.length
      ) {
        unresolved = { dimensions: written };
        arrayDimensions = undefined;
      } else if (arrayDimensions.length === 0) {
        arrayDimensions = undefined;
      }
    }

    const result: TypeReference = {
      kind: "TypeReference",
      // The ARRAY type's own span, not the declaration's. It used to take the
      // parent, so `a : ARRAY [0..3] OF INT;` reported a type spanning the
      // whole line — a caller slicing the source by this span got back the
      // declaration instead of the type. Every other TypeReference spans just
      // the type, so this was also inconsistent with itself.
      sourceSpan: nodeToSourceSpan(arrayTypeNode),
      name,
      isReference: false,
      referenceKind: "none",
    };
    if (arrayDimensions) {
      result.arrayDimensions = arrayDimensions;
      result.elementTypeName = elementTypeName;
    }
    if (unresolved) {
      result.unresolvedArray = unresolved;
      result.elementTypeName = elementTypeName;
    }
    if (elementArray) result.elementArray = elementArray;
    if (elementEnum?.kind === "EnumDefinition")
      result.elementEnum = elementEnum;
    if (elementTypeNode) {
      const { outer } = typeNameParts(elementTypeNode.children as CstChildren);
      if (outer.length > 0) result.outerNamespaces = outer;
    }
    // `ARRAY[..] OF REFERENCE TO ARRAY[..]` / `OF REF_TO ARRAY[..]`: refused by the analyzer
    if (
      elementTypeNode !== undefined &&
      elementArray === undefined &&
      getFirstNode((elementTypeNode.children as CstChildren).arrayType)
    ) {
      const elemChildren = elementTypeNode.children as CstChildren;
      if (
        getFirstToken(elemChildren.REF_TO) !== undefined &&
        getFirstToken(elemChildren.REFERENCE_TO) === undefined
      ) {
        result.misplacedRefToArray = true;
      } else {
        result.misplacedReferenceArray = true;
      }
    }
    // Also on an ARRAY[*], whose element type is otherwise only in its name.
    const elementChain = this.elementReferenceChain(elementTypeNode);
    if (elementChain) result.elementReferenceChain = elementChain;
    this.setElementLength(result, elementTypeNode);
    return result;
  }

  /** The STRING / WSTRING length of an array's element type, when written. */
  private setElementLength(
    array: TypeReference,
    elementTypeNode: CstNode | undefined,
  ): void {
    if (!elementTypeNode) return;
    const element = this.buildTypeReference(elementTypeNode);
    if (element.maxLength !== undefined) {
      array.elementMaxLength = element.maxLength;
    }
    if (element.lengthExpression !== undefined) {
      array.elementLengthExpression = element.lengthExpression;
    }
  }

  /**
   * The reference levels of an array's element type (`POINTER TO INT` in
   * `ARRAY[0..3] OF POINTER TO INT`), or undefined for a plain element.
   */
  private elementReferenceChain(
    elementTypeNode: CstNode | undefined,
  ): ReferenceKind[] | undefined {
    if (!elementTypeNode) return undefined;
    const element = this.buildTypeReference(elementTypeNode);
    if (element.referenceKind === "none") return undefined;
    return element.referenceChain ?? [element.referenceKind];
  }

  /**
   * Build a Statement from a CST node.
   */
  buildStatement(node: CstNode): Statement | Statement[] | undefined {
    const children = node.children as CstChildren;

    // Check for different statement types
    if (children.labeledStatement) {
      const labeled = getFirstNode(children.labeledStatement)!;
      const inner = getFirstNode((labeled.children as CstChildren).statement);
      if (inner) {
        const built = this.buildStatement(inner);
        const labelNode = getFirstNode(
          (labeled.children as CstChildren).identifierOrKeyword,
        );
        const labelSpan = labelNode
          ? nodeToSourceSpan(labelNode)
          : nodeToSourceSpan(labeled);
        const first = Array.isArray(built) ? built[0] : built;
        if (first !== undefined) {
          const name = labelNode ? getIdentifierOrKeywordImage(labelNode) : "";
          first.statementLabels = [
            ...(first.statementLabels ?? []),
            { ...labelSpan, name },
          ];
        } else {
          this.orphanStatementLabels.push(labelSpan);
        }
        return built;
      }
    }
    if (children.refAssignStatement) {
      return this.buildRefAssignStatement(
        getFirstNode(children.refAssignStatement)!,
      );
    }
    if (children.assignmentStatement || children.setResetAssignmentStatement) {
      // A chained assignment desugars into multiple statements; a plain one
      // returns a single node so existing single-statement callers still work.
      const stmts = this.buildAssignmentStatement(
        getFirstNode(children.assignmentStatement) ??
          getFirstNode(children.setResetAssignmentStatement)!,
      );
      return single(stmts);
    }
    if (children.ifStatement) {
      return this.buildIfStatement(getFirstNode(children.ifStatement)!);
    }
    if (children.forStatement) {
      return this.buildForStatement(getFirstNode(children.forStatement)!);
    }
    if (children.whileStatement) {
      return this.buildWhileStatement(getFirstNode(children.whileStatement)!);
    }
    if (children.repeatStatement) {
      return this.buildRepeatStatement(getFirstNode(children.repeatStatement)!);
    }
    if (children.caseStatement) {
      return this.buildCaseStatement(getFirstNode(children.caseStatement)!);
    }
    if (children.exitStatement) {
      return this.buildExitStatement(getFirstNode(children.exitStatement)!);
    }
    if (children.continueStatement) {
      return this.buildContinueStatement(
        getFirstNode(children.continueStatement)!,
      );
    }
    if (children.returnStatement) {
      return this.buildReturnStatement(getFirstNode(children.returnStatement)!);
    }
    if (children.externalCodePragma) {
      return this.buildExternalCodePragma(
        getFirstNode(children.externalCodePragma)!,
      );
    }
    if (children.deleteStatement) {
      return this.buildDeleteStatement(getFirstNode(children.deleteStatement)!);
    }
    if (children.callResultWriteStatement) {
      const stmtNode = getFirstNode(children.callResultWriteStatement)!;
      const stmt = stmtNode.children as CstChildren;
      const buildTarget = (): Expression =>
        this.buildCallResultTarget(getFirstNode(stmt.callResultTarget)!) ??
        this.createDummyLiteral(stmtNode);
      const sourceSpan = nodeToSourceSpan(stmtNode);
      const valueNode = getFirstNode(stmt.expression);
      const value =
        (valueNode ? this.buildExpression(valueNode) : undefined) ??
        this.createDummyLiteral(stmtNode);
      const setReset = getFirstNode(stmt.setResetAssignOperator);
      if (setReset !== undefined) {
        return this.buildCallResultSetReset(
          setReset,
          buildTarget(),
          value,
          sourceSpan,
        );
      }
      if (stmt.RefAssign) {
        return {
          kind: "RefAssignStatement",
          sourceSpan,
          target: buildTarget(),
          source: value,
        };
      }
      return single(this.buildAssignments(stmtNode, buildTarget, value));
    }
    if (children.functionCallStatement) {
      return this.buildFunctionCallStatement(
        getFirstNode(children.functionCallStatement)!,
      );
    }
    if (children.callSelectorStatement) {
      const stmtNode = getFirstNode(children.callSelectorStatement)!;
      const call = this.buildPrimaryExpression(
        getFirstNode((stmtNode.children as CstChildren).callResultTarget)!,
      );
      // The parser's gate lets only a statement ending with a call through.
      if (
        call?.kind === "FunctionCallExpression" ||
        call?.kind === "MethodCallExpression"
      ) {
        return {
          kind: "FunctionCallStatement",
          sourceSpan: nodeToSourceSpan(stmtNode),
          call,
        };
      }
    }
    if (children.instanceCallStatement) {
      return this.buildInstanceCallStatement(
        getFirstNode(children.instanceCallStatement)!,
      );
    }
    if (children.methodCallStatement) {
      return this.buildMethodCallStatement(
        getFirstNode(children.methodCallStatement)!,
      );
    }
    if (children.memberChainCallStatement) {
      const stmtNode = getFirstNode(children.memberChainCallStatement)!;
      const callNode = getFirstNode(
        (stmtNode.children as CstChildren).memberChainCall,
      )!;
      return {
        kind: "FunctionCallStatement",
        sourceSpan: nodeToSourceSpan(stmtNode),
        call: this.buildMemberChainCall(callNode),
      };
    }
    if (children.thisBodyCallStatement) {
      const call = getFirstNode(children.thisBodyCallStatement)!;
      const parts = call.children as CstChildren;
      const args = getFirstNode(parts.argumentList);
      // As `p^(args)`: `THIS` names the instance, `THIS^` is the vendor spelling
      const caret = parts.Caret ? { bareCaret: true as const } : {};
      return {
        kind: "FunctionCallStatement",
        sourceSpan: nodeToSourceSpan(call),
        call: this.withOmittedArguments(
          {
            kind: "FunctionCallExpression",
            sourceSpan: nodeToSourceSpan(call),
            functionName: "THIS",
            instance: {
              kind: "VariableExpression",
              sourceSpan: nodeToSourceSpan(call),
              name: "THIS",
              subscripts: [],
              fieldAccess: [],
              isDereference: true,
              ...caret,
            },
            arguments: this.buildArguments(args),
          },
          args,
        ),
      };
    }
    if (children.thisStatement) {
      return this.buildThisStatement(getFirstNode(children.thisStatement)!);
    }
    if (children.superCallStatement) {
      return this.buildSuperCallStatement(
        getFirstNode(children.superCallStatement)!,
      );
    }
    if (children.assertCall) {
      return this.buildAssertCall(getFirstNode(children.assertCall)!);
    }
    if (children.mockStatement) {
      return this.buildMockStatement(getFirstNode(children.mockStatement)!);
    }
    if (children.mockVerifyStatement) {
      return this.buildMockVerifyStatement(
        getFirstNode(children.mockVerifyStatement)!,
      );
    }
    if (children.advanceTimeStatement) {
      return this.buildAdvanceTimeStatement(
        getFirstNode(children.advanceTimeStatement)!,
      );
    }

    return undefined;
  }

  /**
   * Build a RefAssignStatement from a CST node.
   */
  buildRefAssignStatement(node: CstNode): RefAssignStatement {
    const children = node.children as CstChildren;
    const variableNodes = getAllNodes(children.variable);

    const target = variableNodes[0]
      ? this.buildVariableExpression(variableNodes[0])
      : this.createDummyVariable(node);
    const source = this.buildRefSource(children, node, variableNodes[1]);

    return {
      kind: "RefAssignStatement",
      sourceSpan: nodeToSourceSpan(node),
      target,
      source,
    };
  }

  /**
   * Build an AssignmentStatement from a CST node.
   */
  buildAssignmentStatement(node: CstNode): AssignmentStatement[] {
    const children = node.children as CstChildren;
    const exprNode = getFirstNode(children.expression);
    const value =
      (exprNode ? this.buildExpression(exprNode) : undefined) ??
      this.createDummyLiteral(node);
    const setResetNode = getFirstNode(children.setResetAssignOperator);
    if (setResetNode !== undefined) {
      const targetNode = getFirstNode(children.variable);
      return [
        this.buildSetReset(
          node,
          setResetNode,
          () =>
            (targetNode
              ? this.buildVariableExpression(targetNode)
              : undefined) ?? this.createDummyVariable(node),
          value,
        ),
      ];
    }

    const targetNode = getFirstNode(children.variable);
    return this.buildAssignments(
      node,
      () =>
        (targetNode ? this.buildVariableExpression(targetNode) : undefined) ??
        this.createDummyVariable(node),
      value,
    );
  }

  /**
   * The assignment of `value` to the target `first` builds, then to those of
   * the `assignTargetTail`s of `node` (`a := b := x;`). A chain becomes stores
   * from right to left, each reading the target to its right back:
   *   tn := expr;  t(n-1) := tn;  ...  t0 := t1;
   */
  private buildAssignments(
    node: CstNode,
    first: () => Expression,
    value: Expression,
  ): AssignmentStatement[] {
    const children = node.children as CstChildren;
    const sourceSpan = nodeToSourceSpan(node);
    const targets = [
      first,
      ...getAllNodes(children.assignTargetTail).map(
        (tail) => (): Expression => this.buildTailTarget(tail),
      ),
    ];
    if (targets.length === 1) {
      return [
        {
          kind: "AssignmentStatement",
          sourceSpan,
          target: first(),
          value,
          ...this.attemptMark(children),
        },
      ];
    }
    const out: AssignmentStatement[] = [];
    let stored: Expression | undefined;
    for (let i = targets.length - 1; i >= 0; i--) {
      const target = targets[i]!();
      const read =
        stored === undefined
          ? value
          : { ...targets[i + 1]!(), made: "copy" as const };
      if (stored !== undefined) this.shareIndices(stored, read);
      out.push({
        kind: "AssignmentStatement",
        sourceSpan,
        target,
        value: read,
        chained: true,
        ...(i > 0 ? { made: "node" as const } : {}),
        ...(stored !== undefined ? { readsTarget: true as const } : {}),
      });
      stored = target;
    }
    return out;
  }

  /** The target of an `assignTargetTail`: a variable, or a path from THIS, SUPER or a call. */
  private buildTailTarget(tail: CstNode): Expression {
    const children = tail.children as CstChildren;
    const variable = getFirstNode(children.variable);
    const path = getFirstNode(children.callResultTarget);
    return (
      (path
        ? this.buildCallResultTarget(path)
        : variable && this.buildVariableExpression(variable)) ??
      this.createDummyVariable(tail)
    );
  }

  /** A `callResultTarget` as written to: `F()` is the variable a returned REFERENCE TO refers to. */
  private buildCallResultTarget(node: CstNode): Expression | undefined {
    const built = this.buildPrimaryExpression(node);
    return built?.kind === "FunctionCallExpression" ||
      built?.kind === "MethodCallExpression"
      ? wholeCallResult(built)
      : built;
  }

  /** The mark of an assignment written `?=`. */
  private attemptMark(
    children: CstChildren,
  ): Pick<AssignmentStatement, "attempt"> {
    return children.AssignAttempt ? { attempt: true } : {};
  }

  /** Numbers given by {@link shareIndices}. */
  private sharedIndexCount = 0;

  /**
   * `f.M().b S= v`: the value first, then the call once, and a store only
   * when the value is TRUE: `IF v THEN f.M().b := TRUE; ELSE f.M(); END_IF`.
   */
  private buildCallResultSetReset(
    operator: CstNode,
    target: Expression,
    value: Expression,
    sourceSpan: SourceSpan,
  ): Statement {
    const set =
      getAllTokens(
        (operator.children as CstChildren).Identifier,
      )[0]?.image.toUpperCase() === "S";
    const bool = (b: boolean): LiteralExpression => ({
      kind: "LiteralExpression",
      sourceSpan: value.sourceSpan,
      made: "copy",
      literalType: "BOOL",
      value: b,
      rawValue: b ? "TRUE" : "FALSE",
    });
    const store: AssignmentStatement = {
      kind: "AssignmentStatement",
      sourceSpan,
      target,
      value: bool(set),
      setReset: set ? "S" : "R",
    };
    const call =
      target.kind === "CallResultAccessExpression"
        ? structuredClone(target.call)
        : undefined;
    // An index with a call runs too: `f.M().a[N()]` is read, not stored
    const readsIndex =
      target.kind === "CallResultAccessExpression" &&
      target.accessChain.some(
        (step) =>
          step.kind === "subscript" &&
          step.indices.some((i) => i.kind !== "LiteralExpression"),
      );
    // S= takes the numbers 0 and 1 too
    const number =
      value.kind === "LiteralExpression" && value.literalType === "INT"
        ? value.value
        : undefined;
    return {
      kind: "IfStatement",
      sourceSpan,
      condition: number === 0 || number === 1 ? bool(number === 1) : value,
      thenStatements: [store],
      elsifClauses: [],
      elseStatements: readsIndex
        ? [
            {
              kind: "IfStatement",
              sourceSpan,
              made: "copy",
              condition: structuredClone(target),
              thenStatements: [],
              elsifClauses: [],
              elseStatements: [],
            },
          ]
        : call === undefined
          ? []
          : [
              {
                kind: "FunctionCallStatement",
                sourceSpan,
                made: "copy",
                call,
              },
            ],
    };
  }

  /** `target S= value` as `target := target OR value`, `R=` as `target AND NOT value`. */
  private buildSetReset(
    node: CstNode,
    operator: CstNode,
    buildTarget: () => Expression,
    value: Expression,
  ): AssignmentStatement {
    const set =
      getAllTokens(
        (operator.children as CstChildren).Identifier,
      )[0]?.image.toUpperCase() === "S";
    const sourceSpan = nodeToSourceSpan(node);
    const read = { ...buildTarget(), made: "copy" as const };
    const target = buildTarget();
    this.shareIndices(target, read);
    const valueExpr: BinaryExpression = set
      ? {
          kind: "BinaryExpression",
          sourceSpan,
          made: "node",
          operator: "OR",
          left: read,
          right: value,
        }
      : {
          kind: "BinaryExpression",
          sourceSpan,
          made: "node",
          operator: "AND",
          left: read,
          right: {
            kind: "UnaryExpression",
            sourceSpan,
            made: "node",
            operator: "NOT",
            // Code generation writes only the parentheses the tree holds
            operand: {
              kind: "ParenthesizedExpression",
              sourceSpan: value.sourceSpan,
              expression: value,
            },
          } satisfies UnaryExpression,
        };
    return {
      kind: "AssignmentStatement",
      sourceSpan,
      target,
      value: valueExpr,
      setReset: set ? "S" : "R",
    };
  }

  /**
   * Mark the calls two copies of one target start with, and their indices, to
   * be computed once. A name may be a PROPERTY: code generation leaves out
   * the indices that run no code.
   */
  private shareIndices(target: Expression, copy: Expression): void {
    if (
      target.kind === "CallResultAccessExpression" &&
      copy.kind === "CallResultAccessExpression"
    ) {
      target.call.computedOnce = copy.call.computedOnce = ++this
        .sharedIndexCount;
    }
    const indices = (e: Expression): Expression[] =>
      e.kind !== "VariableExpression" && e.kind !== "CallResultAccessExpression"
        ? []
        : e.accessChain !== undefined
          ? e.accessChain.flatMap((s) =>
              s.kind === "subscript" ? s.indices : [],
            )
          : e.kind === "VariableExpression"
            ? e.subscripts
            : [];
    const copies = indices(copy);
    for (const [i, index] of indices(target).entries()) {
      const other = copies[i];
      if (other === undefined || index.kind === "LiteralExpression") {
        continue;
      }
      index.computedOnce = other.computedOnce = ++this.sharedIndexCount;
    }
  }

  /**
   * The `END_x` keyword of a structured statement that has no `;` after it.
   */
  private unterminatedEnd(
    children: CstChildren,
    keyword: string,
  ): { unterminated: UnterminatedEnd } | Record<string, never> {
    if (children.Semicolon !== undefined) return {};
    const token = getAllTokens(children[keyword])[0];
    return token
      ? { unterminated: { keyword, sourceSpan: tokenToSourceSpan(token) } }
      : {};
  }

  /**
   * Build an IfStatement from a CST node.
   */
  buildIfStatement(node: CstNode): IfStatement {
    const children = node.children as CstChildren;

    // expressions: [0] = IF condition, [1..] = ELSIF conditions
    const expressions = getAllNodes(children.expression);
    const condition = expressions[0]
      ? this.buildExpression(expressions[0])
      : this.createDummyLiteral(node);

    // statementLists: [0] = THEN body, [1..n] = ELSIF bodies, [n+1] = ELSE body (if present)
    const statementLists = getAllNodes(children.statementList);
    const thenStatements = this.extractStatementsFromList(statementLists[0]);

    // ELSIF clauses
    const elsifTokens = getAllTokens(children.ELSIF);
    const elsifClauses: ElsifClause[] = [];
    for (let i = 0; i < elsifTokens.length; i++) {
      const elsifCondition =
        (expressions[i + 1]
          ? this.buildExpression(expressions[i + 1]!)
          : undefined) ?? this.createDummyLiteral(node);
      const elsifStatements = this.extractStatementsFromList(
        statementLists[i + 1],
      );
      const last = statementLists[i + 1] ?? expressions[i + 1];
      const keyword = tokenToSourceSpan(elsifTokens[i]!);
      const end = last !== undefined ? spanOfNode(last) : keyword;
      elsifClauses.push({
        kind: "ElsifClause",
        // An empty statement list has no end of its own
        sourceSpan:
          end.endLine >= keyword.endLine
            ? { ...keyword, endLine: end.endLine, endCol: end.endCol }
            : keyword,
        condition: elsifCondition,
        statements: elsifStatements,
      });
    }

    // ELSE body (last statementList if ELSE token is present)
    const elseTokens = getAllTokens(children.ELSE);
    const elseStatements =
      elseTokens.length > 0
        ? this.extractStatementsFromList(statementLists[elsifTokens.length + 1])
        : [];

    return {
      kind: "IfStatement",
      sourceSpan: nodeToSourceSpan(node),
      condition: condition!,
      thenStatements,
      elsifClauses,
      elseStatements,
      ...this.unterminatedEnd(children, "END_IF"),
    };
  }

  /**
   * Build a ForStatement from a CST node.
   */
  buildForStatement(node: CstNode): Statement | Statement[] {
    const children = node.children as CstChildren;
    const identifiers = getAllTokens(children.Identifier);
    const controlVariable = identifiers[0]?.image ?? "i";

    const expressions = getAllNodes(children.expression);
    const permissiveEnd =
      getAllTokens(children.Assign).length > 1 && expressions.length >= 3;
    const startExpr = expressions[0]
      ? this.buildExpression(expressions[0])
      : undefined;
    const endExpr = expressions[1]
      ? this.buildExpression(expressions[1])
      : undefined;
    const endValue = permissiveEnd
      ? this.buildExpression(expressions[2]!)
      : undefined;
    const stepExpr = permissiveEnd
      ? expressions[3]
        ? this.buildExpression(expressions[3])
        : undefined
      : expressions[2]
        ? this.buildExpression(expressions[2])
        : undefined;

    const stmtListNode = getFirstNode(children.statementList);
    const body = this.extractStatementsFromList(stmtListNode);
    const writtenStatements = stmtListNode
      ? getAllNodes((stmtListNode.children as CstChildren).statement).length
      : 0;

    // Use conditional spreading for optional step to comply with exactOptionalPropertyTypes
    const forStmt: ForStatement = {
      kind: "ForStatement",
      sourceSpan: nodeToSourceSpan(node),
      controlVariable,
      start: startExpr ?? this.createDummyLiteral(node),
      end: endExpr ?? this.createDummyLiteral(node),
      body,
      ...(stepExpr !== undefined ? { step: stepExpr } : {}),
      ...(body.length === 0 && writtenStatements > 0
        ? { emptyStatementBody: true as const }
        : {}),
      ...this.unterminatedEnd(children, "END_FOR"),
    };
    const target = this.forTarget(children, identifiers[0]);
    const loop: Statement[] =
      target === undefined ? [forStmt] : writeOutFor(forStmt, target);
    if (permissiveEnd && endExpr !== undefined && endValue !== undefined) {
      const init: AssignmentStatement = {
        kind: "AssignmentStatement",
        sourceSpan: endExpr.sourceSpan,
        made: "node",
        target: { ...structuredClone(endExpr), made: "copy" },
        value: endValue,
        permissiveForEnd: true,
      };
      return [init, ...loop];
    }
    return loop.length === 1 ? forStmt : loop;
  }

  /** The control variable of a FOR written with a path: `s.a`, `ar[1]`, `p^` or `THIS^.a`. */
  private forTarget(
    children: CstChildren,
    name: IToken | undefined,
  ): VariableExpression | undefined {
    const stepsNode = getFirstNode(children.memberSteps);
    const own = getFirstToken(children.THIS);
    if (stepsNode === undefined && own === undefined) return undefined;
    const steps = stepsNode
      ? this.buildAccessChain(stepsNode.children as CstChildren, 0)
      : [];
    const first = tokenToSourceSpan((own ?? name)!);
    const last = stepsNode ? nodeToSourceSpan(stepsNode) : first;
    const sourceSpan = {
      ...first,
      endLine: last.endLine,
      endCol: last.endCol,
    };
    if (own !== undefined) {
      const caret = steps[0]?.kind === "dereference";
      const [member, ...rest] = caret ? steps.slice(1) : steps;
      if (member?.kind === "field") {
        return {
          ...this.selfAccessVariable("THIS", member.name, rest, sourceSpan),
          ...(caret ? { selfCaret: true as const } : {}),
        };
      }
    }
    return {
      kind: "VariableExpression",
      sourceSpan,
      name: (own ?? name)!.image,
      subscripts: steps.flatMap((s) =>
        s.kind === "subscript" ? s.indices : [],
      ),
      fieldAccess: steps.flatMap((s) => (s.kind === "field" ? [s.name] : [])),
      isDereference: steps.some((s) => s.kind === "dereference"),
      accessChain: steps,
    };
  }

  /**
   * Build a WhileStatement from a CST node.
   */
  buildWhileStatement(node: CstNode): WhileStatement {
    const children = node.children as CstChildren;
    const exprNode = getFirstNode(children.expression);
    const condition = exprNode
      ? this.buildExpression(exprNode)
      : this.createDummyLiteral(node);

    const stmtListNode = getFirstNode(children.statementList);
    const body = this.extractStatementsFromList(stmtListNode);

    return {
      kind: "WhileStatement",
      sourceSpan: nodeToSourceSpan(node),
      condition: condition!,
      body,
      ...this.unterminatedEnd(children, "END_WHILE"),
    };
  }

  /**
   * Build a RepeatStatement from a CST node.
   */
  buildRepeatStatement(node: CstNode): RepeatStatement {
    const children = node.children as CstChildren;
    const exprNode = getFirstNode(children.expression);
    const condition = exprNode
      ? this.buildExpression(exprNode)
      : this.createDummyLiteral(node);

    const stmtListNode = getFirstNode(children.statementList);
    const body = this.extractStatementsFromList(stmtListNode);

    return {
      kind: "RepeatStatement",
      sourceSpan: nodeToSourceSpan(node),
      body,
      condition: condition!,
      ...this.unterminatedEnd(children, "END_REPEAT"),
    };
  }

  /**
   * Build a CaseStatement from a CST node.
   */
  buildCaseStatement(node: CstNode): CaseStatement {
    const children = node.children as CstChildren;
    const exprNode = getFirstNode(children.expression);
    const selector = exprNode
      ? this.buildExpression(exprNode)
      : this.createDummyLiteral(node);

    // Case elements
    const cases: CaseElement[] = [];
    for (const caseNode of getAllNodes(children.caseElement)) {
      cases.push(this.buildCaseElement(caseNode));
    }

    // ELSE body
    const elseTokens = getAllTokens(children.ELSE);
    let elseStatements: Statement[] = [];
    if (elseTokens.length > 0) {
      const stmtListNode =
        getFirstNode(children.statementList) ??
        getFirstNode(children.caseStatementList);
      elseStatements = this.extractStatementsFromList(stmtListNode);
    }

    return {
      kind: "CaseStatement",
      sourceSpan: nodeToSourceSpan(node),
      selector: selector!,
      cases,
      elseStatements,
      ...this.unterminatedEnd(children, "END_CASE"),
    };
  }

  /**
   * Build a CaseElement from a CST node.
   */
  buildCaseElement(node: CstNode): CaseElement {
    const children = node.children as CstChildren;

    // Labels
    const labels: CaseLabel[] = [];
    for (const labelNode of getAllNodes(children.caseLabel)) {
      labels.push(this.buildCaseLabel(labelNode));
    }

    // Statements (uses caseStatementList rule which has GATE to stop at case labels)
    const stmtListNode =
      getFirstNode(children.caseStatementList) ??
      getFirstNode(children.statementList);
    const statements = this.extractStatementsFromList(stmtListNode);

    return {
      kind: "CaseElement",
      sourceSpan: nodeToSourceSpan(node),
      labels,
      statements,
    };
  }

  /**
   * Build a CaseLabel from a CST node.
   */
  buildCaseLabel(node: CstNode): CaseLabel {
    const children = node.children as CstChildren;
    const expressions = getAllNodes(children.expression);
    const start = expressions[0]
      ? this.buildExpression(expressions[0])
      : this.createDummyLiteral(node);
    const end = expressions[1]
      ? this.buildExpression(expressions[1])
      : undefined;

    return {
      kind: "CaseLabel",
      sourceSpan: nodeToSourceSpan(node),
      start: start!,
      ...(end !== undefined ? { end } : {}),
    };
  }

  /**
   * Build an ExitStatement from a CST node.
   */
  buildExitStatement(node: CstNode): ExitStatement {
    return {
      kind: "ExitStatement",
      sourceSpan: nodeToSourceSpan(node),
    };
  }

  /**
   * Build a ContinueStatement from a CST node.
   */
  buildContinueStatement(node: CstNode): ContinueStatement {
    return {
      kind: "ContinueStatement",
      sourceSpan: nodeToSourceSpan(node),
    };
  }

  /**
   * Build a ReturnStatement from a CST node.
   */
  buildReturnStatement(node: CstNode): ReturnStatement | IfStatement {
    const ret: ReturnStatement = {
      kind: "ReturnStatement",
      sourceSpan: nodeToSourceSpan(node),
    };
    // `RETURN (cond);` is `IF cond THEN RETURN; END_IF;` (feature conditional_return).
    const children = node.children as CstChildren;
    const conditionNode = getFirstNode(children.expression);
    const inner = conditionNode && this.buildExpression(conditionNode);
    const open = getFirstToken(children.LParen);
    const close = getFirstToken(children.RParen);
    if (!inner || !open || !close) return ret;
    const start = tokenToSourceSpan(open);
    const end = tokenToSourceSpan(close);
    return {
      kind: "IfStatement",
      sourceSpan: ret.sourceSpan,
      condition: {
        kind: "ParenthesizedExpression",
        sourceSpan: { ...start, endLine: end.endLine, endCol: end.endCol },
        expression: inner,
      },
      thenStatements: [ret],
      elsifClauses: [],
      elseStatements: [],
      conditionalReturn: ret.sourceSpan,
    };
  }

  /**
   * Build an ExternalCodePragma from a CST node.
   * Extracts the raw C/C++ code from the {external ...} pragma.
   */
  buildExternalCodePragma(node: CstNode): ExternalCodePragma {
    const children = node.children as CstChildren;
    const token = getFirstToken(children.ExternalPragma);

    // Extract code content from the pragma token
    // Token format: {external ... }
    let code = "";
    if (token) {
      const raw = token.image;
      // Find the position after "external" keyword and skip whitespace
      const externalKeywordEnd = raw.toLowerCase().indexOf("external") + 8;
      // Remove opening {external and closing }
      code = raw.substring(externalKeywordEnd, raw.length - 1).trim();
    }

    return {
      kind: "ExternalCodePragma",
      sourceSpan: token ? tokenToSourceSpan(token) : nodeToSourceSpan(node),
      code,
    };
  }

  /**
   * Build an Expression from a CST node.
   */
  buildExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    // Check for different expression types
    if (children.orExpression) {
      return this.buildOrExpression(getFirstNode(children.orExpression)!);
    }
    if (children.literal) {
      return this.buildLiteralExpression(getFirstNode(children.literal)!);
    }
    if (children.variable) {
      return this.buildVariableExpression(getFirstNode(children.variable)!);
    }

    // Try to build from the node itself
    return this.buildOrExpression(node);
  }

  /**
   * Build an OR expression (handles binary operators).
   */
  buildOrExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    // Check for XOR expressions
    const xorExprs = getAllNodes(children.xorExpression);
    if (xorExprs.length === 0) {
      // Try other expression types
      return this.buildXorExpression(node);
    }

    const firstXorExpr = xorExprs[0];
    if (!firstXorExpr) return undefined;
    let left = this.buildXorExpression(firstXorExpr);
    if (!left) return undefined;

    const sourceSpan = nodeToSourceSpan(node);
    const ops = sortedOperators(children, [
      ["OR", "OR"],
      ["OR_ELSE", "OR_ELSE"],
    ]);
    for (let i = 1; i < xorExprs.length; i++) {
      const xorExpr = xorExprs[i];
      if (!xorExpr) continue;
      const right = this.buildXorExpression(xorExpr);
      if (!right) continue;

      left = {
        kind: "BinaryExpression",
        sourceSpan,
        operator: ops[i - 1] ?? "OR",
        left,
        right,
      };
    }

    return left;
  }

  /**
   * Build an XOR expression.
   */
  buildXorExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    const andExprs = getAllNodes(children.andExpression);
    if (andExprs.length === 0) {
      return this.buildAndExpression(node);
    }

    const firstAndExpr = andExprs[0];
    if (!firstAndExpr) return undefined;
    let left = this.buildAndExpression(firstAndExpr);
    if (!left) return undefined;

    const sourceSpan = nodeToSourceSpan(node);
    for (let i = 1; i < andExprs.length; i++) {
      const andExpr = andExprs[i];
      if (!andExpr) continue;
      const right = this.buildAndExpression(andExpr);
      if (!right) continue;

      left = {
        kind: "BinaryExpression",
        sourceSpan,
        operator: "XOR" as BinaryOperator,
        left,
        right,
      };
    }

    return left;
  }

  /**
   * Build an AND expression.
   */
  buildAndExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    const compExprs = getAllNodes(children.comparisonExpression);
    if (compExprs.length === 0) {
      return this.buildComparisonExpression(node);
    }

    const firstCompExpr = compExprs[0];
    if (!firstCompExpr) return undefined;
    let left = this.buildComparisonExpression(firstCompExpr);
    if (!left) return undefined;

    const sourceSpan = nodeToSourceSpan(node);
    const ops = sortedOperators(children, [
      ["AND", "AND"],
      ["AND_THEN", "AND_THEN"],
      ["Ampersand", "AND"],
    ]);
    for (let i = 1; i < compExprs.length; i++) {
      const compExpr = compExprs[i];
      if (!compExpr) continue;
      const right = this.buildComparisonExpression(compExpr);
      if (!right) continue;

      left = {
        kind: "BinaryExpression",
        sourceSpan,
        operator: ops[i - 1] ?? "AND",
        left,
        right,
      };
    }

    return left;
  }

  /**
   * Build a comparison expression: relational operands joined by `=`/`<>`,
   * folded left-associatively (Annex A grouping).
   */
  buildComparisonExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;
    const operands = getAllNodes(children.relationalExpression);
    if (operands.length === 0) {
      return this.buildRelationalExpression(node);
    }
    const ops = sortedOperators(children, [
      ["Equal", "="],
      ["NotEqual", "<>"],
    ]);
    return this.foldComparisonChain(operands, ops, (n) =>
      this.buildRelationalExpression(n),
    );
  }

  /**
   * Build a relational expression: additive operands joined by `<`, `>`,
   * `<=`, `>=`, folded left-associatively.
   */
  buildRelationalExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;
    const operands = getAllNodes(children.addExpression);
    if (operands.length === 0) {
      return this.buildAddExpression(node);
    }
    const ops = sortedOperators(children, [
      ["Less", "<"],
      ["Greater", ">"],
      ["LessEqual", "<="],
      ["GreaterEqual", ">="],
    ]);
    return this.foldComparisonChain(operands, ops, (n) =>
      this.buildAddExpression(n),
    );
  }

  /**
   * Fold `operands[0] op operands[1] op ...` into a left-nested tree. Each
   * node spans its first operand to its last, so a chain link reports its
   * own range rather than the whole chain's.
   */
  private foldComparisonChain(
    operands: CstNode[],
    ops: BinaryOperator[],
    build: (n: CstNode) => Expression | undefined,
  ): Expression | undefined {
    const first = operands[0];
    if (!first) return undefined;
    let left = build(first);
    if (!left) return undefined;

    for (let i = 1; i < operands.length; i++) {
      const operand = operands[i];
      if (!operand) continue;
      const right = build(operand);
      if (!right) continue;

      left = {
        kind: "BinaryExpression",
        sourceSpan: spanBetween(first, operand),
        operator: ops[i - 1] ?? "=",
        left,
        right,
      };
    }

    return left;
  }

  /**
   * Build an addition expression.
   */
  buildAddExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    const mulExprs = getAllNodes(children.mulExpression);
    if (mulExprs.length === 0) {
      return this.buildMulExpression(node);
    }

    const firstMulExpr = mulExprs[0];
    if (!firstMulExpr) return undefined;
    let left = this.buildMulExpression(firstMulExpr);
    if (!left) return undefined;

    // Collect all add/sub operator tokens, sorted by position
    const opTokens: Array<{ offset: number; op: BinaryOperator }> = [];
    for (const tok of getAllTokens(children.Plus)) {
      opTokens.push({ offset: tok.startOffset ?? 0, op: "+" });
    }
    for (const tok of getAllTokens(children.Minus)) {
      opTokens.push({ offset: tok.startOffset ?? 0, op: "-" });
    }
    opTokens.sort((a, b) => a.offset - b.offset);

    const sourceSpan = nodeToSourceSpan(node);
    for (let i = 1; i < mulExprs.length; i++) {
      const mulExpr = mulExprs[i];
      if (!mulExpr) continue;
      const right = this.buildMulExpression(mulExpr);
      if (!right) continue;

      const op = opTokens[i - 1]?.op ?? "+";
      left = {
        kind: "BinaryExpression",
        sourceSpan,
        operator: op,
        left,
        right,
      };
    }

    return left;
  }

  /**
   * Build a multiplication expression.
   */
  buildMulExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    const powerExprs = getAllNodes(children.powerExpression);
    if (powerExprs.length === 0) {
      return this.buildPowerExpression(node);
    }

    const firstPowerExpr = powerExprs[0];
    if (!firstPowerExpr) return undefined;
    let left = this.buildPowerExpression(firstPowerExpr);
    if (!left) return undefined;

    // Collect all mul/div/mod operator tokens, sorted by position
    const opTokens: Array<{ offset: number; op: BinaryOperator }> = [];
    for (const tok of getAllTokens(children.Star)) {
      opTokens.push({ offset: tok.startOffset ?? 0, op: "*" });
    }
    for (const tok of getAllTokens(children.Slash)) {
      opTokens.push({ offset: tok.startOffset ?? 0, op: "/" });
    }
    for (const tok of getAllTokens(children.MOD)) {
      opTokens.push({ offset: tok.startOffset ?? 0, op: "MOD" });
    }
    opTokens.sort((a, b) => a.offset - b.offset);

    const sourceSpan = nodeToSourceSpan(node);
    for (let i = 1; i < powerExprs.length; i++) {
      const powerExpr = powerExprs[i];
      if (!powerExpr) continue;
      const right = this.buildPowerExpression(powerExpr);
      if (!right) continue;

      const op = opTokens[i - 1]?.op ?? "*";
      left = {
        kind: "BinaryExpression",
        sourceSpan,
        operator: op,
        left,
        right,
      };
    }

    return left;
  }

  /**
   * Build a power expression.
   */
  buildPowerExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    const unaryExprs = getAllNodes(children.unaryExpression);
    if (unaryExprs.length === 0) {
      return this.buildUnaryExpression(node);
    }

    const firstUnaryExpr = unaryExprs[0];
    if (!firstUnaryExpr) return undefined;
    let left = this.buildUnaryExpression(firstUnaryExpr);
    if (!left) return undefined;

    const sourceSpan = nodeToSourceSpan(node);
    for (let i = 1; i < unaryExprs.length; i++) {
      const unaryExpr = unaryExprs[i];
      if (!unaryExpr) continue;
      const right = this.buildUnaryExpression(unaryExpr);
      if (!right) continue;

      left = {
        kind: "BinaryExpression",
        sourceSpan,
        operator: "**" as BinaryOperator,
        left,
        right,
      };
    }

    return left;
  }

  /**
   * Build a unary expression.
   */
  buildUnaryExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    // Check for unary operators
    if (children.NOT) {
      const operand = this.buildPrimaryExpression(node);
      if (operand) {
        return {
          kind: "UnaryExpression",
          sourceSpan: nodeToSourceSpan(node),
          operator: "NOT" as UnaryOperator,
          operand,
        };
      }
    }

    if (children.Minus) {
      const operand = this.buildPrimaryExpression(node);
      if (operand) {
        return {
          kind: "UnaryExpression",
          sourceSpan: nodeToSourceSpan(node),
          operator: "-" as UnaryOperator,
          operand,
        };
      }
    }

    if (children.Plus) {
      const operand = this.buildPrimaryExpression(node);
      if (operand) {
        return {
          kind: "UnaryExpression",
          sourceSpan: nodeToSourceSpan(node),
          operator: "+" as UnaryOperator,
          operand,
        };
      }
    }

    return this.buildPrimaryExpression(node);
  }

  /**
   * Build a primary expression.
   */
  buildPrimaryExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    const enumToken = getFirstToken(children.EnumLiteral);
    if (enumToken) {
      return this.buildEnumLiteralExpression(enumToken);
    }
    const qualifiedEnum = getFirstNode(children.qualifiedEnumLiteral);
    if (qualifiedEnum) {
      return this.buildQualifiedEnumLiteral(qualifiedEnum);
    }

    // Check for literal
    if (children.literal) {
      return this.buildLiteralExpression(getFirstNode(children.literal)!);
    }

    // Check for REF(variable) expression
    if (children.refExpression) {
      return this.buildRefExpression(getFirstNode(children.refExpression)!);
    }

    // Check for DREF(expression) expression
    if (children.drefExpression) {
      return this.buildDrefExpression(getFirstNode(children.drefExpression)!);
    }

    // Check for array literal [expr, expr, ...]
    if (children.arrayLiteral) {
      const litNode = getFirstNode(children.arrayLiteral)!;
      const litChildren = litNode.children as CstChildren;
      const entries = getAllNodes(litChildren.arrayInitialElements);
      return {
        kind: "ArrayLiteralExpression",
        sourceSpan: nodeToSourceSpan(litNode),
        elements: this.buildArrayInitialElements(entries),
        ...(entries.length === 0 ? { emptyLiteral: true as const } : {}),
      } as ArrayLiteralExpression;
    }

    // Check for structure initializer (field := value, ...)
    if (children.structInitializer) {
      return this.buildStructInitializerExpression(
        getFirstNode(children.structInitializer)!,
      );
    }

    // Check for __NEW(type) or __NEW(type, size) expression
    if (children.newExpression) {
      return this.buildNewExpression(getFirstNode(children.newExpression)!);
    }

    // Check for THIS access expression
    if (children.thisAccess) {
      return this.selectorsOnSelfCall(
        this.buildThisAccessExpression(getFirstNode(children.thisAccess)!),
        node,
      );
    }

    // Check for SUPER access expression
    if (children.superAccess) {
      return this.selectorsOnSelfCall(
        this.buildSuperAccessExpression(getFirstNode(children.superAccess)!),
        node,
      );
    }

    // Method call through a member chain: a.b.method(args)
    if (children.memberChainCall) {
      return this.applyCallResultSelectors(
        this.buildMemberChainCall(getFirstNode(children.memberChainCall)!),
        node,
      );
    }

    // Check for method call expression: instance.method(args)
    if (children.methodCall) {
      return this.applyCallResultSelectors(
        this.buildMethodCallExpression(getFirstNode(children.methodCall)!),
        node,
      );
    }

    // Check for function call (before variable - both start with Identifier, parser disambiguates)
    if (children.functionCall) {
      return this.applyCallResultSelectors(
        this.buildFunctionCallExpression(getFirstNode(children.functionCall)!),
        node,
      );
    }

    // Check for variable
    if (children.variable) {
      return this.buildVariableExpression(getFirstNode(children.variable)!);
    }

    // Check for parenthesized expression
    if (children.expression) {
      const stored = getAllNodes(children.expression);
      if (stored.length > 1) return this.buildStoredValue(stored);
      const innerExpr = this.buildExpression(
        getFirstNode(children.expression)!,
      );
      if (innerExpr) {
        return {
          kind: "ParenthesizedExpression",
          sourceSpan: nodeToSourceSpan(node),
          expression: innerExpr,
        } as Expression;
      }
    }

    // Check for primary expression
    if (children.primaryExpression) {
      return this.buildPrimaryExpression(
        getFirstNode(children.primaryExpression)!,
      );
    }

    // Try to extract a literal or variable directly
    return this.tryBuildDirectExpression(node);
  }

  /**
   * Build a StructInitializerExpression from a structInitializer CST node.
   * Element order is preserved as written; codegen assigns element by element.
   */
  buildStructInitializerExpression(node: CstNode): StructInitializerExpression {
    const children = node.children as CstChildren;
    const elements: StructElementInitializer[] = [];

    for (const elemNode of getAllNodes(children.structElementInitializer)) {
      const elemChildren = elemNode.children as CstChildren;
      const nameNode = getFirstNode(elemChildren.identifierOrKeyword);
      if (!nameNode) continue;
      const value = this.buildStoredValue(getAllNodes(elemChildren.expression));
      if (!value) continue;
      elements.push({
        kind: "StructElementInitializer",
        sourceSpan: nodeToSourceSpan(elemNode),
        name: getIdentifierOrKeywordImage(nameNode),
        value,
      });
    }

    return {
      kind: "StructInitializerExpression",
      sourceSpan: nodeToSourceSpan(node),
      elements,
      ...(children.structElementInitializer === undefined
        ? { emptyParens: true as const }
        : {}),
    };
  }

  /** The value of `(... := b := x)`: `x`, or `(b := x)` for what stands before it. */
  private buildStoredValue(nodes: readonly CstNode[]): Expression | undefined {
    const [first, ...rest] = nodes;
    const built = first && this.buildExpression(first);
    if (!first || !built || rest.length === 0) return built;
    const value = this.buildStoredValue(rest);
    if (!value) return built;
    const sourceSpan = {
      ...built.sourceSpan,
      endLine: value.sourceSpan.endLine,
      endCol: value.sourceSpan.endCol,
    };
    const store: StructInitializerExpression = {
      kind: "StructInitializerExpression",
      sourceSpan,
      elements: [
        {
          kind: "StructElementInitializer",
          sourceSpan,
          name: built.kind === "VariableExpression" ? built.name : "",
          value,
        },
      ],
      assigns: built,
    };
    return store;
  }

  /**
   * Build a RefExpression from a CST node.
   */
  buildRefExpression(node: CstNode): RefExpression {
    const children = node.children as CstChildren;
    const variableNode = getFirstNode(children.variable);
    // `REF(F().a)`: built like a primary expression, for the type checker to refuse.
    const primaryNode = getFirstNode(children.callResultTarget);
    const thisNode = getFirstNode(children.thisAccess);
    const superNode = getFirstNode(children.superAccess);
    const operand =
      (primaryNode ? this.buildPrimaryExpression(primaryNode) : undefined) ??
      (thisNode ? this.buildThisAccessExpression(thisNode) : undefined) ??
      (superNode ? this.buildSuperAccessExpression(superNode) : undefined) ??
      (variableNode
        ? this.buildVariableExpression(variableNode)
        : this.createDummyVariable(node));

    return {
      kind: "RefExpression",
      sourceSpan: nodeToSourceSpan(node),
      operand,
    };
  }

  /**
   * Build a DrefExpression from a CST node.
   */
  buildDrefExpression(node: CstNode): DrefExpression {
    const children = node.children as CstChildren;
    const exprNode = getFirstNode(children.expression);
    const operand = exprNode
      ? this.buildExpression(exprNode)
      : this.createDummyVariable(node);

    return {
      kind: "DrefExpression",
      sourceSpan: nodeToSourceSpan(node),
      operand: operand!,
    };
  }

  /**
   * Build a NewExpression from a CST node.
   * Handles: __NEW(dataType) or __NEW(dataType, expression)
   */
  buildNewExpression(node: CstNode): NewExpression {
    const children = node.children as CstChildren;

    // Get the allocation type from dataType
    const dataTypeNode = getFirstNode(children.dataType);
    const allocationType: TypeReference = dataTypeNode
      ? this.buildTypeReference(dataTypeNode)
      : {
          kind: "TypeReference",
          sourceSpan: nodeToSourceSpan(node),
          name: "INT",
          isReference: false,
          referenceKind: "none",
        };

    // Get optional array size from expression
    let arraySize: Expression | undefined;
    const exprNode = getFirstNode(children.expression);
    if (exprNode) {
      const expr = this.buildExpression(exprNode);
      if (expr) {
        arraySize = expr;
      }
    }

    let init: VarDeclaration | undefined;
    const initNode = getFirstNode(children.fbInitArguments);
    if (initNode !== undefined) {
      const list = getFirstNode(
        (initNode.children as CstChildren).argumentList,
      );
      const omitted =
        list === undefined ? [] : this.buildOmittedArguments(list);
      init = {
        kind: "VarDeclaration",
        sourceSpan: nodeToSourceSpan(node),
        names: ["__NEW"],
        type: allocationType,
        fbInitArguments: list === undefined ? [] : this.buildArguments(list),
        fbInitSpan: nodeToSourceSpan(initNode),
        ...(omitted.length > 0 ? { omittedInitArguments: omitted } : {}),
      };
    }

    return {
      kind: "NewExpression",
      sourceSpan: nodeToSourceSpan(node),
      allocationType,
      ...(init !== undefined ? { init } : {}),
      ...(arraySize !== undefined ? { arraySize } : {}),
    };
  }

  /**
   * Build a DeleteStatement from a CST node.
   * Handles: __DELETE(expression)
   */
  buildDeleteStatement(node: CstNode): DeleteStatement {
    const children = node.children as CstChildren;
    const exprNode = getFirstNode(children.expression);
    const pointer = exprNode
      ? this.buildExpression(exprNode)
      : this.createDummyVariable(node);

    return {
      kind: "DeleteStatement",
      sourceSpan: nodeToSourceSpan(node),
      pointer: pointer!,
    };
  }

  /**
   * Try to build an expression directly from tokens.
   */
  tryBuildDirectExpression(node: CstNode): Expression | undefined {
    const children = node.children as CstChildren;

    // Check for integer literal
    if (children.IntegerLiteral) {
      const token = getFirstToken(children.IntegerLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "INT",
        value: parseIECInteger(token.image),
        rawValue: token.image,
      };
    }

    // Check for real literal
    if (children.RealLiteral) {
      const token = getFirstToken(children.RealLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "REAL",
        value: parseFloat(token.image.replace(/_/g, "")),
        rawValue: token.image,
      };
    }

    // Check for boolean literals
    if (children.TRUE) {
      const token = getFirstToken(children.TRUE)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "BOOL",
        value: true,
        rawValue: "TRUE",
      };
    }

    if (children.FALSE) {
      const token = getFirstToken(children.FALSE)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "BOOL",
        value: false,
        rawValue: "FALSE",
      };
    }

    // Check for time literal
    if (children.TimeLiteral) {
      const token = getFirstToken(children.TimeLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: /^L/i.test(token.image) ? "LTIME" : "TIME",
        value: token.image,
        rawValue: token.image,
      };
    }

    // Check for identifier (variable reference)
    if (children.Identifier) {
      const token = getFirstToken(children.Identifier)!;
      return {
        kind: "VariableExpression",
        sourceSpan: tokenToSourceSpan(token),
        name: token.image,
        subscripts: [],
        fieldAccess: [],
        isDereference: false,
      };
    }

    return undefined;
  }

  /**
   * Build a LiteralExpression from a CST node.
   */
  buildLiteralExpression(node: CstNode): LiteralExpression {
    const children = node.children as CstChildren;

    // Check for different literal types

    // Typed literal: BYTE#255, DWORD#16#FF, INT#0, etc.
    if (children.TypedLiteral) {
      const token = getFirstToken(children.TypedLiteral)!;
      const raw = token.image;
      const hashIdx = raw.indexOf("#");
      const typePrefix = raw.substring(0, hashIdx).toUpperCase();
      const valuePart = raw.substring(hashIdx + 1);
      const numValue = parseIECNumeric(valuePart);
      const litType =
        typePrefix === "REAL" || typePrefix === "LREAL" ? "REAL" : "INT";
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: litType,
        value: numValue,
        rawValue: raw,
        typePrefix,
      };
    }

    if (children.IntegerLiteral) {
      const token = getFirstToken(children.IntegerLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "INT",
        value: parseIECInteger(token.image),
        rawValue: token.image,
      };
    }

    if (children.RealLiteral) {
      const token = getFirstToken(children.RealLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "REAL",
        value: parseFloat(token.image.replace(/_/g, "")),
        rawValue: token.image,
      };
    }

    if (children.TRUE) {
      const token = getFirstToken(children.TRUE)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "BOOL",
        value: true,
        rawValue: "TRUE",
      };
    }

    if (children.FALSE) {
      const token = getFirstToken(children.FALSE)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "BOOL",
        value: false,
        rawValue: "FALSE",
      };
    }

    if (children.StringLiteral) {
      const token = getFirstToken(children.StringLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "STRING",
        value: token.image,
        rawValue: token.image,
      };
    }

    if (children.WideStringLiteral) {
      const token = getFirstToken(children.WideStringLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "WSTRING",
        value: token.image,
        rawValue: token.image,
      };
    }

    // STRING#'abc' / WSTRING#"abc": the quoted text, typed by its prefix
    if (children.TypedStringLiteral) {
      const token = getFirstToken(children.TypedStringLiteral)!;
      const hashIdx = token.image.indexOf("#");
      const typePrefix = token.image.substring(0, hashIdx).toUpperCase();
      const quoted = token.image.substring(hashIdx + 1);
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: typePrefix === "WSTRING" ? "WSTRING" : "STRING",
        value: quoted,
        rawValue: quoted,
        typePrefix,
      };
    }

    if (children.CharLiteral) {
      const token = getFirstToken(children.CharLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: /^W/i.test(token.image) ? "WCHAR" : "CHAR",
        value: token.image,
        rawValue: token.image,
      };
    }

    if (children.TimeLiteral) {
      const token = getFirstToken(children.TimeLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: /^L/i.test(token.image) ? "LTIME" : "TIME",
        value: token.image,
        rawValue: token.image,
      };
    }

    if (children.DateLiteral) {
      const token = getFirstToken(children.DateLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: /^L/i.test(token.image) ? "LDATE" : "DATE",
        value: token.image,
        rawValue: token.image,
      };
    }

    if (children.TimeOfDayLiteral) {
      const token = getFirstToken(children.TimeOfDayLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: /^L/i.test(token.image) ? "LTIME_OF_DAY" : "TIME_OF_DAY",
        value: token.image,
        rawValue: token.image,
      };
    }

    if (children.DateTimeLiteral) {
      const token = getFirstToken(children.DateTimeLiteral)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: /^L/i.test(token.image)
          ? "LDATE_AND_TIME"
          : "DATE_AND_TIME",
        value: token.image,
        rawValue: token.image,
      };
    }

    if (children.NULL) {
      const token = getFirstToken(children.NULL)!;
      return {
        kind: "LiteralExpression",
        sourceSpan: tokenToSourceSpan(token),
        literalType: "NULL",
        value: "NULL",
        rawValue: "NULL",
      };
    }

    // Default fallback
    return {
      kind: "LiteralExpression",
      sourceSpan: nodeToSourceSpan(node),
      literalType: "INT",
      value: 0,
      rawValue: "0",
    };
  }

  /**
   * `E_State#Idle`, the IEC type-qualified enumeration value, is the same
   * value as `E_State.Idle`, which semantics and codegen already resolve, so
   * it is built as that expression. `BOOL#TRUE` / `BOOL#FALSE` share the token
   * and are the boolean literals.
   */
  private buildEnumLiteralExpression(
    token: IToken,
  ): VariableExpression | LiteralExpression {
    const sourceSpan = tokenToSourceSpan(token);
    const hash = token.image.indexOf("#");
    const typeName = token.image.substring(0, hash);
    const member = token.image.substring(hash + 1);
    const upperMember = member.toUpperCase();
    if (
      typeName.toUpperCase() === "BOOL" &&
      (upperMember === "TRUE" || upperMember === "FALSE")
    ) {
      return {
        kind: "LiteralExpression",
        sourceSpan,
        literalType: "BOOL",
        value: upperMember === "TRUE",
        rawValue: upperMember,
      };
    }
    return {
      kind: "VariableExpression",
      sourceSpan,
      name: typeName,
      subscripts: [],
      fieldAccess: [member],
      isDereference: false,
      accessChain: [{ kind: "field", name: member }],
      typedLiteral: true,
    };
  }

  /**
   * `NS.E#M` as `NS.E.M` marked as a typed literal: the library namespace
   * lowering takes `NS` off, leaving the `E#M` form.
   */
  private buildQualifiedEnumLiteral(node: CstNode): VariableExpression {
    const children = node.children as CstChildren;
    const ns = getFirstToken(children.Identifier)!;
    const token = getFirstToken(children.EnumLiteral)!;
    const hash = token.image.indexOf("#");
    const typeName = token.image.substring(0, hash);
    const member = token.image.substring(hash + 1);
    const start = tokenToSourceSpan(ns);
    const end = tokenToSourceSpan(token);
    return {
      kind: "VariableExpression",
      sourceSpan: { ...start, endLine: end.endLine, endCol: end.endCol },
      name: ns.image,
      subscripts: [],
      fieldAccess: [typeName, member],
      isDereference: false,
      accessChain: [
        { kind: "field", name: typeName },
        { kind: "field", name: member },
      ],
      typedLiteral: true,
    };
  }

  /**
   * Build a VariableExpression from a CST node.
   */
  buildVariableExpression(node: CstNode): VariableExpression {
    const children = node.children as CstChildren;
    // identifierOrKeyword subrule nodes: first is the variable name, rest are field accessors.
    // A direct address (`%IW6`) is the name itself, and every node a field accessor.
    const idOrKwNodes = getAllNodes(children.identifierOrKeyword);
    const direct = getFirstToken(children.DirectAddress);
    const firstField = direct !== undefined ? 0 : 1;
    const name =
      direct?.image.toUpperCase() ??
      (idOrKwNodes[0] ? getIdentifierOrKeywordImage(idOrKwNodes[0]) : "");

    // Check for dereference operator (^)
    const isDereference = !!children.Caret;

    // Get additional field access from the other identifierOrKeyword nodes
    // Also include IntegerLiteral tokens for bit access (var.0, var.31)
    const allIntLiterals = getAllTokens(children.IntegerLiteral);
    const fieldAccess: string[] = [];
    for (let i = firstField; i < idOrKwNodes.length; i++) {
      const node = idOrKwNodes[i];
      if (node) fieldAccess.push(getIdentifierOrKeywordImage(node));
    }
    // Bit access indices appear as IntegerLiteral tokens after Dot
    for (const intToken of allIntLiterals) {
      fieldAccess.push(intToken.image);
    }

    // The indices of arr[i], arr[i,j]: `subscripts` and the access chain hold the same nodes.
    const indices = getAllNodes(children.expression).map((exprNode) =>
      this.buildExpression(exprNode),
    );
    const subscripts = indices.filter((expr) => expr !== undefined);

    // Build ordered access chain by sorting markers by source position.
    // This preserves the interleaving of field accesses, subscripts, and dereferences.
    const accessChain = this.buildAccessChain(children, firstField, indices);

    const varExpr: VariableExpression = {
      kind: "VariableExpression",
      sourceSpan: nodeToSourceSpan(node),
      name,
      subscripts,
      fieldAccess,
      isDereference,
    };
    if (accessChain.length > 0) {
      varExpr.accessChain = accessChain;
    }
    return varExpr;
  }

  /**
   * Build an ordered access chain from variable CST children.
   * Sorts Dot tokens, LBracket tokens, and Caret tokens by source offset
   * to reconstruct the correct interleaving order.
   */
  private buildAccessChain(
    children: CstChildren,
    firstField = 1,
    built?: ReadonlyArray<Expression | undefined>,
  ): AccessStep[] {
    type Marker =
      | { kind: "field"; offset: number; name: string }
      | { kind: "subscript"; offset: number; indices: Expression[] }
      | { kind: "dereference"; offset: number };

    const markers: Marker[] = [];

    // Collect field access markers (Dot tokens followed by identifierOrKeyword or IntegerLiteral)
    const dotTokens = getAllTokens(children.Dot);
    const idOrKwNodes = getAllNodes(children.identifierOrKeyword);
    const intLiteralTokens = getAllTokens(children.IntegerLiteral);

    // Build a list of field targets sorted by offset: identifier and integer literal tokens after dots
    const fieldTargets: Array<{ offset: number; name: string }> = [];
    for (let i = firstField; i < idOrKwNodes.length; i++) {
      const n = idOrKwNodes[i]!;
      fieldTargets.push({
        offset: getNodeStartOffset(n),
        name: getIdentifierOrKeywordImage(n),
      });
    }
    for (const t of intLiteralTokens) {
      fieldTargets.push({ offset: t.startOffset, name: t.image });
    }
    fieldTargets.sort((a, b) => a.offset - b.offset);

    // Each dot token corresponds to one field target (in order)
    const sortedDots = [...dotTokens].sort(
      (a, b) => a.startOffset - b.startOffset,
    );
    for (let i = 0; i < sortedDots.length && i < fieldTargets.length; i++) {
      markers.push({
        kind: "field",
        offset: sortedDots[i]!.startOffset,
        name: fieldTargets[i]!.name,
      });
    }

    // Collect subscript markers (LBracket tokens with their associated expressions)
    const lBracketTokens = getAllTokens(children.LBracket);
    const rBracketTokens = getAllTokens(children.RBracket);
    const exprNodes = getAllNodes(children.expression);
    const sortedLBrackets = [...lBracketTokens].sort(
      (a, b) => a.startOffset - b.startOffset,
    );
    const sortedRBrackets = [...rBracketTokens].sort(
      (a, b) => a.startOffset - b.startOffset,
    );

    // Build subscript groups: each [..] pair contains the expressions between them
    let exprIdx = 0;
    for (
      let bracketIdx = 0;
      bracketIdx < sortedLBrackets.length;
      bracketIdx++
    ) {
      const lb = sortedLBrackets[bracketIdx]!;
      const rb = sortedRBrackets[bracketIdx];
      const rbOffset = rb ? rb.startOffset : Infinity;

      const indices: Expression[] = [];
      while (exprIdx < exprNodes.length) {
        const exprOffset = getNodeStartOffset(exprNodes[exprIdx]!);
        if (exprOffset > rbOffset) break;
        if (exprOffset > lb.startOffset) {
          const expr =
            built !== undefined
              ? built[exprIdx]
              : this.buildExpression(exprNodes[exprIdx]!);
          if (expr) indices.push(expr);
        }
        exprIdx++;
      }
      markers.push({
        kind: "subscript",
        offset: lb.startOffset,
        indices,
      });
    }

    // Collect dereference markers (Caret tokens)
    const caretTokens = getAllTokens(children.Caret);
    for (const c of caretTokens) {
      markers.push({ kind: "dereference", offset: c.startOffset });
    }

    // Sort all markers by source offset
    markers.sort((a, b) => a.offset - b.offset);

    // Convert to AccessStep array
    return markers.map((m): AccessStep => {
      switch (m.kind) {
        case "field":
          return { kind: "field", name: m.name };
        case "subscript":
          return { kind: "subscript", indices: m.indices };
        case "dereference":
          return { kind: "dereference" };
      }
    });
  }

  /**
   * Member name, call flag and arguments of a `selfMemberTail` or
   * `superMemberTail` CST node (`.member` or `.method(args)`).
   */
  private buildMemberTail(node: CstNode): {
    name: string;
    isCall: boolean;
    args: Argument[];
    omittedArguments?: Argument[];
    trailingComma?: SourceSpan;
    steps: AccessStep[];
  } {
    const children = node.children as CstChildren;
    const stepsNode = getFirstNode(children.memberSteps);
    const steps = stepsNode
      ? this.buildAccessChain(stepsNode.children as CstChildren, 0)
      : [];
    const idOrKw = getFirstNode(children.identifierOrKeyword);
    const args: Argument[] = [];
    const argListNode = getFirstNode(children.argumentList);
    args.push(...this.buildArguments(argListNode));
    const omitted = this.buildOmittedArguments(argListNode);
    const trailingComma = this.argumentListTrailingComma(argListNode);
    return {
      name: idOrKw ? getIdentifierOrKeywordImage(idOrKw) : "",
      isCall: children.LParen !== undefined,
      args,
      ...(omitted.length > 0 ? { omittedArguments: omitted } : {}),
      ...(trailingComma !== undefined ? { trailingComma } : {}),
      steps,
    };
  }

  /**
   * A call on a THIS/SUPER member tail: a method on the path, an instance
   * held at a subscript or dereference (`THIS^.cs[0]()`), or a plain method
   * `THIS.M()` / `SUPER.M()`.
   */
  private buildSelfTailCall(
    self: "THIS" | "SUPER",
    tail: {
      name: string;
      isCall: boolean;
      args: Argument[];
      omittedArguments?: Argument[];
      trailingComma?: SourceSpan;
      steps: AccessStep[];
    },
    span: SourceSpan,
    marks: { selfCaret?: true; bareCaret?: true },
  ): FunctionCallExpression | MethodCallExpression | undefined {
    if (!tail.isCall) return undefined;
    const last = tail.steps[tail.steps.length - 1];
    if (last?.kind === "field") {
      return {
        kind: "MethodCallExpression",
        sourceSpan: span,
        object: {
          ...this.selfAccessVariable(
            self,
            tail.name,
            tail.steps.slice(0, -1),
            span,
          ),
          ...marks,
        },
        methodName: last.name,
        arguments: tail.args,
        ...(tail.omittedArguments !== undefined
          ? { omittedArguments: tail.omittedArguments }
          : {}),
        ...(tail.trailingComma !== undefined
          ? { trailingComma: tail.trailingComma }
          : {}),
      };
    }
    if (tail.steps.length > 0) {
      return {
        kind: "FunctionCallExpression",
        sourceSpan: span,
        functionName: self,
        arguments: tail.args,
        ...(tail.omittedArguments !== undefined
          ? { omittedArguments: tail.omittedArguments }
          : {}),
        ...(tail.trailingComma !== undefined
          ? { trailingComma: tail.trailingComma }
          : {}),
        instance: this.selfAccessVariable(self, tail.name, tail.steps, span),
        ...marks,
      };
    }
    return {
      kind: "FunctionCallExpression",
      sourceSpan: span,
      functionName: `${self}.${tail.name}`,
      arguments: tail.args,
      ...(tail.omittedArguments !== undefined
        ? { omittedArguments: tail.omittedArguments }
        : {}),
      ...(tail.trailingComma !== undefined
        ? { trailingComma: tail.trailingComma }
        : {}),
      ...marks,
    };
  }

  /**
   * `THIS.member` / `SUPER.member` followed by further `steps` as one
   * variable access: `THIS.a.b`, `SUPER.arr[i]`.
   */
  private selfAccessVariable(
    self: "THIS" | "SUPER",
    member: string,
    steps: AccessStep[],
    span: SourceSpan,
  ): VariableExpression {
    const expr: VariableExpression = {
      kind: "VariableExpression",
      sourceSpan: span,
      name: self,
      subscripts: steps.flatMap((s) =>
        s.kind === "subscript" ? s.indices : [],
      ),
      fieldAccess: [
        member,
        ...steps.flatMap((s) => (s.kind === "field" ? [s.name] : [])),
      ],
      isDereference: steps.some((s) => s.kind === "dereference"),
    };
    if (steps.length > 0) {
      expr.accessChain = [{ kind: "field", name: member }, ...steps];
    }
    return expr;
  }

  /**
   * Build a THIS access expression from a thisAccess CST node.
   * THIS.member -> VariableExpression { name: "THIS", fieldAccess: ["member"] }
   * THIS.method(args) -> FunctionCallExpression { functionName: "THIS.method", ... }
   * THIS^.member / THIS^.method(args) -> the same, marked `selfCaret`.
   * THIS^ and bare THIS -> VariableExpression { name: "THIS" } (THIS^ dereferenced).
   */
  buildThisAccessExpression(node: CstNode): Expression {
    const children = node.children as CstChildren;
    const tailNode = getFirstNode(children.selfMemberTail);

    // THIS^ (dereference - return self), or bare THIS
    if (!tailNode) {
      return {
        kind: "VariableExpression",
        sourceSpan: nodeToSourceSpan(node),
        name: "THIS",
        subscripts: [],
        fieldAccess: [],
        isDereference: children.Caret !== undefined,
        ...(children.Caret ? { bareCaret: true as const } : {}),
      };
    }

    const tail = this.buildMemberTail(tailNode);
    const caret = children.Caret ? { selfCaret: true as const } : {};
    const call = this.buildSelfTailCall(
      "THIS",
      tail,
      nodeToSourceSpan(node),
      caret,
    );
    if (call !== undefined) return call;

    return {
      ...this.selfAccessVariable(
        "THIS",
        tail.name,
        tail.steps,
        nodeToSourceSpan(node),
      ),
      ...caret,
    };
  }

  /**
   * Build a SUPER access expression from a superAccess CST node (dot or caret form).
   * SUPER.method(args) -> FunctionCallExpression { functionName: "SUPER.method", ... }
   * SUPER.member -> VariableExpression { name: "SUPER", fieldAccess: ["member"] }
   * SUPER^() -> FunctionCallExpression { functionName: "SUPER", ... }
   */
  buildSuperAccessExpression(node: CstNode): Expression {
    const children = node.children as CstChildren;
    const tailNode = getFirstNode(children.superMemberTail);
    const caret = children.Caret ? { bareCaret: true as const } : {};

    // SUPER^() — parent body call (no method name)
    if (!tailNode) {
      const args: Argument[] = [];
      const argListNode = getFirstNode(children.argumentList);
      args.push(...this.buildArguments(argListNode));
      return this.withOmittedArguments(
        {
          kind: "FunctionCallExpression",
          sourceSpan: nodeToSourceSpan(node),
          functionName: "SUPER",
          arguments: args,
          ...caret,
        },
        argListNode,
      );
    }

    const tail = this.buildMemberTail(tailNode);

    // SUPER.method(args), SUPER^.member[i].M(args) — parent method call
    const call = this.buildSelfTailCall(
      "SUPER",
      tail,
      nodeToSourceSpan(node),
      caret,
    );
    if (call !== undefined) return call;

    // SUPER.member — parent member access
    return {
      ...this.selfAccessVariable(
        "SUPER",
        tail.name,
        tail.steps,
        nodeToSourceSpan(node),
      ),
      ...caret,
    };
  }

  /**
   * Build a method call expression: instance.method(args)
   * Maps to FunctionCallExpression with functionName = "instance.method"
   */
  buildMethodCallExpression(
    node: CstNode,
  ): FunctionCallExpression | MethodCallExpression {
    const children = node.children as CstChildren;
    const idOrKwNodes = getAllNodes(children.identifierOrKeyword);
    const instanceName = idOrKwNodes[0]
      ? getIdentifierOrKeywordImage(idOrKwNodes[0])
      : "";
    const methodName = idOrKwNodes[1]
      ? getIdentifierOrKeywordImage(idOrKwNodes[1])
      : "";

    const args: Argument[] = [];
    const argListNode = getFirstNode(children.argumentList);
    args.push(...this.buildArguments(argListNode));

    // Build the base method call as a FunctionCallExpression
    let result: FunctionCallExpression | MethodCallExpression =
      this.withOmittedArguments(
        {
          kind: "FunctionCallExpression",
          sourceSpan: nodeToSourceSpan(node),
          functionName: `${instanceName}.${methodName}`,
          arguments: args,
        },
        argListNode,
      );

    // Build chained method calls as nested MethodCallExpression nodes
    const chainedCalls = getAllNodes(children.chainedMethodCall);
    for (const chainNode of chainedCalls) {
      result = this.buildChainedCall(chainNode, result, node);
    }

    return result;
  }

  /**
   * Build a method call through a member chain (`a.b.M(args)`, `arr[i].M()`,
   * `THIS.f.M()`): the chain without its last field is the object, the last
   * field is the method name. Fluent `.N(args)` calls wrap the result.
   */
  buildMemberChainCall(node: CstNode): MethodCallExpression {
    const children = node.children as CstChildren;
    const variableNode = getFirstNode(children.variable);
    const chain = variableNode
      ? this.buildVariableExpression(variableNode)
      : this.createDummyVariable(node);
    const selfRoot = children.THIS ? "THIS" : children.SUPER ? "SUPER" : "";
    // A THIS/SUPER root makes the variable's own name the first field.
    const steps: AccessStep[] = selfRoot
      ? [{ kind: "field", name: chain.name }, ...(chain.accessChain ?? [])]
      : [...(chain.accessChain ?? [])];
    const last = steps.pop();
    const methodName = last?.kind === "field" ? last.name : "";
    const idOrKwNodes = variableNode
      ? getAllNodes((variableNode.children as CstChildren).identifierOrKeyword)
      : [];
    const methodNode = idOrKwNodes[idOrKwNodes.length - 1];

    // The object ends just before the `.` that introduces the method name.
    const callSpan = nodeToSourceSpan(node);
    const dots = variableNode
      ? getAllTokens((variableNode.children as CstChildren).Dot)
      : [];
    const lastDot = dots.reduce<IToken | undefined>(
      (latest, dot) =>
        latest === undefined || dot.startOffset > latest.startOffset
          ? dot
          : latest,
      undefined,
    );
    const objectSpan: SourceSpan = lastDot
      ? {
          ...callSpan,
          endLine: lastDot.startLine ?? callSpan.endLine,
          endCol: (lastDot.startColumn ?? callSpan.endCol + 1) - 1,
        }
      : callSpan;

    const fieldAccess = steps.flatMap((step) =>
      step.kind === "field" ? [step.name] : [],
    );
    const object: VariableExpression = {
      kind: "VariableExpression",
      sourceSpan: objectSpan,
      name: selfRoot || chain.name,
      subscripts: chain.subscripts,
      fieldAccess,
      isDereference: steps.some((step) => step.kind === "dereference"),
    };
    if (!selfRoot && steps.length > 0) object.accessChain = steps;
    if (selfRoot === "THIS" && children.Caret) object.selfCaret = true;
    if (selfRoot === "SUPER" && children.Caret) object.bareCaret = true;

    const args: Argument[] = [];
    const argListNode = getFirstNode(children.argumentList);
    args.push(...this.buildArguments(argListNode));

    let result: MethodCallExpression = this.withOmittedArguments(
      {
        kind: "MethodCallExpression",
        sourceSpan: callSpan,
        object,
        methodName,
        arguments: args,
        ...(methodNode ? { methodNameSpan: nodeToSourceSpan(methodNode) } : {}),
      },
      argListNode,
    );
    for (const chainNode of getAllNodes(children.chainedMethodCall)) {
      result = this.buildChainedCall(chainNode, result, node);
    }
    return result;
  }

  /**
   * Build a FunctionCallExpression from a functionCall CST node.
   */
  buildFunctionCallExpression(node: CstNode): FunctionCallExpression {
    const children = node.children as CstChildren;
    const idOrKwNodes = getAllNodes(children.identifierOrKeyword);
    const functionName = idOrKwNodes[0]
      ? getIdentifierOrKeywordImage(idOrKwNodes[0])
      : "";

    const args: Argument[] = [];
    const argListNode = getFirstNode(children.argumentList);
    args.push(...this.buildArguments(argListNode));

    return this.withOmittedArguments(
      {
        kind: "FunctionCallExpression",
        sourceSpan: nodeToSourceSpan(node),
        functionName,
        arguments: args,
      },
      argListNode,
    );
  }

  /** `THIS^.M().a`, `SUPER.M().N()`, `THIS^.cs[0].M().N()`: selectors on a THIS/SUPER call. */
  private selectorsOnSelfCall(expr: Expression, node: CstNode): Expression {
    return expr.kind === "FunctionCallExpression" ||
      expr.kind === "MethodCallExpression"
      ? this.applyCallResultSelectors(expr, node)
      : expr;
  }

  /**
   * Apply the `callResultSelector`s of a primary expression to its call:
   * `.M(args)` wraps it in a MethodCallExpression, a run of `.member` / `[i]`
   * in a CallResultAccessExpression (feature call_result_access).
   */
  private applyCallResultSelectors(
    call: FunctionCallExpression | MethodCallExpression,
    primaryNode: CstNode,
  ): Expression {
    const selectors = getAllNodes(
      (primaryNode.children as CstChildren).callResultSelector,
    );
    let result: FunctionCallExpression | MethodCallExpression = call;
    let access: CallResultAccessExpression | undefined;
    for (const selector of selectors) {
      const sel = selector.children as CstChildren;
      const chained = getFirstNode(sel.chainedMethodCall);
      if (chained) {
        result = this.buildChainedCall(chained, access ?? result, primaryNode);
        access = undefined;
        continue;
      }
      const opener =
        getAllTokens(sel.LBracket)[0] ??
        getAllTokens(sel.Caret)[0] ??
        getAllTokens(sel.Dot)[0];
      let step: AccessStep;
      if (sel.Caret) {
        step = { kind: "dereference" };
      } else if (sel.LBracket) {
        const indices = getAllNodes(sel.expression).flatMap((n) => {
          const built = this.buildExpression(n);
          return built ? [built] : [];
        });
        step = { kind: "subscript", indices };
      } else {
        const idNode = getFirstNode(sel.identifierOrKeyword);
        const name = idNode
          ? getIdentifierOrKeywordImage(idNode)
          : (getAllTokens(sel.IntegerLiteral)[0]?.image ?? "");
        step = { kind: "field", name };
      }
      const end = nodeToSourceSpan(selector);
      if (access === undefined) {
        const selectorSpan = opener
          ? tokenToSourceSpan(opener)
          : nodeToSourceSpan(selector);
        access = {
          kind: "CallResultAccessExpression",
          sourceSpan: { ...result.sourceSpan },
          call: result,
          accessChain: [],
          selectorSpan,
        };
      }
      access.accessChain.push(step);
      access.sourceSpan.endLine = end.endLine;
      access.sourceSpan.endCol = end.endCol;
    }
    return access ?? result;
  }

  /**
   * Build a MethodCallExpression from a chainedMethodCall CST node.
   * Wraps the previous expression as the object of the chained call.
   */
  private buildChainedCall(
    chainNode: CstNode,
    objectExpr: Expression,
    parentNode: CstNode,
  ): MethodCallExpression {
    const chainChildren = chainNode.children as CstChildren;
    const chainIdOrKw = getAllNodes(chainChildren.identifierOrKeyword);
    const chainMethodName = chainIdOrKw[0]
      ? getIdentifierOrKeywordImage(chainIdOrKw[0])
      : "";

    const chainArgs: Argument[] = [];
    const chainArgList = getFirstNode(chainChildren.argumentList);
    chainArgs.push(...this.buildArguments(chainArgList));

    return this.withOmittedArguments(
      {
        kind: "MethodCallExpression",
        sourceSpan: nodeToSourceSpan(parentNode),
        object: objectExpr,
        methodName: chainMethodName,
        arguments: chainArgs,
      },
      chainArgList,
    );
  }

  /**
   * Build an Argument from an argument CST node.
   */
  buildArgument(node: CstNode): Argument {
    const children = node.children as CstChildren;

    let name: string | undefined;
    let isOutput = false;

    // Check for named argument: identifierOrKeyword (Assign | OutputAssign)
    // Named params can use contextual keywords like SET := TRUE
    const idOrKwNode = getFirstNode(children.identifierOrKeyword);
    if (idOrKwNode) {
      // Named argument - check if it's input (:=) or output (=>)
      if (children.Assign || children.OutputAssign) {
        name = getIdentifierOrKeywordImage(idOrKwNode);
        isOutput = !!children.OutputAssign;
      }
    }

    // Build the value expression
    const exprNode = getFirstNode(children.expression);
    const value = exprNode
      ? (this.buildExpression(exprNode) ?? this.createDummyLiteral(node))
      : this.createDummyLiteral(node);

    return {
      kind: "Argument",
      sourceSpan: nodeToSourceSpan(node),
      isOutput,
      value,
      ...(name !== undefined ? { name } : {}),
      ...(exprNode === undefined ? { omitted: true as const } : {}),
      ...(isOutput && children.NOT !== undefined
        ? { negated: true as const }
        : {}),
    };
  }

  /** The arguments of an argument list, omitting those written without a value. */
  private buildArguments(argListNode: CstNode | undefined): Argument[] {
    if (argListNode === undefined) return [];
    const children = argListNode.children as CstChildren;
    const args: Argument[] = [];
    for (const argNode of getAllNodes(children.argument)) {
      const arg = this.buildArgument(argNode);
      if (arg.omitted !== true) args.push(arg);
    }
    return args;
  }

  /** The named arguments of an argument list written without a value. */
  private buildOmittedArguments(argListNode: CstNode | undefined): Argument[] {
    if (argListNode === undefined) return [];
    const children = argListNode.children as CstChildren;
    const omitted: Argument[] = [];
    for (const argNode of getAllNodes(children.argument)) {
      const argChildren = argNode.children as CstChildren;
      if (
        argChildren.identifierOrKeyword !== undefined &&
        (argChildren.Assign !== undefined ||
          argChildren.OutputAssign !== undefined) &&
        getFirstNode(argChildren.expression) === undefined
      ) {
        omitted.push(this.buildArgument(argNode));
      }
    }
    return omitted;
  }

  /** Span of a trailing comma at the end of an argument list, when written. */
  private argumentListTrailingComma(
    argListNode: CstNode | undefined,
  ): SourceSpan | undefined {
    if (argListNode === undefined) return undefined;
    const children = argListNode.children as CstChildren;
    const commas = getAllTokens(children.Comma);
    const args = getAllNodes(children.argument);
    if (args.length === 0 || commas.length !== args.length) return undefined;
    return tokenToSourceSpan(commas[commas.length - 1]!);
  }

  /** Attach omitted named arguments and a trailing comma (for validation) to a call node. */
  private withOmittedArguments<T extends object>(
    node: T,
    argListNode: CstNode | undefined,
  ): T & { omittedArguments?: Argument[]; trailingComma?: SourceSpan } {
    const omitted = this.buildOmittedArguments(argListNode);
    const trailingComma = this.argumentListTrailingComma(argListNode);
    const result = node as T & {
      omittedArguments?: Argument[];
      trailingComma?: SourceSpan;
    };
    if (omitted.length > 0) result.omittedArguments = omitted;
    if (trailingComma !== undefined) result.trailingComma = trailingComma;
    return result;
  }

  /**
   * Build a FunctionCallStatement from a functionCallStatement CST node.
   */
  buildFunctionCallStatement(node: CstNode): FunctionCallStatement {
    const children = node.children as CstChildren;
    const callNode = getFirstNode(children.functionCall);
    const call = callNode
      ? this.buildFunctionCallExpression(callNode)
      : {
          kind: "FunctionCallExpression" as const,
          sourceSpan: nodeToSourceSpan(node),
          functionName: "",
          arguments: [] as Argument[],
        };

    return {
      kind: "FunctionCallStatement",
      sourceSpan: nodeToSourceSpan(node),
      call,
    };
  }

  /**
   * Build `units[0](args);` — invoking a function block instance held in an
   * array element.
   *
   * Reuses FunctionCallStatement: `functionName` is the base variable name, so
   * the declared type still resolves the usual way, and `instance` carries the
   * subscripted expression the invocation is emitted against.
   */
  buildInstanceCallStatement(node: CstNode): FunctionCallStatement {
    const children = node.children as CstChildren;
    const variableNode = getFirstNode(children.variable);
    const instance = variableNode
      ? this.buildVariableExpression(variableNode)
      : undefined;
    const args: Argument[] = [];
    const argListNode = getFirstNode(children.argumentList);
    args.push(...this.buildArguments(argListNode));

    return {
      kind: "FunctionCallStatement",
      sourceSpan: nodeToSourceSpan(node),
      call: this.withOmittedArguments(
        {
          kind: "FunctionCallExpression",
          sourceSpan: nodeToSourceSpan(node),
          functionName: instance?.name ?? "",
          arguments: args,
          ...(instance !== undefined ? { instance } : {}),
        },
        argListNode,
      ),
    };
  }

  /**
   * Build a method call statement: instance.method(args);
   * Maps to FunctionCallStatement with functionName = "instance.method"
   */
  buildMethodCallStatement(node: CstNode): FunctionCallStatement {
    const children = node.children as CstChildren;
    const idOrKwNodes = getAllNodes(children.identifierOrKeyword);
    const instanceName = idOrKwNodes[0]
      ? getIdentifierOrKeywordImage(idOrKwNodes[0])
      : "";
    const methodName = idOrKwNodes[1]
      ? getIdentifierOrKeywordImage(idOrKwNodes[1])
      : "";

    const args: Argument[] = [];
    const argListNode = getFirstNode(children.argumentList);
    args.push(...this.buildArguments(argListNode));

    // Build the base method call
    let callExpr: FunctionCallExpression | MethodCallExpression =
      this.withOmittedArguments(
        {
          kind: "FunctionCallExpression",
          sourceSpan: nodeToSourceSpan(node),
          functionName: `${instanceName}.${methodName}`,
          arguments: args,
        },
        argListNode,
      );

    // Build chained method calls as nested MethodCallExpression nodes
    const chainedCalls = getAllNodes(children.chainedMethodCall);
    for (const chainNode of chainedCalls) {
      callExpr = this.buildChainedCall(chainNode, callExpr, node);
    }

    return {
      kind: "FunctionCallStatement",
      sourceSpan: nodeToSourceSpan(node),
      call: callExpr,
    };
  }

  /** The source of `REF=`: the variable `sourceNode`, `THIS^`, `THIS.x`, a call and its selectors, or a constant. */
  private buildRefSource(
    children: CstChildren,
    node: CstNode,
    sourceNode: CstNode | undefined,
  ): Expression {
    const constantNode = getFirstNode(children.expression);
    if (constantNode) {
      // `r REF= (k)`: the variable itself
      let constant = this.buildExpression(constantNode);
      while (constant?.kind === "ParenthesizedExpression") {
        constant = constant.expression;
      }
      if (constant !== undefined) return constant;
    }
    // `r REF= F().a`: built like a primary expression, for the type checker to judge
    const callNode = getFirstNode(children.callResultTarget);
    const call = callNode && this.buildPrimaryExpression(callNode);
    if (call !== undefined) return call;
    const thisNode = getFirstNode(children.thisAccess);
    if (thisNode) return this.buildThisAccessExpression(thisNode);
    return sourceNode
      ? this.buildVariableExpression(sourceNode)
      : this.createDummyVariable(node);
  }

  /**
   * Build a THIS statement: THIS.member := expr; THIS.member REF= var; or
   * THIS.method(args); (each also as THIS^., marked `selfCaret`).
   * Assignments map to AssignmentStatement / RefAssignStatement; a method call
   * maps to FunctionCallStatement.
   */
  buildThisStatement(node: CstNode): Statement | Statement[] {
    const children = node.children as CstChildren;
    const idOrKwNodes = getAllNodes(children.identifierOrKeyword);
    const memberName =
      idOrKwNodes.length > 0
        ? getIdentifierOrKeywordImage(idOrKwNodes[0]!)
        : "";
    const caret = children.Caret ? { selfCaret: true as const } : {};

    const stepsNode = getFirstNode(children.memberSteps);
    const buildSteps = (): AccessStep[] =>
      stepsNode
        ? this.buildAccessChain(stepsNode.children as CstChildren, 0)
        : [];
    const buildTarget = (path: AccessStep[]): VariableExpression => ({
      ...this.selfAccessVariable(
        "THIS",
        memberName,
        path,
        nodeToSourceSpan(node),
      ),
      ...caret,
    });
    const steps = buildSteps();
    const target = buildTarget(steps);

    // THIS.member S= value;
    const setResetNode = getFirstNode(children.setResetAssignOperator);
    if (setResetNode !== undefined) {
      const exprNode = getFirstNode(children.expression);
      return this.buildSetReset(
        node,
        setResetNode,
        () => buildTarget(buildSteps()),
        (exprNode ? this.buildExpression(exprNode) : undefined) ??
          this.createDummyLiteral(node),
      );
    }

    // THIS.member REF= variable;
    if (children.RefAssign) {
      return {
        kind: "RefAssignStatement",
        sourceSpan: nodeToSourceSpan(node),
        target,
        source: this.buildRefSource(
          children,
          node,
          getFirstNode(children.variable),
        ),
      };
    }

    // Check if it's an assignment (`:=` or `?=`)
    if (children.Assign || children.AssignAttempt) {
      const exprNode = getFirstNode(children.expression);
      const value = exprNode
        ? (this.buildExpression(exprNode) ?? this.createDummyLiteral(node))
        : this.createDummyLiteral(node);

      return single(
        this.buildAssignments(node, () => buildTarget(buildSteps()), value),
      );
    }

    // Otherwise it's a method call: THIS.method(args);
    const args: Argument[] = [];
    const argListNode = getFirstNode(children.argumentList);
    args.push(...this.buildArguments(argListNode));

    // `THIS^.gs[1].kc(args)`: the call goes to the last field, on the
    // access path before it, not to the block member itself; a call on a
    // subscript or dereference (`THIS^.cs[0]()`) invokes that element
    const omitted = this.buildOmittedArguments(argListNode);
    const trailingComma = this.argumentListTrailingComma(argListNode);
    const selfCall =
      this.buildSelfTailCall(
        "THIS",
        {
          name: memberName,
          isCall: true,
          args,
          ...(omitted.length > 0 ? { omittedArguments: omitted } : {}),
          ...(trailingComma !== undefined ? { trailingComma } : {}),
          steps,
        },
        nodeToSourceSpan(node),
        caret,
      ) ??
      this.withOmittedArguments(
        {
          kind: "FunctionCallExpression",
          sourceSpan: nodeToSourceSpan(node),
          functionName: `THIS.${memberName}`,
          arguments: args,
          ...caret,
        } as FunctionCallExpression,
        argListNode,
      );
    // `THIS^.M().N();`: the selectors on the method's result, ending with a call
    const call = this.applyCallResultSelectors(selfCall, node);
    return {
      kind: "FunctionCallStatement",
      sourceSpan: nodeToSourceSpan(node),
      call:
        call.kind === "FunctionCallExpression" ||
        call.kind === "MethodCallExpression"
          ? call
          : selfCall,
    } as FunctionCallStatement;
  }

  /**
   * Build a SUPER call statement: SUPER.method(args); SUPER^(); or SUPER^.method(args);
   * Body call → functionName = "SUPER"; method call → functionName = "SUPER.method"
   */
  buildSuperCallStatement(node: CstNode): Statement | Statement[] {
    const children = node.children as CstChildren;
    const tailNode = getFirstNode(children.superMemberTail);
    const caret = children.Caret ? { bareCaret: true as const } : {};

    // SUPER.member := expr; / SUPER.member REF= variable;
    if (
      tailNode &&
      (children.Assign || children.AssignAttempt || children.RefAssign)
    ) {
      const buildTarget = (): VariableExpression => {
        const tail = this.buildMemberTail(tailNode);
        return {
          ...this.selfAccessVariable(
            "SUPER",
            tail.name,
            tail.steps,
            nodeToSourceSpan(tailNode),
          ),
          ...caret,
          ...(children.Caret ? { bareCaretSpan: nodeToSourceSpan(node) } : {}),
        };
      };
      if (children.RefAssign) {
        return {
          kind: "RefAssignStatement",
          sourceSpan: nodeToSourceSpan(node),
          target: buildTarget(),
          source: this.buildRefSource(
            children,
            node,
            getFirstNode(children.variable),
          ),
        };
      }
      const exprNode = getFirstNode(children.expression);
      const value =
        (exprNode ? this.buildExpression(exprNode) : undefined) ??
        this.createDummyLiteral(node);
      return single(this.buildAssignments(node, buildTarget, value));
    }

    // SUPER^() — parent body call (no method name)
    if (!tailNode) {
      const args: Argument[] = [];
      const argListNode = getFirstNode(children.argumentList);
      args.push(...this.buildArguments(argListNode));
      const bodyCall: FunctionCallExpression = this.withOmittedArguments(
        {
          kind: "FunctionCallExpression",
          sourceSpan: nodeToSourceSpan(node),
          functionName: "SUPER",
          arguments: args,
          ...caret,
        },
        argListNode,
      );
      const selected = this.applyCallResultSelectors(bodyCall, node);
      return {
        kind: "FunctionCallStatement",
        sourceSpan: nodeToSourceSpan(node),
        call:
          selected.kind === "FunctionCallExpression" ||
          selected.kind === "MethodCallExpression"
            ? selected
            : bodyCall,
      };
    }

    // SUPER.method(args), SUPER^.member[i].M(args) — parent method call
    const tail = this.buildMemberTail(tailNode);
    const selfCall = this.buildSelfTailCall(
      "SUPER",
      tail,
      nodeToSourceSpan(node),
      caret,
    ) ?? {
      kind: "FunctionCallExpression" as const,
      sourceSpan: nodeToSourceSpan(node),
      functionName: `SUPER.${tail.name}`,
      arguments: tail.args,
      ...caret,
    };
    const call = this.applyCallResultSelectors(selfCall, node);
    return {
      kind: "FunctionCallStatement",
      sourceSpan: nodeToSourceSpan(node),
      call:
        call.kind === "FunctionCallExpression" ||
        call.kind === "MethodCallExpression"
          ? call
          : selfCall,
    };
  }

  /**
   * Create a dummy variable expression for error recovery.
   */
  private createDummyVariable(node: CstNode): VariableExpression {
    return {
      kind: "VariableExpression",
      sourceSpan: nodeToSourceSpan(node),
      name: "_dummy",
      subscripts: [],
      fieldAccess: [],
      isDereference: false,
    };
  }

  /**
   * Try to extract an integer value from a simple expression CST node.
   * Handles integer literals and unary minus on integer literals.
   */
  private extractIntegerFromExpression(exprNode: CstNode): number | undefined {
    // Walk down expression → orExpression → xorExpression → ... → unaryExpression → primaryExpression → literal
    // Rather than tracing through every level, build the expression AST and check if it's a literal
    try {
      const expr = this.buildExpression(exprNode);
      if (!expr) return undefined;
      if (expr.kind === "LiteralExpression") {
        // A typed integer literal is exact (`SINT#16#FF` is -1)
        const exact = exactIntegerValue(expr);
        // Past 2^53 its double may be another: resolveArrayBounds refuses that
        if (exact !== undefined) return exactNumber(exact);
        // `TRUE`, `'5'` and `2.0` are no integers
        if (expr.literalType !== "INT") return undefined;
        const val = Number(expr.value);
        if (!isNaN(val) && Number.isInteger(val)) return val;
      }
      if (
        expr.kind === "UnaryExpression" &&
        expr.operator === "-" &&
        expr.operand.kind === "LiteralExpression" &&
        expr.operand.literalType === "INT"
      ) {
        // A typed literal is exact (`-SINT#16#FF` is 1, not -255)
        const exact = exactIntegerValue(expr);
        if (exact !== undefined) {
          return Number.isSafeInteger(Number(exact))
            ? Number(exact)
            : undefined;
        }
        const val = -Number(expr.operand.value);
        if (!isNaN(val) && Number.isInteger(val)) return val;
      }
      // Literal arithmetic (ARRAY[0..4-1]); a bound naming a constant is left
      // to resolveArrayBounds, which knows every scope
      if (expr.kind === "BinaryExpression") {
        return this.evaluateLiteralExpr(expr);
      }
    } catch {
      // Fall through
    }
    return undefined;
  }

  /**
   * Evaluate an expression of integer literals.
   * Supports basic integer arithmetic (+, -, *).
   */
  private evaluateLiteralExpr(expr: Expression): number | undefined {
    const value = this.evaluateLiteralBig(expr);
    if (value !== undefined) {
      const max = BigInt(Number.MAX_SAFE_INTEGER);
      return value >= -max && value <= max ? Number(value) : undefined;
    }
    // A REAL or BOOL literal in the arithmetic: as before, in a double
    return this.evaluateLiteralDouble(expr);
  }

  /** The bound arithmetic of non-integer literals, as it always was. */
  private evaluateLiteralDouble(expr: Expression): number | undefined {
    if (expr.kind === "LiteralExpression") {
      const val = Number(expr.value);
      return !isNaN(val) && Number.isInteger(val) ? val : undefined;
    }
    if (expr.kind === "UnaryExpression" && expr.operator === "-") {
      const val = this.evaluateLiteralDouble(expr.operand);
      return val !== undefined ? -val : undefined;
    }
    if (expr.kind === "BinaryExpression") {
      const left = this.evaluateLiteralDouble(expr.left);
      const right = this.evaluateLiteralDouble(expr.right);
      if (left === undefined || right === undefined) return undefined;
      switch (expr.operator) {
        case "+":
          return left + right;
        case "-":
          return left - right;
        case "*":
          return left * right;
        default:
          return undefined;
      }
    }
    return undefined;
  }

  /** Integer literal arithmetic exactly, past the precision of a double. */
  private evaluateLiteralBig(expr: Expression): bigint | undefined {
    if (expr.kind !== "BinaryExpression") {
      return exactIntegerValue(expr);
    }
    if (expr.kind === "BinaryExpression") {
      const left = this.evaluateLiteralBig(expr.left);
      const right = this.evaluateLiteralBig(expr.right);
      if (left === undefined || right === undefined) return undefined;
      switch (expr.operator) {
        case "+":
          return left + right;
        case "-":
          return left - right;
        case "*":
          return left * right;
        default:
          return undefined;
      }
    }
    return undefined;
  }

  /**
   * Extract statements from a statementList CST node.
   */
  private extractStatementsFromList(listNode?: CstNode): Statement[] {
    const stmts: Statement[] = [];
    if (listNode) {
      const listChildren = listNode.children as CstChildren;
      for (const stmtNode of getAllNodes(listChildren.statement)) {
        const stmt = this.buildStatement(stmtNode);
        if (stmt) stmts.push(...(Array.isArray(stmt) ? stmt : [stmt]));
      }
    }
    return stmts;
  }

  private createDummyLiteral(node: CstNode): LiteralExpression {
    return {
      kind: "LiteralExpression",
      sourceSpan: nodeToSourceSpan(node),
      literalType: "INT",
      value: 0,
      rawValue: "0",
    };
  }

  // ===========================================================================
  // Test File AST Building
  // ===========================================================================

  /**
   * Build a TestFile from the testFile CST node.
   */
  buildTestFile(cst: CstNode): import("./ast.js").TestFile {
    const children = cst.children as CstChildren;
    const testCases = getAllNodes(children.testCase).map((tc) =>
      this.buildTestCase(tc),
    );
    const result: import("./ast.js").TestFile = { fileName: "", testCases };
    const setupNode = getFirstNode(children.setupBlock);
    if (setupNode) {
      result.setup = this.buildSetupBlock(setupNode);
    }
    const teardownNode = getFirstNode(children.teardownBlock);
    if (teardownNode) {
      result.teardown = this.buildTeardownBlock(teardownNode);
    }
    return result;
  }

  /**
   * Build a SetupBlock from a setupBlock CST node.
   */
  buildSetupBlock(cst: CstNode): import("./ast.js").SetupBlock {
    const children = cst.children as CstChildren;
    const varBlocks = getAllNodes(children.varBlock).map((vb) =>
      this.buildVarBlock(vb),
    );
    const body = this.buildTestStatementList(
      getFirstNode(children.testStatementList)!,
    );
    return { varBlocks, body, sourceSpan: nodeToSourceSpan(cst) };
  }

  /**
   * Build a TeardownBlock from a teardownBlock CST node.
   */
  buildTeardownBlock(cst: CstNode): import("./ast.js").TeardownBlock {
    const children = cst.children as CstChildren;
    const body = this.buildTestStatementList(
      getFirstNode(children.testStatementList)!,
    );
    return { body, sourceSpan: nodeToSourceSpan(cst) };
  }

  /**
   * Build a TestCase from a testCase CST node.
   */
  buildTestCase(cst: CstNode): import("./ast.js").TestCase {
    const children = cst.children as CstChildren;
    const nameToken =
      getFirstToken(children.StringLiteral) ??
      getFirstToken(children.WideStringLiteral);
    // The name as text: quotes removed, `$` escapes decoded
    const name = nameToken ? decodeStringLiteral(nameToken.image) : "";
    const varBlocks = getAllNodes(children.varBlock).map((vb) =>
      this.buildVarBlock(vb),
    );
    const body = this.buildTestStatementList(
      getFirstNode(children.testStatementList)!,
    );
    return {
      name,
      varBlocks,
      body,
      sourceSpan: nodeToSourceSpan(cst),
    };
  }

  /**
   * Build a list of test statements from a testStatementList CST node.
   */
  buildTestStatementList(cst: CstNode): import("./ast.js").TestStatement[] {
    const children = cst.children as CstChildren;
    const stmts: import("./ast.js").TestStatement[] = [];
    for (const node of getAllNodes(children.testStatement)) {
      const stmt = this.buildTestStatement(node);
      if (Array.isArray(stmt)) stmts.push(...stmt);
      else stmts.push(stmt);
    }
    return stmts;
  }

  /**
   * Build a single test statement (assert call, mock statement, or regular statement).
   */
  buildTestStatement(
    cst: CstNode,
  ): import("./ast.js").TestStatement | import("./ast.js").TestStatement[] {
    const children = cst.children as CstChildren;
    const assertNode = getFirstNode(children.assertCall);
    if (assertNode) {
      return this.buildAssertCall(assertNode);
    }
    const advanceTimeNode = getFirstNode(children.advanceTimeStatement);
    if (advanceTimeNode) {
      return this.buildAdvanceTimeStatement(advanceTimeNode);
    }
    const mockNode = getFirstNode(children.mockStatement);
    if (mockNode) {
      return this.buildMockStatement(mockNode);
    }
    const mockVerifyNode = getFirstNode(children.mockVerifyStatement);
    if (mockVerifyNode) {
      return this.buildMockVerifyStatement(mockVerifyNode);
    }
    const stmtNode = getFirstNode(children.statement);
    if (stmtNode) {
      // An empty statement, `;`, builds nothing
      return this.buildStatement(stmtNode) ?? [];
    }
    throw new Error("Empty test statement");
  }

  /**
   * Build an AdvanceTimeStatement from an advanceTimeStatement CST node.
   */
  buildAdvanceTimeStatement(
    cst: CstNode,
  ): import("./ast.js").AdvanceTimeStatement {
    const children = cst.children as CstChildren;
    const exprNode = getFirstNode(children.expression);
    const duration = exprNode
      ? (this.buildExpression(exprNode) ?? this.createDummyLiteral(cst))
      : this.createDummyLiteral(cst);
    return {
      kind: "AdvanceTimeStatement",
      duration,
      sourceSpan: nodeToSourceSpan(cst),
    };
  }

  /** The instance a mock statement names, and its path (`[]` for a subscript, `^` for a dereference). */
  private buildMockedInstance(children: CstChildren): {
    instance: import("./ast.js").VariableExpression;
    instancePath: string[];
  } {
    const instance = this.buildVariableExpression(
      getFirstNode(children.variable)!,
    );
    const steps = (instance.accessChain ?? []).map((step) =>
      step.kind === "field"
        ? step.name
        : step.kind === "subscript"
          ? "[]"
          : "^",
    );
    return { instance, instancePath: [instance.name, ...steps] };
  }

  /**
   * Build a MockFBStatement or MockFunctionStatement from a mockStatement CST node.
   */
  buildMockStatement(
    cst: CstNode,
  ):
    | import("./ast.js").MockFBStatement
    | import("./ast.js").MockFunctionStatement {
    const children = cst.children as CstChildren;

    // MOCK_FUNCTION FuncName RETURNS expression ;
    if (children.MOCK_FUNCTION) {
      const nameToken = getFirstToken(children.Identifier);
      const functionName = [
        nameToken?.image ?? "",
        ...getAllIdentifierOrKeywordImages(children.identifierOrKeyword),
      ].join(".");
      const exprNode = getFirstNode(children.expression);
      const returnValue = exprNode
        ? (this.buildExpression(exprNode) ?? this.createDummyLiteral(cst))
        : this.createDummyLiteral(cst);
      return {
        kind: "MockFunctionStatement",
        functionName,
        returnValue,
        sourceSpan: nodeToSourceSpan(cst),
      };
    }

    // MOCK instance.path ;
    return {
      kind: "MockFBStatement",
      ...this.buildMockedInstance(children),
      sourceSpan: nodeToSourceSpan(cst),
    };
  }

  /**
   * Build a MockVerifyCalledStatement or MockVerifyCallCountStatement.
   */
  buildMockVerifyStatement(
    cst: CstNode,
  ):
    | import("./ast.js").MockVerifyCalledStatement
    | import("./ast.js").MockVerifyCallCountStatement {
    const children = cst.children as CstChildren;

    // MOCK_VERIFY_CALL_COUNT(instance.path, count)
    if (children.MOCK_VERIFY_CALL_COUNT) {
      const exprNode = getFirstNode(children.expression);
      const expectedCount = exprNode
        ? (this.buildExpression(exprNode) ?? this.createDummyLiteral(cst))
        : this.createDummyLiteral(cst);
      return {
        kind: "MockVerifyCallCountStatement",
        ...this.buildMockedInstance(children),
        expectedCount,
        sourceSpan: nodeToSourceSpan(cst),
      };
    }

    // MOCK_VERIFY_CALLED(instance.path)
    return {
      kind: "MockVerifyCalledStatement",
      ...this.buildMockedInstance(children),
      sourceSpan: nodeToSourceSpan(cst),
    };
  }

  /**
   * Build an AssertCall from an assertCall CST node.
   */
  buildAssertCall(cst: CstNode): import("./ast.js").AssertCall {
    const children = cst.children as CstChildren;

    // Determine assert type from which token was consumed
    let assertType: import("./ast.js").AssertType;
    const tokenNames: Array<[string, import("./ast.js").AssertType]> = [
      ["ASSERT_EQ", "ASSERT_EQ"],
      ["ASSERT_NEQ", "ASSERT_NEQ"],
      ["ASSERT_TRUE", "ASSERT_TRUE"],
      ["ASSERT_FALSE", "ASSERT_FALSE"],
      ["ASSERT_GT", "ASSERT_GT"],
      ["ASSERT_LT", "ASSERT_LT"],
      ["ASSERT_GE", "ASSERT_GE"],
      ["ASSERT_LE", "ASSERT_LE"],
      ["ASSERT_NEAR", "ASSERT_NEAR"],
    ];
    let found = false;
    assertType = "ASSERT_EQ"; // default, overridden below
    for (const [tokenName, type] of tokenNames) {
      if (getFirstToken(children[tokenName])) {
        assertType = type;
        found = true;
        break;
      }
    }
    if (!found) {
      throw new Error("Unknown assert type");
    }

    // Collect all expression arguments
    const allArgs = getAllNodes(children.expression)
      .map((e) => this.buildExpression(e))
      .filter((e): e is import("./ast.js").Expression => e !== undefined);

    // Check for optional message (last STRING literal argument)
    let message: string | undefined;
    let messageLiteral: import("./ast.js").LiteralExpression | undefined;
    const lastArg = allArgs[allArgs.length - 1];
    const minArgs = this.getMinAssertArgs(assertType);
    if (
      lastArg &&
      allArgs.length > minArgs &&
      lastArg.kind === "LiteralExpression" &&
      lastArg.literalType === "STRING"
    ) {
      message = lastArg.rawValue.replace(/^'|'$/g, "");
      messageLiteral = lastArg;
      allArgs.pop();
    }

    const result: import("./ast.js").AssertCall = {
      kind: "AssertCall",
      assertType,
      args: allArgs,
      sourceSpan: nodeToSourceSpan(cst),
    };
    if (message !== undefined) {
      result.message = message;
    }
    if (messageLiteral !== undefined) {
      result.messageLiteral = messageLiteral;
    }
    return result;
  }

  /**
   * Returns the minimum required argument count for an assert type.
   */
  private getMinAssertArgs(assertType: import("./ast.js").AssertType): number {
    switch (assertType) {
      case "ASSERT_TRUE":
      case "ASSERT_FALSE":
        return 1;
      case "ASSERT_EQ":
      case "ASSERT_NEQ":
      case "ASSERT_GT":
      case "ASSERT_LT":
      case "ASSERT_GE":
      case "ASSERT_LE":
        return 2;
      case "ASSERT_NEAR":
        return 3;
    }
  }
}

/**
 * Build an AST from a CST.
 * Convenience function that creates a builder and builds the AST.
 * @param cst - The Chevrotain CST root node
 * @param fileName - Optional source file name to set on all sourceSpan.file fields
 */
export function buildAST(cst: CstNode, fileName?: string): CompilationUnit {
  const builder = new ASTBuilder();
  const ast = builder.buildCompilationUnit(cst);
  if (fileName) {
    setFileOnSpans(ast, fileName);
  }
  return ast;
}

/**
 * Build a TestFile AST from a test file CST.
 * Convenience function that creates a builder and builds the test AST.
 * @param cst - The Chevrotain CST root node from parseTestSource()
 * @param fileName - The test file name
 */
export function buildTestAST(
  cst: CstNode,
  fileName: string,
): import("./ast.js").TestFile {
  const builder = new ASTBuilder();
  const testFile = builder.buildTestFile(cst);
  testFile.fileName = fileName;
  // Set file on all sourceSpan objects
  setFileOnSpans(testFile, fileName);
  return testFile;
}

/**
 * Recursively set the file field on all sourceSpan objects in an AST.
 */
function setFileOnSpans(root: unknown, fileName: string): void {
  const stack: unknown[] = [root];
  const seen = new Set<object>();
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    const obj = node as Record<string, unknown>;
    if (
      typeof obj.startLine === "number" &&
      typeof obj.endLine === "number" &&
      typeof obj.startCol === "number" &&
      typeof obj.endCol === "number" &&
      "file" in obj
    ) {
      obj.file = fileName;
      continue;
    }
    const span = obj.sourceSpan;
    if (
      span !== null &&
      typeof span === "object" &&
      "file" in (span as Record<string, unknown>)
    ) {
      (span as Record<string, unknown>).file = fileName;
    }
    if (node instanceof Map) stack.push(...node.values());
    for (const [key, value] of Object.entries(obj)) {
      if (key === "sourceSpan") continue;
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i--) stack.push(value[i]);
      } else if (typeof value === "object" && value !== null) {
        // Secondary spans such as methodNameSpan carry their own file field.
        if (
          key.endsWith("Span") &&
          "file" in (value as Record<string, unknown>)
        ) {
          (value as Record<string, unknown>).file = fileName;
        }
        stack.push(value);
      }
    }
  }
}
