// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a MOCK, MOCK_VERIFY_CALLED or MOCK_VERIFY_CALL_COUNT names: a variable
 * or a path of members that ends at an instance of a FUNCTION_BLOCK.
 */

import type {
  CompilationUnit,
  TypeReference,
  VariableExpression,
} from "../frontend/ast.js";
import type { Scope, SymbolTables } from "./symbol-table.js";
import { resolveFieldDeclaration } from "./type-utils.js";

/** Longest chain of aliases followed. */
const MAX_ALIASES = 32;

/** Where the names on a path are looked up. */
export interface MockTargetContext {
  scope: Scope;
  tables: SymbolTables;
  ast: CompilationUnit;
  /** The declared type of member `name` of FUNCTION_BLOCK `block`, inherited and library members included. */
  blockMember: (
    block: string,
    name: string,
  ) => { type: TypeReference; external: boolean } | undefined;
}

/** The type at one place of the path. */
type Place =
  | { kind: "block" | "program" | "struct"; name: string }
  /** No members to go on with; `text` says what it is. */
  | { kind: "other"; text: string }
  /** Declared where its type is not recorded. */
  | { kind: "unknown" };

/** The kinds of a type's references, outermost first. */
function referencesOf(type: TypeReference): readonly string[] {
  return (type.referenceChain ?? [type.referenceKind ?? "none"]).filter(
    (kind) => kind !== "none",
  );
}

/** What a variable of `type` is, through aliases and one REFERENCE TO. */
function placeOf(type: TypeReference, ctx: MockTargetContext): Place {
  let at = type;
  let referenced = false;
  for (let depth = 0; depth < MAX_ALIASES; depth++) {
    if (at.arrayDimensions !== undefined || /^__VLA_/.test(at.name)) {
      return { kind: "other", text: "an ARRAY" };
    }
    const references = referencesOf(at);
    if (references.length > 0) {
      if (references.length > 1 || referenced) {
        return { kind: "other", text: "a reference to a reference" };
      }
      if (references[0] !== "reference_to") {
        return {
          kind: "other",
          text: references[0] === "ref_to" ? "a REF_TO" : "a POINTER TO",
        };
      }
      referenced = true;
    }
    const upper = at.name.toUpperCase();
    const program = ctx.tables.lookupProgram(upper);
    if (program !== undefined) {
      return { kind: "program", name: program.declaration.name };
    }
    const block = ctx.tables.lookupFunctionBlock(upper);
    if (block !== undefined) return { kind: "block", name: block.name };
    if (ctx.ast.interfaces.some((i) => i.name.toUpperCase() === upper)) {
      return { kind: "other", text: "an INTERFACE variable" };
    }
    const definition =
      ctx.ast.types.find((t) => t.name.toUpperCase() === upper)?.definition ??
      ctx.tables.lookupType(upper)?.declaration?.definition;
    switch (definition?.kind) {
      case "TypeReference":
        if (definition.name.toUpperCase() === upper) {
          return { kind: "other", text: `of type ${at.name}` };
        }
        at = definition;
        continue;
      case "StructDefinition":
        return { kind: "struct", name: at.name };
      case "ArrayDefinition":
        return { kind: "other", text: "an ARRAY" };
      case undefined:
        return ctx.tables.lookupType(upper) !== undefined
          ? { kind: "other", text: `of type ${at.name}` }
          : { kind: "unknown" };
      default:
        return { kind: "other", text: `of type ${at.name}` };
    }
  }
  return { kind: "unknown" };
}

/** What `instance`'s first name is. */
function rootPlace(
  instance: VariableExpression,
  ctx: MockTargetContext,
): Place {
  const symbol = ctx.scope.lookup(instance.name);
  switch (symbol?.kind) {
    case "variable":
    case "constant":
      return placeOf(symbol.declaration.type, ctx);
    case "program":
      return { kind: "program", name: symbol.declaration.name };
    case "functionBlock":
      return {
        kind: "other",
        text: "the FUNCTION_BLOCK itself, not an instance of it",
      };
    case "function":
      return { kind: "other", text: "a FUNCTION" };
    case "type":
      return { kind: "other", text: "a TYPE" };
    case "enumValue":
      return { kind: "other", text: "an enumeration value" };
    case undefined:
      return { kind: "unknown" };
  }
}

/**
 * Why `instance` is no instance of a FUNCTION_BLOCK that can be mocked, or
 * undefined when it is one or its type is not known here. `written` is the
 * path as the test file spells it.
 */
export function mockTargetProblem(
  statement: string,
  instance: VariableExpression,
  written: readonly string[],
  ctx: MockTargetContext,
): string | undefined {
  const wants = `${statement} takes an instance of a FUNCTION_BLOCK`;
  // The written path has the prefix of a global variable list, dropped from `instance`
  const lead = written.length - instance.fieldAccess.length;
  const shown = (fields: number): string =>
    `'${written.slice(0, lead + fields).join(".")}'`;
  let place = rootPlace(instance, ctx);
  for (const [i, field] of instance.fieldAccess.entries()) {
    if (place.kind === "unknown") return undefined;
    if (place.kind === "other") {
      return `${wants}; ${shown(i)} is ${place.text}, which has no member to mock`;
    }
    const name = written[lead + i] ?? field;
    if (place.kind === "struct") {
      const declared =
        resolveFieldDeclaration(place.name, field, ctx.ast)?.type ??
        libraryField(place.name, field, ctx);
      if (declared === undefined) {
        return `${wants}; STRUCT '${place.name}' has no member '${name}'`;
      }
      place = placeOf(declared, ctx);
      continue;
    }
    if (place.kind === "program") {
      const upper = field.toUpperCase();
      const program = ctx.tables.lookupProgram(place.name);
      const block = program?.declaration.varBlocks.find((b) =>
        b.declarations.some((d) =>
          d.names.some((n) => n.toUpperCase() === upper),
        ),
      );
      const member = block?.declarations.find((d) =>
        d.names.some((n) => n.toUpperCase() === upper),
      );
      if (block === undefined || member === undefined) {
        return `PROGRAM ${place.name} has no variable '${name}'`;
      }
      if (block.blockType === "VAR_EXTERNAL") {
        return `'${name}' is a VAR_EXTERNAL of PROGRAM ${place.name}; a test names the global itself`;
      }
      place = placeOf(member.type, ctx);
      continue;
    }
    const member = ctx.blockMember(place.name, field);
    if (member === undefined) {
      return `${wants}; FUNCTION_BLOCK '${place.name}' has no variable '${name}'`;
    }
    if (member.external) {
      return `'${name}' is a VAR_EXTERNAL of FUNCTION_BLOCK '${place.name}'; a test names the global itself`;
    }
    place = placeOf(member.type, ctx);
  }
  const whole = shown(instance.fieldAccess.length);
  switch (place.kind) {
    case "block":
    case "unknown":
      return undefined;
    case "program":
      return `${wants}; ${whole} is a PROGRAM`;
    case "struct":
      return `${wants}; ${whole} is a STRUCT`;
    case "other":
      return `${wants}; ${whole} is ${place.text}`;
  }
}

/** The type of a library STRUCT's field. */
function libraryField(
  struct: string,
  field: string,
  ctx: MockTargetContext,
): TypeReference | undefined {
  const definition = ctx.tables.lookupType(struct)?.declaration?.definition;
  if (definition?.kind !== "StructDefinition") return undefined;
  const upper = field.toUpperCase();
  return definition.fields.find((d) =>
    d.names.some((n) => n.toUpperCase() === upper),
  )?.type;
}
