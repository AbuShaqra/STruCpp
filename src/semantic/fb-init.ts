// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * FB_init (feature fb_init): a METHOD named FB_init on a FUNCTION_BLOCK runs
 * once per instance at start-up, and an instance declaration may pass it
 * init arguments: `fb : FB_A(p := 1);`.
 *
 * Every FB_init of an instance's EXTENDS chain runs, base first. Its inputs
 * are the implicit BOOL flags `bInitRetains` and `bInCopyCode` (always FALSE)
 * plus the VAR_INPUTs it declares, which the init arguments set by name. This
 * module holds the rules: the feature refusal and the warning with the
 * feature off, FB_init's signature, the init arguments, and what code
 * generation cannot do yet (refused by compile only).
 */

import {
  declarationsByName,
  typeNamed,
  declarationNamed,
} from "../frontend/declaration-index.js";
import type {
  Argument,
  ASTNode,
  AssignmentStatement,
  CompilationUnit,
  ElementaryType,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  MethodDeclaration,
  NewExpression,
  StructDefinition,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { createDefaultSourceSpan } from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import type { SourceSpan } from "../types.js";
import { INTEGER_RANGES } from "./integer-ranges.js";
import {
  Scope,
  type FunctionBlockSymbol,
  type SymbolTables,
} from "./symbol-table.js";
import {
  canonicalElementaryName,
  ELEMENTARY_TYPES,
  evalIntConst,
} from "./type-utils.js";
import type { LibraryCodeReads } from "./call-reads.js";
import { libraryMemoryFunction } from "./memory-roles.js";

/** Upper-case name of the start-up method. */
export const FB_INIT = "FB_INIT";

/**
 * The chunk, and C++ function, of library `library` that runs the FB_init
 * work of its own global instances (a library compiled with the feature
 * fb_init); a program's start-up calls it. One name per library name: a
 * character other than a letter or digit becomes `_x<hex>_`.
 */
export function libraryGlobalsFbInitName(library: string): string {
  const escaped = library.replace(
    /[^A-Za-z0-9]/gu,
    (c) => `_x${(c.codePointAt(0) ?? 0).toString(16).toUpperCase()}_`,
  );
  return `__FB_INIT_GLOBALS_${escaped}`;
}

/** The implicit flags, in parameter order; both are always FALSE. */
export const FB_INIT_FLAGS = ["BINITRETAINS", "BINCOPYCODE"] as const;

/** Reports one diagnostic at `span`. */
export type FbInitReporter = (message: string, span: SourceSpan) => void;

/** Var blocks whose FB instances are members of their PROGRAM or FUNCTION_BLOCK. */
export const INSTANCE_BLOCKS: ReadonlySet<string> = new Set([
  "VAR",
  "VAR_INPUT",
  "VAR_OUTPUT",
]);

/** The VAR_INST variables of `method`, stored in the instance of its block or PROGRAM. */
export function varInstDeclarations(
  method: MethodDeclaration,
): VarDeclaration[] {
  return method.varBlocks
    .filter((b) => b.blockType === "VAR_INST")
    .flatMap((b) => b.declarations);
}

/** The FB_init a FUNCTION_BLOCK declares itself; an ABSTRACT one has no body to run. */
export function ownFbInit(
  fb: FunctionBlockDeclaration,
): MethodDeclaration | undefined {
  const method = declarationNamed(fb.methods, FB_INIT);
  return method?.isAbstract === true ? undefined : method;
}

/** Finds a FUNCTION_BLOCK by upper-case name: a unit's {@link fbIndex}, or that with library blocks. */
export type FbLookup = Pick<
  ReadonlyMap<string, FunctionBlockDeclaration>,
  "get"
>;

/** The definition of a TYPE by upper-case name; undefined when none. */
export type TypeDefinitionLookup = (
  upperName: string,
) => TypeDeclaration["definition"] | undefined;

/** The library declarations the FB_init rules follow, by upper-case name. */
export interface LibraryFbInitLookup {
  /** A library FUNCTION_BLOCK as {@link libraryFbInitBlock} gives it. */
  block(upperName: string): FunctionBlockDeclaration | undefined;
  /** A library TYPE's definition (an ARRAY of blocks, a STRUCT holding one). */
  type: TypeDefinitionLookup;
}

/** Library blocks whose C++ class defines `__fb_init_members` (manifest `fbInitMembers`). */
const LIBRARY_MEMBERS = new WeakSet<FunctionBlockDeclaration>();

/** Library blocks whose FB_init work their archive does not record, with what it leaves out. */
const LIBRARY_UNRECORDED = new WeakMap<FunctionBlockDeclaration, string>();

/** Those of {@link LIBRARY_UNRECORDED} whose archive does not list their methods and members at all. */
const LIBRARY_UNLISTED = new WeakSet<FunctionBlockDeclaration>();

/** The types of a library block's own VAR, VAR_INPUT and VAR_OUTPUT members, as its archive lists them. */
const LIBRARY_MEMBER_TYPES = new WeakMap<
  FunctionBlockDeclaration,
  readonly TypeReference[]
>();

/**
 * Library blocks with a METHOD FB_exit or members with one: whether their
 * C++ class has `__fb_exit_all` (manifest `fbExit`), or their archive lists
 * an FB_exit without it.
 */
const LIBRARY_EXITS = new WeakMap<
  FunctionBlockDeclaration,
  "recorded" | "unrecorded"
>();

/** See {@link LIBRARY_EXITS}. */
export function libraryExit(
  fb: FunctionBlockDeclaration,
): "recorded" | "unrecorded" | undefined {
  return LIBRARY_EXITS.get(fb);
}

/** Note what an archive says of a library block's FB_exit work. */
export function setLibraryExit(
  fb: FunctionBlockDeclaration,
  recorded: boolean,
  method: boolean,
): void {
  if (recorded) LIBRARY_EXITS.set(fb, "recorded");
  else if (method) LIBRARY_EXITS.set(fb, "unrecorded");
}

/** The types of a library block's own members, as its archive lists them. */
export function libraryMemberTypes(
  fb: FunctionBlockDeclaration,
): readonly TypeReference[] {
  return LIBRARY_MEMBER_TYPES.get(fb) ?? [];
}

/** A synthetic FB_init method's upper-cased VAR_INPUT names → the spelling its archive declared. */
const LIBRARY_INPUT_SPELLINGS = new WeakMap<
  MethodDeclaration,
  ReadonlyMap<string, string>
>();

/** The METHOD with its VAR_INPUT names upper-cased, as its C++ signature spells them. */
function upperCasedInputs(method: MethodDeclaration): MethodDeclaration {
  const spellings = new Map<string, string>();
  const copy: MethodDeclaration = {
    ...method,
    varBlocks: method.varBlocks.map((block) =>
      block.blockType === "VAR_INPUT"
        ? {
            ...block,
            declarations: block.declarations.map((d) => ({
              ...d,
              names: d.names.map((n) => {
                spellings.set(n.toUpperCase(), n);
                return n.toUpperCase();
              }),
            })),
          }
        : block,
    ),
  };
  LIBRARY_INPUT_SPELLINGS.set(copy, spellings);
  return copy;
}

/** The spelling a library FB_init declared for an upper-cased input name. */
function declaredInputName(method: MethodDeclaration, upper: string): string {
  return LIBRARY_INPUT_SPELLINGS.get(method)?.get(upper) ?? upper;
}

/**
 * A library FUNCTION_BLOCK as the chain helpers read it: its base, its
 * FB_init when its archive records one (manifest `fbInit`) and whether its
 * class runs its members' FB_init (`fbInitMembers`). No members of its own:
 * that work is the library's, behind `__fb_init_members`.
 */
export function libraryFbInitBlock(
  name: string,
  extendsName: string | undefined,
  fbInit: MethodDeclaration | undefined,
  members: boolean,
  /** What its archive leaves out ("the METHOD FB_init of 'X'"), when it may have work it does not record. */
  unrecorded?: string,
  memberTypes: readonly TypeReference[] = [],
): FunctionBlockDeclaration {
  const fb: FunctionBlockDeclaration = {
    kind: "FunctionBlockDeclaration",
    sourceSpan: createDefaultSourceSpan(),
    name,
    isAbstract: false,
    isFinal: false,
    ...(extendsName !== undefined ? { extends: extendsName } : {}),
    varBlocks: [],
    methods: fbInit ? [fbInit] : [],
    properties: [],
    actions: [],
    body: [],
  };
  if (members) LIBRARY_MEMBERS.add(fb);
  if (unrecorded !== undefined) LIBRARY_UNRECORDED.set(fb, unrecorded);
  if (memberTypes.length > 0) LIBRARY_MEMBER_TYPES.set(fb, memberTypes);
  return fb;
}

/** Separates a library name from a block name in an internal lookup key. */
const LIBRARY_KEY_SEPARATOR = "\u0001";

/** A library block's declared name, when its synthetic declaration is named by its C++ name. */
const LIBRARY_DECLARED_NAMES = new WeakMap<FunctionBlockDeclaration, string>();

/** The name a message uses for a library block: its declared one, not its C++ name. */
export function declaredLibraryName(fb: FunctionBlockDeclaration): string {
  return LIBRARY_DECLARED_NAMES.get(fb) ?? fb.name;
}

/** The internal key of a library block: two libraries' blocks of one name differ. */
function libraryKey(library: string, name: string): string {
  return `${library.toUpperCase()}${LIBRARY_KEY_SEPARATOR}${name.toUpperCase()}`;
}

/** `key` as library and block name, or undefined for a bare name. */
function splitLibraryKey(
  key: string,
): { library: string; name: string } | undefined {
  const at = key.indexOf(LIBRARY_KEY_SEPARATOR);
  return at < 0
    ? undefined
    : { library: key.slice(0, at), name: key.slice(at + 1) };
}

/**
 * The library blocks of `symbolTables` (those `registerLibrarySymbols`
 * registered) as {@link libraryFbInitBlock}s, each built once.
 */
export function symbolTableFbInitLookup(
  symbolTables: SymbolTables | undefined,
): LibraryFbInitLookup {
  const built = new Map<string, FunctionBlockDeclaration | undefined>();
  const block = (name: string): FunctionBlockDeclaration | undefined => {
    const key = name.toUpperCase();
    if (built.has(key)) return built.get(key);
    const parts = splitLibraryKey(key);
    const symbol =
      parts !== undefined
        ? symbolTables?.lookupLibraryFunctionBlock(parts.library, parts.name)
        : symbolTables?.lookupFunctionBlock(key);
    let block: FunctionBlockDeclaration | undefined;
    if (symbol?.libraryName !== undefined) {
      const isFbInit = (m: { name: string }): boolean =>
        m.name.toUpperCase() === FB_INIT;
      const method =
        symbol.fbInit === true
          ? symbol.libraryMethods?.()?.find(isFbInit)
          : undefined;
      // Its base is the declaration of the library that owns it, not one of
      // its name another loaded library declares.
      const base = symbolTables?.lookupFunctionBlockBase(symbol);
      const extendsName =
        symbol.declaration.extends === undefined
          ? undefined
          : base?.libraryName !== undefined
            ? libraryKey(base.libraryName, base.name)
            : symbol.declaration.extends;
      block = libraryFbInitBlock(
        symbol.cppName ?? symbol.name,
        extendsName,
        method === undefined ? undefined : upperCasedInputs(method),
        symbol.fbInitMembers === true,
        symbol.fbInitUnknown === true
          ? `the library does not record the methods and members of '${symbol.declaration.name}'`
          : symbol.fbInit !== true && symbol.fbInitMethod === true
            ? `the library does not record the METHOD FB_init of '${symbol.declaration.name}'`
            : undefined,
        [...symbol.inputs, ...symbol.outputs, ...symbol.locals].map(
          (v) => v.declaration.type,
        ),
      );
      LIBRARY_DECLARED_NAMES.set(block, symbol.declaration.name);
      setLibraryExit(
        block,
        symbol.fbExit === true,
        symbol.fbExitMethod === true,
      );
      if (symbol.fbInitUnknown === true) LIBRARY_UNLISTED.add(block);
    }
    built.set(key, block);
    // A bare request found the first-loaded library's block: make it the
    // library's own chain steps reachable by key.
    if (symbol?.libraryName !== undefined && parts === undefined) {
      built.set(libraryKey(symbol.libraryName, symbol.name), block);
    }
    return block;
  };
  // Elementary types are registered without a declaration
  const type: TypeDefinitionLookup = (upper) => {
    const declaration: Partial<TypeDeclaration> | undefined =
      symbolTables?.lookupType(upper)?.declaration;
    return declaration?.definition;
  };
  return { block, type };
}

/** A library block as {@link creationFbInitReads} reads it. */
export interface LibraryCreationBlock {
  /** Its members' names (upper-case), its bases' included. */
  names: ReadonlySet<string>;
  /** What its archive records creating an instance reads (manifest `fbInitReads`). */
  reads: readonly string[];
}

/** The library blocks of `symbolTables` as {@link LibraryCreationBlock}s. */
export function symbolTableCreationBlock(
  symbolTables: SymbolTables | undefined,
): (upper: string) => LibraryCreationBlock | undefined {
  return (upper) => {
    const names = new Set<string>();
    const reads: string[] = [];
    const seen = new Set<FunctionBlockSymbol>();
    let found = false;
    let symbol = symbolTables?.lookupFunctionBlock(upper);
    while (symbol !== undefined && !seen.has(symbol)) {
      seen.add(symbol);
      if (symbol.libraryName === undefined) break;
      found = true;
      for (const v of [
        ...symbol.inputs,
        ...symbol.outputs,
        ...symbol.inouts,
        ...symbol.locals,
      ]) {
        names.add(v.name.toUpperCase());
      }
      reads.push(...(symbol.fbInitReads ?? []));
      if (symbol.declaration.extends === undefined) break;
      symbol = symbolTables?.lookupFunctionBlockBase(symbol);
    }
    if (found) return { names, reads };
    // A library TYPE (a STRUCT, an alias, an ARRAY)
    const type = symbolTables?.lookupType(upper);
    return type?.fbInitReads !== undefined
      ? { names, reads: type.fbInitReads }
      : undefined;
  };
}

/** What library code reads of the libraries' global instances whose FB_init work changes what is read of them. */
export function symbolTableCodeReads(
  symbolTables: SymbolTables,
): LibraryCodeReads {
  const creation = symbolTableCreationBlock(symbolTables);
  const recorded = (
    block: string,
  ): Readonly<Record<string, readonly string[]>> =>
    symbolTables.lookupFunctionBlock(block)?.fbInitCodeReads ?? {};
  return {
    isGlobal: (upper): boolean => {
      const symbol = symbolTables.globalScope.lookup(upper);
      return (
        symbol?.kind === "variable" &&
        symbol.libraryFbInit === true &&
        symbol.libraryFbInitUnread !== true
      );
    },
    ofFunction: (upper) =>
      symbolTables.lookupFunction(upper)?.fbInitReads ?? [],
    ofBlock: (block, key) => recorded(block)[key] ?? [],
    blockKeys: (block) => Object.keys(recorded(block)),
    hasMember: (block, upper) => creation(block)?.names.has(upper) === true,
    ofCreation: (upper) => creation(upper)?.reads ?? [],
    memoryFunction: (upper) =>
      libraryMemoryFunction(symbolTables.lookupFunction(upper)),
  };
}

/**
 * The global instances with FB_init work (`isFbInitGlobal`) that creating
 * a variable of type `ref` with initial value `initial` reads before their
 * FB_init runs, as written: in the initial value, and in the initial values
 * of the members and fields of its type's FUNCTION_BLOCKs and STRUCTs, a
 * library block's as its archive records them (`library`). Taking an
 * address (ADR, REF, REF=) is not a read; a member's own names, its
 * library bases' included, hide a global.
 */
export function creationFbInitReads(
  ast: CompilationUnit,
  ref: TypeReference,
  initial: Expression | undefined,
  isFbInitGlobal: (upper: string) => boolean,
  library: (upper: string) => LibraryCreationBlock | undefined,
  libraryType: TypeDefinitionLookup = () => undefined,
): string[] {
  const fbs = fbIndex(ast);
  const found: string[] = [];
  const add = (name: string): void => {
    if (!found.some((f) => f.toUpperCase() === name.toUpperCase())) {
      found.push(name);
    }
  };
  const scan = (node: Expression, locals: ReadonlySet<string>): void => {
    const addressed = new Set<VariableExpression>();
    walkAST(node, (n) => {
      if (n.kind === "RefExpression") {
        const operand = (n as Expression & { operand: Expression }).operand;
        if (operand.kind === "VariableExpression") addressed.add(operand);
      } else if (n.kind === "FunctionCallExpression") {
        const call = n as FunctionCallExpression;
        const upper = call.functionName.toUpperCase();
        const operand = call.arguments[0]?.value;
        if (
          (upper === "ADR" || upper === "REF") &&
          call.arguments.length === 1 &&
          operand?.kind === "VariableExpression"
        ) {
          addressed.add(operand);
        }
      } else if (n.kind === "VariableExpression") {
        const v = n as VariableExpression;
        const upper = v.name.toUpperCase();
        if (!addressed.has(v) && !locals.has(upper) && isFbInitGlobal(upper)) {
          add(v.name);
        }
      }
    });
  };
  if (initial) scan(initial, new Set());
  const seen = new Set<string>();
  const addType = (type: TypeReference): void => {
    // A POINTER TO or REFERENCE TO creates no instance
    if (
      type.referenceKind !== "none" ||
      (type.elementTypeName !== undefined &&
        (type.elementReferenceChain?.length ?? 0) > 0)
    ) {
      return;
    }
    const upper = (type.elementTypeName ?? type.name).toUpperCase();
    if (seen.has(upper)) return;
    seen.add(upper);
    const chain = fbChain(fbs, upper);
    // The library part of the chain: its base, or the block itself
    const libraryPart =
      chain.length > 0
        ? chain[0]!.extends !== undefined
          ? library(chain[0]!.extends.toUpperCase())
          : undefined
        : library(upper);
    for (const r of libraryPart?.reads ?? []) add(r);
    const locals = new Set([
      ...(libraryPart?.names ?? []),
      ...chain.flatMap((fb) =>
        fb.varBlocks.flatMap((b) =>
          b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
        ),
      ),
    ]);
    const members = chain.flatMap((fb) =>
      fb.varBlocks
        .filter((b) => ["VAR", "VAR_INPUT", "VAR_OUTPUT"].includes(b.blockType))
        .flatMap((b) => b.declarations),
    );
    const declared = typeNamed(ast, upper);
    const def = declared?.definition ?? libraryType(upper);
    if (def?.kind === "StructDefinition") members.push(...def.fields);
    if (def?.kind === "ArrayDefinition") addType(def.elementType);
    // An alias: its type, unless a POINTER TO or REFERENCE TO
    if (def?.kind === "TypeReference") addType(def);
    // A STRUCT's base: a library one's fields carry no initial values
    if (declared?.extends !== undefined) addType(declared.extends);
    for (const m of members) {
      if (m.initialValue) scan(m.initialValue, locals);
      addType(m.type);
    }
  };
  addType(ref);
  return found;
}

/** The FUNCTION_BLOCKs of the unit by upper-case name (first declaration wins). */
export function fbIndex(
  ast: CompilationUnit,
): ReadonlyMap<string, FunctionBlockDeclaration> {
  return declarationsByName(ast.functionBlocks);
}

/** `name` and its EXTENDS bases `fbs` finds, base first; empty when it finds no `name`. */
export function fbChain(
  fbs: FbLookup,
  name: string,
): FunctionBlockDeclaration[] {
  const chain: FunctionBlockDeclaration[] = [];
  const seen = new Set<string>();
  let current: string | undefined = name.toUpperCase();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const fb = fbs.get(current);
    if (!fb) break;
    chain.unshift(fb);
    current = fb.extends?.toUpperCase();
  }
  return chain;
}

/** The FB_init methods of `name`'s chain, base first, each with its owner. */
export function fbInitChain(
  fbs: FbLookup,
  name: string,
): { fb: FunctionBlockDeclaration; method: MethodDeclaration }[] {
  const result: { fb: FunctionBlockDeclaration; method: MethodDeclaration }[] =
    [];
  for (const fb of fbChain(fbs, name)) {
    const method = ownFbInit(fb);
    if (method) result.push({ fb, method });
  }
  return result;
}

/** The VAR_INPUT declaration of `method` that declares `upperName`. */
export function fbInitInput(
  method: MethodDeclaration,
  upperName: string,
): VarDeclaration | undefined {
  for (const block of method.varBlocks) {
    if (block.blockType !== "VAR_INPUT") continue;
    for (const decl of block.declarations) {
      if (decl.names.some((n) => n.toUpperCase() === upperName)) return decl;
    }
  }
  return undefined;
}

/**
 * The FB_init inputs of `name`'s chain, base first, one single-name
 * declaration per name (the first level that declares it), without the flags.
 * A member's init arguments may name them (see {@link fbInitArgumentScope}).
 */
export function fbInitInputs(fbs: FbLookup, name: string): VarDeclaration[] {
  const out: VarDeclaration[] = [];
  const seen = new Set<string>();
  for (const { method } of fbInitChain(fbs, name)) {
    for (const block of method.varBlocks) {
      if (block.blockType !== "VAR_INPUT") continue;
      for (const decl of block.declarations) {
        for (const n of decl.names) {
          const upper = n.toUpperCase();
          if (seen.has(upper)) continue;
          if ((FB_INIT_FLAGS as readonly string[]).includes(upper)) continue;
          seen.add(upper);
          const single: VarDeclaration = { ...decl, names: [n] };
          delete single.nameSpans;
          out.push(single);
        }
      }
    }
  }
  return out;
}

/**
 * The scope a member's init arguments resolve in: the holder FB's scope with
 * its FB_init inputs ({@link fbInitInputs}) in front, so an input shadows a
 * member or global of the same name, as it does in the FB_init body.
 */
export function fbInitArgumentScope(
  symbolTables: SymbolTables,
  fbs: FbLookup,
  fb: FunctionBlockDeclaration,
  fbScope: Scope,
): Scope {
  const inputs = fbInitInputs(fbs, fb.name);
  if (inputs.length === 0) return fbScope;
  const scope = new Scope(`${fb.name}.FB_init inputs`, fbScope);
  for (const { fb: owner, method } of fbInitChain(fbs, fb.name)) {
    const methodScope = symbolTables.getMethodScope(owner.name, FB_INIT);
    for (const input of inputs) {
      const name = input.names[0] ?? "";
      if (scope.lookupLocal(name)) continue;
      const symbol = methodScope?.lookupLocal(name);
      if (symbol) {
        scope.define(symbol);
        continue;
      }
      // A library base's FB_init has no scope: its input as declared
      const decl = methodScope
        ? undefined
        : fbInitInput(method, name.toUpperCase());
      if (!decl) continue;
      const typeName = decl.type.name;
      const named = symbolTables.lookupType(typeName);
      const placeholder: ElementaryType = {
        typeKind: "elementary",
        name: typeName,
        sizeBits: 0,
      };
      scope.define({
        name,
        kind: "variable",
        declaration: decl,
        type:
          ELEMENTARY_TYPES[typeName.toUpperCase()] ??
          (named?.kind === "type" ? named.resolvedType : undefined) ??
          placeholder,
        isInput: true,
        isOutput: false,
        isInOut: false,
        isExternal: false,
        isGlobal: false,
        isRetain: false,
      });
    }
  }
  return scope;
}

/** Upper-case names of the variables an FB_init of `name`'s chain assigns directly (`x := ...`). */
export function fbInitAssignedNames(fbs: FbLookup, name: string): Set<string> {
  const names = new Set<string>();
  for (const { method } of fbInitChain(fbs, name)) {
    for (const stmt of method.body) {
      walkAST(stmt, (node) => {
        if (node.kind !== "AssignmentStatement") return;
        const target = (node as AssignmentStatement).target;
        if (target.kind === "VariableExpression") {
          names.add(target.name.toUpperCase());
        }
      });
    }
  }
  return names;
}

/** What an instance declaration stores: the stored type name and its array rank (0 = no array). */
export interface StoredInstance {
  name: string;
  dims: number;
  /** How many instances it stores; undefined when a bound is not known here. */
  count?: number;
}

/**
 * The type a declaration stores by value, looking through inline arrays and
 * array TYPEs of the unit, and of the libraries `libraryTypes` finds;
 * undefined for a pointer or reference.
 */
export function storedInstance(
  ast: CompilationUnit,
  ref: TypeReference,
  libraryTypes?: TypeDefinitionLookup,
): StoredInstance | undefined {
  if ((ref.referenceKind ?? "none") !== "none") return undefined;
  let dims = 0;
  let count: number | undefined = 1;
  let name = ref.name;
  const times = (
    bounds: ReadonlyArray<{ start?: number; end?: number }>,
  ): void => {
    for (const { start, end } of bounds) {
      count =
        count === undefined || start === undefined || end === undefined
          ? undefined
          : count * (end - start + 1);
    }
  };
  if (ref.arrayDimensions) {
    if ((ref.elementReferenceChain ?? []).length > 0) return undefined;
    dims = ref.arrayDimensions.length;
    times(ref.arrayDimensions);
    name = ref.elementTypeName ?? ref.name;
  }
  const seen = new Set<string>();
  for (;;) {
    const upper = name.toUpperCase();
    if (seen.has(upper)) break;
    seen.add(upper);
    const def = typeDefinition(ast, upper, libraryTypes);
    // `TYPE AG : AF`: an alias stores what the type it names stores
    if (def?.kind !== "ArrayDefinition" && def?.kind !== "TypeReference") break;
    const element = def.kind === "ArrayDefinition" ? def.elementType : def;
    if ((element.referenceKind ?? "none") !== "none") return undefined;
    if (def.kind === "ArrayDefinition") {
      dims += def.dimensions.length;
      times(
        def.dimensions.map((d) => {
          const start = evalIntConst(d.start);
          const end = evalIntConst(d.end);
          return start === undefined || end === undefined ? {} : { start, end };
        }),
      );
    }
    name = element.elementTypeName ?? element.name;
    dims += element.arrayDimensions?.length ?? 0;
    times(element.arrayDimensions ?? []);
  }
  return { name, dims, ...(count !== undefined ? { count } : {}) };
}

/** The definition of TYPE `upper`: the unit's, else a library's. */
function typeDefinition(
  ast: CompilationUnit,
  upper: string,
  libraryTypes: TypeDefinitionLookup | undefined,
): TypeDeclaration["definition"] | undefined {
  const own = typeNamed(ast, upper);
  return own !== undefined ? own.definition : libraryTypes?.(upper);
}

/** Every VAR block of the unit with the place it belongs to. */
interface PlacedBlock {
  block: VarBlock;
  /** Text after "it is local to", or undefined for global, PROGRAM and FB blocks. */
  localTo?: string;
}

export function placedBlocks(ast: CompilationUnit): PlacedBlock[] {
  const out: PlacedBlock[] = [];
  for (const block of ast.globalVarBlocks) out.push({ block });
  for (const config of ast.configurations) {
    for (const block of config.varBlocks) out.push({ block });
  }
  for (const pou of [...ast.programs, ...ast.functionBlocks]) {
    for (const block of pou.varBlocks) out.push({ block });
    for (const method of pou.methods) {
      for (const block of method.varBlocks) {
        out.push({ block, localTo: `METHOD '${method.name}'` });
      }
    }
  }
  for (const func of ast.functions) {
    for (const block of func.varBlocks) {
      out.push({ block, localTo: `FUNCTION '${func.name}'` });
    }
  }
  return out;
}

/** Every declaration with init arguments, STRUCT fields included. */
function declarationsWithArguments(ast: CompilationUnit): VarDeclaration[] {
  const out: VarDeclaration[] = [];
  for (const { block } of placedBlocks(ast)) {
    for (const decl of block.declarations) {
      if (decl.fbInitArguments) out.push(decl);
    }
  }
  for (const t of ast.types) {
    if (t.definition.kind !== "StructDefinition") continue;
    for (const field of t.definition.fields) {
      if (field.fbInitArguments) out.push(field);
    }
  }
  return out;
}

/** Diagnostics callbacks of {@link prepareFbInit}. */
export interface FbInitPrepareReport {
  error: FbInitReporter;
  warning: FbInitReporter;
  /** Refuse `construct` because the feature is off (adds the profiles hint). */
  needFeature: (construct: string, span: SourceSpan) => void;
}

function boolType(span: SourceSpan): TypeReference {
  return {
    kind: "TypeReference",
    sourceSpan: span,
    name: "BOOL",
    isReference: false,
    referenceKind: "none",
  };
}

/**
 * `e : INT (A := 4, B) := B;`: an enumeration with a base type, which only a
 * TYPE declares. It parses as init arguments; true when refused, with the
 * arguments and the initial value, whose names nothing declares, removed.
 */
export function refuseInlineEnumBase(
  decl: VarDeclaration,
  error: FbInitReporter,
): boolean {
  const args = decl.fbInitArguments;
  const base = canonicalElementaryName(decl.type.name);
  if (
    args === undefined ||
    args.length === 0 ||
    decl.fbInitLists !== undefined ||
    decl.type.referenceKind !== "none" ||
    INTEGER_RANGES[base] === undefined ||
    // `i : INT(p := 1)` reads as init arguments
    (args.length === 1 && args[0]!.name !== undefined) ||
    !args.every(
      ({ name, value }) =>
        name !== undefined ||
        (value.kind === "VariableExpression" &&
          value.fieldAccess.length === 0 &&
          value.subscripts.length === 0),
    )
  ) {
    return false;
  }
  error(
    `'${decl.names[0] ?? ""}' is declared with an enumeration of ${base} values: one with a base type needs a TYPE of its own (TYPE E : ${base} (A, B); END_TYPE)`,
    decl.fbInitSpan ?? decl.sourceSpan,
  );
  delete decl.fbInitArguments;
  delete decl.initialValue;
  return true;
}

/**
 * Runs before the symbol tables. Feature off: refuse each init argument list
 * and warn at each FB_init. Feature on: check each FB_init's signature and
 * declare the flags it leaves out, as BOOL VAR_INPUTs before its own.
 */
export function prepareFbInit(
  ast: CompilationUnit,
  enabled: boolean,
  report: FbInitPrepareReport,
): void {
  for (const decl of declarationsWithArguments(ast)) {
    if (refuseInlineEnumBase(decl, report.error)) continue;
    if (!enabled) {
      report.needFeature(
        `The init argument list of '${decl.names[0] ?? ""}'`,
        decl.fbInitSpan ?? decl.sourceSpan,
      );
    }
  }
  if (!enabled) refuseNewArguments(ast, report.needFeature);
  for (const fb of ast.functionBlocks) {
    // An ABSTRACT one too: its signature is the derived blocks'
    const method = declarationNamed(fb.methods, FB_INIT);
    if (!method) continue;
    if (!enabled) {
      report.warning(
        "FB_init is not run unless the feature fb_init is on",
        method.nameSpan ?? method.sourceSpan,
      );
      continue;
    }
    checkSignature(method, report.error);
    const missing = FB_INIT_FLAGS.filter((flag) =>
      method.varBlocks.every((b) =>
        b.declarations.every(
          (d) => !d.names.some((n) => n.toUpperCase() === flag),
        ),
      ),
    );
    if (missing.length === 0) continue;
    const span = method.nameSpan ?? method.sourceSpan;
    method.varBlocks.unshift({
      kind: "VarBlock",
      sourceSpan: span,
      blockType: "VAR_INPUT",
      isConstant: false,
      isRetain: false,
      isNonRetain: false,
      declarations: missing.map((flag) => ({
        kind: "VarDeclaration",
        sourceSpan: span,
        names: [flag],
        type: boolType(span),
      })),
    });
  }
}

/** FB_init returns BOOL or nothing, declares no VAR_OUTPUT or VAR_IN_OUT, and its flags are BOOL VAR_INPUTs. */
function checkSignature(
  method: MethodDeclaration,
  error: FbInitReporter,
): void {
  const ret = method.returnType;
  if (ret && ret.name.toUpperCase() !== "BOOL") {
    error(
      `FB_init must return BOOL or nothing, not ${ret.name}`,
      ret.sourceSpan,
    );
  }
  for (const block of method.varBlocks) {
    if (block.blockType === "VAR_OUTPUT" || block.blockType === "VAR_IN_OUT") {
      error(
        `FB_init cannot declare ${block.blockType}: nothing is passed to it or read from it at start-up`,
        block.sourceSpan,
      );
    }
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        const upper = name.toUpperCase();
        if (!(FB_INIT_FLAGS as readonly string[]).includes(upper)) continue;
        const ok =
          block.blockType === "VAR_INPUT" &&
          decl.type.name.toUpperCase() === "BOOL" &&
          (decl.type.referenceKind ?? "none") === "none" &&
          !decl.type.arrayDimensions;
        if (!ok) {
          error(
            `'${upper}' of FB_init must be a BOOL VAR_INPUT`,
            decl.sourceSpan,
          );
        }
      }
    }
  }
}

/**
 * Feature on, after the symbol tables: where init arguments may stand and
 * what they name. `library` finds the library FBs (see
 * {@link symbolTableFbInitLookup}); one whose archive does not record its
 * FB_init is left to compile. Type mismatches are the type checker's.
 */
export function validateFbInitArguments(
  ast: CompilationUnit,
  library: LibraryFbInitLookup,
  error: FbInitReporter,
  warning: FbInitReporter,
): void {
  const check = fbInitArgumentChecker(ast, library, error, warning);
  checkNewObjects(ast, check);
  for (const { block, localTo } of placedBlocks(ast)) {
    // A FUNCTION's or METHOD's VAR_INPUT is a copy of the caller's instance
    const copied = localTo !== undefined && block.blockType === "VAR_INPUT";
    for (const decl of block.declarations) {
      if (!copied || decl.fbInitArguments) check(decl, block.blockType);
    }
  }
  for (const t of ast.types) {
    if (t.definition.kind !== "StructDefinition") continue;
    for (const field of t.definition.fields) check(field, undefined);
  }
}

/** The init arguments of every `__NEW` below `root`. */
function checkNewObjects(
  root: ASTNode,
  check: (decl: VarDeclaration, blockType: string | undefined) => void,
): void {
  walkAST(root, (node) => {
    if (node.kind !== "NewExpression") return;
    const { init, allocationType, sourceSpan } = node as NewExpression;
    check(
      init ?? {
        kind: "VarDeclaration",
        sourceSpan,
        names: ["__NEW"],
        type: allocationType,
      },
      undefined,
    );
  });
}

/** Feature off: refuse the init arguments of every `__NEW` below `root`. */
export function refuseNewArguments(
  root: ASTNode,
  needFeature: FbInitPrepareReport["needFeature"],
): void {
  walkAST(root, (node) => {
    if (node.kind !== "NewExpression") return;
    const { init, allocationType } = node as NewExpression;
    if (init === undefined) return;
    needFeature(
      `The init argument list of __NEW(${allocationType.name})`,
      init.fbInitSpan ?? init.sourceSpan,
    );
  });
}

/** Var blocks that hold no instance of their own. */
const NO_INSTANCE_BLOCKS: ReadonlySet<string> = new Set([
  "VAR_IN_OUT",
  "VAR_EXTERNAL",
]);

/** The message of a library's FB_init (`what`) the program does not run. */
const libraryInitOff = (what: string): string =>
  `The FB_init of ${what} is not run unless the feature fb_init is on`;

/**
 * Feature off: warns of each library FUNCTION_BLOCK with FB_init work, at the
 * first of `types` storing an instance of it.
 */
function warnLibraryInstances(
  ast: CompilationUnit,
  types: Iterable<TypeReference>,
  library: LibraryFbInitLookup,
  warning: FbInitReporter,
): void {
  const plan = new FbInitPlan(ast, library);
  const reported = new Set<string>();
  for (const type of types) {
    const name = plan.storedInstance(type)?.name.toUpperCase();
    // One of the unit's own is reported at its FB_init, member or base
    if (
      name === undefined ||
      reported.has(name) ||
      plan.fbs.has(name) ||
      typeNamed(ast, name) !== undefined ||
      !plan.libraryStartWork(name)
    ) {
      continue;
    }
    reported.add(name);
    const block = plan.chainFbs.get(name);
    warning(
      libraryInitOff(
        block === undefined
          ? `the instances library STRUCT '${type.name}' holds`
          : `library FUNCTION_BLOCK '${declaredLibraryName(block)}'`,
      ),
      type.sourceSpan,
    );
  }
}

/** The types of the instances the `__NEW` below `root` create. */
function newObjectTypes(root: ASTNode): TypeReference[] {
  const out: TypeReference[] = [];
  walkAST(root, (node) => {
    if (node.kind === "NewExpression") {
      out.push((node as NewExpression).allocationType);
    }
  });
  return out;
}

/**
 * Feature off: warns of the library FB_init work the program leaves out: of
 * each library FUNCTION_BLOCK it has an instance of or extends, and of each
 * library global instance it names or calls library code reading it.
 */
export function warnLibraryFbInitOff(
  ast: CompilationUnit,
  symbolTables: SymbolTables,
  warning: FbInitReporter,
): void {
  const library = symbolTableFbInitLookup(symbolTables);
  const types: TypeReference[] = [];
  for (const { block, localTo } of placedBlocks(ast)) {
    if (NO_INSTANCE_BLOCKS.has(block.blockType)) continue;
    // A by-value input is a copy
    if (localTo !== undefined && block.blockType === "VAR_INPUT") continue;
    types.push(...block.declarations.map((d) => d.type));
  }
  for (const t of ast.types) {
    if (t.definition.kind !== "StructDefinition") continue;
    types.push(...t.definition.fields.map((f) => f.type));
  }
  for (const fb of ast.functionBlocks) {
    if (fb.extends === undefined) continue;
    types.push({
      kind: "TypeReference",
      sourceSpan: fb.sourceSpan,
      name: fb.extends,
      isReference: false,
      referenceKind: "none",
    });
  }
  types.push(...newObjectTypes(ast));
  warnLibraryInstances(ast, types, library, warning);
  warnLibraryGlobals(ast, symbolTables, library, warning);
}

/** {@link warnLibraryFbInitOff} for the library global instances. */
function warnLibraryGlobals(
  ast: CompilationUnit,
  symbolTables: SymbolTables,
  library: LibraryFbInitLookup,
  warning: FbInitReporter,
): void {
  const code = symbolTableCodeReads(symbolTables);
  const plan = new FbInitPlan(ast, library);
  const globals = symbolTables.globalScope;
  const hasStartWork = (upper: string): boolean => {
    const symbol = globals.lookup(upper);
    if (symbol?.kind !== "variable" || !globals.definedByLibrary(upper)) {
      return false;
    }
    const stored = plan.storedInstance(symbol.declaration.type);
    return stored !== undefined && plan.libraryStartWork(stored.name);
  };
  const reported = new Set<string>();
  const report = (upper: string, span: SourceSpan): void => {
    if (reported.has(upper)) return;
    reported.add(upper);
    const name = globals.lookup(upper)?.name ?? upper;
    warning(libraryInitOff(`library global '${name}'`), span);
  };
  const namesOf = (blocks: readonly VarBlock[]): string[] =>
    blocks
      .filter((b) => b.blockType !== "VAR_EXTERNAL")
      .flatMap((b) =>
        b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
      );
  const functions = declarationsByName(ast.functions);
  const scan = (
    root: ASTNode,
    hidden: ReadonlySet<string>,
    /** The library block the code's own extends: its members hide a global. */
    base?: string,
  ): void => {
    walkAST(root, (node) => {
      let upper: string | undefined;
      if (node.kind === "VariableExpression") {
        const v = node as VariableExpression;
        if (v.typedLiteral === true || v.enumType !== undefined) return;
        upper = v.name.toUpperCase();
      } else if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        upper = call.functionName.split(".")[0]!.toUpperCase();
        if (
          !hidden.has(upper) &&
          !functions.has(upper) &&
          (base === undefined || !code.blockKeys(base).includes(upper))
        ) {
          for (const g of code.ofFunction(upper)) report(g, node.sourceSpan);
        }
      }
      if (
        upper !== undefined &&
        !hidden.has(upper) &&
        (base === undefined || !code.hasMember(base, upper)) &&
        hasStartWork(upper)
      ) {
        report(upper, node.sourceSpan);
      }
    });
  };
  const own = new Set([
    ...namesOf(ast.globalVarBlocks),
    ...namesOf(ast.configurations.flatMap((c) => c.varBlocks)),
  ]);
  for (const block of [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ]) {
    scan(block, own);
  }
  for (const f of ast.functions) {
    scan(f, new Set([...own, f.name.toUpperCase(), ...namesOf(f.varBlocks)]));
  }
  const fbs = fbIndex(ast);
  for (const pou of [...ast.programs, ...ast.functionBlocks]) {
    const chain =
      pou.kind === "FunctionBlockDeclaration" ? fbChain(fbs, pou.name) : [pou];
    const first = chain[0];
    const base =
      first?.kind === "FunctionBlockDeclaration"
        ? first.extends?.toUpperCase()
        : undefined;
    const members = [
      ...own,
      ...namesOf(chain.flatMap((p) => p.varBlocks)),
      ...chain.flatMap((p) =>
        "properties" in p ? p.properties.map((x) => x.name.toUpperCase()) : [],
      ),
    ];
    for (const method of pou.methods) {
      scan(
        method,
        new Set([
          ...members,
          method.name.toUpperCase(),
          ...namesOf(method.varBlocks),
        ]),
        base,
      );
    }
    const rest = new Set(members);
    for (const node of [...pou.varBlocks, ...pou.body]) scan(node, rest, base);
    if (pou.kind !== "FunctionBlockDeclaration") continue;
    for (const p of pou.properties) {
      const locals = new Set([
        ...members,
        ...namesOf([
          ...(p.getterVarBlocks ?? []),
          ...(p.setterVarBlocks ?? []),
        ]),
      ]);
      for (const node of [...(p.getter ?? []), ...(p.setter ?? [])]) {
        scan(node, locals, base);
      }
    }
  }
}

/** {@link warnLibraryFbInitOff} for the instances of a test file's VAR blocks and statements. */
export function warnTestLibraryFbInitOff(
  ast: CompilationUnit,
  blocks: readonly VarBlock[],
  statements: readonly ASTNode[],
  symbolTables: SymbolTables,
  warning: FbInitReporter,
): void {
  warnLibraryInstances(
    ast,
    [
      ...blocks
        .filter((b) => !NO_INSTANCE_BLOCKS.has(b.blockType))
        .flatMap((b) => b.declarations.map((d) => d.type)),
      ...statements.flatMap(newObjectTypes),
    ],
    symbolTableFbInitLookup(symbolTables),
    warning,
  );
}

/**
 * {@link validateFbInitArguments} for the VAR blocks and statements of a test
 * file's SETUP, TEARDOWN and TESTs, against the sources' unit `ast`.
 */
export function validateTestFbInitArguments(
  ast: CompilationUnit,
  blocks: readonly VarBlock[],
  statements: readonly ASTNode[],
  library: LibraryFbInitLookup,
  error: FbInitReporter,
  warning: FbInitReporter,
): void {
  const check = fbInitArgumentChecker(ast, library, error, warning);
  for (const root of [...blocks, ...statements]) checkNewObjects(root, check);
  for (const block of blocks) {
    for (const decl of block.declarations) check(decl, block.blockType);
  }
}

/** Validate empty init parentheses (`fb : FBType();`) on FB instances only. */
export function validateEmptyInitParentheses(
  ast: CompilationUnit,
  library: LibraryFbInitLookup,
  error: FbInitReporter,
): void {
  const plan = new FbInitPlan(ast, library);
  const check = (decl: VarDeclaration, blockType: string | undefined): void => {
    if (decl.emptyInitParens !== true) return;
    const at = decl.fbInitSpan ?? decl.sourceSpan;
    if (blockType === "VAR_IN_OUT" || blockType === "VAR_EXTERNAL") {
      error(`Init arguments are not allowed in ${blockType}`, at);
      return;
    }
    const stored = plan.storedInstance(decl.type);
    const upper = stored?.name.toUpperCase();
    if (upper === undefined || plan.chainFbs.get(upper) === undefined) {
      error(
        `Init arguments need a FUNCTION_BLOCK instance, but '${decl.names[0] ?? ""}' is of type '${stored?.name ?? decl.type.name}'`,
        at,
      );
    }
  };
  for (const { block } of placedBlocks(ast)) {
    for (const decl of block.declarations) check(decl, block.blockType);
  }
  for (const t of ast.types) {
    if (t.definition.kind !== "StructDefinition") continue;
    for (const field of t.definition.fields) check(field, undefined);
  }
}

/** The init arguments of `decl` by list: one, or one for each element (`FB[(1), (2)]`). */
export function initArgumentLists(decl: VarDeclaration): Argument[][] {
  const args = decl.fbInitArguments ?? [];
  if (decl.fbInitLists === undefined) return [args];
  return Array.from({ length: decl.fbInitLists }, (_, element) =>
    args.filter((a) => a.initElement === element),
  );
}

/**
 * `fb : FB_A(1, 2)`: name the leading positional arguments after the inputs of
 * the nearest FB_init that declares any, in order. Returns the first one that
 * no input takes, or that follows a named one.
 */
function namePositionalInitArguments(
  args: readonly Argument[],
  inits: ReturnType<typeof fbInitChain>,
): { argument: Argument; message: string } | undefined {
  if (args.every((a) => a.name !== undefined)) return undefined;
  const inputs = inits
    .map(({ method }) =>
      method.varBlocks
        .filter((b) => b.blockType === "VAR_INPUT")
        .flatMap((b) => b.declarations)
        .flatMap((d) => d.names)
        .filter(
          (n) =>
            !(FB_INIT_FLAGS as readonly string[]).includes(n.toUpperCase()),
        ),
    )
    .filter((names) => names.length > 0)
    .at(-1);
  let named = false;
  for (const [i, argument] of args.entries()) {
    if (argument.name !== undefined) {
      named = true;
      continue;
    }
    if (named) {
      return {
        argument,
        message:
          "A positional init argument cannot follow a named one: write 'input := value'",
      };
    }
    const name = inputs?.[i];
    if (name === undefined) {
      return {
        argument,
        message: `Too many init arguments: FB_init takes ${inputs?.length ?? 0}`,
      };
    }
    argument.name = name;
  }
  return undefined;
}

/** The check of one declaration's init arguments, in the block it stands in. */
function fbInitArgumentChecker(
  ast: CompilationUnit,
  library: LibraryFbInitLookup,
  error: FbInitReporter,
  /** Reports an input left out, which then has its type's default. */
  warning: FbInitReporter,
): (decl: VarDeclaration, blockType: string | undefined) => void {
  const plan = new FbInitPlan(ast, library);
  const fbs = plan.chainFbs;
  /** Warn about an instance that leaves out an FB_init input with no initial value. */
  const missingInputs = (
    decl: VarDeclaration,
    block: string,
    at: SourceSpan,
    given: readonly Argument[],
  ): void => {
    if (plan.unrecordedWork(block) !== undefined) return;
    const names = new Set(given.map((a) => a.name?.toUpperCase()));
    for (const { method } of fbInitChain(fbs, block)) {
      for (const input of method.varBlocks) {
        if (input.blockType !== "VAR_INPUT") continue;
        for (const d of input.declarations) {
          if (d.initialValue !== undefined) continue;
          const missing = d.names.find((n) => {
            const upper = n.toUpperCase();
            return (
              !(FB_INIT_FLAGS as readonly string[]).includes(upper) &&
              !names.has(upper)
            );
          });
          if (missing === undefined) continue;
          const what =
            decl.names[0] === "__NEW"
              ? `__NEW(${block})`
              : `'${decl.names[0] ?? ""}'`;
          warning(
            `${what} leaves out the FB_init input '${declaredInputName(method, missing)}' of '${declaredLibraryName(fbs.get(block.toUpperCase())!)}', which TwinCAT refuses; it has its default value here`,
            at,
          );
          return;
        }
      }
    }
  };
  return (decl: VarDeclaration, blockType: string | undefined): void => {
    const args = decl.fbInitArguments;
    if (!args) {
      if (blockType === "VAR_IN_OUT" || blockType === "VAR_EXTERNAL") return;
      const block = plan.storedInstance(decl.type)?.name;
      if (block !== undefined) missingInputs(decl, block, decl.sourceSpan, []);
      return;
    }
    const at = decl.fbInitSpan ?? decl.sourceSpan;
    if (blockType === "VAR_IN_OUT" || blockType === "VAR_EXTERNAL") {
      error(`Init arguments are not allowed in ${blockType}`, at);
      return;
    }
    const stored = plan.storedInstance(decl.type);
    const upper = stored?.name.toUpperCase();
    if (upper !== undefined && plan.unrecordedWork(upper) !== undefined) {
      return;
    }
    if (upper === undefined || !fbs.get(upper)) {
      error(
        `Init arguments need a FUNCTION_BLOCK instance, but '${decl.names[0] ?? ""}' is of type '${stored?.name ?? decl.type.name}'`,
        at,
      );
      return;
    }
    const inits = fbInitChain(fbs, upper);
    if (inits.length === 0) {
      error(
        `'${declaredLibraryName(fbs.get(upper)!)}' has no FB_init method to take init arguments`,
        at,
      );
      return;
    }
    // An input as its FB_init declares it (a library's keeps its spelling)
    const spelled = (name: string): string => {
      for (const { method } of inits) {
        const input = fbInitInput(method, name);
        const n = input?.names.find((x) => x.toUpperCase() === name);
        if (n !== undefined) return declaredInputName(method, n);
      }
      return name;
    };
    if (decl.fbInitLists !== undefined) {
      // `fb : FB[(1, 2)]`: one instance takes one list
      const expected = stored?.count;
      if (expected !== undefined && expected !== decl.fbInitLists) {
        error(
          `'${decl.names[0] ?? ""}' has ${expected} instance${expected === 1 ? "" : "s"} but ${decl.fbInitLists} lists of init arguments`,
          at,
        );
        return;
      }
    }
    const seen = new Set<string>();
    for (const list of initArgumentLists(decl)) {
      const excess = namePositionalInitArguments(list, inits);
      if (excess !== undefined) {
        error(excess.message, excess.argument.sourceSpan);
      }
    }
    if (upper !== undefined) {
      for (const list of initArgumentLists(decl)) {
        missingInputs(decl, stored!.name, at, [
          ...list,
          ...(decl.omittedInitArguments ?? []),
        ]);
      }
    }
    for (const arg of [...args, ...(decl.omittedInitArguments ?? [])]) {
      if (arg.name === undefined) continue;
      const name = arg.name.toUpperCase();
      if (arg.isOutput) {
        error(
          `Init argument '${spelled(name)}' must use ':=': init arguments set FB_init inputs`,
          arg.sourceSpan,
        );
        continue;
      }
      if ((FB_INIT_FLAGS as readonly string[]).includes(name)) {
        error(
          `'${spelled(name)}' is set by the compiler and cannot be an init argument`,
          arg.sourceSpan,
        );
        continue;
      }
      const key = `${arg.initElement ?? ""}:${name}`;
      if (seen.has(key)) {
        error(`Duplicate init argument '${spelled(name)}'`, arg.sourceSpan);
        continue;
      }
      seen.add(key);
      if (!inits.some((i) => fbInitInput(i.method, name))) {
        error(
          `'${declaredLibraryName(fbs.get(upper)!)}' has no FB_init input '${name}'`,
          arg.sourceSpan,
        );
      }
    }
  };
}

/**
 * Decides which FB types need start-up work: an FB needs it when its chain
 * has an FB_init or it holds such an instance as a member. With `library`,
 * a library FB's chain is followed too, its work as its archive records it.
 */
export class FbInitPlan {
  /** The unit's own FUNCTION_BLOCKs. */
  readonly fbs: ReadonlyMap<string, FunctionBlockDeclaration>;
  /** The unit's FUNCTION_BLOCKs, then the library ones `library` finds. */
  readonly chainFbs: FbLookup;
  private readonly memo = new Map<string, boolean>();

  /** The library TYPEs, when the plan follows libraries. */
  readonly libraryTypes: TypeDefinitionLookup | undefined;

  constructor(
    readonly ast: CompilationUnit,
    library?: LibraryFbInitLookup,
  ) {
    const fbs = fbIndex(ast);
    this.fbs = fbs;
    this.libraryTypes = library?.type;
    this.chainFbs =
      library === undefined
        ? fbs
        : {
            get: (upper: string): FunctionBlockDeclaration | undefined =>
              fbs.get(upper) ?? library.block(upper),
          };
  }

  /** {@link storedInstance}, through the library TYPEs too. */
  storedInstance(ref: TypeReference): StoredInstance | undefined {
    return storedInstance(this.ast, ref, this.libraryTypes);
  }

  /** True when `fb` comes from a library (see {@link libraryFbInitBlock}). */
  isLibrary(fb: FunctionBlockDeclaration): boolean {
    return this.fbs.get(fb.name.toUpperCase()) !== fb;
  }

  /** True when an instance of FB `name` has FB_init work. */
  needs(name: string): boolean {
    const upper = name.toUpperCase();
    const known = this.memo.get(upper);
    if (known !== undefined) return known;
    this.memo.set(upper, false);
    const result =
      fbInitChain(this.chainFbs, upper).length > 0 ||
      fbChain(this.chainFbs, upper).some((fb) => this.needsMembers(fb)) ||
      this.structHolding(upper);
    this.memo.set(upper, result);
    return result;
  }

  /** True when `fb`'s own member list holds an instance that needs work (a library FB: its archive says so). */
  needsMembers(fb: FunctionBlockDeclaration): boolean {
    if (LIBRARY_MEMBERS.has(fb)) return true;
    return this.storedDeclarations(fb).some((d) => {
      const s = this.storedInstance(d.type);
      return s !== undefined && this.needs(s.name);
    });
  }

  /**
   * Why an instance of `name` has FB_init work no code runs, because a
   * library FB of its chain does not record it (an archive from an older
   * compiler, or one built with the feature off): a METHOD FB_init without
   * `fbInit`, or members with work without `fbInitMembers`. Undefined when
   * there is none.
   */
  unrecordedWork(name: string, seen = new Set<string>()): string | undefined {
    for (const fb of fbChain(this.chainFbs, name)) {
      const unrecorded = LIBRARY_UNRECORDED.get(fb);
      if (unrecorded !== undefined) return unrecorded;
      if (!this.isLibrary(fb) || LIBRARY_MEMBERS.has(fb)) continue;
      for (const ref of LIBRARY_MEMBER_TYPES.get(fb) ?? []) {
        const stored = this.storedInstance(ref);
        const upper = stored?.name.toUpperCase();
        if (upper === undefined || seen.has(upper)) continue;
        seen.add(upper);
        if (
          this.needs(upper) ||
          this.unrecordedWork(upper, seen) !== undefined
        ) {
          return `the library does not record the FB_init of the members of '${declaredLibraryName(fb)}'`;
        }
      }
    }
    return this.unrecordedField(name, seen);
  }

  /**
   * Whether an instance of library FB or STRUCT `name` has FB_init work,
   * recorded or not; an archive too old to list the members says nothing.
   */
  libraryStartWork(name: string, seen = new Set<string>()): boolean {
    const upper = name.toUpperCase();
    if (seen.has(upper)) return false;
    seen.add(upper);
    const holds = (ref: TypeReference): boolean => {
      const stored = this.storedInstance(ref);
      return stored !== undefined && this.libraryStartWork(stored.name, seen);
    };
    return (
      fbChain(this.chainFbs, upper).some(
        (fb) =>
          ownFbInit(fb) !== undefined ||
          LIBRARY_MEMBERS.has(fb) ||
          (LIBRARY_UNRECORDED.has(fb) && !LIBRARY_UNLISTED.has(fb)) ||
          (LIBRARY_MEMBER_TYPES.get(fb) ?? []).some(holds),
      ) ||
      (this.structDefinition(upper)?.fields ?? []).some((f) => holds(f.type))
    );
  }

  /** The declarations of `fb` (not its bases) that are instance members. */
  memberDeclarations(fb: FunctionBlockDeclaration): VarDeclaration[] {
    return fb.varBlocks
      .filter((b) => INSTANCE_BLOCKS.has(b.blockType))
      .flatMap((b) => b.declarations);
  }

  /** {@link memberDeclarations} and the VAR_INST variables of `fb`'s METHODs. */
  storedDeclarations(fb: FunctionBlockDeclaration): VarDeclaration[] {
    return [
      ...this.memberDeclarations(fb),
      ...fb.methods.flatMap((m) => varInstDeclarations(m)),
    ];
  }

  /** The definition of STRUCT `name`, of the unit or a library. */
  structDefinition(name: string): StructDefinition | undefined {
    const def = typeDefinition(this.ast, name.toUpperCase(), this.libraryTypes);
    return def?.kind === "StructDefinition" ? def : undefined;
  }

  /** What keeps the instances of a library STRUCT from starting: its archive does not say that it starts them. */
  private unrecordedField(name: string, seen: Set<string>): string | undefined {
    const def = this.structDefinition(name);
    const library = typeNamed(this.ast, name.toUpperCase()) === undefined;
    if (library && def?.libraryFbInit !== undefined) return undefined;
    for (const field of def?.fields ?? []) {
      const stored = this.storedInstance(field.type);
      const upper = stored?.name.toUpperCase();
      if (upper === undefined || seen.has(upper)) continue;
      seen.add(upper);
      const why = this.unrecordedWork(upper, seen);
      if (why !== undefined) return why;
      if (library && this.needs(upper)) {
        return `the library does not record the FB_init of the fields of STRUCT '${name}'`;
      }
    }
    return undefined;
  }

  /** Whether an instance of `name`, a block or STRUCT, holds one of block `target` or extends it. */
  stores(name: string, target: string, seen = new Set<string>()): boolean {
    const upper = name.toUpperCase();
    if (upper === target.toUpperCase()) return true;
    if (seen.has(upper)) return false;
    seen.add(upper);
    const held = [
      ...(this.structDefinition(upper)?.fields ?? []),
      ...fbChain(this.chainFbs, upper).flatMap((fb) => [
        ...this.storedDeclarations(fb),
      ]),
    ];
    return (
      fbChain(this.chainFbs, upper).some(
        (fb) => fb.name.toUpperCase() === target.toUpperCase(),
      ) ||
      held.some((d) => {
        const stored = this.storedInstance(d.type)?.name;
        return stored !== undefined && this.stores(stored, target, seen);
      })
    );
  }

  /** Whether STRUCT `name` stores an instance of a FUNCTION_BLOCK, itself or in a STRUCT. */
  holdsBlock(name: string, seen = new Set<string>()): boolean {
    const upper = name.toUpperCase();
    if (seen.has(upper)) return false;
    seen.add(upper);
    return (this.structDefinition(upper)?.fields ?? []).some((f) => {
      const stored = this.storedInstance(f.type)?.name;
      return (
        stored !== undefined &&
        (this.chainFbs.get(stored.toUpperCase()) !== undefined ||
          this.holdsBlock(stored, seen))
      );
    });
  }

  /** STRUCT `name` (of the unit or a library) that holds, through fields or arrays, an instance that needs work. */
  structHolding(name: string, seen = new Set<string>()): boolean {
    const upper = name.toUpperCase();
    if (seen.has(upper)) return false;
    seen.add(upper);
    const def = this.structDefinition(upper);
    if (typeNamed(this.ast, upper) === undefined) {
      return def?.libraryFbInit === true;
    }
    return (def?.fields ?? []).some((f) => {
      if (f.fbInitArguments) return true;
      if (f.libraryDefault && this.needs(f.libraryDefault.struct)) return true;
      const s = this.storedInstance(f.type);
      return (
        s !== undefined &&
        (this.needs(s.name) ||
          this.unrecordedWork(s.name) !== undefined ||
          this.structHolding(s.name, seen))
      );
    });
  }
}

/**
 * What compile cannot do yet although analysis accepts it (feature on): an
 * instance with FB_init work that is an output of a FUNCTION or METHOD; an
 * instance whose library FB does not record its FB_init
 * work (`library`, see {@link FbInitPlan.unrecordedWork}); and an explicit
 * SUPER.FB_init call in an FB_init.
 */
export function fbInitLoweringErrors(
  ast: CompilationUnit,
  library: LibraryFbInitLookup,
  report: FbInitReporter,
): void {
  const plan = new FbInitPlan(ast, library);
  const refuse = (decl: VarDeclaration, why: string): void => {
    report(
      `FB_init of '${decl.names[0] ?? ""}' is not supported yet: ${why}`,
      decl.sourceSpan,
    );
  };
  for (const { block, localTo } of placedBlocks(ast)) {
    if (
      block.blockType === "VAR_IN_OUT" ||
      block.blockType === "VAR_EXTERNAL"
    ) {
      continue;
    }
    for (const decl of block.declarations) {
      const stored = plan.storedInstance(decl.type);
      if (!stored) continue;
      const upper = stored.name.toUpperCase();
      // A FUNCTION's or METHOD's VAR_INPUT is a copy of the caller's instance: no start-up work
      if (localTo !== undefined && block.blockType === "VAR_INPUT") continue;
      const unrecorded = plan.unrecordedWork(upper);
      if (unrecorded !== undefined) {
        report(
          `FB_init of '${decl.names[0] ?? ""}' cannot run: ${unrecorded}; rebuild the library with this compiler and the feature fb_init`,
          decl.sourceSpan,
        );
        continue;
      }
      if (!plan.needs(upper)) continue;
      if (localTo !== undefined) {
        // An output is the caller's instance
        if (block.blockType === "VAR_OUTPUT") {
          refuse(decl, `it is a VAR_OUTPUT of ${localTo}`);
        }
        continue;
      }
      if (block.isConstant && plan.structDefinition(upper) !== undefined) {
        refuse(decl, "it is CONSTANT");
      }
    }
  }
  for (const fb of ast.functionBlocks) {
    for (const block of fb.varBlocks) {
      if (block.isStatic !== true) continue;
      for (const decl of block.declarations) {
        const stored = plan.storedInstance(decl.type)?.name;
        if (
          stored !== undefined &&
          stored.toUpperCase() !== fb.name.toUpperCase() &&
          plan.needs(stored) &&
          plan.stores(stored, fb.name)
        ) {
          refuse(decl, `'${stored}' stores an instance of '${fb.name}'`);
        }
      }
    }

    const method = ownFbInit(fb);
    if (!method) continue;
    for (const stmt of method.body) {
      walkAST(stmt, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        const call = node as FunctionCallExpression;
        if (call.functionName.toUpperCase() !== `SUPER.${FB_INIT}`) return;
        report(
          "FB_init of the base runs automatically; remove the explicit call SUPER.FB_init",
          call.sourceSpan,
        );
      });
    }
  }
}
