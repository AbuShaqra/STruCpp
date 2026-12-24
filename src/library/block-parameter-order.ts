// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The declaration order of a library block's VAR_INPUT and VAR_IN_OUT, which
 * its archive keeps in two lists: positional arguments bind in this order.
 */

export interface BlockInputLists<T> {
  readonly inputs: readonly T[];
  readonly inouts: readonly T[];
  /** The place of each in-out among the inputs and in-outs together. */
  readonly inoutPositions?: readonly number[];
}

export interface OrderedInput<T> {
  member: T;
  inOut: boolean;
}

/** Whether the order of `block` is known: a single list, or its positions recorded. */
export function inputOrderKnown<T>(block: BlockInputLists<T>): boolean {
  const { inputs, inouts, inoutPositions } = block;
  if (inputs.length === 0 || inouts.length === 0) return true;
  const count = inputs.length + inouts.length;
  return (
    Array.isArray(inoutPositions) &&
    inoutPositions.length === inouts.length &&
    inoutPositions.every(
      (p, i) =>
        Number.isInteger(p) &&
        p < count &&
        p > (i === 0 ? -1 : inoutPositions[i - 1]!),
    )
  );
}

/** The inputs and in-outs of `block` in declaration order; inputs first when it is not known. */
export function orderedInputs<T>(block: BlockInputLists<T>): OrderedInput<T>[] {
  const ordered = block.inputs.map((member) => ({ member, inOut: false }));
  const known = inputOrderKnown(block);
  block.inouts.forEach((member, i) => {
    const at = known ? block.inoutPositions?.[i] : undefined;
    ordered.splice(at ?? ordered.length, 0, { member, inOut: true });
  });
  return ordered;
}

/** `inoutPositions` of a block with these VAR blocks, when it has both kinds. */
export function inoutPositionsOf(
  blocks: ReadonlyArray<{
    blockType: string;
    declarations: ReadonlyArray<{ names: readonly string[] }>;
  }>,
): number[] | undefined {
  const kinds = blocks
    .filter((b) => b.blockType === "VAR_INPUT" || b.blockType === "VAR_IN_OUT")
    .flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map(() => b.blockType)),
    );
  const positions = kinds.flatMap((k, i) => (k === "VAR_IN_OUT" ? [i] : []));
  return positions.length > 0 && positions.length < kinds.length
    ? positions
    : undefined;
}
