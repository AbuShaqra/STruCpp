// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Minimal ZIP reader for CODESYS V3 archives. The entries are taken from the
 * central directory: a local header has no sizes when the writer put them
 * behind the data (general purpose bit 3).
 */

import {
  bytesToUtf8,
  crc32,
  inflateRaw,
  readUInt16LE,
  readUInt32LE,
} from "../../byte-utils.js";

const LOCAL_FILE_HEADER = 0x04034b50;
const CENTRAL_FILE_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_RECORD_SIZE = 22;
/** Longest comment that can follow the end record. */
const MAX_COMMENT = 0xffff;

/** Offset of the end record, or -1. */
function findEndRecord(data: Uint8Array): number {
  const last = data.length - END_RECORD_SIZE;
  for (let o = last; o >= 0 && o >= last - MAX_COMMENT; o--) {
    if (
      readUInt32LE(data, o) === END_OF_CENTRAL_DIRECTORY &&
      o + END_RECORD_SIZE + readUInt16LE(data, o + 20) <= data.length
    ) {
      return o;
    }
  }
  return -1;
}

/** Content of one entry; throws with the reason when it cannot be read. */
async function readEntry(
  data: Uint8Array,
  central: number,
): Promise<Uint8Array> {
  const flags = readUInt16LE(data, central + 8);
  const method = readUInt16LE(data, central + 10);
  const crc = readUInt32LE(data, central + 16);
  const compressedSize = readUInt32LE(data, central + 20);
  const size = readUInt32LE(data, central + 24);
  const local = readUInt32LE(data, central + 42);

  if (flags & 1) throw new Error("it is encrypted");
  if (
    local + LOCAL_HEADER_SIZE > data.length ||
    readUInt32LE(data, local) !== LOCAL_FILE_HEADER
  ) {
    throw new Error("its local header is missing");
  }
  const start =
    local +
    LOCAL_HEADER_SIZE +
    readUInt16LE(data, local + 26) +
    readUInt16LE(data, local + 28);
  if (start + compressedSize > data.length) {
    throw new Error("its data lies outside the file");
  }
  const raw = data.subarray(start, start + compressedSize);
  let content: Uint8Array;
  if (method === 0) {
    content = raw;
  } else if (method === 8) {
    try {
      content = await inflateRaw(raw, size);
    } catch {
      throw new Error("its compressed data is damaged");
    }
  } else {
    throw new Error(`compression method ${method} is not supported`);
  }
  if (content.length !== size || crc32(content) !== crc) {
    throw new Error("its size or checksum does not match");
  }
  return content;
}

/**
 * Read the entries `wanted` selects. A damaged archive or entry gives a text
 * in `errors`; the function does not throw.
 */
export async function readZipEntries(
  data: Uint8Array,
  wanted: (name: string) => boolean,
): Promise<{ entries: Map<string, Uint8Array>; errors: string[] }> {
  const entries = new Map<string, Uint8Array>();
  const errors: string[] = [];
  const end = findEndRecord(data);
  if (end === -1) {
    errors.push(
      "The library archive is damaged: it has no ZIP directory at its end; the file may be cut short.",
    );
    return { entries, errors };
  }

  const count = readUInt16LE(data, end + 10);
  let offset = readUInt32LE(data, end + 16);
  for (let i = 0; i < count; i++) {
    if (
      offset + CENTRAL_HEADER_SIZE > end ||
      readUInt32LE(data, offset) !== CENTRAL_FILE_HEADER
    ) {
      errors.push(
        `The library archive is damaged: its ZIP directory names ${count} entries, ${i} can be read.`,
      );
      break;
    }
    const nameLength = readUInt16LE(data, offset + 28);
    const nameStart = offset + CENTRAL_HEADER_SIZE;
    const name = bytesToUtf8(data.subarray(nameStart, nameStart + nameLength));
    if (wanted(name)) {
      try {
        entries.set(name, await readEntry(data, offset));
      } catch (e) {
        errors.push(
          `The library archive is damaged: entry '${name}' cannot be read: ${e instanceof Error ? e.message : String(e)}.`,
        );
      }
    }
    offset =
      nameStart +
      nameLength +
      readUInt16LE(data, offset + 30) +
      readUInt16LE(data, offset + 32);
  }
  return { entries, errors };
}
