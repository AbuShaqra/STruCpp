/**
 * Dialect profiles: resolveDialect with injected file access, so every case
 * is pure (no file system).
 */
import { describe, it, expect } from "vitest";
import {
  resolveDialect,
  profilesWithFeature,
  DialectError,
  DEFAULT_FEATURES,
  KNOWN_FEATURES,
  IEC_PROFILE,
  type DialectRequest,
  type ResolvedDialect,
} from "../../src/dialect.js";
import { SemanticAnalyzer } from "../../src/semantic/analyzer.js";

/** An in-memory folder tree: path -> file text. */
function fakeFs(files: Record<string, string>): {
  readFile: (p: string) => string;
  listDir: (d: string) => string[];
} {
  return {
    readFile: (p) => {
      const text = files[p];
      if (text === undefined) throw new Error(`ENOENT: ${p}`);
      return text;
    },
    listDir: (d) => {
      const prefix = d.endsWith("/") ? d : `${d}/`;
      const names = Object.keys(files)
        .filter((p) => p.startsWith(prefix))
        .map((p) => p.slice(prefix.length))
        .filter((n) => !n.includes("/"));
      if (names.length === 0) throw new Error(`ENOENT: ${d}`);
      return names;
    },
  };
}

function profile(o: Record<string, unknown>): string {
  return JSON.stringify({ name: String(o.id), semantics: {}, ...o });
}

function resolve(
  req: DialectRequest,
  files: Record<string, string> = {},
): ResolvedDialect {
  const io = fakeFs(files);
  return resolveDialect(req, io.readFile, io.listDir);
}

function errorOf(fn: () => unknown): DialectError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(DialectError);
    return e as DialectError;
  }
  throw new Error("expected a DialectError");
}

const VENDOR_A = profile({
  id: "vendor-a",
  extends: "iec-3",
  features: ["program_methods", "pointer_to", "reference_to", "ref_assign"],
});

const DEFAULT_SORTED = [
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

describe("resolveDialect", () => {
  it("no flag gives the default set", () => {
    const d = resolveDialect({});
    expect(d.id).toBeNull();
    expect([...d.features].sort()).toEqual(DEFAULT_SORTED);
    expect(d.features).toEqual(new Set(DEFAULT_FEATURES));
    expect(d.loaded).toEqual([]);
  });

  it("self_caret is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("self_caret");
    expect(DEFAULT_FEATURES.has("self_caret")).toBe(false);
    expect(resolveDialect({ features: ["+self_caret"] }).features).toContain(
      "self_caret",
    );
  });

  it("call_result_access is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("call_result_access");
    expect(DEFAULT_FEATURES.has("call_result_access")).toBe(false);
    expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(
      "call_result_access",
    );
    expect(
      resolveDialect({ features: ["+call_result_access"] }).features,
    ).toContain("call_result_access");
  });
  it("library_namespaces is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("library_namespaces");
    expect(DEFAULT_FEATURES.has("library_namespaces")).toBe(false);
    expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(
      "library_namespaces",
    );
    expect(
      resolveDialect({ features: ["+library_namespaces"] }).features,
    ).toContain("library_namespaces");
  });

  it("property is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("property");
    expect(DEFAULT_FEATURES.has("property")).toBe(false);
    expect(resolveDialect({ features: ["+property"] }).features).toContain(
      "property",
    );
  });

  it("postfix_enum_base is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("postfix_enum_base");
    expect(DEFAULT_FEATURES.has("postfix_enum_base")).toBe(false);
    expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(
      "postfix_enum_base",
    );
    expect(
      resolveDialect({ features: ["+postfix_enum_base"] }).features,
    ).toContain("postfix_enum_base");
  });

  it("named_global_lists is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("named_global_lists");
    expect(DEFAULT_FEATURES.has("named_global_lists")).toBe(false);
    expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(
      "named_global_lists",
    );
    expect(
      resolveDialect({ features: ["+named_global_lists"] }).features,
    ).toContain("named_global_lists");
  });

  it("struct_extends is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("struct_extends");
    expect(DEFAULT_FEATURES.has("struct_extends")).toBe(false);
    expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(
      "struct_extends",
    );
    expect(
      resolveDialect({ features: ["+struct_extends"] }).features,
    ).toContain("struct_extends");
  });

  it("union is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("union");
    expect(DEFAULT_FEATURES.has("union")).toBe(false);
    expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(
      "union",
    );
    expect(resolveDialect({ features: ["+union"] }).features).toContain(
      "union",
    );
  });

  it("fb_init is known but in neither the default set nor iec-3", () => {
    expect(KNOWN_FEATURES).toContain("fb_init");
    expect(DEFAULT_FEATURES.has("fb_init")).toBe(false);
    expect(resolveDialect({ dialect: "iec-3" }).features).not.toContain(
      "fb_init",
    );
    expect(resolveDialect({ features: ["+fb_init"] }).features).toContain(
      "fb_init",
    );
  });

  it("iec-3 has no vendor features", () => {
    const d = resolveDialect({ dialect: "iec-3" });
    expect(d.id).toBe("iec-3");
    expect(d.features.size).toBe(0);
    expect(IEC_PROFILE).toEqual({
      id: "iec-3",
      name: "IEC 61131-3 Ed. 3 (2013)",
      features: [],
      semantics: {},
    });
  });

  it("the default is no profile, not iec-3, and keeps its features", () => {
    const d = resolveDialect({});
    expect(d.id).toBeNull();
    expect([...d.features].sort()).toEqual(DEFAULT_SORTED);
    expect(resolveDialect({ dialect: "iec-3" }).features.size).toBe(0);
  });

  it("the id 'iec' is refused with a hint naming iec-3", () => {
    expect(errorOf(() => resolveDialect({ dialect: "iec" })).message).toBe(
      "unknown dialect 'iec' (known: iec-3); the IEC 61131-3 Ed. 3 profile is 'iec-3'",
    );
    const e = errorOf(() =>
      resolve(
        { dialect: "iec", dialectPath: ["dir"] },
        { "dir/vendor-a.json": VENDOR_A },
      ),
    );
    expect(e.message).toBe(
      "unknown dialect 'iec' (known: iec-3, vendor-a); the IEC 61131-3 Ed. 3 profile is 'iec-3'",
    );
  });

  it("a profile extending 'iec' is refused with a hint naming iec-3", () => {
    const old = profile({ id: "old", extends: "iec", features: [] });
    expect(
      errorOf(() =>
        resolve({ dialectFiles: ["p/old.json"] }, { "p/old.json": old }),
      ).message,
    ).toBe(
      "dialect 'old': extends 'iec', which is not loaded; the IEC 61131-3 Ed. 3 profile is 'iec-3'",
    );
    expect(
      errorOf(() =>
        resolveDialect({
          dialect: {
            id: "obj",
            name: "Obj",
            extends: "iec",
            features: [],
            semantics: {},
          },
        }),
      ).message,
    ).toBe(
      "dialect 'obj': extends 'iec', which is not loaded; the IEC 61131-3 Ed. 3 profile is 'iec-3'",
    );
  });

  it("a loaded profile whose own id is 'iec' is refused as reserved", () => {
    const own = profile({ id: "iec", features: ["pointer_to"] });
    expect(
      errorOf(() =>
        resolve({ dialectFiles: ["p/x.json"] }, { "p/x.json": own }),
      ).message,
    ).toBe(
      "dialect file p/x.json: the id 'iec' is reserved; the IEC 61131-3 Ed. 3 profile is 'iec-3'",
    );
    expect(
      resolve(
        { dialect: "iec-3", dialectPath: ["dir"] },
        { "dir/iec.json": own },
      ).warnings,
    ).toEqual([
      "dialect file dir/iec.json: the id 'iec' is reserved; the IEC 61131-3 Ed. 3 profile is 'iec-3'; it is not selected, so it is skipped",
    ]);
    expect(
      errorOf(() =>
        resolveDialect({
          dialect: { id: "iec", name: "Mine", features: [], semantics: {} },
        }),
      ).message,
    ).toBe(
      "dialect 'iec': the id 'iec' is reserved; the IEC 61131-3 Ed. 3 profile is 'iec-3'",
    );
  });

  it("the id 'default' is reserved and not selectable", () => {
    const own = profile({ id: "default", features: ["pointer_to"] });
    expect(
      errorOf(() =>
        resolve({ dialectFiles: ["p/x.json"] }, { "p/x.json": own }),
      ).message,
    ).toBe(
      "dialect file p/x.json: the id 'default' is reserved for the built-in default feature set",
    );
    expect(errorOf(() => resolveDialect({ dialect: "default" })).message).toBe(
      "unknown dialect 'default' (known: iec-3)",
    );
    expect(
      errorOf(() =>
        resolveDialect({
          dialect: {
            id: "default",
            name: "Default",
            features: [],
            semantics: {},
          },
        }),
      ).message,
    ).toBe(
      "dialect 'default': the id 'default' is reserved for the built-in default feature set",
    );
  });

  it("an unknown id other than 'iec' gets no iec-3 hint", () => {
    expect(errorOf(() => resolveDialect({ dialect: "iec-4" })).message).toBe(
      "unknown dialect 'iec-4' (known: iec-3)",
    );
  });

  it("a file profile extending iec-3 adds its features", () => {
    const d = resolve(
      { dialectFiles: ["p/mine.json"] },
      {
        "p/mine.json": profile({
          id: "mine",
          extends: "iec-3",
          features: ["program_methods"],
        }),
      },
    );
    expect(d.id).toBe("mine");
    expect([...d.features]).toEqual(["program_methods"]);
    expect(d.loaded.map((p) => p.id)).toEqual(["mine"]);
  });

  it("--dialect picks a profile from --dialect-path", () => {
    const d = resolve(
      { dialect: "vendor-a", dialectPath: ["dir"] },
      {
        "dir/vendor-a.json": VENDOR_A,
        "dir/other.json": profile({ id: "other", features: [] }),
      },
    );
    expect(d.id).toBe("vendor-a");
    expect([...d.features].sort()).toEqual([
      "pointer_to",
      "program_methods",
      "ref_assign",
      "reference_to",
    ]);
  });

  it("an extends child inherits the parent's features", () => {
    const d = resolve(
      { dialect: "child", dialectPath: ["dir"] },
      {
        "dir/vendor-a.json": VENDOR_A,
        "dir/child.json": profile({
          id: "child",
          extends: "vendor-a",
          features: [],
        }),
      },
    );
    expect(d.features.has("program_methods")).toBe(true);
  });

  it("--feature -pointer_to removes from the default set", () => {
    const d = resolveDialect({ features: ["-pointer_to"] });
    expect(d.id).toBeNull();
    expect([...d.features].sort()).toEqual(
      DEFAULT_SORTED.filter((f) => f !== "pointer_to"),
    );
  });

  it("--feature +program_methods under iec-3 adds it", () => {
    const d = resolveDialect({
      dialect: "iec-3",
      features: ["+program_methods"],
    });
    expect([...d.features]).toEqual(["program_methods"]);
    const bare = resolveDialect({ dialect: "iec-3", features: ["ref_assign"] });
    expect([...bare.features]).toEqual(["ref_assign"]);
  });

  it("--feature overrides apply in order", () => {
    const d = resolveDialect({
      dialect: "iec-3",
      features: ["+pointer_to", "-pointer_to", "+ref_assign"],
    });
    expect([...d.features]).toEqual(["ref_assign"]);
  });

  it("an unknown --feature is an error", () => {
    expect(errorOf(() => resolveDialect({ features: ["+goto"] })).message).toBe(
      "unknown feature 'goto' in --feature (known: program_methods, pointer_to, reference_to, ref_assign, self_caret, property, postfix_enum_base, named_global_lists, struct_extends, union, fb_init, trunc_dint, interface_zero, end_semicolon_optional, conditional_pragmas, vendor_operators, type_colon_optional, conditional_return, platform_types, bit_type, string_default_80, fb_property, st_actions, bare_self_caret, enum_dot_qualify, struct_compare, var_stat, dynamic_memory, var_inst, call_result_access, library_namespaces, inline_array_result, query_interface, query_pointer, omitted_named_args, trailing_call_commas, empty_init_parens, empty_array_literals, short_circuit_boolean_ops, contextual_keyword_names, statement_labels, permissive_for, property_header_semicolon, trailing_enum_commas, set_reset_assignments, enum_integer_ops, global_scope_operator, repeated_semicolons, case_else_anywhere, repeated_named_args, integer_into_pointer, mixed_pointer_selection, unused_declarations, enum_conversions, constant_addresses, memory_builtins, library_inout_arguments, reference_property_writes, generic_inputs, array_of_arrays, void_call_results, action_arguments, char_integer_compare, fb_input_read, default_var_external_access, qualified_only_attribute, bit_variables, differing_signatures, accessor_parameters, string_reference_lengths, literal_references, reference_zero, null_as_number, unsigned_not, signed_negation, inline_subranges, inline_enum_elements, string_byte_index, sizeof_bounds, string_length_expressions, same_width_comparison, sibling_field_defaults, unsigned_arithmetic, unsigned_abs, action_override, enum_as_number, strict_enumerations, var_in_out_constant, dynamic_creation_attribute, word_counters, chained_assignments, persistent_variables, address_words, standard_parameter_names, pou_header_semicolon, duration_unit_fractions, no_negated_outputs, plain_en_eno, property_over_method, method_under_property, no_new_user_type_arrays, fb_exit, multiline_strings, bit_conversions_by_value, no_first_falling_edge, empty_constructs, task_without_priority, for_any_variable, derived_pointer_inouts, no_positional_block_arguments, enum_bit_patterns, no_ltime_timer_presets, required_function_inputs, constant_bit_access, pointer_time_conversions, accessor_access_specifiers, pou_access_specifiers, interface_access_specifiers, library_internal_access, any_to_conversions, empty_arrays, assignment_expressions)",
    );
  });

  it("unknown feature in a file is an error naming the file", () => {
    const e = errorOf(() =>
      resolve(
        { dialectFiles: ["p/x.json"] },
        { "p/x.json": profile({ id: "x", features: ["goto"] }) },
      ),
    );
    expect(e.message).toBe(
      "unknown feature 'goto' in dialect file p/x.json (known: program_methods, pointer_to, reference_to, ref_assign, self_caret, property, postfix_enum_base, named_global_lists, struct_extends, union, fb_init, trunc_dint, interface_zero, end_semicolon_optional, conditional_pragmas, vendor_operators, type_colon_optional, conditional_return, platform_types, bit_type, string_default_80, fb_property, st_actions, bare_self_caret, enum_dot_qualify, struct_compare, var_stat, dynamic_memory, var_inst, call_result_access, library_namespaces, inline_array_result, query_interface, query_pointer, omitted_named_args, trailing_call_commas, empty_init_parens, empty_array_literals, short_circuit_boolean_ops, contextual_keyword_names, statement_labels, permissive_for, property_header_semicolon, trailing_enum_commas, set_reset_assignments, enum_integer_ops, global_scope_operator, repeated_semicolons, case_else_anywhere, repeated_named_args, integer_into_pointer, mixed_pointer_selection, unused_declarations, enum_conversions, constant_addresses, memory_builtins, library_inout_arguments, reference_property_writes, generic_inputs, array_of_arrays, void_call_results, action_arguments, char_integer_compare, fb_input_read, default_var_external_access, qualified_only_attribute, bit_variables, differing_signatures, accessor_parameters, string_reference_lengths, literal_references, reference_zero, null_as_number, unsigned_not, signed_negation, inline_subranges, inline_enum_elements, string_byte_index, sizeof_bounds, string_length_expressions, same_width_comparison, sibling_field_defaults, unsigned_arithmetic, unsigned_abs, action_override, enum_as_number, strict_enumerations, var_in_out_constant, dynamic_creation_attribute, word_counters, chained_assignments, persistent_variables, address_words, standard_parameter_names, pou_header_semicolon, duration_unit_fractions, no_negated_outputs, plain_en_eno, property_over_method, method_under_property, no_new_user_type_arrays, fb_exit, multiline_strings, bit_conversions_by_value, no_first_falling_edge, empty_constructs, task_without_priority, for_any_variable, derived_pointer_inouts, no_positional_block_arguments, enum_bit_patterns, no_ltime_timer_presets, required_function_inputs, constant_bit_access, pointer_time_conversions, accessor_access_specifiers, pou_access_specifiers, interface_access_specifiers, library_internal_access, any_to_conversions, empty_arrays, assignment_expressions)",
    );
  });

  it("unknown dialect lists the known ids", () => {
    const e = errorOf(() =>
      resolve(
        { dialect: "nope", dialectPath: ["dir"] },
        { "dir/vendor-a.json": VENDOR_A },
      ),
    );
    expect(e.message).toBe("unknown dialect 'nope' (known: iec-3, vendor-a)");
    expect(errorOf(() => resolveDialect({ dialect: "nope" })).message).toBe(
      "unknown dialect 'nope' (known: iec-3)",
    );
  });

  it("extends cycle is an error", () => {
    const e = errorOf(() =>
      resolve(
        { dialect: "a", dialectPath: ["dir"] },
        {
          "dir/a.json": profile({ id: "a", extends: "b", features: [] }),
          "dir/b.json": profile({ id: "b", extends: "a", features: [] }),
        },
      ),
    );
    expect(e.message).toBe("dialect 'a': extends cycle a -> b -> a");
  });

  it("a missing extends target is an error", () => {
    const e = errorOf(() =>
      resolve(
        { dialectFiles: ["p/a.json"] },
        { "p/a.json": profile({ id: "a", extends: "ghost", features: [] }) },
      ),
    );
    expect(e.message).toBe("dialect 'a': extends 'ghost', which is not loaded");
  });

  it("invalid JSON is an error naming the file", () => {
    const e = errorOf(() =>
      resolve({ dialectFiles: ["p/a.json"] }, { "p/a.json": "{ not json" }),
    );
    expect(e.message).toMatch(/^dialect file p\/a\.json: /);
  });

  it("semantics keys are refused", () => {
    const e = errorOf(() =>
      resolve(
        { dialectFiles: ["p/a.json"] },
        {
          "p/a.json": JSON.stringify({
            id: "a",
            name: "A",
            features: [],
            semantics: { trunc_result: "INT" },
          }),
        },
      ),
    );
    expect(e.message).toBe(
      "dialect file p/a.json: semantics key 'trunc_result' is not known",
    );
  });

  it("id must match the file name in --dialect-path", () => {
    const e = errorOf(() =>
      resolve(
        { dialect: "vendor-b", dialectPath: ["dir"] },
        { "dir/vendor-b.json": VENDOR_A },
      ),
    );
    expect(e.message).toBe(
      "dialect file dir/vendor-b.json: id 'vendor-a' does not match the file name",
    );
    // --dialect-file has no such rule
    const d = resolve(
      { dialectFiles: ["p/any.json"] },
      { "p/any.json": VENDOR_A },
    );
    expect(d.id).toBe("vendor-a");
  });

  it("loaded lists every profile in --dialect-path", () => {
    const d = resolve(
      { dialectPath: ["d1", "d2"] },
      {
        "d1/vendor-a.json": VENDOR_A,
        "d1/notes.txt": "not a profile",
        "d2/zeta.json": profile({ id: "zeta", features: [] }),
        "d2/beta.json": profile({ id: "beta", features: ["ref_assign"] }),
      },
    );
    expect(d.id).toBeNull();
    expect(d.features).toEqual(new Set(DEFAULT_FEATURES));
    expect(d.loaded.map((p) => p.id)).toEqual(["vendor-a", "beta", "zeta"]);
  });

  it("profilesWithFeature is sorted", () => {
    const d = resolve(
      { dialectPath: ["dir"] },
      {
        "dir/zz.json": profile({ id: "zz", features: ["pointer_to"] }),
        "dir/aa.json": profile({ id: "aa", features: ["pointer_to"] }),
        "dir/mm.json": profile({ id: "mm", features: [] }),
      },
    );
    expect(profilesWithFeature(d, "pointer_to")).toEqual(["aa", "zz"]);
    expect(profilesWithFeature(d, "program_methods")).toEqual([]);
  });

  it("profilesWithFeature names a profile that only inherits the feature", () => {
    const d = resolve(
      { dialectPath: ["dir"] },
      {
        "dir/vendor-a.json": VENDOR_A,
        "dir/child.json": profile({
          id: "child",
          extends: "vendor-a",
          features: [],
        }),
      },
    );
    expect(profilesWithFeature(d, "program_methods")).toEqual([
      "child",
      "vendor-a",
    ]);
  });

  it("a bad file in --dialect-path that is not selected is skipped with a warning", () => {
    const d = resolve(
      { dialect: "vendor-a", dialectPath: ["dir"] },
      {
        "dir/vendor-a.json": VENDOR_A,
        "dir/broken.json": profile({ id: "broken", features: ["goto"] }),
      },
    );
    expect(d.id).toBe("vendor-a");
    expect(d.warnings).toHaveLength(1);
    expect(d.warnings[0]).toMatch(
      /^unknown feature 'goto' in dialect file dir\/broken\.json .*; it is not selected, so it is skipped$/,
    );
    const iec = resolve(
      { dialect: "iec-3", dialectPath: ["dir"] },
      { "dir/broken.json": "[" },
    );
    expect(iec.id).toBe("iec-3");
    expect(iec.warnings[0]).toMatch(/^dialect file dir\/broken\.json: /);
    // selected, it stops the resolution
    expect(
      errorOf(() =>
        resolve(
          { dialect: "broken", dialectPath: ["dir"] },
          {
            "dir/broken.json": "[",
          },
        ),
      ).message,
    ).toMatch(/^dialect file dir\/broken\.json: /);
    // a selected profile that extends a skipped one names why it was skipped
    expect(
      errorOf(() =>
        resolve(
          { dialect: "child", dialectPath: ["dir"] },
          {
            "dir/broken.json": "[",
            "dir/child.json": profile({
              id: "child",
              extends: "broken",
              features: [],
            }),
          },
        ),
      ).message,
    ).toMatch(
      /^dialect 'child': extends 'broken', which is skipped \(dialect file dir\/broken\.json: /,
    );
  });

  it("loads one file reached twice once, with or without a real-path reader", () => {
    const a = profile({ id: "va", features: ["pointer_to"] });
    const files = { "d/va.json": a };
    const io = fakeFs(files);
    const real = (p: string): string =>
      p.replace(/^\.\//, "").replace(/\/$/, "");
    for (const req of [
      { dialectPath: ["d", "d"] },
      { dialectPath: ["d", "./d/"], dialect: "va" },
      { dialectFiles: ["d/va.json"], dialectPath: ["d"] },
      { dialectFiles: ["d/va.json", "./d/va.json"] },
    ] as DialectRequest[]) {
      for (const withReal of [false, true]) {
        const d = resolveDialect(
          req,
          io.readFile,
          (dir) => io.listDir(real(dir)),
          withReal ? real : undefined,
        );
        expect(d.loaded.map((p) => p.id)).toEqual(["va"]);
        expect(d.warnings).toEqual([]);
      }
    }
    // the same id in two different files stays an error
    expect(
      errorOf(() =>
        resolve(
          { dialectFiles: ["p/va.json"], dialectPath: ["d"] },
          {
            ...files,
            "p/va.json": a,
          },
        ),
      ).message,
    ).toBe(
      "dialect 'va' is defined twice: by dialect file p/va.json and by dialect file d/va.json",
    );
  });

  it("treats a profile selected as the single file like one selected by --dialect", () => {
    const files = {
      "p/va.json": profile({ id: "x", features: [] }),
      "e/va.json": "{oops",
    };
    // the folder's broken va.json is not the selection (x is): a warning
    expect(
      resolve({ dialectFiles: ["p/va.json"], dialectPath: ["e"] }, files)
        .warnings,
    ).toHaveLength(1);
    const broken = {
      "p/va.json": profile({ id: "va", features: [] }),
      "e/va.json": "{oops",
    };
    expect(
      errorOf(() =>
        resolve({ dialectFiles: ["p/va.json"], dialectPath: ["e"] }, broken),
      ).message,
    ).toMatch(/^dialect file e\/va\.json: /);
  });

  it("folds the case of paths when told to, as on Windows", () => {
    const files: Record<string, string> = { "c:/w/d/foo.json": '{"id":"foo"}' };
    const lower = (p: string): string => p.replace(/\\/g, "/").toLowerCase();
    const readFile = (p: string): string => {
      const v = files[lower(p)];
      if (v === undefined) throw new Error(`ENOENT ${p}`);
      return v;
    };
    const listDir = (d: string): string[] =>
      lower(d).replace(/\/$/, "") === "c:/w/d" ? ["foo.json"] : [];
    const keepCase = (p: string): string => p.replace(/\//g, "\\");
    for (const [req, real] of [
      [
        { dialectFiles: ["C:\\w\\d\\foo.json", "c:\\w\\d\\foo.json"] },
        undefined,
      ],
      [
        { dialectFiles: ["C:\\W\\D\\foo.json"], dialectPath: ["c:\\w\\d"] },
        undefined,
      ],
      [
        { dialectFiles: ["C:\\w\\d\\foo.json"], dialectPath: ["c:\\w\\d"] },
        keepCase,
      ],
    ] as Array<[DialectRequest, ((p: string) => string) | undefined]>) {
      expect(resolveDialect(req, readFile, listDir, real, true).id).toBe("foo");
      expect(
        errorOf(() => resolveDialect(req, readFile, listDir, real)).message,
      ).toMatch(/^dialect 'foo' is defined twice/);
    }
  });

  it("stops on a broken folder twin of a profile selected as an object", () => {
    const files = { "b/foo.json": "{oops" };
    expect(
      errorOf(() =>
        resolve(
          {
            dialect: JSON.parse(profile({ id: "foo", features: [] })),
            dialectPath: ["b"],
          },
          files,
        ),
      ).message,
    ).toMatch(/^dialect file b\/foo\.json: /);
    // another broken file in the folder is only skipped
    expect(
      resolve(
        {
          dialect: JSON.parse(profile({ id: "bar", features: [] })),
          dialectPath: ["b"],
        },
        files,
      ).warnings,
    ).toHaveLength(1);
  });

  it("accepts the built-in profile itself under its id", () => {
    expect(resolveDialect({ dialect: IEC_PROFILE }).id).toBe("iec-3");
    const d = resolve(
      { dialectFiles: ["p/i.json"] },
      { "p/i.json": JSON.stringify({ id: "iec-3" }) },
    );
    expect(d.id).toBe("iec-3");
    expect(d.features.size).toBe(0);
    expect(d.loaded).toEqual([]);
  });

  it("refuses a profile file that takes the built-in id iec-3", () => {
    const fake = profile({ id: "iec-3", features: ["program_methods"] });
    const message =
      'dialect file p/fake.json: the id \'iec-3\' is the built-in profile\'s; a profile that differs from it needs its own id and "extends": "iec-3"';
    expect(
      errorOf(() =>
        resolve({ dialectFiles: ["p/fake.json"] }, { "p/fake.json": fake }),
      ).message,
    ).toBe(message);
    expect(
      errorOf(() =>
        resolveDialect({
          dialect: { id: "iec-3", name: "x", features: [], semantics: {} },
        }),
      ).message,
    ).toMatch(/the id 'iec-3' is the built-in profile's/);
  });

  it("warns when several profile files are given and none is selected", () => {
    const d = resolve(
      { dialectFiles: ["p/a.json", "p/b.json"] },
      {
        "p/a.json": profile({ id: "a", features: ["union"] }),
        "p/b.json": profile({ id: "b", features: [] }),
      },
    );
    expect(d.id).toBeNull();
    expect([...d.features].sort()).toEqual(DEFAULT_SORTED);
    expect(d.warnings).toEqual([
      "2 dialect files and no --dialect: none is selected, so the default features apply; select one with --dialect (a from p/a.json, b from p/b.json)",
    ]);
    // one file still selects itself, with no warning
    const one = resolve(
      { dialectFiles: ["p/a.json"] },
      { "p/a.json": profile({ id: "a", features: ["union"] }) },
    );
    expect(one.id).toBe("a");
    expect(one.warnings).toEqual([]);
  });

  it("refuses a profile id defined twice, naming both files", () => {
    const a = profile({ id: "a", features: [] });
    expect(
      errorOf(() =>
        resolve(
          { dialect: "a", dialectPath: ["d1", "d2"] },
          { "d1/a.json": a, "d2/a.json": a },
        ),
      ).message,
    ).toBe(
      "dialect 'a' is defined twice: by dialect file d1/a.json and by dialect file d2/a.json",
    );
    expect(
      errorOf(() =>
        resolve(
          { dialect: "a", dialectFiles: ["p/x.json"], dialectPath: ["d1"] },
          { "p/x.json": a, "d1/a.json": a },
        ),
      ).message,
    ).toBe(
      "dialect 'a' is defined twice: by dialect file p/x.json and by dialect file d1/a.json",
    );
  });

  it("a profile object is validated, loaded and selected", () => {
    const d = resolveDialect({
      dialect: {
        id: "obj",
        name: "Obj",
        extends: "iec-3",
        features: ["program_methods"],
        semantics: {},
      },
    });
    expect(d.id).toBe("obj");
    expect([...d.features]).toEqual(["program_methods"]);
    expect(d.loaded.map((p) => p.id)).toEqual(["obj"]);
    const e = errorOf(() =>
      resolveDialect({
        dialect: {
          id: "bad",
          name: "Bad",
          features: ["goto" as "pointer_to"],
          semantics: {},
        },
      }),
    );
    expect(e.message).toContain("unknown feature 'goto' in dialect 'bad'");
  });

  it("files or folders without a reader are an error", () => {
    expect(
      errorOf(() => resolveDialect({ dialectFiles: ["a.json"] })).message,
    ).toBe("dialect files need a file reader");
  });

  it("an unreadable file or folder is a DialectError", () => {
    expect(
      errorOf(() => resolve({ dialectFiles: ["p/missing.json"] })).message,
    ).toBe("dialect file p/missing.json: ENOENT: p/missing.json");
    expect(errorOf(() => resolve({ dialectPath: ["nodir"] })).message).toBe(
      "dialect path nodir: ENOENT: nodir",
    );
  });
});

describe("SemanticAnalyzer features", () => {
  it("defaults to the default set and takes the dialect's features", () => {
    expect(new SemanticAnalyzer().features).toBe(DEFAULT_FEATURES);
    const iec = resolveDialect({ dialect: "iec-3" });
    expect(new SemanticAnalyzer({ dialect: iec }).features).toBe(iec.features);
    const own = new Set(["program_methods"]);
    expect(new SemanticAnalyzer({ dialect: iec, features: own }).features).toBe(
      own,
    );
  });
});
