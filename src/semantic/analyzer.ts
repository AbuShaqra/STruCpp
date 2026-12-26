// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Semantic Analyzer
 *
 * Coordinates semantic analysis passes over the AST.
 * Builds symbol tables, performs type checking, and validates IEC semantics.
 */

import { retainedAddresses, retainKeyword } from "./retained-addresses.js";
import type { SubrangeDefinition } from "../frontend/ast.js";
import { canonicalElementaryName } from "./type-utils.js";
import { INTEGER_RANGES } from "./integer-ranges.js";
import { nestedScope, type NameScope } from "./nested-scope.js";
import {
  blockNamed,
  typeNamed,
  declarationNamed,
} from "../frontend/declaration-index.js";
import {
  firstTold,
  internalOverrides,
  internalToOtherLibrary,
  libraryMayCloseMembers,
  type InternalAccess,
} from "./group-internal.js";
import {
  convertibleInSignature,
  matchedParameters,
  signatureParams,
  type SignatureParam,
} from "./differing-signatures.js";
import {
  checkStaticVariables,
  namesOfBlocks,
  type Own,
} from "./static-variables.js";
import { aliasedDeclaration, withInlineTypeKeys } from "./inline-type-keys.js";
import {
  emittedLibraryTypeName,
  typeThroughAliases,
} from "./interface-signature-aliases.js";
import { TABLE35_FUNCTIONS } from "./table35-functions.js";
import { isQueryInterfaceBase } from "./query-interface.js";
import type {
  AccessStep,
  Argument,
  ASTNode,
  IECType,
  RefAssignStatement,
  VarAccess,
  ArrayLiteralExpression,
  AssertCall,
  AssignmentStatement,
  BinaryExpression,
  CompilationUnit,
  ElementaryType,
  EnumDefinition,
  EnumType,
  CaseStatement,
  ForStatement,
  IfStatement,
  UnaryExpression,
  Expression,
  FunctionBlockDeclaration,
  FunctionDeclaration,
  FunctionCallExpression,
  FunctionCallStatement,
  InterfaceDeclaration,
  LiteralExpression,
  MethodCallExpression,
  MethodDeclaration,
  MockFBStatement,
  NewExpression,
  PropertyDeclaration,
  TypeDeclaration,
  TypeDefinition,
  TypeReference,
  ProgramDeclaration,
  VarBlock,
  VarDeclaration,
  VariableExpression,
  CallResultAccessExpression,
  Statement,
  StructInitializerExpression,
  TestFile,
  TestStatement,
  Visibility,
} from "../frontend/ast.js";
import type { CompileError, SourceSpan } from "../types.js";
import type { EnumNameClash } from "./enum-name-clash.js";
import {
  describeInlineType,
  displayInlineTypes,
  settleTestInlineMembers,
} from "../frontend/lower-inline-types.js";
import { declaredBeside } from "../library/clash-renames.js";
import {
  libraryDeclarationsIn,
  needsUnloaded,
} from "./library-declarations.js";
import { withRenamedOfDialects } from "../library/dialect-precedence.js";
import { respellClashRenames } from "../library/clash-renames.js";
import {
  displayInlineElementTypes,
  isInlineElementType,
} from "../frontend/lower-inline-array-elements.js";
import { StdFunctionRegistry } from "./std-function-registry.js";
import { MethodRenaming, astMethodOwners } from "./method-mangling.js";
import { refuseCircularExtends } from "./circular-extends.js";
import {
  refuseClauseKinds,
  refuseRepeatedMembers,
  refuseSuperWithoutBase,
  type ClauseKind,
} from "./oop-clauses.js";
import { RUNTIME_NAMESPACE_NAMES } from "../backend/global-naming.js";
import {
  declaredPouNames,
  renamePouReferencesInTests,
} from "../backend/pou-naming.js";
import {
  completePartialInitializers,
  completeTestInitializer,
  shareTypeShapes,
} from "../frontend/type-defaults.js";
import { foldStructPadding } from "./struct-defaults.js";
import { isRuntimeCallable } from "./runtime-functions.js";
import { claimedArgumentSlots } from "./call-arguments.js";
import {
  ANY_ARGUMENT_CALL,
  ANY_TYPE_NAME,
  SYSTEM_TYPES_FILE,
  lowerTestFileSystemNames,
} from "./any-inputs.js";
import { lowerTestPropertyCalls } from "./lower-property-calls.js";
import { lowerTestFileParameterNames } from "./standard-parameter-names.js";
import { testAnyInputErrors } from "./test-any-inputs.js";
import { lowerTestFileLibraryNamespaces } from "./library-namespaces.js";
import { mockTargetProblem, writtenSteps } from "./mock-targets.js";
import { resolveTestFileArrayBounds } from "./test-file-bounds.js";
import {
  STD_FUNCTIONS_LIBRARY,
  type LibraryFBEntry,
  type LibraryGlobalEntry,
  type StlibArchive,
} from "../library/library-manifest.js";
import {
  DuplicateSymbolError,
  ownLibraryVariable,
  Scope,
  SymbolTables,
} from "./symbol-table.js";
import type {
  FunctionBlockSymbol,
  FunctionSymbol,
  VariableSymbol,
} from "./symbol-table.js";
import {
  constantReboundAt,
  constantWriteTarget,
  fbInstanceAt,
  isConstantSymbol,
} from "./symbol-table.js";
import { typeAccumulators } from "./il-accumulators.js";
import { lowerIlSetReset } from "./il-set-reset.js";
import { TypeChecker } from "./type-checker.js";
import { TypeRegistry, isElementaryType } from "./type-registry.js";
import {
  memberNameCollisions,
  userDefinedTypeNames,
} from "../backend/member-mangling.js";
import {
  findProgramReaches,
  findProgramSelfCalls,
  type ProgramReach,
} from "./program-access.js";
import {
  GlobalListResolver,
  type GlobalListScope,
  prepareGlobalLists,
  recoverGlobalLists,
  type GlobalListDiagnostic,
  type GlobalLists,
  listQualifiedName,
  settleOwnNames,
  type OwnNameTargets,
  type PastLocal,
} from "./global-lists.js";
import {
  flattenStructExtends,
  LIBRARY_STRUCT,
  LIBRARY_STRUCT_RENAMED,
  ownFields,
  shareInheritedDefaults,
} from "./struct-extends.js";
import {
  isUnionDefinition,
  validateUnionInitializers,
  validateUnionTypes,
} from "./union.js";
import {
  FbInitPlan,
  fbChain,
  fbIndex,
  fbInitArgumentScope,
  fbInitAssignedNames,
  fbInitInputs,
  prepareFbInit,
  refuseInlineEnumBase,
  refuseNewArguments,
  symbolTableFbInitLookup,
  validateEmptyInitParentheses,
  validateFbInitArguments,
  validateTestFbInitArguments,
  warnLibraryFbInitOff,
  warnTestLibraryFbInitOff,
} from "./fb-init.js";
import { checkFbExitSignatures, FB_EXIT } from "./fb-exit.js";
import {
  DEFAULT_FEATURES,
  FEATURES,
  DEFAULT_PROFILE,
  IEC_PROFILE,
  featureRefusalMessage,
  hasFeature,
  profilesWithFeature,
  type FeatureDef,
  type FeatureId,
  type ResolvedDialect,
} from "../dialect.js";
import {
  type TypeLookup,
  writtenTypeName,
} from "../frontend/inline-type-text.js";
import { defaultStringLength } from "./string-default-length.js";
import { bundledForms } from "../library/bundled-forms.js";
import { markTestFileBitConversions } from "./bit-conversions.js";
import { KEYWORD_SPECS } from "../dialect/keywords.js";
import { SYNTAX_FEATURE_CHECKS } from "./syntax-feature-checks.js";
import {
  getBitAccessWidth,
  resolveFieldType,
  resolveArrayElementType,
  resolveFieldDeclaration,
  buildEnumMemberMap,
  firstLibraryValues,
  type LibraryEnumValues,
  sourceNamesOverLibraryEnums,
  withLibraryEnumMembers,
  describeType,
  resolveArrayShape,
  resolveArrayShapeByName,
  type AccessType,
  evalIntConst,
  implicitEnumBaseName,
  arrayDimSize,
  arrayTotalSize,
  type ArrayShape,
  type EnumMemberEntry,
  typeNamesHeldByValue,
  typesHoldingFunctionBlocks,
  ELEMENTARY_TYPES,
  enumBehindAlias,
  isTypeInCategory,
  reachedOnlyQualified,
} from "./type-utils.js";
import {
  accessIndices,
  isEnArgument,
  controlsCall,
  isEnoArgument,
  stripEnEno,
  walkAST,
} from "../ast-utils.js";
import { hintFeatures } from "./feature-hints.js";
import {
  charLiteralUnits,
  stringBodyBeforeNul,
  exactIntegerLiteralValue,
  exactIntegerValue,
  IEC_INTEGER_MAX,
  IEC_INTEGER_MIN,
  integerTypeRange,
} from "../literal-utils.js";
import { cp1252Byte } from "../byte-utils.js";
import { loneCrAsLf } from "../frontend/source-scanner.js";
import {
  foldIntegerConstant,
  foldStoredConstant,
  subrangeBounds,
} from "./subrange-values.js";
import { forTargetText } from "../frontend/for-target.js";
import {
  exactTimeLiteralNanoseconds,
  externalTypeMismatch,
  libraryExternalMismatch,
  parseDateLiteralToDays,
  parseDtLiteralToNs,
  parseTodLiteralToNs,
  toProjectVarDeclaration,
} from "../project-model.js";
import { libraryOverloadFor } from "./library-overload.js";
import {
  vendorOperatorFeature,
  vendorOperatorNamed,
} from "./vendor-operators.js";
import {
  platformTypeTarget,
  restoreDeclaredPlatformTypes,
} from "./platform-types.js";
import { testFileAmbiguousNameWarnings } from "./ambiguous-library-names.js";
import { lowerTestAnyConversions } from "./any-conversions.js";
import { testFileInternalNameUses } from "./internal-library-names.js";
import { implicitParameterHint } from "./implicit-parameters.js";
import {
  bankKey,
  firstSlot,
  invalidAddressMessage,
  isWildcardAddress,
  parseAddress,
  type ParsedAddress,
} from "./located-addresses.js";
import {
  respellDiagnostics,
  testInlineEnumerators,
  spellingsOf,
  testFileSpellings,
} from "./declared-spellings.js";
import {
  iec3VarBlockIdentifierErrors,
  iec3Warnings,
  sourceNameLocator,
  literalUnderscoreMessage,
  literalUnderscoreRefused,
  unitDeclaredNames,
  userTruncCalls,
  varBlockNames,
  type DeclaredName,
} from "./iec3-rules.js";
import {
  abstractMemberProblems,
  accessorlessPropertyProblems,
  baseBodyCallProblems,
  inheritedMemberClashes,
  inheritedVariableClashes,
  interfaceAccessProblems,
  interfacesOf,
  interfaceDeclarationProblems,
  memberKindClashes,
  missingOverrideProblems,
  overrideAccessProblems,
  prototypeProblems,
  repeatedInterfaceProblems,
  unspecifiedAccess,
  type OopProblem,
} from "./oop-rules.js";
import { accessorAccess, accessorAccessText } from "./accessor-access.js";
import {
  POU_OPERATORS,
  lowerTestPouOperators,
  refusedOperatorCalls,
} from "./vendor-pou-operators.js";
import {
  inputOrderKnown,
  orderedInputs,
} from "../library/block-parameter-order.js";

/**
 * Variable-block kinds that may carry a physical location ("AT %...").
 *
 * IEC 61131-3 allows located declarations in VAR and VAR_GLOBAL only — interface
 * sections describe a call contract, not hardware. The editor enforces the same
 * set at edit and load time (DISALLOWED_LOCATION_CLASSES, GitHub issue #904), so
 * enforcing it here keeps hand-written and editor-authored ST consistent.
 *
 * VAR_EXTERNAL is the sharpest case: it references storage a CONFIGURATION
 * VAR_GLOBAL owns, codegen emits it as `GlobalVar<T>*` and collects located
 * variables from local declarations only, so an address written there is silently
 * dropped while also duplicating the address the global legitimately claims.
 */
const LOCATABLE_BLOCK_TYPES: ReadonlySet<string> = new Set([
  "VAR",
  "VAR_GLOBAL",
]);

/** What the property-access checks know of `TYPE.PROP`. */
interface PropertyAccessInfo {
  hasSetter: boolean;
  /** The property is declared REFERENCE TO (through aliases): writes go through its target. */
  referenceProperty?: boolean;
  /** The type a REFERENCE TO property refers to, when known. */
  referenceTarget?: string;
  /** The interface `TYPE` names, for interface properties. */
  interfaceName?: string;
}

/** Identity of a declared type for an exact match (property contracts). */
function typeKey(t: TypeReference): string {
  return JSON.stringify([
    t.name.toUpperCase(),
    t.referenceChain ?? [t.referenceKind],
    t.maxLength ?? null,
    t.arrayDimensions ?? null,
    t.elementTypeName?.toUpperCase() ?? null,
  ]);
}

/** The highest index a located address may have: the runtime's table holds it in 16 bits. */
const MAX_LOCATED_INDEX = 65535;

/**
 * Elementary types that may sit at an address of the given size.
 *
 * For an array, this is checked against the ELEMENT type: `ARRAY [0..66] OF
 * WORD AT %MW60` occupies 67 consecutive WORD slots, so what has to fit the
 * `W` size class is WORD, not the array as a whole.
 */
function getCompatibleTypes(size: "X" | "B" | "W" | "D" | "L"): string[] {
  switch (size) {
    case "X":
      return ["BOOL"];
    case "B":
      return ["BYTE", "USINT", "SINT"];
    case "W":
      return ["WORD", "INT", "UINT"];
    case "D":
      return ["DWORD", "DINT", "UDINT", "REAL"];
    case "L":
      return ["LWORD", "LINT", "ULINT", "LREAL"];
  }
}

/**
 * What a located declaration actually occupies in the process image.
 *
 * A plain variable takes one slot and must itself fit the size class. An array
 * takes one slot PER ELEMENT, laid out consecutively from the declared address,
 * and it is the element type that must fit -- `HR AT %MW60 : ARRAY [0..66] OF
 * WORD` means %MW60 through %MW126, each a WORD (openplc-editor#565).
 *
 * Arrays are supported here because nothing in the descriptor table stands in
 * the way: it is flat, one `{area, size, index, pointer}` row per slot, so an
 * array is N rows rather than a new mechanism. (The pre-strucpp toolchain
 * refused these because MatIEC could not express them at all; that constraint
 * left with MatIEC.)
 *
 * Returns a `reason` instead of a shape for the array forms that have no
 * meaningful linear layout. Each is rejected with its own sentence rather than
 * falling through to the type-compatibility error, which would otherwise
 * report the compiler's internal `__INLINE_ARRAY_<T>` spelling at the user.
 */
type LocatedShape =
  | { elementTypeName: string; slotCount: number; reason?: undefined }
  | { reason: string; elementTypeName?: undefined; slotCount?: undefined };

function resolveLocatedShape(
  type: TypeReference,
  ast: CompilationUnit,
): LocatedShape {
  const pointer = {
    reason:
      "a pointer or reference holds an address of this program, which has no place in the process image",
  };
  if (
    (type.referenceKind ?? "none") !== "none" ||
    (type.elementReferenceChain?.length ?? 0) > 0
  ) {
    return pointer;
  }
  // A variable-length array carries no bounds anywhere — the AST builder
  // records only its rank, in the synthetic `__VLA_<rank>_<T>` name — so
  // `resolveArrayShape` cannot see it and it would otherwise fall through to
  // the scalar branch and be reported as an incompatible type named
  // `__VLA_1D_WORD`. Catch it here so the message says what is actually wrong.
  if (type.name.toUpperCase().startsWith("__VLA_")) {
    return {
      reason: `its length is not known at compile time. A located array needs constant bounds, because each element is bound to a fixed address before the program runs`,
    };
  }

  const shape: ArrayShape | undefined = resolveArrayShape(type, ast);
  if (!shape) {
    // Not an array: the declaration is the slot, and its own type is what
    // has to fit the size class.
    return { elementTypeName: type.name, slotCount: 1 };
  }

  if (shape.dims.length !== 1) {
    return {
      reason: `a ${shape.dims.length}-dimensional array has no single linear run of addresses to occupy. Declare it unlocated, or use a one-dimensional array`,
    };
  }

  const dim = shape.dims[0];
  if (!dim) {
    // `ARRAY [*]` or a bound that isn't a compile-time constant. The runtime
    // binds each element to a fixed address, so the count has to be known
    // when the descriptor table is emitted -- not when the program runs.
    return {
      reason: `its length is not known at compile time. A located array needs constant bounds, because each element is bound to a fixed address before the program runs`,
    };
  }

  if (shape.elementIsReference === true) return pointer;

  const slotCount = arrayDimSize(dim);
  if (slotCount === undefined) {
    return { reason: `its declared bounds are empty` };
  }

  return { elementTypeName: shape.elementTypeName, slotCount };
}

/** Operator keywords the standard function table lists, which are no names. */
const OPERATOR_KEYWORD_NAMES: ReadonlySet<string> = new Set([
  "NOT",
  "AND",
  "OR",
  "XOR",
  "MOD",
]);

// =============================================================================
// Analysis Result
// =============================================================================

/**
 * Result of semantic analysis.
 */
export interface SemanticAnalysisResult {
  /** Whether analysis was successful (no errors) */
  success: boolean;

  /** Symbol tables built during analysis */
  symbolTables: SymbolTables;

  /** True when a pass threw: the symbol tables and annotations may be incomplete. */
  passFailed?: boolean;

  /** The error that reports the pass that threw, when one did. */
  failure?: CompileError;

  /** The errors the type checker (pass 2) reported. */
  typeErrors?: ReadonlySet<CompileError>;

  /** Errors found during analysis */
  errors: CompileError[];

  /** Warnings found during analysis */
  warnings: CompileError[];
}

// =============================================================================
// Semantic Analyzer
// =============================================================================

/**
 * Semantic analyzer for IEC 61131-3 programs.
 *
 * Performs the following passes:
 * 1. Symbol table building - Index all declarations
 * 2. Type checking - Verify type correctness
 * 3. Semantic validation - Check IEC semantic rules
 */
/**
 * Why an `AT` operand cannot be compiled, in the words the user needs.
 *
 * Every place that reads an `AT` operand — POU-local `VAR`, top-level
 * `VAR_GLOBAL`, `CONFIGURATION VAR_GLOBAL` — reaches the same two dead ends, so
 * the wording lives here rather than three times over. An alias reported as an
 * "invalid address format" sends the user looking for a typo in something that
 * is spelled correctly, and that is exactly what happened in the CONFIGURATION
 * path while the POU path had already been taught better.
 */
export function unusableAddressMessage(decl: VarDeclaration): string {
  if (decl.addressKind === "alias") {
    // The parser accepts `AT Motor_Start` so the OpenPLC Editor can read its own
    // declarations with this parser. A compile is a different matter: an alias
    // names an I/O channel the editor knows about and the compiler does not, so
    // it has to have been resolved to a real address before we get here.
    return (
      `'${decl.address}' is an I/O alias, not an address, and it was not resolved before compiling. ` +
      `Check that '${decl.address}' still names a channel in the device configuration; ` +
      `a variable bound to an alias that no longer exists is left unlocated.`
    );
  }
  return invalidAddressMessage(decl.address ?? "");
}

/**
 * Information about a located variable for validation.
 */
interface LocatedVarInfo {
  name: string;
  address: string;
  parsed: ParsedAddress;
  typeName: string;
  /** "configuration" covers CONFIGURATION VAR_GLOBAL ... AT. Those live in
   *  ast.configurations[].varBlocks rather than ast.globalVarBlocks, so they are
   *  gathered during validation (collectConfigurationLocatedVars) instead of
   *  during symbol building. */
  scopeType: "program" | "function" | "functionBlock" | "configuration";
  scopeName: string;
  /** The METHOD of `scopeName` that declares it. */
  methodName?: string;
  declaration: VarDeclaration;
}

/**
 * Context for undeclared variable checking within a POU scope.
 */
interface UndeclaredVarContext {
  functionName?: string;
  fbName?: string;
  /** The PROGRAM whose body or method is walked. */
  programName?: string;
  methodName?: string;
  propertyName?: string;
  /** The body's POU, when it has no result: its own name is no variable there. */
  valueless?: "FUNCTION" | "METHOD" | "ACTION";
  /** Test bodies only (the type checker never sees them): report a CONTINUE outside a loop. */
  checkContinue?: boolean;
  /** Loops enclosing the statements being walked. */
  loopDepth?: number;
  /** The default of a TYPE or of a STRUCT field, which the type checker does not walk for calls. */
  typeDefault?: boolean;
}

/**
 * Upper-cased names of the VAR_GLOBAL CONSTANTs of `ast`: top-level, of a
 * global list, and of a CONFIGURATION or its RESOURCEs.
 */
function constantGlobalNames(ast: CompilationUnit): Set<string> {
  const constants = new Set<string>();
  // A name declared twice (in one place, or in two of them) is refused as such
  const duplicated = new Set<string>();
  const declaredIn = new Map<string, number>();
  const containers = [
    ast.globalVarBlocks,
    ...ast.configurations.map((c) => c.varBlocks),
  ];
  containers.forEach((blocks, i) => {
    for (const block of blocks) {
      if (block.blockType !== "VAR_GLOBAL") continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const upper = name.toUpperCase();
          if (declaredIn.has(upper)) duplicated.add(upper);
          declaredIn.set(upper, i);
          if (block.isConstant) constants.add(upper);
        }
      }
    }
  });
  for (const name of duplicated) constants.delete(name);
  return constants;
}

/** Bit width of each IEC bit-string type, for its typed literals. */
const BIT_STRING_BITS: Readonly<Record<string, number>> = {
  BYTE: 8,
  WORD: 16,
  DWORD: 32,
  LWORD: 64,
};

const U32_MAX = 4294967295n;

/**
 * Why a TIME, DATE, TOD or DT literal does not fit its 32-bit type (TIME:
 * 0 to T#49d17h2m47s295ms in whole ms; DATE and DT: 1970-01-01 to
 * 2106-02-07-06:28:15; TOD: below 24 h); undefined when it fits or is no
 * such literal.
 */
function temporal32LiteralRefusal(
  literal: LiteralExpression,
): string | undefined {
  const raw = literal.rawValue;
  switch (literal.literalType) {
    case "TIME": {
      const ns = exactTimeLiteralNanoseconds(raw);
      if (ns < 0n) {
        return `TIME literal '${raw}' is negative; a TIME holds T#0ms to T#49d17h2m47s295ms (an LTIME can be negative)`;
      }
      if (ns % 1000000n !== 0n) {
        return `TIME literal '${raw}' has a part below a millisecond, which a TIME cannot hold; use an LTIME literal (LTIME#...)`;
      }
      return ns / 1000000n > U32_MAX
        ? `TIME literal '${raw}' is outside the TIME range (T#0ms to T#49d17h2m47s295ms)`
        : undefined;
    }
    case "DATE": {
      const s = parseDateLiteralToDays(String(literal.value)) * 86400n;
      if (s < 0n) {
        return `DATE literal '${raw}': a DATE before 1970-01-01 is out of range for a 32-bit DATE (D#1970-01-01 to D#2106-02-07); use LDATE`;
      }
      return s > U32_MAX
        ? `DATE literal '${raw}' is outside the DATE range (D#1970-01-01 to D#2106-02-07)`
        : undefined;
    }
    case "DATE_AND_TIME": {
      const ns = parseDtLiteralToNs(String(literal.value));
      if (ns < 0n) {
        return `DT literal '${raw}': a DT before 1970-01-01 is out of range for a 32-bit DT (DT#1970-01-01-00:00:00 to DT#2106-02-07-06:28:15); use LDT`;
      }
      return ns / 1000000000n > U32_MAX
        ? `DT literal '${raw}' is outside the DT range (DT#1970-01-01-00:00:00 to DT#2106-02-07-06:28:15)`
        : undefined;
    }
    case "TIME_OF_DAY":
      return parseTodLiteralToNs(String(literal.value)) >= 86400000000000n
        ? `TOD literal '${raw}' is outside the TOD range (TOD#00:00:00 to TOD#23:59:59.999)`
        : undefined;
    default:
      return undefined;
  }
}

/** The days of a month (1 to 12) of the Gregorian calendar. */
function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Why a date or time of day literal names no moment (`D#2024-02-30`, `TOD#01:99:00`). */
function missingMomentRefusal(literal: LiteralExpression): string | undefined {
  const label = {
    DATE: "DATE",
    LDATE: "LDATE",
    TIME_OF_DAY: "TOD",
    LTIME_OF_DAY: "LTOD",
    DATE_AND_TIME: "DT",
    LDATE_AND_TIME: "LDT",
  }[literal.literalType as string];
  const fields = /#(?:(\d+)-(\d+)-(\d+))?-?(?:(\d+):(\d+)(?::(\d+))?)?/.exec(
    literal.rawValue,
  );
  if (label === undefined || fields === null) return undefined;
  const [year, month, day, hour, minute, second] = fields
    .slice(1)
    .map((f: string | undefined) => (f === undefined ? undefined : Number(f)));
  const refuse = (why: string): string =>
    `${label} literal '${literal.rawValue}' does not exist: ${why}`;
  if (year !== undefined && month !== undefined && day !== undefined) {
    if (month < 1 || month > 12) return refuse(`there is no month ${month}`);
    const days = daysInMonth(year, month);
    if (day < 1 || day > days) {
      return refuse(`that month has the days 1 to ${days}`);
    }
  }
  if ((hour ?? 0) > 23) return refuse("the hours are 0 to 23");
  if ((minute ?? 0) > 59) return refuse("the minutes are 0 to 59");
  if ((second ?? 0) > 59) return refuse("the seconds are 0 to 59");
  return undefined;
}

/** The units of a duration, from the largest, with how many of each make one of the next larger. */
const DURATION_UNITS: ReadonlyArray<readonly [string, number]> = [
  ["d", Infinity],
  ["h", 24],
  ["m", 60],
  ["s", 60],
  ["ms", 1000],
  ["us", 1000],
  ["ns", 1000],
];

/** The parts of a TIME or LTIME literal: each number with the place of its unit in DURATION_UNITS. */
function durationParts(
  literal: LiteralExpression,
): Array<{ whole: number; fraction: boolean; unit: number }> {
  if (literal.literalType !== "TIME" && literal.literalType !== "LTIME") {
    return [];
  }
  const parts = literal.rawValue
    .replace(/_/g, "")
    .matchAll(/(\d+)(\.\d+)?(ms|us|ns|d|h|m|s)/gi);
  return [...parts].map((m) => ({
    whole: Number(m[1]),
    fraction: m[2] !== undefined,
    unit: DURATION_UNITS.findIndex(([u]) => u === m[3]!.toLowerCase()),
  }));
}

/** Why the units of a duration literal are not Ed. 3's Duration: falling, each once, a fraction in the last. */
function durationUnitsRefusal(
  literal: LiteralExpression,
  features: ReadonlySet<string>,
): string | undefined {
  const parts = durationParts(literal);
  const start = `Duration literal '${literal.rawValue}'`;
  if (parts.some((p, i) => i > 0 && p.unit <= parts[i - 1]!.unit)) {
    return `${start}: its units come in the order d, h, m, s, ms, us, ns, each once`;
  }
  return !hasFeature(features, FEATURES.duration_unit_fractions) &&
    parts.slice(0, -1).some((p) => p.fraction)
    ? `${start}: a fraction before the last unit needs the feature duration_unit_fractions`
    : undefined;
}

/** What is wrong with a duration literal whose unit after the first overflows (`T#1h90m`). */
function durationOverflow(literal: LiteralExpression): string | undefined {
  const parts = durationParts(literal);
  for (const { whole, unit } of parts.slice(1)) {
    const [name, limit] = DURATION_UNITS[unit]!;
    if (whole < limit) continue;
    return `Duration literal '${literal.rawValue}': ${whole}${name} is 1${DURATION_UNITS[unit - 1]![0]} or more; only the first unit may overflow`;
  }
  return undefined;
}

/** Fraction digits each date and time literal type holds: TOD ms, DT s, LTOD and LDT ns. */
const TEMPORAL_FRACTION_DIGITS: Readonly<
  Record<string, [string, number, string]>
> = {
  TIME_OF_DAY: ["TOD", 3, "a millisecond"],
  DATE_AND_TIME: ["DT", 0, "a second"],
  LTIME_OF_DAY: ["LTOD", 9, "a nanosecond"],
  LDATE_AND_TIME: ["LDT", 9, "a nanosecond"],
};

/** `diagnostics` without a message repeated at one place (`[100(-1)]`: each copy of the value has its own). */
function oncePerPlace(diagnostics: readonly CompileError[]): CompileError[] {
  const seen = new Set<string>();
  return diagnostics.filter((d) => {
    const key = `${d.file ?? ""}:${d.line}:${d.column}:${d.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The start of the diagnostic for a TOD, DT, LTOD or LDT literal with a
 * non-zero digit below its type's resolution (`TOD#12:00:00.1234`,
 * `DT#2020-01-01-00:00:00.5`); undefined when it has none.
 */
function droppedFractionDigits(literal: LiteralExpression): string | undefined {
  const unit = TEMPORAL_FRACTION_DIGITS[literal.literalType];
  if (unit === undefined) return undefined;
  const frac = /\.(\d+)$/.exec(literal.rawValue.replace(/_/g, ""))?.[1];
  if (frac === undefined || !/[1-9]/.test(frac.slice(unit[1]))) {
    return undefined;
  }
  return `${unit[0]} literal '${literal.rawValue}' has digits below ${unit[2]}, the ${unit[0]} resolution`;
}

/** The error for THIS or SUPER in a POU without instances. */
function outsideBlockMessage(name: string): string {
  return `${name} exists only in a FUNCTION_BLOCK, which has instances`;
}

/** Where a METHOD differs from the one it stands for. */
interface SignatureMismatch {
  detail: string;
  /** The parameters compared alike before it. */
  parameter: number;
  /** The feature differing_signatures accepts it. */
  acceptedDiffering?: boolean;
  /** Only a VAR_OUTPUT for a VAR_IN_OUT, or the reverse. */
  sectionOnly?: true;
}

/** Where `e` is reported. */
function placeOf(e: CompileError): string {
  return `${e.file ?? ""}:${e.line}:${e.column}`;
}

/** The line and METHOD of a refused non-public call, which two checks report at different columns. */
function hiddenCallOf(e: CompileError): string | undefined {
  const call = /^Cannot call (?:PRIVATE|PROTECTED) method '[^']*'/.exec(
    e.message,
  )?.[0];
  return call === undefined
    ? undefined
    : `${e.file ?? ""}:${e.line}:${call.toUpperCase()}`;
}

/** The declaration block a library's variable or parameter `symbol` stands in. */
function symbolVarBlock(symbol: VariableSymbol): VarBlock[] {
  if (symbol.declaration?.type === undefined) return [];
  return [
    {
      kind: "VarBlock",
      sourceSpan: symbol.declaration.sourceSpan,
      blockType: symbol.isInput
        ? "VAR_INPUT"
        : symbol.isInOut
          ? "VAR_IN_OUT"
          : symbol.isOutput
            ? "VAR_OUTPUT"
            : "VAR",
      isConstant: false,
      isRetain: false,
      isNonRetain: false,
      declarations: [symbol.declaration],
    },
  ];
}

export class SemanticAnalyzer {
  private symbolTables: SymbolTables;
  private typeChecker: TypeChecker;
  private stdRegistry = new StdFunctionRegistry();
  private enumMemberMap: Map<string, EnumMemberEntry> = new Map();
  /** The unit validateUndeclaredVariables checks, for the types a SIZEOF operand names. */
  private undeclaredUnit: CompilationUnit | undefined;
  /** Uppercase names of the TYPEs hoisted from the test file being analyzed. */
  private testTypeNames = new Set<string>();
  /** The unit being checked holds an `{external}` block (inline C++). */
  private hasExternalCode = false;
  private errors: CompileError[] = [];
  private warnings: CompileError[] = [];

  /** Global variable lists of the unit being analyzed (see global-lists.ts). */
  private globalLists: GlobalLists | undefined;
  /** Internal name of a renamed or aliased list global → `LIST.NAME`. */
  private globalListDisplayNames = new Map<string, string>();
  /** Internal `LIST__NAME` identifiers of qualified-only globals. */
  private qualifiedOnlyInternalNames = new Set<string>();
  /** Type names reported undefined: `T.M` of one is not also an undeclared `T`. */
  private undefinedTypes = new Set<string>();
  /** Names a reported global-list error left unresolved: not reported again as undeclared. */
  private listRefused = new WeakSet<object>();
  /** Global-list diagnostics whose text is final (see displayGlobalListNames). */
  private verbatimDiagnostics = new WeakSet<CompileError>();

  /** Spans of the INTERFACEs a library declares: its forms need no feature of the program. */
  private librarySpans = new WeakSet<object>();

  /** Track all located variables for duplicate detection */
  private locatedVars: LocatedVarInfo[] = [];
  /** `PRG_A.x` uses that reach a program from another POU with program_methods on. */
  private reachedMemberNodes = new Set<VariableExpression>();

  /** Language features enabled for this analysis (the dialect's, or the default set). */
  readonly features: ReadonlySet<string>;

  /** A dialect profile other than the default set is selected. */
  private profileSelected(): boolean {
    const id = (this.options.dialect ?? this.testFileDialect)?.id ?? null;
    return id !== null && id !== DEFAULT_PROFILE.id;
  }

  /** Default `VAR` members of source blocks are externally accessible. */
  private defaultVarExternalAccess(): boolean {
    return (
      this.options.strict !== true &&
      hasFeature(this.features, FEATURES.default_var_external_access)
    );
  }

  constructor(
    private readonly options: {
      strict?: boolean;
      /** Who compiles, for the INTERNAL members of libraries. */
      internalAccess?: InternalAccess;
      features?: ReadonlySet<string>;
      dialect?: ResolvedDialect;
      /** The source texts by file: a warning spells a name as written there. */
      sources?: ReadonlyMap<string, string>;
    } = {},
  ) {
    this.features =
      options.features ?? options.dialect?.features ?? DEFAULT_FEATURES;
    this.symbolTables = new SymbolTables();
    this.symbolTables.defaultVarExternalAccess =
      this.defaultVarExternalAccess();
    this.typeChecker = new TypeChecker(
      this.symbolTables,
      this.stdRegistry,
      this.options.strict === true,
      this.features,
      (feature, construct) => this.featureMessage(feature, construct),
      this.options.dialect?.id === IEC_PROFILE.id,
    );
    this.typeChecker.profileSelected = this.profileSelected();
  }

  /**
   * Analyze a compilation unit.
   * @param ast The compilation unit to analyze
   * @param existingSymbolTables Optional pre-populated symbol tables (e.g., with library symbols)
   */
  analyze(
    ast: CompilationUnit,
    existingSymbolTables?: SymbolTables,
  ): SemanticAnalysisResult {
    this.errors = [];
    this.warnings = [];
    this.locatedVars = [];
    this.failure = undefined;
    this.typeErrors = new Set();
    this.undefinedTypes.clear();

    // Use provided symbol tables (with library symbols pre-registered) or create new ones
    if (existingSymbolTables) {
      this.symbolTables = existingSymbolTables;
      this.symbolTables.defaultVarExternalAccess =
        this.defaultVarExternalAccess();
      this.typeChecker = new TypeChecker(
        this.symbolTables,
        this.stdRegistry,
        this.options.strict === true,
        this.features,
        (feature, construct) => this.featureMessage(feature, construct),
        this.options.dialect?.id === IEC_PROFILE.id,
      );
      this.typeChecker.profileSelected = this.profileSelected();
    }
    this.symbolTables.internalAccess = {
      librariesWarn: false,
      ...this.options.internalAccess,
    };

    rewriteAmbiguousRefCalls(ast, existingSymbolTables);
    if (this.iec3Rules) {
      for (const method of ast.functionBlocks.flatMap((fb) => fb.methods)) {
        if (method.defaultAccess === true) method.visibility = "PROTECTED";
      }
    }

    // Each pass runs after the errors of the ones before it, so a file's
    // errors are reported together. A pass that throws is reported, and the
    // passes that need its result are skipped; the errors found so far stay.
    let passed = true;
    if (
      this.runPass(() => this.checkDeclarations(ast)) &&
      this.runPass(() => this.checkTypes(ast))
    ) {
      // A literal an earlier error starts at is not reported again.
      passed = this.runPass(() => {
        this.markReportedLiterals(ast);
        this.validateSemantics(ast);
      });
    } else {
      passed = false;
    }
    this.literalsReported.clear();

    this.dropFollowUpErrors();
    this.dropRepeatedErrors();
    this.dropForAlterationWarnings(this.typeChecker.forAlterationSites);
    this.displayGlobalListNames(this.errors);
    this.displayGlobalListNames(this.warnings);
    displayInternalTypeNames(this.errors);
    displayInternalTypeNames(this.warnings);
    displayInlineElementTypes(this.errors);
    displayInlineElementTypes(this.warnings);
    displayInlineTypes([...this.errors, ...this.warnings], ast.types);

    return {
      success: this.errors.length === 0,
      symbolTables: this.symbolTables,
      ...(passed ? {} : { passFailed: true }),
      ...(this.failure !== undefined ? { failure: this.failure } : {}),
      typeErrors: this.typeErrors,
      errors: this.errors,
      warnings: this.warnings,
    };
  }

  /** Run one pass; a throw is reported as an error. False when it threw. */
  private runPass(pass: () => void): boolean {
    try {
      pass();
      return true;
    } catch (e) {
      this.addError(
        `Semantic analysis failed: ${e instanceof Error ? e.message : String(e)}`,
        0,
        0,
      );
      this.failure = this.errors[this.errors.length - 1];
      return false;
    }
  }

  /** The error of the pass that threw in this analysis, if one did. */
  private failure: CompileError | undefined;
  /** The errors pass 2 reported in this analysis. */
  private typeErrors = new Set<CompileError>();

  /**
   * Pass 1: the declaration-level rules and the symbol tables, global lists
   * first (they may rename globals). Each refusal here is located.
   */
  private checkDeclarations(ast: CompilationUnit): void {
    for (const itf of ast.interfaces) {
      if (itf.library === undefined) continue;
      walkAST(itf, (node) => {
        this.librarySpans.add(node.sourceSpan);
      });
    }
    this.validateKeywordNameFeatureNames(
      unitDeclaredNames({
        ...ast,
        interfaces: ast.interfaces.filter((i) => i.library === undefined),
      }),
    );
    // A refused EXTENDS is located; the STRUCT is still flattened, so its
    // members resolve. Flattening precedes the symbol tables.
    this.validateStructExtendsFeature(ast);
    this.validateConfigurationGlobalNames(ast);
    this.validateTypeColonFeature(ast);
    this.flattenStructTypes(ast);
    refuseCircularExtends(ast, (message, span) =>
      this.addError(message, span.startLine, span.startCol, span.file),
    );
    this.validateStructMembers(ast);
    this.validateUnions(ast);
    this.applyFbInitFeature(ast);

    // Pass 1: Build symbol tables (global lists first: they may rename globals)
    this.globalListDisplayNames.clear();
    // A method local renamed by lowerProgramSelfMembers shows as written.
    for (const prog of ast.programs) {
      for (const method of prog.methods) {
        for (const r of method.renamedLocals ?? []) {
          this.globalListDisplayNames.set(r.internal.toUpperCase(), r.name);
        }
      }
    }
    this.prepareGlobalLists(ast);
    this.qualifiedOnlyInternalNames.clear();
    for (const block of ast.globalVarBlocks) {
      if (block.qualifiedOnly !== true) continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          this.qualifiedOnlyInternalNames.add(name.toUpperCase());
        }
      }
    }
    this.buildSymbolTables(ast);

    this.validateTypeReferences(ast);
    this.refuseVariableLengthStorage(ast);
    // Before type checking, so every later pass sees the unqualified form.
    this.resolveGlobalListAccess(ast);
    this.qualifyValuesNamedAsTypes(ast);
    const ilChecker = (): TypeChecker => {
      const checker = new TypeChecker(
        this.symbolTables,
        this.stdRegistry,
        false,
        this.features,
      );
      checker.useUnit(ast);
      return checker;
    };
    const ilError = (message: string, span: SourceSpan): void =>
      this.addError(message, span.startLine, span.startCol, span.file);
    lowerIlSetReset(ast, this.symbolTables, ilChecker, ilError);
    typeAccumulators(ast, this.symbolTables, ilChecker, ilError);
    this.validateProgramMethodFeature(ast);
    this.validateInterfaceProperties(ast);
    this.validateVendorFormFeatures(ast);
    this.warnIec3Forms(ast);
    this.validatePostfixEnumBases(ast);
    this.validateConfigurationGlobalsHoldNoFB(ast);
    this.validateNoGlobalPrograms(ast);
    this.refuseNestedProgramArrays(ast.types, ast);
    this.validateDeclaredEno(ast);
    this.warnMisplacedEnEno(ast);
    this.warnStatementLabels(ast);
    this.validateInheritedRedeclarations(ast);
    this.recordMemberNameCollisions(ast);
    this.validateMethodCppNames(ast);
    // FB_exit is a vendor finalizer: only __DELETE runs it, with the feature fb_exit
    const exits = hasFeature(this.features, FEATURES.fb_exit);
    for (const fb of ast.functionBlocks) {
      for (const m of fb.methods) {
        if (m.fromAction === true || m.name.toUpperCase() !== FB_EXIT) continue;
        const at = m.nameSpan ?? m.sourceSpan;
        this.addWarning(
          exits
            ? `FB_exit of '${fb.name}' runs only when __DELETE frees an instance: no other instance is torn down`
            : `FB_exit of '${fb.name}' is never called: an instance is not torn down`,
          at.startLine,
          at.startCol,
          at.file,
        );
      }
    }
    if (exits) {
      checkFbExitSignatures(ast, (message, span) =>
        this.addError(message, span.startLine, span.startCol, span.file),
      );
    }
    validateEmptyInitParentheses(
      ast,
      symbolTableFbInitLookup(this.symbolTables),
      (message, span) =>
        this.addError(message, span.startLine, span.startCol, span.file),
    );
    if (hasFeature(this.features, FEATURES.fb_init)) {
      validateFbInitArguments(
        ast,
        symbolTableFbInitLookup(this.symbolTables),
        (message, span) =>
          this.addError(message, span.startLine, span.startCol, span.file),
        (message, span) =>
          this.addWarning(message, span.startLine, span.startCol, span.file),
      );
    } else {
      warnLibraryFbInitOff(ast, this.symbolTables, (message, span) =>
        this.addWarning(message, span.startLine, span.startCol, span.file),
      );
    }
    if (this.options.strict === true) this.validateReservedNames(ast);
  }

  /**
   * Pass 2: type checking. A name an earlier pass refused resolves to
   * nothing here, so it adds no error of its own.
   */
  private checkTypes(ast: CompilationUnit): void {
    this.typeChecker.nameLocator =
      this.options.sources !== undefined
        ? sourceNameLocator(this.options.sources)
        : undefined;
    this.typeChecker.forAlterationSites.clear();
    this.typeChecker.useUnit(ast);
    this.typeChecker.listShapeCheck = this.listShapeCheck(ast);
    // Each TYPE default once: every declaration, result and padding shares it
    for (const t of ast.types) {
      if (t.defaultValue !== undefined) {
        this.settleEnumMembers(t.defaultValue, t.name, ast);
      }
    }
    this.typeChecker.classifyInitializers(ast);
    this.validateInitializerShapes(ast);
    completePartialInitializers(ast, (owner, member) =>
      this.typeChecker.initializedMemberType(owner, member),
    );
    foldStructPadding(ast);
    shareInheritedDefaults(ast);
    this.typeChecker.storedLists.length = 0;
    const typeResult = this.typeChecker.check(ast);
    for (const e of typeResult.errors) this.typeErrors.add(e);
    this.errors.push(...typeResult.errors);
    this.warnings.push(...oncePerPlace(typeResult.warnings));
    this.validateSubrangeInitialValues(
      ast,
      undefined,
      this.typeChecker.storedLists,
    );
  }

  /**
   * A type checker error that follows from another (TypeChecker.followUpErrors)
   * is dropped beside an error at its own place (`Undeclared variable 'x'`,
   * `A value of type 'INT' has no member 'a'`) or the `Undefined type` error
   * on the line that declares its root's type (`x : NoSuch`); any other error,
   * elsewhere or in another POU, keeps it.
   */
  private dropFollowUpErrors(): void {
    this.errors = this.withoutFollowUps(
      this.errors,
      this.typeChecker.followUpErrors,
    );
  }

  /** `found` without those of `followUps` that follow from an error of `found` or of this analysis. */
  private withoutFollowUps(
    found: CompileError[],
    followUps: TypeChecker["followUpErrors"],
  ): CompileError[] {
    if (followUps.size === 0) return found;
    const others = [...this.errors, ...found].filter((e) => !followUps.has(e));
    const places = new Set(others.map(placeOf));
    const undefinedTypes = new Set(
      others
        .map((e) => {
          const name = /^Undefined type '([^']*)'/.exec(e.message)?.[1];
          return name === undefined
            ? undefined
            : `${e.file ?? ""}:${e.line}:${name.toUpperCase()}`;
        })
        .filter((k): k is string => k !== undefined),
    );
    return found.filter((e) => {
      if (!followUps.has(e)) return true;
      if (places.has(placeOf(e))) return false;
      const cause = followUps.get(e);
      return (
        cause === undefined ||
        !undefinedTypes.has(
          `${cause.file ?? ""}:${cause.line}:${cause.typeName.toUpperCase()}`,
        )
      );
    });
  }

  /**
   * A FOR control variable alteration the type check reports as an error, at
   * one of `sites`, has no Ed. 3 warning beside it.
   */
  private dropForAlterationWarnings(sites: ReadonlySet<string>): void {
    if (sites.size === 0) return;
    this.warnings = this.warnings.filter(
      (w) =>
        !w.message.startsWith(
          "IEC 61131-3 Ed. 3 does not allow the FOR control variable",
        ) || !sites.has(placeOf(w)),
    );
  }

  /** Two passes may find the same error (`ADR(3)`): it is reported once. */
  private dropRepeatedErrors(): void {
    const seen = new Set<string>();
    const place = (e: CompileError): string =>
      `${e.file ?? ""}:${e.line}:${e.column}`;
    const told = new Set(
      this.errors.filter((e) => !this.typeNameErrors.has(e)).map(place),
    );
    this.errors = this.errors.filter((e) => {
      if (this.typeNameErrors.has(e) && told.has(place(e))) return false;
      const key = `${e.file ?? ""}:${e.line}:${e.column}:${e.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /**
   * A METHOD a block or interface declares under its own name is renamed in
   * C++ (method-mangling.ts), and so is its slot; a library's METHOD keeps the
   * C++ name its archive records. Refused: such a METHOD in a slot a library
   * declares, since neither name builds; so is one a renamed member's C++
   * name takes there (ast.methodNameCollisions).
   */
  private validateMethodCppNames(ast: CompilationUnit): void {
    const { locals, libraryInterfaces } = astMethodOwners(ast);
    // A block named like a runtime function is emitted as NAME_ (pou-naming.ts)
    const classCppName = (name: string): string =>
      RUNTIME_NAMESPACE_NAMES.has(name.toUpperCase()) ? `${name}_` : name;
    const renaming = new MethodRenaming(
      locals,
      (upper, from) => {
        const itf = libraryInterfaces.get(upper);
        if (itf !== undefined) return itf;
        const fromLibrary =
          from?.library === true ? from.baseLibrary : undefined;
        const sym =
          (fromLibrary !== undefined
            ? this.symbolTables.lookupLibraryFunctionBlock(fromLibrary, upper)
            : undefined) ?? this.symbolTables.lookupFunctionBlock(upper);
        if (sym?.libraryName === undefined) return undefined;
        const decl = sym.declaration;
        return {
          name: decl.name,
          library: true,
          methods: sym.libraryMethods?.() ?? [],
          ...(decl.extends !== undefined ? { extends: decl.extends } : {}),
          bases: [
            ...(decl.extends !== undefined ? [decl.extends] : []),
            ...(decl.implements ?? []),
          ],
          libraryName: sym.libraryName,
          ...(sym.libraryBaseLibrary !== undefined
            ? { baseLibrary: sym.libraryBaseLibrary }
            : {}),
        };
      },
      undefined,
      classCppName,
      ast.methodNameCollisions,
    );
    const isUserDefinedType = this.userDefinedTypeTest(ast);
    for (const conflict of renaming.conflicts()) {
      const ownerUpper = conflict.owner.name.toUpperCase();
      const methodUpper = conflict.method.toUpperCase();
      const decl =
        blockNamed(ast, ownerUpper) ??
        ast.interfaces.find(
          (i) =>
            i.name.toUpperCase() === ownerUpper ||
            i.aliases?.some((alias) => alias.toUpperCase() === ownerUpper) ===
              true,
        );
      const own = declarationNamed(decl?.methods, methodUpper);
      if (decl === undefined) continue;
      const hidesType =
        conflict.memberCollision === true && isUserDefinedType(methodUpper);
      if (own === undefined && !hidesType) continue;
      const at = own?.nameSpan ?? own?.sourceSpan ?? decl.sourceSpan;
      const libraryName =
        conflict.libraryOwner === undefined
          ? undefined
          : this.symbolTables.lookupFunctionBlock(conflict.libraryOwner)
              ?.libraryName;
      const declarer =
        libraryName === undefined
          ? `a library's '${conflict.libraryOwner}'`
          : `'${conflict.libraryOwner}' of library ${libraryName}`;
      this.addError(
        hidesType
          ? `METHOD '${conflict.method}' of ${declarer} hides the type of its name, which '${decl.name}' uses, in C++; rename the type, or use it outside '${decl.name}'`
          : conflict.memberCollision === true
            ? `METHOD '${conflict.method}' of '${decl.name}' has the C++ name a renamed member of '${decl.name}' takes, and cannot be renamed: ${declarer} declares it under that name; rename the member or the METHOD`
            : `METHOD '${conflict.method}' of '${decl.name}' is named like its block, which C++ cannot build, and cannot be renamed: ${declarer} declares it under that name`,
        at.startLine,
        at.startCol,
        at.file,
      );
    }
  }

  /** Whether a name is a TYPE, block, interface or PROGRAM of `ast` or a library. */
  private userDefinedTypeTest(
    ast: CompilationUnit,
  ): (typeName: string) => boolean {
    const userTypes = userDefinedTypeNames(ast);
    return (typeName) => {
      const upper = typeName.toUpperCase();
      if (isElementaryType(upper)) return false;
      return (
        userTypes.has(upper) ||
        this.symbolTables.lookupType(upper) !== undefined ||
        this.symbolTables.lookupFunctionBlock(upper) !== undefined
      );
    };
  }

  /**
   * The member names written as another member's renamed C++ name, which
   * every emitter renames in turn (memberNameCollisions, member-mangling.ts).
   */
  private recordMemberNameCollisions(ast: CompilationUnit): void {
    const isUserDefinedType = this.userDefinedTypeTest(ast);
    const renamedMethods = new Map<string, Set<string>>();
    const hidingMethods = new Map<string, Set<string>>();
    const collisions = memberNameCollisions(
      ast,
      isUserDefinedType,
      (upper, fromLibrary) => {
        const sym =
          (fromLibrary === undefined
            ? undefined
            : this.symbolTables.lookupLibraryFunctionBlock(
                fromLibrary,
                upper,
              )) ?? this.symbolTables.lookupFunctionBlock(upper);
        if (sym?.libraryName === undefined) return undefined;
        return {
          members: [
            ...sym.inputs,
            ...sym.outputs,
            ...sym.inouts,
            ...sym.locals,
            ...(sym.temps ?? []),
          ].map((v) => ({ name: v.name, cppName: v.cppName })),
          methods: (sym.libraryMethods?.() ?? []).map((m) => ({
            name: m.name,
            cppName: m.cppName,
          })),
          extends: sym.declaration.extends,
          ...(sym.libraryBaseLibrary !== undefined
            ? { baseLibrary: sym.libraryBaseLibrary }
            : {}),
        };
      },
      renamedMethods,
      hidingMethods,
    );
    if (hidingMethods.size > 0) {
      ast.methodsHidingTypes = Object.fromEntries(
        [...hidingMethods].map(([owner, names]) => [owner, [...names]]),
      );
    } else {
      delete ast.methodsHidingTypes;
    }
    if (renamedMethods.size > 0) {
      ast.methodNameCollisions = Object.fromEntries(
        [...renamedMethods].map(([owner, names]) => [owner, [...names]]),
      );
    } else {
      delete ast.methodNameCollisions;
    }
    if (collisions.size > 0) {
      ast.memberNameCollisions = Object.fromEntries(
        [...collisions].map(([scope, names]) => [scope, [...names]]),
      );
    } else {
      delete ast.memberNameCollisions;
    }
  }

  /**
   * A variable of a FUNCTION_BLOCK named like one it inherits (from any base,
   * user or library) hides the inherited one: a warning, an error under iec-3
   * and --strict. A VAR_TEMP is a member of the block's class too, so it hides
   * one as well. A VAR_EXTERNAL names a global, not a member, and EN/ENO are
   * the block's own pins (see validateDeclaredEno): both are left alone.
   */
  private validateInheritedRedeclarations(ast: CompilationUnit): void {
    const strict = this.iec3Rules || this.options.strict === true;
    for (const fb of ast.functionBlocks) {
      if (fb.extends === undefined) continue;
      /** Upper-cased inherited name → the block declaring it (nearest first). */
      const inherited = new Map<string, string>();
      /** Those a base does not keep PRIVATE. */
      const passedOn = new Map<string, string>();
      const visited = new Set<FunctionBlockSymbol>();
      const own = this.symbolTables.lookupFunctionBlock(fb.name);
      if (own !== undefined) visited.add(own);
      let sym = this.symbolTables.lookupFunctionBlock(fb.extends);
      while (sym !== undefined && !visited.has(sym)) {
        visited.add(sym);
        const names =
          sym.libraryName !== undefined
            ? [
                ...sym.inputs,
                ...sym.outputs,
                ...sym.inouts,
                ...sym.locals,
                ...(sym.temps ?? []),
              ].map((v) => v.name)
            : sym.declaration.varBlocks
                .filter((b) => b.blockType !== "VAR_EXTERNAL")
                .flatMap((b) => b.declarations.flatMap((d) => d.names));
        for (const n of names) {
          const upper = n.toUpperCase();
          if (!inherited.has(upper)) {
            inherited.set(upper, sym.declaration.name);
          }
          const isPrivate =
            ownLibraryVariable(sym, upper)?.access === "PRIVATE" ||
            sym.declaration.varBlocks.some(
              (b) =>
                b.access?.[0] === "PRIVATE" &&
                b.declarations.some((d) =>
                  d.names.some((x) => x.toUpperCase() === upper),
                ),
            );
          if (!isPrivate && !passedOn.has(upper)) {
            passedOn.set(upper, sym.declaration.name);
          }
        }
        sym = this.symbolTables.lookupFunctionBlockBase(sym);
      }
      if (inherited.size === 0) continue;
      this.reportOopProblems(inheritedVariableClashes(fb, passedOn));
      for (const vb of fb.varBlocks) {
        if (vb.blockType === "VAR_EXTERNAL") continue;
        for (const decl of vb.declarations) {
          decl.names.forEach((n, i) => {
            const upper = n.toUpperCase();
            if (upper === "EN" || upper === "ENO") return;
            // Each block's IL body has its own state and accumulator
            if (upper.startsWith("__IL_")) return;
            const from = inherited.get(upper);
            if (from === undefined) return;
            const at = decl.nameSpans?.[i] ?? decl.sourceSpan;
            const message =
              `'${n}' of FUNCTION_BLOCK '${fb.name}' redeclares the variable '${n}' ` +
              `it inherits from '${from}', which it hides; rename one of them`;
            if (strict) {
              this.addError(
                message,
                at.startLine,
                at.startCol,
                decl.sourceSpan.file,
              );
            } else {
              this.addWarning(
                message,
                at.startLine,
                at.startCol,
                decl.sourceSpan.file,
              );
            }
          });
        }
      }
    }
  }

  /** A statement label written twice in one body, or named as a variable there. */
  private warnStatementLabels(ast: CompilationUnit): void {
    if (!hasFeature(this.features, FEATURES.statement_labels)) return;
    this.forEachPouBody(ast, (body, scope) => {
      const seen = new Set<string>();
      for (const root of body) {
        walkAST(root, (node) => {
          for (const label of node.statementLabels ?? []) {
            const upper = label.name.toUpperCase();
            const twice = seen.has(upper);
            seen.add(upper);
            const kind = scope.lookup(upper)?.kind;
            if (!twice && kind !== "variable" && kind !== "constant") continue;
            this.addWarning(
              twice
                ? `The label '${label.name}' is declared more than once in this body`
                : `The label '${label.name}' has the name of a variable`,
              label.startLine,
              label.startCol,
              label.file,
            );
          }
        });
      }
    });
  }

  /**
   * A local or VAR_OUTPUT named EN, or a VAR_INPUT or VAR_IN_OUT named ENO:
   * `EN :=` and `ENO =>` of a call reach the implicit EN and ENO, not these.
   */
  private warnMisplacedEnEno(ast: CompilationUnit): void {
    const check = (varBlocks: readonly VarBlock[]): void => {
      for (const { blockType, declarations } of varBlocks) {
        const misplaced =
          blockType === "VAR_INPUT"
            ? ["ENO"]
            : blockType === "VAR_IN_OUT"
              ? ["EN", "ENO"]
              : blockType === "VAR_EXTERNAL"
                ? []
                : ["EN"];
        for (const { names, sourceSpan: at } of declarations) {
          for (const name of names) {
            const upper = name.toUpperCase();
            if (!misplaced.includes(upper)) continue;
            this.addWarning(
              `'${name}' declared in ${blockType} is not the ${upper} of a call, which is ${upper === "EN" ? "VAR_INPUT EN" : "VAR_OUTPUT ENO"} : BOOL: '${upper} ${upper === "EN" ? ":=" : "=>"}' does not reach it`,
              at.startLine,
              at.startCol,
              at.file,
            );
          }
        }
      }
    };
    for (const pou of [...ast.functions, ...ast.programs]) check(pou.varBlocks);
    for (const fb of ast.functionBlocks) check(fb.varBlocks);
    for (const { methods } of [
      ...ast.functionBlocks,
      ...ast.interfaces,
      ...ast.programs,
    ]) {
      for (const method of methods) check(method.varBlocks);
    }
  }

  /**
   * A PROGRAM or a FUNCTION_BLOCK without a base that declares ENO declares
   * its ENO output, which must be a plain BOOL. (A derived block's ENO only
   * shadows its base's and keeps working as a variable.)
   */
  private validateDeclaredEno(ast: CompilationUnit): void {
    const blocks: Array<{
      label: string;
      name: string;
      varBlocks: readonly VarBlock[];
    }> = [
      ...ast.programs.map((p) => ({ ...p, label: "PROGRAM" })),
      ...ast.functionBlocks
        .filter((f) => f.extends === undefined)
        .map((f) => ({ ...f, label: "FUNCTION_BLOCK" })),
    ];
    for (const block of blocks) {
      for (const vb of block.varBlocks) {
        for (const decl of vb.declarations) {
          if (!decl.names.some((n) => n.toUpperCase() === "ENO")) continue;
          const t = decl.type;
          if (
            t.arrayDimensions === undefined &&
            t.referenceKind === "none" &&
            t.name.toUpperCase() === "BOOL"
          ) {
            continue;
          }
          this.addError(
            `'ENO' of ${block.label} ${block.name} must be BOOL: it is the block's ENO output`,
            decl.sourceSpan.startLine,
            decl.sourceSpan.startCol,
            decl.sourceSpan.file,
          );
        }
      }
    }
  }

  /** Report a global-list diagnostic. */
  private reportGlobalList(d: GlobalListDiagnostic): void {
    if (d.featureRefusal) {
      this.requireFeature(
        FEATURES.named_global_lists,
        `Global variable list access '${d.access}'`,
        d.span,
      );
      return;
    }
    this.addError(d.message, d.span.startLine, d.span.startCol, d.span.file);
    // It may name an internal name the program declares: keep it verbatim.
    const added = this.errors[this.errors.length - 1];
    if (added) this.verbatimDiagnostics.add(added);
  }

  /**
   * Collect the global variable lists and, with named_global_lists, rename the
   * globals two lists share (see global-lists.ts). Runs before the symbol tables.
   */
  private prepareGlobalLists(ast: CompilationUnit): void {
    const enabled = hasFeature(this.features, FEATURES.named_global_lists);
    this.globalLists = prepareGlobalLists(ast, enabled, (d) => {
      this.reportGlobalList(d);
    });
    for (const list of this.globalLists.lists.values()) {
      for (const [upper, declared] of list.variables) {
        if (
          declared.toUpperCase() !== upper &&
          !this.globalLists.clashing.has(declared)
        ) {
          this.globalListDisplayNames.set(declared, `${list.name}.${upper}`);
        }
      }
    }
  }

  /**
   * Qualify each bare enumeration value that a TYPE or FUNCTION_BLOCK shares
   * its name with (`TYPE E1 : (e0, e1)`: `i := e1` is `i := E1#e1`).
   */
  private qualifyValuesNamedAsTypes(ast: CompilationUnit): void {
    const globalScope = this.symbolTables.globalScope;
    const owners = new Map<string, string>();
    for (const [name, { typeName }] of this.enumMemberMap) {
      const kind = globalScope.lookupLocal(name)?.kind;
      if (typeName !== null && (kind === "type" || kind === "functionBlock")) {
        owners.set(name, typeName);
      }
    }
    if (owners.size === 0) return;
    // A value a library's enumeration has too is its target's (settleEnumMember)
    for (const sym of globalScope.getAllSymbols()) {
      if (
        sym.kind !== "type" ||
        sym.resolvedType?.typeKind !== "enum" ||
        !globalScope.definedByLibrary(sym.name)
      ) {
        continue;
      }
      const type = sym.resolvedType as EnumType;
      for (const value of type.values) {
        const owner = owners.get(value.toUpperCase());
        if (
          owner !== undefined &&
          owner.toUpperCase() !== type.name.toUpperCase() &&
          owner.toUpperCase() !== sym.name.toUpperCase()
        ) {
          owners.delete(value.toUpperCase());
        }
      }
    }
    /** Operands that may be the type itself: `SIZEOF(E1)`. */
    const typeOperands = new Set<ASTNode>();
    const qualify = (
      roots: readonly ASTNode[],
      scope: Scope,
      ctx: UndeclaredVarContext,
    ): void => {
      for (const root of roots) {
        walkAST(root, (node) => {
          if (
            node.kind === "FunctionCallExpression" &&
            /^(X?SIZEOF|__NEW)$/i.test(
              (node as FunctionCallExpression).functionName,
            )
          ) {
            for (const arg of (node as FunctionCallExpression).arguments) {
              typeOperands.add(arg.value);
            }
            return true;
          }
          if (node.kind !== "VariableExpression" || typeOperands.has(node)) {
            return true;
          }
          const value = node as VariableExpression;
          const upper = value.name.toUpperCase();
          const owner = owners.get(upper);
          if (
            owner === undefined ||
            value.fieldAccess.length > 0 ||
            value.subscripts.length > 0 ||
            (value.accessChain?.length ?? 0) > 0 ||
            value.isDereference ||
            value.globalDot !== undefined ||
            scope.lookup(upper) !== globalScope.lookupLocal(upper) ||
            this.isContextName(upper, ctx)
          ) {
            return true;
          }
          value.fieldAccess = [value.name];
          value.accessChain = [{ kind: "field", name: value.name }];
          value.name = owner;
          value.typedLiteral = true;
          return true;
        });
      }
    };
    this.forEachPouBody(ast, qualify);
    this.forEachVarBlocks(ast, qualify);
    for (const config of ast.configurations) {
      qualify(config.varBlocks, globalScope, {});
    }
    qualify(ast.types, globalScope, {});
  }

  /**
   * Rewrite `LIST.var` access in every POU body (see global-lists.ts) and
   * report plain uses of a name two lists declare.
   */
  private resolveGlobalListAccess(ast: CompilationUnit): void {
    this.listRefused = new WeakSet();
    const lists = this.globalLists;
    const globalDots = hasFeature(
      this.features,
      FEATURES.global_scope_operator,
    );
    // A derived block may name a library's global past a base's PRIVATE member
    const always =
      globalDots || ast.functionBlocks.some((fb) => fb.extends !== undefined);
    if (!lists || (lists.lists.size === 0 && !always)) return;
    const enabled = hasFeature(this.features, FEATURES.named_global_lists);
    const report = (d: GlobalListDiagnostic): void => this.reportGlobalList(d);
    const globalScope = this.symbolTables.globalScope;
    // A renamed global's symbol shows, and completes, as `LIST.NAME`.
    for (const [internal, display] of this.globalListDisplayNames) {
      const sym = globalScope.lookupLocal(internal);
      if (sym?.kind === "variable" || sym?.kind === "constant") {
        sym.name = display;
        sym.globalList = display.slice(0, display.indexOf("."));
      }
    }
    const resolver = new GlobalListResolver(lists, enabled, report, always);
    this.listRefused = resolver.refused;
    const defineAlias = (name: string, alias: string): boolean => {
      const sym = globalScope.lookupLocal(name);
      if (sym?.kind !== "variable" && sym?.kind !== "constant") return false;
      const existing = globalScope.lookupLocal(alias);
      if (existing) {
        return (
          (existing.kind === "variable" || existing.kind === "constant") &&
          existing.globalList !== undefined &&
          existing.declaration === sym.declaration
        );
      }
      const list = alias.slice(0, alias.indexOf("__"));
      const display = `${lists.lists.get(list)?.name ?? list}.${name.toUpperCase()}`;
      globalScope.define({ ...sym, name: alias });
      const aliasSym = globalScope.lookupLocal(alias);
      if (aliasSym?.kind === "variable" || aliasSym?.kind === "constant") {
        aliasSym.name = display;
        aliasSym.globalList = display.slice(0, display.indexOf("."));
      }
      this.globalListDisplayNames.set(alias, display);
      const aliases = (sym.declaration.listAliases ??= []);
      aliases.push({ name, alias });
      return true;
    };
    const isGlobal = (name: string): boolean => {
      const kind = globalScope.lookupLocal(name.toUpperCase())?.kind;
      return kind === "variable" || kind === "constant";
    };
    const isOtherGlobal = (name: string): boolean => this.namesGlobally(name);
    const listScope = (
      scope: Scope,
      ctx: UndeclaredVarContext,
    ): GlobalListScope => ({
      resolvesOtherwise: (name): boolean => {
        const upper = name.toUpperCase();
        if (lists.enumValues.has(upper)) {
          return (
            (scope.lookup(upper) !== undefined &&
              scope.lookup(upper) !== globalScope.lookup(upper)) ||
            this.isContextName(upper, ctx) ||
            this.symbolTables.lookupType(upper) !== undefined
          );
        }
        return (
          scope.lookup(upper) !== undefined ||
          this.isContextName(upper, ctx) ||
          this.stdRegistry.isStandardFunction(name) ||
          this.enumMemberMap.has(upper)
        );
      },
      hidesGlobal: (name): boolean => {
        const upper = name.toUpperCase();
        const hit = scope.lookup(upper);
        if (hit !== globalScope.lookup(upper)) {
          return !(hit?.kind === "variable" && hit.isExternal);
        }
        return (
          this.isContextName(upper, ctx) || this.declaresMethod(upper, ctx)
        );
      },
      isGlobal,
      isOtherGlobal,
      inheritsPrivate: (name): boolean => {
        const upper = name.toUpperCase();
        return (
          scope.lookup(upper) === globalScope.lookupLocal(upper) &&
          this.inheritedPrivate(upper, ctx) !== undefined
        );
      },
      aliasPastPrivate: (name): string | undefined => {
        const fb = declarationNamed(
          ast.functionBlocks,
          ctx.fbName?.toUpperCase() ?? "",
        );
        const sym = globalScope.lookupLocal(name.toUpperCase());
        if (
          fb === undefined ||
          (sym?.kind !== "variable" && sym?.kind !== "constant")
        ) {
          return undefined;
        }
        const alias = `${name.toUpperCase()}__GLOBAL`;
        const existing = globalScope.lookupLocal(alias);
        if (existing === undefined) {
          globalScope.define({ ...sym, name: alias });
          // Messages name the global as written
          const defined = globalScope.lookupLocal(alias);
          if (defined !== undefined) defined.name = sym.name;
          this.globalListDisplayNames.set(alias, sym.name);
        } else if (
          (existing.kind !== "variable" && existing.kind !== "constant") ||
          existing.declaration !== sym.declaration
        ) {
          return undefined;
        }
        const aliases = (fb.globalAliases ??= []);
        if (!aliases.some((a) => a.alias === alias)) {
          aliases.push({ name, alias });
        }
        return alias;
      },
      pastLocal: (name): PastLocal | undefined => {
        const upper = name.toUpperCase();
        const local = scope.lookup(upper);
        // A block instance or a member's call would still be taken for the local
        if (local?.kind !== "variable") return undefined;
        if (this.symbolTables.lookupFunction(upper) !== undefined) {
          // The call would reach a METHOD of that name
          if (this.declaresMethod(upper, ctx)) return undefined;
          return this.symbolTables.lookupFunctionBlock(
            local.declaration?.type?.name ?? "",
          ) !== undefined
            ? undefined
            : { kind: "function" };
        }
        if (
          this.symbolTables.lookupType(upper)?.resolvedType?.typeKind === "enum"
        ) {
          return { kind: "enumType" };
        }
        // Undefined too for a value two enumerations have
        const type = this.enumMemberMap.get(upper)?.typeName ?? undefined;
        return type === undefined ? undefined : { kind: "enumValue", type };
      },
      defineAlias,
    });
    this.forEachPouBody(ast, (body, scope, ctx) => {
      resolver.rewriteStatements(body, listScope(scope, ctx));
    });
    this.settleOwnListNames(ast);
    // Initial values and init argument lists, in the scope that declares them.
    this.forEachVarBlocks(ast, (blocks, scope, ctx) => {
      resolver.rewriteDeclarations(blocks, listScope(scope, ctx));
    });
    for (const config of ast.configurations) {
      resolver.rewriteDeclarations(
        config.varBlocks,
        listScope(globalScope, {}),
      );
    }
    // A TYPE no POU uses may still be used by a test file
    const namedLists = hasFeature(this.features, FEATURES.named_global_lists);
    for (const type of ast.types) {
      // Without the feature `LA.K` is a library's own name, which a file may share
      if (type.defaultValue === undefined || !namedLists) continue;
      type.defaultValue = resolver.rewriteDefault(
        type.defaultValue,
        listScope(globalScope, {}),
      );
    }
    // A configuration initial value must not name a qualified-only global
    // unqualified (its bare symbol was renamed away).
    const qualifiedOnlyNames = new Map<string, string>();
    for (const list of lists.lists.values()) {
      if (list.qualifiedOnly !== true) continue;
      for (const [upper, declared] of list.variables) {
        if (declared.toUpperCase() === upper) continue;
        qualifiedOnlyNames.set(upper, list.name);
      }
    }
    if (qualifiedOnlyNames.size > 0) {
      const configDeclared = new Set<string>();
      for (const config of ast.configurations) {
        for (const block of config.varBlocks) {
          for (const decl of block.declarations) {
            for (const n of decl.names) configDeclared.add(n.toUpperCase());
          }
        }
      }
      for (const config of ast.configurations) {
        for (const block of config.varBlocks) {
          for (const decl of block.declarations) {
            const values = [
              ...(decl.initialValue !== undefined ? [decl.initialValue] : []),
              ...(decl.fbInitArguments ?? []).map((a) => a.value),
            ];
            for (const value of values) {
              walkAST(value, (node) => {
                if (node.kind !== "VariableExpression") return;
                const v = node as VariableExpression;
                if (v.globalList !== undefined) return;
                const upper = v.name.toUpperCase();
                if (
                  !qualifiedOnlyNames.has(upper) ||
                  configDeclared.has(upper) ||
                  globalScope.lookup(upper) !== undefined
                ) {
                  return;
                }
                this.addError(
                  `Undeclared variable '${v.name}'`,
                  v.sourceSpan.startLine,
                  v.sourceSpan.startCol,
                  v.sourceSpan.file,
                );
              });
            }
          }
        }
      }
    }
    // A bare internal `LIST__NAME` must not reach a qualified-only global.
    const internalNames = new Set<string>();
    for (const block of ast.globalVarBlocks) {
      if (block.blockType !== "VAR_GLOBAL" || block.qualifiedOnly !== true) {
        continue;
      }
      for (const decl of block.declarations) {
        for (const name of decl.names) internalNames.add(name.toUpperCase());
      }
    }
    if (internalNames.size > 0) {
      const reportInternal = (value: Expression | undefined): void => {
        if (value === undefined) return;
        walkAST(value, (node) => {
          if (node.kind !== "VariableExpression") return;
          const v = node as VariableExpression;
          if (v.globalList !== undefined) return;
          if (!internalNames.has(v.name.toUpperCase())) return;
          this.addError(
            `Undeclared variable '${v.name}'`,
            v.sourceSpan.startLine,
            v.sourceSpan.startCol,
            v.sourceSpan.file,
          );
        });
      };
      for (const block of ast.globalVarBlocks) {
        for (const decl of block.declarations) {
          reportInternal(decl.initialValue);
          for (const arg of decl.fbInitArguments ?? []) {
            reportInternal(arg.value);
          }
        }
      }
      for (const config of ast.configurations) {
        for (const block of config.varBlocks) {
          for (const decl of block.declarations) {
            reportInternal(decl.initialValue);
            for (const arg of decl.fbInitArguments ?? []) {
              reportInternal(arg.value);
            }
          }
        }
      }
    }
    // VAR_EXTERNAL cannot name a global two lists declare.
    const configGlobals = new Set(
      ast.configurations.flatMap((c) =>
        c.varBlocks.flatMap((b) =>
          b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
        ),
      ),
    );
    const declaredElsewhere = (name: string): boolean =>
      configGlobals.has(name.toUpperCase()) ||
      globalScope.lookupLocal(name) !== undefined;
    const pous = [...ast.programs, ...ast.functions, ...ast.functionBlocks];
    for (const pou of pous) {
      const blocks = [
        ...pou.varBlocks,
        ...("methods" in pou ? pou.methods.flatMap((m) => m.varBlocks) : []),
      ];
      for (const block of blocks) {
        if (block.blockType !== "VAR_EXTERNAL") continue;
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            resolver.checkExternal(
              name,
              decl.sourceSpan,
              declaredElsewhere(name),
            );
          }
        }
      }
    }
  }

  /**
   * In a list's declarations a name that is both one of its variables and an
   * enumeration value is the value where its target is that enumeration
   * (`m : E := Run`), and so is `E.Run` beside a variable `E`: drop the
   * `ownList` mark there.
   */
  private settleOwnListNames(ast: CompilationUnit): void {
    this.typeChecker.useUnit(ast);
    const globalScope = this.symbolTables.globalScope;
    const targets: OwnNameTargets<string> = {
      member: (typeName, name) => {
        const type = this.typeChecker.initializedMemberType(typeName, name);
        return type && this.declaredTypeName(type);
      },
      element: (typeName) => resolveArrayElementType(typeName, ast) ?? typeName,
      hasValue: (typeName, name) =>
        this.typeChecker.enumValueOfTarget(name, typeName),
    };
    const settle = (expr: Expression, typeName: string | undefined): void =>
      settleOwnNames(expr, typeName, targets);
    /** With the callee not known, a name that is an enumeration value is that value. */
    const settleArguments = (
      args: readonly Argument[],
      types: ReadonlyArray<AccessType | undefined> | undefined,
    ): void =>
      args.forEach((arg, i) => {
        const type = types?.[i];
        if (type !== undefined) settle(arg.value, this.declaredTypeName(type));
        else if (types === undefined) {
          settleOwnNames<string>(arg.value, undefined, {
            ...targets,
            hasValue: (_type, name) =>
              this.enumMemberMap.has(name.toUpperCase()),
          });
        }
      });
    /** The type of the global variable, or part of one, a method is called on. */
    const ownerType = (object: Expression): string | undefined => {
      if (object.kind === "ParenthesizedExpression") {
        return ownerType(object.expression);
      }
      if (object.kind !== "VariableExpression") return undefined;
      const variable = (name: string): AccessType | undefined => {
        const sym = globalScope.lookupLocal(name);
        return sym?.kind === "variable" || sym?.kind === "constant"
          ? sym.declaration?.type
          : undefined;
      };
      let steps: AccessStep[] =
        object.accessChain ??
        object.fieldAccess.map((name) => ({ kind: "field", name }));
      let type = variable(
        object.ownList === undefined
          ? object.name
          : listQualifiedName(object.ownList, object.name),
      );
      const first = steps[0];
      if (type === undefined && first?.kind === "field") {
        // `LIST.f`
        type =
          variable(listQualifiedName(object.name, first.name)) ??
          variable(first.name);
        steps = steps.slice(1);
      }
      for (const step of steps) {
        if (type === undefined) return undefined;
        const name = this.declaredTypeName(type) ?? type.name;
        if (step.kind === "field") {
          type = this.typeChecker.initializedMemberType(name, step.name);
        } else if (step.kind === "subscript") {
          const element = resolveArrayElementType(name, ast);
          type =
            element === undefined
              ? undefined
              : { name: element, referenceKind: "none" };
        }
      }
      return type?.name;
    };
    const settleQualified = (root: Expression): void => {
      walkAST(root, (node) => {
        if (node.kind === "MethodCallExpression") {
          const call = node as MethodCallExpression;
          settleArguments(
            call.arguments,
            this.typeChecker.boundArgumentTypes(
              call,
              globalScope,
              ownerType(call.object),
            ),
          );
          return;
        }
        if (node.kind === "FunctionCallExpression") {
          const call = node as FunctionCallExpression;
          const dot = call.functionName.indexOf(".");
          const own =
            call.ownList === undefined || dot < 0
              ? call.functionName
              : listQualifiedName(
                  call.ownList,
                  call.functionName.slice(0, dot),
                ) + call.functionName.slice(dot);
          const types = this.typeChecker.boundArgumentTypes(
            { ...call, functionName: own },
            globalScope,
          );
          // A standard FUNCTION's inputs name no enumeration
          if (types !== undefined || dot > 0) {
            settleArguments(call.arguments, types);
          }
          return;
        }
        if (node.kind !== "VariableExpression") return;
        const v = node as VariableExpression;
        const field = v.fieldAccess[0];
        if (
          v.ownList !== undefined &&
          field !== undefined &&
          this.typeChecker.enumValueOfTarget(field, v.name, true)
        ) {
          delete v.ownList;
        }
      });
    };
    const blocks = new FbInitPlan(
      ast,
      symbolTableFbInitLookup(this.symbolTables),
    ).chainFbs;
    for (const block of ast.globalVarBlocks) {
      for (const decl of block.declarations) {
        const args = decl.fbInitArguments ?? [];
        const inputs =
          args.length === 0
            ? []
            : fbInitInputs(
                blocks,
                resolveArrayElementType(decl.type.name, ast) ?? decl.type.name,
              );
        args.forEach((arg, i) => {
          const upper = arg.name?.toUpperCase();
          const input =
            upper === undefined
              ? inputs[
                  arg.initElement === undefined
                    ? i
                    : i -
                      args.findIndex((a) => a.initElement === arg.initElement)
                ]
              : inputs.find((d) =>
                  d.names.some((n) => n.toUpperCase() === upper),
                );
          if (input) settle(arg.value, this.declaredTypeName(input.type));
          settleQualified(arg.value);
        });
        if (decl.initialValue === undefined) continue;
        settle(decl.initialValue, this.declaredTypeName(decl.type));
        settleQualified(decl.initialValue);
      }
    }
  }

  /** Show `LIST.NAME` in place of the internal name of a list-qualified global. */
  private displayGlobalListNames(diags: CompileError[]): void {
    if (diags.length === 0) return;
    const names = new Map<string, string>();
    for (const sym of this.symbolTables.globalScope.getAllSymbols()) {
      if (sym.kind === "variable" && sym.libraryListName !== undefined) {
        names.set(sym.name.toUpperCase(), sym.libraryListName);
      }
    }
    for (const [name, shown] of this.globalListDisplayNames) {
      names.set(name, shown);
    }
    if (names.size === 0) return;
    for (const d of diags) {
      if (this.verbatimDiagnostics.has(d)) continue;
      d.message = d.message.replace(
        /\w+/g,
        (m) => names.get(m.toUpperCase()) ?? m,
      );
    }
  }

  /**
   * A METHOD written in a PROGRAM needs the feature program_methods; a lowered
   * ACTION (`fromAction`) does not. Strict mode does not change this.
   */
  private validateProgramMethodFeature(ast: CompilationUnit): void {
    for (const prog of ast.programs) {
      for (const method of prog.methods) {
        if (method.fromAction === true) continue;
        this.requireFeature(
          FEATURES.program_methods,
          "METHOD in a PROGRAM",
          method.sourceSpan,
        );
      }
    }
  }

  /**
   * Vendor forms the default set keeps and `iec-3` refuses: an FB PROPERTY
   * (fb_property), an ACTION (st_actions), VAR_INST (var_inst), `__NEW` and
   * `__DELETE` (dynamic_memory), bare `THIS^` and the `SUPER^` forms
   * (bare_self_caret). Each is reported at the construct.
   */
  private validateVendorFormFeatures(ast: CompilationUnit): void {
    for (const fb of ast.functionBlocks) {
      for (const prop of fb.properties) {
        this.requireFeature(
          FEATURES.fb_property,
          "PROPERTY in a FUNCTION_BLOCK",
          prop.sourceSpan,
        );
      }
    }
    // A lowered ACTION is a `fromAction` method; one not lowered stays listed.
    const actionSpans: SourceSpan[] = [
      ...ast.actions.map((a) => a.sourceSpan),
      ...[...ast.programs, ...ast.functionBlocks].flatMap((owner) => [
        ...owner.actions.map((a) => a.sourceSpan),
        ...owner.methods
          .filter((m) => m.fromAction === true)
          .map((m) => m.sourceSpan),
      ]),
    ];
    for (const span of actionSpans) {
      this.requireFeature(FEATURES.st_actions, "ACTION", span);
    }
    // A type's default `:= E.M`, also inside an ARRAY or STRUCT literal, and
    // a STRUCT field's, which the name checks reach only through a variable.
    for (const typeDecl of ast.types) {
      walkAST(typeDecl, (node) => {
        if (node.kind === "VariableExpression") {
          this.requireEnumDotFeature(node as VariableExpression);
        }
      });
    }
    // A CONFIGURATION global's initial value, which the name checks do not reach either.
    for (const config of ast.configurations) {
      for (const block of config.varBlocks) {
        for (const decl of block.declarations) {
          if (decl.initialValue === undefined) continue;
          walkAST(decl.initialValue, (node) => {
            if (node.kind === "VariableExpression") {
              this.requireEnumDotFeature(node as VariableExpression);
            }
          });
        }
      }
    }
    const visit = (node: ASTNode): void => this.requireNodeFeatures(node);
    walkAST(ast, visit);
    // Action bodies, also one not lowered (an owner or name error); a repeat is dropped.
    for (const action of [
      ...ast.actions,
      ...[...ast.programs, ...ast.functionBlocks].flatMap((o) => o.actions),
    ]) {
      for (const stmt of action.body) walkAST(stmt, visit);
    }
  }

  /** `--dialect iec-3` itself: the rules of the built-in profile, which no feature controls. */
  private get iec3Rules(): boolean {
    return this.options.dialect?.id === IEC_PROFILE.id;
  }

  /** Under iec-3 itself: the forms Ed. 3 deprecates or leaves implementer-defined (iec3-rules.ts). */
  private warnIec3Forms(ast: CompilationUnit): void {
    if (!this.iec3Rules) return;
    // Action bodies not lowered (an owner or name error) are walked too.
    const actions = [
      ...ast.actions,
      ...[...ast.programs, ...ast.functionBlocks].flatMap((o) => o.actions),
    ].flatMap((a) => a.body);
    this.warnings.push(
      ...iec3Warnings(
        [ast, ...actions],
        userTruncCalls(ast, (base) => this.libraryFbMayDeclareTrunc(base)),
        this.options.sources !== undefined
          ? sourceNameLocator(this.options.sources)
          : undefined,
      ),
    );
  }

  /**
   * A base FUNCTION_BLOCK not in the unit may declare a member TRUNC: a
   * library block that lists one, or lists not all of its members, or a base
   * that does not resolve.
   */
  private libraryFbMayDeclareTrunc(base: string): boolean {
    const seen = new Set<FunctionBlockSymbol>();
    let fb = this.symbolTables.lookupFunctionBlock(base);
    if (fb === undefined) return true;
    while (fb !== undefined && !seen.has(fb)) {
      seen.add(fb);
      if (fb.libraryMethodNames === undefined) return true;
      const isTrunc = (n: { name: string }): boolean =>
        n.name.toUpperCase() === "TRUNC";
      if (
        fb.libraryMethodNames.some((m) => m.toUpperCase() === "TRUNC") ||
        [...fb.inputs, ...fb.outputs, ...fb.inouts, ...fb.locals].some(
          isTrunc,
        ) ||
        fb.declaration.methods.some(isTrunc) ||
        fb.declaration.properties.some(isTrunc)
      ) {
        return true;
      }
      if (fb.declaration.extends === undefined) return false;
      fb = this.symbolTables.lookupFunctionBlockBase(fb);
    }
    return fb === undefined;
  }

  /** `E.M` of a global enumeration type E needs the feature enum_dot_qualify. */
  private requireEnumDotFeature(expr: VariableExpression): void {
    if (expr.typedLiteral === true || expr.enumType !== undefined) return;
    const member =
      expr.fieldAccess[0] ??
      expr.accessChain?.find((step) => step.kind === "field")?.name;
    if (member === undefined) return;
    const sym = this.symbolTables.lookupType(expr.name);
    if (
      sym === undefined ||
      sym.resolvedType?.typeKind !== "enum" ||
      (sym.declaration as TypeDeclaration | undefined)?.inline
    ) {
      return;
    }
    this.requireEnumDotQualify(expr, member);
  }

  /**
   * The enum_dot_qualify refusal of `E.M`, named as written (`NS.eCol.Green`,
   * the namespace kept); the hint is the unqualified literal `eCol#Green`.
   */
  private requireEnumDotQualify(
    expr: VariableExpression,
    member: string,
  ): void {
    const span = expr.sourceSpan;
    const source =
      this.options.sources?.get(span.file ?? "") ??
      (this.testFileSource !== undefined &&
      (span.file ?? this.testFileSource.file) === this.testFileSource.file
        ? this.testFileSource.text
        : undefined);
    const text = source === undefined ? undefined : loneCrAsLf(source);
    let parts = [expr.name, member];
    if (text !== undefined && span.endLine === span.startLine) {
      let start = 0;
      for (let line = 1; line < span.startLine && start >= 0; line++) {
        start = text.indexOf("\n", start) + 1;
        if (start === 0) start = -1;
      }
      const written =
        start >= 0
          ? text.slice(start + span.startCol - 1, start + span.endCol)
          : "";
      if (/^[A-Za-z_]\w*(\s*\.\s*[A-Za-z_]\w*)+$/.test(written)) {
        const names = written.split(".").map((n) => n.trim());
        if (names[names.length - 1]!.toUpperCase() === member.toUpperCase()) {
          parts = names;
        }
      }
    }
    this.requireFeature(
      FEATURES.enum_dot_qualify,
      parts.join("."),
      span,
      `; write ${parts[parts.length - 2]!}#${parts[parts.length - 1]!}`,
    );
  }

  /** The syntax feature refusals of one node, driven by the registered checks. */
  private requireNodeFeatures(node: ASTNode): void {
    if (
      node.kind === "Argument" &&
      (node as Argument).negated === true &&
      hasFeature(this.features, FEATURES.no_negated_outputs)
    ) {
      const { name = "", sourceSpan: at } = node as Argument;
      this.addError(
        `NOT before the output '${name}' is refused by the feature no_negated_outputs; take the output and complement the variable`,
        at.startLine,
        at.startCol,
        at.file,
      );
    }
    for (const check of SYNTAX_FEATURE_CHECKS) {
      const match = check.match(node);
      if (match === undefined) continue;
      const matches = Array.isArray(match) ? match : [match];
      for (const m of matches) {
        this.requireFeature(check.feature, m.construct, m.span, m.hint);
      }
    }
  }

  /** Names whose keyword metadata needs a dialect feature (e.g. Task/Ref/OVERRIDE). */
  private validateKeywordNameFeatureNames(
    names: readonly DeclaredName[],
  ): void {
    const nameFeatures = new Map<string, FeatureId>();
    for (const spec of KEYWORD_SPECS) {
      if (spec.nameFeature !== undefined) {
        nameFeatures.set(spec.name.toUpperCase(), spec.nameFeature);
      }
    }
    if (nameFeatures.size === 0) return;
    for (const { name, span } of names) {
      const featureId = nameFeatures.get(name.toUpperCase());
      if (featureId === undefined) continue;
      const feature = FEATURES[featureId];
      if (hasFeature(this.features, feature)) continue;
      this.requireFeature(
        feature,
        `Keyword '${name.toUpperCase()}' used as a name`,
        span,
      );
    }
  }

  /** Init arguments and FB_init with the feature off or on (see fb-init.ts). */
  private applyFbInitFeature(ast: CompilationUnit): void {
    const at = (span: SourceSpan): [number, number, string | undefined] => [
      span.startLine,
      span.startCol,
      span.file,
    ];
    prepareFbInit(ast, hasFeature(this.features, FEATURES.fb_init), {
      error: (message, span) => this.addError(message, ...at(span)),
      warning: (message, span) => this.addWarning(message, ...at(span)),
      needFeature: (construct, span) =>
        this.requireFeature(FEATURES.fb_init, construct, span),
    });
  }

  /** `TYPE X STRUCT` without the colon needs the feature type_colon_optional. Reported at STRUCT. */
  private validateTypeColonFeature(ast: CompilationUnit): void {
    for (const typeDecl of ast.types) {
      if (!typeDecl.colonOmittedSpan) continue;
      this.requireFeature(
        FEATURES.type_colon_optional,
        `TYPE ${typeDecl.name.toUpperCase()} without ':' before STRUCT`,
        typeDecl.colonOmittedSpan,
      );
    }
  }

  /** `TYPE X EXTENDS Base : STRUCT` needs the feature struct_extends. Reported at EXTENDS. */
  private validateStructExtendsFeature(ast: CompilationUnit): void {
    for (const typeDecl of ast.types) {
      if (!typeDecl.extends) continue;
      // EXTENDS on a UNION is refused by validateUnions.
      if (isUnionDefinition(typeDecl.definition)) continue;
      this.requireFeature(
        FEATURES.struct_extends,
        "EXTENDS on a STRUCT",
        typeDecl.extendsKeywordSpan ?? typeDecl.sourceSpan,
      );
    }
  }

  /** A STRUCT declares each member once (a UNION: validateUnionTypes; an inherited one: flattenStructTypes). */
  private validateStructMembers(ast: CompilationUnit): void {
    for (const { name: struct, definition } of ast.types) {
      if (
        definition.kind !== "StructDefinition" ||
        isUnionDefinition(definition)
      ) {
        continue;
      }
      const names = new Set<string>();
      for (const field of ownFields(definition)) {
        for (const name of field.names) {
          const upper = name.toUpperCase();
          if (names.has(upper)) {
            const span = field.sourceSpan;
            this.addError(
              `Duplicate member '${name}' in STRUCT '${struct}'`,
              span.startLine,
              span.startCol,
              span.file,
            );
          }
          names.add(upper);
        }
      }
    }
  }

  /**
   * `UNION ... END_UNION` needs the feature union (reported at UNION); its
   * rules and initial values are checked in every case (see union.ts).
   */
  private validateUnions(ast: CompilationUnit): void {
    const report = (message: string, span: SourceSpan): void => {
      this.addError(message, span.startLine, span.startCol, span.file);
    };
    for (const typeDecl of ast.types) {
      if (!isUnionDefinition(typeDecl.definition)) continue;
      // Ed. 3 STRUCT OVERLAP is a UNION in every dialect.
      if (typeDecl.definition.overlap === true) continue;
      this.requireFeature(
        FEATURES.union,
        `UNION type '${typeDecl.name}'`,
        typeDecl.definition.sourceSpan,
      );
    }
    validateUnionTypes(
      ast,
      (upper) => {
        if (this.symbolTables.lookupFunctionBlock(upper)) {
          return { instance: "FUNCTION_BLOCK" };
        }
        const def =
          this.symbolTables.lookupType(upper)?.declaration?.definition;
        switch (def?.kind) {
          case "StructDefinition":
            return { fields: def.fields };
          case "ArrayDefinition":
            return { fields: [{ type: def.elementType }] };
          case "TypeReference":
            return { fields: [{ type: def }] };
          default:
            return undefined;
        }
      },
      report,
    );
    validateUnionInitializers(ast, report);
  }

  /** Copy the base fields into each derived STRUCT (see struct-extends.ts). */
  private flattenStructTypes(ast: CompilationUnit): void {
    const named = (
      list: readonly { name: string; aliases?: string[] }[],
      upper: string,
    ): boolean =>
      list.some(
        (d) =>
          d.name.toUpperCase() === upper ||
          d.aliases?.some((alias) => alias.toUpperCase() === upper) === true,
      );
    const describe = (upper: string): string | undefined => {
      if (named(ast.functionBlocks, upper)) return "a FUNCTION_BLOCK";
      if (named(ast.interfaces, upper)) return "an INTERFACE";
      if (named(ast.functions, upper)) return "a FUNCTION";
      if (named(ast.programs, upper)) return "a PROGRAM";
      if (ELEMENTARY_TYPES[upper] !== undefined) return "an elementary type";
      if (this.symbolTables.lookupFunctionBlock(upper)) {
        return "a FUNCTION_BLOCK";
      }
      const libraryType = this.symbolTables.lookupType(upper);
      if (!libraryType) return undefined;
      const def = libraryType.declaration?.definition;
      if (def?.kind === "StructDefinition" && def.isUnion === true) {
        return "a UNION from a library";
      }
      // A STRUCT libraryStruct below does not take: a field renamed in C++
      if (def?.kind === "StructDefinition") return LIBRARY_STRUCT_RENAMED;
      const isStruct = libraryType.resolvedType?.typeKind === "struct";
      return isStruct ? LIBRARY_STRUCT : "a type from a library";
    };
    // A library STRUCT whose archive records its fields
    const libraryStruct = (upper: string): TypeDeclaration | undefined => {
      if (
        named(ast.functionBlocks, upper) ||
        named(ast.interfaces, upper) ||
        named(ast.functions, upper) ||
        named(ast.programs, upper)
      ) {
        return undefined;
      }
      const seen = new Set<string>();
      let current = upper;
      let decl = this.symbolTables.lookupType(current)?.declaration;
      let def = decl?.definition;
      while (
        def?.kind === "TypeReference" &&
        def.arrayDimensions === undefined &&
        (def.referenceKind ?? "none") === "none" &&
        !seen.has(current)
      ) {
        seen.add(current);
        current = def.name.toUpperCase();
        decl = this.symbolTables.lookupType(current)?.declaration;
        def = decl?.definition;
      }
      if (
        def?.kind !== "StructDefinition" ||
        def.isUnion === true ||
        def.fields.length === 0 ||
        def.fields.some((f) => f.names.length !== 1)
      ) {
        return undefined;
      }
      return decl;
    };
    flattenStructExtends(
      ast,
      describe,
      (message, span) => {
        this.addError(message, span.startLine, span.startCol, span.file);
      },
      libraryStruct,
    );
  }

  /**
   * An enumeration base type written after the value list, `(A, B) DINT`,
   * needs the feature postfix_enum_base. Reported at the base type.
   */
  private validatePostfixEnumBases(ast: CompilationUnit): void {
    for (const typeDecl of ast.types) {
      const def = typeDecl.definition;
      if (def.kind !== "EnumDefinition" || def.postfixBase !== true) continue;
      this.requireFeature(
        FEATURES.postfix_enum_base,
        "an enum base type written after the value list",
        def.baseType?.sourceSpan ?? def.sourceSpan,
      );
    }
  }

  /**
   * A PROPERTY in an INTERFACE needs the feature property. With it on, each
   * prototype declares GET and/or SET, and an accessor has no body.
   */
  private validateInterfaceProperties(ast: CompilationUnit): void {
    for (const iface of ast.interfaces) {
      if (iface.library !== undefined) continue;
      for (const prop of iface.properties) {
        this.requireFeature(
          FEATURES.property,
          "PROPERTY in an INTERFACE",
          prop.sourceSpan,
        );
        if (!hasFeature(this.features, FEATURES.property)) continue;
        if (prop.name === "") continue;
        const span = prop.sourceSpan;
        if (prop.getter === undefined && prop.setter === undefined) {
          this.addError(
            `Property '${prop.name}' in INTERFACE '${iface.name}' declares no accessor: declare GET and/or SET`,
            span.startLine,
            span.startCol,
            span.file,
          );
        }
        const bodies: [string, Statement[] | undefined][] = [
          ["GET", prop.getter],
          ["SET", prop.setter],
        ];
        for (const [accessor, body] of bodies) {
          if (body === undefined || body.length === 0) continue;
          this.addError(
            `${accessor} of property '${prop.name}' in INTERFACE '${iface.name}' has a body; an interface accessor is written ${accessor} END_${accessor}`,
            span.startLine,
            span.startCol,
            span.file,
          );
        }
      }
    }
  }

  /**
   * The properties an interface declares, its own first, then those of each
   * EXTENDS base (nearest wins), keyed by upper-case name.
   */
  private collectInterfaceProperties(
    name: string,
    ifaceDecls: Map<string, InterfaceDeclaration>,
  ): Map<string, PropertyDeclaration> {
    const props = new Map<string, PropertyDeclaration>();
    const visited = new Set<string>();
    const visit = (ifaceName: string): void => {
      const upper = ifaceName.toUpperCase();
      if (visited.has(upper)) return;
      visited.add(upper);
      const iface = ifaceDecls.get(upper);
      if (!iface) return;
      // The program's own are refused without the feature
      const known =
        iface.library !== undefined ||
        hasFeature(this.features, FEATURES.property);
      for (const p of known ? iface.properties : []) {
        const key = p.name.toUpperCase();
        if (!props.has(key)) props.set(key, p);
      }
      for (const base of iface.extends ?? []) visit(base);
    };
    visit(name);
    return props;
  }

  /**
   * An FB implementing an interface provides each property the interface
   * (with its bases) declares: same type, and every accessor it declares.
   */
  private validateImplementedProperties(
    ast: CompilationUnit,
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
    ifaceDecls: Map<string, InterfaceDeclaration>,
  ): void {
    // A library's ABSTRACT base may leave a PROPERTY of its interfaces to
    // this block; one of the sources is checked itself
    const implemented = new Map(
      (fb.implements ?? []).map((name) => [name.toUpperCase(), name]),
    );
    for (const base of this.baseBlocks(fb, fbMap)) {
      if (!base.isAbstract) break;
      if (fbMap.has(base.name.toUpperCase())) continue;
      for (const name of base.implements ?? []) {
        const upper = name.toUpperCase();
        if (!implemented.has(upper)) implemented.set(upper, name);
      }
    }
    if (implemented.size === 0) return;
    const named = new Set((fb.implements ?? []).map((n) => n.toUpperCase()));
    const declaredOpen = (iface: string, key: string): boolean =>
      [...interfacesOf([iface], ifaceDecls)].some((i) =>
        i.properties.some(
          (p) => p.name.toUpperCase() === key && p.internal !== true,
        ),
      );
    const fromLibrary = new Set<PropertyDeclaration>();
    const refusedAccess = new Set<string>();
    const warnedAccess = new Set<string>();
    // Own properties, then each base FB's (nearest wins)
    const provided = new Map<string, PropertyDeclaration>();
    const seen = new Set<string>();
    /** `GET.P`, `SET.P`: an accessor may come from a level above the nearest PROPERTY. */
    const providedAccessors = new Map<string, PropertyDeclaration>();
    const provide = (properties: readonly PropertyDeclaration[]): void => {
      for (const p of properties) {
        const key = p.name.toUpperCase();
        const nearest = !provided.has(key);
        if (nearest) provided.set(key, p);
        // An ABSTRACT block may leave an accessor ABSTRACT, as its base does
        if (!nearest && p.isAbstract && !fb.isAbstract) continue;
        for (const accessor of ["getter", "setter"] as const) {
          const id = `${accessor === "getter" ? "GET" : "SET"}.${key}`;
          if (p[accessor] === undefined || providedAccessors.has(id)) continue;
          const own = accessor === "getter" ? p.getterAccess : p.setterAccess;
          if (!nearest && own === undefined && p.visibility !== "PUBLIC") {
            continue;
          }
          providedAccessors.set(id, p);
        }
      }
    };
    let current: FunctionBlockDeclaration | undefined = fb;
    let baseName: string | undefined;
    while (current && !seen.has(current.name.toUpperCase())) {
      seen.add(current.name.toUpperCase());
      provide(current.properties);
      baseName = current.extends;
      current =
        baseName === undefined ? undefined : fbMap.get(baseName.toUpperCase());
    }
    // Then the library blocks the last of them extends
    const own = new Set(provided.values());
    let unrecorded = false;
    for (
      let base =
        baseName === undefined || current !== undefined
          ? undefined
          : this.symbolTables.lookupFunctionBlock(baseName);
      base?.libraryName !== undefined && !seen.has(base.name.toUpperCase());
      base = this.symbolTables.lookupFunctionBlockBase(base)
    ) {
      seen.add(base.name.toUpperCase());
      provide(base.declaration.properties);
      base.declaration.properties.forEach((p) => fromLibrary.add(p));
      // An older archive does not list its blocks' properties
      if (base.libraryMethodNames === undefined) unrecorded = true;
    }
    for (const ifaceName of implemented.values()) {
      const required = this.collectInterfaceProperties(ifaceName, ifaceDecls);
      for (const [key, req] of required) {
        // An unnamed property prototype is refused by the parser already.
        if (req.name === "") continue;
        const property = provided.get(key);
        const closed = (():
          | { why: string; by: PropertyDeclaration; internal?: true }
          | undefined => {
          if (property === undefined) return undefined;
          // Told only when nothing else closes the property
          let internal:
            | { why: string; by: PropertyDeclaration; internal: true }
            | undefined;
          for (const accessor of ["getter", "setter"] as const) {
            if (req[accessor] === undefined) continue;
            const name = accessor === "getter" ? "GET" : "SET";
            const by = providedAccessors.get(`${name}.${key}`);
            if (by === undefined) continue;
            const access = accessorAccess(by, accessor);
            const ownAccess =
              accessor === "getter" ? by.getterAccess : by.setterAccess;
            const found = {
              why:
                ownAccess === undefined
                  ? `its property '${by.name}' is ${accessorAccessText(access)}`
                  : `its ${name} of property '${by.name}' is ${accessorAccessText(access)}`,
              by,
            };
            if (access.internal !== true) {
              if (access.visibility !== "PUBLIC") return found;
              continue;
            }
            // A library may close what its block gives for its own INTERFACE
            if (fromLibrary.has(by) && !named.has(ifaceName.toUpperCase())) {
              continue;
            }
            const refused = fb.properties.includes(by)
              ? ownAccess !== undefined || declaredOpen(ifaceName, key)
              : this.inheritedInternal(ast, fb, fbMap, by, true) === "error";
            if (refused) internal ??= { ...found, internal: true };
          }
          // One without a specifier of its own accessors is closed as a whole
          return property.getterAccess === undefined &&
            property.setterAccess === undefined &&
            property.visibility !== "PUBLIC" &&
            (["getter", "setter"] as const).some(
              (accessor) =>
                req[accessor] !== undefined &&
                !providedAccessors.has(
                  `${accessor === "getter" ? "GET" : "SET"}.${key}`,
                ),
            )
            ? {
                why: `its property '${property.name}' is ${property.visibility}`,
                by: property,
              }
            : internal;
        })();
        if (property !== undefined && closed !== undefined) {
          const at = fb.properties.includes(closed.by)
            ? closed.by.sourceSpan
            : fb.sourceSpan;
          const warns =
            closed.internal === true &&
            fb.properties.includes(closed.by) &&
            libraryMayCloseMembers(fb, this.symbolTables.internalAccess);
          if (refusedAccess.has(key)) continue;
          const told = warns && warnedAccess.has(key);
          (warns ? warnedAccess : refusedAccess).add(key);
          this.reportOopProblems(
            told
              ? []
              : [
                  {
                    message: `FUNCTION_BLOCK '${fb.name}' implements '${ifaceName}' but ${closed.why}, an interface's is PUBLIC`,
                    span: at,
                    severity: warns ? "warning" : "error",
                  },
                ],
          );
          if (!warns) continue;
        }
        if (!property) {
          if (unrecorded || this.reportUnloadedBase(fb, fbMap)) continue;
          this.addError(
            `FUNCTION_BLOCK '${fb.name}' implements '${ifaceName}' but does not provide property '${req.name}'${fb.isAbstract ? "; declare it ABSTRACT or give it a body" : "."}`,
            fb.sourceSpan.startLine,
            fb.sourceSpan.startCol,
            fb.sourceSpan.file,
          );
          continue;
        }
        const span = own.has(property) ? property.sourceSpan : fb.sourceSpan;
        if (
          typeKey(this.throughAliases(property.type)) !==
            typeKey(this.throughAliases(req.type)) &&
          this.signatureKey(property.type) !== this.signatureKey(req.type) &&
          !this.mayDiffer(property.type, req.type)
        ) {
          this.addError(
            `Property '${property.name}' of FUNCTION_BLOCK '${fb.name}' has type ${property.type.name}, but '${ifaceName}' declares it ${req.type.name}.`,
            span.startLine,
            span.startCol,
            span.file,
          );
          if (this.convertible(property.type, req.type)) {
            this.hint(FEATURES.differing_signatures);
          }
          continue;
        }
        const accessors: [string, boolean, boolean][] = [
          [
            "GET",
            req.getter !== undefined,
            providedAccessors.has(`GET.${key}`),
          ],
          [
            "SET",
            req.setter !== undefined,
            providedAccessors.has(`SET.${key}`),
          ],
        ];
        for (const [accessor, wanted, has] of accessors) {
          if (!wanted || has) continue;
          this.addError(
            `FUNCTION_BLOCK '${fb.name}' implements '${ifaceName}' but its property '${property.name}' has no ${accessor} accessor.`,
            span.startLine,
            span.startCol,
            span.file,
          );
        }
      }
    }
  }

  /**
   * A CONFIGURATION VAR_GLOBAL cannot hold a function block (user or library),
   * directly or through a STRUCT or ARRAY: its storage is a shared,
   * lock-guarded global and an FB instance there has no locking design (D3,
   * C11). A global variable list or a PROGRAM can hold one. Refused at the
   * declaration, called or not, like a feature refusal (not gated below).
   */
  private validateConfigurationGlobalsHoldNoFB(ast: CompilationUnit): void {
    const isFunctionBlock = (name: string): boolean =>
      this.symbolTables.lookupFunctionBlock(name) !== undefined;
    const lateTypes = typesHoldingFunctionBlocks(ast.types, isFunctionBlock);
    for (const config of ast.configurations) {
      for (const block of config.varBlocks) {
        if (block.blockType !== "VAR_GLOBAL") continue;
        for (const decl of block.declarations) {
          const held = typeNamesHeldByValue(decl.type).find(
            (n) =>
              isFunctionBlock(n.toUpperCase()) ||
              lateTypes.has(n.toUpperCase()),
          );
          if (held === undefined) continue;
          const shown =
            decl.type.elementTypeName !== undefined
              ? `ARRAY OF ${held}`
              : decl.type.name;
          for (const name of decl.names) {
            this.addError(
              `VAR_GLOBAL ${name} in a CONFIGURATION cannot hold a FUNCTION_BLOCK (${shown}); declare it in a global variable list or in a PROGRAM`,
              decl.sourceSpan.startLine,
              decl.sourceSpan.startCol,
              decl.sourceSpan.file,
            );
          }
        }
      }
    }
  }

  /**
   * A VAR_GLOBAL cannot hold a PROGRAM by value: a program is instantiated in
   * a RESOURCE. A pointer or reference to one is allowed.
   */
  private validateNoGlobalPrograms(ast: CompilationUnit): void {
    const programs = new Set(ast.programs.map((p) => p.name.toUpperCase()));
    const held = typesHoldingFunctionBlocks(ast.types, (n) => programs.has(n));
    for (const block of [
      ...ast.globalVarBlocks,
      ...ast.configurations.flatMap((c) => c.varBlocks),
    ]) {
      if (block.blockType !== "VAR_GLOBAL") continue;
      for (const decl of block.declarations) {
        const type = typeNamesHeldByValue(decl.type).find(
          (n) => programs.has(n.toUpperCase()) || held.has(n.toUpperCase()),
        );
        if (type === undefined) continue;
        const what = programs.has(type.toUpperCase())
          ? `the PROGRAM '${type}'`
          : `the type '${type}', which holds a PROGRAM`;
        for (const name of decl.names) {
          this.addError(
            `VAR_GLOBAL '${name}' cannot hold ${what}; a PROGRAM is instantiated in a RESOURCE`,
            decl.sourceSpan.startLine,
            decl.sourceSpan.startCol,
            decl.sourceSpan.file,
          );
        }
      }
    }
  }

  /** The inner array of an ARRAY OF ARRAY, a type of its own in C++, cannot hold a PROGRAM. */
  private refuseNestedProgramArrays(
    types: readonly TypeDeclaration[],
    ast: CompilationUnit,
  ): void {
    const programs = new Set(ast.programs.map((p) => p.name.toUpperCase()));
    for (const { name, definition, sourceSpan } of types) {
      if (!name.startsWith("__INLINE")) continue;
      if (definition.kind !== "ArrayDefinition") continue;
      const held = typeNamesHeldByValue(definition.elementType).find((n) =>
        programs.has(n.toUpperCase()),
      );
      if (held === undefined) continue;
      this.addError(
        `An ARRAY OF ARRAY cannot hold the PROGRAM '${held}'; declare one ARRAY of it, with several dimensions if needed`,
        sourceSpan.startLine,
        sourceSpan.startCol,
        sourceSpan.file,
      );
    }
  }

  /**
   * A program's methods and actions may be called only inside the program:
   * its body, its methods and its actions. `MAIN.Name()` or `p.Name()` (with
   * `p : MAIN`) from any other POU is refused. With program_methods on,
   * `MAIN.Name()` names the program's one instance and is allowed (see
   * validateProgramAccess); `p.Name()` stays refused.
   */
  private validateProgramMethodCalls(ast: CompilationUnit): void {
    const programs = new Map<string, { name: string; methods: Set<string> }>();
    for (const prog of ast.programs) {
      if (prog.methods.length === 0) continue;
      programs.set(prog.name.toUpperCase(), {
        name: prog.name,
        methods: new Set(prog.methods.map((m) => m.name.toUpperCase())),
      });
    }
    if (programs.size === 0) return;
    const byName = hasFeature(this.features, FEATURES.program_methods);

    const check = (
      callerProgram: string | undefined,
      blocks: readonly VarBlock[],
      bodies: readonly Statement[][],
    ): void => {
      const varTypes = this.buildVarTypeMap([...blocks]);
      const refuse = (
        objectName: string,
        methodName: string,
        span: { startLine: number; startCol: number; file?: string },
      ): void => {
        const obj = objectName.toUpperCase();
        const target = programs.get(
          varTypes.get(obj)?.name.toUpperCase() ?? obj,
        );
        if (!target || !target.methods.has(methodName.toUpperCase())) return;
        if (target.name.toUpperCase() === callerProgram) return;
        // By name, the call reaches the one instance (validateProgramAccess).
        if (byName && !varTypes.has(obj)) return;
        this.addError(
          `the methods and actions of PROGRAM ${target.name} can be called only inside ${target.name}`,
          span.startLine,
          span.startCol,
          span.file,
        );
      };
      for (const body of bodies) {
        for (const stmt of body) {
          walkAST(stmt, (node) => {
            if (node.kind === "FunctionCallExpression") {
              const call = node as FunctionCallExpression;
              const parts = call.functionName.split(".");
              if (parts.length === 2 && !call.instance) {
                refuse(parts[0]!, parts[1]!, call.sourceSpan);
              }
            } else if (node.kind === "MethodCallExpression") {
              const call = node as MethodCallExpression;
              const obj = call.object;
              if (
                obj.kind === "VariableExpression" &&
                obj.fieldAccess.length === 0 &&
                obj.subscripts.length === 0
              ) {
                refuse(obj.name, call.methodName, call.sourceSpan);
              }
            }
          });
        }
      }
    };

    for (const prog of ast.programs) {
      const self = prog.name.toUpperCase();
      check(self, prog.varBlocks, [prog.body]);
      for (const method of prog.methods) {
        check(self, [...prog.varBlocks, ...method.varBlocks], [method.body]);
      }
    }
    for (const func of ast.functions) {
      check(undefined, func.varBlocks, [func.body]);
    }
    for (const fb of ast.functionBlocks) {
      check(undefined, fb.varBlocks, [fb.body]);
      for (const method of fb.methods) {
        check(undefined, [...fb.varBlocks, ...method.varBlocks], [method.body]);
      }
      for (const prop of fb.properties) {
        const bodies = [prop.getter, prop.setter].filter(
          (b): b is Statement[] => b !== undefined,
        );
        check(undefined, fb.varBlocks, bodies);
      }
    }
  }

  /**
   * A PROGRAM reached by name from another POU (see program-access.ts). With
   * program_methods off a body call is refused here (members and methods are
   * refused by checkInstanceAccess and validateProgramMethodCalls). With it
   * on, each reach is checked against the program:
   *
   *   - VAR_INPUT is read and written, VAR_OUTPUT and CONSTANT only read;
   *     a plain VAR member is refused as internal by the type checker unless
   *     default_var_external_access is on and --strict is off; VAR_TEMP,
   *     VAR_IN_OUT and VAR_EXTERNAL are not reachable
   *   - a method or action must exist and be PUBLIC
   *   - a body call is a statement; `:=` names a VAR_INPUT, `=>` a VAR_OUTPUT
   *
   * A reached program has one instance: a variable of its type, or a second
   * CONFIGURATION instance of it, is refused. A program calling its own body
   * is refused in every mode.
   */
  private validateProgramAccess(
    ast: CompilationUnit,
    reaches: readonly ProgramReach[],
  ): void {
    for (const call of findProgramSelfCalls(ast)) {
      this.addError(
        `PROGRAM ${call.program} cannot call itself`,
        call.span.startLine,
        call.span.startCol,
        call.span.file,
      );
    }
    const on = hasFeature(this.features, FEATURES.program_methods);
    const programs = new Map(
      ast.programs.map((p) => [p.name.toUpperCase(), p]),
    );
    const error = (message: string, span: SourceSpan): void =>
      this.addError(message, span.startLine, span.startCol, span.file);
    const member = (
      prog: ProgramDeclaration,
      name: string,
    ): { block: VarBlock; decl: VarDeclaration } | undefined => {
      const upper = name.toUpperCase();
      for (const block of prog.varBlocks) {
        for (const decl of block.declarations) {
          if (decl.names.some((n) => n.toUpperCase() === upper)) {
            return { block, decl };
          }
        }
      }
      return undefined;
    };

    for (const reach of reaches) {
      const prog = programs.get(reach.program);
      if (!prog) continue;
      const P = prog.name;
      if (!on) {
        // A METHOD or ACTION of the PROGRAM has a message of its own
        if (
          reach.kind === "call" ||
          (reach.kind === "method" &&
            declarationNamed(prog.methods, reach.method.toUpperCase()) ===
              undefined)
        ) {
          this.requireFeature(
            FEATURES.program_methods,
            reach.kind === "call"
              ? `a call of PROGRAM ${P} from another POU`
              : `a call of '${reach.method}' of PROGRAM ${P} from another POU`,
            reach.span,
          );
        }
        continue;
      }
      if (reach.kind === "member") {
        const found = member(prog, reach.member);
        if (!found) {
          error(`PROGRAM ${P} has no variable '${reach.member}'`, reach.span);
          continue;
        }
        const bt = found.block.blockType;
        if (bt !== "VAR" && bt !== "VAR_INPUT" && bt !== "VAR_OUTPUT") {
          error(
            `${bt} '${reach.member}' of PROGRAM ${P} cannot be reached from another POU`,
            reach.span,
          );
        } else if (reach.write && found.block.isConstant) {
          error(
            `Cannot assign to CONSTANT variable '${P}.${reach.member}'`,
            reach.span,
          );
        } else if (reach.write && bt === "VAR_OUTPUT") {
          error(
            `VAR_OUTPUT '${reach.member}' of PROGRAM ${P} is read-only outside ${P}`,
            reach.span,
          );
        }
      } else if (reach.kind === "method") {
        const upper = reach.method.toUpperCase();
        const method = declarationNamed(prog.methods, upper);
        const called = method ? undefined : member(prog, reach.method);
        if (
          called !== undefined &&
          ["VAR", "VAR_INPUT", "VAR_OUTPUT"].includes(called.block.blockType) &&
          (called.decl.type.referenceKind ?? "none") === "none" &&
          called.decl.type.arrayDimensions === undefined &&
          this.symbolTables.lookupFunctionBlock(called.decl.type.name) !==
            undefined
        ) {
          // `MAIN.f(v := 1)`: a call of the instance f
          continue;
        }
        if (!method) {
          error(
            `PROGRAM ${P} has no method or action '${reach.method}'`,
            reach.span,
          );
        } else if (
          method.visibility === "PRIVATE" ||
          method.visibility === "PROTECTED"
        ) {
          error(
            `Cannot call ${method.visibility} method '${reach.method}' of '${P}' from outside '${P}'.`,
            reach.span,
          );
        }
      } else {
        if (!reach.statement) {
          error(
            `PROGRAM ${P} has no result: call it as a statement`,
            reach.span,
          );
          continue;
        }
        const inputs = prog.varBlocks
          .filter(
            (b) => b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT",
          )
          .flatMap((b) =>
            b.declarations.flatMap((d) =>
              d.names.map((name) => ({
                name,
                constant: b.isConstant === true,
              })),
            ),
          );
        const allArgs = [...reach.arguments, ...(reach.omittedArguments ?? [])];
        const claimed = claimedArgumentSlots(
          reach.arguments,
          reach.omittedArguments,
        );
        const free = inputs.filter(
          (input) => !claimed.has(input.name.toUpperCase()),
        );
        let positional = 0;
        for (const arg of allArgs) {
          const name = arg.name?.toUpperCase();
          if (name === "EN" || name === "ENO") continue;
          if (name === undefined) {
            const input = free[positional++];
            if (!arg.isOutput && input?.constant === true) {
              error(
                `Cannot assign to CONSTANT variable '${P}.${input.name}'`,
                reach.span,
              );
            }
            continue;
          }
          const found = member(prog, name);
          if (arg.isOutput) {
            if (found?.block.blockType !== "VAR_OUTPUT") {
              error(`PROGRAM ${P} has no VAR_OUTPUT '${arg.name}'`, reach.span);
            }
            continue;
          }
          if (found?.block.blockType === "VAR_OUTPUT") {
            if (arg.omitted !== true) {
              error(
                `'${arg.name}' is a VAR_OUTPUT of PROGRAM '${P}': capture it with '=>'`,
                reach.span,
              );
            }
          } else if (
            found === undefined ||
            (found.block.blockType !== "VAR_INPUT" &&
              found.block.blockType !== "VAR_IN_OUT")
          ) {
            error(
              `PROGRAM ${P} has no VAR_INPUT or VAR_IN_OUT '${arg.name}'`,
              reach.span,
            );
          } else if (found.block.isConstant && arg.omitted !== true) {
            error(
              `Cannot assign to CONSTANT variable '${P}.${found.decl.names.find((n) => n.toUpperCase() === name) ?? arg.name}'`,
              reach.span,
            );
          }
        }
        if (positional > free.length) {
          error(`too many arguments in the call of PROGRAM ${P}`, reach.span);
        }
      }
    }

    if (!on) return;
    const reached = new Set(reaches.map((r) => r.program));
    if (reached.size === 0) return;
    const oneInstance = (P: string): string =>
      `PROGRAM ${P} has one instance, reached by name from other POUs`;

    // A variable of a reached program's type would be a second instance.
    const checkBlocks = (blocks: readonly VarBlock[]): void => {
      for (const block of blocks) {
        for (const decl of block.declarations) {
          const prog = programs.get(decl.type.name.toUpperCase());
          if (!prog || !reached.has(prog.name.toUpperCase())) continue;
          for (const name of decl.names) {
            error(
              `${oneInstance(prog.name)}; ${name} cannot declare another`,
              decl.sourceSpan,
            );
          }
        }
      }
    };
    checkBlocks(ast.globalVarBlocks);
    for (const prog of ast.programs) {
      checkBlocks(prog.varBlocks);
      for (const method of prog.methods) checkBlocks(method.varBlocks);
    }
    for (const func of ast.functions) checkBlocks(func.varBlocks);
    for (const fb of ast.functionBlocks) {
      checkBlocks(fb.varBlocks);
      for (const method of fb.methods) checkBlocks(method.varBlocks);
    }
    for (const config of ast.configurations) checkBlocks(config.varBlocks);

    // The configuration runs the one instance at most once.
    const first = new Map<string, string>();
    for (const config of ast.configurations) {
      for (const resource of config.resources) {
        for (const inst of resource.programInstances) {
          const prog = programs.get(inst.programType.toUpperCase());
          if (!prog || !reached.has(prog.name.toUpperCase())) continue;
          const seen = first.get(prog.name.toUpperCase());
          if (seen === undefined) {
            first.set(prog.name.toUpperCase(), inst.instanceName);
            continue;
          }
          error(
            `${oneInstance(prog.name)}; the CONFIGURATION cannot run it as both ${seen} and ${inst.instanceName}`,
            inst.sourceSpan,
          );
        }
      }
    }
  }

  /**
   * `--strict`: ON, STEP and MOVE are keywords of matiec's SFC grammar, so it
   * rejected them as the name of anything. The one exception it makes is a
   * FUNCTION named MOVE, which it accepts.
   */
  private validateReservedNames(ast: CompilationUnit): void {
    const check = (name: string, span: SourceSpan): void =>
      this.refuseReservedName(name, span);
    const checkBlocks = (blocks: readonly VarBlock[]): void => {
      for (const block of blocks) {
        for (const decl of block.declarations) {
          for (const n of decl.names) check(n, decl.sourceSpan);
        }
      }
    };
    for (const prog of ast.programs) {
      check(prog.name, prog.sourceSpan);
      checkBlocks(prog.varBlocks);
      for (const method of prog.methods) {
        check(method.name, method.sourceSpan);
        checkBlocks(method.varBlocks);
      }
    }
    for (const fn of ast.functions) {
      if (fn.name.toUpperCase() !== "MOVE") check(fn.name, fn.sourceSpan);
      checkBlocks(fn.varBlocks);
    }
    for (const fb of ast.functionBlocks) {
      check(fb.name, fb.sourceSpan);
      checkBlocks(fb.varBlocks);
      for (const method of fb.methods) {
        check(method.name, method.sourceSpan);
        checkBlocks(method.varBlocks);
      }
    }
    for (const type of ast.types) {
      check(type.name, type.sourceSpan);
      const def = type.definition;
      if (def.kind === "EnumDefinition") {
        for (const m of def.members) check(m.name, m.sourceSpan);
      } else if (def.kind === "StructDefinition") {
        for (const field of ownFields(def)) {
          for (const n of field.names) check(n, field.sourceSpan);
        }
      }
    }
    checkBlocks(ast.globalVarBlocks);
    for (const cfg of ast.configurations) {
      check(cfg.name, cfg.sourceSpan);
      checkBlocks(cfg.varBlocks);
      for (const res of cfg.resources) {
        check(res.name, res.sourceSpan);
        for (const task of res.tasks) check(task.name, task.sourceSpan);
        for (const inst of res.programInstances) {
          check(inst.instanceName, inst.sourceSpan);
        }
      }
    }
  }

  /** Refuse the declared `name` where it is one of {@link validateReservedNames}. */
  private refuseReservedName(name: string, span: SourceSpan): void {
    if (!["ON", "STEP", "MOVE"].includes(name.toUpperCase())) return;
    this.addError(
      `${name} is a reserved name`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * Resolve a type name to its registered type (preserves enum typeKind)
   * or fall back to a generic elementary type for unknown/user-defined types.
   */
  private resolveVarType(typeName: string): EnumType | ElementaryType {
    const typeSymbol = this.symbolTables.lookupType(typeName);
    return typeSymbol?.resolvedType
      ? (typeSymbol.resolvedType as EnumType | ElementaryType)
      : { typeKind: "elementary" as const, name: typeName, sizeBits: 0 };
  }

  /**
   * The library enumeration a TYPE of the sources aliases (`TYPE A : LColor`),
   * through aliases of the sources; undefined otherwise.
   */
  private libraryEnumBehindAlias(
    ast: CompilationUnit,
    typeDecl: TypeDeclaration,
  ): EnumType | undefined {
    let def = typeDecl.definition;
    for (let depth = 0; depth < 32; depth++) {
      if (
        def.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        (def.referenceKind ?? "none") !== "none"
      ) {
        return undefined;
      }
      const upper = def.name.toUpperCase();
      const own = typeNamed(ast, upper);
      if (own === undefined) {
        const sym = this.symbolTables.lookupType(upper);
        return sym !== undefined &&
          this.symbolTables.globalScope.definedByLibrary(upper) &&
          sym.resolvedType?.typeKind === "enum"
          ? (sym.resolvedType as EnumType)
          : undefined;
      }
      def = own.definition;
    }
    return undefined;
  }

  /**
   * Build symbol tables from the AST.
   */
  private buildSymbolTables(ast: CompilationUnit): void {
    // Register type declarations
    for (const typeDecl of ast.types) {
      try {
        // Use enum typeKind for EnumDefinition so CASE and type checks work correctly
        // An alias of an enumeration is that enumeration.
        const aliased = enumBehindAlias(ast.types, typeDecl);
        const resolvedType: EnumType | ElementaryType =
          aliased !== undefined && aliased.definition.kind === "EnumDefinition"
            ? {
                typeKind: "enum" as const,
                name: aliased.name,
                values: aliased.definition.members.map((m) => m.name),
              }
            : (this.libraryEnumBehindAlias(ast, typeDecl) ?? {
                typeKind: "elementary" as const,
                name: typeDecl.name,
                sizeBits: 0,
              });
        this.symbolTables.globalScope.defineOrReplace({
          name: typeDecl.name,
          kind: "type",
          declaration: typeDecl,
          resolvedType,
        });

        // Surface each enum member as a separate `EnumValueSymbol`
        // in the global scope.  Type-checking uses the
        // `enumMemberMap` built below for resolution, but
        // autocomplete walks `scope.getAllSymbols()` — without
        // these entries, bare enum values (`Stopped`, `Running`, …)
        // never appear in the suggestion list even though the
        // language accepts them.  Skip names already claimed by a
        // real symbol (e.g. a global variable with the same
        // identifier) to avoid silently shadowing them.
        // An inline enumeration's members belong to its POU, not the global scope.
        if (
          typeDecl.definition.kind === "EnumDefinition" &&
          typeDecl.inline?.owner === undefined &&
          typeDecl.qualifiedOnly !== true
        ) {
          typeDecl.definition.members.forEach((member, index) => {
            // Only a library enumeration's value of the name gives way
            const existing = this.symbolTables.globalScope.lookup(member.name);
            if (
              this.symbolTables.globalScope.hasLocal(member.name) &&
              !(
                existing?.kind === "enumValue" &&
                this.symbolTables.globalScope.definedByLibrary(member.name)
              )
            ) {
              return;
            }
            this.symbolTables.globalScope.defineOrReplace({
              name: member.name,
              kind: "enumValue",
              enumType: typeDecl.name,
              // Ordinal default; explicit values (`MEMBER := 5`) are
              // resolved by the analyzer's expression pass elsewhere
              // and not consumed by autocomplete.
              value: index,
            });
          });
        }
      } catch (err) {
        if (err instanceof Error) {
          this.addError(
            err.message,
            typeDecl.sourceSpan.startLine,
            typeDecl.sourceSpan.startCol,
            typeDecl.sourceSpan.file,
          );
        }
      }
    }

    // Build reverse lookup map: enum member name → owning enum type; a
    // library enumeration's values only where no name of the sources is one
    const ownTypes = new Set(ast.types.map((t) => t.name.toUpperCase()));
    this.enumMemberMap = withLibraryEnumMembers(
      buildEnumMemberMap(
        ast.types
          .filter(
            (t) =>
              t.definition.kind === "EnumDefinition" &&
              t.inline?.owner === undefined &&
              t.qualifiedOnly !== true,
          )
          .map((t) => ({
            name: t.name,
            members:
              t.definition.kind === "EnumDefinition"
                ? t.definition.members.map((m) => m.name)
                : [],
          })),
      ),
      this.symbolTables.globalScope.getAllSymbols().flatMap((sym) =>
        sym.kind === "type" &&
        sym.resolvedType?.typeKind === "enum" &&
        // the enumeration itself, not an alias of it
        (sym.resolvedType as EnumType).name.toUpperCase() ===
          sym.name.toUpperCase() &&
        (sym.declaration as TypeDeclaration | undefined)?.qualifiedOnly !==
          true &&
        !ownTypes.has(sym.name.toUpperCase()) &&
        this.symbolTables.globalScope.definedByLibrary(sym.name)
          ? [
              {
                name: sym.name,
                members: (sym.resolvedType as EnumType).values,
                ...(sym.declaredName !== undefined
                  ? { declaredName: sym.declaredName }
                  : {}),
              },
            ]
          : [],
      ),
      sourceNamesOverLibraryEnums(ast),
    );

    // Register function declarations
    for (const funcDecl of ast.functions) {
      this.refuseVariableNamedAsFunction(funcDecl);
      try {
        const returnType =
          funcDecl.returnType === undefined
            ? undefined
            : this.resolveVarType(funcDecl.returnType.name.toUpperCase());
        this.symbolTables.globalScope.defineOrReplace({
          name: funcDecl.name,
          kind: "function",
          declaration: funcDecl,
          ...(returnType !== undefined ? { returnType } : {}),
          parameters: [],
        });

        // Create local scope for function
        const scope = this.symbolTables.createFunctionScope(funcDecl.name);
        this.buildVarBlockSymbols(
          funcDecl.varBlocks,
          scope,
          "function",
          funcDecl.name,
          false,
        );
      } catch (err) {
        if (err instanceof Error) {
          this.addError(
            err.message,
            funcDecl.sourceSpan.startLine,
            funcDecl.sourceSpan.startCol,
            funcDecl.sourceSpan.file,
          );
        }
      }
    }

    // Register function block declarations
    for (const fbDecl of ast.functionBlocks) {
      try {
        this.symbolTables.globalScope.defineOrReplace({
          name: fbDecl.name,
          kind: "functionBlock",
          declaration: fbDecl,
          inputs: [],
          outputs: [],
          inouts: [],
          locals: [],
        });

        // Create local scope for function block
        const scope = this.symbolTables.createFBScope(fbDecl.name);
        this.buildVarBlockSymbols(
          fbDecl.varBlocks,
          scope,
          "functionBlock",
          fbDecl.name,
          true,
        );

        // Create method scopes (parent = FB scope for correct lookup chain)
        this.buildMethodScopes(fbDecl.name, fbDecl.methods);
      } catch (err) {
        if (err instanceof Error) {
          this.addError(
            err.message,
            fbDecl.sourceSpan.startLine,
            fbDecl.sourceSpan.startCol,
            fbDecl.sourceSpan.file,
          );
        }
      }
    }

    // A base FB's members are in scope in the blocks that extend it
    this.symbolTables.linkInheritedScopes(ast.functionBlocks);

    // Register interface declarations as types (so they can be used in IMPLEMENTS and var types)
    for (const ifaceDecl of ast.interfaces) {
      for (const name of [ifaceDecl.name, ...(ifaceDecl.aliases ?? [])]) {
        try {
          const resolvedType: ElementaryType = {
            typeKind: "elementary",
            name: ifaceDecl.name,
            sizeBits: 0,
          };
          this.symbolTables.globalScope.defineOrReplace({
            name,
            kind: "type",
            declaration:
              undefined as unknown as import("../frontend/ast.js").TypeDeclaration,
            resolvedType,
          });
        } catch (err) {
          if (err instanceof Error) {
            this.addError(
              err.message,
              ifaceDecl.sourceSpan.startLine,
              ifaceDecl.sourceSpan.startCol,
              ifaceDecl.sourceSpan.file,
            );
          }
        }
      }
    }

    // Register program declarations
    for (const progDecl of ast.programs) {
      try {
        this.symbolTables.globalScope.defineOrReplace({
          name: progDecl.name,
          kind: "program",
          declaration: progDecl,
          variables: [],
        });

        // Create local scope for program
        const scope = this.symbolTables.createProgramScope(progDecl.name);
        this.buildVarBlockSymbols(
          progDecl.varBlocks,
          scope,
          "program",
          progDecl.name,
          true,
        );
        // Program methods: parent = program scope. A method refused for want
        // of program_methods is still registered, so calls to it add nothing.
        this.buildMethodScopes(progDecl.name, progDecl.methods);
      } catch (err) {
        if (err instanceof Error) {
          this.addError(
            err.message,
            progDecl.sourceSpan.startLine,
            progDecl.sourceSpan.startCol,
            progDecl.sourceSpan.file,
          );
        }
      }
    }

    // Register global variable declarations
    for (const block of ast.globalVarBlocks) {
      this.validateVarModifiers(block, true);
      for (const decl of block.declarations) {
        // An `AT` operand on a TOP-LEVEL global is checked here, per
        // declaration, because nothing downstream looks at it: codegen emits
        // these as plain `inline` storage and only CONFIGURATION VAR_GLOBALs
        // reach `locatedVars[]` / `locatedGlobals[]`.
        //
        // The two cases part company on whether the source can be compiled at
        // all. An unresolved alias cannot: no address exists for it, so it is
        // an error, exactly as it is in a POU — left unchecked it compiled
        // clean and produced an unlocated variable, the silent failure the
        // alias diagnostic exists to prevent, newly reachable because this
        // grammar now accepts an identifier wherever it accepts an address. A
        // well-formed `%` address is a compilable program whose address this
        // compiler cannot bind, so it warns and carries on: the variable is
        // built, unlocated, and the user is told where to move it rather than
        // having a build refused over something that used to pass.
        if (decl.address) {
          if (isWildcardAddress(decl.address)) {
            // A partly specified location: no fixed slot to warn about
          } else if (parseAddress(decl.address)) {
            this.addWarning(
              `Located variable '${decl.names[0] ?? ""}' at ${decl.address} is declared in a top-level VAR_GLOBAL, ` +
                `where the compiler cannot bind it, so the address is ignored. ` +
                `Move it to CONFIGURATION VAR_GLOBAL to have it located.`,
              decl.sourceSpan.startLine,
              decl.sourceSpan.startCol,
              decl.sourceSpan.file,
            );
          } else {
            this.addError(
              unusableAddressMessage(decl),
              decl.sourceSpan.startLine,
              decl.sourceSpan.startCol,
              decl.sourceSpan.file,
            );
          }
        }
        for (const name of decl.names) {
          try {
            const varType = this.resolveVarType(decl.type.name);
            // A user global shadows a same-named library symbol.
            const scope = this.symbolTables.globalScope;
            const define = scope.definedByLibrary(name)
              ? scope.defineOrReplace.bind(scope)
              : scope.define.bind(scope);
            if (block.isConstant) {
              define({
                name,
                kind: "constant",
                declaration: decl,
                type: varType,
              });
            } else {
              define({
                name,
                kind: "variable",
                declaration: decl,
                type: varType,
                isInput: false,
                isOutput: false,
                isInOut: false,
                isExternal: false,
                isGlobal: true,
                isRetain: block.isRetain,
                address: decl.address,
              });
            }
          } catch (err) {
            if (err instanceof Error) {
              this.addError(
                err.message,
                decl.sourceSpan.startLine,
                decl.sourceSpan.startCol,
                decl.sourceSpan.file,
              );
            }
          }
        }
      }
    }
  }

  /**
   * Create a scope per method of an FB or a program, holding the method's
   * own VARs and its return variable (`MethodName := value`).
   */
  private buildMethodScopes(
    ownerName: string,
    methods: readonly MethodDeclaration[],
  ): void {
    for (const method of methods) {
      try {
        const methodScope = this.symbolTables.createMethodScope(
          ownerName,
          method.name,
        );
        this.buildVarBlockSymbols(
          method.varBlocks,
          methodScope,
          "functionBlock",
          ownerName,
          false,
          method.name,
        );
        this.refuseSelfReadingInstances(method);
        if (method.returnType) {
          const retType = this.resolveVarType(method.returnType.name);
          methodScope.define({
            name: method.name,
            kind: "variable",
            type: retType,
            declaration: undefined as unknown as VarDeclaration,
            isInput: false,
            isOutput: false,
            isInOut: false,
            isExternal: false,
            isGlobal: false,
            isRetain: false,
          });
        }
      } catch (methodErr) {
        if (methodErr instanceof Error) {
          this.addError(
            methodErr.message,
            method.sourceSpan.startLine,
            method.sourceSpan.startCol,
            method.sourceSpan.file,
          );
        }
      }
    }
  }

  /**
   * Build symbols from variable blocks.
   */
  private buildVarBlockSymbols(
    varBlocks: CompilationUnit["programs"][0]["varBlocks"],
    scope: ReturnType<typeof this.symbolTables.createProgramScope>,
    scopeType: "program" | "function" | "functionBlock",
    scopeName: string,
    /**
     * Whether declarations here belong to something with instance storage.
     *
     * False for a FUNCTION and for a METHOD: neither has an instance, their
     * locals are stack temporaries, and RETAIN over a stack slot is
     * meaningless. `scopeType` cannot answer this — a method reports
     * "functionBlock" so its located variables are rejected the same way an
     * FB's are, and overloading it would change that unrelated rule.
     */
    hasInstanceState: boolean,
    methodName?: string,
  ): void {
    for (const block of varBlocks) {
      this.validateVarModifiers(block, hasInstanceState);

      for (const decl of block.declarations) {
        for (const name of decl.names) {
          try {
            const varType = this.resolveVarType(decl.type.name);
            if (block.isConstant && block.blockType !== "VAR_IN_OUT") {
              scope.define({
                name,
                kind: "constant",
                declaration: decl,
                type: varType,
                ...(block.blockType === "VAR_INPUT"
                  ? { isInput: true as const }
                  : {}),
                ...(block.blockType === "VAR_EXTERNAL"
                  ? { isExternal: true as const }
                  : {}),
              });
            } else {
              scope.define({
                name,
                kind: "variable",
                declaration: decl,
                type: varType,
                isInput: block.blockType === "VAR_INPUT",
                isOutput: block.blockType === "VAR_OUTPUT",
                isInOut: block.blockType === "VAR_IN_OUT",
                isExternal: block.blockType === "VAR_EXTERNAL",
                isGlobal: block.blockType === "VAR_GLOBAL",
                isRetain: block.isRetain,
                address: decl.address,
                ...(block.isConstant && block.blockType === "VAR_IN_OUT"
                  ? { isInOutConstant: true as const }
                  : {}),
              });
            }

            // Track located variables for validation.
            //
            // Only VAR and VAR_GLOBAL may own an address (see
            // LOCATABLE_BLOCK_TYPES). Report and do NOT record the declaration,
            // so a located VAR_EXTERNAL cannot also collide with the global that
            // legitimately claims the address.
            if (
              decl.address &&
              !isWildcardAddress(decl.address) &&
              !LOCATABLE_BLOCK_TYPES.has(block.blockType)
            ) {
              this.addError(
                `Variable '${name}' in ${block.blockType} cannot have a location ('AT ${decl.address}'). Only VAR and VAR_GLOBAL declarations may be located.` +
                  (block.blockType === "VAR_EXTERNAL"
                    ? ` A VAR_EXTERNAL references storage owned by a CONFIGURATION VAR_GLOBAL — declare the address on that VAR_GLOBAL and drop it here.`
                    : ` Move '${name}' to a VAR block, or to CONFIGURATION VAR_GLOBAL if other POUs need it.`),
                decl.sourceSpan.startLine,
                decl.sourceSpan.startCol,
                decl.sourceSpan.file,
              );
            } else if (decl.address && !isWildcardAddress(decl.address)) {
              const parsed = parseAddress(decl.address);
              if (parsed) {
                this.locatedVars.push({
                  name,
                  address: decl.address,
                  parsed,
                  typeName: decl.type.name,
                  scopeType,
                  scopeName,
                  ...(methodName !== undefined ? { methodName } : {}),
                  declaration: decl,
                });
              } else {
                this.addError(
                  unusableAddressMessage(decl),
                  decl.sourceSpan.startLine,
                  decl.sourceSpan.startCol,
                  decl.sourceSpan.file,
                );
              }
            }
          } catch (err) {
            if (err instanceof Error) {
              this.addError(
                err.message,
                decl.sourceSpan.startLine,
                decl.sourceSpan.startCol,
                decl.sourceSpan.file,
              );
            }
          }
        }
      }
    }
  }

  /** The members a block inherits from library blocks: a PROGRAM of their name is hidden in it. */
  private recordLibraryBaseMembers(ast: CompilationUnit): void {
    if (ast.programs.length === 0) return;
    for (const fb of ast.functionBlocks) {
      delete fb.libraryBaseMembers;
      if (
        fb.extends === undefined ||
        blockNamed(ast, fb.extends.toUpperCase()) !== undefined
      ) {
        continue;
      }
      const methods: string[] = [];
      const properties: string[] = [];
      const seen = new Set<FunctionBlockSymbol>();
      let base = this.symbolTables.lookupFunctionBlock(fb.extends);
      while (base?.libraryName !== undefined && !seen.has(base)) {
        seen.add(base);
        methods.push(
          ...(base.libraryMethodNames ?? []),
          ...(base.libraryMethods?.() ?? []).map((m) => m.name),
        );
        properties.push(
          ...(base.declaration.properties ?? []).map((p) => p.name),
        );
        base = this.symbolTables.lookupFunctionBlockBase(base);
      }
      fb.libraryBaseMembers = {
        methods: methods.map((n) => n.toUpperCase()),
        properties: properties.map((n) => n.toUpperCase()),
      };
    }
  }

  /**
   * Validate IEC 61131-3 semantic rules.
   */
  private validateSemantics(ast: CompilationUnit): void {
    this.recordLibraryBaseMembers(ast);
    const reaches = findProgramReaches(ast);
    this.reachedMemberNodes = new Set(
      hasFeature(this.features, FEATURES.program_methods)
        ? reaches.flatMap((r) => (r.kind === "member" ? [r.node] : []))
        : [],
    );

    // A TYPE may not hold itself by value
    this.validateTypeContainmentCycles(ast);

    // An integer division or MOD by the constant 0
    this.validateConstantZeroDivisors([ast]);

    for (const { message, span } of retainedAddresses(ast, this.symbolTables)) {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }

    // Validate undeclared variable usage
    this.validateUndeclaredVariables(ast);

    for (const config of ast.configurations) {
      for (const block of config.varBlocks) {
        // Any other block is refused as such by the project model
        if (block.blockType === "VAR_GLOBAL") {
          this.validateVarModifiers(block, true);
        }
      }
    }

    // Validate located variables
    this.validateLocatedVariables(ast);
    this.refuseLocatedFields(ast.types);

    // Validate CONSTANT assignment restrictions
    this.validateConstantAssignments(ast);

    // A VAR_EXTERNAL of a VAR_GLOBAL CONSTANT is CONSTANT too
    this.validateExternalConstness(ast);

    // Validate OOP property/member name collisions
    this.validatePropertyNameCollisions(ast);
    this.validateMethodNameCollisions(ast);

    // Validate OOP modifier contradictions
    this.validateOOPModifiers(ast);

    // Validate abstract FB instantiation
    this.validateAbstractInstantiation(ast);

    // Validate property write access (read-only check)
    this.validatePropertyAccess(ast);

    // Variable access specifiers only on a FUNCTION_BLOCK's VAR sections
    this.validateVarAccessSpecifiers(ast);
    if (hasFeature(this.features, FEATURES.var_stat)) {
      checkStaticVariables(
        ast,
        {
          isVariableGlobal: (name) => {
            const symbol = this.symbolTables.globalScope.lookup(name);
            return symbol?.kind === "variable" && !isConstantSymbol(symbol);
          },
          isUserFunction: (name) =>
            this.symbolTables.lookupFunction(name) !== undefined,
          inherited: (fb) => {
            const names = new Map<string, Own>();
            const add = (of: ReadonlyMap<string, Own>): void => {
              for (const [n, kind] of of) if (!names.has(n)) names.set(n, kind);
            };
            const own = this.symbolTables.lookupFunctionBlock(fb.name);
            for (
              let base = own && this.symbolTables.lookupFunctionBlockBase(own);
              base !== undefined && base !== own;
              base = this.symbolTables.lookupFunctionBlockBase(base)
            ) {
              if (base.libraryName === undefined) {
                add(namesOfBlocks(base.declaration.varBlocks));
                continue;
              }
              // A library's constant has its value only when it is an integer
              for (const v of [
                ...base.inputs,
                ...base.outputs,
                ...base.inouts,
                ...base.locals,
              ]) {
                const known = v.declaration.initialValue !== undefined;
                add(
                  new Map([
                    [
                      v.name.toUpperCase(),
                      isConstantSymbol(v) && known ? "constant" : "variable",
                    ],
                  ]),
                );
              }
            }
            return names;
          },
        },
        (message, { startLine, startCol, file }) =>
          this.addError(message, startLine, startCol, file),
      );
    }

    // Validate access modifier enforcement
    this.validateAccessModifiers(ast);

    // Program methods are callable only inside their program (C12)
    this.validateProgramMethodCalls(ast);

    // A program reached by name from another POU (feature program_methods)
    this.validateProgramAccess(ast, reaches);

    // Validate bit access bounds and ADR l-value targets
    this.validateExpressions(ast);

    // EN/ENO only on a call written as a statement or a whole right-hand side
    this.validateEnEnoPlacement([ast]);

    // Validate that structure initializers only appear where IEC allows them
    this.validateStructInitializerPlacement([ast]);
    this.validateArrayLiteralPlacement([ast]);

    // Validate that an enumeration type's default is one of its values
    this.validateEnumTypeDefaults(ast);

    // Validate that integer literals fit an IEC integer type
    this.validateLiteralRanges(ast);

    // TODO: Implement additional semantic validation
    // - Check CASE statement coverage
    // - Validate reference operations
    // - Check for unreachable code
  }

  /**
   * EN and ENO are honoured only on a call that is a statement or the whole
   * right-hand side of an assignment, where codegen wraps it. Anywhere else
   * (inside an expression, a condition, another call's argument, an initial
   * value) they are refused at the EN/ENO argument. A standard MAX, MIN,
   * LIMIT, comparison, SEL or MUX of CHAR or WCHAR keeps its nested EN/ENO.
   */
  private validateEnEnoPlacement(roots: readonly ASTNode[]): void {
    const wrapped = new Set<Expression>();
    const visit = (visitor: (node: ASTNode) => void): void => {
      for (const root of roots) walkAST(root, visitor);
    };
    // A TYPE's initial value is reached twice; one error per position
    const reported = new Set<string>();
    visit((node) => {
      if (node.kind === "FunctionCallStatement") {
        wrapped.add((node as FunctionCallStatement).call);
      } else if (node.kind === "AssignmentStatement") {
        const value = (node as AssignmentStatement).value;
        if (
          value.kind === "FunctionCallExpression" ||
          value.kind === "MethodCallExpression"
        ) {
          wrapped.add(value);
        }
      }
    });
    visit((node) => {
      if (
        node.kind !== "FunctionCallExpression" &&
        node.kind !== "MethodCallExpression"
      ) {
        return;
      }
      const call = node as FunctionCallExpression | MethodCallExpression;
      if (wrapped.has(call)) return;
      const arg = call.arguments.find(controlsCall);
      if (arg === undefined) return;
      if (
        call.kind === "FunctionCallExpression" &&
        this.typeChecker.isCharStdCall(call)
      ) {
        return;
      }
      const at = arg.sourceSpan ?? arg.value.sourceSpan;
      const key = `${at.file}:${at.startLine}:${at.startCol}`;
      if (reported.has(key)) return;
      reported.add(key);
      this.addError(
        "EN/ENO are only supported on a call written as a statement or as the whole right-hand side of an assignment",
        at.startLine,
        at.startCol,
        at.file,
      );
    });
  }

  /** Literals an earlier error already reports, left out of the literal checks. */
  private literalsReported = new Set<LiteralExpression>();

  /** Leave out of the literal checks a literal an earlier error starts at (`n := '☃'`). */
  private markReportedLiterals(ast: CompilationUnit): void {
    const at = new Set(
      this.errors.map((e) => `${e.file ?? ""}:${e.line}:${e.column}`),
    );
    if (at.size === 0) return;
    walkAST(ast, (node) => {
      if (node.kind !== "LiteralExpression") return;
      const span = (node as LiteralExpression).sourceSpan;
      if (at.has(`${span.file ?? ""}:${span.startLine}:${span.startCol}`)) {
        this.literalsReported.add(node as LiteralExpression);
      }
    });
  }

  /**
   * Literals a type cannot hold (integer, typed, LTIME, REAL) and STRING
   * characters outside Windows-1252.
   */
  private validateLiteralRanges(ast: CompilationUnit): void {
    this.validateStringLiteralNul(ast);
    this.validateStringLiteralLengths(ast);
    this.validateIntegerLiteralRange([ast]);
    this.validateStringLiteralCharset(ast);
    this.validateLtimeLiteralRange([ast]);
    this.validateRealLiteralRange([ast]);
  }

  /**
   * A stored STRING / WSTRING ends at its first NUL, so a literal is the text
   * before `$00` everywhere: warn when characters follow it, in every mode.
   */
  private validateStringLiteralNul(
    roots: CompilationUnit | readonly ASTNode[],
  ): void {
    const visit = (node: ASTNode): void => {
      if (node.kind !== "LiteralExpression") return;
      const literal = node as LiteralExpression;
      const wide = literal.literalType === "WSTRING";
      if (!wide && literal.literalType !== "STRING") return;
      const raw = literal.rawValue;
      const open = raw.search(/['"]/);
      if (open < 0) return;
      const inner = raw.slice(open + 1, raw.lastIndexOf(raw[open]!));
      const { body, dropped } = stringBodyBeforeNul(inner, wide);
      if (!dropped) return;
      const span = literal.sourceSpan;
      const nul = open + 1 + body.length;
      const before = loneCrAsLf(raw.substring(0, nul));
      const breaks = before.split("\n").length - 1;
      this.addWarning(
        `${wide ? "$0000" : "$00"} ends the ${wide ? "WSTRING" : "STRING"}; the rest of the literal is dropped`,
        span.startLine + breaks,
        breaks === 0 ? span.startCol + nul : nul - before.lastIndexOf("\n"),
        span.file,
      );
    };
    for (const root of Array.isArray(roots) ? roots : [roots]) {
      walkAST(root as ASTNode, (n) => visit(n));
    }
  }

  /**
   * The library FUNCTION_BLOCKs as declarations, found by upper-cased name,
   * each with what it inherits: `incomplete` where an archive does not list
   * every member, `unordered` where the place of an input is not known.
   */
  private libraryBlockDeclarations(): {
    find: (upper: string) => FunctionBlockDeclaration | undefined;
    incomplete: ReadonlySet<FunctionBlockDeclaration>;
    unordered: ReadonlySet<FunctionBlockDeclaration>;
  } {
    const found = new Map<string, FunctionBlockDeclaration | undefined>();
    const incomplete = new Set<FunctionBlockDeclaration>();
    const unordered = new Set<FunctionBlockDeclaration>();
    const build = (upper: string): FunctionBlockDeclaration | undefined => {
      const own = this.symbolTables.lookupFunctionBlock(upper);
      if (
        own?.libraryName === undefined ||
        own.stringLengthsRecorded !== true
      ) {
        return undefined;
      }
      const chain: FunctionBlockSymbol[] = [];
      let complete = true;
      let next: FunctionBlockSymbol | undefined = own;
      while (next !== undefined && !chain.includes(next)) {
        chain.push(next);
        const base = this.symbolTables.lookupFunctionBlockBase(next);
        if (
          next.localsRecorded !== true ||
          next.libraryMethodNames === undefined ||
          (next.declaration.extends !== undefined && base === undefined)
        ) {
          complete = false;
        }
        next = base;
      }
      const block: FunctionBlockDeclaration = {
        ...own.declaration,
        varBlocks: [...chain]
          .reverse()
          .flatMap((b) =>
            [
              ...orderedInputs(b).map(({ member }) => member),
              ...b.outputs,
              ...b.locals,
            ].flatMap(symbolVarBlock),
          ),
        methods: chain.flatMap((b) => b.libraryMethods?.() ?? []),
        properties: chain.flatMap((b) => b.declaration.properties),
      };
      delete block.extends;
      if (!complete) incomplete.add(block);
      if (chain.length > 1 || !inputOrderKnown(own)) {
        unordered.add(block);
      }
      return block;
    };
    return {
      find: (upper): FunctionBlockDeclaration | undefined => {
        if (!found.has(upper)) found.set(upper, build(upper));
        return found.get(upper);
      },
      incomplete,
      unordered,
    };
  }

  /**
   * A STRING or WSTRING literal longer than the variable, input or field it is
   * stored in is cut to that length at run time: warn, in every mode.
   */
  private validateStringLiteralLengths(ast: CompilationUnit): void {
    const typeDef = (
      name: string,
    ): TypeDeclaration["definition"] | undefined => {
      const upper = name.toUpperCase();
      const own = typeNamed(ast, upper);
      if (own !== undefined) return own.definition;
      const def = this.symbolTables.lookupType(upper)?.declaration?.definition;
      // A library type its archive does not describe names itself
      return def?.kind === "TypeReference" && def.name.toUpperCase() === upper
        ? undefined
        : def;
    };
    // STRING / WSTRING and its length, through aliases of STRING(n)
    const capacity = (
      type: TypeReference | undefined,
    ): { kind: string; max: number } | undefined => {
      for (let i = 0; i < 32 && type !== undefined; i++) {
        if (type.arrayDimensions !== undefined) return undefined;
        if ((type.referenceKind ?? "none") !== "none") return undefined;
        const name = type.name.toUpperCase();
        if (name === "STRING" || name === "WSTRING") {
          if (type.maxLength === undefined) return { kind: name, max: 254 };
          return typeof type.maxLength === "number"
            ? { kind: name, max: type.maxLength }
            : undefined;
        }
        const def = typeDef(name);
        type = def?.kind === "TypeReference" ? def : undefined;
      }
      return undefined;
    };
    // The element type of an ARRAY type reference, inline or a TYPE
    const elementOf = (
      type: TypeReference,
      depth = 0,
    ): TypeReference | undefined => {
      if (type.arrayDimensions !== undefined) {
        return type.elementTypeName !== undefined &&
          type.elementReferenceChain === undefined
          ? {
              kind: "TypeReference",
              sourceSpan: type.sourceSpan,
              name: type.elementTypeName,
              isReference: false,
              referenceKind: "none",
              ...(type.elementMaxLength !== undefined
                ? { maxLength: type.elementMaxLength }
                : {}),
            }
          : undefined;
      }
      const def = typeDef(type.name);
      if (def?.kind === "ArrayDefinition") return def.elementType;
      return def?.kind === "TypeReference" && depth < 32
        ? elementOf(def, depth + 1)
        : undefined;
    };
    const libraryBlocks = this.libraryBlockDeclarations();
    const findFb = (name: string): FunctionBlockDeclaration | undefined =>
      blockNamed(ast, name.toUpperCase()) ??
      libraryBlocks.find(name.toUpperCase());
    /**
     * The variable blocks `fb` inherits through EXTENDS, root ancestor first;
     * undefined when an ancestor is not in this unit or the chain loops.
     */
    const inheritedBlocks = (
      fb: FunctionBlockDeclaration,
    ): VarBlock[] | undefined => {
      const chain: FunctionBlockDeclaration[] = [];
      let parentName = fb.extends;
      while (parentName !== undefined) {
        const parent = findFb(parentName);
        if (
          parent === undefined ||
          parent === fb ||
          chain.includes(parent) ||
          libraryBlocks.incomplete.has(parent)
        ) {
          return undefined;
        }
        chain.unshift(parent);
        parentName = parent.extends;
      }
      return chain.flatMap((p) => p.varBlocks);
    };
    /** A FUNCTION_BLOCK's own and inherited variables, when its EXTENDS chain is known. */
    const fbVars = (
      fb: FunctionBlockDeclaration,
    ): VarDeclaration[] | undefined => {
      const inherited = inheritedBlocks(fb);
      return inherited === undefined
        ? undefined
        : [...inherited, ...fb.varBlocks].flatMap((b) => b.declarations);
    };
    // A STRUCT's fields, or a FUNCTION_BLOCK's variables (an instance initialiser)
    const fieldsOf = (
      type: TypeReference,
      depth = 0,
    ): VarDeclaration[] | undefined => {
      if (
        type.arrayDimensions === undefined &&
        (type.referenceKind ?? "none") === "none"
      ) {
        const fb = findFb(type.name);
        if (fb !== undefined) return fbVars(fb);
        const program = declarationNamed(ast.programs, type.name.toUpperCase());
        if (program !== undefined) {
          return program.varBlocks.flatMap((b) => b.declarations);
        }
      }
      const def = typeDef(type.name);
      if (def?.kind === "StructDefinition") return def.fields;
      return def?.kind === "TypeReference" &&
        def.arrayDimensions === undefined &&
        depth < 32
        ? fieldsOf(def, depth + 1)
        : undefined;
    };
    const memberType = (
      type: TypeReference,
      name: string,
    ): TypeReference | undefined => {
      const upper = name.toUpperCase();
      const field = fieldsOf(type)?.find((f) =>
        f.names.some((n) => n.toUpperCase() === upper),
      )?.type;
      if (field !== undefined) return field;
      // A PROPERTY of an FB or of a base in the unit
      let fb =
        type.arrayDimensions === undefined &&
        (type.referenceKind ?? "none") === "none"
          ? findFb(type.name)
          : undefined;
      const seen = new Set<FunctionBlockDeclaration>();
      while (fb !== undefined && !seen.has(fb)) {
        seen.add(fb);
        const prop = declarationNamed(fb.properties, upper);
        if (prop !== undefined) return prop.type;
        fb = fb.extends === undefined ? undefined : findFb(fb.extends);
      }
      return undefined;
    };
    // `type` without its reference level
    const plainOf = (type: TypeReference): TypeReference => {
      const plain: TypeReference = { ...type, referenceKind: "none" };
      delete plain.referenceChain;
      return plain;
    };
    // `type` read through one REF_TO / POINTER TO; undefined for anything else
    const derefOf = (type: TypeReference): TypeReference | undefined => {
      const chain = type.referenceChain ?? [type.referenceKind ?? "none"];
      if (chain.length !== 1 || chain[0] === "none") return undefined;
      if (chain[0] === "reference_to") return undefined;
      return plainOf(type);
    };
    // A REFERENCE TO is written through: its target's type
    const throughReference = (
      type: TypeReference | undefined,
    ): TypeReference | undefined =>
      type !== undefined &&
      type.referenceKind === "reference_to" &&
      (type.referenceChain?.length ?? 1) === 1
        ? plainOf(type)
        : type;
    /** The declared type a variable access reaches, or undefined when unsure. */
    const pathType = (
      expr: Expression,
      scope: NameScope<TypeReference>,
    ): TypeReference | undefined => {
      if (expr.kind !== "VariableExpression") return undefined;
      let type = scope.get(expr.name.toUpperCase());
      let steps = expr.accessChain;
      if (steps === undefined) {
        // Without the ordered chain only one kind of selector is certain
        const kinds =
          (expr.subscripts.length > 0 ? 1 : 0) +
          (expr.fieldAccess.length > 0 ? 1 : 0) +
          (expr.isDereference ? 1 : 0);
        if (kinds > 1) return undefined;
        steps = expr.isDereference
          ? [{ kind: "dereference" }]
          : expr.subscripts.length > 0
            ? [{ kind: "subscript", indices: expr.subscripts }]
            : expr.fieldAccess.map((name) => ({ kind: "field", name }));
      }
      for (const step of steps) {
        if (type === undefined) return undefined;
        if (step.kind === "dereference") {
          type = derefOf(type);
        } else if (step.kind === "subscript") {
          const array = throughReference(type)!;
          const def = typeDef(array.name);
          const rank =
            array.arrayDimensions?.length ??
            (def?.kind === "ArrayDefinition"
              ? def.dimensions.length
              : undefined);
          // One index per dimension, or the element is not reached
          type = rank === step.indices.length ? elementOf(array) : undefined;
        } else {
          type = memberType(throughReference(type)!, step.name);
        }
      }
      return throughReference(type);
    };
    const warned = new Set<string>();
    const check = (
      value: Expression | undefined,
      type: TypeReference | undefined,
    ): void => {
      if (value === undefined || type === undefined) return;
      if (value.kind === "ArrayLiteralExpression") {
        const element = elementOf(type);
        for (const e of value.elements) check(e, element);
        return;
      }
      if (value.kind === "StructInitializerExpression") {
        const fields = fieldsOf(type);
        for (const el of value.elements) {
          const upper = el.name.toUpperCase();
          check(
            el.value,
            fields?.find((f) => f.names.some((n) => n.toUpperCase() === upper))
              ?.type,
          );
        }
        return;
      }
      const target = capacity(type);
      if (target === undefined || value.kind !== "LiteralExpression") return;
      const wide = value.literalType === "WSTRING";
      if (!wide && value.literalType !== "STRING") return;
      if ((target.kind === "WSTRING") !== wide) return;
      const { max, kind } = target;
      // From the opening quote, so a `#` inside the text is not a type prefix
      const raw = value.rawValue;
      const quoted = raw.slice(Math.max(0, raw.search(/['"]/)));
      // What is stored: the text before a $00
      const q = quoted[0] ?? "'";
      const body = stringBodyBeforeNul(
        quoted.slice(1, quoted.lastIndexOf(q)),
        wide,
      ).body;
      const length = charLiteralUnits(
        `${wide ? "WSTRING" : "STRING"}#${q}${body}${q}`,
      ).units.length;
      if (length <= max) return;
      // A repeated array element, `[3('abc')]`, is one literal: warn once
      const at = `${value.sourceSpan.file}:${value.sourceSpan.startLine}:${value.sourceSpan.startCol}`;
      if (warned.has(at)) return;
      warned.add(at);
      // A WSTRING holds UTF-16 code units, which a character may take two of
      const unit = wide
        ? length === 1
          ? "UTF-16 code unit"
          : "UTF-16 code units"
        : length === 1
          ? "character"
          : "characters";
      this.addWarning(
        `A ${kind} literal of ${length} ${unit} is longer than ${kind}(${max}): it is cut to ${max}`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
    };
    const inputsOf = (
      blocks: readonly VarBlock[],
    ): TypeReference[] & { names?: string[]; positional?: boolean } => {
      const out: TypeReference[] & { names?: string[]; positional?: boolean } =
        [];
      out.names = [];
      for (const b of blocks) {
        if (b.blockType !== "VAR_INPUT" && b.blockType !== "VAR_IN_OUT")
          continue;
        for (const d of b.declarations) {
          for (const n of d.names) {
            out.push(
              b.blockType === "VAR_INPUT" ? d.type : { ...d.type, name: "" },
            );
            out.names.push(n.toUpperCase());
          }
        }
      }
      return out;
    };
    const globals = new Map<string, TypeReference>();
    const addDecls = (
      blocks: readonly VarBlock[],
      into: NameScope<TypeReference>,
    ): void => {
      for (const block of blocks) {
        for (const decl of block.declarations) {
          for (const name of decl.names)
            into.set(name.toUpperCase(), decl.type);
          check(decl.initialValue, decl.type);
        }
      }
    };
    addDecls(ast.globalVarBlocks, globals);
    for (const config of ast.configurations)
      addDecls(config.varBlocks, globals);
    // Library globals, for the subscript counts (their types are TypeReferences)
    for (const sym of this.symbolTables.globalScope.getAllSymbols()) {
      if (sym.kind !== "variable") continue;
      const declared = sym.declaration as VarDeclaration | undefined;
      if (
        declared?.type !== undefined &&
        !globals.has(sym.name.toUpperCase())
      ) {
        globals.set(sym.name.toUpperCase(), declared.type);
      }
    }
    // `MAIN.x`: a member of the PROGRAM's one instance
    for (const { name, sourceSpan } of ast.programs) {
      if (globals.has(name.toUpperCase())) continue;
      globals.set(name.toUpperCase(), {
        kind: "TypeReference",
        sourceSpan,
        name,
        isReference: false,
        referenceKind: "none",
      });
    }
    for (const typeDecl of ast.types) {
      if (typeDecl.definition.kind !== "StructDefinition") continue;
      for (const field of ownFields(typeDecl.definition)) {
        check(field.initialValue, field.type);
      }
    }
    /** The inputs of FUNCTION_BLOCK type `type` of the unit, when its chain is known. */
    const fbInputs = (
      type: TypeReference | undefined,
    ): ReturnType<typeof inputsOf> | undefined => {
      if (
        type === undefined ||
        type.arrayDimensions !== undefined ||
        (type.referenceKind ?? "none") !== "none"
      ) {
        return undefined;
      }
      const fb = findFb(type.name);
      const inherited = fb === undefined ? undefined : inheritedBlocks(fb);
      if (fb === undefined || inherited === undefined) return undefined;
      const inputs = inputsOf([...inherited, ...fb.varBlocks]);
      // Positional order across an EXTENDS chain is not checked
      if (inherited.length > 0 || libraryBlocks.unordered.has(fb)) {
        inputs.positional = false;
      }
      return inputs;
    };
    /** METHOD `name` of `fb` or of a FUNCTION_BLOCK it extends in the unit. */
    const methodOf = (
      fb: FunctionBlockDeclaration | undefined,
      name: string,
    ): MethodDeclaration | undefined => {
      const upper = name.toUpperCase();
      const seen = new Set<FunctionBlockDeclaration>();
      while (fb !== undefined && !seen.has(fb)) {
        seen.add(fb);
        const m = declarationNamed(fb.methods, upper);
        if (m !== undefined) return m;
        fb = fb.extends === undefined ? undefined : findFb(fb.extends);
      }
      return undefined;
    };
    /** The inputs of `owner.name(...)`: a METHOD of an FB, or an FB instance member. */
    const memberCallInputs = (
      owner: TypeReference | undefined,
      name: string,
    ): ReturnType<typeof inputsOf> | undefined => {
      if (owner === undefined) return undefined;
      const fb =
        owner.arrayDimensions === undefined &&
        (owner.referenceKind ?? "none") === "none"
          ? findFb(owner.name)
          : undefined;
      const method = methodOf(fb, name);
      if (method !== undefined) return inputsOf(method.varBlocks);
      return fbInputs(memberType(owner, name));
    };
    const callInputs = (
      call: FunctionCallExpression,
      scope: NameScope<TypeReference>,
      ownMethod?: (name: string) => MethodDeclaration | undefined,
    ): ReturnType<typeof inputsOf> | undefined => {
      // An FB instance reached by an expression, `arr[0](...)`
      if (call.instance !== undefined) {
        return fbInputs(pathType(call.instance, scope));
      }
      const parts = call.functionName.toUpperCase().split(".");
      if (parts.length > 1) {
        // `f.M(...)`, `s.f(...)`: the owner is reached through the members
        let owner = throughReference(scope.get(parts[0]!));
        for (const part of parts.slice(1, -1)) {
          owner =
            owner === undefined
              ? undefined
              : throughReference(memberType(owner, part));
        }
        return memberCallInputs(owner, parts[parts.length - 1]!);
      }
      const upper = parts[0]!;
      const local = scope.get(upper);
      if (local !== undefined) return fbInputs(local);
      // The POU's own METHOD before a FUNCTION of the same name
      const method = ownMethod?.(upper);
      if (method !== undefined) return inputsOf(method.varBlocks);
      const fn = declarationNamed(ast.functions, upper);
      if (fn !== undefined) return inputsOf(fn.varBlocks);
      const library = this.symbolTables.lookupFunction(upper);
      return library?.stringLengthsRecorded === true &&
        library.libraryName !== STD_FUNCTIONS_LIBRARY
        ? inputsOf(library.parameters.flatMap(symbolVarBlock))
        : undefined;
    };
    const checkArgs = (
      args: Argument[],
      inputs: ReturnType<typeof inputsOf> | undefined,
    ): void => {
      if (inputs === undefined) return;
      const userArgs = stripEnEno(args);
      const claimed = new Set(
        userArgs.flatMap((a) =>
          a.name === undefined || a.isOutput ? [] : [a.name.toUpperCase()],
        ),
      );
      const free =
        inputs.positional === false
          ? []
          : inputs.filter((_, i) => !claimed.has(inputs.names![i]!));
      let position = 0;
      for (const arg of userArgs) {
        if (arg.isOutput) continue;
        const type =
          arg.name === undefined
            ? inputs.positional === false
              ? undefined
              : free[position++]
            : inputs[inputs.names!.indexOf(arg.name.toUpperCase())];
        check(arg.value, type);
      }
    };
    /** The arguments of the calls in `root`: a statement or an initial value. */
    const checkCalls = (
      root: ASTNode,
      scope: NameScope<TypeReference>,
      ownMethod?: (name: string) => MethodDeclaration | undefined,
    ): void => {
      walkAST(root, (node) => {
        if (node.kind === "MethodCallExpression") {
          const call = node as MethodCallExpression;
          checkArgs(
            call.arguments,
            memberCallInputs(pathType(call.object, scope), call.methodName),
          );
        } else if (node.kind === "FunctionCallExpression") {
          const call = node as FunctionCallExpression;
          checkArgs(call.arguments, callInputs(call, scope, ownMethod));
        }
      });
    };
    const checkInitialCalls = (
      blocks: readonly VarBlock[],
      scope: NameScope<TypeReference>,
      ownMethod?: (name: string) => MethodDeclaration | undefined,
    ): void => {
      for (const { declarations } of blocks) {
        for (const { initialValue } of declarations) {
          if (initialValue !== undefined) {
            checkCalls(initialValue, scope, ownMethod);
          }
        }
      }
    };
    checkInitialCalls(ast.globalVarBlocks, globals);
    for (const config of ast.configurations) {
      checkInitialCalls(config.varBlocks, globals);
    }
    /**
     * Check `own`'s initial values and `body`, with `outer` (inherited and
     * owning-POU variables, outermost first) and `result` (a FUNCTION or
     * METHOD's own name) in scope but not checked again. Without `withGlobals`
     * (an EXTENDS chain not fully known) no global is in scope. `ownMethod`
     * finds a METHOD of the owning POU called by its bare name.
     */
    const checkPou = (
      own: readonly VarBlock[],
      body: Statement[],
      outer: readonly VarBlock[] = [],
      result?: { name: string; type: TypeReference | undefined },
      withGlobals = true,
      ownMethod?: (name: string) => MethodDeclaration | undefined,
    ): void => {
      const scope = nestedScope<TypeReference>(
        withGlobals ? globals : new Map(),
      );
      for (const block of outer) {
        for (const decl of block.declarations) {
          for (const name of decl.names)
            scope.set(name.toUpperCase(), decl.type);
        }
      }
      if (result?.type !== undefined) {
        scope.set(result.name.toUpperCase(), result.type);
      }
      addDecls(own, scope);
      checkInitialCalls(own, scope, ownMethod);
      for (const stmt of body) {
        walkAST(stmt as ASTNode, (node) => {
          if (node.kind === "AssignmentStatement") {
            const a = node as AssignmentStatement;
            check(a.value, pathType(a.target, scope));
          }
        });
        checkCalls(stmt as ASTNode, scope, ownMethod);
      }
    };
    /** A METHOD of `pou` (and, for an FB, of its bases) by upper-cased name. */
    const ownMethodsOf =
      (pou: ProgramDeclaration | FunctionBlockDeclaration) =>
      (name: string): MethodDeclaration | undefined =>
        pou.kind !== "FunctionBlockDeclaration"
          ? declarationNamed(pou.methods, name)
          : pou.functionsPastPrivate?.has(name.toUpperCase()) === true
            ? undefined
            : methodOf(pou, name);
    /** The GET and SET bodies of `pou`'s properties, the property's name its value. */
    const checkProperties = (
      pou: FunctionBlockDeclaration,
      outer: readonly VarBlock[],
      withGlobals: boolean,
    ): void => {
      for (const prop of pou.properties) {
        for (const [blocks, body] of [
          [prop.getterVarBlocks ?? [], prop.getter ?? []],
          [prop.setterVarBlocks ?? [], prop.setter ?? []],
        ] as const) {
          checkPou(
            blocks,
            body,
            outer,
            { name: prop.name, type: prop.type },
            withGlobals,
            ownMethodsOf(pou),
          );
        }
      }
    };
    for (const prog of ast.programs) {
      const methods = ownMethodsOf(prog);
      checkPou(prog.varBlocks, prog.body, [], undefined, true, methods);
      for (const m of prog.methods) {
        checkPou(
          m.varBlocks,
          m.body,
          prog.varBlocks,
          { name: m.name, type: m.returnType },
          true,
          methods,
        );
      }
    }
    for (const func of ast.functions) {
      checkPou(func.varBlocks, func.body, [], {
        name: func.name,
        type: func.returnType,
      });
    }
    for (const fb of ast.functionBlocks) {
      const inherited = inheritedBlocks(fb);
      const known = inherited !== undefined;
      const methods = ownMethodsOf(fb);
      checkPou(fb.varBlocks, fb.body, inherited, undefined, known, methods);
      for (const m of fb.methods) {
        checkPou(
          m.varBlocks,
          m.body,
          [...(inherited ?? []), ...fb.varBlocks],
          { name: m.name, type: m.returnType },
          known,
          methods,
        );
      }
      checkProperties(fb, [...(inherited ?? []), ...fb.varBlocks], known);
    }
  }

  /** Check every declaration's initializer against its array shape, everywhere a declaration can appear. */
  private validateInitializerShapes(ast: CompilationUnit): void {
    const visit = (root: ASTNode): void =>
      walkAST(root, (node) => {
        if (node.kind === "VarDeclaration") {
          this.checkDeclarationInitializer(node as VarDeclaration, ast);
        }
      });
    for (const root of [
      ...ast.globalVarBlocks,
      ...ast.configurations,
      ...ast.programs,
      ...ast.functions,
      ...ast.functionBlocks,
    ]) {
      visit(root);
    }
    for (const typeDecl of ast.types) {
      if (typeDecl.definition.kind !== "StructDefinition") continue;
      for (const field of ownFields(typeDecl.definition)) visit(field);
    }
    // A TYPE's own default, unless a variable that takes it was reported there
    const place = (e: {
      line: number;
      column: number;
      file?: string;
    }): string => `${e.file ?? ""}:${e.line}:${e.column}`;
    const seen = new Set(this.errors.map(place));
    for (const typeDecl of ast.types) {
      if (typeDecl.defaultValue === undefined) continue;
      const before = this.errors.length;
      this.checkValueShape(
        { name: typeDecl.name, referenceKind: "none" },
        typeDecl.defaultValue,
        typeDecl.name,
        ast,
      );
      const found = this.errors.splice(before);
      this.errors.push(...found.filter((e) => !seen.has(place(e))));
    }
  }

  /**
   * Check one declaration's initializer against its declared array shape.
   *
   * Only array literals are examined. A scalar initializer on an array is left
   * alone: it is meaningful for a STRUCT element (`data : ARRAY[…] OF INT := 0`
   * value-initialises), so rejecting it here would flag working code.
   */
  private checkDeclarationInitializer(
    decl: VarDeclaration,
    ast: CompilationUnit,
  ): void {
    if (!decl.initialValue) return;
    this.checkValueShape(
      decl.type,
      decl.initialValue,
      decl.names.join(", "),
      ast,
    );
  }

  /** checkValueShape for the type checker's stored lists; true when it reported an error. */
  private listShapeCheck(
    ast: CompilationUnit,
  ): (type: AccessType, list: Expression, name: string) => boolean {
    return (type, list, name) => {
      const before = this.errors.length;
      this.checkValueShape(type, list, name, ast);
      return this.errors.length > before;
    };
  }

  /** The array lists of `value`, given for a `type`, also inside its structure initializers. */
  private checkValueShape(
    type: AccessType,
    value: Expression,
    name: string,
    ast: CompilationUnit,
  ): void {
    if (type.referenceKind !== "none") return;
    if (value.kind === "StructInitializerExpression") {
      for (const el of value.elements) {
        const member = this.typeChecker.initializedMemberType(
          type.name,
          el.name,
        );
        if (member === undefined) continue;
        this.checkValueShape(member, el.value, `${name}.${el.name}`, ast);
      }
      return;
    }
    if (value.kind !== "ArrayLiteralExpression") return;
    // The element default every element takes (type-defaults), not a written list
    if (value.fill === true) return;
    const shape =
      resolveArrayShape(type, ast) ?? this.libraryArrayShape(type.name);
    if (!shape) return;
    if (this.checkArrayLiteralShape(value, shape, name, ast, 0)) return;
    let leaf = shape;
    for (let depth = 0; depth < 32; depth++) {
      const inner = this.elementArrayShape(leaf, ast);
      if (inner === undefined) break;
      leaf = inner;
    }
    const visit = (list: ArrayLiteralExpression): void => {
      for (const e of list.elements) {
        if (e.kind === "ArrayLiteralExpression") visit(e);
        else if (e.kind === "StructInitializerExpression") {
          this.checkValueShape(
            { name: leaf.elementTypeName, referenceKind: "none" },
            e,
            `${name}[...]`,
            ast,
          );
        }
      }
    };
    visit(value);
  }

  /** The shape of `shape`'s elements when they are arrays themselves (pointers to arrays are not). */
  private elementArrayShape(
    shape: ArrayShape,
    ast: CompilationUnit,
  ): ArrayShape | undefined {
    if (shape.elementIsReference === true) return undefined;
    return (
      resolveArrayShapeByName(shape.elementTypeName, ast) ??
      this.libraryArrayShape(shape.elementTypeName)
    );
  }

  /** How many lists deep a full initializer of `shape` nests, its array elements included. */
  private arrayListLevels(
    shape: ArrayShape,
    ast: CompilationUnit,
    depth = 0,
  ): number {
    const inner = depth < 32 ? this.elementArrayShape(shape, ast) : undefined;
    return (
      shape.dims.length +
      (inner === undefined ? 0 : this.arrayListLevels(inner, ast, depth + 1))
    );
  }

  /** The shape of a library ARRAY type (through library aliases); undefined for any other. */
  private libraryArrayShape(typeName: string): ArrayShape | undefined {
    let name = typeName;
    for (let depth = 0; depth < 32; depth++) {
      const def = this.symbolTables.lookupType(name)?.declaration?.definition;
      if (def?.kind === "ArrayDefinition") {
        const dims = def.dimensions.map((d) => {
          const start = d.isVariableLength ? undefined : evalIntConst(d.start);
          const end = d.isVariableLength ? undefined : evalIntConst(d.end);
          return start === undefined || end === undefined
            ? null
            : { start, end };
        });
        return {
          dims,
          elementTypeName: def.elementType.name,
          ...((def.elementType.referenceKind ?? "none") !== "none"
            ? { elementIsReference: true as const }
            : {}),
        };
      }
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        (def.referenceKind ?? "none") !== "none"
      ) {
        return undefined;
      }
      name = def.name;
    }
    return undefined;
  }

  /**
   * Recursively check an array literal against the dimensions it initialises.
   *
   * `depth` counts nesting levels already consumed; `whole` tells a list that
   * gives a whole ARRAY, the declaration's or an element's, which may be flat.
   * Returns true once something has been reported, so one mistaken declaration
   * yields one diagnostic rather than one per row.
   */
  private checkArrayLiteralShape(
    literal: ArrayLiteralExpression,
    shape: ArrayShape,
    declName: string,
    ast: CompilationUnit,
    depth: number,
    whole = depth === 0,
  ): boolean {
    const span = literal.sourceSpan;
    const where = depth === 0 ? "" : ` at nesting level ${depth + 1}`;
    const elementArray = this.elementArrayShape(shape, ast);
    // `[k, [1, 2]]`: a value that is an element array stands beside lists of one
    const elementLevels =
      elementArray === undefined ? 0 : this.arrayListLevels(elementArray, ast);
    const isElementArray = (e: Expression): boolean =>
      elementLevels > 0 &&
      this.typeChecker.initializerLevels.get(e) === elementLevels;
    // `[[1, 2], [3, 4], ...]` for `ARRAY[0..1, 0..1] OF <array>`: its elements in storage order
    if (
      depth === 0 &&
      elementArray !== undefined &&
      shape.dims.length > 1 &&
      literal.listForm === "flat" &&
      literal.elements.some((e) => e.kind === "ArrayLiteralExpression") &&
      literal.elements.every(
        (e) => e.kind === "ArrayLiteralExpression" || isElementArray(e),
      )
    ) {
      const total = arrayTotalSize(shape.dims);
      return this.checkArrayLiteralShape(
        literal,
        {
          dims: [total === undefined ? null : { start: 1, end: total }],
          elementTypeName: shape.elementTypeName,
        },
        declName,
        ast,
        0,
      );
    }
    const nestedCount = literal.elements.filter(
      (e) => e.kind === "ArrayLiteralExpression",
    ).length;

    if (
      nestedCount > 0 &&
      literal.elements.some(
        (e) =>
          e.kind !== "ArrayLiteralExpression" &&
          !(shape.dims.length === 1 && isElementArray(e)),
      )
    ) {
      this.addError(
        `Initializer for '${declName}' mixes nested and flat values${where}. ` +
          `Either give every element its own list, or write the whole array flat.`,
        span.startLine,
        span.startCol,
        span.file,
      );
      return true;
    }

    if (nestedCount === 0) {
      // A flat list for a whole array, an element that is one included, fills it
      // row-major, which IEC allows for any rank. Once nesting has started, though, each
      // level descends exactly one dimension — a flat list part-way down leaves
      // dimensions unaccounted for and no container constructor matches it.
      if (!whole && shape.dims.length > 1) {
        this.addError(
          `Initializer for '${declName}' stops nesting at level ${depth + 1}, ` +
            `but ${shape.dims.length} dimensions remain. Nest one level per ` +
            `dimension, or write the whole array as a single flat list.`,
          span.startLine,
          span.startCol,
          span.file,
        );
        return true;
      }
      const expected = elementLevels;
      const other =
        shape.elementIsReference === true
          ? undefined
          : literal.elements.find((e) => {
              const own = this.typeChecker.initializerLevels.get(e);
              return own !== undefined && own !== expected;
            });
      if (other !== undefined) {
        const at = other.sourceSpan;
        this.addError(
          `Initializer for '${declName}' gives ` +
            (this.typeChecker.initializerLevels.get(other) === 0
              ? `a single value for an element that is itself an array. Write ` +
                `each element's values as a list of their own: [[...], [...]].`
              : expected === 0
                ? "an array for an element that is not one."
                : "an array of other dimensions for an element that is itself an array."),
          at.startLine,
          at.startCol,
          at.file,
        );
        return true;
      }
      const total = arrayTotalSize(shape.dims);
      if (total !== undefined && literal.elements.length > total) {
        this.addError(
          `Initializer for '${declName}' has ${literal.elements.length} values ` +
            `but the array holds ${total}. The extra values would be discarded.`,
          span.startLine,
          span.startCol,
          span.file,
        );
        return true;
      }
      return false;
    }

    // Nested list — the outer level fills the first dimension. When only one
    // dimension remains, the nesting can only be meant for an element type that
    // is itself an array.
    const outerSize = arrayDimSize(shape.dims[0] ?? null);
    if (outerSize !== undefined && literal.elements.length > outerSize) {
      this.addError(
        `Initializer for '${declName}' has ${literal.elements.length} entries` +
          `${where} but that dimension holds ${outerSize}. ` +
          `The extra entries would be discarded.`,
        span.startLine,
        span.startCol,
        span.file,
      );
      return true;
    }

    let innerShape: ArrayShape;
    if (shape.dims.length > 1) {
      innerShape = {
        dims: shape.dims.slice(1),
        elementTypeName: shape.elementTypeName,
        ...(shape.elementIsReference === true
          ? { elementIsReference: true as const }
          : {}),
      };
    } else {
      if (!elementArray) {
        this.addError(
          `Initializer for '${declName}' is nested ${depth + 2} levels deep, but ` +
            `the array has ${depth + 1} dimension${depth === 0 ? "" : "s"} and its ` +
            `elements are not arrays. Write the values at one level per dimension.`,
          span.startLine,
          span.startCol,
          span.file,
        );
        return true;
      }
      innerShape = elementArray;
    }

    for (const element of literal.elements) {
      if (
        element.kind === "ArrayLiteralExpression" &&
        this.checkArrayLiteralShape(
          element,
          innerShape,
          declName,
          ast,
          depth + 1,
          whole && shape.dims.length === 1,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * The default of an enumeration type (`(A, B) := B`, `(A, B) := E#B`) must be
   * one of that type's own values: a bare member name, or the member qualified
   * by the type itself. Anything else reached g++ as an invalid initializer.
   */
  private validateEnumTypeDefaults(ast: CompilationUnit): void {
    for (const td of ast.types) {
      const def = td.definition;
      const value = td.defaultValue;
      if (def.kind !== "EnumDefinition" || value === undefined) continue;
      const members = new Set(def.members.map((m) => m.name.toUpperCase()));
      let member: string | undefined;
      if (
        value.kind === "VariableExpression" &&
        value.subscripts.length === 0 &&
        !value.isDereference
      ) {
        const fields = value.fieldAccess;
        if (fields.length === 0) member = value.name;
        else if (
          fields.length === 1 &&
          value.name.toUpperCase() === td.name.toUpperCase()
        ) {
          member = fields[0];
        }
      }
      if (member !== undefined && members.has(member.toUpperCase())) continue;
      this.addError(
        `The default value of enumeration '${td.name}' must be one of its values`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
    }
  }

  /**
   * A list `[...]` is stored in an ARRAY or passed to one; as an operand or a
   * condition it has no type. Comparisons and indices have their own message.
   */
  private validateArrayLiteralPlacement(roots: readonly ASTNode[]): void {
    const refuse = (...values: Array<Expression | undefined>): void => {
      for (const value of values) {
        let inner = value;
        while (inner?.kind === "ParenthesizedExpression") {
          inner = inner.expression;
        }
        if (inner?.kind !== "ArrayLiteralExpression") continue;
        const span = inner.sourceSpan;
        this.addError(
          "An array literal '[...]' has no value of its own: store it in an array variable first",
          span.startLine,
          span.startCol,
          span.file,
        );
      }
    };
    walkRoots(roots, (node) => {
      switch (node.kind) {
        case "BinaryExpression": {
          const { operator, left, right } = node as BinaryExpression;
          if (!["=", "<>", "<", ">", "<=", ">="].includes(operator)) {
            refuse(left, right);
          }
          break;
        }
        case "UnaryExpression":
          refuse((node as UnaryExpression).operand);
          break;
        case "IfStatement":
        case "ElsifClause":
        case "WhileStatement":
        case "RepeatStatement":
          refuse((node as IfStatement).condition);
          break;
        case "CaseStatement":
          refuse((node as CaseStatement).selector);
          break;
        case "ForStatement": {
          const { start, end, step } = node as ForStatement;
          refuse(start, end, step);
          break;
        }
      }
    });
  }

  /**
   * Reject a structure initializer written anywhere but a declaration's initial
   * value.
   *
   * `structure_initialization` (Annex B.1.4.3) belongs to `var_init_decl`; it is
   * not an expression, so IEC has no position for it inside a statement. The
   * lowering needs the target's C++ type, which only a declaration supplies —
   * reaching codegen without one used to value-initialise silently, so
   *
   *     arr := [(x := 1.0), (x := 2.0)];   ->  ARR = {{}, {}};
   *     f(P := (x := 3.0));                ->  F.P = {};
   *
   * compiled clean and ran with every written element discarded, the members
   * left at their declared defaults. Reported here instead, against the source.
   *
   * The walk prunes at every initial value a declaration can carry — a variable
   * or STRUCT element's (`VarDeclaration.initialValue`) and a type-level default's
   * (`TypeDeclaration.defaultValue`, Annex B.1.3.3) — so the legal forms, including
   * a structure initializer nested inside an array literal, are never visited.
   */
  private validateStructInitializerPlacement(roots: readonly ASTNode[]): void {
    // Identity set rather than a node-kind test: only the initializer's own root
    // is legal, and pruning there covers everything beneath it.
    const declarationInitializers = new Set<Expression>();
    const initArguments = new Map<Expression, string>();
    const constants = new Set<string>();
    walkRoots(roots, (node) => {
      if (node.kind === "VarBlock" && (node as VarBlock).isConstant) {
        for (const decl of (node as VarBlock).declarations) {
          for (const name of decl.names) constants.add(name.toUpperCase());
        }
      }
      if (node.kind === "VarDeclaration") {
        const decl = node as VarDeclaration;
        if (decl.initialValue) declarationInitializers.add(decl.initialValue);
        for (const arg of decl.fbInitArguments ?? []) {
          const what =
            arg.name === undefined
              ? "An FB_init argument"
              : `FB_init argument '${arg.name}'`;
          walkAST(arg.value, (inner) => {
            if (inner.kind === "StructInitializerExpression") {
              initArguments.set(inner as Expression, what);
            }
          });
        }
      } else if (node.kind === "TypeDeclaration") {
        const type = node as TypeDeclaration;
        if (type.defaultValue) declarationInitializers.add(type.defaultValue);
      }
    });

    // `[N((a := 1))]`: the type checker refuses N as a repeat count
    const repeatsByConstant = (node: ASTNode): boolean => {
      if (node.kind !== "FunctionCallExpression") return false;
      const call = node as FunctionCallExpression;
      const name = call.functionName.toUpperCase();
      return (
        call.arguments.length === 1 &&
        call.arguments[0]!.name === undefined &&
        constants.has(name) &&
        this.symbolTables.lookupFunction(name) === undefined
      );
    };
    const refuseOperands = (initializer: Expression): void => {
      let operands = 0;
      const counted = new Set<ASTNode>();
      walkAST(initializer, (node) => {
        if (node.kind === "ArrayLiteralExpression") {
          (node as ArrayLiteralExpression).elements
            .filter(repeatsByConstant)
            .forEach((e) => counted.add(e));
        }
        if (counted.has(node)) return undefined;
        if (
          node.kind !== "BinaryExpression" &&
          node.kind !== "UnaryExpression" &&
          node.kind !== "FunctionCallExpression" &&
          node.kind !== "MethodCallExpression" &&
          node.kind !== "VariableExpression" &&
          node.kind !== "CallResultAccessExpression"
        ) {
          return undefined;
        }
        walkAST(node, (inner) => {
          if (inner.kind !== "StructInitializerExpression") return undefined;
          operands++;
          this.addError(
            "A structure initializer '(NAME := value, ...)' is a whole initial " +
              "value, not an operand, argument or index.",
            inner.sourceSpan.startLine,
            inner.sourceSpan.startCol,
            inner.sourceSpan.file,
          );
          return false;
        });
        return operands > 0 ? false : undefined;
      });
    };
    declarationInitializers.forEach(refuseOperands);

    walkRoots(roots, (node) => {
      if (declarationInitializers.has(node as Expression)) return false;
      if (node.kind !== "StructInitializerExpression") return;
      const span = node.sourceSpan;
      const argument = initArguments.get(node as Expression);
      this.addError(
        argument !== undefined
          ? `${argument} cannot be a structure initializer '(NAME := value, ...)': ` +
              "pass a variable or constant of the STRUCT that has the values."
          : "A structure initializer '(NAME := value, ...)' is only valid as a " +
              "variable's initial value in a declaration, not inside a statement. " +
              "Assign the elements individually instead.",
        span.startLine,
        span.startCol,
        span.file,
      );
      if (
        argument === undefined &&
        (node as StructInitializerExpression).elements.length === 1
      ) {
        hintFeatures(this.errors, this.features, [
          FEATURES.assignment_expressions,
        ]);
      }
      // One diagnostic per initializer, not one per nesting level.
      return false;
    });
  }

  /**
   * Reject an integer literal that no IEC 61131-3 integer type can hold.
   *
   * The widest are LINT (signed 64-bit) and ULINT (unsigned 64-bit), so a value
   * outside `[LINT_MIN, ULINT_MAX]` is a mistake against *every* declared type
   * and can be reported without knowing which one it initialises — the same
   * conservative rule the array-shape checks follow. In range but wrong for the
   * specific type (`INT := 70000`) is left to the type checker.
   *
   * Checked on the exact value rather than the parsed `number`, which rounds
   * above 2^53; codegen lowers from the same exact value (see
   * `formatIntegerLiteral`), so the two agree on what is representable.
   */
  private validateIntegerLiteralRange(roots: readonly ASTNode[]): void {
    walkRoots(roots, (node) => {
      if (node.kind !== "LiteralExpression") return;
      const literal = node as LiteralExpression;
      if (this.literalsReported.has(literal)) return;
      if (literal.literalType !== "INT") return;
      if ((literal.typePrefix ?? "") !== "") {
        this.validateTypedLiteralRange(literal);
        return;
      }
      const exact = exactIntegerLiteralValue(literal.rawValue);
      if (exact === undefined) return;
      // A negative literal parses as unary minus over a positive one, so the
      // magnitude LINT_MIN needs the unsigned bound to stay accepted here.
      if (exact <= IEC_INTEGER_MAX && exact >= IEC_INTEGER_MIN) return;
      const span = literal.sourceSpan;
      this.addError(
        `Integer literal '${literal.rawValue}' is outside the range of every ` +
          `IEC 61131-3 integer type (LINT holds ${IEC_INTEGER_MIN} to ` +
          `${-IEC_INTEGER_MIN - 1n}, ULINT holds 0 to ${IEC_INTEGER_MAX}).`,
        span.startLine,
        span.startCol,
        span.file,
      );
    });
  }

  /**
   * Reject a character Windows-1252 cannot hold in a STRING literal: a STRING
   * stores one CP1252 byte per character. A WSTRING literal holds any.
   */
  private validateStringLiteralCharset(
    roots: CompilationUnit | readonly ASTNode[],
  ): void {
    const visit = (node: ASTNode): void => {
      if (node.kind !== "LiteralExpression") return;
      const literal = node as LiteralExpression;
      // Its quotes are wrong whatever else was reported at it (`s := WSTRING#'a'`).
      if (this.refuseTypedStringQuotes(literal)) return;
      if (this.literalsReported.has(literal)) return;
      if (literal.literalType === "CHAR" || literal.literalType === "WCHAR") {
        this.validateCharLiteral(literal);
        return;
      }
      if (literal.literalType !== "STRING") return;
      const raw = literal.rawValue;
      for (let i = raw.indexOf("'") + 1; i < raw.length; i++) {
        const codePoint = raw.codePointAt(i)!;
        if (codePoint <= 0x7f || cp1252Byte(codePoint) !== undefined) continue;
        const span = literal.sourceSpan;
        const before = loneCrAsLf(raw.substring(0, i));
        const breaks = before.split("\n").length - 1;
        const line = span.startLine + breaks;
        const column =
          breaks === 0 ? span.startCol + i : i - before.lastIndexOf("\n");
        const hex = codePoint.toString(16).toUpperCase().padStart(4, "0");
        this.addError(
          codePoint === 0xfffd
            ? "A STRING literal holds U+FFFD, a byte the source could not decode: the file is probably not UTF-8 (saved as Windows-1252?); save it as UTF-8"
            : `Character '${String.fromCodePoint(codePoint)}' (U+${hex}) cannot be stored in a STRING, which holds Windows-1252 characters; use a WSTRING literal ("...") for it`,
          line,
          column,
          span.file,
        );
        return;
      }
    };
    for (const root of Array.isArray(roots) ? roots : [roots]) {
      walkAST(root as ASTNode, (n) => visit(n));
    }
  }

  /** Typed string literals refused for their quotes, each once. */
  private typedQuotesReported = new WeakSet<LiteralExpression>();

  /**
   * STRING#"abc" or WSTRING#'abc': a typed STRING literal is single-quoted and
   * a WSTRING one double-quoted (Ed. 3 Table 6). True when refused.
   */
  private refuseTypedStringQuotes(literal: LiteralExpression): boolean {
    const prefix = (literal.typePrefix ?? "").toUpperCase();
    if (prefix !== "STRING" && prefix !== "WSTRING") return false;
    const want = prefix === "STRING" ? "'" : '"';
    if (literal.rawValue.startsWith(want)) return false;
    if (this.typedQuotesReported.has(literal)) return true;
    this.typedQuotesReported.add(literal);
    const span = literal.sourceSpan;
    this.literalsReported.add(literal);
    this.addError(
      `A ${prefix} literal is written in ${prefix === "STRING" ? "single" : "double"} quotes: ${prefix}#${want}...${want}`,
      span.startLine,
      span.startCol,
      span.file,
    );
    return true;
  }

  /**
   * A CHAR or WCHAR literal holds exactly one character, and a CHAR one that
   * Windows-1252 has.
   */
  private validateCharLiteral(literal: LiteralExpression): void {
    const { wide, units } = charLiteralUnits(literal.rawValue);
    const type = wide ? "WCHAR" : "CHAR";
    const span = literal.sourceSpan;
    const fail = (message: string): void =>
      this.addError(message, span.startLine, span.startCol, span.file);
    // CHAR#"A": a CHAR literal is single-quoted (WCHAR#'A' is Table 6's own form)
    if (!wide && /#"/.test(literal.rawValue)) {
      fail(`A CHAR literal is written in single quotes: CHAR#'...'`);
      return;
    }
    if (units.length !== 1) {
      fail(
        `A ${type} literal holds exactly one character; ${literal.rawValue} holds ${units.length}`,
      );
      return;
    }
    if (units[0] === -1 && !/#['"]/.test(literal.rawValue)) {
      fail(`${literal.rawValue} is past the ${type} range`);
      return;
    }
    if (units[0] === -1) {
      fail(
        `${literal.rawValue} holds a character Windows-1252 lacks, which a CHAR cannot store; use a WCHAR literal (WCHAR#"...") for it`,
      );
    }
  }

  /**
   * Reject a real literal its type cannot hold (`REAL#1E39`), or no LREAL when
   * untyped (`1E400`): its value would be infinite.
   */
  private validateRealLiteralRange(roots: readonly ASTNode[]): void {
    walkRoots(roots, (node) => {
      if (node.kind !== "LiteralExpression") return;
      const literal = node as LiteralExpression;
      if (this.literalsReported.has(literal)) return;
      const prefix = (literal.typePrefix ?? "").toUpperCase();
      if (prefix === "REAL" || prefix === "LREAL") {
        const text = literal.rawValue
          .slice(literal.rawValue.indexOf("#") + 1)
          .replace(/_/g, "");
        const value = Number(text);
        const stored = prefix === "REAL" ? Math.fround(value) : value;
        if (Math.abs(stored) !== Infinity) return;
        const at = literal.sourceSpan;
        this.addError(
          `Typed literal '${literal.rawValue}' is outside the range of ${prefix}`,
          at.startLine,
          at.startCol,
          at.file,
        );
        return;
      }
      if (literal.literalType !== "REAL" || prefix !== "") return;
      if (Number.isFinite(Number(literal.value))) return;
      const span = literal.sourceSpan;
      this.addError(
        `Real literal '${literal.rawValue}' is outside the LREAL range`,
        span.startLine,
        span.startCol,
        span.file,
      );
    });
  }

  /** The form and value of a duration, date or time of day literal. False when refused. */
  private checkTemporalLiteral(literal: LiteralExpression): boolean {
    const at = literal.sourceSpan;
    const refusal =
      temporal32LiteralRefusal(literal) ??
      missingMomentRefusal(literal) ??
      durationUnitsRefusal(literal, this.features);
    if (refusal !== undefined) {
      this.addError(refusal, at.startLine, at.startCol, at.file);
      return false;
    }
    this.reportDroppedFractionDigits(literal);
    const overflow = durationOverflow(literal);
    if (overflow === undefined) return true;
    if (this.iec3Rules || this.options.strict === true) {
      this.addError(overflow, at.startLine, at.startCol, at.file);
    } else {
      this.addWarning(overflow, at.startLine, at.startCol, at.file);
    }
    return true;
  }

  /**
   * A TOD, DT, LTOD or LDT literal with digits below its resolution: an error
   * under iec-3 and --strict, a warning otherwise (the digits are dropped).
   */
  private reportDroppedFractionDigits(literal: LiteralExpression): void {
    const message = droppedFractionDigits(literal);
    if (message === undefined) return;
    const at = literal.sourceSpan;
    if (this.iec3Rules || this.options.strict === true) {
      this.addError(
        `${message}, which it cannot hold`,
        at.startLine,
        at.startCol,
        at.file,
      );
    } else {
      this.addWarning(
        `${message}; digits below the type's resolution are dropped`,
        at.startLine,
        at.startCol,
        at.file,
      );
    }
  }

  /**
   * Reject an LTIME or LDT literal outside the signed 64-bit nanosecond range
   * they hold (about 106751 days either way).
   */
  private validateLtimeLiteralRange(roots: readonly ASTNode[]): void {
    walkRoots(roots, (node) => {
      if (node.kind !== "LiteralExpression") return;
      const literal = node as LiteralExpression;
      if (this.literalsReported.has(literal)) return;
      if (!this.checkTemporalLiteral(literal)) return;
      if (literal.literalType === "LDATE_AND_TIME") {
        const ns = parseDtLiteralToNs(String(literal.value));
        if (ns < -(2n ** 63n) || ns >= 2n ** 63n) {
          const at = literal.sourceSpan;
          this.addError(
            `LDT literal '${literal.rawValue}' is outside the LDT range (LDT#1677-09-21-00:12:43.145224192 to LDT#2262-04-11-23:47:16.854775807)`,
            at.startLine,
            at.startCol,
            at.file,
          );
        }
        return;
      }
      if (literal.literalType !== "LTIME") return;
      const ns = exactTimeLiteralNanoseconds(literal.rawValue);
      if (ns >= -(2n ** 63n) && ns < 2n ** 63n) return;
      const span = literal.sourceSpan;
      this.addError(
        `LTIME literal '${literal.rawValue}' is outside the LTIME range (${-(2n ** 63n)} to ${2n ** 63n - 1n} nanoseconds)`,
        span.startLine,
        span.startCol,
        span.file,
      );
    });
  }

  /**
   * Reject a typed integer literal whose value its prefix type cannot hold
   * (`SINT#200`, `USINT#-1`, `BYTE#256`). A based payload (`2#`, `8#`, `16#`)
   * on a signed type is a bit pattern: it is accepted when it fits the type's
   * width (`INT#16#FFFF`). A REAL payload (`INT#5.7`) is no integer, and a
   * BOOL is 0, 1, FALSE or TRUE.
   */
  private validateTypedLiteralRange(literal: LiteralExpression): void {
    const raw = literal.rawValue;
    const payload = raw.substring(raw.indexOf("#") + 1);
    const prefix = (literal.typePrefix ?? "").toUpperCase();
    const range =
      integerTypeRange(prefix) ??
      (BIT_STRING_BITS[prefix] !== undefined
        ? { min: 0n, max: (1n << BigInt(BIT_STRING_BITS[prefix])) - 1n }
        : undefined);
    const exact = exactIntegerLiteralValue(payload);
    const isBool = prefix === "BOOL";
    const refusal =
      exact === undefined &&
      (range !== undefined || isBool) &&
      /^[+-]?[0-9_]+[.eE]/.test(payload)
        ? `takes ${isBool ? "0, 1, FALSE or TRUE" : "an integer"}, not the REAL ${payload}`
        : isBool && exact !== undefined && exact !== 0n && exact !== 1n
          ? `is no BOOL: it takes 0, 1, FALSE or TRUE`
          : undefined;
    if (refusal !== undefined) {
      const { startLine, startCol, file } = literal.sourceSpan;
      this.addError(
        `Typed literal '${raw}' ${refusal}`,
        startLine,
        startCol,
        file,
      );
      return;
    }
    if (range === undefined || exact === undefined) return;
    if (exact >= range.min && exact <= range.max) return;
    const bitPattern =
      range.min < 0n && /^(2|8|16)#/.test(payload.replace(/_/g, ""));
    if (bitPattern && exact >= 0n && exact <= range.max - range.min) return;
    const span = literal.sourceSpan;
    this.addError(
      `Typed literal '${raw}' is outside the range of ` +
        `${literal.typePrefix} (${range.min} to ${range.max}` +
        (bitPattern
          ? `, or 0 to ${range.max - range.min} as a 2#, 8# or 16# bit pattern)`
          : ")") +
        ".",
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * Validate that no assignments target CONSTANT variables, in every body:
   * a PROGRAM, FUNCTION or FUNCTION_BLOCK, their METHODs (a lowered ACTION
   * included) and an FB's PROPERTY accessors.
   */
  private validateConstantAssignments(ast: CompilationUnit): void {
    this.constantCheckInternals = false;
    this.constantAst = ast;
    this.forEachPouBody(ast, (body, scope, ctx) => {
      // The result of a METHOD or PROPERTY is no global of the same name
      const results = [ctx.methodName, ctx.propertyName].flatMap((n) =>
        n === undefined ? [] : [n.toUpperCase()],
      );
      this.validateStatementsForConstantAssignment(
        body,
        scope,
        results,
        ctx.fbName,
      );
      this.refuseConstantInstanceCalls(body, scope, ctx.fbName);
    });
  }

  /** The constant checks follow FB members from anywhere (a test file). */
  private constantCheckInternals = false;
  /** The sources whose getter pointers the constant checks follow. */
  private constantAst: CompilationUnit | undefined;

  /**
   * A call of a FUNCTION_BLOCK or PROGRAM instance declared CONSTANT (`kfb(i := 4)`,
   * `kfb.M()`, `kfbs[1]()`): the call writes its inputs, outputs and state.
   */
  private refuseConstantInstanceCalls(
    stmts: readonly ASTNode[],
    scope: Scope,
    fbName?: string,
  ): void {
    // The called instance is the longest target naming an FB instance; its
    // path as written when that instance is, or lies in, a constant
    const constantCalled = (
      targets: readonly Expression[],
    ): { path: string; program?: true } | undefined => {
      for (const target of targets) {
        const instance = fbInstanceAt(
          target,
          scope,
          this.symbolTables,
          fbName,
          this.constantCheckInternals,
          this.constantAst,
        );
        if (instance !== undefined) {
          return instance.constant ? instance : undefined;
        }
      }
      return undefined;
    };
    const variable = (parts: readonly string[]): VariableExpression => ({
      kind: "VariableExpression",
      sourceSpan: {
        file: "",
        startLine: 0,
        startCol: 0,
        endLine: 0,
        endCol: 0,
      },
      name: parts[0]!,
      subscripts: [],
      fieldAccess: parts.slice(1),
      isDereference: false,
    });
    // `object.name`: the member `name` of the path `object`
    const member = (
      object: VariableExpression,
      name: string,
    ): VariableExpression => ({
      ...object,
      fieldAccess: [...object.fieldAccess, name],
      accessChain: [
        ...(object.accessChain ??
          object.fieldAccess.map((f) => ({ kind: "field" as const, name: f }))),
        { kind: "field", name },
      ],
    });
    for (const stmt of stmts) {
      walkAST(stmt, (node) => {
        let found: { path: string; program?: true } | undefined;
        if (node.kind === "MethodCallExpression") {
          // `s.fa[1].kc()`, `rr^.kc()`: a member instance called; else
          // `kfbs[1].M()`, `gs[0].kc.M()`: a method of the object's instance
          const call = node as MethodCallExpression;
          if (call.object.kind !== "VariableExpression") return;
          found = constantCalled([
            member(call.object, call.methodName),
            call.object,
          ]);
        } else if (node.kind === "FunctionCallExpression") {
          const call = node as FunctionCallExpression;
          if (call.instance !== undefined) {
            // `kfbs[1]()`: the instance itself
            found = constantCalled([call.instance]);
          } else {
            // `kfb()`, `kfb.M()`, `ks.c()`, `THIS^.kd()`, `pr.kc()`,
            // `kh.rc()`: the longest prefix of the dotted name
            const parts = call.functionName.split(".");
            found = constantCalled(
              parts.map((_, i) => variable(parts.slice(0, parts.length - i))),
            );
          }
        } else {
          return;
        }
        if (found === undefined) return;
        const span = node.sourceSpan;
        this.addError(
          `Cannot call the CONSTANT ${found.program === true ? "program" : "function block"} instance '${found.path}': a call changes its inputs, outputs and state`,
          span.startLine,
          span.startCol,
          span.file,
        );
      });
    }
  }

  /**
   * A VAR_EXTERNAL that names a VAR_GLOBAL CONSTANT (top-level, of a global
   * list, or of a CONFIGURATION or RESOURCE) must be declared CONSTANT too
   * (IEC 61131-3), in every mode, even when it is only read: a write
   * through it would change a constant.
   */
  private validateExternalConstness(ast: CompilationUnit): void {
    const constants = constantGlobalNames(ast);
    if (constants.size === 0) return;
    const pous = [...ast.programs, ...ast.functions, ...ast.functionBlocks];
    for (const pou of pous) {
      this.refuseNonConstantExternals(
        [
          ...pou.varBlocks,
          ...("methods" in pou ? pou.methods.flatMap((m) => m.varBlocks) : []),
        ],
        constants,
      );
    }
  }

  /** Each VAR_EXTERNAL without CONSTANT in `blocks` naming one of `constants`. */
  private refuseNonConstantExternals(
    blocks: readonly VarBlock[],
    constants: ReadonlySet<string>,
  ): void {
    for (const block of blocks) {
      if (block.blockType !== "VAR_EXTERNAL" || block.isConstant) continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          if (!constants.has(name.toUpperCase())) continue;
          this.addError(
            `VAR_EXTERNAL '${name}' names the VAR_GLOBAL CONSTANT '${name}': declare it VAR_EXTERNAL CONSTANT`,
            decl.sourceSpan.startLine,
            decl.sourceSpan.startCol,
            decl.sourceSpan.file,
          );
        }
      }
    }
  }

  /**
   * A test file's VAR_EXTERNAL without CONSTANT of a VAR_GLOBAL CONSTANT.
   * Its `ADR(kc)` and `REF(kc)` are refused by checkTestAddressStores.
   */
  private refuseTestConstantExternals(
    blocks: readonly VarBlock[],
    sourceAst: CompilationUnit | undefined,
  ): void {
    if (sourceAst === undefined) return;
    this.refuseNonConstantExternals(blocks, constantGlobalNames(sourceAst));
  }

  /**
   * Walk statements and check for assignments to CONSTANT variables (a
   * library's constant included), as an assignment target or a FOR loop
   * variable. `results` are names that are the body's own result.
   */
  private validateStatementsForConstantAssignment(
    stmts: Statement[],
    scope: ReturnType<typeof this.symbolTables.createProgramScope>,
    results: readonly string[] = [],
    /** The FUNCTION_BLOCK whose body this is, for `THIS^.kc` and `SUPER^.kc`. */
    fbName?: string,
  ): void {
    const constant = (name: string): boolean => {
      if (results.includes(name.toUpperCase())) return false;
      // A PROPERTY of the enclosing block hides a global of the name
      if (fbName !== undefined) {
        const fb = this.symbolTables.lookupFunctionBlock(fbName);
        if (
          fb !== undefined &&
          this.symbolTables.propertyInChain(fb, name) !== undefined
        ) {
          return false;
        }
      }
      return isConstantSymbol(scope.lookupStorage(name));
    };
    const report = (name: string, span: SourceSpan): void => {
      this.addError(
        `Cannot assign to CONSTANT variable '${name}'`,
        span.startLine,
        span.startCol,
        span.file,
      );
    };
    for (const stmt of stmts) {
      if (stmt.kind === "AssignmentStatement" && stmt.givesInput !== true) {
        const target = stmt.target;
        if (target.kind === "VariableExpression") {
          // `m.k`, `THIS^.kb`, `SUPER^.kb` (`Main.k` is refused with the PROGRAM's reach)
          const info = constantWriteTarget(
            target,
            scope,
            this.symbolTables,
            fbName,
            this.constantCheckInternals,
            this.constantAst,
          );
          if (info?.root === true) {
            if (constant(target.name)) report(target.name, stmt.sourceSpan);
          } else if (
            info !== undefined &&
            scope.lookup(target.name)?.kind !== "program"
          ) {
            report(info.path, stmt.sourceSpan);
          }
        }
      }
      if (
        stmt.kind === "RefAssignStatement" &&
        stmt.target.kind === "VariableExpression" &&
        !results.includes(stmt.target.name.toUpperCase()) &&
        scope.lookup(stmt.target.name)?.kind !== "program"
      ) {
        // `kr REF= y`, `kh.rc REF= y`: the reference is the constant's storage
        const rebound = constantReboundAt(
          stmt.target,
          scope,
          this.symbolTables,
          fbName,
          this.constantCheckInternals,
          this.constantAst,
        );
        if (rebound !== undefined) {
          const span = stmt.sourceSpan;
          this.addError(
            `REF= cannot rebind '${rebound}': the reference is part of a constant`,
            span.startLine,
            span.startCol,
            span.file,
          );
        }
      }
      if (stmt.kind === "ForStatement") {
        // No ambiguity is reported for a loop variable: the constant is
        const loopVar = stmt.controlVariable;
        if (
          !results.includes(loopVar.toUpperCase()) &&
          isConstantSymbol(scope.lookupStorage(loopVar))
        ) {
          report(loopVar, stmt.sourceSpan);
        }
      }
      // Recurse into control flow statements
      if (stmt.kind === "IfStatement") {
        const ifStmt = stmt as {
          thenStatements: Statement[];
          elsifClauses: Array<{ statements: Statement[] }>;
          elseStatements: Statement[];
        };
        this.validateStatementsForConstantAssignment(
          ifStmt.thenStatements,
          scope,
          results,
          fbName,
        );
        for (const clause of ifStmt.elsifClauses) {
          this.validateStatementsForConstantAssignment(
            clause.statements,
            scope,
            results,
            fbName,
          );
        }
        this.validateStatementsForConstantAssignment(
          ifStmt.elseStatements,
          scope,
          results,
          fbName,
        );
      }
      if (stmt.kind === "ForStatement") {
        const forStmt = stmt as { body: Statement[] };
        this.validateStatementsForConstantAssignment(
          forStmt.body,
          scope,
          results,
          fbName,
        );
      }
      if (stmt.kind === "WhileStatement") {
        const whileStmt = stmt as { body: Statement[] };
        this.validateStatementsForConstantAssignment(
          whileStmt.body,
          scope,
          results,
          fbName,
        );
      }
      if (stmt.kind === "RepeatStatement") {
        const repeatStmt = stmt as { body: Statement[] };
        this.validateStatementsForConstantAssignment(
          repeatStmt.body,
          scope,
          results,
          fbName,
        );
      }
      if (stmt.kind === "CaseStatement") {
        const caseStmt = stmt as {
          cases: Array<{ statements: Statement[] }>;
          elseStatements: Statement[];
        };
        for (const c of caseStmt.cases) {
          this.validateStatementsForConstantAssignment(
            c.statements,
            scope,
            results,
            fbName,
          );
        }
        this.validateStatementsForConstantAssignment(
          caseStmt.elseStatements,
          scope,
          results,
          fbName,
        );
      }
    }
  }

  /**
   * A CONFIGURATION global and a top-level VAR_GLOBAL of the same name would be
   * two C++ definitions of one name: refused at the CONFIGURATION's declaration.
   */
  private validateConfigurationGlobalNames(ast: CompilationUnit): void {
    // A name several global lists declare is emitted list-qualified
    // (named_global_lists), so only a name declared once can collide.
    const counts = new Map<string, number>();
    for (const b of ast.globalVarBlocks) {
      for (const d of b.declarations) {
        for (const n of d.names) {
          const upper = n.toUpperCase();
          counts.set(upper, (counts.get(upper) ?? 0) + 1);
        }
      }
    }
    const topLevel = new Set(
      [...counts].filter(([, count]) => count === 1).map(([name]) => name),
    );
    // Declarations a file-level global cannot share its name with either; one
    // named like a TYPE, FUNCTION_BLOCK or INTERFACE gets another C++ name.
    const declared = new Map<string, string>();
    const claim = (name: string, noun: string): void => {
      const upper = name.toUpperCase();
      if (!declared.has(upper)) declared.set(upper, noun);
    };
    for (const fn of ast.functions) claim(fn.name, "a FUNCTION");
    for (const prog of ast.programs) claim(prog.name, "a PROGRAM");
    // A global another CONFIGURATION declares: by upper-case name, its configuration.
    const configOf = new Map<string, string>();
    for (const config of ast.configurations) {
      for (const block of config.varBlocks) {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            const upper = name.toUpperCase();
            const other = configOf.get(upper);
            if (other !== undefined && other !== config.name.toUpperCase()) {
              this.addError(
                `Global '${upper}' of CONFIGURATION ${config.name.toUpperCase()} is also declared in CONFIGURATION ${other}; rename one of them`,
                decl.sourceSpan.startLine,
                decl.sourceSpan.startCol,
                decl.sourceSpan.file,
              );
            }
            configOf.set(upper, other ?? config.name.toUpperCase());
            if (topLevel.has(upper)) {
              this.addError(
                `Global '${name.toUpperCase()}' of CONFIGURATION ${config.name.toUpperCase()} is also declared in a top-level VAR_GLOBAL; rename one of them`,
                decl.sourceSpan.startLine,
                decl.sourceSpan.startCol,
                decl.sourceSpan.file,
              );
            }
            const conflict = declared.get(upper);
            if (conflict !== undefined) {
              this.addError(
                `Global '${name}' of CONFIGURATION ${config.name.toUpperCase()} is also declared as ${conflict}; rename one of them`,
                decl.sourceSpan.startLine,
                decl.sourceSpan.startCol,
                decl.sourceSpan.file,
              );
            }
          }
        }
      }
    }
  }

  /**
   * Collect located CONFIGURATION VAR_GLOBALs.
   *
   * These are NOT gathered by buildVarBlockSymbols: that runs per POU scope
   * (program / function / functionBlock) over ast.programs et al, while
   * configuration globals live in ast.configurations[].varBlocks. Without this
   * they escaped every located-variable rule, so a POU-local `VAR ... AT %MX0.0`
   * and a `VAR_GLOBAL ... AT %MX0.0` could both claim the same image slot — and
   * they are serviced by different paths (the owning task vs. the dispatcher at
   * the quiescent frame boundary), which makes the outcome nondeterministic.
   *
   * Globals sharing a name across configurations are one canonical global (codegen
   * emits a single file-scope singleton, deduping by name), so dedupe here too —
   * otherwise a project declaring the same global in two configurations would
   * report a spurious duplicate-address error against itself.
   */
  private collectConfigurationLocatedVars(
    ast: CompilationUnit,
  ): LocatedVarInfo[] {
    const collected: LocatedVarInfo[] = [];
    const seen = new Set<string>();

    for (const config of ast.configurations) {
      for (const block of config.varBlocks) {
        if (block.blockType !== "VAR_GLOBAL") continue;
        for (const decl of block.declarations) {
          if (!decl.address || isWildcardAddress(decl.address)) continue;
          for (const name of decl.names) {
            const key = name.toUpperCase();
            if (seen.has(key)) continue;
            seen.add(key);

            const parsed = parseAddress(decl.address);
            if (!parsed) {
              this.addError(
                unusableAddressMessage(decl),
                decl.sourceSpan.startLine,
                decl.sourceSpan.startCol,
                decl.sourceSpan.file,
              );
              continue;
            }
            collected.push({
              name,
              address: decl.address,
              parsed,
              typeName: decl.type.name,
              scopeType: "configuration",
              scopeName: config.name,
              declaration: decl,
            });
          }
        }
      }
    }
    return collected;
  }

  /**
   * How many times each PROGRAM type is instantiated across all configurations.
   * Keyed by upper-cased program type name.
   */
  private countProgramInstantiations(
    ast: CompilationUnit,
  ): Map<string, number> {
    const counts = new Map<string, number>();
    for (const config of ast.configurations) {
      for (const resource of config.resources) {
        for (const instance of resource.programInstances) {
          const key = instance.programType.toUpperCase();
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
    }
    return counts;
  }

  /** A METHOD of `owner` in a message; the lowered body of a PROPERTY accessor by that PROPERTY. */
  private methodPlace(
    ast: CompilationUnit,
    owner: string,
    method: string,
  ): string {
    const property = ast.functionBlocks
      .find((fb) => fb.name.toUpperCase() === owner.toUpperCase())
      ?.properties.find(
        (p) => p.getterMethod === method || p.setterMethod === method,
      );
    return property !== undefined
      ? `PROPERTY '${owner}.${property.name}'`
      : `METHOD '${owner}.${method}'`;
  }

  /** A STRUCT or UNION field has no fixed location: the address would be dropped. */
  private refuseLocatedFields(types: readonly TypeDeclaration[]): void {
    for (const type of types) {
      if (type.definition.kind !== "StructDefinition") continue;
      const kind = type.definition.isUnion === true ? "UNION" : "STRUCT";
      for (const field of type.definition.fields) {
        if (field.address === undefined || isWildcardAddress(field.address)) {
          continue;
        }
        this.addError(
          `Field '${field.names.join(", ")}' of ${kind} '${type.name}' cannot have a location ('AT ${field.address}'); locate a variable instead`,
          field.sourceSpan.startLine,
          field.sourceSpan.startCol,
          field.sourceSpan.file,
        );
      }
    }
  }

  /**
   * Validate located variables for IEC 61131-3 compliance.
   * Checks:
   * - Located variables not allowed in functions, function blocks and methods
   * - Located variables not allowed in a PROGRAM instantiated more than once
   * - No duplicate addresses (POU-local and configuration globals together)
   * - Type must be compatible with address size
   * - Bit index must be 0-7 for bit addresses
   */
  private validateLocatedVariables(ast: CompilationUnit): void {
    /** Slot ranges already claimed, keyed by bank (`area + size`). */
    const claimedSlots = new Map<
      string,
      Array<{ start: number; end: number; owner: LocatedVarInfo }>
    >();
    const instanceCounts = this.countProgramInstantiations(ast);

    // Configuration globals participate in every rule below, above all in the
    // duplicate-address check they were previously invisible to.
    const allLocatedVars = [
      ...this.locatedVars,
      ...this.collectConfigurationLocatedVars(ast),
    ];

    for (const locVar of allLocatedVars) {
      const decl = locVar.declaration;

      // Rule 1: Located variables only in a PROGRAM or a CONFIGURATION global
      if (
        locVar.scopeType === "functionBlock" ||
        locVar.scopeType === "function"
      ) {
        const where =
          locVar.methodName !== undefined
            ? this.methodPlace(ast, locVar.scopeName, locVar.methodName)
            : `${locVar.scopeType === "function" ? "FUNCTION" : "FUNCTION_BLOCK"} '${locVar.scopeName}'`;
        this.addError(
          `Located variable '${locVar.name}' at ${locVar.address} not allowed in ${where}. Located variables can only be declared in PROGRAM or VAR_GLOBAL scope.`,
          decl.sourceSpan.startLine,
          decl.sourceSpan.startCol,
          decl.sourceSpan.file,
        );
        continue;
      }

      // Rule 1b: a fully specified address cannot live in a PROGRAM that is
      // instantiated more than once. Same reasoning as Rule 1 for function
      // blocks: a physical address belongs to exactly one point of hardware, so
      // several instances of one POU type cannot each own it. IEC 61131-3 permits
      // multiple program instances, and its answer for per-instance addressing is
      // a partly specified location (`AT %I*`) resolved by VAR_CONFIG — which is
      // not supported here, so the fully specified form must be rejected.
      //
      // Left unchecked this fails silently rather than loudly: codegen allocates
      // one locatedVars[] slot per *declaration*, and each instance's constructor
      // overwrites its pointer, so the last instance constructed wins and the
      // other instances' copies of the variable are never serviced at all.
      if (locVar.scopeType === "program") {
        const instances =
          instanceCounts.get(locVar.scopeName.toUpperCase()) ?? 0;
        if (instances > 1) {
          this.addError(
            `Located variable '${locVar.name}' at ${locVar.address} not allowed in PROGRAM '${locVar.scopeName}': the program is instantiated ${instances} times, and a physical address cannot be shared by several instances. Declare the variable in CONFIGURATION VAR_GLOBAL and access it with VAR_EXTERNAL, or instantiate '${locVar.scopeName}' only once.`,
            decl.sourceSpan.startLine,
            decl.sourceSpan.startCol,
            decl.sourceSpan.file,
          );
          continue;
        }
      }

      // Rule 2: the type must fit the address size, and (for an array) the
      // array must have a linear run of addresses to occupy at all.
      const shape = resolveLocatedShape(decl.type, ast);
      if (shape.reason !== undefined) {
        this.addError(
          `Located variable '${locVar.name}' at ${locVar.address} cannot be placed: ${shape.reason}.`,
          decl.sourceSpan.startLine,
          decl.sourceSpan.startCol,
          decl.sourceSpan.file,
        );
        continue;
      }

      const compatibleTypes = getCompatibleTypes(locVar.parsed.size);
      const stored = this.storedType(shape.elementTypeName);
      if (!compatibleTypes.includes(stored.toUpperCase())) {
        const written = writtenTypeName(
          shape.elementTypeName,
          (name) => this.symbolTables.lookupType(name)?.declaration,
        );
        const shown =
          stored.toUpperCase() === shape.elementTypeName.toUpperCase() ||
          written !== shape.elementTypeName
            ? `'${written}'`
            : `'${written}' (${stored.toUpperCase()})`;
        // For an array the mismatch is in the ELEMENT type, so say so —
        // "Type 'ARRAY [0..66] OF STRING'" would point at the wrong half of
        // the declaration.
        const subject =
          shape.slotCount > 1 ? `Array element type ${shown}` : `Type ${shown}`;
        this.addError(
          `${subject} is not compatible with address size ${locVar.parsed.size} of '${locVar.address}'. Expected one of: ${compatibleTypes.join(", ")}`,
          decl.sourceSpan.startLine,
          decl.sourceSpan.startCol,
          decl.sourceSpan.file,
        );
      }

      // Rule 3: Validate bit index is 0-7 for bit addresses
      if (
        locVar.parsed.size === "X" &&
        (locVar.parsed.bitIndex < 0 || locVar.parsed.bitIndex > 7)
      ) {
        this.addError(
          `Bit index ${locVar.parsed.bitIndex} out of range (0-7) in address '${locVar.address}'`,
          decl.sourceSpan.startLine,
          decl.sourceSpan.startCol,
          decl.sourceSpan.file,
        );
      }

      // Rule 4: no two declarations may claim the same slot.
      //
      // Overlap, not equality: an array occupies `slotCount` consecutive
      // slots, so `x AT %MW60 : ARRAY [0..66] OF WORD` collides with a plain
      // `y AT %MW61 : WORD` even though the two addresses differ. Comparing
      // addresses for equality (which is all that was needed while every
      // declaration took exactly one slot) would let the second variable
      // silently share storage with an element of the first.
      const bank = bankKey(locVar.parsed);
      const start = firstSlot(locVar.parsed);
      const end = start + shape.slotCount - 1;

      const lastIndex = locVar.parsed.size === "X" ? Math.floor(end / 8) : end;
      if (lastIndex > MAX_LOCATED_INDEX) {
        this.addError(
          `Located variable '${locVar.name}' at ${locVar.address} ${
            shape.slotCount > 1 ? `ends at index ${lastIndex}` : "is"
          } past the last index of the process image, ${MAX_LOCATED_INDEX}`,
          decl.sourceSpan.startLine,
          decl.sourceSpan.startCol,
          decl.sourceSpan.file,
        );
        continue;
      }

      const claimsInBank = claimedSlots.get(bank) ?? [];
      const clash = claimsInBank.find((c) => start <= c.end && c.start <= end);
      if (clash) {
        this.addError(
          `Duplicate address ${locVar.address}: variable '${locVar.name}' conflicts with '${clash.owner.name}'${
            clash.end > clash.start || end > start
              ? ` (${clash.owner.name} occupies ${clash.owner.address} onwards)`
              : ""
          }`,
          decl.sourceSpan.startLine,
          decl.sourceSpan.startCol,
          decl.sourceSpan.file,
        );
      } else {
        claimsInBank.push({ start, end, owner: locVar });
        claimedSlots.set(bank, claimsInBank);
      }
    }
  }

  /**
   * Validate variable block modifiers (CONSTANT, RETAIN).
   * Checks:
   * - RETAIN + CONSTANT mutual exclusion
   * - CONSTANT requires initializer
   * - Block type restrictions for CONSTANT
   * - Block type restrictions for RETAIN
   */
  /** A VAR_EXTERNAL names a global and has no value of its own. */
  private refuseExternalInitialValues(block: VarBlock): void {
    if (block.blockType !== "VAR_EXTERNAL") return;
    for (const { names, initialValue } of block.declarations) {
      if (initialValue === undefined) continue;
      this.addError(
        `VAR_EXTERNAL '${names.join(", ")}' cannot have an initial value: the VAR_GLOBAL it names has it`,
        initialValue.sourceSpan.startLine,
        initialValue.sourceSpan.startCol,
        initialValue.sourceSpan.file,
      );
    }
  }

  /**
   * Validate variable block modifiers (CONSTANT, RETAIN, NON_RETAIN,
   * PERSISTENT).
   *
   * PERSISTENT has already folded into `isRetain` by the time it gets here (see
   * `VarBlock.isRetain`), so there is nothing PERSISTENT-specific to check.
   * NON_RETAIN is the default spelled out, so it is accepted wherever a plain
   * `VAR` would be — including on `VAR_TEMP`, where it is redundant but true,
   * and rejecting a correct statement would fail a CODESYS import for no gain.
   */
  private validateVarModifiers(
    block: VarBlock,
    hasInstanceState: boolean,
  ): void {
    const blockType = block.blockType;

    this.refuseExternalInitialValues(block);

    // ---- Contradictions, checked first: once two qualifiers disagree there is
    // no single intent left to validate the rest against. ------------------
    if (block.isRetain && block.isConstant) {
      this.addError(
        `Variable cannot be both ${retainKeyword(block)} and CONSTANT`,
        block.sourceSpan.startLine,
        block.sourceSpan.startCol,
        block.sourceSpan.file,
      );
      return;
    }

    if (block.isNonRetain && block.isRetain) {
      this.addError(
        `Variable cannot be both ${retainKeyword(block)} and NON_RETAIN`,
        block.sourceSpan.startLine,
        block.sourceSpan.startCol,
        block.sourceSpan.file,
      );
      return;
    }

    if (block.isNonRetain && block.isConstant) {
      this.addError(
        "Variable cannot be both CONSTANT and NON_RETAIN",
        block.sourceSpan.startLine,
        block.sourceSpan.startCol,
        block.sourceSpan.file,
      );
      return;
    }

    // ---- CONSTANT ---------------------------------------------------------
    if (block.isConstant) {
      // CONSTANT requires initializer, except VAR_INPUT (the caller provides
      // the value), VAR_IN_OUT (bound by the call) and VAR_EXTERNAL
      if (
        blockType !== "VAR_INPUT" &&
        blockType !== "VAR_IN_OUT" &&
        blockType !== "VAR_EXTERNAL"
      ) {
        for (const decl of block.declarations) {
          if (!decl.initialValue) {
            const names = decl.names.join(", ");
            this.addWarning(
              `CONSTANT variable '${names}' has no initializer; it gets the default value of its type`,
              decl.sourceSpan.startLine,
              decl.sourceSpan.startCol,
              decl.sourceSpan.file,
            );
          }
        }
      }

      if (blockType === "VAR_OUTPUT") {
        this.addError(
          "VAR_OUTPUT cannot be CONSTANT",
          block.sourceSpan.startLine,
          block.sourceSpan.startCol,
          block.sourceSpan.file,
        );
      } else if (blockType === "VAR_IN_OUT") {
        this.requireFeature(
          FEATURES.var_in_out_constant,
          "VAR_IN_OUT CONSTANT",
          block.sourceSpan,
        );
      }
    }

    // ---- RETAIN -----------------------------------------------------------
    if (block.isRetain && block.isStatic === true) {
      this.addError(
        "VAR_STAT cannot be RETAIN or PERSISTENT",
        block.sourceSpan.startLine,
        block.sourceSpan.startCol,
        block.sourceSpan.file,
      );
      return;
    }
    if (block.isRetain) {
      // No instance, no state to retain. A FUNCTION is re-entered from scratch
      // on every call and a METHOD's locals live on the stack, so RETAIN there
      // is not a restriction we are imposing — it has nothing to describe.
      // Previously accepted in silence, which is the worst outcome: the user
      // believes a value survives a power cycle and it never did.
      if (!hasInstanceState) {
        this.addError(
          // Deliberately unnamed: the only scope name in reach here is the
          // owning FB's, and a method-level RETAIN reported against the FB
          // name reads as a lie — RETAIN on the FB's own VAR is legal. The
          // source span points at the offending block.
          `${retainKeyword(block)} is not allowed in a FUNCTION or METHOD: there is no instance, so the variables have nothing to retain`,
          block.sourceSpan.startLine,
          block.sourceSpan.startCol,
          block.sourceSpan.file,
        );
        return;
      }

      // VAR_INPUT and VAR_OUTPUT are deliberately absent: IEC 61131-3 permits
      // RETAIN on VAR, VAR_INPUT, VAR_OUTPUT and VAR_GLOBAL, and CODESYS
      // accepts all four. Refusing the first two rejected function blocks that
      // are valid everywhere else.
      //
      // The three below have no retainable storage of their own:
      //   VAR_IN_OUT   — a reference; the retention belongs to whatever it
      //                  points at.
      //   VAR_TEMP     — transient by definition, re-initialised every
      //                  invocation.
      //   VAR_EXTERNAL — a view onto a VAR_GLOBAL; that declaration is where
      //                  RETAIN belongs, and putting it here would suggest two
      //                  independent answers for one storage location.
      const invalidRetainTypes = ["VAR_IN_OUT", "VAR_TEMP", "VAR_EXTERNAL"];

      if (invalidRetainTypes.includes(blockType)) {
        this.addError(
          `${blockType} cannot be ${retainKeyword(block)}`,
          block.sourceSpan.startLine,
          block.sourceSpan.startCol,
          block.sourceSpan.file,
        );
      }
    }
  }

  /**
   * Refuse a construct whose dialect feature is off. The message names the
   * construct and the feature and, when profiles were loaded, which of them
   * have it, so the caller can pick one.
   */
  private requireFeature(
    feature: FeatureDef,
    construct: string,
    span: { startLine: number; startCol: number; file?: string | undefined },
    /** Appended to the message, e.g. `; write E#M`. */
    hint = "",
  ): void {
    if (hasFeature(this.features, feature) || this.librarySpans.has(span)) {
      return;
    }
    // One refusal per position (a repeated array-literal element is one).
    const message = this.featureMessage(feature, construct) + hint;
    if (
      this.errors.some(
        (e) =>
          e.message === message &&
          e.line === span.startLine &&
          e.column === span.startCol &&
          e.file === span.file,
      )
    ) {
      return;
    }
    this.addError(message, span.startLine, span.startCol, span.file);
  }

  /** `__XWORD`, also what XWORD and PVOID are lowered to with platform_types. */
  private requireAddressWord(span: SourceSpan): void {
    if (hasFeature(this.features, FEATURES.platform_types)) return;
    this.requireFeature(FEATURES.address_words, "__XWORD", span);
  }

  /** `<construct> needs the feature <id>`, plus the loaded profiles that have it. */
  private featureMessage(feature: FeatureDef, construct: string): string {
    const dialect = this.options.dialect ?? this.testFileDialect;
    const profiles = dialect ? profilesWithFeature(dialect, feature) : [];
    return featureRefusalMessage(feature, construct, profiles);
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
      ...(file ? { file } : {}),
    });
  }

  /**
   * Validate that property names don't collide with member variable names
   * within the same function block. A collision causes the setter parameter
   * to silently shadow the member variable.
   */
  private validatePropertyNameCollisions(ast: CompilationUnit): void {
    for (const fb of ast.functionBlocks) {
      if (fb.properties.length === 0) continue;

      // Collect all declared member variable names (case-insensitive)
      const memberNames = new Set<string>();
      for (const block of fb.varBlocks) {
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            memberNames.add(name.toUpperCase());
          }
        }
      }

      // Check each property name against member names
      for (const prop of fb.properties) {
        if (memberNames.has(prop.name.toUpperCase())) {
          this.addWarning(
            `Property '${prop.name}' in FUNCTION_BLOCK '${fb.name}' has the same name as a member variable. ` +
              `The setter parameter will shadow the member variable.`,
            prop.sourceSpan.startLine,
            prop.sourceSpan.startCol,
            prop.sourceSpan.file,
          );
        }
      }
    }
  }

  /**
   * A PROGRAM variable named like one of its METHODs: one C++ class member
   * cannot be both, so refused. An FB variable named like a member function of
   * its class (own, inherited or interface METHOD) is renamed in C++
   * (member-mangling.ts) and accepted; a VAR_EXTERNAL is no member. A METHOD
   * named like a variable the FB inherits is accepted too: codegen reaches
   * the variable qualified by its base.
   */
  private validateMethodNameCollisions(ast: CompilationUnit): void {
    for (const owner of ast.programs) {
      const methods = new Map(
        owner.methods.map((m) => [m.name.toUpperCase(), m.name]),
      );
      for (const block of owner.varBlocks) {
        if (block.blockType === "VAR_EXTERNAL") continue;
        for (const decl of block.declarations) {
          for (const n of decl.names) {
            const method = methods.get(n.toUpperCase());
            if (method === undefined) continue;
            this.addError(
              `Variable '${n}' in PROGRAM '${owner.name}' has the same name as method '${method}'`,
              decl.sourceSpan.startLine,
              decl.sourceSpan.startCol,
              decl.sourceSpan.file,
            );
          }
        }
      }
    }
  }

  /** `FUNCTION F : INT VAR f : ...`: the result is the variable of that name. */
  private refuseVariableNamedAsFunction(
    func: CompilationUnit["functions"][0],
  ): void {
    for (const decl of func.varBlocks.flatMap((block) => block.declarations)) {
      const name = decl.names.find(
        (n) => n.toUpperCase() === func.name.toUpperCase(),
      );
      if (name === undefined) continue;
      const { startLine, startCol, file } = decl.sourceSpan;
      this.addError(
        `Variable '${name}' has the name of its FUNCTION '${func.name}', which names the result; rename the variable`,
        startLine,
        startCol,
        file,
      );
    }
  }

  /**
   * Validate OOP modifier contradictions on function blocks and methods.
   */
  private validateOOPModifiers(ast: CompilationUnit): void {
    // Build FB lookup map for OVERRIDE and IMPLEMENTS validation
    const fbMap = new Map<string, FunctionBlockDeclaration>();
    for (const fb of ast.functionBlocks) {
      fbMap.set(fb.name.toUpperCase(), fb);
    }

    // Build interface lookup map
    const ifaceMap = new Map<string, Set<string>>();
    const ifaceDecls = new Map<string, InterfaceDeclaration>();
    for (const iface of ast.interfaces) {
      const methodNames = new Set<string>();
      for (const m of iface.methods) {
        methodNames.add(m.name.toUpperCase());
      }
      for (const name of [iface.name, ...(iface.aliases ?? [])]) {
        const upper = name.toUpperCase();
        ifaceDecls.set(upper, iface);
        ifaceMap.set(upper, methodNames);
      }
    }

    this.validateRedeclaredPrototypes(ast, ifaceDecls);
    for (const iface of ast.interfaces) {
      if (iface.library !== undefined) continue;
      this.reportOopProblems([
        ...prototypeProblems(iface),
        ...interfaceDeclarationProblems(iface),
        ...repeatedInterfaceProblems(iface, ifaceDecls),
      ]);
    }

    const refuse = (message: string, span: SourceSpan): void =>
      this.addError(message, span.startLine, span.startCol, span.file);
    for (const iface of ast.interfaces) {
      if (iface.library !== undefined) continue;
      refuseRepeatedMembers(iface, "INTERFACE", refuse);
    }

    // A PROGRAM has no base and no derived types: nothing to override.
    for (const prog of ast.programs) {
      refuseRepeatedMembers(prog, "PROGRAM", refuse);
      for (const method of prog.methods) {
        const modifier = method.isAbstract
          ? "ABSTRACT"
          : method.isOverride
            ? "OVERRIDE"
            : undefined;
        if (modifier === undefined) continue;
        this.addError(
          `Method '${method.name}' in PROGRAM '${prog.name}' cannot be ${modifier}: a PROGRAM has no inheritance.`,
          method.sourceSpan.startLine,
          method.sourceSpan.startCol,
          method.sourceSpan.file,
        );
      }
    }

    for (const fb of ast.functionBlocks) {
      refuseRepeatedMembers(fb, "FUNCTION_BLOCK", refuse);
      refuseSuperWithoutBase(fb, refuse);

      // ABSTRACT + FINAL on same FB is contradictory
      if (fb.isAbstract && fb.isFinal) {
        this.addError(
          `FUNCTION_BLOCK '${fb.name}' cannot be both ABSTRACT and FINAL.`,
          fb.sourceSpan.startLine,
          fb.sourceSpan.startCol,
          fb.sourceSpan.file,
        );
      }

      // Collect parent methods for OVERRIDE / FINAL validation
      const parentMethods = this.collectParentMethods(fb, fbMap);
      this.checkRedeclaredResults(fb, fbMap, parentMethods);

      // Cannot extend a FINAL FB
      if (fb.extends) {
        const parentFB =
          fbMap.get(fb.extends.toUpperCase()) ??
          this.symbolTables.lookupFunctionBlock(fb.extends)?.declaration;
        if (parentFB?.isFinal === true) {
          this.addError(
            `Cannot extend FINAL FUNCTION_BLOCK '${fb.extends}'.`,
            fb.sourceSpan.startLine,
            fb.sourceSpan.startCol,
            fb.sourceSpan.file,
          );
        }
      }

      this.checkPropertyModifiers(fb, fbMap);
      this.checkAbstractMembersProvided(fb, fbMap);
      const bases = this.baseBlocks(fb, fbMap);
      const internal = internalOverrides(
        ast,
        fb,
        bases,
        this.symbolTables.internalAccess,
      );
      this.reportOopProblems([
        ...baseBodyCallProblems(fb),
        ...interfaceAccessProblems(
          fb,
          ifaceDecls,
          libraryMayCloseMembers(fb, this.symbolTables.internalAccess),
        ),
        ...abstractMemberProblems(fb),
        ...(hasFeature(this.features, FEATURES.fb_property)
          ? accessorlessPropertyProblems(fb)
          : []),
        ...repeatedInterfaceProblems(fb, ifaceDecls),
        ...memberKindClashes(
          fb,
          bases,
          hasFeature(this.features, FEATURES.property_over_method),
        ),
        ...inheritedMemberClashes(fb, bases),
        ...(this.iec3Rules ? missingOverrideProblems(fb, bases) : []),
        ...overrideAccessProblems(
          fb,
          bases,
          this.iec3Rules,
          new Set(internal.map((o) => o.own)),
          // A loaded library may not record the access its source had
          (from, access) =>
            this.profileSelected() &&
            (access !== "PUBLIC" || fbMap.has(from.toUpperCase())) &&
            this.symbolTables.internalAccess.library === undefined &&
            fb.libraryOwner === undefined,
        ),
        ...internal,
      ]);

      // ABSTRACT method in non-abstract FB is an error
      for (const method of fb.methods) {
        const hidden = method.hiddenName?.toUpperCase();
        const redeclared =
          hidden === undefined
            ? undefined
            : [...parentMethods.values()].find(
                (m) => m.hiddenName?.toUpperCase() === hidden,
              );
        if (redeclared !== undefined && redeclared.visibility !== "PRIVATE") {
          this.validateOverrideSignature(
            method,
            redeclared,
            fb.name,
            fb.extends!,
          );
        }
        if (method.isAbstract && !fb.isAbstract) {
          this.addError(
            `Method '${method.name}' is ABSTRACT but FUNCTION_BLOCK '${fb.name}' is not ABSTRACT. ` +
              `ABSTRACT methods can only appear in ABSTRACT function blocks.`,
            method.sourceSpan.startLine,
            method.sourceSpan.startCol,
            method.sourceSpan.file,
          );
        }

        // ABSTRACT + FINAL on same method is contradictory
        if (method.isAbstract && method.isFinal) {
          this.addError(
            `Method '${method.name}' in '${fb.name}' cannot be both ABSTRACT and FINAL.`,
            method.sourceSpan.startLine,
            method.sourceSpan.startCol,
            method.sourceSpan.file,
          );
        }

        if (method.isAbstract && method.visibility === "PRIVATE") {
          this.addError(
            `Method '${method.name}' in '${fb.name}' cannot be both ABSTRACT and PRIVATE: no derived block could provide it.`,
            method.sourceSpan.startLine,
            method.sourceSpan.startCol,
            method.sourceSpan.file,
          );
        }

        // A FINAL method stays as it is, with or without OVERRIDE
        if (fb.extends && !method.isOverride) {
          const inherited =
            parentMethods.get(method.name.toUpperCase()) ??
            this.libraryBaseMethods(fb, fbMap)?.find(
              (m) => m.name.toUpperCase() === method.name.toUpperCase(),
            );
          if (inherited?.isFinal === true) {
            this.addError(
              `Cannot override FINAL method '${method.name}' from '${fb.extends}'.`,
              method.sourceSpan.startLine,
              method.sourceSpan.startCol,
              method.sourceSpan.file,
            );
          }
        }

        // OVERRIDE validation
        if (method.isOverride) {
          if (!fb.extends) {
            this.addError(
              `Method '${method.name}' in '${fb.name}' is marked OVERRIDE but '${fb.name}' does not extend any function block.`,
              method.sourceSpan.startLine,
              method.sourceSpan.startCol,
              method.sourceSpan.file,
            );
          } else {
            const upper = method.name.toUpperCase();
            const libraryMethods = this.libraryBaseMethods(fb, fbMap);
            const parentMethod =
              parentMethods.get(upper) ??
              libraryMethods?.find((m) => m.name.toUpperCase() === upper);
            // An archive that lists no methods may have this one
            if (!parentMethod && libraryMethods === undefined) continue;
            if (!parentMethod && this.reportUnloadedBase(fb, fbMap)) continue;
            if (!parentMethod) {
              this.addError(
                `Method '${method.name}' in '${fb.name}' is marked OVERRIDE but no method '${method.name}' exists in parent '${fb.extends}'.`,
                method.sourceSpan.startLine,
                method.sourceSpan.startCol,
                method.sourceSpan.file,
              );
              // A base's PRIVATE METHOD: refused by overrideAccessProblems
            } else if (parentMethod.visibility !== "PRIVATE") {
              // Cannot override a FINAL method
              if (parentMethod.isFinal) {
                this.addError(
                  `Cannot override FINAL method '${method.name}' from '${fb.extends}'.`,
                  method.sourceSpan.startLine,
                  method.sourceSpan.startCol,
                  method.sourceSpan.file,
                );
              }
              // Signature must match parent
              this.validateOverrideSignature(
                method,
                parentMethod,
                fb.name,
                fb.extends,
              );
            }
          }
        }
      }

      this.validateImplementedProperties(ast, fb, fbMap, ifaceDecls);
      // IMPLEMENTS contract validation: check all interface methods are
      // provided; an ABSTRACT block at least declares each one ABSTRACT
      if (fb.implements) {
        // A lowered ACTION (fromAction) never implements an interface method.
        const fbMethodNames = new Set<string>();
        for (const m of fb.methods) {
          if (m.fromAction !== true) {
            fbMethodNames.add((m.hiddenName ?? m.name).toUpperCase());
          }
        }
        // Include inherited methods, and those of a library base, which the
        // AST does not hold: the nearest of a name, when a call can reach it
        const libraryInherited = this.libraryBaseMethods(fb, fbMap);
        const inherited = new Map<string, MethodDeclaration>();
        for (const m of [
          ...parentMethods.values(),
          ...(libraryInherited ?? []),
        ]) {
          const upper = (m.hiddenName ?? m.name).toUpperCase();
          if (m.fromAction === true || inherited.has(upper)) continue;
          inherited.set(upper, m);
          if (m.visibility !== "PUBLIC") continue;
          if (this.inheritedInternal(ast, fb, fbMap, m) !== "error") {
            fbMethodNames.add(upper);
          }
        }

        for (const ifaceName of fb.implements) {
          // The interface's own methods and those of its EXTENDS bases
          const requiredMethods = new Set<string>();
          const seenIfaces = new Set<string>();
          const collect = (name: string): void => {
            const upper = name.toUpperCase();
            if (seenIfaces.has(upper)) return;
            seenIfaces.add(upper);
            for (const m of ifaceMap.get(upper) ?? []) requiredMethods.add(m);
            for (const base of ifaceDecls.get(upper)?.extends ?? []) {
              collect(base);
            }
          };
          collect(ifaceName);
          this.validateInterfaceMethodSignatures(
            fb,
            parentMethods,
            libraryInherited ?? [],
            [...seenIfaces].flatMap((n) => {
              const decl = ifaceDecls.get(n);
              return decl ? [decl] : [];
            }),
          );
          for (const reqMethod of requiredMethods) {
            // An unnamed method prototype is refused by the parser already.
            if (
              reqMethod !== "" &&
              !fbMethodNames.has(reqMethod) &&
              libraryInherited !== undefined
            ) {
              const hidden = inherited.get(reqMethod);
              if (hidden === undefined && this.reportUnloadedBase(fb, fbMap)) {
                continue;
              }
              this.addError(
                `FUNCTION_BLOCK '${fb.name}' implements '${ifaceName}' but does not provide method '${reqMethod}'${hidden === undefined ? (fb.isAbstract ? "; declare it ABSTRACT or give it a body" : ".") : `: the one it inherits is ${hidden.internal === true ? "INTERNAL" : hidden.visibility}${unspecifiedAccess(hidden)}, an interface's is PUBLIC`}`,
                fb.sourceSpan.startLine,
                fb.sourceSpan.startCol,
                fb.sourceSpan.file,
              );
            }
          }
        }
      }
    }
  }

  /** The blocks for which {@link reportUnloadedBase} gave its error. */
  private readonly unloadedBaseReported = new Set<FunctionBlockDeclaration>();

  /**
   * One error when `fb` extends a library block whose base is in a library
   * that is not loaded, so that its members are unknown; false without one.
   */
  private reportUnloadedBase(
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
  ): boolean {
    let library: string | undefined;
    // The blocks after it are others of the name of its base
    const last = this.baseBlocks(fb, fbMap).find((base) => {
      if (base.libraryOwner === undefined) return false;
      library = this.symbolTables.lookupLibraryFunctionBlock(
        base.libraryOwner,
        base.name,
      )?.libraryBaseUnloaded;
      return library !== undefined;
    });
    if (library === undefined || last?.extends === undefined) return false;
    if (this.unloadedBaseReported.has(fb)) return true;
    this.unloadedBaseReported.add(fb);
    const needed = declaredBeside(last.extends, library);
    const declared = fbMap.has(needed.toUpperCase());
    this.addError(
      `Library '${last.libraryOwner}', whose '${last.name}' FUNCTION_BLOCK '${fb.name}' extends, ${needsUnloaded(needed, library)}` +
        (declared
          ? `the '${needed}' declared here cannot take its place; load '${library}' instead of compiling it, or compile '${last.libraryOwner}' with it`
          : `load '${library}' too`),
      fb.sourceSpan.startLine,
      fb.sourceSpan.startCol,
      fb.sourceSpan.file,
    );
    return true;
  }

  /**
   * How `fb` may provide an INTERFACE's member with the INTERNAL `member` it
   * inherits from another library; undefined when it is not such a one.
   */
  private inheritedInternal(
    ast: CompilationUnit | undefined,
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
    member: MethodDeclaration | PropertyDeclaration,
    internal = member.internal === true,
  ): "error" | "warning" | undefined {
    if (!internal) return undefined;
    const same = (m: MethodDeclaration | PropertyDeclaration): boolean =>
      m === member;
    const base = this.baseBlocks(fb, fbMap).find(
      (b) => b.methods.some(same) || b.properties.some(same),
    );
    return (
      base &&
      internalToOtherLibrary(
        ast,
        base,
        { kind: member.kind, name: member.name, internal: true },
        fb.sourceSpan.file,
        this.symbolTables.internalAccess,
      )?.severity
    );
  }

  private reportOopProblems(problems: readonly OopProblem[]): void {
    for (const { message, span, severity } of problems) {
      const at = [span.startLine, span.startCol, span.file] as const;
      if (severity === "error") this.addError(message, ...at);
      else this.addWarning(message, ...at);
    }
  }

  /** The blocks `fb` extends, nearest first; a library's with the methods and properties its archive records. */
  private baseBlocks(
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
  ): FunctionBlockDeclaration[] {
    const bases: FunctionBlockDeclaration[] = [];
    const seen = new Set<FunctionBlockDeclaration | FunctionBlockSymbol>([fb]);
    let name = fb.extends;
    let library: FunctionBlockSymbol | undefined;
    while (name !== undefined) {
      const own =
        library === undefined ? fbMap.get(name.toUpperCase()) : undefined;
      if (own !== undefined) {
        if (seen.has(own)) break;
        seen.add(own);
        bases.push(own);
        name = own.extends;
        continue;
      }
      library =
        library === undefined
          ? this.symbolTables.lookupFunctionBlock(name)
          : this.symbolTables.lookupFunctionBlockBase(library);
      if (library?.libraryName === undefined || seen.has(library)) break;
      seen.add(library);
      const { declaration, libraryMethods } = library;
      if (declaration === undefined) break;
      bases.push({
        ...declaration,
        methods: libraryMethods?.() ?? [],
        libraryOwner: library.libraryName,
      });
      name = declaration.extends;
    }
    return bases;
  }

  /** ABSTRACT, FINAL and OVERRIDE of a PROPERTY, checked as a METHOD's are. */
  private checkPropertyModifiers(
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
  ): void {
    for (const prop of fb.properties) {
      const refuse = (message: string): void =>
        this.addError(
          message,
          prop.sourceSpan.startLine,
          prop.sourceSpan.startCol,
          prop.sourceSpan.file,
        );
      if (prop.isAbstract === true && !fb.isAbstract) {
        refuse(
          `Property '${prop.name}' is ABSTRACT but FUNCTION_BLOCK '${fb.name}' is not ABSTRACT. ` +
            `ABSTRACT properties can only appear in ABSTRACT function blocks.`,
        );
      }
      if (prop.isAbstract === true && prop.isFinal === true) {
        refuse(
          `Property '${prop.name}' in '${fb.name}' cannot be both ABSTRACT and FINAL.`,
        );
      }
      if (prop.isAbstract === true && prop.visibility === "PRIVATE") {
        refuse(
          `Property '${prop.name}' in '${fb.name}' cannot be both ABSTRACT and PRIVATE: no derived block could provide it.`,
        );
      }
      const upper = prop.name.toUpperCase();
      const inherited = this.baseBlocks(fb, fbMap)
        .flatMap((base) => base.properties)
        .find((p) => p.name.toUpperCase() === upper);
      if (inherited?.isFinal === true) {
        refuse(
          `Cannot override FINAL property '${prop.name}' from '${fb.extends}'.`,
        );
      }
      // An archive that lists no methods may have this PROPERTY
      if (
        prop.isOverride === true &&
        inherited === undefined &&
        this.libraryBaseMethods(fb, fbMap) !== undefined &&
        !this.reportUnloadedBase(fb, fbMap)
      ) {
        refuse(
          fb.extends === undefined
            ? `Property '${prop.name}' in '${fb.name}' is marked OVERRIDE but '${fb.name}' does not extend any function block.`
            : `Property '${prop.name}' in '${fb.name}' is marked OVERRIDE but no property '${prop.name}' exists in parent '${fb.extends}'.`,
        );
      }
    }
  }

  /** A block that is not ABSTRACT gives every ABSTRACT method and property it inherits a body. */
  private checkAbstractMembersProvided(
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
  ): void {
    this.refuseAbstractSuper(fb, fbMap);
    if (fb.isAbstract) return;
    type Given = {
      kind: string;
      member: MethodDeclaration | PropertyDeclaration;
      get: boolean;
      set: boolean;
      /** A library's block has it: checked when the library was compiled. */
      library: boolean;
    };
    const given = new Map<string, Given>();
    const refuse = (message: string, at: SourceSpan): void =>
      this.addError(message, at.startLine, at.startCol, at.file);
    for (const block of [fb, ...this.baseBlocks(fb, fbMap)]) {
      const library = fbMap.get(block.name.toUpperCase()) !== block;
      for (const [kind, member] of [
        ...block.methods.map((m) => ["method", m] as const),
        ...block.properties.map((p) => ["property", p] as const),
      ]) {
        const upper = member.name.toUpperCase();
        const own = given.get(upper);
        const property = member.kind === "PropertyDeclaration";
        const get = property && member.getter !== undefined;
        const set = property && member.setter !== undefined;
        if (own === undefined) {
          given.set(upper, { kind, member, get, set, library });
          if (member.isAbstract !== true || block === fb) continue;
          refuse(
            `FUNCTION_BLOCK '${fb.name}' does not provide the ABSTRACT ${kind} '${member.name}' of '${block.name}'; declare '${fb.name}' ABSTRACT or give it one`,
            fb.sourceSpan,
          );
          continue;
        }
        if (
          member.isAbstract === true &&
          own.member.isAbstract !== true &&
          !own.library
        ) {
          const what = `the ABSTRACT ${kind} '${member.name}' of '${block.name}'`;
          const at = own.member.sourceSpan;
          if (own.kind !== kind) {
            refuse(
              `FUNCTION_BLOCK '${fb.name}' has ${own.kind} '${own.member.name}' in place of ${what}`,
              at,
            );
          } else if ((get && !own.get) || (set && !own.set)) {
            refuse(
              `FUNCTION_BLOCK '${fb.name}' provides ${what} without its ${get && !own.get ? "GET" : "SET"} accessor`,
              at,
            );
          } else if (
            // An OVERRIDE METHOD is compared with the one it overrides
            !(own.kind === "method" && own.member.isOverride === true) &&
            !this.sameMemberSignature(own.member, member)
          ) {
            refuse(
              `${kind === "method" ? "Method" : "Property"} '${own.member.name}' of FUNCTION_BLOCK '${fb.name}' has another ${kind === "method" ? "signature" : "type"} than ${what}`,
              at,
            );
          }
        }
        own.get ||= get;
        own.set ||= set;
      }
    }
  }

  /** Two METHODs with the same result and parameters, or two PROPERTYs of one type, as C++ sees them. */
  private sameMemberSignature(
    a: MethodDeclaration | PropertyDeclaration,
    b: MethodDeclaration | PropertyDeclaration,
  ): boolean {
    const keys = (
      m: MethodDeclaration | PropertyDeclaration,
    ): readonly string[] => {
      if (m.kind === "PropertyDeclaration") return [this.signatureKey(m.type)];
      return [
        m.returnType === undefined ? "" : this.signatureKey(m.returnType),
        ...m.varBlocks
          .filter((v) =>
            ["VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT"].includes(v.blockType),
          )
          .flatMap((v) =>
            v.declarations.flatMap((d) =>
              d.names.map(
                () =>
                  `${v.blockType} ${this.parameterKey(v.blockType, d.type)}`,
              ),
            ),
          ),
      ];
    };
    const x = keys(a);
    const y = keys(b);
    return (
      x.length === y.length && x.every((key, i) => sameCppType(key, y[i]!))
    );
  }

  /** `SUPER^.M()` and `SUPER^.P` of a member the nearest base declares ABSTRACT: nothing to run. */
  private refuseAbstractSuper(
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
  ): void {
    const bases = this.baseBlocks(fb, fbMap);
    if (
      !bases.some((b) =>
        [...b.methods, ...b.properties].some((m) => m.isAbstract === true),
      )
    ) {
      return;
    }
    // What a store sets needs a SET, everything else a GET
    const stored = new Set<ASTNode>();
    const check = (
      name: string | undefined,
      span: SourceSpan,
      caret: boolean,
      accessor: "getter" | "setter" = "getter",
    ): void => {
      const upper = name?.toUpperCase();
      for (const base of bases) {
        const member = [...base.methods, ...base.properties].find(
          (m) => m.name.toUpperCase() === upper,
        );
        if (member === undefined) continue;
        if (
          member.kind === "PropertyDeclaration" &&
          member[accessor] === undefined
        ) {
          continue;
        }
        if (member.isAbstract === true) {
          this.addError(
            `SUPER${caret ? "^" : ""}.${member.name} has nothing to run: '${member.name}' is ABSTRACT in '${base.name}'`,
            span.startLine,
            span.startCol,
            span.file,
          );
        }
        return;
      }
    };
    walkAST(fb, (node) => {
      if (node.kind === "AssignmentStatement") {
        const { target } = node as AssignmentStatement;
        if (
          target.kind === "VariableExpression" &&
          target.fieldAccess.length === 1
        ) {
          stored.add(target);
        }
      }
      if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        const [self, name, ...rest] = call.functionName.split(".");
        if (self?.toUpperCase() === "SUPER" && rest.length === 0) {
          check(name, call.sourceSpan, call.bareCaret === true);
        }
      } else if (node.kind === "MethodCallExpression") {
        const call = node as MethodCallExpression;
        const { object } = call;
        if (
          object.kind === "VariableExpression" &&
          object.name.toUpperCase() === "SUPER" &&
          object.fieldAccess.length === 0
        ) {
          check(call.methodName, call.sourceSpan, object.bareCaret === true);
        }
      } else if (node.kind === "VariableExpression") {
        const read = node as VariableExpression;
        if (read.name.toUpperCase() === "SUPER") {
          check(
            read.fieldAccess[0],
            read.sourceSpan,
            read.bareCaret === true,
            stored.has(read) ? "setter" : "getter",
          );
        }
      }
    });
  }

  /** Name the feature that accepts the form the last error refuses. */
  private hint(feature: FeatureDef): void {
    hintFeatures(this.errors, this.features, [feature]);
  }

  /** Feature differing_signatures: `a` may stand where the INTERFACE declares `b`. */
  private mayDiffer(a: TypeReference, b: TypeReference): boolean {
    return (
      hasFeature(this.features, FEATURES.differing_signatures) &&
      this.convertible(a, b)
    );
  }

  private convertible(a: TypeReference, b: TypeReference): boolean {
    return convertibleInSignature(
      this.throughAliases(a),
      this.throughAliases(b),
    );
  }

  /** Whether `a` and `b` are one type once their aliases are followed. */
  private sameThroughAliases(a: TypeReference, b: TypeReference): boolean {
    return sameCppType(this.aliasedTypeKey(a), this.aliasedTypeKey(b));
  }

  /**
   * A METHOD or PROPERTY redeclared without OVERRIDE and with another result
   * type. With the feature it hides the base's: a call through the base block
   * runs the base's own.
   */
  private checkRedeclaredResults(
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
    parentMethods: ReadonlyMap<string, MethodDeclaration>,
  ): void {
    if (fb.extends === undefined) return;
    const text = (t: TypeReference | undefined): string =>
      t === undefined ? "nothing" : typeText(t);
    const key = (t: TypeReference | undefined): string =>
      t === undefined ? "" : this.signatureKey(t);
    const check = (
      kind: "Method" | "Property",
      own: MethodDeclaration | PropertyDeclaration,
      type: TypeReference | undefined,
      base: TypeReference | undefined,
    ): void => {
      if (sameCppType(key(type), key(base))) return;
      const what = `${kind} '${own.name}' of FUNCTION_BLOCK '${fb.name}' has the result type ${text(type)}, the one it redeclares ${text(base)}`;
      const { startLine, startCol, file } = own.sourceSpan;
      if (hasFeature(this.features, FEATURES.differing_signatures)) {
        this.addWarning(
          `${what}: a call through the base block runs the base's`,
          startLine,
          startCol,
          file,
        );
      } else {
        this.addError(what, startLine, startCol, file);
        this.hint(FEATURES.differing_signatures);
      }
    };
    const libraryMethods = this.libraryBaseMethods(fb, fbMap) ?? [];
    const bases = this.baseBlocks(fb, fbMap);
    // A name only PRIVATE members of the bases have is free: nothing is redeclared
    const free = (
      members: ReadonlyArray<MethodDeclaration | PropertyDeclaration>,
      upper: string,
    ): boolean =>
      members.every(
        (m) => m.name.toUpperCase() !== upper || m.visibility === "PRIVATE",
      );
    const baseMethods = bases.flatMap((b) => b.methods);
    const baseProperties = bases.flatMap((b) => b.properties);
    for (const method of fb.methods) {
      if (method.isOverride || method.fromAction === true) continue;
      if (free(baseMethods, method.name.toUpperCase())) continue;
      const upper = method.name.toUpperCase();
      const base =
        parentMethods.get(upper) ??
        libraryMethods.find((m) => m.name.toUpperCase() === upper);
      if (base === undefined || base.fromAction === true) continue;
      // Other parameters make another C++ method
      const own = signatureParams(method);
      const theirs = signatureParams(base);
      if (
        own.length !== theirs.length ||
        own.some((p, i) => !this.sameParameter(p, theirs[i]!))
      ) {
        // Each block of a chain has its own FB_init and FB_exit
        if (upper === "FB_INIT") continue;
        if (upper === FB_EXIT && hasFeature(this.features, FEATURES.fb_exit)) {
          continue;
        }
        const sameCpp =
          own.length === theirs.length &&
          own.every((p, i) => this.sameCppParameter(p, theirs[i]!));
        this.addWarning(
          `Method '${method.name}' of FUNCTION_BLOCK '${fb.name}' has other parameters than the one it redeclares${sameCpp ? "" : ": a call through the base block runs the base's"}`,
          method.sourceSpan.startLine,
          method.sourceSpan.startCol,
          method.sourceSpan.file,
        );
        continue;
      }
      check("Method", method, method.returnType, base.returnType);
    }
    for (const property of fb.properties) {
      const upper = property.name.toUpperCase();
      if (free(baseProperties, upper)) continue;
      const seen = new Set<string>();
      let base = this.symbolTables.lookupFunctionBlock(fb.extends);
      while (base !== undefined && !seen.has(base.name.toUpperCase())) {
        seen.add(base.name.toUpperCase());
        const declared: FunctionBlockDeclaration | undefined =
          fbMap.get(base.name.toUpperCase()) ?? base.declaration;
        const found = declarationNamed(declared?.properties, upper);
        if (found !== undefined) {
          check("Property", property, property.type, found.type);
          break;
        }
        base = this.symbolTables.lookupFunctionBlockBase(base);
      }
    }
  }

  /** The key of `type` in a signature: a library's type under its one name, aliases followed with differing_signatures. */
  private signatureKey(type: TypeReference): string {
    if (!hasFeature(this.features, FEATURES.differing_signatures)) {
      return this.libraryTypeKey(type);
    }
    return this.aliasedTypeKey(type);
  }

  private aliasedTypeKey(type: TypeReference): string {
    const end = this.throughAliases(type);
    return this.libraryTypeKey(
      aliasedDeclaration(end, this.symbolTables) ?? end,
    );
  }

  /** The key of a METHOD's parameter: a VAR_IN_OUT binds a variable of its very type. */
  private parameterKey(blockType: string, type: TypeReference): string {
    return blockType === "VAR_IN_OUT"
      ? this.libraryTypeKey(type)
      : this.signatureKey(type);
  }

  /** `E_X`, `NS.E_X` and the emitted `E_X__NS` are one type of library NS. */
  private libraryTypeKey(type: TypeReference): string {
    const emitted = (name: string): string =>
      emittedLibraryTypeName(name, this.symbolTables);
    const key = cppTypeKey({
      ...type,
      name: emitted(type.name),
      ...(type.elementTypeName !== undefined
        ? { elementTypeName: emitted(type.elementTypeName) }
        : {}),
    });
    return withInlineTypeKeys(key, this.symbolTables);
  }

  /**
   * An initial value or init argument of a VAR_INST variable that reads the
   * variable itself, or a local of the METHOD: it is set when the block's
   * instance starts, before any call has locals.
   */
  private refuseSelfReadingInstances(method: MethodDeclaration): void {
    const locals = new Set(
      method.varBlocks
        .filter((b) => b.blockType !== "VAR_INST")
        .flatMap((b) => b.declarations.flatMap((d) => d.names))
        .map((n) => n.toUpperCase()),
    );
    for (const block of method.varBlocks) {
      if (block.blockType !== "VAR_INST") continue;
      for (const decl of block.declarations) {
        const names = new Set(decl.names.map((n) => n.toUpperCase()));
        const visit = (node: ASTNode): boolean | undefined => {
          if (node.kind !== "VariableExpression") return undefined;
          const { name, sourceSpan, globalDot } = node as VariableExpression;
          const upper = name.toUpperCase();
          const own = names.has(upper);
          if (!own && (globalDot !== undefined || !locals.has(upper))) {
            return undefined;
          }
          this.addError(
            own
              ? `The initial value of VAR_INST variable '${name}' reads the variable itself`
              : `The initial value of VAR_INST variable '${decl.names[0] ?? ""}' reads '${name}', a local variable of ${/^__[GS]ET_/.test(method.name) ? "the PROPERTY" : `METHOD '${method.name}'`}: it is set when the instance starts, not at a call`,
            sourceSpan.startLine,
            sourceSpan.startCol,
            sourceSpan.file,
          );
          return false;
        };
        if (decl.initialValue !== undefined) walkAST(decl.initialValue, visit);
        for (const arg of decl.fbInitArguments ?? []) {
          walkAST(arg.value, visit);
        }
      }
    }
  }

  /** {@link typeThroughAliases} with this analysis's symbols. */
  private throughAliases(type: TypeReference): TypeReference {
    return typeThroughAliases(type, this.symbolTables);
  }

  /**
   * Where `method` differs from `required`, declared by `other`, in its C++
   * signature: what to say, and the parameters compared alike before it. An
   * `inherited` METHOD's inputs may differ, and it may have more parameters.
   */
  private signatureMismatch(
    method: MethodDeclaration,
    required: MethodDeclaration,
    other: string,
    inherited = false,
  ): SignatureMismatch | undefined {
    const key = (m: MethodDeclaration): string =>
      m.returnType ? this.signatureKey(m.returnType) : "";
    const result = (m: MethodDeclaration): string =>
      m.returnType ? typeText(m.returnType) : "nothing";
    if (!sameCppType(key(method), key(required))) {
      return {
        detail: `it returns ${result(method)}, ${other} ${result(required)}`,
        parameter: 0,
        acceptedDiffering:
          method.returnType !== undefined &&
          required.returnType !== undefined &&
          this.sameThroughAliases(method.returnType, required.returnType),
      };
    }
    const own = signatureParams(method);
    const want = signatureParams(required);
    const matched =
      own.length === want.length ||
      (inherited && hasFeature(this.features, FEATURES.differing_signatures))
        ? matchedParameters(own, want)
        : undefined;
    if (matched === undefined) {
      return {
        detail: `it has ${own.length} parameter(s), ${other} ${want.length}`,
        parameter: 0,
      };
    }
    // A VAR_OUTPUT for a VAR_IN_OUT: one C++ signature, reported after any other
    let section: SignatureMismatch | undefined;
    for (const [i, a] of own.entries()) {
      const b = matched[i];
      if (b === undefined) continue;
      const byRef = a.blockType !== "VAR_INPUT";
      if (a.blockType !== b.blockType) {
        const detail = `parameter ${i + 1} '${a.name}' is ${a.blockType}, ${other}'s '${b.name}' is ${b.blockType}`;
        if (byRef !== (b.blockType !== "VAR_INPUT")) {
          return { detail, parameter: i };
        }
        section ??= { detail, parameter: own.length, sectionOnly: true };
      }
      if (
        !sameCppType(
          this.parameterKey(a.blockType, a.type),
          this.parameterKey(b.blockType, b.type),
        ) &&
        (byRef || !inherited || !this.mayDiffer(a.type, b.type))
      ) {
        return {
          detail: `parameter ${i + 1} '${a.name}' is ${typeText(a.type)}, ${other}'s '${b.name}' is ${typeText(b.type)}`,
          parameter: i,
          acceptedDiffering:
            (a.blockType !== "VAR_IN_OUT" &&
              this.sameThroughAliases(a.type, b.type)) ||
            (!byRef && inherited && this.convertible(a.type, b.type)),
        };
      }
    }
    return section;
  }

  /**
   * An interface and its EXTENDS bases may declare a METHOD or PROPERTY twice
   * only with one signature: no block could provide both. Reported at the
   * interface that brings the two together.
   */
  private validateRedeclaredPrototypes(
    ast: CompilationUnit,
    ifaceDecls: ReadonlyMap<string, InterfaceDeclaration>,
  ): void {
    const closure = (
      iface: InterfaceDeclaration,
    ): Set<InterfaceDeclaration> => {
      const found = new Set([iface]);
      for (const one of found) {
        for (const base of one.extends ?? []) {
          const decl = ifaceDecls.get(base.toUpperCase());
          if (decl !== undefined) found.add(decl);
        }
      }
      return found;
    };
    for (const iface of ast.interfaces) {
      const all = [...closure(iface)];
      const bases = all.slice(1).map((b) => closure(b));
      const check = <T extends MethodDeclaration | PropertyDeclaration>(
        what: string,
        members: (i: InterfaceDeclaration) => readonly T[],
        differs: (
          a: T,
          b: T,
        ) => { detail: string; sectionOnly?: true } | undefined,
      ): void => {
        const nearest = new Map<
          string,
          { member: T; of: InterfaceDeclaration }
        >();
        for (const of of all) {
          for (const member of members(of)) {
            const key = member.name.toUpperCase();
            const first = nearest.get(key);
            if (first === undefined) {
              nearest.set(key, { member, of });
              continue;
            }
            if (
              first.of === of ||
              bases.some((b) => b.has(first.of) && b.has(of))
            ) {
              continue;
            }
            const mismatch = differs(first.member, member);
            if (mismatch === undefined) continue;
            this.reportSignatureMismatch(
              mismatch,
              `${what} '${first.member.name}' of INTERFACE '${first.of.name}' does not match the one of ${first.of === iface ? "its base" : "the other base"} '${of.name}'`,
              first.of === iface ? first.member.sourceSpan : iface.sourceSpan,
            );
          }
        }
      };
      check(
        "Method",
        (i) => i.methods.filter((m) => m.name !== ""),
        (a, b) => this.signatureMismatch(a, b, "the other"),
      );
      check(
        "Property",
        (i) => i.properties.filter((p) => p.name !== ""),
        (a, b) =>
          sameCppType(this.signatureKey(a.type), this.signatureKey(b.type))
            ? undefined
            : {
                detail: `it is ${typeText(a.type)}, the other ${typeText(b.type)}`,
              },
      );
    }
  }

  /** An error; of a VAR_OUTPUT for a VAR_IN_OUT alone, which runs, a warning but under iec-3 and --strict. */
  private reportSignatureMismatch(
    mismatch: { detail: string; sectionOnly?: true },
    where: string,
    span: ASTNode["sourceSpan"],
  ): void {
    const { startLine, startCol, file } = span;
    const message = `${where}: ${mismatch.detail}`;
    if (
      mismatch.sectionOnly === true &&
      !this.iec3Rules &&
      this.options.strict !== true
    ) {
      this.addWarning(message, startLine, startCol, file);
    } else {
      this.addError(message, startLine, startCol, file);
    }
  }

  /**
   * Each method an FB provides for an interface method must have its C++
   * signature: the same inputs (by value) and outputs or in/outs (by
   * reference) in order, of the same types, and the same return type. A
   * parameter named otherwise only warns: the C++ still overrides.
   */
  private validateInterfaceMethodSignatures(
    fb: FunctionBlockDeclaration,
    parentMethods: ReadonlyMap<string, MethodDeclaration>,
    /** Those of its library bases, which come after the parents. */
    libraryMethods: readonly MethodDeclaration[],
    interfaces: readonly InterfaceDeclaration[],
  ): void {
    for (const iface of interfaces) {
      for (const required of iface.methods) {
        const upper = required.name.toUpperCase();
        const named = (m: MethodDeclaration): boolean =>
          m.fromAction !== true &&
          (m.hiddenName ?? m.name).toUpperCase() === upper;
        const method =
          fb.methods.find(named) ??
          parentMethods.get(upper) ??
          [...parentMethods.values()].find(named) ??
          libraryMethods.find((m) => m.name.toUpperCase() === upper);
        if (!method || method.fromAction === true) continue;
        const where = `Method '${method.name}' of FUNCTION_BLOCK '${fb.name}' does not match interface '${iface.name}'`;
        const own = signatureParams(method);
        const want = signatureParams(required);
        const inherited = !fb.methods.includes(method);
        // A library's METHOD has no place in the sources
        const span =
          inherited && !parentMethods.has(upper)
            ? fb.sourceSpan
            : method.sourceSpan;
        // A block's own METHOD must match; TwinCAT takes more of an inherited one
        const mismatch = this.signatureMismatch(
          method,
          required,
          "the interface",
          inherited,
        );
        if (mismatch !== undefined) {
          this.reportSignatureMismatch(mismatch, where, span);
          if (mismatch.acceptedDiffering === true) {
            this.hint(FEATURES.differing_signatures);
          }
        }
        const matched = matchedParameters(own, want) ?? [];
        for (let i = 0; i < (mismatch?.parameter ?? own.length); i++) {
          const a = own[i]!;
          const b = matched[i];
          if (b === undefined) {
            this.addWarning(
              `Parameter ${i + 1} '${a.name}' of method '${method.name}' of FUNCTION_BLOCK '${fb.name}' is not in interface '${iface.name}': a call through the interface ${a.blockType === "VAR_INPUT" ? "passes its initial value" : "drops its value"}`,
              span.startLine,
              span.startCol,
              span.file,
            );
            continue;
          }
          this.checkReadOnlyInOut(
            a,
            b,
            `method '${method.name}' of FUNCTION_BLOCK '${fb.name}'`,
            `interface '${iface.name}'`,
            span,
          );
          if (a.name.toUpperCase() !== b.name.toUpperCase()) {
            this.addWarning(
              `Parameter ${i + 1} '${a.name}' of method '${method.name}' of FUNCTION_BLOCK '${fb.name}' is named '${b.name}' in interface '${iface.name}': a call with named arguments through the FB differs from one through the interface`,
              span.startLine,
              span.startCol,
              span.file,
            );
          }
        }
      }
    }
  }

  /**
   * Collect all methods from the parent chain of a function block.
   * Returns a map of uppercase method name → nearest parent MethodDeclaration.
   */
  /**
   * The methods `fb` inherits from library blocks in its EXTENDS chain, the
   * nearest block's first; undefined when an archive does not list a library
   * base's methods.
   */
  private libraryBaseMethods(
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
  ): MethodDeclaration[] | undefined {
    const found: MethodDeclaration[] = [];
    type Step =
      | { kind: "decl"; decl: FunctionBlockDeclaration }
      | { kind: "symbol"; symbol: FunctionBlockSymbol };
    const visited = new Set<FunctionBlockDeclaration | FunctionBlockSymbol>();
    let current: Step = { kind: "decl", decl: fb };
    for (;;) {
      const token = current.kind === "decl" ? current.decl : current.symbol;
      if (visited.has(token)) break;
      visited.add(token);
      const base: FunctionBlockSymbol | undefined =
        current.kind === "symbol"
          ? this.symbolTables.lookupFunctionBlockBase(current.symbol)
          : current.decl.extends === undefined
            ? undefined
            : this.symbolTables.lookupFunctionBlock(current.decl.extends);
      if (base === undefined) break;
      const user = fbMap.get(base.name.toUpperCase());
      if (user !== undefined) {
        current = { kind: "decl", decl: user };
        continue;
      }
      if (base.libraryName === undefined) break;
      const methods = base.libraryMethods?.();
      if (methods === undefined) return undefined;
      found.push(...methods);
      current = { kind: "symbol", symbol: base };
    }
    return found;
  }

  private collectParentMethods(
    fb: FunctionBlockDeclaration,
    fbMap: ReadonlyMap<string, FunctionBlockDeclaration>,
  ): Map<string, MethodDeclaration> {
    const methods = new Map<string, MethodDeclaration>();
    let current = fb.extends;
    const visited = new Set<string>(); // prevent infinite loops on circular extends
    while (current) {
      const upper = current.toUpperCase();
      if (visited.has(upper)) break;
      visited.add(upper);
      const parent = fbMap.get(upper);
      if (!parent) break;
      for (const m of parent.methods) {
        const key = m.name.toUpperCase();
        // Only store the nearest parent's version (first encountered wins)
        if (!methods.has(key)) {
          methods.set(key, m);
        }
      }
      current = parent.extends;
    }
    return methods;
  }

  /**
   * Validate that an OVERRIDE method has the same signature as the parent method.
   */
  private validateOverrideSignature(
    method: MethodDeclaration,
    parentMethod: MethodDeclaration,
    fbName: string,
    parentFBName: string,
  ): void {
    const own = signatureParams(method);
    const base = signatureParams(parentMethod);
    const span = method.sourceSpan;
    const type = (m: MethodDeclaration): string =>
      m.returnType === undefined ? "" : this.signatureKey(m.returnType);
    if (
      own.length !== base.length ||
      own.some((p, i) => !this.sameParameter(p, base[i]!)) ||
      !sameCppType(type(method), type(parentMethod))
    ) {
      this.addError(
        `Method '${method.name}' in '${fbName}' has different signature than parent method in '${parentFBName}'. ` +
          `Expected: ${signatureText(parentMethod)}, got: ${signatureText(method)}.`,
        span.startLine,
        span.startCol,
        span.file,
      );
      return;
    }
    own.forEach((p, i) => {
      const { name } = base[i]!;
      this.checkReadOnlyInOut(
        p,
        base[i]!,
        `method '${method.name}' of FUNCTION_BLOCK '${fbName}'`,
        `the method of '${parentFBName}' it overrides`,
        span,
      );
      if (p.name.toUpperCase() === name.toUpperCase()) return;
      this.addError(
        `Parameter ${i + 1} '${p.name}' of method '${method.name}' in '${fbName}' is named '${name}' in the method of '${parentFBName}' it overrides`,
        span.startLine,
        span.startCol,
        span.file,
      );
    });
  }

  /**
   * A VAR_IN_OUT standing for a VAR_IN_OUT CONSTANT may store into what a
   * caller passes to be read only: a warning, an error under iec-3 and --strict.
   */
  private checkReadOnlyInOut(
    own: SignatureParam,
    declared: SignatureParam,
    method: string,
    other: string,
    span: SourceSpan,
  ): void {
    if (
      own.blockType !== "VAR_IN_OUT" ||
      own.readOnly === true ||
      declared.readOnly !== true
    ) {
      return;
    }
    const message = `Parameter '${own.name}' of ${method} is VAR_IN_OUT, but VAR_IN_OUT CONSTANT in ${other}: the method may store into a variable a caller passes to be read only; declare it VAR_IN_OUT CONSTANT`;
    if (this.iec3Rules || this.options.strict === true) {
      this.addError(message, span.startLine, span.startCol, span.file);
    } else {
      this.addWarning(message, span.startLine, span.startCol, span.file);
    }
  }

  /** Two METHOD parameters of one kind and one type. */
  private sameParameter(a: SignatureParam, b: SignatureParam): boolean {
    return a.blockType === b.blockType && this.sameCppParameter(a, b);
  }

  /** Two METHOD parameters of one C++ type: an output is a reference, as an in-out. */
  private sameCppParameter(a: SignatureParam, b: SignatureParam): boolean {
    return (
      (a.blockType === "VAR_INPUT") === (b.blockType === "VAR_INPUT") &&
      sameCppType(
        this.parameterKey(a.blockType, a.type),
        this.parameterKey(b.blockType, b.type),
      )
    );
  }

  /** The ABSTRACT blocks of the sources and the loaded libraries, by upper-case name. */
  private abstractBlockNames(ast: CompilationUnit): Set<string> {
    const names = new Set<string>();
    for (const symbol of this.symbolTables.globalScope.getSymbolsByKind(
      "functionBlock",
    )) {
      if (
        symbol.libraryName !== undefined &&
        symbol.declaration?.isAbstract === true
      ) {
        names.add(symbol.name.toUpperCase());
      }
    }
    for (const fb of ast.functionBlocks) {
      const upper = fb.name.toUpperCase();
      if (fb.isAbstract) names.add(upper);
      else names.delete(upper);
    }
    return names;
  }

  /**
   * Validate that abstract function blocks are not instantiated directly.
   */
  private validateAbstractInstantiation(ast: CompilationUnit): void {
    const abstractFBs = this.abstractBlockNames(ast);
    if (abstractFBs.size === 0) return;

    // Check variable declarations in programs
    for (const prog of ast.programs) {
      this.checkVarBlocksForAbstractInstantiation(prog.varBlocks, abstractFBs);
    }

    // Check variable declarations in function blocks
    for (const fb of ast.functionBlocks) {
      this.checkVarBlocksForAbstractInstantiation(fb.varBlocks, abstractFBs);
      for (const method of fb.methods) {
        this.checkVarBlocksForAbstractInstantiation(
          method.varBlocks,
          abstractFBs,
        );
      }
    }
    this.checkVarBlocksForAbstractInstantiation(
      ast.globalVarBlocks,
      abstractFBs,
    );

    for (const type of ast.types) {
      if (type.definition.kind === "StructDefinition") {
        this.checkAbstractInstantiation(type.definition.fields, abstractFBs);
      }
    }

    // Check variable declarations in functions
    for (const func of ast.functions) {
      this.checkVarBlocksForAbstractInstantiation(func.varBlocks, abstractFBs);
    }

    // Objects no declaration names: `__NEW(FA)` and results
    walkAST(ast, (node) => {
      let type: TypeReference | undefined;
      if (node.kind === "NewExpression") {
        type = (node as NewExpression).allocationType;
      } else if (
        node.kind === "FunctionDeclaration" ||
        node.kind === "MethodDeclaration"
      ) {
        type = (node as FunctionDeclaration | MethodDeclaration).returnType;
      } else if (node.kind === "PropertyDeclaration") {
        type = (node as PropertyDeclaration).type;
      }
      if (type !== undefined) {
        this.refuseAbstractInstance(type, abstractFBs, type.sourceSpan);
      }
    });
  }

  /**
   * Check var blocks for instantiation of abstract FBs.
   */
  private checkVarBlocksForAbstractInstantiation(
    varBlocks: VarBlock[],
    abstractFBs: Set<string>,
  ): void {
    for (const block of varBlocks) {
      // An in/out, a POINTER TO and a REFERENCE TO reach an instance of a derived block
      if (block.blockType === "VAR_IN_OUT") continue;
      this.checkAbstractInstantiation(block.declarations, abstractFBs);
    }
  }

  private checkAbstractInstantiation(
    declarations: readonly VarDeclaration[],
    abstractFBs: Set<string>,
  ): void {
    for (const decl of declarations) {
      this.refuseAbstractInstance(decl.type, abstractFBs, decl.sourceSpan);
    }
  }

  /** `type`, through aliases and ARRAY types, stores an instance of an ABSTRACT block. */
  private refuseAbstractInstance(
    type: TypeReference,
    abstractFBs: ReadonlySet<string>,
    at: SourceSpan,
  ): void {
    let current = type;
    for (let depth = 0; depth < 32; depth++) {
      const chain =
        current.elementTypeName !== undefined
          ? current.elementReferenceChain
          : current.referenceChain;
      if (
        (current.referenceKind ?? "none") !== "none" ||
        (chain?.length ?? 0) > 0
      ) {
        return;
      }
      const name = current.elementTypeName ?? current.name;
      if (abstractFBs.has(name.toUpperCase())) {
        this.addError(
          `Cannot instantiate ABSTRACT FUNCTION_BLOCK '${name}'.`,
          at.startLine,
          at.startCol,
          at.file,
        );
        return;
      }
      const definition =
        this.symbolTables.lookupType(name)?.declaration?.definition;
      if (definition?.kind === "TypeReference") current = definition;
      else if (definition?.kind === "ArrayDefinition") {
        current = definition.elementType;
      } else return;
    }
  }

  /** `VAR PUBLIC` where no FUNCTION_BLOCK declares the section. */
  private refuseVarAccessSpecifier(block: VarBlock): void {
    const access = block.access?.[0];
    if (access === undefined) return;
    this.addError(
      `${access} applies only to a VAR section of a FUNCTION_BLOCK, not to ${block.blockType} here`,
      block.sourceSpan.startLine,
      block.sourceSpan.startCol,
      block.sourceSpan.file,
    );
  }

  /**
   * A variable access specifier (PUBLIC, PRIVATE, PROTECTED, INTERNAL) is
   * allowed on a FUNCTION_BLOCK's own VAR section only, once (Ed. 3 6.6.5.10:
   * improper uses are errors).
   */
  private validateVarAccessSpecifiers(ast: CompilationUnit): void {
    const allowed = new Set<VarBlock>(
      ast.functionBlocks.flatMap((fb) =>
        fb.varBlocks.filter((b) => b.blockType === "VAR"),
      ),
    );
    walkAST(ast, (node) => {
      if (node.kind !== "VarBlock") return;
      const block = node as VarBlock;
      const access = block.access ?? [];
      const at = block.sourceSpan;
      if (!allowed.has(block)) {
        this.refuseVarAccessSpecifier(block);
      } else if (access.length > 1) {
        this.addError(
          `A VAR section takes one access specifier, not ${access.join(" and ")}`,
          at.startLine,
          at.startCol,
          at.file,
        );
      }
    });
  }

  /**
   * Validate that properties without setters are not written to.
   * Best-effort check for direct `x.Property := value;` assignments.
   */
  private validatePropertyAccess(ast: CompilationUnit): void {
    // Build property info map: "FBNAME.PROPNAME" → { hasSetter }
    const propertyInfo = new Map<string, PropertyAccessInfo>();
    const resolveAlias = (name: string): string => {
      let current = name.toUpperCase();
      for (let depth = 0; depth < 16; depth++) {
        const def =
          typeNamed(ast, current)?.definition ??
          this.symbolTables.lookupType(current)?.declaration?.definition;
        if (
          def?.kind !== "TypeReference" ||
          def.arrayDimensions !== undefined ||
          ((def.referenceKind ?? "none") !== "none" &&
            def.referenceKind !== "reference_to")
        ) {
          break;
        }
        current = def.name.toUpperCase();
      }
      return current;
    };
    const referencePropertyTarget = (
      type: TypeReference,
    ): string | undefined => {
      let t = type;
      for (let depth = 0; depth < 16; depth++) {
        if (
          t.referenceKind === "reference_to" ||
          t.referenceChain?.[0] === "reference_to"
        ) {
          return resolveAlias(t.name);
        }
        if (
          (t.referenceKind ?? "none") !== "none" ||
          t.arrayDimensions !== undefined
        ) {
          return undefined;
        }
        const def =
          typeNamed(ast, t.name.toUpperCase())?.definition ??
          this.symbolTables.lookupType(t.name)?.declaration?.definition;
        if (def?.kind !== "TypeReference") return undefined;
        t = def;
      }
      return undefined;
    };
    const fieldTypeOf = (owner: string, field: string): string | undefined => {
      const upper = resolveAlias(owner);
      const wanted = field.toUpperCase();
      const findIn = (
        blocks: ReadonlyArray<{
          declarations: ReadonlyArray<{ names: string[]; type: TypeReference }>;
        }>,
      ): string | undefined => {
        for (const block of blocks) {
          for (const decl of block.declarations) {
            if (decl.names.some((n) => n.toUpperCase() === wanted)) {
              return resolveAlias(decl.type.name);
            }
          }
        }
        return undefined;
      };
      const seen = new Set<string>();
      let current = upper;
      while (!seen.has(current)) {
        seen.add(current);
        const fb =
          blockNamed(ast, current) ??
          this.symbolTables.lookupFunctionBlock(current)?.declaration;
        if (fb !== undefined) {
          const found = findIn(fb.varBlocks);
          if (found !== undefined) return found;
          if (fb.extends !== undefined) {
            current = resolveAlias(fb.extends);
            continue;
          }
        }
        const struct =
          typeNamed(ast, current)?.definition ??
          this.symbolTables.lookupType(current)?.declaration?.definition;
        if (struct?.kind === "StructDefinition") {
          const found = findIn([{ declarations: struct.fields }]);
          if (found !== undefined) return found;
        }
        break;
      }
      return undefined;
    };
    for (const fb of ast.functionBlocks) {
      for (const prop of fb.properties) {
        const key = `${fb.name.toUpperCase()}.${prop.name.toUpperCase()}`;
        const referenceTarget = referencePropertyTarget(prop.type);
        propertyInfo.set(key, {
          hasSetter: prop.setter !== undefined,
          referenceProperty: referenceTarget !== undefined,
          ...(referenceTarget !== undefined ? { referenceTarget } : {}),
        });
      }
    }
    // Library blocks' properties, from archives that list them
    const fbProps = new Map<string, FunctionBlockDeclaration>();
    for (const sym of this.symbolTables.globalScope.getAllSymbols()) {
      if (sym.kind === "functionBlock" && sym.libraryName !== undefined) {
        fbProps.set(sym.name.toUpperCase(), sym.declaration);
      }
    }
    for (const fb of ast.functionBlocks) fbProps.set(fb.name.toUpperCase(), fb);
    // A property a base declares, written through an instance of a derived block
    for (const name of fbProps.keys()) {
      const seen = new Set<FunctionBlockSymbol>();
      let current = this.symbolTables.lookupFunctionBlock(name);
      while (current !== undefined && !seen.has(current)) {
        seen.add(current);
        for (const prop of current.declaration.properties) {
          const key = `${name}.${prop.name.toUpperCase()}`;
          const known = propertyInfo.get(key);
          if (known !== undefined) {
            // A derived block that declares only GET keeps its base's SET, not a PRIVATE one's
            known.hasSetter ||=
              prop.setter !== undefined && prop.visibility !== "PRIVATE";
          } else {
            const referenceTarget = referencePropertyTarget(prop.type);
            propertyInfo.set(key, {
              hasSetter: prop.setter !== undefined,
              referenceProperty: referenceTarget !== undefined,
              ...(referenceTarget !== undefined ? { referenceTarget } : {}),
            });
          }
        }
        current = this.symbolTables.lookupFunctionBlockBase(current);
      }
    }
    // Interface properties (own and inherited) as seen through a variable
    const ifaceDecls = new Map<string, InterfaceDeclaration>();
    for (const iface of ast.interfaces) {
      for (const name of [iface.name, ...(iface.aliases ?? [])]) {
        ifaceDecls.set(name.toUpperCase(), iface);
      }
    }
    for (const iface of ast.interfaces) {
      const props = this.collectInterfaceProperties(iface.name, ifaceDecls);
      const setBy = (name: string, key: string, seen: Set<string>): boolean =>
        !seen.has(name) &&
        seen.add(name) !== undefined &&
        (ifaceDecls
          .get(name)
          ?.properties.some(
            (p) => p.name.toUpperCase() === key && p.setter !== undefined,
          ) === true ||
          (ifaceDecls.get(name)?.extends ?? []).some((e) =>
            setBy(e.toUpperCase(), key, seen),
          ));
      for (const [key, prop] of props) {
        const referenceTarget = referencePropertyTarget(prop.type);
        propertyInfo.set(`${iface.name.toUpperCase()}.${key}`, {
          hasSetter:
            prop.setter !== undefined ||
            setBy(iface.name.toUpperCase(), key.toUpperCase(), new Set()),
          referenceProperty: referenceTarget !== undefined,
          ...(referenceTarget !== undefined ? { referenceTarget } : {}),
          interfaceName: iface.name,
        });
      }
    }
    if (propertyInfo.size === 0) return;

    // Build a map of variable name (uppercase) → FB type name (uppercase) for each scope
    const checkStatementsInScope = (
      stmts: Statement[],
      varTypeMap: Map<string, TypeReference>,
      selfOwner?: string,
      selfSuper?: string,
    ) => {
      this.walkStatementsForPropertyWrites(
        stmts,
        varTypeMap,
        propertyInfo,
        fieldTypeOf,
        resolveAlias,
        selfOwner,
        selfSuper,
      );
    };

    // Check programs
    for (const prog of ast.programs) {
      const varTypeMap = this.buildVarTypeMap(prog.varBlocks);
      checkStatementsInScope(prog.body, varTypeMap);
      for (const method of prog.methods) {
        const methodVarMap = new Map(varTypeMap);
        for (const [k, v] of this.buildVarTypeMap(method.varBlocks)) {
          methodVarMap.set(k, v);
        }
        checkStatementsInScope(method.body, methodVarMap);
      }
    }

    // Check function blocks (body and method bodies)
    for (const fb of ast.functionBlocks) {
      const varTypeMap = this.buildVarTypeMap(fb.varBlocks);
      const ownerName = fb.name.toUpperCase();
      const superName =
        fb.extends === undefined ? undefined : resolveAlias(fb.extends);
      checkStatementsInScope(fb.body, varTypeMap, ownerName, superName);
      for (const method of fb.methods) {
        const methodVarMap = new Map(varTypeMap);
        // The result, by the METHOD's name, before a PROPERTY of that name
        if (method.returnType !== undefined) {
          methodVarMap.set(method.name.toUpperCase(), method.returnType);
        }
        // Add method-local vars
        for (const [k, v] of this.buildVarTypeMap(method.varBlocks)) {
          methodVarMap.set(k, v);
        }
        checkStatementsInScope(method.body, methodVarMap, ownerName, superName);
      }
    }

    // Check functions
    for (const func of ast.functions) {
      const varTypeMap = this.buildVarTypeMap(func.varBlocks);
      checkStatementsInScope(func.body, varTypeMap);
    }
  }

  /**
   * Build a map of variable name (uppercase) → its declared type from var blocks.
   */
  private buildVarTypeMap(varBlocks: VarBlock[]): Map<string, TypeReference> {
    const map = new Map<string, TypeReference>();
    for (const block of varBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          map.set(name.toUpperCase(), decl.type);
        }
      }
    }
    return map;
  }

  /**
   * Walk statements looking for assignments to read-only properties.
   */
  private walkStatementsForPropertyWrites(
    stmts: Statement[],
    varTypeMap: Map<string, TypeReference>,
    propertyInfo: Map<string, PropertyAccessInfo>,
    fieldTypeOf: (owner: string, field: string) => string | undefined,
    resolveOwner: (name: string) => string,
    selfOwner?: string,
    selfSuper?: string,
  ): void {
    for (const stmt of stmts) {
      if (stmt.kind === "AssignmentStatement") {
        const target = stmt.target;
        // Check for x.Property := value and x.Property.3 := b; `x.P^ := v`
        // writes where the property's pointer points, not the property
        if (
          target.kind === "VariableExpression" &&
          !(
            target.isDereference &&
            (target.accessChain === undefined ||
              target.accessChain[target.accessChain.length - 1]?.kind ===
                "dereference")
          )
        ) {
          const root = target.name.toUpperCase();
          let typeName: string | undefined;
          let fields: readonly string[] = target.fieldAccess;
          if (
            (root === "THIS" || root === "SUPER") &&
            selfOwner !== undefined
          ) {
            typeName = root === "THIS" ? selfOwner : (selfSuper ?? selfOwner);
          } else {
            const varType = varTypeMap.get(root);
            if (varType !== undefined) {
              typeName = resolveOwner(varType.name);
            } else if (
              selfOwner !== undefined &&
              propertyInfo.has(`${selfOwner}.${root}`)
            ) {
              typeName = selfOwner;
              fields = [target.name, ...target.fieldAccess];
            }
          }
          if (typeName !== undefined) {
            for (let i = 0; i < fields.length; i++) {
              const fieldName = fields[i]!;
              if (/^\d+$/.test(fieldName)) break;
              const info = propertyInfo.get(
                `${typeName}.${fieldName.toUpperCase()}`,
              );
              if (info !== undefined) {
                if (info.referenceProperty === true) {
                  if (
                    !info.hasSetter &&
                    !hasFeature(
                      this.features,
                      FEATURES.reference_property_writes,
                    )
                  ) {
                    this.addError(
                      info.interfaceName !== undefined
                        ? `Property '${fieldName}' of INTERFACE '${info.interfaceName}' has no SET accessor; it cannot be written through the interface.`
                        : `Property '${fieldName}' of '${typeName}' is read-only (no SET accessor).`,
                      stmt.sourceSpan.startLine,
                      stmt.sourceSpan.startCol,
                      stmt.sourceSpan.file,
                    );
                    this.hint(FEATURES.reference_property_writes);
                    break;
                  }
                  if (info.referenceTarget === undefined) break;
                  typeName = info.referenceTarget.toUpperCase();
                  continue;
                }
                const isLast = i === fields.length - 1;
                const nextIsBit =
                  i === fields.length - 2 && /^\d+$/.test(fields[i + 1]!);
                if ((isLast || nextIsBit) && !info.hasSetter) {
                  this.addError(
                    info.interfaceName !== undefined
                      ? `Property '${fieldName}' of INTERFACE '${info.interfaceName}' has no SET accessor; it cannot be written through the interface.`
                      : `Property '${fieldName}' of '${typeName}' is read-only (no SET accessor).`,
                    stmt.sourceSpan.startLine,
                    stmt.sourceSpan.startCol,
                    stmt.sourceSpan.file,
                  );
                }
                break;
              }
              const next = fieldTypeOf(typeName, fieldName);
              if (next === undefined) break;
              typeName = next;
            }
          }
        }
      }
      // Recurse into control flow
      this.recurseStatementsForPropertyWrites(
        stmt,
        varTypeMap,
        propertyInfo,
        fieldTypeOf,
        resolveOwner,
        selfOwner,
        selfSuper,
      );
    }
  }

  /**
   * Recurse into control flow statements for property write checks.
   */
  private recurseStatementsForPropertyWrites(
    stmt: Statement,
    varTypeMap: Map<string, TypeReference>,
    propertyInfo: Map<string, PropertyAccessInfo>,
    fieldTypeOf: (owner: string, field: string) => string | undefined,
    resolveOwner: (name: string) => string,
    selfOwner?: string,
    selfSuper?: string,
  ): void {
    if (stmt.kind === "IfStatement") {
      const s = stmt as unknown as {
        thenStatements: Statement[];
        elsifClauses: Array<{ statements: Statement[] }>;
        elseStatements: Statement[];
      };
      this.walkStatementsForPropertyWrites(
        s.thenStatements,
        varTypeMap,
        propertyInfo,
        fieldTypeOf,
        resolveOwner,
        selfOwner,
        selfSuper,
      );
      for (const clause of s.elsifClauses) {
        this.walkStatementsForPropertyWrites(
          clause.statements,
          varTypeMap,
          propertyInfo,
          fieldTypeOf,
          resolveOwner,
          selfOwner,
          selfSuper,
        );
      }
      this.walkStatementsForPropertyWrites(
        s.elseStatements,
        varTypeMap,
        propertyInfo,
        fieldTypeOf,
        resolveOwner,
        selfOwner,
        selfSuper,
      );
    } else if (stmt.kind === "ForStatement") {
      const s = stmt as unknown as { body: Statement[] };
      this.walkStatementsForPropertyWrites(
        s.body,
        varTypeMap,
        propertyInfo,
        fieldTypeOf,
        resolveOwner,
        selfOwner,
        selfSuper,
      );
    } else if (stmt.kind === "WhileStatement") {
      const s = stmt as unknown as { body: Statement[] };
      this.walkStatementsForPropertyWrites(
        s.body,
        varTypeMap,
        propertyInfo,
        fieldTypeOf,
        resolveOwner,
        selfOwner,
        selfSuper,
      );
    } else if (stmt.kind === "RepeatStatement") {
      const s = stmt as unknown as { body: Statement[] };
      this.walkStatementsForPropertyWrites(
        s.body,
        varTypeMap,
        propertyInfo,
        fieldTypeOf,
        resolveOwner,
        selfOwner,
        selfSuper,
      );
    } else if (stmt.kind === "CaseStatement") {
      const s = stmt as unknown as {
        cases: Array<{ statements: Statement[] }>;
        elseStatements: Statement[];
      };
      for (const c of s.cases) {
        this.walkStatementsForPropertyWrites(
          c.statements,
          varTypeMap,
          propertyInfo,
          fieldTypeOf,
          resolveOwner,
          selfOwner,
          selfSuper,
        );
      }
      this.walkStatementsForPropertyWrites(
        s.elseStatements,
        varTypeMap,
        propertyInfo,
        fieldTypeOf,
        resolveOwner,
        selfOwner,
        selfSuper,
      );
    }
  }

  // =============================================================================
  // Bit Access & ADR Expression Validation
  // =============================================================================

  // IEC_TYPE_BITS removed — use getTypeBits() from type-utils.ts

  /**
   * Validate expressions across all programs, functions, and FBs.
   * Checks std function argument counts, bit access bounds, and ADR l-value targets.
   */
  private validateExpressions(ast: CompilationUnit): void {
    for (const prog of ast.programs) {
      this.callOwner = { programName: prog.name };
      const varTypeMap = this.buildVarTypeMap(prog.varBlocks);
      this.walkStatementsForExpressionValidation(prog.body, varTypeMap, ast);
      for (const method of prog.methods) {
        const methodVarTypeMap = new Map(varTypeMap);
        for (const [k, v] of this.buildVarTypeMap(method.varBlocks)) {
          methodVarTypeMap.set(k, v);
        }
        this.walkStatementsForExpressionValidation(
          method.body,
          methodVarTypeMap,
          ast,
        );
      }
    }
    this.callOwner = {};
    for (const func of ast.functions) {
      const varTypeMap = this.buildVarTypeMap(func.varBlocks);
      this.walkStatementsForExpressionValidation(func.body, varTypeMap, ast);
    }
    for (const fb of ast.functionBlocks) {
      this.callOwner = { fbName: fb.name };
      const varTypeMap = this.buildVarTypeMap(fb.varBlocks);
      this.walkStatementsForExpressionValidation(fb.body, varTypeMap, ast);
      for (const method of fb.methods) {
        const methodVarTypeMap = this.buildVarTypeMap(method.varBlocks);
        // Merge FB vars into method scope (method can access FB members)
        for (const [k, v] of varTypeMap) {
          if (!methodVarTypeMap.has(k)) methodVarTypeMap.set(k, v);
        }
        this.walkStatementsForExpressionValidation(
          method.body,
          methodVarTypeMap,
          ast,
        );
      }
      for (const prop of fb.properties) {
        for (const body of [prop.getter, prop.setter]) {
          if (body) {
            this.walkStatementsForExpressionValidation(body, varTypeMap, ast);
          }
        }
      }
    }
    this.callOwner = {};
    this.validateInitialValueCallCounts(ast);
  }

  /**
   * Argument counts of the standard function calls in initial values (STRUCT
   * field defaults included), which the statement walk does not reach
   * (`hi : DINT := UPPER_BOUND();` failed in codegen), and the inputs a
   * FUNCTION call leaves out. The other call checks stay with the bodies.
   */
  private validateInitialValueCallCounts(ast: CompilationUnit): void {
    // A TYPE's own default is checked at the declarations that take it, else here
    const visitValue = (
      value: Expression | undefined,
      varTypeMap: ReadonlyMap<string, TypeReference>,
    ): void => {
      if (value === undefined) return;
      walkAST(value, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        const call = node as FunctionCallExpression;
        if (call.functionName.includes(".")) return;
        this.checkStdFunctionArgs(call, varTypeMap, "inputs");
      });
    };
    const visit = (
      blocks: VarBlock[],
      varTypeMap: ReadonlyMap<string, TypeReference>,
    ): void => {
      for (const block of blocks) {
        for (const decl of block.declarations) {
          visitValue(decl.initialValue, varTypeMap);
        }
      }
    };
    const merged = (
      outer: ReadonlyMap<string, TypeReference>,
      blocks: VarBlock[],
    ): Map<string, TypeReference> => {
      const map = new Map(outer);
      for (const [k, v] of this.buildVarTypeMap(blocks)) map.set(k, v);
      return map;
    };
    this.callOwner = {};
    visit(ast.globalVarBlocks, new Map());
    for (const config of ast.configurations) visit(config.varBlocks, new Map());
    for (const func of ast.functions) {
      visit(func.varBlocks, this.buildVarTypeMap(func.varBlocks));
    }
    for (const prog of ast.programs) {
      this.callOwner = { programName: prog.name };
      const varTypeMap = this.buildVarTypeMap(prog.varBlocks);
      visit(prog.varBlocks, varTypeMap);
      for (const method of prog.methods) {
        visit(method.varBlocks, merged(varTypeMap, method.varBlocks));
      }
    }
    for (const fb of ast.functionBlocks) {
      this.callOwner = { fbName: fb.name };
      const varTypeMap = this.buildVarTypeMap(fb.varBlocks);
      visit(fb.varBlocks, varTypeMap);
      for (const method of fb.methods) {
        visit(method.varBlocks, merged(varTypeMap, method.varBlocks));
      }
    }
    this.callOwner = {};
    for (const type of this.untakenTypeDefaults(ast)) {
      visitValue(type.defaultValue, new Map());
    }
    for (const type of ast.types) {
      if (type.definition.kind !== "StructDefinition") continue;
      for (const field of type.definition.fields) {
        visitValue(field.initialValue, new Map());
      }
    }
  }

  /**
   * True when `upper` names an FB or PROGRAM instance of the body being
   * walked: a local, a member of its block or of one of the block's bases,
   * or a global.
   */
  private isVisibleVariable(
    upper: string,
    varTypeMap: ReadonlyMap<string, TypeReference>,
  ): boolean {
    const isBlock = (type: TypeReference | undefined): boolean => {
      if (type === undefined) return false;
      const info = this.instanceTypeInfo(type);
      if (info.pointerLike) return false;
      const kind = this.symbolTables.globalScope.lookupTypeLike(
        info.base,
      )?.kind;
      return kind === "functionBlock" || kind === "program";
    };
    if (varTypeMap.has(upper)) return isBlock(varTypeMap.get(upper));
    const seen = new Set<FunctionBlockSymbol>();
    let fb =
      this.callOwner.fbName === undefined
        ? undefined
        : this.symbolTables.lookupFunctionBlock(this.callOwner.fbName);
    while (fb !== undefined && !seen.has(fb)) {
      seen.add(fb);
      if (fb.libraryName !== undefined) {
        const member = [...fb.inputs, ...fb.outputs, ...fb.inouts].find(
          (m) => m.name.toUpperCase() === upper,
        );
        if (member !== undefined) {
          const type = member.declaration?.type;
          return type?.arrayDimensions === undefined && isBlock(type);
        }
        fb = this.symbolTables.lookupFunctionBlockBase(fb);
        continue;
      }
      for (const b of fb.declaration.varBlocks) {
        for (const d of b.declarations) {
          if (d.names.some((n) => n.toUpperCase() === upper)) {
            return d.type.arrayDimensions === undefined && isBlock(d.type);
          }
        }
      }
      fb = this.symbolTables.lookupFunctionBlockBase(fb);
    }
    // A global instance hides the standard function of its name too
    const global = this.symbolTables.globalScope.lookup(upper);
    if (global?.kind !== "variable") return false;
    const type = (global.declaration as VarDeclaration | undefined)?.type;
    return type?.arrayDimensions === undefined && isBlock(type);
  }

  /** The PROGRAM or FUNCTION_BLOCK whose bodies validateExpressions walks. */
  private callOwner: UndeclaredVarContext = {};

  /**
   * True when the PROGRAM or FUNCTION_BLOCK of `ctx` declares, or inherits,
   * a method `upper`: a bare call of it calls the method.
   */
  private hasOwnMethod(upper: string, ctx: UndeclaredVarContext): boolean {
    const has = (methods: readonly { name: string }[] | undefined): boolean =>
      declarationNamed(methods, upper) !== undefined;
    if (ctx.programName !== undefined) {
      const prog = this.symbolTables.lookupProgram(ctx.programName);
      return prog !== undefined && has(prog.declaration.methods);
    }
    const seen = new Set<FunctionBlockSymbol>();
    let fb =
      ctx.fbName === undefined
        ? undefined
        : this.symbolTables.lookupFunctionBlock(ctx.fbName);
    if (fb?.declaration.functionsPastPrivate?.has(upper) === true) return false;
    while (fb !== undefined && !seen.has(fb)) {
      seen.add(fb);
      if (has(fb.declaration.methods) || has(fb.libraryMethods?.())) {
        return true;
      }
      fb = this.symbolTables.lookupFunctionBlockBase(fb);
    }
    return false;
  }

  /**
   * Walk statements checking expressions for bit access bounds and ADR l-value issues.
   */
  private walkStatementsForExpressionValidation(
    stmts: Statement[],
    varTypeMap: Map<string, TypeReference>,
    ast: CompilationUnit,
  ): void {
    for (const stmt of stmts) {
      for (const value of testStatementValues(stmt)) {
        this.validateExpression(value, varTypeMap, ast);
      }
      // Check expressions in assignments
      if (stmt.kind === "AssignmentStatement") {
        this.validateExpression(stmt.target, varTypeMap, ast);
        this.validateExpression(stmt.value, varTypeMap, ast);
      } else if (stmt.kind === "IfStatement" && stmt.conditionalReturn) {
        this.requireFeature(
          FEATURES.conditional_return,
          "RETURN (condition)",
          stmt.conditionalReturn,
        );
      } else if (stmt.kind === "RefAssignStatement") {
        this.requireFeature(FEATURES.ref_assign, "REF=", stmt.sourceSpan);
        this.validateExpression(stmt.target, varTypeMap, ast);
        this.validateExpression(stmt.source, varTypeMap, ast);
      } else if (stmt.kind === "FunctionCallStatement") {
        this.validateExpression(stmt.call, varTypeMap, ast);
      }
      // Recurse into control flow
      this.recurseStatementsForExpressionValidation(stmt, varTypeMap, ast);
    }
  }

  /**
   * Recurse into control flow statements for expression validation.
   */
  private recurseStatementsForExpressionValidation(
    stmt: Statement,
    varTypeMap: Map<string, TypeReference>,
    ast: CompilationUnit,
  ): void {
    if (stmt.kind === "IfStatement") {
      this.validateExpression(stmt.condition, varTypeMap, ast);
      this.walkStatementsForExpressionValidation(
        stmt.thenStatements,
        varTypeMap,
        ast,
      );
      for (const clause of stmt.elsifClauses) {
        this.validateExpression(clause.condition, varTypeMap, ast);
        this.walkStatementsForExpressionValidation(
          clause.statements,
          varTypeMap,
          ast,
        );
      }
      this.walkStatementsForExpressionValidation(
        stmt.elseStatements,
        varTypeMap,
        ast,
      );
    } else if (stmt.kind === "ForStatement") {
      this.validateExpression(stmt.start, varTypeMap, ast);
      this.validateExpression(stmt.end, varTypeMap, ast);
      if (stmt.step) this.validateExpression(stmt.step, varTypeMap, ast);
      this.walkStatementsForExpressionValidation(stmt.body, varTypeMap, ast);
    } else if (stmt.kind === "WhileStatement") {
      this.validateExpression(stmt.condition, varTypeMap, ast);
      this.walkStatementsForExpressionValidation(stmt.body, varTypeMap, ast);
    } else if (stmt.kind === "RepeatStatement") {
      this.walkStatementsForExpressionValidation(stmt.body, varTypeMap, ast);
      this.validateExpression(stmt.condition, varTypeMap, ast);
    } else if (stmt.kind === "CaseStatement") {
      this.validateExpression(stmt.selector, varTypeMap, ast);
      for (const c of stmt.cases) {
        this.walkStatementsForExpressionValidation(
          c.statements,
          varTypeMap,
          ast,
        );
      }
      this.walkStatementsForExpressionValidation(
        stmt.elseStatements,
        varTypeMap,
        ast,
      );
    }
  }

  /**
   * Validate a single expression recursively for std function args, bit access, and ADR issues.
   */
  private validateExpression(
    root: Expression,
    varTypeMap: Map<string, TypeReference>,
    ast: CompilationUnit,
  ): void {
    const stack: Expression[] = [root];
    while (stack.length > 0) {
      const expr = stack.pop()!;
      // Check bit access bounds on variable expressions
      if (expr.kind === "VariableExpression") {
        this.checkBitAccess(expr, varTypeMap, ast, expr.subscripts.length > 0);
        this.requireAdrFeatureInIndices(expr, varTypeMap);
      }
      if (
        (expr.kind === "VariableExpression" ||
          expr.kind === "FunctionCallExpression") &&
        expr.selfCaret === true
      ) {
        this.requireFeature(
          FEATURES.self_caret,
          "THIS^.member",
          expr.sourceSpan,
        );
      }
      // Validate standard function argument counts and ADR l-value requirement
      if (
        expr.kind === "FunctionCallExpression" &&
        !expr.functionName.includes(".")
      ) {
        this.checkStdFunctionArgs(expr, varTypeMap);
      }
      // Recurse into sub-expressions
      if (expr.kind === "BinaryExpression") {
        stack.push(expr.right, expr.left);
      } else if (expr.kind === "UnaryExpression") {
        stack.push(expr.operand);
      } else if (expr.kind === "FunctionCallExpression") {
        for (let i = expr.arguments.length - 1; i >= 0; i--) {
          stack.push(expr.arguments[i]!.value);
        }
      } else if (expr.kind === "MethodCallExpression") {
        for (let i = expr.arguments.length - 1; i >= 0; i--) {
          stack.push(expr.arguments[i]!.value);
        }
        stack.push(expr.object);
      } else if (expr.kind === "ParenthesizedExpression") {
        stack.push(expr.expression);
      } else if (expr.kind === "CallResultAccessExpression") {
        const indices = callResultIndices(expr);
        for (let i = indices.length - 1; i >= 0; i--) stack.push(indices[i]!);
        stack.push(expr.call);
      } else if (expr.kind === "ArrayLiteralExpression") {
        stack.push(...[...new Set(expr.elements)].reverse());
      }
    }
  }

  /**
   * `ADR` inside an array index (`a[ADR(x)]`) needs the feature pointer_to,
   * as elsewhere; the expression walk does not enter indices.
   */
  private requireAdrFeatureInIndices(
    expr: VariableExpression,
    varTypeMap: ReadonlyMap<string, TypeReference>,
  ): void {
    if (hasFeature(this.features, FEATURES.pointer_to)) return;
    for (const index of accessIndices(expr)) {
      walkAST(index, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        const call = node as FunctionCallExpression;
        if (call.functionName.toUpperCase() !== "ADR" || call.instance) return;
        if (this.hasOwnMethod("ADR", this.callOwner)) return;
        if (this.isVisibleVariable("ADR", varTypeMap)) return;
        if (this.symbolTables.lookupProgram("ADR") !== undefined) return;
        if (
          this.symbolTables.lookupFunction("ADR") !== undefined &&
          !this.symbolTables.globalScope.definedByLibrary("ADR")
        ) {
          return;
        }
        this.requireFeature(FEATURES.pointer_to, "ADR", call.sourceSpan);
      });
    }
  }

  /**
   * Check if an expression is a valid l-value (can have its address taken).
   */
  private isLValue(expr: Expression): boolean {
    return (
      expr.kind === "VariableExpression" ||
      // `FP()^`, `F().p^.x`, or a REFERENCE TO result dereferenced implicitly
      (expr.kind === "CallResultAccessExpression" &&
        (expr.implicitReference === true ||
          expr.settledTarget === true ||
          expr.accessChain.some((step) => step.kind === "dereference"))) ||
      (expr.kind === "ParenthesizedExpression" &&
        this.isLValue(expr.expression))
    );
  }

  /**
   * Validate standard function argument counts and special constraints (e.g., ADR l-value).
   * Covers all registered std functions and *_TO_* conversion functions.
   *
   * EN and ENO are implicit IEC 61131-3 pins — they gate execution and signal
   * success around the call site, but they are not part of any function's
   * declared signature. Strip them before counting against the registry.
   */
  private checkStdFunctionArgs(
    expr: FunctionCallExpression,
    varTypeMap: ReadonlyMap<string, TypeReference>,
    /** "counts": the argument counts only; "inputs": a FUNCTION's missing inputs too. */
    only?: "counts" | "inputs",
  ): void {
    const nameUpper = expr.functionName.toUpperCase();
    // A method of the enclosing block is called, not a function of its name.
    if (this.hasOwnMethod(nameUpper, this.callOwner)) return;
    // So is an FB instance in scope, inherited members included.
    if (expr.instance || this.isVisibleVariable(nameUpper, varTypeMap)) {
      return;
    }
    const userArgs = stripEnEno(expr.arguments);
    const argCount = userArgs.length;
    // The type checks refused these arguments already; the count says nothing new.
    const unbound = this.typeChecker.isUnboundStdCall(expr);

    // Look up in std function registry; a user or library function named
    // like a typed truncation (TRUNC_INT) keeps its own signature.
    // A PROGRAM of the name is invoked, not a standard function.
    if (this.symbolTables.lookupProgram(nameUpper) !== undefined) return;
    // A user FUNCTION named like a standard function or operator is called.
    const userFunctionSym = this.symbolTables.lookupFunction(nameUpper);
    const userFunction =
      userFunctionSym !== undefined &&
      !this.symbolTables.globalScope.definedByLibrary(nameUpper);
    const standard = userFunction
      ? undefined
      : (this.stdRegistry.lookup(nameUpper) ??
        (userFunctionSym !== undefined
          ? undefined
          : this.stdRegistry.resolveTypedTrunc(nameUpper)));
    const overload =
      standard && libraryOverloadFor(expr, this.symbolTables, this.stdRegistry);
    // A library FUNCTION of the name that only these arguments fit is called.
    if (overload !== undefined && overload.ofDialect !== true) return;
    // A dialect's own is called with any arguments: they are counted below
    const desc = overload === undefined ? standard : undefined;
    if (unbound) {
      // Reported by the type checks
    } else if (desc) {
      if (desc.isVariadic) {
        const minArgs = desc.minArgs ?? desc.params.length;
        if (argCount < minArgs) {
          this.addError(
            `'${nameUpper}' requires at least ${minArgs} argument(s), got ${argCount}`,
            expr.sourceSpan.startLine,
            expr.sourceSpan.startCol,
            expr.sourceSpan.file,
          );
        }
      } else {
        const expected = desc.params.length;
        if (argCount !== expected) {
          this.addError(
            `'${nameUpper}' requires ${expected} argument(s), got ${argCount}`,
            expr.sourceSpan.startLine,
            expr.sourceSpan.startCol,
            expr.sourceSpan.file,
          );
        }
      }
    } else if (!userFunction && this.stdRegistry.resolveConversion(nameUpper)) {
      // *_TO_* conversion functions always take exactly 1 argument
      if (argCount !== 1) {
        this.addError(
          `'${nameUpper}' requires 1 argument, got ${argCount}`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
      }
    } else {
      // Library or user-defined function (not a built-in registry function).
      // Every input WITHOUT an initial value is mandatory; inputs WITH one are
      // optional (the compiler supplies the default). A call that leaves a
      // mandatory input unsupplied — e.g. a graphical block with an
      // unconnected required pin, or hand-written ST missing an argument — is
      // a compile error here, instead of a confusing failure further down
      // (the C++ compiler for library functions, or silent zero-fill for
      // user functions). Function-block invocations resolve to a variable,
      // not a function, so their optional inputs never reach this path.
      // Each misnamed argument (reported by the type checks) may be one missing input.
      if (userFunctionSym !== undefined && only === "counts") {
        this.refuseExtraArguments(expr, userFunctionSym, userArgs);
      } else if (userFunctionSym !== undefined) {
        this.checkRequiredFunctionInputs(
          expr,
          userFunctionSym,
          userArgs,
          Math.max(
            this.typeChecker.misnamedArgumentCount(expr),
            this.unknownArgumentCount(userFunctionSym, userArgs),
          ),
        );
      }
    }
    if (only !== undefined) return;

    if (nameUpper === "ADR" && !userFunction) {
      this.requireFeature(FEATURES.pointer_to, "ADR", expr.sourceSpan);
    }

    // Additional ADR / REF_LINK constraint: argument must be an l-value
    // (you can only take the address of / a reference to a variable).
    if (
      (nameUpper === "ADR" || nameUpper === "REF_LINK") &&
      !userFunction &&
      argCount > 0
    ) {
      const arg = userArgs[0]!.value;
      if (!this.isLValue(arg)) {
        this.addError(
          `${nameUpper}() requires a variable reference, not an expression`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
      }
    }

    // EN/ENO type sanity. The codegen wrapper expects EN to evaluate to a
    // boolean and ENO to bind to a boolean l-value; bail early with a clear
    // message rather than letting the C++ compiler explode downstream.
    for (const arg of expr.arguments) {
      if (
        isEnArgument(arg) ||
        (arg.declaredEnEno === "EN" && arg.name !== undefined)
      ) {
        const t = arg.value.resolvedType;
        if (t) {
          const isBool =
            t.typeKind === "elementary" &&
            (t as ElementaryType).name.toUpperCase() === "BOOL";
          if (!isBool) {
            this.addError(
              `'EN' input must be a BOOL expression, got ${describeType(t)}`,
              arg.value.sourceSpan.startLine,
              arg.value.sourceSpan.startCol,
              arg.value.sourceSpan.file,
            );
          }
        }
      } else if (isEnoArgument(arg)) {
        if (!this.isLValue(arg.value)) {
          this.addError(
            "'ENO' output must be bound to a variable",
            arg.value.sourceSpan.startLine,
            arg.value.sourceSpan.startCol,
            arg.value.sourceSpan.file,
          );
        }
      }
    }
  }

  /**
   * Ordered input parameters of a function, each flagged optional when it
   * declares an initial value. Handles both symbol shapes:
   *   - Library functions carry resolved `parameters` (a VariableSymbol per
   *     param; its `initialValue` string marks an optional input).
   *   - User-defined functions carry their VAR_INPUT declarations on
   *     `declaration.varBlocks` (an AST `initialValue` marks an optional one).
   */
  private functionInputParams(
    sym: FunctionSymbol,
  ): Array<{ name: string; optional: boolean }> {
    if (sym.parameters.length > 0) {
      return sym.parameters
        .filter((p) => p.isInput)
        .map((p) => ({
          name: p.name.toUpperCase(),
          optional: p.initialValue !== undefined,
        }));
    }
    const params: Array<{ name: string; optional: boolean }> = [];
    for (const block of sym.declaration.varBlocks) {
      if (block.blockType !== "VAR_INPUT") continue;
      for (const decl of block.declarations) {
        const optional = decl.initialValue !== undefined;
        for (const n of decl.names)
          params.push({ name: n.toUpperCase(), optional });
      }
    }
    return params;
  }

  /** Upper-case names of a FUNCTION's inputs, in/outs and outputs; undefined where its archive records none. */
  private functionParameterNames(sym: FunctionSymbol): string[] | undefined {
    if (sym.parameters.length > 0) {
      return sym.parameters.map((p) => p.name.toUpperCase());
    }
    if (sym.libraryName !== undefined) return undefined;
    return sym.declaration.varBlocks
      .filter((b) => PARAMETER_BLOCKS.has(b.blockType))
      .flatMap((b) => b.declarations)
      .flatMap((d) => d.names.map((n) => n.toUpperCase()));
  }

  /** How many of `args` name no parameter of `sym`; a test file's are counted before the type checks report them. */
  private unknownArgumentCount(
    sym: FunctionSymbol,
    args: readonly Argument[],
  ): number {
    const names = this.functionParameterNames(sym);
    if (names === undefined) return 0;
    return args.filter(
      (a) => a.name !== undefined && !names.includes(a.name.toUpperCase()),
    ).length;
  }

  /** Upper-case names of a user FUNCTION's inputs that carry an implicit-parameter attribute. */
  private implicitParameterNames(sym: FunctionSymbol): Set<string> {
    const names = new Set<string>();
    for (const block of sym.declaration?.varBlocks ?? []) {
      for (const decl of block.declarations) {
        if (decl.implicitParameter === undefined) continue;
        for (const n of decl.names) names.add(n.toUpperCase());
      }
    }
    return names;
  }

  /** A positional argument more than `sym` has parameters. True when reported. */
  private refuseExtraArguments(
    expr: FunctionCallExpression,
    sym: FunctionSymbol,
    userArgs: Argument[],
  ): boolean {
    const free = this.functionParameterNames(sym);
    if (free === undefined) return false;
    const claimed = claimedArgumentSlots(userArgs, expr.omittedArguments);
    const extra = userArgs.filter((a) => a.name === undefined && !a.isOutput)[
      free.filter((name) => !claimed.has(name)).length
    ];
    if (extra === undefined) return false;
    const at = extra.sourceSpan ?? extra.value.sourceSpan;
    this.addError(
      `Too many arguments: '${expr.functionName.toUpperCase()}' has ${free.length} parameter${free.length === 1 ? "" : "s"}`,
      at.startLine,
      at.startCol,
      at.file,
    );
    return true;
  }

  /**
   * The inputs without an initial value that a call leaves out: an error in a
   * list with positional arguments and with
   * required_function_inputs, else a formal list may be incomplete (Ed. 3,
   * 6.6.1.4). The slots are resolved as codegen reorders the arguments.
   */
  private checkRequiredFunctionInputs(
    expr: FunctionCallExpression,
    sym: FunctionSymbol,
    userArgs: Argument[],
    /** Misnamed arguments: no more inputs than these missing is reported. */
    misnamed = 0,
  ): void {
    const inputParams = this.functionInputParams(sym);
    if (this.refuseExtraArguments(expr, sym, userArgs)) return;
    const required = inputParams.filter((p) => !p.optional);
    if (required.length === 0) return;

    // Slots claimed by name (omitted placeholders included); remaining
    // positional args fill the rest in order.
    const satisfied = new Set<string>();
    const positional: Argument[] = [];
    for (const arg of userArgs) {
      // `a => x` of an input is refused as such
      if (arg.name !== undefined) satisfied.add(arg.name.toUpperCase());
      else positional.push(arg);
    }
    const claimed = claimedArgumentSlots(userArgs, expr.omittedArguments);
    let pi = 0;
    for (const p of inputParams) {
      if (satisfied.has(p.name) || claimed.has(p.name)) continue;
      if (pi >= positional.length) break;
      satisfied.add(p.name);
      pi++;
    }

    const missing = required
      .filter((p) => !satisfied.has(p.name))
      .map((p) => p.name);
    const implicit = this.implicitParameterNames(sym);
    if (
      userArgs.length > 0 &&
      positional.length === 0 &&
      !hasFeature(this.features, FEATURES.required_function_inputs) &&
      !missing.some((n) => implicit.has(n))
    ) {
      return;
    }
    if (missing.length > misnamed) {
      this.addError(
        `'${expr.functionName.toUpperCase()}' is missing required input${
          missing.length > 1 ? "s" : ""
        }: ${missing.join(", ")}${implicitParameterHint(
          missing.filter((n) => implicit.has(n)),
        )}`,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
    }
  }

  /**
   * The type whose bit the first numeric field of `steps` selects, through
   * its indexes; undefined where a step is not known here.
   */
  private indexedBitBase(
    declared: TypeReference,
    steps: readonly AccessStep[],
    ast: CompilationUnit,
  ): string | undefined {
    let name = declared.name;
    let pointer = isPointerLevel(declared.referenceKind);
    for (const step of steps) {
      if (step.kind === "field" && /^\d+$/.test(step.name)) return name;
      if (step.kind === "dereference" || (pointer && step.kind !== "field")) {
        // `p^`, `p[i]`: the target
        if (!pointer) return undefined;
        pointer = false;
      } else if (step.kind === "field") {
        const field = resolveFieldDeclaration(name, step.name, ast)?.type;
        if (field === undefined || pointer) return undefined;
        name = field.name;
        pointer = isPointerLevel(field.referenceKind);
      } else {
        const text = this.stringBaseName(name);
        if (text !== undefined) {
          if (!hasFeature(this.features, FEATURES.string_byte_index)) {
            return undefined;
          }
          name = text === "STRING" ? "BYTE" : "WORD";
        } else {
          const element = resolveArrayElementType(name, ast);
          if (element === undefined) return undefined;
          name = element;
        }
      }
    }
    return undefined;
  }

  /** STRING or WSTRING where `name` is one, through aliases. */
  private stringBaseName(name: string): "STRING" | "WSTRING" | undefined {
    let upper = name.toUpperCase();
    for (let depth = 0; depth < 32; depth++) {
      if (upper === "STRING" || upper === "WSTRING") return upper;
      const def = this.symbolTables.lookupType(upper)?.declaration?.definition;
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        isPointerLevel(def.referenceKind)
      ) {
        return undefined;
      }
      upper = def.name.toUpperCase();
    }
    return undefined;
  }

  /**
   * Check bit access bounds on a variable expression.
   * Detects patterns like `var.31` where 31 exceeds the bit width of var's type.
   */
  private checkBitAccess(
    expr: {
      name: string;
      fieldAccess: string[];
      accessChain?: AccessStep[];
      sourceSpan: { startLine: number; startCol: number; file?: string };
    },
    varTypeMap: Map<string, TypeReference>,
    ast: CompilationUnit,
    hasSubscripts: boolean,
  ): void {
    if (expr.fieldAccess.length === 0) return;
    const indexed = hasSubscripts ? expr.accessChain : undefined;

    // Find the first numeric field access (bit index)
    for (let i = 0; i < expr.fieldAccess.length; i++) {
      const field = expr.fieldAccess[i]!;
      if (!/^\d+$/.test(field)) continue;

      const bitIndex = parseInt(field, 10);

      // Resolve the type of the field chain up to (but not including) the bit index
      let typeName = varTypeMap.get(expr.name.toUpperCase())?.name;
      if (!typeName) return;

      if (indexed !== undefined) {
        typeName = this.indexedBitBase(
          varTypeMap.get(expr.name.toUpperCase())!,
          indexed,
          ast,
        );
        if (typeName === undefined) return;
      } else if (i === 0 && hasSubscripts) {
        // If the variable has subscripts (array indexing), resolve to the element type

        const elemType = resolveArrayElementType(typeName, ast);
        if (elemType) {
          typeName = elemType;
        } else {
          return; // Can't resolve element type — skip validation
        }
      }

      // Walk intermediate fields to resolve the type
      for (let j = 0; j < i && indexed === undefined; j++) {
        const intermediateField = expr.fieldAccess[j]!;
        if (/^\d+$/.test(intermediateField)) return; // Earlier bit access — skip
        typeName = resolveFieldType(typeName, intermediateField, ast);
        if (!typeName) return;
      }

      // `p^.1`, `p` of an alias of a POINTER TO: the bits of its target
      const typeUpper = this.referencedElementary(
        typeName,
        i === 0 && expr.accessChain?.[0]?.kind === "dereference",
      );
      const bits = getBitAccessWidth(typeUpper);
      if (bits === undefined) {
        // Type doesn't support bit access (REAL, STRING, user-defined, etc.)
        this.addError(
          `Bit access is not valid on type ${typeName}`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
        return;
      }
      if (bitIndex >= bits) {
        this.addError(
          `Bit index ${bitIndex} is out of range for type ${typeName} (0..${bits - 1})`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
      }
      return; // Only check the first bit access
    }
  }

  // resolveStructFieldType and resolveArrayElementType removed
  // — use resolveFieldType() and resolveArrayElementType() from type-utils.ts

  /** The unit validateAccessModifiers checks. */
  private accessUnit: CompilationUnit | undefined;

  /**
   * Validate access modifier enforcement for method calls.
   * PRIVATE methods only callable from within same FB.
   * PROTECTED only from same FB or derived FBs.
   */
  private validateAccessModifiers(ast: CompilationUnit): void {
    this.accessUnit = ast;
    // Build method visibility map: "FBNAME.METHODNAME" → Visibility
    const methodVisibility = new Map<string, Visibility>();
    for (const fb of ast.functionBlocks) {
      for (const method of fb.methods) {
        const key = `${fb.name.toUpperCase()}.${method.name.toUpperCase()}`;
        methodVisibility.set(key, method.visibility);
      }
    }

    // Build inheritance chain: FB name → set of ancestor FB names (uppercase)
    const fbMap = new Map<string, FunctionBlockDeclaration>();
    for (const fb of ast.functionBlocks) {
      fbMap.set(fb.name.toUpperCase(), fb);
    }
    // A library block's methods, as its archive records their visibility
    for (const sym of this.symbolTables.globalScope.getSymbolsByKind(
      "functionBlock",
    )) {
      const upper = sym.name.toUpperCase();
      if (sym.libraryName === undefined || fbMap.has(upper)) continue;
      fbMap.set(upper, sym.declaration);
      for (const method of sym.libraryMethods?.() ?? []) {
        const key = `${upper}.${method.name.toUpperCase()}`;
        if (!methodVisibility.has(key)) {
          methodVisibility.set(key, method.visibility);
        }
      }
    }

    const getAncestors = (fbName: string): Set<string> => {
      const ancestors = new Set<string>();
      const seen = new Set<FunctionBlockSymbol>();
      let current = this.symbolTables.lookupFunctionBlock(fbName);
      while (current !== undefined && !seen.has(current)) {
        seen.add(current);
        current = this.symbolTables.lookupFunctionBlockBase(current);
        if (current !== undefined) ancestors.add(current.name.toUpperCase());
      }
      return ancestors;
    };

    // A value several declarations share is reported once
    const checkedValues = new Set<Expression>();
    const checkInitialValues = (
      blocks: readonly VarBlock[],
      varTypeMap: Map<string, TypeReference>,
      callerFB: string | null,
    ): void => {
      for (const decl of blocks.flatMap((b) => b.declarations)) {
        const values = [
          decl.initialValue,
          ...(decl.fbInitArguments ?? []).map((a) => a.value),
        ];
        for (const value of values) {
          if (value === undefined || checkedValues.has(value)) continue;
          checkedValues.add(value);
          this.walkExpressionForAccessViolations(
            value,
            varTypeMap,
            methodVisibility,
            callerFB,
            getAncestors,
          );
        }
      }
    };
    for (const blocks of [
      ast.globalVarBlocks,
      ...ast.configurations.map((c) => c.varBlocks),
    ]) {
      checkInitialValues(blocks, this.buildVarTypeMap(blocks), null);
    }

    // Check method calls in programs (caller context: not in any FB)
    for (const prog of ast.programs) {
      const varTypeMap = this.buildVarTypeMap(prog.varBlocks);
      checkInitialValues(prog.varBlocks, varTypeMap, null);
      this.walkStatementsForAccessViolations(
        prog.body,
        varTypeMap,
        methodVisibility,
        null,
        getAncestors,
      );
      for (const method of prog.methods) {
        const methodVarMap = new Map(varTypeMap);
        for (const [k, v] of this.buildVarTypeMap(method.varBlocks)) {
          methodVarMap.set(k, v);
        }
        checkInitialValues(method.varBlocks, methodVarMap, null);
        this.walkStatementsForAccessViolations(
          method.body,
          methodVarMap,
          methodVisibility,
          null,
          getAncestors,
        );
      }
    }

    // Check method calls in functions
    for (const func of ast.functions) {
      const varTypeMap = this.buildVarTypeMap(func.varBlocks);
      checkInitialValues(func.varBlocks, varTypeMap, null);
      this.walkStatementsForAccessViolations(
        func.body,
        varTypeMap,
        methodVisibility,
        null,
        getAncestors,
      );
    }

    // Check method calls in FBs and their methods
    for (const fb of ast.functionBlocks) {
      const varTypeMap = this.buildVarTypeMap(fb.varBlocks);
      checkInitialValues(fb.varBlocks, varTypeMap, fb.name.toUpperCase());
      this.walkStatementsForAccessViolations(
        fb.body,
        varTypeMap,
        methodVisibility,
        fb.name.toUpperCase(),
        getAncestors,
      );
      for (const method of fb.methods) {
        const methodVarMap = new Map(varTypeMap);
        for (const [k, v] of this.buildVarTypeMap(method.varBlocks)) {
          methodVarMap.set(k, v);
        }
        checkInitialValues(
          method.varBlocks,
          methodVarMap,
          fb.name.toUpperCase(),
        );
        this.walkStatementsForAccessViolations(
          method.body,
          methodVarMap,
          methodVisibility,
          fb.name.toUpperCase(),
          getAncestors,
        );
      }
      for (const property of fb.properties) {
        for (const body of [property.getter, property.setter]) {
          if (body === undefined) continue;
          this.walkStatementsForAccessViolations(
            body,
            varTypeMap,
            methodVisibility,
            fb.name.toUpperCase(),
            getAncestors,
          );
        }
      }
    }
  }

  /**
   * Walk statements looking for method calls that violate access modifiers.
   */
  private walkStatementsForAccessViolations(
    stmts: Statement[],
    varTypeMap: Map<string, TypeReference>,
    methodVisibility: Map<string, Visibility>,
    callerFB: string | null, // uppercase name of the FB we're inside, or null
    getAncestors: (fbName: string) => Set<string>,
  ): void {
    const walk = (expression: Expression | undefined): void => {
      if (expression !== undefined) {
        this.walkExpressionForAccessViolations(
          expression,
          varTypeMap,
          methodVisibility,
          callerFB,
          getAncestors,
        );
      }
    };
    for (const stmt of stmts) {
      if (stmt.kind === "FunctionCallStatement") {
        walk(stmt.call);
      } else if (stmt.kind === "AssignmentStatement") {
        walk(stmt.target);
        walk(stmt.value);
      } else if (stmt.kind === "RefAssignStatement") {
        walk(stmt.target);
        walk(stmt.source);
      } else if (stmt.kind === "DeleteStatement") {
        walk(stmt.pointer);
      } else if (stmt.kind === "AdvanceTimeStatement") {
        walk(stmt.duration);
      } else if (stmt.kind === "AssertCall") {
        for (const arg of stmt.args) walk(arg);
      } else if (stmt.kind === "MockFunctionStatement") {
        walk(stmt.returnValue);
      } else if (stmt.kind === "MockVerifyCallCountStatement") {
        walk(stmt.expectedCount);
      } else if (stmt.kind === "CaseStatement") {
        for (const element of stmt.cases) {
          for (const label of element.labels) {
            walk(label.start);
            walk(label.end);
          }
        }
      }

      // Recurse into control flow
      this.recurseStatementsForAccessViolations(
        stmt,
        varTypeMap,
        methodVisibility,
        callerFB,
        getAncestors,
      );
    }
  }

  /**
   * Walk an expression tree looking for method calls that violate access modifiers.
   */
  private walkExpressionForAccessViolations(
    root: Expression,
    varTypeMap: Map<string, TypeReference>,
    methodVisibility: Map<string, Visibility>,
    callerFB: string | null,
    getAncestors: (fbName: string) => Set<string>,
  ): void {
    const stack: Expression[] = [root];
    const seen = new Set<Expression>();
    const push = (expression: Expression | undefined): void => {
      if (expression !== undefined && !seen.has(expression)) {
        seen.add(expression);
        stack.push(expression);
      }
    };
    while (stack.length > 0) {
      const expr = stack.pop()!;
      switch (expr.kind) {
        case "MethodCallExpression":
          this.checkMethodCallAccess(
            expr,
            varTypeMap,
            methodVisibility,
            callerFB,
            getAncestors,
          );
          for (let i = expr.arguments.length - 1; i >= 0; i--) {
            push(expr.arguments[i]!.value);
          }
          push(expr.object);
          break;
        case "FunctionCallExpression":
          if (expr.instance === undefined) {
            this.checkDottedFunctionCallAccess(
              expr.functionName,
              expr.sourceSpan,
              varTypeMap,
              methodVisibility,
              callerFB,
              getAncestors,
            );
          }
          for (let i = expr.arguments.length - 1; i >= 0; i--) {
            push(expr.arguments[i]!.value);
          }
          push(expr.instance);
          break;
        case "VariableExpression":
          for (const index of expr.subscripts) push(index);
          for (const step of expr.accessChain ?? []) {
            if (step.kind === "subscript") {
              for (const index of step.indices) push(index);
            }
          }
          break;
        case "BinaryExpression":
          push(expr.left);
          push(expr.right);
          break;
        case "UnaryExpression":
          push(expr.operand);
          break;
        case "ParenthesizedExpression":
          push(expr.expression);
          break;
        case "RefExpression":
        case "DrefExpression":
          push(expr.operand);
          break;
        case "NewExpression":
          push(expr.arraySize);
          for (const arg of expr.init?.fbInitArguments ?? []) push(arg.value);
          break;
        case "ArrayLiteralExpression":
          for (const element of expr.elements) push(element);
          push(expr.fillRest);
          break;
        case "StructInitializerExpression":
          for (const element of expr.elements) push(element.value);
          break;
        case "CallResultAccessExpression":
          push(expr.call);
          for (const step of expr.accessChain) {
            if (step.kind === "subscript") {
              for (const index of step.indices) push(index);
            }
          }
          break;
        default:
          break;
      }
    }
  }

  /** The type of the global `upper`, unless a base of `callerFB` may declare a variable of the name. */
  private globalInstanceType(
    upper: string,
    callerFB: string | null,
    getAncestors: (fbName: string) => Set<string>,
  ): TypeReference | undefined {
    for (const name of callerFB === null ? [] : getAncestors(callerFB)) {
      const base = this.symbolTables.lookupFunctionBlock(name);
      if (
        base === undefined ||
        base.libraryName !== undefined ||
        this.buildVarTypeMap(base.declaration.varBlocks).has(upper)
      ) {
        return undefined;
      }
    }
    const symbol = this.symbolTables.globalScope.lookupLocal(upper);
    return symbol?.kind === "variable" ? symbol.declaration.type : undefined;
  }

  /**
   * Check a dotted FunctionCallExpression (e.g., functionName="m.InternalCalc")
   * for access modifier violations.
   */
  private checkDottedFunctionCallAccess(
    functionName: string,
    sourceSpan: { startLine: number; startCol: number; file?: string },
    varTypeMap: Map<string, TypeReference>,
    methodVisibility: Map<string, Visibility>,
    callerFB: string | null,
    getAncestors: (fbName: string) => Set<string>,
  ): void {
    const dotIndex = functionName.indexOf(".");
    // A bare `M()`, `THIS.M()` or `SUPER.M()` in an FB: a method of it or of a base
    const objName = dotIndex < 0 ? "THIS" : functionName.substring(0, dotIndex);
    const methodName = functionName.substring(dotIndex + 1);
    if (methodName.includes(".")) return;
    const self = objName.toUpperCase();
    const instance =
      callerFB !== null && (self === "THIS" || self === "SUPER")
        ? undefined
        : dotIndex < 0
          ? undefined
          : (varTypeMap.get(self) ??
            this.globalInstanceType(self, callerFB, getAncestors));
    const calleeFBType =
      self === "THIS" && callerFB !== null
        ? callerFB
        : self === "SUPER" && callerFB !== null
          ? [...getAncestors(callerFB)][0]
          : instance &&
            this.throughAliases(
              // `q.M()` of a REFERENCE TO calls the block it refers to
              instance.referenceKind === "reference_to" &&
                instance.arrayDimensions === undefined
                ? { ...instance, referenceKind: "none", isReference: false }
                : instance,
            ).name.toUpperCase();
    if (!calleeFBType) return;
    // A FUNCTION, past a base's PRIVATE METHOD of the name
    if (
      dotIndex < 0 &&
      this.accessUnit !== undefined &&
      blockNamed(this.accessUnit, calleeFBType)?.functionsPastPrivate?.has(
        methodName.toUpperCase(),
      ) === true
    ) {
      return;
    }
    // A bare name a variable of the FB holds is an instance call, not a method
    if (
      dotIndex < 0 &&
      varTypeMap.has(self === "THIS" ? methodName.toUpperCase() : self)
    ) {
      return;
    }
    this.checkMethodVisibility(
      calleeFBType,
      methodName,
      sourceSpan,
      methodVisibility,
      callerFB,
      getAncestors,
      instance !== undefined,
    );
  }

  /**
   * A call of `methodName` on an instance of `calleeFBType`, from `callerFB`
   * (null: a PROGRAM or FUNCTION): refused when the method, declared by the
   * type or inherited from a base, is PRIVATE to another FB or PROTECTED
   * outside its FB and the FBs derived from it. One of a library's block is
   * refused on `another` instance too: its C++ keeps the method protected.
   */
  private checkMethodVisibility(
    calleeFBType: string,
    methodName: string,
    sourceSpan: { startLine: number; startCol: number; file?: string },
    methodVisibility: Map<string, Visibility>,
    callerFB: string | null,
    getAncestors: (fbName: string) => Set<string>,
    another = false,
  ): void {
    const upper = methodName.toUpperCase();
    // The FB that declares the method: the type, else its nearest base.
    const owner = [calleeFBType, ...getAncestors(calleeFBType)].find((t) =>
      methodVisibility.has(`${t}.${upper}`),
    );
    if (owner === undefined) return;
    const visibility = methodVisibility.get(`${owner}.${upper}`);
    const block = this.accessUnit && blockNamed(this.accessUnit, owner);
    const method = declarationNamed(block?.methods, upper);
    const archived =
      block === undefined
        ? this.symbolTables.lookupFunctionBlock(owner)
        : undefined;
    const declaring = block ?? archived;
    const called =
      method ?? declarationNamed(archived?.libraryMethods?.(), upper);
    const internal =
      declaring &&
      called &&
      internalToOtherLibrary(
        this.accessUnit,
        declaring,
        called,
        sourceSpan.file,
        this.symbolTables.internalAccess,
        archived?.libraryName,
      );
    if (internal !== undefined) {
      const { startLine, startCol, file } = sourceSpan;
      if (internal.severity === "error") {
        this.addError(internal.message, startLine, startCol, file);
      } else if (
        firstTold(
          this.symbolTables.internalAccess,
          internal.message,
          sourceSpan,
        )
      ) {
        this.addWarning(internal.message, startLine, startCol, file);
      }
    } else if (visibility === "PRIVATE") {
      if (callerFB !== owner) {
        this.addError(
          `Cannot call PRIVATE method '${methodName}' of '${owner}' from outside '${owner}'.`,
          sourceSpan.startLine,
          sourceSpan.startCol,
          sourceSpan.file,
        );
      }
    } else if (visibility === "PROTECTED") {
      if (callerFB !== owner) {
        const ancestors = callerFB ? getAncestors(callerFB) : new Set<string>();
        if (!ancestors.has(owner)) {
          this.addError(
            `Cannot call PROTECTED method '${methodName}' of '${owner}' from '${callerFB ?? "PROGRAM"}'${unspecifiedAccess(method)}.`,
            sourceSpan.startLine,
            sourceSpan.startCol,
            sourceSpan.file,
          );
        } else if (
          another &&
          callerFB !== null &&
          calleeFBType !== callerFB &&
          !getAncestors(calleeFBType).has(callerFB)
        ) {
          // C++ gives a derived class no protected member of its base's instances
          if (method !== undefined) {
            method.calledOnAnother = true;
            return;
          }
          this.addError(
            `Cannot call PROTECTED method '${methodName}' of '${owner}' on another instance from '${callerFB}'; a derived block calls it on itself only`,
            sourceSpan.startLine,
            sourceSpan.startCol,
            sourceSpan.file,
          );
        }
      }
    }
  }

  /**
   * Check a single method call for access modifier violations.
   */
  private checkMethodCallAccess(
    call: {
      object: Expression;
      methodName: string;
      sourceSpan: { startLine: number; startCol: number; file?: string };
    },
    varTypeMap: Map<string, TypeReference>,
    methodVisibility: Map<string, Visibility>,
    callerFB: string | null,
    getAncestors: (fbName: string) => Set<string>,
  ): void {
    // Only handle obj.Method() where obj is a simple VariableExpression
    if (call.object.kind !== "VariableExpression") return;
    const varExpr = call.object as { name: string; fieldAccess: string[] };
    if (varExpr.fieldAccess.length > 0) return; // skip chained access for now

    const upper = varExpr.name.toUpperCase();
    const calleeFBType = (
      varTypeMap.get(upper) ??
      this.globalInstanceType(upper, callerFB, getAncestors)
    )?.name.toUpperCase();
    if (!calleeFBType) return;
    this.checkMethodVisibility(
      calleeFBType,
      call.methodName,
      call.sourceSpan,
      methodVisibility,
      callerFB,
      getAncestors,
    );
  }

  /**
   * Recurse into control flow statements for access violation checks.
   */
  private recurseStatementsForAccessViolations(
    stmt: Statement,
    varTypeMap: Map<string, TypeReference>,
    methodVisibility: Map<string, Visibility>,
    callerFB: string | null,
    getAncestors: (fbName: string) => Set<string>,
  ): void {
    // The expressions of the statement itself (conditions, bounds, selector).
    const walk = (e: Expression | undefined): void => {
      if (e !== undefined) {
        this.walkExpressionForAccessViolations(
          e,
          varTypeMap,
          methodVisibility,
          callerFB,
          getAncestors,
        );
      }
    };
    if (stmt.kind === "IfStatement") {
      walk(stmt.condition);
      for (const clause of stmt.elsifClauses) walk(clause.condition);
    } else if (stmt.kind === "WhileStatement") {
      walk(stmt.condition);
    } else if (stmt.kind === "RepeatStatement") {
      walk(stmt.condition);
    } else if (stmt.kind === "ForStatement") {
      walk(stmt.start);
      walk(stmt.end);
      walk(stmt.step);
    } else if (stmt.kind === "CaseStatement") {
      walk(stmt.selector);
    }
    if (stmt.kind === "IfStatement") {
      const s = stmt as unknown as {
        thenStatements: Statement[];
        elsifClauses: Array<{ statements: Statement[] }>;
        elseStatements: Statement[];
      };
      this.walkStatementsForAccessViolations(
        s.thenStatements,
        varTypeMap,
        methodVisibility,
        callerFB,
        getAncestors,
      );
      for (const clause of s.elsifClauses) {
        this.walkStatementsForAccessViolations(
          clause.statements,
          varTypeMap,
          methodVisibility,
          callerFB,
          getAncestors,
        );
      }
      this.walkStatementsForAccessViolations(
        s.elseStatements,
        varTypeMap,
        methodVisibility,
        callerFB,
        getAncestors,
      );
    } else if (stmt.kind === "ForStatement") {
      const s = stmt as unknown as { body: Statement[] };
      this.walkStatementsForAccessViolations(
        s.body,
        varTypeMap,
        methodVisibility,
        callerFB,
        getAncestors,
      );
    } else if (stmt.kind === "WhileStatement") {
      const s = stmt as unknown as { body: Statement[] };
      this.walkStatementsForAccessViolations(
        s.body,
        varTypeMap,
        methodVisibility,
        callerFB,
        getAncestors,
      );
    } else if (stmt.kind === "RepeatStatement") {
      const s = stmt as unknown as { body: Statement[] };
      this.walkStatementsForAccessViolations(
        s.body,
        varTypeMap,
        methodVisibility,
        callerFB,
        getAncestors,
      );
    } else if (stmt.kind === "CaseStatement") {
      const s = stmt as unknown as {
        cases: Array<{ statements: Statement[] }>;
        elseStatements: Statement[];
      };
      for (const c of s.cases) {
        this.walkStatementsForAccessViolations(
          c.statements,
          varTypeMap,
          methodVisibility,
          callerFB,
          getAncestors,
        );
      }
      this.walkStatementsForAccessViolations(
        s.elseStatements,
        varTypeMap,
        methodVisibility,
        callerFB,
        getAncestors,
      );
    }
  }

  // =============================================================================
  // Undefined Type Validation
  // =============================================================================

  /**
   * Check if a type name is known (registered in symbol tables or a synthetic internal type).
   */
  private isKnownType(name: string): boolean {
    const upper = name.toUpperCase();
    // Whitelist synthetic internal types
    if (upper.startsWith("__VLA_") || upper.startsWith("__INLINE_ARRAY_")) {
      return true;
    }
    if (this.testTypeNames.has(upper)) return true;
    const sym = this.symbolTables.globalScope.lookup(upper);
    // An elementary type that is no global scope builtin (LTIME): a global
    // variable, or the clock function LTIME(), may still bear its name.
    if (
      (sym === undefined ||
        sym.kind === "variable" ||
        sym.kind === "function") &&
      ELEMENTARY_TYPES[upper] !== undefined
    ) {
      return true;
    }
    if (
      sym !== undefined &&
      (sym.kind === "type" ||
        sym.kind === "functionBlock" ||
        sym.kind === "program")
    ) {
      return true;
    }
    // A type a same-named value (another library's enum member) hides
    return this.symbolTables.globalScope.lookupTypeLike(upper) !== undefined;
  }

  /** What `name` in an EXTENDS or IMPLEMENTS clause is; undefined when unknown. */
  private clauseKind(
    name: string,
    ast: CompilationUnit,
  ): ClauseKind | undefined {
    const upper = name.toUpperCase();
    if (blockNamed(ast, upper) !== undefined) return "FUNCTION_BLOCK";
    if (
      isQueryInterfaceBase(name) ||
      ast.interfaces.some((i) =>
        [i.name, ...(i.aliases ?? [])].some((n) => n.toUpperCase() === upper),
      )
    ) {
      return "INTERFACE";
    }
    const type = ast.types.find((t) => t.name.toUpperCase() === upper);
    const definition =
      type?.definition ??
      (this.symbolTables.lookupFunctionBlock(name) === undefined
        ? this.symbolTables.lookupType(name)?.declaration?.definition
        : undefined);
    if (definition !== undefined) {
      return definition.kind === "StructDefinition" ? "STRUCT" : "TYPE";
    }
    if (this.symbolTables.lookupFunctionBlock(name) !== undefined) {
      return "FUNCTION_BLOCK";
    }
    if (declarationNamed(ast.programs, upper) !== undefined) return "PROGRAM";
    return ELEMENTARY_TYPES[upper] !== undefined
      ? "elementary type"
      : undefined;
  }

  /**
   * REFERENCE TO is an alias with no storage of its own, so it cannot be
   * stacked with other levels; it can itself name a pointer
   * (`REFERENCE TO POINTER TO INT`), except as an array's element.
   */
  private validateReferenceLevels(
    typeRef: TypeReference,
    context: string,
  ): void {
    const stackedOn = (chain: readonly string[] | undefined): boolean =>
      chain !== undefined && chain.length > 1 && chain.includes("reference_to");
    const toPointer =
      !context.startsWith("ARRAY type") &&
      typeRef.referenceChain?.[0] === "reference_to" &&
      typeRef.referenceChain.slice(1).every((k) => k === "pointer_to");
    const stacked =
      (stackedOn(typeRef.referenceChain) && !toPointer) ||
      stackedOn(typeRef.elementReferenceChain);
    if (!stacked) return;
    this.addError(
      `REFERENCE TO cannot be combined with other reference levels${context ? " in " + context : ""}`,
      typeRef.sourceSpan.startLine,
      typeRef.sourceSpan.startCol,
      typeRef.sourceSpan.file,
    );
  }

  /**
   * `REFERENCE TO ARRAY[..] OF T` is a variable, an input, a STRUCT member or a
   * PROPERTY: not a FUNCTION or METHOD result, an array element or a TYPE, not
   * `ARRAY[*]`, and not of REFERENCE TO elements. `REF_TO ARRAY` is refused as
   * a PROPERTY too, through an alias.
   */
  private refuseReferenceArrayForms(
    typeRef: TypeReference,
    context: string,
  ): void {
    const where = context ? " in " + context : "";
    const definitionOf = (name: string) =>
      this.symbolTables.lookupType(name.toUpperCase())?.declaration?.definition;
    const vlaAlias = (name: string): boolean => {
      let current = name.toUpperCase();
      const seen = new Set<string>();
      for (let depth = 0; depth < 32 && !seen.has(current); depth++) {
        seen.add(current);
        if (current.startsWith("__VLA_")) return true;
        const def = definitionOf(current);
        if (def === undefined) return false;
        if (def.kind === "ArrayDefinition") {
          return def.dimensions.some((d) => d.isVariableLength);
        }
        if (
          def.kind !== "TypeReference" ||
          (def.referenceKind ?? "none") !== "none" ||
          def.referenceChain !== undefined
        ) {
          return false;
        }
        current = def.name.toUpperCase();
      }
      return false;
    };
    const refToArrayAlias = (name: string): boolean => {
      let current = name.toUpperCase();
      const seen = new Set<string>();
      for (let depth = 0; depth < 32 && !seen.has(current); depth++) {
        seen.add(current);
        const def = definitionOf(current);
        if (def?.kind !== "TypeReference") return false;
        if (
          def.misplacedRefToArray === true ||
          (def.referenceKind === "ref_to" && def.arrayDimensions !== undefined)
        ) {
          return true;
        }
        if (
          (def.referenceKind ?? "none") !== "none" ||
          def.referenceChain !== undefined
        ) {
          return false;
        }
        current = def.name.toUpperCase();
      }
      return false;
    };
    const element =
      typeRef.arrayDimensions !== undefined &&
      typeRef.elementTypeName !== undefined &&
      (typeRef.elementReferenceChain?.length ?? 0) === 0 &&
      // An ARRAY[*] written in place as the element has its own message
      !isInlineElementType(typeRef.elementTypeName) &&
      vlaAlias(typeRef.elementTypeName)
        ? typeRef.elementTypeName
        : undefined;
    const levelText = {
      none: "",
      pointer_to: "POINTER TO",
      ref_to: "REF_TO",
      reference_to: "REFERENCE TO",
    } as const;
    let message: string | undefined;
    if (typeRef.misplacedReferenceArray === true) {
      message = `REFERENCE TO ARRAY can only be declared as a variable, an input, a STRUCT member, a PROPERTY or a result, not as an array element or a TYPE${where}`;
    } else if (typeRef.misplacedRefToArray === true) {
      message = `REF_TO ARRAY can only be declared as a variable, an input, a STRUCT member or a TYPE, not as a result or an array element${where}`;
    } else if (
      element !== undefined &&
      (typeRef.referenceKind ?? "none") !== "none"
    ) {
      message = `${levelText[typeRef.referenceKind]} an ARRAY of '${element}', a variable-length ARRAY[*]${where}: an element needs fixed bounds`;
    } else if (typeRef.referenceKind === "reference_to") {
      if (
        typeRef.name.toUpperCase().startsWith("__VLA_") ||
        (typeRef.arrayDimensions === undefined && vlaAlias(typeRef.name))
      ) {
        message = `REFERENCE TO ARRAY[*] is not supported${where}; declare a VAR_IN_OUT ARRAY[*] instead`;
      } else if (
        typeRef.arrayDimensions !== undefined &&
        typeRef.elementReferenceChain?.includes("reference_to") === true
      ) {
        message = `REFERENCE TO cannot be combined with other reference levels${where}`;
      }
    } else if (
      (typeRef.referenceKind === "ref_to" ||
        typeRef.referenceKind === "pointer_to") &&
      (typeRef.name.toUpperCase().startsWith("__VLA_") ||
        (typeRef.arrayDimensions === undefined && vlaAlias(typeRef.name)))
    ) {
      const kind = typeRef.referenceKind === "ref_to" ? "REF_TO" : "POINTER TO";
      message = `${kind} ARRAY[*] is not supported${where}; declare a VAR_IN_OUT ARRAY[*] instead`;
    } else if (
      typeRef.elementTypeName !== undefined &&
      (typeRef.elementReferenceChain?.length ?? 0) > 0 &&
      // One written in place is refused where it is written
      this.symbolTables.lookupType(typeRef.elementTypeName)?.declaration
        ?.inlineElement === undefined &&
      vlaAlias(typeRef.elementTypeName)
    ) {
      // `ARRAY[0..1] OF POINTER TO T`, T an ARRAY[*]
      const kind =
        typeRef.elementReferenceChain?.at(-1) === "ref_to"
          ? "REF_TO"
          : "POINTER TO";
      message = `${kind} ARRAY[*] is not supported${where}; declare a VAR_IN_OUT ARRAY[*] instead`;
    } else if (
      (typeRef.referenceKind ?? "none") === "none" &&
      typeRef.arrayDimensions === undefined &&
      typeRef.referenceChain === undefined &&
      context.startsWith("PROPERTY") &&
      refToArrayAlias(typeRef.name)
    ) {
      message = `REF_TO ARRAY can only be declared as a variable, an input, a STRUCT member or a TYPE, not as a result or an array element${where}`;
    }
    if (message === undefined) return;
    this.addError(
      message,
      typeRef.sourceSpan.startLine,
      typeRef.sourceSpan.startCol,
      typeRef.sourceSpan.file,
    );
  }

  /** POINTER TO and REFERENCE TO are dialect features: refuse them where the feature is off. */
  private requireReferenceFeatures(typeRef: TypeReference): void {
    // `pvalue` of `__SYSTEM.AnyType` is the runtime's, in every dialect
    if (typeRef.sourceSpan.file === SYSTEM_TYPES_FILE) return;
    const kinds = new Set<string>([
      ...(typeRef.referenceChain ?? [typeRef.referenceKind]),
      ...(typeRef.elementReferenceChain ?? []),
    ]);
    if (kinds.has("pointer_to")) {
      this.requireFeature(
        FEATURES.pointer_to,
        "POINTER TO",
        typeRef.sourceSpan,
      );
    }
    if (kinds.has("reference_to")) {
      this.requireFeature(
        FEATURES.reference_to,
        "REFERENCE TO",
        typeRef.sourceSpan,
      );
    }
  }

  /** The dialect features of a declaration's initial value: ADR, and `REF= x`. */
  private requireInitialValueFeatures(decl: VarDeclaration): void {
    if (decl.refAssign === true && decl.initialValue !== undefined) {
      this.requireFeature(
        FEATURES.ref_assign,
        "REF=",
        decl.initialValue.sourceSpan,
      );
    }
    this.requireAdrFeatureIn(decl.initialValue);
  }

  /**
   * ADR is a dialect feature (pointer_to): refuse it in a declaration's
   * initial value too, where the statement walk does not reach.
   */
  private requireAdrFeatureIn(expr: Expression | undefined): void {
    if (!expr) return;
    switch (expr.kind) {
      case "FunctionCallExpression":
        if (expr.functionName.toUpperCase() === "ADR") {
          this.requireFeature(FEATURES.pointer_to, "ADR", expr.sourceSpan);
          let target = expr.arguments[0]?.value;
          while (target?.kind === "ParenthesizedExpression") {
            target = target.expression;
          }
          // Selectors on a call's result are settled later, by the type checker
          if (
            (target?.kind === "FunctionCallExpression" ||
              target?.kind === "MethodCallExpression" ||
              target?.kind === "BinaryExpression" ||
              target?.kind === "UnaryExpression" ||
              (target?.kind === "LiteralExpression" &&
                target.literalType === "INT")) &&
            (this.symbolTables.lookupFunction("ADR") === undefined ||
              this.symbolTables.globalScope.definedByLibrary("ADR"))
          ) {
            this.addError(
              "ADR() requires a variable reference, not an expression",
              expr.sourceSpan.startLine,
              expr.sourceSpan.startCol,
              expr.sourceSpan.file,
            );
          }
        }
        for (const arg of expr.arguments) this.requireAdrFeatureIn(arg.value);
        break;
      case "MethodCallExpression":
        this.requireAdrFeatureIn(expr.object);
        for (const arg of expr.arguments) this.requireAdrFeatureIn(arg.value);
        break;
      case "CallResultAccessExpression":
        this.requireAdrFeatureIn(expr.call);
        for (const index of callResultIndices(expr)) {
          this.requireAdrFeatureIn(index);
        }
        break;
      case "BinaryExpression": {
        const rights: Expression[] = [];
        let cur: Expression = expr;
        while (cur.kind === "BinaryExpression") {
          rights.push(cur.right);
          cur = cur.left;
        }
        this.requireAdrFeatureIn(cur);
        for (let i = rights.length - 1; i >= 0; i--) {
          this.requireAdrFeatureIn(rights[i]);
        }
        break;
      }
      case "UnaryExpression":
      case "RefExpression":
      case "DrefExpression":
        this.requireAdrFeatureIn(expr.operand);
        break;
      case "ParenthesizedExpression":
        this.requireAdrFeatureIn(expr.expression);
        break;
      case "ArrayLiteralExpression":
        for (const el of expr.elements) this.requireAdrFeatureIn(el);
        break;
      case "StructInitializerExpression":
        for (const el of expr.elements) this.requireAdrFeatureIn(el.value);
        break;
      case "VariableExpression":
        for (const index of accessIndices(expr)) {
          this.requireAdrFeatureIn(index);
        }
        break;
      default:
        break;
    }
  }

  /**
   * Validate a single TypeReference node. Reports an error if the referenced type is unknown.
   */
  private validateSingleTypeReference(
    typeRef: TypeReference,
    context: string,
  ): void {
    this.validateReferenceLevels(typeRef, context);
    this.refuseReferenceArrayForms(typeRef, context);
    this.requireReferenceFeatures(typeRef);

    // Skip empty or VOID type names
    if (!typeRef.name) return;

    // For inline arrays, validate the element type instead
    const nameToCheck = typeRef.elementTypeName ?? typeRef.name;
    // A name the parser could not read (`ARRAY[0..2] OF ;`) is refused already.
    if (nameToCheck === "") return;

    if (nameToCheck.toUpperCase() === "__XWORD") {
      this.requireAddressWord(typeRef.sourceSpan);
      return;
    }
    // A platform type is lowered where its feature is on.
    if (
      !this.isKnownType(nameToCheck) &&
      platformTypeTarget(nameToCheck) !== undefined
    ) {
      this.requireFeature(
        FEATURES.platform_types,
        nameToCheck.toUpperCase(),
        typeRef.sourceSpan,
      );
      return;
    }
    // A generic type refused where it is written (any-inputs.ts)
    if (typeRef.anyRefused === true) return;
    if (!this.isKnownType(nameToCheck)) {
      // A library-qualified name the lowering refused already reported
      if (typeRef.libraryQualified !== undefined) return;
      // A POU the parser left unnamed is not named in the message.
      const where = context.includes("''") ? "" : context;
      this.undefinedTypes.add(nameToCheck.toUpperCase());
      this.addError(
        `Undefined type '${nameToCheck}'${where ? " in " + where : ""}`,
        typeRef.sourceSpan.startLine,
        typeRef.sourceSpan.startCol,
        typeRef.sourceSpan.file,
      );
    }
  }

  /** The types `__NEW` creates under `roots`. */
  private validateCreatedTypes(roots: readonly ASTNode[]): void {
    for (const root of roots) {
      walkAST(root, (node) => {
        if (node.kind !== "NewExpression") return;
        const { allocationType } = node as NewExpression;
        this.validateSingleTypeReference(allocationType, "__NEW");
      });
    }
  }

  /**
   * Validate all type references in the AST.
   * Walks variable declarations, return types, EXTENDS/IMPLEMENTS clauses,
   * method parameters, properties, global var blocks, and type definitions.
   */
  private validateTypeReferences(ast: CompilationUnit): void {
    // Helper to validate var blocks
    const validateVarBlocks = (varBlocks: VarBlock[], context: string) => {
      for (const block of varBlocks) {
        for (const decl of block.declarations) {
          this.validateSingleTypeReference(decl.type, context);
          this.requireInitialValueFeatures(decl);
        }
      }
    };

    // Programs
    for (const prog of ast.programs) {
      validateVarBlocks(prog.varBlocks, `PROGRAM '${prog.name}'`);
      for (const method of prog.methods) {
        if (method.returnType) {
          this.validateSingleTypeReference(
            method.returnType,
            `METHOD '${method.name}' of '${prog.name}' return type`,
          );
        }
        validateVarBlocks(
          method.varBlocks,
          `METHOD '${method.name}' of '${prog.name}'`,
        );
      }
    }

    // Functions — var blocks + return type
    for (const func of ast.functions) {
      validateVarBlocks(func.varBlocks, `FUNCTION '${func.name}'`);
      if (func.returnType) {
        this.validateSingleTypeReference(
          func.returnType,
          `FUNCTION '${func.name}' return type`,
        );
      }
    }

    // Function blocks — var blocks, methods, properties, EXTENDS, IMPLEMENTS
    for (const fb of ast.functionBlocks) {
      validateVarBlocks(fb.varBlocks, `FUNCTION_BLOCK '${fb.name}'`);

      // EXTENDS clause
      if (fb.extends !== undefined && fb.extends !== "") {
        if (!this.isKnownType(fb.extends)) {
          this.addError(
            `Undefined type '${fb.extends}' in EXTENDS clause of FUNCTION_BLOCK '${fb.name}'`,
            fb.sourceSpan.startLine,
            fb.sourceSpan.startCol,
            fb.sourceSpan.file,
          );
        }
      }

      // IMPLEMENTS clause
      if (fb.implements) {
        for (const ifaceName of fb.implements) {
          if (ifaceName !== "" && !this.isKnownType(ifaceName)) {
            this.addError(
              `Undefined type '${ifaceName}' in IMPLEMENTS clause of FUNCTION_BLOCK '${fb.name}'`,
              fb.sourceSpan.startLine,
              fb.sourceSpan.startCol,
              fb.sourceSpan.file,
            );
          }
        }
      }

      // Methods — return type + var blocks (parameters)
      for (const method of fb.methods) {
        if (method.returnType) {
          this.validateSingleTypeReference(
            method.returnType,
            `METHOD '${method.name}' of '${fb.name}' return type`,
          );
        }
        validateVarBlocks(
          method.varBlocks,
          `METHOD '${method.name}' of '${fb.name}'`,
        );
      }

      // Properties
      for (const prop of fb.properties) {
        this.validateSingleTypeReference(
          prop.type,
          `PROPERTY '${prop.name}' of '${fb.name}'`,
        );
      }
    }

    const refuseClause = (message: string, span: SourceSpan): void =>
      this.addError(message, span.startLine, span.startCol, span.file);
    for (const decl of [
      ...ast.functionBlocks,
      ...ast.interfaces.filter((i) => i.library === undefined),
    ]) {
      refuseClauseKinds(
        decl,
        (name) => this.clauseKind(name, ast),
        refuseClause,
      );
    }

    // Interfaces — methods (return type + parameters), EXTENDS
    for (const iface of ast.interfaces) {
      if (iface.extends) {
        for (const baseName of iface.extends) {
          if (
            baseName !== "" &&
            isQueryInterfaceBase(baseName) &&
            (iface.library !== undefined ||
              hasFeature(this.features, FEATURES.query_interface) ||
              hasFeature(this.features, FEATURES.query_pointer))
          ) {
            continue;
          }
          if (baseName !== "" && !this.isKnownType(baseName)) {
            this.addError(
              `Undefined type '${baseName}' in EXTENDS clause of INTERFACE '${iface.name}'`,
              iface.sourceSpan.startLine,
              iface.sourceSpan.startCol,
              iface.sourceSpan.file,
            );
          }
        }
      }
      for (const method of iface.methods) {
        if (method.returnType) {
          this.validateSingleTypeReference(
            method.returnType,
            `METHOD '${method.name}' of INTERFACE '${iface.name}' return type`,
          );
        }
        if (iface.library === undefined) {
          for (const block of method.varBlocks) {
            if (block.isConstant && block.blockType === "VAR_IN_OUT") {
              this.requireFeature(
                FEATURES.var_in_out_constant,
                "VAR_IN_OUT CONSTANT",
                block.sourceSpan,
              );
            }
          }
        }
        validateVarBlocks(
          method.varBlocks,
          `METHOD '${method.name}' of INTERFACE '${iface.name}'`,
        );
      }
      for (const prop of iface.properties) {
        this.validateSingleTypeReference(
          prop.type,
          `PROPERTY '${prop.name}' of INTERFACE '${iface.name}'`,
        );
      }
    }

    // Global var blocks
    for (const block of ast.globalVarBlocks) {
      for (const decl of block.declarations) {
        this.validateSingleTypeReference(decl.type, "VAR_GLOBAL");
        this.requireInitialValueFeatures(decl);
      }
    }

    this.validateCreatedTypes([ast]);

    // The globals of a CONFIGURATION and of its RESOURCEs
    for (const config of ast.configurations) {
      for (const block of config.varBlocks) {
        const context =
          block.resourceName !== undefined
            ? `RESOURCE '${block.resourceName}'`
            : `CONFIGURATION '${config.name}'`;
        for (const decl of block.declarations) {
          this.validateSingleTypeReference(decl.type, context);
          this.requireInitialValueFeatures(decl);
        }
      }
    }

    // Type definitions (struct fields, array element types, subrange base types, etc.)
    for (const typeDecl of ast.types) {
      this.validateTypeDefinitionReferences(typeDecl.name, typeDecl.definition);
      if (typeDecl.definition.kind === "StructDefinition") {
        for (const field of typeDecl.definition.fields) {
          if (field.refAssign === true && field.initialValue !== undefined) {
            this.requireFeature(
              FEATURES.ref_assign,
              "REF=",
              field.initialValue.sourceSpan,
            );
          }
        }
      }
    }
  }

  /** An ARRAY[*] type, inline or through TYPE aliases. */
  private isVariableLengthType(
    type: TypeReference,
    types: ReadonlyMap<string, TypeDeclaration>,
  ): boolean {
    if (
      (type.referenceKind ?? "none") !== "none" ||
      type.referenceChain !== undefined
    ) {
      return false;
    }
    let name = type.name.toUpperCase();
    const seen = new Set<string>();
    for (;;) {
      if (name.startsWith("__VLA_")) return true;
      const decl = types.get(name);
      if (decl === undefined || seen.has(name)) return false;
      seen.add(name);
      const def = decl.definition;
      if (def.kind === "ArrayDefinition") {
        return def.dimensions.some((d) => d.isVariableLength);
      }
      if (
        def.kind !== "TypeReference" ||
        (def.referenceKind ?? "none") !== "none" ||
        def.referenceChain !== undefined
      ) {
        return false;
      }
      name = def.name.toUpperCase();
    }
  }

  /**
   * The variable-length ARRAY[*] an inline ARRAY names as its element
   * (`ARRAY[0..1] OF T`, T being `ARRAY[*] OF INT`), when a named TYPE is
   * not the one that will be refused at its declaration. Undefined otherwise.
   */
  private arrayElementVla(
    type: TypeReference,
    types: ReadonlyMap<string, TypeDeclaration>,
  ): string | undefined {
    if (
      (type.referenceKind ?? "none") !== "none" ||
      type.referenceChain !== undefined ||
      // A pointer/reference element has a fixed size, whatever its target
      (type.elementReferenceChain?.length ?? 0) > 0
    ) {
      return undefined;
    }
    if (type.arrayDimensions === undefined) {
      // An inline ARRAY[*] has no bounds; its element is in the synthetic name
      const vla = /^__VLA_\d+D_(.+)$/.exec(type.name.toUpperCase());
      if (vla === null) return undefined;
      const element = vla[1]!;
      if (types.get(element)?.inlineElement !== undefined) return undefined;
      const inner: TypeReference = {
        kind: "TypeReference",
        sourceSpan: type.sourceSpan,
        name: element,
        isReference: false,
        referenceKind: "none",
      };
      return this.isVariableLengthType(inner, types) ? element : undefined;
    }
    const element = type.elementTypeName ?? type.name;
    // Item 94 refuses a hoisted inline ARRAY[*] element with its own message
    if (types.get(element.toUpperCase())?.inlineElement !== undefined) {
      return undefined;
    }
    const inner: TypeReference = {
      kind: "TypeReference",
      sourceSpan: type.sourceSpan,
      name: element,
      isReference: false,
      referenceKind: "none",
    };
    return this.isVariableLengthType(inner, types) ? element : undefined;
  }

  /** Whether an ARRAY type (through aliases) holds a variable-length ARRAY[*] element. */
  private arrayContainsVlaElement(
    type: TypeReference,
    types: ReadonlyMap<string, TypeDeclaration>,
    seen: Set<string> = new Set(),
  ): boolean {
    if (
      (type.referenceKind ?? "none") !== "none" ||
      type.referenceChain !== undefined
    ) {
      return false;
    }
    let name = type.name.toUpperCase();
    for (;;) {
      const decl = types.get(name);
      if (decl === undefined || seen.has(name)) return false;
      seen.add(name);
      const def = decl.definition;
      if (def.kind === "TypeReference") {
        if (
          (def.referenceKind ?? "none") !== "none" ||
          def.referenceChain !== undefined
        ) {
          return false;
        }
        name = def.name.toUpperCase();
        continue;
      }
      if (def.kind !== "ArrayDefinition") return false;
      if (def.dimensions.some((d) => d.isVariableLength)) return false;
      if (this.isVariableLengthType(def.elementType, types)) return true;
      return this.arrayContainsVlaElement(def.elementType, types, seen);
    }
  }

  /** Whether an inline ARRAY result's element is already refused for a VLA element. */
  private resultElementVlaRefused(
    ret: TypeReference,
    types: ReadonlyMap<string, TypeDeclaration>,
  ): boolean {
    if (
      ret.arrayDimensions === undefined ||
      (ret.elementReferenceChain?.length ?? 0) > 0
    ) {
      return false;
    }
    const element = ret.elementTypeName ?? ret.name;
    const inner: TypeReference = {
      kind: "TypeReference",
      sourceSpan: ret.sourceSpan,
      name: element,
      isReference: false,
      referenceKind: "none",
    };
    return this.arrayContainsVlaElement(inner, types);
  }

  /** Refuses `decl` when an inline ARRAY's element is a variable-length ARRAY[*]. */
  private refuseElementVla(
    decl: VarDeclaration,
    types: ReadonlyMap<string, TypeDeclaration>,
  ): boolean {
    const element = this.arrayElementVla(decl.type, types);
    if (element === undefined) return false;
    this.addError(
      `'${decl.names.join(", ").toUpperCase()}' is an ARRAY of '${element}', a variable-length ARRAY[*]: an element needs fixed bounds`,
      decl.type.sourceSpan?.startLine ?? decl.sourceSpan.startLine,
      decl.type.sourceSpan?.startCol ?? decl.sourceSpan.startCol,
      decl.type.sourceSpan?.file ?? decl.sourceSpan.file,
    );
    return true;
  }

  /** The TYPEs of `ast` and of its libraries, by upper-case name. */
  private typesWithLibraries(
    ast: CompilationUnit | undefined,
  ): Map<string, TypeDeclaration> {
    const types = new Map(
      (ast?.types ?? []).map((t) => [t.name.toUpperCase(), t]),
    );
    // A library ARRAY[*] TYPE (`TYPE T : ARRAY[*] OF INT`) is a variable-length
    // type a consumer's declarations must refuse too
    for (const sym of this.symbolTables.globalScope.getAllSymbols()) {
      if (sym.kind !== "type") continue;
      const upper = sym.name.toUpperCase();
      if (types.has(upper)) continue;
      const declaration = sym.declaration as TypeDeclaration | undefined;
      if (declaration !== undefined) types.set(upper, declaration);
    }
    return types;
  }

  /**
   * An ARRAY[*] has no size of its own, so it is only a parameter bound to
   * the caller's array (Ed. 3 6.5.3): a FUNCTION or METHOD VAR_INPUT,
   * VAR_OUTPUT or VAR_IN_OUT, or a FUNCTION_BLOCK VAR_IN_OUT. Anywhere else
   * (a global, a local, an FB or PROGRAM member, a STRUCT field) it is
   * refused. A UNION member is refused by union.ts; a VAR_EXTERNAL names a
   * global, which is refused.
   */
  private refuseVariableLengthStorage(ast: CompilationUnit): void {
    const types = this.typesWithLibraries(ast);
    const isVariableLength = (type: TypeReference): boolean =>
      this.isVariableLengthType(type, types);
    const refuse = (decl: VarDeclaration, where: string): void => {
      if (!isVariableLength(decl.type)) return;
      this.addError(
        `'${decl.names.join(", ").toUpperCase()}' is a variable-length ARRAY[*] ${where}: it needs fixed bounds there; ARRAY[*] is only a FUNCTION or METHOD VAR_INPUT, VAR_OUTPUT or VAR_IN_OUT, or a FUNCTION_BLOCK VAR_IN_OUT`,
        decl.type.sourceSpan?.startLine ?? decl.sourceSpan.startLine,
        decl.type.sourceSpan?.startCol ?? decl.sourceSpan.startCol,
        decl.type.sourceSpan?.file ?? decl.sourceSpan.file,
      );
    };
    // The views exist for 1 to 3 dimensions (iec_array.hpp)
    const rankOf = (type: TypeReference): number => {
      const inline = /^__VLA_(\d+)D_/.exec(type.name.toUpperCase());
      if (inline) return Number(inline[1]);
      const def = types.get(type.name.toUpperCase())?.definition;
      return def?.kind === "ArrayDefinition" &&
        def.dimensions.some((d) => d.isVariableLength)
        ? def.dimensions.length
        : 0;
    };
    const refuseRank = (decl: VarDeclaration): void => {
      const rank = rankOf(decl.type);
      if (rank <= 3) return;
      this.addError(
        `'${decl.names.join(", ").toUpperCase()}' is an ARRAY[*] of ${rank} dimensions: an ARRAY[*] parameter has at most 3`,
        decl.type.sourceSpan?.startLine ?? decl.sourceSpan.startLine,
        decl.type.sourceSpan?.startCol ?? decl.sourceSpan.startCol,
        decl.type.sourceSpan?.file ?? decl.sourceSpan.file,
      );
    };
    const blocks = (
      varBlocks: readonly VarBlock[],
      allowed: ReadonlySet<string>,
      where: string,
    ): void => {
      for (const block of varBlocks) {
        // A VAR_EXTERNAL names a global, which the global's own block refuses
        if (block.blockType !== "VAR_EXTERNAL") {
          for (const decl of block.declarations) {
            this.refuseElementVla(decl, types);
          }
        }
        if (
          allowed.has(block.blockType) ||
          block.blockType === "VAR_EXTERNAL"
        ) {
          if (allowed.has(block.blockType)) {
            for (const decl of block.declarations) refuseRank(decl);
          }
          continue;
        }
        for (const decl of block.declarations) {
          refuse(
            decl,
            `in a ${block.blockType}${where === "" ? "" : ` of ${where}`}`,
          );
        }
      }
    };
    const parameters = new Set(["VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT"]);
    const inOut = new Set(["VAR_IN_OUT"]);
    const none = new Set<string>();
    for (const prog of ast.programs) {
      blocks(prog.varBlocks, none, `PROGRAM ${prog.name.toUpperCase()}`);
      for (const m of prog.methods) {
        blocks(m.varBlocks, parameters, `METHOD ${m.name.toUpperCase()}`);
        this.checkMethodResultType(m, types);
      }
    }
    for (const func of ast.functions) {
      blocks(func.varBlocks, parameters, `FUNCTION ${func.name.toUpperCase()}`);
      if (func.returnType === undefined) continue;
      // A result is storage of its own: fixed bounds (inline or an ARRAY type)
      const resultElement = this.arrayElementVla(func.returnType, types);
      if (resultElement !== undefined) {
        const at = func.returnType.sourceSpan ?? func.sourceSpan;
        this.addError(
          `FUNCTION '${func.name.toUpperCase()}' returns an ARRAY of '${resultElement}', a variable-length ARRAY[*]: an element needs fixed bounds`,
          at.startLine,
          at.startCol,
          at.file,
        );
      } else if (isVariableLength(func.returnType)) {
        const at = func.returnType.sourceSpan ?? func.sourceSpan;
        this.addError(
          `FUNCTION '${func.name.toUpperCase()}' returns a variable-length ARRAY[*]: a result needs fixed bounds`,
          at.startLine,
          at.startCol,
          at.file,
        );
      } else if (
        func.returnType.arrayDimensions !== undefined &&
        !this.resultElementVlaRefused(func.returnType, types)
      ) {
        this.checkInlineArrayResult(func, func.returnType);
      }
    }
    for (const owner of [...ast.interfaces, ...ast.functionBlocks]) {
      for (const property of owner.properties) {
        const { type } = property;
        if (
          (type.referenceKind ?? "none") === "none" &&
          isInlineElementType(type.name) &&
          types.get(type.name.toUpperCase())?.definition.kind ===
            "ArrayDefinition"
        ) {
          this.checkInlineArrayResultOf(
            "PROPERTY",
            property.name,
            type,
            property.sourceSpan,
          );
        }
      }
    }
    for (const iface of ast.interfaces) {
      for (const m of iface.methods) {
        blocks(m.varBlocks, parameters, `METHOD ${m.name.toUpperCase()}`);
        this.checkMethodResultType(m, types);
      }
    }
    for (const fb of ast.functionBlocks) {
      blocks(fb.varBlocks, inOut, `FUNCTION_BLOCK ${fb.name.toUpperCase()}`);
      for (const m of fb.methods) {
        blocks(m.varBlocks, parameters, `METHOD ${m.name.toUpperCase()}`);
        this.checkMethodResultType(m, types);
      }
    }
    blocks(ast.globalVarBlocks, none, "");
    for (const config of ast.configurations) {
      const name = `CONFIGURATION ${config.name.toUpperCase()}`;
      for (const block of config.varBlocks) {
        blocks(
          [block],
          none,
          block.resourceName === undefined
            ? name
            : `RESOURCE ${block.resourceName.toUpperCase()} of ${name}`,
        );
      }
    }
    for (const t of ast.types) {
      if (t.definition.kind === "ArrayDefinition") {
        const element = this.isVariableLengthType(
          t.definition.elementType,
          types,
        )
          ? t.definition.elementType.name
          : undefined;
        if (
          element !== undefined &&
          types.get(element.toUpperCase())?.inlineElement === undefined
        ) {
          this.addError(
            `TYPE '${t.name}' is an ARRAY of '${element}', a variable-length ARRAY[*]: an element needs fixed bounds`,
            t.sourceSpan.startLine,
            t.sourceSpan.startCol,
            t.sourceSpan.file,
          );
        }
        continue;
      }
      if (t.definition.kind !== "StructDefinition" || t.definition.isUnion) {
        continue;
      }
      for (const field of ownFields(t.definition)) {
        if (this.refuseElementVla(field, types)) continue;
        refuse(field, `in STRUCT ${t.name.toUpperCase()}`);
      }
    }
  }

  /**
   * `FUNCTION F : ARRAY[..] OF T`: an inline ARRAY result, where the IEC
   * grammar names a type (Ed. 3, 6.6.2.2 and Annex A). Built as a result of
   * an ARRAY type of those bounds: a warning by default, an error under
   * --dialect iec-3 and --strict; accepted in every mode with the feature
   * inline_array_result.
   */
  private checkInlineArrayResult(
    func: FunctionDeclaration,
    returnType: TypeReference,
  ): void {
    this.checkInlineArrayResultOf(
      "FUNCTION",
      func.name,
      returnType,
      func.sourceSpan,
    );
  }

  /**
   * The result type of a METHOD: an inline ARRAY is checked as a FUNCTION's,
   * and a variable-length one is refused (a result needs fixed bounds).
   */
  private checkMethodResultType(
    method: MethodDeclaration,
    types: ReadonlyMap<string, TypeDeclaration>,
  ): void {
    const ret = method.returnType;
    if (ret === undefined) return;
    const element = this.arrayElementVla(ret, types);
    if (element !== undefined) {
      const at = ret.sourceSpan ?? method.sourceSpan;
      this.addError(
        `METHOD '${method.name.toUpperCase()}' returns an ARRAY of '${element}', a variable-length ARRAY[*]: an element needs fixed bounds`,
        at.startLine,
        at.startCol,
        at.file,
      );
      return;
    } else if (this.isVariableLengthType(ret, types)) {
      const at = ret.sourceSpan ?? method.sourceSpan;
      this.addError(
        `METHOD '${method.name.toUpperCase()}' returns a variable-length ARRAY[*]: a result needs fixed bounds`,
        at.startLine,
        at.startCol,
        at.file,
      );
      return;
    }
    if (
      ret.arrayDimensions !== undefined &&
      !this.resultElementVlaRefused(ret, types)
    ) {
      this.checkInlineArrayResultOf(
        "METHOD",
        method.name,
        ret,
        method.sourceSpan,
      );
    }
  }

  private checkInlineArrayResultOf(
    kind: "FUNCTION" | "METHOD" | "PROPERTY",
    name: string,
    ret: TypeReference,
    ownerSpan: SourceSpan,
  ): void {
    // A lowered REFERENCE TO ARRAY alias has its own refusal: not an inline
    // ARRAY the user wrote
    if (ret.misplacedReferenceArray === true) return;
    if (hasFeature(this.features, FEATURES.inline_array_result)) return;
    const at = ret.sourceSpan ?? ownerSpan;
    const message = `${kind} '${name.toUpperCase()}' has an inline ARRAY result type, which IEC 61131-3 does not allow: declare an ARRAY type and return that`;
    if (this.iec3Rules || this.options.strict === true) {
      this.addError(message, at.startLine, at.startCol, at.file);
    } else {
      this.addWarning(message, at.startLine, at.startCol, at.file);
    }
  }

  /**
   * The values an integer or bit-string type, or a subrange of one, holds;
   * null for another type, undefined for one that is not known here.
   */
  private integerBaseRange(
    base: TypeReference,
  ): { range: readonly [bigint, bigint]; subrange?: true } | null | undefined {
    const { name } = this.throughAliases(base);
    const upper = canonicalElementaryName(name.toUpperCase());
    const range = INTEGER_RANGES[upper];
    if (range !== undefined) return { range };
    if (
      isElementaryType(upper) ||
      this.symbolTables.lookupFunctionBlock(name) !== undefined
    ) {
      return null;
    }
    const type = this.symbolTables.lookupType(name)?.declaration;
    if (type === undefined) return undefined;
    const { definition, librarySubrange } = type;
    if (librarySubrange !== undefined) {
      const { low, high } = librarySubrange;
      return high === undefined
        ? undefined
        : { range: [BigInt(low), BigInt(high)], subrange: true };
    }
    if (definition.kind !== "SubrangeDefinition") return null;
    const low = exactIntegerValue(definition.lowerBound);
    const high = exactIntegerValue(definition.upperBound);
    return low === undefined || high === undefined
      ? undefined
      : { range: [low, high], subrange: true };
  }

  /** The type a value of `name` is stored as: an alias's, a subrange's or an enumeration's base; `name` for any other. */
  private storedType(name: string): string {
    let current = name;
    for (let depth = 0; depth < 32; depth++) {
      const def =
        this.symbolTables.lookupType(current)?.declaration?.definition;
      const next =
        def?.kind === "EnumDefinition"
          ? (def.baseType?.name ?? implicitEnumBaseName(def.members))
          : def?.kind === "SubrangeDefinition"
            ? def.baseType.name
            : def?.kind === "TypeReference" &&
                (def.referenceKind ?? "none") === "none" &&
                def.arrayDimensions === undefined
              ? def.name
              : undefined;
      if (next === undefined || next.toUpperCase() === current.toUpperCase()) {
        return depth === 0 ? name : canonicalElementaryName(current);
      }
      current = next;
    }
    return name;
  }

  /** A subrange is of an integer or bit-string type, or of a subrange, that holds its bounds. */
  private checkSubrangeBase(def: SubrangeDefinition): void {
    const at = this.throughAliases(def.baseType).sourceSpan;
    const refuse = (message: string): void =>
      this.addError(message, at.startLine, at.startCol, at.file);
    this.checkSubrangeOrder(def);
    const base = this.integerBaseRange(def.baseType);
    if (base === null) {
      refuse(`A subrange needs an integer type, not ${def.baseType.name}`);
    }
    if (!base) return;
    const [low, high] = base.range;
    for (const bound of [def.lowerBound, def.upperBound]) {
      const value = exactIntegerValue(bound);
      if (value !== undefined && (value < low || value > high)) {
        const range = base.subrange ? ` (${low}..${high})` : "";
        refuse(
          `The bound ${value} of a subrange is outside ${def.baseType.name}${range}`,
        );
        return;
      }
    }
  }

  /** An enumeration's values are stored in an integer, bit-string or character type. */
  private checkEnumBase(def: EnumDefinition): void {
    if (
      def.baseType === undefined ||
      this.integerBaseRange(def.baseType) !== null
    ) {
      return;
    }
    const { name } = this.throughAliases(def.baseType);
    if (/^W?CHAR$/i.test(name)) return;
    const at = def.baseType.sourceSpan;
    this.addError(
      `An enumeration needs an integer, bit string or character type for its values, not ${def.baseType.name}`,
      at.startLine,
      at.startCol,
      at.file,
    );
  }

  /**
   * `INT(4..1)` holds no value: an error, a warning in the default set, which
   * is the one with neither the iec-3 rules nor `inline_subranges`.
   */
  private checkSubrangeOrder(def: SubrangeDefinition): void {
    const low = exactIntegerValue(def.lowerBound);
    const high = exactIntegerValue(def.upperBound);
    if (low === undefined || high === undefined || high >= low) return;
    const at = def.upperBound.sourceSpan;
    const message = `The upper bound ${high} of a subrange is below its lower bound ${low}: it holds no value`;
    if (
      this.iec3Rules ||
      this.options.strict === true ||
      hasFeature(this.features, FEATURES.inline_subranges)
    ) {
      this.addError(message, at.startLine, at.startCol, at.file);
    } else {
      this.addWarning(message, at.startLine, at.startCol, at.file);
    }
  }

  /**
   * Validate type references within a type definition (struct fields, array elements, etc.).
   */
  private validateTypeDefinitionReferences(
    typeName: string,
    def: TypeDefinition,
  ): void {
    switch (def.kind) {
      case "StructDefinition":
        for (const field of ownFields(def)) {
          this.validateSingleTypeReference(
            field.type,
            `${def.isUnion ? "UNION" : "STRUCT"} '${typeName}'`,
          );
          this.requireAdrFeatureIn(field.initialValue);
        }
        break;
      case "ArrayDefinition":
        this.validateSingleTypeReference(
          def.elementType,
          `ARRAY type '${typeName}'`,
        );
        break;
      case "SubrangeDefinition":
        this.validateSingleTypeReference(
          def.baseType,
          `subrange type '${typeName}'`,
        );
        this.checkSubrangeBase(def);
        break;
      case "EnumDefinition":
        if (def.baseType) {
          this.validateSingleTypeReference(def.baseType, `ENUM '${typeName}'`);
          this.checkEnumBase(def);
        }
        break;
      case "TypeReference":
        // Type alias — validate the target type
        this.validateSingleTypeReference(def, `type alias '${typeName}'`);
        break;
    }
  }

  // =============================================================================
  // Undeclared Variable Validation
  // =============================================================================

  /**
   * Validate that all variable references in POU bodies refer to declared variables.
   */
  private validateUndeclaredVariables(ast: CompilationUnit): void {
    this.undeclaredUnit = ast;
    this.hasExternalCode = false;
    walkAST(ast, (node) => {
      if (node.kind === "ExternalCodePragma") this.hasExternalCode = true;
    });
    this.forEachPouBody(ast, (body, scope, ctx) =>
      this.walkStatementsForUndeclaredVars(body, scope, ctx),
    );
    if (hasFeature(this.features, FEATURES.fb_init))
      this.validateFbInitArgumentNames(ast);
    this.validateInitialValueNames(ast);
    this.validateSubrangeInitialValues(ast);
  }

  /**
   * A constant initial value outside its subrange is refused: a variable's,
   * a STRUCT field's, an ARRAY element's and a TYPE's own default. One inside
   * it is marked, so codegen checks only the rest at run time.
   */
  private validateSubrangeInitialValues(
    ast: CompilationUnit,
    /** A test file's nodes, whose names are not looked up here; the unit without them. */
    testNodes?: readonly ASTNode[],
    /** Lists statements and arguments store, checked instead of the initial values. */
    stored?: TypeChecker["storedLists"],
  ): void {
    const types = new Map(ast.types.map((t) => [t.name.toUpperCase(), t]));
    const typeOf = (upper: string): TypeDeclaration | undefined =>
      types.get(upper) ?? this.symbolTables.lookupType(upper)?.declaration;
    let scope: Scope | undefined;
    const reported = new Set<Expression>();
    const check = (
      value: Expression,
      typeName: string | undefined,
      owner: string,
    ): void => {
      if (reported.has(value)) return;
      const range = subrangeBounds(typeName, typeOf);
      if (range === undefined) return;
      const whole = foldIntegerConstant(value, scope, true);
      const v = whole ?? foldStoredConstant(value, scope);
      if (v === undefined) return;
      if (v >= range.lo && v <= range.hi) {
        // A REAL is still converted by its check
        if (whole !== undefined) value.withinSubrange = true;
        return;
      }
      // The start value of an empty subrange, which is reported itself
      if (range.hi < range.lo && v === range.lo) return;
      reported.add(value);
      this.addError(
        `The ${stored === undefined ? "initial value" : "value"} ${v} of '${owner}' is outside its subrange ${range.lo}..${range.hi}`,
        value.sourceSpan.startLine,
        value.sourceSpan.startCol,
        value.sourceSpan.file,
      );
    };
    /** The element type of an ARRAY, inline or a TYPE through aliases. */
    const elementOf = (type: AccessType): AccessType | undefined => {
      let at = type;
      for (let i = 0; i < 32; i++) {
        if ((at.referenceKind ?? "none") !== "none") return undefined;
        if (at.arrayDimensions !== undefined) {
          return at.elementTypeName === undefined ||
            at.elementReferenceChain !== undefined
            ? undefined
            : { name: at.elementTypeName, referenceKind: "none" };
        }
        const def = typeOf(at.name.toUpperCase())?.definition;
        if (def?.kind === "ArrayDefinition") return def.elementType;
        if (def?.kind !== "TypeReference") return undefined;
        at = def;
      }
      return undefined;
    };
    /** The declared type of `field` of a STRUCT or FUNCTION_BLOCK, of the sources or a library. */
    const fieldOf = (
      owner: string,
      field: string,
    ): TypeReference | undefined => {
      const own = resolveFieldDeclaration(owner, field, ast);
      if (own !== undefined) return own.type;
      const upper = field.toUpperCase();
      let name = owner;
      for (let i = 0; i < 32; i++) {
        const def = typeOf(name.toUpperCase())?.definition;
        if (def?.kind === "StructDefinition") {
          return def.fields.find((f) =>
            f.names.some((n) => n.toUpperCase() === upper),
          )?.type;
        }
        if (def?.kind !== "TypeReference") break;
        name = def.name;
      }
      const block = this.symbolTables.lookupFunctionBlock(name);
      if (block?.libraryName === undefined) return undefined;
      for (const fb of this.symbolTables.libraryFunctionBlockChain(block)) {
        const member = [...fb.inputs, ...fb.outputs, ...fb.locals].find(
          (m) => m.name.toUpperCase() === upper,
        );
        if (member !== undefined) return member.declaration?.type;
      }
      return undefined;
    };
    // Into STRUCT initialisers and ARRAY literals, nested ones included
    const checkValue = (
      written: Expression,
      type: AccessType,
      owner: string,
    ): void => {
      let value = written;
      while (value.kind === "ParenthesizedExpression") value = value.expression;
      if ((type.referenceKind ?? "none") !== "none") return;
      if (value.kind === "ArrayLiteralExpression") {
        const element = elementOf(type);
        const rows = value.elementsAreArrays !== true;
        for (const e of [
          ...value.elements,
          ...(value.fillRest !== undefined ? [value.fillRest] : []),
        ]) {
          // A nested literal of a multi-dimensional ARRAY has the same elements
          if (e.kind === "ArrayLiteralExpression" && rows) {
            checkValue(e, type, owner);
          } else if (element !== undefined) checkValue(e, element, owner);
        }
      } else if (value.kind === "StructInitializerExpression") {
        for (const el of value.elements) {
          const field = fieldOf(type.name, el.name);
          if (field !== undefined) {
            checkValue(el.value, field, `${owner}.${el.name}`);
          }
        }
      } else if (type.arrayDimensions === undefined) {
        check(written, type.name, owner);
      }
    };
    const seen = new Set<VarDeclaration>();
    const visit = (root: ASTNode, at: Scope | undefined): void => {
      scope = at;
      walkAST(root, (node) => {
        if (node.kind !== "VarDeclaration") return;
        const decl = node as VarDeclaration;
        if (seen.has(decl)) return;
        seen.add(decl);
        if (decl.initialValue !== undefined) {
          checkValue(decl.initialValue, decl.type, decl.names.join(", "));
        }
      });
    };
    const global = this.symbolTables.globalScope;
    if (stored !== undefined) {
      for (const { list, type, name, scope: at } of stored) {
        scope = at;
        checkValue(list, type, name);
      }
      return;
    }
    if (testNodes !== undefined) {
      for (const node of testNodes) visit(node, undefined);
      return;
    }
    scope = global;
    for (const type of ast.types) {
      if (type.defaultValue !== undefined) {
        checkValue(
          type.defaultValue,
          { name: type.name, referenceKind: "none" },
          type.name,
        );
      }
    }
    // Each POU's declarations with its scope, whose constants the values name
    for (const pou of [...ast.functionBlocks, ...ast.programs]) {
      const own =
        this.symbolTables.getFBScope(pou.name) ??
        this.symbolTables.getProgramScope(pou.name);
      for (const method of pou.methods) {
        visit(
          method,
          this.symbolTables.getMethodScope(pou.name, method.name) ?? own,
        );
      }
      visit(pou, own);
    }
    for (const fn of ast.functions) {
      visit(fn, this.symbolTables.getFunctionScope(fn.name));
    }
    const configured = this.buildConfigurationScope(global, ast);
    for (const config of ast.configurations) visit(config, configured);
    visit(ast, global);
  }

  /**
   * `value` names a file's global variable list (`LA.K`): kept as written
   * without the feature named_global_lists, a library's own name.
   */
  private namesGlobalList(value: Expression, ast: CompilationUnit): boolean {
    const lists = new Set(
      ast.globalVarBlocks.map((b) => b.globalListName?.toUpperCase()),
    );
    let found = false;
    walkAST(value, (node) => {
      if (node.kind !== "VariableExpression") return;
      const { name, fieldAccess } = node as VariableExpression;
      found ||= fieldAccess.length > 0 && lists.has(name.toUpperCase());
    });
    return found;
  }

  /**
   * The types whose own default no declaration starts from: only the type
   * itself can report it. An enumeration's is checked against its values.
   */
  private untakenTypeDefaults(ast: CompilationUnit): TypeDeclaration[] {
    const types = ast.types.filter(
      (t) =>
        t.defaultValue !== undefined &&
        t.defaultValue.kind !== "LiteralExpression" &&
        t.definition.kind !== "EnumDefinition",
    );
    if (types.length === 0) return types;
    const taken = new Set<Expression>();
    walkAST(ast, (node) => {
      if (node.kind !== "VarDeclaration") return;
      const value = (node as VarDeclaration).initialValue;
      if (value !== undefined) taken.add(value);
    });
    return types.filter((t) => !taken.has(t.defaultValue!));
  }

  /**
   * Initial values (`x : INT := zz;`) name only what their declaring scope
   * declares, inside structure initializers and array literals too. A STRUCT
   * field default that names a sibling field is not checked.
   */
  private validateInitialValueNames(ast: CompilationUnit): void {
    const check = (
      blocks: VarBlock[],
      scope: Scope | undefined,
      ctx: UndeclaredVarContext,
    ): void => {
      if (!scope) return;
      for (const block of blocks) {
        for (const decl of block.declarations) {
          if (decl.initialValue) {
            this.checkInitialValueNames(
              decl.initialValue,
              scope,
              ctx,
              ast,
              this.declaredTypeName(decl.type),
            );
          }
        }
      }
    };
    const global = this.symbolTables.globalScope;
    check(ast.globalVarBlocks, global, {});
    // The rest of a scalar TYPE's default is checked where a variable takes it
    const values = ast.types.flatMap((type) => {
      const def = type.definition;
      return [
        ...(type.defaultValue !== undefined ? [type.defaultValue] : []),
        ...(def.kind === "SubrangeDefinition"
          ? [def.lowerBound, def.upperBound]
          : []),
      ];
    });
    for (const value of values) {
      walkAST(value, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        const call = node as FunctionCallExpression;
        const kind = global.lookup(call.functionName)?.kind;
        if (
          (kind === "constant" || kind === "variable" || kind === "type") &&
          !this.namesFunction(call.functionName.toUpperCase())
        ) {
          this.refuseCallee(call, `a ${kind}`);
        }
      });
    }
    const configurationScope = this.buildConfigurationScope(global, ast);
    for (const type of this.untakenTypeDefaults(ast)) {
      if (this.namesGlobalList(type.defaultValue!, ast)) continue;
      this.checkInitialValueNames(
        type.defaultValue!,
        configurationScope,
        { typeDefault: true },
        ast,
        type.name,
      );
    }
    for (const config of ast.configurations) {
      check(config.varBlocks, configurationScope, {});
    }
    for (const prog of ast.programs) {
      const scope = this.symbolTables.getProgramScope(prog.name);
      check(prog.varBlocks, scope, { programName: prog.name });
      for (const method of prog.methods) {
        check(
          method.varBlocks,
          this.symbolTables.getMethodScope(prog.name, method.name) ?? scope,
          { programName: prog.name, methodName: method.name },
        );
      }
    }
    for (const func of ast.functions) {
      check(func.varBlocks, this.symbolTables.getFunctionScope(func.name), {
        functionName: func.name,
      });
    }
    for (const fb of ast.functionBlocks) {
      const scope = this.symbolTables.getFBScope(fb.name);
      check(fb.varBlocks, scope, { fbName: fb.name });
      for (const method of fb.methods) {
        check(
          method.varBlocks,
          this.symbolTables.getMethodScope(fb.name, method.name) ?? scope,
          { fbName: fb.name, methodName: method.name },
        );
      }
    }
    for (const type of ast.types) {
      if (type.definition.kind !== "StructDefinition") continue;
      const fields = new Set(
        type.definition.fields.flatMap((f) =>
          f.names.map((n) => n.toUpperCase()),
        ),
      );
      for (const field of type.definition.fields) {
        if (!field.initialValue) continue;
        // A field default sees no sibling field: `SIZEOF(T)` there is the type
        walkAST(field.initialValue, (node) => {
          if (node.kind === "FunctionCallExpression") {
            this.settleSizeofTypeOperand(
              node as FunctionCallExpression,
              global,
              {},
            );
          }
        });
        let namesSibling = false;
        walkAST(field.initialValue, (node) => {
          if (
            node.kind === "VariableExpression" &&
            (node as VariableExpression).namesType !== true &&
            fields.has((node as VariableExpression).name.toUpperCase())
          ) {
            namesSibling = true;
          }
        });
        if (!namesSibling) {
          this.checkInitialValueNames(
            field.initialValue,
            global,
            { typeDefault: true },
            ast,
            this.declaredTypeName(field.type),
          );
        }
      }
    }
    this.validateStructDefaultSizeofs(ast);
    this.validateGlobalSizeofs(ast);
  }

  /**
   * An integer `/` by the constant 0 faults when it runs: a warning, an error
   * under iec-3 and --strict. `MOD 0` gives 0 (Ed. 3 Table 29): a warning.
   * Only a literal divisor (`5 / 0`, `x MOD (-0)`) of an integer division.
   */
  private validateConstantZeroDivisors(roots: readonly ASTNode[]): void {
    const strict = this.iec3Rules || this.options.strict === true;
    const zero = (e: Expression): boolean => {
      while (e.kind === "ParenthesizedExpression") e = e.expression;
      const literal =
        e.kind === "UnaryExpression" && e.operator === "-" ? e.operand : e;
      return (
        literal.kind === "LiteralExpression" &&
        literal.literalType === "INT" &&
        evalIntConst(literal) === 0
      );
    };
    const integer = (t: IECType | undefined): boolean =>
      t?.typeKind === "elementary" &&
      (isTypeInCategory(t, "ANY_INT") || isTypeInCategory(t, "ANY_BIT"));
    const check = (e: BinaryExpression): void => {
      if (e.operator !== "/" && e.operator !== "MOD") return;
      if (!zero(e.right) || (e.resolvedType && !integer(e.resolvedType))) {
        return;
      }
      const span = e.right.sourceSpan;
      if (e.operator === "MOD") {
        this.addWarning(
          "MOD by the constant 0 always gives 0",
          span.startLine,
          span.startCol,
          span.file,
        );
      } else if (strict) {
        this.addError(
          "Division by the constant 0",
          span.startLine,
          span.startCol,
          span.file,
        );
      } else {
        this.addWarning(
          "Division by the constant 0; it faults when it runs",
          span.startLine,
          span.startCol,
          span.file,
        );
      }
    };
    walkRoots(roots, (node) => {
      if (node.kind === "BinaryExpression") check(node as BinaryExpression);
      // An enumeration's value never runs: refused where it is folded
      return node.kind !== "EnumMember";
    });
  }

  /**
   * A TYPE that names itself through aliases, or a STRUCT, ARRAY type,
   * FUNCTION_BLOCK or PROGRAM that holds itself by value (not through a POINTER TO or
   * REFERENCE TO), has no size: one error per cycle, at the first of its types
   * declared. A cycle of EXTENDS alone is refuseCircularExtends's.
   */
  private validateTypeContainmentCycles(ast: CompilationUnit): void {
    // A recovered declaration may carry an elementary name: no TYPE of its own
    const types = new Map(
      ast.types
        .filter((t) => ELEMENTARY_TYPES[t.name.toUpperCase()] === undefined)
        .map((t) => [t.name.toUpperCase(), t]),
    );
    const blocks = new Map(
      [...ast.functionBlocks, ...ast.programs]
        .filter((fb) => !types.has(fb.name.toUpperCase()))
        .map((fb) => [fb.name.toUpperCase(), fb]),
    );
    const declared = (
      name: string,
    ):
      | TypeDeclaration
      | FunctionBlockDeclaration
      | ProgramDeclaration
      | undefined => types.get(name) ?? blocks.get(name);
    const held = (type: {
      name: string;
      referenceKind?: string;
      elementTypeName?: string;
      elementReferenceChain?: readonly string[];
      arrayDimensions?: unknown;
    }): string | undefined => {
      if ((type.referenceKind ?? "none") !== "none") return undefined;
      if (type.arrayDimensions !== undefined) {
        return type.elementTypeName !== undefined &&
          (type.elementReferenceChain?.length ?? 0) === 0
          ? type.elementTypeName.toUpperCase()
          : undefined;
      }
      return type.name.toUpperCase();
    };
    const heldBy = (
      declarations: readonly VarDeclaration[],
    ): Array<{ type: string; via: string }> =>
      declarations.flatMap((d) => {
        const t = held(d.type);
        return t === undefined
          ? []
          : d.names.map((n) => ({ type: t, via: `.${n}` }));
      });
    /** The types a TYPE or block holds by value, with the field leading to each. */
    const holds = (name: string): Array<{ type: string; via: string }> => {
      const fb = blocks.get(name);
      if (fb !== undefined) {
        const members = (
          varBlocks: readonly VarBlock[],
          kinds: readonly string[],
        ): Array<{ type: string; via: string }> =>
          varBlocks
            // A VAR_STAT is no part of the instance
            .filter((b) => kinds.includes(b.blockType) && b.isStatic !== true)
            .flatMap((b) => heldBy(b.declarations));
        return [
          ...(fb.kind === "FunctionBlockDeclaration" && fb.extends !== undefined
            ? [{ type: fb.extends.toUpperCase(), via: " EXTENDS" }]
            : []),
          ...members(fb.varBlocks, [
            "VAR",
            "VAR_INPUT",
            "VAR_OUTPUT",
            "VAR_TEMP",
          ]),
          ...fb.methods.flatMap((m) =>
            members(m.varBlocks, ["VAR_INST"]).map((x) => ({
              type: x.type,
              via: `.${m.name}${x.via}`,
            })),
          ),
        ];
      }
      const def = types.get(name)?.definition;
      if (def === undefined) return [];
      switch (def.kind) {
        case "TypeReference": {
          const t = held(def);
          return t === undefined ? [] : [{ type: t, via: "" }];
        }
        case "ArrayDefinition": {
          const e = def.elementType;
          return (e.referenceKind ?? "none") === "none"
            ? [{ type: e.name.toUpperCase(), via: "[]" }]
            : [];
        }
        case "StructDefinition":
          return heldBy(def.fields);
        default:
          return [];
      }
    };
    /** Those an alias or ARRAY type is spelled with, behind a reference too; a STRUCT is named alone. */
    const spelledWith = (
      name: string,
    ): Array<{ type: string; via: string }> => {
      const def = types.get(name)?.definition;
      if (def?.kind !== "TypeReference" && def?.kind !== "ArrayDefinition") {
        return [];
      }
      const type = def.kind === "ArrayDefinition" ? def.elementType : def;
      return [
        { type: (type.elementTypeName ?? type.name).toUpperCase(), via: "" },
      ];
    };
    const reported = new Set<string>();
    const report = (
      edges: (name: string) => Array<{ type: string; via: string }>,
      message: (name: string, steps: string) => string,
    ): void => {
      const done = new Set<string>();
      // Depth-first: a type met again on the current path closes a cycle
      const path: Array<{ type: string; via: string }> = [];
      const onPath = new Set<string>();
      const visit = (name: string, via: string): void => {
        if (onPath.has(name)) {
          const from = path.findIndex((p) => p.type === name);
          const cycle = path.slice(from);
          if ([...cycle.slice(1), { via }].every((c) => c.via === " EXTENDS")) {
            return;
          }
          const key = [...cycle.map((c) => c.type)].sort().join(",");
          if (reported.has(key)) return;
          reported.add(key);
          const first = cycle
            .map((c) => declared(c.type)!)
            .sort(
              (a, b) =>
                a.sourceSpan.startLine - b.sourceSpan.startLine ||
                a.sourceSpan.startCol - b.sourceSpan.startCol,
            )[0]!;
          const steps = [...cycle.slice(1), { type: name, via }]
            .map(
              (c) =>
                `${c.via === "" ? " -> " : c.via === " EXTENDS" ? " EXTENDS " : c.via + " -> "}${declared(c.type)!.name}`,
            )
            .join("");
          const holder = declared(cycle[0]!.type)!.name;
          this.addError(
            message(holder, steps),
            first.sourceSpan.startLine,
            first.sourceSpan.startCol,
            first.sourceSpan.file,
          );
          return;
        }
        if (done.has(name) || declared(name) === undefined) return;
        onPath.add(name);
        path.push({ type: name, via });
        for (const next of edges(name)) visit(next.type, next.via);
        path.pop();
        onPath.delete(name);
        done.add(name);
      };
      for (const start of [...types.keys(), ...blocks.keys()]) visit(start, "");
    };
    report(holds, (name, steps) =>
      blocks.has(name.toUpperCase())
        ? `${blocks.get(name.toUpperCase())!.kind === "ProgramDeclaration" ? "PROGRAM" : "FUNCTION_BLOCK"} '${name}' holds an instance of itself (${name}${steps}); a block may refer to its own type only through REF_TO, POINTER TO, REFERENCE TO or an interface`
        : `TYPE '${name}' holds itself (${name}${steps}); a STRUCT or alias may refer to itself only through POINTER TO or REFERENCE TO`,
    );
    report(
      spelledWith,
      (name, steps) =>
        `TYPE '${name}' refers to nothing but itself (${name}${steps}); only a member of a STRUCT, UNION or FUNCTION_BLOCK may refer back to the type it is in`,
    );
  }

  /**
   * A STRUCT field default measures, with `SIZEOF(T)`, an elementary type or
   * a TYPE of this unit that is emitted before it: one holding no function
   * block, and not depending on the STRUCT itself.
   */
  private validateStructDefaultSizeofs(ast: CompilationUnit): void {
    const isFunctionBlock = (name: string): boolean =>
      this.symbolTables.lookupFunctionBlock(name) !== undefined ||
      this.symbolTables.lookupProgram(name) !== undefined;
    const lateTypes = typesHoldingFunctionBlocks(ast.types, isFunctionBlock);
    const typesByName = new Map(
      ast.types.map((t) => [t.name.toUpperCase(), t]),
    );
    const interfaces = new Set(
      ast.interfaces.flatMap((i) => [
        i.name.toUpperCase(),
        ...(i.aliases ?? []).map((alias) => alias.toUpperCase()),
      ]),
    );
    const registry = new TypeRegistry();
    registry.registerTypes(ast.types);
    const dependsOn = (from: string, target: string): boolean => {
      const seen = new Set<string>();
      const queue = [from];
      while (queue.length > 0) {
        const name = queue.pop()!;
        if (name === target) return true;
        if (seen.has(name)) continue;
        seen.add(name);
        const decl = typesByName.get(name);
        if (decl === undefined) continue;
        for (const dep of registry.getTypeDependencies(decl)) {
          queue.push(dep.toUpperCase());
        }
      }
      return false;
    };
    for (const type of ast.types) {
      if (type.definition.kind !== "StructDefinition") continue;
      for (const field of type.definition.fields) {
        if (!field.initialValue) continue;
        walkAST(field.initialValue, (node) => {
          if (
            node.kind !== "VariableExpression" ||
            (node as VariableExpression).namesType !== true
          ) {
            return;
          }
          const operand = node as VariableExpression;
          const upper = operand.name.toUpperCase();
          if (isElementaryType(upper)) return;
          const where = `SIZEOF(${operand.name}) in the default of STRUCT field '${field.names.join(", ")}'`;
          const span = operand.sourceSpan;
          if (interfaces.has(upper)) return;
          if (!typesByName.has(upper) || lateTypes.has(upper)) {
            this.refuseUnmeasuredType(where, span);
          } else if (dependsOn(upper, type.name.toUpperCase())) {
            this.addError(
              `${where}: '${operand.name}' needs '${type.name}' complete, so '${type.name}' cannot measure it`,
              span.startLine,
              span.startCol,
              span.file,
            );
          }
        });
      }
    }
  }

  /**
   * A global's initial value is emitted before the FUNCTION_BLOCK classes, as
   * a STRUCT default is: it measures an elementary type, an INTERFACE, or a
   * TYPE of this unit that holds no function block.
   */
  private validateGlobalSizeofs(ast: CompilationUnit): void {
    const isFunctionBlock = (name: string): boolean =>
      this.symbolTables.lookupFunctionBlock(name) !== undefined ||
      this.symbolTables.lookupProgram(name) !== undefined;
    const lateTypes = typesHoldingFunctionBlocks(ast.types, isFunctionBlock);
    // An INTERFACE is measured as its reference, which needs no class
    const unitTypes = new Set([
      ...ast.types.map((t) => t.name.toUpperCase()),
      ...ast.interfaces.flatMap((i) => [
        i.name.toUpperCase(),
        ...(i.aliases ?? []).map((alias) => alias.toUpperCase()),
      ]),
    ]);
    const blocks = [
      ...ast.globalVarBlocks,
      ...ast.configurations.flatMap((c) => c.varBlocks),
    ];
    for (const block of blocks) {
      for (const decl of block.declarations) {
        if (decl.initialValue === undefined) continue;
        walkAST(decl.initialValue, (node) => {
          if (
            node.kind !== "VariableExpression" ||
            (node as VariableExpression).namesType !== true
          ) {
            return;
          }
          const operand = node as VariableExpression;
          const upper = operand.name.toUpperCase();
          if (isElementaryType(upper)) return;
          if (!unitTypes.has(upper) || lateTypes.has(upper)) {
            this.refuseUnmeasuredType(
              `SIZEOF(${operand.name}) in the initial value of global '${decl.names.join(", ")}'`,
              operand.sourceSpan,
            );
          }
        });
      }
    }
  }

  /** Refuse a SIZEOF operand that is emitted before its type is complete. */
  private refuseUnmeasuredType(where: string, span: SourceSpan): void {
    this.addError(
      `${where}: only an elementary type, an INTERFACE, or a TYPE of this unit that holds no function block, can be measured there`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * `SIZEOF(T)` / `XSIZEOF(T)` whose operand names a type and no value in
   * scope (a variable, a member, inherited from any base, a property): mark
   * it, so the code generator measures the type. Returns whether it is marked.
   */
  private settleSizeofTypeOperand(
    expr: FunctionCallExpression,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): boolean {
    const fn = expr.functionName.toUpperCase();
    if (
      (fn !== "SIZEOF" && fn !== "XSIZEOF") ||
      expr.arguments.length !== 1 ||
      expr.instance !== undefined
    ) {
      return false;
    }
    const arg = expr.arguments[0]!.value;
    if (
      arg.kind !== "VariableExpression" ||
      arg.fieldAccess.length > 0 ||
      arg.subscripts.length > 0 ||
      arg.isDereference ||
      (arg.accessChain?.length ?? 0) > 0 ||
      arg.typedLiteral === true
    ) {
      return false;
    }
    if (arg.namesType === true) return true;
    const upper = arg.name.toUpperCase();
    const hit = scope.lookup(upper);
    if (
      hit !== undefined &&
      hit.kind !== "type" &&
      hit.kind !== "functionBlock" &&
      hit.kind !== "function" &&
      hit.kind !== "enumValue"
    ) {
      // In a library namespace-separated type/value pair, SIZEOF(T) measures
      // the library type; a source variable/member of the name still wins.
      const libraryTypeAndGlobal =
        hit.kind === "variable" &&
        hit === this.symbolTables.globalScope.lookup(upper) &&
        this.symbolTables.globalScope.definedByLibrary(upper) &&
        this.namesAType(upper);
      if (!libraryTypeAndGlobal) return false;
    }
    if (this.isContextName(upper, ctx)) return false;
    if (this.mayInheritLibraryMember(upper, ctx)) return false;
    if (this.declaresGlobal(upper)) return false;
    const platform = hasFeature(this.features, FEATURES.platform_types)
      ? platformTypeTarget(upper)
      : undefined;
    if (platform !== undefined && !this.namesAType(upper)) {
      // XINT, PVOID, ...: the type it stands for on this platform
      arg.name = platform;
    } else if (!this.namesAType(upper)) {
      return false;
    }
    if (upper === "__XWORD") this.requireAddressWord(arg.sourceSpan);
    arg.namesType = true;
    return true;
  }

  /**
   * A global of the unit has this name: a global variable list's or a
   * CONFIGURATION's, which share the name with a type in no single scope.
   */
  private declaresGlobal(upper: string): boolean {
    const unit = this.undeclaredUnit;
    if (unit === undefined) return false;
    const declares = (blocks: readonly VarBlock[]): boolean =>
      blocks.some((b) =>
        b.declarations.some((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        ),
      );
    return (
      declares(unit.globalVarBlocks) ||
      unit.configurations.some((c) => declares(c.varBlocks))
    );
  }

  /** A base in the enclosing FB's chain (of the unit or a library) declares a member `upper`. */
  private inheritsMember(upper: string, ctx: UndeclaredVarContext): boolean {
    const own =
      ctx.fbName !== undefined
        ? this.symbolTables.lookupFunctionBlock(ctx.fbName)
        : undefined;
    if (own === undefined) return false;
    const seen = new Set<FunctionBlockSymbol>([own]);
    let fb = this.symbolTables.lookupFunctionBlockBase(own);
    while (fb !== undefined && !seen.has(fb)) {
      seen.add(fb);
      const members =
        fb.libraryName !== undefined
          ? [
              ...fb.inputs,
              ...fb.outputs,
              ...fb.inouts,
              ...fb.locals,
              ...(fb.temps ?? []),
            ].map((m) => m.name)
          : fb.declaration.varBlocks.flatMap((b) =>
              b.declarations.flatMap((d) => d.names),
            );
      if (members.some((m) => m.toUpperCase() === upper)) return true;
      fb = this.symbolTables.lookupFunctionBlockBase(fb);
    }
    return false;
  }

  /**
   * A library FB in the enclosing FB's base chain has a member of this name,
   * or may have one: its archive does not list all of its members.
   */
  private mayInheritLibraryMember(
    upper: string,
    ctx: UndeclaredVarContext,
  ): boolean {
    const own =
      ctx.fbName === undefined
        ? undefined
        : this.symbolTables.lookupFunctionBlock(ctx.fbName);
    const seen = new Set<FunctionBlockSymbol>();
    let fb = own;
    while (fb !== undefined && !seen.has(fb)) {
      seen.add(fb);
      if (fb.libraryName !== undefined) {
        const members = [
          ...fb.inputs,
          ...fb.outputs,
          ...fb.inouts,
          ...fb.locals,
          ...(fb.temps ?? []),
        ];
        if (members.some((m) => m.name.toUpperCase() === upper)) return true;
        if (fb.libraryMethodNames === undefined) return true;
      }
      fb = this.symbolTables.lookupFunctionBlockBase(fb);
    }
    return false;
  }

  /** An elementary type, a TYPE, a FUNCTION_BLOCK or an INTERFACE (of the unit or a library). */
  private namesAType(upper: string): boolean {
    if (isElementaryType(upper)) return true;
    const kind = this.symbolTables.globalScope.lookupTypeLike(upper)?.kind;
    if (kind === "type" || kind === "functionBlock") return true;
    const unit = this.undeclaredUnit;
    const named = (
      list: readonly { name: string; aliases?: string[] }[],
    ): boolean =>
      list.some(
        (d) =>
          d.name.toUpperCase() === upper ||
          d.aliases?.some((alias) => alias.toUpperCase() === upper) === true,
      );
    return (
      unit !== undefined &&
      (named(unit.types) ||
        named(unit.functionBlocks) ||
        named(unit.interfaces))
    );
  }

  /**
   * Check one initial value's names; structure initializer element names are
   * not values. `typeName` is the type it initialises, which settles a bare
   * member of several enumerations.
   */
  private checkInitialValueNames(
    expr: Expression,
    scope: Scope,
    ctx: UndeclaredVarContext,
    ast: CompilationUnit,
    typeName: string | undefined,
  ): void {
    if (expr.kind === "StructInitializerExpression") {
      for (const el of expr.elements) {
        const field =
          typeName === undefined
            ? undefined
            : resolveFieldDeclaration(typeName, el.name, ast);
        this.checkInitialValueNames(
          el.value,
          scope,
          ctx,
          ast,
          field ? this.declaredTypeName(field.type) : undefined,
        );
      }
    } else if (expr.kind === "ArrayLiteralExpression") {
      const element =
        typeName === undefined
          ? undefined
          : resolveArrayElementType(typeName, ast);
      for (const el of expr.elements) {
        this.checkInitialValueNames(el, scope, ctx, ast, element);
      }
      if (expr.fillRest !== undefined) {
        this.checkInitialValueNames(expr.fillRest, scope, ctx, ast, element);
      }
    } else {
      this.settleEnumMember(expr, typeName, scope);
      this.checkExpressionForUndeclaredVars(expr, scope, ctx);
    }
  }

  /** settleEnumMember for a TYPE's default, inside its lists and structure initializers too. */
  private settleEnumMembers(
    expr: Expression,
    typeName: string | undefined,
    ast: CompilationUnit,
  ): void {
    if (typeName === undefined) return;
    if (expr.kind === "StructInitializerExpression") {
      for (const el of expr.elements) {
        const member = this.typeChecker.initializedMemberType(
          typeName,
          el.name,
        );
        if (member === undefined) continue;
        this.settleEnumMembers(el.value, this.declaredTypeName(member), ast);
      }
    } else if (expr.kind === "ArrayLiteralExpression") {
      // A row of a list keeps the element type
      const element = resolveArrayElementType(typeName, ast) ?? typeName;
      for (const el of expr.elements) this.settleEnumMembers(el, element, ast);
    } else {
      this.settleEnumMember(expr, typeName, this.symbolTables.globalScope);
    }
  }

  /** A declared type's name when it holds its value directly (no POINTER or reference). */
  private declaredTypeName(type: AccessType): string | undefined {
    if (type.referenceKind !== "none" || type.referenceChain !== undefined) {
      return undefined;
    }
    return type.arrayDimensions !== undefined &&
      type.elementTypeName !== undefined
      ? type.elementReferenceChain === undefined
        ? `__INLINE_ARRAY_${type.elementTypeName}`
        : undefined
      : type.name;
  }

  /**
   * The library enumeration `typeName` is (through aliases) when it has a
   * value `member` (upper-cased); undefined otherwise.
   */
  private libraryEnumOf(typeName: string, member: string): string | undefined {
    let current = typeName.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const sym = this.symbolTables.lookupType(current);
      if (!sym) return undefined;
      if (sym.resolvedType?.typeKind === "enum") {
        const type = sym.resolvedType as EnumType;
        const enumDecl = this.symbolTables.lookupType(type.name)?.declaration;
        if (
          reachedOnlyQualified(sym.declaration) ||
          reachedOnlyQualified(enumDecl)
        ) {
          return undefined;
        }
        return this.symbolTables.globalScope.definedByLibrary(type.name) &&
          type.values.some((v) => v.toUpperCase() === member)
          ? type.name
          : undefined;
      }
      const def = sym.declaration?.definition;
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        def.referenceKind !== "none" ||
        def.name.toUpperCase() === current
      ) {
        return undefined;
      }
      current = def.name.toUpperCase();
    }
    return undefined;
  }

  /**
   * Mark a bare member of several enumerations (`B` in `e : E1 := B`) with the
   * one `typeName` is (through aliases), so it is not ambiguous there.
   */
  private settleEnumMember(
    expr: Expression,
    typeName: string | undefined,
    scope: Scope,
  ): void {
    if (typeName === undefined || expr.kind !== "VariableExpression") return;
    if (
      expr.fieldAccess.length > 0 ||
      expr.subscripts.length > 0 ||
      (expr.accessChain?.length ?? 0) > 0 ||
      expr.isDereference
    ) {
      return;
    }
    const upper = expr.name.toUpperCase();
    const entry = this.enumMemberMap.get(upper);
    const hit = scope.lookup(upper);
    if (
      hit &&
      hit.kind !== "enumValue" &&
      // The value hides a FUNCTION of its name, but not in its own body
      (hit.kind !== "function" ||
        scope === this.symbolTables.getFunctionScope(upper))
    ) {
      return;
    }
    // A library enumeration's value the sources' own enumeration hides
    // (`c : LColor := Red` beside a user `Red`): the target's type names it
    const library = this.libraryEnumOf(typeName, upper);
    if (library !== undefined && entry?.typeName !== library) {
      expr.enumType = library;
      return;
    }
    if (entry?.typeName !== null || entry === undefined) return;
    let current = typeName.toUpperCase();
    for (let i = 0; i < 32; i++) {
      const sym = this.symbolTables.lookupType(current);
      if (!sym) return;
      const name = current;
      const owner = entry.conflictingTypes.find(
        (t) => t.toUpperCase() === name,
      );
      if (owner !== undefined) {
        expr.enumType = owner;
        return;
      }
      const def = sym.declaration?.definition;
      if (
        def?.kind !== "TypeReference" ||
        def.arrayDimensions !== undefined ||
        def.referenceKind !== "none"
      ) {
        return;
      }
      current = def.name.toUpperCase();
    }
  }

  /** The declared type of a plain variable assigned to (`e := ...`), if any. */
  private assignedTypeName(
    target: Expression,
    scope: Scope,
  ): string | undefined {
    if (
      target.kind !== "VariableExpression" ||
      target.fieldAccess.length > 0 ||
      target.subscripts.length > 0 ||
      (target.accessChain?.length ?? 0) > 0 ||
      target.isDereference
    ) {
      return undefined;
    }
    const sym = scope.lookup(target.name.toUpperCase());
    if (sym?.kind !== "variable") return undefined;
    const type = (sym.declaration as VarDeclaration | undefined)?.type;
    return type ? this.declaredTypeName(type) : undefined;
  }

  /** Init argument values (feature fb_init) name only what their declaring scope declares. */
  private validateFbInitArgumentNames(ast: CompilationUnit): void {
    const check = (
      blocks: VarBlock[],
      scope: Scope | undefined,
      ctx: UndeclaredVarContext,
    ): void => {
      if (!scope) return;
      for (const block of blocks) {
        for (const decl of block.declarations) {
          for (const arg of decl.fbInitArguments ?? []) {
            this.checkExpressionForUndeclaredVars(arg.value, scope, ctx);
          }
        }
      }
    };
    check(ast.globalVarBlocks, this.symbolTables.globalScope, {});
    for (const { definition } of ast.types) {
      if (definition.kind !== "StructDefinition") continue;
      for (const field of definition.fields) {
        for (const arg of field.fbInitArguments ?? []) {
          this.checkExpressionForUndeclaredVars(
            arg.value,
            this.symbolTables.globalScope,
            {},
          );
        }
      }
    }
    for (const prog of ast.programs) {
      check(prog.varBlocks, this.symbolTables.getProgramScope(prog.name), {});
    }
    const fbs = fbIndex(ast);
    const chainFbs = new FbInitPlan(
      ast,
      symbolTableFbInitLookup(this.symbolTables),
    ).chainFbs;
    for (const fb of ast.functionBlocks) {
      const fbScope = this.symbolTables.getFBScope(fb.name);
      if (!fbScope) continue;
      check(
        fb.varBlocks,
        fbInitArgumentScope(this.symbolTables, chainFbs, fb, fbScope),
        { fbName: fb.name },
      );
      this.warnFbInitMemberReads(fbs, fb);
    }
  }

  /**
   * Warn when a member's init argument reads a variable of its holder that
   * the holder's FB_init assigns directly: the member's FB_init runs first.
   * An input of the holder's FB_init shadows the variable; calls are not followed.
   */
  private warnFbInitMemberReads(
    fbs: ReadonlyMap<string, FunctionBlockDeclaration>,
    fb: FunctionBlockDeclaration,
  ): void {
    const assigned = fbInitAssignedNames(fbs, fb.name);
    if (assigned.size === 0) return;
    const inputs = new Set(
      fbInitInputs(fbs, fb.name).map((d) => (d.names[0] ?? "").toUpperCase()),
    );
    const members = new Set<string>();
    for (const owner of fbChain(fbs, fb.name)) {
      for (const block of owner.varBlocks) {
        for (const decl of block.declarations) {
          for (const n of decl.names) members.add(n.toUpperCase());
        }
      }
    }
    for (const block of fb.varBlocks) {
      for (const decl of block.declarations) {
        for (const arg of decl.fbInitArguments ?? []) {
          walkAST(arg.value, (node) => {
            if (node.kind !== "VariableExpression") return;
            const read = node as VariableExpression;
            const name = read.name.toUpperCase();
            if (inputs.has(name) || !members.has(name)) return;
            if (!assigned.has(name)) return;
            this.addWarning(
              `${decl.names[0] ?? ""}'s FB_init runs before ${fb.name}.FB_init, so '${name}' still has its initial value here`,
              read.sourceSpan.startLine,
              read.sourceSpan.startCol,
              read.sourceSpan.file,
            );
          });
        }
      }
    }
  }

  /**
   * Call `visit` with each POU body (program, function, FB, method, property
   * accessor), the scope its names resolve in and its context.
   */
  /** Visit the VAR blocks of the global scope, every POU and every method, with their scope. */
  private forEachVarBlocks(
    ast: CompilationUnit,
    visit: (
      blocks: VarBlock[],
      scope: Scope,
      ctx: UndeclaredVarContext,
    ) => void,
  ): void {
    visit(ast.globalVarBlocks, this.symbolTables.globalScope, {});
    for (const prog of ast.programs) {
      const scope = this.symbolTables.getProgramScope(prog.name);
      if (!scope) continue;
      visit(prog.varBlocks, scope, { programName: prog.name });
      for (const method of prog.methods) {
        visit(
          method.varBlocks,
          this.symbolTables.getMethodScope(prog.name, method.name) ?? scope,
          { programName: prog.name, methodName: method.name },
        );
      }
    }
    for (const func of ast.functions) {
      const scope = this.symbolTables.getFunctionScope(func.name);
      if (scope) visit(func.varBlocks, scope, { functionName: func.name });
    }
    for (const fb of ast.functionBlocks) {
      const scope = this.symbolTables.getFBScope(fb.name);
      if (!scope) continue;
      visit(fb.varBlocks, scope, { fbName: fb.name });
      for (const method of fb.methods) {
        visit(
          method.varBlocks,
          this.symbolTables.getMethodScope(fb.name, method.name) ?? scope,
          { fbName: fb.name, methodName: method.name },
        );
      }
    }
  }

  private forEachPouBody(
    ast: CompilationUnit,
    visit: (body: Statement[], scope: Scope, ctx: UndeclaredVarContext) => void,
  ): void {
    const valueless = (
      method: MethodDeclaration,
    ): Pick<UndeclaredVarContext, "valueless"> =>
      method.returnType !== undefined
        ? {}
        : { valueless: method.fromAction === true ? "ACTION" : "METHOD" };
    // Programs
    for (const prog of ast.programs) {
      const scope = this.symbolTables.getProgramScope(prog.name);
      if (scope) {
        visit(prog.body, scope, { programName: prog.name });
        for (const method of prog.methods) {
          const methodScope = this.symbolTables.getMethodScope(
            prog.name,
            method.name,
          );
          visit(method.body, methodScope ?? scope, {
            programName: prog.name,
            methodName: method.name,
            ...valueless(method),
          });
        }
      }
    }

    // Functions
    for (const func of ast.functions) {
      const scope = this.symbolTables.getFunctionScope(func.name);
      if (scope) {
        visit(func.body, scope, {
          functionName: func.name,
          ...(func.returnType === undefined ? { valueless: "FUNCTION" } : {}),
        });
      }
    }

    // Function blocks
    for (const fb of ast.functionBlocks) {
      const scope = this.symbolTables.getFBScope(fb.name);
      if (scope) {
        visit(fb.body, scope, {
          fbName: fb.name,
        });
        for (const method of fb.methods) {
          const methodScope = this.symbolTables.getMethodScope(
            fb.name,
            method.name,
          );
          visit(method.body, methodScope ?? scope, {
            fbName: fb.name,
            methodName: method.name,
            ...valueless(method),
          });
        }
        for (const prop of fb.properties) {
          if (prop.getter) {
            visit(prop.getter, scope, {
              fbName: fb.name,
              propertyName: prop.name,
            });
          }
          if (prop.setter) {
            visit(prop.setter, scope, {
              fbName: fb.name,
              propertyName: prop.name,
            });
          }
        }
      }
    }
  }

  /**
   * Walk statements checking for undeclared variable usage.
   */
  private walkStatementsForUndeclaredVars(
    stmts: Statement[],
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): void {
    const inLoop: UndeclaredVarContext = {
      ...ctx,
      loopDepth: (ctx.loopDepth ?? 0) + 1,
    };
    for (const stmt of stmts) {
      switch (stmt.kind) {
        case "ContinueStatement":
          if (ctx.checkContinue === true && (ctx.loopDepth ?? 0) === 0) {
            this.addError(
              "CONTINUE must be inside a FOR, WHILE or REPEAT loop",
              stmt.sourceSpan.startLine,
              stmt.sourceSpan.startCol,
              stmt.sourceSpan.file,
            );
          }
          break;
        case "AssignmentStatement":
          this.storedTargets.add(stmt.target);
          this.checkExpressionForUndeclaredVars(stmt.target, scope, ctx);
          this.settleEnumMember(
            stmt.value,
            this.assignedTypeName(stmt.target, scope),
            scope,
          );
          this.checkExpressionForUndeclaredVars(stmt.value, scope, ctx);
          break;
        case "RefAssignStatement":
          this.checkExpressionForUndeclaredVars(stmt.target, scope, ctx);
          this.checkExpressionForUndeclaredVars(stmt.source, scope, ctx);
          break;
        case "FunctionCallStatement":
          this.checkExpressionForUndeclaredVars(stmt.call, scope, ctx);
          break;
        case "DeleteStatement":
          this.checkExpressionForUndeclaredVars(stmt.pointer, scope, ctx);
          break;
        case "AssertCall":
          this.checkAssertCall(stmt, scope, ctx);
          break;
        case "AdvanceTimeStatement":
          this.checkExpressionForUndeclaredVars(stmt.duration, scope, ctx);
          break;
        case "MockFunctionStatement":
          this.checkExpressionForUndeclaredVars(stmt.returnValue, scope, ctx);
          break;
        case "MockVerifyCallCountStatement":
          this.validateMockedInstance(
            "MOCK_VERIFY_CALL_COUNT",
            stmt.instance,
            scope,
            ctx,
          );
          this.checkExpressionForUndeclaredVars(stmt.expectedCount, scope, ctx);
          break;
        case "MockFBStatement":
          this.validateMockedInstance("MOCK", stmt.instance, scope, ctx);
          break;
        case "MockVerifyCalledStatement":
          this.validateMockedInstance(
            "MOCK_VERIFY_CALLED",
            stmt.instance,
            scope,
            ctx,
          );
          break;
        case "ForStatement":
          if (!this.listRefused.has(stmt) && stmt.globalList === undefined) {
            this.checkNameDeclared(
              stmt.controlVariable,
              scope,
              ctx,
              stmt.sourceSpan,
            );
            this.refuseFunctionName(
              stmt.controlVariable,
              scope,
              ctx,
              stmt.sourceSpan,
            );
            this.refuseTypeName(
              stmt.controlVariable,
              scope,
              ctx,
              stmt.sourceSpan,
              true,
            );
          }
          this.checkExpressionForUndeclaredVars(stmt.start, scope, ctx);
          this.checkExpressionForUndeclaredVars(stmt.end, scope, ctx);
          if (stmt.step) {
            this.checkExpressionForUndeclaredVars(stmt.step, scope, ctx);
          }
          this.walkStatementsForUndeclaredVars(stmt.body, scope, inLoop);
          break;
        case "IfStatement":
          this.checkExpressionForUndeclaredVars(stmt.condition, scope, ctx);
          this.walkStatementsForUndeclaredVars(stmt.thenStatements, scope, ctx);
          for (const clause of stmt.elsifClauses) {
            this.checkExpressionForUndeclaredVars(clause.condition, scope, ctx);
            this.walkStatementsForUndeclaredVars(clause.statements, scope, ctx);
          }
          this.walkStatementsForUndeclaredVars(stmt.elseStatements, scope, ctx);
          break;
        case "WhileStatement":
          this.checkExpressionForUndeclaredVars(stmt.condition, scope, ctx);
          this.walkStatementsForUndeclaredVars(stmt.body, scope, inLoop);
          break;
        case "RepeatStatement":
          this.walkStatementsForUndeclaredVars(stmt.body, scope, inLoop);
          this.checkExpressionForUndeclaredVars(stmt.condition, scope, ctx);
          break;
        case "CaseStatement":
          this.checkExpressionForUndeclaredVars(stmt.selector, scope, ctx);
          for (const c of stmt.cases) {
            for (const label of c.labels) {
              this.checkExpressionForUndeclaredVars(label.start, scope, ctx);
              if (label.end) {
                this.checkExpressionForUndeclaredVars(label.end, scope, ctx);
              }
            }
            this.walkStatementsForUndeclaredVars(c.statements, scope, ctx);
          }
          this.walkStatementsForUndeclaredVars(stmt.elseStatements, scope, ctx);
          break;
      }
    }
  }

  /**
   * Recursively check an expression for undeclared variable usage.
   */
  /** `T.M` (not `T#M`) of a type T reported undefined: that error is the one to fix. */
  private qualifiesUndefinedType(expr: VariableExpression): boolean {
    return (
      expr.typedLiteral !== true &&
      (expr.fieldAccess.length > 0 || (expr.accessChain?.length ?? 0) > 0) &&
      this.undefinedTypes.has(expr.name.toUpperCase())
    );
  }

  private checkExpressionForUndeclaredVars(
    expr: Expression,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): void {
    switch (expr.kind) {
      case "VariableExpression":
        if (expr.enumType !== undefined) break;
        if (
          expr.libraryQualified !== undefined &&
          expr.globalList === undefined &&
          !this.hasExternalCode &&
          this.symbolTables.globalScope.lookup(expr.name.toUpperCase())
            ?.kind === "function" &&
          // Not the program's own FUNCTION of the C++ name of a library's global
          this.symbolTables.globalScope.definedByLibrary(expr.name)
        ) {
          const { startLine, startCol, file } = expr.sourceSpan;
          this.addError(
            `'${expr.name}' of library ${expr.libraryQualified} names a function; call it with '(...)'`,
            startLine,
            startCol,
            file,
          );
        }
        if (
          expr.globalList === undefined &&
          expr.libraryQualified === undefined &&
          !this.listRefused.has(expr) &&
          !this.qualifiesUndefinedType(expr)
        ) {
          this.checkNameDeclared(expr.name, scope, ctx, expr.sourceSpan, expr);
          this.refuseTempThroughThis(expr, ctx);
          this.refuseFunctionName(expr.name, scope, ctx, expr.sourceSpan);
          if (
            expr.namesType !== true &&
            expr.typedLiteral !== true &&
            !this.addressedOperands.has(expr) &&
            expr.fieldAccess.length === 0 &&
            expr.accessChain?.some((step) => step.kind === "field") !== true
          ) {
            this.refuseTypeName(
              expr.name,
              scope,
              ctx,
              expr.sourceSpan,
              this.storedTargets.has(expr),
            );
          }
        }
        // Reject member access on a type-level symbol (FB / program / type).
        // Resolves the bug where `RED_YELLOW_GREEN.GREENTIME := …` is
        // silently accepted by the analyzer but blows up at C++
        // compile time as `expected unqualified-id before '.' token`,
        // because strucpp's codegen emits the FB name as a struct
        // type, not a struct instance.  Locally-shadowed names (a
        // `VAR foo : Foo;` declaration of the same identifier) are
        // honoured because `scope.lookup` walks the chain — the
        // shadowing variable wins.
        this.checkInstanceAccess(expr, scope, ctx);
        if (expr.accessChain) {
          // accessChain is the authoritative ordered chain — walk its subscripts
          for (const step of expr.accessChain) {
            if (step.kind === "subscript") {
              for (const idx of step.indices) {
                this.checkExpressionForUndeclaredVars(idx, scope, ctx);
              }
            }
          }
        } else {
          // Legacy path: no accessChain, use subscripts directly
          for (const sub of expr.subscripts) {
            this.checkExpressionForUndeclaredVars(sub, scope, ctx);
          }
        }
        break;
      case "FunctionCallExpression":
        // For dotted names (fb.method), check only the object part
        if (expr.namespaceLibrary !== undefined) {
          // A library-namespace name, lowered or refused by that lowering
        } else if (this.listRefused.has(expr)) {
          // A global-list error reported the callee already
        } else if (expr.globalList !== undefined) {
          // `LIST.fb.M()`: the list access resolved the object already
        } else if (expr.functionName.includes(".")) {
          const objName = expr.functionName.substring(
            0,
            expr.functionName.indexOf("."),
          );
          this.checkNameDeclared(objName, scope, ctx, expr.sourceSpan);
          if (!expr.instance) {
            this.checkBlockTypeCall(
              expr.functionName,
              expr.sourceSpan,
              scope,
              ctx,
            );
            this.checkSelfQualifiedCall(expr, scope, ctx);
          }
        }
        // An FB instance reached through an expression (`units[0]()`) — check
        // the instance and its subscripts, which are ordinary variables.
        if (expr.instance) {
          this.checkExpressionForUndeclaredVars(expr.instance, scope, ctx);
        }
        if (
          expr.namespaceLibrary === undefined &&
          !this.listRefused.has(expr) &&
          !expr.functionName.includes(".") &&
          !expr.instance
        ) {
          this.checkCalleeDeclared(expr.functionName, scope, ctx, expr);
        }
        // `SIZEOF(T)` of a type: its operand is no variable to check
        if (this.settleSizeofTypeOperand(expr, scope, ctx)) break;
        for (const arg of expr.arguments) {
          // `ADR(F)`: the address of the FUNCTION F
          if (
            expr.functionName.toUpperCase() === "ADR" &&
            arg.value.kind === "VariableExpression" &&
            this.namesOnlyFunction(arg.value.name, scope, ctx)
          ) {
            continue;
          }
          this.checkOutputTarget(arg);
          if (arg.isOutput) this.storedTargets.add(arg.value);
          if (expr.functionName.toUpperCase() === "ADR") {
            this.markAddressed(arg.value);
          }
          this.checkExpressionForUndeclaredVars(arg.value, scope, ctx);
        }
        break;
      case "MethodCallExpression":
        if (
          expr.object.kind === "VariableExpression" &&
          expr.object.fieldAccess.length === 0 &&
          expr.object.subscripts.length === 0 &&
          !expr.object.isDereference &&
          this.checkBlockTypeCall(
            `${expr.object.name}.${expr.methodName}`,
            expr.sourceSpan,
            scope,
            ctx,
          )
        ) {
          break;
        }
        // `PRG_A.M()`: a PROGRAM is its one instance
        if (
          expr.object.kind !== "VariableExpression" ||
          scope.lookup(expr.object.name)?.kind !== "program"
        ) {
          this.checkExpressionForUndeclaredVars(expr.object, scope, ctx);
        }
        for (const arg of expr.arguments) {
          this.checkOutputTarget(arg);
          if (arg.isOutput) this.storedTargets.add(arg.value);
          this.checkExpressionForUndeclaredVars(arg.value, scope, ctx);
        }
        break;
      case "CallResultAccessExpression":
        this.checkExpressionForUndeclaredVars(expr.call, scope, ctx);
        for (const index of callResultIndices(expr)) {
          this.checkExpressionForUndeclaredVars(index, scope, ctx);
        }
        break;
      case "BinaryExpression": {
        const rights: Expression[] = [];
        let cur: Expression = expr;
        while (cur.kind === "BinaryExpression") {
          rights.push(cur.right);
          cur = cur.left;
        }
        this.checkExpressionForUndeclaredVars(cur, scope, ctx);
        for (let i = rights.length - 1; i >= 0; i--) {
          this.checkExpressionForUndeclaredVars(rights[i]!, scope, ctx);
        }
        break;
      }
      case "UnaryExpression":
        this.checkExpressionForUndeclaredVars(expr.operand, scope, ctx);
        break;
      case "ParenthesizedExpression":
        this.checkExpressionForUndeclaredVars(expr.expression, scope, ctx);
        break;
      case "RefExpression":
        this.markAddressed(expr.operand);
        this.checkExpressionForUndeclaredVars(expr.operand, scope, ctx);
        break;
      case "DrefExpression":
        this.checkExpressionForUndeclaredVars(expr.operand, scope, ctx);
        break;
      case "ArrayLiteralExpression":
        for (const elem of expr.elements) {
          this.checkExpressionForUndeclaredVars(elem, scope, ctx);
        }
        break;
      case "NewExpression":
        if (expr.arraySize) {
          this.checkExpressionForUndeclaredVars(expr.arraySize, scope, ctx);
        }
        for (const arg of expr.init?.fbInitArguments ?? []) {
          this.checkExpressionForUndeclaredVars(arg.value, scope, ctx);
        }
        break;
    }
  }

  /**
   * Reject `Type.member` patterns where `Type` is a type-level
   * symbol (function block, program, or user-defined TYPE) rather
   * than an instance.  In IEC 61131-3 a function block can only be
   * accessed through an instance variable — `VAR x : MyFB;` then
   * `x.member` — never via the FB name directly.  Strucpp's codegen
   * emits the FB name as a C++ struct type, so `MyFB.member` lands
   * in g++ as `expected unqualified-id before '.' token`; catching
   * it here lets the diagnostic point at the actual ST line.
   *
   * Locally-shadowed names (a `VAR foo : Foo;` declaration of the
   * same identifier) are honoured because `scope.lookup` walks the
   * chain — the shadowing variable wins and no error fires.
   *
   * `enumValue` symbols also live in the global scope (for
   * autocomplete) but they're values, not types; member access on
   * them is rejected by the type system elsewhere, so we skip them
   * here.
   */
  private checkInstanceAccess(
    expr: VariableExpression,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): void {
    const hasFieldAccess =
      expr.fieldAccess.length > 0 ||
      (expr.accessChain?.some((step) => step.kind === "field") ?? false);
    if (!hasFieldAccess) return;

    const sym = scope.lookup(expr.name);
    if (!sym) return; // undeclared — separate diagnostic from checkNameDeclared

    if (expr.typedLiteral) {
      if (sym.kind === "type" && sym.resolvedType?.typeKind === "enum") return;
      // `E#M` names the type E, also where a variable is named E.
      const type = this.symbolTables.lookupType(expr.name);
      if (type?.kind === "type" && type.resolvedType?.typeKind === "enum") {
        return;
      }
      // `x.E#M` with x no library namespace: x is the qualifier
      if (expr.fieldAccess.length > 1) {
        this.addError(
          `'${expr.fieldAccess[0]!}#${expr.fieldAccess[1]!}' is qualified by '${expr.name}', which is not a library namespace`,
          expr.sourceSpan.startLine,
          expr.sourceSpan.startCol,
          expr.sourceSpan.file,
        );
        return;
      }
      const member = expr.fieldAccess[0] ?? "";
      const hint = /^[0-9A-F_]+$/i.test(member)
        ? `; did you mean '16#${member}' or '${expr.name}#16#${member}'?`
        : ".";
      this.addError(
        `'${expr.name}#${member}' is not a valid literal: '${expr.name}' is not an enumeration${hint}`,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
      return;
    }

    // `E.M` is a vendor spelling of the enumeration value `E#M`; a hoisted
    // inline enumeration's value is the compiler's spelling, not the user's.
    if (sym.kind === "type" && sym.resolvedType?.typeKind === "enum") {
      if ((sym.declaration as TypeDeclaration | undefined)?.inline) return;
      const member =
        expr.fieldAccess[0] ??
        expr.accessChain?.find((step) => step.kind === "field")?.name ??
        "";
      this.requireEnumDotQualify(expr, member);
      return;
    }

    // `PRG_A.x` from another POU is validated by validateProgramAccess.
    if (sym.kind === "program" && this.reachedMemberNodes.has(expr)) return;

    // `MAIN.x` in a TEST, SETUP or TEARDOWN: any member of the program's one instance
    if (sym.kind === "program" && this.testInternalAccess) {
      const member =
        expr.accessChain?.[0]?.kind === "field"
          ? expr.accessChain[0].name
          : expr.fieldAccess[0];
      if (member === undefined) return;
      const found = programMember(sym.declaration, member);
      const span = expr.sourceSpan;
      if (found === undefined) {
        this.addError(
          `PROGRAM ${sym.declaration.name} has no variable '${member}'`,
          span.startLine,
          span.startCol,
          span.file,
        );
      } else if (found.blockType === "VAR_EXTERNAL") {
        this.addError(
          `'${member}' is a VAR_EXTERNAL of PROGRAM ${sym.declaration.name}; a test names the global itself`,
          span.startLine,
          span.startCol,
          span.file,
        );
      }
      return;
    }

    // `PRG_A.zz` inside PRG_A: its members were lowered, so this names none.
    if (
      sym.kind === "program" &&
      hasFeature(this.features, FEATURES.program_methods) &&
      ctx.programName?.toUpperCase() === expr.name.toUpperCase()
    ) {
      this.addError(
        `PROGRAM ${expr.name.toUpperCase()} has no variable '${expr.fieldAccess[0] ?? expr.accessChain?.find((s) => s.kind === "field")?.name ?? ""}'`,
        expr.sourceSpan.startLine,
        expr.sourceSpan.startCol,
        expr.sourceSpan.file,
      );
      return;
    }

    // An inherited member of the type's name: the member, not the type
    if (
      (sym.kind === "type" || sym.kind === "functionBlock") &&
      this.inheritsMember(expr.name.toUpperCase(), ctx)
    ) {
      const type = sym.kind === "type" ? sym.resolvedType : undefined;
      const names = expr.fieldAccess[0]?.toUpperCase();
      if (
        type?.typeKind !== "enum" ||
        !(type as EnumType).values.some((v) => v.toUpperCase() === names)
      ) {
        this.refuseInheritedPrivate(
          expr.name.toUpperCase(),
          ctx,
          expr.sourceSpan,
        );
      }
      return;
    }

    // A PROPERTY of the enclosing block hides a type of its name
    const member =
      expr.accessChain?.find((step) => step.kind === "field")?.name ??
      expr.fieldAccess[0];
    if (
      member !== undefined &&
      this.isFbProperty(expr.name.toUpperCase(), ctx, member)
    ) {
      return;
    }

    let noun: string | null = null;
    if (sym.kind === "functionBlock") noun = "function block";
    else if (sym.kind === "program") noun = "program";
    // Enum TYPEs intentionally allow `EnumType.Member` qualified
    // access — that's how the language disambiguates a member
    // shared between two enums.  Only flag non-enum type symbols
    // (STRUCT, ARRAY, SUBRANGE, …) where bare `.member` is
    // genuinely invalid.
    else if (sym.kind === "type" && sym.resolvedType?.typeKind !== "enum")
      noun = "type";
    if (noun === null) return;

    this.addError(
      `Cannot access members of ${noun} '${expr.name}' directly — declare a variable of type '${expr.name}' first.`,
      expr.sourceSpan.startLine,
      expr.sourceSpan.startCol,
      expr.sourceSpan.file,
    );
  }

  /**
   * A bare name in a derived block reaching a base's `VAR PRIVATE` variable
   * or PRIVATE property (Ed. 3 6.6.5.10: PRIVATE is not accessible to derived
   * blocks).
   */
  private refuseInheritedPrivate(
    upper: string,
    ctx: UndeclaredVarContext,
    span: { startLine: number; startCol: number; file?: string },
  ): void {
    const found = this.inheritedPrivate(upper, ctx);
    if (found === undefined) return;
    this.addError(
      found.kind === "variable"
        ? `'${upper}' is a PRIVATE variable of FUNCTION_BLOCK '${found.owner}'; only '${found.owner}' itself can access it`
        : `Cannot access PRIVATE property '${upper}' of '${found.owner}' from outside '${found.owner}'.`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /** The PRIVATE variable or property of a base that `upper` names in a derived block; undefined for any other name. */
  private inheritedPrivate(
    upper: string,
    ctx: UndeclaredVarContext,
  ): { kind: "variable" | "property"; owner: string } | undefined {
    if (ctx.fbName === undefined) return undefined;
    const own = this.symbolTables.lookupFunctionBlock(ctx.fbName);
    if (own === undefined) return undefined;
    if (this.symbolTables.getFBScope(ctx.fbName)?.lookupLocal(upper)) {
      return undefined;
    }
    if (
      declarationNamed(own.declaration.properties, upper) !== undefined ||
      declarationNamed(own.declaration.methods, upper) !== undefined
    ) {
      return undefined;
    }
    const visited = new Set<FunctionBlockSymbol>([own]);
    let sym = this.symbolTables.lookupFunctionBlockBase(own);
    while (sym !== undefined && !visited.has(sym)) {
      visited.add(sym);
      const block = sym.declaration.varBlocks.find((b) =>
        b.declarations.some((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        ),
      );
      const libMember = ownLibraryVariable(sym, upper);
      const declared = block !== undefined || libMember !== undefined;
      if (declared) {
        const priv =
          block?.blockType === "VAR" && block.access?.[0] === "PRIVATE"
            ? true
            : libMember?.access === "PRIVATE";
        return priv ? { kind: "variable", owner: sym.name } : undefined;
      }
      const prop = declarationNamed(sym.declaration.properties, upper);
      if (prop !== undefined) {
        return prop.visibility === "PRIVATE"
          ? { kind: "property", owner: sym.name }
          : undefined;
      }
      const method =
        declarationNamed(sym.declaration.methods, upper) ??
        declarationNamed(sym.libraryMethods?.(), upper);
      if (method !== undefined && method.visibility !== "PRIVATE") {
        return undefined;
      }
      sym = this.symbolTables.lookupFunctionBlockBase(sym);
    }
    return undefined;
  }

  /** Whether a PROPERTY declared `type` can be accessed as `.field`. */
  private propertyAllowsMember(type: TypeReference, field: string): boolean {
    const ast = this.undeclaredUnit;
    const fu = field.toUpperCase();
    let name = type.name;
    let kind: string = type.referenceKind ?? "none";
    const dims = type.arrayDimensions;
    for (let depth = 0; depth < 32; depth++) {
      if (dims !== undefined) return false;
      if (kind === "reference_to") {
        kind = "none";
      } else if (kind !== "none") {
        return false;
      }
      const upper = name.toUpperCase();
      const def: TypeDefinition | undefined =
        typeNamed(ast, upper)?.definition ??
        this.symbolTables.lookupType(upper)?.declaration?.definition;
      if (def?.kind === "StructDefinition") {
        return def.fields.some((f) =>
          f.names.some((n) => n.toUpperCase() === fu),
        );
      }
      if (def?.kind === "TypeReference") {
        if (def.arrayDimensions !== undefined) return false;
        kind = def.referenceKind ?? "none";
        name = def.name;
        continue;
      }
      if (def !== undefined) return false;
      {
        let fbDecl: FunctionBlockDeclaration | undefined = blockNamed(
          ast,
          upper,
        );
        let fbSym = this.symbolTables.lookupFunctionBlock(upper);
        if (fbDecl !== undefined || fbSym !== undefined) {
          const seen = new Set<string>();
          let current: string | undefined = upper;
          while (current !== undefined && !seen.has(current)) {
            seen.add(current);
            fbDecl = blockNamed(ast, current);
            fbSym = this.symbolTables.lookupFunctionBlock(current);
            if (
              fbDecl !== undefined &&
              (fbDecl.varBlocks.some((b) =>
                b.declarations.some((d) =>
                  d.names.some((n) => n.toUpperCase() === fu),
                ),
              ) ||
                declarationNamed(fbDecl.methods, fu) !== undefined ||
                declarationNamed(fbDecl.properties, fu) !== undefined)
            ) {
              return true;
            }
            if (
              fbSym !== undefined &&
              (declarationNamed(fbSym.declaration.properties, fu) !==
                undefined ||
                declarationNamed(fbSym.declaration.methods, fu) !== undefined ||
                [
                  ...fbSym.inputs,
                  ...fbSym.outputs,
                  ...fbSym.inouts,
                  ...fbSym.locals,
                  ...(fbSym.temps ?? []),
                ].some((v) => v.name.toUpperCase() === fu))
            ) {
              return true;
            }
            const next: string | undefined =
              fbDecl?.extends ?? fbSym?.declaration.extends;
            current = next?.toUpperCase();
          }
          return false;
        }
      }
      const iface = ast?.interfaces.find(
        (i) =>
          i.name.toUpperCase() === upper ||
          i.aliases?.some((alias) => alias.toUpperCase() === upper) === true,
      );
      if (iface !== undefined) {
        // Its own members and those of the interfaces it extends
        const pending = [iface];
        for (const i of pending) {
          if (
            declarationNamed(i.methods, fu) !== undefined ||
            declarationNamed(i.properties, fu) !== undefined
          ) {
            return true;
          }
          for (const base of i.extends ?? []) {
            const b = base.toUpperCase();
            const found = ast?.interfaces.find(
              (x) =>
                x.name.toUpperCase() === b ||
                x.aliases?.some((alias) => alias.toUpperCase() === b) === true,
            );
            if (found !== undefined && !pending.includes(found)) {
              pending.push(found);
            }
          }
        }
        return false;
      }
      if (ELEMENTARY_TYPES[upper] !== undefined) return false;
      const resolved = this.symbolTables.lookupType(upper)?.resolvedType;
      if (resolved?.typeKind === "struct") {
        const fields = (resolved as { fields?: Map<string, unknown> }).fields;
        if (fields !== undefined) {
          for (const fieldName of fields.keys()) {
            if (fieldName.toUpperCase() === fu) return true;
          }
          return false;
        }
      }
      if (resolved !== undefined && resolved.typeKind !== "struct") {
        return false;
      }
      // An unknown library type: assume the member exists
      return true;
    }
    return false;
  }

  /** True when `upper` names a PROPERTY of the enclosing FB or of a base with `field`. */
  private isFbProperty(
    upper: string,
    ctx: UndeclaredVarContext,
    field: string,
  ): boolean {
    if (ctx.fbName === undefined) return false;
    const found = this.symbolTables.lookupFunctionBlock(ctx.fbName);
    if (found === undefined) return false;
    let sym: FunctionBlockSymbol | undefined = found;
    const seen = new Set<FunctionBlockSymbol>();
    while (sym !== undefined && !seen.has(sym)) {
      seen.add(sym);
      if (
        sym.declaration.properties.some(
          (p) =>
            p.name.toUpperCase() === upper &&
            this.propertyAllowsMember(p.type, field),
        )
      ) {
        return true;
      }
      sym = this.symbolTables.lookupFunctionBlockBase(sym);
    }
    return false;
  }

  /**
   * The base type name of a variable's declared type, following TYPE alias
   * chains that may carry reference levels, and whether any level is a
   * POINTER TO or REF_TO (an uncallable pointer; REFERENCE TO stays callable).
   */
  private instanceTypeInfo(
    type: Pick<TypeReference, "name" | "referenceKind" | "referenceChain">,
  ): {
    base: string;
    pointerLike: boolean;
  } {
    let current = type;
    let base = type.name.toUpperCase();
    let pointerLike = false;
    for (let i = 0; i < 32; i++) {
      const kinds =
        current.referenceChain ??
        (current.referenceKind === undefined || current.referenceKind === "none"
          ? []
          : [current.referenceKind]);
      if (kinds.some((k) => k === "pointer_to" || k === "ref_to")) {
        pointerLike = true;
      }
      const def = this.symbolTables.lookupType(current.name)?.declaration
        ?.definition;
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        base = current.name.toUpperCase();
        break;
      }
      current = def;
      base = def.name.toUpperCase();
    }
    return { base, pointerLike };
  }

  /** True when the scope declares a FUNCTION REF or an own/inherited METHOD REF. */
  private hasRefCallable(ctx: UndeclaredVarContext): boolean {
    if (
      this.symbolTables.lookupFunction("REF") !== undefined ||
      this.symbolTables.libraryFunctionsNamed("REF").length > 0
    ) {
      return true;
    }
    const has = (methods: readonly { name: string }[] | undefined): boolean =>
      (methods ?? []).some((m) => m.name.toUpperCase() === "REF");
    if (ctx.programName !== undefined) {
      const prog = this.symbolTables.lookupProgram(ctx.programName);
      if (prog !== undefined && has(prog.declaration.methods)) {
        return true;
      }
    }
    const seen = new Set<string>();
    let fbName = ctx.fbName;
    while (fbName !== undefined && !seen.has(fbName.toUpperCase())) {
      seen.add(fbName.toUpperCase());
      const sym = this.symbolTables.lookupFunctionBlock(fbName);
      if (sym === undefined) break;
      if (has(sym.declaration.methods) || has(sym.libraryMethods?.())) {
        return true;
      }
      fbName = this.symbolTables.lookupFunctionBlockBase(sym)?.name;
    }
    return false;
  }

  /**
   * True when `upper` names, in the body `ctx` describes, an inherited FB
   * member (EXTENDS chain), the function/method/property return variable, or
   * THIS/SUPER inside an FB.
   */
  private isContextName(upper: string, ctx: UndeclaredVarContext): boolean {
    if (ctx.fbName) {
      const fbSym = this.symbolTables.lookupFunctionBlock(ctx.fbName);
      if (fbSym !== undefined) {
        // A PROPERTY of the block or of a base, read or written bare
        if (
          declarationNamed(fbSym.declaration.properties, upper) !== undefined
        ) {
          return true;
        }
        const visited = new Set<FunctionBlockSymbol>();
        let current: FunctionBlockSymbol | undefined = fbSym;
        while (current !== undefined && !visited.has(current)) {
          visited.add(current);
          const parent = this.symbolTables.lookupFunctionBlockBase(current);
          if (parent === undefined) break;
          const parentScope = this.symbolTables.getFBScope(parent.name);
          if (parentScope?.lookupLocal(upper)) return true;
          // A library block has no scope: its members are the symbol's lists
          if (
            parent.libraryName !== undefined &&
            [
              ...parent.inputs,
              ...parent.outputs,
              ...parent.inouts,
              ...parent.locals,
            ].some((v) => v.name.toUpperCase() === upper)
          ) {
            return true;
          }
          if (
            declarationNamed(parent.declaration.properties, upper) !== undefined
          ) {
            return true;
          }
          current = parent;
        }
      }
    }
    if (ctx.functionName && upper === ctx.functionName.toUpperCase()) {
      return true;
    }
    if (ctx.methodName && upper === ctx.methodName.toUpperCase()) return true;
    if (ctx.propertyName && upper === ctx.propertyName.toUpperCase()) {
      return true;
    }
    return (upper === "THIS" || upper === "SUPER") && ctx.fbName !== undefined;
  }

  /** Whether the enclosing PROGRAM or block, or a base, declares the METHOD or ACTION `upper`. */
  private declaresMethod(upper: string, ctx: UndeclaredVarContext): boolean {
    const has = (methods: Iterable<{ name: string }> | undefined): boolean =>
      [...(methods ?? [])].some((m) => m.name.toUpperCase() === upper);
    if (
      ctx.programName !== undefined &&
      has(this.symbolTables.lookupProgram(ctx.programName)?.declaration.methods)
    ) {
      return true;
    }
    const seen = new Set<FunctionBlockSymbol>();
    let fb =
      ctx.fbName === undefined
        ? undefined
        : this.symbolTables.lookupFunctionBlock(ctx.fbName);
    while (fb !== undefined && !seen.has(fb)) {
      seen.add(fb);
      if (has(fb.declaration.methods) || has(fb.libraryMethods?.())) {
        return true;
      }
      fb = this.symbolTables.lookupFunctionBlockBase(fb);
    }
    return false;
  }

  /**
   * A method (or action) of the enclosing PROGRAM, or of the enclosing
   * function block or one of its bases: callable bare. A library base
   * counts as having it.
   */
  private isOwnMethod(upper: string, ctx: UndeclaredVarContext): boolean {
    const has = (methods: readonly { name: string }[]): boolean =>
      declarationNamed(methods, upper) !== undefined;
    if (ctx.programName !== undefined) {
      const prog = this.symbolTables.lookupProgram(ctx.programName);
      if (prog !== undefined && has(prog.declaration.methods)) {
        return true;
      }
    }
    const seen = new Set<string>();
    let fbName = ctx.fbName;
    while (fbName !== undefined && !seen.has(fbName.toUpperCase())) {
      seen.add(fbName.toUpperCase());
      const fb = this.symbolTables.lookupFunctionBlock(fbName);
      if (fb?.declaration.functionsPastPrivate?.has(upper) === true) {
        return false;
      }
      // A library or unresolved block: its methods are not known here
      if (fb === undefined || fb.libraryName !== undefined) {
        return true;
      }
      if (has(fb.declaration.methods)) return true;
      fbName = fb.declaration.extends;
    }
    return false;
  }

  /** Whether `upper` is a PROPERTY of the block or its bases that no METHOD nearer to it hides. */
  private isOwnProperty(upper: string, ctx: UndeclaredVarContext): boolean {
    const seen = new Set<string>();
    let fbName = ctx.fbName;
    while (fbName !== undefined && !seen.has(fbName.toUpperCase())) {
      seen.add(fbName.toUpperCase());
      const fb = this.symbolTables.lookupFunctionBlock(fbName)?.declaration;
      if (fb === undefined) return false;
      if (declarationNamed(fb.properties, upper) !== undefined) return true;
      if (declarationNamed(fb.methods, upper) !== undefined) return false;
      fbName = fb.extends;
    }
    return false;
  }

  /**
   * `PRG_A.X()` inside PRG_A: X must be a method or action of PRG_A. A member
   * X is lowered to `X()` with program_methods and refused without it, as
   * `PRG_A.x` is; the C++ would name a member the program class lacks.
   */
  private checkSelfQualifiedCall(
    expr: FunctionCallExpression,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): void {
    const parts = expr.functionName.split(".");
    if (parts.length !== 2 || ctx.programName === undefined) return;
    const own = parts[0]!;
    if (own.toUpperCase() !== ctx.programName.toUpperCase()) return;
    const sym = scope.lookup(own);
    if (sym?.kind !== "program") return;
    const upper = parts[1]!.toUpperCase();
    const prog = sym.declaration;
    if (declarationNamed(prog.methods, upper) !== undefined) return;
    const span = expr.sourceSpan;
    const isMember = prog.varBlocks.some((b) =>
      b.declarations.some((d) =>
        d.names.some((n) => n.toUpperCase() === upper),
      ),
    );
    this.addError(
      isMember
        ? `Cannot access members of program '${own}' directly — declare a variable of type '${own}' first.`
        : `PROGRAM ${prog.name} has no method or action '${parts[1]!}'`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /** `FB_X.M()` on the block's type: a method runs on an instance. True when reported. */
  private checkBlockTypeCall(
    called: string,
    span: SourceSpan,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): boolean {
    const parts = called.split(".");
    if (parts.length < 2) return false;
    const name = parts[0]!;
    if (
      scope.lookup(name)?.kind !== "functionBlock" ||
      this.inheritsMember(name.toUpperCase(), ctx) ||
      this.isFbProperty(name.toUpperCase(), ctx, parts[1]!)
    ) {
      return false;
    }
    this.addError(
      `Cannot call '${parts.slice(1).join(".")}' of function block '${name}' directly — declare a variable of type '${name}' first.`,
      span.startLine,
      span.startCol,
      span.file,
    );
    return true;
  }

  /** Whether `upper` is also a function: `TIME()` beside the type TIME. */
  private namesFunction(upper: string): boolean {
    return (
      this.stdRegistry.isStandardFunction(upper) ||
      this.symbolTables.lookupFunction(upper) !== undefined ||
      // A FUNCTION_BLOCK of the same name hides the FUNCTION's symbol
      declarationNamed(this.undeclaredUnit?.functions, upper) !== undefined ||
      isRuntimeCallable(upper) ||
      TABLE35_FUNCTIONS.has(upper)
    );
  }

  /** `f(o => 5)`: an output is stored in a variable (ENO: checked with EN). */
  private checkOutputTarget(arg: Argument): void {
    if (!arg.isOutput || isEnoArgument(arg) || this.isLValue(arg.value)) return;
    // `o => f.I().P`: the SET of a returned interface's PROPERTY
    if (
      arg.value.kind === "CallResultAccessExpression" &&
      arg.value.reboundProperty !== undefined
    ) {
      return;
    }
    const span = arg.value.sourceSpan;
    this.addError(
      `'${arg.name ?? ""}' output must be bound to a variable`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /** Refuse a call of `what`, which is no function or block instance. */
  private refuseCallee(call: FunctionCallExpression, what: string): void {
    const span = call.sourceSpan;
    const reported = this.errors.some(
      (e) =>
        e.line === span.startLine &&
        e.column === span.startCol &&
        e.file === span.file,
    );
    if (reported) return;
    this.addError(
      `Cannot call '${call.functionName}': it is ${what}, not a function or function block instance`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * Error on a bare call whose name is no function, function block instance,
   * method, standard function or other declared callable in scope (C++
   * would see an undeclared name).
   */
  private checkCalleeDeclared(
    name: string,
    scope: Scope,
    ctx: UndeclaredVarContext,
    call: FunctionCallExpression,
  ): void {
    // Refused by the operator lowering already.
    if (refusedOperatorCalls.has(call)) return;
    const upper = name.toUpperCase();
    const hit = scope.lookup(upper);
    // The internal `LIST__NAME` of a qualified-only global is no name to call
    if (
      call.globalList === undefined &&
      this.qualifiedOnlyInternalNames.has(upper) &&
      hit === this.symbolTables.globalScope.lookupLocal(upper) &&
      !this.isOwnMethod(upper, ctx)
    ) {
      const span = call.sourceSpan;
      const reported = this.errors.some(
        (e) =>
          e.line === span.startLine &&
          e.column === span.startCol &&
          e.file === span.file,
      );
      if (reported) return;
      this.addError(
        `Undeclared function '${upper}'`,
        span.startLine,
        span.startCol,
        span.file,
      );
      return;
    }
    // `v()`: a base's PRIVATE instance, also beside a global `v` out of reach
    if (
      hit === undefined ||
      (hit.kind === "variable" &&
        call.globalList === undefined &&
        hit === this.symbolTables.globalScope.lookupLocal(upper))
    ) {
      this.refuseInheritedPrivate(upper, ctx, call.sourceSpan);
    }
    if (hit && hit.kind !== "enumValue") {
      if (hit.kind === "program") {
        call.bareInstance = true;
        return;
      }
      if (hit.kind === "variable") {
        const type = (hit.declaration as VarDeclaration | undefined)?.type;
        const info =
          type === undefined ? undefined : this.instanceTypeInfo(type);
        const typeName = info?.base;
        const typeSymbol =
          typeName === undefined
            ? undefined
            : (this.symbolTables.globalScope.lookupTypeLike(typeName) ??
              this.symbolTables.lookupFunctionBlock(typeName));
        const callable =
          type !== undefined &&
          info !== undefined &&
          type.arrayDimensions === undefined &&
          !info.pointerLike &&
          (typeSymbol?.kind === "functionBlock" ||
            typeSymbol?.kind === "program" ||
            this.symbolTables.lookupFunctionBlock(typeName ?? "") !==
              undefined);
        if (callable) {
          call.bareInstance = true;
          return;
        }
        // A scalar variable named Ref does not shadow FUNCTION Ref or the
        // REF operator diagnosis; other scalar variables keep the old silence.
        if (upper !== "REF") {
          if (ctx.typeDefault === true && !this.namesFunction(upper)) {
            this.refuseCallee(call, "a variable");
          }
          return;
        }
      } else if (hit.kind === "type" || hit.kind === "functionBlock") {
        // A block of the sources hides a runtime function of its name
        const hidesRuntime =
          hit.kind === "functionBlock" &&
          hit.libraryName === undefined &&
          isRuntimeCallable(upper) &&
          !this.stdRegistry.isStandardFunction(upper) &&
          declarationNamed(this.undeclaredUnit?.functions, upper) === undefined;
        if (
          (hidesRuntime || !this.namesFunction(upper)) &&
          !this.isContextName(upper, ctx) &&
          !this.isOwnMethod(upper, ctx)
        ) {
          this.refuseCallee(
            call,
            hit.kind === "type" ? "a type" : "a FUNCTION_BLOCK type",
          );
        }
        return;
      } else if (hit.kind !== "constant" || upper !== "REF") {
        if (
          hit.kind === "constant" &&
          ctx.typeDefault === true &&
          !this.namesFunction(upper)
        ) {
          this.refuseCallee(call, "a constant");
        }
        return;
      }
    }
    if (upper === "REF") {
      if (this.hasRefCallable(ctx)) return;
      const span = call.sourceSpan;
      call.invalidRef = true;
      this.addError(
        "REF() expects a variable, THIS, SUPER or a member as its operand",
        span.startLine,
        span.startCol,
        span.file,
      );
      return;
    }
    if (this.isOwnProperty(upper, ctx) && !this.namesFunction(upper)) {
      this.refuseCallee(call, "a PROPERTY");
      return;
    }
    if (this.isContextName(upper, ctx)) return;
    if (this.isOwnMethod(upper, ctx)) return;
    if (this.stdRegistry.isStandardFunction(upper)) return;
    if (this.symbolTables.lookupFunction(upper) !== undefined) return;
    if (isRuntimeCallable(upper)) return;
    if (upper === ANY_ARGUMENT_CALL) return;
    if (TABLE35_FUNCTIONS.has(upper)) return;
    // Inline C++ may declare the name (a macro, a lambda)
    if (this.hasExternalCode) return;
    if (this.refusePouOperator(upper, call.sourceSpan)) return;
    const span = call.sourceSpan;
    // A built-in operator of a dialect feature: refused while it is off.
    const op = vendorOperatorNamed(upper);
    if (op !== undefined) {
      this.requireFeature(vendorOperatorFeature(op), op, span);
      return;
    }
    this.addError(
      upper === "THIS" || upper === "SUPER"
        ? outsideBlockMessage(upper)
        : `Undeclared function '${upper}'`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /**
   * INDEXOF, and `__POUNAME`, `__POSITION` or `BITADR` left as a call: off,
   * they need the feature vendor_operators; on, a call that was not lowered
   * stands where the operator has no value.
   */
  private refusePouOperator(upper: string, span: SourceSpan): boolean {
    if (upper === "INDEXOF") {
      this.addError(
        "INDEXOF is not supported: use ADR(x) for the address of a variable or instance",
        span.startLine,
        span.startCol,
        span.file,
      );
      return true;
    }
    if (!POU_OPERATORS.has(upper)) return false;
    if (hasFeature(this.features, FEATURES.vendor_operators)) {
      this.addError(
        `${upper} has no value here`,
        span.startLine,
        span.startCol,
        span.file,
      );
    } else {
      this.requireFeature(FEATURES.vendor_operators, upper, span);
    }
    return true;
  }

  /** Whether `name` is a FUNCTION's here, and no variable's, member's or enumeration value's. */
  private namesOnlyFunction(
    name: string,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): boolean {
    const upper = name.toUpperCase();
    const hit = scope.lookup(upper);
    const isFunction =
      hit === undefined
        ? !OPERATOR_KEYWORD_NAMES.has(upper) &&
          this.stdRegistry.isStandardFunction(name)
        : hit.kind === "function";
    return (
      isFunction &&
      !this.symbolTables.globalScope.hidesLibraryGlobal(upper) &&
      !this.enumMemberMap.has(upper) &&
      !this.isContextName(upper, ctx) &&
      !this.isOwnMethod(upper, ctx)
    );
  }

  /** `x := F;`, `IF F THEN`, `F.a`: a FUNCTION's name has a value only when called. */
  private refuseFunctionName(
    name: string,
    scope: Scope,
    ctx: UndeclaredVarContext,
    span: { startLine: number; startCol: number; file?: string },
  ): void {
    if (this.hasExternalCode || !this.namesOnlyFunction(name, scope, ctx)) {
      return;
    }
    this.addError(
      `'${name}' names a function; call it with '${name}(...)'`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /** Whether `upper` can only name the POU being walked, which has no result. */
  private namesValuelessPou(
    upper: string,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): boolean {
    if (ctx.valueless === undefined) return false;
    const { functionName, methodName, ...outer } = ctx;
    if (upper !== (methodName ?? functionName)?.toUpperCase()) return false;
    const hit = scope.lookup(upper);
    return (
      (hit === undefined || hit.kind === "function") &&
      !this.enumMemberMap.has(upper) &&
      !this.isContextName(upper, outer)
    );
  }

  /** What refuseTypeName reported; any other error at its place says more. */
  private readonly typeNameErrors = new WeakSet<CompileError>();

  /** Operands of ADR, REF and MOCK, whose own check refuses the name of a type. */
  private addressedOperands = new WeakSet<Expression>();

  private markAddressed(operand: Expression): void {
    let inner = operand;
    while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
    this.addressedOperands.add(inner);
  }

  /** Expressions a statement or a call stores into, for the wording of refuseTypeName. */
  private storedTargets = new WeakSet<Expression>();

  /** `Kb := 1;`, `x := TO_INT(Al);`: the name of a type or PROGRAM is no variable. */
  private refuseTypeName(
    name: string,
    scope: Scope,
    ctx: UndeclaredVarContext,
    span: { startLine: number; startCol: number; file?: string },
    stored: boolean,
  ): void {
    const upper = name.toUpperCase();
    const hit = scope.lookup(upper);
    // The scope of a derived block does not hold its base's members
    if (
      (hit?.kind === "type" || hit?.kind === "functionBlock") &&
      hit === this.symbolTables.globalScope.lookup(upper) &&
      this.inheritedPrivate(upper, ctx)?.kind === "variable"
    ) {
      this.refuseInheritedPrivate(upper, ctx, span);
      return;
    }
    if (
      this.hasExternalCode ||
      hit === undefined ||
      (hit.kind !== "type" &&
        hit.kind !== "functionBlock" &&
        hit.kind !== "program") ||
      // An accessor's own scope holds its PROPERTY's result
      this.symbolTables.globalScope.lookup(upper) !== hit ||
      this.enumMemberMap.has(upper) ||
      this.declaresGlobal(upper) ||
      this.isContextName(upper, ctx) ||
      this.mayInheritLibraryMember(upper, ctx) ||
      this.isOwnMethod(upper, ctx)
    ) {
      return;
    }
    const kind =
      hit.kind === "type"
        ? "type"
        : hit.kind === "program"
          ? "PROGRAM"
          : "function block";
    this.addError(
      `'${name}' names a ${kind}, not a ${stored ? "variable" : "value"}`,
      span.startLine,
      span.startCol,
      span.file,
    );
    this.typeNameErrors.add(this.errors[this.errors.length - 1]!);
  }

  /** The block whose VAR_TEMP `upper` names in a METHOD or PROPERTY, which cannot reach it. */
  private blockTempOwner(
    upper: string,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): string | undefined {
    if (
      ctx.fbName === undefined ||
      ctx.valueless === "ACTION" ||
      (ctx.methodName === undefined && ctx.propertyName === undefined) ||
      ctx.methodName?.toUpperCase() === upper ||
      ctx.propertyName?.toUpperCase() === upper
    ) {
      return undefined;
    }
    // A local of the METHOD or accessor; an accessor may be walked in the block's own scope
    const local = scope.lookupLocal(upper);
    if (
      local !== undefined &&
      local !== this.symbolTables.getFBScope(ctx.fbName)?.lookupLocal(upper)
    ) {
      return undefined;
    }
    return this.tempDeclaredBy(upper, ctx.fbName);
  }

  private refuseBlockTemp(
    name: string,
    owner: string,
    span: { startLine: number; startCol: number; file?: string },
  ): void {
    this.addError(
      `'${name}' is a VAR_TEMP of FUNCTION_BLOCK '${owner}': only the block's body and its ACTIONs reach it, not a METHOD or PROPERTY`,
      span.startLine,
      span.startCol,
      span.file,
    );
  }

  /** `THIS^.u` and `SUPER^.u` of a VAR_TEMP in a METHOD or PROPERTY, as the bare `u` is refused. */
  private refuseTempThroughThis(
    expr: VariableExpression,
    ctx: UndeclaredVarContext,
  ): void {
    if (
      ctx.fbName === undefined ||
      ctx.valueless === "ACTION" ||
      (ctx.methodName === undefined && ctx.propertyName === undefined) ||
      !/^(THIS|SUPER)$/i.test(expr.name)
    ) {
      return;
    }
    const step = expr.accessChain?.find((s) => s.kind !== "dereference");
    const member =
      step === undefined
        ? expr.fieldAccess[0]
        : step.kind === "field"
          ? step.name
          : undefined;
    if (member === undefined) return;
    const owner = this.tempDeclaredBy(member.toUpperCase(), ctx.fbName);
    if (owner !== undefined)
      this.refuseBlockTemp(member, owner, expr.sourceSpan);
  }

  /** The block, `fbName` or a base of it, whose VAR_TEMP the member `upper` is. */
  private tempDeclaredBy(upper: string, fbName: string): string | undefined {
    const seen = new Set<FunctionBlockSymbol>();
    let sym = this.symbolTables.lookupFunctionBlock(fbName);
    while (sym !== undefined && !seen.has(sym)) {
      seen.add(sym);
      const block = sym.declaration.varBlocks.find((b) =>
        b.declarations.some((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        ),
      );
      if (block !== undefined) {
        return block.blockType === "VAR_TEMP" ? sym.name : undefined;
      }
      if (sym.temps?.some((v) => v.name.toUpperCase() === upper) === true) {
        return sym.name;
      }
      if (declarationNamed(sym.declaration.properties, upper) !== undefined) {
        return undefined;
      }
      sym = this.symbolTables.lookupFunctionBlockBase(sym);
    }
    return undefined;
  }

  /**
   * Check whether a name is declared in the current scope chain or context.
   */
  private checkNameDeclared(
    name: string,
    scope: Scope,
    ctx: UndeclaredVarContext,
    sourceSpan: { startLine: number; startCol: number; file?: string },
    expr?: VariableExpression,
  ): void {
    const upper = name.toUpperCase();
    if (this.namesValuelessPou(upper, scope, ctx)) {
      this.addError(
        `${ctx.valueless} '${name}' has no result: its name is no variable in its body`,
        sourceSpan.startLine,
        sourceSpan.startCol,
        sourceSpan.file,
      );
      return;
    }
    const tempOwner = this.blockTempOwner(upper, scope, ctx);
    if (tempOwner !== undefined) {
      this.refuseBlockTemp(name, tempOwner, sourceSpan);
      return;
    }
    if (this.qualifiedOnlyInternalNames.has(upper)) {
      const hit = scope.lookup(upper);
      const globalLocal = this.symbolTables.globalScope.lookupLocal(upper);
      if (hit === undefined || hit === globalLocal) {
        this.addError(
          `Undeclared variable '${name}'`,
          sourceSpan.startLine,
          sourceSpan.startCol,
          sourceSpan.file,
        );
        return;
      }
    }

    // 1. Scope chain lookup (local → parent → globalScope).
    //    `enumValue` hits are deliberately ignored here — the symbol
    //    table only carries them for autocomplete; the ambiguity-
    //    aware resolution path at step 6 (via `enumMemberMap`) is
    //    the source of truth for bare enum references.  Letting an
    //    enumValue match short-circuit here would swallow the
    //    "Ambiguous enum member" diagnostic.
    const scopeHit = scope.lookup(upper);
    if (
      scopeHit &&
      scopeHit.kind !== "enumValue" &&
      // A FUNCTION's bare name beside a value of the name is the value
      !(scopeHit.kind === "function" && this.enumMemberMap.has(upper))
    ) {
      // A base's member is nearer than a global, also one that is PRIVATE
      if (
        (scopeHit.kind === "variable" || scopeHit.kind === "constant") &&
        scopeHit === this.symbolTables.globalScope.lookupLocal(upper)
      ) {
        this.refuseInheritedPrivate(upper, ctx, sourceSpan);
      }
      return;
    }

    // 1b-4. Inherited FB members, return variables, THIS / SUPER
    if (
      this.isContextName(upper, ctx) &&
      // Past a base's PRIVATE member the name is the enumeration value
      !(
        this.enumMemberMap.has(upper) &&
        this.inheritedPrivate(upper, ctx) !== undefined
      )
    ) {
      this.refuseInheritedPrivate(upper, ctx, sourceSpan);
      return;
    }

    // 5. Standard functions (safety net); operator keywords are no names
    if (
      !OPERATOR_KEYWORD_NAMES.has(upper) &&
      this.stdRegistry.isStandardFunction(name)
    ) {
      return;
    }

    // 6. Enum member names (bare enum values like Stopped, Running, Manual)
    const enumEntry = this.enumMemberMap.get(upper);
    if (enumEntry) {
      if (enumEntry.typeName === null && expr?.defaultEnumType === undefined) {
        // Ambiguous — member exists in multiple enum types
        const types = enumEntry.conflictingTypes.join("' or '");
        this.addError(
          `Ambiguous enum member '${name}' — qualify as '${types}'`,
          sourceSpan.startLine,
          sourceSpan.startCol,
          sourceSpan.file,
        );
      }
      return;
    }

    // 7. Not found (a name the parser could not read is refused already)
    if (name === "") return;
    this.addError(
      upper === "THIS" || upper === "SUPER"
        ? outsideBlockMessage(upper)
        : name.startsWith("%")
          ? `The direct address ${name} is no variable here; only the body of a PROGRAM, FUNCTION or FUNCTION_BLOCK uses an address without a name`
          : `Undeclared variable '${name}'`,
      sourceSpan.startLine,
      sourceSpan.startCol,
      sourceSpan.file,
    );
  }

  // =============================================================================
  // Test File Analysis
  // =============================================================================

  /**
   * Analyze a parsed test file against source symbol tables.
   * Validates type references in var blocks and undeclared variable usage
   * in SETUP, TEARDOWN, and TEST bodies.
   */
  /** The dialect a test file was parsed under, for the profiles a refusal names. */
  private testFileDialect: ResolvedDialect | undefined;
  /** A TEST/SETUP/TEARDOWN body may reach same-project POUs' internal storage, as upstream does. */
  private testInternalAccess = false;
  /** The test file being analyzed, for names as written in its messages. */
  private testFileSource: { file: string; text: string } | undefined;

  analyzeTestFile(
    testFile: TestFile,
    sourceSymbolTables: SymbolTables,
    sourceAst?: CompilationUnit,
    libraries?: readonly StlibArchive[],
  ): { errors: CompileError[]; warnings: CompileError[] } {
    this.errors = [];
    this.warnings = [];
    this.testInternalAccess = true;
    this.testFileDialect = testFile.dialect;
    this.testFileSource =
      testFile.source !== undefined
        ? { file: testFile.fileName, text: testFile.source }
        : undefined;
    const testDeclaredNames: DeclaredName[] = [];
    varBlockNames(testFile.setup?.varBlocks ?? [], testDeclaredNames);
    for (const tc of testFile.testCases) {
      varBlockNames(tc.varBlocks, testDeclaredNames);
    }
    testDeclaredNames.push(...testInlineEnumerators(testFile));
    this.validateKeywordNameFeatureNames(testDeclaredNames);
    if (this.options.strict === true) {
      for (const { name, span } of testDeclaredNames) {
        this.refuseReservedName(name, span);
      }
    }
    this.symbolTables = sourceSymbolTables;
    this.qualifiedOnlyInternalNames.clear();
    for (const block of sourceAst?.globalVarBlocks ?? []) {
      if (block.qualifiedOnly !== true) continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          this.qualifiedOnlyInternalNames.add(name.toUpperCase());
        }
        for (const internal of Object.keys(decl.listRenames ?? {})) {
          this.qualifiedOnlyInternalNames.add(internal.toUpperCase());
        }
      }
    }
    sourceSymbolTables.defaultVarExternalAccess =
      this.defaultVarExternalAccess();
    sourceSymbolTables.getterTestFile = testFile;
    const sourceRef = declarationNamed(sourceAst?.functions, "REF");
    const symbolRef = sourceSymbolTables.lookupFunction("REF");
    const symbolCall =
      symbolRef !== undefined &&
      (symbolRef.parameters.length > 0
        ? symbolRef.parameters.filter((p) => p.isInput || p.isInOut).length ===
          1
        : parameterNames(symbolRef.declaration.varBlocks).length === 1);
    const libraryTestFunctions =
      sourceSymbolTables.libraryFunctionsNamed("REF") ?? [];
    const libraryTestCall = libraryTestFunctions.some(
      (fn) => fn.parameters.filter((p) => p.isInput || p.isInOut).length === 1,
    );
    const testGlobalCall =
      sourceRef !== undefined
        ? parameterNames(sourceRef.varBlocks).length === 1
        : symbolCall || libraryTestCall;
    if (testFile.setup !== undefined) {
      rewriteRefExpressions(testFile.setup.varBlocks, testGlobalCall);
      rewriteRefExpressions(testFile.setup.body, testGlobalCall);
    }
    if (testFile.teardown !== undefined) {
      rewriteRefExpressions(testFile.teardown.body, testGlobalCall);
    }
    for (const testCase of testFile.testCases) {
      rewriteRefExpressions(testCase.varBlocks, testGlobalCall);
      rewriteRefExpressions(testCase.body, testGlobalCall);
    }
    const anyRefused = !hasFeature(this.features, FEATURES.any_to_conversions);
    (anyRefused ? this.errors : this.warnings).push(
      ...lowerTestAnyConversions(testFile, {
        isFunction: (upper) =>
          sourceSymbolTables.lookupFunction(upper) !== undefined,
        ...(anyRefused
          ? {
              refusal: (construct: string): string =>
                this.featureMessage(FEATURES.any_to_conversions, construct),
            }
          : {}),
      }),
    );
    if (!hasFeature(this.features, FEATURES.bit_conversions_by_value)) {
      markTestFileBitConversions(testFile);
    }
    const resolvedLibraries =
      libraries ?? sourceSymbolTables.resolvedLibraries ?? [];
    const namespaceErrors = lowerTestFileLibraryNamespaces(
      testFile,
      sourceAst,
      resolvedLibraries,
      {
        enabled: hasFeature(this.features, FEATURES.library_namespaces),
        bundledForms: bundledForms(this.features),
        featureMessage: (construct) =>
          this.featureMessage(FEATURES.library_namespaces, construct),
        globalLists: {
          enabled: hasFeature(this.features, FEATURES.named_global_lists),
          featureMessage: (construct) =>
            this.featureMessage(FEATURES.named_global_lists, construct),
        },
        lowerWhenDisabled: true,
        compiled: sourceSymbolTables.clashRenames,
        renamedBefore: withRenamedOfDialects(new Map(), resolvedLibraries),
      },
    );
    this.errors.push(...namespaceErrors);
    const systemNameErrors = lowerTestFileSystemNames(
      testFile,
      sourceSymbolTables.lookupType(ANY_TYPE_NAME) !== undefined,
    );
    const parameterNameErrors = lowerTestFileParameterNames(
      testFile,
      sourceAst,
      hasFeature(this.features, FEATURES.standard_parameter_names)
        ? undefined
        : (construct): string =>
            this.featureMessage(FEATURES.standard_parameter_names, construct),
      this.warnings,
    );
    // The program's declarations have their C++ names by now
    if (sourceAst !== undefined) {
      renamePouReferencesInTests(sourceAst, [testFile]);
      settleTestInlineMembers(testFile, sourceAst, () =>
        libraryDeclarationsIn(sourceSymbolTables.globalScope),
      );
    }
    // `f.Prop(...)`, a REFERENCE TO property, runs through a variable as in a POU
    if (
      sourceAst !== undefined &&
      hasFeature(this.features, FEATURES.reference_to) &&
      hasFeature(this.features, FEATURES.ref_assign)
    ) {
      this.errors.push(
        ...lowerTestPropertyCalls(
          testFile,
          sourceAst,
          resolvedLibraries.map((l) => l.manifest),
        ),
      );
    }

    // Build enum member map from source symbol tables for bare enum resolution
    const enumDescriptors: LibraryEnumValues[] = [];
    for (const sym of sourceSymbolTables.globalScope.getAllSymbols()) {
      if (
        sym.kind === "type" &&
        sym.resolvedType?.typeKind === "enum" &&
        (sym.declaration as TypeDeclaration | undefined)?.inline?.owner ===
          undefined &&
        (sym.declaration as TypeDeclaration | undefined)?.qualifiedOnly !== true
      ) {
        const enumType = sym.resolvedType as EnumType;
        // An alias of an enumeration adds no values of its own
        if (enumType.name.toUpperCase() !== sym.name.toUpperCase()) continue;
        enumDescriptors.push({
          name: enumType.name,
          members: enumType.values,
          ...(sym.declaredName !== undefined
            ? { declaredName: sym.declaredName }
            : {}),
        });
      }
    }
    this.enumMemberMap = buildEnumMemberMap(
      firstLibraryValues(enumDescriptors),
    );

    // A platform type lowered by the test parser that the sources declare.
    restoreDeclaredPlatformTypes(testFile, (name) => {
      const kind = sourceSymbolTables.globalScope.lookupTypeLike(name)?.kind;
      return kind === "type" || kind === "functionBlock" || kind === "program";
    });
    // Operators lower here, where the source declarations that shadow them are known.
    if (hasFeature(testFile.dialect?.features, FEATURES.vendor_operators)) {
      this.errors.push(
        ...lowerTestPouOperators(
          testFile,
          testFile.fileName,
          // An enum member is no declaration a call reaches.
          (name) => {
            const kind = sourceSymbolTables.globalScope.lookup(name)?.kind;
            return kind !== undefined && kind !== "enumValue";
          },
        ),
      );
    }
    this.refuseTestAddressOperator(testFile, sourceSymbolTables);
    const typeScope = this.buildConfigurationScope(
      this.buildTestTypeScope(testFile),
      sourceAst,
    );

    // Validate type references in SETUP and TEST var blocks
    const sourceTypes = this.typesWithLibraries(sourceAst);
    if (testFile.setup) {
      this.validateTestVarBlocks(
        testFile.setup.varBlocks,
        "SETUP",
        sourceTypes,
      );
    }
    for (const tc of testFile.testCases) {
      this.validateTestVarBlocks(
        tc.varBlocks,
        `TEST '${tc.name}'`,
        sourceTypes,
      );
    }
    this.validateTestExternals(testFile, sourceAst, typeScope);
    const { setup, teardown, testCases } = testFile;
    this.validateCreatedTypes([
      ...[setup, ...testCases].flatMap((part) => part?.varBlocks ?? []),
      ...([setup, teardown, ...testCases].flatMap(
        (part) => part?.body ?? [],
      ) as ASTNode[]),
    ]);
    this.validateTestFbInitArguments(testFile, sourceAst);
    if (sourceAst !== undefined) {
      this.refuseTestAbstractInstances(testFile, sourceAst);
    }

    if (sourceAst !== undefined) {
      this.refuseNestedProgramArrays(testFile.inlineTypes ?? [], sourceAst);
    }
    this.mockTargetAst =
      sourceAst === undefined || testFile.inlineTypes === undefined
        ? sourceAst
        : {
            ...sourceAst,
            types: [...sourceAst.types, ...testFile.inlineTypes],
          };
    this.refusedMocks.clear();
    this.testSourceLines = testFile.source?.split(/\r\n|\r|\n/);

    // Build SETUP scope (parented to the test file's own types)
    const setupScope = this.buildTestScope(
      testFile.setup?.varBlocks ?? [],
      typeScope,
    );

    // `LIST.var` in SETUP, TEARDOWN and TEST bodies, as in a POU body
    if (sourceAst !== undefined) {
      this.resolveTestGlobalListAccess(testFile, sourceAst, setupScope);
    }
    for (const diagnostic of resolveTestFileArrayBounds(
      testFile,
      sourceAst,
      resolvedLibraries,
      {
        iec3: this.iec3Rules,
        strict: this.options.strict === true,
        globalConstants: sourceSymbolTables.globalConstants,
        symbolTables: sourceSymbolTables,
        features: this.features,
        namedGlobalLists: hasFeature(
          this.features,
          FEATURES.named_global_lists,
        ),
      },
    )) {
      if (diagnostic.severity === "warning") this.warnings.push(diagnostic);
      else this.errors.push(diagnostic);
    }

    if (sourceAst !== undefined) {
      this.settleTestNames(testFile, sourceAst);
    }

    this.constantAst = sourceAst;
    // A test file reaches an FB's internals
    this.constantCheckInternals = true;
    // Walk SETUP body
    if (testFile.setup) {
      this.checkTestInitialValueNames(
        testFile.setup.varBlocks,
        setupScope,
        sourceAst,
      );
      this.walkTestStatementsForUndeclaredVars(testFile.setup.body, setupScope);
      this.validateStatementsForConstantAssignment(
        testFile.setup.body,
        setupScope,
      );
      this.refuseConstantInstanceCalls(testFile.setup.body, setupScope);
      this.refuseTestConstantExternals(testFile.setup.varBlocks, sourceAst);
      this.checkTestMemberAccess(testFile.setup.body, setupScope, sourceAst);
    }

    // Walk TEARDOWN body (runs in setup context)
    if (testFile.teardown) {
      this.walkTestStatementsForUndeclaredVars(
        testFile.teardown.body,
        setupScope,
      );
      this.validateStatementsForConstantAssignment(
        testFile.teardown.body,
        setupScope,
      );
      this.refuseConstantInstanceCalls(testFile.teardown.body, setupScope);
      this.checkTestMemberAccess(
        testFile.teardown.body,
        setupScope,
        sourceAst,
        [],
        false,
      );
    }

    const testRoots = [
      ...(testFile.setup?.varBlocks ?? []),
      ...(testFile.setup?.body ?? []),
      ...(testFile.teardown?.body ?? []),
      ...testFile.testCases.flatMap((tc) => [...tc.varBlocks, ...tc.body]),
    ] as ASTNode[];
    // STRING literals (assertion messages included) hold Windows-1252 characters
    this.validateStringLiteralCharset(testRoots);
    this.validateStringLiteralNul(testRoots);
    // EN/ENO in SETUP, TEARDOWN and TEST bodies as in the sources
    this.validateEnEnoPlacement(testRoots);
    // The dialect's refusals of `__NEW`, `__DELETE` and the caret forms
    for (const root of [...testRoots, ...(testFile.inlineTypes ?? [])]) {
      walkAST(root, (node) => this.requireNodeFeatures(node));
    }
    // Under iec-3 itself: Ed. 3 identifier spelling and deprecation warnings
    if (this.iec3Rules) {
      const testLocator =
        testFile.source !== undefined
          ? sourceNameLocator(new Map([[testFile.fileName, testFile.source]]))
          : undefined;
      // A test VAR TRUNC (an FB instance) makes `TRUNC(...)` its call
      const testDeclaresTruncVar = [
        ...(testFile.setup?.varBlocks ?? []),
        ...testFile.testCases.flatMap((tc) => tc.varBlocks),
      ].some((b) =>
        b.declarations.some((d) =>
          d.names.some((n) => n.toUpperCase() === "TRUNC"),
        ),
      );
      this.errors.push(
        ...iec3VarBlockIdentifierErrors(
          [
            ...(testFile.setup?.varBlocks ?? []),
            ...testFile.testCases.flatMap((tc) => tc.varBlocks),
          ],
          testFile.inlineTypes,
          testLocator,
        ),
      );
      this.warnings.push(
        ...iec3Warnings(
          testRoots,
          () =>
            testDeclaresTruncVar ||
            (sourceAst !== undefined && declaresTrunc(sourceAst)),
          testLocator,
        ),
      );
    }
    // Under iec-3 or --strict: an underscore in a numeric literal stands between two digits
    if (this.iec3Rules || this.options.strict === true) {
      if (testFile.literalUnderscoreErrors !== undefined) {
        for (const e of testFile.literalUnderscoreErrors) {
          this.addError(e.message, e.line, e.column, e.file);
        }
      } else {
        // A TestFile built without the test parser: its expressions only
        for (const root of testRoots) {
          walkAST(root, (node) => {
            if (node.kind !== "LiteralExpression") return;
            const lit = node as LiteralExpression;
            if (
              lit.literalType === "STRING" ||
              lit.literalType === "WSTRING" ||
              !literalUnderscoreRefused(lit.rawValue)
            ) {
              return;
            }
            const at = node.sourceSpan;
            this.addError(
              literalUnderscoreMessage(lit.rawValue),
              at.startLine,
              at.startCol,
              at.file,
            );
          });
        }
      }
    }
    // TIME, DATE, TOD and DT literals fit their 32-bit types
    for (const root of testRoots) {
      walkAST(root, (node) => {
        if (node.kind !== "LiteralExpression") return;
        this.checkTemporalLiteral(node as LiteralExpression);
      });
    }

    // Argument counts of standard function calls, as in a POU's body
    this.callOwner = {};
    const setupBlocks = testFile.setup?.varBlocks ?? [];
    const setupVarTypes = this.buildVarTypeMap(setupBlocks);
    this.checkTestCallCounts(
      [
        ...setupBlocks,
        ...(testFile.setup?.body ?? []),
        ...(testFile.teardown?.body ?? []),
      ],
      setupVarTypes,
    );
    for (const tc of testFile.testCases) {
      const varTypes = new Map(setupVarTypes);
      for (const [k, v] of this.buildVarTypeMap(tc.varBlocks)) {
        varTypes.set(k, v);
      }
      this.checkTestCallCounts([...tc.varBlocks, ...tc.body], varTypes);
    }

    // Walk each TEST body with scope = SETUP vars + TEST-local vars
    for (const tc of testFile.testCases) {
      const testScope = this.buildTestScope(tc.varBlocks, setupScope);
      this.checkTestInitialValueNames(tc.varBlocks, testScope, sourceAst);
      this.walkTestStatementsForUndeclaredVars(tc.body, testScope);
      // A CONSTANT global, of a list or a CONFIGURATION, is not written
      this.validateStatementsForConstantAssignment(tc.body, testScope);
      this.refuseConstantInstanceCalls(tc.body, testScope);
      this.refuseTestConstantExternals(tc.varBlocks, sourceAst);
      this.checkTestMemberAccess(
        tc.body,
        testScope,
        sourceAst,
        testFile.setup?.body ?? [],
      );
      this.checkTestOutputBindings(tc.body, testScope, sourceAst);
      this.checkTestAddressStores(tc.varBlocks, tc.body, testScope, sourceAst);
      this.completeTestLists(tc.varBlocks, testScope, testFile, sourceAst);
      this.checkTestStructComparisons(
        [...tc.varBlocks, ...tc.body],
        testScope,
        sourceAst,
      );
      this.checkTestStatementOperands(tc.body, testScope, sourceAst);
      this.errors.push(
        ...testAnyInputErrors(
          tc.body,
          testScope,
          sourceAst,
          this.testAnyWrapper(testScope, sourceAst, testFile),
          this.symbolTables,
        ),
      );
    }
    this.errors.push(
      ...testAnyInputErrors(
        [...(testFile.setup?.body ?? []), ...(testFile.teardown?.body ?? [])],
        setupScope,
        sourceAst,
        this.testAnyWrapper(setupScope, sourceAst, testFile),
        this.symbolTables,
      ),
    );
    this.checkTestStatementOperands(
      [...(testFile.setup?.body ?? []), ...(testFile.teardown?.body ?? [])],
      setupScope,
      sourceAst,
    );
    if (testFile.setup) {
      this.checkTestStructComparisons(
        [
          ...testFile.setup.varBlocks,
          ...testFile.setup.body,
          ...(testFile.teardown?.body ?? []),
        ],
        setupScope,
        sourceAst,
      );
    }
    if (testFile.setup) {
      this.checkTestOutputBindings(
        [...testFile.setup.body, ...(testFile.teardown?.body ?? [])],
        setupScope,
        sourceAst,
      );
      this.checkTestAddressStores(
        testFile.setup.varBlocks,
        [...testFile.setup.body, ...(testFile.teardown?.body ?? [])],
        setupScope,
        sourceAst,
      );
      this.completeTestLists(
        testFile.setup.varBlocks,
        setupScope,
        testFile,
        sourceAst,
      );
    }

    if (sourceAst !== undefined) {
      const places = new Set(
        [...this.errors, ...systemNameErrors].flatMap((e) => {
          const call = hiddenCallOf(e);
          return call === undefined ? [placeOf(e)] : [placeOf(e), call];
        }),
      );
      this.checkTestBodies(testFile, typeScope, sourceAst, places);
    }

    this.testTypeNames.clear();
    // A system name refused above stands in for the errors reported at it
    const at = (e: CompileError): string => `${e.file}:${e.line}:${e.column}`;
    const refused = new Set(systemNameErrors.map(at));
    const seen = new Set<string>();
    const errors = [
      ...systemNameErrors,
      ...parameterNameErrors,
      ...this.errors.filter(
        (e) =>
          !refused.has(at(e)) &&
          (this.refusedMocks.get(at(e)) ?? e.message) === e.message,
      ),
    ].filter((e) => {
      const key = `${e.file ?? ""}:${e.line}:${e.column}:${e.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    sourceSymbolTables.getterTestFile = undefined;
    this.displayGlobalListNames(errors);
    this.displayGlobalListNames(this.warnings);
    return {
      errors,
      warnings: [...this.warnings],
    };
  }

  /** The type `name` is through aliases, one of them perhaps a REFERENCE TO; upper case. */
  private referencedElementary(name: string, dereferenced = false): string {
    let upper = name.toUpperCase();
    let referenced = false;
    for (let depth = 0; depth < 32; depth++) {
      const def = this.symbolTables.lookupType(upper)?.declaration?.definition;
      // A subrange has the bits of its base
      if (def?.kind === "SubrangeDefinition") {
        upper = def.baseType.name.toUpperCase();
        continue;
      }
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        break;
      }
      const kind = def.referenceKind ?? "none";
      if (
        kind !== "none" &&
        (!(
          kind === "reference_to" ||
          (dereferenced && (kind === "pointer_to" || kind === "ref_to"))
        ) ||
          referenced ||
          (def.referenceChain?.length ?? 1) !== 1)
      ) {
        break;
      }
      referenced ||= kind !== "none";
      const next = def.name.toUpperCase();
      if (next === upper) break;
      upper = next;
    }
    return upper;
  }

  /** Whether `name` is a POU, a type, an enumeration value or another global name. */
  private namesGlobally(name: string): boolean {
    const upper = name.toUpperCase();
    return (
      this.symbolTables.globalScope.lookupLocal(upper) !== undefined ||
      this.symbolTables.lookupFunction(upper) !== undefined ||
      this.symbolTables.lookupType(upper) !== undefined ||
      this.enumMemberMap.has(upper)
    );
  }

  /**
   * Rewrite `LIST.var` in a test file's bodies and initial values to the
   * global it reaches, with the lists of its sources. A test variable that
   * hides the global leaves `LIST.var` unreachable (an error).
   */
  private resolveTestGlobalListAccess(
    testFile: TestFile,
    sourceAst: CompilationUnit,
    setupScope: Scope,
  ): void {
    const lists = recoverGlobalLists(sourceAst);
    if (lists.lists.size === 0) return;
    for (const list of lists.lists.values()) {
      for (const [upper, declared] of list.variables) {
        if (declared.toUpperCase() !== upper) {
          this.globalListDisplayNames.set(declared, `${list.name}.${upper}`);
        }
      }
    }
    const enabled = hasFeature(this.features, FEATURES.named_global_lists);
    const resolver = new GlobalListResolver(
      lists,
      enabled,
      (d) => this.reportGlobalList(d),
      hasFeature(this.features, FEATURES.global_scope_operator),
    );
    // A refused access is not reported again as undeclared.
    this.listRefused = resolver.refused;
    const globalScope = this.symbolTables.globalScope;
    const listScope = (scope: Scope): GlobalListScope => ({
      resolvesOtherwise: (name): boolean => {
        const upper = name.toUpperCase();
        if (lists.enumValues.has(upper)) {
          const hit = scope.lookup(upper);
          return hit !== undefined && hit !== globalScope.lookup(upper);
        }
        return (
          scope.lookup(upper) !== undefined ||
          this.stdRegistry.isStandardFunction(name) ||
          this.enumMemberMap.has(upper)
        );
      },
      hidesGlobal: (name): boolean =>
        scope.lookup(name.toUpperCase()) !==
        globalScope.lookup(name.toUpperCase()),
      isGlobal: (name): boolean => {
        const kind = globalScope.lookupLocal(name.toUpperCase())?.kind;
        return kind === "variable" || kind === "constant";
      },
      isOtherGlobal: (name): boolean => this.namesGlobally(name),
      defineAlias: (name, alias): boolean =>
        this.defineTestListAlias(testFile, name, alias),
    });
    const rewrite = (
      blocks: VarBlock[],
      body: TestStatement[],
      scope: Scope,
    ): void => {
      const s = listScope(scope);
      resolver.rewriteDeclarations(blocks, s);
      resolver.rewriteStatements(body, s);
    };
    if (testFile.setup) {
      rewrite(testFile.setup.varBlocks, testFile.setup.body, setupScope);
    }
    if (testFile.teardown) rewrite([], testFile.teardown.body, setupScope);
    for (const tc of testFile.testCases) {
      rewrite(
        tc.varBlocks,
        tc.body,
        this.buildTestScope(tc.varBlocks, setupScope),
      );
    }
  }

  /**
   * `LIST.x` in a test file where a test variable is named x: the global is
   * reached through its list-qualified name, an alias test_main.cpp declares
   * unless the sources' header has it already.
   */
  private defineTestListAlias(
    testFile: TestFile,
    name: string,
    alias: string,
  ): boolean {
    const globalScope = this.symbolTables.globalScope;
    const sym = globalScope.lookupLocal(name);
    if (sym?.kind !== "variable" && sym?.kind !== "constant") return false;
    const existing = globalScope.lookupLocal(alias);
    if (existing) {
      if (
        (existing.kind !== "variable" && existing.kind !== "constant") ||
        existing.declaration !== sym.declaration
      ) {
        return false;
      }
    } else {
      globalScope.define({ ...sym, name: alias });
    }
    const inHeader = (sym.declaration.listAliases ?? []).some(
      (a) => a.alias === alias,
    );
    const own = (testFile.globalListAliases ??= []);
    if (!inHeader && !own.some((a) => a.alias === alias)) {
      own.push({ name, alias });
    }
    return true;
  }

  /**
   * `ADR` in a test file needs the feature pointer_to, unless the sources
   * declare a FUNCTION named ADR; one refusal per position.
   */
  private refuseTestAddressOperator(
    testFile: TestFile,
    sourceSymbolTables: SymbolTables,
  ): void {
    if (
      this.testFileDialect === undefined ||
      hasFeature(this.testFileDialect.features, FEATURES.pointer_to)
    )
      return;
    if (
      sourceSymbolTables.lookupFunction("ADR") !== undefined &&
      !sourceSymbolTables.globalScope.definedByLibrary("ADR")
    ) {
      return;
    }
    const calls: FunctionCallExpression[] = [];
    const seen = new Set<object>();
    const visit = (node: unknown): void => {
      if (typeof node !== "object" || node === null || seen.has(node)) return;
      seen.add(node);
      if (node === testFile.dialect) return;
      const n = node as { kind?: unknown };
      if (n.kind === "FunctionCallExpression") {
        calls.push(node as FunctionCallExpression);
      }
      for (const value of Object.values(node)) visit(value);
    };
    visit(testFile);
    for (const call of calls) {
      if (call.functionName.toUpperCase() !== "ADR" || call.instance) continue;
      const span = call.sourceSpan;
      const message = this.featureMessage(FEATURES.pointer_to, "ADR");
      const known = this.errors.some(
        (e) =>
          e.message === message &&
          e.line === span.startLine &&
          e.column === span.startCol &&
          e.file === span.file,
      );
      if (!known) {
        this.addError(message, span.startLine, span.startCol, span.file);
      }
    }
  }

  /**
   * The argument count of each standard function call under `roots` (a test
   * file's VARs and statements), as checkStdFunctionArgs counts a POU's.
   */
  private checkTestCallCounts(
    roots: ReadonlyArray<VarBlock | TestStatement>,
    varTypeMap: ReadonlyMap<string, TypeReference>,
  ): void {
    for (const root of roots) {
      walkAST(root as ASTNode, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        const call = node as FunctionCallExpression;
        if (call.functionName.includes(".")) return;
        this.checkStdFunctionArgs(
          call,
          varTypeMap,
          // The walk of the statements reports their missing inputs
          root.kind === "VarBlock" ? "inputs" : "counts",
        );
      });
    }
  }

  /**
   * LOWER_BOUND / UPPER_BOUND calls, and addresses stored in narrow integers,
   * in a test's VARs and statements.
   */
  private checkTestAddressStores(
    varBlocks: readonly VarBlock[],
    stmts: readonly TestStatement[],
    scope: Scope,
    sourceAst: CompilationUnit | undefined,
  ): void {
    const checker = new TypeChecker(
      this.symbolTables,
      this.stdRegistry,
      false,
      this.testFileDialect?.features ?? DEFAULT_FEATURES,
    );
    const bounds = checker.checkTestBoundCalls(
      stmts as readonly ASTNode[],
      scope,
      sourceAst,
    );
    this.errors.push(...bounds.errors);
    this.warnings.push(...bounds.warnings);
    checker.profileSelected = this.profileSelected();
    const found = checker.checkTestAddressStores(
      varBlocks,
      stmts as readonly ASTNode[],
      scope,
      sourceAst,
    );
    this.errors.push(...found.errors);
    this.warnings.push(...found.warnings);
  }

  /** The ARRAY initializers of a test's VARs, classified and completed as a POU's. */
  private completeTestLists(
    varBlocks: readonly VarBlock[],
    scope: Scope,
    testFile: TestFile,
    sourceAst: CompilationUnit | undefined,
  ): void {
    if (sourceAst === undefined) return;
    const inlineTypes = testFile.inlineTypes ?? [];
    const checker = new TypeChecker(this.symbolTables, this.stdRegistry);
    checker.useUnit(
      inlineTypes.length === 0
        ? sourceAst
        : { ...sourceAst, types: [...sourceAst.types, ...inlineTypes] },
    );
    for (const block of varBlocks) {
      for (const decl of block.declarations) {
        checker.classifyInitializer(decl, scope);
        completeTestInitializer(decl, sourceAst, inlineTypes);
      }
    }
  }

  /** The names a SETUP or TEST VAR's initial values read: declared in its scope. */
  private checkTestInitialValueNames(
    blocks: readonly VarBlock[],
    scope: Scope,
    sourceAst: CompilationUnit | undefined,
  ): void {
    const ctx: UndeclaredVarContext = { checkContinue: true };
    for (const block of blocks) {
      for (const decl of block.declarations) {
        // Init argument values name only what the test's scope declares (fb_init on)
        if (hasFeature(this.features, FEATURES.fb_init)) {
          for (const arg of decl.fbInitArguments ?? []) {
            this.checkExpressionForUndeclaredVars(arg.value, scope, ctx);
          }
        }
        if (decl.initialValue === undefined) continue;
        // Without the feature refuseTestAddressOperator reports the ADR
        if (hasFeature(this.features, FEATURES.pointer_to)) {
          this.requireAdrFeatureIn(decl.initialValue);
        }
        if (sourceAst !== undefined) {
          this.checkInitialValueNames(
            decl.initialValue,
            scope,
            ctx,
            sourceAst,
            this.declaredTypeName(decl.type),
          );
        } else {
          this.checkExpressionForUndeclaredVars(decl.initialValue, scope, ctx);
        }
      }
    }
  }

  /** A wrapper that classifies and wraps test-file ANY values in `scope`. */
  private testAnyWrapper(
    scope: Scope,
    sourceAst: CompilationUnit | undefined,
    testFile?: TestFile,
  ): (
    value: Expression,
    constraint: string,
    input: string,
    callee: string,
  ) => { value: Expression; errors: CompileError[] } {
    const ast =
      sourceAst !== undefined && (testFile?.inlineTypes?.length ?? 0) > 0
        ? {
            ...sourceAst,
            types: [...sourceAst.types, ...testFile!.inlineTypes!],
          }
        : sourceAst;
    const checker = new TypeChecker(
      this.symbolTables,
      this.stdRegistry,
      false,
      this.features,
    );
    return (value, constraint, input, callee) =>
      checker.lowerTestAnyArgument(
        value,
        constraint,
        input,
        callee,
        scope,
        ast,
        this.errors,
      );
  }

  /**
   * REAL MOD, `__DELETE` operands and `__NEW` into a REF_TO in test statements
   * (VARs are typed), refused as in a POU.
   */
  private checkTestStatementOperands(
    roots: readonly TestStatement[],
    scope: Scope,
    sourceAst: CompilationUnit | undefined,
  ): void {
    const checker = new TypeChecker(
      this.symbolTables,
      this.stdRegistry,
      false,
      this.features,
    );
    const found = checker.checkTestStatementOperands(
      roots as readonly ASTNode[],
      scope,
      sourceAst,
      this.iec3Rules || this.options.strict === true,
    );
    this.errors.push(...found.errors);
    this.warnings.push(...found.warnings);
  }

  /**
   * The rules of a POU's declarations, literals and calls beside the type
   * check, for a test file: each finding not reported before.
   */
  private checkTestBodyRules(testFile: TestFile, ast: CompilationUnit): void {
    const at = (d: CompileError): string =>
      `${d.line}:${d.column}:${d.message}`;
    const [errors, warnings] = [this.errors, this.warnings];
    const seen = new Set([...errors, ...warnings].map(at));
    this.errors = [];
    this.warnings = [];
    const setup = testFile.setup?.varBlocks ?? [];
    const bodies: Array<{ own: VarBlock[]; body: readonly TestStatement[] }> = [
      {
        own: setup,
        body: [
          ...(testFile.setup?.body ?? []),
          ...(testFile.teardown?.body ?? []),
        ],
      },
      ...testFile.testCases.map((tc) => ({ own: tc.varBlocks, body: tc.body })),
    ];
    this.typeChecker.useUnit(ast);
    this.callOwner = {};
    for (const { own, body } of bodies) {
      const visible = own === setup ? setup : [...setup, ...own];
      const statements = body as Statement[];
      this.walkStatementsForExpressionValidation(
        statements,
        this.buildVarTypeMap(visible),
        ast,
      );
      for (const block of own) {
        for (const decl of block.declarations) {
          this.checkDeclarationInitializer(decl, ast);
        }
      }
    }
    const nodes = bodies.flatMap(({ own, body }): ASTNode[] => [
      ...own,
      ...body,
    ]);
    this.validateConstantZeroDivisors(nodes);
    this.validateStructInitializerPlacement(nodes);
    this.validateArrayLiteralPlacement(nodes);
    this.validateIntegerLiteralRange(nodes);
    this.validateLtimeLiteralRange(nodes);
    this.validateRealLiteralRange(nodes);
    this.validateSubrangeInitialValues(ast, nodes);
    validateUnionInitializers(
      ast,
      (message, { startLine, startCol, file }) =>
        this.addError(message, startLine, startCol, file),
      nodes,
    );
    for (const { definition } of testFile.inlineTypes ?? []) {
      if (definition.kind === "SubrangeDefinition") {
        this.checkSubrangeBase(definition);
      } else if (definition.kind === "EnumDefinition") {
        this.checkEnumBase(definition);
      }
    }
    // The one check that reads declarations and bodies together
    this.validateStringLiteralLengths({
      ...ast,
      programs: bodies.map(({ own, body }, i) => ({
        kind: "ProgramDeclaration",
        sourceSpan: (own[0] ?? body[0] ?? ast).sourceSpan,
        name: `__TEST${i}`,
        varBlocks: own === setup ? setup : [...setup, ...own],
        body: body as Statement[],
        methods: [],
        actions: [],
      })),
    });
    const fresh = (d: CompileError): boolean => {
      if (d.file !== undefined && d.file !== testFile.fileName) return false;
      if (seen.has(at(d))) return false;
      seen.add(at(d));
      return true;
    };
    const found = [this.errors.filter(fresh), this.warnings.filter(fresh)];
    this.errors = [...errors, ...found[0]!];
    this.warnings = [...warnings, ...found[1]!];
  }

  /** CASE labels of a test file naming a variable and an enumerator, to settle with their selector. */
  private testCaseLabels: ReadonlyMap<Expression, EnumNameClash> = new Map();

  /** Names in SETUP, TEARDOWN and TEST blocks that are a variable's and an enumerator's. */
  private settleTestNames(
    testFile: TestFile,
    sourceAst: CompilationUnit,
  ): void {
    const setup = testFile.setup?.varBlocks ?? [];
    const program = (
      name: string,
      blocks: VarBlock[],
      visible: VarBlock[],
      body: Statement[],
    ): ProgramDeclaration => ({
      kind: "ProgramDeclaration",
      sourceSpan: (blocks[0] ?? sourceAst).sourceSpan,
      name,
      varBlocks: visible,
      body,
      methods: [],
      actions: [],
    });
    const checker = new TypeChecker(
      this.symbolTables,
      this.stdRegistry,
      this.options.strict === true,
      this.features,
      (feature, construct) => this.featureMessage(feature, construct),
      this.iec3Rules,
    );
    checker.profileSelected = this.profileSelected();
    const found = checker.settleTestNames({
      ...sourceAst,
      types: [...sourceAst.types, ...(testFile.inlineTypes ?? [])],
      programs: [
        program("__SETUP", setup, setup, [
          ...(testFile.setup?.body ?? []),
          ...(testFile.teardown?.body ?? []),
        ]),
        ...testFile.testCases.map((tc, i) =>
          program(
            `__TEST${i}`,
            tc.varBlocks,
            [...setup, ...tc.varBlocks],
            tc.body,
          ),
        ),
      ],
    });
    this.testCaseLabels = found.caseLabels;
    // SETUP's declarations are read again beside each TEST's
    const seen = new Set<string>();
    const fresh = (d: CompileError): boolean => {
      const key = `${d.line}:${d.column}`;
      return !seen.has(key) && seen.add(key) !== undefined;
    };
    this.errors.push(...found.errors.filter(fresh));
    this.warnings.push(...found.warnings.filter(fresh));
  }

  /** Declarations and bodies of a test file, type-checked as a POU's. */
  private checkTestBodies(
    testFile: TestFile,
    typeScope: Scope,
    sourceAst: CompilationUnit,
    /** The places of the errors found before: another there follows from it. */
    places: ReadonlySet<string>,
  ): void {
    const setupScope = this.buildTestScope(
      testFile.setup?.varBlocks ?? [],
      typeScope,
      true,
    );
    const ast =
      (testFile.inlineTypes?.length ?? 0) > 0
        ? {
            ...sourceAst,
            types: [...sourceAst.types, ...testFile.inlineTypes!],
          }
        : sourceAst;
    if (ast !== sourceAst) {
      shareTypeShapes(sourceAst, ast, testFile.inlineTypes ?? []);
    }
    const check = (
      varBlocks: VarBlock[],
      body: readonly TestStatement[],
      scope: Scope,
    ): void => {
      const checker = new TypeChecker(
        this.symbolTables,
        this.stdRegistry,
        this.options.strict === true,
        this.features,
        (feature, construct) => this.featureMessage(feature, construct),
        this.iec3Rules,
      );
      checker.profileSelected = this.profileSelected();
      checker.listShapeCheck = this.listShapeCheck(ast);
      checker.initializerLevels = this.typeChecker.initializerLevels;
      const found = checker.checkTestBody(
        varBlocks,
        body,
        scope,
        ast,
        this.testCaseLabels,
      );
      this.errors.push(
        ...this.withoutFollowUps(found.errors, checker.followUpErrors).filter(
          (e) => !places.has(placeOf(e)) && !places.has(hiddenCallOf(e) ?? ""),
        ),
      );
      this.dropForAlterationWarnings(checker.forAlterationSites);
      this.validateSubrangeInitialValues(ast, undefined, checker.storedLists);
      // The checks before this one report some of the same
      const at = (d: CompileError): string =>
        `${d.line}:${d.column}:${d.message}`;
      const reported = new Set(this.warnings.map(at));
      this.warnings.push(...found.warnings.filter((w) => !reported.has(at(w))));
    };
    const own = [...this.testTypeNames].flatMap((name) => {
      const symbol = typeScope.lookup(name);
      return symbol === undefined ? [] : [symbol];
    });
    this.symbolTables.globalScope.withSymbols(own, () => {
      check(
        testFile.setup?.varBlocks ?? [],
        [...(testFile.setup?.body ?? []), ...(testFile.teardown?.body ?? [])],
        setupScope,
      );
      for (const tc of testFile.testCases) {
        const scope = this.buildTestScope(tc.varBlocks, setupScope, true);
        check(tc.varBlocks, tc.body, scope);
      }
      this.checkTestBodyRules(testFile, ast);
    });
  }

  /** `=` and `<>` of two STRUCTs in test bodies, where struct_compare is off. */
  private checkTestStructComparisons(
    roots: ReadonlyArray<VarBlock | TestStatement>,
    scope: Scope,
    sourceAst: CompilationUnit | undefined,
  ): void {
    if (hasFeature(this.features, FEATURES.struct_compare)) return;
    const checker = new TypeChecker(
      this.symbolTables,
      this.stdRegistry,
      false,
      this.features,
      (feature, construct) => this.featureMessage(feature, construct),
    );
    this.errors.push(
      ...checker.checkTestStructComparisons(
        roots as readonly ASTNode[],
        scope,
        sourceAst,
      ),
    );
  }

  /** Output bindings in test bodies: checked as assignments, copied out where needed. */
  private checkTestOutputBindings(
    stmts: readonly TestStatement[],
    scope: Scope,
    sourceAst: CompilationUnit | undefined,
  ): void {
    // The run's features apply in test files too (XSIZEOF, __ISVALIDREF)
    const checker = new TypeChecker(
      this.symbolTables,
      this.stdRegistry,
      false,
      this.features,
      (feature, construct) => this.featureMessage(feature, construct),
    );
    const found = checker.checkTestOutputBindings(
      stmts as readonly ASTNode[],
      scope,
      sourceAst,
    );
    this.errors.push(...found.errors);
    this.warnings.push(...found.warnings);
  }

  /**
   * A test body is outside every function block: `inst.x` follows the same
   * rule as in a PROGRAM (inputs written, outputs read, PUBLIC sections; no
   * internal variable, in-out or VAR_EXTERNAL), except on the path to an
   * instance the test or its SETUP MOCKs; from the mock down the rule holds,
   * but a TEST or SETUP may assign to an output of an instance mocked before.
   * A variable of a PROGRAM type (`p.x`) reaches its members as `MAIN.x`
   * does, and an array element (`arr[1].x`) its element type's.
   */
  private checkTestMemberAccess(
    stmts: TestStatement[],
    scope: Scope,
    sourceAst: CompilationUnit | undefined,
    inherited: readonly TestStatement[] = [],
    /** False in TEARDOWN, where no output is set. */
    setsOutputs = true,
  ): void {
    // The instances this test (or its SETUP) MOCKs, and the path to them, may be private.
    const mocked: string[][] = [];
    // What a mock statement names is no access to a member
    const named = new Set<ASTNode>();
    // The mocked instances and the assignments, in the order written
    const mocks: { place: string; at: number }[] = [];
    const stores = new Map<
      Expression,
      { statement: AssignmentStatement; at: number }
    >();
    const placeOf = (
      root: string,
      steps: readonly AccessStep[],
    ): string | undefined => instancePlace(root, steps, scope);
    let order = 0;
    walkRoots([...inherited, ...stmts], (node) => {
      order++;
      if (node.kind === "AssignmentStatement") {
        const statement = node as AssignmentStatement;
        stores.set(statement.target, { statement, at: order });
      }
      if (
        node.kind !== "MockFBStatement" &&
        node.kind !== "MockVerifyCalledStatement" &&
        node.kind !== "MockVerifyCallCountStatement"
      ) {
        return;
      }
      const { instance } = node as MockFBStatement;
      named.add(instance);
      if (node.kind !== "MockFBStatement") return;
      const place = placeOf(instance.name, stepsOfAccess(instance));
      if (place !== undefined) mocks.push({ place, at: order });
      const path = [instance.name.toUpperCase()];
      for (const step of instance.accessChain ?? []) {
        // A dereferenced step is no name of its own on the path
        if (step.kind === "field") path.push(step.name.toUpperCase());
        else if (step.kind === "subscript") path.push("[]");
      }
      mocked.push(path);
    });
    const onMockPath = (path: string[]): boolean =>
      mocked.some(
        (m) =>
          path.length <= m.length && path.every((part, i) => part === m[i]),
      );
    const roots: ASTNode[] = stmts.flatMap((stmt): ASTNode[] => {
      switch (stmt.kind) {
        case "AssertCall":
          return stmt.args;
        case "AdvanceTimeStatement":
          return [stmt.duration];
        case "MockFunctionStatement":
          return [stmt.returnValue];
        case "MockVerifyCallCountStatement":
          return [stmt.expectedCount];
        default:
          return [stmt];
      }
    });
    const writes = new Set<Expression>();
    for (const stmt of roots) {
      walkAST(stmt, (node) => {
        if (node.kind === "AssignmentStatement") {
          writes.add((node as AssignmentStatement).target);
        } else if (node.kind === "RefAssignStatement") {
          writes.add((node as RefAssignStatement).target);
        } else if (node.kind === "Argument" && (node as Argument).isOutput) {
          writes.add((node as Argument).value);
        }
      });
    }
    type TestTypeShape = {
      name: string;
      refs: number;
      /** Element shape when this type is an array. */
      element?: TestTypeShape;
    };
    const refCount = (t: TypeReference): number => {
      const chain = t.referenceChain ?? [t.referenceKind ?? "none"];
      return chain.filter((k) => k === "pointer_to" || k === "ref_to").length;
    };
    const chainRefs = (chain: readonly string[] | undefined): number =>
      (chain ?? []).filter((k) => k === "pointer_to" || k === "ref_to").length;
    const shapeFromName = (
      name: string,
      refs: number,
      depth: number,
    ): TestTypeShape => {
      if (depth > 32) return { name, refs };
      const def = typeNamed(sourceAst, name.toUpperCase())?.definition;
      if (def?.kind === "ArrayDefinition") {
        const element = shapeFromTypeRef(def.elementType, depth + 1);
        return element === undefined ? { name, refs } : { name, refs, element };
      }
      if (def?.kind === "TypeReference") {
        if (def.arrayDimensions !== undefined) {
          const base = shapeFromTypeRef(def, depth + 1);
          return base === undefined
            ? { name, refs }
            : { ...base, name, refs: refs + base.refs };
        }
        return shapeFromName(def.name, refs + refCount(def), depth + 1);
      }
      return { name, refs };
    };
    const shapeFromTypeRef = (
      t: TypeReference | undefined,
      depth = 0,
    ): TestTypeShape | undefined => {
      if (t === undefined || depth > 32) return undefined;
      if (t.arrayDimensions !== undefined) {
        const elemName =
          t.elementTypeName ?? t.name.replace(/^__INLINE_ARRAY_/i, "");
        const base = shapeFromName(elemName, 0, depth + 1);
        return {
          name: t.name,
          refs: refCount(t),
          element: {
            ...base,
            refs: base.refs + chainRefs(t.elementReferenceChain),
          },
        };
      }
      return shapeFromName(t.name, refCount(t), depth);
    };
    /** The shape of a STRUCT's or block's member `name`. */
    const memberShape = (
      owner: string,
      name: string,
    ): TestTypeShape | undefined => {
      const def = typeNamed(sourceAst, owner.toUpperCase())?.definition;
      if (def?.kind === "StructDefinition") {
        return shapeFromTypeRef(
          def.fields.find((decl) =>
            decl.names.some((n) => n.toUpperCase() === name.toUpperCase()),
          )?.type,
        );
      }
      const fb = this.symbolTables.lookupFunctionBlock(owner);
      return shapeFromTypeRef(
        fb && testMemberOf(this.symbolTables, fb.name, name)?.typeRef,
      );
    };
    /** Whether `rest`, from a member of `shape` on, goes behind an address (`^`, `p[1]`). */
    const leavesThroughAddress = (
      shape: TestTypeShape | undefined,
      rest: readonly AccessStep[],
    ): boolean => {
      let current = shape;
      for (const step of rest) {
        if (step.kind === "dereference") return true;
        if (step.kind === "subscript") {
          if ((current?.refs ?? 0) > 0) return true;
          current = current?.element;
        } else {
          current = current && memberShape(current.name, step.name);
        }
      }
      return false;
    };
    for (const stmt of roots) {
      walkAST(stmt, (node) => {
        if (node.kind !== "VariableExpression" || named.has(node)) return;
        const expr = node as VariableExpression;
        const sym = scope.lookup(expr.name);
        const steps: readonly AccessStep[] = stepsOfAccess(expr);
        const rootShape: TestTypeShape | undefined =
          sym?.kind === "variable" || sym?.kind === "constant"
            ? shapeFromTypeRef(sym.declaration?.type)
            : sym?.kind === "program"
              ? { name: sym.declaration.name, refs: 0 }
              : undefined;
        if (rootShape === undefined) return;
        let shape: TestTypeShape = rootShape;
        let typeName: string = shape.name;
        let refs = shape.refs;
        const applyShape = (next: TestTypeShape): void => {
          shape = next;
          typeName = next.name;
          refs = next.refs;
        };
        // The path as the MOCK names it: a program's member is part of it (`m.x`, `MAIN.x`)
        const path = [expr.name.toUpperCase()];
        for (const step of steps) {
          if (step.kind === "dereference") {
            if (refs === 0) return;
            refs--;
            shape = { ...shape, refs };
            continue;
          }
          if (refs > 0) return;
          if (step.kind === "subscript") {
            if (sourceAst === undefined) return;
            let next = shape.element;
            if (next === undefined) {
              const elemName = resolveArrayElementType(typeName, sourceAst);
              next =
                elemName === undefined
                  ? undefined
                  : shapeFromName(elemName, 0, 0);
            }
            if (next === undefined) return;
            applyShape(next);
            path.push("[]");
            continue;
          }
          const program = this.symbolTables.lookupProgram(typeName);
          if (program?.kind === "program") {
            const member = programMember(program.declaration, step.name);
            const span = expr.sourceSpan;
            if (member === undefined) {
              this.addError(
                `PROGRAM ${program.declaration.name} has no variable '${step.name}'`,
                span.startLine,
                span.startCol,
                span.file,
              );
              return;
            }
            if (member.blockType === "VAR_EXTERNAL") {
              this.addError(
                `'${step.name}' is a VAR_EXTERNAL of PROGRAM ${program.declaration.name}; a test names the global itself`,
                span.startLine,
                span.startCol,
                span.file,
              );
              return;
            }
            if (member.blockType === "VAR_IN_OUT") {
              this.addError(
                `'${step.name}' is a VAR_IN_OUT of PROGRAM '${program.declaration.name}'; from outside it is bound in the call, not accessed through the instance`,
                span.startLine,
                span.startCol,
                span.file,
              );
              return;
            }
            path.push(step.name.toUpperCase());
            applyShape(shapeFromName(member.type, 0, 0));
            continue;
          }
          const struct = typeNamed(
            sourceAst,
            typeName.toUpperCase(),
          )?.definition;
          if (struct?.kind === "StructDefinition") {
            const field = struct.fields.find((decl) =>
              decl.names.some(
                (name) => name.toUpperCase() === step.name.toUpperCase(),
              ),
            );
            if (field === undefined) return;
            const info = shapeFromTypeRef(field.type);
            if (info === undefined) return;
            path.push(step.name.toUpperCase());
            applyShape(info);
            continue;
          }
          const fb = this.symbolTables.lookupFunctionBlock(typeName);
          if (fb === undefined) return;
          const found = testMemberOf(this.symbolTables, fb.name, step.name);
          if (found === undefined) return;
          path.push(step.name.toUpperCase());
          // A store behind an address the member holds only reads the member
          const write =
            writes.has(expr) &&
            !leavesThroughAddress(
              shapeFromTypeRef(found.typeRef),
              steps.slice(steps.indexOf(step) + 1),
            );
          const at = steps.indexOf(step);
          const store =
            found.kind === "output" && write && setsOutputs
              ? stores.get(expr)
              : undefined;
          const place =
            store === undefined
              ? undefined
              : placeOf(expr.name, steps.slice(0, at));
          const setsMocked =
            store !== undefined &&
            place !== undefined &&
            mocks.some((m) => m.place === place && m.at < store.at);
          if (setsMocked) {
            store.statement.mockedOutput = {
              steps: at + 1,
              reference: found.typeRef?.referenceKind === "reference_to",
            };
          }
          const vendorLenient =
            this.options.strict !== true &&
            hasFeature(this.features, FEATURES.fb_input_read);
          const internalStorage =
            found.kind === "internal" && found.library !== true;
          const refused =
            !onMockPath(path) &&
            !setsMocked &&
            found.access !== "PUBLIC" &&
            !(internalStorage && this.testInternalAccess) &&
            !(found.kind === "input" && (write || vendorLenient)) &&
            !(found.kind === "output" && !write);
          if (refused) {
            const fbText = `FUNCTION_BLOCK '${found.owner}'`;
            const message = {
              internal:
                found.access === "PRIVATE"
                  ? `'${step.name}' is a PRIVATE variable of ${fbText}; only '${found.owner}' itself can access it`
                  : `'${step.name}' is an internal variable of ${fbText} and cannot be accessed from outside`,
              external: `'${step.name}' is a VAR_EXTERNAL of ${fbText}, not a member it exposes, and cannot be accessed from outside`,
              input: `'${step.name}' is a VAR_INPUT of ${fbText}; from outside it can be written, not read`,
              output: `'${step.name}' is a VAR_OUTPUT of ${fbText}; from outside it can be read, not written`,
              inout: `'${step.name}' is a VAR_IN_OUT of ${fbText}; from outside it is bound in the call, not accessed through the instance`,
            }[found.kind];
            this.addError(
              message,
              expr.sourceSpan.startLine,
              expr.sourceSpan.startCol,
              expr.sourceSpan.file,
            );
            const error = this.errors[this.errors.length - 1]!;
            if (store !== undefined) {
              const spelled = writtenSteps(
                this.writtenText(expr.sourceSpan) ?? "",
              );
              const instance =
                spelled.length > steps.length
                  ? spelled.slice(0, at - steps.length).join("")
                  : forTargetText({
                      ...expr,
                      accessChain: steps.slice(0, at),
                      fieldAccess: [],
                    });
              error.message += `; a test sets it after 'MOCK ${instance}'`;
              // In place of the type checker's text for the same store
              this.refusedMocks.set(
                `${error.file}:${error.line}:${error.column}`,
                error.message,
              );
            }
            return;
          }
          applyShape(
            found.typeRef !== undefined
              ? (shapeFromTypeRef(found.typeRef) ?? shape)
              : shapeFromName(found.type, 0, 0),
          );
        }
      });
    }
    for (const stmt of roots) {
      walkAST(stmt, (node) =>
        this.checkTestLibraryMethodCall(node, scope, sourceAst),
      );
    }
    // Unknown members and a library block's hidden properties, as in a POU
    const checker = new TypeChecker(
      this.symbolTables,
      this.stdRegistry,
      false,
      this.features,
      (feature, construct) => this.featureMessage(feature, construct),
    );
    const found = checker.checkTestMemberPaths(roots, scope, sourceAst);
    this.errors.push(...found.errors);
    this.warnings.push(...found.warnings);
  }

  /**
   * A method a test calls on a library block must be PUBLIC: test access to
   * PRIVATE and PROTECTED methods covers the project's own blocks only (the
   * archive's C++ keeps the declared access).
   */
  private checkTestLibraryMethodCall(
    node: ASTNode,
    scope: Scope,
    sourceAst: CompilationUnit | undefined,
  ): void {
    // Field names, and "[]" for an array subscript
    let path: string[];
    let method: string;
    let span: SourceSpan;
    if (node.kind === "MethodCallExpression") {
      const call = node as MethodCallExpression;
      if (call.object.kind !== "VariableExpression") return;
      const obj = call.object;
      const steps =
        obj.accessChain ??
        (obj.subscripts.length > 0
          ? undefined
          : obj.fieldAccess.map((name) => ({ kind: "field" as const, name })));
      if (steps === undefined || steps.some((s) => s.kind === "dereference")) {
        return;
      }
      path = [
        obj.name,
        ...steps.map((s) => (s.kind === "field" ? s.name : "[]")),
      ];
      method = call.methodName;
      span = call.methodNameSpan ?? call.sourceSpan;
    } else if (node.kind === "FunctionCallExpression") {
      const call = node as FunctionCallExpression;
      const parts = call.functionName.split(".");
      if (parts.length < 2 || call.instance !== undefined) return;
      path = parts.slice(0, -1);
      method = parts[parts.length - 1]!;
      span = call.sourceSpan;
    } else {
      return;
    }
    const sym = scope.lookup(path[0]!);
    let typeName: string | undefined;
    let rest = path.slice(1);
    // `p.fb.M()` of `p : MAIN` steps into the program as `MAIN.fb.M()`
    const program =
      sym?.kind === "program"
        ? sym
        : (sym?.kind === "variable" || sym?.kind === "constant") &&
            sym.declaration?.type?.name !== undefined
          ? this.symbolTables.lookupProgram(sym.declaration.type.name)
          : undefined;
    if (program?.kind === "program") {
      if (rest.length === 0 || rest[0] === "[]") return;
      typeName = programMember(program.declaration, rest[0]!)?.type;
      rest = rest.slice(1);
    } else if (sym?.kind === "variable" || sym?.kind === "constant") {
      typeName = sym.declaration?.type?.name;
    } else {
      return;
    }
    for (const field of rest) {
      if (field === "[]") {
        typeName =
          typeName === undefined || sourceAst === undefined
            ? undefined
            : resolveArrayElementType(typeName, sourceAst);
        continue;
      }
      const fb =
        typeName === undefined
          ? undefined
          : this.symbolTables.lookupFunctionBlock(typeName);
      if (fb === undefined) return;
      typeName = testMemberOf(this.symbolTables, fb.name, field)?.type;
    }
    const upper = method.toUpperCase();
    const seen = new Set<FunctionBlockSymbol>();
    let fb =
      typeName === undefined
        ? undefined
        : this.symbolTables.lookupFunctionBlock(typeName);
    while (fb !== undefined && !seen.has(fb)) {
      seen.add(fb);
      const library = fb.libraryName !== undefined;
      const methods = library ? fb.libraryMethods?.() : fb.declaration.methods;
      // An archive without method lists: the method is not known here
      if (methods === undefined) return;
      const found = declarationNamed(methods, upper);
      if (found !== undefined) {
        if (
          library &&
          (found.visibility !== "PUBLIC" || found.internal === true)
        ) {
          this.addError(
            `Cannot call ${found.internal === true ? "INTERNAL" : found.visibility} method '${method}' of library FUNCTION_BLOCK '${fb.name}' from a test; a test calls only the PUBLIC methods of a library block`,
            span.startLine,
            span.startCol,
            span.file,
          );
        }
        return;
      }
      fb = this.symbolTables.lookupFunctionBlockBase(fb);
    }
  }

  /** Scope holding the TYPEs hoisted from a test file's inline enumerations and subranges. */
  private buildTestTypeScope(testFile: TestFile): Scope {
    const scope = new Scope("testTypes", this.symbolTables.globalScope);
    this.testTypeNames.clear();
    for (const typeDecl of testFile.inlineTypes ?? []) {
      if (this.symbolTables.globalScope.lookup(typeDecl.name)) {
        this.addError(
          `The ${describeInlineType(typeDecl)} uses the type name '${typeDecl.name}', ` +
            `which the program already declares; rename one of them.`,
          typeDecl.sourceSpan.startLine,
          typeDecl.sourceSpan.startCol,
          testFile.fileName,
        );
        continue;
      }
      const resolvedType: EnumType | ElementaryType =
        typeDecl.definition.kind === "EnumDefinition"
          ? {
              typeKind: "enum" as const,
              name: typeDecl.name,
              values: typeDecl.definition.members.map((m) => m.name),
            }
          : {
              typeKind: "elementary" as const,
              name: typeDecl.name,
              sizeBits: 0,
            };
      scope.define({
        name: typeDecl.name,
        kind: "type",
        declaration: typeDecl,
        resolvedType,
      });
      this.testTypeNames.add(typeDecl.name.toUpperCase());
    }
    return scope;
  }

  /**
   * The CONFIGURATION (and RESOURCE) VAR_GLOBALs of the sources, which their
   * initial values and a TEST, SETUP or TEARDOWN name as a top-level global; a
   * test variable hides one.
   * One global per name across configurations, as codegen emits it.
   */
  private buildConfigurationScope(
    parent: Scope,
    sourceAst: CompilationUnit | undefined,
  ): Scope {
    const scope = new Scope("configuration", parent);
    for (const config of sourceAst?.configurations ?? []) {
      for (const block of config.varBlocks) {
        if (block.blockType !== "VAR_GLOBAL") continue;
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            if (scope.lookupLocal(name) !== undefined) continue;
            // A file-level global of the name is the one a VAR_EXTERNAL reaches
            const kind = this.symbolTables.globalScope.lookup(name)?.kind;
            if (kind === "variable" || kind === "constant") continue;
            const type = this.resolveVarType(decl.type.name);
            scope.define(
              block.isConstant
                ? { name, kind: "constant", declaration: decl, type }
                : {
                    name,
                    kind: "variable",
                    declaration: decl,
                    type,
                    isInput: false,
                    isOutput: false,
                    isInOut: false,
                    isExternal: false,
                    isGlobal: true,
                    isRetain: block.isRetain,
                    address: decl.address,
                  },
            );
          }
        }
      }
    }
    return scope;
  }

  /** The library's global `name` names where the sources declare none of it. */
  private libraryGlobalOf(
    name: string,
    sourceAst: CompilationUnit | undefined,
  ): { entry: LibraryGlobalEntry; archive: StlibArchive } | undefined {
    const upper = name.toUpperCase();
    const own = [
      ...(sourceAst?.globalVarBlocks ?? []),
      ...(sourceAst?.configurations ?? []).flatMap((c) => c.varBlocks),
    ].some((b) =>
      b.declarations.some((d) =>
        d.names.some((n) => n.toUpperCase() === upper),
      ),
    );
    if (own) return undefined;
    for (const archive of this.symbolTables.resolvedLibraries) {
      const entry = archive.manifest.globals?.find(
        (g) => g.name.toUpperCase() === upper,
      );
      if (entry !== undefined) return { entry, archive };
    }
    return undefined;
  }

  /**
   * A VAR_EXTERNAL of a SETUP or TEST names a global of the sources, of its
   * type. The test code then names that global (see withoutExternals).
   */
  private validateTestExternals(
    testFile: TestFile,
    sourceAst: CompilationUnit | undefined,
    globals: Scope,
  ): void {
    const types = [
      ...(sourceAst?.types ?? []),
      ...(testFile.inlineTypes ?? []),
    ];
    const setupNames = new Set(
      (testFile.setup?.varBlocks ?? [])
        .filter((b) => b.blockType !== "VAR_EXTERNAL")
        .flatMap((b) => b.declarations.flatMap((d) => d.names))
        .map((n) => n.toUpperCase()),
    );
    const check = (block: VarBlock, where: string): void => {
      if (block.blockType !== "VAR_EXTERNAL") return;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const symbol = globals.lookup(name);
          let problem: string | undefined;
          if (symbol?.kind !== "variable" && symbol?.kind !== "constant") {
            problem = `VAR_EXTERNAL '${name}' in ${where} has no matching VAR_GLOBAL declaration`;
          } else if (setupNames.has(name.toUpperCase())) {
            problem = `VAR_EXTERNAL '${name}' in ${where} is hidden by the variable '${name}' of SETUP; rename that variable`;
          } else if (symbol.declaration?.type !== undefined) {
            const ext = toProjectVarDeclaration(name, decl, block);
            const typeOf: TypeLookup = (n) =>
              this.symbolTables.lookupType(n)?.declaration;
            const library = this.libraryGlobalOf(name, sourceAst);
            const mismatch =
              library === undefined
                ? externalTypeMismatch(
                    toProjectVarDeclaration(name, symbol.declaration, block),
                    ext,
                    types,
                    typeOf,
                  )
                : libraryExternalMismatch(
                    library.entry,
                    library.archive,
                    ext,
                    types,
                    typeOf,
                    defaultStringLength(this.features),
                  );
            if (mismatch !== undefined) {
              problem = `Type mismatch for VAR_EXTERNAL '${name}' in ${where}: ${mismatch}`;
            }
          }
          if (problem === undefined) continue;
          this.addError(
            problem,
            decl.sourceSpan.startLine,
            decl.sourceSpan.startCol,
            decl.sourceSpan.file,
          );
        }
      }
    };
    for (const block of testFile.setup?.varBlocks ?? []) check(block, "SETUP");
    for (const tc of testFile.testCases) {
      for (const block of tc.varBlocks) check(block, `TEST '${tc.name}'`);
    }
  }

  /** An ABSTRACT block has no instance in a test either. */
  private refuseTestAbstractInstances(
    testFile: TestFile,
    sourceAst: CompilationUnit,
  ): void {
    const abstractFBs = this.abstractBlockNames(sourceAst);
    if (abstractFBs.size === 0) return;
    const { setup, teardown, testCases } = testFile;
    this.checkVarBlocksForAbstractInstantiation(
      [...(setup?.varBlocks ?? []), ...testCases.flatMap((tc) => tc.varBlocks)],
      abstractFBs,
    );
    const bodies = [setup, teardown, ...testCases].flatMap(
      (part) => part?.body ?? [],
    ) as ASTNode[];
    for (const root of bodies) {
      walkAST(root, (node) => {
        if (node.kind !== "NewExpression") return;
        const { allocationType } = node as NewExpression;
        this.refuseAbstractInstance(
          allocationType,
          abstractFBs,
          allocationType.sourceSpan,
        );
      });
    }
  }

  /** Init arguments in a test file's declarations and `__NEW`s. */
  private validateTestFbInitArguments(
    testFile: TestFile,
    sourceAst: CompilationUnit | undefined,
  ): void {
    const blocks = [
      ...(testFile.setup?.varBlocks ?? []),
      ...testFile.testCases.flatMap((tc) => tc.varBlocks),
    ];
    const statements = [
      ...(testFile.setup?.body ?? []),
      ...(testFile.teardown?.body ?? []),
      ...testFile.testCases.flatMap((tc) => tc.body),
    ] as ASTNode[];
    for (const block of blocks) {
      for (const decl of block.declarations) {
        refuseInlineEnumBase(decl, (message, at) =>
          this.addError(message, at.startLine, at.startCol, at.file),
        );
      }
    }
    if (!hasFeature(this.features, FEATURES.fb_init)) {
      for (const block of blocks) {
        for (const decl of block.declarations) {
          if (decl.fbInitArguments === undefined) continue;
          this.requireFeature(
            FEATURES.fb_init,
            `The init argument list of '${decl.names[0] ?? ""}'`,
            decl.fbInitSpan ?? decl.sourceSpan,
          );
        }
      }
      for (const root of [...blocks, ...statements]) {
        refuseNewArguments(root, (construct, span) =>
          this.requireFeature(FEATURES.fb_init, construct, span),
        );
      }
      if (sourceAst !== undefined) {
        warnTestLibraryFbInitOff(
          sourceAst,
          blocks,
          statements,
          this.symbolTables,
          (message, span) =>
            this.addWarning(message, span.startLine, span.startCol, span.file),
        );
      }
      return;
    }
    if (sourceAst === undefined) return;
    validateTestFbInitArguments(
      sourceAst,
      blocks,
      statements,
      symbolTableFbInitLookup(this.symbolTables),
      (message, span) =>
        this.addError(message, span.startLine, span.startCol, span.file),
      (message, span) =>
        this.addWarning(message, span.startLine, span.startCol, span.file),
    );
  }

  /**
   * Validate type references in test var blocks.
   */
  private validateTestVarBlocks(
    varBlocks: VarBlock[],
    context: string,
    types: ReadonlyMap<string, TypeDeclaration> = new Map(),
  ): void {
    for (const block of varBlocks) {
      if (!TEST_VAR_BLOCKS.has(block.blockType)) {
        const { startLine, startCol, file } = block.sourceSpan;
        this.addError(
          `${block.blockType} is not allowed in ${context}: ${
            block.blockType === "VAR_GLOBAL"
              ? "a test names a global of the sources directly"
              : "it has no caller; declare the variables in VAR"
          }`,
          startLine,
          startCol,
          file,
        );
        continue;
      }
      this.validateVarModifiers(block, true);
      this.refuseVarAccessSpecifier(block);
      for (const decl of block.declarations) {
        if (decl.address !== undefined && !isWildcardAddress(decl.address)) {
          this.addError(
            `Located variable '${decl.names.join(", ")}' at ${decl.address} not allowed in ${context}: a test has no process image`,
            decl.sourceSpan.startLine,
            decl.sourceSpan.startCol,
            decl.sourceSpan.file,
          );
        }
        this.refuseElementVla(decl, types);
        if (
          block.blockType !== "VAR_EXTERNAL" &&
          this.isVariableLengthType(decl.type, types)
        ) {
          const at = decl.type.sourceSpan ?? decl.sourceSpan;
          this.addError(
            `'${decl.names.join(", ")}' is a variable-length ARRAY[*] in ${context}: it needs fixed bounds there`,
            at.startLine,
            at.startCol,
            at.file,
          );
        }
        this.validateSingleTypeReference(decl.type, context);
      }
    }
  }

  /**
   * Build a Scope from test var blocks, parented to the given parent scope.
   */
  private buildTestScope(
    varBlocks: VarBlock[],
    parent: Scope,
    /** Give the variables their types, as a POU's have. */
    typed = false,
  ): Scope {
    const scope = new Scope("test", parent);
    for (const block of varBlocks) {
      for (const decl of block.declarations) {
        const type = typed
          ? this.testVarType(decl.type.name, parent)
          : undefined;
        const typing = type === undefined ? {} : { type };
        for (const varName of decl.names) {
          try {
            if (block.isConstant && block.blockType !== "VAR_IN_OUT") {
              scope.define({
                name: varName,
                kind: "constant",
                declaration: decl,
                ...typing,
              });
            } else {
              scope.define({
                name: varName,
                kind: "variable",
                declaration: decl,
                ...typing,
                isInput: false,
                isOutput: false,
                isInOut: block.blockType === "VAR_IN_OUT",
                isExternal: false,
                isGlobal: false,
                isRetain: false,
                ...(block.isConstant && block.blockType === "VAR_IN_OUT"
                  ? { isInOutConstant: true as const }
                  : {}),
              });
            }
          } catch (e) {
            if (typed && e instanceof DuplicateSymbolError) {
              const span = decl.sourceSpan;
              this.addError(
                e.message,
                span.startLine,
                span.startCol,
                span.file,
              );
            }
          }
        }
      }
    }
    return scope;
  }

  /** The type `name` in a test file, a TYPE hoisted from its declarations included. */
  private testVarType(name: string, scope: Scope): EnumType | ElementaryType {
    const own = scope.lookupTypeLike(name);
    return own?.kind === "type" && own.resolvedType !== undefined
      ? (own.resolvedType as EnumType | ElementaryType)
      : this.resolveVarType(name);
  }

  /** The sources of the test file being checked, with the types it declares itself. */
  private mockTargetAst: CompilationUnit | undefined;
  /** The refusal at each place the test file being checked mocks what is no instance. */
  private readonly refusedMocks = new Map<string, string>();
  /** The text of the test file being checked, by line. */
  private testSourceLines: readonly string[] | undefined;

  /** Walk test statements checking for undeclared variable usage. */
  private walkTestStatementsForUndeclaredVars(
    stmts: TestStatement[],
    scope: Scope,
  ): void {
    this.walkStatementsForUndeclaredVars(stmts, scope, { checkContinue: true });
  }

  /**
   * Check an assert wherever it stands, at the top of a test block or nested
   * in a statement: its argument count, then its arguments for undeclared names.
   */
  private checkAssertCall(
    assert: AssertCall,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): void {
    this.validateAssertArgCount(assert);
    for (const arg of assert.args) {
      this.checkExpressionForUndeclaredVars(arg, scope, ctx);
    }
  }

  /**
   * Validate assert call argument count matches the expected count for each assert type.
   */
  private validateAssertArgCount(assert: AssertCall): void {
    const expectedArgCounts: Record<string, number> = {
      ASSERT_TRUE: 1,
      ASSERT_FALSE: 1,
      ASSERT_EQ: 2,
      ASSERT_NEQ: 2,
      ASSERT_GT: 2,
      ASSERT_LT: 2,
      ASSERT_GE: 2,
      ASSERT_LE: 2,
      ASSERT_NEAR: 3,
    };
    const expected = expectedArgCounts[assert.assertType];
    if (expected !== undefined && assert.args.length !== expected) {
      const last = assert.args[assert.args.length - 1];
      const quotedMessage =
        assert.args.length === expected + 1 &&
        last?.kind === "LiteralExpression" &&
        last.literalType === "WSTRING";
      this.addError(
        `${assert.assertType} expects ${expected} argument${expected !== 1 ? "s" : ""}, got ${assert.args.length}` +
          (quotedMessage
            ? ": the message is a STRING literal in single quotes"
            : ""),
        assert.sourceSpan.startLine,
        assert.sourceSpan.startCol,
        assert.sourceSpan.file,
      );
    }
  }

  /** What a MOCK or MOCK_VERIFY_* names is an instance of a FUNCTION_BLOCK. */
  private validateMockedInstance(
    statement: string,
    instance: VariableExpression,
    scope: Scope,
    ctx: UndeclaredVarContext,
  ): void {
    const before = this.errors.length;
    if (this.mockTargetAst !== undefined) this.markAddressed(instance);
    this.checkExpressionForUndeclaredVars(instance, scope, ctx);
    if (this.errors.length > before || this.mockTargetAst === undefined) return;
    const tables = this.symbolTables;
    const span = instance.sourceSpan;
    const problem = mockTargetProblem(
      statement,
      instance,
      this.writtenText(span),
      {
        scope,
        tables,
        ast: this.mockTargetAst,
        blockMember: (block, name) => {
          const member = testMemberOf(tables, block, name);
          return member?.typeRef === undefined
            ? undefined
            : { type: member.typeRef, external: member.kind === "external" };
        },
      },
    );
    if (problem !== undefined) {
      this.addError(problem, span.startLine, span.startCol, span.file);
      const refused = this.errors[this.errors.length - 1]!;
      this.refusedMocks.set(
        `${refused.file}:${refused.line}:${refused.column}`,
        refused.message,
      );
    }
  }

  /** The text at `span` of the test file, as written; undefined over more than one line. */
  private writtenText(span: SourceSpan): string | undefined {
    if (span.startLine !== span.endLine) return undefined;
    return this.testSourceLines?.[span.startLine - 1]?.slice(
      span.startCol - 1,
      span.endCol,
    );
  }

  /**
   * Add a warning message.
   * Used in Phase 3+ for semantic validation warnings.
   */
  protected addWarning(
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
      ...(file ? { file } : {}),
    });
  }
}

/** The steps of an access, in order. */
function stepsOfAccess(expr: VariableExpression): readonly AccessStep[] {
  return (
    expr.accessChain ??
    expr.fieldAccess.map((name) => ({ kind: "field" as const, name }))
  );
}

/**
 * The instance an access names, for comparing it with another: a computed
 * index is any element, and an index that calls names no one element.
 */
function instancePlace(
  root: string,
  steps: readonly AccessStep[],
  scope: Scope,
): string | undefined {
  const parts = [root.toUpperCase()];
  for (const step of steps) {
    if (step.kind === "field") parts.push(`.${step.name.toUpperCase()}`);
    else if (step.kind === "dereference") parts.push("^");
    else {
      for (const index of step.indices) {
        let calls = false;
        walkAST(index, (node) => {
          if (
            node.kind === "FunctionCallExpression" ||
            node.kind === "MethodCallExpression"
          ) {
            calls = true;
          }
        });
        if (calls) return undefined;
        parts.push(`[${foldIntegerConstant(index, scope) ?? "*"}]`);
      }
    }
  }
  return parts.join("");
}

/** The variable sections a SETUP or TEST holds. */
const TEST_VAR_BLOCKS: ReadonlySet<string> = new Set([
  "VAR",
  "VAR_TEMP",
  "VAR_EXTERNAL",
]);

/** The sections whose variables a call gives. */
const PARAMETER_BLOCKS: ReadonlySet<string> = new Set([
  "VAR_INPUT",
  "VAR_IN_OUT",
  "VAR_OUTPUT",
]);

/** Walk each of `roots`. */
function walkRoots(
  roots: readonly ASTNode[],
  visit: (node: ASTNode) => boolean | void,
): void {
  for (const root of roots) walkAST(root, visit);
}

/** The values a statement of a test file only takes. */
function testStatementValues(stmt: Statement): Expression[] {
  switch (stmt.kind) {
    case "AssertCall":
      return stmt.args;
    case "MockFunctionStatement":
      return [stmt.returnValue];
    case "MockVerifyCallCountStatement":
      return [stmt.expectedCount];
    case "AdvanceTimeStatement":
      return [stmt.duration];
    default:
      return [];
  }
}

/** Messages name a declaration of `ast` as declared, not by the C++ name it was given. */
function showDeclaredNames(
  diags: readonly CompileError[],
  ast: CompilationUnit,
): void {
  const declared = declaredPouNames(ast);
  if (declared.size === 0) return;
  for (const d of diags) {
    d.message = d.message.replace(
      /[A-Za-z_]\w*/g,
      (name) => declared.get(name.toUpperCase()) ?? name,
    );
  }
}

/**
 * Messages name an inline array's type as written (`ARRAY OF ST_POINT`,
 * `ARRAY[*] OF INT`), not by the name the compiler gives it.
 */
function displayInternalTypeNames(diags: CompileError[]): void {
  for (const d of diags) {
    d.message = d.message
      .replace(/\b__INLINE_ARRAY_([A-Za-z_][A-Za-z0-9_]*)/g, "ARRAY OF $1")
      .replace(
        /\b__VLA_(\d+)D_([A-Za-z_][A-Za-z0-9_]*)/g,
        (_whole: string, n: string, e: string) =>
          `ARRAY[${Array.from({ length: vlaRankCount(n) }, () => "*").join(", ")}] OF ${e}`,
      );
  }
}

/** A `__VLA_<digits>D_` rank, capped so a reserved user name cannot exhaust memory. */
function vlaRankCount(digits: string | undefined): number {
  const n = Number(digits ?? 1);
  return Math.min(Math.max(Number.isFinite(n) ? n : 32, 1), 32);
}

/**
 * Analyze a compilation unit.
 * Convenience function that creates an analyzer and runs analysis.
 */
export function analyze(
  ast: CompilationUnit,
  existingSymbolTables?: SymbolTables,
): SemanticAnalysisResult {
  const analyzer = new SemanticAnalyzer();
  return analyzer.analyze(ast, existingSymbolTables);
}

/**
 * Analyze a test file against source symbol tables, with the warnings for the
 * bare names more than one of `libraries` declares.
 * Convenience function that creates an analyzer and runs test file analysis.
 */
export function analyzeTestFile(
  testFile: TestFile,
  sourceSymbolTables: SymbolTables,
  sourceAst?: CompilationUnit,
  /** The run's dialect: its features apply in the test file too. Default: the one the test file was parsed under. */
  dialect?: ResolvedDialect,
  /** The run is --strict: the test file's strict checks apply. */
  strict?: boolean,
  /** The resolved libraries, for library namespaces and constant bounds. */
  libraries?: readonly StlibArchive[],
): { errors: CompileError[]; warnings: CompileError[] } {
  const effective = dialect ?? testFile.dialect;
  const analyzer = new SemanticAnalyzer({
    ...(effective !== undefined ? { dialect: effective } : {}),
    ...(strict === true ? { strict: true } : {}),
  });
  // Read before the analysis, which gives the names their C++ spelling
  const locate =
    testFile.source !== undefined
      ? sourceNameLocator(new Map([[testFile.fileName, testFile.source]]))
      : undefined;
  const internal = testFileInternalNameUses(
    testFile,
    libraries ?? [],
    sourceAst,
    locate,
  );
  const ambiguous = testFileAmbiguousNameWarnings(
    testFile,
    libraries ?? [],
    sourceAst,
    {
      namespaces:
        effective !== undefined &&
        hasFeature(effective.features, FEATURES.library_namespaces),
    },
    locate,
  );
  const result = analyzer.analyzeTestFile(
    testFile,
    sourceSymbolTables,
    sourceAst,
    libraries,
  );
  result.warnings.push(...ambiguous);
  result.errors.push(
    ...internal.map((use) => ({ ...use, severity: "error" as const })),
  );
  if (sourceAst !== undefined) {
    showDeclaredNames([...result.errors, ...result.warnings], sourceAst);
  }
  const found = [...result.errors, ...result.warnings];
  displayInlineTypes(found, [
    ...(testFile.inlineTypes ?? []),
    ...(sourceAst?.types ?? []),
  ]);
  if (sourceSymbolTables.clashRenames !== undefined) {
    respellClashRenames(
      found,
      sourceSymbolTables.clashRenames,
      libraries ?? [],
    );
  }
  const spellings = testFileSpellings(
    testFile,
    sourceAst !== undefined ? spellingsOf(sourceAst) : undefined,
  );
  const sources =
    testFile.source !== undefined
      ? new Map([[testFile.fileName, testFile.source]])
      : undefined;
  respellDiagnostics(result.errors, spellings, sources, testFile.fileName);
  respellDiagnostics(result.warnings, spellings, sources, testFile.fileName);
  return result;
}

/**
 * A `Ref(...)` call whose operand could be an addressable variable parses as
 * the REF operator. Where a user FUNCTION or an own METHOD named REF accepts
 * one argument, that callable wins: turn the node into a call.
 */
export function rewriteAmbiguousRefCalls(
  ast: CompilationUnit,
  tables: SymbolTables | undefined,
  libraries?: readonly StlibArchive[],
): void {
  const refFunctions = ast.functions.filter(
    (f) => f.name.toUpperCase() === "REF",
  );
  const libraryRefFunctions = tables?.libraryFunctionsNamed("REF") ?? [];
  const libraryCall =
    libraryRefFunctions.some(
      (fn) => fn.parameters.filter((p) => p.isInput || p.isInOut).length === 1,
    ) ||
    (libraries ?? []).some((archive) =>
      archive.manifest.functions.some(
        (fn) =>
          fn.name.toUpperCase() === "REF" &&
          fn.parameters.filter(
            (p) => p.direction === "input" || p.direction === "inout",
          ).length === 1,
      ),
    );
  const globalCall =
    refFunctions.length > 0
      ? refFunctions.some((f) => parameterNames(f.varBlocks).length === 1)
      : libraryCall;
  const fbByName = new Map(
    ast.functionBlocks.map((f) => [f.name.toUpperCase(), f]),
  );
  const ownRefMethod = (
    owner: ProgramDeclaration | FunctionBlockDeclaration | undefined,
  ): { named: boolean; takesOne: boolean } => {
    if (owner === undefined) return { named: false, takesOne: false };
    const fromMethods = (
      methods: readonly { name: string; varBlocks?: VarBlock[] }[],
    ): { named: boolean; takesOne: boolean } | undefined => {
      const refs = methods.filter((m) => m.name.toUpperCase() === "REF");
      if (refs.length === 0) return undefined;
      return {
        named: true,
        takesOne: refs.some(
          (m) => parameterNames(m.varBlocks ?? []).length === 1,
        ),
      };
    };
    const own = fromMethods(owner.methods);
    if (own !== undefined) return own;
    if (owner.kind !== "FunctionBlockDeclaration") {
      return { named: false, takesOne: false };
    }
    const findEntry = (name: string): LibraryFBEntry | undefined => {
      const upper = name.toUpperCase();
      for (const archive of libraries ?? []) {
        const entry = archive.manifest.functionBlocks.find(
          (f) =>
            f.name.toUpperCase() === upper ||
            f.cppName?.toUpperCase() === upper,
        );
        if (entry !== undefined) return entry;
      }
      return undefined;
    };
    const fromManifest = (
      entry: LibraryFBEntry,
    ): { named: boolean; takesOne: boolean } | undefined => {
      const refs = (entry.methods ?? []).filter(
        (m) => m.name.toUpperCase() === "REF",
      );
      if (refs.length === 0) return undefined;
      return {
        named: true,
        takesOne: refs.some(
          (m) =>
            m.parameters.filter(
              (p) => p.direction === "input" || p.direction === "inout",
            ).length === 1,
        ),
      };
    };
    const seen = new Set<string>();
    let base = owner.extends?.toUpperCase();
    while (base !== undefined && !seen.has(base)) {
      seen.add(base);
      const baseFb = fbByName.get(base);
      if (baseFb !== undefined) {
        const found = fromMethods(baseFb.methods);
        if (found !== undefined) return found;
        base = baseFb.extends?.toUpperCase();
        continue;
      }
      let lib: FunctionBlockSymbol | undefined =
        tables?.lookupFunctionBlock(base);
      const libSeen = new Set<string>();
      while (lib !== undefined) {
        const libUpper = lib.name.toUpperCase();
        if (libSeen.has(libUpper)) break;
        libSeen.add(libUpper);
        const found = fromMethods(lib.libraryMethods?.() ?? []);
        if (found !== undefined) return found;
        lib = tables?.lookupFunctionBlockBase(lib);
      }
      if ((libraries?.length ?? 0) > 0) {
        const manifestSeen = new Set<string>();
        let entry = findEntry(base);
        while (
          entry !== undefined &&
          !manifestSeen.has(entry.name.toUpperCase())
        ) {
          manifestSeen.add(entry.name.toUpperCase());
          const found = fromManifest(entry);
          if (found !== undefined) return found;
          entry =
            entry.extends === undefined ? undefined : findEntry(entry.extends);
        }
      }
      break;
    }
    return { named: false, takesOne: false };
  };
  const predicateFor = (
    owner: ProgramDeclaration | FunctionBlockDeclaration | undefined,
  ): boolean => {
    const own = ownRefMethod(owner);
    return own.named ? own.takesOne : globalCall;
  };
  for (const block of ast.globalVarBlocks) {
    rewriteRefExpressions(block, globalCall);
  }
  for (const fn of ast.functions) {
    rewriteRefExpressions(fn.varBlocks, globalCall);
    rewriteRefExpressions(fn.body, globalCall);
  }
  for (const config of ast.configurations) {
    rewriteRefExpressions(config.varBlocks, globalCall);
  }
  for (const type of ast.types) {
    rewriteRefExpressions(type, globalCall);
  }
  for (const type of ast.referenceArrayAliases ?? []) {
    rewriteRefExpressions(type, globalCall);
  }
  for (const program of ast.programs) {
    const should = predicateFor(program);
    rewriteRefExpressions(program.varBlocks, should);
    rewriteRefExpressions(program.body, should);
    rewriteRefExpressions(program.actions, should);
    for (const method of program.methods) {
      rewriteRefExpressions(method.varBlocks, should);
      rewriteRefExpressions(method.body, should);
    }
  }
  for (const fb of ast.functionBlocks) {
    const should = predicateFor(fb);
    rewriteRefExpressions(fb.varBlocks, should);
    rewriteRefExpressions(fb.body, should);
    rewriteRefExpressions(fb.actions, should);
    for (const method of fb.methods) {
      rewriteRefExpressions(method.varBlocks, should);
      rewriteRefExpressions(method.body, should);
    }
    for (const prop of fb.properties) {
      rewriteRefExpressions(prop.getterVarBlocks, should);
      rewriteRefExpressions(prop.getter, should);
      rewriteRefExpressions(prop.setterVarBlocks, should);
      rewriteRefExpressions(prop.setter, should);
    }
  }
  for (const action of ast.actions) {
    const ownerName = action.owner?.toUpperCase();
    const owner =
      ownerName === undefined
        ? undefined
        : (blockNamed(ast, ownerName) ??
          declarationNamed(ast.programs, ownerName));
    rewriteRefExpressions(action.body, predicateFor(owner));
  }
}

/** The names of a callable's positional parameters (VAR_INPUT and VAR_IN_OUT). */
function parameterNames(varBlocks: readonly VarBlock[]): string[] {
  const names: string[] = [];
  for (const block of varBlocks) {
    if (block.blockType !== "VAR_INPUT" && block.blockType !== "VAR_IN_OUT") {
      continue;
    }
    for (const decl of block.declarations) names.push(...decl.names);
  }
  return names;
}

/**
 * Replace every RefExpression under `root` with a one-argument call named REF
 * when `shouldRewrite` is true. An explicit stack: a chain of binary
 * operators nests as deep as it has terms.
 */
function rewriteRefExpressions(root: unknown, shouldRewrite: boolean): void {
  if (!shouldRewrite) return;
  const pending: object[] = [];
  // Each object met, with what stands in its place
  const seen = new Map<object, object>();
  const visit = (value: unknown): unknown => {
    if (value === null || typeof value !== "object") return value;
    const known = seen.get(value);
    if (known !== undefined) return known;
    const record = value as Record<string, unknown>;
    if (record.kind !== "RefExpression" || record.operand === undefined) {
      seen.set(value, value);
      pending.push(value);
      return value;
    }
    const operand = record.operand as Expression;
    const span =
      (record.sourceSpan as SourceSpan | undefined) ?? operand.sourceSpan;
    const argument: Argument = {
      kind: "Argument",
      sourceSpan: span,
      isOutput: false,
      value: operand,
    };
    const call = {
      kind: "FunctionCallExpression",
      sourceSpan: span,
      functionName: "REF",
      arguments: [argument],
    } satisfies FunctionCallExpression;
    seen.set(value, call);
    pending.push(argument);
    return call;
  };
  visit(root);
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (Array.isArray(node)) {
      const items = node as unknown[];
      for (let i = 0; i < items.length; i++) items[i] = visit(items[i]);
    } else if (node instanceof Map) {
      const map = node as Map<unknown, unknown>;
      for (const [key, item] of map) map.set(key, visit(item));
    } else {
      const record = node as Record<string, unknown>;
      for (const key of Object.keys(record)) record[key] = visit(record[key]);
    }
  }
}

/** The unit declares its own FUNCTION or global TRUNC, which a `TRUNC(x)` call then names. */
function declaresTrunc(ast: CompilationUnit): boolean {
  return (
    declarationNamed(ast.functions, "TRUNC") !== undefined ||
    [
      ...ast.globalVarBlocks,
      ...ast.configurations.flatMap((c) => c.varBlocks),
    ].some((b) =>
      b.declarations.some((d) =>
        d.names.some((n) => n.toUpperCase() === "TRUNC"),
      ),
    )
  );
}

/** The index expressions of the subscripts on a call result. */
function callResultIndices(expr: CallResultAccessExpression): Expression[] {
  return expr.accessChain.flatMap((step) =>
    step.kind === "subscript" ? step.indices : [],
  );
}

/** `(INT, VAR_IN_OUT REAL) : BOOL`: a METHOD's parameters, inputs without their kind, and result. */
function signatureText(method: MethodDeclaration): string {
  const params = signatureParams(method).map(({ type, blockType }) =>
    blockType === "VAR_INPUT"
      ? typeText(type)
      : `${blockType} ${typeText(type)}`,
  );
  return `(${params.join(", ") || "void"}) : ${method.returnType === undefined ? "void" : typeText(method.returnType)}`;
}

/**
 * A key equal for two types the C++ signature spells alike (an alias is its
 * own C++ type, a STRING carries its length by value and by reference).
 */
function cppTypeKey(type: TypeReference): string {
  const written = type.name.toUpperCase();
  // An ARRAY written in place: its bounds and elements say it all
  const name = written.startsWith("__INLINE_ARRAY_")
    ? "ARRAY"
    : canonicalElementaryName(written);
  const maxLength = type.maxLength;
  const dims = type.arrayDimensions;
  const element = type.elementTypeName;
  const ref =
    type.referenceChain !== undefined
      ? type.referenceChain.join(" ")
      : (type.referenceKind ?? "none");
  const isString = name === "STRING" || name === "WSTRING";
  // A length named by a constant is not resolved here: "*" matches any.
  const len = !isString
    ? ""
    : typeof maxLength === "string"
      ? "(*)"
      : `(${maxLength ?? 254})`;
  // A variable-length array keeps its element in the synthetic name only
  const vla = dims === undefined && /^__VLA_\d+D_/.test(name);
  const elementName = canonicalElementaryName(
    (element ?? (vla ? name.replace(/^__VLA_\d+D_/, "") : "")).toUpperCase(),
  );
  const elementIsString = elementName === "STRING" || elementName === "WSTRING";
  const elementLen = !elementIsString
    ? ""
    : typeof type.elementMaxLength === "string"
      ? "(*)"
      : `(${type.elementMaxLength ?? 254})`;
  const elementRefs = (type.elementReferenceChain ?? []).join(" ");
  const elementText = `${elementRefs}${elementRefs === "" ? "" : " "}${elementName}${elementLen}`;
  const arr =
    dims !== undefined
      ? `[${dims.map((d) => `${d.start}..${d.end}`).join(",")}] OF ${elementText}`
      : vla
        ? `[*] OF ${elementText}`
        : "";
  return `${ref} ${name}${len}${arr}`;
}

/** Two cppTypeKey results name the same C++ type ("(*)" is any length). */
function sameCppType(a: string, b: string): boolean {
  if (a === b) return true;
  if (!a.includes("(*)") && !b.includes("(*)")) return false;
  const strip = (k: string): string => k.replace(/\([^)]*\)/, "");
  return strip(a) === strip(b);
}

/** `POINTER TO `, `REF_TO `, `REFERENCE TO ` prefixes for a reference chain. */
function referencePrefix(kinds: readonly string[]): string {
  return kinds
    .map((kind) =>
      kind === "pointer_to"
        ? "POINTER TO "
        : kind === "ref_to"
          ? "REF_TO "
          : kind === "reference_to"
            ? "REFERENCE TO "
            : "",
    )
    .join("");
}

/** A type as written, with its STRING length and reference levels. */
function typeText(type: TypeReference): string {
  const upper = type.name.toUpperCase();
  const vla = type.arrayDimensions === undefined && /^__VLA_\d+D_/.test(upper);
  if (type.arrayDimensions !== undefined || vla) {
    const rank = /^__VLA_(\d+)D_/.exec(upper);
    const dims =
      type.arrayDimensions !== undefined
        ? `[${type.arrayDimensions.map((d) => `${d.start}..${d.end}`).join(", ")}]`
        : `[${Array.from({ length: vlaRankCount(rank?.[1]) }, () => "*").join(", ")}]`;
    const element = (
      type.elementTypeName ?? (vla ? upper.replace(/^__VLA_\d+D_/, "") : "")
    ).toUpperCase();
    const refs = referencePrefix(type.elementReferenceChain ?? []);
    const len =
      type.elementMaxLength === undefined
        ? ""
        : `(${String(type.elementMaxLength)})`;
    const outer = referencePrefix(
      type.referenceChain ??
        ((type.referenceKind ?? "none") === "none" ? [] : [type.referenceKind]),
    );
    return `${outer}ARRAY${dims} OF ${refs}${element}${len}`;
  }
  const chain =
    type.referenceChain ??
    ((type.referenceKind ?? "none") === "none" ? [] : [type.referenceKind]);
  const text =
    type.maxLength === undefined
      ? type.name
      : `${type.name}(${String(type.maxLength)})`;
  return `${referencePrefix(chain)}${text}`;
}

/** Member `member` of PROGRAM `prog`: its declared type and block; undefined when it has none. */
function programMember(
  prog: ProgramDeclaration,
  member: string,
): { type: string; blockType: string } | undefined {
  const upper = member.toUpperCase();
  for (const block of prog.varBlocks) {
    for (const decl of block.declarations) {
      if (decl.names.some((n) => n.toUpperCase() === upper)) {
        return { type: decl.type.name, blockType: block.blockType };
      }
    }
  }
  return undefined;
}

/** A member of function block `fbName` (or of a base): where and how it is declared. */
function testMemberOf(
  tables: SymbolTables,
  fbName: string,
  member: string,
):
  | {
      owner: string;
      kind: "input" | "output" | "inout" | "internal" | "external";
      access?: VarAccess;
      /** The owner is a library block: its storage never opens to a test. */
      library?: boolean;
      type: string;
      /** The member's full declared type, carrying array/reference shapes. */
      typeRef?: TypeReference;
    }
  | undefined {
  const upper = member.toUpperCase();
  const seen = new Set<FunctionBlockSymbol>();
  let fb = tables.lookupFunctionBlock(fbName);
  while (fb !== undefined && !seen.has(fb)) {
    seen.add(fb);
    const named = (v: { name: string }): boolean =>
      v.name.toUpperCase() === upper;
    const kinds = {
      VAR: "internal",
      VAR_TEMP: "internal",
      VAR_EXTERNAL: "external",
      VAR_INPUT: "input",
      VAR_OUTPUT: "output",
      VAR_IN_OUT: "inout",
    } as const;
    for (const block of fb.declaration.varBlocks) {
      const decl = block.declarations.find((d) =>
        d.names.some((n) => n.toUpperCase() === upper),
      );
      if (decl === undefined) continue;
      const kind = (
        kinds as Partial<Record<string, (typeof kinds)[keyof typeof kinds]>>
      )[block.blockType];
      if (kind === undefined) return undefined;
      const access = block.access?.[0];
      return {
        owner: fb.name,
        kind,
        type: decl.type.name,
        typeRef: decl.type,
        ...(access !== undefined ? { access } : {}),
        ...(fb.libraryName !== undefined ? { library: true } : {}),
      };
    }
    const lib = (
      [
        [fb.inputs, "input"],
        [fb.outputs, "output"],
        [fb.inouts, "inout"],
        [fb.locals, "internal"],
        [fb.temps ?? [], "internal"],
      ] as const
    )
      .map(([list, kind]) => ({ hit: list.find(named), kind }))
      .find((x) => x.hit !== undefined);
    if (lib?.hit !== undefined) {
      return {
        owner: fb.name,
        kind: lib.kind,
        type: lib.hit.declaration.type.name,
        typeRef: lib.hit.declaration.type,
        ...(lib.hit.access !== undefined ? { access: lib.hit.access } : {}),
        ...(fb.libraryName !== undefined ? { library: true } : {}),
      };
    }
    fb = tables.lookupFunctionBlockBase(fb);
  }
  return undefined;
}

/** A POINTER TO or REF_TO level: `p[i]` and `p^` reach its target. */
function isPointerLevel(kind: string | undefined): boolean {
  return kind === "pointer_to" || kind === "ref_to";
}
