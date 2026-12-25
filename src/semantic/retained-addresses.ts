// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** RETAIN variables that hold an address, which no restart keeps. */
import type {
  CompilationUnit,
  TypeReference,
  VarBlock,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import type { SymbolTables } from "./symbol-table.js";
import { MAX_TYPE_ALIAS_DEPTH } from "./type-utils.js";

const HOLDS: Readonly<Record<string, string>> = {
  pointer_to: "a POINTER TO",
  ref_to: "a REF_TO",
  reference_to: "a REFERENCE TO",
};

/** The keyword a RETAIN section is written with, for a message. */
export function retainKeyword(block: VarBlock): "RETAIN" | "PERSISTENT" {
  return block.persistentSpan === undefined ? "RETAIN" : "PERSISTENT";
}

/** One warning per declaration of a RETAIN section whose type is, or is an ARRAY of, an address. */
export function retainedAddresses(
  ast: CompilationUnit,
  symbolTables: SymbolTables,
): Array<{ message: string; span: SourceSpan }> {
  const interfaces = new Set(
    ast.interfaces.flatMap((i) =>
      [i.name, ...(i.aliases ?? [])].map((n) => n.toUpperCase()),
    ),
  );
  const held = (type: TypeReference, depth = 0): string | undefined => {
    const own = HOLDS[type.referenceKind ?? "none"];
    if (own !== undefined) return own;
    if (depth > MAX_TYPE_ALIAS_DEPTH) return undefined;
    const element = HOLDS[type.elementReferenceChain?.[0] ?? "none"];
    if (element !== undefined) return element;
    const name = (type.elementTypeName ?? type.name).toUpperCase();
    if (interfaces.has(name)) return "an interface reference";
    const def = symbolTables.lookupType(name)?.declaration?.definition;
    if (def?.kind === "TypeReference") {
      return def.name.toUpperCase() === name ? undefined : held(def, depth + 1);
    }
    return def?.kind === "ArrayDefinition"
      ? held(def.elementType, depth + 1)
      : undefined;
  };
  const blocks = [
    ...ast.programs.flatMap((p) => p.varBlocks),
    ...ast.functionBlocks.flatMap((fb) => fb.varBlocks),
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ];
  return blocks
    .filter((b) => b.isRetain)
    .flatMap((block) =>
      block.declarations.flatMap((decl) => {
        const what = held(decl.type);
        if (what === undefined) return [];
        return [
          {
            message:
              `${retainKeyword(block)} has no effect on '${decl.names.join(", ")}': ` +
              `${what} holds an address, which is not kept over a restart`,
            span: decl.sourceSpan,
          },
        ];
      }),
    );
}
