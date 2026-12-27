// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Abstract Syntax Tree Definitions
 *
 * This module defines the AST node types used throughout the compiler.
 * The AST is produced by the CST visitor from the parser output.
 */

import type { CompileError, SourceSpan } from "../types.js";
import type { ResolvedDialect } from "../dialect.js";
import type { MemoryFunction } from "../semantic/memory-roles.js";

// =============================================================================
// Base Types
// =============================================================================

/**
 * Base interface for all AST nodes.
 */
export interface ASTNode {
  /** Node type discriminator */
  readonly kind: string;

  /** Source location of this node */
  sourceSpan: SourceSpan;

  /** Parent node (set during tree construction) */
  parent?: ASTNode;

  /**
   * Set where the compiler wrote a form out: "node" has no text of its own but
   * holds parts that do, "copy" repeats a part or stands for no text at all.
   * Editor queries leave both out.
   */
  made?: "node" | "copy";

  /** Owning library of a top-level declaration in a multi-library group compile. */
  libraryOwner?: string;

  /** The `label :` prefixes before this statement; needs feature statement_labels. */
  statementLabels?: StatementLabel[];
}

/** A `label :` before a statement. */
export interface StatementLabel extends SourceSpan {
  name: string;
}

/**
 * Base interface for typed AST nodes (after semantic analysis).
 */
export interface TypedNode extends ASTNode {
  /** An index or a call written once but used by several expressions of this number: computed once. */
  computedOnce?: number;
  /** Set by the type checker on a POINTER TO read through a call or PROPERTY in a + / - chain. */
  pointerTerm?: true;
  /** Set by the type checker on an untyped REAL constant in the list of an integer or bit string ARRAY. */
  realIntoInteger?: true;
  /** Set by the type checker on a REAL stored in an alias or subrange of this integer type, which C++ holds without a wrapper. */
  realStoredAs?: string;
  /** Set by the type checker on a TIME, DATE, TOD or DT stored in an alias of its long form, which C++ holds without a wrapper. */
  storedInLongForm?: true;
  /** Set by the type checker on an argument C++ would cut to the base of the parameter's subrange: checked where it is passed. */
  passedToSubrange?: {
    type: Omit<TypeReference, "kind" | "sourceSpan" | "isReference">;
    name: string;
  };
  /** Resolved type after type checking */
  resolvedType?: IECType;
  /** Set by the type checker on `p^` of a CHAR compared with `<` or MIN, which has no resolvedType. */
  dereferencedChar?: true;
  /** Set by the analyzer on an initial value that is a constant inside its variable's subrange. */
  withinSubrange?: true;
  /**
   * Set by the type checker on an address (`ADR(x)`, `REF(x)`, `ADR(x) + n`)
   * stored in a 64-bit integer that is a TYPE alias or subrange, or a REF
   * stored in any 64-bit integer: that integer's type name, converted to.
   */
  addressInto?: string;
  /**
   * Set by the type checker on a SEL/MUX of addresses (`ADR(x)`) passed to a
   * POINTER TO or REF_TO input of that type: codegen converts the selected
   * address to the input's pointer type.
   */
  selectedAddress?: true;

  /** An integer stored in a POINTER TO (feature integer_into_pointer). */
  integerAddress?: true;
  /**
   * Set by the type checker on an enumeration value stored in its base
   * elementary type (`u := E.A`): the base type name, cast to in C++.
   */
  enumBaseCast?: string;
  /**
   * Set by the type checker on a REAL element of a list for a BOOL, or a
   * constant its element type does not hold: the type it is cast to in C++.
   */
  narrowedTo?: string;
  /** The enumeration's C++ type name, for the cast through it. */
  enumBaseFrom?: string;
  /** Set when an arithmetic expression on an enumeration yields that enumeration. */
  enumResultCast?: string;
  /** The base elementary type of {@link enumResultCast}, cast to before it. */
  enumResultBase?: string;
  /**
   * Set on enumeration arithmetic used as a number wider than its base type:
   * "operand" keeps the value uncut, "target" casts it to enumBaseCast only.
   */
  enumWide?: "operand" | "target";
  /** Set on an integer given to MAX, MIN or LIMIT (feature same_width_comparison): the type compared in. */
  selectAs?: "DINT" | "LINT" | "UDINT" | "ULINT";
  /**
   * Set on arithmetic of narrow unsigned integers that may be below 0 (`us - 5`),
   * and on a selection of it: the signed type its value has in C++.
   */
  signedAs?: "DINT" | "LINT";
  /** Set on `-` of an unsigned integer (feature signed_negation): the signed type of its value. */
  signedNegation?: "DINT" | "LINT";
  /** Set on NOT of a signed integer (feature unsigned_not): the unsigned type of its value. */
  unsignedNot?: string;
  /** Set when a value is stored in an enumeration type: that C++ enum's name. */
  enumTargetCast?: string;
  /** Set when a CHAR is compared with an integer under the vendor relaxation. */
  charIntegerCompare?: "left" | "right";
  /**
   * Set by the type checker on a CASE label naming a constant: its C++ name
   * is an IECVar, not a constant expression, so codegen compares the selector.
   */
  caseCompare?: true;
  /** Set on a derived STRUCT value stored in a base STRUCT: type names to copy between. */
  structCopyFrom?: string;
  structCopyTo?: string;
  /** Set on an output capture target: derived output STRUCT type -> base target STRUCT type. */
  structCaptureFrom?: string;
  structCaptureTo?: string;
  /** Set on an output capture target of another type than the output, one of them an enumeration: the casts of the captured value. */
  enumCapture?: { base?: string; from?: string; target?: string };
  /** Set by the type checker on a `=>` target of an integer alias that takes a REAL output: the integer type. */
  realCapture?: string;
  /** Set on a VAR_IN_OUT argument of another enumeration of the same base type: both types and the base. */
  inOutEnum?: { base: string; param?: string; arg?: string };
  /** Set on a STRING or WSTRING argument longer than its VAR_IN_OUT: a copy of its start keeps the rest. */
  inOutStringStart?: true;
}

// =============================================================================
// Type System
// =============================================================================

/**
 * Base interface for IEC types.
 */
export interface IECType {
  readonly typeKind: string;
}

/**
 * Elementary type (BOOL, INT, REAL, etc.)
 */
export interface ElementaryType extends IECType {
  typeKind: "elementary";
  name: string;
  sizeBits: number;
}

/**
 * Array type
 */
export interface ArrayType extends IECType {
  typeKind: "array";
  elementType: IECType;
  dimensions: Array<{ start: number; end: number }>;
}

/**
 * Structure type
 */
export interface StructType extends IECType {
  typeKind: "struct";
  name: string;
  fields: Map<string, IECType>;
}

/**
 * Enumeration type
 */
export interface EnumType extends IECType {
  typeKind: "enum";
  name: string;
  values: string[];
}

/**
 * Reference type (REF_TO)
 */
export interface ReferenceType extends IECType {
  typeKind: "reference";
  referencedType: IECType;
  isImplicitDeref: boolean; // true for REFERENCE_TO (CODESYS), false for REF_TO
}

/**
 * Function block type
 */
export interface FunctionBlockType extends IECType {
  typeKind: "functionBlock";
  name: string;
  inputVars: Map<string, IECType>;
  outputVars: Map<string, IECType>;
  inoutVars: Map<string, IECType>;
}

// =============================================================================
// Compilation Unit
// =============================================================================

/**
 * Root node representing a complete compilation unit.
 */
export interface CompilationUnit extends ASTNode {
  kind: "CompilationUnit";
  programs: ProgramDeclaration[];
  functions: FunctionDeclaration[];
  functionBlocks: FunctionBlockDeclaration[];
  interfaces: InterfaceDeclaration[];
  types: TypeDeclaration[];
  configurations: ConfigurationDeclaration[];
  globalVarBlocks: VarBlock[];
  /** Top-level `ACTION Owner.Name ... END_ACTION` blocks (owner set). */
  actions: ActionDeclaration[];
  /** The `REFERENCE TO ARRAY[..]` alias TYPEs lowered to the inline form and removed from {@link types}. */
  referenceArrayAliases?: TypeDeclaration[];
  /** Set by the analyzer: per scope, the upper-cased variables another one's C++ name takes (member-mangling.ts). */
  memberNameCollisions?: Record<string, string[]>;
  /** Set by the analyzer: per upper-cased block, the METHODs whose written name a renamed member takes (member-mangling.ts). */
  methodNameCollisions?: Record<string, string[]>;
  /** Set by the analyzer: per upper-cased block or INTERFACE, the METHODs of another library that hide a type it uses (member-mangling.ts). */
  methodsHidingTypes?: Record<string, string[]>;
  /** In a library compile: upper-case C++ name of a TYPE, block or INTERFACE → its declared name, where they differ. */
  declaredTypeNames?: ReadonlyMap<string, string>;
  /** Labels written before a bare `;` statement, which produced no statement node. */
  orphanStatementLabels?: SourceSpan[];
  /** The loaded libraries' FUNCTIONs that have a role (memory-roles.ts), by upper-cased name. */
  memoryFunctions?: ReadonlyMap<string, MemoryFunction>;
  /** The feature plain_en_eno: a declared EN or ENO has no effect on a call. */
  plainEnEno?: true;
}

/**
 * ACTION declaration: a named statement block of a PROGRAM or FUNCTION_BLOCK.
 * `owner` is set only for the top-level form `ACTION Owner.Name`.
 */
export interface ActionDeclaration extends ASTNode {
  kind: "ActionDeclaration";
  owner?: string;
  name: string;
  body: Statement[];
}

// =============================================================================
// Program Organization Units
// =============================================================================

/**
 * PROGRAM declaration
 */
export interface ProgramDeclaration extends ASTNode {
  kind: "ProgramDeclaration";
  name: string;
  /** The access specifier after the keyword (`FUNCTION INTERNAL F`). */
  access?: DeclaredAccess;
  /** Span of a `;` after the header; needs feature pou_header_semicolon. */
  headerSemicolon?: SourceSpan;
  varBlocks: VarBlock[];
  /** METHODs declared in the PROGRAM (the dialect feature program_methods). */
  methods: MethodDeclaration[];
  /** ACTION blocks written inside the PROGRAM, after its body. */
  actions: ActionDeclaration[];
  body: Statement[];
}

/**
 * FUNCTION declaration
 */
export interface FunctionDeclaration extends ASTNode {
  kind: "FunctionDeclaration";
  name: string;
  /** The access specifier after the keyword (`FUNCTION INTERNAL F`). */
  access?: DeclaredAccess;
  /** Span of a `;` after the header; needs feature pou_header_semicolon. */
  headerSemicolon?: SourceSpan;
  /** Absent for a FUNCTION without a result. */
  returnType?: TypeReference;
  /** Set by type-defaults on an array result type: every element at its element default (Table 11). */
  resultDefault?: ArrayLiteralExpression;
  varBlocks: VarBlock[];
  body: Statement[];
  /** Set by `{attribute 'linkalways'}`: compiled though no PROGRAM uses it. */
  linkAlways?: true;
}

/**
 * FUNCTION_BLOCK declaration
 */
export interface FunctionBlockDeclaration extends ASTNode {
  kind: "FunctionBlockDeclaration";
  name: string;
  /** The access specifier after the keyword (`FUNCTION INTERNAL F`). */
  access?: DeclaredAccess;
  /** Span of a `;` after the header; needs feature pou_header_semicolon. */
  headerSemicolon?: SourceSpan;
  isAbstract: boolean;
  isFinal: boolean;
  extends?: string;
  /** The way a refused circular EXTENDS, taken off `extends`, goes round (`A EXTENDS B EXTENDS A`). */
  circularExtends?: string;
  implements?: string[];
  varBlocks: VarBlock[];
  methods: MethodDeclaration[];
  properties: PropertyDeclaration[];
  /** ACTION blocks written inside the FUNCTION_BLOCK, after its body. */
  actions: ActionDeclaration[];
  body: Statement[];
  /** Set by `{attribute 'linkalways'}`: compiled though no PROGRAM uses it. */
  linkAlways?: true;
  /** Set by `{attribute 'enable_dynamic_creation'}`: `__NEW` may create it. */
  dynamicCreation?: true;
  /** The upper-case METHOD and PROPERTY names of the library blocks it extends (set by the analyzer). */
  libraryBaseMembers?: { methods: string[]; properties: string[] };
  /** Upper-case names a bare call means a FUNCTION by, though a base has a PRIVATE METHOD of the name (markFunctionsPastPrivate). */
  functionsPastPrivate?: ReadonlySet<string>;
  /** Set by the analyzer: globals it names though a base has a PRIVATE member of the name, each by an `alias` its class declares. */
  globalAliases?: Array<{ name: string; alias: string }>;
}

/**
 * Visibility modifier for OOP members
 */
export type Visibility = "PUBLIC" | "PRIVATE" | "PROTECTED";

/**
 * METHOD declaration within a Function Block
 */
export interface MethodDeclaration extends ASTNode {
  /** A derived block calls this PROTECTED method on another instance (set by the analyzer). */
  calledOnAnother?: boolean;
  kind: "MethodDeclaration";
  name: string;
  /** Span of a `;` after the header; needs feature pou_header_semicolon. */
  headerSemicolon?: SourceSpan;
  visibility: Visibility;
  /** Written without an access specifier: PUBLIC, and PROTECTED under `--dialect iec-3`. */
  defaultAccess?: true;
  /** Declared INTERNAL: PUBLIC where declared, PROTECTED to the programs that load the library. */
  internal?: true;
  /** The access specifier of a METHOD of an INTERFACE; needs feature interface_access_specifiers. */
  prototypeAccess?: DeclaredAccess;
  isAbstract: boolean;
  isFinal: boolean;
  isOverride: boolean;
  returnType?: TypeReference;
  /** Set by type-defaults on an array result type: every element at its element default (Table 11). */
  resultDefault?: ArrayLiteralExpression;
  varBlocks: VarBlock[];
  body: Statement[];
  /** True when the method is a lowered ACTION (needs no feature in a PROGRAM). */
  fromAction?: boolean;
  /** True when the method holds the body of a property accessor that declares locals. */
  fromAccessor?: boolean;
  /**
   * Locals renamed so the program's member of the same name stays reachable
   * as `PRG_A.name` (see `lowerProgramSelfMembers`): the internal name and
   * the name as written.
   */
  renamedLocals?: Array<{ internal: string; name: string }>;
  /** Span of the method's name. */
  nameSpan?: SourceSpan;
  /** A library's METHOD: the C++ name its manifest records, when not `name`. */
  cppName?: string;
  /** A METHOD an inherited PROPERTY hides: its declared name, by which an INTERFACE reaches it. */
  hiddenName?: string;
}

/**
 * INTERFACE declaration (top-level POU)
 */
export interface InterfaceDeclaration extends ASTNode {
  kind: "InterfaceDeclaration";
  name: string;
  /** The access specifier after the keyword (`FUNCTION INTERNAL F`). */
  access?: DeclaredAccess;
  extends?: string[];
  /** As for a FUNCTION_BLOCK. */
  circularExtends?: string;
  methods: MethodDeclaration[];
  /** PROPERTY prototypes (feature property); each accessor present has no body. */
  properties: PropertyDeclaration[];
  /** Set on the interface of a library archive, added for analysis: that library's name. Its C++ is the library's. */
  library?: string;
  /** Bare ST names this emitted library interface also answers to (the first-loaded archive's original name). */
  aliases?: string[];
}

/**
 * PROPERTY declaration within a Function Block
 */
export interface PropertyDeclaration extends ASTNode {
  kind: "PropertyDeclaration";
  name: string;
  type: TypeReference;
  /** Set by type-defaults on an array result type: every element at its element default (Table 11). */
  resultDefault?: ArrayLiteralExpression;
  visibility: Visibility;
  /** Declared INTERNAL, as for a METHOD. */
  internal?: true;
  /** ABSTRACT: its accessors have no body, a derived block gives them one. */
  isAbstract?: true;
  isFinal?: true;
  isOverride?: true;
  /** Span of a trailing `;` after the property header; needs feature property_header_semicolon. */
  headerSemicolon?: SourceSpan;
  getter?: Statement[];
  setter?: Statement[];
  /** GET's own access specifier, which replaces the PROPERTY's. */
  getterAccess?: DeclaredAccess;
  /** SET's own access specifier, which replaces the PROPERTY's. */
  setterAccess?: DeclaredAccess;
  /** The declaration part of GET, when it declares anything; lowered to `getterMethod`. */
  getterVarBlocks?: VarBlock[];
  /** The declaration part of SET, when it declares anything; lowered to `setterMethod`. */
  setterVarBlocks?: VarBlock[];
  /** The method holding the body of a GET that declares locals; `getter` is then empty. */
  getterMethod?: string;
  /** The method holding the body of a SET that declares locals; `setter` is then empty. */
  setterMethod?: string;
}

// =============================================================================
// Variable Declarations
// =============================================================================

/**
 * Variable block type
 */
export type VarBlockType =
  | "VAR"
  | "VAR_INPUT"
  | "VAR_OUTPUT"
  | "VAR_IN_OUT"
  | "VAR_EXTERNAL"
  | "VAR_GLOBAL"
  | "VAR_TEMP"
  | "VAR_INST";

/**
 * Variable block (VAR, VAR_INPUT, etc.)
 */
export interface VarBlock extends ASTNode {
  kind: "VarBlock";
  blockType: VarBlockType;
  isConstant: boolean;
  /**
   * True for `RETAIN` and for `PERSISTENT`.
   *
   * PERSISTENT is folded in rather than tracked separately: CODESYS
   * distinguishes them (PERSISTENT also survives a program download) and this
   * toolchain does not implement that yet, so the honest mapping is the weaker
   * guarantee both share. Splitting them would mean claiming a guarantee
   * nothing delivers.
   */
  isRetain: boolean;
  /**
   * True when the block spelled `NON_RETAIN` explicitly.
   *
   * Semantically the default — a plain `VAR` is already non-retained — so
   * nothing downstream branches on it. It is recorded so the qualifier is not
   * silently dropped by anything that reproduces source from the AST (the LSP
   * formatter, `--decompile-lib`), and so `NON_RETAIN` combined with `RETAIN`
   * can be reported as the contradiction it is.
   */
  isNonRetain: boolean;
  /** A `VAR_STAT` (feature var_stat), whose blockType is `VAR`: one for all calls and instances. */
  isStatic?: true;
  /** Where the block spells `PERSISTENT`; needs feature persistent_variables. */
  persistentSpan?: SourceSpan;
  declarations: VarDeclaration[];
  /** Global variable list of a top-level VAR_GLOBAL block (feature named_global_lists). */
  globalListName?: string;
  /** Set by `{attribute 'qualified_only'}`: its variables are reached only qualified by the list name. */
  qualifiedOnly?: true;
  /** Set by `{attribute 'linkalways'}`: its list is compiled though no PROGRAM uses it. */
  linkAlways?: true;
  /** The enumeration with a bare value of this block's variables' name, which made the block qualified-only. */
  enumWithName?: string;
  /**
   * The RESOURCE that declares this block of a CONFIGURATION. A resource's
   * blocks are kept with the configuration's, so its globals are created and
   * reached as the configuration's are.
   */
  resourceName?: string;
  /**
   * Variable access specifiers written after the keyword (Ed. 3 Table 53,
   * 11a-11d), in source order; absent when none. PROTECTED is the default.
   */
  access?: VarAccess[];
}

/** A variable access specifier of a VAR section. */
export type VarAccess = "PUBLIC" | "PRIVATE" | "PROTECTED" | "INTERNAL";

/** An access specifier and where it is written. */
export interface DeclaredAccess {
  specifier: VarAccess;
  span: SourceSpan;
}

/**
 * Single variable declaration
 */
export interface VarDeclaration extends ASTNode {
  kind: "VarDeclaration";
  names: string[];
  /** Value of an `{attribute 'implicit-parameter' := '...'}` written right before a FUNCTION input. */
  implicitParameter?: string;
  /** Global list aliases of these names (`LIST__NAME`), emitted as C++ references (feature named_global_lists). */
  listAliases?: Array<{ name: string; alias: string }>;
  /** Each name renamed `LIST__NAME` because two lists declare it → its name as declared (feature named_global_lists). */
  listRenames?: Record<string, string>;
  type: TypeReference;
  initialValue?: Expression;
  /**
   * A temporary of an IL accumulator that holds a calculation of this type:
   * `type` is wider, as the C++ calculates (semantic/il-accumulators.ts).
   */
  calculatedAs?: ElementaryType;
  /** `x : BOOL R_EDGE`: the block reads the input's edge (lower-edge-inputs.ts). */
  edge?: { kind: "R_EDGE" | "F_EDGE"; span: SourceSpan };
  /** Initialised with `REF= x`; the builder stores it as `:= REF(x)`. */
  refAssign?: true;
  /** Set on a STRUCT field whose TYPE's default reads a global or calls a FUNCTION, which a constant expression cannot. */
  defaultNeedsGlobals?: true;
  /**
   * A STRUCT field whose default needs a field declared after it: the fields
   * the default reads, upper case, each after those its own default reads.
   */
  defaultReadsFields?: string[];
  /** Set by lower-input-defaults.ts on a FUNCTION input whose default reads another input: no caller can evaluate it. */
  defaultAtCall?: true;
  /** A library STRUCT field's C++ name, where its archive records it renamed. */
  libraryCppName?: string;
  /** A field a STRUCT inherits from a library STRUCT: its default is that STRUCT's (`LS{}.A` in C++). */
  libraryDefault?: { struct: string; field: string };
  /** A library's `VAR_GLOBAL CONSTANT`, registered as a variable. */
  libraryConstant?: true;
  /** The `AT` operand verbatim: a `%` location, or an OpenPLC alias name. */
  address?: string;
  /**
   * Which form {@link address} took.
   *
   * `"direct"` is an IEC `%` location. `"alias"` is a bare identifier, which
   * the OpenPLC Editor uses as a symbolic name for an I/O channel and resolves
   * to a real address before compiling. Absent when there is no address.
   *
   * Consumers that need a compilable location must check this: an alias is
   * accepted by the parser for the editor's benefit, never by a compile.
   */
  addressKind?: "direct" | "alias";
  /**
   * Span of the `AT` operand itself, so a caller can read it back from the
   * original source. The lexer upper-cases identifiers, so {@link address}
   * loses the spelling the user typed — an editor that writes the declaration
   * back to disk has to slice the source to keep `Motor_Start` from becoming
   * `MOTOR_START`. Absent when there is no address.
   */
  addressSpan?: SourceSpan;
  /**
   * Span of each declared name, positionally matching {@link names}, for the
   * same reason as {@link addressSpan}: the AST holds the folded-case name and
   * only the source holds the user's spelling.
   */
  nameSpans?: SourceSpan[];
  /** Init arguments `fb : FB_A(p := 1)` in source order (feature fb_init). */
  fbInitArguments?: Argument[];
  /** The number of lists of `ARRAY[0..1] OF FB[(1), (2)]`; each argument has its `initElement`. */
  fbInitLists?: number;
  /** A global whose FB_init work changes nothing that is read of it (set by the type checker). */
  fbInitUnread?: true;
  /** Upper-case earlier globals whose FB_init runs before this declaration is created. */
  fbInitBeforeGlobals?: string[];
  /** Span of the `(` that opens {@link fbInitArguments}. */
  fbInitSpan?: SourceSpan;
  /** Named init arguments written without values (`X := ,`), kept for validation. */
  omittedInitArguments?: Argument[];
  /** Empty init parentheses (`fb : FBType();`): valid only on an FB instance. */
  emptyInitParens?: true;
  /** Span of a trailing comma in the init argument list; needs feature trailing_call_commas. */
  initTrailingComma?: SourceSpan;
}

// =============================================================================
// Type Declarations
// =============================================================================

/**
 * TYPE declaration block
 */
export interface TypeDeclaration extends ASTNode {
  kind: "TypeDeclaration";
  name: string;
  /** The access specifier after the keyword (`FUNCTION INTERNAL F`). */
  access?: DeclaredAccess;
  definition: TypeDefinition;
  /**
   * Default value attached to the type itself
   * (`TYPE Temp : REAL := 25.0; END_TYPE`, `TYPE Origin : Point := (x := 0.0);`).
   *
   * IEC 61131-3 Annex B.1.3.3 `initialized_simple_type_declaration` /
   * `initialized_structure` / `initialized_array_type_declaration`. Applied to
   * every declaration of the type that does not carry its own initialiser — see
   * `applyTypeDefaults` in the AST builder.
   */
  defaultValue?: Expression;
  /** The default as a library's archive records it, where a FUNCTION made for it stands for a call. */
  libraryDefault?: Expression;
  /** Base of `TYPE X EXTENDS Base : STRUCT`; needs the feature struct_extends. */
  extends?: TypeReference;
  /** The EXTENDS keyword of {@link extends}. */
  extendsKeywordSpan?: SourceSpan;
  /** Set by `{attribute 'qualified_only'}`: an enumeration's members are reached only qualified. */
  qualifiedOnly?: true;
  /** With `qualifiedOnly`, on a library's enumeration: an expected type still reaches the bare members. */
  valuesByType?: true;
  /** Set by `{attribute 'strict'}`: an enumeration takes its own values only and no arithmetic. */
  strictEnum?: true;
  /** Set by `{attribute 'enable_dynamic_creation'}`: `__NEW` may create it. */
  dynamicCreation?: true;
  /** Set on a TYPE hoisted from an inline enumeration or subrange. */
  inline?: InlineTypeOrigin;
  /** Set on a TYPE hoisted from the element of an array of arrays: the element as written. */
  inlineElement?: string;
  /** Set on such a TYPE whose bounds or lengths name a constant: the scope that resolves them. */
  inlineScope?: InlineElementScope;
  /** The STRUCT keyword of `TYPE X STRUCT`, written without the colon; needs the feature type_colon_optional. */
  colonOmittedSpan?: SourceSpan;
  /** Set on a library's subrange TYPE that its archive records a `subrangeLow` for (its definition is the base). */
  librarySubrange?: { low: string; high?: string };
  /** `__SYSTEM.AnyType` or `__SYSTEM.TYPE_CLASS`, added by any-inputs.ts: its C++ is the runtime's (iec_any.hpp), never emitted. */
  systemType?: true;
}

/** Where a hoisted inline type was written. */
export interface InlineTypeOrigin {
  /** First variable of the declaration. */
  variable: string;
  /** POU, type or TEST that holds the declaration. */
  container: string;
  /** POU whose bodies see the members; absent for global, CONFIGURATION and STRUCT fields. */
  owner?: string;
}

/**
 * Type definition (struct, enum, array, subrange, or alias)
 */
export type TypeDefinition =
  | StructDefinition
  | EnumDefinition
  | ArrayDefinition
  | SubrangeDefinition
  | TypeReference;

/**
 * Structure definition
 */
export interface StructDefinition extends ASTNode {
  kind: "StructDefinition";
  /** With a base (`EXTENDS`), the inherited declarations first, then the own ones. */
  fields: VarDeclaration[];
  /**
   * Number of leading {@link fields} copied from the base chain by the
   * analyzer (feature struct_extends). Absent on a STRUCT without a base.
   */
  inheritedDeclarations?: number;
  /**
   * Set on `UNION ... END_UNION` (feature union): the fields share one
   * storage. Every other pass treats it as a STRUCT with the same fields.
   */
  isUnion?: true;
  /** A library's: see `fbInit` of the manifest's type entry. */
  libraryFbInit?: boolean;
  /** A library's: see `fbExit` of the manifest's type entry. */
  libraryFbExit?: true;
  /** Set on Ed. 3 `STRUCT OVERLAP`, a UNION in every dialect. */
  overlap?: true;
}

/**
 * Enumeration member with optional explicit value
 */
export interface EnumMember extends ASTNode {
  kind: "EnumMember";
  name: string;
  value?: Expression;
}

/**
 * Enumeration definition
 * Supports both simple enums: (RED, YELLOW, GREEN)
 * and typed enums with explicit values: INT (IDLE := 0, RUNNING := 1)
 */
export interface EnumDefinition extends ASTNode {
  kind: "EnumDefinition";
  baseType?: TypeReference;
  members: EnumMember[];
  defaultValue?: string;
  /** Base type written after the value list, `(A, B) DINT`; needs the feature postfix_enum_base. */
  postfixBase?: true;
  /** No base is written and an error on a value leaves open which one the values need. */
  unknownBase?: true;
  /** Span of a trailing comma in the member list; needs feature trailing_enum_commas. */
  trailingComma?: SourceSpan;
}

/**
 * Subrange definition
 * Restricts a base type to a range of values: INT(0..100)
 */
export interface SubrangeDefinition extends ASTNode {
  kind: "SubrangeDefinition";
  baseType: TypeReference;
  lowerBound: Expression;
  upperBound: Expression;
}

/**
 * Array definition
 */
export interface ArrayDefinition extends ASTNode {
  kind: "ArrayDefinition";
  dimensions: ArrayDimension[];
  elementType: TypeReference;
  /** The element written as an inline ARRAY; see {@link InlineArrayElement}. */
  elementArray?: InlineArrayElement;
}

/** The POU, and METHOD in it, an array of arrays' element is declared in. */
export interface InlineElementScope {
  /** The POU's name, or the CONFIGURATION's when `configuration` is set. */
  pou: string;
  configuration?: true;
  method?: string;
  /** The PROPERTY whose accessor declares it. */
  accessor?: { property: string; kind: "get" | "set" };
}

/**
 * The element of an array of arrays, `ARRAY[0..1] OF INT` in
 * `ARRAY[0..2] OF ARRAY[0..1] OF INT` (TwinCAT and CODESYS; IEC 61131-3 wants
 * a type name). Until `lowerInlineArrayElements` declares it as a TYPE, the
 * array's element type name is a placeholder, `__INLINE_ELEMENT`.
 */
export interface InlineArrayElement {
  definition: ArrayDefinition | SubrangeDefinition;
  /** The type as written, for messages: `ARRAY[0..1] OF INT`, `UINT(1..5)`. */
  written: string;
  /** What a POINTER TO points to, or a PROPERTY's or result's type, not an element: the feature array_of_arrays is not asked for. */
  target?: true;
}

/**
 * Array dimension
 * For fixed bounds: start and end are set, isVariableLength is false
 * For variable-length (ARRAY[*]): isVariableLength is true, start/end are undefined
 */
export interface ArrayDimension extends ASTNode {
  kind: "ArrayDimension";
  isVariableLength: boolean;
  start?: Expression;
  end?: Expression;
}

/**
 * Reference kind for type references
 */
export type ReferenceKind = "none" | "ref_to" | "reference_to" | "pointer_to";

/**
 * Type reference (name of a type)
 */
export interface TypeReference extends ASTNode {
  kind: "TypeReference";
  name: string;
  isReference: boolean; // true for REF_TO (for backwards compat)
  referenceKind: ReferenceKind; // more specific: "none", "ref_to", or "reference_to"
  /**
   * Every reference level, outermost first, when there is more than one:
   * `POINTER TO REF_TO INT` is `["pointer_to", "ref_to"]` with `name` "INT".
   * `referenceKind` is always the first entry. Absent for zero or one level,
   * so single-level types are unchanged.
   */
  referenceChain?: ReferenceKind[];
  /**
   * An anonymous type written inside a declaration: `a : (Idle, Running);`
   * or `a : INT(0..100);`. The AST keeps it where it was written; compile
   * lowers it to a TYPE declaration (see `lowerInlineTypes`) and points
   * `name` at that, so it behaves exactly like the declared equivalent.
   */
  inlineDefinition?: EnumDefinition | SubrangeDefinition;
  /**
   * The element of an inline array written as an enumeration (feature
   * inline_enum_elements), until `lowerInlineTypes` declares it as a TYPE.
   */
  elementEnum?: EnumDefinition;
  maxLength?: number | string; // For STRING(n) / WSTRING(n) parameterized length; string for constant names
  /**
   * The length written as an expression, `STRING(GVL.n + 1)` (feature
   * string_length_expressions): `maxLength` is {@link UNRESOLVED_LENGTH} until
   * resolveArrayBounds folds it.
   */
  lengthExpression?: Expression;
  /** {@link lengthExpression} of an inline array's element, for `elementMaxLength`. */
  elementLengthExpression?: Expression;
  arrayDimensions?: Array<{ start: number; end: number }>; // For __INLINE_ARRAY_* types
  elementTypeName?: string; // Element type for inline arrays (e.g. "BYTE" for ARRAY[0..7] OF BYTE)
  /** The element of an inline array written as an inline ARRAY or subrange, or a result written as a subrange; see {@link InlineArrayElement}. */
  elementArray?: InlineArrayElement;
  /** `["LA"]` of a type written `LA.LB.T`, whose `name` is `LB.T`. */
  outerNamespaces?: string[];
  /** In a test file: the platform type written (`XINT`) where `name` is its lowered type. */
  platformTypeName?: string;
  /** In a test file: the platform type written for the element where `elementTypeName` is lowered. */
  platformElementTypeName?: string;
  /** Set when a `REFERENCE TO ARRAY[..]` is written (or held as an element) where no variable, input, member or PROPERTY is declared. */
  misplacedReferenceArray?: true;
  /** Set when a `REF_TO ARRAY[..]` is written where no variable, input, STRUCT member or TYPE is declared. */
  misplacedRefToArray?: true;
  /** A STRUCT member written `BIT` (feature bit_type): `name` is BOOL, stored as one packed bit. */
  bit?: true;
  /** A variable or result written `BIT` in a FUNCTION_BLOCK (feature bit_variables): `name` is BOOL, stored as one. */
  bitVariable?: true;
  /** STRING / WSTRING length of an inline array's element (`ARRAY[0..1] OF STRING(10)`). */
  elementMaxLength?: number | string;
  /** Set when `maxLength` is the dialect's default (feature string_default_80), none written. */
  defaultLength?: true;
  /** Set when `elementMaxLength` is the dialect's default, none written. */
  elementDefaultLength?: true;
  /**
   * The element's reference levels, outermost first, for an inline array of
   * pointers or references: `ARRAY[0..3] OF POINTER TO INT` is
   * `["pointer_to"]` with `elementTypeName` "INT". Absent for plain elements.
   */
  elementReferenceChain?: ReferenceKind[];
  /**
   * An inline array whose bounds the AST builder could not reduce to integers
   * (a global constant, an enumeration value). `resolveArrayBounds` replaces it
   * with `arrayDimensions` on the merged unit; `elementTypeName` is set beside
   * either.
   */
  unresolvedArray?: {
    dimensions: Array<{ start: Expression; end: Expression }>;
  };
  /** A FUNCTION, FUNCTION_BLOCK or METHOD input declared `ANY` or `ANY_<type>`, lowered to `__SYSTEM_ANYTYPE`: the generic name (any-inputs.ts). */
  anyConstraint?: string;
  /** Set on an interface result: what it may refer to, inputs in upper case and `THIS` (returned-instances.ts). */
  resultRefersTo?: string[];
  /** A generic type (`ANY`, `ANY_<type>`) refused where it is written: not reported again as undefined. */
  anyRefused?: true;
  /** Set by library namespace lowering: the library a bare qualified type name came from. */
  libraryQualified?: string;
  /** `maxLength` / `elementMaxLength` names a qualified-only constant of this list, which declares the type (qualifyOwnNames). */
  ownList?: string;
}

// =============================================================================
// Configuration
// =============================================================================

/**
 * CONFIGURATION declaration
 */
export interface ConfigurationDeclaration extends ASTNode {
  kind: "ConfigurationDeclaration";
  name: string;
  varBlocks: VarBlock[];
  resources: ResourceDeclaration[];
  /** Forms that parse and are not supported, each with its refusal. */
  unsupported?: Array<{ message: string; sourceSpan: SourceSpan }>;
}

/**
 * RESOURCE declaration
 */
export interface ResourceDeclaration extends ASTNode {
  kind: "ResourceDeclaration";
  name: string;
  onType: string;
  tasks: TaskDeclaration[];
  programInstances: ProgramInstance[];
}

/**
 * TASK declaration
 */
export interface TaskDeclaration extends ASTNode {
  kind: "TaskDeclaration";
  name: string;
  properties: Map<string, Expression>;
  /** Properties given again, which is an error; `properties` keeps the first. */
  repeatedProperties?: Array<{ name: string; sourceSpan: SourceSpan }>;
}

/**
 * Program instance
 */
export interface ProgramInstance extends ASTNode {
  kind: "ProgramInstance";
  instanceName: string;
  taskName?: string;
  programType: string;
}

// =============================================================================
// Statements
// =============================================================================

/**
 * Union of all statement types
 */
export type Statement =
  | AssignmentStatement
  | RefAssignStatement
  | IfStatement
  | CaseStatement
  | ForStatement
  | WhileStatement
  | RepeatStatement
  | ExitStatement
  | ContinueStatement
  | ReturnStatement
  | FunctionCallStatement
  | ExternalCodePragma
  | DeleteStatement
  | AssertCall
  | AdvanceTimeStatement
  | MockStatement;

/**
 * Assignment statement
 */
export interface AssignmentStatement extends ASTNode {
  kind: "AssignmentStatement";
  target: Expression;
  value: Expression;
  /** One store of a chain `a := b := x;`; needs feature chained_assignments. */
  chained?: true;
  /** In a chain, `value` is the target to its right, read back. */
  readsTarget?: true;
  /** Desugared `FOR i := a TO endVar := value DO` end-variable initialization. */
  permissiveForEnd?: true;
  /** The store of the start of a FOR written out (for-target.ts). */
  forStart?: true;
  /** `SUPER^(x := v)`: the store gives the base's input, a VAR_INPUT CONSTANT too. */
  givesInput?: true;
  /** Set on TwinCAT `target S= value;` or `target R= value;`; needs feature set_reset_assignments. */
  setReset?: "S" | "R";
  /** `target ?= value;` (Ed. 3 6.6.6.7): NULL when the instance does not fit. */
  attempt?: true;
  /**
   * Set by the analyzer in a test file: the store is into a VAR_OUTPUT of an
   * instance the test MOCKs: the count of the target's steps that lead to it,
   * and whether it is a REFERENCE TO, whose own binding the store leaves.
   */
  mockedOutput?: { steps: number; reference: boolean };
  /** Set by the type checker on an attempt: the interface, or the block of the REF_TO, it casts to. */
  attemptType?: { name: string; referenceKind: "none" | "ref_to" };
}

/**
 * REF= assignment statement (bind REFERENCE_TO to a variable)
 */
export interface RefAssignStatement extends ASTNode {
  kind: "RefAssignStatement";
  target: Expression;
  source: Expression;
  /** `r REF= 0` (feature reference_zero): the reference refers to nothing. */
  unbinds?: true;
}

/**
 * Set on a structured statement whose `END_x` keyword is not followed by `;`.
 * The grammar accepts that; `--strict` rejects it, as matiec did.
 */
export interface UnterminatedEnd {
  /** The keyword, e.g. "END_IF". */
  keyword: string;
  /** Where the keyword is. */
  sourceSpan: SourceSpan;
}

/**
 * IF statement
 */
export interface IfStatement extends ASTNode {
  kind: "IfStatement";
  unterminated?: UnterminatedEnd;
  condition: Expression;
  thenStatements: Statement[];
  elsifClauses: ElsifClause[];
  elseStatements: Statement[];
  /** Set when written `RETURN (cond);`: the RETURN statement; needs the feature conditional_return. */
  conditionalReturn?: SourceSpan;
  /** Set for the IL instruction `S x` or `R x`, written `IF acc THEN x := TRUE; END_IF;` (semantic/il-set-reset.ts). */
  ilOperator?: "S" | "R";
  /** Set on the last statement of a FOR written out as a WHILE: its step, which CONTINUE goes to. */
  forAdvance?: true;
}

/**
 * ELSIF clause
 */
export interface ElsifClause extends ASTNode {
  kind: "ElsifClause";
  condition: Expression;
  statements: Statement[];
}

/**
 * CASE statement
 */
export interface CaseStatement extends ASTNode {
  kind: "CaseStatement";
  unterminated?: UnterminatedEnd;
  selector: Expression;
  /** Set by the type checker: two labels, not both integer literals, share a value; the first runs. */
  overlappingLabels?: true;
  cases: CaseElement[];
  elseStatements: Statement[];
}

/**
 * CASE element
 */
export interface CaseElement extends ASTNode {
  kind: "CaseElement";
  labels: CaseLabel[];
  statements: Statement[];
}

/**
 * Case label (single value or range)
 */
export interface CaseLabel extends ASTNode {
  kind: "CaseLabel";
  start: Expression;
  end?: Expression;
  /** The selector compared with `start`, where their signs differ (set by the type checker). */
  startTest?: BinaryExpression;
  /** The selector compared with `end`, likewise. */
  endTest?: BinaryExpression;
  /** Set by the type checker on a constant past every value of the selector: no `case` is built for it. */
  neverMatches?: true;
  /** Set by the type checker (feature same_width_comparison): a constant of the selector's width is its bit pattern. */
  sameWidth?: true;
}

/**
 * FOR statement
 */
export interface ForStatement extends ASTNode {
  kind: "ForStatement";
  /** Set by the type checker for an enumeration as control variable: it steps by its numbers. */
  enumControl?: { type: string; base: string };
  unterminated?: UnterminatedEnd;
  /** Set by the type checker: the type the variable and the end are compared in (feature same_width_comparison). */
  compareAs?: string;
  controlVariable: string;
  /** The global variable list `controlVariable`, already its internal name, is of. */
  globalList?: string;
  start: Expression;
  end: Expression;
  step?: Expression;
  body: Statement[];
  /** Set when the body is written as empty statements only (`DO ; END_FOR`). */
  emptyStatementBody?: true;
}

/**
 * WHILE statement
 */
export interface WhileStatement extends ASTNode {
  kind: "WhileStatement";
  unterminated?: UnterminatedEnd;
  condition: Expression;
  body: Statement[];
  /** Set for a FOR written out (for-target.ts): its header, for the checks only; not walked. */
  forLoop?: {
    target: VariableExpression;
    /** Set by the type checker: `target` as written, where its names were replaced since. */
    written?: string;
    start: Expression;
    end: Expression;
    step?: Expression;
    /** Set when no statement stands between DO and END_FOR. */
    withoutBody?: true;
  };
}

/**
 * REPEAT statement
 */
export interface RepeatStatement extends ASTNode {
  kind: "RepeatStatement";
  unterminated?: UnterminatedEnd;
  body: Statement[];
  condition: Expression;
}

/**
 * EXIT statement
 */
export interface ExitStatement extends ASTNode {
  kind: "ExitStatement";
}

/**
 * CONTINUE statement
 */
export interface ContinueStatement extends ASTNode {
  kind: "ContinueStatement";
}

/**
 * RETURN statement
 */
export interface ReturnStatement extends ASTNode {
  kind: "ReturnStatement";
}

/**
 * Function call as statement
 */
export interface FunctionCallStatement extends ASTNode {
  kind: "FunctionCallStatement";
  call: FunctionCallExpression | MethodCallExpression;
  /** Set for the IL instructions CAL, CALC and CALCN, which call no FUNCTION. */
  ilCall?: true;
}

/**
 * __DELETE(pointer) statement - deallocate dynamic memory
 */
export interface DeleteStatement extends ASTNode {
  kind: "DeleteStatement";
  pointer: Expression;
}

// =============================================================================
// Pragmas
// =============================================================================

/**
 * External code pragma: {external ... }
 * Content is passed through AS-IS to generated C++ code.
 * Allows mixing Structured Text with C/C++ code.
 */
export interface ExternalCodePragma extends ASTNode {
  kind: "ExternalCodePragma";
  /** Raw C/C++ code content (AS-IS, no transformation) */
  code: string;
}

// =============================================================================
// Expressions
// =============================================================================

/**
 * Union of all expression types
 */
export type Expression =
  | BinaryExpression
  | UnaryExpression
  | FunctionCallExpression
  | MethodCallExpression
  | VariableExpression
  | LiteralExpression
  | ParenthesizedExpression
  | RefExpression
  | DrefExpression
  | NewExpression
  | ArrayLiteralExpression
  | StructInitializerExpression
  | CallResultAccessExpression;

/**
 * Binary operator
 */
export type BinaryOperator =
  | "+"
  | "-"
  | "*"
  | "/"
  | "MOD"
  | "**"
  | "AND"
  | "AND_THEN"
  | "OR"
  | "OR_ELSE"
  | "XOR"
  | "="
  | "<>"
  | "<"
  | ">"
  | "<="
  | ">=";

/**
 * Binary expression
 */
export interface BinaryExpression extends TypedNode {
  kind: "BinaryExpression";
  operator: BinaryOperator;
  left: Expression;
  right: Expression;
  /** Set by the type checker when `=` / `<>` compares a POINTER TO or REF_TO itself, not what it refers to. */
  comparesReferences?: true;
  /**
   * Set by the type checker on `=`/`<>` of an interface variable's address:
   * codegen compares with `strucpp::address_equal`, which accepts unrelated
   * C++ pointer types.
   */
  addressEqual?: true;
  /** Set by the type checker when `+` / `-` has a POINTER TO, REF_TO or ADR() operand: address arithmetic. */
  addressArithmetic?: true;
  /** `xw * 2`: the type MIN, MAX, LIMIT and MUX balance it as (its pre-ULINT type). */
  xwordNumberBalance?: string;
  /** Set by the type checker on AND/OR/XOR of a signed and an unsigned integer: the type both are widened to. */
  computeAs?: string;
  /** Set by the type checker on a comparison of a 32-bit unsigned integer and a signed one: the wider signed type both are compared in. */
  compareAs?: string;
  /** Set by the type checker on a comparison of a 64-bit unsigned integer and a signed one: the unsigned operand; both compare by value through `iec_cmp_*`. */
  compareByValue?: "left" | "right";
  /** Set by the type checker on `*`, `/`, MOD (and `+`, `-` of 32 bits) of an unsigned integer of 32 bits or more and a signed one: the signed type both are computed in. */
  divideAs?: "LINT";
  /** Set with `divideAs` on `/` or MOD of a 64-bit unsigned integer and a signed one: the unsigned operand; divided by value. */
  divideByValue?: "left" | "right";
  /**
   * Set by the type checker (feature unsigned_arithmetic) on integer arithmetic
   * of USINT, UINT, BYTE and WORD that may leave their range: UDINT when no
   * operand is signed, DINT when a signed one joins such an operand.
   */
  narrowUnsignedAs?: "UDINT" | "DINT";
  /**
   * Set by the type checker (feature unsigned_arithmetic) on a value with an
   * unsigned difference in it: its integer type. Stored in a subrange at least
   * as wide it is converted to the subrange's base type before the check.
   */
  unsignedDifference?: string;
  /** Set with `computeAs` UDINT (feature unsigned_arithmetic) on AND/OR/XOR of operands of at most 16 unsigned bits. */
  narrowBitwise?: true;
  /** Set by the type checker on an integer `**` stored as an integer: the integer type its exact power is computed in, not `pow`. */
  integerPower?: string;
  /** Set by the type checker on an integer `**` stored in a REAL or LREAL: a real power (`pow`), not folded as an integer. */
  realPower?: true;
  /** Set on `a ** b` built from `EXPT(IN2 := b, IN1 := a)`: b runs before a. */
  rightFirst?: true;
  /** Set on both operators of `(step >= 0 AND_THEN x <= end) OR_ELSE x >= end` in a FOR written out: the sign picks one comparison. */
  forDirection?: true;
}

/**
 * Unary operator
 */
export type UnaryOperator = "NOT" | "-" | "+";

/**
 * Unary expression
 */
export interface UnaryExpression extends TypedNode {
  kind: "UnaryExpression";
  operator: UnaryOperator;
  operand: Expression;
}

/**
 * Function or FB call expression
 */
export interface FunctionCallExpression extends TypedNode {
  kind: "FunctionCallExpression";
  /** A FUNCTION without a result used as a value: its first VAR_OUTPUT (feature void_call_results). */
  firstOutputResult?: true;
  /** Set by the type checker: bound to a REFERENCE TO this enumeration or integer of the same base type. */
  boundAs?: string;
  functionName: string;
  arguments: Argument[];
  /** Named arguments written without values (`X := ,`), kept for name checks. */
  omittedArguments?: Argument[];
  /** Span of a trailing comma in the argument list; needs feature trailing_call_commas. */
  trailingComma?: SourceSpan;
  /** Set by the analyzer: the bare call names a variable/instance in scope, not a FUNCTION. */
  bareInstance?: true;
  /** Set by the analyzer: a REF call with an operand that is not addressable. */
  invalidRef?: true;
  /**
   * Set when the callee is a function block instance reached through an
   * expression rather than a bare name — today an array element, `units[0]()`.
   *
   * `functionName` still carries the base variable name (`units`), which is what
   * resolves the declared type; this expression is what the invocation is
   * emitted against.
   */
  instance?: Expression;
  /** Written as `THIS^.M()`; needs the feature self_caret. */
  selfCaret?: true;
  /** Written as `SUPER^()` or `SUPER^.M()`; needs the feature bare_self_caret. */
  bareCaret?: true;
  /** Set when written with a global variable list prefix (`LIST.fb()`), which was removed. */
  globalList?: string;
  /** Names a qualified-only variable of the global variable list declaring this expression (qualifyOwnNames). */
  ownList?: string;
  /** Starts with a list for a library's namespace (`LA.g`): needs no feature named_global_lists. */
  listForNamespace?: true;
  /** Written `NS.LIST.x`: the first name is the list's, whatever else has it. */
  namesList?: true;
  /** The leading dot (feature global_scope_operator): the name is a global's. */
  globalDot?: SourceSpan;
  /** Set by the type checker: the library whose FUNCTION of a standard function's name is called. */
  libraryFunction?: string;
  /** Set when written qualified by a library namespace (`NS.F()`), which was removed: that library's name. */
  namespaceLibrary?: string;
  /** Set by the type checker: the call is the built-in operator of this name (`__ISVALIDREF`, `XSIZEOF`). */
  vendorOperator?: VendorOperator;
  /** Set by the type checker: a `__QUERYPOINTER` whose pointee is no function block binds the instance's address. */
  queryPointerAddress?: true;
  /** Set by the type checker: `ADR(F)` of a FUNCTION, the address of its code. */
  functionAddress?: true;
  /** Set by the type checker: a query whose source is a FUNCTION_BLOCK instance or a REFERENCE TO an interface. */
  queryInstance?: true;
  /** Set by the type checker: an ANY_REAL function (SQRT, LN, SIN, ...) given an integer, which is passed as an LREAL. */
  integerAsLreal?: true;
  /** Set without the feature bit_conversions_by_value: a conversion of Table 24, which copies the bits where its argument is a REAL, LREAL, DWORD or LWORD (bit-conversions.ts). */
  copiesBits?: true;
  /** Set on ABS of an unsigned expression (feature unsigned_abs), which is unchanged in this type. */
  unsignedAbs?: "UDINT" | "ULINT";
  /** Set on a conversion (feature unsigned_arithmetic): a computed unsigned argument is cut to its own type for a REAL, STRING or BOOL too. */
  cutsArgument?: true;
  /** Set by the type checker: EQ, NE, GT, GE, LT or LE of a pointer or address operand, or ADD, SUB, MUL, DIV or MOD of different types, or NEG of an integer, built as this operator. */
  comparisonOperator?: BinaryExpression | UnaryExpression;
  /** Set by the type checker: date and time arithmetic of IEC 61131-3 Table 35 (MUL/DIV of a duration by a number, ADD/SUB and their typed names), built as this operator. */
  durationOperator?: "*" | "/" | "+" | "-";
  /** Set by the type checker: the names of a runtime function's inputs in its C++ order (CONCAT_DATE_TOD). */
  inputOrder?: readonly string[];
  /** Set by the type checker: the conversion applied to IN1 first (a long Table 35 name given two short arguments). */
  temporalWidenLeft?: string;
  /** Set by the type checker: the 64-bit type an untyped constant SHL/SHR is stored into; IN is shifted as an LWORD. */
  constantShiftType?: string;
  /** Set by the type checker: the exact value of a numeric function of untyped integer constants that leaves DINT (`ADD(2147483647, 1)`). */
  constantValue?: string;
  /** Set by the type checker: the bit string an untyped constant ROL/ROR rotates in (its target's width). */
  rotateWidth?: string;
  /** Set by the type checker: an ARRAY result a VAR_INPUT ARRAY[*] views, held for the enclosing call. */
  viewedResult?: true;
  /** Set by the type checker: the interface a SEL or MUX of several interfaces selects, the base of the others. */
  selectedInterface?: string;
  /** The argument of an ANY / ANY_<type> input, wrapped by any-inputs.ts or the type checker: its one argument is the value. */
  anyArgument?: AnyArgument;
}

/** An argument bound to an ANY / ANY_<type> input, built as a `__SYSTEM.AnyType` descriptor. */
export interface AnyArgument {
  /** The input's generic type, upper-cased (`ANY_NUM`). */
  constraint: string;
  /** The input, as declared. */
  input: string;
  /** The called FUNCTION, METHOD or instance, as written. */
  callee: string;
  /** Set by the type checker: the value's `__SYSTEM.TYPE_CLASS` member (`TYPE_INT`). */
  typeClass?: string;
  /** Set by the type checker: the value is itself a descriptor, passed on as it is. */
  forward?: true;
  /** Set by the type checker: how codegen builds the descriptor (bit, BIT member, ARRAY[*] view, REF_TO). */
  descriptor?: "bit" | "bitMember" | "arrayView" | "refTo";
}

/** Built-in operators beyond IEC 61131-3, each enabled by a dialect feature. */
export type VendorOperator =
  | "__ISVALIDREF"
  | "XSIZEOF"
  | "__QUERYINTERFACE"
  | "__QUERYPOINTER";

/**
 * Method call on an expression (for method chaining / fluent interface).
 * e.g., fb.method1(args).method2(args) → nested MethodCallExpression nodes
 */
export interface MethodCallExpression extends TypedNode {
  kind: "MethodCallExpression";
  /** Set by the type checker: bound to a REFERENCE TO this enumeration or integer of the same base type. */
  boundAs?: string;
  object: Expression; // The expression to call the method on
  methodName: string;
  arguments: Argument[];
  /** Named arguments written without values (`X := ,`), kept for name checks. */
  omittedArguments?: Argument[];
  /** Span of a trailing comma in the argument list; needs feature trailing_call_commas. */
  trailingComma?: SourceSpan;
  /** Where the method name is written; set for a call through a member chain. */
  methodNameSpan?: SourceSpan;
  /** Set by the type checker when `methodName` is a function block instance member, called (`a.b.fb()`). */
  fbInstanceCall?: true;
  /** Set by the type checker: an ARRAY result a VAR_INPUT ARRAY[*] views, held for the enclosing call. */
  viewedResult?: true;
}

/**
 * Member access or subscript on a call result, `F(1).n`, `fb.M()[2].a`
 * (feature call_result_access). The call is evaluated once.
 */
export interface CallResultAccessExpression extends TypedNode {
  kind: "CallResultAccessExpression";
  /** Set when the call returns a REFERENCE TO, which the selectors dereference implicitly. */
  implicitReference?: true;
  /** Set by the type checker: an ARRAY member a VAR_INPUT ARRAY[*] views, held for the enclosing call. */
  viewedResult?: true;
  /** The call whose result is accessed: a function, method or chained call. */
  call: FunctionCallExpression | MethodCallExpression;
  /** The selectors after the call, in source order (fields and subscripts only). */
  accessChain: AccessStep[];
  /** Set by the type checker: `f()^` of an elementary target bound to an output or VAR_IN_OUT (iec_var_at). */
  inOutPointee?: true | "value";
  /** Set by the type checker: the selectors end in a REFERENCE TO, and what it refers to is bound. */
  referredTarget?: true;
  /** Set by the type checker: the selectors name a variable, or their refusal is reported. */
  settledTarget?: true;
  /** Set by the type checker where a reference is bound to it: the declared type of the variable. */
  boundType?: Omit<TypeReference, "kind" | "sourceSpan" | "isReference">;
  /** Set with `boundType`: the variable is what a POINTER TO points to. */
  boundPointee?: true;
  /** Set by the type checker: bound to a REFERENCE TO this enumeration or integer of the same base type. */
  boundAs?: string;
  /** Set by the type checker on a store's target: its declared type, for a subrange check. */
  storeType?: Omit<TypeReference, "kind" | "sourceSpan" | "isReference">;
  /** Where the first selector's `.` or `[` is written; a refusal is reported there. */
  selectorSpan: SourceSpan;
  /** Set by the type checker when the last field is a bit selected by a named constant. */
  namedBitIndex?: true;
  /** Set with `namedBitIndex` when the constant's value is not known here: the bits the value has, checked at run time. */
  namedBitWidth?: number;
  /** Set by the type checker on a `REF=` target: the REFERENCE TO property it sets. */
  reboundProperty?: string;
  /** The block or INTERFACE `reboundProperty` belongs to. */
  reboundPropertyOwner?: string;
  /** The PROPERTY is reached through a REFERENCE TO member or PROPERTY of the result. */
  reboundThroughReference?: true;
  /** Set by the type checker on a store into a bit of a PROPERTY's value: the PROPERTY, whose holder is `referred` to. */
  bitProperty?: { name: string; owner: string; referred?: true };
}

/**
 * Function argument
 */
export interface Argument extends ASTNode {
  kind: "Argument";
  name?: string;
  isOutput: boolean;
  value: Expression;
  /** Written with no value (`X := ,`, `Y => )`), so the argument is omitted. */
  omitted?: true;
  /** `NOT q => x` (Ed. 3, Param_Assign): x takes the complement of the BOOL output. */
  negated?: true;
  /**
   * Bound to the EN or ENO the callee declares, by name or place: a parameter
   * like any other (set by standard-parameter-names.ts). PLAIN: one that has
   * no effect on the call (CompilationUnit.plainEnEno).
   */
  declaredEnEno?: "EN" | "ENO" | "PLAIN";
  /** Its place in the call as written, where the parameter order is another (std-function-args.ts): the order arguments run in. */
  writtenAt?: number;
  /** Another argument of this name follows (repeated_named_args): checked, not passed. */
  overridden?: true;
  /** An init argument of element `initElement` of an array, `ARRAY[0..1] OF FB[(1), (2)]`. */
  initElement?: number;
  /**
   * Set by the type checker on an argument bound to a VAR_IN_OUT of another
   * type (a warning outside the IEC profile): codegen passes it by copy-in /
   * copy-out instead of by reference.
   */
  inOutCopy?: true;
  /** Passed to a library VAR_IN_OUT as a temporary copy of this value (no copy-out). */
  inOutTemp?: true;
  /**
   * With inOutCopy: a TYPE alias in-out given a variable of its base type;
   * codegen binds the variable's value by reference where it can.
   */
  inOutAliasBase?: true;
  /**
   * With inOutCopy: an enumeration in-out given a variable of another
   * enumeration or an integer of its base's size (or the reverse), or an
   * in-out POINTER TO a block given a POINTER TO a derived one, or an in-out
   * STRING given a longer one; codegen binds
   * the variable's storage by reference where it can.
   */
  inOutSameStorage?: true;
  /**
   * Set by the type checker on a TIME bound to a FUNCTION or METHOD output of
   * type LTIME (a warning by default): copied in with TO_LTIME and copied out
   * converted, as LTIME_TO_TIME does.
   */
  ltimeIntoTime?: true;
  /**
   * Set by the type checker on a variable of type T bound to a VAR_IN_OUT
   * REFERENCE TO T: codegen binds a reference to the variable itself.
   */
  inOutBindsTarget?: true;

  /**
   * Set by the type checker on `o => v` capturing a POINTER TO or REF_TO
   * output into a 64-bit integer that is a TYPE alias or subrange, or a
   * REF_TO output into any 64-bit integer: that integer's type name.
   */
  addressInto?: string;
}

/**
 * An ordered access step in a variable access chain.
 * Preserves the interleaving of field accesses, subscripts, and dereferences.
 */
export type AccessStep =
  | { kind: "field"; name: string }
  | {
      kind: "subscript";
      indices: Expression[];
      /** Set by the type checker: pointer arithmetic on a POINTER TO value. */
      pointerElement?: true;
      /** The ST type of the element a pointer subscript reaches. */
      pointerTarget?: string;
      /** The raw pointer target is an ST variable wrapper (IECVar, enum or string var). */
      pointerWrapped?: true;
      /** Set by the type checker: a character of a STRING or WSTRING. */
      stringElement?: true;
      /** Set by the type checker: a BYTE or WORD of a string, from 0 (feature string_byte_index). */
      stringUnit?: true;
      /** The string base is raw storage (a string alias or a pointer target). */
      rawStringBase?: true;
    }
  | { kind: "dereference" };

/**
 * Variable reference expression
 */
export interface VariableExpression extends TypedNode {
  kind: "VariableExpression";
  /** Set by the type checker: the ARRAY value of a PROPERTY a VAR_INPUT ARRAY[*] views, held for the enclosing call. */
  viewedResult?: true;
  /** Set by the type checker: given to a VAR_INPUT ARRAY[*], where the copy of a shared global is held for the call. */
  viewedVariable?: true;
  /** Set by the type checker: bound to a REFERENCE TO this enumeration or integer of the same base type, or base STRUCT. */
  boundAs?: string;
  /** Written bare: the last inline enumeration of its POU with this value, when its target has another (lowerInlineTypes). */
  laterEnum?: string;
  name: string;
  subscripts: Expression[];
  fieldAccess: string[];
  isDereference: boolean;
  /** Ordered access chain preserving interleaving of fields, subscripts, deref */
  accessChain?: AccessStep[];
  /** The name in the source when `name` replaced another spelling of it (standard-parameter-names.ts). */
  writtenName?: string;
  /** Written as a typed enumeration value (`E_State#Idle`). */
  typedLiteral?: true;
  /** Written as `THIS^.member`; needs the feature self_caret. */
  selfCaret?: true;
  /** Written as bare `THIS^` or `SUPER^.member`; needs the feature bare_self_caret. */
  bareCaret?: true;
  /** Where a `bareCaret` refusal is reported when `sourceSpan` starts after SUPER (`SUPER^.x := v`). */
  bareCaretSpan?: SourceSpan;
  /** Set when written with a global variable list prefix (`LIST.var`), which was removed. */
  globalList?: string;
  /** Names a qualified-only variable of the global variable list declaring this expression (qualifyOwnNames). */
  ownList?: string;
  /** Starts with a list for a library's namespace (`LA.g`): needs no feature named_global_lists. */
  listForNamespace?: true;
  /** Written `NS.LIST.x`: the first name is the list's, whatever else has it. */
  namesList?: true;
  /** A name of its own list (settleOwnNames), or of a base's PRIVATE member (nameOuter), that is a value of the enumeration it is stored in. */
  enumValueOfTarget?: true;
  /** The leading dot (feature global_scope_operator): the name is a global's. */
  globalDot?: SourceSpan;
  /** Set by the type checker when the storage reached lies in a UNION's storage (feature union). */
  unionMember?: true;
  /**
   * Set by the type checker on an argument of a VAR_IN_OUT of this interface
   * type that is not known to be its variable: codegen binds the variable
   * itself, or for an instance a temporary interface variable referring to it.
   */
  inOutInterfaceHold?: string;
  /** Set by the type checker: `p^` of an elementary target bound to a VAR_IN_OUT, bound as that variable (iec_var_at). */
  inOutPointee?: true;
  /**
   * Set by the type checker on a REFERENCE TO T bound to a VAR_IN_OUT
   * REFERENCE TO T: the parameter aliases this reference itself, so a REF=
   * in the callee rebinds it (codegen binds the reference, not its target).
   */
  inOutReference?: true;
  /** Set by the type checker when a REFERENCE TO is bound to this alias-typed variable, which compile cannot lower yet: the message. */
  aliasReferenceBinding?: string;
  /** Set by the type checker when the last field is a bit selected by a named constant (`w.C_BIT`). */
  namedBitIndex?: true;
  /** Set with `namedBitIndex` when the constant's value is not known here: the bits the value has, checked at run time. */
  namedBitWidth?: number;
  /** Set by the analyzer when a bare member of several enumerations is settled by the enum type it initialises or is assigned to: that enum's name. */
  enumType?: string;
  /** The enumeration a bare value means where no expected type settles it, by its emitted name; see settleValuesBesideInternal. */
  defaultEnumType?: string;
  /** Set by the type checker on `s[i]`, a character of a STRING or WSTRING. */
  stringElement?: true;
  /** Set by the analyzer on the operand of `SIZEOF(T)` / `XSIZEOF(T)` when it names a type, not a value in scope. */
  namesType?: true;
  /** The length a plain STRING / WSTRING has in the dialect, on a SIZEOF operand that names it. */
  typeLength?: number;
  /**
   * Set by the type checker on a bare name that is both a value of an
   * enumeration of the sources and a library's global, read as the global:
   * its context is the global's own enumeration, STRUCT, FB or ARRAY type.
   * Also set on a library's global written `NS.name`.
   */
  libraryGlobal?: true;
  /** A bare name in a group that a value of an enumeration and another library's global have. */
  besideGlobal?: true;
  /** Set when written as `NS.name` with a library namespace, which was removed: that library's name. */
  libraryQualified?: string;
  /**
   * Set by the type checker on a CASE label naming a library constant whose
   * archive records its value: codegen compares the selector with it.
   */
  caseLibraryConstant?: true;
  /**
   * Set by the type checker on `x` of ADR(x) / REF(x) in a PROGRAM initial
   * value when x is a never-bound REFERENCE TO: the reference's own storage
   * is taken, as before.
   */
  keepsReference?: true;
}

/**
 * Literal expression
 */
export interface LiteralExpression extends TypedNode {
  kind: "LiteralExpression";
  literalType: LiteralType;
  value: string | number | boolean;
  rawValue: string;
  typePrefix?: string;
  /** Set by the type checker: a `0` stored in an interface (feature interface_zero), emitted as NULL. */
  asNull?: boolean;
  /** Set by the type checker: the REF_TO type a NULL has beside one in SEL or MUX. */
  nullOf?: Omit<TypeReference, "kind" | "sourceSpan" | "isReference">;
}

/**
 * Literal type
 */
export type LiteralType =
  | "BOOL"
  | "INT"
  | "REAL"
  | "STRING"
  | "WSTRING"
  | "TIME"
  | "LTIME"
  | "DATE"
  | "TIME_OF_DAY"
  | "DATE_AND_TIME"
  | "LDATE"
  | "LTIME_OF_DAY"
  | "LDATE_AND_TIME"
  | "CHAR"
  | "WCHAR"
  | "NULL";

/**
 * Parenthesized expression
 */
export interface ParenthesizedExpression extends TypedNode {
  kind: "ParenthesizedExpression";
  expression: Expression;
  /** A typed global constant folded into a STRUCT default: it keeps its declared type. */
  foldedConstant?: boolean;
}

/**
 * REF(variable) expression - get reference to a variable
 */
export interface RefExpression extends TypedNode {
  kind: "RefExpression";
  operand: Expression;
}

/**
 * DREF(expression) expression - explicit dereference
 */
export interface DrefExpression extends TypedNode {
  kind: "DrefExpression";
  operand: Expression;
}

/**
 * __NEW(Type) or __NEW(Type, size) expression - allocate dynamic memory
 */
export interface NewExpression extends TypedNode {
  kind: "NewExpression";
  allocationType: TypeReference;
  arraySize?: Expression;
  /** `__NEW(FB_A(p := 1))`: the object as a declaration with those init arguments. */
  init?: VarDeclaration;
}

/**
 * Array literal expression (comma-separated list of values)
 * Used for inline array initializers: ARRAY := 0, 31, 59, 90;
 */
export interface ArrayLiteralExpression extends TypedNode {
  kind: "ArrayLiteralExpression";
  elements: Expression[];
  /**
   * Set on the initializer an ARRAY of a type with a default gets: its one
   * element is the value of every element of the array (`iec_fill`).
   */
  fill?: true;
  /**
   * Set on an explicit initializer of an ARRAY of a type with a default: the
   * value every element after the given ones takes (`iec_head`).
   */
  fillRest?: Expression;
  /**
   * Set when the elements are the lists of an ARRAY whose elements are
   * themselves arrays (not the rows of a multi-dimensional array).
   */
  elementsAreArrays?: true;
  /**
   * Set on the lists of an ARRAY of four dimensions or more, which C++ holds
   * as nested one-dimensional arrays: the dimensions from this list down.
   */
  nestedRank?: number;
  /** Written as `[]`; needs feature empty_array_literals. */
  emptyLiteral?: true;
  /**
   * Set by the type checker on an ARRAY's initializer: `rows` nests one list
   * per dimension, `flat` gives the elements in storage order. Absent when the
   * lists fit neither.
   */
  listForm?: "rows" | "flat";
  /** Set by the type checker on a list given to an ARRAY[*] parameter: its type and the length of each dimension. */
  viewedAs?: {
    type: Omit<TypeReference, "kind" | "sourceSpan" | "isReference">;
    sizes: number[];
  };
  /**
   * The ARRAY type a list in a statement or argument is stored into, set by the
   * type checker when the list takes defaults of its elements' type.
   */
  storedAs?: Omit<TypeReference, "kind" | "sourceSpan" | "isReference">;
}

/**
 * One `element := value` pair inside a structure initializer.
 * IEC 61131-3 Annex B.1.4.3 `structure_element_initialization`.
 */
export interface StructElementInitializer extends ASTNode {
  kind: "StructElementInitializer";
  /** Structure element (field) name, as written in the source. */
  name: string;
  value: Expression;
  /** A later element gives this member's value: checked, then taken out (repeated_named_args). */
  overridden?: true;
}

/**
 * Structure initializer: `(field := value, field := value)`
 *
 * IEC 61131-3 Annex B.1.4.3 `structure_initialization`. Used to initialise
 * STRUCT-typed variables in a declaration and to set the initial inputs of a
 * function block instance (`t : TON := (PT := T#1s)`). Elements may be given in
 * any order and may be omitted, in which case the element keeps the default
 * from its own declaration.
 */
export interface StructInitializerExpression extends TypedNode {
  kind: "StructInitializerExpression";
  elements: StructElementInitializer[];
  /** Written `(a.b := x)`: what the one element names, which no declaration takes. */
  assigns?: Expression;
  /** Written `()`; needs feature empty_init_parens. */
  emptyParens?: true;
  /** The value of a constant in place of its name: a member it leaves out has its own type's default. */
  whole?: true;
}

// =============================================================================
// Test Framework Types
// =============================================================================

/**
 * Root node representing a parsed test file.
 */
export interface TestFile {
  fileName: string;
  setup?: SetupBlock;
  teardown?: TeardownBlock;
  testCases: TestCase[];
  /** TYPEs hoisted from inline enumerations and subranges in its VAR blocks. */
  inlineTypes?: TypeDeclaration[];
  /** The dialect the file was parsed under: its profiles name a refused feature's. */
  dialect?: ResolvedDialect;
  /** The text parsed (conditional pragmas resolved): locates and spells a declared name. */
  source?: string;
  /** Its numeric literals whose underscores Ed. 3 refuses; reported under iec-3 and --strict. */
  literalUnderscoreErrors?: CompileError[];
  /** Set by its analysis: list-qualified names of globals a test variable hides, declared by test_main.cpp. */
  globalListAliases?: Array<{
    name: string;
    alias: string;
    /** A CONFIGURATION's global: the alias is its storage. */
    configuration?: true;
  }>;
  /** Set once resolveTestFileArrayBounds has resolved its bounds. */
  boundsResolved?: true;
  /** Set once lowerTestFileLibraryNamespaces has lowered its qualified names. */
  libraryNamespacesLowered?: true;
}

/**
 * SETUP block: shared initialization that runs before each TEST.
 */
export interface SetupBlock {
  varBlocks: VarBlock[];
  body: TestStatement[];
  sourceSpan: SourceSpan;
}

/**
 * TEARDOWN block: cleanup that runs after each TEST.
 */
export interface TeardownBlock {
  body: TestStatement[];
  sourceSpan: SourceSpan;
}

/**
 * A single TEST block.
 */
export interface TestCase {
  name: string;
  varBlocks: VarBlock[];
  body: TestStatement[];
  sourceSpan: SourceSpan;
}

/**
 * Assert function type
 */
export type AssertType =
  | "ASSERT_EQ"
  | "ASSERT_NEQ"
  | "ASSERT_TRUE"
  | "ASSERT_FALSE"
  | "ASSERT_GT"
  | "ASSERT_LT"
  | "ASSERT_GE"
  | "ASSERT_LE"
  | "ASSERT_NEAR";

/**
 * Assert function call within a test block.
 */
export interface AssertCall extends ASTNode {
  kind: "AssertCall";
  assertType: AssertType;
  args: Expression[];
  /** The comparison the assert makes, as the type checker typed it. */
  comparison?: BinaryExpression;
  message?: string;
  /** The message's STRING literal, for its source position and checks. */
  messageLiteral?: LiteralExpression;
  sourceSpan: SourceSpan;
}

/**
 * MOCK instance.path; - Mock an FB instance (skip body, retain outputs).
 */
export interface MockFBStatement extends ASTNode {
  kind: "MockFBStatement";
  instance: VariableExpression;
  /** The names of `instance`, `[]` for a subscript and `^` for a dereference. */
  instancePath: string[];
  sourceSpan: SourceSpan;
}

/**
 * MOCK_FUNCTION FuncName RETURNS expression; - Mock a function with fixed return value.
 */
export interface MockFunctionStatement extends ASTNode {
  kind: "MockFunctionStatement";
  /** As a call names it: `Lib.F` until the library names are lowered. */
  functionName: string;
  /** The library whose namespace qualified the name. */
  namespaceLibrary?: string;
  /** The library declaring the FUNCTION and its C++ name; absent for the project's own. */
  fromLibrary?: {
    library: string;
    cppName: string;
    returnType: TypeReference;
  };
  returnValue: Expression;
  sourceSpan: SourceSpan;
}

/**
 * MOCK_VERIFY_CALLED(instance.path); - Assert mocked FB was called at least once.
 */
export interface MockVerifyCalledStatement extends ASTNode {
  kind: "MockVerifyCalledStatement";
  instance: VariableExpression;
  /** The names of `instance`, `[]` for a subscript and `^` for a dereference. */
  instancePath: string[];
  sourceSpan: SourceSpan;
}

/**
 * MOCK_VERIFY_CALL_COUNT(instance.path, count); - Assert mocked FB call count.
 */
export interface MockVerifyCallCountStatement extends ASTNode {
  kind: "MockVerifyCallCountStatement";
  instance: VariableExpression;
  /** The names of `instance`, `[]` for a subscript and `^` for a dereference. */
  instancePath: string[];
  expectedCount: Expression;
  sourceSpan: SourceSpan;
}

/**
 * ADVANCE_TIME(duration) - Advance scan-cycle time in tests.
 */
export interface AdvanceTimeStatement extends ASTNode {
  kind: "AdvanceTimeStatement";
  duration: Expression;
  sourceSpan: SourceSpan;
}

/** The mock statements of a test file, at any depth of a block. */
export type MockStatement =
  | MockFBStatement
  | MockFunctionStatement
  | MockVerifyCalledStatement
  | MockVerifyCallCountStatement;

/** A statement within a test block. */
export type TestStatement = Statement;

// =============================================================================
// Factory Functions
// =============================================================================

/**
 * Create a default source span for nodes without location info.
 */
export function createDefaultSourceSpan(): SourceSpan {
  return {
    file: "",
    startLine: 0,
    endLine: 0,
    startCol: 0,
    endCol: 0,
  };
}

/**
 * Create an empty compilation unit.
 */
export function createCompilationUnit(): CompilationUnit {
  return {
    kind: "CompilationUnit",
    sourceSpan: createDefaultSourceSpan(),
    programs: [],
    functions: [],
    functionBlocks: [],
    interfaces: [],
    types: [],
    configurations: [],
    globalVarBlocks: [],
    actions: [],
  };
}

/** The result of `call` as a variable, without selectors: what a returned REFERENCE TO refers to. */
export function wholeCallResult(
  call: FunctionCallExpression | MethodCallExpression,
): CallResultAccessExpression {
  return {
    kind: "CallResultAccessExpression",
    sourceSpan: { ...call.sourceSpan },
    call,
    accessChain: [],
    selectorSpan: { ...call.sourceSpan },
  };
}
