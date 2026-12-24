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
 *
 * A subrange written as an element or as a result, `ARRAY[1..2] OF UINT(1..5)`
 * or `FUNCTION F : UINT(0..3)` (feature inline_subranges), goes the same way.
 */

import { leftChain } from "../ast-utils.js";
import type {
  BinaryExpression,
  ArrayDefinition,
  CompilationUnit,
  Expression,
  InlineArrayElement,
  InlineElementScope,
  TestFile,
  TypeDeclaration,
  TypeReference,
  VarBlock,
} from "./ast.js";
import {
  testCaseContainer,
  testSetupContainer,
  testFileTag,
} from "./lower-inline-types.js";
import { INLINE_ARRAY_ELEMENT_PLACEHOLDER } from "./ast-builder.js";
import type { CompileError } from "../types.js";
import { IEC_DEFAULT_STRING_LENGTH } from "../semantic/string-default-length.js";

/** Prefix of every hoisted element type's name. */
const PREFIX = "__INLINE_ELEMENT_";

/** AST kinds that start a scope of their own for array bounds. */
const POUS = new Set([
  "ProgramDeclaration",
  "FunctionDeclaration",
  "FunctionBlockDeclaration",
]);

/** Expression kinds a literal bound is made of. */
const LITERAL_KINDS = new Set([
  "LiteralExpression",
  "UnaryExpression",
  "BinaryExpression",
  "ParenthesizedExpression",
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
  /** Multi-library group compile: explicit owner of the file a hoisted declaration came from. */
  ownerOfFile?: (file: string | undefined) => string | undefined;
  errors: CompileError[];
  iec3: boolean;
  featureEnabled: boolean;
  /** Feature inline_subranges. */
  subranges: boolean;
  seen: WeakSet<object>;
  /** The POU (and METHOD) whose scope the bounds being walked are resolved in; none for global scope. */
  scope: InlineElementScope | undefined;
  /** Hoisted names whose spelling this walk has recorded. */
  spelled: Set<string>;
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
 * Whether `definition`'s bounds and lengths are literals at every depth: such
 * an element means one type wherever it is written.
 */
function literalShape(
  definition: InlineArrayElement["definition"],
  walk: Walk,
): boolean {
  let literal = true;
  const check = (node: unknown): void => {
    if (!literal || typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) {
      for (const n of node) check(n);
      return;
    }
    const record = node as Record<string, unknown>;
    const kind = String(record["kind"]);
    if (
      (kind.endsWith("Expression") && !LITERAL_KINDS.has(kind)) ||
      typeof record["maxLength"] === "string" ||
      typeof record["elementMaxLength"] === "string" ||
      (kind === "TypeReference" &&
        String(record["name"]).toUpperCase().startsWith(PREFIX) &&
        !walk.literal.has(String(record["name"]).toUpperCase()))
    ) {
      literal = false;
      return;
    }
    for (const [key, value] of Object.entries(record)) {
      if (key !== "sourceSpan") check(value);
    }
  };
  if (definition.kind === "SubrangeDefinition") {
    check([definition.lowerBound, definition.upperBound]);
  } else {
    check(definition.dimensions);
    check(definition.elementType);
  }
  return literal;
}

/** `node` as text with no source positions, to compare two bounds. */
function shape(node: unknown): string {
  return JSON.stringify(node, (key: string, value: unknown) =>
    key === "sourceSpan" ? undefined : value,
  );
}

/**
 * Declare `element` as a TYPE (its own inline element first) and return its
 * name. The name follows from the element's definition, its scope when it
 * names a constant, and the library being compiled: the same element written
 * twice is one type, and two libraries never declare one name. Binding by
 * shape (type-checker `sameElementArrays`) matches two TYPEs of one shape.
 */
function hoist(
  element: InlineArrayElement,
  walk: Walk,
  /** An enclosing element was refused under iec-3: one error per declaration. */
  refused = false,
): string {
  const definition = element.definition;
  const span = definition.sourceSpan;
  if (definition.kind === "SubrangeDefinition") {
    if (!walk.subranges) {
      walk.errors.push(
        error(
          walk.iec3
            ? `${element.written} as the element of an ARRAY or as a result is not ` +
                `IEC 61131-3 Ed. 3: it is a type name; declare it as a TYPE`
            : `${element.written} as the element of an ARRAY or as a result needs the feature inline_subranges`,
          span,
        ),
      );
    }
  } else if (definition.dimensions.some((d) => d.isVariableLength)) {
    walk.errors.push(
      error(
        element.target === true
          ? `${element.written} cannot be variable-length here: a POINTER TO an ARRAY as an element, a result or behind another pointer needs fixed bounds`
          : `${element.written} cannot be the element of an ARRAY: only the outer ` +
              `ARRAY of an array of arrays may be variable-length (ARRAY[*])`,
        span,
      ),
    );
  } else if (!walk.featureEnabled && !refused && element.target !== true) {
    walk.errors.push(
      error(
        walk.iec3
          ? `${element.written} as the element type of an ARRAY is not IEC ` +
              `61131-3 Ed. 3: an element type is a type name; declare it as a TYPE`
          : `${element.written} as the element type of an ARRAY needs the feature array_of_arrays`,
        span,
      ),
    );
  }
  if (definition.kind === "ArrayDefinition") {
    lowerDefinition(
      definition,
      walk,
      refused || (!walk.featureEnabled && element.target !== true),
    );
  }
  // A literal element is one type wherever it is written. One naming a
  // constant is one type per scope: array-bounds.ts resolves it there, as it
  // does the plain declarations beside it.
  const literal = literalShape(definition, walk);
  const scope = literal ? undefined : walk.scope;
  const member =
    scope?.accessor === undefined
      ? (scope?.method ?? "")
      : `${scope.accessor.property}.${scope.accessor.kind}`;
  const where =
    scope === undefined
      ? ""
      : `${scope.configuration === true ? "CONFIGURATION " : ""}${scope.pou}.${member}`.toUpperCase();
  const key = `${where}|${shape(
    definition.kind === "SubrangeDefinition"
      ? {
          baseType: definition.baseType,
          bounds: [definition.lowerBound, definition.upperBound],
        }
      : {
          dimensions: definition.dimensions,
          elementType: definition.elementType,
        },
  ).toUpperCase()}`;
  const hoistOwner = walk.ownerOfFile?.(span.file) ?? walk.owner;
  const ownerKey = `${hoistOwner.toUpperCase()}\u0000${key}`;
  const known = walk.byKey.get(ownerKey);
  if (known !== undefined) {
    spell(known, element.written, definition, walk);
    return known;
  }
  const owner = hoistOwner === "" ? "" : `${hoistOwner.toUpperCase()}|`;
  const base = `${PREFIX}${hash(owner + key)}`;
  let name = base;
  for (let n = 2; walk.declared.has(name); n++) name = `${base}_${n}`;
  walk.byKey.set(ownerKey, name);
  walk.declared.add(name);
  if (literal) walk.literal.add(name);
  spell(name, element.written, definition, walk);
  walk.hoisted.push({
    kind: "TypeDeclaration",
    sourceSpan: span,
    name,
    definition,
    inlineElement: element.written,
    ...(hoistOwner !== "" ? { libraryOwner: hoistOwner } : {}),
    ...(scope !== undefined ? { inlineScope: scope } : {}),
  });
  return name;
}

function lowerDefinition(
  definition: ArrayDefinition,
  walk: Walk,
  refused = false,
): void {
  // An element that points to an ARRAY
  lowerReference(definition.elementType, walk);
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
  const kind = String(record["kind"]);
  if (kind === "BinaryExpression") {
    const chain = leftChain(node as BinaryExpression);
    visit(chain[0]!.left, walk);
    for (const e of chain) visit(e.right, walk);
    return;
  }
  const name = String(record["name"]);
  if (POUS.has(kind)) walk.scope = { pou: name };
  else if (kind === "ConfigurationDeclaration") {
    walk.scope = { pou: name, configuration: true };
  }
  // An interface's declarations see only global constants
  else if (kind === "InterfaceDeclaration") walk.scope = undefined;
  else if (kind === "MethodDeclaration" && outer !== undefined) {
    walk.scope = { pou: outer.pou, method: name };
  }
  if (record["kind"] === "TypeReference") {
    lowerReference(node as TypeReference, walk);
  } else if (record["kind"] === "ArrayDefinition") {
    lowerDefinition(node as ArrayDefinition, walk);
  }
  for (const [key, value] of Object.entries(record)) {
    // Bodies hold no type written as an array of arrays
    if (key === "body" || key === "sourceSpan") continue;
    const own = walk.scope;
    if (
      kind === "PropertyDeclaration" &&
      own !== undefined &&
      (key === "getterVarBlocks" || key === "setterVarBlocks")
    ) {
      walk.scope = {
        pou: own.pou,
        accessor: {
          property: name,
          kind: key === "getterVarBlocks" ? "get" : "set",
        },
      };
    }
    visit(value, walk);
    walk.scope = own;
  }
  walk.scope = outer;
}

/**
 * Make one TYPE of the hoisted ones that came out alike once their bounds are
 * integers: `UINT(0..N)` of an INTERFACE and of the block that implements it.
 */
export function mergeInlineElementTypes(unit: CompilationUnit): void {
  const renamed = new Map<string, string>();
  const rename = (text: string): string =>
    text.replace(
      /__INLINE_ELEMENT_[0-9A-F]{8}(?:_\d+)?$/i,
      (name) => renamed.get(name.toUpperCase()) ?? name,
    );
  const renameIn = (type: TypeReference): void => {
    type.name = rename(type.name);
    if (type.elementTypeName !== undefined) {
      type.elementTypeName = rename(type.elementTypeName);
    }
  };
  const byShape = new Map<string, TypeDeclaration>();
  // An element is hoisted before the array that holds it
  const kept = unit.types.filter((type) => {
    if (type.inlineElement === undefined) return true;
    const { definition } = type;
    if (definition.kind === "ArrayDefinition") renameIn(definition.elementType);
    const key = `${type.libraryOwner ?? ""}|${shape(definition)}`.toUpperCase();
    const same = byShape.get(key);
    if (same === undefined) {
      byShape.set(key, type);
      return true;
    }
    renamed.set(type.name.toUpperCase(), same.name);
    const spelling = WRITTEN.get(same.name);
    if (spelling !== undefined && same.inlineElement !== type.inlineElement) {
      spelling.mixed = true;
    }
    return false;
  });
  if (renamed.size === 0) return;
  unit.types = kept;
  const seen = new WeakSet<object>();
  const visitNode = (node: unknown): void => {
    if (typeof node !== "object" || node === null || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach(visitNode);
      return;
    }
    if ((node as { kind?: unknown }).kind === "TypeReference") {
      renameIn(node as TypeReference);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key !== "sourceSpan") visitNode(value);
    }
  };
  visitNode(unit);
}

/** Whether `name` is a TYPE hoisted here from where it was written. */
export function isInlineElementType(name: string): boolean {
  return name.toUpperCase().startsWith(PREFIX);
}

/** How messages spell one hoisted element TYPE. */
interface Spelling {
  /** The element as first written. */
  written: string;
  /** Its definition, whose bounds are integers once array-bounds.ts ran. */
  definition?: ArrayDefinition;
  /** Another site wrote it otherwise (`ARRAY[0..N]` and `ARRAY[0..n + 0]`). */
  mixed: boolean;
}

/**
 * Hoisted element TYPE name to its spelling, for messages. A compile that
 * hoists a name replaces what an earlier compile recorded for it.
 */
const WRITTEN = new Map<string, Spelling>();

/** `name`'s element with integer bounds, if they are integers by now. */
function resolvedText(name: string, depth = 0): string | undefined {
  const s = WRITTEN.get(name.toUpperCase());
  if (s === undefined) return undefined;
  if (s.definition === undefined) return s.written;
  if (depth > 32) return undefined;
  const value = (e: Expression | undefined): string | undefined =>
    e?.kind === "LiteralExpression" && typeof e.value === "number"
      ? String(e.value)
      : e?.kind === "UnaryExpression" &&
          e.operator === "-" &&
          e.operand.kind === "LiteralExpression" &&
          typeof e.operand.value === "number"
        ? String(-e.operand.value)
        : undefined;
  const dims: string[] = [];
  for (const d of s.definition.dimensions) {
    const start = value(d.start);
    const end = value(d.end);
    if (start === undefined || end === undefined) return undefined;
    dims.push(`${start}..${end}`);
  }
  const type = s.definition.elementType;
  const element = type.name.toUpperCase().startsWith(PREFIX)
    ? resolvedText(type.name, depth + 1)
    : type.maxLength !== undefined
      ? `${type.name}(${type.maxLength})`
      : type.name;
  return element === undefined
    ? undefined
    : `ARRAY[${dims.join(", ")}] OF ${levelsText(type.referenceChain ?? [type.referenceKind])}${element}`;
}

/** `POINTER TO ` and the like, one per reference level. */
function levelsText(
  chain: ReadonlyArray<TypeReference["referenceKind"]>,
): string {
  return chain
    .map((level) =>
      level === "pointer_to"
        ? "POINTER TO "
        : level === "ref_to"
          ? "REF_TO "
          : level === "reference_to"
            ? "REFERENCE TO "
            : "",
    )
    .join("");
}

/** The spelling messages give `name`: as written, unless two sites differ. */
function spelled(name: string): string | undefined {
  const s = WRITTEN.get(name.toUpperCase());
  if (s === undefined) return undefined;
  return s.mixed ? (resolvedText(name) ?? s.written) : s.written;
}

/**
 * Record one site's spelling of `name`. Sites that write it differently may
 * name constants of different scopes, so messages then give the resolved form.
 */
function spell(
  name: string,
  written: string,
  shape: InlineArrayElement["definition"],
  walk: Walk,
): void {
  const definition =
    shape.kind === "ArrayDefinition" ? { definition: shape } : {};
  const known = WRITTEN.get(name);
  const plain = (t: string): string => t.replace(/\s+/g, "").toUpperCase();
  if (known === undefined || !walk.spelled.has(name)) {
    walk.spelled.add(name);
    WRITTEN.set(name, { written, ...definition, mixed: false });
  } else if (plain(known.written) !== plain(written)) {
    known.mixed = true;
  }
}

/** A loaded library's element TYPE as written, from its archive's shape. */
function libraryWritten(
  name: string,
  types: ReadonlyMap<string, LibraryElementType>,
  depth = 0,
): string | undefined {
  const t = types.get(name);
  if (t?.arrayDimensions === undefined && t?.baseType !== undefined) {
    return t.baseType;
  }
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
  const length =
    t.elementMaxLength === undefined ? "" : `(${t.elementMaxLength})`;
  return `ARRAY[${dims}] OF ${levelsText(t.elementReferenceChain ?? [])}${element}${length}`;
}

/** The shape a library archive records for an ARRAY alias. */
export interface LibraryElementType {
  arrayDimensions?: ReadonlyArray<{ start: number; end: number }>;
  elementTypeName?: string;
  elementReferenceChain?: ReadonlyArray<TypeReference["referenceKind"]>;
  elementMaxLength?: number | string;
  /** The base type of a subrange. */
  baseType?: string;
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
      WRITTEN.set(name, { written, mixed: false });
    }
  }
}

/**
 * Declare the element of every array of arrays in `unit` as a TYPE and point
 * the array at it. Mutates `unit`; a unit with none is untouched. Returns the
 * refusals: under the built-in iec-3 profile (`iec3`) any array of arrays, and
 * in every dialect a variable-length element. Bounds and lengths are left to
 * array-bounds.ts, in the scope recorded on each TYPE (`inlineScope`).
 */
export function lowerInlineArrayElements(
  unit: CompilationUnit,
  iec3: boolean,
  /** The library being compiled, if one is. */
  owner = "",
  featureEnabled = true,
  /** Multi-library group compile: explicit owner of a source file. */
  ownerOfFile?: (file: string | undefined) => string | undefined,
  subranges = true,
): CompileError[] {
  const walk: Walk = {
    hoisted: [],
    byKey: new Map(),
    declared: new Set(unit.types.map((t) => t.name.toUpperCase())),
    owner,
    ...(ownerOfFile !== undefined ? { ownerOfFile } : {}),
    errors: [],
    iec3,
    featureEnabled,
    subranges,
    seen: new WeakSet(),
    literal: new Set(),
    scope: undefined,
    spelled: new Set(),
  };
  visit(unit, walk);
  unit.types.push(...walk.hoisted);
  return walk.errors;
}

/**
 * Lower the inline ARRAY element of each array of arrays a test file's SETUP
 * or TEST blocks declare to a TYPE in `testFile.inlineTypes`, as the sources'
 * `lowerInlineArrayElements` does. Under iec-3 the Ed. 3 rule refuses it.
 */
export function lowerTestInlineArrayElements(
  testFile: TestFile,
  iec3 = false,
  featureEnabled = true,
  subranges = true,
): CompileError[] {
  const walk: Walk = {
    hoisted: [],
    byKey: new Map(),
    declared: new Set(
      (testFile.inlineTypes ?? []).map((t) => t.name.toUpperCase()),
    ),
    owner: testFileTag(testFile.fileName),
    errors: [],
    iec3,
    featureEnabled,
    subranges,
    seen: new WeakSet(),
    literal: new Set(),
    scope: undefined,
    spelled: new Set(),
  };
  const containers: Array<{ name: string; blocks: readonly VarBlock[] }> = [];
  if (testFile.setup) {
    containers.push({
      name: testSetupContainer(testFile.fileName),
      blocks: testFile.setup.varBlocks,
    });
  }
  testFile.testCases.forEach((tc, i) => {
    containers.push({
      name: testCaseContainer(testFile.fileName, i),
      blocks: tc.varBlocks,
    });
  });
  for (const { name, blocks } of containers) {
    walk.scope = { pou: name };
    for (const block of blocks) {
      for (const decl of block.declarations) {
        lowerReference(decl.type, walk);
      }
    }
    walk.scope = undefined;
  }
  if (walk.hoisted.length > 0) {
    testFile.inlineTypes = [...(testFile.inlineTypes ?? []), ...walk.hoisted];
  }
  return walk.errors;
}

/**
 * Each message's hoisted element type names as written, also inside the
 * compiler's inline-array names: `__INLINE_ARRAY___INLINE_ELEMENT_<hash>` and
 * `ARRAY OF __INLINE_ELEMENT_<hash>` read `ARRAY OF ARRAY[0..1] OF INT`,
 * `__VLA_1D___INLINE_ELEMENT_<hash>` reads `ARRAY[*] OF ARRAY[0..1] OF INT`.
 */
export function displayInlineElementTypes(diagnostics: CompileError[]): void {
  const pattern =
    /(?<![A-Za-z0-9_])(?:(__INLINE_ARRAY_)|__VLA_(\d+)D_)?(__INLINE_ELEMENT_[0-9A-Fa-f]{8}(?:_\d+)?)(?![A-Za-z0-9_])/g;
  for (const d of diagnostics) {
    if (!/__INLINE_ELEMENT_/i.test(d.message)) continue;
    // Two TYPEs one message would spell alike (`ARRAY[0..K]` in two scopes)
    // are given their resolved forms
    const text = new Map<string, string | undefined>();
    for (const m of d.message.matchAll(pattern)) {
      const name = (m[3] ?? "").toUpperCase();
      if (!text.has(name)) text.set(name, spelled(name));
    }
    for (const [name, t] of text) {
      const alike = [...text].filter(
        ([other, u]) => other !== name && u !== undefined && u === t,
      );
      if (alike.length === 0) continue;
      for (const n of [name, ...alike.map(([other]) => other)]) {
        text.set(n, resolvedText(n) ?? text.get(n));
      }
    }
    d.message = d.message.replace(
      pattern,
      (whole: string, inline?: string, rank?: string, name?: string) => {
        const written = text.get((name ?? "").toUpperCase());
        if (written === undefined) return whole;
        if (inline !== undefined) return `ARRAY OF ${written}`;
        if (rank !== undefined) {
          const n = Math.min(Math.max(Number(rank) || 1, 1), 32);
          return `ARRAY[${Array.from({ length: n }, () => "*").join(", ")}] OF ${written}`;
        }
        return written;
      },
    );
    // The other side of the same message (a VAR_EXTERNAL's named element).
    // By prefix: a TYPE declared under the compiler's own prefix reads as an array too
    d.message = d.message.replace(
      /(?<![A-Za-z0-9_])__INLINE_ARRAY_([A-Za-z_][A-Za-z0-9_]*)/g,
      "ARRAY OF $1",
    );
  }
}

/**
 * Whether two type names are one type once each hoisted element in them is
 * read as its resolved shape: a VAR_EXTERNAL's `ARRAY[0..1] OF ARRAY[0..3]`
 * and its VAR_GLOBAL's `ARRAY[0..1] OF ARRAY[0..N]` (N = 3) are two TYPEs of
 * one shape. Call once array bounds are integers.
 */
export function sameInlineElementTypes(
  a: string,
  b: string,
  types: readonly TypeDeclaration[],
  /** The types `a` names, when another compile unit declares them. */
  typesOfA: readonly TypeDeclaration[] = types,
): boolean {
  if (typesOfA === types && a.toUpperCase() === b.toUpperCase()) return true;
  return (
    withInlineElementShapes(a, typesOfA) === withInlineElementShapes(b, types)
  );
}

/** `name` in upper case, each hoisted element in it as its resolved shape. */
function withInlineElementShapes(
  name: string,
  types: readonly TypeDeclaration[],
): string {
  const byName = new Map(
    types
      .filter((t) => t.inlineElement !== undefined)
      .map((t) => [t.name.toUpperCase(), t.definition] as const),
  );
  if (byName.size === 0) return name.toUpperCase();
  const shapeOf = (name: string, depth: number): string | undefined => {
    const def = byName.get(name.toUpperCase());
    if (def?.kind !== "ArrayDefinition" || depth > 32) return undefined;
    const dims: string[] = [];
    for (const d of def.dimensions) {
      const start = d.start === undefined ? undefined : shape(d.start);
      const end = d.end === undefined ? undefined : shape(d.end);
      if (
        d.start?.kind !== "LiteralExpression" ||
        d.end?.kind !== "LiteralExpression"
      ) {
        // A bound that is no integer yet is compared as written
        dims.push(`${start ?? "*"}..${end ?? "*"}`);
      } else {
        dims.push(`${String(d.start.value)}..${String(d.end.value)}`);
      }
    }
    // The whole element type (pointer, reference kind and chain, inline
    // definition), an inner element as its own shape
    let inner: string | undefined = "";
    // A STRING's length as it is (the dialect's default lowered in), not
    // whether it was written
    const element = JSON.stringify(def.elementType, (key, value: unknown) => {
      if (
        key === "sourceSpan" ||
        key === "defaultLength" ||
        key === "elementDefaultLength"
      ) {
        return undefined;
      }
      // With no string_default_80 lowering, a STRING written without a length
      if (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value) &&
        /^W?STRING$/i.test(String((value as { name?: unknown }).name)) &&
        (value as { maxLength?: unknown }).maxLength === undefined
      ) {
        return { ...value, maxLength: IEC_DEFAULT_STRING_LENGTH };
      }
      if (
        key === "name" &&
        typeof value === "string" &&
        byName.has(value.toUpperCase())
      ) {
        const nested = shapeOf(value, depth + 1);
        if (nested === undefined) inner = undefined;
        return nested;
      }
      return value;
    });
    if (inner !== undefined) inner = element.toUpperCase();
    return inner === undefined ? undefined : `[${dims.join(",")}]${inner}`;
  };
  return name
    .replace(
      /__INLINE_ELEMENT_[0-9A-Fa-f]{8}(?:_\d+)?/g,
      (found) => shapeOf(found, 0) ?? found.toUpperCase(),
    )
    .toUpperCase();
}

/** Whether `name` is a TYPE hoisted from the element of an array of arrays. */
export function isInlineElementName(name: string): boolean {
  return /^__INLINE_ELEMENT_[0-9A-F]{8}(?:_\d+)?$/i.test(name);
}
