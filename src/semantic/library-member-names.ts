// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The members a global may be followed by, of the sources' and of libraries'
 * types: what `g.x` names where `g` is a library's namespace too.
 */
import type { CompilationUnit, TypeReference } from "../frontend/ast.js";
import type {
  LibraryGlobalEntry,
  LibraryManifest,
  StlibArchive,
} from "../library/library-manifest.js";
import { isElementaryType } from "./type-registry.js";

/** Each upper-cased member, and whether `g.member(...)` may be a call of it. */
export type MemberNames = ReadonlyMap<string, boolean>;

/** The declared name in `NS.T`. */
const lastPart = (name: string): string =>
  name.slice(name.lastIndexOf(".") + 1).toUpperCase();

const callable = (type: string): boolean => !isElementaryType(lastPart(type));

/** Finds the members of STRUCTs, UNIONs and blocks by the name of their type. */
export class MemberLookup {
  private readonly found = new Map<string, MemberNames | undefined>();

  constructor(
    private readonly ast: CompilationUnit | undefined,
    private readonly archives: readonly StlibArchive[],
  ) {}

  /** Of a variable declared with `type`; undefined where it has none or they are not known. */
  ofReference(type: TypeReference): MemberNames | undefined {
    return (type.referenceKind === "none" ||
      type.referenceKind === "reference_to") &&
      type.referenceChain === undefined &&
      type.arrayDimensions === undefined
      ? this.ofType(type.name)
      : undefined;
  }

  /** Of the library global `g`. */
  ofGlobal(
    g: LibraryGlobalEntry,
    manifest: LibraryManifest,
  ): MemberNames | undefined {
    const kind = g.referenceKind ?? "none";
    return g.arrayDimensions === undefined &&
      g.referenceChain === undefined &&
      (kind === "none" || kind === "reference_to")
      ? this.ofType(g.type, manifest)
      : undefined;
  }

  private ofType(
    name: string,
    first?: LibraryManifest,
  ): MemberNames | undefined {
    const key = `${first?.name ?? ""}:${name.toUpperCase()}`;
    if (this.found.has(key)) return this.found.get(key);
    // A type that contains itself has no members to find
    this.found.set(key, undefined);
    const upper = lastPart(name);
    const members =
      first === undefined
        ? (this.inSources(upper) ?? this.inLibraries(upper))
        : (this.inLibraries(upper, first) ?? this.inSources(upper));
    this.found.set(key, members);
    return members;
  }

  /** `own` with the members of `base`; undefined where those are not known. */
  private with(
    own: Iterable<[string, boolean]>,
    base: string | undefined,
    first?: LibraryManifest,
  ): MemberNames | undefined {
    const inherited = base === undefined ? new Map() : this.ofType(base, first);
    return inherited === undefined
      ? undefined
      : new Map([...inherited, ...own]);
  }

  private inSources(upper: string): MemberNames | undefined {
    const type = this.ast?.types.find((t) => t.name.toUpperCase() === upper);
    if (type?.definition.kind === "TypeReference") {
      return this.ofReference(type.definition);
    }
    if (type?.definition.kind === "StructDefinition") {
      return this.with(
        type.definition.fields.flatMap((f) =>
          f.names.map((n): [string, boolean] => [
            n.toUpperCase(),
            callable(f.type.name),
          ]),
        ),
        type.extends?.name,
      );
    }
    const fb = this.ast?.functionBlocks.find(
      (b) => b.name.toUpperCase() === upper,
    );
    if (fb === undefined) return undefined;
    return this.with(
      [
        ...fb.varBlocks.flatMap((b) =>
          b.declarations.flatMap((d) =>
            d.names.map((n): [string, boolean] => [n, callable(d.type.name)]),
          ),
        ),
        ...[...fb.methods, ...fb.properties, ...fb.actions].map(
          (m): [string, boolean] => [m.name, true],
        ),
      ].map(([n, call]) => [n.toUpperCase(), call]),
      fb.extends,
    );
  }

  private inLibraries(
    upper: string,
    first?: LibraryManifest,
  ): MemberNames | undefined {
    const manifests = this.archives.map((a) => a.manifest);
    for (const m of first === undefined ? manifests : [first, ...manifests]) {
      const named = (e: { name: string }): boolean =>
        e.name.toUpperCase() === upper;
      const type = m.types.find(named);
      if (type?.kind === "alias") {
        return type.baseType !== undefined && type.arrayDimensions === undefined
          ? this.ofType(type.baseType, m)
          : undefined;
      }
      if (type !== undefined) {
        return type.fields === undefined
          ? undefined
          : this.with(
              type.fields.map((f) => [f.name.toUpperCase(), callable(f.type)]),
              type.extends,
              m,
            );
      }
      const fb = m.functionBlocks.find(named);
      if (fb === undefined) continue;
      return this.with(
        [
          ...[
            ...fb.inputs,
            ...fb.outputs,
            ...fb.inouts,
            ...(fb.locals ?? []),
          ].map((v): [string, boolean] => [v.name, callable(v.type)]),
          ...[...(fb.methods ?? []), ...(fb.properties ?? [])].map(
            (d): [string, boolean] => [d.name, true],
          ),
        ].map(([n, call]) => [n.toUpperCase(), call]),
        fb.extends,
        m,
      );
    }
    return undefined;
  }
}
