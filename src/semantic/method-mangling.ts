// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The one rule for renaming a C++ member function whose ST name would not
 * survive translation: a METHOD a block or interface declares under its own
 * name.
 *
 * `FUNCTION_BLOCK FB_X ... METHOD FB_X : INT` is valid ST, but in C++ a member
 * function named like its class declares a constructor ("return type
 * specification for constructor invalid"). Such a METHOD is emitted under
 * another name: its own with underscores appended (`FB_X_`), as many as make a
 * name no declaration of the program has.
 *
 * A virtual function has one name along its whole chain, so the rename covers
 * the METHOD's slot: the topmost declarations it overrides or implements, and
 * every block or interface reaching one of them (overrides, implementers,
 * interface bases). Nothing else changes name: a METHOD a class only inherits
 * under the class's own name keeps it, and codegen calls it through its base
 * (`static_cast<Base&>(x).M()`).
 *
 * A library's METHOD keeps the C++ name its manifest records (`cppName`, else
 * its name), and so do its overrides and implementations here. A slot that a
 * library declares cannot be renamed: {@link MethodRenaming.conflicts} reports
 * a block that would need it.
 *
 * A METHOD whose written name a renamed member of its class takes, or that is
 * named like a user type its class uses (see member-mangling.ts,
 * `memberNameCollisions`), is renamed the same way, with its slot.
 *
 * A METHOD written as the C++ name of an inherited METHOD (`FB_X_`) is renamed
 * further, since it would override that one.
 *
 * Only the C++ name changes: diagnostics, debugger paths, fault messages and
 * manifests keep the name as written.
 */

import type { CompilationUnit, VarBlock } from "../frontend/ast.js";
import { RUNTIME_NAMESPACE_NAMES } from "../backend/global-naming.js";
import type {
  LibraryFBEntry,
  StlibArchive,
} from "../library/library-manifest.js";
import {
  LibraryBlockResolver,
  type LibraryBlockRef,
} from "../library/library-base.js";
import {
  blockNamed,
  declarationNamed,
  declarationsNamed,
} from "../frontend/declaration-index.js";

/** A METHOD, of the sources or a library. */
interface OwnedMethod {
  name: string;
  cppName?: string | undefined;
  /** A source's; `parameters` is a library's. */
  varBlocks?: readonly VarBlock[];
  parameters?: readonly unknown[];
}

const PARAMETER_BLOCKS = new Set(["VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT"]);

/** The number of its C++ parameters. */
const parameterCount = (m: OwnedMethod): number =>
  m.parameters?.length ??
  (m.varBlocks ?? [])
    .filter((b) => PARAMETER_BLOCKS.has(b.blockType))
    .flatMap((b) => b.declarations)
    .reduce((n, d) => n + d.names.length, 0);

/** A block or interface, as far as its methods' C++ names go. */
export interface MethodOwner {
  /** The ST name. */
  name: string;
  /** The declared name, where a library compile gave the block another (`K__LA`). */
  declaredName?: string;
  /** A PROGRAM: its METHODs and ACTIONs, which nothing overrides. */
  program?: true;
  /** The library being compiled that declares it, in a library compile. */
  compiledIn?: string;
  /** Declared by a library: its methods' C++ names are fixed. */
  library: boolean;
  /** Its own METHODs, with the C++ name a library recorded where it differs. */
  methods: ReadonlyArray<OwnedMethod>;
  /** What it EXTENDS and IMPLEMENTS (an interface: the interfaces it EXTENDS). */
  bases: readonly string[];
  /** A block's EXTENDS, when it has one. */
  extends?: string | undefined;
  /** The library declaring this owner, when a library's. */
  libraryName?: string | undefined;
  /** The library declaring the block its EXTENDS names, when its archive records it. */
  baseLibrary?: string | undefined;
}

/** A block or interface by upper-cased name; `from` is the owner whose base is looked up. */
export type MethodOwnerLookup = (
  upper: string,
  from?: MethodOwner,
) => MethodOwner | undefined;

/** Key identifying an owner: its library (when a library's) and upper-cased name. */
function ownerKey(owner: MethodOwner): string {
  return `${owner.library === true ? (owner.libraryName?.toUpperCase() ?? "") : ""}|${bare(owner.name)}`;
}

/** A block of this compilation whose METHOD cannot be named consistently. */
export interface MethodNameConflict {
  owner: MethodOwner;
  /** The METHOD, as declared by the nearest declaration. */
  method: string;
  /** The library declaring it. */
  libraryOwner: string;
  /** Renamed because a renamed member takes its name or it hides a type, not for its block's name. */
  memberCollision?: true;
}

/** Upper-cased last segment of a possibly qualified name (`NS.I` → `I`). */
function bare(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1).toUpperCase();
}

/** The C++ names of METHODs declared under their block's own name, and of their slots. */
export class MethodRenaming {
  /** Upper-cased METHOD name → the owners of its renamed slots by owner key. */
  private readonly renamedRoots = new Map<string, Map<string, MethodOwner>>();
  /** Per library compiled ("" for a program), upper-cased METHOD name → the underscores its renamed C++ name appends. */
  private readonly suffixes = new Map<string, Map<string, string>>();
  private readonly takenBy = new Map<string, ReadonlySet<string>>();
  private readonly local = new Map<string, MethodOwner>();
  private readonly ancestorCache = new Map<string, MethodOwner[]>();
  /** The forced renamings: upper-cased block and METHOD. */
  private readonly forcedPairs: Array<{ owner: string; method: string }> = [];

  /**
   * `taken` gives the upper-cased names a renamed METHOD must not take; it is
   * read only when some METHOD is renamed; of a library compiled, those that
   * do not depend on what is compiled beside it. `classCppName` gives a block's C++
   * class name where the AST does not yet carry it (a block named like a
   * runtime function, before codegen renames it). `forced` gives, per
   * upper-cased block, METHODs renamed because a renamed member takes their
   * name.
   */
  constructor(
    locals: readonly MethodOwner[],
    private readonly lookup: MethodOwnerLookup,
    private readonly taken: (library?: string) => ReadonlySet<string> = () =>
      new Set(),
    classCppName: (name: string) => string = (name) => name,
    forced: Readonly<Record<string, readonly string[]>> = {},
  ) {
    for (const owner of locals) this.local.set(bare(owner.name), owner);
    for (const owner of locals) {
      const upper = bare(owner.declaredName ?? owner.name);
      // A PROGRAM's class is Program_NAME
      if (owner.program === true) continue;
      if (classCppName(upper).toUpperCase() !== upper) continue;
      if (
        declarationNamed(owner.methods, upper) === undefined &&
        !this.forwardsOwnName(owner)
      ) {
        continue;
      }
      let roots = this.renamedRoots.get(upper);
      if (roots === undefined) {
        roots = new Map();
        this.renamedRoots.set(upper, roots);
      }
      for (const r of this.roots(owner, upper)) roots.set(ownerKey(r), r);
    }
    for (const [owner, methods] of Object.entries(forced)) {
      for (const method of methods) this.force(owner, method);
    }
    this.nameSlots(locals);
    // A METHOD written as the C++ name another it inherits has moves on
    for (let round = 0; round < 8; round++) {
      let grew = false;
      for (const owner of locals) {
        for (const method of owner.methods) {
          if (!this.takesInheritedName(owner, method)) continue;
          this.force(owner.name, method.name);
          grew = true;
        }
      }
      if (!grew) break;
      this.nameSlots(locals);
    }
  }

  /** Rename METHOD `method` of block `owner`, with its slot. */
  private force(owner: string, method: string): void {
    const upper = method.toUpperCase();
    this.forcedPairs.push({ owner: bare(owner), method: upper });
    const found = this.roots(owner, upper);
    if (found.length === 0) return;
    let roots = this.renamedRoots.get(upper);
    if (roots === undefined) {
      roots = new Map();
      this.renamedRoots.set(upper, roots);
    }
    for (const r of found) roots.set(ownerKey(r), r);
  }

  /** Whether `method` of `owner` is written as the C++ name of another METHOD its bases have. */
  private takesInheritedName(owner: MethodOwner, method: OwnedMethod): boolean {
    if (owner.extends === undefined) return false;
    const upper = method.name.toUpperCase();
    if (
      this.forcedPairs.some(
        (p) => p.owner === bare(owner.name) && p.method === upper,
      )
    ) {
      return false;
    }
    const chain = this.blockChain(owner);
    // A library's interface fixes the name: with other parameters both stay, as C++ overloads
    const isFixed = this.declarers(owner, upper).some(
      (d) =>
        d.owner.library &&
        !chain.includes(d.owner) &&
        (d.cppName ?? d.name).toUpperCase() === upper,
    );
    return chain
      .slice(1)
      .some((base) =>
        base.methods.some(
          (m) =>
            m.name.toUpperCase() !== upper &&
            upper.startsWith(m.name.toUpperCase()) &&
            !(isFixed && parameterCount(m) !== parameterCount(method)) &&
            this.cppName(base.name, m.name, m.name, base).toUpperCase() ===
              upper,
        ),
      );
  }

  /** `owner` and the blocks it extends, nearest first. */
  private blockChain(owner: MethodOwner): MethodOwner[] {
    const chain: MethodOwner[] = [];
    for (
      let at: MethodOwner | undefined = owner;
      at !== undefined && chain.length < 256 && !chain.includes(at);
      at = at.extends === undefined ? undefined : this.ownerOf(at.extends, at)
    ) {
      chain.push(at);
    }
    return chain;
  }

  /** Extend each renamed slot to what shares it, and settle its C++ name. */
  private nameSlots(locals: readonly MethodOwner[]): void {
    // Every block or interface reaching a renamed root shares its slot
    for (const [method, roots] of this.renamedRoots) {
      let grew = true;
      while (grew) {
        grew = false;
        for (const owner of locals) {
          const mine = this.roots(owner, method);
          if (!mine.some((r) => roots.has(ownerKey(r)))) continue;
          for (const r of mine) {
            const key = ownerKey(r);
            if (!roots.has(key)) {
              roots.set(key, r);
              grew = true;
            }
          }
        }
      }
    }
    for (const [method, roots] of this.renamedRoots) {
      for (const { compiledIn: library } of roots.values()) {
        const key = library ?? "";
        const names = this.takenBy.get(key) ?? this.taken(library);
        this.takenBy.set(key, names);
        let suffix = "_";
        while (names.has(`${method}${suffix}`)) suffix += "_";
        const suffixes = this.suffixes.get(key) ?? new Map<string, string>();
        this.suffixes.set(key, suffixes.set(method, suffix));
      }
    }
  }

  /**
   * `owner`, a block, implements an interface METHOD of its own name that a
   * base provides: codegen then declares a forwarding member of that name.
   */
  private forwardsOwnName(owner: MethodOwner): boolean {
    if (owner.extends === undefined) return false;
    const upper = bare(owner.declaredName ?? owner.name);
    const inherited = new Set(
      this.ancestors(owner.extends).map((o) => bare(o.name)),
    );
    return owner.bases
      .filter((b) => bare(b) !== bare(owner.extends!))
      .flatMap((b) => this.ancestors(b))
      .some(
        (i) =>
          !inherited.has(bare(i.name)) &&
          declarationNamed(i.methods, upper) !== undefined,
      );
  }

  /** Upper-cased METHOD names renamed in this compilation. */
  get renamed(): ReadonlySet<string> {
    return new Set(this.renamedRoots.keys());
  }

  /** The owner `upper` names, this compilation's first, or the base `upper` of `from`. */
  private ownerOf(upper: string, from?: MethodOwner): MethodOwner | undefined {
    const key = bare(upper);
    if (from?.library === true) {
      const found = this.lookup(key, from);
      if (found !== undefined) return found;
      return this.local.get(key) ?? this.lookup(key);
    }
    return this.local.get(key) ?? this.lookup(key);
  }

  /** `owner` and everything it extends or implements, nearest first. */
  private ancestors(owner: string | MethodOwner): MethodOwner[] {
    const startOwner = typeof owner === "string" ? this.ownerOf(owner) : owner;
    if (startOwner === undefined) return [];
    const start = ownerKey(startOwner);
    const cached = this.ancestorCache.get(start);
    if (cached !== undefined) return cached;
    const out: MethodOwner[] = [];
    const seen = new Set<string>();
    const queue: MethodOwner[] = [startOwner];
    while (queue.length > 0 && out.length < 256) {
      const current = queue.shift()!;
      const key = ownerKey(current);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(current);
      for (const base of current.bases) {
        const next = this.ownerOf(base, current);
        if (next !== undefined) queue.push(next);
      }
    }
    this.ancestorCache.set(start, out);
    return out;
  }

  /** The declarations of METHOD `method` that `owner` reaches, nearest first. */
  private declarers(
    owner: string | MethodOwner,
    method: string,
  ): Array<{ owner: MethodOwner; name: string; cppName?: string | undefined }> {
    const upper = method.toUpperCase();
    return this.ancestors(owner).flatMap((o) =>
      declarationsNamed(o.methods, upper).map((m) => ({
        owner: o,
        name: m.name,
        cppName: m.cppName,
      })),
    );
  }

  /** The topmost declarations of METHOD `method` that `owner` reaches: the roots of its slot. */
  private roots(owner: string | MethodOwner, method: string): MethodOwner[] {
    const self = typeof owner === "string" ? this.ownerOf(owner) : owner;
    if (self === undefined) return [];
    return this.declarers(self, method)
      .filter(
        (d) =>
          this.declarers(d.owner, method).filter(
            (x) => ownerKey(x.owner) !== ownerKey(d.owner),
          ).length === 0,
      )
      .map((d) => d.owner);
  }

  /** The root of the renamed slot of METHOD `upper` that `owner` reaches. */
  private renamedRootOf(
    owner: MethodOwner,
    upper: string,
  ): MethodOwner | undefined {
    const roots = this.renamedRoots.get(upper);
    return roots === undefined
      ? undefined
      : this.roots(owner, upper).find((r) => roots.has(ownerKey(r)));
  }

  /**
   * The C++ name of METHOD `method` called on or declared by `owner` (any
   * case; undefined when unknown), given the name codegen would emit.
   */
  cppName(
    owner: string | undefined,
    method: string,
    emitted: string,
    resolved?: MethodOwner,
  ): string {
    const upper = method.toUpperCase();
    const start =
      resolved ?? (owner === undefined ? undefined : this.ownerOf(owner));
    if (start === undefined) {
      // Unresolved receiver: only a name renamed here can be meant renamed
      const suffix = [...this.suffixes.values()]
        .map((s) => s.get(upper))
        .find((s) => s !== undefined);
      return suffix !== undefined ? `${emitted}${suffix}` : emitted;
    }
    // A block overrides the METHOD it inherits; codegen forwards an interface's
    // of another C++ name to it
    const chain = new Set(this.blockChain(start).map(ownerKey));
    const fromLibraries = this.declarers(start, upper).filter(
      (d) => d.owner.library,
    );
    const fromLibrary =
      fromLibraries.find((d) => chain.has(ownerKey(d.owner))) ??
      fromLibraries[0];
    if (fromLibrary !== undefined) return fromLibrary.cppName ?? emitted;
    const root = this.renamedRootOf(start, upper);
    const suffix = root && this.suffixes.get(root.compiledIn ?? "")?.get(upper);
    return suffix !== undefined ? `${emitted}${suffix}` : emitted;
  }

  /**
   * Blocks and interfaces of this compilation that declare a METHOD of their
   * own name in a slot a library declares: the library's C++ name is fixed, so
   * the METHOD would keep its class's name, which no C++ builds.
   */
  conflicts(): MethodNameConflict[] {
    const out: MethodNameConflict[] = [];
    for (const [upper, roots] of this.renamedRoots) {
      const libraryRoot = [...roots.values()].find((o) => o.library === true);
      if (libraryRoot === undefined) continue;
      for (const owner of this.local.values()) {
        if (this.renamedRootOf(owner, upper) === undefined) continue;
        const own = declarationNamed(owner.methods, upper);
        if (
          own === undefined ||
          bare(owner.declaredName ?? owner.name) !== upper
        ) {
          continue;
        }
        out.push({ owner, method: own.name, libraryOwner: libraryRoot.name });
      }
    }
    // A METHOD a renamed member's name takes, or that hides a type its block uses,
    // in a slot a library declares under that C++ name
    for (const { owner: ownerUpper, method } of this.forcedPairs) {
      const owner = this.local.get(ownerUpper);
      if (owner === undefined) continue;
      const [nearest] = this.declarers(owner, method);
      const library = this.declarers(owner, method).find(
        (d) => d.owner.library,
      );
      if (nearest === undefined || library === undefined) continue;
      if ((library.cppName ?? library.name).toUpperCase() !== method) continue;
      out.push({
        owner,
        method: nearest.name,
        libraryOwner: library.owner.name,
        memberCollision: true,
      });
    }
    return out;
  }
}

/**
 * The owners of `ast`: its blocks and own interfaces as `locals`, and the
 * library interfaces it was given (`InterfaceDeclaration.library`) by name.
 */
export function astMethodOwners(ast: CompilationUnit): {
  locals: MethodOwner[];
  libraryInterfaces: Map<string, MethodOwner>;
} {
  const declaredName = (name: string): { declaredName?: string } => {
    const declared = ast.declaredTypeNames?.get(name.toUpperCase());
    // A runtime name is never the class's: that is `MAX__L`
    return declared === undefined ||
      RUNTIME_NAMESPACE_NAMES.has(declared.toUpperCase())
      ? {}
      : { declaredName: declared };
  };
  const compiledIn = (d: { libraryOwner?: string }): { compiledIn?: string } =>
    ast.declaredTypeNames !== undefined
      ? { compiledIn: d.libraryOwner ?? OWN_LIBRARY }
      : {};
  const locals: MethodOwner[] = ast.functionBlocks.map((fb) => ({
    name: fb.name,
    ...declaredName(fb.name),
    ...compiledIn(fb),
    library: false,
    methods: fb.methods,
    extends: fb.extends,
    bases: [
      ...(fb.extends !== undefined ? [fb.extends] : []),
      ...(fb.implements ?? []),
    ],
  }));
  for (const program of ast.programs) {
    if (program.methods.length === 0) continue;
    locals.push({
      name: program.name,
      program: true,
      library: false,
      methods: program.methods,
      bases: [],
    });
  }
  const libraryInterfaces = new Map<string, MethodOwner>();
  for (const itf of ast.interfaces) {
    const owner: MethodOwner = {
      name: itf.name,
      library: itf.library !== undefined,
      methods: itf.methods,
      bases: itf.extends ?? [],
      ...(itf.library !== undefined
        ? { libraryName: itf.library }
        : compiledIn(itf)),
    };
    if (owner.library) libraryInterfaces.set(bare(itf.name), owner);
    else locals.push(owner);
  }
  return { locals, libraryInterfaces };
}

/** A library FUNCTION_BLOCK as an owner, from its manifest entry. */
export function libraryFBOwner(
  fb: LibraryFBEntry,
  libraryName?: string,
  baseLibrary?: string,
): MethodOwner {
  return {
    name: fb.name,
    library: true,
    methods: fb.methods ?? [],
    ...(fb.extends !== undefined ? { extends: fb.extends } : {}),
    bases: [
      ...(fb.extends !== undefined ? [fb.extends] : []),
      ...(fb.implements ?? []),
    ],
    ...(libraryName !== undefined ? { libraryName } : {}),
    ...(baseLibrary !== undefined ? { baseLibrary } : {}),
  };
}

/**
 * The renaming of `ast`'s METHODs beside `archives`' blocks: what codegen and
 * the library compiler both apply.
 */
export function methodRenamingOf(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
): MethodRenaming {
  const { locals, libraryInterfaces } = astMethodOwners(ast);
  const resolver = new LibraryBlockResolver(archives);
  const blocks = new Map<string, MethodOwner>();
  const byLibrary = new Map<string, Map<string, MethodOwner>>();
  const ownerFor = (ref: LibraryBlockRef): MethodOwner => {
    const library = ref.archive.manifest.name;
    const libKey = library.toUpperCase();
    let owners = byLibrary.get(libKey);
    if (owners === undefined) {
      owners = new Map();
      byLibrary.set(libKey, owners);
    }
    const upper = bare(ref.fb.name);
    let owner = owners.get(upper);
    if (owner === undefined) {
      const base = resolver.base(ref);
      owner = libraryFBOwner(ref.fb, library, base?.archive.manifest.name);
      owners.set(upper, owner);
    }
    return owner;
  };
  for (const archive of archives) {
    for (const fb of archive.manifest.functionBlocks) {
      const upper = bare(fb.name);
      if (!blocks.has(upper)) {
        blocks.set(upper, ownerFor({ archive, fb }));
      }
    }
  }
  const lookup = (
    upper: string,
    from?: MethodOwner,
  ): MethodOwner | undefined => {
    if (from?.library === true && from.baseLibrary !== undefined) {
      const ref = resolver.find(upper, from.baseLibrary);
      if (ref !== undefined) return ownerFor(ref);
    }
    const itf = libraryInterfaces.get(upper);
    if (itf !== undefined) return itf;
    return blocks.get(upper);
  };
  return new MethodRenaming(
    locals,
    lookup,
    (library) =>
      library === undefined
        ? takenNames(ast, archives)
        : takenNamesOfLibrary(ast, archives, library),
    undefined,
    ast.methodNameCollisions,
  );
}

/** The library of a compile of one library alone, whose declarations record none. */
const OWN_LIBRARY = "*";

/**
 * {@link takenNames} of `library`, compiled alone or in a group: what its own
 * declarations declare and use, and the members its blocks inherit.
 */
function takenNamesOfLibrary(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  library: string,
): Set<string> {
  const isOwn = (d: { libraryOwner?: string }): boolean =>
    (d.libraryOwner ?? OWN_LIBRARY) === library;
  const functionBlocks = ast.functionBlocks.filter(isOwn);
  const names = takenNames(
    {
      ...ast,
      functionBlocks,
      programs: ast.programs.filter(isOwn),
      functions: ast.functions.filter(isOwn),
      interfaces: ast.interfaces.filter(
        (i) => i.library === undefined && isOwn(i),
      ),
      types: ast.types.filter(isOwn),
      globalVarBlocks: ast.globalVarBlocks.filter(isOwn),
      actions: ast.actions.filter(isOwn),
      referenceArrayAliases: (ast.referenceArrayAliases ?? []).filter(isOwn),
    },
    [],
  );
  const resolver = new LibraryBlockResolver(archives);
  const add = (members: ReadonlyArray<{ name: string }>): void => {
    for (const { name } of members) {
      names.add(name.toUpperCase());
      names.add(`${name.toUpperCase()}_`);
    }
  };
  for (const fb of functionBlocks) {
    const seen = new Set<string>();
    let base = fb.extends?.toUpperCase();
    while (base !== undefined && !seen.has(base)) {
      seen.add(base);
      const sibling = blockNamed(ast, base);
      if (sibling !== undefined) {
        for (const block of sibling.varBlocks) {
          for (const d of block.declarations) {
            add(d.names.map((name) => ({ name })));
          }
        }
        add([...sibling.methods, ...sibling.properties]);
        base = sibling.extends?.toUpperCase();
        continue;
      }
      let ref = resolver.find(base);
      for (let depth = 0; ref !== undefined && depth < 256; depth++) {
        const { inputs, outputs, inouts, locals, methods, properties } = ref.fb;
        for (const members of [
          inputs,
          outputs,
          inouts,
          locals ?? [],
          methods ?? [],
          properties ?? [],
        ]) {
          add(members);
        }
        ref = resolver.base(ref);
      }
      break;
    }
  }
  return names;
}

/**
 * Upper-cased names a renamed METHOD must not take: every name the program
 * and its libraries declare or use, and, for each variable and library
 * declaration, the name with the underscore a renamed member or global gets.
 */
export function takenNames(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
): Set<string> {
  const names = new Set<string>();
  const seen = new Set<object>();
  const visit = (node: unknown, mangled: boolean): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) visit(item, mangled);
      return;
    }
    for (const [key, value] of Object.entries(node)) {
      const strings =
        typeof value === "string" && NAME_KEYS.has(key)
          ? [value]
          : (key === "names" || key === "fieldAccess") && Array.isArray(value)
            ? value.filter((v): v is string => typeof v === "string")
            : undefined;
      if (strings === undefined) {
        visit(value, mangled);
        continue;
      }
      for (const name of strings) {
        const upper = name.toUpperCase();
        names.add(upper);
        if (mangled || key === "names") names.add(`${upper}_`);
      }
    }
  };
  visit(ast, false);
  for (const archive of archives) visit(archive.manifest, true);
  return names;
}

/** AST and manifest keys whose string value is a name. */
const NAME_KEYS = new Set([
  "name",
  "cppName",
  "functionName",
  "methodName",
  "instanceName",
]);
