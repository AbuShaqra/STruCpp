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

/** Of a variable that has no members of its own: an elementary one, an array, a pointer, an enumeration. */
const NO_MEMBERS: MemberNames = new Map();

/** Whether another POU may use what is declared so. */
const reachable = (visibility: string | undefined): boolean =>
  visibility !== "PRIVATE" && visibility !== "PROTECTED";

const propertyReachable = (
  own: string | undefined,
  accessors: readonly (string | undefined)[],
): boolean => accessors.some((a) => reachable(a ?? own));

const OUTSIDE_BLOCKS = new Set(["VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT"]);

const callable = (type: string): boolean => !isElementaryType(lastPart(type));

/** Finds the members of STRUCTs, UNIONs and blocks by the name of their type. */
export class MemberLookup {
  private readonly found = new Map<string, MemberNames | undefined>();

  constructor(
    private readonly ast:
      | Pick<CompilationUnit, "types" | "interfaces" | "functionBlocks">
      | undefined,
    private readonly archives: readonly StlibArchive[],
    /** The name a source type written `NS.T` has now, where a group renamed it. */
    private readonly sourceName: (written: string) => string | undefined = () =>
      undefined,
  ) {}

  /** Of a variable declared with `type`; undefined where they are not known. */
  ofReference(type: TypeReference): MemberNames | undefined {
    return (type.referenceKind === "none" ||
      type.referenceKind === "reference_to") &&
      type.referenceChain === undefined &&
      type.arrayDimensions === undefined
      ? this.ofType(type.name)
      : NO_MEMBERS;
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
      : NO_MEMBERS;
  }

  private ofType(
    name: string,
    first?: LibraryManifest,
  ): MemberNames | undefined {
    const key = `${first?.name ?? ""}:${name.toUpperCase()}`;
    if (this.found.has(key)) return this.found.get(key);
    // A type that contains itself has no members to find
    this.found.set(key, undefined);
    const upper = (
      (first === undefined ? this.sourceName(name) : undefined) ??
      lastPart(name)
    ).toUpperCase();
    const members = isElementaryType(upper)
      ? NO_MEMBERS
      : first === undefined
        ? (this.inSources(upper) ?? this.inLibraries(upper))
        : (this.inLibraries(upper, first) ?? this.inSources(upper));
    this.found.set(key, members);
    return members;
  }

  /** `own` with the members of `bases`; undefined where those are not known. */
  private with(
    own: Iterable<[string, boolean]>,
    bases: readonly string[],
    first?: LibraryManifest,
  ): MemberNames | undefined {
    const members = new Map<string, boolean>();
    for (const base of bases) {
      const inherited = this.ofType(base, first);
      if (inherited === undefined) return undefined;
      for (const [n, call] of inherited) members.set(n, call);
    }
    for (const [n, call] of own) members.set(n.toUpperCase(), call);
    return members;
  }

  private inSources(upper: string): MemberNames | undefined {
    const type = this.ast?.types.find((t) => t.name.toUpperCase() === upper);
    if (type?.definition.kind === "TypeReference") {
      return this.ofReference(type.definition);
    }
    if (type?.definition.kind === "StructDefinition") {
      return this.with(
        type.definition.fields.flatMap((f) =>
          f.names.map((n): [string, boolean] => [n, callable(f.type.name)]),
        ),
        type.extends === undefined ? [] : [type.extends.name],
      );
    }
    if (type !== undefined) return NO_MEMBERS;
    const itf = this.ast?.interfaces.find(
      (i) => i.name.toUpperCase() === upper,
    );
    if (itf !== undefined) {
      return this.with(
        [...itf.methods, ...itf.properties].map((m) => [m.name, true]),
        itf.extends ?? [],
      );
    }
    const fb = this.ast?.functionBlocks.find(
      (b) => b.name.toUpperCase() === upper,
    );
    if (fb === undefined) return undefined;
    return this.with(
      [
        ...fb.varBlocks
          .filter(
            (b) =>
              OUTSIDE_BLOCKS.has(b.blockType) ||
              b.access?.includes("PUBLIC") === true,
          )
          .flatMap((b) =>
            b.declarations.flatMap((d) =>
              d.names.map((n): [string, boolean] => [n, callable(d.type.name)]),
            ),
          ),
        ...[
          ...fb.methods.filter((m) => reachable(m.visibility)),
          ...fb.properties.filter((p) =>
            propertyReachable(p.visibility, [
              p.getterAccess?.specifier,
              p.setterAccess?.specifier,
            ]),
          ),
          ...fb.actions,
        ].map((m): [string, boolean] => [m.name, true]),
      ],
      fb.extends === undefined ? [] : [fb.extends],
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
        if (type.arrayDimensions !== undefined) return NO_MEMBERS;
        const target = type.baseType ?? type.referenceTarget;
        return target === undefined ? undefined : this.ofType(target, m);
      }
      if (type?.kind === "enum") return NO_MEMBERS;
      if (type !== undefined) {
        return type.fields === undefined
          ? undefined
          : this.with(
              type.fields.map((f) => [f.name, callable(f.type)]),
              type.extends === undefined ? [] : [type.extends],
              m,
            );
      }
      const itf = m.interfaces?.find(named);
      if (itf !== undefined) {
        return this.with(
          [...itf.methods, ...(itf.properties ?? [])].map((d) => [
            d.name,
            true,
          ]),
          itf.extends ?? [],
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
            ...(fb.locals ?? []).filter((v) => v.access === "PUBLIC"),
          ].map((v): [string, boolean] => [v.name, callable(v.type)]),
          ...[
            ...(fb.methods ?? []).filter(
              (d) => d.internal === true || reachable(d.visibility),
            ),
            ...(fb.properties ?? []).filter(
              (p) =>
                p.internal === true ||
                p.getInternal === true ||
                p.setInternal === true ||
                propertyReachable(p.visibility, [
                  p.getVisibility,
                  p.setVisibility,
                ]),
            ),
          ].map((d): [string, boolean] => [d.name, true]),
        ],
        fb.extends === undefined ? [] : [fb.extends],
        m,
      );
    }
    return undefined;
  }
}
