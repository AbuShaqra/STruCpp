// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/** Reading of `%` addresses (`AT %QX0.1`, `%IW6`). */

/**
 * Parsed components of a located variable address.
 */
export interface ParsedAddress {
  area: "I" | "Q" | "M"; // Input, Output, Memory
  size: "X" | "B" | "W" | "D" | "L"; // Bit, Byte, Word, DWord, LWord
  byteIndex: number;
  bitIndex: number;
}

/**
 * Parse a located variable address string.
 * @param address Address string like "%IX0.0" or "%QW10"
 * @returns Parsed address components or null if invalid
 */
export function parseAddress(address: string): ParsedAddress | null {
  // Pattern: %<area><size><byte_index>.<bit_index>
  // Examples: %IX0.0, %QX2.3, %IW10, %QW5, %MW100, %MD50
  const match = address.match(/^%([IQM])([XBWDL]?)(\d+)(?:\.(\d+))?$/i);
  if (!match) {
    return null;
  }

  const area = match[1]!.toUpperCase() as "I" | "Q" | "M";
  let size = match[2]?.toUpperCase() as "X" | "B" | "W" | "D" | "L" | undefined;
  // Only a bit address has a bit number
  if (size && size !== "X" && match[4] !== undefined) return null;
  const byteIndex = parseInt(match[3]!, 10);
  const bitIndex = match[4] ? parseInt(match[4], 10) : 0;

  // Default size to X (bit) if not specified and bit index is present
  if (!size) {
    size = "X";
  }

  return { area, size, byteIndex, bitIndex };
}

/** A partly specified location (`AT %I*`, `AT %Q*`): no fixed slot; treated as unlocated. */
export function isWildcardAddress(address: string): boolean {
  return /^%[IQM][XBWDL]?\*$/i.test(address);
}

/** Why a direct address (`%IW2.5`, `%IX1.2.3`) is not one the compiler can place. */
export function invalidAddressMessage(address: string): string {
  const wide = /^%[IQM]([BWDL])\d+(?:\.\d+)+$/i.exec(address);
  const why =
    wide !== null
      ? `; only a bit address (size X) has a bit number, one of size ${wide[1]!.toUpperCase()} has none`
      : /^%[IQM]X?\d+(?:\.\d+){2,}$/i.test(address)
        ? "; an address of more than a byte and a bit number is not supported"
        : "";
  return `Invalid address format: ${address}${why}`;
}

/**
 * The bank a located address lives in: its area and its size class.
 *
 * Two addresses can only collide within one bank. The image is not flat memory
 * -- each size class has its own array in the runtime (bool_memory[][],
 * int_memory[], dint_memory[], lint_memory[]) and the index selects an element
 * of THAT array -- so %MW0 and %MD0 name unrelated storage rather than
 * overlapping bytes.
 */
export function bankKey(parsed: ParsedAddress): string {
  return `${parsed.area}${parsed.size}`;
}

/**
 * The first slot a located address names, as a linear index into its bank.
 *
 * Bit addresses linearise as `byte*8 + bit` so that consecutive bits are
 * consecutive slots across a byte boundary (%IX0.7 and %IX1.0 are slots 7 and
 * 8). Every other size class indexes its array directly.
 */
export function firstSlot(parsed: ParsedAddress): number {
  return parsed.size === "X"
    ? parsed.byteIndex * 8 + parsed.bitIndex
    : parsed.byteIndex;
}
