// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The feature differing_signatures: which types a METHOD's input or a PROPERTY
 * may have where the INTERFACE it stands for declares another, and which
 * parameters an inherited METHOD may have beyond the INTERFACE's.
 */

import type {
  MethodDeclaration,
  TypeReference,
  VarDeclaration,
} from "../frontend/ast.js";

const CLASSES: ReadonlyArray<ReadonlySet<string>> = [
  new Set([
    ...["SINT", "INT", "DINT", "LINT", "USINT", "UINT", "UDINT", "ULINT"],
    ...["BYTE", "WORD", "DWORD", "LWORD"],
  ]),
  new Set(["REAL", "LREAL"]),
  new Set(["STRING"]),
  new Set(["WSTRING"]),
];

/** Whether a value of `a` converts to `b` and back; both with their aliases followed. */
export function convertibleInSignature(
  a: TypeReference,
  b: TypeReference,
): boolean {
  const plain = (t: TypeReference): boolean =>
    (t.referenceKind ?? "none") === "none" &&
    (t.referenceChain?.length ?? 0) === 0 &&
    t.arrayDimensions === undefined;
  if (!plain(a) || !plain(b)) return false;
  return CLASSES.some(
    (c) => c.has(a.name.toUpperCase()) && c.has(b.name.toUpperCase()),
  );
}

/** A parameter the C++ signature of a METHOD carries. */
export interface SignatureParam {
  name: string;
  type: TypeReference;
  blockType: "VAR_INPUT" | "VAR_OUTPUT" | "VAR_IN_OUT";
  decl: VarDeclaration;
  /** A VAR_IN_OUT CONSTANT: the METHOD only reads it. */
  readOnly?: true;
}

/** The parameters of a method the C++ signature carries, in order. */
export function signatureParams(method: MethodDeclaration): SignatureParam[] {
  return method.varBlocks.flatMap(({ blockType, declarations, isConstant }) =>
    blockType === "VAR_INPUT" ||
    blockType === "VAR_OUTPUT" ||
    blockType === "VAR_IN_OUT"
      ? declarations.flatMap((decl) =>
          decl.names.map((name) => ({
            name,
            type: decl.type,
            blockType,
            decl,
            ...(blockType === "VAR_IN_OUT" && isConstant === true
              ? { readOnly: true as const }
              : {}),
          })),
        )
      : [],
  );
}

/**
 * For each parameter of `provided` the one of `wanted` it stands for: the same
 * place, or, where `provided` has inputs or outputs more, the one with the same
 * place among those of its kind and undefined for the rest. Undefined when
 * `provided` lacks a parameter or has other in-outs.
 */
export function matchedParameters<T extends { blockType: string }>(
  provided: readonly T[],
  wanted: readonly T[],
): Array<T | undefined> | undefined {
  if (provided.length === wanted.length) return [...wanted];
  const ofKind = (params: readonly T[], kind: string): T[] =>
    params.filter((p) => p.blockType === kind);
  const count = (params: readonly T[], kind: string): number =>
    ofKind(params, kind).length;
  if (
    count(provided, "VAR_IN_OUT") !== count(wanted, "VAR_IN_OUT") ||
    count(provided, "VAR_INPUT") < count(wanted, "VAR_INPUT") ||
    count(provided, "VAR_OUTPUT") < count(wanted, "VAR_OUTPUT")
  ) {
    return undefined;
  }
  return provided.map(
    (p) =>
      ofKind(wanted, p.blockType)[ofKind(provided, p.blockType).indexOf(p)],
  );
}
