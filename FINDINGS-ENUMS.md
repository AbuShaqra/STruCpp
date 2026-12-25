# Findings: enumerations and subranges

Base: `fix/findings-open-leftovers` (2dd0d1a4). About 400 programs, most in two or three sets, were compiled, built with g++ (`-std=c++17 -O0`) and run; every program below is one of them.
Sets: **d** default, **i** `--dialect iec-3`, **t** the features of `dialects/twincat3.json`. Lines are of this base.

Class: 1 wrong value, crash or race; 2 passes the check and fails in g++; 3 correct code refused; 4 wrong code accepted; 5 wording.

| # | Class | Finding | Sets |
|---|---|---|---|
| 1 | 3, 2 | An enumeration variable inherited from a library block cannot be used in the derived block | d i t |
| 2 | 1 | Six ways store a value outside a subrange without the run-time fault | d i t |
| 3 | 2 | `p + n` and `q - p` of a POINTER TO an enumeration | d t |
| 4 | 2 | Enumeration member values outside the base type | d i t |
| 5 | 2 | An enumeration naming one value twice | d i t |
| 6 | 2, 4 | An enumeration with a base type that is no integer | d i t |
| 7 | 4, 2 | A member value that is no integer: REAL cut off, BOOL taken, TIME and STRING fail in g++ | d i t |
| 8 | 2 | `TO_STRING(e)`, `TO_WSTRING(e)`, `INT_TO_STRING(e)`, `TO_TIME(e)` | d i t |
| 9 | 3 | `EQ` and `NE` refuse enumerations | d i t |
| 10 | 4 | A constant initial value outside a library's subrange, or not a plain literal, is accepted | d i t |
| 11 | 2, 3 | A variable named as a library's enumeration beside `LA.E.B` | t |
| 12 | 3, 5 | VAR_EXTERNAL of an inline subrange or enumeration | d i t |
| 13 | 2 | `x.Aa` through a variable of the enumeration, read or written | d t |
| 14 | 1 | `__NEW` of an enumeration or subrange starts at 0 | d t |
| 15 | 3 | A located variable of an enumeration, subrange or alias | d i t |
| 16 | 2 | A constant division by zero as member value | d t |
| 17 | 5 | Smaller points | |

## 1. An enumeration inherited from a library block (class 3; class 2 in some forms)

```
(* library LA *)
TYPE E : (Aa, Bb, Cc); END_TYPE
FUNCTION_BLOCK B
VAR_OUTPUT m : E := Bb; END_VAR
END_FUNCTION_BLOCK

(* program *)
FUNCTION_BLOCK D EXTENDS B
m := E#Cc;
END_FUNCTION_BLOCK
```

Expected: accepted; with the block in the sources it is. Actual: `Cannot assign E to E`. The same in a METHOD and an ACTION of
D, for VAR, VAR_INPUT and VAR_OUTPUT, and when D is itself in a second library (that library does not compile).

| In D | Actual |
|---|---|
| `e := m` (`e : E`) | `Cannot assign E to E` |
| `CASE m OF Aa: ...` | `CASE selector must be an integer, bit, or enum type, got E` |
| `FE(m)` (input of type E) | `Cannot assign E to parameter 'E' of type E` |
| `m := 2`, `i := m` | g++: no match for `operator=` |
| `n := w[m]` | g++: no match for `operator+` |
| `m := 1.5` | accepted by the check, g++: no match for `operator=` |
| `s := 4`, `s : ST` a library STRUCT | accepted by the check, g++: no match for `operator=` |
| inline enumeration, `m : (Aut, Man)` | `Cannot assign __INLINE_ENUM_B_M to __INLINE_ENUM_B_M` |

These work: `m = Bb`, `m > Aa`, `TO_INT(m)`, `w[1] := Cc` of an inherited ARRAY, `SUPER^.m := ...`, `THIS^.m := ...`, `f.m` from outside.

Cause: `linkInheritedScopes`, `src/semantic/symbol-table.ts:4090-4115`. `libraryScope` defines the archive's symbols as they
were loaded, whose type is the placeholder `{ typeKind: "elementary", name: "E", sizeBits: 0 }` (`library-loader.ts`), although
`lookupType("E")` has the enumeration at that point. A bare name in D therefore has an "elementary" type E.

Fix: resolve each symbol's type through the type table of its library (`cppName` and dependencies included) when it is put
into the inherited scope, for STRUCT, alias and inline types too. That also gives the missing refusals.

## 2. Stores outside a subrange that do not fault (class 1)

`TYPE S : INT(0..10); END_TYPE`, `s : S`. Documented (IEC_COMPLIANCE.md, Subranges): a store outside the range by assignment,
input, output or result is a run-time fault. No warning in any of these but b and c, which warn about the copy only.

| | Program | Actual | Sets |
|---|---|---|---|
| a | `FUNCTION F VAR_OUTPUT o : INT; o := 40;` then `F(o => s)`; a METHOD's output `f.M(o => s)` too | s = 40 | d i t |
| b | `FUNCTION F VAR_IN_OUT e : INT; e := e + 50;` then `F(e := s)` | s = 50 | d t |
| c | the same with a METHOD, `f.M(io := s)` | s = 40 | d t |
| d | `VAR s : S := F();` with F = 9 and S 1..5; `VAR i : INT := 9; s : S := i;` | s = 9 | d i t |
| e | in a FUNCTION: `VAR_INPUT i : INT; END_VAR VAR s : S := i; END_VAR`, called with 9, S 1..5 | s = 9 | d i t |
| f | `PROPERTY P : S SET n := P; END_SET`, `f.P := 12` | n = 12 | d t |

These fault as documented: assignment, element, STRUCT field, inputs of FUNCTION, FB and METHOD, results, a GET, an FB's output capture
and FB in/out copy, REFERENCE TO S, POINTER TO S, a whole ARRAY.

Cause, by the generated C++:
- a, b, c: the copy written back is a plain assignment, `X = __gio_0;` and `__gio_0_ref = __gio_0;`. The text comes from
  `inOutCopy`, used by `hoistGlobalInOutCopies` (`src/backend/codegen.ts:10818`) and `wrapGlobalInOutCall` (`:13243`); neither goes
  through `subrangeStore` (`:10029`), as the FB capture does.
- d, e: the initial value is emitted as `S S_ = I;` without `subrangeChecked` (`:10546`).
- f: the setter body (`:6828`) has no entry check. `emitSubrangeInputChecks` (`:10390`) runs for VAR_INPUT blocks only.

Fix: put the copy-out and the non-constant initial value through `subrangeChecked`, and give the setter's value the entry check.

## 3. Pointer arithmetic on a POINTER TO an enumeration (class 2)

```
TYPE E : INT (Aa, Bb, Cc); END_TYPE
PROGRAM Main
VAR p : POINTER TO E; w : ARRAY[0..2] OF E := [Aa, Cc, Bb]; r1 : BOOL; END_VAR
p := ADR(w[0]); p := p + 2; r1 := p^ = Cc;
END_PROGRAM
```

Expected: TRUE, as for POINTER TO INT and POINTER TO a subrange. Actual: g++
`invalid 'static_cast' from type 'IEC_Ptr<E>' to type 'E'`; the C++ is `P = static_cast<INT_t>(static_cast<E>(P)) + 2`.
Also `p - 2`, `p + n`, `p + SIZEOF(E)`, `F(p + 2)`, `q - p`. `ADR(w[0]) + 2` works.
With a strict enumeration (t) it is refused: `Operator '+' cannot be applied to ES: with {attribute 'strict'} an enumeration takes no arithmetic`.

Cause: `relaxedEnumBinary`, `src/semantic/type-checker.ts:11960`. The type of `p` is that of its target, an enumeration, so
`castEnumOperand` marks the pointer with `enumBaseCast`, and `refuseStrictEnumArithmetic` runs on it. Only the result
type looks at `addressArithmetic`.

Fix: leave an operand that is an address (`isAddressValue`) out of `leftEnum` and `rightEnum`, before the casts and the strict check.

## 4. Member values outside the base type (class 2)

`TYPE E : USINT (A := 255, B); END_TYPE`, in d, i and t, passes the check. Expected: refused, since 256 is no USINT. Actual: g++
`enumerator value '256' is outside the range of underlying type 'USINT_t'`.
Also `SINT (A := 200)`, `INT (A := 32767, B)`, `UINT (A := -1)`, `INT (A := DINT#70000)`, `INT (A := K)` with `K : DINT := 70000`, and
`(A := 3000000000)` without a base type, which becomes DINT. A library with such a TYPE compiles; the program using it fails.

Cause: the member values are folded in `src/semantic/array-bounds.ts:3750-3765` (`exact`, `fold`) and never compared with the base. `implicitEnumBaseName`
(`src/semantic/type-utils.ts:927`) answers DINT for every value outside INT.

Fix: after folding, compare each value, the counted ones too, with the base type's range, as `checkSubrangeBase`
(`src/semantic/analyzer.ts:9836`) does for a subrange's bounds, and refuse it, naming the member and its value.

## 5. One value named twice in an enumeration (class 2)

`TYPE E : (A, B, A); END_TYPE`: g++ `redeclaration of 'A'`, in d, i and t. Also `e : (A, a)`, an inline enumeration in a STRUCT
and the postfix form `(Aa, Aa) DINT`. Expected: refused.

Cause: no check of member names exists; UNION members have one (`src/semantic/union.ts:242`).
Fix: refuse the second name, compared without case, for named and inline enumerations and when a library is compiled.

## 6. A base type that is no integer (class 2; accepted for BOOL and CHAR, class 4)

`TYPE E : REAL (A, B); END_TYPE`: g++ `underlying type 'REAL_t' of 'E' must be an integral type`. The same for TIME, STRING, a STRUCT and another
enumeration (`E : X (A, B)`). `E : BOOL (A, B)` and `E : CHAR (A, B)` are accepted and run, under iec-3 too.
Expected: refused. A subrange has the check: `A subrange needs an integer type, not E`.

Cause: the base of an EnumDefinition is only looked up (`Undefined type 'Nope' in ENUM 'E'`). Fix: the class test of `checkSubrangeBase`.
Whether TwinCAT takes BOOL as a base was not measured.

## 7. A member value that is no integer (classes 4 and 2)

| Program | Expected | Actual |
|---|---|---|
| `INT (Aa, Bb := 1.5, Cc := 2.7)`, `TO_INT(E#Cc)` | refused | 2, no message |
| `INT (A := TRUE, B)` | refused | accepted, A = 1 |
| `INT (Aa := T#5ms)`, `INT (Bb := 'a')` | refused | g++: could not convert / invalid conversion |

In d, i and t. Cause: the loop at `src/semantic/array-bounds.ts:3690-3810` checks that a value is constant, not its type.
Fix: refuse a value whose type is no integer or bit string.

## 8. Conversions of an enumeration that fail in g++ (class 2)

```
TYPE E : (A, B, C); END_TYPE
PROGRAM Main
VAR e : E := C; s : STRING; END_VAR
s := TO_STRING(e);
END_PROGRAM
```

Expected: `'2'`, or a refusal with a message. Actual: g++ `no matching function for call to 'TO_STRING(IEC_E&)'`, in d, i and t.
Also `TO_WSTRING(e)`, `INT_TO_STRING(e)` and `TO_TIME(e)` (`no matching function for call to 'iec_raw(E)'`) in d and t.
With `{attribute 'to_string'}`, where TwinCAT gives the value's name, the pragma is ignored with a warning and the call fails the same way.
`TO_INT`, `TO_REAL`, `TO_BYTE`, `TO_BOOL`, `TO_ULINT` and `INT_TO_DINT` work.

Cause: `src/runtime/include/iec_std_lib.hpp:1784-1823` has no `TO_STRING` for an enumeration, and the check accepts the argument.
Fix: cast the argument to its base type in the generated call, as for the numeric functions. The names for `to_string` are a
TwinCAT form and need a decision and a switch.

## 9. EQ and NE of enumerations (class 3)

`e, f : E; b := EQ(e, f);` and `NE(e, C)`. Expected: accepted. IEC 61131-3 lists SEL, MUX, EQ and NE as the standard functions of enumerated data types
(from memory of the standard's text, not looked up here: check the table before the fix).
Actual, in d, i, t and `--strict`: `Argument 'IN1' of 'EQ' expects ANY_ELEMENTARY, got E; an enumeration is not ANY_ELEMENTARY: convert it with TO_INT or the like`.
`e = f`, SEL and MUX are accepted. GT, GE, LT and LE are refused too, which the standard's list agrees with.

Cause: `src/semantic/type-checker.ts:39401-39414` refuses an enumeration for every ANY_ELEMENTARY parameter.
Fix: except EQ and NE whose arguments are all of one enumeration.

## 10. A constant initial value outside a subrange is accepted (class 4)

| Program | Actual |
|---|---|
| library `TYPE S : INT(1..4)`; `s : S := 9` | s = 9 |
| library S; `t : T := (s := 9)`, `w : ARRAY[0..1] OF S := [2, 7]` | t.s = 9 |
| own `S : INT(1..5)`; `K : INT := 9` a global constant, `s : S := K` | s = 9 |
| own S; `s : S := 3 + 4` | s = 7 |

In d, i and t, no message, no fault. `s : S := 9` with S in the sources is refused:
`The initial value 9 of 's' is outside its subrange 1..5`.

Cause: `validateSubrangeInitialValues`, `src/semantic/analyzer.ts:9935`. `rangeOf` looks only in `ast.types`, so a library's subrange is unknown;
`exactIntegerValue(value)` reads a literal, not a constant or an expression.
Fix: take the bounds a library's manifest records, and fold the value as bounds are folded.

## 11. A variable named as a library's enumeration beside `LA.E.B` (class 2; class 3 in two forms)

```
(* library LA *)
TYPE E : (A, B, C); END_TYPE

(* program *)
PROGRAM Main
VAR e : INT := 1; x : LA.E := LA.E.B; r1 : BOOL; END_VAR
r1 := x = LA.E.B;
END_PROGRAM
```

Expected: TRUE. Actual (t): g++ `'IEC_E' does not name a type`. Any variable `e` of the POU does it, also `e : LA.E` itself, and `LA.E#B` as well as `LA.E.B`.

| Beside it | Actual |
|---|---|
| `e : E := E.B; r1 := e = LA.E.B;` | `Undefined type 'E' in PROGRAM 'Main'` |
| `x := LA.F(); r1 := x = LA.E.B;`, F of LA returning E | `Cannot assign LA.E to E` |

It works with the bare value (`x : LA.E := B`), with `e` in another POU, and when only `LA.E.B` is written.

Cause: `LA.E.B` in a place where the variable `e` hides the name has the library's type renamed to `E__LA` (`src/semantic/library-namespaces.ts:750-770`,
`addClashRename` `:891`). The header then declares `E__LA` and `IEC_E__LA`, but `x : LA.E` was already lowered to the plain `E`, so the member is emitted as `IEC_E X`.
Fix: when a use renames a library's TYPE, take every other reference of the program to it, bare or qualified, to the new name.

## 12. VAR_EXTERNAL of an inline type (classes 3 and 5)

```
VAR_GLOBAL s : INT(1..4) := 2; END_VAR
PROGRAM Main
VAR_EXTERNAL s : INT(1..4); END_VAR
```

Expected: accepted; two equal subranges are one type in every dialect (HANDOFF.md, `inline-type-keys.ts`). Actual, in d, i and t:
`Type mismatch for VAR_EXTERNAL 's' in program 'Main': expected '__INLINE_SUBRANGE_GLOBAL_S' but found '__INLINE_SUBRANGE_MAIN_S'`.
The same for a CONFIGURATION's global, a library's global, and an inline enumeration, `s : (X1, Y1)` on both sides. Such a global cannot be declared external at all.
`VAR_EXTERNAL s : INT` is refused with the internal name in the message too.

Cause: `src/project-model.ts:1336` and `:1401` call `sameInlineElementTypes` (`src/frontend/lower-inline-array-elements.ts:673`), which compares hoisted ARRAY
elements only; an inline subrange or enumeration is compared by its generated name.
Fix: compare them by their text (`inlineTypeKey`, `subrangeKey`) and print `INT(1..4)` in the message.

## 13. A value reached through a variable (class 2)

`x : E; x.Aa := Bb;` and `i := TO_INT(x.Bb);` pass the check in d and t; g++: `IEC_ENUM_Var<E> has no member named 'AA'`. Expected: refused, as `E.Aa := Bb` is.
With the variable named as the type, `e : E; e.Aa := Bb;` gives g++ `lvalue required as left operand of assignment`; here `'e.Aa' is an enumeration value and cannot be assigned` is wanted.

Cause: a member of a variable of an enumeration type is not checked; `refuseEnumValueAsVariable` (`src/semantic/type-checker.ts:13777`)
sees a path only when its first name is no variable.
Fix: refuse a member access on an enumeration variable, and let that check see a variable that shares the type's name.

## 14. `__NEW` of an enumeration or subrange starts at 0 (class 1)

| Program | Expected | Actual |
|---|---|---|
| `S : INT(2..5)`, `p := __NEW(S)`, `p^` | 2 | 0, outside the range |
| `E : (Aa := 3, Bb)`, `p := __NEW(E)`, `p^` | 3 | 0, no value of E |
| the same, `__NEW(E, 2)`, `p[1]` | 3 | 0 |
| `A1 : INT := 3`, `p := __NEW(A1)`, `p^` | 3 | 0 |

In d and t. In a STRUCT, `__NEW(ST)`, both members start right. Expected is the type's initial value, as a declared variable gets; what TwinCAT does was not measured.
Cause: codegen emits `strucpp::iec_new<E>()` with the C++ enumeration, value-initialised to 0 (`src/runtime/include/iec_memory.hpp:29`, `:40`).
Fix: pass the type's initial value through the `init` overload (`:53`, `:61`).

## 15. Located variables of a derived type (class 3)

`e AT %QW1 : E` with `E : INT (Aa, Bb)`, `s AT %QW1 : S` with `S : INT(0..9)`, `a AT %QW1 : A1` with `A1 : INT`.
Expected: accepted, each is stored as an INT. Actual, in d, i and t:
`Type 'E' is not compatible with address size 'W' in '%QW1'. Expected one of: WORD, INT, UINT`.
Cause: `src/semantic/analyzer.ts:5588` compares the written name, `shape.elementTypeName`, with the elementary names.
Fix: resolve an alias, a subrange or an enumeration to its base first. The emitted descriptor needs the raw address of the enumeration's wrapper.

## 16. A constant division by zero as member value (class 2)

`TYPE E : INT (A := 1 / 0, B); END_TYPE`: in d and t only the warning `Division by the constant 0; it faults when it runs`, then g++
`'(1 / 0)' is not a constant expression`. Under iec-3 it is an error. An enumeration's value never runs. Fix: an error in every dialect in the loop named under 7.

## 17. Smaller points (class 5, or low)

- `FOR i := 0 TO 0 BY E.Bb`: `Cannot assign E to INT`, while the start and the end take an enumeration. Deliberate in the code
  (`label !== "step"`, `src/semantic/type-checker.ts:23301`); DIALECTS.md speaks of "FOR bounds" only. The message does not say it is about BY.
- `VAR e : INT (A := 4, B) := B;`, an inline enumeration with a base type: `The init argument list of 'e' needs the feature fb_init`
  and `Undeclared variable 'B'`. The message should say that a base type needs a TYPE.
- `UNION s : S; ...` with `S : INT(3..8)`: `Member 'S' of UNION 'V' has an initial value`, though none is written; it is the lower bound. An enumeration
  whose first value is 5 is accepted there and starts at 0.
- `TYPE S : INT(1..5); T : S(2..9);`: accepted without a word although T leaves S's range.
- `s := 6;` with `S : INT(-5..5)`: accepted without a word, then the run-time fault. A warning at compile time would help.
- `CASE e OF X:` with X of another enumeration (t): DIALECTS.md says `enum_conversions` takes it "with a warning"; there is none.
- After `FOR s := 0 TO 9` with `s : INT(0..9)`, s is 10, outside its range. IEC_COMPLIANCE.md says in the Subranges row that such a control variable is refused,
  and in the FOR row that it is allowed; it is allowed.

## Covered without a finding

- Values: first-value and TYPE defaults; explicit, counted, constant and self-referencing values; the limits of LINT, ULINT, UDINT and DWORD; negative values; C++ keywords and macro names as values
  (`class`, `EOF`, `INT_MAX`, `errno`); a value named as a FUNCTION, block, PROGRAM, TYPE, METHOD, variable, STRUCT member or standard function.
- Operators: arithmetic, comparison, AND/OR/XOR/NOT, unary minus and mixed widths under `enum_integer_ops`; `enum_conversions` both ways; strict
  enumerations through aliases, inputs, results, setters, elements, pointers, SEL, functional calls and comments before the TYPE.
- CASE with values, lists, ranges, constants, 64-bit values, references and results; ARRAY bounds and indexes by enumerations, two dimensions, `ARRAY[*]`; FOR over an enumeration.
- FUNCTION, FB, METHOD, PROPERTY, ACTION, INTERFACE, ABSTRACT and OVERRIDE; VAR_TEMP, VAR_STAT, VAR_INST, RETAIN, CONSTANT, CONFIGURATION globals; in/out, output
  capture, REF_TO, REFERENCE TO, UNION, ANY_INT, nested STRUCTs and arrays; EXTENDS within the sources.
- Libraries: one and two of them, equal type names, `LA.E.B`, `LA.E#B`, `LA.B`, `qualified_only` and `strict` recorded, inline types of inputs, outputs, globals and STRUCT members, constants and defaults across libraries.
- `qualified_only` before TYPE and inside it, in any case; ASSERT_EQ, ASSERT_NEQ and ASSERT_GT of enumerations and a subrange fault in a test file.

A bare value that two enumerations share is refused as ambiguous in comparisons, arguments, SEL, MUX and CASE, but taken from its target in an assignment. The message says how to write it; it is not counted as a finding.
