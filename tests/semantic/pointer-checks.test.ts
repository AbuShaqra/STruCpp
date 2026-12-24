// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * What pointers and references refuse, with its message.
 */

import { describe, it, expect } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";

const DEFAULT: CompileOptions = {};
const IEC3: CompileOptions = { dialect: "iec-3" };
const TWINCAT: CompileOptions = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};

interface Case {
  name: string;
  options: CompileOptions[];
  /** The only errors, as `line: message`. */
  errors: string[];
  source: string;
}

const CASES: Case[] = [
  {
    name: "refuses a comparison with NULL stored in a STRING",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["3: Cannot assign BOOL to STRING"],
    source: `PROGRAM Main
VAR p : REF_TO INT; s : STRING; END_VAR
s := p <> NULL;
END_PROGRAM`,
  },
  {
    name: "refuses a comparison with NULL stored in a TIME",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["3: Cannot assign BOOL to TIME"],
    source: `PROGRAM Main
VAR p : REF_TO INT; t : TIME; END_VAR
t := NULL = p;
END_PROGRAM`,
  },
  {
    name: "refuses a comparison with NULL stored in a STRUCT",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["4: Cannot assign BOOL to S"],
    source: `TYPE S : STRUCT a : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR p : REF_TO INT; t : S; END_VAR
t := p <> NULL;
END_PROGRAM`,
  },
  {
    name: "refuses LEN of a comparison with NULL",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: ["3: Argument 'IN' of 'LEN' expects ANY_STRING, got BOOL"],
    source: `PROGRAM Main
VAR p : REF_TO INT; r : INT; END_VAR
r := LEN(p = NULL);
END_PROGRAM`,
  },
  {
    name: "refuses the order of a REF_TO and NULL",
    options: [DEFAULT, IEC3, TWINCAT],
    errors: [
      "3: A REF_TO has no order; compare it with = or <>, or use a POINTER TO and ADR(...) to order addresses",
    ],
    source: `PROGRAM Main
VAR p : REF_TO INT; r : INT; END_VAR
IF p > NULL THEN r := 1; END_IF;
END_PROGRAM`,
  },
];

describe("pointer and reference refusals", () => {
  it.each(CASES)("$name", ({ options, errors, source }) => {
    for (const option of options) {
      expect(
        compile(source, option).errors.map((e) => `${e.line}: ${e.message}`),
      ).toEqual(errors);
    }
  });
});
