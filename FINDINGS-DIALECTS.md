# HUNT 12: dialect features

Base: `fix/findings-open-leftovers` (2dd0d1a). The programs of all findings but 23 and 25 were also run on
`fix/cloud-packages` (f0ff862): same results there.

Sets: **i** `--dialect iec-3`, **d** default, **t** `dialects/twincat3.json`. "t -x" is the TwinCAT set with `--feature -x`.
Unless a program says otherwise, its `VAR` block is that of `PROGRAM Main`. Everything below was reproduced; the causes are
read from the code, and the two marked "not traced" are open.

| # | Class | Finding | Sets |
|---|---|---|---|
| 1 | 1 | `trunc_dint` does not reach array and structure initializers: another value than in a body | t |
| 2 | 1 | `unsigned_not` and `signed_negation` do not reach constant folding | d i t |
| 3 | 1 | An inline subrange in a `--test` file does not start at its lower bound | d i t |
| 4 | 2 | `XSIZEOF` and `__ISVALIDREF` in an array or structure initializer or a TYPE default | d t |
| 5 | 2 | `P := NULL;` in the getter of a number PROPERTY | d i t |
| 6 | 2 | Features are not asked for in CONFIGURATION and RESOURCE globals | i, t -x |
| 7 | 2 | `SEL(g, itf, 0)` and `MUX` of an interface and 0 | d t |
| 8 | 2, 4 | Array and structure initializers and array literals skip the access and call checks | d i t |
| 9 | 2, 4 | `=` of a STRUCT and one that extends it | t |
| 10 | 3 | A library with a PROPERTY in an INTERFACE, or `__SYSTEM.IQueryInterface`, breaks every program without the feature | d i |
| 11 | 3 | `trailing_enum_commas` alone does not work: it also asks for `trailing_call_commas` | i + feature |
| 12 | 3 | `global_scope_operator` alone does not reach a hidden global | i + feature |
| 13 | 3 | A trailing comma in an enumeration with its base type first | d t |
| 14 | 3 | `repeated_semicolons` does not cover TYPE declarations | t |
| 15 | 3 | `r : REFERENCE TO INT REF= 0;` | t |
| 16 | 3 | A CASE label `E#B + 1` counts as an enumeration value | d |
| 17 | 3 | `UPPER` and `LOWER` are documented as supported and do not exist | d i t |
| 18 | 3 | Ed. 3 forms refused in every set: `/* */`, a FUNCTION without a result, `R_EDGE`/`F_EDGE` | d i t |
| 19 | 4 | Vendor forms accepted under iec-3 because they have no switch | i |
| 20 | 4 | `XSIZEOF` in an ARRAY bound needs no `vendor_operators` | t -x |
| 21 | 4 | A trailing enumeration comma in a `--test` file is accepted under iec-3 | i |
| 22 | 4 | A constant STRING index outside the string is reported only with `string_byte_index` | d i |
| 23 | 5 | Refusals that do not name their feature | d i |
| 24 | 5 | `Cannot assign E to E` for a FOR over an enumeration | d i |
| 25 | 5 | Registry and documentation texts that do not fit the behaviour | |
| 26 | 2 | `=` of two STRUCTs in the initial value of a global | d t |

## Class 1: wrong value

### 1. `trunc_dint` does not reach initializers

```iecst
TYPE S : STRUCT a : LINT; END_STRUCT; U : STRUCT a : LINT := TRUNC(LREAL#3.0E10); END_STRUCT; END_TYPE
VAR l : LREAL := 3.0E10; x : ARRAY[0..1] OF LINT := [TRUNC(l), 2]; s : S := (a := TRUNC(l)); u : U; r : LINT := TRUNC(l); END_VAR
```

- Expected (t): 2147483647 everywhere, as docs/DIALECTS.md says for the feature.
- Actual: `r` is 2147483647; `x[0]`, `s.a`, `u.a` and an FB input set by `f : FB := (a := TRUNC(l))` are 30000000000. Right: a
  plain initial value, a global, a TYPE default, a call argument and `x := [TRUNC(l), 1];` in a body.
- Cause: `truncToDint` (`src/backend/codegen.ts:21721`) reads `resolvedType` of the call and of its argument, which only
  `resolveExprType` sets. `checkInitializerElements` (`src/semantic/type-checker.ts:4108`) resolves an element's expression in a
  few cases only, so the call keeps its LREAL-to-LINT meaning.
- Fix: resolve every element value in `checkInitializerElements`, and a STRUCT field's default. This is also the fix of 4 and 8.

### 2. `unsigned_not` and `signed_negation` do not reach constant folding

```iecst
VAR_GLOBAL CONSTANT K : INT := 1; S : SINT := 1; U : UDINT := 5; END_VAR
TYPE E : DINT (A := NOT K, B); END_TYPE
VAR e : E; a : ARRAY[0..NOT S] OF INT; END_VAR
```

| Form | Set | Expected | Actual |
|---|---|---|---|
| `E.A` with `A := NOT K` | t | 65534, as `l := NOT K` gives | -2 |
| `ARRAY[0..NOT S]` | t | upper bound 254 | `The upper bound -2 of an ARRAY dimension is below its lower bound 0` |
| `STRING(NOT S)` | t | length 254 | `The length of a STRING must be at least 1, not -2` |
| `DINT(0..NOT S)` | t | 0..254 | `... outside its subrange 0..-2` |
| `ARRAY[-U..2]` | d i | -U is 4294967291 without `signed_negation`: refused | accepted, lower bound -5 |
| `E2 : LINT (A := -U)` | d | 4294967291, as `l := -U` gives | -5 |

`CASE x OF NOT K:` is right.
- Cause: `src/semantic/array-bounds.ts:1342-1344` (`exact`) and `:2478-2485` (`evaluate`) fold `NOT` and `-` without the features and
  without the operand's width.
- Fix: give the folder the two features and the operand's type, and wrap as the body does.

### 3. An inline subrange in a `--test` file does not start at its lower bound

```iecst
TEST 'b' VAR a : INT(1..4); END_VAR
ASSERT_EQ(a, 1);
END_TEST
```

- Expected: passes; in a PROGRAM, FUNCTION or METHOD such a variable starts at 1.
- Actual, every set: `a expected 1, got 0`; one TwinCAT run with several tests gave `got 32585`, which looks like memory that is
  not initialised. The same in SETUP, and for an element of `ARRAY[0..1] OF INT(1..4)` and of an array of such arrays (0).
  A named subrange (`SR`, `ARRAY OF SR`) and an inline enumeration start right.
- Cause: `generateVarDeclaration` (`src/backend/test-main-gen.ts:1002`) writes `<type> <name>;` for a declaration without an initial
  value, where the code generator of a POU gives the lower bound.
- Fix: take the default value from the function a POU's variables use.

## Class 2: passes the check, fails in g++

### 4. `XSIZEOF` and `__ISVALIDREF` in initializers

```iecst
VAR x : INT; a : ARRAY[0..1] OF UDINT := [1, XSIZEOF(x)]; END_VAR
```

- Expected (t): 2 in `a[1]`. Actual: g++ `'XSIZEOF' was not declared in this scope`.
- The same for `s : ST := (f := XSIZEOF(x))`, `f : FB := (i := XSIZEOF(x))`, `TYPE T : UDINT := XSIZEOF(INT);`, and for
  `__ISVALIDREF(q)` in the same places, also in the default set. Right: a plain initial value, a STRUCT field's default, an
  FB_init argument, `__POUNAME()` in a structure initializer.
- Cause: codegen needs `call.vendorOperator`, which `vendorOperatorCallType` (`src/semantic/type-checker.ts:16547`) sets from
  `resolveExprType`; see 1.

### 5. `P := NULL;` in the getter of a number PROPERTY

```iecst
FUNCTION_BLOCK FA
PROPERTY P : LWORD
GET P := NULL; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
```

- Expected: 0 in the TwinCAT set (`null_as_number`), `Cannot assign NULL to LWORD` without the feature.
- Actual, both: g++ `no match for 'operator=' (IEC_LWORD and std::nullptr_t)`; an INT PROPERTY too. A METHOD's and a FUNCTION's result
  are right, so are `f.P := NULL` and `P := 'abc'` (refused).
- Cause: `settleNull` (`src/semantic/type-checker.ts:22185`) is not reached for the store to the accessor's own result. The call site that
  skips it is not traced.

### 6. Features are not asked for in CONFIGURATION and RESOURCE globals

```iecst
CONFIGURATION C
  VAR_GLOBAL a : XINT; b : UDINT := XSIZEOF(INT); c : STRING := __POUNAME(); END_VAR
  ...
```

- Expected (i): `XINT needs the feature platform_types`, `XSIZEOF needs the feature vendor_operators` and so on, as in every other
  VAR block.
- Actual: no error, then g++ `'IEC_XINT' was not declared in this scope`, `'XSIZEOF' was not declared`, `'__POUNAME' was not declared`.
  The same for `UXINT`, `__UXINT`, `PVOID`, `BIT`, `ARRAY OF PVOID`, `REF_TO XINT`, `__POSITION()`, and `__ISVALIDREF` with
  `-reference_to`. `XWORD` even builds (class 4). Only a warning hints at it: `CH is not debuggable: unresolved type name: XINT`.
- With the features on all of them work. `POINTER TO`, `REFERENCE TO`, arrays of arrays, inline subranges and enumerations, `SIZEOF`
  bounds, `E.M`, `AND_THEN` and `ADR` are refused there as they should be.
- Cause: `requireFeature(platform_types)` (`src/semantic/analyzer.ts:9204`) and `refusePouOperator` (`:12103`) are part of the checks of
  types and undeclared names, which do not visit these blocks. Unknown types and names there are finding 10 of
  `claude/hunt-07-configuration`; one fix can serve both.

### 7. `SEL` and `MUX` of an interface and 0

```iecst
VAR i : IA; END_VAR     (* IA an INTERFACE *)
i := SEL(TRUE, i, 0);
```

- Expected: NULL with `interface_zero`; `Assigning 0 to interface IA needs the feature interface_zero` without it.
- Actual, both: g++ `no type named 'type' in std::common_type<IEC_ITF<IA>, int>`. `MUX(1, i, 0)` too. `SEL(TRUE, i, NULL)` works, so does
  `SEL(TRUE, ptr, 0)` in the TwinCAT set.
- Fix: treat the literal 0 beside an interface as an assignment of it does (`src/semantic/type-checker.ts:26471`).

### 8. Array and structure initializers and array literals skip the access and call checks (classes 2 and 4)

```iecst
FUNCTION_BLOCK FA
VAR PRIVATE v : INT := 4; END_VAR
END_FUNCTION_BLOCK
...
VAR f : FA; a : ARRAY[0..1] OF INT := [f.v, 1]; END_VAR
```

- Expected: `'v' is an internal variable ...`, as `x : INT := f.v` gives. Actual, every set: accepted, `a[0]` is 4.

| Element | Expected | Actual |
|---|---|---|
| `f.v`, PRIVATE (d i t), also of a global block and in `s : ST := (m := f.v)` | refused | 4 |
| `f.v` of a plain VAR (i: `default_var_external_access`) | refused | 4 |
| `f.inp` (i: `fb_input_read`) | refused | read |
| `f.M()` of a METHOD without a result (i: `void_call_results`) | refused | its first output |
| `F([f.v, 1])`, the literal as an argument (i) | refused | 4 |
| `f.M()`, METHOD PRIVATE (d i) | refused | g++ `is private within this context` |
| `f.nope` (d i) | refused | g++ `has no member named 'NOPE'` |
| `f.str`, a STRING output into INT (d) | refused | g++ |
| `F('x')`, `F(1, 2)` with one INT input (d) | refused | g++ |
| `f.io`, a VAR_IN_OUT read from outside (d) | refused | run-time `Null reference dereference in VAR_IN_OUT` |

A METHOD call on a global block as a STRUCT field's default, `STRUCT m : INT := gfb.M(); END_STRUCT`, passes too and fails in g++
(`'GFB' was not declared in this scope`). Undeclared names, `s + 1` and `i AND 3` under iec-3 are refused in elements.
- Cause and fix: as 1.

### 9. `=` of a STRUCT and one that extends it (classes 2 and 4)

```iecst
TYPE SA : STRUCT a : INT; END_STRUCT; SB EXTENDS SA : STRUCT c : INT; END_STRUCT; END_TYPE
VAR s : SA; t : SB; r : BOOL; END_VAR
r := t = s;
```

- Expected: refused, as values of two types. Actual: g++ `'const struct SA' has no member named 'C'`; the reverse, `s = t`, compares the
  base's fields without a word.
- Cause: `struct_compare` generates the comparison from the left type's fields. Finding F21 of `claude/hunt-04-composites` is the same
  gap for unrelated STRUCTs; the derived case comes from combining it with `struct_extends`.

### 26. `=` of two STRUCTs in the initial value of a global

```iecst
TYPE SA : STRUCT a : INT; END_STRUCT; END_TYPE
VAR_GLOBAL s, t : SA; b : BOOL := s = t; END_VAR
```

- Expected (d t, `struct_compare`): TRUE. Actual: g++ `non-local lambda expression cannot have a capture-default`. The same with
  `VAR_GLOBAL CONSTANT`, as an element, `ARRAY[0..1] OF BOOL := [s = t, FALSE]`, and in a CONFIGURATION's VAR_GLOBAL. Right: a STRUCT
  field's default, a block's variable, a VAR_STAT and an input's default.
- Cause: `src/backend/codegen.ts:19351` always writes `[&]`; the call wrapper at `:15581` picks `[]` at namespace scope.
- Fix: the same choice there, and a look at the other `[&]` an expression can produce.

## Class 3: correct code refused

### 10. A library breaks every program that lacks the feature

Library, built with the TwinCAT set:

```iecst
INTERFACE IA
PROPERTY P : INT
GET END_GET
END_PROPERTY
END_INTERFACE
FUNCTION Fx : INT
Fx := 5;
END_FUNCTION
```

Program, no dialect flag, `-L` the library's folder: `r := 1;` or `r := Fx();`.

- Expected: 1. The program writes no vendor form, and a library's STRUCT EXTENDS, UNION, BIT, VAR_STAT, inline ARRAY
  result and FUNCTION_BLOCK PROPERTY need no feature in the consumer (checked under iec-3).
- Actual: `<input>:2:1: error: PROPERTY in an INTERFACE needs the feature property`. The place is one of the library's source and no file
  is named. The library only has to be found.
- `INTERFACE IA EXTENDS __SYSTEM.IQueryInterface` in a library: `1:1 Undefined type '__SYSTEM.IQUERYINTERFACE' in EXTENDS clause of
  INTERFACE 'IA'`.
- Cause: `addLibraryInterfaces` (`src/index.ts:1225`) puts every library's interfaces into `ast.interfaces`, and
  `validateInterfaceProperties` (`src/semantic/analyzer.ts:2237`) checks them as the program's.
- Fix: skip library declarations in that check, and know the `__SYSTEM` marker of a library's interface without the feature.

### 11. `trailing_enum_commas` alone does not work

`TYPE E : (A, B,); END_TYPE` with `--dialect iec-3 --feature trailing_enum_commas`:

- Expected: accepted. Actual: `Trailing comma in a call argument list needs the feature trailing_call_commas`. Inline enumerations too.
- Cause: the check of `trailing_call_commas` (`src/semantic/syntax-feature-checks.ts:160`) takes any node with `trailingComma`, an
  `EnumDefinition` too. Fix: leave that node out.

### 12. `global_scope_operator` alone does not reach a hidden global

```iecst
VAR_GLOBAL x : INT := 8; END_VAR      (* file main.st *)
VAR x : INT; r : INT; END_VAR
r := .x;
```

- With `--dialect iec-3 --feature global_scope_operator`, expected: 8. Actual: `Global variable list access 'main.x' needs the feature
  named_global_lists`, for an access the program does not write. Without the local `x` it works.
- Cause: the resolver turns `.x` into `LIST.x` and asks for the list feature (`src/semantic/global-lists.ts:1106-1112`; `implied` is not
  set for a dot). Fix: treat the dot as implied, or say in the registry that the feature needs `named_global_lists`.

### 13. A trailing comma in an enumeration with its base type first

`TYPE E : INT (A, B,); END_TYPE`, d and t: `Unexpected ')' after ',' while parsing an identifier`. `(A, B,)`, `(A, B,) INT` and
`(A := 1, B := 3,) := B` work, and the feature's text names "an inline or named enumeration member list".
- Cause: the typed form uses `AT_LEAST_ONE_SEP` (`src/frontend/parser.ts:1168-1176`) without the optional comma of `simpleEnumType`.

### 14. `repeated_semicolons` does not cover TYPE declarations

`TYPE S : INT := 3;; END_TYPE` and `TYPE S : STRUCT a : INT; END_STRUCT;; END_TYPE`, t: ``Expected `END_TYPE`, found `;` ``. The feature is "a
repeated ; after a declaration"; a variable, a STRUCT field and a PROPERTY header take it. What TwinCAT does here was not measured.

### 15. `r : REFERENCE TO INT REF= 0;`

t: `REFERENCE TO 'r' must be bound to a variable, not an expression`. `r REF= 0;` in a body and `r : REFERENCE TO INT := NULL;` are
accepted. Either accept it or say so in the text of `reference_zero`. What TwinCAT does here was not measured.

### 16. A CASE label `E#B + 1` counts as an enumeration value

```iecst
TYPE E : (A, B); END_TYPE
VAR k : INT := 2; r : INT; END_VAR
CASE k OF E#B + 1: r := 3; END_CASE;
```

- Expected (d, `enum_integer_ops`): 3; `k := E#B + 1` is an INT there and builds. Actual: `CASE label of type E does not match the
  selector of type INT`. In the TwinCAT set `enum_as_number` hides it.

### 17. `UPPER` and `LOWER` are documented and do not exist

docs/IEC_COMPLIANCE.md, "Standard Functions", String row, lists UPPER, LOWER and TRIM under "all ... are implemented". `s := UPPER(s)`:
`Undeclared function 'UPPER'` in every set, with the bundled libraries; `TRIM` works. Remove them from the row, or add them. They are not
Ed. 3 functions, so they would need a switch.

### 18. Ed. 3 forms refused in every set

From knowledge of the standard; its text was not at hand to check, and docs/IEC_COMPLIANCE.md lists none of them as a gap.

- `/* comment */` (Table 3): ``Expected `END_PROGRAM`, found `/` ``.
- A FUNCTION without a result, `FUNCTION F VAR_INPUT a : INT; END_VAR ... END_FUNCTION`: ``Expected `Colon`, found `VAR_INPUT` ``.
- `VAR_INPUT c : BOOL R_EDGE; END_VAR`: ``Expected `Semicolon`, found identifier `R_EDGE` `` and further errors that follow from it, under
  iec-3 also `Identifier 'R_EDGE' is not allowed ... rename it`, which misleads.

## Class 4: wrong code accepted

### 19. Vendor forms accepted under iec-3 because they have no switch

CLAUDE.md asks for a switch for each. All are accepted under `--dialect iec-3` with no message:

- `r3 := r2 := r := 1;`: the parser calls it "CODESYS-style chained assignment" (`src/frontend/parser.ts:2745`). Also with `--strict`.
- `VAR PERSISTENT a : INT; END_VAR` and `VAR RETAIN PERSISTENT`.
- `MEMCPY(REF(r), REF(x), 2);`: MEMSET, MEMMOVE and MEMCMP need `memory_builtins`, MEMCPY does not.
- `REF_LINK(x)` and the type `__XWORD`, while `XWORD` needs `platform_types`.
- TwinCAT's parameter names, `c(CU := x, RESET := y)` and `LEN(STR := s)`. Also with `--strict`.
- `FUNCTION F : INT;` with the `;` after the header.
- Arithmetic on an enumeration in a constant: `TYPE EV : (V1 := E1#B + 1); END_TYPE` and `ARRAY[0..E1#B + 1]`. In a body it needs
  `enum_integer_ops`.

Whether each gets a switch is a decision for the owner; none is described as one in HANDOFF.md or docs/DIALECTS.md.

### 20. `XSIZEOF` in an ARRAY bound needs no `vendor_operators`

`a : ARRAY[1..XSIZEOF(DINT)] OF BYTE;` with `sizeof_bounds` on and `vendor_operators` off is accepted, in every place a type is written.
`sizeofOperand` (`src/semantic/array-bounds.ts:2093`) takes `/^X?SIZEOF$/` and only `sizeof_bounds` is asked for.

### 21. A trailing enumeration comma in a `--test` file

`TEST 'x' VAR e : (Aa, Bb,) := Bb; END_VAR ...` passes with `--dialect iec-3`. In a source it needs `trailing_enum_commas`. Of 45 vendor forms
tried in test files this is the only one that is not refused. Cause not traced: the check exists
(`src/semantic/syntax-feature-checks.ts:237`) and is not reached for the inline enumeration of a test's VAR block.

### 22. A constant STRING index outside the string

```iecst
VAR s : STRING(5) := 'abc'; r : BOOL; END_VAR
r := s[0] = 'a';
```

- Without `string_byte_index` (d i) an index counts from 1, so 0 and, in STRING(5), 6 are never valid. Expected: a compile error, as with
  the feature on. Actual: accepted; the program stops with `String index out of bounds: 0`.
- Cause: `refuseStringUnitIndex` (`src/semantic/type-checker.ts:29858`) runs with the feature only.
- Fix: check 1 to the declared length when it is off.

## Class 5: wording

### 23. Refusals that do not name their feature

Each works with the feature on. With it off the message does not say which feature would accept the form:

| Feature | Form | Message without it |
|---|---|---|
| `permissive_for` | `FOR b := 1 TO 3` with a BYTE | `FOR control variable 'b' must be an integer type, got BYTE` |
| `enum_integer_ops` | `x := 1`, `x + 1`, `x = 1`, `a[x]` | `Cannot assign INT to E`, `... convert it first ...` and the like |
| `enum_as_number` | `CASE`, `FOR`, `MAX`, a REAL | `CASE label of type INT does not match the selector of type E` and the like |
| `enum_conversions` | `x := y` of two enumerations | `Cannot assign E2 to E1` |
| `global_scope_operator` | `.x` | ``Expected `END_PROGRAM`, found `.` `` |
| `case_else_anywhere` | a label after ELSE | ``Expected `END_CASE`, found integer literal `2` `` |
| `repeated_semicolons` | `x : INT;;` | `Unexpected extra ';' after a declaration` |
| `repeated_named_args` | `f(a := 1, a := 2)` | `Parameter 'a' of 'FA' is given more than once` |
| `integer_into_pointer` | `p := 16` | `An integer is not an address; ...` |
| `mixed_pointer_selection` | `SEL(b, pInt, pWord)` | `'SEL' mixes POINTER TO INT and POINTER TO WORD; ...` |
| `constant_addresses` | `p := ADR(K)` | `ADR() cannot take the constant 'K': ...` |
| `reference_property_writes` | `f.P := 5`, GET only | `Property 'P' of 'FA' is read-only (no SET accessor)` |
| `differing_signatures` | another type than the INTERFACE's | `Method 'M' ... does not match interface 'IA': ...` |
| `string_reference_lengths` | `q REF= s` of another length | `REFERENCE TO STRING(5) cannot refer to a STRING(10) variable` |
| `literal_references` | `F('ab')` | `REFERENCE TO input 's' needs a variable to refer to, not an expression` |
| `null_as_number` | `l := NULL` | `Cannot assign NULL to LWORD` |
| `string_byte_index` | `b := s[1]` | `Cannot assign CHAR to BYTE` |
| `action_override` | a redeclared ACTION | `ACTION GO of FA cannot be overridden by an ACTION of FB` |
| `platform_types` | `ARRAY[1..SIZEOF(PVOID)]` | `the size of SIZEOF(PVOID) is not known here` |

`void_call_results`, `action_arguments`, `char_integer_compare`, `fb_input_read` and `default_var_external_access` do not name theirs
either; docs/DIALECTS.md lists those messages as they are. Under the built-in iec-3, `array_of_arrays`, `inline_subranges` and
`generic_inputs` say "is not IEC 61131-3 Ed. 3" instead. A suffix such as `(accepted with the feature enum_conversions)` where the form
is exactly the feature's would do.

### 24. `Cannot assign E to E` for a FOR over an enumeration

`FOR x := A TO C DO` with `x : E`, d and i: two times `Cannot assign E to E`, then `FOR control variable 'x' must be an integer type, got E`.
Only the last one is true.

### 25. Registry and documentation texts

- `generic_inputs`: docs/DIALECTS.md ("Generic inputs") says "It needs no feature" and that the built-in iec-3 refuses it;
  `--dialect iec-3 --feature generic_inputs` accepts it and `-generic_inputs` refuses it.
- `repeated_named_args`: the text says a parameter given twice is a warning in an FB call, and "an output given twice in any call". Both stay
  errors where the earlier input value contains a call, even one without effects, or where the two outputs go to different variables
  (`dropRepeated`, `src/semantic/standard-parameter-names.ts:641`). That is deliberate, but neither the text nor the error says it.
- `void_call_results`: the text says "METHOD/ACTION"; `r := f.Act()` stays `ACTION 'Act' returns no value` with the feature on.
- docs/DIALECTS.md says "`--strict` does not change any feature", yet BYTE control variables, `enum_integer_ops`, `enum_as_number`,
  `enum_conversions`, `void_call_results`, `action_arguments`, `char_integer_compare`, `fb_input_read` and `constant_addresses` are refused under
  `--strict` with the feature on.
- `PERSISTENT`, `VAR_INST`, `END_GET` and `END_SET` are refused as variable names under iec-3, like POINTER and VAR_STAT (open point 91), and the
  parse error is followed by `Identifier 'INT' is not allowed ...`, which misleads.

## How it was tested

- About 640 programs written for the area, most of them in several sets, compiled, built with g++ and run, valid and invalid.
- Feature by feature: on alone over iec-3, off under iec-3, and in the full TwinCAT set.
- Ablation: about 300 valid programs compiled with the TwinCAT set less one feature, for every feature (about 26000 compiles). Where the
  C++ changed, both versions were run. The smallest feature set of each program was searched, which showed 11, 12 and 20.
- Position matrix: 23 vendor expressions in up to 26 positions and 22 vendor types in up to 24 positions, on and off; every accepted combination
  (about 1000) was built with g++.
- 45 vendor forms in `--test` files, in the TwinCAT set and under iec-3.
- 35 programs with libraries, built in one set and used in another.

## Covered without a finding

- Every feature's main construct works in the TwinCAT set and with only the features it needs, but for 11 and 12.
- The semantic switches (`unsigned_not`, `signed_negation`, `same_width_comparison`, `string_byte_index`, `string_default_80`, `trunc_dint`) in
  bodies, conditions, CASE selectors, FOR bounds, arguments, results, PROPERTYs and plain initial values, and a library keeping
  its own set's meaning in a program of another set.
- `AND_THEN`/`OR_ELSE`: precedence, evaluation in conditions, loops and arguments with in-outs and outputs.
- `S=`/`R=` on bits, BIT members, PROPERTYs, references, elements with a call as index.
- UNION, BIT and derived STRUCTs with each other, `ANY`, `__NEW`, call results, `REFERENCE TO`, PROPERTYs and STRING indices.
- `VAR_STAT` in every POU kind, `unused_declarations`, conditional pragmas (nested, around declarations, attributes and CASE branches),
  `program_methods`, `qualified_only` and strict enumerations, query operators, `action_override`, `differing_signatures`.
- iec-3: the elementary and derived types, initializers, ARRAY[*], REF_TO, EN/ENO, OOP, control structures, standard functions and
  blocks, IL and located variables that docs/IEC_COMPLIANCE.md calls supported, but for 17. Not every variant its longer rows describe was tried.
- Not repeated here because other hunts have them: enumeration base types, double enumeration values, `TO_STRING(e)`, blocks holding
  themselves, `?=`.
