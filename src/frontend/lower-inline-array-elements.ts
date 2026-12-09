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
  /** Upper-case names of the unit's own TYPEs. */
  declared: Set<string>;
  /** Upper-case name of the library being compiled; it qualifies the names it hoists. */
  owner: string;
  errors: CompileError[];
  iec3: boolean;
  seen: WeakSet<object>;
  /** The variable blocks in scope, one level per enclosing POU, innermost first. */
  levels: ReadonlyArray<readonly VarBlock[]>;
  /** Upper-case global CONSTANT names to their values' expressions. */
  globals: ReadonlyMap<string, Expression>;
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
 * global constants. A constant's value is read in the scope that declares it
 * (`levels` from its level outward), so an inner scope's same-named constant
 * never changes it. `unresolved` is the first local name that is no CONSTANT
 * with a value (or whose value names itself): the TYPE would read a global of
 * that name in its place.
 */
function localize(
  expr: Expression,
  levels: ReadonlyArray<readonly VarBlock[]>,
): { expr: Expression; local: boolean; unresolved?: string } {
  let local = false;
  let unresolved: string | undefined;
  const copy = (
    node: unknown,
    scope: ReadonlyArray<readonly VarBlock[]>,
    depth: number,
  ): unknown => {
    if (Array.isArray(node)) return node.map((n) => copy(n, scope, depth));
    if (typeof node !== "object" || node === null) return node;
    const record = node as Record<string, unknown>;
    if (
      record["kind"] === "VariableExpression" &&
      record["typedLiteral"] !== true &&
      ((record["subscripts"] as unknown[] | undefined) ?? []).length === 0 &&
      ((record["fieldAccess"] as unknown[] | undefined) ?? []).length === 0 &&
      record["isDereference"] !== true
    ) {
      const name = String(record["name"]);
      const upper = name.toUpperCase();
      for (let level = 0; level < scope.length; level++) {
        for (const block of scope[level]!) {
          const decl = block.declarations.find((d) =>
            d.names.some((n) => n.toUpperCase() === upper),
          );
          if (decl === undefined) continue;
          if (
            !block.isConstant ||
            decl.initialValue === undefined ||
            depth >= 32
          ) {
            unresolved ??= name;
            return node;
          }
          local = true;
          return {
            kind: "ParenthesizedExpression",
            sourceSpan: record["sourceSpan"],
            expression: copy(decl.initialValue, scope.slice(level), depth + 1),
          };
        }
      }
      return node;
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      out[key] = key === "sourceSpan" ? value : copy(value, scope, depth);
    }
    return out;
  };
  const result = copy(expr, levels, 0) as Expression;
  return {
    expr: local ? result : expr,
    local,
    ...(unresolved !== undefined ? { unresolved } : {}),
  };
}

/**
 * The integer value of a constant expression of literals and `globals`
 * (global CONSTANTs), if it has one.
 */
function integerValue(
  expr: Expression,
  globals: ReadonlyMap<string, Expression>,
  depth = 0,
): number | undefined {
  if (depth > 32) return undefined;
  switch (expr.kind) {
    case "VariableExpression": {
      const value =
        expr.subscripts.length === 0 &&
        expr.fieldAccess.length === 0 &&
        !expr.isDereference
          ? globals.get(expr.name.toUpperCase())
          : undefined;
      return value === undefined
        ? undefined
        : integerValue(value, globals, depth + 1);
    }
    case "LiteralExpression":
      return typeof expr.value === "number" && Number.isInteger(expr.value)
        ? expr.value
        : undefined;
    case "ParenthesizedExpression":
      return integerValue(expr.expression, globals, depth + 1);
    case "UnaryExpression": {
      const v = integerValue(expr.operand, globals, depth + 1);
      if (v === undefined) return undefined;
      return expr.operator === "-" ? -v : expr.operator === "+" ? v : undefined;
    }
    case "BinaryExpression": {
      const l = integerValue(expr.left, globals, depth + 1);
      const r = integerValue(expr.right, globals, depth + 1);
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
 * inline form reads it (the hoisted TYPE sees only global constants). A local
 * `N` with no integer value is refused, never read as a global of that name.
 */
function localizeLength(element: InlineArrayElement, walk: Walk): void {
  const type = element.definition.elementType;
  if (typeof type.maxLength !== "string") return;
  const length = type.maxLength;
  const name: Expression = {
    kind: "VariableExpression",
    sourceSpan: type.sourceSpan,
    name: length,
    subscripts: [],
    fieldAccess: [],
    isDereference: false,
  } as Expression;
  const result = localize(name, walk.levels);
  if (!result.local && result.unresolved === undefined) return;
  const value =
    result.unresolved === undefined
      ? integerValue(result.expr, walk.globals)
      : undefined;
  if (value !== undefined) {
    type.maxLength = value;
    return;
  }
  walk.errors.push(
    error(
      `The length of STRING(${length}) in ${element.written} must be an ` +
        `integer constant: ` +
        (result.unresolved !== undefined
          ? `'${result.unresolved}' is not a CONSTANT whose value can be read here`
          : `the value of '${length}' is not an integer`),
      type.sourceSpan,
    ),
  );
  type.maxLength = 1;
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
      if (bound === undefined) continue;
      const result = localize(bound, walk.levels);
      if (result.unresolved === undefined) {
        dim[end] = result.expr;
        continue;
      }
      walk.errors.push(
        error(
          `The bounds of ${element.written} must be integer constants: ` +
            `'${result.unresolved}' is not a CONSTANT whose value can be read here`,
          bound.sourceSpan,
        ),
      );
      dim[end] = {
        kind: "LiteralExpression",
        sourceSpan: bound.sourceSpan,
        literalType: "INT",
        value: 0,
        rawValue: "0",
      } as Expression;
    }
  }
  localizeLength(element, walk);
  // The key is the definition after lowering: its inner element's TYPE name
  // and local constants' values included, so two POUs whose constants differ
  // get two TYPEs
  const key = shape({
    dimensions: definition.dimensions,
    elementType: definition.elementType,
  }).toUpperCase();
  const resolved = resolvedText(definition, walk) ?? element.written;
  const known = walk.byKey.get(key);
  if (known !== undefined) {
    spell(known, element.written, resolved);
    return known;
  }
  const owner = walk.owner === "" ? "" : `${walk.owner.toUpperCase()}|`;
  const base = `${PREFIX}${hash(owner + key)}`;
  let name = base;
  for (let n = 2; walk.declared.has(name); n++) name = `${base}_${n}`;
  walk.byKey.set(key, name);
  walk.declared.add(name);
  spell(name, element.written, resolved);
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
  const outer = walk.levels;
  const blocks = record["varBlocks"];
  if (SCOPES.has(String(record["kind"])) && Array.isArray(blocks)) {
    walk.levels = [blocks as VarBlock[], ...outer];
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
  walk.levels = outer;
}

/** How messages spell one hoisted element TYPE. */
interface Spelling {
  /** The element as first written. */
  written: string;
  /** The element with its bounds and lengths as integers. */
  resolved: string;
  /** Another site wrote it otherwise (`ARRAY[0..N]` and `ARRAY[0..K]`). */
  mixed: boolean;
}

/**
 * Hoisted element TYPE name to its spelling, for messages. Names are hashes of
 * the element, so one name always means one element; the map only grows with
 * distinct elements.
 */
const WRITTEN = new Map<string, Spelling>();

/** The spelling messages give `name`: as written, unless two sites differ. */
function spelled(name: string): string | undefined {
  const s = WRITTEN.get(name.toUpperCase());
  return s === undefined ? undefined : s.mixed ? s.resolved : s.written;
}

/**
 * Record one site's spelling of `name`. Sites that write it differently name
 * constants each other's scope may not have, so messages then give the
 * resolved form.
 */
function spell(name: string, written: string, resolved: string): void {
  const known = WRITTEN.get(name);
  const plain = (t: string): string => t.replace(/\s+/g, "").toUpperCase();
  if (known === undefined) {
    WRITTEN.set(name, { written, resolved, mixed: false });
  } else if (plain(known.written) !== plain(written)) {
    known.mixed = true;
  }
}

/** `definition` with integer bounds and lengths, if each has a value. */
function resolvedText(
  definition: ArrayDefinition,
  walk: Walk,
): string | undefined {
  const dims: string[] = [];
  for (const d of definition.dimensions) {
    const start = d.start && integerValue(d.start, walk.globals);
    const end = d.end && integerValue(d.end, walk.globals);
    if (typeof start !== "number" || typeof end !== "number") return undefined;
    dims.push(`${start}..${end}`);
  }
  const type = definition.elementType;
  const element = type.name.toUpperCase().startsWith(PREFIX)
    ? spelled(type.name)
    : typeof type.maxLength === "number"
      ? `${type.name}(${type.maxLength})`
      : typeof type.maxLength === "string"
        ? undefined
        : type.name;
  return element === undefined
    ? undefined
    : `ARRAY[${dims.join(", ")}] OF ${element}`;
}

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
  // The archive's spelling wins over its source compiled earlier in-process
  for (const name of byName.keys()) {
    const written = libraryWritten(name, byName);
    if (written !== undefined) {
      WRITTEN.set(name, { written, resolved: written, mixed: false });
    }
  }
}

/**
 * Declare the element of every array of arrays in `unit` as a TYPE and point
 * the array at it. Mutates `unit`; a unit with none is untouched. Returns the
 * refusals: under the built-in iec-3 profile (`iec3`) any array of arrays, in
 * every dialect a variable-length element, and a bound or STRING length naming
 * a local that is no CONSTANT with an integer value.
 */
export function lowerInlineArrayElements(
  unit: CompilationUnit,
  iec3: boolean,
  /** The library being compiled, if one is. */
  owner = "",
): CompileError[] {
  const globals = new Map<string, Expression>();
  for (const block of [
    ...unit.globalVarBlocks,
    ...unit.configurations.flatMap((c) => c.varBlocks),
  ]) {
    if (!block.isConstant) continue;
    for (const decl of block.declarations) {
      if (decl.initialValue === undefined) continue;
      for (const n of decl.names)
        globals.set(n.toUpperCase(), decl.initialValue);
    }
  }
  const walk: Walk = {
    hoisted: [],
    byKey: new Map(),
    declared: new Set(unit.types.map((t) => t.name.toUpperCase())),
    owner,
    errors: [],
    iec3,
    seen: new WeakSet(),
    levels: [],
    globals,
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
        const written = spelled(name ?? "");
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
