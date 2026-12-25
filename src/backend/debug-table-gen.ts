// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Debug Table Generator
 *
 * Emits two artifacts alongside the normal compile() output:
 *
 *   1. `debugTableCpp` — contents for generated_debug.cpp, the per-project
 *      pointer tables consumed by strucpp::debug::handle_*() in the runtime
 *      header debug_dispatch.hpp.
 *
 *   2. `debugMap` — a JSON-serializable manifest the editor uses to translate
 *      variable paths (e.g. "INSTANCE0.speeds[5]") into the (arrayIdx,
 *      elemIdx) address pairs the target expects.
 *
 * Every leaf variable — including array elements, struct fields, and FB
 * input/output/inout members — gets its own entry. Leaves are packed into
 * arrays capped at 8,000 entries to stay below AVR GCC's 32,767-byte
 * single-object limit. A new array is also started at each program-instance
 * boundary so per-program edits don't cascade down the table.
 */

import type {
  CompilationUnit,
  ProgramDeclaration,
  TypeReference,
  StructDefinition,
  TypeDeclaration,
  VarDeclaration,
} from "../frontend/ast.js";
import type { ProjectModel } from "../project-model.js";
import {
  getProjectNamespace,
  instanceMemberName,
  instancePathName,
} from "../project-model.js";
import { programsReachedByName } from "../semantic/program-access.js";
import type {
  FunctionBlockSymbol,
  SymbolTables,
  VariableSymbol,
} from "../semantic/symbol-table.js";
import { isElementaryType } from "../semantic/type-registry.js";
import {
  evalIntConst,
  implicitEnumBaseName,
  MAX_TYPE_ALIAS_DEPTH,
} from "../semantic/type-utils.js";
import {
  foldIntegerConstant,
  subrangeBounds,
} from "../semantic/subrange-values.js";
import { formatArrayElementAccess } from "./codegen-utils.js";
import {
  mangledMemberName,
  memberFunctionNamesByFB,
  collisionsIn,
  typeShadowingMemberNames,
  methodVariablesOf,
} from "./member-mangling.js";
import { globalCppName } from "./global-naming.js";
import { bitPlaceOf, bitRunMemberName } from "./bit-runs.js";
import type { SourceSpan } from "../types.js";
import { libraryGlobalType } from "../library/library-loader.js";
import type { StlibArchive } from "../library/library-manifest.js";

// ---------------------------------------------------------------------------
// Type tags — MUST match TypeTag enum in runtime/include/debug_dispatch.hpp.
// ---------------------------------------------------------------------------
export const TAG = {
  BOOL: 0,
  SINT: 1,
  USINT: 2,
  INT: 3,
  UINT: 4,
  DINT: 5,
  UDINT: 6,
  LINT: 7,
  ULINT: 8,
  REAL: 9,
  LREAL: 10,
  BYTE: 11,
  WORD: 12,
  DWORD: 13,
  LWORD: 14,
  LTIME: 15,
  LDATE: 16,
  LTOD: 17,
  LDT: 18,
  STRING: 19,
  WSTRING: 20,
  // 21 is the BIT tag (TAG_BIT)
  TIME: 22,
  DATE: 23,
  TOD: 24,
  DT: 25,
} as const;

export type TagName = keyof typeof TAG;

/**
 * Tag of a BIT member of a STRUCT (feature bit_type): its entry points at the
 * byte holding it and carries the bit number in the high bits of `flags`.
 * Listed in a map's `typeTags` only when the map has such a leaf.
 */
export const TAG_BIT = 21;

/** Shift of the bit number in an entry's `flags`; mirrors LEAF_BIT_SHIFT in debug_table.hpp. */
export const LEAF_BIT_SHIFT = 5;

// ---------------------------------------------------------------------------
// Per-leaf flag bits — MUST match LEAF_FLAG_* in
// runtime/include/debug_table.hpp. ABI: append only, never renumber.
//
// Carried down the leaf walk as an explicit parameter rather than a mutable
// `currentFlags`, because a bit can be *cleared* partway down a subtree —
// today nothing does, but the retain work adds exactly that (a NON_RETAIN
// member inside a RETAIN function-block instance), and a shared mutable
// would leak the cleared value into the following sibling.
// ---------------------------------------------------------------------------
export const LEAF_FLAG_READONLY = 1 << 0;

/** Mirrors LEAF_FLAG_RETAIN in runtime/include/debug_table.hpp. */
export const LEAF_FLAG_RETAIN = 1 << 1;

/** Mirrors LEAF_FLAG_SIZED_STRING in runtime/include/debug_table.hpp: a STRING(n) / WSTRING(n) leaf, n not 254. */
export const LEAF_FLAG_SIZED_STRING = 1 << 2;

/** Mirrors LEAF_FLAG_STATIC in runtime/include/debug_table.hpp: a VAR_STAT, outside every program instance. */
export const LEAF_FLAG_STATIC = 1 << 3;

/** The runtime numbers the table's arrays in one byte (debug_array_count). */
const MAX_ARRAYS = 255;

/** The values an ARRAY lists for the debugger; a larger one is left out, as the table would take minutes to build. */
const MAX_LISTED_VALUES = 250_000;

/** How a reference kind reads in a "not debuggable" warning. */
const REFERENCE_KIND_TEXT: Record<string, string> = {
  pointer_to: "a POINTER TO",
  ref_to: "a REF_TO",
  reference_to: "a REFERENCE TO",
  interface: "an interface reference",
};

/** Why an array whose elements are pointers or references is left out. */
function arrayOfReferencesReason(kind: string): string {
  if (kind === "interface") {
    return "an array of interface references holds addresses, which the debugger cannot show or write.";
  }
  const text = (REFERENCE_KIND_TEXT[kind] ?? "a reference").replace(/^a /, "");
  return `an array of ${text} holds addresses, which the debugger cannot show or write.`;
}

/**
 * Apply one var block's qualifiers to the flags inherited from its container.
 *
 * RETAIN is inherited: declaring `VAR RETAIN inst : FB;` retains every leaf
 * inside `inst`, which is the CODESYS rule. NON_RETAIN is how a member opts
 * back out, so it CLEARS the bit rather than merely failing to set it — and
 * that is exactly why the walk passes flags down as a parameter instead of
 * mutating shared state: a cleared bit must not leak into the next sibling.
 *
 * A constant is never retained: its value is the declaration's.
 */
function applyBlockFlags(
  inherited: number,
  block: {
    isConstant: boolean;
    isRetain: boolean;
    isNonRetain: boolean;
    isStatic?: true | undefined;
  },
): number {
  let flags = inherited;
  if (block.isConstant) flags |= LEAF_FLAG_READONLY;
  if (block.isRetain) flags |= LEAF_FLAG_RETAIN;
  if (block.isNonRetain) flags &= ~LEAF_FLAG_RETAIN;
  if (block.isStatic === true) flags |= LEAF_FLAG_STATIC;
  if (flags & LEAF_FLAG_READONLY) flags &= ~LEAF_FLAG_RETAIN;
  return flags;
}

/**
 * Mirrors `strucpp::retain::HEADER_SIZE` in runtime/include/iec_retain.hpp.
 * Changing one without the other makes the editor's capacity gate disagree
 * with the firmware's own arithmetic.
 */
const RETAIN_HEADER_SIZE = 16;

/**
 * FNV-1a (32-bit) over the retain layout — the ordered `path|layout` of every
 * retained leaf: its type tag, with a string's length, the bounds of a subrange
 * and the values of an enumeration.
 *
 * Identity of the LAYOUT, deliberately not of the program: a body edit leaves
 * this unchanged and retained values survive, while adding, removing, retyping
 * or reordering a retained variable changes it and the stored blob is refused.
 * The project MD5 would have discarded retained state on every unrelated edit.
 *
 * FNV-1a rather than a cryptographic digest because this is a collision-check
 * against accident, not against an attacker, and it has to be computable in a
 * few lines on an AVR as well as here.
 */
function retainLayoutHashOf(
  vars: Array<{ path: string; layout: string }>,
): string {
  let hash = 0x811c9dc5;
  for (const v of vars) {
    for (const ch of `${v.path}|${v.layout}`) {
      hash ^= ch.codePointAt(0) ?? 0;
      // >>> 0 after the multiply: JS bitwise ops are on int32, and FNV needs the
      // product truncated to 32 unsigned bits at every step.
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Render an entry's flags byte as C++.
 *
 * Emits the named constant rather than a literal so `generated_debug.cpp`
 * reads as intent — a reviewer scanning the table sees which leaves are
 * gated without decoding a bitmask — and so a stale generated file fails to
 * compile against a header that renamed the flag instead of silently setting
 * the wrong bit.
 */
function flagsLiteral(flags: number): string {
  const names: string[] = [];
  if (flags & LEAF_FLAG_READONLY) names.push("LEAF_FLAG_READONLY");
  if (flags & LEAF_FLAG_RETAIN) names.push("LEAF_FLAG_RETAIN");
  if (flags & LEAF_FLAG_SIZED_STRING) names.push("LEAF_FLAG_SIZED_STRING");
  if (flags & LEAF_FLAG_STATIC) names.push("LEAF_FLAG_STATIC");
  const bit = flags >> LEAF_BIT_SHIFT;
  if (bit !== 0) names.push(`(${bit} << LEAF_BIT_SHIFT)`);
  return names.length > 0 ? names.join(" | ") : "0";
}

const TAG_NAME_BY_VALUE: Record<number, TagName> = Object.fromEntries(
  Object.entries(TAG).map(([k, v]) => [v, k as TagName]),
) as Record<number, TagName>;

/** Map IEC type name (upper case) → TagName (canonical). Handles aliases. */
const IEC_NAME_TO_TAG: Record<string, TagName> = {
  BOOL: "BOOL",
  SINT: "SINT",
  USINT: "USINT",
  INT: "INT",
  UINT: "UINT",
  DINT: "DINT",
  UDINT: "UDINT",
  LINT: "LINT",
  ULINT: "ULINT",
  REAL: "REAL",
  LREAL: "LREAL",
  BYTE: "BYTE",
  WORD: "WORD",
  DWORD: "DWORD",
  LWORD: "LWORD",
  // __XWORD is platform-width; the debug surface targets the native host
  // (where pointers are 64-bit), so it reads as an LWORD-tagged 8-byte value.
  __XWORD: "LWORD",
  TIME: "TIME",
  LTIME: "LTIME",
  DATE: "DATE",
  LDATE: "LDATE",
  TOD: "TOD",
  TIME_OF_DAY: "TOD",
  LTOD: "LTOD",
  LTIME_OF_DAY: "LTOD",
  DT: "DT",
  DATE_AND_TIME: "DT",
  LDT: "LDT",
  LDATE_AND_TIME: "LDT",
  // A CHAR is one Windows-1252 byte, a WCHAR one UTF-16 code unit.
  CHAR: "BYTE",
  WCHAR: "WORD",
  STRING: "STRING",
  WSTRING: "WSTRING",
};

/** Byte size for each IEC elementary type — authoritative for debug. */
/**
 * The string capacity the debug dispatch assumes.
 *
 * `debug_dispatch.hpp` casts every STRING/WSTRING leaf to
 * `IECStringVar<254>` / `IECWStringVar<254>`. A leaf declared with any other
 * length has its members at different offsets, so it cannot be registered —
 * see the check in `visit()`. Keep in step with those casts.
 */
const DISPATCH_STRING_CAPACITY = 254;

const IEC_NAME_TO_SIZE: Record<string, number> = {
  BOOL: 1,
  SINT: 1,
  USINT: 1,
  INT: 2,
  UINT: 2,
  DINT: 4,
  UDINT: 4,
  LINT: 8,
  ULINT: 8,
  REAL: 4,
  LREAL: 8,
  BYTE: 1,
  WORD: 2,
  DWORD: 4,
  LWORD: 8,
  __XWORD: 8,
  TIME: 4,
  LTIME: 8,
  DATE: 4,
  LDATE: 8,
  TOD: 4,
  TIME_OF_DAY: 4,
  LTOD: 8,
  LTIME_OF_DAY: 8,
  DT: 4,
  DATE_AND_TIME: 4,
  LDT: 8,
  LDATE_AND_TIME: 8,
  CHAR: 1,
  WCHAR: 2,
  // STRING / WSTRING wire widths match `DEBUG_STRING_WIDTH` /
  // `DEBUG_WSTRING_WIDTH` in `runtime/include/debug_dispatch.hpp`.
  // The runtime always writes a full fixed-width window
  // (1 byte length + 126 bytes UTF-8 / 252 bytes UTF-16LE); the
  // editor decoder reads `min(length, 126)` from the prefix and
  // skips the remainder.  Pinning the same constants here keeps the
  // editor's batch-byte arithmetic aligned with what the runtime
  // actually sends per entry.
  STRING: 127,
  WSTRING: 253,
};

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface DebugLeaf {
  arrayIdx: number;
  elemIdx: number;
  /** Path from instance root, e.g. "INSTANCE0.SPEEDS[5]" or
   *  "INSTANCE0.FB_INST.COUNTER". */
  path: string;
  /** IEC type tag name (e.g. "INT", "BOOL", "REAL"). */
  type: string;
  /** Byte size of the leaf (matches type_ops[].size in the runtime). */
  size: number;
  /**
   * Present and `true` only for a leaf the debugger must not modify — an IEC
   * CONSTANT. Omitted otherwise, rather than written as `false`, because a
   * project's map holds thousands of leaves and the flag is rare.
   *
   * Advisory: it exists so the editor can hide the force control instead of
   * offering an action that will be refused. The refusal itself is enforced
   * in the runtime (`LEAF_FLAG_READONLY`), which is what makes an older
   * editor build — or an OPC-UA client that never reads this map — safe.
   *
   * Deliberately additive: `version` stays at 2 so an editor built against
   * the previous manifest keeps loading these maps unchanged. `debug-parser.ts`
   * rejects anything but 2 outright, so bumping it would break every editor
   * pinned to an older strucpp release.
   */
  readOnly?: true;
  /**
   * Present and `true` for a leaf declared `RETAIN` (or inherited from a
   * retained function-block instance). Omitted otherwise — a project's map
   * holds thousands of leaves and the flag is rare.
   */
  retain?: true;
  /** For a `"BIT"` leaf: the bit of the addressed byte, 0 the least significant. */
  bit?: number;
  /**
   * For a `STRING(n)` / `WSTRING(n)` leaf of another length than 254: `n`, the
   * most characters (code units) a write or force stores. Additive, as above.
   */
  maxLength?: number;
}

export interface DebugMapV2 {
  version: 2;
  md5: string;
  typeTags: Record<string, number>;
  arrays: Array<{ index: number; count: number }>;
  leaves: DebugLeaf[];
  /**
   * The retained leaves, in the order the retain blob packs them. Additive, so
   * `version` stays at 2 — the editor's `debug-parser.ts` rejects anything else
   * outright, and an older editor simply ignores this field.
   */
  retainVars?: Array<{
    arrayIdx: number;
    elemIdx: number;
    path: string;
    /** Bytes in the blob; for a string all it can hold, not the leaf's `size`. */
    size: number;
  }>;
  /**
   * Total bytes the retain blob occupies: a 16-byte header plus one payload
   * slot per retained leaf. Matches `strucpp::retain::blob_size()`.
   *
   * Emitted so a build can be REFUSED when the target cannot hold it. Without
   * it the firmware links, runs, finds the blob too large for its buffer and
   * degrades to NON_RETAIN in silence.
   */
  retainBlobSize?: number;
  /**
   * Identity of the retain LAYOUT, not of the program.
   *
   * FNV-1a over `path|layout` for each retained leaf in table order (its type,
   * string length, subrange bounds, enumeration values), so a body edit keeps retained values while adding, removing, retyping or reordering a
   * retained variable invalidates them. Keying on the program MD5 instead would
   * discard retained state on every unrelated edit.
   */
  retainLayoutHash?: string;
}

export interface DebugTableResult {
  /** Contents for generated_debug.cpp (ready to write to disk). */
  debugTableCpp: string;
  /** Structured manifest for the editor (ready to JSON.stringify). */
  debugMap: DebugMapV2;
  /** Any leaves that couldn't be classified (unsupported type construct,
   *  user-defined enum, reference, etc.). Useful for warnings. */
  skipped: LeftOut[];
  /** Retained state the walk could not reach; surfaced as compile warnings. */
  incomplete: LeftOut[];
}

/** State the debug table leaves out, `span` being the declaration in the sources that holds it. */
export interface LeftOut {
  path: string;
  reason: string;
  span?: SourceSpan;
}

/** With the declaration (`TYPE.MEMBER`) it is grouped under. */
type DeclaredLeftOut = LeftOut & { decl?: string };

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface DebugTableGenOptions {
  /** Max entries per debug array. Default 8000 — safe under AVR's 32767-byte
   *  per-object limit assuming sizeof(Entry) == 4. */
  maxEntriesPerArray?: number;
  /** Name of the global configuration instance the generated table references.
   *  The sketch / runtime must declare this with external linkage. */
  configGlobalName?: string;
  /** MD5 to embed in the debug map. Caller computes over (program.st,
   *  strucpp version, projectModel) so the editor can detect staleness. */
  md5?: string;
  /** The length of a STRING or WSTRING declared without one (254, or 80 under
   *  string_default_80); it picks the advice for a skipped string leaf. */
  stringDefaultLength?: number;
  /** The compilation's global constants, which a `STRING(NAME)` length names. */
  globalConstants?: Readonly<Record<string, number>>;
  /** The primary source file: its file-level globals come first, before the
   *  additional sources' in file-name order. */
  primaryFile?: string;
  /** The emitted libraries' RETAIN globals, listed after the unit's own. */
  libraryGlobals?: readonly RetainedLibraryGlobal[];
  /** Only `skipped` and `incomplete` are wanted: two elements stand for all of an array. */
  leftOutOnly?: boolean;
}

/** A RETAIN global of a library the program emits. */
export interface RetainedLibraryGlobal {
  library: string;
  name: string;
  cppName: string;
  type: TypeReference;
}

/** The RETAIN globals of library `archive` among its `reachable` declarations. */
export function retainedGlobalsOf(
  { manifest }: StlibArchive,
  reachable: ReadonlySet<string>,
): RetainedLibraryGlobal[] {
  return (manifest.globals ?? [])
    .filter((g) => g.retain === true && reachable.has(g.name))
    .map((g) => ({
      library: manifest.name,
      name: g.name,
      cppName: g.cppName ?? g.name,
      type: libraryGlobalType(g, manifest.stringDefaultLength),
    }));
}

const DEFAULTS: Required<
  Omit<
    DebugTableGenOptions,
    | "md5"
    | "stringDefaultLength"
    | "globalConstants"
    | "primaryFile"
    | "leftOutOnly"
    | "libraryGlobals"
  >
> = {
  maxEntriesPerArray: 8000,
  configGlobalName: "g_config",
};

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

interface Entry {
  cppExpr: string;
  tagName: TagName | "BIT";
  path: string;
  type: TagName | "BIT";
  size: number;
  /** Bitwise OR of LEAF_FLAG_*, emitted into the entry's `flags` byte. */
  flags: number;
  /** Capacity of a LEAF_FLAG_SIZED_STRING leaf. */
  capacity?: number;
}

/** One leaf of the retain blob. */
interface RetainedLeaf {
  arrayIdx: number;
  elemIdx: number;
  path: string;
  /** Bytes the leaf takes in the blob. */
  size: number;
  /** What the layout hash covers beside the path. */
  layout: string;
  /** A STRING or WSTRING: packed from its own storage, `capacity` units of `unit` bytes. */
  string?: { cppExpr: string; capacity: number; unit: number };
}

export function generateDebugTable(
  ast: CompilationUnit,
  projectModel: ProjectModel,
  symbolTables: SymbolTables,
  opts: DebugTableGenOptions = {},
): DebugTableResult {
  const maxEntries = opts.maxEntriesPerArray ?? DEFAULTS.maxEntriesPerArray;
  const configGlobal = opts.configGlobalName ?? DEFAULTS.configGlobalName;
  const md5 = opts.md5 ?? "";
  const stringDefault = opts.stringDefaultLength ?? DISPATCH_STRING_CAPACITY;
  const constants = opts.globalConstants ?? {};
  /** The value of a STRING length, a constant's name resolved; undefined when unknown. */
  const lengthValue = (length: number | string): number | undefined => {
    if (typeof length === "number") return length;
    const key = Object.keys(constants).find(
      (k) => k.toUpperCase() === length.toUpperCase(),
    );
    return key === undefined ? undefined : constants[key];
  };
  /** True when a STRING length, a constant's name resolved, is not the dispatch's. */
  const otherThanDispatch = (length: number | string): boolean =>
    lengthValue(length) !== DISPATCH_STRING_CAPACITY;
  /** A length as written, with a constant's value: `10`, `SL = 10`. */
  const lengthText = (length: number | string): string => {
    const value = lengthValue(length);
    return typeof length === "string" && value !== undefined
      ? `${length} = ${value}`
      : String(length);
  };

  // Programs only live in the user AST (libraries don't ship PROGRAM blocks),
  // so we index them locally. Types and function blocks come from the symbol
  // table — that's the unified source covering both user-defined declarations
  // and library-loaded entries.
  const programByName = new Map<string, ProgramDeclaration>();
  for (const p of ast.programs) programByName.set(p.name.toUpperCase(), p);
  const reached = programsReachedByName(ast);

  // --- Inputs to the shared member-mangling rule (see member-mangling.ts) ----
  // The table addresses members by the name codegen declared them under, so
  // both predicates have to resolve the same way codegen's do.

  const interfaceNames = new Set(
    ast.interfaces.flatMap((i) => [
      i.name.toUpperCase(),
      ...(i.aliases ?? []).map((alias) => alias.toUpperCase()),
    ]),
  );

  /**
   * Mirrors `CodeGenerator.isUserDefinedType`: a function block, interface,
   * STRUCT/UDT, or program. Elementary types are excluded explicitly — codegen
   * leaves `Time : TIME` unmangled, so mangling it here would name a member
   * that does not exist.
   */
  const shadowingNames = typeShadowingMemberNames(ast);
  const ownStructs = new Set(ast.types.map((t) => t.name.toUpperCase()));
  const isUserDefinedType = (typeName: string): boolean => {
    const upper = typeName.toUpperCase();
    if (isElementaryType(upper)) return false;
    return (
      symbolTables.lookupType(upper) !== undefined ||
      symbolTables.lookupFunctionBlock(upper) !== undefined ||
      interfaceNames.has(upper) ||
      programByName.has(upper)
    );
  };

  /**
   * FB type name → upper-cased member function names of its class, as
   * `CodeGenerator` renames members by (member-mangling.ts).
   */
  const fbInterfaceMethods = memberFunctionNamesByFB(ast);

  // Buckets of entries — grown in order, flushed at program boundary or size cap.
  const arrays: Entry[][] = [[]];
  const leaves: DebugLeaf[] = [];
  /** Retained leaves in walk order — the order the blob packs them. */
  const retainVars: RetainedLeaf[] = [];
  const skipped: DeclaredLeftOut[] = [];
  /** The declaration (`TYPE.MEMBER`, a program's `PROG.VAR` or a global) being walked. */
  let currentDecl: string | undefined;
  /** Where the sources declare what is being walked; a library's member keeps its instance's place. */
  let currentSpan: SourceSpan | undefined;
  /** Walk `fn` for the name `upper` of `declared`. */
  const inPlace = (
    declared: VarDeclaration | undefined,
    upper: string,
    fn: () => void,
  ): void => {
    const outer = currentSpan;
    const at = declared?.names.findIndex((n) => n.toUpperCase() === upper);
    const span = declared?.nameSpans?.[at ?? -1] ?? declared?.sourceSpan;
    if (span !== undefined && span.startLine > 0) currentSpan = span;
    try {
      fn();
    } finally {
      currentSpan = outer;
    }
  };
  /** Walk `fn` under declaration `decl`, for grouping its skips. */
  const inDecl = (
    decl: string,
    declared: VarDeclaration | undefined,
    upper: string,
    fn: () => void,
  ): void => {
    const outer = currentDecl;
    currentDecl = decl;
    try {
      inPlace(declared, upper, fn);
    } finally {
      currentDecl = outer;
    }
  };
  /** `item` with the declaration being walked. */
  const located = (item: LeftOut): DeclaredLeftOut => ({
    ...item,
    ...(currentDecl !== undefined ? { decl: currentDecl } : {}),
    ...(currentSpan !== undefined ? { span: currentSpan } : {}),
  });
  /** Leaves left out without a warning (a non-RETAIN file-level global). */
  let silentSkips = false;
  /** The flags of the leaf being walked: a RETAIN one is warned about even in a silent walk. */
  let leafFlags = 0;
  /** The bounds or values the type of the leaf being walked restricts it to, for the retain layout. */
  let leafValues: string | undefined;
  /** Only RETAIN leaves are listed: inside a library block's own VAR, which the debugger does not show. */
  let retainOnly = false;
  /** Said of a retained variable that holds an address. */
  const notKept = (): string =>
    (leafFlags & LEAF_FLAG_RETAIN) !== 0 ? " RETAIN does not keep it." : "";
  const skip = (item: { path: string; reason: string }): void => {
    if ((silentSkips || retainOnly) && (leafFlags & LEAF_FLAG_RETAIN) === 0) {
      return;
    }
    skipped.push(located(item));
  };
  /**
   * Retained state the walk could not reach — today only a RETAIN on a library
   * block whose manifest predates exported locals.
   *
   * Kept apart from `skipped`, which is a normal list nobody reads on a good
   * build. These are surfaced as compile WARNINGS: the program still builds
   * and its visible surface is still retained, because refusing would strand
   * anyone using a third-party .stlib they cannot rebuild. But a partial
   * retain that nobody is told about is exactly the failure this reports.
   */
  const incomplete: DeclaredLeftOut[] = [];

  const tail = (): Entry[] => arrays[arrays.length - 1]!;

  /** The table has no number left for another array. */
  let full = false;
  const startArray = (): void => {
    if (arrays.length < MAX_ARRAYS) arrays.push([]);
    else full = true;
  };
  /** Room for one more entry; else `path` is left out. */
  /** With `leftOutOnly`: entries of elements that were not walked. */
  let unwalked = 0;
  const ensureRoom = (path: string, flags: number): boolean => {
    if (!full && tail().length >= maxEntries) startArray();
    if (entriesLeft() > 0) return true;
    const kept = leafFlags;
    leafFlags = flags;
    skip({ path, reason: tableFullReason() });
    leafFlags = kept;
    return false;
  };
  const tableFullReason = (): string =>
    `the debug table is full: it holds ${MAX_ARRAYS * maxEntries} values.${notKept()}`;
  /** The entries the table still takes. */
  const entriesLeft = (): number =>
    full
      ? 0
      : (MAX_ARRAYS - arrays.length) * maxEntries +
        (maxEntries - tail().length) -
        unwalked;

  const addLeaf = (
    path: string,
    cppExpr: string,
    iecName: string,
    flags: number,
    /** A STRING / WSTRING leaf's capacity when it is not 254 (LEAF_FLAG_SIZED_STRING). */
    capacity?: number,
  ) => {
    if (retainOnly && (flags & LEAF_FLAG_RETAIN) === 0) return;
    const tagName = IEC_NAME_TO_TAG[iecName.toUpperCase()];
    if (tagName === undefined) {
      skip({ path, reason: `unknown elementary type: ${iecName}` });
      return;
    }
    const size = IEC_NAME_TO_SIZE[iecName.toUpperCase()] ?? 0;
    if (!ensureRoom(path, flags)) return;
    const bucket = tail();
    const arrIdx = arrays.length - 1;
    const elemIdx = bucket.length;
    bucket.push({
      cppExpr,
      tagName,
      path,
      type: tagName,
      size,
      flags,
      ...(capacity !== undefined ? { capacity } : {}),
    });
    leaves.push({
      arrayIdx: arrIdx,
      elemIdx,
      path,
      type: tagName,
      size,
      ...(flags & LEAF_FLAG_READONLY ? { readOnly: true as const } : {}),
      ...(flags & LEAF_FLAG_RETAIN ? { retain: true as const } : {}),
      ...(capacity !== undefined ? { maxLength: capacity } : {}),
    });
    if (flags & LEAF_FLAG_RETAIN) {
      const isString = tagName === "STRING" || tagName === "WSTRING";
      const chars = capacity ?? DISPATCH_STRING_CAPACITY;
      const unit = tagName === "WSTRING" ? 2 : 1;
      retainVars.push({
        arrayIdx: arrIdx,
        elemIdx,
        path,
        size: isString ? chars * unit : size,
        layout: isString
          ? `${tagName}(${chars})`
          : `${tagName}${leafValues ?? ""}`,
        ...(isString ? { string: { cppExpr, capacity: chars, unit } } : {}),
      });
    }
  };

  /**
   * The size and alignment of `typeRef` stored in a UNION, with the widest
   * alignment a target uses; undefined when the walk cannot tell.
   */
  const storedLayout = (
    typeRef: TypeReference,
    depth = 0,
  ): { size: number; align: number } | undefined => {
    if (depth > 32 || (typeRef.referenceKind ?? "none") !== "none") {
      return undefined;
    }
    const times = (
      element: TypeReference,
      dims: ReadonlyArray<{ start: unknown; end: unknown }>,
    ): { size: number; align: number } | undefined => {
      const one = storedLayout(element, depth + 1);
      if (one === undefined) return undefined;
      let count = 1;
      for (const { start, end } of dims) {
        if (typeof start !== "number" || typeof end !== "number") {
          return undefined;
        }
        count *= end - start + 1;
      }
      return { size: one.size * count, align: one.align };
    };
    if (typeRef.arrayDimensions && typeRef.elementTypeName !== undefined) {
      if ((typeRef.elementReferenceChain ?? []).length > 0) return undefined;
      return times(
        {
          kind: "TypeReference",
          sourceSpan: typeRef.sourceSpan,
          name: typeRef.elementTypeName,
          isReference: false,
          referenceKind: "none",
          ...(typeRef.elementMaxLength !== undefined
            ? { maxLength: typeRef.elementMaxLength }
            : {}),
        },
        typeRef.arrayDimensions,
      );
    }
    const name = typeRef.name.toUpperCase();
    if (name === "STRING" || name === "WSTRING") {
      const length =
        typeRef.maxLength === undefined
          ? stringDefault
          : lengthValue(typeRef.maxLength);
      if (length === undefined) return undefined;
      const unit = name === "STRING" ? 1 : 2;
      return { size: (length + 1) * unit, align: unit };
    }
    const elementary = IEC_NAME_TO_SIZE[name];
    if (elementary !== undefined)
      return { size: elementary, align: elementary };
    const def = symbolTables.lookupType(name)?.declaration?.definition;
    const named = (base: string): { size: number; align: number } | undefined =>
      storedLayout({ ...typeRef, name: base }, depth + 1);
    switch (def?.kind) {
      case "TypeReference":
        return def.name.toUpperCase() === name && !def.arrayDimensions
          ? undefined
          : storedLayout(def, depth + 1);
      case "EnumDefinition":
        return named(def.baseType?.name ?? implicitEnumBaseName(def.members));
      case "SubrangeDefinition":
        return named(def.baseType.name);
      case "ArrayDefinition":
        return times(
          def.elementType,
          def.dimensions.map((d) => ({
            start: evalIntConst(d.start),
            end: evalIntConst(d.end),
          })),
        );
      case "StructDefinition": {
        let size = 0;
        let align = 1;
        const runs = new Set<number>();
        for (const field of def.fields) {
          for (const fieldName of field.names) {
            const run = field.type.bit
              ? bitPlaceOf(def.fields, fieldName.toUpperCase())?.run
              : undefined;
            if (run !== undefined && runs.has(run)) continue;
            if (run !== undefined) runs.add(run);
            const one =
              run !== undefined
                ? { size: 1, align: 1 }
                : storedLayout(field.type, depth + 1);
            if (one === undefined) return undefined;
            align = Math.max(align, one.align);
            size =
              def.isUnion === true
                ? Math.max(size, one.size)
                : Math.ceil(size / one.align) * one.align + one.size;
          }
        }
        return { size: Math.ceil(size / align) * align, align };
      }
      default:
        return undefined;
    }
  };

  /** The bounds of a subrange or the values of an enumeration `name` is; undefined for another type. */
  const restrictedValues = (name: string): string | undefined => {
    const lookup = (upper: string): TypeDeclaration | undefined =>
      symbolTables.lookupType(upper)?.declaration;
    const range = subrangeBounds(name, lookup);
    if (range !== undefined) return `(${range.lo}..${range.hi})`;
    const def = lookup(name.toUpperCase())?.definition;
    if (def?.kind !== "EnumDefinition") return undefined;
    let next: bigint | undefined = 0n;
    const values = def.members.map((m) => {
      const value: bigint | undefined =
        m.value === undefined
          ? next
          : foldIntegerConstant(m.value, undefined, true);
      next = value === undefined ? undefined : value + 1n;
      return `${m.name.toUpperCase()}=${value ?? "?"}`;
    });
    return `(${values.join(",")})`;
  };

  /** A type written out, its members included: what the bytes of a retained UNION mean. */
  const layoutText = (typeRef: TypeReference, depth = 0): string => {
    if (depth > 32) return typeRef.name;
    const kind = typeRef.referenceKind ?? "none";
    if (kind !== "none") return kind;
    if (typeRef.arrayDimensions && typeRef.elementTypeName !== undefined) {
      const dims = typeRef.arrayDimensions.map((d) => `${d.start}..${d.end}`);
      const element = layoutText(
        {
          kind: "TypeReference",
          sourceSpan: typeRef.sourceSpan,
          name: typeRef.elementTypeName,
          isReference: false,
          referenceKind: typeRef.elementReferenceChain?.[0] ?? "none",
          ...(typeRef.elementMaxLength !== undefined
            ? { maxLength: typeRef.elementMaxLength }
            : {}),
        },
        depth + 1,
      );
      return `[${dims.join(",")}]${element}`;
    }
    const name = typeRef.name.toUpperCase();
    if (name === "STRING" || name === "WSTRING") {
      return `${name}(${lengthValue(typeRef.maxLength ?? stringDefault) ?? "?"})`;
    }
    const def = symbolTables.lookupType(name)?.declaration?.definition;
    if (def === undefined || IEC_NAME_TO_TAG[name] !== undefined) return name;
    switch (def.kind) {
      case "StructDefinition":
        return `{${def.fields
          .flatMap((f) =>
            f.names.map(
              (n) =>
                `${n.toUpperCase()}:${f.type.bit ? "BIT" : layoutText(f.type, depth + 1)}`,
            ),
          )
          .join(";")}}`;
      case "ArrayDefinition": {
        const dims = def.dimensions.map(
          (d) => `${evalIntConst(d.start)}..${evalIntConst(d.end)}`,
        );
        return `[${dims.join(",")}]${layoutText(def.elementType, depth + 1)}`;
      }
      case "SubrangeDefinition":
        return `${def.baseType.name.toUpperCase()}${restrictedValues(name) ?? ""}`;
      case "EnumDefinition":
        return `${def.baseType?.name.toUpperCase() ?? implicitEnumBaseName(def.members)}${restrictedValues(name) ?? ""}`;
      case "TypeReference":
        return def.name.toUpperCase() === name
          ? name
          : `${layoutText(def, depth + 1)}${restrictedValues(name) ?? ""}`;
      default:
        return name;
    }
  };

  /** A retained UNION is saved as the bytes of its storage. */
  const addUnionBytes = (
    path: string,
    cppExpr: string,
    typeRef: TypeReference,
    flags: number,
  ): void => {
    const size = storedLayout(typeRef)?.size;
    if (size === undefined) {
      incomplete.push(
        located({
          path,
          reason:
            `RETAIN: the size of UNION ${typeRef.name} is not known, so its ` +
            `value is not retained.`,
        }),
      );
      return;
    }
    if (size > entriesLeft()) {
      skip({ path, reason: tableFullReason() });
      return;
    }
    const walked = opts.leftOutOnly === true ? 1 : size;
    unwalked += size - walked;
    for (let i = 0; i < walked; i++) {
      // The first byte stands for the layout of the whole UNION
      leafValues = i === 0 ? layoutText(typeRef) : undefined;
      addLeaf(
        `${path}[${i}]`,
        `::strucpp::union_byte<${i}, ${size}>(${cppExpr})`,
        "BYTE",
        flags,
      );
    }
  };

  /** A BIT member: the byte `cppExpr` addresses, bit `bit` of it (feature bit_type). */
  const addBitLeaf = (
    path: string,
    cppExpr: string,
    bit: number,
    flags: number,
  ): void => {
    if (retainOnly && (flags & LEAF_FLAG_RETAIN) === 0) return;
    if (!ensureRoom(path, flags)) return;
    const bucket = tail();
    const arrIdx = arrays.length - 1;
    const elemIdx = bucket.length;
    const entryFlags = flags | (bit << LEAF_BIT_SHIFT);
    bucket.push({
      cppExpr,
      tagName: "BIT",
      path,
      type: "BIT",
      size: 1,
      flags: entryFlags,
    });
    leaves.push({
      arrayIdx: arrIdx,
      elemIdx,
      path,
      type: "BIT",
      size: 1,
      ...(flags & LEAF_FLAG_READONLY ? { readOnly: true as const } : {}),
      ...(flags & LEAF_FLAG_RETAIN ? { retain: true as const } : {}),
      bit,
    });
    if (flags & LEAF_FLAG_RETAIN) {
      retainVars.push({
        arrayIdx: arrIdx,
        elemIdx,
        path,
        size: 1,
        layout: "BIT",
      });
    }
  };

  // The reference kind a TYPE alias resolves to (`TYPE PI : POINTER TO INT`), if any.
  const aliasReferenceKind = (typeName: string): string | undefined => {
    let name = typeName;
    for (let depth = 0; depth < MAX_TYPE_ALIAS_DEPTH; depth++) {
      // An interface-typed value is a reference to the implementing instance.
      if (interfaceNames.has(name.toUpperCase())) return "interface";
      const def = symbolTables.lookupType(name)?.declaration?.definition;
      if (def?.kind !== "TypeReference") return undefined;
      if (def.referenceKind !== undefined && def.referenceKind !== "none") {
        return def.referenceKind;
      }
      name = def.name;
    }
    return undefined;
  };

  /** The library type whose members the walk is in, if any: their declarations cannot change here. */
  let libraryOwner: string | undefined;
  /** Run `walk` with `owner` as the library type, unless the walk is already inside one. */
  const inLibraryType = (owner: string, walk: () => void): void => {
    const outer = libraryOwner;
    libraryOwner ??= owner;
    try {
      walk();
    } finally {
      libraryOwner = outer;
    }
  };

  /** What to declare a skipped string as so the debugger can show it. */
  const stringAdvice = (name: string): string =>
    stringDefault === DISPATCH_STRING_CAPACITY
      ? `a plain ${name}`
      : `${name}(${DISPATCH_STRING_CAPACITY})`;

  /** How the user can expose a skipped string, or why a library's cannot be. */
  const stringRemedy = (name: string, plural: boolean): string =>
    libraryOwner !== undefined
      ? `${plural ? "They are" : "It is"} declared in the library type ` +
        `${libraryOwner}, so ${plural ? "they" : "it"} cannot be exposed here.`
      : plural
        ? `Declare them as ${stringAdvice(name)} to expose them.`
        : `Declare it as ${stringAdvice(name)} to expose it.`;

  /** Where a default STRING length comes from: this compilation or a library's. */
  const defaultLengthPlace = (): string =>
    libraryOwner !== undefined ? "in its library" : "here";

  /**
   * Why an array whose elements are STRING / WSTRING of another length than
   * the dispatch's is left out whole (one warning, not one per element);
   * undefined for any other element, aliases followed.
   */
  const stringArrayReason = (
    elementTypeName: string,
    elementLength: { maxLength?: number | string; defaultLength?: true },
  ): string | undefined => {
    let name = elementTypeName.toUpperCase();
    let length = elementLength;
    const seen = new Set<string>();
    while (name !== "STRING" && name !== "WSTRING") {
      if (seen.has(name) || IEC_NAME_TO_TAG[name] !== undefined) {
        return undefined;
      }
      seen.add(name);
      const def = symbolTables.lookupType(name)?.declaration?.definition;
      if (def?.kind !== "TypeReference" || def.arrayDimensions !== undefined) {
        return undefined;
      }
      if (def.referenceKind !== undefined && def.referenceKind !== "none") {
        return undefined;
      }
      name = def.name.toUpperCase();
      length = {
        ...(def.maxLength !== undefined ? { maxLength: def.maxLength } : {}),
        ...(def.defaultLength === true ? { defaultLength: true as const } : {}),
      };
    }
    const max = length.maxLength;
    // A resolved length is walked element by element (LEAF_FLAG_SIZED_STRING)
    if (
      max === undefined ||
      !otherThanDispatch(max) ||
      lengthValue(max) !== undefined
    ) {
      return undefined;
    }
    const declared =
      length.defaultLength === true
        ? `its elements are ${name} without a length, which holds ${max} characters ${defaultLengthPlace()}`
        : `its elements are declared ${name}(${lengthText(max)})`;
    return (
      `${declared}, but the debug dispatch addresses strings as ` +
      `${name}(${DISPATCH_STRING_CAPACITY}). ${stringRemedy(name, true)}`
    );
  };

  /**
   * The names of the members an instance of `fbSym` holds itself (not its
   * base's), VAR_TEMP included: codegen declares those as class members too.
   */
  const ownMemberNames = (fbSym: FunctionBlockSymbol): string[] =>
    fbSym.libraryName !== undefined
      ? [
          ...fbSym.inputs,
          ...fbSym.outputs,
          ...fbSym.inouts,
          ...fbSym.locals,
          ...(fbSym.temps ?? []),
          ...(fbSym.methodVariables ?? []),
        ].map((v) => v.name.toUpperCase())
      : [
          ...fbSym.declaration.varBlocks
            .filter((b) => b.blockType !== "VAR_EXTERNAL")
            .flatMap((b) => b.declarations.flatMap((d) => d.names))
            .map((n) => n.toUpperCase()),
          ...methodVariablesOf(fbSym.declaration).map((v) => v.key),
        ];

  /**
   * The members of an instance of function block `fbSym` (written `shownName`):
   * those of the block it EXTENDS first, as C++ inherits them, then its own.
   * A member a derived block declares again (`hiddenBy`) is listed under its
   * qualified name (`INST.FB_A::Y`, C++ `inst.FB_A::Y`), so each has one entry;
   * one only a derived METHOD hides keeps its plain path, C++ qualified.
   * `seen` holds the blocks walked already, so a cyclic chain ends.
   */
  const openStatics = new Set<string>();

  /** Whether an instance of the type, declared without RETAIN, holds a member some block declares RETAIN. */
  const retainingTypes = new Map<string, boolean>();
  const holdsRetained = (type: TypeReference): boolean => {
    if (
      (type.referenceKind ?? "none") !== "none" ||
      (type.elementReferenceChain?.length ?? 0) > 0
    ) {
      return false;
    }
    const name = (type.elementTypeName ?? type.name).toUpperCase();
    const known = retainingTypes.get(name);
    if (known !== undefined) return known;
    if (IEC_NAME_TO_TAG[name] !== undefined || interfaceNames.has(name)) {
      return false;
    }
    // A type that holds itself ends here
    retainingTypes.set(name, false);
    const found = retainedWithin(name);
    retainingTypes.set(name, found);
    return found;
  };
  const retainedWithin = (name: string): boolean => {
    const def = symbolTables.lookupType(name)?.declaration?.definition;
    if (def?.kind === "TypeReference") return holdsRetained(def);
    if (def?.kind === "ArrayDefinition") return holdsRetained(def.elementType);
    if (def?.kind === "StructDefinition") {
      return def.fields.some((f) => holdsRetained(f.type));
    }
    const fb = symbolTables.lookupFunctionBlock(name);
    if (fb === undefined) return false;
    const base = symbolTables.lookupFunctionBlockBase(fb);
    if (
      base !== undefined &&
      base !== fb &&
      (retainingTypes.get(base.name.toUpperCase()) ??
        retainedWithin(base.name.toUpperCase()))
    ) {
      return true;
    }
    return fb.libraryName !== undefined
      ? [
          ...fb.inputs,
          ...fb.outputs,
          ...fb.locals,
          ...(fb.methodVariables ?? []),
        ].some((v) => v.isRetain || holdsRetained(v.declaration.type))
      : fb.declaration.varBlocks.some(
          (b) =>
            ["VAR", "VAR_INPUT", "VAR_OUTPUT"].includes(b.blockType) &&
            (b.isRetain || b.declarations.some((d) => holdsRetained(d.type))),
        ) ||
          methodVariablesOf(fb.declaration).some(
            ({ block, decl }) => block.isRetain || holdsRetained(decl.type),
          );
  };

  /** The qualifiers of the section a library block's member is declared in. */
  const libraryBlockOf = (
    v: VariableSymbol,
  ): Parameters<typeof applyBlockFlags>[1] => ({
    isConstant: v.isReadOnly === true,
    isRetain: v.isRetain,
    isNonRetain: v.isNonRetain === true,
    isStatic: v.isStatic,
  });

  const visitFunctionBlock = (
    path: string,
    cppExpr: string,
    fbSym: FunctionBlockSymbol,
    shownName: string,
    flags: number,
    seen: Set<string>,
    hiddenBy: ReadonlySet<string> = new Set(),
    hiddenByMethods: ReadonlySet<string> = new Set(),
  ): void => {
    const name = fbSym.name.toUpperCase();
    const cppName = (fbSym.cppName ?? fbSym.name).toUpperCase();
    const seenKey = `${fbSym.libraryName?.toUpperCase() ?? ""}:${name}`;
    if (seen.has(seenKey)) return;
    seen.add(seenKey);
    // A derived METHOD hides a member of its name unless this block renamed it
    const ownFunctions = fbInterfaceMethods.get(name);
    /** A member's path step and C++ member, qualified when a derived block hides it. */
    const step = (member: string, cppMember: string): [string, string] => {
      const qualified = `${cppName}::${cppMember}`;
      if (hiddenBy.has(member)) return [`${name}::${member}`, qualified];
      return hiddenByMethods.has(member) &&
        ownFunctions?.has(member) !== true &&
        cppMember.toUpperCase() === member
        ? [member, qualified]
        : [member, cppMember];
    };
    const base = fbSym.declaration.extends;
    if (base !== undefined) {
      const baseSym = symbolTables.lookupFunctionBlockBase(fbSym);
      if (baseSym !== undefined) {
        visitFunctionBlock(
          path,
          cppExpr,
          baseSym,
          baseSym.name,
          flags,
          seen,
          new Set([...hiddenBy, ...ownMemberNames(fbSym)]),
          new Set([
            ...hiddenByMethods,
            // The class's own name hides a member too
            fbSym.name.toUpperCase(),
            ...(fbSym.libraryName === undefined
              ? fbSym.declaration.methods.map((m) => m.name.toUpperCase())
              : []),
          ]),
        );
      } else {
        skip({
          path,
          reason: `the members ${shownName} inherits from ${base} are unknown to the debugger`,
        });
      }
    }
    const interfaceVars = [...fbSym.inputs, ...fbSym.outputs, ...fbSym.inouts];
    // `name` is the FB type declaring these members, so it is the owner for
    // both mangling collisions.
    if (fbSym.libraryName !== undefined || interfaceVars.length > 0) {
      inLibraryType(name, () => {
        // A VAR_IN_OUT refers to the caller's variable (bound per call), so
        // it has no address of its own to list.
        for (const v of [...fbSym.inputs, ...fbSym.outputs]) {
          const [seg, cpp] = step(
            v.name.toUpperCase(),
            libraryMemberCppName(v, name),
          );
          inDecl(`${name}.${v.name.toUpperCase()}`, undefined, "", () =>
            visitTypeRef(
              `${path}.${seg}`,
              `${cppExpr}.${cpp}`,
              v.declaration.type,
              applyBlockFlags(flags, libraryBlockOf(v)),
            ),
          );
        }

        // The block's own VAR members, from the manifest's `locals`.
        //
        // Only when the instance is RETAINed. The debugger keeps its
        // black-box view of a library block everywhere else — the
        // long-standing contract, and what stops a project instantiating a few
        // hundred OSCAT blocks from paying for internals nobody addresses.
        // Retain overrides it because a block restored from half its state
        // comes back in a configuration it could never have run into: a TON
        // with Q and ET but no STATE restarts its wait on the next scan.
        // Two reasons to descend into a library block's own VAR members:
        // the instance is RETAINed, or the library itself declared one of them,
        // or a member of a block one of them holds, `VAR RETAIN` — which
        // retains it in every instance, as it does for a user-defined block.
        const instanceRetained = (flags & LEAF_FLAG_RETAIN) !== 0;
        const localsToWalk = [
          ...fbSym.locals,
          ...(fbSym.methodVariables ?? []),
        ].filter((v) =>
          instanceRetained
            ? v.isStatic !== true
            : v.isRetain ||
              (v.isStatic !== true && holdsRetained(v.declaration.type)),
        );
        if (localsToWalk.length > 0 || instanceRetained) {
          if (
            instanceRetained &&
            fbSym.locals.length === 0 &&
            fbSym.localsRecorded !== true
          ) {
            // An archive whose manifest does not export locals. Retain still
            // covers the visible surface — refusing the build would strand
            // anyone using a third-party .stlib they cannot rebuild — but it
            // is a partial retain, so it is said out loud rather than left to
            // be discovered after a power cycle.
            incomplete.push(
              located({
                path,
                reason:
                  `RETAIN on ${shownName}: the archive of library ` +
                  `${fbSym.libraryName ?? "?"} lists no internal variables of the block ` +
                  `(an archive built before they were recorded), so only its inputs ` +
                  `and outputs are retained. Rebuild that library to retain the rest.`,
              }),
            );
          }
          const outerRetainOnly = retainOnly;
          for (const v of localsToWalk) {
            const [seg, cpp] = step(
              v.name.toUpperCase(),
              libraryMemberCppName(v, name),
            );
            retainOnly = outerRetainOnly || (!instanceRetained && !v.isRetain);
            inDecl(`${name}.${v.name.toUpperCase()}`, undefined, "", () =>
              visitTypeRef(
                `${path}.${seg}`,
                `${cppExpr}.${cpp}`,
                v.declaration.type,
                applyBlockFlags(flags, libraryBlockOf(v)),
              ),
            );
          }
          retainOnly = outerRetainOnly;
        }
      });
    } else {
      for (const block of fbSym.declaration.varBlocks) {
        if (
          block.blockType === "VAR" ||
          block.blockType === "VAR_INPUT" ||
          block.blockType === "VAR_OUTPUT"
        ) {
          // A `VAR CONSTANT` inside a function block is read-only for every
          // instance of it, and a `VAR RETAIN` member is retained in every
          // instance, so the block's own qualifiers are folded in here rather
          // than only at the program level.
          // A VAR_STAT belongs to no instance: a RETAIN one does not keep it
          const memberFlags = applyBlockFlags(
            block.isStatic === true ? flags & ~LEAF_FLAG_RETAIN : flags,
            block,
          );
          for (const fieldDecl of block.declarations) {
            for (const fieldName of fieldDecl.names) {
              // Its own type's instance may hold it again: listed once
              const shared = `${name}.${fieldName.toUpperCase()}`;
              if (block.isStatic === true) {
                if (openStatics.has(shared)) continue;
                openStatics.add(shared);
              }
              const [seg, cpp] = step(
                fieldName.toUpperCase(),
                memberCppName(fieldName, fieldDecl.type, name),
              );
              inDecl(
                `${name}.${fieldName.toUpperCase()}`,
                fieldDecl,
                fieldName.toUpperCase(),
                () =>
                  visitTypeRef(
                    `${path}.${seg}`,
                    `${cppExpr}.${cpp}`,
                    fieldDecl.type,
                    memberFlags,
                  ),
              );
              openStatics.delete(shared);
            }
          }
        }
      }
      visitMethodVariables(path, cppExpr, fbSym.declaration, name, flags, step);
    }
  };

  /**
   * The retained VAR_INST variables of `owner`'s methods, `INST.METHOD.VAR`:
   * state of the instance, not listed for the debugger otherwise.
   */
  const visitMethodVariables = (
    path: string,
    cppExpr: string,
    owner: Parameters<typeof methodVariablesOf>[0],
    ownerName: string,
    flags: number,
    step: (member: string, cppMember: string) => [string, string],
  ): void => {
    for (const { key, cppName, decl, block } of methodVariablesOf(owner)) {
      const memberFlags = applyBlockFlags(flags, block);
      const retained = (memberFlags & LEAF_FLAG_RETAIN) !== 0;
      if (!retained && !holdsRetained(decl.type)) continue;
      const [seg, cpp] = step(key, cppName);
      const outerRetainOnly = retainOnly;
      retainOnly = outerRetainOnly || !retained;
      inDecl(`${ownerName}.${key}`, decl, key, () =>
        visitTypeRef(
          `${path}.${seg}`,
          `${cppExpr}.${cpp}`,
          decl.type,
          memberFlags,
        ),
      );
      retainOnly = outerRetainOnly;
    }
  };

  // visitTypeRef walks a TypeReference: elementary type → leaf, inline array
  // → per-element recursion, named user type (struct / FB / elementary alias)
  // → recurse into definition.
  const visitTypeRef = (
    path: string,
    cppExpr: string,
    typeRef: TypeReference,
    flags: number,
  ): void => {
    const outerFlags = leafFlags;
    const outerValues = leafValues;
    leafFlags = flags;
    // An alias of a restricted type is walked as its base next
    if ((flags & LEAF_FLAG_RETAIN) !== 0 && !typeRef.arrayDimensions) {
      leafValues = restrictedValues(typeRef.name) ?? outerValues;
    }
    try {
      visitTypeRefOf(path, cppExpr, typeRef, flags);
    } finally {
      leafFlags = outerFlags;
      leafValues = outerValues;
    }
  };

  const visitTypeRefOf = (
    path: string,
    cppExpr: string,
    typeRef: TypeReference,
    flags: number,
  ): void => {
    // Pointers are left out: the table has no per-leaf width and pointer size varies per target.
    // Checked before the array branch, since a POINTER TO ARRAY has dimensions too.
    if (
      typeRef.referenceKind !== undefined &&
      typeRef.referenceKind !== "none"
    ) {
      skip({
        path,
        reason:
          `${REFERENCE_KIND_TEXT[typeRef.referenceKind] ?? "reference"} holds an ` +
          `address, which the debugger cannot show or write.${notKept()}`,
      });
      return;
    }

    // Inline array: `ARRAY[0..4] OF INT` → has arrayDimensions + elementTypeName
    if (typeRef.arrayDimensions && typeRef.elementTypeName) {
      const elementKind =
        typeRef.elementReferenceChain?.[0] ??
        aliasReferenceKind(typeRef.elementTypeName);
      if (elementKind !== undefined) {
        skip({
          path,
          reason: arrayOfReferencesReason(elementKind) + notKept(),
        });
        return;
      }
      const elementLength = {
        ...(typeRef.elementMaxLength !== undefined
          ? { maxLength: typeRef.elementMaxLength }
          : {}),
        ...(typeRef.elementDefaultLength === true
          ? { defaultLength: true as const }
          : {}),
      };
      const stringReason = stringArrayReason(
        typeRef.elementTypeName,
        elementLength,
      );
      if (stringReason !== undefined) {
        skip({ path, reason: stringReason });
        return;
      }
      walkArrayElements(
        path,
        cppExpr,
        typeRef.arrayDimensions,
        typeRef.elementTypeName,
        flags,
        elementLength,
      );
      return;
    }

    const name = typeRef.name.toUpperCase();

    // Named elementary type (or alias thereof).
    if (IEC_NAME_TO_TAG[name] !== undefined) {
      // A STRING(n) / WSTRING(n) of another capacity than the dispatch's:
      // its characters sit at the leaf's address whatever n is (the variable
      // is its n + 1 NUL-terminated units), so reads work as for 254, and the
      // write and force paths cut to the capacity the entry's
      // LEAF_FLAG_SIZED_STRING points them at (debug_string_capacity). A
      // length the walk cannot resolve (an unknown constant) is skipped.
      if (
        (name === "STRING" || name === "WSTRING") &&
        typeRef.maxLength !== undefined &&
        otherThanDispatch(typeRef.maxLength)
      ) {
        const capacity = lengthValue(typeRef.maxLength);
        if (capacity !== undefined && capacity >= 1 && capacity <= 0xffff) {
          addLeaf(
            path,
            cppExpr,
            name,
            flags | LEAF_FLAG_SIZED_STRING,
            capacity,
          );
          return;
        }
        const declared =
          typeRef.defaultLength === true
            ? `${name} without a length holds ${typeRef.maxLength} characters ${defaultLengthPlace()}`
            : `declared ${name}(${lengthText(typeRef.maxLength)})`;
        skip({
          path,
          reason:
            `${declared}, a length the debug table cannot resolve. ` +
            stringRemedy(name, false),
        });
        return;
      }
      addLeaf(path, cppExpr, name, flags);
      return;
    }

    // An interface variable references the implementing instance, so it is
    // left out like a POINTER TO / REFERENCE TO. Checked before lookupType:
    // interfaces are registered as types without a declaration.
    if (interfaceNames.has(name)) {
      skip({
        path,
        reason:
          `${REFERENCE_KIND_TEXT.interface} (${typeRef.name}) holds an ` +
          `address, which the debugger cannot show or write.${notKept()}`,
      });
      return;
    }

    // Named type — covers user-defined TYPE..END_TYPE and library-registered
    // types (struct/enum/alias). The symbol table is the unified source.
    const ts = symbolTables.lookupType(name);
    // A type symbol registered without a declaration has no layout to walk.
    if (ts && (ts.declaration as TypeDeclaration | undefined) === undefined) {
      skip({
        path,
        reason: `type ${typeRef.name} has no definition the debugger can walk`,
      });
      return;
    }
    if (ts) {
      const def = ts.declaration.definition;
      if (def.kind === "StructDefinition") {
        // A UNION's members are proxies over one plain storage, not IECVar
        // leaves the dispatch could cast, so the UNION is left out whole.
        if (def.isUnion === true) {
          skip({
            path,
            reason:
              `UNION ${typeRef.name}: its members share one storage, which ` +
              `the debugger cannot address (not supported yet); they cannot be forced.`,
          });
          if (flags & LEAF_FLAG_RETAIN) {
            addUnionBytes(path, cppExpr, typeRef, flags);
          }
          return;
        }
        if (symbolTables.globalScope.definedByLibrary(name)) {
          inLibraryType(name, () =>
            visitStructFields(path, cppExpr, def, flags, name),
          );
        } else {
          visitStructFields(path, cppExpr, def, flags, name);
        }
        return;
      }
      if (def.kind === "ArrayDefinition") {
        const ownKind = def.elementType.referenceKind;
        const elementKind =
          ownKind !== undefined && ownKind !== "none"
            ? ownKind
            : aliasReferenceKind(def.elementType.name);
        if (elementKind !== undefined) {
          skip({
            path,
            reason: arrayOfReferencesReason(elementKind) + notKept(),
          });
          return;
        }
        // TYPE MyArr: ARRAY[0..9] OF INT; END_TYPE
        const dims = def.dimensions
          .filter((d) => !d.isVariableLength)
          .map((d) => ({
            start: evalIntConst(d.start),
            end: evalIntConst(d.end),
          }));
        if (dims.some((d) => d.start === undefined || d.end === undefined)) {
          skip({ path, reason: `array bounds not constant` });
          return;
        }
        const elementLength = {
          ...(def.elementType.maxLength !== undefined
            ? { maxLength: def.elementType.maxLength }
            : {}),
          ...(def.elementType.defaultLength === true
            ? { defaultLength: true as const }
            : {}),
        };
        const stringReason = stringArrayReason(
          def.elementType.name,
          elementLength,
        );
        if (stringReason !== undefined) {
          skip({ path, reason: stringReason });
          return;
        }
        walkArrayElements(
          path,
          cppExpr,
          dims as Array<{ start: number; end: number }>,
          def.elementType.name,
          flags,
          elementLength,
        );
        return;
      }
      if (def.kind === "EnumDefinition") {
        // Enums are stored as their base type; treat as a scalar whose tag
        // matches the base. Without one, the base codegen picks (INT or DINT).
        const baseName =
          def.baseType?.name?.toUpperCase() ??
          implicitEnumBaseName(def.members);
        if (IEC_NAME_TO_TAG[baseName] !== undefined) {
          addLeaf(path, cppExpr, baseName, flags);
          return;
        }
        skip({ path, reason: `enum base type ${baseName} unknown` });
        return;
      }
      if (def.kind === "SubrangeDefinition") {
        const baseName = def.baseType.name.toUpperCase();
        if (IEC_NAME_TO_TAG[baseName] !== undefined) {
          addLeaf(path, cppExpr, baseName, flags);
          return;
        }
        skip({ path, reason: `subrange base ${baseName} unknown` });
        return;
      }
      // TypeReference alias. The library loader registers library types
      // with `definition: TypeReference{ name: baseType ?? typeName }` —
      // an alias points at its base, but a struct with no baseType points
      // at itself (the manifest doesn't expose struct fields, so the
      // symbol carries only the type name). Treat self-referential
      // aliases as opaque library types: the debugger doesn't recurse
      // into them, just like it doesn't recurse into library FB locals.
      if (def.kind === "TypeReference") {
        if (def.name.toUpperCase() === name) {
          skip({
            path,
            reason:
              `library type ${typeRef.name} is opaque to the debugger: its ` +
              `archive records no layout for it (an enumeration's values, an array's shape).`,
          });
          return;
        }
        visitTypeRef(path, cppExpr, def, flags);
        return;
      }
      skip({
        path,
        reason: `unsupported TYPE kind: ${(def as { kind: string }).kind}`,
      });
      return;
    }

    // Function block instance. The symbol table holds both user-defined
    // FBs (populated by the semantic analyzer from `ast.functionBlocks`)
    // and library FBs (populated by `registerLibrarySymbols` from the
    // .stlib manifest). The two paths intentionally surface different
    // amounts of state:
    //
    //   • Library FBs — only the public inputs and outputs (an in-out
    //     refers to the caller's variable and has no address of its own).
    //     Locals are implementation details that stay inside the
    //     compiled archive; the debugger treats library FBs as black
    //     boxes. The library loader leaves `locals` empty for this
    //     reason, so iterating the flat arrays gives just the
    //     interface.
    //
    //   • User-defined FBs — every persistent member, including VAR
    //     locals. The analyzer leaves the symbol's flat arrays empty
    //     and keeps the declarations in `declaration.varBlocks`, so we
    //     fall through to the AST walk and surface VAR alongside the
    //     interface blocks. VAR_TEMP / VAR_EXTERNAL / VAR_IN_OUT are excluded —
    //     those are not persistent state.
    const fbSym = symbolTables.lookupFunctionBlock(name);
    if (fbSym) {
      visitFunctionBlock(path, cppExpr, fbSym, typeRef.name, flags, new Set());
      return;
    }

    // A PROGRAM's instance held as a member, an element or a STRUCT field
    const program = programByName.get(name);
    if (program !== undefined) {
      visitProgram(path, cppExpr, program, flags);
      return;
    }

    // A hoisted inline array of a library STRUCT field, whose archive records no shape
    if (libraryOwner !== undefined && name.startsWith("__INLINE_ARRAY_")) {
      skip({
        path,
        reason:
          `an array field of the library type ${libraryOwner}: its archive ` +
          `records no array shape, so its elements cannot be listed.`,
      });
      return;
    }
    skip({ path, reason: `unresolved type name: ${typeRef.name}` });
  };

  const visitStructFields = (
    path: string,
    cppExpr: string,
    def: StructDefinition,
    flags: number,
    structName: string,
  ): void => {
    // `flags` passes straight through: IEC puts CONSTANT on a var *block*, and
    // a STRUCT declares fields without blocks, so a struct field can never
    // introduce or clear the bit — it only inherits whatever the declaration
    // that named the struct carried.
    for (const fieldDecl of def.fields) {
      for (const fieldName of fieldDecl.names) {
        const place = fieldDecl.type.bit
          ? bitPlaceOf(def.fields, fieldName.toUpperCase())
          : undefined;
        if (place !== undefined) {
          addBitLeaf(
            `${path}.${fieldName.toUpperCase()}`,
            `${cppExpr}.${bitRunMemberName(place.run)}`,
            place.bit,
            flags,
          );
          continue;
        }
        inDecl(
          `${structName}.${fieldName.toUpperCase()}`,
          ownStructs.has(structName.toUpperCase()) ? fieldDecl : undefined,
          fieldName.toUpperCase(),
          () =>
            visitTypeRef(
              `${path}.${fieldName.toUpperCase()}`,
              // No owner: a STRUCT implements no interfaces, so only the
              // field-name-matches-its-type collision can apply.
              `${cppExpr}.${
                fieldDecl.libraryCppName ??
                (ownStructs.has(structName.toUpperCase())
                  ? memberCppName(
                      fieldName,
                      fieldDecl.type,
                      undefined,
                      structName,
                    )
                  : libraryCppName(fieldName, fieldDecl.type))
              }`,
              fieldDecl.type,
              flags,
            ),
        );
      }
    }
  };

  /**
   * Enumerate every element of an array, emitting one debug entry per element.
   *
   * All indices of an element are turned into C++ together, because the accessor
   * depends on the array's rank: `Array2D`/`Array3D` take every index in one
   * `operator()` call, and have no operator for `arr[i][j]`.
   * {@link formatArrayElementAccess} owns that rank rule. The IEC display path
   * stays `[i][j]`, which is what the debug UI shows.
   */
  const walkArrayElements = (
    path: string,
    cppExpr: string,
    dims: ReadonlyArray<{ start: number; end: number }>,
    elementTypeName: string,
    flags: number,
    elementLength?: { maxLength?: number | string; defaultLength?: true },
  ): void => {
    const count = dims.reduce(
      (n, { start, end }) => n * Math.max(end - start + 1, 0),
      1,
    );
    const indices = dims.map((d) => d.start);
    const before = {
      arrays: arrays.length,
      entries: tail().length,
      leaves: leaves.length,
      retained: retainVars.length,
      skipped: skipped.length,
      incomplete: incomplete.length,
      unwalked,
    };
    for (let n = 0; n < count; n++) {
      // Innermost element: visited as a TypeReference with the element type's
      // name (and a STRING element's length). Manufactured for recursion.
      visitTypeRef(
        `${path}${indices.map((i) => `[${i}]`).join("")}`,
        formatArrayElementAccess(cppExpr, [...indices]),
        {
          kind: "TypeReference",
          name: elementTypeName,
          isReference: false,
          referenceKind: "none",
          ...(elementLength?.maxLength !== undefined
            ? { maxLength: elementLength.maxLength }
            : {}),
          ...(elementLength?.defaultLength === true
            ? { defaultLength: true as const }
            : {}),
        } as TypeReference,
        flags,
      );
      const listed = leaves.length - before.leaves + unwalked - before.unwalked;
      // Every element lists what the first does
      if (n === 0 && listed > 0) {
        const values = listed * count;
        const retained = retainVars.length > before.retained;
        const room = entriesLeft() + listed;
        if (values > (retained ? room : Math.min(room, MAX_LISTED_VALUES))) {
          arrays.length = before.arrays;
          tail().length = before.entries;
          leaves.length = before.leaves;
          retainVars.length = before.retained;
          skipped.length = before.skipped;
          incomplete.length = before.incomplete;
          unwalked = before.unwalked;
          const kept = leafFlags;
          leafFlags = retained ? flags | LEAF_FLAG_RETAIN : flags;
          skip({
            path,
            reason:
              retained || values <= MAX_LISTED_VALUES
                ? `its ${values} values do not fit the debug table, which holds ${MAX_ARRAYS * maxEntries}.${notKept()}`
                : `its ${values} values are more than the ${MAX_LISTED_VALUES} an ARRAY lists for the debugger.`,
          });
          leafFlags = kept;
          return;
        }
      }
      // Nothing listed: two elements left out are reported as `[*]`, for all
      if (n === 1 && listed === 0) return;
      if (n === 1 && opts.leftOutOnly === true) {
        unwalked += (listed / 2) * (count - 2);
        return;
      }
      for (let d = dims.length - 1; d >= 0; d--) {
        if (++indices[d]! <= dims[d]!.end) break;
        indices[d] = dims[d]!.start;
      }
    }
  };

  /**
   * C++ member name for a declaration, by the same rule codegen used to emit it
   * (see `member-mangling.ts`).
   *
   * The table addresses members by name, so it has to agree with the class
   * definition exactly, in *both* directions. Mangling too little named a member
   * that does not exist (`RunningLights : RunningLights` is declared
   * `RUNNINGLIGHTS_`); mangling too much would do the same in reverse, since
   * `Time : TIME` is declared plain `TIME`. Either way `generated_debug.cpp`
   * fails to compile and takes the whole firmware build with it — and nothing
   * catches it earlier, because `strucpp file.st` emits no debug table.
   *
   * `ownerTypeName` is the type declaring the member, needed for the
   * interface-method collision; undefined for a PROGRAM or a STRUCT, neither of
   * which can implement an interface.
   */
  /**
   * C++ member name for a member of a LIBRARY function block.
   *
   * Prefers the manifest's `cppName`, which the library recorded when its own
   * codegen mangled the member. Both mangling rules are decided against the
   * declaring unit — whether the member's type is user-defined THERE, and
   * which interface methods the block implements — and a consumer that
   * re-derives them can name a member the class does not declare, which fails
   * the build of generated_debug.cpp. Falling back to the shared rule covers
   * archives predating the field, where it is right in every case the bundled
   * libraries contain.
   */
  const libraryMemberCppName = (
    v: {
      name: string;
      declaration: VarDeclaration;
      cppName?: string | undefined;
    },
    ownerTypeName: string,
  ): string =>
    v.cppName ??
    (symbolTables.lookupFunctionBlock(ownerTypeName.toUpperCase())
      ?.libraryName !== undefined
      ? libraryCppName(v.name.toUpperCase(), v.declaration.type, ownerTypeName)
      : memberCppName(v.name, v.declaration.type, ownerTypeName));

  /** A library's member or field none recorded renamed: this unit's scopes do not rename it. */
  const libraryCppName = (
    varName: string,
    typeRef: TypeReference | undefined,
    ownerTypeName?: string,
  ): string =>
    mangledMemberName(varName, typeRef?.name, {
      isUserDefinedType,
      memberFunctions:
        ownerTypeName !== undefined
          ? fbInterfaceMethods.get(ownerTypeName.toUpperCase())
          : undefined,
    });

  const memberCppName = (
    varName: string,
    typeRef: TypeReference | undefined,
    ownerTypeName?: string,
    /** The declaring PROGRAM or STRUCT, where `ownerTypeName` is no block. */
    scope?: string,
  ): string =>
    mangledMemberName(varName, typeRef?.name, {
      isUserDefinedType,
      shadowingNames,
      memberFunctions:
        ownerTypeName !== undefined
          ? fbInterfaceMethods.get(ownerTypeName.toUpperCase())
          : undefined,
      collisions: collisionsIn(ast, ownerTypeName ?? scope),
    });

  const visitVarDecl = (
    path: string,
    cppExpr: string,
    decl: VarDeclaration,
    flags: number,
    /** The declaring PROGRAM. */
    scope?: string,
  ): void => {
    for (const varName of decl.names) {
      const upper = varName.toUpperCase();
      const walk = (): void =>
        visitTypeRef(
          `${path}.${upper}`,
          `${cppExpr}.${memberCppName(varName, decl.type, undefined, scope)}`,
          decl.type,
          flags,
        );
      // A program's variable is placed by its caller already
      if (currentDecl !== undefined) walk();
      else inPlace(decl, upper, walk);
    }
  };

  /** The variables of an instance of PROGRAM `prog`. */
  const visitProgram = (
    path: string,
    cppExpr: string,
    prog: ProgramDeclaration,
    flags: number,
  ): void => {
    for (const block of prog.varBlocks) {
      // Exclude VAR_EXTERNAL (points to globals handled separately) and
      // VAR_TEMP / VAR_IN_OUT (not persistent state). Debugger address
      // persistent local/input/output state.
      if (
        block.blockType !== "VAR" &&
        block.blockType !== "VAR_INPUT" &&
        block.blockType !== "VAR_OUTPUT"
      ) {
        continue;
      }
      const declFlags = applyBlockFlags(flags, block);
      for (const decl of block.declarations) {
        for (const varName of decl.names) {
          inDecl(
            `${prog.name.toUpperCase()}.${varName.toUpperCase()}`,
            decl,
            varName.toUpperCase(),
            () =>
              visitVarDecl(
                path,
                cppExpr,
                { ...decl, names: [varName] },
                declFlags,
                prog.name,
              ),
          );
        }
      }
    }
  };

  // Configurations carry both VAR_GLOBAL declarations and the
  // resource → task → program-instance tree. Globals go first so they own
  // a dedicated bucket at the head of the table — that way edits to a
  // program don't shift global addresses around.
  //
  // Path convention is bare uppercase name (no instance prefix): the
  // editor's `buildGlobalDebugPath()` returns `name.toUpperCase()` and
  // OPC-UA `GVL:foo` references resolve against the same key.
  // C++ expression is `${name}.value`: each global is emitted as a file-scope
  // `inline GlobalVar<V>` singleton (value + per-global mutex), so `.value`
  // reaches the underlying IEC storage the debugger reads/writes directly —
  // no configuration-instance prefix (see codegen.ts emitFileScopeGlobals,
  // iec_global.hpp).
  // Qualified: the constants of debug_table.hpp would hide a global of their name
  const globalNamespace = `::${getProjectNamespace(projectModel)}::`;
  const seenGlobals = new Set<string>();
  for (const config of ast.configurations) {
    for (const block of config.varBlocks) {
      if (block.blockType !== "VAR_GLOBAL") continue;
      for (const decl of block.declarations) {
        for (const varName of decl.names) {
          // File-scope singletons are deduped by name; mirror that here so the
          // debug table doesn't emit duplicate entries for a shared global.
          const key = varName.toUpperCase();
          if (seenGlobals.has(key)) continue;
          seenGlobals.add(key);
          inPlace(decl, key, () =>
            visitTypeRef(
              key,
              `${globalNamespace}${globalCppName(varName)}.value`,
              decl.type,
              applyBlockFlags(0, block),
            ),
          );
        }
      }
    }
  }

  // File-level VAR_GLOBALs (GVL files): plain file-scope objects under their
  // C++ global name, with no GlobalVar wrapper (codegen.ts emitGvlGlobals).
  // The primary file's first, then by file name: the retain layout (and its
  // hash) does not depend on the order the additional sources are given in.
  const primary = opts.primaryFile;
  const rank = (b: (typeof ast.globalVarBlocks)[number]): string =>
    primary === undefined || (b.sourceSpan.file || primary) === primary
      ? ""
      : `\u0001${b.sourceSpan.file}`;
  const gvlBlocks = ast.globalVarBlocks
    .map((block, i) => ({ block, i, key: rank(block) }))
    .sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : x.i - y.i))
    .map((x) => x.block);
  for (const block of gvlBlocks) {
    // A global two lists declare is renamed LIST__NAME; its path is LIST.NAME
    const list = block.globalListName?.toUpperCase();
    for (const decl of block.declarations) {
      for (const varName of decl.names) {
        const key = varName.toUpperCase();
        if (seenGlobals.has(key)) continue;
        seenGlobals.add(key);
        const declared = decl.listRenames?.[key];
        const path =
          list !== undefined && declared !== undefined
            ? `${list}.${declared.toUpperCase()}`
            : key;
        // Listed for the debugger; a leaf it cannot list is only warned about
        // when retained, where leaving it out loses data at a power cycle.
        silentSkips = true;
        try {
          inDecl(path, decl, key, () =>
            visitTypeRef(
              path,
              `${globalNamespace}${globalCppName(varName)}`,
              decl.type,
              applyBlockFlags(0, block),
            ),
          );
        } finally {
          silentSkips = false;
        }
      }
    }
  }

  for (const { library, name, cppName, type } of opts.libraryGlobals ?? []) {
    const key = name.toUpperCase();
    // A global of the unit or of an earlier library has the bare path
    const path = seenGlobals.has(key) ? `${library.toUpperCase()}.${key}` : key;
    seenGlobals.add(key);
    inDecl(path, undefined, key, () =>
      visitTypeRef(path, cppName, type, LEAF_FLAG_RETAIN),
    );
  }

  // Arrays filled so far hold globals only: the first program instance starts
  // a new array unless the current one is still empty.
  const globalArrayCount =
    tail().length > 0 ? arrays.length : arrays.length - 1;

  // Walk resources → tasks → instances of the configuration `configGlobal` is.
  for (const config of projectModel.configurations.slice(0, 1)) {
    for (const resource of config.resources) {
      for (const task of resource.tasks) {
        for (const instance of task.programInstances) {
          // Program-instance boundary flush (unless current bucket is empty).
          if (tail().length > 0) startArray();

          const prog = programByName.get(instance.programType.toUpperCase());
          if (!prog) continue;

          const instName = instancePathName(instance).toUpperCase();
          const basePath = instName;
          // A reached program's instance is the shared header object; its
          // address stays a compile-time constant (the configuration holds a reference).
          const baseCpp = reached.has(prog.name.toUpperCase())
            ? `::${getProjectNamespace(projectModel)}::__program_${prog.name}`
            : `${configGlobal}.${instanceMemberName(instance)}`;

          visitProgram(basePath, baseCpp, prog, 0);
        }
      }
    }
  }

  // Drop trailing empty bucket if present.
  if (arrays.length > 0 && tail().length === 0) {
    arrays.pop();
  }
  // If everything is empty, keep one empty array for a valid table.
  if (arrays.length === 0) arrays.push([]);

  const configName = projectModel.configurations[0]?.name ?? "CONFIG0";
  const retainLayoutHash = retainLayoutHashOf(retainVars);
  const debugTableCpp = renderCpp(
    arrays,
    arrays.map((_, i) => i < globalArrayCount),
    configGlobal,
    configName,
    retainVars,
    retainLayoutHash,
  );
  const debugMap: DebugMapV2 = {
    version: 2,
    md5,
    typeTags: {
      ...TAG,
      ...(leaves.some((l) => l.type === "BIT") ? { BIT: TAG_BIT } : {}),
    },
    arrays: arrays.map((a, i) => ({ index: i, count: a.length })),
    leaves,
    // Omitted entirely when nothing is retained, so a project that uses no
    // RETAIN carries no retain fields at all and the runtime's `count == 0`
    // fast path is the only thing it ever sees.
    ...(retainVars.length > 0
      ? {
          retainVars: retainVars.map(({ arrayIdx, elemIdx, path, size }) => ({
            arrayIdx,
            elemIdx,
            path,
            size,
          })),
          retainLayoutHash,
          // RETAIN_HEADER_SIZE == strucpp::retain::HEADER_SIZE (iec_retain.hpp). Emitted so a
          // build can be refused when the target cannot hold the blob.
          retainBlobSize:
            RETAIN_HEADER_SIZE +
            retainVars.reduce((total, v) => total + v.size, 0),
        }
      : {}),
  };

  return {
    debugTableCpp,
    debugMap,
    skipped: groupSkipsByDeclaration(collapseElementSkips(skipped)),
    incomplete: groupSkipsByDeclaration(collapseElementSkips(incomplete)),
  };
}

/**
 * One entry for the same member of every element of an array left out for
 * the same reason, its indices written `[*]` (`I.ARR[*].S`); any other entry
 * as it is, in the order first seen.
 */
export function collapseElementSkips<
  T extends { path: string; reason: string },
>(skipped: ReadonlyArray<T>): T[] {
  const groups = new Map<string, T[]>();
  for (const item of skipped) {
    const key = `${item.path.replace(/\[[^\]]*\]/g, "[*]")}\u0000${item.reason}`;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()].map((group) =>
    group.length === 1
      ? group[0]!
      : {
          ...group[0]!,
          path: group[0]!.path.replace(/\[[^\]]*\]/g, "[*]"),
        },
  );
}

/**
 * One entry per declaration left out for the same reason in several places
 * (each instance of a FB, each program instance): the declaration as its path,
 * with the first instance paths named; any other entry as it is.
 */
export function groupSkipsByDeclaration(
  skipped: readonly DeclaredLeftOut[],
): LeftOut[] {
  const groups = new Map<string, DeclaredLeftOut[]>();
  const order: DeclaredLeftOut[][] = [];
  for (const item of skipped) {
    const key =
      item.decl !== undefined
        ? `${item.decl}\u0000${item.reason}`
        : `\u0001${order.length}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = [];
      groups.set(key, group);
      order.push(group);
    }
    group.push(item);
  }
  const shown = 2;
  return order.map((group) => {
    const first = group[0]!;
    const place = first.span !== undefined ? { span: first.span } : {};
    if (group.length === 1) {
      return { path: first.path, reason: first.reason, ...place };
    }
    const named = group
      .slice(0, shown)
      .map((g) => g.path)
      .join(", ");
    const more = group.length - shown;
    return {
      path: `${first.decl!} (in ${group.length} places: ${named}${more > 0 ? ` and ${more} more` : ""})`,
      reason: first.reason,
      ...place,
    };
  });
}

// ---------------------------------------------------------------------------
// C++ rendering
// ---------------------------------------------------------------------------

function renderCpp(
  arrays: Entry[][],
  globalArrays: boolean[],
  configGlobal: string,
  configName: string,
  retainVars: readonly RetainedLeaf[],
  retainLayoutHash: string,
): string {
  const lines: string[] = [];
  lines.push("// SPDX-License-Identifier: GPL-3.0-only");
  lines.push("// Generated by STruC++ debug-table-gen - Do not edit by hand.");
  lines.push("//");
  lines.push("// Per-project debugger pointer tables consumed by");
  lines.push("// strucpp::debug::handle_*() in debug_dispatch.hpp.");
  lines.push("");
  lines.push('#include "generated.hpp"');
  // `debug_table.hpp` carries the AVR-clean subset (Entry, TypeTag,
  // STRUCPP_DEBUG_FLASH).  Including `debug_dispatch.hpp` here would
  // pull `<avr/pgmspace.h>` → `<avr/io.h>` into the only TU that
  // names user variables — AVR register macros (`SP`, `SREG`, …)
  // would then mangle identifiers like PID's `SP` setpoint.  See
  // runtime/include/debug_table.hpp.
  lines.push('#include "debug_table.hpp"');
  lines.push("");
  lines.push(
    `// The sketch/runtime must define this global with external linkage:`,
  );
  lines.push(`//   strucpp::Configuration_${configName} ${configGlobal};`);
  lines.push(`// The debug table below reaches into it via compile-time`);
  lines.push(`// address-of expressions — so it must be a real object, not a`);
  lines.push(`// static-local or a pointer.`);
  lines.push(`extern ::strucpp::Configuration_${configName} ${configGlobal};`);
  lines.push("");
  lines.push("namespace strucpp { namespace debug {");
  lines.push("");

  for (let ai = 0; ai < arrays.length; ai++) {
    const bucket = arrays[ai]!;
    lines.push(
      `const Entry debug_arr_${ai}[${bucket.length || 1}] STRUCPP_DEBUG_FLASH = {`,
    );
    if (bucket.length === 0) {
      lines.push(`    { nullptr, 0, 0 },  // placeholder — array is empty`);
    } else {
      for (const e of bucket) {
        lines.push(
          // The `(void*)` cast is load-bearing AND lossy: a CONSTANT member is
          // declared `const`, and a C-style cast strips that silently where
          // `static_cast` would refuse. The flags byte is what carries the
          // qualifier through to the runtime so the write paths can honour it.
          `    { (void*)&${e.cppExpr}, TAG_${e.tagName}, ${flagsLiteral(e.flags)} },  // ${e.path}`,
        );
      }
    }
    lines.push("};");
    lines.push("");
  }

  const arrNames = arrays.map((_, i) => `debug_arr_${i}`);
  lines.push(
    `const Entry* const debug_arrays[${arrays.length}] STRUCPP_DEBUG_FLASH = {`,
  );
  for (const n of arrNames) lines.push(`    ${n},`);
  lines.push("};");
  lines.push("");

  lines.push(
    `const uint16_t debug_array_counts[${arrays.length}] STRUCPP_DEBUG_FLASH = {`,
  );
  for (const b of arrays) lines.push(`    ${b.length},`);
  lines.push("};");
  lines.push("");

  lines.push(`const uint8_t debug_array_count = ${arrays.length};`);
  lines.push("");

  // The lock of the shared global each global leaf lives in (threaded builds):
  // the debugger and the force table write a global under it.
  lines.push("#ifdef STRUCPP_THREADED");
  lines.push("void* debug_leaf_lock(uint8_t arr, uint16_t elem) noexcept {");
  lines.push("    switch (arr) {");
  arrays.forEach((bucket, ai) => {
    if (globalArrays[ai] !== true || bucket.length === 0) return;
    lines.push(`        case ${ai}: {`);
    lines.push(`            static void* const locks[${bucket.length}] = {`);
    for (const e of bucket) {
      // A file-level (GVL) global is a plain object, with no lock of its own
      const value = e.cppExpr.indexOf(".value");
      const lock =
        value < 0 ? "nullptr" : `&${e.cppExpr.substring(0, value)}.mutex()`;
      lines.push(`                ${lock},  // ${e.path}`);
    }
    lines.push("            };");
    lines.push(
      `            return elem < ${bucket.length} ? locks[elem] : nullptr;`,
    );
    lines.push("        }");
  });
  lines.push("        default:");
  lines.push("            return nullptr;");
  lines.push("    }");
  lines.push("}");
  lines.push("#endif");
  lines.push("");

  // The capacity of each STRING(n) / WSTRING(n) leaf of another length than
  // 254 (LEAF_FLAG_SIZED_STRING): a write or force stores at most that many.
  lines.push(
    "uint16_t debug_string_capacity(uint8_t arr, uint16_t elem) noexcept {",
  );
  const sized = arrays
    .map((bucket, ai) => ({
      ai,
      leaves: bucket
        .map((e, ei) => ({ e, ei }))
        .filter(({ e }) => e.capacity !== undefined),
    }))
    .filter(({ leaves }) => leaves.length > 0);
  if (sized.length === 0) {
    lines.push("    (void)arr;");
    lines.push("    (void)elem;");
  } else {
    lines.push("    switch (arr) {");
    for (const { ai, leaves } of sized) {
      lines.push(`        case ${ai}:`);
      lines.push("            switch (elem) {");
      for (const { e, ei } of leaves) {
        lines.push(
          `                case ${ei}: return ${e.capacity};  // ${e.path}`,
        );
      }
      lines.push("                default: break;");
      lines.push("            }");
      lines.push("            break;");
    }
    lines.push("        default:");
    lines.push("            break;");
    lines.push("    }");
  }
  lines.push(`    return ${DISPATCH_STRING_CAPACITY};`);
  lines.push("}");
  lines.push("");

  // Which arrays hold configuration globals and which a program instance's
  // variables: the force table applies a global's force from every task.
  lines.push(
    `const uint8_t debug_array_kind[${arrays.length}] STRUCPP_DEBUG_FLASH = {`,
  );
  for (const isGlobal of globalArrays) {
    lines.push(
      `    ${isGlobal ? "DEBUG_ARRAY_GLOBAL" : "DEBUG_ARRAY_PROGRAM"},`,
    );
  }
  lines.push("};");
  lines.push("");

  // --- Retain table --------------------------------------------------------
  //
  // Retained leaves addressed the same way the debugger addresses everything
  // else: (arr, elem) into the tables above. No offsets, no sizeof — the host
  // reads and writes each leaf through `handle_read` / `handle_write`, so it
  // moves the VALUE and never the IECVar wrapper's forcing state, and a nested
  // function-block member or a configuration global needs no special case.
  //
  // Order is the walk order, and it IS the blob's packing order.
  lines.push("// Retained leaves, in the order the retain blob packs them.");
  lines.push(
    `const RetainVar retain_vars[${retainVars.length || 1}] STRUCPP_DEBUG_FLASH = {`,
  );
  if (retainVars.length === 0) {
    lines.push("    { 0, 0 },  // placeholder — nothing is retained");
  } else {
    for (const v of retainVars) {
      lines.push(`    { ${v.arrayIdx}, ${v.elemIdx} },  // ${v.path}`);
    }
  }
  lines.push("};");
  lines.push("");
  lines.push(`const uint32_t retain_var_count = ${retainVars.length};`);
  lines.push("");
  // Strings are packed from their own storage: the debug transport cuts them.
  lines.push("RetainString debug_retain_string(uint32_t i) noexcept {");
  lines.push("    switch (i) {");
  retainVars.forEach((v, i) => {
    if (v.string === undefined) return;
    const { cppExpr, capacity, unit } = v.string;
    lines.push(
      `        case ${i}: return RetainString{ (void*)&${cppExpr}, ${capacity}, ${unit} };  // ${v.path}`,
    );
  });
  lines.push("        default: break;");
  lines.push("    }");
  lines.push("    return RetainString{ nullptr, 0, 0 };");
  lines.push("}");
  lines.push("");
  lines.push(
    "// Identity of the retain LAYOUT (ordered path|type), not of the",
  );
  lines.push(
    "// program: a body edit keeps retained values, a declaration change",
  );
  lines.push("// invalidates them.");
  lines.push(`const uint32_t retain_layout_hash = 0x${retainLayoutHash};`);
  lines.push("");
  lines.push("} } // namespace strucpp::debug");
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Expression helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Helpers exposed for tests
// ---------------------------------------------------------------------------

export function tagNameForTypeName(name: string): TagName | undefined {
  return IEC_NAME_TO_TAG[name.toUpperCase()];
}

export function sizeForTypeName(name: string): number {
  return IEC_NAME_TO_SIZE[name.toUpperCase()] ?? 0;
}

/** For debugging / testing: reverse lookup tag → name. */
export function tagNameByValue(tag: number): TagName | undefined {
  return TAG_NAME_BY_VALUE[tag];
}
