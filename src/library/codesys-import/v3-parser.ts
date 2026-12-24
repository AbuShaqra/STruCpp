// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * CODESYS V3 .library file parser.
 *
 * Extracts POU source code from CODESYS V3 .library files (ZIP archives).
 *
 * Format overview (reverse-engineered, undocumented):
 * - ZIP archive containing GUID-named .meta/.object pairs + auxiliary files.
 * - String table: __shared_data_storage_string_table__.auxiliary
 *   All source text stored as sequential LEB128-indexed UTF-8 entries.
 *   Strings are added to the table in the order POUs are saved, so the
 *   indices for any single POU's lines tend to form a contiguous
 *   monotonically-increasing range. Common lines like "ELSE", "END_IF;",
 *   "" (empty), "*)" reuse low-varint shared entries — this matters
 *   because filtering rows by varint range would drop legitimate source
 *   that happens to use a shared string.
 * - Object files: UUID.object — per-POU binary holding text blocks: the
 *   implementation (code body) first, then the declaration (header + VAR
 *   blocks + comment). TYPE and GVL objects have a declaration only.
 *
 * Object file binary layout:
 *   [20-byte header: magic 02200928 + 12 zeros + uint32LE data length]
 *   [object prefix, e.g. 0f 06 01 04 for a POU, 0f 07 05 for a TYPE]
 *   Text block: [03] [varint line count] [0f] followed by one row per line:
 *     [02] [uint64LE line id] [00] [varint string-table index of the line]
 *   Between two blocks: [05]
 *
 * An object without such a block is read as varint tuples delimited by 8 zero
 * bytes ("records"): the rows above look like that while the line ids stay
 * below 256. Rows with larger ids arrive packed in one long record, which
 * extractBoundaryRows takes apart at the zero runs.
 *
 * Folder hierarchy:
 *   The ZIP also contains every POU's matching `<UUID>.meta` file plus
 *   "folder placeholder" entries (tiny `.meta` + 23-byte `.object` pairs)
 *   that describe the project explorer tree (CODESYS Library Manager
 *   shows them as `POUs/Time&Date/DCF77` etc.). Each .meta carries the
 *   own GUID, a parent-folder GUID, and a display-name string-table
 *   index, so walking the parent chain from any POU's .meta resolves to
 *   a slash-separated path that we surface as `ExtractedPOU.category`.
 *   Library-root and namespace-scope GUIDs (which appear in *every* meta
 *   and would otherwise be misread as a parent) are filtered out by
 *   reference-frequency: they're the most-referenced GUIDs in the file.
 */

import { bytesEqual, bytesToHex, bytesToUtf8 } from "../../byte-utils.js";
import {
  accessSpecifierWarning,
  declaresVariables,
  isOtherObjectHeader,
  maskTrivia,
  notImportedWarning,
  promoteConstantLists,
  readDeclarationHeader,
} from "./declaration-text.js";
import { byCode } from "../../literal-utils.js";
import type { ExtractedPOU } from "./types.js";
import { readZipEntries } from "./zip-reader.js";

/** String table magic bytes: 0xFA 0x53. */
const STRING_TABLE_MAGIC = new Uint8Array([0xfa, 0x53]);

/** String table filename within the ZIP archive. */
const STRING_TABLE_NAME = "__shared_data_storage_string_table__.auxiliary";

/** 8 zero bytes used as record delimiter in object files. */
const RECORD_DELIMITER = new Uint8Array(8);

/** Object file header size (magic + padding + length field). */
const OBJECT_HEADER_SIZE = 20;

/** Minimum useful object file size (header + at least a few records). */
const MIN_OBJECT_SIZE = 30;

/**
 * Read a LEB128 (unsigned) variable-length integer from a buffer.
 * Returns the decoded value and the new offset.
 * Limited to 28-bit shift to stay within JS 32-bit signed integer range.
 */
export function readLEB128(data: Uint8Array, offset: number): [number, number] {
  let value = 0;
  let shift = 0;
  while (offset < data.length) {
    const byte = data[offset]!;
    offset++;
    value |= (byte & 0x7f) << shift;
    shift += 7;
    if (!(byte & 0x80)) break;
    if (shift >= 28) break; // Prevent overflow beyond 32-bit signed range
  }
  return [value, offset];
}

/**
 * Parse the string table auxiliary file.
 *
 * Format:
 *   [0xFA 0x53] [flag byte] [GUID length byte] [GUID ASCII string]
 *   Repeated: [LEB128 index] [LEB128 length] [UTF-8 string bytes]
 */
export function parseStringTable(data: Uint8Array): {
  strings: Map<number, string>;
  guid: string;
} {
  if (data.length < 4 || !bytesEqual(data.subarray(0, 2), STRING_TABLE_MAGIC)) {
    throw new Error(
      `Invalid string table magic: ${bytesToHex(data.subarray(0, 2))}`,
    );
  }

  const guidLen = data[3]!;
  // GUIDs are ASCII (subset of UTF-8); decoding as UTF-8 is correct
  // for any printable ASCII string and side-steps the absence of an
  // explicit "ascii" TextDecoder label.
  const guid = bytesToUtf8(data.subarray(4, 4 + guidLen));
  let offset = 4 + guidLen;

  const strings = new Map<number, string>();
  while (offset < data.length) {
    const [idx, o1] = readLEB128(data, offset);
    const [length, o2] = readLEB128(data, o1);
    offset = o2;
    if (offset + length > data.length) break;
    strings.set(idx, bytesToUtf8(data.subarray(offset, offset + length)));
    offset += length;
  }

  return { strings, guid };
}

/**
 * Decode all LEB128-encoded values from a binary buffer.
 */
export function decodeObjectIndices(data: Uint8Array): number[] {
  const indices: number[] = [];
  let offset = 0;
  while (offset < data.length) {
    const [value, newOffset] = readLEB128(data, offset);
    indices.push(value);
    offset = newOffset;
  }
  return indices;
}

/**
 * Parse an object file into records delimited by 8 zero bytes.
 * Skips the 20-byte header.
 */
function parseObjectRecords(data: Uint8Array): number[][] {
  if (data.length < OBJECT_HEADER_SIZE) return [];

  let offset = OBJECT_HEADER_SIZE;
  const records: number[][] = [];
  let current: number[] = [];

  while (offset < data.length) {
    const [val, newOffset] = readLEB128(data, offset);
    current.push(val);
    offset = newOffset;

    // Check for 8-zero-byte record delimiter
    if (
      offset + 7 <= data.length &&
      bytesEqual(data.subarray(offset, offset + 8), RECORD_DELIMITER)
    ) {
      records.push(current);
      current = [];
      offset += 8;
    }
  }

  // Final record (no terminator)
  if (current.length > 0) {
    records.push(current);
  }

  return records;
}

/** GUID format used in CODESYS .meta files. */
const META_GUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Special "no parent" / "root" GUID. */
const META_ROOT_GUID = "00000000-0000-0000-0000-000000000000";

/** Per-object metadata extracted from an UUID.meta file. */
interface MetaInfo {
  /** Display name (for folder placeholders) — empty for POU metas. */
  displayName: string;
  /** All non-self GUID references found in the meta varints, in order. */
  guidRefs: string[];
}

/**
 * Decode every LEB128 varint in a binary buffer (skipping the 20-byte
 * header that .meta files share with .object files).
 */
function decodeVarintsAfterHeader(data: Uint8Array): number[] {
  if (data.length < OBJECT_HEADER_SIZE) return [];
  const out: number[] = [];
  let offset = OBJECT_HEADER_SIZE;
  while (offset < data.length) {
    const [val, newOffset] = readLEB128(data, offset);
    out.push(val);
    offset = newOffset;
  }
  return out;
}

/**
 * Pull the parent-GUID-candidate list and display name out of a .meta file.
 *
 * .meta layout (reverse-engineered):
 *   offset[2] = string-table index of OWN GUID
 *   offset[4] = string-table index of display name (folder placeholders only)
 *   Various GUID-resolved indices appear at higher positions; one of them
 *   is the parent folder's GUID, and a couple are namespace/library-root
 *   GUIDs that appear in EVERY meta (filtered separately by frequency).
 */
function parseMetaInfo(
  data: Uint8Array,
  ownGuid: string,
  strings: Map<number, string>,
): MetaInfo {
  const varints = decodeVarintsAfterHeader(data);
  const guidRefs: string[] = [];
  let displayName = "";
  for (let i = 0; i < varints.length; i++) {
    const s = strings.get(varints[i]!);
    if (s === undefined) continue;
    if (META_GUID_RE.test(s)) {
      if (s !== ownGuid && s !== META_ROOT_GUID) guidRefs.push(s);
    } else if (i === 4 && !displayName && s.length > 0) {
      // Display-name slot (only meaningful for folder placeholders).
      displayName = s;
    }
  }
  return { displayName, guidRefs };
}

/**
 * Build the folder-path map (POU GUID → "Folder/Subfolder" string) by
 * walking every .meta file in the archive.
 *
 * Two-pass algorithm:
 *   1. Collect every meta's GUID refs and compute reference frequency.
 *      The library-namespace and scope-root GUIDs appear in all ~600
 *      metas, so they sit at the top of the frequency table and are
 *      filtered out as "ambient" references rather than parent links.
 *   2. For each meta, pick the first remaining GUID ref as its parent.
 *      Walk the parent chain to construct the slash-separated path.
 *
 * V3 .library files without folders (or whose folder records were
 * stripped) just produce empty paths — every POU lives at the root.
 */
function buildFolderPaths(
  entries: Map<string, Uint8Array>,
  strings: Map<number, string>,
): Map<string, string> {
  // Pass 1: parse every .meta, count GUID-reference frequency.
  const metaByGuid = new Map<string, MetaInfo>();
  const refCount = new Map<string, number>();
  for (const [name, buf] of entries) {
    if (!name.endsWith(".meta")) continue;
    const guid = name.replace(/\.meta$/, "");
    const info = parseMetaInfo(buf, guid, strings);
    metaByGuid.set(guid, info);
    for (const ref of info.guidRefs) {
      refCount.set(ref, (refCount.get(ref) ?? 0) + 1);
    }
  }

  // GUIDs referenced by more metas than there are folders are ambient
  // (library namespace, scope root). The hand-decoded sample showed 4
  // such GUIDs in OSCAT, each appearing in 545+ metas. A folder, by
  // contrast, can only be the parent of however many objects sit in it,
  // and folders bottom out at a few dozen references at most. So any
  // GUID with reference count above the largest folder size is noise —
  // we err generous (top half of the metas) to keep the heuristic stable
  // across smaller libraries.
  const ambientThreshold = Math.floor(metaByGuid.size / 2);
  const ambient = new Set<string>();
  for (const [guid, count] of refCount) {
    if (count > ambientThreshold) ambient.add(guid);
  }

  // Resolve each meta's "real" parent GUID (first non-ambient ref).
  const parentByGuid = new Map<string, string>();
  for (const [guid, info] of metaByGuid) {
    const parent = info.guidRefs.find((r) => !ambient.has(r));
    if (parent) parentByGuid.set(guid, parent);
  }

  // Walk the parent chain to build path strings (folder names only —
  // POU metas have empty displayName so they don't contribute their own
  // segment, just their parent's path).
  const pathByGuid = new Map<string, string>();
  function pathOf(startGuid: string): string {
    if (pathByGuid.has(startGuid)) return pathByGuid.get(startGuid)!;
    const segments: string[] = [];
    const seen = new Set<string>();
    let cur: string | undefined = parentByGuid.get(startGuid);
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const meta = metaByGuid.get(cur);
      if (!meta) break;
      if (meta.displayName) segments.unshift(meta.displayName);
      cur = parentByGuid.get(cur);
    }
    const path = segments.join("/");
    pathByGuid.set(startGuid, path);
    return path;
  }
  for (const guid of metaByGuid.keys()) pathOf(guid);
  return pathByGuid;
}

/**
 * Drop the redundant top-level "POUs/" segment from a CODESYS V3 path.
 *
 * V3 libraries follow a fixed project-explorer convention: every code
 * object (FUNCTION_BLOCK, FUNCTION, PROGRAM) lives under a top-level
 * "POUs" folder, types under "Data types", globals under "Global
 * Variables". Once the archive is compiled into a single .stlib, that
 * library IS the POUs container by construction, so re-emitting "POUs"
 * as a folder inside it nests every block one level deeper than the
 * editor's library tree should display them. Strip it here so
 * `POUs/Time&Date/DCF77` becomes `Time&Date/DCF77` and a POU sitting
 * directly under "POUs" (no subcategory) becomes uncategorized.
 *
 * Other top-level folders pass through unchanged — "Data types" and
 * "Global Variables" carry meaningful classification information for
 * downstream tooling.
 *
 * Returns null when the path collapses to empty (top-level POUs).
 */
function stripCodesysCategoryPrefix(path: string): string | null {
  if (path === "POUs") return null;
  if (path.startsWith("POUs/")) return path.slice("POUs/".length);
  return path;
}

/** Test if a line starts the declaration of an object. */
function isHeaderString(s: string): boolean {
  return readDeclarationHeader(s) !== null || isOtherObjectHeader(s);
}

/**
 * Find the header record's column where the keyword lives.
 *
 * Header encoding varies by POU type:
 *   - FUNCTION_BLOCK / PROGRAM / TYPE: typically n=4 with col 1 holding the
 *     keyword and col 0 = 0 (padding).
 *   - FUNCTION (and a few others): n=3 with col 0 holding the keyword.
 *   - GVL (VAR_GLOBAL): n=4 with col 1, same shape as FUNCTION_BLOCK.
 *
 * Returns [columnIndex, headerString] or null.
 */
function findHeaderInRecord(
  rec: number[],
  strings: Map<number, string>,
): { col: number; header: string } | null {
  if (rec.length === 4) {
    const s = strings.get(rec[1]!) ?? "";
    if (isHeaderString(s)) return { col: 1, header: s };
  }
  if (rec.length >= 1) {
    const s = strings.get(rec[0]!) ?? "";
    if (isHeaderString(s)) return { col: 0, header: s };
  }
  return null;
}

/**
 * Extract impl lines from a fat boundary record using row-delimiter detection.
 *
 * Each row in the fat record consists of:
 *   - 1 content varint (col 0 = line text; can be any value, including
 *     empty strings or shared low-varint references like `*)`, `ELSE`)
 *   - 0+ non-zero metadata varints
 *   - 7+ zero varints as padding
 *
 * The next row's col 0 starts immediately after the zero run. Stops once
 * `expected` rows have been emitted (R0[5] gives the total impl line count,
 * so we always know exactly how many rows to read).
 */
function extractBoundaryRows(
  br: number[],
  lineOf: (index: number) => string,
  expected: number,
): string[] {
  const lines: string[] = [];
  let pos = 0;
  while (pos < br.length && lines.length < expected) {
    lines.push(lineOf(br[pos]!));
    pos++;
    while (pos < br.length && br[pos] !== 0) pos++;
    let zeroRun = 0;
    while (pos < br.length && br[pos] === 0) {
      pos++;
      zeroRun++;
    }
    // No trailing zero run means the record doesn't follow row-packed format
    // (e.g. a non-overflow boundary). Bail out — the caller will have already
    // captured what's available.
    if (zeroRun === 0 && pos < br.length) break;
  }
  return lines;
}

/**
 * Extract the POU documentation from the trailing decl records.
 *
 * CODESYS's editor renders a POU in two panes: a declarations pane (top)
 * and a body pane (bottom). The decl sub-object in the .object file
 * mirrors the top pane exactly, and CODESYS reserves the slot AFTER the
 * last `END_VAR` (or `END_TYPE` for type definitions) for the POU's
 * documentation comment — that's why a `(* foo *)` written as the first
 * line of the body still ends up in the body sub-object, while the doc
 * block always lives in this trailing decl slot regardless of what the
 * user types where in either pane.
 *
 * Structural extraction:
 *   1. Find the LAST declaration line that is "END_VAR" or "END_TYPE".
 *   2. Pull the first complete `(* … *)` block from the lines after it.
 *      That's the POU's doc — no content heuristics, no trigger words.
 *
 * Returns undefined when no anchor is found, or when no closed `(* … *)`
 * block follows it (e.g. plain TYPE structs with no comment, or POUs that
 * omit a doc entirely).
 */
function extractDocumentation(declLines: string[]): string | undefined {
  let anchor = -1;
  declLines.forEach((line, i) => {
    if (/^\s*(?:END_VAR|END_TYPE)\s*$/i.test(line)) anchor = i;
  });
  if (anchor === -1) return undefined;
  const tail = declLines.slice(anchor + 1).join("\n");
  const inner = tail.match(/\(\*([\s\S]*?)\*\)/)?.[1]?.trim();
  return inner ? inner : undefined;
}

/** The lines of one text block, and whether all of them were found. */
interface TextBlock {
  lines: string[];
  complete: boolean;
}

/** What an object file holds. */
interface ObjectText {
  /** Declaration lines, empty when no block starts with a header. */
  declaration: string[];
  implementation: string[];
  /** False when a line of the object is missing. */
  complete: boolean;
  /** True when a POU has no body text, although the format has a place for it. */
  bodyMissing: boolean;
  /** Text of the object that belongs to neither of the two. */
  other: string[][];
}

/** Bytes of a text row in front of its string index. */
const ROW_PREFIX_SIZE = 10;

/** The start of a POU object whose implementation has no line. */
const EMPTY_BODY_PREFIX = new Uint8Array([0x0f, 0x06, 0x01, 0x04, 0x03, 0x00]);

/** Read the text block at `offset`, or null when there is none. */
function readTextBlock(
  data: Uint8Array,
  offset: number,
  strings: Map<number, string>,
): { block: TextBlock; end: number } | null {
  if (data[offset] !== 0x03) return null;
  const [count, afterCount] = readLEB128(data, offset + 1);
  if (count === 0 || data[afterCount] !== 0x0f) return null;
  let pos = afterCount + 1;
  const block: TextBlock = { lines: [], complete: true };
  for (let i = 0; i < count; i++) {
    if (
      pos + ROW_PREFIX_SIZE >= data.length ||
      data[pos] !== 0x02 ||
      data[pos + ROW_PREFIX_SIZE - 1] !== 0
    ) {
      return null;
    }
    const [index, next] = readLEB128(data, pos + ROW_PREFIX_SIZE);
    const line = strings.get(index);
    if (line === undefined) block.complete = false;
    block.lines.push(line ?? "");
    pos = next;
  }
  return { block, end: pos };
}

/** Read an object by its text blocks; null when it has none. */
function extractFromBlocks(
  data: Uint8Array,
  strings: Map<number, string>,
): ObjectText | null {
  const blocks: TextBlock[] = [];
  let offset = OBJECT_HEADER_SIZE;
  while (offset < data.length) {
    const found = readTextBlock(data, offset, strings);
    if (found) {
      blocks.push(found.block);
      offset = found.end;
    } else {
      offset++;
    }
  }
  if (blocks.length === 0) return null;

  const declIndex = blocks.findIndex((b) => isHeaderString(b.lines.join("\n")));
  const implIndex = declIndex - 1;
  const text = (i: number): string[] => blocks[i]?.lines ?? [];
  return {
    declaration: text(declIndex),
    implementation: declIndex > 0 ? text(implIndex) : [],
    complete: blocks.every((b) => b.complete),
    bodyMissing:
      declIndex === 0 &&
      !bytesEqual(
        data.subarray(
          OBJECT_HEADER_SIZE,
          OBJECT_HEADER_SIZE + EMPTY_BODY_PREFIX.length,
        ),
        EMPTY_BODY_PREFIX,
      ),
    other: blocks
      .filter(
        (_, i) => declIndex === -1 || (i !== declIndex && i !== implIndex),
      )
      .map((b) => b.lines),
  };
}

/**
 * Extract a POU from a parsed object file's record stream.
 *
 * Layout:
 *   R0 — metadata, n=9. R0[5] = total impl line count (authoritative).
 *   R1..R(boundary-1) — thin impl rows (col 0 = line).
 *   R(boundary) — fat impl row-packed overflow (or small "last line" record
 *                 when impl fits in thin records alone).
 *   Header record — col 0 or col 1 holds "FUNCTION X" / "FUNCTION_BLOCK X"
 *                   / "PROGRAM X" / "TYPE X :" / "VAR_GLOBAL [CONSTANT|...]".
 *   Subsequent thin records — col 0 = decl line.
 *
 * The boundary is the first record after R0 with > 3 varints; this record
 * may carry overflow (fat impl) or just one trailing impl line (small).
 * Records between the boundary and the header record are kept when they hold
 * only comments and pragmas, and are post-impl noise otherwise.
 */
function extractFromRecords(
  records: number[][],
  strings: Map<number, string>,
): ObjectText | null {
  if (records.length < 3) return null;
  let complete = true;
  const lineOf = (index: number): string => {
    const line = strings.get(index);
    if (line === undefined) complete = false;
    return line ?? "";
  };

  // R0[5] = total impl line count, but only for POU-shaped objects whose
  // R0 has 9 varints. TYPE and GVL objects use a different R0 layout (n=7
  // with semantic varints in different positions); they have no impl
  // section, so we treat their impl count as 0 and let the regular
  // boundary/header logic skip impl extraction entirely.
  const r0 = records[0]!;
  const totalImplLines = r0.length === 9 ? r0[5]! : 0;

  // Find boundary: first record after record 0 with more than 3 varints.
  let boundary = -1;
  for (let i = 1; i < records.length; i++) {
    if (records[i]!.length > 3) {
      boundary = i;
      break;
    }
  }
  if (boundary === -1) return null;

  // Impl: thin rows R1..R(boundary-1) col 0, then row-detector on boundary.
  const implLines: string[] = [];
  for (let i = 1; i < boundary; i++) {
    const rec = records[i]!;
    if (rec.length > 0) {
      implLines.push(lineOf(rec[0]!));
    }
  }
  let cursor = boundary;
  if (totalImplLines > implLines.length) {
    const want = totalImplLines - implLines.length;
    implLines.push(...extractBoundaryRows(records[boundary]!, lineOf, want));
    cursor = boundary + 1;
  }

  // Header: scan from cursor, accept col 0 (n>=3) or col 1 (n=4). Records
  // in front of it carry the few impl lines that didn't fit in the boundary's
  // row-packed overflow, then the comments and pragmas above the header.
  const declLines: string[] = [];
  const leading: string[] = [];
  let headerRecIdx = -1;
  for (let i = cursor; i < records.length; i++) {
    const rec = records[i]!;
    const found = findHeaderInRecord(rec, strings);
    if (found) {
      if (maskTrivia(leading.join("\n")).trim() === "") {
        declLines.push(...leading);
      }
      declLines.push(found.header);
      headerRecIdx = i;
      break;
    }
    if (rec.length === 0) continue;
    if (implLines.length < totalImplLines) {
      implLines.push(lineOf(rec[0]!));
    } else {
      const column = rec.length === 4 && !strings.get(rec[0]!) ? 1 : 0;
      leading.push(strings.get(rec[column]!) ?? "");
    }
  }

  // Without a header only the line count tells ST text from other objects.
  if (headerRecIdx === -1) {
    if (totalImplLines === 0 || implLines.length !== totalImplLines) {
      return null;
    }
    return {
      declaration: [],
      implementation: [],
      complete: true,
      bodyMissing: false,
      other: [implLines],
    };
  }

  // Decl body: col 0 of every record after the header, including wide n=4
  // records like the closing `END_VAR` of a GVL, whose col 0 holds the keyword
  // and whose remaining columns are zero.
  for (let i = headerRecIdx + 1; i < records.length; i++) {
    const rec = records[i]!;
    if (rec.length === 0) continue;
    declLines.push(lineOf(rec[0]!));
  }

  return {
    declaration: declLines,
    implementation: totalImplLines > 0 ? implLines : [],
    complete: complete && implLines.length >= totalImplLines,
    bodyMissing: r0.length !== 9,
    other: [],
  };
}

/**
 * Parse a CODESYS V3 .library buffer and extract all POUs.
 *
 * Uses object file record parsing for complete extraction of:
 * - POU headers, VAR_INPUT/VAR_OUTPUT/VAR blocks, documentation
 * - Full implementation code
 *
 * @param data - Raw binary content of the .library ZIP archive
 * @returns Extracted POUs, library GUID, warnings for text that is left out,
 *   and errors for an archive or an object that cannot be read
 */
export async function parseV3Library(data: Uint8Array): Promise<{
  pous: ExtractedPOU[];
  guid: string;
  globalConstants: Record<string, number>;
  warnings: string[];
  errors: string[];
}> {
  const warnings: string[] = [];
  const failed = (
    errors: string[],
  ): Awaited<ReturnType<typeof parseV3Library>> => ({
    pous: [],
    guid: "",
    globalConstants: {},
    warnings,
    errors,
  });

  const { entries, errors } = await readZipEntries(
    data,
    (name) =>
      name === STRING_TABLE_NAME ||
      name.endsWith(".object") ||
      name.endsWith(".meta"),
  );
  if (errors.length > 0) return failed(errors);

  // Parse string table
  const stData = entries.get(STRING_TABLE_NAME);
  if (!stData) return failed(["String table not found in ZIP archive."]);

  let strings: Map<number, string>;
  let guid: string;
  try {
    ({ strings, guid } = parseStringTable(stData));
  } catch (e) {
    return failed([
      `Failed to parse string table: ${e instanceof Error ? e.message : String(e)}`,
    ]);
  }

  // Build folder-path map (POU GUID → "Folder/Subfolder"). Empty paths
  // (POUs at the library root) just produce no `category` on the result.
  const folderPaths = buildFolderPaths(entries, strings);

  // Process each .object file
  const pous: ExtractedPOU[] = [];
  const seenNames = new Set<string>();
  const accessDropped: string[] = [];

  for (const [name, objData] of entries) {
    // Skip tiny metadata objects
    if (!name.endsWith(".object") || objData.length < MIN_OBJECT_SIZE) continue;

    const text =
      extractFromBlocks(objData, strings) ??
      extractFromRecords(parseObjectRecords(objData), strings);
    if (!text) continue;
    const skip = (lines: string[]): void => {
      const warning = notImportedWarning(lines.join("\n"));
      if (warning !== null) warnings.push(warning);
    };
    text.other.forEach(skip);

    const header = readDeclarationHeader(text.declaration.join("\n"));
    if (!header) {
      skip(text.declaration);
      continue;
    }
    const { type } = header;
    const isList = type === "GVL";
    const label = isList ? "a global variable list" : `${type} ${header.name}`;
    if (!text.complete) {
      errors.push(
        `The text of ${label} cannot be read: lines of it are missing in the string table or in object '${name}'.`,
      );
      continue;
    }

    // Empty GVLs carry no semantic content and can use VAR_GLOBAL qualifier
    // combinations the strucpp parser doesn't recognize (e.g. `VAR_GLOBAL
    // PERSISTENT RETAIN`). The archive is the same with or without them.
    if (isList && !declaresVariables(header.declaration)) continue;
    if (!isList && seenNames.has(header.name)) {
      warnings.push(
        `Not imported: a second object with the name ${header.name} (${type}).`,
      );
      continue;
    }

    const isPou = !isList && type !== "TYPE";
    if (isPou && text.bodyMissing) {
      warnings.push(
        `${label} has no ST body in the library file; it is imported with an empty body.`,
      );
    }
    const pou: ExtractedPOU = {
      type,
      name: header.name,
      declaration: header.declaration,
      implementation: isPou ? text.implementation.join("\n") : "",
      offset: 0,
    };
    // CODESYS V3 always wraps user code in a top-level "POUs" folder; see
    // stripCodesysCategoryPrefix.
    const path = folderPaths.get(name.replace(/\.object$/, ""));
    const category = path ? stripCodesysCategoryPrefix(path) : null;
    if (category) pou.category = category;
    const documentation = extractDocumentation(text.declaration);
    if (documentation) pou.documentation = documentation;
    if (header.accessDropped) accessDropped.push(pou.name);
    seenNames.add(pou.name);
    pous.push(pou);
  }

  const access = accessSpecifierWarning(accessDropped);
  if (access !== null) warnings.push(access);
  if (errors.length > 0) return failed(errors);

  // Integer constant lists become compile-time constants, not sources.
  const { kept, globalConstants } = promoteConstantLists(pous, warnings);
  kept
    .filter((pou) => pou.type === "GVL")
    .forEach((pou, i) => (pou.name = `GVL_${i}`));

  // Sort by name for deterministic output
  kept.sort((a, b) => byCode(a.name, b.name));

  return { pous: kept, guid, globalConstants, warnings, errors };
}
