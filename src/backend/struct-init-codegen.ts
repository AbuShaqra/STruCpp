// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Structure Initializer Code Generation
 *
 * Lowers IEC 61131-3 `structure_initialization` (Annex B.1.4.3) to C++14.
 *
 *   p : Point := (y := 2.0, x := 1.0);
 *
 *   strucpp::iec_struct_init<POINT>([](auto& v0) { v0.Y = 2.0; v0.X = 1.0; })
 *
 * Elements may be written in any order and may be omitted (an omitted element
 * keeps the default from its own declaration), which rules out a plain braced
 * aggregate initializer — C++14 has no designated initializers. The runtime
 * helper default-constructs the value and the lambda overwrites exactly the
 * elements the initializer names.
 *
 * Nested levels take their type from the member being assigned
 * (`decltype(v0.INNER)`) rather than from resolved metadata, so this works
 * unchanged for library types and inline array members.
 *
 * Shared by `codegen.ts` (variable declarations) and `type-codegen.ts` (STRUCT
 * element defaults) through the {@link StructInitEmitter} hooks, so there is one
 * lowering for structure initializers regardless of where they appear.
 */

import type {
  ArrayLiteralExpression,
  Expression,
  ReferenceKind,
  StructInitializerExpression,
} from "../frontend/ast.js";

/** The declared array type shape an initializer is generated from, when known. */
export interface ArrayInitTypeInfo {
  name: string;
  referenceKind?: string;
  referenceChain?: readonly string[];
  arrayDimensions?: readonly unknown[];
  elementTypeName?: string;
  elementReferenceChain?: readonly ReferenceKind[];
}

/** Where in a declaration an initializer value sits, for element reference detection. */
export interface StructInitContext {
  ownerTypeName?: string;
  fieldName?: string;
  declaredType?: ArrayInitTypeInfo;
}

/**
 * Host-supplied hooks. `codegen.ts` wires these to its full type resolution;
 * `type-codegen.ts`, which has no AST, supplies only what it knows.
 */
export interface StructInitEmitter {
  /** Emit C++ for a value that is neither a structure initializer nor an array literal; `stTypeName` is its target's ST type, when known. */
  emitValue(value: Expression, stTypeName?: string): string;

  /** `code` of an ARRAY element `value`, read through where a call returns a REFERENCE TO. */
  emitListElement?(value: Expression, code: string): string;
  /**
   * C++ member name for `fieldName` on structure/FB type `ownerTypeName`,
   * including the `_` collision mangle generated members may carry.
   */
  memberName(fieldName: string, ownerTypeName: string | undefined): string;
  /** The PROPERTY `fieldName` of block `ownerTypeName`, as declared; undefined when it names none. */
  propertyName?(
    fieldName: string,
    ownerTypeName: string | undefined,
  ): string | undefined;
  /** Whether the PROPERTYs in `expr` are set later, after the instance's FB_init (propertySetsAfter). */
  setsPropertiesLater?(expr: StructInitializerExpression): boolean;
  /** The declared type of that PROPERTY, when known. */
  propertyType?(
    fieldName: string,
    ownerTypeName: string | undefined,
  ): ArrayInitTypeInfo | undefined;
  /** Whether that PROPERTY is a REFERENCE TO, whose SET takes a reference. */
  propertyIsReference?(
    fieldName: string,
    ownerTypeName: string | undefined,
  ): boolean;
  /** ST type name of `fieldName` on `ownerTypeName`, when resolvable. */
  fieldTypeName(
    fieldName: string,
    ownerTypeName: string | undefined,
  ): string | undefined;
  /** ST element type of the array type `typeName`, when resolvable. */
  arrayElementTypeName(typeName: string | undefined): string | undefined;
  /** C++ type of a composite ST type `typeName` whose element type is not directly known. */
  typeCppName?(typeName: string): string | undefined;
  /** The variable `REF(x)` binds a reference to (`REF(p^)`: what p points to); absent, emitValue. */
  emitBindTarget?(operand: Expression): string;
  /** A binding of a shared global, when `REF(x)` names one; undefined keeps the plain bind. */
  bindSharedReference?(
    member: string,
    operand: Expression,
    ownerTypeName: string | undefined,
    fieldName: string,
  ): string | undefined;
  /** True when `fieldName` of `ownerTypeName` is a REFERENCE TO; absent, none is. */
  fieldIsReference?(
    fieldName: string,
    ownerTypeName: string | undefined,
  ): boolean;
  /** True when an array type's elements are REFERENCE TO (or an alias of one). */
  arrayElementIsReference?(
    typeName: string | undefined,
    ownerTypeName?: string,
    fieldName?: string,
    declaredType?: ArrayInitTypeInfo,
  ): boolean;
  /** Emit a `REF(x)` element of an ARRAY OF REFERENCE TO; undefined leaves emitValue. */
  emitArrayReference?(
    value: Expression,
    elementCppType: string | undefined,
  ): string | undefined;
  /** True when an array type's elements are interface type (IEC_ITF). */
  arrayElementIsInterface?(
    typeName: string | undefined,
    ownerTypeName?: string,
    fieldName?: string,
    declaredType?: ArrayInitTypeInfo,
  ): boolean;
  /** Emit an interface element (FB instance, interface variable or NULL); undefined leaves emitValue. */
  emitArrayInterface?(
    value: Expression,
    elementCppType: string | undefined,
  ): string | undefined;
}

/**
 * Emit C++ for a declaration initialiser.
 *
 * `cppTypeExpr` is a C++ type expression for the value being initialised — a
 * type name at the top level, a `decltype(...)` further down. It is only needed
 * for structure initializers; scalar and array-of-scalar initialisers ignore it.
 * `stTypeName` is the corresponding ST type name, used to resolve element names
 * and nested element types.
 */
export function generateInitializerValue(
  value: Expression,
  cppTypeExpr: string | undefined,
  stTypeName: string | undefined,
  emitter: StructInitEmitter,
  depth = 0,
  context?: StructInitContext,
): string {
  // A folded array/struct constant (`:= CONST_ARRAY`) arrives parenthesized.
  if (
    value.kind === "ParenthesizedExpression" &&
    (value.expression.kind === "ArrayLiteralExpression" ||
      value.expression.kind === "StructInitializerExpression" ||
      value.expression.kind === "ParenthesizedExpression")
  ) {
    return generateInitializerValue(
      value.expression,
      cppTypeExpr,
      stTypeName,
      emitter,
      depth,
      context,
    );
  }
  if (value.kind === "StructInitializerExpression") {
    return generateStructInitializer(
      value,
      cppTypeExpr,
      stTypeName,
      emitter,
      depth,
      context,
    );
  }

  if (value.kind === "ArrayLiteralExpression") {
    if (
      cppTypeExpr !== undefined &&
      cppTypeExpr !== "" &&
      runsSetter(value, stTypeName, emitter)
    ) {
      const body = arrayInPlace(
        value,
        `v${depth}`,
        stTypeName,
        emitter,
        depth,
        context,
      );
      return `strucpp::iec_struct_init<${cppTypeExpr}>([](auto& v${depth}) { ${body} })`;
    }
    // `typename <array type>::element_type` names the element type of every
    // Array1D/2D/3D, so an array of STRUCTs needs no metadata lookup.
    //
    // A nested list keeps the outer element type rather than descending again:
    // for a multi-dimensional array the inner lists are rows of the *same*
    // element type (the container's nested initializer-list constructor fills
    // row by row), and where the inner elements really are a further array the
    // type is unused because they lower as scalars. Descending twice produced
    // `typename typename …::element_type::element_type`, which is not even valid
    // C++.
    const rows = isArrayLiteralOf(value) && value.elementsAreArrays !== true;
    const elementStType = rows
      ? stTypeName
      : emitter.arrayElementTypeName(stTypeName);
    const leafCppName =
      rows || elementStType === undefined
        ? undefined
        : emitter.typeCppName?.(elementStType);
    // A member or local may have the type's name
    const leafCppType =
      leafCppName !== undefined && /^\w+$/.test(leafCppName)
        ? `::strucpp::${leafCppName}`
        : leafCppName;
    // The rows of four dimensions or more are arrays of their own in C++
    const nested = value.nestedRank;
    const typedRows = rows && nested !== undefined;
    const elementCppType = typedRows
      ? arrayElementCppType(cppTypeExpr)
      : rows
        ? cppTypeExpr
        : (leafCppType ?? arrayElementCppType(cppTypeExpr, nested));
    const referenceElement =
      !rows &&
      emitter.arrayElementIsReference?.(
        stTypeName,
        context?.ownerTypeName,
        context?.fieldName,
        context?.declaredType,
      ) === true;
    const interfaceElement =
      !rows &&
      emitter.arrayElementIsInterface?.(
        stTypeName,
        context?.ownerTypeName,
        context?.fieldName,
        context?.declaredType,
      ) === true;
    const elements = value.elements.map((element) => {
      if (referenceElement) {
        const bound = emitter.emitArrayReference?.(element, elementCppType);
        if (bound !== undefined) return bound;
      }
      if (interfaceElement) {
        const wrapped = emitter.emitArrayInterface?.(element, elementCppType);
        if (wrapped !== undefined) return wrapped;
      }
      const code = generateInitializerValue(
        element,
        elementCppType,
        elementStType,
        emitter,
        depth,
        context,
      );
      return emitter.emitListElement?.(element, code) ?? code;
    });
    // One value for every element (an ARRAY of a type with a default)
    if (value.fill === true && elements.length === 1) {
      const one = elements[0]!;
      return `{strucpp::iec_fill(${one.startsWith("{") ? asElementCpp(elementCppType, one) : one})}`;
    }
    // The given values, then the element type's default for the rest
    if (value.fillRest !== undefined) {
      const rest = generateInitializerValue(
        value.fillRest,
        elementCppType,
        elementStType,
        emitter,
        depth,
        context,
      );
      return headInitializerCpp(elementCppType, rest, elements);
    }
    // Each element array named by its type: a 2D or 3D container would take the lists for its rows
    if (value.elementsAreArrays === true || typedRows) {
      return `{${elements
        .map((e) => (e.startsWith("{") ? asElementCpp(elementCppType, e) : e))
        .join(", ")}}`;
    }
    // `{{v}, {w}}` could be a list of values built from braces: the rows are typed
    const leaf = arrayElementCppType(cppTypeExpr);
    if (leaf !== undefined && hasOneValueRow(value)) {
      return `{${elements.map((e) => `std::initializer_list<${leaf}>${e}`).join(", ")}}`;
    }
    return `{${elements.join(", ")}}`;
  }

  return emitter.emitValue(value, stTypeName);
}

/** True when `value` is a list of rows of which one holds a single value that is no literal. */
function hasOneValueRow(value: ArrayLiteralExpression): boolean {
  if (!isArrayLiteralOf(value) || value.elementsAreArrays === true) {
    return false;
  }
  const rows = value.elements as ArrayLiteralExpression[];
  return (
    rows.every((r) => !r.elements.some((e) => listOf(e) !== undefined)) &&
    rows.some(
      (r) =>
        r.elements.length === 1 &&
        r.elements[0]!.kind !== "LiteralExpression" &&
        r.elements[0]!.kind !== "UnaryExpression",
    )
  );
}

/** The array literal `value` is, parenthesized or not. */
function listOf(value: Expression): ArrayLiteralExpression | undefined {
  const v = withoutParens(value);
  return v.kind === "ArrayLiteralExpression" ? v : undefined;
}

/**
 * `{iec_head_value<E, N>{fill, {{e0, e1}}}}`: a partial initializer of an
 * ARRAY of a type with a default, each value converted to the element type
 * `E` here. Without `E` the given values alone (the rest value-initialised).
 */
export function headInitializerCpp(
  elementCppType: string | undefined,
  fill: string,
  elements: string[],
): string {
  if (elementCppType === undefined) return `{${elements.join(", ")}}`;
  const e = elementCppType;
  const head = elements.map((x) => asElementCpp(e, x)).join(", ");
  return `{strucpp::iec_head_value<${e}, ${elements.length}>{${asElementCpp(e, fill)}, {{${head}}}}}`;
}

/**
 * `x` as a value of the element type `e`: a cast for a scalar, a construction
 * for a braced list (an element that is itself an array). Unchanged without `e`.
 */
function asElementCpp(e: string | undefined, x: string): string {
  if (e === undefined) return x;
  return x.startsWith("{") ? `${e}(${x})` : `static_cast<${e}>(${x})`;
}

/**
 * True when an array initializer needs its target's C++ type: a fill or
 * rest value that is itself a list, or element lists that carry their own.
 */
export function needsTypedArrayInit(value: Expression): boolean {
  if (value.kind !== "ArrayLiteralExpression") return false;
  if (value.elementsAreArrays === true) return true;
  if (
    value.nestedRank !== undefined &&
    (value.fill === true ||
      value.fillRest !== undefined ||
      isArrayLiteralOf(value))
  ) {
    return true;
  }
  if (
    value.fill === true &&
    value.elements[0]?.kind === "ArrayLiteralExpression"
  ) {
    return true;
  }
  if (value.fillRest?.kind === "ArrayLiteralExpression") return true;
  if (hasOneValueRow(value)) return true;
  return value.elements.some(needsTypedArrayInit);
}

/** True when every element of an array literal is itself an array literal. */
function isArrayLiteralOf(value: Expression): boolean {
  return (
    value.kind === "ArrayLiteralExpression" &&
    value.elements.length > 0 &&
    value.elements.every((e) => e.kind === "ArrayLiteralExpression")
  );
}

/** `typename <array type>::element_type`, `levels` arrays down; undefined when the type is unknown. */
export function arrayElementCppType(
  cppTypeExpr: string | undefined,
  levels = 1,
): string | undefined {
  if (cppTypeExpr === undefined || cppTypeExpr === "") return undefined;
  const element = "::element_type".repeat(levels);
  // One `typename` covers a whole qualified name, so never add a second.
  return cppTypeExpr.startsWith("typename ")
    ? `${cppTypeExpr}${element}`
    : `typename ${cppTypeExpr}${element}`;
}

/**
 * Emit `strucpp::iec_struct_init<T>([](auto& vN) { … })` for one structure
 * initializer level.
 *
 * Without a usable `cppTypeExpr` there is no type to construct, so the
 * initializer degrades to value-initialisation rather than emitting code that
 * would not compile.
 */
function generateStructInitializer(
  expr: StructInitializerExpression,
  cppTypeExpr: string | undefined,
  stTypeName: string | undefined,
  emitter: StructInitEmitter,
  depth: number,
  _context?: StructInitContext,
): string {
  if (
    cppTypeExpr === undefined ||
    cppTypeExpr === "" ||
    expr.elements.length === 0
  ) {
    return "{}";
  }

  const body = structInPlace(expr, stTypeName, emitter, depth);
  return `strucpp::iec_struct_init<${cppTypeExpr}>([](auto& v${depth}) { ${body} })`;
}

/** The statement that sets the PROPERTYs of an instance's initial value on `target`; undefined without one. */
export function propertySetsAfter(
  expr: StructInitializerExpression,
  target: string,
  stTypeName: string,
  emitter: StructInitEmitter,
): string | undefined {
  const elements = expr.elements.filter(
    (e) => emitter.propertyName?.(e.name, stTypeName) !== undefined,
  );
  return elements.length === 0
    ? undefined
    : `[&](auto& v0) { ${structInPlace({ ...expr, elements }, stTypeName, emitter, 0)} }(${target});`;
}

/** The assignments of a structure initializer to the elements of `v<depth>`. */
function structInPlace(
  expr: StructInitializerExpression,
  stTypeName: string | undefined,
  emitter: StructInitEmitter,
  depth: number,
): string {
  const target = `v${depth}`;
  const assignments = expr.elements.map((element) => {
    const property = emitter.propertyName?.(element.name, stTypeName);
    if (property !== undefined) {
      if (emitter.setsPropertiesLater?.(expr) === true) return "";
      const setter = `set_${property}`;
      const type = emitter.propertyType?.(element.name, stTypeName);
      const parameter = `typename strucpp::setter_parameter<decltype(&std::remove_reference_t<decltype(${target})>::${setter})>::type`;
      if (
        element.value.kind === "VariableExpression" &&
        emitter.propertyIsReference?.(element.name, stTypeName) === true
      ) {
        const bound =
          emitter.emitBindTarget?.(element.value) ??
          emitter.emitValue(element.value);
        const tmp = `__pi${depth}`;
        return `{ ${parameter} ${tmp}; ${tmp}.bind(${bound}); ${target}.${setter}(${tmp}); }`;
      }
      const value = generateInitializerValue(
        element.value,
        parameter,
        type?.name,
        emitter,
        depth + 1,
        type === undefined ? undefined : { declaredType: type },
      );
      return `${target}.${setter}(${value});`;
    }
    const member = `${target}.${emitter.memberName(element.name, stTypeName)}`;
    // A REFERENCE TO element given REF(x) is bound to x (NULL leaves it unbound)
    if (emitter.fieldIsReference?.(element.name, stTypeName) === true) {
      const value = element.value;
      // The exact target type: never a converted temporary or a constant
      if (value.kind === "RefExpression") {
        const shared = emitter.bindSharedReference?.(
          member,
          value.operand,
          stTypeName,
          element.name,
        );
        if (shared !== undefined) return shared;
        const target =
          emitter.emitBindTarget?.(value.operand) ??
          emitter.emitValue(value.operand);
        return `${member}.bind(static_cast<typename decltype(${member})::target_type&>(${target}));`;
      }
      if (value.kind === "LiteralExpression" && value.literalType === "NULL") {
        return `(void)${member};`;
      }
    }
    const memberStType = emitter.fieldTypeName(element.name, stTypeName);
    const context: StructInitContext = {
      ...(stTypeName !== undefined ? { ownerTypeName: stTypeName } : {}),
      fieldName: element.name,
    };
    // Onto the member as built: what the initializer leaves out keeps the member's own default
    if (element.value.kind === "StructInitializerExpression") {
      const body = structInPlace(
        element.value,
        memberStType,
        emitter,
        depth + 1,
      );
      return `[](auto& v${depth + 1}) { ${body} }(${member});`;
    }
    if (runsSetter(element.value, memberStType, emitter)) {
      return valueInPlace(
        element.value,
        member,
        memberStType,
        emitter,
        depth + 1,
        context,
      );
    }
    const rhs = generateInitializerValue(
      element.value,
      `decltype(${member})`,
      memberStType,
      emitter,
      depth + 1,
      context,
    );
    return `${member} = ${rhs};`;
  });
  return assignments.filter((a) => a !== "").join(" ");
}

/** `value` without its enclosing parentheses. */
export function withoutParens(value: Expression): Expression {
  let e = value;
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  return e;
}

/** True when initializing with `value` calls the SET of a PROPERTY. */
function runsSetter(
  value: Expression,
  stTypeName: string | undefined,
  emitter: StructInitEmitter,
): boolean {
  const v = withoutParens(value);
  if (v.kind === "StructInitializerExpression") {
    return v.elements.some(
      (e) =>
        emitter.propertyName?.(e.name, stTypeName) !== undefined ||
        runsSetter(e.value, emitter.fieldTypeName(e.name, stTypeName), emitter),
    );
  }
  if (v.kind !== "ArrayLiteralExpression") return false;
  const elementType =
    isArrayLiteralOf(v) && v.elementsAreArrays !== true
      ? stTypeName
      : emitter.arrayElementTypeName(stTypeName);
  return [
    ...v.elements,
    ...(v.fillRest !== undefined ? [v.fillRest] : []),
  ].some((e) => runsSetter(e, elementType, emitter));
}

/**
 * A statement initializing `target` where it stands: a SET may keep the
 * address of its block, which a copied value would leave dangling.
 */
function valueInPlace(
  value: Expression,
  target: string,
  stTypeName: string | undefined,
  emitter: StructInitEmitter,
  depth: number,
  context: StructInitContext | undefined,
): string {
  const v = withoutParens(value);
  if (v.kind === "StructInitializerExpression") {
    const body = structInPlace(v, stTypeName, emitter, depth);
    return `strucpp::iec_init_at(${target}, [](auto& v${depth}) { ${body} });`;
  }
  if (v.kind === "ArrayLiteralExpression") {
    const body = arrayInPlace(
      v,
      `v${depth}`,
      stTypeName,
      emitter,
      depth,
      context,
    );
    return `strucpp::iec_init_at(${target}, [](auto& v${depth}) { ${body} });`;
  }
  const cpp = generateInitializerValue(
    v,
    `std::remove_reference_t<decltype(${target})>`,
    stTypeName,
    emitter,
    depth,
    context,
  );
  return `${target} = ${cpp};`;
}

/** The assignments of an array literal to the elements of the array `target`. */
function arrayInPlace(
  value: ArrayLiteralExpression,
  target: string,
  stTypeName: string | undefined,
  emitter: StructInitEmitter,
  depth: number,
  context: StructInitContext | undefined,
): string {
  const statements: string[] = [];
  const visit = (
    literal: ArrayLiteralExpression,
    path: readonly number[],
  ): void => {
    const rows =
      isArrayLiteralOf(literal) && literal.elementsAreArrays !== true;
    const elementType = emitter.arrayElementTypeName(stTypeName);
    // Four dimensions or more given flat: numbered through the nested arrays
    const nested = path.length === 0 && !rows ? literal.nestedRank : undefined;
    const each = (from: number, e: Expression, to?: number): string => {
      const setter = `[](auto& v${depth + 1}) { ${valueInPlace(e, `v${depth + 1}`, elementType, emitter, depth + 2, context)} }`;
      return nested === undefined
        ? `strucpp::iec_each_from(${target}, ${from}, ${setter});`
        : `strucpp::iec_each_nested<${nested}>(${target}, ${from}, ${to ?? "static_cast<size_t>(-1)"}, ${setter});`;
    };
    if (literal.fill === true && literal.elements.length === 1) {
      statements.push(each(0, literal.elements[0]!));
      return;
    }
    literal.elements.forEach((e, i) => {
      const row = withoutParens(e);
      if (rows && row.kind === "ArrayLiteralExpression") {
        visit(row, [...path, i]);
        return;
      }
      if (nested !== undefined) {
        statements.push(each(i, e, i + 1));
        return;
      }
      const slot = `strucpp::iec_array_at(${target}, ${[...path, i].join(", ")})`;
      statements.push(
        valueInPlace(e, slot, elementType, emitter, depth + 1, context),
      );
    });
    if (literal.fillRest !== undefined) {
      statements.push(each(literal.elements.length, literal.fillRest));
    }
  };
  visit(value, []);
  return statements.join(" ");
}

/**
 * True when `value` needs {@link generateInitializerValue} rather than the plain
 * expression path — i.e. it is (or contains) a structure initializer, whose
 * lowering needs the target's C++ type.
 */
export function isStructInitializerValue(value: Expression): boolean {
  if (value.kind === "StructInitializerExpression") return true;
  if (value.kind === "ArrayLiteralExpression") {
    return value.elements.some(isStructInitializerValue);
  }
  return false;
}
