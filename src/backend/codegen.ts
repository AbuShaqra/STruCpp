// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Code Generator
 *
 * Generates C++ code from the typed AST or IR.
 * Produces readable, debuggable C++ that maintains line correspondence with ST source.
 */

import { UNION_HELPER_GUARD } from "./union-codegen.js";
import { blockNamed, typeNamed } from "../frontend/declaration-index.js";
import type {
  ElementaryType,
  ReferenceType,
  CompilationUnit,
  FunctionDeclaration,
  VarDeclaration,
  Statement,
  Expression,
  AssignmentStatement,
  RefAssignStatement,
  IfStatement,
  CaseStatement,
  ForStatement,
  WhileStatement,
  RepeatStatement,
  FunctionCallExpression,
  AnyArgument,
  Argument,
  MethodCallExpression,
  CallResultAccessExpression,
  BinaryExpression,
  UnaryExpression,
  LiteralExpression,
  VariableExpression,
  ReferenceKind,
  TypeReference,
  TypeDeclaration,
  TypeDefinition,
  AccessStep,
  ExternalCodePragma,
  MethodDeclaration,
  VarBlock,
  InterfaceDeclaration,
  PropertyDeclaration,
  Visibility,
  ASTNode,
  AssertCall,
} from "../frontend/ast.js";
import {
  charLiteralUnits,
  stringBodyBeforeNul,
  exactIntegerLiteralValue,
  exactIntegerValue,
  integerTypeRange,
  untypedIntegerConstant,
} from "../literal-utils.js";
import {
  getChildren,
  isEnEnoArgument,
  stripEnEno,
  walkAST,
} from "../ast-utils.js";
import { isInputDefaultFunction } from "../semantic/lower-input-defaults.js";
import type {
  FunctionBlockSymbol,
  SymbolTables,
} from "../semantic/symbol-table.js";
import type { LineMapEntry, SourceSpan } from "../types.js";
import {
  StdFunctionRegistry,
  type StdFunctionDescriptor,
} from "../semantic/std-function-registry.js";
import type {
  ProjectModel,
  ConfigurationDecl,
  ProgramDecl,
  ProjectVarDeclaration,
} from "../project-model.js";
import type {
  LibraryChunk,
  LibraryEffects,
  LibraryFunctionEntry,
  StlibArchive,
} from "../library/library-manifest.js";
import {
  collectFileScopeGlobals,
  getProjectNamespace,
} from "../project-model.js";
import { isElementaryType, TypeRegistry } from "../semantic/type-registry.js";
import { programsReachedByName } from "../semantic/program-access.js";
import { claimedArgumentSlots } from "../semantic/call-arguments.js";
import {
  FB_INIT,
  FB_INIT_FLAGS,
  FbInitPlan,
  INSTANCE_BLOCKS,
  fbChain,
  fbInitChain,
  fbInitInput,
  fbInitInputs,
  libraryFbInitBlock,
  creationFbInitReads,
  libraryGlobalsFbInitName,
  ownFbInit,
  symbolTableCreationBlock,
  symbolTableFbInitLookup,
} from "../semantic/fb-init.js";
import {
  type AllGlobalsOrder,
  type GlobalItem,
  orderAllGlobals,
} from "../semantic/global-order.js";
import { wrapReferenceChain } from "./reference-types.js";
import {
  analyzeSharedReferences,
  fbMethodReferenceScope,
  fbReferenceScope,
  functionReferenceScope,
  GLOBAL_REFERENCE_SCOPE,
  programMethodReferenceScope,
  programReferenceScope,
  propertyReferenceScope,
  sharedReferencePath,
  sharedReferencePathMayBind,
  sharedReferencePathMayLeadTo,
  sharedReferenceScopeHasPaths,
  type SharedReferenceAnalysis,
  type SharedReferenceLibrary,
} from "./shared-references.js";
import {
  libraryFunctionDeclaration,
  libraryMethodDeclarations,
} from "../library/library-methods.js";
import { buildLibraryTypeDefinition } from "../library/library-loader.js";
import {
  headerSubrangeBoundTexts,
  headerSubrangeLow,
} from "../library/library-utils.js";
import type { LibraryStruct } from "./union-codegen.js";
import {
  TypeCodeGenerator,
  IEC_TO_CPP_VAR_TYPE,
  sizeOfTypeCpp,
} from "./type-codegen.js";
import {
  temporalArithmeticCpp,
  temporalLiteralCpp,
  NS_PER_DAY,
  formatArrayType,
  formatIntegerLiteral,
  pastDintConstantCpp,
  iecBaseToCppLiteral,
  isComparison,
  isBoolLogic,
  WRAPPING_ARITHMETIC,
  WRAPPING_COMPUTE_TYPE,
  isComparisonExpr,
  stringComparisonCpp,
  stringLiteralLength,
  stringLiteralValue,
  parenthesizedCpp,
  isNonZeroIntegerLiteral,
  literalTemporalType,
  translateIECString,
} from "./codegen-utils.js";
import {
  mangledMemberName,
  memberFunctionNamesByFB,
  collisionScope,
  collisionsIn,
  needsMemberMangling,
  typeShadowingMemberNames,
} from "./member-mangling.js";
import { globalCppName, globalIsRenamed } from "./global-naming.js";
import {
  MethodRenaming,
  methodRenamingOf,
} from "../semantic/method-mangling.js";
import {
  getTypeBits,
  getTypeCategory,
  isImplicitlyConvertible,
  resolveFieldType as resolveFieldTypeUtil,
  resolveAccessType,
  resolveArrayElementAccessType,
  resolveFieldDeclaration as resolveFieldDeclarationUtil,
  undeclaredFbAncestor,
  type AccessLookup,
  type AccessType,
  resolveArrayElementType as resolveArrayElementTypeUtil,
  resolveArrayShapeByName,
  typeName as typeNameUtil,
  buildEnumMemberMap,
  sourceNamesOverLibraryEnums,
  withLibraryEnumMembers,
  type EnumMemberEntry,
  typeNamesHeldByTypeDefinition,
  typeNamesHeldByValue,
  typesHoldingFunctionBlocks,
  ELEMENTARY_TYPES,
  canonicalElementaryName,
  REFERABLE_ALIAS_BASES,
  enumBehindAlias,
} from "../semantic/type-utils.js";
import {
  arrayElementCppType,
  generateInitializerValue,
  headInitializerCpp,
  isStructInitializerValue,
  needsTypedArrayInit,
  type ArrayInitTypeInfo,
  type StructInitEmitter,
} from "./struct-init-codegen.js";
import { vendorOperatorCpp } from "../semantic/vendor-operators.js";
import { isQueryInterfaceBase } from "../semantic/query-interface.js";
import { TYPE_CLASS_NAME } from "../semantic/any-inputs.js";
import { pointerReadTarget } from "../semantic/address-store.js";
import { enumeratorInitialNames } from "../semantic/enum-name-clash.js";
import {
  isUntypedIntegerConstant,
  typeUntypedNot,
  untypedNotCpp,
  untypedNotTarget,
} from "../semantic/untyped-not.js";
import { bitPlaceOf, bitRunMemberName } from "./bit-runs.js";
import type { StructDefinition } from "../frontend/ast.js";
import { typeDefaultOf } from "../frontend/type-defaults.js";
import { withLibraryMockHooks } from "./library-mock-hooks.js";
import {
  adapterName,
  inputTypes,
  planSignatures,
  type BlockAncestor,
  type SignaturePlan,
} from "./signature-adapters.js";
import { valuesStoredLate } from "./initial-value-order.js";

// =============================================================================
// Located Variable Support
// =============================================================================

/** A call to a WSTRING function the runtime no longer declares outside `legacy`. */
const LEGACY_CALL =
  /(?:(?<!\w)::strucpp::|(?<![\w.>:]))W(?:LEN|LEFT|RIGHT|MID|CONCAT|INSERT|DELETE|REPLACE|FIND)(?=\()/;

/** The same call, or a string, character or comment that may hold its text. */
const LEGACY_CALL_OR_TEXT = new RegExp(
  `"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|//[^\\n]*|/\\*[^]*?\\*/|${LEGACY_CALL.source}`,
  "g",
);

/** Whether what follows `line`, the start of a constructor's initializer list, names a member. */
function startsMember(line: string): boolean {
  if (!/^\s*: /.test(line)) return false;
  const code = line.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, "");
  let depth = 0;
  for (const c of code) {
    if ("({[".includes(c)) depth++;
    else if (")}]".includes(c)) depth--;
  }
  return depth === 0 && /[:,] $/.test(code);
}

/** `__VLA_<rank>D_<ElementType>`, the AST builder's name for an `ARRAY [*]`. */
const VLA_TYPE_NAME = /^__VLA_(\d+)D_(.+)$/;

/** An argument passed to a call by copy-in / copy-out; `cppType` types its
 *  temporary when that differs from the argument's own type. */
/** What a call may change or read beyond its arguments' values (see callEffects). */
interface CallEffects {
  /** Upper-case root names of the variables it binds by reference. */
  bound: Set<string>;
  reads: boolean;
  writes: boolean;
}

/**
 * An access through a `REFERENCE TO` member (see sharedMemberReference):
 * `prefix` names the reference, `rest` the steps on its target, `target` its
 * type; `outer`, the access whose `rest` reaches the reference when it lives
 * inside another reference's target (`gs.ri.r2`).
 */
interface MemberReferenceSplit {
  prefix: VariableExpression;
  rest: AccessStep[];
  target: string;
  outer?: MemberReferenceSplit;
}

/** What a FUNCTION's, METHOD's or getter's body does beyond its parameters (see bodyEffects). */
export interface BodyEffects {
  reads: boolean;
  writes: boolean;
  /** Writes a member of its own instance. */
  instance: boolean;
}

/** A METHOD call's target and receiver (see calledMethod). */
interface CalledMethod {
  name: string;
  /** The type its implementations are looked up in. */
  owner: string | undefined;
  /** No override can run instead (SUPER). */
  exact: boolean;
  /** Runs on the current POU's own instance. */
  own: boolean;
  /** Upper-case root name of the instance, when not own. */
  object?: string;
  /** The instance is held by value: no pointer, reference, in-out or interface on the way. */
  byValue: boolean;
}

interface InOutCopyArg {
  value: VariableExpression;
  cppType?: string;
  /** Reads and writes the variable through one reference (its index runs once). */
  once?: true;
  /** A POINTER TO or REF_TO output captured into this 64-bit integer type: copied out as its address, not copied in. */
  addressInto?: string;
  /** An output into a PROPERTY: not copied in, copied out through its setter. */
  property?: true;
  /** The parameter is a REFERENCE TO: the temporary is a reference bound to the variable, or to a copy of it. */
  referenceParam?: true;
  /** With referenceParam: the variable is of the reference's target type. */
  bindsTarget?: true;
  /** A 32-bit temporal variable bound to its long form (TIME to LTIME): the narrowing applied on copy-out. */
  narrowOut?: string;
  /** A long temporal variable bound to its 32-bit form (LTIME to TIME): the narrowing applied on copy-in. */
  narrowIn?: string;
  /** A 32-bit output bound to its long form (TIME to LTIME): the widening applied on copy-out. */
  widenOut?: string;
  /** A TIME bound to an LTIME output: copied in with TO_LTIME, out with LTIME_TO_TIME_VALUE. */
  ltimeIntoTime?: true;
  /** A TYPE alias in-out given a variable of its base type: a reference to the variable's value, no copy. */
  valueRef?: true;
  /** An element or bit of a composite shared global: its indices read once, outside the lock. */
  sharedElement?: true;
}

/** A property write through `set_<name>`; a REFERENCE TO property passes a bound reference wrapper. */
interface PropertyWriteTarget {
  objectCode: string;
  propertyName: string;
  /** The C++ object expression (no trailing member separator) for `decltype`. */
  objectExpr: string;
  /** Whether the property type is a REFERENCE TO. */
  referenceProperty?: true;
}

/** The receiver and owner for evaluating a call's instance-dependent defaults. */
interface CallDefaultContext {
  ownerType?: string;
  receiver?: string;
  /** The receiver expression's value is in a call temporary. */
  receiverTemp?: true;
  /** The outermost call's temp declarations (the lambda body). */
  temps?: string[];
}

/** The parts of a type reference that decide its C++ type. */
interface TypeShape {
  name: string;
  maxLength?: number | string;
  referenceKind?: string;
  referenceChain?: ReferenceKind[];
  arrayDimensions?: Array<{ start: number; end: number }>;
  elementTypeName?: string;
  elementReferenceChain?: ReferenceKind[];
  elementMaxLength?: number | string;
}

/** What codegen keeps about a library FB member's type. */
interface LibraryFieldShape {
  arrayDimensions?: Array<{ start: number; end: number }>;
  elementTypeName?: string;
  elementReferenceChain?: ReferenceKind[];
  referenceKind?: ReferenceKind;
  referenceChain?: ReferenceKind[];
}

/** One class-like header entry, in dependency order: a user function block,
 *  a program, or a late struct (a user STRUCT holding a function block by value). */
type HeaderClassNode =
  | { kind: "functionBlock"; fb: CompilationUnit["functionBlocks"][0] }
  | { kind: "program"; program: CompilationUnit["programs"][0] }
  | { kind: "type"; type: TypeDeclaration };

/** A library FB member as read from its manifest. */
interface LibraryField extends LibraryFieldShape {
  name: string;
  type: string;
}

/**
 * Information about a located variable for code generation.
 */
interface LocatedVarDescriptor {
  varName: string;
  address: string;
  area: "Input" | "Output" | "Memory";
  size: "Bit" | "Byte" | "Word" | "DWord" | "LWord";
  byteIndex: number;
  bitIndex: number;
  typeName: string;
  programName: string;
  /**
   * IEC index of the array element this descriptor binds, for a located
   * ARRAY. Absent for a scalar.
   *
   * A located array is emitted as one descriptor PER ELEMENT, laid out over
   * consecutive addresses -- `AT %MW60 : ARRAY [0..66] OF WORD` becomes 67
   * descriptors at %MW60..%MW126. The descriptor table is flat and carries no
   * notion of an aggregate, so the element index is what tells the pointer
   * initialiser to bind `arr[i]` rather than `arr` (openplc-editor#565).
   */
  elementIndex?: number;
}

/** `names` without the repeats, ignoring case (`IMPLEMENTS I_A, I_A` names one base). */
function distinctNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names.filter((name) => {
    const upper = name.toUpperCase();
    if (seen.has(upper)) return false;
    seen.add(upper);
    return true;
  });
}

/**
 * Physical lines one emitted string occupies in the joined output: one, plus
 * one for each newline inside it (a library chunk or a type block may carry
 * several lines in one string).
 */
function physicalLineCount(line: string): number {
  let count = 1;
  for (let i = line.indexOf("\n"); i !== -1; i = line.indexOf("\n", i + 1)) {
    count++;
  }
  return count;
}

/**
 * Placeholder for a `#line` reset back to the generated file. Its number and
 * file name depend on the file the line ends up in (each `cppFiles` entry, the
 * concatenated `cppCode`, the header), so `generate()` resolves it per output
 * with `resolveLineResets`. The NUL bytes keep it from matching emitted code.
 */
const LINE_RESET_PLACEHOLDER = "\u0000#line-reset\u0000";

/**
 * Replace each `LINE_RESET_PLACEHOLDER` in `lines` with
 * `#line <n> "<fileName>"`, where n is the placeholder's own physical line + 1
 * in the file written by joining `lines` (a `#line N` numbers the line after
 * it). Returns a new array; other entries are kept as they are.
 */
function resolveLineResets(
  lines: readonly string[],
  fileName: string,
): string[] {
  const out: string[] = [];
  let physicalLine = 1;
  for (const line of lines) {
    out.push(
      line === LINE_RESET_PLACEHOLDER
        ? `#line ${physicalLine + 1} "${fileName}"`
        : line,
    );
    physicalLine += physicalLineCount(line);
  }
  return out;
}

/**
 * Parse a located variable address and return descriptor info.
 */
function parseLocatedAddress(address: string): {
  area: "Input" | "Output" | "Memory";
  size: "Bit" | "Byte" | "Word" | "DWord" | "LWord";
  byteIndex: number;
  bitIndex: number;
} | null {
  const match = address.match(/^%([IQM])([XBWDL]?)(\d+)(?:\.(\d+))?$/i);
  if (!match) return null;

  const areaChar = match[1]!.toUpperCase();
  const sizeChar = match[2]?.toUpperCase() || "X";
  const byteIndex = parseInt(match[3]!, 10);
  const bitIndex = match[4] ? parseInt(match[4], 10) : 0;

  const areaMap: Record<string, "Input" | "Output" | "Memory"> = {
    I: "Input",
    Q: "Output",
    M: "Memory",
  };

  const sizeMap: Record<string, "Bit" | "Byte" | "Word" | "DWord" | "LWord"> = {
    X: "Bit",
    B: "Byte",
    W: "Word",
    D: "DWord",
    L: "LWord",
  };

  const area = areaMap[areaChar];
  const size = sizeMap[sizeChar];

  if (!area || !size) return null;

  return {
    area,
    size,
    byteIndex,
    bitIndex,
  };
}

// =============================================================================
// Code Generation Options
// =============================================================================

/**
 * Options for code generation.
 */
export interface CodeGenOptions {
  /** Include #line directives for debugging */
  lineDirectives: boolean;

  /** Include ST source as comments */
  sourceComments: boolean;

  /** Indentation string (default: 4 spaces) */
  indent: string;

  /** Line ending (default: \n) */
  lineEnding: string;

  /** Header filename to use in #include directive (default: "generated.hpp") */
  headerFileName: string;

  /** Implementation filename named by the `#line` reset after each body in
   *  the concatenated `cppCode` (the file the CLI writes) when
   *  `lineDirectives` is on (default: "generated.cpp"). Each `cppFiles` entry
   *  names itself instead; every reset's number is its own line + 1 in the
   *  file it is written to. */
  cppFileName?: string;

  /** Additional library headers to include in the generated header */
  libraryHeaders: string[];

  /** Extra `#include "..."` lines to emit at the top of every per-POU
   *  translation unit (after the shared header include). Used by the
   *  editor to plumb in `c_blocks.h` so POU bodies that reference
   *  user-defined C/C++ block structs and extern functions resolve. */
  pouIncludes: string[];

  /** Whether this is a test build (adds mock infrastructure to FB classes) */
  isTestBuild: boolean;

  /** Global constants injected as constexpr into the header preamble (before namespace) */
  globalConstants: Record<string, number>;

  /** ST source filename for #line directives (default: "main.st") */
  fileName: string;

  /** Override filename used in #line directives (absolute path for debugger).
   *  Falls back to fileName when not set. */
  lineDirectiveFileName?: string;

  /** Emit `//@chunk:begin/end:<kind>:<NAME>` comment markers around each
   *  top-level declaration in both header and cpp output. The library
   *  compiler uses these to slice emitted code into per-symbol chunks
   *  for function-level tree-shaking. Off by default — production
   *  compiles produce identical output regardless. */
  emitChunkMarkers?: boolean;

  /** The feature fb_init is on: run FB_init at start-up (see fb-init.ts). */
  fbInit?: boolean;

  /** With emitChunkMarkers (a library compile): the library's name. */
  libraryName?: string;

  /** With emitChunkMarkers in a group compile: the member library names in manifest order. */
  libraryGroupLibraries?: readonly string[];

  /** The C++ is built with STRUCPP_THREADED (see CompileOptions.threaded). */
  threaded?: boolean;

  /** POU names a runtime fault shows as declared, by upper-cased C++ name. */
  faultSiteNames?: ReadonlyMap<string, string>;

  /** Declared spelling of an upper-cased name, for a runtime fault's path. */
  spellings?: (upper: string) => string | undefined;
}

/**
 * How each IEC temporal type is exchanged with an integer, per CODESYS.
 *
 * `toUnit` converts our internal representation to the unit a conversion must
 * yield; `fromUnit` converts back. `undefined` means the internal
 * representation already IS that unit, so no call is emitted.
 *
 * TIME and TOD are held in 32-bit ms, DATE and DT in 32-bit seconds (as the
 * vendor holds them), LTIME, LTOD and LDT in 64-bit ns and LDATE in days. The
 * helpers convert between the held value and the integer's unit (the 32-bit
 * ones are a plain count, wrapping modulo 2^32; LDATE scales days to ns).
 *
 * One table rather than a chain of `if`s because the two directions have to
 * agree: OSCAT converts out and back inside a single expression, and a unit
 * that disagreed between them would round-trip to nonsense. See DOPE-618.
 */
interface TemporalUnitInfo {
  /** internal → CODESYS unit, for a temporal source. */
  toUnit: string | undefined;
  /** CODESYS unit → internal, for a temporal target. */
  fromUnit: string | undefined;
}

/** Selections whose value is one of their operands: leading selector arguments to skip. */
const BIT_SELECTOR_SKIP: ReadonlyMap<string, number> = new Map([
  ["SEL", 1],
  ["MUX", 1],
  ["MAX", 0],
  ["MIN", 0],
  ["LIMIT", 0],
  ["MOVE", 0],
]);

const TEMPORAL_CONVERSION_UNITS = new Map<string, TemporalUnitInfo>([
  // milliseconds
  ["TIME", { toUnit: "TIME_TO_MS", fromUnit: "TIME_FROM_MS" }],
  ["TOD", { toUnit: "TOD_TO_MS", fromUnit: "TOD_FROM_MS" }],
  ["TIME_OF_DAY", { toUnit: "TOD_TO_MS", fromUnit: "TOD_FROM_MS" }],
  // seconds
  ["DT", { toUnit: "DT_TO_SECONDS", fromUnit: "DT_FROM_SECONDS" }],
  ["DATE_AND_TIME", { toUnit: "DT_TO_SECONDS", fromUnit: "DT_FROM_SECONDS" }],
  ["DATE", { toUnit: "DATE_TO_SECONDS", fromUnit: "DATE_FROM_SECONDS" }],
  ["D", { toUnit: "DATE_TO_SECONDS", fromUnit: "DATE_FROM_SECONDS" }],
  // nanoseconds — the 64-bit variants, held in ns already; LDATE is held in
  // days and is scaled.
  ["LTIME", { toUnit: undefined, fromUnit: undefined }],
  ["LTOD", { toUnit: undefined, fromUnit: undefined }],
  ["LTIME_OF_DAY", { toUnit: undefined, fromUnit: undefined }],
  ["LDT", { toUnit: undefined, fromUnit: undefined }],
  ["LDATE_AND_TIME", { toUnit: undefined, fromUnit: undefined }],
  ["LDATE", { toUnit: "DATE_TO_NS", fromUnit: "DATE_FROM_NS" }],
]);

/** Standard functions that order their arguments. */
const CHAR_ORDERED_FUNCTIONS = new Set([
  "MAX",
  "MIN",
  "LIMIT",
  "GT",
  "GE",
  "LT",
  "LE",
]);

/** The stored kind of each temporal type: days for a date, nanoseconds otherwise. */
const TEMPORAL_KIND: Record<string, "date" | "tod" | "dt" | "duration"> = {
  DATE: "date",
  D: "date",
  LDATE: "date",
  TOD: "tod",
  TIME_OF_DAY: "tod",
  LTOD: "tod",
  LTIME_OF_DAY: "tod",
  DT: "dt",
  DATE_AND_TIME: "dt",
  LDT: "dt",
  LDATE_AND_TIME: "dt",
  TIME: "duration",
  LTIME: "duration",
};
const LONG_TEMPORAL_NAMES = new Set([
  "LDATE",
  "LTOD",
  "LTIME_OF_DAY",
  "LDT",
  "LDATE_AND_TIME",
  "LTIME",
]);

/** The 32-bit C++ value type and the long IECVar of each temporal kind. */
const TEMPORAL_CPP: Record<
  "date" | "tod" | "dt" | "duration",
  { short: string; long: string; narrow: string; widen: string }
> = {
  duration: {
    short: "TIME_t",
    long: "IEC_LTIME",
    narrow: "LTIME_TO_TIME_VALUE",
    widen: "TO_LTIME",
  },
  date: {
    short: "DATE_t",
    long: "IEC_LDATE",
    narrow: "LDATE_TO_DATE_VALUE",
    widen: "TO_LDATE",
  },
  tod: {
    short: "TOD_t",
    long: "IEC_LTOD",
    narrow: "LTOD_TO_TOD_VALUE",
    widen: "TO_LTOD",
  },
  dt: {
    short: "DT_t",
    long: "IEC_LDT",
    narrow: "LDT_TO_DT_VALUE",
    widen: "TO_LDT",
  },
};

/**
 * A conversion between two temporal types: the date or time of day of a
 * date-and-time is split off (in every form, Table 26), and with a long
 * (Ed. 3) form on either side the value goes through the long form's unit (ns,
 * days for LDATE): a 32-bit source widens exactly, a 32-bit target is
 * truncated to its unit and taken modulo 2^32. A time of day and a duration
 * convert as the time since midnight. A duration and a date or
 * date-and-time convert as the time since 1970-01-01, as the runtime's DATE
 * and DT count it (a date by whole days).
 * Undefined for any other pair.
 */
function longTemporalConversion(
  argExpr: string,
  from: string,
  to: string,
): string | undefined {
  const f = TEMPORAL_KIND[from];
  const t = TEMPORAL_KIND[to];
  if (f === undefined || t === undefined) return undefined;
  const fromLong = LONG_TEMPORAL_NAMES.has(from);
  const toLong = LONG_TEMPORAL_NAMES.has(to);
  // A duration and a date or date-and-time: the time since 1970, as DATE/DT count
  const sinceEpoch =
    (f === "duration" && (t === "date" || t === "dt")) ||
    (t === "duration" && (f === "date" || f === "dt"));
  if (!fromLong && !toLong && !sinceEpoch) {
    // Table 26: the date or the time of day of a date-and-time.
    if (f === "dt" && t === "date") {
      return `DATE_OF_DT(IEC_DT(static_cast<DT_t>(${argExpr})))`;
    }
    if (f === "dt" && t === "tod") {
      return `TOD_OF_DT(IEC_DT(static_cast<DT_t>(${argExpr})))`;
    }
    return undefined;
  }
  const value = fromLong
    ? `static_cast<int64_t>(${argExpr})`
    : `iec_long_value(static_cast<${TEMPORAL_CPP[f].short}>(${argExpr}))`;
  // A duration in ns counts as a date-and-time in ns
  const fk = sinceEpoch && f === "duration" ? "dt" : f;
  const tk = sinceEpoch && t === "duration" ? "dt" : t;
  let long: string;
  if (fk === tk) long = value;
  // A time of day and a duration: the time since midnight, in ns
  else if (
    (fk === "tod" && tk === "duration") ||
    (fk === "duration" && tk === "tod")
  ) {
    long = value;
  } else if (fk === "dt" && tk === "date") {
    long = `iec_floor_div(${value}, ${NS_PER_DAY})`;
  } else if (f === "dt" && t === "tod") long = `TOD_NORMALIZE(${value})`;
  else if (fk === "date" && tk === "dt") long = `(${value}) * ${NS_PER_DAY}`;
  else if (f === "tod" && t === "dt") long = value;
  else return undefined;
  return toLong
    ? `${TEMPORAL_CPP[t].long}(${long})`
    : `${TEMPORAL_CPP[t].narrow}(${long})`;
}

/**
 * Numeric and bit-string targets for the `TO_*` family — i.e. every elementary
 * type whose runtime representation is "just an integer or a float."
 *
 * Gates BOTH directions of the temporal scaling. A temporal source is scaled
 * only when the target is in here; a numeric source is scaled into a temporal
 * target only when the SOURCE is in here. STRING / WSTRING need a format
 * pipeline rather than a scale, and temporal types stay out so that
 * temporal→temporal conversions are left alone.
 *
 * This set and `TEMPORAL_CONVERSION_UNITS` are disjoint, which is what makes
 * the two directions mutually exclusive: no type is both a temporal type and a
 * numeric target.
 */
const NUMERIC_OR_BIT_CONVERSION_TARGETS = new Set([
  "BOOL",
  "SINT",
  "INT",
  "DINT",
  "LINT",
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
  "REAL",
  "LREAL",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
]);

/**
 * Default code generation options.
 */
/**
 * Another task can run at the same time as the program's code: the build is
 * threaded (STRUCPP_THREADED), or a CONFIGURATION runs more than one task.
 */
export function tasksMayRace(
  model: ProjectModel | undefined,
  threaded: boolean,
): boolean {
  if (threaded) return true;
  return (
    model?.configurations.some(
      (c) => c.resources.reduce((n, r) => n + r.tasks.length, 0) > 1,
    ) === true
  );
}

/** A warning of an access to a shared global that {@link tasksMayRace} makes racy. */
export function isSharedGlobalRaceWarning(message: string): boolean {
  return (
    (message.includes("the shared global '") ||
      message.includes("which may be bound to a shared global")) &&
    message.includes("in a build with STRUCPP_THREADED")
  );
}

export const defaultCodeGenOptions: CodeGenOptions = {
  lineDirectives: false,
  sourceComments: true,
  indent: "    ",
  lineEnding: "\n",
  headerFileName: "generated.hpp",
  libraryHeaders: [],
  pouIncludes: [],
  isTestBuild: false,
  globalConstants: {},
  fileName: "main.st",
};

// =============================================================================
// Code Generation Result
// =============================================================================

/**
 * Result of code generation.
 */
export interface CodeGenResult {
  /**
   * One emit bucket per output file. Always contains
   * `configuration.cpp` (library preambles, located-var defs,
   * configuration glue) plus one `pou_<NAME>.cpp` per program/FB/
   * function. The single-string `cppCode` is the legacy concatenated
   * view — derived from this map by the public `compile()` wrapper.
   */
  cppFiles: Array<{ name: string; content: string }>;

  /** Generated C++ implementation code (concatenation of cppFiles). */
  cppCode: string;

  /** Generated C++ header code */
  headerCode: string;

  /** Line mapping from ST to C++ implementation lines */
  lineMap: Map<number, LineMapEntry>;

  /** Line mapping from ST to C++ header lines */
  headerLineMap: Map<number, LineMapEntry>;

  /**
   * With emitChunkMarkers (a library compile): each FUNCTION's and METHOD's
   * effects beyond its parameters, by upper-case name (`F`, `FB.M`).
   */
  pouEffects?: Map<string, BodyEffects>;

  /**
   * With emitChunkMarkers and feature fb_init (a library compile): the
   * FUNCTION_BLOCKs with start-up work by upper-case name, whether their own
   * METHOD FB_init is one (`method`) and whether their class defines
   * `__fb_init_members` (`members`); see manifest `fbInit`/`fbInitMembers`;
   * and the FUNCTION_BLOCKs and TYPEs whose creation reads a global with
   * FB_init work (`reads`, manifest `fbInitReads`).
   */
  fbInitBlocks?: Map<
    string,
    { method: boolean; members: boolean; reads?: string[] }
  >;

  /** With emitChunkMarkers and feature fb_init: the upper-case globals whose FB_init the library runs (libraryGlobalsFbInitName). */
  fbInitGlobals?: Set<string>;

  /** With emitChunkMarkers: libraries whose synthesized global FB_init chunk was emitted, in order. */
  libraryGlobalsFbInitLibraries?: string[];

  /** Warnings emitted during code generation */
  warnings: Array<{
    message: string;
    line?: number;
    column?: number;
    file?: string;
  }>;

  /**
   * Errors for code the semantic passes let through malformed (a call short
   * of arguments): reported instead of a throw; the C++ is not usable then.
   */
  errors: Array<{
    message: string;
    line?: number;
    column?: number;
    file?: string;
  }>;
}

// =============================================================================
// Code Generator
// =============================================================================

/** The value range of each integer and bit string type, for literal fitting. */
/** The bit string of each signed integer's width. */
const SIGNED_BIT_STRING: Readonly<Record<string, string>> = {
  SINT: "BYTE",
  INT: "WORD",
  DINT: "DWORD",
  LINT: "LWORD",
};

const INTEGER_RANGES: Readonly<Record<string, readonly [bigint, bigint]>> = {
  SINT: [-128n, 127n],
  INT: [-32768n, 32767n],
  DINT: [-2147483648n, 2147483647n],
  LINT: [-9223372036854775808n, 9223372036854775807n],
  USINT: [0n, 255n],
  UINT: [0n, 65535n],
  UDINT: [0n, 4294967295n],
  ULINT: [0n, 18446744073709551615n],
  BYTE: [0n, 255n],
  WORD: [0n, 65535n],
  DWORD: [0n, 4294967295n],
  LWORD: [0n, 18446744073709551615n],
};

/** `v` reads the target of a pointer: its last access step is a `^`. */
function endsWithDereference(v: VariableExpression): boolean {
  const chain = v.accessChain;
  if (chain !== undefined && chain.length > 0) {
    return chain[chain.length - 1]!.kind === "dereference";
  }
  return (
    v.isDereference && v.fieldAccess.length === 0 && v.subscripts.length === 0
  );
}

const COMPUTED_ARGUMENT_KINDS: ReadonlySet<string> = new Set([
  "BinaryExpression",
  "UnaryExpression",
  "ParenthesizedExpression",
  "FunctionCallExpression",
  "MethodCallExpression",
  "CallResultAccessExpression",
]);

/** Standard functions whose runtime overloads take arguments of different types, at any count. */
const MIXED_TYPE_STD_FUNCTIONS: ReadonlySet<string> = new Set([
  "LIMIT",
  "GT",
  "GE",
  "EQ",
  "LE",
  "LT",
  "NE",
]);

/** The standard comparison functions, which the runtime evaluates by value. */
const COMPARISON_STD_FUNCTIONS: ReadonlySet<string> = new Set([
  "GT",
  "GE",
  "EQ",
  "LE",
  "LT",
  "NE",
]);

/** The runtime's by-value compare of a signed and an unsigned integer, by operator. */
const BY_VALUE_COMPARE: Readonly<Record<string, string>> = {
  ">": "iec_cmp_gt",
  ">=": "iec_cmp_ge",
  "=": "iec_cmp_eq",
  "<=": "iec_cmp_le",
  "<": "iec_cmp_lt",
  "<>": "iec_cmp_ne",
};

/** The signed integers and the unsigned integers and bit strings above BOOL. */
const SIGNED_INTEGER_NAMES = new Set(["SINT", "INT", "DINT", "LINT"]);
const UNSIGNED_INTEGER_NAMES = new Set([
  "USINT",
  "UINT",
  "UDINT",
  "ULINT",
  "BYTE",
  "WORD",
  "DWORD",
  "LWORD",
]);

/** The interfaces in source order, each after the ones it EXTENDS. */
function interfacesBaseFirst(
  interfaces: readonly InterfaceDeclaration[],
): InterfaceDeclaration[] {
  const byName = new Map(interfaces.map((i) => [i.name.toUpperCase(), i]));
  const ordered = new Set<InterfaceDeclaration>();
  const visiting = new Set<InterfaceDeclaration>();
  const visit = (iface: InterfaceDeclaration): void => {
    if (ordered.has(iface) || visiting.has(iface)) return;
    visiting.add(iface);
    for (const base of iface.extends ?? []) {
      const declared = byName.get(base.toUpperCase());
      if (declared !== undefined) visit(declared);
    }
    ordered.add(iface);
  };
  interfaces.forEach(visit);
  return [...ordered];
}

/** `class X;` / `struct X;` for a library chunk that defines one (a FB, STRUCT, UNION or interface). */
function libraryChunkForward(chunk: LibraryChunk): string | undefined {
  if (chunk.kind === "functionBlock") return `class ${chunk.name};`;
  if (chunk.kind !== "type") return undefined;
  const key = new RegExp(
    `^(struct|class) (?:STRUCPP_MAY_ALIAS )?${chunk.name}\\b`,
    "m",
  ).exec(chunk.header)?.[1];
  return key === undefined ? undefined : `${key} ${chunk.name};`;
}

/** `<library>/<kind>:<NAME>`: library chunks of a TYPE and an inline global may share a name. */
function libraryChunkKey(
  library: string,
  chunk: Pick<LibraryChunk, "kind" | "name">,
): string {
  return `${library}/${chunk.kind}:${chunk.name.toUpperCase()}`;
}

/** Upper-cased archive and chunk names → the library's chunks, for dependency keys. */
function indexLibraryChunks(
  archives: readonly StlibArchive[],
): Map<string, { library: string; chunks: Map<string, LibraryChunk[]> }> {
  const index = new Map<
    string,
    { library: string; chunks: Map<string, LibraryChunk[]> }
  >();
  for (const archive of archives) {
    const chunks = new Map<string, LibraryChunk[]>();
    for (const chunk of archive.chunks ?? []) {
      const upper = chunk.name.toUpperCase();
      const list = chunks.get(upper) ?? [];
      list.push(chunk);
      chunks.set(upper, list);
    }
    index.set(archive.manifest.name.toUpperCase(), {
      library: archive.manifest.name,
      chunks,
    });
  }
  return index;
}

/** The chunk keys `dep` can name in the indexed archives. */
function libraryDependencyChunkKeys(
  index: ReadonlyMap<
    string,
    { library: string; chunks: Map<string, LibraryChunk[]> }
  >,
  dep: { library: string; name: string; kind?: LibraryChunk["kind"] },
): string[] {
  const entry = index.get(dep.library.toUpperCase());
  const matching = entry?.chunks.get(dep.name.toUpperCase());
  if (entry === undefined || matching === undefined || matching.length === 0) {
    return [];
  }
  let chosen = matching;
  if (dep.kind !== undefined) {
    const exact = matching.filter((c) => c.kind === dep.kind);
    if (exact.length > 0) chosen = exact;
  }
  return chosen.map((chunk) => libraryChunkKey(entry.library, chunk));
}

/** The C++ wrappers that hold an address: what they name need only be declared. */
const ADDRESS_WRAPPERS = new Set([
  "IEC_Ptr",
  "IEC_REF_TO",
  "IEC_REFERENCE_TO",
  "IEC_ITF",
  "IEC_INOUT",
]);

/** The words of a C++ type outside the wrappers that hold an address, as spelled. */
function namesHeldByCppType(type: string): string[] {
  const names: string[] = [];
  const open: boolean[] = [];
  let last = "";
  for (const token of type.match(/\w+|[<>]/g) ?? []) {
    if (token === "<") {
      open.push(open[open.length - 1] === true || ADDRESS_WRAPPERS.has(last));
    } else if (token === ">") {
      open.pop();
    } else if (open[open.length - 1] !== true) {
      names.push(token);
    }
    last = token;
  }
  return names;
}

/**
 * The C++ names that must be complete before a library chunk's header: its
 * class's bases and the types of the members it holds by value, a global's type,
 * or what an alias or ARRAY (`using X = T;`) stands for. Case counts: a TYPE is
 * emitted upper-cased, so `Array1D` is no TYPE ARRAY1D.
 */
function libraryNamesHeld(chunk: LibraryChunk): Set<string> {
  if (chunk.kind === "function") return new Set();
  const { name } = chunk;
  const header = chunk.header.replace(/\/\/.*/g, "");
  const bases = new RegExp(
    `^(?:class|struct) (?:STRUCPP_MAY_ALIAS )?${name}\\b[^:;{]*:([^{]*)\\{`,
    "m",
  ).exec(header)?.[1];
  const alias = new RegExp(`^using ${name} = ([^;]*);`, "m").exec(header)?.[1];
  const members = [
    ...header.matchAll(/^(?:inline|[ \t]+)([^={(;\n]+?) \w+\s*[;={]/gm),
  ].map((m) => m[1]!);
  return new Set(
    [bases ?? "", alias ?? "", ...members].flatMap(namesHeldByCppType),
  );
}

/** The words (upper-cased) of a library chunk's header. */
function headerWords(chunk: LibraryChunk): Set<string> {
  return new Set(
    (chunk.header.match(/\w+/g) ?? []).map((w) => w.toUpperCase()),
  );
}

/**
 * The `_MIN` / `_MAX` constants a library header chunk declares for the
 * subrange TYPE emitted as `cppName`, each as its value when written as a
 * decimal literal. Undefined when the header does not declare both.
 */
function headerSubrangeBounds(
  header: string | undefined,
  cppName: string,
): { low: bigint | undefined; high: bigint | undefined } | undefined {
  const texts = headerSubrangeBoundTexts(header, cppName);
  if (texts === undefined) return undefined;
  const value = (text: string): bigint | undefined =>
    /^-?\d+$/.test(text) ? BigInt(text) : undefined;
  return { low: value(texts.min), high: value(texts.max) };
}

/** One of `a` and `b` a signed integer, the other unsigned or a bit string. */
function mixesSign(a: string, b: string): boolean {
  const ua = a.toUpperCase();
  const ub = b.toUpperCase();
  return (
    (SIGNED_INTEGER_NAMES.has(ua) && UNSIGNED_INTEGER_NAMES.has(ub)) ||
    (UNSIGNED_INTEGER_NAMES.has(ua) && SIGNED_INTEGER_NAMES.has(ub))
  );
}

/** Width of each integer type an integer `**` may be computed in. */
const INTEGER_BITS: Readonly<Record<string, number>> = {
  SINT: 8,
  USINT: 8,
  BYTE: 8,
  INT: 16,
  UINT: 16,
  WORD: 16,
  DINT: 32,
  UDINT: 32,
  DWORD: 32,
  LINT: 64,
  ULINT: 64,
  LWORD: 64,
};

/** A STRING or WSTRING parameter with no length (254), not an array or reference. */
function isPlainString(type: {
  name: string;
  maxLength?: number | string;
  arrayDimensions?: unknown;
  referenceKind?: string;
}): boolean {
  const upper = type.name.toUpperCase();
  return (
    (upper === "STRING" || upper === "WSTRING") &&
    type.maxLength === undefined &&
    type.arrayDimensions === undefined &&
    (type.referenceKind ?? "none") === "none"
  );
}

/** The long form of a date or time (Ed. 3 implicit conversion). */
const LONG_TEMPORAL_OF: Readonly<Record<string, string>> = {
  TIME: "LTIME",
  DATE: "LDATE",
  TOD: "LTOD",
  DT: "LDT",
};

/** The short spelling of a date or time type name. */
const SHORT_TEMPORAL: Readonly<Record<string, string>> = {
  TIME_OF_DAY: "TOD",
  DATE_AND_TIME: "DT",
  LTIME_OF_DAY: "LTOD",
  LDATE_AND_TIME: "LDT",
};

/**
 * `method` with its parameter names upper-cased, as the unit's own are when
 * emitted: a library FB_init's inputs become `__fb_init_members` parameters.
 */
function upperCasedInputs(
  method: MethodDeclaration | undefined,
): MethodDeclaration | undefined {
  if (!method) return undefined;
  return {
    ...method,
    varBlocks: method.varBlocks.map((b) => ({
      ...b,
      declarations: b.declarations.map((d) => ({
        ...d,
        names: d.names.map((n) => n.toUpperCase()),
      })),
    })),
  };
}

/**
 * C++ code generator for IEC 61131-3 programs.
 */
export class CodeGenerator {
  private options: CodeGenOptions;

  /**
   * One emit bucket per output .cpp file. The codegen splits POU
   * implementations across files so the runtime build can run
   * `make -j$(nproc)` and ccache can keep .o files for unchanged
   * POUs across rebuilds. `output` always points at the bucket for
   * the currently-active file; `setOutputFile` swaps it. The
   * bucket map preserves insertion order, which determines emit
   * order for the legacy `cppCode` concatenation.
   */
  private outputFiles: Map<string, string[]> = new Map();
  protected output: string[] = []; // currently-active bucket
  private currentLine = 1; // line counter within currently-active file
  /** An ST `#line` is in force in the implementation output. */
  private cppStLineActive = false;

  private headerOutput: string[] = [];
  private lineMap: Map<number, LineMapEntry> = new Map();
  private headerLineMap: Map<number, LineMapEntry> = new Map();
  private currentHeaderLine = 1;
  /** Header counterpart of `cppStLineActive`. */
  private headerStLineActive = false;
  private projectModel?: ProjectModel;

  /** Track located variables for descriptor array generation */
  private locatedVars: LocatedVarDescriptor[] = [];

  /** UPPER(names) of the current PROGRAM's VAR_EXTERNAL globals. Non-empty only
   *  while emitting a program body; access to these is rewritten to go through
   *  the GlobalVar pointer (g->read() / g->write() / g->with_lock()). */
  private programExternals: Set<string> = new Set();
  /** `_ref` while a PROGRAM constructor's initializers are generated: a VAR_EXTERNAL is then its constructor parameter, the member not yet set. */
  private externalPointerSuffix = "";
  /** While an FB constructor's initializers are generated: each VAR_EXTERNAL's global, its member not yet set. */
  private externalPointerOf: ReadonlyMap<string, string> | undefined;

  /** The C++ pointer to the GlobalVar a VAR_EXTERNAL reaches, where it is read. */
  private externalPointer(name: string): string {
    return (
      this.externalPointerOf?.get(name.toUpperCase()) ??
      this.resolveVariableBaseName(name) + this.externalPointerSuffix
    );
  }

  /**
   * The CONFIGURATION globals a test main's body reaches, by name: each is
   * accessed as a VAR_EXTERNAL, through the local pointer
   * {@link sharedGlobalPointerDeclaration} declares. Replaces the previous set.
   */
  protected setTestSharedGlobals(
    globals: ReadonlyArray<{ name: string; type: TypeReference }>,
  ): void {
    for (const name of this.programExternals) {
      this.currentScopeVarRefKinds.delete(name);
    }
    this.programExternals = new Set();
    this.compositeExternals = new Set();
    this.scopeExternalNames = new Set();
    for (const { name, type } of globals) {
      const upper = name.toUpperCase();
      this.programExternals.add(upper);
      this.scopeExternalNames.add(upper);
      if (!isElementaryType(type.name)) this.compositeExternals.add(upper);
      this.currentScopeVarTypes.set(upper, type.name);
      this.currentScopeVarTypeRefs.set(upper, type);
      if (type.referenceKind !== undefined && type.referenceKind !== "none") {
        this.currentScopeVarRefKinds.set(upper, type.referenceKind);
      }
    }
  }

  /** The C++ local pointer to the GlobalVar of CONFIGURATION global `name`, as a FUNCTION's VAR_EXTERNAL declares it. */
  protected sharedGlobalPointerDeclaration(name: string): string {
    const global = `::strucpp::${globalCppName(name)}`;
    return `decltype(${global})* const ${this.externalPointer(name)} = &${global};`;
  }

  /** UPPER(names) of the CONFIGURATION globals, set while their storage is emitted. */
  private configGlobalInitNames: Set<string> = new Set();

  /**
   * The references that may bind a shared CONFIGURATION global, or all
   * references for a library (emitChunkMarkers): its references may be bound
   * by any program, so are always lock-capable.
   */
  private sharedReferences: SharedReferenceAnalysis = {
    all: false,
    paths: new Map(),
    parents: new Map(),
    locals: new Map(),
    externals: new Map(),
    selfScopes: new Map(),
  };

  /** The callable scope key currently generated (see analyzeSharedReferences). */
  private currentReferenceScope: string | undefined;

  private withReferenceScope<T>(scope: string, fn: () => T): T {
    const saved = this.currentReferenceScope;
    this.currentReferenceScope = scope;
    try {
      return fn();
    } finally {
      this.currentReferenceScope = saved;
    }
  }

  /** Per callable of the unit, the shared globals its body names and the callables it calls (see calleeGlobals). */
  private calleeGlobalsCache = new Map<
    string,
    { globals: Set<string>; callees: Set<string> }
  >();

  /** UPPER(names) of the current PROGRAM's VAR_EXTERNAL globals whose type is
   *  NOT elementary (struct / array / function-block). Subset of
   *  programExternals. Scalar externals get full read()/write() codegen;
   *  composite externals can be declared + debugged but their in-body access is
   *  gated here (fail-loud) until locked field/element/call codegen lands. */
  private compositeExternals: Set<string> = new Set();

  /**
   * `gp[1]` of a POINTER TO or `gs[1]` of a STRING: an index on a scalar shared
   * global. It is applied to the value read under the lock, never while the
   * lock is held: the lock guards the pointer, not what it points to.
   */
  private indexesExternalScalar(expr: VariableExpression): boolean {
    const upper = expr.name.toUpperCase();
    return (
      !expr.isDereference &&
      this.programExternals.has(upper) &&
      !this.compositeExternals.has(upper) &&
      this.scopeRefKind(upper) !== "reference_to" &&
      this.accessSteps(expr)[0]?.kind === "subscript"
    );
  }

  /** `gs[1]` of a STRING or WSTRING shared global: stored under its lock (compositeGlobalStore). */
  private indexesExternalString(expr: VariableExpression): boolean {
    return (
      this.indexesExternalScalar(expr) &&
      (this.scopeRefKind(expr.name) ?? "none") === "none"
    );
  }

  /** Composite-global arguments of a method or function call bound to a
   *  VAR_IN_OUT / VAR_OUTPUT, mapped to the copy-in temporary the call binds
   *  instead (copy-in/copy-out, see hoistGlobalInOutCopies). */
  private globalInOutTemps: Map<VariableExpression, string> = new Map();

  /** Copy-out lines (no indent) of the statement being emitted, written after
   *  the call's value is computed (see hoistGlobalInOutCopies). */
  private pendingGlobalCopyOuts: string[] = [];
  /** Binary operators whose operands are emitted in order (registerEvaluationOrder), for the statements being emitted. */
  private sequencedBinaries = new Set<Expression>();
  /** Calls whose by-value arguments are evaluated in ST order (registerEvaluationOrder, sequenceCallArguments). */
  private sequencedCalls = new Set<Expression>();
  /** Calls of sequencedCalls whose omitted defaults follow every argument (argumentsMeetDefaults). */
  private defaultsAfterArguments = new Set<Expression>();
  /** Argument values already evaluated into a snapshot, to its C++ name (sequenceCallArguments). */
  private argumentSnapshots = new Map<Expression, string>();

  /** Copy-ins of a call's shared-element arguments, emitted inside its EN guard. */
  private deferredCopyIns: string[] = [];
  /** The non-local reads and writes of a FUNCTION or METHOD body, by upper-case name (bodyEffects). */
  private functionEffectsCache = new Map<string, BodyEffects>();
  /** The POUs an instance of a type may be, by upper-case type name (implementingPous). */
  private implementingPousCache = new Map<string, string[] | undefined>();

  /** Calls in a compound statement's header (IF / ELSIF / WHILE / REPEAT
   *  condition, CASE selector, FOR bounds) whose arguments passed by copy
   *  are copied in and out around the call itself (wrapGlobalInOutCall). */
  private globalInOutCallWraps: Map<Expression, InOutCopyArg[]> = new Map();
  /** `p^` in-out arguments being generated inside their iec_var_at. */
  private pointeeBinding = new Set<Expression>();
  /** Aliased in-out references being rendered (see renderAliasedReference). */
  private aliasedReferenceBinding = new Set<VariableExpression>();
  /** Other inputs' values and the receiver while generating a call's input default. */
  private defaultEvalContext:
    | {
        values: Map<string, string>;
        valueTypes?: ReadonlyMap<string, string>;
        receiver?: {
          code: string;
          ownerType: string;
          call?: CallDefaultContext;
        };
      }
    | undefined;
  /** Temp declarations a call expression must run before itself. */
  private pendingCallTemps: string[] | undefined;
  /** Nesting of call expressions whose temporaries go inside a lambda. */
  private callLambdaDepth = 0;

  /** Store AST for looking up program bodies when using project model */
  protected ast?: CompilationUnit;

  /** Current function name (for redirecting function name := to result variable) */
  private currentFunctionName: string | undefined;
  /** The POU a fault site names: `FB`, `FB.M` (a method, property or action), `VAR_GLOBAL`. */
  private faultPou: string | undefined;
  /** The PROGRAM or FUNCTION_BLOCK whose methods are emitted, for `faultPou`. */
  private faultOwner: string | undefined;
  /** The declared result type of the current FUNCTION, METHOD or PROPERTY. */
  private currentFunctionResultType: string | undefined;
  /** The same result with its reference levels. */
  private currentFunctionResult: TypeReference | undefined;
  /** The declared type of the property whose SET accessor is being generated. */
  private currentSetterPropertyType: string | undefined;

  /** Standard function registry for name mapping and conversion resolution */
  private stdRegistry: StdFunctionRegistry;

  /** Warnings collected during code generation */
  private codegenWarnings: Array<{
    message: string;
    line?: number;
    column?: number;
    file?: string;
  }> = [];

  /** Errors collected during code generation (see CodeGenResult.errors) */
  protected codegenErrors: Array<{
    message: string;
    line?: number;
    column?: number;
    file?: string;
  }> = [];

  /** Counter for generating unique temporary variable names */
  private tempVarCounter = 0;

  /**
   * Stack of loop exit labels for EXIT codegen. C++ `break` only escapes the
   * innermost switch/loop, so `EXIT` inside a `CASE` nested in a loop must
   * goto past the loop instead. Each loop pushes a fresh label; an inner
   * `EXIT` records `used=true` so the closing emitter only writes the label
   * when something jumps to it.
   */
  private loopExitLabelStack: Array<{ name: string; used: boolean }> = [];
  private loopExitLabelCounter = 0;
  /** Numbers the selector of a CASE emitted as comparisons. */
  private caseSelectorCounter = 0;

  /** Current statement indent level (set by generateStatement before expression generation) */
  private currentStatementIndent = "    ";

  /** Set of known function block type names (upper case) for FB instance detection */
  protected knownFBTypes: Set<string> = new Set();

  /** Set of known interface type names (upper case) */
  protected knownInterfaceTypes: Set<string> = new Set();

  /**
   * Interfaces (upper case) some class reaches through two inheritance paths;
   * every edge to one is virtual, so the instance has a single, unambiguous base.
   */
  private sharedInterfaceBases: Set<string> = new Set();
  /** Per user block (upper case), the interfaces it implements that a library base already implements. */
  private readonly inheritedImplements = new Map<string, Set<string>>();

  /** Set of known struct/UDT type names (upper case) */
  protected knownStructTypes: Set<string> = new Set();

  /** Map of enum type name (upper case) → set of member names (upper case) for :: emission */
  protected enumTypeMembers: Map<string, Set<string>> = new Map();

  /** Reverse map: enum member name (upper case) → owning enum type (for bare enum qualification) */
  protected enumMemberToType: Map<string, EnumMemberEntry> = new Map();

  /** Lazily built hooks for structure-initializer lowering (see getStructInitEmitter). */
  private structInitEmitter?: StructInitEmitter;

  /** UPPER name of the property whose setter is being generated (its value parameter). */
  private currentSetterProperty: string | undefined;

  /** Lazily built set of file-level VAR_GLOBAL names (see fileScopeGlobalNames). */
  private fileScopeGlobalNameCache?: Set<string>;

  /** UPPER library FB name → its methods, from archives that list them. */
  private libraryMethods: Map<string, MethodDeclaration[]> = new Map();
  /** The first VAR_OUTPUT an expression call must receive, instead of a new temp. */
  private callOutputOverride:
    | { param: string; expr: string; varBlocks: VarBlock[] }
    | undefined;
  /** Call-site output temps declared in the enclosing call lambda, when present. */
  private outputTempFrame: string[] | undefined;
  /** Library FB (upper case) → every member its archive lists (upper case); absent when the archive lists not all. */
  private libraryFBMembers: Map<string, Set<string>> = new Map();
  /** Library FB name → the library FB it EXTENDS (both upper case). */
  private libraryFBExtends: Map<string, string> = new Map();
  /** Upper-cased library FUNCTION_BLOCK → the interfaces its archive records it IMPLEMENTS (upper-cased). */
  private libraryFBImplements: Map<string, string[]> = new Map();
  /** Library FB (upper case) → its own members (upper case) → the C++ name its archive records, if renamed. */
  /** `STRUCT.FIELD` (upper case) → the C++ name of a library STRUCT field its archive records renamed. */
  private libraryFieldCppNames: Map<string, string> = new Map();
  private libraryMemberCppNames: Map<string, Map<string, string | undefined>> =
    new Map();

  /** Library functions by upper-cased name, and their parsed declarations. */
  private libraryFunctions: Map<string, LibraryFunctionEntry> = new Map();
  /** Recorded effects of library METHODs, by upper-case `FB.M`. */
  private libraryMethodEffects = new Map<string, LibraryEffects>();
  /** The default STRING length of the library declaring each function, when not 254. */
  private libraryFunctionStringDefaults: Map<LibraryFunctionEntry, number> =
    new Map();
  /** Every library FUNCTION, keyed `LIBRARY:NAME` (upper case), shadowed ones included. */
  private libraryFunctionsByLibrary: Map<string, LibraryFunctionEntry> =
    new Map();
  private libraryFunctionDecls: Map<string, FunctionDeclaration | undefined> =
    new Map();

  /** Library FB field type map: "FBNAME.FIELDNAME" → type name (for field mangling in test codegen) */
  private libraryFBFieldTypes: Map<string, string> = new Map();
  /** `FB.LOCAL` (upper case) → the type name of a library FB's VAR member. */
  private libraryFBLocalTypes: Map<string, string> = new Map();
  /** `TYPE.FIELD` → field type name of a library STRUCT, for member chains (`s.f.M()`). */
  private libraryStructFieldTypes: Map<string, string> = new Map();
  /** Library STRUCT fields in declaration order, by upper-case type name. */
  private libraryStructFields: Map<
    string,
    Array<{ name: string; type: string }>
  > = new Map();
  /** `TYPE.FIELD` → the type of a library STRUCT's field (an ARRAY with its shape), for a store's declared type. */
  private libraryStructFieldShapes = new Map<string, AccessType>();
  /** Upper-cased names of the types library manifests declare. */
  private libraryTypeNames: Set<string> = new Set();
  /** Lower bound of each library subrange TYPE whose archive records it. */
  private librarySubrangeLows = new Map<string, string>();
  /** Lower bound of each library subrange TYPE whose archive records none, from its header's `_MIN`. */
  private librarySubrangeHeaderLows = new Map<string, string>();
  /** The declared name of each library subrange whose header declares its `_MIN` / `_MAX` constants. */
  private librarySubrangeNames = new Map<string, string>();
  /** The bounds of those subranges whose header writes both as decimal literals. */
  private librarySubrangeBounds = new Map<
    string,
    { low: bigint; high: bigint }
  >();
  /** The element type of each library ARRAY TYPE whose manifest records its shape. */
  private libraryArrayElements = new Map<string, AccessType>();
  /** Upper-cased names of library enumerations (aliases of one included). */
  private libraryEnumTypeNames: Set<string> = new Set();
  /** Each library alias TYPE's base, upper-cased. */
  private libraryAliasBases: Map<string, string> = new Map();
  /** Library enumerations whose manifest records their values. */
  private libraryEnums: Array<{ name: string; members: string[] }> = [];

  /** Extended type metadata for library FB fields (array dims, reference kind) */
  private libraryFBFieldTypeRefs: Map<string, LibraryFieldShape> = new Map();

  /** `LIBRARY:FB` (upper case): a library block's own inputs, in-outs and field shapes, shadowed names included. */
  private libraryFbInputsByLibrary = new Map<string, string[]>();
  private libraryFbInoutsByLibrary = new Map<string, Set<string>>();
  private libraryFbInoutsOrderByLibrary = new Map<string, string[]>();
  private libraryFbFieldTypesByLibrary = new Map<string, string>();
  private libraryFbFieldRefsByLibrary = new Map<string, LibraryFieldShape>();
  private libraryLegacyInOutsByLibrary = new Set<string>();
  /** A library block's positional parameters, inherited ones first, as the checker matches them. */
  private libraryFbPositional = new Map<string, string[]>();

  /** Set of known program type names (upper case) for program invocation detection */
  protected knownProgramTypes: Set<string> = new Set();

  /** Map of variable name (upper case) → type name (original case) for current scope */
  protected currentScopeVarTypes: Map<string, string> = new Map();

  /** UPPER(names) the current scope declares in VAR_EXTERNAL blocks. */
  private scopeExternalNames: Set<string> = new Set();

  /** Map of variable name (upper case) → referenceKind ("ref_to" | "reference_to"
   *  | "pointer_to") for current scope. Only reference/pointer vars are present;
   *  used e.g. to pick the correct lowering for a REF= rebind. */
  protected currentScopeVarRefKinds: Map<string, string> = new Map();

  /** Map of variable name (upper case) → declared type, for current scope. */
  protected currentScopeVarTypeRefs: Map<string, TypeReference> = new Map();

  /** Parent class name of current FB (for SUPER resolution) */
  private currentFBExtends: string | undefined;

  /** The archives registered, for the C++ names of their METHODs. */
  private methodArchives: StlibArchive[] = [];
  /** METHOD renaming of the current AST (method-mangling.ts), built on first use. */
  protected methodRenaming: MethodRenaming | undefined;

  /** Map of UPPER(typeName).UPPER(methodName) → declared method name for case normalization */
  protected methodNameMap: Map<string, string> = new Map();

  /** Map of UPPER(interfaceName) → Set of UPPER(methodName) for variable/method collision detection */
  protected interfaceMethodsByInterface: Map<string, Set<string>> = new Map();

  /** Map of UPPER(typeName).UPPER(propName) → declared property name for property access codegen */
  protected propertyNameMap: Map<string, string> = new Map();

  /** Current FB name (set during generateFBImplementation for property resolution) */
  private currentFBName: string | undefined;

  /** Mapping of VAR_INST names (upper case) to mangled class member names */
  private varInstMangledNames: Map<string, string> = new Map();

  /** Mapping of member names (upper case) that collide with their type name
   *  or interface method names to mangled names (e.g., SENSOR → SENSOR_) */
  private memberMangledNames: Map<string, string> = new Map();
  /** The block or PROGRAM whose members are being declared (renamed variables, member-mangling.ts). */
  private memberScope: string | undefined;

  /** Member function names of the current FB's class (UPPER case), used for variable/method collision detection */
  private currentFBInterfaceMethods: Set<string> = new Set();

  /** METHOD names of the interfaces the current FB implements (UPPER case): a method parameter of one is renamed */
  private currentFBImplementedMethods: Set<string> = new Set();

  /** Map of UPPER(fbName) → UPPER member function names of its class, for external field access mangling */
  protected fbInterfaceMethodNames: Map<string, Set<string>> = new Map();

  /** Cache of {@link memberFunctionNamesOf}, per AST. */
  private memberFunctionsCache:
    | { ast: CompilationUnit; byFB: Map<string, Set<string>> }
    | undefined;

  /** Current FB's var blocks, kept so method scopes can see FB member types */
  private currentFBVarBlocks: CompilationUnit["programs"][0]["varBlocks"] = [];

  /** The PROGRAM whose run() or methods are being generated: `MAIN.M()`
   *  inside MAIN is a call on `this` (feature program_methods). */
  private currentProgramName: string | undefined;

  /** FB_init start-up work of this unit (feature fb_init), or undefined when off. */
  protected fbInitPlan: FbInitPlan | undefined;
  /** {@link fbInitPlan} with what each library archive leaves out (from the symbol tables), for the checks. */
  private fbInitCheckPlan: FbInitPlan | undefined;

  /** Each library FUNCTION_BLOCK by upper-case name as the FB_init plan reads it (see libraryFbInitBlock). */
  private libraryFbInitBlocks = new Map<
    string,
    CompilationUnit["functionBlocks"][0]
  >();

  /** A library compile: the upper-case globals whose FB_init or deferred initializer it runs (emitLibraryGlobalFbInit). */
  private fbInitGlobals = new Set<string>();
  /** A library compile: each global's start-up lines (FB_init work and deferred initializer assignment). */
  private libraryGlobalFbInitLines = new Map<
    string,
    Array<{
      name: string;
      lines: string[];
      deferred: boolean;
      before: string[];
    }>
  >();
  /** Libraries whose synthesized global FB_init chunk was emitted. */
  private emittedLibraryGlobalsFbInitLibraries: string[] = [];

  /** Each library TYPE's definition by upper-case name, for the FB_init plan (arrays and STRUCTs of blocks). */
  private libraryTypeDefinitions = new Map<
    string,
    CompilationUnit["types"][0]["definition"]
  >();

  /** Library STRUCTs and UNIONs with recorded fields, aliases and ARRAYs by `LIBRARY:NAME` and by C++ name. */
  private libraryStructEntries = new Map<
    string,
    { library: string; cppName: string; hasUnionHelpers: boolean } & {
      definition: CompilationUnit["types"][0]["definition"];
    }
  >();

  /** Upper-case PROGRAMs reached by name from another POU: one shared instance each. */
  protected reachedPrograms: ReadonlySet<string> = new Set();

  /** Topologically sorted function blocks (computed once in generate(), used by header + impl) */
  private sortedFBs: CompilationUnit["functionBlocks"] = [];

  /** The header's class sequence: the FB classes and the late types, in
   *  dependency order (computed once in generate(); the implementation pass
   *  uses `sortedFBs`, the FBs alone in the same order). */
  private sortedHeaderClasses: HeaderClassNode[] = [];

  /** Upper-case names of the late types: user TYPEs that hold a function
   *  block (user or library) by value. They are emitted among the FB classes,
   *  after the library header chunks, instead of with the other user types. */
  private lateTypeNames: Set<string> = new Set();

  /** Per-archive reachable-chunk emission state.
   *
   *  Built by `addLibraryChunks` — one entry per library the consumer
   *  pulled at least one chunk from. The emission loop iterates this
   *  in insertion order (= the order index.ts hands archives over,
   *  which is library load order). For each library, only chunks
   *  whose name appears in `reachable` are emitted; the array order
   *  matches the library's `chunks[]` declaration order so symbol
   *  layout in the user's `generated.hpp` is stable across builds. */
  private libraryEmissions: Array<{
    archive: StlibArchive;
    reachable: Set<string>;
  }> = [];

  /**
   * `<archive>/<chunk>` of each library TYPE or inline global whose
   * dependencies, transitively, are library types and inline globals only,
   * over every registered archive: such a chunk can be emitted ahead of this
   * compile's types (a type bound by a library constant), so a type holding
   * it is not late.
   */
  private earlyCapableLibraryChunks: Set<string> = new Set();
  /** Upper-cased names of the types in `earlyCapableLibraryChunks`. */
  private earlyCapableLibraryTypes: Set<string> = new Set();
  /** Upper-cased names of the library FBs and TYPEs emitted after this compile's types (not early-capable). */
  private lateLibraryTypes: Set<string> = new Set();
  /** Upper-cased declared names of the library globals emitted after this compile's types (not early-capable). */
  private lateLibraryGlobals: Set<string> = new Set();

  /** Upper-case names of the loaded libraries' FUNCTIONs, declared after this compile's types. */
  private libraryFunctionNames: Set<string> = new Set();
  /** The reachable early-capable chunks in dependency order (computed for the header). */
  private earlyLibraryTypeOrder: Array<{
    archive: StlibArchive;
    chunk: LibraryChunk;
  }> = [];
  /** `<archive>/<chunk>` of the chunks in `earlyLibraryTypeOrder`. */
  private earlyLibraryTypeChunks: Set<string> = new Set();

  /** Fill `earlyCapableLibraryChunks` from the archives' chunks. */
  private collectEarlyCapableLibraryTypes(archives: StlibArchive[]): void {
    const index = indexLibraryChunks(archives);
    const chunks = new Map<string, LibraryChunk>();
    for (const archive of archives) {
      for (const c of archive.chunks ?? []) {
        chunks.set(libraryChunkKey(archive.manifest.name, c), c);
      }
    }
    const verdict = new Map<string, boolean>();
    const typesOnly = (key: string, depth: number): boolean => {
      const known = verdict.get(key);
      if (known !== undefined) return known;
      const chunk = chunks.get(key);
      if (
        chunk === undefined ||
        (chunk.kind !== "type" && chunk.kind !== "inlineGlobal") ||
        depth > 64
      ) {
        return false;
      }
      verdict.set(key, false); // a cycle is not early
      const ok = chunk.deps.every((d) => {
        const deps = libraryDependencyChunkKeys(index, d);
        return (
          deps.length > 0 && deps.every((dep) => typesOnly(dep, depth + 1))
        );
      });
      verdict.set(key, ok);
      return ok;
    };
    for (const archive of archives) {
      for (const c of archive.chunks ?? []) {
        const key = libraryChunkKey(archive.manifest.name, c);
        if (typesOnly(key, 0)) {
          this.earlyCapableLibraryChunks.add(key);
          if (c.kind === "type") {
            this.earlyCapableLibraryTypes.add(c.name.toUpperCase());
          }
        } else if (c.kind === "type" || c.kind === "functionBlock") {
          this.lateLibraryTypes.add(c.name.toUpperCase());
        }
        if (c.kind === "function") {
          this.libraryFunctionNames.add(c.name.toUpperCase());
        }
      }
      for (const g of archive.manifest.globals ?? []) {
        const key = libraryChunkKey(archive.manifest.name, {
          kind: "inlineGlobal",
          name: g.name,
        });
        if (!this.earlyCapableLibraryChunks.has(key)) {
          this.lateLibraryGlobals.add(g.name.toUpperCase());
        }
      }
    }
  }

  /**
   * Order the reachable early-capable chunks so each follows the chunks it
   * depends on, across libraries too; ties keep archive and chunk order.
   */
  private orderEarlyLibraryTypeChunks(): void {
    const index = indexLibraryChunks(
      this.libraryEmissions.map((e) => e.archive),
    );
    const byKey = new Map<
      string,
      { archive: StlibArchive; chunk: LibraryChunk }
    >();
    for (const { archive, reachable } of this.libraryEmissions) {
      for (const chunk of archive.chunks ?? []) {
        const key = libraryChunkKey(archive.manifest.name, chunk);
        if (
          reachable.has(chunk.name) &&
          chunk.header.length > 0 &&
          this.earlyCapableLibraryChunks.has(key)
        ) {
          byKey.set(key, { archive, chunk });
        }
      }
    }
    const done = new Set<string>();
    const visit = (key: string): void => {
      const entry = byKey.get(key);
      if (entry === undefined || done.has(key)) return;
      done.add(key);
      for (const d of entry.chunk.deps) {
        for (const dep of libraryDependencyChunkKeys(index, d)) visit(dep);
      }
      this.earlyLibraryTypeOrder.push(entry);
      this.earlyLibraryTypeChunks.add(key);
    };
    for (const key of byKey.keys()) visit(key);
  }

  /**
   * `class X;` / `struct X;` for each library function block or STRUCT that
   * is emitted after this compile's types and that a TYPE emitted with them
   * (not one of `late`) names: an alias or array of it needs it declared. A
   * library alias or ARRAY of such a STRUCT is emitted here itself.
   */
  private emitLateLibraryForwardDeclarations(
    ast: CompilationUnit,
    late: ReadonlySet<string>,
  ): void {
    const named = new Set<string>();
    const collect = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(collect);
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        if (
          (key === "name" || key === "elementTypeName") &&
          typeof value === "string"
        ) {
          named.add(value.toUpperCase());
        } else if (key !== "sourceSpan") {
          collect(value);
        }
      }
    };
    for (const t of ast.types) {
      if (!late.has(t.name)) collect(t.definition);
    }
    if (named.size === 0) return;
    const chunks = new Map<string, LibraryChunk>();
    const lateBlocks = this.lateLibraryChunkBlocks();
    const index = indexLibraryChunks(lateBlocks.map((b) => b.archive));
    for (const { archive, chunks: own } of lateBlocks) {
      for (const c of own) {
        chunks.set(libraryChunkKey(archive.manifest.name, c), c);
      }
    }
    const lines: string[] = [];
    const aliases: string[] = [];
    const done = new Set<string>();
    // An alias or ARRAY of a late STRUCT is a `using`: its target declared is
    // enough, so it moves here, after the ones it names.
    const visit = (key: string): void => {
      const chunk = chunks.get(key);
      if (chunk === undefined || done.has(key)) return;
      done.add(key);
      const forward = libraryChunkForward(chunk);
      if (forward !== undefined) {
        lines.push(forward);
        return;
      }
      if (chunk.kind !== "type") return;
      for (const d of chunk.deps) {
        for (const dep of libraryDependencyChunkKeys(index, d)) visit(dep);
      }
      this.earlyLibraryTypeChunks.add(key);
      aliases.push(...chunk.header.split("\n"));
    };
    for (const [key, chunk] of chunks) {
      if (named.has(chunk.name.toUpperCase())) visit(key);
    }
    for (const line of [...lines, ...aliases]) this.emitHeader(line);
    if (lines.length > 0) this.emitHeader("");
  }

  /**
   * The reachable library chunks emitted after this compile's types, each
   * after the chunks it depends on (across libraries too), ties in library
   * and chunk order, grouped into runs of one library.
   */
  private lateLibraryChunkBlocks(): Array<{
    archive: StlibArchive;
    chunks: LibraryChunk[];
  }> {
    const index = indexLibraryChunks(
      this.libraryEmissions.map((e) => e.archive),
    );
    const byKey = new Map<
      string,
      { archive: StlibArchive; chunk: LibraryChunk; index: number }
    >();
    const allChunks = new Map<string, LibraryChunk>();
    for (const { archive, reachable } of this.libraryEmissions) {
      (archive.chunks ?? []).forEach((chunk, index) => {
        const key = libraryChunkKey(archive.manifest.name, chunk);
        allChunks.set(key, chunk);
        if (
          chunk.header.length > 0 &&
          reachable.has(chunk.name) &&
          !this.earlyLibraryTypeChunks.has(key)
        ) {
          byKey.set(key, { archive, chunk, index });
        }
      });
    }
    const blocks: Array<{ archive: StlibArchive; chunks: LibraryChunk[] }> = [];
    const done = new Set<string>();
    // Emit first what `chunk` holds by value, through the aliases it names
    const completeHeld = (
      chunk: LibraryChunk,
      library: string,
      at: number,
      seen: Set<LibraryChunk>,
    ): void => {
      if (seen.has(chunk)) return;
      seen.add(chunk);
      const ownKey = libraryChunkKey(library, chunk);
      const held = libraryNamesHeld(chunk);
      for (const d of chunk.deps) {
        if (!held.has(d.name)) continue;
        for (const dep of libraryDependencyChunkKeys(index, d)) {
          if (dep === ownKey) continue;
          const target = allChunks.get(dep);
          if (target === undefined) continue;
          visit(dep, d.library === library ? at : Infinity);
          if (
            target.kind === "type" &&
            libraryChunkForward(target) === undefined
          ) {
            completeHeld(target, library, at, seen);
          }
        }
      }
    };
    // `from`: the chunk of the same library `key` is pulled ahead for
    const visit = (key: string, from = Infinity): void => {
      const entry = byKey.get(key);
      if (entry === undefined || done.has(key)) return;
      done.add(key);
      // A chunk later in the archive is a body's dependency and stays there,
      // except what the header needs first: what it holds by value, a FUNCTION
      // an initial value calls and an alias it names. Others are only declared.
      const at = Math.min(from, entry.index);
      if (
        entry.chunk.kind !== "type" ||
        libraryChunkForward(entry.chunk) !== undefined
      ) {
        completeHeld(entry.chunk, entry.archive.manifest.name, at, new Set());
      }
      let words: Set<string> | undefined;
      for (const d of entry.chunk.deps) {
        for (const dep of libraryDependencyChunkKeys(index, d)) {
          if (dep === key) continue;
          if (d.library !== entry.archive.manifest.name) {
            visit(dep);
            continue;
          }
          const target = byKey.get(dep);
          if (target === undefined) continue;
          if (target.index < at) {
            visit(dep);
            continue;
          }
          if (
            target.chunk.kind === "inlineGlobal" ||
            libraryChunkForward(target.chunk) !== undefined
          ) {
            continue;
          }
          words ??= headerWords(entry.chunk);
          if (words.has(target.chunk.name.toUpperCase())) visit(dep, at);
        }
      }
      const last = blocks[blocks.length - 1];
      if (last !== undefined && last.archive === entry.archive) {
        last.chunks.push(entry.chunk);
      } else {
        blocks.push({ archive: entry.archive, chunks: [entry.chunk] });
      }
    };
    for (const key of byKey.keys()) visit(key);
    return blocks;
  }

  /**
   * For each block, the forward declarations its chunks need of a library
   * STRUCT or interface emitted after the chunk naming it (a STRUCT holding an
   * FB follows the FBs), and of an FB emitted in a later block.
   */
  private lateChunksNamedBefore(
    blocks: ReadonlyArray<{ archive: StlibArchive; chunks: LibraryChunk[] }>,
  ): string[][] {
    const index = indexLibraryChunks(blocks.map((b) => b.archive));
    const placed = new Map<
      string,
      { at: number; block: number; line: string; functionBlock: boolean }
    >();
    let count = 0;
    blocks.forEach(({ archive, chunks }, block) => {
      for (const chunk of chunks) {
        const line = libraryChunkForward(chunk) ?? "";
        placed.set(libraryChunkKey(archive.manifest.name, chunk), {
          at: count++,
          block,
          line,
          functionBlock: chunk.kind === "functionBlock",
        });
      }
    });
    const declared = new Set<string>();
    return blocks.map(({ archive, chunks }, block) => {
      const lines: string[] = [];
      for (const chunk of chunks) {
        const own = placed.get(libraryChunkKey(archive.manifest.name, chunk))!;
        for (const d of chunk.deps) {
          for (const dep of libraryDependencyChunkKeys(index, d)) {
            const target = placed.get(dep);
            if (target === undefined || target.line === "") continue;
            if (target.at <= own.at || declared.has(target.line)) continue;
            // The block's own FBs are declared at its start
            if (target.block === block && target.functionBlock) continue;
            declared.add(target.line);
            lines.push(target.line);
          }
        }
      }
      return lines;
    });
  }

  /** Map of UPPER(fbTypeName) → ordered VAR_INPUT parameter names (UPPER case).
   *  Used to resolve positional arguments in FB invocations. */
  private fbInputParams: Map<string, string[]> = new Map();

  /** Map of UPPER(fbTypeName) → set of its own VAR_IN_OUT parameter names
   *  (UPPER case). A call binds each by reference (see inOutKind). */
  private fbInoutParams: Map<string, Set<string>> = new Map();

  /** Library FBs (UPPER) built before in-outs were bound by reference: their
   *  in-outs are by-value members, copied in and back at the call. */
  private legacyInOutFBs: Set<string> = new Set();

  /** Library FBs already warned about as legacy in-out archives. */
  private legacyInOutWarned: Set<string> = new Set();

  /** Names (UPPER) in the current scope that are by-reference VAR_IN_OUT
   *  members of the enclosing function block: read and written as `(*X)`. */
  private scopeInOutRefs: Set<string> = new Set();
  /** Upper-case names of the current scope's VAR_IN_OUT variables. */
  private scopeInOutNames: Set<string> = new Set();

  /** Arguments a method or function call binds to a VAR_IN_OUT by reference
   *  that render differently from a read (a shared global's storage). */
  private inOutBindExprs: Set<VariableExpression> = new Set();

  /** Names (UPPER) of the current method or function body that live on the
   *  C++ stack (its parameters, VAR and VAR_TEMP). */
  private stackLocals: Set<string> = new Set();

  // IEC_TYPE_BITS and IEC_TYPE_CAT removed — use getTypeBits()/getTypeCategory() from type-utils.ts

  constructor(
    private readonly _symbolTables?: SymbolTables,
    options: Partial<CodeGenOptions> = {},
  ) {
    this.options = { ...defaultCodeGenOptions, ...options };
    this.stdRegistry = new StdFunctionRegistry();
  }

  /** TypeCodeGenerator instance for type mapping */
  private typeCodeGen = new TypeCodeGenerator();

  /** Get symbol tables (for future use in Phase 3+) */
  get symbolTables(): SymbolTables {
    if (!this._symbolTables) {
      throw new Error("SymbolTables not available (test codegen mode)");
    }
    return this._symbolTables;
  }

  /**
   * Map a variable type name to its C++ type string.
   * Handles VLA synthetic names (__VLA_1D_INT → ArrayView1D<INT_t>)
   * and regular types (INT → IEC_INT).
   */
  protected mapVarTypeToCpp(
    typeName: string,
    maxLength?: number | string,
  ): string {
    // Handle VLA synthetic names: __VLA_{ndims}D_{elementType}
    // Use IECVar-wrapped types to match concrete Array1D<IEC_T, ...> elements
    const vlaMatch = VLA_TYPE_NAME.exec(typeName);
    if (vlaMatch) {
      const ndims = vlaMatch[1];
      const elemType = this.mapVarTypeToCpp(vlaMatch[2]!);
      return `ArrayView${ndims}D<${elemType}>`;
    }
    // Handle parameterized STRING(n) / WSTRING(n) / STRING(CONSTANT_NAME)
    if (maxLength !== undefined) {
      const upper = typeName.toUpperCase();
      if (upper === "STRING") {
        return `IECStringVar<${maxLength}>`;
      }
      if (upper === "WSTRING") {
        return `IECWStringVar<${maxLength}>`;
      }
    }
    // User-defined types fall into two camps:
    //   1. FBs / interfaces / structs / arrays — fields already wrap leaves
    //      in IECVar internally, so the bare class name is used directly.
    //   2. Enums (`enum class`) — declared as the `IEC_<name>` wrapper
    //      (= `IEC_ENUM<name>`), which has the IECVar shape (one value_
    //      member) the debugger's `read_impl` and the operators expect.
    if (this.isUserDefinedType(typeName)) {
      // Programs use Program_NAME class naming convention
      if (this.knownProgramTypes.has(typeName.toUpperCase())) {
        return `Program_${typeName}`;
      }
      if (this.enumTypeMembers.has(typeName.toUpperCase())) {
        return `IEC_${typeName}`;
      }
      return typeName;
    }
    // Elementary types: use the canonical IECVar alias map so names whose
    // wrapper isn't simply `IEC_<NAME>` (e.g. __XWORD → IEC_XWORD) resolve
    // correctly; all standard types map to `IEC_<NAME>` as before.
    return this.iecValueType(typeName);
  }

  /**
   * Map a TypeReference to its C++ type string, including parameterized length
   * and pointer/reference qualifiers.
   */
  /**
   * Build a TypeReference shape suitable for emitting a parameter type.
   *
   * Preserves array/pointer metadata (so inline ARRAY parameters become
   * `Array1D<T, L, U>&` and pointer params become `IEC_Ptr<T>&`) but
   * strips STRING/WSTRING maxLength so any size string binds to the
   * &-reference — matching the previous behavior of the call sites that
   * went through `mapVarTypeToCpp(decl.type.name)` without maxLength.
   */
  /**
   * The shape of a parameter passed by reference (VAR_IN_OUT, VAR_OUTPUT of
   * a FUNCTION or METHOD): as toParamTypeRef, keeping a STRING length so the
   * C++ reference has the declared type.
   */
  protected byRefParamTypeRef<T extends TypeShape>(typeRef: T): TypeShape {
    const upper = typeRef.name.toUpperCase();
    const isString = upper === "STRING" || upper === "WSTRING";
    const shape = this.toParamTypeRef(typeRef);
    return isString && typeRef.maxLength !== undefined
      ? { ...shape, maxLength: typeRef.maxLength }
      : shape;
  }

  protected toParamTypeRef<T extends TypeShape>(typeRef: T): TypeShape {
    const upper = typeRef.name.toUpperCase();
    const isString = upper === "STRING" || upper === "WSTRING";
    return {
      name: typeRef.name,
      ...(!isString && typeRef.maxLength !== undefined
        ? { maxLength: typeRef.maxLength }
        : {}),
      ...(typeRef.arrayDimensions !== undefined
        ? { arrayDimensions: typeRef.arrayDimensions }
        : {}),
      ...(typeRef.elementTypeName !== undefined
        ? { elementTypeName: typeRef.elementTypeName }
        : {}),
      ...(typeRef.elementReferenceChain !== undefined
        ? { elementReferenceChain: typeRef.elementReferenceChain }
        : {}),
      ...(typeRef.elementMaxLength !== undefined
        ? { elementMaxLength: typeRef.elementMaxLength }
        : {}),
      ...(typeRef.referenceKind !== undefined
        ? { referenceKind: typeRef.referenceKind }
        : {}),
      ...(typeRef.referenceChain !== undefined
        ? { referenceChain: typeRef.referenceChain }
        : {}),
    };
  }

  /**
   * Convert a project-model record (ProjectVarDeclaration /
   * VarExternalDeclaration) into a TypeReference shape suitable for
   * `mapTypeRefToCpp` / `toParamTypeRef`. Project-model records keep the
   * type name in `.typeName` and reserve `.name` for the variable name;
   * this helper rewires the fields so the shape matches what the
   * type-resolution helpers expect.
   */
  private projectVarToTypeRef(
    spec: Omit<TypeShape, "name"> & { typeName: string },
  ): TypeShape {
    return {
      name: spec.typeName,
      ...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
      ...(spec.arrayDimensions !== undefined
        ? { arrayDimensions: spec.arrayDimensions }
        : {}),
      ...(spec.elementTypeName !== undefined
        ? { elementTypeName: spec.elementTypeName }
        : {}),
      ...(spec.elementReferenceChain !== undefined
        ? { elementReferenceChain: spec.elementReferenceChain }
        : {}),
      ...(spec.elementMaxLength !== undefined
        ? { elementMaxLength: spec.elementMaxLength }
        : {}),
      ...(spec.referenceKind !== undefined
        ? { referenceKind: spec.referenceKind }
        : {}),
      ...(spec.referenceChain !== undefined
        ? { referenceChain: spec.referenceChain }
        : {}),
    };
  }

  /**
   * The type a pointer or reference wraps: the raw struct / FB / program name
   * for a user type, the raw value type (`INT_t`) for an elementary one. The
   * wrappers hold an IECVar<T> themselves.
   */
  private rawReferencedType(name: string): string {
    if (this.isUserDefinedType(name)) {
      return this.knownProgramTypes.has(name.toUpperCase())
        ? `Program_${name}`
        : name;
    }
    return this.typeCodeGen.mapTypeToCpp(name);
  }

  /** True when the expression is of an integer or bit string type (an alias of one too). */
  private isIntegerExpression(expr: Expression): boolean {
    const upper = this.baseTypeName(expr);
    return (
      upper !== undefined &&
      /^(U?(SINT|INT|DINT|LINT)|BYTE|WORD|DWORD|LWORD)$/.test(upper)
    );
  }

  /**
   * The upper-case type name of `expr` with aliases and subranges resolved
   * to the elementary type under them (`TYPE MyD : DINT` is DINT); undefined
   * when the type is unknown.
   */
  private baseTypeName(expr: Expression): string | undefined {
    const t = expr.resolvedType;
    const name =
      expr.enumResultBase !== undefined
        ? expr.enumResultBase
        : expr.enumBaseCast !== undefined
          ? expr.enumBaseCast
          : t?.typeKind === "elementary" && "name" in t
            ? String(t.name)
            : this.inferExprType(expr);
    if (name === undefined) return undefined;
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = upper;
      const def = typeNamed(this.ast, current)?.definition;
      if (def?.kind === "TypeReference" && def.arrayDimensions === undefined) {
        upper = def.name.toUpperCase();
      } else if (def?.kind === "SubrangeDefinition") {
        upper = def.baseType.name.toUpperCase();
      } else {
        break;
      }
    }
    return upper;
  }

  /** The elementary type a variable name is declared with in scope, upper-cased. */
  private controlTypeName(name: string): string | undefined {
    const upper = name.toUpperCase();
    const declared =
      // The POU's own name is its result variable throughout its body
      (this.currentFunctionName !== undefined &&
      upper === this.currentFunctionName.toUpperCase()
        ? this.currentFunctionResultType
        : undefined) ??
      this.currentScopeVarTypes.get(upper) ??
      this.inheritedMemberTypeName(upper) ??
      this.globalDeclType(upper)?.name;
    if (declared === undefined) return undefined;
    let current = declared.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const def = typeNamed(this.ast, current)?.definition;
      if (def?.kind === "TypeReference" && def.arrayDimensions === undefined) {
        current = def.name.toUpperCase();
      } else if (def?.kind === "SubrangeDefinition") {
        current = def.baseType.name.toUpperCase();
      } else {
        break;
      }
    }
    return current;
  }

  /** The type `expr`'s +, -, * or unary minus is computed in so that it wraps, if any. */
  private wrappingComputeType(expr: Expression): string | undefined {
    const name = this.baseTypeName(expr);
    // Arithmetic over an integer power computed wider (it is stored wider,
    // see markIntegerPowers): computed in the power's type too
    const power = this.widenedPowerType(expr);
    if (power === "real") return undefined;
    if (
      power !== undefined &&
      (INTEGER_BITS[power] ?? 0) > (INTEGER_BITS[name ?? ""] ?? 32)
    ) {
      return WRAPPING_COMPUTE_TYPE[power];
    }
    const computed =
      name === undefined ? undefined : WRAPPING_COMPUTE_TYPE[name];
    if (computed !== "DINT") return computed;
    if (expr.kind !== "BinaryExpression") {
      // `-SHL(1, 40)` in a 64-bit target (markWideConstantShifts)
      if (this.holdsWideConstantShift(expr)) return "LINT";
      return this.fitsDint(expr) ? computed : undefined;
    }
    const operands = [expr.left, expr.right];
    // `di * T#1s`: a duration or date operand is temporal arithmetic, not integer
    if (
      operands.some((e) =>
        /^L?(TIME|DATE|TOD|DT)$/.test(this.temporalBase(e) ?? ""),
      )
    ) {
      return undefined;
    }
    // An untyped operand literal past DINT (`i + 3000000000`) needs LINT
    if (operands.some((e) => this.isPastDintLiteral(e))) return "LINT";
    // A narrow result is computed in DINT only when every operand is known
    // to fit it; otherwise the plain operator stays
    if (name === "DINT") return computed;
    return operands.every((e) => this.fitsDint(e)) ? computed : undefined;
  }

  /**
   * The widest type an integer `**` in `expr` is computed in (through
   * parentheses, unary +/- and + - * / MOD), if it has one; "real" when one
   * is a real power (stored in a REAL or LREAL), which the arithmetic around
   * it then is too.
   */
  private widenedPowerType(expr: Expression): string | undefined {
    const cached = this.powerTypeCache.get(expr);
    if (cached !== undefined) return cached ?? undefined;
    const value = this.widenedPowerTypeUncached(expr);
    this.powerTypeCache.set(expr, value ?? null);
    return value;
  }

  private powerTypeCache = new WeakMap<Expression, string | null>();

  private widenedPowerTypeUncached(expr: Expression): string | undefined {
    switch (expr.kind) {
      case "ParenthesizedExpression":
        return this.widenedPowerType(expr.expression);
      case "UnaryExpression":
        return expr.operator === "NOT"
          ? undefined
          : this.widenedPowerType(expr.operand);
      case "BinaryExpression": {
        if (expr.operator === "**") {
          return (
            expr.integerPower ?? (expr.realPower === true ? "real" : undefined)
          );
        }
        if (!["+", "-", "*", "/", "MOD"].includes(expr.operator)) {
          return undefined;
        }
        const l = this.widenedPowerType(expr.left);
        const r = this.widenedPowerType(expr.right);
        if (l === "real" || r === "real") return "real";
        if (l === undefined) return r;
        if (r === undefined) return l;
        return (INTEGER_BITS[r] ?? 0) > (INTEGER_BITS[l] ?? 0) ? r : l;
      }
      default:
        return undefined;
    }
  }

  /**
   * Whether `expr` is known to hold a DINT-sized value: an untyped literal, or
   * a DINT or narrower integer all the way down (`DWORD / 86400` may be typed
   * INT, but its operand is not).
   */
  private fitsDint(expr: Expression): boolean {
    const cached = this.fitsDintCache.get(expr);
    if (cached !== undefined) return cached;
    const value = this.fitsDintUncached(expr);
    this.fitsDintCache.set(expr, value);
    return value;
  }

  private fitsDintCache = new WeakMap<Expression, boolean>();

  private fitsDintUncached(expr: Expression): boolean {
    switch (expr.kind) {
      case "LiteralExpression":
        if ((expr.typePrefix ?? "") === "") {
          return !this.isPastDintLiteral(expr);
        }
        break;
      case "ParenthesizedExpression":
        return this.fitsDint(expr.expression);
      case "UnaryExpression":
        if (expr.operator === "NOT") break;
        return this.fitsDint(expr.operand);
      case "BinaryExpression":
        if (!["+", "-", "*", "/", "MOD"].includes(expr.operator)) break;
        return this.fitsDint(expr.left) && this.fitsDint(expr.right);
    }
    return WRAPPING_COMPUTE_TYPE[this.baseTypeName(expr) ?? ""] === "DINT";
  }

  /** `pt + 1`, `ADR(x) - 4`: arithmetic on an address, which no integer helper takes. */
  private isAddressArithmetic(expr: BinaryExpression): boolean {
    return this.isAddressOperand(expr);
  }

  /** Cached isAddressOperand results, by expression. */
  private addressOperandCache = new WeakMap<Expression, boolean>();

  /** ADR(), a POINTER TO or REF_TO variable itself, or address arithmetic. */
  private isAddressOperand(e: Expression): boolean {
    const cached = this.addressOperandCache.get(e);
    if (cached !== undefined) return cached;
    interface Frame {
      e: Expression;
      phase: number;
    }
    const stack: Frame[] = [{ e, phase: 0 }];
    let result = false;
    while (stack.length > 0) {
      const f = stack[stack.length - 1]!;
      const cur = f.e;
      if (f.phase === 0) {
        const hit = this.addressOperandCache.get(cur);
        if (hit !== undefined) {
          result = hit;
          stack.pop();
          continue;
        }
        if (cur.kind === "ParenthesizedExpression") {
          f.phase = 1;
          stack.push({ e: cur.expression, phase: 0 });
          continue;
        }
        if (cur.kind === "BinaryExpression") {
          if (cur.addressArithmetic === true) {
            this.addressOperandCache.set(cur, true);
            result = true;
            stack.pop();
            continue;
          }
          if (cur.operator !== "+" && cur.operator !== "-") {
            this.addressOperandCache.set(cur, false);
            result = false;
            stack.pop();
            continue;
          }
          f.phase = 2;
          stack.push({ e: cur.left, phase: 0 });
          continue;
        }
        if (cur.kind === "FunctionCallExpression") {
          result = /^ADR(INST)?$/i.test(cur.functionName);
        } else if (cur.kind === "VariableExpression") {
          result = this.isAddressVariable(cur);
        } else {
          result = false;
        }
        this.addressOperandCache.set(cur, result);
        stack.pop();
        continue;
      }
      if (f.phase === 1) {
        this.addressOperandCache.set(cur, result);
        stack.pop();
        continue;
      }
      if (f.phase === 2) {
        if (result) {
          this.addressOperandCache.set(cur, true);
          stack.pop();
          continue;
        }
        f.phase = 3;
        stack.push({ e: (cur as BinaryExpression).right, phase: 0 });
        continue;
      }
      this.addressOperandCache.set(cur, result);
      stack.pop();
    }
    return result;
  }

  private isAddressVariableCache = new WeakMap<Expression, boolean>();

  /** A POINTER TO or REF_TO variable, member or element itself, also through a type alias. */
  private isAddressVariable(e: VariableExpression): boolean {
    const cached = this.isAddressVariableCache.get(e);
    if (cached !== undefined) return cached;
    const result = this.isAddressVariableUncached(e);
    this.isAddressVariableCache.set(e, result);
    return result;
  }

  private isAddressVariableUncached(e: VariableExpression): boolean {
    const isAddress = (kind: string | undefined): boolean =>
      kind === "pointer_to" || kind === "ref_to";
    if (isAddress(this.refAssignTargetKind(e))) return true;
    const nameUpper = e.name.toUpperCase();
    const hasAccess =
      e.subscripts.length > 0 ||
      e.fieldAccess.length > 0 ||
      e.isDereference ||
      (e.accessChain !== undefined && e.accessChain.length > 0);
    const base = this.currentScopeVarTypeRefs.get(nameUpper);
    const declared =
      base === undefined || !hasAccess
        ? base
        : resolveAccessType(base, e, this.accessLookup);
    let name =
      (declared?.referenceKind ?? "none") === "none"
        ? declared?.name
        : undefined;
    for (let i = 0; name !== undefined && i < 32; i++) {
      const current = name.toUpperCase();
      const def = typeNamed(this.ast, current)?.definition;
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        return false;
      }
      if (isAddress(def.referenceKind)) return true;
      name = def.name;
    }
    return false;
  }

  /** An untyped integer literal (in parentheses or negated) outside DINT. */
  private isPastDintLiteral(expr: Expression): boolean {
    // A folded untyped constant subexpression past DINT (`2147483647 + 1`)
    if (
      untypedIntegerConstant(expr, true, this.untypedConstantCache)
        ?.pastDint === true
    ) {
      return true;
    }
    // An untyped constant shift past DINT in a 64-bit target (markWideConstantShifts), or arithmetic on one
    if (this.holdsWideConstantShift(expr)) return true;
    if (expr.kind === "ParenthesizedExpression") {
      return this.isPastDintLiteral(expr.expression);
    }
    if (expr.kind === "UnaryExpression") {
      return this.isPastDintLiteral(expr.operand);
    }
    if (
      expr.kind !== "LiteralExpression" ||
      expr.literalType !== "INT" ||
      (expr.typePrefix ?? "") !== ""
    ) {
      return false;
    }
    const v = exactIntegerLiteralValue(expr.rawValue);
    return v !== undefined && (v > 2147483647n || v < -2147483648n);
  }

  /**
   * `expr` is, or computes by + - * / MOD from, an untyped constant shift the
   * type checker marked as shifted in 64 bits (markWideConstantShifts).
   */
  private holdsWideConstantShift(expr: Expression): boolean {
    const cached = this.wideShiftCache.get(expr);
    if (cached !== undefined) return cached;
    const value = this.holdsWideConstantShiftUncached(expr);
    this.wideShiftCache.set(expr, value);
    return value;
  }

  private wideShiftCache = new WeakMap<Expression, boolean>();

  private holdsWideConstantShiftUncached(expr: Expression): boolean {
    switch (expr.kind) {
      case "FunctionCallExpression":
        // A constant rotated in an LWORD (markConstantRotate) too
        return (
          expr.constantShiftType !== undefined || expr.rotateWidth === "LWORD"
        );
      case "ParenthesizedExpression":
        return this.holdsWideConstantShift(expr.expression);
      case "UnaryExpression":
        return (
          (expr.operator === "-" || expr.operator === "+") &&
          this.holdsWideConstantShift(expr.operand)
        );
      case "BinaryExpression":
        return (
          ["+", "-", "*", "/", "MOD"].includes(expr.operator) &&
          (this.holdsWideConstantShift(expr.left) ||
            this.holdsWideConstantShift(expr.right))
        );
      default:
        return false;
    }
  }

  /** Runs `emit` with `pou` (and `owner`, for its methods) as the POU a fault site names. */
  protected withFaultPou(
    pou: string,
    owner: string | undefined,
    emit: () => void,
  ): void {
    const savedPou = this.faultPou;
    const savedOwner = this.faultOwner;
    this.faultPou = pou;
    this.faultOwner = owner;
    try {
      emit();
    } finally {
      this.faultPou = savedPou;
      this.faultOwner = savedOwner;
    }
  }

  /** `strucpp::iec_site{"POU", line}` for a fault raised at `node`. */
  protected faultSite(node: { sourceSpan: SourceSpan }): string {
    const pou =
      this.faultPou ??
      this.currentFunctionName ??
      this.currentFBName ??
      this.currentProgramName ??
      "?";
    // `FB.METHOD`: the block's name as declared
    const dot = pou.indexOf(".");
    const head = dot < 0 ? pou : pou.slice(0, dot);
    const declared = this.options.faultSiteNames?.get(head.toUpperCase());
    const shown =
      declared === undefined
        ? pou
        : `${declared}${dot < 0 ? "" : pou.slice(dot)}`;
    return `strucpp::iec_site{"${shown}", ${node.sourceSpan.startLine}}`;
  }

  /**
   * `TIME_TO_STRING(t)` and every other date/time conversion to STRING or
   * WSTRING: the value's canonical IEC literal text. Undefined otherwise.
   */
  private temporalText(
    from: string,
    to: string,
    value: Expression,
  ): string | undefined {
    if (to !== "STRING" && to !== "WSTRING") return undefined;
    const forms: Record<string, [string, string]> = {
      TIME: ["iec_duration_text", "T#"],
      LTIME: ["iec_duration_text", "LTIME#"],
      DATE: ["iec_date_text", "D#"],
      LDATE: ["iec_date_text", "LDATE#"],
      TOD: ["iec_tod_text", "TOD#"],
      TIME_OF_DAY: ["iec_tod_text", "TOD#"],
      LTOD: ["iec_tod_text", "LTOD#"],
      LTIME_OF_DAY: ["iec_tod_text", "LTOD#"],
      DT: ["iec_dt_text", "DT#"],
      DATE_AND_TIME: ["iec_dt_text", "DT#"],
      LDT: ["iec_dt_text", "LDT#"],
      LDATE_AND_TIME: ["iec_dt_text", "LDT#"],
    };
    const form = forms[from];
    if (form === undefined) return undefined;
    // A 32-bit value goes to the text in its long form's unit (ns, days).
    const kind = TEMPORAL_KIND[from];
    const code = this.generateExpression(value);
    const held =
      kind !== undefined && !LONG_TEMPORAL_NAMES.has(from)
        ? `iec_long_value(static_cast<${TEMPORAL_CPP[kind].short}>(${code}))`
        : `static_cast<int64_t>(iec_unwrap(${code}))`;
    const text = `strucpp::${form[0]}(${held}, "${form[1]}")`;
    return to === "WSTRING" ? `STRING_TO_WSTRING(${text})` : text;
  }

  /**
   * `SIZEOF(T)` / `XSIZEOF(T)` whose operand the analyzer marked as naming a
   * type: the size of the type. Undefined for any other operand.
   */
  private sizeofTypeOperand(value: Expression): string | undefined {
    if (value.kind !== "VariableExpression" || value.namesType !== true) {
      return undefined;
    }
    const upper = value.name.toUpperCase();
    const declared = typeNamed(this.ast, upper);
    const classKey =
      declared?.definition.kind === "StructDefinition"
        ? "struct"
        : this.knownFBTypes.has(upper)
          ? "class"
          : undefined;
    // The size of the type itself: no value is built (an ABSTRACT FB has none)
    const itf = this.interfaceTargetName(value.name);
    return sizeOfTypeCpp(
      itf !== undefined
        ? `IEC_ITF<${itf}>`
        : this.mapTypeRefToCpp({ name: value.name }),
      classKey,
    );
  }

  /** `ADR(x)` of the standard function, not a user FUNCTION of that name. */
  private isAdrCall(e: Expression): e is FunctionCallExpression {
    return (
      e.kind === "FunctionCallExpression" &&
      e.functionName.toUpperCase() === "ADR" &&
      e.libraryFunction === undefined &&
      this.ast?.functions.some((f) => f.name.toUpperCase() === "ADR") !== true
    );
  }

  /**
   * A + / - chain holding ADR(x) terms, computed in bytes: the address as an
   * integer (`iec_byte_addr`), every other operand a byte offset. With one
   * address left over, the total is that address's pointer type again; with none
   * (`ADR(a) - ADR(b)`), it is the signed count of bytes. Undefined when the
   * chain holds no ADR, or adds addresses together.
   */
  private adrArithmetic(expr: BinaryExpression): string | undefined {
    // With an ADR, or with two addresses (a difference of POINTER TOs)
    if (!this.holdsAdrTerm(expr) && this.addressTermCount(expr) < 2) {
      return undefined;
    }
    let net = 0;
    let proto: string | undefined;
    let xwordNet = 0;
    interface Frame {
      e: Expression;
      sign: number;
      phase: number;
    }
    const parts: string[] = [];
    const stack: Frame[] = [{ e: expr, sign: 1, phase: 0 }];
    while (stack.length > 0) {
      const f = stack[stack.length - 1]!;
      const e = f.e;
      if (f.phase === 3) {
        stack.pop();
        continue;
      }
      if (f.phase === 1) {
        parts.push(")");
        stack.pop();
        continue;
      }
      if (f.phase === 2) {
        const binary = e as BinaryExpression;
        parts.push(` ${binary.operator} `);
        f.phase = 3;
        stack.push({
          e: binary.right,
          sign: binary.operator === "-" ? -f.sign : f.sign,
          phase: 0,
        });
        continue;
      }
      if (this.isAdrCall(e) || this.isPointerVariable(e)) {
        const generated = this.generateExpression(e);
        const address = this.isAdrCall(e) ? generated : `${generated}.get()`;
        net += f.sign;
        if (f.sign > 0 && proto === undefined) proto = address;
        parts.push(`strucpp::iec_byte_addr(${address})`);
        stack.pop();
      } else if (
        e.kind === "ParenthesizedExpression" &&
        this.addressTermCount(e) > 0
      ) {
        parts.push("(");
        f.phase = 1;
        stack.push({ e: e.expression, sign: f.sign, phase: 0 });
      } else if (
        e.kind === "BinaryExpression" &&
        (e.operator === "+" || e.operator === "-") &&
        this.addressTermCount(e) > 0
      ) {
        f.phase = 2;
        stack.push({ e: e.left, sign: f.sign, phase: 0 });
      } else {
        if (
          e.resolvedType !== undefined &&
          typeNameUtil(e.resolvedType).toUpperCase() === "__XWORD"
        ) {
          xwordNet += f.sign;
        }
        parts.push(`strucpp::iec_byte_offset(${this.generateExpression(e)})`);
        stack.pop();
      }
    }
    const total = parts.join("");
    if (net === 1 && proto !== undefined) {
      // decltype: the address is not evaluated a second time
      return `reinterpret_cast<decltype(${proto})>(${total})`;
    }
    // `xw - ADR(y)`: an __XWORD address balances the ADR terms
    if (net === 0 || net + xwordNet === 0) {
      return `static_cast<std::intptr_t>(${total})`;
    }
    return undefined;
  }

  /** A POINTER TO variable or ARRAY OF POINTER TO element, read whole: an address term (pointerReadTarget, as the type checker). */
  private isPointerVariable(e: Expression): boolean {
    if (e.kind !== "VariableExpression") return false;
    const upper = e.name.toUpperCase();
    const type =
      this.currentScopeVarTypeRefs.get(upper) ?? this.globalVarTypeRef(upper);
    return type !== undefined && pointerReadTarget(type, e) !== undefined;
  }

  /** Memoized address terms and ADR presence of a + / - chain, by expression. */
  private adrTermInfoCache = new WeakMap<
    Expression,
    { count: number; holds: boolean }
  >();

  /** The address terms (ADR(x), POINTER TO variables) of a + / - chain. */
  private addressTermCount(e: Expression): number {
    return this.adrTermInfo(e).count;
  }

  /** An ADR(x) term of a + / - chain, through parentheses. */
  private holdsAdrTerm(e: Expression): boolean {
    return this.adrTermInfo(e).holds;
  }

  private adrTermInfo(e: Expression): { count: number; holds: boolean } {
    const cached = this.adrTermInfoCache.get(e);
    if (cached !== undefined) return cached;
    interface Frame {
      e: Expression;
      phase: number;
      count?: number;
      holds?: boolean;
    }
    const stack: Frame[] = [{ e, phase: 0 }];
    let result = { count: 0, holds: false };
    const finish = (v: { count: number; holds: boolean }): void => {
      stack.pop();
      result = v;
    };
    while (stack.length > 0) {
      const f = stack[stack.length - 1]!;
      const cur = f.e;
      const hit = this.adrTermInfoCache.get(cur);
      if (hit !== undefined) {
        stack.pop();
        result = hit;
        if (stack.length === 0) return result;
        continue;
      }
      if (f.phase === 0) {
        if (this.isAdrCall(cur) || this.isPointerVariable(cur)) {
          const v = { count: 1, holds: this.isAdrCall(cur) };
          this.adrTermInfoCache.set(cur, v);
          finish(v);
          continue;
        }
        if (cur.kind === "ParenthesizedExpression") {
          f.phase = 1;
          stack.push({ e: cur.expression, phase: 0 });
          continue;
        }
        if (
          cur.kind === "BinaryExpression" &&
          (cur.operator === "+" || cur.operator === "-")
        ) {
          f.phase = 2;
          stack.push({ e: cur.left, phase: 0 });
          continue;
        }
        const v = { count: 0, holds: false };
        this.adrTermInfoCache.set(cur, v);
        finish(v);
        continue;
      }
      if (f.phase === 1) {
        this.adrTermInfoCache.set(cur, result);
        finish(result);
        continue;
      }
      if (f.phase === 2) {
        f.count = result.count;
        f.holds = result.holds;
        f.phase = 3;
        stack.push({ e: (cur as BinaryExpression).right, phase: 0 });
        continue;
      }
      const v = {
        count: (f.count ?? 0) + result.count,
        holds: (f.holds ?? false) || result.holds,
      };
      this.adrTermInfoCache.set(cur, v);
      finish(v);
    }
    return result;
  }

  protected mapTypeRefToCpp(typeRef: TypeShape): string {
    const cpp = this.mapTypeRefToCppUnqualified(typeRef);
    if (this.hiddenTypeNames.size === 0) return cpp;
    // A name an inherited member hides in the class scope: namespace-qualified
    return cpp.replace(
      /(^|[^\w:])([A-Za-z_]\w*)/g,
      (whole: string, before: string, name: string) =>
        this.hiddenTypeNames.has(name.toUpperCase())
          ? `${before}${before === "<" ? " " : ""}::strucpp::${name}`
          : whole,
    );
  }

  /** Upper-cased names that hide a type of the name where C++ is being generated. */
  private hiddenTypeNames: Set<string> = new Set();

  private mapTypeRefToCppUnqualified(typeRef: TypeShape): string {
    let baseType: string;

    // Handle inline array types with dimension info
    // Array1D stores T directly — use IECVar-wrapped types for elementary elements
    // and bare names for composites (whose fields already contain IECVar leaves)
    if (typeRef.arrayDimensions && typeRef.elementTypeName) {
      const elementLength = typeRef.elementMaxLength;
      const elemCpp = typeRef.elementReferenceChain
        ? // ARRAY OF POINTER TO / REF_TO: each element is the wrapper a variable gets.
          wrapReferenceChain(
            typeRef.elementReferenceChain,
            elementLength !== undefined
              ? this.typeCodeGen.mapTypeRefToCpp({
                  name: typeRef.elementTypeName,
                  maxLength: elementLength,
                })
              : this.rawReferencedType(typeRef.elementTypeName),
            this.heldAsSubrange(typeRef.elementTypeName),
          )
        : elementLength !== undefined
          ? this.typeCodeGen.mapStructFieldTypeToCpp(
              typeRef.elementTypeName,
              elementLength,
            )
          : this.isInterfaceType(typeRef.elementTypeName)
            ? // An INTERFACE element holds a nullable reference, as a variable does.
              `IEC_ITF<${typeRef.elementTypeName}>`
            : // An enumeration element is the variable a scalar gets (IEC_E), as in a
              // STRUCT field or named ARRAY type, so REF/ADR of it see one type.
              this.mapVarTypeToCpp(typeRef.elementTypeName);
      baseType = formatArrayType(elemCpp, typeRef.arrayDimensions);
    } else if (
      typeRef.elementReferenceChain &&
      VLA_TYPE_NAME.test(typeRef.name)
    ) {
      // ARRAY[*] OF POINTER TO / REF_TO: a view over the same wrappers.
      const [, ndims, elem] = VLA_TYPE_NAME.exec(typeRef.name)!;
      const elemCpp = wrapReferenceChain(
        typeRef.elementReferenceChain,
        this.rawReferencedType(elem!),
        this.heldAsSubrange(elem!),
      );
      baseType = `ArrayView${ndims}D<${elemCpp}>`;
    } else if (
      typeRef.elementMaxLength !== undefined &&
      VLA_TYPE_NAME.test(typeRef.name)
    ) {
      // ARRAY[*] OF STRING(n): a view over elements of that length.
      const [, ndims, elem] = VLA_TYPE_NAME.exec(typeRef.name)!;
      const elemCpp = this.typeCodeGen.mapStructFieldTypeToCpp(
        elem!,
        typeRef.elementMaxLength,
      );
      baseType = `ArrayView${ndims}D<${elemCpp}>`;
    } else {
      baseType = this.mapVarTypeToCpp(
        typeRef.name,
        typeof typeRef.maxLength === "number" ? typeRef.maxLength : undefined,
      );
    }

    if (
      typeRef.referenceKind === "pointer_to" ||
      typeRef.referenceKind === "ref_to" ||
      typeRef.referenceKind === "reference_to"
    ) {
      // Pointer (IEC_Ptr<T>) and reference (IEC_REF_TO<T> / IEC_REFERENCE_TO<T>)
      // wrappers all take the raw element type (not IECVar-wrapped); they wrap
      // an IECVar<T> internally.
      // Array pointer/reference: baseType is already raw (Array1D<...>)
      const elemType =
        typeRef.arrayDimensions && typeRef.elementTypeName
          ? baseType
          : typeRef.maxLength !== undefined
            ? this.typeCodeGen.mapTypeRefToCpp(typeRef)
            : this.rawReferencedType(typeRef.name);
      // Nested levels (`POINTER TO REF_TO INT`) wrap innermost first; a
      // subrange variable is held raw, so a REFERENCE TO binds it via IEC_RAW.
      return wrapReferenceChain(
        typeRef.referenceChain ?? [typeRef.referenceKind],
        elemType,
        !typeRef.arrayDimensions && this.heldAsSubrange(typeRef.name),
      );
    }
    // An interface-typed variable holds a nullable reference to the instance.
    if (!typeRef.arrayDimensions && this.isInterfaceType(typeRef.name)) {
      const target = this.interfaceTargetName(typeRef.name);
      return `IEC_ITF<${target ?? baseType}>`;
    }
    // For STRING(CONSTANT_NAME), emit template with the constant name
    if (typeof typeRef.maxLength === "string") {
      const upper = typeRef.name.toUpperCase();
      if (upper === "STRING") {
        return `IECStringVar<${typeRef.maxLength}>`;
      }
      if (upper === "WSTRING") {
        return `IECWStringVar<${typeRef.maxLength}>`;
      }
    }
    return baseType;
  }

  /**
   * Set the project model for enhanced code generation.
   */
  setProjectModel(model: ProjectModel): void {
    this.projectModel = model;
  }

  /**
   * Register FB type names from libraries so codegen can distinguish
   * FB invocations from regular function calls. Private — use registerLibraryArchives().
   */
  private registerLibraryFBTypes(
    library: string,
    fbs: Array<{
      name: string;
      inputNames: string[];
      inoutNames: string[];
      inoutByReference: boolean;
      fields: Array<LibraryField>;
    }>,
  ): void {
    for (const fb of fbs) {
      const fbUpper = fb.name.toUpperCase();
      const key = `${library.toUpperCase()}:${fbUpper}`;
      const inputNames = fb.inputNames.map((n) => n.toUpperCase());
      const inoutNames = fb.inoutNames.map((n) => n.toUpperCase());
      const first = !this.knownFBTypes.has(fbUpper);
      this.knownFBTypes.add(fbUpper);
      // A bare name is the first loaded library's block, as in the symbols.
      if (inoutNames.length > 0 && !fb.inoutByReference) {
        if (first) this.legacyInOutFBs.add(fbUpper);
        this.libraryLegacyInOutsByLibrary.add(key);
      }
      if (inputNames.length > 0) {
        if (!this.fbInputParams.has(fbUpper)) {
          this.fbInputParams.set(fbUpper, inputNames);
        }
        this.libraryFbInputsByLibrary.set(key, inputNames);
      }
      if (inoutNames.length > 0) {
        if (!this.fbInoutParams.has(fbUpper)) {
          this.fbInoutParams.set(fbUpper, new Set(inoutNames));
        }
        this.libraryFbInoutsByLibrary.set(key, new Set(inoutNames));
        this.libraryFbInoutsOrderByLibrary.set(key, inoutNames);
      }
      for (const f of fb.fields) {
        const field = f.name.toUpperCase();
        const fieldKey = `${fbUpper}.${field}`;
        const ref: LibraryFieldShape = {};
        if (f.arrayDimensions) ref.arrayDimensions = f.arrayDimensions;
        if (f.elementTypeName) ref.elementTypeName = f.elementTypeName;
        if (f.elementReferenceChain)
          ref.elementReferenceChain = f.elementReferenceChain;
        if (f.referenceKind) ref.referenceKind = f.referenceKind;
        if (f.referenceChain) ref.referenceChain = f.referenceChain;
        this.libraryFbFieldTypesByLibrary.set(`${key}.${field}`, f.type);
        if (
          f.arrayDimensions ||
          f.elementTypeName ||
          f.referenceKind ||
          f.referenceChain
        ) {
          this.libraryFbFieldRefsByLibrary.set(`${key}.${field}`, ref);
        }
        if (!this.libraryFBFieldTypes.has(fieldKey)) {
          this.libraryFBFieldTypes.set(fieldKey, f.type);
          if (
            f.arrayDimensions ||
            f.elementTypeName ||
            f.referenceKind ||
            f.referenceChain
          ) {
            this.libraryFBFieldTypeRefs.set(fieldKey, ref);
          }
        }
      }
    }
  }

  /**
   * Register type info from library manifests (enum types for :: emission,
   * struct types for known-type detection). Private — use registerLibraryArchives().
   */
  private registerLibraryTypes(
    types: Array<{
      name: string;
      kind: string;
      qualifiedOnly?: boolean;
      fields?: Array<{
        name: string;
        type: string;
        cppName?: string;
        arrayDimensions?: Array<{ start: number; end: number }>;
        elementTypeName?: string;
        elementReferenceChain?: ReferenceKind[];
        referenceKind?: ReferenceKind;
        referenceChain?: ReferenceKind[];
      }>;
      members?: Array<{ name: string }>;
      baseType?: string;
      cppName?: string;
      subrangeLow?: string;
      arrayDimensions?: unknown;
      elementTypeName?: string;
      elementReferenceChain?: ReferenceKind[];
      elementMaxLength?: number | string;
      referenceKind?: ReferenceKind;
    }>,
    chunks: readonly LibraryChunk[] = [],
  ): void {
    const typeHeaders = new Map(
      chunks
        .filter((c) => c.kind === "type")
        .map((c) => [c.name.toUpperCase(), c.header]),
    );
    for (const t of types) {
      const nameUpper = t.name.toUpperCase();
      if (typeof t.subrangeLow === "string") {
        this.librarySubrangeLows.set(nameUpper, t.subrangeLow);
      }
      // A subrange's header declares its `_MIN` / `_MAX`, with or without a `subrangeLow`
      const header =
        t.kind === "alias" && t.baseType !== undefined
          ? typeHeaders.get((t.cppName ?? t.name).toUpperCase())
          : undefined;
      const bounds = headerSubrangeBounds(header, t.cppName ?? t.name);
      if (typeof t.subrangeLow === "string" || bounds !== undefined) {
        this.librarySubrangeNames.set(nameUpper, t.name);
      }
      // No `subrangeLow` (an older archive): the low bound its header's `_MIN` writes
      const headerLow =
        typeof t.subrangeLow === "string"
          ? undefined
          : headerSubrangeLow(header, t.cppName ?? t.name);
      if (headerLow !== undefined) {
        this.librarySubrangeHeaderLows.set(nameUpper, headerLow.toString());
      }
      if (
        t.kind === "alias" &&
        t.arrayDimensions !== undefined &&
        t.elementTypeName !== undefined &&
        (t.referenceKind === undefined || t.referenceKind === "none")
      ) {
        const elementChain = t.elementReferenceChain ?? [];
        this.libraryArrayElements.set(nameUpper, {
          name: t.elementTypeName,
          referenceKind: elementChain[0] ?? "none",
          ...(elementChain.length > 1 ? { referenceChain: elementChain } : {}),
          ...(t.elementMaxLength !== undefined
            ? { maxLength: t.elementMaxLength }
            : {}),
        });
      }
      if (bounds?.low !== undefined && bounds.high !== undefined) {
        this.librarySubrangeBounds.set(nameUpper, {
          low: bounds.low,
          high: bounds.high,
        });
      }
      const hasFields = t.kind === "struct" || t.kind === "union";
      if (hasFields && t.fields !== undefined) {
        this.libraryStructFields.set(
          nameUpper,
          t.fields.map((f) => ({ name: f.name, type: f.type })),
        );
      }
      for (const f of hasFields ? (t.fields ?? []) : []) {
        this.libraryStructFieldTypes.set(
          `${nameUpper}.${f.name.toUpperCase()}`,
          f.type,
        );
        // An ARRAY field with its shape, so a store into its element resolves
        this.libraryStructFieldShapes.set(
          `${nameUpper}.${f.name.toUpperCase()}`,
          {
            name: f.type,
            referenceKind: f.referenceKind ?? "none",
            ...(f.referenceChain !== undefined
              ? { referenceChain: f.referenceChain }
              : {}),
            ...(f.arrayDimensions !== undefined
              ? { arrayDimensions: f.arrayDimensions }
              : {}),
            ...(f.elementTypeName !== undefined
              ? { elementTypeName: f.elementTypeName }
              : {}),
            ...(f.elementReferenceChain !== undefined
              ? { elementReferenceChain: f.elementReferenceChain }
              : {}),
          },
        );
      }
      // A field its STRUCT renamed (a member named like a type): its C++ name
      for (const f of t.fields ?? []) {
        if (f.cppName !== undefined) {
          this.libraryFieldCppNames.set(
            `${nameUpper}.${f.name.toUpperCase()}`,
            f.cppName,
          );
        }
      }
      if (t.kind === "alias" && typeof t.baseType === "string") {
        this.libraryAliasBases.set(nameUpper, t.baseType.toUpperCase());
      }
      if (t.kind === "enum") {
        this.libraryEnumTypeNames.add(nameUpper);
        // Older archives record no members; knowing the type IS an enum is
        // enough for :: emission in generateVariableExpression
        const members = Array.isArray(t.members)
          ? t.members.map((m) => m.name)
          : [];
        if (!this.enumTypeMembers.has(nameUpper)) {
          this.enumTypeMembers.set(
            nameUpper,
            new Set(members.map((m) => m.toUpperCase())),
          );
          if (members.length > 0 && t.qualifiedOnly !== true) {
            this.libraryEnums.push({ name: t.name, members });
          }
        }
      }
      this.knownStructTypes.add(nameUpper);
      this.libraryTypeNames.add(nameUpper);
    }
  }

  /**
   * Register all type and FB metadata from library archives.
   * Single entry point used by both compile() and generateTestMain().
   */
  registerLibraryArchives(archives: StlibArchive[]): void {
    this.methodArchives = [...this.methodArchives, ...archives];
    for (const archive of archives) {
      for (const g of archive.manifest.globals ?? []) {
        const names = [g.name];
        if (g.cppName !== undefined && g.cppName !== g.name) {
          names.push(g.cppName);
        }
        for (const name of names) {
          const upper = name.toUpperCase();
          this.libraryGlobalNames.add(upper);
          // The first library's, as the name resolves
          if (this.libraryGlobalTypes.has(upper)) continue;
          this.libraryGlobalTypes.set(upper, {
            name: g.type,
            referenceKind: g.referenceKind ?? "none",
            ...(g.referenceChain !== undefined
              ? { referenceChain: g.referenceChain }
              : {}),
            ...(g.arrayDimensions !== undefined &&
            g.elementTypeName !== undefined
              ? {
                  arrayDimensions: g.arrayDimensions,
                  elementTypeName: g.elementTypeName,
                  ...(g.elementReferenceChain !== undefined
                    ? { elementReferenceChain: g.elementReferenceChain }
                    : {}),
                }
              : {}),
          });
        }
      }
    }
    this.methodRenaming = undefined;
    this.collectEarlyCapableLibraryTypes(archives);
    for (const archive of archives) {
      const stringDefault = archive.manifest.stringDefaultLength;
      for (const fn of archive.manifest.functions) {
        if (stringDefault !== undefined) {
          this.libraryFunctionStringDefaults.set(fn, stringDefault);
        }
        const upper = fn.name.toUpperCase();
        if (!this.libraryFunctions.has(upper)) {
          this.libraryFunctions.set(upper, fn);
        }
        this.libraryFunctionsByLibrary.set(
          `${archive.manifest.name.toUpperCase()}:${upper}`,
          fn,
        );
      }
      const typeHeaders = new Map(
        (archive.chunks ?? [])
          .filter((c) => c.kind === "type")
          .map((c) => [c.name.toUpperCase(), c.header]),
      );
      for (const t of archive.manifest.types ?? []) {
        const upper = t.name.toUpperCase();
        const cppName = t.cppName ?? t.name;
        const header =
          typeHeaders.get(cppName.toUpperCase()) ?? typeHeaders.get(upper);
        const entry = {
          library: archive.manifest.name.toUpperCase(),
          cppName,
          hasUnionHelpers:
            header?.includes(`struct ${cppName}_uref {`) === true &&
            !header.includes(UNION_HELPER_GUARD),
          definition: buildLibraryTypeDefinition(t, stringDefault),
        };
        for (const key of [
          `${entry.library}:${upper}`,
          cppName.toUpperCase(),
          upper,
        ]) {
          if (!this.libraryStructEntries.has(key)) {
            this.libraryStructEntries.set(key, entry);
          }
        }
        if (!this.libraryTypeDefinitions.has(upper)) {
          this.libraryTypeDefinitions.set(
            upper,
            buildLibraryTypeDefinition(t, stringDefault),
          );
        }
      }
      for (const fb of archive.manifest.functionBlocks) {
        // An archive that lists locals, methods and properties lists every member
        if (
          Array.isArray(fb.locals) &&
          Array.isArray(fb.methods) &&
          Array.isArray(fb.properties) &&
          !this.libraryFBMembers.has(fb.name.toUpperCase())
        ) {
          this.libraryFBMembers.set(
            fb.name.toUpperCase(),
            new Set(
              [
                ...fb.inputs,
                ...fb.outputs,
                ...fb.inouts,
                ...fb.locals,
                ...(fb.temps ?? []),
                ...fb.methods,
                ...fb.properties,
              ].map((m) => m.name.toUpperCase()),
            ),
          );
        }
        for (const v of fb.locals ?? []) {
          const local = `${fb.name.toUpperCase()}.${v.name.toUpperCase()}`;
          if (!this.libraryFBLocalTypes.has(local)) {
            this.libraryFBLocalTypes.set(local, v.type);
          }
        }
        // Its own members by upper-cased name, with the C++ name its archive records
        if (!this.libraryMemberCppNames.has(fb.name.toUpperCase())) {
          this.libraryMemberCppNames.set(
            fb.name.toUpperCase(),
            new Map(
              [
                ...fb.inputs,
                ...fb.outputs,
                ...fb.inouts,
                ...(fb.locals ?? []),
              ].map((v) => [v.name.toUpperCase(), v.cppName] as const),
            ),
          );
        }
        for (const m of fb.methods ?? []) {
          const effect = `${fb.name.toUpperCase()}.${m.name.toUpperCase()}`;
          if (
            m.effects !== undefined &&
            !this.libraryMethodEffects.has(effect)
          ) {
            this.libraryMethodEffects.set(effect, m.effects);
          }
        }
        const methods = libraryMethodDeclarations(fb, stringDefault);
        if (
          methods !== undefined &&
          methods.length > 0 &&
          !this.libraryMethods.has(fb.name.toUpperCase())
        ) {
          this.libraryMethods.set(fb.name.toUpperCase(), methods);
        }
        if (!this.libraryFbInitBlocks.has(fb.name.toUpperCase())) {
          this.libraryFbInitBlocks.set(
            fb.name.toUpperCase(),
            libraryFbInitBlock(
              fb.name,
              fb.extends,
              fb.fbInit === true
                ? upperCasedInputs(
                    methods?.find((m) => m.name.toUpperCase() === FB_INIT),
                  )
                : undefined,
              fb.fbInitMembers === true,
            ),
          );
        }
        // Properties read and written through `get_X()` / `set_X(v)`.
        for (const prop of fb.properties ?? []) {
          const property = `${fb.name.toUpperCase()}.${prop.name.toUpperCase()}`;
          if (!this.propertyNameMap.has(property)) {
            this.propertyNameMap.set(property, prop.name);
          }
        }
        if (
          fb.extends !== undefined &&
          !this.libraryFBExtends.has(fb.name.toUpperCase())
        ) {
          this.libraryFBExtends.set(
            fb.name.toUpperCase(),
            fb.extends.toUpperCase(),
          );
        }
        if (
          fb.implements !== undefined &&
          !this.libraryFBImplements.has(fb.name.toUpperCase())
        ) {
          this.libraryFBImplements.set(
            fb.name.toUpperCase(),
            fb.implements.map((i) => i.toUpperCase()),
          );
        }
      }
      this.registerLibraryFBTypes(
        archive.manifest.name,
        archive.manifest.functionBlocks.map((fb) => {
          const mapVar = (v: LibraryField): LibraryField => {
            const entry: LibraryField = { name: v.name, type: v.type };
            if (v.arrayDimensions) entry.arrayDimensions = v.arrayDimensions;
            if (v.elementTypeName) entry.elementTypeName = v.elementTypeName;
            if (v.elementReferenceChain)
              entry.elementReferenceChain = v.elementReferenceChain;
            if (v.referenceKind) entry.referenceKind = v.referenceKind;
            if (v.referenceChain) entry.referenceChain = v.referenceChain;
            return entry;
          };
          return {
            name: fb.name,
            inputNames: fb.inputs.map((i) => i.name),
            inoutNames: fb.inouts.map((i) => i.name),
            inoutByReference: fb.inoutByReference === true,
            fields: [
              ...fb.inputs.map(mapVar),
              ...fb.outputs.map(mapVar),
              ...fb.inouts.map(mapVar),
              // A derived block reads a base's VAR too (`rp.P` of a REFERENCE TO)
              ...(fb.locals ?? []).map(mapVar),
            ],
          };
        }),
      );
      if (archive.manifest.types) {
        this.registerLibraryTypes(archive.manifest.types, archive.chunks);
      }
    }
    this.inheritLibraryInOuts();
    this.aliasLibraryEnums();
  }

  /** A library alias of a library enumeration is an enumeration of its members. */
  private aliasLibraryEnums(): void {
    for (const alias of this.libraryAliasBases.keys()) {
      let current: string | undefined = alias;
      for (let depth = 0; current !== undefined && depth < 32; depth++) {
        if (this.libraryEnumTypeNames.has(current) && current !== alias) {
          this.libraryEnumTypeNames.add(alias);
          this.enumTypeMembers.set(
            alias,
            new Set(this.enumTypeMembers.get(current) ?? []),
          );
          break;
        }
        current = this.libraryAliasBases.get(current);
      }
    }
  }

  /**
   * A library block's in/outs include those it inherits from its library
   * bases (the manifest lists a block's own), with their member types.
   */
  private inheritLibraryInOuts(): void {
    for (const fb of [...this.libraryFBExtends.keys()]) {
      const symbol =
        this._symbolTables !== undefined
          ? this._symbolTables.lookupFunctionBlock(fb)
          : undefined;
      if (symbol !== undefined && symbol.libraryName !== undefined) {
        this.inheritLibraryBaseMembers(fb, symbol);
      } else {
        this.inheritLibraryInOutsFlat(fb);
      }
    }
  }

  /**
   * A library block's in/outs and inputs include those of its bases, each
   * base resolved in the library its archive records.
   */
  private inheritLibraryBaseMembers(
    fb: string,
    symbol: FunctionBlockSymbol,
  ): void {
    const symbolTables = this._symbolTables;
    if (symbolTables === undefined) return;
    const inouts = new Set(this.fbInoutParams.get(fb) ?? []);
    const inputs = [...(this.fbInputParams.get(fb) ?? [])];
    const chain = symbolTables.libraryFunctionBlockChain(symbol);
    // Positional order as the checker's libraryFbInputs takes it: bases
    // farthest first, each block's inputs then its in-outs, then the block's.
    const positional: string[] = [];
    for (const base of [...chain].reverse()) {
      if (base.libraryName === undefined) continue;
      const key = `${base.libraryName.toUpperCase()}:${(
        base.cppName ?? base.name
      ).toUpperCase()}`;
      positional.push(
        ...(this.libraryFbInputsByLibrary.get(key) ?? []),
        ...(this.libraryFbInoutsOrderByLibrary.get(key) ?? []),
      );
    }
    if (positional.length > 0) {
      this.libraryFbPositional.set(fb.toUpperCase(), positional);
      if (symbol.cppName !== undefined) {
        this.libraryFbPositional.set(symbol.cppName.toUpperCase(), positional);
      }
    }
    for (const base of chain.slice(1)) {
      if (base.libraryName === undefined) break;
      const emittedName = base.cppName ?? base.name;
      const key = `${base.libraryName.toUpperCase()}:${emittedName.toUpperCase()}`;
      for (const name of this.libraryFbInoutsByLibrary.get(key) ?? []) {
        if (inouts.has(name)) continue;
        inouts.add(name);
        if (this.libraryLegacyInOutsByLibrary.has(key)) {
          this.legacyInOutFBs.add(fb);
        }
        const type = this.libraryFbFieldTypesByLibrary.get(`${key}.${name}`);
        if (type !== undefined) {
          this.libraryFBFieldTypes.set(`${fb}.${name}`, type);
        }
        const shape = this.libraryFbFieldRefsByLibrary.get(`${key}.${name}`);
        if (shape !== undefined) {
          this.libraryFBFieldTypeRefs.set(`${fb}.${name}`, shape);
        }
      }
      for (const name of this.libraryFbInputsByLibrary.get(key) ?? []) {
        if (!inputs.includes(name)) inputs.push(name);
      }
    }
    if (inouts.size > 0) this.fbInoutParams.set(fb, inouts);
    if (inputs.length > 0) this.fbInputParams.set(fb, inputs);
  }

  /** The same for an archive without symbol tables: the flat, name-keyed lists. */
  private inheritLibraryInOutsFlat(fb: string): void {
    const base = this.libraryFBExtends.get(fb);
    const seen = new Set<string>([fb]);
    let current: string | undefined = base;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      for (const name of this.fbInoutParams.get(current) ?? []) {
        const own = this.fbInoutParams.get(fb) ?? new Set<string>();
        if (own.has(name)) continue;
        own.add(name);
        this.fbInoutParams.set(fb, own);
        if (this.legacyInOutFBs.has(current)) this.legacyInOutFBs.add(fb);
        const type = this.libraryFBFieldTypes.get(`${current}.${name}`);
        if (type !== undefined) {
          this.libraryFBFieldTypes.set(`${fb}.${name}`, type);
        }
        const shape = this.libraryFBFieldTypeRefs.get(`${current}.${name}`);
        if (shape !== undefined) {
          this.libraryFBFieldTypeRefs.set(`${fb}.${name}`, shape);
        }
      }
      current = this.libraryFBExtends.get(current);
    }
  }

  /**
   * Hand the codegen a library archive and the set of chunk names
   * the consumer determined to be reachable from the user's AST.
   * Only those chunks are emitted into the final header/cpp.
   *
   * Single per-call entry point: nothing else mutates
   * `libraryEmissions`. The caller (index.ts) computes the reachable
   * set via function-level tree-shake before invoking this method.
   */
  addLibraryChunks(archive: StlibArchive, reachable: Set<string>): void {
    this.libraryEmissions.push({ archive, reachable });
  }

  /**
   * Emit a chunk-boundary marker in the active header stream. No-op
   * when `emitChunkMarkers` is off. See `CodeGenOptions.emitChunkMarkers`
   * — the markers exist so the library compiler can slice emitted code
   * into per-symbol chunks for function-level tree-shaking.
   */
  protected emitHeaderChunkMarker(
    boundary: "begin" | "end",
    kind: "function" | "functionBlock" | "type" | "inlineGlobal",
    name: string,
  ): void {
    if (!this.options.emitChunkMarkers) return;
    this.emitHeader(`//@chunk:${boundary}:${kind}:${name}`);
  }

  /** Emit a chunk-boundary marker in the active cpp stream. */
  protected emitCppChunkMarker(
    boundary: "begin" | "end",
    kind: "function" | "functionBlock" | "type" | "inlineGlobal",
    name: string,
  ): void {
    if (!this.options.emitChunkMarkers) return;
    this.emit(`//@chunk:${boundary}:${kind}:${name}`);
  }

  /**
   * Switch the active emit bucket. Creates a new bucket if the file
   * name hasn't been seen before; otherwise resumes appending to the
   * existing one. Caller is responsible for emitting the per-TU
   * preamble (license, #include, namespace open) on the first switch
   * to a file via `startTranslationUnit`.
   *
   * `currentLine` keeps its global value across switches — lineMap
   * entries reference positions in the legacy concatenated `cppCode`,
   * which is what the REPL line-mapping display and gdb debug info
   * (via #line directives) consume. Splitting only affects which
   * physical .cpp file a line lands in; the logical numbering for
   * the source-map is end-to-end across all files.
   */
  private setOutputFile(name: string): void {
    let bucket = this.outputFiles.get(name);
    if (!bucket) {
      bucket = [];
      this.outputFiles.set(name, bucket);
    }
    this.output = bucket;
  }

  /**
   * Begin a new translation unit. Emits the standard preamble (banner,
   * #include for the shared header, opening namespace) into the file's
   * bucket. Pair with `endTranslationUnit` after emitting POU bodies.
   */
  private startTranslationUnit(name: string): void {
    this.setOutputFile(name);
    const ns = this.projectModel
      ? getProjectNamespace(this.projectModel)
      : "strucpp";
    this.emit(
      "// Generated by STruC++ - IEC 61131-3 Structured Text to C++ Compiler",
    );
    this.emit("// Do not edit this file manually.");
    this.emit("");
    this.emit(`#include "${this.options.headerFileName}"`);
    for (const extra of this.options.pouIncludes) {
      this.emit(`#include "${extra}"`);
    }
    this.emit("");
    this.emit(`namespace ${ns} {`);
    this.emit("");
  }

  /**
   * Close the namespace on the currently-active translation unit.
   * Mirrors `startTranslationUnit`.
   */
  private endTranslationUnit(): void {
    const ns = this.projectModel
      ? getProjectNamespace(this.projectModel)
      : "strucpp";
    this.emit(`}  // namespace ${ns}`);
  }

  /**
   * Build a deterministic .cpp file name for a POU. Names already
   * conform to C identifier rules (the parser enforces it), so we
   * just lowercase + prefix; per-POU uniqueness is the caller's
   * concern (multiple POUs with the same name would already be a
   * semantic error caught earlier).
   */
  private pouFileName(pouName: string): string {
    return `pou_${pouName}.cpp`;
  }

  /**
   * Generate C++ code from a compilation unit.
   */
  generate(ast: CompilationUnit): CodeGenResult {
    this.outputFiles = new Map();
    this.output = [];
    this.headerOutput = [];
    this.lineMap = new Map();
    this.headerLineMap = new Map();
    this.currentLine = 1;
    this.currentHeaderLine = 1;
    this.cppStLineActive = false;
    this.headerStLineActive = false;
    this.locatedVars = [];
    this.codegenWarnings = [];
    this.codegenErrors = [];
    this.fbInitGlobals = new Set();
    this.libraryGlobalFbInitLines = new Map();
    this.emittedLibraryGlobalsFbInitLibraries = [];
    this.tempVarCounter = 0;
    this.ast = ast; // Store AST for looking up program bodies
    this.sharedReferences =
      this.options.emitChunkMarkers === true
        ? {
            all: true,
            paths: new Map(),
            parents: new Map(),
            locals: new Map(),
            externals: new Map(),
            selfScopes: new Map(),
          }
        : analyzeSharedReferences(ast, this.sharedReferenceLibraryInfo());
    this.calleeGlobalsCache = new Map();
    this.methodRenaming = undefined;
    this.fbInitPlan =
      this.options.fbInit === true ? this.newFbInitPlan(ast) : undefined;
    this.fbInitCheckPlan = undefined;
    this.reachedPrograms = programsReachedByName(ast);

    // Build set of known FB types from AST (library FB types already registered
    // via registerLibraryFBTypes() before generate() is called)
    for (const fb of ast.functionBlocks) {
      this.knownFBTypes.add(fb.name.toUpperCase());
      // Build ordered input parameter names for positional argument resolution
      const inputNames: string[] = [];
      const inoutNames: string[] = [];
      for (const block of fb.varBlocks) {
        if (block.blockType === "VAR_INPUT") {
          for (const decl of block.declarations) {
            for (const name of decl.names) {
              inputNames.push(name.toUpperCase());
            }
          }
        } else if (block.blockType === "VAR_IN_OUT") {
          for (const decl of block.declarations) {
            for (const name of decl.names) {
              inoutNames.push(name.toUpperCase());
            }
          }
        }
      }
      if (inputNames.length > 0) {
        this.fbInputParams.set(fb.name.toUpperCase(), inputNames);
      }
      if (inoutNames.length > 0) {
        this.fbInoutParams.set(fb.name.toUpperCase(), new Set(inoutNames));
      }
    }

    // Build set of known interface types, method name map, and per-interface method sets
    for (const iface of ast.interfaces) {
      this.knownInterfaceTypes.add(iface.name.toUpperCase());
      const ifaceMethods = new Set<string>();
      for (const method of iface.methods) {
        this.methodNameMap.set(
          `${iface.name.toUpperCase()}.${method.name.toUpperCase()}`,
          method.name,
        );
        ifaceMethods.add(method.name.toUpperCase());
      }
      this.interfaceMethodsByInterface.set(
        iface.name.toUpperCase(),
        ifaceMethods,
      );
    }
    // Interface properties, own and inherited, resolve on the interface type
    for (const iface of ast.interfaces) {
      for (const prop of this.interfacePropertiesOf(iface.name, ast)) {
        this.propertyNameMap.set(
          `${iface.name.toUpperCase()}.${prop.name.toUpperCase()}`,
          prop.name,
        );
      }
    }

    this.sharedInterfaceBases = this.findSharedInterfaceBases(ast);

    // Build method name map, property name map, and interface method names for FBs
    for (const fb of ast.functionBlocks) {
      for (const method of fb.methods) {
        this.methodNameMap.set(
          `${fb.name.toUpperCase()}.${method.name.toUpperCase()}`,
          method.name,
        );
      }
      for (const prop of fb.properties) {
        this.propertyNameMap.set(
          `${fb.name.toUpperCase()}.${prop.name.toUpperCase()}`,
          prop.name,
        );
      }
      // Precompute member function names for each FB (for field access mangling)
      const ifaceMethods = this.memberFunctionNamesOf(fb.name);
      if (ifaceMethods.size > 0) {
        this.fbInterfaceMethodNames.set(fb.name.toUpperCase(), ifaceMethods);
      }
    }

    // Program methods (feature program_methods) resolve like an FB's
    for (const prog of ast.programs) {
      for (const method of prog.methods) {
        this.methodNameMap.set(
          `${prog.name.toUpperCase()}.${method.name.toUpperCase()}`,
          method.name,
        );
      }
    }

    this.enumInitialNames = enumeratorInitialNames(ast);
    // Build set of known struct/UDT types and enum member maps
    const enumDescriptors: Array<{ name: string; members: string[] }> = [];
    for (const td of ast.types) {
      this.knownStructTypes.add(td.name.toUpperCase());
      if (td.definition.kind === "EnumDefinition") {
        const memberNames = td.definition.members.map((m) => m.name);
        const members = new Set(memberNames.map((m) => m.toUpperCase()));
        this.enumTypeMembers.set(td.name.toUpperCase(), members);
        if (td.inline?.owner === undefined && td.qualifiedOnly !== true) {
          enumDescriptors.push({ name: td.name, members: memberNames });
        }
      } else {
        // An alias of an enumeration is an enumeration type of the same members.
        const base = enumBehindAlias(ast.types, td);
        if (base?.definition.kind === "EnumDefinition") {
          this.enumTypeMembers.set(
            td.name.toUpperCase(),
            new Set(base.definition.members.map((m) => m.name.toUpperCase())),
          );
        }
      }
    }
    // A library's enumerations, unless this compile declares the name; their
    // values only where no name of the sources is one
    const ownTypes = new Set(ast.types.map((t) => t.name.toUpperCase()));
    // An alias of a library enumeration (`TYPE A : LColor`), through aliases
    const aliasOf = new Map(
      ast.types.flatMap((t) =>
        t.definition.kind === "TypeReference" &&
        t.definition.arrayDimensions === undefined &&
        (t.definition.referenceKind ?? "none") === "none"
          ? [[t.name.toUpperCase(), t.definition.name.toUpperCase()]]
          : [],
      ),
    );
    for (const td of ast.types) {
      let name = aliasOf.get(td.name.toUpperCase());
      for (let depth = 0; name !== undefined && depth < 32; depth++) {
        if (!ownTypes.has(name)) {
          const members = this.libraryEnumTypeNames.has(name)
            ? this.enumTypeMembers.get(name)
            : undefined;
          if (members !== undefined) {
            this.enumTypeMembers.set(td.name.toUpperCase(), new Set(members));
          }
          break;
        }
        name = aliasOf.get(name);
      }
    }
    this.enumMemberToType = withLibraryEnumMembers(
      buildEnumMemberMap(enumDescriptors),
      this.libraryEnums.filter((e) => !ownTypes.has(e.name.toUpperCase())),
      sourceNamesOverLibraryEnums(ast),
    );

    // Register program names as types (CODESYS allows instantiating PROGRAMs like FBs)
    for (const prog of ast.programs) {
      this.knownProgramTypes.add(prog.name.toUpperCase());
    }

    // A user TYPE holding a function block by value is a "late" type. Only a
    // late STRUCT needs the FB class complete at its definition, so only it is
    // sorted and emitted with the FB classes; a late ARRAY or alias is a
    // `using` that instantiates nothing and stays with the other types, where
    // method and interface signatures can name it.
    // A STRUCT holding a library type by value is late too, unless that type
    // needs only library types: those are emitted before this compile's.
    this.lateTypeNames = typesHoldingFunctionBlocks(
      ast.types,
      (name) =>
        this.knownFBTypes.has(name) ||
        (this.libraryTypeNames.has(name) &&
          !ownTypes.has(name) &&
          !this.earlyCapableLibraryTypes.has(name)),
    );

    // Topologically sort FBs and late structs once (used in both header and
    // implementation)
    this.sortedHeaderClasses = this.topologicalSortFBs(
      ast.functionBlocks,
      ast.types.filter(
        (t) =>
          t.definition.kind === "StructDefinition" &&
          this.lateTypeNames.has(t.name.toUpperCase()),
      ),
      ast.types,
      ast.programs,
    );
    this.sortedFBs = this.sortedHeaderClasses.flatMap((node) =>
      node.kind === "functionBlock" ? [node.fb] : [],
    );

    // Generate header
    this.generateHeader(ast);

    // Generate implementation
    this.generateImplementation(ast);

    const eol = this.options.lineEnding;
    // `#line` resets are placeholders until here: each output numbers and
    // names them for itself (a per-TU file is not the concatenated cppCode).
    const cppFiles = Array.from(this.outputFiles.entries()).map(
      ([name, lines]) => ({
        name,
        content: resolveLineResets(lines, name).join(eol),
      }),
    );
    const pouEffects =
      this.options.emitChunkMarkers === true
        ? this.collectPouEffects(ast)
        : undefined;
    const fbInitBlocks =
      this.options.emitChunkMarkers === true
        ? this.collectFbInitBlocks(ast)
        : undefined;
    return {
      ...(pouEffects !== undefined ? { pouEffects } : {}),
      ...(fbInitBlocks !== undefined
        ? { fbInitBlocks, fbInitGlobals: new Set(this.fbInitGlobals) }
        : {}),
      ...(this.emittedLibraryGlobalsFbInitLibraries.length > 0
        ? {
            libraryGlobalsFbInitLibraries: [
              ...this.emittedLibraryGlobalsFbInitLibraries,
            ],
          }
        : {}),
      cppFiles,
      // Legacy concatenation — preserves the historical single-blob
      // shape for callers (CLI single-file output, library compiler,
      // REPL preview, tests) that don't care about per-TU split. The
      // public compile() wrapper exposes this verbatim.
      cppCode: resolveLineResets(
        Array.from(this.outputFiles.values()).flat(),
        this.options.cppFileName ?? "generated.cpp",
      ).join(eol),
      headerCode: resolveLineResets(
        this.headerOutput,
        this.options.headerFileName,
      ).join(eol),
      lineMap: this.lineMap,
      headerLineMap: this.headerLineMap,
      warnings: this.codegenWarnings,
      errors: this.codegenErrors,
    };
  }

  /**
   * Generate the C++ header file.
   */
  private generateHeader(ast: CompilationUnit): void {
    // Determine the namespace for this project
    const ns = this.projectModel
      ? getProjectNamespace(this.projectModel)
      : "strucpp";

    this.emitHeader("#pragma once");
    this.emitHeader("");
    this.emitHeader(
      "// Generated by STruC++ - IEC 61131-3 Structured Text to C++ Compiler",
    );
    this.emitHeader("// Do not edit this file manually.");
    this.emitHeader("");
    this.emitHeader('#include "iec_types.hpp"');
    this.emitHeader('#include "iec_var.hpp"');
    this.emitHeader('#include "iec_force.hpp"');
    this.emitHeader('#include "iec_global.hpp"');
    this.emitHeader('#include "iec_array.hpp"');
    this.emitHeader('#include "iec_located.hpp"');
    this.emitHeader('#include "iec_std_lib.hpp"');
    this.emitHeader('#include "iec_enum.hpp"');
    this.emitHeader('#include "iec_struct.hpp"');
    this.emitHeader('#include "iec_memory.hpp"');
    this.emitHeader('#include "iec_pointer.hpp"');
    this.emitHeader('#include "iec_string.hpp"');
    this.emitHeader('#include "iec_wstring.hpp"');
    this.emitHeader("#include <array>");
    this.emitHeader("#include <cstddef>");
    this.emitHeader("#include <string>");

    // Undefine C standard-library macros that collide with legal ST identifiers
    // (e.g. OSCAT's T_AVG24 has a local `TMP_MAX`, which <cstdio> #defines).
    // Done after the runtime includes so the runtime still sees the real macros;
    // user code below only ever uses these names as ordinary identifiers.
    this.emitHeader("");
    this.emitHeader(
      "// Avoid clashes between ST identifiers and C stdlib macros",
    );
    for (const m of [
      "TMP_MAX",
      "EOF",
      "BUFSIZ",
      "FOPEN_MAX",
      "FILENAME_MAX",
      "RAND_MAX",
      "EXIT_SUCCESS",
      "EXIT_FAILURE",
    ]) {
      this.emitHeader(`#ifdef ${m}`);
      this.emitHeader(`#undef ${m}`);
      this.emitHeader(`#endif`);
    }

    // Include library headers
    if (this.options.libraryHeaders.length > 0) {
      this.emitHeader("");
      this.emitHeader("// Library headers");
      for (const header of this.options.libraryHeaders) {
        this.emitHeader(`#include "${header}"`);
      }
    }

    // Undefine macros that collide with IEC identifiers.
    //
    // `<math.h>` (transitively included via `<cmath>` in iec_std_lib.hpp)
    // defines `OVERFLOW` as a legacy SVID numeric-error constant on both
    // glibc/macOS and avr-libc. That collides with several OSCAT FB
    // struct fields named OVERFLOW, and the preprocessor expansion would
    // turn those into integer literals before the C++ parser sees them.
    // The architecturally-correct fixes — wrapping in a namespace,
    // renaming the IEC identifier — either don't help (macros expand
    // before scope resolution) or break IEC FB ABI. The `#undef` has
    // zero cost on platforms where the macro isn't defined.
    //
    // (`<avr/io.h>`'s `SP` macro used to need the same treatment, but
    // post the Arduino-glue split no TU that parses `generated.hpp`
    // also pulls in `<avr/io.h>`, so the SP undef was retired.)
    this.emitHeader("");
    this.emitHeader("#undef OVERFLOW");

    // Emit global constants (before namespace, so they work as template parameters)
    const globalConsts = Object.entries(this.options.globalConstants);
    if (globalConsts.length > 0) {
      this.emitHeader("");
      this.emitHeader("// Global constants");
      for (const [name, value] of globalConsts) {
        this.emitHeader(`constexpr size_t ${name} = ${value};`);
      }
    }

    this.emitHeader("");

    // Open namespace
    this.emitHeader(`namespace ${ns} {`);
    this.emitHeader("");

    // If using a custom namespace, import strucpp types
    if (ns !== "strucpp") {
      this.emitHeader("using namespace strucpp;  // Runtime types");
      this.emitHeader("");
    }

    this.orderEarlyLibraryTypeChunks();

    // Forward-declare the POU classes before the user-defined types.
    //
    // A TYPE may name a function block — `AccumGrid : ARRAY[0..1,0..1] OF Accum`
    // emits `using ACCUMGRID = Array2D<ACCUM, …>`, and an alias to a class
    // template needs the argument to at least be declared. An incomplete type is
    // enough here because the alias doesn't instantiate anything; instantiation
    // happens where the alias is used as a member, by which point the full
    // definition has been emitted. Repeated below with the rest of the forward
    // declarations, which is harmless — redundant class declarations are legal.
    this.emitPouForwardDeclarations(ast);

    // A late STRUCT (holding a function block) is defined among the FB classes
    // below; the types, interface and method signatures before it name it, so
    // declare it here.
    const lateStructs = this.sortedHeaderClasses.flatMap((node) =>
      node.kind === "type" ? [node.type.name] : [],
    );
    for (const name of lateStructs) this.emitHeader(`struct ${name};`);
    if (lateStructs.length > 0) this.emitHeader("");

    // A library's types that need no FB, function or global come before
    // this compile's: a TYPE of the sources may alias one (`TYPE A : LColor`)
    let earlyArchive: string | undefined;
    for (const { archive, chunk } of this.earlyLibraryTypeOrder) {
      if (archive.manifest.name !== earlyArchive) {
        if (earlyArchive !== undefined) this.emitHeader("");
        earlyArchive = archive.manifest.name;
        this.emitHeader(`// Library: ${archive.manifest.name}`);
      }
      const { header } = this.withOwnTypes(this.withSharedBases(chunk));
      for (const line of header.split("\n")) this.emitHeader(line);
    }
    if (earlyArchive !== undefined) this.emitHeader("");

    // A library FB or STRUCT emitted after this compile's types that one of
    // them names (`TYPE A : ARRAY[0..1] OF LibFB`, `TYPE B : LibStruct`)
    this.emitLateLibraryForwardDeclarations(ast, new Set(lateStructs));

    // Generate user-defined types (Phase 2.2). Late structs wait for the FB
    // classes below; the enum lookups cover all types.
    const typeCodeGen = new TypeCodeGenerator({
      indent: this.options.indent,
      lineEnding: this.options.lineEnding,
      emitChunkMarkers: this.options.emitChunkMarkers ?? false,
      // Struct fields must mangle by the same rule as everything else that
      // names them, and only codegen knows the FB / program type names.
      isUserDefinedType: (t) => this.isUserDefinedType(t),
      shadowingNames: this.shadowingNames(),
      collisionsOf: (name): ReadonlySet<string> | undefined =>
        collisionsIn(this.ast, name),
      isInterfaceType: (t): boolean => this.isInterfaceType(t),
      interfaceClassOf: (t): string | undefined => this.interfaceTargetName(t),
      callToCpp: (call): string => this.generateExpression(call),
      isLibrarySubrange: (t): boolean => this.heldAsSubrange(t),
      libraryEnumNames: new Set(
        [...this.libraryTypeNames].filter(
          (n) =>
            this.enumTypeMembers.has(n) && this.libraryEnumTypeNames.has(n),
        ),
      ),
      structCppName: (t): string | undefined => this.structTypeCppName(t),
      libraryStruct: (t, library): LibraryStruct | undefined =>
        this.libraryStructOf(t, library),
      propertyName: (field, owner): string | undefined =>
        this.resolvePropertyName(owner, field),
      propertyType: (field, owner): TypeReference | undefined =>
        this.resolvePropertyType(owner, field),
      memberCppName: (field, owner): string =>
        this.getStructInitEmitter().memberName(field, owner),
      memberIsReference: (field, owner): boolean =>
        this.isReferenceMember(owner, field, true),
    });
    if (ast.types.length > 0) {
      const lateStructNames = new Set(lateStructs.map((n) => n.toUpperCase()));
      const typeRegistry = new TypeRegistry();
      typeRegistry.registerTypes(ast.types);
      const { ordered, forward } =
        typeRegistry.getTypesInDeclarationOrder(lateStructNames);
      typeCodeGen.useTypeScope(ordered);
      for (const name of forward) this.emitHeader(`struct ${name};`);
      if (forward.length > 0) this.emitHeader("");
      // The __SYSTEM types' C++ is the runtime's (iec_any.hpp)
      const typeCode = typeCodeGen.emitTypeDeclarations(
        ordered.filter(
          (t) =>
            !lateStructNames.has(t.name.toUpperCase()) && t.systemType !== true,
        ),
      );
      if (typeCode.length > 0) {
        for (const line of typeCode.split(this.options.lineEnding)) {
          this.emitHeader(line);
        }
      }
    }

    // A user FUNCTION called in a global initial value is declared before the globals.
    this.emitGlobalInitFunctionPrototypes(ast);

    // Generate top-level global variables (GVL files). One that holds a
    // function block waits for the FB classes and late types below.
    this.emitGlobalSegment(ast, 0);

    // Inject reachable library chunks (header side).
    //
    // Per archive: emit `// Library: <name>` header, then `class X;`
    // forward decls for every reachable functionBlock chunk
    // (libraries' FB classes are sometimes mutually-referential and
    // the bodies are emitted in declaration order — the forward
    // decls ahead of any body keep the layout linkable in every
    // ordering). Then emit each reachable chunk's `header` slice in
    // chunk-array order; types come first, FBs next, functions last
    // because that's the order the library compiler emitted them
    // before slicing.
    const lateBlocks = this.lateLibraryChunkBlocks();
    const declaredLater = this.lateChunksNamedBefore(lateBlocks);
    for (const [index, block] of lateBlocks.entries()) {
      this.emitHeader(`// Library: ${block.archive.manifest.name}`);

      for (const chunk of block.chunks) {
        if (chunk.kind === "functionBlock") {
          this.emitHeader(`class ${chunk.name};`);
        }
      }
      for (const line of declaredLater[index]!) this.emitHeader(line);

      for (const chunk of block.chunks) {
        for (const line of this.emittedLibraryChunk(
          chunk,
          block.archive,
        ).header.split("\n")) {
          this.emitHeader(line);
        }
      }

      this.emitHeader("");
    }

    // Generate forward declarations
    this.emitPouForwardDeclarations(ast);

    // Generate interface declarations (before FBs since FBs may implement interfaces)
    for (const iface of interfacesBaseFirst(ast.interfaces)) {
      // A library's interface is emitted with its chunk
      if (iface.library !== undefined) continue;
      this.emitHeaderChunkMarker("begin", "type", iface.name);
      this.generateInterfaceHeaderDeclaration(iface);
      this.emitInputDefaultPrototypes(iface.methods);
      this.emitHeaderChunkMarker("end", "type", iface.name);
    }

    // Configuration VAR_GLOBALs as file-scope singletons — emitted before the
    // FB/program classes so their bodies (and FB constructors that bind a
    // VAR_EXTERNAL pointer to a global) can name them.
    this.emitGlobalSegment(ast, 1);

    // Generate function block class declarations and late structs
    // (topologically sorted by dependency)
    for (const node of this.sortedHeaderClasses) {
      if (node.kind === "type") {
        const typeCode = typeCodeGen.emitTypeDeclarations([node.type], false);
        for (const line of typeCode.split(this.options.lineEnding)) {
          this.emitHeader(line);
        }
        continue;
      }
      if (node.kind === "program") {
        const astProg = node.program;
        const modelProg = this.projectModel?.programs.get(
          astProg.name.toUpperCase(),
        );
        if (this.projectModel && modelProg === undefined) continue;
        // PROGRAM members are renamed by no FB's member functions.
        this.currentFBInterfaceMethods = new Set();
        this.currentFBImplementedMethods = new Set();
        this.emitHeaderChunkMarker(
          "begin",
          "functionBlock",
          `Program_${astProg.name}`,
        );
        if (modelProg !== undefined) {
          this.generateProgramHeaderFromModel(modelProg);
        } else {
          this.generateProgramHeaderDeclaration(astProg);
        }
        this.emitInputDefaultPrototypes(astProg.methods);
        if (
          !this.programSharedInstanceWaitsForGlobals(
            astProg.name,
            modelProg?.varExternal ?? [],
            ast,
          )
        ) {
          this.emitSharedProgramInstance(
            astProg.name,
            modelProg?.varExternal ?? [],
          );
        }
        this.emitHeaderChunkMarker(
          "end",
          "functionBlock",
          `Program_${astProg.name}`,
        );
        continue;
      }
      const fb = node.fb;
      this.emitHeaderChunkMarker("begin", "functionBlock", fb.name);
      this.generateFBHeaderDeclaration(fb);
      this.emitInputDefaultPrototypes(fb.methods);
      this.emitHeaderChunkMarker("end", "functionBlock", fb.name);
    }
    this.currentFBInterfaceMethods = new Set();
    this.currentFBImplementedMethods = new Set();

    // GVL globals that hold a function block, now that its class is complete,
    // then their FB_init
    this.emitGlobalSegment(ast, 2);
    this.emitFbInitSegment(ast, 2);

    // Shared instances of PROGRAMs whose VAR_EXTERNALs bind file-scope globals,
    // once those globals are declared.
    for (const node of this.sortedHeaderClasses) {
      if (node.kind !== "program") continue;
      const name = node.program.name;
      const modelProg = this.projectModel?.programs.get(name.toUpperCase());
      if (this.projectModel && modelProg === undefined) continue;
      const externals = modelProg?.varExternal ?? [];
      if (this.programSharedInstanceWaitsForGlobals(name, externals, ast)) {
        this.emitSharedProgramInstance(name, externals);
      }
    }

    // Globals whose creation uses a PROGRAM instance, now that it exists,
    // then the FB_init of those of them that are instances
    this.emitGlobalSegment(ast, 3);
    this.emitFbInitSegment(ast, 3);
    const { maxStage } = this.planGlobals(ast);
    for (let at = 4; at <= maxStage; at++) {
      this.emitGlobalSegment(ast, at);
      this.emitFbInitSegment(ast, at);
    }
    this.emitLibraryGlobalsFbInit();

    // Generate function declarations
    for (const func of ast.functions) {
      this.emitHeaderChunkMarker("begin", "function", func.name);
      this.generateFunctionHeaderDeclaration(func);
      this.emitHeaderChunkMarker("end", "function", func.name);
    }

    // Generate configuration class declarations
    if (this.projectModel) {
      for (const config of this.projectModel.configurations) {
        this.generateConfigurationHeaderFromModel(config);
      }
    } else {
      for (const config of ast.configurations) {
        this.generateConfigurationHeaderDeclaration(config);
      }
    }

    // Generate located variables descriptor array declaration
    this.generateLocatedVarsDeclaration();

    this.emitHeader(`}  // namespace ${ns}`);
  }

  /**
   * Generate the C++ implementation files.
   *
   * Splits across multiple translation units so the runtime build can
   * run `make -j$(nproc)` and ccache can keep .o files for unchanged
   * POUs across rebuilds:
   *
   *   configuration.cpp     library preambles, located-vars definition,
   *                         configuration glue (must be exactly one TU
   *                         to avoid duplicate symbol errors at link).
   *   pou_<NAME>.cpp        one TU per program / FB / function.
   *
   * All files share `generated.hpp`, so editing a POU's *body* leaves
   * other TUs' preprocessed source unchanged → ccache reuses them.
   * Editing a declaration invalidates the header and forces a full
   * rebuild — same as any C++ project.
   */
  private generateImplementation(ast: CompilationUnit): void {
    // 1. Shared TU: library preambles, located-vars def, configurations.
    //    Anything that must have exactly one definition in the .so
    //    lives here (multiple-TU defs would link-fail with "multiple
    //    definition of …").
    this.startTranslationUnit("configuration.cpp");

    // Inject reachable library chunks (cpp side). Same per-archive
    // iteration order as the header side; only chunks whose `cpp`
    // slice is non-empty get emitted (types and inline globals are
    // header-only).
    for (const { archive, reachable } of this.libraryEmissions) {
      const reachableChunks: LibraryChunk[] = [];
      for (const chunk of archive.chunks ?? []) {
        if (chunk.cpp.length === 0) continue;
        if (reachable.has(chunk.name)) reachableChunks.push(chunk);
      }
      if (reachableChunks.length === 0) continue;

      this.emit(`// Library: ${archive.manifest.name}`);
      for (const chunk of reachableChunks) {
        for (const line of this.emittedLibraryChunk(chunk, archive).cpp.split(
          "\n",
        )) {
          this.emit(line);
        }
      }
      this.emit("");
    }

    this.generateLocatedVarsDefinition();

    if (this.projectModel) {
      for (const config of this.projectModel.configurations) {
        this.generateConfigurationImplementationFromModel(config);
      }
    } else {
      for (const config of ast.configurations) {
        this.generateConfigurationImplementation(config);
      }
    }

    this.endTranslationUnit();

    // 2. One TU per program.
    if (this.projectModel) {
      for (const prog of this.projectModel.programs.values()) {
        this.startTranslationUnit(this.pouFileName(prog.name));
        this.emitCppChunkMarker(
          "begin",
          "functionBlock",
          `Program_${prog.name}`,
        );
        this.generateProgramImplementationFromModel(prog);
        this.emitCppChunkMarker("end", "functionBlock", `Program_${prog.name}`);
        this.endTranslationUnit();
      }
    } else {
      for (const prog of ast.programs) {
        this.startTranslationUnit(this.pouFileName(prog.name));
        this.emitCppChunkMarker(
          "begin",
          "functionBlock",
          `Program_${prog.name}`,
        );
        this.generateProgramImplementation(prog);
        this.emitCppChunkMarker("end", "functionBlock", `Program_${prog.name}`);
        this.endTranslationUnit();
      }
    }

    // 3. One TU per function block. Topological order doesn't matter
    //    here (each impl just sees the shared header's full set of
    //    class declarations); ordering only mattered for the header.
    for (const fb of this.sortedFBs) {
      this.startTranslationUnit(this.pouFileName(fb.name));
      this.emitCppChunkMarker("begin", "functionBlock", fb.name);
      this.generateFBImplementation(fb);
      this.emitCppChunkMarker("end", "functionBlock", fb.name);
      this.endTranslationUnit();
    }

    // 4. One TU per function.
    for (const func of ast.functions) {
      this.startTranslationUnit(this.pouFileName(func.name));
      this.emitCppChunkMarker("begin", "function", func.name);
      this.generateFunctionImplementation(func);
      this.emitCppChunkMarker("end", "function", func.name);
      this.endTranslationUnit();
    }
  }

  /** Initial values emitted at namespace scope, where a lambda captures nothing. */
  private atNamespaceScope = false;

  /**
   * Where each global is created: 0 before the CONFIGURATION storage, 1 with
   * it (before the FB classes), 2 after the FB classes and late types, 3
   * after the PROGRAM classes and their shared instances. A global holding a
   * function block is at least 2, a CONFIGURATION global at least 1, one
   * whose creation uses a PROGRAM instance 3, and every global comes no
   * earlier than the globals it depends on.
   */
  private globalPlan?: {
    ast: CompilationUnit;
    order: AllGlobalsOrder["order"];
    configurationOf: AllGlobalsOrder["configurationOf"];
    segment: Map<string, number>;
    fbInitReads: Map<string, string[]>;
    creationReads: Map<string, string[]>;
    initArgumentReads: Map<string, string[]>;
    initArgumentGlobals: Map<string, string[]>;
    deferredLibraryGlobals: Set<string>;
    maxStage: number;
  };

  /** Upper-cased names of this compile's own globals, file-level and CONFIGURATION. */
  private programGlobalNames(ast: CompilationUnit): Set<string> {
    const names = new Set<string>();
    for (const block of ast.globalVarBlocks) {
      for (const d of block.declarations) {
        for (const n of d.names) names.add(n.toUpperCase());
      }
    }
    for (const config of ast.configurations) {
      for (const block of config.varBlocks) {
        for (const d of block.declarations) {
          for (const n of d.names) names.add(n.toUpperCase());
        }
      }
    }
    return names;
  }

  /** Whether `expr` reads a library global emitted after this compile's types (not one `declared` hides), or calls a library FUNCTION. */
  private usesLateLibraryCode(
    expr: Expression,
    declared: ReadonlySet<string>,
  ): boolean {
    let found = false;
    walkAST(expr, (n) => {
      if (n.kind === "FunctionCallExpression") {
        const called = (n as FunctionCallExpression).functionName;
        if (
          this.libraryFunctionNames.has(called.toUpperCase()) &&
          !this.ast?.functions.some(
            (f) => f.name.toUpperCase() === called.toUpperCase(),
          )
        ) {
          found = true;
        }
        return;
      }
      if (n.kind !== "VariableExpression") return;
      const upper = (n as VariableExpression).name.toUpperCase();
      if (this.lateLibraryGlobals.has(upper) && !declared.has(upper)) {
        found = true;
      }
    });
    return found;
  }

  private planGlobals(
    ast: CompilationUnit,
  ): NonNullable<typeof this.globalPlan> {
    if (this.globalPlan?.ast === ast) return this.globalPlan;
    // A library type (emitted after this compile's types) counts as late too.
    const ownTypes = new Set(ast.types.map((t) => t.name.toUpperCase()));
    const holdsFB = (typeRef: TypeReference): boolean =>
      typeNamesHeldByValue(typeRef).some((n) => {
        const upper = n.toUpperCase();
        return (
          this.knownFBTypes.has(upper) ||
          this.lateTypeNames.has(upper) ||
          (this.libraryTypeNames.has(upper) && !ownTypes.has(upper))
        );
      });
    const {
      order,
      dependencies,
      configurationOf,
      programUsers,
      fbInitReads,
      creationReads,
      initArgumentReads,
      initArgumentGlobals,
    } = orderAllGlobals(ast, this.fbInitPlan !== undefined);
    // A global naming a library type, or reading a library global, emitted
    // after segment 0 waits for it (segment 1 follows the library chunks).
    const declaredGlobals = this.programGlobalNames(ast);
    const namesLateLibrary = (item: GlobalItem): boolean =>
      [item.decl.type.name, item.decl.type.elementTypeName].some(
        (n) =>
          n !== undefined &&
          this.lateLibraryTypes.has(n.toUpperCase()) &&
          !ownTypes.has(n.toUpperCase()),
      ) ||
      (item.decl.initialValue !== undefined &&
        this.usesLateLibraryCode(item.decl.initialValue, declaredGlobals));
    const segment = new Map<string, number>();
    for (const item of order) {
      const upper = item.name.toUpperCase();
      // A CONFIGURATION global of a late type (holding a library FB through
      // a library STRUCT) waits for it, after the FB classes
      const holdsLate = typeNamesHeldByValue(item.decl.type).some((n) =>
        this.lateTypeNames.has(n.toUpperCase()),
      );
      let at = configurationOf.has(upper)
        ? holdsLate
          ? 2
          : 1
        : holdsFB(item.decl.type)
          ? 2
          : namesLateLibrary(item)
            ? 1
            : 0;
      for (const d of dependencies.get(upper) ?? []) {
        // A PROGRAM instance it uses is created after the PROGRAM classes
        at = Math.max(at, d.startsWith("PROGRAM ") ? 3 : (segment.get(d) ?? 0));
      }
      // After the PROGRAM instances, its FB_init too (global-order.ts lateUsers)
      if (programUsers.has(upper)) at = 3;
      segment.set(upper, at);
    }
    // An earlier instance's FB_init runs at the end of its stage, so a later
    // creation reading its state waits for the next stage; an FB_init whose
    // arguments or body name a global waits for that global to be created.
    for (let changed = true; changed; ) {
      changed = false;
      for (const item of order) {
        const upper = item.name.toUpperCase();
        let at = segment.get(upper) ?? 0;
        for (const d of dependencies.get(upper) ?? []) {
          at = Math.max(
            at,
            d.startsWith("PROGRAM ") ? 3 : (segment.get(d) ?? 0),
          );
        }
        for (const ref of [
          ...(initArgumentGlobals.get(upper) ?? []),
          ...(fbInitReads.get(upper) ?? []),
        ]) {
          const known = segment.get(ref.toUpperCase());
          if (known !== undefined) at = Math.max(at, known);
        }
        for (const before of item.decl.fbInitBeforeGlobals ?? []) {
          const known = segment.get(before.toUpperCase());
          if (known !== undefined) at = Math.max(at, known + 1);
        }
        if (at !== segment.get(upper)) {
          segment.set(upper, at);
          changed = true;
        }
      }
    }
    const deferredLibraryGlobals = new Set<string>();
    for (let changed = true; changed; ) {
      changed = false;
      for (const item of order) {
        const upper = item.name.toUpperCase();
        if (deferredLibraryGlobals.has(upper)) continue;
        const direct = (item.decl.fbInitBeforeGlobals?.length ?? 0) > 0;
        const readsDeferred = (creationReads.get(upper) ?? []).some((read) =>
          deferredLibraryGlobals.has(read.toUpperCase()),
        );
        if (direct || readsDeferred) {
          deferredLibraryGlobals.add(upper);
          changed = true;
        }
      }
    }
    const maxStage = Math.max(3, ...segment.values());
    this.globalPlan = {
      ast,
      order,
      configurationOf,
      segment,
      fbInitReads,
      creationReads,
      initArgumentReads,
      initArgumentGlobals,
      deferredLibraryGlobals,
      maxStage,
    };
    return this.globalPlan;
  }

  /**
   * Emit the globals created at `at` (see planGlobals), file-level and
   * CONFIGURATION ones in one dependency order. At 1, a CONFIGURATION global
   * the plan does not hold is emitted after, as before.
   */
  private emitGlobalSegment(ast: CompilationUnit, at: number): void {
    this.atNamespaceScope = true;
    try {
      this.withFaultPou("VAR_GLOBAL", undefined, () =>
        this.emitGlobalSegmentBody(ast, at),
      );
    } finally {
      this.atNamespaceScope = false;
    }
  }

  private emitGlobalSegmentBody(ast: CompilationUnit, at: number): void {
    const { order, configurationOf, segment } = this.planGlobals(ast);
    let listed = false;
    let configured = false;
    const emitted = new Set<string>();
    const configGlobal = (
      config: ConfigurationDecl,
      gvar: ProjectVarDeclaration,
    ): void => {
      emitted.add(gvar.name.toUpperCase());
      this.faultPou = config.name;
      this.configGlobalInitNames = new Set(
        config.globalVars.map((g) => g.name.toUpperCase()),
      );
      if (!configured) {
        this.emitHeader(
          "// Configuration VAR_GLOBAL storage — file-scope so every POU " +
            "(program or nested function block) reaches the one canonical " +
            "GlobalVar<V> (value + mutex).",
        );
        configured = true;
      }
      this.emitConfigurationGlobal(gvar);
      this.configGlobalInitNames = new Set();
      this.faultPou = "VAR_GLOBAL";
    };
    for (const item of order) {
      const upper = item.name.toUpperCase();
      if (segment.get(upper) !== at) continue;
      const decl = configurationOf.get(upper);
      if (decl === undefined) {
        if (!listed) {
          this.emitHeader("// Global variables");
          listed = true;
        }
        this.emitListGlobal(item);
        continue;
      }
      const config = this.projectModel?.configurations.find(
        (c) => c.name.toUpperCase() === decl.name.toUpperCase(),
      );
      const gvar = config?.globalVars.find(
        (g) => g.name.toUpperCase() === upper,
      );
      if (config && gvar) configGlobal(config, gvar);
    }
    if (at === 1) {
      // Storage the plan leaves out (a name shared with a file-level global)
      for (const config of this.projectModel?.configurations ?? []) {
        for (const gvar of config.globalVars) {
          const key = gvar.name.toUpperCase();
          if (configurationOf.has(key) || emitted.has(key)) continue;
          configGlobal(config, gvar);
        }
      }
    }
    if (listed || configured) this.emitHeader("");
  }

  /**
   * An initial value at file scope: the variables receiving its calls' omitted
   * outputs are local to a function called in place.
   */
  private withInitializerTemps(cppType: string, make: () => string): string {
    const saved = this.outputTempFrame;
    const temps: string[] = [];
    this.outputTempFrame = temps;
    try {
      const value = make();
      return temps.length === 0
        ? value
        : `[]() -> ${cppType} { ${temps.join(" ")} return ${value}; }()`;
    } finally {
      this.outputTempFrame = saved;
    }
  }

  /** An element of a structure's initial value: its calls' omitted outputs are local to it. */
  private withOwnOutputTemps(make: () => string): string {
    const saved = this.outputTempFrame;
    const temps: string[] = [];
    this.outputTempFrame = temps;
    try {
      const value = make();
      return temps.length === 0
        ? value
        : `[&]() { ${temps.join(" ")} return ${value}; }()`;
    } finally {
      this.outputTempFrame = saved;
    }
  }

  /** The C++ initial-value expression of a global declaration. */
  private globalInitializerExpression(
    decl: VarDeclaration,
    cppType: string,
  ): string {
    const value = decl.initialValue;
    if (value === undefined) return "";
    // A global REFERENCE TO read in the value: its target, checked. A
    // never-bound one in a value taking an address or a size keeps the
    // reference, as before (ADR(r) of it is its own storage)
    const savedRefKinds = this.currentScopeVarRefKinds;
    const savedTypeRefs = this.currentScopeVarTypeRefs;
    this.currentScopeVarRefKinds = new Map();
    this.currentScopeVarTypeRefs = new Map();
    let addresses = false;
    walkAST(value, (node) => {
      if (node.kind === "RefExpression") addresses = true;
      if (
        node.kind === "FunctionCallExpression" &&
        /^(ADR|REF|SIZEOF|XSIZEOF|__ISVALIDREF|ISVALIDREF)$/i.test(
          (node as FunctionCallExpression).functionName,
        )
      ) {
        addresses = true;
      }
    });
    for (const b of this.ast?.globalVarBlocks ?? []) {
      for (const d of b.declarations) {
        if (d.type.referenceKind !== "reference_to") continue;
        if (addresses && d.initialValue === undefined) continue;
        for (const n of d.names) {
          if (this.enumMemberToType.has(n.toUpperCase())) continue;
          this.currentScopeVarRefKinds.set(n.toUpperCase(), "reference_to");
          this.currentScopeVarTypeRefs.set(n.toUpperCase(), d.type);
        }
      }
    }
    try {
      return this.withInitializerTemps(cppType, () =>
        this.generateInitializer(value, cppType, decl.type.name, decl.type),
      );
    } finally {
      this.currentScopeVarRefKinds = savedRefKinds;
      this.currentScopeVarTypeRefs = savedTypeRefs;
    }
  }

  /** Record a library global's deferred initial-value assignment in its global start-up function. */
  private recordLibraryDeferredInit(
    name: string,
    line: string,
    library: string | undefined,
  ): void {
    if (
      !this.fbInitPlan ||
      this.options.emitChunkMarkers !== true ||
      library === undefined
    ) {
      return;
    }
    const list = this.libraryGlobalFbInitLines.get(library) ?? [];
    const upper = name.toUpperCase();
    let event = list.find((e) => e.name === upper);
    if (event === undefined) {
      event = { name: upper, lines: [], deferred: false, before: [] };
      list.push(event);
    }
    event.lines.push(line);
    event.deferred = true;
    const decl = this.ast?.globalVarBlocks
      .flatMap((b) => b.declarations)
      .find((d) => d.names.some((n) => n.toUpperCase() === upper));
    event.before = (decl?.fbInitBeforeGlobals ?? []).map((n) =>
      n.toUpperCase(),
    );
    this.libraryGlobalFbInitLines.set(library, list);
    this.fbInitGlobals.add(upper);
  }

  /** One file-level global, as an `inline` header object. */
  private emitListGlobal({ block, decl, name }: GlobalItem): void {
    const constQualifier = block.isConstant ? "const " : "";
    const cppType = this.mapTypeRefToCpp(decl.type);
    // `inline`, not a static-local behind a reference: the debug table takes
    // their address into PROGMEM, which needs a constant.
    this.emitHeaderChunkMarker("begin", "inlineGlobal", name);
    const cppName = globalCppName(name);
    const library =
      decl.libraryOwner ?? block.libraryOwner ?? this.options.libraryName;
    // In a library, a value that reads an earlier instance's state (directly
    // or through another deferred global) is assigned by the library's
    // start-up function after that FB_init.
    const libraryDeferred =
      this.options.emitChunkMarkers === true &&
      this.fbInitPlan !== undefined &&
      this.globalPlan?.deferredLibraryGlobals.has(name.toUpperCase()) === true;
    if (
      block.isConstant === true &&
      libraryDeferred &&
      decl.names[0] === name
    ) {
      const span = decl.sourceSpan;
      this.codegenErrors.push({
        message: `The CONSTANT global '${name}' reads an earlier FB instance's state, which a library's start-up function initializes only after its globals are created; remove CONSTANT or assign it in a program`,
        line: span.startLine,
        column: span.startCol,
        ...(span.file !== undefined && span.file !== ""
          ? { file: span.file }
          : {}),
      });
    }
    const deferred = libraryDeferred && block.isConstant !== true;
    if (decl.initialValue && !deferred) {
      const initExpr = this.globalInitializerExpression(decl, cppType);
      this.emitHeader(
        `${constQualifier}inline ${cppType} ${cppName} = ${initExpr};`,
      );
    } else {
      this.emitHeader(`${constQualifier}inline ${cppType} ${cppName}{};`);
      if (deferred) {
        const initExpr =
          decl.initialValue !== undefined
            ? this.globalInitializerExpression(decl, cppType)
            : `${cppType}{}`;
        this.recordLibraryDeferredInit(
          name,
          `${cppName} = ${initExpr};`,
          library,
        );
      }
    }
    // List-qualified names of this global (named_global_lists), as references.
    for (const a of decl.listAliases ?? []) {
      if (a.name !== name) continue;
      this.emitHeader(
        `${constQualifier}inline ${cppType}& ${a.alias} = ${cppName};`,
      );
    }
    this.emitLibraryGlobalFbInit(decl, name, cppName, library);
    this.emitHeaderChunkMarker("end", "inlineGlobal", name);
  }

  /**
   * Collect a function block's VAR_EXTERNAL references to CONFIGURATION
   * VAR_GLOBALs. IEC 61131-3 lets an FB access globals this way; each becomes a
   * `GlobalVar<V>*` bound to the file-scope canonical.
   *
   * References to a **file-level** VAR_GLOBAL are excluded: that storage is a
   * plain file-scope object the FB body already reaches by name, so it needs no
   * pointer member — and adding one would shadow the global it references. Same
   * rule the project model applies to PROGRAMs (see `addVarExternal`).
   */
  private collectFBExternals(
    fb: Pick<CompilationUnit["functionBlocks"][0], "varBlocks">,
  ): Array<{ name: string; typeName: string; cppType: string }> {
    const fileScopeGlobals = this.fileScopeGlobalNames();
    const libraryGlobals = this.libraryGlobalNames;
    const externals: Array<{
      name: string;
      typeName: string;
      cppType: string;
    }> = [];
    for (const block of fb.varBlocks) {
      if (block.blockType !== "VAR_EXTERNAL") continue;
      for (const decl of block.declarations) {
        const cppType = this.mapTypeRefToCpp(decl.type);
        for (const name of decl.names) {
          const upper = name.toUpperCase();
          // A file-scope or library global is reached by name, as in a PROGRAM
          if (fileScopeGlobals.has(upper) || libraryGlobals.has(upper)) {
            continue;
          }
          externals.push({ name, typeName: decl.type.name, cppType });
        }
      }
    }
    return externals;
  }

  /** Upper-case names of the registered archives' VAR_GLOBALs. */
  private libraryGlobalNames = new Set<string>();
  /** The declared type of each of those globals, by upper-case name. */
  private libraryGlobalTypes = new Map<string, AccessType>();

  /** Upper-case names of the compilation unit's file-level VAR_GLOBALs. */
  private fileScopeGlobalNames(): Set<string> {
    if (!this.fileScopeGlobalNameCache) {
      this.fileScopeGlobalNameCache = this.ast
        ? new Set(collectFileScopeGlobals(this.ast).keys())
        : new Set<string>();
    }
    return this.fileScopeGlobalNameCache;
  }

  /**
   * Generate header declaration for a function block.
   */
  private generateFBHeaderDeclaration(
    fb: CompilationUnit["functionBlocks"][0],
  ): void {
    this.withHiddenTypeNames(fb, () =>
      this.generateFBHeaderDeclarationBody(fb),
    );
  }

  /**
   * Run `emit` with the member names `fb` inherits as the type names its
   * class scope hides: a type of such a name is spelled `::strucpp::NAME`.
   */
  private withHiddenTypeNames(
    fb: CompilationUnit["functionBlocks"][0],
    emit: () => void,
  ): void {
    const saved = this.hiddenTypeNames;
    this.hiddenTypeNames = this.inheritedMemberNames(fb);
    try {
      emit();
    } finally {
      this.hiddenTypeNames = saved;
    }
  }

  /** Upper-cased member names of each base `fb` extends, a library base's included. */
  private inheritedMemberNames(
    fb: CompilationUnit["functionBlocks"][0],
  ): Set<string> {
    const names = new Set<string>();
    const seen = new Set<string>([fb.name.toUpperCase()]);
    let current = fb.extends;
    let library: FunctionBlockSymbol | undefined;
    while (current !== undefined || library !== undefined) {
      if (library !== undefined) {
        const token = `${library.libraryName ?? ""}:${library.name.toUpperCase()}`;
        if (seen.has(token)) break;
        seen.add(token);
        for (const m of [
          ...library.inputs,
          ...library.outputs,
          ...library.inouts,
          ...library.locals,
          ...(library.temps ?? []),
        ]) {
          names.add(m.name.toUpperCase());
        }
        const base = this._symbolTables?.lookupFunctionBlockBase(library);
        library =
          base !== undefined && base.libraryName !== undefined
            ? base
            : undefined;
        current = undefined;
        continue;
      }
      const upper = current!.toUpperCase();
      if (seen.has(upper)) break;
      seen.add(upper);
      const own = blockNamed(this.ast, upper);
      if (own !== undefined) {
        for (const block of own.varBlocks) {
          for (const d of block.declarations) {
            for (const n of d.names) names.add(n.toUpperCase());
          }
        }
        current = own.extends;
        continue;
      }
      const sym = this._symbolTables?.lookupFunctionBlock(upper);
      if (sym === undefined) break;
      library = sym;
      current = undefined;
    }
    return names;
  }

  private generateFBHeaderDeclarationBody(
    fb: CompilationUnit["functionBlocks"][0],
  ): void {
    // Populate interface method names for variable/method collision detection
    this.currentFBInterfaceMethods = this.memberFunctionNamesOf(fb.name);
    this.currentFBImplementedMethods = this.getInterfaceMethodNames(fb);
    this.memberScope = fb.name;

    // Build inheritance clause
    const bases: string[] = [];
    if (fb.extends) {
      bases.push(`public ${fb.extends}`);
    }
    if (fb.implements) {
      for (const iface of this.ownInterfaces(fb)) {
        bases.push(
          this.hasAdapter(fb, iface)
            ? `public ${adapterName(fb.name, iface)}`
            : this.interfaceBaseSpec(iface),
        );
      }
    }
    const inheritance = bases.length > 0 ? ` : ${bases.join(", ")}` : "";
    const finalSpec = fb.isFinal ? " final" : "";

    this.emitSignatureAdapters(fb, true);
    this.emitHeaderLineDirective(fb.sourceSpan.startLine);
    const classLine = this.currentHeaderLine;
    this.emitHeader(`class ${fb.name}${finalSpec}${inheritance} {`);
    this.emitHeader("public:");
    this.recordHeaderLineMapping(fb.sourceSpan.startLine, classLine);

    // Member names in this FB — used to detect a member that shadows the type
    // of a sibling member (e.g. F_LAMP has both `ONTIME : UDINT` and
    // `RUNTIME : ONTIME`, where the FB type ONTIME also exists). C++ member
    // lookup would resolve the bare type name to the data member, so such a
    // member declaration needs an elaborated `class`/`struct` specifier.
    const fbMemberNames = new Set<string>();
    for (const block of fb.varBlocks) {
      for (const decl of block.declarations) {
        for (const n of decl.names) fbMemberNames.add(n.toUpperCase());
      }
    }

    // Generate member variables
    for (const block of fb.varBlocks) {
      // VAR_EXTERNAL is a reference to a configuration global, not a member of
      // the FB — emitted below as a GlobalVar<V>* pointing at the file-scope
      // canonical (mirrors the PROGRAM path). Handling it here as a plain member
      // would give the FB a private copy that never touches the shared global.
      if (block.blockType === "VAR_EXTERNAL") continue;

      const comment =
        block.blockType === "VAR_INPUT"
          ? "// Inputs"
          : block.blockType === "VAR_OUTPUT"
            ? "// Outputs"
            : block.blockType === "VAR_IN_OUT"
              ? "// In-Out"
              : "// Local variables";

      this.emitHeader(`    ${comment}`);
      for (const decl of block.declarations) {
        const tag = this.elaboratedTagIfShadowed(decl.type.name, fbMemberNames);
        // A by-reference VAR_IN_OUT holds the caller's variable (IEC_INOUT).
        const cppType =
          block.blockType === "VAR_IN_OUT" &&
          this.inOutTypeKind(decl.type) === "ref"
            ? `IEC_INOUT<${tag}${this.mapTypeRefToCpp(decl.type)}>`
            : `${tag}${this.mapTypeRefToCpp(decl.type)}`;
        for (const name of decl.names) {
          const memberName = this.mangleMemberIfNeeded(name, decl.type.name);
          this.emitHeaderLineDirective(decl.sourceSpan.startLine);
          const memberLine = this.currentHeaderLine;
          const init =
            block.blockType === "VAR_IN_OUT"
              ? ""
              : this.scalarTypeInit(decl.type);
          // A VAR_STAT is defined after the constructor (emitStaticMembers)
          this.emitHeader(
            block.isStatic === true
              ? `    static ${cppType} ${memberName};`
              : `    ${cppType} ${memberName}${init};`,
          );
          this.recordHeaderLineMapping(decl.sourceSpan.startLine, memberLine);
        }
      }
    }

    // VAR_EXTERNAL members: a pointer to the file-scope canonical GlobalVar<V>
    // (same shape a PROGRAM uses). Bound in the constructor to &<ns>::<name>.
    const fbExternals = this.collectFBExternals(fb);
    if (fbExternals.length > 0) {
      this.emitHeader("    // External variables (pointers to shared globals)");
      for (const ext of fbExternals) {
        this.emitHeader(
          `    GlobalVar<${ext.cppType}>* ${ext.name} = nullptr;`,
        );
      }
    }

    // Generate VAR_INST mangled members from methods
    const varInstMembers = this.collectVarInstMembers(fb);
    if (varInstMembers.length > 0) {
      this.emitHeader("");
      this.emitHeader("    // Method instance variables (VAR_INST)");
      for (const m of varInstMembers) {
        this.emitHeader(`    ${m.cppType} ${m.mangledName}${m.init};`);
      }
    }

    // IEC 61131-3 implicit ENO output. Mirrors EN at every call site, so
    // user code that does `IF inst.ENO THEN ...` after invoking the FB
    // resolves. Default is true so FBs invoked without an EN pin see ENO=1
    // (matches the standard: ENO defaults to TRUE when EN is omitted).
    // Only emitted on the leaf FB; if it extends another FB, the parent
    // already provides ENO.
    if (!fb.extends && this.declaredEnoType(fb.name) === undefined) {
      this.emitHeader("");
      this.emitHeader("    // Implicit IEC 61131-3 ENO pin (mirrors EN)");
      this.emitHeader("    IEC_BOOL ENO = true;");
    }

    this.emitHeader("");
    this.emitHeader("    // Constructor");
    this.emitHeader(`    ${fb.name}();`);
    if (this.selfBoundReferences(fb).length > 0) {
      this.emitHeader(
        "    // A copy binds its REFERENCE TO members to its own members",
      );
      this.emitHeader(`    ${fb.name}(const ${fb.name}& __o);`);
      this.emitHeader(`    ${fb.name}& operator=(const ${fb.name}& __o);`);
    }
    this.emitHeader("");
    this.emitHeader("    // Execute function block");
    this.emitHeader("    void operator()();");
    if (this.fbChainHasTemps(fb)) {
      this.emitHeader(
        "    // The body without the VAR_TEMP reset (SUPER^() runs it)",
      );
      this.emitHeader("    void __body();");
    }

    // Generate method declarations (grouped by visibility)
    if (fb.methods.length > 0) {
      this.emitHeader("");
      this.generateMethodDeclarations(fb.methods, false, fb.name);
    }

    // Generate property declarations
    if (fb.properties.length > 0) {
      this.emitHeader("");
      this.generatePropertyDeclarations(fb.properties);
    }

    this.emitAdaptedNames(fb);
    this.emitInheritedInterfaceOverrides(fb);

    if (this.fbInitPlan?.needsMembers(fb) === true) {
      this.emitHeader("");
      this.emitHeader("    // Start-up FB_init of the member instances");
      this.emitHeader(
        `    void __fb_init_members(${this.fbInitMembersParams(fb)});`,
      );
    }

    // Virtual destructor (needed for classes with virtual methods)
    if (fb.methods.length > 0 || fb.properties.length > 0 || !fb.isFinal) {
      this.emitHeader("");
      this.emitHeader(`    virtual ~${fb.name}() = default;`);
    }

    // Test build: add mock infrastructure
    if (this.options.isTestBuild) {
      this.emitHeader("");
      this.emitHeader("    // Test mock infrastructure");
      this.emitHeader("    bool __mocked_ = false;");
      this.emitHeader("    struct { int call_count = 0; } __mock_state_;");
    }

    this.emitHeader("};");
    this.emitHeaderLineReset();
    this.emitHeader("");
    this.emitSignatureAdapters(fb, false);
  }

  /** The blocks `fb` extends, nearest first, a library's included. */
  private blockAncestors(
    fb: CompilationUnit["functionBlocks"][number],
  ): BlockAncestor[] {
    const ast = this.ast;
    const ancestors: BlockAncestor[] = [];
    if (!ast) return ancestors;
    const fbNamed = (
      name: string | undefined,
    ): CompilationUnit["functionBlocks"][number] | undefined =>
      name === undefined ? undefined : blockNamed(ast, name.toUpperCase());
    const seen = new Set([fb.name.toUpperCase()]);
    let baseName = fb.extends;
    for (
      let a = fbNamed(baseName);
      a !== undefined && !seen.has(a.name.toUpperCase());
      a = fbNamed(baseName)
    ) {
      seen.add(a.name.toUpperCase());
      ancestors.push({ ...a, cppName: a.name });
      baseName = a.extends;
    }
    // Then the library blocks the last of them extends
    for (
      let base =
        baseName === undefined
          ? undefined
          : this._symbolTables?.lookupFunctionBlock(baseName);
      base?.libraryName !== undefined && ancestors.length < 64;
      base = this._symbolTables?.lookupFunctionBlockBase(base)
    ) {
      ancestors.push({
        name: base.name,
        cppName: base.cppName ?? base.name,
        methods: base.libraryMethods?.() ?? [],
        properties: base.declaration.properties,
        ...(base.declaration.implements !== undefined
          ? { implements: base.declaration.implements }
          : {}),
      });
    }
    return ancestors;
  }

  private signaturePlanCache: SignaturePlan | undefined;

  /** See signature-adapters.ts. */
  private signaturePlan(): SignaturePlan {
    if (this.signaturePlanCache !== undefined) return this.signaturePlanCache;
    if (!this.ast) return { tagged: new Set(), adapters: new Map() };
    this.signaturePlanCache = planSignatures(
      this.ast,
      (fb) => this.blockAncestors(fb),
      (fb) => (fb.isAbstract && !fb.implements ? [] : this.ownInterfaces(fb)),
      (type) => this.mapTypeRefToCpp(type).replaceAll("::strucpp::", ""),
    );
    // Names an archive was compiled with
    const tagged = new Set(this.signaturePlanCache.tagged);
    for (const archive of this.libraryEmissions.map((e) => e.archive)) {
      for (const chunk of archive.chunks ?? []) {
        if (!chunk.header.includes("own_type<")) continue;
        for (const m of chunk.header.matchAll(
          /(get_)?(\w+)\([^()]*own_type<[^()]*\)/g,
        )) {
          tagged.add(`${m[1] ? "P" : "M"}.${m[2]!.toUpperCase()}`);
        }
      }
    }
    this.signaturePlanCache = { ...this.signaturePlanCache, tagged };
    return this.signaturePlanCache;
  }

  /** The interfaces in the C++ base clause of `fb`. */
  private ownInterfaces(
    fb: CompilationUnit["functionBlocks"][number],
  ): string[] {
    const inherited = this.inheritedImplements.get(fb.name.toUpperCase());
    return distinctNames(fb.implements ?? []).filter(
      (i) => inherited?.has(i.toUpperCase()) !== true,
    );
  }

  /** Whether `fb` derives from the interface `base` through an adapter class. */
  private hasAdapter(
    fb: CompilationUnit["functionBlocks"][number],
    base: string,
  ): boolean {
    const own = this.signaturePlan().adapters.get(fb.name.toUpperCase());
    return own?.some((a) => a.base === base) === true;
  }

  /** The parameter that tells the result type of a member apart, or "". */
  private ownTypeParam(
    key: "M" | "P",
    name: string,
    type: string,
    declared: boolean,
  ): string {
    if (!this.signaturePlan().tagged.has(`${key}.${name.toUpperCase()}`)) {
      return "";
    }
    return `strucpp::own_type<${type}>${declared ? " = {}" : ""}`;
  }

  /**
   * The classes between `fb` and the interfaces whose members it provides
   * with other types, before its class (`declared`) or their bodies after it.
   */
  private emitSignatureAdapters(
    fb: CompilationUnit["functionBlocks"][number],
    declared: boolean,
  ): void {
    const adapters = this.signaturePlan().adapters.get(fb.name.toUpperCase());
    if (adapters === undefined) return;
    if (declared) this.emitHeader(`class ${fb.name};`);
    for (const adapter of adapters) {
      const name = adapterName(fb.name, adapter.base);
      const lines: string[] = [];
      const add = (head: string, tail: string, body: string): void => {
        lines.push(
          declared
            ? `    ${head}${tail} override;`
            : `inline ${head.replace(/([\w:<>, ]+ )(\w+\()/, `$1${name}::$2`)}${tail} { ${body} }`,
        );
      };
      for (const { owner, member } of adapter.members) {
        if (member.kind === "property") {
          const { wanted, provided } = member;
          const type = this.mapTypeRefToCpp(wanted.type);
          const own = this.mapTypeRefToCpp(provided.type);
          if (wanted.getter) {
            add(
              `${type} get_${wanted.name}(${this.ownTypeParam("P", wanted.name, type, false)})`,
              " const",
              `return static_cast<${type}>(static_cast<const ${fb.name}&>(*this).get_${provided.name}());`,
            );
          }
          if (wanted.setter) {
            add(
              `void set_${wanted.name}(${type} ${wanted.name})`,
              "",
              `static_cast<${fb.name}&>(*this).set_${provided.name}(static_cast<${own}>(${wanted.name}));`,
            );
          }
          continue;
        }
        const { wanted, provided, from } = member;
        const result = wanted.returnType
          ? this.mapTypeRefToCpp(wanted.returnType)
          : "void";
        const given = inputTypes(provided).map((t) => this.mapTypeRefToCpp(t));
        let input = 0;
        const args = wanted.varBlocks.flatMap((b) =>
          b.blockType !== "VAR_INPUT" &&
          b.blockType !== "VAR_IN_OUT" &&
          b.blockType !== "VAR_OUTPUT"
            ? []
            : b.declarations.flatMap((d) =>
                d.names.map((n) => {
                  const param = this.paramCppName(
                    n,
                    d.type.name,
                    collisionScope(owner.name, wanted.name),
                  );
                  return b.blockType === "VAR_INPUT"
                    ? `static_cast<${given[input++]}>(${param})`
                    : param;
                }),
              ),
        );
        add(
          `${result} ${this.methodCppName(owner.name, wanted.name)}(${this.generateMethodParamList(wanted, owner.name)})`,
          "",
          `return static_cast<${fb.name}&>(*this).${this.methodCppName(from.name, provided.name)}(${args.join(", ")});`,
        );
      }
      if (declared) {
        this.emitHeader(
          `struct ${name} : ${this.interfaceBaseSpec(adapter.base)} {`,
        );
        for (const line of lines) this.emitHeader(line);
        this.emitHeader("};");
      } else {
        for (const line of lines) this.emitHeader(line);
      }
    }
    this.emitHeader("");
  }

  /** `using` lines for the members a base block provides beside an adapter's of their name. */
  private emitAdaptedNames(
    fb: CompilationUnit["functionBlocks"][number],
  ): void {
    const names = new Set<string>();
    for (const adapter of this.signaturePlan().adapters.get(
      fb.name.toUpperCase(),
    ) ?? []) {
      for (const { member } of adapter.members) {
        const { from, provided } = member;
        if (from.name.toUpperCase() === fb.name.toUpperCase()) continue;
        if (member.kind === "method") {
          names.add(
            `${from.cppName}::${this.methodCppName(from.name, provided.name)}`,
          );
          continue;
        }
        const { getter, setter } = member.provided;
        if (getter) names.add(`${from.cppName}::get_${provided.name}`);
        if (setter) names.add(`${from.cppName}::set_${provided.name}`);
      }
    }
    for (const name of names) this.emitHeader(`    using ${name};`);
  }

  /**
   * Interface methods and property accessors an FB provides only through a
   * base FB that does not implement that interface: C++ needs an override in
   * this class, which calls the base's.
   */
  private emitInheritedInterfaceOverrides(
    fb: CompilationUnit["functionBlocks"][number],
  ): void {
    const ast = this.ast;
    if (!ast || !fb.implements || fb.isAbstract) return;
    const ancestors = this.blockAncestors(fb);
    if (ancestors.length === 0) return;
    // Interfaces reached from IMPLEMENTS lists, with their EXTENDS bases
    const reach = (roots: readonly string[]): Set<string> => {
      const out = new Set<string>();
      const visit = (name: string): void => {
        const upper = name.toUpperCase();
        if (out.has(upper)) return;
        out.add(upper);
        const iface = ast.interfaces.find(
          (i) => i.name.toUpperCase() === upper,
        );
        for (const base of iface?.extends ?? []) visit(base);
      };
      roots.forEach(visit);
      return out;
    };
    const inherited = reach(ancestors.flatMap((a) => a.implements ?? []));
    const lines: string[] = [];
    const done = new Set<string>();
    const adapted = new Set<object>(
      (this.signaturePlan().adapters.get(fb.name.toUpperCase()) ?? []).flatMap(
        (a) => a.members.map((m) => m.member.wanted),
      ),
    );
    for (const ifaceName of reach(fb.implements)) {
      if (inherited.has(ifaceName)) continue;
      const iface = ast.interfaces.find(
        (i) => i.name.toUpperCase() === ifaceName,
      );
      if (!iface) continue;
      for (const m of iface.methods) {
        const key = m.name.toUpperCase();
        if (done.has(key) || adapted.has(m)) continue;
        if (fb.methods.some((x) => x.name.toUpperCase() === key)) continue;
        for (const a of ancestors) {
          const base = a.methods.find(
            (x) => x.name.toUpperCase() === key && x.fromAction !== true,
          );
          if (!base) continue;
          if (!base.isAbstract) {
            done.add(key);
            lines.push(
              this.forwardingMethod(
                m,
                iface.name,
                `${a.cppName}::${this.methodCppName(a.name, base.name)}`,
              ),
            );
          }
          break;
        }
      }
      for (const p of iface.properties) {
        const key = `.${p.name.toUpperCase()}`;
        if (adapted.has(p)) continue;
        if (fb.properties.some((x) => `.${x.name.toUpperCase()}` === key)) {
          continue;
        }
        const owner = ancestors.find((a) =>
          a.properties.some((x) => `.${x.name.toUpperCase()}` === key),
        );
        const base = owner?.properties.find(
          (x) => `.${x.name.toUpperCase()}` === key,
        );
        if (!owner || !base) continue;
        const type = this.mapTypeRefToCpp(p.type);
        if (p.getter && base.getter && !done.has(`GET${key}`)) {
          done.add(`GET${key}`);
          lines.push(
            `    ${type} get_${base.name}(${this.ownTypeParam("P", base.name, type, true)}) const override { return ${owner.cppName}::get_${base.name}(); }`,
          );
        }
        if (p.setter && base.setter && !done.has(`SET${key}`)) {
          done.add(`SET${key}`);
          lines.push(
            `    void set_${base.name}(${type} ${base.name}) override { ${owner.cppName}::set_${base.name}(${base.name}); }`,
          );
        }
      }
    }
    if (lines.length === 0) return;
    this.emitHeader("");
    this.emitHeader("    // Interface members provided by a base FB");
    for (const line of lines) this.emitHeader(line);
  }

  /** An inline override of interface `owner`'s `method` that calls `target`. */
  private forwardingMethod(
    method: MethodDeclaration,
    owner: string,
    target: string,
  ): string {
    const returnType = method.returnType
      ? this.mapTypeRefToCpp(method.returnType)
      : "void";
    const args = method.varBlocks
      .filter(
        (b) =>
          b.blockType === "VAR_INPUT" ||
          b.blockType === "VAR_IN_OUT" ||
          b.blockType === "VAR_OUTPUT",
      )
      .flatMap((b) =>
        b.declarations.flatMap((d) =>
          d.names.map((n) =>
            this.paramCppName(
              n,
              d.type.name,
              collisionScope(owner, method.name),
            ),
          ),
        ),
      );
    const name = this.methodCppName(owner, method.name);
    return `    ${returnType} ${name}(${this.generateMethodParamList(method, owner, true)}) override { return ${target}(${args.join(", ")}); }`;
  }

  /**
   * Generate header declaration for a program.
   */
  private generateProgramHeaderDeclaration(
    prog: CompilationUnit["programs"][0],
  ): void {
    this.emitHeaderLineDirective(prog.sourceSpan.startLine);
    const classLine = this.currentHeaderLine;
    this.memberScope = prog.name;
    this.emitHeader(`class Program_${prog.name} : public ProgramBase {`);
    this.emitHeader("public:");
    this.recordHeaderLineMapping(prog.sourceSpan.startLine, classLine);

    // Generate member variables and collect located variables
    for (const block of prog.varBlocks) {
      for (const decl of block.declarations) {
        const baseType = this.mapTypeRefToCpp(decl.type);
        // A by-reference VAR_IN_OUT holds the caller's variable (IEC_INOUT).
        const cppType =
          block.blockType === "VAR_IN_OUT" &&
          this.inOutTypeKind(decl.type) === "ref"
            ? `IEC_INOUT<${baseType}>`
            : baseType;
        for (const name of decl.names) {
          const memberName = this.mangleMemberIfNeeded(name, decl.type.name);
          this.emitHeaderLineDirective(decl.sourceSpan.startLine);
          const memberLine = this.currentHeaderLine;
          const init =
            block.blockType === "VAR_IN_OUT"
              ? ""
              : this.scalarTypeInit(decl.type);
          if (decl.address) {
            // Generate variable with optional address comment
            this.emitHeader(
              `    ${cppType} ${memberName}${init};  // AT ${decl.address}`,
            );
            // Collect located variable info
            this.collectLocatedVar(name, decl, prog.name);
          } else {
            this.emitHeader(`    ${cppType} ${memberName}${init};`);
          }
          this.recordHeaderLineMapping(decl.sourceSpan.startLine, memberLine);
        }
      }
    }

    this.emitProgramVarInstMembers(prog.methods);

    this.emitHeader("");
    // Implicit IEC 61131-3 ENO pin. Mirrors EN at every call site, so
    // user code that does `IF prog.ENO THEN ...` after invoking the
    // program (or the test framework that wraps a program as a UUT and
    // invokes it like an FB) resolves. Default true matches the
    // standard's "ENO defaults to TRUE when EN is omitted".
    if (this.declaredEnoType(prog.name) === undefined) {
      this.emitHeader("    // Implicit IEC 61131-3 ENO pin (mirrors EN)");
      this.emitHeader("    IEC_BOOL ENO = true;");
      this.emitHeader("");
    }
    this.emitHeader("    // Constructor");
    this.emitHeader(`    Program_${prog.name}();`);
    this.emitHeader("");
    this.emitHeader("    // Run program");
    this.emitHeader("    void run() override;");
    this.emitProgramMethodDeclarations(prog.methods);
    this.emitHeader("};");
    this.emitHeaderLineReset();
    this.emitHeader("");
  }

  /**
   * VAR_INST storage of a PROGRAM's methods (feature program_methods), as
   * mangled data members, like an FB's.
   */
  private emitProgramVarInstMembers(methods: MethodDeclaration[]): void {
    const varInstMembers = this.collectVarInstMembers({ methods });
    if (varInstMembers.length === 0) return;
    this.emitHeader("    // Method instance variables (VAR_INST)");
    for (const m of varInstMembers) {
      this.emitHeader(`    ${m.cppType} ${m.mangledName}${m.init};`);
    }
  }

  /**
   * A PROGRAM's methods (feature program_methods), declared last in the class,
   * after the ProgramBase overrides. They are non-virtual (D7): a program has
   * no inheritance, so nothing dispatches on them, and the class's vtable
   * stays exactly as for a program without methods.
   */
  private emitProgramMethodDeclarations(methods: MethodDeclaration[]): void {
    if (methods.length === 0) return;
    this.emitHeader("");
    this.emitHeader("    // Methods");
    this.generateMethodDeclarations(methods, true);
  }

  /**
   * Generate header declaration for a function.
   */
  /**
   * Prototypes of the user FUNCTIONs called in an initial value of a GVL,
   * or CONFIGURATION global, whose storage is emitted before the
   * function declarations. A repeated declaration is legal C++.
   */
  private emitGlobalInitFunctionPrototypes(ast: CompilationUnit): void {
    const blocks: VarBlock[] = [...ast.globalVarBlocks];
    for (const config of ast.configurations) blocks.push(...config.varBlocks);
    const called = new Set<string>();
    for (const block of blocks) {
      walkAST(block, (node) => {
        if (node.kind === "FunctionCallExpression") {
          called.add(
            (node as FunctionCallExpression).functionName.toUpperCase(),
          );
        }
      });
    }
    if (called.size === 0) return;
    for (const func of ast.functions) {
      if (called.has(func.name.toUpperCase())) {
        this.generateFunctionHeaderDeclaration(func);
      }
    }
  }

  private generateFunctionHeaderDeclaration(
    func: CompilationUnit["functions"][0],
  ): void {
    const params = this.generateFunctionParams(func);

    this.emitHeaderLineDirective(func.sourceSpan.startLine);
    const declLine = this.currentHeaderLine;
    this.emitHeader(
      `${this.mapTypeRefToCpp(func.returnType)} ${func.name}(${params.join(", ")});`,
    );
    this.recordHeaderLineMapping(func.sourceSpan.startLine, declLine);
    this.emitHeaderLineReset();
    this.emitInputDefaultPrototypes([func]);
  }

  /**
   * Prototypes of the FUNCTIONs that `pous`' input defaults call
   * (lower-input-defaults.ts), next to the POU: a global's initial value or
   * FB_init that calls it evaluates them too.
   */
  private emitInputDefaultPrototypes(
    pous: ReadonlyArray<{ varBlocks: VarBlock[] }>,
  ): void {
    for (const { varBlocks } of pous) {
      for (const block of varBlocks) {
        if (block.blockType !== "VAR_INPUT") continue;
        for (const { initialValue: value } of block.declarations) {
          if (
            value?.kind !== "FunctionCallExpression" ||
            !isInputDefaultFunction(value.functionName)
          ) {
            continue;
          }
          const made = this.ast?.functions.find(
            (f) => f.name === value.functionName,
          );
          if (made === undefined) continue;
          const params = this.generateFunctionParams(made);
          this.emitHeader(
            `${this.mapTypeRefToCpp(made.returnType)} ${made.name}(${params.join(", ")});`,
          );
        }
      }
    }
  }

  /**
   * A parameter's C++ name: `MyS_` when it is named like its user type (`MyS : MyS`),
   * as enterScope renames it in the body; else its name.
   */
  private paramCppName(
    name: string,
    typeName: string,
    /** The METHOD's or FUNCTION's collision scope (collisionScope, member-mangling.ts). */
    scope?: string,
  ): string {
    return (this.isUserDefinedType(typeName) &&
      name.toUpperCase() === typeName.toUpperCase()) ||
      collisionsIn(this.ast, scope)?.has(name.toUpperCase()) === true
      ? `${name}_`
      : name;
  }

  /**
   * Generate function parameter list including VAR_INPUT and VAR_IN_OUT.
   * VAR_IN_OUT parameters are passed by reference.
   * VLA types use ArrayView instead of IECVar reference.
   */
  protected generateFunctionParams(
    func: CompilationUnit["functions"][0],
  ): string[] {
    const params: string[] = [];
    for (const block of func.varBlocks) {
      if (block.blockType === "VAR_INPUT") {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            params.push(
              `${this.mapTypeRefToCpp(decl.type)} ${this.paramCppName(name, decl.type.name, func.name)}`,
            );
          }
        }
      } else if (block.blockType === "VAR_IN_OUT") {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            // VLA types (ArrayView) are already reference-like; others need &
            if (decl.type.name.startsWith("__VLA_")) {
              params.push(
                `${this.mapTypeRefToCpp(decl.type)} ${this.paramCppName(name, decl.type.name, func.name)}`,
              );
            } else {
              // A STRING(n) keeps its length: the argument binds when it has it.
              params.push(
                `${this.inOutParamType(decl.type)}& ${this.paramCppName(name, decl.type.name, func.name)}`,
              );
            }
          }
        }
      } else if (block.blockType === "VAR_OUTPUT") {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            // Same metadata-aware lookup as VAR_IN_OUT — see the comment above.
            // An ARRAY[*] is a view of the bound array, passed by value.
            params.push(
              VLA_TYPE_NAME.test(decl.type.name)
                ? `${this.mapTypeRefToCpp(decl.type)} ${this.paramCppName(name, decl.type.name, func.name)}`
                : `${this.mapTypeRefToCpp(this.byRefParamTypeRef(decl.type))}& ${this.paramCppName(name, decl.type.name, func.name)}`,
            );
          }
        }
      }
    }
    return params;
  }

  // ===========================================================================
  // OOP Code Generation (Phase 5.2)
  // ===========================================================================

  /**
   * Generate header declaration for an interface.
   * Interfaces become abstract classes with pure virtual methods.
   */
  private generateInterfaceHeaderDeclaration(
    iface: InterfaceDeclaration,
  ): void {
    const extendsClause =
      iface.extends && iface.extends.length > 0
        ? ` : ${distinctNames(iface.extends)
            .map((e) => this.interfaceBaseSpec(e))
            .join(", ")}`
        : "";

    this.emitHeaderLineDirective(iface.sourceSpan.startLine);
    const classLine = this.currentHeaderLine;
    this.emitHeader(`class ${iface.name}${extendsClause} {`);
    this.emitHeader("public:");
    this.emitHeader(`    virtual ~${iface.name}() = default;`);
    this.recordHeaderLineMapping(iface.sourceSpan.startLine, classLine);

    for (const method of iface.methods) {
      const returnType = method.returnType
        ? this.mapTypeRefToCpp(method.returnType)
        : "void";
      const params = this.generateMethodParamList(method, undefined, true);
      if (method.sourceSpan) {
        this.emitHeaderLineDirective(method.sourceSpan.startLine);
        const methodLine = this.currentHeaderLine;
        this.emitHeader(
          `    virtual ${returnType} ${this.methodCppName(iface.name, method.name)}(${params}) = 0;`,
        );
        this.recordHeaderLineMapping(method.sourceSpan.startLine, methodLine);
      } else {
        this.emitHeader(
          `    virtual ${returnType} ${this.methodCppName(iface.name, method.name)}(${params}) = 0;`,
        );
      }
    }

    // Property prototypes: pure virtual accessors an implementing FB overrides
    for (const prop of iface.properties) {
      const type = this.mapTypeRefToCpp(prop.type);
      this.emitHeaderLineDirective(prop.sourceSpan.startLine);
      const propLine = this.currentHeaderLine;
      if (prop.getter) {
        this.emitHeader(
          `    virtual ${type} get_${prop.name}(${this.ownTypeParam("P", prop.name, type, true)}) const = 0;`,
        );
      }
      if (prop.setter) {
        this.emitHeader(
          `    virtual void set_${prop.name}(${type} ${prop.name}) = 0;`,
        );
      }
      this.recordHeaderLineMapping(prop.sourceSpan.startLine, propLine);
    }

    this.emitHeader("};");
    this.emitHeaderLineReset();
    this.emitHeader("");
  }

  /**
   * Properties an interface declares, its own first, then each EXTENDS
   * base's (nearest wins).
   */
  private interfacePropertiesOf(
    name: string,
    ast: CompilationUnit,
  ): PropertyDeclaration[] {
    const found = new Map<string, PropertyDeclaration>();
    const visited = new Set<string>();
    const visit = (ifaceName: string): void => {
      const upper = ifaceName.toUpperCase();
      if (visited.has(upper)) return;
      visited.add(upper);
      const iface = ast.interfaces.find((i) => i.name.toUpperCase() === upper);
      if (!iface) return;
      for (const p of iface.properties) {
        const key = p.name.toUpperCase();
        if (!found.has(key)) found.set(key, p);
      }
      for (const base of iface.extends ?? []) visit(base);
    };
    visit(name);
    return [...found.values()];
  }

  /**
   * `obj.get_P()` on the instance `obj` designates: through an interface
   * variable, on the instance it refers to.
   */
  private propertyRead(
    objectCode: string,
    ownerType: string | undefined,
    propName: string,
  ): string {
    return ownerType !== undefined && this.isInterfaceType(ownerType)
      ? `itf_ref(${objectCode}).get_${propName}()`
      : `${objectCode}.get_${propName}()`;
  }

  /**
   * Collect VAR_INST members from all methods of a function block or program.
   * These become name-mangled class members: __MethodName__varName
   */
  /**
   * The REFERENCE TO and POINTER TO members of an FB, when one of them is bound
   * by its initial value to a member of the same instance (`REF(y)`,
   * `ADR(arr[1])`): a copy rebinds each one that points into the original to
   * the same place in the copy. Empty when none is so bound.
   */
  private selfBoundReferences(
    fb: CompilationUnit["functionBlocks"][0],
  ): string[] {
    const own = new Set<string>();
    let current: CompilationUnit["functionBlocks"][0] | undefined = fb;
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      for (const block of current.varBlocks) {
        if (
          block.blockType === "VAR_EXTERNAL" ||
          block.blockType === "VAR_IN_OUT"
        ) {
          continue;
        }
        for (const decl of block.declarations) {
          for (const n of decl.names) own.add(n.toUpperCase());
        }
      }
      const base: string | undefined = current.extends?.toUpperCase();
      current = base === undefined ? undefined : blockNamed(this.ast, base);
    }
    const pointers: string[] = [];
    let bound = false;
    for (const block of fb.varBlocks) {
      if (
        block.blockType === "VAR_EXTERNAL" ||
        block.blockType === "VAR_IN_OUT"
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        const kind = decl.type.referenceKind ?? "none";
        // A pointer or reference at any level, or an ARRAY OF POINTER TO.
        const levels = [
          kind,
          ...this.aliasReferenceLevels(decl.type.name),
          ...(decl.type.referenceChain ?? []),
          ...(decl.type.arrayDimensions !== undefined
            ? (decl.type.elementReferenceChain ?? [])
            : []),
        ];
        if (
          !levels.includes("reference_to") &&
          !levels.includes("pointer_to")
        ) {
          continue;
        }
        const value = decl.initialValue;
        const operands =
          value?.kind === "ArrayLiteralExpression" ? value.elements : [value];
        for (const v of operands) {
          const operand =
            v?.kind === "RefExpression"
              ? v.operand
              : v?.kind === "FunctionCallExpression" &&
                  v.functionName.toUpperCase() === "ADR"
                ? v.arguments[0]?.value
                : undefined;
          if (
            operand?.kind === "VariableExpression" &&
            own.has(operand.name.toUpperCase())
          ) {
            bound = true;
          }
        }
        for (const name of decl.names) {
          pointers.push(
            this.mangleMemberIfNeeded(name, decl.type.name, fb.name),
          );
        }
      }
    }
    return bound ? pointers : [];
  }

  /** The copy constructor and assignment of an FB whose references point into it. */
  private emitSelfBoundCopy(
    fb: CompilationUnit["functionBlocks"][0],
    hasExternals: boolean,
  ): void {
    const refs = this.selfBoundReferences(fb);
    if (refs.length === 0) return;
    const members: string[] = [];
    for (const block of fb.varBlocks) {
      if (block.blockType === "VAR_EXTERNAL" || block.isStatic) continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          members.push(
            this.mangleMemberIfNeeded(name, decl.type.name, fb.name),
          );
        }
      }
    }
    if (hasExternals) {
      members.push(...this.collectFBExternals(fb).map((e) => e.name));
    }
    members.push(...this.collectVarInstMembers(fb).map((m) => m.mangledName));
    if (
      fb.extends === undefined &&
      this.declaredEnoType(fb.name) === undefined
    ) {
      members.push("ENO");
    }
    if (this.options.isTestBuild) members.push("__mocked_", "__mock_state_");
    const bases = [
      ...(fb.extends !== undefined ? [fb.extends] : []),
      ...this.ownInterfaces(fb).map((i) =>
        this.hasAdapter(fb, i) ? adapterName(fb.name, i) : i,
      ),
    ];
    const rebinds = refs.map(
      (member) =>
        `    strucpp::rebind_own_member(${member}, __o.${member}, this, &__o);`,
    );
    const init = [
      ...bases.map((b) => `${b}(__o)`),
      ...members.map((m) => `${m}(__o.${m})`),
    ];
    this.emit(`${fb.name}::${fb.name}(const ${fb.name}& __o)`);
    this.emit(`    : ${init.join(", ")}`);
    this.emit("{");
    for (const line of rebinds) this.emit(line);
    this.emit("}");
    this.emit("");
    this.emit(`${fb.name}& ${fb.name}::operator=(const ${fb.name}& __o) {`);
    this.emit("    if (this == &__o) return *this;");
    for (const b of bases) this.emit(`    ${b}::operator=(__o);`);
    for (const m of members) this.emit(`    ${m} = __o.${m};`);
    for (const line of rebinds) this.emit(line);
    this.emit("    return *this;");
    this.emit("}");
    this.emit("");
  }

  /**
   * A library chunk as this build emits it: a test build gives a function
   * block its mock hooks, as the project's own function blocks have them.
   */
  private emittedLibraryChunk(
    chunk: LibraryChunk,
    archive: StlibArchive,
  ): LibraryChunk {
    const shared = this.withLegacyCalls(
      this.withOwnTypes(this.withSharedBases(chunk)),
      archive,
    );
    return this.options.isTestBuild ? withLibraryMockHooks(shared) : shared;
  }

  /**
   * Calls to the runtime's former WSTRING functions in the code of a library
   * compiled by an earlier version, unless a FUNCTION, a METHOD or a member
   * its own code names has that name.
   */
  private withLegacyCalls(
    chunk: LibraryChunk,
    archive: StlibArchive,
  ): LibraryChunk {
    if (!LEGACY_CALL.test(chunk.cpp) && !LEGACY_CALL.test(chunk.header)) {
      return chunk;
    }
    // Only its own library and the ones that depends on can have declared the name
    const known = new Set<StlibArchive>();
    const visit = (a: StlibArchive): void => {
      if (known.has(a)) return;
      known.add(a);
      for (const d of a.dependencies) {
        const dependency = this.methodArchives.find(
          (m) => m.manifest.name === d.name,
        );
        if (dependency !== undefined) visit(dependency);
      }
    };
    visit(archive);
    const libraries = [...known];
    const declared = (name: string): boolean =>
      libraries.some(
        (a) =>
          (a.chunks ?? []).some(
            (c) => c.kind === "function" && c.name.toUpperCase() === name,
          ) ||
          (chunk.kind !== "function" &&
            a.manifest.functionBlocks.some((fb) =>
              fb.methods?.some((m) => m.name.toUpperCase() === name),
            )),
      );
    const kept = new Map<string, boolean>();
    const qualified = (code: string): string =>
      code.replace(LEGACY_CALL_OR_TEXT, (text: string, at: number) => {
        const name = /^(?:::strucpp::)?(\w+)$/.exec(text)?.[1];
        if (name === undefined) return text;
        const keep = kept.get(name) ?? declared(name);
        kept.set(name, keep);
        // A member named so: its call as a block instance, or its initial value
        const line = code.slice(code.lastIndexOf("\n", at) + 1, at);
        const member =
          code.startsWith("()", at + text.length) || startsMember(line);
        return keep || member ? text : `strucpp::legacy::${name}`;
      });
    return {
      ...chunk,
      header: qualified(chunk.header),
      cpp: qualified(chunk.cpp),
    };
  }

  /**
   * A library class deriving from an interface this program reaches by more
   * than one path: the base is virtual there too, as in its own classes.
   */
  private withSharedBases(chunk: LibraryChunk): LibraryChunk {
    if (this.sharedInterfaceBases.size === 0) return chunk;
    const header = chunk.header.replace(
      /^((?:class|struct) \w+(?: final)? : )([^{;]+)(?=\{)/gm,
      (_match, head: string, bases: string) =>
        head +
        bases.replace(/\bpublic (\w+)/g, (base, name: string) =>
          this.sharedInterfaceBases.has(name.toUpperCase())
            ? `public virtual ${name}`
            : base,
        ),
    );
    return header === chunk.header ? chunk : { ...chunk, header };
  }

  /** A library class with the own_type parameters this compile gives its members' names. */
  private withOwnTypes(chunk: LibraryChunk): LibraryChunk {
    const { tagged } = this.signaturePlan();
    if (tagged.size === 0) return chunk;
    const params = (
      type: string,
      name: string,
      given: string,
      declared: boolean,
    ): string | undefined => {
      const getter = /^get_(\w+)$/i.exec(name);
      const key = getter
        ? `P.${getter[1]!.toUpperCase()}`
        : `M.${name.toUpperCase()}`;
      if (!tagged.has(key) || given.includes("own_type<")) return undefined;
      const tag = `strucpp::own_type<${type}>${declared ? " = {}" : ""}`;
      return given === "" ? tag : `${given}, ${tag}`;
    };
    const header = chunk.header.replace(
      /^([ \t]+(?:virtual )?)([^()\s/][^()\n]*?) (\w+)\(([^()\n]*)\)((?: const)?(?: = 0| override)?(?:;| \{))/gm,
      (all, lead: string, type: string, name: string, given: string, end) => {
        const list = params(type, name, given, true);
        return list === undefined
          ? all
          : `${lead}${type} ${name}(${list})${end}`;
      },
    );
    const cpp = chunk.cpp.replace(
      /^([^()\s/][^()\n]*?) (\w+)::(\w+)\(([^()\n]*)\)((?: const)? \{)/gm,
      (all, type: string, owner: string, name: string, given: string, end) => {
        const list = params(type, name, given, false);
        return list === undefined
          ? all
          : `${type} ${owner}::${name}(${list})${end}`;
      },
    );
    return { ...chunk, header, cpp };
  }

  private collectVarInstMembers(fb: {
    methods: MethodDeclaration[];
  }): Array<{ mangledName: string; cppType: string; init: string }> {
    const result: Array<{
      mangledName: string;
      cppType: string;
      init: string;
    }> = [];
    for (const method of fb.methods) {
      for (const block of method.varBlocks) {
        if (block.blockType === "VAR_INST") {
          for (const decl of block.declarations) {
            const cppType = this.mapTypeRefToCpp(decl.type);
            // The initial value, as a default member initializer.
            const init = decl.initialValue
              ? ` = ${this.generateInitializer(decl.initialValue, cppType, decl.type.name, decl.type)}`
              : this.scalarTypeInit(decl.type);
            for (const name of decl.names) {
              result.push({
                mangledName: `__${method.name}__${name}`,
                cppType,
                init,
              });
            }
          }
        }
      }
    }
    return result;
  }

  /**
   * Generate method declarations in the class header, grouped by visibility.
   * A PROGRAM's methods pass `nonVirtual`: plain members, so the program
   * class's vtable (the ProgramBase overrides) stays as it is (the analyzer
   * refuses ABSTRACT and OVERRIDE on them; FINAL needs no specifier).
   * A test build declares them all public: a TEST calls PRIVATE and PROTECTED
   * methods of the project's blocks from a free function (the analyzer checks
   * access); other builds keep the declared C++ access.
   */
  private generateMethodDeclarations(
    methods: MethodDeclaration[],
    nonVirtual = false,
    owner?: string,
  ): void {
    // Group by visibility
    const groups: Record<Visibility, MethodDeclaration[]> = {
      PUBLIC: [],
      PRIVATE: [],
      PROTECTED: [],
    };
    for (const method of methods) {
      groups[method.visibility].push(method);
    }

    // Track current visibility section (class starts as public:)
    let currentVisibility = "public";

    for (const [visibility, visMethods] of Object.entries(groups) as [
      Visibility,
      MethodDeclaration[],
    ][]) {
      if (visMethods.length === 0) continue;

      const cppVisibility = this.options.isTestBuild
        ? "public"
        : visibility.toLowerCase();
      if (cppVisibility !== currentVisibility) {
        this.emitHeader(`${cppVisibility}:`);
        currentVisibility = cppVisibility;
      }

      for (const method of visMethods) {
        const returnType = method.returnType
          ? this.mapTypeRefToCpp(method.returnType)
          : "void";
        const params = this.generateMethodParamList(
          method,
          owner ?? this.memberScope,
          true,
        );

        // Build declaration with appropriate specifiers
        let prefix: string;
        let suffix: string;

        if (nonVirtual) {
          prefix = "";
          suffix = "";
        } else if (method.isAbstract) {
          prefix = "virtual ";
          suffix = " = 0";
        } else if (method.isOverride) {
          prefix = "";
          suffix = " override";
        } else {
          // No C++ `final` for FINAL, which the analyzer checks: a derived
          // block forwards an INTERFACE's method to it (emitInheritedInterfaceOverrides)
          prefix = "virtual ";
          suffix = "";
        }

        this.emitHeaderLineDirective(method.sourceSpan.startLine);
        const methodLine = this.currentHeaderLine;
        this.emitHeader(
          `    ${prefix}${returnType} ${this.methodCppName(owner, method.name)}(${params})${suffix};`,
        );
        this.recordHeaderLineMapping(method.sourceSpan.startLine, methodLine);
      }
    }

    // Restore public section if we changed it (for destructor etc.)
    if (currentVisibility !== "public") {
      this.emitHeader("public:");
    }
  }

  /**
   * Generate parameter list string for a method declaration.
   * VAR_INPUT, VAR_OUTPUT (by ref), VAR_IN_OUT (by ref) become C++ params.
   */
  private generateMethodParamList(
    method: MethodDeclaration,
    /** The block or PROGRAM declaring it, for its parameters' C++ names. */
    owner?: string,
    /** In a declaration, which carries the default of an own_type parameter. */
    declared = false,
  ): string {
    const scope =
      owner === undefined ? undefined : collisionScope(owner, method.name);
    const params: string[] = [];
    for (const block of method.varBlocks) {
      if (block.blockType === "VAR_INPUT") {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            params.push(
              `${this.mapTypeRefToCpp(decl.type)} ${this.paramCppName(name, decl.type.name, scope)}`,
            );
          }
        }
      } else if (block.blockType === "VAR_IN_OUT") {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            // An ARRAY[*] is a view, passed by value as a FUNCTION's is; a
            // STRING(n) keeps its length: the argument binds when it has it.
            params.push(
              VLA_TYPE_NAME.test(decl.type.name)
                ? `${this.mapTypeRefToCpp(decl.type)} ${this.paramCppName(name, decl.type.name, scope)}`
                : `${this.inOutParamType(decl.type)}& ${this.paramCppName(name, decl.type.name, scope)}`,
            );
          }
        }
      } else if (block.blockType === "VAR_OUTPUT") {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            // An ARRAY[*] is a view of the bound array, passed by value
            params.push(
              VLA_TYPE_NAME.test(decl.type.name)
                ? `${this.mapTypeRefToCpp(decl.type)} ${this.paramCppName(name, decl.type.name, scope)}`
                : `${this.mapTypeRefToCpp(this.byRefParamTypeRef(decl.type))}& ${this.paramCppName(name, decl.type.name, scope)}`,
            );
          }
        }
      }
    }
    const tag = this.ownTypeParam(
      "M",
      method.name,
      method.returnType ? this.mapTypeRefToCpp(method.returnType) : "void",
      declared,
    );
    if (tag !== "") params.push(tag);
    return params.join(", ");
  }

  /**
   * Generate property getter/setter declarations in the class header.
   */
  private generatePropertyDeclarations(
    properties: PropertyDeclaration[],
  ): void {
    this.emitHeader("    // Properties");
    for (const prop of properties) {
      const type = this.mapTypeRefToCpp(prop.type);
      this.emitHeaderLineDirective(prop.sourceSpan.startLine);
      const propLine = this.currentHeaderLine;
      if (prop.getter) {
        this.emitHeader(
          `    virtual ${type} get_${prop.name}(${this.ownTypeParam("P", prop.name, type, true)}) const;`,
        );
      }
      if (prop.setter) {
        this.emitHeader(
          `    virtual void set_${prop.name}(${type} ${prop.name});`,
        );
      }
      this.recordHeaderLineMapping(prop.sourceSpan.startLine, propLine);
    }
  }

  /**
   * Generate implementation for a method (in the .cpp file).
   * Follows the same return-variable pattern as functions.
   */
  private generateMethodImplementation(
    method: MethodDeclaration,
    className: string,
    owner?: string,
  ): void {
    this.withFaultPou(
      `${this.faultOwner ?? className}.${method.name}`,
      this.faultOwner,
      () => this.generateMethodImplementationBody(method, className, owner),
    );
  }

  private generateMethodImplementationBody(
    method: MethodDeclaration,
    className: string,
    owner: string | undefined,
  ): void {
    // An INTERFACE result is a nullable IEC_ITF, NULL until assigned
    const returnType = method.returnType
      ? this.mapTypeRefToCpp(method.returnType)
      : "void";
    const params = this.generateMethodParamList(
      method,
      owner ?? this.currentProgramName ?? className,
    );

    this.emitLineDirective(method.sourceSpan.startLine);
    const implLine = this.currentLine;
    this.emit(
      `${returnType} ${className}::${this.methodCppName(owner, method.name)}(${params}) {`,
    );

    // Declare return variable if method has return type
    if (method.returnType) {
      const resultType = this.mapTypeRefToCpp(method.returnType);
      this.emit(
        `    ${resultType} ${method.name}_result${this.resultInit(method.returnType, resultType, method.resultDefault)};`,
      );
      this.currentFunctionName = method.name;
      this.currentFunctionResultType = method.returnType?.name;
      this.currentFunctionResult = method.returnType;
    }

    // Set up VAR_INST name mangling
    this.varInstMangledNames.clear();
    for (const block of method.varBlocks) {
      if (block.blockType === "VAR_INST") {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            this.varInstMangledNames.set(
              name.toUpperCase(),
              `__${method.name}__${name}`,
            );
          }
        }
      }
    }

    // Merge FB scope + method scope so FB member types are visible (same pattern as properties)
    this.enterScope(
      [...this.currentFBVarBlocks, ...method.varBlocks],
      method.varBlocks,
      collisionScope(
        owner ?? this.currentProgramName ?? className,
        method.name,
      ),
    );

    const outputs = this.emitLocalsAndOutputs(method.varBlocks);
    this.emitSubrangeInputChecks(method.varBlocks);

    // Generate body
    if (method.body.length > 0) {
      this.generateStatements(method.body);
    }
    if (outputs) this.emit("    }");

    // Return if method has return type
    if (method.returnType) {
      this.emit(`    return ${method.name}_result;`);
      this.currentFunctionName = undefined;
    }

    // Clean up
    this.exitScope();
    this.varInstMangledNames.clear();

    this.emitLineDirective(method.sourceSpan.endLine);
    this.emit("}");
    this.emitLineReset();
    this.emit("");
    this.recordLineMapping(method.sourceSpan.startLine, implLine);
  }

  /**
   * Generate implementation for a property (getter and/or setter in the .cpp file).
   */
  private generatePropertyImplementation(
    prop: PropertyDeclaration,
    className: string,
  ): void {
    this.withFaultPou(
      `${this.faultOwner ?? className}.${prop.name}`,
      this.faultOwner,
      () => this.generatePropertyImplementationBody(prop, className),
    );
  }

  private generatePropertyImplementationBody(
    prop: PropertyDeclaration,
    className: string,
  ): void {
    const type = this.mapTypeRefToCpp(prop.type);
    const classScope =
      this.currentReferenceScope ??
      (this.currentFBName !== undefined
        ? fbReferenceScope(this.currentFBName)
        : this.currentProgramName !== undefined
          ? programReferenceScope(this.currentProgramName)
          : className);

    // Getter
    if (prop.getter) {
      this.emitLineDirective(prop.sourceSpan.startLine);
      const getterLine = this.currentLine;
      this.emit(
        `${type} ${className}::get_${prop.name}(${this.ownTypeParam("P", prop.name, type, false)}) const {`,
      );
      this.emit(
        `    ${type} ${prop.name}_result${this.resultInit(prop.type, type, prop.resultDefault)};`,
      );
      this.currentFunctionName = prop.name;
      this.currentFunctionResultType = prop.type.name;
      this.currentFunctionResult = prop.type;
      if (prop.getterMethod !== undefined) {
        // The body declares locals, so it is a method: the getter is const
        // to be readable through a const instance, the method is not.
        this.emit(
          `    const_cast<${className}*>(this)->${this.methodCppName(this.currentFBName, prop.getterMethod)}(${prop.name}_result);`,
        );
      }
      this.withReferenceScope(
        propertyReferenceScope(classScope, prop.name, "GET"),
        () => this.generateStatements(prop.getter ?? []),
      );
      this.emit(`    return ${prop.name}_result;`);
      this.currentFunctionName = undefined;
      this.emit("}");
      this.emitLineReset();
      this.emit("");
      this.recordLineMapping(prop.sourceSpan.startLine, getterLine);
    }

    // Setter
    if (prop.setter) {
      this.emitLineDirective(prop.sourceSpan.startLine);
      const setterLine = this.currentLine;
      this.emit(`void ${className}::set_${prop.name}(${type} ${prop.name}) {`);
      // In setter, prop.name refers to the input parameter (no redirection)
      this.currentSetterProperty = prop.name.toUpperCase();
      this.currentSetterPropertyType = prop.type.name;
      if (prop.setterMethod !== undefined) {
        this.emit(
          `    ${this.methodCppName(this.currentFBName, prop.setterMethod)}(${prop.name});`,
        );
      }
      this.withReferenceScope(
        propertyReferenceScope(classScope, prop.name, "SET"),
        () => this.generateStatements(prop.setter ?? []),
      );
      this.currentSetterProperty = undefined;
      this.emit("}");
      this.emitLineReset();
      this.emit("");
      this.recordLineMapping(prop.sourceSpan.startLine, setterLine);
    }
  }

  /**
   * Generate implementation for a program.
   */
  private generateProgramImplementation(
    prog: CompilationUnit["programs"][0],
  ): void {
    this.withFaultPou(prog.name, prog.name, () =>
      this.generateProgramImplementationBody(prog),
    );
  }

  private generateProgramImplementationBody(
    prog: CompilationUnit["programs"][0],
  ): void {
    const savedReferenceScope = this.currentReferenceScope;
    this.currentReferenceScope = programReferenceScope(prog.name);
    try {
      // Constructor
      this.emit(`Program_${prog.name}::Program_${prog.name}() {`);
      this.emit("    // Initialize variables");
      for (const block of prog.varBlocks) {
        if (block.blockType === "VAR_IN_OUT") continue;
        for (const decl of block.declarations) {
          if (decl.initialValue !== undefined) {
            const initExpr = this.generateInitializer(
              decl.initialValue,
              this.mapTypeRefToCpp(decl.type),
              decl.type.name,
              decl.type,
            );
            for (const name of decl.names) {
              this.emit(`    ${name} = ${initExpr};`);
            }
          }
        }
      }

      // Initialize located variable pointers
      this.generateLocatedVarPointerInit(prog.name);

      this.emit("}");
      this.emit("");
      // PROGRAM line now maps to header class declaration, not constructor

      // Run method
      this.emit(`void Program_${prog.name}::run() {`);
      this.emitForceScope();
      this.currentProgramName = prog.name;
      this.enterScope(prog.varBlocks);
      this.emitTempResets(prog.varBlocks);
      if (prog.body.length > 0) {
        // Generate statements (Phase 2.8: only ExternalCodePragma; Phase 3+: all statements)
        this.generateStatements(prog.body);
      } else if (this.options.sourceComments) {
        this.emit("    // Empty program body");
      }
      this.exitScope();
      this.currentProgramName = undefined;
      this.emitLineDirective(prog.sourceSpan.endLine);
      const closingBraceLine = this.currentLine;
      this.emit("}");
      this.emitLineReset();
      this.emit("");
      this.recordLineMapping(prog.sourceSpan.endLine, closingBraceLine);

      // This path rewrites no VAR_EXTERNAL in run(), so neither in the methods.
      this.generateProgramMethodImplementations(prog, []);
    } finally {
      this.currentReferenceScope = savedReferenceScope;
    }
  }

  /**
   * Implementations of a PROGRAM's methods (feature program_methods), after
   * run(), as members of `Program_<NAME>`.
   *
   * generateMethodImplementation resolves names through the FB-scope fields
   * (currentFBVarBlocks, currentFBName, ...), which an FB sets for its own
   * methods and clears at its end. A program sets them to itself here: its
   * VARs, no base, no interfaces, and the same VAR_EXTERNAL rewriting as its
   * run() (`externals`), then clears them the same way an FB does.
   */
  private generateProgramMethodImplementations(
    prog: CompilationUnit["programs"][0],
    externals: ReadonlyArray<{ name: string; typeName: string }>,
  ): void {
    this.withFaultPou(prog.name, prog.name, () =>
      this.generateProgramMethodImplementationsBody(prog, externals),
    );
  }

  private generateProgramMethodImplementationsBody(
    prog: CompilationUnit["programs"][0],
    externals: ReadonlyArray<{ name: string; typeName: string }>,
  ): void {
    if (prog.methods.length === 0) return;
    this.currentFBName = prog.name;
    this.currentFBExtends = undefined;
    this.currentFBVarBlocks = prog.varBlocks;
    this.currentFBInterfaceMethods = new Set();
    this.currentFBImplementedMethods = new Set();
    this.currentProgramName = prog.name;
    this.programExternals = new Set(
      externals.map((ext) => ext.name.toUpperCase()),
    );
    this.compositeExternals = new Set(
      externals
        .filter((ext) => !isElementaryType(ext.typeName))
        .map((ext) => ext.name.toUpperCase()),
    );

    for (const method of prog.methods) {
      this.withReferenceScope(
        programMethodReferenceScope(prog.name, method.name),
        () => this.generateMethodImplementation(method, `Program_${prog.name}`),
      );
    }

    this.currentFBName = undefined;
    this.currentFBExtends = undefined;
    this.currentFBVarBlocks = [];
    this.currentFBInterfaceMethods = new Set();
    this.currentFBImplementedMethods = new Set();
    this.currentProgramName = undefined;
    this.programExternals = new Set();
    this.compositeExternals = new Set();
  }

  /**
   * Generate implementation for a function block.
   */
  private generateFBImplementation(
    fb: CompilationUnit["functionBlocks"][0],
  ): void {
    this.withHiddenTypeNames(fb, () =>
      this.withFaultPou(fb.name, fb.name, () =>
        this.generateFBImplementationBody(fb),
      ),
    );
  }

  /** The definitions of a block's VAR_STAT variables, with their initial values. */
  private emitStaticMembers(fb: CompilationUnit["functionBlocks"][0]): void {
    for (const block of fb.varBlocks) {
      if (block.isStatic !== true) continue;
      for (const decl of block.declarations) {
        const cppType = this.mapTypeRefToCpp(decl.type);
        const init = decl.initialValue
          ? ` = ${this.generateInitializer(decl.initialValue, cppType, decl.type.name, decl.type)}`
          : this.scalarTypeInit(decl.type);
        for (const name of decl.names) {
          this.emit(
            `${cppType} ${fb.name}::${this.mangleMemberIfNeeded(name, decl.type.name)}${init};`,
          );
        }
      }
    }
  }

  /**
   * The members of `blocks` whose initial value reads one declared later (or
   * each other): stored in the constructor's body, in this order. Each value
   * is filled in with the C++ member and initial value.
   */
  private lateInitialValues(
    blocks: readonly VarBlock[],
  ): Map<string, [string, string] | undefined> {
    const members = blocks
      .filter(
        (b) =>
          b.blockType !== "VAR_EXTERNAL" &&
          b.blockType !== "VAR_IN_OUT" &&
          b.isStatic !== true,
      )
      .flatMap((b) => b.declarations)
      .flatMap((d) =>
        d.names.map((n) => ({
          name: n.toUpperCase(),
          value:
            d.type.referenceKind === "reference_to"
              ? undefined
              : d.initialValue,
        })),
      );
    return new Map(valuesStoredLate(members).map((n) => [n, undefined]));
  }

  /** The stores of {@link lateInitialValues}, in a constructor's body. */
  private emitLateInitialValues(
    late: ReadonlyMap<string, [string, string] | undefined>,
  ): void {
    for (const store of late.values()) {
      if (store === undefined) continue;
      const [member, value] = store;
      this.emit(`    ${member} = decltype(${member})(${value});`);
    }
  }

  private generateFBImplementationBody(
    fb: CompilationUnit["functionBlocks"][0],
  ): void {
    const savedReferenceScope = this.currentReferenceScope;
    this.currentReferenceScope = fbReferenceScope(fb.name);
    this.currentFBName = fb.name;
    this.memberScope = fb.name;
    this.currentFBExtends = fb.extends;
    this.currentFBVarBlocks = fb.varBlocks;
    this.currentFBInterfaceMethods = this.memberFunctionNamesOf(fb.name);
    this.currentFBImplementedMethods = this.getInterfaceMethodNames(fb);

    // VAR_EXTERNAL: body access (operator(), methods, properties) is rewritten
    // to go through the GlobalVar pointer (g->read()/write()/with_lock), exactly
    // like a PROGRAM. Set for the whole implementation, cleared at the end.
    const externalDecls = this.collectFBExternals(fb);
    this.programExternals = new Set(
      externalDecls.map((e) => e.name.toUpperCase()),
    );
    this.compositeExternals = new Set(
      externalDecls
        .filter((e) => !isElementaryType(e.typeName))
        .map((e) => e.name.toUpperCase()),
    );

    // Constructor with initializer list for variables with defaults
    const fbInits: string[] = [];
    // Bind each VAR_EXTERNAL pointer to the file-scope canonical global. The
    // namespace qualifier disambiguates the global from the same-named pointer
    // member being initialized. File-scope visibility means this works no
    // matter how deeply the FB is instantiated — no pointer threading.
    if (externalDecls.length > 0) {
      const ns = this.projectModel
        ? getProjectNamespace(this.projectModel)
        : "strucpp";
      for (const e of externalDecls) {
        fbInits.push(`${e.name}(&${ns}::${globalCppName(e.name)})`);
      }
      // The members are declared after the variables: initial values reach the globals.
      this.externalPointerOf = new Map(
        externalDecls.map((e) => [
          e.name.toUpperCase(),
          `(&${ns}::${globalCppName(e.name)})`,
        ]),
      );
    }
    // Members named like their type are reached by their C++ names.
    this.enterScope(fb.varBlocks);
    const late = this.lateInitialValues(fb.varBlocks);
    for (const block of fb.varBlocks) {
      // An in-out refers to the caller's variable: nothing to initialise.
      if (
        block.blockType === "VAR_EXTERNAL" ||
        block.blockType === "VAR_IN_OUT" ||
        block.isStatic === true
      )
        continue;
      for (const decl of block.declarations) {
        if (decl.initialValue) {
          const cppType = this.mapTypeRefToCpp(decl.type);
          const initExpr = this.generateInitializer(
            decl.initialValue,
            cppType,
            decl.type.name,
            decl.type,
          );
          for (const name of decl.names) {
            const memberName = this.mangleMemberIfNeeded(name, decl.type.name);
            if (late.has(name.toUpperCase())) {
              late.set(name.toUpperCase(), [memberName, initExpr]);
            } else {
              fbInits.push(`${memberName}(${initExpr})`);
            }
          }
        }
      }
    }
    this.emitStaticMembers(fb);
    this.exitScope();
    this.externalPointerOf = undefined;
    if (fbInits.length > 0) {
      this.emit(`${fb.name}::${fb.name}()`);
      this.emit(`    : ${fbInits.join(", ")}`);
      this.emit("{");
    } else {
      this.emit(`${fb.name}::${fb.name}() {`);
    }
    this.emit("    // Initialize variables");
    this.emitLateInitialValues(late);
    this.emit("}");
    this.emit("");
    this.emitSelfBoundCopy(fb, externalDecls.length > 0);

    // Operator()
    const withTemps = this.fbChainHasTemps(fb);
    if (withTemps) {
      // VAR_TEMP, inherited ones included, starts from its initial value at
      // each call; SUPER^() runs the base's __body() and keeps them.
      this.emit(`void ${fb.name}::operator()() {`);
      this.enterScope(fb.varBlocks);
      this.emitTempResets(this.fbChainVarBlocks(fb));
      this.exitScope();
      this.emit("    __body();");
      this.emit("}");
      this.emit("");
    }
    this.emitLineDirective(fb.sourceSpan.startLine);
    const fbImplLine = this.currentLine;
    this.emit(`void ${fb.name}::${withTemps ? "__body" : "operator()"}() {`);
    if (this.options.isTestBuild) {
      this.emit("    if (__mocked_) { __mock_state_.call_count++; return; }");
    }
    this.enterScope(fb.varBlocks);
    this.emitSubrangeInputChecks(fb.varBlocks);
    if (fb.body.length > 0) {
      this.generateStatements(fb.body);
    } else if (this.options.sourceComments) {
      this.emit("    // Empty function block body");
    }
    this.exitScope();
    this.emitLineDirective(fb.sourceSpan.endLine);
    this.emit("}");
    this.emitLineReset();
    this.emit("");
    this.recordLineMapping(fb.sourceSpan.startLine, fbImplLine);

    // Method implementations
    for (const method of fb.methods) {
      if (!method.isAbstract) {
        this.withReferenceScope(
          fbMethodReferenceScope(fb.name, method.name),
          () => this.generateMethodImplementation(method, fb.name, fb.name),
        );
      }
    }

    // Property implementations (enter FB scope so FB member types are visible)
    for (const prop of fb.properties) {
      this.enterScope(fb.varBlocks);
      this.generatePropertyImplementation(prop, fb.name);
      this.exitScope();
    }

    if (this.fbInitPlan?.needsMembers(fb) === true) {
      this.emit(
        `void ${fb.name}::__fb_init_members(${this.fbInitMembersParams(fb)}) {`,
      );
      const base =
        fb.extends !== undefined
          ? this.fbInitMembersOwner(fb.extends)
          : undefined;
      if (base) {
        const names = this.fbInitInputBlock(base.name).declarations.map(
          (d) => d.names[0] ?? "",
        );
        this.emit(`    ${base.name}::__fb_init_members(${names.join(", ")});`);
      }
      // The FB_init inputs come last, so they shadow members of the same name.
      this.enterScope([...fb.varBlocks, this.fbInitInputBlock(fb.name)]);
      for (const decl of this.fbInitPlan.memberDeclarations(fb)) {
        for (const name of decl.names) {
          const member = this.mangleMemberIfNeeded(name, decl.type.name);
          for (const line of this.fbInitInstanceLines(decl, member)) {
            this.emit(`    ${line}`);
          }
        }
      }
      this.exitScope();
      this.emit("}");
      this.emit("");
    }

    this.currentFBName = undefined;
    this.currentFBExtends = undefined;
    this.currentFBVarBlocks = [];
    this.currentFBInterfaceMethods = new Set();
    this.currentFBImplementedMethods = new Set();
    this.programExternals = new Set();
    this.compositeExternals = new Set();
    this.currentReferenceScope = savedReferenceScope;
  }

  /** The var blocks of an FB and of each base it extends, base first. */
  private fbChainVarBlocks(fb: {
    varBlocks: VarBlock[];
    extends?: string;
  }): VarBlock[] {
    const chain: VarBlock[][] = [fb.varBlocks];
    const seen = new Set<string>();
    let base = fb.extends?.toUpperCase();
    while (base !== undefined && !seen.has(base)) {
      seen.add(base);
      const current = base;
      const def = blockNamed(this.ast, current);
      if (def === undefined) break;
      chain.unshift(def.varBlocks);
      base = def.extends?.toUpperCase();
    }
    return chain.flat();
  }

  /** True when an FB or a base it extends declares a VAR_TEMP. */
  private fbChainHasTemps(fb: {
    varBlocks: VarBlock[];
    extends?: string;
  }): boolean {
    return this.fbChainVarBlocks(fb).some(
      (b) => b.blockType === "VAR_TEMP" && b.declarations.length > 0,
    );
  }

  /**
   * VAR_TEMP of a PROGRAM or FUNCTION_BLOCK body: stored as a member, so set
   * back to its initial value at the start of every call, as a FUNCTION's and
   * a METHOD's C++ locals are. A function block instance in it starts afresh
   * too: VAR_TEMP does not persist between calls (IEC 61131-3 Ed. 3).
   */
  private emitTempResets(blocks: readonly VarBlock[]): void {
    for (const block of blocks) {
      if (block.blockType !== "VAR_TEMP") continue;
      for (const decl of block.declarations) {
        const cppType = this.mapTypeRefToCpp(decl.type);
        const initValue = decl.initialValue
          ? this.generateInitializer(
              decl.initialValue,
              cppType,
              decl.type.name,
              decl.type,
            )
          : undefined;
        const init =
          initValue !== undefined
            ? ` = ${initValue}`
            : this.scalarTypeInit(decl.type);
        // A function block instance, or a STRUCT or ARRAY that may hold one, is
        // rebuilt in place: a copy would keep pointers into the temporary.
        const inPlace =
          decl.type.arrayDimensions !== undefined ||
          this.isFBType(decl.type.name) ||
          this.structFieldsOf(decl.type.name) !== undefined;
        for (const name of decl.names) {
          const target = this.generateLvalue({
            kind: "VariableExpression",
            name,
            fieldAccess: [],
            subscripts: [],
            isDereference: false,
            sourceSpan: decl.sourceSpan,
          });
          // A REFERENCE TO is rebound, not written through: unbound, or bound to its initial value
          const reference =
            (decl.type.referenceKind ?? "none") === "reference_to" &&
            decl.type.referenceChain === undefined
              ? /^strucpp::iec_ref\(([A-Za-z_][A-Za-z0-9_]*), /.exec(target)
              : null;
          if (reference !== null) {
            this.emit(
              initValue === undefined
                ? `    ${reference[1]!}.bind(decltype(${reference[1]!})());`
                : `    { ${cppType} __temp${init}; ${reference[1]!}.bind(__temp); }`,
            );
            continue;
          }
          // The initial value is built in the storage: a temporary copied in
          // would leave a pointer into itself (`p := ADR(x)`) dangling
          this.emit(
            !inPlace
              ? `    { ${cppType} __temp${init}; ${target} = __temp; }`
              : initValue === undefined
                ? `    iec_reset_in_place(${target});`
                : `    ::new (strucpp::iec_destroyed(${target})) ${cppType}(${initValue});`,
          );
        }
      }
    }
  }

  /**
   * Generate implementation for a function.
   */
  private generateFunctionImplementation(
    func: CompilationUnit["functions"][0],
  ): void {
    this.withFaultPou(func.name, undefined, () =>
      this.generateFunctionImplementationBody(func),
    );
  }

  private generateFunctionImplementationBody(
    func: CompilationUnit["functions"][0],
  ): void {
    const params = this.generateFunctionParams(func);
    const retType = this.mapTypeRefToCpp(func.returnType);

    // Helper to emit local variable declarations (VAR/VAR_TEMP) and body
    const emitFunctionBody = (funcName: string) => {
      const savedReferenceScope = this.currentReferenceScope;
      this.currentReferenceScope = functionReferenceScope(func.name);
      try {
        this.emit(
          `    ${retType} ${funcName}_result${this.resultInit(func.returnType, retType, func.resultDefault)};`,
        );
        this.currentFunctionName = func.name;
        this.currentFunctionResultType = func.returnType.name;
        this.currentFunctionResult = func.returnType;
        this.enterScope(func.varBlocks, func.varBlocks, func.name);

        // A VAR_EXTERNAL of a CONFIGURATION global: a local pointer to its GlobalVar, accessed like a PROGRAM's.
        const externalDecls = this.collectFBExternals(func);
        if (externalDecls.length > 0) {
          const ns = this.projectModel
            ? getProjectNamespace(this.projectModel)
            : "strucpp";
          for (const e of externalDecls) {
            this.emit(
              `    GlobalVar<${e.cppType}>* const ${e.name} = &${ns}::${globalCppName(e.name)};`,
            );
          }
        }
        this.programExternals = new Set(
          externalDecls.map((e) => e.name.toUpperCase()),
        );
        this.compositeExternals = new Set(
          externalDecls
            .filter((e) => !isElementaryType(e.typeName))
            .map((e) => e.name.toUpperCase()),
        );

        const outputs = this.emitLocalsAndOutputs(func.varBlocks);
        this.emitSubrangeInputChecks(func.varBlocks);

        if (func.body.length > 0) {
          this.generateStatements(func.body);
        } else if (this.options.sourceComments) {
          this.emit("    // Empty function body");
        }
        if (outputs) this.emit("    }");
        this.exitScope();
        this.programExternals = new Set();
        this.compositeExternals = new Set();
        this.currentFunctionName = undefined;
        this.emit(`    return ${funcName}_result;`);
      } finally {
        this.currentReferenceScope = savedReferenceScope;
      }
    };

    if (this.options.isTestBuild) {
      // Test build: generate _real, dispatch pointer, and wrapper
      // 1. _real implementation (original body with renamed function)
      this.emitLineDirective(func.sourceSpan.startLine);
      const realLine = this.currentLine;
      this.emit(`${retType} ${func.name}_real(${params.join(", ")}) {`);
      emitFunctionBody(func.name);
      this.emit("}");
      this.emitLineReset();
      this.emit("");
      this.recordLineMapping(func.sourceSpan.startLine, realLine);

      // 2. Dispatch pointer (defaults to real implementation)
      this.emit(
        `${retType} (*${func.name}_dispatch)(${params.join(", ")}) = ${func.name}_real;`,
      );
      this.emit("");

      // 3. Wrapper that calls through dispatch pointer
      const paramNames = this.generateFunctionParamNames(func);
      this.emit(`${retType} ${func.name}(${params.join(", ")}) {`);
      this.emit(`    return ${func.name}_dispatch(${paramNames.join(", ")});`);
      this.emit("}");
      this.emit("");
    } else {
      // Production build: normal function
      this.emitLineDirective(func.sourceSpan.startLine);
      const funcImplLine = this.currentLine;
      this.emit(`${retType} ${func.name}(${params.join(", ")}) {`);
      emitFunctionBody(func.name);
      this.emit("}");
      this.emitLineReset();
      this.emit("");
      this.recordLineMapping(func.sourceSpan.startLine, funcImplLine);
    }
  }

  /**
   * Generate function parameter name list (just names, no types).
   */
  private generateFunctionParamNames(
    func: CompilationUnit["functions"][0],
  ): string[] {
    const names: string[] = [];
    for (const block of func.varBlocks) {
      if (
        block.blockType === "VAR_INPUT" ||
        block.blockType === "VAR_IN_OUT" ||
        block.blockType === "VAR_OUTPUT"
      ) {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            names.push(name);
          }
        }
      }
    }
    return names;
  }

  // ===========================================================================
  // Project Model-based Generation (Phase 2.1)
  // ===========================================================================

  /**
   * Generate header declaration for a program from the project model.
   * Handles VAR_EXTERNAL as reference members.
   */
  private generateProgramHeaderFromModel(prog: ProgramDecl): void {
    const className = `Program_${prog.name}`;
    this.memberScope = prog.name;

    // Look up AST program for source spans
    const astProg = this.ast?.programs.find(
      (p) => p.name.toUpperCase() === prog.name.toUpperCase(),
    );

    if (astProg) {
      this.emitHeaderLineDirective(astProg.sourceSpan.startLine);
    }
    const classLine = this.currentHeaderLine;
    this.emitHeader(`class ${className} : public ProgramBase {`);
    this.emitHeader("public:");

    // Map PROGRAM line → class declaration
    if (astProg) {
      this.recordHeaderLineMapping(astProg.sourceSpan.startLine, classLine);
    }

    // Build name→sourceLine lookup from AST for variable mappings
    const varSourceLines = new Map<string, number>();
    if (astProg) {
      for (const block of astProg.varBlocks) {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            varSourceLines.set(name, decl.sourceSpan.startLine);
          }
        }
      }
    }

    // Generate local variable members and collect located variables
    if (prog.varDeclarations.length > 0) {
      this.emitHeader("    // Local variables");
      for (const decl of prog.varDeclarations) {
        const constQualifier =
          decl.isConstant && decl.isInOut !== true ? "const " : "";

        // Use mapTypeRefToCpp so inline ARRAY types (where typeName looks
        // like __INLINE_ARRAY_<T> and the bounds live alongside on the
        // ProjectVarDeclaration) get expanded to Array1D<T, L, U>. Going
        // through mapVarTypeToCpp directly would emit IEC___INLINE_ARRAY_<T>.
        const baseCppType = this.mapTypeRefToCpp({
          name: decl.typeName,
          ...(decl.maxLength !== undefined
            ? { maxLength: decl.maxLength }
            : {}),
          ...(decl.arrayDimensions !== undefined
            ? { arrayDimensions: decl.arrayDimensions }
            : {}),
          ...(decl.elementTypeName !== undefined
            ? { elementTypeName: decl.elementTypeName }
            : {}),
          ...(decl.elementReferenceChain !== undefined
            ? { elementReferenceChain: decl.elementReferenceChain }
            : {}),
          ...(decl.elementMaxLength !== undefined
            ? { elementMaxLength: decl.elementMaxLength }
            : {}),
          ...(decl.referenceKind !== undefined
            ? { referenceKind: decl.referenceKind }
            : {}),
          ...(decl.referenceChain !== undefined
            ? { referenceChain: decl.referenceChain }
            : {}),
        });
        const cppType =
          decl.isInOut === true && !VLA_TYPE_NAME.test(decl.typeName)
            ? `IEC_INOUT<${baseCppType}>`
            : baseCppType;
        const memberName = this.mangleMemberIfNeeded(decl.name, decl.typeName);
        // Map variable ST line → header member line
        const stLine = varSourceLines.get(decl.name);
        if (stLine !== undefined) {
          this.emitHeaderLineDirective(stLine);
        }
        const memberLine = this.currentHeaderLine;
        const init =
          decl.isInOut === true || decl.initialValue !== undefined
            ? ""
            : this.scalarTypeInit({
                name: decl.typeName,
                ...(decl.referenceKind !== undefined
                  ? { referenceKind: decl.referenceKind }
                  : {}),
                ...(decl.arrayDimensions !== undefined
                  ? { arrayDimensions: decl.arrayDimensions }
                  : {}),
              });
        if (decl.address) {
          this.emitHeader(
            `    ${constQualifier}${cppType} ${memberName}${init};  // AT ${decl.address}`,
          );
          // Collect located variable info
          this.collectLocatedVarFromModel(decl, prog.name);
        } else {
          this.emitHeader(
            `    ${constQualifier}${cppType} ${memberName}${init};`,
          );
        }

        if (stLine !== undefined) {
          this.recordHeaderLineMapping(stLine, memberLine);
        }
      }
    }

    // Generate external variable members.
    //
    // A VAR_EXTERNAL reference to a CONFIGURATION VAR_GLOBAL is a pointer to the
    // single canonical GlobalVar<V> (which bundles the value + that global's own
    // mutex). Access goes through the pointer: `g->read()` / `g->write(v)` /
    // `g->with_lock(f)`. The lock is a no-op in the non-threaded build. Same
    // member shape and body code in both builds.
    if (prog.varExternal.length > 0) {
      // VAR_EXTERNAL records carry separate `name`/`typeName`;
      // projectVarToTypeRef + toParamTypeRef + mapTypeRefToCpp resolve the
      // C++ type the same way the constructor params do (must agree).
      const extTypes = prog.varExternal.map((ext) =>
        this.mapTypeRefToCpp(
          this.byRefParamTypeRef(this.projectVarToTypeRef(ext)),
        ),
      );
      this.emitHeader("    // External variables (pointers to shared globals)");
      for (let i = 0; i < prog.varExternal.length; i++) {
        const ext = prog.varExternal[i]!;
        // Every external — scalar or composite — is a pointer to its canonical
        // GlobalVar<V>. Composite globals (struct / array / function-block) can
        // be declared and debugged (the located image + debug table reach them
        // through `.value`); only their in-body ACCESS is currently gated, at
        // the access sites (see compositeExternals), because correct locked
        // field / element / call codegen is a follow-up phase.
        this.emitHeader(
          `    GlobalVar<${extTypes[i]!}>* ${ext.name} = nullptr;`,
        );
      }
    }

    if (astProg) {
      this.emitProgramVarInstMembers(astProg.methods);
    }

    this.emitHeader("");
    // Implicit IEC 61131-3 ENO pin (see generateProgramHeaderDeclaration
    // for the rationale; this is the project-model code path, same shape).
    if (this.declaredEnoType(prog.name) === undefined) {
      this.emitHeader("    // Implicit IEC 61131-3 ENO pin (mirrors EN)");
      this.emitHeader("    IEC_BOOL ENO = true;");
      this.emitHeader("");
    }
    this.emitHeader("    // Constructor");
    if (prog.varExternal.length > 0) {
      // Constructor takes a pointer to each canonical GlobalVar<V> (the
      // configuration owns the storage + mutex; the program just points at it).
      const params = prog.varExternal
        .map((ext) => {
          const cppType = this.mapTypeRefToCpp(
            this.byRefParamTypeRef(this.projectVarToTypeRef(ext)),
          );
          return `GlobalVar<${cppType}>* ${ext.name}_ref`;
        })
        .join(", ");
      this.emitHeader(`    explicit ${className}(${params});`);
    } else {
      this.emitHeader(`    ${className}();`);
    }
    this.emitHeader("");
    this.emitHeader("    // Run program");
    this.emitHeader("    void run() override;");

    // Threaded-runtime override (STRUCPP_THREADED only): this program's slice
    // of the located-vars table, for PROGRAM-LOCAL `VAR AT` only. Shared globals
    // no longer use sync_in/sync_out — VAR_EXTERNAL access goes through the
    // GlobalVar pointer (per-global-mutex locked). `sync_in`/`sync_out` remain
    // reserved no-op vtable slots in ProgramBase for ABI stability; we simply
    // don't override them. Config-scope located globals are copied at the
    // barrier (owned by the configuration), so this range covers only this
    // program's own `VAR AT` declarations.
    const threadedRange = this.locatedRangeForProgram(prog.name);
    if (threadedRange.count > 0) {
      this.emitHeader("");
      this.emitHeader("#ifdef STRUCPP_THREADED");
      this.emitHeader(
        `    void located_range(uint32_t* __off, uint32_t* __cnt) const override { *__off = ${threadedRange.offset}; *__cnt = ${threadedRange.count}; }`,
      );
      this.emitHeader("#endif");
    }

    // No per-program retain members are emitted. Retained leaves are listed
    // once, project-wide, in `generated_debug.cpp`'s `retain_vars[]` — see
    // backend/debug-table-gen.ts and runtime/include/iec_retain.hpp.
    //
    // `getRetainVars` / `getRetainCount` stay as no-op base methods on
    // ProgramBase and are deliberately NOT overridden: the v4 runtime's ABI
    // mirror pins their vtable positions, and renumbering would mis-dispatch
    // run() for any program built against a different version.

    if (astProg) {
      this.emitProgramMethodDeclarations(astProg.methods);
    }

    this.emitHeader("};");
    this.emitHeaderLineReset();
    this.emitHeader("");
  }

  /**
   * Type a PROGRAM's members for its initial values, as its body sees them
   * (a REFERENCE TO member read through). A bare name of a member of an
   * enumeration that is also its value names the value. Returns the undo.
   */
  private withProgramMemberTypes(
    prog: CompilationUnit["programs"][0] | undefined,
  ): () => void {
    const saved = {
      types: this.currentScopeVarTypes,
      refKinds: this.currentScopeVarRefKinds,
      typeRefs: this.currentScopeVarTypeRefs,
    };
    this.currentScopeVarTypes = new Map();
    this.currentScopeVarRefKinds = new Map();
    this.currentScopeVarTypeRefs = new Map();
    for (const block of prog?.varBlocks ?? []) {
      if (block.blockType === "VAR_EXTERNAL") continue;
      for (const decl of block.declarations) {
        for (const n of decl.names) {
          const upper = n.toUpperCase();
          this.currentScopeVarTypes.set(upper, decl.type.name);
          this.currentScopeVarTypeRefs.set(upper, decl.type);
          const kind = decl.type.referenceKind ?? "none";
          if (kind !== "none") this.currentScopeVarRefKinds.set(upper, kind);
        }
      }
    }
    return () => {
      this.currentScopeVarTypes = saved.types;
      this.currentScopeVarRefKinds = saved.refKinds;
      this.currentScopeVarTypeRefs = saved.typeRefs;
    };
  }

  /**
   * Generate implementation for a program from the project model.
   */
  private generateProgramImplementationFromModel(prog: ProgramDecl): void {
    this.withFaultPou(prog.name, prog.name, () =>
      this.generateProgramImplementationFromModelBody(prog),
    );
  }

  private generateProgramImplementationFromModelBody(prog: ProgramDecl): void {
    const savedReferenceScope = this.currentReferenceScope;
    this.currentReferenceScope = programReferenceScope(prog.name);
    this.memberScope = prog.name;
    // Look up AST program for source span
    const astProg = this.ast?.programs.find(
      (p) => p.name.toUpperCase() === prog.name.toUpperCase(),
    );

    // Constructor
    if (prog.varExternal.length > 0) {
      // Same metadata-aware type resolution as the matching declaration
      // in generateProgramHeaderFromModel — must agree byte-for-byte or
      // the linker rejects the definition.
      const params = prog.varExternal
        .map((ext) => {
          const cppType = this.mapTypeRefToCpp(
            this.byRefParamTypeRef(this.projectVarToTypeRef(ext)),
          );
          return `GlobalVar<${cppType}>* ${ext.name}_ref`;
        })
        .join(", ");
      this.emit(`Program_${prog.name}::Program_${prog.name}(${params})`);

      // Initializer list; an initial value naming a VAR_EXTERNAL reads it through the parameter.
      const inits: string[] = [];
      this.programExternals = new Set(
        prog.varExternal.map((ext) => ext.name.toUpperCase()),
      );
      this.compositeExternals = new Set(
        prog.varExternal
          .filter((ext) => !isElementaryType(ext.typeName))
          .map((ext) => ext.name.toUpperCase()),
      );
      this.externalPointerSuffix = "_ref";
      // Members typed as the body sees them (a REFERENCE TO member read through)
      const restore = this.withProgramMemberTypes(astProg);
      const late = this.lateInitialValues(astProg?.varBlocks ?? []);
      for (const decl of prog.varDeclarations) {
        if (decl.isInOut === true) continue;
        const initVal = this.projectVarInitializer(decl);
        if (initVal) {
          // Name the member as `generateProgramHeaderFromModel` declared it —
          // `scale : Scale` is a collision (ST names are case-insensitive) and
          // is declared `SCALE_`, so an initializer list naming `SCALE` does not
          // compile. The FUNCTION_BLOCK constructor already does this.
          const member = this.mangleMemberIfNeeded(decl.name, decl.typeName);
          if (late.has(decl.name.toUpperCase())) {
            late.set(decl.name.toUpperCase(), [member, initVal]);
          } else {
            inits.push(`${member}(${initVal})`);
          }
        }
      }
      restore();
      this.externalPointerSuffix = "";
      this.programExternals = new Set();
      this.compositeExternals = new Set();
      // External globals: bind the pointer member to the canonical GlobalVar<V>
      // passed by the configuration. Identical in both builds.
      const extInits = prog.varExternal.map(
        (ext) => `${ext.name}(${ext.name}_ref)`,
      );
      const combined = [...inits, ...extInits];
      if (combined.length > 0) {
        this.emit(`    : ${combined.join(", ")}`);
      }
      this.emit("{");
      this.emitLateInitialValues(late);

      // Initialize located variable pointers
      this.generateLocatedVarPointerInit(prog.name);
      this.emitProgramFbInit(prog, astProg);

      this.emit("}");
    } else {
      this.emit(`Program_${prog.name}::Program_${prog.name}()`);
      // Initializer list for local variables
      const inits: string[] = [];
      const restore = this.withProgramMemberTypes(astProg);
      const late = this.lateInitialValues(astProg?.varBlocks ?? []);
      for (const decl of prog.varDeclarations) {
        if (decl.isInOut === true) continue;
        const initVal = this.projectVarInitializer(decl);
        if (initVal) {
          // Name the member as `generateProgramHeaderFromModel` declared it —
          // `scale : Scale` is a collision (ST names are case-insensitive) and
          // is declared `SCALE_`, so an initializer list naming `SCALE` does not
          // compile. The FUNCTION_BLOCK constructor already does this.
          const member = this.mangleMemberIfNeeded(decl.name, decl.typeName);
          if (late.has(decl.name.toUpperCase())) {
            late.set(decl.name.toUpperCase(), [member, initVal]);
          } else {
            inits.push(`${member}(${initVal})`);
          }
        }
      }
      restore();
      if (inits.length > 0) {
        this.emit(`    : ${inits.join(", ")}`);
      }
      this.emit("{");
      this.emitLateInitialValues(late);

      // Initialize located variable pointers
      this.generateLocatedVarPointerInit(prog.name);
      this.emitProgramFbInit(prog, astProg);

      this.emit("}");
    }
    this.emit("");
    // PROGRAM line now maps to header class declaration, not constructor

    // Run method
    this.emit(`void Program_${prog.name}::run() {`);
    this.emitForceScope();
    // VAR_EXTERNAL names for this program: body access to these is rewritten to
    // go through the GlobalVar pointer (g->read()/write()/with_lock).
    this.programExternals = new Set(
      prog.varExternal.map((ext) => ext.name.toUpperCase()),
    );
    this.compositeExternals = new Set(
      prog.varExternal
        .filter((ext) => !isElementaryType(ext.typeName))
        .map((ext) => ext.name.toUpperCase()),
    );
    this.currentProgramName = prog.name;
    if (astProg) {
      this.enterScope(astProg.varBlocks);
      this.emitTempResets(astProg.varBlocks);
    }
    if (astProg && astProg.body.length > 0) {
      // Generate statements (Phase 2.8: only ExternalCodePragma; Phase 3+: all statements)
      this.generateStatements(astProg.body);
    } else if (this.options.sourceComments) {
      this.emit("    // Empty program body");
    }
    if (astProg) {
      this.exitScope();
      this.emitLineDirective(astProg.sourceSpan.endLine);
    }
    this.programExternals = new Set();
    this.compositeExternals = new Set();
    this.currentProgramName = undefined;
    const closingBraceLine = this.currentLine;
    this.emit("}");
    this.emitLineReset();
    this.emit("");
    if (astProg) {
      this.recordLineMapping(astProg.sourceSpan.endLine, closingBraceLine);
      this.generateProgramMethodImplementations(astProg, prog.varExternal);
    }
    this.currentReferenceScope = savedReferenceScope;
  }

  /** The FB_init plan of `ast`, which follows the chains of the library FUNCTION_BLOCKs too. */
  protected newFbInitPlan(ast: CompilationUnit): FbInitPlan {
    // The symbol tables resolve a library base in the library its archive
    // records; the flat maps below take the last archive of a name.
    if (this._symbolTables !== undefined) {
      const lookup = symbolTableFbInitLookup(this._symbolTables);
      // The symbol tables resolve a library base in the library its archive
      // records; the flat maps remain a fallback for an archive that was
      // registered with the codegen but not with these tables.
      return new FbInitPlan(ast, {
        block: (name) =>
          lookup.block(name) ??
          this.libraryFbInitBlocks.get(name.toUpperCase()),
        type: (name) =>
          lookup.type(name) ??
          this.libraryTypeDefinitions.get(name.toUpperCase()),
      });
    }
    return new FbInitPlan(ast, {
      block: (upper) => this.libraryFbInitBlocks.get(upper),
      type: (upper) => this.libraryTypeDefinitions.get(upper),
    });
  }

  /** See CodeGenResult.fbInitBlocks; undefined with the feature off. */
  private collectFbInitBlocks(
    ast: CompilationUnit,
  ):
    | Map<string, { method: boolean; members: boolean; reads?: string[] }>
    | undefined {
    const plan = this.fbInitPlan;
    if (!plan) return undefined;
    const blocks = new Map<
      string,
      { method: boolean; members: boolean; reads?: string[] }
    >();
    // The globals whose FB_init runs at start-up: this library's and its dependencies'
    const unitGlobals = new Set<string>();
    for (const block of ast.globalVarBlocks) {
      for (const decl of block.declarations) {
        const stored = plan.storedInstance(decl.type);
        if (stored !== undefined && plan.needs(stored.name)) {
          for (const n of decl.names) unitGlobals.add(n.toUpperCase());
        }
      }
    }
    const isFbInitGlobal = (upper: string): boolean => {
      if (unitGlobals.has(upper)) return true;
      const sym = this._symbolTables?.globalScope.lookup(upper);
      return sym?.kind === "variable" && sym.libraryFbInit === true;
    };
    const library = symbolTableCreationBlock(this._symbolTables);
    const libraryType = symbolTableFbInitLookup(this._symbolTables).type;
    for (const fb of ast.functionBlocks) {
      const method = ownFbInit(fb) !== undefined;
      const members = plan.needsMembers(fb);
      const reads = creationFbInitReads(
        ast,
        {
          kind: "TypeReference",
          sourceSpan: fb.sourceSpan,
          name: fb.name,
          isReference: false,
          referenceKind: "none",
        },
        undefined,
        isFbInitGlobal,
        library,
        libraryType,
      ).map((r) => r.toUpperCase());
      if (method || members || reads.length > 0) {
        blocks.set(fb.name.toUpperCase(), {
          method,
          members,
          ...(reads.length > 0 ? { reads } : {}),
        });
      }
    }
    // A TYPE (a STRUCT, an alias, an ARRAY): what creating one reads (manifest type `fbInitReads`)
    for (const t of ast.types) {
      const reads = creationFbInitReads(
        ast,
        {
          kind: "TypeReference",
          sourceSpan: t.sourceSpan,
          name: t.name,
          isReference: false,
          referenceKind: "none",
        },
        undefined,
        isFbInitGlobal,
        library,
        libraryType,
      ).map((r) => r.toUpperCase());
      if (reads.length > 0) {
        blocks.set(t.name.toUpperCase(), {
          method: false,
          members: false,
          reads,
        });
      }
    }
    return blocks;
  }

  /** The nearest FB of `name`'s chain (itself first) that declares `__fb_init_members`. */
  private fbInitMembersOwner(
    name: string,
  ): CompilationUnit["functionBlocks"][0] | undefined {
    const plan = this.fbInitPlan;
    if (!plan) return undefined;
    return fbChain(plan.chainFbs, name)
      .reverse()
      .find((fb) => plan.needsMembers(fb));
  }

  /** One VAR_INPUT block with the FB_init inputs of `name`'s chain (see fbInitInputs). */
  private fbInitInputBlock(name: string): VarBlock {
    const declarations = this.fbInitPlan
      ? fbInitInputs(this.fbInitPlan.chainFbs, name)
      : [];
    return {
      kind: "VarBlock",
      sourceSpan:
        this.fbInitPlan?.chainFbs.get(name.toUpperCase())?.sourceSpan ??
        this.ast!.sourceSpan,
      blockType: "VAR_INPUT",
      isConstant: false,
      isRetain: false,
      isNonRetain: false,
      declarations,
    };
  }

  /** C++ parameter list of `fb`'s `__fb_init_members`: its chain's FB_init inputs. */
  private fbInitMembersParams(
    fb: CompilationUnit["functionBlocks"][0],
  ): string {
    return this.fbInitInputBlock(fb.name)
      .declarations.map(
        (d) => `${this.mapTypeRefToCpp(d.type)} ${d.names[0] ?? ""}`,
      )
      .join(", ");
  }

  /**
   * C++ statements that run the start-up work of instance `cppName` declared
   * by `decl`: its members' FB_init, then each FB_init of its chain, base
   * first, with the flags FALSE and the init arguments by name. An array
   * runs it per element, row-major.
   */
  protected fbInitInstanceLines(
    decl: VarDeclaration,
    cppName: string,
  ): string[] {
    const plan = this.fbInitPlan;
    if (!plan || !this.ast) return [];
    const stored = plan.storedInstance(decl.type);
    const fb = stored
      ? plan.chainFbs.get(stored.name.toUpperCase())
      : undefined;
    if (!stored || !fb || !plan.needs(fb.name)) return [];
    // The omitted outputs of calls in the arguments are declared before them
    const temps: string[] = [];
    const savedFrame = this.outputTempFrame;
    this.outputTempFrame = temps;
    try {
      const body = this.fbInitCallLines(
        decl,
        stored.dims > 0 ? "__e" : cppName,
        fb.name,
        plan,
      );
      if (stored.dims === 0) return [...temps, ...body];
      return [
        `::strucpp::for_each_element(${cppName}, [&](${fb.name}& __e) {`,
        ...[...temps, ...body].map((line) => `    ${line}`),
        "});",
      ];
    } finally {
      this.outputTempFrame = savedFrame;
    }
  }

  /** The FB_init calls on `target`, an instance of block `fbName` declared by `decl`. */
  private fbInitCallLines(
    decl: VarDeclaration,
    target: string,
    fbName: string,
    plan: NonNullable<typeof this.fbInitPlan>,
  ): string[] {
    const body: string[] = [];
    const span = decl.fbInitSpan ?? decl.sourceSpan;
    const named = (decl.fbInitArguments ?? []).filter(
      (a) => a.name !== undefined && !a.isOutput,
    );
    const membersOwner = this.fbInitMembersOwner(fbName);
    if (membersOwner) {
      const inputs = this.fbInitInputBlock(membersOwner.name);
      const names = new Set(
        inputs.declarations.map((d) => (d.names[0] ?? "").toUpperCase()),
      );
      const values = this.bindArgumentsByName(
        [inputs],
        named.filter((a) => names.has((a.name ?? "").toUpperCase())),
        `the FB_init inputs of '${membersOwner.name}'`,
        span,
      );
      body.push(`${target}.__fb_init_members(${values.join(", ")});`);
    }
    for (const { fb: owner, method } of fbInitChain(plan.chainFbs, fbName)) {
      const args: Argument[] = FB_INIT_FLAGS.map((flag) => ({
        kind: "Argument",
        sourceSpan: span,
        name: flag,
        isOutput: false,
        value: {
          kind: "LiteralExpression",
          sourceSpan: span,
          literalType: "BOOL",
          value: false,
          rawValue: "FALSE",
        },
      }));
      for (const arg of named) {
        if (fbInitInput(method, (arg.name ?? "").toUpperCase())) args.push(arg);
      }
      const values = this.bindArgumentsByName(
        method.varBlocks,
        args,
        `method '${method.name}'`,
        span,
      );
      body.push(
        `${target}.${owner.name}::${this.methodCppName(owner.name, method.name)}(${values.join(", ")});`,
      );
    }
    return body;
  }

  /**
   * Header: the start-up work (FB_init) of the global instances created in
   * stage `at` (see planGlobals), in declaration order, run once right after
   * them so a later stage's globals see their initialized state.
   */
  private emitFbInitSegment(ast: CompilationUnit, at: number): void {
    // A library's globals: its own function (emitLibraryGlobalsFbInit), which the program runs
    if (!this.fbInitPlan || this.options.emitChunkMarkers === true) return;
    const { segment } = this.planGlobals(ast);
    // The libraries' global instances first, a library after those it depends on
    const lines: string[] = at === 2 ? this.libraryGlobalsFbInitCalls() : [];
    for (const block of ast.globalVarBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          if (segment.get(name.toUpperCase()) !== at) continue;
          lines.push(...this.fbInitInstanceLines(decl, globalCppName(name)));
        }
      }
    }
    if (lines.length === 0) return;
    this.emitHeader(
      "// Start-up FB_init of the global instances above, run once after them",
    );
    this.emitHeader(`inline const bool __fb_init_segment${at} = [] {`);
    for (const line of lines) this.emitHeader(`    ${line}`);
    this.emitHeader("    return true;");
    this.emitHeader("}();");
    this.emitHeader("");
  }

  /**
   * A library compile: collect the FB_init work of global instance `name`
   * for {@link emitLibraryGlobalsFbInit} (manifest `fbInit` of the global).
   */
  private emitLibraryGlobalFbInit(
    decl: VarDeclaration,
    name: string,
    cppName: string,
    library: string | undefined,
  ): void {
    if (!this.fbInitPlan || this.options.emitChunkMarkers !== true) return;
    if (library === undefined) return;
    const lines = this.fbInitInstanceLines(decl, cppName);
    if (lines.length === 0) return;
    const upper = name.toUpperCase();
    this.fbInitGlobals.add(upper);
    const list = this.libraryGlobalFbInitLines.get(library) ?? [];
    let event = list.find((e) => e.name === upper);
    if (event === undefined) {
      event = { name: upper, lines: [], deferred: false, before: [] };
      list.push(event);
    }
    event.lines.push(...lines);
    this.libraryGlobalFbInitLines.set(library, list);
  }

  /**
   * Order one library's start-up events after the earlier events their
   * FB_init reads or deferred initializer assignments need; independent
   * events keep their insertion order.
   */
  private libraryGlobalFbInitOrder(
    events: ReadonlyArray<{
      name: string;
      lines: string[];
      deferred: boolean;
      before: string[];
    }>,
  ): string[] {
    const at = new Map(events.map((e, i) => [e.name, i] as const));
    const reads = this.globalPlan?.fbInitReads ?? new Map<string, string[]>();
    const creation =
      this.globalPlan?.creationReads ?? new Map<string, string[]>();
    const argumentReads =
      this.globalPlan?.initArgumentReads ?? new Map<string, string[]>();
    const argumentGlobals =
      this.globalPlan?.initArgumentGlobals ?? new Map<string, string[]>();
    const deferred = this.globalPlan?.deferredLibraryGlobals ?? new Set();
    const after: number[][] = events.map(() => []);
    const add = (dep: string, i: number): void => {
      const from = at.get(dep.toUpperCase());
      if (from !== undefined && from !== i) after[i]!.push(from);
    };
    events.forEach((event, i) => {
      if (event.deferred) {
        for (const before of event.before) add(before, i);
        for (const read of creation.get(event.name) ?? []) add(read, i);
      }
      for (const read of reads.get(event.name) ?? []) add(read, i);
      for (const read of argumentReads.get(event.name) ?? []) {
        if (deferred.has(read.toUpperCase())) add(read, i);
      }
      for (const read of argumentGlobals.get(event.name) ?? []) {
        if (deferred.has(read.toUpperCase())) add(read, i);
      }
    });
    const lines: string[] = [];
    const done = new Set<number>();
    const visiting = new Set<number>();
    const visit = (i: number): void => {
      if (done.has(i) || visiting.has(i)) return;
      visiting.add(i);
      for (const dep of after[i] ?? []) visit(dep);
      visiting.delete(i);
      done.add(i);
      lines.push(...events[i]!.lines);
    };
    events.forEach((_, i) => visit(i));
    return lines;
  }

  /**
   * A library compile: emit the function chunk that runs the library's global
   * FB_init work and deferred initializer assignments in event order. A
   * program calls it from its start-up segment once every global exists.
   */
  private emitLibraryGlobalsFbInit(): void {
    if (this.libraryGlobalFbInitLines.size === 0) return;
    const emit = (library: string): void => {
      const events = this.libraryGlobalFbInitLines.get(library);
      if (events === undefined || events.length === 0) return;
      const lines = this.libraryGlobalFbInitOrder(events);
      if (lines.length > 0) this.emitLibraryGlobalsFbInitChunk(library, lines);
    };
    const group = this.options.libraryGroupLibraries;
    if (group !== undefined && group.length > 0) {
      for (const library of group) emit(library);
      return;
    }
    const library = this.options.libraryName;
    if (library === undefined) return;
    emit(library);
  }

  /** One library's global FB_init function chunk. */
  private emitLibraryGlobalsFbInitChunk(
    library: string,
    lines: readonly string[],
  ): void {
    this.emittedLibraryGlobalsFbInitLibraries.push(library);
    const name = libraryGlobalsFbInitName(library);
    this.emitHeaderChunkMarker("begin", "function", name);
    this.emitHeader(
      "// Start-up FB_init of this library's global instances; the program's start-up runs it",
    );
    this.emitHeader(`inline void ${name}() {`);
    for (const line of lines) {
      this.emitHeader(`    ${line}`);
    }
    this.emitHeader("}");
    this.emitHeaderChunkMarker("end", "function", name);
  }

  /**
   * The calls of the libraries' global FB_init functions the program emits
   * (libraryGlobalsFbInitName), a library after those it depends on, then in
   * load order; refuses an emitted global instance whose FB_init work its
   * archive does not run.
   */
  private libraryGlobalsFbInitCalls(): string[] {
    const byName = new Map(
      this.methodArchives.map((a) => [a.manifest.name, a] as const),
    );
    const ordered: StlibArchive[] = [];
    const seen = new Set<StlibArchive>();
    const visit = (archive: StlibArchive): void => {
      if (seen.has(archive)) return;
      seen.add(archive);
      for (const dep of archive.dependencies ?? []) {
        const found = byName.get(dep.name);
        if (found !== undefined) visit(found);
      }
      ordered.push(archive);
    };
    for (const archive of this.methodArchives) visit(archive);
    const emitted = new Map(
      this.libraryEmissions.map((e) => [e.archive.manifest.name, e] as const),
    );
    const calls: string[] = [];
    for (const archive of ordered) {
      const reachable = emitted.get(archive.manifest.name)?.reachable;
      if (reachable === undefined) continue;
      // A global not emitted runs nothing: an older archive's is no matter
      for (const global of archive.manifest.globals ?? []) {
        if (
          reachable.has(global.name.toUpperCase()) ||
          (global.cppName !== undefined &&
            reachable.has(global.cppName.toUpperCase()))
        ) {
          this.checkLibraryGlobalFbInit(archive, global);
        }
      }
      const name = libraryGlobalsFbInitName(archive.manifest.name);
      if (reachable.has(name)) calls.push(`${name}();`);
    }
    return calls;
  }

  /**
   * A loaded library's global instance whose FB_init work its archive does
   * not run (an older compiler, or built with the feature off): an error,
   * the work cannot run.
   */
  private checkLibraryGlobalFbInit(
    archive: StlibArchive,
    global: NonNullable<StlibArchive["manifest"]["globals"]>[number],
  ): void {
    if (!this.fbInitPlan || !this.ast) return;
    if (global.fbInit === true) return;
    if ((global.referenceKind ?? "none") !== "none") return;
    // The symbol tables know what an archive leaves out; the stubs do not
    this.fbInitCheckPlan ??=
      this._symbolTables !== undefined
        ? new FbInitPlan(this.ast, symbolTableFbInitLookup(this._symbolTables))
        : this.fbInitPlan;
    const plan = this.fbInitCheckPlan;
    const unrecorded =
      plan.unrecordedWork(global.type) ??
      (plan.needs(global.type) ? "" : undefined);
    if (unrecorded === undefined) return;
    const why =
      unrecorded !== ""
        ? unrecorded
        : `library '${archive.manifest.name}' does not run it`;
    this.codegenErrors.push({
      message: `FB_init of the global '${global.name}' of library '${archive.manifest.name}' cannot run: ${why}; rebuild the library with this compiler and the feature fb_init`,
    });
  }

  /** Program constructor body: the FB_init of the program's instances. */
  private emitProgramFbInit(
    prog: ProgramDecl,
    astProg: CompilationUnit["programs"][0] | undefined,
  ): void {
    this.withFaultPou(prog.name, prog.name, () =>
      this.emitProgramFbInitBody(prog, astProg),
    );
  }

  private emitProgramFbInitBody(
    prog: ProgramDecl,
    astProg: CompilationUnit["programs"][0] | undefined,
  ): void {
    if (!this.fbInitPlan) return;
    if (!astProg) return;
    const savedExternals = this.programExternals;
    const savedComposite = this.compositeExternals;
    this.programExternals = new Set(
      prog.varExternal.map((ext) => ext.name.toUpperCase()),
    );
    this.compositeExternals = new Set(
      prog.varExternal
        .filter((ext) => !isElementaryType(ext.typeName))
        .map((ext) => ext.name.toUpperCase()),
    );
    this.currentProgramName = prog.name;
    this.memberScope = prog.name;
    this.enterScope(astProg.varBlocks);
    try {
      for (const block of astProg.varBlocks) {
        if (!INSTANCE_BLOCKS.has(block.blockType)) continue;
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            const member = this.mangleMemberIfNeeded(name, decl.type.name);
            for (const line of this.fbInitInstanceLines(decl, member)) {
              this.emit(`    ${line}`);
            }
          }
        }
      }
    } finally {
      this.exitScope();
      this.programExternals = savedExternals;
      this.compositeExternals = savedComposite;
      this.currentProgramName = undefined;
    }
  }

  /**
   * Emit configuration VAR_GLOBALs as file-scope `inline GlobalVar<V>`
   * singletons — one per unique name — instead of configuration-class members.
   *
   * File scope makes the single canonical storage (value + its own mutex)
   * reachable from every POU regardless of nesting: a program keeps receiving a
   * `GlobalVar<V>*` via the configuration constructor (which now hands over the
   * file-scope address), and a function block binds its VAR_EXTERNAL pointer
   * straight to `&<ns>::<name>` in its own constructor — no pointer threading
   * through containers. Must run before the FB/program/config classes so their
   * bodies can name the globals. Also registers located VAR_GLOBALs so the
   * runtime binds them to the I/O image.
   */
  /** C++ name of the one shared instance of a reached PROGRAM. */
  protected sharedProgramInstance(name: string): string {
    return `__program_${name}`;
  }

  /** The shared instance a variable of type `typeName` binds to, when that is a reached PROGRAM. */
  sharedInstanceOfType(typeName: string): string | undefined {
    const upper = typeName.toUpperCase();
    return this.reachedPrograms.has(upper)
      ? this.sharedProgramInstance(upper)
      : undefined;
  }

  /**
   * Constructor arguments of a PROGRAM instance declared outside a CONFIGURATION
   * (a test variable): the CONFIGURATION globals its VAR_EXTERNALs reach.
   */
  programInstanceArgs(typeName: string): string | undefined {
    const upper = typeName.toUpperCase();
    const prog = this.ast?.programs.find((p) => p.name.toUpperCase() === upper);
    if (!prog) return undefined;
    const externals = this.collectFBExternals(prog);
    if (externals.length === 0) return undefined;
    return externals
      .map((e) => `&strucpp::${globalCppName(e.name)}`)
      .join(", ");
  }

  /** The reached PROGRAM `name` names when no local variable shadows it. */
  protected reachedProgramNamed(name: string): string | undefined {
    const upper = name.toUpperCase();
    if (!this.reachedPrograms.has(upper)) return undefined;
    if (this.currentScopeVarTypes.has(upper)) return undefined;
    return (
      this.ast?.programs.find((p) => p.name.toUpperCase() === upper)?.name ??
      upper
    );
  }

  /** A reached PROGRAM's shared instance waits when its VAR_EXTERNAL binds a file-scope global. */
  private programSharedInstanceWaitsForGlobals(
    programName: string,
    externals: readonly { name: string }[],
    ast: CompilationUnit,
  ): boolean {
    if (!this.reachedPrograms.has(programName.toUpperCase())) return false;
    if (externals.length === 0) return false;
    const fileGlobals = new Set<string>();
    for (const block of ast.globalVarBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) fileGlobals.add(name.toUpperCase());
      }
    }
    return externals.some((ext) => fileGlobals.has(ext.name.toUpperCase()));
  }

  /**
   * Header: the one instance of a PROGRAM reached by name from another POU.
   * An inline object in the header is initialised before any later static
   * of every TU that includes it (the runtime's configuration, a harness),
   * and its address is a constant the debug table can take.
   */
  private emitSharedProgramInstance(
    name: string,
    externals: readonly { name: string }[],
  ): void {
    if (!this.reachedPrograms.has(name.toUpperCase())) return;
    const args = externals
      .map((ext) => `&${globalCppName(ext.name)}`)
      .join(", ");
    this.emitHeader(
      `// The one instance of PROGRAM ${name}, reached by name from other POUs`,
    );
    this.emitHeader(
      `inline Program_${name} ${this.sharedProgramInstance(name)}${args ? `(${args})` : ""};`,
    );
    this.emitHeader("");
  }

  /**
   * Forward-declare every interface, function block, program and configuration
   * class. Emitted twice: once ahead of the user-defined types, which may name a
   * function block, and once in the usual forward-declaration block.
   */
  private emitPouForwardDeclarations(ast: CompilationUnit): void {
    for (const iface of ast.interfaces) {
      this.emitHeader(`class ${iface.name};`);
    }
    for (const fb of ast.functionBlocks) {
      this.emitHeader(`class ${fb.name};`);
    }
    for (const prog of ast.programs) {
      this.emitHeader(`class Program_${prog.name};`);
    }
    for (const config of ast.configurations) {
      this.emitHeader(`class Configuration_${config.name};`);
    }
    if (
      ast.interfaces.length > 0 ||
      ast.functionBlocks.length > 0 ||
      ast.programs.length > 0 ||
      ast.configurations.length > 0
    ) {
      this.emitHeader("");
    }
  }

  /** One CONFIGURATION global's file-scope storage. */
  private emitConfigurationGlobal(gvar: ProjectVarDeclaration): void {
    const typeRef = this.projectVarToTypeRef(gvar);
    const cppType = this.mapTypeRefToCpp(typeRef);
    // GlobalVar's initialising constructor is a template
    // (`template<typename T> explicit GlobalVar(T)`), so a bare braced list
    // has nothing to deduce from - name the type for aggregate initialisers
    // (array literals) and pass everything else straight through. A direct
    // interface initializer is wrapped first: the by-value constructor
    // parameter would otherwise bind the interface to that local copy.
    const rawInit = this.withInitializerTemps(
      this.mapTypeRefToCpp(this.projectVarToTypeRef(gvar)),
      () => this.projectVarInitializer(gvar) ?? "",
    );
    const directInterface =
      rawInit !== "" &&
      (typeRef.referenceKind ?? "none") === "none" &&
      typeRef.arrayDimensions === undefined &&
      this.isInterfaceType(typeRef.name);
    const initVal =
      rawInit === ""
        ? ""
        : directInterface
          ? `static_cast<${cppType}>(${rawInit})`
          : rawInit.startsWith("{")
            ? `${cppType}${rawInit}`
            : rawInit;
    // Must stay a real object — generated_debug.cpp takes `&name` into PROGMEM.
    this.emitHeader(
      `inline GlobalVar<${cppType}> ${globalCppName(gvar.name)}{${initVal}};`,
    );

    // A located VAR_GLOBAL (`AT %IX/%QX/%MW ...`) enters the located-vars
    // descriptor so the runtime binds it to the I/O image. Owner "@config"
    // (not a real program) keeps it out of every program's located_range.
    if (gvar.address) {
      this.collectLocatedVarFromModel(
        {
          name: gvar.name,
          typeName: gvar.typeName,
          address: gvar.address,
          // Carried through so a located ARRAY global expands to one
          // descriptor per element rather than binding only its first.
          arrayDimensions: gvar.arrayDimensions,
        },
        "@config",
      );
    }
  }

  /**
   * Generate header declaration for a configuration from the project model.
   */
  private generateConfigurationHeaderFromModel(
    config: ConfigurationDecl,
  ): void {
    this.emitHeader(
      `class Configuration_${config.name} : public ConfigurationInstance {`,
    );
    this.emitHeader("public:");

    // VAR_GLOBALs are emitted as file-scope singletons (see
    // emitFileScopeGlobals), not configuration-class members, so every POU can
    // reach them. Nothing to declare inside the class here.

    // Generate program instance members
    const allInstances = this.collectProgramInstances(config);
    if (allInstances.length > 0) {
      this.emitHeader("    // Program instances");
      for (const inst of allInstances) {
        // A reached program's instance is the shared one, held by reference.
        const ref = this.reachedPrograms.has(inst.programType.toUpperCase())
          ? "&"
          : "";
        this.emitHeader(
          `    Program_${inst.programType}${ref} ${inst.instanceName};`,
        );
      }
      this.emitHeader("");
    }

    // Generate task and resource storage
    const taskCount = this.countTasks(config);
    const resourceCount = config.resources.length;
    if (taskCount > 0) {
      this.emitHeader("    // Task storage");
      this.emitHeader(`    TaskInstance tasks_storage[${taskCount}];`);
      this.emitHeader(
        `    ProgramBase* task_programs_storage[${allInstances.length > 0 ? allInstances.length : 1}];`,
      );
    }
    if (resourceCount > 0) {
      this.emitHeader("    // Resource storage");
      this.emitHeader(
        `    ResourceInstance resources_storage[${resourceCount}];`,
      );
    }
    this.emitHeader("");

    // Constructor
    this.emitHeader("    // Constructor");
    this.emitHeader(`    Configuration_${config.name}();`);
    this.emitHeader("");

    // ConfigurationInstance interface
    this.emitHeader("    // ConfigurationInstance interface");
    this.emitHeader("    const char* get_name() const override;");
    this.emitHeader("    ResourceInstance* get_resources() override;");
    this.emitHeader("    size_t get_resource_count() const override;");

    this.emitHeader("};");
    this.emitHeader("");
  }

  /**
   * Generate implementation for a configuration from the project model.
   */
  private generateConfigurationImplementationFromModel(
    config: ConfigurationDecl,
  ): void {
    const allInstances = this.collectProgramInstances(config);

    // Constructor
    this.emit(`Configuration_${config.name}::Configuration_${config.name}()`);

    // Initializer list
    const inits: string[] = [];

    // VAR_GLOBALs self-initialize at file scope (see emitFileScopeGlobals), so
    // there's nothing to init here.

    // Initialize program instances (with external variable references).
    // `&${ext.name}` now resolves to the file-scope global (the class no longer
    // shadows it with a member), so programs receive the same canonical pointer.
    for (const inst of allInstances) {
      const prog = this.projectModel?.programs.get(
        inst.programType.toUpperCase(),
      );
      if (prog && this.reachedPrograms.has(prog.name.toUpperCase())) {
        inits.push(
          `${inst.instanceName}(${this.sharedProgramInstance(prog.name)})`,
        );
      } else if (prog && prog.varExternal.length > 0) {
        // Pass a pointer to each canonical GlobalVar<V> member.
        const args = prog.varExternal
          .map((ext) => `&${globalCppName(ext.name)}`)
          .join(", ");
        inits.push(`${inst.instanceName}(${args})`);
      } else {
        inits.push(`${inst.instanceName}()`);
      }
    }

    if (inits.length > 0) {
      this.emit(`    : ${inits.join(",")}`);
    }
    this.emit("{");

    // Wire up tasks and resources
    if (this.options.sourceComments) {
      this.emit("    // Wire up tasks and resources");
    }

    let taskIndex = 0;
    let programIndex = 0;
    let resourceIndex = 0;

    for (const resource of config.resources) {
      const resourceTaskStart = taskIndex;

      for (const task of resource.tasks) {
        const taskProgramStart = programIndex;

        // Store program pointers for this task
        for (const inst of task.programInstances) {
          this.emit(
            `    task_programs_storage[${programIndex}] = &${inst.instanceName};`,
          );
          programIndex++;
        }

        // Initialize task
        const intervalNs = task.interval?.nanoseconds ?? 0;
        const priority = task.priority ?? 0;
        const programCount = task.programInstances.length;
        this.emit(
          `    tasks_storage[${taskIndex}] = TaskInstance("${task.name}", ${intervalNs}LL, ${priority}, &task_programs_storage[${taskProgramStart}], ${programCount});`,
        );
        taskIndex++;
      }

      // Initialize resource
      const taskCount = resource.tasks.length;
      this.emit(
        `    resources_storage[${resourceIndex}] = ResourceInstance("${resource.name}", "${resource.processor}", &tasks_storage[${resourceTaskStart}], ${taskCount});`,
      );
      resourceIndex++;
    }

    // #172: bind located VAR_GLOBAL descriptor pointers to the canonical
    // storage (through the GlobalVar<V> wrapper's `.value`). The runtime copies
    // the I/O image to/from these pointers (locking each global's mutex on the
    // threaded path).
    this.generateLocatedVarPointerInit("@config", "    ", ".value");

    this.emit("}");
    this.emit("");

    // get_name()
    this.emit(`const char* Configuration_${config.name}::get_name() const {`);
    this.emit(`    return "${config.name}";`);
    this.emit("}");
    this.emit("");

    // get_resources()
    this.emit(
      `ResourceInstance* Configuration_${config.name}::get_resources() {`,
    );
    this.emit("    return resources_storage;");
    this.emit("}");
    this.emit("");

    // get_resource_count()
    this.emit(
      `size_t Configuration_${config.name}::get_resource_count() const {`,
    );
    this.emit(`    return ${config.resources.length};`);
    this.emit("}");
    this.emit("");
  }

  /**
   * Generate header declaration for a configuration from AST (fallback).
   */
  private generateConfigurationHeaderDeclaration(
    config: CompilationUnit["configurations"][0],
  ): void {
    this.emitHeader(
      `class Configuration_${config.name} : public ConfigurationInstance {`,
    );
    this.emitHeader("public:");

    // Generate VAR_GLOBAL members
    for (const block of config.varBlocks) {
      if (block.blockType === "VAR_GLOBAL") {
        this.emitHeader("    // VAR_GLOBAL variables");
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            this.emitHeader(
              `    ${this.mapTypeRefToCpp(decl.type)} ${name}${this.scalarTypeInit(decl.type)};`,
            );
          }
        }
      }
    }

    this.emitHeader("");
    this.emitHeader("    // Constructor");
    this.emitHeader(`    Configuration_${config.name}();`);
    this.emitHeader("");
    this.emitHeader("    // ConfigurationInstance interface");
    this.emitHeader("    const char* get_name() const override;");
    this.emitHeader("    ResourceInstance* get_resources() override;");
    this.emitHeader("    size_t get_resource_count() const override;");
    this.emitHeader("};");
    this.emitHeader("");
  }

  /**
   * Generate implementation for a configuration from AST (fallback).
   */
  private generateConfigurationImplementation(
    config: CompilationUnit["configurations"][0],
  ): void {
    this.emit(`Configuration_${config.name}::Configuration_${config.name}() {`);
    this.emit("    // Initialize configuration");
    this.emit("}");
    this.emit("");

    this.emit(`const char* Configuration_${config.name}::get_name() const {`);
    this.emit(`    return "${config.name}";`);
    this.emit("}");
    this.emit("");

    this.emit(
      `ResourceInstance* Configuration_${config.name}::get_resources() {`,
    );
    this.emit("    return nullptr;");
    this.emit("}");
    this.emit("");

    this.emit(
      `size_t Configuration_${config.name}::get_resource_count() const {`,
    );
    this.emit("    return 0;");
    this.emit("}");
    this.emit("");
  }

  // ===========================================================================
  // Statement Generation (Phase 2.8+)
  // ===========================================================================

  /**
   * Generate code for a statement.
   */
  protected generateStatement(stmt: Statement, indent: string = "    "): void {
    // A shared reference reached twice: its binding is read once, before the statement
    if (
      !this.hoistingSharedReads &&
      stmt.kind !== "RefAssignStatement" &&
      !this.isCompoundStatement(stmt)
    ) {
      const names = this.sharedReferencesReadTwice(stmt);
      const members = this.memberReferencesReadTwice(stmt);
      const indices = this.sharedIndicesUnderLock(stmt);
      if (names.length > 0 || members.length > 0 || indices.length > 0) {
        const inner = indent + this.options.indent;
        this.emit(`${indent}{`);
        for (const name of names) {
          const tmp = `__grb_${this.tempVarCounter++}`;
          this.emit(
            `${inner}auto ${tmp} = ${this.externalPointer(name)}->read();`,
          );
          this.sharedReferenceBindings.set(name.toUpperCase(), tmp);
        }
        // `gs.r := gs.r + 1`: a member reference's binding read once
        for (const decl of this.hoistMemberReferences(members)) {
          this.emit(`${inner}${decl}`);
        }
        // Read before the lock is taken: a lock taken inside another's could
        // deadlock against a task taking them the other way round
        const snapshot = (ix: Expression): void => {
          const tmp = `__gri_${this.tempVarCounter++}`;
          this.emit(
            `${inner}const auto ${tmp} = strucpp::iec_snapshot(${this.generateExpression(ix)});`,
          );
          this.argumentSnapshots.set(ix, tmp);
        };
        // A value run before the target's indices (see indicesReadByBoundArguments) still is
        const valueFirst =
          stmt.kind === "AssignmentStatement" &&
          this.indicesReadByBoundArguments(stmt) === "value first";
        let value: Expression | undefined;
        if (valueFirst) {
          const inValue = (ix: Expression): boolean => {
            let found = false;
            walkAST(stmt.value, (n) => {
              if (n === ix) found = true;
              return found ? false : undefined;
            });
            return found;
          };
          indices.filter(inValue).forEach(snapshot);
          value = stmt.value;
          const tmp = `__asv_${this.tempVarCounter++}`;
          this.emit(
            `${inner}const auto ${tmp} = strucpp::iec_snapshot(${this.generateExpression(value)});`,
          );
          this.argumentSnapshots.set(value, tmp);
          indices.filter((ix) => !inValue(ix)).forEach(snapshot);
        } else {
          indices.forEach(snapshot);
        }
        this.hoistingSharedReads = true;
        try {
          this.generateStatement(stmt, inner);
        } finally {
          this.hoistingSharedReads = false;
          this.sharedReferenceBindings.clear();
          this.memberReferenceBindings.clear();
          for (const ix of indices) this.argumentSnapshots.delete(ix);
          if (value !== undefined) this.argumentSnapshots.delete(value);
        }
        this.emit(`${indent}}`);
        return;
      }
    }
    this.currentStatementIndent = indent;
    this.emitLineDirective(stmt.sourceSpan.startLine);
    const cppStartLine = this.currentLine;
    // Arguments passed by copy (see globalInOutArgs): copy-in before the
    // statement (or around the call in a compound statement's header),
    // copy-out after it. In-out bindings of shared globals are per statement.
    const outerCopyOuts = this.pendingGlobalCopyOuts;
    this.pendingGlobalCopyOuts = [];
    const outerBinds = new Set(this.inOutBindExprs);
    let hoisted: VariableExpression[] = [];
    let wrapped: Expression[] = [];
    let ordered: Expression[] = [];
    if (this.isCompoundStatement(stmt)) {
      wrapped = this.registerGlobalInOutCallWraps(stmt);
      ordered = this.registerEvaluationOrder(stmt, [], true).ordered;
    } else {
      const calls = this.findGlobalInOutCalls(stmt);
      const order = this.registerEvaluationOrder(stmt, calls, false);
      wrapped = order.wrapped;
      ordered = order.ordered;
      const rest = calls.filter(({ call }) => !wrapped.includes(call));
      hoisted = this.hoistGlobalInOutCopies(
        indent,
        rest,
        this.enDeferredCall(stmt),
      );
    }
    // Hoisted copy-ins open a block (see hoistGlobalInOutCopies): the
    // statement and its copy-outs go one level in, and the block closes after.
    const outerIndent = indent;
    if (hoisted.length > 0) {
      indent = indent + this.options.indent;
      this.currentStatementIndent = indent;
    }
    // Compound statements handle their own line mappings internally
    let isCompound = false;
    switch (stmt.kind) {
      case "AssignmentStatement":
        if (this.targetReadsCopiedRoot(stmt.target, hoisted)) {
          // A bit or element target naming a by-copy argument: its indices,
          // its value, the copy-outs, then the store
          const indices =
            stmt.target.kind === "VariableExpression"
              ? this.accessSteps(stmt.target).flatMap((st) =>
                  st.kind === "subscript"
                    ? st.indices.filter((ix) => !this.isConstantExpression(ix))
                    : [],
                )
              : [];
          for (const ix of indices) {
            const ixName = `__asi_${this.tempVarCounter++}`;
            this.emit(
              `${indent}const auto ${ixName} = strucpp::iec_snapshot(${this.generateExpression(ix)});`,
            );
            this.argumentSnapshots.set(ix, ixName);
          }
          const name = `__asv_${this.tempVarCounter++}`;
          this.emit(
            `${indent}const auto ${name} = strucpp::iec_snapshot(${this.generateExpression(stmt.value)});`,
          );
          this.flushGlobalCopyOuts(indent);
          this.argumentSnapshots.set(stmt.value, name);
          try {
            this.generateAssignmentStatement(stmt, indent);
          } finally {
            this.argumentSnapshots.delete(stmt.value);
            for (const ix of indices) this.argumentSnapshots.delete(ix);
          }
        } else {
          const indices = this.indicesReadByBoundArguments(stmt);
          if (indices === "value first") {
            // The value runs before the index (as C++17 orders it): into a copy first
            this.emit(`${indent}{`);
            const inner = indent + this.options.indent;
            const name = `__asv_${this.tempVarCounter++}`;
            this.emit(
              `${inner}const auto ${name} = strucpp::iec_snapshot(${this.generateExpression(stmt.value)});`,
            );
            this.argumentSnapshots.set(stmt.value, name);
            try {
              this.generateAssignmentStatement(stmt, inner);
            } finally {
              this.argumentSnapshots.delete(stmt.value);
            }
            this.emit(`${indent}}`);
          } else if (indices.length > 0) {
            // ST reads the target's indices before the value's calls run
            this.emit(`${indent}{`);
            const inner = indent + this.options.indent;
            for (const ix of indices) {
              const ixName = `__asi_${this.tempVarCounter++}`;
              this.emit(
                `${inner}const auto ${ixName} = strucpp::iec_snapshot(${this.generateExpression(ix)});`,
              );
              this.argumentSnapshots.set(ix, ixName);
            }
            try {
              this.generateAssignmentStatement(stmt, inner);
            } finally {
              for (const ix of indices) this.argumentSnapshots.delete(ix);
            }
            this.emit(`${indent}}`);
          } else {
            this.generateAssignmentStatement(stmt, indent);
          }
        }
        break;
      case "RefAssignStatement":
        this.generateRefAssignStatement(stmt, indent);
        break;
      case "FunctionCallStatement": {
        if (
          stmt.call.kind === "FunctionCallExpression" &&
          this.generateActionCallStatement(stmt.call, indent)
        ) {
          break;
        }
        const memberInstanceCall =
          stmt.call.kind === "MethodCallExpression"
            ? this.memberInstanceCall(stmt.call)
            : this.selfMemberInstanceCall(stmt.call);
        if (memberInstanceCall !== undefined) {
          this.generateFBInvocation(memberInstanceCall, indent);
        } else if (
          stmt.call.kind === "MethodCallExpression" &&
          this.hasEnEno(stmt.call.arguments)
        ) {
          // Method call statement with EN/ENO, as a function call's below
          const { enExpr, enoVar, filteredArgs } = this.extractEnEno(
            stmt.call.arguments,
          );
          const callExpr = this.generateExpression(
            this.strippedCall(stmt.call, filteredArgs),
          );
          this.emitEnEnoWrapper(indent, enExpr, enoVar, (bi) => {
            this.flushDeferredCopyIns(bi);
            this.emit(`${bi}${callExpr};`);
            this.flushGlobalCopyOuts(bi);
          });
        } else if (stmt.call.kind === "MethodCallExpression") {
          this.emit(`${indent}${this.generateExpression(stmt.call)};`);
        } else {
          const fbType = this.getFBInvocationType(
            stmt.call.functionName,
            stmt.call.instance,
          );
          const calledProgram =
            stmt.call.instance === undefined
              ? this.reachedProgramNamed(stmt.call.functionName)
              : undefined;
          if (calledProgram !== undefined) {
            this.generateFBInvocation(stmt.call, indent, calledProgram);
          } else if (fbType) {
            this.generateFBInvocation(stmt.call, indent);
          } else if (
            stmt.call.kind === "FunctionCallExpression" &&
            this.hasEnEno(stmt.call.arguments)
          ) {
            // Non-FB function call statement with EN/ENO
            const { enExpr, enoVar, filteredArgs } = this.extractEnEno(
              stmt.call.arguments,
            );
            const callExpr = this.generateExpression(
              this.strippedCall(stmt.call, filteredArgs),
            );
            this.emitEnEnoWrapper(indent, enExpr, enoVar, (bi) => {
              this.flushDeferredCopyIns(bi);
              this.emit(`${bi}${callExpr};`);
              this.flushGlobalCopyOuts(bi);
            });
          } else {
            this.emit(`${indent}${this.generateExpression(stmt.call)};`);
          }
        }
        break;
      }
      case "IfStatement":
        this.generateIfStatement(stmt, indent);
        isCompound = true;
        break;
      case "CaseStatement":
        this.generateCaseStatement(stmt, indent);
        isCompound = true;
        break;
      case "ForStatement":
        this.generateForStatement(stmt, indent);
        isCompound = true;
        break;
      case "WhileStatement":
        this.generateWhileStatement(stmt, indent);
        isCompound = true;
        break;
      case "RepeatStatement":
        this.generateRepeatStatement(stmt, indent);
        isCompound = true;
        break;
      case "ExitStatement": {
        const top = this.loopExitLabelStack[this.loopExitLabelStack.length - 1];
        if (top) {
          top.used = true;
          this.emit(`${indent}goto ${top.name};`);
        } else {
          // EXIT outside a loop is invalid IEC ST; emit defensive break
          // rather than crash codegen.
          this.emit(`${indent}break;`);
        }
        break;
      }
      case "ContinueStatement":
        // FOR is a C++ `for` with the step in its header, REPEAT a do-while
        // (continue re-tests the condition) and CASE a switch (continue
        // reaches the enclosing loop), so a plain `continue;` is correct.
        this.emit(`${indent}continue;`);
        break;
      case "ReturnStatement":
        this.generateReturnStatement(indent);
        break;
      case "ExternalCodePragma":
        this.generateExternalCodePragma(stmt, indent);
        break;
      case "DeleteStatement": {
        let pointer = stmt.pointer;
        while (pointer.kind === "ParenthesizedExpression") {
          pointer = pointer.expression;
        }
        if (
          pointer.kind === "VariableExpression" &&
          !pointer.isDereference &&
          this.programExternals.has(pointer.name.toUpperCase()) &&
          this.scopeRefKind(pointer.name.toUpperCase()) !== "reference_to"
        ) {
          // A shared pointer global or a part of one: free and clear its
          // canonical storage under the global's lock.
          const ptr = this.externalPointer(pointer.name);
          const indices = this.accessSteps(pointer)
            .flatMap((st) => (st.kind === "subscript" ? st.indices : []))
            .filter(
              (ix) =>
                !this.isConstantExpression(ix) &&
                !this.argumentSnapshots.has(ix),
            );
          const reads = indices.map((ix) => {
            const name = `__gri_${this.tempVarCounter++}`;
            const code = this.generateExpression(ix);
            this.argumentSnapshots.set(ix, name);
            return `const auto ${name} = strucpp::iec_snapshot(${code}); `;
          });
          try {
            const lv =
              this.accessSteps(pointer).length === 0
                ? "(*__glk)"
                : this.renderAccessTail(
                    "(*__glk)",
                    pointer,
                    pointer.name.toUpperCase(),
                  );
            const call = `${ptr}->with_lock([&](auto* __glk){ strucpp::iec_delete(${lv}); });`;
            this.emit(
              reads.length === 0
                ? `${indent}${call}`
                : `${indent}{ ${reads.join("")}${call} }`,
            );
          } finally {
            for (const ix of indices) this.argumentSnapshots.delete(ix);
          }
        } else {
          this.emit(
            `${indent}strucpp::iec_delete(${this.generateExpression(pointer)});`,
          );
        }
        break;
      }
      case "AssertCall":
        // Only in test files: emitted by the test generator, nested ones too
        for (const line of this.assertEmitter?.(stmt, indent) ?? []) {
          this.emit(line);
        }
        break;
      case "AdvanceTimeStatement":
        // Only in test files: lowered in place, so every pass of a loop advances time
        this.emit(
          `${indent}strucpp::__CURRENT_TIME_NS += strucpp::iec_duration_ns(${this.generateExpression(stmt.duration)});`,
        );
        break;
      default: {
        const _exhaustive: never = stmt;
        throw new Error(
          `Unhandled statement kind: ${(_exhaustive as Statement).kind}`,
        );
      }
    }
    this.flushGlobalCopyOuts(indent);
    if (hoisted.length > 0) this.emit(`${outerIndent}}`);
    this.pendingGlobalCopyOuts = outerCopyOuts;
    this.inOutBindExprs = outerBinds;
    for (const arg of hoisted) this.globalInOutTemps.delete(arg);
    for (const call of wrapped) this.globalInOutCallWraps.delete(call);
    for (const node of ordered) {
      this.sequencedBinaries.delete(node);
      this.sequencedCalls.delete(node);
      this.defaultsAfterArguments.delete(node);
    }
    if (!isCompound) {
      this.recordLineMapping(stmt.sourceSpan.startLine, cppStartLine);
    }
  }

  /**
   * Generate code for an assignment statement.
   * ST: target := value;  →  C++: target = value;
   */
  private generateAssignmentStatement(
    stmt: AssignmentStatement,
    indent: string,
  ): void {
    // EN/ENO on a function or method call assignment:
    // result := func(EN := cond, args..., ENO => eno_var);
    // → if (cond) { <the store without EN/ENO>; eno_var = true; } else { eno_var = false; }
    if (
      (stmt.value.kind === "FunctionCallExpression" ||
        stmt.value.kind === "MethodCallExpression") &&
      this.hasEnEno(stmt.value.arguments)
    ) {
      const { enExpr, enoVar, filteredArgs } = this.extractEnEno(
        stmt.value.arguments,
      );
      const stripped: AssignmentStatement = {
        ...stmt,
        value: this.strippedCall(stmt.value, filteredArgs),
      };
      // Copy-ins and copy-outs of arguments passed by copy run only with the call
      this.emitEnEnoWrapper(indent, enExpr, enoVar, (bi) => {
        this.flushDeferredCopyIns(bi);
        this.generateAssignmentStatement(stripped, bi);
        this.flushGlobalCopyOuts(bi);
      });
      return;
    }

    // Check for property write: m.Speed := 75 → m.set_Speed(75)
    const propWrite = this.detectPropertyWrite(stmt.target);
    if (propWrite) {
      const value = this.generateExpression(stmt.value);
      this.emit(`${indent}${this.propertySetterCall(propWrite, value)};`);
      return;
    }

    // Composite / array shared-global WRITE (VAR_EXTERNAL to a composite
    // VAR_GLOBAL): take the global's own mutex and write the canonical directly
    // through with_lock. The RHS is computed into a temp first, so any
    // composite-global reads in it take + release their locks before we take the
    // target's lock — at most one global lock is ever held at a time.
    if (
      stmt.target.kind === "VariableExpression" &&
      !stmt.target.isDereference &&
      (this.compositeExternals.has(stmt.target.name.toUpperCase()) ||
        this.indexesExternalString(stmt.target))
    ) {
      this.emitCompositeGlobalWrite(stmt.target, stmt.value, indent);
      return;
    }

    // Through a local, member or VAR_IN_OUT reference that may be bound into
    // a shared global: under that global's lock, as a VAR_EXTERNAL one's
    if (
      stmt.target.kind === "VariableExpression" &&
      this.isLockedLocalReferenceStore(stmt.target)
    ) {
      this.emitCompositeGlobalWrite(stmt.target, stmt.value, indent);
      return;
    }

    // Bit access write: var.N := value → var = (var & ~(1ULL << N)) | ((value ? 1ULL : 0ULL) << N)
    // Uses 1ULL (64-bit) to avoid UB when bit index >= 32 (e.g., LWORD.33)
    const bitIdx =
      stmt.target.kind === "VariableExpression"
        ? this.lastFieldBitIndex(stmt.target)
        : undefined;
    if (stmt.target.kind === "VariableExpression" && bitIdx !== undefined) {
      const value = this.generateExpression(stmt.value);
      this.emit(`${indent}${this.bitStore(stmt.target, value)!}`);
      return;
    }
    if (stmt.target.kind === "CallResultAccessExpression") {
      const store = this.callResultBitStore(stmt.target, () =>
        this.generateExpression(stmt.value),
      );
      if (store !== undefined) {
        this.emit(`${indent}${store}`);
        return;
      }
    }

    // VAR_EXTERNAL scalar write → lock the shared global and set its value via
    // the pointer. (Struct/array/FB-instance external writes go through
    // with_lock at their emission sites.)
    if (
      stmt.target.kind === "VariableExpression" &&
      stmt.target.fieldAccess.length === 0 &&
      !stmt.target.isDereference &&
      !this.indexesExternalScalar(stmt.target) &&
      this.programExternals.has(stmt.target.name.toUpperCase())
    ) {
      const value = this.generateExpression(stmt.value);
      const checked = this.subrangeStore(stmt.target, value, stmt.value);
      this.emit(
        `${indent}${this.externalScalarStore(stmt.target, checked ?? value)}`,
      );
      return;
    }

    const target = this.generateLvalue(stmt.target);
    const value = this.shortIntoLongPointee(
      stmt.target,
      this.temporalBase(stmt.value),
      this.ltimeIntoTime(
        this.temporalBase(stmt.target),
        stmt.value,
        this.generateExpression(stmt.value),
      ),
    );

    // An ARRAY[*] parameter stored whole: its elements, not the view
    if (
      stmt.target.kind === "VariableExpression" &&
      !this.hasAccessSteps(stmt.target) &&
      VLA_TYPE_NAME.test(
        this.currentScopeVarTypeRefs.get(stmt.target.name.toUpperCase())
          ?.name ?? "",
      )
    ) {
      this.emit(`${indent}${target}.assign(${value});`);
      return;
    }

    const checked = this.subrangeStore(stmt.target, value, stmt.value);
    this.emit(`${indent}${target} = ${checked ?? value};`);
  }

  /**
   * A store into a variable of a subrange type: the value through
   * `iec_subrange_store`, which faults when it is outside the range.
   * Undefined for any other target.
   */
  private subrangeStore(
    target: Expression,
    value: string,
    valueExpr?: Expression,
  ): string | undefined {
    const declared = this.declaredStoreType(target);
    if (
      declared === undefined ||
      (target.kind !== "VariableExpression" &&
        target.kind !== "CallResultAccessExpression")
    ) {
      return undefined;
    }
    // A store through a REFERENCE TO lands in its target: checked as a store into it
    const type =
      declared.referenceKind === "reference_to" &&
      (declared.referenceChain?.length ?? 1) === 1
        ? { ...declared, referenceKind: "none" }
        : declared;
    const shown =
      target.kind === "VariableExpression"
        ? [target.name, ...target.fieldAccess].join(".")
        : [
            this.callResultName(target.call),
            ...target.accessChain.flatMap((s) =>
              s.kind === "field" ? [s.name] : [],
            ),
          ].join(".");
    const scalar = this.subrangeChecked(type, value, valueExpr, shown, target);
    if (scalar !== undefined) return scalar;
    // A whole ARRAY OF a subrange from an array of another element type: each element checked
    const element = this.subrangeName(this.arrayElementShape(type));
    if (
      element === undefined ||
      valueExpr === undefined ||
      valueExpr.kind === "ArrayLiteralExpression"
    ) {
      return undefined;
    }
    const source = this.declaredStoreType(valueExpr);
    if (source === undefined) return undefined;
    const sourceElement = this.arrayElementShape(source);
    if (
      sourceElement === undefined ||
      this.subrangeName(sourceElement) === element
    ) {
      return undefined;
    }
    return `strucpp::iec_subrange_store_each(${value}, ::strucpp::${element}_MIN, ::strucpp::${element}_MAX, "${shown}", ${this.faultSite(target)})`;
  }

  /** The element type of an inline or named ARRAY type (through aliases); undefined for any other. */
  private arrayElementShape(type: TypeShape): TypeShape | undefined {
    if ((type.referenceKind ?? "none") !== "none") return undefined;
    if (type.arrayDimensions !== undefined) {
      return type.elementTypeName !== undefined &&
        type.elementReferenceChain === undefined
        ? { name: type.elementTypeName }
        : undefined;
    }
    let name = type.name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = name;
      const decl = typeNamed(this.ast, current);
      // A library ARRAY TYPE (its manifest records a plain element)
      if (decl === undefined) return this.libraryArrayElement(name);
      const def = decl.definition;
      if (def.kind === "ArrayDefinition") {
        return def.elementType.referenceKind === "none"
          ? { name: def.elementType.name }
          : undefined;
      }
      if (def.kind !== "TypeReference") return undefined;
      if (def.arrayDimensions !== undefined) return this.arrayElementShape(def);
      name = def.name.toUpperCase();
    }
    return undefined;
  }

  /** The declared type of a variable expression (a local, member, result field or global, through its accesses). */
  private declaredStoreType(target: Expression): TypeShape | undefined {
    if (target.kind === "CallResultAccessExpression") return target.storeType;
    if (target.kind !== "VariableExpression") return undefined;
    const upper = target.name.toUpperCase();
    const hasAccess =
      target.subscripts.length > 0 ||
      target.fieldAccess.length > 0 ||
      target.isDereference ||
      (target.accessChain !== undefined && target.accessChain.length > 0);
    // A local or member, else the result of the FUNCTION or METHOD (or a field of it), else a global
    const selfType =
      upper === "THIS" && this.currentFBName !== undefined
        ? { name: this.currentFBName, referenceKind: "none" as const }
        : upper === "SUPER" && this.currentFBExtends !== undefined
          ? { name: this.currentFBExtends, referenceKind: "none" as const }
          : undefined;
    const root =
      selfType ??
      this.currentScopeVarTypeRefs.get(upper) ??
      (this.currentFunctionName?.toUpperCase() === upper
        ? this.currentFunctionResult
        : undefined) ??
      this.globalVarTypeRef(upper) ??
      this.libraryGlobalTypes.get(upper);
    if (root === undefined) return undefined;
    return hasAccess ? resolveAccessType(root, target, this.storeLookup) : root;
  }

  /** `accessLookup`, which also reaches a library STRUCT's fields: for a store's declared type and a REFERENCE TO member. */
  private readonly storeLookup: AccessLookup = {
    field: (type, field) => {
      const prop = this.resolvePropertyName(type, field);
      if (prop !== undefined) {
        const resolved = this.resolvedTypeName(type) ?? type;
        const propType =
          this.propertyDeclType(resolved, prop) ??
          this.propertyDeclType(type, prop);
        if (propType !== undefined) return { type: propType };
      }
      return (
        this.accessLookup.field(type, field) ??
        this.libraryStructShapeField(type, field)
      );
    },
    arrayElement: (type) =>
      this.accessLookup.arrayElement(type) ?? this.libraryArrayElement(type),
    typeAlias: (name) => this.typeAliasDefinition(name),
  };

  /** A source or library TYPE alias's TypeReference definition, else undefined. */
  private typeAliasDefinition(name: string): AccessType | undefined {
    const upper = name.toUpperCase();
    const local = typeNamed(this.ast, upper)?.definition;
    const def =
      local ??
      this.libraryTypeDefinitions.get(upper) ??
      this._symbolTables?.lookupType(upper)?.declaration?.definition;
    return def?.kind === "TypeReference" ? def : undefined;
  }

  /** The element type of a library ARRAY TYPE, through this unit's and the library's aliases of it. */
  private libraryArrayElement(type: string): AccessType | undefined {
    let name = type.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const element = this.libraryArrayElements.get(name);
      if (element !== undefined) return element;
      const current = name;
      const def =
        typeNamed(this.ast, current)?.definition ??
        this.libraryTypeDefinitions.get(current);
      const next =
        def?.kind === "TypeReference" && def.arrayDimensions === undefined
          ? def.name.toUpperCase()
          : def === undefined
            ? this.libraryAliasBases.get(name)
            : undefined;
      if (next === undefined || next === name) return undefined;
      name = next;
    }
    return undefined;
  }

  /** A library STRUCT's field, through this unit's aliases of the STRUCT. */
  private libraryStructShapeField(
    type: string,
    field: string,
  ): { type: AccessType } | undefined {
    let name = type.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const shape = this.libraryStructFieldShapes.get(
        `${name}.${field.toUpperCase()}`,
      );
      if (shape !== undefined) return { type: shape };
      const current = name;
      const def = typeNamed(this.ast, current)?.definition;
      const next =
        def?.kind === "TypeReference" &&
        def.arrayDimensions === undefined &&
        (def.referenceKind ?? "none") === "none"
          ? def.name.toUpperCase()
          : this.libraryAliasBases.get(name);
      if (next === undefined || next === name) return undefined;
      name = next;
    }
    return undefined;
  }

  /**
   * Declare the local variables of a FUNCTION or METHOD, and each VAR_OUTPUT
   * as one: it starts every call at its initial value (IEC 61131-3 6.6.1.2)
   * and is copied to the caller's variable on return, which the body may read
   * by another name. An FB instance and an ARRAY[*] view stay bound. True when
   * a C++ block was opened for the outputs, which hide the parameters.
   */
  private emitLocalsAndOutputs(blocks: readonly VarBlock[]): boolean {
    const copied = blocks
      .filter((b) => b.blockType === "VAR_OUTPUT")
      .flatMap((b) => b.declarations)
      .filter(
        ({ type }) =>
          !VLA_TYPE_NAME.test(type.name) &&
          !this.isFBType(type.name) &&
          !this.isFBType(this.arrayElementShape(type)?.name ?? ""),
      );
    const names = copied.flatMap((d) =>
      d.names.map((n) => this.localCppName(n)),
    );
    if (names.length > 0) {
      for (const name of names) this.emit(`    auto& __out_${name} = ${name};`);
      this.emit("    {");
    }
    const declareOutput = (decl: VarDeclaration): void => {
      const { type, initialValue } = decl;
      const cppType = this.inOutParamType(type);
      const init =
        initialValue !== undefined
          ? ` = ${this.generateInitializer(initialValue, cppType, type.name, type)}`
          : this.resultInit(type, cppType);
      for (const name of decl.names) {
        this.emit(`    ${cppType} ${this.localCppName(name)}${init};`);
      }
    };
    const kept = new Set(
      blocks.filter((b) => b.isStatic === true).flatMap((b) => b.declarations),
    );
    const declareLocal = (decl: VarDeclaration): void => {
      const cppType = this.mapTypeRefToCpp(decl.type);
      const storage = kept.has(decl) ? "static " : "";
      for (const name of decl.names) {
        const initValue = decl.initialValue
          ? ` = ${this.generateInitializer(decl.initialValue, cppType, decl.type.name, decl.type)}`
          : this.scalarTypeInit(decl.type);
        this.emit(
          `    ${storage}${cppType} ${this.localCppName(name)}${initValue};`,
        );
      }
    };
    // In source order, but after what the initial value names: an output not
    // declared yet would be the caller's variable
    const outputs = new Set(copied);
    const declared = blocks.flatMap((b) =>
      b.blockType === "VAR" || b.blockType === "VAR_TEMP"
        ? b.declarations
        : b.declarations.filter((d) => outputs.has(d)),
    );
    const owner = new Map(
      declared.flatMap((d) =>
        d.names.map((n) => [n.toUpperCase(), d] as const),
      ),
    );
    // One of a cycle is declared with its default value first, stored after
    const cyclic = new Set<VarDeclaration>();
    const open = new Set<VarDeclaration>();
    const visited = new Set<VarDeclaration>();
    const visit = (decl: VarDeclaration): void => {
      if (open.has(decl)) cyclic.add(decl);
      if (visited.has(decl)) return;
      visited.add(decl);
      open.add(decl);
      if (decl.initialValue !== undefined) {
        walkAST(decl.initialValue, (n) => {
          if (n.kind !== "VariableExpression") return;
          const named = owner.get((n as VariableExpression).name.toUpperCase());
          if (named !== undefined) visit(named);
        });
      }
      open.delete(decl);
    };
    declared.forEach(visit);
    for (const decl of cyclic) {
      const bare = { ...decl };
      delete bare.initialValue;
      if (outputs.has(decl)) declareOutput(bare);
      else declareLocal(bare);
    }
    const done = new Set<VarDeclaration>();
    const declare = (decl: VarDeclaration): void => {
      if (done.has(decl)) return;
      done.add(decl);
      if (decl.initialValue !== undefined) {
        walkAST(decl.initialValue, (n) => {
          if (n.kind !== "VariableExpression") return;
          const named = owner.get((n as VariableExpression).name.toUpperCase());
          if (named !== undefined) declare(named);
        });
      }
      if (cyclic.has(decl)) {
        const cppType = outputs.has(decl)
          ? this.inOutParamType(decl.type)
          : this.mapTypeRefToCpp(decl.type);
        const value = this.generateInitializer(
          decl.initialValue!,
          cppType,
          decl.type.name,
          decl.type,
        );
        for (const name of decl.names) {
          this.emit(`    ${this.localCppName(name)} = ${cppType}(${value});`);
        }
      } else if (outputs.has(decl)) declareOutput(decl);
      else declareLocal(decl);
    };
    declared.forEach(declare);
    if (names.length === 0) return false;
    const copies = names.map((n) => `__out_${n} = ${n};`).join(" ");
    this.emit(`    const strucpp::on_return __copy_out([&] { ${copies} });`);
    return true;
  }

  /**
   * A VAR_INPUT of a subrange type, or an ARRAY of one, checked on entry to
   * the FUNCTION, METHOD or FUNCTION_BLOCK: the caller stored its argument
   * into it (an array element by element, as a whole-array store is).
   */
  private emitSubrangeInputChecks(blocks: readonly VarBlock[]): void {
    for (const block of blocks) {
      if (block.blockType !== "VAR_INPUT") continue;
      for (const decl of block.declarations) {
        const element = this.subrangeName(this.arrayElementShape(decl.type));
        for (const name of decl.names) {
          const member = this.localCppName(name);
          const checked = this.subrangeChecked(
            decl.type,
            member,
            undefined,
            name,
            decl,
          );
          if (checked !== undefined) {
            this.emit(`    ${member} = ${checked};`);
          } else if (element !== undefined) {
            this.emit(
              `    (void)strucpp::iec_subrange_store_each(${member}, ::strucpp::${element}_MIN, ::strucpp::${element}_MAX, "${name}", ${this.faultSite(decl)});`,
            );
          }
        }
      }
    }
  }

  /** The declared type of a global (a global variable list's or a CONFIGURATION's) of this name. */
  private globalVarTypeRef(upper: string): TypeReference | undefined {
    const blocks = [
      ...(this.ast?.globalVarBlocks ?? []),
      ...(this.ast?.configurations.flatMap((c) => c.varBlocks) ?? []),
    ];
    for (const block of blocks) {
      for (const decl of block.declarations) {
        if (decl.names.some((n) => n.toUpperCase() === upper)) return decl.type;
      }
    }
    return undefined;
  }

  /**
   * A subrange TYPE, this unit's or a library's, through aliases: C++ holds
   * its variables as the raw number. A library subrange is one its archive
   * records a `subrangeLow` for.
   */
  private heldAsSubrange(name: string): boolean {
    if (this.subrangeTypeOf({ name }) !== undefined) return true;
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = upper;
      const def = typeNamed(this.ast, current)?.definition;
      if (def !== undefined) {
        if (
          def.kind !== "TypeReference" ||
          def.arrayDimensions !== undefined ||
          (def.referenceKind ?? "none") !== "none"
        ) {
          return false;
        }
        upper = def.name.toUpperCase();
        continue;
      }
      if (this.librarySubrangeLows.has(upper)) return true;
      const base = this.libraryAliasBases.get(upper);
      if (base === undefined || base === upper) return false;
      upper = base;
    }
    return false;
  }

  /** The subrange TYPE a declared type is, through aliases; undefined for any other. */
  private subrangeTypeOf(
    type: TypeShape | undefined,
  ): TypeDeclaration | undefined {
    if (
      type === undefined ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    let name = type.name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = name;
      const decl = typeNamed(this.ast, current);
      if (decl === undefined) return undefined;
      if (decl.definition.kind === "SubrangeDefinition") return decl;
      // A REFERENCE TO alias stores into its target; a REF_TO / POINTER TO one does not
      if (
        decl.definition.kind !== "TypeReference" ||
        decl.definition.arrayDimensions !== undefined ||
        (decl.definition.referenceKind ?? "none") === "ref_to" ||
        decl.definition.referenceKind === "pointer_to" ||
        (decl.definition.referenceChain?.length ?? 1) > 1
      ) {
        return undefined;
      }
      name = decl.definition.name.toUpperCase();
    }
    return undefined;
  }

  /** The C++ name of the subrange TYPE a declared type is, this unit's or a library's; undefined for any other. */
  private subrangeName(type: TypeShape | undefined): string | undefined {
    return this.subrangeTypeOf(type)?.name ?? this.librarySubrangeOf(type);
  }

  /**
   * The declared name of the library subrange TYPE a declared type is,
   * through this unit's aliases (as `subrangeTypeOf` walks them) and the
   * library's: one whose archive's header declares its `_MIN` / `_MAX` (any
   * archive with a `subrangeLow` for it does). Undefined for any other type.
   */
  private librarySubrangeOf(type: TypeShape | undefined): string | undefined {
    if (
      type === undefined ||
      type.arrayDimensions !== undefined ||
      (type.referenceKind ?? "none") !== "none"
    ) {
      return undefined;
    }
    let name = type.name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = name;
      const def = typeNamed(this.ast, current)?.definition;
      if (def !== undefined) {
        if (
          def.kind !== "TypeReference" ||
          def.arrayDimensions !== undefined ||
          (def.referenceKind ?? "none") === "ref_to" ||
          def.referenceKind === "pointer_to" ||
          (def.referenceChain?.length ?? 1) > 1
        ) {
          return undefined;
        }
        name = def.name.toUpperCase();
        continue;
      }
      const lib = this.librarySubrangeNames.get(name);
      if (lib !== undefined) return lib;
      const base = this.libraryAliasBases.get(name);
      if (base === undefined || base === name) return undefined;
      name = base;
    }
    return undefined;
  }

  /**
   * `value`, stored into `shown` of declared type `type`, checked against
   * its range when that is a subrange: undefined for any other type. An
   * integer literal inside the range needs no check.
   */
  private subrangeChecked(
    type: TypeShape | undefined,
    value: string,
    valueExpr: Expression | undefined,
    shown: string,
    site: { sourceSpan: SourceSpan },
  ): string | undefined {
    const constant =
      valueExpr === undefined ? undefined : exactIntegerValue(valueExpr);
    const decl = this.subrangeTypeOf(type);
    if (decl === undefined) {
      // A library subrange: checked against the constants its archive's header declares
      const lib = this.librarySubrangeOf(type);
      if (lib === undefined) return undefined;
      const bounds = this.librarySubrangeBounds.get(lib.toUpperCase());
      if (
        constant !== undefined &&
        bounds !== undefined &&
        constant >= bounds.low &&
        constant <= bounds.high
      ) {
        return undefined;
      }
      return `strucpp::iec_subrange_store(${value}, ::strucpp::${lib}_MIN, ::strucpp::${lib}_MAX, "${shown}", ${this.faultSite(site)})`;
    }
    if (decl.definition.kind !== "SubrangeDefinition") return undefined;
    const lo = exactIntegerValue(decl.definition.lowerBound);
    const hi = exactIntegerValue(decl.definition.upperBound);
    if (
      constant !== undefined &&
      lo !== undefined &&
      hi !== undefined &&
      constant >= lo &&
      constant <= hi
    ) {
      return undefined;
    }
    // Qualified: a variable named SR_MIN or SR_MAX would hide the bound
    return `strucpp::iec_subrange_store(${value}, ::strucpp::${decl.name}_MIN, ::strucpp::${decl.name}_MAX, "${shown}", ${this.faultSite(site)})`;
  }

  /**
   * Emit a write to a composite / array shared global (VAR_EXTERNAL to a
   * composite VAR_GLOBAL) under the global's own mutex via with_lock. The RHS is
   * hoisted to a temp BEFORE the lock is taken so its own composite-global reads
   * (each a self-contained with_lock) release before this write's lock is
   * acquired — guaranteeing at most one global lock held at a time. Handles
   * whole-object, field/element, and bit writes (the bit read-modify-write runs
   * inside the single lock, so it is atomic). The lock compiles out on
   * non-STRUCPP_THREADED builds (the guard lives inside GlobalVar::with_lock).
   */
  private emitCompositeGlobalWrite(
    target: VariableExpression,
    valueExpr: Expression,
    indent: string,
  ): void {
    const tmp = `__gwv_${this.tempVarCounter++}`;
    const generated = this.generateExpression(valueExpr);
    const value = this.subrangeStore(target, generated, valueExpr) ?? generated;
    // In a block of its own: a declaration directly under a CASE label would
    // be jumped over by the next label (C++ "jump to case label").
    const inner = indent + this.options.indent;
    // An interface target binds to the instance: `auto` would copy the FB and
    // leave the global pointing at that temp once the block ends.
    const targetType = this.inferExprType(target);
    const tmpType =
      targetType !== undefined && this.isInterfaceType(targetType)
        ? this.mapTypeRefToCpp({ name: targetType })
        : "auto";
    this.emit(`${indent}{`);
    this.emit(`${inner}${tmpType} ${tmp} = ${value};`);
    // A call in the value that took a composite global by copy-in writes it
    // back now, before this store, as the call ran before the assignment.
    this.flushGlobalCopyOuts(inner);
    this.emit(`${inner}${this.compositeGlobalStore(target, tmp)}`);
    this.emit(`${indent}}`);
  }

  /**
   * The locked store of `tmp` into a composite shared global (whole object,
   * field / element, or bit), one self-contained `with_lock`, without indent.
   */
  private compositeGlobalStore(
    target: VariableExpression,
    tmp: string,
    copyBack?: { from: string; to: string },
  ): string {
    // An index reaching another lock's getter or reference: read here, before
    // this lock is taken, not at the statement start (item 139)
    const early = this.accessSteps(target)
      .flatMap((st) => (st.kind === "subscript" ? st.indices : []))
      .filter(
        (ix) =>
          !this.isConstantExpression(ix) &&
          !this.argumentSnapshots.has(ix) &&
          this.indexTakesOtherLock(ix, target.name.toUpperCase()),
      );
    if (early.length > 0) {
      const reads = early.map((ix) => {
        const name = `__gri_${this.tempVarCounter++}`;
        const code = this.generateExpression(ix);
        this.argumentSnapshots.set(ix, name);
        return `const auto ${name} = strucpp::iec_snapshot(${code}); `;
      });
      try {
        return `[&](){ ${reads.join("")}${this.compositeGlobalStoreCore(target, tmp, copyBack)} }();`;
      } finally {
        for (const ix of early) this.argumentSnapshots.delete(ix);
      }
    }
    return this.compositeGlobalStoreCore(target, tmp, copyBack);
  }

  private compositeGlobalStoreCore(
    target: VariableExpression,
    tmp: string,
    copyBack?: { from: string; to: string },
  ): string {
    // Through a member reference: under its target's lock, not its owner's
    const split = this.sharedMemberReference(target);
    if (split !== undefined) {
      return this.memberReferenceStore(target, split, tmp, copyBack);
    }
    const nameUpper = target.name.toUpperCase();
    const ptr = this.resolveVariableBaseName(target.name);
    const lastField = this.lastFieldBitIndex(target);
    // Through a REFERENCE TO global: its binding is read under the lock, the
    // store goes into the bound object outside it (the lock guards the binding).
    const viaReference =
      this.scopeRefKind(nameUpper) === "reference_to" &&
      this.reachesThroughReference(target);
    // A whole value through a shared reference: into the bound global
    if (
      !viaReference &&
      lastField === undefined &&
      this.isPlainReference(target) &&
      this.isLockedSharedReference(nameUpper)
    ) {
      return this.externalScalarStore(target, tmp);
    }
    // Into a shared global: under that global's lock, not the reference's
    const intoShared = viaReference && this.isLockedSharedReference(nameUpper);
    const base =
      viaReference && !intoShared
        ? this.refTarget(
            this.sharedReferenceBinding(target.name),
            target.name,
            target,
          )
        : "(*__glk)";
    const locked = (store: string): string =>
      intoShared
        ? `${this.lockedReferenceAccess(target.name, target, store)};`
        : viaReference
          ? store
          : `${ptr}->with_lock([&](auto* __glk){ ${store} });`;

    if (lastField !== undefined) {
      // Base without the trailing bit index, rendered on the lock lambda param.
      const baseVar: VariableExpression = {
        ...target,
        fieldAccess: target.fieldAccess.slice(0, -1),
      };
      if (target.accessChain) {
        const trimmed = this.trimLastFieldFromAccessChain(target.accessChain);
        if (trimmed) baseVar.accessChain = trimmed;
        else delete baseVar.accessChain;
      }
      const lv = this.renderAccessTail(base, baseVar, nameUpper);
      return locked(
        `${lv} = (${lv} & ~(1ULL << ${lastField})) | ((${tmp} ? 1ULL : 0ULL) << ${lastField});`,
      );
    }

    if (this.indexesExternalString(target)) {
      return this.stringElementStore(target, tmp);
    }
    const lv = this.renderAccessTail(base, target, nameUpper);
    if (copyBack !== undefined) {
      return locked(
        this.structBaseCopyBackStatement(lv, tmp, copyBack.from, copyBack.to),
      );
    }
    return locked(`${lv} = ${tmp};`);
  }

  /** The store into `gs[i]` of a shared STRING: its index read before the lock is taken. */
  private stringElementStore(target: VariableExpression, tmp: string): string {
    const indices = this.accessSteps(target).flatMap((st) =>
      st.kind === "subscript"
        ? st.indices.filter((ix) => !this.argumentSnapshots.has(ix))
        : [],
    );
    const reads = indices.map((ix) => {
      const name = `__gri_${this.tempVarCounter++}`;
      const code = this.generateExpression(ix);
      this.argumentSnapshots.set(ix, name);
      return `const auto ${name} = strucpp::iec_snapshot(${code}); `;
    });
    try {
      const lv = this.renderAccessTail(
        "(*__glk)",
        target,
        target.name.toUpperCase(),
      );
      const ptr = this.resolveVariableBaseName(target.name);
      return `{ ${reads.join("")}${ptr}->with_lock([&](auto* __glk){ ${lv} = ${tmp}; }); }`;
    } finally {
      for (const ix of indices) this.argumentSnapshots.delete(ix);
    }
  }

  // ---------------------------------------------------------------------------
  // Arguments of a method or function call passed by copy-in / copy-out: a
  // composite global bound to a VAR_OUTPUT, a UNION member, an in-out
  // argument of another type. The call binds a temporary; no lock is held.
  // ---------------------------------------------------------------------------

  private isCompoundStatement(stmt: Statement): boolean {
    return (
      stmt.kind === "IfStatement" ||
      stmt.kind === "CaseStatement" ||
      stmt.kind === "ForStatement" ||
      stmt.kind === "WhileStatement" ||
      stmt.kind === "RepeatStatement"
    );
  }

  /**
   * Simple statement: emit the copy-in of every argument the calls in `stmt`
   * pass by copy (see globalInOutArgs) before it, the way `__gwv_`
   * reads are hoisted, and queue the copy-outs (written after the statement,
   * or before a composite-global store, see emitCompositeGlobalWrite).
   * Returns the arguments now bound to temporaries. When there are any, the
   * copy-ins open a block (`{`, closed by generateStatement after the
   * copy-outs): a declaration directly under a CASE label would be jumped
   * over by the next label (C++ "jump to case label").
   */
  private hoistGlobalInOutCopies(
    indent: string,
    /** The statement's calls (findGlobalInOutCalls) not wrapped in place. */
    calls: Array<{ call: Expression; args: InOutCopyArg[] }>,
    /** The call of the statement an EN guard wraps: its copies run inside it. */
    enCall?: Expression,
  ): VariableExpression[] {
    if (!calls.some(({ args }) => args.length > 0)) return [];
    this.emit(`${indent}{`);
    const inner = indent + this.options.indent;
    const hoisted: VariableExpression[] = [];
    for (const { call, args } of calls) {
      for (const arg of args) {
        const tmp = `__gio_${this.tempVarCounter++}`;
        const copy = this.inOutCopy(arg, tmp);
        // With EN FALSE the copy-in must not run: a null pointer would fault
        if (call === enCall) this.deferredCopyIns.push(copy.declaration);
        else this.emit(`${inner}${copy.declaration}`);
        this.globalInOutTemps.set(arg.value, tmp);
        if (copy.copyOut !== "") this.pendingGlobalCopyOuts.push(copy.copyOut);
        hoisted.push(arg.value);
      }
    }
    return hoisted;
  }

  /**
   * The call whose copies the EN wrapper of `stmt` defers: an FB instance's
   * invocation guards its own outputs (generateFBInvocation).
   */
  private enDeferredCall(stmt: Statement): Expression | undefined {
    const call = this.enGuardedCall(stmt);
    return call !== undefined &&
      call.kind === "FunctionCallExpression" &&
      this.getFBInvocationType(call.functionName, call.instance) !== undefined
      ? undefined
      : call;
  }

  /** Write the copy-ins deferred to the EN guard of the current statement. */
  private flushDeferredCopyIns(indent: string): void {
    for (const line of this.deferredCopyIns) this.emit(`${indent}${line}`);
    this.deferredCopyIns = [];
  }

  /** The call of `stmt` that its EN/ENO guard wraps (see hasEnEno). */
  private enGuardedCall(stmt: Statement): Expression | undefined {
    const call =
      stmt.kind === "AssignmentStatement"
        ? stmt.value
        : stmt.kind === "FunctionCallStatement"
          ? stmt.call
          : undefined;
    if (
      call === undefined ||
      (call.kind !== "FunctionCallExpression" &&
        call.kind !== "MethodCallExpression")
    ) {
      return undefined;
    }
    if (
      stmt.kind === "FunctionCallStatement" &&
      call.kind === "MethodCallExpression" &&
      this.memberInstanceCall(call) !== undefined
    ) {
      return undefined;
    }
    return this.hasEnEno(call.arguments) ? call : undefined;
  }

  /**
   * Copy-in and copy-out of `arg` around a call that binds `tmp`: a composite
   * global under its lock, a UNION member through its proxy (its value as the
   * member's field type, so it binds the callee's `T&`).
   */
  private inOutCopy(
    copyArg: InOutCopyArg,
    tmp: string,
  ): { declaration: string; copyOut: string } {
    if (copyArg.valueRef === true) return this.inOutCopyCore(copyArg, tmp);
    // `F(o => ga[Tick()])`: the index is read once, before the lock, and the
    // copy-out stores into the same element (item 139)
    const indices = this.changingIndices(copyArg.value);
    const reads = indices.map((ix) => {
      const name = `__gri_${this.tempVarCounter++}`;
      const code = this.generateExpression(ix);
      this.argumentSnapshots.set(ix, name);
      return `const auto ${name} = strucpp::iec_snapshot(${code});`;
    });
    try {
      const core = this.inOutCopyCore(copyArg, tmp);
      return {
        declaration:
          reads.length === 0
            ? core.declaration
            : `${reads.join(" ")} ${core.declaration}`,
        copyOut: core.copyOut,
      };
    } finally {
      for (const ix of indices) this.argumentSnapshots.delete(ix);
    }
  }

  /** The indices of `value` that are no constants and not yet held in a snapshot. */
  private changingIndices(value: Expression): Expression[] {
    if (value.kind !== "VariableExpression") return [];
    return this.accessSteps(value)
      .flatMap((st) => (st.kind === "subscript" ? st.indices : []))
      .filter(
        (ix) =>
          !this.isConstantExpression(ix) && !this.argumentSnapshots.has(ix),
      );
  }

  /** Read those indices once, ahead of the statements that repeat `value`; the caller releases them. */
  private holdIndices(value: Expression, indent: string): Expression[] {
    const indices = this.changingIndices(value);
    for (const ix of indices) {
      const name = `__gri_${this.tempVarCounter++}`;
      this.emit(
        `${indent}const auto ${name} = strucpp::iec_snapshot(${this.generateExpression(ix)});`,
      );
      this.argumentSnapshots.set(ix, name);
    }
    return indices;
  }

  /** The value a copied in/out of type `type` starts at, and the way back from it. */
  private copiedInOut(
    type: TypeReference | undefined,
    value: Expression,
  ): { copyIn: string; copyBack: (from: string) => string } {
    const read = this.generateLvalue(value);
    const plain =
      value.kind === "VariableExpression" && value.unionMember === true
        ? `union_value(${read})`
        : read;
    const copyIn =
      value.inOutEnum !== undefined
        ? this.inOutEnumCast(value, plain, true)
        : plain === read &&
            value.structCopyFrom !== undefined &&
            value.structCopyTo !== undefined
          ? this.structBaseCopyExpression(
              read,
              value.structCopyFrom,
              value.structCopyTo,
            )
          : plain;
    // TIME bound to an LTIME in-out (or the reverse): narrowed on the way
    const narrowing =
      type === undefined ? {} : this.temporalInOutNarrowing(type, value);
    const narrow = (fn: string | undefined, v: string): string =>
      fn === undefined ? v : `${fn}(static_cast<int64_t>(${v}))`;
    return {
      copyIn: narrow(narrowing.narrowIn, copyIn),
      copyBack: (from) =>
        this.inOutEnumCast(value, narrow(narrowing.narrowOut, from), false),
    };
  }

  /** Enumeration `name` as a body writes it: qualified where a variable of its name hides it. */
  private enumInBody(name: string): string {
    const upper = name.toUpperCase();
    const own = this.currentFBName ?? this.currentProgramName;
    const hidden =
      this.currentScopeVarTypes.has(upper) ||
      (own !== undefined && this.accessLookup.field(own, name) !== undefined) ||
      this.classMemberFunctionNames().has(upper) ||
      this.memberBlocks(own).some((block) =>
        block.declarations.some((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        ),
      );
    return hidden ? `::strucpp::${name}` : name;
  }

  /** `code` cast to the base of the enumeration `from`, then to the enumeration `target`. */
  private enumCasts(
    code: string,
    base: string | undefined,
    from: string | undefined,
    target: string | undefined,
  ): string {
    let cast = code;
    if (base !== undefined) {
      const inner =
        from !== undefined
          ? `static_cast<${this.enumInBody(from)}>(${cast})`
          : cast;
      cast = `static_cast<${this.typeCodeGen.mapTypeToCpp(base)}>(${inner})`;
    }
    return target === undefined
      ? cast
      : `static_cast<${this.enumInBody(target)}>(${cast})`;
  }

  /** An output's value `code` as the capture target `arg` stores it (enumCapture). */
  private capturedEnum(arg: Expression, code: string): string {
    const { base, from, target } = arg.enumCapture ?? {};
    return this.enumCasts(code, base, from, target);
  }

  /** `code` as the in/out's enumeration (`into`), or back as the argument's (inOutEnum). */
  private inOutEnumCast(arg: Expression, code: string, into: boolean): string {
    const e = arg.inOutEnum;
    if (e === undefined) return code;
    return into
      ? this.enumCasts(code, e.base, e.arg, e.param)
      : this.enumCasts(code, e.base, e.param, e.arg);
  }

  private inOutCopyCore(
    copyArg: InOutCopyArg,
    tmp: string,
  ): { declaration: string; copyOut: string } {
    const { value: arg, cppType, once, addressInto, property } = copyArg;
    if (copyArg.valueRef === true) {
      return {
        declaration: `auto& ${tmp} = strucpp::iec_value_ref(${this.renderInOutBound(arg)});`,
        copyOut: "",
      };
    }
    // A REFERENCE TO in-out: bound to the variable itself when it is a plain
    // lvalue of the target type, else to a copy of the target type
    if (copyArg.referenceParam === true && cppType !== undefined) {
      const upper = arg.name.toUpperCase();
      if (
        copyArg.bindsTarget === true &&
        arg.unionMember !== true &&
        !this.programExternals.has(upper) &&
        !this.compositeExternals.has(upper) &&
        this.lastFieldBitIndex(arg) === undefined
      ) {
        return {
          declaration: `${cppType} ${tmp}(${this.generateLvalue(arg)});`,
          copyOut: "",
        };
      }
      const copy = this.inOutCopy(
        { value: arg, cppType: `${cppType}::target_type` },
        `${tmp}_v`,
      );
      return {
        declaration: `${copy.declaration} ${cppType} ${tmp}(${tmp}_v);`,
        copyOut: copy.copyOut,
      };
    }
    const captureFrom = arg.structCaptureFrom;
    const captureTo = arg.structCaptureTo;
    const capture = captureFrom !== undefined && captureTo !== undefined;
    const propWrite =
      property === true ? this.detectPropertyWrite(arg) : undefined;
    if (propWrite !== undefined && cppType !== undefined) {
      const outValue = capture
        ? this.structBaseCopyExpression(tmp, captureFrom, captureTo)
        : this.capturedEnum(arg, tmp);
      return {
        declaration: `${cppType} ${tmp};`,
        copyOut: `${this.propertySetterCall(propWrite, outValue)};`,
      };
    }
    const read = this.generateVariableExpression(arg);
    const copyIn =
      copyArg.ltimeIntoTime === true
        ? `TO_LTIME(${read})`
        : arg.inOutEnum !== undefined
          ? this.inOutEnumCast(
              arg,
              arg.unionMember === true ? `union_value(${read})` : read,
              true,
            )
          : arg.unionMember === true
            ? `union_value(${read})`
            : arg.structCopyFrom !== undefined && arg.structCopyTo !== undefined
              ? this.structBaseCopyExpression(
                  read,
                  arg.structCopyFrom,
                  arg.structCopyTo,
                )
              : read;
    const upper = arg.name.toUpperCase();
    // A pointer output into an integer: no copy in, its address copied out.
    // An enumeration output into another type, or the reverse: its value cast.
    if (
      (addressInto !== undefined || arg.enumCapture !== undefined) &&
      cppType !== undefined
    ) {
      const out =
        addressInto !== undefined
          ? this.addressAsInteger(addressInto, tmp)
          : this.capturedEnum(arg, tmp);
      const store = copyArg.sharedElement
        ? this.compositeGlobalStore(arg, out)
        : (this.bitStore(arg, out) ??
          (this.compositeExternals.has(upper) ||
          this.indexesExternalString(arg) ||
          this.isLockedLocalReferenceStore(arg)
            ? this.compositeGlobalStore(arg, out)
            : this.programExternals.has(upper) &&
                arg.fieldAccess.length === 0 &&
                !this.indexesExternalScalar(arg) &&
                !arg.isDereference
              ? this.externalScalarStore(arg, out)
              : `${read} = ${out};`));
      return { declaration: `${cppType} ${tmp};`, copyOut: store };
    }
    // A long temporal temporary copied back into its 32-bit form: narrowed
    const outOf = (v: string): string =>
      copyArg.narrowOut !== undefined
        ? `${copyArg.narrowOut}(static_cast<int64_t>(${v}))`
        : copyArg.widenOut !== undefined
          ? `${copyArg.widenOut}(${v})`
          : copyArg.ltimeIntoTime === true
            ? `LTIME_TO_TIME_VALUE(static_cast<int64_t>(${v}))`
            : v;
    const outRaw = outOf(tmp);
    const out = capture
      ? this.structBaseCopyExpression(outRaw, captureFrom, captureTo)
      : this.inOutEnumCast(arg, outRaw, false);
    const structBack =
      arg.structCopyFrom !== undefined && arg.structCopyTo !== undefined
        ? { from: arg.structCopyFrom, to: arg.structCopyTo }
        : undefined;
    const bitStore = this.bitStore(arg, out);
    // A dereference, a REFERENCE TO or a bit is no lvalue a reference can hold.
    const plainLvalue =
      bitStore === undefined &&
      !arg.isDereference &&
      arg.accessChain?.some((s) => s.kind === "dereference") !== true &&
      this.scopeRefKind(upper) !== "reference_to";
    const copyOut =
      copyArg.sharedElement === true
        ? this.compositeGlobalStore(arg, out, structBack)
        : bitStore !== undefined
          ? bitStore
          : this.compositeExternals.has(upper) ||
              this.indexesExternalString(arg) ||
              this.isLockedLocalReferenceStore(arg)
            ? this.compositeGlobalStore(arg, out, structBack)
            : this.programExternals.has(upper) &&
                arg.fieldAccess.length === 0 &&
                !this.indexesExternalScalar(arg) &&
                !arg.isDereference
              ? this.externalScalarStore(arg, out)
              : structBack !== undefined
                ? this.structBaseCopyBackStatement(
                    read,
                    out,
                    structBack.from,
                    structBack.to,
                  )
                : `${read} = ${out};`;
    const narrowed = (v: string): string =>
      copyArg.narrowIn !== undefined
        ? `${copyArg.narrowIn}(static_cast<int64_t>(${v}))`
        : v;
    // A temporary of the parameter's type when the argument's type differs.
    const declaration =
      capture && cppType !== undefined
        ? `${cppType} ${tmp};`
        : cppType !== undefined
          ? `${cppType} ${tmp}; ${tmp} = ${narrowed(copyIn)};`
          : `auto ${tmp} = ${copyIn};`;
    if (
      !capture &&
      once === true &&
      plainLvalue &&
      cppType !== undefined &&
      copyOut === `${read} = ${out};`
    ) {
      const inOf = (v: string): string =>
        narrowed(copyArg.ltimeIntoTime === true ? `TO_LTIME(${v})` : v);
      return {
        declaration: `auto& ${tmp}_ref = ${read}; ${cppType} ${tmp}; ${tmp} = ${inOf(`${tmp}_ref`)};`,
        copyOut: `${tmp}_ref = ${out};`,
      };
    }
    return { declaration, copyOut };
  }

  /**
   * A TIME, DATE, TOD or DT variable bound by copy to an in-out of its long
   * form, or the reverse: the narrowing the copy-out (narrowOut) or copy-in
   * (narrowIn) applies, as LTIME_TO_TIME does. Empty for any other pair.
   */
  private temporalInOutNarrowing(
    param: TypeReference,
    value: Expression,
  ): { narrowOut?: string; narrowIn?: string; widenOut?: string } {
    if (
      (param.referenceKind ?? "none") !== "none" ||
      param.arrayDimensions !== undefined
    ) {
      return {};
    }
    const p = canonicalElementaryName(
      this.elementaryThroughAliases(param.name),
    );
    const a = this.temporalBase(value);
    for (const [short, long, kind] of [
      ["TIME", "LTIME", "duration"],
      ["DATE", "LDATE", "date"],
      ["TOD", "LTOD", "tod"],
      ["DT", "LDT", "dt"],
    ] as const) {
      const { narrow, widen } = TEMPORAL_CPP[kind];
      if (p === long && a === short) return { narrowOut: narrow };
      if (p === short && a === long) {
        return { narrowIn: narrow, widenOut: widen };
      }
    }
    return {};
  }

  /** `v.N := value` for a bit access `v.N` (see generateAssignmentStatement); undefined otherwise. */
  private bitStore(
    target: VariableExpression,
    value: string,
  ): string | undefined {
    const bitIdx = this.lastFieldBitIndex(target);
    if (bitIdx === undefined) return undefined;
    const baseVar: VariableExpression = {
      ...target,
      fieldAccess: target.fieldAccess.slice(0, -1),
    };
    if (target.accessChain) {
      const trimmed = this.trimLastFieldFromAccessChain(target.accessChain);
      if (trimmed) baseVar.accessChain = trimmed;
      else delete baseVar.accessChain;
    }
    const bit = (base: string): string =>
      `(${base} & ~(1ULL << ${bitIdx})) | ((${value} ? 1ULL : 0ULL) << ${bitIdx})`;
    // `ri.1 := b` through a shared reference: the value first, then one
    // read-modify-write under the lock of the global it is bound into
    if (
      baseVar.fieldAccess.length === 0 &&
      baseVar.subscripts.length === 0 &&
      !baseVar.isDereference &&
      this.isLockedSharedReference(target.name.toUpperCase())
    ) {
      const tmp = `__gbv_${this.tempVarCounter++}`;
      const stored = `(static_cast<uint64_t>(__glk->get()) & ~(1ULL << ${bitIdx})) | ((${tmp} ? 1ULL : 0ULL) << ${bitIdx})`;
      const store = this.lockedReferenceAccess(
        target.name,
        target,
        `__glk->set(static_cast<decltype(__glk->get())>(${stored}));`,
      );
      return `{ const bool ${tmp} = static_cast<bool>(${value}); ${store}; }`;
    }
    // A bit of a scalar VAR_EXTERNAL: the value first (it may read the
    // global), then one read-modify-write under the global's lock
    if (
      baseVar.fieldAccess.length === 0 &&
      !baseVar.isDereference &&
      !this.indexesExternalScalar(baseVar) &&
      this.programExternals.has(target.name.toUpperCase()) &&
      !this.compositeExternals.has(target.name.toUpperCase())
    ) {
      const tmp = `__gbv_${this.tempVarCounter++}`;
      const stored = `(static_cast<uint64_t>(__glk->get()) & ~(1ULL << ${bitIdx})) | ((${tmp} ? 1ULL : 0ULL) << ${bitIdx})`;
      return `{ const bool ${tmp} = static_cast<bool>(${value}); ${target.name}->with_lock([&](decltype(${target.name}->read())* __glk){ __glk->set(static_cast<decltype(__glk->get())>(${stored})); }); }`;
    }
    // An index that calls (`arr[IDX()].P.2`) is evaluated once: the object is bound first
    const once = this.indexCalls(baseVar);
    // `fb.P.4 := v`: the property's value read, the bit set, the value written back
    const propWrite = this.detectPropertyWrite(baseVar);
    if (propWrite) {
      const name = propWrite.propertyName;
      const valueType = (get: string): string =>
        propWrite.referenceProperty === true
          ? `typename std::remove_reference_t<decltype(${get})>::value_type`
          : `decltype(${get})`;
      if (once && propWrite.objectCode.endsWith(".")) {
        const get = `__bo.get_${name}()`;
        const boundWrite: PropertyWriteTarget = {
          ...propWrite,
          objectCode: "__bo.",
          objectExpr: "__bo",
        };
        const set = this.propertySetterCall(
          boundWrite,
          `static_cast<${valueType(get)}>(${bit(get)})`,
        );
        return `{ auto&& __bo = ${propWrite.objectCode.slice(0, -1)}; ${set}; }`;
      }
      const read = this.generateExpression(baseVar);
      return `${this.propertySetterCall(
        propWrite,
        `static_cast<${valueType(read)}>(${bit(read)})`,
      )};`;
    }
    const baseCode = this.generateLvalue(baseVar);
    if (once) return `{ auto& __bv = ${baseCode}; __bv = ${bit("__bv")}; }`;
    return `${baseCode} = ${bit(baseCode)};`;
  }

  /** An index of `expr` calls a function or method: evaluating the access twice repeats the call. */
  private indexCalls(expr: VariableExpression): boolean {
    const indices = [
      ...expr.subscripts,
      ...(expr.accessChain ?? []).flatMap((st) =>
        st.kind === "subscript" ? st.indices : [],
      ),
    ];
    let calls = false;
    for (const idx of indices) {
      walkAST(idx, (node) => {
        if (
          node.kind === "FunctionCallExpression" ||
          node.kind === "MethodCallExpression"
        ) {
          calls = true;
        }
      });
    }
    return calls;
  }

  /** Write the queued copy-outs of the current statement. */
  private flushGlobalCopyOuts(indent: string): void {
    for (const line of this.pendingGlobalCopyOuts) {
      this.emit(`${indent}${line}`);
    }
    this.pendingGlobalCopyOuts = [];
  }

  /**
   * Compound statement: a call in its header may run many times (a WHILE
   * condition) or not at all (an ELSIF condition), so the copies cannot sit
   * before and after the statement. Mark the calls; generateExpression wraps
   * each in a lambda that copies in, calls and copies out.
   */
  private registerGlobalInOutCallWraps(stmt: Statement): Expression[] {
    const calls = this.findGlobalInOutCalls(stmt);
    for (const { call, args } of calls) {
      this.globalInOutCallWraps.set(call, args);
    }
    return calls.map(({ call }) => call);
  }

  /**
   * ST evaluates operands and arguments left to right (IEC 61131-3 7.3.2);
   * C++ leaves the order of a call's arguments and of most operators open.
   * Where a call in `stmt` writes a variable (an in-out, an output, a global
   * through its callee) that another part of the statement reads or writes,
   * the operator or argument list where the two meet is marked to be emitted
   * in order: sequencedBinaries, sequencedCalls. A call of `copyCalls` (a
   * simple statement's by-copy calls) in such a conflict is copied in and out
   * around the call itself when every conflict it is in can be ordered, so
   * the rest of the statement sees the callee's writes in that order; else
   * its copy stays around the statement. Returns the calls copied in place
   * and the nodes marked.
   */
  private registerEvaluationOrder(
    stmt: Statement,
    copyCalls: Array<{ call: Expression; args: InOutCopyArg[] }>,
    compound: boolean,
  ): { wrapped: Expression[]; ordered: Expression[] } {
    const wrapped: Expression[] = [];
    const ordered: Expression[] = [];
    if (
      !compound &&
      stmt.kind !== "FunctionCallStatement" &&
      stmt.kind !== "AssignmentStatement"
    ) {
      return { wrapped, ordered };
    }
    const parent = new Map<ASTNode, ASTNode>();
    // Calls, and PROPERTY reads whose getter reads or writes beyond its instance
    const calls: Expression[] = [];
    const vars: VariableExpression[] = [];
    const stack: Array<{ node: ASTNode; owner: ASTNode | undefined }> = [
      { node: stmt, owner: undefined },
    ];
    while (stack.length > 0) {
      const { node, owner } = stack.pop()!;
      if (owner !== undefined) parent.set(node, owner);
      if (node !== stmt && node.kind.endsWith("Statement")) continue;
      if (
        node.kind === "FunctionCallExpression" ||
        node.kind === "MethodCallExpression"
      ) {
        calls.push(node as FunctionCallExpression | MethodCallExpression);
      } else if (node.kind === "VariableExpression") {
        vars.push(node as VariableExpression);
      }
      const children = getChildren(node);
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i];
        if (child === undefined || child === null) continue;
        stack.push({ node: child, owner: node });
      }
    }
    const effects = new Map<ASTNode, CallEffects>();
    for (const c of calls) {
      effects.set(
        c,
        this.callEffects(c as FunctionCallExpression | MethodCallExpression),
      );
    }
    for (const v of vars) {
      const getter = this.propertyAccessEffects(v);
      if (getter === undefined || (!getter.reads && !getter.writes)) continue;
      calls.push(v);
      effects.set(v, { bound: new Set(), ...getter });
    }
    if (calls.length === 0) return { wrapped, ordered };
    for (const c of calls) {
      if (c.kind === "VariableExpression") continue;
      const call = c as FunctionCallExpression | MethodCallExpression;
      if (!this.argumentsMeetDefaults(call)) continue;
      this.sequencedCalls.add(call);
      this.defaultsAfterArguments.add(call);
      ordered.push(call);
    }
    if (![...effects.values()].some((e) => e.writes || e.bound.size > 0)) {
      return { wrapped, ordered };
    }
    const chain = (n: ASTNode): ASTNode[] => {
      const out = [n];
      for (let p = parent.get(n); p !== undefined; p = parent.get(p)) {
        out.push(p);
      }
      return out;
    };
    // The by-copy call owning an argument value, and each one's verdict
    const copyCallSet = new Set(copyCalls.map(({ call }) => call));
    const copyOwner = new Map<ASTNode, Expression>();
    for (const { call, args } of copyCalls) {
      for (const a of args) copyOwner.set(a.value, call);
    }
    const verdict = new Map<Expression, boolean>();
    const note = (c: Expression | undefined, ok: boolean): void => {
      if (c === undefined || !copyCallSet.has(c)) return;
      verdict.set(c, ok && verdict.get(c) !== false);
    };
    const mark = (n: Expression, set: Set<Expression>): void => {
      if (set.has(n)) return;
      set.add(n);
      ordered.push(n);
    };
    const target =
      stmt.kind === "AssignmentStatement" ? stmt.target : undefined;
    for (const w of calls) {
      const e = effects.get(w)!;
      if (!e.writes && e.bound.size === 0) continue;
      const wChain = chain(w);
      const wSet = new Set(wChain);
      for (const x of [...vars, ...calls]) {
        if (wSet.has(x)) continue;
        const xChain = chain(x);
        // Inside w: evaluated before w's call
        if (xChain.includes(w)) continue;
        const hit =
          (x.kind === "VariableExpression" &&
            (e.writes || e.bound.has(x.name.toUpperCase()))) ||
          effects.get(x)?.reads === true;
        if (!hit) continue;
        const xSet = new Set(xChain);
        const lca = wChain.find((n) => xSet.has(n));
        let ok = false;
        if (lca?.kind === "BinaryExpression") {
          mark(lca as Expression, this.sequencedBinaries);
          ok = true;
        } else if (
          (lca?.kind === "FunctionCallExpression" ||
            lca?.kind === "MethodCallExpression") &&
          this.argumentPassing(
            lca as FunctionCallExpression | MethodCallExpression,
          ) !== undefined
        ) {
          mark(lca as Expression, this.sequencedCalls);
          ok = true;
        } else if (
          lca === stmt &&
          x === target &&
          x.kind === "VariableExpression" &&
          this.lastFieldBitIndex(x) === undefined
        ) {
          // The target itself, stored after its value: the copy-out comes first
          ok = true;
        }
        note(w, ok);
        for (const n of xChain) note(copyOwner.get(n), ok);
      }
    }
    // In the right operand of AND_THEN or OR_ELSE, which may not run
    const guarded = (call: Expression): boolean =>
      chain(call).some((n) => {
        const p = parent.get(n) as BinaryExpression | undefined;
        return (
          p?.kind === "BinaryExpression" &&
          (p.operator === "AND_THEN" || p.operator === "OR_ELSE") &&
          p.right === n
        );
      });
    for (const { call, args } of copyCalls) {
      // A call with EN/ENO is emitted from a copy of its node: copied around the statement
      const callArgs = (call as FunctionCallExpression | MethodCallExpression)
        .arguments;
      if (this.hasEnEno(callArgs)) continue;
      if (verdict.get(call) !== true && !guarded(call)) continue;
      this.globalInOutCallWraps.set(call, args);
      wrapped.push(call);
    }
    return { wrapped, ordered };
  }

  /**
   * Whether an input `call` leaves out has a default (lower-input-defaults.ts)
   * that reads what an argument writes, or writes what one may read: the
   * defaults are then evaluated after every argument.
   */
  private argumentsMeetDefaults(
    call: FunctionCallExpression | MethodCallExpression,
  ): boolean {
    if (call.arguments.every((a) => this.isConstantExpression(a.value))) {
      return false;
    }
    const given = this.boundParameters(call);
    if (given === undefined) return false;
    const names = new Set([...given.values()].map((p) => p.name));
    let reads = false;
    let writes = false;
    const varBlocks =
      this.calleeVarBlocks(call) ??
      (call.kind === "FunctionCallExpression"
        ? this.libraryFunctionDeclaration(call.functionName)?.varBlocks
        : undefined);
    for (const block of varBlocks ?? []) {
      if (block.blockType !== "VAR_INPUT") continue;
      for (const { names: inputs, initialValue: value } of block.declarations) {
        if (
          value?.kind !== "FunctionCallExpression" ||
          !isInputDefaultFunction(value.functionName) ||
          inputs.every((n) => names.has(n.toUpperCase()))
        ) {
          continue;
        }
        const effects = this.calleeEffects(value);
        reads ||= effects.reads;
        writes ||= effects.writes;
      }
    }
    if (writes || !reads) return writes;
    return call.arguments.some((a) => {
      const effects = this.valueEffects(a.value);
      return effects.writes || effects.bound.size > 0;
    });
  }

  /**
   * The root names `call` binds through its arguments by reference or copy:
   * in-outs, outputs and REFERENCE TO inputs.
   */
  private argumentBoundRoots(
    call: FunctionCallExpression | MethodCallExpression,
  ): Set<string> {
    const bound = new Set<string>();
    const params = this.boundParameters(call);
    for (const arg of call.arguments) {
      const p = params?.get(arg);
      const byRef =
        arg.isOutput ||
        arg.inOutCopy === true ||
        arg.inOutBindsTarget === true ||
        p?.blockType === "VAR_IN_OUT" ||
        (p?.blockType === "VAR_INPUT" &&
          p.type.referenceKind === "reference_to");
      if (byRef && arg.value.kind === "VariableExpression") {
        bound.add(arg.value.name.toUpperCase());
      }
    }
    return bound;
  }

  /**
   * What a call may change or read beyond its arguments' values: the root
   * names it binds by reference (in-outs, outputs, REFERENCE TO inputs, ENO,
   * the instance a METHOD writes), and whether its callee writes or reads
   * other state (a global, through a pointer).
   */
  private callEffects(
    call: FunctionCallExpression | MethodCallExpression,
  ): CallEffects {
    const bound = this.argumentBoundRoots(call);
    const method = this.calledMethod(call);
    if (method === undefined) return { bound, ...this.calleeEffects(call) };
    const effects = this.methodEffects(method);
    // A METHOD writing its instance: the object, or every member of this POU
    if (effects.instance) {
      if (method.own) {
        for (const block of this.memberBlocks(
          this.currentFBName ?? this.currentProgramName,
        )) {
          for (const decl of block.declarations) {
            for (const n of decl.names) bound.add(n.toUpperCase());
          }
        }
        bound.add("THIS");
      } else if (method.object !== undefined) {
        bound.add(method.object.toUpperCase());
      }
    }
    return { bound, reads: effects.reads, writes: effects.writes };
  }

  /**
   * The METHOD `call` calls: the type its implementations are looked up in,
   * whether that lookup is exact (SUPER) or covers overrides, whether it runs
   * on the current POU's own instance (bare, THIS, SUPER) and else the root
   * name of the instance and whether that is held by value (not through a
   * pointer, reference, in-out or interface); undefined for any other call.
   */
  private calledMethod(
    call: FunctionCallExpression | MethodCallExpression,
  ): CalledMethod | undefined {
    const current = this.currentFBName ?? this.currentProgramName;
    if (call.kind === "MethodCallExpression") {
      let object = call.object;
      while (object.kind === "ParenthesizedExpression")
        object = object.expression;
      const owner = this.methodCallOwnerType(call.object);
      if (object.kind !== "VariableExpression") {
        return {
          name: call.methodName,
          owner,
          exact: false,
          own: false,
          byValue: false,
        };
      }
      const root = object.name.toUpperCase();
      const steps = this.accessSteps(object);
      if (root === "THIS" || root === "SUPER") {
        const direct = steps.every((s) => s.kind === "dereference");
        return {
          name: call.methodName,
          owner: direct
            ? root === "THIS"
              ? current
              : this.currentFBExtends
            : owner,
          exact: direct && root === "SUPER",
          own: true,
          byValue: direct || this.receiverByValue(undefined, steps),
        };
      }
      return {
        name: call.methodName,
        owner,
        exact: false,
        own: false,
        object: root,
        byValue: !object.isDereference && this.receiverByValue(root, steps),
      };
    }
    if (call.instance !== undefined) return undefined;
    const name = call.functionName;
    if (name.includes(".")) {
      const dot = name.indexOf(".");
      const prefix = name.substring(0, dot);
      const upper = prefix.toUpperCase();
      const owner = this.dottedCallOwnerType(prefix);
      const method = name.substring(dot + 1);
      if (this.findMethodDeclaration(owner, method) === undefined) {
        return undefined;
      }
      const own = upper === "THIS" || upper === "SUPER";
      return {
        name: method,
        owner,
        exact: upper === "SUPER",
        own,
        ...(own ? {} : { object: prefix }),
        byValue: own || this.receiverByValue(upper, []),
      };
    }
    const decl = this.ownMethodCalled(call);
    return decl === undefined
      ? undefined
      : { name, owner: current, exact: false, own: true, byValue: true };
  }

  /**
   * A bit (`w.3`) or element (`a[i]`) store target whose root or an index
   * reads a variable passed by copy in the statement (`hoisted`): the store
   * follows the copy-outs, so it neither loses nor misplaces them.
   */
  private targetReadsCopiedRoot(
    target: Expression,
    hoisted: readonly VariableExpression[],
  ): boolean {
    if (hoisted.length === 0 || target.kind !== "VariableExpression") {
      return false;
    }
    const copied = new Set(hoisted.map((h) => h.name.toUpperCase()));
    const steps = this.accessSteps(target);
    const bit = this.lastFieldBitIndex(target) !== undefined;
    const indexReads = steps.some(
      (st) =>
        st.kind === "subscript" &&
        st.indices.some((ix) => {
          let reads = false;
          walkAST(ix, (n) => {
            if (
              n.kind === "VariableExpression" &&
              copied.has((n as VariableExpression).name.toUpperCase())
            ) {
              reads = true;
            }
          });
          return reads;
        }),
    );
    return (bit && copied.has(target.name.toUpperCase())) || indexReads;
  }

  /**
   * How an element store target's non-constant indices are ordered against
   * the assigned value's calls: all read first when one reads a root a call
   * there binds through an argument (`a[i] := FR(io := i)`); else, when the
   * value's calls or getters may change what an index reads (`a[g] :=
   * FG()`, `b[fb.k] := fb.M()`, `a[FH()] := FG()`), "value first": the
   * value into a copy, then the indices; else none.
   */
  private indicesReadByBoundArguments(
    stmt: AssignmentStatement,
  ): Expression[] | "value first" {
    const target = stmt.target;
    if (target.kind !== "VariableExpression") return [];
    const indices = this.accessSteps(target).flatMap((st) =>
      st.kind === "subscript"
        ? st.indices.filter((ix) => !this.isConstantExpression(ix))
        : [],
    );
    if (indices.length === 0) return [];
    const argumentBound = new Set<string>();
    walkAST(stmt.value, (n) => {
      if (
        n.kind === "FunctionCallExpression" ||
        n.kind === "MethodCallExpression"
      ) {
        for (const root of this.argumentBoundRoots(
          n as FunctionCallExpression | MethodCallExpression,
        )) {
          argumentBound.add(root);
        }
      }
    });
    if (indices.some((ix) => this.indexMayChange(ix, argumentBound, false))) {
      return indices;
    }
    const { bound, writes } = this.valueEffects(stmt.value);
    if (bound.size === 0 && !writes) return [];
    return indices.some((ix) => this.indexMayChange(ix, bound, writes))
      ? "value first"
      : [];
  }

  /**
   * What the calls and PROPERTY getters in `value` may change: the roots
   * they bind or whose instance a METHOD writes (callEffects), and whether
   * any writes other state.
   */
  private valueEffects(value: Expression): {
    bound: Set<string>;
    writes: boolean;
  } {
    const bound = new Set<string>();
    let writes = false;
    walkAST(value, (n) => {
      if (
        n.kind === "FunctionCallExpression" ||
        n.kind === "MethodCallExpression"
      ) {
        const e = this.callEffects(
          n as FunctionCallExpression | MethodCallExpression,
        );
        for (const root of e.bound) bound.add(root);
        if (e.writes) writes = true;
      } else if (n.kind === "VariableExpression") {
        if (
          this.propertyAccessEffects(n as VariableExpression)?.writes === true
        ) {
          writes = true;
        }
      }
    });
    return { bound, writes };
  }

  /** Index `ix` reads a root in `bound`, or anything (a variable or call) when `writes`. */
  private indexMayChange(
    ix: Expression,
    bound: ReadonlySet<string>,
    writes: boolean,
  ): boolean {
    let reads = false;
    walkAST(ix, (n) => {
      if (n.kind === "VariableExpression") {
        if (writes || bound.has((n as VariableExpression).name.toUpperCase())) {
          reads = true;
        }
      } else if (
        writes &&
        (n.kind === "FunctionCallExpression" ||
          n.kind === "MethodCallExpression")
      ) {
        reads = true;
      }
    });
    return reads;
  }

  /** The access steps of `v` after its root, in order. */
  private accessSteps(v: VariableExpression): AccessStep[] {
    return (
      v.accessChain ?? [
        ...(v.subscripts.length > 0
          ? [{ kind: "subscript" as const, indices: v.subscripts }]
          : []),
        ...v.fieldAccess.map((name) => ({ kind: "field" as const, name })),
      ]
    );
  }

  /**
   * Whether the instance that `root` (undefined: this instance) and `steps`
   * name is held by value: no pointer, reference or in-out on the way, so it
   * is no other variable and its type is the declared one.
   */
  private receiverByValue(
    root: string | undefined,
    steps: readonly AccessStep[],
  ): boolean {
    if (!this.ast) return false;
    let type: string | undefined = this.currentFBName;
    if (root !== undefined) {
      if (this.scopeInOutNames.has(root) || this.scopeInOutRefs.has(root)) {
        return false;
      }
      const ref =
        this.currentScopeVarTypeRefs.get(root) ??
        this.namespaceGlobalTypeRef(root);
      if (ref === undefined)
        return this.reachedProgramNamed(root) !== undefined;
      if ((ref.referenceKind ?? "none") !== "none") return false;
      type = ref.name;
    }
    for (const step of steps) {
      if (step.kind === "dereference" || type === undefined) return false;
      if (step.kind === "field") {
        const decl = resolveFieldDeclarationUtil(type, step.name, this.ast);
        if (decl === undefined) return false;
        if ((decl.type.referenceKind ?? "none") !== "none") return false;
        type = decl.type.name;
      } else if (step.kind === "subscript") {
        const element = resolveArrayElementAccessType(type, this.ast);
        if (element !== undefined) {
          if ((element.referenceKind ?? "none") !== "none") return false;
          type = element.name;
        }
      }
    }
    return true;
  }

  /**
   * The effects of a METHOD call: the union over the bodies it may run.
   * A callee whose body is not in this compile (a library method) reads and
   * writes its instance, and writes through a pointer parameter; a call on
   * an instance not held by value writes whatever its instance may be.
   */
  /**
   * The recorded effects of a library METHOD `method` calls: its block's (or
   * the nearest library base's declaring it); undefined when not recorded or
   * an override may run instead (not exact and the block may be extended).
   */
  private libraryMethodEffectsOf(
    method: CalledMethod,
  ): LibraryEffects | undefined {
    let owner = method.owner?.toUpperCase();
    for (let depth = 0; owner !== undefined && depth < 32; depth++) {
      if ((blockNamed(this.ast, owner) !== undefined) === true) {
        return undefined;
      }
      const effects = this.libraryMethodEffects.get(
        `${owner}.${method.name.toUpperCase()}`,
      );
      if (effects !== undefined) return effects;
      owner = this.libraryFBExtends.get(owner);
    }
    return undefined;
  }

  /** Library block `fb`, or a library base it extends, records that it implements interface `upper` or one extending it. */
  private libraryBlockImplements(fb: string, upper: string): boolean {
    let current: string | undefined = fb.toUpperCase();
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      for (const itf of this.libraryFBImplements.get(current) ?? []) {
        if (this.interfaceReaches(itf, upper)) return true;
      }
      current = this.libraryFBExtends.get(current);
    }
    return false;
  }

  /** The library blocks implementing interface `upper`, as their archives record. */
  private libraryImplementers(upper: string): string[] {
    return [...this.knownFBTypes].filter(
      (fb) =>
        (blockNamed(this.ast, fb) !== undefined) !== true &&
        this.libraryBlockImplements(fb, upper),
    );
  }

  private methodEffects(method: CalledMethod): BodyEffects {
    const aliased =
      !method.own &&
      (!method.byValue ||
        (method.owner !== undefined && this.isUserInterface(method.owner)) ||
        (method.owner !== undefined &&
          this.knownInterfaceTypes.has(method.owner.toUpperCase())));
    const bodies = this.methodBodies(method.owner, method.name, method.exact);
    // A call through an interface may also run a library block implementing it
    const libraryOwners =
      !method.exact &&
      method.owner !== undefined &&
      this.isUserInterface(method.owner)
        ? this.libraryImplementers(method.owner.toUpperCase())
        : [];
    // A block of this compile among them whose body is not here: unknown
    const unknownBody =
      bodies === undefined &&
      method.owner !== undefined &&
      this.implementingPous(method.owner) !== undefined;
    if (libraryOwners.length > 0 && !unknownBody) {
      const decl = this.findMethodDeclaration(method.owner, method.name);
      const pointer =
        decl === undefined || this.hasPointerParameter(decl.varBlocks);
      const out: BodyEffects = {
        reads: true,
        writes: pointer,
        instance: false,
      };
      for (const owner of libraryOwners) {
        const recorded = this.libraryMethodEffectsOf({ ...method, owner });
        if (recorded === undefined) {
          return { reads: true, writes: aliased || pointer, instance: true };
        }
        out.writes ||= recorded.writes === true;
        out.instance ||= recorded.instance === true;
      }
      for (const { decl: body, declaring, program } of bodies ?? []) {
        const e = this.bodyEffects(
          body.name,
          `${declaring.toUpperCase()}.${body.name.toUpperCase()}`,
          body.varBlocks,
          body.body,
          this.memberBlocks(declaring),
          { name: declaring, program },
        );
        out.writes ||= e.writes;
        out.instance ||= e.instance;
      }
      out.writes ||= aliased && out.instance;
      return out;
    }
    if (bodies === undefined) {
      const decl = this.findMethodDeclaration(method.owner, method.name);
      const pointer =
        decl === undefined || this.hasPointerParameter(decl.varBlocks);
      // A library METHOD whose archive records its effects
      const recorded = this.libraryMethodEffectsOf(method);
      if (recorded !== undefined) {
        const instance = recorded.instance === true;
        return {
          reads: true,
          writes: recorded.writes === true || pointer || (aliased && instance),
          instance,
        };
      }
      return { reads: true, writes: aliased || pointer, instance: true };
    }
    const out: BodyEffects = { reads: true, writes: false, instance: false };
    for (const { decl, declaring, program } of bodies) {
      const e = this.bodyEffects(
        decl.name,
        `${declaring.toUpperCase()}.${decl.name.toUpperCase()}`,
        decl.varBlocks,
        decl.body,
        this.memberBlocks(declaring),
        { name: declaring, program },
      );
      out.writes ||= e.writes;
      out.instance ||= e.instance;
    }
    out.writes ||= aliased && out.instance;
    return out;
  }

  /**
   * The METHOD bodies a call of `name` on a `type` may run, with the POU
   * declaring each: its own (`exact`), else every override in a block
   * deriving from it or implementing it; undefined when one is not in this
   * compile.
   */
  private methodBodies(
    type: string | undefined,
    name: string,
    exact: boolean,
  ):
    | Array<{ decl: MethodDeclaration; declaring: string; program: boolean }>
    | undefined {
    if (type === undefined || !this.ast) return undefined;
    const owners = exact ? [type] : this.implementingPous(type);
    if (owners === undefined) return undefined;
    const out: Array<{
      decl: MethodDeclaration;
      declaring: string;
      program: boolean;
    }> = [];
    for (const owner of owners) {
      const decl = this.findMethodDeclaration(owner, name);
      if (decl === undefined) return undefined;
      if (out.some((b) => b.decl === decl)) continue;
      const fb = this.ast.functionBlocks.find((f) => f.methods.includes(decl));
      const prog =
        fb === undefined
          ? this.ast.programs.find((p) => p.methods.includes(decl))
          : undefined;
      const declaring = fb?.name ?? prog?.name;
      if (declaring === undefined) return undefined;
      out.push({ decl, declaring, program: prog !== undefined });
    }
    return out;
  }

  /**
   * The POUs of this compile an instance of `type` may be: a user FUNCTION_BLOCK
   * and the blocks deriving from it, the blocks implementing a user INTERFACE,
   * a PROGRAM itself; undefined for a library type or an interface no block
   * implements.
   */
  private implementingPous(type: string): string[] | undefined {
    const upper = type.toUpperCase();
    if (this.implementingPousCache.has(upper)) {
      return this.implementingPousCache.get(upper);
    }
    let out: string[] | undefined;
    const ast = this.ast;
    if (ast !== undefined) {
      const fbs = ast.functionBlocks;
      // The blocks a block is, itself first, as far as this compile declares them
      const chain = (fb: (typeof fbs)[number]): Array<(typeof fbs)[number]> => {
        const seen: Array<(typeof fbs)[number]> = [];
        let f: (typeof fbs)[number] | undefined = fb;
        while (f !== undefined && !seen.includes(f) && seen.length < 32) {
          seen.push(f);
          const base: string | undefined = f.extends?.toUpperCase();
          f = fbs.find((g) => g.name.toUpperCase() === base);
        }
        return seen;
      };
      if (this.isUserInterface(upper)) {
        // A block whose library base implements it is one too
        const libraryBase = (fb: (typeof fbs)[number]): boolean => {
          const base = chain(fb).at(-1)?.extends;
          return base !== undefined && this.libraryBlockImplements(base, upper);
        };
        const found = fbs
          .filter(
            (fb) =>
              chain(fb).some((f) =>
                (f.implements ?? []).some((i) =>
                  this.interfaceReaches(i, upper),
                ),
              ) || libraryBase(fb),
          )
          .map((fb) => fb.name);
        out = found.length > 0 ? found : undefined;
      } else if (fbs.some((f) => f.name.toUpperCase() === upper)) {
        out = fbs
          .filter((fb) => chain(fb).some((f) => f.name.toUpperCase() === upper))
          .map((fb) => fb.name);
      } else {
        const prog = ast.programs.find((p) => p.name.toUpperCase() === upper);
        out = prog === undefined ? undefined : [prog.name];
      }
    }
    this.implementingPousCache.set(upper, out);
    return out;
  }

  /** Whether `type` names an INTERFACE declared in this compile. */
  private isUserInterface(type: string): boolean {
    const upper = type.toUpperCase();
    return (
      this.ast?.interfaces.some((i) => i.name.toUpperCase() === upper) === true
    );
  }

  /** Whether interface `name` is `target` or extends it, in this compile. */
  private interfaceReaches(name: string, target: string, depth = 0): boolean {
    const upper = name.toUpperCase();
    if (upper === target) return true;
    if (depth > 32) return false;
    const itf = this.ast?.interfaces.find(
      (i) => i.name.toUpperCase() === upper,
    );
    return (
      itf?.extends?.some((b) => this.interfaceReaches(b, target, depth + 1)) ===
      true
    );
  }

  /** Whether a VAR_INPUT or VAR_IN_OUT of `varBlocks` is a POINTER TO, REF_TO or REFERENCE TO. */
  private hasPointerParameter(varBlocks: readonly VarBlock[]): boolean {
    return varBlocks.some(
      (b) =>
        (b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT") &&
        b.declarations.some((d) => (d.type.referenceKind ?? "none") !== "none"),
    );
  }

  /**
   * The effects of the PROPERTY getters reading `v` runs (`f.P`, `THIS.P`,
   * an own `P`, `a.P.Q`), as a call's; undefined when it reads none. With
   * `stored`, `v` is assigned to: its last PROPERTY runs its setter.
   */
  private propertyAccessEffects(
    v: VariableExpression,
    stored = false,
  ): { reads: boolean; writes: boolean } | undefined {
    if (!this.ast) return undefined;
    const root = v.name.toUpperCase();
    const reads: Array<{ owner: string; prop: string }> = [];
    let type: string | undefined;
    if (root === "THIS") type = this.currentFBName;
    else if (root === "SUPER") type = this.currentFBExtends;
    else if (
      this.currentFBName !== undefined &&
      !this.currentScopeVarTypes.has(root) &&
      !this.isCurrentFunctionResult(root) &&
      this.resolvePropertyName(this.currentFBName, v.name) !== undefined
    ) {
      reads.push({ owner: this.currentFBName, prop: v.name });
      type = this.propertyTypeName(this.currentFBName, v.name);
    } else type = this.rootVariableType(root);
    for (const step of this.accessSteps(v)) {
      if (type === undefined) break;
      if (step.kind === "field") {
        const prop = this.resolvePropertyName(type, step.name);
        if (prop !== undefined) {
          reads.push({ owner: type, prop });
          type = this.propertyTypeName(type, prop);
        } else type = this.resolveMemberType(type, step.name);
      } else if (step.kind === "subscript") {
        type = resolveArrayElementTypeUtil(type, this.ast);
      }
    }
    if (reads.length === 0) return undefined;
    const out = { reads: false, writes: false };
    for (const [i, { owner, prop }] of reads.entries()) {
      const set = stored && i === reads.length - 1;
      const e = this.accessorEffects(owner, prop, set ? "SET" : "GET");
      out.reads ||= e.reads;
      out.writes ||= e.writes;
    }
    return out;
  }

  /** The effects of the getters or setters of PROPERTY `prop` an instance of `type` may run. */
  private accessorEffects(
    type: string,
    prop: string,
    kind: "GET" | "SET",
  ): { reads: boolean; writes: boolean } {
    // A library or unresolved accessor: not known, taken as reading and writing nothing
    const none = { reads: false, writes: false };
    const owners = this.implementingPous(this.resolvedTypeName(type) ?? type);
    if (owners === undefined || !this.ast) return none;
    const get = kind === "GET";
    const out = { reads: false, writes: false };
    const fbs = this.ast.functionBlocks;
    const upper = prop.toUpperCase();
    for (const owner of owners) {
      // The nearest block declaring the property
      let fb = fbs.find((f) => f.name.toUpperCase() === owner.toUpperCase());
      let decl: PropertyDeclaration | undefined;
      for (let depth = 0; fb !== undefined && depth < 32; depth++) {
        decl = fb.properties.find((p) => p.name.toUpperCase() === upper);
        if (decl !== undefined) break;
        const base = fb.extends?.toUpperCase();
        fb = fbs.find((f) => f.name.toUpperCase() === base);
      }
      if (fb === undefined || decl === undefined) return none;
      const methodName = get ? decl.getterMethod : decl.setterMethod;
      const method =
        methodName !== undefined
          ? fb.methods.find(
              (m) => m.name.toUpperCase() === methodName.toUpperCase(),
            )
          : undefined;
      if (methodName !== undefined && method === undefined) return none;
      const e = this.bodyEffects(
        method?.name ?? decl.name,
        `${fb.name.toUpperCase()}.${upper}#${kind}`,
        method?.varBlocks ??
          (get ? decl.getterVarBlocks : decl.setterVarBlocks) ??
          [],
        method?.body ?? (get ? decl.getter : decl.setter) ?? [],
        this.memberBlocks(fb.name),
        { name: fb.name, program: false },
      );
      out.reads ||= e.reads;
      // A getter storing into its instance changes what a later read gives
      out.writes ||= e.writes || (get && e.instance);
    }
    return out;
  }

  /**
   * The effects of creating a variable of `type`: the initial values of the
   * FUNCTION_BLOCKs and STRUCTs it holds, and the setters of the PROPERTYs
   * that `initial` names.
   */
  private creationEffects(
    type: TypeReference,
    initial: Expression | undefined,
  ): { reads: boolean; writes: boolean } {
    const out = { reads: false, writes: false };
    const add = (e: { reads: boolean; writes: boolean }): void => {
      out.reads ||= e.reads;
      out.writes ||= e.writes;
    };
    if ((type.referenceKind ?? "none") !== "none") return out;
    const name = type.arrayDimensions ? type.elementTypeName : type.name;
    if (name === undefined || (type.elementReferenceChain?.length ?? 0) > 0) {
      return out;
    }
    const upper = name.toUpperCase();
    const fb = blockNamed(this.ast, upper);
    const declared = fb === undefined ? typeNamed(this.ast, upper) : undefined;
    const def = fb ?? declared?.definition;
    // The type's own default, unless the variable has an initial value
    const own = initial === undefined ? declared?.defaultValue : undefined;
    if (def?.kind === "FunctionBlockDeclaration") {
      add(
        this.bodyEffects(
          "",
          `${upper}#CREATE`,
          this.memberBlocks(def.name),
          [],
          [],
          { name: def.name, program: false },
        ),
      );
    } else if (def?.kind === "StructDefinition") {
      for (const f of def.fields) {
        add(this.creationEffects(f.type, f.initialValue));
      }
    } else if (def?.kind === "ArrayDefinition") {
      add(this.creationEffects(def.elementType, undefined));
    } else if (def?.kind === "TypeReference") {
      add(this.creationEffects(def, undefined));
    }
    const value = initial ?? own;
    if (value !== undefined) this.initialSetterEffects(name, value, add);
    return out;
  }

  /** The effects of the setters `value` runs as the initial value of a `type`. */
  private initialSetterEffects(
    type: string,
    value: Expression,
    add: (effects: { reads: boolean; writes: boolean }) => void,
  ): void {
    if (value.kind === "ArrayLiteralExpression") {
      const element =
        this.ast === undefined
          ? undefined
          : resolveArrayElementTypeUtil(type, this.ast);
      for (const e of value.elements) {
        this.initialSetterEffects(element ?? type, e, add);
      }
    } else if (value.kind === "StructInitializerExpression") {
      for (const e of value.elements) {
        const prop = this.resolvePropertyName(type, e.name);
        if (prop !== undefined) add(this.accessorEffects(type, prop, "SET"));
        const member = this.resolveMemberType(type, e.name);
        if (member !== undefined) {
          this.initialSetterEffects(member, e.value, add);
        }
      }
    }
  }

  /** Each FUNCTION's and FUNCTION_BLOCK METHOD's effects (see CodeGenResult.pouEffects). */
  private collectPouEffects(ast: CompilationUnit): Map<string, BodyEffects> {
    const out = new Map<string, BodyEffects>();
    for (const f of ast.functions) {
      const upper = f.name.toUpperCase();
      out.set(
        upper,
        this.bodyEffects(f.name, upper, f.varBlocks, f.body, [], undefined),
      );
    }
    for (const fb of ast.functionBlocks) {
      for (const m of fb.methods) {
        out.set(
          `${fb.name.toUpperCase()}.${m.name.toUpperCase()}`,
          this.bodyEffects(
            m.name,
            `${fb.name.toUpperCase()}.${m.name.toUpperCase()}`,
            m.varBlocks,
            m.body,
            this.memberBlocks(fb.name),
            { name: fb.name, program: false },
          ),
        );
      }
    }
    return out;
  }

  /** The VAR blocks of FUNCTION_BLOCK or PROGRAM `owner` and its bases, in this compile. */
  private memberBlocks(owner: string | undefined): VarBlock[] {
    const out: VarBlock[] = [];
    let name = owner?.toUpperCase();
    for (let depth = 0; name !== undefined && depth < 32; depth++) {
      const current = name;
      const pou =
        blockNamed(this.ast, current) ??
        this.ast?.programs.find((p) => p.name.toUpperCase() === current);
      if (pou === undefined) break;
      out.push(...pou.varBlocks);
      name =
        pou.kind === "FunctionBlockDeclaration"
          ? pou.extends?.toUpperCase()
          : undefined;
    }
    return out;
  }

  /** Whether the callee of `call`, not a METHOD, writes or reads state other than its parameters (see callEffects). */
  private calleeEffects(call: FunctionCallExpression | MethodCallExpression): {
    reads: boolean;
    writes: boolean;
  } {
    const any = { reads: true, writes: true };
    const none = { reads: false, writes: false };
    if (call.kind === "MethodCallExpression") return any;
    const name = call.functionName;
    const upper = name.toUpperCase();
    if (
      call.instance !== undefined ||
      this.getFBInvocationType(name, call.instance) !== undefined
    ) {
      return any;
    }
    if (this.stdRegistry.resolveConversion(upper)) return none;
    if (this.stdRegistry.lookup(upper)) {
      if (upper === "MEMCMP") return { reads: true, writes: false };
      return upper === "MEMCPY" || upper === "MEMSET" || upper === "MEMMOVE"
        ? any
        : none;
    }
    const func = this.ast?.functions.find(
      (f) => f.name.toUpperCase() === upper,
    );
    if (func) {
      return this.bodyEffects(
        func.name,
        upper,
        func.varBlocks,
        func.body,
        [],
        undefined,
      );
    }
    // A library FUNCTION: only its parameters are known; one taking a pointer may write through it
    const lib = this.libraryFunctionDeclaration(name);
    if (lib !== undefined) {
      // An archive recording the FUNCTION's effects
      const recorded = this.libraryFunctions.get(upper)?.effects;
      if (recorded !== undefined) {
        return {
          reads: recorded.reads === true,
          writes:
            recorded.writes === true || this.hasPointerParameter(lib.varBlocks),
        };
      }
      return this.hasPointerParameter(lib.varBlocks) ? any : none;
    }
    return any;
  }

  /**
   * Run `analyze` with name resolution in the scope of a body being analysed
   * (bodyEffects): FUNCTION_BLOCK or PROGRAM `pou` (undefined: a FUNCTION)
   * and the variables of `blocks`, restoring the scope being emitted after.
   */
  private inBodyScope<T>(
    pou: { name: string; program: boolean } | undefined,
    resultName: string,
    blocks: readonly VarBlock[],
    analyze: () => T,
  ): T {
    const saved = {
      fb: this.currentFBName,
      ext: this.currentFBExtends,
      program: this.currentProgramName,
      fn: this.currentFunctionName,
      types: this.currentScopeVarTypes,
      refKinds: this.currentScopeVarRefKinds,
      typeRefs: this.currentScopeVarTypeRefs,
      inOutNames: this.scopeInOutNames,
      inOutRefs: this.scopeInOutRefs,
    };
    this.currentFBName = pou?.name;
    this.currentFBExtends =
      pou === undefined || pou.program
        ? undefined
        : blockNamed(this.ast, pou.name.toUpperCase())?.extends;
    this.currentProgramName = pou?.program === true ? pou.name : undefined;
    this.currentFunctionName = resultName;
    this.currentScopeVarTypes = new Map();
    this.currentScopeVarRefKinds = new Map();
    this.currentScopeVarTypeRefs = new Map();
    this.scopeInOutNames = new Set();
    this.scopeInOutRefs = new Set();
    for (const block of blocks) {
      for (const decl of block.declarations) {
        for (const n of decl.names) {
          const upper = n.toUpperCase();
          this.currentScopeVarTypes.set(upper, decl.type.name);
          this.currentScopeVarTypeRefs.set(upper, decl.type);
          const kind = decl.type.referenceKind ?? "none";
          if (kind !== "none") this.currentScopeVarRefKinds.set(upper, kind);
          else this.currentScopeVarRefKinds.delete(upper);
          if (block.blockType === "VAR_IN_OUT") this.scopeInOutNames.add(upper);
          else this.scopeInOutNames.delete(upper);
        }
      }
    }
    try {
      return analyze();
    } finally {
      this.currentFBName = saved.fb;
      this.currentFBExtends = saved.ext;
      this.currentProgramName = saved.program;
      this.currentFunctionName = saved.fn;
      this.currentScopeVarTypes = saved.types;
      this.currentScopeVarRefKinds = saved.refKinds;
      this.currentScopeVarTypeRefs = saved.typeRefs;
      this.scopeInOutNames = saved.inOutNames;
      this.scopeInOutRefs = saved.inOutRefs;
    }
  }

  /**
   * Whether a FUNCTION's, METHOD's or getter's body writes or reads state
   * other than its own variables, parameters and (a METHOD) its instance's
   * `members`: a global, through a pointer or REFERENCE TO, through a call
   * that does; and whether it writes one of `members` (`instance`). In-outs
   * and outputs are its callers' bindings. Names resolve in `pou`'s scope.
   */
  private bodyEffects(
    name: string,
    cacheKey: string,
    varBlocks: readonly VarBlock[],
    body: readonly Statement[],
    members: readonly VarBlock[],
    pou: { name: string; program: boolean } | undefined,
  ): BodyEffects {
    const cached = this.functionEffectsCache.get(cacheKey);
    if (cached !== undefined) return cached;
    // Recursion: assume the worst while the body is walked
    this.functionEffectsCache.set(cacheKey, {
      reads: true,
      writes: true,
      instance: true,
    });
    const result = this.inBodyScope(pou, name, [...members, ...varBlocks], () =>
      this.walkBodyEffects(name, varBlocks, body, members),
    );
    this.functionEffectsCache.set(cacheKey, result);
    return result;
  }

  /** The analysis of bodyEffects, in the body's scope. */
  private walkBodyEffects(
    name: string,
    varBlocks: readonly VarBlock[],
    body: readonly Statement[],
    members: readonly VarBlock[],
  ): BodyEffects {
    const key = name.toUpperCase();
    const locals = new Map<string, TypeReference>();
    for (const block of [...varBlocks, ...members]) {
      // A block's in-out member refers to its caller's variable
      if (
        block.blockType === "VAR_EXTERNAL" ||
        (members.includes(block) && block.blockType === "VAR_IN_OUT")
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        for (const n of decl.names) {
          if (!locals.has(n.toUpperCase()))
            locals.set(n.toUpperCase(), decl.type);
        }
      }
    }
    // The instance's own members, as far as no variable of the body hides them
    const memberNames = new Set<string>();
    for (const block of members) {
      if (
        block.blockType === "VAR_EXTERNAL" ||
        block.blockType === "VAR_IN_OUT"
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        for (const n of decl.names) memberNames.add(n.toUpperCase());
      }
    }
    for (const block of varBlocks) {
      for (const decl of block.declarations) {
        for (const n of decl.names) {
          // A METHOD's VAR_INST is stored in the instance
          if (block.blockType === "VAR_INST") memberNames.add(n.toUpperCase());
          else memberNames.delete(n.toUpperCase());
        }
      }
    }
    const func = { varBlocks, body };
    // The function's own variable or result, not through a pointer or REFERENCE TO
    const isLocalRoot = (e: Expression): boolean => {
      if (
        e.kind !== "VariableExpression" ||
        e.isDereference ||
        e.accessChain?.some((st) => st.kind === "dereference") === true
      ) {
        return false;
      }
      const upper = e.name.toUpperCase();
      return (
        upper === key ||
        (locals.has(upper) &&
          locals.get(upper)?.referenceKind !== "reference_to")
      );
    };
    // Pointer VARs only ever set to ADR of the function's own variables
    const ownPointers = new Set<string>();
    for (const block of func.varBlocks) {
      if (block.blockType !== "VAR" && block.blockType !== "VAR_TEMP") continue;
      for (const decl of block.declarations) {
        if (decl.type.referenceKind !== "pointer_to" || decl.initialValue) {
          continue;
        }
        for (const n of decl.names) ownPointers.add(n.toUpperCase());
      }
    }
    const plain = (e: Expression): e is VariableExpression =>
      e.kind === "VariableExpression" &&
      !e.isDereference &&
      e.subscripts.length === 0 &&
      e.fieldAccess.length === 0 &&
      (e.accessChain?.length ?? 0) === 0;
    // ADR of an own variable, an own pointer, either offset by + or -
    const ownAddress = (e: Expression): boolean => {
      while (e.kind === "ParenthesizedExpression") e = e.expression;
      if (
        e.kind === "BinaryExpression" &&
        (e.operator === "+" || e.operator === "-")
      ) {
        return ownAddress(e.left);
      }
      if (plain(e)) return ownPointers.has(e.name.toUpperCase());
      return (
        e.kind === "FunctionCallExpression" &&
        e.functionName.toUpperCase() === "ADR" &&
        e.arguments.length === 1 &&
        isLocalRoot(e.arguments[0]!.value)
      );
    };
    for (let changed = true; changed; ) {
      changed = false;
      for (const stmt of func.body) {
        walkAST(stmt, (n) => {
          if (n.kind !== "AssignmentStatement") return true;
          const a = n as AssignmentStatement;
          const t = a.target;
          if (
            t.kind === "VariableExpression" &&
            !t.isDereference &&
            ownPointers.has(t.name.toUpperCase()) &&
            !(plain(t) && ownAddress(a.value))
          ) {
            ownPointers.delete(t.name.toUpperCase());
            changed = true;
          }
          return true;
        });
      }
    }
    const result: BodyEffects = {
      reads: false,
      writes: false,
      instance: false,
    };
    const through = (v: VariableExpression): boolean => {
      const upper = v.name.toUpperCase();
      // `pt^` through a pointer to the function's own storage stays local
      const own =
        ownPointers.has(upper) &&
        (v.isDereference || v.accessChain?.[0]?.kind === "dereference") &&
        v.accessChain?.slice(1).some((s) => s.kind === "dereference") !== true;
      return (
        (!own &&
          (v.isDereference ||
            v.accessChain?.some((s) => s.kind === "dereference") === true)) ||
        locals.get(upper)?.referenceKind === "reference_to"
      );
    };
    const nonLocal = (v: VariableExpression): boolean => {
      const upper = v.name.toUpperCase();
      return !locals.has(upper) && upper !== key;
    };
    // A store into the instance: a member, THIS.x, SUPER.x
    const intoInstance = (upper: string): boolean =>
      memberNames.has(upper) ||
      (members.length > 0 && (upper === "THIS" || upper === "SUPER"));
    // A local's initial value and an omitted input's default run at the call
    const created = func.varBlocks
      .filter((b) => /^VAR(_TEMP|_INPUT|_OUTPUT)?$/.test(b.blockType))
      .flatMap((b) => b.declarations);
    const initialValues = created.flatMap((d) => d.initialValue ?? []);
    for (const d of created) {
      const e = this.creationEffects(d.type, d.initialValue);
      result.reads ||= e.reads;
      result.writes ||= e.writes;
    }
    for (const root of [...initialValues, ...func.body]) {
      walkAST(root, (n) => {
        if (
          n.kind === "AssignmentStatement" ||
          n.kind === "RefAssignStatement"
        ) {
          const t = (n as AssignmentStatement | RefAssignStatement).target;
          if (t.kind !== "VariableExpression" || through(t)) {
            result.writes = true;
          } else if (intoInstance(t.name.toUpperCase())) {
            result.instance = true;
          } else if (nonLocal(t)) {
            result.writes = true;
          }
          const setter =
            t.kind === "VariableExpression"
              ? this.propertyAccessEffects(t, true)
              : undefined;
          if (setter?.reads === true) result.reads = true;
          if (setter?.writes === true) result.writes = true;
        } else if (
          n.kind === "FunctionCallExpression" ||
          n.kind === "MethodCallExpression"
        ) {
          const c = this.callEffects(
            n as FunctionCallExpression | MethodCallExpression,
          );
          if (c.writes) result.writes = true;
          if (c.reads) result.reads = true;
          for (const bound of c.bound) {
            if (intoInstance(bound)) result.instance = true;
            else if (!locals.has(bound) && bound !== key) result.writes = true;
          }
          for (const arg of (n as FunctionCallExpression).arguments) {
            const v = arg.value;
            // An output into a PROPERTY runs its setter
            const setter =
              arg.isOutput && v.kind === "VariableExpression"
                ? this.propertyAccessEffects(v, true)
                : undefined;
            if (setter?.reads === true) result.reads = true;
            if (setter?.writes === true) result.writes = true;
            if (
              v.kind === "VariableExpression" &&
              c.bound.has(v.name.toUpperCase()) &&
              through(v)
            ) {
              result.writes = true;
            }
          }
        } else if (n.kind === "VariableExpression") {
          const v = n as VariableExpression;
          if (
            through(v) ||
            (nonLocal(v) &&
              this.globalVarTypeRef(v.name.toUpperCase()) !== undefined)
          ) {
            result.reads = true;
          }
          const getter = this.propertyAccessEffects(v);
          if (getter?.reads === true) result.reads = true;
          if (getter?.writes === true) result.writes = true;
        }
        return true;
      });
    }
    return result;
  }

  /** The parameter each argument of `call` binds (named, or positional in declaration order); undefined when the callee's parameters are unknown. */
  private boundParameters(
    call: FunctionCallExpression | MethodCallExpression,
  ):
    | Map<Argument, { name: string; blockType: string; type: TypeReference }>
    | undefined {
    const varBlocks =
      this.calleeVarBlocks(call) ??
      (call.kind === "FunctionCallExpression"
        ? this.libraryFunctionDeclaration(call.functionName)?.varBlocks
        : undefined);
    if (varBlocks === undefined) return undefined;
    const params: Array<{
      name: string;
      blockType: string;
      type: TypeReference;
    }> = [];
    for (const block of varBlocks) {
      if (
        block.blockType !== "VAR_INPUT" &&
        block.blockType !== "VAR_IN_OUT" &&
        block.blockType !== "VAR_OUTPUT"
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        for (const n of decl.names) {
          params.push({
            name: n.toUpperCase(),
            blockType: block.blockType,
            type: decl.type,
          });
        }
      }
    }
    const claimed = claimedArgumentSlots(call.arguments, call.omittedArguments);
    const free = params.filter((p) => !claimed.has(p.name));
    let positional = 0;
    const out = new Map<
      Argument,
      { name: string; blockType: string; type: TypeReference }
    >();
    for (const arg of call.arguments) {
      const p =
        arg.name !== undefined
          ? params.find((q) => q.name === arg.name!.toUpperCase())
          : free[positional++];
      if (p) out.set(arg, p);
    }
    return out;
  }

  /**
   * Which arguments of `call` are passed by value (true) and so can be
   * evaluated ahead into a snapshot (EN and ENO are not); undefined when
   * that is not known.
   */
  private argumentPassing(
    call: FunctionCallExpression | MethodCallExpression,
  ): Map<Argument, boolean> | undefined {
    const out = new Map<Argument, boolean>();
    const params = this.boundParameters(call);
    if (params !== undefined) {
      for (const arg of call.arguments) {
        const p = params.get(arg);
        out.set(
          arg,
          !arg.isOutput &&
            p !== undefined &&
            p.blockType === "VAR_INPUT" &&
            p.type.referenceKind !== "reference_to" &&
            (!VLA_TYPE_NAME.test(p.type.name) || this.isViewedResult(arg)),
        );
      }
      return out;
    }
    if (call.kind !== "FunctionCallExpression") return undefined;
    const upper = call.functionName.toUpperCase();
    if (this.stdRegistry.resolveConversion(upper)) {
      for (const arg of call.arguments) out.set(arg, !arg.isOutput);
      return out;
    }
    const std = this.stdRegistry.lookup(upper);
    if (!std || this.getFBInvocationType(upper, call.instance) !== undefined) {
      return undefined;
    }
    let positional = 0;
    for (const arg of call.arguments) {
      const p =
        arg.name !== undefined
          ? std.params.find(
              (q) => q.name.toUpperCase() === arg.name!.toUpperCase(),
            )
          : (std.params[positional++] ??
            (std.isVariadic ? std.params[std.params.length - 1] : undefined));
      out.set(arg, !arg.isOutput && p !== undefined && !p.isByRef);
    }
    return out;
  }

  /** An argument that is an ARRAY result a VAR_INPUT ARRAY[*] views (set by the type checker). */
  private isViewedResult(arg: Argument): boolean {
    let value = arg.value;
    while (value.kind === "ParenthesizedExpression") value = value.expression;
    return (
      (value.kind === "FunctionCallExpression" ||
        value.kind === "MethodCallExpression") &&
      value.viewedResult === true
    );
  }

  /** Whether `expr` reads no variable and calls nothing (a literal, an operator over literals). */
  private isConstantExpression(expr: Expression): boolean {
    let constant = true;
    walkAST(expr, (n) => {
      if (
        n.kind === "VariableExpression" ||
        n.kind === "FunctionCallExpression" ||
        n.kind === "MethodCallExpression" ||
        n.kind === "CallResultAccessExpression" ||
        n.kind === "DrefExpression" ||
        n.kind === "RefExpression" ||
        n.kind === "NewExpression"
      ) {
        constant = false;
      }
      return constant;
    });
    return constant;
  }

  /**
   * A call of sequencedCalls: its by-value arguments before the last one
   * whose evaluation reads state (a by-value argument, or an in-out or output
   * with an index or dereference) are evaluated first, in ST order, into
   * snapshots (iec_snapshot) that the call then reads, so a later argument's
   * write does not reach an earlier one. A call copied in place
   * (wrapGlobalInOutCall) snapshots all of them, so its copy-in follows
   * every argument.
   */
  private sequenceCallArguments(
    call: FunctionCallExpression | MethodCallExpression,
    generate: () => string,
  ): string {
    if (!this.sequencedCalls.has(call)) return generate();
    const passing = this.argumentPassing(call);
    if (passing === undefined) return generate();
    const isValue = (a: Argument): boolean =>
      passing.get(a) === true && !this.isConstantExpression(a.value);
    const values = call.arguments.filter(isValue);
    // A bound variable named through an index or dereference reads state too
    let last = -1;
    call.arguments.forEach((a, i) => {
      if (isValue(a) || (passing.get(a) === false && this.readsToBind(a))) {
        last = i;
      }
    });
    if (this.defaultsAfterArguments.has(call)) last = call.arguments.length;
    // A copy-in of its own reads the variable: after every argument
    const wrapped = this.globalInOutCallWraps.has(call);
    const early = wrapped
      ? values
      : values.filter((a) => call.arguments.indexOf(a) < last);
    // A variable bound through an index or dereference before a later
    // argument that may change what it names: bound first, in ST order
    const earlyBound = wrapped
      ? []
      : call.arguments.filter(
          (a, i) =>
            i < last &&
            passing.get(a) === false &&
            a.inOutCopy !== true &&
            a.value.kind === "VariableExpression" &&
            a.value.unionMember !== true &&
            this.readsToBind(a),
        );
    if (early.length === 0 && earlyBound.length === 0) return generate();
    const n = this.tempVarCounter++;
    const types = this.boundParameters(call);
    const decls = call.arguments.flatMap((a, i) => {
      const name = `__sqa${n}_${i}`;
      if (early.includes(a)) {
        const code = this.generateExpression(a.value);
        this.argumentSnapshots.set(a.value, name);
        // An ARRAY result an ARRAY[*] input views: a writable copy it refers to
        if (this.isViewedResult(a)) return [`auto ${name} = ${code};`];
        const type = types?.get(a)?.type;
        // A block an INTERFACE input refers to: the block itself, not a copy
        if (type !== undefined && this.isBlockAsInterface(a.value, type)) {
          return [`auto&& ${name} = ${code};`];
        }
        // An ARRAY literal has no C++ type of its own
        if (type !== undefined && a.value.kind === "ArrayLiteralExpression") {
          return [`const ${this.typeInBody(type)} ${name} = ${code};`];
        }
        return [`const auto ${name} = strucpp::iec_snapshot(${code});`];
      }
      if (earlyBound.includes(a)) {
        const code = this.generateExpression(a.value);
        this.argumentSnapshots.set(a.value, name);
        return [`auto&& ${name} = ${code};`];
      }
      return [];
    });
    const body = generate();
    for (const a of [...early, ...earlyBound]) {
      this.argumentSnapshots.delete(a.value);
    }
    return `[&]{ ${decls.join(" ")} return ${body}; }()`;
  }

  /**
   * Whether `value`, given to an input of INTERFACE `type`, is a block and not
   * an interface value: a copy of a block is never what the input refers to.
   */
  private isBlockAsInterface(value: Expression, type: TypeReference): boolean {
    if (
      !this.isInterfaceType(type.name) ||
      (type.referenceKind ?? "none") !== "none" ||
      type.arrayDimensions !== undefined
    ) {
      return false;
    }
    let object = value;
    while (object.kind === "ParenthesizedExpression") {
      object = object.expression;
    }
    const given = this.methodCallOwnerType(object);
    return given === undefined || !this.isInterfaceType(given);
  }

  /** The C++ type of `type` inside a body, whose variables may hide its names. */
  private typeInBody(type: TypeReference): string {
    const saved = this.hiddenTypeNames;
    const names = new Set([...saved, ...this.currentScopeVarTypes.keys()]);
    const own = this.currentFBName ?? this.currentProgramName;
    for (const block of this.memberBlocks(own)) {
      for (const d of block.declarations) {
        for (const n of d.names) names.add(n.toUpperCase());
      }
    }
    this.hiddenTypeNames = names;
    try {
      return this.mapTypeRefToCpp(type);
    } finally {
      this.hiddenTypeNames = saved;
    }
  }

  /** Whether binding argument `a` by reference evaluates an index or dereference that reads state. */
  private readsToBind(a: Argument): boolean {
    const name = a.name?.toUpperCase();
    if ((name === "EN" && !a.isOutput) || (name === "ENO" && a.isOutput)) {
      return false;
    }
    const v = a.value;
    if (v.kind !== "VariableExpression") return !this.isConstantExpression(v);
    if (v.isDereference) return true;
    return this.accessSteps(v).some(
      (s) =>
        s.kind === "dereference" ||
        (s.kind === "subscript" &&
          s.indices.some((ix) => !this.isConstantExpression(ix))),
    );
  }

  /** Copy-in, call and copy-out as one expression (see registerGlobalInOutCallWraps). */
  private wrapGlobalInOutCall(
    expr: Expression,
    generate: () => string,
  ): string {
    const args = this.globalInOutCallWraps.get(expr);
    if (!args) return generate();
    const copyIns: string[] = [];
    const copyOuts: string[] = [];
    for (const arg of args) {
      const tmp = `__gio_${this.tempVarCounter++}`;
      const copy = this.inOutCopy(arg, tmp);
      copyIns.push(copy.declaration);
      this.globalInOutTemps.set(arg.value, tmp);
      copyOuts.push(copy.copyOut);
    }
    const result = `__gio_${this.tempVarCounter++}`;
    const call = generate();
    for (const arg of args) this.globalInOutTemps.delete(arg.value);
    return `[&]{ ${copyIns.join(" ")} auto ${result} = ${call}; ${copyOuts.join(" ")} return ${result}; }()`;
  }

  /**
   * The method and function calls in `root` (not in its nested statements)
   * with an argument passed by copy (see globalInOutArgs), in evaluation
   * order (arguments before their call).
   */
  private findGlobalInOutCalls(
    root: Statement,
  ): Array<{ call: Expression; args: InOutCopyArg[] }> {
    const found: Array<{ call: Expression; args: InOutCopyArg[] }> = [];
    const visit = (node: ASTNode): boolean => {
      if (node !== root && node.kind.endsWith("Statement")) return false;
      if (
        node.kind !== "FunctionCallExpression" &&
        node.kind !== "MethodCallExpression"
      ) {
        return true;
      }
      const call = node as FunctionCallExpression | MethodCallExpression;
      if (call.kind === "MethodCallExpression") walkAST(call.object, visit);
      else if (call.instance) walkAST(call.instance, visit);
      for (const arg of call.arguments) walkAST(arg, visit);
      const args = this.globalInOutArgs(call);
      if (args.length > 0) found.push({ call, args });
      return false;
    };
    walkAST(root, visit);
    return found;
  }

  /**
   * The arguments of `call` (a callee declared in this unit) passed by
   * copy-in / copy-out: a composite global bound to a VAR_OUTPUT, a UNION
   * member, or an argument of another type bound to a VAR_IN_OUT, with the
   * C++ type of its temporary when that is the parameter's. Arguments bound
   * to a VAR_IN_OUT by reference that render differently from a read (a
   * shared global, a REFERENCE TO) are registered in inOutBindExprs.
   */
  private globalInOutArgs(
    call: FunctionCallExpression | MethodCallExpression,
  ): InOutCopyArg[] {
    const isCompositeGlobal = (e: Expression): e is VariableExpression =>
      e.kind === "VariableExpression" &&
      !e.isDereference &&
      (this.compositeExternals.has(e.name.toUpperCase()) ||
        this.indexesExternalString(e)) &&
      this.lastFieldBitIndex(e) === undefined;
    const isUnionMember = (e: Expression): e is VariableExpression =>
      e.kind === "VariableExpression" && e.unionMember === true;
    const rendersBound = (e: Expression): e is VariableExpression =>
      e.kind === "VariableExpression" &&
      (e.inOutReference === true ||
        (!e.isDereference &&
          (this.programExternals.has(e.name.toUpperCase()) ||
            this.scopeRefKind(e.name.toUpperCase()) === "reference_to" ||
            this.sharedMemberReference(e) !== undefined)));
    // An output into a property is written through its setter after the call
    const isProperty = (e: Expression): e is VariableExpression =>
      e.kind === "VariableExpression" &&
      this.detectPropertyWrite(e) !== undefined;
    const calleeBlocks = this.calleeVarBlocks(call);
    const varBlocks =
      calleeBlocks ??
      this.librarySizedStringBlocks(call) ??
      (call.arguments.some(
        (a) =>
          a.inOutCopy === true ||
          a.inOutBindsTarget === true ||
          (a.value.kind === "VariableExpression" &&
            a.value.inOutReference === true) ||
          (a.isOutput && isProperty(a.value)) ||
          isUnionMember(a.value),
      ) && call.kind === "FunctionCallExpression"
        ? this.libraryFunctionDeclaration(call.functionName)?.varBlocks
        : undefined);
    const hasSizedStringParam =
      varBlocks?.some(
        (b) =>
          (b.blockType === "VAR_OUTPUT" || b.blockType === "VAR_IN_OUT") &&
          b.declarations.some(
            (d) =>
              this.sizedStringLength(d.type) !== undefined ||
              isPlainString(d.type) ||
              this.arrayStringElementLength(d.type) !== undefined ||
              this.vlaStringElementCpp(d.type) !== undefined,
          ),
      ) === true;
    if (
      !hasSizedStringParam &&
      !call.arguments.some(
        (a) =>
          isCompositeGlobal(a.value) ||
          isUnionMember(a.value) ||
          rendersBound(a.value) ||
          a.inOutCopy === true ||
          a.inOutBindsTarget === true ||
          (a.isOutput && isProperty(a.value)),
      )
    ) {
      return [];
    }
    if (!varBlocks) return [];

    const params: Array<{
      name: string;
      blockType: string;
      type: TypeReference;
    }> = [];
    for (const block of varBlocks) {
      if (
        block.blockType === "VAR_INPUT" ||
        block.blockType === "VAR_IN_OUT" ||
        block.blockType === "VAR_OUTPUT"
      ) {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            params.push({
              name: name.toUpperCase(),
              blockType: block.blockType,
              type: decl.type,
            });
          }
        }
      }
    }
    // Bind as bindArgumentsByName does: named by name, positional to the
    // unclaimed parameters in declaration order.
    const claimed = claimedArgumentSlots(call.arguments, call.omittedArguments);
    const free = params.filter((p) => !claimed.has(p.name));
    let positional = 0;
    const result: InOutCopyArg[] = [];
    for (const arg of call.arguments) {
      const param =
        arg.name !== undefined
          ? params.find((p) => p.name === arg.name!.toUpperCase())
          : free[positional++];
      if (!param) continue;
      if (arg.inOutTemp === true) continue;
      const value = arg.value;
      if (value.kind !== "VariableExpression") continue;
      // A STRING of another length bound to a plain STRING (254) parameter
      // of a library POU, which keeps its own default: copied.
      const otherLength =
        isPlainString(param.type) &&
        !isCompositeGlobal(value) &&
        !isUnionMember(value) &&
        !rendersBound(value) &&
        this.stringLengthOf(value) !== undefined;
      // A VAR_OUTPUT ARRAY[*] is a view of its argument, as an in-out's is
      const viewOutput =
        param.blockType === "VAR_OUTPUT" && VLA_TYPE_NAME.test(param.type.name);
      if ((param.blockType === "VAR_IN_OUT" && !arg.isOutput) || viewOutput) {
        const sized = this.sizedStringLength(param.type);
        if (
          param.type.referenceKind === "reference_to" &&
          (arg.inOutCopy === true || arg.inOutBindsTarget === true)
        ) {
          // A REFERENCE TO in-out: a reference temporary (see inOutCopy)
          result.push({
            value,
            cppType: this.inOutParamType(param.type),
            referenceParam: true,
            ...(arg.inOutBindsTarget === true
              ? { bindsTarget: true as const }
              : {}),
          });
        } else if (arg.inOutAliasBase === true && this.bindsAliasValue(value)) {
          // A TYPE alias in-out given its base type: the variable's value itself
          result.push({ value, valueRef: true });
          if (this.programExternals.has(value.name.toUpperCase())) {
            this.warnSharedGlobalInOut(value.name, param.name, call);
          }
        } else if (
          arg.inOutCopy === true ||
          otherLength ||
          (sized !== undefined &&
            !isCompositeGlobal(value) &&
            !isUnionMember(value) &&
            !rendersBound(value) &&
            !this.hasStringLength(value, sized))
        ) {
          // An element of a shared global or locked reference: its index read
          // once, the store under the lock (item 139)
          const sharedTarget =
            this.compositeExternals.has(value.name.toUpperCase()) ||
            this.indexesExternalString(value) ||
            this.isLockedLocalReferenceStore(value);
          result.push({
            value,
            cppType: this.inOutParamType(param.type),
            ...(sharedTarget ? { sharedElement: true as const } : {}),
            ...this.temporalInOutNarrowing(param.type, value),
          });
        } else if (
          !isCompositeGlobal(value) &&
          !isUnionMember(value) &&
          !rendersBound(value) &&
          this.fixedStringElementDiffers(param.type, value)
        ) {
          // ARRAY OF STRING(n) over elements of another known length: copied
          // element-wise into a temporary of the parameter's type and back.
          result.push({
            value,
            cppType: this.inOutParamType(param.type),
          });
        } else if (
          !isCompositeGlobal(value) &&
          !isUnionMember(value) &&
          !rendersBound(value) &&
          this.vlaStringElementDiffers(param.type, value)
        ) {
          // ARRAY[*] OF STRING(n) over elements of another length: a copy
          // with the argument's bounds and the parameter's element type.
          const elem = this.vlaStringElementCpp(param.type)!;
          const read = this.generateVariableExpression(value);
          result.push({
            value,
            cppType: `array_rebind_t<typename std::decay<decltype(${read})>::type, ${elem}>`,
          });
        } else if (value.unionMember === true) {
          result.push({ value });
        } else if (rendersBound(value)) {
          this.inOutBindExprs.add(value);
          if (this.programExternals.has(value.name.toUpperCase())) {
            this.warnSharedGlobalInOut(value.name, param.name, call);
          }
        }
      } else if (param.blockType === "VAR_OUTPUT" && isProperty(value)) {
        result.push({
          value,
          cppType: this.inOutParamType(param.type),
          property: true as const,
        });
      } else if (
        param.blockType === "VAR_OUTPUT" &&
        !isUnionMember(value) &&
        (arg.inOutCopy === true ||
          otherLength ||
          (this.sizedStringLength(param.type) !== undefined &&
            !this.hasStringLength(
              value,
              this.sizedStringLength(param.type)!,
            )) ||
          this.stringElementLengthDiffers(param.type, value))
      ) {
        // A STRING(n) output binds only a variable of that length, an integer
        // output only one of its own C++ type: others go through a temporary.
        const outType =
          arg.addressInto !== undefined && calleeBlocks === undefined
            ? this.libraryOutputReferenceType(call, param.name)
            : undefined;
        // An element or bit of a composite shared global: indices read once,
        // the store under its lock (item 139)
        const shared =
          arg.value.kind === "VariableExpression" &&
          (this.compositeExternals.has(arg.value.name.toUpperCase()) ||
            this.indexesExternalString(arg.value));
        result.push({
          value,
          cppType: this.inOutParamType(outType ?? param.type),
          ...(shared
            ? { sharedElement: true as const }
            : { once: true as const }),
          ...(arg.addressInto !== undefined
            ? { addressInto: arg.addressInto }
            : {}),
          ...this.temporalInOutNarrowing(param.type, value),
          ...(arg.ltimeIntoTime === true
            ? { ltimeIntoTime: true as const }
            : {}),
        });
      } else if (
        (arg.isOutput || param.blockType === "VAR_OUTPUT") &&
        (isCompositeGlobal(value) || isUnionMember(value))
      ) {
        // A UNION's STRING(8) bound to a STRING(3) output: a temporary of the output's type
        const otherSize =
          isUnionMember(value) &&
          (arg.inOutCopy === true ||
            otherLength ||
            (this.sizedStringLength(param.type) !== undefined &&
              !this.hasStringLength(
                value,
                this.sizedStringLength(param.type)!,
              )));
        result.push({
          value,
          ...(otherSize ? { cppType: this.inOutParamType(param.type) } : {}),
          ...(isCompositeGlobal(value) ? { sharedElement: true as const } : {}),
        });
      } else if (
        (arg.isOutput || param.blockType === "VAR_OUTPUT") &&
        rendersBound(value) &&
        this.programExternals.has(value.name.toUpperCase())
      ) {
        // A scalar VAR_EXTERNAL (or a bit of one) is read and written through its
        // pointer; an element `gp[F()]` is bound once, so its index runs once
        const shared =
          this.compositeExternals.has(value.name.toUpperCase()) ||
          this.indexesExternalString(value);
        result.push({
          value,
          cppType: this.inOutParamType(param.type),
          ...(shared
            ? { sharedElement: true as const }
            : this.indexesExternalScalar(value)
              ? { once: true as const }
              : {}),
        });
      } else if (
        (arg.isOutput || param.blockType === "VAR_OUTPUT") &&
        this.isLockedLocalReferenceStore(value)
      ) {
        // Bound in place through the reference, as a VAR_IN_OUT is (renderInOutBound)
        this.inOutBindExprs.add(value);
      }
    }
    return result;
  }

  /**
   * The length of a STRING or WSTRING declared with one other than the
   * default (a constant resolved when known, else its name in upper case);
   * undefined for any other type.
   */
  private sizedStringLength(type: {
    name: string;
    maxLength?: number | string;
    arrayDimensions?: unknown;
    referenceKind?: string;
  }): string | undefined {
    const upper = type.name.toUpperCase();
    if (upper !== "STRING" && upper !== "WSTRING") return undefined;
    if (type.arrayDimensions !== undefined) return undefined;
    if (type.referenceKind !== undefined && type.referenceKind !== "none") {
      return undefined;
    }
    let length = type.maxLength;
    if (typeof length === "string") {
      const constants = this.options.globalConstants;
      const key = Object.keys(constants).find(
        (k) => k.toUpperCase() === (length as string).toUpperCase(),
      );
      if (key !== undefined) length = constants[key];
    }
    if (length === undefined || length === 254) return undefined;
    return String(length).toUpperCase();
  }

  /**
   * The declaration blocks of a library FUNCTION `call` invokes, when it has
   * a STRING(n) output or in/out (its archive records the length).
   */
  private librarySizedStringBlocks(
    call: FunctionCallExpression | MethodCallExpression,
  ): VarBlock[] | undefined {
    if (call.kind !== "FunctionCallExpression" || call.instance)
      return undefined;
    if (call.functionName.includes(".")) return undefined;
    if (this.getFBInvocationType(call.functionName, undefined) !== undefined) {
      return undefined;
    }
    const blocks = this.libraryFunctionDeclaration(
      call.functionName,
    )?.varBlocks;
    const byReference = (blocks ?? []).filter(
      (b) => b.blockType === "VAR_OUTPUT" || b.blockType === "VAR_IN_OUT",
    );
    const not254 = (element: string | undefined): boolean =>
      element !== undefined && !element.endsWith("(254)");
    const sized = byReference.some((b) =>
      b.declarations.some(
        (d) =>
          this.sizedStringLength(d.type) !== undefined ||
          not254(this.arrayStringElementLength(d.type)) ||
          (this.vlaStringElementCpp(d.type) !== undefined &&
            d.type.elementMaxLength !== undefined &&
            String(d.type.elementMaxLength) !== "254"),
      ),
    );
    if (sized) return blocks;
    // A STRING, ARRAY OF STRING or ARRAY[*] OF STRING parameter of 254, only
    // when an argument holds strings of another length (else nothing to copy).
    const stringParam = byReference.some((b) =>
      b.declarations.some(
        (d) =>
          isPlainString(d.type) ||
          this.arrayStringElementLength(d.type) !== undefined ||
          this.vlaStringElementCpp(d.type) !== undefined,
      ),
    );
    return stringParam &&
      call.arguments.some((a) => this.holdsOtherLength(a.value))
      ? blocks
      : undefined;
  }

  /** True when `value` is a variable of a STRING, or an ARRAY of STRING, of a known length other than 254. */
  private holdsOtherLength(value: Expression): boolean {
    if (value.kind !== "VariableExpression") return false;
    const type = this.variableTypeOf(value);
    if (type === undefined) return false;
    if (this.sizedStringLength(type) !== undefined) return true;
    const element = this.arrayStringElementLength(type);
    return element !== undefined && !element.endsWith("(254)");
  }

  /** `value` has a subscript, a field or a dereference. */
  private hasAccessSteps(value: VariableExpression): boolean {
    return (
      value.subscripts.length > 0 ||
      value.fieldAccess.length > 0 ||
      value.isDereference ||
      (value.accessChain !== undefined && value.accessChain.length > 0)
    );
  }

  /** The declared type of `value` after its subscripts and fields; undefined when unknown. */
  private variableTypeOf(value: VariableExpression): TypeShape | undefined {
    const hasAccess =
      value.subscripts.length > 0 ||
      value.fieldAccess.length > 0 ||
      value.isDereference ||
      (value.accessChain !== undefined && value.accessChain.length > 0);
    const root =
      this.currentScopeVarTypeRefs.get(value.name.toUpperCase()) ??
      this.namespaceGlobalTypeRef(value.name.toUpperCase()) ??
      this.libraryGlobalTypes.get(value.name.toUpperCase());
    return root !== undefined && hasAccess
      ? resolveAccessType(root, value, this.accessLookup)
      : root;
  }

  /**
   * The element length (upper case text, "254" by default) of an ARRAY of
   * STRING or WSTRING, inline or declared here; undefined for anything else.
   */
  private arrayStringElementLength(type: TypeShape): string | undefined {
    if (type.referenceKind !== undefined && type.referenceKind !== "none") {
      return undefined;
    }
    let name: string | undefined;
    let length: number | string | undefined;
    if (type.arrayDimensions !== undefined) {
      if (type.elementReferenceChain !== undefined) return undefined;
      name = type.elementTypeName;
      length = type.elementMaxLength;
    } else {
      const upper = type.name.toUpperCase();
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind !== "ArrayDefinition") return undefined;
      const kind = def.elementType.referenceKind;
      if (kind !== undefined && kind !== "none") return undefined;
      name = def.elementType.name;
      length = def.elementType.maxLength;
    }
    const upperName = name?.toUpperCase();
    if (upperName !== "STRING" && upperName !== "WSTRING") return undefined;
    return `${upperName}(${String(length ?? 254).toUpperCase()})`;
  }

  /** The C++ element of an ARRAY[*] OF STRING / WSTRING parameter. */
  private vlaStringElementCpp(type: TypeShape): string | undefined {
    const vla = VLA_TYPE_NAME.exec(type.name);
    if (!vla || type.elementReferenceChain !== undefined) return undefined;
    const upper = vla[2]!.toUpperCase();
    if (upper !== "STRING" && upper !== "WSTRING") return undefined;
    return this.typeCodeGen.mapStructFieldTypeToCpp(
      upper,
      type.elementMaxLength,
    );
  }

  /**
   * True when `param` is an ARRAY[*] OF STRING and `value` a fixed ARRAY of
   * STRING whose element length differs (or is not known).
   */
  private vlaStringElementDiffers(
    param: TypeShape,
    value: VariableExpression,
  ): boolean {
    const vla = VLA_TYPE_NAME.exec(param.name);
    if (!vla || this.vlaStringElementCpp(param) === undefined) return false;
    const want = `${vla[2]!.toUpperCase()}(${String(param.elementMaxLength ?? 254).toUpperCase()})`;
    const hasAccess =
      value.subscripts.length > 0 ||
      value.fieldAccess.length > 0 ||
      value.isDereference ||
      (value.accessChain !== undefined && value.accessChain.length > 0);
    const root =
      this.currentScopeVarTypeRefs.get(value.name.toUpperCase()) ??
      this.namespaceGlobalTypeRef(value.name.toUpperCase());
    const type =
      root !== undefined && hasAccess
        ? resolveAccessType(root, value, this.accessLookup)
        : root;
    if (type === undefined) return false;
    // Another view passes through unchanged.
    if (VLA_TYPE_NAME.test(type.name)) return false;
    const have = this.arrayStringElementLength(type);
    return have !== undefined && have !== want;
  }

  /**
   * True when `param` is an ARRAY of STRING and `value` is not a plain
   * variable of an ARRAY with the same element length (another C++ type).
   */
  private stringElementLengthDiffers(
    param: TypeShape,
    value: VariableExpression,
  ): boolean {
    const want = this.arrayStringElementLength(param);
    if (want === undefined) return false;
    const hasAccess =
      value.subscripts.length > 0 ||
      value.fieldAccess.length > 0 ||
      value.isDereference ||
      (value.accessChain !== undefined && value.accessChain.length > 0);
    const root =
      this.currentScopeVarTypeRefs.get(value.name.toUpperCase()) ??
      this.namespaceGlobalTypeRef(value.name.toUpperCase());
    const type =
      root !== undefined && hasAccess
        ? resolveAccessType(root, value, this.accessLookup)
        : root;
    return type === undefined || this.arrayStringElementLength(type) !== want;
  }

  /**
   * True when `param` is a fixed ARRAY of STRING and `value` an ARRAY of
   * STRING whose element length is known and differs.
   */
  private fixedStringElementDiffers(
    param: TypeShape,
    value: VariableExpression,
  ): boolean {
    if (VLA_TYPE_NAME.test(param.name)) return false;
    const want = this.arrayStringElementLength(param);
    if (want === undefined) return false;
    const type = this.variableTypeOf(value);
    if (type === undefined || VLA_TYPE_NAME.test(type.name)) return false;
    const have = this.arrayStringElementLength(type);
    return have !== undefined && have !== want;
  }

  /** The length of a STRING or WSTRING variable other than 254; undefined otherwise or when unknown. */
  private stringLengthOf(value: VariableExpression): string | undefined {
    const hasAccess =
      value.subscripts.length > 0 ||
      value.fieldAccess.length > 0 ||
      value.isDereference ||
      (value.accessChain !== undefined && value.accessChain.length > 0);
    const root =
      this.currentScopeVarTypeRefs.get(value.name.toUpperCase()) ??
      this.namespaceGlobalTypeRef(value.name.toUpperCase());
    const type =
      root !== undefined && hasAccess
        ? resolveAccessType(root, value, this.accessLookup)
        : root;
    return type === undefined ? undefined : this.sizedStringLength(type);
  }

  /**
   * True when `value` is a plain variable declared as a STRING or WSTRING of
   * `length` (the length text as written); false when unknown.
   */
  private hasStringLength(value: VariableExpression, length: string): boolean {
    const hasAccess =
      value.subscripts.length > 0 ||
      value.fieldAccess.length > 0 ||
      value.isDereference ||
      (value.accessChain !== undefined && value.accessChain.length > 0);
    const root =
      this.currentScopeVarTypeRefs.get(value.name.toUpperCase()) ??
      this.namespaceGlobalTypeRef(value.name.toUpperCase());
    const type =
      root !== undefined && hasAccess
        ? resolveAccessType(root, value, this.accessLookup)
        : root;
    return type !== undefined && this.sizedStringLength(type) === length;
  }

  /** The declaration blocks of the method or user FUNCTION `call` invokes;
   *  undefined for a function block invocation, a standard function or a
   *  callee not declared in this unit. */
  private calleeVarBlocks(
    call: FunctionCallExpression | MethodCallExpression,
  ): VarBlock[] | undefined {
    if (call.kind === "MethodCallExpression") {
      return this.findMethodDeclaration(
        this.methodCallOwnerType(call.object),
        call.methodName,
      )?.varBlocks;
    }
    const name = call.functionName;
    if (name.includes(".")) {
      const dotIdx = name.indexOf(".");
      return this.findMethodDeclaration(
        this.dottedCallOwnerType(name.substring(0, dotIdx)),
        name.substring(dotIdx + 1),
      )?.varBlocks;
    }
    const nameUpper = name.toUpperCase();
    const ownMethod = this.ownMethodCalled(call);
    if (ownMethod) return ownMethod.varBlocks;
    if (
      this.getFBInvocationType(name, call.instance) !== undefined ||
      this.stdRegistry.resolveConversion(nameUpper) ||
      this.stdRegistry.lookup(nameUpper)
    ) {
      return undefined;
    }
    const func = this.ast?.functions.find(
      (f) => f.name.toUpperCase() === nameUpper,
    );
    if (func) return func.varBlocks;
    return this.findMethodDeclaration(
      this.currentFBName ?? this.currentProgramName,
      nameUpper,
    )?.varBlocks;
  }

  /**
   * Generate code for a REF= rebind. The lowering depends on the target's
   * reference kind, because the two runtime wrappers expose different APIs:
   *
   *   REFERENCE TO (IEC_REFERENCE_TO)  →  target.bind(source);
   *   REF_TO       (IEC_REF_TO)        →  target = REF(source);
   *
   * IEC_REF_TO has no bind() — it rebinds via assignment from REF()/ADR() —
   * so emitting bind() unconditionally (the old behaviour) failed to compile
   * for REF_TO targets.
   */
  private generateRefAssignStatement(
    stmt: RefAssignStatement,
    indent: string,
  ): void {
    // A member or element of a composite shared global: bound in place under
    // that global's lock, not in the copy with_lock returns
    const composite = this.compositeRefAssignTarget(stmt.target);
    // The target is the reference itself, not the variable it is bound to.
    this.keepReferenceWrapper = true;
    let target = "";
    try {
      if (composite === undefined) {
        target = this.generateExpression(stmt.target);
      }
    } finally {
      this.keepReferenceWrapper = false;
    }
    const targetKind =
      stmt.target.kind === "VariableExpression"
        ? this.refAssignTargetKind(stmt.target)
        : undefined;
    // Bound into a shared global: the reference keeps that global's lock
    let sharedRoot =
      targetKind !== "ref_to" &&
      stmt.source.kind === "VariableExpression" &&
      !stmt.source.isDereference &&
      this.programExternals.has(stmt.source.name.toUpperCase()) &&
      this.scopeRefKind(stmt.source.name.toUpperCase()) === undefined
        ? this.externalPointer(stmt.source.name)
        : undefined;
    // Every access through a plain shared-capable reference, or a member
    // reference (`gs.r`, `ls.r`), takes that lock
    const serialized =
      sharedRoot !== undefined &&
      stmt.target.kind === "VariableExpression" &&
      ((this.isPlainReference(stmt.target) &&
        this.isLockedSharedReference(stmt.target.name.toUpperCase())) ||
        this.sharedMemberReference(stmt.target)?.rest.length === 0);
    // `lr REF= gs.r.a`: bound with the lock of the global gs.r is bound into
    const memberSource =
      targetKind !== "ref_to" && stmt.source.kind === "VariableExpression"
        ? this.sharedMemberReference(stmt.source)
        : undefined;
    const memberBinding =
      memberSource !== undefined && memberSource.rest.length > 0
        ? this.lockedMemberBinding(this.generateExpression(stmt.source))
        : undefined;
    if (memberBinding !== undefined) sharedRoot = undefined;
    // Bound from another REFERENCE TO: the reference itself, unchecked
    const source =
      memberBinding ??
      this.refWrapper(
        this.addressedOperand(stmt.source, "REF=", stmt, serialized),
      );
    // A CONFIGURATION global reached through VAR_EXTERNAL: rebind the global
    // itself under its lock, not the copy read() returns.
    const external = this.externalRefAssignTarget(stmt.target);
    const bindTo = (ref: string): string =>
      sharedRoot !== undefined
        ? `strucpp::iec_bind_shared(${ref}, ${source}, *${sharedRoot})`
        : `${ref}.bind(${source})`;
    // `gs.ri.r2 REF= g`: a reference inside another's target, rebound under
    // the lock of the global that target lives in
    const nested =
      stmt.target.kind === "VariableExpression"
        ? this.sharedMemberReference(stmt.target)
        : undefined;
    if (
      stmt.target.kind === "VariableExpression" &&
      nested?.outer !== undefined &&
      nested.rest.length === 0 &&
      targetKind !== "ref_to"
    ) {
      const args = this.memberReferenceArgs(stmt.target, nested.outer);
      this.keepReferenceWrapper = true;
      let ref: string;
      try {
        ref = this.memberReferenceTail(stmt.target, nested.outer);
      } finally {
        this.keepReferenceWrapper = false;
      }
      const lock = (bind: string): string =>
        `strucpp::iec_ref_lock(${args}, [&](auto* __glk){ ${bind}; });`;
      if (/^\w+->read\(\)$/.test(source) || memberBinding !== undefined) {
        const tmp = `__grb_${this.tempVarCounter++}`;
        this.emit(
          `${indent}{ auto ${tmp} = ${source}; ${lock(bindTo(ref).replace(source, tmp))} }`,
        );
        return;
      }
      this.emit(`${indent}${lock(bindTo(ref))}`);
      return;
    }
    const locked = external ?? composite?.ptr;
    if (locked !== undefined) {
      const ref = composite?.ref ?? "(*__glk)";
      const rebind =
        targetKind === "ref_to"
          ? `${ref} = strucpp::REF(${source})`
          : bindTo(ref);
      const reads = composite?.reads ?? "";
      // `gr2 REF= gr`, `gs.r REF= gt.ri.a`: the source's binding read before
      // this lock is taken, as a lock taken inside another's could deadlock
      const read = /^\w+->read\(\)$/.exec(source) ?? memberBinding ?? null;
      if (read !== null) {
        const tmp = `__grb_${this.tempVarCounter++}`;
        this.emit(
          `${indent}{ ${reads}auto ${tmp} = ${source}; ${locked}->with_lock([&](auto* __glk) { ${rebind.replace(source, tmp)}; }); }`,
        );
        return;
      }
      this.emit(
        reads === ""
          ? `${indent}${locked}->with_lock([&](auto* __glk) { ${rebind}; });`
          : `${indent}{ ${reads}${locked}->with_lock([&](auto* __glk) { ${rebind}; }); }`,
      );
      return;
    }
    if (targetKind === "ref_to") {
      this.emit(`${indent}${target} = strucpp::REF(${source});`);
    } else {
      // REFERENCE_TO (and the default) rebind via bind().
      this.emit(`${indent}${bindTo(target)};`);
    }
  }

  /**
   * A REF= target that is a member or element of a composite VAR_EXTERNAL
   * (`gs.r`, `gs.arr[i].r`): its global's pointer, the reference on `__glk`,
   * and the reads of indices that take another global's lock, run before it.
   */
  private compositeRefAssignTarget(
    target: Expression,
  ): { ptr: string; ref: string; reads: string } | undefined {
    if (target.kind !== "VariableExpression" || target.isDereference) {
      return undefined;
    }
    const upper = target.name.toUpperCase();
    const steps = this.accessSteps(target);
    if (
      steps.length === 0 ||
      !this.compositeExternals.has(upper) ||
      this.scopeRefKind(upper) === "reference_to"
    ) {
      return undefined;
    }
    const early = steps
      .flatMap((st) => (st.kind === "subscript" ? st.indices : []))
      .filter(
        (ix) =>
          !this.argumentSnapshots.has(ix) &&
          this.indexTakesOtherLock(ix, upper),
      )
      .map((ix) => ({
        ix,
        tmp: `__gri_${this.tempVarCounter++}`,
        code: this.generateExpression(ix),
      }));
    for (const e of early) this.argumentSnapshots.set(e.ix, e.tmp);
    this.keepReferenceWrapper = true;
    try {
      return {
        ptr: this.externalPointer(target.name),
        ref: this.renderAccessTail("(*__glk)", target, upper),
        reads: early
          .map(
            (e) => `const auto ${e.tmp} = strucpp::iec_snapshot(${e.code}); `,
          )
          .join(""),
      };
    } finally {
      this.keepReferenceWrapper = false;
      for (const e of early) this.argumentSnapshots.delete(e.ix);
    }
  }

  /** The C++ name of a REF= target that is a whole VAR_EXTERNAL of a program, if it is one. */
  private externalRefAssignTarget(target: Expression): string | undefined {
    if (target.kind !== "VariableExpression") return undefined;
    const bare =
      target.subscripts.length === 0 &&
      target.fieldAccess.length === 0 &&
      !target.isDereference &&
      (target.accessChain?.length ?? 0) === 0;
    if (!bare || !this.programExternals.has(target.name.toUpperCase())) {
      return undefined;
    }
    return this.resolveVariableBaseName(target.name);
  }

  /**
   * The reference kind of a REF= target: a variable's own, or for a member or
   * element (`s.r`, `arr[1]`) the declared kind of what it lands on.
   */
  private refAssignTargetKind(target: VariableExpression): string | undefined {
    const nameUpper = target.name.toUpperCase();
    const hasAccess =
      target.subscripts.length > 0 ||
      target.fieldAccess.length > 0 ||
      target.isDereference ||
      (target.accessChain !== undefined && target.accessChain.length > 0);
    const base =
      nameUpper === "THIS" && this.currentFBName !== undefined
        ? { name: this.currentFBName, referenceKind: "none" as const }
        : nameUpper === "SUPER" && this.currentFBExtends !== undefined
          ? { name: this.currentFBExtends, referenceKind: "none" as const }
          : this.currentScopeVarTypeRefs.get(nameUpper);
    const reached = !hasAccess
      ? base
      : base === undefined
        ? undefined
        : resolveAccessType(base, target, this.accessLookup);
    const own = !hasAccess
      ? this.scopeRefKind(nameUpper)
      : reached?.referenceKind;
    // A TYPE alias of REF_TO / REFERENCE TO: the kind it names
    if ((own === undefined || own === "none") && reached !== undefined) {
      return this.aliasReferenceKind(reached.name) ?? own;
    }
    return own;
  }

  /** A VAR_INPUT declared REFERENCE TO (or a TYPE alias of one): the call binds it to its argument. */
  private isReferenceInput(block: VarBlock, decl: VarDeclaration): boolean {
    if (block.blockType !== "VAR_INPUT") return false;
    const kind = decl.type.referenceKind ?? "none";
    return (
      kind === "reference_to" ||
      (kind === "none" &&
        decl.type.arrayDimensions === undefined &&
        this.aliasReferenceKind(decl.type.name) === "reference_to")
    );
  }

  /** The reference kind a TYPE alias (through aliases) names, if any. */
  private aliasReferenceKind(name: string): string | undefined {
    let upper = name.toUpperCase();
    for (let depth = 0; depth < 16; depth++) {
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        return undefined;
      }
      if ((def.referenceKind ?? "none") !== "none") return def.referenceKind;
      upper = def.name.toUpperCase();
    }
    return undefined;
  }

  /** A variable whose declared type, through aliases, is POINTER TO or REF_TO. */
  private pointerLikeTypeRef(
    type:
      | Pick<TypeReference, "name" | "referenceKind" | "referenceChain">
      | undefined,
  ): boolean {
    if (type === undefined) return false;
    const kinds =
      type.referenceChain ??
      (type.referenceKind === undefined || type.referenceKind === "none"
        ? []
        : [type.referenceKind]);
    if (kinds.some((k) => k === "pointer_to" || k === "ref_to")) return true;
    const alias = this.aliasReferenceKind(type.name);
    return alias === "pointer_to" || alias === "ref_to";
  }

  /** Declared type of a member the current FB inherits from a base, local or library. */
  private inheritedMemberTypeRef(
    upper: string,
  ):
    | Pick<TypeReference, "name" | "referenceKind" | "referenceChain">
    | undefined {
    const seen = new Set<string>();
    let current = this.currentFBExtends;
    while (current !== undefined && !seen.has(current.toUpperCase())) {
      const base = current.toUpperCase();
      seen.add(base);
      const fb = blockNamed(this.ast, base);
      if (fb !== undefined) {
        for (const block of fb.varBlocks) {
          for (const d of block.declarations) {
            if (d.names.some((n) => n.toUpperCase() === upper)) return d.type;
          }
        }
        current = fb.extends;
        continue;
      }
      const tables = this._symbolTables;
      const start = tables?.lookupFunctionBlock(base);
      if (tables !== undefined && start !== undefined) {
        for (const block of tables.libraryFunctionBlockChain(start)) {
          if (block.libraryName === undefined) continue;
          const hit = [
            ...block.inputs,
            ...block.outputs,
            ...block.inouts,
            ...block.locals,
            ...(block.temps ?? []),
          ].find((v) => v.name.toUpperCase() === upper.toUpperCase());
          const declared = hit?.declaration?.type;
          if (declared !== undefined) {
            return {
              name:
                tables.lookupFunctionBlock(declared.name)?.cppName ??
                declared.name,
              referenceKind: declared.referenceKind,
              ...(declared.referenceChain !== undefined
                ? { referenceChain: declared.referenceChain }
                : {}),
            };
          }
        }
        return undefined;
      }
      let libBase: string | undefined = base;
      const libSeen = new Set<string>();
      while (libBase !== undefined && !libSeen.has(libBase)) {
        libSeen.add(libBase);
        const key = `${libBase}.${upper.toUpperCase()}`;
        const shape = this.libraryFBFieldTypeRefs.get(key);
        const fieldType = this.libraryFBFieldTypes.get(key);
        if (shape !== undefined || fieldType !== undefined) {
          const typeName =
            fieldType ?? this.libraryBaseFieldType(libBase, upper);
          if (typeName !== undefined) {
            const target = this._symbolTables?.lookupFunctionBlock(typeName);
            return {
              name: target?.cppName ?? typeName,
              referenceKind: shape?.referenceKind ?? "none",
              ...(shape?.referenceChain !== undefined
                ? { referenceChain: shape.referenceChain }
                : {}),
            };
          }
        }
        libBase = this.libraryFBExtends.get(libBase);
      }
      const fallback = this.libraryBaseFieldType(base, upper);
      if (fallback !== undefined) {
        const target = this._symbolTables?.lookupFunctionBlock(fallback);
        return {
          name: target?.cppName ?? fallback,
          referenceKind: "none",
        };
      }
      return undefined;
    }
    return undefined;
  }

  /** Member and element lookups over the AST and the library FBs. */
  private readonly accessLookup: AccessLookup = {
    field: (type, field) => {
      const resolved = this.resolvedTypeName(type) ?? type;
      const local = this.ast
        ? resolveFieldDeclarationUtil(resolved, field, this.ast)
        : undefined;
      if (local) return local;
      // A library function block (or the one a block declared here extends)
      // and its bases: member types come from the manifest.
      let owner: string | undefined = (
        (this.ast && undeclaredFbAncestor(resolved, this.ast)) ??
        resolved
      ).toUpperCase();
      for (let depth = 0; owner !== undefined && depth < 32; depth++) {
        const key = `${owner}.${field.toUpperCase()}`;
        const name = this.libraryFBFieldTypes.get(key);
        if (name !== undefined) {
          const kind = this.libraryFBFieldTypeRefs.get(key)?.referenceKind;
          return { type: { name, referenceKind: kind ?? "none" } };
        }
        owner = this.libraryFBExtends.get(owner);
      }
      return undefined;
    },
    arrayElement: (type) =>
      this.ast ? resolveArrayElementAccessType(type, this.ast) : undefined,
    typeAlias: (name) => this.typeAliasDefinition(name),
  };

  /**
   * Generate code for an external code pragma.
   * The code content is emitted AS-IS to the output.
   */
  private generateExternalCodePragma(
    pragma: ExternalCodePragma,
    indent: string,
  ): void {
    // Split the code into lines and emit each with proper indentation
    const lines = pragma.code.split(/\r?\n/);
    for (const line of lines) {
      // Emit the line with base indentation
      // The code is emitted AS-IS, but we add the base indent for consistency
      if (line.trim() === "") {
        this.emit("");
      } else {
        this.emit(`${indent}${line}`);
      }
    }
  }

  // ===========================================================================
  // Control Flow Statement Generation (Phase 3.2)
  // ===========================================================================

  /**
   * Generate code for an IF statement.
   * ST: IF/ELSIF/ELSE → C++: if/else if/else
   */
  private generateIfStatement(stmt: IfStatement, indent: string): void {
    const ifLine = this.currentLine;
    this.emit(`${indent}if (${this.sharedReadsOnce(stmt.condition)}) {`);
    this.recordLineMapping(stmt.sourceSpan.startLine, ifLine);
    this.generateStatements(stmt.thenStatements, indent + this.options.indent);

    for (const elsif of stmt.elsifClauses) {
      this.emitLineDirective(elsif.sourceSpan.startLine);
      const elsifLine = this.currentLine;
      this.emit(
        `${indent}} else if (${this.sharedReadsOnce(elsif.condition)}) {`,
      );
      this.recordLineMapping(elsif.sourceSpan.startLine, elsifLine);
      this.generateStatements(elsif.statements, indent + this.options.indent);
    }

    if (stmt.elseStatements.length > 0) {
      // Map ELSE to the `} else {` line. Use endLine-1 as an approximation
      // for the ELSE keyword line (one line before END_IF).
      // The ELSE doesn't have its own AST node, so we derive from context.
      let elseStLine: number | undefined;
      if (stmt.elsifClauses.length > 0) {
        elseStLine =
          stmt.elsifClauses[stmt.elsifClauses.length - 1]!.sourceSpan.endLine +
          1;
      } else if (stmt.thenStatements.length > 0) {
        elseStLine =
          stmt.thenStatements[stmt.thenStatements.length - 1]!.sourceSpan
            .endLine + 1;
      }
      if (elseStLine !== undefined) {
        this.emitLineDirective(elseStLine);
      }
      const elseLine = this.currentLine;
      this.emit(`${indent}} else {`);
      if (elseStLine !== undefined) {
        this.recordLineMapping(elseStLine, elseLine);
      }
      this.generateStatements(
        stmt.elseStatements,
        indent + this.options.indent,
      );
    }

    this.emitLineDirective(stmt.sourceSpan.endLine);
    const closingLine = this.currentLine;
    this.emit(`${indent}}`);
    this.recordLineMapping(stmt.sourceSpan.endLine, closingLine);
  }

  /**
   * Generate code for a CASE statement.
   * ST: CASE/OF → C++: switch/case with range expansion
   */
  private generateCaseStatement(stmt: CaseStatement, indent: string): void {
    if (this.caseNeedsComparisons(stmt)) {
      this.generateCaseAsComparisons(stmt, indent);
      return;
    }
    const switchLine = this.currentLine;
    // A label converts to the selector's type, as ST does; an unsigned
    // selector wraps a negative label instead of failing to narrow
    const selectorType = this.baseTypeName(stmt.selector);
    this.emit(`${indent}switch (${this.sharedReadsOnce(stmt.selector)}) {`);
    this.recordLineMapping(stmt.sourceSpan.startLine, switchLine);
    const innerIndent = indent + this.options.indent;
    const bodyIndent = innerIndent + this.options.indent;
    // A wrapped range value may equal another label of the same CASE
    const emitted = new Set<bigint>();

    for (const caseElement of stmt.cases) {
      this.emitLineDirective(caseElement.sourceSpan.startLine);
      const caseLabelLine = this.currentLine;
      for (const label of caseElement.labels) {
        if (label.end) {
          // Range: expand to individual case labels
          const startVal = this.evaluateLiteralInt(label.start);
          const endVal = this.evaluateLiteralInt(label.end);
          const chars = this.charLabelRange(label.start, label.end);
          if (chars !== undefined) {
            for (let i = chars.from; i <= chars.to; i++) {
              this.emit(`${innerIndent}case static_cast<${chars.type}>(${i}):`);
            }
          } else if (startVal !== undefined && endVal !== undefined) {
            // Each label converts to the selector's type, as ST does; a span
            // wider than the type wraps onto the same values, emitted once
            const repeated = new Set<bigint>();
            const addedHere = new Set<bigint>();
            for (let i = startVal; i <= endVal; i++) {
              const value = this.wrapIntegerToType(BigInt(i), selectorType);
              if (emitted.has(value)) {
                // A value this same range wrapped onto is no other label's
                if (!addedHere.has(value)) repeated.add(value);
                continue;
              }
              emitted.add(value);
              addedHere.add(value);
              this.emit(
                `${innerIndent}case ${this.integerLiteralText(value)}:`,
              );
            }
            if (repeated.size > 0) {
              const first = repeated.values().next().value as bigint;
              this.codegenWarnings.push({
                message: `The CASE range repeats a value of another label, ${this.integerLiteralText(first)} among them: its statements for it never run`,
                line: label.start.sourceSpan.startLine,
                column: label.start.sourceSpan.startCol,
                file: label.start.sourceSpan.file,
              });
            }
          }
        } else {
          const value = this.emittedLabelValue(label.start, selectorType);
          if (value !== undefined && emitted.has(value)) {
            this.codegenWarnings.push({
              message: `The CASE label ${value} repeats a value of another label: its statements never run`,
              line: label.start.sourceSpan.startLine,
              column: label.start.sourceSpan.startCol,
              file: label.start.sourceSpan.file,
            });
            continue;
          }
          if (value !== undefined) emitted.add(value);
          this.emit(
            `${innerIndent}case ${this.caseLabelCpp(label.start, selectorType)}:`,
          );
        }
      }
      this.recordLineMapping(caseElement.sourceSpan.startLine, caseLabelLine);
      this.generateStatements(caseElement.statements, bodyIndent);
      this.emit(`${bodyIndent}break;`);
    }

    if (stmt.elseStatements.length > 0) {
      this.emit(`${innerIndent}default:`);
      this.generateStatements(stmt.elseStatements, bodyIndent);
      this.emit(`${bodyIndent}break;`);
    }

    this.emitLineDirective(stmt.sourceSpan.endLine);
    const closingLine = this.currentLine;
    this.emit(`${indent}}`);
    this.recordLineMapping(stmt.sourceSpan.endLine, closingLine);
  }

  /**
   * Whether a range label of `stmt` has a bound that is no integer or
   * character literal (an enum value, a constant): `switch` cannot expand it.
   * So too a label naming a constant (`caseCompare`) or a library constant,
   * which `case` cannot name.
   */
  private caseNeedsComparisons(stmt: CaseStatement): boolean {
    const compare = (e: Expression | undefined): boolean => {
      if (e?.caseCompare === true) return true;
      while (e?.kind === "ParenthesizedExpression") e = e.expression;
      return e?.kind === "VariableExpression" && e.caseLibraryConstant === true;
    };
    return stmt.cases.some((c) =>
      c.labels.some(
        (label) =>
          compare(label.start) ||
          compare(label.end) ||
          (label.end !== undefined &&
            this.charLabelRange(label.start, label.end) === undefined &&
            (this.evaluateLiteralInt(label.start) === undefined ||
              this.evaluateLiteralInt(label.end) === undefined)),
      ),
    );
  }

  /**
   * A CASE with a range `switch` cannot expand, as an `if` chain over the
   * selector evaluated once: a range matches every value between its bounds.
   */
  private generateCaseAsComparisons(stmt: CaseStatement, indent: string): void {
    const sel = `__case_sel_${this.caseSelectorCounter++}`;
    const innerIndent = indent + this.options.indent;
    const bodyIndent = innerIndent + this.options.indent;
    // A negated typed label converts to the selector's type here too
    const selectorType = this.baseTypeName(stmt.selector);
    const switchLine = this.currentLine;
    this.emit(
      `${indent}{ auto&& ${sel} = ${this.sharedReadsOnce(stmt.selector)};`,
    );
    this.recordLineMapping(stmt.sourceSpan.startLine, switchLine);
    let first = true;
    for (const caseElement of stmt.cases) {
      this.emitLineDirective(caseElement.sourceSpan.startLine);
      const caseLabelLine = this.currentLine;
      const tests = caseElement.labels.map((label) =>
        label.end
          ? `(${sel} >= ${this.caseLabelCpp(label.start, selectorType)} && ${sel} <= ${this.caseLabelCpp(label.end, selectorType)})`
          : `(${sel} == ${this.caseLabelCpp(label.start, selectorType)})`,
      );
      this.emit(
        `${innerIndent}${first ? "" : "} else "}if (${tests.join(" || ")}) {`,
      );
      first = false;
      this.recordLineMapping(caseElement.sourceSpan.startLine, caseLabelLine);
      this.generateStatements(caseElement.statements, bodyIndent);
    }
    if (stmt.elseStatements.length > 0) {
      this.emit(`${innerIndent}} else {`);
      this.generateStatements(stmt.elseStatements, bodyIndent);
    }
    if (!first) this.emit(`${innerIndent}}`);
    this.emitLineDirective(stmt.sourceSpan.endLine);
    const closingLine = this.currentLine;
    this.emit(`${indent}}`);
    this.recordLineMapping(stmt.sourceSpan.endLine, closingLine);
  }

  /** The codes of a CHAR or WCHAR literal range label, `'a'..'c'`. */
  private charLabelRange(
    start: Expression,
    end: Expression,
  ): { type: string; from: number; to: number } | undefined {
    const code = (
      e: Expression,
    ): { wide: boolean; unit: number } | undefined => {
      if (
        e.kind !== "LiteralExpression" ||
        (e.literalType !== "CHAR" && e.literalType !== "WCHAR")
      ) {
        return undefined;
      }
      const { wide, units } = charLiteralUnits(e.rawValue);
      const unit = units[0];
      return units.length === 1 && unit !== undefined && unit >= 0
        ? { wide, unit }
        : undefined;
    };
    const from = code(start);
    const to = code(end);
    if (from === undefined || to === undefined || from.wide !== to.wide) {
      return undefined;
    }
    return {
      type: from.wide ? "WCHAR_t" : "CHAR_t",
      from: from.unit,
      to: to.unit,
    };
  }

  /**
   * Generate code for a FOR statement.
   * ST: FOR i := start TO end BY step DO → C++: for (i = start; i <= end; i += step)
   */
  private generateForStatement(stmt: ForStatement, indent: string): void {
    // In function bodies, the control variable may be the function name (IEC ST return variable)
    let varName = stmt.controlVariable;
    if (
      this.currentFunctionName &&
      varName.toUpperCase() === this.currentFunctionName.toUpperCase()
    ) {
      varName = `${this.currentFunctionName}_result`;
    } else if (stmt.enumControl !== undefined) {
      // A variable named as its own type has another C++ name
      varName = this.generateVariableExpression({
        kind: "VariableExpression",
        sourceSpan: stmt.sourceSpan,
        name: stmt.controlVariable,
        subscripts: [],
        fieldAccess: [],
        isDereference: false,
      });
    }
    const start = this.sharedReadsOnce(stmt.start);
    const end = this.sharedReadsOnce(stmt.end);

    const forLine = this.currentLine;
    // A step converts to an unsigned control variable's type, so it never
    // counts down (a negative step becomes a large positive one)
    // The source name: a renamed `<name>_result` is no member's name
    const control = this.controlTypeName(stmt.controlVariable);
    const unsignedControl =
      control !== undefined &&
      /^(U(SINT|INT|DINT|LINT)|BYTE|WORD|DWORD|LWORD)$/.test(control);
    if (stmt.enumControl !== undefined) {
      const { type, base } = stmt.enumControl;
      const now = this.enumCasts(varName, base, type, undefined);
      const step = stmt.step ? this.sharedReadsOnce(stmt.step) : "1";
      const down =
        stmt.step !== undefined &&
        !/^(U(SINT|INT|DINT|LINT)|BYTE|WORD|DWORD|LWORD)$/.test(base) &&
        (this.literalIntSign(stmt.step) ?? 1) < 0;
      const next = this.enumCasts(`${now} + ${step}`, base, undefined, type);
      this.emit(
        `${indent}for (${varName} = ${start}; ${now} ${down ? ">=" : "<="} ${end}; ${varName} = ${next}) {`,
      );
    } else if (stmt.step) {
      const stepExpr = this.sharedReadsOnce(stmt.step);
      // Determine direction from step when it's a literal
      const stepVal = this.evaluateLiteralInt(stmt.step);
      const stepSign = unsignedControl
        ? 1
        : stepVal !== undefined
          ? Math.sign(stepVal)
          : this.literalIntSign(stmt.step);
      if (stepSign !== undefined && stepSign < 0) {
        this.emit(
          `${indent}for (${varName} = ${start}; ${varName} >= ${end}; ${varName} += ${stepExpr}) {`,
        );
      } else {
        this.emit(
          `${indent}for (${varName} = ${start}; ${varName} <= ${end}; ${varName} += ${stepExpr}) {`,
        );
      }
    } else {
      // Default step is 1, ascending
      this.emit(
        `${indent}for (${varName} = ${start}; ${varName} <= ${end}; ${varName}++) {`,
      );
    }
    this.recordLineMapping(stmt.sourceSpan.startLine, forLine);

    const exitLabel = {
      name: `__strucpp_loop_exit_${this.loopExitLabelCounter++}`,
      used: false,
    };
    this.loopExitLabelStack.push(exitLabel);
    this.generateStatements(stmt.body, indent + this.options.indent);
    this.loopExitLabelStack.pop();
    this.emitLineDirective(stmt.sourceSpan.endLine);
    const closingLine = this.currentLine;
    this.emit(`${indent}}`);
    if (exitLabel.used) this.emit(`${indent}${exitLabel.name}: ;`);
    this.recordLineMapping(stmt.sourceSpan.endLine, closingLine);
  }

  /**
   * Generate code for a WHILE statement.
   * ST: WHILE condition DO → C++: while (condition)
   */
  private generateWhileStatement(stmt: WhileStatement, indent: string): void {
    const whileLine = this.currentLine;
    this.emit(`${indent}while (${this.sharedReadsOnce(stmt.condition)}) {`);
    this.recordLineMapping(stmt.sourceSpan.startLine, whileLine);
    const exitLabel = {
      name: `__strucpp_loop_exit_${this.loopExitLabelCounter++}`,
      used: false,
    };
    this.loopExitLabelStack.push(exitLabel);
    this.generateStatements(stmt.body, indent + this.options.indent);
    this.loopExitLabelStack.pop();
    this.emitLineDirective(stmt.sourceSpan.endLine);
    const closingLine = this.currentLine;
    this.emit(`${indent}}`);
    if (exitLabel.used) this.emit(`${indent}${exitLabel.name}: ;`);
    this.recordLineMapping(stmt.sourceSpan.endLine, closingLine);
  }

  /**
   * Generate code for a REPEAT statement.
   * ST: REPEAT ... UNTIL condition → C++: do { ... } while (!(condition))
   */
  private generateRepeatStatement(stmt: RepeatStatement, indent: string): void {
    const doLine = this.currentLine;
    this.emit(`${indent}do {`);
    this.recordLineMapping(stmt.sourceSpan.startLine, doLine);
    const exitLabel = {
      name: `__strucpp_loop_exit_${this.loopExitLabelCounter++}`,
      used: false,
    };
    this.loopExitLabelStack.push(exitLabel);
    this.generateStatements(stmt.body, indent + this.options.indent);
    this.loopExitLabelStack.pop();
    this.emitLineDirective(stmt.sourceSpan.endLine);
    const untilLine = this.currentLine;
    this.emit(`${indent}} while (!(${this.sharedReadsOnce(stmt.condition)}));`);
    if (exitLabel.used) this.emit(`${indent}${exitLabel.name}: ;`);
    this.recordLineMapping(stmt.sourceSpan.endLine, untilLine);
  }

  /**
   * Generate code for a RETURN statement.
   * In functions: return functionName_result;
   * In programs/FBs: return;
   */
  /** When set, a RETURN returns this C++ value: `true` in a TEST body, which passes. */
  protected returnValueOverride: string | undefined;
  /** Test files: the C++ lines of an ASSERT_* met inside IF, a loop or CASE. */
  protected assertEmitter:
    | ((stmt: AssertCall, indent: string) => string[])
    | undefined;

  private generateReturnStatement(indent: string): void {
    if (this.returnValueOverride !== undefined) {
      this.emit(`${indent}return ${this.returnValueOverride};`);
      return;
    }
    if (this.currentFunctionName) {
      this.emit(`${indent}return ${this.currentFunctionName}_result;`);
    } else {
      this.emit(`${indent}return;`);
    }
  }

  /**
   * C++ for a single CASE label. A typed integer literal (`INT#-7`) lowers to
   * its raw type: `IEC_INT` is not a literal type, so it cannot be a case label.
   */
  private caseLabelCpp(expr: Expression, selectorType?: string): string {
    const literal =
      expr.kind === "LiteralExpression"
        ? expr
        : expr.kind === "UnaryExpression" &&
            expr.operator === "-" &&
            expr.operand.kind === "LiteralExpression"
          ? expr.operand
          : undefined;
    const prefix =
      literal !== undefined && literal.literalType === "INT"
        ? (literal.typePrefix ?? "")
        : "";
    if (literal !== undefined && prefix !== "") {
      // A negated typed literal is no C++ constant expression as an IECVar;
      // its value is the negated number (`-UINT#5` is -5), wrapped to the
      // selector's type as the ST conversion does
      if (literal !== expr) {
        const exact = exactIntegerValue(expr);
        if (exact !== undefined) {
          return this.integerLiteralText(
            this.wrapIntegerToType(exact, selectorType),
          );
        }
      } else {
        const payload = literal.rawValue.substring(
          literal.rawValue.indexOf("#") + 1,
        );
        const value = formatIntegerLiteral(payload, literal.value as number);
        return `static_cast<${prefix.toUpperCase()}_t>(${value})`;
      }
    }
    return this.generateExpression(expr);
  }

  /** `value` as a C++ integer constant of `typeName`'s width, as an ST conversion wraps it. */
  private wrapIntegerToType(value: bigint, typeName?: string): bigint {
    if (typeName === undefined) return value;
    const upper = typeName.toUpperCase();
    const range = integerTypeRange(upper);
    const bits = INTEGER_BITS[upper];
    const span =
      range !== undefined
        ? range.max - range.min + 1n
        : bits !== undefined
          ? 1n << BigInt(bits)
          : undefined;
    if (span === undefined) return value;
    const min = range?.min ?? 0n;
    return ((((value - min) % span) + span) % span) + min;
  }

  /** A decimal C++ integer literal, suffixed when it does not fit a signed 64-bit one. */
  private integerLiteralText(value: bigint): string {
    return value > 9223372036854775807n ? `${value}ULL` : String(value);
  }

  /**
   * The value a single CASE label takes in the switch, when its emission is
   * one this code writes itself (a `-TYPE#n` label is converted, others keep
   * their own text); used to drop a label a wrapped range already emitted.
   */
  private emittedLabelValue(
    expr: Expression,
    selectorType?: string,
  ): bigint | undefined {
    const literal =
      expr.kind === "LiteralExpression"
        ? expr
        : expr.kind === "UnaryExpression" &&
            expr.operator === "-" &&
            expr.operand.kind === "LiteralExpression"
          ? expr.operand
          : undefined;
    if (literal === undefined || literal.literalType !== "INT") {
      return undefined;
    }
    const exact = exactIntegerValue(expr);
    if (exact === undefined) return undefined;
    const converted =
      literal !== expr &&
      (literal.typePrefix ?? "") !== "" &&
      selectorType !== undefined;
    return converted ? this.wrapIntegerToType(exact, selectorType) : exact;
  }

  /**
   * The sign of a literal integer step too large for a double: only the
   * direction a FOR loop needs.
   */
  private literalIntSign(expr: Expression): number | undefined {
    const exact = exactIntegerValue(expr);
    if (exact === undefined) return undefined;
    return exact < 0n ? -1 : exact > 0n ? 1 : 0;
  }

  /**
   * Evaluate an expression as a literal integer value (for CASE ranges and FOR step direction).
   * Returns undefined if the expression is not a compile-time integer constant.
   */
  private evaluateLiteralInt(expr: Expression): number | undefined {
    // A typed literal is a bit pattern (`SINT#16#FF` is -1)
    const exact = exactIntegerValue(expr);
    if (exact !== undefined) {
      return Number.isSafeInteger(Number(exact)) ? Number(exact) : undefined;
    }
    if (expr.kind === "LiteralExpression" && expr.literalType === "INT") {
      return typeof expr.value === "number"
        ? expr.value
        : parseInt(String(expr.value), 10);
    }
    return undefined;
  }

  /**
   * Generate code for a list of statements.
   */
  private generateStatements(
    stmts: Statement[],
    indent: string = "    ",
  ): void {
    for (const stmt of stmts) {
      this.generateStatement(stmt, indent);
    }
  }

  // ===========================================================================
  // Expression Generation (Phase 3.1)
  // ===========================================================================

  /**
   * Generate C++ code for an expression.
   * Returns the C++ expression as a string.
   */
  protected generateExpression(expr: Expression): string {
    const chained = this.binaryCodegenCache?.get(expr);
    if (chained !== undefined) return chained;
    const snapshot = this.argumentSnapshots.get(expr);
    if (snapshot !== undefined) return snapshot;
    return this.applyExpressionPostprocessing(
      expr,
      this.generateExpressionUnconverted(expr),
    );
  }

  /** The wrappers generateExpression puts around an expression's own C++. */
  private applyExpressionPostprocessing(
    expr: Expression,
    code: string,
  ): string {
    // An ARRAY result an ARRAY[*] input views: an lvalue until the call ends
    if (
      (expr.kind === "FunctionCallExpression" ||
        expr.kind === "MethodCallExpression") &&
      expr.viewedResult === true
    ) {
      code = `strucpp::iec_viewed_result(${code})`;
    }
    if (
      expr.structCopyFrom !== undefined &&
      expr.structCopyTo !== undefined &&
      !(expr.kind === "VariableExpression" && this.globalInOutTemps.has(expr))
    ) {
      code = this.structBaseCopyExpression(
        code,
        expr.structCopyFrom,
        expr.structCopyTo,
      );
    }
    if (expr.enumResultCast !== undefined) {
      if (expr.enumResultBase !== undefined) {
        code = `static_cast<${this.typeCodeGen.mapTypeToCpp(expr.enumResultBase)}>(${code})`;
      }
      code = `static_cast<${this.enumInBody(expr.enumResultCast)}>(${code})`;
    }
    code = this.enumCasts(
      code,
      expr.enumBaseCast,
      expr.enumBaseFrom,
      expr.enumTargetCast,
    );
    if (expr.selectedAddress === true || expr.integerAddress === true) {
      return `strucpp::selected_address(${code})`;
    }
    return expr.addressInto === undefined
      ? code
      : this.addressAsInteger(expr.addressInto, code);
  }

  /** The C++ value type of elementary `typeName` (`__XWORD` is `IEC_XWORD`). */
  private iecValueType(typeName: string): string {
    return IEC_TO_CPP_VAR_TYPE[typeName.toUpperCase()] ?? `IEC_${typeName}`;
  }

  /** An address (a pointer, a REF, a POINTER TO value) as the 64-bit integer type `typeName`. */
  private addressAsInteger(typeName: string, code: string): string {
    return `static_cast<${this.typeCodeGen.mapTypeToCpp(typeName)}>(strucpp::address_bits(${code}))`;
  }

  private generateExpressionUnconverted(expr: Expression): string {
    switch (expr.kind) {
      case "LiteralExpression":
        return this.generateLiteralExpression(expr);
      case "VariableExpression": {
        const code = this.generateVariableExpression(expr);
        // An instance bound to an interface in-out: a temporary interface variable
        if (expr.inOutInterfaceHold !== undefined) {
          const itf = this.mapTypeRefToCpp({ name: expr.inOutInterfaceHold });
          return `strucpp::itf_inout<${itf}>(${code})`;
        }
        // A UNION member read yields its value; the proxy stays for writes.
        return expr.unionMember === true && !this.globalInOutTemps.has(expr)
          ? `union_read(${code})`
          : code;
      }
      case "BinaryExpression": {
        const constant = this.pastDintConstant(expr);
        if (constant !== undefined) return constant;
        return this.generateBinaryExpression(expr);
      }
      case "UnaryExpression":
        return pastDintConstantCpp(expr) ?? this.generateUnaryExpression(expr);
      case "ParenthesizedExpression": {
        let inner = expr.expression;
        while (inner.kind === "ParenthesizedExpression") {
          inner = inner.expression;
        }
        if (inner.kind === "ArrayLiteralExpression") {
          return this.generateExpression(inner);
        }
        return parenthesizedCpp(expr, this.generateExpression(expr.expression));
      }
      case "FunctionCallExpression":
        return this.sequenceCallArguments(expr, () =>
          this.wrapGlobalInOutCall(expr, () =>
            this.generateFunctionCallExpression(expr),
          ),
        );
      case "MethodCallExpression":
        return this.sequenceCallArguments(expr, () =>
          this.wrapGlobalInOutCall(expr, () =>
            this.generateMethodCallExpression(expr),
          ),
        );
      case "CallResultAccessExpression":
        return this.generateCallResultAccess(expr);
      case "RefExpression":
        return `strucpp::REF(${this.addressedOperand(expr.operand, "REF", expr)})`;
      case "DrefExpression":
        return `${this.generateExpression(expr.operand)}.deref()`;
      case "NewExpression": {
        const cppType = this.typeCodeGen.mapTypeToCpp(expr.allocationType.name);
        if (expr.arraySize) {
          return `strucpp::iec_new_array<${cppType}>(${this.generateExpression(expr.arraySize)})`;
        }
        return `strucpp::iec_new<${cppType}>()`;
      }
      case "ArrayLiteralExpression": {
        const elements = expr.elements.map((e) => this.generateExpression(e));
        // One value for every element (an ARRAY of a type with a default)
        if (expr.fill === true && elements.length === 1) {
          return `{strucpp::iec_fill(${elements[0]})}`;
        }
        // The given values, then the element type's default for the rest
        if (expr.fillRest !== undefined) {
          const rest = this.generateExpression(expr.fillRest);
          return headInitializerCpp(undefined, rest, elements);
        }
        return `{${elements.join(", ")}}`;
      }
      case "StructInitializerExpression":
        // A structure initializer needs the target's C++ type, which only a
        // declaration supplies — declarations route through
        // `generateInitializer` instead. It is not an expression IEC allows in a
        // statement either, and the analyzer rejects it there
        // (`validateStructInitializerPlacement`), so this is unreachable for any
        // unit that got past semantic analysis. Loud rather than silent: the
        // previous `return "{}"` value-initialised, which discarded every
        // element the initializer named and produced no diagnostic anywhere.
        throw new Error(
          `Internal error: structure initializer at ${expr.sourceSpan.startLine}:` +
            `${expr.sourceSpan.startCol} reached expression codegen, where the ` +
            `target type is unknown. It is only valid as a declaration's initial value.`,
        );
    }
  }

  /**
   * `F(1).n`, `fb.M()[2].a` (feature call_result_access): the selectors are
   * rendered on the call's C++ value, so the call runs once.
   */
  /** The call written in a reference call-result fault (`FR()`, `GetParam()`). */
  private callResultName(call: Expression): string {
    if (call.kind === "FunctionCallExpression") {
      return `${call.functionName}()`;
    }
    if (call.kind === "MethodCallExpression") {
      return `${call.methodName}()`;
    }
    return "call result";
  }

  /** The store of `value` into a bit of a returned variable (`f.GS()^.w.3`); undefined for no bit. */
  private callResultBitStore(
    target: CallResultAccessExpression,
    value: () => string,
  ): string | undefined {
    const chain = target.accessChain;
    const last = chain[chain.length - 1];
    const bit =
      last?.kind === "field"
        ? this.bitIndexCode(last.name, target.namedBitIndex === true)
        : undefined;
    if (bit === undefined) return undefined;
    const base = this.generateCallResultAccess({
      ...target,
      accessChain: chain.slice(0, -1),
    });
    const tmp = `__gbv_${this.tempVarCounter++}`;
    return `{ auto&& __gbb = ${base}; const bool ${tmp} = static_cast<bool>(${value()}); __gbb = (__gbb & ~(1ULL << ${bit})) | ((${tmp} ? 1ULL : 0ULL) << ${bit}); }`;
  }

  private generateCallResultAccess(expr: CallResultAccessExpression): string {
    // `f()^` bound to an output or VAR_IN_OUT: the target as the IECVar the parameter binds
    if (expr.inOutPointee !== undefined && !this.pointeeBinding.has(expr)) {
      this.pointeeBinding.add(expr);
      try {
        const variable = `::strucpp::iec_var_at(${this.generateCallResultAccess(expr)})`;
        return expr.inOutPointee === "value"
          ? `::strucpp::iec_value_ref(${variable})`
          : variable;
      } finally {
        this.pointeeBinding.delete(expr);
      }
    }
    const call = this.generateExpression(expr.call);
    const resultType = expr.call.resolvedType;
    const implicitReference =
      expr.implicitReference === true ||
      (resultType?.typeKind === "reference" &&
        (resultType as ReferenceType).isImplicitDeref);
    // `FP()^...`: the steps after `^` start at the type the pointer refers to
    const baseType =
      resultType?.typeKind === "reference"
        ? typeNameUtil((resultType as ReferenceType).referencedType)
        : resultType
          ? typeNameUtil(resultType)
          : undefined;
    const base =
      implicitReference && expr.accessChain[0]?.kind !== "dereference"
        ? this.refTarget(`(${call})`, this.callResultName(expr.call), expr)
        : `(${call})`;
    return this.generateAccessChain(
      base,
      expr.accessChain,
      "",
      baseType,
      expr.namedBitIndex === true,
      expr,
    );
  }

  /**
   * Generate C++ for a literal expression.
   */
  private generateLiteralExpression(expr: LiteralExpression): string {
    if (expr.asNull === true) return "IEC_NULL";
    // Handle typed literals: BYTE#255 → static_cast<IEC_BYTE>(255); a
    // STRING#'abc' / WSTRING#"abc" lowers as its text, below
    if (
      expr.typePrefix &&
      expr.literalType !== "STRING" &&
      expr.literalType !== "WSTRING"
    ) {
      const cppType = `IEC_${expr.typePrefix}`;
      const hashIdx = expr.rawValue.indexOf("#");
      const valuePart = expr.rawValue.substring(hashIdx + 1);
      // An integer payload goes through the exact lowering too — `LINT#<64-bit>`
      // must not round, and `INT#0010` must not become a C++ octal constant.
      const cppValue =
        expr.literalType === "INT"
          ? formatIntegerLiteral(valuePart, expr.value as number)
          : iecBaseToCppLiteral(valuePart);
      return `static_cast<${cppType}>(${cppValue})`;
    }

    switch (expr.literalType) {
      case "BOOL":
        return expr.value === true ||
          expr.value === "TRUE" ||
          expr.rawValue?.toUpperCase() === "TRUE"
          ? "true"
          : "false";
      case "INT": {
        return formatIntegerLiteral(expr.rawValue, expr.value as number);
      }
      case "REAL": {
        const str = String(expr.value);
        // Ensure real literals have a decimal point (but not for scientific notation)
        return str.includes(".") || /[eE]/.test(str) ? str : str + ".0";
      }
      case "STRING": {
        // rawValue includes surrounding single quotes: 'hello' → strip them
        const inner = expr.rawValue.replace(/^'|'$/g, "");
        // A stored STRING ends at $00: the literal is the text before it
        const escaped = translateIECString(stringBodyBeforeNul(inner).body);
        return `"${escaped}"`;
      }
      case "WSTRING": {
        // IEC WSTRING literals are double-quoted in source; strip either
        // form for safety. The C++ prefix is `u` (char16_t), not `L`
        // (wchar_t — wchar_t is 32-bit on Linux/AVR, so L"…" wouldn't
        // bind to IECWStringVar's char16_t* constructor).
        const wInner = expr.rawValue.replace(/^["']|["']$/g, "");
        const wEscaped = translateIECString(
          stringBodyBeforeNul(wInner, true).body,
          true,
        );
        return `u"${wEscaped}"`;
      }
      case "CHAR":
      case "WCHAR": {
        const { wide, units } = charLiteralUnits(expr.rawValue);
        return `static_cast<${wide ? "WCHAR_t" : "CHAR_t"}>(${Math.max(units[0] ?? 0, 0)})`;
      }
      case "TIME":
      case "LTIME":
      case "DATE":
      case "LDATE":
      case "TIME_OF_DAY":
      case "LTIME_OF_DAY":
      case "DATE_AND_TIME":
      case "LDATE_AND_TIME":
        return temporalLiteralCpp(expr.literalType, String(expr.value))!;
      case "NULL":
        return "IEC_NULL";
      default:
        return String(expr.value);
    }
  }

  /**
   * Generate C++ for an expression written to (or whose address is taken): a
   * UNION member stays its proxy instead of being read (see generateExpression).
   */
  private generateLvalue(expr: Expression): string {
    // A member read under a reference's lock is a copy: the member itself
    return expr.kind === "VariableExpression"
      ? this.unlockedAccess(this.generateVariableExpression(expr))
      : this.generateExpression(expr);
  }

  /**
   * Generate C++ for a variable expression.
   */
  /** Run a call's code generation; its recorded temps wrap the call in a lambda. */
  private withCallTemps(render: () => string): string {
    const saved = this.pendingCallTemps;
    this.pendingCallTemps = [];
    const capture =
      this.atNamespaceScope && this.callLambdaDepth === 0 ? "[]" : "[&]";
    this.callLambdaDepth++;
    try {
      const code = render();
      const temps = this.pendingCallTemps;
      return temps.length === 0
        ? code
        : `${capture}() -> decltype(auto) { ${temps.join(" ")} return ${code}; }()`;
    } finally {
      this.callLambdaDepth--;
      this.pendingCallTemps = saved;
    }
  }

  /** A named temporary in a call's temp frame, when one is active. */
  private callTempIn(
    frame: string[] | undefined,
    qualifier: string,
    code: string,
  ): string | undefined {
    if (frame === undefined) return undefined;
    const name = `__carg_${this.tempVarCounter++}`;
    frame.push(`${qualifier} ${name} = ${code};`);
    return name;
  }

  /** A named temporary inside the current call's lambda, when one is active. */
  private callTemp(qualifier: string, code: string): string | undefined {
    return this.callTempIn(this.pendingCallTemps, qualifier, code);
  }

  /** A method receiver type with plain TYPE aliases resolved (interfaces to their canonical interface). */
  private methodOwnerTypeName(name: string | undefined): string | undefined {
    if (name === undefined) return undefined;
    let current = name;
    for (let depth = 0; depth < 32; depth++) {
      if (this.isInterfaceType(current)) {
        return this.interfaceTargetName(current) ?? current;
      }
      if (
        this.isFBType(current) ||
        this.knownProgramTypes.has(current.toUpperCase())
      ) {
        return current;
      }
      const def = this.typeAliasDefinition(current);
      if (
        def === undefined ||
        def.arrayDimensions !== undefined ||
        (def.referenceKind ?? "none") !== "none"
      ) {
        return current;
      }
      if (def.name.toUpperCase() === current.toUpperCase()) return current;
      current = def.name;
    }
    return current;
  }

  /** Context for a method call's instance-dependent defaults. */
  private defaultCallContext(
    ownerType: string | undefined,
    receiver: string,
    frame: string[] | undefined = this.pendingCallTemps,
  ): CallDefaultContext | undefined {
    const resolved = this.methodOwnerTypeName(ownerType);
    if (resolved === undefined || this.isInterfaceType(resolved)) {
      return undefined;
    }
    return {
      ownerType: resolved,
      receiver,
      ...(frame !== undefined ? { temps: frame } : {}),
    };
  }

  private isBareVariableExpression(expr: VariableExpression): boolean {
    return (
      !expr.isDereference &&
      expr.fieldAccess.length === 0 &&
      expr.subscripts.length === 0 &&
      (expr.accessChain?.length ?? 0) === 0
    );
  }

  /** The receiver code for a default, evaluating a side-effecting receiver once. */
  private defaultReceiverCode(receiver: {
    code: string;
    call?: CallDefaultContext;
  }): string {
    const call = receiver.call;
    if (call !== undefined) {
      if (call.receiverTemp === true && call.receiver !== undefined) {
        return call.receiver;
      }
      if (call.receiver !== undefined) {
        const frame = call.temps ?? this.pendingCallTemps;
        const temp = this.callTempIn(frame, "auto&&", `(${call.receiver})`);
        if (temp !== undefined) {
          call.receiver = temp;
          call.receiverTemp = true;
          receiver.code = temp;
          return temp;
        }
      }
    }
    return `(${receiver.code})`;
  }

  /** Wrap a default member/property read that is a REFERENCE TO in its target value. */
  private wrapDefaultReferenceRead(
    expr: VariableExpression,
    code: string,
    ownerType: string | undefined,
  ): string {
    if (ownerType === undefined || this.ast === undefined) return code;
    const steps =
      expr.accessChain && expr.accessChain.length > 0
        ? expr.accessChain
        : [
            ...expr.fieldAccess.map((name) => ({
              kind: "field" as const,
              name,
            })),
            ...(expr.isDereference ? [{ kind: "dereference" as const }] : []),
          ];
    const last = steps[steps.length - 1];
    if (last?.kind !== "field") return code;
    let current: string | undefined = ownerType;
    let refName: string | undefined;
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      if (step.kind !== "field" || current === undefined) {
        refName = undefined;
        break;
      }
      const prop = this.resolvePropertyName(current, step.name);
      const isLast = i === steps.length - 1;
      if (prop !== undefined) {
        if (isLast && this.isReferenceProperty(current, prop)) {
          refName = prop;
        }
        current = this.propertyTypeName(current, prop);
      } else {
        if (isLast && this.isReferenceMember(current, step.name)) {
          refName = step.name;
        }
        current = this.resolveMemberType(current, step.name);
      }
    }
    return refName === undefined ? code : this.refTarget(code, refName, expr);
  }

  private defaultMemberAccess(
    expr: VariableExpression,
    receiver: {
      code: string;
      ownerType: string;
      call?: CallDefaultContext;
    },
  ): string | undefined {
    const prop = this.resolvePropertyName(receiver.ownerType, expr.name);
    if (
      prop === undefined &&
      this.resolveMemberType(receiver.ownerType, expr.name) === undefined
    ) {
      return undefined;
    }
    const synthetic: VariableExpression = {
      kind: "VariableExpression",
      sourceSpan: expr.sourceSpan,
      name: "THIS",
      subscripts: [],
      fieldAccess: [expr.name],
      isDereference: false,
      accessChain: [{ kind: "field", name: expr.name }],
    };
    const base = this.defaultReceiverCode(receiver);
    const code = this.renderAccessTail(
      base,
      synthetic,
      "THIS",
      receiver.ownerType,
    );
    return this.wrapDefaultReferenceRead(synthetic, code, receiver.ownerType);
  }

  /** Generate an omitted input's default with other inputs and receiver members available. */
  private generateDefaultExpression(
    decl: VarDeclaration,
    type: TypeReference,
    values: Map<string, string>,
    excludeName: string | undefined,
    defaultCall?: CallDefaultContext,
    valueTypes?: ReadonlyMap<string, string>,
  ): string {
    if (decl.initialValue === undefined) return this.typeDefaultArgument(type);
    // An archive's default, which the type checker does not see
    typeUntypedNot(decl.initialValue, this.elementaryThroughAliases(type.name));
    const substitutions = new Map(values);
    if (excludeName !== undefined)
      substitutions.delete(excludeName.toUpperCase());
    const saved = this.defaultEvalContext;
    this.defaultEvalContext = {
      values: substitutions,
      ...(valueTypes !== undefined ? { valueTypes } : {}),
      ...(defaultCall?.receiver !== undefined &&
      defaultCall.ownerType !== undefined
        ? {
            receiver: {
              code: defaultCall.receiver,
              ownerType: defaultCall.ownerType,
              call: defaultCall,
            },
          }
        : {}),
    };
    try {
      const code = this.generateInitializer(
        decl.initialValue,
        this.mapTypeRefToCpp(type),
        type.name,
        type,
      );
      // An archive's default, which the type checker does not see
      const integer = exactIntegerValue(decl.initialValue);
      return integer !== undefined &&
        integer !== 0n &&
        decl.initialValue.integerAddress !== true &&
        this.isPointerThroughAliases(type)
        ? `strucpp::selected_address(${code})`
        : code;
    } finally {
      this.defaultEvalContext = saved;
    }
  }

  /** Whether `type`, through aliases of the unit and its libraries, is a POINTER TO. */
  private isPointerThroughAliases(type: TypeReference): boolean {
    let current = type;
    for (let depth = 0; depth < 32; depth++) {
      if (current.arrayDimensions !== undefined) return false;
      if ((current.referenceKind ?? "none") !== "none") {
        return current.referenceKind === "pointer_to";
      }
      const upper = current.name.toUpperCase();
      const def =
        typeNamed(this.ast, upper)?.definition ??
        this.libraryTypeDefinitions.get(upper);
      if (def?.kind !== "TypeReference") return false;
      current = def;
    }
    return false;
  }

  /** The value of a supplied argument for a parameter, adapted for an interface target. */
  private generateCallArgumentForParam(
    value: Expression,
    paramType: TypeReference | undefined,
    generated: string,
  ): string {
    if (
      paramType === undefined ||
      !this.isInterfaceType(paramType.name) ||
      (paramType.referenceKind ?? "none") !== "none" ||
      paramType.arrayDimensions !== undefined
    ) {
      return generated;
    }
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") {
      inner = inner.expression;
    }
    if (this.pointerToBlockArgument(inner) !== undefined) {
      return `(*strucpp::iec_deref(${generated}, ${this.faultSite(inner)}))`;
    }
    const target = this.referencePropertyTarget(inner, generated);
    if (target !== generated) return target;
    if (inner.kind === "LiteralExpression") return generated;
    if (
      inner.kind === "VariableExpression" &&
      !this.isPropertyValueRead(inner)
    ) {
      return generated;
    }
    return this.callTemp("auto&&", generated) ?? generated;
  }

  /** Whether `expr` reads a PROPERTY whose getter returns the value by copy. */
  private isPropertyValueRead(expr: VariableExpression): boolean {
    if (expr.isDereference) return false;
    let fieldName: string | undefined;
    let base: VariableExpression;
    const chain = expr.accessChain;
    if (chain !== undefined && chain.length > 0) {
      const last = chain[chain.length - 1];
      if (last?.kind !== "field") return false;
      fieldName = last.name;
      const rest = chain.slice(0, -1);
      base = { ...expr, fieldAccess: expr.fieldAccess.slice(0, -1) };
      if (rest.length > 0) base.accessChain = rest;
      else delete base.accessChain;
    } else if (expr.fieldAccess.length > 0) {
      fieldName = expr.fieldAccess[expr.fieldAccess.length - 1]!;
      base = { ...expr, fieldAccess: expr.fieldAccess.slice(0, -1) };
    } else {
      const owner = this.currentFBName ?? this.currentProgramName;
      if (owner === undefined) return false;
      const prop = this.resolvePropertyName(owner, expr.name);
      return prop !== undefined && !this.isReferenceProperty(owner, prop);
    }
    const baseUpper = base.name.toUpperCase();
    const owner =
      baseUpper === "THIS"
        ? this.currentFBName
        : baseUpper === "SUPER"
          ? this.currentFBExtends
          : (this.methodCallOwnerType(base) ?? this.inferExprType(base));
    if (owner === undefined) return false;
    const prop = this.resolvePropertyName(owner, fieldName);
    return prop !== undefined && !this.isReferenceProperty(owner, prop);
  }

  /** The block a POINTER TO / REF_TO block argument expression points at, else undefined. */
  private pointerToBlockArgument(value: Expression): string | undefined {
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") {
      inner = inner.expression;
    }
    if (inner.kind !== "VariableExpression") return undefined;
    const shape = this.declaredStoreType(inner);
    if (shape === undefined) return undefined;
    let name = shape.name;
    let target: string | undefined;
    const shapeKind = shape.referenceKind ?? "none";
    if (
      (shapeKind === "pointer_to" || shapeKind === "ref_to") &&
      shape.arrayDimensions === undefined
    ) {
      target = name;
    }
    for (let depth = 0; depth < 32 && target === undefined; depth++) {
      const def = this.typeAliasDefinition(name);
      if (def === undefined || def.arrayDimensions !== undefined) break;
      const kind = def.referenceKind ?? "none";
      if (kind === "pointer_to" || kind === "ref_to") {
        target = def.name;
        break;
      }
      if (kind !== "none") break;
      name = def.name;
    }
    if (target === undefined) return undefined;
    return this.isFBType(this.fbAliasTarget(target)) ||
      this.isInterfaceType(target)
      ? target
      : undefined;
  }

  /** Whether an interface-input argument needs a temporary variable. */
  private interfaceArgumentNeedsTemp(value: Expression): boolean {
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") {
      inner = inner.expression;
    }
    if (this.pointerToBlockArgument(inner) !== undefined) return false;
    if (this.referencePropertyTarget(inner, "__tmp__") !== "__tmp__") {
      return false;
    }
    if (inner.kind === "LiteralExpression") return false;
    if (
      inner.kind === "VariableExpression" &&
      !this.isPropertyValueRead(inner)
    ) {
      return false;
    }
    return true;
  }

  /** Input names a call's default expression reads and that must come from the call. */
  private defaultInputReferences(expr: Expression): Set<string> {
    const names = new Set<string>();
    walkAST(expr, (n) => {
      if (n.kind === "VariableExpression") {
        const ve = n as VariableExpression;
        if (this.isBareVariableExpression(ve)) {
          names.add(ve.name.toUpperCase());
        }
      } else if (n.kind === "FunctionCallExpression") {
        const call = n as FunctionCallExpression;
        if (call.functionName.includes(".")) {
          names.add(call.functionName.split(".")[0]!.toUpperCase());
        }
      }
      return true;
    });
    return names;
  }

  /** Whether a supplied argument can be repeated for a default without re-running effects. */
  private isReusableDefaultSubstitution(
    value: Expression | undefined,
  ): boolean {
    if (value === undefined || this.isConstantExpression(value)) return true;
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") {
      inner = inner.expression;
    }
    return (
      inner.kind === "VariableExpression" &&
      this.isBareVariableExpression(inner)
    );
  }

  private generateVariableExpression(expr: VariableExpression): string {
    const defaultEval = this.defaultEvalContext;
    if (defaultEval !== undefined) {
      const defaultName = expr.name.toUpperCase();
      if (
        defaultEval.receiver !== undefined &&
        (defaultName === "THIS" || defaultName === "SUPER")
      ) {
        const base = this.defaultReceiverCode(defaultEval.receiver);
        if (this.isBareVariableExpression(expr)) return base;
        const code = this.renderAccessTail(
          base,
          expr,
          defaultName,
          defaultEval.receiver.ownerType,
        );
        return this.wrapDefaultReferenceRead(
          expr,
          code,
          defaultEval.receiver.ownerType,
        );
      }
      if (this.isBareVariableExpression(expr)) {
        const substituted = defaultEval.values.get(defaultName);
        if (substituted !== undefined) return substituted;
        if (defaultEval.receiver !== undefined) {
          const member = this.defaultMemberAccess(expr, defaultEval.receiver);
          if (member !== undefined) return member;
        }
      } else {
        const substituted = defaultEval.values.get(defaultName);
        if (substituted !== undefined) {
          return this.renderAccessTail(
            substituted,
            expr,
            defaultName,
            defaultEval.valueTypes?.get(defaultName),
          );
        }
        if (defaultEval.receiver !== undefined) {
          const owner = defaultEval.receiver.ownerType;
          if (
            this.resolvePropertyName(owner, defaultName) !== undefined ||
            this.resolveMemberType(owner, defaultName) !== undefined
          ) {
            const base = this.defaultReceiverCode(defaultEval.receiver);
            const code = this.renderAccessTail(base, expr, "THIS", owner);
            return this.wrapDefaultReferenceRead(expr, code, owner);
          }
        }
      }
    }
    if (expr.keepsReference === true && !this.keepReferenceWrapper) {
      this.keepReferenceWrapper = true;
      try {
        return this.generateVariableExpression(expr);
      } finally {
        this.keepReferenceWrapper = false;
      }
    }
    // A composite global bound by copy-in/copy-out to a VAR_IN_OUT or
    // VAR_OUTPUT: the call binds the temporary (hoistGlobalInOutCopies).
    const copyInTemp = this.globalInOutTemps.get(expr);
    if (copyInTemp !== undefined) return copyInTemp;
    // `p^` bound to a VAR_IN_OUT: the target as the IECVar the parameter binds
    if (expr.inOutPointee === true && !this.pointeeBinding.has(expr)) {
      this.pointeeBinding.add(expr);
      try {
        return `::strucpp::iec_var_at(${this.generateVariableExpression(expr)})`;
      } finally {
        this.pointeeBinding.delete(expr);
      }
    }
    // A REFERENCE TO given to an in-out REFERENCE TO: the reference itself
    if (
      expr.inOutReference === true &&
      !this.aliasedReferenceBinding.has(expr)
    ) {
      return this.renderAliasedReference(expr);
    }
    // Bound by reference to a VAR_IN_OUT of a method or function call.
    if (this.inOutBindExprs.has(expr)) return this.renderInOutBound(expr);
    const selfProperty =
      expr.typedLiteral === true ? undefined : this.selfPropertyAccess(expr);
    if (selfProperty) return this.generateVariableExpression(selfProperty);

    const nameUpper = expr.name.toUpperCase();

    // `gs.r`, `ls.r.a`, `lr.r2`: through a member reference, under its target's lock
    if (!this.keepReferenceWrapper) {
      const split = this.sharedMemberReference(expr);
      if (split !== undefined) return this.memberReferenceRead(expr, split);
    }
    if (
      this.isLockedSharedReference(nameUpper) &&
      !this.keepReferenceWrapper &&
      !expr.isDereference
    ) {
      // `ri.3`: the bit of the value read under the target's lock
      if (this.isBitOfReference(expr)) {
        return this.renderAccessTail(
          this.refTarget(
            this.sharedReferenceBinding(expr.name),
            expr.name,
            expr,
          ).replace(/^strucpp::iec_ref\(/, "strucpp::iec_ref_read("),
          expr,
          nameUpper,
        );
      }
      // Under the lock of the shared global the reference is bound into; an
      // FB inside it is used in place, not on the copy a lambda returns
      const reached = this.inferExprType(expr);
      if (
        this.reachesThroughReference(expr) &&
        (reached === undefined ||
          (!this.isFBType(reached) && !this.isInterfaceType(reached)))
      ) {
        // An index reading a shared global not read before the statement
        // (a condition's): read before the lock is taken, as one statement's are
        const early = this.accessSteps(expr)
          .flatMap((st) => (st.kind === "subscript" ? st.indices : []))
          .filter(
            (ix) =>
              !this.argumentSnapshots.has(ix) && this.readsSharedGlobal(ix),
          )
          .map((ix) => ({
            ix,
            tmp: `__gri_${this.tempVarCounter++}`,
            code: this.generateExpression(ix),
          }));
        for (const e of early) this.argumentSnapshots.set(e.ix, e.tmp);
        try {
          const inner = this.renderAccessTail("(*__glk)", expr, nameUpper);
          const locked = this.lockedReferenceAccess(
            expr.name,
            expr,
            `return ${inner};`,
          );
          if (early.length === 0) return locked;
          const reads = early
            .map(
              (e) => `const auto ${e.tmp} = strucpp::iec_snapshot(${e.code}); `,
            )
            .join("");
          return `[&]() -> decltype(auto) { ${reads}return ${locked}; }()`;
        } finally {
          for (const e of early) this.argumentSnapshots.delete(e.ix);
        }
      }
      if (this.isPlainReference(expr)) {
        const checked = this.refTarget(
          this.sharedReferenceBinding(expr.name),
          expr.name,
          expr,
        );
        return checked.replace(/^strucpp::iec_ref\(/, "strucpp::iec_ref_read(");
      }
    }
    // A REFERENCE TO STRING / WSTRING read as a value: the bound variable, so
    // the string functions' templates see a string (no conversion deduced).
    if (!this.keepReferenceWrapper && this.isPlainStringReference(expr)) {
      return this.refTarget(
        this.programExternals.has(nameUpper)
          ? this.sharedReferenceBinding(expr.name)
          : this.resolveVariableBaseName(expr.name),
        expr.name,
        expr,
      );
    }

    // `PRG_A.x`: a member of a reached program's one shared instance.
    const reachedProgram = this.reachedProgramNamed(expr.name);
    if (reachedProgram !== undefined) {
      return this.renderAccessTail(
        this.sharedProgramInstance(reachedProgram),
        expr,
        nameUpper,
        reachedProgram,
      );
    }

    // A shared global is accessed under its own mutex: a scalar by
    // read()/write(), a composite through with_lock (below). Only a VAR_IN_OUT
    // binding reaches `g->value` directly, outside the lock (renderInOutBound).

    if (this.indexesExternalScalar(expr)) {
      return this.renderAccessTail(
        this.sharedReferenceBinding(expr.name),
        expr,
        nameUpper,
      );
    }

    // VAR_EXTERNAL scalar read → lock the shared global and return its value.
    // read() yields the real IEC type, so it stays deduction-friendly in
    // std-lib templates (NOT/ADD/...). Composite externals use `->value`
    // directly (handled at the base below), not read().
    if (
      this.programExternals.has(nameUpper) &&
      !this.compositeExternals.has(nameUpper) &&
      expr.fieldAccess.length === 0 &&
      !expr.isDereference
    ) {
      return this.sharedReferenceBinding(expr.name);
    }
    // `w.3` of a scalar VAR_EXTERNAL: the bit of the value read under the lock.
    if (
      this.programExternals.has(nameUpper) &&
      !this.compositeExternals.has(nameUpper) &&
      !expr.isDereference &&
      expr.subscripts.length === 0 &&
      expr.fieldAccess.length > 0 &&
      (expr.namedBitIndex === true ||
        expr.fieldAccess.every((f) => /^\d+$/.test(f)))
    ) {
      return this.renderAccessTail(
        this.sharedReferenceBinding(expr.name),
        expr,
        nameUpper,
      );
    }

    // `p^` / `p^.x` on a VAR_EXTERNAL POINTER TO / REF_TO: dereference the
    // pointer the shared global holds, read under its lock.
    if (this.programExternals.has(nameUpper) && expr.isDereference) {
      return this.renderAccessTail(
        this.sharedReferenceBinding(expr.name),
        expr,
        nameUpper,
      );
    }

    // Composite / array shared-global READ (VAR_EXTERNAL to a composite
    // VAR_GLOBAL). Take the global's own mutex and read the canonical value
    // directly through with_lock — a field/element read copies only that
    // sub-value, never the whole struct. The lock lives inside
    // GlobalVar::with_lock (compiled out when not STRUCPP_THREADED), and each
    // with_lock is self-contained (acquire → return → release), so several
    // composite-global reads in one expression are sequential, never nested.
    // A REFERENCE TO shared global: the binding is read under the lock, the
    // object it is bound to is reached outside it.
    if (
      this.programExternals.has(nameUpper) &&
      this.scopeRefKind(nameUpper) === "reference_to"
    ) {
      const bound = this.sharedReferenceBinding(expr.name);
      if (this.reachesThroughReference(expr)) {
        return this.renderAccessTail(
          this.refTarget(bound, expr.name, expr),
          expr,
          nameUpper,
        );
      }
      if (!this.keepReferenceWrapper && this.isPlainReference(expr)) {
        return this.refTarget(bound, expr.name, expr);
      }
    }
    if (this.compositeExternals.has(nameUpper) && !expr.isDereference) {
      const ptr = this.externalPointer(expr.name);
      // An index taking another global's lock, not read before the statement
      // (a condition's): read before this lock is taken, as one statement's are
      const early = this.accessSteps(expr)
        .flatMap((st) => (st.kind === "subscript" ? st.indices : []))
        .filter(
          (ix) =>
            !this.argumentSnapshots.has(ix) &&
            this.indexTakesOtherLock(ix, nameUpper),
        )
        .map((ix) => ({
          ix,
          tmp: `__gri_${this.tempVarCounter++}`,
          code: this.generateExpression(ix),
        }));
      for (const e of early) this.argumentSnapshots.set(e.ix, e.tmp);
      try {
        const inner = this.renderAccessTail("(*__glk)", expr, nameUpper);
        const locked = `${ptr}->with_lock([&](auto* __glk){ return ${inner}; })`;
        if (early.length === 0) return locked;
        const reads = early
          .map(
            (e) => `const auto ${e.tmp} = strucpp::iec_snapshot(${e.code}); `,
          )
          .join("");
        return `[&]() -> decltype(auto) { ${reads}return ${locked}; }()`;
      } finally {
        for (const e of early) this.argumentSnapshots.delete(e.ix);
      }
    }

    // `THIS.a[i]`, `SUPER.p^.x`: a path with subscripts or dereferences
    // goes through the general access-chain renderer on the instance.
    if (
      (nameUpper === "THIS" ||
        (nameUpper === "SUPER" && this.currentFBExtends !== undefined)) &&
      (expr.accessChain?.some((step) => step.kind !== "field") === true ||
        expr.fieldAccess.some((f) => /^\d+$/.test(f)) ||
        expr.namedBitIndex === true)
    ) {
      const rendered =
        nameUpper === "THIS"
          ? this.renderAccessTail(
              "(*this)",
              expr,
              nameUpper,
              this.currentFBName,
            )
          : this.renderAccessTail(
              `static_cast<${this.currentFBExtends}&>(*this)`,
              expr,
              nameUpper,
              this.currentFBExtends,
            );
      return !this.keepReferenceWrapper && this.accessEndsInReference(expr)
        ? this.refTarget(
            rendered,
            [expr.name, ...expr.fieldAccess].join("."),
            expr,
          )
        : rendered;
    }

    // Handle THIS reference
    if (nameUpper === "THIS") {
      // THIS^, or bare THIS (a reference to the own instance, bound to an
      // interface variable or input), with no field access → (*this)
      if (expr.fieldAccess.length === 0) {
        return "(*this)";
      }
      // THIS.member or THIS^.member → this->member
      // Check if last field is a property → this->get_Prop()
      let result = "this->";
      if (expr.fieldAccess.length > 0) {
        let currentType = this.currentFBName;
        for (let i = 0; i < expr.fieldAccess.length; i++) {
          const field = expr.fieldAccess[i]!;
          const isLast = i === expr.fieldAccess.length - 1;
          // A property read, also one whose value is accessed further (`THIS.P.x`)
          const propName = this.resolvePropertyName(currentType, field);
          if (propName) {
            if (i > 0) result += ".";
            result += `get_${propName}()`;
            if (isLast) return result;
            // A member of what a REFERENCE TO property refers to
            if (this.isReferenceProperty(currentType, propName)) {
              result = this.refTarget(result, propName, expr);
            }
            currentType =
              currentType !== undefined
                ? this.propertyTypeName(currentType, propName)
                : undefined;
            continue;
          }
          const fieldType = this.resolveMemberType(currentType, field);
          const fieldCppName =
            this.bitMemberPath(currentType, field) ??
            this.hiddenMemberQualifier(currentType, field) +
              (this.needsFieldMangling(field, fieldType, currentType)
                ? `${field}_`
                : field);
          if (i > 0) result += ".";
          result += fieldCppName;
          if (this.isRefInOutMember(currentType, field)) {
            result = `(*${result})`;
          }
          if (
            this.memberReferenceKind(currentType, field.toUpperCase()) ===
            "reference_to"
          ) {
            // `THIS.rf.P`, `THIS.rf.v`: past a REFERENCE TO member, the object it is bound to
            if (!isLast) {
              result = this.refTarget(result, field, expr);
            } else if (!this.keepReferenceWrapper) {
              result = this.refTarget(result, field, expr);
            }
          }
          currentType = fieldType;
        }
      }
      return result;
    }

    // Handle SUPER reference → BaseClass::member
    // Check if last field is a property → BaseClass::get_Prop()
    if (nameUpper === "SUPER" && this.currentFBExtends) {
      let result = `${this.currentFBExtends}::`;
      if (expr.fieldAccess.length > 0) {
        let currentType: string | undefined = this.currentFBExtends;
        for (let i = 0; i < expr.fieldAccess.length; i++) {
          const field = expr.fieldAccess[i]!;
          const isLast = i === expr.fieldAccess.length - 1;
          // A property read, also one whose value is accessed further (`THIS.P.x`)
          const propName = this.resolvePropertyName(currentType, field);
          if (propName) {
            if (i > 0) result += ".";
            result += `get_${propName}()`;
            if (isLast) return result;
            // A member of what a REFERENCE TO property refers to
            if (this.isReferenceProperty(currentType, propName)) {
              result = this.refTarget(result, propName, expr);
            }
            currentType =
              currentType !== undefined
                ? this.propertyTypeName(currentType, propName)
                : undefined;
            continue;
          }
          const fieldType = this.resolveMemberType(currentType, field);
          const fieldCppName =
            this.bitMemberPath(currentType, field) ??
            (this.needsFieldMangling(field, fieldType, currentType)
              ? `${field}_`
              : field);
          if (i > 0) result += ".";
          result += fieldCppName;
          if (this.isRefInOutMember(currentType, field)) {
            result = `(*${result})`;
          }
          if (
            this.memberReferenceKind(currentType, field.toUpperCase()) ===
            "reference_to"
          ) {
            // `THIS.rf.P`, `THIS.rf.v`: past a REFERENCE TO member, the object it is bound to
            if (!isLast) {
              result = this.refTarget(result, field, expr);
            } else if (!this.keepReferenceWrapper) {
              result = this.refTarget(result, field, expr);
            }
          }
          currentType = fieldType;
        }
      }
      return result;
    }

    // In function/method bodies, references to the function/method name redirect to the result variable
    let result: string;
    if (
      this.currentFunctionName &&
      nameUpper === this.currentFunctionName.toUpperCase()
    ) {
      result = `${this.currentFunctionName}_result`;
    } else {
      // Check for VAR_INST name mangling
      const mangledName = this.varInstMangledNames.get(nameUpper);
      if (mangledName) {
        result = mangledName;
      } else {
        // Check for member name collision mangling (SENSOR SENSOR → SENSOR SENSOR_)
        const memberMangled = this.memberMangledNames.get(nameUpper);
        if (memberMangled) {
          result = memberMangled;
        } else {
          result = this.resolveVariableBaseName(expr.name);
        }
      }
    }

    // A CONFIGURATION global named by another one's initial value: its storage.
    if (this.configGlobalInitNames.has(nameUpper)) {
      result = `${globalCppName(expr.name)}.value`;
    }

    // A by-reference VAR_IN_OUT of the enclosing block: the caller's variable.
    if (
      this.scopeInOutRefs.has(nameUpper) &&
      !this.isCurrentFunctionResult(nameUpper)
    ) {
      result = `(*${result})`;
    }

    // A member of several enums, settled by its target's type.
    if (expr.enumType !== undefined) {
      return `${this.enumInBody(expr.enumType)}::${expr.name}`;
    }

    // Bare enum member: Stopped → Irrigation_State::Stopped
    // Only qualify if the name is NOT a declared variable in the current scope
    // or a member a base declares (a local variable named RED should not be
    // rewritten as Color::RED), except in an initial value naming a variable
    // of that enumeration, or at a position there expecting an enumeration
    // with that value (enumeratorInitialNames): there it names the
    // enumerator. Never an ADR/REF operand, nor the return variable of the
    // POU being generated.
    const enumEntry = this.enumMemberToType.get(nameUpper);
    if (
      enumEntry?.typeName &&
      this.addressOperandDepth === 0 &&
      ((!this.currentScopeVarTypes.has(nameUpper) &&
        this.inheritedMemberTypeName(nameUpper) === undefined) ||
        (this.initializerDepth > 0 &&
          (this.enumInitialNames.has(expr) ||
            this.isVariableOfItsEnum(nameUpper)))) &&
      // A library's global the checker read the name as
      expr.libraryGlobal !== true &&
      !this.isCurrentFunctionResult(nameUpper) &&
      // In a SET body the property's name is the value being set.
      this.currentSetterProperty !== nameUpper &&
      expr.fieldAccess.length === 0 &&
      (!expr.accessChain || expr.accessChain.length === 0)
    ) {
      return `${this.enumInBody(enumEntry.typeName)}::${expr.name}`;
    }

    // Enum qualified access: TrafficState.RED → TrafficState::RED
    if (this.enumTypeMembers.has(nameUpper)) {
      if (
        expr.accessChain &&
        expr.accessChain.length === 1 &&
        expr.accessChain[0]!.kind === "field"
      ) {
        return `${this.enumInBody(expr.name)}::${expr.accessChain[0]!.name}`;
      }
      if (expr.fieldAccess.length === 1) {
        return `${this.enumInBody(expr.name)}::${expr.fieldAccess[0]}`;
      }
    }

    if (this.reachesThroughReference(expr)) {
      result = this.refTarget(result, expr.name, expr);
    } else if (
      !this.keepReferenceWrapper &&
      (this.isPlainReference(expr) || this.isPlainGlobalReference(expr))
    ) {
      // A REFERENCE TO read or written: its target, an unbound one a fault
      return this.refTarget(result, expr.name, expr);
    }
    const rendered = this.renderAccessTail(
      result,
      expr,
      nameUpper,
      // The result's own type, for members with another C++ name
      this.isCurrentFunctionResult(nameUpper)
        ? this.currentFunctionResultType
        : undefined,
    );
    // A REFERENCE TO reached as a member, an element or another FB's input
    if (!this.keepReferenceWrapper && this.accessEndsInReference(expr)) {
      return this.refTarget(
        rendered,
        [expr.name, ...expr.fieldAccess].join("."),
        expr,
      );
    }
    return rendered;
  }

  /**
   * The object REF / ADR / REF= takes the address of: a shared global's
   * canonical storage (`g->value`, unlocked, with a warning unless every
   * access through the result takes the global's lock: `serialized`), else
   * the operand as an lvalue.
   */
  private addressedOperand(
    operand: Expression,
    what: string,
    at: { sourceSpan: SourceSpan },
    serialized = false,
  ): string {
    this.addressOperandDepth++;
    try {
      return this.addressedOperandBody(operand, what, at, serialized);
    } finally {
      this.addressOperandDepth--;
    }
  }

  /** The variable `upper` of the scope is of an enumeration (or alias) that has a value `upper`. */
  private isVariableOfItsEnum(upper: string): boolean {
    const type = this.currentScopeVarTypeRefs.get(upper);
    return (
      type !== undefined &&
      (type.referenceKind ?? "none") === "none" &&
      type.arrayDimensions === undefined &&
      (this.enumTypeMembers.get(type.name.toUpperCase())?.has(upper) ?? false)
    );
  }

  /** REF / ADR / REF= operands being generated: a bare name is the variable. */
  private addressOperandDepth = 0;

  private addressedOperandBody(
    operand: Expression,
    what: string,
    at: { sourceSpan: SourceSpan },
    serialized: boolean,
  ): string {
    // `ADR(gs.r)`, `r` a REFERENCE TO member of a shared STRUCT: the object
    // the member refers to, not the reference object. An initial value keeps
    // the reference's own storage: its target is not bound yet.
    // Any address context (ADR, REF, REF_LINK, an ANY input) but a REF= source
    if (
      what !== "REF=" &&
      this.initializerDepth === 0 &&
      operand.kind === "VariableExpression"
    ) {
      const split = this.sharedMemberReference(operand);
      if (split !== undefined) {
        if (split.rest.length > 0) {
          // A field through a member reference (`s.r.x`): the same unlocked
          // storage; a shared-global root keeps its own warning below
          const root = operand.name.toUpperCase();
          if (
            !this.programExternals.has(root) &&
            (what === "ADR" ||
              what === "REF" ||
              what === "REF_LINK" ||
              what.startsWith("The address passed to ANY input")) &&
            this.tasksMayRace() &&
            !serialized
          ) {
            const prefix = split.prefix;
            const fields =
              prefix.fieldAccess.length > 0
                ? prefix.fieldAccess
                : (prefix.accessChain ?? []).flatMap((st) =>
                    st.kind === "field" ? [st.name] : [],
                  );
            const written = [prefix.name, ...fields].join(".");
            this.codegenWarnings.push({
              message:
                `${what} of the reference '${written}', which may be bound to a shared global: in a build with STRUCPP_THREADED, ` +
                `accesses through the result are not serialized by the global's lock, ` +
                `so another task using that global at the same time races with them`,
              line: at.sourceSpan.startLine,
              column: at.sourceSpan.startCol,
              file: at.sourceSpan.file,
            });
          }
        }
      }
      if (split !== undefined && split.rest.length === 0) {
        if (this.tasksMayRace() && !serialized) {
          const root = operand.name.toUpperCase();
          if (this.programExternals.has(root)) {
            this.codegenWarnings.push({
              message:
                `${what} of the shared global '${operand.name}': in a build with STRUCPP_THREADED, ` +
                `accesses through the result are not serialized by the global's lock, ` +
                `so another task using '${operand.name}' at the same time races with them`,
              line: at.sourceSpan.startLine,
              column: at.sourceSpan.startCol,
              file: at.sourceSpan.file,
            });
          } else {
            const fields =
              operand.fieldAccess.length > 0
                ? operand.fieldAccess
                : (operand.accessChain ?? []).flatMap((st) =>
                    st.kind === "field" ? [st.name] : [],
                  );
            const written = [operand.name, ...fields].join(".");
            this.codegenWarnings.push({
              message:
                `${what} of the reference '${written}', which may be bound to a shared global: in a build with STRUCPP_THREADED, ` +
                `accesses through the result are not serialized by the global's lock, ` +
                `so another task using that global at the same time races with them`,
              line: at.sourceSpan.startLine,
              column: at.sourceSpan.startCol,
              file: at.sourceSpan.file,
            });
          }
        }
        return this.unlockedAccess(this.memberReferenceRead(operand, split));
      }
    }
    if (
      operand.kind === "VariableExpression" &&
      !operand.isDereference &&
      this.programExternals.has(operand.name.toUpperCase())
    ) {
      if (this.tasksMayRace() && !serialized) {
        this.codegenWarnings.push({
          message:
            `${what} of the shared global '${operand.name}': in a build with STRUCPP_THREADED, ` +
            `accesses through the result are not serialized by the global's lock, ` +
            `so another task using '${operand.name}' at the same time races with them`,
          line: at.sourceSpan.startLine,
          column: at.sourceSpan.startCol,
          file: at.sourceSpan.file,
        });
      }
      const rendered = this.renderInOutBound(operand);
      // A reference binds a raw-held elementary alias through its variable wrapper
      return what === "REF=" ||
        what === "REF" ||
        what === "REF_LINK" ||
        what === "REFERENCE TO argument"
        ? this.aliasVarBound(operand, rendered)
        : rendered;
    }
    // A REFERENCE TO that may be bound into a shared global: its address is
    // the global's storage without the global's lock, as the global's own is
    if (
      (what === "ADR" ||
        what === "REF" ||
        what === "REF_LINK" ||
        what.startsWith("The address passed to ANY input")) &&
      operand.kind === "VariableExpression" &&
      !operand.isDereference &&
      this.isLockedSharedReference(operand.name.toUpperCase()) &&
      this.tasksMayRace() &&
      !serialized
    ) {
      this.codegenWarnings.push({
        message:
          `${what} of the reference '${operand.name}', which may be bound to a shared global: in a build with STRUCPP_THREADED, ` +
          `accesses through the result are not serialized by the global's lock, ` +
          `so another task using that global at the same time races with them`,
        line: at.sourceSpan.startLine,
        column: at.sourceSpan.startCol,
        file: at.sourceSpan.file,
      });
    }
    if (what === "ADR" && this.pointeeOfWrapper(operand)) {
      const code = this.unlockedAccess(this.generateExpression(operand));
      return `strucpp::iec_pointee_var(${code})`;
    }
    if (
      what === "ADR" ||
      (what === "REF" &&
        operand.kind === "VariableExpression" &&
        this.isPlainGlobalReference(operand))
    ) {
      const lvalue = this.unlockedAccess(this.generateLvalue(operand));
      // ADR(r) or REF(r) of a global REFERENCE TO: the object it is bound to
      return operand.kind === "VariableExpression" &&
        this.isPlainGlobalReference(operand)
        ? this.refTarget(lvalue, operand.name, operand)
        : lvalue;
    }
    const code = this.unlockedAccess(this.generateExpression(operand));
    // `REF(p^)`, `r REF= p^`: the variable the pointer points to
    if (this.pointeeOfWrapper(operand)) {
      return `strucpp::iec_pointee_var(${code})`;
    }
    if (
      operand.kind === "VariableExpression" &&
      operand.stringElement === true
    ) {
      return `strucpp::iec_var_at(${code})`;
    }
    return this.heldAsElementaryAlias(operand)
      ? `strucpp::iec_var_at(${code})`
      : code;
  }

  /** `bound` as the variable a reference binds: `iec_var_at` of a raw-held elementary alias's. */
  private aliasVarBound(
    operand: Expression | undefined,
    bound: string,
  ): string {
    if (
      operand?.kind === "VariableExpression" &&
      operand.stringElement === true
    ) {
      return `strucpp::iec_var_at(${bound})`;
    }
    return operand !== undefined && this.heldAsElementaryAlias(operand)
      ? `strucpp::iec_var_at(${bound})`
      : bound;
  }

  /**
   * `v` is a variable of an alias of an elementary number, bit string, time or
   * string (`TYPE MI : INT`, `TYPE S : STRING(10)`), held raw: a reference binds
   * it as its IECVar / IECStringVar / IECWStringVar.
   */
  private heldAsElementaryAlias(operand: Expression): boolean {
    if (
      operand.kind !== "VariableExpression" ||
      this.endsWithDereference(operand)
    ) {
      return false;
    }
    const type = this.declaredStoreType(operand);
    if (
      type === undefined ||
      (type.referenceKind ?? "none") !== "none" ||
      type.arrayDimensions !== undefined ||
      this.heldAsSubrange(type.name)
    ) {
      return false;
    }
    let upper = type.name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = upper;
      const def = typeNamed(this.ast, current)?.definition;
      const next =
        def === undefined
          ? this.libraryAliasBases.get(upper)
          : def.kind === "TypeReference" &&
              def.arrayDimensions === undefined &&
              (def.referenceKind ?? "none") === "none"
            ? def.name.toUpperCase()
            : undefined;
      if (next === undefined || next === upper) break;
      upper = next;
      if (REFERABLE_ALIAS_BASES.has(canonicalElementaryName(upper))) {
        return true;
      }
    }
    return false;
  }

  /**
   * `p^` reaches a value inside its variable's wrapper, which a binding takes
   * (`iec_pointee_var`); a subrange's variable is held raw, so `p^` is it.
   */
  private pointeeOfWrapper(operand: Expression): boolean {
    while (operand.kind === "ParenthesizedExpression") {
      operand = operand.expression;
    }
    if (
      operand.kind !== "VariableExpression" ||
      !this.endsWithDereference(operand)
    ) {
      return false;
    }
    // A REF_TO dereference already yields the variable wrapper; only a
    // POINTER TO dereference yields the raw value a wrapper holds.
    const target = this.dereferencedOperandType(operand);
    const kind =
      target === undefined
        ? "pointer_to"
        : (target.referenceChain?.[0] ??
          target.referenceKind ??
          this.aliasReferenceKind(target.name) ??
          "none");
    if (kind !== "pointer_to") return false;
    const pointee = this.declaredStoreType(operand);
    if (pointee === undefined) return true;
    if ((pointee.referenceKind ?? "none") !== "none") return false;
    if (this.aliasReferenceKind(pointee.name) !== undefined) return false;
    return !this.heldAsSubrange(pointee.name);
  }

  /** The declared type of `operand` before its trailing dereference. */
  private dereferencedOperandType(
    operand: VariableExpression,
  ): TypeShape | undefined {
    const chain = operand.accessChain;
    if (chain !== undefined && chain.length > 0) {
      if (chain[chain.length - 1]!.kind !== "dereference") return undefined;
      return this.declaredStoreType({
        ...operand,
        accessChain: chain.slice(0, -1),
        isDereference: false,
      });
    }
    if (!operand.isDereference) return undefined;
    return this.declaredStoreType({ ...operand, isDereference: false });
  }

  /** The access `v` ends with `^` (`p^`, `s.p^`, `a[1]^`). */
  private endsWithDereference(v: VariableExpression): boolean {
    const chain = v.accessChain;
    if (chain !== undefined && chain.length > 0) {
      return chain[chain.length - 1]!.kind === "dereference";
    }
    return (
      v.isDereference && v.fieldAccess.length === 0 && v.subscripts.length === 0
    );
  }

  /** {@link typeShadowingMemberNames} of the unit, computed once per AST. */
  private shadowingNamesCache:
    | { ast: CompilationUnit; names: Set<string> }
    | undefined;

  private shadowingNames(): Set<string> | undefined {
    if (!this.ast) return undefined;
    if (this.shadowingNamesCache?.ast !== this.ast) {
      this.shadowingNamesCache = {
        ast: this.ast,
        names: typeShadowingMemberNames(this.ast),
      };
    }
    return this.shadowingNamesCache.names;
  }

  /** A local's C++ name: renamed as the body names it (see enterScope). */
  private localCppName(name: string): string {
    return this.memberMangledNames.get(name.toUpperCase()) ?? name;
  }

  /** The object a REFERENCE TO `base` (named `name`) is bound to; unbound, a fault naming the site. */
  private refTarget(
    base: string,
    name: string,
    node: { sourceSpan: SourceSpan },
  ): string {
    // Already the checked target (a plain reference renders as one)
    let bare = base;
    while (bare.startsWith("(") && bare.endsWith(")")) {
      bare = bare.slice(1, -1);
    }
    if (this.refWrapper(bare) !== bare) return base;
    const spell = this.options.spellings;
    // Written `LIST.gr`: named with its global list, the member by its declared
    // name (a member the list renames is held as `LIST__GR`)
    const list = (node as { globalList?: string }).globalList;
    const internal = list === undefined ? "" : `${list.toUpperCase()}__`;
    const parts = name.split(".");
    if (internal !== "" && parts[0]!.toUpperCase().startsWith(internal)) {
      parts[0] = parts[0]!.slice(internal.length);
    }
    const spelled = parts
      .map((part) => spell?.(part.toUpperCase()) ?? part)
      .join(".");
    const shown = list === undefined ? spelled : `${list}.${spelled}`;
    return `strucpp::iec_ref(${base}, "${shown}", ${this.faultSite(node)})`;
  }

  private sharedReferenceLibraryInfo(): SharedReferenceLibrary {
    return {
      fieldType: (fbName, fieldName) => {
        let current = fbName.toUpperCase();
        const field = fieldName.toUpperCase();
        for (let depth = 0; depth < 32; depth++) {
          const key = `${current}.${field}`;
          const type = this.libraryFBFieldTypes.get(key);
          if (type !== undefined) {
            const shape = this.libraryFBFieldTypeRefs.get(key);
            return {
              type,
              ...(shape?.referenceKind !== undefined
                ? { referenceKind: shape.referenceKind }
                : {}),
              ...(shape?.arrayDimensions !== undefined
                ? { arrayDimensions: shape.arrayDimensions }
                : {}),
              ...(shape?.elementTypeName !== undefined
                ? { elementTypeName: shape.elementTypeName }
                : {}),
            };
          }
          const source = blockNamed(this.ast, current);
          const base =
            source?.extends?.toUpperCase() ??
            this.libraryFBExtends.get(current);
          if (base === undefined) break;
          current = base;
        }
        return undefined;
      },
      methodsOf: (fbName) => this.libraryMethods.get(fbName.toUpperCase()),
      extendsOf: (fbName) => {
        const upper = fbName.toUpperCase();
        const source = blockNamed(this.ast, upper);
        return (
          source?.extends?.toUpperCase() ?? this.libraryFBExtends.get(upper)
        );
      },
      isFB: (name) => this.knownFBTypes.has(name.toUpperCase()),
    };
  }

  /** The scope key of the callable being generated (see analyzeSharedReferences). */
  private referenceScopeKey(): string {
    if (this.currentReferenceScope !== undefined) {
      return this.currentReferenceScope;
    }
    if (this.currentProgramName !== undefined) {
      return programReferenceScope(this.currentProgramName);
    }
    if (this.currentFBName !== undefined) {
      return fbReferenceScope(this.currentFBName);
    }
    if (this.currentFunctionName !== undefined) {
      return functionReferenceScope(this.currentFunctionName);
    }
    return GLOBAL_REFERENCE_SCOPE;
  }

  private referencePathMayBindShared(
    path: string,
    scopeKey: string = this.referenceScopeKey(),
    selfFlag = false,
  ): boolean {
    return sharedReferencePathMayBind(
      this.sharedReferences,
      path,
      scopeKey,
      selfFlag,
    );
  }

  private scopeMayHaveSharedReferences(
    scopeKey: string = this.referenceScopeKey(),
  ): boolean {
    return sharedReferenceScopeHasPaths(this.sharedReferences, scopeKey);
  }

  private referencePathMayLeadToShared(
    prefix: string,
    scopeKey: string = this.referenceScopeKey(),
    selfFlag = false,
  ): boolean {
    return sharedReferencePathMayLeadTo(
      this.sharedReferences,
      prefix,
      scopeKey,
      selfFlag,
    );
  }

  private splitMayBindShared(split: MemberReferenceSplit): boolean {
    if (this.sharedReferences.all) return true;
    for (
      let level: MemberReferenceSplit | undefined = split;
      level !== undefined;
      level = level.outer
    ) {
      const upper = level.prefix.name.toUpperCase();
      if (this.programExternals.has(upper)) return true;
      const path = sharedReferencePath(level.prefix);
      if (
        path !== undefined &&
        this.referencePathMayBindShared(
          path,
          this.referenceScopeKey(),
          upper === "THIS" || upper === "SUPER",
        )
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Whether `upper` is a `REFERENCE TO` whose target may live in a shared
   * global (not a FUNCTION_BLOCK or INTERFACE, which no CONFIGURATION global
   * holds): each access through it takes that global's lock. A VAR_EXTERNAL
   * one always; a local, member or VAR_IN_OUT one when that reference can bind
   * a CONFIGURATION global (analyzeSharedReferences) or in a library.
   */
  private isLockedSharedReference(upper: string): boolean {
    const aliased = this.isReferenceToAliasName(
      this.currentScopeVarTypeRefs.get(upper)?.name,
    );
    if (
      (this.scopeRefKind(upper) !== "reference_to" && !aliased) ||
      (!this.programExternals.has(upper) &&
        !this.referencePathMayBindShared(upper))
    ) {
      return false;
    }
    const type =
      this.currentScopeVarTypes.get(upper) ??
      this.inheritedMemberTypeName(upper);
    if (type === undefined) return true;
    const target = this.resolvedTypeName(type) ?? type;
    return !this.isFBType(target) && !this.isInterfaceType(target);
  }

  /**
   * The store of `value` into the scalar VAR_EXTERNAL `target`: under its own
   * lock, or, for a shared `REFERENCE TO`, under that of the global it is bound into.
   */
  private externalScalarStore(
    target: VariableExpression,
    value: string,
  ): string {
    if (!this.isLockedSharedReference(target.name.toUpperCase())) {
      return `${target.name}->write(${value});`;
    }
    const checked = this.refTarget(
      this.sharedReferenceBinding(target.name),
      target.name,
      target,
    );
    return `${checked.replace(/^strucpp::iec_ref\(/, "strucpp::iec_ref_store(").slice(0, -1)}, ${value});`;
  }

  /**
   * A store through a local, member or VAR_IN_OUT reference that may be bound
   * into a shared global, other than a bit of its whole value (bitStore), or
   * through a member reference of any variable (sharedMemberReference).
   */
  private isLockedLocalReferenceStore(target: VariableExpression): boolean {
    const upper = target.name.toUpperCase();
    if (this.sharedMemberReference(target) !== undefined) return true;
    return (
      !target.isDereference &&
      !this.programExternals.has(upper) &&
      this.isLockedSharedReference(upper) &&
      (this.reachesThroughReference(target) || this.isPlainReference(target))
    );
  }

  /** `r.3` / `r.%X3`: only a bit of the value a REFERENCE TO is bound to. */
  private isBitOfReference(expr: VariableExpression): boolean {
    return (
      !expr.isDereference &&
      expr.subscripts.length === 0 &&
      expr.fieldAccess.length > 0 &&
      (expr.namedBitIndex === true ||
        expr.fieldAccess.every((f) => /^\d+$/.test(f)))
    );
  }

  /**
   * The binding of the shared reference `name`: read once per statement when
   * hoisted; a local, member or VAR_IN_OUT one is the reference itself.
   */
  private sharedReferenceBinding(name: string): string {
    const upper = name.toUpperCase();
    const hoisted = this.sharedReferenceBindings.get(upper);
    if (hoisted !== undefined) return hoisted;
    if (!this.programExternals.has(upper)) {
      const saved = this.keepReferenceWrapper;
      this.keepReferenceWrapper = true;
      try {
        return this.generateExpression({
          kind: "VariableExpression",
          name,
          fieldAccess: [],
          subscripts: [],
          isDereference: false,
          sourceSpan: {
            file: "",
            startLine: 0,
            endLine: 0,
            startCol: 0,
            endCol: 0,
          },
        });
      } finally {
        this.keepReferenceWrapper = saved;
      }
    }
    return `${this.externalPointer(name)}->read()`;
  }

  /**
   * A condition, FOR bound or CASE selector: one that reaches a shared
   * reference twice reads its binding once, in a lambda run where it stands.
   */
  private sharedReadsOnce(expr: Expression): string {
    const names = this.hoistingSharedReads
      ? []
      : this.sharedReferencesReadTwice(expr);
    const members = this.hoistingSharedReads
      ? []
      : this.memberReferencesReadTwice(expr);
    if (names.length === 0 && members.length === 0) {
      return this.generateExpression(expr);
    }
    const reads = names.map((name) => {
      const tmp = `__grb_${this.tempVarCounter++}`;
      this.sharedReferenceBindings.set(name.toUpperCase(), tmp);
      return `auto ${tmp} = ${this.externalPointer(name)}->read(); `;
    });
    try {
      for (const decl of this.hoistMemberReferences(members)) {
        reads.push(`${decl} `);
      }
      return `[&]() { ${reads.join("")}return ${this.generateExpression(expr)}; }()`;
    } finally {
      for (const name of names) {
        this.sharedReferenceBindings.delete(name.toUpperCase());
      }
      for (const { key } of members) this.memberReferenceBindings.delete(key);
    }
  }

  /** `body` run on `__glk`, the target of the shared reference `name`, under its global's lock. */
  private lockedReferenceAccess(
    name: string,
    node: { sourceSpan: SourceSpan },
    body: string,
  ): string {
    const checked = this.refTarget(
      this.sharedReferenceBinding(name),
      name,
      node,
    );
    const args = checked.slice("strucpp::iec_ref(".length, -1);
    return `strucpp::iec_ref_lock(${args}, [&](auto* __glk){ ${body} })`;
  }

  /**
   * `gs.r`, `ls.arr[i].r`, `gs.ri.a`, `THIS.r`: an access through a
   * `REFERENCE TO` member or element (not of an FB or INTERFACE) when the unit
   * may bind one into a shared global, split at the last such reference it
   * reaches: one inside another's target (`gs.ri.r2.x`) is reached through
   * `outer`, so each binding is read under the lock of the global it lives in.
   */
  private sharedMemberReference(
    expr: VariableExpression,
  ): MemberReferenceSplit | undefined {
    const selfProperty =
      expr.typedLiteral === true ? undefined : this.selfPropertyAccess(expr);
    if (selfProperty !== undefined) expr = selfProperty;
    const upper = expr.name.toUpperCase();
    // `lr.r2`: a reference inside a locked plain reference's target
    const viaReference = (this.scopeRefKind(upper) ?? "none") !== "none";
    if (
      !this.scopeMayHaveSharedReferences() ||
      this.isCurrentFunctionResult(upper) ||
      (viaReference &&
        !this.isLockedSharedReference(upper) &&
        !this.referencePathMayLeadToShared(upper))
    ) {
      return undefined;
    }
    // `THIS.r`, `SUPER.r`: a member of the own instance, as `ls.r`
    const self =
      upper === "THIS"
        ? this.currentFBName
        : upper === "SUPER"
          ? this.currentFBExtends
          : undefined;
    if ((upper === "THIS" || upper === "SUPER") && self === undefined) {
      return undefined;
    }
    const declared = viaReference
      ? (this.currentScopeVarTypeRefs.get(upper) ??
        this.globalDeclType(upper) ?? {
          name: this.currentScopeVarTypes.get(upper) ?? "",
          referenceKind: "reference_to" as const,
        })
      : (this.currentScopeVarTypeRefs.get(upper) ?? this.globalDeclType(upper));
    const declaredRoot =
      self !== undefined
        ? { name: self, referenceKind: "none" as const }
        : declared;
    if (declaredRoot === undefined) return undefined;
    const declaredKind = declaredRoot.referenceKind ?? "none";
    const root =
      viaReference &&
      declaredKind === "none" &&
      this.isReferenceToAliasName(declaredRoot.name)
        ? {
            name: this.resolvedTypeName(declaredRoot.name) ?? declaredRoot.name,
            referenceKind: "reference_to" as const,
          }
        : declaredRoot;
    if (
      (root.referenceKind ?? "none") !==
      (viaReference ? "reference_to" : "none")
    ) {
      return undefined;
    }
    const steps = this.accessSteps(expr);
    // A property step in the path (storeLookup knows properties; accessLookup does not)
    const usesProperty = steps.some((_, k) => {
      const prefix = this.accessPrefix(expr, steps.slice(0, k + 1));
      return (
        resolveAccessType(root, prefix, this.storeLookup) !== undefined &&
        resolveAccessType(root, prefix, this.accessLookup) === undefined
      );
    });
    // `gs.rp^.x`: through a pointer, as it was
    if (
      (expr.isDereference || steps.some((st) => st.kind === "dereference")) &&
      !usesProperty
    ) {
      return undefined;
    }
    // The plain reference itself is the first split (isLockedSharedReference)
    const rootType = this.resolvedTypeName(root.name) ?? root.name;
    let split: MemberReferenceSplit | undefined = viaReference
      ? { prefix: this.accessPrefix(expr, []), rest: [], target: rootType }
      : undefined;
    let last = -1;
    // After a reference whose type is a TYPE alias, the steps that follow
    // resolve on its target type
    let aliasRoot: { name: string; referenceKind: "none" } | undefined;
    let aliasFrom = 0;
    for (let k = 0; k < steps.length; k++) {
      const step = steps[k]!;
      if (step.kind === "field" && /^\d+$/.test(step.name)) break;
      const prefix = this.accessPrefix(expr, steps.slice(0, k + 1));
      const reached =
        aliasRoot === undefined
          ? resolveAccessType(root, prefix, this.storeLookup)
          : resolveAccessType(
              aliasRoot,
              this.accessPrefix(
                { ...expr, name: aliasRoot.name },
                steps.slice(aliasFrom, k + 1),
              ),
              this.storeLookup,
            );
      if (reached === undefined) return undefined;
      const reachedKind = reached.referenceKind ?? "none";
      const aliasedReference = this.isReferenceToAliasName(reached.name);
      const reachedTarget = this.resolvedTypeName(reached.name) ?? reached.name;
      if (reachedKind === "none" && !aliasedReference) {
        if (reachedTarget !== reached.name) {
          aliasRoot = { name: reachedTarget, referenceKind: "none" };
          aliasFrom = k + 1;
        }
        continue;
      }
      // A pointer or REF_TO step is followed to its target, not split itself
      if (reachedKind === "pointer_to" || reachedKind === "ref_to") {
        if (split !== undefined) break;
        continue;
      }
      if (
        (reachedKind === "reference_to" || aliasedReference) &&
        (this.isFBType(reachedTarget) || this.isInterfaceType(reachedTarget))
      ) {
        if (split !== undefined) break;
        if (k < steps.length - 1) continue;
        return undefined;
      }
      if (
        (reachedKind !== "reference_to" && !aliasedReference) ||
        (reached.referenceChain?.length ?? 1) !== 1
      ) {
        // Inside a target: reached under that target's lock, as it was
        if (split !== undefined) break;
        return undefined;
      }
      const outer: MemberReferenceSplit | undefined =
        split === undefined
          ? undefined
          : { ...split, rest: steps.slice(last + 1, k + 1) };
      split = {
        prefix,
        rest: [],
        target: reachedTarget,
        ...(outer !== undefined ? { outer } : {}),
      };
      last = k;
      if (aliasedReference || reachedTarget !== reached.name) {
        aliasRoot = { name: reachedTarget, referenceKind: "none" };
        aliasFrom = k + 1;
      }
    }
    // `lr.a`: no reference inside the target, reached as it was
    if (split === undefined || (viaReference && last < 0)) return undefined;
    const result = { ...split, rest: steps.slice(last + 1) };
    return this.splitMayBindShared(result) ||
      (usesProperty && this.scopeMayHaveSharedReferences())
      ? result
      : undefined;
  }

  /** `split` and each split its binding is read through, outermost first. */
  private memberReferenceLevels(
    split: MemberReferenceSplit,
  ): MemberReferenceSplit[] {
    const levels: MemberReferenceSplit[] = [];
    for (let s: MemberReferenceSplit | undefined = split; s; s = s.outer) {
      levels.unshift(s);
    }
    return levels;
  }

  /**
   * The key of the reference `prefix` names, alike for each place a
   * statement reaches it; undefined when it reads no shared global's lock
   * to reach it (`ls.r`, `THIS.r`) or calls something on the way.
   */
  private memberReferenceKey(split: MemberReferenceSplit): string | undefined {
    const prefix = split.prefix;
    if (
      split.outer === undefined &&
      (!this.programExternals.has(prefix.name.toUpperCase()) ||
        this.accessSteps(prefix).length === 0)
    ) {
      return undefined;
    }
    let calls = false;
    for (const st of this.accessSteps(prefix)) {
      if (st.kind !== "subscript") continue;
      for (const ix of st.indices) {
        walkAST(ix, (n) => {
          const e = n as Expression;
          if (
            e.kind === "FunctionCallExpression" ||
            e.kind === "MethodCallExpression"
          ) {
            calls = true;
          }
          return calls ? false : undefined;
        });
      }
    }
    if (calls) return undefined;
    return JSON.stringify(
      [prefix.name.toUpperCase(), this.accessSteps(prefix)],
      (k, v: unknown) =>
        k === "sourceSpan"
          ? undefined
          : typeof v === "string" && (k === "name" || k === "functionName")
            ? v.toUpperCase()
            : v,
    );
  }

  /** `expr`'s root with only `steps` after it. */
  private accessPrefix(
    expr: VariableExpression,
    steps: AccessStep[],
  ): VariableExpression {
    return {
      kind: "VariableExpression",
      name: expr.name,
      accessChain: steps,
      fieldAccess: steps.flatMap((st) =>
        st.kind === "field" ? [st.name] : [],
      ),
      subscripts: steps.flatMap((st) =>
        st.kind === "subscript" ? st.indices : [],
      ),
      isDereference: false,
      sourceSpan: expr.sourceSpan,
      ...(expr.globalList !== undefined ? { globalList: expr.globalList } : {}),
    };
  }

  /**
   * The binding of the reference `split.prefix` names: read once per
   * statement when hoisted (memberReferenceBindings); else read under its
   * owner's lock when it lives in a composite shared global, or under the
   * lock of the target it lives in (`split.outer`).
   */
  private memberReferenceBinding(split: MemberReferenceSplit): string {
    const key = this.memberReferenceKey(split);
    const hoisted =
      key === undefined ? undefined : this.memberReferenceBindings.get(key);
    if (hoisted !== undefined) return hoisted;
    if (split.outer !== undefined) {
      return this.memberReferenceRead(split.prefix, split.outer);
    }
    // `lr`, `gr` of `lr.r2`: the plain reference's binding (item 39 reads a global one once)
    if (this.accessSteps(split.prefix).length === 0) {
      return this.sharedReferenceBinding(split.prefix.name);
    }
    const saved = this.keepReferenceWrapper;
    this.keepReferenceWrapper = true;
    try {
      return this.generateVariableExpression(split.prefix);
    } finally {
      this.keepReferenceWrapper = saved;
    }
  }

  /**
   * The checked arguments of the reference `split.prefix` names
   * (`binding, "name", site`), its binding read by memberReferenceBinding.
   */
  private memberReferenceArgs(
    expr: VariableExpression,
    split: MemberReferenceSplit,
  ): string {
    const checked = this.refTarget(
      this.memberReferenceBinding(split),
      [expr.name, ...split.prefix.fieldAccess].join("."),
      expr,
    );
    return checked.slice("strucpp::iec_ref(".length, -1);
  }

  /**
   * The references `stmt` reaches through member references whose binding it
   * reads under a lock more than once (`gs.r := gs.r + 1`), outermost first:
   * each is read once, so a rebind by another task cannot mix targets.
   */
  private memberReferencesReadTwice(
    stmt: Statement | Expression,
  ): Array<{ key: string; split: MemberReferenceSplit }> {
    const counts = new Map<
      string,
      { split: MemberReferenceSplit; n: number }
    >();
    walkAST(stmt, (node) => {
      const e = node as Expression;
      if (e.kind !== "VariableExpression") return;
      const split = this.sharedMemberReference(e);
      if (split === undefined) return;
      for (const level of this.memberReferenceLevels(split)) {
        const key = this.memberReferenceKey(level);
        if (key === undefined) continue;
        const seen = counts.get(key) ?? { split: level, n: 0 };
        seen.n++;
        counts.set(key, seen);
      }
    });
    return [...counts.entries()]
      .filter(([, c]) => c.n > 1)
      .map(([key, c]) => ({ key, split: c.split }));
  }

  /**
   * Reads the bindings of `members` (memberReferencesReadTwice) into
   * temporaries, in order, and records them; the declarations to emit.
   */
  private hoistMemberReferences(
    members: Array<{ key: string; split: MemberReferenceSplit }>,
  ): string[] {
    return members.map(({ key, split }) => {
      const tmp = `__grb_${this.tempVarCounter++}`;
      const code = this.memberReferenceBinding(split);
      this.memberReferenceBindings.set(key, tmp);
      return `auto ${tmp} = ${code};`;
    });
  }

  /** `split.rest` rendered on `(*__glk)`, the reference's target. */
  private memberReferenceTail(
    expr: VariableExpression,
    split: { rest: AccessStep[]; target: string },
    rest: AccessStep[] = split.rest,
  ): string {
    if (rest.length === 0) return "(*__glk)";
    const tail = this.accessPrefix(expr, rest);
    if (expr.namedBitIndex === true) tail.namedBitIndex = true;
    return this.renderAccessTail(
      "(*__glk)",
      tail,
      expr.name.toUpperCase(),
      split.target,
    );
  }

  /**
   * A read through a member reference (sharedMemberReference): the binding
   * first, then the value under the lock of the global it is bound into. An
   * index on the target reading a shared global is read before that lock.
   */
  private memberReferenceRead(
    expr: VariableExpression,
    split: MemberReferenceSplit,
  ): string {
    const args = this.memberReferenceArgs(expr, split);
    if (split.rest.length === 0) return `strucpp::iec_ref_read(${args})`;
    const early = split.rest
      .flatMap((st) => (st.kind === "subscript" ? st.indices : []))
      .filter(
        (ix) =>
          !this.argumentSnapshots.has(ix) &&
          this.indexTakesOtherLock(ix, "", true),
      )
      .map((ix) => ({
        ix,
        tmp: `__gri_${this.tempVarCounter++}`,
        code: this.generateExpression(ix),
      }));
    for (const e of early) this.argumentSnapshots.set(e.ix, e.tmp);
    try {
      const tail = this.memberReferenceTail(expr, split);
      const locked = `strucpp::iec_ref_lock(${args}, [&](auto* __glk){ return ${tail}; })`;
      if (early.length === 0) {
        this.memberReadParts.set(locked, { args, tail });
        return locked;
      }
      const reads = early
        .map((e) => `const auto ${e.tmp} = strucpp::iec_snapshot(${e.code}); `)
        .join("");
      return `[&]() -> decltype(auto) { ${reads}return ${locked}; }()`;
    } finally {
      for (const e of early) this.argumentSnapshots.delete(e.ix);
    }
  }

  /**
   * The store of `value` through a member reference (sharedMemberReference),
   * a bit of it included: under the lock of the global it is bound into.
   */
  private memberReferenceStore(
    target: VariableExpression,
    split: MemberReferenceSplit,
    value: string,
    copyBack?: { from: string; to: string },
  ): string {
    const args = this.memberReferenceArgs(target, split);
    const last = split.rest[split.rest.length - 1];
    const bit =
      last?.kind === "field"
        ? this.bitIndexCode(
            last.name,
            split.rest.length > 0 && target.namedBitIndex,
          )
        : undefined;
    if (split.rest.length === 0) {
      if (copyBack !== undefined) {
        return `strucpp::iec_ref_lock(${args}, [&](auto* __glk){ ${this.structBaseCopyBackStatement(
          "(*__glk)",
          value,
          copyBack.from,
          copyBack.to,
        )} });`;
      }
      return `strucpp::iec_ref_store(${args}, ${value});`;
    }
    if (bit === undefined) {
      const lv = this.memberReferenceTail(target, split);
      const store =
        copyBack !== undefined
          ? this.structBaseCopyBackStatement(
              lv,
              value,
              copyBack.from,
              copyBack.to,
            )
          : `${lv} = ${value};`;
      return `strucpp::iec_ref_lock(${args}, [&](auto* __glk){ ${store} });`;
    }
    const tmp = `__gbv_${this.tempVarCounter++}`;
    if (split.rest.length === 1) {
      const stored = `(static_cast<uint64_t>(__glk->get()) & ~(1ULL << ${bit})) | ((${tmp} ? 1ULL : 0ULL) << ${bit})`;
      return `{ const bool ${tmp} = static_cast<bool>(${value}); strucpp::iec_ref_lock(${args}, [&](auto* __glk){ __glk->set(static_cast<decltype(__glk->get())>(${stored})); }); }`;
    }
    const lv = this.memberReferenceTail(target, split, split.rest.slice(0, -1));
    return `{ const bool ${tmp} = static_cast<bool>(${value}); strucpp::iec_ref_lock(${args}, [&](auto* __glk){ ${lv} = (${lv} & ~(1ULL << ${bit})) | ((${tmp} ? 1ULL : 0ULL) << ${bit}); }); }`;
  }

  /** The shared references `stmt` reaches more than once, whose binding it reads once. */
  private sharedReferencesReadTwice(stmt: Statement | Expression): string[] {
    const counts = new Map<string, { name: string; n: number }>();
    walkAST(stmt, (node) => {
      const expr = node as Expression;
      // `gf.M()` and `gf(k := 2)` name the reference in the called name
      const name =
        expr.kind === "VariableExpression"
          ? expr.name
          : expr.kind === "FunctionCallExpression"
            ? expr.functionName.split(".")[0]!
            : undefined;
      if (name === undefined) return;
      const upper = name.toUpperCase();
      if (
        !this.programExternals.has(upper) ||
        this.scopeRefKind(upper) !== "reference_to"
      ) {
        return;
      }
      const seen = counts.get(upper) ?? { name, n: 0 };
      // An FB call through it reads it for the call and each argument
      seen.n +=
        expr.kind === "FunctionCallExpression" &&
        !name.includes(".") &&
        expr.functionName.toUpperCase() === upper
          ? 2
          : 1;
      counts.set(upper, seen);
    });
    return [...counts.values()].filter((c) => c.n > 1).map((c) => c.name);
  }

  /**
   * The subscripts of `stmt` that index a shared reference's target and read
   * a shared global themselves (`gr.arr[gr2.a]`, `ls.r.arr[gr2.a]`, see
   * sharedMemberReference), or index a composite shared
   * global and read another one (`s.arr[s2.a]`, see indexTakesOtherLock):
   * evaluated inside the target's lock, they would take a second lock there.
   */
  private sharedIndicesUnderLock(stmt: Statement): Expression[] {
    const indices: Expression[] = [];
    walkAST(stmt, (node) => {
      const e = node as Expression;
      if (e.kind !== "VariableExpression") return;
      const upper = e.name.toUpperCase();
      // `ls.r.arr[s2.n]`, `gs.ri.arr[s2.n].r2`: an index on a member reference's target
      const member = this.sharedMemberReference(e);
      const levels =
        member === undefined ? [] : this.memberReferenceLevels(member);
      for (const step of levels.flatMap((level) => level.rest)) {
        if (step.kind !== "subscript") continue;
        for (const ix of step.indices) {
          if (!indices.includes(ix) && this.readsSharedGlobal(ix)) {
            indices.push(ix);
          }
        }
      }
      const viaReference = this.isLockedSharedReference(upper);
      if (
        !viaReference &&
        (!this.compositeExternals.has(upper) || e.isDereference)
      ) {
        return;
      }
      for (const step of this.accessSteps(e)) {
        if (step.kind !== "subscript") continue;
        for (const ix of step.indices) {
          if (
            !indices.includes(ix) &&
            (viaReference
              ? this.readsSharedGlobal(ix)
              : this.indexTakesOtherLock(ix, upper, false))
          ) {
            indices.push(ix);
          }
        }
      }
    });
    // Innermost first: an outer index then reads the inner one's copy
    const nested = (ix: Expression): number => {
      let n = 0;
      walkAST(ix, (node) => {
        if (node !== ix && indices.includes(node as Expression)) n++;
      });
      return n;
    };
    // An index of a value read is read where it stands (the read takes it
    // there); hoisting it would run it before an operand or argument to its
    // left (item 139)
    const written = this.writtenExpressions(stmt);
    const inWritten = (ix: Expression): boolean =>
      written.some((w) => {
        let found = false;
        walkAST(w, (n) => {
          if (n === ix) found = true;
          return found ? false : undefined;
        });
        return found;
      });
    return indices
      .filter(inWritten)
      .map((ix) => ({ ix, n: nested(ix) }))
      .sort((a, b) => a.n - b.n)
      .map((e) => e.ix);
  }

  /**
   * The lvalues `stmt` writes under a lock: an assignment's target, and an
   * argument the callee binds (a VAR_IN_OUT or VAR_OUTPUT, an output `=>`).
   */
  private writtenExpressions(stmt: Statement): Expression[] {
    const written: Expression[] = [];
    if (stmt.kind === "AssignmentStatement") {
      written.push(stmt.target);
      this.callWrittenArgs(stmt.value, this.enGuardedCall(stmt), written);
      return written;
    }
    if (stmt.kind !== "FunctionCallStatement") return [];
    this.callWrittenArgs(stmt.call, this.enGuardedCall(stmt), written);
    return written;
  }

  /**
   * The values the calls in `root` write: an output, or an argument the
   * callee binds. Those of `enCall` that are copied are left out: their
   * copies run inside its guard (see enGuardedCall).
   */
  private callWrittenArgs(
    root: Expression,
    enCall: Expression | undefined,
    out: Expression[],
  ): void {
    walkAST(root, (node) => {
      if (
        node.kind !== "FunctionCallExpression" &&
        node.kind !== "MethodCallExpression"
      ) {
        return;
      }
      const call = node as FunctionCallExpression | MethodCallExpression;
      const passing = this.argumentPassing(call);
      // An FB instance call names its parameters only through its type: an
      // in-out binds its argument, a VAR_INPUT only reads it
      const fbCall =
        call.kind === "FunctionCallExpression"
          ? call
          : this.memberInstanceCall(call);
      const fbType =
        fbCall === undefined
          ? undefined
          : this.getFBInvocationType(fbCall.functionName, fbCall.instance);
      const inouts =
        fbType === undefined ? undefined : this.fbInOutNames(fbType);
      const params =
        fbType === undefined ? [] : this.fbPositionalParams(fbType);
      const named = claimedArgumentSlots(call.arguments, call.omittedArguments);
      const free = (params ?? []).filter((p) => !named.has(p.toUpperCase()));
      let positional = 0;
      for (const a of call.arguments) {
        const param =
          a.name !== undefined
            ? a.name.toUpperCase()
            : free[positional++]?.toUpperCase();
        const bound = param !== undefined && inouts?.has(param) === true;
        if (!(bound || a.isOutput || passing?.get(a) === false)) continue;
        if (call === enCall && this.isCopiedArgument(a)) continue;
        out.push(a.value);
      }
    });
  }

  /** The upper-case VAR_IN_OUT names of FB type `fbTypeName`, in this unit or a library. */
  private fbInOutNames(fbTypeName: string): Set<string> {
    const names = new Set<string>();
    const seen = new Set<string>();
    let current: string | undefined = fbTypeName.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const fb = blockNamed(this.ast, current);
      if (fb === undefined) {
        // A base from a library: its own and inherited in-outs
        for (const n of this.fbInoutParams.get(current) ?? []) names.add(n);
        break;
      }
      for (const block of fb.varBlocks) {
        if (block.blockType !== "VAR_IN_OUT") continue;
        for (const d of block.declarations) {
          for (const n of d.names) names.add(n.toUpperCase());
        }
      }
      current = fb.extends?.toUpperCase();
    }
    return names;
  }

  /**
   * Whether `a` is copied in and out around its call (a composite global, a
   * UNION member, another type) rather than bound to it.
   */
  private isCopiedArgument(a: Argument): boolean {
    if (a.inOutCopy === true || a.inOutBindsTarget === true) return true;
    const v = a.value;
    if (v.kind !== "VariableExpression") return false;
    if (v.unionMember === true) return true;
    const upper = v.name.toUpperCase();
    return (
      this.compositeExternals.has(upper) ||
      this.indexesExternalString(v) ||
      this.detectPropertyWrite(v) !== undefined
    );
  }

  /**
   * Whether `ix`, an index of the composite shared global `target`, reads
   * another composite shared global or a shared reference, whose lock it would
   * take inside the target's. A scalar global's lock is never held while
   * another is taken, and the target's own lock is recursive.
   */
  private indexTakesOtherLock(
    ix: Expression,
    target: string,
    /** Count a getter or a reference too: a read takes the index there, a store reads it outside the lock. */
    conservative = true,
  ): boolean {
    let found = false;
    walkAST(ix, (node) => {
      const e = node as Expression;
      const name =
        e.kind === "VariableExpression"
          ? e.name
          : e.kind === "FunctionCallExpression"
            ? e.functionName.split(".")[0]!
            : undefined;
      const upper = name?.toUpperCase();
      if (
        upper !== undefined &&
        upper !== target &&
        (this.compositeExternals.has(upper) ||
          this.isLockedSharedReference(upper))
      ) {
        found = true;
      }
      // `ls.r` through a REFERENCE TO member, `f.P` through a getter reading one
      if (conservative && e.kind === "VariableExpression") {
        if (
          this.sharedMemberReference(e) !== undefined ||
          (this.isLockedSharedReference(e.name.toUpperCase()) &&
            (this.reachesThroughReference(e) || this.isPlainReference(e))) ||
          this.propertyAccessEffects(e)?.reads === true
        ) {
          found = true;
        }
      }
      // A call whose body takes such a lock (`s.arr[F()]`, F reading s2)
      const reached = this.callGlobals(e);
      if (
        reached !== undefined &&
        [...reached].some((g) => g !== target && !g.startsWith("~"))
      ) {
        found = true;
      }
      return found ? false : undefined;
    });
    return found;
  }

  /** Whether `expr` reads a shared global (a VAR_EXTERNAL of the program). */
  private readsSharedGlobal(expr: Expression): boolean {
    let found = false;
    walkAST(expr, (node) => {
      const e = node as Expression;
      const name =
        e.kind === "VariableExpression"
          ? e.name
          : e.kind === "FunctionCallExpression"
            ? e.functionName.split(".")[0]!
            : undefined;
      if (name !== undefined && this.programExternals.has(name.toUpperCase())) {
        found = true;
      }
      // A getter or a REFERENCE TO reads one under the target's lock would nest
      if (
        e.kind === "VariableExpression" &&
        (this.sharedMemberReference(e) !== undefined ||
          (this.isLockedSharedReference(e.name.toUpperCase()) &&
            (this.reachesThroughReference(e) || this.isPlainReference(e))) ||
          this.propertyAccessEffects(e)?.reads === true)
      ) {
        found = true;
      }
      if ((this.callGlobals(e)?.size ?? 0) > 0) found = true;
      return found ? false : undefined;
    });
    return found;
  }

  /**
   * The shared globals the call `node` may reach through its callee's body
   * (see calleeGlobals); undefined when `node` is no call or calls nothing
   * that can (a standard or library function, a library block).
   */
  private callGlobals(node: Expression): Set<string> | undefined {
    if (
      node.kind !== "FunctionCallExpression" &&
      node.kind !== "MethodCallExpression"
    ) {
      return undefined;
    }
    const owner =
      this.currentProgramName !== undefined
        ? `P:${this.currentProgramName.toUpperCase()}`
        : this.currentFBName !== undefined
          ? `B:${this.currentFBName.toUpperCase()}`
          : undefined;
    const key = this.lockCallee(
      node,
      (upper) => this.currentScopeVarTypes.get(upper),
      owner,
    );
    return key === undefined ? undefined : this.calleeGlobals(key);
  }

  /**
   * The callable of the unit `call` runs: `F:NAME` (a FUNCTION), `B:NAME` (a
   * FUNCTION_BLOCK: its body, METHODs, properties and ACTIONs), `P:NAME` (a
   * PROGRAM's), "*" when it cannot be resolved (an INTERFACE, a longer path);
   * undefined for a standard or library function or a library block, whose
   * bodies cannot name the unit's CONFIGURATION globals. `owner` is the block
   * or PROGRAM whose METHODs a bare name calls; `typeOf` gives a variable's type.
   */
  private lockCallee(
    call: FunctionCallExpression | MethodCallExpression,
    typeOf: (upper: string) => string | undefined,
    owner: string | undefined,
  ): string | undefined {
    if (call.kind === "MethodCallExpression") {
      const obj = call.object;
      return obj.kind === "VariableExpression" &&
        this.accessSteps(obj).length === 0
        ? this.lockCalleeOfVariable(obj.name, typeOf, owner)
        : "*";
    }
    if (
      call.vendorOperator !== undefined ||
      call.namespaceLibrary !== undefined ||
      call.libraryFunction !== undefined
    ) {
      return undefined;
    }
    const parts = call.functionName.split(".");
    if (parts.length > 2) return "*";
    if (parts.length === 2 || call.instance !== undefined) {
      return this.lockCalleeOfVariable(parts[0]!, typeOf, owner);
    }
    const upper = parts[0]!.toUpperCase();
    if (
      owner !== undefined &&
      this.lockPou(owner)?.methods.has(upper) === true
    ) {
      return owner;
    }
    if (
      this.ast?.functions.some((f) => f.name.toUpperCase() === upper) === true
    ) {
      return `F:${upper}`;
    }
    const type = typeOf(upper);
    return type !== undefined && this.isFBType(type)
      ? this.lockCalleeOfType(type)
      : undefined;
  }

  /** The callable (see lockCallee) a call through variable `name` runs. */
  private lockCalleeOfVariable(
    name: string,
    typeOf: (upper: string) => string | undefined,
    owner: string | undefined,
  ): string | undefined {
    const upper = name.toUpperCase();
    if (upper === "THIS" || upper === "SUPER") return owner ?? "*";
    const type = typeOf(upper);
    if (type !== undefined) return this.lockCalleeOfType(type);
    return this.ast?.programs.some((p) => p.name.toUpperCase() === upper) ===
      true
      ? `P:${upper}`
      : "*";
  }

  /** The callable (see lockCallee) a call on an instance of `typeName` runs. */
  private lockCalleeOfType(typeName: string): string | undefined {
    const upper = typeName.toUpperCase();
    if (this.isInterfaceType(upper)) return "*";
    if ((blockNamed(this.ast, upper) !== undefined) === true) {
      return `B:${upper}`;
    }
    if (
      this.ast?.programs.some((p) => p.name.toUpperCase() === upper) === true
    ) {
      return `P:${upper}`;
    }
    return this.isFBType(upper) ? undefined : "*";
  }

  /**
   * The shared globals calling `root` (see lockCallee) may reach, through
   * every callable it calls in turn (a cycle is walked once), by upper-cased
   * name: "~NAME" for a scalar one, whose lock is never held while another is
   * taken, and "*" for an unknown one (an unresolved callee, or a local
   * reference when the unit binds references into CONFIGURATION globals).
   */
  private calleeGlobals(root: string): Set<string> {
    const globals = new Set<string>();
    const seen = new Set<string>();
    const pending = [root];
    while (pending.length > 0) {
      const key = pending.pop()!;
      if (seen.has(key)) continue;
      seen.add(key);
      const direct = this.directCalleeGlobals(key);
      for (const g of direct.globals) globals.add(g);
      for (const c of direct.callees) pending.push(c);
    }
    return globals;
  }

  /**
   * A unit callable's declarations, bodies (each with its own blocks) and
   * METHOD and ACTION names, from its key (see lockCallee).
   */
  private lockPou(key: string):
    | {
        varBlocks: VarBlock[];
        bodies: Array<{ blocks: VarBlock[]; body: Statement[] }>;
        methods: Set<string>;
        related: string[];
      }
    | undefined {
    const ast = this.ast;
    if (ast === undefined) return undefined;
    const upper = key.slice(2);
    const named = (n: string): boolean => n.toUpperCase() === upper;
    if (key.startsWith("F:")) {
      const f = ast.functions.find((x) => named(x.name));
      return f === undefined
        ? undefined
        : {
            varBlocks: f.varBlocks,
            bodies: [{ blocks: [], body: f.body }],
            methods: new Set(),
            related: [],
          };
    }
    const pou = key.startsWith("B:")
      ? ast.functionBlocks.find((x) => named(x.name))
      : key.startsWith("P:")
        ? ast.programs.find((x) => named(x.name))
        : undefined;
    if (pou === undefined) return undefined;
    const actions = [
      ...pou.actions,
      ...ast.actions.filter((a) => a.owner !== undefined && named(a.owner)),
    ];
    const bodies = [
      { blocks: [] as VarBlock[], body: pou.body },
      ...pou.methods.map((m) => ({ blocks: m.varBlocks, body: m.body })),
      ...actions.map((a) => ({ blocks: [] as VarBlock[], body: a.body })),
    ];
    const related: string[] = [];
    if (pou.kind === "FunctionBlockDeclaration") {
      for (const p of pou.properties) {
        bodies.push(
          { blocks: p.getterVarBlocks ?? [], body: p.getter ?? [] },
          { blocks: p.setterVarBlocks ?? [], body: p.setter ?? [] },
        );
      }
      // An inherited METHOD, or an override reached through a VAR_IN_OUT or pointer
      const base =
        pou.extends === undefined
          ? undefined
          : this.lockCalleeOfType(pou.extends);
      if (base !== undefined) related.push(base);
      for (const d of ast.functionBlocks) {
        if (d.extends !== undefined && named(d.extends)) {
          related.push(`B:${d.name.toUpperCase()}`);
        }
      }
    }
    return {
      varBlocks: pou.varBlocks,
      bodies,
      methods: new Set([
        ...pou.methods.map((m) => m.name.toUpperCase()),
        ...actions.map((a) => a.name.toUpperCase()),
      ]),
      related,
    };
  }

  /** The shared globals a callable's own declarations name and the callables its bodies call (see calleeGlobals). */
  private directCalleeGlobals(key: string): {
    globals: Set<string>;
    callees: Set<string>;
  } {
    const cached = this.calleeGlobalsCache.get(key);
    if (cached !== undefined) return cached;
    const pou = key === "*" ? undefined : this.lockPou(key);
    const result = {
      globals: new Set<string>(pou === undefined ? ["*"] : []),
      callees: new Set<string>(pou?.related ?? []),
    };
    this.calleeGlobalsCache.set(key, result);
    if (pou === undefined) return result;
    const fileScope = this.fileScopeGlobalNames();
    const owner = key.startsWith("F:") ? undefined : key;
    const scopeKey = key.startsWith("F:")
      ? functionReferenceScope(key.slice(2))
      : key.startsWith("B:")
        ? fbReferenceScope(key.slice(2))
        : key.startsWith("P:")
          ? programReferenceScope(key.slice(2))
          : GLOBAL_REFERENCE_SCOPE;
    const scopeShared = this.scopeMayHaveSharedReferences(scopeKey);
    for (const { blocks, body } of pou.bodies) {
      const types = new Map<string, string>();
      for (const block of [...pou.varBlocks, ...blocks]) {
        for (const decl of block.declarations) {
          const lockedRef =
            decl.type.referenceKind === "reference_to" &&
            !this.isFBType(decl.type.name) &&
            !this.isInterfaceType(decl.type.name);
          for (const name of decl.names) {
            const upper = name.toUpperCase();
            types.set(upper, decl.type.name);
            // `ls.r`, `gs.ri.a`: a reference member reached under its target's lock
            const holdsRef = !lockedRef && this.holdsLockedReference(decl.type);
            if (block.blockType === "VAR_EXTERNAL") {
              if (fileScope.has(upper)) continue;
              result.globals.add(
                lockedRef || !isElementaryType(decl.type.name)
                  ? upper
                  : `~${upper}`,
              );
              if (holdsRef && scopeShared) result.globals.add("*");
            } else if (
              (lockedRef && this.referencePathMayBindShared(upper, scopeKey)) ||
              (holdsRef && scopeShared)
            ) {
              result.globals.add("*");
            }
          }
        }
      }
      for (const stmt of body) {
        walkAST(stmt, (node) => {
          const e = node as Expression;
          if (
            e.kind !== "FunctionCallExpression" &&
            e.kind !== "MethodCallExpression"
          ) {
            return;
          }
          const callee = this.lockCallee(e, (u) => types.get(u), owner);
          if (callee !== undefined) result.callees.add(callee);
        });
      }
    }
    return result;
  }

  /**
   * Whether a variable of `type` holds a `REFERENCE TO` member or element, at
   * any depth of its STRUCTs, FUNCTION_BLOCKs (bases included) and ARRAYs,
   * that an access reaches under its target's lock (sharedMemberReference).
   */
  private holdsLockedReference(
    type: TypeShape,
    seen: Set<string> = new Set(),
  ): boolean {
    const kind = type.referenceKind ?? "none";
    if (kind !== "none") {
      return (
        kind === "reference_to" &&
        (type.referenceChain?.length ?? 1) === 1 &&
        !this.isFBType(type.name) &&
        !this.isInterfaceType(type.name)
      );
    }
    if (
      type.arrayDimensions !== undefined &&
      type.elementTypeName !== undefined
    ) {
      const chain = type.elementReferenceChain ?? [];
      return this.holdsLockedReference(
        {
          name: type.elementTypeName,
          referenceKind: chain[0] ?? "none",
          ...(chain.length > 1 ? { referenceChain: chain } : {}),
        },
        seen,
      );
    }
    const upper = type.name.toUpperCase();
    const ast = this.ast;
    if (ast === undefined || seen.has(upper)) return false;
    seen.add(upper);
    const element = this.accessLookup.arrayElement(upper);
    if (element !== undefined) return this.holdsLockedReference(element, seen);
    for (const td of ast.types) {
      if (td.name.toUpperCase() !== upper) continue;
      if (td.definition.kind === "StructDefinition") {
        return td.definition.fields.some((f) =>
          this.holdsLockedReference(f.type, seen),
        );
      }
      if (td.definition.kind === "TypeReference") {
        return this.holdsLockedReference(td.definition, seen);
      }
      return false;
    }
    const fb = blockNamed(ast, upper);
    if (fb !== undefined) {
      return (
        fb.varBlocks.some(
          (b) =>
            b.blockType !== "VAR_EXTERNAL" &&
            b.declarations.some((d) => this.holdsLockedReference(d.type, seen)),
        ) ||
        (fb.extends !== undefined &&
          this.holdsLockedReference(
            { name: fb.extends, referenceKind: "none" },
            seen,
          ))
      );
    }
    // A library block: the member shapes its manifest records, and its bases
    for (const [key, shape] of this.libraryFBFieldTypeRefs) {
      if (!key.startsWith(`${upper}.`)) continue;
      const name = this.libraryFBFieldTypes.get(key);
      if (
        name !== undefined &&
        this.holdsLockedReference({ ...shape, name }, seen)
      ) {
        return true;
      }
    }
    const base = this.libraryFBExtends.get(upper);
    return (
      base !== undefined &&
      this.holdsLockedReference({ name: base, referenceKind: "none" }, seen)
    );
  }

  /** Set while a statement whose shared reads were hoisted is generated. */
  private hoistingSharedReads = false;

  /** Shared references whose binding the current statement read into a temporary, by upper-cased name. */
  private sharedReferenceBindings = new Map<string, string>();

  /** Member references whose binding the current statement read into a temporary, by memberReferenceKey. */
  private memberReferenceBindings = new Map<string, string>();

  /** A REFERENCE TO itself, from its checked target: what binds another reference to the same object. */
  private refWrapper(generated: string): string {
    const m =
      /^strucpp::iec_ref(?:_read)?\((.*), "[^"]*", strucpp::iec_site\{"[^"]*", \d+\}\)$/.exec(
        generated,
      );
    return m === null ? generated : m[1]!;
  }

  /**
   * What a binding refers to: a shared reference's member read under its
   * lock (`iec_ref_lock(r, …, return (*__glk).a)`) as the member itself
   * (`iec_ref(r, …).a`), not a copy, and its value (`iec_ref_read(r, …)`)
   * as its target (`iec_ref(r, …)`); else unchanged.
   */
  private unlockedAccess(generated: string): string {
    // `ADR(lr)`, `ADR(ls.r)`: the target itself, not the value read under its lock
    const read =
      /^strucpp::iec_ref_read\((.*, "[^"]*", strucpp::iec_site\{"[^"]*", \d+\})\)$/s.exec(
        generated,
      );
    if (read !== null) return `strucpp::iec_ref(${read[1]!})`;
    const parts = this.lockedReadParts(generated);
    if (parts === undefined) return generated;
    return parts.tail.replace(
      "(*__glk)",
      () => `strucpp::iec_ref(${parts.args})`,
    );
  }

  /**
   * A shared reference's target part read under its lock
   * (`iec_ref_lock(args, …{ return tail; })`) split into `args` and `tail`:
   * as memberReferenceRead recorded it, whose binding may itself hold such a
   * read (`gs.ri.r2`), else parsed.
   */
  private lockedReadParts(
    generated: string,
  ): { args: string; tail: string } | undefined {
    const recorded = this.memberReadParts.get(generated);
    if (recorded !== undefined) return recorded;
    const m =
      /^strucpp::iec_ref_lock\((.*?, "[^"]*", strucpp::iec_site\{"[^"]*", \d+\}), \[&\]\(auto\* __glk\)\{ return (.*); \}\)$/s.exec(
        generated,
      );
    return m === null ? undefined : { args: m[1]!, tail: m[2]! };
  }

  /** memberReferenceRead's reads by their generated code (see lockedReadParts). */
  private memberReadParts = new Map<string, { args: string; tail: string }>();

  /**
   * A part of a shared reference's target read under its lock
   * (`iec_ref_lock(r, …, return (*__glk).a)`, see memberReferenceRead) as a
   * REFERENCE TO bound to it that keeps that lock (`iec_ref_member`); else
   * undefined.
   */
  private lockedMemberBinding(generated: string): string | undefined {
    const parts = this.lockedReadParts(generated);
    if (parts === undefined || parts.tail === "(*__glk)") return undefined;
    return `strucpp::iec_ref_member(${parts.args}, [&](auto* __glk) -> decltype(auto) { return (${parts.tail}); })`;
  }

  /** Set while a REF= target is generated: it names the reference itself. */
  private keepReferenceWrapper = false;

  /**
   * `s.r`, `a[i]`, `f.r`, `rs.r`, `p^.r`: an access that ends in a REFERENCE TO
   * member or element, from a variable of the scope or a global.
   */
  private accessEndsInReference(expr: VariableExpression): boolean {
    const hasAccess =
      expr.fieldAccess.length > 0 ||
      expr.subscripts.length > 0 ||
      (expr.accessChain?.length ?? 0) > 0;
    if (!hasAccess) return false;
    const upper = expr.name.toUpperCase();
    let root =
      this.currentScopeVarTypeRefs.get(upper) ??
      this.globalDeclType(upper) ??
      this.libraryGlobalTypes.get(upper) ??
      this.namespaceGlobalTypeRef(upper);
    if (root === undefined) {
      const owner =
        upper === "THIS"
          ? this.currentFBName
          : upper === "SUPER"
            ? this.currentFBExtends
            : undefined;
      if (owner === undefined) return false;
      root = { name: owner, referenceKind: "none" };
    }
    const type = resolveAccessType(root, expr, this.storeLookup);
    if (type === undefined) return false;
    if (type.referenceKind === "reference_to") return true;
    return (
      (type.referenceKind ?? "none") === "none" &&
      this.isReferenceToAliasName(type.name)
    );
  }

  /** The declared type of a top-level or CONFIGURATION global of this name. */
  private globalDeclType(upper: string): TypeReference | undefined {
    // A partial unit (a test runner's) may have neither list
    for (const block of [
      ...(this.ast?.globalVarBlocks ?? []),
      ...(this.ast?.configurations ?? []).flatMap((c) => c.varBlocks),
    ]) {
      for (const decl of block.declarations) {
        if (decl.names.some((n) => n.toUpperCase() === upper)) return decl.type;
      }
    }
    return undefined;
  }

  /**
   * `r`, a file-level or library REFERENCE TO global reached directly in a
   * body, not an initial value (no variable, member or VAR_EXTERNAL of the
   * scope names it), with no access.
   */
  private isPlainGlobalReference(expr: VariableExpression): boolean {
    const upper = expr.name.toUpperCase();
    return (
      !this.atNamespaceScope &&
      this.initializerDepth === 0 &&
      !this.isCurrentFunctionResult(upper) &&
      !expr.isDereference &&
      expr.fieldAccess.length === 0 &&
      expr.subscripts.length === 0 &&
      (expr.accessChain?.length ?? 0) === 0 &&
      !this.baseMayHide(upper) &&
      (this.namespaceGlobalTypeRef(upper)?.referenceKind === "reference_to" ||
        this.isReferenceToAliasName(this.namespaceGlobalTypeRef(upper)?.name))
    );
  }

  /** `rr`, a REFERENCE TO variable of the scope, with no access. */
  private isPlainReference(expr: VariableExpression): boolean {
    const upper = expr.name.toUpperCase();
    return (
      (this.scopeRefKind(upper) === "reference_to" ||
        this.isReferenceToAliasName(
          this.currentScopeVarTypeRefs.get(upper)?.name,
        )) &&
      !this.isCurrentFunctionResult(upper) &&
      !expr.isDereference &&
      expr.fieldAccess.length === 0 &&
      expr.subscripts.length === 0 &&
      (expr.accessChain?.length ?? 0) === 0
    );
  }

  /** `rf`, with no access, a REFERENCE TO member a base declares and the scope does not hide. */
  private isPlainInheritedReference(expr: VariableExpression): boolean {
    const upper = expr.name.toUpperCase();
    return (
      !this.currentScopeVarTypes.has(upper) &&
      this.inheritedReferenceKind(upper) === "reference_to" &&
      !expr.isDereference &&
      expr.fieldAccess.length === 0 &&
      expr.subscripts.length === 0 &&
      (expr.accessChain?.length ?? 0) === 0
    );
  }

  /** `rr`, a REFERENCE TO STRING / WSTRING variable of the scope, with no access. */
  private isPlainStringReference(expr: VariableExpression): boolean {
    const upper = expr.name.toUpperCase();
    if (
      this.scopeRefKind(upper) !== "reference_to" ||
      this.isCurrentFunctionResult(upper) ||
      expr.isDereference ||
      expr.fieldAccess.length > 0 ||
      expr.subscripts.length > 0 ||
      (expr.accessChain?.length ?? 0) > 0
    ) {
      return false;
    }
    const type = this.currentScopeVarTypeRefs.get(upper);
    if (type === undefined || (type.referenceChain?.length ?? 1) !== 1) {
      return false;
    }
    const base = type.name.toUpperCase();
    return base === "STRING" || base === "WSTRING";
  }

  /**
   * `r.member` / `r[i]` on a REFERENCE TO variable of the scope: the access
   * applies to the bound object (`r.target()`), not to the reference.
   */
  private reachesThroughReference(expr: VariableExpression): boolean {
    const upper = expr.name.toUpperCase();
    const kind = this.currentScopeVarTypes.has(upper)
      ? this.scopeRefKind(upper)
      : this.inheritedReferenceKind(upper);
    if (
      (kind !== "reference_to" && !this.isGlobalReferenceRoot(upper)) ||
      this.isCurrentFunctionResult(upper) ||
      expr.isDereference
    ) {
      return false;
    }
    const first = expr.accessChain?.[0];
    if (first !== undefined) {
      return (
        first.kind === "subscript" ||
        (first.kind === "field" &&
          !/^\d+$/.test(first.name) &&
          !(expr.namedBitIndex === true && expr.accessChain!.length === 1))
      );
    }
    if (expr.subscripts.length > 0) return true;
    const field = expr.fieldAccess[0];
    return (
      field !== undefined &&
      !/^\d+$/.test(field) &&
      !(expr.namedBitIndex === true && expr.fieldAccess.length === 1)
    );
  }

  /**
   * The reference kind of `upper` as the current scope reads it: its own
   * declaration, or else the member a base of the current FB declares.
   */
  private scopeRefKind(upper: string): string | undefined {
    const key = upper.toUpperCase();
    const own = this.currentScopeVarRefKinds.get(key);
    if (own !== undefined) return own;
    if (this.currentScopeVarTypes.has(key)) {
      const typeName =
        this.currentScopeVarTypeRefs.get(key)?.name ??
        this.globalDeclType(key)?.name;
      return this.isReferenceToAliasName(typeName) ? "reference_to" : undefined;
    }
    return this.inheritedReferenceKind(key);
  }

  /**
   * The reference kind of member `upper` a base of the current FB declares
   * (`rf : REFERENCE TO LocFB` in `Mid`, read in `D EXTENDS Mid`): an in-unit
   * base's declaration, or a library base's recorded field shape.
   */
  private inheritedReferenceKind(upper: string): ReferenceKind | undefined {
    if (this.currentFBName === undefined) return undefined;
    const own = this.currentFBName.toUpperCase();
    return this.memberReferenceKind(
      blockNamed(this.ast, own)?.extends?.toUpperCase(),
      upper,
    );
  }

  /**
   * The reference kind of member `upper` as FB `owner` or a base of it
   * declares it: an in-unit declaration, or a library block's recorded field
   * shape. Undefined when no block of the chain declares it.
   */
  private memberReferenceKind(
    owner: string | undefined,
    upper: string,
  ): ReferenceKind | undefined {
    let current = this.resolvedTypeName(owner)?.toUpperCase();
    const seen = new Set<string>();
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const owner: string = current;
      if (seen.has(owner)) return undefined;
      seen.add(owner);
      const fields = this.structFieldsOf(owner);
      if (fields !== undefined) {
        const decl = fields.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (decl === undefined) return undefined;
        return decl.type.referenceKind === "reference_to" ||
          this.isReferenceToAliasName(decl.type.name)
          ? "reference_to"
          : decl.type.referenceKind;
      }
      const fb = blockNamed(this.ast, owner);
      if (!fb) {
        const shape = this.libraryFBFieldTypeRefs.get(`${owner}.${upper}`);
        if (shape !== undefined) return shape.referenceKind;
        if (this.libraryFBFieldTypes.has(`${owner}.${upper}`)) return undefined;
        const base = this.libraryFBExtends.get(owner);
        current = this.resolvedTypeName(base)?.toUpperCase();
        continue;
      }
      for (const block of fb.varBlocks) {
        const decl = block.declarations.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (decl !== undefined) {
          return decl.type.referenceKind === "reference_to" ||
            this.isReferenceToAliasName(decl.type.name)
            ? "reference_to"
            : decl.type.referenceKind;
        }
      }
      current = this.resolvedTypeName(fb.extends)?.toUpperCase();
    }
    return undefined;
  }

  /** `upper` names a file-level or library REFERENCE TO global, in a body, that nothing in scope hides. */
  private isGlobalReferenceRoot(upper: string): boolean {
    return (
      !this.atNamespaceScope &&
      this.initializerDepth === 0 &&
      !this.baseMayHide(upper) &&
      (this.namespaceGlobalTypeRef(upper)?.referenceKind === "reference_to" ||
        this.isReferenceToAliasName(this.namespaceGlobalTypeRef(upper)?.name))
    );
  }

  /**
   * A base of the current FB declares a member `upper`: a base of this unit,
   * or a library base whose archive lists it. A library base whose archive
   * does not list every member, or no archive at all, may declare it.
   */
  private baseMayHide(upper: string): boolean {
    if (this.currentFBExtends === undefined) return false;
    if (this.inheritedMemberTypeName(upper) !== undefined) return true;
    const seen = new Set<string>();
    let current: string | undefined = this.currentFBExtends.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const base: string = current;
      const own = blockNamed(this.ast, base);
      if (own !== undefined) {
        current = own.extends?.toUpperCase();
        continue;
      }
      const members = this.libraryFBMembers.get(base);
      if (members === undefined || members.has(upper)) return true;
      current = this.libraryFBExtends.get(base);
    }
    return false;
  }

  /**
   * A bare name inside a function block naming a PROPERTY of it or of a base
   * (`P`, no variable of that name in scope) as `THIS.P`, also with fields,
   * subscripts, bits or a dereference after it; else undefined.
   */
  private selfPropertyAccess(
    expr: VariableExpression,
  ): VariableExpression | undefined {
    const upper = expr.name.toUpperCase();
    if (
      this.currentFBName === undefined ||
      this.currentScopeVarTypes.has(upper) ||
      this.isCurrentFunctionResult(upper) ||
      this.currentSetterProperty === upper ||
      this.resolvePropertyName(this.currentFBName, expr.name) === undefined
    ) {
      return undefined;
    }
    const propName = expr.name;
    const steps = expr.accessChain ?? [
      ...(expr.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: expr.subscripts }]
        : []),
      ...expr.fieldAccess.map((name) => ({ kind: "field" as const, name })),
      ...(expr.isDereference ? [{ kind: "dereference" as const }] : []),
    ];
    return {
      ...expr,
      name: "THIS",
      subscripts: [],
      isDereference: false,
      fieldAccess: [propName, ...expr.fieldAccess],
      accessChain: [{ kind: "field", name: propName }, ...steps],
    };
  }

  /** `nameUpper` names the result variable of the function being generated. */
  private isCurrentFunctionResult(nameUpper: string): boolean {
    return this.currentFunctionName?.toUpperCase() === nameUpper;
  }

  /**
   * `io.M()` with `io` a by-reference VAR_IN_OUT member of the block (own or
   * inherited): the member is an `IEC_INOUT` handle, so the call goes to the
   * caller's instance it is bound to (`(*IO).M()`).
   */
  private isBlockInOutInstance(name: string): boolean {
    const upper = name.toUpperCase();
    return (
      this.scopeInOutRefs.has(upper) && !this.isCurrentFunctionResult(upper)
    );
  }

  /**
   * Render an expression's access chain (subscripts / field access / bit access /
   * dereference) onto a given base string. Factored out of
   * generateVariableExpression so the same access logic can be rendered onto a
   * different base — e.g. `(*p)` inside a composite shared-global `with_lock`
   * lambda.
   */
  private renderAccessTail(
    base: string,
    expr: VariableExpression,
    nameUpper: string,
    baseType?: string,
  ): string {
    let result = base;

    // Use ordered access chain when available (preserves interleaving)
    if (expr.accessChain && expr.accessChain.length > 0) {
      return this.generateAccessChain(
        result,
        expr.accessChain,
        nameUpper,
        baseType,
        expr.namedBitIndex === true,
        expr,
      );
    }

    // Legacy path: flat subscripts/fieldAccess/dereference (no interleaving)
    // Subscripts (array access). Use the bounds-checked .at() accessor (1D and
    // 2D+) so an out-of-range index raises a clean fault — throw on exception
    // targets (caught by the runtime, stops the faulting task), or
    // iec_runtime_fault(ArrayBounds) on -fno-exceptions MCU targets — instead of
    // the unchecked operator[]/operator() that silently corrupts memory.
    // The access names its site, so a fault reports the POU, line and indices.
    if (expr.subscripts.length > 1) {
      const args = expr.subscripts.map((sub) => this.generateExpression(sub));
      result = `strucpp::iec_at(${result}, ${this.faultSite(expr)}, ${args.join(", ")})`;
    } else {
      for (const sub of expr.subscripts) {
        result = `strucpp::iec_at(${result}, ${this.faultSite(expr)}, ${this.generateExpression(sub)})`;
      }
    }

    // Field access (struct members) — detect property reads and bit access on last field
    if (expr.fieldAccess.length > 0) {
      const initialType = baseType ?? this.rootVariableType(nameUpper);
      let currentType = this.resolvedTypeName(initialType) ?? initialType;
      let bitOwner = currentType ?? this.bitRootType(nameUpper);
      for (let i = 0; i < expr.fieldAccess.length; i++) {
        const field = expr.fieldAccess[i]!;
        const isLast = i === expr.fieldAccess.length - 1;
        // Bit access: numeric field like .0, .15, .31 → a bool, so NOT() negates it
        const bit = this.bitIndexCode(field, isLast && expr.namedBitIndex);
        if (bit !== undefined) {
          result = `static_cast<bool>((static_cast<uint64_t>(${result}) >> ${bit}) & 1)`;
          continue;
        }
        // A property read, also when a bit of its value is read (`fb.P.4`)
        const bitNext =
          i === expr.fieldAccess.length - 2 &&
          this.bitIndexCode(expr.fieldAccess[i + 1]!, expr.namedBitIndex) !==
            undefined;
        // A property read, also one whose value is accessed further (`fb.P.x`)
        const propName = this.resolvePropertyName(currentType, field);
        if (propName) {
          const owner = currentType;
          result = this.propertyRead(result, owner, propName);
          // A member of what a REFERENCE TO property refers to
          if (
            !isLast &&
            !bitNext &&
            this.isReferenceProperty(owner, propName)
          ) {
            result = this.refTarget(result, propName, expr);
          }
          if (!isLast && !bitNext) {
            currentType =
              owner !== undefined
                ? this.propertyTypeName(owner, propName)
                : undefined;
            bitOwner = currentType;
          }
          continue;
        }
        // Check if this field needs mangling (name == type or interface method in parent)
        const fieldType = this.resolveMemberType(currentType, field);
        const fieldCppName =
          this.bitMemberPath(bitOwner, field) ??
          this.hiddenMemberQualifier(currentType, field) +
            (this.needsFieldMangling(field, fieldType, currentType)
              ? `${field}_`
              : field);
        bitOwner = this.bitFieldType(bitOwner, field);
        result += `.${fieldCppName}`;
        if (this.isRefInOutMember(currentType, field)) {
          result = `(*${result})`;
        }
        if (!isLast) {
          currentType = fieldType;
        }
      }
    }

    // Dereference (^ operator): a NULL pointer is a fault naming the site
    if (expr.isDereference) {
      result = `(*strucpp::iec_deref(${result}, ${this.faultSite(expr)}))`;
    }

    return result;
  }

  /**
   * The C++ bit index a field selects: a numeric field as written, a named
   * constant (`w.C_BIT`, `named`) as its value; undefined for a member.
   */
  private bitIndexCode(
    field: string,
    named: boolean | undefined,
  ): string | undefined {
    if (/^\d+$/.test(field)) return field;
    if (named !== true) return undefined;
    const index = this.generateExpression({
      kind: "VariableExpression",
      sourceSpan: {
        file: "",
        startLine: 0,
        startCol: 0,
        endLine: 0,
        endCol: 0,
      },
      name: field,
      subscripts: [],
      fieldAccess: [],
      isDereference: false,
    });
    return `static_cast<uint64_t>(${index})`;
  }

  /** The bit index the last field of `expr` selects, if it is a bit access. */
  private lastFieldBitIndex(expr: VariableExpression): string | undefined {
    const last = expr.fieldAccess[expr.fieldAccess.length - 1];
    return last === undefined
      ? undefined
      : this.bitIndexCode(last, expr.namedBitIndex);
  }

  /**
   * Generate C++ code from an ordered access chain.
   * Handles correct interleaving of field accesses, subscripts, and dereferences.
   *
   * Key rules:
   * - field after subscript: use -> (because Array operator[] returns IECVar<T>&)
   * - field after field: use .
   * - field after dereference: use .
   * - subscript of 1 index: use [idx]
   * - subscript of 2+ indices: use (idx1, idx2) (multidim Array)
   * - dereference: wrap in (*...)
   */
  private generateAccessChain(
    base: string,
    chain: AccessStep[],
    baseNameUpper: string,
    baseType?: string,
    namedBit = false,
    site?: { sourceSpan: SourceSpan },
  ): string {
    let result = base;
    const initialType = baseType ?? this.rootVariableType(baseNameUpper);
    let currentType = this.resolvedTypeName(initialType) ?? initialType;
    let bitOwner = currentType ?? this.bitRootType(baseNameUpper);
    // The written path, for a fault naming a REFERENCE TO member
    let path = baseNameUpper;
    let pendingReference = false;

    for (let i = 0; i < chain.length; i++) {
      const step = chain[i]!;
      const isLast = i === chain.length - 1;
      if (
        pendingReference &&
        step.kind !== "dereference" &&
        site !== undefined
      ) {
        result = this.refTarget(result, path, site);
        pendingReference = false;
      }

      switch (step.kind) {
        case "field": {
          path = path === "" ? step.name : `${path}.${step.name}`;
          // Bit access: numeric field like .0, .15, .31, read as a bool
          const bit = this.bitIndexCode(step.name, isLast && namedBit);
          if (bit !== undefined) {
            result = `static_cast<bool>((static_cast<uint64_t>(${result}) >> ${bit}) & 1)`;
            continue;
          }
          // Property access on the last step, before a bit read of its value
          // (`fb.P.4`), a member of it (`fb.P.x`) or `^` on the pointer it returns (`h.P^`)
          const next = chain[i + 1];
          const bitNext =
            i === chain.length - 2 &&
            next?.kind === "field" &&
            this.bitIndexCode(next.name, namedBit) !== undefined;
          if (
            isLast ||
            bitNext ||
            next?.kind === "dereference" ||
            next?.kind === "field" ||
            next?.kind === "subscript"
          ) {
            const propName = this.resolvePropertyName(currentType, step.name);
            if (propName) {
              if (isLast) {
                return this.propertyRead(result, currentType, propName);
              }
              const owner = currentType;
              result = this.propertyRead(result, owner, propName);
              if (
                (next?.kind === "field" || next?.kind === "subscript") &&
                !bitNext &&
                this.isReferenceProperty(owner, propName)
              ) {
                result = this.refTarget(
                  result,
                  path,
                  site ?? {
                    sourceSpan: {
                      file: "",
                      startLine: 0,
                      startCol: 0,
                      endLine: 0,
                      endCol: 0,
                    },
                  },
                );
              }
              currentType =
                owner !== undefined
                  ? this.propertyTypeName(owner, propName)
                  : undefined;
              bitOwner = currentType;
              continue;
            }
          }
          const fieldType = this.resolveMemberType(currentType, step.name);
          const fieldCppName =
            this.bitMemberPath(bitOwner, step.name) ??
            this.hiddenMemberQualifier(currentType, step.name) +
              (this.needsFieldMangling(step.name, fieldType, currentType)
                ? `${step.name}_`
                : step.name);
          bitOwner = this.bitFieldType(bitOwner, step.name);
          // Array elements store T directly — always use . for field access
          result += `.${fieldCppName}`;
          if (this.isRefInOutMember(currentType, step.name)) {
            result = `(*${result})`;
          } else if (
            !isLast &&
            site !== undefined &&
            chain[i + 1]?.kind !== "dereference" &&
            this.isReferenceMember(currentType, step.name)
          ) {
            // A REFERENCE TO member accessed further (`fb.r.x`): its target
            result = this.refTarget(result, path, site);
          }
          currentType = fieldType;
          break;
        }
        case "subscript": {
          // Bounds-checked .at() (not operator[]/operator()): an out-of-range
          // IEC array index raises a clean fault — `throw` on exception targets
          // (the runtime v4 dispatcher catches it and stops just the faulting
          // task) and iec_runtime_fault(IecFault::ArrayBounds) on -fno-exceptions
          // MCU targets. operator[] stays unchecked+constexpr for the debug-table
          // generator's &arr[i] address-of expressions; POU bodies use .at().
          const indexAt = step.indices[0] ?? site;
          const siteCode =
            indexAt !== undefined
              ? this.faultSite(indexAt)
              : 'strucpp::iec_site{"?", 0}';
          if (step.indices.length > 0) {
            const args = step.indices.map((idx) =>
              this.generateExpression(idx),
            );
            if (step.stringElement === true) {
              // A raw IECString alias or pointer target is wrapped as the
              // IECStringVar whose at() is 1-based and yields a lvalue.
              const base =
                step.rawStringBase === true
                  ? `strucpp::iec_var_at(${result})`
                  : result;
              result = `strucpp::iec_at(${base}, ${siteCode}, ${args.join(", ")})`;
            } else {
              result = `strucpp::iec_at(${result}, ${siteCode}, ${args.join(", ")})`;
              if (step.pointerWrapped === true) {
                result = `strucpp::iec_var_at(${result})`;
              }
            }
          }
          if (step.pointerElement === true) {
            // The pointer subscript's target type, for a field, subscript or bit
            // of it; the raw target is wrapped as its ST variable where needed
            if (step.pointerTarget !== undefined) {
              currentType = step.pointerTarget;
              bitOwner = currentType;
            }
          } else if (step.stringElement !== true) {
            // The element's type, for a property of it (`arr[i].P`)
            if (currentType !== undefined && this.ast) {
              const element =
                resolveArrayElementTypeUtil(currentType, this.ast) ??
                this.libraryArrayElement(currentType)?.name;
              if (element !== undefined) currentType = element;
            }
          }
          pendingReference =
            site !== undefined &&
            this.accessEndsInReference({
              kind: "VariableExpression",
              sourceSpan: site.sourceSpan,
              name: baseNameUpper,
              subscripts: [],
              fieldAccess: [],
              isDereference: false,
              accessChain: chain.slice(0, i + 1),
            });
          break;
        }
        case "dereference": {
          // A NULL pointer is a fault naming the site
          result =
            site !== undefined
              ? `(*strucpp::iec_deref(${result}, ${this.faultSite(site)}))`
              : `(*${result})`;
          currentType = this.derefAliasTypeName(currentType) ?? currentType;
          bitOwner = currentType;
          break;
        }
      }
    }

    return result;
  }

  /**
   * Operator mapping from ST to C++.
   */
  private static readonly BINARY_OP_MAP: Record<string, string> = {
    "+": "+",
    "-": "-",
    "*": "*",
    "/": "/",
    MOD: "%",
    AND: "&",
    AND_THEN: "&&",
    OR: "|",
    OR_ELSE: "||",
    XOR: "^",
    "=": "==",
    "<>": "!=",
    "<": "<",
    ">": ">",
    "<=": "<=",
    ">=": ">=",
  };

  /** A type name through the unit's aliases, upper case. */
  private stringAliasBase(name: string): string {
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = upper;
      const def = typeNamed(this.ast, current)?.definition;
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        return upper;
      }
      upper = def.name.toUpperCase();
    }
    return upper;
  }

  /** {@link stringAliasBase}, stopping at a POINTER TO or REFERENCE TO alias (no text). */
  private comparedAliasBase(name: string): string {
    let upper = name.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const current = upper;
      const def = typeNamed(this.ast, current)?.definition;
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        def.referenceKind !== "none"
      ) {
        return upper;
      }
      upper = def.name.toUpperCase();
    }
    return upper;
  }

  /**
   * Generate C++ for a binary expression.
   */
  private generateBinaryExpression(expr: BinaryExpression): string {
    // An address chain renders whole from its top; inner +/- nodes are unused
    if (
      (expr.operator === "+" || expr.operator === "-") &&
      (this.holdsAdrTerm(expr) || this.addressTermCount(expr) >= 2)
    ) {
      let sequenced = false;
      for (
        let e: Expression = expr;
        e.kind === "BinaryExpression";
        e = e.left
      ) {
        if (this.sequencedBinaries.has(e)) {
          sequenced = true;
          break;
        }
      }
      if (!sequenced) {
        const bytes = this.adrArithmetic(expr);
        if (bytes !== undefined) return bytes;
      }
    }
    const nodes: BinaryExpression[] = [];
    let leftOperand: Expression = expr;
    while (leftOperand.kind === "BinaryExpression") {
      nodes.push(leftOperand);
      leftOperand = leftOperand.left;
    }
    let left = this.generateExpression(leftOperand);
    const saved = this.binaryCodegenCache;
    const cache = new Map<Expression, string>();
    this.binaryCodegenCache = cache;
    try {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const node = nodes[i]!;
        const snapshot = this.argumentSnapshots.get(node);
        if (snapshot !== undefined) {
          left = snapshot;
          cache.set(node, left);
          continue;
        }
        const folded = this.pastDintConstant(node);
        if (folded !== undefined) {
          left =
            i === 0 ? folded : this.applyExpressionPostprocessing(node, folded);
          cache.set(node, left);
          continue;
        }
        const right = this.generateExpression(node.right);
        const code = this.generateBinaryNode(node, left, right);
        // The chain top is wrapped by generateExpression once it returns
        left = i === 0 ? code : this.applyExpressionPostprocessing(node, code);
        cache.set(node, left);
      }
      return left;
    } finally {
      this.binaryCodegenCache = saved;
    }
  }

  /** Left-spine results already emitted while folding a long binary chain. */
  private binaryCodegenCache: Map<Expression, string> | undefined;

  /** Folded untyped integer constants of this emission. */
  private untypedConstantCache: import("../literal-utils.js").UntypedIntegerCache =
    { plain: new WeakMap(), excluded: new WeakMap() };

  /** The folded C++ of an untyped integer constant past DINT, if `expr` is one. */
  private pastDintConstant(expr: Expression): string | undefined {
    const type = this.baseTypeName(expr);
    if (
      type === undefined ||
      !/^(SINT|INT|DINT|LINT|USINT|UINT|UDINT|ULINT|BYTE|WORD|DWORD|LWORD|__XWORD)$/.test(
        type,
      )
    ) {
      return undefined;
    }
    return pastDintConstantCpp(expr, this.untypedConstantCache);
  }

  private generateBinaryNode(
    expr: BinaryExpression,
    left: string,
    right: string,
  ): string {
    // Operands evaluated left to right, as ST does: the right one holds a
    // call that writes what the left one reads (registerEvaluationOrder)
    // `&&` and `||` run the left one first, and the right one only if needed
    if (
      this.sequencedBinaries.has(expr) &&
      expr.operator !== "AND_THEN" &&
      expr.operator !== "OR_ELSE"
    ) {
      // A helper taking `{left, right}`: a braced list is evaluated in order
      const plain = this.binaryExpressionCpp(expr, left, right);
      if (plain.includes(`({${left}, ${right}})`)) return plain;
      const n = this.tempVarCounter++;
      const body = this.binaryExpressionCpp(expr, `__sql${n}`, `__sqr${n}`);
      return `[&]{ const auto __sql${n} = strucpp::iec_snapshot(${left}); const auto __sqr${n} = strucpp::iec_snapshot(${right}); return ${body}; }()`;
    }
    return this.binaryExpressionCpp(expr, left, right);
  }

  /** C++ for `expr` with its operands already emitted as `left` and `right`. */
  private binaryExpressionCpp(
    expr: BinaryExpression,
    left: string,
    right: string,
  ): string {
    // STRUCT = / <> STRUCT: memberwise, each operand evaluated once
    // Not when a pointer or reference to the STRUCT is compared itself.
    if (
      (expr.operator === "=" || expr.operator === "<>") &&
      expr.comparesReferences !== true
    ) {
      const structName =
        this.comparedStructName(expr.left) ??
        this.comparedStructName(expr.right);
      if (structName !== undefined) {
        const l = this.structOperand(expr.left, left);
        const r = this.structOperand(expr.right, right);
        const eq = `[&](const auto& __l, const auto& __r) { return ${this.memberwiseEqual(structName, "__l", "__r", 0)}; }(${l}, ${r})`;
        return expr.operator === "=" ? eq : `!${eq}`;
      }
    }

    // Power operator needs special handling
    if (expr.operator === "**") {
      // An integer power stored as an integer: exact and wrapping, never through double
      if (expr.integerPower !== undefined) {
        // An exponent that may be negative: 0 to it faults as a division by zero
        let e = expr.right;
        while (e.kind === "ParenthesizedExpression") e = e.expression;
        const nonNegative =
          e.kind === "LiteralExpression" &&
          e.literalType === "INT" &&
          typeof e.value === "number" &&
          e.value >= 0;
        return nonNegative
          ? `strucpp::iec_expt<${expr.integerPower}_t>(${left}, ${right})`
          : `strucpp::iec_expt<${expr.integerPower}_t>(${left}, ${right}, ${this.faultSite(expr)})`;
      }
      return `std::pow(static_cast<double>(${left}), static_cast<double>(${right}))`;
    }

    const cppOp = CodeGenerator.BINARY_OP_MAP[expr.operator] ?? expr.operator;

    // Date arithmetic: a DATE or LDATE holds days, a duration nanoseconds.
    const ldate = this.dateArithmetic(expr, left, right);
    if (ldate !== undefined) return ldate;

    // A CHAR compared with an integer compares the Windows-1252 code by value.
    if (expr.charIntegerCompare !== undefined) {
      const charFirst = expr.charIntegerCompare === "left";
      const charCode = `static_cast<uint8_t>(iec_unwrap(${charFirst ? left : right}))`;
      const other = `iec_unwrap(${charFirst ? right : left})`;
      const fn = BY_VALUE_COMPARE[expr.operator]!;
      return charFirst
        ? `strucpp::${fn}(${charCode}, ${other})`
        : `strucpp::${fn}(${other}, ${charCode})`;
    }

    // CHAR ordering compares Windows-1252 codes, not signed C++ chars.
    if (["<", ">", "<=", ">="].includes(expr.operator)) {
      if (this.isCharExpr(expr.left) || this.isCharExpr(expr.right)) {
        return `${this.charCode(expr.left, left)} ${cppOp} ${this.charCode(expr.right, right)}`;
      }
    }

    // Short-circuit boolean operators: C++ && and || keep the evaluation order.
    if (expr.operator === "AND_THEN" || expr.operator === "OR_ELSE") {
      return `(static_cast<bool>(${left})) ${cppOp} (static_cast<bool>(${right}))`;
    }

    // IEC 61131-3 AND/OR/XOR are always bitwise. C++ bitwise & | ^ have
    // higher precedence than comparison operators (== != < >), unlike ST
    // where AND/OR have lower precedence. Parenthesize operands to preserve
    // the correct evaluation order.
    if (
      expr.operator === "AND" ||
      expr.operator === "OR" ||
      expr.operator === "XOR"
    ) {
      if (expr.computeAs !== undefined) {
        const t = `${expr.computeAs}_t`;
        return `static_cast<${t}>(${left}) ${cppOp} static_cast<${t}>(${right})`;
      }
      // BOOL operands: C++ gives `bool & bool` an int, which NOT() rejects
      if (isBoolLogic(expr, (e) => this.baseTypeName(e))) {
        return `static_cast<bool>((${left}) ${cppOp} (${right}))`;
      }
      return `(${left}) ${cppOp} (${right})`;
    }

    // A comparison nested directly in a comparison comes from a chain such
    // as `a < b = c`; parenthesise it so C++ keeps the ST grouping.
    if (isComparison(expr.operator)) {
      if (expr.addressEqual === true) {
        const equal = `strucpp::address_equal(${left}, ${right})`;
        return expr.operator === "<>" ? `!${equal}` : equal;
      }
      // A POINTER TO or REF_TO STRING compared itself is no text comparison
      const texts =
        expr.comparesReferences === true
          ? undefined
          : stringComparisonCpp(
              expr.left,
              expr.right,
              left,
              right,
              cppOp,
              (name) => this.comparedAliasBase(name),
            );
      if (texts !== undefined) return texts;
      // An unsigned and a signed integer: compared by value in a wider signed type
      if (expr.compareAs !== undefined) {
        const t = `${expr.compareAs}_t`;
        return `static_cast<${t}>(${left}) ${cppOp} static_cast<${t}>(${right})`;
      }
      // A 64-bit unsigned and a signed integer: no wider type, the runtime's by-value compare
      if (expr.compareByValue !== undefined) {
        const fn = BY_VALUE_COMPARE[expr.operator]!;
        const [lt, rt] =
          expr.compareByValue === "left"
            ? ["ULINT", "LINT"]
            : ["LINT", "ULINT"];
        return `strucpp::${fn}(static_cast<${lt}_t>(${left}), static_cast<${rt}_t>(${right}))`;
      }
      const l = isComparisonExpr(expr.left) ? `(${left})` : left;
      const r = isComparisonExpr(expr.right) ? `(${right})` : right;
      return `${l} ${cppOp} ${r}`;
    }

    // ADR arithmetic counts bytes, as on a PLC, through the whole + / - chain
    if (expr.operator === "+" || expr.operator === "-") {
      const bytes = this.adrArithmetic(expr);
      if (bytes !== undefined) return bytes;
    }

    const lk = this.temporalBase(expr.left);
    const rk = this.temporalBase(expr.right);
    // TOD or DT MOD a TIME: the time within that period
    if (
      expr.operator === "MOD" &&
      (lk === "TOD" || lk === "DT") &&
      rk === "TIME"
    ) {
      return `iec_temporal_mod_period(${left}, ${right})`;
    }
    // TIME with LTIME in MOD or `/`: the TIME widens to an LTIME
    if (
      (expr.operator === "MOD" || expr.operator === "/") &&
      lk !== rk &&
      (lk === "TIME" || lk === "LTIME") &&
      (rk === "TIME" || rk === "LTIME")
    ) {
      const wl = lk === "TIME" ? `TO_LTIME(${left})` : left;
      const wr = rk === "TIME" ? `TO_LTIME(${right})` : right;
      return expr.operator === "MOD"
        ? `iec_mod(${wl}, ${wr})`
        : `iec_div(${wl}, ${wr}, ${this.faultSite(expr)})`;
    }

    // LTIME `*` or `/` a REAL: computed in double, wrapped, `/` 0 a fault (as TIME)
    const isReal = (e: Expression): boolean => {
      const t = this.inferExprType(e);
      return t === "REAL" || t === "LREAL";
    };
    if (expr.operator === "/" && lk === "LTIME" && isReal(expr.right)) {
      return `iec_ltime_div_real(${left}, ${right}, ${this.faultSite(expr)})`;
    }
    if (expr.operator === "*" && lk === "LTIME" && isReal(expr.right)) {
      return `iec_ltime_scale(${left}, ${right})`;
    }
    if (expr.operator === "*" && rk === "LTIME" && isReal(expr.left)) {
      return `iec_ltime_scale(${right}, ${left})`;
    }

    // LTIME `/` an LTIME or an integer that may be 0: a fault, as for integers
    if (
      expr.operator === "/" &&
      lk === "LTIME" &&
      (rk === "LTIME" || this.isIntegerExpression(expr.right)) &&
      !isNonZeroIntegerLiteral(expr.right)
    ) {
      return `iec_div(${left}, ${right}, ${this.faultSite(expr)})`;
    }

    // TIME, DATE, TOD or DT MOD an integer or a duration: unsigned, MOD 0 is 0
    if (expr.operator === "MOD" && this.isTemporal32(expr.left)) {
      return `iec_temporal_mod(${left}, ${right})`;
    }

    // TIME, DATE, TOD or DT `/` a number that may be 0: a fault, as for integers
    if (
      expr.operator === "/" &&
      !isNonZeroIntegerLiteral(expr.right) &&
      this.isTemporal32(expr.left)
    ) {
      return `iec_temporal_div(${left}, ${right}, ${this.faultSite(expr)})`;
    }

    // Integer `/` by a divisor that may be 0: a fault naming the POU and line
    if (
      expr.operator === "/" &&
      !isNonZeroIntegerLiteral(expr.right) &&
      this.isIntegerExpression(expr) &&
      this.widenedPowerType(expr) !== "real"
    ) {
      return `iec_div(${left}, ${right}, ${this.faultSite(expr)})`;
    }

    // MOD by a divisor that may be 0 gives 0 (Table 29, note e)
    if (expr.operator === "MOD" && !isNonZeroIntegerLiteral(expr.right)) {
      return `iec_mod(${left}, ${right})`;
    }

    // Integer +, -, * wrap (two's complement) instead of overflowing; narrow
    // types are computed in DINT and cut where the result is stored
    const wrapped = WRAPPING_ARITHMETIC[expr.operator];
    const computed =
      wrapped === undefined || this.isAddressArithmetic(expr)
        ? undefined
        : this.wrappingComputeType(expr);
    if (computed !== undefined) {
      // `{l, r}`: a braced list keeps ST's left-to-right operand order
      return `strucpp::${wrapped}<${computed}_t>({${left}, ${right}})`;
    }
    return `${left} ${cppOp} ${right}`;
  }

  /**
   * `a - b` of two dates (DATE or LDATE) gives a duration in nanoseconds
   * (Table 35: DATE - DATE is a TIME), and a date plus or minus a duration
   * moves it by whole days; undefined for any other operation.
   */
  private dateArithmetic(
    expr: BinaryExpression,
    left: string,
    right: string,
  ): string | undefined {
    return temporalArithmeticCpp(
      expr.operator,
      this.temporalBase(expr.left),
      this.temporalBase(expr.right),
      left,
      right,
    );
  }

  /** A TIME, DATE, TOD or DT operand (the 32-bit temporal types). */
  private isTemporal32(e: Expression): boolean {
    const base = this.temporalBase(e);
    return (
      base === "TIME" || base === "DATE" || base === "TOD" || base === "DT"
    );
  }

  /**
   * An LTIME stored in a TIME (a timer's PT takes an LTIME preset): the
   * value truncated to ms and wrapped to 32 bits. Otherwise `code` unchanged.
   */
  /**
   * TIME, DATE, TOD or DT stored through a pointer to its long form (`p^ :=
   * t`, `fb(t => p^)`): the raw 64-bit value in the long form's unit.
   */
  private shortIntoLongPointee(
    target: Expression,
    from: string | undefined,
    code: string,
  ): string {
    if (
      target.kind !== "VariableExpression" ||
      !this.endsWithDereference(target)
    ) {
      return code;
    }
    const to = this.temporalBase(target);
    return from !== undefined &&
      ["TIME", "DATE", "TOD", "DT"].includes(from) &&
      to === `L${from}`
      ? `strucpp::iec_long_value(static_cast<strucpp::IecTemporal32<strucpp::IEC_KIND_${from}>>(${code}))`
      : code;
  }

  private ltimeIntoTime(
    targetType: string | undefined,
    value: Expression,
    code: string,
  ): string {
    return targetType === "TIME" && this.temporalBase(value) === "LTIME"
      ? `LTIME_TO_TIME_VALUE(static_cast<int64_t>(${code}))`
      : code;
  }

  /** The declared result type of the FUNCTION or METHOD being generated. */
  private currentResultTypeName(): string | undefined {
    const upper = this.currentFunctionName?.toUpperCase();
    if (upper === undefined || !this.ast) return undefined;
    const fn = this.ast.functions.find((f) => f.name.toUpperCase() === upper);
    if (fn) return fn.returnType.name.toUpperCase();
    const owner = (
      this.currentFBName ?? this.currentProgramName
    )?.toUpperCase();
    const pou =
      blockNamed(this.ast, owner) ??
      this.ast.programs.find((p) => p.name.toUpperCase() === owner);
    return pou?.methods
      .find((m) => m.name.toUpperCase() === upper)
      ?.returnType?.name.toUpperCase();
  }

  /**
   * The canonical elementary type of a temporal operand, through aliases, a
   * dereference, parentheses and the untyped CONCAT_DATE_TOD (a DT).
   */
  private temporalBase(e: Expression): string | undefined {
    if (e.kind === "ParenthesizedExpression")
      return this.temporalBase(e.expression);
    // SEL, MUX, LIMIT, MAX and MIN yield the type their operands share.
    const selected = this.selectionOperands(e);
    if (selected !== undefined) {
      const kinds = selected.map((a) => this.temporalBase(a));
      return kinds.length > 0 && kinds.every((k) => k === kinds[0])
        ? kinds[0]
        : undefined;
    }
    const literal = literalTemporalType(e);
    if (literal !== undefined && e.resolvedType === undefined) {
      return canonicalElementaryName(literal);
    }
    // An unanalysed duration sum or scaling (a TYPE default): the duration's type
    if (
      e.kind === "BinaryExpression" &&
      e.resolvedType === undefined &&
      ["+", "-", "*", "/"].includes(e.operator)
    ) {
      const l = this.temporalBase(e.left);
      const r = this.temporalBase(e.right);
      const isDuration = (k: string | undefined): boolean =>
        k === "TIME" || k === "LTIME";
      const temporal = (k: string | undefined): boolean =>
        /^L?(TIME|DATE|TOD|DT)$/.test(k ?? "");
      const sum = e.operator === "+" || e.operator === "-";
      if (isDuration(l) && (sum ? r === l : !temporal(r))) return l;
      if (e.operator === "*" && isDuration(r) && !temporal(l)) return r;
    }
    let t = e.resolvedType;
    if (t?.typeKind === "reference") t = (t as ReferenceType).referencedType;
    let name: string | undefined =
      t?.typeKind === "elementary"
        ? (t as ElementaryType).name.toUpperCase()
        : t === undefined
          ? this.inferExprType(e)
          : undefined;
    if (
      name === undefined &&
      e.kind === "FunctionCallExpression" &&
      e.functionName.toUpperCase() === "CONCAT_DATE_TOD"
    ) {
      name = "DT";
    }
    // The result variable of the FUNCTION or METHOD being generated
    if (
      name === undefined &&
      e.kind === "VariableExpression" &&
      e.fieldAccess.length === 0 &&
      e.subscripts.length === 0 &&
      this.currentFunctionName?.toUpperCase() === e.name.toUpperCase()
    ) {
      name = this.currentResultTypeName();
    }
    return name === undefined ? undefined : this.elementaryThroughAliases(name);
  }

  /** The canonical elementary name a type name stands for, through user aliases (`TYPE MyT : TIME`). */
  private elementaryThroughAliases(typeName: string): string {
    let name = typeName.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const upper = name;
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        break;
      }
      name = def.name.toUpperCase();
    }
    return canonicalElementaryName(name);
  }

  /** The selected or compared operands of a standard SEL, MUX, LIMIT, MAX or MIN call. */
  private selectionOperands(e: Expression): Expression[] | undefined {
    if (e.kind !== "FunctionCallExpression" || e.instance !== undefined) {
      return undefined;
    }
    const name = e.functionName.toUpperCase();
    const skip: Record<string, number> = {
      SEL: 1,
      MUX: 1,
      LIMIT: 0,
      MAX: 0,
      MIN: 0,
    };
    if (skip[name] === undefined) return undefined;
    if (
      this.ast?.functions.some((f) => f.name.toUpperCase() === name) === true
    ) {
      return undefined;
    }
    if (e.libraryFunction !== undefined) return undefined;
    return e.arguments
      .filter((a) => !isEnEnoArgument(a))
      .slice(skip[name])
      .map((a) => a.value);
  }

  /**
   * A standard MAX/MIN/LIMIT/comparison/SEL/MUX call with CHAR or WCHAR
   * operands; undefined for any other call. A nested EN/ENO runs the call
   * only when EN is TRUE and writes ENO, as the statement form does.
   */
  private charStdCall(
    stdFunc: { name: string; cppName: string },
    expr: FunctionCallExpression,
    args: readonly string[],
  ): string | undefined {
    const name = stdFunc.name.toUpperCase();
    const ordered = CHAR_ORDERED_FUNCTIONS.has(name);
    if (
      !ordered &&
      name !== "SEL" &&
      name !== "MUX" &&
      name !== "EQ" &&
      name !== "NE"
    ) {
      return undefined;
    }
    const all = expr.arguments;
    const operands = all.filter((a) => !isEnEnoArgument(a));
    const isChar = operands.some((a) => this.isCharExpr(a.value));
    if (!isChar && !operands.some((a) => this.isWcharExpr(a.value))) {
      return undefined;
    }
    let en: string | null = null;
    let eno: string | null = null;
    const coded: string[] = [];
    for (const [i, a] of all.entries()) {
      const code = args[i] ?? "";
      if (!isEnEnoArgument(a)) {
        coded.push(ordered ? this.charCode(a.value, code) : code);
      } else if (a.isOutput) {
        eno = code;
      } else {
        en = code;
      }
    }
    let call = `${stdFunc.cppName}(${coded.join(", ")})`;
    if (isChar && ["MAX", "MIN", "LIMIT"].includes(name)) {
      call = `static_cast<CHAR_t>(${call})`;
    }
    if (en === null && eno === null) return call;
    const setEno = (v: string): string =>
      eno === null ? "" : `${eno} = ${v}; `;
    if (en === null) return `[&]() { ${setEno("true")}return ${call}; }()`;
    return `[&]() { const bool en_ = ${en}; ${setEno("en_")}return en_ ? ${call} : decltype(${call}){}; }()`;
  }

  /** True when the expression is a WCHAR, through aliases of it. */
  private isWcharExpr(e: Expression): boolean {
    const t = e.resolvedType;
    if (t?.typeKind !== "elementary") return false;
    let name = (t as ElementaryType).name.toUpperCase();
    for (let i = 0; i < 32 && name !== "WCHAR"; i++) {
      const upper = name;
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind !== "TypeReference") return false;
      name = def.name.toUpperCase();
    }
    return name === "WCHAR";
  }

  /** True when the expression is a CHAR, through aliases of it. */
  private isCharExpr(e: Expression): boolean {
    const t = e.resolvedType;
    if (t?.typeKind !== "elementary") return false;
    let name = (t as ElementaryType).name.toUpperCase();
    for (let i = 0; i < 32 && name !== "CHAR"; i++) {
      const upper = name;
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind !== "TypeReference") return false;
      name = def.name.toUpperCase();
    }
    return name === "CHAR";
  }

  /** A CHAR operand as its unsigned Windows-1252 code; anything else unchanged. */
  private charCode(e: Expression, code: string): string {
    return this.isCharExpr(e)
      ? `static_cast<uint8_t>(iec_unwrap(${code}))`
      : code;
  }

  /** A STRUCT's fields with their C++ member names, this compile's or a library's. */
  private structMemberEntries(
    typeName: string,
  ): Array<{ name: string; member: string }> | undefined {
    const seen = new Set<string>();
    let current = typeName.toUpperCase();
    while (!seen.has(current)) {
      seen.add(current);
      const upper = current;
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind === "StructDefinition") {
        if (def.isUnion === true) return undefined;
        return def.fields.flatMap((field) =>
          field.names.map((name) => ({
            name: name.toUpperCase(),
            member:
              this.bitMemberPath(upper, name) ??
              (this.needsFieldMangling(name, field.type.name, upper)
                ? `${name}_`
                : name),
          })),
        );
      }
      if (
        def?.kind === "TypeReference" &&
        (def.referenceKind ?? "none") === "none" &&
        def.arrayDimensions === undefined
      ) {
        current = def.name.toUpperCase();
        continue;
      }
      break;
    }
    const aliasSeen = new Set<string>();
    while (!aliasSeen.has(current)) {
      aliasSeen.add(current);
      const fields = this.libraryStructFields.get(current);
      if (fields !== undefined) {
        return fields.map((f) => ({
          name: f.name.toUpperCase(),
          member:
            this.bitMemberPath(current, f.name) ??
            this.libraryFieldCppNames.get(
              `${current}.${f.name.toUpperCase()}`,
            ) ??
            f.name,
        }));
      }
      const base = this.libraryAliasBases.get(current);
      if (base === undefined) break;
      current = base.toUpperCase();
    }
    return undefined;
  }

  /** Base-field copy pairs from a derived STRUCT to its base STRUCT. */
  private structCopyPairs(
    fromType: string,
    toType: string,
  ): Array<{ from: string; to: string }> | undefined {
    const target = this.structMemberEntries(toType);
    const source = this.structMemberEntries(fromType);
    if (target === undefined || source === undefined) return undefined;
    const sourceMembers = new Map(
      source.map((entry) => [entry.name, entry.member]),
    );
    const pairs: Array<{ from: string; to: string }> = [];
    for (const field of target) {
      const from = sourceMembers.get(field.name);
      if (from === undefined) return undefined;
      pairs.push({ from, to: field.member });
    }
    return pairs;
  }

  /** A derived STRUCT value copied member-wise into its base STRUCT. */
  private structBaseCopyExpression(
    code: string,
    fromType: string,
    toType: string,
  ): string {
    const pairs = this.structCopyPairs(fromType, toType);
    if (pairs === undefined) return code;
    const n = this.tempVarCounter++;
    const src = `__sbc_src${n}`;
    const dst = `__sbc_dst${n}`;
    const cppType = this.mapTypeRefToCpp({ name: toType });
    const copies = pairs
      .map((pair) => `${dst}.${pair.to} = ${src}.${pair.from};`)
      .join(" ");
    return `[](const auto& ${src}) -> ${cppType} { ${cppType} ${dst}{}; ${copies} return ${dst}; }((${code}))`;
  }

  /** Assign the base fields of a base STRUCT value back into its derived variable. */
  private structBaseCopyBackStatement(
    target: string,
    source: string,
    fromType: string,
    toType: string,
  ): string {
    const pairs = this.structCopyPairs(fromType, toType);
    if (pairs === undefined) return `${target} = ${source};`;
    const n = this.tempVarCounter++;
    const dst = `__sbb_dst${n}`;
    const src = `__sbb_src${n}`;
    const copies = pairs
      .map((pair) => `${dst}.${pair.from} = ${src}.${pair.to};`)
      .join(" ");
    return `[](auto&& ${dst}, const auto& ${src}) { ${copies} }((${target}), (${source}));`;
  }

  /** The fields of STRUCT `typeName` (through aliases), or undefined for any other type. */
  private structFieldsOf(typeName: string): VarDeclaration[] | undefined {
    const seen = new Set<string>();
    let name = typeName.toUpperCase();
    while (!seen.has(name)) {
      seen.add(name);
      const upper = name;
      const decl = typeNamed(this.ast, upper);
      const def = decl?.definition;
      if (def?.kind === "StructDefinition") {
        return def.isUnion === true ? undefined : def.fields;
      }
      if (
        def?.kind !== "TypeReference" ||
        def.referenceKind !== "none" ||
        def.arrayDimensions !== undefined
      ) {
        return undefined;
      }
      name = def.name.toUpperCase();
    }
    return undefined;
  }

  /** The element type of an ARRAY type (inline or named, through aliases), else undefined. */
  private arrayElementTypeOf(type: TypeReference): string | undefined {
    if (type.referenceKind !== "none") return undefined;
    if (type.arrayDimensions !== undefined) return type.elementTypeName;
    const seen = new Set<string>();
    let name = type.name.toUpperCase();
    while (!seen.has(name)) {
      seen.add(name);
      const upper = name;
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind === "ArrayDefinition") {
        return def.elementType.referenceKind === "none"
          ? def.elementType.name
          : undefined;
      }
      if (def?.kind !== "TypeReference" || def.referenceKind !== "none") {
        return undefined;
      }
      if (def.arrayDimensions !== undefined) return def.elementTypeName;
      name = def.name.toUpperCase();
    }
    return undefined;
  }

  /**
   * C++ for `l = r` on two values of type `typeName`: field by field for a
   * STRUCT, element by element for an ARRAY, else `==`.
   */
  /**
   * The STRUCT an operand of `=` / `<>` is a value of: by its checked type,
   * or for a variable reached through `^` or a REFERENCE TO, by its
   * declaration. Undefined for anything else.
   */
  /** The STRUCT type an operand of `=` / `<>` is compared as, if any. */
  protected structOperandName(expr: Expression): string | undefined {
    return this.comparedStructName(expr);
  }

  private comparedStructName(expr: Expression): string | undefined {
    // `((a)) = (b)`: a parenthesized operand is its inner expression
    if (expr.kind === "ParenthesizedExpression") {
      return this.comparedStructName(expr.expression);
    }
    const rt = expr.resolvedType;
    if (rt !== undefined && "name" in rt && typeof rt.name === "string") {
      if (this.comparedFieldsOf(rt.name) !== undefined) return rt.name;
    }
    if (expr.kind !== "VariableExpression") return undefined;
    const upper = expr.name.toUpperCase();
    const root = this.currentScopeVarTypeRefs.get(upper);
    if (root === undefined) return undefined;
    const hasAccess =
      expr.subscripts.length > 0 ||
      expr.fieldAccess.length > 0 ||
      expr.isDereference ||
      (expr.accessChain !== undefined && expr.accessChain.length > 0);
    const type = hasAccess
      ? resolveAccessType(root, expr, this.accessLookup)
      : root;
    if (type === undefined || type.arrayDimensions !== undefined) {
      return undefined;
    }
    const kind = type.referenceKind ?? "none";
    // A REF_TO / POINTER TO itself is compared as a reference.
    if (kind !== "none" && !(kind === "reference_to" && !hasAccess)) {
      return undefined;
    }
    return this.comparedFieldsOf(type.name) !== undefined
      ? type.name
      : undefined;
  }

  /**
   * The fields a value of the STRUCT `typeName` is compared by, and the
   * library whose names their types are, for a library's STRUCT.
   */
  private comparedFieldsOf(
    typeName: string,
    library?: string,
  ): { fields: readonly VarDeclaration[]; library?: string } | undefined {
    const fields =
      library === undefined ? this.structFieldsOf(typeName) : undefined;
    if (fields !== undefined) return { fields };
    if (this.arrayElementShape({ name: typeName }) !== undefined) {
      return undefined;
    }
    const struct = this.libraryStructOf(typeName, library);
    return struct === undefined || struct.definition.isUnion === true
      ? undefined
      : { fields: struct.definition.fields, library: struct.library };
  }

  /** A STRUCT operand as its value: a plain REFERENCE TO is its target. */
  private structOperand(expr: Expression, generated: string): string {
    if (
      expr.kind === "VariableExpression" &&
      this.scopeRefKind(expr.name.toUpperCase()) === "reference_to" &&
      !expr.isDereference &&
      expr.fieldAccess.length === 0 &&
      expr.subscripts.length === 0 &&
      (expr.accessChain?.length ?? 0) === 0
    ) {
      return this.refTarget(
        this.resolveVariableBaseName(expr.name),
        expr.name,
        expr,
      );
    }
    return generated;
  }

  private memberwiseEqual(
    typeName: string,
    l: string,
    r: string,
    depth: number,
    from?: string,
  ): string {
    const compared = this.comparedFieldsOf(typeName, from);
    if (compared === undefined) return `(${l} == ${r})`;
    const { fields, library } = compared;
    const parts: string[] = [];
    for (const field of fields) {
      for (const name of field.names) {
        const member =
          this.bitMemberPath(typeName, name) ??
          (this.needsFieldMangling(name, field.type.name, typeName)
            ? `${name}_`
            : name);
        const fl = `${l}.${member}`;
        const fr = `${r}.${member}`;
        const element =
          library === undefined
            ? this.arrayElementTypeOf(field.type)
            : this.arrayElementShape(field.type)?.name;
        if (element !== undefined) {
          const x = `__x${depth}`;
          const y = `__y${depth}`;
          parts.push(
            `::strucpp::iec_equal_each(${fl}, ${fr}, [&](const auto& ${x}, const auto& ${y}) { return ${this.memberwiseEqual(element, x, y, depth + 1, library)}; })`,
          );
        } else if (field.type.referenceKind !== "none") {
          parts.push(`(${fl} == ${fr})`);
        } else {
          parts.push(
            this.memberwiseEqual(field.type.name, fl, fr, depth, library),
          );
        }
      }
    }
    return parts.length === 0 ? "true" : `(${parts.join(" && ")})`;
  }

  /**
   * The complement of an integer or bit-string `operand` in its type, cut to
   * that type before and after `~` (C++ promotes a BYTE or WORD expression to
   * int). Undefined for a BOOL or an operand of no known integer type.
   */
  private integerComplement(
    operand: Expression,
    operandCpp?: string,
  ): string | undefined {
    // An untyped constant is typed from its use (untypedNotTarget), else logical
    if (isUntypedIntegerConstant(operand)) return undefined;
    if (operand.enumBaseCast !== undefined) {
      const base = this.elementaryAliasBase(operand.enumBaseCast.toUpperCase());
      if (
        base !== undefined &&
        (INTEGER_RANGES[base] !== undefined ||
          ["BYTE", "WORD", "DWORD", "LWORD"].includes(base))
      ) {
        const cpp = operandCpp ?? this.generateExpression(operand);
        return `static_cast<${base}_t>(~static_cast<${base}_t>(${cpp}))`;
      }
    }
    // Without a checked type (a test body, a STRUCT default) only a plain
    // variable or a typed literal is typed reliably
    let bare = operand;
    while (bare.kind === "ParenthesizedExpression") bare = bare.expression;
    const plain =
      (bare.kind === "VariableExpression" &&
        bare.fieldAccess.length === 0 &&
        bare.subscripts.length === 0 &&
        !bare.isDereference) ||
      (bare.kind === "LiteralExpression" && (bare.typePrefix ?? "") !== "");
    const type =
      operand.resolvedType !== undefined || plain
        ? this.elementaryAliasBase(this.inferExprType(operand))
        : operand.resolvedType === undefined
          ? this.uncheckedBitLogicType(bare)
          : undefined;
    if (
      type === undefined ||
      (INTEGER_RANGES[type] === undefined &&
        !["BYTE", "WORD", "DWORD", "LWORD"].includes(type))
    ) {
      return undefined;
    }
    const cpp = operandCpp ?? this.generateExpression(operand);
    return `static_cast<${type}_t>(~static_cast<${type}_t>(${cpp}))`;
  }

  /**
   * The type of an unchecked AND/OR/XOR (or NOT) over plain variables and
   * untyped constants (a test body): the variables' one bit-string type, a
   * constant taking it. Undefined for anything else.
   */
  private uncheckedBitLogicType(e: Expression): string | undefined {
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    if (e.resolvedType !== undefined) return undefined;
    if (e.kind === "VariableExpression") {
      if (
        e.fieldAccess.length > 0 ||
        e.subscripts.length > 0 ||
        e.isDereference
      ) {
        return undefined;
      }
      const t = this.elementaryAliasBase(this.inferExprType(e));
      return t !== undefined && ["BYTE", "WORD", "DWORD", "LWORD"].includes(t)
        ? t
        : undefined;
    }
    if (e.kind === "UnaryExpression" && e.operator === "NOT") {
      return this.uncheckedBitLogicType(e.operand);
    }
    if (
      e.kind !== "BinaryExpression" ||
      !["AND", "OR", "XOR"].includes(e.operator)
    ) {
      return undefined;
    }
    const sides = [e.left, e.right].filter((x) => !isUntypedIntegerConstant(x));
    if (sides.length === 0) return undefined;
    const types = sides.map((x) => this.uncheckedBitLogicType(x));
    const first = types[0];
    return first !== undefined && types.every((t) => t === first)
      ? first
      : undefined;
  }

  /**
   * A NOT operand the type checker did not type (a test body) and that is
   * no untyped constant: its C++ type decides (strucpp::iec_not).
   */
  private uncheckedNotOperand(operand: Expression): boolean {
    return (
      this.isTestMainCodegen() &&
      operand.resolvedType === undefined &&
      !isUntypedIntegerConstant(operand)
    );
  }

  /** True in the generator of a test main (test bodies are not type-checked). */
  protected isTestMainCodegen(): boolean {
    return false;
  }

  /** An elementary alias (`TYPE MyI : INT`, a subrange of one) followed to its base, upper-case. */
  private elementaryAliasBase(name: string | undefined): string | undefined {
    let current = name?.toUpperCase();
    for (let i = 0; i < 16 && current !== undefined; i++) {
      const decl = typeNamed(this.ast, current);
      const def = decl?.definition;
      if (
        def?.kind === "TypeReference" &&
        (def.referenceKind ?? "none") === "none" &&
        def.arrayDimensions === undefined
      ) {
        current = def.name.toUpperCase();
      } else if (def?.kind === "SubrangeDefinition") {
        current = def.baseType.name.toUpperCase();
      } else {
        return current;
      }
    }
    return current;
  }

  /**
   * Generate C++ for a unary expression.
   */
  private generateUnaryExpression(expr: UnaryExpression): string {
    const minimum = this.negativeLiteralMin(expr);
    if (minimum !== undefined) return minimum;
    const operand = this.generateExpression(expr.operand);

    switch (expr.operator) {
      case "NOT": {
        // NOT of an untyped constant typed from its use (`w := NOT 16#00F0`)
        const contextType = untypedNotTarget(expr);
        if (contextType !== undefined) {
          return untypedNotCpp(contextType, operand);
        }
        // NOT of an integer or bit string: its complement (Table 31); of a BOOL: logical
        const complement = this.integerComplement(expr.operand, operand);
        if (complement !== undefined) return complement;
        // No checked type (a test body): decided by the C++ type
        if (this.uncheckedNotOperand(expr.operand)) {
          return `strucpp::iec_not(${operand})`;
        }
        // An operand typed only by inference: a bit string still complements
        const opType = this.inferExprType(expr.operand)?.toUpperCase();
        return opType !== undefined &&
          opType !== "BOOL" &&
          getTypeCategory(opType) === "BIT"
          ? `~${operand}`
          : `!${operand}`;
      }
      case "-": {
        // Negating a variable wraps like `0 - x`; a literal stays as written
        const computed =
          expr.operand.kind === "LiteralExpression"
            ? undefined
            : this.wrappingComputeType(expr.operand);
        if (computed !== undefined) {
          return `strucpp::iec_neg<${computed}_t>(${operand})`;
        }
        return `-${operand}`;
      }
      case "+":
        return `+${operand}`;
    }
  }

  /** `-9223372036854775808` as a C++ constant expression: its magnitude needs unsigned. */
  private negativeLiteralMin(expr: UnaryExpression): string | undefined {
    if (expr.operator !== "-") return undefined;
    let operand = expr.operand;
    while (operand.kind === "ParenthesizedExpression") {
      operand = operand.expression;
    }
    if (
      operand.kind !== "LiteralExpression" ||
      operand.literalType !== "INT" ||
      operand.typePrefix !== undefined
    ) {
      return undefined;
    }
    const exact = exactIntegerValue(expr);
    return exact === -9223372036854775808n
      ? formatIntegerLiteral(exact.toString(), Number(exact))
      : undefined;
  }

  /**
   * Generate C++ for a method call expression (chained method calls).
   * e.g., fb.method1(args).method2(args) → fb.method1(args).method2(args)
   */
  private generateMethodCallExpression(expr: MethodCallExpression): string {
    return this.withCallTemps(() =>
      this.generateMethodCallExpressionCore(expr),
    );
  }

  private generateMethodCallExpressionCore(expr: MethodCallExpression): string {
    const obj = this.referencePropertyTarget(
      expr.object,
      this.generateExpression(expr.object),
    );
    // Try type-specific resolution first (avoids collisions when two FBs share a method name)
    const ownerType = this.methodOwnerTypeName(
      this.methodCallOwnerType(expr.object),
    );
    const resolvedName = this.methodCppName(
      ownerType,
      expr.methodName,
      ownerType
        ? this.resolveMethodName(ownerType, expr.methodName)
        : this.resolveMethodNameGlobal(expr.methodName),
    );
    // Through an interface, the call goes to the instance it refers to.
    const receiver =
      ownerType !== undefined && this.isInterfaceType(ownerType)
        ? `itf_ref(${obj})`
        : obj;
    const defaultCall = this.defaultCallContext(ownerType, receiver);
    const callReceiver = (): string => defaultCall?.receiver ?? receiver;
    // A variable of a derived class hides an inherited METHOD of its name
    const hiddenOwner =
      ownerType === undefined
        ? undefined
        : this.isInterfaceType(ownerType)
          ? this.hiddenInterfaceMethodOwner(ownerType, expr.methodName)
          : this.hiddenMethodOwner(ownerType, expr.methodName);
    const method = this.findMethodDeclaration(ownerType, expr.methodName);
    return this.generateOutputMethodCall(
      method,
      expr.arguments,
      () =>
        this.generateMethodCallArgs(
          ownerType,
          expr.methodName,
          expr.arguments,
          expr.sourceSpan,
          defaultCall,
          expr.omittedArguments,
        ),
      (args) => {
        const list = args.join(", ");
        return hiddenOwner !== undefined
          ? `static_cast<${hiddenOwner}&>(${callReceiver()}).${resolvedName}(${list})`
          : `${callReceiver()}.${resolvedName}(${list})`;
      },
    );
  }

  /**
   * `fb.Action(x := 1, o => y)`: assign the block's inputs, run the action,
   * then capture its outputs, as an FB call with the action body.
   */
  private generateActionCallStatement(
    expr: FunctionCallExpression,
    indent: string,
  ): boolean {
    if (expr.instance !== undefined || expr.arguments.length === 0) {
      return false;
    }
    const dotted = expr.functionName.includes(".");
    const dot = expr.functionName.indexOf(".");
    const prefix = dotted ? expr.functionName.slice(0, dot) : "";
    const actionName = dotted
      ? expr.functionName.slice(dot + 1)
      : expr.functionName;
    if (actionName.includes(".")) return false;
    const prefixUpper = prefix.toUpperCase();
    const varType = dotted
      ? this.currentScopeVarTypes.get(prefixUpper)
      : undefined;
    let ownerType: string | undefined;
    let receiver: string;
    let call: (name: string, target: string) => string;
    if (
      !dotted ||
      prefixUpper === "THIS" ||
      prefixUpper === this.currentProgramName?.toUpperCase()
    ) {
      const owner = this.currentFBName ?? this.currentProgramName;
      if (owner === undefined) return false;
      ownerType = this.methodOwnerTypeName(owner) ?? owner;
      receiver = "(*this)";
      call = (name, target) => `${target}.${name}()`;
    } else if (prefixUpper === "SUPER" && this.currentFBExtends) {
      ownerType = this.methodOwnerTypeName(this.currentFBExtends);
      if (ownerType === undefined) return false;
      const declaring = this.methodDeclaringClass(
        this.currentFBExtends,
        actionName,
      );
      receiver = "(*this)";
      call = (name) => `${declaring}::${name}()`;
    } else {
      const reachedProgram = this.reachedProgramNamed(prefix);
      ownerType = this.methodOwnerTypeName(this.dottedCallOwnerType(prefix));
      if (ownerType === undefined) return false;
      const instance = (): string =>
        this.generateExpression({
          kind: "VariableExpression",
          sourceSpan: expr.sourceSpan,
          name: prefix,
          subscripts: [],
          fieldAccess: [],
          isDereference: false,
          ...(expr.globalList !== undefined
            ? { globalList: expr.globalList }
            : {}),
        });
      const ownProperty =
        varType === undefined &&
        this.rootVariableType(prefixUpper) === undefined &&
        this.ownPropertyValueType(prefix) !== undefined
          ? this.propertyRead(
              "(*this)",
              this.currentFBName,
              this.resolvePropertyName(this.currentFBName, prefix)!,
            )
          : undefined;
      receiver =
        ownProperty !== undefined
          ? this.isInterfaceType(ownerType)
            ? `itf_ref(${ownProperty})`
            : ownProperty
          : this.isInterfaceType(ownerType)
            ? `itf_ref(${instance()})`
            : reachedProgram !== undefined
              ? this.sharedProgramInstance(reachedProgram)
              : varType !== undefined &&
                  (this.memberMangledNames.has(prefixUpper) ||
                    this.varInstMangledNames.has(prefixUpper))
                ? instance()
                : this.scopeRefKind(prefixUpper) === "reference_to" ||
                    this.isGlobalReferenceRoot(prefixUpper)
                  ? this.refTarget(instance(), prefix, expr)
                  : this.isBlockInOutInstance(prefix)
                    ? instance()
                    : this.resolveVariableBaseName(prefix);
      call = (name, target) => `${target}.${name}()`;
    }
    const method = this.findMethodDeclaration(ownerType, actionName);
    if (method?.fromAction !== true) return false;
    const resolved = this.methodCppName(
      ownerType,
      method.name,
      this.resolveMethodName(ownerType, actionName),
    );
    const { enExpr, enoVar, filteredArgs } = this.extractEnEno(expr.arguments);
    const outputs: Argument[] = [];
    const inputBindings: Array<{ arg: Argument; name: string }> = [];
    const allPositional =
      (this.knownProgramTypes.has(ownerType.toUpperCase())
        ? this.programInputNames(ownerType)
        : this.fbPositionalParams(ownerType)) ?? [];
    const actionClaimed = claimedArgumentSlots(
      filteredArgs,
      expr.omittedArguments,
    );
    const positionalParams = allPositional.filter(
      (p) => !actionClaimed.has(p.toUpperCase()),
    );
    let positional = 0;
    for (const arg of filteredArgs) {
      if (arg.isOutput) {
        outputs.push(arg);
        continue;
      }
      const name = arg.name ?? positionalParams[positional++];
      if (name === undefined) return false;
      inputBindings.push({ arg, name });
    }
    const recv = `__act_${this.tempVarCounter++}`;
    this.emit(`${indent}{`);
    const inner = indent + this.options.indent;
    this.emit(`${inner}auto&& ${recv} = ${receiver};`);
    const unbinds: string[] = [];
    const copyOuts: Array<{ target: Expression; source: string }> = [];
    const held: Expression[] = [];
    for (const { arg, name } of inputBindings) {
      const upper = name.toUpperCase();
      const member = `${recv}.${this.fbParamMemberName(upper, ownerType)}`;
      const kind = this.inOutKind(ownerType, upper);
      if (kind === "ref") {
        if (arg.inOutTemp === true) {
          const tmp = `__io_${this.tempVarCounter++}`;
          this.emit(`${inner}decltype(${member})::value_type ${tmp};`);
          this.emit(`${inner}${tmp} = ${this.generateExpression(arg.value)};`);
          this.emit(`${inner}${member}.bind(${tmp});`);
          unbinds.push(`${inner}${member}.unbind();`);
        } else if (
          arg.inOutCopy === true ||
          arg.inOutBindsTarget === true ||
          (arg.value.kind === "VariableExpression" &&
            arg.value.unionMember === true)
        ) {
          const tmp = `__io_${this.tempVarCounter++}`;
          this.emit(`${inner}decltype(${member})::value_type ${tmp};`);
          held.push(...this.holdIndices(arg.value, inner));
          const { copyIn, copyBack } = this.copiedInOut(
            this.fbInOutType(ownerType, upper),
            arg.value,
          );
          this.emit(`${inner}${tmp} = ${copyIn};`);
          this.emit(`${inner}${member}.bind(${tmp});`);
          copyOuts.push({ target: arg.value, source: copyBack(tmp) });
          unbinds.push(`${inner}${member}.unbind();`);
        } else if (
          arg.inOutAliasBase === true &&
          arg.value.kind === "VariableExpression" &&
          this.bindsAliasValue(arg.value)
        ) {
          this.emit(
            `${inner}${member}.bind(strucpp::iec_value_ref(${this.inOutBindTarget(arg.value, name, expr)}));`,
          );
          if (this.isStackRooted(arg.value)) {
            unbinds.push(`${inner}${member}.unbind();`);
          }
        } else {
          this.emit(
            `${inner}${member}.bind(${this.inOutBindTarget(arg.value, name, expr)});`,
          );
          if (this.isStackRooted(arg.value)) {
            unbinds.push(`${inner}${member}.unbind();`);
          }
        }
        continue;
      }
      if (kind === "view") {
        if (arg.inOutTemp === true) {
          const tmp = `__io_${this.tempVarCounter++}`;
          const type = this.inOutTypeRef(ownerType, name);
          const decl =
            type !== undefined
              ? this.vlaBackingDeclaration(tmp, arg.value, type)
              : `auto ${tmp} = ${this.generateExpression(arg.value)};`;
          this.emit(`${inner}${decl}`);
          this.emit(`${inner}${member} = ${tmp};`);
          unbinds.push(`${inner}${member} = decltype(${member})();`);
          continue;
        }
        this.emit(
          `${inner}${member} = ${this.inOutBindTarget(arg.value, name, expr)};`,
        );
        if (this.isStackRooted(arg.value)) {
          unbinds.push(`${inner}${member} = decltype(${member})();`);
        }
        continue;
      }
      const value = this.fbInputArgument(
        ownerType,
        name,
        arg.value,
        member,
        inner,
      );
      this.emit(`${inner}${member} = ${value};`);
    }
    this.emitEnEnoWrapper(
      inner,
      enExpr,
      enoVar,
      (bi) => {
        this.emit(`${bi}${call(resolved, recv)};`);
        for (const { target, source } of copyOuts) {
          this.emitCaptureToLvalue(target, source, bi);
        }
        for (const arg of outputs) {
          if (arg.name === undefined) continue;
          const member = `${recv}.${this.fbParamMemberName(arg.name.toUpperCase(), ownerType)}`;
          this.emitCaptureToLvalue(arg.value, member, bi);
        }
      },
      `${recv}.ENO`,
      this.declaredEnoType(ownerType) === "BOOL",
    );
    for (const unbind of unbinds) this.emit(unbind);
    for (const ix of held) this.argumentSnapshots.delete(ix);
    this.emit(`${indent}}`);
    return true;
  }

  /**
   * The type that owns the method of a method call on `object`: a variable's
   * declared type, the type a member chain lands on (`a.b`, `arr[i]`,
   * `THIS.f`, `SUPER.f`) or a function's or method's result type. Undefined
   * for any other object or an unresolved step.
   */
  private methodCallOwnerType(object: Expression): string | undefined {
    // `F().M()`, `F().a.M()`: the type the type checker gave the call result.
    if (
      object.kind === "CallResultAccessExpression" ||
      (object.kind === "FunctionCallExpression" &&
        !object.functionName.includes(".") &&
        object.instance === undefined)
    ) {
      return object.resolvedType
        ? typeNameUtil(object.resolvedType)
        : undefined;
    }
    // `a.M().N()`, `F().M().N()`: the declared result of the receiving method.
    if (object.kind === "MethodCallExpression") {
      return this.methodResultOwnerType(
        this.findMethodDeclaration(
          this.methodCallOwnerType(object.object),
          object.methodName,
        ),
      );
    }
    // `fb.M().N()`: the receiver is a dotted method call.
    if (
      object.kind === "FunctionCallExpression" &&
      object.instance === undefined &&
      object.functionName.includes(".")
    ) {
      const dotIdx = object.functionName.indexOf(".");
      return this.methodResultOwnerType(
        this.findMethodDeclaration(
          this.dottedCallOwnerType(object.functionName.substring(0, dotIdx)),
          object.functionName.substring(dotIdx + 1),
        ),
      );
    }
    if (object.kind !== "VariableExpression") return undefined;
    const root = object.name.toUpperCase();
    const rootTypeRef: AccessType | undefined =
      root === "THIS"
        ? this.currentFBName !== undefined
          ? { name: this.currentFBName, referenceKind: "none" }
          : undefined
        : root === "SUPER"
          ? this.currentFBExtends !== undefined
            ? { name: this.currentFBExtends, referenceKind: "none" }
            : undefined
          : (this.currentScopeVarTypeRefs.get(root) ??
            this.globalDeclType(root) ??
            this.libraryGlobalTypes.get(root) ??
            this.namespaceGlobalTypeRef(root));
    if (rootTypeRef !== undefined) {
      const reached = resolveAccessType(rootTypeRef, object, this.storeLookup);
      if (reached !== undefined) {
        let name = reached.name;
        let kind = reached.referenceKind ?? "none";
        if (
          kind === "none" &&
          this.aliasReferenceKind(name) === "reference_to"
        ) {
          kind = "reference_to";
        }
        if (kind === "reference_to") {
          name = this.resolvedTypeName(name) ?? name;
          kind = "none";
        }
        if (kind === "none" && reached.arrayDimensions === undefined) {
          return this.resolvedTypeName(name) ?? name;
        }
      }
    }
    let type: string | undefined =
      root === "THIS" && object.fieldAccess.length > 0
        ? this.currentFBName
        : root === "SUPER" && object.fieldAccess.length > 0
          ? this.currentFBExtends
          : (this.rootVariableType(root) ?? this.reachedProgramNamed(root));
    const steps: AccessStep[] = object.accessChain ?? [
      ...(object.subscripts.length > 0
        ? [{ kind: "subscript" as const, indices: object.subscripts }]
        : []),
      ...object.fieldAccess.map((name) => ({ kind: "field" as const, name })),
    ];
    for (const step of steps) {
      if (type === undefined) return undefined;
      if (step.kind === "field") {
        // `j.PJ.M()`: a PROPERTY's value is the receiver
        type =
          this.resolveMemberType(type, step.name) ??
          (this.resolvePropertyName(type, step.name) !== undefined
            ? this.propertyValueType(type, step.name)
            : undefined);
      } else if (step.kind === "subscript") {
        type = this.ast
          ? resolveArrayElementTypeUtil(type, this.ast)
          : undefined;
      }
    }
    return type;
  }

  /** The plain named type of PROPERTY `prop` of FB or interface `typeName` or a base; undefined otherwise. */
  private propertyValueType(
    typeName: string,
    prop: string,
  ): string | undefined {
    const t = this.propertyDeclType(typeName, prop);
    return t !== undefined &&
      t.arrayDimensions === undefined &&
      (t.referenceKind === undefined || t.referenceKind === "none")
      ? t.name
      : undefined;
  }

  /** The type name of PROPERTY `prop` (a POINTER TO's target name), as resolveMemberType gives a member's. */
  /** PROPERTY `prop` of `typeName` is a REFERENCE TO a single value. */
  /**
   * `generated` for `object`, or, when `object` reads a REFERENCE TO
   * property (`o.P`), the object it refers to, as a member access reads it.
   */
  private referencePropertyTarget(
    object: Expression,
    generated: string,
  ): string {
    if (object.kind !== "VariableExpression") return generated;
    const last = object.fieldAccess[object.fieldAccess.length - 1];
    const chain = object.accessChain;
    if (
      last === undefined ||
      (chain !== undefined && chain[chain.length - 1]?.kind !== "field")
    ) {
      return generated;
    }
    const before: VariableExpression = {
      ...object,
      fieldAccess: object.fieldAccess.slice(0, -1),
      ...(chain !== undefined ? { accessChain: chain.slice(0, -1) } : {}),
    };
    const owner = this.methodCallOwnerType(before);
    const prop = this.resolvePropertyName(owner, last);
    return prop !== undefined && this.isReferenceProperty(owner, prop)
      ? this.refTarget(generated, prop, object)
      : generated;
  }

  private isReferenceProperty(
    typeName: string | undefined,
    prop: string,
  ): boolean {
    const t =
      typeName === undefined
        ? undefined
        : this.propertyDeclType(typeName, prop);
    if (t === undefined) return false;
    return (
      t.referenceKind === "reference_to" ||
      ((t.referenceKind ?? "none") === "none" &&
        this.isReferenceToAliasName(t.name))
    );
  }

  private propertyTypeName(typeName: string, prop: string): string | undefined {
    return this.propertyDeclType(typeName, prop)?.name;
  }

  /** The declared type of PROPERTY `prop` of FB or interface `typeName` or a base. */
  private propertyDeclType(
    typeName: string,
    prop: string,
    depth = 0,
  ): TypeReference | undefined {
    if (!this.ast || depth > 32) return undefined;
    const upper = (this.resolvedTypeName(typeName) ?? typeName).toUpperCase();
    const owner =
      blockNamed(this.ast, upper) ??
      this.ast.interfaces.find((i) => i.name.toUpperCase() === upper);
    if (owner !== undefined) {
      const found = owner.properties.find(
        (p) => p.name.toUpperCase() === prop.toUpperCase(),
      );
      if (found !== undefined) return found.type;
      const bases =
        owner.kind === "InterfaceDeclaration"
          ? (owner.extends ?? [])
          : owner.extends !== undefined
            ? [owner.extends]
            : [];
      for (const base of bases) {
        const t = this.propertyDeclType(base, prop, depth + 1);
        if (t !== undefined) return t;
      }
    }
    // A library block (or the one a block here extends) and its bases
    const seen = new Set<string>();
    let sym = this._symbolTables?.lookupFunctionBlock(upper);
    while (sym !== undefined && !seen.has(sym.name.toUpperCase())) {
      seen.add(sym.name.toUpperCase());
      const found = sym.declaration.properties.find(
        (p) => p.name.toUpperCase() === prop.toUpperCase(),
      );
      if (found !== undefined) return found.type;
      sym = this._symbolTables?.lookupFunctionBlockBase(sym);
    }
    return undefined;
  }

  /** Whether PROPERTY `prop` of FB or interface `typeName` or a base has a SET accessor. */
  private propertyHasSetter(
    typeName: string | undefined,
    prop: string,
    depth = 0,
  ): boolean {
    if (!this.ast || depth > 32) return false;
    const upper = (
      this.resolvedTypeName(typeName ?? "") ??
      typeName ??
      ""
    ).toUpperCase();
    const owner =
      blockNamed(this.ast, upper) ??
      this.ast.interfaces.find((i) => i.name.toUpperCase() === upper);
    if (owner !== undefined) {
      const found = owner.properties.find(
        (p) => p.name.toUpperCase() === prop.toUpperCase(),
      );
      if (found !== undefined) return found.setter !== undefined;
      const bases =
        owner.kind === "InterfaceDeclaration"
          ? (owner.extends ?? [])
          : owner.extends !== undefined
            ? [owner.extends]
            : [];
      for (const base of bases) {
        if (this.propertyHasSetter(base, prop, depth + 1)) return true;
      }
    }
    const seen = new Set<string>();
    let sym = this._symbolTables?.lookupFunctionBlock(upper);
    while (sym !== undefined && !seen.has(sym.name.toUpperCase())) {
      seen.add(sym.name.toUpperCase());
      const found = sym.declaration.properties.find(
        (p) => p.name.toUpperCase() === prop.toUpperCase(),
      );
      if (found !== undefined) return found.setter !== undefined;
      sym = this._symbolTables?.lookupFunctionBlockBase(sym);
    }
    return false;
  }

  /** The type a method returns by value, as the owner of a call on its result; undefined otherwise. */
  private methodResultOwnerType(
    method: MethodDeclaration | undefined,
  ): string | undefined {
    const ret = method?.returnType;
    if (
      ret === undefined ||
      ret.arrayDimensions !== undefined ||
      (ret.referenceKind !== undefined && ret.referenceKind !== "none")
    ) {
      return undefined;
    }
    return ret.name;
  }

  // ===========================================================================
  // Implicit type widening / argument coercion helpers
  // ===========================================================================

  /**
   * Returns true when `source` can be implicitly widened to `target`.
   * Covers same-category widening (BYTE→DWORD), BIT→INT crossover (BYTE→INT),
   * and integer→REAL promotion.
   */
  private canImplicitWiden(source: string, target: string): boolean {
    return isImplicitlyConvertible(source, target);
  }

  /**
   * Lightweight type inference for an expression using the current scope's
   * variable type map. Returns the IEC type name (upper case) or undefined.
   */
  protected inferExprType(expr: Expression): string | undefined {
    // A 0 stored in an interface (interface_zero) is NULL, untyped like it
    if (expr.kind === "LiteralExpression" && expr.asNull === true) {
      return undefined;
    }
    // Use pre-computed type from semantic analysis when available
    if (expr.resolvedType) {
      const name = typeNameUtil(expr.resolvedType);
      if (name) return name.toUpperCase();
    }
    // Fallback to ad-hoc inference for standalone codegen (tests without semantic analysis)
    switch (expr.kind) {
      case "VariableExpression": {
        // Walk `fieldAccess` so `FB_INSTANCE.OUTPUT` resolves to the
        // output's element type rather than the FB's type — without
        // this, type-driven literal casts (see `harmonizeStdFuncArgs`)
        // would synthesise `static_cast<IEC_<FB_TYPE>>(literal)`, and
        // `IEC_<FB_TYPE>` aliases don't exist (only types emit them).
        // A subscript reaches the element type (`ar[i]^` of an ARRAY OF
        // REF_TO STRING is a STRING, not `__INLINE_ARRAY_STRING`); a `^`
        // keeps it, as a declared REF_TO / POINTER TO type names its target.
        let type = this.currentScopeVarTypes.get(expr.name.toUpperCase());
        if (!type) return undefined;
        for (const step of this.accessSteps(expr)) {
          let next: string | undefined = type;
          if (step.kind === "field") {
            next = this.resolveMemberType(type, step.name);
          } else if (step.kind === "subscript") {
            next = this.ast
              ? resolveArrayElementTypeUtil(type, this.ast)
              : undefined;
          }
          if (!next) return undefined;
          type = next;
        }
        return type.toUpperCase();
      }
      case "LiteralExpression": {
        if (expr.typePrefix) return expr.typePrefix.toUpperCase();
        // Map literal types to IEC names
        switch (expr.literalType) {
          case "INT":
            return "INT";
          case "REAL":
            return "REAL";
          case "BOOL":
            return "BOOL";
          case "STRING":
            return "STRING";
          default:
            return undefined;
        }
      }
      case "UnaryExpression":
        return this.inferExprType(expr.operand);
      case "BinaryExpression": {
        // For bitwise/arithmetic ops, infer from operands
        const lt = this.inferExprType(expr.left);
        const rt = this.inferExprType(expr.right);
        // Arithmetic with a REAL or LREAL operand is real (`ps^.r + li`)
        if (
          ["+", "-", "*", "/"].includes(expr.operator) &&
          lt !== undefined &&
          rt !== undefined
        ) {
          if (lt === "LREAL" || rt === "LREAL") return "LREAL";
          if (lt === "REAL" || rt === "REAL") return "REAL";
        }
        // Prefer variable types over literal types
        if (lt && rt) {
          const lBits = getTypeBits(lt) ?? 0;
          const rBits = getTypeBits(rt) ?? 0;
          return rBits > lBits ? rt : lt;
        }
        return lt ?? rt;
      }
      case "FunctionCallExpression": {
        const fnUpper = expr.functionName.toUpperCase();
        const ownMethod = this.ownMethodCalled(expr);
        if (ownMethod) return ownMethod.returnType?.name.toUpperCase();
        // Check user-defined functions
        if (this.ast) {
          const funcDecl = this.ast.functions.find(
            (f) => f.name.toUpperCase() === fnUpper,
          );
          if (funcDecl) return funcDecl.returnType?.name.toUpperCase();
        }
        // Check conversion functions (INT_TO_REAL → REAL)
        const conv = this.stdRegistry.resolveConversion(fnUpper);
        if (conv) return conv.toType.toUpperCase();
        // Check std functions with specific return type (and TRUNC_INT)
        const std =
          this.stdRegistry.lookup(fnUpper) ?? this.typedTrunc(fnUpper);
        if (std?.specificReturnType)
          return std.specificReturnType.toUpperCase();
        if (std?.returnTypeFor && expr.arguments.length > 0) {
          const at = this.inferExprType(expr.arguments[0]!.value);
          const mapped = at && std.returnTypeFor(at.toUpperCase());
          if (mapped === "LINT" && this.truncToDint(expr)) return "DINT";
          if (mapped) return mapped;
        }
        // For generic functions returning same type as first param, infer from first arg
        if (std?.returnMatchesFirstParam && expr.arguments.length > 0) {
          return this.inferExprType(expr.arguments[0]!.value);
        }
        return undefined;
      }
      case "MethodCallExpression": {
        // Resolve object type → find FB declaration → find method → return type
        if (expr.object.kind === "VariableExpression") {
          const objType = this.currentScopeVarTypes.get(
            expr.object.name.toUpperCase(),
          );
          if (objType && this.ast) {
            const fb = blockNamed(this.ast, objType.toUpperCase());
            if (fb) {
              const method = fb.methods.find(
                (m) => m.name.toUpperCase() === expr.methodName.toUpperCase(),
              );
              if (method?.returnType) {
                return method.returnType.name.toUpperCase();
              }
            }
          }
        }
        return undefined;
      }
      case "ParenthesizedExpression":
        return this.inferExprType(expr.expression);
      default:
        return undefined;
    }
  }

  /**
   * Extract ordered parameter types from a user-defined function declaration.
   * Returns undefined if function not found.
   */
  private getParamTypes(funcName: string): string[] | undefined {
    if (!this.ast) return undefined;
    const nameUpper = funcName.toUpperCase();
    const funcDecl = this.ast.functions.find(
      (f) => f.name.toUpperCase() === nameUpper,
    );
    if (!funcDecl) return undefined;
    const types: string[] = [];
    for (const block of funcDecl.varBlocks) {
      if (
        block.blockType === "VAR_INPUT" ||
        block.blockType === "VAR_IN_OUT" ||
        block.blockType === "VAR_OUTPUT"
      ) {
        for (const decl of block.declarations) {
          for (let i = 0; i < decl.names.length; i++) {
            // A POINTER TO or reference parameter takes no elementary cast.
            types.push(
              (decl.type.referenceKind ?? "none") === "none"
                ? decl.type.name.toUpperCase()
                : "",
            );
          }
        }
      }
    }
    return types.length > 0 ? types : undefined;
  }

  /**
   * Apply implicit widening casts to a list of argument strings for a
   * user-defined function call. Modifies `args` in place.
   */
  private coerceUserFuncArgs(
    args: string[],
    argExprs: FunctionCallExpression["arguments"],
    paramTypes: string[],
  ): void {
    const exprCount = argExprs.length;
    for (let i = 0; i < args.length && i < paramTypes.length; i++) {
      if (i >= exprCount) break; // padded temp vars have no expr to infer from
      if (argExprs[i]?.inOutTemp === true) continue; // the temp already has the parameter type
      const expr = argExprs[i]!.value;
      // So has the temporary of an in/out or output passed by copy
      if (
        expr.kind === "VariableExpression" &&
        this.globalInOutTemps.has(expr)
      ) {
        continue;
      }
      const argType = this.inferExprType(expr);
      if (!argType) continue;
      const paramType = paramTypes[i]!;
      if (paramType === "" || argType === paramType) continue;
      // Bare literals (no typePrefix) are untyped — always castable to param type
      if (
        this.isBareLiteral(expr) ||
        this.canImplicitWiden(argType, paramType)
      ) {
        args[i] = `static_cast<${this.iecValueType(paramType)}>(${args[i]})`;
      }
    }
  }

  /**
   * `dominant`, or DINT or LINT when an untyped integer literal lies outside
   * it (`LIMIT(0, w + 1, 100000)` with a WORD `w`), so the value is kept; the
   * mixed-type overloads then compare in the common type.
   */
  private literalHoldingType(expr: Expression, dominant: string): string {
    const range = INTEGER_RANGES[dominant];
    const inner = expr.kind === "UnaryExpression" ? expr.operand : expr;
    if (
      range === undefined ||
      inner.kind !== "LiteralExpression" ||
      inner.literalType !== "INT"
    ) {
      return dominant;
    }
    const raw = exactIntegerLiteralValue(inner.rawValue);
    if (raw === undefined) return dominant;
    const value =
      expr.kind === "UnaryExpression" && expr.operator === "-" ? -raw : raw;
    const [min, max] = range;
    if (value >= min && value <= max) return dominant;
    const holds = (t: string): boolean => {
      const [tMin, tMax] = INTEGER_RANGES[t]!;
      return tMin <= min && tMax >= max && value >= tMin && value <= tMax;
    };
    return ["DINT", "LINT"].find(holds) ?? dominant;
  }

  /** Returns true if expr is a bare literal (no typePrefix), possibly negated */
  private isBareLiteral(expr: Expression): boolean {
    const inner = expr.kind === "UnaryExpression" ? expr.operand : expr;
    return inner.kind === "LiteralExpression" && !inner.typePrefix;
  }

  /** A STRING or WSTRING literal wider than the default 254, in parentheses too. */
  private longStringLiteral(expr: Expression): LiteralExpression | undefined {
    let inner = expr;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    return inner.kind === "LiteralExpression" &&
      (stringLiteralLength(inner) ?? 0) > 254
      ? inner
      : undefined;
  }

  /**
   * Scale the argument of a `TO_*` conversion when a temporal type is on
   * either side of it.
   *
   * Why this lives in codegen and not in the runtime: the long forms
   * (`IEC_LTIME`, `IEC_LTOD`, `IEC_LDT`, `IEC_LDATE`) are all
   * `IECVar<int64_t>`, the type of LINT, so `TO_LDT(nanoseconds)` cannot be
   * told from `TO_LDT(anLdt)` at run time; the IEC type label survives only
   * here.
   *
   * The units are CODESYS's, which is what the IEC libraries we ship are
   * written against. From its documentation: DATE, DT and TOD are held in a
   * 32-bit DWORD with a 1970-01-01 epoch, at SECONDS resolution for DATE and
   * DT and MILLISECONDS for TOD; TIME is 32-bit milliseconds; and the 64-bit
   * LDATE / LDT / LTOD / LTIME are all nanoseconds. Its own examples pin this
   * down: `DT_TO_DINT(DT#2019-9-1-12:0:0.0)` = 1567339200 (seconds),
   * `DATE_TO_DINT(D#1970-1-2)` = 86400 (seconds, NOT 1 day — the prose on
   * that page says "days" and is wrong, the example is right), and
   * `TOD_TO_DINT(TOD#12:0:0)` = 43200000 (milliseconds).
   *
   * Getting this wrong is not a cosmetic scaling error. Milliseconds since
   * the epoch overflow a DWORD every ~49.7 days, so the result comes back
   * aliased rather than merely a factor of 1000 out, and CODESYS's documented
   * DT range (to 2106) only holds when the unit is seconds. See DOPE-618.
   */
  private temporalConversionUnit(
    typeUpper: string,
  ): TemporalUnitInfo | undefined {
    return TEMPORAL_CONVERSION_UNITS.get(typeUpper);
  }

  /**
   * Temporal SOURCE, numeric target: internal representation → CODESYS unit.
   */
  private wrapTemporalArgForNumericConversion(
    argExpr: string,
    fromTypeUpper: string,
    toTypeUpper: string,
  ): string {
    // STRING targets need a separate format pipeline, not a scale.
    if (!NUMERIC_OR_BIT_CONVERSION_TARGETS.has(toTypeUpper)) {
      return argExpr;
    }
    const unit = this.temporalConversionUnit(fromTypeUpper);
    if (!unit) return argExpr;
    if (unit.toUnit === undefined) return argExpr;
    // An LDATE literal is a raw day count: DATE_TO_NS takes the LDATE.
    return fromTypeUpper === "LDATE"
      ? `${unit.toUnit}(IEC_LDATE(${argExpr}))`
      : `${unit.toUnit}(${argExpr})`;
  }

  /**
   * Numeric SOURCE, temporal target: CODESYS unit → internal representation.
   *
   * The mirror of the above, and it has to move with it: OSCAT round-trips
   * through both in a single expression — `DWORD_TO_DT(DT_TO_DWORD(mez) -
   * 7200)` in DCF77, for one — so a fix to one direction alone would leave
   * those worse off than before.
   */
  private wrapNumericArgForTemporalConversion(
    argExpr: string,
    fromTypeUpper: string,
    toTypeUpper: string,
  ): string {
    // Only a genuinely numeric source. A temporal source is a
    // temporal→temporal conversion, which is a semantic question (does
    // DT_TO_DATE truncate to the day?) rather than a unit one, and is left
    // alone here.
    if (!NUMERIC_OR_BIT_CONVERSION_TARGETS.has(fromTypeUpper)) {
      return argExpr;
    }
    const unit = this.temporalConversionUnit(toTypeUpper);
    if (!unit) return argExpr;
    return unit.fromUnit === undefined
      ? argExpr
      : `${unit.fromUnit}(${argExpr})`;
  }

  /**
   * Apply whichever of the two directions fits this conversion.
   *
   * Branches on which side is temporal rather than on whether the first call
   * changed the string. A row whose scaling is a legitimate no-op — the `L`
   * variants are exactly that shape — returns its argument untouched, so a
   * value comparison cannot distinguish "this direction did not apply" from
   * "it applied and had nothing to do", and would fall through to the other
   * direction on a correct answer.
   *
   * That fall-through is harmless today because
   * `NUMERIC_OR_BIT_CONVERSION_TARGETS` and `TEMPORAL_CONVERSION_UNITS` are
   * disjoint, so the second guard rejects what the first already handled. But
   * that is a property of two separate tables agreeing, and this reads the
   * question directly instead of relying on it.
   */
  private scaleConversionArg(
    argExpr: string,
    fromTypeUpper: string,
    toTypeUpper: string,
  ): string {
    const between = longTemporalConversion(argExpr, fromTypeUpper, toTypeUpper);
    if (between !== undefined) return between;
    // A CHAR converts to a number by its Windows-1252 code (0..255).
    if (
      fromTypeUpper === "CHAR" &&
      NUMERIC_OR_BIT_CONVERSION_TARGETS.has(toTypeUpper)
    ) {
      return `static_cast<uint8_t>(iec_unwrap(${argExpr}))`;
    }
    if (TEMPORAL_CONVERSION_UNITS.has(fromTypeUpper)) {
      return this.wrapTemporalArgForNumericConversion(
        argExpr,
        fromTypeUpper,
        toTypeUpper,
      );
    }
    if (TEMPORAL_CONVERSION_UNITS.has(toTypeUpper)) {
      return this.wrapNumericArgForTemporalConversion(
        argExpr,
        fromTypeUpper,
        toTypeUpper,
      );
    }
    return argExpr;
  }

  /**
   * SHL/SHR/ROL/ROR of a computed bit string (`ROL(w AND 16#FF, 4)`): C++
   * promotes it to int, so it is passed as its bit-string type, which picks
   * the width the shift or rotation works in.
   */
  private castComputedShiftOperand(
    args: string[],
    expr: FunctionCallExpression,
    name: string,
  ): void {
    const upper = name.toUpperCase();
    if (!["SHL", "SHR", "ROL", "ROR"].includes(upper)) return;
    const named = expr.arguments.findIndex(
      (a) => a.name?.toUpperCase() === "IN",
    );
    const i =
      named >= 0
        ? named
        : expr.arguments.findIndex(
            (a) => !isEnEnoArgument(a) && a.name === undefined,
          );
    const arg = expr.arguments[i];
    if (arg === undefined) return;
    // An untyped constant shifted into a 64-bit target: as an LWORD (zero fill), then stored
    if (expr.constantShiftType !== undefined) {
      args[i] = `static_cast<LWORD_t>(${args[i]})`;
      return;
    }
    // An untyped constant rotated in its target's width
    if (expr.rotateWidth !== undefined) {
      args[i] =
        `static_cast<IEC_${expr.rotateWidth}>(static_cast<${expr.rotateWidth}_t>(${args[i]}))`;
      return;
    }
    const type = this.elementaryAliasBase(this.inferExprType(arg.value));
    // ROL/ROR of a signed integer: rotated as the bit string of its width
    const rotated = type !== undefined ? SIGNED_BIT_STRING[type] : undefined;
    if ((upper === "ROL" || upper === "ROR") && rotated !== undefined) {
      args[i] =
        `static_cast<IEC_${rotated}>(static_cast<${rotated}_t>(${args[i]}))`;
      return;
    }
    // Only an operator result is promoted; a call returns its own type
    if (
      ![
        "BinaryExpression",
        "UnaryExpression",
        "ParenthesizedExpression",
      ].includes(arg.value.kind) ||
      type === undefined ||
      !["BYTE", "WORD", "DWORD", "LWORD"].includes(type)
    ) {
      return;
    }
    args[i] = `static_cast<${this.iecValueType(type)}>(${args[i]})`;
  }

  /**
   * AND/OR/XOR whose arguments are of different integer or bit-string types:
   * every argument is passed as the call's type, which the checker gave as the
   * infix form's (a signed and an unsigned one widen). True when cast.
   */
  private castBitwiseCallArgs(
    args: string[],
    expr: FunctionCallExpression,
    name: string,
  ): boolean {
    if (!["AND", "OR", "XOR"].includes(name.toUpperCase())) return false;
    const type = expr.resolvedType;
    const rawTypeName =
      type?.typeKind === "elementary"
        ? typeNameUtil(type).toUpperCase()
        : (expr.enumResultBase?.toUpperCase() ?? "");
    const typeName = this.elementaryAliasBase(rawTypeName) ?? rawTypeName;
    if (
      INTEGER_RANGES[typeName] === undefined &&
      !["BYTE", "WORD", "DWORD", "LWORD"].includes(typeName)
    ) {
      return false;
    }
    // Literals adapt (harmonizeStdFuncArgs): only the typed arguments decide
    const values = expr.arguments.map((a) =>
      isEnEnoArgument(a) || this.isBareLiteral(a.value)
        ? undefined
        : this.inferExprType(a.value),
    );
    const typed = values.filter((t): t is string => t !== undefined);
    if (typed.every((t) => t === typeName)) return false;
    expr.arguments.forEach((a, i) => {
      if (isEnEnoArgument(a) || a.isOutput) return;
      args[i] = `static_cast<${this.iecValueType(typeName)}>(${args[i]})`;
    });
    return true;
  }

  /**
   * For std-lib template functions (like LIMIT, MAX, MIN) where all params
   * share the same generic constraint, harmonize argument types so C++ template
   * deduction succeeds. Casts literals to the dominant variable type, or widens
   * all args to the widest type if variables differ.
   */
  /**
   * SEL or MUX inputs of a date or time and of its long form (`TIME` and
   * `LTIME`): the short ones are passed as the long type, which holds them
   * (Ed. 3 implicit conversion), so the C++ inputs have one type.
   */
  private widenTemporalInputs(
    args: string[],
    expr: FunctionCallExpression,
  ): void {
    const selector = expr.arguments.findIndex(
      (a) =>
        !isEnEnoArgument(a) &&
        (a.name === undefined || /^(G|K)$/i.test(a.name)),
    );
    const inputs: Array<{ index: number; type: string | undefined }> = [];
    expr.arguments.forEach((a, index) => {
      if (index === selector || isEnEnoArgument(a)) return;
      const t = this.elementaryAliasBase(this.inferExprType(a.value));
      inputs.push({
        index,
        type: t !== undefined ? (SHORT_TEMPORAL[t] ?? t) : t,
      });
    });
    const types = new Set(inputs.map((i) => i.type));
    for (const { index, type } of inputs) {
      const long = type !== undefined ? LONG_TEMPORAL_OF[type] : undefined;
      if (long !== undefined && types.has(long)) {
        args[index] = `static_cast<${this.iecValueType(long)}>(${args[index]})`;
      }
    }
  }

  /**
   * MUX inputs of integer types of different widths, each passed at the
   * widest: the runtime takes the first two inputs' type for the result.
   */
  private widenMuxInputs(args: string[], expr: FunctionCallExpression): void {
    const all = expr.arguments;
    if (all.some((a) => a.name !== undefined || isEnEnoArgument(a))) return;
    if (all.some((a) => a.value.integerAddress === true)) return;
    // A bare literal at the type that holds it (C++ gives `1` int, a wider one long)
    const types = all.slice(1).map((a) => {
      const t = (
        this.xwordNumberBalance(a.value) ?? this.inferExprType(a.value)
      )?.toUpperCase();
      return t !== undefined && this.isBareLiteral(a.value)
        ? this.literalHoldingType(a.value, t)
        : t;
    });
    if (
      types.length < 2 ||
      types.some(
        (t) =>
          t === undefined ||
          (getTypeCategory(t) !== "SINT" && getTypeCategory(t) !== "UINT"),
      ) ||
      new Set(types).size === 1
    ) {
      return;
    }
    let widest = types[0]!;
    for (const t of types) {
      if ((getTypeBits(t!) ?? 0) > (getTypeBits(widest) ?? 0)) widest = t!;
    }
    // Bare literals C++ holds in one int already
    if (
      all.slice(1).every((a) => this.isBareLiteral(a.value)) &&
      (getTypeBits(widest) ?? 0) <= 32
    ) {
      return;
    }
    // A type the widest does not hold: one of its width, or a signed one beside an unsigned widest
    if (
      types.some(
        (t) =>
          t !== widest &&
          (getTypeBits(t!) === getTypeBits(widest) ||
            (getTypeCategory(t!) === "SINT" &&
              getTypeCategory(widest) === "UINT")),
      )
    ) {
      return;
    }
    for (let i = 1; i < args.length; i++) {
      if (types[i - 1] !== widest) {
        args[i] = `static_cast<${this.iecValueType(widest)}>(${args[i]})`;
      }
    }
  }

  /** `xw * 2` (`xw : __XWORD`): the type a generic selection balances it as. */
  private xwordNumberBalance(e: Expression): string | undefined {
    while (e.kind === "ParenthesizedExpression") e = e.expression;
    return e.kind === "BinaryExpression" ? e.xwordNumberBalance : undefined;
  }

  private harmonizeStdFuncArgs(
    args: string[],
    argExprs: FunctionCallExpression["arguments"],
    stdFunc: { name: string; params: Array<{ constraint: string }> },
  ): void {
    // Only harmonize when all params share the same generic constraint
    if (stdFunc.params.length === 0) return;
    const firstConstraint = stdFunc.params[0]!.constraint;
    if (firstConstraint === "specific" || firstConstraint === "BOOL") return;
    const allSame = stdFunc.params.every(
      (p) => p.constraint === firstConstraint,
    );
    // EXPT (ANY_REAL, ANY_NUM) is harmonized as one generic: its literals keep their casts
    const name = stdFunc.name.toUpperCase();
    if (!allSame && name !== "EXPT") return;
    // Only these have runtime overloads taking arguments of different types
    const mixedOverloads =
      MIXED_TYPE_STD_FUNCTIONS.has(name) ||
      ((name === "MAX" || name === "MIN") &&
        stripEnEno([...argExprs]).length === 2);

    // Infer types for all arguments; a generic result left unrefined (ANY)
    // names no C++ type.
    const argTypes: (string | undefined)[] = argExprs.map((a) => {
      // An address lowered to its integer value takes that type
      if (a.value.addressInto !== undefined) return a.value.addressInto;
      const balance = this.xwordNumberBalance(a.value);
      if (balance !== undefined) return balance;
      const t = this.inferExprType(a.value);
      return t !== undefined && t.startsWith("ANY") ? undefined : t;
    });

    // A lowered address is a raw integer: as the IECVar its type names, T deduces
    argExprs.forEach((a, i) => {
      const into = a.value.addressInto;
      if (into !== undefined && args[i] !== undefined) {
        args[i] = `static_cast<${this.iecValueType(into)}>(${args[i]})`;
      }
    });

    // Separate variable types from literal types
    const varTypes: string[] = [];
    const literalIndices: number[] = [];
    for (let i = 0; i < argExprs.length && i < args.length; i++) {
      const expr = argExprs[i]!.value;
      const t = argTypes[i];
      if (!t) continue;
      if (
        expr.kind === "LiteralExpression" ||
        (expr.kind === "UnaryExpression" &&
          expr.operand.kind === "LiteralExpression")
      ) {
        literalIndices.push(i);
      } else {
        varTypes.push(t);
      }
    }

    // Find dominant type from variable types, or from literal types if all args are literals
    let dominant: string;
    if (varTypes.length === 0) {
      // All literals — pick the widest literal type as dominant
      const litTypes = literalIndices
        .map((i) => argTypes[i])
        .filter((t): t is string => !!t);
      if (litTypes.length === 0) return;
      dominant = litTypes[0]!;
      for (let i = 1; i < litTypes.length; i++) {
        const bits1 = getTypeBits(dominant) ?? 0;
        const bits2 = getTypeBits(litTypes[i]!) ?? 0;
        if (bits2 > bits1) dominant = litTypes[i]!;
      }
    } else {
      // Find dominant type: if all var types agree, use that; otherwise pick widest
      dominant = varTypes[0]!;
      for (let i = 1; i < varTypes.length; i++) {
        if (varTypes[i] !== dominant) {
          // Pick wider type
          const bits1 = getTypeBits(dominant) ?? 0;
          const bits2 = getTypeBits(varTypes[i]!) ?? 0;
          if (bits2 > bits1) dominant = varTypes[i]!;
        }
      }
    }

    // Cast literals to dominant type.
    // Bare literals (no typePrefix) are untyped — castable to dominant unless
    // this would narrow a REAL/LREAL literal to an integer type (losing
    // precision).  When the call also carries a variable argument we must
    // ALWAYS wrap bare literals: the variable side is an `IECVar<T>` but a
    // bare literal lowers to a raw `int`/`double`, so C++ template deduction
    // sees conflicting `T`s (`IECVar<int>` vs `int`) even when both share
    // the same IEC type name on our side.
    for (const i of literalIndices) {
      const litType = argTypes[i];
      if (!litType) continue;
      const expr = argExprs[i]!.value;
      const litCat = getTypeCategory(litType);
      const domCat = getTypeCategory(dominant);
      // Never narrow a REAL literal to integer — that truncates (e.g. 1.5 → 1)
      if (litCat === "REAL" && domCat !== "REAL" && this.isBareLiteral(expr)) {
        continue;
      }
      // Bare literal paired with at least one IEC variable: cast even when
      // the inferred IEC type matches `dominant`, to lift raw C++ literals
      // into the IECVar<> template space.
      if (this.isBareLiteral(expr) && varTypes.length > 0) {
        // A long STRING literal is sized to itself: IEC_STRING is 254
        const sized = this.longStringLiteral(expr);
        if (sized !== undefined) {
          args[i] = stringLiteralValue(sized, args[i]!);
          continue;
        }
        let fit = mixedOverloads
          ? this.literalHoldingType(expr, dominant)
          : dominant;
        // A negative constant beside ULINT or LWORD: a LINT, compared by value
        if (
          COMPARISON_STD_FUNCTIONS.has(name) &&
          (fit === "ULINT" || fit === "LWORD") &&
          expr.kind === "UnaryExpression" &&
          expr.operator === "-"
        ) {
          fit = "LINT";
        }
        args[i] = `static_cast<${this.iecValueType(fit)}>(${args[i]})`;
        continue;
      }
      if (litType === dominant) continue;
      if (
        this.isBareLiteral(expr) ||
        this.canImplicitWiden(litType, dominant)
      ) {
        args[i] = `static_cast<${this.iecValueType(dominant)}>(${args[i]})`;
      }
    }

    // Cast variable args that need widening to dominant type
    for (let i = 0; i < args.length && i < argExprs.length; i++) {
      if (literalIndices.includes(i)) continue;
      const t = argTypes[i];
      // GT, GE, EQ, LE, LT and NE compare a signed and an unsigned integer by value
      if (
        t !== undefined &&
        COMPARISON_STD_FUNCTIONS.has(name) &&
        mixesSign(t, dominant)
      ) {
        continue;
      }
      if (t && t !== dominant && this.canImplicitWiden(t, dominant)) {
        args[i] = `static_cast<${this.iecValueType(dominant)}>(${args[i]})`;
      }
    }

    // `p^` is the raw value a POINTER TO reaches (`short&`), not an IECVar<T>:
    // beside another argument it is passed as IEC_<dominant> so T deduces.
    if (!mixedOverloads && name !== "EXPT" && args.length > 1) {
      for (let i = 0; i < args.length && i < argExprs.length; i++) {
        const value = argExprs[i]!.value;
        if (
          argTypes[i] === dominant &&
          !isEnEnoArgument(argExprs[i]!) &&
          value.kind === "VariableExpression" &&
          endsWithDereference(value) &&
          getTypeCategory(dominant) !== undefined
        ) {
          args[i] = `static_cast<${this.iecValueType(dominant)}>(${args[i]})`;
        }
      }
    }

    // A computed integer is a raw C++ number: beside a variable (an IECVar<T>)
    // the template would not deduce, so it is passed as IEC_<dominant> there.
    // EXPT takes its operands at different types already.
    if (
      mixedOverloads ||
      name === "EXPT" ||
      INTEGER_RANGES[dominant] === undefined
    ) {
      return;
    }
    // A variable is an IECVar<T>; so is a literal cast to IEC_<T> above where
    // the two arguments deduce one T (`MOD(a + 1, 5)`, `AND(d + 1, -2)`).
    const pair = stripEnEno([...argExprs]).length === 2;
    const isVariable = argExprs.map(
      (a, i) =>
        !isEnEnoArgument(a) &&
        (a.value.kind === "VariableExpression" ||
          (pair &&
            literalIndices.includes(i) &&
            (args[i] ?? "").startsWith("static_cast<IEC_"))),
    );
    for (let i = 0; i < args.length && i < argExprs.length; i++) {
      if (
        argTypes[i] === dominant &&
        !literalIndices.includes(i) &&
        COMPUTED_ARGUMENT_KINDS.has(argExprs[i]!.value.kind) &&
        isVariable.some((v, j) => v && j !== i)
      ) {
        args[i] = `static_cast<${this.iecValueType(dominant)}>(${args[i]})`;
      }
    }
  }

  /**
   * `code` wrapped as `IEC_REAL(...)` / `IEC_LREAL(...)` when `arg` checked
   * as REAL / LREAL (codegen emits REAL literals and expressions as double).
   */
  private atRealType(code: string, arg: Expression | undefined): string {
    const t = arg?.resolvedType;
    const tn = t && "name" in t ? (t.name as string).toUpperCase() : undefined;
    return tn === "REAL" || tn === "LREAL" ? `IEC_${tn}(${code})` : code;
  }

  /**
   * A TRUNC of an LREAL the checker typed DINT (the feature trunc_dint):
   * lowered to TRUNC_DINT, as TRUNC itself returns LINT for an LREAL.
   */
  private truncToDint(expr: FunctionCallExpression): boolean {
    const t = expr.resolvedType;
    const arg = expr.arguments[0]?.value.resolvedType;
    return (
      t !== undefined &&
      "name" in t &&
      t.name === "DINT" &&
      arg !== undefined &&
      "name" in arg &&
      arg.name === "LREAL"
    );
  }

  /**
   * The typed truncation `nameUpper` names (TRUNC_INT, REAL_TRUNC_INT),
   * unless a user or library function of that name shadows it.
   */
  private typedTrunc(nameUpper: string): StdFunctionDescriptor | undefined {
    const own = this.ast?.functions.some(
      (f) => f.name.toUpperCase() === nameUpper,
    );
    if (own === true) return undefined;
    if (this._symbolTables?.lookupFunction(nameUpper) !== undefined) {
      return undefined;
    }
    return this.stdRegistry.resolveTypedTrunc(nameUpper);
  }

  /**
   * Generate C++ for a function call expression.
   * Handles: dotted method calls (THIS.method, SUPER.method, instance.method),
   * standard functions, *_TO_* conversions, DELETE->DELETE_STR mapping,
   * named argument reordering, and user-defined function calls.
   */
  protected generateFunctionCallExpression(
    expr: FunctionCallExpression,
  ): string {
    if (expr.anyArgument !== undefined) {
      return this.generateAnyArgument(expr, expr.anyArgument);
    }
    const defaultRootCall = this.defaultInputRootMethodCall(expr);
    if (defaultRootCall !== undefined) return defaultRootCall;
    const defaultMethod = this.defaultReceiverMethodCall(expr);
    if (defaultMethod !== undefined) return defaultMethod;
    return this.withCallTemps(() =>
      this.qualifyHiddenFunctionCall(
        expr,
        this.generateFunctionCallExpressionUnqualified(expr),
      ),
    );
  }

  /** A method call like `sub.Get()` on an input root inside a call-site default. */
  private defaultInputRootMethodCall(
    expr: FunctionCallExpression,
  ): string | undefined {
    const def = this.defaultEvalContext;
    if (
      def === undefined ||
      expr.instance !== undefined ||
      !expr.functionName.includes(".")
    ) {
      return undefined;
    }
    const dot = expr.functionName.indexOf(".");
    const root = expr.functionName.slice(0, dot).toUpperCase();
    const code = def.values.get(root);
    const ownerType = this.methodOwnerTypeName(def.valueTypes?.get(root));
    if (code === undefined || ownerType === undefined) return undefined;
    const methodName = expr.functionName.slice(dot + 1);
    const method = this.findMethodDeclaration(ownerType, methodName);
    if (method === undefined) return undefined;
    const receiver = this.isInterfaceType(ownerType)
      ? `itf_ref((${code}))`
      : `(${code})`;
    const cppName = this.methodCppName(
      ownerType,
      method.name,
      this.resolveMethodName(ownerType, methodName),
    );
    const args = this.generateMethodCallArgs(
      ownerType,
      methodName,
      expr.arguments,
      expr.sourceSpan,
      this.defaultCallContext(
        ownerType,
        code,
        def.receiver?.call?.temps ?? this.pendingCallTemps,
      ),
      expr.omittedArguments,
    );
    return `${receiver}.${cppName}(${args.join(", ")})`;
  }

  /** A METHOD of the receiver called from inside a call-site default. */
  private defaultReceiverMethodCall(
    expr: FunctionCallExpression,
  ): string | undefined {
    const def = this.defaultEvalContext;
    if (def?.receiver === undefined || expr.instance !== undefined) {
      return undefined;
    }
    let methodName: string;
    if (expr.functionName.includes(".")) {
      const dot = expr.functionName.indexOf(".");
      const prefix = expr.functionName.slice(0, dot).toUpperCase();
      if (prefix !== "THIS" && prefix !== "SUPER") return undefined;
      methodName = expr.functionName.slice(dot + 1);
    } else {
      methodName = expr.functionName;
    }
    const ownerType = def.receiver.ownerType;
    const method = this.findMethodDeclaration(ownerType, methodName);
    if (method === undefined) return undefined;
    const receiver = this.defaultReceiverCode(def.receiver);
    const cppName = this.methodCppName(
      ownerType,
      method.name,
      this.resolveMethodName(ownerType, methodName),
    );
    const args = this.generateMethodCallArgs(
      ownerType,
      methodName,
      expr.arguments,
      expr.sourceSpan,
      this.defaultCallContext(
        ownerType,
        receiver,
        def.receiver.call?.temps ?? this.pendingCallTemps,
      ),
      expr.omittedArguments,
    );
    const hidden = this.hiddenMethodOwner(ownerType, methodName);
    return hidden !== undefined
      ? `static_cast<${hidden}&>(${receiver}).${cppName}(${args.join(", ")})`
      : `${receiver}.${cppName}(${args.join(", ")})`;
  }

  /** `operand` without its trailing field step, with that field's name. */
  private stripAnyLastField(
    operand: VariableExpression,
  ): { base: VariableExpression; field: string } | undefined {
    const chain = operand.accessChain;
    if (chain !== undefined && chain.length > 0) {
      const last = chain[chain.length - 1]!;
      if (last.kind !== "field") return undefined;
      const base: VariableExpression = {
        ...operand,
        fieldAccess: operand.fieldAccess.slice(0, -1),
      };
      const rest = chain.slice(0, -1);
      if (rest.length > 0) base.accessChain = rest;
      else delete base.accessChain;
      delete base.namedBitIndex;
      delete base.resolvedType;
      return { base, field: last.name };
    }
    const last = operand.fieldAccess[operand.fieldAccess.length - 1];
    if (last === undefined || operand.isDereference) return undefined;
    const base: VariableExpression = {
      ...operand,
      fieldAccess: operand.fieldAccess.slice(0, -1),
    };
    delete base.namedBitIndex;
    delete base.resolvedType;
    return { base, field: last };
  }

  /** The declared type name at the end of a codegen access path (through programs and inherited members too). */
  private anyOwnerTypeName(expr: VariableExpression): string | undefined {
    const direct = this.declaredStoreType(expr)?.name;
    if (direct !== undefined) return direct;
    const upper = expr.name.toUpperCase();
    let root: AccessType | undefined;
    if (upper === "THIS" && this.currentFBName !== undefined) {
      root = { name: this.currentFBName, referenceKind: "none" };
    } else if (upper === "SUPER" && this.currentFBExtends !== undefined) {
      root = { name: this.currentFBExtends, referenceKind: "none" };
    } else {
      const inherited = this.inheritedMemberTypeName(upper);
      const program =
        this.reachedProgramNamed(expr.name) ??
        (this.knownProgramTypes.has(upper)
          ? (this.ast?.programs.find((p) => p.name.toUpperCase() === upper)
              ?.name ?? upper)
          : undefined);
      root =
        this.currentScopeVarTypeRefs.get(upper) ??
        this.globalVarTypeRef(upper) ??
        this.namespaceGlobalTypeRef(upper) ??
        (inherited !== undefined
          ? { name: inherited, referenceKind: "none" }
          : undefined) ??
        (program !== undefined
          ? { name: program, referenceKind: "none" }
          : undefined);
    }
    if (root === undefined) return undefined;
    if (
      expr.fieldAccess.length === 0 &&
      expr.subscripts.length === 0 &&
      !expr.isDereference &&
      (expr.accessChain?.length ?? 0) === 0
    ) {
      return root.name;
    }
    return resolveAccessType(root, expr, this.accessLookup)?.name;
  }

  /** The descriptor of a BIT, a BIT member, an ARRAY[*] view or a REF_TO variable. */
  private generateAnySpecialDescriptor(
    operand: VariableExpression,
    any: AnyArgument,
    expr: FunctionCallExpression,
  ): string | undefined {
    if (any.descriptor === "bit") {
      const stripped = this.stripAnyLastField(operand);
      const field = stripped?.field;
      const bit =
        field === undefined
          ? undefined
          : this.bitIndexCode(
              field,
              operand.namedBitIndex === true || !/^\d+$/.test(field),
            );
      if (stripped === undefined || bit === undefined) {
        throw new Error(
          `Internal error: argument '${any.input}' of '${any.callee}' is not a bit access`,
        );
      }
      const storage = this.addressedOperand(
        stripped.base,
        `The address passed to ANY input '${any.input}'`,
        expr,
      );
      return `strucpp::iec_any_bit(${storage}, ${bit})`;
    }
    if (any.descriptor === "bitMember") {
      const stripped = this.stripAnyLastField(operand);
      const ownerType =
        stripped === undefined
          ? undefined
          : this.anyOwnerTypeName(stripped.base);
      const member =
        stripped === undefined || ownerType === undefined
          ? undefined
          : this.bitMemberPath(ownerType, stripped.field);
      if (stripped === undefined || member === undefined) {
        const generated = this.generateExpression(operand);
        const match = /^(.*\.bits_\d+_)\.[A-Za-z_][A-Za-z0-9_]*$/.exec(
          generated,
        );
        if (match === null) {
          throw new Error(
            `Internal error: argument '${any.input}' of '${any.callee}' has no BIT member path`,
          );
        }
        return `strucpp::iec_any_bit(${match[1]}, 0)`;
      }
      const dot = member.lastIndexOf(".");
      const run = dot < 0 ? member : member.slice(0, dot);
      const storage = this.addressedOperand(
        stripped.base,
        `The address passed to ANY input '${any.input}'`,
        expr,
      );
      return `strucpp::iec_any_bit((${storage}).${run}, 0)`;
    }
    if (any.descriptor === "arrayView") {
      return `strucpp::iec_any_view(${this.generateExpression(operand)})`;
    }
    if (any.descriptor === "refTo") {
      const deref: VariableExpression = {
        ...operand,
        accessChain: [
          ...this.accessSteps(operand),
          { kind: "dereference" as const },
        ],
      };
      delete deref.resolvedType;
      const target = this.addressedOperand(
        deref,
        `The address passed to ANY input '${any.input}'`,
        expr,
      );
      if (any.typeClass === undefined) {
        throw new Error(
          `Internal error: argument '${any.input}' of '${any.callee}' has no type class`,
        );
      }
      return `strucpp::iec_any(${TYPE_CLASS_NAME}::${any.typeClass}, ${target})`;
    }
    return undefined;
  }

  /**
   * The `__SYSTEM.AnyType` descriptor of a variable bound to an ANY input
   * (any-inputs.ts): its type class, address and size (iec_any.hpp). A
   * descriptor is passed on as it is. An argument without a type class did not
   * pass the checker: loud rather than a silent TYPE_NONE.
   */
  private generateAnyArgument(
    expr: FunctionCallExpression,
    any: AnyArgument,
  ): string {
    const operand = expr.arguments[0]!.value;
    let inner = operand;
    while (inner.kind === "ParenthesizedExpression") {
      inner = inner.expression;
    }
    if (inner.kind === "VariableExpression" && any.descriptor !== undefined) {
      const special = this.generateAnySpecialDescriptor(inner, any, expr);
      if (special !== undefined) return special;
    }
    // The variable is described at its storage, as ADR takes it, not a copy
    // (a shared global's `g->value`, a REFERENCE TO's referent)
    const shared =
      operand.kind === "VariableExpression" &&
      !operand.isDereference &&
      (this.programExternals.has(operand.name.toUpperCase()) ||
        this.isLockedSharedReference(operand.name.toUpperCase()) ||
        this.sharedMemberReference(operand) !== undefined);
    const value =
      operand.kind !== "VariableExpression"
        ? this.generateExpression(operand)
        : this.addressedOperand(
            operand,
            shared ? `The address passed to ANY input '${any.input}'` : "ADR",
            expr,
          );
    if (any.forward === true) return value;
    // The checker gives every argument it accepts a type class
    if (any.typeClass === undefined) {
      throw new Error(
        `Internal error: argument '${any.input}' of '${any.callee}' has no type class`,
      );
    }
    return `strucpp::iec_any(${TYPE_CLASS_NAME}::${any.typeClass}, ${value})`;
  }

  /**
   * A FUNCTION or standard function called where a variable of its name (a
   * local, parameter or member, in any case) hides it in the C++ scope: the
   * call is qualified by the namespace the function lives in.
   */
  private qualifyHiddenFunctionCall(
    expr: FunctionCallExpression,
    call: string,
  ): string {
    const name = expr.functionName;
    if (expr.instance !== undefined || name.includes(".")) return call;
    const upper = name.toUpperCase();
    const hidden =
      this.currentScopeVarTypes.has(upper) ||
      this.inheritedMemberTypeName(upper) !== undefined;
    if (!hidden) return call;
    if (this.getFBInvocationType(name, undefined) !== undefined) return call;
    if (this.ownMethodCalled(expr) !== undefined) return call;
    if (this.reachedProgramNamed(name) !== undefined) return call;
    // Only a plain call `NAME(...)`; anything else is left as generated.
    if (!/^[A-Za-z_][A-Za-z0-9_]*\(/.test(call)) return call;
    const userFunction =
      this.ast?.functions.some((f) => f.name.toUpperCase() === upper) === true;
    const runtime =
      !userFunction &&
      this.libraryFunctionDeclaration(upper) === undefined &&
      (this.stdRegistry.lookup(upper) !== undefined ||
        this.stdRegistry.resolveConversion(upper) !== undefined ||
        this.typedTrunc(upper) !== undefined);
    const ns = runtime
      ? "strucpp"
      : this.projectModel
        ? getProjectNamespace(this.projectModel)
        : "strucpp";
    return `::${ns}::${call}`;
  }

  private generateFunctionCallExpressionUnqualified(
    expr: FunctionCallExpression,
  ): string {
    // Handle dotted method calls: THIS.method, SUPER.method, instance.method
    if (expr.functionName.includes(".")) {
      const dotIdx = expr.functionName.indexOf(".");
      const prefix = expr.functionName.substring(0, dotIdx);
      const methodName = expr.functionName.substring(dotIdx + 1);

      // Resolve method name case from declaration
      const varType = this.currentScopeVarTypes.get(prefix.toUpperCase());
      const ownerType = this.methodOwnerTypeName(
        this.dottedCallOwnerType(prefix),
      );
      const reachedProgram = this.reachedProgramNamed(prefix);
      const prefixUpper = prefix.toUpperCase();
      const resolvedMethod = this.methodCppName(
        prefixUpper === "THIS"
          ? this.currentFBName
          : prefixUpper === "SUPER"
            ? this.currentFBExtends
            : (ownerType ?? varType ?? reachedProgram),
        methodName,
        varType
          ? this.resolveMethodName(varType, methodName)
          : reachedProgram !== undefined
            ? this.resolveMethodName(reachedProgram, methodName)
            : this.resolveMethodNameGlobal(methodName),
      );

      if (
        prefix.toUpperCase() === "THIS" ||
        prefix.toUpperCase() === this.currentProgramName?.toUpperCase()
      ) {
        // THIS.M(), or MAIN.M() inside MAIN (the only place the analyzer
        // lets a program's method be called from)
        const owner =
          ownerType ?? this.currentFBName ?? this.currentProgramName;
        const hiddenOwner = this.hiddenMethodOwner(
          this.currentFBName,
          methodName,
        );
        const method = this.findMethodDeclaration(owner, methodName);
        return this.generateOutputMethodCall(
          method,
          expr.arguments,
          () =>
            this.generateMethodCallArgs(
              ownerType,
              methodName,
              expr.arguments,
              expr.sourceSpan,
              owner !== undefined
                ? this.defaultCallContext(owner, "(*this)")
                : undefined,
              expr.omittedArguments,
            ),
          (args) =>
            hiddenOwner !== undefined
              ? `static_cast<${hiddenOwner}*>(this)->${resolvedMethod}(${args.join(", ")})`
              : `this->${resolvedMethod}(${args.join(", ")})`,
        );
      } else if (prefix.toUpperCase() === "SUPER" && this.currentFBExtends) {
        // The base implementation, non-virtually, named by the class declaring it
        const owner = this.methodDeclaringClass(
          this.currentFBExtends,
          methodName,
        );
        const method = this.findMethodDeclaration(
          this.currentFBExtends,
          methodName,
        );
        return this.generateOutputMethodCall(
          method,
          expr.arguments,
          () =>
            this.generateMethodCallArgs(
              ownerType,
              methodName,
              expr.arguments,
              expr.sourceSpan,
              this.defaultCallContext(ownerType, "(*this)"),
              expr.omittedArguments,
            ),
          (args) => `${owner}::${resolvedMethod}(${args.join(", ")})`,
        );
      } else {
        // instance.method() call; through an interface, on the instance it refers to
        const instance = (): string =>
          this.generateExpression({
            kind: "VariableExpression",
            sourceSpan: expr.sourceSpan,
            name: prefix,
            subscripts: [],
            fieldAccess: [],
            isDereference: false,
            ...(expr.globalList !== undefined
              ? { globalList: expr.globalList }
              : {}),
          });
        // `PJ.M()`: the FB's own property, read through its getter
        const ownProperty =
          varType === undefined &&
          this.rootVariableType(prefix.toUpperCase()) === undefined &&
          this.ownPropertyValueType(prefix) !== undefined
            ? this.propertyRead(
                "(*this)",
                this.currentFBName,
                this.resolvePropertyName(this.currentFBName, prefix)!,
              )
            : undefined;
        const receiver =
          ownProperty !== undefined
            ? ownerType !== undefined && this.isInterfaceType(ownerType)
              ? `itf_ref(${ownProperty})`
              : ownProperty
            : ownerType !== undefined && this.isInterfaceType(ownerType)
              ? `itf_ref(${instance()})`
              : reachedProgram !== undefined
                ? this.sharedProgramInstance(reachedProgram)
                : this.memberMangledNames.has(prefix.toUpperCase()) ||
                    this.varInstMangledNames.has(prefix.toUpperCase())
                  ? instance()
                  : this.scopeRefKind(prefix.toUpperCase()) ===
                        "reference_to" ||
                      this.isGlobalReferenceRoot(prefix.toUpperCase())
                    ? this.refTarget(instance(), prefix, expr)
                    : this.isBlockInOutInstance(prefix)
                      ? instance()
                      : this.resolveVariableBaseName(prefix);
        const defaultCall = this.defaultCallContext(ownerType, receiver);
        const callReceiver = (): string => defaultCall?.receiver ?? receiver;
        const hiddenOwner =
          ownerType === undefined
            ? undefined
            : this.isInterfaceType(ownerType)
              ? this.hiddenInterfaceMethodOwner(ownerType, methodName)
              : this.hiddenMethodOwner(ownerType, methodName);
        const method = this.findMethodDeclaration(
          ownerType ?? varType ?? reachedProgram,
          methodName,
        );
        return this.generateOutputMethodCall(
          method,
          expr.arguments,
          () =>
            this.generateMethodCallArgs(
              ownerType,
              methodName,
              expr.arguments,
              expr.sourceSpan,
              defaultCall,
              expr.omittedArguments,
            ),
          (args) =>
            hiddenOwner !== undefined
              ? `static_cast<${hiddenOwner}&>(${callReceiver()}).${resolvedMethod}(${args.join(", ")})`
              : `${callReceiver()}.${resolvedMethod}(${args.join(", ")})`,
        );
      }
    }

    const nameUpper = expr.functionName.toUpperCase();

    // SUPER^() — parent body call
    if (nameUpper === "SUPER" && this.currentFBExtends) {
      const args = expr.arguments.map((arg) =>
        this.generateExpression(arg.value),
      );
      const base = blockNamed(this.ast, this.currentFBExtends?.toUpperCase());
      const entry =
        base !== undefined && this.fbChainHasTemps(base)
          ? "__body"
          : "operator()";
      return `${this.currentFBExtends}::${entry}(${args.join(", ")})`;
    }

    // A method of the enclosing block wins, as the C++ member does.
    const ownMethod = this.ownMethodCalled(expr);
    if (ownMethod) {
      const owner = this.currentFBName ?? this.currentProgramName;
      const hiddenOwner = this.hiddenMethodOwner(
        this.currentFBName,
        expr.functionName,
      );
      const called = this.methodCppName(
        this.currentFBName ?? this.currentProgramName,
        ownMethod.name,
        expr.functionName,
      );
      return this.generateOutputMethodCall(
        ownMethod,
        expr.arguments,
        () =>
          this.generateMethodCallArgs(
            owner,
            ownMethod.name,
            expr.arguments,
            expr.sourceSpan,
            owner !== undefined
              ? this.defaultCallContext(owner, "(*this)")
              : undefined,
            expr.omittedArguments,
          ),
        (bound) =>
          hiddenOwner !== undefined
            ? `static_cast<${hiddenOwner}*>(this)->${called}(${bound.join(", ")})`
            : `${called}(${bound.join(", ")})`,
      );
    }

    // A user FUNCTION wins over an operator or standard function of its name,
    // and so does the library FUNCTION the type checker resolved the call to.
    const userFunction =
      this.ast?.functions.some((f) => f.name.toUpperCase() === nameUpper) ===
      true;
    if (!userFunction && expr.libraryFunction === undefined) {
      // A built-in operator the type checker resolved (__ISVALIDREF, XSIZEOF,
      // the query operators).
      if (expr.vendorOperator !== undefined) {
        const sizedType =
          expr.vendorOperator === "XSIZEOF"
            ? this.sizeofTypeOperand(expr.arguments[0]!.value)
            : undefined;
        if (sizedType !== undefined) {
          return `static_cast<IEC_ULINT>(${sizedType})`;
        }
        const kept = this.keepReferenceWrapper;
        // The operators take the reference or interface wrapper itself
        this.keepReferenceWrapper = true;
        const args: string[] = [];
        try {
          for (const arg of stripEnEno([...expr.arguments])) {
            if (!arg.isOutput) {
              args.push(this.generateExpression(arg.value));
            }
          }
        } finally {
          this.keepReferenceWrapper = kept;
        }
        return vendorOperatorCpp(
          expr.vendorOperator,
          args,
          expr.queryPointerAddress === true,
        );
      }
      // EQ(ADR(x), p) and the like: built as the comparison operator
      if (expr.comparisonOperator !== undefined) {
        return `(${this.generateExpression(expr.comparisonOperator)})`;
      }
      // Table 35 date and time arithmetic: built as `*`, `/`, `+` or `-`
      if (expr.durationOperator !== undefined) {
        // EN/ENO are wired around the statement
        const operands = stripEnEno(expr.arguments);
        const named = (n: string): Expression | undefined =>
          operands.find((a) => a.name?.toUpperCase() === n)?.value;
        const in1 = named("IN1") ?? operands[0]!.value;
        const right = named("IN2") ?? operands[1]!.value;
        // A long typed name given two short arguments: IN1 converted first
        const widened = expr.temporalWidenLeft;
        const left: Expression =
          widened === undefined
            ? in1
            : {
                kind: "FunctionCallExpression",
                functionName: widened,
                arguments: [
                  {
                    kind: "Argument",
                    isOutput: false,
                    value: in1,
                    sourceSpan: in1.sourceSpan,
                  },
                ],
                sourceSpan: in1.sourceSpan,
                resolvedType: ELEMENTARY_TYPES[widened.split("_TO_")[1]!]!,
              };
        const binary: BinaryExpression = {
          kind: "BinaryExpression",
          operator: expr.durationOperator,
          left,
          right,
          sourceSpan: expr.sourceSpan,
          ...(expr.resolvedType !== undefined
            ? { resolvedType: expr.resolvedType }
            : {}),
        };
        return `(${this.generateExpression(binary)})`;
      }
      // DIV_TIME(t, n) of a TIME faults on a zero divisor, as `t / n` does
      if (
        nameUpper === "DIV_TIME" &&
        expr.arguments.length === 2 &&
        expr.arguments.every((a) => a.name === undefined && !a.isOutput) &&
        !isNonZeroIntegerLiteral(expr.arguments[1]!.value) &&
        this.isTemporal32(expr.arguments[0]!.value)
      ) {
        return `iec_temporal_div(${this.generateExpression(expr.arguments[0]!.value)}, ${this.generateExpression(expr.arguments[1]!.value)}, ${this.faultSite(expr)})`;
      }
      // DIVTIME(a, b) faults when b is a zero duration
      if (
        nameUpper === "DIVTIME" &&
        expr.arguments.length === 2 &&
        expr.arguments.every((a) => a.name === undefined && !a.isOutput)
      ) {
        return `iec_divtime(${this.generateExpression(expr.arguments[0]!.value)}, ${this.generateExpression(expr.arguments[1]!.value)}, ${this.faultSite(expr)})`;
      }
      // DIV(a, b) of integers faults on a zero divisor, as `a / b` does
      if (nameUpper === "DIV" && expr.arguments.length === 2) {
        const named = (n: string): Expression | undefined =>
          expr.arguments.find((a) => a.name?.toUpperCase() === n)?.value;
        const dividend = named("IN1") ?? expr.arguments[0]!.value;
        const divisor = named("IN2") ?? expr.arguments[1]!.value;
        if (
          expr.arguments.every((a) => !a.isOutput) &&
          this.isIntegerExpression(dividend) &&
          this.isIntegerExpression(divisor) &&
          !isNonZeroIntegerLiteral(divisor)
        ) {
          return `iec_div(${this.generateExpression(dividend)}, ${this.generateExpression(divisor)}, ${this.faultSite(expr)})`;
        }
      }

      // `NOT (16#F0)` typed from its use, as `NOT 16#F0` is
      const notType = untypedNotTarget(expr);
      if (notType !== undefined) {
        return untypedNotCpp(
          notType,
          this.generateExpression(expr.arguments[0]!.value),
        );
      }
      // NOT(x) of an integer or bit string: its complement in x's type, as `NOT x`
      if (nameUpper === "NOT") {
        const operands = stripEnEno(expr.arguments);
        const operand = operands[0]?.value;
        const complement =
          operands.length === 1 && operand !== undefined
            ? this.integerComplement(operand)
            : undefined;
        if (complement !== undefined) return complement;
        if (operand !== undefined && this.uncheckedNotOperand(operand)) {
          return `strucpp::iec_not(${this.generateExpression(operand)})`;
        }
      }

      // 0. ADR(x) → &(x) (CODESYS address-of operator)
      if (nameUpper === "ADR") {
        const args = expr.arguments.map((arg) =>
          this.addressedOperand(arg.value, "ADR", expr),
        );
        return `&(${args[0] ?? ""})`;
      }

      // 0a. REF_LINK(x) → REF(x) — callable form of the REF() reference operator
      // (REF is a reserved token and can't take the graphical EN/IN/ENO call
      // form). Assigning the result to a REF_TO variable binds it.
      if (nameUpper === "REF_LINK") {
        const args = expr.arguments.map((arg) =>
          this.addressedOperand(arg.value, "REF_LINK", expr),
        );
        return `strucpp::REF(${args[0] ?? ""})`;
      }

      // 0aa. A call named REF reaches here only for an operand that is not a
      // variable (the analyzer refuses it), unless a library FUNCTION named REF
      // is called; emit a neutral value for the refused form.
      if (
        nameUpper === "REF" &&
        expr.invalidRef === true &&
        this.libraryFunctionDeclaration("REF", expr.libraryFunction) ===
          undefined &&
        this.libraryFunctions.get("REF") === undefined
      ) {
        return "0";
      }

      // 0b. LOWER_BOUND/UPPER_BOUND(arr, dim) → arr.lower_bound(dim), or the checked iec_lower_bound
      if (nameUpper === "LOWER_BOUND" || nameUpper === "UPPER_BOUND") {
        const method =
          nameUpper === "LOWER_BOUND" ? "lower_bound" : "upper_bound";
        const args = stripEnEno(expr.arguments);
        const named = (name: string): Expression | undefined =>
          args.find((a) => a.name?.toUpperCase() === name)?.value;
        const positional = (idx: number): Expression | undefined =>
          args[idx]?.name === undefined ? args[idx]?.value : undefined;
        const arr = named("ARR") ?? positional(0);
        const dim = named("DIM") ?? positional(1);
        if (args.length !== 2 || arr === undefined || dim === undefined) {
          this.codegenErrors.push({
            message: `${nameUpper} takes two arguments, the array and the dimension (ARR, DIM)`,
            line: expr.sourceSpan.startLine,
            column: expr.sourceSpan.startCol,
            ...(expr.sourceSpan.file !== undefined
              ? { file: expr.sourceSpan.file }
              : {}),
          });
          return "0";
        }
        const arrExpr = this.generateExpression(arr);
        const dimExpr = this.generateExpression(dim);
        // A literal DIM is checked against the rank; any other faults out of range
        if (dim.kind === "LiteralExpression" && dim.literalType === "INT") {
          return `${arrExpr}.${method}(${dimExpr})`;
        }
        return `strucpp::iec_${method}(${arrExpr}, ${dimExpr}, ${this.faultSite(dim)})`;
      }

      // 1. Check for *_TO_* conversion pattern (e.g., INT_TO_REAL -> TO_REAL)
      const conversion = this.stdRegistry.resolveConversion(nameUpper);
      if (conversion && expr.arguments.length >= 1) {
        // TIME_TO_STRING and the like: the canonical IEC literal (T#1h2m3s4ms)
        const text = this.temporalText(
          conversion.fromType.toUpperCase(),
          conversion.toType.toUpperCase(),
          expr.arguments[0]!.value,
        );
        if (text !== undefined) return text;
      }
      if (conversion) {
        const args = expr.arguments.map((arg, idx) => {
          const generated = this.bitConversionArg(
            arg.value,
            this.generateExpression(arg.value),
          );
          if (idx !== 0) return generated;
          // `LWORD_TO_DWORD(ADR(x))`: the address as the 64-bit integer converted
          const from = conversion.fromType.toUpperCase();
          if (
            arg.value.addressInto === undefined &&
            INTEGER_RANGES[from] !== undefined &&
            this.isAddressOperand(arg.value)
          ) {
            return this.addressAsInteger(from, generated);
          }
          // `LTIME_TO_DINT(t)` of a TIME: the argument becomes the X first
          const actual = this.temporalBase(arg.value)?.toUpperCase();
          const asFrom =
            actual !== undefined &&
            canonicalElementaryName(actual) !== canonicalElementaryName(from)
              ? longTemporalConversion(
                  generated,
                  canonicalElementaryName(actual),
                  canonicalElementaryName(from),
                )
              : undefined;
          // Type-aware unit scaling, in whichever direction applies — a
          // temporal source going to an integer, or an integer going into a
          // temporal target. See `TEMPORAL_CONVERSION_UNITS` for the units and
          // why they are CODESYS's.
          //
          // It has to happen here rather than in the runtime because the C++
          // runtime aliases every temporal type to `IECVar<int64_t>`: a `TIME`
          // and a `DATE` are literally the same type after compilation, and the
          // codegen layer is the last place that still knows which one this
          // expression is. Without it `TO_UINT(time_var)` lowers to a
          // `static_cast<uint16_t>(raw_ns)` and the user sees the low 16 bits of
          // a nanosecond count.
          return this.scaleConversionArg(
            asFrom ?? generated,
            from,
            conversion.toType.toUpperCase(),
          );
        });
        return `${conversion.cppName}(${args.join(", ")})`;
      }

      // `TO_STRING(t)` of a date/time value: its canonical IEC literal text
      if (
        (nameUpper === "TO_STRING" || nameUpper === "TO_WSTRING") &&
        expr.arguments.length === 1
      ) {
        const from = this.temporalBase(expr.arguments[0]!.value);
        const text =
          from === undefined
            ? undefined
            : this.temporalText(
                from.toUpperCase(),
                nameUpper.slice(3),
                expr.arguments[0]!.value,
              );
        if (text !== undefined) return text;
      }

      // 2. Check for standard function (may have different cppName)
      const stdFunc = this.stdRegistry.lookup(nameUpper);
      const sizedType =
        nameUpper === "SIZEOF" && expr.arguments.length === 1
          ? this.sizeofTypeOperand(expr.arguments[0]!.value)
          : undefined;
      if (sizedType !== undefined) return sizedType;
      if (stdFunc) {
        const args = expr.arguments.map((arg, idx) => {
          let generated = this.generateExpression(arg.value);
          // SIZEOF of a REFERENCE TO measures the reference: no binding needed
          if (nameUpper === "SIZEOF") generated = this.refWrapper(generated);
          if (stdFunc.isConversion) {
            generated = this.bitConversionArg(arg.value, generated);
          }
          // For the bare `TO_xxx(temporal_var)` spelling, `nameUpper` is
          // a registered std function (not a `*_TO_*` form) so the source
          // type isn't in the name — infer it from the argument's IEC
          // type and apply the same temporal→ms wrap as the conversion
          // branch above.  Conversion std functions advertise
          // `isConversion: true` and carry the target in
          // `specificReturnType`, so we have everything needed without
          // adding a new schema field.
          if (idx === 0 && stdFunc.isConversion && stdFunc.specificReturnType) {
            const fromType =
              this.temporalBase(arg.value) ?? this.inferExprType(arg.value);
            if (fromType) {
              generated = this.scaleConversionArg(
                generated,
                fromType.toUpperCase(),
                stdFunc.specificReturnType.toUpperCase(),
              );
            }
          }
          return generated;
        });
        // CHAR and WCHAR operands: CHAR ordered by its unsigned Windows-1252
        // code, and EN/ENO of a nested call not taken as operands.
        const charCall = this.charStdCall(stdFunc, expr, args);
        if (charCall !== undefined) return charCall;
        this.castComputedShiftOperand(args, expr, stdFunc.name);
        if (nameUpper === "MUX") this.widenMuxInputs(args, expr);
        if (nameUpper === "SEL" || nameUpper === "MUX") {
          this.widenTemporalInputs(args, expr);
        }
        if (!this.castBitwiseCallArgs(args, expr, stdFunc.name)) {
          this.harmonizeStdFuncArgs(args, expr.arguments, stdFunc);
        }
        // A string literal operand sized to the literal, not to the default length
        for (let i = 0; i < args.length; i++) {
          const value = expr.arguments[i]?.value;
          if (value !== undefined) {
            args[i] = stringLiteralValue(value, args[i]!);
          }
        }
        // An integer given to an ANY_REAL function is passed as an LREAL
        if (expr.integerAsLreal === true) {
          const i = expr.arguments.findIndex((a) => !isEnEnoArgument(a));
          if (i >= 0) args[i] = `::strucpp::TO_LREAL(${args[i]})`;
        }
        // TRUNC's C++ result type follows the C++ argument type, but codegen
        // emits REAL literals/expressions containing one as double.  Pass the
        // argument at its checked ST type so DINT (REAL) / LINT (LREAL) match.
        if (stdFunc.returnTypeFor && args.length > 0) {
          args[0] = this.atRealType(args[0]!, expr.arguments[0]?.value);
          if (this.truncToDint(expr)) return `TRUNC_DINT(${args.join(", ")})`;
        }
        const selector =
          nameUpper === "MUX" &&
          expr.arguments.some((a) => a.value.integerAddress === true)
            ? "strucpp::mux_address"
            : stdFunc.cppName;
        return `${selector}(${args.join(", ")})`;
      }

      // 2b. Typed truncation (TRUNC_INT, REAL_TRUNC_INT): runtime helpers of
      // the same name; the overloaded form takes its argument at its ST type.
      const typedTrunc = this.typedTrunc(nameUpper);
      if (typedTrunc) {
        const args = expr.arguments.map((arg) =>
          this.generateExpression(arg.value),
        );
        if (
          typedTrunc.params[0]?.specificType === undefined &&
          args.length > 0
        ) {
          args[0] = this.atRealType(args[0]!, expr.arguments[0]?.value);
        }
        return `${typedTrunc.cppName}(${args.join(", ")})`;
      }
    }

    // 3. Check for named arguments that may need reordering
    const hasNamedArgs =
      expr.arguments.some((arg) => arg.name !== undefined) ||
      (expr.omittedArguments !== undefined && expr.omittedArguments.length > 0);
    if (hasNamedArgs && this.ast) {
      const reordered = this.reorderNamedArguments(expr);
      if (reordered) {
        return `${expr.functionName}(${reordered.join(", ")})`;
      }
    }

    // 3b. A bare call of a method of the enclosing block or program (the
    // member call needs no prefix): bind named arguments by name.
    if (
      hasNamedArgs &&
      !this.ast?.functions.some((f) => f.name.toUpperCase() === nameUpper)
    ) {
      const method = this.findMethodDeclaration(
        this.currentFBName ?? this.currentProgramName,
        nameUpper,
      );
      if (method) {
        const owner = this.currentFBName ?? this.currentProgramName;
        const bound = this.generateMethodCallArgs(
          owner,
          nameUpper,
          expr.arguments,
          expr.sourceSpan,
          owner !== undefined
            ? this.defaultCallContext(owner, "(*this)")
            : undefined,
          expr.omittedArguments,
        );
        return `${expr.functionName}(${bound.join(", ")})`;
      }
    }

    // 4. Default: emit as-is (with output argument validation)
    // The callee: a function, or a method of the enclosing block called bare.
    const funcDecl = this.ast?.functions.find(
      (f) => f.name.toUpperCase() === nameUpper,
    );
    const calleeBlocks =
      funcDecl?.varBlocks ??
      this.libraryFunctionDeclaration(nameUpper, expr.libraryFunction)
        ?.varBlocks ??
      this.findMethodDeclaration(
        this.currentFBName ?? this.currentProgramName,
        nameUpper,
      )?.varBlocks;
    const calleeParams = calleeBlocks
      ? this.callParameterDecls(calleeBlocks)
      : undefined;
    const args = expr.arguments.map((arg, idx) => {
      const param = calleeParams?.[idx];
      return arg.inOutTemp === true && param?.blockType === "VAR_IN_OUT"
        ? this.tempInOutArgument(arg.value, param.type)
        : this.generateExpression(arg.value);
    });
    // Pad the parameters the call leaves out (outputs, defaulted inputs)
    const suppliedArgs = args.length;
    if (calleeBlocks)
      this.padOmittedArguments(args, calleeBlocks, expr.arguments);

    // Apply implicit widening casts for user-defined function args
    const paramTypes = this.getParamTypes(nameUpper);
    if (paramTypes) {
      this.coerceUserFuncArgs(args, expr.arguments, paramTypes);
    }

    // Positional arguments bound to REFERENCE TO inputs.
    if (calleeBlocks) {
      this.ltimeIntoTimeInputs(args, expr.arguments, calleeBlocks);
      const supplied = args.slice(0, suppliedArgs);
      this.bindPositionalReferenceInputs(
        supplied,
        calleeBlocks,
        expr.arguments,
      );
      args.splice(0, suppliedArgs, ...supplied);
    }

    return `${expr.functionName}(${args.join(", ")})`;
  }

  /**
   * The method of the enclosing FUNCTION_BLOCK (inherited ones included) or
   * PROGRAM a bare call `M(...)` names; an FB instance of the name is not one.
   */
  private ownMethodCalled(
    expr: FunctionCallExpression,
  ): MethodDeclaration | undefined {
    const name = expr.functionName;
    if (expr.instance || name.includes(".")) return undefined;
    if (this.getFBInvocationType(name, expr.instance) !== undefined) {
      return undefined;
    }
    return this.findMethodDeclaration(
      this.currentFBName ?? this.currentProgramName,
      name,
    );
  }

  /** The type that owns the method of a dotted call `prefix.M(...)`:
   *  THIS (or the program's own name) is the enclosing block, SUPER its base,
   *  anything else the declared type of the variable `prefix`. */
  private dottedCallOwnerType(prefix: string): string | undefined {
    const prefixUpper = prefix.toUpperCase();
    if (
      prefixUpper === "THIS" ||
      prefixUpper === this.currentProgramName?.toUpperCase()
    ) {
      return this.currentFBName ?? this.currentProgramName;
    }
    if (prefixUpper === "SUPER") return this.currentFBExtends;
    return (
      this.rootVariableType(prefixUpper) ??
      this.reachedProgramNamed(prefix) ??
      this.ownPropertyValueType(prefix)
    );
  }

  /** `PJ.M()` in the FB's own body: the plain type of its own PROPERTY `PJ`. */
  private ownPropertyValueType(name: string): string | undefined {
    return this.currentFBName !== undefined &&
      this.resolvePropertyName(this.currentFBName, name) !== undefined
      ? this.propertyValueType(this.currentFBName, name)
      : undefined;
  }

  /**
   * Reorder named arguments to match function declaration parameter order.
   * Positional args are placed first (in declaration order, skipping named slots),
   * then named args fill their declared slots. Unfilled parameters get default values.
   * Returns null if function not found in AST.
   */
  private reorderNamedArguments(expr: FunctionCallExpression): string[] | null {
    if (!this.ast) return null;

    // Find the function declaration in the AST, else in a library
    const funcDecl =
      this.ast.functions.find(
        (f) => f.name.toUpperCase() === expr.functionName.toUpperCase(),
      ) ??
      this.libraryFunctionDeclaration(expr.functionName, expr.libraryFunction);
    if (!funcDecl) return null;
    return this.bindArgumentsByName(
      funcDecl.varBlocks,
      expr.arguments,
      `function '${expr.functionName}'`,
      expr.sourceSpan,
      undefined,
      expr.omittedArguments,
    );
  }

  /** The declaration of a library function, from its manifest entry; `library` picks a shadowed one. */
  private libraryFunctionDeclaration(
    name: string,
    library?: string,
  ): FunctionDeclaration | undefined {
    const upper = name.toUpperCase();
    const key =
      library !== undefined ? `${library.toUpperCase()}:${upper}` : upper;
    const entry =
      library !== undefined
        ? this.libraryFunctionsByLibrary.get(key)
        : this.libraryFunctions.get(upper);
    if (!entry) return undefined;
    if (!this.libraryFunctionDecls.has(key)) {
      this.libraryFunctionDecls.set(
        key,
        libraryFunctionDeclaration(
          entry,
          this.libraryFunctionStringDefaults.get(entry),
        ),
      );
    }
    return this.libraryFunctionDecls.get(key);
  }

  /**
   * The POINTER TO or REF_TO type of a library FUNCTION's output `name`, which
   * the declaration built from the manifest leaves out; undefined otherwise.
   */
  private libraryOutputReferenceType(
    call: FunctionCallExpression | MethodCallExpression,
    name: string,
  ): TypeReference | undefined {
    if (call.kind !== "FunctionCallExpression") return undefined;
    const upper = name.toUpperCase();
    const param = this.libraryFunctions
      .get(call.functionName.toUpperCase())
      ?.parameters.find(
        (p) => p.direction === "output" && p.name.toUpperCase() === upper,
      );
    const kind = param?.referenceKind;
    if (param === undefined || (kind !== "pointer_to" && kind !== "ref_to")) {
      return undefined;
    }
    return {
      kind: "TypeReference",
      sourceSpan: call.sourceSpan,
      name: param.type,
      isReference: true,
      referenceKind: kind,
      ...(param.referenceChain !== undefined
        ? { referenceChain: param.referenceChain }
        : {}),
      ...(param.arrayDimensions !== undefined
        ? { arrayDimensions: param.arrayDimensions }
        : {}),
      ...(param.elementTypeName !== undefined
        ? { elementTypeName: param.elementTypeName }
        : {}),
      ...(param.elementReferenceChain !== undefined
        ? { elementReferenceChain: param.elementReferenceChain }
        : {}),
      ...(param.maxLength !== undefined ? { maxLength: param.maxLength } : {}),
      ...(param.elementMaxLength !== undefined
        ? { elementMaxLength: param.elementMaxLength }
        : {}),
    };
  }

  /**
   * Find a method's declaration on a function block, a program or an
   * interface, walking the base chain of function blocks. Undefined when the
   * type is not declared in this compilation unit (a library block).
   */
  /**
   * The type name (upper case) of the ENO an FB, its bases included, or a
   * PROGRAM declares; undefined when it has only the implicit one.
   */
  private declaredEnoType(typeName: string): string | undefined {
    const seen = new Set<string>();
    let current: string | undefined = typeName.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const upper: string = current;
      const fb = blockNamed(this.ast, upper);
      const owner =
        fb ?? this.ast?.programs.find((p) => p.name.toUpperCase() === upper);
      if (!owner) return undefined;
      for (const block of owner.varBlocks) {
        for (const decl of block.declarations) {
          if (decl.names.some((n) => n.toUpperCase() === "ENO")) {
            const plain =
              decl.type.arrayDimensions === undefined &&
              decl.type.referenceKind === "none";
            return plain ? decl.type.name.toUpperCase() : "";
          }
        }
      }
      current = fb?.extends?.toUpperCase();
    }
    return undefined;
  }

  private findMethodDeclaration(
    typeName: string | undefined,
    methodName: string,
  ): MethodDeclaration | undefined {
    if (!typeName || !this.ast) return undefined;
    const methodUpper = methodName.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = typeName.toUpperCase();
    while (current && !seen.has(current)) {
      seen.add(current);
      const fb = blockNamed(this.ast, current);
      const owner =
        fb ??
        this.ast.programs.find((p) => p.name.toUpperCase() === current) ??
        this.ast.interfaces.find((i) => i.name.toUpperCase() === current);
      if (!owner) {
        // A library FB from an archive that lists its methods, or its library base's
        const own = this.libraryMethods
          .get(current)
          ?.find((m) => m.name.toUpperCase() === methodUpper);
        if (own) return own;
        current = this.libraryFBExtends.get(current);
        continue;
      }
      const found = owner.methods.find(
        (m) => m.name.toUpperCase() === methodUpper,
      );
      if (found) return found;
      // An interface's bases: it may extend several
      if (owner.kind === "InterfaceDeclaration") {
        for (const base of owner.extends ?? []) {
          if (seen.has(base.toUpperCase())) continue;
          const inherited = this.findMethodDeclaration(base, methodName);
          if (inherited) return inherited;
        }
        return undefined;
      }
      current = fb?.extends?.toUpperCase();
    }
    return undefined;
  }

  /** The parameter declarations of a callable's blocks, in C++ parameter order. */
  private callParameterDecls(
    varBlocks: readonly VarBlock[],
  ): Array<{ type: TypeReference; blockType: string }> {
    const params: Array<{ type: TypeReference; blockType: string }> = [];
    for (const block of varBlocks) {
      if (
        block.blockType !== "VAR_INPUT" &&
        block.blockType !== "VAR_IN_OUT" &&
        block.blockType !== "VAR_OUTPUT"
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        for (let i = 0; i < decl.names.length; i++) {
          params.push({ type: decl.type, blockType: block.blockType });
        }
      }
    }
    return params;
  }

  /** A local backing array for an ARRAY[*] in-out argument whose storage must outlive the call. */
  private vlaBackingDeclaration(
    name: string,
    value: Expression,
    type: TypeShape,
  ): string {
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    const vla = VLA_TYPE_NAME.exec(type.name);
    if (
      vla !== null &&
      vla[1] === "1" &&
      inner.kind === "ArrayLiteralExpression" &&
      inner.fill !== true &&
      inner.fillRest === undefined &&
      inner.elements.length > 0
    ) {
      const elem = vla[2]!.toUpperCase();
      const element =
        elem === "STRING" || elem === "WSTRING"
          ? this.typeCodeGen.mapStructFieldTypeToCpp(
              elem,
              type.elementMaxLength,
            )
          : this.mapVarTypeToCpp(vla[2]!);
      return `Array1D<${element}, 0, ${inner.elements.length - 1}> ${name} = ${this.generateExpression(inner)};`;
    }
    return `auto ${name} = ${this.generateExpression(value)};`;
  }

  /** A temporary copy of an expression passed to a library or read-only VAR_IN_OUT. */
  private tempInOutArgument(value: Expression, type: TypeReference): string {
    if (VLA_TYPE_NAME.test(type.name) && this.pendingCallTemps !== undefined) {
      const name = `__carg_${this.tempVarCounter++}`;
      this.pendingCallTemps.push(this.vlaBackingDeclaration(name, value, type));
      return name;
    }
    const code = this.generateExpression(value);
    const cppType = this.inOutParamType(type);
    return this.callTemp(cppType, code) ?? code;
  }

  /** The declared type of a user or library FB's VAR_IN_OUT `param`, through its bases. */
  private inOutTypeRef(
    fbTypeName: string | undefined,
    param: string,
  ): TypeShape | undefined {
    const own = this.fbInOutType(fbTypeName, param);
    if (own !== undefined || fbTypeName === undefined) return own;
    const key = `${fbTypeName.toUpperCase()}.${param.toUpperCase()}`;
    const name = this.libraryFBFieldTypes.get(key);
    const shape = this.libraryFBFieldTypeRefs.get(key);
    return name === undefined ? undefined : { ...(shape ?? {}), name };
  }

  /**
   * Emit the arguments of a method call. Positional calls keep source order;
   * with a named argument they are bound to the method's parameters by name
   * and ordered as its C++ parameter list (VAR_INPUT, VAR_IN_OUT and
   * VAR_OUTPUT in declaration order). Falls back to source order when the
   * method's declaration is not in this unit.
   */
  private generateMethodCallArgs(
    ownerType: string | undefined,
    methodName: string,
    callArgs: Argument[],
    callSpan: SourceSpan,
    defaultCall?: CallDefaultContext,
    omitted?: readonly Argument[],
  ): string[] {
    const method = this.findMethodDeclaration(ownerType, methodName);
    if (
      method &&
      (callArgs.some((a) => a.name !== undefined) ||
        (omitted !== undefined && omitted.length > 0))
    ) {
      return this.bindArgumentsByName(
        method.varBlocks,
        callArgs,
        `method '${method.name}'`,
        callSpan,
        defaultCall,
        omitted,
      );
    }
    const paramDecls = method
      ? this.callParameterDecls(method.varBlocks)
      : undefined;
    const args = callArgs.map((a, i) => {
      const param = paramDecls?.[i];
      if (a.inOutTemp === true && param?.blockType === "VAR_IN_OUT") {
        return this.tempInOutArgument(a.value, param.type);
      }
      return this.generateExpression(a.value);
    });
    if (method) {
      this.ltimeIntoTimeInputs(args, callArgs, method.varBlocks);
      this.bindPositionalReferenceInputs(args, method.varBlocks, callArgs);
      this.padOmittedArguments(args, method.varBlocks, callArgs, defaultCall);
    }
    return args;
  }

  /** The first VAR_OUTPUT of a value-less METHOD: the TwinCAT/CODESYS call result. */
  private methodOutputParam(
    method: MethodDeclaration | undefined,
  ): { name: string; type: TypeReference; index: number } | undefined {
    if (method === undefined || method.returnType !== undefined) {
      return undefined;
    }
    let index = 0;
    for (const block of method.varBlocks) {
      if (
        block.blockType !== "VAR_INPUT" &&
        block.blockType !== "VAR_IN_OUT" &&
        block.blockType !== "VAR_OUTPUT"
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          if (block.blockType === "VAR_OUTPUT") {
            return { name: name.toUpperCase(), type: decl.type, index };
          }
          index++;
        }
      }
    }
    return undefined;
  }

  /**
   * Render a method call; a value-less METHOD with a VAR_OUTPUT yields its
   * first output as the expression value.
   */
  private generateOutputMethodCall(
    method: MethodDeclaration | undefined,
    callArgs: readonly Argument[],
    genArgs: () => string[],
    makeCall: (args: string[]) => string,
  ): string {
    const output = this.methodOutputParam(method);
    if (output === undefined) return makeCall(genArgs());
    const explicit = callArgs.some(
      (a) => a.isOutput && a.name?.toUpperCase() === output.name,
    );
    if (explicit) {
      const args = genArgs();
      const value = args[output.index];
      return value === undefined
        ? makeCall(args)
        : `(${makeCall(args)}, ${value})`;
    }
    const ret = `__output_ret_${this.tempVarCounter++}`;
    const cppType = this.inOutParamType(output.type);
    const declaration = `${cppType} ${ret};`;
    const frame = this.pendingCallTemps;
    if (frame !== undefined) frame.push(declaration);
    else this.emit(`${this.currentStatementIndent}${declaration}`);
    const savedOverride = this.callOutputOverride;
    const savedFrame = this.outputTempFrame;
    this.callOutputOverride = {
      param: output.name,
      expr: ret,
      varBlocks: method!.varBlocks,
    };
    this.outputTempFrame = frame;
    let args: string[];
    try {
      args = genArgs();
    } finally {
      this.callOutputOverride = savedOverride;
      this.outputTempFrame = savedFrame;
    }
    return `(${makeCall(args)}, static_cast<${cppType}>(${ret}))`;
  }

  /**
   * Positional arguments: an LTIME bound to a TIME VAR_INPUT is converted as
   * an LTIME stored in a TIME is. Only when every argument is positional.
   */
  private ltimeIntoTimeInputs(
    args: string[],
    callArgs: Argument[],
    varBlocks: VarBlock[],
  ): void {
    if (callArgs.some((a) => a.name !== undefined || a.isOutput)) return;
    let index = 0;
    for (const block of varBlocks) {
      if (
        block.blockType !== "VAR_INPUT" &&
        block.blockType !== "VAR_IN_OUT" &&
        block.blockType !== "VAR_OUTPUT"
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        for (let n = 0; n < decl.names.length; n++, index++) {
          if (index >= callArgs.length || block.blockType !== "VAR_INPUT") {
            continue;
          }
          args[index] = this.ltimeIntoTimeInput(
            decl.type,
            callArgs[index]!.value,
            args[index]!,
          );
        }
      }
    }
  }

  /** `code` for a value input of type `type`, an LTIME into a TIME converted. */
  private ltimeIntoTimeInput(
    type: {
      readonly name: string;
      readonly referenceKind?: string | undefined;
      readonly arrayDimensions?: unknown;
    },
    value: Expression,
    code: string,
  ): string {
    if (
      (type.referenceKind ?? "none") !== "none" ||
      type.arrayDimensions !== undefined
    ) {
      return code;
    }
    return this.ltimeIntoTime(
      this.elementaryThroughAliases(type.name),
      value,
      code,
    );
  }

  /**
   * Wrap the positional arguments that land on a REFERENCE TO input in
   * `ref_bind(...)`, so the input refers to the argument for the call.
   * `varBlocks` is the callee's declaration (its C++ parameter order);
   * `callArgs` the call's arguments, in the order of `args`.
   */
  private bindPositionalReferenceInputs(
    args: string[],
    varBlocks: VarBlock[],
    callArgs: Argument[],
  ): void {
    let index = 0;
    for (const block of varBlocks) {
      if (
        block.blockType !== "VAR_INPUT" &&
        block.blockType !== "VAR_IN_OUT" &&
        block.blockType !== "VAR_OUTPUT"
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        for (let n = 0; n < decl.names.length; n++, index++) {
          if (index < args.length && this.isReferenceInput(block, decl)) {
            args[index] = this.referenceInputArgument(
              callArgs[index]?.value,
              args[index]!,
              this.mapTypeRefToCpp(decl.type),
              this.referenceTargetName(decl.type),
            );
          }
        }
      }
    }
  }

  /**
   * Bind a call's arguments to a callee's parameters by name. `varBlocks` is
   * the callee's declaration, taken VAR_INPUT / VAR_IN_OUT / VAR_OUTPUT in
   * declaration order (the order of its C++ parameter list). Shared by
   * function calls and method calls.
   */
  private bindArgumentsByName(
    varBlocks: VarBlock[],
    callArgs: Argument[],
    calleeLabel: string,
    callSpan: SourceSpan,
    defaultCall?: CallDefaultContext,
    omitted?: readonly Argument[],
  ): string[] {
    type Param = {
      name: string;
      typeName: string;
      type: TypeReference;
      blockType: string;
      defaultDecl?: VarDeclaration;
      refInput?: TypeReference;
    };
    // Build parameter info from VAR_INPUT, VAR_IN_OUT, VAR_OUTPUT blocks
    const params: Param[] = [];
    for (const block of varBlocks) {
      if (
        block.blockType === "VAR_INPUT" ||
        block.blockType === "VAR_IN_OUT" ||
        block.blockType === "VAR_OUTPUT"
      ) {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            const entry: Param = {
              name: name.toUpperCase(),
              typeName: decl.type.name,
              type: decl.type,
              blockType: block.blockType,
            };
            if (this.isReferenceInput(block, decl)) entry.refInput = decl.type;
            if (decl.initialValue !== undefined) entry.defaultDecl = decl;
            params.push(entry);
          }
        }
      }
    }

    // Build set of parameter slots claimed by named arguments
    // (skip implicit EN/ENO — handled separately by EN/ENO codegen logic)
    const namedArgs = new Map<
      string,
      { expr: string; isOutput: boolean; value: Expression }
    >();
    const claimedSlots = claimedArgumentSlots(callArgs, omitted);
    const generateParamValue = (
      arg: Argument,
      param: Param | undefined,
    ): string => {
      if (arg.inOutTemp === true && param?.blockType === "VAR_IN_OUT") {
        return this.tempInOutArgument(arg.value, param.type);
      }
      if (param?.refInput === undefined || arg.isOutput) {
        return this.generateExpression(arg.value);
      }
      const mark = this.codegenWarnings.length;
      const generated = this.generateExpression(arg.value);
      this.codegenWarnings.length = mark;
      return generated;
    };
    for (const arg of callArgs) {
      if (arg.name !== undefined) {
        const upperName = arg.name.toUpperCase();
        if (upperName === "EN" || upperName === "ENO") continue;
        const param = params.find((p) => p.name === upperName);
        const generated = generateParamValue(arg, param);
        const adapted = this.generateCallArgumentForParam(
          arg.value,
          param?.type,
          generated,
        );
        namedArgs.set(upperName, {
          expr:
            param?.blockType === "VAR_INPUT" && !arg.isOutput
              ? this.ltimeIntoTimeInput(param.type, arg.value, adapted)
              : adapted,
          isOutput: arg.isOutput,
          value: arg.value,
        });
        claimedSlots.add(upperName);
      }
    }

    // Warn about named args that don't match any declared parameter,
    // and check for direction mismatches (=> on VAR_INPUT)
    const paramLookup = new Map(params.map((p) => [p.name, p]));
    for (const [argName, argInfo] of namedArgs) {
      const param = paramLookup.get(argName);
      if (!param) {
        const span = callSpan;
        this.codegenWarnings.push({
          message: `Named argument '${argName}' does not match any parameter of ${calleeLabel}`,
          line: span.startLine,
          column: span.startCol,
          file: span.file,
        });
      } else if (argInfo.isOutput && param.blockType === "VAR_INPUT") {
        const span = callSpan;
        this.codegenWarnings.push({
          message: `Output argument '=>' used for input parameter '${param.name.toLowerCase()}' — did you mean ':='?`,
          line: span.startLine,
          column: span.startCol,
          file: span.file,
        });
      }
    }

    // Collect positional args (preserving source order)
    const positionalArgs: string[] = [];
    const positionalValues: Expression[] = [];
    const positionalParams = params.filter((p) => !claimedSlots.has(p.name));
    for (const arg of callArgs) {
      if (arg.name === undefined) {
        const param = positionalParams[positionalArgs.length];
        const generated = generateParamValue(arg, param);
        positionalArgs.push(
          this.generateCallArgumentForParam(arg.value, param?.type, generated),
        );
        positionalValues.push(arg.value);
      }
    }

    // Assign positional args to unclaimed parameter slots (in declaration order)
    const result: (string | undefined)[] = new Array<string | undefined>(
      params.length,
    );
    const values: (Expression | undefined)[] = new Array<
      Expression | undefined
    >(params.length);
    let positionalIdx = 0;
    for (let i = 0; i < params.length; i++) {
      const param = params[i]!;
      if (claimedSlots.has(param.name)) {
        // This slot is reserved for a named arg - skip it for positional fill
        continue;
      }
      if (positionalIdx < positionalArgs.length) {
        result[i] = positionalArgs[positionalIdx]!;
        values[i] = positionalValues[positionalIdx];
        positionalIdx++;
      }
    }

    // Fill named arg slots
    for (let i = 0; i < params.length; i++) {
      const param = params[i]!;
      const named = namedArgs.get(param.name);
      if (named !== undefined) {
        result[i] = named.expr;
        values[i] = named.value;
      }
    }

    // A REFERENCE TO input binds to its argument; an omitted one stays unbound.
    for (let i = 0; i < params.length; i++) {
      const refType = params[i]!.refInput;
      if (refType === undefined) continue;
      if (result[i] !== undefined) {
        result[i] = this.referenceInputArgument(
          values[i],
          result[i]!,
          this.mapTypeRefToCpp(refType),
          this.referenceTargetName(refType),
        );
      } else if (params[i]!.defaultDecl === undefined) {
        result[i] = `${this.mapTypeRefToCpp(refType)}()`;
      }
    }

    // Inputs whose values a default can read: supplied ones first, then
    // omitted defaults in declaration order.
    const inputValues = new Map<string, string>();
    const inputTypes = new Map<string, string>();
    const omittedInputs: Array<{ index: number; param: Param }> = [];
    for (let i = 0; i < params.length; i++) {
      const param = params[i]!;
      if (param.blockType !== "VAR_INPUT") continue;
      if (result[i] !== undefined) {
        inputValues.set(param.name, result[i]!);
        inputTypes.set(param.name, param.type.name);
      } else if (param.defaultDecl !== undefined) {
        omittedInputs.push({ index: i, param });
      }
    }
    const omittedNonConstant = omittedInputs.filter(
      ({ param }) =>
        !this.isConstantExpression(param.defaultDecl!.initialValue!),
    ).length;
    const suppliedNonConstant: number[] = [];
    for (let i = 0; i < params.length; i++) {
      const param = params[i]!;
      if (
        param.blockType === "VAR_INPUT" &&
        result[i] !== undefined &&
        param.refInput === undefined &&
        (param.type.referenceKind ?? "none") === "none" &&
        values[i] !== undefined &&
        !this.isConstantExpression(values[i]!)
      ) {
        suppliedNonConstant.push(i);
      }
    }
    const orderedDefaults =
      this.pendingCallTemps !== undefined &&
      omittedNonConstant > 0 &&
      (omittedNonConstant >= 2 || suppliedNonConstant.length > 0);
    if (orderedDefaults) {
      for (const i of suppliedNonConstant) {
        const param = params[i]!;
        const qualifier = this.isInterfaceType(param.type.name)
          ? "auto&&"
          : "auto";
        const temp = this.callTemp(qualifier, result[i]!);
        if (temp !== undefined) {
          result[i] = temp;
          inputValues.set(param.name, temp);
        }
      }
    } else {
      const referenced = new Set<string>();
      for (const { param } of omittedInputs) {
        for (const name of this.defaultInputReferences(
          param.defaultDecl!.initialValue!,
        )) {
          referenced.add(name);
        }
      }
      for (let i = 0; i < params.length; i++) {
        const param = params[i]!;
        if (
          param.blockType !== "VAR_INPUT" ||
          result[i] === undefined ||
          !referenced.has(param.name) ||
          this.pendingCallTemps === undefined ||
          param.refInput !== undefined ||
          (param.type.referenceKind ?? "none") !== "none" ||
          this.isReusableDefaultSubstitution(values[i])
        ) {
          continue;
        }
        const temp = this.callTemp("const auto", result[i]!);
        if (temp !== undefined) {
          result[i] = temp;
          inputValues.set(param.name, temp);
        }
      }
    }

    const filling = new Set<number>();
    const fillDefault = (i: number): string => {
      if (result[i] !== undefined) return result[i];
      const param = params[i]!;
      if (
        param.blockType === "VAR_OUTPUT" ||
        param.blockType === "VAR_IN_OUT"
      ) {
        if (
          param.blockType === "VAR_OUTPUT" &&
          this.callOutputOverride?.varBlocks === varBlocks &&
          this.callOutputOverride.param === param.name
        ) {
          const code = this.callOutputOverride.expr;
          result[i] = code;
          return code;
        }
        const code = this.emitOutputTempVar(param.type);
        result[i] = code;
        return code;
      }
      if (param.defaultDecl === undefined) {
        const code = this.typeDefaultArgument(param.type);
        result[i] = code;
        inputValues.set(param.name, code);
        inputTypes.set(param.name, param.type.name);
        return code;
      }
      if (!filling.has(i)) {
        filling.add(i);
        for (const name of this.defaultInputReferences(
          param.defaultDecl.initialValue!,
        )) {
          if (name === param.name || inputValues.has(name)) continue;
          const j = params.findIndex(
            (p) => p.blockType === "VAR_INPUT" && p.name === name,
          );
          if (j >= 0 && result[j] === undefined && !filling.has(j)) {
            fillDefault(j);
          }
        }
      }
      let code: string;
      try {
        code = this.generateDefaultExpression(
          param.defaultDecl,
          param.type,
          inputValues,
          param.name,
          defaultCall,
          inputTypes,
        );
      } finally {
        filling.delete(i);
      }
      if (
        orderedDefaults &&
        !this.isConstantExpression(param.defaultDecl.initialValue!)
      ) {
        const temp = this.callTemp("const auto", code);
        if (temp !== undefined) code = temp;
      }
      result[i] = code;
      inputValues.set(param.name, code);
      inputTypes.set(param.name, param.type.name);
      return code;
    };
    for (let i = 0; i < params.length; i++) {
      if (result[i] === undefined) fillDefault(i);
    }

    return result.map((v, i) => {
      if (v !== undefined) return v;
      const param = params[i]!;
      if (
        param.blockType === "VAR_OUTPUT" ||
        param.blockType === "VAR_IN_OUT"
      ) {
        return this.emitOutputTempVar(param.type);
      }
      return param.defaultDecl !== undefined
        ? this.generateDefaultExpression(
            param.defaultDecl,
            param.type,
            inputValues,
            param.name,
            defaultCall,
            inputTypes,
          )
        : this.typeDefaultArgument(param.type);
    });
  }

  /**
   * C++ argument for an omitted input that declares no initial value: the
   * type's elementary default, else a value-initialised object (STRUCT,
   * enum, array, alias, pointer or reference).
   */
  private typeDefaultArgument(type: TypeReference): string {
    const elementary =
      type.referenceKind === "none" ? this.getTypeDefaultValue(type.name) : "";
    return elementary !== "" ? elementary : `${this.mapTypeRefToCpp(type)}()`;
  }

  /**
   * Append the arguments a positional call leaves out at the end: a
   * temporary for a VAR_OUTPUT / VAR_IN_OUT, else the input's declared
   * initial value, else its type's default. `varBlocks` is the callee's
   * declaration (its C++ parameter order).
   */
  private padOmittedArguments(
    args: string[],
    varBlocks: VarBlock[],
    callArgs?: readonly Argument[],
    defaultCall?: CallDefaultContext,
  ): void {
    type PadParam = {
      name: string;
      type: TypeReference;
      blockType: string;
      decl: VarDeclaration;
    };
    const params: PadParam[] = [];
    for (const block of varBlocks) {
      if (
        block.blockType !== "VAR_INPUT" &&
        block.blockType !== "VAR_IN_OUT" &&
        block.blockType !== "VAR_OUTPUT"
      ) {
        continue;
      }
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          params.push({
            name: name.toUpperCase(),
            type: decl.type,
            blockType: block.blockType,
            decl,
          });
        }
      }
    }
    const supplied = Math.min(args.length, params.length);
    for (let i = 0; i < supplied; i++) {
      const param = params[i]!;
      const value = callArgs?.[i];
      if (param.blockType === "VAR_INPUT" && value !== undefined) {
        args[i] = this.generateCallArgumentForParam(
          value.value,
          param.type,
          args[i]!,
        );
      }
    }
    const inputValues = new Map<string, string>();
    const inputTypes = new Map<string, string>();
    const omittedDefaults: Array<{ index: number; param: PadParam }> = [];
    for (let i = 0; i < params.length; i++) {
      const param = params[i]!;
      if (param.blockType !== "VAR_INPUT") continue;
      if (i < supplied) {
        inputValues.set(param.name, args[i]!);
        inputTypes.set(param.name, param.type.name);
      } else if (param.decl.initialValue !== undefined) {
        omittedDefaults.push({ index: i, param });
      }
    }
    const omittedNonConstant = omittedDefaults.filter(
      ({ param }) => !this.isConstantExpression(param.decl.initialValue!),
    ).length;
    const suppliedNonConstant: number[] = [];
    for (let i = 0; i < supplied; i++) {
      const param = params[i]!;
      const value = callArgs?.[i]?.value;
      if (
        param.blockType === "VAR_INPUT" &&
        (param.type.referenceKind ?? "none") === "none" &&
        value !== undefined &&
        !this.isConstantExpression(value)
      ) {
        suppliedNonConstant.push(i);
      }
    }
    const orderedDefaults =
      this.pendingCallTemps !== undefined &&
      omittedNonConstant > 0 &&
      (omittedNonConstant >= 2 || suppliedNonConstant.length > 0);
    if (orderedDefaults) {
      for (const i of suppliedNonConstant) {
        const param = params[i]!;
        const qualifier = this.isInterfaceType(param.type.name)
          ? "auto&&"
          : "auto";
        const temp = this.callTemp(qualifier, args[i]!);
        if (temp !== undefined) {
          args[i] = temp;
          inputValues.set(param.name, temp);
        }
      }
    } else {
      const referenced = new Set<string>();
      for (const { param } of omittedDefaults) {
        for (const name of this.defaultInputReferences(
          param.decl.initialValue!,
        )) {
          referenced.add(name);
        }
      }
      for (let i = 0; i < supplied; i++) {
        const param = params[i]!;
        if (
          param.blockType !== "VAR_INPUT" ||
          !referenced.has(param.name) ||
          this.pendingCallTemps === undefined ||
          (param.type.referenceKind ?? "none") !== "none" ||
          this.isReusableDefaultSubstitution(callArgs?.[i]?.value)
        ) {
          continue;
        }
        const temp = this.callTemp("const auto", args[i]!);
        if (temp !== undefined) {
          args[i] = temp;
          inputValues.set(param.name, temp);
        }
      }
    }
    for (let i = supplied; i < params.length; i++) {
      const param = params[i]!;
      if (param.blockType !== "VAR_INPUT") {
        if (
          param.blockType === "VAR_OUTPUT" &&
          this.callOutputOverride?.varBlocks === varBlocks &&
          this.callOutputOverride.param === param.name
        ) {
          args.push(this.callOutputOverride.expr);
          continue;
        }
        args.push(this.emitOutputTempVar(param.type));
        continue;
      }
      if (param.decl.initialValue === undefined) {
        const code = this.typeDefaultArgument(param.type);
        args.push(code);
        inputValues.set(param.name, code);
        inputTypes.set(param.name, param.type.name);
        continue;
      }
      const value = param.decl.initialValue;
      const code = this.generateDefaultExpression(
        param.decl,
        param.type,
        inputValues,
        param.name,
        defaultCall,
        inputTypes,
      );
      let result = code;
      if (orderedDefaults && !this.isConstantExpression(value)) {
        const temp = this.callTemp("const auto", code);
        if (temp !== undefined) result = temp;
      }
      args.push(result);
      inputValues.set(param.name, result);
      inputTypes.set(param.name, param.type.name);
    }
  }

  // ===========================================================================
  // Helper Methods
  // ===========================================================================

  /**
   * Emit a temporary variable declaration for an omitted VAR_OUTPUT/VAR_IN_OUT argument.
   * The temp is emitted before the current statement line (since generateExpression()
   * runs before the statement's emit() call). Returns the temp variable name.
   * It has the parameter's C++ type (an inline array, a pointer, a STRING(n)).
   */
  private emitOutputTempVar(type: TypeReference): string {
    const name = `__output_tmp_${this.tempVarCounter++}`;
    if (VLA_TYPE_NAME.test(type.name)) {
      // An unbound ARRAY[*] output: an empty view whose faults name it
      const view = this.mapVarTypeToCpp(type.name);
      const decl = `${view} ${name}{strucpp::unbound_output};`;
      if (this.outputTempFrame !== undefined) this.outputTempFrame.push(decl);
      else this.emit(`${this.currentStatementIndent}${decl}`);
      return name;
    }
    const cppType = this.inOutParamType(type);
    const decl = `${cppType} ${name};`;
    if (this.outputTempFrame !== undefined) this.outputTempFrame.push(decl);
    else this.emit(`${this.currentStatementIndent}${decl}`);
    return name;
  }

  /**
   * Check if a type name refers to a known function block type.
   */
  private isFBType(typeName: string): boolean {
    return this.knownFBTypes.has(typeName.toUpperCase());
  }

  /**
   * When `typeName` (a member's declared type) is also the name of a sibling
   * member in the same scope, return the C++ elaborated-type-specifier keyword
   * (`class `/`struct `) needed so the bare type name isn't resolved to the data
   * member. Returns "" when there's no shadowing or the type isn't a composite.
   */
  private elaboratedTagIfShadowed(
    typeName: string,
    memberNames: Set<string>,
  ): string {
    const u = typeName.toUpperCase();
    if (!memberNames.has(u)) return "";
    // A member named like a user type is renamed (member-mangling.ts), so it
    // no longer hides the type.
    if (this.isUserDefinedType(typeName)) return "";
    // Enums are emitted as `using IEC_X = IEC_ENUM<X>` aliases, which cannot be
    // named with an elaborated `struct`/`class` specifier. They also never need
    // disambiguation here because the member is already mangled (name_).
    if (this.enumTypeMembers.has(u)) return "";
    if (this.knownFBTypes.has(u)) return "class ";
    if (this.knownStructTypes.has(u)) return "struct ";
    return "";
  }

  /**
   * How a function-block VAR_IN_OUT of `type` refers to the caller's variable:
   * `ref` an IEC_INOUT member (bound per call, used as `(*X)`), `view` an
   * ARRAY[*] view (already a reference). An interface in-out refers to the
   * caller's interface variable, as any other type.
   */
  private inOutTypeKind(type: {
    name: string;
    arrayDimensions?: unknown;
    referenceKind?: string;
  }): "ref" | "view" {
    return VLA_TYPE_NAME.test(type.name) ? "view" : "ref";
  }

  /**
   * How a call of FB type `fbType` binds its parameter `name`: as
   * inOutTypeKind, `legacy` for a library FB whose archive still has by-value
   * in-out members (copy-in / copy-out), undefined when `name` is no in-out.
   * Inherited in-outs are found through EXTENDS.
   */
  private inOutKind(
    fbType: string | undefined,
    name: string,
  ): "ref" | "view" | "legacy" | undefined {
    const upper = name.toUpperCase();
    let current = fbType?.toUpperCase();
    const program = this.ast?.programs.find(
      (p) => p.name.toUpperCase() === current,
    );
    if (program !== undefined) {
      for (const block of program.varBlocks) {
        const decl = block.declarations.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (!decl) continue;
        return block.blockType === "VAR_IN_OUT"
          ? this.inOutTypeKind(decl.type)
          : undefined;
      }
      return undefined;
    }
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const owner: string = current;
      const fb = blockNamed(this.ast, owner);
      if (!fb) {
        if (this.fbInoutParams.get(owner)?.has(upper) !== true)
          return undefined;
        if (this.libraryInOutIsLegacy(owner, upper)) return "legacy";
        const typeName = this.libraryFBFieldTypes.get(`${owner}.${upper}`);
        if (typeName === undefined) return "ref";
        const shape = this.libraryFBFieldTypeRefs.get(`${owner}.${upper}`);
        return this.inOutTypeKind({
          name: typeName,
          ...(shape?.arrayDimensions
            ? { arrayDimensions: shape.arrayDimensions }
            : {}),
          ...(shape?.referenceKind
            ? { referenceKind: shape.referenceKind }
            : {}),
        });
      }
      for (const block of fb.varBlocks) {
        const decl = block.declarations.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (!decl) continue;
        return block.blockType === "VAR_IN_OUT"
          ? this.inOutTypeKind(decl.type)
          : undefined;
      }
      current = fb.extends?.toUpperCase();
    }
    return undefined;
  }

  /** Whether the library block that declares in-out `name` binds it by value (an archive marker). */
  private libraryInOutIsLegacy(owner: string, name: string): boolean {
    const upper = name.toUpperCase();
    const symbol = this._symbolTables?.lookupFunctionBlock(owner);
    if (symbol !== undefined && symbol.libraryName !== undefined) {
      for (const block of this._symbolTables!.libraryFunctionBlockChain(
        symbol,
      )) {
        if (block.libraryName === undefined) break;
        if (!block.inouts.some((m) => m.name.toUpperCase() === upper)) continue;
        const key = `${block.libraryName.toUpperCase()}:${(
          block.cppName ?? block.name
        ).toUpperCase()}`;
        return this.libraryLegacyInOutsByLibrary.has(key);
      }
    }
    return this.legacyInOutFBs.has(owner);
  }

  /** `field` of the project FB (or a base) or STRUCT, a library's too, `typeName` is a REFERENCE TO. */
  private isReferenceMember(
    typeName: string | undefined,
    field: string,
    /** A REFERENCE TO ARRAY member counts too. */
    arrays = false,
  ): boolean {
    if (typeName === undefined || this.ast === undefined) return false;
    const upper = field.toUpperCase();
    typeName = this.resolvedTypeName(typeName) ?? typeName;
    const declares = (
      blocks: readonly VarDeclaration[],
    ): boolean | undefined => {
      const d = blocks.find((x) =>
        x.names.some((n) => n.toUpperCase() === upper),
      );
      return d === undefined
        ? undefined
        : (d.type.referenceKind === "reference_to" ||
            this.isReferenceToAliasName(d.type.name)) &&
            (arrays || d.type.arrayDimensions === undefined);
    };
    let current: string | undefined = typeName.toUpperCase();
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const owner: string = current;
      const fb = blockNamed(this.ast, owner);
      if (fb !== undefined) {
        const found = declares(fb.varBlocks.flatMap((b) => b.declarations));
        if (found !== undefined) return found;
        current = fb.extends?.toUpperCase();
        continue;
      }
      const def = typeNamed(this.ast, owner)?.definition;
      // An alias of a STRUCT (`TYPE S2 : S := ...`) has its fields
      if (
        def?.kind === "TypeReference" &&
        def.referenceKind === "none" &&
        def.arrayDimensions === undefined
      ) {
        current = def.name.toUpperCase();
        continue;
      }
      if (def === undefined) {
        const shape = this.libraryStructShapeField(owner, field)?.type;
        return (
          shape?.referenceKind === "reference_to" &&
          (arrays || shape.arrayDimensions === undefined)
        );
      }
      return def.kind === "StructDefinition"
        ? (declares(def.fields) ?? false)
        : false;
    }
    return false;
  }

  /** Member `field` of type `typeName` is a by-reference VAR_IN_OUT. */
  private isRefInOutMember(
    typeName: string | undefined,
    field: string,
  ): boolean {
    return (
      typeName !== undefined &&
      this.knownFBTypes.has(typeName.toUpperCase()) &&
      this.inOutKind(typeName, field) === "ref"
    );
  }

  /** The by-reference in-outs the current FB inherits through EXTENDS. */
  private inheritedInOutRefs(): Set<string> {
    const result = new Set<string>();
    if (this.currentFBName === undefined) return result;
    const own = this.currentFBName.toUpperCase();
    let current = blockNamed(this.ast, own)?.extends?.toUpperCase();
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const owner: string = current;
      const fb = blockNamed(this.ast, owner);
      if (!fb) {
        for (const name of this.fbInoutParams.get(owner) ?? []) {
          if (this.inOutKind(owner, name) === "ref") result.add(name);
        }
        break;
      }
      for (const block of fb.varBlocks) {
        if (block.blockType !== "VAR_IN_OUT") continue;
        for (const decl of block.declarations) {
          if (this.inOutTypeKind(decl.type) !== "ref") continue;
          for (const n of decl.names) result.add(n.toUpperCase());
        }
      }
      current = fb.extends?.toUpperCase();
    }
    return result;
  }

  /** Base-clause entry for an interface: virtual when it is a shared base. */
  private interfaceBaseSpec(name: string): string {
    if (isQueryInterfaceBase(name)) {
      return "public virtual strucpp::IQueryInterface";
    }
    return this.sharedInterfaceBases.has(name.toUpperCase())
      ? `public virtual ${name}`
      : `public ${name}`;
  }

  /**
   * Interfaces that some FB or interface of this compile reaches through more
   * than one chain of EXTENDS / IMPLEMENTS (a diamond). Without virtual
   * inheritance the instance would hold two copies and the conversion to the
   * interface would be ambiguous.
   */
  private findSharedInterfaceBases(ast: CompilationUnit): Set<string> {
    const direct = new Map<string, string[]>();
    for (const iface of ast.interfaces) {
      direct.set(
        iface.name.toUpperCase(),
        (iface.extends ?? []).map((e) => e.toUpperCase()),
      );
    }
    for (const fb of ast.functionBlocks) {
      direct.set(fb.name.toUpperCase(), [
        ...(fb.extends ? [fb.extends.toUpperCase()] : []),
        ...(fb.implements ?? []).map((i) => i.toUpperCase()),
      ]);
    }
    // A library's classes, whose bases its own compile emitted
    const library = new Set(
      ast.interfaces
        .filter((i) => i.library !== undefined)
        .map((i) => i.name.toUpperCase()),
    );
    for (const fb of [
      ...this.libraryFBImplements.keys(),
      ...this.libraryFBExtends.keys(),
    ]) {
      if (direct.has(fb)) continue;
      const base = this.libraryFBExtends.get(fb);
      direct.set(fb, [
        ...(base !== undefined ? [base] : []),
        ...(this.libraryFBImplements.get(fb) ?? []),
      ]);
      library.add(fb);
    }
    // An interface a user block implements that its library base already
    // implements is not a base of its own: the library class gives it.
    this.inheritedImplements.clear();
    for (const fb of ast.functionBlocks) {
      if (fb.extends === undefined || fb.implements === undefined) continue;
      const reached = new Set<string>();
      let viaLibrary = false;
      const walk = (name: string, depth: number): void => {
        if (depth >= 32) return;
        if (library.has(name)) viaLibrary = true;
        for (const base of direct.get(name) ?? []) {
          if (library.has(name)) reached.add(base);
          walk(base, depth + 1);
        }
      };
      walk(fb.extends.toUpperCase(), 0);
      const inherited = fb.implements
        .map((i) => i.toUpperCase())
        .filter((i) => viaLibrary && reached.has(i));
      if (inherited.length === 0) continue;
      this.inheritedImplements.set(fb.name.toUpperCase(), new Set(inherited));
      direct.set(
        fb.name.toUpperCase(),
        (direct.get(fb.name.toUpperCase()) ?? []).filter(
          (n) => !inherited.includes(n),
        ),
      );
    }
    const shared = new Set<string>();
    for (const start of direct.keys()) {
      const paths = new Map<string, number>();
      const walk = (name: string, depth: number): void => {
        if (depth >= 32) return;
        for (const base of direct.get(name) ?? []) {
          paths.set(base, (paths.get(base) ?? 0) + 1);
          walk(base, depth + 1);
        }
      };
      walk(start, 0);
      for (const [name, count] of paths) {
        if (count > 1 && this.knownInterfaceTypes.has(name)) {
          shared.add(name);
        }
      }
    }
    return shared;
  }

  /**
   * The C++ type a VAR_IN_OUT binds by reference: the declared type, for an
   * interface its variable (`IEC_ITF<I>`), so a store reaches the caller's.
   */
  private inOutParamType(type: TypeShape): string {
    return this.mapTypeRefToCpp(this.byRefParamTypeRef(type));
  }

  /**
   * Check if a type name refers to a known interface type.
   */
  private isInterfaceType(typeName: string): boolean {
    return this.interfaceTargetName(typeName) !== undefined;
  }

  /** The INTERFACE a type name or TYPE alias (chain) names, else undefined. */
  private interfaceTargetName(typeName: string): string | undefined {
    let upper = typeName.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      if (this.knownInterfaceTypes.has(upper)) return upper;
      const def: TypeDefinition | undefined =
        typeNamed(this.ast, upper)?.definition ??
        this._symbolTables?.lookupType(upper)?.declaration?.definition;
      if (
        def?.kind === "TypeReference" &&
        def.arrayDimensions === undefined &&
        (def.referenceKind ?? "none") === "none"
      ) {
        const next = def.name.toUpperCase();
        if (next === upper) return undefined;
        upper = next;
        continue;
      }
      const base = this.libraryAliasBases.get(upper);
      if (def === undefined && base !== undefined && base !== upper) {
        upper = base;
        continue;
      }
      return undefined;
    }
    return undefined;
  }

  /**
   * The C++ name of METHOD `method` declared by or called on `owner`
   * (undefined when unknown), given the name otherwise emitted: renamed when
   * it is named like a block or interface that has it (method-mangling.ts).
   */
  protected methodCppName(
    owner: string | undefined,
    method: string,
    emitted: string = method,
  ): string {
    if (this.ast === undefined) return emitted;
    this.methodRenaming ??= methodRenamingOf(this.ast, this.methodArchives);
    return this.methodRenaming.cppName(owner, method, emitted);
  }

  /**
   * Resolve the declared case of a method name given the type and method name.
   * Returns the declared name if found, or the original name if not.
   */
  private resolveMethodName(typeName: string, methodName: string): string {
    const key = `${typeName.toUpperCase()}.${methodName.toUpperCase()}`;
    return this.methodNameMap.get(key) ?? methodName;
  }

  /**
   * Resolve method name case by searching all known types.
   * Used when the object type is not easily determined (e.g., chained calls).
   */
  private resolveMethodNameGlobal(methodName: string): string {
    const upper = methodName.toUpperCase();
    for (const [key, declaredName] of this.methodNameMap) {
      if (key.endsWith(`.${upper}`)) {
        return declaredName;
      }
    }
    return methodName;
  }

  /** The declared type of PROPERTY `fieldName` of block `typeName`, own, inherited or a library's. */
  private resolvePropertyType(
    typeName: string | undefined,
    fieldName: string,
  ): TypeReference | undefined {
    const tables = this._symbolTables;
    if (typeName === undefined || tables === undefined) return undefined;
    const block = tables.lookupFunctionBlock(
      this.resolvedTypeName(typeName) ?? typeName,
    );
    return tables.propertyInChain(block, fieldName)?.property.type;
  }

  /**
   * Resolve a property name from the property name map.
   * Returns the declared property name if the field is a property, undefined otherwise.
   */
  private resolvePropertyName(
    typeName: string | undefined,
    fieldName: string,
  ): string | undefined {
    if (!typeName) return undefined;
    // Own property, else one a base FB declares (nearest wins), unless this
    // FB declares a variable of that name.
    const field = fieldName.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = (
      this.resolvedTypeName(typeName) ?? typeName
    ).toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const own = this.propertyNameMap.get(`${current}.${field}`);
      if (own !== undefined) return own;
      const owner: string = current;
      const fb: CompilationUnit["functionBlocks"][number] | undefined =
        blockNamed(this.ast, owner);
      if (!fb && this.libraryFBExtends.has(owner)) {
        current = this.resolvedTypeName(
          this.libraryFBExtends.get(owner),
        )?.toUpperCase();
        continue;
      }
      if (
        !fb ||
        fb.varBlocks.some((b) =>
          b.declarations.some((d) =>
            d.names.some((n) => n.toUpperCase() === field),
          ),
        )
      ) {
        return undefined;
      }
      current = this.resolvedTypeName(fb.extends)?.toUpperCase();
    }
    return undefined;
  }

  /**
   * Resolve the type of a member field on a given FB or struct type.
   * Used for chained access like ctrl.motor.Speed where we need to know
   * motor's type to check if Speed is a property.
   */
  protected resolveMemberType(
    typeName: string | undefined,
    memberName: string,
  ): string | undefined {
    if (!typeName) return undefined;
    const resolved = this.resolvedTypeName(typeName) ?? typeName;
    if (this.ast) {
      const result = resolveFieldTypeUtil(resolved, memberName, this.ast);
      if (result) return result;
    }
    // Fallback: a field of a library FB or of a library base, then a library STRUCT field
    const key = `${resolved.toUpperCase()}.${memberName.toUpperCase()}`;
    return (
      this.libraryBaseFieldType(resolved, memberName) ??
      this.libraryStructFieldTypes.get(key) ??
      this.libraryStructShapeField(resolved, memberName)?.type.name
    );
  }

  /**
   * The type of field `member` that a library FB in the EXTENDS chain of
   * `typeName` declares; local FBs on the chain are passed through.
   */
  private libraryBaseFieldType(
    typeName: string,
    member: string,
  ): string | undefined {
    const field = member.toUpperCase();
    const tables = this._symbolTables;
    const sym = tables?.lookupFunctionBlock(typeName);
    if (tables !== undefined && sym !== undefined) {
      for (const block of tables.libraryFunctionBlockChain(sym)) {
        if (block.libraryName === undefined) continue;
        const hit = [
          ...block.inputs,
          ...block.outputs,
          ...block.inouts,
          ...block.locals,
          ...(block.temps ?? []),
        ].find((v) => v.name.toUpperCase() === field);
        if (hit !== undefined) {
          const name = hit.declaration?.type?.name;
          if (name === undefined) return undefined;
          return tables.lookupFunctionBlock(name)?.cppName ?? name;
        }
      }
      return undefined;
    }
    const seen = new Set<string>();
    let current: string | undefined = typeName.toUpperCase();
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const owner: string = current;
      const local = blockNamed(this.ast, owner);
      if (local !== undefined) {
        current = local.extends?.toUpperCase();
        continue;
      }
      const key = `${owner}.${field}`;
      const type =
        this.libraryFBFieldTypes.get(key) ?? this.libraryFBLocalTypes.get(key);
      if (type !== undefined) return type;
      current = this.libraryFBExtends.get(owner);
    }
    return undefined;
  }

  /**
   * Detect if an assignment target is a property write (e.g., m.Speed := 75).
   * Returns the object code prefix and property name if so, undefined otherwise.
   */
  private detectPropertyWrite(
    target: Expression,
  ): PropertyWriteTarget | undefined {
    if (target.kind !== "VariableExpression") return undefined;
    // `h.P^ := v` writes where the property's pointer points
    const steps = target.accessChain;
    if (
      target.isDereference &&
      (steps === undefined || steps[steps.length - 1]?.kind === "dereference")
    ) {
      return undefined;
    }
    const expr = this.selfPropertyAccess(target) ?? target;
    if (expr.fieldAccess.length === 0) return undefined;

    const nameUpper = expr.name.toUpperCase();
    const lastField = expr.fieldAccess[expr.fieldAccess.length - 1]!;

    // Resolve the type at the point just before the last field
    let currentType: string | undefined;
    if (nameUpper === "THIS") currentType = this.currentFBName;
    else if (nameUpper === "SUPER") currentType = this.currentFBExtends;
    else currentType = this.rootVariableType(nameUpper);

    const memberType = (
      owner: string | undefined,
      field: string,
    ): string | undefined => {
      if (owner === undefined) return undefined;
      const propType = this.propertyDeclType(owner, field);
      return propType === undefined
        ? this.resolveMemberType(owner, field)
        : (this.resolvedTypeName(propType.name) ?? propType.name);
    };
    let trailingReference = false;
    for (let i = 0; i < expr.fieldAccess.length - 1; i++) {
      if (!currentType) break;
      const owner = currentType;
      const field = expr.fieldAccess[i]!;
      const prop = this.resolvePropertyName(owner, field);
      trailingReference =
        prop !== undefined
          ? this.isReferenceProperty(owner, prop)
          : this.memberReferenceKind(owner, field.toUpperCase()) ===
            "reference_to";
      currentType = memberType(owner, field);
    }
    // `arr[i].P`, `s.a[2].P`, `THIS.arr[i].P`: the owner through the subscripts
    const hasSubscript =
      expr.accessChain?.some((st) => st.kind === "subscript") === true;
    if (hasSubscript) {
      const trimmed = this.trimLastFieldFromAccessChain(expr.accessChain ?? []);
      currentType =
        trimmed === undefined
          ? undefined
          : this.methodCallOwnerType({
              ...expr,
              fieldAccess: expr.fieldAccess.slice(0, -1),
              accessChain: trimmed,
            });
    }

    if (!currentType) return undefined;
    const propName = this.resolvePropertyName(currentType, lastField);
    if (!propName) return undefined;
    // A GET-only REFERENCE TO property is an lvalue through its getter.
    if (
      !this.propertyHasSetter(currentType, propName) &&
      this.isReferenceProperty(currentType, propName)
    ) {
      return undefined;
    }

    // Build the object code (everything except the last field)
    let objectCode: string;
    if (nameUpper === "THIS" && !hasSubscript) {
      let object: string | undefined;
      let ct: string | undefined = this.currentFBName;
      for (let i = 0; i < expr.fieldAccess.length - 1; i++) {
        const f = expr.fieldAccess[i]!;
        const ft = memberType(ct, f);
        const propName =
          ct === undefined ? undefined : this.resolvePropertyName(ct, f);
        if (propName !== undefined) {
          const read =
            object === undefined
              ? this.propertyRead("(*this)", ct, propName)
              : this.propertyRead(object, ct, propName);
          object =
            ct !== undefined && this.isReferenceProperty(ct, propName)
              ? this.refTarget(read, f, expr)
              : read;
        } else {
          const name = `${this.hiddenMemberQualifier(ct, f)}${this.needsFieldMangling(f, ft, ct) ? `${f}_` : f}`;
          object = object === undefined ? `this->${name}` : `${object}.${name}`;
          // `THIS.rf.P`: a REFERENCE TO member reaches the object it is bound to
          if (
            ct !== undefined &&
            this.memberReferenceKind(ct, f.toUpperCase()) === "reference_to"
          ) {
            object = this.refTarget(object, f, expr);
          }
        }
        ct = ft;
      }
      objectCode = object === undefined ? "this->" : `${object}.`;
    } else if (
      nameUpper === "SUPER" &&
      this.currentFBExtends &&
      !hasSubscript
    ) {
      let object: string | undefined;
      let ct: string | undefined = this.currentFBExtends;
      for (let i = 0; i < expr.fieldAccess.length - 1; i++) {
        const f = expr.fieldAccess[i]!;
        const ft = memberType(ct, f);
        const propName =
          ct === undefined ? undefined : this.resolvePropertyName(ct, f);
        if (propName !== undefined) {
          const read =
            object === undefined
              ? `this->${ct}::get_${propName}()`
              : this.propertyRead(object, ct, propName);
          object =
            ct !== undefined && this.isReferenceProperty(ct, propName)
              ? this.refTarget(read, f, expr)
              : read;
        } else {
          const name = `${this.hiddenMemberQualifier(ct, f)}${this.needsFieldMangling(f, ft, ct) ? `${f}_` : f}`;
          object =
            object === undefined ? `this->${ct}::${name}` : `${object}.${name}`;
          // `SUPER.rf.P`: a REFERENCE TO member reaches the object it is bound to
          if (
            ct !== undefined &&
            this.memberReferenceKind(ct, f.toUpperCase()) === "reference_to"
          ) {
            object = this.refTarget(object, f, expr);
          }
        }
        ct = ft;
      }
      objectCode =
        object === undefined ? `${this.currentFBExtends}::` : `${object}.`;
    } else {
      // Generate a VariableExpression with fieldAccess trimmed to all-but-last
      // Also trim the accessChain if present
      const baseExpr: VariableExpression = {
        ...expr,
        fieldAccess: expr.fieldAccess.slice(0, -1),
      };
      if (expr.accessChain) {
        const trimmed = this.trimLastFieldFromAccessChain(expr.accessChain);
        if (trimmed) {
          baseExpr.accessChain = trimmed;
        } else {
          delete baseExpr.accessChain;
        }
      }
      const generated = this.generateVariableExpression(baseExpr);
      // A trailing or root REFERENCE TO: the object it is bound to
      const base = trailingReference
        ? this.refTarget(
            generated,
            [baseExpr.name, ...baseExpr.fieldAccess].join("."),
            expr,
          )
        : this.isPlainGlobalReference(baseExpr) ||
            this.isPlainInheritedReference(baseExpr)
          ? this.refTarget(generated, baseExpr.name, expr)
          : generated;
      // Through an interface, on the instance it refers to
      objectCode = this.isInterfaceType(currentType)
        ? `itf_ref(${base}).`
        : `${base}.`;
    }

    const objectExpr = objectCode.endsWith(".")
      ? objectCode.slice(0, -1)
      : objectCode === "this->" || objectCode.endsWith("::")
        ? "*this"
        : objectCode;
    const propWrite: PropertyWriteTarget = {
      objectCode,
      propertyName: propName,
      objectExpr,
    };
    if (
      currentType !== undefined &&
      this.isReferenceProperty(currentType, propName)
    ) {
      propWrite.referenceProperty = true;
    }
    return propWrite;
  }

  /**
   * A call to a property setter. A REFERENCE TO property's setter takes the
   * reference wrapper, so the assigned value is bound through a temporary copy.
   */
  private propertySetterCall(
    propWrite: PropertyWriteTarget,
    value: string,
  ): string {
    const call = `${propWrite.objectCode}set_${propWrite.propertyName}`;
    if (propWrite.referenceProperty !== true) return `${call}(${value})`;
    const id = this.tempVarCounter++;
    const refType = `__pref_type_${id}`;
    const tmp = `__pref_${id}`;
    return (
      `([&]() { using ${refType} = typename strucpp::setter_parameter<` +
      `decltype(&std::remove_reference_t<decltype(${propWrite.objectExpr})>::` +
      `set_${propWrite.propertyName})>::type; ` +
      `typename ${refType}::target_type ${tmp} = ${value}; ` +
      `${call}(strucpp::ref_bind(${tmp})); }())`
    );
  }

  /**
   * Remove the last field step from an access chain (for bit access / property trim).
   * Returns undefined if the chain becomes empty.
   */
  private trimLastFieldFromAccessChain(
    chain: AccessStep[],
  ): AccessStep[] | undefined {
    const trimmed = [...chain];
    for (let i = trimmed.length - 1; i >= 0; i--) {
      if (trimmed[i]!.kind === "field") {
        trimmed.splice(i, 1);
        break;
      }
    }
    return trimmed.length > 0 ? trimmed : undefined;
  }

  /**
   * The initialiser of a FUNCTION / METHOD / property result: the type's own
   * default, else every element's default for an array (`resultDefault`),
   * else what a local of the type gets, so every path returns it.
   */
  private resultInit(
    type: TypeReference,
    cppType: string,
    resultDefault?: Expression,
  ): string {
    const typeDefault =
      this.ast !== undefined &&
      (type.referenceKind ?? "none") === "none" &&
      type.arrayDimensions === undefined
        ? typeDefaultOf(this.ast, type.name)
        : undefined;
    const init = typeDefault ?? resultDefault;
    return init !== undefined
      ? ` = ${this.generateInitializer(init, cppType, type.name, type)}`
      : this.scalarTypeInit(type);
  }

  /**
   * `{}` (or `{lower bound}` for a subrange) for a variable of a TYPE that is
   * an alias of an elementary or enumeration type, or a subrange. Its C++
   * type is the raw value type, which a member or local declared without an
   * initializer leaves indeterminate. Empty for every other type.
   */
  private scalarTypeInit(type: {
    name: string;
    referenceKind?: string;
    arrayDimensions?: unknown;
  }): string {
    if (
      (type.referenceKind !== undefined && type.referenceKind !== "none") ||
      type.arrayDimensions !== undefined
    ) {
      return "";
    }
    let name = type.name.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      const td = typeNamed(this.ast, name);
      if (!td) {
        // A library subrange starts at its lower bound, a library alias as its base
        const low =
          this.librarySubrangeLows.get(name) ??
          this.librarySubrangeHeaderLows.get(name);
        if (low !== undefined) {
          return `{${formatIntegerLiteral(low, Number(low))}}`;
        }
        // A bound its header writes as an expression: the constant it declares
        const lib = this.librarySubrangeNames.get(name);
        if (lib !== undefined) return `{::strucpp::${lib}_MIN}`;
        const base = this.libraryAliasBases.get(name);
        if (base !== undefined && base !== name) {
          name = base;
          continue;
        }
        if (depth === 0 || name === "STRING" || name === "WSTRING") return "";
        return ELEMENTARY_TYPES[canonicalElementaryName(name)] ? "{}" : "";
      }
      const def = td.definition;
      if (def.kind === "SubrangeDefinition") {
        const lo = def.lowerBound;
        if (
          lo.kind === "LiteralExpression" ||
          (lo.kind === "UnaryExpression" &&
            lo.operand.kind === "LiteralExpression")
        ) {
          return `{${this.generateExpression(lo)}}`;
        }
        // A bound of literals folds; any other is the constant its `_MIN` holds
        const folded = untypedIntegerConstant(lo)?.value.toString();
        return folded !== undefined
          ? `{${formatIntegerLiteral(folded, Number(folded))}}`
          : `{::strucpp::${td.name}_MIN}`;
      }
      // A variable of the enumeration itself is an IEC_ENUM wrapper.
      if (def.kind === "EnumDefinition") return depth === 0 ? "" : "{}";
      if (
        def.kind !== "TypeReference" ||
        def.referenceKind !== "none" ||
        def.arrayDimensions ||
        def.maxLength !== undefined
      ) {
        return "";
      }
      name = def.name.toUpperCase();
    }
    return "";
  }

  /**
   * Check if a type name refers to any user-defined type (FB, interface, or struct/UDT).
   * These types should NOT get the IEC_ prefix.
   */
  protected isUserDefinedType(typeName: string): boolean {
    const upper = typeName.toUpperCase();
    return (
      this.knownFBTypes.has(upper) ||
      this.knownInterfaceTypes.has(upper) ||
      this.knownStructTypes.has(upper) ||
      this.knownProgramTypes.has(upper)
    );
  }

  /**
   * Enter a new scope for code generation. Populates currentScopeVarTypes
   * from the variable blocks of a program or function block.
   */
  private enterScope(
    varBlocks: CompilationUnit["programs"][0]["varBlocks"],
    stackBlocks: readonly VarBlock[] = [],
    /** The collision scope of `stackBlocks` (collisionScope, member-mangling.ts). */
    stackScope?: string,
  ): void {
    const memberCollisions = collisionsIn(
      this.ast,
      this.currentFBName ?? this.currentProgramName,
    );
    const stackCollisions = collisionsIn(this.ast, stackScope);
    this.stackLocals = new Set(
      stackBlocks
        .filter(
          (b) => b.blockType !== "VAR_INST" && b.blockType !== "VAR_EXTERNAL",
        )
        .flatMap((b) => b.declarations.flatMap((d) => d.names))
        .map((n) => n.toUpperCase()),
    );
    this.currentScopeVarTypes.clear();
    this.currentScopeVarRefKinds.clear();
    this.currentScopeVarTypeRefs.clear();
    this.memberMangledNames.clear();
    this.addInheritedMangledNames();
    this.scopeExternalNames = new Set(
      varBlocks
        .filter((b) => b.blockType === "VAR_EXTERNAL")
        .flatMap((b) => b.declarations.flatMap((d) => d.names))
        .map((n) => n.toUpperCase()),
    );
    // A method's own variable of an FB VAR_EXTERNAL's name is that variable there.
    for (const block of stackBlocks) {
      if (block.blockType === "VAR_EXTERNAL") continue;
      for (const decl of block.declarations) {
        for (const n of decl.names)
          this.scopeExternalNames.delete(n.toUpperCase());
      }
    }
    this.scopeInOutRefs = this.inheritedInOutRefs();
    this.scopeInOutNames = new Set();
    for (const block of varBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          if (block.blockType === "VAR_IN_OUT") {
            this.scopeInOutNames.add(name.toUpperCase());
          } else {
            this.scopeInOutNames.delete(name.toUpperCase());
          }
        }
      }
    }
    for (const block of varBlocks) {
      const fbInOut =
        block.blockType === "VAR_IN_OUT" &&
        this.currentFBName !== undefined &&
        this.knownFBTypes.has(this.currentFBName.toUpperCase()) &&
        this.currentFBVarBlocks.includes(block);
      const programName =
        this.currentProgramName ??
        (this.currentFBName !== undefined &&
        this.knownProgramTypes.has(this.currentFBName.toUpperCase())
          ? this.currentFBName
          : undefined);
      const programInOut =
        block.blockType === "VAR_IN_OUT" &&
        programName !== undefined &&
        this.ast?.programs
          .find((p) => p.name.toUpperCase() === programName.toUpperCase())
          ?.varBlocks.includes(block) === true;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          if (
            (fbInOut || programInOut) &&
            this.inOutTypeKind(decl.type) === "ref"
          ) {
            this.scopeInOutRefs.add(name.toUpperCase());
          } else {
            this.scopeInOutRefs.delete(name.toUpperCase());
          }
        }
        const cppType = this.isUserDefinedType(decl.type.name)
          ? decl.type.name
          : `IEC_${decl.type.name}`;
        for (const name of decl.names) {
          this.memberMangledNames.delete(name.toUpperCase());
          this.currentScopeVarTypes.set(name.toUpperCase(), decl.type.name);
          this.currentScopeVarTypeRefs.set(name.toUpperCase(), decl.type);
          if (
            decl.type.referenceKind !== undefined &&
            decl.type.referenceKind !== "none"
          ) {
            this.currentScopeVarRefKinds.set(
              name.toUpperCase(),
              decl.type.referenceKind,
            );
          }
          // The shared rule: a name colliding with a user type or a member
          // function of the class (see member-mangling.ts).
          // A parameter keeps its name (the signature spells it as written).
          const isParameter =
            stackBlocks.includes(block) &&
            (block.blockType === "VAR_INPUT" ||
              block.blockType === "VAR_OUTPUT" ||
              block.blockType === "VAR_IN_OUT");
          // A VAR_EXTERNAL is no member, so no member function renames it.
          if (
            (this.isUserDefinedType(decl.type.name) &&
              name.toUpperCase() === cppType.toUpperCase()) ||
            (isParameter
              ? this.currentFBImplementedMethods.has(name.toUpperCase()) ||
                stackCollisions?.has(name.toUpperCase()) === true
              : needsMemberMangling(name, decl.type.name, {
                  isUserDefinedType: (t) => this.isUserDefinedType(t),
                  shadowingNames: this.shadowingNames(),
                  collisions:
                    block.blockType === "VAR_EXTERNAL"
                      ? undefined
                      : stackBlocks.includes(block)
                        ? stackCollisions
                        : memberCollisions,
                  // A method's local keeps the interface rule (C++ lets it hide a method)
                  memberFunctions:
                    block.blockType === "VAR_EXTERNAL"
                      ? undefined
                      : stackBlocks.includes(block)
                        ? this.currentFBImplementedMethods
                        : this.currentFBInterfaceMethods,
                }))
          ) {
            this.memberMangledNames.set(name.toUpperCase(), `${name}_`);
          }
        }
      }
    }
  }

  /**
   * Exit the current scope, clearing variable type tracking.
   */
  private exitScope(): void {
    this.currentScopeVarTypes.clear();
    this.scopeInOutRefs = new Set();
    this.scopeInOutNames = new Set();
    this.stackLocals = new Set();
  }

  /**
   * Topologically sort function blocks and late structs (user STRUCTs holding
   * a function block) so that each is emitted after the FBs and late structs
   * it holds by value (Kahn's algorithm). An FB depends on its member types
   * and its EXTENDS parent; a late struct on the user FBs and late structs it
   * holds. A held type that is neither — an ARRAY or alias, emitted with the
   * other types — is resolved through to what it holds (`allTypes`), so a
   * member `pair : BeltPair` (`ARRAY[0..1] OF FB_Belt`) still orders FB_Belt
   * first. Library FBs and early types are emitted before all of these.
   */
  private topologicalSortFBs(
    fbs: CompilationUnit["functionBlocks"],
    lateTypes: readonly TypeDeclaration[] = [],
    allTypes: readonly TypeDeclaration[] = [],
    programs: readonly CompilationUnit["programs"][number][] = [],
  ): HeaderClassNode[] {
    const nodes: HeaderClassNode[] = [
      ...fbs.map((fb): HeaderClassNode => ({ kind: "functionBlock", fb })),
      ...lateTypes.map((type): HeaderClassNode => ({ kind: "type", type })),
      ...programs.map(
        (program): HeaderClassNode => ({ kind: "program", program }),
      ),
    ];
    if (nodes.length <= 1) return nodes;

    // Build key → node mapping. Keys carry the kind so an FB, PROGRAM and TYPE
    // of the same name stay apart; a name resolves to an FB, then a PROGRAM.
    const nodeName = (n: HeaderClassNode): string =>
      (n.kind === "functionBlock"
        ? n.fb.name
        : n.kind === "program"
          ? n.program.name
          : n.type.name
      ).toUpperCase();
    const keyOf = (n: HeaderClassNode): string => `${n.kind}:${nodeName(n)}`;
    const nodeMap = new Map<string, HeaderClassNode>();
    for (const n of nodes) nodeMap.set(keyOf(n), n);
    const resolve = (typeName: string): string | undefined => {
      const upper = typeName.toUpperCase();
      if (nodeMap.has(`functionBlock:${upper}`))
        return `functionBlock:${upper}`;
      if (nodeMap.has(`program:${upper}`)) return `program:${upper}`;
      if (nodeMap.has(`type:${upper}`)) return `type:${upper}`;
      return undefined;
    };
    const typeByName = new Map<string, TypeDeclaration>();
    for (const t of allTypes) typeByName.set(t.name.toUpperCase(), t);

    // The nodes `n` names as members; with `heldOnly`, the ones it needs complete
    const dependencies = (
      n: HeaderClassNode,
      heldOnly: boolean,
    ): Set<string> => {
      const self = keyOf(n);
      const nodeDeps = new Set<string>();
      const seen = new Set<string>();
      const addDep = (typeName: string | undefined): void => {
        if (typeName === undefined) return;
        const dep = resolve(typeName);
        if (dep !== undefined) {
          if (dep !== self) nodeDeps.add(dep);
          return;
        }
        // An early ARRAY or alias: depend on what it holds.
        const upper = typeName.toUpperCase();
        const type = typeByName.get(upper);
        if (type === undefined || seen.has(upper)) return;
        seen.add(upper);
        for (const held of typeNamesHeldByTypeDefinition(type.definition)) {
          addDep(held);
        }
      };
      if (n.kind === "functionBlock") {
        // A METHOD's VAR_INST is a member of the class too.
        const instBlocks = n.fb.methods.flatMap((m) =>
          m.varBlocks.filter((b) => b.blockType === "VAR_INST"),
        );
        for (const block of [...n.fb.varBlocks, ...instBlocks]) {
          // These members hold their variable's address.
          if (
            heldOnly &&
            (block.blockType === "VAR_IN_OUT" ||
              block.blockType === "VAR_EXTERNAL")
          ) {
            continue;
          }
          for (const decl of block.declarations) {
            if (heldOnly) {
              typeNamesHeldByValue(decl.type).forEach(addDep);
              continue;
            }
            addDep(decl.type.name);
            // An inline ARRAY OF a late type or an FB holds its elements.
            addDep(decl.type.elementTypeName);
          }
        }
        // Also check EXTENDS (parent FB must come first)
        addDep(n.fb.extends);
      } else if (n.kind === "program") {
        const instBlocks = n.program.methods.flatMap((m) =>
          m.varBlocks.filter((b) => b.blockType === "VAR_INST"),
        );
        for (const block of [...n.program.varBlocks, ...instBlocks]) {
          if (
            heldOnly &&
            (block.blockType === "VAR_IN_OUT" ||
              block.blockType === "VAR_EXTERNAL")
          ) {
            continue;
          }
          for (const decl of block.declarations) {
            if (heldOnly) {
              typeNamesHeldByValue(decl.type).forEach(addDep);
              continue;
            }
            addDep(decl.type.name);
            addDep(decl.type.elementTypeName);
          }
        }
      } else {
        for (const held of typeNamesHeldByTypeDefinition(n.type.definition)) {
          addDep(held);
        }
      }
      return nodeDeps;
    };
    const deps = new Map<string, Set<string>>();
    for (const n of nodes) deps.set(keyOf(n), dependencies(n, false));

    // Kahn's algorithm
    const inDegree = new Map<string, number>();
    for (const n of nodes) {
      inDegree.set(keyOf(n), deps.get(keyOf(n))!.size);
    }

    const queue: string[] = [];
    for (const [key, degree] of inDegree) {
      if (degree === 0) queue.push(key);
    }

    const sorted: HeaderClassNode[] = [];
    const drain = (): void => {
      while (queue.length > 0) {
        const key = queue.shift()!;
        sorted.push(nodeMap.get(key)!);

        // Reduce in-degree for nodes that depend on this one
        for (const [nodeKey, nodeDeps] of deps) {
          if (nodeDeps.has(key)) {
            nodeDeps.delete(key);
            const newDeg = inDegree.get(nodeKey)! - 1;
            inDegree.set(nodeKey, newDeg);
            if (newDeg === 0) queue.push(nodeKey);
          }
        }
      }
    };
    drain();

    // A cycle through a pointer, reference or VAR_IN_OUT: for what is left, only
    // what is held by value has to come first
    if (sorted.length < nodes.length) {
      const placed = new Set(sorted.map(keyOf));
      for (const n of nodes) {
        const key = keyOf(n);
        if (placed.has(key)) continue;
        const held = dependencies(n, true);
        for (const p of placed) held.delete(p);
        deps.set(key, held);
        inDegree.set(key, held.size);
        if (held.size === 0) queue.push(key);
      }
      drain();
    }

    // A cycle of values (refused elsewhere): the rest in original order
    if (sorted.length < nodes.length) {
      for (const n of nodes) {
        if (!sorted.includes(n)) {
          sorted.push(n);
        }
      }
    }

    return sorted;
  }

  /**
   * Check if a function call statement is actually an FB invocation.
   * Returns the FB type name if it is, undefined otherwise.
   *
   * `isElementCall` distinguishes `units[0]()` from `units()`: there the
   * declared type is the array, so the instance type is its element type.
   */
  private getFBInvocationType(
    functionName: string,
    instance?: Expression,
  ): string | undefined {
    const isElementCall = instance !== undefined;
    if (instance?.kind === "VariableExpression") {
      let reached = this.declaredStoreType(instance);
      if (reached === undefined) {
        const chain = instance.accessChain;
        const lastStep = chain?.[chain.length - 1];
        if (
          lastStep?.kind === "subscript" &&
          lastStep.pointerElement === true &&
          lastStep.pointerTarget !== undefined
        ) {
          reached = { name: lastStep.pointerTarget, referenceKind: "none" };
        }
      }
      if (
        reached !== undefined &&
        (reached.referenceKind ?? "none") === "none" &&
        reached.arrayDimensions === undefined
      ) {
        const targetName = this.fbAliasTarget(reached.name);
        if (
          this.isFBType(targetName) ||
          this.knownProgramTypes.has(targetName.toUpperCase())
        ) {
          return targetName;
        }
      }
    }
    // `pf^(…)`, `a.b.fb(…)`, `fbs[i][j](…)`: the function block a pointer or
    // reference points at, a member instance, or an array of arrays' element
    if (
      instance?.kind === "VariableExpression" &&
      (instance.isDereference ||
        (instance.accessChain ?? []).length > 1 ||
        (instance.accessChain ?? []).some((s) => s.kind !== "subscript"))
    ) {
      const rootUpper = instance.name.toUpperCase();
      const globalType = this.namespaceGlobalTypeRef(rootUpper);
      const program = this.reachedProgramNamed(rootUpper);
      const base: TypeReference | undefined =
        rootUpper === "THIS" && this.currentFBName !== undefined
          ? {
              kind: "TypeReference",
              sourceSpan: instance.sourceSpan,
              name: this.currentFBName,
              isReference: false,
              referenceKind: "none",
            }
          : rootUpper === "SUPER" && this.currentFBExtends !== undefined
            ? {
                kind: "TypeReference",
                sourceSpan: instance.sourceSpan,
                name: this.currentFBExtends,
                isReference: false,
                referenceKind: "none",
              }
            : (this.currentScopeVarTypeRefs.get(rootUpper) ??
              globalType ??
              (program !== undefined
                ? {
                    kind: "TypeReference",
                    sourceSpan: instance.sourceSpan,
                    name: program,
                    isReference: false,
                    referenceKind: "none",
                  }
                : undefined));
      const target =
        base === undefined
          ? undefined
          : resolveAccessType(base, instance, this.accessLookup);
      if (
        target === undefined ||
        (target.referenceKind !== undefined &&
          target.referenceKind !== "none" &&
          target.referenceKind !== "reference_to") ||
        target.arrayDimensions !== undefined
      ) {
        return undefined;
      }
      const targetName = this.fbAliasTarget(target.name);
      return this.isFBType(targetName) ? targetName : undefined;
    }
    // `units[0](…)` on a file-level global array (not shadowed here)
    const globalArray = isElementCall
      ? this.namespaceGlobalTypeRef(functionName.toUpperCase())
      : undefined;
    if (globalArray?.arrayDimensions !== undefined) {
      const element = globalArray.elementTypeName ?? globalArray.name;
      return this.isFBType(element) ? element : undefined;
    }
    if (!isElementCall) {
      const upper = functionName.toUpperCase();
      const typeRef =
        this.currentScopeVarTypeRefs.get(upper) ??
        this.globalVarTypeRef(upper) ??
        this.inheritedMemberTypeRef(upper);
      if (this.pointerLikeTypeRef(typeRef)) return undefined;
    }
    const declaredType = isElementCall
      ? (this.currentScopeVarTypes.get(functionName.toUpperCase()) ??
        globalArray?.name)
      : this.invocationTargetType(functionName);
    if (!declaredType) return undefined;
    const declaredVarType = isElementCall
      ? this.ast
        ? resolveArrayElementTypeUtil(declaredType, this.ast)
        : undefined
      : declaredType;
    // `TYPE AL : FB;`: an instance of the alias calls the function block
    const varType =
      declaredVarType === undefined
        ? undefined
        : this.fbAliasTarget(declaredVarType);
    if (
      varType &&
      (this.isFBType(varType) ||
        this.knownProgramTypes.has(varType.toUpperCase()))
    ) {
      return varType;
    }
    return undefined;
  }

  /** The function block a user TYPE alias (chain) names, else `name`. */
  private fbAliasTarget(name: string): string {
    let current = name;
    for (let depth = 0; depth < 16 && this.ast; depth++) {
      if (this.isFBType(current)) return current;
      const upper = current.toUpperCase();
      const def: TypeDefinition | undefined =
        typeNamed(this.ast, upper)?.definition ??
        this._symbolTables?.lookupType(upper)?.declaration?.definition;
      if (def !== undefined) {
        if (def.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
          return name;
        }
        const kind = def.referenceKind ?? "none";
        if (kind !== "none" && kind !== "reference_to") return name;
        current = def.name;
        continue;
      }
      const base = this.libraryAliasBases.get(upper);
      if (base === undefined || base === upper) return name;
      current = base;
    }
    return name;
  }

  /**
   * `a.b.fb(args)` (a method call the type checker found to name a function
   * block member) as an invocation of the instance `a.b.fb`.
   */
  private memberInstanceCall(
    call: MethodCallExpression,
  ): FunctionCallExpression | undefined {
    const object = call.object;
    if (object.kind !== "VariableExpression") return undefined;
    if (call.fbInstanceCall !== true && !this.testFbMemberCall(call)) {
      return undefined;
    }
    if (object.name.toUpperCase() === "SUPER") return undefined;
    const steps: AccessStep[] = [
      ...(object.accessChain ??
        object.fieldAccess.map(
          (name): AccessStep => ({ kind: "field", name }),
        )),
      { kind: "field", name: call.methodName },
    ];
    const instance: VariableExpression = {
      ...object,
      fieldAccess: [...object.fieldAccess, call.methodName],
      accessChain: steps,
      sourceSpan: call.sourceSpan,
    };
    return {
      kind: "FunctionCallExpression",
      sourceSpan: call.sourceSpan,
      functionName: object.name,
      arguments: call.arguments,
      ...(call.omittedArguments !== undefined
        ? { omittedArguments: call.omittedArguments }
        : {}),
      instance,
    };
  }

  /**
   * `THIS.member(args)` or `SUPER^.member(args)` where `member` is an FB
   * instance member, not a method: the call invokes that instance.
   */
  private selfMemberInstanceCall(
    call: FunctionCallExpression,
  ): FunctionCallExpression | undefined {
    if (call.instance !== undefined) return undefined;
    const parts = call.functionName.split(".");
    if (parts.length !== 2) return undefined;
    const prefix = parts[0]!.toUpperCase();
    const owner =
      prefix === "THIS"
        ? this.currentFBName
        : prefix === "SUPER"
          ? this.currentFBExtends
          : undefined;
    if (owner === undefined) return undefined;
    const member = parts[1]!;
    if (this.findMethodDeclaration(owner, member) !== undefined)
      return undefined;
    const memberType = this.resolveMemberType(owner, member);
    if (memberType === undefined) return undefined;
    const target = this.fbAliasTarget(memberType);
    if (
      !this.isFBType(target) &&
      !this.knownProgramTypes.has(target.toUpperCase())
    ) {
      return undefined;
    }
    const instance: VariableExpression = {
      kind: "VariableExpression",
      sourceSpan: call.sourceSpan,
      name: prefix,
      subscripts: [],
      fieldAccess: [member],
      isDereference: false,
      accessChain: [{ kind: "field", name: member }],
      ...(prefix === "THIS" && call.selfCaret === true
        ? { selfCaret: true as const }
        : {}),
      ...(prefix === "SUPER" && call.bareCaret === true
        ? { bareCaret: true as const }
        : {}),
    };
    return {
      kind: "FunctionCallExpression",
      sourceSpan: call.sourceSpan,
      functionName: prefix,
      arguments: call.arguments,
      ...(call.omittedArguments !== undefined
        ? { omittedArguments: call.omittedArguments }
        : {}),
      instance,
      ...(call.selfCaret === true ? { selfCaret: true as const } : {}),
      ...(call.bareCaret === true ? { bareCaret: true as const } : {}),
    };
  }

  /**
   * In a test main, whose bodies the type checker does not annotate: `method`
   * of the object's STRUCT or FB type is an FB instance (or program).
   */
  private testFbMemberCall(call: MethodCallExpression): boolean {
    const object = call.object;
    if (object.kind !== "VariableExpression") return false;
    const upper = object.name.toUpperCase();
    const program = this.reachedProgramNamed(upper);
    const base: TypeReference | undefined =
      this.currentScopeVarTypeRefs.get(upper) ??
      this.globalVarTypeRef(upper) ??
      this.namespaceGlobalTypeRef(upper) ??
      (program !== undefined
        ? {
            kind: "TypeReference",
            sourceSpan: object.sourceSpan,
            name: program,
            isReference: false,
            referenceKind: "none",
          }
        : undefined);
    if (base === undefined) return false;
    const reached = resolveAccessType(base, object, this.accessLookup);
    if (
      reached === undefined ||
      (reached.referenceKind ?? "none") !== "none" ||
      reached.arrayDimensions !== undefined
    ) {
      return false;
    }
    const member = this.accessLookup.field(reached.name, call.methodName)?.type;
    if (
      member === undefined ||
      (member.referenceKind ?? "none") !== "none" ||
      member.arrayDimensions !== undefined
    ) {
      return false;
    }
    const name = this.fbAliasTarget(member.name);
    return (
      this.isFBType(name) || this.knownProgramTypes.has(name.toUpperCase())
    );
  }

  /**
   * The declared type of a call target written as a name: a variable of the
   * scope, else a file-level or library VAR_GLOBAL; for `a.b.c` the type of
   * member `c` reached from `a` (undefined when any step is not a field).
   */
  private invocationTargetType(functionName: string): string | undefined {
    const [root, ...members] = functionName.split(".");
    const rootUpper = root!.toUpperCase();
    // `NAME(...)` inside a class with a method NAME calls the method, as the checker resolves it.
    if (
      members.length === 0 &&
      this.isGlobalHiddenByMemberFunction(rootUpper)
    ) {
      return undefined;
    }
    let type =
      this.currentScopeVarTypes.get(rootUpper) ??
      this.inheritedMemberTypeName(rootUpper) ??
      this.namespaceGlobalType(rootUpper) ??
      this.reachedProgramNamed(rootUpper);
    // A member of an alias (`TYPE A : S;`) is the aliased type's
    for (const member of members) {
      type =
        this.resolveMemberType(type, member) ??
        (type === undefined
          ? undefined
          : this.resolveMemberType(this.stringAliasBase(type), member));
    }
    return type;
  }

  /** The current FB inherits a member `upper` from a base (a base's VAR_EXTERNAL is none). */
  private inheritsOwnMember(upper: string): boolean {
    const seen = new Set<string>();
    let current = this.currentFBExtends;
    while (current !== undefined && !seen.has(current.toUpperCase())) {
      const base = current.toUpperCase();
      seen.add(base);
      const fb = blockNamed(this.ast, base);
      if (!fb) return false;
      for (const block of fb.varBlocks) {
        if (block.blockType === "VAR_EXTERNAL") continue;
        for (const d of block.declarations) {
          if (d.names.some((n) => n.toUpperCase() === upper)) return true;
        }
      }
      current = fb.extends;
    }
    return false;
  }

  /** Declared type name of a member the current FB inherits from a base. */
  private inheritedMemberTypeName(upper: string): string | undefined {
    const seen = new Set<string>();
    let current = this.currentFBExtends;
    while (current !== undefined && !seen.has(current.toUpperCase())) {
      const base = current.toUpperCase();
      seen.add(base);
      const fb = blockNamed(this.ast, base);
      if (!fb) return this.libraryBaseFieldType(base, upper);
      for (const block of fb.varBlocks) {
        for (const d of block.declarations) {
          if (d.names.some((n) => n.toUpperCase() === upper)) {
            return d.type.name;
          }
        }
      }
      current = fb.extends;
    }
    return undefined;
  }

  /** Declared type of a file-level or library VAR_GLOBAL not shadowed here. */
  private namespaceGlobalTypeRef(upper: string): TypeReference | undefined {
    if (this.currentScopeVarTypes.has(upper)) return undefined;
    if (this.namespaceGlobalType(upper) === undefined) return undefined;
    const sym = this._symbolTables?.globalScope.lookup(upper);
    if (sym?.kind === "variable") return sym.declaration.type;
    // A test main has no symbol tables: the AST's own declaration
    return this._symbolTables === undefined
      ? this.globalDeclType(upper)
      : undefined;
  }

  /** The type of the variable an access path starts at: a local or member, else a file-level or library global. */
  private rootVariableType(upper: string): string | undefined {
    const own = this.currentScopeVarTypes.get(upper);
    if (own !== undefined) return own;
    // A member a base FB declares shadows a global; a base this unit does not
    // declare (a library FB) has members unknown here, so no global is assumed.
    if (this.currentFBExtends !== undefined) {
      const inherited = this.inheritedMemberTypeName(upper);
      if (inherited !== undefined) return inherited;
      if (!this.baseChainDeclared()) return undefined;
    }
    return this.namespaceGlobalType(upper);
  }

  /** Every base of the current FB is declared in this unit. */
  private baseChainDeclared(): boolean {
    const seen = new Set<string>();
    let current = this.currentFBExtends;
    while (current !== undefined && !seen.has(current.toUpperCase())) {
      const base = current.toUpperCase();
      seen.add(base);
      const fb = blockNamed(this.ast, base);
      if (!fb) return false;
      current = fb.extends;
    }
    return true;
  }

  /** Declared type name of a file-level or library VAR_GLOBAL not shadowed here. */
  private namespaceGlobalType(upper: string): string | undefined {
    if (this.isCurrentFunctionResult(upper)) return undefined;
    if (this.reachedProgramNamed(upper) !== undefined) return undefined;
    if (!this.isNamespaceGlobal(upper)) return undefined;
    const sym = this._symbolTables?.globalScope.lookup(upper);
    // A VAR_GLOBAL CONSTANT is a constant symbol with the same declaration.
    if (sym?.kind === "variable" || sym?.kind === "constant") {
      return sym.declaration.type.name;
    }
    // A test main is generated without symbol tables: the AST's own file-level
    // globals still name the type, so a member path reaches the class scope.
    return this.ast
      ? collectFileScopeGlobals(this.ast).get(upper)?.typeName
      : undefined;
  }

  /**
   * Generate code for an FB invocation.
   * Pattern: assign inputs → call operator() → capture outputs
   */
  /**
   * Extract implicit EN/ENO arguments from a function/FB call.
   * Returns the EN condition expression, ENO target variable, and the
   * remaining arguments with EN/ENO stripped out.
   */
  private extractEnEno(args: Argument[]): {
    enExpr: string | null;
    enoVar: Expression | null;
    filteredArgs: Argument[];
  } {
    let enExpr: string | null = null;
    let enoVar: Expression | null = null;
    const filteredArgs: Argument[] = [];

    for (const arg of args) {
      const nameUpper = arg.name?.toUpperCase();
      if (nameUpper === "EN" && !arg.isOutput) {
        enExpr = this.generateExpression(arg.value);
      } else if (nameUpper === "ENO" && arg.isOutput) {
        enoVar = arg.value;
      } else {
        filteredArgs.push(arg);
      }
    }

    return { enExpr, enoVar, filteredArgs };
  }

  /** `call` without its EN/ENO arguments, ordered as `call` is (sequencedCalls). */
  private strippedCall<T extends FunctionCallExpression | MethodCallExpression>(
    call: T,
    filteredArgs: Argument[],
  ): T {
    const stripped: T = { ...call, arguments: filteredArgs };
    if (this.sequencedCalls.has(call)) this.sequencedCalls.add(stripped);
    if (this.defaultsAfterArguments.has(call)) {
      this.defaultsAfterArguments.add(stripped);
    }
    return stripped;
  }

  /**
   * Check if a function call argument list contains EN or ENO implicit parameters.
   */
  private hasEnEno(args: Argument[]): boolean {
    return args.some((a) => {
      const n = a.name?.toUpperCase();
      return (n === "EN" && !a.isOutput) || (n === "ENO" && a.isOutput);
    });
  }

  /**
   * Emit an EN/ENO wrapper around a body-emitting callback.
   *
   * Two ENO sinks are reflected uniformly:
   *   - `enoVar`              — the caller's `ENO => var` target, if any.
   *   - `instanceEnoTarget`   — the FB instance's implicit ENO member
   *                             (e.g. `inst.ENO`), passed for FB calls so
   *                             `IF inst.ENO THEN ...` reads the right
   *                             value.  null for plain function calls.
   *
   * Both sinks are written every time so they can't carry stale values
   * across calls.  Per IEC 61131-3 §6.4.1.3, ENO defaults to TRUE when
   * EN is omitted — so an unguarded call writes TRUE to every sink it
   * has, which also overwrites any FALSE left behind by a prior gated
   * invocation.
   */
  private emitEnEnoWrapper(
    indent: string,
    enExpr: string | null,
    enoVar: Expression | null,
    emitBody: (bodyIndent: string) => void,
    instanceEnoTarget: string | null = null,
    instanceEnoDeclared = false,
  ): void {
    // A declared BOOL ENO: TRUE before the body, which may clear it; the
    // caller's ENO => target then reads it.
    if (instanceEnoDeclared && instanceEnoTarget !== null) {
      const copyOut = (atIndent: string, value: string): void => {
        if (enoVar !== null) this.emitCaptureToLvalue(enoVar, value, atIndent);
      };
      const run = (atIndent: string): void => {
        this.emit(`${atIndent}${instanceEnoTarget} = true;`);
        emitBody(atIndent);
        copyOut(atIndent, instanceEnoTarget);
      };
      if (enExpr === null) {
        run(indent);
        return;
      }
      const bodyIndent = indent + this.options.indent;
      this.emit(`${indent}if (${enExpr}) {`);
      run(bodyIndent);
      this.emit(`${indent}} else {`);
      this.emit(`${bodyIndent}${instanceEnoTarget} = false;`);
      copyOut(bodyIndent, "false");
      this.emit(`${indent}}`);
      return;
    }
    // The caller's ENO => target is a store (a VAR_EXTERNAL writes through)
    const writeTargets = (atIndent: string, value: boolean): void => {
      if (enoVar !== null) {
        this.emitCaptureToLvalue(enoVar, String(value), atIndent);
      }
      if (instanceEnoTarget !== null) {
        this.emit(`${atIndent}${instanceEnoTarget} = ${value};`);
      }
    };

    if (enExpr !== null) {
      const bodyIndent = indent + this.options.indent;
      this.emit(`${indent}if (${enExpr}) {`);
      emitBody(bodyIndent);
      writeTargets(bodyIndent, true);
      this.emit(`${indent}} else {`);
      writeTargets(bodyIndent, false);
      this.emit(`${indent}}`);
    } else {
      emitBody(indent);
      writeTargets(indent, true);
    }
  }

  private generateFBInvocation(
    call: FunctionCallExpression,
    indent: string,
    program?: string,
  ): void {
    // `fbs[Next()](i := 1, o => x)`: several statements name the instance
    if (
      call.instance !== undefined &&
      this.changingIndices(call.instance).length > 0
    ) {
      this.emit(`${indent}{`);
      const inner = indent + this.options.indent;
      const held = this.holdIndices(call.instance, inner);
      this.generateFBInvocation(call, inner, program);
      for (const ix of held) this.argumentSnapshots.delete(ix);
      this.emit(`${indent}}`);
      return;
    }
    const rawName = this.resolveVariableBaseName(call.functionName);

    // Calling a function-block instance that is a shared global: not yet
    // supported (see generateVariableExpression for the rationale). An FB call
    // mutates instance state and reads its outputs across several emitted
    // lines; doing that safely needs a single with_lock() spanning the whole
    // call, which is a follow-up phase. Fail loudly.
    if (
      this.compositeExternals.has(call.functionName.toUpperCase()) &&
      this.scopeRefKind(call.functionName.toUpperCase()) !== "reference_to"
    ) {
      throw new Error(
        `Shared global '${call.functionName}' is a function-block instance and ` +
          `is invoked in a program body. Calling a shared function-block global ` +
          `is not yet supported in the mutex-based shared-global model — scalar ` +
          `globals only for now.`,
      );
    }

    // `units[0](…)` invokes an element rather than a bare instance: the target
    // is the subscripted expression, and the FB type is the array's element
    // type. Everything below (input assignment, the call, inout copy-back,
    // output capture) then works against that expression unchanged.
    // `PRG_A(...)`: the body of a reached program's one shared instance.
    const instanceName =
      program !== undefined
        ? this.sharedProgramInstance(program)
        : call.instance !== undefined
          ? this.generateExpression(call.instance)
          : rawName.includes(".")
            ? this.generateExpression(this.dottedInstanceExpression(call))
            : this.scopeRefKind(rawName.toUpperCase()) === "reference_to" ||
                this.isGlobalReferenceRoot(rawName.toUpperCase())
              ? this.refTarget(
                  this.programExternals.has(rawName.toUpperCase())
                    ? this.sharedReferenceBinding(rawName)
                    : (this.memberMangledNames.get(rawName.toUpperCase()) ??
                        rawName),
                  rawName,
                  call,
                )
              : this.scopeInOutRefs.has(rawName.toUpperCase())
                ? `(*${this.memberMangledNames.get(rawName.toUpperCase()) ?? rawName})`
                : (this.varInstMangledNames.get(rawName.toUpperCase()) ??
                  this.memberMangledNames.get(rawName.toUpperCase()) ??
                  rawName);

    // Extract implicit EN/ENO parameters
    const { enExpr, enoVar, filteredArgs } = this.extractEnEno(call.arguments);

    // Resolve FB type for positional argument mapping
    const fbTypeName =
      program ?? this.getFBInvocationType(call.functionName, call.instance);
    // A PROGRAM's own instance or a variable of PROGRAM type: run() it.
    const programType =
      program ??
      (fbTypeName !== undefined &&
      this.knownProgramTypes.has(fbTypeName.toUpperCase())
        ? fbTypeName
        : undefined);
    // Parameters a positional argument binds, in declaration order.
    const positionalParams =
      programType !== undefined
        ? this.programInputNames(programType)
        : this.fbPositionalParams(fbTypeName);

    // Bind each argument to its parameter (named or positional) before the
    // call: an input is assigned, an in-out refers to the argument.
    const namedParams = claimedArgumentSlots(
      filteredArgs,
      call.omittedArguments,
    );
    const freeParams = positionalParams?.filter(
      (p) => !namedParams.has(p.toUpperCase()),
    );
    const bindings: Array<{ arg: Argument; param: string }> = [];
    let positionalIndex = 0;
    for (const arg of filteredArgs) {
      if (arg.isOutput) continue;
      const param =
        arg.name ??
        (freeParams !== undefined ? freeParams[positionalIndex] : undefined);
      if (arg.name === undefined) positionalIndex++;
      if (param === undefined) {
        // Positional argument without type info — emit as warning comment
        this.emit(
          `${indent}// WARNING: positional argument ${positionalIndex - 1} could not be resolved`,
        );
        continue;
      }
      bindings.push({ arg, param });
    }

    // An in-out passed by copy (another type, a UNION member) binds a
    // temporary that must outlive the call: the call then sits in a block.
    const kindOf = (param: string): ReturnType<CodeGenerator["inOutKind"]> =>
      this.inOutKind(fbTypeName, param);
    const byCopy = (b: { arg: Argument; param: string }): boolean =>
      kindOf(b.param) === "ref" &&
      (b.arg.inOutCopy === true ||
        b.arg.inOutBindsTarget === true ||
        (b.arg.value.kind === "VariableExpression" &&
          (b.arg.value.unionMember === true ||
            b.arg.value.inOutInterfaceHold !== undefined)));
    // ARRAY[*] OF STRING given a fixed array: through a ViewArgument, which
    // copies when the element lengths differ
    const viewHeld = (b: { arg: Argument; param: string }): boolean =>
      kindOf(b.param) === "view" &&
      this.fbViewOfStrings(fbTypeName, b.param) &&
      b.arg.value.kind === "VariableExpression" &&
      this.isFixedArrayArgument(b.arg.value);
    const interfaceHeld = (b: { arg: Argument; param: string }): boolean => {
      const kind = kindOf(b.param);
      if (kind === "ref" || kind === "view" || kind === "legacy") return false;
      if (fbTypeName === undefined) return false;
      const field = this.accessLookup.field(fbTypeName, b.param);
      if (
        field === undefined ||
        !this.isInterfaceType(field.type.name) ||
        (field.type.referenceKind ?? "none") !== "none" ||
        field.type.arrayDimensions !== undefined
      ) {
        return false;
      }
      return this.interfaceArgumentNeedsTemp(b.arg.value);
    };
    const tempHeld = (b: { arg: Argument }): boolean =>
      b.arg.inOutTemp === true;
    const outerIndent = indent;
    if (
      bindings.some(
        (b) => tempHeld(b) || byCopy(b) || viewHeld(b) || interfaceHeld(b),
      )
    ) {
      this.emit(`${indent}{`);
      indent = indent + this.options.indent;
    }

    const copyOuts: Array<{ target: Expression; source: string }> = [];
    const copyBacks: string[] = [];
    const unbinds: string[] = [];
    const held: Expression[] = [];
    for (const binding of bindings) {
      const { arg, param } = binding;
      const member = `${instanceName}.${this.fbParamMemberName(param, fbTypeName)}`;
      const kind = kindOf(param);
      if (kind === "legacy") {
        // A library built before by-reference in-outs: copy in and back.
        this.warnLegacyInOutLibrary(fbTypeName, call);
        this.emit(
          `${indent}${member} = ${this.generateExpression(arg.value)};`,
        );
        copyOuts.push({ target: arg.value, source: member });
      } else if (kind === "view" && arg.inOutTemp === true) {
        const tmp = `__io_${this.tempVarCounter++}`;
        const type = this.inOutTypeRef(fbTypeName, param);
        const decl =
          type !== undefined
            ? this.vlaBackingDeclaration(tmp, arg.value, type)
            : `auto ${tmp} = ${this.generateExpression(arg.value)};`;
        this.emit(`${indent}${decl}`);
        this.emit(`${indent}${member} = ${tmp};`);
        unbinds.push(`${member} = decltype(${member})();`);
      } else if (kind === "view" && viewHeld(binding)) {
        const tmp = `__io_${this.tempVarCounter++}`;
        const target = this.inOutBindTarget(arg.value, param, call);
        this.emit(
          `${indent}strucpp::ViewArgument<decltype(${member}), std::decay_t<decltype(${target})>> ${tmp}(${target});`,
        );
        this.emit(`${indent}${member} = ${tmp}.target();`);
        copyBacks.push(`${tmp}.copy_back();`);
        unbinds.push(`${member} = decltype(${member})();`);
      } else if (kind === "view") {
        // ARRAY[*]: the view refers to the caller's array.
        this.emit(
          `${indent}${member} = ${this.inOutBindTarget(arg.value, param, call)};`,
        );
        if (this.isStackRooted(arg.value)) {
          unbinds.push(`${member} = decltype(${member})();`);
        }
      } else if (kind === "ref" && arg.inOutTemp === true) {
        const tmp = `__io_${this.tempVarCounter++}`;
        this.emit(`${indent}decltype(${member})::value_type ${tmp};`);
        this.emit(`${indent}${tmp} = ${this.generateExpression(arg.value)};`);
        this.emit(`${indent}${member}.bind(${tmp});`);
        unbinds.push(`${member}.unbind();`);
      } else if (
        kind === "ref" &&
        byCopy(binding) &&
        this.fbInOutType(fbTypeName, param)?.referenceKind === "reference_to"
      ) {
        // A REFERENCE TO in-out: a reference bound to the variable, or to a
        // copy of it of the reference's target type
        const tmp = `__io_${this.tempVarCounter++}`;
        const refType = `decltype(${member})::value_type`;
        const value = arg.value;
        const upper =
          value.kind === "VariableExpression" ? value.name.toUpperCase() : "";
        if (
          arg.inOutBindsTarget === true &&
          value.kind === "VariableExpression" &&
          value.unionMember !== true &&
          !this.programExternals.has(upper) &&
          !this.compositeExternals.has(upper) &&
          this.lastFieldBitIndex(value) === undefined
        ) {
          this.emit(
            `${indent}${refType} ${tmp}(${this.generateLvalue(value)});`,
          );
        } else {
          held.push(...this.holdIndices(value, indent));
          this.emit(`${indent}${refType}::target_type ${tmp}_v;`);
          this.emit(`${indent}${tmp}_v = ${this.generateExpression(value)};`);
          this.emit(`${indent}${refType} ${tmp}(${tmp}_v);`);
          copyOuts.push({ target: value, source: `${tmp}_v` });
        }
        this.emit(`${indent}${member}.bind(${tmp});`);
        unbinds.push(`${member}.unbind();`);
      } else if (
        kind === "ref" &&
        arg.value.kind === "VariableExpression" &&
        arg.value.inOutInterfaceHold !== undefined
      ) {
        // An interface in-out: the interface variable itself, or a temporary
        // referring to the instance given (chosen by its C++ type)
        const tmp = `__io_${this.tempVarCounter++}`;
        this.emit(`${indent}decltype(${member})::value_type ${tmp};`);
        this.emit(
          `${indent}${member}.bind(strucpp::itf_bind_target(${this.generateLvalue(arg.value)}, ${tmp}));`,
        );
        unbinds.push(`${member}.unbind();`);
      } else if (
        kind === "ref" &&
        arg.inOutAliasBase === true &&
        arg.value.kind === "VariableExpression" &&
        this.bindsAliasValue(arg.value)
      ) {
        // A TYPE alias in-out given its base type: the variable's value itself
        this.emit(
          `${indent}${member}.bind(strucpp::iec_value_ref(${this.inOutBindTarget(arg.value, param, call)}));`,
        );
        if (this.isStackRooted(arg.value)) unbinds.push(`${member}.unbind();`);
      } else if (kind === "ref" && byCopy(binding)) {
        const tmp = `__io_${this.tempVarCounter++}`;
        held.push(...this.holdIndices(arg.value, indent));
        const { copyIn, copyBack } = this.copiedInOut(
          this.fbInOutType(fbTypeName, param),
          arg.value,
        );
        this.emit(`${indent}decltype(${member})::value_type ${tmp};`);
        this.emit(`${indent}${tmp} = ${copyIn};`);
        this.emit(`${indent}${member}.bind(${tmp});`);
        copyOuts.push({ target: arg.value, source: copyBack(tmp) });
        unbinds.push(`${member}.unbind();`);
      } else if (kind === "ref") {
        this.emit(
          `${indent}${member}.bind(${this.inOutBindTarget(arg.value, param, call)});`,
        );
        if (this.isStackRooted(arg.value)) unbinds.push(`${member}.unbind();`);
      } else {
        this.emit(
          `${indent}${member} = ${this.fbInputArgument(fbTypeName, param, arg.value, member, indent)};`,
        );
      }
    }

    // Capture output arguments (=> syntax), excluding ENO (already handled)
    const captureOutputs = (atIndent: string): void => {
      for (const arg of filteredArgs) {
        if (arg.name && arg.isOutput) {
          const member = `${instanceName}.${this.fbParamMemberName(arg.name, fbTypeName)}`;
          let source = kindOf(arg.name) === "ref" ? `(*${member})` : member;
          // An LTIME output captured into a TIME: converted, as by LTIME_TO_TIME
          const out =
            fbTypeName === undefined
              ? undefined
              : this.accessLookup.field(fbTypeName, arg.name)?.type;
          if (
            out !== undefined &&
            (out.referenceKind ?? "none") === "none" &&
            this.elementaryThroughAliases(out.name) === "LTIME" &&
            this.temporalBase(arg.value) === "TIME"
          ) {
            source = `LTIME_TO_TIME_VALUE(static_cast<int64_t>(${source}))`;
          }
          // A TIME (or date and time kind) output into a long form's `p^`
          if (out !== undefined && (out.referenceKind ?? "none") === "none") {
            source = this.shortIntoLongPointee(
              arg.value,
              canonicalElementaryName(this.elementaryThroughAliases(out.name)),
              source,
            );
          }
          this.emitCaptureToLvalue(
            arg.value,
            arg.addressInto === undefined
              ? source
              : this.addressAsInteger(arg.addressInto, source),
            atIndent,
          );
        }
      }
    };

    // Call the FB/program execution body, wrapped with EN/ENO logic.
    // Pass the FB instance's ENO field so source code can read
    // `inst.ENO` after the invocation and see the right value.
    // With EN, the copy-outs and output captures run only when the body does.
    this.emitEnEnoWrapper(
      indent,
      enExpr,
      enoVar,
      (bi) => {
        if (programType !== undefined) {
          this.emit(`${bi}${instanceName}.run();`);
        } else {
          this.emitPOUCallLine(instanceName, call.functionName, bi);
        }
        if (enExpr !== null) {
          for (const { target, source } of copyOuts) {
            this.emitCaptureToLvalue(target, source, bi);
          }
          for (const line of copyBacks) this.emit(`${bi}${line}`);
          captureOutputs(bi);
        }
      },
      `${instanceName}.ENO`,
      fbTypeName !== undefined && this.declaredEnoType(fbTypeName) === "BOOL",
    );

    // Copy-outs of in-outs passed by copy, then the bindings that end with
    // the call (their targets live on this body's stack).
    if (enExpr === null) {
      for (const { target, source } of copyOuts) {
        this.emitCaptureToLvalue(target, source, indent);
      }
      for (const line of copyBacks) this.emit(`${indent}${line}`);
    }
    for (const line of unbinds) this.emit(`${indent}${line}`);
    for (const ix of held) this.argumentSnapshots.delete(ix);
    if (indent !== outerIndent) this.emit(`${outerIndent}}`);
    indent = outerIndent;

    if (enExpr === null) captureOutputs(indent);
  }

  /** VAR_IN_OUT `param` of FB `fbTypeName` is an ARRAY[*] OF STRING or WSTRING. */
  private fbViewOfStrings(
    fbTypeName: string | undefined,
    param: string,
  ): boolean {
    const name =
      this.fbInOutType(fbTypeName, param)?.name ??
      (fbTypeName === undefined
        ? undefined
        : this.libraryFBFieldTypes.get(
            `${fbTypeName.toUpperCase()}.${param.toUpperCase()}`,
          ));
    const vla = name === undefined ? null : VLA_TYPE_NAME.exec(name);
    return vla !== null && /^W?STRING$/i.test(vla[2]!);
  }

  /** `value` is a variable (or member) of a fixed-size array type, not an ARRAY[*] view. */
  private isFixedArrayArgument(value: VariableExpression): boolean {
    const hasAccess =
      value.subscripts.length > 0 ||
      value.fieldAccess.length > 0 ||
      value.isDereference ||
      (value.accessChain !== undefined && value.accessChain.length > 0);
    const root =
      this.currentScopeVarTypeRefs.get(value.name.toUpperCase()) ??
      this.namespaceGlobalTypeRef(value.name.toUpperCase());
    const type =
      root !== undefined && hasAccess
        ? resolveAccessType(root, value, this.accessLookup)
        : root;
    return (
      type !== undefined &&
      type.arrayDimensions !== undefined &&
      !VLA_TYPE_NAME.test(type.name) &&
      (type.referenceKind ?? "none") === "none"
    );
  }

  /** The declared type of VAR_IN_OUT `param` of the user FB `fbTypeName` (or a base). */
  private fbInOutType(
    fbTypeName: string | undefined,
    param: string,
  ): TypeReference | undefined {
    const upper = param.toUpperCase();
    let current = fbTypeName?.toUpperCase();
    const program = this.ast?.programs.find(
      (p) => p.name.toUpperCase() === current,
    );
    if (program !== undefined) {
      for (const block of program.varBlocks) {
        if (block.blockType !== "VAR_IN_OUT") continue;
        const decl = block.declarations.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (decl) return decl.type;
      }
      return undefined;
    }
    for (let depth = 0; current !== undefined && depth < 32; depth++) {
      const owner = current;
      const fb = blockNamed(this.ast, owner);
      if (!fb) return undefined;
      for (const block of fb.varBlocks) {
        if (block.blockType !== "VAR_IN_OUT") continue;
        const decl = block.declarations.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (decl) return decl.type;
      }
      current = fb.extends?.toUpperCase();
    }
    return undefined;
  }

  /** `a.b(...)` on a member instance `b`: the instance as a variable access `a.b`. */
  private dottedInstanceExpression(
    call: FunctionCallExpression,
  ): VariableExpression {
    const [root, ...members] = call.functionName.split(".");
    return {
      kind: "VariableExpression",
      sourceSpan: call.sourceSpan,
      name: root!,
      subscripts: [],
      fieldAccess: members,
      isDereference: false,
      accessChain: members.map((name) => ({ kind: "field", name })),
    };
  }

  /**
   * The parameters a positional argument of a call of FB type `fbTypeName`
   * binds, in order: VAR_INPUT and VAR_IN_OUT in declaration order, inherited
   * ones first (as the type checker matches them); for a library FB its
   * inputs, then its in-outs.
   */
  private fbPositionalParams(
    fbTypeName: string | undefined,
  ): string[] | undefined {
    if (fbTypeName === undefined) return undefined;
    const chain: CompilationUnit["functionBlocks"] = [];
    let current: string | undefined = fbTypeName.toUpperCase();
    while (current !== undefined && chain.length < 32) {
      const owner: string = current;
      const fb = blockNamed(this.ast, owner);
      if (!fb) break;
      chain.unshift(fb);
      current = fb.extends?.toUpperCase();
    }
    if (chain.length === 0) {
      return this.libraryFbPositionalParams(fbTypeName);
    }
    const local = chain.flatMap((fb) =>
      fb.varBlocks
        .filter(
          (b) => b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT",
        )
        .flatMap((b) => b.declarations.flatMap((d) => d.names)),
    );
    const inherited =
      current !== undefined
        ? (this.libraryFbPositionalParams(current) ?? [])
        : [];
    const all = [...inherited, ...local];
    return all.length > 0 ? all : undefined;
  }

  /** A library block's positional parameters, its bases' first, or undefined. */
  private libraryFbPositionalParams(fbTypeName: string): string[] | undefined {
    const upper = fbTypeName.toUpperCase();
    const positional = this.libraryFbPositional.get(upper);
    if (positional !== undefined) {
      return positional.length > 0 ? positional : undefined;
    }
    const inputs = this.fbInputParams.get(upper) ?? [];
    const inouts = [...(this.fbInoutParams.get(upper) ?? [])];
    return inputs.length + inouts.length > 0
      ? [...inputs, ...inouts]
      : undefined;
  }

  /**
   * The C++ lvalue a VAR_IN_OUT binds for argument `value`: the variable
   * itself; a shared global's canonical storage (`g->value`, unlocked — see
   * warnSharedGlobalInOut); the target of a REFERENCE TO.
   */
  private inOutBindTarget(
    value: Expression,
    param: string,
    call: FunctionCallExpression | MethodCallExpression,
  ): string {
    if (value.kind !== "VariableExpression")
      return this.generateExpression(value);
    if (
      this.programExternals.has(value.name.toUpperCase()) &&
      !value.isDereference
    ) {
      this.warnSharedGlobalInOut(value.name, param, call);
    }
    return this.renderInOutBound(value);
  }

  /**
   * `value` can be bound by reference to an in-out of a TYPE alias of its own
   * type (Argument.inOutAliasBase): no UNION member, bit, or composite global
   * held under its lock.
   */
  private bindsAliasValue(value: VariableExpression): boolean {
    return (
      value.unionMember !== true &&
      value.inOutInterfaceHold === undefined &&
      !this.compositeExternals.has(value.name.toUpperCase()) &&
      !this.indexesExternalString(value) &&
      this.lastFieldBitIndex(value) === undefined
    );
  }

  /**
   * An in-out argument as the lvalue the parameter refers to: a shared
   * global's canonical storage (`g->value`), a REFERENCE TO's target, else
   * the variable as written.
   */
  private renderInOutBound(value: VariableExpression): string {
    const upper = value.name.toUpperCase();
    if (
      value.inOutReference === true &&
      !this.aliasedReferenceBinding.has(value)
    ) {
      return this.renderAliasedReference(value);
    }
    if (this.programExternals.has(upper) && !value.isDereference) {
      const storage = `${this.externalPointer(value.name)}->value`;
      // A REFERENCE TO global: the object it is bound to, as for a local
      // reference; its binding read under its own lock
      if (this.scopeRefKind(upper) === "reference_to") {
        return this.renderAccessTail(
          this.refTarget(
            this.sharedReferenceBinding(value.name),
            value.name,
            value,
          ),
          value,
          upper,
        );
      }
      const viaPointer =
        this.indexesExternalScalar(value) && !this.indexesExternalString(value);
      return this.renderAccessTail(
        viaPointer ? this.sharedReferenceBinding(value.name) : storage,
        value,
        upper,
      );
    }
    if (
      this.scopeRefKind(upper) === "reference_to" &&
      value.fieldAccess.length === 0 &&
      value.subscripts.length === 0 &&
      (value.accessChain?.length ?? 0) === 0 &&
      !value.isDereference
    ) {
      return this.refTarget(
        this.resolveVariableBaseName(value.name),
        value.name,
        value,
      );
    }
    const saved = this.inOutBindExprs.delete(value);
    const rendered = this.generateLvalue(value);
    if (saved) this.inOutBindExprs.add(value);
    return rendered;
  }

  /**
   * A REFERENCE TO bound to an in-out REFERENCE TO of its type
   * (VariableExpression.inOutReference): the reference object itself; a
   * shared global's canonical storage, unlocked as in renderInOutBound.
   */
  private renderAliasedReference(value: VariableExpression): string {
    const upper = value.name.toUpperCase();
    const saved = this.keepReferenceWrapper;
    const bound = this.inOutBindExprs.delete(value);
    this.keepReferenceWrapper = true;
    this.aliasedReferenceBinding.add(value);
    try {
      if (this.programExternals.has(upper)) {
        return this.renderAccessTail(
          `${this.externalPointer(value.name)}->value`,
          value,
          upper,
        );
      }
      return this.generateExpression(value);
    } finally {
      this.keepReferenceWrapper = saved;
      this.aliasedReferenceBinding.delete(value);
      if (bound) this.inOutBindExprs.add(value);
    }
  }

  /**
   * `value` lives on the C++ stack of the body being generated (a parameter,
   * VAR or VAR_TEMP of a method or function, or a function result), or is
   * itself an in-out of the enclosing block (whose target may): a binding to
   * it must end with the call.
   */
  private isStackRooted(value: Expression): boolean {
    if (value.kind !== "VariableExpression") return false;
    const upper = value.name.toUpperCase();
    return (
      this.stackLocals.has(upper) ||
      this.scopeInOutRefs.has(upper) ||
      this.isCurrentFunctionResult(upper)
    );
  }

  /**
   * A CONFIGURATION global bound to a VAR_IN_OUT: the in-out refers to its
   * storage for the call, outside the global's lock.
   */
  private warnSharedGlobalInOut(
    global: string,
    param: string,
    call: FunctionCallExpression | MethodCallExpression,
  ): void {
    if (!this.tasksMayRace()) return;
    this.codegenWarnings.push({
      message:
        `VAR_IN_OUT '${param}' refers to the shared global '${global}' during the call: ` +
        `in a build with STRUCPP_THREADED, accesses through it are not serialized by the global's lock, ` +
        `so another task using '${global}' at the same time races with them`,
      line: call.sourceSpan.startLine,
      column: call.sourceSpan.startCol,
      file: call.sourceSpan.file,
    });
  }

  /** A call of a library FB whose archive predates by-reference in-outs. */
  private warnLegacyInOutLibrary(
    fbTypeName: string | undefined,
    call: FunctionCallExpression,
  ): void {
    const upper = fbTypeName?.toUpperCase();
    if (upper === undefined || this.legacyInOutWarned.has(upper)) return;
    this.legacyInOutWarned.add(upper);
    this.codegenWarnings.push({
      message:
        `Function block '${fbTypeName}' comes from a library built before VAR_IN_OUT was bound by reference: ` +
        `its in-outs are copied in and back around the call. Rebuild the library with this compiler`,
      line: call.sourceSpan.startLine,
      column: call.sourceSpan.startCol,
      file: call.sourceSpan.file,
    });
  }

  /** VAR_INPUT and VAR_IN_OUT names of a PROGRAM, in declaration order. */
  private programInputNames(program: string): string[] {
    const upper = program.toUpperCase();
    const prog = this.ast?.programs.find((p) => p.name.toUpperCase() === upper);
    return (prog?.varBlocks ?? [])
      .filter(
        (b) => b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT",
      )
      .flatMap((b) => b.declarations.flatMap((d) => d.names));
  }

  /** A literal 0, NULL or `asNull` value bound to a REFERENCE TO input: unbound. */
  private isNullReferenceArgument(value: Expression | undefined): boolean {
    while (value?.kind === "ParenthesizedExpression") {
      value = value.expression;
    }
    return (
      value?.kind === "LiteralExpression" &&
      (value.literalType === "NULL" ||
        value.asNull === true ||
        (value.literalType === "INT" &&
          value.typePrefix === undefined &&
          value.value === 0))
    );
  }

  /**
   * The `ref_bind` of an argument to a REFERENCE TO input whose C++ type is
   * `refCpp` (a REFERENCE TO `target`, when known). A shared global or a part
   * of its storage (`s`, `s.inner`, `gs.arr[i]`) is bound to that storage,
   * keeping the global's lock as REF= does (iec_bind_shared), not to the copy
   * its locked read returns.
   */
  private referenceInputArgument(
    value: Expression | undefined,
    generated: string,
    refCpp: string,
    target: string | undefined,
  ): string {
    while (value?.kind === "ParenthesizedExpression") {
      value = value.expression;
    }
    if (this.isNullReferenceArgument(value)) return `${refCpp}()`;
    if (value?.kind === "RefExpression") {
      return this.referenceInputArgument(
        value.operand,
        this.generateExpression(value.operand),
        refCpp,
        target,
      );
    }
    if (
      value?.kind === "VariableExpression" &&
      !value.isDereference &&
      !(value.accessChain ?? []).some((st) => st.kind === "dereference") &&
      this.programExternals.has(value.name.toUpperCase()) &&
      this.scopeRefKind(value.name.toUpperCase()) === undefined &&
      !this.accessEndsInReference(value)
    ) {
      // Accesses through a REFERENCE TO an FB or INTERFACE take no lock
      const serialized =
        target !== undefined &&
        !this.isFBType(target) &&
        !this.isInterfaceType(target);
      const warned = this.codegenWarnings.length;
      const storage = this.addressedOperand(
        value,
        "REFERENCE TO argument",
        value,
        serialized,
      );
      // Reached through a reference or pointer member: not in the global's
      // storage, nor under its lock
      if (/strucpp::iec_(ref|deref)\(/.test(storage)) {
        this.codegenWarnings.length = warned;
        return (
          this.lockedMemberBinding(generated) ??
          `ref_bind(${this.aliasVarBound(value, this.refWrapper(this.unlockedAccess(generated)))})`
        );
      }
      return `strucpp::iec_shared_ref<${refCpp}>(${storage}, *${this.externalPointer(value.name)})`;
    }
    // `f(rd := ls.r.a)`: bound with the lock of the global ls.r is bound into
    return (
      this.lockedMemberBinding(generated) ??
      `ref_bind(${this.aliasVarBound(value, this.refWrapper(this.unlockedAccess(generated)))})`
    );
  }

  /** The type a REFERENCE TO declared `type` refers to, unless it is a TYPE alias. */
  private referenceTargetName(type: TypeReference): string | undefined {
    return type.referenceKind === "reference_to" ? type.name : undefined;
  }

  /**
   * The C++ value an FB call assigns to input `paramName`: the argument, or
   * for a REFERENCE TO input `ref_bind(arg)`, so the assignment rebinds the
   * input (the C++ `member`) to the argument instead of writing through it.
   */
  private fbInputArgument(
    fbTypeName: string | undefined,
    paramName: string,
    value: Expression,
    member: string,
    indent = "",
  ): string {
    let generated = this.generateExpression(value);
    if (fbTypeName === undefined) return generated;
    const inout = this.fbInoutParams.get(fbTypeName.toUpperCase());
    if (inout?.has(paramName.toUpperCase()) === true) return generated;
    const field = this.accessLookup.field(fbTypeName, paramName);
    if (field !== undefined) {
      generated = this.ltimeIntoTimeInput(field.type, value, generated);
    }
    if (
      field?.type.referenceKind === "reference_to" ||
      (field !== undefined &&
        (field.type.referenceKind ?? "none") === "none" &&
        this.aliasReferenceKind(field.type.name) === "reference_to")
    ) {
      return this.referenceInputArgument(
        value,
        generated,
        `decltype(${member})`,
        field?.type.referenceKind === "reference_to"
          ? field.type.name
          : undefined,
      );
    }
    if (
      field !== undefined &&
      this.isInterfaceType(field.type.name) &&
      (field.type.referenceKind ?? "none") === "none" &&
      field.type.arrayDimensions === undefined
    ) {
      return this.fbInterfaceArgument(value, generated, indent);
    }
    return generated;
  }

  /** A value assigned to an FB's interface input, with temporaries kept alive. */
  private fbInterfaceArgument(
    value: Expression,
    generated: string,
    indent: string,
  ): string {
    let inner = value;
    while (inner.kind === "ParenthesizedExpression") {
      inner = inner.expression;
    }
    if (this.pointerToBlockArgument(inner) !== undefined) {
      return `(*strucpp::iec_deref(${generated}, ${this.faultSite(inner)}))`;
    }
    const target = this.referencePropertyTarget(inner, generated);
    if (target !== generated) return target;
    if (inner.kind === "LiteralExpression") return generated;
    if (
      inner.kind === "VariableExpression" &&
      !this.isPropertyValueRead(inner)
    ) {
      return generated;
    }
    const name = `__carg_${this.tempVarCounter++}`;
    this.emit(`${indent}auto&& ${name} = ${generated};`);
    return name;
  }

  /**
   * Emit `<target> = <source>` where `source` is an already-rendered C++
   * expression. If `target` is a composite / array shared global (VAR_EXTERNAL
   * to a composite VAR_GLOBAL), the write goes through the global's mutex via
   * with_lock (a with_lock read result is an rvalue and can't be assigned to).
   * Used for FB VAR_IN_OUT copy-back and `=>` output capture.
   */
  private emitCaptureToLvalue(
    target: Expression,
    source: string,
    indent: string,
  ): void {
    source = this.capturedEnum(target, source);
    if (
      target.structCaptureFrom !== undefined &&
      target.structCaptureTo !== undefined
    ) {
      source = this.structBaseCopyExpression(
        source,
        target.structCaptureFrom,
        target.structCaptureTo,
      );
    }
    if (
      target.structCopyFrom !== undefined &&
      target.structCopyTo !== undefined
    ) {
      if (
        target.kind === "VariableExpression" &&
        !target.isDereference &&
        (this.compositeExternals.has(target.name.toUpperCase()) ||
          this.indexesExternalString(target) ||
          this.isLockedLocalReferenceStore(target))
      ) {
        this.emit(
          `${indent}${this.compositeGlobalStore(target, source, {
            from: target.structCopyFrom,
            to: target.structCopyTo,
          })}`,
        );
        return;
      }
      this.emit(
        `${indent}${this.structBaseCopyBackStatement(
          this.generateLvalue(target),
          source,
          target.structCopyFrom,
          target.structCopyTo,
        )}`,
      );
      return;
    }
    // An output or copy-back into a subrange variable is a store too
    source = this.subrangeStore(target, source) ?? source;
    if (
      target.kind === "VariableExpression" &&
      !target.isDereference &&
      (this.compositeExternals.has(target.name.toUpperCase()) ||
        this.indexesExternalString(target))
    ) {
      this.emit(`${indent}${this.compositeGlobalStore(target, source)}`);
      return;
    }
    // Through a local reference that may be bound into a shared global: under its lock
    if (
      target.kind === "VariableExpression" &&
      this.isLockedLocalReferenceStore(target)
    ) {
      this.emit(`${indent}${this.compositeGlobalStore(target, source)}`);
      return;
    }
    // A bit (`w.3`): the word with that bit set, a VAR_EXTERNAL's through its pointer
    const bitStore =
      target.kind === "VariableExpression"
        ? this.bitStore(target, source)
        : target.kind === "CallResultAccessExpression"
          ? this.callResultBitStore(target, () => source)
          : undefined;
    if (bitStore !== undefined) {
      this.emit(`${indent}${bitStore}`);
      return;
    }
    // Scalar VAR_EXTERNAL capture → the shared global is a pointer, so its value
    // is read via `->read()` (an rvalue) and written via `->write()`. Assigning
    // to `->read()` fails to compile, so route the write through the pointer,
    // mirroring the scalar-external branch of generateAssignmentStatement.
    if (
      target.kind === "VariableExpression" &&
      target.fieldAccess.length === 0 &&
      !target.isDereference &&
      !this.indexesExternalScalar(target) &&
      this.programExternals.has(target.name.toUpperCase())
    ) {
      this.emit(`${indent}${this.externalScalarStore(target, source)}`);
      return;
    }
    // A property (`o(q => pp.P)`): its setter
    const propWrite = this.detectPropertyWrite(target);
    if (propWrite) {
      this.emit(`${indent}${this.propertySetterCall(propWrite, source)};`);
      return;
    }
    this.emit(`${indent}${this.generateLvalue(target)} = ${source};`);
  }

  /**
   * Members the current FB inherits from user bases, renamed in the base that
   * declares them (member-mangling.ts), under their C++ names; one a METHOD of
   * the current class hides, qualified by its base.
   */
  private addInheritedMangledNames(): void {
    if (this.currentFBName === undefined || !this.ast) return;
    const own = this.currentFBName.toUpperCase();
    const found: Array<[string, string]> = [];
    // METHODs of the classes walked so far, which hide a base member of their name
    const methodsBelow = new Set<string>();
    const ownFb = blockNamed(this.ast, own);
    for (const m of ownFb?.methods ?? [])
      methodsBelow.add(m.name.toUpperCase());
    /** The members a base declares, as their C++ names. */
    const baseMembers = (
      fb: CompilationUnit["functionBlocks"][0] | undefined,
      block: FunctionBlockSymbol | undefined,
      base: string,
    ): Array<[string, string]> | undefined => {
      const members: Array<[string, string]> = [];
      if (fb !== undefined) {
        const ctx = {
          isUserDefinedType: (t: string): boolean => this.isUserDefinedType(t),
          shadowingNames: this.shadowingNames(),
          memberFunctions: this.memberFunctionNamesOf(fb.name),
          collisions: collisionsIn(this.ast, fb.name),
        };
        for (const b of fb.varBlocks) {
          if (
            b.blockType !== "VAR" &&
            b.blockType !== "VAR_INPUT" &&
            b.blockType !== "VAR_OUTPUT" &&
            b.blockType !== "VAR_IN_OUT"
          ) {
            continue;
          }
          for (const decl of b.declarations) {
            for (const n of decl.names) {
              members.push([n, mangledMemberName(n, decl.type.name, ctx)]);
            }
          }
        }
        return members;
      }
      if (block !== undefined) {
        for (const v of [
          ...block.inputs,
          ...block.outputs,
          ...block.inouts,
          ...block.locals,
          ...(block.temps ?? []),
        ]) {
          members.push([v.name, v.cppName ?? v.name]);
        }
        return members;
      }
      const library = this.libraryMemberCppNames.get(base);
      if (library === undefined) return undefined;
      for (const [n, cpp] of library) members.push([n, cpp ?? n]);
      return members;
    };
    const addBase = (
      base: string,
      fb: CompilationUnit["functionBlocks"][0] | undefined,
      block: FunctionBlockSymbol | undefined,
    ): boolean => {
      const members = baseMembers(fb, block, base);
      if (members === undefined) return false;
      const className = fb?.name ?? block?.cppName ?? block?.name ?? base;
      for (const [n, cpp] of members) {
        const upper = n.toUpperCase();
        // A METHOD of a derived class of the same name hides it: qualified
        if (methodsBelow.has(upper) && cpp.toUpperCase() === upper) {
          found.push([upper, `${className}::${cpp}`]);
        } else if (cpp !== n) {
          found.push([upper, cpp]);
        }
      }
      for (const m of fb?.methods ??
        block?.libraryMethods?.() ??
        this.libraryMethods.get(base) ??
        []) {
        methodsBelow.add(m.name.toUpperCase());
      }
      return true;
    };
    const ownSym = this._symbolTables?.lookupFunctionBlock(own);
    if (this._symbolTables !== undefined && ownSym !== undefined) {
      const seen = new Set<string>([
        `${ownSym.libraryName?.toUpperCase() ?? ""}|${own}`,
      ]);
      for (const block of this._symbolTables
        .libraryFunctionBlockChain(ownSym)
        .slice(1)) {
        const key = `${block.libraryName?.toUpperCase() ?? ""}|${block.name.toUpperCase()}`;
        if (seen.has(key)) break;
        seen.add(key);
        const base = block.name.toUpperCase();
        const fb = blockNamed(this.ast, base);
        if (!addBase(base, fb, block)) break;
      }
    } else {
      const seen = new Set<string>([own]);
      let current = this.baseOfFB(own);
      while (current !== undefined && !seen.has(current)) {
        seen.add(current);
        const base: string = current;
        const fb = blockNamed(this.ast, base);
        if (!addBase(base, fb, undefined)) break;
        current = this.baseOfFB(base);
      }
    }
    // The nearest base's declaration wins.
    for (const [upper, cpp] of found.reverse()) {
      this.memberMangledNames.set(upper, cpp);
    }
  }

  /**
   * Upper-cased member function names a user FB's members are renamed by
   * (member-mangling.ts); empty for any other name.
   */
  protected memberFunctionNamesOf(fbName: string): Set<string> {
    if (!this.ast) return new Set();
    if (this.memberFunctionsCache?.ast !== this.ast) {
      this.memberFunctionsCache = {
        ast: this.ast,
        byFB: memberFunctionNamesByFB(this.ast),
      };
    }
    return new Set(this.memberFunctionsCache.byFB.get(fbName.toUpperCase()));
  }

  /**
   * Collect all interface method names (UPPER case) for a FB's IMPLEMENTS list.
   */
  protected getInterfaceMethodNames(fb: {
    implements?: string[];
  }): Set<string> {
    const result = new Set<string>();
    if (!fb.implements) return result;
    for (const ifaceName of fb.implements) {
      const methods = this.interfaceMethodsByInterface.get(
        ifaceName.toUpperCase(),
      );
      if (methods) {
        for (const m of methods) result.add(m);
      }
    }
    return result;
  }

  /**
   * If a member variable name collides with its C++ type name or an interface
   * method name (case-insensitive), append '_' to avoid C++ errors.
   * Populates memberMangledNames map and returns the (possibly mangled) name.
   */
  private mangleMemberIfNeeded(
    name: string,
    stTypeName: string,
    /** The block declaring the member, where it is not the one being generated. */
    scope?: string,
  ): string {
    // Declaring a member of the FB currently being generated, so the interface
    // methods in scope are that FB's.
    const mangled = mangledMemberName(name, stTypeName, {
      isUserDefinedType: (t) => this.isUserDefinedType(t),
      shadowingNames: this.shadowingNames(),
      memberFunctions: this.currentFBInterfaceMethods,
      collisions: collisionsIn(
        this.ast,
        scope ??
          this.memberScope ??
          this.currentFBName ??
          this.currentProgramName,
      ),
    });
    if (mangled !== name) {
      this.memberMangledNames.set(name.toUpperCase(), mangled);
    }
    return mangled;
  }

  /**
   * C++ member name for a parameter of the function block being invoked, by the
   * same rule its declaration used (see member-mangling.ts).
   *
   * An FB whose input is named after its own type, or after an interface method
   * it implements, is declared with a trailing underscore — so assigning through
   * the bare name reaches a member that does not exist. Left alone when the FB
   * type is unknown, which only disables the check.
   */
  private fbParamMemberName(
    paramName: string,
    fbTypeName: string | undefined,
  ): string {
    if (fbTypeName === undefined) return paramName;
    return this.needsFieldMangling(
      paramName,
      this.resolveMemberType(fbTypeName, paramName),
      fbTypeName,
    )
      ? `${paramName}_`
      : paramName;
  }

  /**
   * `bits_<n>_.NAME` for a BIT member of a STRUCT (feature bit_type): the
   * member lives in the bitfield struct of its run. Undefined otherwise.
   */
  protected bitMemberPath(
    ownerType: string | undefined,
    field: string,
  ): string | undefined {
    const def = this.bitStructDefinition(ownerType);
    if (def === undefined) return undefined;
    const upper = field.toUpperCase();
    const place = bitPlaceOf(def.fields, upper);
    if (place === undefined) return undefined;
    const decl = def.fields.find((f) =>
      f.names.some((n) => n.toUpperCase() === upper),
    );
    const name = decl?.names.find((n) => n.toUpperCase() === upper) ?? field;
    // Mangled as the bitfield is declared (a member named like a type).
    const member =
      decl?.libraryCppName ??
      (this.needsFieldMangling(name, decl?.type.name, ownerType)
        ? `${name}_`
        : name);
    return `${bitRunMemberName(place.run)}.${member}`;
  }

  /** The STRUCT a type name stands for, through aliases and array element types. */
  private bitStructDefinition(
    typeName: string | undefined,
  ): StructDefinition | undefined {
    let name = typeName;
    for (let depth = 0; depth < 16 && name !== undefined && this.ast; depth++) {
      const upper = name.toUpperCase();
      if (upper.startsWith("__INLINE_ARRAY_")) {
        name = name.slice("__INLINE_ARRAY_".length);
        continue;
      }
      const decl = typeNamed(this.ast, upper);
      const def = decl?.definition;
      if (def === undefined) return this.libraryStructOf(name)?.definition;
      if (def?.kind === "StructDefinition") return def;
      if (def?.kind === "ArrayDefinition") name = def.elementType.name;
      else if (def?.kind === "TypeReference") name = def.name;
      else return undefined;
    }
    return undefined;
  }

  /**
   * The library STRUCT or UNION with recorded fields that `typeName` stands
   * for, through aliases and ARRAYs; `library` is the archive naming it.
   */
  private libraryStructOf(
    typeName: string,
    library?: string,
  ): LibraryStruct | undefined {
    let name = typeName.toUpperCase();
    let from = library;
    for (let depth = 0; depth < 32; depth++) {
      const local =
        from === undefined ? typeNamed(this.ast, name)?.definition : undefined;
      const entry =
        local === undefined
          ? (this.libraryStructEntries.get(`${from ?? ""}:${name}`) ??
            this.libraryStructEntries.get(name))
          : undefined;
      const def = local ?? entry?.definition;
      if (def?.kind === "StructDefinition") {
        return entry === undefined ? undefined : { ...entry, definition: def };
      }
      if (def === undefined || def.kind === "EnumDefinition") return undefined;
      const ref =
        def.kind === "ArrayDefinition"
          ? def.elementType
          : def.kind === "TypeReference"
            ? def
            : undefined;
      if (ref === undefined || (ref.referenceKind ?? "none") !== "none") {
        return undefined;
      }
      const next = (
        ref.arrayDimensions !== undefined && ref.elementTypeName !== undefined
          ? ref.elementTypeName
          : ref.name
      ).toUpperCase();
      if (next === name) return undefined;
      name = next;
      from = entry?.library ?? from;
    }
    return undefined;
  }

  /** A type name with its ARRAY element types and ARRAY aliases unwrapped. */
  private bitElementType(typeName: string | undefined): string | undefined {
    let name = typeName;
    for (let depth = 0; depth < 16 && name !== undefined && this.ast; depth++) {
      const upper = name.toUpperCase();
      if (upper.startsWith("__INLINE_ARRAY_")) {
        name = name.slice("__INLINE_ARRAY_".length);
        continue;
      }
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind !== "ArrayDefinition") return name;
      name = def.elementType.name;
    }
    return name;
  }

  /** The type of member `field` of `ownerType`, for following BIT members. */
  private bitFieldType(
    ownerType: string | undefined,
    field: string,
  ): string | undefined {
    const def = this.bitStructDefinition(ownerType);
    const upper = field.toUpperCase();
    const decl = def?.fields.find((f) =>
      f.names.some((n) => n.toUpperCase() === upper),
    );
    if (decl === undefined) {
      return this.resolveMemberType(this.bitElementType(ownerType), field);
    }
    return decl.type.arrayDimensions && decl.type.elementTypeName !== undefined
      ? `__INLINE_ARRAY_${decl.type.elementTypeName}`
      : decl.type.name;
  }

  /**
   * A BIT member read passed to a conversion, as a BOOL: a raw bitfield
   * would pick the integer overload (`TO_STRING` gives '1', not 'TRUE').
   */
  private bitConversionArg(value: Expression, generated: string): string {
    const withBits = (t: {
      definition: CompilationUnit["types"][0]["definition"];
    }): boolean =>
      t.definition.kind === "StructDefinition" &&
      t.definition.fields.some((f) => f.type.bit === true);
    const hasBits =
      this.ast?.types.some(withBits) === true ||
      [...this.libraryStructEntries.values()].some(withBits);
    if (!hasBits || !/\.bits_\d+_\./.test(generated)) {
      return generated;
    }
    // A bare member, or a selection (SEL, MUX, MAX, MOVE, ...) whose BOOL value comes from one.
    return this.bitBoolValue(value) === "bit" ||
      (value.kind === "FunctionCallExpression" &&
        this.inferExprType(value)?.toUpperCase() === "BOOL")
      ? `IEC_BOOL(${generated})`
      : generated;
  }

  /**
   * "bit" for a BIT member read or a selection over BOOL values with one among
   * them, "bool" for another BOOL value, undefined otherwise.
   */
  private bitBoolValue(value: Expression): "bit" | "bool" | undefined {
    if (value.kind === "ParenthesizedExpression") {
      return this.bitBoolValue(value.expression);
    }
    if (value.kind === "LiteralExpression") {
      return value.literalType === "BOOL" ? "bool" : undefined;
    }
    if (value.kind === "VariableExpression") {
      if (
        /\.bits_\d+_\.[A-Za-z_]\w*\)?$/.test(this.generateExpression(value))
      ) {
        return "bit";
      }
      return this.inferExprType(value)?.toUpperCase() === "BOOL"
        ? "bool"
        : undefined;
    }
    if (
      value.kind !== "FunctionCallExpression" ||
      value.instance !== undefined
    ) {
      return undefined;
    }
    const skip = BIT_SELECTOR_SKIP.get(value.functionName.toUpperCase());
    if (skip === undefined) return undefined;
    const kinds = value.arguments
      .slice(skip)
      .map((a) => this.bitBoolValue(a.value));
    if (kinds.length === 0 || kinds.some((k) => k === undefined)) {
      return undefined;
    }
    return kinds.includes("bit") ? "bit" : "bool";
  }

  /** The type of a function result or global an access starts at, for BIT members. */
  private bitRootType(nameUpper: string): string | undefined {
    if (this.isCurrentFunctionResult(nameUpper)) {
      return this.currentFunctionResultType;
    }
    // In a SET accessor the property's name is its value parameter.
    if (this.currentSetterProperty === nameUpper) {
      return this.currentSetterPropertyType;
    }
    return this.bitGlobalType(nameUpper);
  }

  /** The declared type of a top-level or CONFIGURATION global, for BIT members. */
  private bitGlobalType(nameUpper: string): string | undefined {
    if (!this.ast) return undefined;
    for (const block of [
      ...this.ast.globalVarBlocks,
      ...this.ast.configurations.flatMap((c) => c.varBlocks),
    ]) {
      for (const decl of block.declarations) {
        if (decl.names.some((n) => n.toUpperCase() === nameUpper)) {
          return decl.type.arrayDimensions &&
            decl.type.elementTypeName !== undefined
            ? `__INLINE_ARRAY_${decl.type.elementTypeName}`
            : decl.type.name;
        }
      }
    }
    return undefined;
  }

  /**
   * Check if a field access needs mangling — true when the field name collides
   * with its type name (GCC -Wchanges-meaning) or with an interface method name.
   *
   * Reaching a member through a named owner rather than from inside it, so the
   * interface methods come from that owner's entry.
   */
  protected needsFieldMangling(
    fieldName: string,
    fieldTypeName: string | undefined,
    parentTypeName?: string,
  ): boolean {
    // A library member on the chain: the C++ name its archive records, if any
    const chainMember =
      parentTypeName !== undefined
        ? this.memberInChain(parentTypeName, fieldName)
        : undefined;
    if (chainMember?.library === true && chainMember.cppName !== undefined) {
      return chainMember.cppName !== fieldName;
    }
    const owner =
      chainMember?.block ??
      (parentTypeName !== undefined
        ? (this.declaringFBOf(parentTypeName, fieldName) ?? parentTypeName)
        : undefined);
    // A library block's member: the C++ name its archive records, if any
    const libraryMembers = this.libraryMemberCppNames.get(
      owner?.toUpperCase() ?? "",
    );
    const recorded = libraryMembers?.get(fieldName.toUpperCase());
    if (recorded !== undefined) return recorded !== fieldName;
    const field = this.libraryFieldCppNames.get(
      `${(parentTypeName ?? "").toUpperCase()}.${fieldName.toUpperCase()}`,
    );
    if (field !== undefined) return field !== fieldName;
    // A library's member or STRUCT field: this unit's scopes do not rename it
    const ofLibrary =
      chainMember?.library === true ||
      libraryMembers?.has(fieldName.toUpperCase()) === true ||
      (parentTypeName !== undefined &&
        this.libraryTypeNames.has(parentTypeName.toUpperCase()) &&
        !this.isOwnStructType(parentTypeName));
    return needsMemberMangling(fieldName, fieldTypeName, {
      isUserDefinedType: (t) => this.isUserDefinedType(t),
      shadowingNames: ofLibrary ? undefined : this.shadowingNames(),
      memberFunctions:
        owner !== undefined
          ? this.fbInterfaceMethodNames.get(owner.toUpperCase())
          : undefined,
      collisions: ofLibrary ? undefined : collisionsIn(this.ast, owner),
    });
  }

  /** A TYPE this unit declares, of `name` (it hides a library one of the name). */
  private isOwnStructType(name: string): boolean {
    const upper = name.toUpperCase();
    return (typeNamed(this.ast, upper) !== undefined) === true;
  }

  /**
   * The FB, `fbName` or a base (a library one included), whose own VAR,
   * VAR_INPUT, VAR_OUTPUT or VAR_IN_OUT block declares `member`; undefined
   * when none on the chain does.
   */
  /**
   * `Base::` when member `field` of an instance of `ownerType` is declared by a
   * base, user or library, and a METHOD of a class below it has its name: the
   * METHOD hides it in C++. Empty otherwise, and for a member its base renamed.
   */
  private hiddenMemberQualifier(
    ownerType: string | undefined,
    field: string,
  ): string {
    if (ownerType === undefined) return "";
    const declaring = this.declaringFBOf(ownerType, field)?.toUpperCase();
    if (declaring === undefined) return "";
    const upper = field.toUpperCase();
    let hidden = false;
    let reached = false;
    for (const entry of this.fbChainEntries(ownerType)) {
      if (entry.name.toUpperCase() === declaring) {
        reached = true;
        break;
      }
      if (this.entryDeclaresMethod(entry, upper)) hidden = true;
    }
    if (!hidden || !reached) return "";
    if (this.isRenamedMember(declaring, field, ownerType)) return "";
    return `${this.fbDisplayName(declaring)}::`;
  }

  /** One block on an EXTENDS chain: a user declaration or a library symbol. */
  private fbChainEntries(fbName: string): Array<{
    name: string;
    fb?: CompilationUnit["functionBlocks"][0];
    block?: FunctionBlockSymbol;
  }> {
    const out: Array<{
      name: string;
      fb?: CompilationUnit["functionBlocks"][0];
      block?: FunctionBlockSymbol;
    }> = [];
    const seen = new Set<string>();
    let current: string | undefined = fbName;
    while (current !== undefined) {
      const upper: string = current.toUpperCase();
      const localKey = `local|${upper}`;
      if (seen.has(localKey)) break;
      seen.add(localKey);
      const fb: CompilationUnit["functionBlocks"][0] | undefined = blockNamed(
        this.ast,
        upper,
      );
      if (fb !== undefined) {
        out.push({ name: fb.name, fb });
        current = fb.extends;
        continue;
      }
      const tables = this._symbolTables;
      const sym = tables?.lookupFunctionBlock(upper);
      if (tables === undefined || sym === undefined) break;
      for (const block of tables.libraryFunctionBlockChain(sym)) {
        const key = `${block.libraryName?.toUpperCase() ?? ""}|${block.name.toUpperCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const blockFb = blockNamed(this.ast, block.name.toUpperCase());
        out.push({
          name: blockFb?.name ?? block.name,
          ...(blockFb !== undefined ? { fb: blockFb } : {}),
          block,
        });
      }
      break;
    }
    return out;
  }

  /** Whether `entry`, one block on a chain, declares METHOD `upper`. */
  private entryDeclaresMethod(
    entry: {
      name: string;
      fb?: CompilationUnit["functionBlocks"][0];
      block?: FunctionBlockSymbol;
    },
    upper: string,
  ): boolean {
    if (entry.fb !== undefined) {
      return entry.fb.methods.some((m) => m.name.toUpperCase() === upper);
    }
    const block = entry.block;
    if (block === undefined) return false;
    if (block.libraryName === undefined) {
      return block.declaration.methods.some(
        (m) => m.name.toUpperCase() === upper,
      );
    }
    const methods =
      block.libraryMethods?.() ??
      this.libraryMethods.get(block.name.toUpperCase()) ??
      [];
    return methods.some((m) => m.name.toUpperCase() === upper);
  }

  /** Whether `entry`, one block on a chain, declares member `upper`. */
  private entryDeclaresMember(
    entry: {
      name: string;
      fb?: CompilationUnit["functionBlocks"][0];
      block?: FunctionBlockSymbol;
    },
    upper: string,
  ): boolean {
    if (entry.fb !== undefined)
      return declaresMember(entry.fb.varBlocks, upper);
    const block = entry.block;
    if (block === undefined) return false;
    if (block.libraryName === undefined) {
      return declaresMember(block.declaration.varBlocks, upper);
    }
    return [
      ...block.inputs,
      ...block.outputs,
      ...block.inouts,
      ...block.locals,
      ...(block.temps ?? []),
    ].some((v) => v.name.toUpperCase() === upper);
  }

  /** The upper-cased base of a user or library FB. */
  private baseOfFB(fbUpper: string): string | undefined {
    const fb = blockNamed(this.ast, fbUpper);
    return fb !== undefined
      ? fb.extends?.toUpperCase()
      : this.libraryFBExtends.get(fbUpper);
  }

  /** The C++ class name of a user or library FB given upper-cased. */
  private fbDisplayName(fbUpper: string): string {
    return blockNamed(this.ast, fbUpper)?.name ?? fbUpper;
  }

  /** Whether the FB declaring `field` renamed it in C++ (member-mangling.ts). */
  private isRenamedMember(
    declaringUpper: string,
    field: string,
    fromType?: string,
  ): boolean {
    if (fromType !== undefined) {
      const member = this.memberInChain(fromType, field);
      if (member?.library === true) {
        return member.cppName !== undefined && member.cppName !== field;
      }
    }
    const library = this.libraryMemberCppNames.get(declaringUpper);
    if (library !== undefined) {
      const cpp = library.get(field.toUpperCase());
      return cpp !== undefined && cpp !== field;
    }
    return this.memberFunctionNamesOf(declaringUpper).has(field.toUpperCase());
  }

  /**
   * The base declaring METHOD `method` when, seen from `ownerType`, a class
   * below it declares a variable of its name or is named like it (either
   * hides the METHOD in C++); undefined otherwise. The call goes through a
   * cast to that base, which keeps it virtual: `static_cast<Base&>(recv).M()`.
   */
  protected hiddenMethodOwner(
    ownerType: string | undefined,
    method: string,
  ): string | undefined {
    if (ownerType === undefined) return undefined;
    const upper = method.toUpperCase();
    let hiddenBy = false;
    for (const entry of this.fbChainEntries(ownerType)) {
      if (this.entryDeclaresMethod(entry, upper)) {
        return hiddenBy
          ? this.fbDisplayName(entry.name.toUpperCase())
          : undefined;
      }
      if (
        entry.name.toUpperCase() === upper ||
        this.entryDeclaresMember(entry, upper)
      ) {
        hiddenBy = true;
      }
    }
    return undefined;
  }

  /**
   * For a call through interface `ownerType`: the base interface declaring
   * METHOD `method` when an interface on the way is named like the METHOD (its
   * injected class name hides it in C++); undefined otherwise.
   */
  private hiddenInterfaceMethodOwner(
    ownerType: string,
    method: string,
  ): string | undefined {
    const upper = method.toUpperCase();
    const seen = new Set<string>();
    const walk = (name: string, hiddenBy: boolean): string | undefined => {
      let current = name.toUpperCase();
      for (let depth = 0; depth < 32; depth++) {
        const target = this.interfaceTargetName(current);
        if (target === undefined || target === current) break;
        current = target;
      }
      if (seen.has(current) || seen.size > 256) return undefined;
      seen.add(current);
      const itf = this.ast?.interfaces.find(
        (i) => i.name.toUpperCase() === current,
      );
      if (itf === undefined) return undefined;
      if (itf.methods.some((m) => m.name.toUpperCase() === upper)) {
        return hiddenBy ? itf.name : undefined;
      }
      const hides =
        hiddenBy || current.slice(current.lastIndexOf(".") + 1) === upper;
      for (const base of itf.extends ?? []) {
        const found = walk(base, hides);
        if (found !== undefined) return found;
      }
      return undefined;
    };
    return walk(ownerType, false);
  }

  /** The class, `start` or a base, declaring METHOD `method`; `start` if none does. */
  private methodDeclaringClass(start: string, method: string): string {
    const upper = method.toUpperCase();
    for (const entry of this.fbChainEntries(start)) {
      if (this.entryDeclaresMethod(entry, upper)) {
        return this.fbDisplayName(entry.name.toUpperCase());
      }
    }
    return start;
  }

  private declaringFBOf(fbName: string, member: string): string | undefined {
    if (
      this._symbolTables !== undefined &&
      this._symbolTables.lookupFunctionBlock(fbName) !== undefined
    ) {
      return this.memberInChain(fbName, member)?.block;
    }
    const upper = member.toUpperCase();
    const seen = new Set<string>();
    let current: string | undefined = fbName.toUpperCase();
    while (current !== undefined && !seen.has(current) && this.ast) {
      seen.add(current);
      const name: string = current;
      const fb = blockNamed(this.ast, name);
      if (!fb) {
        const library = this.libraryMemberCppNames.get(name);
        if (library === undefined) return undefined;
        if (library.has(upper)) return name;
        current = this.libraryFBExtends.get(name);
        continue;
      }
      if (declaresMember(fb.varBlocks, upper)) return fb.name;
      current = fb.extends?.toUpperCase();
    }
    return undefined;
  }

  /**
   * The block declaring `member` in the EXTENDS chain of `fbName`, resolved
   * through the symbol tables: a library base in the library its archive
   * records. Undefined when unknown or no block declares it.
   */
  private memberInChain(
    fbName: string,
    member: string,
  ): { block: string; library: boolean; cppName?: string } | undefined {
    const tables = this._symbolTables;
    const sym = tables?.lookupFunctionBlock(fbName);
    if (tables === undefined || sym === undefined) return undefined;
    const upper = member.toUpperCase();
    for (const block of tables.libraryFunctionBlockChain(sym)) {
      if (block.libraryName === undefined) {
        const fb = blockNamed(this.ast, block.name.toUpperCase());
        if (fb !== undefined && declaresMember(fb.varBlocks, upper)) {
          return { block: fb.name, library: false };
        }
        continue;
      }
      const hit = [
        ...block.inputs,
        ...block.outputs,
        ...block.inouts,
        ...block.locals,
        ...(block.temps ?? []),
      ].find((v) => v.name.toUpperCase() === upper);
      if (hit !== undefined) {
        return {
          block: block.name,
          library: true,
          ...(hit.cppName !== undefined ? { cppName: hit.cppName } : {}),
        };
      }
    }
    return undefined;
  }

  /**
   * Resolve the base name for a variable. Subclasses can override to add
   * prefixes (e.g., "s." for SETUP variables in test codegen).
   */
  protected resolveVariableBaseName(name: string): string {
    const upper = name.toUpperCase();
    if (
      this.isGlobalHiddenByMemberFunction(upper) ||
      this.isGlobalHiddenByRenamedMember(upper)
    ) {
      const ns = this.projectModel
        ? getProjectNamespace(this.projectModel)
        : "strucpp";
      return `::${ns}::${globalCppName(name)}`;
    }
    if (
      !globalIsRenamed(upper) ||
      (this.currentScopeVarTypes.has(upper) &&
        !this.scopeExternalNames.has(upper)) ||
      !this.isNamespaceGlobal(upper)
    ) {
      return name;
    }
    return globalCppName(name);
  }

  /**
   * A file-level or library VAR_GLOBAL read inside a class (FB, PROGRAM, their
   * methods, actions and accessors) that has a member function of its name:
   * the member function would hide the global in C++, so the caller qualifies it.
   * Not when a variable of the scope (other than a VAR_EXTERNAL of the
   * global), the current result or an inherited member carries the name, as
   * those are what the name means in ST.
   */
  private isGlobalHiddenByMemberFunction(upper: string): boolean {
    if (
      this.currentScopeVarTypes.has(upper) &&
      !this.scopeExternalNames.has(upper)
    ) {
      return false;
    }
    if (this.isCurrentFunctionResult(upper)) return false;
    if (!this.classMemberFunctionNames().has(upper)) return false;
    if (this.inheritedMemberTypeName(upper) !== undefined) return false;
    return this.isNamespaceGlobal(upper);
  }

  /**
   * A global (an FB's VAR_EXTERNAL `start_` too) whose C++ name a member of
   * the class renamed for a member function takes (`start` beside `METHOD
   * Start` is `start_`): reached namespace-qualified. Not a PROGRAM's
   * VAR_EXTERNAL, reached through its own pointer.
   */
  private isGlobalHiddenByRenamedMember(upper: string): boolean {
    if (this.programExternals.has(upper)) return false;
    if (
      this.currentScopeVarTypes.has(upper) &&
      !this.scopeExternalNames.has(upper)
    ) {
      return false;
    }
    if (this.isCurrentFunctionResult(upper)) return false;
    if (this.inheritsOwnMember(upper)) return false;
    const cpp = globalCppName(upper).toUpperCase();
    let hidden = false;
    for (const [member, renamed] of this.memberMangledNames) {
      if (member !== upper && renamed.toUpperCase() === cpp) hidden = true;
    }
    return hidden && this.isNamespaceGlobal(upper);
  }

  /** Cache of {@link classMemberFunctionNames}, keyed by the class's upper-cased POU name. */
  private classMemberFunctionNamesCache: Map<string, ReadonlySet<string>> =
    new Map();

  /**
   * Upper-cased names of the member functions of the class being generated:
   * methods (actions are lowered to methods) of the FB and its bases, library
   * bases included, the interface methods they implement, or a PROGRAM's methods.
   * Empty outside a class.
   */
  private classMemberFunctionNames(): ReadonlySet<string> {
    const owner = (
      this.currentFBName ?? this.currentProgramName
    )?.toUpperCase();
    if (owner === undefined || !this.ast) return new Set();
    const cached = this.classMemberFunctionNamesCache.get(owner);
    if (cached) return cached;
    const names = new Set<string>();
    const program = this.ast.programs.find(
      (p) => p.name.toUpperCase() === owner,
    );
    if (program) {
      for (const m of program.methods) names.add(m.name.toUpperCase());
    }
    const seen = new Set<string>();
    let current: string | undefined = program ? undefined : owner;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      const fbName: string = current;
      const fb = blockNamed(this.ast, fbName);
      if (!fb) {
        for (const m of this.libraryMethods.get(fbName) ?? []) {
          names.add(m.name.toUpperCase());
        }
        current = this.libraryFBExtends.get(fbName);
        continue;
      }
      for (const m of fb.methods) names.add(m.name.toUpperCase());
      for (const m of this.getInterfaceMethodNames(fb)) names.add(m);
      current = fb.extends?.toUpperCase();
    }
    this.classMemberFunctionNamesCache.set(owner, names);
    return names;
  }

  /** A file-level VAR_GLOBAL of this compile or of a library (not a CONFIGURATION one). */
  private isNamespaceGlobal(upper: string): boolean {
    if (this.fileScopeGlobalNames().has(upper)) return true;
    const sym = this._symbolTables?.globalScope.lookup(upper);
    // Test code has no symbol tables: a registered archive's global
    const libraryGlobal =
      sym === undefined && this.libraryGlobalNames.has(upper);
    if (sym?.kind !== "variable" && !libraryGlobal) return false;
    return !(this.ast?.configurations ?? []).some((c) =>
      c.varBlocks.some((b) =>
        b.declarations.some((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        ),
      ),
    );
  }

  /**
   * Emit the call line for a POU (FB or program) invocation.
   * Subclasses can override to change the call pattern (e.g., ".run()" for programs).
   */
  protected emitPOUCallLine(
    instanceName: string,
    _rawName: string,
    indent: string,
  ): void {
    this.emit(`${indent}${instanceName}();`);
  }

  /**
   * Initialiser for a project-model variable, or undefined when the member
   * should be left to its default constructor.
   *
   * Shared by the PROGRAM constructor initialiser lists and the file-scope
   * VAR_GLOBAL definitions so all three agree on how a declaration initialises.
   */
  private projectVarInitializer(
    decl: ProjectVarDeclaration,
  ): string | undefined {
    // References (REF_TO / REFERENCE TO) and pointers (POINTER TO) wrap a
    // pointer internally and must be default-constructed (unbound/null) —
    // `name(0)` is ambiguous for IEC_REF_TO, and also for IEC_Ptr, which has an
    // integer-address ctor (the `0` literal matches both the nullptr_t and the
    // uintptr_t overload). The default ctor sets the pointer to nullptr, which
    // is exactly the IEC default. References are bound later via REF= / :=
    // REF(); pointers via := ADR()/&.
    if (
      decl.referenceKind === "ref_to" ||
      decl.referenceKind === "reference_to" ||
      decl.referenceKind === "pointer_to"
    ) {
      // `p : POINTER TO T := ADR(x);` and `r : REF_TO T := REF(x);` bind
      // the pointer or reference as it is created.
      const value = decl.initialValue;
      const binds =
        (decl.referenceKind === "pointer_to" &&
          (value?.integerAddress === true ||
            (value?.kind === "FunctionCallExpression" &&
              value.functionName.toUpperCase() === "ADR"))) ||
        (decl.referenceKind === "ref_to" && value?.kind === "RefExpression");
      if (
        decl.referenceKind === "reference_to" &&
        value?.kind === "RefExpression"
      ) {
        return this.generateInitializer(
          value,
          this.mapTypeRefToCpp(this.projectVarToTypeRef(decl)),
          decl.typeName,
          this.projectVarToTypeRef(decl),
        );
      }
      if (!binds || value === undefined) return undefined;
      this.initializerDepth++;
      try {
        return this.generateExpression(value);
      } finally {
        this.initializerDepth--;
      }
    }
    if (decl.initialValue) {
      return this.generateInitializer(
        decl.initialValue,
        this.mapTypeRefToCpp(this.projectVarToTypeRef(decl)),
        decl.typeName,
        this.projectVarToTypeRef(decl),
      );
    }
    // Composite types (struct, enum, array, FB instance) report no default here
    // (empty string) and are skipped, so their own default constructor runs.
    const typeDefault = this.getTypeDefaultValue(decl.typeName);
    return typeDefault === "" ? undefined : typeDefault;
  }

  /**
   * Emit C++ for a declaration initialiser.
   *
   * Everything but a structure initializer is an ordinary expression;
   * `structure_initialization` additionally needs the target's C++ type, which
   * only the declaration site knows, so it routes through
   * {@link generateInitializerValue}.
   */
  protected generateInitializer(
    value: Expression,
    cppType: string,
    stTypeName: string | undefined,
    declaredType?: ArrayInitTypeInfo,
  ): string {
    this.initializerDepth++;
    try {
      return this.generateInitializerBody(
        value,
        cppType,
        stTypeName,
        declaredType,
      );
    } finally {
      this.initializerDepth--;
    }
  }

  /**
   * The GlobalVar a REF() operand lives in, when it is a CONFIGURATION global
   * (named by another one's initial value, or a VAR_EXTERNAL) that is not
   * itself a reference.
   */
  private sharedRootOf(operand: Expression): string | undefined {
    if (operand.kind !== "VariableExpression" || operand.isDereference) {
      return undefined;
    }
    const upper = operand.name.toUpperCase();
    if (this.configGlobalInitNames.has(upper)) {
      return (this.globalDeclType(upper)?.referenceKind ?? "none") === "none"
        ? globalCppName(operand.name)
        : undefined;
    }
    return this.programExternals.has(upper) &&
      this.currentScopeVarRefKinds.get(upper) === undefined
      ? `*${this.externalPointer(operand.name)}`
      : undefined;
  }

  /** Initial values being generated (generateInitializer): not a body. */
  private initializerDepth = 0;

  /** Bare names of initial values at a position expecting an enumeration with that value. */
  private enumInitialNames: ReadonlyMap<Expression, string> = new Map();

  private generateInitializerBody(
    value: Expression,
    cppType: string,
    stTypeName: string | undefined,
    declaredType?: ArrayInitTypeInfo,
  ): string {
    // `r : REFERENCE TO T := REF(x)` binds the reference to x (also through a
    // TYPE alias); `:= NULL` leaves it unbound.
    const referenceTo =
      cppType.startsWith("IEC_REFERENCE_TO<") ||
      this.isReferenceToAliasName(stTypeName);
    if (referenceTo && value.kind === "RefExpression") {
      const shared = this.sharedRootOf(value.operand);
      const sharedBinding =
        shared !== undefined && cppType.startsWith("IEC_REFERENCE_TO<");
      const operand = this.addressedOperand(
        value.operand,
        "REF",
        value,
        sharedBinding,
      );
      // Into a shared global: the reference keeps that global's lock
      return sharedBinding
        ? `strucpp::iec_shared_ref<${cppType}>(${operand}, ${shared})`
        : `${cppType}(${operand})`;
    }
    if (
      referenceTo &&
      value.kind === "LiteralExpression" &&
      value.literalType === "NULL"
    ) {
      return `${cppType}()`;
    }
    // `[1, 2]` for an ARRAY of a type with a default: typed by the array's elements
    const referenceArrayValue =
      value.kind === "ArrayLiteralExpression" &&
      this.isReferenceArrayElement(
        stTypeName,
        undefined,
        undefined,
        declaredType,
      );
    const interfaceArrayValue =
      value.kind === "ArrayLiteralExpression" &&
      this.isInterfaceArrayElement(
        stTypeName,
        undefined,
        undefined,
        declaredType,
      );
    if (
      value.kind === "ArrayLiteralExpression" &&
      value.fillRest !== undefined &&
      cppType !== "" &&
      !isStructInitializerValue(value) &&
      !referenceArrayValue &&
      !interfaceArrayValue &&
      !needsTypedArrayInit(value)
    ) {
      return headInitializerCpp(
        arrayElementCppType(cppType),
        this.generateExpression(value.fillRest),
        value.elements.map((e) => this.generateExpression(e)),
      );
    }
    if (
      !isStructInitializerValue(value) &&
      !referenceArrayValue &&
      !interfaceArrayValue &&
      !(cppType !== "" && needsTypedArrayInit(value))
    ) {
      return this.generateExpression(value);
    }
    if (
      this.externalPointerSuffix !== "" ||
      this.externalPointerOf !== undefined ||
      (!this.atNamespaceScope && this.namesLocalVariable(value))
    ) {
      // In a PROGRAM constructor the VAR_EXTERNAL parameters are captured;
      // in a constructor or body, the members or locals the value names.
      return generateInitializerValue(
        value,
        cppType,
        stTypeName,
        this.getStructInitEmitter(),
        0,
        declaredType === undefined ? undefined : { declaredType },
      ).replace(/\[\]\(auto& v(\d+)\)/g, "[&](auto& v$1)");
    }
    return generateInitializerValue(
      value,
      cppType,
      stTypeName,
      this.getStructInitEmitter(),
      0,
      declaredType === undefined ? undefined : { declaredType },
    );
  }

  /** `value` names a variable that is neither a file-level global nor an enumeration member. */
  private namesLocalVariable(value: Expression): boolean {
    const globals = this.fileScopeGlobalNames();
    const enumMembers = new Set(
      (this.ast?.types ?? []).flatMap((t) =>
        t.definition.kind === "EnumDefinition" && t.qualifiedOnly !== true
          ? t.definition.members.map((m) => m.name.toUpperCase())
          : [],
      ),
    );
    let found = false;
    walkAST(value, (node) => {
      if (node.kind !== "VariableExpression") return;
      const name = (node as VariableExpression).name.toUpperCase();
      if (!globals.has(name) && !enumMembers.has(name)) found = true;
    });
    return found;
  }

  /** The reference levels a TYPE alias (through aliases) adds: `T_R : REFERENCE TO INT`. */
  private aliasReferenceLevels(name: string | undefined): string[] {
    let upper = name?.toUpperCase();
    for (
      let depth = 0;
      depth < 16 && upper !== undefined && this.ast;
      depth++
    ) {
      const def = typeNamed(this.ast, upper)?.definition;
      if (def?.kind !== "TypeReference") return [];
      const kind = def.referenceKind ?? "none";
      if (kind !== "none") return [kind, ...(def.referenceChain ?? [])];
      upper = def.name.toUpperCase();
    }
    return [];
  }

  /** A TYPE alias (through aliases) of a REFERENCE TO. */
  private isReferenceToAliasName(name: string | undefined): boolean {
    return this.referenceToAliasBase(name) !== undefined;
  }

  /** `name` through TYPE aliases of a non-reference type, to the type it names. */
  private aliasTargetType(name: string | undefined): string | undefined {
    let upper = name?.toUpperCase();
    for (let depth = 0; depth < 32 && upper !== undefined; depth++) {
      const def =
        typeNamed(this.ast, upper)?.definition ??
        this._symbolTables?.lookupType(upper)?.declaration?.definition ??
        this.libraryTypeDefinitions.get(upper);
      if (def?.kind !== "TypeReference") return upper;
      if ((def.referenceKind ?? "none") !== "none") return upper;
      if (def.arrayDimensions !== undefined) return upper;
      const next = def.name.toUpperCase();
      if (next === upper) return upper;
      upper = next;
    }
    return upper;
  }

  /** The type after dereferencing `name`, following pointer/reference TYPE aliases. */
  private derefAliasTypeName(name: string | undefined): string | undefined {
    if (name === undefined) return undefined;
    let upper = name.toUpperCase();
    const seen = new Set<string>();
    for (let depth = 0; depth < 32 && !seen.has(upper); depth++) {
      seen.add(upper);
      const def =
        typeNamed(this.ast, upper)?.definition ??
        this._symbolTables?.lookupType(upper)?.declaration?.definition ??
        this.libraryTypeDefinitions.get(upper);
      if (def?.kind !== "TypeReference")
        return this.resolvedTypeName(name) ?? name;
      if (def.arrayDimensions !== undefined) return undefined;
      const kind = def.referenceKind ?? "none";
      if (kind !== "none") return def.name;
      upper = def.name.toUpperCase();
    }
    return undefined;
  }

  /** The type `name` names through a reference alias and TYPE aliases (`RR`→`RD2`→`RD`). */
  private resolvedTypeName(name: string | undefined): string | undefined {
    if (name === undefined) return undefined;
    const target = this.referenceToAliasBase(name) ?? name;
    return this.aliasTargetType(target) ?? target;
  }

  /** The type a TYPE alias (through aliases) of a REFERENCE TO refers to. */
  private referenceToAliasBase(name: string | undefined): string | undefined {
    let upper = name?.toUpperCase();
    for (let depth = 0; depth < 16 && upper !== undefined; depth++) {
      const def =
        typeNamed(this.ast, upper)?.definition ??
        this._symbolTables?.lookupType(upper)?.declaration?.definition ??
        this.libraryTypeDefinitions.get(upper);
      if (def?.kind !== "TypeReference") return undefined;
      if (def.referenceKind === "reference_to") return def.name;
      if ((def.referenceKind ?? "none") !== "none") return undefined;
      upper = def.name.toUpperCase();
    }
    return undefined;
  }

  /**
   * Hooks {@link generateInitializerValue} uses to resolve element names and
   * nested element types. Reuses the same member-mangling and field-resolution
   * helpers the statement path uses, so `p.X` in a body and `X :=` in an
   * initializer always name the same C++ member.
   */
  /** The C++ name of a STRUCT type, or a local/library alias chain to one, else undefined. */
  private structTypeCppName(typeName: string): string | undefined {
    let upper = typeName.toUpperCase();
    const seen = new Set<string>();
    for (let depth = 0; depth < 32 && !seen.has(upper); depth++) {
      seen.add(upper);
      const def: TypeDefinition | undefined =
        typeNamed(this.ast, upper)?.definition ??
        this._symbolTables?.lookupType(upper)?.declaration?.definition;
      if (def?.kind === "StructDefinition") {
        return this.mapVarTypeToCpp(typeName);
      }
      if (
        def?.kind === "TypeReference" &&
        def.arrayDimensions === undefined &&
        (def.referenceKind ?? "none") === "none"
      ) {
        upper = def.name.toUpperCase();
        continue;
      }
      const libDef = this.libraryTypeDefinitions.get(upper);
      if (libDef?.kind === "StructDefinition") {
        return this.mapVarTypeToCpp(typeName);
      }
      const base = this.libraryAliasBases.get(upper);
      if (def === undefined && base !== undefined && base !== upper) {
        upper = base;
        continue;
      }
      return undefined;
    }
    return undefined;
  }

  /** The declared element type of an ARRAY, local or library, through aliases. */
  private arrayElementAccess(
    typeName: string | undefined,
    ownerTypeName?: string,
    fieldName?: string,
    declaredType?: ArrayInitTypeInfo,
  ): AccessType | undefined {
    const fromShape = (
      shape:
        | {
            arrayDimensions?: readonly unknown[];
            elementTypeName?: string;
            elementReferenceChain?: readonly ReferenceKind[];
          }
        | undefined,
    ): AccessType | undefined => {
      if (
        shape === undefined ||
        shape.arrayDimensions === undefined ||
        shape.arrayDimensions.length === 0 ||
        shape.elementTypeName === undefined
      ) {
        return undefined;
      }
      const chain = shape.elementReferenceChain ?? [];
      return {
        name: shape.elementTypeName,
        referenceKind: chain[0] ?? "none",
        ...(chain.length > 1 ? { referenceChain: [...chain] } : {}),
      };
    };
    const declared = fromShape(declaredType);
    if (declared !== undefined) return declared;
    let name = typeName;
    if (ownerTypeName !== undefined && fieldName !== undefined && this.ast) {
      const resolvedOwner =
        this.resolvedTypeName(ownerTypeName) ?? ownerTypeName;
      const decl =
        resolveFieldDeclarationUtil(resolvedOwner, fieldName, this.ast) ??
        resolveFieldDeclarationUtil(ownerTypeName, fieldName, this.ast);
      const fieldShape = fromShape(decl?.type);
      if (fieldShape !== undefined) return fieldShape;
      if (decl?.type.name !== undefined) name = decl.type.name;
    }
    if (ownerTypeName !== undefined && fieldName !== undefined) {
      const owner = (
        this.resolvedTypeName(ownerTypeName) ?? ownerTypeName
      ).toUpperCase();
      const field = fieldName.toUpperCase();
      let current: string | undefined = owner;
      const seen = new Set<string>();
      for (let depth = 0; current !== undefined && depth < 32; depth++) {
        if (seen.has(current)) break;
        seen.add(current);
        const structShape = this.libraryStructFieldShapes.get(
          `${current}.${field}`,
        );
        if (structShape !== undefined) {
          const shape = fromShape(structShape);
          if (shape !== undefined) return shape;
          if (structShape.name !== undefined) {
            name = structShape.name;
            break;
          }
        }
        const fbKey = `${current}.${field}`;
        const fbShape = this.libraryFBFieldTypeRefs.get(fbKey);
        if (fbShape !== undefined) {
          const shape = fromShape(fbShape);
          if (shape !== undefined) return shape;
        }
        const fbType = this.libraryFBFieldTypes.get(fbKey);
        if (fbType !== undefined) {
          name = fbType;
          break;
        }
        const base = this.libraryFBExtends.get(current);
        if (base === undefined || base.toUpperCase() === current) break;
        current = base.toUpperCase();
      }
    }
    if (name === undefined || name === "") return undefined;
    if (this.ast !== undefined) {
      const local = resolveArrayElementAccessType(name, this.ast);
      if (local !== undefined) return local;
    }
    return this.libraryArrayElement(name);
  }

  /** Whether an array type's element type is an interface (`IEC_ITF`). */
  private isInterfaceArrayElement(
    typeName: string | undefined,
    ownerTypeName?: string,
    fieldName?: string,
    declaredType?: ArrayInitTypeInfo,
  ): boolean {
    const element = this.arrayElementAccess(
      typeName,
      ownerTypeName,
      fieldName,
      declaredType,
    );
    return (
      element !== undefined &&
      (element.referenceKind ?? "none") === "none" &&
      this.isInterfaceType(element.name)
    );
  }

  /** Whether an array type's element type is REFERENCE TO (or an alias of one). */
  private isReferenceArrayElement(
    typeName: string | undefined,
    ownerTypeName?: string,
    fieldName?: string,
    declaredType?: ArrayInitTypeInfo,
  ): boolean {
    const element = this.arrayElementAccess(
      typeName,
      ownerTypeName,
      fieldName,
      declaredType,
    );
    if (element === undefined) return false;
    const kind = element.referenceKind ?? "none";
    if (kind === "reference_to") return true;
    return kind === "none" && this.isReferenceToAliasName(element.name);
  }

  /** The C++ expression for a REF() operand used to bind a reference value. */
  private referenceBindTarget(operand: Expression): string {
    return this.pointeeOfWrapper(operand)
      ? `strucpp::iec_pointee_var(${this.generateExpression(operand)})`
      : this.heldAsElementaryAlias(operand)
        ? `strucpp::iec_var_at(${this.generateExpression(operand)})`
        : this.generateExpression(operand);
  }

  private getStructInitEmitter(): StructInitEmitter {
    this.structInitEmitter ??= {
      emitValue: (value: Expression, stTypeName?: string): string =>
        this.ltimeIntoTime(
          stTypeName === undefined
            ? undefined
            : this.elementaryThroughAliases(stTypeName),
          value,
          this.withOwnOutputTemps(() => this.generateExpression(value)),
        ),
      memberName: (
        fieldName: string,
        ownerTypeName: string | undefined,
      ): string =>
        this.bitMemberPath(ownerTypeName, fieldName) ??
        (this.needsFieldMangling(
          fieldName,
          this.resolveMemberType(ownerTypeName, fieldName),
          ownerTypeName,
        )
          ? `${fieldName}_`
          : fieldName),
      propertyName: (
        fieldName: string,
        ownerTypeName: string | undefined,
      ): string | undefined =>
        this.resolvePropertyName(ownerTypeName, fieldName),
      propertyType: (
        fieldName: string,
        ownerTypeName: string | undefined,
      ): TypeReference | undefined =>
        this.resolvePropertyType(ownerTypeName, fieldName),
      fieldTypeName: (
        fieldName: string,
        ownerTypeName: string | undefined,
      ): string | undefined => this.resolveMemberType(ownerTypeName, fieldName),
      arrayElementTypeName: (
        typeName: string | undefined,
      ): string | undefined => {
        if (typeName === undefined || typeName === "") return undefined;
        const local =
          this.ast === undefined
            ? undefined
            : resolveArrayElementTypeUtil(typeName, this.ast);
        return local ?? this.libraryArrayElement(typeName)?.name;
      },
      typeCppName: (typeName: string): string | undefined =>
        this.structTypeCppName(typeName),
      emitBindTarget: (operand: Expression): string =>
        this.referenceBindTarget(operand),
      bindSharedReference: (
        member: string,
        operand: Expression,
        _ownerTypeName: string | undefined,
        _fieldName: string,
      ): string | undefined => {
        const shared = this.sharedRootOf(operand);
        if (shared === undefined) return undefined;
        const target = `static_cast<typename decltype(${member})::target_type&>((${shared}).value)`;
        return `strucpp::iec_bind_shared(${member}, ${target}, ${shared});`;
      },
      fieldIsReference: (
        fieldName: string,
        ownerTypeName: string | undefined,
      ): boolean => this.isReferenceMember(ownerTypeName, fieldName, true),
      arrayElementIsReference: (
        typeName: string | undefined,
        ownerTypeName?: string,
        fieldName?: string,
        declaredType?: ArrayInitTypeInfo,
      ): boolean =>
        this.isReferenceArrayElement(
          typeName,
          ownerTypeName,
          fieldName,
          declaredType,
        ),
      emitArrayReference: (
        value: Expression,
        _elementCppType: string | undefined,
      ): string | undefined => {
        if (
          value.kind === "LiteralExpression" &&
          value.literalType === "NULL"
        ) {
          return "{}";
        }
        if (value.kind !== "RefExpression") return undefined;
        const shared = this.sharedRootOf(value.operand);
        if (shared !== undefined) {
          return `strucpp::iec_shared_ref_bind((${shared}).value, ${shared})`;
        }
        return `strucpp::ref_bind(${this.referenceBindTarget(value.operand)})`;
      },
      arrayElementIsInterface: (
        typeName: string | undefined,
        ownerTypeName?: string,
        fieldName?: string,
        declaredType?: ArrayInitTypeInfo,
      ): boolean =>
        this.isInterfaceArrayElement(
          typeName,
          ownerTypeName,
          fieldName,
          declaredType,
        ),
      emitArrayInterface: (
        value: Expression,
        elementCppType: string | undefined,
      ): string | undefined => {
        if (elementCppType === undefined) return undefined;
        if (
          value.kind === "LiteralExpression" &&
          (value.literalType === "NULL" || value.asNull === true)
        ) {
          return `static_cast<${elementCppType}>(IEC_NULL)`;
        }
        return `static_cast<${elementCppType}>(${this.generateExpression(value)})`;
      },
    };
    return this.structInitEmitter;
  }

  /**
   * Value-initialisation for a type that has no declared initialiser.
   *
   * Returns an empty string for composite types (structs, enums, arrays, FB
   * instances), whose default constructor already does the right thing — the
   * callers use that to skip the member entirely in a constructor initialiser
   * list.
   */
  private getTypeDefaultValue(typeName: string): string {
    const upperType = typeName.toUpperCase();
    if (upperType === "BOOL") return "false";
    if (upperType === "REAL" || upperType === "LREAL") return "0.0";
    if (upperType === "STRING") return '""';
    if (upperType === "WSTRING") return 'u""';
    // The 32-bit date and time types: their zero value
    const temporal = TEMPORAL_KIND[upperType];
    if (
      temporal !== undefined &&
      isElementaryType(upperType) &&
      !LONG_TEMPORAL_NAMES.has(upperType)
    ) {
      return `${TEMPORAL_CPP[temporal].short}()`;
    }

    // Check if it's an elementary type that uses numeric default
    const numericTypes = [
      "SINT",
      "INT",
      "DINT",
      "LINT",
      "USINT",
      "UINT",
      "UDINT",
      "ULINT",
      "BYTE",
      "WORD",
      "DWORD",
      "LWORD",
      "LTIME",
      "LDATE",
      "LTOD",
      "LDT",
      "CHAR",
      "WCHAR",
    ];
    if (numericTypes.includes(upperType)) {
      return "0";
    }

    // User-defined types (structs, enums, arrays, subranges, type aliases)
    // use default initialization - return empty string to skip in initializer list
    return "";
  }

  /**
   * Collect all program instances from a configuration.
   */
  private collectProgramInstances(
    config: ConfigurationDecl,
  ): Array<{ instanceName: string; programType: string; taskName?: string }> {
    const instances: Array<{
      instanceName: string;
      programType: string;
      taskName?: string;
    }> = [];
    for (const resource of config.resources) {
      for (const task of resource.tasks) {
        for (const inst of task.programInstances) {
          instances.push(inst);
        }
      }
    }
    return instances;
  }

  /**
   * Another task can run at the same time as this code: the build is threaded
   * (STRUCPP_THREADED), or a CONFIGURATION runs more than one task.
   */
  private tasksMayRace(): boolean {
    return tasksMayRace(this.projectModel, this.options.threaded === true);
  }

  /**
   * Count total tasks in a configuration.
   */
  private countTasks(config: ConfigurationDecl): number {
    let count = 0;
    for (const resource of config.resources) {
      count += resource.tasks.length;
    }
    return count;
  }

  /**
   * Push the descriptor(s) one located declaration produces.
   *
   * A scalar produces one. An ARRAY produces one PER ELEMENT, walking the
   * address forward by one slot each time, so `AT %MW60 : ARRAY [0..66] OF
   * WORD` fills %MW60..%MW126 (openplc-editor#565). The runtime table is flat
   * and knows nothing about aggregates -- the expansion happens here so that
   * every consumer of `locatedVars[]` (the descriptor array, the count, the
   * per-program range, the located-globals list) gets the element-level view
   * without any of them having to understand arrays.
   *
   * Bit addresses advance across the byte boundary (%IX0.7 -> %IX1.0), which
   * is why the step is computed on the linearised index rather than on
   * `byteIndex` alone.
   *
   * `dims` is `undefined` for a non-array. The semantic analyzer has already
   * rejected the array shapes that cannot be laid out linearly (multi-
   * dimensional, non-constant bounds), so anything reaching here with bounds
   * is a single dimension with a known extent.
   */
  /**
   * The dimensions a located declaration actually has, resolving a NAMED
   * ARRAY type the way the semantic analyzer already does.
   *
   * The AST builder writes bounds onto the TypeReference only for an INLINE
   * `ARRAY [a..b] OF T`. A named type (`TYPE Buf : ARRAY [0..9] OF WORD`) has
   * none, so reading `decl.type.arrayDimensions` alone made codegen see a
   * scalar where the analyzer had seen ten slots: one descriptor was emitted
   * and the pointer initialiser called `.raw_ptr()` on the array itself, which
   * does not compile. Resolving by name here keeps the two passes agreeing.
   *
   * Answers `undefined` for anything that is not a single fixed dimension --
   * multi-dimensional and variable-length shapes are rejected in semantics and
   * never reach codegen, so this is a fallback rather than a second opinion.
   */
  private resolveLocatedDims(
    typeName: string,
    dims: Array<{ start: number; end: number }> | undefined,
  ): Array<{ start: number; end: number }> | undefined {
    if (dims && dims.length > 0) return dims;
    if (!this.ast) return undefined;

    const shape = resolveArrayShapeByName(typeName, this.ast);
    if (!shape || shape.dims.length !== 1) return undefined;

    const dim = shape.dims[0];
    return dim ? [dim] : undefined;
  }

  private pushLocatedDescriptors(
    varName: string,
    address: string,
    typeName: string,
    programName: string,
    dims: Array<{ start: number; end: number }> | undefined,
  ): void {
    const parsed = parseLocatedAddress(address);
    if (!parsed) return;

    const resolved = this.resolveLocatedDims(typeName, dims);
    const dim = resolved?.length === 1 ? resolved[0] : undefined;
    if (!dim) {
      this.locatedVars.push({
        varName,
        address,
        area: parsed.area,
        size: parsed.size,
        byteIndex: parsed.byteIndex,
        bitIndex: parsed.bitIndex,
        typeName,
        programName,
      });
      return;
    }

    const isBit = parsed.size === "Bit";
    const baseSlot = isBit
      ? parsed.byteIndex * 8 + parsed.bitIndex
      : parsed.byteIndex;

    for (let iecIndex = dim.start; iecIndex <= dim.end; iecIndex++) {
      const slot = baseSlot + (iecIndex - dim.start);
      this.locatedVars.push({
        varName,
        address,
        area: parsed.area,
        size: parsed.size,
        byteIndex: isBit ? Math.floor(slot / 8) : slot,
        bitIndex: isBit ? slot % 8 : 0,
        typeName,
        programName,
        elementIndex: iecIndex,
      });
    }
  }

  /**
   * Collect a located variable for descriptor array generation.
   */
  private collectLocatedVar(
    varName: string,
    decl: VarDeclaration,
    programName: string,
  ): void {
    if (!decl.address) return;

    this.pushLocatedDescriptors(
      varName,
      decl.address,
      decl.type.name,
      programName,
      // Inline `ARRAY [a..b] OF T`: the AST builder resolves the bounds onto
      // the TypeReference. A named ARRAY type carries none here and is
      // handled by the model path, which resolves the alias first.
      decl.type.arrayDimensions,
    );
  }

  /**
   * Collect a located variable from project model for descriptor array generation.
   */
  private collectLocatedVarFromModel(
    decl: {
      name: string;
      typeName: string;
      address?: string;
      // Explicit `| undefined` (not just `?`): exactOptionalPropertyTypes is
      // on, and callers forward an optional field straight through.
      arrayDimensions?: Array<{ start: number; end: number }> | undefined;
    },
    programName: string,
  ): void {
    if (!decl.address) return;

    this.pushLocatedDescriptors(
      decl.name,
      decl.address,
      decl.typeName,
      programName,
      decl.arrayDimensions,
    );
  }

  /**
   * Generate the located variables descriptor array in the header.
   */
  private generateLocatedVarsDeclaration(): void {
    // Library compilations (no PROGRAM, no CONFIGURATION — only FBs /
    // functions / types) must NOT emit these symbols, otherwise the
    // consumer's program would see two definitions when its preamble
    // includes the library. Top-level program builds always emit them so
    // the runtime sketch can reference `locatedVars` / `locatedVarsCount`
    // unconditionally — including when the user has zero `AT %...`
    // declarations (then we emit a 1-element placeholder array because
    // C++ disallows zero-length arrays at namespace scope; the sketch's
    // binding loop iterates `i < locatedVarsCount` so the placeholder is
    // never accessed at runtime).
    const hasPrograms =
      !!this.projectModel && this.projectModel.programs.size > 0;
    if (!hasPrograms) return;

    const isEmpty = this.locatedVars.length === 0;
    const arrayLen = isEmpty ? 1 : this.locatedVars.length;

    this.emitHeader(
      "// =============================================================================",
    );
    this.emitHeader("// Located Variables Descriptor Array");
    this.emitHeader(
      "// =============================================================================",
    );
    this.emitHeader("");
    this.emitHeader("/**");
    this.emitHeader(" * Located variable descriptors for runtime I/O binding.");
    this.emitHeader(
      " * The runtime iterates this array to bind variables to I/O image tables.",
    );
    this.emitHeader(" */");
    this.emitHeader("");

    // Forward declarations for program instances.
    //
    // One line per DECLARATION, not per descriptor: a located array expands to
    // one descriptor per element, and repeating the same "AT %MW60" line 67
    // times would bury the rest of the header in noise.
    const listed = new Set<string>();
    for (const locVar of this.locatedVars) {
      const scope =
        locVar.programName === "@config"
          ? "configuration"
          : `Program_${locVar.programName}`;
      const line = `// Forward: ${locVar.varName} AT ${locVar.address} in ${scope}`;
      if (listed.has(line)) continue;
      listed.add(line);
      this.emitHeader(line);
    }
    if (isEmpty) {
      this.emitHeader("// (no located variables — placeholder entry only)");
    }
    this.emitHeader("");

    // The actual array will be defined in the implementation file
    // and initialized in the constructor
    this.emitHeader(`extern LocatedVar locatedVars[${arrayLen}];`);
    this.emitHeader(
      `constexpr uint32_t locatedVarsCount = ${this.locatedVars.length};`,
    );
    this.emitHeader("");

    // Located CONFIGURATION VAR_GLOBALs — see generateLocatedGlobalsDefinition()
    // for why the scope has to be stated rather than inferred by the runtime.
    const globalCount = this.locatedVars.filter(
      (v) => v.programName === "@config",
    ).length;
    this.emitHeader("#ifdef STRUCPP_THREADED");
    this.emitHeader(
      `extern void *locatedGlobals[${globalCount === 0 ? 1 : globalCount}];`,
    );
    this.emitHeader(`constexpr uint32_t locatedGlobalsCount = ${globalCount};`);
    this.emitHeader("#endif");
    this.emitHeader("");
  }

  /**
   * Generate the located variables array definition in the implementation.
   */
  private generateLocatedVarsDefinition(): void {
    // Mirror the declaration's library-skip + placeholder logic.
    const hasPrograms =
      !!this.projectModel && this.projectModel.programs.size > 0;
    if (!hasPrograms) return;

    const isEmpty = this.locatedVars.length === 0;
    const arrayLen = isEmpty ? 1 : this.locatedVars.length;

    this.emit(
      "// =============================================================================",
    );
    this.emit("// Located Variables Descriptor Array");
    this.emit(
      "// =============================================================================",
    );
    this.emit("");
    this.emit(`LocatedVar locatedVars[${arrayLen}] = {`);

    if (isEmpty) {
      this.emit(
        `    { LocatedArea::Input, LocatedSize::Bit, 0, 0, {0, 0, 0}, nullptr }  // placeholder; locatedVarsCount is 0`,
      );
    } else {
      for (let i = 0; i < this.locatedVars.length; i++) {
        const locVar = this.locatedVars[i]!;
        const comma = i < this.locatedVars.length - 1 ? "," : "";
        this.emit(
          `    { LocatedArea::${locVar.area}, LocatedSize::${locVar.size}, ` +
            `${locVar.byteIndex}, ${locVar.bitIndex}, {0, 0, 0}, nullptr }${comma}  // ${this.describeLocatedDescriptor(locVar)}`,
        );
      }
    }

    this.emit("};");
    this.emit("");

    this.generateLocatedGlobalsDefinition();
  }

  /**
   * Emit the located-globals pointer array plus its C-linkage accessors.
   *
   * `locatedVars[]` mixes two ownership classes: POU-local `VAR ... AT` (serviced
   * by the owning IEC task around run()) and CONFIGURATION `VAR_GLOBAL ... AT`
   * (owned by no task, so a host dispatcher must copy them at a quiescent frame
   * boundary). The descriptors carry no scope, and a runtime cannot recover it:
   * globals are file-scope singletons that appear nowhere in the configuration
   * object graph. Runtimes previously *inferred* the split from each entry's
   * position in locatedVars[], which broke as soon as a POU declared a located
   * variable and silently stopped servicing every located global.
   *
   * So state it here instead. locatedGlobals[] holds the canonical storage
   * pointer of every located VAR_GLOBAL — the same raw_ptr() value written into
   * locatedVars[].pointer — letting a runtime identify the config-scope entries by
   * pointer identity, independent of array order. Located variables are always
   * elementary types, so every entry is a scalar IECVar and raw_ptr() exists.
   *
   * Emitted only under STRUCPP_THREADED: freestanding targets bind every located
   * variable directly and have no dispatcher, so they would pay RAM for nothing.
   *
   * The accessors are emitted here rather than left to a host runtime's shim so
   * the generated code stays self-contained. A shim referencing these symbols
   * would fail to COMPILE against an older project's generated header, whereas an
   * accessor emitted beside its own array always matches. A runtime predating
   * this simply never resolves the symbols and skips located globals.
   */
  private generateLocatedGlobalsDefinition(): void {
    const globals = this.locatedVars.filter((v) => v.programName === "@config");
    // C++ forbids zero-length arrays at namespace scope; emit a placeholder and
    // report count 0, exactly as locatedVars[] does. That lets a runtime tell
    // "accessors absent" (older project — cannot service globals) apart from
    // "present but count 0" (project genuinely has no located globals).
    const arrayLen = globals.length === 0 ? 1 : globals.length;

    this.emit("#ifdef STRUCPP_THREADED");
    this.emit(
      "// Canonical storage pointers of the located CONFIGURATION VAR_GLOBALs.",
    );
    this.emit(
      "// Populated in the configuration constructor (like locatedVars[] above).",
    );
    this.emit(`void *locatedGlobals[${arrayLen}] = {`);
    if (globals.length === 0) {
      this.emit(`    nullptr  // placeholder; locatedGlobalsCount is 0`);
    } else {
      for (let i = 0; i < globals.length; i++) {
        const g = globals[i]!;
        const comma = i < globals.length - 1 ? "," : "";
        this.emit(
          `    nullptr${comma}  // ${this.describeLocatedDescriptor(g)}`,
        );
      }
    }
    this.emit("};");
    this.emit("");
    this.emit(
      "// C linkage: a host runtime is built once and loads many .so files, so it",
    );
    this.emit(
      "// cannot reach namespaced C++ symbols by mangled name portably.",
    );
    this.emit(
      'extern "C" void *const *strucpp_get_located_globals(void) { return locatedGlobals; }',
    );
    this.emit(
      'extern "C" uint32_t strucpp_get_located_global_count(void) { return locatedGlobalsCount; }',
    );
    this.emit("#endif  // STRUCPP_THREADED");
    this.emit("");
  }

  /**
   * Open a PROGRAM's run() with a force::Scope (iec_force.hpp): forced values
   * are written in when the cycle starts and again when it ends, on every
   * return path and on a fault.
   */
  private emitForceScope(): void {
    this.emit("    force::Scope __force_scope(this, sizeof(*this));");
  }

  /**
   * This program's contiguous slice [offset, offset+count) of the project-wide
   * locatedVars[] table. The table is built in program-iteration order, so a
   * single program's located vars are contiguous. Used by the STRUCPP_THREADED
   * located_range() override so the runtime can scope located I/O copy-in/out
   * to the owning task.
   */
  private locatedRangeForProgram(programName: string): {
    offset: number;
    count: number;
  } {
    let offset = -1;
    let count = 0;
    for (let i = 0; i < this.locatedVars.length; i++) {
      if (this.locatedVars[i]!.programName === programName) {
        if (offset < 0) offset = i;
        count++;
      }
    }
    return { offset: offset < 0 ? 0 : offset, count };
  }

  /**
   * Generate initialization code for located variable pointers.
   * Called from within a program constructor.
   */
  private generateLocatedVarPointerInit(
    programName: string,
    indent: string = "    ",
    // Member accessor between the variable name and `.raw_ptr()`. Empty for
    // program-local `VAR AT` (the member is the IEC value directly); ".value"
    // for configuration VAR_GLOBAL (the member is a GlobalVar<V> wrapper).
    memberAccess: string = "",
  ): void {
    const progVars = this.locatedVars.filter(
      (v) => v.programName === programName,
    );
    if (progVars.length === 0) return;

    this.emit(`${indent}// Initialize located variable pointers`);
    // Walk the global array by position rather than looking each entry back
    // up by name. A located ARRAY contributes one descriptor per element, all
    // sharing a varName, so a name lookup (`findIndex`) resolves every one of
    // them to the FIRST slot: element 0 would be bound N times and elements
    // 1..N-1 left null (openplc-editor#565). The index is right here anyway.
    for (let index = 0; index < this.locatedVars.length; index++) {
      const locVar = this.locatedVars[index]!;
      if (locVar.programName !== programName) continue;
      this.emit(
        `${indent}locatedVars[${index}].pointer = ${this.locatedStorageExpr(locVar, memberAccess)};`,
      );
    }

    // Configuration VAR_GLOBALs additionally record their storage pointer in
    // locatedGlobals[], which is what lets a host runtime tell config-scope
    // entries from POU-local ones without guessing from array position. Emitted
    // here (rather than as a static initializer) because raw_ptr() is not a
    // constant expression, and to keep it beside the locatedVars[] population it
    // must agree with.
    if (programName === "@config") {
      this.emit("#ifdef STRUCPP_THREADED");
      this.emit(`${indent}// Initialize located-global pointers`);
      for (let g = 0; g < progVars.length; g++) {
        const locVar = progVars[g]!;
        this.emit(
          `${indent}locatedGlobals[${g}] = ${this.locatedStorageExpr(locVar, memberAccess)};`,
        );
      }
      this.emit("#endif");
    }
  }

  /**
   * The C++ expression yielding the storage a descriptor binds to.
   *
   * Scalar: `name[.value].raw_ptr()`. Array element: `name[.value][i].raw_ptr()`,
   * where `i` is the IEC index — `IEC_ARRAY_1D::operator[]` maps the declared
   * index range onto its internal storage, so the declared index is what goes
   * in, not a zero-based offset.
   */
  private locatedStorageExpr(
    locVar: LocatedVarDescriptor,
    memberAccess: string,
  ): string {
    const element =
      locVar.elementIndex === undefined ? "" : `[${locVar.elementIndex}]`;
    const name =
      locVar.programName === "@config"
        ? globalCppName(locVar.varName)
        : locVar.varName;
    return `${name}${memberAccess}${element}.raw_ptr()`;
  }

  /**
   * How a descriptor labels itself in the generated table's trailing comment.
   *
   * For an array element this is the address the element actually occupies,
   * not the array's declared base — 67 rows all reading `AT %MW60` would tell
   * a reader nothing about which slot each row binds.
   */
  private describeLocatedDescriptor(locVar: LocatedVarDescriptor): string {
    if (locVar.elementIndex === undefined) {
      return `${locVar.varName} AT ${locVar.address}`;
    }
    const areaChar = { Input: "I", Output: "Q", Memory: "M" }[locVar.area];
    const sizeChar = {
      Bit: "X",
      Byte: "B",
      Word: "W",
      DWord: "D",
      LWord: "L",
    }[locVar.size];
    const offset =
      locVar.size === "Bit"
        ? `${locVar.byteIndex}.${locVar.bitIndex}`
        : `${locVar.byteIndex}`;
    return `${locVar.varName}[${locVar.elementIndex}] AT %${areaChar}${sizeChar}${offset}`;
  }

  /**
   * Emit a line to the implementation output.
   */
  protected emit(line: string): void {
    this.output.push(line);
    this.currentLine++;
  }

  /**
   * Emit a line to the header output.
   */
  private emitHeader(line: string): void {
    this.headerOutput.push(line);
    this.currentHeaderLine++;
  }

  /**
   * Emit a #line directive before implementation code for source-level debugging.
   */
  private emitLineDirective(stLine: number): void {
    if (this.options.lineDirectives) {
      const fn = (
        this.options.lineDirectiveFileName ?? this.options.fileName
      ).replaceAll("\\", "/");
      this.emit(`#line ${stLine} "${fn}"`);
      this.cppStLineActive = true;
    }
  }

  /**
   * After a body's closing brace: hand the following lines back to the
   * generated file, so code after the body (the next POU's constructor, the
   * configuration) is not attributed to the body's last ST line. Emits a
   * placeholder that `generate()` resolves per output file (its own name and
   * line). No-op unless an ST directive is in force.
   */
  private emitLineReset(): void {
    if (!this.cppStLineActive) return;
    this.emit(LINE_RESET_PLACEHOLDER);
    this.cppStLineActive = false;
  }

  /**
   * Emit a #line directive before header code for source-level debugging.
   */
  private emitHeaderLineDirective(stLine: number): void {
    if (this.options.lineDirectives) {
      const fn = (
        this.options.lineDirectiveFileName ?? this.options.fileName
      ).replaceAll("\\", "/");
      this.emitHeader(`#line ${stLine} "${fn}"`);
      this.headerStLineActive = true;
    }
  }

  /** The header's `emitLineReset`, resolved to `headerFileName`. */
  private emitHeaderLineReset(): void {
    if (!this.headerStLineActive) return;
    this.emitHeader(LINE_RESET_PLACEHOLDER);
    this.headerStLineActive = false;
  }

  /**
   * Record a line mapping from ST to C++.
   * Used in Phase 3+ for debugging support.
   */
  private recordLineMapping(stLine: number, cppStartLine: number): void {
    // currentLine points to the *next* line to be emitted, so the last
    // emitted line is currentLine - 1.
    const lastEmittedLine = this.currentLine - 1;
    const existing = this.lineMap.get(stLine);
    if (existing !== undefined) {
      existing.cppEndLine = lastEmittedLine;
    } else {
      this.lineMap.set(stLine, {
        cppStartLine,
        cppEndLine: lastEmittedLine,
      });
    }
  }

  private recordHeaderLineMapping(
    stLine: number,
    headerStartLine: number,
  ): void {
    const lastEmittedHeaderLine = this.currentHeaderLine - 1;
    const existing = this.headerLineMap.get(stLine);
    if (existing !== undefined) {
      existing.cppEndLine = lastEmittedHeaderLine;
    } else {
      this.headerLineMap.set(stLine, {
        cppStartLine: headerStartLine,
        cppEndLine: lastEmittedHeaderLine,
      });
    }
  }
}

/**
 * Generate C++ code from a compilation unit.
 * Convenience function that creates a generator and runs code generation.
 */
export function generateCode(
  ast: CompilationUnit,
  symbolTables: SymbolTables,
  options?: Partial<CodeGenOptions>,
): CodeGenResult {
  const generator = new CodeGenerator(symbolTables, options);
  return generator.generate(ast);
}

/** True when a VAR, VAR_INPUT, VAR_OUTPUT or VAR_IN_OUT block declares `upper`. */
function declaresMember(blocks: readonly VarBlock[], upper: string): boolean {
  return blocks.some(
    (b) =>
      (b.blockType === "VAR" ||
        b.blockType === "VAR_INPUT" ||
        b.blockType === "VAR_OUTPUT" ||
        b.blockType === "VAR_IN_OUT") &&
      b.declarations.some((d) =>
        d.names.some((n) => n.toUpperCase() === upper),
      ),
  );
}
