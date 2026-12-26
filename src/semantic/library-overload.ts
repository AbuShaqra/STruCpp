// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A library FUNCTION named like a standard function is called instead of the
 * standard one when the call's arguments fit its signature, as a FUNCTION of
 * the sources is. One of a library that overloads the standard functions
 * (OSCAT's `ROUND(IN, N)`), or of an older archive, is called when they fit
 * only its signature: a call that fits the standard function keeps it, unless
 * it is qualified by the library's namespace (`NS.ROUND(...)`). One of a
 * dialect's own standard library is always called instead.
 */
import type {
  FunctionCallExpression,
  FunctionDeclaration,
} from "../frontend/ast.js";
import { stripEnEno } from "../ast-utils.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import type { FunctionSymbol, SymbolTables } from "./symbol-table.js";
import type {
  StdFunctionDescriptor,
  StdFunctionRegistry,
} from "./std-function-registry.js";

/** Whether `names` and `positional` arguments bind to these parameters. */
function fits(
  paramNames: readonly string[],
  required: number,
  positional: number,
  names: readonly string[],
): boolean {
  const known = new Set(paramNames.map((n) => n.toUpperCase()));
  if (names.some((n) => !known.has(n))) return false;
  const total = positional + names.length;
  return total <= paramNames.length && total >= required;
}

/** The number of `expr`'s positional arguments and its named ones' names, EN and ENO left out. */
function argumentShape(expr: FunctionCallExpression): {
  positional: number;
  names: string[];
} {
  const args = stripEnEno(expr.arguments);
  const names = args
    .filter((a) => a.name !== undefined)
    .map((a) => a.name!.toUpperCase());
  return { positional: args.length - names.length, names };
}

/** Whether the arguments of `expr` bind to the parameters `fn` declares, by number and name. */
export function fitsDeclaredFunction(
  expr: FunctionCallExpression,
  fn: FunctionDeclaration,
): boolean {
  const names: string[] = [];
  let required = 0;
  for (const block of fn.varBlocks) {
    const isInput = block.blockType === "VAR_INPUT";
    const isInOut = block.blockType === "VAR_IN_OUT";
    if (!isInput && !isInOut && block.blockType !== "VAR_OUTPUT") continue;
    for (const decl of block.declarations) {
      names.push(...decl.names);
      if (isInOut || (isInput && decl.initialValue === undefined)) {
        required += decl.names.length;
      }
    }
  }
  const shape = argumentShape(expr);
  return fits(names, required, shape.positional, shape.names);
}

/** Whether the arguments of `expr` bind to the standard function `desc`. */
function standardFits(
  expr: FunctionCallExpression,
  desc: StdFunctionDescriptor,
): boolean {
  const { positional, names } = argumentShape(expr);
  const stdNames = desc.params.map((p) => p.name.toUpperCase());
  return desc.isVariadic
    ? positional + names.length >= (desc.minArgs ?? desc.params.length) &&
        names.every((n) => /^IN\d+$/.test(n) || stdNames.includes(n))
    : fits(stdNames, stdNames.length, positional, names);
}

/**
 * The library whose FUNCTION a qualified call `NS.LIMIT(1, 2, 3)` names while
 * the standard function of the name takes the same arguments: both have one
 * C++ name, and the call would run the standard function.
 */
export function standardOverQualified(
  expr: FunctionCallExpression,
  symbolTables: SymbolTables,
  stdRegistry: StdFunctionRegistry | undefined,
): string | undefined {
  const library = expr.namespaceLibrary;
  if (library === undefined || library === STD_FUNCTIONS_LIBRARY) {
    return undefined;
  }
  const desc = stdRegistry?.lookup(expr.functionName.toUpperCase());
  return desc !== undefined &&
    symbolTables
      .libraryFunctionsNamed(expr.functionName.toUpperCase())
      .some((fn) => fn.libraryName === library && fn.cppName === undefined) &&
    standardFits(expr, desc)
    ? library
    : undefined;
}

/**
 * The library FUNCTION a call of a standard function's name resolves to, or
 * undefined when the standard function is called (or no library one exists).
 * The caller has already ruled out a variable, an FB instance, a method and a
 * user FUNCTION of the name.
 */
export function libraryOverloadFor(
  expr: FunctionCallExpression,
  symbolTables: SymbolTables,
  stdRegistry: StdFunctionRegistry | undefined,
): FunctionSymbol | undefined {
  if (!stdRegistry || expr.instance || expr.functionName.includes(".")) {
    return undefined;
  }
  const upper = expr.functionName.toUpperCase();
  const desc = stdRegistry.lookup(upper);
  if (!desc && !stdRegistry.resolveConversion(upper)) return undefined;
  // A user FUNCTION of the name replaces every library one.
  if (
    symbolTables.lookupFunction(upper) !== undefined &&
    !symbolTables.globalScope.definedByLibrary(upper)
  ) {
    return undefined;
  }
  const candidates = symbolTables
    .libraryFunctionsNamed(upper)
    .filter((fn) => fn.libraryName !== STD_FUNCTIONS_LIBRARY);
  if (candidates.length === 0) return undefined;
  if (expr.namespaceLibrary !== undefined) {
    const named = expr.namespaceLibrary.toUpperCase();
    const own = candidates.find(
      (fn) => fn.libraryName?.toUpperCase() === named,
    );
    if (own !== undefined) return own;
  }

  const { positional, names } = argumentShape(expr);
  const takesCall = (fn: FunctionSymbol): boolean => {
    const required = fn.parameters.filter(
      (p) => p.isInOut || (p.isInput && p.initialValue === undefined),
    ).length;
    return fits(
      fn.parameters.map((p) => p.name),
      required,
      positional,
      names,
    );
  };
  const replacing = candidates.find(
    (fn) =>
      fn.ofDialect === true || (fn.replacesStandard === true && takesCall(fn)),
  );
  if (replacing !== undefined) return replacing;
  return desc === undefined || standardFits(expr, desc)
    ? undefined
    : candidates.find(takesCall);
}
