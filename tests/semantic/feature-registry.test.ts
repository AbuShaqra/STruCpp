// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The feature registry is the single source of truth: KNOWN_FEATURES,
 * DEFAULT_FEATURES and profile validation derive from it; the docs/DIALECTS.md
 * table is checked against it (ids, order and default-set markers).
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import {
  FEATURES,
  KNOWN_FEATURES,
  DEFAULT_FEATURES,
  DEFAULT_PROFILE,
  IEC_PROFILE,
  resolveDialect,
} from "../../src/dialect.js";
import * as api from "../../src/index.js";

const EXPECTED_FEATURE_IDS = [
  "program_methods",
  "pointer_to",
  "reference_to",
  "ref_assign",
  "self_caret",
  "property",
  "postfix_enum_base",
  "named_global_lists",
  "struct_extends",
  "union",
  "fb_init",
  "trunc_dint",
  "interface_zero",
  "end_semicolon_optional",
  "conditional_pragmas",
  "vendor_operators",
  "type_colon_optional",
  "conditional_return",
  "platform_types",
  "bit_type",
  "string_default_80",
  "fb_property",
  "st_actions",
  "bare_self_caret",
  "enum_dot_qualify",
  "struct_compare",
  "dynamic_memory",
  "var_inst",
  "call_result_access",
  "library_namespaces",
  "inline_array_result",
  "query_interface",
  "query_pointer",
  "omitted_named_args",
  "trailing_call_commas",
  "empty_init_parens",
  "empty_array_literals",
  "short_circuit_boolean_ops",
  "contextual_keyword_names",
  "method_internal_visibility",
  "statement_labels",
  "permissive_for",
];

const DEFAULT_FEATURE_IDS = [
  "bare_self_caret",
  "contextual_keyword_names",
  "dynamic_memory",
  "empty_array_literals",
  "empty_init_parens",
  "enum_dot_qualify",
  "fb_property",
  "method_internal_visibility",
  "omitted_named_args",
  "permissive_for",
  "pointer_to",
  "ref_assign",
  "reference_to",
  "short_circuit_boolean_ops",
  "st_actions",
  "statement_labels",
  "struct_compare",
  "trailing_call_commas",
  "var_inst",
];

describe("feature registry", () => {
  it("lists every feature in registry order", () => {
    expect(KNOWN_FEATURES).toEqual(EXPECTED_FEATURE_IDS);
    expect(Object.keys(FEATURES)).toEqual(EXPECTED_FEATURE_IDS);
    expect(Object.isFrozen(FEATURES)).toBe(true);
    expect(Object.isFrozen(FEATURES.pointer_to)).toBe(true);
    expect(Object.isFrozen(KNOWN_FEATURES)).toBe(true);
  });

  it("gives every descriptor its own id, a summary and constructs", () => {
    for (const id of KNOWN_FEATURES) {
      const def = FEATURES[id];
      expect(def.id).toBe(id);
      expect(def.summary.length).toBeGreaterThan(0);
      expect(def.constructs.length).toBeGreaterThan(0);
      for (const construct of def.constructs) {
        expect(construct.length).toBeGreaterThan(0);
      }
    }
  });

  it("derives DEFAULT_FEATURES from the default profile", () => {
    expect(DEFAULT_PROFILE.id).toBe("default");
    expect([...DEFAULT_PROFILE.features].sort()).toEqual(DEFAULT_FEATURE_IDS);
    expect([...DEFAULT_FEATURES].sort()).toEqual(DEFAULT_FEATURE_IDS);
    expect(IEC_PROFILE.features).toEqual([]);
  });

  it("re-exports the registry and built-in profiles from the package index", () => {
    expect(api.FEATURES).toBe(FEATURES);
    expect(api.DEFAULT_PROFILE).toBe(DEFAULT_PROFILE);
    expect(api.KNOWN_FEATURES).toBe(KNOWN_FEATURES);
  });

  it("derives profile validation from the registry", () => {
    const known = KNOWN_FEATURES.join(", ");
    expect(() => resolveDialect({ features: ["+not_a_feature"] })).toThrow(
      `unknown feature 'not_a_feature' in --feature (known: ${known})`,
    );
  });
});

describe("docs/DIALECTS.md feature table", () => {
  const doc = fs.readFileSync(
    path.join(__dirname, "../../docs/DIALECTS.md"),
    "utf8",
  );
  const start = doc.indexOf("\n## Features\n");
  const end = doc.indexOf("\n### ", start);
  const section = start >= 0 && end > start ? doc.slice(start, end) : "";
  const rows = [
    ...section.matchAll(/^\| `([a-z0-9_]+)`\s*\|\s*([^|]*?)\s*\|\s*$/gm),
  ].map((m) => ({ id: m[1]!, enables: m[2]! }));

  it("has one row per registered feature, in registry order", () => {
    expect(rows.map((r) => r.id)).toEqual([...KNOWN_FEATURES]);
  });

  it("describes every feature", () => {
    for (const row of rows) {
      expect(row.enables.length).toBeGreaterThan(0);
    }
  });

  it("marks exactly the default feature set", () => {
    const marked = rows
      .filter((row) => row.enables.includes("(default set)"))
      .map((row) => row.id)
      .sort();
    expect(marked).toEqual([...DEFAULT_FEATURES].sort());
  });

  it("describes each feature from its registry entry", () => {
    for (const row of rows) {
      const def = FEATURES[row.id as keyof typeof FEATURES];
      const marker = DEFAULT_FEATURES.has(def.id as keyof typeof FEATURES)
        ? " (default set)"
        : "";
      expect(row.enables).toBe(`${def.docs ?? def.summary}${marker}`);
    }
  });
});
