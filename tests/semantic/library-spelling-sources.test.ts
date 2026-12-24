// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A message that names an item of a library reads only the sources that hold the name. */

import { beforeEach, describe, expect, it, vi } from "vitest";

const lexed = vi.hoisted((): string[] => []);
vi.mock("../../src/frontend/lexer.js", async (importOriginal) => {
  const lexer =
    await importOriginal<typeof import("../../src/frontend/lexer.js")>();
  return {
    ...lexer,
    tokenize: (source: string): ReturnType<typeof lexer.tokenize> => {
      lexed.push(source);
      return lexer.tokenize(source);
    },
  };
});

import { parse } from "../../src/frontend/parser.js";
import { buildAST } from "../../src/frontend/ast-builder.js";
import {
  declaredSpellings,
  type SpellingContext,
} from "../../src/semantic/declared-spellings.js";

const block = (name: string, member: string): string =>
  `FUNCTION_BLOCK ${name} VAR_INPUT ${member} : INT; END_VAR END_FUNCTION_BLOCK`;
const PUMP = block("Pump", "runTime");
const VALVE = block("Valve", "runtime");
const OTHER = block("Other", "nothing");
const POUS = new Set(["PUMP", "VALVE", "OTHER"]);

function context(): SpellingContext {
  const { cst } = parse("PROGRAM Main END_PROGRAM");
  return declaredSpellings(
    buildAST(cst!),
    new Map(),
    (upper) => POUS.has(upper),
    new Map([
      ["PUMP", new Set(["RUNTIME"])],
      ["OTHER", new Set(["NOTHING"])],
    ]),
    [PUMP, VALVE, OTHER],
    POUS,
    [{ RECORDED: "Recorded", OTHER: "Other" }],
    [{ pous: POUS, sources: [PUMP, VALVE, OTHER] }],
  );
}

describe("spelling of a library's name", () => {
  beforeEach(() => {
    lexed.length = 0;
  });

  it("is read from the sources that hold it", () => {
    const spellings = context();
    lexed.length = 0;
    expect(spellings.librarySpelling?.("PUMP")).toBe("Pump");
    expect(lexed).toEqual([PUMP]);
    expect(spellings.librarySpelling?.("PUMP")).toBe("Pump");
    expect(lexed).toEqual([PUMP]);
    expect(spellings.librarySpelling?.("OTHER")).toBe("Other");
    expect(lexed).toEqual([PUMP, OTHER]);
  });

  it("is none where two sources differ, and undefined for a name of no library", () => {
    const spellings = context();
    expect(spellings.librarySpelling?.("RUNTIME")).toBeNull();
    expect(spellings.librarySpelling?.("NOTHING")).toBe("nothing");
    expect(spellings.librarySpelling?.("MAIN")).toBeUndefined();
    expect(spellings.libraryMemberSpelling?.("PUMP", "RUNTIME")).toBe(
      "runTime",
    );
  });
});
