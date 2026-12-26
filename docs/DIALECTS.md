# Dialect Profiles

A dialect profile names the language features beyond IEC 61131-3 that a compile accepts. The compiler
has one built-in profile, `iec-3` (IEC 61131-3 Ed. 3, 2013); every other profile is input data given on
the command line (or as an object through the library API). A vendor profile is input data and is not
shipped here.

## Selecting a dialect

| Given                                       | Features in effect                                          |
| ------------------------------------------- | ----------------------------------------------------------- |
| no `--dialect`, no `--dialect-file`         | the default set: `pointer_to`, `reference_to`, `ref_assign`, `fb_property`, `st_actions`, `bare_self_caret`, `enum_dot_qualify`, `struct_compare`, `dynamic_memory`, `var_inst`, `omitted_named_args`, `trailing_call_commas`, `empty_init_parens`, `empty_array_literals`, `short_circuit_boolean_ops`, `contextual_keyword_names`, `statement_labels`, `permissive_for`, `property_header_semicolon`, `trailing_enum_commas`, `set_reset_assignments`, `enum_integer_ops`, `memory_builtins`, `library_inout_arguments`, `reference_property_writes`, `generic_inputs`, `array_of_arrays`, `void_call_results`, `action_arguments`, `char_integer_compare`, `fb_input_read`, `default_var_external_access`, `qualified_only_attribute`, `var_in_out_constant`, `chained_assignments`, `persistent_variables`, `address_words`, `standard_parameter_names`, `pou_header_semicolon`, `duration_unit_fractions`, `multiline_strings`, `bit_conversions_by_value`, `no_first_falling_edge`, `empty_constructs`, `task_without_priority`, `required_function_inputs`, `constant_bit_access` |
| `--dialect iec-3`                           | none                                                        |
| `--dialect <id>`                            | the profile's features plus those it inherits               |
| one `--dialect-file <path>`, no `--dialect` | that file's profile                                         |
| several `--dialect-file`, no `--dialect`    | the default set, with a warning naming the profiles         |
| `--dialect-path` only, no `--dialect`       | the default set (the folder's profiles are only checked)    |

The default set is the compiler's behaviour before profiles existed, plus the TwinCAT/CODESYS syntax the
compiler accepts in its default flavour, so a build with no dialect flag behaves exactly as before. `iec-3` is
the strict profile: it enables no feature. A vendor form is a feature in the default set and off in `iec-3`,
so `iec-3` refuses it while a build with no flag is unchanged. A profile that `extends: "iec-3"` accepts such
a form only when it lists the feature (any id marked `(default set)` in the table below). A few Ed. 3 rules
have no feature and belong to the built-in `iec-3` itself,
not to the profiles that extend it (see [Rules of the iec-3 profile itself](#rules-of-the-iec-3-profile-itself)). The default is not
`iec-3`: it selects no profile, so `--print-dialect` and `--check --json` report its id as `null`.

The id `iec` is reserved and is not an alias: `--dialect iec`, a profile with `"extends": "iec"` and a
profile whose own `id` is `iec` (file, `--dialect-path` entry or object) are refused with an error that
names `iec-3`. A profile whose own `id` is `iec-3` is refused unless it is the built-in profile itself (no
`extends`, no features, empty `semantics`, and no `name` or the built-in's): such a file or object (the
exported `IEC_PROFILE` included) selects `iec-3`. A file can never report itself as the built-in profile while
enabling other features: a profile derived from it names its own id and `"extends": "iec-3"`.

The id `default` is also reserved: a profile with that id (file, folder entry or profile object) is refused
with `<where>: the id 'default' is reserved for the built-in default feature set`, because the default set is
the feature set selected when no profile is named, not a profile an add-on may shadow.

Each profile id is loaded once: the same id from two different files (`--dialect-file`, `--dialect-path`
folders, or a profile object) is an error naming both. A file or folder reached more than once (given twice,
spelled `./d/` and `d`, absolute and relative, through a symbolic link, or a `--dialect-file` inside a
`--dialect-path` folder) is one source, compared by its real path. On Windows paths that differ only in
letter case (`C:\w\d\foo.json` and `c:\w\d\foo.json`) are the same file.

A profile from a `--dialect-path` folder stops the compile only when it is the selected one, by `--dialect`
or as the single `--dialect-file`, or passed as the `dialect` object (or the selected one extends it). Any other that cannot be read, is invalid or does not resolve is skipped with a
warning naming the file, and the compile goes on. A `--dialect-file` is named explicitly, so its errors
always stop the compile.

`--dialect <id>` selects the built-in `iec-3` or the loaded profile of that id. A profile id is unique
across every source (the `--dialect-file` files, every `*.json` in the `--dialect-path` folders and a
profile object), so the order the sources are given in never decides which profile an id names. `--feature +id`, `--feature -id`
(and a bare `--feature id`, the same as `+id`) are applied in order after the profile.

`--print-dialect` prints the result and exits without compiling:

```bash
$ strucpp --print-dialect
{"id":null,"features":["action_arguments","address_words","array_of_arrays","bare_self_caret","bit_conversions_by_value","chained_assignments","char_integer_compare","constant_bit_access","contextual_keyword_names","default_var_external_access","duration_unit_fractions","dynamic_memory","empty_array_literals","empty_constructs","empty_init_parens","enum_dot_qualify","enum_integer_ops","fb_input_read","fb_property","generic_inputs","library_inout_arguments","memory_builtins","multiline_strings","no_first_falling_edge","omitted_named_args","permissive_for","persistent_variables","pointer_to","pou_header_semicolon","property_header_semicolon","qualified_only_attribute","ref_assign","reference_property_writes","reference_to","required_function_inputs","set_reset_assignments","short_circuit_boolean_ops","st_actions","standard_parameter_names","statement_labels","struct_compare","task_without_priority","trailing_call_commas","trailing_enum_commas","var_in_out_constant","var_inst","void_call_results"]}
$ strucpp --dialect iec-3 --feature +program_methods --print-dialect
{"id":"iec-3","features":["program_methods"]}
```

`--check` (analysis only, see [CLI.md](CLI.md#check)) resolves the dialect the same way. Its JSON report
names the resolved id in `dialect`, and a bad profile exits 2.

## Profile format

```json
{
  "id": "vendor-a",
  "name": "Vendor A",
  "extends": "iec-3",
  "features": ["program_methods", "pointer_to", "reference_to", "ref_assign"],
  "semantics": {}
}
```

| Key         | Required | Meaning                                                                                  |
| ----------- | -------- | ---------------------------------------------------------------------------------------- |
| `id`        | yes      | The profile's id; in a `--dialect-path` folder it must equal the file name (`<id>.json`) |
| `name`      | no       | A display name (defaults to the id)                                                      |
| `extends`   | no       | A parent profile id (`iec-3` or another loaded profile); its features are inherited      |
| `features`  | no       | Feature ids from the table below                                                         |
| `libraries` | no       | Names of libraries every compile under the profile loads, see [below](#libraries-of-a-profile) |
| `semantics` | no       | Reserved: no key is defined yet, so it must be empty                                     |

The effective features of a profile are its own plus every feature its `extends` chain gives; `iec-3` is
the root. A profile without `extends` has only its own features. Libraries are inherited the same way.

A backup copy of the TwinCAT 3 add-on profile is kept in `dialects/twincat3.json`; it is input data, not a
built-in profile, and loads like any other add-on (`--dialect-file dialects/twincat3.json` or
`--dialect-path dialects --dialect twincat3`). It lists the TwinCAT-specific feature ids; IEC-common
behaviour (`METHOD`/`PROPERTY INTERNAL`, default initialization, unqualified enum members) stays in the
built-in `iec-3` profile. CODESYS-only `conditional_return` is not part of the TwinCAT profile.

### Libraries of a profile

`"libraries": ["vendor-a-standard"]` makes every compile under the profile load that library. A name is the
library's name, not a file, and has no letter case. `twincat3` names [`twincat3-standard`](#twincat3-standard).

- The CLI takes `<name>.stlib` from the `-L` folders or, if none has it, from `libs/dialects/` or `libs/` of the
  compiler. This holds for a program, `--check`, `--test`, `--compile-lib`, `--compile-libs` and `--import-lib`;
  a library compile records it as a dependency. `--no-default-libs` does not leave it out. One that is not
  found ends the run: `dialect '<id>' loads the library '<name>', which is not found: there is no <path> or <path>`.
- `compile()`, `compileStlib()` and `compileLibraries()` read them through `dialectIO`: `nodeDialectIO` of `strucpp/node`
  finds those that come with the compiler. A `dialectIO` without `libraries` needs them passed: `loadDialectLibraries(dialect,
  loaded)` reads those that `loaded` lacks. Without them the compile ends with an error that names them; `analyze()`
  reports it and goes on.
- Building a library the profile itself names needs no copy of it. Several of them are built as one group (`--compile-libs`).
- An archive built with `--builtin` gives way to the program's and other libraries' declarations of the same name.
- `--print-dialect` shows them under `libraries` when there are any.
- The feature `memory_builtins` loads `twincat3-memory` in the same way. That library only declares four functions of
  the C++ runtime (`src/library/runtime-library.ts`): it is part of the compiler, needs no file and no `dialectIO`, and an
  archive compiled with it does not depend on it. A library of that name with code of its own takes its place.

#### `twincat3-standard`

The blocks and string functions of TwinCAT's `Tc2_Standard`, with its names, parameters and results. The code is our own
(`libs/sources/dialects/twincat3-standard/`).

- Blocks: `TON`, `TOF`, `TP`, `LTON`, `LTOF`, `LTP`, `CTU`, `CTD`, `CTUD` (WORD values), `R_TRIG`, `F_TRIG`, `SR`, `RS`.
- Functions: `LEN`, `LEFT`, `RIGHT`, `MID`, `CONCAT`, `INSERT`, `DELETE`, `REPLACE`, `FIND`, and each with a `W` in front
  for a WSTRING. Texts have up to 255 characters; longer ones are cut. A position outside the text gives the text
  unchanged (`INSERT`, `DELETE`, `REPLACE`) or an empty one (`MID` below 1).
- A name means the first of: the program's own declaration, another library's, this library's, the bundled IEC one.
  `Tc2_Standard.TON` works with and without a loaded `Tc2_Standard`, whose declarations come first. Another library's
  gives the warning `'X' from library 'Other' replaces the one in the bundled library 'twincat3-standard'`.
- Code compiled with this library's functions keeps them: a library built with `LEN` still calls this one in a program
  that loads another `LEN`, and so do the functions here that call each other. It takes the other library's block where
  that has the same members, else it keeps this one too.
- In a dialect that does not load it (or with none), an archive compiled with it needs it among the given libraries. There
  it serves that archive only: `CTU` and `LEN` in the program are the bundled and built-in ones, and a `TON` of the program is
  another type than the `TON` in the archive's interface.
- Its declarations settle what the features `word_counters`, `standard_parameter_names` and `no_first_falling_edge` settle
  for the bundled IEC blocks: switching one off under `twincat3` changes nothing for its blocks and functions. The IEC
  parameter names (`R` of `CTU`, `IN` of `LEN`) are refused, as in TwinCAT.
- An archive built before the profile loaded it still works, and keeps the bundled `SR`, `RS`, `CTU`, `CTD` and `CTUD`
  it was built with. These are other types than the new ones: assigning, referencing or passing one between it and new
  code is refused; as a VAR_IN_OUT with `the library that declares 'x' was compiled with another SR; compile it again
  with this dialect`. A `POINTER TO` one gives a warning only.

## Features

The table is generated from `FEATURES` in `src/dialect/features.ts`; the `(default set)` marker comes from `DEFAULT_PROFILE` in `src/dialect/profiles.ts`. Run `npm run docs:dialect` after changing the registry.

| Feature                         | Enables                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `program_methods`               | `METHOD` inside a `PROGRAM`; a program reached by name, `P.M()`                                                                                                                                                                                                                                                                                                                                                                               |
| `pointer_to`                    | `POINTER TO`, `ADR()` and `^` on a pointer (default set)                                                                                                                                                                                                                                                                                                                                                                                      |
| `reference_to`                  | `REFERENCE TO` (default set)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ref_assign`                    | the reference assignment `REF=` (default set)                                                                                                                                                                                                                                                                                                                                                                                                 |
| `self_caret`                    | `THIS^.member` and `THIS^.M()`                                                                                                                                                                                                                                                                                                                                                                                                                |
| `property`                      | `PROPERTY` prototypes in an `INTERFACE`                                                                                                                                                                                                                                                                                                                                                                                                       |
| `postfix_enum_base`             | an enumeration base type after the value list, `(A, B) DINT`                                                                                                                                                                                                                                                                                                                                                                                  |
| `named_global_lists`            | a global qualified by its list name, `GVL_A.x`, of the sources or of a library                                                                                                                                                                                                                                                                                                                                                                |
| `struct_extends`                | a STRUCT that inherits another's fields, `ST_B EXTENDS ST_A`, and copies member-wise into its base STRUCT                                                                                                                                                                                                                                                                                                                                     |
| `union`                         | a UNION type, `TYPE U_A : UNION ... END_UNION END_TYPE`                                                                                                                                                                                                                                                                                                                                                                                       |
| `fb_init`                       | init arguments `fb : FB_A(p := 1)` or `fb : FB_A(1)`, one list for each element in `ARRAY[0..1] OF FB_A[(1), (2)]`, and FB_init at start-up                                                                                                                                                                                                                                                                                                   |
| `trunc_dint`                    | `TRUNC(x)` returns DINT for an LREAL too (not only a REAL)                                                                                                                                                                                                                                                                                                                                                                                    |
| `interface_zero`                | `itf := 0` stores NULL in an interface variable                                                                                                                                                                                                                                                                                                                                                                                               |
| `end_semicolon_optional`        | under `--strict`, `END_IF` and the like need no `;`                                                                                                                                                                                                                                                                                                                                                                                           |
| `conditional_pragmas`           | `{IF}`/`{ELSIF}`/`{ELSE}`/`{END_IF}` with `defined()`, `project_defined()`, `hasvalue()`, `AND`/`OR`/`NOT`; defines from `-D` and from `{define}`/`{undefine}` in the source ([below](#conditional-pragmas))                                                                                                                                                                                                                                  |
| `vendor_operators`              | the operators `XSIZEOF(x)` ([below](#vendor-operators)), `__POUNAME()`, `__POSITION()` and `BITADR(x)` ([below](#pou-name-position-and-bit-address-operators))                                                                                                                                                                                                                                                                                |
| `type_colon_optional`           | `TYPE ST_A STRUCT ... END_STRUCT` without the `:` ([below](#type_colon_optional-and-conditional_return))                                                                                                                                                                                                                                                                                                                                      |
| `conditional_return`            | `RETURN (cond);`, a RETURN taken when `cond` is TRUE                                                                                                                                                                                                                                                                                                                                                                                          |
| `platform_types`                | the types `__XINT`/`XINT`, `__UXINT`/`UXINT`, `XWORD` and `PVOID` ([below](#platform-types))                                                                                                                                                                                                                                                                                                                                                  |
| `bit_type`                      | `BIT` as the type of a STRUCT member, packed into shared bytes, or of a UNION member, a byte as a BOOL ([below](#bit-members))                                                                                                                                                                                                                                                                                                                |
| `string_default_80`             | a STRING or WSTRING written without a length holds 80 characters, not 254 ([below](#default-string-length))                                                                                                                                                                                                                                                                                                                                   |
| `fb_property`                   | `PROPERTY` with GET/SET in a `FUNCTION_BLOCK` (default set)                                                                                                                                                                                                                                                                                                                                                                                   |
| `st_actions`                    | `ACTION` blocks in a `PROGRAM` or `FUNCTION_BLOCK`, and `ACTION Owner.Name` (default set)                                                                                                                                                                                                                                                                                                                                                     |
| `bare_self_caret`               | bare `THIS^`, `THIS^()`, and `SUPER^()`, `SUPER^.M()` and `SUPER^.x` (default set)                                                                                                                                                                                                                                                                                                                                                            |
| `enum_dot_qualify`              | an enumeration value written `E.M` (IEC writes `E#M`) (default set)                                                                                                                                                                                                                                                                                                                                                                           |
| `struct_compare`                | `=` and `<>` of two STRUCT values, compared field by field (default set)                                                                                                                                                                                                                                                                                                                                                                      |
| `var_stat`                      | `VAR_STAT` blocks in a FUNCTION, FUNCTION_BLOCK, METHOD or property accessor: variables that keep their value between calls and are one for all instances ([below](#static-variables))                                                                                                                                                                                                                                                        |
| `dynamic_memory`                | `__NEW(type)` and `__DELETE(p)` (default set)                                                                                                                                                                                                                                                                                                                                                                                                 |
| `var_inst`                      | `VAR_INST` blocks in a METHOD or a property accessor (default set)                                                                                                                                                                                                                                                                                                                                                                            |
| `call_result_access`            | `.member`, `[i]`, a bit `.n` and `^` on the result of a function or method call, `F(1).nCode`, `fb.M()[2].v`, `FP()^.x` ([below](#member-access-on-a-call-result))                                                                                                                                                                                                                                                                            |
| `library_namespaces`            | a library's FUNCTIONs, FBs, types, globals and enumeration values named through its namespace, `NS.F(1)`, `t : NS.TON`, also by the library itself ([below](#library-namespaces))                                                                                                                                                                                                                                                             |
| `inline_array_result`           | a FUNCTION or METHOD result or a PROPERTY written as an inline ARRAY, `FUNCTION F : ARRAY[0..2] OF INT`, without the warning ([below](#strict-checks-a-feature-relaxes))                                                                                                                                                                                                                                                                      |
| `query_interface`               | `EXTENDS __SYSTEM.IQueryInterface` and `__QUERYINTERFACE` ([below](#query-operators))                                                                                                                                                                                                                                                                                                                                                         |
| `query_pointer`                 | `EXTENDS __SYSTEM.IQueryInterface` and `__QUERYPOINTER` ([below](#query-operators))                                                                                                                                                                                                                                                                                                                                                           |
| `omitted_named_args`            | a named argument written without a value, `F(a := , b := 2)` (default set)                                                                                                                                                                                                                                                                                                                                                                    |
| `trailing_call_commas`          | a trailing comma in a call argument list, `F(1, 2,)` (default set)                                                                                                                                                                                                                                                                                                                                                                            |
| `empty_init_parens`             | empty init parentheses on an FB instance, `fb : FB_A()`, and an empty initial value of an FB instance or a STRUCT, `fb : FB_A := ()` (default set)                                                                                                                                                                                                                                                                                            |
| `empty_array_literals`          | an empty array literal `[]`, assigned to an ARRAY (default set)                                                                                                                                                                                                                                                                                                                                                                               |
| `short_circuit_boolean_ops`     | the short-circuit BOOL operators `AND_THEN` and `OR_ELSE` (default set)                                                                                                                                                                                                                                                                                                                                                                       |
| `contextual_keyword_names`      | keywords used as ordinary names, enumeration values included: `Task`, `Ref`, `ON`, `WITH`, `OVERRIDE`, `AND_THEN`, `OR_ELSE`, `PROGRAM`, `CONFIGURATION`, `RESOURCE`, `TYPE`, `INTERFACE`, `METHOD`, `PROPERTY`, `NON_RETAIN`, `ACTION`, `CONTINUE`, `ABSTRACT`, `FINAL`, the operators `AND`, `OR`, `XOR`, `NOT` and `MOD`, and `NULL` for a value or member (default set)                                                                   |
| `statement_labels`              | a statement label, `label : statement`, ignored in code generation (default set)                                                                                                                                                                                                                                                                                                                                                              |
| `permissive_for`                | TwinCAT permissive `FOR` forms: `FOR i := a TO endVar := endValue DO` (assigns `endVar` before the loop) and `BYTE`, `WORD`, `DWORD` or `LWORD` control variables (default set)                                                                                                                                                                                                                                                               |
| `property_header_semicolon`     | `PROPERTY P : T;` (a trailing `;` after the property header) (default set)                                                                                                                                                                                                                                                                                                                                                                    |
| `trailing_enum_commas`          | `(A, B,)` (a trailing comma in an inline or named enumeration member list) (default set)                                                                                                                                                                                                                                                                                                                                                      |
| `set_reset_assignments`         | `S=` and `R=` set/reset assignments (`b S= x`, `b R= x`) (default set)                                                                                                                                                                                                                                                                                                                                                                        |
| `enum_integer_ops`              | TwinCAT/CODESYS enumerations: assignments, comparisons, arithmetic/bitwise operations, array indexes and FOR bounds and steps with integers or bit strings, and an operator on an enumeration in a constant, `ARRAY[0..E1.B + 1]` or the value of another enumeration (`V1 := E1.B + 1`); different enumerations compare but, without `enum_conversions`, cannot be stored in each other nor combined arithmetically/bitwise (default set)    |
| `global_scope_operator`         | a leading dot, `.x`, `.GVL.x`, `.FN()` or `.E1.A1`, naming a global variable, FUNCTION or enumeration value also where a local variable hides it (the global namespace operator)                                                                                                                                                                                                                                                              |
| `repeated_semicolons`           | a repeated `;` after a declaration or a PROPERTY header, `x : INT;;`                                                                                                                                                                                                                                                                                                                                                                          |
| `case_else_anywhere`            | labels after the `ELSE` branch of a `CASE`, or an `ELSE` before the first one; the branch still runs only when no label matches                                                                                                                                                                                                                                                                                                               |
| `repeated_named_args`           | an input given more than once in a FUNCTION_BLOCK call, `fb(a := 1, a := 2)`, an output in any call or a member in an initial value, `f : FB := (a := 1, a := 2)`: a warning, and the last value is the one passed. An input of a FUNCTION or METHOD, an earlier value that holds a call and an output captured into two variables stay errors                                                                                                |
| `integer_into_pointer`          | an integer stored in a `POINTER TO`: assignments, initial values, input arguments and captured outputs take 8-, 16- and 64-bit integers and integer constants, with a warning unless the integer is 64 bits wide; 32-bit variables and differences of addresses stay errors                                                                                                                                                                   |
| `mixed_pointer_selection`       | `SEL` and `MUX` of `POINTER TO` values to different types: the selection has the first one's type, as a `POINTER TO` takes a pointer to another type; `--strict` and `REF_TO` values keep one type                                                                                                                                                                                                                                            |
| `unused_declarations`           | errors in a declaration no PROGRAM reaches, directly or through others: warnings, and the declaration and those using it are left out of the C++; any mention and an `{attribute 'linkalways'}` count as a use. A syntax error in it is a warning too, but one at its opening keyword inside another declaration, or an open comment, pragma or literal, stays an error. Not in a library compile or where there is no PROGRAM                |
| `enum_conversions`              | a value of one enumeration where another one with a base type at least as wide is expected, with a warning: assignments, initial values, inputs, captured outputs, `CASE` labels; a REFERENCE TO one bound to a variable of another or an integer of the same base type; operators also combine two of different base types, giving an integer (with `enum_integer_ops`)                                                                      |
| `constant_addresses`            | `ADR(c)` of a `CONSTANT` variable, or an element or member of one, as an ordinary pointer value; a write through it is the program's responsibility                                                                                                                                                                                                                                                                                           |
| `memory_builtins`               | the memory functions `MEMCPY`, `MEMSET`, `MEMMOVE` and `MEMCMP`, which the library `twincat3-memory` declares, and read-only `ADR(constant)` operands of `MEMCPY` and `MEMMOVE` `SRCADDR` and `MEMCMP` `PBUF1`/`PBUF2` (default set)                                                                                                                                                                                                          |
| `library_inout_arguments`       | literals and expressions passed to a library `VAR_IN_OUT` through a temporary copy (default set)                                                                                                                                                                                                                                                                                                                                              |
| `reference_property_writes`     | writes through a GET-only `REFERENCE TO` property (interfaces and function blocks) (default set)                                                                                                                                                                                                                                                                                                                                              |
| `generic_inputs`                | a generic `ANY`/`ANY_<type>` input of a user FUNCTION, FUNCTION_BLOCK or METHOD (default set)                                                                                                                                                                                                                                                                                                                                                 |
| `array_of_arrays`               | an inline `ARRAY` as the element type of an `ARRAY`, `ARRAY[0..1] OF ARRAY[0..2] OF INT` (default set)                                                                                                                                                                                                                                                                                                                                        |
| `void_call_results`             | a METHOD or FUNCTION without a result used as a value, `x := fb.M()`: the value is its first `VAR_OUTPUT`; one without a `VAR_OUTPUT` and an ACTION have none (default set)                                                                                                                                                                                                                                                                   |
| `action_arguments`              | arguments on an ACTION call, binding its owner block inputs and outputs (default set)                                                                                                                                                                                                                                                                                                                                                         |
| `char_integer_compare`          | comparing a `CHAR` with an integer by its character code, `c = 16#41` (default set)                                                                                                                                                                                                                                                                                                                                                           |
| `fb_input_read`                 | reading a FUNCTION_BLOCK `VAR_INPUT` from outside the block (default set)                                                                                                                                                                                                                                                                                                                                                                     |
| `default_var_external_access`   | reading, writing and calling through default `VAR` members (no access specifier) of a source `FUNCTION_BLOCK` or `PROGRAM` from outside it (default set)                                                                                                                                                                                                                                                                                      |
| `qualified_only_attribute`      | the `{attribute 'qualified_only'}` pragma on a TYPE enumeration or a `VAR_GLOBAL` block; with `named_global_lists` it covers the list's later blocks too (default set)                                                                                                                                                                                                                                                                        |
| `bit_variables`                 | `BIT` as the type of a FUNCTION_BLOCK's variable, input or output and of a METHOD's or PROPERTY's result, stored as a BOOL ([below](#bit-members))                                                                                                                                                                                                                                                                                            |
| `differing_signatures`          | a PROPERTY, or an inherited METHOD, whose types differ from the INTERFACE's: integers and bit strings, REAL and LREAL or strings of other lengths; an inherited METHOD with more parameters, with a warning; an alias for its type in a METHOD's inputs, outputs and result; and a METHOD or PROPERTY redeclared with another result type ([below](#differing-signatures))                                                                    |
| `accessor_parameters`           | `VAR_INPUT` and `VAR_OUTPUT` blocks in a property accessor, which are its local variables: no call can pass them                                                                                                                                                                                                                                                                                                                              |
| `string_reference_lengths`      | a `REFERENCE TO STRING(n)` or `REFERENCE TO WSTRING(n)` bound to a string variable of another length, which it reads and writes as a string of its own length                                                                                                                                                                                                                                                                                 |
| `literal_references`            | a string literal passed to a `REFERENCE TO STRING` or `REFERENCE TO WSTRING` input, which refers to a constant copy of it                                                                                                                                                                                                                                                                                                                     |
| `reference_zero`                | `r REF= 0` for a `REFERENCE TO` (an integer 0 written with literals): the reference then refers to nothing                                                                                                                                                                                                                                                                                                                                    |
| `null_as_number`                | `NULL` as a 64-bit zero: stored in LWORD, LINT, ULINT, REAL or LREAL and compared with any number; without the feature it is only the null address                                                                                                                                                                                                                                                                                            |
| `unsigned_not`                  | `NOT` of a signed integer or an enumeration is the unsigned complement in its width: `l := NOT i` of an INT 1 is 65534, without the feature -2                                                                                                                                                                                                                                                                                                |
| `signed_negation`               | `-` of an unsigned integer or bit string of 32 or 64 bits is signed in its width: `l := -ud` of a UDINT 5 is -5 and `-ud < 0` is TRUE; without the feature a 32-bit one is negated by value, as a LINT, and a 64-bit one stays unsigned                                                                                                                                                                                                       |
| `inline_subranges`              | a subrange written as the element type of an `ARRAY` or as the type of a FUNCTION, METHOD or PROPERTY, `ARRAY[1..2] OF UINT(1..5)`, `FUNCTION F : UINT(0..3)`                                                                                                                                                                                                                                                                                 |
| `inline_enum_elements`          | an enumeration written as the element type of an `ARRAY`, `ARRAY[0..1] OF (Idle, Run)`                                                                                                                                                                                                                                                                                                                                                        |
| `string_byte_index`             | `s[i]` of a STRING is a BYTE and of a WSTRING a WORD, counted from 0 up to the declared length; without it, Ed. 3's CHAR or WCHAR, counted from 1 up to the current length                                                                                                                                                                                                                                                                    |
| `sizeof_bounds`                 | `SIZEOF(T)` of a type or a variable in the bounds of an `ARRAY` or a subrange and in the constants they use, `ARRAY[0..4 * SIZEOF(ST_A)]`                                                                                                                                                                                                                                                                                                     |
| `string_length_expressions`     | the length of a `STRING` or `WSTRING` as a constant expression, `STRING(GVL.nLen)`, `STRING(nLen + 1)` and, with `sizeof_bounds`, `STRING(SIZEOF(T))`; without it a number or the name of a constant, under `iec-3` a number only                                                                                                                                                                                                             |
| `same_width_comparison`         | a signed and an unsigned integer compared in their common width: `d < ud` compares both as DINT, `l = ul` as LINT, and an unsigned variable beside a negative constant as unsigned (`ud > -1` is FALSE); without the feature by value. It warns either way. A FOR loop compares its variable with its end so too, and `MAX`, `MIN` and `LIMIT` compare in that type, a WORD or BYTE beside a signed integer as DINT, and give it              |
| `sibling_field_defaults`        | in the default of a STRUCT field the name of another field is that field, also where a global constant has the name: with `K : INT := 3` a global constant, `STRUCT K : INT := 1; a : INT := K; END_STRUCT` starts `a` at 1; without the feature a constant's name is the constant, 3                                                                                                                                                         |
| `unsigned_arithmetic`           | arithmetic of `USINT`, `UINT`, `BYTE` and `WORD` is computed as 32 bits unsigned, as that of `UDINT` is: with the UINTs 100 and 300 `l := u - u3` stores 4294967096 in a LINT and `(u - u3) > 5` is TRUE; a signed variable of up to 32 bits beside one of them or a `UDINT` or `DWORD` makes `+ - * /` and MOD signed in 32 bits, while AND, OR and XOR with one stay unsigned; without the feature all of these are computed by value, -200 |
| `unsigned_abs`                  | `ABS` of an unsigned integer expression gives it unchanged, as 32 bits at least: `ABS(u - u3)` of the UINTs 100 and 300 is 4294967096; without the feature the difference is taken by value, 200. A constant is taken by value either way                                                                                                                                                                                                     |
| `action_override`               | an ACTION of a derived FUNCTION_BLOCK with the name of an ACTION or a parameterless METHOD of its base block, or a METHOD with the name of a base ACTION, which overrides it ([below](#redeclared-actions))                                                                                                                                                                                                                                   |
| `enum_as_number`                | an enumeration's number where TwinCAT takes it: integer `CASE` labels for an enumeration, an enumeration's values as labels for an integer, an enumeration as `FOR` control variable, stored in a REAL or LREAL, and as argument of the numeric standard functions, beside an integer in `SEL`, `MUX`, `MAX`, `MIN` and `LIMIT` included (with `enum_integer_ops`)                                                                            |
| `strict_enumerations`           | the `{attribute 'strict'}` pragma on a TYPE enumeration: a variable of it takes the enumeration's own values only, and no arithmetic uses it ([below](#strict-enumerations)); without the feature the pragma is ignored with a warning                                                                                                                                                                                                        |
| `var_in_out_constant`           | `VAR_IN_OUT CONSTANT`, a read-only reference parameter, with `ADR()` of it (default set)                                                                                                                                                                                                                                                                                                                                                      |
| `dynamic_creation_attribute`    | `__NEW` of a FUNCTION_BLOCK, STRUCT or UNION of the sources needs `{attribute 'enable_dynamic_creation'}` on its declaration, a derived one on its own; an alias counts as the type it names. A library's types are not checked. Without the feature the attribute is not needed                                                                                                                                                              |
| `word_counters`                 | `CTU`, `CTD` and `CTUD` of the bundled library, bare or as `iec_standard_fb.CTU`, count in WORD: `PV` and `CV` go to 65535; without the feature they are INT, as in IEC 61131-3. A CTU of the sources or of another library stays as declared, and a library keeps the counters it was compiled with                                                                                                                                          |
| `chained_assignments`           | a chained assignment, `a := b := x;`, from right to left: each target gets the value the one after it holds then. A PROPERTY can only be the first target (default set)                                                                                                                                                                                                                                                                       |
| `persistent_variables`          | the qualifier `PERSISTENT` of a variable block, `VAR PERSISTENT` or `VAR RETAIN PERSISTENT`, compiled as `RETAIN` (default set)                                                                                                                                                                                                                                                                                                               |
| `address_words`                 | the type `__XWORD`, an unsigned number as wide as an address (with `platform_types` too), and `REF_LINK(x)`, the reference to `x` as a call (default set)                                                                                                                                                                                                                                                                                     |
| `standard_parameter_names`      | TwinCAT's names for the parameters of the standard counters, bistables and string functions, beside the standard's: `ctu(RESET := x)` for `R`, `ctd(LOAD := x)` for `LD`, `sr(SET1 := x)` for `S1`, `LEN(STR := s)` for `IN`, `LEFT(STR := s, SIZE := 2)` (default set)                                                                                                                                                                       |
| `pou_header_semicolon`          | a `;` between the header of a FUNCTION, FUNCTION_BLOCK, PROGRAM or METHOD and its declarations, `FUNCTION F : INT; VAR ...` (default set)                                                                                                                                                                                                                                                                                                     |
| `duration_unit_fractions`       | a fraction on any unit of a duration literal, `T#1.5h30m` for two hours; without it only the last unit takes one (default set)                                                                                                                                                                                                                                                                                                                |
| `no_negated_outputs`            | no `NOT` before the name of an output in a call: `f(NOT q => x)`, which gives `x` the complement of `q` in IEC 61131-3, is refused, as TwinCAT does                                                                                                                                                                                                                                                                                           |
| `plain_en_eno`                  | an `EN` or `ENO` a POU declares is a parameter like any other: the body runs whatever `EN` holds, and only the body sets `ENO`, as in TwinCAT; without it a call with `EN` FALSE skips the body, and `ENO` tells whether it ran                                                                                                                                                                                                               |
| `property_over_method`          | a `PROPERTY` may have the name of a `METHOD` its block inherits, which it hides, with a warning as in TwinCAT                                                                                                                                                                                                                                                                                                                                 |
| `method_under_property`         | a `METHOD` or `ACTION` may have the name of a `PROPERTY` its block inherits, with a warning; the name stays the `PROPERTY` and only a call through an `INTERFACE` reaches the `METHOD`, as in TwinCAT                                                                                                                                                                                                                                         |
| `no_new_user_type_arrays`       | no `__NEW(T, n)` of a FUNCTION_BLOCK, STRUCT or UNION `T`, of the sources or a library, an alias of one included, as in TwinCAT; an elementary type, an enumeration and an `ARRAY` TYPE are taken. Without the feature `n` objects are created                                                                                                                                                                                                |
| `fb_exit`                       | a METHOD `FB_exit` of a FUNCTION_BLOCK runs when `__DELETE` frees an instance, that of a derived block behind a POINTER TO its base included, then those of the instances it holds, then the base block's; nothing else calls it ([below](#fb_exit)). Without the feature it is never called                                                                                                                                                  |
| `multiline_strings`             | a string or character literal that runs over a line end, which becomes part of its value; IEC 61131-3 writes a line end as `$N`, `$L` or `$R` (default set)                                                                                                                                                                                                                                                                                   |
| `bit_conversions_by_value`      | `REAL_TO_DWORD`, `DWORD_TO_REAL`, `LREAL_TO_LWORD` and `LWORD_TO_LREAL`, also written `TO_DWORD(r)` and so on, convert the value, as TwinCAT does: `REAL_TO_DWORD(1.0)` is 1; without the feature they copy the bits, as in IEC 61131-3 Table 24: 16#3F800000 ([below](#bit_conversions_by_value)) (default set)                                                                                                                              |
| `no_first_falling_edge`         | `F_TRIG` and an `F_EDGE` input see no falling edge in the first call: `F_TRIG` starts with `M` TRUE, as in TwinCAT; without the feature `M` starts at FALSE, as in IEC 61131-3, so a first call with `CLK` FALSE sets `Q` ([below](#no_first_falling_edge)) (default set)                                                                                                                                                                     |
| `empty_constructs`              | a `CASE` without a label, with or without an `ELSE`, and a `STRUCT` without a field; IEC 61131-3 asks for at least one of each (default set)                                                                                                                                                                                                                                                                                                  |
| `task_without_priority`         | a `TASK` whose properties do not give its `PRIORITY`, `TASK t(INTERVAL := T#10ms);`; IEC 61131-3 makes `SINGLE` and `INTERVAL` optional, `PRIORITY` not (default set)                                                                                                                                                                                                                                                                         |
| `for_any_variable`              | a member, an `ARRAY` element, a dereferenced pointer or a `PROPERTY` with GET and SET as the control variable of a `FOR`, `FOR s.i := 1 TO 3 DO`, which runs as `s.i := s.i + 1` written out ([below](#for-control-variables)); IEC 61131-3 takes the name of a variable only                                                                                                                                                                 |
| `derived_pointer_inouts`        | a `POINTER TO` a derived `FUNCTION_BLOCK` for a `VAR_IN_OUT` that is a `POINTER TO` one of its base blocks; what the callee stores there is the caller's pointer ([below](#pointers-to-derived-blocks))                                                                                                                                                                                                                                       |
| `no_positional_block_arguments` | no argument without its input's name in the call of a `FUNCTION_BLOCK` instance: `fb(4)`, which IEC 61131-3 allows, is refused, as TwinCAT does; a `FUNCTION` and a `METHOD` take both                                                                                                                                                                                                                                                        |
| `enum_bit_patterns`             | a value of an enumeration past the range of its written base type that its bits can hold is stored by its low bits, as TwinCAT does: `(A := 16#FFFF) INT` is -1; one below 0 of an unsigned base type has a warning ([below](#enumeration-values-as-bit-patterns)). Without the feature it is refused, as in IEC 61131-3                                                                                                                      |
| `no_ltime_timer_presets`        | no `LTIME` preset `PT` of a `TIME` timer: `ton1(PT := LTIME#1s)`, which IEC 61131-3 allows (Table 46), is refused, as TwinCAT does; `LTP`, `LTON` and `LTOF` take one ([below](#ltime-presets))                                                                                                                                                                                                                                               |
| `required_function_inputs`      | every input without an initial value is given in the call of a `FUNCTION`: `F(a := 1)` without `b`, which IEC 61131-3 allows (6.6.1.4: `b` has its initial value), is refused, as TwinCAT does ([below](#inputs-left-out-of-a-call)) (default set)                                                                                                                                                                                            |
| `constant_bit_access`           | a bit selected by the name of a constant: `w.K` with `K : INT := 3` is `w.3`; IEC 61131-3 takes an integer literal only (Table 17) (default set)                                                                                                                                                                                                                                                                                              |
| `pointer_time_conversions`      | `TO_TIME(p)`, `TO_LTIME(p)`, `TO_DT(p)` and the other conversions to a duration or a date convert the address a POINTER TO holds, with a warning; without it they are refused                                                                                                                                                                                                                                                                 |
| `accessor_access_specifiers`    | an access specifier on one accessor of a `PROPERTY`, `SET PROTECTED`, which replaces the `PROPERTY`'s for it ([below](#access-specifiers-of-get-and-set))                                                                                                                                                                                                                                                                                     |
| `pou_access_specifiers`         | `PUBLIC`, `PRIVATE` and `PROTECTED` after `PROGRAM`, `FUNCTION`, `FUNCTION_BLOCK`, `INTERFACE` and `TYPE`, read without effect; `INTERNAL` there is IEC 61131-3's own (6.9.2) and needs no feature                                                                                                                                                                                                                                            |
| `interface_access_specifiers`   | `PUBLIC` or `INTERNAL` on a `METHOD` of an `INTERFACE`; IEC 61131-3 writes no access specifier there, all are PUBLIC (6.6.6.3) ([below](#access-specifiers-in-an-interface))                                                                                                                                                                                                                                                                  |
| `library_internal_access`       | a library that uses an `INTERNAL` declaration of another library, or gives an INTERFACE's member as `INTERNAL`, builds, with a warning ([below](#internal-declarations-of-a-library)); a program's use is an error in every set                                                                                                                                                                                                               |
| `any_to_conversions`            | `ANY_TO_UDINT(x)` and the like, TwinCAT's other name of the overloaded conversions; IEC 61131-3 names them `TO_UDINT` (Table 22)                                                                                                                                                                                                                                                                                                              |
| `empty_arrays`                  | an `ARRAY` whose upper bound is below its lower one, `ARRAY[1..0] OF INT`, has no element ([below](#arrays-without-elements)); without it the bounds are refused                                                                                                                                                                                                                                                                              |
| `assignment_expressions`        | an assignment in parentheses inside an expression, `IF (a := b) = 0 THEN`, stores and gives the value of its target ([below](#assignments-inside-expressions)); without it `(a := b)` is a structure initializer, which a statement does not take                                                                                                                                                                                             |

### Query operators

With `query_interface` or `query_pointer`, an interface opts in by extending `__SYSTEM.IQueryInterface`:

```iecst
INTERFACE I_Motion EXTENDS __SYSTEM.IQueryInterface
METHOD Start : BOOL
END_METHOD
END_INTERFACE
```

`__QUERYINTERFACE(itfSource, itfDest)` binds `itfDest` to the instance behind `itfSource` when it
implements the destination interface, and returns `TRUE`; otherwise it sets `itfDest` to NULL and
returns `FALSE`. `__QUERYPOINTER(itfSource, pDest)` binds a typed `POINTER TO` or `REF_TO` to the
instance and returns `TRUE`; like TwinCAT it does not check the pointee type, so a pointer to another
type receives the instance's address (`ADR` of the instance). A NULL source sets the destination to
NULL and returns `FALSE`. The source is an interface variable, a `REFERENCE TO` one, a PROPERTY or call result giving
an interface, or a FUNCTION_BLOCK instance (`fb`, `p^`, `THIS^`) that implements an interface with the marker. An
interface variable whose interface does not
extend the marker is a warning by default and an error under `--strict` (TwinCAT XAE refuses it; the
query itself works as for a marked source). A destination that is no typed pointer (for example
`PVOID` or a value) is an error. A destination interface that does not extend the marker is a warning by default and an error under
`--strict`, as is a `__QUERYPOINTER` pointee that is no function block implementing the source
interface or a base of one.

## Read-only in-out parameters

`VAR_IN_OUT CONSTANT x : T` is a read-only reference parameter (feature `var_in_out_constant`, in the
default set and off under `--dialect iec-3`): inside the called FUNCTION, FUNCTION_BLOCK, METHOD or
PROGRAM, `x` reads the caller's variable and any write to it, a member or an element is the usual
constant-write error. `ADR(x)`, `ADR(x.field)` and `ADR(x[i])` are allowed (the address of the caller's
storage), while `REF()` and `REF_LINK()` of it are refused. An argument of the declared type binds by
reference, as a plain `VAR_IN_OUT` does, so its address inside the callee is the caller's; a literal,
an expression, a constant or a value of another type is passed through a temporary copy with no
copy-back. Library archives record the parameter as `readOnly`, and a consumer applying the same
rules needs the feature as well.

## Member access on a call result

IEC 61131-3 Ed. 3 puts selectors on variables only, so `x := F(1).nCode;` is not standard and is refused
with no dialect flag and under `iec-3` (table [above](#refusals)). With `call_result_access` a function or
method call in an expression may be followed by `.member` (a STRUCT field, a function block's output or
property), `[i]` (an element of an ARRAY result, a TYPE alias of an ARRAY) and a bit `.n` of a bit string,
in any order and chained: `F(3).inner.v`, `FA(7)[2].v`, `fb.GetR(5).nCode.1`, `a.GetB().GetC().n`,
`F().b.M().c`. The access is type-checked like a variable's access path (`STRUCT 'ST_R' has no member
'NOPE'`, an internal variable of a function block is refused), and the call is evaluated once.

With the feature off, the refusal is the only error an access gets: its member and type are not checked.

A method call on a call result, `obj.GetItf().Run()` and `F().M()`, needs no feature. It is checked like a
call through a variable: `Function block 'FB_W' has no method 'NOPE'`, the parameter names and count, and
`Cannot call method 'M' on 'FS()': it is not a function block instance` for a STRUCT or elementary result.
A REFERENCE TO result is read as what it refers to, so a METHOD may be called on it (`RF().Run(1)`, `f.Self().Self().Run()`).
A POINTER TO or REF_TO result is refused (`Cannot call method 'RUN' on 'PF()': its result is a
POINTER TO or REF_TO; assign the result to a variable first`), and so is invoking a function block
member of a call result. Refused with the feature on (at the first `.` or `[`): a selector on a result that is a REFERENCE TO or POINTER TO (`Member
access on a call result needs a STRUCT or FUNCTION_BLOCK, not a REFERENCE TO or POINTER TO; assign the
result to a variable first`), an index on a result that is not an ARRAY, a STRING included (`An array
index on a call result needs an ARRAY, not STRING; ...`), a member of an enumeration and a bit of a
non-bit-string.

`^` dereferences a POINTER TO or REF_TO result of a named type, `FP()^`, `FP()^.x`, `fb.MP()^.a.0`
(`A dereference of a call result needs the feature call_result_access; ...` with the feature off). On any
other result it is `A dereference of a call result needs a POINTER TO or REF_TO a named type, not ...`. What
follows `^` is the memory the pointer refers to, not a temporary, so `FP()^ := 5;` and `FP()^.x := v;` write
through the pointer.

Selectors and method calls also follow `THIS^.M()`, `THIS.M()` and `SUPER^.M()` (`THIS^.GetS().x`,
`THIS^.Self().Inc();`), and a statement may call a method on a call result, `F().M();`, `fb.M().a.N();`.

A call result is a temporary value (unless reached through `^`): in every mode, with the feature on or off, it cannot be written or
bound to a reference. `F().a := v;`, `F().a REF= x;` and an output binding `fb(q => F().a)` are `A call
result cannot be written: it is a temporary value; assign the result to a variable first`; `r REF= F().a;`
and `REF(F().a)` are `A call result cannot be bound to a reference: ...`. Passed to a VAR_IN_OUT, to a
REFERENCE TO input or to `ADR` it gets those checks' errors (`must be bound to a variable, not an
expression` and the like).

## Default VAR access

A `VAR` section written without an access specifier is `PROTECTED` in IEC 61131-3 Ed. 3 (6.6.3.2,
6.6.5.10, 6.6.7.7), so another POU cannot reach its members; TwinCAT XAE treats a plain `VAR` as public.
The feature `default_var_external_access` (default set; off in `iec-3`, and refused under `--strict` even
when forced on) makes default `VAR` members of source FUNCTION_BLOCKs and PROGRAMs reachable from outside:
reads and writes, member chains, arrays, STRUCT fields, references and pointer dereferences, inherited
members, calls through an FB member, and FB instance initializers. In a PROGRAM this covers a
program-typed variable (`p.x`, nested, array and reference paths) and, with `program_methods`, a program
reached by name (`P.x`, `P.f.v`). Explicit `VAR PUBLIC` keeps working in every profile; explicit
`VAR PRIVATE`, `VAR PROTECTED` and `VAR INTERNAL` keep their scopes (`PRIVATE` only in the declaring block;
`PROTECTED` and `INTERNAL` in it and derived blocks). `VAR_TEMP`, `VAR_EXTERNAL` and the `VAR_INPUT`,
`VAR_OUTPUT` and `VAR_IN_OUT` rules are unchanged, and a `VAR CONSTANT` still refuses writes, including
in an FB instance initializer. Test files
keep their rule that the project's own POUs' internal storage is reachable (library blocks stay closed).
A library archive records only PUBLIC and PRIVATE access, so a library member's default `VAR` cannot be
told from an explicit `PROTECTED` section: library default `VAR` members remain refused in every profile
(the archive format is unchanged; declare `VAR PUBLIC` in the library to expose one).

## Library namespaces

A library archive has a namespace, an ST name that qualifies what it declares: its FUNCTIONs and function
blocks, its types, its global variables and, through an enumeration's name, the enumeration's values. With
`library_namespaces` each may be written qualified: `NS.F(1)`, `fb : NS.FB_A;`, `ARRAY[1..2] OF NS.ST_A`,
`NS.G := 1;`, `e := NS.E_C.Green;` or `e := NS.E_C#Green;` (the enumeration form `E.M` itself needs `enum_dot_qualify`),
`NS.G.M()` on a global function block, the base of `FUNCTION_BLOCK FB_B EXTENDS NS.FB_A`, each interface
of `IMPLEMENTS NS.I_A, I_B` and each base of `INTERFACE I_C EXTENDS NS.I_A`. A
qualified name is the library's declaration of that name: it is checked and generated as the bare name
is, which stays valid as well. The namespace is compared in any letter case. A `--test` file's SETUP and TEST
VAR blocks and the SETUP, TEST and TEARDOWN bodies lower the same qualified names under the run's feature;
without it each is refused with the feature message.

With `named_global_lists` too, a global may be written with its list's name, `NS.GVL_A.x`, or `GVL_A.x` where only
one library has a list of that name (two: `'GVL_A.x' is in the global variable lists 'GVL_A' of the libraries L and
K; qualify it as L.GVL_A.X or K.GVL_A.X`). `GVL_A.x` alone needs `named_global_lists` only. The list's name is the
one it has when the library is compiled; an archive written before it was recorded (manifest `list`) has none.

A library may name itself: its own sources write `NS.F(1)` or `NS.G` with the namespace it is compiled under.

A qualified call names the library's FUNCTION, also one named like a standard function (`NS.ADD(1, 2)`,
`oscat_basic.TRIM(s)`): it has a C++ name of its own (manifest `cppName`). A bare call of such a name reaches the
library's FUNCTION when the arguments fit it by number and name, else the standard function. OSCAT's `ROUND` and
`ATAN2` keep their C++ name, as does a FUNCTION of an archive written before `cppName` was recorded: a bare call
reaches them only with arguments the standard function does not take, and qualifying them is refused as a name two
libraries declare.

Two libraries may declare one FUNCTION, FUNCTION_BLOCK or TYPE name (STRUCT, enumeration, alias,
subrange) and the program may need both: `fa : LA.FB_X; fb : LB.FB_X;`, or `LA.F_X(1)` beside an
`LB.G_B(1)` that calls LB's own `F_X`. A bare `F_X` is the first loaded library's declaration, as before, and
warns (user, 2026-12-08): `'F_X' is ambiguous: the libraries 'LA' and 'LB' declare it, and the bare name takes the
declaration of 'LA', the first loaded. Write LA.F_X or LB.F_X to choose one`. It warns once per name in each POU (in
a `--test` file, each TEST, SETUP and TEARDOWN), at the first use: a call, a variable, base, interface or element
type, an `EXTENDS`/`IMPLEMENTS`, a global, an enumeration value `E#M` or `E.M`, a
`MOCK_FUNCTION`, in every body: METHODs, PROPERTYs and ACTIONs included. It stays a warning under `--strict`. A member decides
between globals: `g.x` is the first library's `g` that has a member `x`, with a warning when that is not the first loaded one's. The hint lists only the qualified forms that build. No warning for a qualified `NS.F_X`, a name the sources declare (an
enumeration value of theirs included), a variable of the body, or a METHOD, PROPERTY or ACTION the POU has or
inherits, a library's own references to its declarations, a bundled declaration a user library replaces,
a yielded Table 36 FUNCTION (`DAY_OF_WEEK`) or a standard function a library overloads (`ROUND`). With the feature
off, two non-bundled libraries declaring one name are an error on their own ([CLI.md](CLI.md), "Two libraries
declaring one name"), so only two bundled ones would warn, and no two bundled libraries declare one name today.
Every other library's declaration the program needs is renamed `F_X__NS` (NS its namespace, upper-cased) in
its manifest and C++ chunks, with the names C++ derives from a TYPE (`IEC_X`, a subrange's `X_MIN`, `X_MAX`)
and the references to it in the chunks of every library that depends on it, so each library's own calls reach
its own declaration; a member of the name (`s.F_X` of another library's STRUCT) is kept. Diagnostics show it as
`NS.F_X`. A program needing no such pair compiles as before. Globals and INTERFACEs are renamed alike. Not renamed,
and refused as below: OSCAT's `ROUND` and `ATAN2`, and a FUNCTION named like a standard one in an archive without `cppName`.
The program's own declaration is told from a library's the same way: beside a `TYPE SH` of the sources (or a local
variable of that name) `LA.SH` is LA's, and what LA's own FUNCTIONs and blocks use stays LA's. A library being compiled that
declares `SH` itself and names `LA.SH` of a dependency emits its own as `SH__LIB` (`cppName` in the manifest).
A library being compiled may name `NS.X` past the first library's too: its archive then depends on `X__NS` and has
`formatVersion` 5, which older compilers refuse. Refused when a library or the sources
already declare the name `X__NS` it would take. Refused with an error of its own: a library's
block that uses a declaration X of its library and has an inherited member named X in C++, and a library needing two libraries' declarations of one name.

TYPEs and INTERFACEs that several libraries declare identically (`TYPE T_HR : DINT;`, a system structure each library
carries a copy of) are one type. "Identically" means written alike, with every name in them reaching an identical
declaration too. In a `--compile-libs` group the first library of the manifest declaring it owns the C++; in
`--compile-lib` the `-L` library declaring it does, when its archive carries its sources. The other library still
exports the name (manifest `reexportedFrom`) and lists the owner in its `dependencies`, so `LA.T` and `LB.T` can be
assigned and passed for each other. Its archive also carries a copy of the C++, used only when the owner is not
loaded. Two declarations that differ stay two types, and a message with both names them
`LA.T` and `LB.T`. Not merged: a FUNCTION_BLOCK, FUNCTION or global, and a type whose bounds or lengths name a
constant of its own library.

Inside a group an INTERNAL METHOD or PROPERTY is open to its own library only: `Cannot call INTERNAL method 'M' of
'FB' from library 'LB': it is open to library 'LA' only`.

A program that uses a library whose dependency is not loaded is refused: `Library 'LB', which this program uses,
needs 'SS' of library 'LA', which is not loaded: load 'LA' too`. When the sources declare `SS`
themselves, that declaration takes its place, with a warning: `... which is not loaded: the 'SS' declared here takes its
place; load 'LA' and rename this one to use the library's`. It stays an error where a FUNCTION_BLOCK, STRUCT, ARRAY or
global of `LB` extends, implements or holds by value a block or interface the sources declare: `... load 'LA' too and
rename the 'SS' declared here, which cannot take its place`.

Inside a group a bare name the library does not declare is the first declaring library's. When two siblings declare it
differently it warns as above.

Archives that already record a distinct `cppName` for a declaration (an archive from `--compile-libs` whose
library shares the ST name with another member, or one whose declaration was renamed beside the runtime) are
qualified directly to that name and need no load-time rename. This covers FUNCTIONs, FUNCTION_BLOCKs, TYPEs,
INTERFACEs and globals, in either archive load order; a bare name remains the first loaded library's declaration
and warns as above, listing every qualifying form that works. Each such archive also works alone. Within a group
compile the same rule emits every member's copy as `NAME__<STNS>` (its upper-cased `stNamespace`; a same-library
global beside a TYPE/FB gets its distinct trailing-underscore C++ name), keeps the ST `name` in each manifest beside
`cppName`, and resolves sibling `NS.NAME` to the target's emitted name by context (`NS.T` in a type position, `NS.T`
as a value or `NS.F(...)` as a call). Type contexts win over a same-name global: a typed literal `E#M`, an enum dot
literal `E.M` whose member belongs to the shared enumeration, a group source `SIZEOF`/`XSIZEOF(T)`, and consumer
`SIZEOF`/`XSIZEOF(T)` (bare or qualified) measure or name the type's emitted name; a non-type-context `T.x` (a
non-enum type or a field that is not an enum member) remains the global; a typed literal `E#M` is type context even
when a local or member has the type's name. Rewriting keeps local and inherited FB member names (own and base-chain
members, source or library base, including top-level ACTION owners and bodies; PROGRAM owners use the program's
members too) from being taken for shared globals/functions, rewrites `VAR_EXTERNAL` bindings to the shared global,
preserves local constants in `STRING`/`WSTRING` lengths in functions, FBs, methods and GET/SET accessors (property
types use their enclosing block scope, not accessor locals), keeps struct field names shadowing only initializers
(not field type lengths or array bounds), and rewrites shared global constants inside `ARRAY` bounds, including a
qualified sibling shared constant past an own declaration in variable, STRUCT-field and TYPE bounds. A shared
`REFERENCE TO ARRAY` alias TYPE is qualified in consumers by its `cppName`, and consumer `ARRAY` bounds resolve
qualified shared global constants through the archive `cppName` in either load order; bare aliases and constants
keep first-loaded resolution. Bare enum-dot struct field defaults resolve the enum type beside a same-name library
global. Interfaces from different libraries with the same ST name
remain distinct (`Nsa.I` is not assignable to `Nsb.I`); a bare interface name is the first-loaded archive's
interface, and a legacy first-loaded archive without `cppName` keeps that bare name when a shared archive is loaded
beside it. Loaded after the shared archive it is qualified as any other (`Nsl.I`). Duplicate exports within one library are still refused, and cross-library duplicate PROGRAM/CONFIGURATION
names stay refused.

The namespace is the manifest's `stNamespace`, given when the library is compiled (`--lib-st-namespace`,
`library.json`'s `stNamespace`, `compileStlib`'s `stNamespace`); an explicit value must be an identifier. Without
one, and for an archive written before the field existed, it is the library's name with every character other than
a letter, a digit or `_` as `_`, prefixed with `_` when it would start with a digit (`oscat-basic` is
`oscat_basic`, `iec-standard-fb` is `iec_standard_fb`, `123-lib` is `_123_lib`).

A name that is a variable of the POU, a member, method, property or action a function block has or
inherits (from a library base too), a global, a global variable list, a POU or a type of the sources, or a
name any library declares other than as a FUNCTION or a global of an elementary type (`LN.NEG` with a
library of namespace `LN` names its `NEG`; the standard function `LN` and an INT have no members), is never taken as a namespace (`s.f` of a STRUCT variable `s` stays a member
access), with the feature on or off. Refused (each an error):

| Written                                     | Message                                                                                  |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `NS.F(1)`, the feature off                  | `Qualifying 'F' by the namespace of library L needs the feature library_namespaces`      |
| `NS.X`, X not declared by the library       | `Library L (namespace 'NS') declares no 'X'`                                              |
| `NS.F`, F also declared by the sources (or a local variable), where the library's cannot take the name `F__NS` | `'NS.F' names the 'F' of library L, which a declaration of the same name hides here` |
| `NS.F`, F named like a standard function and without a C++ name of its own | `'NS.F' names the 'F' of library L, but library K also declares 'F' and its one is used; a name two libraries declare cannot be qualified` |
| `NS.T(1)`, T a TYPE or FUNCTION_BLOCK of L  | `'NS.T' calls 'T' of library L, which is not a FUNCTION`                                  |

The feature is off with no dialect flag and under `iec-3`.

## Bitwise operators on integers

IEC 61131-3 Ed. 3 Table 31 defines AND, OR and XOR on ANY_BIT (BOOL and the bit strings) only. With no
dialect flag an integer operand is accepted, as before, and the result now has the operands' common
integer type (`i AND j` with INT operands is an INT, not a BOOL), so assigning it to a narrower type gets
the usual narrowing warning. An untyped constant beside a typed integer takes that integer's type
(`s AND 16#7F` with a SINT `s` is a SINT, so `s := s AND 16#7F` gets no warning); beside an operand that is
neither an integer nor ANY_BIT (TIME, REAL, STRING) it is typed as before. A signed and an unsigned integer
take the smallest signed type that holds both, as Figure 11 widens them, whatever their order (`si OR usi`
is an INT, `i AND ui` a DINT, `di XOR udi` a LINT), and the generated C++ computes in that type, in a body
and in every initial value (a global, a CONFIGURATION global, a STRUCT default, a structure initializer), so
`(di OR udi) < 0` is TRUE for a negative `di`; LINT and ULINT have none, so their result is a LINT with
the warning `LINT and ULINT have no common integer type: AND of them is a LINT`. With no dialect flag this adds narrowing
warnings that development did not give, where the wider result is stored back into a narrower variable:
`udi := di OR udi` (DINT and UDINT) now warns `Implicit narrowing conversion from LINT to UDINT`. A refusal is reported once,
at the typed operand, also in a chain (`s AND 1 AND 2`). Under `--dialect iec-3`,
and under `--strict` in any dialect, a typed integer operand is refused, at that operand and naming its
type (an alias by its base type): `AND takes bit strings or BOOL (ANY_BIT, IEC 61131-3 Table 31), not
SINT; convert it with SINT_TO_WORD or the like`. An untyped constant beside a bit string or BOOL
(`w AND 16#FF`, `x OR 1`) takes that operand's type and is accepted, and so does an expression of untyped constants only
(`w := 16#F0 OR 16#0F`, `CW : WORD := 16#F0 AND 16#0F`), which takes its type from where it is used. Only a
typed integer operand (an INT variable, `INT#16#F0`) is refused.

NOT follows the same rules. `NOT i` with a typed integer `i` keeps its logical meaning with no dialect flag
(`NOT 5` is FALSE), and is refused under `--dialect iec-3` and `--strict`: `NOT takes bit strings or BOOL
(ANY_BIT, IEC 61131-3 Table 31), not INT; convert it with INT_TO_WORD or the like`. NOT of an untyped constant
takes its type from where it is used: into a bit string it is that width's complement (`w := NOT 16#00F0` is
16#FF0F), elsewhere it stays logical. Code that stored `NOT 16#00F0` into a WORD and got 0 now gets 16#FF0F.

Because `i AND 1` with an INT `i` is an INT, not a BOOL, it is an error in every mode, with no dialect
flag too, wherever a BOOL is required: as the condition of IF, ELSIF, WHILE or REPEAT ... UNTIL
(`Condition must be a boolean or bit type, got INT`) and as the G argument of SEL (`Argument 'G' of 'SEL'
expects BOOL, got INT`). Such code compiled before. Write the test as a comparison: `IF (i AND 1) <> 0
THEN`. Assigned to a BOOL variable it gets the narrowing warning, as any INT does. Passed to a BOOL
VAR_INPUT of a FUNCTION, function block or METHOD (`F(i AND 1)`, `fb(b := i AND 1)`) it gets the same
narrowing warning, as an INT variable passed there does (an error under `--strict`).

## Rules of the iec-3 profile itself

A few Ed. 3 rules have no feature. They apply when `--dialect iec-3` itself is selected, and not with no
dialect flag nor under a profile that `extends: "iec-3"`, which keeps the behaviour of the toolchain it
describes. The typed-integer refusals of AND, OR, XOR and NOT above, and the errors for in-out bindings that
other dialects only warn about, are keyed the same way: they belong to the built-in profile, not to the
profiles that extend it.

**Identifiers** (Ed. 3, 6.1.2). A name that contains two consecutive underscores (`my__var`, `__lead`) or
ends with an underscore (`count_`) is an error at its declaration, with the name as written:
`Identifier 'count_' is not allowed in IEC 61131-3 Ed. 3: an identifier may not end with an underscore;
rename it` (or `... may not contain two consecutive underscores; rename it`). A keyword of the standard (6.1.3)
is refused the same way (`... may not be a keyword; rename it`), also one this compiler has no use for or reads as a
name in other profiles: `CLASS`, `NAMESPACE`, `USING`, `STEP`, `TRANSITION`, `INTERVAL`, `PRIORITY`, `SINGLE`, the elementary
type names (`INT : INT`) and the like. The names of standard functions and blocks, and of their inputs, are not keywords. Every declared name is
checked: POUs, methods, properties, actions, interfaces, types, STRUCT fields, enumeration members (inline
ones too), variables and parameters, global variables, the CONFIGURATION, RESOURCE, TASK and program
instance names, and the labels of an Instruction List body (at the label); a use of the name (a `JMP` to
the label included) gets no second error. A name written in a comment, a pragma or a string before its
declaration is skipped when locating it. Exempt are the names the compiler reserves or
generates (`__NEW`, `__DELETE`, `__ISVALIDREF`, `__POUNAME`, `__POSITION`, `__XWORD`, `__XINT`, `__UXINT`,
and names beginning `__INLINE_`, `__VLA_` or `__IL_`) and the names a library declares, which are not
checked when a program uses them.

**Access and OVERRIDE of a METHOD.** A METHOD without an access specifier is PROTECTED: a call from outside its
block (`Cannot call PROTECTED method 'M' of 'B' from 'PROGRAM' ...`) and its use for an INTERFACE's METHOD are errors.
A METHOD that replaces an inherited one needs `OVERRIDE` (`Method 'M' of FUNCTION_BLOCK 'C' replaces the one it
inherits from 'B': IEC 61131-3 requires OVERRIDE`) and the access specifier of the base's. With no dialect flag it is
PUBLIC, `OVERRIDE` may be left out, and another specifier than the base's is a warning. The TwinCAT set refuses it, with or without
`OVERRIDE` and for a `PROPERTY` too (C0286), each `GET` and `SET` against the nearest one it replaces; it stays a warning for `PRIVATE` over `PUBLIC`, which TwinCAT accepts,
in a library that is compiled, and against a loaded library's `PUBLIC` member, whose archive may not record the access.

**Underscores in numeric literals** (Ed. 3, Table 5; Table 8 for durations). Under `--dialect iec-3`, and
under `--strict` in any dialect (as the AND, OR, XOR and NOT refusals above), an underscore in a numeric
literal must stand between two digits of its base. A leading, trailing or doubled underscore, or one next to
the decimal point, a sign, the `#` of a based or typed prefix or a duration unit, is an error at the literal,
spelled as written: `An underscore in a numeric literal must stand between two digits (IEC 61131-3 Ed. 3):
'T#1_ms'`. It covers integer, real and based literals, typed ones (`INT#16#_F`, `CHAR#16#_41`,
`CHAR#6_5_`), durations (`T#_1s`, `T#1__000ms`, `T#1_ms`, `T#_s`, `T#1._5s`, also `LT#` and `LTIME#`) and
every place a literal is written, a `STRING[1__0]` or `STRING(1__0)` length, an ARRAY bound and a CASE label
included. A duration may put one between a unit and the next number, as Table 8 does (`T#1d_2h`,
`T#1s_500ms`). Still valid everywhere: `1_000`, `16#FF_FF`, `2#1010_1010`, `1_000.5`, `1.000_5E1_0`,
`REAL#1_0.5`, `CHAR#16#4_1`, `STRING[1_0]`. With no dialect flag and under a profile that extends `iec-3`
without `--strict` (a vendor profile), every such literal is accepted as before. A `--test` file is checked
the same way under `--dialect iec-3` and under `--strict`, its declarations (STRING lengths, ARRAY bounds)
included.

**Generic inputs.** A generic type (`ANY`, `ANY_<type>`) written in a user POU is an error under
`--dialect iec-3`, where it types only the standard functions' inputs, unless the feature `generic_inputs` is on: `Generic type 'ANY_NUM' in VAR_INPUT
'v' of FUNCTION 'F_I' is not IEC 61131-3 Ed. 3: ANY and ANY_<type> type only the standard functions' inputs`.
A library FUNCTION's generic input is called as a standard function's is. With `generic_inputs`
(in the default set) a generic input of a FUNCTION, FUNCTION_BLOCK or METHOD is accepted in every profile
([Generic inputs](#generic-inputs)). A library FUNCTION_BLOCK's or METHOD's is called there too.

**Arrays of arrays.** An inline ARRAY as an array's element type (`ARRAY[0..2] OF ARRAY[0..1] OF INT`,
TwinCAT and CODESYS, a `--test` file's VAR blocks included) is an error under `--dialect iec-3`, where an
element type is a type name, once per declaration at its first inline element: `ARRAY[0..1] OF INT as the
element type of an ARRAY is not IEC 61131-3 Ed. 3: an element type is a type name; declare it as a TYPE`.
With no dialect flag and under a profile that extends `iec-3` it is accepted, as an ARRAY OF a named ARRAY type ([IEC_COMPLIANCE.md](IEC_COMPLIANCE.md)).
A named inner ARRAY type is accepted everywhere.

**Addresses and argument types.** Under `--dialect iec-3`, and under `--strict` in any dialect, a few stores
that build in C++ but lose or misread a value are errors; with no dialect flag and under a profile that extends
`iec-3` they are warnings: a REF_TO (or POINTER TO) value assigned to an integer narrower than an address
(`n := r` into a DWORD, INT or UDINT; `A REF_TO value gives a 64-bit address, which DWORD cannot hold; ...`),
and an argument of a type the assignment refuses but C++ converts (`F_UI(si)` with a SINT into a UINT input:
`Cannot assign SINT to UINT`). An integer narrower than an address or a difference of two addresses assigned
to a POINTER TO, stored in a STRUCT initializer field or an element of an ARRAY OF POINTER TO literal
(`An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0`) is an error, unless
`integer_into_pointer` is on: then 8- and 16-bit integers and integer constants of any width are taken with a
warning, 64-bit ones without, also as a POINTER TO input; 32-bit variables and differences stay errors.

**Declarations no PROGRAM uses.** With `unused_declarations` (TwinCAT add-on) an error in a FUNCTION,
FUNCTION_BLOCK, INTERFACE, TYPE or named global variable list that no PROGRAM reaches, directly or through
others, is a warning ending in `(a warning: no PROGRAM uses FUNCTION_BLOCK 'FB1', so it is not compiled)`, and
that declaration and the ones using it are left out of the C++. Any mention counts as a use, in a type, an
expression or a METHOD nobody calls. A syntax error in it is such a warning too, but one at its opening keyword
where it interrupts another declaration, and a comment, pragma or string literal in it that is never closed, stay
errors: they concern the text around it. A source without a PROGRAM and a library are checked whole, and with
`--test` what the test files name counts as used.

**Warnings.** Forms Ed. 3 deprecates or leaves to the implementer are accepted with a warning, one per
occurrence:

| Form                                                   | Warning                                                                                                                                        |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `{external ...}` inline C++                            | `{external} inline C++ is not IEC 61131-3 Ed. 3: a pragma's contents are implementer-defined, so the code is not portable; write it in ST`    |
| `1E-4`, `REAL#2E3` (exponent, no decimal point)        | `Real literal '1E-4' has no decimal point, which IEC 61131-3 Ed. 3 requires before the exponent; write 1.0E-4`                                 |
| `i := ...` inside `FOR i := ...` (any depth)           | `IEC 61131-3 Ed. 3 does not allow the FOR control variable 'i' to be changed in the loop body; use a WHILE or REPEAT loop to step it yourself` |
| `8#17`, `BYTE#8#7`                                      | `Octal literal '8#17' is deprecated in IEC 61131-3 Ed. 3; write it in decimal or 16#F`                                                         |
| an Instruction List (IL) body, at its first instruction | `Instruction List (IL) is deprecated in IEC 61131-3 Ed. 3; write the body of 'FB_I' in ST`                                                    |
| `TRUNC(x)` (untyped; not a user TRUNC)                  | `TRUNC with no result type is deprecated in IEC 61131-3 Ed. 3; write the typed form TRUNC_<type>, such as TRUNC_DINT`                          |

The FOR warning names the variable as the FOR statement spells it. Besides a plain assignment it is given,
with `(here by an output)`, `(here as a VAR_IN_OUT argument)` or `(here through a reference to it)` added,
at an output capture `f(q => i)`, at `i` passed to a VAR_IN_OUT or VAR_OUTPUT of a FUNCTION or
FUNCTION_BLOCK of the program (by name, or by position across VAR_INPUT, VAR_OUTPUT and VAR_IN_OUT in
declaration order), and at a store `r^ := v` (or `r := v` for a REFERENCE TO) through a variable the POU sets to
`REF(i)`, `ADR(i)` or `REF= i`. A write through a reference made elsewhere is not detected.

A user TRUNC is a FUNCTION, METHOD, ACTION or variable (an FB instance, `TRUNC(a := 1.5)`) named TRUNC in
scope, a global one included, or a METHOD of a library FUNCTION_BLOCK the block extends; such a call gets no
warning.

In a `--test` file under `--dialect iec-3` the names its SETUP and TEST VAR blocks declare are checked the
same way, spelled as written, and its bodies get the same warnings; the CLI's `--test` run prints them, and
the warnings of the sources, in every dialect. `analyzeTestFile()` without a dialect argument applies the
dialect the test file was parsed under.

## Refusals

When a feature is off the compile fails with an error at the construct's own line and column:

| Construct                                   | Feature              | Message                                                                              |
| ------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------ |
| `POINTER TO <type>` (variable, type, field) | `pointer_to`         | `POINTER TO needs the feature pointer_to`                                            |
| `ADR(x)`                                    | `pointer_to`         | `ADR needs the feature pointer_to`                                                   |
| `REFERENCE TO <type>` and `REFERENCE_TO`    | `reference_to`       | `REFERENCE TO needs the feature reference_to`                                        |
| `r REF= x`                                  | `ref_assign`         | `REF= needs the feature ref_assign`                                                  |
| `METHOD` inside a `PROGRAM`                 | `program_methods`    | `METHOD in a PROGRAM needs the feature program_methods`                              |
| `PRG_A(...)` from another POU               | `program_methods`    | `a call of PROGRAM PRG_A from another POU needs the feature program_methods`         |
| `THIS^.member`, `THIS^.M()`                 | `self_caret`         | `THIS^.member needs the feature self_caret`                                          |
| `PROPERTY` inside an `INTERFACE`            | `property`           | `PROPERTY in an INTERFACE needs the feature property`                                |
| `TYPE E : (A, B) DINT;` (base after list)   | `postfix_enum_base`  | `an enum base type written after the value list needs the feature postfix_enum_base` |
| `GVL_A.x` (list-qualified global)           | `named_global_lists` | `Global variable list access 'GVL_A.X' needs the feature named_global_lists`         |
| `TYPE ST_B EXTENDS ST_A : STRUCT`           | `struct_extends`     | `EXTENDS on a STRUCT needs the feature struct_extends`                               |
| `TYPE U_A : UNION ... END_UNION`            | `union`              | `UNION type 'U_A' needs the feature union`                                           |
| `fb : FB_A(p := 1);` (init arguments)       | `fb_init`            | `The init argument list of 'FB' needs the feature fb_init` (at `(`)                  |
| `itf := 0` (interface variable)             | `interface_zero`     | `Assigning 0 to interface I_A needs the feature interface_zero` (at the `0`)         |
| `__ISVALIDREF(r)`                           | `reference_to`       | `__ISVALIDREF needs the feature reference_to`                                         |
| `XSIZEOF(x)`                                | `vendor_operators`   | `XSIZEOF needs the feature vendor_operators`                                          |
| `TYPE ST_A STRUCT` (no `:`)                 | `type_colon_optional` | `TYPE ST_A without ':' before STRUCT needs the feature type_colon_optional` (at `STRUCT`) |
| `RETURN (cond);`                            | `conditional_return` | `RETURN (condition) needs the feature conditional_return` (at `RETURN`)              |
| `x : XINT;` (any platform type)            | `platform_types`     | `XINT needs the feature platform_types` (at the type)                                |
| `__POUNAME()`                               | `vendor_operators`   | `__POUNAME needs the feature vendor_operators` (at the call)                          |
| `__POSITION()`                              | `vendor_operators`   | `__POSITION needs the feature vendor_operators` (at the call)                         |
| `BITADR(x)`                                 | `vendor_operators`   | `BITADR needs the feature vendor_operators` (at the call)                             |
| `a : BIT;` in a STRUCT                      | `bit_type`           | `BIT as a STRUCT member needs the feature bit_type` (at the type)                    |
| `PROPERTY` in a `FUNCTION_BLOCK`            | `fb_property`        | `PROPERTY in a FUNCTION_BLOCK needs the feature fb_property` (at `PROPERTY`)         |
| `ACTION Name:` and `ACTION Owner.Name`      | `st_actions`         | `ACTION needs the feature st_actions` (at `ACTION`)                                  |
| bare `THIS^`                                | `bare_self_caret`    | `THIS^ needs the feature bare_self_caret`                                            |
| `SUPER^()`, `SUPER^.M()`, `SUPER^.x`        | `bare_self_caret`    | `SUPER^ needs the feature bare_self_caret`                                           |
| `E_S.Idle` (enumeration value)              | `enum_dot_qualify`   | `E_S.IDLE needs the feature enum_dot_qualify; write E_S#IDLE`                        |
| `p = q`, `p <> q` (two STRUCT values)       | `struct_compare`     | `= of two STRUCT values needs the feature struct_compare` (at the left operand)      |
| `__NEW(INT)`                                | `dynamic_memory`     | `__NEW needs the feature dynamic_memory`                                             |
| `__DELETE(p);`                              | `dynamic_memory`     | `__DELETE needs the feature dynamic_memory`                                          |
| `VAR_INST ... END_VAR`                      | `var_inst`           | `VAR_INST needs the feature var_inst` (at `VAR_INST`)                                |
| `F(1).nCode`, `fb.M().a.0` (call result)    | `call_result_access` | `Member access on a call result needs the feature call_result_access; assign the result to a variable first` (at the `.`) |
| `FA()[2]` (call result)                     | `call_result_access` | `An array index on a call result needs the feature call_result_access; assign the result to a variable first` (at the `[`) |
| `{IF ...}`, `{ELSIF ...}`, `{ELSE}`, `{END_IF}`, `{define ...}`, `{undefine ...}` | `conditional_pragmas` | `Conditional compilation pragmas are not supported: {IF ...}; they need the feature conditional_pragmas` (at each directive). With the feature on, `{define}`/`{undefine}` are accepted ([below](#conditional-pragmas)) |
| `F(a := , b := 2)` (omitted named argument) | `omitted_named_args` | `Named argument without a value needs the feature omitted_named_args` (at the argument) |
| `F(1, 2,)` (trailing comma) | `trailing_call_commas` | `Trailing comma in a call argument list needs the feature trailing_call_commas` (at the comma) |
| `fb : FB_A()`, `fb : FB_A := ()` (empty init parentheses) | `empty_init_parens` | `Empty init parentheses needs the feature empty_init_parens` (at `(`) |
| `a := []` (empty array literal) | `empty_array_literals` | `An empty array literal needs the feature empty_array_literals` (at `[]`) |
| `a AND_THEN b`, `a OR_ELSE b` | `short_circuit_boolean_ops` | `AND_THEN needs the feature short_circuit_boolean_ops` or `OR_ELSE needs the feature short_circuit_boolean_ops` |
| a keyword used as a name (`TASK`, `REF`, `ON`, `OVERRIDE`, `AND_THEN`, `OR_ELSE`) | `contextual_keyword_names` | `Keyword 'TASK' used as a name needs the feature contextual_keyword_names` (at the declaration) |
| `label : statement` | `statement_labels` | `Statement label needs the feature statement_labels` (at the label) |
| `FOR i := a TO endVar := endValue DO` | `permissive_for` | `TO endVar := endValue needs the feature permissive_for` (at the end target) |
| `PROPERTY P : T;` | `property_header_semicolon` | `Trailing ';' after a PROPERTY header needs the feature property_header_semicolon` |
| `(A, B,)` in an enum member list | `trailing_enum_commas` | `Trailing comma in an enumeration member list needs the feature trailing_enum_commas` |
| `a S= b`, `a R= b` | `set_reset_assignments` | `S= needs the feature set_reset_assignments` or `R= needs the feature set_reset_assignments` |
| generic `ANY` input in a user POU | `generic_inputs` | `Generic input 'ANY' in VAR_INPUT 'v' of FUNCTION 'F' needs the feature generic_inputs` |
| `ARRAY[0..1] OF ARRAY[0..2] OF INT` | `array_of_arrays` | `ARRAY[0..2] OF INT as the element type of an ARRAY needs the feature array_of_arrays` |
| `a := b := x;` | `chained_assignments` | `Chained assignment needs the feature chained_assignments; write one assignment for each target` |
| `VAR PERSISTENT`, `VAR RETAIN PERSISTENT` | `persistent_variables` | `PERSISTENT needs the feature persistent_variables; IEC 61131-3 has RETAIN` (at `PERSISTENT`) |
| `MEMCPY(p, q, n)`, `MEMSET`, `MEMMOVE`, `MEMCMP` | `memory_builtins` | `MEMCPY needs the feature memory_builtins` |
| `x : __XWORD;`, `SIZEOF(__XWORD)` | `address_words` or `platform_types` | `__XWORD needs the feature address_words` (at the type) |
| `REF_LINK(x)` | `address_words` | `REF_LINK needs the feature address_words` |
| `ctu1(RESET := x)`, `ctu1.RESET`, `LEN(STR := s)` | `standard_parameter_names` | `Parameter name 'RESET' of 'CTU' needs the feature standard_parameter_names; write R` |
| `FUNCTION F : INT;` before a declaration, also of a FUNCTION_BLOCK, PROGRAM or METHOD | `pou_header_semicolon` | `';' after the header of a FUNCTION needs the feature pou_header_semicolon` (at the `;`; with no declaration after it, it is an empty statement of the body) |
| `T#1.5h30m`, a fraction before the last unit | `duration_unit_fractions` | `Duration literal 'T#1.5h30m': a fraction before the last unit needs the feature duration_unit_fractions` |
| `'ab` line end `c'`, a string or character literal over a line end | `multiline_strings` | `A string literal over a line end needs the feature multiline_strings; write $N for a line end inside a literal` (at the opening quote) |
| `CASE i OF END_CASE;`, `CASE i OF ELSE ... END_CASE;`, `STRUCT END_STRUCT` | `empty_constructs` | `CASE without a label needs the feature empty_constructs` or `STRUCT without a field needs the feature empty_constructs` |
| `FOR s.i := 0 TO 3 DO`, `FOR ar[1] := ...`, `FOR p^ := ...` | `for_any_variable` | `The control variable of a FOR must be a plain variable, not a member or an element` (at the variable); for a `PROPERTY` of the own block `FOR control variable 'P' is a PROPERTY, not a variable; count in a variable and assign it to the PROPERTY in the loop` |
| a `POINTER TO` a derived block for a `VAR_IN_OUT` `POINTER TO` its base | `derived_pointer_inouts` | `VAR_IN_OUT 'p' of type POINTER TO B cannot be bound to 'pd', a POINTER TO D: pass a POINTER TO B variable, set with ADR(...)` |
| `INT (A := 16#FFFF)`, an enumeration value past its written base type | `enum_bit_patterns` | `The value 65535 of 'A' in enumeration 'E' is outside INT` (at the value); the note names the feature where the bits of the type can hold the value |
| `TASK t(INTERVAL := T#10ms);` | `task_without_priority` | `TASK without PRIORITY needs the feature task_without_priority; add PRIORITY := n, 0 for the highest` (at the TASK); the three properties may be written in any order |
| `w.K` with a constant `K` | `constant_bit_access` | `A bit selected by the constant 'K' needs the feature constant_bit_access; write the number of the bit` |
| `SET PROTECTED ... END_SET` in a `PROPERTY` | `accessor_access_specifiers` | `Access specifier PROTECTED of SET needs the feature accessor_access_specifiers` |
| `FUNCTION PUBLIC F` | `pou_access_specifiers` | `PUBLIC of a FUNCTION needs the feature pou_access_specifiers`; `INTERNAL` needs none |
| `METHOD INTERNAL M` in an `INTERFACE` | `interface_access_specifiers` | `Access specifier INTERNAL of a METHOD in an INTERFACE needs the feature interface_access_specifiers` |
| `F()`, `INTERNAL` to another library, in a library | `library_internal_access` | `Library 'LibB' uses INTERNAL FUNCTION 'F' of library 'LibA', which is open to 'LibA' only` |
| `ANY_TO_UDINT(x)` | `any_to_conversions` | `ANY_TO_UDINT needs the feature any_to_conversions; write TO_UDINT` |
| `ARRAY[1..0] OF INT` | `empty_arrays` | `The upper bound 0 of an ARRAY dimension is below its lower bound 1; an ARRAY without elements needs the feature empty_arrays` |
| `IF (a := b) = 0 THEN` | `assignment_expressions` | `A structure initializer '(NAME := value, ...)' is only valid as a variable's initial value in a declaration, not inside a statement. ...`; the note names the feature |
| `TO_DT(p)` of a `POINTER TO` | `pointer_time_conversions` | `'TO_DT' cannot convert an address, got POINTER TO BYTE: write '^' after the pointer to convert what it points to` |
| `ARRAY[0..E1#B + 1]`, `V1 := E1#B + 1` (an operator on an enumeration in a constant) | `enum_integer_ops` | `'+' on the enumeration value 'E1#B' in a constant needs the feature enum_integer_ops`; an enumeration's own values may define its others, `White := Red OR Blue` |
| `x := fb.M()`, `x := F()` of a METHOD or FUNCTION without a result | `void_call_results` | `METHOD 'M' returns no value: call it as a statement`; with the feature `x` gets its first `VAR_OUTPUT`, and one without any is refused with the same message, as is an ACTION |
| `fb.Action(x := 1)` | `action_arguments` | the ACTION argument refusal without the feature |
| `c = 16#41` (CHAR with integer) | `char_integer_compare` | `Cannot compare CHAR with INT; a CHAR compares only with a CHAR` |
| reading `fb.i` of a VAR_INPUT outside | `fb_input_read` | `'i' is a VAR_INPUT of FUNCTION_BLOCK 'FB'; from outside it can be written, not read` |
| external access to a default VAR member of a source FB or PROGRAM | `default_var_external_access` | `'v' is an internal variable of FUNCTION_BLOCK 'FB' and cannot be accessed from outside` (or `... of PROGRAM 'P' ...`) |

A chained assignment runs from right to left, and each target gets the value the one after it holds then:
`r := i := 2.7;` with an INT `i` stores 2 in `i` and 2.0 in an LREAL `r`. A PROPERTY can only be the first target: `fb.P := x := 4;`
runs its SET, while `x := fb.P := 4;` is an error in every set, as TwinCAT refuses it too: `PROPERTY 'P' can only be the
first target of a chained assignment; write an assignment of its own for it`.

With `repeated_named_args` a repeated argument is still refused in three cases: an input of a FUNCTION, METHOD or
standard function; an input whose earlier value holds a call, which would not run (`fb(a := G(), a := 2)`); and an output
captured into two different variables (`fb(o => x, o => y)`).

When profiles were loaded and some have the feature, the message ends with `(profiles: a, b)`.
`POINTER TO` and `REFERENCE TO` are refused wherever a type is written, CONFIGURATION `VAR_GLOBAL` blocks
included, and `ADR` both in statements and in a declaration's initial value, an array index included
(`a[ADR(x)]`). IEC `REF_TO`, `REF()` and `^` need no feature. A `--test` file follows the dialect flags of
the run, which `--test` resolves for the test files too (and `-D`): conditional pragmas, `POINTER TO` and
`ADR` (`pointer_to`), `REFERENCE TO` (`reference_to`), `RETURN (cond);`, the platform types, `E.M`
(`enum_dot_qualify`), `=`/`<>` of two STRUCTs (`struct_compare`) and `__NEW`/`__DELETE` (`dynamic_memory`)
are refused there as in a source, as are `omitted_named_args`, `trailing_call_commas`, `empty_init_parens`,
`empty_array_literals`, `statement_labels` and `permissive_for` through the same `SYNTAX_FEATURE_CHECKS` path.
A PROPERTY, an ACTION, `VAR_INST` and the caret forms are declared in the sources, whose refusal stops the run.
`contextual_keyword_names` is checked at declarations in the sources and test files, not on references to a
library declaration compiled earlier under a profile that enabled the keyword name.

A `REFERENCE TO` declared with an initial value `r : REFERENCE TO INT := REF(x);`, or the TwinCAT forms
`r : REFERENCE TO INT REF= x;` and `r : REFERENCE TO INT := x;` with `x` a variable, is bound to `x` when it
is created (a PROGRAM, FUNCTION_BLOCK, FUNCTION or METHOD variable, a global), and `x` is checked as the
source of `r REF= x` (`REFERENCE TO INT cannot refer to a DINT variable`; an expression is `REFERENCE TO 'R'
must be bound to a variable, not an expression`). Before, a PROGRAM dropped that initial value, leaving `r`
unbound, and the other places did not build. `x` may be a VAR_EXTERNAL CONFIGURATION global, also a member of
one, in a PROGRAM or an FB. The same holds through a TYPE alias of a REFERENCE TO, and `:= NULL` leaves the
reference unbound. A copy of an FB whose `REFERENCE TO` or `POINTER TO` is bound by its initial value to one
of its own members (`fb2 := fb1`, an ARRAY OF FB element initializer) points each such member that refers into
the original to the same place in the copy. Refused: any other initial value than a variable, `REF(x)` or `NULL`
(`REFERENCE TO 'R' is bound by its initial value only to a variable: REF= x, := x or := REF(x)`), `REF=` on a
declaration that is no REFERENCE TO (`REF= binds only a REFERENCE TO; 'P' is not one`; `REF=` needs the feature
`ref_assign`), a bit (`REFERENCE TO 'RB' cannot be bound to a bit of a variable: a bit has no address of its
own`, also for `REF=`), a constant (`REFERENCE TO 'RK' cannot be bound to the constant 'K'`, also for `REF=`)
and an FB's VAR_IN_OUT, which only a call binds (`... cannot be bound to the VAR_IN_OUT 'IO' in its initial
value: it is bound only by a call; use REF= in the body`; any other FB initial value reading or addressing it
is `The initial value of 'P' cannot use the VAR_IN_OUT 'IO': it is bound only by a call; assign it in the
body`). Two CONFIGURATIONs declaring a global of the same name are
refused (`Global 'X' of CONFIGURATION CFG2 is also declared in CONFIGURATION CFG; rename one of them`).

A `REFERENCE TO` VAR_INPUT is bound to its argument at the call. Where `reference_to` is on, these
arguments are errors: an expression (`REFERENCE TO input 'R' needs a variable to refer to, not an
expression`), a constant (`... not a constant`), a variable of another type, a REF_TO or a subrange
(`REFERENCE TO INT cannot refer to a DINT variable`; for a subrange the message adds that writes through the
reference would not be checked against the subrange). In the default/TwinCAT flavour with `reference_to` on
and not `--strict`, a literal `0` or `NULL` argument leaves the input unbound (`__ISVALIDREF` is FALSE);
`--strict` and `--dialect iec-3` treat it as an expression error. A variable of an alias of the referenced type passes
the check, and compile refuses it as not supported yet (`binding a REFERENCE TO INT to a variable of alias
type 'MYINT' is not supported yet`), as it does for `r REF= x` with `x` of an alias type.

A `REFERENCE TO T` VAR_IN_OUT given a `REFERENCE TO T` (local, member or global) aliases that reference: a
write goes to its target and a `REF=` in the callee rebinds the caller's reference. Given a variable of `T`, it
refers to a temporary reference bound to the variable, which a `REF=` in the callee rebinds alone. A POINTER TO
or REF_TO argument is refused (`VAR_IN_OUT 'v' of type REFERENCE TO DINT cannot be bound to 'p', a REF_TO:
pass the variable it points to`), and so is a FUNCTION_BLOCK or STRUCT of another type, a derived one
included (`... cannot be bound to 'd', of type FDER: it refers only to a FBASE`).

A `POINTER TO T` or `REF_TO T` VAR_IN_OUT takes a pointer variable. Given a value it is refused: a
`REFERENCE TO`, a variable of `T` or of another known type that is no address-width integer, or a pointer
to another type that is not derived from `T` (`VAR_IN_OUT 'io' of type POINTER TO DINT cannot be bound to
'x', of type DINT: pass a POINTER TO DINT variable, set with ADR(...)`). A `LWORD`/`__XWORD` variable and a
`REF_TO T` into a `POINTER TO T` are still passed by copy-in / copy-out, with the warning.

A `REFERENCE TO` VAR_OUTPUT (or one of a TYPE alias of a REFERENCE TO) is not allowed in TwinCAT or CODESYS,
and IEC has no REFERENCE TO. A FUNCTION's or METHOD's is passed by C++ reference, so capturing it with `=>` is
refused (`Cannot capture 'r' from a REFERENCE TO output: a function or method's REFERENCE TO output cannot be
captured with =>; declare it REF_TO or POINTER TO`), and its declaration warns, an error under `--strict`
(`VAR_OUTPUT 'o' of 'F' is a REFERENCE TO, which an output cannot be; declare it REF_TO or POINTER TO`). A
function block's or PROGRAM's builds and is accepted: it is read as a member, and `fb(o => v)` copies the
value it refers to. An output of a TYPE alias of a REF_TO
is captured as the REF_TO it names, into the alias or that REF_TO; into an integer it is refused (`Cannot
assign RI to 'lw': a function or method's output of the REF_TO type RI can only be captured into a REF_TO of
its target`). A library block METHOD's outputs get the checks an in-unit METHOD's get, where the archive records
parameter shapes.

`self_caret` is in neither the default set nor `iec-3`. IEC writes THIS and SUPER with a dot: `THIS.x`,
`THIS.M()`, `SUPER.x` and `SUPER.M()` need no feature, and `SUPER.M()` reaches the nearest base that
declares `M`. `THIS^.x` means the same as `THIS.x`. `REF=` on a THIS member (`THIS.r REF= x`) needs
`ref_assign`, and `self_caret` as well when written `THIS^.r`. Bare `THIS^` and the forms `SUPER^.M()`,
`SUPER^.x` and `SUPER^()` are not IEC either: they need `bare_self_caret`, which is in the default set (they
were accepted before profiles) and off in `iec-3`. IEC writes them `THIS`, `SUPER.M()`, `SUPER.x` and
`SUPER()`.

`=` and `<>` on two STRUCT values (compared field by field) are not IEC 61131-3 Ed. 3 either, whose
comparison functions take elementary values. They need `struct_compare`, which is in the default set and off
in `iec-3`; this covers a STRUCT reached through `^` (`r1^ = r2^`), an alias of a STRUCT and a UNION
(`= of two UNION values ...`) too. A comparison of two references (`r = q`, also `(r) = (q)`) stays accepted.

`property` is in neither the default set nor `iec-3`: IEC 61131-3 Ed. 3 has no PROPERTY, and its interfaces
hold method prototypes only. A `PROPERTY` in a `FUNCTION_BLOCK` (with GET/SET bodies) needs `fb_property`,
which is in the default set (it was accepted before profiles) and off in `iec-3`; the declaration is refused,
and a use of a refused property needs no second message. In an `INTERFACE`, a property prototype names its accessors explicitly, with no
bodies:

```
INTERFACE ISetpoint
PROPERTY Value : INT
GET END_GET
END_PROPERTY
PROPERTY Target : INT
GET END_GET
SET END_SET
END_PROPERTY
END_INTERFACE
```

With the feature on:

- A prototype with neither GET nor SET is an error (`Property 'X' in INTERFACE 'I' declares no accessor:
  declare GET and/or SET`), and so is an accessor with a body.
- A non-ABSTRACT FB that implements the interface (directly, or through an interface that EXTENDS it)
  provides each property, as its own or from a base FB, with the same type and at least the accessors the
  interface declares (it may add the other one). A missing property is reported at the FB; a different
  type or a missing GET or SET at the FB's property.
- Through an interface variable, `x := itf.Value` calls the instance's GET and `itf.Target := v` its SET
  (also through a member chain, `a.itf.Target`), dispatched to the instance's FB. Writing a property the
  interface declares without SET, or reading one it declares without GET, is an error at the access.
- In C++ the interface gets pure virtual `get_X()`/`set_X()` members that the FB's accessors override.

`postfix_enum_base` is in neither the default set nor `iec-3`. IEC writes the optional base type of an
enumeration before its value list; this feature also accepts it after the list, with or without member values
and an optional default. The refusal is reported at the base type. With the feature on, the declaration means
the same as the base-first form, and the generated C++ is identical (the base is the C++ underlying type):

```
TYPE
  Mode : (Idle := 0, Run := 1) DINT := Idle; (* postfix_enum_base *)
  Same : DINT (Idle := 0, Run := 1) := Idle; (* IEC: base first, every dialect *)
END_TYPE
```

The postfix form is accepted in a `TYPE` declaration only, not in an anonymous enumeration inside a variable
declaration.

`named_global_lists` is in neither the default set nor `iec-3`: in IEC 61131-3 Ed. 3 global variables
live in CONFIGURATION, RESOURCE and PROGRAM, and a namespace holds no variables, so a global list name is
not IEC. The top-level `VAR_GLOBAL` blocks of one source file (outside any CONFIGURATION) form a global
variable list. Its name is the file's stem (`GVL_A.st` and `dir/GVL_A.st` give `GVL_A`), or what the caller
gives: `globalListName` on the compile options (the primary source) or on an `additionalSources` entry, and
`--global-list <file>=<name>` on the CLI. A list name compares case-insensitively; a stem that is not an
identifier names no list. With the feature on:

```
(* GVL_A.st *)
VAR_GLOBAL x : INT := 1; fb : FB_Add; arr : ARRAY[1..3] OF INT; END_VAR
(* GVL_B.st *)
VAR_GLOBAL x : INT := 2; END_VAR
(* main.st *)
PROGRAM Main
VAR x : REAL; END_VAR
GVL_A.x := GVL_B.x + 1;       (* two globals named x, one per list *)
x := 2.5;                     (* the local *)
GVL_A.arr[2] := GVL_A.fb.out; (* member, subscript and dereference chains *)
GVL_A.fb.M();                 (* a method through the list *)
END_PROGRAM
```

- `LIST.var` reads and writes the global `var` of that list, followed by any chain of members, subscripts
  and dereferences, in POU bodies (programs, functions, FBs, methods, property accessors) and in
  declarations: an initial value (`n : INT := GVL_A.k;`, array literals included) and the init argument
  list of an FB instance (`fb : FB_A(ref := GVL_A.x);`, feature `fb_init`), in a PROGRAM, FUNCTION,
  FUNCTION_BLOCK, METHOD or top-level `VAR_GLOBAL`. It types and generates exactly like the unqualified
  access to that global. STRUCT field defaults, CONFIGURATION entries and `--test` files do not take the
  qualified form.
- Unqualified access keeps working: qualifying is not enforced.
- A leading dot (` .x `, ` .GVL_A.x `) needs the feature `global_scope_operator`, on in the TwinCAT 3 profile only; elsewhere it is a
  parse error. It names a global variable, or a variable of a global variable list, also where a local variable, member or
  property, METHOD or ACTION of that name hides it. Refused, never read as the local: a POU, type, enumeration value or library
  global that a local hides, a global of a CONFIGURATION, and a dot before a declared name, a type in a declaration, a `STRING`
  length or a FOR control variable. `--test` files do not take it.
- A list name is consulted last. When the name before the dot is anything else in that body (a local,
  member or global variable, a POU, a type, an enum value, a function or method name, THIS/SUPER), that
  wins and the access means what it meant before. So a variable `GVL_A : ST_Pair` makes `GVL_A.x` its field.
- A local or member `x` hides the global `x` for plain `x` only: `GVL_A.x` still reaches the global.
- Two lists may declare the same name: `GVL_A.x` and `GVL_B.x` are distinct variables with their own
  initial values. A plain `x` there is an error at the use, `'X' is declared in lists GVL_A and GVL_B;
  qualify it as GVL_A.X or GVL_B.X`, unless a local `x` hides both; so is a `VAR_EXTERNAL x`. With the
  feature off the second declaration is still `Symbol 'X' already defined in scope 'global'`.
- `GVL_A.nope` is `'NOPE' is not a variable of global variable list 'GVL_A'`; two files with the same list
  name are an error at the second file's first block.
- In C++ a global no other list declares keeps its name. A global two lists declare is emitted as
  `LIST__NAME` (`GVL_A__X`), and a global reached as `GVL_A.x` where a local `x` hides it gets a reference
  `inline T& GVL_A__X = X;` (`const` for a constant) after its definition. Messages, hover and the symbol
  table show `GVL_A.X`. The lexer accepts `__` in an
  identifier, so a program declaring `GVL_A__X` itself makes that access an error naming the clash.
  Top-level globals are in the debug table; one two lists declare is listed as `GVL_A.X`. The retain
  layout takes the primary file's globals first, then the other files' in file-name order, so the order
  the files are given in does not change it.
- With the feature off, `GVL_A.x` is refused at the access only where `GVL_A` names a list and nothing
  else; an unknown name is still `Undeclared variable 'GVL_A'`.

`struct_extends` is in neither the default set nor `iec-3`: IEC 61131-3 Ed. 3 `Struct_Type_Decl` takes no
EXTENDS, and 3.46 limits inheritance to classes, function block types and interfaces. With the feature on, a
STRUCT declared in a `TYPE` block may name a base STRUCT:

```
TYPE
  ST_A : STRUCT a1 : INT := 10; a2 : BOOL; END_STRUCT;
  ST_B EXTENDS ST_A : STRUCT b1 : INT; END_STRUCT;
  ST_C EXTENDS ST_B : STRUCT c1 : REAL; END_STRUCT;
END_TYPE
```

- The derived STRUCT holds the base's fields first (with their initial values), then its own; chains of any
  length work, in any declaration order. `c.a1` reaches an inherited field, and a structure initializer
  sets inherited fields too: `c : ST_C := (a1 := 1, b1 := 2, c1 := 0.5);`.
- The refusal with the feature off is reported at `EXTENDS`; the STRUCT is still given the base's fields,
  so its uses add no second error.
- A derived STRUCT value is copied member-wise into its base STRUCT: `a := b` copies ST_B's base fields
  into `a` (assignment, local/global and CONFIGURATION global initializers, array and structure initializer
  elements, FB init arguments, `VAR_INPUT`, `VAR_IN_OUT` by copy-in/copy-out in functions, FBs, actions and
  library functions, function results, `=>` output captures and `SUPER^()` input/output arguments). The
  reverse (`b := a`) and unrelated STRUCTs stay refused: `Cannot assign ST_A to ST_B: a structured variable
  is assignment-compatible only with the same type (ST_B EXTENDS ST_A)`; an argument of another STRUCT
  type is refused the same way when either type is derived. An alias relates as its target does: with
  `TYPE AB : ST_A; END_TYPE` and `TYPE AD : ST_B; END_TYPE`, `ab := ad` and passing `ad` for an `AB` input
  copy the base fields, while `ad := ab` stays refused and an alias and its own target stay compatible.
  Local aliases of library aliases follow to their target too, and the base may extend a library STRUCT
  (directly or through its aliases) when the archive records its fields.
- Errors at the base name: `Undefined type 'ST_X' in EXTENDS clause of STRUCT 'ST_B'`; `STRUCT 'ST_B'
  cannot extend 'FB_X', a FUNCTION_BLOCK: the base must be a STRUCT` (also an INTERFACE, FUNCTION,
  PROGRAM, enumeration, alias, ARRAY, subrange or elementary type); `Circular EXTENDS in STRUCT 'ST_A':
  ST_A EXTENDS ST_B EXTENDS ST_A` (reported for each STRUCT of the cycle; a STRUCT extending itself too).
  At a field: `Field 'A1' of STRUCT 'ST_C' is already inherited from 'ST_A'` (names compare
  case-insensitively). At EXTENDS: `EXTENDS on TYPE 'T' needs a STRUCT definition`.
- The base may be declared here or be a library STRUCT whose archive records its fields; the inherited
  fields start at the library's defaults. A library UNION, a library STRUCT with renamed fields or an
  archive without its fields is refused as before.
- A library built from sources that declare a derived STRUCT exports it with all its fields, as a plain
  STRUCT; its consumers need no feature.
- In C++ the derived STRUCT is a plain struct holding every field, the same as the struct written out in
  full; it does not derive from the base's C++ struct, and a value converted to the base type is a
  member-wise copy of the base fields (the generated code copies those fields). Initial values, arrays of
  it, FB and STRUCT members of its type and the debug table therefore work as for any STRUCT. Inherited
  fields keep the base declaration's source position, so diagnostics point there.

`union` is in neither the default set nor `iec-3`: IEC 61131-3 Ed. 3 has no UNION (its overlay form is
`STRUCT OVERLAP` (Table 11), accepted in every dialect and compiled as the UNION of its members). With the feature on, a `TYPE` may be a UNION, whose members
share one storage:

```
TYPE
  U_A : UNION
    f : REAL;
    d : DWORD;
    arr : ARRAY[0..3] OF BYTE;
  END_UNION;
END_TYPE
```

- Code generation lowers a UNION to one storage shared by all members: a zero-initialised byte buffer
  sized and aligned for the largest member's plain value (`REAL` as a 4-byte float, the same size as the
  wrapper a STRUCT field has). Writing one member and reading another reinterprets the bytes in the host
  byte order; the supported targets are little-endian, so `u.f := 1.0` reads back as `u.d = 16#3F800000`
  and `u.arr[0]` is the low byte of `u.d`. A STRUCT member is laid out as its plain C++ struct (natural
  alignment, padding bytes are not written), arrays are contiguous, and a `STRING(n)` / `WSTRING(n)`
  member is a plain NUL-terminated `char[n+1]` / UTF-16 `char16_t[n+1]`: a read stops at the first NUL or
  after `n` characters, so bytes written through another member never give a longer string. `SIZEOF` of
  a UNION is the size of that storage.
- Members are not forceable, and the debug table leaves a UNION out (also inside a STRUCT, an FB or an
  array): the build warns `<path> is not debuggable: UNION U_A: its members share one storage, ...`.
  `ADR(u.f)` is the address of the member's bytes; a member bound to a `VAR_IN_OUT` or `VAR_OUTPUT` of a
  function block, function or method is copied in before the call and written back after it.
- Not supported yet, refused by a compile (and a library build) while `--check` accepts the code:
  `REF()`, `REF_LINK()` or `REF=` of a member (`REF of a UNION member is not supported yet`, `REF= on a
  UNION member is not supported yet`); a `REFERENCE TO` stored in a UNION (`Member 'R' stored in UNION
  'U_R' is a REFERENCE TO: a REFERENCE TO in a UNION is not supported yet`), also inside a library STRUCT
  stored in it; a library STRUCT whose archive records no fields (`..., whose archive does not record what it
  holds; recompile the library`); a `RETAIN` or `PERSISTENT` variable that is or holds a UNION with a
  `POINTER TO` or `REF_TO` member (`RETAIN of a UNION that holds a POINTER TO or REF_TO is not supported:
  'U' is or holds UNION 'U_A'`), whose address a restart makes stale. Such members are supported otherwise.
- Any other `RETAIN` or `PERSISTENT` UNION is retained as the bytes of its storage: the retain table lists
  them as BYTE entries `U[0]`, `U[1]`, ...
- A library exports a UNION in its manifest as `kind: "union"` with its members, and a consumer uses it
  like its own.
- Members are reached and type-checked like STRUCT fields (`u.f`, `u.arr[1]`, `w.u.d`), and a UNION may be
  a variable, an FB or STRUCT member, an array element, a `VAR_INPUT` and a `VAR_IN_OUT`.
- `UNION` and `END_UNION` are not keywords. A UNION is recognised only right after the `:` of a `TYPE`,
  when `UNION` is followed by a member (or `END_UNION`) and `END_UNION` comes before the next `END_TYPE`.
  Everywhere else, and in every dialect, they stay ordinary names: a variable `union`, an enumeration
  member `Union`, a STRUCT named `UNION` and its alias `T : Union;` mean what they meant before.
- The refusal with the feature off is reported at `UNION`, once per type; the type is still a UNION, so
  its uses add no second error.
- A UNION is assignment-compatible only with the same UNION (or an alias of it): `Cannot assign U_B to
  U_A`, also from or to a STRUCT or an elementary type. An argument for a UNION `VAR_INPUT` or
  `VAR_IN_OUT` must have the same UNION type, and a UNION is refused for an elementary or STRUCT input:
  `Cannot assign U_B to parameter 'P' of type U_A`.
- Each member must be data: an elementary type (`STRING` and `WSTRING` included), an enumeration,
  subrange or alias, a fixed-size ARRAY, STRUCT or UNION of such members, or any `POINTER TO`, `REF_TO`
  or `REFERENCE TO`. Refused at the member's type: `Member 'FB' of UNION 'U_A' is of FUNCTION_BLOCK type
  'FB_X': a UNION member must be data, not a function block, interface or program instance` (a library
  FB such as `TON` too, and also through an ARRAY or a STRUCT: `... is of type 'ST_H', which holds
  FUNCTION_BLOCK type 'FB_X': ...`); `Member 'V' of UNION 'U_A' is a variable-length ARRAY[*]: the
  members of a UNION share one storage, so each must have a fixed size`.
- Other errors: `Duplicate member 'F' in UNION 'U_A'` (names compare case-insensitively); `UNION 'U_E'
  declares no members: a UNION needs at least one`; at EXTENDS, `UNION 'U_X' cannot use EXTENDS: only a
  STRUCT may extend another type`; and a STRUCT cannot extend a UNION: `STRUCT 'ST_Y' cannot extend
  'U_A', a UNION: the base must be a STRUCT`.
- An initial value that sets a UNION (a variable's, a STRUCT field's, a TYPE default, an FB input's, also
  inside a structure initializer or an array literal) is a structure initializer naming its members,
  `u : U_A := (f := 1.0);`: the storage is zeroed and each member written into it in the order written, so
  the last one sets the bytes they share and the other bytes stay zero. Errors are an unknown member (`UNION 'U_A' has no member 'ZZ'`) and any
  other value, such as another UNION variable (`An initial value for UNION 'U_A' is not supported yet:
  name one member, as in (F := value)`). A member's initial value in the UNION declaration itself is not
  supported yet: `Member 'F' of UNION 'U_A' has an initial value: initial values in a UNION are not
  supported yet`.

`fb_init` is in neither the default set nor `iec-3`. IEC 61131-3 Ed. 3 initialises an instance with `:=`
followed by a parenthesised list that sets its inputs, outputs or public variables (6.6.3.3, Table 41,
Annex A `FB_Decl_Init`): `fb : FB_A := (p := 3);` needs no feature and is unchanged in every dialect. Ed. 3
has no initialisation method. With the feature on, an instance declaration may pass init arguments after
its type, and a METHOD named FB_init on a FUNCTION_BLOCK runs at start-up:

```
FUNCTION_BLOCK FB_A
VAR v : INT; END_VAR
METHOD FB_init : BOOL
VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; p : INT; END_VAR
v := p;
END_METHOD
END_FUNCTION_BLOCK

VAR_GLOBAL g : FB_A(p := 1); END_VAR
PROGRAM Main
VAR f : FB_A(p := 2) := (v := 0); arr : ARRAY[0..2] OF FB_A(p := 3); END_VAR
END_PROGRAM
```

- With the feature off, init arguments are refused at `(` (see Refusals), and every FB_init of a
  FUNCTION_BLOCK gets the warning `FB_init is not run unless the feature fb_init is on` at its name. The
  method is still compiled as an ordinary method; only the warning is new.
- A METHOD named FB_exit does not belong to `fb_init`: see [FB_exit](#fb_exit).
- FB_init's inputs are the two BOOL flags `bInitRetains` and `bInCopyCode` plus the VAR_INPUTs it
  declares. A flag it does not declare is declared for it (a BOOL VAR_INPUT before its own); a declared
  flag must be a BOOL VAR_INPUT: `'BINITRETAINS' of FB_init must be a BOOL VAR_INPUT`. Both flags are
  always FALSE: this compiler has no warm start and no online change. FB_init returns BOOL or nothing
  (the value is ignored): `FB_init must return BOOL or nothing, not INT`. It declares no VAR_OUTPUT or
  VAR_IN_OUT: `FB_init cannot declare VAR_OUTPUT: nothing is passed to it or read from it at start-up`.
- Init arguments set FB_init inputs by name, `:=` only, and are type-checked like an assignment (`Cannot
  assign STRING to INT`, at the value). An input no argument sets takes its declared initial value. They
  are evaluated where the instance is declared: constants, globals and, for a member of a FUNCTION_BLOCK,
  the holder's variables and the inputs of the holder's FB_init (any level of its chain). Any other name
  is `Undeclared variable 'Q'`.
- **Passing on the holder's inputs (this compiler's rule).** A member's init argument that names an input
  of its holder's FB_init gets the value the holder was given: the holder's own init argument, or that
  input's declared initial value. So `inner : FB_Inner(itf := itfIn)` in FB_Outer, with
  `outer : FB_Outer(itfIn := impl)`, gives inner's FB_init `impl`, through any number of levels. An
  FB_init input shadows a holder variable or a global of the same name, as it does in the FB_init body.
  The flags cannot be passed on.
- A holder variable, in contrast, still has its initial value when a member's FB_init runs, because the
  holder's FB_init runs after its members. When a member's init argument reads a holder variable that an
  FB_init of the holder's chain assigns directly (`x := ...` in its body; calls are not followed), the
  analysis warns at the read: `INNER's FB_init runs before FB_OUTER.FB_init, so 'ITFSTORED' still has its
  initial value here`. Errors: `'FB_A' has no FB_init input 'X'`, `'FB_Z' has
  no FB_init method to take init arguments`, `'BINITRETAINS' is set by the compiler and cannot be an init
  argument`, `Duplicate init argument 'P'`, `Init arguments must be named: write 'input := value'`,
  `Init argument 'P' must use ':=': init arguments set FB_init inputs`, `Init arguments need a
  FUNCTION_BLOCK instance, but 'I' is of type 'INT'`, and `Init arguments are not allowed in VAR_IN_OUT`
  (or `VAR_EXTERNAL`). An array of instances passes the same arguments to every element. `fb : FB_A(p :=
  1) := (v := 0)` is allowed: the IEC initial values are set first.
- **Start-up order (this compiler's rule).** FB_init runs once per instance, after every variable has its
  initial value and before the first cycle. Global instances run first, in declaration order (sources in
  input order); then each PROGRAM instance's instances, in the order the programs are constructed, which
  for a CONFIGURATION is the order of its PROGRAM declarations. Within an instance, its member instances
  (VAR, VAR_INPUT and VAR_OUTPUT, in declaration order, the bases' members first) run before it, and array
  elements run in index order (row-major). An explicit call `fb.FB_init(...)` in a body is an ordinary
  method call.
- **Inheritance (this compiler's rule).** For an instance of a derived FB, every FB_init of its EXTENDS
  chain runs once, base first, like constructors; a level without its own FB_init is skipped. An init
  argument sets the input of that name in every FB_init of the chain that declares one; it must name an
  input of at least one of them. Because the base's FB_init runs on its own, an FB_init that calls
  `SUPER.FB_init(...)` (or `SUPER^.FB_init(...)`) is refused by compile: `FB_init of the base runs
  automatically; remove the explicit call SUPER.FB_init`.
- **Local instances.** An instance in `VAR` of a FUNCTION, METHOD or PROPERTY, or in `VAR_TEMP`, runs its FB_init at
  every call, one in `VAR_STAT` once. Its init arguments may read the inputs of the call. One in `VAR_INST` runs it when the
  block's instance starts, so its init arguments may not read a local variable or constant of the METHOD.
- Not supported yet (refused by compile only, so `--check` accepts it): an instance whose type has
  FB_init work (an FB_init in it or in a member) as a `VAR_OUTPUT` of a FUNCTION or METHOD (`FB_init of
  'O' is not supported yet: it is a VAR_OUTPUT of FUNCTION 'F_X'`), or in a `VAR_STAT` whose type
  stores an instance of the block that declares it.
  A CONFIGURATION `VAR_GLOBAL` cannot hold a FUNCTION_BLOCK, as before.
- **Objects of `__NEW` and results.** `__NEW(FB_A)`, `__NEW(FB_A(p := 1))` and `__NEW(ST_A, 3)` run the FB_init of the new
  object and of the instances it holds, and so does a FUNCTION, METHOD or PROPERTY whose result is a block or a STRUCT
  holding one. Init arguments in `__NEW` are named.
- **Inputs left out.** A declaration, a STRUCT field or `__NEW` that names no value for an FB_init input without an initial
  value gets a warning (`'f' leaves out the FB_init input 'p' of 'FB_A', which TwinCAT refuses; ...`), and the input has
  the default of its type.
- **Instances held in a STRUCT.** The instances a STRUCT's fields hold, in nested STRUCTs and ARRAYs too, run
  their FB_init in field order wherever the STRUCT is declared, with the field's init arguments (`h : FB_A(k :=
  N)`). Such an argument names globals only. Where a variable of the block or PROGRAM that holds the STRUCT has
  the global's name, it is an error: `The init argument 'N' of field 'h' of STRUCT 'ST_S' names a global, which
  the variable 'N' of 'FB_B' hides: rename one of them`. A library archive records these arguments.
- **Library FUNCTION_BLOCKs.** An instance of a library block runs the same work as the same block
  declared in the program, in the same order: its chain's FB_init (bases in other libraries included),
  its members' FB_init with their init arguments (the library's `__fb_init_members`), per element of an
  array (a library ARRAY TYPE of blocks included), as a global, as a member of a program FB, and in a
  `--test` SETUP or TEST, and of a library STRUCT as of a program's.
  Init arguments on it are checked against its chain's FB_init inputs as for a program block (`'TON' has
  no FB_init method to take init arguments` for one without; inputs named as declared). A library built
  with the feature records which blocks have work (manifest `fbInit`, `fbInitMembers`) and which of its
  own `VAR_GLOBAL` instances run FB_init (global `fbInit`; absent on the others, so other archives are
  unchanged). A library's own global instances run their FB_init in the program's start-up, with
  the program's global instances: once every global exists, the libraries' first (a library after
  those it depends on, each in declaration order), then the program's; so an init argument may name
  a later global. A library's global instance runs its FB_init even where the program does not name
  it, and only with the feature on in the program. A global of the program (top level, CONFIGURATION
  or RESOURCE) whose creation reads such a library global, in its initial value or in the initial
  values of the members and fields of its type, through a STRUCT's base and an alias (a library
  block's or TYPE's as its archive records them, manifest `fbInitReads`), is refused; `ADR(lg)` and `REF= lg` read nothing, a
  POINTER TO or REFERENCE TO creates no instance, and a member, one inherited from a library base
  included, hides the global: `The initial value of global 'cg' reads
  'LG1' before its FB_init runs (after the globals of the program are created); assign 'cg' in a
  program instead`. A global's initial value that reads a library instance before its
  FB_init is a warning (an error under `--strict` and iec-3), since what the library's FB_init changes
  is not known; for a program block it stays an error. An archive without that record (an older
  compiler, or built with the feature off) whose block has a METHOD FB_init, or members with work, or
  that lists no `methods` or `locals` for a block, is refused by compile where an instance needs it
  (`FB_init of 'q' cannot run: the library does not record the METHOD FB_init of 'FB_Q'; rebuild the
  library with this compiler and the feature fb_init`), and so is such a library's own global instance
  (`FB_init of the global 'LG' of library 'L1' cannot run: ...`, where the program emits it; the name
  as the archive records it, upper-cased). A FUNCTION's or METHOD's by-value
  VAR_INPUT of such a block is a copy and is not refused. With the feature off in the program, no
  FB_init runs, library ones included.
- In the generated C++, the global instances' work runs once, right after the globals of their storage
  segment are created (`__fb_init_segment2`, and `__fb_init_segment3` for globals created after a
  PROGRAM instance they use), before any later global; `__fb_init_segment2` first calls each
  library's `__FB_INIT_GLOBALS_<LIB>()` (a character of the library's name other than a letter or
  digit written `_x<hex>_`), which the library's archive holds as a chunk of its own that the
  program always keeps with the feature on. Library code is emitted with each library after the
  libraries it depends on, whatever order they are loaded in; a FUNCTION_BLOCK with member work gets `__fb_init_members(...)`, whose parameters are its chain's
  FB_init inputs, called with the values the instance's FB_init then receives; each level
  of the chain is called non-virtually (`x.FB_B0::FB_INIT(false, false, ...)`). Code without FB_init and
  init arguments generates the same C++ as before.

`trunc_dint` is in neither the default set nor `iec-3`, and refuses nothing: it changes a result type.
IEC 61131-3 Ed. 3 gives `TRUNC` of a REAL a DINT and of an LREAL a LINT, and so does the compiler without
the feature. With it, `TRUNC(x)` returns DINT for every ANY_REAL argument: `d : DINT := TRUNC(lr)` passes
`--strict`, `l : LINT := TRUNC(lr)` still passes as a widening, and `f : INT := TRUNC(lr)` keeps its
narrowing warning, which then names DINT instead of LINT (under `--strict` the error asks for
`DINT_TO_INT` instead of `LINT_TO_INT`). The value is truncated toward zero and saturated at the DINT range
(`TRUNC(LREAL#3.0E10)` is 2147483647), as `TRUNC_DINT` does. A REAL argument is unchanged, and the typed
forms (`TRUNC_LINT`, `LREAL_TRUNC_LINT`) keep their own result types.

`interface_zero` is in neither the default set nor `iec-3`: in IEC 61131-3 Ed. 3 an interface variable is
cleared with `NULL`. With the feature, an untyped integer literal `0` stored in an interface variable is
NULL: in an assignment (`itf := 0`, `fb.itf := 0`), as an initial value (`itf : I_A := 0;`) and as the
argument of an interface input of a FUNCTION, FB or METHOD (`F(0)`, `fb(i := 0)`, `fb.M(x := 0)`); the C++
gets `IEC_NULL`. Without it each of these is refused with the message above, at the `0`. Any other integer
(`itf := 1`, `INT#0`) is refused in every dialect as before (`Cannot assign INT to I_A`). Comparing an
interface with `0` (`itf = 0`, `itf <> 0`) needs no feature and is accepted in every dialect, as before
profiles.

`end_semicolon_optional` is in neither the default set nor `iec-3`, and refuses nothing. It relaxes one
`--strict` check: see [Strict checks a feature relaxes](#strict-checks-a-feature-relaxes).

`program_methods` is not in the default set: a `METHOD` in a `PROGRAM` is refused with no dialect flag too
(before profiles it did not parse at all). `--strict` switches no feature off, but it refuses some forms that a feature allows ([below](#strict-checks-a-feature-relaxes)). A refused method is still
registered and checked, so a call to it adds no second error. Program methods go before the body, interleaved with the VAR blocks
as in a FUNCTION_BLOCK; ABSTRACT and OVERRIDE are refused on them (a PROGRAM has no inheritance), and a
PROGRAM takes no PROPERTY. Without the feature a program's actions may be called only inside their program
(its body and its methods): `MAIN.Name()`, or `p.Name()` through a variable `p : MAIN`, from any other POU
is refused with `the methods and actions of PROGRAM MAIN can be called only inside MAIN`. In the generated C++ each program
method is a plain (non-virtual) member function of `Program_<NAME>`, declared after `run()`, so the class's
vtable is the same as without methods. It sees the program's VARs and reaches its `VAR_EXTERNAL`s exactly as
`run()` does; `Name()` and `MAIN.Name()` inside MAIN both call it on the same instance.

`ACTION` blocks, in a `PROGRAM` or a `FUNCTION_BLOCK` or written `ACTION Owner.Name`, need `st_actions`,
which is in the default set and off in `iec-3` (Ed. 3 has actions only in SFC). An action is lowered to a
parameterless method of its owner that is exempt from `program_methods`, and the same inside-the-program rule
applies to a program's actions.

### FB_exit

With `fb_exit`, in the TwinCAT set only, `__DELETE(p)` runs the METHOD FB_exit of the object before it frees it and sets `p` to
NULL, as TwinCAT does. IEC 61131-3 has no such method.

- **When.** `p` is not NULL and the object has an FB_exit: its own, an inherited one, or that of an instance it holds. The object
  counts, not the declared type of `p^`: a derived block behind a POINTER TO its base runs its own, also where the base has none. A
  STRUCT or an ARRAY TYPE holding blocks counts too. This holds behind a
  POINTER TO a library's block too, whatever the library was compiled with, and to a bundled one such as `TON`: `__NEW` records
  the type it made.
- **A block that frees itself in its body** (`__DELETE(THIS)`, or through another pointer to it) runs FB_exit there. The memory is
  given back when the call `p^(x := 1, y => i)` that runs the body has read the outputs. This holds without the feature too.
- **Order.** For one instance: the body of its FB_exit, then the FB_exit of each instance it holds itself (in declaration order,
  the elements of an ARRAY, the fields of a STRUCT, `VAR_INST` variables last), then the same of its base block. The base's runs
  without `SUPER^.FB_exit(...)`; written out, that is one more ordinary call. A `VAR_STAT` instance belongs to all instances
  and is left out.
- **Nothing else tears an instance down**: not the end of a FUNCTION, METHOD or program, nor `VAR_TEMP`. Each FB_exit gets the warning
  `FB_exit of 'FB' runs only when __DELETE frees an instance: no other instance is torn down`.
- FB_exit takes the BOOL input `bInCopyCode`, which is FALSE, or nothing, and returns BOOL or nothing; anything else is an error
  (`FB_exit has no input but bInCopyCode, and __DELETE has no value for 'x'`). `fb.FB_exit(FALSE)` is an ordinary METHOD call
  and runs that body only.
- `__DELETE` of what `__NEW(FB_A, n)` created (without `no_new_user_type_arrays`) runs the FB_exit of the first object only, with a
  warning at the `__NEW`: the pointer does not tell how many there are.
- **Libraries.** A library compiled with the feature records its blocks and STRUCTs with such work (manifest `fbExit`). For one that
  has an FB_exit and does not record it (an older compiler, or the feature off), `__DELETE` does not call it and there is a warning:
  `__DELETE of 'FB_L' leaves out an FB_exit: the library does not record the METHOD FB_exit of 'FB_L'; rebuild the library with
  this compiler and the feature fb_exit`. A `__DELETE` in the library's own code does as the library was compiled.
- Without the feature FB_exit is never called, with the warning `FB_exit of 'FB' is never called: an instance is not torn down` at
  its name, and for a library's block `FB_exit of library FUNCTION_BLOCK 'FB_L' is not run by __DELETE unless the feature
  fb_exit is on`. It stays an ordinary METHOD.

### FOR control variables

IEC 61131-3 takes the name of a variable as the control variable of a `FOR`. With `for_any_variable` it may be a member
(`s.i`, `fb.n`, `THIS^.n`), an element (`ar[1]`), a dereferenced pointer (`p^`) or a `PROPERTY` with GET and SET, as in
TwinCAT. The loop runs as if written out:

```
s.i := start;
WHILE s.i <= end DO      (* >= when the step is negative *)
  ...                    (* CONTINUE goes to the step, EXIT leaves the loop *)
  s.i := s.i + step;
END_WHILE
```

So an index or a pointer in it is evaluated anew each time, once for the test and twice for the step, and a `PROPERTY`
runs its GET for each test and its GET and SET for each step. The target must be an integer, as a plain control variable
must; a `PROPERTY` without SET and a constant are errors. The TwinCAT set has the feature.

### Pointers to derived blocks

With `derived_pointer_inouts` a `VAR_IN_OUT p : POINTER TO B` takes a variable that is a `POINTER TO` a block derived from
`B`, as in TwinCAT. `p` is the caller's own pointer: `p := q` in the callee changes it, also to the address of a plain `B`,
which the caller then reaches as the derived block. A `POINTER TO` the base for one to the derived block, and one to an
unrelated block, are errors in every set. The TwinCAT set has the feature.

### Enumeration values as bit patterns

With `enum_bit_patterns` a value of an enumeration that is past the range of its written base type is stored by its low bits, as
in TwinCAT:

| Value | Stored |
| --- | --- |
| `INT (A := 16#FFFF)`, `INT (A := 65535)` | -1 |
| `INT (A := 16#8000)` | -32768 |
| `SINT (A := 16#FF)` | -1 |
| `DINT (A := 16#FFFFFFFF)` | -1 |
| `UINT (A := -1)` | 65535, with the warning `The value -1 of 'A' in enumeration 'E' is negative: UINT stores 65535` |

- The value may be any constant expression, and the base type an alias, an integer or a bit string.
- A value that needs more bits than the type has (`INT (A := 16#10000)`, `INT (A := -32769)`, `UINT (A := -40000)`) is an error in
  every set.
- A member without a value counts on from the stored value: `INT (A := 16#FFFF, B)` makes `B` 0. This was not measured in TwinCAT.
  A member that would count past the type (`INT (A := 32767, B)`) is an error.
- The codes of a `CHAR` or `WCHAR` base go by their range in every set.
- A list without a base type is not concerned: `(A := 40000)` is 40000 here, as such a list is stored in a DINT where a value
  needs one. TwinCAT takes INT for it and stores -25536; write the base type to have the same value in both.

The TwinCAT set has the feature. In the default set and `iec-3` a value past the base type is an error.

### LTIME presets

`no_ltime_timer_presets` refuses a form of IEC 61131-3: Table 46 overloads the timers `TP`, `TON` and `TOF` on `TIME` and
`LTIME`, and TwinCAT has them on `TIME` only (C0032). `ton1(PT := LTIME#1s)` is then an error, `The LTIME preset PT of a TON is
refused by the feature no_ltime_timer_presets; use an LTON, which takes an LTIME, or convert it with LTIME_TO_TIME`. The rule is the
same for an assigned preset (`ton1.PT := x`), an initial value (`ton1 : TON := (PT := LTIME#1s)`), IL and test files, for an alias of a
timer, a block derived from one, and `TP_TIME`, `TON_TIME` and `TOF_TIME`. The TwinCAT set has the feature; the default set and `iec-3`
take the preset and check that a `TIME` can hold it.

### Pointers converted to a time or a date

`TO_DT(p)`, `TO_LTIME(p)` and the other conversions to a duration or a date refuse a `POINTER TO`: mostly the `^` was forgotten.
TwinCAT accepts them and converts the address; its profile has the feature `pointer_time_conversions`, which does the same as
`TO_DT(TO_LWORD(p))`, with a warning. A `REF_TO` is refused in every set.

### Access specifiers of GET and SET

`PROPERTY P : INT GET ... END_GET SET PROTECTED ... END_SET END_PROPERTY`: with the feature `accessor_access_specifiers` (TwinCAT set) a
`GET` or `SET` may have an access specifier of its own, `PUBLIC`, `PROTECTED`, `PRIVATE` or `INTERNAL`. It replaces the `PROPERTY`'s for
that accessor: `Cannot access PROTECTED SET of property 'P' of 'FB' from 'PROGRAM'`. A derived block gives it the same one, a `PRIVATE` one
cannot be overridden, and an accessor an INTERFACE asks for is `PUBLIC`, as in TwinCAT (C0286, C0284, C0321).

### Access specifiers of declarations

`INTERNAL` after `PROGRAM`, `FUNCTION`, `FUNCTION_BLOCK`, `INTERFACE` or `TYPE` is taken in every set (IEC 61131-3, 6.9.2). `PUBLIC`, `PRIVATE`
and `PROTECTED` there need `pou_access_specifiers` (TwinCAT set) and have no effect.

### Access specifiers in an interface

`METHOD INTERNAL M : INT END_METHOD` in an `INTERFACE`: with the feature `interface_access_specifiers` (TwinCAT set) a `METHOD` there may be
written `PUBLIC` or `INTERNAL`. IEC 61131-3 writes none, as all are PUBLIC (6.6.6.3). `PRIVATE` and `PROTECTED` are an error in every
set (TwinCAT C0281), for a `PROPERTY` and its `GET` and `SET` too. An `INTERNAL` member of a library's INTERFACE is refused to others as
one of a block is (C0293). The block's own `METHOD` or `PROPERTY` for the INTERFACE is PUBLIC, not `INTERNAL` either (C0321); only a
`PROPERTY` may be `INTERNAL` in both, as TwinCAT 3.1.4026 has it (3.1.4024 refuses that too). In a library, compiled alone or in a group,
`library_internal_access` (TwinCAT set) makes such an `INTERNAL` one a warning: TwinCAT saves a library with it, and Beckhoff's have it.
The block's member then stays refused to a program, which reaches it through the INTERFACE.

### INTERNAL declarations of a library

What a library declares `INTERNAL` is open to that library only, in every set (IEC 61131-3, 6.9.2; TwinCAT C0077, C0292). A program that
names it, as a type, a base, an INTERFACE, a call or an enumeration value, bare or as `NS.X`, has an error: `INTERNAL FUNCTION 'F' of
library 'LibA' cannot be used: it is open to 'LibA' only`. Only names written in the compiled source count: a block of the library whose
base, inputs or outputs are `INTERNAL` types is used as any other.

Libraries that use each other's `INTERNAL` declarations still build, one by one and as a group (`--compile-libs`): with
`library_internal_access` (TwinCAT set) each use is a warning, `Library 'LibB' uses INTERNAL FUNCTION 'F' of library 'LibA', which is
open to 'LibA' only`. Without the feature, and with `--strict`, it is an error. The archive records `INTERNAL`, so a library compiled
by an older version refuses nothing until it is compiled again.

Where another library, the program or IEC 61131-3 has an open declaration of the same name, the bare name means that one: a program gets the
standard `TON` though a library has an `INTERNAL` `TON` of its own, which that library's blocks go on using. The same holds for a value
of an `INTERNAL` enumeration, in a library that uses another of its values too: where the expected type does not tell which is meant,
it is the library's own, else the open one. `NS.X` names the `INTERNAL` one, also beside a bare `X`. All of this is the same for
libraries compiled one by one and as a group.

The same holds for an `INTERNAL` `METHOD`, `PROPERTY`, `GET` or `SET` of a library's block (TwinCAT C0292, C0293), also in a block derived
from it, bare or through `THIS^` and `SUPER^`: `Cannot call INTERNAL method 'M' of 'FB': it is open to library 'LibA' only.` A derived
block outside the library cannot override it either. An archive of an older version has it as `PROTECTED`.

### Assignments inside expressions

With `assignment_expressions` (TwinCAT set) an assignment in parentheses is an expression: `IF (a := b) = 0 THEN`, `WHILE (n := n + 1) < 5 DO`,
`c := ABS((a := b))`, `(t.PT := T#1S)`, `a := (b := c)`. It stores as the statement `a := b;` does, with the same checks, and its value is
the target's, in the target's type. In IEC 61131-3 an assignment is a statement only, so the other sets refuse it.

The store runs before the statement it stands in. Where that would change what the program does, it is refused with
`An assignment inside an expression is not supported here, as ...; write it as a statement of its own`: to the right of `AND_THEN` or
`OR_ELSE`, in a selected input of `SEL` or `MUX`, in a call with `EN`, in the end or step of a `FOR`, in an `UNTIL` whose loop has a
`CONTINUE`; and after a part of the same expression that calls something, reads the target or a `PROPERTY`, or reads or writes through a global, a
pointer or a reference. TwinCAT takes these too. Without the parentheses (`IF a := b THEN`) it is a syntax error here, and a `TEST` of a
test file does not take the form.

### Arrays without elements

With `empty_arrays` (TwinCAT set) an `ARRAY` whose upper bound is one below its lower one has no element: `ARRAY[1..0] OF INT`, or
`ARRAY[1..N]` and `ARRAY[0..N - 1]` with a constant `N` of 0, as libraries declare what a parameter sizes. A loop over it runs no time, no
`FB_init` runs, its `SIZEOF` is 0 and it takes no byte of a `STRUCT`, as in TwinCAT; an initial value for an element is an error.
IEC 61131-3 speaks of a lower and an upper limit of an index range, so the other sets refuse it. An upper bound further below,
`ARRAY[5..1]`, is an error in every set: TwinCAT 3.1.4026 refuses it (C0163), 3.1.4024 takes it.

The size is that of the constant when the source is compiled: a library whose parameter a project raises is compiled again with the
new value, as an archive keeps the sizes it was compiled with.

A constant index outside the bounds of any `ARRAY` is an error in every set (IEC 61131-3, 6.4.4.5.1; TwinCAT C0049): `The index 5 is
outside the bounds 1..3 of the ARRAY`. One known only at run time is a run-time fault. A conversion of a constant (`a[TO_INT(K)]`)
and a constant of a CONFIGURATION or RESOURCE are followed. A standard function, `**` or bit operator of a named constant is not: such an
index is checked at run time.

### Inputs left out of a call

IEC 61131-3 lets a list with names be incomplete (6.6.1.4): an input it leaves out has its initial value, or the default of its
type. Under `iec-3`, `F(a := 1)` of a `FUNCTION` with a second input `b` runs with `b` = 0. The default and the TwinCAT set
have the feature `required_function_inputs`, which refuses it as TwinCAT does (C0040), `'F' is missing required input: B`: mostly the
input was forgotten. An input with a written initial value may be left out in every set, and a list without names, an empty one too, must
be complete in every set. A `METHOD` called without an input has a warning. A standard function needs all its inputs in every set, also in
`LIMIT(IN := x, MX := 5)`, which IEC 61131-3 allows.

### A program reached by name

A PROGRAM has one instance. With `program_methods` its name reaches that instance from any other POU
(PROGRAM, FUNCTION_BLOCK and its methods and properties, FUNCTION). IEC 61131-3 Ed. 3 has no such access
(6.5.2.2, 6.6.4; outside a program only access paths, 6.8, reach its variables), so without the feature each
form stays refused:

| Form                    | With `program_methods`                                                  | Without (message)                                                                  |
| ----------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `PRG_A.M(...)`          | calls method or action `M`; a PRIVATE or PROTECTED one is refused        | `the methods and actions of PROGRAM PRG_A can be called only inside PRG_A`          |
| `PRG_A.x`               | reads `x`; writes it when `x` is a VAR_INPUT or a VAR                    | `Cannot access members of program 'PRG_A' directly — declare a variable ...`       |
| `PRG_A(inp := 1, io := v, q => v2)` | runs the body (as a statement): `:=` sets a VAR_INPUT or binds a VAR_IN_OUT by reference with the FB call rules (type-checked; constants and literals refused; named or positional free-slot order, omitted in-out warning), `=>` reads a VAR_OUTPUT, positional arguments fill VAR_INPUT/VAR_IN_OUT slots in order | `a call of PROGRAM PRG_A from another POU needs the feature program_methods` |

The variable rule: a VAR_INPUT is read and written (Ed. 3 6.6.3.4 lets an input be set apart from the call),
a VAR_OUTPUT is only read (6.6.3.4: outputs are read, not modified, from outside), a plain VAR is read and
written in the default/TwinCAT flavour with `default_var_external_access` (also for a variable of the
program's type, see [Default VAR access](#default-var-access); without it, under `--dialect iec-3`,
`--strict` or with the feature off, a plain VAR is internal like a function block's), a CONSTANT is only
read (a plain `VAR CONSTANT` needs the same feature to be reached); VAR_TEMP and VAR_EXTERNAL are not reachable, and a VAR_IN_OUT is bound in the call rather than reached as
a member. The same call binding applies to a variable of the program's type (`p(...)`, `THIS.p(...)`, `SUPER.p(...)`, and member, array-element or reference paths such as `h.p(...)`, `a[0].p(...)`, `r^.p(...)`), including the VAR_IN_OUT + CONSTANT positional-slot rules; omitted named arguments claim their parameter slot before positional arguments are bound for PROGRAM, FB, FUNCTION and METHOD calls (also in CONSTANT-input, required-input and THIS/SUPER codegen paths); an omitted named VAR_OUTPUT given with `:=` (`Q :=` or `Q := ,`) is an unconnected output (no capture), while a non-empty `Q := v` is refused like a named one; method-chain and bare program calls run the same ADR/address-input and POINTER/REF_TO output capture checks as direct calls; a program-typed or member call also rejects unknown named arguments and extra positional arguments with the bare-call diagnostics (`PROGRAM P has no VAR_INPUT or VAR_IN_OUT 'ZZ'`, `too many arguments in the call of PROGRAM P`), and invoking a program through a non-writable member (such as an FB VAR_OUTPUT, also nested or in an array element) is refused as writing that member; a program body call has no result and is refused as a value or condition (`PROGRAM P has no result: call it as a statement`), including bare program-typed variables and references; accessing `p.io` of a program-typed variable, or any nested program path's `VAR_IN_OUT` through arrays, references, pointer dereferences or STRUCT fields, is refused like a named program's `P.io`, in sources and test files. A write is an assignment, a `REF=` target or a
`=>` capture. Other errors: `PROGRAM PRG_A has no variable 'X'`, `PROGRAM PRG_A has no method or action 'M'`,
`VAR_OUTPUT 'Q' of PROGRAM PRG_A is read-only outside PRG_A`, `PROGRAM PRG_A has no result: call it as a
statement`. A local variable named `PRG_A` shadows the program. A program calling its own body
(`PRG_A();` inside PRG_A) is refused under every dialect: `PROGRAM PRG_A cannot call itself` (it used to
pass `--check` and fail in g++).

Inside PRG_A itself (its body, methods and actions) `PRG_A.x` is the program's own member `x`, also in a
method that declares a local `x`: the plain `x` there is the local, `PRG_A.x` the member. A name the
program does not declare is `PROGRAM PRG_A has no variable 'ZZ'`.

Because the program has one instance, once it is reached by name a variable of its type
(`VAR p : PRG_A; END_VAR`) and a second CONFIGURATION instance of it are refused:
`PROGRAM PRG_A has one instance, reached by name from other POUs; ...`. A program nobody reaches keeps
both, and its generated C++ is unchanged.

In the C++, a reached program gets one header object, `inline Program_PRG_A __program_PRG_A;` (its
VAR_EXTERNAL globals as arguments), after its class. Being an inline header object, it is initialised before
any later static of every translation unit that includes the header, and its address is a constant. The
configuration holds it by reference (`Program_PRG_A& PA;`), so the task runs the same instance; the debug
table addresses `__program_PRG_A`, the REPL harness binds `prog_PRG_A` to it, and a test's variable of the
type binds to it (so its state carries from one test to the next, as globals do). A program run by a task and also called by name is the same instance, so its
body runs once more per cycle for each call: that is what the call asks for. Calls from a POU of another task
are not synchronised with the task that runs the program.

Pragmas `{...}` (IEC 61131-3 Ed. 3, 6.2) are not a feature: every profile, `iec-3` included, accepts them
wherever whitespace may appear and skips them with a `Pragma ignored: {...}` warning at the pragma's line
and column (listed by `--check --json`, exit 0). Their contents are not interpreted, apart from
`{external ...}` and, under `conditional_pragmas`, the conditional ones. Without that feature
conditional-compilation pragmas (`{IF ...}`, `{ELSIF ...}`, `{ELSE}`, `{END_IF}`, `{define ...}`,
`{undefine ...}`, any case) are an error, `Conditional compilation pragmas are not supported: {...}; they
need the feature conditional_pragmas`, because skipping them would compile every branch. `compile()`,
`analyze()`, the CLI, `parse()` and `parseTestFile()` all give that text (`parse()`
and `parseTestFile()` without options under the default dialect); only the raw lexer entry points
`tokenize()` and `tokenizeTest()` report the bare `Conditional compilation pragmas are not supported: {...}`.
A pragma ends at the first `}`; an unclosed `{` is the error `Unterminated pragma: '{' has no closing '}'`.

`{attribute 'implicit-parameter' := '<value>'}` marks a FUNCTION input that common vendor toolchains fill at
each call (`pouname`, `position`, `instance-path`). This compiler skips it like any other pragma, so the
input is an ordinary one: a call must pass it unless it has an initial value. When such an input is
missing, in every dialect, the error names the attribute: `'LOG' is missing required input: POUNAME; this
compiler does not fill {attribute 'implicit-parameter'} inputs (POUNAME): pass it or give it an initial
value`. The attribute belongs to the first declaration after it in its `VAR_INPUT` block; other pragmas
and comments may stand between them, and an input with no attribute of its own never gets the hint. An
attribute written after a declaration on the line where that declaration ends (`a : INT; {attribute ...}`)
belongs to neither declaration.

## Conditional pragmas

Conditional compilation is a CODESYS / vendor-toolchain extension; IEC 61131-3 has no conditional
compilation. `conditional_pragmas` is in neither the default set nor `iec-3`: a vendor profile lists it,
or `--feature +conditional_pragmas` turns it on. `--strict` changes no feature, so `--strict` alone refuses
these pragmas and `--strict` with a profile that lists the feature accepts them.

```
PROGRAM Main
VAR
{IF defined(SIM)}
  x : INT := 1;
{ELSIF hasvalue(MODE, 'fast')}
  x : INT := 2;
{ELSE}
  x : INT := 3;
{END_IF}
END_VAR
...
END_PROGRAM
```

```bash
strucpp main.st -o main.cpp --dialect-file vendor.json -D SIM
strucpp main.st -o main.cpp --feature +conditional_pragmas -D MODE=fast
```

- **Directives.** `{IF <cond>}`, `{ELSIF <cond>}`, `{ELSE}` and `{END_IF}`, any case, nestable, anywhere
  whitespace may appear: in declaration sections, in bodies, between POUs. The first branch whose condition
  holds is compiled; the others are not. A directive inside a comment, a string or `{external ...}` is not
  a directive.
- **Conditions.** `or := and (OR and)*`, `and := not (AND not)*`, `not := NOT not | primary`,
  `primary := '(' or ')' | call`. Keywords and operator names are case-insensitive; whitespace may
  separate an operator from its `(` (`defined (SIM)`, `hasvalue (MODE, '1')`).

  | Operator | True when |
  | --- | --- |
  | `defined(NAME)` | `NAME` is a project define, a define of this file or a source define in effect |
  | `project_defined(NAME)` | `NAME` is a project define (`-D`, `--pragma-define`, `pragmaDefines`); a file define and a source `{define}` do not count |
  | `hasvalue(NAME, 'text')` | `NAME` is defined and its value is exactly `text` (single quotes); a bare define has the value `''` |

- **Define names are case-sensitive**, unlike ST identifiers: `-D Sim` makes `defined(Sim)` true and
  `defined(SIM)` false. Directive keywords and operator names are not.
- **Project defines.** `-D NAME` (or `-DNAME`, `--define NAME`) defines `NAME` with the value `''`;
  `-D NAME=VALUE` defines it with the value `VALUE`, and an integer `VALUE` is also a global constant, as
  before (that constant is an ST identifier, so it is case-insensitive). A name must be an identifier.
  `--pragma-define NAME[=VALUE]` defines a name for the pragmas only: whatever `VALUE` is, it is never a
  global constant, so `--pragma-define LEVEL=3` and a `VAR_GLOBAL CONSTANT LEVEL` both compile.
  Through the library API the defines are `pragmaDefines`, a name → string map, kept separate from
  `globalConstants`: a library's or the caller's global constants never make a name `defined()`.
- **File defines.** As a vendor toolchain lets one object carry its own compiler defines,
  `--file-define <file>=NAME[=VALUE]` (repeatable; `<file>` names an input file, matched as
  `--global-list` matches one) defines `NAME` in that file only, on top of the project defines. Through the
  API they are `filePragmaDefines` (the primary source) and `additionalSources[].pragmaDefines`. Inside the
  file, `defined()` and `hasvalue()` see them; `project_defined()` does not. On the same name, a source
  `{define}` wins over a file define, and a file define over a project define (for `hasvalue`). A file
  define is never a global constant. `--file-define` is refused with `--compile-lib` and `--compile-libs`,
  and `.stlib` archives record only the project defines (`pragmaDefines`), not file defines.
- **Source defines.** `{define NAME}` defines `NAME` with the value `''`; `{define NAME 'text'}` with the
  value `text` (single quotes, no escapes). A source define is in effect from its directive to the end of
  that file, or until `{undefine NAME}`; it never reaches another file. A later `{define}` of the same name
  replaces the value. A `{define}` or `{undefine}` in an inactive branch has no effect. `{undefine NAME}`
  removes only a source define: it cannot remove a project define, and has no effect (and no diagnostic)
  on one or on an unknown name. While a source define is in effect, `hasvalue` reads its value even if a
  project define has the same name. Conditions are evaluated in textual order with the source defines in
  effect at that point. Malformed directives are errors at the offending character:
  `Malformed {define}: expected a name` (also `{undefine}`),
  `Malformed {define}: expected a quoted value or '}'`, `Malformed {define}: unterminated string`, and
  `Malformed {define}: expected '}'` for extra text (also `{undefine}`).
- **Refused operators.** `defined(variable:x)`, `defined(type:T)`, `defined(pou:P)`, `hasattribute`,
  `hastype`, `hasconstantvalue` and `hasconstanttype` are errors, `Conditional pragma operator '<op>' is not
  supported`, at the operator. Their answer depends on the symbols a compile sees, which differ between the
  CLI and the library compiler. Any other name is `unknown operator '<x>' in a
  conditional pragma`; a syntax error is `Malformed conditional pragma expression: expected ...` at the
  offending character.
- **Structure errors**, each at its directive: `{END_IF} without a matching {IF}`, `{ELSIF} without a
  matching {IF}`, `{ELSE} without a matching {IF}`, `{ELSIF} after {ELSE}`, `second {ELSE} in one {IF}`,
  and `{IF} has no matching {END_IF}` at the `{IF}` (the block is then closed at the end of the file).
- **Every condition and every `{define}`/`{undefine}` is checked**, inactive branches included, so the
  errors do not depend on the defines. Conditions are only evaluated to choose a branch.
- **Line-preserving.** Every directive and every inactive branch is replaced by spaces, line breaks kept
  (`\r\n`, `\n` and `\r`), before anything else reads the file (IL included). The pass itself moves no
  line or column, so diagnostics, `#line` directives and debug positions keep the ones they would have
  without it. That is the original position everywhere except in and after IL bodies, whose transpilation
  does not yet keep lines (a known limit, with or without pragmas). In `--check --json` a body's
  `bodyLine` counts from its leading directive and inactive lines, so it is the same whatever the defines.
- **Strings across lines.** A string literal holding a raw line break that starts with a directive (an
  unbalanced quote in an inactive branch, typically) is the error `Conditional pragma directive inside a
  string literal that spans lines` at that directive, instead of silently swallowing it.
- **Inactive code is not checked.** It is not lexed, parsed or analysed, so it may hold code that does not
  compile; its `{attribute ...}` pragmas give no warning and its `{external ...}` blocks are dropped.
- **Limits.** A pragma ends at the first `}`, so a `hasvalue` text cannot contain `}`; strings take no
  escapes.
- **Test files.** `parseTestFile(source, fileName, options)` takes the dialect fields and `pragmaDefines`
  (a bad map throws a `TypeError`, as in `compile()`); without `options` it uses the default dialect and so
  refuses conditional pragmas. `--test` passes the dialect flags and `-D`.
- **Libraries.** `compileStlib` takes `pragmaDefines`. When the dialect has `conditional_pragmas`, the
  archive records `pragmaDefines` (empty when no define was given); otherwise it has no such key. A reader of
  the archive's sources resolves them the same way: `--decompile-lib` prints the recorded defines as `-D`
  flags. `resolveConditionalPragmas(source, pragmaDefines)` is exported for other tools that show such
  sources.
- **Confirmed behaviour.** Case-sensitive define names, single-quoted `hasvalue` values, the scope of
  `{define}`/`{undefine}` and the rule that `{undefine}` cannot remove a project define match common
  vendor toolchains. `project_defined` testing the project defines only is from the CODESYS documentation
  (V3.5 SP20 and later); it is accepted for CODESYS code.
- **Not verified against the vendor toolchains** (inferences): a source `{define}` shadowing the value of a
  project define of the same name for `hasvalue`; a `hasvalue` text compared exactly, with no escapes.
- **Follow-up.** The symbol operators above stay refused until a compile can answer them the same way in
  every entry point.

## Vendor operators

Common vendor toolchains add operators that IEC 61131-3 Ed. 3 does not have. Each is built in under its
feature, with the feature off its name means what it meant before, and a FUNCTION, method, POU or variable
of the same name always wins: a call reaches the operator only where nothing in scope declares the name.

| Operator          | Feature            | Result  | Meaning                                                                   |
| ----------------- | ------------------ | ------- | ------------------------------------------------------------------------- |
| `__ISVALIDREF(r)` | `reference_to`     | `BOOL`  | TRUE when the REFERENCE TO `r` is bound (by `REF=`, or by the call that passes it as an input) |
| `XSIZEOF(x)`      | `vendor_operators` | `ULINT` | the size of `x` in bytes, the value `SIZEOF(x)` gives                     |
| `__QUERYINTERFACE(a, b)` | `query_interface` | `BOOL` | binds `b` to the instance behind `a` when it implements the destination interface |
| `__QUERYPOINTER(a, p)` | `query_pointer` | `BOOL` | binds `p` to the instance behind `a` |

- `__ISVALIDREF` is on wherever `REFERENCE TO` is, so also with no dialect flag. Its one argument is a
  variable, member (`s.r`, `THIS.r`, `THIS^.r`) or VAR_INPUT declared `REFERENCE TO`; anything else is
  `__ISVALIDREF needs a REFERENCE TO variable; 'X' is declared INT`. Reading it never raises the null-reference fault. In C++ it is `!r.is_null()`.
- `XSIZEOF` is the pointer-sized form of `SIZEOF`: its type is the unsigned integer of the target's address
  width, which on the 64-bit target this compiler generates for is `ULINT`. So `n : UDINT := XSIZEOF(x)`
  is a narrowing (an error under `--strict`), as on a 64-bit PLC.
- Both work in a body and in an initial value, a top-level or CONFIGURATION `VAR_GLOBAL`'s included. Not
  yet in a STRUCT member's default, where no call is supported.
- Either operator takes exactly one positional argument: `XSIZEOF takes one argument, got 2`, `XSIZEOF
  takes its argument without a name`.
- `__POUNAME`, `__POSITION` and `BITADR` are also under `vendor_operators`, see
  [below](#pou-name-position-and-bit-address-operators); `INDEXOF` is refused in every dialect.

## type_colon_optional and conditional_return

Two spellings of common vendor toolchains, each in neither the default set nor `iec-3`:

```
TYPE
  ST_A STRUCT a : INT; END_STRUCT     (* type_colon_optional; IEC: ST_A : STRUCT *)
END_TYPE
FUNCTION F : INT
VAR_INPUT x : INT; END_VAR
F := 1;
RETURN (x > 5);                       (* conditional_return; IEC: IF x > 5 THEN RETURN; END_IF; *)
F := 2;
END_FUNCTION
```

- `type_colon_optional` drops the `:` only before `STRUCT`; every other type form (`TYPE X : INT;`, an
  enumeration, an ARRAY, a UNION) still needs it, and its absence is the parse error it was. The type is
  the same as with the colon, and so is the generated C++.
- `conditional_return` takes a parenthesised condition after `RETURN`, in any POU body, method, action
  or property accessor. It means `IF cond THEN RETURN; END_IF;`: the condition is checked as an IF
  condition (`Condition must be a boolean or bit type, got INT`), and the C++ is that of the IF form.
  `RETURN x;` without parentheses stays a parse error, and so does an expression that only starts with a
  parenthesis (`RETURN (a) OR b;`): the condition is the one parenthesised expression.
- In a `--test` file, `RETURN (cond);` follows the dialect flags of the run, as conditional pragmas do: it is
  refused without the feature, and with it a TEST ends there (passing) when `cond` holds.

## Generic inputs

TwinCAT and CODESYS let a user FUNCTION, FUNCTION_BLOCK or METHOD declare an input of a generic type, `ANY`
or `ANY_<type>`. This compiler accepts `ANY`, `ANY_ELEMENTARY`, `ANY_MAGNITUDE`, `ANY_NUM`, `ANY_REAL`,
`ANY_INT`, `ANY_BIT`, `ANY_STRING` and `ANY_DATE` (the classes the standard functions use) as the type of a
`VAR_INPUT` of a FUNCTION, a FUNCTION_BLOCK or a METHOD (of a block, a PROGRAM or an INTERFACE), in the
sources and in a library. It needs the feature `generic_inputs`, which the default set and the TwinCAT profile
have. Without it the input is refused (`Generic input 'ANY' in VAR_INPUT 'v' of FUNCTION 'F' needs the feature
generic_inputs`), under the built-in `iec-3` with a message of its own (see
[Rules of the iec-3 profile itself](#rules-of-the-iec-3-profile-itself)).

```iecst
FUNCTION F_Size : DINT
VAR_INPUT v : ANY_NUM; END_VAR
VAR pi : POINTER TO INT; END_VAR
IF v.typeclass = __SYSTEM.TYPE_CLASS.TYPE_INT THEN
  pi := v.pvalue;
  F_Size := pi^;
END_IF;
END_FUNCTION
```

- In the body the input is the descriptor `__SYSTEM.AnyType`: `pvalue : POINTER TO BYTE` (the argument's
  address), `diSize : DINT` (its size in bytes, as `SIZEOF` gives it: `n + 1` for a `STRING(n)`) and
  `typeclass : __SYSTEM.TYPE_CLASS` (the argument's type, as TwinCAT exports the fields). `pvalue` may be
  stored into a `POINTER TO` of any type (`ps := v.pvalue` with `ps : POINTER TO STRING`). A write through
  it changes the argument.
- `__SYSTEM.TYPE_CLASS` is a DWORD enumeration, written qualified (`__SYSTEM.TYPE_CLASS.TYPE_INT`) only: a
  bare `TYPE_INT` is not its value, so a value or variable of the sources of that name keeps it. A `--test`
  file writes the type and its values the same way (`__SYSTEM.TYPE_CLASS.TYPE_INT`, `__SYSTEM.TYPE_CLASS#TYPE_INT`)
  when the sources have an ANY input. It has
  CODESYS's values: `TYPE_BOOL` 0, `TYPE_BIT` 1, `TYPE_BYTE` 2, `TYPE_WORD` 3, `TYPE_DWORD` 4, `TYPE_LWORD`
  5, `TYPE_SINT` 6, `TYPE_INT` 7, `TYPE_DINT` 8, `TYPE_LINT` 9, `TYPE_USINT` 10, `TYPE_UINT` 11,
  `TYPE_UDINT` 12, `TYPE_ULINT` 13, `TYPE_REAL` 14, `TYPE_LREAL` 15, `TYPE_STRING` 16, `TYPE_WSTRING` 17,
  `TYPE_TIME` 18, `TYPE_DATE` 19, `TYPE_DATEANDTIME` 20, `TYPE_TIMEOFDAY` 21, then `TYPE_POINTER` 22 to
  `TYPE_BITCONST` 38 in CODESYS's order (`TYPE_LTIME` is 37), `TYPE_UXINT` 39, `TYPE_XWORD` 40,
  `TYPE_XINT` 41, `TYPE_XSTRING` 42, `TYPE_VARLENARRAY` 43, `TYPE_ANYSTRING` 44, `TYPE_VECTOR` 45,
  `TYPE_LDATE` 46, `TYPE_LDATEANDTIME` 47, `TYPE_LTIMEOFDAY` 48. An `__XWORD` (`XWORD`, `PVOID`) is
  `TYPE_LWORD`; the other platform types are their 64-bit types.
- A call passes the argument's descriptor, classified from the variable as TwinCAT does: an alias resolves
  to its base, an enumeration is `TYPE_ENUM` (its base size), a subrange `TYPE_SUBRANGE`, a `REFERENCE TO`,
  `REF_TO` or `VAR_IN_OUT` `TYPE_REFERENCE` (the target's size and address), `POINTER TO` `TYPE_POINTER`
  (size 8), a STRUCT, UNION, function block or interface variable `TYPE_USERDEF` (`SIZEOF`), an ARRAY
  `TYPE_ARRAY` (`SIZEOF`), a BIT (`w.3`, a STRUCT's BIT field) `TYPE_BIT` (size 1, `pvalue` at the containing
  byte), and an `ARRAY[*]` `VAR_IN_OUT` view `TYPE_POINTER` (size 8). An element, a member, `p^` and `THIS^`
  have the type of what they reach. An `ANY` input takes any writable variable, also an enumeration, a
  STRUCT, a UNION, an ARRAY, a function block, an interface, a pointer, a reference, a subrange, a BIT,
  `VAR_IN_OUT`, `ARRAY[*]` and `THIS^`. `ANY_INT` and `ANY_NUM` (and so `ANY_MAGNITUDE`) also take an enumeration, a bit string
  (`BYTE`, `WORD`, `DWORD`, `LWORD`, `__XWORD`, `PVOID`) and a BIT, not `BOOL` or a pointer; `ANY_BIT` takes
  a BIT too. The argument must be in the input's class (`Argument 'r' of 'F_Gen' expects ANY_REAL, got INT`);
  a `CHAR` or `WCHAR` has no type class and is refused, directly and through a reference or `VAR_IN_OUT`. A descriptor (an ANY input of the caller) is passed
  on as it is to an `ANY` input, and refused for a narrower one. A `--test` file passes values to generic
  inputs as the sources do.
- Only a variable is passed (a local, an input, a global, a member, an element, a dereference, a bit access),
  as in TwinCAT and CODESYS. A `REFERENCE TO` is described as `TYPE_REFERENCE` at its referent, as `ADR(r)`
  takes it. A CONFIGURATION global is
  passed at its storage, as `ADR(n)` takes it: a write through
  `pvalue` reaches it, and with tasks that may race it warns as `ADR` does (`The address passed to ANY input
  'v' of the shared global 'n': in a build with STRUCPP_THREADED, accesses through the result are not
  serialized by the global's lock, ...`). A constant, an expression, a call result, `ADR(x)` or `NULL`
  (`F(42)`, `F(i + 1)`, `F('abc')`, `F(ABS(i))`, `F(ADR(i))`) is an error in every mode (user 2026-12-08):
  `Argument 'v' of 'F_Any' is no variable: an ANY input takes a variable, whose address it passes; a
  constant or an expression is refused, as in TwinCAT`. A PROPERTY (`F(fb.P)`, also through a `REFERENCE TO`
  or a pointer, of a FUNCTION's result, of a library FB, and one a block inherits from a library FB named
  bare, which inside the block hides a global of its name), read through its getter, is no variable either.
- A named constant is refused in every mode, since the callee can write through `pvalue`: a `VAR CONSTANT`,
  a `VAR_GLOBAL CONSTANT` (also through a `VAR_EXTERNAL CONSTANT`; one without CONSTANT is refused itself), a library's constant
  and an enumeration value (`Argument 'v' of 'F_Any' is the constant 'kc': an ANY input passes the address of a variable,
  through which the callee can write; a constant is refused`).
- The FUNCTION's or METHOD's own result variable is passed with its declared type (`F(F_Self)` inside
  `FUNCTION F_Self : REAL` is `TYPE_REAL`), also through a member, an element or a dereference (`F(F_S.a)`,
  `F(F_P^)`); a pointer result itself is `TYPE_POINTER` and an ARRAY result `TYPE_ARRAY`. An argument whose type is not known is an
  error, never a descriptor of no class. It is left out only beside another error at the same place
  (`Undeclared variable 'x'`) or the `Undefined type` error of the declaration its variable's type comes from
  (`x : NoSuch`, `q : POINTER TO NoSuch`).
- Not refused: the target of a pointer to a constant (`p := ADR(kc); F(p^)`), since `ADR` of a constant is
  accepted.
- A FUNCTION_BLOCK's input is the same descriptor, held in the instance like any other input: a call
  (`fb(v := x)`, by name or position, also of an array element, through a pointer or a member, and of a
  derived block that inherits the input) or a store (`fb.v := x;` before `fb();`) sets it to the descriptor
  of `x`, and it stays as set until the next call or store sets it. It points at the caller's variable, as in
  TwinCAT: read after that variable is gone (a METHOD's or FUNCTION's local, a VAR_TEMP), it reads freed
  memory. There is no run-time check. Before the first call it is all zero (`pvalue` 0). A METHOD's input
  (`fb.M(a := x)`, `itf.M(x)`, `THIS^.M(...)`, `SUPER^.M(...)`) is the descriptor for that call only. The
  argument rules are the FUNCTION's, at a call and at a store alike (`Argument 'k' of 'fi' expects ANY_INT,
  got LREAL`). A generic input cannot be given in an instance's initial value (`fb : FB_A := (v := i)`:
  `VAR_INPUT 'v' of 'FB_A' is of generic type 'ANY': it cannot be given in an initial value; assign it or
  pass it at a call`).
- A generic input has no initial value, of a FUNCTION too (`VAR_INPUT 'v' of FUNCTION 'F' of generic type
  'ANY' cannot have an initial value: it takes the address of a variable at the call`).
- A generic type anywhere else is refused (`Generic type 'ANY' is not supported for VAR_OUTPUT 'o' of
  FUNCTION 'F_O': only a VAR_INPUT takes ANY or ANY_<type>`): a VAR_OUTPUT or VAR_IN_OUT (of a
  FUNCTION_BLOCK or METHOD too), a local, a FUNCTION's or METHOD's result, a `POINTER TO ANY`, a STRUCT
  field, a global, and a PROGRAM's own input (its METHODs' inputs are accepted). A TYPE named like a generic
  type wins.
- A library records the input (a FUNCTION's, a FUNCTION_BLOCK's, a METHOD's or an INTERFACE METHOD's) with
  its generic type and `anyInput`, and its archive is `formatVersion` 3, which an older compiler refuses; a
  program calls it as it calls one of the sources, under `iec-3` too (as a standard function's generic
  input), and a block of the program may extend the library's block. The two `__SYSTEM` types are declared by the runtime
  (`iec_any.hpp`), not by the program or the library.
- Not checked: whether a FUNCTION_BLOCK's descriptor outlives the variable it points at.

## Platform types

Common vendor toolchains have integer types whose width is the target's address width, 32 or 64 bits.
This compiler generates C++ for a 64-bit target, so under `platform_types` each is its 64-bit type:

| Type                | Is        | Notes                                                                       |
| ------------------- | --------- | --------------------------------------------------------------------------- |
| `__XINT`, `XINT`    | `LINT`    |                                                                             |
| `__UXINT`, `UXINT`  | `ULINT`   |                                                                             |
| `XWORD`             | `__XWORD` | the address-width bit string `ADR` returns; 64 bits on the 64-bit target    |
| `PVOID`             | `__XWORD` | an untyped address: `pv := ADR(x)` and `pd := pv` (a `POINTER TO`) work     |

- The name is replaced by its type wherever a type is written (a variable, a STRUCT field, an ARRAY
  element, a POINTER TO target, an alias, a FUNCTION result, an input), before analysis. So messages, hover
  and the generated C++ show the 64-bit type (`Implicit narrowing conversion from LINT to DINT`), and the
  C++ is that of the 64-bit spelling. A 32-bit target is not supported: there these types would be
  `DINT`, `UDINT` and `DWORD`.
- An address (`ADR(x)`, `REF(x)`, `ADR(x) + n`) as an operand of `MAX`, `MIN`, `LIMIT`, `SEL`, `MUX`,
  `SHL`, `SHR`, `ROL`, `ROR`, the function forms `AND`, `OR`, `XOR`, `NOT`, `ADD`, `SUB`, `MUL`, `DIV`, `MOD`,
  `EQ`, `NE`, `GT`, `GE`, `LT`, `LE`, or a `TO_*` conversion is its integer value (`MAX(ADR(x), 0)`,
  `AND(ADR(x), 16#FF)`, `TO_UDINT(ADR(x))`), and a `TO_*` conversion of a `POINTER TO` or `REF_TO` variable
  converts its address. A selection of addresses only (`p := SEL(c, ADR(x), ADR(y))`) is still an address.
  Passed to a POINTER TO or REF_TO input (`F(SEL(c, ADR(x), ADR(y)))`), no integer other than 0 may be
  selected beside them. A POINTER TO input takes an ADR of any type, as `F(ADR(i))` does; into a REF_TO
  input or target, every ADR must be of its target type.
- A TYPE, FUNCTION_BLOCK, PROGRAM or INTERFACE of the same name, in the sources or in a library, wins and
  the name means that declaration in every dialect. A variable named `xint` is unaffected.
- With the feature off, each use is refused at the type, instead of `Undefined type`.
- In a `--test` file the platform types follow the dialect flags of the run (as conditional pragmas do): they
  are lowered with the feature, and a TYPE, FUNCTION_BLOCK or PROGRAM of the same name in the sources wins.
- Not supported: typed literals (`XINT#5`) and conversion functions named after these types
  (`XINT_TO_INT`, `TO_UXINT`). Use the 64-bit names (`LINT#5`, `LINT_TO_INT`).
## POU name, position and bit address operators

Under `vendor_operators` three operators of common vendor toolchains are constants, replaced by a literal
before analysis. Their exact results are **this compiler's rules**:

| Operator       | Result  | Value                                                                                   |
| -------------- | ------- | --------------------------------------------------------------------------------------- |
| `__POUNAME()`  | STRING  | the name of the enclosing POU, spelled as declared                                      |
| `__POSITION()` | STRING  | `'Line N, Column C (Impl)'` in a body, `'Line N (Decl)'` in a declaration               |
| `BITADR(x)`    | DWORD   | the area of the located variable `x` in the top nibble, then its bit address           |

- `__POUNAME()` gives `Main` in PROGRAM Main and its declarations, `F` in FUNCTION F, `FB_A` in
  FUNCTION_BLOCK FB_A, `FB_A.M` in its METHOD M, `FB_A.P` in either accessor of its PROPERTY P, and
  `Main.A` in ACTION A of Main (written inside the POU or as `ACTION Main.A`). In a STRUCT member's
  initial value it is the TYPE's name, in a top-level `VAR_GLOBAL` the name of its global variable
  list (the file's stem unless one is given, see `named_global_lists`), in a CONFIGURATION's globals the
  configuration's name. A call left anywhere else is `__POUNAME has no value here`.
- `__POSITION()` numbers lines and columns from 1 in the `.st` file that holds the call, at the call's first
  character. It is `(Decl)` with the line only in a declaration (an initial value), `(Impl)` with line and
  column in a body. Conditional pragmas keep lines and columns, so the position is the one written; in an IL
  body, whose transpilation does not keep lines, it is not.
- `BITADR(x)` takes a variable declared `AT %I...`, `%Q...` or `%M...` (a local, a global or a
  `VAR_EXTERNAL` of a located global), by name. The top nibble is `16#8` for I, `16#C` for Q and `16#4`
  for M; the rest is the bit address `byte * 8 + bit`, with the address's number taken as a byte offset
  for every size (byte addressing): `%IX2.3` gives `16#80000013`, `%QW4` gives `16#C0000020`, `%MB7`
  gives `16#40000038`. The value only describes the address: this compiler's I/O image keeps one array
  per size, so `%QW4` there is the fifth word, not bytes 4 and 5. Anything else is an error: `BITADR needs a
  located variable (declared AT %I, %Q or %M); 'X' is not one` (or `write it by name` for a member or
  element), `BITADR takes one argument, got 2`, `BITADR takes its argument without a name`, and an address with a bit above 7 or past `16#0FFFFFFF`.
- `__POUNAME` and `__POSITION` take no argument: `__POUNAME takes no argument`.
- An operator gives a value, so a call written as a statement is an error: `__POSITION gives a value: use
  it in an expression, not as a statement`.
- The spelling `__POUNAME()` gives is the name token as written in the source (comments, nested ones too,
  and string literals are skipped).
- With the feature off each call is refused naming the feature (in an ARRAY bound, as a bound that is not a
  constant). A FUNCTION, POU, INTERFACE, TYPE or global variable of the operator's name, in the sources or a library, wins in every dialect and in every POU, and
  the call reaches it. A local variable, method or action of that name wins only where it is in scope: in its
  POU (an FB's variables, methods and actions, also an `ACTION FB_A.X` written outside it, in the FBs that
  extend it, the base a library FB too), in its accessor (a GET's local only in that GET), or in its test
  (SETUP's in every test). A STRUCT or enumeration member of that name does not shadow the operator.
- In a `--test` file the operators follow the dialect flags of the run: `__POSITION()` is lowered there too
  (its position in the test file), unless the sources or the test declare its name, while `__POUNAME()`
  and `BITADR` have no value there (`__POUNAME is not supported in a test file`).
- `INDEXOF` is refused in every dialect: `INDEXOF is not supported: use ADR(x) for the address of a
  variable or instance`, unless something of that name is declared.
- In a unit with inline C++ (`{external ...}`), a call left to an operator name is not refused, with the
  feature off or for `INDEXOF`, as for any undeclared call: the inline code may declare the name.

## Strict enumerations

`no_negated_outputs` refuses a form of IEC 61131-3: `f(NOT q => x)` stores the complement of the output `q` in `x`, and TwinCAT
has no such call. The TwinCAT set has the feature; the default set and `iec-3` take the call.

<a id="bit_conversions_by_value"></a>
`bit_conversions_by_value` refuses nothing: it changes four conversions. IEC 61131-3 Table 24 defines `REAL_TO_DWORD`,
`DWORD_TO_REAL`, `LREAL_TO_LWORD` and `LWORD_TO_LREAL` as a copy of the bits, TwinCAT converts the value:

| Call | with the feature | without it (`iec-3`) |
| ---- | ---------------- | -------------------- |
| `REAL_TO_DWORD(1.0)`, `TO_DWORD(r)` of a REAL 1.0 | 1 | 16#3F800000 |
| `DWORD_TO_REAL(16#3F800000)`, `TO_REAL(d)` of that DWORD | 1065353216.0 | 1.0 |
| `LREAL_TO_LWORD(1.0)` | 1 | 16#3FF0000000000000 |

The argument of a typed name first becomes the type it names. An overloaded name copies the bits where its argument has the type
of the table: `TO_DWORD` of an LREAL and `TO_LWORD` of a REAL convert the value in every set. An untyped REAL constant counts as
that type (`TO_LWORD(1.0)` is `LREAL_TO_LWORD(1.0)`), an untyped integer does not: `TO_REAL(16#3F800000)` is 1065353216.0. The other
pairs, `REAL_TO_WORD` say, convert the value in every set. A library keeps the conversions of the set it was compiled with, the
defaults of its inputs and types and its constants included. The default set and the TwinCAT set have the feature.

<a id="no_first_falling_edge"></a>
`no_first_falling_edge` refuses nothing: it settles the first call of the falling edge detector. In IEC 61131-3 the `M` of
`F_TRIG` starts at FALSE, so a first call with `CLK` FALSE counts as a falling edge and sets `Q`. In TwinCAT `M` starts at TRUE
and that call sees none. An `F_EDGE` input goes by the same rule. A first call with TRUE sees no edge either way, nor does
`R_TRIG` with FALSE. A block of the sources or of another library named `F_TRIG` stays as declared, and a library keeps the
form it was compiled with. The default set and the TwinCAT set have the feature.

`no_positional_block_arguments` refuses another one: `fb(4)`, the arguments of a block instance without their names, which
IEC 61131-3 allows and TwinCAT does not (C0044). The error names the input: `An argument of the FUNCTION_BLOCK 'B' without a
name is refused by the feature no_positional_block_arguments; name its input 'i'`. A `FUNCTION` and a `METHOD` take both forms.
The TwinCAT set has the feature; the default set and `iec-3` take the call.

`plain_en_eno` changes what a call does. In IEC 61131-3 a call with `EN` FALSE does not run the body and `ENO` tells whether it
ran, and a POU that declares `EN` or `ENO` itself keeps that meaning. In TwinCAT a declared `EN` or `ENO` is a parameter like
any other: `k(EN := FALSE)` runs the body of `k`, and only the body sets `ENO`. The TwinCAT set has the feature. An `EN` or `ENO`
the POU does not declare keeps the meaning of the standard in every set.

With `property_over_method` a `PROPERTY` may have the name of a `METHOD` its block inherits, as TwinCAT accepts it with warning
C0508. The name then is the `PROPERTY` for the block and those that extend it, so `d.Svc()` is refused; the base's own body still
calls its `METHOD`, and `SUPER^.Svc()` reaches it. Without the feature the `PROPERTY` is an error. Both in
one block are an error in every set. The TwinCAT set has the feature.

With `method_under_property` a `METHOD` or `ACTION` may have the name of a `PROPERTY` its block inherits, with a warning. The name stays the
`PROPERTY`: `x := b.Reset` reads it, and `b.Reset()`, `THIS^.Reset()` and `Reset()` in the block are errors, as in TwinCAT. The
body of the `METHOD` is checked. Only an `INTERFACE` with a `METHOD` of that name that the block or one derived from it implements
reaches it: `i.Reset()` runs it. It must then be `PUBLIC` and have the same parameters and result, and so must one that
declares it again in a derived block. Without the feature it is an error. The TwinCAT set has the feature.

`no_new_user_type_arrays` refuses `__NEW(T, n)` where `T` is a FUNCTION_BLOCK, STRUCT or UNION, of the sources or
of a library, also by an alias: `__NEW(FB_A, n) creates an array of FUNCTION_BLOCK 'FB_A',
which the feature no_new_user_type_arrays refuses: create each object with a __NEW of its own`. TwinCAT refuses the
same (C0249). `__NEW(FB_A)` and `__NEW(INT, n)` are taken, and so are an enumeration, an alias or a subrange of an elementary
type, and an ARRAY TYPE, also one of blocks or STRUCTs. The TwinCAT set has the feature; without it `n` objects are created.

Under `strict_enumerations`, `{attribute 'strict'}` before a TYPE makes its enumeration strict, as TwinCAT does:

- a variable of it takes values of the enumeration, and constants whose number is one of them (`e := 1`,
  `e := K` with `K : INT := 1`, the value of another enumeration with a warning). Anything else is refused:
  `Cannot store 3 in ES: with {attribute 'strict'} an enumeration takes its own values only`. This holds for
  assignments, initial values, inputs, in/outs, captured outputs and single `CASE` labels. An element of an
  array literal that is no value of it gives a warning only;
- `+`, `-`, `*`, `/` and `MOD` do not take a variable of it (`TO_INT(e) + 1` does); comparisons, `AND`, `OR`,
  `XOR` and `NOT` do, with an integer as result;
- it is read as an integer as any enumeration is. A library records the attribute (manifest `types[].strict`).

`S1 + 1` of two constants is an error in an initial value, as in TwinCAT, and a warning in a body.

## BIT members

Under `bit_type` a STRUCT member may be of type `BIT`: a BOOL value stored in one bit.

```
TYPE ST_Status : STRUCT
  ready : BIT;
  fault : BIT := TRUE;
  busy  : BIT;
  code  : INT;
  done  : BIT;
END_STRUCT END_TYPE
```

- **Packing (this compiler's rule).** Consecutive BIT members fill bytes from the least significant bit, 8
  per byte, then the next byte; a member of another type ends the run and is placed at its normal
  alignment; the bytes holding BIT members have alignment 1, and a run's unused bits are 0. Above,
  `ready`, `fault` and `busy` are bits 0..2 of byte 0, `code` is at offset 2 and `done` is bit 0 of byte
  4, so `SIZEOF(s)` of a variable `s : ST_Status` is 6. The documentation of common vendor toolchains
  states that a BIT takes one bit and that consecutive BIT members are grouped into bytes; it does not
  state the bit order, where a non-BIT member starts or the alignment, so those parts are inferred, not
  verified.
- A BIT member reads and writes as a BOOL: assignment, comparison (also of two such STRUCTs, member by
  member), structure initializers and initial values, copy of the STRUCT, and passing it as a VAR_INPUT
  or capturing an FB output into it (`fb(q => s.b)`), also through a TYPE alias of the STRUCT, a
  FUNCTION or METHOD result, or an element of an ARRAY OF FB. Reads and writes touch only that bit, and a
  conversion such as `BOOL_TO_STRING(s.b)` gives `'TRUE'` or `'FALSE'`, also over `SEL`, `MUX`, `MAX`, `MIN`,
  `LIMIT` or `MOVE` of BIT members.
- SIZEOF, member offsets, `POINTER TO` overlays, byte access through a pointer and a UNION or `STRUCT
  OVERLAP` holding the STRUCT all see the packed bytes: in `UNION f : ST_F; w : WORD; END_UNION`, `u.f.b`
  is bit 1 of the low byte of `u.w`.
- A BIT has no address of its own, so these are refused at the member: `ADR`, `REF()` and `REF_LINK`
  (`ADR() cannot take the BIT member S.A: a BIT has no address of its own; copy it to a BOOL variable
  first`, naming the member as written, such as `O.ARR[2].A`, `P^.A` or `GVL_A.G.A`; also when the
  STRUCT is reached through a TYPE alias or is a FUNCTION or METHOD result or a PROPERTY value), `REF=`
  binding to it, binding it to a `REFERENCE TO` input or a `VAR_IN_OUT`, and binding it to
  a FUNCTION or METHOD `VAR_OUTPUT` (`=>`), which is passed by reference.
- Under `bit_variables` (TwinCAT profile only) BIT is also the type of a FUNCTION_BLOCK's `VAR`, `VAR_INPUT` and
  `VAR_OUTPUT` (`CONSTANT` and `RETAIN` too) and of a METHOD's or PROPERTY's result, and `TYPE AL_B : BIT; END_TYPE` names
  it. Such a BIT is stored as a BOOL, not packed: `SIZEOF` of the block differs from TwinCAT's. It binds neither to `REF=`,
  `REF()`, a `REFERENCE TO` input nor a `VAR_IN_OUT`; `ADR` of it is the address of its byte, with a warning. TwinCAT
  accepts BIT in the same places (C0203 and C0204 elsewhere). Without the feature it is `BIT as a FUNCTION_BLOCK variable
  needs the feature bit_variables`.
- A UNION's BIT member takes a whole byte at the start of the UNION, as a BOOL does and as TwinCAT lays it
  out (`UNION b : BIT; n : BYTE; END_UNION`: `b` reads `n`).
- Otherwise BIT is accepted only as the type of a STRUCT member: a variable, an ARRAY OF BIT, a
  `POINTER TO BIT` or a `STRUCT OVERLAP` member (whose members share one storage)
  is `BIT is allowed only as the type of a STRUCT or UNION member` (with `bit_variables` the message names its places too). With the feature off a BIT member is
  `BIT as a STRUCT member needs the feature bit_type`; BIT elsewhere, a UNION or `STRUCT OVERLAP` member
  included, stays an undefined type (`Undefined type 'BIT' in PROGRAM 'MAIN'`, `... in FUNCTION_BLOCK
  'FB_A'`, `... in UNION 'ST_O'`). A TYPE or POU named `BIT` wins in every dialect.
- The debugger and forcing address one bit: a BIT leaf of the debug map has `"type": "BIT"` and `"bit": n`
  and forcing it writes only that bit (see [RUNTIME.md](RUNTIME.md#bit-leaves-feature-bit_type)).
  Under `STRUCPP_THREADED` a BIT of a CONFIGURATION global is written under the global's lock, as its
  other members are.
- A library exports a STRUCT with BIT members (manifest `types[].fields[].bit`), and a consumer uses it like its
  own: members, initializers, EXTENDS, a UNION over it and the debugger.

## Differing signatures

IEC 61131-3 has a block provide an INTERFACE's members, and redeclare its base block's, with the same types.
TwinCAT does not compare all of them. With `differing_signatures` (TwinCAT profile only):

- A PROPERTY may have another type than the INTERFACE's, and a METHOD inherited from a base block other types
  of its `VAR_INPUT`s, when the values convert: integers and bit strings, REAL and LREAL, STRINGs or WSTRINGs of
  other lengths, but no subrange. A call through the INTERFACE converts them, cutting off what the narrower type cannot hold.
  The block's own METHOD must still match (TwinCAT: C0539), as must the result types and the types of `VAR_OUTPUT` and
  `VAR_IN_OUT`; TwinCAT accepts those of an inherited METHOD, this compiler does not.
- An inherited METHOD may have further inputs and outputs, with a warning for each: a call through the INTERFACE passes
  an input's initial value, or its type's default, and drops an output's value. One with fewer parameters than the INTERFACE's is an error.
- An alias and the type it stands for are one type in a METHOD's `VAR_INPUT`s, `VAR_OUTPUT`s and result: `METHOD M : HR` with
  `TYPE HR : DINT; END_TYPE` provides an INTERFACE's `METHOD M : DINT`. The same holds for a TYPE that names a pointer, an
  ARRAY or a subrange, and for the ABSTRACT METHOD of a base block. In a `VAR_IN_OUT` they are two types, as in TwinCAT.
- A METHOD or PROPERTY may be redeclared in a derived block with another result type, with a warning: a call
  through the base block runs the base's, where TwinCAT runs the derived one. Without the feature it is an error.

## Redeclared actions

IEC 61131-3 gives a FUNCTION_BLOCK's ACTION no inheritance rules. With `action_override` (TwinCAT profile only):

- A derived block may declare an ACTION with the name of a base block's ACTION or METHOD, and a METHOD with the name of
  a base block's ACTION. The METHOD must have no result and no parameters.
- It overrides the base block's as a METHOD does: the base block's own code, and a call through a variable of the base
  type, runs the derived one, and `SUPER^.Name()` the base block's. TwinCAT accepts all these forms; that it also
  dispatches them this way is an assumption, as its documentation describes this for METHODs only.
- Without the feature each is an error: `ACTION Reset of FB_Base cannot be overridden by an ACTION of FB_Derived`.

## Static variables

With `var_stat` (TwinCAT profile only) `VAR_STAT` declares variables that keep their value between calls and are
one for all instances: in a FUNCTION, a FUNCTION_BLOCK (one for all its instances and derived blocks), a METHOD or
a property accessor.

- The initial value is stored once, at start-up or at the first call, and must be a constant (TwinCAT: C0549);
  `ADR()` of another VAR_STAT variable is one. `VAR_STAT CONSTANT` is accepted, RETAIN and PERSISTENT are not (C0175).
- In a PROGRAM, whose variables are kept anyway, it is an error, as in TwinCAT (C0172).
- An instance whose block has an FB_init runs it once, before the first use.
- The debugger does not list the ones of a FUNCTION or METHOD.

## Strict checks a feature relaxes

`--strict` and the dialect are separate: `--strict` adds checks, and by itself a feature never removes
one. So it refuses, with the feature on too, a bit string as `FOR` control variable (`permissive_for`), an enumeration
beside an integer (`enum_integer_ops`, `enum_as_number`) or another enumeration (`enum_conversions`), and the forms of
`void_call_results`, `action_arguments`, `char_integer_compare`, `fb_input_read` and `constant_addresses`. These features are the exceptions. Each relaxes exactly one `--strict` check when it is on, and
changes nothing without `--strict`:

| Feature                  | `--strict` check it relaxes                                                   |
| ------------------------ | ----------------------------------------------------------------------------- |
| `end_semicolon_optional` | `Missing ';' after END_IF` (also END_CASE, END_FOR, END_WHILE and END_REPEAT) |

Without `--strict` the `;` is optional in every dialect, `iec-3` included, as it was before profiles. With
`--strict`, alone or with `--dialect iec-3`, a missing `;` is an error at the END keyword. A profile that
lists `end_semicolon_optional`, or `--feature end_semicolon_optional`, accepts it under `--strict` too; the
generated C++ is the same as with the `;` written.

`inline_array_result` is in neither the default set nor `iec-3`, and refuses nothing. The IEC grammar
names a type as a FUNCTION's result, so `FUNCTION F : ARRAY[0..2] OF INT` warns with no dialect flag and is
an error under `--dialect iec-3` and `--strict` (`FUNCTION 'F' has an inline ARRAY result type, which IEC
61131-3 does not allow: declare an ARRAY type and return that`); the function builds as a result of an
ARRAY type of those bounds either way. A profile that lists `inline_array_result`, or `--feature
inline_array_result`, accepts it silently in every mode, `--strict` and `--dialect iec-3` included, as
`end_semicolon_optional` does its `;`. An `ARRAY[*]` result stays an error in every dialect.

## Checks

Profiles are input, not trusted code. Every profile read (each `--dialect-file`, and every `*.json` in each
`--dialect-path` folder) is checked when the compiler starts, whether or not it is selected. Each problem
is one line on stderr, `error: <message>`, and exit code 1 (2 under `--check`). The messages, exactly as
printed (`<where>` is `dialect file <path>` for a file, `dialect '<id>'` for a profile object passed
through the API):

- `dialect file <path>: <read error>` (the file cannot be read, e.g. `ENOENT: no such file or directory, open '<path>'`)
- `dialect path <dir>: <read error>` (the folder cannot be listed)
- `dialect file <path>: <JSON parse message>`
- `<where>: a profile must be a JSON object`
- `<where>: key '<k>' is not known` (a top-level key other than `id`, `name`, `extends`, `features`, `libraries`, `semantics`)
- `<where>: 'id' must be a non-empty string`
- `<where>: 'name' must be a string`
- `<where>: 'extends' must be a non-empty string`
- `<where>: 'features' must be an array of strings`
- `<where>: 'libraries' must be an array of library names`
- `<where>: 'libraries' holds names of libraries, not files: '<name>'`
- `<where>: 'semantics' must be an object`
- `<where>: semantics key '<k>' is not known`
- `dialect file <path>: id '<x>' does not match the file name` (`--dialect-path` only)
- `unknown feature '<id>' in <where> (known: <every feature in the table above>)`
- `unknown feature '<id>' in --feature (known: ...)`, and for an empty id (`--feature +`, `--feature -`,
  `--feature ''`): `--feature '<spec>' names no feature: write +id, -id or id (known: ...)`
- `--feature needs a value` (and the same for `--dialect`, `--dialect-file`, `--dialect-path`)
- `unknown dialect '<id>' (known: iec-3, ...)`
- `dialect '<id>': extends '<p>', which is not loaded`
- either of the two above for the id `iec` ends with `; the IEC 61131-3 Ed. 3 profile is 'iec-3'`
- `<where>: the id 'iec' is reserved; the IEC 61131-3 Ed. 3 profile is 'iec-3'`
- `<where>: the id 'default' is reserved for the built-in default feature set`
- `dialect '<id>': extends cycle <a> -> <b> -> <a>`

## Library API

`compile()` and `compileStlib()` take `dialect` (an id or a profile object), `dialectFiles`, `dialectPath`,
`features`, `dialectIO` and `pragmaDefines` (a name → string map for conditional pragmas; a key that is not
an identifier or a value that is not a string throws a `TypeError`; `validatePragmaDefines()` and
`isPragmaDefineName()` are exported with that one rule). `compile()` and `analyze()` also take `globalListName` (and the same key on each
`additionalSources` entry) for `named_global_lists`; a name that is not an identifier throws a `TypeError`. The core never reads files: pass `nodeDialectIO` from `strucpp/node` (or your
own `{readFile, listDir, realPath?, foldCase?}`, where `foldCase: true` treats paths differing only in
case as one file) with `dialectFiles` or `dialectPath`. A bad profile is a compile error
(line 0). `resolveDialect()` and `profilesWithFeature()` are exported for callers that resolve themselves.

## Default string length

Under `string_default_80` a `STRING` or `WSTRING` written without a length is `STRING(80)` or
`WSTRING(80)`, in every place a type is written (a variable, a STRUCT field, an ARRAY element, a FUNCTION
or METHOD result, a parameter, an `ARRAY[*] OF STRING` parameter's element, a PROPERTY, a TYPE alias, a
test file); without the feature it is 254.

- `SIZEOF` of a plain STRING is 81 and of a plain WSTRING 162; a longer value stored is cut at 80.
- The standard string functions (`CONCAT`, `INSERT`, ...) give a result of 254 characters or the longest
  argument's length, as without the feature; only the store cuts it.
- A library compiled with the feature records `stringDefaultLength: 80` in its manifest; one without it
  is read as 254. A library's plain STRING keeps the library's length.
- A plain STRING bound to a library's plain STRING `VAR_IN_OUT` of the other default length is passed by
  copy-in / copy-out, or by reference where the variable is the longer one, with no warning; a length
  written on either side still warns. A plain STRING bound
  to a `REFERENCE TO STRING` of the other length is refused, as for any two lengths.
  The same copy applies to a library FUNCTION's or FUNCTION_BLOCK METHOD's VAR_IN_OUT and VAR_OUTPUT,
  element by element to an `ARRAY OF STRING` one, and to an `ARRAY[*] OF STRING` VAR_IN_OUT of a library
  FUNCTION; a copy back is cut at the variable's length.
- A library's array elements, `ARRAY[*]` parameters and STRUCT fields written as a plain STRING keep the
  library's length too.
- A length written in a library (`STRING(20)`, `STRING(254)`) is recorded in its manifest and kept by a
  program that uses it, whatever either default; an archive built before that reads such a member as the
  library's default length.
- The debugger shows strings of 254 characters only: a plain STRING or WSTRING (80) is left out of the
  debug table with a build warning (`Declare it as STRING(254) to expose it`); an ARRAY of them is left
  out whole, with one warning (`Declare them as STRING(254) to expose them`). A string member of the elements of an ARRAY
  of STRUCT or FUNCTION_BLOCK gets one warning for all elements, its indices written `[*]`
  (`I.ARR[*].NAME`). A string a library declares cannot be redeclared by the program, so its warning
  names the library type instead (`It is declared in the library type FB_X, so it cannot be exposed
  here`).
- A STRING or WSTRING `VAR_IN_OUT` written without a length has the default length (80 with the feature,
  254 without): a variable of that length binds to it by reference. A longer one, `STRING(254)` under the
  feature, does too, with a warning: the parameter is its first 80 characters, and the rest stays as it is
  (TwinCAT binds it without a message; a UNION member and a shared global are copied, to the same effect). A
  shorter one, `STRING(80)` without the feature, is passed by copy-in / copy-out with a warning, the copy
  back cut at the variable's length (TwinCAT refuses it, C0418). This holds for a program's own FUNCTION, FUNCTION_BLOCK, METHOD and
  interface METHOD as for a library's FUNCTION, FUNCTION_BLOCK and METHOD, with the same warning. A
  length written as a constant's name (`STRING(LEN_C)`) compares by the constant's value. A library
  in/out written without a length has the library's default length when its archive records every
  length (`stringLengthsRecorded`); in an older archive it may be of any length, so a library FUNCTION's
  or METHOD's is left unchecked and a FUNCTION_BLOCK's is compared as written, as before. An older
  archive's FUNCTION or METHOD whose C++ prototype gives every parameter's shape and length, and a
  FUNCTION_BLOCK whose C++ class gives every STRING in/out's length, are the exception: the loader reads
  them from it, and their in/outs are then checked and copied as a marked archive's are.
