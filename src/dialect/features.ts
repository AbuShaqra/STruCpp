// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Dialect feature registry: one descriptor per feature id.
 *
 * `FEATURES` is the single source of truth for known features. The entry
 * order is the order `KNOWN_FEATURES` lists them in error messages.
 */

import type { FeatureDef } from "./types.js";

type FeatureSpec = Omit<FeatureDef, "id">;

type WithIds<T extends Record<string, FeatureSpec>> = {
  readonly [K in keyof T]: T[K] & { readonly id: K & string };
};

function withIds<T extends Record<string, FeatureSpec>>(specs: T): WithIds<T> {
  const entries = Object.entries(specs).map(([id, spec]) => [
    id,
    Object.freeze({ ...spec, id }),
  ]);
  return Object.fromEntries(entries) as unknown as WithIds<T>;
}

/** Every feature a profile may enable, with docs/gate metadata. */
export const FEATURES = Object.freeze(
  withIds({
    program_methods: {
      summary: "METHOD inside a PROGRAM; a program reached by name, P.M()",
      constructs: ["METHOD in a PROGRAM", "a call of PROGRAM from another POU"],
    },
    pointer_to: {
      summary: "POINTER TO, ADR() and ^ on a pointer",
      constructs: ["POINTER TO", "ADR"],
    },
    reference_to: {
      summary: "REFERENCE TO",
      constructs: ["REFERENCE TO"],
    },
    ref_assign: {
      summary: "the reference assignment REF=",
      constructs: ["REF="],
    },
    self_caret: {
      summary: "THIS^.member and THIS^.M()",
      constructs: ["THIS^.member"],
    },
    property: {
      summary: "PROPERTY prototypes in an INTERFACE",
      constructs: ["PROPERTY in an INTERFACE"],
    },
    postfix_enum_base: {
      summary: "an enumeration base type after the value list, (A, B) DINT",
      constructs: ["an enum base type written after the value list"],
    },
    named_global_lists: {
      summary: "a global qualified by its list name, GVL_A.x",
      constructs: ["Global variable list access"],
    },
    struct_extends: {
      summary: "a STRUCT that inherits another's fields, ST_B EXTENDS ST_A",
      constructs: ["EXTENDS on a STRUCT"],
    },
    union: {
      summary: "a UNION type, TYPE U_A : UNION ... END_UNION END_TYPE",
      constructs: ["UNION type"],
    },
    fb_init: {
      summary: "init arguments fb : FB_A(p := 1), and FB_init at start-up",
      constructs: ["The init argument list", "FB_init"],
    },
    trunc_dint: {
      summary: "TRUNC(x) returns DINT for an LREAL too (not only a REAL)",
      constructs: ["TRUNC"],
    },
    interface_zero: {
      summary: "itf := 0 stores NULL in an interface variable",
      constructs: ["Assigning 0 to interface"],
    },
    end_semicolon_optional: {
      summary: "under --strict, END_IF and the like need no ;",
      constructs: ["END_IF without ';'"],
    },
    conditional_pragmas: {
      summary: "{IF}/{ELSIF}/{ELSE}/{END_IF} conditional pragmas",
      constructs: ["{IF}"],
    },
    vendor_operators: {
      summary:
        "the operators XSIZEOF(), __POUNAME(), __POSITION() and BITADR()",
      constructs: ["XSIZEOF", "__POUNAME", "__POSITION", "BITADR"],
    },
    type_colon_optional: {
      summary: "TYPE ST_A STRUCT ... END_STRUCT without the :",
      constructs: ["TYPE ... without ':' before STRUCT"],
    },
    conditional_return: {
      summary: "RETURN (cond);, a RETURN taken when cond is TRUE",
      constructs: ["RETURN (condition)"],
    },
    platform_types: {
      summary: "the types __XINT/XINT, __UXINT/UXINT, XWORD and PVOID",
      constructs: ["__XINT", "__UXINT", "XWORD", "PVOID"],
    },
    bit_type: {
      summary: "BIT as the type of a STRUCT member, packed into shared bytes",
      constructs: ["BIT as a STRUCT member"],
    },
    string_default_80: {
      summary:
        "a STRING or WSTRING without a length holds 80 characters, not 254",
      constructs: ["STRING without a length"],
    },
    fb_property: {
      summary: "PROPERTY with GET/SET in a FUNCTION_BLOCK",
      constructs: ["PROPERTY in a FUNCTION_BLOCK"],
    },
    st_actions: {
      summary:
        "ACTION blocks in a PROGRAM or FUNCTION_BLOCK, and ACTION Owner.Name",
      constructs: ["ACTION"],
    },
    bare_self_caret: {
      summary: "bare THIS^, and SUPER^(), SUPER^.M() and SUPER^.x",
      constructs: ["THIS^", "SUPER^"],
    },
    enum_dot_qualify: {
      summary: "an enumeration value written E.M (IEC writes E#M)",
      constructs: ["E.M"],
    },
    struct_compare: {
      summary: "= and <> of two STRUCT values, compared field by field",
      constructs: ["STRUCT comparison"],
    },
    dynamic_memory: {
      summary: "__NEW(type) and __DELETE(p)",
      constructs: ["__NEW", "__DELETE"],
    },
    var_inst: {
      summary: "VAR_INST blocks in a METHOD",
      constructs: ["VAR_INST"],
    },
    call_result_access: {
      summary: "member, index, bit or dereference access on a call result",
      constructs: [
        "Member access on a call result",
        "An array index on a call result",
        "A dereference of a call result",
      ],
    },
    library_namespaces: {
      summary: "a library's declarations named through its namespace, NS.F(1)",
      constructs: ["library namespace access"],
    },
    inline_array_result: {
      summary:
        "a FUNCTION result written as an inline ARRAY, without the warning",
      constructs: ["inline ARRAY result"],
    },
    query_interface: {
      summary: "EXTENDS __SYSTEM.IQueryInterface and __QUERYINTERFACE",
      constructs: ["__QUERYINTERFACE"],
    },
    query_pointer: {
      summary: "EXTENDS __SYSTEM.IQueryInterface and __QUERYPOINTER",
      constructs: ["__QUERYPOINTER"],
    },
  } as const satisfies Record<string, FeatureSpec>),
);

export type FeatureId = keyof typeof FEATURES;

/** Every feature a profile may enable, in registry order. */
export const KNOWN_FEATURES: readonly FeatureId[] = Object.freeze(
  Object.keys(FEATURES) as FeatureId[],
);
