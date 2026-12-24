// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** The compiler skips the checks of the grammar at start-up; they run here. */

import { describe, expect, it } from "vitest";
import { STParser } from "../../src/frontend/parser.js";
import { allTokens, allTestTokens } from "../../src/frontend/lexer.js";

describe("grammar", () => {
  it("has no ambiguous or left recursive rule", () => {
    expect(() => new STParser(allTokens, true)).not.toThrow();
  });

  it("has none with the words of test files either", () => {
    expect(() => new STParser(allTestTokens, true)).not.toThrow();
  });
});
