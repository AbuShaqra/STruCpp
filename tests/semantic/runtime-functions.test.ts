// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * The runtime-callable name list has every upper-case name the runtime headers
 * call or define with a parameter list, and no other (the standard functions
 * are covered by the registry).
 */

import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import {
  RUNTIME_CALLABLE_NAMES,
  RUNTIME_UNCALLABLE_NAMES,
} from "../../src/semantic/runtime-functions.js";
import { StdFunctionRegistry } from "../../src/semantic/std-function-registry.js";

/** Template and macro parameters, elementary type names and macros called like functions. */
const NO_FUNCTIONS = new Set([
  "C",
  "R",
  "T",
  "INT",
  "STRING",
  "WSTRING",
  "BITS",
  "UINTEGER",
  "NAME",
  "STRUCPP_BCD_OF",
  "STRUCPP_BCD_PAIR",
  "STRUCPP_BYTE_ORDER",
  "STRUCPP_TYPED_TRUNC",
]);

describe("RUNTIME_CALLABLE_NAMES", () => {
  const dir = path.resolve(__dirname, "../../src/runtime/include");
  const called = new Set<string>();
  for (const file of fs.readdirSync(dir)) {
    // Generated code does not include iec_char.hpp
    if (!file.endsWith(".hpp") || file === "iec_char.hpp") continue;
    // `strucpp::legacy` is reached by the code of older archives only
    const text = fs
      .readFileSync(path.join(dir, file), "utf-8")
      .replace(/namespace legacy \{[^]*?\}\s*\/\/ namespace legacy/g, "")
      .replace(/\/\*[^]*?\*\//g, "")
      .replace(/\/\/.*/g, "")
      .replace(/"(?:\\.|[^"\\\n])*"/g, '""');
    for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]*)\s*\(/g)) {
      called.add(m[1]!);
    }
  }

  it("lists every upper-case callable of the runtime headers", () => {
    const registry = new StdFunctionRegistry();
    const missing = [...called].filter(
      (name) =>
        !registry.isStandardFunction(name) &&
        !NO_FUNCTIONS.has(name) &&
        !RUNTIME_CALLABLE_NAMES.has(name),
    );
    expect(missing).toEqual([]);
  });

  it("lists nothing else", () => {
    expect(
      [...RUNTIME_CALLABLE_NAMES].filter(
        (name) => !called.has(name) || NO_FUNCTIONS.has(name),
      ),
    ).toEqual([]);
  });

  it("excepts only names it lists", () => {
    expect(
      [...RUNTIME_UNCALLABLE_NAMES].filter(
        (name) => !RUNTIME_CALLABLE_NAMES.has(name),
      ),
    ).toEqual([]);
  });
});
