// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Long programs: a chain of thousands of operators, a chain of METHODs or
 * FUNCTIONs each calling the next, and a CASE range of any width.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TERMS = 8000;
const chain = (term: string, operator: string, terms = TERMS): string =>
  Array.from({ length: terms }, () => term).join(` ${operator} `);
const program = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;
const errorsOf = (source: string): string[] =>
  compile(source, { headerFileName: "generated.hpp" }).errors.map(
    (e) => e.message,
  );

describe("a chain of 1000 calls compiles", () => {
  const N = 1000;
  const each = (text: (i: number, last: boolean) => string): string =>
    Array.from({ length: N }, (_, i) => text(i, i === N - 1)).join("\n");
  it("METHODs", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK FB
VAR v : DINT; END_VAR
${each((i, last) => `METHOD M${i} : DINT M${i} := ${last ? "v" : `M${i + 1}() + 1`}; END_METHOD`)}
END_FUNCTION_BLOCK
${program("f : FB; r : DINT;", "r := f.M0();")}`),
    ).toEqual([]);
  });
  it("PROPERTYs", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK FB
VAR v : DINT; END_VAR
${each((i, last) => `PROPERTY P${i} : DINT GET P${i} := ${last ? "v" : `P${i + 1} + 1`}; END_GET END_PROPERTY`)}
END_FUNCTION_BLOCK
${program("f : FB; r : DINT;", "r := f.P0;")}`),
    ).toEqual([]);
  });
  it("FUNCTIONs, the last calling the first", () => {
    expect(
      errorsOf(`${each((i) => `FUNCTION F${i} : DINT VAR_INPUT d : DINT; END_VAR IF d > 0 THEN F${i} := F${(i + 1) % N}(d - 1); END_IF; END_FUNCTION`)}
${program("r : DINT;", "r := F0(5);")}`),
    ).toEqual([]);
  });
});
