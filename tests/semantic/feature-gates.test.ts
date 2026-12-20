// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Feature gates use registry descriptors, and the shared message helper keeps
 * `<construct> needs the feature <id>` byte-compatible.
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { FEATURES } from "../../src/dialect/features.js";
import { featureRefusalMessage, hasFeature } from "../../src/dialect/gates.js";

describe("feature gates", () => {
  it("hasFeature reads the registry descriptor id", () => {
    const on = new Set([FEATURES.fb_init.id]);
    expect(hasFeature(on, FEATURES.fb_init)).toBe(true);
    expect(hasFeature(on, FEATURES.property)).toBe(false);
    expect(hasFeature(undefined, FEATURES.fb_init)).toBe(false);
  });

  it("formats refusal messages with and without loaded profiles", () => {
    expect(featureRefusalMessage(FEATURES.pointer_to, "ADR")).toBe(
      "ADR needs the feature pointer_to",
    );
    expect(
      featureRefusalMessage(FEATURES.pointer_to, "ADR", ["aa", "zz"]),
    ).toBe("ADR needs the feature pointer_to (profiles: aa, zz)");
  });

  it("rejects raw feature-id strings outside the registry", () => {
    const ids = Object.keys(FEATURES).join("|");
    const patterns = [
      new RegExp(
        `(?:features?|featureSet|enabledFeatures?)\\??\\.has\\(\\s*["'](${ids})["']\\s*\\)`,
        "g",
      ),
      new RegExp(
        `(?:hasFeature|requireFeature|featureMessage)\\(\\s*["'](${ids})["']`,
        "g",
      ),
      new RegExp(`hasFeature\\(\\s*[^,()]+,\\s*["'](${ids})["']`, "g"),
      new RegExp(`profilesWithFeature\\(\\s*[^,]+,\\s*["'](${ids})["']`, "g"),
    ];
    const violations: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (path.relative("src", full) !== "dialect") walk(full);
          continue;
        }
        if (!entry.name.endsWith(".ts")) continue;
        const text = fs.readFileSync(full, "utf8");
        for (const pattern of patterns) {
          for (const match of text.matchAll(pattern)) {
            const line = text.slice(0, match.index).split("\n").length;
            violations.push(`${path.relative(process.cwd(), full)}:${line}`);
          }
        }
      }
    };
    walk("src");
    expect(violations).toEqual([]);
  });
});
