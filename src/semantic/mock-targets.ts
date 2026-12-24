// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a MOCK, MOCK_VERIFY_CALLED or MOCK_VERIFY_CALL_COUNT names: a variable
 * or a path of members that ends at an instance of a FUNCTION_BLOCK.
 */

import type {
  AccessStep,
  CompilationUnit,
  ReferenceKind,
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
  /** `rank` subscripts lead to an element; undefined where its type is not recorded. */
  | { kind: "array"; rank: number; element: TypeReference | undefined }
  | { kind: "pointer"; text: string; target: TypeReference }
  /** No members to go on with; `text` says what it is. */
  | { kind: "other"; text: string }
  /** Declared where its type is not recorded. */
  | { kind: "unknown" };

/** The kinds of a type's references, outermost first. */
function referencesOf(type: TypeReference): readonly ReferenceKind[] {
  return (type.referenceChain ?? [type.referenceKind ?? "none"]).filter(
    (kind) => kind !== "none",
  );
}

/** `type` without its outermost reference. */
function dereferenced(type: TypeReference): TypeReference {
  const chain = referencesOf(type).slice(1);
  const plain = { ...type };
  delete plain.referenceChain;
  return { ...plain, ...referenceFields(chain) };
}

/** The reference fields of a type with the levels `chain`, outermost first. */
function referenceFields(
  chain: readonly ReferenceKind[],
): Pick<TypeReference, "isReference" | "referenceKind" | "referenceChain"> {
  return {
    isReference: chain[0] === "ref_to",
    referenceKind: chain[0] ?? "none",
    ...(chain.length > 1 ? { referenceChain: [...chain] } : {}),
  };
}

/** The element of an ARRAY written where a variable is declared. */
function inlineElement(type: TypeReference): TypeReference | undefined {
  if (type.elementTypeName === undefined) return undefined;
  return {
    kind: "TypeReference",
    sourceSpan: type.sourceSpan,
    name: type.elementTypeName,
    ...referenceFields(type.elementReferenceChain ?? []),
  };
}

/** What a variable of `type` is, through aliases and one REFERENCE TO. */
function placeOf(type: TypeReference, ctx: MockTargetContext): Place {
  let at = type;
  let referenced = false;
  for (let depth = 0; depth < MAX_ALIASES; depth++) {
    const [reference] = referencesOf(at);
    if (reference === "reference_to") {
      if (referenced)
        return { kind: "other", text: "a reference to a reference" };
      referenced = true;
      at = dereferenced(at);
      continue;
    }
    if (reference !== undefined) {
      return {
        kind: "pointer",
        text: reference === "ref_to" ? "a REF_TO" : "a POINTER TO",
        target: dereferenced(at),
      };
    }
    if (at.arrayDimensions !== undefined) {
      return {
        kind: "array",
        rank: at.arrayDimensions.length,
        element: inlineElement(at),
      };
    }
    if (/^__VLA_/.test(at.name)) {
      return { kind: "array", rank: 1, element: undefined };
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
        return {
          kind: "array",
          rank: definition.dimensions.length,
          element: definition.elementType,
        };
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

/** The steps of the access `text`, each as written: `a`, `.b`, `[1]`, `^`. */
export function writtenSteps(text: string): string[] {
  const steps: string[] = [];
  let at = 0;
  while (at < text.length) {
    let end = at + 1;
    if (text[at] === "[") {
      for (let depth = 1; depth > 0 && end < text.length; end++) {
        if (text[end] === "[") depth++;
        else if (text[end] === "]") depth--;
      }
    } else if (text[at] !== "^") {
      while (end < text.length && !/[.[^]/.test(text[end]!)) end++;
    }
    steps.push(text.slice(at, end).replace(/\s+/g, ""));
    at = end;
  }
  return steps.filter((step) => step !== "");
}

/** What a step on `place`, which has none such, is told. */
function stepProblem(
  step: AccessStep,
  shown: string,
  text: string,
  wants: string,
): string {
  const lacks = {
    field: "has no member to mock",
    subscript: "has no element to mock",
    dereference: "cannot be dereferenced",
  }[step.kind];
  return `${wants}; ${shown} is ${text}, which ${lacks}`;
}

/** What a place without the asked step is. */
function placeText(place: Exclude<Place, { kind: "unknown" }>): string {
  switch (place.kind) {
    case "block":
      return "an instance of a FUNCTION_BLOCK";
    case "program":
      return "a PROGRAM";
    case "struct":
      return "a STRUCT";
    case "array":
      return "an ARRAY";
    default:
      return place.text;
  }
}

/**
 * Why `instance` is no instance of a FUNCTION_BLOCK that can be mocked, or
 * undefined when it is one or its type is not known here. `source` is the
 * access as the test file spells it.
 */
export function mockTargetProblem(
  statement: string,
  instance: VariableExpression,
  source: string | undefined,
  ctx: MockTargetContext,
): string | undefined {
  const wants = `${statement} takes an instance of a FUNCTION_BLOCK`;
  const chain: readonly AccessStep[] =
    instance.accessChain ??
    instance.fieldAccess.map((name) => ({ kind: "field", name }));
  const spelled = source === undefined ? [] : writtenSteps(source);
  const written =
    spelled.length > chain.length
      ? spelled
      : [
          instance.name,
          ...chain.map((step) =>
            step.kind === "field"
              ? `.${step.name}`
              : step.kind === "subscript"
                ? "[...]"
                : "^",
          ),
        ];
  // The written path has the prefix of a global variable list, dropped from `instance`
  const lead = written.length - chain.length;
  const shown = (steps: number): string =>
    `'${written.slice(0, lead + steps).join("")}'`;
  let place = rootPlace(instance, ctx);
  for (const [i, step] of chain.entries()) {
    if (place.kind === "unknown") return undefined;
    if (step.kind === "subscript") {
      if (place.kind === "array") {
        const rank: number = place.rank - step.indices.length;
        if (rank > 0) place = { ...place, rank };
        else if (place.element === undefined) return undefined;
        else place = placeOf(place.element, ctx);
        continue;
      }
      if (place.kind === "pointer") {
        place = placeOf(place.target, ctx);
        continue;
      }
      return stepProblem(step, shown(i), placeText(place), wants);
    }
    if (step.kind === "dereference") {
      if (place.kind !== "pointer") {
        return stepProblem(step, shown(i), placeText(place), wants);
      }
      place = placeOf(place.target, ctx);
      continue;
    }
    if (
      place.kind === "other" ||
      place.kind === "array" ||
      place.kind === "pointer"
    ) {
      return stepProblem(step, shown(i), placeText(place), wants);
    }
    const field = step.name;
    const name = written[lead + i]?.replace(/^\./, "") ?? field;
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
  const whole = shown(chain.length);
  return place.kind === "block" || place.kind === "unknown"
    ? undefined
    : `${wants}; ${whole} is ${placeText(place)}`;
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
