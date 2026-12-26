// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The file-level globals a global's creation reads, through the code it runs.
 *
 * `x : INT := f.M()` runs M when x is created, so x must be created after f
 * and after every global M reads, also through the methods, functions,
 * function block bodies and property accessors M calls in turn. Creating an
 * FB instance runs its members' initial values (and those of FB members, at
 * any depth), so an FB global is created after the globals they read.
 *
 * Each body is one unit, for the exact function block instance it runs on:
 * the globals it reads itself, the globals whose address it takes, and the
 * units it runs. A global's reads are those of every unit reachable from it,
 * found with an explicit queue, so call depth and recursion between methods
 * cost no stack and give the same result in any order.
 *
 * A method runs on the instance's own type when the instance is a variable
 * of a function block type; through a pointer, a reference, a VAR_IN_OUT or
 * an interface it may run on any type that can be there (the declared type
 * and its descendants, or an interface's implementers), and each is
 * followed. A property read runs its getter, a write its setter. Taking an
 * address is not a read: it orders, but a cycle through it is not reported
 * (global-order.ts). A method called on a call result is reported. Library
 * code cannot read the project's globals, so it is not followed; which
 * library instances with FB_init it reads its archive records. A PROGRAM
 * that code calls (its body, a method or an action) runs on its one
 * instance, as a function block's code does.
 */

import type {
  AccessStep,
  Argument,
  AssignmentStatement,
  ASTNode,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  FunctionDeclaration,
  InterfaceDeclaration,
  MethodCallExpression,
  MethodDeclaration,
  NewExpression,
  PropertyDeclaration,
  RefAssignStatement,
  RefExpression,
  Statement,
  StructDefinition,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import {
  builtinMemoryFunction,
  writtenAddresses,
  type MemoryFunction,
} from "./memory-roles.js";
import {
  type GlobalAccess,
  accessPath,
  enumMemberSets,
  isEnumLiteralReference,
  pathsMaybeOverlap,
} from "./fb-init-stores.js";
import {
  PointerFlow,
  type PointerScope,
  creationPrograms,
  programAsBlock,
} from "./pointer-flow.js";
import { declarationNamed } from "../frontend/declaration-index.js";
import {
  loopIndices,
  namesSet,
  steadyStep,
  withoutRanges,
} from "./index-ranges.js";

/** A global value read and its path; `inexact` where the path is not known (the whole global). */
export type ValueRead = GlobalAccess & { inexact?: true };

/** The keys of what an archive records of a FUNCTION_BLOCK's code; a METHOD's is its upper-case name. */
export const CODE_KEYS = {
  /** The body (a call of the instance). */
  body: "()",
  /** The FB_init work of a new instance. */
  start: "__NEW",
  get: (property: string): string => `GET ${property.toUpperCase()}`,
  set: (property: string): string => `SET ${property.toUpperCase()}`,
} as const;

/** The library global instances with FB_init work that library code reads (upper-case names). */
export interface LibraryCodeReads {
  /** `upper` is such a global. */
  isGlobal(upper: string): boolean;
  /** What calling FUNCTION `upper` reads. */
  ofFunction(upper: string): readonly string[];
  /** What the code `key` (CODE_KEYS) of FUNCTION_BLOCK `block` reads; its bases' code included. */
  ofBlock(block: string, key: string): readonly string[];
  /** The keys recorded for FUNCTION_BLOCK `block`. */
  blockKeys(block: string): readonly string[];
  /** `block`, or a base of it, has a member `upper`. */
  hasMember(block: string, upper: string): boolean;
  /** What creating a value of type `upper` reads. */
  ofCreation(upper: string): readonly string[];
  /** FUNCTION `upper`, where it has a role. */
  memoryFunction(upper: string): MemoryFunction | undefined;
}

/** The library FUNCTION_BLOCKs, as programRun takes them. */
export interface LibraryBlocks {
  /** `upper` is one: its body counts as storing into its instance. */
  isBlock(upper: string): boolean;
  /** METHOD `method` of `block`, or of a base of it, is recorded to store into its instance. */
  storesInstance(block: string, method: string): boolean;
  /** Library FUNCTION `upper`, where it has a role. */
  memoryFunction(upper: string): MemoryFunction | undefined;
}

/** What a global's creation reads. */
export interface CallReads {
  /** The globals read, as `owner` maps them (upper-case). */
  globals: Set<string>;
  /** The globals of `globals` whose value is read, not only stored into (fbInitReads). */
  values?: Set<string>;
  /** Each read of `values`, with the path read (fbInitReads). */
  valuePaths?: ValueRead[];
  /** The globals stored into: by name, through a pointer or reference, or bound to an in/out. */
  writes?: Set<string>;
  /** The library global instances with FB_init work read (LibraryCodeReads). */
  library?: Set<string>;
  /**
   * The members of global instances that code called on them reads, and does
   * not store into before or after, with their path (fbInitReads).
   */
  memberReads?: GlobalAccess[];
  /** The first call met whose code cannot be known, and why. */
  unresolved?: { node: ASTNode; reason: string };
}

/** What the bodies a task's program runs do with the globals. */
export interface ProgramRun {
  /** Each value read by a path known exactly. */
  reads: GlobalAccess[];
  /** Each store by name, at a path known exactly. */
  writes: GlobalAccess[];
  /** Each body run on a function block instance held in a global or VAR_STAT that stores into it. */
  instanceBodies: InstanceRun[];
  /** Each use of a VAR_STAT by name. */
  statics: StaticUse[];
}

/** A body run on the instance at `path` (index-ranges.ts) of the storage of `root`. */
export interface InstanceRun {
  root: string;
  path: string[];
  body: string;
}

/** A read of or store by name into the VAR_STAT `variable` at a path known here. */
export interface StaticUse {
  variable: string;
  path: string[];
  store: boolean;
}

/** A place in the storage of `root`. */
interface Place {
  root: string;
  at: string[];
}

/** A body run on what a VAR_IN_OUT refers to, or with some of its own bound (`bindsOf`). */
interface BoundRun {
  key: string;
  root?: string;
  at?: string[];
  binds?: ReadonlyMap<string, Place>;
}

/** A body run on an instance; `at` is where it lies, for one of a type known exactly. */
interface RootRun {
  key: string;
  root: string;
  at?: string[];
}

/** One body: what it reads itself, and which bodies it runs. */
interface Unit {
  reads: Set<string>;
  /** The globals of `reads` whose value is read (not only stored into). */
  values: Set<string>;
  /** Each read of `values`, with the path read (fb-init-stores.ts). */
  valuePaths: ValueRead[];
  writes: Set<string>;
  /** The library global instances with FB_init work read. */
  library: Set<string>;
  /** Each store by name into a global that is no reference, with its path. */
  writePaths: GlobalAccess[];
  runs: Set<string>;
  /** Of `runs`, those of one of several types the instance may have. */
  perhaps?: Set<string>;
  /** The body stores into a member of the instance it runs on. */
  selfWrites?: true;
  /** Bodies run on an instance reached from a global, or (SELF) from this one. */
  rootRuns?: RootRun[];
  /** Bodies run on or with a VAR_IN_OUT, for programRun. */
  boundRuns?: BoundRun[];
  /** Each use of a VAR_STAT by name. */
  statics?: StaticUse[];
  /** Bodies run on an instance held at the known path `at` of a global or (SELF) of this instance. */
  heldRuns?: Array<{ key: string; root: string; at: string[] }>;
  /** The paths read of the instance the body runs on. */
  selfReads?: string[][];
  /** The paths stored into of that instance; an empty one is an unknown part. */
  selfStores?: string[][];
  unresolved?: { node: ASTNode; reason: string };
}

/** The most runs heldInstanceRuns follows from one body. */
const MOST_BOUND_RUNS = 4096;

/** The root of a receiver that is the instance the code runs on. */
const SELF = "\u0000self";

/** Before the key of a VAR_IN_OUT (`Z`, a block's `.Z`): the root of a receiver that is what it refers to. */
const PARAM = "\u0000param:";

/** Among the globals written: a VAR_STAT, which no global's name reaches. */
const STATIC = "\u0000static";

/** The variables a body sees besides the globals. */
interface Context {
  /** The function block whose code this is (its members are in scope). */
  fb?: FunctionBlockDeclaration;
  /** The exact type of the instance the code runs on (`fb` or a descendant). */
  self?: FunctionBlockDeclaration;
  /** The blocks of the method or function itself. */
  blocks: readonly VarBlock[];
  /** The method, function or accessor name, which holds its result. */
  result?: string;
  /** The body's key for its locals' pointer cells (pointer-flow.ts). */
  pou?: string;
  /** Accesses written to (assignment targets, output captures). */
  writes: ReadonlySet<ASTNode>;
  /** Accesses rebound (`r REF= x` targets): their referents are not written. */
  rebinds?: ReadonlySet<ASTNode>;
  /** Accesses bound to a callee's VAR_IN_OUT (or an unknown callee's): it may store into them. */
  stores?: ReadonlySet<ASTNode>;
}

/** A type as far as calls need it: an array, or a name behind references. */
type Ty =
  | { array: Ty }
  | {
      /** Upper-case type name. */
      name: string;
      /** Reference levels, outermost first (`pointer_to`, `reference_to`, ...). */
      refs: readonly string[];
    };

/** A type the walk cannot follow, in a project type, so a call on it is unknown. */
const UNKNOWN = "unknown";
type Typed = Ty | typeof UNKNOWN | undefined;

/** A value's type and the function blocks its instance may have. */
interface Receiver {
  ty: Typed;
  /** The instance may be of a descendant (or implementer) of the type. */
  dynamic: boolean;
  /** The exact instance types, when known otherwise (an interface bound to one). */
  exact?: FunctionBlockDeclaration[];
  /** A REFERENCE TO reached through a path: the globals it may refer to. */
  refTargets?: ReadonlySet<string>;
  /** The global whose storage holds the value (SELF: the running instance's). */
  root?: string;
  /** The path of the value in the storage of `root`, where known. */
  at?: string[];
}

/** Follows what globals' creation reads through the POUs of `ast`. */
export class CallReadTracer {
  private readonly fbs = new Map<string, FunctionBlockDeclaration>();
  /** The CONFIGURATION (and RESOURCE) globals' names (upper-case). */
  private readonly configurationNames: string[];
  /** Each PROGRAM as its one instance (pointer-flow.ts programAsBlock). */
  private readonly programs = new Map<string, FunctionBlockDeclaration>();
  private readonly functions = new Map<string, FunctionDeclaration>();
  private readonly interfaces = new Map<string, InterfaceDeclaration>();
  private readonly structs = new Map<string, StructDefinition>();
  private readonly aliases = new Map<string, TypeReference>();
  /** Named array types → their element type. */
  private readonly arrays = new Map<string, TypeReference>();
  /** Each function block's project descendants (upper-case keys). */
  private readonly descendants = new Map<string, FunctionBlockDeclaration[]>();
  /** Interface names any project function block implements (upper-case). */
  private readonly implemented = new Set<string>();
  private readonly units = new Map<string, Unit>();
  /** Each unit's full reach, computed once by a whole walk. */
  private readonly closures = new Map<string, CallReads>();
  /** Whether each unit, or one it runs on its own instance, stores into it. */
  private readonly selfWriters = new Map<string, boolean>();
  /** The root of the receiver whose bodies the walk is running, if any. */
  private runRoot: string | undefined;
  /** Where in a root's storage the instance lies whose bodies the walk is running. */
  private runHeld: { root: string; at: string[] } | undefined;
  /** The type of that instance is not known exactly. */
  private runInexact = false;
  /** The call whose bodies the walk is running, and the body it is in. */
  private runCall:
    | { call: FunctionCallExpression | MethodCallExpression; ctx: Context }
    | undefined;
  /** What the VAR_IN_OUTs of the body being run are bound to. */
  private runBinds: ReadonlyMap<string, Place> | undefined;
  /** Each VAR_STAT by the key that stands for it as a root. */
  private readonly statics = new Map<
    string,
    { name: string; decl: VarDeclaration }
  >();
  private readonly staticKeys = new Map<VarDeclaration, Map<string, string>>();
  /** The control variables of FOR loops, by the values they take there. */
  private readonly loopSteps = new Map<ASTNode, string>();
  /** The names code may set (index-ranges.ts). */
  private setNames?: ReadonlySet<string>;
  /** What each unit reads and stores of the instance it runs on. */
  private readonly selfAccesses = new Map<
    string,
    { reads: string[][]; stores: string[][] }
  >();
  /** How each unit key is built, registered when first named. */
  private readonly builders = new Map<string, () => Unit>();
  /** What each pointer may point to. */
  private readonly flow: PointerFlow;
  /** The code that can run while globals are created, and their initial values. */
  private readonly creationCode: ASTNode[] = [];
  /** Globals (upper-case) that code may store into, bind or take the address of. */
  private settable?: Set<string>;
  /** Upper-cased enumeration type names → their member names. */
  private readonly enumMembers: ReadonlyMap<string, ReadonlySet<string>>;

  constructor(
    private readonly ast: CompilationUnit,
    /** Every name a global is reached by → the global (upper-case). */
    private readonly owner: ReadonlyMap<string, string>,
    /** Each global's declaration (upper-case keys). */
    private readonly globals: ReadonlyMap<string, VarDeclaration>,
    /** Feature fb_init: an instance a body creates runs its FB_init there. */
    private readonly fbInit = false,
    /** What library code reads, where that matters. */
    private readonly library?: LibraryCodeReads,
    /** For programRun only: without them, no VAR_IN_OUT is followed. */
    private readonly libraryBlocks?: LibraryBlocks,
  ) {
    this.flow = new PointerFlow(ast, owner, globals);
    this.enumMembers = enumMemberSets(ast);
    // A PROGRAM no such code names runs after every global exists
    this.creationCode.push(
      ...ast.functions,
      ...ast.functionBlocks,
      ...ast.functionBlocks.flatMap((fb) => [
        ...fb.actions,
        ...fb.properties.flatMap((p) => [
          ...(p.getterVarBlocks ?? []),
          ...(p.setterVarBlocks ?? []),
        ]),
      ]),
      ...ast.actions,
      ...ast.types,
      ...ast.globalVarBlocks,
      ...ast.configurations.flatMap((c) => c.varBlocks),
      ...creationPrograms(ast),
    );
    for (const p of ast.programs) {
      this.programs.set(p.name.toUpperCase(), programAsBlock(p));
    }
    this.configurationNames = ast.configurations.flatMap((c) =>
      c.varBlocks.flatMap((b) =>
        b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
      ),
    );
    for (const fb of ast.functionBlocks) {
      this.fbs.set(fb.name.toUpperCase(), fb);
    }
    for (const f of ast.functions) this.functions.set(f.name.toUpperCase(), f);
    for (const i of ast.interfaces) {
      this.interfaces.set(i.name.toUpperCase(), i);
      for (const alias of i.aliases ?? []) {
        this.interfaces.set(alias.toUpperCase(), i);
      }
    }
    for (const t of ast.types) {
      const def = t.definition;
      const upper = t.name.toUpperCase();
      if (def.kind === "StructDefinition") this.structs.set(upper, def);
      else if (def.kind === "TypeReference") this.aliases.set(upper, def);
      else if (def.kind === "ArrayDefinition") {
        this.arrays.set(upper, def.elementType);
      }
    }
    for (const fb of ast.functionBlocks) {
      for (const base of this.chain(fb).slice(1)) {
        const key = base.name.toUpperCase();
        this.descendants.set(key, [...(this.descendants.get(key) ?? []), fb]);
      }
      for (const i of fb.implements ?? []) {
        this.implemented.add(i.toUpperCase());
        const declared = this.interfaces.get(i.toUpperCase());
        if (declared !== undefined) {
          this.implemented.add(declared.name.toUpperCase());
        }
      }
    }
  }

  /** What creating the global `decl`, named `self`, reads through code. */
  globalReads(
    decl: VarDeclaration,
    self: string,
    /** `creation` leaves out the FB_init arguments; `arguments` only walks them. */
    part: "all" | "creation" | "arguments" = "all",
  ): CallReads {
    const start = `g:${part}:${self}`;
    this.builders.set(start, () => {
      const unit = this.newUnit();
      const creation = part !== "arguments";
      const args = part !== "creation";
      const ctx = this.withStores({ blocks: [], writes: new Set() }, [
        ...(creation && decl.initialValue ? [decl.initialValue] : []),
        ...(args ? (decl.fbInitArguments ?? []).map((a) => a.value) : []),
      ]);
      // An interface bound to an instance (`itf : I := inst`) reads nothing
      if (
        creation &&
        decl.initialValue &&
        !this.bindsInterface(this.tyOf(decl.type), decl.initialValue)
      ) {
        this.initializer(decl.initialValue, decl.type, ctx, unit);
      }
      if (args) {
        for (const a of decl.fbInitArguments ?? []) {
          this.walk(a.value, ctx, unit);
        }
      }
      if (creation) {
        for (const key of this.typeUnits(this.tyOf(decl.type))) {
          unit.runs.add(key);
        }
      }
      return unit;
    });
    this.units.delete(start);
    const unit = this.unit(start);
    const out: CallReads = {
      globals: new Set(),
      writes: new Set(unit.writes),
      library: new Set(unit.library),
    };
    // The value naming itself is not a read through code
    for (const g of unit.reads) {
      if (g !== self) out.globals.add(g);
    }
    if (unit.unresolved) out.unresolved = unit.unresolved;
    for (const r of unit.rootRuns ?? []) {
      if (r.root !== SELF && this.writesSelf(r.key)) out.writes!.add(r.root);
    }
    for (const key of unit.runs) {
      const reached = this.closure(key);
      for (const g of reached.globals) out.globals.add(g);
      for (const g of reached.library ?? []) out.library!.add(g);
      for (const g of reached.writes ?? []) out.writes!.add(g);
      if (reached.unresolved) out.unresolved ??= reached.unresolved;
    }
    return out;
  }

  /**
   * What the start-up FB_init work of the global `decl` reads or stores:
   * the FB_init of each function block held in it by value (members of FB
   * members, array elements and STRUCT fields included), through the code it
   * calls. It runs once the global's storage segment is created.
   */
  fbInitReads(decl: VarDeclaration): CallReads {
    const unit = this.newUnit();
    this.runFbInits(unit, this.tyOf(decl.type));
    const out: CallReads = {
      globals: new Set(),
      values: new Set(),
      valuePaths: [],
      writes: new Set(),
    };
    for (const key of unit.runs) {
      const reached = this.closure(key);
      for (const g of reached.globals) out.globals.add(g);
      for (const g of reached.values ?? []) out.values!.add(g);
      out.valuePaths!.push(...(reached.valuePaths ?? []));
      for (const g of reached.writes ?? []) out.writes!.add(g);
      if (reached.unresolved) out.unresolved ??= reached.unresolved;
    }
    out.memberReads = this.heldMemberReads(unit);
    return out;
  }

  /**
   * The members of global instances that the bodies `start` runs read by
   * calling code of the instance. One such code may store into is left out: it
   * may have set it, whatever the order.
   */
  private heldMemberReads(start: Unit): GlobalAccess[] {
    const reads: GlobalAccess[] = [];
    const stores: GlobalAccess[] = [];
    const queue = [...start.runs];
    const seen = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      const unit = this.unit(queue[i]!);
      for (const { key, root, at } of unit.heldRuns ?? []) {
        if (root === SELF || this.statics.has(root)) continue;
        const own = this.selfAccessesOf(key);
        for (const path of own.reads) {
          reads.push({ global: root, path: [...at, ...path] });
        }
        for (const path of own.stores) {
          stores.push({ global: root, path: [...at, ...path] });
        }
      }
      for (const next of unit.runs) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return reads.filter(
      (r) =>
        !stores.some(
          (s) => s.global === r.global && pathsMaybeOverlap(s.path, r.path),
        ),
    );
  }

  /** What unit `key`, and the bodies it runs on parts of its own instance, access of that instance. */
  private selfAccessesOf(key: string): {
    reads: string[][];
    stores: string[][];
  } {
    const known = this.selfAccesses.get(key);
    if (known !== undefined) return known;
    const out: { reads: string[][]; stores: string[][] } = {
      reads: [],
      stores: [],
    };
    this.selfAccesses.set(key, out); // a cycle adds nothing
    const unit = this.unit(key);
    out.reads.push(...(unit.selfReads ?? []));
    out.stores.push(...(unit.selfStores ?? []));
    for (const run of unit.heldRuns ?? []) {
      if (run.root !== SELF || run.key === key) continue;
      const inner = this.selfAccessesOf(run.key);
      out.reads.push(...inner.reads.map((p) => [...run.at, ...p]));
      out.stores.push(...inner.stores.map((p) => [...run.at, ...p]));
    }
    return out;
  }

  /** Run in `unit` the FB_init of each function block a new value of type `type` holds. */
  private runFbInits(unit: Unit, type: Typed): void {
    const seen = new Set<string>();
    const visit = (ty: Typed): void => {
      if (ty === undefined || ty === UNKNOWN) return;
      if ("array" in ty) return visit(ty.array);
      if (ty.refs.length > 0) return;
      if (seen.has(ty.name)) return;
      seen.add(ty.name);
      const base = this.deAlias(ty);
      if (base !== ty) return visit(base);
      const struct = this.structs.get(ty.name);
      if (struct !== undefined) {
        for (const field of struct.fields) visit(this.tyOf(field.type));
        return;
      }
      const fb = this.fbs.get(ty.name);
      if (fb === undefined) {
        this.runLibraryBlock(unit, ty.name, CODE_KEYS.start);
        return;
      }
      this.runLibraryBlock(unit, this.libraryBase(fb), CODE_KEYS.start);
      for (const owner of this.chain(fb)) {
        const init = declarationNamed(owner.methods, "FB_INIT");
        if (init !== undefined) this.runMethod(unit, owner, init, fb);
        for (const block of owner.varBlocks) {
          if (
            block.blockType === "VAR_EXTERNAL" ||
            block.blockType === "VAR_IN_OUT"
          ) {
            continue;
          }
          for (const d of block.declarations) visit(this.tyOf(d.type));
        }
        // A METHOD's VAR_INST is stored in the instance
        for (const block of owner.methods.flatMap((m) => m.varBlocks)) {
          if (block.blockType !== "VAR_INST") continue;
          for (const d of block.declarations) visit(this.tyOf(d.type));
        }
      }
    };
    const saved = this.runCall;
    this.runCall = undefined;
    this.onRoot(undefined, () => visit(type));
    this.runCall = saved;
  }

  /** A body creates a value of `type`: its initial values and, with fb_init, its FB_init run. */
  private createValue(unit: Unit, type: TypeReference | undefined): void {
    const ty = this.tyOf(type);
    for (const key of this.typeUnits(ty)) unit.runs.add(key);
    if (this.fbInit) this.runFbInits(unit, ty);
  }

  /**
   * What creating the instance of PROGRAM `upper` reads: its members'
   * initial values and FB members' creation (programKey names it), and the
   * globals its VAR_EXTERNALs bind by address.
   */
  programReads(upper: string): CallReads {
    const program = this.programs.get(upper);
    if (program === undefined) return { globals: new Set() };
    const key = `I:${programKey(upper)}`;
    if (!this.builders.has(key)) {
      this.builders.set(key, () => this.instanceUnit(program));
    }
    const reached = this.closure(key);
    const out: CallReads = {
      globals: new Set(
        [...reached.globals].filter((g) => g !== programKey(upper)),
      ),
      ...(reached.unresolved ? { unresolved: reached.unresolved } : {}),
    };
    // Its constructor takes the CONFIGURATION globals of its VAR_EXTERNALs by address
    const configured = new Set(
      this.configurationNames.filter((n) => this.owner.has(n)),
    );
    for (const block of program.varBlocks) {
      if (block.blockType !== "VAR_EXTERNAL") continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          const g = this.owner.get(name.toUpperCase());
          if (g !== undefined && configured.has(g)) out.globals.add(g);
        }
      }
    }
    return out;
  }

  /**
   * What a task running PROGRAM `upper` does with the globals: its body and
   * all it certainly calls.
   */
  programRun(upper: string): ProgramRun {
    const out: ProgramRun = {
      reads: [],
      writes: [],
      instanceBodies: [],
      statics: [],
    };
    const program = this.programs.get(upper);
    if (program === undefined) return out;
    const start = this.newUnit();
    this.runBody(start, program);
    const queue = [...start.runs];
    const seen = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      const unit = this.unit(queue[i]!);
      out.reads.push(...unit.valuePaths.filter((r) => r.inexact !== true));
      out.writes.push(...unit.writePaths);
      out.statics.push(...(unit.statics ?? []));
      out.instanceBodies.push(...this.heldInstanceRuns(queue[i]!));
      for (const next of unit.runs) {
        if (seen.has(next) || unit.perhaps?.has(next) === true) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return out;
  }

  /**
   * The bodies that unit `start` runs on instances held in a global or
   * VAR_STAT and that store into them, with those they run on instances held
   * inside or handed over as a VAR_IN_OUT.
   */
  private heldInstanceRuns(start: string): InstanceRun[] {
    const out: InstanceRun[] = [];
    const seen = new Set<string>();
    const queue: Array<{
      key: string;
      self?: Place;
      binds: ReadonlyMap<string, Place>;
    }> = [{ key: start, binds: new Map() }];
    for (let i = 0; i < queue.length && i < MOST_BOUND_RUNS; i++) {
      const { key, self, binds } = queue[i]!;
      const unit = this.unit(key);
      const place = ({ root, at }: Place): Place | undefined => {
        if (root.startsWith(PARAM)) {
          const bound = binds.get(root.slice(PARAM.length));
          return bound && { root: bound.root, at: [...bound.at, ...at] };
        }
        if (root !== SELF) return { root, at };
        const held = this.staticMember(key, at);
        if (held !== undefined) return { root: held, at: at.slice(1) };
        return self && { root: self.root, at: [...self.at, ...at] };
      };
      const runs: BoundRun[] = [
        ...(unit.rootRuns ?? []),
        ...(unit.boundRuns ?? []),
      ];
      for (const run of runs) {
        if (unit.perhaps?.has(run.key) === true) continue;
        const { root, at } = run;
        const on =
          root === undefined || at === undefined
            ? undefined
            : place({ root, at });
        const given = new Map<string, Place>();
        // Code of the same instance sees what its VAR_IN_OUTs refer to
        if (root === SELF && at?.length === 0) {
          for (const [name, to] of binds) {
            if (name.startsWith(".")) given.set(name, to);
          }
        }
        for (const [name, bound] of run.binds ?? []) {
          const to = place(bound);
          if (to !== undefined) given.set(name, to);
        }
        if (on === undefined && given.size === 0) continue;
        const id = [
          run.key,
          ...(on === undefined ? [] : [on.root, ...on.at]),
          ...[...given].flatMap(([n, p]) => ["=", n, p.root, ...p.at]),
        ].join("\u0001");
        if (seen.has(id)) continue;
        seen.add(id);
        if (on !== undefined && this.writesSelf(run.key)) {
          out.push({ root: on.root, path: on.at, body: run.key });
        }
        queue.push({
          key: run.key,
          ...(on !== undefined ? { self: on } : {}),
          binds: given,
        });
      }
    }
    return out;
  }

  /** The VAR_STAT of its block that body `key` reaches at the path `at` of its instance. */
  private staticMember(key: string, at: readonly string[]): string | undefined {
    const name = at[0]?.startsWith(".") === true ? at[0].slice(1) : undefined;
    const owner = /:([^.@]+)/.exec(key)?.[1];
    const fb =
      owner === undefined
        ? undefined
        : (this.fbs.get(owner) ?? this.programs.get(owner));
    if (name === undefined || fb === undefined) return undefined;
    for (const { varBlocks } of this.chain(fb)) {
      for (const block of varBlocks) {
        const decl = declarationOf(block, name);
        if (decl !== undefined) return this.staticKey(block, decl, name);
      }
    }
    return undefined;
  }

  /** What stands for the variable `upper` of `block` as a root, when it is a VAR_STAT that may change. */
  private staticKey(
    block: VarBlock,
    decl: VarDeclaration,
    upper: string,
  ): string | undefined {
    if (block.isStatic !== true || block.isConstant) return undefined;
    let keys = this.staticKeys.get(decl);
    if (keys === undefined) {
      this.staticKeys.set(decl, (keys = new Map<string, string>()));
    }
    let key = keys.get(upper);
    if (key === undefined) {
      key = `${STATIC}:${this.statics.size}`;
      keys.set(upper, key);
      const name = decl.names.find((n) => n.toUpperCase() === upper) ?? upper;
      this.statics.set(key, { name, decl });
    }
    return key;
  }

  /** The VAR_STAT that `variable` of a StaticUse or `root` of an InstanceRun stands for. */
  staticVariable(
    key: string,
  ): { name: string; decl: VarDeclaration } | undefined {
    return this.statics.get(key);
  }

  /** What every unit reachable from `key` reads (cached whole). */
  private closure(key: string): CallReads {
    const known = this.closures.get(key);
    if (known) return known;
    const out: CallReads = {
      globals: new Set(),
      values: new Set(),
      valuePaths: [],
      writes: new Set(),
      library: new Set(),
    };
    const seen = new Set<string>([key]);
    const queue = [key];
    for (let i = 0; i < queue.length; i++) {
      const unit = this.unit(queue[i]!);
      for (const g of unit.reads) out.globals.add(g);
      for (const g of unit.values) out.values!.add(g);
      out.valuePaths!.push(...unit.valuePaths);
      for (const g of unit.writes) out.writes!.add(g);
      for (const g of unit.library) out.library!.add(g);
      // A method or body run on a global's instance that stores into it
      for (const r of unit.rootRuns ?? []) {
        if (r.root !== SELF && this.writesSelf(r.key)) out.writes!.add(r.root);
      }
      if (unit.unresolved) out.unresolved ??= unit.unresolved;
      for (const next of unit.runs) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    this.closures.set(key, out);
    return out;
  }

  private newUnit(): Unit {
    return {
      reads: new Set(),
      values: new Set(),
      valuePaths: [],
      writes: new Set(),
      library: new Set(),
      writePaths: [],
      runs: new Set(),
    };
  }

  /** The library FUNCTION_BLOCK `fb`'s chain of project blocks extends, if any. */
  private libraryBase(fb: FunctionBlockDeclaration): string | undefined {
    return this.chain(fb).at(-1)?.extends?.toUpperCase();
  }

  /** `fb` inherits a member `upper` from a library's FUNCTION_BLOCK. */
  private libraryMember(
    fb: FunctionBlockDeclaration | undefined,
    upper: string,
  ): boolean {
    const base = fb && this.libraryBase(fb);
    return base !== undefined && this.library?.hasMember(base, upper) === true;
  }

  /** `unit` runs the code `key` of a library's FUNCTION_BLOCK. */
  private runLibraryBlock(
    unit: Unit,
    block: string | undefined,
    key: string,
  ): void {
    if (block === undefined || this.library === undefined) return;
    for (const g of this.library.ofBlock(block, key)) unit.library.add(g);
  }

  /** `unit` runs `key` of the instance reached as `r`, when its type is a library's FUNCTION_BLOCK. */
  private runLibraryInstance(unit: Unit, r: Receiver, key: string): void {
    if (this.library === undefined) return;
    const base =
      r.ty === undefined || r.ty === UNKNOWN ? undefined : this.deAlias(r.ty);
    if (base === undefined || base === UNKNOWN || "array" in base) return;
    this.runLibraryBlock(unit, base.name, key);
  }

  /** What calling FUNCTION `f` of the unit reads. */
  functionReads(f: FunctionDeclaration): CallReads {
    const start = this.newUnit();
    this.runFunction(start, f);
    return this.reached(start);
  }

  /** What creating an instance of the unit's `fb` reads. */
  creationReads(fb: FunctionBlockDeclaration): CallReads {
    const start = this.newUnit();
    for (const key of this.typeUnits({ name: fb.name.toUpperCase(), refs: [] }))
      start.runs.add(key);
    return this.reached(start);
  }

  /** What each code of an instance of the unit's `fb` reads, by its key (CODE_KEYS). */
  blockReads(fb: FunctionBlockDeclaration): Map<string, CallReads> {
    const out = new Map<string, CallReads>();
    const add = (key: string, run: (unit: Unit) => void): void => {
      if (out.has(key)) return;
      const start = this.newUnit();
      run(start);
      out.set(key, this.reached(start));
    };
    add(CODE_KEYS.body, (u) => this.runBody(u, fb));
    add(CODE_KEYS.start, (u) =>
      this.runFbInits(u, { name: fb.name.toUpperCase(), refs: [] }),
    );
    for (const owner of this.chain(fb)) {
      for (const m of owner.methods) {
        add(m.name.toUpperCase(), (u) => this.runMethod(u, owner, m, fb));
      }
      for (const p of owner.properties) {
        add(CODE_KEYS.get(p.name), (u) =>
          this.runProperty(u, fb, p.name, false),
        );
        add(CODE_KEYS.set(p.name), (u) =>
          this.runProperty(u, fb, p.name, true),
        );
      }
    }
    const base = this.libraryBase(fb);
    if (base !== undefined) {
      for (const key of this.library?.blockKeys(base) ?? []) {
        add(key, (u) => this.runLibraryBlock(u, base, key));
      }
    }
    return out;
  }

  /** All that `start`, which reads nothing itself but library globals, runs. */
  private reached(start: Unit): CallReads {
    const values = new Set<string>();
    const library = new Set(start.library);
    for (const key of start.runs) {
      const found = this.closure(key);
      for (const g of found.values ?? []) values.add(g);
      for (const g of found.library ?? []) library.add(g);
    }
    return { globals: values, values, library };
  }

  /**
   * Records that `unit` reaches global `g`, its value read unless `value` is
   * false: at `path`, or with none the whole global, not known exactly.
   */
  private addRead(unit: Unit, g: string, value = true, path?: string[]): void {
    unit.reads.add(g);
    if (!value) return;
    unit.values.add(g);
    unit.valuePaths.push(
      path === undefined
        ? { global: g, path: [], inexact: true }
        : { global: g, path },
    );
  }

  private unit(key: string): Unit {
    let unit = this.units.get(key);
    if (unit === undefined) {
      unit = this.builders.get(key)?.() ?? this.newUnit();
      this.units.set(key, unit);
    }
    return unit;
  }

  /** Name a unit, registering how it is built. */
  private run(unit: Unit, key: string, build: () => Unit): void {
    const upper = key.toUpperCase();
    if (!this.builders.has(upper)) this.builders.set(upper, build);
    unit.runs.add(upper);
    const param = this.runRoot?.startsWith(PARAM) === true;
    const binds = this.runBinds;
    if (param || (binds !== undefined && binds.size > 0)) {
      const at = this.runInexact ? undefined : this.runHeld?.at;
      (unit.boundRuns ??= []).push({
        key: upper,
        ...(this.runRoot !== undefined ? { root: this.runRoot } : {}),
        ...(at !== undefined ? { at } : {}),
        ...(binds !== undefined ? { binds } : {}),
      });
    }
    if (param) return;
    if (this.runRoot !== undefined) {
      const at = this.runInexact ? undefined : this.runHeld?.at;
      (unit.rootRuns ??= []).push({
        key: upper,
        root: this.runRoot,
        ...(at !== undefined ? { at } : {}),
      });
    }
    if (this.runHeld !== undefined) {
      const { root, at } = this.runHeld;
      (unit.heldRuns ??= []).push({ key: upper, root, at: withoutRanges(at) });
    }
  }

  /** Run `body`, what the call `call` in the body `ctx` runs. */
  private onCall(
    call: FunctionCallExpression | MethodCallExpression,
    ctx: Context,
    body: () => void,
  ): void {
    const saved = this.runCall;
    this.runCall = { call, ctx };
    try {
      body();
    } finally {
      this.runCall = saved;
    }
  }

  /**
   * Run `body`, which runs the POU that declares `blocks`, with its
   * VAR_IN_OUTs bound to the variables the call gives; each is named after
   * `prefix`.
   */
  private withBinds(
    blocks: readonly VarBlock[],
    prefix: "" | ".",
    body: () => void,
  ): void {
    const saved = this.runBinds;
    this.runBinds = this.bindsOf(blocks, prefix);
    try {
      body();
    } finally {
      this.runBinds = saved;
    }
  }

  private bindsOf(
    blocks: readonly VarBlock[],
    prefix: "" | ".",
  ): ReadonlyMap<string, Place> | undefined {
    if (this.libraryBlocks === undefined || this.runCall === undefined) {
      return undefined;
    }
    const params = blocks
      .filter(
        (b) => b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT",
      )
      .flatMap((b) =>
        b.declarations.flatMap((d) =>
          d.names.map((n) => ({
            name: n.toUpperCase(),
            inOut: b.blockType === "VAR_IN_OUT",
          })),
        ),
      );
    if (!params.some((p) => p.inOut)) return undefined;
    const { call, ctx } = this.runCall;
    const given = call.arguments.filter((a) => !a.isOutput);
    const named = new Set(given.flatMap((a) => a.name?.toUpperCase() ?? []));
    const free = params.filter((p) => !named.has(p.name));
    const binds = new Map<string, Place>();
    for (const arg of given) {
      const upper = arg.name?.toUpperCase();
      const param =
        upper === undefined
          ? free.shift()
          : params.find((p) => p.name === upper);
      let { value } = arg;
      while (value.kind === "ParenthesizedExpression") value = value.expression;
      if (param?.inOut !== true || value.kind !== "VariableExpression") {
        continue;
      }
      const { root, at } = this.receiverOf(value, ctx, this.newUnit());
      if (root !== undefined && at !== undefined) {
        binds.set(`${prefix}${param.name}`, { root, at });
      }
    }
    return binds;
  }

  /**
   * Run `body` with the bodies it runs recorded as run on `root`'s instance,
   * at the path `at` of its storage where known.
   */
  private onRoot(
    root: string | undefined,
    body: () => void,
    at?: string[],
  ): void {
    const saved = this.runRoot;
    this.runRoot = root;
    try {
      this.onHeld(root, at, body);
    } finally {
      this.runRoot = saved;
    }
  }

  /** As onRoot, for the reads and stores of an instance's members only. */
  private onHeld(
    root: string | undefined,
    at: string[] | undefined,
    body: () => void,
  ): void {
    const saved = this.runHeld;
    this.runHeld =
      root === undefined || at === undefined ? undefined : { root, at };
    try {
      body();
    } finally {
      this.runHeld = saved;
    }
  }

  /** As onRoot, on the instance reached as `r`. */
  private onInstance(r: Receiver, body: () => void): void {
    const base =
      r.ty === undefined || r.ty === UNKNOWN ? undefined : this.deAlias(r.ty);
    const saved = this.runInexact;
    this.runInexact =
      r.exact?.length !== 1 &&
      (base === undefined ||
        base === UNKNOWN ||
        "array" in base ||
        !this.fbs.has(base.name));
    try {
      this.onRoot(r.root, body, r.at);
    } finally {
      this.runInexact = saved;
    }
  }

  /** The body stores into its own instance, at `path` where known. */
  private storesSelf(unit: Unit, path: string[] | undefined): void {
    unit.selfWrites = true;
    (unit.selfStores ??= []).push(path ?? []);
  }

  /** Unit `key`, or a body it runs on its own instance, stores into that instance. */
  private writesSelf(key: string): boolean {
    const known = this.selfWriters.get(key);
    if (known !== undefined) return known;
    this.selfWriters.set(key, false); // a cycle adds nothing
    const unit = this.unit(key);
    const result =
      unit.selfWrites === true ||
      (unit.rootRuns ?? []).some(
        (r) => r.root === SELF && this.writesSelf(r.key),
      );
    this.selfWriters.set(key, result);
    return result;
  }

  /** `ctx` with the accesses the calls in `roots` bind to an in/out. */
  private withStores(ctx: Context, roots: readonly ASTNode[]): Context {
    const scope = this.scopeOf(ctx);
    const stores = new Set<ASTNode>();
    for (const root of roots) {
      walkAST(root, (node) => {
        if (
          node.kind === "FunctionCallExpression" ||
          node.kind === "MethodCallExpression"
        ) {
          const call = node as FunctionCallExpression | MethodCallExpression;
          for (const value of this.flow.inOutArguments(call, scope)) {
            if (value.kind === "VariableExpression") stores.add(value);
          }
        }
      });
    }
    return stores.size > 0 ? { ...ctx, stores } : ctx;
  }

  private bodyUnit(
    roots: readonly Statement[],
    ctx: Omit<Context, "writes">,
    /** The type of the result the body creates, if any. */
    resultType?: TypeReference,
  ): Unit {
    const unit = this.newUnit();
    const full = this.withStores(
      {
        ...ctx,
        writes: writtenAccesses(roots),
        rebinds: reboundAccesses(roots),
      },
      [
        ...roots,
        ...ctx.blocks.flatMap((b) =>
          b.declarations.flatMap((d) => [
            ...(d.initialValue ? [d.initialValue] : []),
            ...(d.fbInitArguments ?? []).map((a) => a.value),
          ]),
        ),
      ],
    );
    const steps = loopIndices(
      roots,
      (node) => full.writes.has(node) || full.stores?.has(node) === true,
    );
    for (const [node, step] of steps) this.loopSteps.set(node, step);
    this.createValue(unit, resultType);
    for (const block of ctx.blocks) {
      // What the body may keep for its next call
      if (block.isStatic === true && !block.isConstant) {
        unit.writes.add(STATIC);
      }
      for (const decl of block.declarations) {
        if (decl.initialValue) {
          this.initializer(decl.initialValue, decl.type, full, unit);
        }
        // A local instance is created on each call
        if (
          block.blockType !== "VAR_EXTERNAL" &&
          block.blockType !== "VAR_IN_OUT"
        ) {
          for (const key of this.typeUnits(this.tyOf(decl.type))) {
            unit.runs.add(key);
          }
        }
        // A by-value input is a copy; a VAR_INST belongs to the instance
        if (
          this.fbInit &&
          (block.blockType === "VAR" || block.blockType === "VAR_TEMP")
        ) {
          for (const a of decl.fbInitArguments ?? []) {
            this.walk(a.value, full, unit);
          }
          this.runFbInits(unit, this.tyOf(decl.type));
        }
      }
    }
    for (const root of roots) this.walk(root, full, unit);
    return unit;
  }

  /** Method `method` of `fb`, run on an instance of exact type `self`. */
  private runMethod(
    unit: Unit,
    fb: FunctionBlockDeclaration,
    method: MethodDeclaration,
    self: FunctionBlockDeclaration,
  ): void {
    this.withBinds(method.varBlocks, "", () =>
      this.run(unit, `m:${fb.name}.${method.name}@${self.name}`, () =>
        this.bodyUnit(
          method.body,
          {
            fb,
            self,
            blocks: method.varBlocks,
            result: method.name,
            pou: `${fb.name}.${method.name}`,
          },
          method.returnType,
        ),
      ),
    );
  }

  private runFunction(unit: Unit, f: FunctionDeclaration): void {
    this.withBinds(f.varBlocks, "", () =>
      this.run(unit, `fn:${f.name}`, () =>
        this.bodyUnit(
          f.body,
          { blocks: f.varBlocks, result: f.name, pou: `FN:${f.name}` },
          f.returnType,
        ),
      ),
    );
  }

  /** A call of an instance of exact type `self`: each body of its chain runs. */
  private runBody(unit: Unit, self: FunctionBlockDeclaration): void {
    const chain = this.chain(self);
    const blocks = [...chain].reverse().flatMap((owner) => owner.varBlocks);
    this.withBinds(blocks, ".", () => {
      for (const owner of chain) {
        this.run(unit, `b:${owner.name}@${self.name}`, () =>
          this.bodyUnit(owner.body, { fb: owner, self, blocks: [] }),
        );
      }
    });
    const base = this.libraryBase(self);
    this.runLibraryBlock(unit, base, CODE_KEYS.body);
    this.runUnknownBody(unit, base);
  }

  /** The body of library block `upper`, which stores into the instance it runs on. */
  private runUnknownBody(unit: Unit, upper: string | undefined): void {
    if (upper === undefined || this.libraryBlocks?.isBlock(upper) !== true) {
      return;
    }
    this.runStoring(unit, `L:${upper}`);
  }

  /** METHOD `name` of library block `upper`, where its archive records that it stores into its instance. */
  private runStoringMethod(
    unit: Unit,
    upper: string | undefined,
    name: string,
  ): void {
    if (
      upper !== undefined &&
      this.libraryBlocks?.storesInstance(upper, name) === true
    ) {
      this.runStoring(unit, `L:${upper}.${name}`);
    }
  }

  /** `unit` runs code named `key`, known only to store into its instance. */
  private runStoring(unit: Unit, key: string): void {
    this.run(unit, key, () => {
      const body = this.newUnit();
      this.storesSelf(body, undefined);
      return body;
    });
  }

  /** The body of a library's block, called on the instance reached as `r`. */
  private runLibraryBody(unit: Unit, r: Receiver): void {
    this.runLibraryInstance(unit, r, CODE_KEYS.body);
    this.onLibraryInstance(r, (block) => this.runUnknownBody(unit, block));
  }

  /** Run `body` for the library block of the instance reached as `r`, recorded as run on it. */
  private onLibraryInstance(r: Receiver, body: (block: string) => void): void {
    const type =
      r.ty === undefined || r.ty === UNKNOWN ? undefined : this.deAlias(r.ty);
    if (type === undefined || type === UNKNOWN || "array" in type) return;
    if (type.refs.some((k, i) => i > 0 || k !== "reference_to")) return;
    this.onRoot(r.root, () => body(type.name), r.at);
  }

  /** The accessor of `name` a read (or a write) runs on an instance of `self`. */
  private runProperty(
    unit: Unit,
    self: FunctionBlockDeclaration,
    name: string,
    write: boolean,
  ): void {
    const found = this.findProperty(self, name);
    if (found === undefined) return;
    const { fb, prop } = found;
    const body = write ? prop.setter : prop.getter;
    const lowered = write ? prop.setterMethod : prop.getterMethod;
    const method =
      lowered === undefined ? undefined : this.findMethod(fb, lowered);
    if (method !== undefined) {
      if (!write) this.createValue(unit, prop.type);
      this.runMethod(unit, fb, method, self);
    } else if (body !== undefined) {
      const blocks =
        (write ? prop.setterVarBlocks : prop.getterVarBlocks) ?? [];
      this.run(
        unit,
        `${write ? "set" : "get"}:${fb.name}.${prop.name}@${self.name}`,
        () =>
          this.bodyUnit(
            body,
            {
              fb,
              self,
              blocks,
              pou: `${write ? "set" : "get"}:${fb.name}.${prop.name}`,
              ...(write ? {} : { result: prop.name }),
            },
            write ? undefined : prop.type,
          ),
      );
    }
  }

  /** The units creating a value of `ty` runs: member initial values. */
  private typeUnits(ty: Typed): string[] {
    if (ty === undefined || ty === UNKNOWN) return [];
    if ("array" in ty) return this.typeUnits(ty.array);
    if (ty.refs.length > 0) return [];
    const base = this.deAlias(ty);
    if (base !== ty) return this.typeUnits(base);
    const fb = this.fbs.get(ty.name);
    if (fb === undefined && !this.structs.has(ty.name)) {
      const reads = this.library?.ofCreation(ty.name) ?? [];
      if (reads.length === 0) return [];
      const key = `L:${ty.name}`;
      if (!this.builders.has(key)) {
        this.builders.set(key, () => ({
          ...this.newUnit(),
          library: new Set(reads),
        }));
      }
      return [key];
    }
    if (fb !== undefined) {
      const key = `I:${fb.name.toUpperCase()}`;
      if (!this.builders.has(key)) {
        this.builders.set(key, () => this.instanceUnit(fb));
      }
      return [key];
    }
    const struct = this.structs.get(ty.name);
    if (struct !== undefined) {
      const key = `S:${ty.name}`;
      if (!this.builders.has(key)) {
        this.builders.set(key, () => {
          const unit = this.newUnit();
          const ctx: Context = { blocks: [], writes: new Set() };
          for (const field of struct.fields) {
            if (field.initialValue) {
              this.initializer(field.initialValue, field.type, ctx, unit);
            }
            // As a FUNCTION_BLOCK member's, below
            for (const a of field.fbInitArguments ?? []) {
              this.walk(a.value, ctx, unit);
            }
            for (const k of this.typeUnits(this.tyOf(field.type))) {
              unit.runs.add(k);
            }
          }
          return unit;
        });
      }
      return [key];
    }
    return [];
  }

  /**
   * Creating an instance of `fb`: its own and its bases' member initial
   * values. FB_init runs later, once every global exists, so it is not here.
   */
  private instanceUnit(fb: FunctionBlockDeclaration): Unit {
    const unit = this.newUnit();
    const base = this.libraryBase(fb);
    for (const g of base === undefined
      ? []
      : (this.library?.ofCreation(base) ?? [])) {
      unit.library.add(g);
    }
    for (const owner of this.chain(fb)) {
      const ctx: Context = {
        fb: owner,
        self: fb,
        blocks: [],
        writes: new Set(),
      };
      for (const block of owner.varBlocks) {
        if (
          block.blockType === "VAR_EXTERNAL" ||
          block.blockType === "VAR_IN_OUT"
        ) {
          continue;
        }
        for (const decl of block.declarations) {
          if (decl.initialValue) {
            this.initializer(decl.initialValue, decl.type, ctx, unit);
          }
          for (const a of decl.fbInitArguments ?? []) {
            this.walk(a.value, ctx, unit);
          }
          for (const key of this.typeUnits(this.tyOf(decl.type))) {
            unit.runs.add(key);
          }
        }
      }
    }
    return unit;
  }

  /** `value` is an instance variable bound whole to a variable of interface type `ty`. */
  private bindsInterface(ty: Typed, value: Expression): boolean {
    const base = ty === undefined || ty === UNKNOWN ? ty : this.deAlias(ty);
    return (
      base !== undefined &&
      base !== UNKNOWN &&
      !("array" in base) &&
      base.refs.length === 0 &&
      this.interfaces.has(base.name) &&
      value.kind === "VariableExpression" &&
      stepsOf(value).length === 0
    );
  }

  private initializer(
    value: Expression,
    type: TypeReference,
    ctx: Context,
    unit: Unit,
  ): void {
    this.walk(value, ctx, unit);
    this.initializedProperties(value, this.tyOf(type), unit);
  }

  /** Run the SET of each PROPERTY `value`, an initial value of type `ty`, names. */
  private initializedProperties(
    value: Expression,
    ty: Typed,
    unit: Unit,
  ): void {
    if (value.kind === "ParenthesizedExpression") {
      this.initializedProperties(value.expression, ty, unit);
      return;
    }
    if (ty === undefined || ty === UNKNOWN) return;
    const base = this.deAlias(ty);
    if (base === undefined || base === UNKNOWN) return;
    if (value.kind === "ArrayLiteralExpression") {
      if (!("array" in base)) return;
      // The rows of a multi-dimensional array hold its elements
      const element = base.array;
      for (const e of value.elements) {
        const row =
          e.kind === "ArrayLiteralExpression" &&
          value.elementsAreArrays !== true;
        this.initializedProperties(e, row ? base : element, unit);
      }
      return;
    }
    if (value.kind !== "StructInitializerExpression") return;
    const fb = "array" in base ? undefined : this.fbs.get(base.name);
    const holder: Receiver =
      fb !== undefined ? this.exactly(fb) : { ty: base, dynamic: false };
    for (const e of value.elements) {
      const member = this.field(holder, e.name, true, value, unit);
      this.initializedProperties(e.value, member.ty, unit);
    }
  }

  private walk(root: ASTNode, ctx: Context, unit: Unit): void {
    walkAST(root, (node): boolean | void => {
      if (node.kind === "RefExpression") {
        return this.address((node as RefExpression).operand, ctx, unit);
      }
      if (node.kind === "VariableExpression") {
        const v = node as VariableExpression;
        if (isEnumLiteralReference(v, this.enumMembers)) return false;
        this.receiverOf(v, ctx, unit);
      } else if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        const upper = call.functionName.toUpperCase();
        if (
          (upper === "ADR" || upper === "REF") &&
          !this.functions.has(upper) &&
          call.arguments.length === 1
        ) {
          return this.address(call.arguments[0]!.value, ctx, unit);
        }
        this.onCall(call, ctx, () => this.call(call, ctx, unit));
      } else if (node.kind === "MethodCallExpression") {
        const call = node as MethodCallExpression;
        this.onCall(call, ctx, () => this.methodCall(call, ctx, unit));
      } else if (node.kind === "NewExpression") {
        this.createValue(unit, (node as NewExpression).allocationType);
      }
    });
  }

  /** The places a memory store builtin's destination argument may write: what it points to. */
  private memoryStore(
    c: FunctionCallExpression,
    { role, inputs }: MemoryFunction,
    ctx: Context,
    unit: Unit,
  ): void {
    const [written] = writtenAddresses(role);
    if (written === undefined) return;
    const names = new Set(c.arguments.map((a) => a.name?.toUpperCase()));
    // A named argument takes no place among the others
    const place = inputs.filter((input) => !names.has(input)).indexOf(written);
    const dest =
      c.arguments.find((a) => a.name?.toUpperCase() === written) ??
      c.arguments.filter((a) => a.name === undefined)[place];
    if (dest === undefined) return;
    walkAST(dest.value, (node) => {
      if (node.kind === "FunctionCallExpression") {
        const call = node as FunctionCallExpression;
        const upper = call.functionName.toUpperCase();
        const operand = call.arguments[0]?.value;
        if (
          (upper === "ADR" || upper === "REF") &&
          !this.functions.has(upper) &&
          operand?.kind === "VariableExpression"
        ) {
          this.storeAt(operand, ctx, unit);
          return false;
        }
        return undefined;
      }
      if (node.kind === "VariableExpression") {
        // A pointer (or an address held as an integer): what it may point to
        const v = node as VariableExpression;
        if (isEnumLiteralReference(v, this.enumMembers)) return false;
        for (const g of this.targetsOf(v.name.toUpperCase(), ctx)) {
          unit.writes.add(g);
        }
        return false;
      }
      return undefined;
    });
  }

  /** A raw store into the variable access `v` (the operand of an ADR). */
  private storeAt(v: VariableExpression, ctx: Context, unit: Unit): void {
    if (isEnumLiteralReference(v, this.enumMembers)) return;
    const steps = stepsOf(v);
    const upper = v.name.toUpperCase();
    const deref = steps.findIndex((s) => s.kind === "dereference");
    if (deref >= 0) {
      const scope = this.scopeOf(ctx);
      for (const g of this.flow.pathTargets(
        upper,
        steps.slice(0, deref),
        scope,
      )) {
        unit.writes.add(g);
      }
      return;
    }
    if ((upper === "THIS" || upper === "SUPER") && ctx.self) {
      this.storesSelf(unit, undefined);
      return;
    }
    const resolved = this.resolve(upper, ctx);
    if (resolved === undefined) return;
    if (resolved.global !== undefined) unit.writes.add(resolved.global);
    if (resolved.member === true) this.storesSelf(unit, [`.${upper}`]);
    const ty = this.tyOf(resolved.type);
    if (
      ty !== undefined &&
      ty !== UNKNOWN &&
      !("array" in ty) &&
      this.isReference(ty)
    ) {
      for (const g of this.targetsOf(upper, ctx)) unit.writes.add(g);
    }
  }

  /**
   * `ADR(g)` / `REF(g)`: the address of g, not a read of it (a dereference
   * of it reads g, pointer-flow.ts). Its indices are read, and a dereference
   * in it reads the pointer.
   */
  private address(operand: Expression, ctx: Context, unit: Unit): false {
    if (operand.kind !== "VariableExpression") {
      this.walk(operand, ctx, unit);
      return false;
    }
    const v = operand;
    if (isEnumLiteralReference(v, this.enumMembers)) return false;
    // ADR(p^) reads the pointer p, not what it points to
    if (stepsOf(v).some((s) => s.kind === "dereference")) {
      const resolved = this.resolve(v.name.toUpperCase(), ctx);
      if (resolved?.global !== undefined) this.addRead(unit, resolved.global);
    }
    for (const step of v.accessChain ?? []) {
      if (step.kind === "subscript") {
        for (const index of step.indices) this.walk(index, ctx, unit);
      }
    }
    if (v.accessChain === undefined) {
      for (const index of v.subscripts) this.walk(index, ctx, unit);
    }
    return false;
  }

  private unresolved(unit: Unit, node: ASTNode, reason: string): void {
    unit.unresolved ??= { node, reason };
  }

  /** The type of a variable access, running the accessors it reaches. */
  private receiverOf(
    v: VariableExpression,
    ctx: Context,
    unit: Unit,
  ): Receiver {
    if (isEnumLiteralReference(v, this.enumMembers)) {
      return { ty: undefined, dynamic: false };
    }
    const upper = v.name.toUpperCase();
    const self = upper === "THIS" || upper === "SUPER";
    // THIS^ is the instance itself
    const all = stepsOf(v);
    const steps = self && all[0]?.kind === "dereference" ? all.slice(1) : all;
    const written = ctx.writes.has(v);
    // A store into the place reached (not a rebinding): a store through a
    // pointer or reference stores into what it may point to
    const stored =
      (written && ctx.rebinds?.has(v) !== true) || ctx.stores?.has(v) === true;
    let r: Receiver;
    if (
      (upper === "THIS" && ctx.self) ||
      (upper === "SUPER" && ctx.fb && ctx.self)
    ) {
      // SUPER^.x reaches the same instance
      r = { ...this.exactly(ctx.self), root: SELF, at: [] };
      const path = stepPath(v, steps);
      if (stored && steps.length > 0) this.storesSelf(unit, path);
      else if (path !== undefined && path.length > 0) {
        (unit.selfReads ??= []).push(path);
      }
    } else {
      const resolved = this.resolve(upper, ctx);
      if (resolved?.global !== undefined) {
        // A store into it, whole or a part, reads no value of it; a read is
        // by its path, but through a reference the whole global
        const ty = this.tyOf(resolved.type);
        const plain =
          ty !== undefined &&
          ty !== UNKNOWN &&
          ("array" in ty || !this.isReference(ty));
        const path = plain ? accessPath(v) : undefined;
        if (written && path !== undefined) {
          unit.writePaths.push({ global: resolved.global, path });
        }
        this.addRead(unit, resolved.global, !written, path);
      }
      const staticPath =
        resolved?.static === undefined ? undefined : accessPath(v);
      if (resolved?.static !== undefined && staticPath !== undefined) {
        (unit.statics ??= []).push({
          variable: resolved.static,
          path: staticPath,
          store: written,
        });
      }
      if (resolved?.bound !== undefined) this.addRead(unit, resolved.bound);
      if (resolved?.library !== undefined && !written) {
        unit.library.add(resolved.library);
      }
      if (resolved?.global !== undefined && written) {
        unit.writes.add(resolved.global);
      }
      if (resolved !== undefined) {
        // `p^...` reads what p points to; so does any use of a REFERENCE TO
        // other than rebinding or writing it whole
        const ty = this.tyOf(resolved.type);
        const reference =
          ty !== undefined &&
          ty !== UNKNOWN &&
          !("array" in ty) &&
          this.isReference(ty);
        if (
          steps[0]?.kind === "dereference" ||
          (reference && !(written && steps.length === 0))
        ) {
          this.readTargets(upper, ctx, unit);
        }
        if (stored && (steps[0]?.kind === "dereference" || reference)) {
          for (const g of this.targetsOf(upper, ctx)) unit.writes.add(g);
        }
        if (resolved.global !== undefined && ctx.stores?.has(v) === true) {
          unit.writes.add(resolved.global);
        }
        // A store into a member of the instance (rebinding a reference one too)
        if (
          resolved.member === true &&
          steps[0]?.kind !== "dereference" &&
          (reference
            ? steps.length === 0 && ctx.rebinds?.has(v) === true
            : written || stored)
        ) {
          const path = stepPath(v, steps);
          this.storesSelf(unit, path && [`.${upper}`, ...path]);
        } else if (resolved.member === true && !reference) {
          const path = stepPath(v, steps);
          if (path !== undefined) {
            (unit.selfReads ??= []).push([`.${upper}`, ...path]);
          }
        }
        const root = reference ? undefined : this.rootOf(resolved, ty);
        r = {
          ty: reference ? this.dereferenced(ty) : ty,
          dynamic: resolved.dynamic,
          ...(resolved.exact ? { exact: resolved.exact } : {}),
          ...(root !== undefined
            ? { root, at: root === SELF ? [`.${upper}`] : [] }
            : {}),
        };
      } else if (this.programs.has(upper)) {
        // A PROGRAM's instance, through its members and methods
        this.addRead(unit, programKey(upper));
        r = this.exactly(this.programs.get(upper)!);
      } else {
        // A property of the function block, read or written bare
        const self = ctx.self;
        const prop = self && this.findProperty(self, upper);
        if (self === undefined || prop === undefined) {
          if (self !== undefined) {
            this.runLibraryBlock(
              unit,
              this.libraryBase(self),
              written && steps.length === 0
                ? CODE_KEYS.set(upper)
                : CODE_KEYS.get(upper),
            );
          }
          return { ty: undefined, dynamic: false };
        }
        this.onHeld(SELF, [], () =>
          this.runProperty(unit, self, upper, written && steps.length === 0),
        );
        r = { ty: this.tyOf(prop.prop.type), dynamic: false };
      }
    }
    // A dereference further along reads what the pointer before it may hold
    all.forEach((step, i) => {
      if (step.kind !== "dereference" || i === 0) return;
      const scope = this.scopeOf(ctx);
      for (const g of this.flow.pathTargets(upper, all.slice(0, i), scope)) {
        this.addRead(unit, g);
        if (stored) unit.writes.add(g);
      }
    });
    // The value stays in the root's storage until a dereference or reference
    let rooted = r.root;
    const from = r.at;
    /** Where the value reached by the first `count` steps lies in the root. */
    const placeAt = (count: number): string[] | undefined => {
      if (rooted === undefined || from === undefined) return undefined;
      const path = this.placePath(v, steps.slice(0, count), ctx);
      return path && [...from, ...path];
    };
    steps.forEach((step, i) => {
      if (step.kind === "dereference") rooted = undefined;
      if (r.ty === undefined || r.ty === UNKNOWN) return;
      if (step.kind === "subscript") {
        const base = "array" in r.ty ? r.ty : this.deAlias(r.ty);
        const array = base !== undefined && base !== UNKNOWN && "array" in base;
        // A character of a STRING, or an element of a library array
        r = {
          ty: array ? base.array : undefined,
          dynamic: false,
          // An element of an all-NULL interface array holds no instance
          ...(array && r.exact?.length === 0 ? { exact: [] } : {}),
        };
      } else if (step.kind === "dereference") {
        const base = this.deAlias(r.ty);
        r =
          base === UNKNOWN ||
          base === undefined ||
          "array" in base ||
          base.refs.length === 0
            ? { ty: UNKNOWN, dynamic: false }
            : {
                ty: { name: base.name, refs: base.refs.slice(1) },
                dynamic: true,
              };
      } else {
        const at = placeAt(i);
        const value: Receiver = { ...r };
        delete value.root;
        delete value.at;
        r = this.field(
          at === undefined || rooted === undefined
            ? value
            : { ...value, root: rooted, at },
          step.name,
          written && i === steps.length - 1,
          v,
          unit,
        );
        // A REFERENCE TO member: what its cell may hold (pointer-flow.ts)
        const reached =
          r.ty === undefined || r.ty === UNKNOWN || "array" in r.ty
            ? undefined
            : this.deAlias(r.ty);
        if (
          reached !== undefined &&
          reached !== UNKNOWN &&
          !("array" in reached) &&
          reached.refs[0] === "reference_to"
        ) {
          const through = all.slice(0, all.length - steps.length + i + 1);
          r = {
            ...r,
            refTargets: this.flow.pathTargets(
              upper,
              through,
              this.scopeOf(ctx),
            ),
          };
          // A store into it, or into a part of it, reaches its referent
          const rebinding =
            i === steps.length - 1 && ctx.rebinds?.has(v) === true;
          if (stored && !rebinding) {
            for (const g of r.refTargets!) unit.writes.add(g);
          }
          rooted = undefined;
        }
      }
    });
    const at = placeAt(steps.length);
    const value: Receiver = { ...r };
    delete value.at;
    return rooted === undefined
      ? value
      : { ...value, root: rooted, ...(at !== undefined ? { at } : {}) };
  }

  /** As stepPath, with the values an index certainly takes (index-ranges.ts). */
  private placePath(
    v: VariableExpression,
    steps: readonly AccessStep[],
    ctx: Context,
  ): string[] | undefined {
    const path = stepPath(v, steps);
    if (path?.includes("*") !== true) return path;
    const indices = steps.flatMap((s) =>
      s.kind === "subscript" ? s.indices : [undefined],
    );
    return path.map((step, i) => {
      const index = indices[i];
      return step === "*" && index !== undefined
        ? (this.indexStep(index, ctx) ?? step)
        : step;
    });
  }

  /** The step of the values the variable `index` certainly takes, if known. */
  private indexStep(index: Expression, ctx: Context): string | undefined {
    if (index.kind !== "VariableExpression" || stepsOf(index).length > 0) {
      return undefined;
    }
    const loop = this.loopSteps.get(index);
    if (loop !== undefined) return loop;
    const upper = index.name.toUpperCase();
    // Each instance of another block may have a value of its own
    const { fb } = ctx;
    const own =
      fb !== undefined && this.programs.get(fb.name.toUpperCase()) === fb;
    for (const block of [...ctx.blocks, ...(fb?.varBlocks ?? [])]) {
      const decl = declarationOf(block, upper);
      if (decl === undefined) continue;
      const kept =
        block.isConstant ||
        (block.blockType === "VAR" &&
          (own || ctx.blocks.includes(block)) &&
          decl.address === undefined &&
          !(this.setNames ??= namesSet(this.ast)).has(upper));
      return kept ? steadyStep(decl.initialValue) : undefined;
    }
    return undefined;
  }

  /** Where pointer-flow.ts looks up the names of the body `ctx`. */
  private scopeOf(ctx: Context): PointerScope {
    return {
      blocks: ctx.blocks,
      ...(ctx.fb ? { fb: ctx.fb } : {}),
      ...(ctx.pou !== undefined ? { pou: ctx.pou } : {}),
      ...(ctx.result !== undefined ? { result: ctx.result } : {}),
    };
  }

  /** A dereference of the variable `upper`: it reads what it may point to. */
  private readTargets(upper: string, ctx: Context, unit: Unit): void {
    for (const g of this.targetsOf(upper, ctx)) this.addRead(unit, g);
  }

  /** What the pointer or reference variable `upper` may point to. */
  private targetsOf(upper: string, ctx: Context): ReadonlySet<string> {
    const cell = this.flow.cellOf(upper, this.scopeOf(ctx));
    return cell === undefined
      ? this.flow.everyAddressed()
      : this.flow.pointsTo(cell);
  }

  /**
   * The global (SELF: the running instance) holding a value resolved as
   * `resolved`: an interface's is the instance it is bound to, if known.
   */
  private rootOf(
    resolved: {
      global?: string;
      bound?: string;
      member?: true;
      static?: string;
      param?: string;
    },
    ty: Typed,
  ): string | undefined {
    const base =
      ty === undefined || ty === UNKNOWN || "array" in ty
        ? undefined
        : this.deAlias(ty);
    if (
      base !== undefined &&
      base !== UNKNOWN &&
      !("array" in base) &&
      this.interfaces.has(base.name)
    ) {
      return resolved.bound;
    }
    if (resolved.param !== undefined) return `${PARAM}${resolved.param}`;
    return resolved.member === true
      ? SELF
      : (resolved.global ?? resolved.static);
  }

  /** A value of `type` lies in its variable's storage (no pointer or reference). */
  private heldDirectly(type: TypeReference | undefined): boolean {
    return this.heldTy(this.tyOf(type));
  }

  /** As heldDirectly, for a walk type (through aliases). */
  private heldTy(ty: Typed): boolean {
    if (ty === undefined || ty === UNKNOWN) return false;
    if ("array" in ty) return true;
    const base = this.deAlias(ty);
    return (
      base !== undefined &&
      base !== UNKNOWN &&
      ("array" in base || base.refs.length === 0)
    );
  }

  /** A called name's type; a REFERENCE TO is dereferenced, reading its targets. */
  private headType(
    upper: string,
    type: TypeReference | undefined,
    ctx: Context,
    unit: Unit,
  ): Typed {
    const ty = this.tyOf(type);
    if (ty === undefined || ty === UNKNOWN || "array" in ty) return ty;
    if (!this.isReference(ty)) return ty;
    this.readTargets(upper, ctx, unit);
    return this.dereferenced(ty);
  }

  /** `ty` (a REFERENCE TO) with its reference taken off. */
  private dereferenced(ty: Ty): Typed {
    const base = this.deAlias(ty);
    return base === undefined || base === UNKNOWN || "array" in base
      ? base
      : { name: base.name, refs: base.refs.slice(1) };
  }

  /** `ty` is a REFERENCE TO, through aliases. */
  private isReference(ty: Ty): boolean {
    const base = this.deAlias(ty);
    return (
      base !== undefined &&
      base !== UNKNOWN &&
      !("array" in base) &&
      base.refs[0] === "reference_to"
    );
  }

  private exactly(fb: FunctionBlockDeclaration): Receiver {
    return {
      ty: { name: fb.name.toUpperCase(), refs: [] },
      dynamic: false,
      exact: [fb],
    };
  }

  /** Member `name` of a value reached as `r`, running a property's accessor. */
  private field(
    r: Receiver,
    name: string,
    write: boolean,
    node: ASTNode,
    unit: Unit,
  ): Receiver {
    const upper = name.toUpperCase();
    const targets = this.targets(r, node, unit);
    if (targets === UNKNOWN) return { ty: UNKNOWN, dynamic: false };
    if (targets !== undefined) {
      let ty: Typed;
      for (const fb of targets) {
        const member = this.findMember(fb, upper);
        if (member !== undefined) {
          ty ??= this.tyOf(member.type);
          continue;
        }
        const prop = this.findProperty(fb, upper);
        if (prop !== undefined) {
          this.onHeld(r.root, r.at, () =>
            this.runProperty(unit, fb, upper, write),
          );
          ty ??= this.tyOf(prop.prop.type);
          continue;
        }
        this.runLibraryBlock(
          unit,
          this.libraryBase(fb),
          write ? CODE_KEYS.set(upper) : CODE_KEYS.get(upper),
        );
      }
      return { ty, dynamic: false };
    }
    const base =
      r.ty === undefined || r.ty === UNKNOWN ? r.ty : this.deAlias(r.ty);
    if (base === undefined || base === UNKNOWN || "array" in base) {
      return { ty: base === undefined ? undefined : UNKNOWN, dynamic: false };
    }
    if (base.refs.some((k) => k !== "reference_to")) {
      return { ty: UNKNOWN, dynamic: false };
    }
    if (base.refs.length > 0) {
      for (const g of r.refTargets ?? this.flow.everyAddressed()) {
        this.addRead(unit, g);
      }
    }
    const struct = this.structs.get(base.name);
    if (struct !== undefined) {
      const f = struct.fields.find((d) =>
        d.names.some((n) => n.toUpperCase() === upper),
      );
      return {
        ty: f === undefined ? UNKNOWN : this.tyOf(f.type),
        dynamic: false,
      };
    }
    // A library type
    this.runLibraryInstance(
      unit,
      r,
      write ? CODE_KEYS.set(upper) : CODE_KEYS.get(upper),
    );
    return { ty: undefined, dynamic: false };
  }

  /**
   * The exact function block types an instance reached as `r` may have:
   * undefined when it is no project function block (or interface), UNKNOWN
   * when it cannot be told.
   */
  private targets(
    r: Receiver,
    node: ASTNode,
    unit: Unit,
  ): FunctionBlockDeclaration[] | typeof UNKNOWN | undefined {
    if (r.exact !== undefined) return r.exact;
    if (r.ty === UNKNOWN) {
      this.unresolved(unit, node, "a call whose receiver cannot be followed");
      return UNKNOWN;
    }
    const base = r.ty === undefined ? undefined : this.deAlias(r.ty);
    if (base === undefined || base === UNKNOWN || "array" in base) {
      return undefined;
    }
    let dynamic = r.dynamic;
    let refs = base.refs;
    if (refs[0] === "reference_to") {
      // A REFERENCE TO reached through a member: what its cell may hold
      for (const g of r.refTargets ?? this.flow.everyAddressed()) {
        this.addRead(unit, g);
      }
      refs = refs.slice(1);
      dynamic = true;
    }
    if (refs.length > 0) return undefined;
    if (this.interfaces.has(base.name) || this.implemented.has(base.name)) {
      return this.implementers(base.name);
    }
    const fb = this.fbs.get(base.name);
    if (fb === undefined) return undefined;
    return dynamic ? [fb, ...(this.descendants.get(base.name) ?? [])] : [fb];
  }

  /** The project function blocks implementing interface `upper`, at any depth. */
  private implementers(upper: string): FunctionBlockDeclaration[] {
    const names = new Set([upper]);
    // Interfaces extending it, transitively
    for (let grew = true; grew; ) {
      grew = false;
      for (const [name, i] of this.interfaces) {
        if (
          !names.has(name) &&
          (i.extends ?? []).some((e) => names.has(e.toUpperCase()))
        ) {
          names.add(name);
          grew = true;
        }
      }
    }
    return [...this.fbs.values()].filter((fb) =>
      this.chain(fb).some((owner) =>
        (owner.implements ?? []).some((i) => names.has(i.toUpperCase())),
      ),
    );
  }

  private call(c: FunctionCallExpression, ctx: Context, unit: Unit): void {
    const parts = c.functionName.split(".").map((p) => p.toUpperCase());
    const ownBody = parts[0] === "THIS" && parts.length === 1;
    if (c.instance !== undefined && !ownBody) {
      // `units[0]()`: the element's FB body runs
      const r: Receiver =
        c.instance.kind === "VariableExpression"
          ? this.receiverOf(c.instance, ctx, unit)
          : { ty: UNKNOWN, dynamic: false };
      return this.callInstance(r, c, unit);
    }
    if (parts.length === 1) {
      const name = parts[0]!;
      // THIS^() runs the instance's bodies, SUPER^() the base's
      if ((name === "THIS" || name === "SUPER") && ctx.self && ctx.fb) {
        const from =
          name === "THIS"
            ? ctx.self
            : this.fbs.get((ctx.fb.extends ?? "").toUpperCase());
        this.onRoot(SELF, () => {
          for (const owner of from ? this.chain(from) : []) {
            const self = ctx.self!;
            this.run(unit, `b:${owner.name}@${self.name}`, () =>
              this.bodyUnit(owner.body, { fb: owner, self, blocks: [] }),
            );
          }
        }, []);
        return;
      }
      if (
        ctx.self &&
        ctx.fb?.functionsPastPrivate?.has(name.toUpperCase()) !== true &&
        this.findMethodInChain(ctx.self, name)
      ) {
        return this.memberCall(
          { ...this.exactly(ctx.self), root: SELF, at: [] },
          name,
          c,
          unit,
        );
      }
      const resolved = this.resolve(name, ctx);
      if (resolved !== undefined) {
        if (resolved.global !== undefined) this.addRead(unit, resolved.global);
        if (resolved.library !== undefined) unit.library.add(resolved.library);
        if (resolved?.bound !== undefined) this.addRead(unit, resolved.bound);
        const ty = this.headType(name, resolved.type, ctx, unit);
        const root = this.heldDirectly(resolved.type)
          ? this.rootOf(resolved, ty)
          : undefined;
        return this.callInstance(
          {
            ty,
            dynamic: resolved.dynamic,
            ...(resolved.exact ? { exact: resolved.exact } : {}),
            ...(root !== undefined
              ? { root, at: root === SELF ? [`.${name}`] : [] }
              : {}),
          },
          c,
          unit,
        );
      }
      // A PROGRAM called: its body runs on its one instance
      const program = this.programs.get(name);
      if (program !== undefined) {
        this.addRead(unit, programKey(name));
        return this.runBody(unit, program);
      }
      // A METHOD the block has of a library base
      const base = ctx.self && this.libraryBase(ctx.self);
      if (
        base !== undefined &&
        this.library?.blockKeys(base).includes(name) === true
      ) {
        return this.runLibraryBlock(unit, base, name);
      }
      if (
        base !== undefined &&
        this.libraryBlocks?.storesInstance(base, name) === true
      ) {
        this.onRoot(SELF, () => this.runStoringMethod(unit, base, name), []);
        return;
      }
      const f = this.functions.get(name);
      if (f === undefined) {
        for (const g of this.library?.ofFunction(name) ?? []) {
          unit.library.add(g);
        }
      }
      if (f !== undefined) this.runFunction(unit, f);
      // MEMCPY and its like store into what their destination address points to
      else {
        const memory =
          this.library?.memoryFunction(name) ??
          this.libraryBlocks?.memoryFunction(name) ??
          builtinMemoryFunction(name);
        if (memory !== undefined) this.memoryStore(c, memory, ctx, unit);
      }
      return;
    }
    const head = parts[0]!;
    let r: Receiver;
    if ((head === "THIS" || head === "SUPER") && ctx.fb && ctx.self) {
      if (head === "SUPER") {
        // SUPER^.M() calls the base's own M, on the same instance
        const base = this.fbs.get((ctx.fb.extends ?? "").toUpperCase());
        const found =
          base && parts.length === 2
            ? this.findMethodInChain(base, parts[1]!)
            : undefined;
        const self = ctx.self;
        if (found) {
          this.onRoot(
            SELF,
            () => this.runMethod(unit, found.fb, found.method, self),
            [],
          );
        } else if (parts.length === 2) {
          const library = this.libraryBase(ctx.fb);
          this.runLibraryBlock(unit, library, parts[1]!);
          this.onRoot(
            SELF,
            () => this.runStoringMethod(unit, library, parts[1]!),
            [],
          );
        }
        return;
      }
      r = { ...this.exactly(ctx.self), root: SELF, at: [] };
    } else {
      const resolved = this.resolve(head, ctx);
      const program = this.programs.get(head);
      if (resolved === undefined && program !== undefined) {
        // `PRG.M()`, an action, or a member of the PROGRAM's instance
        const last = parts[parts.length - 1]!;
        if (
          parts.length === 2 &&
          !this.findMethodInChain(program, last) &&
          !this.findMember(program, last)
        ) {
          return this.unresolved(
            unit,
            c,
            "a PROGRAM call that cannot be followed",
          );
        }
        this.addRead(unit, programKey(head));
        r = this.exactly(program);
        for (const name of parts.slice(1, -1)) {
          if (r.ty === undefined || r.ty === UNKNOWN) break;
          r = this.field(r, name, false, c, unit);
        }
        return this.memberCall(r, last, c, unit);
      }
      if (resolved === undefined) return; // a namespace or library call
      if (resolved.global !== undefined) this.addRead(unit, resolved.global);
      if (resolved.library !== undefined) unit.library.add(resolved.library);
      if (resolved?.bound !== undefined) this.addRead(unit, resolved.bound);
      const ty = this.headType(head, resolved.type, ctx, unit);
      const root = this.rootOf(resolved, ty);
      r = {
        ty,
        dynamic: resolved.dynamic,
        ...(resolved.exact ? { exact: resolved.exact } : {}),
        ...(root !== undefined && this.heldDirectly(resolved.type)
          ? { root, at: root === SELF ? [`.${head}`] : [] }
          : {}),
      };
    }
    for (const name of parts.slice(1, -1)) {
      if (r.ty === undefined || r.ty === UNKNOWN) break;
      const { root, at } = r;
      r = this.field(r, name, false, c, unit);
      if (root !== undefined && this.heldTy(r.ty)) {
        r = { ...r, root, ...(at ? { at: [...at, `.${name}`] } : {}) };
      }
    }
    this.memberCall(r, parts[parts.length - 1]!, c, unit);
  }

  private methodCall(c: MethodCallExpression, ctx: Context, unit: Unit): void {
    let object: Expression = c.object;
    while (object.kind === "ParenthesizedExpression")
      object = object.expression;
    if (object.kind !== "VariableExpression") {
      return this.unresolved(unit, c, "a method called on a call result");
    }
    const r = this.receiverOf(object, ctx, unit);
    this.memberCall(r, c.methodName.toUpperCase(), c, unit);
  }

  /** A call of the instance reached as `r` itself: its FB bodies run. */
  private callInstance(r: Receiver, node: ASTNode, unit: Unit): void {
    const targets = this.targets(r, node, unit);
    if (targets === undefined) {
      return this.runLibraryBody(unit, r);
    }
    if (targets === UNKNOWN) return;
    this.amongTypes(unit, targets.length, () =>
      this.onInstance(r, () => {
        for (const fb of targets) this.runBody(unit, fb);
      }),
    );
  }

  /** Run `body`, the bodies it adds uncertain where the instance has one of `types` types. */
  private amongTypes(unit: Unit, types: number, body: () => void): void {
    if (types < 2) return body();
    const certain = new Set(unit.runs);
    body();
    for (const key of unit.runs) {
      if (!certain.has(key)) (unit.perhaps ??= new Set()).add(key);
    }
  }

  /** The type of field `upper` of the STRUCT reached as `r`. */
  private structField(r: Receiver, upper: string): Typed {
    const base =
      r.ty === undefined || r.ty === UNKNOWN ? undefined : this.deAlias(r.ty);
    if (
      base === undefined ||
      base === UNKNOWN ||
      "array" in base ||
      base.refs.length > 0
    ) {
      return undefined;
    }
    const field = this.structs
      .get(base.name)
      ?.fields.find((d) => d.names.some((n) => n.toUpperCase() === upper));
    return this.tyOf(field?.type);
  }

  /** `a.M()` with `a` reached as `r`. */
  private memberCall(
    r: Receiver,
    name: string,
    node: ASTNode,
    unit: Unit,
  ): void {
    const targets = this.targets(r, node, unit);
    if (targets === undefined) {
      const field = this.structField(r, name);
      if (field === undefined) {
        this.runLibraryInstance(unit, r, name);
        this.onLibraryInstance(r, (block) =>
          this.runStoringMethod(unit, block, name),
        );
        return;
      }
      // `s.b()`: the block a STRUCT holds, called
      const held = this.heldTy(field);
      return this.callInstance(
        {
          ty: field,
          dynamic: false,
          ...(held && r.root !== undefined
            ? {
                root: r.root,
                ...(r.at ? { at: [...r.at, `.${name}`] } : {}),
              }
            : {}),
        },
        node,
        unit,
      );
    }
    if (targets === UNKNOWN) return;
    for (const fb of targets) {
      const found = this.findMethodInChain(fb, name);
      if (found !== undefined) {
        this.amongTypes(unit, targets.length, () =>
          this.onInstance(r, () =>
            this.runMethod(unit, found.fb, found.method, fb),
          ),
        );
        continue;
      }
      // `a.b()`: a function block member b of a, called
      const member = this.findMember(fb, name);
      if (member !== undefined) {
        const ty = this.tyOf(member.type);
        const held =
          ty !== undefined && ty !== UNKNOWN && !("array" in ty)
            ? ty.refs.length === 0
            : false;
        this.callInstance(
          {
            ty,
            dynamic: false,
            ...(held && r.root !== undefined
              ? {
                  root: r.root,
                  ...(r.at ? { at: [...r.at, `.${name}`] } : {}),
                }
              : {}),
          },
          node,
          unit,
        );
        continue;
      }
      const base = this.libraryBase(fb);
      this.runLibraryBlock(unit, base, name);
      this.amongTypes(unit, targets.length, () =>
        this.onInstance(r, () => this.runStoringMethod(unit, base, name)),
      );
    }
  }

  /** A name of a body: a local, a member, or a global (by VAR_EXTERNAL too). */
  private resolve(
    upper: string,
    ctx: Context,
  ):
    | {
        type: TypeReference | undefined;
        dynamic: boolean;
        global?: string;
        exact?: FunctionBlockDeclaration[];
        /** The instance global an interface global is bound to. */
        bound?: string;
        /** A member held in the instance the code runs on. */
        member?: true;
        /** A library's global instance with FB_init work (upper-case). */
        library?: string;
        /** A VAR_STAT that may change (staticKey). */
        static?: string;
        /** The key of a VAR_IN_OUT (PARAM). */
        param?: string;
      }
    | undefined {
    if (ctx.result?.toUpperCase() === upper) {
      return { type: undefined, dynamic: false };
    }
    const memberBlocks = ctx.fb
      ? this.chain(ctx.fb).flatMap((f) => f.varBlocks)
      : [];
    for (const block of [...ctx.blocks, ...memberBlocks]) {
      for (const decl of block.declarations) {
        if (!decl.names.some((n) => n.toUpperCase() === upper)) continue;
        // A VAR_IN_OUT may be bound to an instance of a derived type
        const dynamic = block.blockType === "VAR_IN_OUT";
        const global =
          block.blockType === "VAR_EXTERNAL"
            ? this.owner.get(upper)
            : undefined;
        const member =
          !ctx.blocks.includes(block) &&
          block.blockType !== "VAR_IN_OUT" &&
          block.blockType !== "VAR_TEMP";
        if (global !== undefined) return this.globalOf(global, decl.type);
        const shared = this.staticKey(block, decl, upper);
        return {
          type: decl.type,
          dynamic,
          ...(member ? { member: true } : {}),
          ...(shared !== undefined ? { static: shared } : {}),
          ...(dynamic && this.libraryBlocks !== undefined
            ? { param: `${ctx.blocks.includes(block) ? "" : "."}${upper}` }
            : {}),
          ...(block.blockType === "VAR_EXTERNAL" &&
          this.library?.isGlobal(upper) === true
            ? { library: upper }
            : {}),
        };
      }
    }
    if (ctx.self && this.findProperty(ctx.self, upper)) return undefined;
    const global = this.owner.get(upper);
    if (global !== undefined) {
      return this.globalOf(global, this.globals.get(global)?.type);
    }
    if (
      this.library?.isGlobal(upper) !== true ||
      this.functions.has(upper) ||
      this.libraryMember(ctx.fb, upper)
    ) {
      return undefined;
    }
    return { type: undefined, dynamic: false, library: upper };
  }

  /**
   * A global: an interface global whose initial value names a function block
   * global is that instance.
   */
  private globalOf(
    global: string,
    type: TypeReference | undefined,
  ): {
    type: TypeReference | undefined;
    dynamic: boolean;
    global: string;
    exact?: FunctionBlockDeclaration[];
    bound?: string;
  } {
    const value = this.globals.get(global)?.initialValue;
    const ty = this.tyOf(type);
    if (
      ty !== undefined &&
      ty !== UNKNOWN &&
      !("array" in ty) &&
      ty.refs.length === 0 &&
      (this.interfaces.has(ty.name) || this.implemented.has(ty.name)) &&
      value?.kind === "VariableExpression" &&
      stepsOf(value).length === 0
    ) {
      const target = this.owner.get(value.name.toUpperCase());
      const targetTy = this.tyOf(
        target === undefined ? undefined : this.globals.get(target)?.type,
      );
      const fb =
        targetTy !== undefined &&
        targetTy !== UNKNOWN &&
        !("array" in targetTy) &&
        targetTy.refs.length === 0
          ? this.fbs.get(targetTy.name)
          : undefined;
      if (fb !== undefined) {
        return { type, dynamic: false, global, exact: [fb], bound: target! };
      }
    }
    // An interface global holding NULL while globals are created: a call
    // through it runs no implementer
    if (
      ty !== undefined &&
      ty !== UNKNOWN &&
      !("array" in ty) &&
      ty.refs.length === 0 &&
      this.interfaces.has(ty.name) &&
      isNullValue(value) &&
      !this.mayBeSet(global)
    ) {
      return { type, dynamic: false, global, exact: [] };
    }
    // The same for an ARRAY OF an interface every element of which is NULL
    if (
      ty !== undefined &&
      ty !== UNKNOWN &&
      "array" in ty &&
      this.isInterfaceTy(ty.array) &&
      isNullElements(value) &&
      !this.mayBeSet(global)
    ) {
      return { type, dynamic: false, global, exact: [] };
    }
    return { type, dynamic: false, global };
  }

  /** `ty` is an interface type (no reference), through aliases. */
  private isInterfaceTy(ty: Ty): boolean {
    const base = this.deAlias(ty);
    return (
      base !== undefined &&
      base !== UNKNOWN &&
      !("array" in base) &&
      base.refs.length === 0 &&
      this.interfaces.has(base.name)
    );
  }

  /**
   * Whether code that can run while globals are created may change the
   * global `upper`: it is assigned, bound to an output or in/out (any call
   * argument naming it), or its address is taken. Any variable of that name
   * counts, hidden by a local or not.
   */
  private mayBeSet(upper: string): boolean {
    if (this.settable === undefined) {
      const settable = new Set<string>();
      const add = (e: Expression): void => {
        if (e.kind !== "VariableExpression") return;
        if (isEnumLiteralReference(e, this.enumMembers)) return;
        const g = this.owner.get(e.name.toUpperCase());
        if (g !== undefined) settable.add(g);
      };
      for (const root of this.creationCode) {
        walkAST(root, (node) => {
          if (node.kind === "AssignmentStatement") {
            add((node as AssignmentStatement).target);
          } else if (node.kind === "RefAssignStatement") {
            // `r REF= g` lets a write through r change g
            add((node as RefAssignStatement).target);
            add((node as RefAssignStatement).source);
          } else if (node.kind === "Argument") {
            add((node as Argument).value);
          } else if (node.kind === "RefExpression") {
            add((node as RefExpression).operand);
          }
        });
      }
      this.settable = settable;
    }
    return this.settable.has(upper);
  }

  private tyOf(type: TypeReference | undefined): Typed {
    if (type === undefined) return undefined;
    if (
      type.arrayDimensions !== undefined &&
      type.elementTypeName !== undefined
    ) {
      return {
        array: {
          name: type.elementTypeName.toUpperCase(),
          refs: type.elementReferenceChain ?? [],
        },
      };
    }
    return { name: type.name.toUpperCase(), refs: refsOf(type) };
  }

  /**
   * `ty` with its TYPE aliases and named array types replaced by what they
   * name; a reference to an array is not followed.
   */
  private deAlias(ty: Ty): Typed {
    let current: Ty = ty;
    for (let i = 0; i < 64; i++) {
      if ("array" in current) return current;
      const element = this.arrays.get(current.name);
      if (element !== undefined) {
        const inner = this.tyOf(element);
        if (
          current.refs.length > 0 ||
          inner === undefined ||
          inner === UNKNOWN
        ) {
          return UNKNOWN;
        }
        return { array: inner };
      }
      const target = this.aliases.get(current.name);
      if (target === undefined) return current;
      const next = this.tyOf(target);
      if (next === undefined || next === UNKNOWN) return next;
      if ("array" in next) return current.refs.length === 0 ? next : UNKNOWN;
      current = { name: next.name, refs: [...current.refs, ...next.refs] };
    }
    return UNKNOWN;
  }

  /** `fb` and its project base function blocks, most derived first. */
  private chain(fb: FunctionBlockDeclaration): FunctionBlockDeclaration[] {
    const out: FunctionBlockDeclaration[] = [];
    let current: FunctionBlockDeclaration | undefined = fb;
    while (current && !out.includes(current)) {
      out.push(current);
      current = this.fbs.get((current.extends ?? "").toUpperCase());
    }
    return out;
  }

  private findMember(
    fb: FunctionBlockDeclaration,
    upper: string,
  ): VarDeclaration | undefined {
    for (const owner of this.chain(fb)) {
      for (const block of owner.varBlocks) {
        const decl = block.declarations.find((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        );
        if (decl !== undefined) return decl;
      }
    }
    return undefined;
  }

  private findProperty(
    fb: FunctionBlockDeclaration,
    upper: string,
  ): { fb: FunctionBlockDeclaration; prop: PropertyDeclaration } | undefined {
    for (const owner of this.chain(fb)) {
      const prop = declarationNamed(owner.properties, upper);
      if (prop !== undefined) return { fb: owner, prop };
    }
    return undefined;
  }

  private findMethod(
    fb: FunctionBlockDeclaration,
    name: string,
  ): MethodDeclaration | undefined {
    const upper = name.toUpperCase();
    return declarationNamed(fb.methods, upper);
  }

  private findMethodInChain(
    fb: FunctionBlockDeclaration,
    name: string,
  ): { fb: FunctionBlockDeclaration; method: MethodDeclaration } | undefined {
    for (const owner of this.chain(fb)) {
      const method = this.findMethod(owner, name);
      if (method) return { fb: owner, method };
    }
    return undefined;
  }
}

/**
 * The name a global's reads give a PROGRAM whose instance its creation uses
 * (it runs the PROGRAM's code or reads its members): no identifier has a space.
 */
export function programKey(name: string): string {
  return `PROGRAM ${name.toUpperCase()}`;
}

/** No initial value, or an array literal of NULL or 0 elements only. */
function isNullElements(value: Expression | undefined): boolean {
  if (value === undefined) return true;
  let e = value;
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  if (e.kind !== "ArrayLiteralExpression") return false;
  return (
    e.fillRest === undefined &&
    e.elements.every((x) =>
      x.kind === "ArrayLiteralExpression" ? isNullElements(x) : isNullValue(x),
    )
  );
}

/** No initial value, NULL, or 0 (an interface holding no instance). */
function isNullValue(value: Expression | undefined): boolean {
  if (value === undefined) return true;
  let e = value;
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  return (
    e.kind === "LiteralExpression" &&
    (e.literalType === "NULL" || e.value === 0)
  );
}

/** The declaration of the variable `upper` in `block`. */
function declarationOf(
  block: VarBlock,
  upper: string,
): VarDeclaration | undefined {
  return block.declarations.find((d) =>
    d.names.some((n) => n.toUpperCase() === upper),
  );
}

function refsOf(type: TypeReference): string[] {
  if (type.referenceChain !== undefined) return [...type.referenceChain];
  const kind = type.referenceKind ?? "none";
  return kind === "none" ? [] : [kind];
}

/** The accesses `roots` write: assignment targets and output captures. */
function writtenAccesses(roots: readonly ASTNode[]): Set<ASTNode> {
  const out = new Set<ASTNode>();
  for (const root of roots) {
    walkAST(root, (node) => {
      if (node.kind === "AssignmentStatement") {
        out.add((node as AssignmentStatement).target);
      } else if (node.kind === "RefAssignStatement") {
        out.add((node as RefAssignStatement).target);
      } else if (node.kind === "Argument" && (node as Argument).isOutput) {
        out.add((node as Argument).value);
      }
    });
  }
  return out;
}

/** The targets of `r REF= x` in `roots`. */
function reboundAccesses(roots: readonly ASTNode[]): Set<ASTNode> {
  const out = new Set<ASTNode>();
  for (const root of roots) {
    walkAST(root, (node) => {
      if (node.kind === "RefAssignStatement") {
        out.add((node as RefAssignStatement).target);
      }
    });
  }
  return out;
}

/** The path of the access steps `steps` of `v` (accessPath); undefined through a dereference. */
function stepPath(
  v: VariableExpression,
  steps: readonly AccessStep[],
): string[] | undefined {
  return accessPath({ ...v, isDereference: false, accessChain: [...steps] });
}

/** A variable access's steps, in source order. */
function stepsOf(v: VariableExpression): AccessStep[] {
  if (v.accessChain !== undefined) return v.accessChain;
  return [
    ...(v.isDereference ? [{ kind: "dereference" as const }] : []),
    ...(v.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: v.subscripts }]
      : []),
    ...v.fieldAccess.map((name) => ({ kind: "field" as const, name })),
  ];
}
