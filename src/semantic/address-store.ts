// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An address stored into an integer: `ADR(x)`, `ADR(x) ± n` and `REF(x)` are
 * 64-bit addresses, which an integer narrower than 64 bits, or a type that is
 * no integer, cannot hold.
 */

import type {
  BinaryExpression,
  Expression,
  FunctionCallExpression,
  RefExpression,
  TypeDeclaration,
  TypeReference,
  VariableExpression,
} from "../frontend/ast.js";
import { stripEnEno, withoutParentheses } from "../ast-utils.js";
import { declarationNamed } from "../frontend/declaration-index.js";

/** The ADR or REF an address-valued expression takes its address from. */
export interface AddressSource {
  op: "ADR" | "REF";
  node: FunctionCallExpression | RefExpression;
  operand: Expression | undefined;
}

/**
 * Standard functions whose result is one of their arguments: the index of
 * the first argument that can be the result.
 */
const PASS_THROUGH: Readonly<Record<string, number>> = {
  SEL: 1,
  MUX: 1,
  MOVE: 0,
  MIN: 0,
  MAX: 0,
  LIMIT: 0,
};

/**
 * `value` when it is an address: `ADR(x)`, `REF(x)`, `ADR(x) + n`,
 * `n + ADR(x)`, `ADR(x) - n`, or one passed through `SEL`, `MUX`, `MOVE`,
 * `MIN`, `MAX` or `LIMIT` (unless `userFunction` says the source declares a
 * FUNCTION of that name). `pointerRead` tells a POINTER TO read, which makes
 * a subtraction a difference.
 */
export function addressSource(
  value: Expression,
  userFunction: (name: string) => boolean = () => false,
  pointerRead: (e: Expression) => boolean = () => false,
  cache?: Map<Expression, AddressSource | undefined>,
): AddressSource | undefined {
  interface Frame {
    e: Expression;
    phase: number;
    /** An operand of a + / - chain, which is judged with the whole chain. */
    inner?: boolean;
    args?: Expression[];
    idx?: number;
  }
  const source = (e: Expression): AddressSource | undefined =>
    addressSource(e, userFunction, pointerRead, cache);
  const crossedSum = (e: Expression): AddressSum | undefined => {
    const sum = sumOf(e, (t) => pointerRead(t) || source(t) !== undefined);
    return sum?.crossed === true ? sum : undefined;
  };
  const stack: Frame[] = [{ e: value, phase: 0 }];
  let result: AddressSource | undefined;
  const finish = (v: AddressSource | undefined): void => {
    const done = stack.pop();
    if (cache !== undefined && done !== undefined) cache.set(done.e, v);
    result = v;
  };
  while (stack.length > 0) {
    const f = stack[stack.length - 1]!;
    const e = f.e;
    if (f.phase === 0) {
      const crossed = f.inner === true ? undefined : crossedSum(e);
      if (cache !== undefined && cache.has(e)) {
        finish(cache.get(e));
      } else if (e.kind === "ParenthesizedExpression") {
        f.phase = 5;
        stack.push({ e: e.expression, phase: 0, inner: f.inner === true });
      } else if (crossed !== undefined) {
        const from =
          crossed.balance === 1
            ? crossed.terms.find((t) => source(t) !== undefined)
            : undefined;
        finish(from === undefined ? undefined : source(from));
      } else if (e.kind === "RefExpression") {
        finish({ op: "REF", node: e, operand: e.operand });
      } else if (e.kind === "FunctionCallExpression") {
        if (e.instance !== undefined) {
          finish(undefined);
        } else {
          const name = e.functionName.toUpperCase();
          if (name === "ADR") {
            // A user FUNCTION ADR returns a value, not an address
            if (userFunction("ADR")) {
              finish(undefined);
            } else {
              finish({
                op: "ADR",
                node: e,
                operand: stripEnEno(e.arguments)[0]?.value,
              });
            }
          } else {
            const first = PASS_THROUGH[name];
            if (first === undefined || userFunction(name)) {
              finish(undefined);
            } else {
              const args = stripEnEno(e.arguments)
                .slice(first)
                .filter((a) => !a.isOutput)
                .map((a) => a.value);
              if (args.length === 0) {
                finish(undefined);
              } else {
                f.args = args;
                f.idx = 0;
                f.phase = 2;
                stack.push({ e: args[0]!, phase: 0 });
              }
            }
          }
        }
      } else if (e.kind === "BinaryExpression" && e.operator === "+") {
        f.phase = 3;
        stack.push({ e: e.left, phase: 0, inner: true });
      } else if (e.kind === "BinaryExpression" && e.operator === "-") {
        f.phase = 4;
        stack.push({ e: e.right, phase: 0, inner: true });
      } else {
        finish(undefined);
      }
      continue;
    }
    if (f.phase === 5) {
      finish(result);
    } else if (f.phase === 3) {
      if (result !== undefined) {
        finish(result);
      } else {
        f.phase = 6;
        stack.push({ e: (e as BinaryExpression).right, phase: 0, inner: true });
      }
    } else if (f.phase === 6) {
      finish(result);
    } else if (f.phase === 4) {
      // ADR(x) - n is an address; ADR(x) - ADR(y) or - p is a difference, an integer.
      if (result === undefined && !pointerRead((e as BinaryExpression).right)) {
        f.phase = 7;
        stack.push({ e: (e as BinaryExpression).left, phase: 0, inner: true });
      } else {
        finish(undefined);
      }
    } else if (f.phase === 7) {
      finish(result);
    } else {
      if (result !== undefined) {
        finish(result);
      } else {
        const next = (f.idx ?? 0) + 1;
        if (next >= (f.args?.length ?? 0)) {
          finish(undefined);
        } else {
          f.idx = next;
          stack.push({ e: f.args![next]!, phase: 0 });
        }
      }
    }
  }
  return result;
}

/**
 * The arguments of `call` that can be its result when it is SEL, MUX, MOVE,
 * MIN, MAX or LIMIT (not a user FUNCTION of that name); undefined otherwise.
 */
export function passThroughArguments(
  call: FunctionCallExpression,
  userFunction: (name: string) => boolean = () => false,
): Expression[] | undefined {
  if (call.instance !== undefined) return undefined;
  const name = call.functionName.toUpperCase();
  const first = PASS_THROUGH[name];
  if (first === undefined || userFunction(name)) return undefined;
  return stripEnEno(call.arguments)
    .slice(first)
    .filter((a) => !a.isOutput)
    .map((a) => a.value);
}

/** Comparisons: an address compared stays a valid operand. */
const COMPARISONS = new Set(["=", "<>", "<", ">", "<=", ">="]);

/**
 * An address used where only an offset by + or - an integer keeps it an
 * address, at any depth: `ADR(x) * 2`, `4 - ADR(x)`, `ADR(x) + ADR(y)`,
 * `-ADR(x)`, `NOT ADR(x)`, `ADR(x) OR 0`, `(ADR(x) * 2) + 1`.
 */
export function addressMisuse(
  value: Expression,
  userFunction: (name: string) => boolean = () => false,
  pointerRead: (e: Expression) => boolean = () => false,
): boolean {
  const sourceCache = new Map<Expression, AddressSource | undefined>();
  const addressCache = new Map<Expression, boolean>();
  const isAddress = (e: Expression): boolean => {
    const hit = addressCache.get(e);
    if (hit !== undefined) return hit;
    const value =
      addressSource(e, userFunction, pointerRead, sourceCache) !== undefined ||
      pointerRead(e) ||
      sumOf(withoutParentheses(e), isAddress)?.address === true;
    addressCache.set(e, value);
    return value;
  };
  const pending: Expression[] = [value];
  while (pending.length > 0) {
    const e = withoutParentheses(pending.pop()!);
    if (e.kind === "UnaryExpression") {
      if (isAddress(e.operand)) return true;
      pending.push(e.operand);
      continue;
    }
    if (e.kind !== "BinaryExpression") continue;
    const sum = sumOf(e, isAddress);
    if (sum !== undefined) {
      if (sum.crossed && sum.balance === undefined) return true;
      pending.push(...sum.terms);
      continue;
    }
    if (
      !COMPARISONS.has(e.operator) &&
      (isAddress(e.left) || isAddress(e.right))
    ) {
      return true;
    }
    pending.push(e.left, e.right);
  }
  return false;
}

/** A + / - chain, through parentheses. */
interface AddressSum {
  /** Its operands. */
  terms: Expression[];
  /** Whether an inner sum adds two addresses, or takes one from a number. */
  crossed: boolean;
  /** 1 when the addresses leave an address, 0 when they leave a byte count. */
  balance: 0 | 1 | undefined;
  /** Whether it is one address with offsets, or balances to one. */
  address: boolean;
}

function sumOf(
  value: Expression,
  isAddress: (e: Expression) => boolean,
): AddressSum | undefined {
  if (
    value.kind !== "BinaryExpression" ||
    (value.operator !== "+" && value.operator !== "-")
  ) {
    return undefined;
  }
  const terms: Expression[] = [];
  let crossed = false;
  let net = 0;
  let xword = 0;
  const stack: Array<{ e: Expression; sign: number; done: boolean }> = [
    { e: value, sign: 1, done: false },
  ];
  // Whether each finished operand is an address
  const addresses: boolean[] = [];
  while (stack.length > 0) {
    const { e: wrapped, sign, done } = stack.pop()!;
    const e = withoutParentheses(wrapped);
    if (
      e.kind !== "BinaryExpression" ||
      (e.operator !== "+" && e.operator !== "-")
    ) {
      const address = isAddress(e);
      if (address) net += sign;
      else if (isXword(e)) xword += sign;
      terms.push(e);
      addresses.push(address);
      continue;
    }
    const minus = e.operator === "-";
    if (!done) {
      stack.push(
        { e, sign, done: true },
        { e: e.right, sign: minus ? -sign : sign, done: false },
        { e: e.left, sign, done: false },
      );
      continue;
    }
    const right = addresses.pop()!;
    const left = addresses.pop()!;
    if (minus ? right && !left && !isXword(e.left) : left && right) {
      crossed = true;
    }
    addresses.push(minus ? left && !right : left !== right);
  }
  const balance = [net, net + xword].find((n) => n === 0 || n === 1);
  return {
    terms,
    crossed,
    balance,
    address: crossed ? balance === 1 : addresses[0] === true,
  };
}

/**
 * `ADR(a) + ADR(b) - ADR(a)`, `4 - ADR(a) + ADR(b)`: a chain whose addresses
 * balance only as a whole, 1 when they leave an address and 0 when they leave
 * a byte count; undefined for any other expression.
 */
export function balancedAddressSum(
  value: Expression,
  userFunction: (name: string) => boolean = () => false,
  pointerRead: (e: Expression) => boolean = () => false,
): 0 | 1 | undefined {
  const sum = sumOf(
    withoutParentheses(value),
    (e) =>
      pointerRead(e) ||
      addressSource(e, userFunction, pointerRead) !== undefined,
  );
  return sum?.crossed === true ? sum.balance : undefined;
}

/** A value typed `__XWORD` (an address held in an integer), as the checker resolved it. */
function isXword(e: Expression): boolean {
  const t = e.resolvedType;
  return (
    t?.typeKind === "elementary" &&
    (t as { name?: string }).name?.toUpperCase() === "__XWORD"
  );
}

/** Integer and bit-string types narrower than an address, by upper-case name. */
const NARROW = new Set([
  "SINT",
  "USINT",
  "BYTE",
  "INT",
  "UINT",
  "WORD",
  "DINT",
  "UDINT",
  "DWORD",
]);

/** Elementary types that are no integer, which hold no address at any width. */
const NOT_INTEGER = new Set([
  "BOOL",
  "REAL",
  "LREAL",
  "TIME",
  "LTIME",
  "DATE",
  "LDATE",
  "TOD",
  "TIME_OF_DAY",
  "LTOD",
  "LTIME_OF_DAY",
  "DT",
  "DATE_AND_TIME",
  "LDT",
  "LDATE_AND_TIME",
  "CHAR",
  "WCHAR",
  "STRING",
  "WSTRING",
]);

/** Integer types as wide as an address (PVOID and XWORD lower to __XWORD). */
const WIDE = new Set(["LINT", "ULINT", "LWORD", "__XWORD"]);

/**
 * How an address fits `typeName`, through TYPE aliases and subranges: the
 * base type it does not fit (an integer narrower than 64 bits, or an
 * elementary type that is no integer), "wide" when it fits an integer, or
 * undefined for any other type.
 */
export function addressFit(
  typeName: string,
  types: readonly TypeDeclaration[],
): { narrow: string } | "wide" | undefined {
  let name = typeName.toUpperCase();
  for (let depth = 0; depth < 16; depth++) {
    if (NARROW.has(name) || NOT_INTEGER.has(name)) return { narrow: name };
    if (WIDE.has(name)) return "wide";
    const def = declarationNamed(types, name)?.definition;
    if (def?.kind === "SubrangeDefinition") {
      name = def.baseType.name.toUpperCase();
    } else if (
      def?.kind === "TypeReference" &&
      (def.referenceKind ?? "none") === "none" &&
      def.arrayDimensions === undefined
    ) {
      name = def.name.toUpperCase();
    } else {
      return undefined;
    }
  }
  return undefined;
}

/** An integer type narrower than an address, by upper-case base name (see addressFit). */
export function isNarrowInteger(baseName: string): boolean {
  return NARROW.has(baseName);
}

/**
 * A conversion target that keeps only part of a 64-bit address: an integer
 * or bit string narrower than 64 bits, a REAL or a character.
 */
export function truncatesAddress(baseName: string): boolean {
  return NARROW.has(baseName) || ["REAL", "CHAR", "WCHAR"].includes(baseName);
}

/** The refusal of an address stored into a narrow integer. */
export function narrowAddressMessage(what: string, narrow: string): string {
  return `${what} gives a 64-bit address, which ${narrow} cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT`;
}

/** The declared shape a pointer read is judged on. */
type PointerShape = Pick<TypeReference, "name" | "referenceKind"> &
  Partial<
    Pick<
      TypeReference,
      | "referenceChain"
      | "arrayDimensions"
      | "elementTypeName"
      | "elementReferenceChain"
    >
  >;

/**
 * The target type name when `e`, a variable declared as `declared`, reads a
 * whole single-level POINTER TO: the variable itself, or an element of an
 * ARRAY OF POINTER TO. Such a read is an address in + / - arithmetic, for the
 * type checker and the code generator alike.
 */
export function pointerReadTarget(
  declared: PointerShape,
  e: VariableExpression,
): string | undefined {
  if (
    e.isDereference ||
    e.fieldAccess.length > 0 ||
    (e.accessChain ?? []).some((step) => step.kind !== "subscript")
  ) {
    return undefined;
  }
  const subscripted =
    e.subscripts.length > 0 ||
    (e.accessChain ?? []).some((step) => step.kind === "subscript");
  if (!subscripted) {
    // A REFERENCE TO POINTER TO is read as the pointer it refers to
    const levels = declared.referenceChain ?? [declared.referenceKind];
    const own = levels[0] === "reference_to" ? levels.slice(1) : levels;
    return declared.arrayDimensions === undefined &&
      own.length === 1 &&
      own[0] === "pointer_to"
      ? declared.name
      : undefined;
  }
  return declared.arrayDimensions !== undefined &&
    declared.elementReferenceChain?.length === 1 &&
    declared.elementReferenceChain[0] === "pointer_to"
    ? declared.elementTypeName
    : undefined;
}
