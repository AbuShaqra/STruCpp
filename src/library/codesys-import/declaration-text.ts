// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Reading of declaration text, shared by the V2.3 and V3 parsers: which object
 * a declaration declares, whether a variable list holds variables, and how an
 * object that is not imported is named in a warning.
 */

import type { ExtractedPOU, POUType } from "./types.js";

/** End offset of the comment opened at `start`; comments may nest. */
function blockCommentEnd(text: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < text.length) {
    if (text.startsWith("(*", i)) {
      depth++;
      i += 2;
    } else if (text.startsWith("*)", i)) {
      depth--;
      i += 2;
      if (depth === 0) return i;
    } else {
      i++;
    }
  }
  // An inner "(*" without an end of its own: comments do not nest here.
  const close = text.indexOf("*)", start + 2);
  return close === -1 ? text.length : close + 2;
}

/** End offset of the string literal opened at `start`; `$` escapes. */
function stringEnd(text: string, start: number): number {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "$") i++;
    else if (text[i] === quote) return i + 1;
    else if (text[i] === "\n") return i;
  }
  return text.length;
}

/** The text with comments and pragmas blanked out; offsets and lines stay. */
export function maskTrivia(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    let end = i;
    let blank = true;
    if (text.startsWith("(*", i)) {
      end = blockCommentEnd(text, i);
    } else if (text.startsWith("//", i)) {
      const eol = text.indexOf("\n", i);
      end = eol === -1 ? text.length : eol;
    } else if (c === "{") {
      const close = text.indexOf("}", i);
      end = close === -1 ? text.length : close + 1;
    } else {
      blank = false;
      end = c === "'" || c === '"' ? stringEnd(text, i) : i + 1;
    }
    const part = text.slice(i, end);
    out += blank ? part.replace(/[^\n]/g, " ") : part;
    i = end;
  }
  return out;
}

const MODIFIERS =
  "((?:(?:ABSTRACT|FINAL|PUBLIC|INTERNAL|PRIVATE|PROTECTED)\\s+" +
  "(?!(?:EXTENDS|IMPLEMENTS|VAR|VAR_\\w+|END_\\w+)\\b)(?=\\w))*)";

const POU_HEADER_RE = new RegExp(
  `^\\s*(FUNCTION_?BLOCK|FUNCTION|PROGRAM)\\s+${MODIFIERS}(\\w+)`,
  "i",
);
const TYPE_HEADER_RE = new RegExp(`^\\s*(TYPE)\\s+${MODIFIERS}(\\w+)`, "i");
const GVL_HEADER_RE = /^\s*VAR_GLOBAL\b/i;
const ACCESS_SPECIFIER_RE = /\b(?:PUBLIC|INTERNAL|PRIVATE|PROTECTED)\s+/gi;

/** Headers of objects that hold ST text but have no counterpart in a library. */
const OTHER_HEADER_RE =
  /^\s*(METHOD|PROPERTY|INTERFACE|ACTION|TRANSITION|VAR_CONFIG|VAR_ACCESS|CONFIGURATION|NAMESPACE)\b/i;

/** What a declaration declares. `name` is empty for a variable list. */
export interface DeclarationHeader {
  type: POUType;
  name: string;
  /**
   * The declaration, without an access specifier in front of the name and with
   * the V2.3 spelling FUNCTIONBLOCK written as FUNCTION_BLOCK.
   */
  declaration: string;
  /** True when an access specifier was left out. */
  accessDropped: boolean;
}

/** The header a declaration starts with, or null for any other text. */
export function readDeclarationHeader(text: string): DeclarationHeader | null {
  const masked = maskTrivia(text);
  if (GVL_HEADER_RE.test(masked)) {
    return { type: "GVL", name: "", declaration: text, accessDropped: false };
  }
  const match = masked.match(POU_HEADER_RE) ?? masked.match(TYPE_HEADER_RE);
  if (!match) return null;
  const modifiers = match[2]!;
  const kept = modifiers.replace(ACCESS_SPECIFIER_RE, "");
  const keyword = match[1]!;
  const type = keyword.toUpperCase().replace("FUNCTIONBLOCK", "FUNCTION_BLOCK");
  let declaration = text;
  if (kept !== modifiers) {
    const nameStart = match[0].length - match[3]!.length;
    declaration =
      text.slice(0, nameStart - modifiers.length) +
      kept +
      text.slice(nameStart);
  }
  if (type !== keyword.toUpperCase()) {
    const start = match[0].search(/\S/);
    declaration =
      declaration.slice(0, start) +
      type +
      declaration.slice(start + keyword.length);
  }
  return {
    type: type as POUType,
    name: match[3]!,
    declaration,
    accessDropped: kept !== modifiers,
  };
}

/** True for the header of an object kind the import does not take over. */
export function isOtherObjectHeader(text: string): boolean {
  return OTHER_HEADER_RE.test(maskTrivia(text));
}

/** True when a global variable list declares anything. */
export function declaresVariables(declaration: string): boolean {
  const rest = maskTrivia(declaration).replace(
    /\b(?:VAR_GLOBAL|CONSTANT|RETAIN|NON_RETAIN|PERSISTENT|END_VAR)\b/gi,
    "",
  );
  return /\w/.test(rest);
}

/** Quote the first line that holds code, or the first line of a comment. */
function quoteFirstLine(text: string): string {
  const lines = text.split(/\r\n|\r|\n/);
  const masked = maskTrivia(text.replace(/\r\n|\r/g, "\n")).split("\n");
  const code = masked.findIndex((l) => l.trim() !== "");
  const index = code !== -1 ? code : lines.findIndex((l) => l.trim() !== "");
  const line = (lines[index] ?? "").trim();
  return `"${line.length > 80 ? line.slice(0, 77) + "..." : line}"`;
}

/** The warning for ST text the import leaves out, or null for blank text. */
export function notImportedWarning(text: string): string | null {
  if (text.trim() === "") return null;
  const kind = maskTrivia(text).match(OTHER_HEADER_RE)?.[1]?.toUpperCase();
  const reason =
    kind !== undefined
      ? `the import does not take over a ${kind}`
      : "it does not start with the header of a FUNCTION, FUNCTION_BLOCK, PROGRAM, TYPE or VAR_GLOBAL";
  return `Not imported: ${quoteFirstLine(text)}; ${reason}.`;
}

/** The warning for objects whose access specifier is left out, if any. */
export function accessSpecifierWarning(names: string[]): string | null {
  if (names.length === 0) return null;
  const shown = names.slice(0, 5).join(", ");
  const more = names.length > 5 ? ` and ${names.length - 5} more` : "";
  return `The access specifier of ${shown}${more} is left out: the library makes the name public.`;
}

/**
 * Recognized integer ST types whose VAR_GLOBAL CONSTANT entries can be
 * promoted to compile-time globalConstants. Booleans, strings, and
 * floating-point types stay as runtime GVL variables — only integer
 * widths fold cleanly into compileStlib's globalConstants map (which
 * targets C++ template parameters that demand a constexpr value).
 */
const INTEGER_ST_TYPES = new Set([
  "BYTE",
  "SINT",
  "USINT",
  "WORD",
  "INT",
  "UINT",
  "DWORD",
  "DINT",
  "UDINT",
  "LWORD",
  "LINT",
  "ULINT",
]);

/**
 * Parse a `VAR_GLOBAL CONSTANT` block and return the integer constants it
 * declares. Used to promote constants like OSCAT's STRING_LENGTH /
 * LIST_LENGTH into compile-time values that can be used as C++ template
 * parameters; the GVL itself is dropped to avoid a duplicate definition.
 *
 * Returns null as soon as the declaration holds anything that is not taken
 * over (a second VAR_GLOBAL block, another type, a value that is no exact
 * JS integer, two declarations in a line): the caller then keeps the list.
 */
export function extractConstantGlobals(
  declaration: string,
): Record<string, number> | null {
  const text = declaration.replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const masked = maskTrivia(text).split("\n");
  let inConstantBlock = false;
  const out: Record<string, number> = {};
  for (let i = 0; i < lines.length; i++) {
    const line = masked[i]!.trim();
    if (inConstantBlock && lines[i]!.trim().startsWith("{")) return null;
    if (!line) continue;
    if (!inConstantBlock) {
      if (!/^VAR_GLOBAL\s+CONSTANT(?:\s+(?:RETAIN|PERSISTENT))*$/i.test(line)) {
        return null;
      }
      inConstantBlock = true;
      continue;
    }
    if (/^END_VAR$/i.test(line)) {
      inConstantBlock = false;
      continue;
    }
    // A comment beside the code keeps the list as a source.
    const match = lines[i]!.trim().match(
      /^(\w+)\s*:\s*(\w+)\s*:=\s*([+-]?\d+)\s*;?\s*$/,
    );
    if (!match) return null;
    const [, name, type, valueStr] = match;
    if (!INTEGER_ST_TYPES.has(type!.toUpperCase())) return null;
    const value = Number.parseInt(valueStr!, 10);
    if (!Number.isSafeInteger(value)) return null;
    out[name!] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Split off the variable lists that hold only integer constants. A constant
 * that two lists give different values keeps the last one, with a warning.
 */
export function promoteConstantLists(
  pous: ExtractedPOU[],
  warnings: string[],
): { kept: ExtractedPOU[]; globalConstants: Record<string, number> } {
  const globalConstants: Record<string, number> = {};
  const seen = new Map<string, number>();
  const kept: ExtractedPOU[] = [];
  for (const pou of pous) {
    const constants =
      pou.type === "GVL" ? extractConstantGlobals(pou.declaration) : null;
    if (!constants) {
      kept.push(pou);
      continue;
    }
    for (const [name, value] of Object.entries(constants)) {
      const earlier = seen.get(name.toUpperCase());
      if (earlier !== undefined && earlier !== value) {
        warnings.push(
          `The constant ${name} is declared with the values ${earlier} and ${value}; ${value} is used.`,
        );
      }
      seen.set(name.toUpperCase(), value);
      globalConstants[name] = value;
    }
  }
  return { kept, globalConstants };
}
