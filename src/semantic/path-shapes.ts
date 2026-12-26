// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What the path of a variable (`st.ar[1].n`, `ton1.Q`) reaches, by the
 * declarations of the sources and the loaded libraries, before any symbol table
 * exists. A step that is not certain (a PROPERTY, a pointer, an unknown type)
 * gives undefined.
 */

import type {
  CompilationUnit,
  FunctionBlockDeclaration,
  ReferenceKind,
  TypeDeclaration,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import { platformTypeTarget } from "./platform-types.js";
import type {
  LibraryFBEntry,
  LibraryManifest,
  LibraryTypeEntry,
} from "../library/library-manifest.js";
import { isElementaryType } from "./type-registry.js";

/** What stands at a place of a path: `value` has no members, `reference` is another variable. */
export type Shape =
  | { kind: "value" | "pointer" | "reference" }
  | { kind: "array"; element: () => Shape | undefined }
  | { kind: "members"; member: (upper: string) => Shape | undefined };

/** A type as the AST or a library's archive writes it. */
interface WrittenType {
  name: string;
  isReference?: boolean | undefined;
  referenceKind?: ReferenceKind | undefined;
  referenceChain?: readonly ReferenceKind[] | undefined;
  arrayDimensions?: unknown;
  unresolvedArray?: unknown;
  elementArray?: unknown;
  elementTypeName?: string | undefined;
  elementReferenceChain?: readonly ReferenceKind[] | undefined;
}

const VALUE: Shape = { kind: "value" };

export class PathShapes {
  private readonly types = new Map<string, TypeDeclaration>();
  private readonly blocks = new Map<string, FunctionBlockDeclaration>();
  private readonly libraryTypes = new Map<string, LibraryTypeEntry>();
  private readonly libraryBlocks = new Map<string, LibraryFBEntry>();

  constructor(unit: CompilationUnit, libraries: readonly LibraryManifest[]) {
    for (const t of unit.types) this.types.set(t.name.toUpperCase(), t);
    for (const b of unit.functionBlocks) {
      this.blocks.set(b.name.toUpperCase(), b);
    }
    // The first library that declares a name gives it, as for the bare name
    for (const { types, functionBlocks } of libraries) {
      for (const t of types) {
        const upper = t.name.toUpperCase();
        if (!this.libraryTypes.has(upper)) this.libraryTypes.set(upper, t);
      }
      for (const b of functionBlocks) {
        const upper = b.name.toUpperCase();
        if (!this.libraryBlocks.has(upper)) this.libraryBlocks.set(upper, b);
      }
    }
  }

  /** The shape a variable declared with `type` has. */
  of(type: WrittenType, depth = 0): Shape | undefined {
    const outer = type.referenceChain?.[0] ?? type.referenceKind ?? "none";
    if (outer === "reference_to") return { kind: "reference" };
    if (outer !== "none" || type.isReference === true) {
      return { kind: "pointer" };
    }
    if (
      type.arrayDimensions !== undefined ||
      type.unresolvedArray !== undefined
    ) {
      const { elementTypeName, elementReferenceChain } = type;
      return {
        kind: "array",
        element: () =>
          elementTypeName === undefined || type.elementArray !== undefined
            ? undefined
            : this.of(
                {
                  name: elementTypeName,
                  referenceChain: elementReferenceChain,
                },
                depth + 1,
              ),
      };
    }
    return this.named(type.name.toUpperCase(), depth + 1);
  }

  private named(upper: string, depth: number): Shape | undefined {
    // An alias of itself, reported elsewhere
    if (depth > 50) return undefined;
    const declared = this.types.get(upper);
    if (declared !== undefined) return this.declaredType(declared, depth);
    if (this.blocks.has(upper)) {
      return { kind: "members", member: (m) => this.blockMember(upper, m) };
    }
    if (isElementaryType(upper) || platformTypeTarget(upper) !== undefined) {
      return VALUE;
    }
    const type = this.libraryTypes.get(upper);
    if (type !== undefined) return this.libraryType(type, depth);
    if (this.libraryBlocks.has(upper)) {
      return { kind: "members", member: (m) => this.blockMember(upper, m) };
    }
    return undefined;
  }

  private declaredType(
    { definition, extends: base }: TypeDeclaration,
    depth: number,
  ): Shape | undefined {
    switch (definition.kind) {
      case "EnumDefinition":
      case "SubrangeDefinition":
        return VALUE;
      case "TypeReference":
        return this.of(definition, depth);
      case "ArrayDefinition":
        return {
          kind: "array",
          element: () =>
            definition.elementArray !== undefined
              ? undefined
              : this.of(definition.elementType, depth),
        };
      case "StructDefinition":
        return {
          kind: "members",
          member: (upper) => {
            const field = definition.fields.find((d) =>
              d.names.some((n) => n.toUpperCase() === upper),
            );
            if (field !== undefined) return this.of(field.type);
            const inherited = base && this.of(base, depth);
            return inherited?.kind === "members"
              ? inherited.member(upper)
              : undefined;
          },
        };
    }
  }

  private libraryType(
    type: LibraryTypeEntry,
    depth: number,
  ): Shape | undefined {
    if (type.kind === "enum") return VALUE;
    if (type.kind === "alias") {
      if (type.referenceTarget !== undefined) return { kind: "reference" };
      if (type.referenceArray !== undefined) return { kind: "reference" };
      if (type.pointerTarget !== undefined || type.refTarget !== undefined) {
        return { kind: "pointer" };
      }
      if (type.referenceShape !== undefined) {
        const { referenceKind, referenceChain } = type.referenceShape;
        return this.of({ name: "", referenceKind, referenceChain }, depth);
      }
      if (type.arrayDimensions !== undefined) {
        return this.of({ ...type, name: "" }, depth);
      }
      return type.baseType === undefined || type.referenceKind !== undefined
        ? undefined
        : this.named(type.baseType.toUpperCase(), depth + 1);
    }
    return {
      kind: "members",
      member: (upper) => {
        const field = type.fields?.find((f) => f.name.toUpperCase() === upper);
        if (field !== undefined) return this.of({ ...field, name: field.type });
        const inherited =
          type.extends === undefined
            ? undefined
            : this.named(type.extends.toUpperCase(), depth + 1);
        return inherited?.kind === "members"
          ? inherited.member(upper)
          : undefined;
      },
    };
  }

  /** A variable of a block or its bases, that is no PROPERTY and no in-out. */
  private blockMember(block: string, upper: string): Shape | undefined {
    const seen = new Set<string>();
    let next: string | undefined = block;
    while (next !== undefined && !seen.has(next)) {
      seen.add(next);
      const own = this.blocks.get(next);
      if (own === undefined) {
        const entry = this.libraryBlocks.get(next);
        const variable = [
          ...(entry?.inputs ?? []),
          ...(entry?.outputs ?? []),
        ].find((v) => v.name.toUpperCase() === upper);
        return variable && this.of({ ...variable, name: variable.type });
      }
      if (own.properties.some((p) => p.name.toUpperCase() === upper)) {
        return undefined;
      }
      const found = this.variable(own.varBlocks, upper);
      if (found !== undefined) return found.own ? found.shape : undefined;
      next = own.extends?.toUpperCase();
    }
    return undefined;
  }

  /** The variable `upper` of `blocks`; `own`: its storage is there, not another variable's. */
  variable(
    blocks: readonly VarBlock[],
    upper: string,
  ): { shape: Shape | undefined; own: boolean } | undefined {
    for (const block of blocks) {
      for (const decl of block.declarations) {
        if (!decl.names.some((n) => n.toUpperCase() === upper)) continue;
        return {
          shape: this.of(decl.type),
          own:
            decl.address === undefined &&
            block.blockType !== "VAR_IN_OUT" &&
            block.blockType !== "VAR_EXTERNAL",
        };
      }
    }
    return undefined;
  }

  /** Whether `block` or a base may have a PROPERTY `upper`; true where a base is not known. */
  mayHaveProperty(block: FunctionBlockDeclaration, upper: string): boolean {
    const seen = new Set<string>();
    let current: FunctionBlockDeclaration | undefined = block;
    while (current !== undefined) {
      if (current.properties.some((p) => p.name.toUpperCase() === upper)) {
        return true;
      }
      const base = current.extends?.toUpperCase();
      if (base === undefined || seen.has(base)) return false;
      seen.add(base);
      current = this.blocks.get(base);
      if (current === undefined) {
        // A variable of a library's base hides nothing
        return this.blockMember(base, upper) === undefined;
      }
    }
    return false;
  }

  /** Whether `upper` names an enumeration, so that `upper.x` is a constant. */
  isEnumeration(upper: string): boolean {
    return (
      this.types.get(upper)?.definition.kind === "EnumDefinition" ||
      (!this.types.has(upper) && this.libraryTypes.get(upper)?.kind === "enum")
    );
  }

  /** What the steps of `e` reach from `root`; a bit of a value is a value. */
  along(root: Shape | undefined, e: VariableExpression): Shape | undefined {
    let shape = root;
    if (e.isDereference) return undefined;
    for (const step of e.accessChain ?? []) {
      if (shape === undefined || step.kind === "dereference") return undefined;
      if (step.kind === "subscript") {
        if (shape.kind === "array") shape = shape.element();
        // A character of a STRING
        else if (shape.kind !== "value") return undefined;
      } else if (step.kind === "field") {
        if (shape.kind === "members") {
          shape = shape.member(step.name.toUpperCase());
        } else if (shape.kind !== "value") return undefined;
      } else {
        return undefined;
      }
    }
    return shape;
  }
}
