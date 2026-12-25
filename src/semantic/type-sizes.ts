// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The size of a type at compile time, for `SIZEOF(T)` in a constant
 * expression (feature sizeof_bounds). It is the size the generated C++ has:
 * natural alignment, runs of BIT members as bytes, a STRUCT's own fields
 * after its base's. It is asked before the passes that lower BIT, the plain
 * STRING and the platform types, so it reads those as written.
 */

import type {
  CompilationUnit,
  Expression,
  StructDefinition,
  TypeDeclaration,
  TypeReference,
} from "../frontend/ast.js";
import type {
  LibraryTypeEntry,
  StlibArchive,
} from "../library/library-manifest.js";
import { hasFeature } from "../dialect/gates.js";
import { FEATURES } from "../dialect/features.js";
import { IEC_BASE_TYPES } from "./iec-types-data.js";
import { platformTypeTarget } from "./platform-types.js";

interface Layout {
  size: number;
  align: number;
}

/** The parts of a declared type the layout reads, from a source or an archive. */
type Shape = Pick<
  TypeReference,
  | "arrayDimensions"
  | "unresolvedArray"
  | "elementTypeName"
  | "elementReferenceChain"
  | "elementMaxLength"
  | "elementLengthExpression"
  | "maxLength"
  | "lengthExpression"
> & {
  name: string;
  pointer: boolean;
  bit: boolean;
  /** The library that names the types here. */
  owner?: StlibArchive;
};

const POINTER: Layout = { size: 8, align: 8 };

export interface TypeSizeOptions {
  /** A bare name is the first library's; a library's own type names its types. */
  libraries: readonly StlibArchive[];
  /** What a plain STRING holds in the dialect. */
  stringLength: number;
  /** Features platform_types and bit_type. */
  platformTypes: boolean;
  bitType: boolean;
  /** Feature vendor_operators: `XSIZEOF(T)` is the operator. */
  vendorOperators: boolean;
}

/** How types are laid out in a compile under `features`. */
export function typeLayoutOptions(
  features: ReadonlySet<string>,
  libraries: readonly StlibArchive[],
  stringLength: number,
): TypeSizeOptions {
  return {
    libraries,
    stringLength,
    platformTypes: hasFeature(features, FEATURES.platform_types),
    bitType: hasFeature(features, FEATURES.bit_type),
    vendorOperators: hasFeature(features, FEATURES.vendor_operators),
  };
}

/** The options for `SIZEOF(T)` in a constant expression; undefined without sizeof_bounds. */
export function typeSizeOptions(
  features: ReadonlySet<string>,
  libraries: readonly StlibArchive[],
  stringLength: number,
): TypeSizeOptions | undefined {
  return hasFeature(features, FEATURES.sizeof_bounds)
    ? typeLayoutOptions(features, libraries, stringLength)
    : undefined;
}

const ELEMENTARY: ReadonlyMap<string, Layout> = new Map(
  IEC_BASE_TYPES.filter((t) => t.byteSize > 0).flatMap((t) =>
    [t.name, ...t.aliases].map(
      (n) =>
        [n.toUpperCase(), { size: t.byteSize, align: t.byteSize }] as const,
    ),
  ),
);

/** Measures types of the unit and the libraries. */
export class TypeSizes {
  private readonly types: ReadonlyMap<string, TypeDeclaration>;
  /** The types being measured: one that holds itself has no size. */
  private readonly open = new Set<object>();
  private readonly known = new Map<object, Layout>();
  private readonly byLibrary = new Map<
    StlibArchive,
    ReadonlyMap<string, LibraryTypeEntry>
  >();

  constructor(
    private readonly ast: CompilationUnit,
    private readonly options: TypeSizeOptions,
    /** The value of a constant expression of a TYPE. */
    private readonly value: (expr: Expression) => number | undefined,
    /** The value of the constant a STRING length names. */
    private readonly constant: (name: string) => number | undefined,
  ) {
    this.types = new Map(ast.types.map((t) => [t.name.toUpperCase(), t]));
    for (const library of options.libraries) {
      this.byLibrary.set(
        library,
        new Map(
          [
            ...library.manifest.types.map(
              (t) => [t.cppName ?? t.name, t] as const,
            ),
            ...library.manifest.types.map((t) => [t.name, t] as const),
          ].map(([name, t]) => [name.toUpperCase(), t]),
        ),
      );
    }
  }

  private isInterface(upper: string): boolean {
    const named = (i: { name: string }): boolean =>
      i.name.toUpperCase() === upper;
    return (
      this.ast.interfaces.some(named) ||
      this.options.libraries.some((l) => l.manifest.interfaces?.some(named))
    );
  }

  /** The library type `upper`, as library `owner` names it or, without one, the program. */
  private libraryType(
    upper: string,
    owner: StlibArchive | undefined,
  ): { type: LibraryTypeEntry; owner: StlibArchive } | undefined {
    const needed = owner?.dependencies.map((d) => d.name) ?? [];
    const { libraries } = this.options;
    for (const library of [
      ...(owner === undefined ? [] : [owner]),
      ...libraries.filter((l) => needed.includes(l.manifest.name)),
      ...libraries,
    ]) {
      const type = this.byLibrary.get(library)?.get(upper);
      if (type !== undefined) return { type, owner: library };
    }
    return undefined;
  }

  /** The size of type `name` in bytes, or undefined where it is not known here. */
  sizeOf(name: string): number | undefined {
    return this.named(name)?.size;
  }

  /** The size in bytes of a variable declared as `type`; a REFERENCE TO has that of its target. */
  sizeOfVariable(type: TypeReference): number | undefined {
    let current = type;
    for (let depth = 0; depth < 32; depth++) {
      if (current.referenceKind === "reference_to") {
        const { referenceChain, ...target } = current;
        const [, ...inner] = referenceChain ?? ["reference_to"];
        const next = inner[0];
        current = {
          ...target,
          referenceKind: next ?? "none",
          ...(inner.length > 0 ? { referenceChain: inner } : {}),
        };
        continue;
      }
      // An alias of a REFERENCE TO is one
      const alias =
        current.referenceKind === "none" &&
        current.elementTypeName === undefined &&
        current.inlineDefinition === undefined
          ? this.types.get(current.name.toUpperCase())?.definition
          : undefined;
      if (alias?.kind !== "TypeReference") break;
      current = alias;
    }
    return this.reference(current)?.size;
  }

  private named(
    name: string,
    maxLength?: number | string,
    owner?: StlibArchive,
  ): Layout | undefined {
    const upper = name.toUpperCase();
    if (upper === "STRING" || upper === "WSTRING") {
      const length =
        typeof maxLength === "string"
          ? this.constant(maxLength)
          : (maxLength ?? this.options.stringLength);
      const unit = upper === "STRING" ? 1 : 2;
      return length === undefined
        ? undefined
        : { size: unit * (length + 1), align: unit };
    }
    const own = owner === undefined ? this.types.get(upper) : undefined;
    const library =
      own === undefined ? this.libraryType(upper, owner) : undefined;
    if (own === undefined && library === undefined) {
      if (this.isInterface(upper)) return POINTER;
      const platform = this.options.platformTypes
        ? platformTypeTarget(upper)
        : undefined;
      return ELEMENTARY.get(platform ?? upper);
    }
    const key = own ?? library!.type;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    if (this.open.has(key)) return undefined;
    this.open.add(key);
    const layout =
      own !== undefined
        ? this.declared(own)
        : this.fromLibrary(library!.type, library!.owner);
    this.open.delete(key);
    if (layout !== undefined) this.known.set(key, layout);
    return layout;
  }

  private declared(type: TypeDeclaration): Layout | undefined {
    const def = type.definition;
    switch (def.kind) {
      case "TypeReference":
        return this.reference(def);
      case "SubrangeDefinition":
        return this.reference(def.baseType);
      case "EnumDefinition":
        return def.baseType !== undefined
          ? this.reference(def.baseType)
          : ELEMENTARY.get("INT");
      case "ArrayDefinition": {
        const dims: Array<{ start: Expression; end: Expression }> = [];
        for (const { start, end } of def.dimensions) {
          // Bounds written in a POU are not this scope's
          if (
            start === undefined ||
            end === undefined ||
            (type.inlineScope !== undefined &&
              (start.kind !== "LiteralExpression" ||
                end.kind !== "LiteralExpression"))
          ) {
            return undefined;
          }
          dims.push({ start, end });
        }
        return this.array(this.counts(dims), this.reference(def.elementType));
      }
      case "StructDefinition":
        return def.isUnion === true
          ? this.union(this.membersOf(def))
          : this.fields(type, def);
    }
  }

  /** A STRUCT's layout: its bases' fields, the furthest first, then its own. */
  private fields(
    type: TypeDeclaration,
    own: StructDefinition,
  ): Layout | undefined {
    const members = this.membersOf(own);
    const seen = new Set<string>();
    let at: TypeDeclaration = type;
    let def = own;
    // Once the bases' fields are copied in, they are among its own
    while (
      at.extends !== undefined &&
      def.inheritedDeclarations === undefined
    ) {
      const base = at.extends.name.toUpperCase();
      const next = this.types.get(base);
      const library =
        next === undefined ? this.libraryType(base, undefined) : undefined;
      if (
        library?.type.kind === "struct" &&
        library.type.fields !== undefined
      ) {
        // An archive lists the inherited fields with the own ones
        members.unshift(...this.libraryMembers(library.type, library.owner));
        break;
      }
      if (seen.has(base) || next?.definition.kind !== "StructDefinition") {
        return undefined;
      }
      seen.add(base);
      at = next;
      def = next.definition;
      members.unshift(...this.membersOf(def));
    }
    return this.struct(members);
  }

  /** Each member of a STRUCT or UNION, one entry per name. */
  private membersOf(def: StructDefinition): Shape[] {
    return def.fields.flatMap((f) => {
      const inline = f.type.inlineDefinition;
      const type = inline === undefined ? f.type : inline.baseType;
      const shape =
        type !== undefined
          ? this.shapeOf(type)
          : { name: "INT", pointer: false, bit: false };
      return f.names.map(() => shape);
    });
  }

  private shapeOf(type: TypeReference): Shape {
    const pointer = type.referenceKind !== "none";
    return {
      ...type,
      pointer,
      bit:
        type.bit === true ||
        (this.options.bitType &&
          !pointer &&
          type.elementTypeName === undefined &&
          type.name.toUpperCase() === "BIT" &&
          !this.types.has("BIT") &&
          this.libraryType("BIT", undefined) === undefined),
    };
  }

  private libraryMembers(type: LibraryTypeEntry, owner: StlibArchive): Shape[] {
    return (type.fields ?? []).map((f) => ({
      ...f,
      name: f.type,
      pointer: f.referenceKind !== undefined && f.referenceKind !== "none",
      bit: f.bit === true,
      owner,
    }));
  }

  private fromLibrary(
    type: LibraryTypeEntry,
    owner: StlibArchive,
  ): Layout | undefined {
    if (type.kind === "struct" || type.kind === "union") {
      if (type.fields === undefined) return undefined;
      const members = this.libraryMembers(type, owner);
      return type.kind === "union" ? this.union(members) : this.struct(members);
    }
    if (type.kind === "enum") {
      return this.named(type.baseType ?? "INT", undefined, owner);
    }
    if (
      type.pointerTarget !== undefined ||
      type.refTarget !== undefined ||
      type.referenceShape !== undefined
    ) {
      return POINTER;
    }
    if (
      type.referenceTarget !== undefined ||
      type.referenceArray !== undefined
    ) {
      return undefined;
    }
    if (type.referenceKind !== undefined && type.referenceKind !== "none") {
      return POINTER;
    }
    if (type.arrayDimensions !== undefined) {
      return this.shape({
        ...type,
        name: "",
        pointer: false,
        bit: false,
        owner,
      });
    }
    return type.baseType === undefined
      ? undefined
      : this.named(type.baseType, type.maxLength, owner);
  }

  private reference(type: TypeReference): Layout | undefined {
    const inline = type.inlineDefinition;
    if (inline !== undefined) {
      return inline.baseType !== undefined
        ? this.reference(inline.baseType)
        : ELEMENTARY.get("INT");
    }
    return this.shape(this.shapeOf(type));
  }

  private shape(type: Shape): Layout | undefined {
    if (type.pointer) return POINTER;
    if (type.elementTypeName === undefined) {
      return this.named(
        type.name,
        this.length(type.lengthExpression, type.maxLength),
        type.owner,
      );
    }
    const count =
      type.unresolvedArray !== undefined
        ? this.counts(type.unresolvedArray.dimensions)
        : type.arrayDimensions?.reduce((n, d) => n * (d.end - d.start + 1), 1);
    const element =
      type.elementReferenceChain !== undefined
        ? POINTER
        : this.named(
            type.elementTypeName,
            this.length(type.elementLengthExpression, type.elementMaxLength),
            type.owner,
          );
    return this.array(count, element);
  }

  /** The value of a STRING length written as an expression, else the length as it is. */
  private length(
    written: Expression | undefined,
    length: number | string | undefined,
  ): number | string | undefined {
    return written === undefined ? length : (this.value(written) ?? length);
  }

  private counts(
    dims: ReadonlyArray<{ start: Expression; end: Expression }>,
  ): number | undefined {
    let count = 1;
    for (const dim of dims) {
      const start = this.value(dim.start);
      const end = this.value(dim.end);
      if (start === undefined || end === undefined || end < start - 1) {
        return undefined;
      }
      count *= end - start + 1;
    }
    return count;
  }

  private array(
    count: number | undefined,
    element: Layout | undefined,
  ): Layout | undefined {
    return count === undefined || element === undefined
      ? undefined
      : { size: count * element.size, align: element.align };
  }

  private struct(members: readonly Shape[]): Layout | undefined {
    let size = 0;
    let align = 1;
    let bits = 0;
    for (const member of members) {
      if (member.bit) {
        if (bits % 8 === 0) size += 1;
        bits += 1;
        continue;
      }
      bits = 0;
      const layout = this.shape(member);
      if (layout === undefined) return undefined;
      size = roundUp(size, layout.align) + layout.size;
      align = Math.max(align, layout.align);
    }
    return { size: Math.max(roundUp(size, align), 1), align };
  }

  private union(members: Shape[]): Layout | undefined {
    let size = 1;
    let align = 1;
    for (const member of members) {
      const layout = member.bit ? { size: 1, align: 1 } : this.shape(member);
      if (layout === undefined) return undefined;
      size = Math.max(size, layout.size);
      align = Math.max(align, layout.align);
    }
    return { size: roundUp(size, align), align };
  }
}

function roundUp(size: number, align: number): number {
  return Math.ceil(size / align) * align;
}
