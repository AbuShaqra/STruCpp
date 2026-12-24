// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The order in which the file-level VAR_GLOBALs are created.
 *
 * A global's initial value may name another global, as a value, as the
 * target of ADR() or as the instance of a method call (`f.M()`), wherever
 * that one is declared: later in the same file or in another global variable
 * list. A global is therefore created after the globals its initial value
 * names, and after those the code its creation runs reads: the methods,
 * functions and accessors it calls, and an FB instance's member initial
 * values (call-reads.ts). Without such a dependency the declaration order is
 * kept. A cycle has no order and is reported. The file-level globals and
 * those of every CONFIGURATION are created as one graph (orderAllGlobals):
 * the code of either may read the other's globals (VAR_EXTERNAL).
 */

import type {
  ASTNode,
  CompilationUnit,
  ConfigurationDeclaration,
  Expression,
  FunctionCallExpression,
  MethodCallExpression,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { CallReadTracer, type LibraryCodeReads } from "./call-reads.js";
import { programsReachedByName } from "./program-access.js";
import {
  certainFbInitStores,
  enumMemberSets,
  initialValueReads,
  isEnumLiteralReference,
  pathsMaybeOverlap,
  pathsOverlap,
} from "./fb-init-stores.js";

/** One declared global: a name of a declaration of a block. */
export interface GlobalItem {
  block: VarBlock;
  decl: VarDeclaration;
  name: string;
}

export interface GlobalOrder {
  /** Every global, each after the globals its initial value names. */
  order: GlobalItem[];
  /** Declaration position of each global, for earlier/later FB_init checks (upper-case keys). */
  declarationIndex: Map<string, number>;
  /** The globals named by each global's initial value (upper-case keys). */
  dependencies: Map<string, string[]>;
  /** Each dependency cycle, as the upper-case names along it (first not repeated). */
  cycles: string[][];
  /**
   * Upper-case names declared more than once outside distinct global variable
   * lists: an error of its own, and `order` keeps only the last of them.
   */
  duplicates: Set<string>;
  /**
   * Globals (upper-case) whose initial value calls code whose reads cannot
   * be followed: the call and why. Their order is not known to be right.
   */
  unresolved: Map<string, { node: ASTNode; reason: string }>;
  /**
   * What each global's creation reads (upper-case), through code or in its
   * initial value: no address taken. A PROGRAM whose instance it uses is
   * there as its programKey, with that instance's own needs in
   * `dependencies`.
   */
  reads: Map<string, string[]>;
  /** What creating each global reads (upper-case), without its FB_init arguments. */
  creationReads: Map<string, string[]>;
  /** The library global instances with FB_init work that code each global's creation runs reads (upper-case). */
  libraryReads: Map<string, string[]>;
  /** What each global's FB_init arguments read (upper-case), without address operands. */
  initArgumentReads: Map<string, string[]>;
  /** The globals each global's FB_init arguments name, address operands included (upper-case). */
  initArgumentGlobals: Map<string, string[]>;
  /** The globals each global's FB_init work reads (upper-case), through the code it calls. */
  fbInitReads: Map<string, string[]>;
  /**
   * Globals (upper-case) created after the PROGRAM instances: their creation
   * uses one, directly or through the globals it needs, or their FB_init
   * work reads or stores a global created there.
   */
  programUsers: Set<string>;
  /**
   * Globals (upper-case) whose initial value reads a global the start-up
   * FB_init work of another stores into, where they cannot be created after
   * it: the global read and the instance storing it (feature fb_init).
   */
  fbInitStoreReads: Map<string, FbInitStoreRead>;
}

/** A read of a global before the FB_init work of `writer` stores into it. */
export interface FbInitStoreRead {
  read: string;
  writer: string;
  /** The store or the read has a non-constant index: only possibly the same element. */
  wildcard?: true;
}

/** Every global of a unit as one graph: a CONFIGURATION's are marked. */
export interface AllGlobalsOrder extends GlobalOrder {
  /** The CONFIGURATION declaring each of its globals (upper-case keys). */
  configurationOf: Map<string, ConfigurationDeclaration>;
}

/** The upper-case names of the globals `decl`'s initial value names. */
function namedGlobals(
  decl: VarDeclaration,
  owner: ReadonlyMap<string, string>,
  enumMembers: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): string[] {
  const names: string[] = [];
  if (!decl.initialValue) return names;
  walkAST(decl.initialValue, (node) => {
    // `f.M()` calls a method of the global f
    const callee =
      node.kind === "FunctionCallExpression"
        ? (node as FunctionCallExpression).functionName.split(".")
        : [];
    let methodObject: Expression | undefined;
    if (node.kind === "MethodCallExpression") {
      methodObject = (node as MethodCallExpression).object;
      while (methodObject.kind === "ParenthesizedExpression") {
        methodObject = methodObject.expression;
      }
    }
    const name =
      node.kind === "VariableExpression"
        ? (node as VariableExpression).name
        : callee.length > 1
          ? callee[0]!
          : methodObject?.kind === "VariableExpression"
            ? methodObject.name
            : undefined;
    if (name === undefined) return;
    // An enumeration literal or `SIZEOF(type)` names no global
    if (node.kind === "VariableExpression") {
      const v = node as VariableExpression;
      if (isEnumLiteralReference(v, enumMembers)) return;
    }
    const target = owner.get(name.toUpperCase());
    if (target !== undefined && !names.includes(target)) names.push(target);
  });
  return names;
}

/**
 * The globals created after the PROGRAM instances: those whose creation uses
 * one (`uses`), those whose FB_init work reads or stores one of them or a
 * PROGRAM instance (it runs at the end of their segment, so the segment is
 * that one), and those created after any of these.
 */
function lateUsers(
  names: readonly string[],
  dependencies: ReadonlyMap<string, string[]>,
  initReads: ReadonlyMap<string, string[]>,
  uses: (name: string) => boolean,
): Set<string> {
  const late = new Set(names.filter((n) => uses(n)));
  const isLate = (g: string): boolean =>
    g.startsWith("PROGRAM ") || late.has(g);
  for (let changed = true; changed; ) {
    changed = false;
    for (const n of names) {
      if (late.has(n)) continue;
      if (
        (initReads.get(n) ?? []).some(isLate) ||
        (dependencies.get(n) ?? []).some(isLate)
      ) {
        late.add(n);
        changed = true;
      }
    }
  }
  return late;
}

/** The globals `decl`'s FB_init arguments name, address operands included, by upper-case name. */
function initArgumentNames(
  decl: VarDeclaration,
  owner: ReadonlyMap<string, string>,
  enumMembers: ReadonlyMap<string, ReadonlySet<string>>,
): string[] {
  const names: string[] = [];
  for (const arg of decl.fbInitArguments ?? []) {
    walkAST(arg.value, (node) => {
      if (node.kind !== "VariableExpression") return;
      const v = node as VariableExpression;
      if (isEnumLiteralReference(v, enumMembers)) return;
      const g = owner.get(v.name.toUpperCase());
      if (g !== undefined && !names.includes(g)) names.push(g);
    });
  }
  return names;
}

/** The file-level globals, each after the globals its initial value names. */
export function orderGlobals(ast: CompilationUnit): GlobalOrder {
  return orderGlobalBlocks(
    ast.globalVarBlocks,
    undefined,
    undefined,
    enumMemberSets(ast),
  );
}

/**
 * The file-level globals and those of every CONFIGURATION (and RESOURCE) as
 * one graph, each after the globals its initial value names and those the
 * code its creation runs reads, through the POUs of `ast`. A CONFIGURATION
 * global named like a file-level one (an error of its own), or like one of
 * an earlier CONFIGURATION (the same storage), is left out.
 */
export function orderAllGlobals(
  ast: CompilationUnit,
  /** Feature fb_init: a global reading what an FB_init stores is created after it (fbInitStoreReads). */
  fbInit = false,
  /** What library code reads (GlobalOrder.libraryReads). */
  library?: LibraryCodeReads,
): AllGlobalsOrder {
  const taken = new Set<string>();
  const configurationOf = new Map<string, ConfigurationDeclaration>();
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) taken.add(name.toUpperCase());
    }
  }
  const blocks: VarBlock[] = [...ast.globalVarBlocks];
  for (const config of ast.configurations) {
    for (const block of configurationBlocks(config)) {
      const declarations = block.declarations.filter((d) =>
        d.names.every((n) => !taken.has(n.toUpperCase())),
      );
      for (const decl of declarations) {
        for (const name of decl.names) {
          taken.add(name.toUpperCase());
          configurationOf.set(name.toUpperCase(), config);
        }
      }
      blocks.push({ ...block, declarations });
    }
  }
  return {
    ...orderGlobalBlocks(
      blocks,
      ast,
      fbInit ? new Set(configurationOf.keys()) : undefined,
      undefined,
      library,
    ),
    configurationOf,
  };
}

/** A CONFIGURATION's VAR_GLOBAL blocks, its RESOURCEs' included. */
function configurationBlocks(config: ConfigurationDeclaration): VarBlock[] {
  return config.varBlocks.filter((b) => b.blockType === "VAR_GLOBAL");
}

/**
 * The VAR_GLOBALs of one CONFIGURATION, its RESOURCEs' included, each after
 * the globals of the configuration its initial value names.
 */
export function orderConfigurationGlobals(
  config: ConfigurationDeclaration,
  ast?: CompilationUnit,
): GlobalOrder {
  return orderGlobalBlocks(
    configurationBlocks(config),
    undefined,
    undefined,
    ast === undefined ? undefined : enumMemberSets(ast),
  );
}

/** `blocks`' globals, each after the globals of `blocks` its initial value names. */
export function orderGlobalBlocks(
  blocks: readonly VarBlock[],
  /** The unit whose POUs the initial values' calls are followed into. */
  pous?: CompilationUnit,
  /**
   * Feature fb_init, with the CONFIGURATION globals: a global reading what
   * the FB_init work of a file-level global stores is created after it.
   */
  configured?: ReadonlySet<string>,
  /** Enumeration type names → members, for `E.M` literals beside globals. */
  givenEnumMembers?: ReadonlyMap<string, ReadonlySet<string>>,
  library?: LibraryCodeReads,
): GlobalOrder {
  const items: GlobalItem[] = [];
  // Every name a global is reached by (its own, its list aliases) → the global.
  const owner = new Map<string, string>();
  for (const block of blocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        items.push({ block, decl, name });
        owner.set(name.toUpperCase(), name.toUpperCase());
        for (const alias of decl.listAliases ?? []) {
          if (alias.name === name) {
            owner.set(alias.alias.toUpperCase(), name.toUpperCase());
          }
        }
      }
    }
  }
  const byName = new Map(items.map((i) => [i.name.toUpperCase(), i]));
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of items) {
    const upper = item.name.toUpperCase();
    if (seen.has(upper) && item.block.globalListName === undefined) {
      duplicates.add(upper);
    }
    seen.add(upper);
  }
  for (const item of items) {
    const upper = item.name.toUpperCase();
    if (item.block.globalListName === undefined && byName.get(upper) !== item) {
      duplicates.add(upper);
    }
  }
  const tracer =
    pous === undefined
      ? undefined
      : new CallReadTracer(
          pous,
          owner,
          new Map(items.map((i) => [i.name.toUpperCase(), i.decl])),
          configured !== undefined,
          library,
        );
  const enumMembers =
    givenEnumMembers ??
    (pous === undefined
      ? new Map<string, Set<string>>()
      : enumMemberSets(pous));
  const declarationIndex = new Map<string, number>();
  items.forEach((item, index) => {
    const upper = item.name.toUpperCase();
    if (!declarationIndex.has(upper)) declarationIndex.set(upper, index);
  });
  const dependencies = new Map<string, string[]>();
  const readsOf = new Map<string, string[]>();
  const creationReads = new Map<string, string[]>();
  const libraryReads = new Map<string, string[]>();
  const initArgumentReads = new Map<string, string[]>();
  const initArgumentGlobals = new Map<string, string[]>();
  const unresolved = new Map<string, { node: ASTNode; reason: string }>();
  const programs = new Set<string>();
  const writesOf = new Map<string, ReadonlySet<string>>();
  const initReadsOf = new Map<string, string[]>();
  const initWritesOf = new Map<string, ReadonlySet<string>>();
  // Every global's FB_init stores, a CONFIGURATION's too (moveSafe)
  const allInitWrites = new Map<string, ReadonlySet<string>>();
  for (const item of items) {
    const self = item.name.toUpperCase();
    const named = namedGlobals(item.decl, owner, enumMembers).filter(
      (n) => n !== self,
    );
    if (tracer !== undefined) {
      // Code reading the global itself while creating it is a cycle
      const reads = tracer.globalReads(item.decl, self);
      readsOf.set(self, [...reads.globals]);
      const creation = tracer.globalReads(item.decl, self, "creation");
      creationReads.set(self, [...creation.globals]);
      libraryReads.set(self, [...(creation.library ?? [])]);
      initArgumentReads.set(self, [
        ...tracer.globalReads(item.decl, self, "arguments").globals,
      ]);
      initArgumentGlobals.set(
        self,
        initArgumentNames(item.decl, owner, enumMembers),
      );
      writesOf.set(self, reads.writes ?? new Set());
      for (const g of reads.globals) {
        if (g.startsWith("PROGRAM ")) programs.add(g);
        if (!named.includes(g)) named.push(g);
      }
      if (reads.unresolved) unresolved.set(self, reads.unresolved);
      const init = tracer.fbInitReads(item.decl);
      initReadsOf.set(
        self,
        [...init.globals].filter((g) => g !== self),
      );
      // Its FB_init runs with the file-level globals' segments only
      const stored = [...(init.writes ?? [])].filter((g) => g !== self);
      allInitWrites.set(self, new Set(stored));
      if (configured !== undefined && !configured.has(self) && stored.length) {
        initWritesOf.set(self, new Set(stored));
      }
    }
    dependencies.set(self, named);
  }
  // A PROGRAM instance a global's creation uses is created after what it
  // needs; it is created after every global that does not use one, so it
  // cannot need one that does (or another PROGRAM instance).
  for (const key of programs) {
    dependencies.set(key, [
      ...tracer!.programReads(key.slice("PROGRAM ".length)).globals,
    ]);
  }
  // Code a global's creation runs storing into a global another, declared
  // later, reads: the declaration order is kept between the two, unless
  // that would close a cycle (a preference, not a need)
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length > 0) {
      const name = stack.pop()!;
      if (name === to) return true;
      if (seen.has(name)) continue;
      seen.add(name);
      stack.push(...(dependencies.get(name) ?? []));
    }
    return false;
  };
  if (tracer !== undefined) {
    // The globals before `later` whose creation writes one
    const writers: string[] = [];
    items.forEach((later) => {
      const self = later.name.toUpperCase();
      const reads = new Set(readsOf.get(self) ?? []);
      const deps = dependencies.get(self)!;
      for (const name of reads.size === 0 ? [] : writers) {
        if (name === self || deps.includes(name)) continue;
        if (
          [...(writesOf.get(name) ?? [])].some((g) => reads.has(g)) &&
          !reaches(name, self)
        ) {
          deps.push(name);
        }
      }
      if ([...(writesOf.get(self) ?? [])].length > 0) writers.push(self);
    });
  }
  const usesProgram = new Map<string, boolean>();
  const uses = (name: string): boolean => {
    if (name.startsWith("PROGRAM ")) return true;
    const known = usesProgram.get(name);
    if (known !== undefined) return known;
    usesProgram.set(name, false);
    const result = (dependencies.get(name) ?? []).some(uses);
    usesProgram.set(name, result);
    return result;
  };
  const unplaceable = new Set(
    [...programs].filter((key) => (dependencies.get(key) ?? []).some(uses)),
  );
  for (const item of items) {
    const self = item.name.toUpperCase();
    const key = (readsOf.get(self) ?? []).find((g) => unplaceable.has(g));
    if (key === undefined || unresolved.has(self)) continue;
    unresolved.set(self, {
      node: item.decl.initialValue ?? item.decl,
      // The reason names the PROGRAM (type-checker.ts words the error)
      reason: key,
    });
  }

  const names = items.map((i) => i.name.toUpperCase());
  const placing = tracer !== undefined && initWritesOf.size > 0;
  const { late, fbInitStoreReads } = placeFbInitReaders({
    names,
    dependencies,
    initReads: initReadsOf,
    uses,
    readsOf,
    writesOf,
    initWritesOf,
    allInitWrites,
    needed: placing ? programNeeds(pous!, tracer, dependencies) : new Set(),
    programReads: placing ? allProgramReads(pous!, tracer) : new Set(),
    storeRead: (reader, writer) => {
      const stores = certainFbInitStores(
        pous!,
        byName.get(writer)!.decl,
        owner,
      );
      const reads = initialValueReads(
        byName.get(reader)!.decl,
        owner,
        enumMembers,
      );
      const hitBy = (overlap: typeof pathsOverlap): string | undefined =>
        reads.find((r) =>
          stores.some((w) => w.global === r.global && overlap(w.path, r.path)),
        )?.global;
      const certain = hitBy(pathsOverlap);
      if (certain !== undefined) return { read: certain, writer };
      const possible = hitBy(pathsMaybeOverlap);
      return possible === undefined
        ? undefined
        : { read: possible, writer, wildcard: true };
    },
  });

  const order: GlobalItem[] = [];
  const cycles: string[][] = [];
  const done = new Set<string>();
  const path: string[] = [];
  const visit = (name: string): void => {
    if (done.has(name)) return;
    const at = path.indexOf(name);
    if (at >= 0) {
      cycles.push(path.slice(at));
      return;
    }
    path.push(name);
    for (const dep of dependencies.get(name) ?? []) visit(dep);
    path.pop();
    if (done.has(name)) return;
    done.add(name);
    const item = byName.get(name);
    if (item) order.push(item);
  };
  for (const item of items) visit(item.name.toUpperCase());
  return {
    order,
    declarationIndex,
    dependencies,
    // A cycle through a PROGRAM instance is reported as that instance
    cycles: cycles.filter((c) => !c.some((n) => unplaceable.has(n))),
    duplicates,
    unresolved,
    reads: readsOf,
    creationReads,
    libraryReads,
    initArgumentReads,
    initArgumentGlobals,
    fbInitReads: new Map(
      [...initReadsOf].map(([key, reads]) => [key, [...reads]]),
    ),
    programUsers: late,
    fbInitStoreReads,
  };
}

/**
 * The PROGRAMs whose one shared instance is created with the globals,
 * before the last of them; any other PROGRAM instance is created after
 * every global.
 */
function sharedPrograms(pous: CompilationUnit): string[] {
  const reached = programsReachedByName(pous);
  return pous.programs
    .map((p) => p.name.toUpperCase())
    .filter((p) => reached.has(p));
}

/**
 * The globals the creation of every shared PROGRAM instance needs, through
 * the globals they need in turn: none of them can be created after it.
 */
function programNeeds(
  pous: CompilationUnit,
  tracer: CallReadTracer,
  dependencies: ReadonlyMap<string, string[]>,
): Set<string> {
  const needed = new Set<string>();
  const stack = sharedPrograms(pous).flatMap((p) => [
    ...tracer.programReads(p).globals,
  ]);
  while (stack.length > 0) {
    const name = stack.pop()!;
    if (needed.has(name)) continue;
    needed.add(name);
    stack.push(...(dependencies.get(name) ?? []));
  }
  return needed;
}

/** What the creation of every shared PROGRAM instance reads. */
function allProgramReads(
  pous: CompilationUnit,
  tracer: CallReadTracer,
): Set<string> {
  return new Set(
    sharedPrograms(pous).flatMap((p) => [...tracer.programReads(p).globals]),
  );
}

/** The inputs of placeFbInitReaders, as orderGlobalBlocks gathers them. */
interface FbInitPlacement {
  names: readonly string[];
  dependencies: ReadonlyMap<string, string[]>;
  initReads: ReadonlyMap<string, string[]>;
  uses: (name: string) => boolean;
  /** What each global's creation reads. */
  readsOf: ReadonlyMap<string, string[]>;
  /** What each global's creation stores. */
  writesOf: ReadonlyMap<string, ReadonlySet<string>>;
  /** What the FB_init of each file-level global stores. */
  initWritesOf: ReadonlyMap<string, ReadonlySet<string>>;
  /** What the FB_init of every global stores. */
  allInitWrites: ReadonlyMap<string, ReadonlySet<string>>;
  /** The globals a PROGRAM instance's creation needs. */
  needed: ReadonlySet<string>;
  /** The globals a PROGRAM instance's creation reads. */
  programReads: ReadonlySet<string>;
  /** What `reader`'s initial value reads where `writer`'s FB_init stores: certainly, else possibly. */
  storeRead: (reader: string, writer: string) => FbInitStoreRead | undefined;
}

/**
 * The globals created after the PROGRAM instances (lateUsers), a global
 * reading what the FB_init of a file-level global stores among them where
 * that puts it after that FB_init: the instance itself stays before, no
 * PROGRAM instance needs the reader, and nothing else reads or stores what
 * the globals so moved store or are (moveSafe). A reader that cannot be
 * placed is refused where the store provably reaches what its initial value
 * reads, warned of where an index leaves that open; any other keeps its place.
 */
function placeFbInitReaders(p: FbInitPlacement): {
  late: Set<string>;
  fbInitStoreReads: Map<string, FbInitStoreRead>;
} {
  const { names, dependencies, initReads, uses } = p;
  // Each reader: the globals it reads that an FB_init stores, with the storer
  const readers = new Map<string, Array<{ read: string; writer: string }>>();
  for (const reader of names) {
    for (const read of p.readsOf.get(reader) ?? []) {
      for (const [writer, stored] of p.initWritesOf) {
        if (writer === reader || !stored.has(read)) continue;
        readers.set(reader, [...(readers.get(reader) ?? []), { read, writer }]);
      }
    }
  }
  const before = lateUsers(names, dependencies, initReads, uses);
  let late = before;
  const placed = new Set<string>();
  for (const reader of names) {
    const hits = readers.get(reader);
    if (hits === undefined || p.needed.has(reader)) continue;
    // Already after the PROGRAM instances, with its writers before them
    if (before.has(reader) && hits.every((h) => !before.has(h.writer))) {
      continue;
    }
    const trial = lateUsers(
      names,
      dependencies,
      initReads,
      (n) => uses(n) || placed.has(n) || n === reader,
    );
    const moved = [...trial].filter((n) => !before.has(n));
    if (
      readers.get(reader)!.some((h) => trial.has(h.writer)) ||
      [...placed].some((r) =>
        readers.get(r)!.some((h) => trial.has(h.writer)),
      ) ||
      !moveSafe(p, moved)
    ) {
      continue;
    }
    placed.add(reader);
    late = trial;
  }
  const fbInitStoreReads = new Map<string, FbInitStoreRead>();
  for (const [reader, hits] of readers) {
    for (const h of hits) {
      if (late.has(reader) && !late.has(h.writer)) continue;
      const found = p.storeRead(reader, h.writer);
      if (found === undefined) continue;
      if (found.wildcard !== true) {
        fbInitStoreReads.set(reader, found);
        break;
      }
      if (!fbInitStoreReads.has(reader)) fbInitStoreReads.set(reader, found);
    }
  }
  return { late, fbInitStoreReads };
}

/**
 * Creating the globals `moved` after the PROGRAM instances, their FB_init
 * with them, changes no value: no other global's creation or FB_init, and no
 * PROGRAM instance's creation, reads what they store, and nothing else
 * stores into them.
 */
function moveSafe(p: FbInitPlacement, moved: readonly string[]): boolean {
  const movedSet = new Set(moved);
  for (const m of moved) {
    const stores = new Set([
      ...(p.writesOf.get(m) ?? []),
      ...(p.allInitWrites.get(m) ?? []),
    ]);
    stores.delete(m);
    if ([...stores].some((g) => p.programReads.has(g))) return false;
    for (const g of p.names) {
      if (g === m) continue;
      const reads = [
        ...(p.readsOf.get(g) ?? []),
        ...(p.initReads.get(g) ?? []),
      ];
      if (reads.some((r) => stores.has(r))) return false;
      if (movedSet.has(g)) continue;
      const writes = [
        ...(p.writesOf.get(g) ?? []),
        ...(p.allInitWrites.get(g) ?? []),
      ];
      if (writes.includes(m)) return false;
    }
  }
  return true;
}
