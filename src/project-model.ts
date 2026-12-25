// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Project Model
 *
 * This module defines the project model interfaces and provides a builder
 * that constructs the project model from the AST. It also performs validation
 * of the project structure, including VAR_GLOBAL and VAR_EXTERNAL resolution.
 */

import { ACCUMULATOR_PREFIX } from "./il/il-to-st.js";
import type {
  ReferenceKind,
  CompilationUnit,
  ConfigurationDeclaration,
  ResourceDeclaration,
  TaskDeclaration,
  TypeDeclaration,
  ProgramInstance,
  ProgramDeclaration,
  FunctionDeclaration,
  FunctionBlockDeclaration,
  VarBlock,
  VarDeclaration,
  Expression,
  VariableExpression,
  FunctionCallExpression,
} from "./frontend/ast.js";
import { createDefaultSourceSpan } from "./frontend/ast.js";
import type { CompileError, SourceSpan } from "./types.js";
import { walkAST } from "./ast-utils.js";
import {
  isInlineElementName,
  sameInlineElementTypes,
} from "./frontend/lower-inline-array-elements.js";
import { ELEMENTARY_TYPES } from "./semantic/type-utils.js";
import { IEC_DEFAULT_STRING_LENGTH } from "./semantic/string-default-length.js";
import type {
  LibraryGlobalEntry,
  LibraryTypeEntry,
  StlibArchive,
} from "./library/library-manifest.js";
import { exactTimeLiteralNanoseconds } from "./literal-utils.js";
import {
  foldTaskConstant,
  type TaskConstant,
  type TaskConstantLookup,
} from "./semantic/task-properties.js";
import { parseAddress } from "./semantic/located-addresses.js";
import { declarationNamed } from "./frontend/declaration-index.js";
import {
  subrangeText,
  writtenTypeName,
  type TypeLookup,
} from "./frontend/inline-type-text.js";
import {
  buildLibraryTypeDefinition,
  libraryGlobalType,
} from "./library/library-loader.js";

/** Names no TYPE, FUNCTION_BLOCK or INTERFACE may take (CHAR and WCHAR are free in TwinCAT). */
const RESERVED_TYPE_NAMES: ReadonlySet<string> = new Set(
  Object.keys(ELEMENTARY_TYPES).filter((n) => n !== "CHAR" && n !== "WCHAR"),
);

export { exactTimeLiteralNanoseconds };

// =============================================================================
// Project Model Interfaces
// =============================================================================

/**
 * Library reference with namespace information.
 */
export interface LibraryReference {
  /** Library name */
  name: string;
  /** Namespace identifier for the library */
  namespace: string;
  /** Optional path to library files */
  path?: string;
}

/**
 * Project configuration for namespace and library management.
 */
export interface ProjectConfig {
  /** Project name */
  name: string;
  /** Namespace identifier (defaults to project name if not specified) */
  namespace?: string;
  /** Referenced libraries */
  libraries: LibraryReference[];
}

/**
 * Time value representation for task intervals.
 */
export interface TimeValue {
  /** Time in nanoseconds */
  nanoseconds: number;
  /** Time in nanoseconds, exact (LTIME spans past 2^53 ns) */
  exact: bigint;
  /** Original string representation */
  rawValue: string;
}

/**
 * Variable declaration in the project model.
 */
export interface ProjectVarDeclaration {
  name: string;
  typeName: string;
  maxLength?: number | string; // For STRING(n) / WSTRING(n) parameterized length; string for constant names
  /** Set when that length is the dialect's default, none written. */
  defaultLength?: true;
  elementDefaultLength?: true;
  /**
   * Declared initialiser, kept as the AST expression.
   *
   * Codegen lowers it with the same expression emitter it uses for statement
   * bodies. An earlier version flattened this to a string here, which silently
   * dropped every composite initialiser (array literals, structure
   * initializers) — `expressionToString` had no case for them — and forced
   * codegen to re-implement literal lowering for the string form.
   */
  initialValue?: Expression;
  isConstant: boolean;
  isRetain: boolean;
  /** True for a VAR_IN_OUT parameter or program member (passed by reference). */
  isInOut?: true;
  /** A read-only VAR_IN_OUT CONSTANT parameter: passed by reference, never written. */
  isInOutConstant?: true;
  address?: string;
  /** For inline ARRAY types (typeName like __INLINE_ARRAY_<T>) — bounds carried
   *  through so codegen can reconstruct Array1D<T, L, U>. Without this, a
   *  variable typed __INLINE_ARRAY_DINT emits as IEC___INLINE_ARRAY_DINT
   *  (an undefined type) because the bounds were dropped. */
  arrayDimensions?: Array<{ start: number; end: number }>;
  /** Element type for inline arrays (e.g. "DINT"). */
  elementTypeName?: string;
  /** Element reference levels for an inline array of pointers or references. */
  elementReferenceChain?: ReferenceKind[];
  /** STRING / WSTRING length of an inline array's element. */
  elementMaxLength?: number | string;
  /** Pointer/reference qualifier carried through from the AST TypeReference. */
  referenceKind?: string;
  /** Every reference level, outermost first, when there is more than one. */
  referenceChain?: ReferenceKind[];
}

/**
 * External variable declaration (reference to global).
 *
 * Carries the same type-shape metadata as ProjectVarDeclaration so codegen
 * can reconstruct Array1D<...> / IEC_Ptr<...> for VAR_EXTERNAL references
 * to inline-array or pointer globals. Without these, codegen falls through
 * to mapVarTypeToCpp's IEC_${name} default and emits broken types like
 * IEC___INLINE_ARRAY_DINT.
 */
export interface VarExternalDeclaration {
  name: string;
  typeName: string;
  maxLength?: number | string;
  /** Set when that length is the dialect's default, none written. */
  defaultLength?: true;
  elementDefaultLength?: true;
  arrayDimensions?: Array<{ start: number; end: number }>;
  elementTypeName?: string;
  elementReferenceChain?: ReferenceKind[];
  /** STRING / WSTRING length of an inline array's element. */
  elementMaxLength?: number | string;
  referenceKind?: string;
  referenceChain?: ReferenceKind[];
  /** The block was declared VAR_EXTERNAL CONSTANT. */
  constant?: true;
  /** Location of the declaration, so a "no matching VAR_GLOBAL" diagnostic can
   *  point at the offending line instead of being emitted file-less. */
  sourceSpan?: SourceSpan;
}

/**
 * Program declaration in the project model.
 */
export interface ProgramDecl {
  name: string;
  varDeclarations: ProjectVarDeclaration[];
  varExternal: VarExternalDeclaration[];
  hasBody: boolean;
}

/**
 * Program instance declaration.
 */
export interface ProgramInstanceDecl {
  instanceName: string;
  programType: string;
  taskName?: string;
  /** Set when another RESOURCE of the CONFIGURATION has an instance of this name. */
  qualified?: {
    /** The name of its C++ member. */
    member: string;
    /** `RESOURCE.INSTANCE`, its path in the debug table. */
    path: string;
  };
}

/** The C++ member of the configuration class that holds a program instance. */
export function instanceMemberName(instance: ProgramInstanceDecl): string {
  return instance.qualified?.member ?? instance.instanceName;
}

/** The path of a program instance in the debug table. */
export function instancePathName(instance: ProgramInstanceDecl): string {
  return instance.qualified?.path ?? instance.instanceName;
}

/** The task of a RESOURCE that declares none; 65535 is the lowest PRIORITY. */
const DEFAULT_TASK = { name: "DEFAULT", priority: 65535 } as const;

/**
 * Task declaration in the project model.
 */
export interface TaskDecl {
  name: string;
  interval?: TimeValue;
  priority?: number;
  /** Set for a task without a periodic start (INTERVAL zero, or only a SINGLE): its programs never run. */
  notStarted?: true;
  programInstances: ProgramInstanceDecl[];
}

/**
 * Resource declaration in the project model.
 */
export interface ResourceDecl {
  name: string;
  processor: string;
  tasks: TaskDecl[];
}

/**
 * Configuration declaration in the project model.
 */
export interface ConfigurationDecl {
  name: string;
  globalVars: ProjectVarDeclaration[];
  resources: ResourceDecl[];
}

/**
 * Function declaration in the project model.
 */
export interface FunctionDecl {
  name: string;
  /** Absent for a FUNCTION without a result. */
  returnType?: string;
  parameters: ProjectVarDeclaration[];
}

/**
 * Function block declaration in the project model.
 */
export interface FunctionBlockDecl {
  name: string;
  inputs: ProjectVarDeclaration[];
  outputs: ProjectVarDeclaration[];
  inouts: ProjectVarDeclaration[];
  locals: ProjectVarDeclaration[];
  /** VAR_EXTERNAL references to configuration globals. IEC 61131-3 permits a
   *  function block (unlike a function) to access globals via VAR_EXTERNAL. */
  varExternal: VarExternalDeclaration[];
}

/**
 * The complete project model.
 */
export interface ProjectModel {
  configurations: ConfigurationDecl[];
  programs: Map<string, ProgramDecl>;
  functions: Map<string, FunctionDecl>;
  functionBlocks: Map<string, FunctionBlockDecl>;

  /** Project configuration (optional, for namespace support) */
  config?: ProjectConfig;
}

/**
 * Get the effective namespace for a project model.
 * Returns the configured namespace, or the project name, or "strucpp" as fallback.
 */
export function getProjectNamespace(model: ProjectModel): string {
  if (model.config?.namespace) {
    return model.config.namespace;
  }
  if (model.config?.name) {
    return model.config.name;
  }
  return "strucpp";
}

/**
 * Resolve a qualified name to its namespace and local name.
 * Returns undefined if the name is not qualified.
 */
export function resolveQualifiedName(
  name: string,
): { namespace: string; localName: string } | undefined {
  const dotIndex = name.indexOf(".");
  if (dotIndex === -1) {
    return undefined;
  }
  return {
    namespace: name.substring(0, dotIndex),
    localName: name.substring(dotIndex + 1),
  };
}

/**
 * Convert an IEC qualified name to C++ qualified name.
 * Replaces dots with double colons.
 */
export function toQualifiedCppName(name: string): string {
  return name.replace(/\./g, "::");
}

/**
 * Convert an AST VarDeclaration to a ProjectVarDeclaration.
 *
 * Module-level so both the project-model builder and
 * {@link collectFileScopeGlobals} produce identical records.
 */
export function toProjectVarDeclaration(
  name: string,
  decl: VarDeclaration,
  block: VarBlock,
): ProjectVarDeclaration {
  // Use conditional spreading for optional properties to comply with exactOptionalPropertyTypes
  return {
    name,
    typeName: decl.type.name,
    isConstant: block.isConstant && block.blockType !== "VAR_IN_OUT",
    isRetain: block.isRetain,
    ...(block.blockType === "VAR_IN_OUT" ? { isInOut: true as const } : {}),
    ...(block.isConstant && block.blockType === "VAR_IN_OUT"
      ? { isInOutConstant: true as const }
      : {}),
    ...(decl.initialValue !== undefined
      ? { initialValue: decl.initialValue }
      : {}),
    ...(decl.address !== undefined ? { address: decl.address } : {}),
    ...(decl.type.maxLength !== undefined
      ? { maxLength: decl.type.maxLength }
      : {}),
    ...(decl.type.defaultLength === true
      ? { defaultLength: true as const }
      : {}),
    ...(decl.type.elementDefaultLength === true
      ? { elementDefaultLength: true as const }
      : {}),
    // Carry inline-array metadata through so codegen can rebuild
    // Array1D<T, L, U> instead of falling through to mapVarTypeToCpp's
    // IEC_${name} branch (which produces IEC___INLINE_ARRAY_<T>).
    ...(decl.type.arrayDimensions !== undefined
      ? { arrayDimensions: decl.type.arrayDimensions }
      : {}),
    ...(decl.type.elementTypeName !== undefined
      ? { elementTypeName: decl.type.elementTypeName }
      : {}),
    ...(decl.type.elementReferenceChain !== undefined
      ? { elementReferenceChain: decl.type.elementReferenceChain }
      : {}),
    ...(decl.type.elementMaxLength !== undefined
      ? { elementMaxLength: decl.type.elementMaxLength }
      : {}),
    ...(decl.type.referenceKind !== undefined &&
    decl.type.referenceKind !== "none"
      ? { referenceKind: decl.type.referenceKind }
      : {}),
    ...(decl.type.referenceChain !== undefined
      ? { referenceChain: decl.type.referenceChain }
      : {}),
  };
}

/**
 * Give the accumulator temporaries of IL PROGRAMs in `model` the types the
 * analysis found (semantic/il-accumulators.ts): the model is built before it.
 */
export function updateAccumulatorTypes(
  model: ProjectModel,
  ast: CompilationUnit,
): void {
  for (const prog of ast.programs) {
    const held = model.programs.get(prog.name.toUpperCase())?.varDeclarations;
    if (held === undefined) continue;
    for (const block of prog.varBlocks) {
      for (const decl of block.declarations) {
        const name = decl.names[0] ?? "";
        if (!name.startsWith(ACCUMULATOR_PREFIX)) continue;
        const at = held.findIndex((v) => v.name === name);
        if (at >= 0) held[at] = toProjectVarDeclaration(name, decl, block);
      }
    }
  }
}

/**
 * Collect the file-level VAR_GLOBAL blocks of a compilation unit, keyed by
 * upper-case name.
 *
 * These are a different animal from CONFIGURATION VAR_GLOBALs: they are emitted
 * as plain file-scope storage that every POU already reaches by name, with no
 * `GlobalVar<V>` wrapper and no mutex. A VAR_EXTERNAL that names one therefore
 * needs no pointer member and no pointer threading — the declaration only
 * documents the access, and the body resolves straight to the global. Both the
 * project model (which drops such externals from a POU's pointer-plumbing list)
 * and codegen (same, for function blocks) use this to tell the two apart.
 */
export function collectFileScopeGlobals(
  ast: CompilationUnit,
): Map<string, ProjectVarDeclaration> {
  const globals = new Map<string, ProjectVarDeclaration>();
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        globals.set(
          name.toUpperCase(),
          toProjectVarDeclaration(name, decl, block),
        );
      }
    }
  }
  return globals;
}

/** Supplied constants' values by upper-cased name, which a STRING length may name. */
type LengthConstants = ReadonlyMap<string, number>;

/** A STRING/WSTRING declaration's length; a plain one has the default length. */
function declaredStringLength(
  decl: { typeName: string; maxLength?: number | string },
  constants: LengthConstants,
): number | string | undefined {
  const upper = decl.typeName.toUpperCase();
  if (upper !== "STRING" && upper !== "WSTRING") return undefined;
  const len = decl.maxLength ?? IEC_DEFAULT_STRING_LENGTH;
  if (typeof len !== "string") return len;
  return constants.get(len.toUpperCase()) ?? len.toUpperCase();
}

/** An array's outer bounds and element, as a global and a VAR_EXTERNAL carry them. */
interface ArrayShape {
  arrayDimensions?: Array<{ start: number; end: number }>;
  elementTypeName?: string;
  elementReferenceChain?: ReferenceKind[];
  elementMaxLength?: number | string;
  elementDefaultLength?: true;
}

/** A CONFIGURATION global as a VAR_EXTERNAL is compared with it. */
interface ExternalTarget extends ArrayShape {
  typeName: string;
  configName: string;
  maxLength?: number | string;
  defaultLength?: true;
  referenceKind?: string;
  referenceChain?: ReferenceKind[];
}

/** The outer bounds of an inline ARRAY type, as written in ST. */
function boundsText(dims: ArrayShape["arrayDimensions"]): string {
  return (dims ?? []).map((d) => `${d.start}..${d.end}`).join(", ");
}

/** The element of an inline ARRAY type, as `stringLengthsDiffer` takes it. */
function elementOf(type: ArrayShape): {
  typeName: string;
  maxLength?: number | string;
} {
  return {
    typeName: type.elementTypeName ?? "",
    ...(type.elementMaxLength !== undefined
      ? { maxLength: type.elementMaxLength }
      : {}),
  };
}

/** Whether two inline ARRAY types have other outer bounds or STRING element lengths (an unknown shape: no). */
function arrayShapesDiffer(
  a: ArrayShape,
  b: ArrayShape,
  constants: LengthConstants,
): boolean {
  return (
    a.arrayDimensions !== undefined &&
    b.arrayDimensions !== undefined &&
    (boundsText(a.arrayDimensions) !== boundsText(b.arrayDimensions) ||
      stringLengthsDiffer(elementOf(a), elementOf(b), constants))
  );
}

/** `POINTER TO ` and the like, one per reference level, as written in ST. */
function referenceText(
  chain: readonly ReferenceKind[] | undefined,
  kind?: string,
): string {
  const levels = chain ?? (kind === undefined ? [] : [kind]);
  return levels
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

/** An inline ARRAY type for a message. */
function arrayTypeText(type: ArrayShape, typeOf: TypeLookup): string {
  return `ARRAY[${boundsText(type.arrayDimensions)}] OF ${referenceText(type.elementReferenceChain)}${stringTypeText(elementOf(type), typeOf)}`;
}

/** The type of a global or a VAR_EXTERNAL, its reference levels included, for a message. */
function declaredTypeText(
  type: Omit<ExternalTarget, "configName">,
  typeOf: TypeLookup,
): string {
  const target =
    type.arrayDimensions !== undefined && type.elementTypeName !== undefined
      ? arrayTypeText(type, typeOf)
      : type.typeName.startsWith("__INLINE_ARRAY_")
        ? `ARRAY OF ${type.typeName.slice("__INLINE_ARRAY_".length)}`
        : stringTypeText(type, typeOf);
  return referenceText(type.referenceChain, type.referenceKind) + target;
}

/** Whether two declarations, or their ARRAY elements, have other reference levels (`POINTER TO INT`, `INT`). */
function referenceLevelsDiffer(
  a: Omit<ExternalTarget, "configName">,
  b: Omit<ExternalTarget, "configName">,
): boolean {
  return (
    referenceText(a.referenceChain, a.referenceKind) !==
      referenceText(b.referenceChain, b.referenceKind) ||
    referenceText(a.elementReferenceChain) !==
      referenceText(b.elementReferenceChain)
  );
}

/**
 * The declared and the expected type of a VAR_EXTERNAL that does not match its
 * global (`expected 'A' but found 'B'`); undefined when they agree.
 */
export function externalTypeMismatch(
  target: Omit<ExternalTarget, "configName">,
  ext: Omit<ExternalTarget, "configName">,
  types: readonly TypeDeclaration[],
  typeOf: TypeLookup,
  constants: LengthConstants = new Map(),
  /** The types of `target`, when another compile unit declares it. */
  targetTypes: readonly TypeDeclaration[] = types,
): string | undefined {
  const agree =
    sameTypeNames(target.typeName, ext.typeName, types, typeOf, targetTypes) &&
    !referenceLevelsDiffer(target, ext) &&
    !stringLengthsDiffer(target, ext, constants) &&
    !arrayShapesDiffer(target, ext, constants);
  return agree
    ? undefined
    : `expected '${declaredTypeText(target, typeOf)}' but found '${declaredTypeText(ext, typeOf)}'`;
}

/** The TYPEs `archive` hoisted from its arrays of arrays, a plain STRING in them of length `plain`. */
function libraryInlineElements(
  archive: StlibArchive,
  plain: number,
): TypeDeclaration[] {
  return archive.manifest.types
    .filter((t) => isInlineElementName(t.name))
    .map((t) => ({
      kind: "TypeDeclaration",
      sourceSpan: createDefaultSourceSpan(),
      name: t.name,
      inlineElement: t.name,
      definition: buildLibraryTypeDefinition(t, plain),
    }));
}

/**
 * externalTypeMismatch of a VAR_EXTERNAL and a library's global. A plain STRING
 * has the default length of the dialect that compiled it: two plain ones agree.
 */
export function libraryExternalMismatch(
  entry: LibraryGlobalEntry,
  archive: StlibArchive,
  ext: Omit<ExternalTarget, "configName">,
  unitTypes: readonly TypeDeclaration[],
  typeOf: TypeLookup,
  /** The length this compile gives a plain STRING. */
  plainLength: number,
  constants: LengthConstants = new Map(),
): string | undefined {
  const plain = archive.manifest.stringDefaultLength;
  const type = libraryGlobalType(entry, plain);
  const declaration: VarDeclaration = {
    kind: "VarDeclaration",
    sourceSpan: type.sourceSpan,
    names: [entry.name],
    type,
  };
  const target = toProjectVarDeclaration(entry.name, declaration, {
    kind: "VarBlock",
    sourceSpan: type.sourceSpan,
    blockType: "VAR_GLOBAL",
    isConstant: false,
    isRetain: false,
    isNonRetain: false,
    declarations: [declaration],
  });
  const written = {
    outer: ext.maxLength !== undefined && ext.defaultLength !== true,
    element:
      ext.elementMaxLength !== undefined && ext.elementDefaultLength !== true,
  };
  if (
    !written.outer &&
    (target.maxLength === undefined || target.defaultLength === true)
  ) {
    delete target.maxLength;
    if (ext.maxLength !== undefined) target.maxLength = ext.maxLength;
  }
  if (
    !written.element &&
    (target.elementMaxLength === undefined ||
      target.elementDefaultLength === true)
  ) {
    delete target.elementMaxLength;
    if (ext.elementMaxLength !== undefined) {
      target.elementMaxLength = ext.elementMaxLength;
    }
  }
  let mismatch: string | undefined;
  for (const length of new Set([
    plain ?? IEC_DEFAULT_STRING_LENGTH,
    plainLength,
  ])) {
    const own = libraryInlineElements(archive, length);
    const lookup: TypeLookup = (name) =>
      typeOf(name) ??
      own.find((t) => t.name.toUpperCase() === name.toUpperCase());
    const found = externalTypeMismatch(
      target,
      ext,
      unitTypes,
      lookup,
      constants,
      own,
    );
    if (found === undefined) return undefined;
    mismatch ??= found;
  }
  return mismatch;
}

/** Two STRING/WSTRING declarations of different lengths, a supplied constant by its value (the same name agrees). */
function stringLengthsDiffer(
  a: { typeName: string; maxLength?: number | string },
  b: { typeName: string; maxLength?: number | string },
  constants: LengthConstants,
): boolean {
  const la = declaredStringLength(a, constants);
  const lb = declaredStringLength(b, constants);
  if (la === undefined || lb === undefined) return false;
  if (typeof la !== typeof lb) return false;
  return la !== lb;
}

/** `STRING(n)` as declared, for a mismatch message. */
function stringTypeText(
  decl: { typeName: string; maxLength?: number | string },
  typeOf: TypeLookup,
): string {
  return decl.maxLength !== undefined
    ? `${decl.typeName}(${decl.maxLength})`
    : writtenTypeName(decl.typeName, typeOf);
}

/** Whether `a` and `b` name one type, or two subranges of one base and range. */
function sameTypeNames(
  a: string,
  b: string,
  types: readonly TypeDeclaration[],
  typeOf: TypeLookup,
  typesOfA: readonly TypeDeclaration[] = types,
): boolean {
  if (sameInlineElementTypes(a, b, types, typesOfA)) return true;
  const range = subrangeText(a, typeOf);
  return range !== undefined && range === subrangeText(b, typeOf);
}

/**
 * Result of building the project model.
 */
export interface ProjectModelResult {
  success: boolean;
  model: ProjectModel;
  errors: CompileError[];
  warnings: CompileError[];
}

// =============================================================================
// Time Literal Parsing
// =============================================================================

/** Milliseconds from 1970-01-01 to a date and time; Date.UTC reads the years 0 to 99 as 1900 to 1999. */
function utcMilliseconds(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.setUTCHours(hour, minute, second);
}

/**
 * Parse a TIME literal string to nanoseconds.
 * Supports formats like T#20ms, T#1s, T#100us, TIME#1h2m3s, etc.
 */
/**
 * Parse an IEC 61131-3 DATE literal (`D#YYYY-MM-DD` /
 * `DATE#YYYY-MM-DD`) into **days since the Unix epoch (UTC)**.
 *
 * Why days and not nanoseconds: `iec_date.hpp` stores `IEC_DATE` as
 * signed days, and helpers like `DT_FROM_DATE_AND_TOD` multiply the
 * raw stored value by `DT_NS_PER_DAY` to compose a DT — that math
 * only works if DATE is days.  An earlier version of this helper
 * lowered to nanoseconds, which silently broke `DATE_TO_DAYS`,
 * `DT_FROM_DATE_AND_TOD`, and every `TO_<int>(DATE)` conversion
 * (they'd return the raw ns count instead of the day count).
 *
 * Returns `0n` (Unix epoch) for any unparsable input rather than
 * throwing, mirroring `parseTimeLiteral`.
 */
export function parseDateLiteralToDays(literal: string): bigint {
  const stripped = literal.replace(/^(LDATE|LD|DATE|D)#/i, "");
  const m = stripped.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return 0n;
  const MS_PER_DAY = 86_400_000n;
  const ms = utcMilliseconds(Number(m[1]), Number(m[2]), Number(m[3]));
  return BigInt(ms) / MS_PER_DAY;
}

/**
 * Parse an IEC TIME_OF_DAY literal (`TOD#HH:MM:SS[.fff]` /
 * `TIME_OF_DAY#…`) into nanoseconds since midnight. The optional
 * fractional-seconds tail is treated as a decimal fraction of a
 * second, capped at sub-nanosecond precision (extra digits beyond
 * 9 are truncated, not rounded — there's no IEC-standardised
 * rounding mode). Returns 0 for unparsable input.
 */
export function parseTodLiteralToNs(literal: string): bigint {
  const stripped = literal.replace(
    /^(LTIME_OF_DAY|LTOD|TIME_OF_DAY|TOD)#/i,
    "",
  );
  const m = stripped.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d+))?)?$/);
  if (!m) return 0n;
  const hh = m[1] ?? "0";
  const mm = m[2] ?? "0";
  const ss = m[3] ?? "0";
  const frac = m[4] ?? "";
  const NS_PER_SEC = 1_000_000_000n;
  const NS_PER_MIN = 60n * NS_PER_SEC;
  const NS_PER_HOUR = 60n * NS_PER_MIN;
  const fracPadded = (frac + "000000000").slice(0, 9);
  return (
    BigInt(hh) * NS_PER_HOUR +
    BigInt(mm) * NS_PER_MIN +
    BigInt(ss) * NS_PER_SEC +
    BigInt(fracPadded || "0")
  );
}

/**
 * Parse an IEC DATE_AND_TIME literal (`DT#YYYY-MM-DD-HH:MM:SS[.fff]`
 * / `DATE_AND_TIME#…`) into nanoseconds since the Unix epoch (UTC).
 * Returns 0 for unparsable input.
 */
export function parseDtLiteralToNs(literal: string): bigint {
  const stripped = literal.replace(
    /^(LDATE_AND_TIME|LDT|DATE_AND_TIME|DT)#/i,
    "",
  );
  const m = stripped.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})-(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d+))?)?$/,
  );
  if (!m) return 0n;
  const y = m[1] ?? "0";
  const mo = m[2] ?? "0";
  const d = m[3] ?? "0";
  const hh = m[4] ?? "0";
  const mm = m[5] ?? "0";
  const ss = m[6] ?? "0";
  const frac = m[7] ?? "";
  const ms = utcMilliseconds(
    Number(y),
    Number(mo),
    Number(d),
    Number(hh),
    Number(mm),
    Number(ss),
  );
  const fracPadded = (frac + "000000000").slice(0, 9);
  return BigInt(ms) * 1_000_000n + BigInt(fracPadded || "0");
}

export function parseTimeLiteral(literal: string): TimeValue {
  const exact = exactTimeLiteralNanoseconds(literal);
  return { nanoseconds: Number(exact), exact, rawValue: literal };
}

// =============================================================================
// Project Model Builder
// =============================================================================

/**
 * Builds a ProjectModel from a CompilationUnit AST.
 */
export class ProjectModelBuilder {
  private errors: CompileError[] = [];
  private warnings: CompileError[] = [];
  private programs: Map<string, ProgramDecl> = new Map();
  private functions: Map<string, FunctionDecl> = new Map();
  private functionBlocks: Map<string, FunctionBlockDecl> = new Map();
  private configurations: ConfigurationDecl[] = [];

  /** File-level VAR_GLOBALs by upper-case name — see collectFileScopeGlobals. */
  private fileScopeGlobals: Map<string, ProjectVarDeclaration> = new Map();
  /** Each FUNCTION's VAR_EXTERNAL references to CONFIGURATION globals (validated, not in the model). */
  private functionExternals: Map<string, VarExternalDeclaration[]> = new Map();
  /** The VAR_EXTERNALs of each METHOD, with how messages name it. */
  private methodExternals: Array<{
    label: string;
    externals: VarExternalDeclaration[];
  }> = [];
  /** Globals of the loaded libraries, by upper-case name. */
  private libraryGlobals = new Map<
    string,
    { entry: LibraryGlobalEntry; archive: StlibArchive }
  >();
  private readonly lengthConstants: LengthConstants;
  /** Types of the loaded libraries, by upper-case name. */
  private libraryTypes = new Map<string, LibraryTypeEntry>();
  /** The declaration of a type of the sources, else of a library. */
  private readonly typeOf: TypeLookup = (name) => {
    const upper = name.toUpperCase();
    const own = declarationNamed(this.unit?.types, upper);
    if (own !== undefined) return own;
    const entry = this.libraryTypes.get(upper);
    if (entry === undefined) return undefined;
    const { subrangeLow: low, subrangeHigh: high } = entry;
    return {
      definition: buildLibraryTypeDefinition(entry),
      ...(low !== undefined
        ? { librarySubrange: { low, ...(high !== undefined ? { high } : {}) } }
        : {}),
    };
  };

  constructor(
    globalConstants: Readonly<Record<string, number>> = {},
    private readonly plainStringLength: number = IEC_DEFAULT_STRING_LENGTH,
  ) {
    this.lengthConstants = new Map(
      Object.entries(globalConstants).map(([k, v]) => [k.toUpperCase(), v]),
    );
  }

  /**
   * Build the project model from an AST.
   */
  build(
    ast: CompilationUnit,
    libraries: readonly StlibArchive[] = [],
    syntaxErrors = false,
  ): ProjectModelResult {
    this.errors = [];
    this.warnings = [];
    this.libraryGlobals = new Map();
    this.libraryTypes = new Map();
    for (const archive of libraries) {
      for (const type of archive.manifest.types) {
        const key = type.name.toUpperCase();
        if (!this.libraryTypes.has(key)) this.libraryTypes.set(key, type);
      }
      for (const entry of archive.manifest.globals ?? []) {
        const key = entry.name.toUpperCase();
        if (!this.libraryGlobals.has(key)) {
          this.libraryGlobals.set(key, {
            entry,
            archive,
          });
        }
      }
    }
    this.programs = new Map();
    this.functions = new Map();
    this.functionExternals = new Map();
    this.methodExternals = [];
    this.functionBlocks = new Map();
    this.configurations = [];
    this.fileScopeGlobals = collectFileScopeGlobals(ast);
    this.unit = ast;

    // First pass: collect all program, function, and function block declarations
    for (const prog of ast.programs) {
      this.processProgram(prog);
    }

    for (const func of ast.functions) {
      this.processFunction(func);
    }

    // Recovery from a syntax error may invent or repeat a name
    if (!syntaxErrors) this.checkTypeNames(ast);
    for (const fb of ast.functionBlocks) {
      this.processFunctionBlock(fb);
    }

    // Second pass: process configurations and validate references
    for (const config of ast.configurations) {
      this.processConfiguration(config);
    }

    // Third pass: validate VAR_EXTERNAL references
    this.validateExternalReferences();

    return {
      success: this.errors.length === 0,
      model: {
        configurations: this.configurations,
        programs: this.programs,
        functions: this.functions,
        functionBlocks: this.functionBlocks,
      },
      errors: this.errors,
      warnings: this.warnings,
    };
  }

  /**
   * Process a program declaration.
   */
  private processProgram(prog: ProgramDeclaration): void {
    const name = prog.name.toUpperCase();

    if (this.programs.has(name)) {
      this.addError(
        `Duplicate program declaration: ${prog.name}`,
        prog.sourceSpan.startLine,
        prog.sourceSpan.startCol,
        prog.sourceSpan.file,
      );
      return;
    }

    const varDeclarations: ProjectVarDeclaration[] = [];
    const varExternal: VarExternalDeclaration[] = [];

    for (const block of prog.varBlocks) {
      if (block.blockType === "VAR_EXTERNAL") {
        for (const decl of block.declarations) {
          for (const varName of decl.names) {
            // Carry type-shape metadata through so codegen can rebuild
            // Array1D<...> / IEC_Ptr<...> instead of falling through to
            // mapVarTypeToCpp's IEC_${name} default.
            this.addVarExternal(
              varExternal,
              this.convertVarExternal(varName, decl, block.isConstant === true),
              `program '${prog.name}'`,
            );
          }
        }
      } else {
        for (const decl of block.declarations) {
          for (const varName of decl.names) {
            varDeclarations.push(toProjectVarDeclaration(varName, decl, block));
          }
        }
      }
    }

    this.processMethodExternals(prog);
    this.programs.set(name, {
      name: prog.name,
      varDeclarations,
      varExternal,
      hasBody: prog.body.length > 0,
    });
  }

  /** Collect the VAR_EXTERNALs the methods of a PROGRAM or FUNCTION_BLOCK declare. */
  private processMethodExternals(
    pou: ProgramDeclaration | FunctionBlockDeclaration,
  ): void {
    for (const method of pou.methods) {
      const label = `method '${pou.name}.${method.name}'`;
      const externals: VarExternalDeclaration[] = [];
      for (const block of method.varBlocks) {
        if (block.blockType !== "VAR_EXTERNAL") continue;
        for (const decl of block.declarations) {
          for (const varName of decl.names) {
            this.addVarExternal(
              externals,
              this.convertVarExternal(varName, decl, block.isConstant === true),
              label,
            );
          }
        }
      }
      if (externals.length > 0) this.methodExternals.push({ label, externals });
    }
  }

  /**
   * Process a function declaration.
   */
  private processFunction(func: FunctionDeclaration): void {
    const name = func.name.toUpperCase();

    if (this.functions.has(name)) {
      this.addError(
        `Duplicate function declaration: ${func.name}`,
        func.sourceSpan.startLine,
        func.sourceSpan.startCol,
        func.sourceSpan.file,
      );
      return;
    }

    const parameters: ProjectVarDeclaration[] = [];
    const externals: VarExternalDeclaration[] = [];

    for (const block of func.varBlocks) {
      if (block.blockType === "VAR_EXTERNAL") {
        for (const decl of block.declarations) {
          for (const varName of decl.names) {
            this.addVarExternal(
              externals,
              this.convertVarExternal(varName, decl, block.isConstant === true),
              `function '${func.name}'`,
            );
          }
        }
      }
      if (block.blockType === "VAR_INPUT") {
        for (const decl of block.declarations) {
          for (const varName of decl.names) {
            parameters.push(toProjectVarDeclaration(varName, decl, block));
          }
        }
      }
    }

    this.functions.set(name, {
      name: func.name,
      ...(func.returnType !== undefined
        ? { returnType: func.returnType.name }
        : {}),
      parameters,
    });
    this.functionExternals.set(name, externals);
  }

  /**
   * TYPEs, INTERFACEs and POUs share one set of names. A TYPE, INTERFACE or
   * FUNCTION_BLOCK has no elementary type's name either.
   */
  private checkTypeNames(ast: CompilationUnit): void {
    const declared = new Map<string, string>();
    const check = (
      what: string,
      { name, sourceSpan }: { name: string; sourceSpan: SourceSpan },
    ): void => {
      const upper = name.toUpperCase();
      const other = declared.get(upper);
      const callable = what === "FUNCTION" || what === "PROGRAM";
      const message =
        !callable && RESERVED_TYPE_NAMES.has(upper)
          ? `${what} '${name}' has the name of an elementary type; rename it`
          : other === what
            ? `Duplicate ${what} declaration: ${name}`
            : other !== undefined
              ? `'${name}' names two declarations: ${other} and ${what}`
              : undefined;
      if (message !== undefined) {
        const { startLine, startCol, file } = sourceSpan;
        this.addError(message, startLine, startCol, file);
      }
      declared.set(upper, other ?? what);
    };
    for (const type of ast.types) check("TYPE", type);
    for (const iface of ast.interfaces) check("INTERFACE", iface);
    const blocks = new Set<string>();
    for (const fb of ast.functionBlocks) {
      // Two blocks of one name: processFunctionBlock's error
      if (blocks.has(fb.name.toUpperCase())) continue;
      blocks.add(fb.name.toUpperCase());
      check("FUNCTION_BLOCK", fb);
    }
    // Two FUNCTIONs or PROGRAMs of one name have their own errors
    for (const [what, pous] of [
      ["FUNCTION", ast.functions],
      ["PROGRAM", ast.programs],
    ] as const) {
      const seen = new Set<string>();
      for (const pou of pous) {
        if (seen.has(pou.name.toUpperCase())) continue;
        seen.add(pou.name.toUpperCase());
        check(what, pou);
      }
    }
  }

  /**
   * Process a function block declaration.
   */
  private processFunctionBlock(fb: FunctionBlockDeclaration): void {
    const name = fb.name.toUpperCase();

    if (this.functionBlocks.has(name)) {
      this.addError(
        `Duplicate function block declaration: ${fb.name}`,
        fb.sourceSpan.startLine,
        fb.sourceSpan.startCol,
        fb.sourceSpan.file,
      );
      return;
    }

    const inputs: ProjectVarDeclaration[] = [];
    const outputs: ProjectVarDeclaration[] = [];
    const inouts: ProjectVarDeclaration[] = [];
    const locals: ProjectVarDeclaration[] = [];
    const varExternal: VarExternalDeclaration[] = [];

    for (const block of fb.varBlocks) {
      // VAR_EXTERNAL references a configuration global — captured separately so
      // it's validated (and code-generated) as a global reference, not lumped
      // in with the FB's own locals.
      if (block.blockType === "VAR_EXTERNAL") {
        for (const decl of block.declarations) {
          for (const varName of decl.names) {
            this.addVarExternal(
              varExternal,
              this.convertVarExternal(varName, decl, block.isConstant === true),
              `function block '${fb.name}'`,
            );
          }
        }
        continue;
      }

      const target =
        block.blockType === "VAR_INPUT"
          ? inputs
          : block.blockType === "VAR_OUTPUT"
            ? outputs
            : block.blockType === "VAR_IN_OUT"
              ? inouts
              : locals;

      for (const decl of block.declarations) {
        for (const varName of decl.names) {
          target.push(toProjectVarDeclaration(varName, decl, block));
        }
      }
    }

    this.processMethodExternals(fb);
    this.functionBlocks.set(name, {
      name: fb.name,
      inputs,
      outputs,
      inouts,
      locals,
      varExternal,
    });
  }

  /**
   * Process a configuration declaration.
   */
  private processConfiguration(config: ConfigurationDeclaration): void {
    const { startLine, startCol, file } = config.sourceSpan;
    const first = this.configurations[0];
    if (
      config.name !== "" &&
      this.configurations.some(
        (c) => c.name.toUpperCase() === config.name.toUpperCase(),
      )
    ) {
      this.addError(
        `Duplicate CONFIGURATION '${config.name}'`,
        startLine,
        startCol,
        file,
      );
    } else if (first !== undefined) {
      this.addWarning(
        `CONFIGURATION '${config.name}' is compiled, but its program instances are not in the debug table nor in the program --build makes: these take the first CONFIGURATION, '${first.name}'`,
        startLine,
        startCol,
        file,
      );
    }
    const globalVars: ProjectVarDeclaration[] = [];
    for (const { message, sourceSpan } of config.unsupported ?? []) {
      const { startLine, startCol, file } = sourceSpan;
      this.addError(message, startLine, startCol, file);
    }

    // Collect VAR_GLOBAL declarations
    for (const block of config.varBlocks) {
      if (block.blockType === "VAR_GLOBAL") {
        for (const decl of block.declarations) {
          for (const varName of decl.names) {
            globalVars.push(toProjectVarDeclaration(varName, decl, block));
          }
        }
      }
    }

    const resources: ResourceDecl[] = [];

    this.refuseRepeatedNames("RESOURCE", config.resources, config.name);
    for (const resource of config.resources) {
      resources.push(this.processResource(resource, config));
    }
    this.checkResourceGlobals(config);
    this.qualifyInstances(resources);

    this.configurations.push({
      name: config.name,
      globalVars,
      resources,
    });
  }

  /** Refuse the second RESOURCE of a configuration, or TASK of a resource, of one name. */
  private refuseRepeatedNames(
    kind: "RESOURCE" | "TASK",
    declarations: ReadonlyArray<ResourceDeclaration | TaskDeclaration>,
    scope: string,
  ): void {
    const seen = new Set<string>();
    for (const { name, sourceSpan } of declarations) {
      const key = name.toUpperCase();
      // A name the parser could not read is refused already
      if (key !== "" && seen.has(key)) {
        this.addError(
          `Duplicate ${kind} declaration: '${scope}' already has a ${kind} '${name}'`,
          sourceSpan.startLine,
          sourceSpan.startCol,
          sourceSpan.file,
        );
      }
      seen.add(key);
    }
  }

  /** Give the program instances that share a name across RESOURCEs their own C++ members. */
  private qualifyInstances(resources: readonly ResourceDecl[]): void {
    const instances = resources.flatMap((resource) =>
      resource.tasks.flatMap((task) =>
        task.programInstances.map((instance) => ({ resource, instance })),
      ),
    );
    const count = new Map<string, number>();
    for (const { instance } of instances) {
      const key = instance.instanceName.toUpperCase();
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    const members = new Set(count.keys());
    for (const { resource, instance } of instances) {
      const name = instance.instanceName;
      if ((count.get(name.toUpperCase()) ?? 0) < 2) continue;
      let member = `${resource.name}__${name}`;
      while (members.has(member.toUpperCase())) member += "_";
      members.add(member.toUpperCase());
      instance.qualified = { member, path: `${resource.name}.${name}` };
    }
  }

  /** The unit being built, for the function blocks an instance reaches. */
  private unit: CompilationUnit | undefined;

  /**
   * The VAR_EXTERNAL names of the function blocks a PROGRAM holds (members,
   * ARRAY elements, STRUCT fields, nested blocks, bases, methods) and of the
   * FUNCTIONs it or they call, each with the POU that declares it.
   */
  private externalsReachedBy(
    program: ProgramDeclaration,
  ): Array<{ name: string; via: string }> {
    const ast = this.unit;
    if (ast === undefined) return [];
    const out: Array<{ name: string; via: string }> = [];
    const seen = new Set<string>();
    const called = new Set<string>();
    /** The FUNCTIONs `pou` calls, with what they declare and call in turn. */
    const visitCalls = (
      pou: ProgramDeclaration | FunctionBlockDeclaration | FunctionDeclaration,
    ): void => {
      const variables = new Set(
        pou.varBlocks.flatMap((b) =>
          b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
        ),
      );
      walkAST(pou, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        const upper = (
          node as FunctionCallExpression
        ).functionName.toUpperCase();
        // A variable of the name hides the FUNCTION: the call is its instance's
        if (called.has(upper) || variables.has(upper)) return;
        const func = declarationNamed(ast.functions, upper);
        if (func === undefined) return;
        called.add(upper);
        for (const block of func.varBlocks) {
          for (const decl of block.declarations) {
            if (block.blockType === "VAR_EXTERNAL") {
              for (const name of decl.names) {
                out.push({ name, via: `FUNCTION '${func.name}'` });
              }
            } else {
              visitType(decl.type.elementTypeName ?? decl.type.name);
            }
          }
        }
        visitCalls(func);
      });
    };
    const visitType = (typeName: string | undefined): void => {
      if (typeName === undefined) return;
      const upper = typeName.toUpperCase();
      if (seen.has(upper)) return;
      seen.add(upper);
      const fb = declarationNamed(ast.functionBlocks, upper);
      if (fb !== undefined) {
        const blocks = [
          ...fb.varBlocks,
          ...fb.methods.flatMap((m) => m.varBlocks),
        ];
        for (const block of blocks) {
          for (const decl of block.declarations) {
            if (block.blockType === "VAR_EXTERNAL") {
              for (const name of decl.names) {
                out.push({ name, via: `FUNCTION_BLOCK '${fb.name}'` });
              }
            } else {
              visitType(decl.type.elementTypeName ?? decl.type.name);
            }
          }
        }
        visitType(fb.extends);
        visitCalls(fb);
        return;
      }
      const type = declarationNamed(ast.types, upper);
      const def = type?.definition;
      if (def?.kind === "StructDefinition") {
        for (const field of def.fields) {
          visitType(field.type.elementTypeName ?? field.type.name);
        }
      } else if (def?.kind === "ArrayDefinition") {
        visitType(def.elementType.name);
      } else if (def?.kind === "TypeReference") {
        visitType(def.name);
      }
    };
    for (const block of [
      ...program.varBlocks,
      ...program.methods.flatMap((m) => m.varBlocks),
    ]) {
      if (block.blockType === "VAR_EXTERNAL") continue;
      for (const decl of block.declarations) {
        visitType(decl.type.elementTypeName ?? decl.type.name);
      }
    }
    visitCalls(program);
    return out;
  }

  /**
   * A RESOURCE declares only VAR_GLOBAL blocks, under names no other block of
   * the configuration declares, and its globals are reached only by the
   * program instances of that resource.
   */
  private checkResourceGlobals(config: ConfigurationDeclaration): void {
    // Upper-case global name → the RESOURCE declaring it (undefined: the CONFIGURATION)
    const declaredBy = new Map<string, string | undefined>();
    for (const block of config.varBlocks) {
      const at = block.sourceSpan;
      if (block.blockType !== "VAR_GLOBAL") {
        const [kind, name] =
          block.resourceName !== undefined
            ? ["RESOURCE", block.resourceName]
            : ["CONFIGURATION", config.name];
        const written = block.isStatic === true ? "VAR_STAT" : block.blockType;
        this.addError(
          `${kind} '${name}' declares a ${written} block; a ${kind} declares only VAR_GLOBAL`,
          at.startLine,
          at.startCol,
          at.file,
        );
        continue;
      }
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const key = name.toUpperCase();
          if (declaredBy.has(key)) {
            const other = declaredBy.get(key);
            if (other?.toUpperCase() === block.resourceName?.toUpperCase()) {
              const scope =
                other === undefined ? config.name : `${config.name}.${other}`;
              this.addError(
                `Symbol '${name}' already defined in scope '${scope}'`,
                decl.sourceSpan.startLine,
                decl.sourceSpan.startCol,
                decl.sourceSpan.file,
              );
              continue;
            }
            this.addError(
              `Global '${name}' of ${block.resourceName !== undefined ? `RESOURCE '${block.resourceName}'` : `CONFIGURATION '${config.name}'`} is also declared by ${other !== undefined ? `RESOURCE '${other}'` : `CONFIGURATION '${config.name}'`}; the globals of a configuration and its resources need distinct names`,
              decl.sourceSpan.startLine,
              decl.sourceSpan.startCol,
              decl.sourceSpan.file,
            );
            continue;
          }
          if (!declaredBy.has(key)) declaredBy.set(key, block.resourceName);
        }
      }
    }
    // An initial value names only globals its own block can reach.
    for (const block of config.varBlocks) {
      if (block.blockType !== "VAR_GLOBAL") continue;
      for (const decl of block.declarations) {
        if (decl.initialValue === undefined) continue;
        walkAST(decl.initialValue, (node) => {
          if (node.kind !== "VariableExpression") return;
          const name = (node as VariableExpression).name;
          const owner = declaredBy.get(name.toUpperCase());
          if (
            owner === undefined ||
            owner.toUpperCase() === block.resourceName?.toUpperCase()
          ) {
            return;
          }
          this.addError(
            `The initial value of '${decl.names.join(", ")}' names '${name}', a global of RESOURCE '${owner}'`,
            node.sourceSpan.startLine,
            node.sourceSpan.startCol,
            node.sourceSpan.file,
          );
        });
      }
    }
    for (const resource of config.resources) {
      for (const instance of resource.programInstances) {
        const prog = this.programs.get(instance.programType.toUpperCase());
        const progAst = declarationNamed(
          this.unit?.programs,
          instance.programType.toUpperCase(),
        );
        const externals = new Map<string, { name: string }>();
        for (const name of [
          ...(prog?.varExternal ?? []).map((ext) => ext.name),
          ...(progAst?.methods ?? [])
            .flatMap((m) => m.varBlocks)
            .filter((b) => b.blockType === "VAR_EXTERNAL")
            .flatMap((b) => b.declarations.flatMap((d) => d.names)),
        ]) {
          externals.set(name.toUpperCase(), { name });
        }
        for (const ext of externals.values()) {
          const owner = declaredBy.get(ext.name.toUpperCase());
          if (
            owner === undefined ||
            owner.toUpperCase() === resource.name.toUpperCase()
          ) {
            continue;
          }
          this.addError(
            `Program instance '${instance.instanceName}' of RESOURCE '${resource.name}' reaches '${ext.name}', a global of RESOURCE '${owner}'`,
            instance.sourceSpan.startLine,
            instance.sourceSpan.startCol,
            instance.sourceSpan.file,
          );
        }
        // Through the function blocks the program holds and the FUNCTIONs called
        const reported = new Set<string>();
        for (const ext of progAst === undefined
          ? []
          : this.externalsReachedBy(progAst)) {
          const owner = declaredBy.get(ext.name.toUpperCase());
          const key = `${ext.via}.${ext.name}`.toUpperCase();
          if (
            owner === undefined ||
            owner.toUpperCase() === resource.name.toUpperCase() ||
            reported.has(key)
          ) {
            continue;
          }
          reported.add(key);
          this.addError(
            `Program instance '${instance.instanceName}' of RESOURCE '${resource.name}' reaches '${ext.name}', a global of RESOURCE '${owner}', through ${ext.via}`,
            instance.sourceSpan.startLine,
            instance.sourceSpan.startCol,
            instance.sourceSpan.file,
          );
        }
      }
    }
  }

  /**
   * Process a resource declaration.
   */
  private processResource(
    resource: ResourceDeclaration,
    config: ConfigurationDeclaration,
  ): ResourceDecl {
    const tasks: TaskDecl[] = [];
    const lookup = this.taskConstantLookup(config, resource);

    this.refuseRepeatedNames(
      "TASK",
      resource.tasks,
      `${config.name}.${resource.name}`,
    );
    // First, collect all tasks
    const taskMap = new Map<string, TaskDecl>();
    for (const task of resource.tasks) {
      const taskDecl = this.processTask(task, lookup, (expr) =>
        this.taskEventType(expr, config, resource),
      );
      taskMap.set(task.name.toUpperCase(), taskDecl);
      tasks.push(taskDecl);
    }

    // Then, assign program instances to tasks
    const instanceNames = new Set<string>();
    for (const instance of resource.programInstances) {
      const key = instance.instanceName.toUpperCase();
      if (key !== "" && instanceNames.has(key)) {
        this.addError(
          `Duplicate program instance '${instance.instanceName}' in RESOURCE '${resource.name}'`,
          instance.sourceSpan.startLine,
          instance.sourceSpan.startCol,
          instance.sourceSpan.file,
        );
        continue;
      }
      instanceNames.add(key);
      const instanceDecl = this.processProgramInstance(instance, config.name);

      // Validate program type exists (a name the parser could not read is refused already)
      if (
        instance.programType !== "" &&
        !this.programs.has(instance.programType.toUpperCase())
      ) {
        this.addError(
          `Unknown program type '${instance.programType}' in program instance '${instance.instanceName}'`,
          instance.sourceSpan.startLine,
          instance.sourceSpan.startCol,
          instance.sourceSpan.file,
        );
      }

      this.refuseUnboundInOuts(instance);

      // Add to appropriate task
      if (instance.taskName) {
        const task = taskMap.get(instance.taskName.toUpperCase());
        if (task) {
          task.programInstances.push(instanceDecl);
        } else {
          this.addError(
            `Unknown task '${instance.taskName}' in program instance '${instance.instanceName}'`,
            instance.sourceSpan.startLine,
            instance.sourceSpan.startCol,
            instance.sourceSpan.file,
          );
        }
      } else {
        // Program instance without task: the first task runs it, or a default one
        const firstTask = tasks.find((t) => t.notStarted !== true);
        if (firstTask === undefined) {
          tasks.push({ ...DEFAULT_TASK, programInstances: [instanceDecl] });
        } else {
          firstTask.programInstances.push(instanceDecl);
          if (resource.tasks.length > 0 && instance.instanceName !== "") {
            this.addWarning(
              `Program instance '${instance.instanceName}' has no task assignment, assigned to '${firstTask.name}'; IEC 61131-3 runs it at the lowest priority instead, so name a task with WITH`,
              instance.sourceSpan.startLine,
              instance.sourceSpan.startCol,
              instance.sourceSpan.file,
            );
          }
        }
      }
    }

    return {
      name: resource.name,
      processor: resource.onType,
      tasks,
    };
  }

  /** A program instance whose PROGRAM has a VAR_IN_OUT: no caller binds it. */
  private refuseUnboundInOuts(instance: ProgramInstance): void {
    const names = (
      declarationNamed(this.unit?.programs, instance.programType.toUpperCase())
        ?.varBlocks ?? []
    )
      .filter((b) => b.blockType === "VAR_IN_OUT")
      .flatMap((b) => b.declarations.flatMap((d) => d.names));
    if (names.length === 0) return;
    this.addError(
      `Program instance '${instance.instanceName}' cannot bind ${names.map((n) => `'${n}'`).join(", ")}, a VAR_IN_OUT of PROGRAM '${instance.programType}': a task calls the program without arguments; use a VAR_EXTERNAL of a global`,
      instance.sourceSpan.startLine,
      instance.sourceSpan.startCol,
      instance.sourceSpan.file,
    );
  }

  /**
   * The CONSTANT globals the properties of a TASK of `resource` may name: its
   * own, the CONFIGURATION's, file-level ones and those of the libraries.
   */
  private taskConstantLookup(
    config: ConfigurationDeclaration,
    resource: ResourceDeclaration,
  ): TaskConstantLookup {
    const fileBlocks = this.unit?.globalVarBlocks ?? [];
    const configured = config.varBlocks.filter(
      (b) =>
        b.blockType === "VAR_GLOBAL" &&
        (b.resourceName === undefined ||
          b.resourceName.toUpperCase() === resource.name.toUpperCase()),
    );
    return (name, member) => {
      const upper = (member ?? name).toUpperCase();
      const blocks =
        member === undefined
          ? [...configured, ...fileBlocks]
          : fileBlocks.filter(
              (b) => b.globalListName?.toUpperCase() === name.toUpperCase(),
            );
      for (const block of blocks) {
        for (const decl of block.declarations) {
          if (!decl.names.some((n) => n.toUpperCase() === upper)) continue;
          const { type, initialValue } = decl;
          return block.isConstant !== true ||
            type.arrayDimensions !== undefined ||
            (type.referenceKind ?? "none") !== "none"
            ? undefined
            : {
                typeName: this.elementaryBase(type.name),
                ...(initialValue !== undefined
                  ? { initialValue }
                  : ELEMENTARY_TYPES[type.name.toUpperCase()] !== undefined
                    ? { value: 0 }
                    : {}),
              };
        }
      }
      if (member !== undefined) return undefined;
      const entry = this.libraryGlobals.get(upper)?.entry;
      if (entry !== undefined) {
        return entry.constant === true && entry.value !== undefined
          ? { typeName: entry.type, value: entry.value }
          : undefined;
      }
      const value = this.lengthConstants.get(upper);
      return value === undefined ? undefined : { typeName: "LINT", value };
    };
  }

  /**
   * The elementary type of the global variable, or VAR_OUTPUT of a program
   * instance, that a TASK's SINGLE reads; undefined when it names none.
   */
  private taskEventType(
    expr: Expression,
    config: ConfigurationDeclaration,
    resource: ResourceDeclaration,
  ): string | undefined {
    if (expr.kind === "ParenthesizedExpression") {
      return this.taskEventType(expr.expression, config, resource);
    }
    if (
      expr.kind !== "VariableExpression" ||
      expr.isDereference ||
      expr.subscripts.length > 0
    ) {
      return undefined;
    }
    const typeIn = (
      blocks: readonly VarBlock[],
      name: string,
    ): string | undefined => {
      const type = blocks
        .flatMap((b) => b.declarations)
        .find((d) => d.names.some((n) => n.toUpperCase() === name))?.type;
      if (type === undefined) return undefined;
      return type.arrayDimensions !== undefined ||
        (type.referenceKind ?? "none") !== "none"
        ? "ARRAY"
        : this.elementaryBase(type.name).toUpperCase();
    };
    const fileBlocks = this.unit?.globalVarBlocks ?? [];
    const configured = config.varBlocks.filter(
      (b) =>
        b.blockType === "VAR_GLOBAL" &&
        (b.resourceName === undefined ||
          b.resourceName.toUpperCase() === resource.name.toUpperCase()),
    );
    let path = [expr.name, ...expr.fieldAccess].map((n) => n.toUpperCase());
    for (const owner of [config.name, resource.name]) {
      if (path.length > 1 && path[0] === owner.toUpperCase()) {
        path = path.slice(1);
      }
    }
    const [name, member] = path;
    if (name === undefined || path.length > 2) return undefined;
    if (name.startsWith("%")) {
      const bit = parseAddress(name)?.size === "X" && member === undefined;
      return bit ? "BOOL" : undefined;
    }
    if (member === undefined) {
      const entry = this.libraryGlobals.get(name)?.entry;
      return (
        typeIn([...configured, ...fileBlocks], name) ??
        entry?.type.toUpperCase()
      );
    }
    const instance = resource.programInstances.find(
      (i) => i.instanceName.toUpperCase() === name,
    );
    if (instance !== undefined) {
      const blocks =
        declarationNamed(
          this.unit?.programs,
          instance.programType.toUpperCase(),
        )?.varBlocks ?? [];
      return typeIn(
        blocks.filter((b) => b.blockType === "VAR_OUTPUT"),
        member,
      );
    }
    return typeIn(
      fileBlocks.filter((b) => b.globalListName?.toUpperCase() === name),
      member,
    );
  }

  /** The type an alias or subrange of the sources names in the end. */
  private elementaryBase(typeName: string): string {
    let name = typeName;
    for (let depth = 0; depth < 32; depth++) {
      const def = declarationNamed(
        this.unit?.types,
        name.toUpperCase(),
      )?.definition;
      if (def?.kind === "SubrangeDefinition") name = def.baseType.name;
      else if (def?.kind === "TypeReference") name = def.name;
      else break;
    }
    return name;
  }

  /**
   * The global variable, program output or direct address `expr` names, where
   * an INTERVAL may read one (Ed. 3, Data_Source); undefined for anything else.
   */
  private durationVariable(
    expr: Expression,
    typeOf: (expr: Expression) => string | undefined,
  ): string | undefined {
    if (expr.kind === "ParenthesizedExpression") {
      return this.durationVariable(expr.expression, typeOf);
    }
    if (expr.kind !== "VariableExpression") return undefined;
    const type = typeOf(expr);
    return type === "TIME" || type === "LTIME" || expr.name.startsWith("%")
      ? [expr.name, ...expr.fieldAccess].join(".")
      : undefined;
  }

  /**
   * Process a task declaration.
   */
  private processTask(
    task: TaskDeclaration,
    lookup: TaskConstantLookup,
    eventType: (expr: Expression) => string | undefined,
  ): TaskDecl {
    let single: { value?: boolean; span: SourceSpan } | undefined;
    let interval: TimeValue | undefined;
    let priority: number | undefined;
    const refuse = (message: string, span: SourceSpan): void =>
      this.addError(
        `Task '${task.name}' ${message}`,
        span.startLine,
        span.startCol,
        // A property's own span names no file
        task.sourceSpan.file,
      );
    /** The constant of `expr`, reported when it has none or is of another kind. */
    const constantOf = (
      property: string,
      expr: Expression,
      kind: TaskConstant["kind"],
      type: string,
    ): bigint | undefined => {
      const found = foldTaskConstant(expr, lookup);
      const variable =
        found === undefined && property === "INTERVAL"
          ? this.durationVariable(expr, eventType)
          : undefined;
      if (variable !== undefined) {
        refuse(
          `INTERVAL from the variable '${variable}' is not supported; give it a literal, a CONSTANT global, or a calculation of them`,
          expr.sourceSpan,
        );
      } else if (found === undefined && expr.kind !== "LiteralExpression") {
        refuse(
          `${property} must be a constant expression of type ${type}: a literal, a CONSTANT global, or a calculation of them`,
          expr.sourceSpan,
        );
      } else if (found?.kind !== kind || typeof found.value !== "bigint") {
        refuse(`${property} takes a value of type ${type}`, expr.sourceSpan);
      } else {
        return found.value;
      }
      return undefined;
    };

    if (task.properties.size === 0) {
      this.addWarning(
        `Task '${task.name}' gives neither INTERVAL nor PRIORITY`,
        task.sourceSpan.startLine,
        task.sourceSpan.startCol,
        task.sourceSpan.file,
      );
    }
    for (const repeated of task.repeatedProperties ?? []) {
      if (repeated.name === "") continue;
      refuse(
        `gives ${repeated.name.toUpperCase()} more than once`,
        repeated.sourceSpan,
      );
    }
    for (const [propName, expr] of task.properties) {
      const upperName = propName.toUpperCase();
      // A name the parser could not read is refused already
      if (upperName === "") continue;
      if (upperName === "INTERVAL") {
        const exact = constantOf(upperName, expr, "time", "TIME");
        if (exact === undefined) continue;
        interval = {
          nanoseconds: Number(exact),
          exact,
          rawValue:
            expr.kind === "LiteralExpression" ? expr.rawValue : `T#${exact}ns`,
        };
        if (exact < 0n) {
          refuse("INTERVAL must not be negative", expr.sourceSpan);
        }
      } else if (upperName === "PRIORITY") {
        const value = constantOf(upperName, expr, "int", "UINT");
        if (value === undefined) continue;
        if (value < 0n || value > 65535n) {
          refuse(
            `PRIORITY is ${value}, outside the range 0..65535 of UINT`,
            expr.sourceSpan,
          );
        } else {
          priority = Number(value);
        }
      } else if (upperName === "SINGLE") {
        // FALSE is the default: the task runs by its INTERVAL
        const value = foldTaskConstant(expr, lookup);
        if (value?.kind === "bool") {
          if (value.value) single = { value: true, span: expr.sourceSpan };
        } else if (value === undefined && eventType(expr) === "BOOL") {
          single = { span: expr.sourceSpan };
        } else {
          refuse(
            "SINGLE takes a constant, a global variable or a program output of type BOOL, or a direct address of a bit",
            expr.sourceSpan,
          );
        }
      } else {
        refuse(
          `has no property '${propName}'; a TASK takes SINGLE, INTERVAL and PRIORITY`,
          expr.sourceSpan,
        );
      }
    }

    // INTERVAL runs a task only while its SINGLE is FALSE
    const zeroInterval = interval?.exact === 0n;
    const notStarted =
      zeroInterval ||
      (single !== undefined &&
        (single.value === true || interval === undefined));
    if (single !== undefined) {
      this.addWarning(
        `Task '${task.name}' is not started by the rising edge of its SINGLE, which is not supported: ${notStarted ? "its programs never run" : "it runs by its INTERVAL only"}`,
        single.span.startLine,
        single.span.startCol,
        task.sourceSpan.file,
      );
    } else if (zeroInterval) {
      this.addWarning(
        `Task '${task.name}' has an INTERVAL of zero, which is no periodic start: its programs never run`,
        task.sourceSpan.startLine,
        task.sourceSpan.startCol,
        task.sourceSpan.file,
      );
    }

    // Use conditional spreading for optional properties to comply with exactOptionalPropertyTypes
    return {
      name: task.name,
      ...(notStarted ? { notStarted: true as const } : {}),
      programInstances: [],
      ...(interval !== undefined ? { interval } : {}),
      ...(priority !== undefined ? { priority } : {}),
    };
  }

  /**
   * Process a program instance.
   */
  private processProgramInstance(
    instance: ProgramInstance,
    _configName: string,
  ): ProgramInstanceDecl {
    // Use conditional spreading for optional taskName to comply with exactOptionalPropertyTypes
    return {
      instanceName: instance.instanceName,
      programType: instance.programType,
      ...(instance.taskName !== undefined
        ? { taskName: instance.taskName }
        : {}),
    };
  }

  /**
   * Record a POU's VAR_EXTERNAL reference.
   *
   * A reference to a **file-level** VAR_GLOBAL is validated here and then
   * dropped: those globals are plain file-scope storage that the POU body
   * already resolves to by name, so keeping them would make codegen add a
   * `GlobalVar<V>*` member and shadow the very global being referenced. A
   * reference to a CONFIGURATION VAR_GLOBAL is kept for the pointer plumbing and
   * validated later by {@link validateExternalReferences}, once every
   * configuration has been processed.
   */
  /** The qualified-only list and member a VAR_EXTERNAL name refers to, if any. */
  private qualifiedOnlyTarget(
    name: string,
  ): { list: string; member: string } | undefined {
    const upper = name.toUpperCase();
    // A plain global of the name is the one a VAR_EXTERNAL reaches
    const plain =
      this.libraryGlobals.has(upper) ||
      [
        ...(this.unit?.globalVarBlocks ?? []),
        ...(this.unit?.configurations.flatMap((c) => c.varBlocks) ?? []),
      ].some(
        (block) =>
          block.qualifiedOnly !== true &&
          block.declarations.some((d) =>
            d.names.some((n) => n.toUpperCase() === upper),
          ),
      );
    if (plain) return undefined;
    for (const block of this.unit?.globalVarBlocks ?? []) {
      if (block.qualifiedOnly !== true) continue;
      for (const decl of block.declarations) {
        const matchedName = decl.names.some((n) => n.toUpperCase() === upper);
        const original = Object.entries(decl.listRenames ?? {}).find(
          ([internal]) => internal.toUpperCase() === upper,
        )?.[1];
        const originalValue = Object.entries(decl.listRenames ?? {}).find(
          ([, original]) => original.toUpperCase() === upper,
        )?.[1];
        const matchedOriginal = originalValue !== undefined;
        // A plain variable whose name an enumeration's value has too
        if (matchedName && block.enumWithName !== undefined) continue;
        if (!matchedName && !matchedOriginal) continue;
        if (block.globalListName === undefined) continue;
        return {
          list: block.globalListName,
          member: (matchedName ? original : originalValue) ?? name,
        };
      }
    }
    return undefined;
  }

  private addVarExternal(
    varExternal: VarExternalDeclaration[],
    ext: VarExternalDeclaration,
    ownerLabel: string,
  ): void {
    const qualified = this.qualifiedOnlyTarget(ext.name);
    if (qualified !== undefined) {
      const span = ext.sourceSpan;
      this.addError(
        `VAR_EXTERNAL '${ext.name}' in ${ownerLabel} names a variable of qualified-only global variable list '${qualified.list}'; access it as ${qualified.list}.${qualified.member} instead`,
        span?.startLine ?? 0,
        span?.startCol ?? 0,
        span?.file,
      );
      return;
    }
    const key = ext.name.toUpperCase();
    const fileScope = this.fileScopeGlobals.get(key);
    if (!fileScope) {
      const libraryGlobal = this.libraryGlobals.get(key);
      if (libraryGlobal !== undefined) {
        this.validateLibraryExternal(libraryGlobal, ext, ownerLabel);
        return;
      }
      varExternal.push(ext);
      return;
    }
    this.reportExternalMismatch(fileScope, ext, ownerLabel);
  }

  /** Report a VAR_EXTERNAL whose type is not its global's; whether it was. */
  private reportExternalMismatch(
    target: Omit<ExternalTarget, "configName">,
    ext: VarExternalDeclaration,
    ownerLabel: string,
  ): boolean {
    const mismatch = externalTypeMismatch(
      target,
      ext,
      this.unit?.types ?? [],
      this.typeOf,
      this.lengthConstants,
    );
    if (mismatch === undefined) return false;
    this.addExternalMismatch(ext, ownerLabel, mismatch);
    return true;
  }

  private addExternalMismatch(
    ext: VarExternalDeclaration,
    ownerLabel: string,
    mismatch: string,
  ): void {
    this.addError(
      `Type mismatch for VAR_EXTERNAL '${ext.name}' in ${ownerLabel}: ${mismatch}`,
      ext.sourceSpan?.startLine ?? 0,
      ext.sourceSpan?.startCol ?? 0,
      ext.sourceSpan?.file,
    );
  }

  /** Validate a VAR_EXTERNAL against a library's global of the name; it is not a project global. */
  private validateLibraryExternal(
    libraryGlobal: { entry: LibraryGlobalEntry; archive: StlibArchive },
    ext: VarExternalDeclaration,
    ownerLabel: string,
  ): void {
    const entry = libraryGlobal.entry;
    const span = ext.sourceSpan;
    const mismatch = libraryExternalMismatch(
      entry,
      libraryGlobal.archive,
      ext,
      this.unit?.types ?? [],
      this.typeOf,
      this.plainStringLength,
      this.lengthConstants,
    );
    if (mismatch !== undefined) {
      this.addExternalMismatch(ext, ownerLabel, mismatch);
      return;
    }
    if (entry.constant === true && ext.constant !== true) {
      this.addError(
        `VAR_EXTERNAL '${ext.name}' names the VAR_GLOBAL CONSTANT '${entry.name}': declare it VAR_EXTERNAL CONSTANT`,
        span?.startLine ?? 0,
        span?.startCol ?? 0,
        span?.file,
      );
    }
  }

  /**
   * Validate VAR_EXTERNAL references against VAR_GLOBAL declarations.
   */
  private validateExternalReferences(): void {
    // Build a map of all global variables across all configurations
    const globalVarMap = new Map<string, ExternalTarget>();

    for (const config of this.configurations) {
      for (const globalVar of config.globalVars) {
        const key = globalVar.name.toUpperCase();
        if (globalVarMap.has(key)) {
          // Global variable defined in multiple configurations - this is allowed
          // but we should check type consistency
          const existing = globalVarMap.get(key)!;
          if (
            existing.typeName.toUpperCase() !== globalVar.typeName.toUpperCase()
          ) {
            this.addWarning(
              `Global variable '${globalVar.name}' has different types in configurations '${existing.configName}' (${existing.typeName}) and '${config.name}' (${globalVar.typeName})`,
              0,
              0,
            );
          }
        } else {
          globalVarMap.set(key, {
            typeName: globalVar.typeName,
            configName: config.name,
            ...(globalVar.maxLength !== undefined
              ? { maxLength: globalVar.maxLength }
              : {}),
            ...(globalVar.arrayDimensions !== undefined
              ? { arrayDimensions: globalVar.arrayDimensions }
              : {}),
            ...(globalVar.elementTypeName !== undefined
              ? { elementTypeName: globalVar.elementTypeName }
              : {}),
            ...(globalVar.elementMaxLength !== undefined
              ? { elementMaxLength: globalVar.elementMaxLength }
              : {}),
            ...(globalVar.elementReferenceChain !== undefined
              ? { elementReferenceChain: globalVar.elementReferenceChain }
              : {}),
            ...(globalVar.referenceKind !== undefined
              ? { referenceKind: globalVar.referenceKind }
              : {}),
            ...(globalVar.referenceChain !== undefined
              ? { referenceChain: globalVar.referenceChain }
              : {}),
          });
        }
      }
    }

    // Check every POU that may declare VAR_EXTERNAL: IEC 61131-3 allows
    // PROGRAMs and FUNCTION_BLOCKs to access globals this way; FUNCTIONs below.
    for (const prog of this.programs.values()) {
      this.checkVarExternalReferences(
        prog.varExternal,
        `program '${prog.name}'`,
        globalVarMap,
      );
    }
    for (const fb of this.functionBlocks.values()) {
      this.checkVarExternalReferences(
        fb.varExternal,
        `function block '${fb.name}'`,
        globalVarMap,
      );
    }
    for (const { label, externals } of this.methodExternals) {
      this.checkVarExternalReferences(externals, label, globalVarMap);
    }
    // A FUNCTION reaching a CONFIGURATION global through VAR_EXTERNAL (a vendor form) is built as a pointer to it too.
    for (const func of this.functions.values()) {
      this.checkVarExternalReferences(
        this.functionExternals.get(func.name.toUpperCase()) ?? [],
        `function '${func.name}'`,
        globalVarMap,
      );
    }
  }

  /**
   * Validate a POU's VAR_EXTERNAL references against the project's globals,
   * emitting a diagnostic anchored at each declaration (so the editor can flag
   * the offending line) when a global is missing or its type disagrees.
   */
  private checkVarExternalReferences(
    externals: VarExternalDeclaration[],
    ownerLabel: string,
    globalVarMap: Map<string, ExternalTarget>,
  ): void {
    for (const ext of externals) {
      const globalVar = globalVarMap.get(ext.name.toUpperCase());
      const span = ext.sourceSpan;
      const qualified = this.qualifiedOnlyTarget(ext.name);
      if (qualified !== undefined) {
        this.addError(
          `VAR_EXTERNAL '${ext.name}' in ${ownerLabel} names a variable of qualified-only global variable list '${qualified.list}'; access it as ${qualified.list}.${qualified.member} instead`,
          span?.startLine ?? 0,
          span?.startCol ?? 0,
          span?.file,
        );
        continue;
      }

      if (!globalVar) {
        this.addError(
          `VAR_EXTERNAL '${ext.name}' in ${ownerLabel} has no matching VAR_GLOBAL declaration`,
          span?.startLine ?? 0,
          span?.startCol ?? 0,
          span?.file,
        );
      } else {
        this.reportExternalMismatch(globalVar, ext, ownerLabel);
      }
    }
  }

  /**
   * Build a VarExternalDeclaration from a VAR_EXTERNAL entry, carrying the
   * type-shape metadata codegen needs plus the source location so a
   * "no matching VAR_GLOBAL" diagnostic can point at the declaration.
   */
  private convertVarExternal(
    name: string,
    decl: VarDeclaration,
    constant = false,
  ): VarExternalDeclaration {
    return {
      name,
      typeName: decl.type.name,
      sourceSpan: decl.sourceSpan,
      ...(constant ? { constant: true as const } : {}),
      ...(decl.type.maxLength !== undefined
        ? { maxLength: decl.type.maxLength }
        : {}),
      ...(decl.type.defaultLength === true
        ? { defaultLength: true as const }
        : {}),
      ...(decl.type.elementDefaultLength === true
        ? { elementDefaultLength: true as const }
        : {}),
      ...(decl.type.arrayDimensions !== undefined
        ? { arrayDimensions: decl.type.arrayDimensions }
        : {}),
      ...(decl.type.elementTypeName !== undefined
        ? { elementTypeName: decl.type.elementTypeName }
        : {}),
      ...(decl.type.elementReferenceChain !== undefined
        ? { elementReferenceChain: decl.type.elementReferenceChain }
        : {}),
      ...(decl.type.elementMaxLength !== undefined
        ? { elementMaxLength: decl.type.elementMaxLength }
        : {}),
      ...(decl.type.referenceKind !== undefined &&
      decl.type.referenceKind !== "none"
        ? { referenceKind: decl.type.referenceKind }
        : {}),
      ...(decl.type.referenceChain !== undefined
        ? { referenceChain: decl.type.referenceChain }
        : {}),
    };
  }

  /**
   * Add an error message.
   */
  private addError(
    message: string,
    line: number,
    column: number,
    file?: string,
  ): void {
    this.errors.push({
      message,
      line,
      column,
      severity: "error",
      ...(file !== undefined ? { file } : {}),
    });
  }

  /**
   * Add a warning message.
   */
  private addWarning(
    message: string,
    line: number,
    column: number,
    file?: string,
  ): void {
    this.warnings.push({
      message,
      line,
      column,
      severity: "warning",
      ...(file !== undefined ? { file } : {}),
    });
  }
}

/**
 * Build a project model from an AST.
 * Convenience function that creates a builder and builds the model.
 */
export function buildProjectModel(
  ast: CompilationUnit,
  libraries: readonly StlibArchive[] = [],
  syntaxErrors = false,
  globalConstants: Readonly<Record<string, number>> = {},
  /** The length the dialect gives a STRING written without one. */
  plainStringLength: number = IEC_DEFAULT_STRING_LENGTH,
): ProjectModelResult {
  const builder = new ProjectModelBuilder(globalConstants, plainStringLength);
  return builder.build(ast, libraries, syntaxErrors);
}
