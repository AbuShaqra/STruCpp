// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Finds what the constants of a unit declare: their types' members, elements
 * and enumeration values (see withConstantValues).
 */
import type {
  CompilationUnit,
  EnumDefinition,
  Expression,
  FunctionBlockDeclaration,
  TypeDeclaration,
  TypeReference,
  VarDeclaration,
} from "../frontend/ast.js";
import { exactIntegerValue } from "../literal-utils.js";
import type { SourceSpan } from "../types.js";
import { typeNamed, declarationNamed } from "../frontend/declaration-index.js";
import type { ConstantLookup } from "./constant-values.js";
import type {
  LibraryGlobalEntry,
  LibraryTypeEntry,
  StlibArchive,
} from "./library-manifest.js";
import { libraryTypeDefault } from "./library-methods.js";

/** The declaration a name at type level names, here or in a CONFIGURATION. */
export function globalDeclaration(
  name: string,
  ast: CompilationUnit,
): VarDeclaration | undefined {
  const upper = name.toUpperCase();
  return [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ]
    .flatMap((b) => b.declarations)
    .find((d) => d.names.some((n) => n.toUpperCase() === upper));
}

/** Member `field` of a FUNCTION_BLOCK or STRUCT (bases included) or of an alias. */
export function memberDeclaration(
  type: TypeReference,
  field: string,
  ast: CompilationUnit,
  libraries: readonly StlibArchive[] = [],
): VarDeclaration | undefined {
  if (
    (type.referenceKind !== undefined && type.referenceKind !== "none") ||
    type.arrayDimensions !== undefined
  ) {
    return undefined;
  }
  const upper = field.toUpperCase();
  const seen = new Set<string>();
  let name = type.name.toUpperCase();
  while (!seen.has(name)) {
    seen.add(name);
    const fb = declarationNamed(ast.functionBlocks, name);
    if (fb !== undefined) return fbMember(fb, upper, ast, new Set());
    const td = declarationNamed(ast.types, name);
    if (td === undefined) {
      return libraryMember(name, upper, libraries, type.sourceSpan);
    }
    if (td.definition.kind === "TypeReference") {
      if (
        (td.definition.referenceKind !== undefined &&
          td.definition.referenceKind !== "none") ||
        td.definition.arrayDimensions !== undefined
      ) {
        return undefined;
      }
      name = td.definition.name.toUpperCase();
      continue;
    }
    if (td.definition.kind === "StructDefinition") {
      const declared = td.definition.fields.find((f) =>
        f.names.some((n) => n.toUpperCase() === upper),
      );
      if (declared !== undefined) return declared;
      // A STRUCT EXTENDS base: its fields are members too
      return td.extends === undefined
        ? undefined
        : memberDeclaration(td.extends, field, ast, libraries);
    }
    return undefined;
  }
  return undefined;
}

/**
 * The `VAR_GLOBAL CONSTANT` a library declares as `name`, with its recorded
 * value; undefined for any other global and where an archive records none.
 */
function libraryConstant(
  name: string,
  libraries: readonly StlibArchive[],
  at: SourceSpan,
): VarDeclaration | undefined {
  const upper = name.toUpperCase();
  let entry: LibraryGlobalEntry | undefined;
  for (const { manifest } of libraries) {
    entry = manifest.globals?.find((g) =>
      [g.name, g.cppName].some((n) => n?.toUpperCase() === upper),
    );
    if (entry !== undefined) break;
  }
  if (entry?.constant !== true) return undefined;
  const { type: typeName, value, constantValue, initialValue } = entry;
  const type: TypeReference = {
    kind: "TypeReference",
    sourceSpan: at,
    isReference: false,
    name: typeName,
    referenceKind: entry.referenceKind ?? "none",
    ...(entry.referenceChain !== undefined
      ? { referenceChain: entry.referenceChain }
      : {}),
    ...(entry.maxLength !== undefined ? { maxLength: entry.maxLength } : {}),
    ...(entry.arrayDimensions !== undefined
      ? { arrayDimensions: entry.arrayDimensions }
      : {}),
    ...(entry.elementTypeName !== undefined
      ? { elementTypeName: entry.elementTypeName }
      : {}),
    ...(entry.elementReferenceChain !== undefined
      ? { elementReferenceChain: entry.elementReferenceChain }
      : {}),
    ...(entry.elementMaxLength !== undefined
      ? { elementMaxLength: entry.elementMaxLength }
      : {}),
  };
  const text =
    initialValue ??
    (typeof value === "number"
      ? String(value)
      : typeof constantValue === "string"
        ? constantValue
        : undefined);
  const parsed =
    text === undefined
      ? undefined
      : libraryTypeDefault(entry.name, typeText(entry), text);
  if (parsed === undefined) return undefined;
  return {
    kind: "VarDeclaration",
    sourceSpan: at,
    names: [entry.name],
    type,
    initialValue: withRecordedMembers(parsed, entry, libraries, at),
  };
}

/** Whether member `field` of the library type `owner` is an enumeration's, whose recorded value is a bare number. */
function isEnumMember(
  owner: string,
  field: string,
  libraries: readonly StlibArchive[],
): boolean {
  const types = libraries.flatMap((l) => l.manifest.types);
  const named = (name: string | undefined): LibraryTypeEntry | undefined =>
    types.find((t) =>
      [t.name, t.cppName].some((n) => n?.toUpperCase() === name?.toUpperCase()),
    );
  let entry = named(owner);
  let inMember = false;
  for (let depth = 0; depth < 32 && entry !== undefined; depth++) {
    if (entry.kind === "enum") return true;
    const member: { type: string } | undefined = inMember
      ? undefined
      : entry.fields?.find((f) => f.name.toUpperCase() === field.toUpperCase());
    inMember ||= member !== undefined;
    entry = named(
      member?.type ?? entry.baseType ?? (inMember ? undefined : entry.extends),
    );
  }
  return false;
}

/** The type of a library's global as ST text, for the parser. */
function typeText(entry: LibraryGlobalEntry): string {
  return entry.arrayDimensions === undefined
    ? entry.type
    : `ARRAY[${entry.arrayDimensions.map((d) => `${d.start}..${d.end}`).join(", ")}] OF ${entry.elementTypeName ?? entry.type}`;
}

/** Structure initializer `value` with the recorded value of each member it leaves out. */
function withRecordedMembers(
  value: Expression,
  { type: owner, constantValue: recorded }: LibraryGlobalEntry,
  libraries: readonly StlibArchive[],
  at: SourceSpan,
): Expression {
  if (
    value.kind !== "StructInitializerExpression" ||
    recorded === undefined ||
    typeof recorded === "string" ||
    !("members" in recorded)
  ) {
    return value;
  }
  const written = new Set(value.elements.map((e) => e.name.toUpperCase()));
  const rest = Object.entries(recorded.members).flatMap(([name, member]) => {
    if (
      written.has(name) ||
      typeof member !== "string" ||
      isEnumMember(owner, name, libraries)
    ) {
      return [];
    }
    const literal = libraryTypeDefault(
      "T",
      member.slice(0, member.indexOf("#")),
      member,
    );
    return literal === undefined ? [] : [{ name, value: literal }];
  });
  return {
    ...value,
    elements: [
      ...value.elements,
      ...rest.map(({ name, value: member }) => ({
        kind: "StructElementInitializer" as const,
        sourceSpan: at,
        name,
        value: member,
      })),
    ],
  };
}

/** Member `field` of the library STRUCT `name`, whose default its archive does not record. */
function libraryMember(
  name: string,
  field: string,
  libraries: readonly StlibArchive[],
  sourceSpan: SourceSpan,
): VarDeclaration | undefined {
  const bare = name.slice(name.lastIndexOf(".") + 1);
  for (const { manifest } of libraries) {
    const type = manifest.types.find(
      (t) =>
        (t.kind === "struct" || t.kind === "union") &&
        [t.name, t.cppName].some((n) => n?.toUpperCase() === bare),
    );
    if (type === undefined) continue;
    const found = type.fields?.find((f) => f.name.toUpperCase() === field);
    if (found === undefined) return undefined;
    const { type: typeName, cppName, ...shape } = found;
    return {
      kind: "VarDeclaration",
      sourceSpan,
      names: [field],
      type: {
        kind: "TypeReference",
        sourceSpan,
        isReference: false,
        ...shape,
        name: typeName,
        referenceKind: found.referenceKind ?? "none",
      },
      libraryDefault: { struct: type.name, field: cppName ?? found.name },
    };
  }
  return undefined;
}

/** A member of `fb` or of one of its bases. */
export function fbMember(
  fb: FunctionBlockDeclaration,
  upper: string,
  ast: CompilationUnit,
  seen: Set<string>,
): VarDeclaration | undefined {
  if (seen.has(fb.name.toUpperCase())) return undefined;
  seen.add(fb.name.toUpperCase());
  for (const block of fb.varBlocks) {
    const declared = block.declarations.find((d) =>
      d.names.some((n) => n.toUpperCase() === upper),
    );
    if (declared !== undefined) return declared;
  }
  const base =
    fb.extends === undefined
      ? undefined
      : declarationNamed(ast.functionBlocks, fb.extends.toUpperCase());
  return base === undefined ? undefined : fbMember(base, upper, ast, seen);
}

/** The elementary type a chain of the library's aliases from `name` ends at, upper-cased. */
export function aliasElementary(name: string, ast: CompilationUnit): string {
  let current = name.toUpperCase();
  for (let depth = 0; depth < 32; depth++) {
    const upper = current;
    const t = declarationNamed(ast.types, upper);
    if (t?.definition.kind !== "TypeReference") return upper;
    current = t.definition.name.toUpperCase();
  }
  return current;
}

/** The element type of ARRAY `type` of the library, through aliases; undefined for another type. */
export function arrayElementType(
  type: TypeReference,
  ast: CompilationUnit,
): TypeReference | undefined {
  let current = type;
  for (let depth = 0; depth < 32; depth++) {
    if (current.arrayDimensions !== undefined) {
      return current.elementTypeName === undefined
        ? undefined
        : {
            kind: "TypeReference",
            sourceSpan: current.sourceSpan,
            name: current.elementTypeName,
            isReference: false,
            referenceKind: "none",
            ...(current.elementMaxLength !== undefined
              ? { maxLength: current.elementMaxLength }
              : {}),
          };
    }
    const def = typeNamed(ast, current.name)?.definition;
    if (def?.kind === "ArrayDefinition") return def.elementType;
    if (def?.kind !== "TypeReference") return undefined;
    current = def;
  }
  return undefined;
}

/** The constant bounds and element type of ARRAY `type`, through aliases; undefined for another type. */
export function arrayShapeOf(
  type: TypeReference,
  ast: CompilationUnit,
): ReturnType<ConstantLookup["array"]> {
  const element = arrayElementType(type, ast);
  let dimensions: readonly { start?: unknown; end?: unknown }[] | undefined =
    type.arrayDimensions;
  let current = type;
  for (let depth = 0; depth < 32 && dimensions === undefined; depth++) {
    const def = typeNamed(ast, current.name)?.definition;
    if (def?.kind === "ArrayDefinition") {
      dimensions = def.dimensions.map((d) => ({
        start: d.start && constantBound(d.start, ast),
        end: d.end && constantBound(d.end, ast),
      }));
    } else if (def?.kind === "TypeReference") {
      dimensions = def.arrayDimensions;
      current = def;
    } else return undefined;
  }
  const bounds: Array<[bigint, bigint]> = [];
  for (const { start, end } of dimensions ?? []) {
    if (typeof start !== "number" || typeof end !== "number") return undefined;
    bounds.push([BigInt(start), BigInt(end)]);
  }
  return element === undefined || bounds.length === 0
    ? undefined
    : { bounds, element };
}

/** An integer constant written as a literal, signed or not; undefined otherwise. */
export function integerLiteralValue(expr: Expression): number | undefined {
  let e = expr;
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  if (
    e.kind === "UnaryExpression" &&
    (e.operator === "-" || e.operator === "+")
  ) {
    const inner = integerLiteralValue(e.operand);
    return inner === undefined
      ? undefined
      : e.operator === "-"
        ? -inner
        : inner;
  }
  if (e.kind !== "LiteralExpression" || e.literalType !== "INT")
    return undefined;
  const v = Number(e.value);
  return Number.isSafeInteger(v) ? v : undefined;
}

/** An enumeration's values for the manifest; undefined when a value is not an integer literal. */
export function enumMembers(
  def: EnumDefinition,
): LibraryTypeEntry["members"] | undefined {
  const members: NonNullable<LibraryTypeEntry["members"]> = [];
  for (const m of def.members) {
    if (m.value === undefined) {
      members.push({ name: m.name });
      continue;
    }
    const value =
      integerLiteralValue(m.value) ?? exactIntegerValue(m.value)?.toString();
    if (value === undefined) return undefined;
    members.push({ name: m.name, value });
  }
  return members;
}

/** The numbers of the values a manifest records for an enumeration, in their order: one without its own follows the one before it. */
export function recordedEnumNumbers(
  members: NonNullable<LibraryTypeEntry["members"]>,
): bigint[] {
  let next = 0n;
  return members.map(({ value }) => {
    const own =
      typeof value === "number" && Number.isInteger(value)
        ? BigInt(value)
        : typeof value === "string" && /^-?\d+$/.test(value)
          ? BigInt(value)
          : next;
    next = own + 1n;
    return own;
  });
}

/** The number of `member` in enumeration `type` of the library or a dependency, and its base type. */
export function enumMemberValue(
  type: string | undefined,
  member: string,
  ast: CompilationUnit,
  input: { dependencies: readonly StlibArchive[] },
): { value: bigint; base: string } | undefined {
  if (type === undefined) {
    const owners = new Set(
      [
        ...ast.types.filter(
          (t) =>
            t.definition.kind === "EnumDefinition" && t.qualifiedOnly !== true,
        ),
        ...input.dependencies
          .flatMap((d) => d.manifest.types)
          .filter((t) => t.kind === "enum" && t.qualifiedOnly !== true),
      ].map((t) => t.name.toUpperCase()),
    );
    const found = [...owners].flatMap(
      (owner) => enumMemberValue(owner, member, ast, input) ?? [],
    );
    return found.length === 1 ? found[0] : undefined;
  }
  const upper = type.toUpperCase();
  const def = typeNamed(ast, upper)?.definition;
  const entry =
    def === undefined
      ? input.dependencies
          .flatMap((d) => d.manifest.types)
          .find((t) => t.kind === "enum" && t.name.toUpperCase() === upper)
      : undefined;
  const members =
    def?.kind === "EnumDefinition" ? enumMembers(def) : entry?.members;
  const numbers = recordedEnumNumbers(members ?? []);
  for (const [i, m] of (members ?? []).entries()) {
    if (m.name.toUpperCase() !== member.toUpperCase()) continue;
    const value = numbers[i]!;
    const base =
      def?.kind === "EnumDefinition" ? def.baseType?.name : entry?.baseType;
    return { value, base: aliasElementary(base ?? "INT", ast) };
  }
  return undefined;
}

/** A literal bound, or a VAR_GLOBAL CONSTANT the library declares with one. */
export function constantBound(
  expr: Expression,
  ast: CompilationUnit,
): number | undefined {
  const literal = integerLiteralValue(expr);
  if (literal !== undefined) return literal;
  if (expr.kind !== "VariableExpression" || expr.fieldAccess.length > 0) {
    return undefined;
  }
  const upper = expr.name.toUpperCase();
  for (const block of ast.globalVarBlocks) {
    if (!block.isConstant) continue;
    for (const decl of block.declarations) {
      if (!decl.names.some((n) => n.toUpperCase() === upper)) continue;
      return decl.initialValue === undefined
        ? undefined
        : integerLiteralValue(decl.initialValue);
    }
  }
  return undefined;
}

/** What a dependency's alias `name` ends at, and the string length met first on the way. */
function libraryAliasEnd(
  name: string,
  dependencies: readonly StlibArchive[],
): { base: string; maxLength?: number } {
  let base = name.toUpperCase();
  let maxLength: number | undefined;
  for (let depth = 0; depth < 32; depth++) {
    const bare = base.slice(base.lastIndexOf(".") + 1);
    const entry = dependencies
      .map((d) => declarationNamed(d.manifest.types, bare))
      .find((t) => t !== undefined);
    if (
      entry?.kind !== "alias" ||
      entry.baseType === undefined ||
      entry.arrayDimensions !== undefined
    ) {
      break;
    }
    if (typeof entry.maxLength === "number") maxLength ??= entry.maxLength;
    base = entry.baseType.toUpperCase();
  }
  return { base, ...(maxLength !== undefined ? { maxLength } : {}) };
}

/** The constant bounds and element type of a dependency's ARRAY TYPE. */
function libraryArrayShape(
  type: TypeReference,
  dependencies: readonly StlibArchive[],
): ReturnType<ConstantLookup["array"]> {
  if (
    type.arrayDimensions !== undefined ||
    (type.referenceKind ?? "none") !== "none"
  ) {
    return undefined;
  }
  let name = type.name;
  for (let depth = 0; depth < 32; depth++) {
    const entry = dependencies
      .map((d) => declarationNamed(d.manifest.types, name.toUpperCase()))
      .find((t) => t !== undefined);
    if (entry?.kind !== "alias") return undefined;
    if (entry.arrayDimensions === undefined) {
      if (entry.baseType === undefined) return undefined;
      name = entry.baseType;
      continue;
    }
    if (
      entry.elementTypeName === undefined ||
      (entry.elementReferenceChain?.length ?? 0) > 0
    ) {
      return undefined;
    }
    return {
      bounds: entry.arrayDimensions.map(({ start, end }) => [
        BigInt(start),
        BigInt(end),
      ]),
      element: {
        kind: "TypeReference",
        sourceSpan: type.sourceSpan,
        name: entry.elementTypeName,
        isReference: false,
        referenceKind: "none",
        ...(entry.elementMaxLength !== undefined
          ? { maxLength: entry.elementMaxLength }
          : {}),
      },
    };
  }
  return undefined;
}

/**
 * The declarations of `ast`, and the enumerations of its libraries, for
 * withConstantValues; with `libraryConstants` also the libraries' constants.
 */
export function constantLookupOf(
  ast: CompilationUnit,
  input: { dependencies: readonly StlibArchive[] },
  withoutNamespace: ConstantLookup["withoutNamespace"],
  libraryConstants = false,
): ConstantLookup {
  const constants = new Map<string, VarDeclaration | undefined>();
  const constantNamed = (name: string): VarDeclaration | undefined => {
    const upper = name.toUpperCase();
    if (!constants.has(upper)) {
      constants.set(
        upper,
        libraryConstant(name, input.dependencies, ast.sourceSpan),
      );
    }
    return constants.get(upper);
  };
  return {
    global: (name) =>
      globalDeclaration(name, ast) ??
      (libraryConstants ? constantNamed(name) : undefined),
    member: (type, name) =>
      memberDeclaration(type, name, ast, input.dependencies),
    array: (type) =>
      arrayShapeOf(type, ast) ?? libraryArrayShape(type, input.dependencies),
    hasDefault: (name) => {
      let upper = name.toUpperCase();
      for (let depth = 0; depth < 32; depth++) {
        const type = typeNamed(ast, upper);
        if (type === undefined) {
          return input.dependencies.some(
            (d) => declarationNamed(d.manifest.types, upper) !== undefined,
          );
        }
        // A subrange starts at its lower bound
        if (
          type.defaultValue !== undefined ||
          type.definition.kind === "SubrangeDefinition"
        ) {
          return true;
        }
        if (type.definition.kind !== "TypeReference") return false;
        upper = type.definition.name.toUpperCase();
      }
      return true;
    },
    elementary: (name) => {
      const upper = aliasElementary(name, ast);
      const def = typeNamed(ast, upper)?.definition;
      if (def?.kind === "SubrangeDefinition") {
        return aliasElementary(def.baseType.name, ast);
      }
      return def === undefined
        ? libraryAliasEnd(upper, input.dependencies).base
        : upper;
    },
    withoutNamespace,
    enumDefault: (name, at) => enumStartValue(name, at, ast),
    typeDefault: (name) => {
      let upper = name.toUpperCase();
      for (let depth = 0; depth < 32; depth++) {
        const type = typeNamed(ast, upper);
        if (type?.defaultValue !== undefined) return type.defaultValue;
        if (type?.definition.kind !== "TypeReference") return undefined;
        upper = type.definition.name.toUpperCase();
      }
      return undefined;
    },
    stringLength: (type) => {
      let current: TypeReference | undefined = type;
      for (let depth = 0; depth < 32 && current !== undefined; depth++) {
        if (typeof current.maxLength === "number") return current.maxLength;
        const def: TypeDeclaration["definition"] | undefined = typeNamed(
          ast,
          current.name,
        )?.definition;
        if (def === undefined) {
          return libraryAliasEnd(current.name, input.dependencies).maxLength;
        }
        current = def.kind === "TypeReference" ? def : undefined;
      }
      return undefined;
    },
    enumMember: (type, member) => enumMemberValue(type, member, ast, input),
  };
}

/** The TYPE's default of enumeration `name`, through aliases, else its first value. */
function enumStartValue(
  name: string,
  at: Expression,
  ast: CompilationUnit,
): Expression | undefined {
  let upper = name.toUpperCase();
  let given: Expression | undefined;
  for (let depth = 0; depth < 32; depth++) {
    const type = typeNamed(ast, upper);
    if (type === undefined) return undefined;
    given ??= type.defaultValue;
    const { definition } = type;
    if (definition.kind === "TypeReference") {
      upper = definition.name.toUpperCase();
      continue;
    }
    if (definition.kind !== "EnumDefinition") return undefined;
    const written = given?.kind === "VariableExpression" ? given.name : "";
    const member =
      given === undefined
        ? definition.members[0]
        : definition.members.find(
            (m) => m.name.toUpperCase() === written.toUpperCase(),
          );
    // `E.B`, or a number: as it is written
    if (member === undefined) return given;
    return {
      kind: "VariableExpression",
      sourceSpan: at.sourceSpan,
      name: type.name,
      subscripts: [],
      fieldAccess: [member.name],
      isDereference: false,
      accessChain: [{ kind: "field", name: member.name }],
    };
  }
  return undefined;
}
