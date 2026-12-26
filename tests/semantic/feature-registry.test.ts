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
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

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
  "var_stat",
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
  "statement_labels",
  "permissive_for",
  "property_header_semicolon",
  "trailing_enum_commas",
  "set_reset_assignments",
  "enum_integer_ops",
  "global_scope_operator",
  "repeated_semicolons",
  "case_else_anywhere",
  "repeated_named_args",
  "integer_into_pointer",
  "mixed_pointer_selection",
  "unused_declarations",
  "enum_conversions",
  "constant_addresses",
  "memory_builtins",
  "library_inout_arguments",
  "reference_property_writes",
  "generic_inputs",
  "array_of_arrays",
  "void_call_results",
  "action_arguments",
  "char_integer_compare",
  "fb_input_read",
  "default_var_external_access",
  "qualified_only_attribute",
  "bit_variables",
  "differing_signatures",
  "accessor_parameters",
  "string_reference_lengths",
  "literal_references",
  "reference_zero",
  "null_as_number",
  "unsigned_not",
  "signed_negation",
  "inline_subranges",
  "inline_enum_elements",
  "string_byte_index",
  "sizeof_bounds",
  "string_length_expressions",
  "same_width_comparison",
  "sibling_field_defaults",
  "unsigned_arithmetic",
  "unsigned_abs",
  "action_override",
  "enum_as_number",
  "strict_enumerations",
  "var_in_out_constant",
  "dynamic_creation_attribute",
  "word_counters",
  "chained_assignments",
  "persistent_variables",
  "address_words",
  "standard_parameter_names",
  "pou_header_semicolon",
  "duration_unit_fractions",
  "no_negated_outputs",
  "plain_en_eno",
  "property_over_method",
  "method_under_property",
  "no_new_user_type_arrays",
  "fb_exit",
  "multiline_strings",
  "bit_conversions_by_value",
  "no_first_falling_edge",
  "empty_constructs",
  "task_without_priority",
  "for_any_variable",
  "derived_pointer_inouts",
  "no_positional_block_arguments",
  "enum_bit_patterns",
  "no_ltime_timer_presets",
  "required_function_inputs",
  "constant_bit_access",
  "pointer_time_conversions",
  "accessor_access_specifiers",
  "pou_access_specifiers",
  "interface_access_specifiers",
  "library_internal_access",
  "any_to_conversions",
  "empty_arrays",
  "assignment_expressions",
];

const DEFAULT_FEATURE_IDS = [
  "action_arguments",
  "address_words",
  "array_of_arrays",
  "bare_self_caret",
  "bit_conversions_by_value",
  "chained_assignments",
  "char_integer_compare",
  "constant_bit_access",
  "contextual_keyword_names",
  "default_var_external_access",
  "duration_unit_fractions",
  "dynamic_memory",
  "empty_array_literals",
  "empty_constructs",
  "empty_init_parens",
  "enum_dot_qualify",
  "enum_integer_ops",
  "fb_input_read",
  "fb_property",
  "generic_inputs",
  "library_inout_arguments",
  "memory_builtins",
  "multiline_strings",
  "no_first_falling_edge",
  "omitted_named_args",
  "permissive_for",
  "persistent_variables",
  "pointer_to",
  "pou_header_semicolon",
  "property_header_semicolon",
  "qualified_only_attribute",
  "ref_assign",
  "reference_property_writes",
  "reference_to",
  "required_function_inputs",
  "set_reset_assignments",
  "short_circuit_boolean_ops",
  "st_actions",
  "standard_parameter_names",
  "statement_labels",
  "struct_compare",
  "task_without_priority",
  "trailing_call_commas",
  "trailing_enum_commas",
  "var_in_out_constant",
  "var_inst",
  "void_call_results",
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

describe("docs/DIALECT_FEATURES.md feature registry", () => {
  const doc = fs.readFileSync(
    path.join(__dirname, "../../docs/DIALECT_FEATURES.md"),
    "utf8",
  );
  const start = doc.indexOf("<!-- DIALECT_FEATURE_REGISTRY_START -->");
  const end = doc.indexOf("<!-- DIALECT_FEATURE_REGISTRY_END -->", start);
  const section = start >= 0 && end > start ? doc.slice(start, end) : "";
  const rows = [
    ...section.matchAll(
      /^\| `([a-z0-9_]+)`\s*\|((?:\s*(?:yes|no)\s*\|)+)\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*$/gm,
    ),
  ].map((m) => ({
    id: m[1]!,
    on: m[2]!.match(/yes|no/g)!,
    enables: m[3]!,
    constructs: m[4]!,
  }));
  const twincat = resolveDialect(TWINCAT_PROFILE, nodeDialectIO.readFile);
  const columns = [
    { title: "`iec-3`", ...resolveDialect({ dialect: "iec-3" }) },
    { title: "No dialect", ...resolveDialect({}) },
    { title: "`twincat3`", ...twincat },
  ];

  it("has a column for each dialect, with its features and libraries", () => {
    const cells = (start: string): string[] =>
      section
        .split(/\r?\n/)
        .find((l) => l.startsWith(`| ${start}`))!
        .split("|")
        .slice(2, -1)
        .map((c) => c.trim());
    expect(cells("Feature ")).toEqual([
      ...columns.map((c) => c.title),
      "Enables",
      "Constructs",
    ]);
    expect(cells("Features on")).toEqual(
      columns.map((c) => String(c.features.size)),
    );
    expect(cells("Libraries")).toEqual([
      "none",
      "`twincat3-memory`",
      "`twincat3-standard`, `twincat3-memory`",
    ]);
  });

  it("has one row per registered feature, in registry order", () => {
    expect(rows.map((r) => r.id)).toEqual([...KNOWN_FEATURES]);
  });

  it("matches each descriptor and dialect", () => {
    for (const row of rows) {
      const def = FEATURES[row.id as keyof typeof FEATURES];
      const enables = (def.docs ?? def.summary).replaceAll(
        "](#",
        "](DIALECTS.md#",
      );
      const constructs = def.constructs.map((c) => `\`${c}\``).join(", ");
      expect(row.enables).toBe(enables);
      expect(row.constructs).toBe(constructs);
      expect(row.on).toEqual(
        columns.map((c) =>
          c.features.has(def.id as keyof typeof FEATURES) ? "yes" : "no",
        ),
      );
    }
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
