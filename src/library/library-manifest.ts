// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Library Manifest Types
 *
 * Defines the JSON manifest format for external libraries.
 * Libraries can be either built-in C++ libraries or compiled ST libraries.
 */

import type { ReferenceKind } from "../frontend/ast.js";
import type { FunctionRole } from "../semantic/memory-roles.js";

/**
 * Library function entry in a manifest.
 *
 * Parameter and return types are stored as bare type names (`"INT"`,
 * `"ANY_NUM"`, etc.). Generic types like `ANY_NUM` / `ANY_INT` /
 * `ANY_REAL` / `ANY_BIT` / `ANY_STRING` / `ANY_ELEMENTARY` / `ANY` are
 * IEC 61131-3 type categories — when they appear in this entry the
 * tooling must unify identically-named generics across params and
 * return type to find a concrete type at instantiation. The strucpp
 * synthetic `iec-std-functions.stlib` (built from `StdFunctionRegistry`)
 * uses these directly; library compilers for ordinary .st sources only
 * emit concrete IEC type names.
 */
/**
 * What a library POU's body does beyond its parameters, recorded by a
 * compiler that knows it (present, possibly empty, when known): it reads or
 * writes other state (a global, through a pointer), or (a METHOD) writes its
 * own instance. Absent in older archives: a consumer then assumes what it
 * did before (parameters only, unless a pointer is passed), and of an accessor
 * that it writes its instance.
 */
export interface LibraryEffects {
  reads?: true;
  writes?: true;
  instance?: true;
}

export interface LibraryFunctionEntry {
  /** Function name */
  name: string;
  /** Declared INTERNAL: open to its own library only. Absent in older archives. */
  internal?: true;
  /** The C++ name, when it is not `name`: one that cannot keep its name beside the runtime (`NAME__L`). Absent in older archives. */
  cppName?: string;
  /** Effects beyond the parameters (see LibraryEffects). */
  effects?: LibraryEffects;
  /** What it does to memory (memory-roles.ts), from the `roles` of library.json. Absent without one and in older archives. */
  role?: FunctionRole;
  /**
   * The global instances with FB_init work (upper-case names, this library's
   * or a dependency's) that calling it reads, through the code it calls too.
   * Optional, no format bump: absent when there is none.
   */
  fbInitReads?: string[];
  /** Return type name (concrete IEC type or generic — see above); absent for a FUNCTION without a result. */
  returnType?: string;
  /** The interface inputs, in upper case, whose instance an interface result may refer to. Absent when none and in older archives. */
  resultRefersTo?: string[];
  /** Length of a STRING(n) / WSTRING(n) result; absent in older archives. */
  returnMaxLength?: number | string;
  /** A POINTER TO, REF_TO or REFERENCE TO result (`returnType` is its target); absent in older archives, a REFERENCE TO in more of them. */
  returnReferenceKind?: "pointer_to" | "ref_to" | "reference_to";
  /** Every reference level of the result, outermost first, when there is more than one; absent otherwise and in older archives. */
  returnReferenceChain?: ReferenceKind[];
  /** The shape of an inline ARRAY result (`returnType` is `__INLINE_ARRAY_<element>`); absent otherwise and in older archives. */
  returnArray?: Pick<
    LibraryVarType,
    | "arrayDimensions"
    | "elementTypeName"
    | "elementReferenceChain"
    | "elementMaxLength"
  >;
  /** Parameter list */
  parameters: Array<{
    name: string;
    type: string;
    direction: "input" | "output" | "inout";
    /** Initial (default) value of the parameter, as an ST expression string
     *  (e.g. "255", "10.0", "T#100ms"). Present only for inputs declared with
     *  an initial value. Semantics: an input WITH an `initialValue` is
     *  OPTIONAL at the call site (the compiler supplies the default when the
     *  argument is omitted); an input WITHOUT one is MANDATORY (omitting it is
     *  a compile error). Captured by the library compiler from VAR_INPUT
     *  initial values in the source ST — including ST produced by the CODESYS
     *  v2/v3 importers, which preserve declarations verbatim. */
    initialValue?: string;
    /** The outermost reference level: "reference_to" for a REFERENCE TO
     *  input bound to its argument; "pointer_to" / "ref_to" in archives with
     *  `parameterShapes`. Absent for a value parameter. */
    referenceKind?: ReferenceKind;
    /** Every reference level, outermost first, when there is more than one
     *  (archives with `parameterShapes`). */
    referenceChain?: ReferenceKind[];
    /** Dimensions of an inline array parameter (archives with `parameterShapes`). */
    arrayDimensions?: Array<{ start: number; end: number }>;
    /** Element type of an inline array parameter. */
    elementTypeName?: string;
    /** Element reference levels of an inline array of pointers or references. */
    elementReferenceChain?: ReferenceKind[];
    /** Length of a STRING / WSTRING declared with one: the parameter's own,
     *  or its POINTER TO / REF_TO target's. A plain output or in/out also
     *  records a default length. Older archives record outputs and in/outs only. */
    maxLength?: number | string;
    /** Length of a STRING / WSTRING array element declared with one, an
     *  ARRAY[*] parameter's included. Absent in older archives. */
    elementMaxLength?: number | string;
    /** An input declared `ANY` or `ANY_<type>` (its `type`): the function
     *  takes a `__SYSTEM.AnyType` descriptor of the argument. */
    anyInput?: true;
    /** A `VAR_IN_OUT CONSTANT` parameter: a read-only reference. */
    readOnly?: true;
  }>;
  /** Set by the loader on an older archive's function whose C++ prototype
   *  gave every parameter's shape and STRING length; never written. */
  prototypeShapes?: true;
  /** Variadic call shape. When set, `parameters` describes the leading
   *  required parameters and the function accepts any number of
   *  additional arguments matching the LAST parameter's type. `minArgs`
   *  is the minimum total argument count (typically `parameters.length`
   *  for variadic-after-required, e.g. `ADD(IN1, IN2, …)` has 2 declared
   *  params and minArgs=2). Only used by tooling to validate call sites
   *  / render extensible blocks; codegen reads it from compiler-internal
   *  metadata directly. */
  variadic?: { minArgs: number };
  /** Function-level help text shown in editor hover dialogs. Authored
   *  in the library's `library.json` and merged into the manifest at
   *  build time (see scripts/generate-*.mjs). */
  documentation?: string;
  /** Folder path within the library, slash-separated (e.g. "POUs/Time&Date").
   *  Empty/undefined means the entry lives at the root. Hierarchy is
   *  metadata-only — codegen is unaffected. The disk source layout,
   *  imported library folder structure, or any future tooling-driven
   *  organization populates this; consumers (editor library trees,
   *  decompile-to-folder extraction) read it back. */
  category?: string;
}

/**
 * The value of a constant of a library: a typed literal of an integer, a bit
 * string or BOOL (`LINT#5`, `BOOL#TRUE`; an enumeration's is of its base
 * type), or the parts of an ARRAY or STRUCT that have one.
 */
export type LibraryConstantValue =
  | string
  | {
      bounds: Array<[number, number]>;
      /** The elements in row order, null without a value; the last one stands for the rest. */
      elements: Array<LibraryConstantValue | null>;
    }
  | {
      /** By upper-case name; a member without a value is left out. */
      members: Record<string, LibraryConstantValue>;
    };

/**
 * Variable type reference in a library manifest.
 * Stores enough metadata for the codegen to reconstruct the full C++ type,
 * including inline array dimensions and pointer/reference qualifiers.
 */
export interface LibraryVarType {
  /** Type name */
  name: string;
  /** Type kind for the variable itself */
  type: string;
  /** Array dimensions for inline array types (e.g., ARRAY[0..255] OF BYTE) */
  arrayDimensions?: Array<{ start: number; end: number }>;
  /** Element type name for inline array types */
  elementTypeName?: string;
  /** Element reference levels for an inline array of pointers or references */
  elementReferenceChain?: ReferenceKind[];
  /** An FB or METHOD input declared `ANY` or `ANY_<type>` (its `type`): it
   *  holds a `__SYSTEM.AnyType` descriptor of the argument. */
  anyInput?: true;
  /** Reference/pointer qualifier ("pointer_to" | "ref_to" | "reference_to") */
  referenceKind?: ReferenceKind;
  /** Every reference level, outermost first, when there is more than one */
  referenceChain?: ReferenceKind[];
  /** Length of a STRING / WSTRING declared with one (or of its POINTER TO /
   *  REF_TO target); a constant's name when written so. Absent for a default
   *  length and in older archives. */
  maxLength?: number | string;
  /** Length of a STRING / WSTRING array element declared with one, an
   *  ARRAY[*] included. Absent for a default length and in older archives. */
  elementMaxLength?: number | string;
  /**
   * The C++ member name, when it differs from `name`.
   *
   * Emitted only when the library's own codegen mangled it — a member whose
   * name matches its own user-defined type's name, or one colliding with a
   * method of an interface the block implements (see member-mangling.ts).
   * Both are decided against the DECLARING unit, so a consumer cannot always
   * re-derive them; carrying the answer costs one optional string in the rare
   * case and nothing in the common one. Across the five bundled archives —
   * 224 function blocks, 7,639 leaves — it is currently emitted zero times.
   */
  cppName?: string;
  /** The declaring block was `VAR CONSTANT`, or the parameter `VAR_INPUT CONSTANT` or `VAR_IN_OUT CONSTANT`: read-only. */
  readOnly?: true;
  /**
   * An integer `VAR CONSTANT`'s or `VAR_INPUT CONSTANT`'s value, when its initial value folds to one (a
   * derived block's ARRAY bounds and STRING lengths may name it). Optional, no
   * format bump: absent in older archives and on any other variable.
   */
  value?: number;
  /** Its value where `value` cannot hold it: past 2^53, BOOL, ARRAY or STRUCT. Absent in older archives. */
  constantValue?: LibraryConstantValue;
  /** The declaring block was `VAR RETAIN`: retained in every instance, whether
   *  or not the instance itself was declared RETAIN. */
  retain?: true;
  /** The declaring section is `NON_RETAIN`: left out of a RETAIN instance. Absent in older archives. */
  nonRetain?: true;
  /** A BIT variable (`type` BOOL), which has no address. */
  bit?: true;
  /** The variable is a `VAR_STAT`, one for all instances. */
  static?: true;
  /** The declaring `VAR` section's access specifier, when PUBLIC or PRIVATE
   *  (PROTECTED, the default, and INTERNAL are left out). */
  access?: "PUBLIC" | "PRIVATE";
}

/**
 * A method of a library function block, as a consumer calls it.
 */
export interface LibraryMethodEntry {
  /** Method name */
  name: string;
  /** The C++ name, when it is not `name`: a METHOD named like a block or interface that has it (`NAME_`, see method-mangling.ts). Absent in older archives. */
  cppName?: string;
  /** Effects beyond the parameters (see LibraryEffects). */
  effects?: LibraryEffects;
  /** Return type (its `name` is the method's); absent for a method without one. */
  returnType?: LibraryVarType;
  /** As in `LibraryFunctionEntry`; `THIS` is the block's own instance or a member of it. */
  resultRefersTo?: string[];
  /** VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT parameters in declaration order (the C++ parameter order). */
  parameters: Array<
    LibraryVarType & {
      direction: "input" | "output" | "inout";
      /** Initial value of an input as an ST expression, as in `LibraryFunctionEntry`. */
      initialValue?: string;
    }
  >;
  /** Declared visibility when not PUBLIC. */
  visibility?: "PRIVATE" | "PROTECTED";
  /** Declared INTERNAL; `visibility` says PROTECTED for an older reader. Absent in older archives. */
  internal?: true;
  /** This entry is a lowered ACTION; callers may bind the block's inputs/outputs by name. */
  fromAction?: true;
  /** Declared FINAL: no derived block may declare it again. Absent in older archives, whose C++ says so. */
  isFinal?: true;
  /** Declared ABSTRACT: a block with instances gives it a body. Absent in older archives. */
  isAbstract?: true;
  /** Set by the loader on an older archive's method whose C++ prototype gave
   *  every STRING length; never written. */
  prototypeShapes?: true;
}

/**
 * A property of a library function block: its type and which accessors it has.
 */
export interface LibraryPropertyEntry {
  /** Property name, as the block's C++ accessors `get_<name>`/`set_<name>` spell it. */
  name: string;
  /** Property type (its `name` is the property's). */
  type: LibraryVarType;
  /** As in `LibraryMethodEntry`, for GET. */
  resultRefersTo?: string[];
  /** The property has a GET accessor. */
  get?: true;
  /** The property has a SET accessor. */
  set?: true;
  /** Effects of GET (see LibraryEffects). Absent in older archives. */
  getEffects?: LibraryEffects;
  /** Effects of SET (see LibraryEffects). Absent in older archives. */
  setEffects?: LibraryEffects;
  /** Declared visibility when not PUBLIC. Optional, no format bump: absent
   *  (an older archive, or a PUBLIC property) reads as PUBLIC. */
  visibility?: "PRIVATE" | "PROTECTED";
  /** Declared INTERNAL, as in `LibraryMethodEntry`. */
  internal?: true;
  /** GET's own access, when it is declared with one; it replaces `visibility`. */
  getVisibility?: "PUBLIC" | "PRIVATE" | "PROTECTED";
  /** SET's own access, as `getVisibility`. */
  setVisibility?: "PUBLIC" | "PRIVATE" | "PROTECTED";
  /** `GET INTERNAL`, as `internal`. */
  getInternal?: true;
  /** `SET INTERNAL`, as `internal`. */
  setInternal?: true;
  /** Declared FINAL. Absent in older archives. */
  isFinal?: true;
  /** Declared ABSTRACT. Absent in older archives. */
  isAbstract?: true;
}

/**
 * Library function block entry in a manifest.
 */
export interface LibraryFBEntry {
  /** Function block name */
  name: string;
  /** Declared INTERNAL: open to its own library only. Absent in older archives. */
  internal?: true;
  /** Declared FINAL: no block may extend it. Absent in older archives. */
  isFinal?: true;
  /** Declared ABSTRACT: it has no instances. Absent in older archives. */
  isAbstract?: true;
  /** The C++ name, when it is not `name`: one that cannot keep its name beside the runtime (`NAME__L`). Absent in older archives. */
  cppName?: string;
  /**
   * Body language, when the block is NOT compiled by STruC++.
   *
   * Absent on every ordinary ST/IL block — those are compiled here and their
   * C++ rides in `chunks`. Present on a block whose body is C/C++ or Python:
   * STruC++ recovered this interface from the file's ST header but never
   * parsed the body, emitted no chunk for it, and carried the authored file
   * verbatim in `sources`. A consumer seeing this field must lower the source
   * itself (through whatever native bridge it implements) instead of linking
   * a chunk; see `native-sources.ts` for why the body is transported rather
   * than compiled.
   */
  implementation?: "cpp" | "python";
  /**
   * File in `sources` holding this block's body. Set alongside
   * `implementation` so a consumer can find the source without inferring the
   * file name from the block name — the two need not match, and a
   * case-insensitive guess would be wrong on a case-sensitive filesystem.
   */
  sourceFile?: string;
  /** Input variables */
  inputs: LibraryVarType[];
  /** The inputs whose declaration gives an initial value, possibly none. Absent in older archives, which do not tell. */
  initialInputs?: string[];
  /**
   * The upper-case names of the inputs declared R_EDGE or F_EDGE, and which:
   * a block that extends this one computes them. Absent without any and in
   * older archives.
   */
  edgeInputs?: Record<string, "R_EDGE" | "F_EDGE">;
  /** Output variables */
  outputs: LibraryVarType[];
  /** In-out variables */
  inouts: LibraryVarType[];
  /**
   * The place of each in-out among the inputs and in-outs together, in
   * declaration order (positional arguments). Written when a block has both.
   */
  inoutPositions?: number[];
  /**
   * Set by a compiler whose function-block VAR_IN_OUT members are bound by
   * reference at each call (`IEC_INOUT<T>`). Absent on an archive built
   * before that (by-value members): a consumer then copies the argument in
   * and back around the call, and warns that the library should be rebuilt.
   */
  inoutByReference?: true;
  /** Set by the loader on an older archive's block whose C++ class gave every
   *  STRING / WSTRING in/out's length; never written. */
  prototypeInOuts?: true;
  /**
   * `VAR` members — the block's own internal state, declared exactly as the
   * interface arrays are.
   *
   * Needed because a RETAINed instance retains everything the block runs on,
   * not just its interface: a TON restored with Q and ET but without its
   * STATE and start timestamp comes back in a configuration it could never
   * have reached by running.
   *
   * Declarative rather than pre-flattened, so one entry describes
   * `buf : ARRAY[0..99] OF REAL` instead of a hundred. The consumer already
   * walks declarations exactly this way for user-defined FBs, and every type a
   * local can name — library structs, nested FB types — is already exported in
   * `types` / `functionBlocks`, so the same walk resolves them here.
   *
   * Optional. An archive built before this field exists still loads, and a
   * RETAINed instance of one of its blocks retains the visible surface only —
   * with a compile warning naming the block, because a partial retain that
   * nobody is told about is the thing this field exists to prevent.
   */
  locals?: LibraryVarType[];
  /**
   * The VAR_INST variables of the block's methods, as `METHOD.VARIABLE` with
   * the C++ member as `cppName`: state of the instance, which a RETAINed one
   * retains. Those of a NON_RETAIN block are left out. Absent without any and
   * in older archives.
   */
  methodVariables?: LibraryVarType[];
  /**
   * The block's own methods (ACTIONs included). Present, possibly empty, on
   * an archive that lists methods: a consumer then binds named arguments and
   * fills omitted inputs of `inst.M(...)` from it. Absent on an older archive,
   * whose method calls pass their arguments through as written.
   */
  methods?: LibraryMethodEntry[];
  /**
   * The block's own properties. Present, possibly empty, on an archive that
   * lists them: a consumer then reads and writes them through their accessors
   * and, with `temps` and `extends`, knows every member of the block.
   */
  properties?: LibraryPropertyEntry[];
  /**
   * Its own METHOD FB_init is its start-up FB_init (the library was compiled
   * with the feature fb_init): a consumer calls it on each instance, after
   * the FB_init of its bases. Optional, no format bump: absent on a block
   * without one and on an older archive.
   */
  fbInit?: true;
  /**
   * Its C++ class defines `__fb_init_members`, which runs the FB_init of its
   * members; its parameters are the FB_init inputs of its chain, base first
   * (fb-init.ts `fbInitInputs`). Optional, like {@link fbInit}.
   */
  fbInitMembers?: true;
  /**
   * The global instances with FB_init work (upper-case names, this library's
   * or a dependency's) that creating an instance reads, through its members'
   * initial values, before their FB_init runs. Optional, like {@link fbInit}:
   * absent when there is none.
   */
  fbInitReads?: string[];
  /**
   * What its code reads of those instances, as `LibraryFunctionEntry.fbInitReads`,
   * inherited code included: by METHOD name, `GET P` / `SET P`, `()` for its
   * body and `__NEW` for its start-up FB_init work (upper-case keys).
   */
  fbInitCodeReads?: Record<string, string[]>;
  /**
   * Its C++ class defines or inherits `__fb_exit_all`, which runs the FB_exit
   * of an instance `__DELETE` frees (the library was compiled with the feature
   * fb_exit). Optional, like {@link fbInit}.
   */
  fbExit?: true;
  /** `VAR_TEMP` members, when the block has any (members of the C++ class). */
  temps?: LibraryVarType[];
  /** The function block this one EXTENDS. */
  extends?: string;
  /** The interfaces this one IMPLEMENTS (its own, not its bases'); absent in older archives. */
  implements?: string[];
  /** Block-level help text shown in editor hover dialogs. Authored in
   *  the library's `library.json` and merged into the manifest at build
   *  time (see scripts/generate-*.mjs). Optional so existing archives
   *  without docs still load. */
  documentation?: string;
  /** Folder path within the library — see `LibraryFunctionEntry.category`. */
  category?: string;
}

/**
 * An INTERFACE a library declares: its methods and properties, the
 * signatures its implementers and its callers bind to.
 */
export interface LibraryInterfaceEntry {
  /** Interface name */
  name: string;
  /** Declared INTERNAL: open to its own library only. Absent in older archives. */
  internal?: true;
  /** The C++ name, when it is not `name`: one that cannot keep its name beside the runtime (`NAME__L`). */
  cppName?: string;
  /** The library whose identical declaration this is; it has no C++ of its own here. */
  reexportedFrom?: string;
  /** The interfaces it EXTENDS. */
  extends?: string[];
  /** Its METHOD prototypes. */
  methods: LibraryMethodEntry[];
  /** Its PROPERTY prototypes, when it has any. */
  properties?: LibraryPropertyEntry[];
  /** Documentation extracted from the source. */
  documentation?: string;
  /** Category for organization. */
  category?: string;
}

/**
 * Library type entry in a manifest.
 */
export interface LibraryTypeEntry {
  /** Type name */
  name: string;
  /** Declared INTERNAL: open to its own library only. Absent in older archives. */
  internal?: true;
  /** The name it is declared under, where this compile gave it another. Never written to an archive. */
  declaredName?: string;
  /** For an alias of `REFERENCE TO ARRAY[..] OF T`: that type. Such an alias has no C++ of its own: a consumer writes the inline form for it. */
  referenceArray?: LibraryVarType;
  /** An alias of several reference levels (`TYPE PP : POINTER TO POINTER TO INT`);
   *  absent for other types and in older archives. */
  referenceShape?: LibraryVarType;
  /** The C++ name, when it is not `name`: one that cannot keep its name beside the runtime (`NAME__L`). Absent in older archives. */
  cppName?: string;
  /** The library whose identical declaration this is; it has no C++ of its own here. */
  reexportedFrom?: string;
  /** Type kind (struct, union, enum, alias); `union` is a UNION (feature union). */
  kind: "struct" | "union" | "enum" | "alias";
  /**
   * A STRUCT that holds instances of FUNCTION_BLOCKs, from a compile with the
   * feature fb_init: whether they have start-up work, which its
   * `__fb_init_struct` runs. Absent in older archives.
   */
  fbInit?: boolean;
  /** As {@link LibraryFBEntry.fbExit}, for a STRUCT that holds such instances. */
  fbExit?: true;
  /** As {@link LibraryFBEntry.fbInitReads}: through a STRUCT's base and fields, an alias's or ARRAY's type. */
  fbInitReads?: string[];
  /** Base type (for alias/enum/subrange). Recorded for an alias of a named or
   *  elementary type, not of an ARRAY, POINTER TO or REF_TO, and for a
   *  subrange; absent in older archives. */
  baseType?: string;
  /** The target of an alias of a single-level POINTER TO (`TYPE PINT : POINTER
   *  TO INT`); absent in older archives. */
  pointerTarget?: string;
  /** The target of an alias of a single-level REF_TO (`TYPE RINT : REF_TO
   *  INT`); absent in older archives. */
  refTarget?: string;
  /** The target of an alias of a single-level REFERENCE TO (`TYPE MR :
   *  REFERENCE TO INT`); absent in older archives. */
  referenceTarget?: string;
  /** The shape of an alias of an ARRAY (`TYPE A : ARRAY[1..3] OF INT`):
   *  constant bounds and element type; absent in older archives. */
  arrayDimensions?: Array<{ start: number; end: number }>;
  /** The shape of an ARRAY[*] alias (`TYPE A : ARRAY[*, 0..1] OF INT`): one
   *  entry per dimension, fixed bounds or `null` for `*`; absent for other
   *  types and in older archives. */
  arrayShape?: Array<{ start: number; end: number } | null>;
  /** Element type of an ARRAY alias (see `arrayDimensions`). */
  elementTypeName?: string;
  /** Reference levels of an ARRAY alias's POINTER TO / REF_TO / REFERENCE TO element. */
  elementReferenceChain?: ReferenceKind[];
  /** Length of an ARRAY alias's STRING(n) / WSTRING(n) element. */
  elementMaxLength?: number | string;
  /** Outermost reference level of an alias of a POINTER TO / REF_TO ARRAY. */
  referenceKind?: ReferenceKind;
  /** The values of an enumeration in declaration order, each with its
   *  explicit integer value when written, past 2^53 as its decimal digits;
   *  absent in older archives. */
  members?: Array<{ name: string; value?: number | string }>;
  /** Set by `{attribute 'qualified_only'}`: the members are reached only qualified. */
  qualifiedOnly?: true;
  /** Never in an archive: `qualifiedOnly` for this compile, but an expected type still reaches the values. */
  valuesByType?: true;
  /** Never in an archive: the library compiled declares a type of the name, an identical copy of another library's. */
  besideCopy?: true;
  /** An alias of BIT (`baseType` BOOL); absent in older archives. */
  bit?: true;
  /** Set by `{attribute 'strict'}`: the enumeration takes its own values only. */
  strict?: true;
  /** The value an enumeration declares as its default (`:= T2`); absent
   *  without one and in older archives. */
  defaultMember?: string;
  /** The default an alias, subrange or ARRAY TYPE declares (`TYPE T : INT := 5`),
   *  as ST text; absent without one and in older archives. */
  defaultValue?: string;
  /** Length of an alias of STRING(n) / WSTRING(n) (`baseType` STRING / WSTRING). */
  maxLength?: number | string;
  /** The lower bound of a subrange TYPE (`TYPE R : INT(3..9)`) written as an
   *  integer literal, in decimal (exact to 64 bits), where its variables start
   *  without a default; absent otherwise and in older archives. */
  subrangeLow?: string;
  /** Its upper bound, likewise; absent in older archives. */
  subrangeHigh?: string;
  /** The STRUCT this one EXTENDS (`TYPE LB EXTENDS LS`), so a consumer can
   *  name the relation in a refusal; absent without a base and in older
   *  archives. */
  extends?: string;
  /** Struct member fields (name + declared type), so a consuming compilation
   *  can type member access on a dependency struct (e.g. `MATH.PI`). Only set
   *  for `kind: "struct"` and `kind: "union"`; optional for backward compatibility.
   *  `maxLength` is a STRING(n) / WSTRING(n) field's length; the ARRAY and
   *  reference shape of a field is recorded as for an FB member, and so is
   *  its `cppName` when the member was renamed. All are absent in older
   *  archives. */
  fields?: Array<
    {
      name: string;
      type: string;
      maxLength?: number | string;
      /** A BIT member (`type` BOOL), packed with its neighbours; absent in older archives. */
      bit?: true;
    } & Pick<
      LibraryVarType,
      | "cppName"
      | "arrayDimensions"
      | "elementTypeName"
      | "elementReferenceChain"
      | "elementMaxLength"
      | "referenceKind"
      | "referenceChain"
    >
  >;
  /** Type-level help text — same lifecycle as `LibraryFBEntry.documentation`,
   *  populated automatically from the structured doc-block slot in CODESYS
   *  imports (typically the type's revision-history comment for OSCAT) and
   *  overridable via `library.json`. */
  documentation?: string;
  /** Folder path within the library — see `LibraryFunctionEntry.category`. */
  category?: string;
}

/**
 * Library global-variable entry in a manifest.
 *
 * One per name declared in a library's `VAR_GLOBAL` blocks (e.g. OSCAT's
 * `MATH : CONSTANTS_MATH`). The variable's storage is emitted by the library
 * as an `inlineGlobal` chunk; this entry is what lets a *consuming* compilation
 * see the symbol so `MATH.PI` resolves. Globals from every imported library are
 * registered into the same shared global scope, so a program importing two
 * libraries sees both libraries' globals together (additively).
 */
export interface LibraryGlobalEntry {
  /** Global variable name (as declared). */
  name: string;
  /** The C++ name, when it is not `name`: a name the runtime declares, emitted as `NAME_`. Absent in older archives. */
  cppName?: string;
  /** Declared type name (elementary or a library type, e.g. CONSTANTS_MATH). */
  type: string;
  /** The outermost reference level of a POINTER TO, REF_TO or REFERENCE TO
   *  global (`type` is its target); absent for a value and in older archives. */
  referenceKind?: ReferenceKind;
  /** Every reference level, outermost first, when there is more than one. */
  referenceChain?: ReferenceKind[];
  /** Length of a STRING(n) / WSTRING(n) global; absent in older archives. */
  maxLength?: number | string;
  /** The bounds and element of an inline ARRAY global; absent in older archives. */
  arrayDimensions?: Array<{ start: number; end: number }>;
  elementTypeName?: string;
  elementReferenceChain?: ReferenceKind[];
  elementMaxLength?: number | string;
  /** True for `VAR_GLOBAL CONSTANT` entries. */
  constant?: boolean;
  /** The global variable list that declares it, which qualifies it (`LIST.x`); absent in older archives. */
  list?: string;
  /** Its name in that list, when `name` is not it (`LIST__X`). */
  listVariable?: string;
  /**
   * An integer CONSTANT's value, when its initial value folds to one (a
   * consumer's ARRAY bounds, subranges and CASE labels may name it); absent
   * in older archives and for any other global.
   */
  value?: number;
  /** The CONSTANT's value where `value` cannot hold it: past 2^53, BOOL, ARRAY or STRUCT. Absent in older archives. */
  constantValue?: LibraryConstantValue;
  /** The CONSTANT's initial value as ST text that names no other constant, where `value` does not tell it. Absent in older archives. */
  initialValue?: string;
  /** True for a RETAIN global: a consumer lists it in its retain table. Absent in older archives. */
  retain?: true;
  /**
   * The library's global FB_init function (chunk `__FB_INIT_GLOBALS_<LIB>`)
   * runs its FB_init work (the library was compiled with the feature
   * fb_init). Optional, no format bump: absent on a global without such work
   * and on an older archive.
   */
  fbInit?: true;
  /** That work changes nothing that is read of the instance. Absent in older archives. */
  fbInitUnread?: true;
  /** Folder path within the library — see `LibraryFunctionEntry.category`. */
  category?: string;
}

/**
 * Library manifest describing a compiled library's public interface.
 */
/** Name of the bundled library that lists the standard functions of the std-function registry. */
export const STD_FUNCTIONS_LIBRARY = "iec-std-functions";

/**
 * The bundled library whose FUNCTIONs (the Ed. 3 Table 36 date and time
 * functions) give way to a FUNCTION of the same name in any other library.
 */
export const YIELDING_FUNCTIONS_LIBRARY = "iec-standard-fb";

export interface LibraryManifest {
  /** Library name (kebab-case identifier; matches the .stlib filename
   *  and is what dependency declarations reference). */
  name: string;
  /** Optional human-readable label for tooling that surfaces libraries
   *  to end users (editor library trees, package managers). When unset,
   *  consumers fall back to `name`. Authored in `library.json` and
   *  carried unchanged through compile. */
  displayName?: string;
  /** Library version */
  version: string;
  /** The length of a STRING or WSTRING declared without one in this library
   *  (80 when compiled with the feature string_default_80). Absent means 254. */
  stringDefaultLength?: number;
  /** Function parameters record their POINTER TO, REF_TO and ARRAY shapes,
   *  not only REFERENCE TO. Absent in archives written before. */
  parameterShapes?: true;
  /** Every STRING / WSTRING length written in the library is recorded, so one
   *  recorded without a length has `stringDefaultLength` (254 when absent).
   *  Absent in archives written before. */
  stringLengthsRecorded?: true;
  /** Human-readable description */
  description?: string;
  /** C++ namespace for the library */
  namespace: string;
  /** The ST name that qualifies the library's POUs, types, globals and
   *  enumerations (`NS.F()`, feature library_namespaces). Absent in older
   *  archives: the name with each non-identifier character as `_`. */
  stNamespace?: string;
  /** Exported functions */
  functions: LibraryFunctionEntry[];
  /** Exported function blocks */
  functionBlocks: LibraryFBEntry[];
  /** Exported types */
  types: LibraryTypeEntry[];
  /** Exported global variables (from the library's VAR_GLOBAL blocks).
   *  Optional for backward compatibility with archives compiled before
   *  globals were exported — consumers treat a missing field as empty. */
  globals?: LibraryGlobalEntry[];
  /** Exported INTERFACEs; absent in older archives, whose interfaces a consumer does not see. */
  interfaces?: LibraryInterfaceEntry[];
  /**
   * The instances of a block with an input EN whose EN the library's own code
   * gives: a program's call that leaves it out keeps that EN. `block` is `*`
   * for any block, `instance` `THIS` for any instance. Absent without any and
   * in older archives.
   */
  givenEn?: Array<{ block: string; instance: string }>;
  /** C++ headers to include */
  headers: string[];
  /** Whether this is a built-in C++ runtime library */
  isBuiltin: boolean;
  /** Its FUNCTIONs named like standard ones overload them: a call that fits the standard function keeps it. */
  overloadsStandard?: true;
  /**
   * The vendors' libraries that this bundled one, loaded by a dialect, takes
   * the place of (`Tc2_Standard`): their namespaces find its declarations,
   * which replace the other bundled ones and the standard functions.
   */
  standsFor?: string[];
  /** Original ST source files (for ST libraries) */
  sourceFiles?: string[];
  /** The declared spelling of each name above that its source does not write
   *  in upper case, by upper-cased name (`MYFIELD` → `MyField`). For messages
   *  and tools; every lookup goes by `name`. Absent in older archives. */
  spellings?: Record<string, string>;
}

/**
 * Reference to another symbol from a library chunk's dep graph.
 *
 * Recorded by the library compiler when it scans a chunk's body for
 * cross-symbol references. Codegen walks these edges to compute the
 * reachable-from-the-user's-AST closure and only emit those chunks.
 */
export interface LibraryChunkDep {
  /** Owning archive name (matches `LibraryManifest.name`). The library
   *  compiler resolves edges at compile time, so this is always the
   *  actual archive name — including for same-archive deps (no `"this"`
   *  sentinel). Consumers can index every dep through the
   *  symbol→archive map without a separate normalisation step. */
  library: string;
  /** Referenced symbol's uppercase name (matches `LibraryChunk.name`
   *  in the target archive). */
  name: string;
  /** Target chunk kind when the target library also has a chunk of
   *  another kind under `name` (a type/FB and an inline global); absent
   *  in older archives, where the name is unambiguous or resolved by all. */
  kind?: LibraryChunk["kind"];
}

/**
 * Per-symbol chunk in a compiled library.
 *
 * One chunk per top-level declaration: function, function block, type
 * (struct/enum/alias group), or inline global. `header` + `cpp`
 * concatenated in chunk-array order reproduce the legacy library-wide
 * header/cpp blobs — the chunked form is a refinement, not a rewrite,
 * of what the codegen used to emit as one chunk per library.
 *
 * The chunks-and-deps representation is what enables function-level
 * tree-shaking: codegen walks the user's AST, seeds the closure with
 * referenced names, BFS-traverses `deps`, then emits only the chunks
 * in the closure. Symbols that no reachable chunk depends on never
 * appear in the user's `generated.hpp`/`generated.cpp`.
 */
export interface LibraryChunk {
  /** Symbol name (uppercase). Matches an entry in
   *  `manifest.functions`, `manifest.functionBlocks`, `manifest.types`,
   *  or names an inline global owned by this library. */
  name: string;
  /** Top-level kind. Drives forward-decl ordering during emission
   *  (function blocks need forward decls so circular FB-to-FB
   *  references resolve; types and functions don't). */
  kind: "function" | "functionBlock" | "type" | "inlineGlobal";
  /** Slice of this library's emitted header code that declares this
   *  symbol — class declaration, struct body, function prototype, or
   *  inline-global definition — plus any same-line `using IEC_X = X;`
   *  alias that conventionally accompanies it. Concatenating every
   *  chunk's `header` in array order reproduces the legacy
   *  library-wide `headerCode` blob byte-for-byte. */
  header: string;
  /** Slice of this library's emitted cpp code that implements this
   *  symbol — constructor + `operator()` bodies for FBs, function
   *  bodies for free functions. Empty string for types and inline
   *  globals whose entire materialisation lives in `header`. */
  cpp: string;
  /** Symbols this chunk references in its body. Same-archive entries
   *  use `library: "this"`; cross-archive entries name the owning
   *  archive's `manifest.name`. The codegen treats these as edges
   *  in the chunk-reachability graph. */
  deps: LibraryChunkDep[];
  /** The C macros only the chunk's `{external ...}` code names, which it needs defined. */
  inlineMacros?: string[];
  /** A copy of this library's chunk of the same name (see `reexportedFrom`), used only when that library is not loaded. */
  copyOf?: string;
}

/**
 * One library compilation error. `line` and `column` are 1-based when set.
 */
export interface LibraryCompileError {
  message: string;
  file?: string;
  line?: number;
  column?: number;
  /** Owning library of a multi-library group diagnostic. */
  library?: string;
  /** A hint on what to write instead, as a compile diagnostic has it. */
  suggestion?: string;
}

/**
 * Result of compiling a library.
 */
export interface LibraryCompileResult {
  /** Whether compilation succeeded */
  success: boolean;
  /** The library manifest */
  manifest: LibraryManifest;
  /** Generated C++ header */
  headerCode: string;
  /** Generated C++ implementation */
  cppCode: string;
  /** Per-symbol chunks. Populated from Phase 2 onward; Phase 1 ships
   *  the type definition only so consumers can be migrated
   *  incrementally. When non-empty, concatenating chunks in array
   *  order reproduces `headerCode` / `cppCode`. */
  chunks?: LibraryChunk[];
  /** The declarations of its dependencies the library was compiled with. */
  uses?: LibraryUse[];
  /** Compilation errors */
  errors: LibraryCompileError[];
  /** Source warnings of the compile (absent when it did not run) */
  warnings?: LibraryCompileError[];
}

/** A declaration of another library an archive was compiled with (`used-declarations.ts`). */
export interface LibraryUse {
  library: string;
  /** Upper-cased declared name. */
  name: string;
  kind: "type" | "functionBlock" | "interface" | "function" | "global";
  /** A constant expression read it: its values and their order count too. */
  values?: true;
  /** How many inputs and outputs a block had. */
  inputs?: number;
  outputs?: number;
  /** The members it had, upper-cased: what is added beside them is no change. */
  members?: readonly string[];
  /** The digest of the declaration, reduced to those parts. */
  digest: string;
}

/**
 * Single-file `.stlib` archive format containing metadata + compiled C++ code.
 *
 * Emission to a consumer is per-symbol via `chunks` — the codegen
 * tree-shake walks the user's AST and emits only reachable chunks
 * into the final `generated.hpp` / `generated.cpp`. There is no
 * library-wide blob field: the legacy `headerCode` / `cppCode` were
 * retired in Phase 4 of the function-level tree-shaking work.
 */
export interface StlibArchive {
  /**
   * The declarations of its dependencies the library was compiled with; absent
   * where there are none, or in an archive of an earlier compiler.
   */
  uses?: LibraryUse[];
  /** Those of `uses` the loaded libraries declare otherwise, or no longer. In memory only. */
  staleUses?: ReadonlyArray<{ name: string; library: string; missing?: true }>;
  /** Set on a loaded archive: upper-cased name of a declaration it exports → the loaded library that declares it. */
  reexports?: Readonly<Record<string, string>>;
  /** Its declarations of another library that the loaded one declares differently. In memory only. */
  staleReexports?: ReadonlyArray<{ name: string; library: string }>;
  /**
   * Format version for forward compatibility: 2 when a global's `cppName`
   * differs from the one older compilers derive (`Sqrt` as `Sqrt__` beside a
   * global `Sqrt_`), so that they refuse the archive instead of misreading it;
   * 3 when a function, function block or method takes an `ANY`/`ANY_<type>`
   * input (`anyInput`), which older compilers would call with a plain value;
   * 4 when a STRUCT has a BIT member, which they would name as an ordinary one;
   * 5 when a chunk depends on `X__NS`, or the manifest names it, the `X` of
   * a library whose archive emits it as `X` (see clash-renames.ts), which they
   * would not find;
   * 1 otherwise.
   */
  formatVersion: 1 | 2 | 3 | 4 | 5;
  /** Library metadata (function/FB/type signatures for symbol registration) */
  manifest: LibraryManifest;
  /** Per-symbol chunks. One entry per top-level declaration emitted
   *  by the library compiler: function, function block, type, or
   *  inline global. Each chunk owns its header/cpp slices plus the
   *  dep edges to other chunks (in this archive or any declared dep).
   *  Empty for synthetic libraries that bypass `compileLibrary`
   *  (e.g. `iec-std-functions` is built from the std-function registry
   *  and contributes only symbol-table entries, no C++ output). */
  chunks: LibraryChunk[];
  /** Original source files (ST omitted for closed-source distribution).
   *
   *  `--no-source` / `noSource` strips the ST entries, whose symbols are
   *  already compiled into `chunks` and therefore usable without them. It
   *  does NOT strip native (C/C++, Python) entries: those have no chunk, so
   *  their source IS the deliverable and an archive without it is unbuildable
   *  by any consumer. Closed-source distribution of a native block is not a
   *  thing this format can express.
   *  `category` mirrors the manifest entry category for the POUs declared
   *  in this file so `--decompile-lib` can recreate the folder hierarchy
   *  on disk without re-parsing the source. Sources that span multiple
   *  POUs (e.g. iec-standard-fb's counter.st) all share one category by
   *  construction — every POU declared in the same file came from the
   *  same input folder. */
  sources?: Array<{ fileName: string; source: string; category?: string }>;
  /** Global constants required by this library (e.g., STRING_LENGTH, LIST_LENGTH) */
  globalConstants?: Record<string, number>;
  /** Conditional-pragma defines the library was compiled with (`''` for a
   *  bare name). Present, possibly empty, exactly when the dialect had the
   *  feature `conditional_pragmas`; a rebuild from `sources` needs the same. */
  pragmaDefines?: Record<string, string>;
  /**
   * Library archives this archive depends on. `compileStlib` records the
   * `dependencies` passed to it in order. Group compiles derive them from
   * chunk cross-library edges, including cycles, and sort them
   * case-insensitively by name with no duplicates.
   */
  dependencies: Array<{ name: string; version: string }>;
}

/**
 * Result of compiling an ST library into a `.stlib` archive.
 */
export interface StlibCompileResult {
  /** Whether compilation succeeded */
  success: boolean;
  /** The compiled archive */
  archive: StlibArchive;
  /** Compilation errors */
  errors: LibraryCompileError[];
  /** Source warnings of the compile (absent when it did not run) */
  warnings?: LibraryCompileError[];
}
