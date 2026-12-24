// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The conversions IEC 61131-3 Table 24 defines as a copy of the bits: REAL
 * with DWORD, LREAL with LWORD. Without the feature bit_conversions_by_value each
 * call that may be one is marked `copiesBits`; an unmarked call converts by
 * value. An archive writes a marked call as `REAL_TO_DWORD__BITS(x)`, so a
 * default keeps the meaning it has in its library.
 */
import type {
  ASTNode,
  Expression,
  FunctionCallExpression,
} from "../frontend/ast.js";
import type { TestFile } from "../testing/test-model.js";
import { walkAST } from "../ast-utils.js";

const PARTNER: Readonly<Record<string, string>> = {
  REAL: "DWORD",
  DWORD: "REAL",
  LREAL: "LWORD",
  LWORD: "LREAL",
};

const SUFFIX = "__BITS";
const NAME = /^(?:(L?REAL|[DL]WORD)_)?TO_(L?REAL|[DL]WORD)$/;

/** The source type `call` names (none for `TO_DWORD`) and its target, where it may copy the bits. */
function conversionNamed(
  name: string,
): { from: string | undefined; to: string } | undefined {
  const match = NAME.exec(name.toUpperCase());
  const to = match?.[2];
  const from = match?.[1];
  return to === undefined || (from !== undefined && PARTNER[from] !== to)
    ? undefined
    : { from, to };
}

/** The calls in `value`, an object of the AST. */
function* callsIn(value: unknown): Generator<FunctionCallExpression> {
  if (typeof value !== "object" || value === null) return;
  if ("kind" in value && value.kind === "FunctionCallExpression") {
    yield value as FunctionCallExpression;
  }
  for (const [key, inner] of Object.entries(value)) {
    if (key !== "sourceSpan") yield* callsIn(inner);
  }
}

/** Run `visit` on each call under `root`, those of a type's bounds and lengths included, which walkAST passes by. */
function forEachCall(
  root: ASTNode,
  visit: (call: FunctionCallExpression) => void,
): void {
  walkAST(root, (node) => {
    if (node.kind === "FunctionCallExpression") {
      visit(node as FunctionCallExpression);
    } else if (node.kind === "TypeReference") {
      for (const call of callsIn(node)) visit(call);
    }
  });
}

/** Mark each call under `roots` that copies the bits when its argument has the other type. */
export function markBitConversions(roots: Iterable<ASTNode | undefined>): void {
  for (const root of roots) {
    if (root === undefined) continue;
    forEachCall(root, (call) => {
      if (
        call.instance === undefined &&
        conversionNamed(call.functionName) !== undefined
      ) {
        call.copiesBits = true;
      }
    });
  }
}

/** {@link markBitConversions} of the parts of a test file. */
export function markTestFileBitConversions(testFile: TestFile): void {
  markBitConversions([
    ...(testFile.setup?.varBlocks ?? []),
    ...(testFile.setup?.body ?? []),
    ...(testFile.teardown?.body ?? []),
    ...testFile.testCases.flatMap((t) => [...t.varBlocks, ...t.body]),
  ]);
}

/** The name an archive writes for the function of `call`. */
export function archivedFunctionName(call: FunctionCallExpression): string {
  return call.copiesBits === true
    ? `${call.functionName}${SUFFIX}`
    : call.functionName;
}

/** Read the names {@link archivedFunctionName} wrote under `root`, parsed from an archive. */
export function readArchivedConversions(root: ASTNode): void {
  forEachCall(root, (call) => {
    if (!call.functionName.toUpperCase().endsWith(SUFFIX)) return;
    const name = call.functionName.slice(0, -SUFFIX.length);
    if (conversionNamed(name) === undefined) return;
    call.functionName = name;
    call.copiesBits = true;
  });
}

/** Whether `e` is an untyped REAL constant: a literal, or literals under operators. */
function isUntypedReal(e: Expression): boolean {
  switch (e.kind) {
    case "LiteralExpression":
      return e.literalType === "REAL" && e.typePrefix === undefined;
    case "ParenthesizedExpression":
      return isUntypedReal(e.expression);
    case "UnaryExpression":
      return isUntypedReal(e.operand);
    case "BinaryExpression":
      return (
        (isUntypedReal(e.left) && isUntypedConstant(e.right)) ||
        (isUntypedConstant(e.left) && isUntypedReal(e.right))
      );
    default:
      return false;
  }
}

function isUntypedConstant(e: Expression): boolean {
  switch (e.kind) {
    case "LiteralExpression":
      return (
        (e.literalType === "REAL" || e.literalType === "INT") &&
        e.typePrefix === undefined
      );
    case "ParenthesizedExpression":
      return isUntypedConstant(e.expression);
    case "UnaryExpression":
      return isUntypedConstant(e.operand);
    case "BinaryExpression":
      return isUntypedConstant(e.left) && isUntypedConstant(e.right);
    default:
      return false;
  }
}

/**
 * The types `call` copies the bits between, undefined when it converts by
 * value. `typeOf` gives the elementary type of the argument of an overloaded
 * name; an untyped REAL constant there has the type Table 24 has for the target.
 */
export function bitConversionOf(
  call: FunctionCallExpression,
  argument: Expression | undefined,
  typeOf: (argument: Expression) => string | undefined,
): { from: string; to: string } | undefined {
  if (call.copiesBits !== true || argument === undefined) return undefined;
  const named = conversionNamed(call.functionName);
  if (named === undefined) return undefined;
  const { to } = named;
  const from = PARTNER[to]!;
  if (named.from !== undefined) return { from, to };
  const matches =
    isUntypedReal(argument) && from.endsWith("REAL")
      ? true
      : typeOf(argument)?.toUpperCase() === from;
  return matches ? { from, to } : undefined;
}

/** The bits of `value` as the unsigned integer of the bit string `to`. */
export function bitsOfReal(value: number, to: string): bigint {
  const view = new DataView(new ArrayBuffer(8));
  if (to === "DWORD") {
    view.setFloat32(0, value);
    return BigInt(view.getUint32(0));
  }
  view.setFloat64(0, value);
  return view.getBigUint64(0);
}

/** The REAL or LREAL with the bits of `value`. */
export function realOfBits(value: bigint, to: string): number {
  const view = new DataView(new ArrayBuffer(8));
  if (to === "REAL") {
    view.setUint32(0, Number(BigInt.asUintN(32, value)));
    return view.getFloat32(0);
  }
  view.setBigUint64(0, BigInt.asUintN(64, value));
  return view.getFloat64(0);
}
