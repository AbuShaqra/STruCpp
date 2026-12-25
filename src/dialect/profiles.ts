// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Built-in dialect profiles as data. `iec-3` is the root profile; the default
 * profile is the feature set in effect when no dialect is selected.
 */

import type { FeatureId } from "./features.js";
import type { DialectProfile } from "./types.js";

/** The built-in root profile `iec-3`: plain IEC 61131-3 Ed. 3, no extra features. */
export const IEC_PROFILE: DialectProfile = {
  id: "iec-3",
  name: "IEC 61131-3 Ed. 3 (2013)",
  features: [],
  semantics: {},
};

/**
 * Features of the default profile: the compiler's behaviour before profiles
 * existed. A vendor form accepted before profiles stays on here and is off
 * in `iec-3`, so a profile extending `iec-3` lists it to keep it.
 */
const DEFAULT_PROFILE_FEATURE_IDS = [
  "pointer_to",
  "reference_to",
  "ref_assign",
  "fb_property",
  "st_actions",
  "bare_self_caret",
  "enum_dot_qualify",
  "struct_compare",
  "dynamic_memory",
  "var_inst",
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
  "var_in_out_constant",
  "chained_assignments",
  "persistent_variables",
  "address_words",
  "standard_parameter_names",
  "pou_header_semicolon",
  "duration_unit_fractions",
  "multiline_strings",
  "bit_conversions_by_value",
  "no_first_falling_edge",
  "empty_constructs",
  "task_without_priority",
  "required_function_inputs",
  "constant_bit_access",
] as const satisfies readonly FeatureId[];

/** The profile whose features apply when no dialect is selected. */
export const DEFAULT_PROFILE: DialectProfile = {
  id: "default",
  name: "Default",
  features: [...DEFAULT_PROFILE_FEATURE_IDS],
  semantics: {},
};

/** Features in effect when no dialect is selected, derived from the default profile. */
export const DEFAULT_FEATURES: ReadonlySet<FeatureId> = new Set<FeatureId>(
  DEFAULT_PROFILE.features,
);
