// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature/profile matrix: every registry feature can be selected alone in an
 * add-on profile, toggled over iec-3 or the default set, and has a consumer
 * (a typed gate or keyword metadata entry). Docs and CLI values derive from
 * the same registry.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  DEFAULT_FEATURES,
  DEFAULT_PROFILE,
  FEATURES,
  IEC_PROFILE,
  KNOWN_FEATURES,
  resolveDialect,
  type DialectProfile,
  type FeatureId,
} from "../../src/dialect.js";

function srcFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (path.relative("src", full) !== "dialect") srcFiles(full, out);
    } else if (entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

const stripComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
const SOURCE_TEXT = stripComments(
  srcFiles("src")
    .map((file) => fs.readFileSync(file, "utf8"))
    .join("\n"),
);
const KEYWORD_TEXT = stripComments(
  fs.readFileSync("src/dialect/keywords.ts", "utf8"),
);

describe("feature/profile matrix", () => {
  it("has the two built-in profiles from the registry", () => {
    expect(IEC_PROFILE.features).toEqual([]);
    expect([...DEFAULT_PROFILE.features].sort()).toEqual(
      [...DEFAULT_FEATURES].sort(),
    );
    expect(new Set(KNOWN_FEATURES).size).toBe(KNOWN_FEATURES.length);
    for (const id of KNOWN_FEATURES) {
      expect(DEFAULT_FEATURES.has(id)).toBe(
        DEFAULT_PROFILE.features.includes(id),
      );
      expect(IEC_PROFILE.features).not.toContain(id);
    }
  });

  it("selects each feature alone in an add-on profile or over iec-3", () => {
    for (const id of KNOWN_FEATURES) {
      const profile: DialectProfile = {
        id: `only-${id}`,
        name: `only ${id}`,
        extends: "iec-3",
        features: [id],
        semantics: {},
      };
      expect([...resolveDialect({ dialect: profile }).features]).toEqual([id]);
      expect([
        ...resolveDialect({ dialect: "iec-3", features: [`+${id}`] }).features,
      ]).toEqual([id]);
      expect([
        ...resolveDialect({ features: [`-${id}`] }).features,
      ]).not.toContain(id);
      if (!DEFAULT_FEATURES.has(id)) {
        expect([
          ...resolveDialect({ features: [`+${id}`] }).features,
        ]).toContain(id);
      }
    }
  });

  it("routes every feature to a typed gate or keyword metadata", () => {
    const missing: FeatureId[] = [];
    for (const id of KNOWN_FEATURES) {
      const typedGate = new RegExp(`FEATURES\\.${id}\\b`).test(SOURCE_TEXT);
      const keyword = new RegExp(`(?:feature|nameFeature):\\s*"${id}"`).test(
        KEYWORD_TEXT,
      );
      if (!typedGate && !keyword) missing.push(id);
    }
    expect(missing).toEqual([]);
    for (const id of KNOWN_FEATURES) {
      expect(FEATURES[id].id).toBe(id);
    }
  });
});
