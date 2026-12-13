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

import { walkAST } from "../ast-utils.js";
import { libraryGlobalsFbInitName } from "../semantic/fb-init.js";
import type {
  ASTNode,
  CompilationUnit,
  FunctionBlockDeclaration,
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

/**
 * Slice codegen output into per-symbol chunks.
 *
 * Returns the parsed slices keyed by `<kind>:<NAME>` plus the
 * marker-stripped text. The stripped text equals the input verbatim
 * minus the marker lines, suitable for use as the legacy library-wide
 * `headerCode` / `cppCode` blob (kept on `StlibArchive` through the
 * migration; retired in Phase 4 when chunks become authoritative).
 */
export function extractChunkSlices(
  code: string,
  lineEnding: string,
): { slices: Map<string, ChunkSlice>; stripped: string } {
  const lines = code.split(lineEnding);
  const slices = new Map<string, ChunkSlice>();
  const strippedLines: string[] = [];
  let current: {
    kind: ChunkKind;
    name: string;
    lines: string[];
    order: number;
  } | null = null;
  let orderCounter = 0;

  for (const line of lines) {
    const beginMatch = line.match(CHUNK_BEGIN_RX);
    if (beginMatch) {
      const [, kind, name] = beginMatch;
      if (kind && name && isChunkKind(kind)) {
        current = { kind, name, lines: [], order: orderCounter++ };
      }
      continue;
    }

    const endMatch = line.match(CHUNK_END_RX);
    if (endMatch) {
      if (current) {
        const [, endKind, endName] = endMatch;
        if (endKind === current.kind && endName === current.name) {
          slices.set(`${current.kind}:${current.name}`, {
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

  return { slices, stripped: strippedLines.join(lineEnding) };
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
  dependencies: StlibArchive[],
): Map<string, string> {
  const ownership = new Map<string, string>();

  // Dependencies: every exported symbol from each declared dep, before the
  // own declarations, so one of the library's own (OSCAT's DAY_OF_WEEK) wins
  for (const dep of dependencies) {
    const depName = dep.manifest.name;
    populateManifestSymbols(dep.manifest, depName, ownership);
    // Inline globals declared by a dependency live in its chunks.
    // Phase 4+ will read these from `chunks`; for now we don't see
    // them in the manifest, so cross-library global references stay
    // unresolved (they show up as no dep edge — harmless: the
    // consumer's symbol→chunk index covers the gap from chunk names).
    if (dep.chunks) {
      for (const chunk of dep.chunks) {
        ownership.set(chunk.name.toUpperCase(), depName);
      }
    }
  }

  // Own AST: every top-level decl is owned by this library
  // The __SYSTEM types (any-inputs.ts) are the runtime's: no chunk, no edge
  for (const t of ast.types.filter((d) => d.systemType !== true))
    ownership.set(t.name.toUpperCase(), ownLibraryName);
  // An interface a dependency's archive gave this compile is the dependency's
  for (const i of ast.interfaces.filter((d) => d.library === undefined))
    ownership.set(i.name.toUpperCase(), ownLibraryName);
  for (const fb of ast.functionBlocks)
    ownership.set(fb.name.toUpperCase(), ownLibraryName);
  for (const fn of ast.functions)
    ownership.set(fn.name.toUpperCase(), ownLibraryName);
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        ownership.set(name.toUpperCase(), ownLibraryName);
      }
    }
  }

  // Programs (rare in libraries but defensive — they're emitted as `Program_<NAME>`)
  for (const p of ast.programs) {
    ownership.set(`PROGRAM_${p.name.toUpperCase()}`, ownLibraryName);
  }

  return ownership;
}

function populateManifestSymbols(
  manifest: LibraryManifest,
  libraryName: string,
  ownership: Map<string, string>,
): void {
  for (const fn of manifest.functions) {
    ownership.set(fn.name.toUpperCase(), libraryName);
  }
  for (const fb of manifest.functionBlocks) {
    ownership.set(fb.name.toUpperCase(), libraryName);
  }
  for (const t of manifest.types) {
    ownership.set(t.name.toUpperCase(), libraryName);
  }
  for (const i of manifest.interfaces ?? []) {
    ownership.set(i.name.toUpperCase(), libraryName);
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
function collectReferencedNames(
  node: ASTNode,
  out: Set<string>,
  /** Upper-cased names the code at `node` declares itself. */
  locals: Scope = EMPTY_SCOPE,
  /** Whether an upper-cased type name is a FUNCTION_BLOCK. */
  isBlock: (upper: string) => boolean = () => false,
): void {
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
        );
        return false;
      }
    }
    switch (n.kind) {
      case "FunctionCallExpression": {
        // An FB instance the code declares (`inst(i := 1)`) is no library's;
        // a call of any other local's name is the library FUNCTION's
        const upper = (
          n as unknown as { functionName: string }
        ).functionName.toUpperCase();
        if (!locals.instances.has(upper)) out.add(upper);
        break;
      }
      case "MethodCallExpression": {
        // method call on an FB / interface: object resolution covers
        // the type via its own VariableExpression child; the method
        // name doesn't need its own dep (methods live with the FB).
        break;
      }
      case "VariableExpression": {
        // A local or member hides a library's declaration of its name
        const upper = (n as unknown as { name: string }).name.toUpperCase();
        if (!locals.reads.has(upper)) out.add(upper);
        break;
      }
      case "TypeReference": {
        const tr = n as unknown as { name: string; elementTypeName?: string };
        out.add(tr.name.toUpperCase());
        if (tr.elementTypeName) {
          out.add(tr.elementTypeName.toUpperCase());
        }
        // An ARRAY[*] (`__VLA_1D_PINT`) uses its element type.
        const vla = /^__VLA_\d+D_(.+)$/i.exec(tr.name);
        if (vla !== null) out.add(vla[1]!.toUpperCase());
        break;
      }
      case "FunctionBlockDeclaration": {
        const fbd = n as unknown as { extends?: string; implements?: string[] };
        if (fbd.extends) out.add(fbd.extends.toUpperCase());
        if (fbd.implements) {
          for (const iface of fbd.implements) {
            out.add(iface.toUpperCase());
          }
        }
        break;
      }
      case "InterfaceDeclaration": {
        const id = n as unknown as { extends?: string[] };
        if (id.extends) {
          for (const base of id.extends) {
            out.add(base.toUpperCase());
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
        : ast.functionBlocks.find((f) => f.name.toUpperCase() === base);
  }
  // The rest of the chain is a dependency's
  while (base !== undefined && !seen.has(base)) {
    seen.add(base);
    let entry: LibraryManifest["functionBlocks"][number] | undefined;
    for (const dep of dependencies) {
      entry = dep.manifest.functionBlocks.find(
        (f) => f.name.toUpperCase() === base,
      );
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
 * Collect what the fields STRUCT `type` inherits from this library's own STRUCTs
 * name: its C++ repeats them, and the AST walk skips them. A base in another
 * library needs nothing here: that library's chunks come before this one's.
 */
function collectInheritedReferences(
  type: TypeDeclaration,
  ast: CompilationUnit,
  out: Set<string>,
): void {
  const seen = new Set([type]);
  let current: TypeDeclaration | undefined = type;
  while (current?.extends !== undefined) {
    const base = current.extends.name.toUpperCase();
    current = ast.types.find((t) => t.name.toUpperCase() === base);
    if (current === undefined || seen.has(current)) return;
    seen.add(current);
    collectReferencedNames(current as unknown as ASTNode, out);
  }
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
  ownership: Map<string, string>,
  /** For the library's global FB_init function (libraryGlobalsFbInitName): the globals it runs. */
  fbInitGlobals?: ReadonlySet<string>,
  dependencies: readonly StlibArchive[] = [],
): LibraryChunkDep[] {
  const referenced = new Set<string>();
  const blocks = new Set([
    ...ast.functionBlocks.map((f) => f.name.toUpperCase()),
    ...dependencies.flatMap((d) =>
      d.manifest.functionBlocks.map((f) => f.name.toUpperCase()),
    ),
  ]);
  const isBlock = (upper: string): boolean => blocks.has(upper);

  // The library's global FB_init function: its globals and what their FB_init reads
  if (fbInitGlobals !== undefined) {
    for (const block of ast.globalVarBlocks) {
      for (const decl of block.declarations) {
        if (!decl.names.some((n) => fbInitGlobals.has(n.toUpperCase()))) {
          continue;
        }
        for (const n of decl.names) referenced.add(n.toUpperCase());
        collectReferencedNames(decl as unknown as ASTNode, referenced);
      }
    }
  }

  switch (kind) {
    case "function": {
      const fn = ast.functions.find((f) => f.name === name);
      if (fn) {
        collectReferencedNames(
          fn as unknown as ASTNode,
          referenced,
          scopeOf(fn.varBlocks, isBlock),
          isBlock,
        );
      }
      break;
    }
    case "functionBlock": {
      if (name.startsWith("Program_")) {
        const progName = name.slice("Program_".length);
        const prog = ast.programs.find((p) => p.name === progName);
        if (prog) {
          collectReferencedNames(
            prog as unknown as ASTNode,
            referenced,
            scopeOf(prog.varBlocks, isBlock),
            isBlock,
          );
        }
      } else {
        const fb = ast.functionBlocks.find((f) => f.name === name);
        if (fb) {
          collectReferencedNames(
            fb as unknown as ASTNode,
            referenced,
            blockMemberScope(fb, ast, dependencies, isBlock),
            isBlock,
          );
        }
      }
      break;
    }
    case "type": {
      const t = ast.types.find((td) => td.name === name);
      if (t) {
        collectReferencedNames(t as unknown as ASTNode, referenced);
        collectInheritedReferences(t, ast, referenced);
      } else {
        const iface = ast.interfaces.find((i) => i.name === name);
        if (iface)
          collectReferencedNames(iface as unknown as ASTNode, referenced);
      }
      break;
    }
    case "inlineGlobal": {
      // Globals don't have a single wrapping AST node — walk the
      // matching declaration's type + initial-value expression.
      for (const block of ast.globalVarBlocks) {
        for (const decl of block.declarations) {
          if (decl.names.includes(name)) {
            collectReferencedNames(decl.type as unknown as ASTNode, referenced);
            if (decl.initialValue) {
              collectReferencedNames(
                decl.initialValue as unknown as ASTNode,
                referenced,
              );
            }
          }
        }
      }
      break;
    }
  }

  // A chunk never depends on itself
  referenced.delete(name.toUpperCase());

  // Map referenced names → (library, name) deps.  Names with no known
  // owner are intentionally dropped: they're either compiler built-ins,
  // helper functions the codegen injects (which always link), or
  // user-defined names that don't exist in any library (an error the
  // semantic phase already caught).
  const deps: LibraryChunkDep[] = [];
  for (const refName of referenced) {
    const owner = ownership.get(refName);
    if (!owner) continue;
    deps.push({ library: owner, name: refName });
  }
  // Stable ordering so two builds of the same library produce
  // byte-identical archives.
  deps.sort((a, b) => {
    if (a.library !== b.library) return a.library < b.library ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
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

  const ownership = buildSymbolOwnership(ast, ownLibraryName, dependencies);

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

  const chunks: LibraryChunk[] = [];
  for (const key of orderedKeys) {
    const headerSlice = headerExtraction.slices.get(key);
    const cppSlice = cppExtraction.slices.get(key);
    const slice = headerSlice ?? cppSlice!;
    chunks.push({
      name: slice.name,
      kind: slice.kind,
      header: headerSlice?.text ?? "",
      cpp: cppSlice?.text ?? "",
      deps: computeChunkDeps(
        slice.kind,
        slice.name,
        ast,
        ownership,
        slice.name === libraryGlobalsFbInitName(ownLibraryName)
          ? fbInitGlobals
          : undefined,
        dependencies,
      ),
    });
  }

  return {
    chunks,
    cleanHeader: headerExtraction.stripped,
    cleanCpp: cppExtraction.stripped,
  };
}

// Re-export for type-only consumers that pull through this module.
export type { ChunkKind };
