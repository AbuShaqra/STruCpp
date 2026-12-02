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
 * A METHOD whose written name a renamed member of its class takes (see
 * member-mangling.ts, `memberNameCollisions`) is renamed the same way, with
 * its slot.
 *
 * Only the C++ name changes: diagnostics, debugger paths, fault messages and
 * manifests keep the name as written.
 */

import type { CompilationUnit } from "../frontend/ast.js";
import type {
  LibraryFBEntry,
  StlibArchive,
} from "../library/library-manifest.js";

/** A block or interface, as far as its methods' C++ names go. */
export interface MethodOwner {
  /** The ST name. */
  name: string;
  /** Declared by a library: its methods' C++ names are fixed. */
  library: boolean;
  /** Its own METHODs, with the C++ name a library recorded where it differs. */
  methods: ReadonlyArray<{ name: string; cppName?: string | undefined }>;
  /** What it EXTENDS and IMPLEMENTS (an interface: the interfaces it EXTENDS). */
  bases: readonly string[];
  /** A block's EXTENDS, when it has one. */
  extends?: string | undefined;
}

/** A block or interface by upper-cased name; undefined when not known. */
export type MethodOwnerLookup = (upper: string) => MethodOwner | undefined;

/** A block of this compilation whose METHOD cannot be named consistently. */
export interface MethodNameConflict {
  owner: MethodOwner;
  /** The METHOD, as declared by the nearest declaration. */
  method: string;
  /** The library declaring it. */
  libraryOwner: string;
  /** Renamed because a renamed member takes its name, not for its block's name. */
  memberCollision?: true;
}

/** Upper-cased last segment of a possibly qualified name (`NS.I` → `I`). */
function bare(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1).toUpperCase();
}

/** The C++ names of METHODs declared under their block's own name, and of their slots. */
export class MethodRenaming {
  /** Upper-cased METHOD name → upper-cased roots of its renamed slots. */
  private readonly renamedRoots = new Map<string, Set<string>>();
  /** Upper-cased METHOD name → the underscores its renamed C++ name appends. */
  private readonly suffixes = new Map<string, string>();
  private readonly local = new Map<string, MethodOwner>();
  private readonly ancestorCache = new Map<string, MethodOwner[]>();
  /** The forced renamings: upper-cased block and METHOD. */
  private readonly forcedPairs: Array<{ owner: string; method: string }> = [];

  /**
   * `taken` gives the upper-cased names a renamed METHOD must not take; it is
   * read only when some METHOD is renamed. `classCppName` gives a block's C++
   * class name where the AST does not yet carry it (a block named like a
   * runtime function, before codegen renames it). `forced` gives, per
   * upper-cased block, METHODs renamed because a renamed member takes their
   * name.
   */
  constructor(
    locals: readonly MethodOwner[],
    private readonly lookup: MethodOwnerLookup,
    taken: () => ReadonlySet<string> = () => new Set(),
    classCppName: (name: string) => string = (name) => name,
    forced: Readonly<Record<string, readonly string[]>> = {},
  ) {
    for (const owner of locals) this.local.set(bare(owner.name), owner);
    for (const owner of locals) {
      const upper = bare(owner.name);
      if (classCppName(owner.name).toUpperCase() !== upper) continue;
      if (
        !owner.methods.some((m) => m.name.toUpperCase() === upper) &&
        !this.forwardsOwnName(owner)
      ) {
        continue;
      }
      let roots = this.renamedRoots.get(upper);
      if (roots === undefined) {
        roots = new Set();
        this.renamedRoots.set(upper, roots);
      }
      for (const r of this.roots(upper, upper)) roots.add(bare(r.name));
    }
    for (const [owner, methods] of Object.entries(forced)) {
      for (const method of methods) {
        const upper = method.toUpperCase();
        this.forcedPairs.push({ owner: bare(owner), method: upper });
        const found = this.roots(owner, upper);
        if (found.length === 0) continue;
        let roots = this.renamedRoots.get(upper);
        if (roots === undefined) {
          roots = new Set();
          this.renamedRoots.set(upper, roots);
        }
        for (const r of found) roots.add(bare(r.name));
      }
    }
    // Every block or interface reaching a renamed root shares its slot
    for (const [method, roots] of this.renamedRoots) {
      let grew = true;
      while (grew) {
        grew = false;
        for (const owner of locals) {
          const mine = this.roots(owner.name, method).map((r) => bare(r.name));
          if (!mine.some((r) => roots.has(r))) continue;
          for (const r of mine) {
            if (!roots.has(r)) {
              roots.add(r);
              grew = true;
            }
          }
        }
      }
    }
    if (this.renamedRoots.size > 0) {
      const names = taken();
      for (const method of this.renamedRoots.keys()) {
        let suffix = "_";
        while (names.has(`${method}${suffix}`)) suffix += "_";
        this.suffixes.set(method, suffix);
      }
    }
  }

  /**
   * `owner`, a block, implements an interface METHOD of its own name that a
   * base provides: codegen then declares a forwarding member of that name.
   */
  private forwardsOwnName(owner: MethodOwner): boolean {
    if (owner.extends === undefined) return false;
    const upper = bare(owner.name);
    const inherited = new Set(
      this.ancestors(owner.extends).map((o) => bare(o.name)),
    );
    return owner.bases
      .filter((b) => bare(b) !== bare(owner.extends!))
      .flatMap((b) => this.ancestors(b))
      .some(
        (i) =>
          !inherited.has(bare(i.name)) &&
          i.methods.some((m) => m.name.toUpperCase() === upper),
      );
  }

  /** Upper-cased METHOD names renamed in this compilation. */
  get renamed(): ReadonlySet<string> {
    return new Set(this.renamedRoots.keys());
  }

  /** The owner `upper` names, this compilation's first. */
  private ownerOf(upper: string): MethodOwner | undefined {
    const key = bare(upper);
    return this.local.get(key) ?? this.lookup(key);
  }

  /** `owner` and everything it extends or implements, nearest first. */
  private ancestors(owner: string): MethodOwner[] {
    const start = bare(owner);
    const cached = this.ancestorCache.get(start);
    if (cached !== undefined) return cached;
    const out: MethodOwner[] = [];
    const seen = new Set<string>();
    const queue = [start];
    while (queue.length > 0 && out.length < 256) {
      const upper = queue.shift()!;
      if (seen.has(upper)) continue;
      seen.add(upper);
      const found = this.ownerOf(upper);
      if (found === undefined) continue;
      out.push(found);
      for (const base of found.bases) queue.push(bare(base));
    }
    this.ancestorCache.set(start, out);
    return out;
  }

  /** The declarations of METHOD `method` that `owner` reaches, nearest first. */
  private declarers(
    owner: string,
    method: string,
  ): Array<{ owner: MethodOwner; name: string; cppName?: string | undefined }> {
    const upper = method.toUpperCase();
    return this.ancestors(owner).flatMap((o) =>
      o.methods
        .filter((m) => m.name.toUpperCase() === upper)
        .map((m) => ({ owner: o, name: m.name, cppName: m.cppName })),
    );
  }

  /** The topmost declarations of METHOD `method` that `owner` reaches: the roots of its slot. */
  private roots(owner: string, method: string): MethodOwner[] {
    return this.declarers(owner, method)
      .filter(
        (d) =>
          this.declarers(d.owner.name, method).filter(
            (x) => bare(x.owner.name) !== bare(d.owner.name),
          ).length === 0,
      )
      .map((d) => d.owner);
  }

  /** `owner` reaches a renamed slot of METHOD `upper`. */
  private inRenamedSlot(owner: string, upper: string): boolean {
    const roots = this.renamedRoots.get(upper);
    return (
      roots !== undefined &&
      this.roots(owner, upper).some((r) => roots.has(bare(r.name)))
    );
  }

  /**
   * The C++ name of METHOD `method` called on or declared by `owner` (any
   * case; undefined when unknown), given the name codegen would emit.
   */
  cppName(owner: string | undefined, method: string, emitted: string): string {
    const upper = method.toUpperCase();
    if (owner === undefined || this.ownerOf(owner) === undefined) {
      // Unresolved receiver: only a name renamed here can be meant renamed
      const suffix = this.suffixes.get(upper);
      return suffix !== undefined ? `${emitted}${suffix}` : emitted;
    }
    const fromLibrary = this.declarers(owner, upper).find(
      (d) => d.owner.library,
    );
    if (fromLibrary !== undefined) return fromLibrary.cppName ?? emitted;
    const suffix = this.suffixes.get(upper);
    return suffix !== undefined && this.inRenamedSlot(owner, upper)
      ? `${emitted}${suffix}`
      : emitted;
  }

  /**
   * Blocks and interfaces of this compilation that declare a METHOD of their
   * own name in a slot a library declares: the library's C++ name is fixed, so
   * the METHOD would keep its class's name, which no C++ builds.
   */
  conflicts(): MethodNameConflict[] {
    const out: MethodNameConflict[] = [];
    for (const [upper, roots] of this.renamedRoots) {
      const libraryRoot = [...roots]
        .map((r) => this.ownerOf(r))
        .find((o) => o?.library === true);
      if (libraryRoot === undefined) continue;
      for (const owner of this.local.values()) {
        if (!this.inRenamedSlot(owner.name, upper)) continue;
        const own = owner.methods.find((m) => m.name.toUpperCase() === upper);
        if (own === undefined || bare(owner.name) !== upper) continue;
        out.push({ owner, method: own.name, libraryOwner: libraryRoot.name });
      }
    }
    // A METHOD a renamed member's name takes, in a slot a library declares
    for (const { owner: ownerUpper, method } of this.forcedPairs) {
      const owner = this.local.get(ownerUpper);
      const own = owner?.methods.find((m) => m.name.toUpperCase() === method);
      if (owner === undefined || own === undefined) continue;
      const library = this.declarers(owner.name, method).find(
        (d) => d.owner.library,
      );
      if (library === undefined) continue;
      out.push({
        owner,
        method: own.name,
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
  const locals: MethodOwner[] = ast.functionBlocks.map((fb) => ({
    name: fb.name,
    library: false,
    methods: fb.methods,
    extends: fb.extends,
    bases: [
      ...(fb.extends !== undefined ? [fb.extends] : []),
      ...(fb.implements ?? []),
    ],
  }));
  const libraryInterfaces = new Map<string, MethodOwner>();
  for (const itf of ast.interfaces) {
    const owner: MethodOwner = {
      name: itf.name,
      library: itf.library !== undefined,
      methods: itf.methods,
      bases: itf.extends ?? [],
    };
    if (owner.library) libraryInterfaces.set(bare(itf.name), owner);
    else locals.push(owner);
  }
  return { locals, libraryInterfaces };
}

/** A library FUNCTION_BLOCK as an owner, from its manifest entry. */
export function libraryFBOwner(fb: LibraryFBEntry): MethodOwner {
  return {
    name: fb.name,
    library: true,
    methods: fb.methods ?? [],
    bases: [
      ...(fb.extends !== undefined ? [fb.extends] : []),
      ...(fb.implements ?? []),
    ],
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
  const blocks = new Map<string, MethodOwner>();
  for (const archive of archives) {
    for (const fb of archive.manifest.functionBlocks) {
      const upper = bare(fb.name);
      if (!blocks.has(upper)) blocks.set(upper, libraryFBOwner(fb));
    }
  }
  return new MethodRenaming(
    locals,
    (upper) => libraryInterfaces.get(upper) ?? blocks.get(upper),
    () => takenNames(ast, archives),
    undefined,
    ast.methodNameCollisions,
  );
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
