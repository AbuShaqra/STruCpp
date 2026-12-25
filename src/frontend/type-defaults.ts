// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Type Default Propagation
 *
 * IEC 61131-3 Annex B.1.3.3 lets a TYPE declaration carry its own default
 * value — `initialized_simple_type_declaration`, `initialized_structure` and
 * `initialized_array_type_declaration`:
 *
 *   TYPE
 *     Setpoint : REAL := 25.0;
 *     Origin   : Point := (x := 0.0, y := 0.0);
 *     Light    : (RED, GREEN) := GREEN;
 *   END_TYPE
 *
 * Every declaration of such a type that does not supply its own initialiser
 * starts from the type's default. Rather than teaching each of the many
 * declaration paths (globals, PROGRAM/FB/FUNCTION locals, struct fields …) about
 * type defaults, this single pass copies the default onto those declarations
 * right after the AST is built, so every downstream consumer — semantic
 * analysis, the project model, codegen — sees an ordinary initialiser.
 */

import { typeNamed, declarationNamed } from "./declaration-index.js";
import type {
  ArrayDefinition,
  FunctionBlockDeclaration,
  ArrayLiteralExpression,
  StructDefinition,
  StructInitializerExpression,
  TestFile,
  TypeDeclaration,
  CompilationUnit,
  Expression,
  FunctionDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  ReferenceKind,
  StructElementInitializer,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "./ast.js";
import { walkAST } from "../ast-utils.js";
import { exactIntegerValue, untypedIntegerConstant } from "../literal-utils.js";

/** Guard against a cyclic alias chain (`TYPE A : B; B : A; END_TYPE`). */
const MAX_ALIAS_DEPTH = 32;

/** What applyTypeDefaults is given of the library types, under the unit's own. */
export interface LibraryTypeShapes {
  /** The defaults and alias targets. */
  defaults: ReadonlyMap<string, Expression>;
  aliasTargets: ReadonlyMap<string, string>;
  /** Library ARRAY types: elements per dimension and element type. */
  arrays?: ReadonlyMap<string, ArrayShape>;
  /** Library subrange types: their lower bound. */
  subrangeLows?: ReadonlyMap<string, Expression>;
}

/** Enter the defaults, aliases, ARRAYs and subranges of `types` into `shapes`. */
function addTypeShapes(
  types: readonly TypeDeclaration[],
  shapes: TypeShapes,
): void {
  for (const td of types) {
    const key = td.name.toUpperCase();
    if (td.defaultValue) shapes.defaults.set(key, td.defaultValue);
    const def = td.definition;
    // A POINTER TO / REFERENCE TO alias holds an address: not its target's default
    if (
      def.kind === "TypeReference" &&
      (def.referenceKind === undefined || def.referenceKind === "none")
    ) {
      shapes.aliasTargets.set(key, def.name.toUpperCase());
    } else if (def.kind === "ArrayDefinition") {
      const shape = definedArrayShape(def);
      if (shape !== undefined) shapes.arrays.set(key, shape);
    } else if (def.kind === "SubrangeDefinition") {
      const low = subrangeLowExpression(def.lowerBound);
      if (low !== undefined) shapes.subrangeLows.set(key, low);
    }
  }
}

/** The types of `unit` and its libraries, as the passes here read them. */
function typeShapesOf(
  unit: CompilationUnit,
  library: LibraryTypeShapes | undefined,
): TypeShapes {
  const defaults = new Map<string, Expression>(library?.defaults ?? []);
  /** Alias target of each type, for chains like `Celsius : Setpoint;`. */
  const aliasTargets = new Map<string, string>(library?.aliasTargets ?? []);
  const shapes: TypeShapes = {
    defaults,
    aliasTargets,
    arrays: new Map(library?.arrays ?? []),
    subrangeLows: new Map(library?.subrangeLows ?? []),
  };
  for (const td of unit.types) {
    const key = td.name.toUpperCase();
    defaults.delete(key);
    aliasTargets.delete(key);
    shapes.arrays.delete(key);
    shapes.subrangeLows.delete(key);
  }

  addTypeShapes(unit.types, shapes);
  return shapes;
}

/**
 * Copy TYPE-level default values onto every declaration of those types that
 * lacks its own initialiser. Mutates `unit` in place.
 *
 * Idempotent: a declaration that already has an initialiser is never touched,
 * so running the pass again (for instance on a merged multi-file unit) is safe.
 */
export function applyTypeDefaults(
  unit: CompilationUnit,
  library?: LibraryTypeShapes,
): void {
  if (library !== undefined) {
    libraryDefaultsOf.set(unit, {
      defaults: library.defaults,
      aliasTargets: library.aliasTargets,
    });
  }
  const shapes = typeShapesOf(unit, library);
  unitShapes.set(unit, shapes);
  const { defaults, aliasTargets } = shapes;
  if (
    defaults.size === 0 &&
    shapes.subrangeLows.size === 0 &&
    shapes.arrays.size === 0
  ) {
    return;
  }

  inheritStructDefaults(unit, library, shapes);

  // STRUCT fields and globals, whose C++ storage starts at zero: a subrange
  // one starts at its lower bound (POU members and locals already do)
  const zeroStarting = new Set<VarDeclaration>();
  for (const td of unit.types) {
    if (td.definition.kind === "StructDefinition") {
      for (const f of td.definition.fields) {
        zeroStarting.add(f);
      }
    }
  }
  for (const block of [
    ...unit.globalVarBlocks,
    ...unit.configurations.flatMap((c) => c.varBlocks),
  ]) {
    for (const d of block.declarations) zeroStarting.add(d);
  }

  const partial: Array<() => void> = [];
  partialInitializers.set(unit, partial);
  // A named ARRAY type's own default, shared by everything that starts from it
  for (const [name, value] of defaults) {
    const shape = namedArrayShape(name, shapes);
    if (shape !== undefined && value.kind === "ArrayLiteralExpression") {
      partial.push(() => completeArrayShape(value, shape, unit, shapes));
    }
  }
  walkAST(unit, (node): boolean => {
    // VAR_EXTERNAL names a global declared elsewhere and VAR_IN_OUT is bound by
    // the caller; neither owns storage to initialise.
    if (node.kind === "VarBlock") {
      const block = node as VarBlock;
      return (
        block.blockType !== "VAR_EXTERNAL" && block.blockType !== "VAR_IN_OUT"
      );
    }
    // The members of a UNION share one storage: none has a default of its own
    if (node.kind === "StructDefinition") {
      return (node as StructDefinition).isUnion !== true;
    }
    // A FUNCTION, METHOD or PROPERTY result of an array type: no declaration holds it
    if (
      node.kind === "FunctionDeclaration" ||
      node.kind === "MethodDeclaration" ||
      node.kind === "PropertyDeclaration"
    ) {
      const pou = node as
        | FunctionDeclaration
        | MethodDeclaration
        | PropertyDeclaration;
      const type =
        pou.kind === "PropertyDeclaration" ? pou.type : pou.returnType;
      if (
        type !== undefined &&
        (type.referenceKind ?? "none") === "none" &&
        pou.resultDefault === undefined
      ) {
        const shape = typeArrayShape(type, shapes);
        const fill =
          shape === undefined
            ? undefined
            : arrayFill(shape, shapes, pou.sourceSpan);
        if (fill !== undefined) pou.resultDefault = fill;
      }
      return true;
    }
    if (node.kind !== "VarDeclaration") return true;

    const decl = node as VarDeclaration;
    // A reference binds to existing storage — it has no value of its own.
    const plain =
      !decl.type.referenceKind || decl.type.referenceKind === "none";
    const shape = plain ? declArrayShape(decl, shapes) : undefined;
    // `[1]` for an ARRAY of a type with a default: completed once its shape is checked
    if (
      shape !== undefined &&
      decl.initialValue?.kind === "ArrayLiteralExpression"
    ) {
      const value = decl.initialValue;
      partial.push(() => completePartial(value, shape, shapes, 0, true));
    } else if (
      plain &&
      decl.initialValue?.kind === "ArrayLiteralExpression" &&
      decl.type.arrayDimensions === undefined
    ) {
      // `v : T1 := [6]` where T1 is an ARRAY type with its own default: the
      // list replaces that default, and the rest takes the element default
      const named = namedArrayShape(decl.type.name, shapes);
      const value = decl.initialValue;
      if (named !== undefined) {
        partial.push(() => completePartial(value, named, shapes));
      }
    }
    if (decl.initialValue === undefined && plain) {
      const defaultValue =
        shape !== undefined
          ? arrayFill(shape, shapes, decl.sourceSpan)
          : (resolveDefault(decl.type.name, defaults, aliasTargets) ??
            (zeroStarting.has(decl) && decl.type.arrayDimensions === undefined
              ? subrangeLow(decl.type.name, shapes)
              : undefined));
      if (defaultValue) decl.initialValue = defaultValue;
    }
    return true;
  });
}

/** The written ARRAY initializers of each unit, still to be given their elements' defaults. */
const partialInitializers = new WeakMap<CompilationUnit, Array<() => void>>();

/**
 * Give the elements each written ARRAY initializer of `unit` leaves out their
 * type's default. Runs once the shapes are checked, which see the lists as
 * written, and before the type checks, which see every value.
 */
export function completePartialInitializers(
  unit: CompilationUnit,
  /** The declared type of a library STRUCT's or block's member. */
  libraryMember?: LibraryMember,
): void {
  const known = unitShapes.get(unit);
  if (known !== undefined && libraryMember !== undefined) {
    known.libraryMember = libraryMember;
  }
  for (const complete of partialInitializers.get(unit) ?? []) complete();
  partialInitializers.delete(unit);
  const shapes = unitShapes.get(unit);
  if (shapes !== undefined) completeStructInitializers(unit, shapes);
}

/**
 * `v : J := (b := 1)` where the TYPE J has a default of its own: each member
 * the initializer leaves out takes J's, everywhere one is written.
 */
export function inheritStructDefaults(
  unit: CompilationUnit,
  library?: LibraryTypeShapes,
  shapes = typeShapesOf(unit, library),
): void {
  const written = new Map(
    unit.types.flatMap((t) =>
      t.defaultValue !== undefined
        ? [[t.name.toUpperCase(), t.defaultValue] as const]
        : [],
    ),
  );
  const done = new Set<string>();
  // `K : J := (b := 1)`: J's default is complete before K takes from it
  const complete = (name: string): void => {
    if (done.has(name)) return;
    done.add(name);
    const target = shapes.aliasTargets.get(name);
    if (target !== undefined) complete(target);
    const value = written.get(name);
    if (value !== undefined) {
      inheritDefaults(value, target ?? name, unit, shapes);
    }
  };
  for (const t of unit.types) complete(t.name.toUpperCase());
  walkAST(unit, (node) => {
    if (node.kind !== "VarDeclaration") return;
    const { type, initialValue } = node as VarDeclaration;
    if (
      initialValue === undefined ||
      (type.referenceKind ?? "none") !== "none" ||
      type.elementReferenceChain !== undefined
    ) {
      return;
    }
    inheritDefaults(
      initialValue,
      type.arrayDimensions !== undefined
        ? (type.elementTypeName ?? type.name)
        : type.name,
      unit,
      shapes,
    );
  });
}

/** The structures in `value`, of type `typeName` or a list of its elements, completed from their types' defaults. */
function inheritDefaults(
  value: Expression,
  typeName: string,
  unit: CompilationUnit,
  shapes: TypeShapes,
  unitName: UnitName = (n) => n,
): void {
  if (value.kind === "ArrayLiteralExpression") {
    let element = typeName;
    for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth++) {
      const inner = namedArrayShape(element, shapes)?.element;
      if (inner === undefined) break;
      element = inner;
    }
    for (const e of value.elements) {
      inheritDefaults(e, element, unit, shapes, unitName);
    }
    return;
  }
  if (value.kind !== "StructInitializerExpression" || value.whole === true) {
    return;
  }
  const base = resolveDefault(typeName, shapes.defaults, shapes.aliasTargets);
  const fields = memberFieldsOf(unit, unitName(typeName));
  if (base !== undefined) {
    inheritMembers(value, base, typeName, (n) =>
      memberFieldsOf(unit, unitName(n)),
    );
  }
  for (const el of value.elements) {
    const type = memberNamed(fields, el.name)?.type;
    if (
      type === undefined ||
      (type.referenceKind ?? "none") !== "none" ||
      type.elementReferenceChain !== undefined
    ) {
      continue;
    }
    inheritDefaults(
      el.value,
      type.arrayDimensions !== undefined
        ? (type.elementTypeName ?? type.name)
        : type.name,
      unit,
      shapes,
      unitName,
    );
  }
}

function memberNamed(
  fields: readonly VarDeclaration[] | undefined,
  name: string,
): VarDeclaration | undefined {
  const upper = name.toUpperCase();
  return fields?.find((f) => f.names.some((n) => n.toUpperCase() === upper));
}

/** By a TYPE default that names a STRUCT variable, the members taken from it. */
const variableMembers = new WeakMap<Expression, StructElementInitializer[]>();

/** `J : S := KS`: the members of KS, each as `KS.m`. */
function membersOfVariable(
  from: VariableExpression,
  fields: readonly VarDeclaration[],
): StructElementInitializer[] {
  const known = variableMembers.get(from);
  if (known !== undefined) return known;
  const { fieldAccess, accessChain, ...path } = from;
  const steps =
    accessChain ??
    fieldAccess.map((name) => ({ kind: "field" as const, name }));
  const members = fields.flatMap((f) =>
    f.names.map((name) => ({
      kind: "StructElementInitializer" as const,
      sourceSpan: from.sourceSpan,
      name,
      value: {
        ...path,
        fieldAccess: [...fieldAccess, name],
        accessChain: [...steps, { kind: "field" as const, name }],
      },
    })),
  );
  variableMembers.set(from, members);
  return members;
}

/** The values declarations took from the variables the TYPE default `value` names. */
export function takenFromVariables(value: Expression): Expression[] {
  const taken: Expression[] = [];
  walkAST(value, (node) => {
    for (const { value: member } of variableMembers.get(node as Expression) ??
      []) {
      taken.push(member, ...takenFromVariables(member));
    }
  });
  return taken;
}

/** The members initializers took from a TYPE's default. */
const inheritedMembers = new WeakSet<StructElementInitializer>();

/** `value` without the members it took from TYPE defaults; `value` itself where it took none. */
export function withoutInheritedMembers(value: Expression): Expression {
  if (value.kind === "ArrayLiteralExpression") {
    const elements = value.elements.map(withoutInheritedMembers);
    return elements.every((e, i) => e === value.elements[i])
      ? value
      : { ...value, elements };
  }
  if (value.kind !== "StructInitializerExpression") return value;
  const elements = value.elements
    .filter((el) => !inheritedMembers.has(el))
    .map((el) => {
      const own = withoutInheritedMembers(el.value);
      return own === el.value ? el : { ...el, value: own };
    });
  return elements.length === value.elements.length &&
    elements.every((el, i) => el === value.elements[i])
    ? value
    : { ...value, elements };
}

/** The members of `base` that `init` leaves out, also inside the structures both give. */
function inheritMembers(
  init: StructInitializerExpression,
  base: Expression,
  typeName: string,
  fieldsOf: (typeName: string) => readonly VarDeclaration[] | undefined,
): void {
  let from = base;
  while (from.kind === "ParenthesizedExpression") from = from.expression;
  if (from === init || init.whole === true) return;
  const fields = fieldsOf(typeName);
  let members: StructElementInitializer[];
  if (from.kind === "StructInitializerExpression") {
    members = from.elements;
  } else if (from.kind === "VariableExpression" && fields !== undefined) {
    members = membersOfVariable(from, fields);
  } else {
    return;
  }
  const missing = members.filter((el) => {
    const own = init.elements.find(
      (e) => e.name.toUpperCase() === el.name.toUpperCase(),
    );
    if (own?.value.kind === "StructInitializerExpression") {
      const type = memberNamed(fields, el.name)?.type.name ?? "";
      inheritMembers(own.value, el.value, type, fieldsOf);
    }
    return own === undefined;
  });
  // In place: a constant's copies (struct-defaults) share the list
  init.elements.unshift(...missing);
  for (const el of missing) inheritedMembers.add(el);
}

/** Give `copy`, `unit` with the `inlineTypes` of a test file, what the passes here know of `unit`. */
export function shareTypeShapes(
  unit: CompilationUnit,
  copy: CompilationUnit,
  inlineTypes: readonly TypeDeclaration[],
): void {
  const known = unitShapes.get(unit);
  if (known !== undefined) {
    unitShapes.set(copy, withInlineArrays(known, inlineTypes));
  }
}

/**
 * Complete `list`, stored into an ARRAY of type `type` by a statement or an
 * argument, as a declaration's list is: true when it takes a default.
 */
export function completeStoredList(
  list: ArrayLiteralExpression,
  type: ValueType,
  unit: CompilationUnit,
): boolean {
  const shapes = unitShapes.get(unit);
  if (shapes === undefined) return false;
  const shape = valueArrayShape(type, shapes);
  if (shape === undefined) return false;
  completeArrayShape(list, shape, unit, shapes);
  return takesDefault(list);
}

function takesDefault(value: Expression): boolean {
  return (
    value.kind === "ArrayLiteralExpression" &&
    (value.fill === true ||
      value.fillRest !== undefined ||
      value.elements.some(takesDefault))
  );
}

/** `[4]` as a STRUCT initializer's field (`(f := [4])`): the rest takes the element default. */
function completeStructInitializers(
  unit: CompilationUnit,
  shapes: TypeShapes,
): void {
  walkAST(unit, (node) => {
    if (node.kind !== "VarDeclaration") return;
    const decl = node as VarDeclaration;
    if (
      decl.initialValue !== undefined &&
      (decl.type.referenceKind ?? "none") === "none"
    ) {
      completeValueInitializer(decl.initialValue, decl.type, unit, shapes);
    }
  });
}

/** The declared type of member `member` of the library type `owner`; undefined for any other. */
type LibraryMember = (owner: string, member: string) => ValueType | undefined;

/** The type a value of `type` has, as the completion needs it. */
interface ValueType {
  referenceKind?: ReferenceKind;
  name: string;
  elementTypeName?: string;
  elementReferenceChain?: readonly unknown[];
  arrayDimensions?: ReadonlyArray<{ start: number; end: number }>;
}

/**
 * Complete the lists in `value` of type `type`: array element defaults, and
 * the array fields of STRUCT initializers, also inside arrays of STRUCTs.
 */
function completeValueInitializer(
  value: Expression,
  type: ValueType,
  unit: CompilationUnit,
  shapes: TypeShapes,
  unitName: UnitName = (n) => n,
): void {
  if (value.kind === "StructInitializerExpression") {
    completeStructInitializer(value, type.name, unit, shapes, unitName);
    return;
  }
  if (value.kind === "ArrayLiteralExpression") {
    completeArrayValue(value, type, unit, shapes, unitName);
  }
}

/** A declared type name as the unit's AST spells it after the POU renames. */
type UnitName = (name: string) => string;

/** The shape of `type` as an array, from an inline ARRAY or a named ARRAY type. */
function valueArrayShape(
  type: ValueType,
  shapes: TypeShapes,
): ArrayShape | undefined {
  if (type.arrayDimensions !== undefined) {
    // A POINTER TO / REF_TO element has no default value of its own
    if (
      type.elementTypeName === undefined ||
      type.elementReferenceChain !== undefined
    ) {
      return undefined;
    }
    return {
      dims: type.arrayDimensions.map((d) =>
        d.end >= d.start - 1 ? d.end - d.start + 1 : undefined,
      ),
      element: type.elementTypeName,
    };
  }
  return namedArrayShape(type.name, shapes);
}

/**
 * `value` (a list) of array type `type`: element defaults, the struct
 * initializers among its elements, and each row of a row-nested list.
 */
function completeArrayValue(
  value: ArrayLiteralExpression,
  type: ValueType,
  unit: CompilationUnit,
  shapes: TypeShapes,
  unitName: UnitName = (n) => n,
): void {
  const shape = valueArrayShape(type, shapes);
  if (shape === undefined) return;
  completeArrayShape(value, shape, unit, shapes, unitName);
}

/** How deeply `value` nests array literals (1 for a list of values). */
function listDepth(value: Expression): number {
  if (value.kind !== "ArrayLiteralExpression") return 0;
  let deepest = 0;
  for (const e of value.elements) deepest = Math.max(deepest, listDepth(e));
  return 1 + deepest;
}

/** The nesting depth of the named ARRAY type `typeName` (0 for any other type). */
function namedArrayDepth(typeName: string, shapes: TypeShapes): number {
  let current = typeName.toUpperCase();
  const seen = new Set<string>();
  while (!seen.has(current)) {
    seen.add(current);
    const shape = shapes.arrays.get(current);
    if (shape !== undefined) {
      return shape.dims.length + namedArrayDepth(shape.element, shapes);
    }
    const target = shapes.aliasTargets.get(current);
    if (target === undefined || target === current) return 0;
    current = target;
  }
  return 0;
}

/**
 * `value` of array `shape`: element defaults where the written list leaves
 * them out, then the array fields of the STRUCT initializers it holds.
 */
function completeArrayShape(
  value: ArrayLiteralExpression,
  shape: ArrayShape,
  unit: CompilationUnit,
  shapes: TypeShapes,
  unitName: UnitName = (n) => n,
): void {
  completePartial(value, shape, shapes, 0, true);
  completeArrayStructs(value, shape, unit, shapes, unitName);
}

/**
 * The STRUCT initializers in `value` of array `shape`, completed with their
 * elements' defaults; a list nested as deep as the whole array is by row.
 */
function completeArrayStructs(
  value: ArrayLiteralExpression,
  shape: ArrayShape,
  unit: CompilationUnit,
  shapes: TypeShapes,
  unitName: UnitName,
): void {
  const elementShape = namedArrayShape(shape.element, shapes);
  const expected = shape.dims.length + namedArrayDepth(shape.element, shapes);
  const rows = shape.dims.length > 1 && listDepth(value) >= expected;
  if (rows) {
    const child: ArrayShape = {
      dims: shape.dims.slice(1),
      element: shape.element,
    };
    for (const e of value.elements) {
      if (e.kind === "ArrayLiteralExpression") {
        completeArrayStructs(e, child, unit, shapes, unitName);
      }
    }
    return;
  }
  for (const e of value.elements) {
    if (e.kind === "StructInitializerExpression") {
      completeStructInitializer(e, shape.element, unit, shapes, unitName);
    } else if (
      e.kind === "ArrayLiteralExpression" &&
      elementShape !== undefined
    ) {
      completeArrayStructs(e, elementShape, unit, shapes, unitName);
    }
  }
}

/** The array fields of one STRUCT initializer, completed with their elements' defaults. */
function completeStructInitializer(
  init: StructInitializerExpression,
  typeName: string,
  unit: CompilationUnit,
  shapes: TypeShapes,
  unitName: UnitName = (n) => n,
): void {
  const fields = memberFieldsOf(unit, unitName(typeName));
  for (const el of init.elements) {
    const value = el.value;
    if (
      value.kind !== "ArrayLiteralExpression" &&
      value.kind !== "StructInitializerExpression"
    ) {
      continue;
    }
    const type =
      fields?.find((f) =>
        f.names.some((n) => n.toUpperCase() === el.name.toUpperCase()),
      )?.type ?? shapes.libraryMember?.(typeName, el.name);
    if (type === undefined || (type.referenceKind ?? "none") !== "none") {
      continue;
    }
    completeValueInitializer(value, type, unit, shapes, unitName);
  }
}

/** The members a STRUCT or FUNCTION_BLOCK type `name` declares, bases included. */
function memberFieldsOf(
  unit: CompilationUnit,
  name: string,
): VarDeclaration[] | undefined {
  const struct = structDefinitionOf(unit, name);
  if (struct !== undefined) return struct.fields;
  const seen = new Set<string>();
  const fields: VarDeclaration[] = [];
  let current: string | undefined = name.toUpperCase();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const fb: FunctionBlockDeclaration | undefined = declarationNamed(
      unit.functionBlocks,
      current,
    );
    if (fb === undefined) break;
    for (const block of fb.varBlocks) fields.push(...block.declarations);
    current = fb.extends?.toUpperCase();
  }
  return fields.length > 0 ? fields : undefined;
}

/** The STRUCT type `name` resolves to through aliases. */
function structDefinitionOf(
  unit: CompilationUnit,
  name: string,
): StructDefinition | undefined {
  let current = name.toUpperCase();
  for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth++) {
    const def = declarationNamed(unit.types, current)?.definition;
    if (def?.kind === "StructDefinition") return def;
    if (def?.kind !== "TypeReference") return undefined;
    current = def.name.toUpperCase();
  }
  return undefined;
}

/**
 * Defaults for a test file's SETUP and TEST variables, which are C++ locals:
 * the type's default when none is written, and the element defaults of a
 * partial ARRAY list. Runs once the program's unit has its shapes.
 */
export function applyTestTypeDefaults(
  unit: CompilationUnit,
  files: readonly TestFile[],
  /** Upper-cased C++ name → declared name, for a unit whose declarations were renamed. */
  declaredNames: ReadonlyMap<string, string> = new Map<string, string>(),
  /** Whether a library declares the global `upper`. */
  libraryGlobal: (upper: string) => boolean = () => false,
): void {
  const unitTypes = unitShapes.get(unit);
  if (unitTypes === undefined) return;
  const cppByName = new Map<string, string>();
  for (const [cpp, declared] of declaredNames) {
    if (!cppByName.has(declared)) cppByName.set(declared, cpp);
  }
  const cppOf = (declaredUpper: string): string =>
    cppByName.get(declaredUpper) ?? declaredUpper;
  // A renamed type (of this unit or a library) keeps its defaults under its C++ name too
  for (const [cpp, declared] of declaredNames) {
    if (declared === cpp) continue;
    const alias = <T>(map: Map<string, T>): void => {
      const v = map.get(declared);
      if (v !== undefined && !map.has(cpp)) map.set(cpp, v);
    };
    alias(unitTypes.defaults);
    alias(unitTypes.aliasTargets);
    alias(unitTypes.subrangeLows);
    const array = unitTypes.arrays.get(declared);
    if (array !== undefined && !unitTypes.arrays.has(cpp)) {
      unitTypes.arrays.set(cpp, {
        dims: array.dims,
        element: cppOf(array.element),
      });
    }
  }
  /** The unit's name of a type a test writes by its declared name. */
  const astName = (name: string | undefined): string | undefined =>
    name === undefined
      ? undefined
      : (cppByName.get(name.toUpperCase()) ?? name);
  const astTypeOf = (type: TypeReference): ValueType => {
    const element =
      type.elementTypeName === undefined
        ? undefined
        : (astName(type.elementTypeName) ?? type.elementTypeName);
    return {
      name: astName(type.name) ?? type.name,
      ...(element !== undefined ? { elementTypeName: element } : {}),
      ...(type.elementReferenceChain !== undefined
        ? { elementReferenceChain: type.elementReferenceChain }
        : {}),
      ...(type.arrayDimensions !== undefined
        ? { arrayDimensions: type.arrayDimensions.map((d) => ({ ...d })) }
        : {}),
    };
  };
  const own = globalNames(unit);
  const inConfiguration = declaredNamesOf(
    unit.configurations.flatMap((c) => c.varBlocks),
  );
  const isGlobal = (upper: string): boolean =>
    own.has(upper) || libraryGlobal(upper);
  /** Upper-case enumeration value → its TYPE. */
  const enumOf = new Map<string, string>();
  for (const type of unit.types) {
    if (type.definition.kind !== "EnumDefinition") continue;
    for (const member of type.definition.members) {
      enumOf.set(member.name.toUpperCase(), type.name);
    }
  }
  const blocks = files.flatMap((file) => {
    const setup = file.setup?.varBlocks ?? [];
    const shared = declaredNamesOf(setup);
    return [
      ...setup.map((block) => ({ file, block, hidden: shared })),
      ...file.testCases.flatMap((test) => {
        const hidden = new Set([...shared, ...declaredNamesOf(test.varBlocks)]);
        return test.varBlocks.map((block) => ({ file, block, hidden }));
      }),
    ];
  });
  // Each file's inline enumerations and subranges, beside the unit's types
  const shapesOf = new Map(
    files.map((file) => {
      const shapes: TypeShapes = {
        defaults: new Map(unitTypes.defaults),
        aliasTargets: new Map(unitTypes.aliasTargets),
        arrays: new Map(unitTypes.arrays),
        subrangeLows: new Map(unitTypes.subrangeLows),
      };
      addTypeShapes(file.inlineTypes ?? [], shapes);
      return [file, shapes];
    }),
  );
  for (const { file, block, hidden } of blocks) {
    const shapes = shapesOf.get(file)!;
    const hides = [...hidden].some((n) => isGlobal(n) || enumOf.has(n));
    for (const decl of block.declarations) {
      if ((decl.type.referenceKind ?? "none") !== "none") continue;
      const written = new Set<object>();
      if (hides && decl.initialValue !== undefined) {
        addWrittenNodes(decl.initialValue, written);
      }
      if (decl.initialValue === undefined) {
        const def = resolveDefault(
          decl.type.name,
          shapes.defaults,
          shapes.aliasTargets,
        );
        const fill =
          def === undefined ? declArrayShape(decl, shapes) : undefined;
        if (def !== undefined) {
          decl.initialValue = def;
        } else if (fill !== undefined) {
          const value = arrayFill(fill, shapes, decl.sourceSpan);
          if (value !== undefined) decl.initialValue = value;
        } else if (decl.type.arrayDimensions === undefined) {
          const low = subrangeLow(decl.type.name, shapes);
          if (low !== undefined) {
            decl.initialValue = low;
          } else if (subrangeStartsAtZero(decl.type.name, shapes)) {
            decl.initialValue = {
              kind: "LiteralExpression",
              sourceSpan: decl.sourceSpan,
              literalType: "INT",
              value: 0,
              rawValue: "0",
            };
          }
        }
      }
      const shape =
        declArrayShape(decl, shapes) ??
        (decl.type.arrayDimensions === undefined
          ? namedArrayShape(decl.type.name, shapes)
          : undefined);
      if (
        shape !== undefined &&
        decl.initialValue?.kind === "ArrayLiteralExpression"
      ) {
        completePartial(decl.initialValue, shape, shapes, 0, true);
      }
      if (decl.initialValue !== undefined) {
        const type = astTypeOf(decl.type);
        inheritDefaults(
          decl.initialValue,
          type.elementTypeName ?? type.name,
          unit,
          shapes,
          (name) => cppOf(name.toUpperCase()),
        );
        completeValueInitializer(
          decl.initialValue,
          astTypeOf(decl.type),
          unit,
          shapes,
          (name) => cppOf(name.toUpperCase()),
        );
        if (hides) {
          decl.initialValue = pastTestNames(
            decl.initialValue,
            written,
            (upper) => {
              if (!hidden.has(upper) || !isGlobal(upper)) return undefined;
              const alias = `TEST_GLOBAL__${upper}`;
              const aliases = (file.globalListAliases ??= []);
              if (!aliases.some((a) => a.alias === alias)) {
                aliases.push({
                  name: upper,
                  alias,
                  ...(inConfiguration.has(upper)
                    ? { configuration: true as const }
                    : {}),
                });
              }
              return alias;
            },
            (upper) => (hidden.has(upper) ? enumOf.get(upper) : undefined),
          );
        }
      }
    }
  }
}

function declaredNamesOf(blocks: readonly VarBlock[]): Set<string> {
  return new Set(
    blocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    ),
  );
}

/** The upper-case names of the globals of `unit`, those of its CONFIGURATIONs too. */
function globalNames(unit: CompilationUnit): Set<string> {
  return declaredNamesOf([
    ...unit.globalVarBlocks,
    ...unit.configurations.flatMap((c) => c.varBlocks),
  ]);
}

/**
 * `value` with each variable a TYPE's default names, not one of `written`,
 * called what `aliasOf` gives, an enumeration value marked with the TYPE
 * `enumOf` gives. The default is shared: what changes is copied.
 */
function pastTestNames<T>(
  value: T,
  written: ReadonlySet<object>,
  aliasOf: (upper: string) => string | undefined,
  enumOf: (upper: string) => string | undefined,
): T {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) {
    const items = value.map((v: unknown) =>
      pastTestNames(v, written, aliasOf, enumOf),
    );
    return items.some((v, i) => v !== value[i]) ? (items as T) : value;
  }
  const node = value as Partial<VariableExpression>;
  if (node.kind === undefined) return value;
  const own = written.has(value);
  const changes: Record<string, unknown> = {};
  if (!own && node.kind === "VariableExpression" && node.name !== undefined) {
    const alias = aliasOf(node.name.toUpperCase());
    if (alias !== undefined) {
      changes.name = alias;
    } else if (
      node.enumType === undefined &&
      node.defaultEnumType === undefined &&
      node.typedLiteral !== true &&
      (node.fieldAccess?.length ?? 0) === 0
    ) {
      const type = enumOf(node.name.toUpperCase());
      if (type !== undefined) changes.enumType = type;
    }
  }
  for (const [key, part] of Object.entries(value)) {
    if (key === "sourceSpan" || key === "resolvedType") continue;
    const next: unknown = pastTestNames(part, written, aliasOf, enumOf);
    if (next !== part) changes[key] = next;
  }
  if (Object.keys(changes).length === 0) return value;
  return own ? Object.assign(value, changes) : { ...value, ...changes };
}

/** The rows of each list completePartial flattened. */
const writtenRows = new WeakMap<ArrayLiteralExpression, Expression[]>();

/** Adds the nodes of `value` the source wrote: not the element defaults completePartial gave its lists. */
function addWrittenNodes(value: Expression, written: Set<object>): void {
  if (value.kind === "StructInitializerExpression") {
    written.add(value);
    for (const element of value.elements) {
      written.add(element);
      addWrittenNodes(element.value, written);
    }
  } else if (value.kind === "ArrayLiteralExpression" && value.fill !== true) {
    written.add(value);
    for (const element of writtenRows.get(value) ?? value.elements) {
      addWrittenNodes(element, written);
    }
  } else {
    walkAST(value, (node) => {
      written.add(node);
    });
  }
}

/** `value` as written, without the element defaults completePartial gave its lists. */
export function writtenInitializer(value: Expression): Expression {
  if (value.kind === "StructInitializerExpression") {
    return {
      ...value,
      elements: value.elements.map((e) => ({
        ...e,
        value: writtenInitializer(e.value),
      })),
    };
  }
  if (value.kind !== "ArrayLiteralExpression" || value.fill === true) {
    return value;
  }
  const written: ArrayLiteralExpression = {
    ...value,
    elements: (writtenRows.get(value) ?? value.elements).map(
      writtenInitializer,
    ),
  };
  delete written.fillRest;
  return written;
}

/** The ARRAY types of `unit` and its libraries with a default of their own, by name. */
export function arrayTypeDefaults(
  unit: CompilationUnit,
): Array<[string, Expression]> {
  const shapes = unitShapes.get(unit);
  if (shapes === undefined) return [];
  return [...shapes.defaults].filter(
    ([, value]) => value.kind === "ArrayLiteralExpression",
  );
}

/** The types applyTypeDefaults found for each unit, for its test files. */
const unitShapes = new WeakMap<CompilationUnit, TypeShapes>();

/** completePartialInitializers for one declaration of a test file of `unit`. */
export function completeTestInitializer(
  decl: VarDeclaration,
  unit: CompilationUnit,
  inlineTypes: readonly TypeDeclaration[] = [],
): void {
  const known = unitShapes.get(unit);
  const value = decl.initialValue;
  if (
    known === undefined ||
    value?.kind !== "ArrayLiteralExpression" ||
    (decl.type.referenceKind ?? "none") !== "none"
  ) {
    return;
  }
  const shapes = withInlineArrays(known, inlineTypes);
  const shape = declArrayShape(decl, shapes);
  if (shape !== undefined) completePartial(value, shape, shapes, 0, true);
}

/** What the pass knows about the unit's types. */
interface TypeShapes {
  defaults: Map<string, Expression>;
  aliasTargets: Map<string, string>;
  /** Named ARRAY types: element count per dimension (undefined when not literal) and element type. */
  arrays: Map<string, ArrayShape>;
  /** Lower bound of each subrange TYPE with an integer-literal bound. */
  subrangeLows: Map<string, Expression>;
  libraryMember?: LibraryMember;
}

export interface ArrayShape {
  dims: Array<number | undefined>;
  element: string;
}

/** The shape of an ARRAY type's definition; undefined for an ARRAY[*] or elements that are addresses. */
function definedArrayShape(def: ArrayDefinition): ArrayShape | undefined {
  if (
    def.elementType.referenceKind !== "none" ||
    def.dimensions.some((d) => d.isVariableLength)
  ) {
    return undefined;
  }
  return {
    dims: def.dimensions.map((d) => literalBounds(d.start, d.end)),
    element: def.elementType.name.toUpperCase(),
  };
}

/** `shapes` with the ARRAY types a test file declares inline. */
function withInlineArrays(
  shapes: TypeShapes,
  inlineTypes: readonly TypeDeclaration[],
): TypeShapes {
  if (inlineTypes.length === 0) return shapes;
  const arrays = new Map(shapes.arrays);
  for (const { name, definition } of inlineTypes) {
    if (definition.kind !== "ArrayDefinition") continue;
    const shape = definedArrayShape(definition);
    if (shape !== undefined) arrays.set(name.toUpperCase(), shape);
  }
  return { ...shapes, arrays };
}

/** Element count of a dimension whose bounds are integer literals. */
function literalBounds(
  start: Expression | undefined,
  end: Expression | undefined,
): number | undefined {
  const lo = start ? integerLiteralValue(start) : undefined;
  const hi = end ? integerLiteralValue(end) : undefined;
  return lo !== undefined && hi !== undefined && hi >= lo
    ? hi - lo + 1
    : undefined;
}

/**
 * A subrange's lower bound as an integer literal: the bound itself when it is
 * one, else the literal of its value when it is a constant expression of
 * literals (`1 + 1`). Undefined for any other bound.
 */
function subrangeLowExpression(bound: Expression): Expression | undefined {
  if (integerLiteralValue(bound) !== undefined) return bound;
  const value =
    exactIntegerValue(bound) ?? untypedIntegerConstant(bound)?.value;
  if (value === undefined) return undefined;
  const digits = (value < 0n ? -value : value).toString();
  const literal: Expression = {
    kind: "LiteralExpression",
    sourceSpan: bound.sourceSpan,
    literalType: "INT",
    value: Number(digits),
    rawValue: digits,
  };
  return value < 0n
    ? {
        kind: "UnaryExpression",
        sourceSpan: bound.sourceSpan,
        operator: "-",
        operand: literal,
      }
    : literal;
}

/** Value of an integer literal, optionally negated. */
function integerLiteralValue(e: Expression): number | undefined {
  if (e.kind === "LiteralExpression" && e.literalType === "INT") {
    return typeof e.value === "number" ? e.value : undefined;
  }
  if (e.kind === "UnaryExpression" && e.operator === "-") {
    const v = integerLiteralValue(e.operand);
    return v === undefined ? undefined : -v;
  }
  return undefined;
}

/** The named ARRAY type `typeName` resolves to through aliases, if any. */
function namedArrayShape(
  typeName: string,
  shapes: TypeShapes,
): ArrayShape | undefined {
  let current = typeName.toUpperCase();
  for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth++) {
    const arr = shapes.arrays.get(current);
    if (arr !== undefined) return arr;
    const target = shapes.aliasTargets.get(current);
    if (target === undefined || target === current) return undefined;
    current = target;
  }
  return undefined;
}

/** The array shape of a declaration: inline `ARRAY[..] OF T` or a named ARRAY type. */
function declArrayShape(
  decl: VarDeclaration,
  shapes: TypeShapes,
): ArrayShape | undefined {
  return typeArrayShape(decl.type, shapes);
}

/** The array shape of a type: inline `ARRAY[..] OF T` or a named ARRAY type without a default of its own. */
function typeArrayShape(
  t: TypeReference,
  shapes: TypeShapes,
): ArrayShape | undefined {
  if (t.arrayDimensions !== undefined) {
    if (
      t.elementTypeName === undefined ||
      t.elementReferenceChain !== undefined
    ) {
      return undefined;
    }
    return {
      dims: t.arrayDimensions.map((d) =>
        d.end >= d.start - 1 ? d.end - d.start + 1 : undefined,
      ),
      element: t.elementTypeName.toUpperCase(),
    };
  }
  // A named ARRAY type with its own default keeps that default
  if (resolveDefault(t.name, shapes.defaults, shapes.aliasTargets)) {
    return undefined;
  }
  return namedArrayShape(t.name, shapes);
}

/**
 * The value every element of a `typeName` starts at: its TYPE default, the
 * default fill of a named ARRAY type, or a subrange's lower bound (IEC
 * 61131-3 Table 11). Undefined when it is the base type's zero.
 */
function elementDefault(
  typeName: string,
  shapes: TypeShapes,
  span: VarDeclaration["sourceSpan"],
  depth = 0,
): Expression | undefined {
  const own = resolveDefault(typeName, shapes.defaults, shapes.aliasTargets);
  if (own !== undefined) return own;
  const arr = namedArrayShape(typeName, shapes);
  if (arr !== undefined) {
    return depth < MAX_ALIAS_DEPTH
      ? arrayFill(arr, shapes, span, depth + 1)
      : undefined;
  }
  return subrangeLow(typeName, shapes);
}

/** `typeName` is a subrange (through aliases) whose lower bound is 0. */
function subrangeStartsAtZero(typeName: string, shapes: TypeShapes): boolean {
  let current = typeName.toUpperCase();
  const seen = new Set<string>();
  while (!seen.has(current)) {
    seen.add(current);
    const low = shapes.subrangeLows.get(current);
    if (low !== undefined) return integerLiteralValue(low) === 0;
    const target = shapes.aliasTargets.get(current);
    if (target === undefined || target === current) return false;
    current = target;
  }
  return false;
}

/** The lower bound of the subrange `typeName` is (through aliases); undefined for 0 or another type. */
function subrangeLow(
  typeName: string,
  shapes: TypeShapes,
): Expression | undefined {
  let current = typeName.toUpperCase();
  for (let d = 0; d < MAX_ALIAS_DEPTH; d++) {
    const low = shapes.subrangeLows.get(current);
    if (low !== undefined) {
      return integerLiteralValue(low) === 0 ? undefined : low;
    }
    const target = shapes.aliasTargets.get(current);
    if (target === undefined || target === current) return undefined;
    current = target;
  }
  return undefined;
}

/**
 * `{fill}`: every element of an array of `shape` at its element default.
 * Undefined when the element has none.
 */
function arrayFill(
  shape: ArrayShape,
  shapes: TypeShapes,
  span: VarDeclaration["sourceSpan"],
  depth = 0,
): ArrayLiteralExpression | undefined {
  const element = elementDefault(shape.element, shapes, span, depth);
  if (element === undefined) return undefined;
  return {
    kind: "ArrayLiteralExpression",
    sourceSpan: span,
    elements: [element],
    fill: true,
    ...(shape.dims.length > 3 ? { nestedRank: shape.dims.length } : {}),
    ...(element.kind === "ArrayLiteralExpression"
      ? { elementsAreArrays: true as const }
      : {}),
  };
}

/**
 * Give an explicit initializer of an array of `shape` the element default for
 * every element it does not name: a flat or row-nested list over elements of
 * a type with a default, and the lists of an ARRAY whose elements are arrays.
 * Changes the literal in place: a row-nested list is flattened row by row.
 */
function completePartial(
  lit: ArrayLiteralExpression,
  shape: ArrayShape,
  shapes: TypeShapes,
  depth = 0,
  /** The declaration's own list: only it may be classified by its depth. */
  whole = false,
): void {
  if (
    lit.fill === true ||
    lit.fillRest !== undefined ||
    lit.elements.length === 0 ||
    depth > MAX_ALIAS_DEPTH
  ) {
    return;
  }
  const element = elementDefault(shape.element, shapes, lit.sourceSpan, depth);
  const inner = namedArrayShape(shape.element, shapes);
  const rank = shape.dims.length;
  // A test initializer analyzed without the source AST has no classified
  // list: one nested as deep as the whole array is written by row
  const byRow =
    lit.listForm === "rows" ||
    (whole &&
      namedArrayDepth(shape.element, shapes) === 0 &&
      listDepth(lit) === rank);
  const rows = rank > 1 && byRow ? rank - 1 : 0;
  if (inner !== undefined) {
    // ARRAY OF <array type>: each list of a row, or of the whole, is one element array
    const complete = (list: ArrayLiteralExpression, above: number): void => {
      for (const e of list.elements) {
        if (e.kind !== "ArrayLiteralExpression") continue;
        if (above > 0) complete(e, above - 1);
        else completePartial(e, inner, shapes, depth + 1);
      }
    };
    complete(lit, rows);
  }
  if (element === undefined) return;
  if (rows > 0) {
    // Row-nested `[[1], [2, 3]]`: each row padded to its length, then flat
    const out = flattenRows(lit, shape.dims, element);
    if (out === undefined) return;
    writtenRows.set(lit, lit.elements);
    if (rank > 3) lit.nestedRank = rank;
    lit.elements = out;
    lit.listForm = "flat";
    if (inner !== undefined) lit.elementsAreArrays = true;
  }
  lit.fillRest = element;
}

/**
 * The values of a row-nested list in storage order, every short row or plane
 * padded with `pad`. Undefined when a row is too long, is no list or has a
 * length that is not known.
 */
function flattenRows(
  lit: ArrayLiteralExpression,
  dims: ReadonlyArray<number | undefined>,
  pad: Expression,
): Expression[] | undefined {
  if (lit.fill === true || lit.fillRest !== undefined) return undefined;
  const length = dims[0];
  if (length === undefined || lit.elements.length > length) return undefined;
  if (dims.length === 1) return [...lit.elements];
  const rowSize = dims
    .slice(1)
    .reduce<
      number | undefined
    >((n, d) => (n === undefined || d === undefined ? undefined : n * d), 1);
  if (rowSize === undefined) return undefined;
  const out: Expression[] = [];
  for (const row of lit.elements) {
    if (row.kind !== "ArrayLiteralExpression") return undefined;
    const values = flattenRows(row, dims.slice(1), pad);
    if (values === undefined) return undefined;
    out.push(...values);
    for (let i = values.length; i < rowSize; i++) out.push(pad);
  }
  return out;
}

/**
 * The TYPE-level default of `typeName` (through aliases) in `unit`, for a
 * storage no declaration carries, such as a FUNCTION or METHOD result.
 */
export function typeDefaultOf(
  unit: CompilationUnit,
  typeName: string,
): Expression | undefined {
  const library = libraryDefaultsOf.get(unit);
  let current = typeName.toUpperCase();
  for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth++) {
    // A library type's default, unless this unit declares a type of that name
    const td = typeNamed(unit, current);
    const own =
      td !== undefined ? td.defaultValue : library?.defaults.get(current);
    if (own !== undefined) return own;
    const target =
      td === undefined
        ? library?.aliasTargets.get(current)
        : td.definition.kind === "TypeReference"
          ? td.definition.name.toUpperCase()
          : undefined;
    if (target === undefined || target === current) return undefined;
    current = target;
  }
  return undefined;
}

/** The library type defaults applyTypeDefaults was given for each unit. */
const libraryDefaultsOf = new WeakMap<
  CompilationUnit,
  {
    defaults: ReadonlyMap<string, Expression>;
    aliasTargets: ReadonlyMap<string, string>;
  }
>();

/**
 * Find the default for `typeName`, following alias chains until one is found.
 */
function resolveDefault(
  typeName: string,
  defaults: Map<string, Expression>,
  aliasTargets: Map<string, string>,
): Expression | undefined {
  let current = typeName.toUpperCase();
  for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth++) {
    const own = defaults.get(current);
    if (own !== undefined) return own;
    const target = aliasTargets.get(current);
    if (target === undefined || target === current) return undefined;
    current = target;
  }
  return undefined;
}
