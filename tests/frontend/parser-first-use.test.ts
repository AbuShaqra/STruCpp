// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Importing the compiler builds no parser: its self-analysis takes most of a second. */
import { it, expect, vi } from "vitest";
import { CstParser } from "chevrotain";

it("builds the source parser on first use, once", async () => {
  const analysis = vi.spyOn(
    CstParser.prototype,
    "performSelfAnalysis" as never,
  );
  vi.resetModules();
  const { parse } = await import("../../src/frontend/parser.js");
  await import("../../src/index.js");
  expect(analysis).not.toHaveBeenCalled();
  expect(parse("PROGRAM p END_PROGRAM").errors).toEqual([]);
  parse("PROGRAM q END_PROGRAM");
  expect(analysis).toHaveBeenCalledTimes(1);
});
