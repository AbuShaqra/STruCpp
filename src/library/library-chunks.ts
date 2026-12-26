// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Per-symbol chunk extraction from codegen output.
 *
 * The codegen emits chunk-boundary markers (`//@chunk:begin/end:<kind>:<NAME>`)
 * around each top-level declaration when `emitChunkMarkers` is enabled. This
 * module slices the emitted header / cpp text into per-symbol chunks and
 * extracts the cross-symbol dep graph from the AST, producing the
 * `LibraryChunk[]` array stored in a `.stlib` archive.
 *
 * The chunked representation is what enables function-level tree-shaking
 * in the consumer codegen: only chunks reachable from the user's AST get
 * emitted into the final `generated.hpp` / `generated.cpp`.
 */

import { externalCodeLines, inlineCMacros } from "../backend/c-macros.js";
import { namedBitConstant, walkAST } from "../ast-utils.js";
import { isRuntimeWord } from "./cpp-words.js";
import { libraryGlobalsFbInitName } from "../semantic/fb-init.js";
import type {
  ASTNode,
  CallResultAccessExpression,
  VariableExpression,
  CompilationUnit,
  FunctionBlockDeclaration,
  ForStatement,
  FunctionCallExpression,
  MethodDeclaration,
  PropertyDeclaration,
  TypeDeclaration,
  VarBlock,
  VarDeclaration,
} from "../frontend/ast.js";
import type {
  LibraryChunk,
  LibraryChunkDep,
  LibraryManifest,
  StlibArchive,
} from "./library-manifest.js";
import type { CompileError } from "../types.js";
import { isRuntimeLibrary } from "./runtime-library.js";
import { staticDefinitionsBlock } from "../semantic/static-variables.js";
import type { LibraryGroupOwnership } from "./library-ownership.js";
import { withYieldedFunctions } from "./yield-library.js";
import { clashRenamedName } from "./clash-renames.js";
import { STD_FUNCTIONS_LIBRARY } from "./library-manifest.js";
import { declarationNamed } from "../frontend/declaration-index.js";

type ChunkKind = LibraryChunk["kind"];

interface ChunkSlice {
  kind: ChunkKind;
  name: string;
  text: string;
  /** Position in the input stream — used for stable ordering when
   *  merging header and cpp slices that may not appear in the same
   *  sequence. */
  order: number;
}

const CHUNK_BEGIN_RX = /^\s*\/\/@chunk:begin:([a-zA-Z]+):(.+?)\s*$/;
const CHUNK_END_RX = /^\s*\/\/@chunk:end:([a-zA-Z]+):(.+?)\s*$/;

const KNOWN_KINDS: ReadonlySet<string> = new Set([
  "function",
  "functionBlock",
  "type",
  "inlineGlobal",
]);

function isChunkKind(s: string): s is ChunkKind {
  return KNOWN_KINDS.has(s);
}

/** A repeated chunk boundary marker in one emitted code stream. */
export interface DuplicateChunkMarker {
  kind: ChunkKind;
  name: string;
  /** 1-based line of the repeated begin marker in the scanned stream. */
  line: number;
}

/**
 * Slice codegen output into per-symbol chunks.
 *
 * Returns the parsed slices keyed by `<kind>:<NAME>` plus the
 * marker-stripped text and any repeated markers in this stream. The stripped
 * text equals the input minus marker lines.
 */
export function extractChunkSlices(
  code: string,
  lineEnding: string,
): {
  slices: Map<string, ChunkSlice>;
  stripped: string;
  duplicates: DuplicateChunkMarker[];
} {
  const lines = code.split(lineEnding);
  const slices = new Map<string, ChunkSlice>();
  const duplicates: DuplicateChunkMarker[] = [];
  const strippedLines: string[] = [];
  let current: {
    kind: ChunkKind;
    name: string;
    lines: string[];
    order: number;
    line: number;
  } | null = null;
  let orderCounter = 0;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex]!;
    const beginMatch = line.match(CHUNK_BEGIN_RX);
    if (beginMatch) {
      const [, kind, name] = beginMatch;
      if (kind && name && isChunkKind(kind)) {
        current = {
          kind,
          name,
          lines: [],
          order: orderCounter++,
          line: lineIndex + 1,
        };
      }
      continue;
    }

    const endMatch = line.match(CHUNK_END_RX);
    if (endMatch) {
      if (current) {
        const [, endKind, endName] = endMatch;
        if (endKind === current.kind && endName === current.name) {
          const key = `${current.kind}:${current.name}`;
          if (slices.has(key)) {
            duplicates.push({
              kind: current.kind,
              name: current.name,
              line: current.line,
            });
          }
          slices.set(key, {
            kind: current.kind,
            name: current.name,
            text: current.lines.join(lineEnding),
            order: current.order,
          });
        }
        current = null;
      }
      continue;
    }

    if (current) {
      current.lines.push(line);
    }
    strippedLines.push(line);
  }

  return {
    slices,
    stripped: strippedLines.join(lineEnding),
    duplicates,
  };
}

/**
 * Upper-cased symbol name → owning library. `variables` is for a name read as a
 * variable: never a FUNCTION, which C++ would convert to a meaningless number.
 */
interface SymbolOwnership {
  names: Map<string, string>;
  variables: Map<string, string>;
  /** The library declaring a TYPE, FUNCTION_BLOCK or interface of the name. */
  types: Map<string, string>;
  /** The global of a dependency whose C++ name (`SHR_`) differs from its chunk's. */
  cppGlobals: Map<string, { library: string; name: string }>;
}

/**
 * Upper-cased names a chunk's code uses. `variables`: read as a variable.
 * `addresses`: of those, the operands of ADR, which a FUNCTION can be.
 */
interface References {
  names: Set<string>;
  variables: Set<string>;
  addresses: Set<string>;
  /** Names used as a type. */
  types: Set<string>;
}

/**
 * Build a symbol-name → owning-library map from the archive's own AST
 * plus the manifest of each declared dependency. The map drives dep
 * edge construction: a reference resolves to either the same library
 * (`{library: "this", name}`), a declared dep, or nothing (unresolved
 * symbol — silently dropped from deps; it's either a built-in or a
 * compiler-injected helper neither of which needs tree-shaking).
 */
function buildSymbolOwnership(
  ast: CompilationUnit,
  ownLibraryName: string,
  /** In the order a name resolves. */
  dependencies: readonly StlibArchive[],
): SymbolOwnership {
  const ownership: SymbolOwnership = {
    names: new Map(),
    variables: new Map(),
    types: new Map(),
    cppGlobals: new Map(),
  };
  const own = (name: string): void => setOwner(ownership, name, ownLibraryName);
  const ownType = (name: string): void => {
    ownership.names.set(name.toUpperCase(), ownLibraryName);
    ownership.types.set(name.toUpperCase(), ownLibraryName);
  };

  // Dependencies: every exported symbol from each declared dep, before the
  // own declarations, so one of the library's own (OSCAT's DAY_OF_WEEK) wins.
  // Reversed, as the last one set wins
  for (const dep of [...dependencies].reverse()) {
    const depName = dep.manifest.name;
    populateManifestSymbols(dep.manifest, depName, ownership);
    recordCppGlobals(dep, ownership);
    // Inline globals declared by a dependency live in its chunks.
    // Phase 4+ will read these from `chunks`; for now we don't see
    // them in the manifest, so cross-library global references stay
    // unresolved (they show up as no dep edge — harmless: the
    // consumer's symbol→chunk index covers the gap from chunk names).
    if (dep.chunks) {
      for (const chunk of dep.chunks) {
        if (chunk.kind === "function") {
          ownership.names.set(chunk.name.toUpperCase(), depName);
        } else if (chunk.kind === "type") {
          // A type name read as a value is no storage of its own (an enum
          // member of the name keeps its enum's library)
          ownership.names.set(chunk.name.toUpperCase(), depName);
          ownership.types.set(chunk.name.toUpperCase(), depName);
        } else {
          setOwner(ownership, chunk.name, depName);
          if (chunk.kind === "functionBlock") {
            ownership.types.set(chunk.name.toUpperCase(), depName);
          }
        }
      }
    }
  }

  // Own AST: every top-level decl is owned by this library
  // The __SYSTEM types (any-inputs.ts) are the runtime's: no chunk, no edge
  for (const t of ast.types.filter((d) => d.systemType !== true))
    ownType(t.name);
  // An interface a dependency's archive gave this compile is the dependency's
  for (const i of ast.interfaces.filter((d) => d.library === undefined))
    ownType(i.name);
  for (const fb of ast.functionBlocks) ownType(fb.name);
  for (const fn of ast.functions) {
    ownership.names.set(fn.name.toUpperCase(), ownLibraryName);
    ownership.variables.delete(fn.name.toUpperCase());
  }
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        own(name);
      }
    }
  }

  // Programs (rare in libraries but defensive — they're emitted as `Program_<NAME>`)
  for (const p of ast.programs) {
    own(`PROGRAM_${p.name}`);
  }

  return ownership;
}

/** Record `library` as the owner of `name`, which is no FUNCTION's. */
function setOwner(
  ownership: SymbolOwnership,
  name: string,
  library: string,
): void {
  ownership.names.set(name.toUpperCase(), library);
  ownership.variables.set(name.toUpperCase(), library);
}

function recordCppGlobals(dep: StlibArchive, ownership: SymbolOwnership): void {
  const chunks = new Set(
    (dep.chunks ?? [])
      .filter((c) => c.kind === "inlineGlobal")
      .map((c) => c.name.toUpperCase()),
  );
  for (const { name, cppName } of dep.manifest.globals ?? []) {
    const emitted = cppName?.toUpperCase();
    if (emitted === undefined || chunks.has(emitted)) continue;
    if (chunks.has(name.toUpperCase())) {
      ownership.cppGlobals.set(emitted, { library: dep.manifest.name, name });
    }
  }
}

function populateManifestSymbols(
  manifest: LibraryManifest,
  libraryName: string,
  ownership: SymbolOwnership,
): void {
  for (const fn of manifest.functions) {
    ownership.names.set(fn.name.toUpperCase(), libraryName);
  }
  for (const entry of [
    ...manifest.functionBlocks,
    ...manifest.types,
    ...(manifest.interfaces ?? []),
  ]) {
    setOwner(ownership, entry.name, libraryName);
    ownership.types.set(entry.name.toUpperCase(), libraryName);
  }
  // A global's chunk has its C++ name: one declared under another is known here
  for (const { name, cppName } of manifest.globals ?? []) {
    if (cppName !== undefined && !ownership.names.has(name.toUpperCase())) {
      setOwner(ownership, name, libraryName);
    }
  }
  // A TYPE owns its names as types only: a value of the same name elsewhere
  // (an enum member) keeps its own library
  for (const entry of [...manifest.types, ...(manifest.interfaces ?? [])]) {
    ownership.variables.delete(entry.name.toUpperCase());
  }
}

/**
 * Walk an AST subtree, collecting every uppercase symbol name it
 * references. Recognises every kind of cross-symbol reference the
 * codegen relies on:
 *
 *   - `FunctionCallExpression.functionName` — call sites
 *   - `VariableExpression.name` — variable & inline-global reads
 *     (`MATH.PI2` shows up as a VariableExpression with name="MATH"
 *     and fieldAccess=["PI2"])
 *   - `TypeReference.name` / `elementTypeName` — type uses, array
 *     element types
 *   - `FunctionBlockDeclaration.extends` / `.implements` — FB
 *     inheritance and interface implementation
 *   - `InterfaceDeclaration.extends` — interface inheritance
 */
/** The library's and its dependencies' enumerations: member owners and each type's members. */
interface EnumIndex {
  /** Upper-cased member name -> its owning enum type's upper-cased name (one owner). */
  ownerOf: ReadonlyMap<string, string>;
  /** Upper-cased enum type name -> its upper-cased member names. */
  membersOf: ReadonlyMap<string, ReadonlySet<string>>;
  /** Upper-cased names of the library's own ones. */
  own?: ReadonlySet<string>;
}

const NO_ENUMS: EnumIndex = { ownerOf: new Map(), membersOf: new Map() };

function collectReferencedNames(
  node: ASTNode,
  out: References,
  /** Upper-cased names the code at `node` declares itself. */
  locals: Scope = EMPTY_SCOPE,
  /** Whether an upper-cased type name is a FUNCTION_BLOCK. */
  isBlock: (upper: string) => boolean = () => false,
  /** Upper-cased names of library or unit enum members -> their enum type's name. */
  enumMembers: EnumIndex = NO_ENUMS,
): void {
  /** `w.C_BIT` reads the constant. */
  const addNamedBit = (
    access: VariableExpression | CallResultAccessExpression,
  ): void => {
    const upper = namedBitConstant(access)?.toUpperCase();
    if (upper !== undefined && !locals.reads.has(upper)) {
      out.variables.add(upper);
    }
  };
  walkAST(node, (n) => {
    // A METHOD, accessor or ACTION adds its own locals to its block's members
    if (n !== node) {
      const inner = nestedScopeLocals(n, isBlock);
      if (inner !== undefined) {
        collectReferencedNames(
          n,
          out,
          {
            reads: new Set([...locals.reads, ...inner.reads]),
            // A local the nested body declares hides an outer instance of its name
            instances: new Set([
              ...[...locals.instances].filter((x) => !inner.reads.has(x)),
              ...inner.instances,
            ]),
          },
          isBlock,
          enumMembers,
        );
        return false;
      }
    }
    switch (n.kind) {
      case "FunctionCallExpression": {
        // An FB instance the code declares (`inst(i := 1)`) is no library's;
        // a call of any other local's name is the library FUNCTION's
        const call = n as FunctionCallExpression;
        const upper = call.functionName.toUpperCase();
        const operand = call.arguments[0]?.value;
        if (upper === "ADR" && operand?.kind === "VariableExpression") {
          const named = operand.name.toUpperCase();
          if (!locals.reads.has(named)) out.addresses.add(named);
        }
        if (upper.includes(".")) {
          const root = upper.split(".")[0]!;
          if (
            call.globalDot !== undefined ||
            (!locals.reads.has(root) && !locals.instances.has(root))
          ) {
            // A qualified-only list's variable is declared by its long name
            out.variables.add(root).add(listedGlobalName(root, call));
          }
        } else if (
          call.globalDot !== undefined ||
          !locals.instances.has(upper)
        ) {
          out.names.add(upper);
        }
        break;
      }
      case "MethodCallExpression": {
        // method call on an FB / interface: object resolution covers
        // the type via its own VariableExpression child; the method
        // name doesn't need its own dep (methods live with the FB).
        break;
      }
      case "VariableExpression": {
        const ve = n as VariableExpression;
        const upper = ve.name.toUpperCase();
        // The operand of SIZEOF(T) names a type
        if (ve.namesType === true) {
          out.types.add(upper);
          break;
        }
        // A local or member hides a library's declaration of its name; a bare
        // enumeration member is that enum's value, no storage of its own
        const bare =
          !ve.isDereference &&
          ve.fieldAccess.length === 0 &&
          ve.subscripts.length === 0 &&
          (ve.accessChain?.length ?? 0) === 0;
        // `.gx` is the global, whatever local has its name
        if (ve.globalDot !== undefined || !locals.reads.has(upper)) {
          const steps =
            ve.accessChain ??
            ve.fieldAccess.map((name) => ({ kind: "field" as const, name }));
          const step = steps.length === 1 ? steps[0] : undefined;
          // `EA#LA` or `EA.LA`: the enumeration's chunk declares the value
          const enumValue =
            !bare &&
            step?.kind === "field" &&
            ve.libraryGlobal !== true &&
            enumMembers.membersOf.get(upper)?.has(step.name.toUpperCase()) ===
              true;
          if (enumValue) out.types.add(upper);
          if (
            enumValue &&
            (ve.typedLiteral === true || enumMembers.own?.has(upper) === true)
          ) {
            // No global of a dependency's that has the name of the TYPE
          } else if (
            bare &&
            enumMembers.ownerOf.has(upper) &&
            ve.libraryGlobal !== true
          ) {
            const owner = enumMembers.ownerOf.get(upper);
            if (owner !== undefined) out.types.add(owner);
          } else {
            out.variables.add(upper).add(listedGlobalName(upper, ve));
          }
        }
        addNamedBit(ve);
        break;
      }
      case "CallResultAccessExpression":
        addNamedBit(n as CallResultAccessExpression);
        break;
      case "VarBlock": {
        const block = n as VarBlock;
        if (block.blockType !== "VAR_EXTERNAL") break;
        // Named by it, a value of an enumeration does not hide the global
        for (const name of block.declarations.flatMap((d) => d.names)) {
          out.variables.add(name.toUpperCase());
        }
        break;
      }
      case "ForStatement": {
        const upper = (n as ForStatement).controlVariable.toUpperCase();
        if (!locals.reads.has(upper)) out.variables.add(upper);
        break;
      }
      case "TypeReference": {
        const tr = n as unknown as { name: string; elementTypeName?: string };
        out.types.add(tr.name.toUpperCase());
        if (tr.elementTypeName) {
          out.types.add(tr.elementTypeName.toUpperCase());
        }
        // An ARRAY[*] (`__VLA_1D_PINT`) uses its element type.
        const vla = /^__VLA_\d+D_(.+)$/i.exec(tr.name);
        if (vla !== null) out.types.add(vla[1]!.toUpperCase());
        break;
      }
      case "FunctionBlockDeclaration": {
        const fbd = n as unknown as { extends?: string; implements?: string[] };
        if (fbd.extends) out.types.add(fbd.extends.toUpperCase());
        if (fbd.implements) {
          for (const iface of fbd.implements) {
            out.types.add(iface.toUpperCase());
          }
        }
        break;
      }
      case "InterfaceDeclaration": {
        const id = n as unknown as { extends?: string[] };
        if (id.extends) {
          for (const base of id.extends) {
            out.types.add(base.toUpperCase());
          }
        }
        break;
      }
    }
    return true;
  });
}

/**
 * Upper-cased names a body declares itself. `reads`: its variables, the
 * properties of its block and the result variable of its METHOD or property,
 * each of which a bare read resolves to, not to a library's declaration of
 * the name. `instances`: those of its variables that are FUNCTION_BLOCK
 * instances (or arrays of them), which a call by name invokes; a call of any
 * other variable's name is still the FUNCTION's. A block's METHOD name hides
 * nothing: a bare read of it is the global's.
 */
interface Scope {
  reads: ReadonlySet<string>;
  instances: ReadonlySet<string>;
}

const EMPTY_SCOPE: Scope = { reads: new Set(), instances: new Set() };

/** `blocks`' declarations, but VAR_EXTERNAL (a global's own name). */
function ownDeclarations(
  blocks: readonly VarBlock[] | undefined,
): VarDeclaration[] {
  return (blocks ?? [])
    .filter((b) => b.blockType !== "VAR_EXTERNAL")
    .flatMap((b) => b.declarations);
}

/** The scope `blocks` declare, plus `extra` read-hiding names. */
function scopeOf(
  blocks: readonly VarBlock[] | undefined,
  isBlock: (upper: string) => boolean,
  extra: readonly string[] = [],
): Scope {
  const reads = new Set(extra.map((n) => n.toUpperCase()));
  const instances = new Set<string>();
  for (const d of ownDeclarations(blocks)) {
    const instance =
      isBlock(d.type.name.toUpperCase()) ||
      (d.type.elementTypeName !== undefined &&
        isBlock(d.type.elementTypeName.toUpperCase()));
    for (const n of d.names) {
      reads.add(n.toUpperCase());
      if (instance) instances.add(n.toUpperCase());
    }
  }
  return { reads, instances };
}

/**
 * The locals a METHOD, property or ACTION inside a block adds to the block's
 * members, or undefined for any other node.
 */
function nestedScopeLocals(
  n: ASTNode,
  isBlock: (upper: string) => boolean,
): Scope | undefined {
  switch (n.kind) {
    case "MethodDeclaration": {
      const m = n as unknown as MethodDeclaration;
      // The method's name is its result variable, in its own body only
      return scopeOf(m.varBlocks, isBlock, [m.name]);
    }
    case "PropertyDeclaration": {
      const p = n as unknown as PropertyDeclaration;
      return scopeOf(
        [...(p.getterVarBlocks ?? []), ...(p.setterVarBlocks ?? [])],
        isBlock,
        [p.name],
      );
    }
    case "ActionDeclaration":
      return EMPTY_SCOPE;
    default:
      return undefined;
  }
}

/**
 * The scope of block `fb`'s members and of each base it inherits, from this
 * library's AST or a dependency's manifest: its variables (not VAR_EXTERNAL)
 * and properties.
 */
function blockMemberScope(
  fb: FunctionBlockDeclaration,
  ast: CompilationUnit,
  dependencies: readonly StlibArchive[],
  isBlock: (upper: string) => boolean,
): Scope {
  const reads = new Set<string>();
  const instances = new Set<string>();
  const add = (s: Scope): void => {
    for (const n of s.reads) reads.add(n);
    for (const n of s.instances) instances.add(n);
  };
  const seen = new Set<string>();
  let own: FunctionBlockDeclaration | undefined = fb;
  let base: string | undefined;
  while (own !== undefined) {
    seen.add(own.name.toUpperCase());
    add(
      scopeOf(
        own.varBlocks,
        isBlock,
        own.properties.map((p) => p.name),
      ),
    );
    base = own.extends?.toUpperCase();
    own =
      base === undefined || seen.has(base)
        ? undefined
        : declarationNamed(ast.functionBlocks, base);
  }
  // The rest of the chain is a dependency's
  while (base !== undefined && !seen.has(base)) {
    seen.add(base);
    let entry: LibraryManifest["functionBlocks"][number] | undefined;
    for (const dep of dependencies) {
      const { functionBlocks } = dep.manifest;
      const cppName = base;
      entry =
        declarationNamed(functionBlocks, base) ??
        functionBlocks.find((f) => f.cppName?.toUpperCase() === cppName);
      if (entry !== undefined) break;
    }
    if (entry === undefined) break;
    for (const m of [
      ...entry.inputs,
      ...entry.outputs,
      ...entry.inouts,
      ...(entry.locals ?? []),
    ]) {
      reads.add(m.name.toUpperCase());
      if (isBlock(m.type.toUpperCase())) instances.add(m.name.toUpperCase());
    }
    for (const p of entry.properties ?? []) reads.add(p.name.toUpperCase());
    base = entry.extends?.toUpperCase();
  }
  return { reads, instances };
}

/**
 * What the fields STRUCT `type` inherits name: its C++ repeats them, and the AST
 * walk skips them. The names of this library's bases go into `referenced`. A
 * base in another library gives its chunk's own deps (returned): its names mean
 * what they mean in that library, whatever another dependency declares.
 */
function collectInheritedReferences(
  type: TypeDeclaration,
  ast: CompilationUnit,
  ownership: SymbolOwnership,
  dependencies: readonly StlibArchive[],
  referenced: References,
  enumMembers: EnumIndex,
): readonly LibraryChunkDep[] {
  const seen = new Set([type]);
  let current = type;
  while (current.extends !== undefined) {
    const name = current.extends.name.toUpperCase();
    const base = declarationNamed(ast.types, name);
    if (base === undefined) {
      const library = ownership.types.get(name) ?? ownership.names.get(name);
      const archive = dependencies.find((d) => d.manifest.name === library);
      const chunk = archive?.chunks?.find((c) => c.name.toUpperCase() === name);
      return chunk?.deps ?? [];
    }
    if (seen.has(base)) break;
    seen.add(base);
    collectReferencedNames(
      base as unknown as ASTNode,
      referenced,
      EMPTY_SCOPE,
      () => false,
      enumMembers,
    );
    current = base;
  }
  return [];
}

/** What {@link computeChunkDeps} asks of the whole unit and its dependencies, built once per compile. */
interface ChunkDepIndex {
  isBlock: (upper: string) => boolean;
  enumMembers: EnumIndex;
  /** The chunk kinds each `LIBRARY:NAME` has. */
  chunkKinds: ReadonlyMap<string, ReadonlySet<LibraryChunk["kind"]>>;
  /** The first declaration of each name, as written. */
  functions: ReadonlyMap<string, CompilationUnit["functions"][0]>;
  functionBlocks: ReadonlyMap<string, CompilationUnit["functionBlocks"][0]>;
  types: ReadonlyMap<string, TypeDeclaration>;
  interfaces: ReadonlyMap<string, CompilationUnit["interfaces"][0]>;
  /** The global declarations of each name. */
  globals: ReadonlyMap<string, readonly VarDeclaration[]>;
}

function firstByName<T extends { name: string }>(
  list: readonly T[],
): Map<string, T> {
  const out = new Map<string, T>();
  for (const d of list) if (!out.has(d.name)) out.set(d.name, d);
  return out;
}

function chunkDepIndex(
  ast: CompilationUnit,
  ownership: SymbolOwnership,
  dependencies: readonly StlibArchive[],
): ChunkDepIndex {
  const blocks = new Set([
    ...ast.functionBlocks.map((f) => f.name.toUpperCase()),
    ...dependencies.flatMap((d) =>
      d.manifest.functionBlocks.flatMap((f) =>
        [f.name, f.cppName ?? f.name].map((n) => n.toUpperCase()),
      ),
    ),
  ]);
  const isBlock = (upper: string): boolean => blocks.has(upper);
  const enumOwnerOf = new Map<string, string>();
  const enumMembersOf = new Map<string, Set<string>>();
  for (const t of ast.types) {
    if (t.definition.kind !== "EnumDefinition") continue;
    const members = new Set(
      t.definition.members.map((m) => m.name.toUpperCase()),
    );
    enumMembersOf.set(t.name.toUpperCase(), members);
    if (t.qualifiedOnly !== true) {
      for (const m of members) enumOwnerOf.set(m, t.name.toUpperCase());
    }
  }
  const own = new Set(enumMembersOf.keys());
  // A name this library declares shadows a dependency's enum member
  const ownDeclared = new Set<string>();
  for (const d of [
    ...ast.types,
    ...ast.functionBlocks,
    ...ast.functions,
    ...ast.interfaces,
    ...ast.programs,
  ]) {
    ownDeclared.add(d.name.toUpperCase());
  }
  for (const b of ast.globalVarBlocks) {
    for (const d of b.declarations) {
      for (const n of d.names) ownDeclared.add(n.toUpperCase());
    }
  }
  for (const d of dependencies) {
    for (const t of d.manifest.types) {
      if (t.kind !== "enum") continue;
      const typeUpper = t.name.toUpperCase();
      const members = new Set(
        (t.members ?? []).map((m) => m.name.toUpperCase()),
      );
      for (const name of [typeUpper, t.cppName?.toUpperCase() ?? typeUpper]) {
        if (!enumMembersOf.has(name)) enumMembersOf.set(name, members);
      }
      if (t.qualifiedOnly === true) continue;
      for (const upper of members) {
        if (!ownDeclared.has(upper) && !enumOwnerOf.has(upper)) {
          enumOwnerOf.set(upper, typeUpper);
        }
      }
    }
  }
  // `ALIAS.v` and `ALIAS#v`: the C++ names the alias
  const aliasBases = new Map<string, string>();
  for (const t of ast.types) {
    const def = t.definition;
    if (
      def.kind !== "TypeReference" ||
      (def.referenceKind ?? "none") !== "none" ||
      def.arrayDimensions !== undefined
    ) {
      continue;
    }
    aliasBases.set(t.name.toUpperCase(), def.name.toUpperCase());
  }
  const ownAliases = [...aliasBases.keys()];
  for (const t of dependencies.flatMap((d) => d.manifest.types)) {
    if (t.kind !== "alias" || typeof t.baseType !== "string") continue;
    for (const name of [t.name, t.cppName ?? t.name]) {
      const upper = name.toUpperCase();
      if (!aliasBases.has(upper)) {
        aliasBases.set(upper, t.baseType.toUpperCase());
      }
    }
  }
  for (const alias of aliasBases.keys()) {
    let name: string | undefined = alias;
    const seen = new Set<string>();
    while (name !== undefined && !enumMembersOf.has(name) && !seen.has(name)) {
      seen.add(name);
      name = aliasBases.get(name);
    }
    const members = name === undefined ? undefined : enumMembersOf.get(name);
    if (members !== undefined) enumMembersOf.set(alias, members);
  }
  for (const alias of ownAliases) {
    if (enumMembersOf.has(alias)) own.add(alias);
  }
  const enumMembers: EnumIndex = {
    ownerOf: enumOwnerOf,
    membersOf: enumMembersOf,
    own,
  };

  // The kinds of the chunks that `library:name` names: a library may have a
  // TYPE/FB and an inline global of one name, and a dep must say which it
  // means when both exist.
  const chunkKinds = new Map<string, Set<LibraryChunk["kind"]>>();
  const recordKind = (
    library: string | undefined,
    member: string,
    kind: LibraryChunk["kind"],
  ): void => {
    if (library === undefined) return;
    const key = `${library.toUpperCase()}:${member.toUpperCase()}`;
    const kinds = chunkKinds.get(key) ?? new Set<LibraryChunk["kind"]>();
    kinds.add(kind);
    chunkKinds.set(key, kinds);
  };
  const typeOwner = (member: string): string | undefined =>
    ownership.types.get(member.toUpperCase()) ??
    ownership.names.get(member.toUpperCase());
  for (const t of ast.types) recordKind(typeOwner(t.name), t.name, "type");
  for (const t of ast.referenceArrayAliases ?? []) {
    recordKind(typeOwner(t.name), t.name, "type");
  }
  for (const itf of ast.interfaces) {
    if (itf.library === undefined) {
      recordKind(typeOwner(itf.name), itf.name, "type");
    }
  }
  for (const fb of ast.functionBlocks) {
    recordKind(typeOwner(fb.name), fb.name, "functionBlock");
  }
  for (const fn of ast.functions) {
    recordKind(ownership.names.get(fn.name.toUpperCase()), fn.name, "function");
  }
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (const member of decl.names) {
        recordKind(
          ownership.variables.get(member.toUpperCase()) ??
            ownership.names.get(member.toUpperCase()),
          member,
          "inlineGlobal",
        );
      }
    }
  }
  for (const dep of dependencies) {
    for (const chunk of dep.chunks ?? []) {
      recordKind(dep.manifest.name, chunk.name, chunk.kind);
    }
  }
  const globals = new Map<string, VarDeclaration[]>();
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (const n of new Set(decl.names)) {
        const list = globals.get(n) ?? [];
        list.push(decl);
        globals.set(n, list);
      }
    }
  }
  return {
    isBlock,
    enumMembers,
    chunkKinds,
    functions: firstByName(ast.functions),
    functionBlocks: firstByName(ast.functionBlocks),
    types: firstByName(ast.types),
    interfaces: firstByName(ast.interfaces),
    globals,
  };
}

/** The name a global is declared by, where `.gx` or `LA.gx` past a local was given its list's: `LA__GX`. */
function listedGlobalName(
  upper: string,
  use: Pick<VariableExpression, "globalList">,
): string {
  const prefix = `${use.globalList?.toUpperCase()}__`;
  return use.globalList !== undefined && upper.startsWith(prefix)
    ? upper.slice(prefix.length)
    : upper;
}

/**
 * The upper-case types that `code` surely names, where the ST may not: the cast
 * of an argument to its parameter's type, a call's structured default. A type
 * by its wrapper (`IEC_X`), in a cast, or by a C++ name no member has (`X__NS`).
 */
function typesNamedInCpp(
  code: string,
  ownership: SymbolOwnership,
  /** The chunk's own name, which is left out. */
  own: string,
): Set<string> {
  const names = new Set<string>();
  for (const [, cast, word] of code.matchAll(
    /"(?:\\.|[^"\\])*"|\/\/.*|static_cast<(\w+)>|\b([A-Za-z_]\w*)\b/g,
  )) {
    const written = cast ?? word;
    if (written === undefined || isRuntimeWord(written)) continue;
    const named = written.toUpperCase();
    const type = named.startsWith("IEC_") ? named.slice(4) : named;
    if (cast === undefined && type === named && !type.includes("__")) continue;
    if (ownership.types.has(type)) names.add(type);
  }
  names.delete(own.toUpperCase());
  return names;
}

/**
 * Compute the dep graph edges for a single chunk by walking the AST
 * node that produced it and resolving each referenced name through
 * the symbol-ownership map.
 */
function computeChunkDeps(
  kind: ChunkKind,
  name: string,
  ast: CompilationUnit,
  ownership: SymbolOwnership,
  index: ChunkDepIndex,
  /** For the library's global FB_init function (libraryGlobalsFbInitName): the globals it runs. */
  fbInitGlobals?: ReadonlySet<string>,
  dependencies: readonly StlibArchive[] = [],
  /** The chunk's C++. */
  code = "",
): LibraryChunkDep[] {
  const referenced: References = {
    names: new Set(),
    variables: new Set(),
    addresses: new Set(),
    types: typesNamedInCpp(code, ownership, name),
  };
  let inherited: readonly LibraryChunkDep[] = [];
  const { isBlock, enumMembers, chunkKinds } = index;

  // The library's global FB_init function: its globals and what their FB_init reads
  if (fbInitGlobals !== undefined) {
    for (const block of ast.globalVarBlocks) {
      for (const decl of block.declarations) {
        if (!decl.names.some((n) => fbInitGlobals.has(n.toUpperCase()))) {
          continue;
        }
        for (const n of decl.names) referenced.names.add(n.toUpperCase());
        collectReferencedNames(decl as unknown as ASTNode, referenced);
      }
    }
  }

  switch (kind) {
    case "function": {
      const fn = index.functions.get(name);
      if (fn) {
        collectReferencedNames(
          fn as unknown as ASTNode,
          referenced,
          scopeOf(fn.varBlocks, isBlock),
          isBlock,
          enumMembers,
        );
      }
      break;
    }
    case "functionBlock": {
      const fb = index.functionBlocks.get(name);
      if (fb !== undefined) {
        collectReferencedNames(
          fb as unknown as ASTNode,
          referenced,
          blockMemberScope(fb, ast, dependencies, isBlock),
          isBlock,
          enumMembers,
        );
        for (const global of fb.globalAliases ?? []) {
          referenced.variables.add(global.name.toUpperCase());
        }
      } else {
        const prog = ast.programs.find((p) => `Program_${p.name}` === name);
        if (prog !== undefined) {
          collectReferencedNames(
            prog as unknown as ASTNode,
            referenced,
            scopeOf(prog.varBlocks, isBlock),
            isBlock,
            enumMembers,
          );
        }
      }
      break;
    }
    case "type": {
      const t = index.types.get(name);
      if (t) {
        collectReferencedNames(
          t as unknown as ASTNode,
          referenced,
          EMPTY_SCOPE,
          isBlock,
          enumMembers,
        );
        inherited = collectInheritedReferences(
          t,
          ast,
          ownership,
          dependencies,
          referenced,
          enumMembers,
        );
      } else {
        const iface = index.interfaces.get(name);
        if (iface)
          collectReferencedNames(
            iface as unknown as ASTNode,
            referenced,
            EMPTY_SCOPE,
            isBlock,
            enumMembers,
          );
      }
      break;
    }
    case "inlineGlobal": {
      // Globals don't have a single wrapping AST node — walk the
      // matching declaration's type + initial-value expression.
      for (const decl of index.globals.get(name) ?? []) {
        collectReferencedNames(
          decl.type as unknown as ASTNode,
          referenced,
          EMPTY_SCOPE,
          isBlock,
          enumMembers,
        );
        if (decl.initialValue) {
          collectReferencedNames(
            decl.initialValue as unknown as ASTNode,
            referenced,
            EMPTY_SCOPE,
            isBlock,
            enumMembers,
          );
        }
      }
      break;
    }
  }

  // A chunk never depends on itself
  referenced.names.delete(name.toUpperCase());
  referenced.variables.delete(name.toUpperCase());
  referenced.addresses.delete(name.toUpperCase());

  const depKind = (
    library: string,
    depName: string,
    category: "type" | "call" | "value" | "address",
  ): LibraryChunk["kind"] | undefined => {
    const kinds = chunkKinds.get(
      `${library.toUpperCase()}:${depName.toUpperCase()}`,
    );
    if (kinds === undefined || kinds.size <= 1) return undefined;
    const order: LibraryChunk["kind"][] =
      category === "type"
        ? ["type", "functionBlock", "function", "inlineGlobal"]
        : category === "call"
          ? ["inlineGlobal", "function", "functionBlock", "type"]
          : category === "value"
            ? ["inlineGlobal", "type", "functionBlock", "function"]
            : ["function", "inlineGlobal", "functionBlock", "type"];
    return order.find((kind) => kinds.has(kind));
  };

  // Map referenced names → (library, name, kind?) deps.  Names with no known
  // owner are intentionally dropped: they're either compiler built-ins,
  // helper functions the codegen injects (which always link), or
  // user-defined names that don't exist in any library (an error the
  // semantic phase already caught).
  const deps: LibraryChunkDep[] = [];
  let written: ReadonlySet<string> | undefined;
  const writtenInCpp = (): ReadonlySet<string> =>
    (written ??= new Set(
      [...code.matchAll(/\b[A-Za-z_]\w*__\w+/g)].map(([n]) => n.toUpperCase()),
    ));
  const add = (
    library: string | undefined,
    declared: string,
    kind?: LibraryChunk["kind"],
    /** The code writes the C++ name itself: `X__LIB` in it is another name. */
    asEmitted = false,
  ): void => {
    if (
      library === undefined ||
      dependencies.some(
        (d) => d.manifest.name === library && isRuntimeLibrary(d),
      )
    ) {
      return;
    }
    // The C++ names it `X__LIB` where another use of it needs a name of its own
    const beside = clashRenamedName(declared, library);
    const depName =
      !asEmitted && writtenInCpp().has(beside) ? beside : declared;
    if (
      !deps.some(
        (d) =>
          d.library === library &&
          d.name === depName &&
          (d.kind ?? "") === (kind ?? ""),
      )
    ) {
      deps.push({
        library,
        name: depName,
        ...(kind !== undefined ? { kind } : {}),
      });
    }
  };
  for (const n of referenced.types) {
    const library = ownership.types.get(n) ?? ownership.names.get(n);
    add(
      library,
      n,
      library === undefined ? undefined : depKind(library, n, "type"),
    );
  }
  const addNamed = (
    n: string,
    known: string | undefined,
    use: "call" | "value",
  ): void => {
    const global =
      known === undefined ? ownership.cppGlobals.get(n) : undefined;
    const library = known ?? global?.library;
    const name = global?.name ?? n;
    add(
      library,
      name,
      library === undefined ? undefined : depKind(library, name, use),
      global !== undefined &&
        n !== clashRenamedName(global.name, global.library),
    );
  };
  /** Whether `n` calls the runtime's function beside a block or type of a library emitted as `MAX__L`. */
  const callsRuntime = (n: string, library: string | undefined): boolean => {
    const m = dependencies.find((d) => d.manifest.name === library)?.manifest;
    const named = (e: { name: string }): boolean => e.name.toUpperCase() === n;
    if (
      m === undefined ||
      ast.functions.some(named) ||
      dependencies.some(
        (d) =>
          d.manifest.name !== STD_FUNCTIONS_LIBRARY &&
          d.manifest.functions.some(named),
      )
    ) {
      return false;
    }
    const cpp = [...m.functionBlocks, ...m.types, ...(m.interfaces ?? [])].find(
      named,
    )?.cppName;
    return cpp !== undefined && !writtenInCpp().has(cpp.toUpperCase());
  };
  for (const n of referenced.names) {
    const library = ownership.names.get(n);
    if (!callsRuntime(n, library)) addNamed(n, library, "call");
  }
  for (const n of referenced.variables) {
    addNamed(n, ownership.variables.get(n), "value");
  }
  for (const n of referenced.addresses) {
    const library = ownership.variables.get(n) ?? ownership.names.get(n);
    add(
      library,
      n,
      library === undefined ? undefined : depKind(library, n, "address"),
    );
  }
  for (const dep of inherited) add(dep.library, dep.name, dep.kind);
  // Stable ordering so two builds of the same library produce
  // byte-identical archives.
  deps.sort((a, b) => {
    if (a.library !== b.library) return a.library < b.library ? -1 : 1;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    const ak = a.kind ?? "";
    const bk = b.kind ?? "";
    return ak < bk ? -1 : ak > bk ? 1 : 0;
  });
  return deps;
}

/**
 * Build the full chunk list for a compiled library.
 *
 * Combines header-side and cpp-side chunk slices (an FB produces both;
 * a type produces only a header chunk; an inline global same) and
 * computes dep edges per chunk. The chunk ordering follows the
 * header-slice declaration order, with cpp-only chunks (none today,
 * defensive) tacked on after.
 */
export function buildChunks(
  headerCode: string,
  cppCode: string,
  lineEnding: string,
  ast: CompilationUnit,
  ownLibraryName: string,
  dependencies: StlibArchive[],
  /** The upper-case globals whose FB_init the library's global FB_init function runs. */
  fbInitGlobals?: ReadonlySet<string>,
): { chunks: LibraryChunk[]; cleanHeader: string; cleanCpp: string } {
  const headerExtraction = extractChunkSlices(headerCode, lineEnding);
  const cppExtraction = extractChunkSlices(cppCode, lineEnding);

  // In the order a name resolves: the first user library declaring it, then a
  // bundled one, without the bundled FUNCTIONs that give way to another library's
  const loaded = withYieldedFunctions(dependencies);
  const ranked = [
    ...loaded.filter((d) => !d.manifest.isBuiltin),
    ...loaded.filter((d) => d.manifest.isBuiltin),
  ];
  const ownership = buildSymbolOwnership(ast, ownLibraryName, ranked);
  const index = chunkDepIndex(ast, ownership, ranked);

  // Canonical chunk order: header order first, then any cpp-only
  // chunks (the legacy emit has none, but the rule is defined).
  const seenKeys = new Set<string>();
  const orderedKeys: string[] = [];

  const headerByOrder = [...headerExtraction.slices.values()].sort(
    (a, b) => a.order - b.order,
  );
  for (const slice of headerByOrder) {
    const key = `${slice.kind}:${slice.name}`;
    orderedKeys.push(key);
    seenKeys.add(key);
  }

  const cppByOrder = [...cppExtraction.slices.values()].sort(
    (a, b) => a.order - b.order,
  );
  for (const slice of cppByOrder) {
    const key = `${slice.kind}:${slice.name}`;
    if (!seenKeys.has(key)) {
      orderedKeys.push(key);
      seenKeys.add(key);
    }
  }

  const inline = externalCodeLines(ast);
  const chunks: LibraryChunk[] = [];
  for (const key of orderedKeys) {
    const headerSlice = headerExtraction.slices.get(key);
    const cppSlice = cppExtraction.slices.get(key);
    const slice = headerSlice ?? cppSlice!;
    const macros = inlineCMacros(cppSlice?.text ?? "", inline);
    chunks.push({
      name: slice.name,
      kind: slice.kind,
      header: headerSlice?.text ?? "",
      cpp: cppSlice?.text ?? "",
      ...(macros.length > 0 ? { inlineMacros: macros } : {}),
      deps: computeChunkDeps(
        slice.kind,
        slice.name,
        ast,
        ownership,
        index,
        slice.name === libraryGlobalsFbInitName(ownLibraryName)
          ? fbInitGlobals
          : undefined,
        ranked,
        `${headerSlice?.text ?? ""}\n${cppSlice?.text ?? ""}`,
      ),
    });
  }

  linkStaticDefinitions(chunks, ownLibraryName);
  return {
    chunks,
    cleanHeader: headerExtraction.stripped,
    cleanCpp: cppExtraction.stripped,
  };
}

/**
 * A chunk of a block's VAR_STAT definitions and the block's own need each
 * other: whichever is reached brings the other.
 */
function linkStaticDefinitions(chunks: LibraryChunk[], library: string): void {
  for (const chunk of chunks) {
    const name =
      chunk.kind === "inlineGlobal"
        ? staticDefinitionsBlock(chunk.name)
        : undefined;
    const block = chunks.find(
      (c) => c.kind === "functionBlock" && c.name === name,
    );
    if (block === undefined) continue;
    chunk.deps = [
      { library, name: block.name.toUpperCase() },
      ...block.deps.filter((d) => staticDefinitionsBlock(d.name) !== name),
    ];
    block.deps.push({ library, name: chunk.name.toUpperCase() });
  }
}

/** Build the symbol-ownership map for a shared multi-library group AST. */
function buildGroupSymbolOwnership(
  ast: CompilationUnit,
  dependencies: readonly StlibArchive[],
  ownershipIndex: LibraryGroupOwnership,
  libraries: readonly string[],
  errors: CompileError[],
): SymbolOwnership {
  const ownership: SymbolOwnership = {
    names: new Map(),
    variables: new Map(),
    types: new Map(),
    cppGlobals: new Map(),
  };
  const reportMissing = (
    kind: string,
    name: string,
    span: ASTNode["sourceSpan"],
  ): void => {
    errors.push({
      message:
        `Cannot determine owning library for top-level ${kind} '${name}' ` +
        "in a multi-library group compile",
      line: span.startLine,
      column: span.startCol,
      severity: "error",
      ...(span.file !== undefined && span.file !== ""
        ? { file: span.file }
        : {}),
    });
  };
  const addType = (
    kind: string,
    name: string,
    library: string | undefined,
    span: ASTNode["sourceSpan"],
  ): void => {
    if (library === undefined) {
      reportMissing(kind, name, span);
      return;
    }
    ownership.names.set(name.toUpperCase(), library);
    ownership.types.set(name.toUpperCase(), library);
  };
  const addVariable = (
    kind: string,
    name: string,
    library: string | undefined,
    span: ASTNode["sourceSpan"],
  ): void => {
    if (library === undefined) {
      reportMissing(kind, name, span);
      return;
    }
    setOwner(ownership, name, library);
  };
  const declaredLibrary = new Set(libraries.map((l) => l.toUpperCase()));
  const ownerOf = (
    kind: string,
    name: string,
    tagged: string | undefined,
  ): string | undefined => {
    const owner =
      tagged ??
      ownershipIndex.ownerOfDeclaration(
        kind as Parameters<LibraryGroupOwnership["ownerOfDeclaration"]>[0],
        name,
      );
    if (owner === undefined) return undefined;
    return declaredLibrary.has(owner.toUpperCase()) ? owner : undefined;
  };

  for (const dep of [...dependencies].reverse()) {
    const depName = dep.manifest.name;
    populateManifestSymbols(dep.manifest, depName, ownership);
    recordCppGlobals(dep, ownership);
    if (dep.chunks !== undefined) {
      for (const chunk of dep.chunks) {
        if (chunk.kind === "function") {
          ownership.names.set(chunk.name.toUpperCase(), depName);
        } else if (chunk.kind === "type") {
          ownership.names.set(chunk.name.toUpperCase(), depName);
          ownership.types.set(chunk.name.toUpperCase(), depName);
        } else {
          setOwner(ownership, chunk.name, depName);
          if (chunk.kind === "functionBlock") {
            ownership.types.set(chunk.name.toUpperCase(), depName);
          }
        }
      }
    }
  }

  for (const t of ast.types.filter((d) => d.systemType !== true)) {
    addType(
      "type",
      t.name,
      ownerOf("type", t.name, t.libraryOwner),
      t.sourceSpan,
    );
  }
  for (const i of ast.interfaces.filter((d) => d.library === undefined)) {
    addType(
      "interface",
      i.name,
      ownerOf("interface", i.name, i.libraryOwner),
      i.sourceSpan,
    );
  }
  for (const fb of ast.functionBlocks) {
    addType(
      "functionBlock",
      fb.name,
      ownerOf("functionBlock", fb.name, fb.libraryOwner),
      fb.sourceSpan,
    );
  }
  for (const fn of ast.functions) {
    const upper = fn.name.toUpperCase();
    const library = ownerOf("function", fn.name, fn.libraryOwner);
    if (library === undefined) {
      reportMissing("function", fn.name, fn.sourceSpan);
    } else {
      ownership.names.set(upper, library);
    }
    ownership.variables.delete(upper);
  }
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (let index = 0; index < decl.names.length; index++) {
        const name = decl.names[index]!;
        const library = ownerOf(
          "global",
          name,
          decl.libraryOwner ?? block.libraryOwner,
        );
        addVariable(
          "global",
          name,
          library,
          decl.nameSpans?.[index] ?? decl.sourceSpan,
        );
      }
    }
  }
  for (const t of ast.referenceArrayAliases ?? []) {
    addType(
      "type",
      t.name,
      ownerOf("type", t.name, t.libraryOwner),
      t.sourceSpan,
    );
  }
  for (const p of ast.programs) {
    const library = ownerOf("program", p.name, p.libraryOwner);
    const name = `PROGRAM_${p.name}`;
    if (library === undefined) {
      reportMissing("program", p.name, p.sourceSpan);
    } else {
      setOwner(ownership, name, library);
    }
  }
  return ownership;
}

function chunkMarkerLine(
  code: string,
  kind: string,
  name: string,
  lineEnding: string,
): number {
  const marker = `//@chunk:begin:${kind}:${name}`;
  const index = code
    .split(lineEnding)
    .findIndex((line) => line.trim() === marker);
  return index >= 0 ? index + 1 : 0;
}

/**
 * Slice emitted group code once and partition chunks by Phase 2 ownership.
 * Dep edges name each owning member library's archive (same-library included).
 */
export function buildGroupChunks(
  headerCode: string,
  cppCode: string,
  lineEnding: string,
  ast: CompilationUnit,
  libraries: readonly string[],
  ownershipIndex: LibraryGroupOwnership,
  dependencies: StlibArchive[],
  /** Per-library upper-case globals whose FB_init the library's function runs. */
  fbInitGlobalsByLibrary?: ReadonlyMap<string, ReadonlySet<string>>,
): {
  chunksByLibrary: Map<string, LibraryChunk[]>;
  cleanHeader: string;
  cleanCpp: string;
  errors: CompileError[];
} {
  const headerExtraction = extractChunkSlices(headerCode, lineEnding);
  const cppExtraction = extractChunkSlices(cppCode, lineEnding);
  const loaded = withYieldedFunctions(dependencies);
  const ranked = [
    ...loaded.filter((d) => !d.manifest.isBuiltin),
    ...loaded.filter((d) => d.manifest.isBuiltin),
  ];
  const errors: CompileError[] = [];
  const symbolOwnership = buildGroupSymbolOwnership(
    ast,
    ranked,
    ownershipIndex,
    libraries,
    errors,
  );

  const index = chunkDepIndex(ast, symbolOwnership, ranked);

  const seenKeys = new Set<string>();
  const orderedKeys: string[] = [];
  const headerByOrder = [...headerExtraction.slices.values()].sort(
    (a, b) => a.order - b.order,
  );
  for (const slice of headerByOrder) {
    const key = `${slice.kind}:${slice.name}`;
    orderedKeys.push(key);
    seenKeys.add(key);
  }
  const cppByOrder = [...cppExtraction.slices.values()].sort(
    (a, b) => a.order - b.order,
  );
  for (const slice of cppByOrder) {
    const key = `${slice.kind}:${slice.name}`;
    if (!seenKeys.has(key)) {
      orderedKeys.push(key);
      seenKeys.add(key);
    }
  }

  const chunksByLibrary = new Map<string, LibraryChunk[]>();
  for (const library of libraries) chunksByLibrary.set(library, []);
  const canonicalLibrary = new Map(
    libraries.map((library) => [library.toUpperCase(), library] as const),
  );
  const chunkByExact = new Map(
    ownershipIndex.chunks.map(
      (chunk) => [`${chunk.kind}:${chunk.name}`, chunk] as const,
    ),
  );
  const seenUpper = new Map<string, { kind: string; name: string }>();
  for (const key of orderedKeys) {
    const headerSlice = headerExtraction.slices.get(key);
    const cppSlice = cppExtraction.slices.get(key);
    const slice = headerSlice ?? cppSlice!;
    const upper = `${slice.kind}:${slice.name.toUpperCase()}`;
    if (!seenUpper.has(upper)) {
      seenUpper.set(upper, { kind: slice.kind, name: slice.name });
    } else {
      const line =
        chunkMarkerLine(headerCode, slice.kind, slice.name, lineEnding) ||
        chunkMarkerLine(cppCode, slice.kind, slice.name, lineEnding);
      errors.push({
        message:
          `Emitted chunk keys '${slice.kind}:${slice.name}' collide ` +
          "case-insensitively in a multi-library group compile",
        line,
        column: line > 0 ? 1 : 0,
        severity: "error",
      });
    }
  }
  if (errors.length > 0) {
    return {
      chunksByLibrary,
      cleanHeader: headerExtraction.stripped,
      cleanCpp: cppExtraction.stripped,
      errors,
    };
  }

  const inline = externalCodeLines(ast);
  for (const key of orderedKeys) {
    const headerSlice = headerExtraction.slices.get(key);
    const cppSlice = cppExtraction.slices.get(key);
    const slice = headerSlice ?? cppSlice!;
    const record = chunkByExact.get(`${slice.kind}:${slice.name}`);
    const owner =
      record?.library ?? ownershipIndex.ownerOfChunk(slice.kind, slice.name);
    const library =
      owner === undefined
        ? undefined
        : canonicalLibrary.get(owner.toUpperCase());
    if (library === undefined) {
      const line =
        chunkMarkerLine(headerCode, slice.kind, slice.name, lineEnding) ||
        chunkMarkerLine(cppCode, slice.kind, slice.name, lineEnding);
      errors.push({
        message:
          `Cannot determine owning library for emitted ${slice.kind} chunk ` +
          `'${slice.name}' in a multi-library group compile`,
        line,
        column: line > 0 ? 1 : 0,
        severity: "error",
      });
      continue;
    }
    const fbInitLibrary =
      record?.origin === "fbInitGlobals" ? record.library : undefined;
    const fbInitGlobals =
      fbInitLibrary === undefined
        ? undefined
        : fbInitGlobalsByLibrary?.get(fbInitLibrary);
    const list = chunksByLibrary.get(library) ?? [];
    const macros = inlineCMacros(cppSlice?.text ?? "", inline);
    list.push({
      name: slice.name,
      kind: slice.kind,
      header: headerSlice?.text ?? "",
      cpp: cppSlice?.text ?? "",
      ...(macros.length > 0 ? { inlineMacros: macros } : {}),
      deps: computeChunkDeps(
        slice.kind,
        slice.name,
        ast,
        symbolOwnership,
        index,
        fbInitGlobals,
        ranked,
        `${headerSlice?.text ?? ""}\n${cppSlice?.text ?? ""}`,
      ),
    });
    chunksByLibrary.set(library, list);
  }
  for (const [library, chunks] of chunksByLibrary) {
    linkStaticDefinitions(chunks, library);
  }

  return {
    chunksByLibrary,
    cleanHeader: headerExtraction.stripped,
    cleanCpp: cppExtraction.stripped,
    errors,
  };
}

// Re-export for type-only consumers that pull through this module.
export type { ChunkKind };
