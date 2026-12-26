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
      docs: "`METHOD` inside a `PROGRAM`; a program reached by name, `P.M()`",
      summary: "METHOD inside a PROGRAM; a program reached by name, P.M()",
      constructs: ["METHOD in a PROGRAM", "a call of PROGRAM from another POU"],
    },
    pointer_to: {
      docs: "`POINTER TO`, `ADR()` and `^` on a pointer",
      summary: "POINTER TO, ADR() and ^ on a pointer",
      constructs: ["POINTER TO", "ADR"],
    },
    reference_to: {
      docs: "`REFERENCE TO`",
      summary: "REFERENCE TO",
      constructs: ["REFERENCE TO"],
    },
    ref_assign: {
      docs: "the reference assignment `REF=`",
      summary: "the reference assignment REF=",
      constructs: ["REF="],
    },
    self_caret: {
      docs: "`THIS^.member` and `THIS^.M()`",
      summary: "THIS^.member and THIS^.M()",
      constructs: ["THIS^.member"],
    },
    property: {
      docs: "`PROPERTY` prototypes in an `INTERFACE`",
      summary: "PROPERTY prototypes in an INTERFACE",
      constructs: ["PROPERTY in an INTERFACE"],
    },
    postfix_enum_base: {
      docs: "an enumeration base type after the value list, `(A, B) DINT`",
      summary: "an enumeration base type after the value list, (A, B) DINT",
      constructs: ["an enum base type written after the value list"],
    },
    named_global_lists: {
      docs: "a global qualified by its list name, `GVL_A.x`, of the sources or of a library",
      summary: "a global qualified by its list name, GVL_A.x",
      constructs: ["Global variable list access"],
    },
    struct_extends: {
      docs: "a STRUCT that inherits another's fields, `ST_B EXTENDS ST_A`, and copies member-wise into its base STRUCT",
      summary:
        "a STRUCT that inherits another's fields and is copied member-wise into its base STRUCT",
      constructs: [
        "EXTENDS on a STRUCT",
        "A derived STRUCT assigned or passed to its base STRUCT",
      ],
    },
    union: {
      docs: "a UNION type, `TYPE U_A : UNION ... END_UNION END_TYPE`",
      summary: "a UNION type, TYPE U_A : UNION ... END_UNION END_TYPE",
      constructs: ["UNION type"],
    },
    fb_init: {
      docs: "init arguments `fb : FB_A(p := 1)` or `fb : FB_A(1)`, one list for each element in `ARRAY[0..1] OF FB_A[(1), (2)]`, and FB_init at start-up",
      summary:
        "init arguments fb : FB_A(p := 1), fb : FB_A(1) or ARRAY[0..1] OF FB_A[(1), (2)], and FB_init at start-up",
      constructs: ["The init argument list", "FB_init"],
    },
    trunc_dint: {
      docs: "`TRUNC(x)` returns DINT for an LREAL too (not only a REAL)",
      summary: "TRUNC(x) returns DINT for an LREAL too (not only a REAL)",
      constructs: ["TRUNC"],
    },
    interface_zero: {
      docs: "`itf := 0` stores NULL in an interface variable",
      summary: "itf := 0 stores NULL in an interface variable",
      constructs: ["Assigning 0 to interface"],
    },
    end_semicolon_optional: {
      docs: "under `--strict`, `END_IF` and the like need no `;`",
      summary: "under --strict, END_IF and the like need no ;",
      constructs: ["END_IF without ';'"],
    },
    conditional_pragmas: {
      docs: "`{IF}`/`{ELSIF}`/`{ELSE}`/`{END_IF}` with `defined()`, `project_defined()`, `hasvalue()`, `AND`/`OR`/`NOT`; defines from `-D` and from `{define}`/`{undefine}` in the source ([below](#conditional-pragmas))",
      summary: "{IF}/{ELSIF}/{ELSE}/{END_IF} conditional pragmas",
      constructs: ["{IF}"],
    },
    vendor_operators: {
      docs: "the operators `XSIZEOF(x)` ([below](#vendor-operators)), `__POUNAME()`, `__POSITION()` and `BITADR(x)` ([below](#pou-name-position-and-bit-address-operators))",
      summary:
        "the operators XSIZEOF(), __POUNAME(), __POSITION() and BITADR()",
      constructs: ["XSIZEOF", "__POUNAME", "__POSITION", "BITADR"],
    },
    type_colon_optional: {
      docs: "`TYPE ST_A STRUCT ... END_STRUCT` without the `:` ([below](#type_colon_optional-and-conditional_return))",
      summary: "TYPE ST_A STRUCT ... END_STRUCT without the :",
      constructs: ["TYPE ... without ':' before STRUCT"],
    },
    conditional_return: {
      docs: "`RETURN (cond);`, a RETURN taken when `cond` is TRUE",
      summary: "RETURN (cond);, a RETURN taken when cond is TRUE",
      constructs: ["RETURN (condition)"],
    },
    platform_types: {
      docs: "the types `__XINT`/`XINT`, `__UXINT`/`UXINT`, `XWORD` and `PVOID` ([below](#platform-types))",
      summary: "the types __XINT/XINT, __UXINT/UXINT, XWORD and PVOID",
      constructs: ["__XINT", "__UXINT", "XWORD", "PVOID"],
    },
    bit_type: {
      docs: "`BIT` as the type of a STRUCT member, packed into shared bytes, or of a UNION member, a byte as a BOOL ([below](#bit-members))",
      summary: "BIT as the type of a STRUCT or UNION member",
      constructs: ["BIT as a STRUCT member"],
    },
    string_default_80: {
      docs: "a STRING or WSTRING written without a length holds 80 characters, not 254 ([below](#default-string-length))",
      summary:
        "a STRING or WSTRING without a length holds 80 characters, not 254",
      constructs: ["STRING without a length"],
    },
    fb_property: {
      docs: "`PROPERTY` with GET/SET in a `FUNCTION_BLOCK`",
      summary: "PROPERTY with GET/SET in a FUNCTION_BLOCK",
      constructs: ["PROPERTY in a FUNCTION_BLOCK"],
    },
    st_actions: {
      docs: "`ACTION` blocks in a `PROGRAM` or `FUNCTION_BLOCK`, and `ACTION Owner.Name`",
      summary:
        "ACTION blocks in a PROGRAM or FUNCTION_BLOCK, and ACTION Owner.Name",
      constructs: ["ACTION"],
    },
    bare_self_caret: {
      docs: "bare `THIS^`, `THIS^()`, and `SUPER^()`, `SUPER^.M()` and `SUPER^.x`",
      summary: "bare THIS^, THIS^(), and SUPER^(), SUPER^.M() and SUPER^.x",
      constructs: ["THIS^", "SUPER^"],
    },
    enum_dot_qualify: {
      docs: "an enumeration value written `E.M` (IEC writes `E#M`)",
      summary: "an enumeration value written E.M (IEC writes E#M)",
      constructs: ["E.M"],
    },
    struct_compare: {
      docs: "`=` and `<>` of two STRUCT values, compared field by field",
      summary: "= and <> of two STRUCT values, compared field by field",
      constructs: ["STRUCT comparison"],
    },
    var_stat: {
      docs: "`VAR_STAT` blocks in a FUNCTION, FUNCTION_BLOCK, METHOD or property accessor: variables that keep their value between calls and are one for all instances ([below](#static-variables))",
      summary:
        "VAR_STAT blocks: variables kept between calls, one for all instances",
      constructs: ["VAR_STAT"],
    },
    dynamic_memory: {
      docs: "`__NEW(type)` and `__DELETE(p)`",
      summary: "__NEW(type) and __DELETE(p)",
      constructs: ["__NEW", "__DELETE"],
    },
    var_inst: {
      docs: "`VAR_INST` blocks in a METHOD or a property accessor",
      summary: "VAR_INST blocks in a METHOD or a property accessor",
      constructs: ["VAR_INST"],
    },
    call_result_access: {
      docs: "`.member`, `[i]`, a bit `.n` and `^` on the result of a function or method call, `F(1).nCode`, `fb.M()[2].v`, `FP()^.x` ([below](#member-access-on-a-call-result))",
      summary: "member, index, bit or dereference access on a call result",
      constructs: [
        "Member access on a call result",
        "An array index on a call result",
        "A dereference of a call result",
      ],
    },
    library_namespaces: {
      docs: "a library's FUNCTIONs, FBs, types, globals and enumeration values named through its namespace, `NS.F(1)`, `t : NS.TON`, also by the library itself ([below](#library-namespaces))",
      summary: "a library's declarations named through its namespace, NS.F(1)",
      constructs: ["library namespace access"],
    },
    inline_array_result: {
      docs: "a FUNCTION or METHOD result or a PROPERTY written as an inline ARRAY, `FUNCTION F : ARRAY[0..2] OF INT`, without the warning ([below](#strict-checks-a-feature-relaxes))",
      summary:
        "a FUNCTION result written as an inline ARRAY, without the warning",
      constructs: ["inline ARRAY result"],
    },
    query_interface: {
      docs: "`EXTENDS __SYSTEM.IQueryInterface` and `__QUERYINTERFACE` ([below](#query-operators))",
      summary: "EXTENDS __SYSTEM.IQueryInterface and __QUERYINTERFACE",
      constructs: ["__QUERYINTERFACE"],
    },
    query_pointer: {
      docs: "`EXTENDS __SYSTEM.IQueryInterface` and `__QUERYPOINTER` ([below](#query-operators))",
      summary: "EXTENDS __SYSTEM.IQueryInterface and __QUERYPOINTER",
      constructs: ["__QUERYPOINTER"],
    },
    omitted_named_args: {
      docs: "a named argument written without a value, `F(a := , b := 2)`",
      summary: "a named argument written without a value, F(a := , b := 2)",
      constructs: ["Named argument without a value"],
    },
    trailing_call_commas: {
      docs: "a trailing comma in a call argument list, `F(1, 2,)`",
      summary: "a trailing comma in a call argument list, F(1, 2,)",
      constructs: ["Trailing comma in a call argument list"],
    },
    empty_init_parens: {
      docs: "empty init parentheses on an FB instance, `fb : FB_A()`, and an empty initial value of an FB instance or a STRUCT, `fb : FB_A := ()`",
      summary: "empty init parentheses, fb : FB_A() and fb : FB_A := ()",
      constructs: ["Empty init parentheses"],
    },
    empty_array_literals: {
      docs: "an empty array literal `[]`, assigned to an ARRAY",
      summary: "an empty array literal [], assigned to an ARRAY",
      constructs: ["An empty array literal"],
    },
    short_circuit_boolean_ops: {
      docs: "the short-circuit BOOL operators `AND_THEN` and `OR_ELSE`",
      summary: "the short-circuit BOOL operators AND_THEN and OR_ELSE",
      constructs: ["AND_THEN", "OR_ELSE"],
    },
    contextual_keyword_names: {
      docs: "keywords used as ordinary names, enumeration values included: `Task`, `Ref`, `ON`, `WITH`, `OVERRIDE`, `AND_THEN`, `OR_ELSE`, `PROGRAM`, `CONFIGURATION`, `RESOURCE`, `TYPE`, `INTERFACE`, `METHOD`, `PROPERTY`, `NON_RETAIN`, `ACTION`, `CONTINUE`, `ABSTRACT`, `FINAL`, the operators `AND`, `OR`, `XOR`, `NOT` and `MOD`, and `NULL` for a value or member",
      summary:
        "keywords such as Task, Ref, ON, TYPE, METHOD, RESOURCE or OVERRIDE used as ordinary names",
      constructs: ["Keyword used as a name"],
    },
    statement_labels: {
      docs: "a statement label, `label : statement`, ignored in code generation",
      summary: "a statement label, label : statement (no runtime effect)",
      constructs: ["Statement label"],
    },
    permissive_for: {
      docs: "TwinCAT permissive `FOR` forms: `FOR i := a TO endVar := endValue DO` (assigns `endVar` before the loop) and `BYTE`, `WORD`, `DWORD` or `LWORD` control variables",
      summary:
        "permissive FOR forms: TO endVar := endValue and bit-string control variables",
      constructs: [
        "TO endVar := endValue",
        "A bit-string FOR control variable",
      ],
    },
    property_header_semicolon: {
      docs: "`PROPERTY P : T;` (a trailing `;` after the property header)",
      summary: "a trailing ';' after a PROPERTY header",
      constructs: ["Trailing ';' after a PROPERTY header"],
    },
    trailing_enum_commas: {
      docs: "`(A, B,)` (a trailing comma in an inline or named enumeration member list)",
      summary: "a trailing comma in an enumeration member list, (A, B,)",
      constructs: ["Trailing comma in an enumeration member list"],
    },
    set_reset_assignments: {
      docs: "`S=` and `R=` set/reset assignments (`b S= x`, `b R= x`)",
      summary: "the set/reset assignments S= and R=",
      constructs: ["S=", "R="],
    },
    enum_integer_ops: {
      docs: "TwinCAT/CODESYS enumerations: assignments, comparisons, arithmetic/bitwise operations, array indexes and FOR bounds and steps with integers or bit strings, and an operator on an enumeration in a constant, `ARRAY[0..E1.B + 1]` or the value of another enumeration (`V1 := E1.B + 1`); different enumerations compare but, without `enum_conversions`, cannot be stored in each other nor combined arithmetically/bitwise",
      summary:
        "enumeration assignments with integers or bit strings, comparisons (also between enumerations), arithmetic and bitwise operations with integers or bit strings, also in constants, array indexes, FOR bounds and FOR steps",
      constructs: [
        "Enumeration with an integer or bit string",
        "Comparison of two enumerations",
        "Bitwise AND, OR or XOR on an enumeration",
        "An enumeration as a FOR bound",
        "An operator on an enumeration in a constant",
      ],
    },
    global_scope_operator: {
      docs: "a leading dot, `.x`, `.GVL.x`, `.FN()` or `.E1.A1`, naming a global variable, FUNCTION or enumeration value also where a local variable hides it (the global namespace operator)",
      summary: "a leading dot naming a global variable, .x or .GVL.x",
      constructs: ["Leading dot"],
    },
    repeated_semicolons: {
      docs: "a repeated `;` after a declaration or a PROPERTY header, `x : INT;;`",
      summary: "a repeated ; after a declaration, x : INT;;",
      constructs: ["Repeated semicolon after a declaration"],
    },
    case_else_anywhere: {
      docs: "labels after the `ELSE` branch of a `CASE`, or an `ELSE` before the first one; the branch still runs only when no label matches",
      summary: "CASE labels after the ELSE branch",
      constructs: ["CASE label after ELSE"],
    },
    repeated_named_args: {
      docs: "an input given more than once in a FUNCTION_BLOCK call, `fb(a := 1, a := 2)`, an output in any call or a member in an initial value, `f : FB := (a := 1, a := 2)`: a warning, and the last value is the one passed. An input of a FUNCTION or METHOD, an earlier value that holds a call and an output captured into two variables stay errors",
      summary:
        "an input given more than once in a FUNCTION_BLOCK call, an output in any call or a member in an initial value: a warning, the last value is passed",
      constructs: ["Parameter given more than once"],
    },
    integer_into_pointer: {
      docs: "an integer stored in a `POINTER TO`: assignments, initial values, input arguments and captured outputs take 8-, 16- and 64-bit integers and integer constants, with a warning unless the integer is 64 bits wide; 32-bit variables and differences of addresses stay errors",
      summary:
        "an integer stored in a POINTER TO, with a warning; 32-bit variables stay errors",
      constructs: ["Integer stored in a POINTER TO"],
    },
    mixed_pointer_selection: {
      docs: "`SEL` and `MUX` of `POINTER TO` values to different types: the selection has the first one's type, as a `POINTER TO` takes a pointer to another type; `--strict` and `REF_TO` values keep one type",
      summary: "SEL and MUX of pointers to different types",
      constructs: ["SEL or MUX of pointers to different types"],
    },
    unused_declarations: {
      docs: "errors in a declaration no PROGRAM reaches, directly or through others: warnings, and the declaration and those using it are left out of the C++; any mention and an `{attribute 'linkalways'}` count as a use. A syntax error in it is a warning too, but one at its opening keyword inside another declaration, or an open comment, pragma or literal, stays an error. Not in a library compile or where there is no PROGRAM",
      summary:
        "errors in declarations no PROGRAM uses are warnings, and those are not compiled",
      constructs: ["Error in a declaration no PROGRAM uses"],
    },
    enum_conversions: {
      docs: "a value of one enumeration where another one with a base type at least as wide is expected, with a warning: assignments, initial values, inputs, captured outputs, `CASE` labels; a REFERENCE TO one bound to a variable of another or an integer of the same base type; operators also combine two of different base types, giving an integer (with `enum_integer_ops`)",
      summary:
        "a value of one enumeration used as another whose base type is no narrower, in assignments, inputs, captured outputs, CASE labels and arithmetic, or bound to its REFERENCE TO when the base types are the same",
      constructs: [
        "Enumeration value of another enumeration whose base type is no wider",
      ],
    },
    constant_addresses: {
      docs: "`ADR(c)` of a `CONSTANT` variable, or an element or member of one, as an ordinary pointer value; a write through it is the program's responsibility",
      summary: "ADR() of a CONSTANT variable used as an ordinary pointer",
      constructs: ["ADR() of a constant"],
    },
    memory_builtins: {
      docs: "the memory functions `MEMCPY`, `MEMSET`, `MEMMOVE` and `MEMCMP`, which the library `twincat3-memory` declares, and read-only `ADR(constant)` operands of `MEMCPY` and `MEMMOVE` `SRCADDR` and `MEMCMP` `PBUF1`/`PBUF2`",
      summary:
        "the memory functions MEMCPY, MEMSET, MEMMOVE and MEMCMP, and read-only ADR(constant) memory operands",
      constructs: [
        "MEMCPY",
        "MEMSET",
        "MEMMOVE",
        "MEMCMP",
        "ADR of a constant passed to a read-only memory built-in operand (MEMCPY and MEMMOVE SRCADDR, MEMCMP PBUF1/PBUF2)",
      ],
      library: "twincat3-memory",
    },
    library_inout_arguments: {
      docs: "literals and expressions passed to a library `VAR_IN_OUT` through a temporary copy",
      summary:
        "literals and expressions for a library VAR_IN_OUT parameter, passed through a temporary copy",
      constructs: ["A literal or expression for a library VAR_IN_OUT"],
    },
    reference_property_writes: {
      docs: "writes through a GET-only `REFERENCE TO` property (interfaces and function blocks)",
      summary: "writing through a GET-only REFERENCE TO property",
      constructs: ["Writing through a GET-only REFERENCE TO property"],
    },
    generic_inputs: {
      docs: "a generic `ANY`/`ANY_<type>` input of a user FUNCTION, FUNCTION_BLOCK or METHOD",
      summary: "generic ANY inputs of user POUs",
      constructs: ["Generic input"],
    },
    array_of_arrays: {
      docs: "an inline `ARRAY` as the element type of an `ARRAY`, `ARRAY[0..1] OF ARRAY[0..2] OF INT`",
      summary: "an inline ARRAY as an ARRAY element type",
      constructs: ["An ARRAY as the element type of an ARRAY"],
    },
    void_call_results: {
      docs: "a METHOD or FUNCTION without a result used as a value, `x := fb.M()`: the value is its first `VAR_OUTPUT`; one without a `VAR_OUTPUT` and an ACTION have none",
      summary:
        "using the call of a METHOD or FUNCTION without a result as a value, its first VAR_OUTPUT",
      constructs: [
        "A value-less METHOD or FUNCTION call used as an expression",
      ],
    },
    action_arguments: {
      docs: "arguments on an ACTION call, binding its owner block inputs and outputs",
      summary: "named or positional arguments on an ACTION call",
      constructs: ["Arguments on an ACTION call"],
    },
    char_integer_compare: {
      docs: "comparing a `CHAR` with an integer by its character code, `c = 16#41`",
      summary: "comparing a CHAR with an integer",
      constructs: ["CHAR compared with an integer"],
    },
    fb_input_read: {
      docs: "reading a FUNCTION_BLOCK `VAR_INPUT` from outside the block",
      summary: "reading an FB VAR_INPUT from outside the block",
      constructs: ["Reading an FB VAR_INPUT from outside"],
    },
    default_var_external_access: {
      docs: "reading, writing and calling through default `VAR` members (no access specifier) of a source `FUNCTION_BLOCK` or `PROGRAM` from outside it",
      summary:
        "external access to default VAR members of a source FUNCTION_BLOCK or PROGRAM",
      constructs: ["External access to a default VAR member"],
    },
    qualified_only_attribute: {
      docs: "the `{attribute 'qualified_only'}` pragma on a TYPE enumeration or a `VAR_GLOBAL` block; with `named_global_lists` it covers the list's later blocks too",
      summary:
        "{attribute 'qualified_only'} on an enumeration TYPE or VAR_GLOBAL block",
      constructs: ["{attribute 'qualified_only'}"],
    },
    bit_variables: {
      docs: "`BIT` as the type of a FUNCTION_BLOCK's variable, input or output and of a METHOD's or PROPERTY's result, stored as a BOOL ([below](#bit-members))",
      summary:
        "BIT as the type of a FUNCTION_BLOCK's variables and of METHOD and PROPERTY results",
      constructs: [
        "BIT as a FUNCTION_BLOCK variable",
        "BIT as the result of a METHOD or PROPERTY",
      ],
    },
    differing_signatures: {
      docs: "a PROPERTY, or an inherited METHOD, whose types differ from the INTERFACE's: integers and bit strings, REAL and LREAL or strings of other lengths; an inherited METHOD with more parameters, with a warning; an alias for its type in a METHOD's inputs, outputs and result; and a METHOD or PROPERTY redeclared with another result type ([below](#differing-signatures))",
      summary:
        "types of a PROPERTY, an inherited METHOD's inputs or a redeclared member's result that differ from the INTERFACE's or the base block's, and further parameters of an inherited METHOD",
      constructs: [
        "PROPERTY of another type than the INTERFACE's",
        "Inherited METHOD with inputs of other types than the INTERFACE's",
        "METHOD or PROPERTY redeclared with another result type",
        "Alias for its type in a METHOD's inputs, outputs or result",
      ],
    },
    accessor_parameters: {
      docs: "`VAR_INPUT` and `VAR_OUTPUT` blocks in a property accessor, which are its local variables: no call can pass them",
      summary: "VAR_INPUT and VAR_OUTPUT blocks in a property accessor",
      constructs: ["VAR_INPUT or VAR_OUTPUT in a property accessor"],
    },
    string_reference_lengths: {
      docs: "a `REFERENCE TO STRING(n)` or `REFERENCE TO WSTRING(n)` bound to a string variable of another length, which it reads and writes as a string of its own length",
      summary:
        "a REFERENCE TO STRING(n) bound to a STRING variable of another length",
      constructs: ["REFERENCE TO a string of another length"],
    },
    literal_references: {
      docs: "a string literal passed to a `REFERENCE TO STRING` or `REFERENCE TO WSTRING` input, which refers to a constant copy of it",
      summary: "a string literal passed to a REFERENCE TO STRING input",
      constructs: ["String literal as a REFERENCE TO argument"],
    },
    reference_zero: {
      docs: "`r REF= 0` for a `REFERENCE TO` (an integer 0 written with literals): the reference then refers to nothing",
      summary: "an integer 0 after REF=",
      constructs: ["REF= 0"],
    },
    null_as_number: {
      docs: "`NULL` as a 64-bit zero: stored in LWORD, LINT, ULINT, REAL or LREAL and compared with any number; without the feature it is only the null address",
      summary: "NULL stored in 64-bit numbers and compared with numbers",
      constructs: ["NULL as a number"],
    },
    unsigned_not: {
      docs: "`NOT` of a signed integer or an enumeration is the unsigned complement in its width: `l := NOT i` of an INT 1 is 65534, without the feature -2",
      summary: "NOT of a signed integer as the unsigned number of its width",
      constructs: ["NOT of a signed integer, stored in a wider type"],
    },
    signed_negation: {
      docs: "`-` of an unsigned integer or bit string of 32 or 64 bits is signed in its width: `l := -ud` of a UDINT 5 is -5 and `-ud < 0` is TRUE; without the feature a 32-bit one is negated by value, as a LINT, and a 64-bit one stays unsigned",
      summary: "- of an unsigned integer gives the signed value",
      constructs: ["the sign `-` before an unsigned integer or a bit string"],
    },
    inline_subranges: {
      docs: "a subrange written as the element type of an `ARRAY` or as the type of a FUNCTION, METHOD or PROPERTY, `ARRAY[1..2] OF UINT(1..5)`, `FUNCTION F : UINT(0..3)`",
      summary: "a subrange as an ARRAY element type or a result type",
      constructs: ["A subrange as the element type of an ARRAY or a result"],
    },
    inline_enum_elements: {
      docs: "an enumeration written as the element type of an `ARRAY`, `ARRAY[0..1] OF (Idle, Run)`",
      summary: "an inline enumeration as an ARRAY element type",
      constructs: ["An inline enumeration as the element type of an ARRAY"],
    },
    string_byte_index: {
      docs: "`s[i]` of a STRING is a BYTE and of a WSTRING a WORD, counted from 0 up to the declared length; without it, Ed. 3's CHAR or WCHAR, counted from 1 up to the current length",
      summary: "a STRING index that counts from 0 and gives a BYTE or WORD",
      constructs: ["A constant STRING index outside 0 to the declared length"],
    },
    sizeof_bounds: {
      docs: "`SIZEOF(T)` of a type or a variable in the bounds of an `ARRAY` or a subrange and in the constants they use, `ARRAY[0..4 * SIZEOF(ST_A)]`",
      summary: "SIZEOF of a type in a constant bound",
      constructs: ["SIZEOF in the bounds of an ARRAY or a subrange"],
    },
    string_length_expressions: {
      docs: "the length of a `STRING` or `WSTRING` as a constant expression, `STRING(GVL.nLen)`, `STRING(nLen + 1)` and, with `sizeof_bounds`, `STRING(SIZEOF(T))`; without it a number or the name of a constant, under `iec-3` a number only",
      summary: "a STRING length written as a constant expression",
      constructs: ["STRING lengths as expressions"],
    },
    same_width_comparison: {
      docs: "a signed and an unsigned integer compared in their common width: `d < ud` compares both as DINT, `l = ul` as LINT, and an unsigned variable beside a negative constant as unsigned (`ud > -1` is FALSE); without the feature by value. It warns either way. A FOR loop compares its variable with its end so too, and `MAX`, `MIN` and `LIMIT` compare in that type, a WORD or BYTE beside a signed integer as DINT, and give it",
      summary:
        "a signed and an unsigned integer compared in their width, not by value",
      constructs: [
        "comparison operators of a signed and an unsigned integer of 32 or 64 bits",
        "the variable and the end of a FOR loop of different signs",
        "MAX, MIN and LIMIT of integers of different signs and bit strings",
      ],
    },
    sibling_field_defaults: {
      docs: "in the default of a STRUCT field the name of another field is that field, also where a global constant has the name: with `K : INT := 3` a global constant, `STRUCT K : INT := 1; a : INT := K; END_STRUCT` starts `a` at 1; without the feature a constant's name is the constant, 3",
      summary:
        "a name in a STRUCT field's default is the field before a constant",
      constructs: ["a STRUCT field's default naming a field and a constant"],
    },
    unsigned_arithmetic: {
      docs: "arithmetic of `USINT`, `UINT`, `BYTE` and `WORD` is computed as 32 bits unsigned, as that of `UDINT` is: with the UINTs 100 and 300 `l := u - u3` stores 4294967096 in a LINT and `(u - u3) > 5` is TRUE; a signed variable of up to 32 bits beside one of them or a `UDINT` or `DWORD` makes `+ - * /` and MOD signed in 32 bits, while AND, OR and XOR with one stay unsigned; without the feature all of these are computed by value, -200",
      summary: "unsigned 32-bit arithmetic of USINT, UINT, BYTE and WORD",
      constructs: ["a difference of USINT, UINT, BYTE or WORD below 0"],
    },
    unsigned_abs: {
      docs: "`ABS` of an unsigned integer expression gives it unchanged, as 32 bits at least: `ABS(u - u3)` of the UINTs 100 and 300 is 4294967096; without the feature the difference is taken by value, 200. A constant is taken by value either way",
      summary: "ABS of an unsigned integer expression leaves it unchanged",
      constructs: ["ABS of an unsigned difference"],
    },
    action_override: {
      docs: "an ACTION of a derived FUNCTION_BLOCK with the name of an ACTION or a parameterless METHOD of its base block, or a METHOD with the name of a base ACTION, which overrides it ([below](#redeclared-actions))",
      summary:
        "an ACTION of a derived FUNCTION_BLOCK that overrides its base block's",
      constructs: [
        "ACTION with the name of a base block's ACTION or METHOD",
        "METHOD with the name of a base block's ACTION",
      ],
    },
    enum_as_number: {
      docs: "an enumeration's number where TwinCAT takes it: integer `CASE` labels for an enumeration, an enumeration's values as labels for an integer, an enumeration as `FOR` control variable, stored in a REAL or LREAL, and as argument of the numeric standard functions, beside an integer in `SEL`, `MUX`, `MAX`, `MIN` and `LIMIT` included (with `enum_integer_ops`)",
      summary:
        "an enumeration's number in CASE labels, as FOR control variable, in a REAL and in the numeric standard functions",
      constructs: [
        "Integer CASE label of an enumeration selector",
        "Enumeration value as CASE label of an integer selector",
        "Enumeration as FOR control variable",
        "Enumeration argument of a numeric standard function",
      ],
    },
    strict_enumerations: {
      docs: "the `{attribute 'strict'}` pragma on a TYPE enumeration: a variable of it takes the enumeration's own values only, and no arithmetic uses it ([below](#strict-enumerations)); without the feature the pragma is ignored with a warning",
      summary:
        "{attribute 'strict'} on an enumeration TYPE: only its own values are stored in it, no arithmetic",
      constructs: ["{attribute 'strict'}"],
    },
    var_in_out_constant: {
      docs: "`VAR_IN_OUT CONSTANT`, a read-only reference parameter, with `ADR()` of it",
      summary: "VAR_IN_OUT CONSTANT read-only reference parameters",
      constructs: ["VAR_IN_OUT CONSTANT", "ADR of a VAR_IN_OUT CONSTANT"],
    },
    dynamic_creation_attribute: {
      docs: "`__NEW` of a FUNCTION_BLOCK, STRUCT or UNION of the sources needs `{attribute 'enable_dynamic_creation'}` on its declaration, a derived one on its own; an alias counts as the type it names. A library's types are not checked. Without the feature the attribute is not needed",
      summary:
        "__NEW of a FUNCTION_BLOCK, STRUCT or UNION needs {attribute 'enable_dynamic_creation'} on it",
      constructs: ["{attribute 'enable_dynamic_creation'}"],
    },
    word_counters: {
      docs: "`CTU`, `CTD` and `CTUD` of the bundled library, bare or as `iec_standard_fb.CTU`, count in WORD: `PV` and `CV` go to 65535; without the feature they are INT, as in IEC 61131-3. A CTU of the sources or of another library stays as declared, and a library keeps the counters it was compiled with",
      summary: "CTU, CTD and CTUD with WORD values",
      constructs: ["PV and CV of CTU, CTD and CTUD"],
    },
    chained_assignments: {
      docs: "a chained assignment, `a := b := x;`, from right to left: each target gets the value the one after it holds then. A PROPERTY can only be the first target",
      summary: "a chained assignment, a := b := x;",
      constructs: ["Chained assignment"],
    },
    persistent_variables: {
      docs: "the qualifier `PERSISTENT` of a variable block, `VAR PERSISTENT` or `VAR RETAIN PERSISTENT`, compiled as `RETAIN`",
      summary: "the qualifier PERSISTENT of a variable block",
      constructs: ["PERSISTENT"],
    },
    address_words: {
      docs: "the type `__XWORD`, an unsigned number as wide as an address (with `platform_types` too), and `REF_LINK(x)`, the reference to `x` as a call",
      summary: "the type __XWORD and REF_LINK(x)",
      constructs: ["__XWORD", "REF_LINK"],
    },
    standard_parameter_names: {
      docs: "TwinCAT's names for the parameters of the standard counters, bistables and string functions, beside the standard's: `ctu(RESET := x)` for `R`, `ctd(LOAD := x)` for `LD`, `sr(SET1 := x)` for `S1`, `LEN(STR := s)` for `IN`, `LEFT(STR := s, SIZE := 2)`",
      summary:
        "TwinCAT's parameter names of the standard counters, bistables and string functions, RESET for R or STR for IN",
      constructs: ["Parameter name of a standard block or function"],
    },
    pou_header_semicolon: {
      docs: "a `;` between the header of a FUNCTION, FUNCTION_BLOCK, PROGRAM or METHOD and its declarations, `FUNCTION F : INT; VAR ...`",
      summary:
        "a ';' between the header of a POU or METHOD and its declarations",
      constructs: ["';' after the header"],
    },
    duration_unit_fractions: {
      docs: "a fraction on any unit of a duration literal, `T#1.5h30m` for two hours; without it only the last unit takes one",
      summary: "a fraction on any unit of a duration literal, T#1.5h30m",
      constructs: ["Fraction before the last unit of a duration"],
    },
    no_negated_outputs: {
      docs: "no `NOT` before the name of an output in a call: `f(NOT q => x)`, which gives `x` the complement of `q` in IEC 61131-3, is refused, as TwinCAT does",
      summary: "no NOT before the name of an output in a call",
      constructs: ["NOT before an output's name"],
    },
    plain_en_eno: {
      docs: "an `EN` or `ENO` a POU declares is a parameter like any other: the body runs whatever `EN` holds, and only the body sets `ENO`, as in TwinCAT; without it a call with `EN` FALSE skips the body, and `ENO` tells whether it ran",
      summary: "a declared EN or ENO has no effect on the call",
      constructs: ["declared EN", "declared ENO"],
    },
    property_over_method: {
      docs: "a `PROPERTY` may have the name of a `METHOD` its block inherits, which it hides, with a warning as in TwinCAT",
      summary: "a PROPERTY named like an inherited METHOD",
      constructs: ["PROPERTY named like an inherited METHOD"],
    },
    method_under_property: {
      docs: "a `METHOD` or `ACTION` may have the name of a `PROPERTY` its block inherits, with a warning; the name stays the `PROPERTY` and only a call through an `INTERFACE` reaches the `METHOD`, as in TwinCAT",
      summary: "a METHOD or ACTION named like an inherited PROPERTY",
      constructs: ["METHOD or ACTION named like an inherited PROPERTY"],
    },
    no_new_user_type_arrays: {
      docs: "no `__NEW(T, n)` of a FUNCTION_BLOCK, STRUCT or UNION `T`, of the sources or a library, an alias of one included, as in TwinCAT; an elementary type, an enumeration and an `ARRAY` TYPE are taken. Without the feature `n` objects are created",
      summary: "no __NEW(T, n) of a FUNCTION_BLOCK, STRUCT or UNION",
      constructs: ["__NEW(T, n) of a FUNCTION_BLOCK, STRUCT or UNION"],
    },
    fb_exit: {
      docs: "a METHOD `FB_exit` of a FUNCTION_BLOCK runs when `__DELETE` frees an instance, that of a derived block behind a POINTER TO its base included, then those of the instances it holds, then the base block's; nothing else calls it ([below](#fb_exit)). Without the feature it is never called",
      summary: "FB_exit of a FUNCTION_BLOCK runs when __DELETE frees it",
      constructs: ["FB_exit"],
    },
    multiline_strings: {
      docs: "a string or character literal that runs over a line end, which becomes part of its value; IEC 61131-3 writes a line end as `$N`, `$L` or `$R`",
      summary: "a string literal that runs over a line end",
      constructs: ["A string literal over a line end"],
    },
    bit_conversions_by_value: {
      docs: "`REAL_TO_DWORD`, `DWORD_TO_REAL`, `LREAL_TO_LWORD` and `LWORD_TO_LREAL`, also written `TO_DWORD(r)` and so on, convert the value, as TwinCAT does: `REAL_TO_DWORD(1.0)` is 1; without the feature they copy the bits, as in IEC 61131-3 Table 24: 16#3F800000 ([below](#bit_conversions_by_value))",
      summary: "REAL_TO_DWORD and the like convert the value, not the bits",
      constructs: [
        "REAL_TO_DWORD",
        "DWORD_TO_REAL",
        "LREAL_TO_LWORD",
        "LWORD_TO_LREAL",
      ],
    },
    no_first_falling_edge: {
      docs: "`F_TRIG` and an `F_EDGE` input see no falling edge in the first call: `F_TRIG` starts with `M` TRUE, as in TwinCAT; without the feature `M` starts at FALSE, as in IEC 61131-3, so a first call with `CLK` FALSE sets `Q` ([below](#no_first_falling_edge))",
      summary: "F_TRIG and F_EDGE see no edge in the first call",
      constructs: ["F_TRIG", "F_EDGE"],
    },
    empty_constructs: {
      docs: "a `CASE` without a label, with or without an `ELSE`, and a `STRUCT` without a field; IEC 61131-3 asks for at least one of each",
      summary: "a CASE without a label and a STRUCT without a field",
      constructs: ["CASE without a label", "STRUCT without a field"],
    },
    task_without_priority: {
      docs: "a `TASK` whose properties do not give its `PRIORITY`, `TASK t(INTERVAL := T#10ms);`; IEC 61131-3 makes `SINGLE` and `INTERVAL` optional, `PRIORITY` not",
      summary: "a TASK without PRIORITY",
      constructs: ["TASK without PRIORITY"],
    },
    for_any_variable: {
      docs: "a member, an `ARRAY` element, a dereferenced pointer or a `PROPERTY` with GET and SET as the control variable of a `FOR`, `FOR s.i := 1 TO 3 DO`, which runs as `s.i := s.i + 1` written out ([below](#for-control-variables)); IEC 61131-3 takes the name of a variable only",
      summary:
        "a member, an element, p^ or a PROPERTY as the control variable of a FOR",
      constructs: ["FOR over a member, an element, p^ or a PROPERTY"],
    },
    derived_pointer_inouts: {
      docs: "a `POINTER TO` a derived `FUNCTION_BLOCK` for a `VAR_IN_OUT` that is a `POINTER TO` one of its base blocks; what the callee stores there is the caller's pointer ([below](#pointers-to-derived-blocks))",
      summary:
        "a POINTER TO a derived block for a VAR_IN_OUT that is a POINTER TO its base",
      constructs: ["POINTER TO a derived block as VAR_IN_OUT"],
    },
    no_positional_block_arguments: {
      docs: "no argument without its input's name in the call of a `FUNCTION_BLOCK` instance: `fb(4)`, which IEC 61131-3 allows, is refused, as TwinCAT does; a `FUNCTION` and a `METHOD` take both",
      summary: "no positional arguments in the call of a block instance",
      constructs: ["positional argument of a block instance"],
    },
    enum_bit_patterns: {
      docs: "a value of an enumeration past the range of its written base type that its bits can hold is stored by its low bits, as TwinCAT does: `(A := 16#FFFF) INT` is -1; one below 0 of an unsigned base type has a warning ([below](#enumeration-values-as-bit-patterns)). Without the feature it is refused, as in IEC 61131-3",
      summary:
        "an enumeration value past its base type is stored by its low bits",
      constructs: ["enumeration value past its base type"],
    },
    no_ltime_timer_presets: {
      docs: "no `LTIME` preset `PT` of a `TIME` timer: `ton1(PT := LTIME#1s)`, which IEC 61131-3 allows (Table 46), is refused, as TwinCAT does; `LTP`, `LTON` and `LTOF` take one ([below](#ltime-presets))",
      summary: "no LTIME preset PT of the timers TP, TON and TOF",
      constructs: ["LTIME preset of TP, TON or TOF"],
    },
    required_function_inputs: {
      docs: "every input without an initial value is given in the call of a `FUNCTION`: `F(a := 1)` without `b`, which IEC 61131-3 allows (6.6.1.4: `b` has its initial value), is refused, as TwinCAT does ([below](#inputs-left-out-of-a-call))",
      summary: "no input left out in the call of a FUNCTION",
      constructs: ["call of a FUNCTION without one of its inputs"],
    },
    constant_bit_access: {
      docs: "a bit selected by the name of a constant: `w.K` with `K : INT := 3` is `w.3`; IEC 61131-3 takes an integer literal only (Table 17)",
      summary: "a bit selected by a constant's name (w.K)",
      constructs: ["bit selected by a constant"],
    },
    pointer_time_conversions: {
      docs: "`TO_TIME(p)`, `TO_LTIME(p)`, `TO_DT(p)` and the other conversions to a duration or a date convert the address a POINTER TO holds, with a warning; without it they are refused",
      summary: "TO_TIME, TO_DT ... of a pointer's address",
      constructs: ["address converted to a duration or a date"],
    },
    accessor_access_specifiers: {
      docs: "an access specifier on one accessor of a `PROPERTY`, `SET PROTECTED`, which replaces the `PROPERTY`'s for it ([below](#access-specifiers-of-get-and-set))",
      summary: "an access specifier on GET or SET of a PROPERTY",
      constructs: ["Access specifier of GET", "Access specifier of SET"],
    },
    pou_access_specifiers: {
      docs: "`PUBLIC`, `PRIVATE` and `PROTECTED` after `PROGRAM`, `FUNCTION`, `FUNCTION_BLOCK`, `INTERFACE` and `TYPE`, read without effect; `INTERNAL` there is IEC 61131-3's own (6.9.2) and needs no feature",
      summary:
        "PUBLIC, PRIVATE and PROTECTED on a PROGRAM, FUNCTION, FUNCTION_BLOCK, INTERFACE or TYPE",
      constructs: ["PUBLIC, PRIVATE or PROTECTED of a declaration"],
    },
    interface_access_specifiers: {
      docs: "`PUBLIC` or `INTERNAL` on a `METHOD` of an `INTERFACE`; IEC 61131-3 writes no access specifier there, all are PUBLIC (6.6.6.3) ([below](#access-specifiers-in-an-interface))",
      summary: "PUBLIC or INTERNAL on a METHOD of an INTERFACE",
      constructs: ["Access specifier of a METHOD in an INTERFACE"],
    },
    library_internal_access: {
      docs: "a library that uses an `INTERNAL` declaration of another library, or gives an INTERFACE's member as `INTERNAL`, builds, with a warning ([below](#internal-declarations-of-a-library)); a program's use is an error in every set",
      summary: "a library using another library's INTERNAL declaration",
      constructs: ["INTERNAL declaration of another library"],
    },
    any_to_conversions: {
      docs: "`ANY_TO_UDINT(x)` and the like, TwinCAT's other name of the overloaded conversions; IEC 61131-3 names them `TO_UDINT` (Table 22)",
      summary: "ANY_TO_<type>(x) as another name of TO_<type>(x)",
      constructs: ["ANY_TO_UDINT and the like"],
    },
    empty_arrays: {
      docs: "an `ARRAY` whose upper bound is below its lower one, `ARRAY[1..0] OF INT`, has no element ([below](#arrays-without-elements)); without it the bounds are refused",
      summary: "an ARRAY without elements, ARRAY[1..0]",
      constructs: ["ARRAY without elements"],
    },
    assignment_expressions: {
      docs: "an assignment in parentheses inside an expression, `IF (a := b) = 0 THEN`, stores and gives the value of its target ([below](#assignments-inside-expressions)); without it `(a := b)` is a structure initializer, which a statement does not take",
      summary: "an assignment inside an expression, IF (a := b) = 0",
      constructs: ["Assignment inside an expression"],
    },
  } as const satisfies Record<string, FeatureSpec>),
);

export type FeatureId = keyof typeof FEATURES;

/** Every feature a profile may enable, in registry order. */
export const KNOWN_FEATURES: readonly FeatureId[] = Object.freeze(
  Object.keys(FEATURES) as FeatureId[],
);
