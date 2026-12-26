// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The TwinCAT 3 profile kept in `dialects/twincat3.json` is an external add-on
 * backup: it loads through the normal profile loader, is not a built-in, and
 * carries the S21 default-set feature ids.
 */
import { describe, it, expect } from "vitest";
import { resolve } from "node:path";
import { compile } from "../../src/index.js";
import { resolveDialect } from "../../src/dialect.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";

const DIALECT_DIR = resolve(__dirname, "../../dialects");
const PROFILE = resolve(DIALECT_DIR, "twincat3.json");

const EXPECTED_FEATURES = [
  "accessor_access_specifiers",
  "accessor_parameters",
  "action_arguments",
  "action_override",
  "address_words",
  "any_to_conversions",
  "array_of_arrays",
  "assignment_expressions",
  "bare_self_caret",
  "bit_conversions_by_value",
  "bit_type",
  "bit_variables",
  "call_result_access",
  "case_else_anywhere",
  "chained_assignments",
  "char_integer_compare",
  "conditional_pragmas",
  "constant_addresses",
  "constant_bit_access",
  "contextual_keyword_names",
  "default_var_external_access",
  "derived_pointer_inouts",
  "differing_signatures",
  "duration_unit_fractions",
  "dynamic_creation_attribute",
  "dynamic_memory",
  "empty_array_literals",
  "empty_arrays",
  "empty_constructs",
  "empty_init_parens",
  "end_semicolon_optional",
  "enum_as_number",
  "enum_bit_patterns",
  "enum_conversions",
  "enum_dot_qualify",
  "enum_integer_ops",
  "fb_exit",
  "fb_init",
  "fb_input_read",
  "fb_property",
  "for_any_variable",
  "generic_inputs",
  "global_scope_operator",
  "inline_array_result",
  "inline_enum_elements",
  "inline_subranges",
  "integer_into_pointer",
  "interface_access_specifiers",
  "interface_zero",
  "library_inout_arguments",
  "library_internal_access",
  "library_namespaces",
  "literal_references",
  "memory_builtins",
  "method_under_property",
  "mixed_pointer_selection",
  "multiline_strings",
  "named_global_lists",
  "no_first_falling_edge",
  "no_ltime_timer_presets",
  "no_negated_outputs",
  "no_new_user_type_arrays",
  "no_positional_block_arguments",
  "null_as_number",
  "omitted_named_args",
  "permissive_for",
  "persistent_variables",
  "plain_en_eno",
  "platform_types",
  "pointer_time_conversions",
  "pointer_to",
  "postfix_enum_base",
  "pou_access_specifiers",
  "pou_header_semicolon",
  "program_methods",
  "property",
  "property_header_semicolon",
  "property_over_method",
  "qualified_only_attribute",
  "query_interface",
  "query_pointer",
  "ref_assign",
  "reference_property_writes",
  "reference_to",
  "reference_zero",
  "repeated_named_args",
  "repeated_semicolons",
  "required_function_inputs",
  "same_width_comparison",
  "self_caret",
  "set_reset_assignments",
  "short_circuit_boolean_ops",
  "sibling_field_defaults",
  "signed_negation",
  "sizeof_bounds",
  "st_actions",
  "standard_parameter_names",
  "statement_labels",
  "strict_enumerations",
  "string_byte_index",
  "string_default_80",
  "string_length_expressions",
  "string_reference_lengths",
  "struct_compare",
  "struct_extends",
  "task_without_priority",
  "trailing_call_commas",
  "trailing_enum_commas",
  "trunc_dint",
  "type_colon_optional",
  "union",
  "unsigned_abs",
  "unsigned_arithmetic",
  "unsigned_not",
  "unused_declarations",
  "var_in_out_constant",
  "var_inst",
  "var_stat",
  "vendor_operators",
  "void_call_results",
  "word_counters",
];

function load(request: Parameters<typeof resolveDialect>[0]) {
  return resolveDialect(
    request,
    nodeDialectIO.readFile,
    nodeDialectIO.listDir,
    nodeDialectIO.realPath,
    nodeDialectIO.foldCase,
  );
}

describe("TwinCAT 3 backup profile", () => {
  it("loads as an add-on with the expected feature set", () => {
    const byFile = load({ dialectFiles: [PROFILE] });
    expect(byFile.id).toBe("twincat3");
    expect([...byFile.features].sort()).toEqual(EXPECTED_FEATURES);
    expect(byFile.features.has("conditional_return")).toBe(false);
    const byPath = load({ dialectPath: [DIALECT_DIR], dialect: "twincat3" });
    expect([...byPath.features].sort()).toEqual(EXPECTED_FEATURES);
  });

  it("is not a built-in profile", () => {
    expect(() => resolveDialect({ dialect: "twincat3" })).toThrow(
      "unknown dialect 'twincat3' (known: iec-3)",
    );
  });

  it("compiles TwinCAT/S21 syntax through the profile file", () => {
    const source = `FUNCTION F : INT
VAR_INPUT a : INT := 5; b : INT := 6; END_VAR
F := a * 10 + b;
END_FUNCTION
FUNCTION_BLOCK FB
VAR x : INT; END_VAR
METHOD INTERNAL M
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB(); x, Task : INT; arr : ARRAY[0..1] OF INT := []; i, j : INT; flag : BOOL; END_VAR
start:
Task := 1;
x := F(a := , b := 2);
x := F(1, 2,);
flag := flag AND_THEN TRUE;
FOR i := 1 TO j := 3 DO
  x := x + i;
END_FOR;
END_PROGRAM`;
    const r = compile(source, {
      headerFileName: "generated.hpp",
      dialectFiles: [PROFILE],
      dialectIO: nodeDialectIO,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
  });
});
