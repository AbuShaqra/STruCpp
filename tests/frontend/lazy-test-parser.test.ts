/**
 * Each parser is built on first use, not at module load: each
 * parser construction runs chevrotain's self-analysis, which dominates a
 * cold start that parses nothing or never a test file.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { CstParser } from "chevrotain";

describe("lazy parsers", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("constructs each parser when it first parses, none when the compiler loads", async () => {
    vi.resetModules();
    const analysis = vi.spyOn(
      CstParser.prototype as unknown as { performSelfAnalysis(): void },
      "performSelfAnalysis",
    );
    const mod = await import("../../src/frontend/parser.js");
    await import("../../src/index.js");
    expect(analysis).not.toHaveBeenCalled();

    mod.parse("PROGRAM P\nEND_PROGRAM\n");
    mod.parse("PROGRAM Q\nEND_PROGRAM\n");
    expect(analysis).toHaveBeenCalledTimes(1);

    const result = mod.parseTestSource('TEST "t"\nEND_TEST\n');
    expect(result.errors).toHaveLength(0);
    expect(analysis).toHaveBeenCalledTimes(2);
  });

  it("reuses one test parser across calls", async () => {
    const { getTestParser, parseTestSource } =
      await import("../../src/frontend/parser.js");
    const first = getTestParser();
    parseTestSource("TEST 'a'\nEND_TEST\n");
    expect(getTestParser()).toBe(first);
  });
});
