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
  /** Upper-case written element to the TYPE that declares it. */
  byText: Map<string, string>;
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

/** Every bound of `definition` is an integer literal, maybe signed. */
function literalBounds(definition: ArrayDefinition): boolean {
  const literal = (e: Expression | undefined): boolean =>
    e !== undefined &&
    (e.kind === "LiteralExpression" ||
      (e.kind === "UnaryExpression" &&
        (e.operator === "-" || e.operator === "+") &&
        e.operand.kind === "LiteralExpression"));
  return definition.dimensions.every((d) => literal(d.start) && literal(d.end));
}

/** `node` as text with no source positions, to compare two bounds. */
function shape(node: unknown): string {
  return JSON.stringify(node, (key: string, value: unknown) =>
    key === "sourceSpan" ? undefined : value,
  );
}

/**
 * Declare `element` as a TYPE (its own inline element first) and return its
 * name. The name follows from the element as written (and the library being
 * compiled), so the same element written twice (a VAR_GLOBAL and its
 * VAR_EXTERNAL, an argument and its parameter, a library and its user) is one
 * type, and two libraries never declare one name.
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
  // A bound naming a local CONSTANT takes its value: the key then holds it
  let local = false;
  for (const dim of definition.dimensions) {
    for (const end of ["start", "end"] as const) {
      const bound = dim[end];
      if (bound === undefined) continue;
      const result = localize(bound, walk.scope);
      dim[end] = result.expr;
      local ||= result.local;
    }
  }
  const key =
    element.written.toUpperCase() +
    (local ? ` ${shape(definition.dimensions)}` : "");
  const known = walk.byText.get(key);
  if (known !== undefined) return known;
  // A library that declares the same element (literal bounds only: a
  // constant may differ there) gives its TYPE
  if (literalBounds(definition)) {
    for (const library of walk.libraries) {
      const theirs = `${PREFIX}${hash(`${library.name.toUpperCase()}|${key}`)}`;
      if (library.types.has(theirs)) {
        walk.byText.set(key, theirs);
        return theirs;
      }
    }
  }
  const owner = walk.owner === "" ? "" : `${walk.owner.toUpperCase()}|`;
  const base = `${PREFIX}${hash(owner + key)}`;
  let name = base;
  for (let n = 2; walk.declared.has(name); n++) name = `${base}_${n}`;
  walk.byText.set(key, name);
  walk.declared.add(name);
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
    byText: new Map(),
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
 * Each message's hoisted element type names as written:
 * `ARRAY OF __INLINE_ELEMENT_<hash>` reads `ARRAY OF ARRAY[0..1] OF INT`.
 */
export function displayInlineElementTypes(
  diagnostics: CompileError[],
  types: readonly TypeDeclaration[],
): void {
  const written = new Map<string, string>();
  for (const t of types) {
    if (t.inlineElement !== undefined) {
      written.set(t.name.toUpperCase(), t.inlineElement);
    }
  }
  if (written.size === 0) return;
  for (const d of diagnostics) {
    if (!/__INLINE_ELEMENT_/i.test(d.message)) continue;
    d.message = d.message.replace(
      /\b__INLINE_ELEMENT_[A-Za-z0-9_]*/g,
      (whole) => written.get(whole.toUpperCase()) ?? whole,
    );
  }
}
