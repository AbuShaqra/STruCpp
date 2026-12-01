// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The one rule for renaming a C++ member function whose ST name would not
 * survive translation: a METHOD named like the class it is a member of.
 *
 * `FUNCTION_BLOCK FB_X ... METHOD FB_X : INT` is valid ST, but in C++ a member
 * function named like its class declares a constructor ("return type
 * specification for constructor invalid"), and one a class inherits under its
 * own name is hidden by the injected class name. Such a method is emitted with
 * a trailing underscore (`FB_X_`), as a renamed member is.
 *
 * A virtual function has one name along its whole chain, so the rule is by
 * name: every METHOD of this compilation named N is renamed once some block or
 * interface of it named N has a METHOD N, its own or inherited. A method a
 * library declares keeps the C++ name its manifest records (`cppName`, else
 * its name), and so do its overrides and implementations here; where that
 * leaves two names for one function, or a block with a method of its own name,
 * {@link MethodRenaming.conflicts} reports it.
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
}

/** A block or interface by upper-cased name; undefined when not known. */
export type MethodOwnerLookup = (upper: string) => MethodOwner | undefined;

/** A block of this compilation whose METHODs cannot all be named consistently. */
export interface MethodNameConflict {
  owner: MethodOwner;
  /** The METHOD, as declared by the nearest declaration. */
  method: string;
  /** The library declaring it. */
  libraryOwner: string;
}

/** Upper-cased last segment of a possibly qualified name (`NS.I` → `I`). */
function bare(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1).toUpperCase();
}

/** Method names a block's class is renamed by, and the C++ name of each method. */
export class MethodRenaming {
  /** Upper-cased METHOD names renamed in this compilation. */
  readonly renamed = new Set<string>();
  /** Upper-cased METHOD names a library records under another C++ name. */
  private readonly libraryRenamed = new Set<string>();
  private readonly local = new Map<string, MethodOwner>();
  /** `OWNER.METHOD` → the library declaration it reaches and its recorded C++ name; null when none. */
  private readonly libraryDeclarer = new Map<
    string,
    { cppName?: string | undefined } | null
  >();

  constructor(
    locals: readonly MethodOwner[],
    private readonly lookup: MethodOwnerLookup,
    libraryRenamed: Iterable<string> = [],
  ) {
    for (const name of libraryRenamed) this.libraryRenamed.add(bare(name));
    for (const owner of locals) this.local.set(bare(owner.name), owner);
    for (const owner of locals) {
      const upper = bare(owner.name);
      if (this.declarers(upper, upper).length > 0) this.renamed.add(upper);
    }
  }

  /** The owner `upper` names, this compilation's first. */
  private ownerOf(upper: string): MethodOwner | undefined {
    const key = bare(upper);
    return this.local.get(key) ?? this.lookup(key);
  }

  /** `owner` and everything it extends or implements, nearest first. */
  private ancestors(owner: string): MethodOwner[] {
    const out: MethodOwner[] = [];
    const seen = new Set<string>();
    const queue = [bare(owner)];
    while (queue.length > 0 && out.length < 256) {
      const upper = queue.shift()!;
      if (seen.has(upper)) continue;
      seen.add(upper);
      const found = this.ownerOf(upper);
      if (found === undefined) continue;
      out.push(found);
      for (const base of found.bases) queue.push(bare(base));
    }
    return out;
  }

  /** The declarations of METHOD `method` that `owner` reaches. */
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

  /**
   * The C++ name of METHOD `method` called on or declared by `owner` (any
   * case; undefined when unknown), given the name codegen would emit.
   */
  cppName(owner: string | undefined, method: string, emitted: string): string {
    const upper = method.toUpperCase();
    const known = owner !== undefined && this.ownerOf(owner) !== undefined;
    if (known) {
      const key = `${bare(owner)}.${upper}`;
      let fromLibrary = this.libraryDeclarer.get(key);
      if (fromLibrary === undefined) {
        const found = this.declarers(owner, upper).find((d) => d.owner.library);
        fromLibrary = found === undefined ? null : { cppName: found.cppName };
        this.libraryDeclarer.set(key, fromLibrary);
      }
      if (fromLibrary !== null) return fromLibrary.cppName ?? emitted;
      return this.renamed.has(upper) ? `${emitted}_` : emitted;
    }
    return this.renamed.has(upper) || this.libraryRenamed.has(upper)
      ? `${emitted}_`
      : emitted;
  }

  /**
   * Blocks and interfaces of this compilation whose METHOD would get two C++
   * names (a library's and this compilation's), or that keep a library's
   * METHOD of their own name: neither builds.
   */
  conflicts(): MethodNameConflict[] {
    const out: MethodNameConflict[] = [];
    for (const owner of this.local.values()) {
      const names = new Set(
        this.ancestors(owner.name).flatMap((o) =>
          o.methods.map((m) => m.name.toUpperCase()),
        ),
      );
      for (const upper of names) {
        const found = this.declarers(owner.name, upper);
        const library = found.find((d) => d.owner.library);
        if (library === undefined) continue;
        const fixed = (library.cppName ?? library.name).toUpperCase();
        // Each declaration named as on its own chain
        const clash =
          fixed === bare(owner.name) ||
          found.some(
            (d) =>
              (d.owner.library
                ? (d.cppName ?? d.name)
                : this.cppName(d.owner.name, d.name, d.name)
              ).toUpperCase() !== fixed,
          );
        if (clash) {
          out.push({
            owner,
            method: found[0]!.name,
            libraryOwner: library.owner.name,
          });
        }
      }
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
  const renamed: string[] = [];
  for (const archive of archives) {
    for (const fb of archive.manifest.functionBlocks) {
      const upper = bare(fb.name);
      if (!blocks.has(upper)) blocks.set(upper, libraryFBOwner(fb));
    }
  }
  for (const owner of [...blocks.values(), ...libraryInterfaces.values()]) {
    for (const m of owner.methods) {
      if (m.cppName !== undefined && m.cppName !== m.name) renamed.push(m.name);
    }
  }
  return new MethodRenaming(
    locals,
    (upper) => libraryInterfaces.get(upper) ?? blocks.get(upper),
    renamed,
  );
}
