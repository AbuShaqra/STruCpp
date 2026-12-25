// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A further `target :=` is tried only where a `:=` stands before the next `;`. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { getParser, parse } from "../../src/frontend/parser.js";

const body = (statement: string): string =>
  `PROGRAM P VAR x, y, z : INT; a : ARRAY[0..1] OF INT; f : F; END_VAR ${statement} END_PROGRAM`;

/** The trial parses of `statement`, and its errors. */
function trials(statement: string): { tried: number; errors: unknown[] } {
  const parser = getParser() as unknown as { BACKTRACK: () => () => boolean };
  const spy = vi.spyOn(parser, "BACKTRACK");
  const { errors } = parse(body(statement));
  return { tried: spy.mock.calls.length, errors };
}

describe("lookahead for a chained assignment", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("makes no trial parse of a plain assignment", () => {
    // What the rest of the program tries does not count
    const others = trials(";").tried;
    expect(trials("x := y + a[1]; y := x;")).toEqual({
      tried: others,
      errors: [],
    });
  });

  it("still finds each further target", () => {
    for (const chain of [
      "x := y := 1;",
      "x := y := z := 1;",
      "x := a[y] := 1;",
      "a[0] := a[1] := x := F(i := 1);",
    ]) {
      const { tried, errors } = trials(chain);
      expect(errors, chain).toEqual([]);
      expect(tried, chain).toBeGreaterThan(0);
    }
  });

  it("reads a named argument as no target", () => {
    const chained = parse(body("x := F(i := 1); y := F(i := x := 2);"));
    expect(chained.errors.length).toBeGreaterThan(0);
    expect(parse(body("x := F(i := 1); y := 2;")).errors).toEqual([]);
  });

  it("ends at the end of the file", () => {
    expect(parse("PROGRAM P x := y").errors.length).toBeGreaterThan(0);
  });
});
