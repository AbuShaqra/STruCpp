// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * CODESYS V2.3 .lib file parser.
 *
 * Extracts POU / GVL / data-type source from the binary container format used by
 * CODESYS 2.3 (magic "CoDeSys+"). The container is an MFC-style serialized object
 * graph: each text artefact (a POU declaration, an implementation body, a global
 * variable list, a data-type definition, an object name) is stored as a
 * **length-prefixed string** — a 4-byte little-endian length immediately followed by
 * exactly that many latin1 bytes. Objects are separated by class descriptors, 0xCD
 * uninitialised-memory filler and null padding.
 *
 * Per POU the layout is:
 *   [4-byte LE decl-length] [declaration text]
 *   [0x12 separator] [4-byte LE impl-length] [implementation text]
 * GVLs and data types are a single length-prefixed declaration with no body.
 *
 * We locate each artefact by scanning for a plausible length prefix whose text starts
 * with an ST header (comments and blanks may precede it, keywords may be in any case),
 * extracting EXACTLY that many bytes.
 * This is what keeps the extraction clean: an earlier approach regex-scanned the whole
 * latin1-decoded blob for `VAR_GLOBAL … END_VAR`, which let the match run past the real
 * end of a (often empty) GVL and swallow the surrounding container framing — null
 * padding and 0xCD filler. Reading the length-prefixed record bounds the text exactly,
 * and a final printable-text guard rejects any misread that still straddles binary.
 */

import {
  bytesEqual,
  bytesToHex,
  bytesToLatin1,
  readUInt32LE,
  utf8ToBytes,
} from "../../byte-utils.js";
import {
  accessSpecifierWarning,
  isOtherObjectHeader,
  maskTrivia,
  notImportedWarning,
  readDeclarationHeader,
} from "./declaration-text.js";
import type { DeclarationHeader } from "./declaration-text.js";
import type { ExtractedPOU } from "./types.js";

const CODESYS_V23_MAGIC = utf8ToBytes("CoDeSys+");

/** Shortest declaration record: `PROGRAM P`. */
const MIN_DECL_LEN = 9;
/** Lengths from here on are text or filler, not a length prefix. */
const LENGTH_LIMIT = 0x1000000;
/** Bytes decoded to recognize the header of a record. */
const HEADER_PROBE = 512;

/** Implementation-section separator byte that follows a POU declaration record. */
const IMPL_SEPARATOR = 0x12;

/** The header keywords in the case CODESYS writes them. */
const CODESYS_HEADER_RE =
  /^\s*(?:FUNCTION_?BLOCK|FUNCTION|PROGRAM|TYPE|VAR_GLOBAL)\b/;

/**
 * True if `text` is clean ST source: printable characters plus blanks (tab, CR, LF,
 * vertical tab, form feed) only.
 * Rejects NUL and other C0 control bytes (a length-prefix misread that ran into
 * container padding/filler) as well as long runs of 0xCD filler.
 */
function isCleanText(text: string): boolean {
  let cdRun = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x00) return false;
    if (c < 0x20 && (c < 0x09 || c > 0x0d)) return false;
    cdRun = c === 0xcd ? cdRun + 1 : 0;
    if (cdRun >= 3) return false; // 0xCD uninitialised-memory filler
  }
  return true;
}

/**
 * Validate that a buffer starts with the CODESYS V2.3 magic bytes.
 */
export function isV23Library(data: Uint8Array): boolean {
  return data.length >= 8 && bytesEqual(data.subarray(0, 8), CODESYS_V23_MAGIC);
}

/** True for a byte an ST header, a comment or a pragma can start with. */
function canStartHeader(byte: number): boolean {
  return (
    (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) ||
    (byte >= 0x09 && byte <= 0x0d) ||
    byte === 0x20 ||
    byte === 0x28 ||
    byte === 0x2f ||
    byte === 0x7b
  );
}

/**
 * True when a header may be taken for a declaration. The container also holds
 * plain strings ("Program settings"), so a header in another case than CODESYS
 * writes needs a section end or a body as well.
 */
function isDeclaration(
  text: string,
  header: DeclarationHeader,
  next: number | undefined,
): boolean {
  if (CODESYS_HEADER_RE.test(maskTrivia(text))) return true;
  if (header.type === "TYPE") return /\bEND_TYPE\b/i.test(text);
  if (/\bEND_VAR\b/i.test(text)) return true;
  return header.type !== "GVL" && next === IMPL_SEPARATOR;
}

/**
 * Read the implementation record that follows a POU declaration:
 * `[0x12][4-byte LE impl-length][implementation text]`. `text` is null when
 * there is none, `error` tells why a record that is there cannot be read.
 */
function readImplRecord(
  data: Uint8Array,
  declEnd: number,
): { text: string | null; end: number; error?: string } {
  if (data[declEnd] !== IMPL_SEPARATOR) return { text: null, end: declEnd };
  const start = declEnd + 5;
  if (start > data.length) {
    return { text: null, end: data.length, error: "the file is cut short" };
  }
  const end = start + readUInt32LE(data, declEnd + 1);
  if (end > data.length) {
    return {
      text: null,
      end: start,
      error: "its length reaches past the end of the file",
    };
  }
  const text = bytesToLatin1(data.subarray(start, end));
  if (!isCleanText(text)) {
    return { text: null, end, error: "it holds bytes that are no text" };
  }
  return { text, end };
}

/**
 * Recover a GVL's name (CODESYS 2.3 stores it as a length-prefixed identifier in the
 * object metadata that precedes the VAR_GLOBAL text, e.g. "Constants", "MATH"). Scans
 * backward for the nearest preceding length-prefixed identifier; falls back to a stable
 * `GVL_<index>` when none is found (e.g. the default global list in the file header).
 */
function recoverGvlName(
  data: Uint8Array,
  recordStart: number,
  fallbackIndex: number,
): string {
  const isIdent = (a: number, n: number): boolean => {
    if (n < 1 || n > 64) return false;
    for (let i = a; i < a + n; i++) {
      const c = data[i]!;
      const ok =
        (c >= 0x30 && c <= 0x39) ||
        (c >= 0x41 && c <= 0x5a) ||
        (c >= 0x61 && c <= 0x7a) ||
        c === 0x5f;
      if (!ok) return false;
    }
    return true;
  };
  for (let p = recordStart - 5; p >= Math.max(0, recordStart - 400); p--) {
    const len = readUInt32LE(data, p);
    if (
      len >= 1 &&
      len <= 64 &&
      p + 4 + len <= recordStart &&
      isIdent(p + 4, len)
    ) {
      return bytesToLatin1(data.subarray(p + 4, p + 4 + len));
    }
  }
  return `GVL_${fallbackIndex}`;
}

/**
 * Scan the binary for every length-prefixed record that starts with an ST header
 * and extract it cleanly. POUs additionally carry an implementation record.
 */
function findRecords(data: Uint8Array): {
  pous: ExtractedPOU[];
  warnings: string[];
  errors: string[];
} {
  const pous: ExtractedPOU[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const accessDropped: string[] = [];
  let gvlIndex = 0;

  for (let i = 4; i < data.length; i++) {
    // The top byte of a length is 0, which rules out most offsets at once.
    if (data[i - 1] !== 0 || !canStartHeader(data[i]!)) continue;
    const length = readUInt32LE(data, i - 4);
    if (length < MIN_DECL_LEN || length >= LENGTH_LIMIT) continue;

    const end = i + length;
    const probe = bytesToLatin1(
      data.subarray(i, Math.min(end, i + HEADER_PROBE)),
    );
    if (data[i - 5] === IMPL_SEPARATOR && end <= data.length) {
      // A body no declaration has claimed, such as the one of an ACTION.
      const body = bytesToLatin1(data.subarray(i, end));
      if (isCleanText(body) && /;/.test(maskTrivia(body))) {
        const warning = notImportedWarning(body);
        if (warning !== null) warnings.push(warning);
        i = end - 1;
        continue;
      }
    }
    const leadsWithTrivia = /^\s*(?:\(\*|\/\/|\{)/.test(probe);
    if (
      !leadsWithTrivia &&
      !readDeclarationHeader(probe) &&
      !isOtherObjectHeader(probe)
    ) {
      continue;
    }

    const text = bytesToLatin1(data.subarray(i, end));
    const header = readDeclarationHeader(text);
    const clean = isCleanText(text);
    if (end > data.length || !clean) {
      // Only a header CODESYS writes tells a declaration from binary data.
      if (header && CODESYS_HEADER_RE.test(maskTrivia(text))) {
        const what = header.name || "a global variable list";
        if (end > data.length && clean) {
          errors.push(
            `The declaration of ${what} cannot be read: its length reaches past the end of the file.`,
          );
        } else {
          warnings.push(
            `Not imported: ${header.type} ${what}; its declaration holds bytes that are no text.`,
          );
        }
      }
      continue;
    }

    if (!header) {
      const isOther =
        isOtherObjectHeader(text) &&
        (/\bEND_VAR\b/i.test(text) || data[end] === IMPL_SEPARATOR);
      const warning = isOther ? notImportedWarning(text) : null;
      if (warning !== null) {
        warnings.push(warning);
        i = end - 1;
      }
      continue;
    }
    if (!isDeclaration(text, header, data[end])) continue;

    const pou: ExtractedPOU = {
      type: header.type,
      // The name of a variable list lives in the preceding object metadata.
      name:
        header.type === "GVL"
          ? recoverGvlName(data, i, gvlIndex++)
          : header.name,
      declaration: header.declaration.trimStart(),
      implementation: "",
      offset: i,
    };
    if (header.accessDropped) accessDropped.push(pou.name);
    pous.push(pou);
    i = end - 1;
    if (header.type === "GVL" || header.type === "TYPE") continue;

    const body = readImplRecord(data, end);
    if (body.error !== undefined) {
      errors.push(`The body of ${pou.name} cannot be read: ${body.error}.`);
    } else if (body.text === null) {
      warnings.push(
        `${header.type} ${pou.name} has no ST body in the library file; it is imported with an empty body.`,
      );
    } else {
      pou.implementation = body.text;
      i = body.end - 1;
    }
  }

  const access = accessSpecifierWarning(accessDropped);
  if (access !== null) warnings.push(access);
  return { pous, warnings, errors };
}

/**
 * Parse a CODESYS V2.3 .lib buffer and extract all POUs / GVLs / data types.
 *
 * @param data - Raw binary content of the .lib file
 * @returns Extracted artefacts sorted by offset, warnings for text that is left
 *   out, and errors for bodies that cannot be read
 */
export function parseV23Library(data: Uint8Array): {
  pous: ExtractedPOU[];
  warnings: string[];
  errors: string[];
} {
  if (!isV23Library(data)) {
    return {
      pous: [],
      warnings: [
        `Not a CODESYS V2.3 library (magic: ${bytesToHex(data.subarray(0, 8))})`,
      ],
      errors: [],
    };
  }

  return findRecords(data);
}
