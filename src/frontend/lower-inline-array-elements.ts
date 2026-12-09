// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower the element of an array of arrays to a TYPE declaration.
 *
 *   a : ARRAY[0..2] OF ARRAY[0..1] OF INT;
 *     →  TYPE __INLINE_ELEMENT_<hash> : ARRAY[0..1] OF INT; END_TYPE
 *        a : ARRAY[0..2] OF __INLINE_ELEMENT_<hash>;
 *
 * TwinCAT and CODESYS accept an inline ARRAY as an array's element type; IEC
 * 61131-3 Ed. 3 wants a type name, so the built-in iec-3 profile refuses it.
 * The parser keeps such an element where it was written (`elementArray` on the
 * array, its element type name a placeholder). Compilation calls this once on
 * the merged unit, before every other lowering, so from then on the array is
 * an ARRAY OF a declared TYPE and takes that path everywhere (checks, bounds,
 * initializers, codegen, libraries). Messages name the element as written
 * ({@link displayInlineElementTypes}).
 */

import type {
  ArrayDefinition,
  CompilationUnit,
  Expression,
  InlineArrayElement,
  TestFile,
  TypeDeclaration,
  TypeReference,
  VarBlock,
} from "./ast.js";
import { INLINE_ARRAY_ELEMENT_PLACEHOLDER } from "./ast-builder.js";
import type { CompileError } from "../types.js";

/** Prefix of every hoisted element type's name. */
const PREFIX = "__INLINE_ELEMENT_";

/** A loaded library's name and the names of its TYPEs. */
export interface LibraryTypes {
  name: string;
  types: ReadonlySet<string>;
}

/** AST kinds whose variable blocks are in scope for the declarations inside them. */
const SCOPES = new Set([
  "ProgramDeclaration",
  "FunctionDeclaration",
  "FunctionBlockDeclaration",
  "MethodDeclaration",
  "PropertyDeclaration",
  "ActionDeclaration",
  "InterfaceDeclaration",
  "ConfigurationDeclaration",
]);

interface Walk {
  hoisted: TypeDeclaration[];
  /** An element's key ({@link hoist}) to the TYPE that declares it. */
  byKey: Map<string, string>;
  /** Hoisted TYPEs whose bounds and lengths are literals at every depth. */
  literal: Set<string>;
  /** Upper-case names of the unit's own TYPEs. */
  declared: Set<string>;
  /** Upper-case name of the library being compiled; it qualifies the names it hoists. */
  owner: string;
  /** The loaded libraries: upper-case name and TYPE names. */
  libraries: readonly LibraryTypes[];
  errors: CompileError[];
  iec3: boolean;
  seen: WeakSet<object>;
  /** The variable blocks in scope, innermost first. */
  scope: readonly VarBlock[];
}

function error(
  message: string,
  span: { startLine: number; startCol: number; file?: string },
): CompileError {
  return {
    message,
    line: span.startLine,
    column: span.startCol,
    severity: "error",
    ...(span.file !== undefined && span.file !== "" ? { file: span.file } : {}),
  };
}

/** 32-bit FNV-1a of `text`, as 8 hex digits. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).toUpperCase().padStart(8, "0");
}

/**
 * `expr` with each name of a local CONSTANT replaced by its value's
 * expression, as an inline array's bounds read it: the hoisted TYPE sees only
 * global constants. A local variable is left to the TYPE's bounds check.
 */
function localize(
  expr: Expression,
  scope: readonly VarBlock[],
  depth = 0,
): { expr: Expression; local: boolean } {
  let local = false;
  const copy = (node: unknown, level: number): unknown => {
    if (Array.isArray(node)) return node.map((n) => copy(n, level));
    if (typeof node !== "object" || node === null) return node;
    const record = node as Record<string, unknown>;
    if (
      record["kind"] === "VariableExpression" &&
      level < 32 &&
      ((record["subscripts"] as unknown[] | undefined) ?? []).length === 0 &&
      ((record["fieldAccess"] as unknown[] | undefined) ?? []).length === 0 &&
      record["isDereference"] !== true
    ) {
      const upper = String(record["name"]).toUpperCase();
      for (const block of scope) {
        const decl = block.declarations.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (decl === undefined) continue;
        if (!block.isConstant || decl.initialValue === undefined) return node;
        local = true;
        return {
          kind: "ParenthesizedExpression",
          sourceSpan: record["sourceSpan"],
          expression: copy(decl.initialValue, level + 1),
        };
      }
      return node;
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      out[key] = key === "sourceSpan" ? value : copy(value, level);
    }
    return out;
  };
  const result = copy(expr, depth) as Expression;
  return { expr: local ? result : expr, local };
}

/**
 * `definition`'s bounds and STRING length are literals, and so are its
 * element's at every depth: a library built from the same text means the same
 * type. A constant may have another value there, and a STRING with no length
 * another default.
 */
function literalShape(definition: ArrayDefinition, walk: Walk): boolean {
  const literal = (e: Expression | undefined): boolean =>
    e !== undefined &&
    (e.kind === "LiteralExpression" ||
      (e.kind === "UnaryExpression" &&
        (e.operator === "-" || e.operator === "+") &&
        e.operand.kind === "LiteralExpression"));
  const element = definition.elementType;
  const upper = element.name.toUpperCase();
  return (
    definition.dimensions.every((d) => literal(d.start) && literal(d.end)) &&
    (upper.startsWith(PREFIX) ? walk.literal.has(upper) : true) &&
    (/^W?STRING$/.test(upper) ? typeof element.maxLength === "number" : true)
  );
}

/** The integer value of a constant expression of literals, if it has one. */
function integerValue(expr: Expression, depth = 0): number | undefined {
  if (depth > 32) return undefined;
  switch (expr.kind) {
    case "LiteralExpression":
      return typeof expr.value === "number" && Number.isInteger(expr.value)
        ? expr.value
        : undefined;
    case "ParenthesizedExpression":
      return integerValue(expr.expression, depth + 1);
    case "UnaryExpression": {
      const v = integerValue(expr.operand, depth + 1);
      if (v === undefined) return undefined;
      return expr.operator === "-" ? -v : expr.operator === "+" ? v : undefined;
    }
    case "BinaryExpression": {
      const l = integerValue(expr.left, depth + 1);
      const r = integerValue(expr.right, depth + 1);
      if (l === undefined || r === undefined) return undefined;
      switch (expr.operator) {
        case "+":
          return l + r;
        case "-":
          return l - r;
        case "*":
          return l * r;
        case "/":
          return r === 0 ? undefined : Math.trunc(l / r);
        case "MOD":
          return r === 0 ? undefined : l % r;
        default:
          return undefined;
      }
    }
    default:
      return undefined;
  }
}

/**
 * The element's `STRING(N)` with `N` a local CONSTANT: its value, as the
 * inline form reads it (the hoisted TYPE sees only global constants).
 */
function localizeLength(
  element: TypeReference,
  scope: readonly VarBlock[],
): void {
  if (typeof element.maxLength !== "string") return;
  const name: Expression = {
    kind: "VariableExpression",
    sourceSpan: element.sourceSpan,
    name: element.maxLength,
    subscripts: [],
    fieldAccess: [],
    isDereference: false,
  } as Expression;
  const result = localize(name, scope);
  if (!result.local) return;
  const value = integerValue(result.expr);
  if (value !== undefined) element.maxLength = value;
}

/** `node` as text with no source positions, to compare two bounds. */
function shape(node: unknown): string {
  return JSON.stringify(node, (key: string, value: unknown) =>
    key === "sourceSpan" ? undefined : value,
  );
}

/**
 * Declare `element` as a TYPE (its own inline element first) and return its
 * name. The name follows from the element's lowered definition (and the
 * library being compiled), so the same element written twice (a VAR_GLOBAL
 * and its VAR_EXTERNAL, an argument and its parameter, a library and its user)
 * is one type, and two libraries never declare one name.
 */
function hoist(
  element: InlineArrayElement,
  walk: Walk,
  /** An enclosing element was refused under iec-3: one error per declaration. */
  refused = false,
): string {
  const definition = element.definition;
  const span = definition.sourceSpan;
  if (definition.dimensions.some((d) => d.isVariableLength)) {
    walk.errors.push(
      error(
        `${element.written} cannot be the element of an ARRAY: only the outer ` +
          `ARRAY of an array of arrays may be variable-length (ARRAY[*])`,
        span,
      ),
    );
  } else if (walk.iec3 && !refused) {
    walk.errors.push(
      error(
        `${element.written} as the element type of an ARRAY is not IEC ` +
          `61131-3 Ed. 3: an element type is a type name; declare it as a TYPE`,
        span,
      ),
    );
  }
  lowerDefinition(definition, walk, refused || walk.iec3);
  // A bound or STRING length naming a local CONSTANT takes its value
  for (const dim of definition.dimensions) {
    for (const end of ["start", "end"] as const) {
      const bound = dim[end];
      if (bound !== undefined) dim[end] = localize(bound, walk.scope).expr;
    }
  }
  localizeLength(definition.elementType, walk.scope);
  // The key is the definition after lowering: its inner element's TYPE name
  // and local constants' values included, so two POUs whose constants differ
  // get two TYPEs
  const key = shape({
    dimensions: definition.dimensions,
    elementType: definition.elementType,
  }).toUpperCase();
  const known = walk.byKey.get(key);
  if (known !== undefined) return known;
  const literal = literalShape(definition, walk);
  // A library that declares the same literal element gives its TYPE
  if (literal) {
    for (const library of walk.libraries) {
      const theirs = `${PREFIX}${hash(`${library.name.toUpperCase()}|${key}`)}`;
      if (library.types.has(theirs)) {
        walk.byKey.set(key, theirs);
        walk.literal.add(theirs);
        return theirs;
      }
    }
  }
  const owner = walk.owner === "" ? "" : `${walk.owner.toUpperCase()}|`;
  const base = `${PREFIX}${hash(owner + key)}`;
  let name = base;
  for (let n = 2; walk.declared.has(name); n++) name = `${base}_${n}`;
  walk.byKey.set(key, name);
  walk.declared.add(name);
  if (literal) walk.literal.add(name);
  WRITTEN.set(name, element.written);
  walk.hoisted.push({
    kind: "TypeDeclaration",
    sourceSpan: span,
    name,
    definition,
    inlineElement: element.written,
  });
  return name;
}

function lowerDefinition(
  definition: ArrayDefinition,
  walk: Walk,
  refused = false,
): void {
  const element = definition.elementArray;
  if (element === undefined) return;
  delete definition.elementArray;
  definition.elementType.name = hoist(element, walk, refused);
}

function lowerReference(type: TypeReference, walk: Walk): void {
  const element = type.elementArray;
  if (element === undefined) return;
  delete type.elementArray;
  const name = hoist(element, walk);
  const rename = (s: string): string =>
    s.replace(INLINE_ARRAY_ELEMENT_PLACEHOLDER, name);
  type.name = rename(type.name);
  if (type.elementTypeName !== undefined) {
    type.elementTypeName = rename(type.elementTypeName);
  }
  if (type.unresolvedArray !== undefined) {
    type.unresolvedArray.elementTypeName = rename(
      type.unresolvedArray.elementTypeName,
    );
  }
}

/** Walk the declarations (not the bodies) for arrays of arrays. */
function visit(node: unknown, walk: Walk): void {
  if (typeof node !== "object" || node === null) return;
  if (walk.seen.has(node)) return;
  walk.seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) visit(item, walk);
    return;
  }
  const record = node as Record<string, unknown>;
  const outer = walk.scope;
  const blocks = record["varBlocks"];
  if (SCOPES.has(String(record["kind"])) && Array.isArray(blocks)) {
    walk.scope = [...(blocks as VarBlock[]), ...outer];
  }
  if (record["kind"] === "TypeReference") {
    lowerReference(node as TypeReference, walk);
  } else if (record["kind"] === "ArrayDefinition") {
    lowerDefinition(node as ArrayDefinition, walk);
  }
  for (const [key, value] of Object.entries(record)) {
    // Bodies hold no type written as an array of arrays
    if (key === "body" || key === "sourceSpan") continue;
    visit(value, walk);
  }
  walk.scope = outer;
}

/**
 * Declare the element of every array of arrays in `unit` as a TYPE and point
 * the array at it. Mutates `unit`; a unit with none is untouched. Returns the
 * refusals: under the built-in iec-3 profile (`iec3`) any array of arrays, and
 * in every dialect a variable-length element.
 */
/**
 * Hoisted element TYPE name to the element as written, for messages. Names are
 * hashes of the element, so one name always means one element; the map only
 * grows with distinct elements.
 */
const WRITTEN = new Map<string, string>();

/** A loaded library's element TYPE as written, from its archive's shape. */
function libraryWritten(
  name: string,
  types: ReadonlyMap<string, LibraryElementType>,
  depth = 0,
): string | undefined {
  const t = types.get(name);
  if (t?.arrayDimensions === undefined || t.elementTypeName === undefined) {
    return undefined;
  }
  const element = t.elementTypeName.toUpperCase().startsWith(PREFIX)
    ? depth < 32
      ? libraryWritten(t.elementTypeName.toUpperCase(), types, depth + 1)
      : undefined
    : t.elementTypeName;
  if (element === undefined) return undefined;
  const dims = t.arrayDimensions.map((d) => `${d.start}..${d.end}`).join(", ");
  return `ARRAY[${dims}] OF ${element}`;
}

/** The shape a library archive records for an ARRAY alias. */
export interface LibraryElementType {
  arrayDimensions?: ReadonlyArray<{ start: number; end: number }>;
  elementTypeName?: string;
}

/** Record how messages spell the element TYPEs a library archive declares. */
export function registerLibraryElementTypes(
  types: ReadonlyArray<{ name: string } & LibraryElementType>,
): void {
  const byName = new Map(
    types
      .filter((t) => t.name.toUpperCase().startsWith(PREFIX))
      .map((t) => [t.name.toUpperCase(), t] as const),
  );
  for (const name of byName.keys()) {
    if (WRITTEN.has(name)) continue;
    const written = libraryWritten(name, byName);
    if (written !== undefined) WRITTEN.set(name, written);
  }
}

export function lowerInlineArrayElements(
  unit: CompilationUnit,
  iec3: boolean,
  /** The loaded libraries, in load order. */
  libraries: readonly LibraryTypes[] = [],
  /** The library being compiled, if one is. */
  owner = "",
): CompileError[] {
  const walk: Walk = {
    hoisted: [],
    byKey: new Map(),
    literal: new Set(),
    declared: new Set(unit.types.map((t) => t.name.toUpperCase())),
    owner,
    libraries,
    errors: [],
    iec3,
    seen: new WeakSet(),
    scope: [],
  };
  visit(unit, walk);
  unit.types.push(...walk.hoisted);
  return walk.errors;
}

/**
 * Refuse each array of arrays a test file's SETUP or TEST blocks declare: its
 * element is no TYPE the test file's analysis knows. One error per array.
 */
export function refuseTestInlineArrayElements(
  testFile: TestFile,
): CompileError[] {
  const errors: CompileError[] = [];
  const seen = new WeakSet<object>();
  const walk = (node: unknown): void => {
    if (typeof node !== "object" || node === null || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const record = node as Record<string, unknown>;
    const element = (record as { elementArray?: InlineArrayElement })
      .elementArray;
    if (
      (record["kind"] === "TypeReference" ||
        record["kind"] === "ArrayDefinition") &&
      element !== undefined
    ) {
      errors.push({
        ...error(
          `An ARRAY whose element is ${element.written} cannot be declared in ` +
            `a test file: declare ${element.written} as a TYPE in the sources ` +
            `and use its name`,
          element.definition.sourceSpan,
        ),
        file: testFile.fileName,
      });
      return;
    }
    for (const [key, value] of Object.entries(record)) {
      if (key === "body" || key === "sourceSpan") continue;
      walk(value);
    }
  };
  walk(testFile);
  return errors;
}

/**
 * Each message's hoisted element type names as written, also inside the
 * compiler's inline-array names: `__INLINE_ARRAY___INLINE_ELEMENT_<hash>` and
 * `ARRAY OF __INLINE_ELEMENT_<hash>` read `ARRAY OF ARRAY[0..1] OF INT`,
 * `__VLA_1D___INLINE_ELEMENT_<hash>` reads `ARRAY[*] OF ARRAY[0..1] OF INT`.
 */
export function displayInlineElementTypes(diagnostics: CompileError[]): void {
  for (const d of diagnostics) {
    if (!/__INLINE_ELEMENT_/i.test(d.message)) continue;
    d.message = d.message.replace(
      /(?<![A-Za-z0-9_])(?:(__INLINE_ARRAY_)|__VLA_(\d+)D_)?(__INLINE_ELEMENT_[0-9A-Fa-f]{8}(?:_\d+)?)(?![A-Za-z0-9_])/g,
      (whole: string, inline?: string, rank?: string, name?: string) => {
        const written = WRITTEN.get((name ?? "").toUpperCase());
        if (written === undefined) return whole;
        if (inline !== undefined) return `ARRAY OF ${written}`;
        if (rank !== undefined) {
          const n = Math.min(Math.max(Number(rank) || 1, 1), 32);
          return `ARRAY[${Array.from({ length: n }, () => "*").join(", ")}] OF ${written}`;
        }
        return written;
      },
    );
  }
}
