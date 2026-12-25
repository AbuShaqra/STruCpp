# HUNT 04: arrays and STRUCTs

Base: `origin/fix/findings-open-leftovers`. Class: 1 wrong value, crash or race; 2 passes the check and fails in g++;
3 correct code refused; 4 wrong code accepted; 5 wording. Every finding was compiled, built with g++ and run here.
"All sets" means the default set, `--dialect iec-3` and the TwinCAT profile; otherwise the sets it was run in are named. Numbers follow the order of discovery.

## Class 1

### F1. A run-time initial value outside a subrange is stored without the fault
```
TYPE SR : INT(1..5); S : STRUCT a : SR; END_STRUCT; END_TYPE
PROGRAM Main
VAR n : INT := 9; x : SR := n; s : S := (a := n); a : ARRAY[0..1] OF SR := [1, n]; END_VAR
END_PROGRAM
```
- Expected: the run-time fault that `x := n` raises (`Value 9 outside 1..5 stored in ...`); IEC_COMPLIANCE promises it for each store.
- Actual (default, iec-3): x, s.a and a[1] hold 9, no fault, no warning. Also a FUNCTION's local `s : S := (a := n)` with n an input, and
  `a : ARRAY[0..1] OF SR := n` from an `ARRAY OF INT`. A FUNCTION_BLOCK's input `f : FB := (a := n)` does fault, at its first call.
- Cause: `validateSubrangeInitialValues` (`src/semantic/analyzer.ts:9934`) judges constants only, and `subrangeChecked`
  (`src/backend/codegen.ts:10548`) is called for statements, inputs and results, not when an initial value is emitted.
- Fix: pass each non-constant initial value (scalar, STRUCT element, ARRAY element, whole ARRAY) through `subrangeChecked`.

### F2. A STRUCT type's own default is lost when an initializer names another member
```
TYPE I : STRUCT a : INT := 2; b : INT := 3; END_STRUCT; J : I := (a := 7); END_TYPE
PROGRAM Main
VAR o : J := (b := 1); q : J; END_VAR   (* o.a, q.a *)
END_PROGRAM
```
- Expected: o.a = 7, the default the type J declares (q.a is 7). Actual: o.a = 2, the default of I, in every set.
- Same for a field `j : I := (a := 7)` with `o : S := (j := (b := 1))`, and for `ARRAY[0..1] OF J := [(b := 1)]` (o[0].a = 2, o[1].a = 7).
- Inference, not measured on a PLC: Ed. 3 gives an element without an initial value the one of the type's declaration. The recorded decision
  for named ARRAY types (`[1]` replaces the whole default) is about lists; for a STRUCT it would have to be recorded too.
- Cause: a written initializer replaces the type's default as a whole; `completeStructInitializer` (`src/frontend/type-defaults.ts:403`)
  completes only ARRAY elements inside it.
- Fix: merge the elements of the alias's or field's default that the initializer leaves out, in that function.

### F3. Two in-outs bound to one UNION or STRUCT OVERLAP lose the write
```
TYPE U : STRUCT OVERLAP a : INT; b : WORD; END_STRUCT; END_TYPE
FUNCTION F : INT VAR_IN_OUT x : INT; y : INT; END_VAR x := 3; F := y; END_FUNCTION
PROGRAM Main
VAR u : U; r1, r2 : INT; END_VAR
r1 := F(u.a, u.a); r2 := u.a;
END_PROGRAM
```
- Expected: 3 3 (IEC_COMPLIANCE: an in-out sees "a second in-out bound to the same variable"). Actual: 0 0, no warning: the write is gone after the call.
- Also `F(u.a, u.b)`, a FUNCTION_BLOCK call, elements (`u.a[1]`) and a FUNCTION reading the UNION through VAR_EXTERNAL during the call.
  STRUCT OVERLAP: default and iec-3; UNION: TwinCAT set.
- Cause: a member is copied before the call and every copy is written back in turn (`union_value`, `src/backend/codegen.ts:10974`, `:11108`).
  DIALECTS.md describes the copy, not that a write can be lost; the copy of a subrange or alias variable gets a warning, this one none.
- Fix: warn at least, as the subrange copy does; refuse, or share one copy, when two in-outs of a call reach the same UNION variable.

### F4. SIZEOF of an ARRAY[*] parameter is the size of the view
```
FUNCTION F : UDINT VAR_IN_OUT v : ARRAY[*] OF DINT; END_VAR F := SIZEOF(v); END_FUNCTION   (* a : ARRAY[0..4] OF DINT *)
```
- Expected: 20, the size of the array, or a refusal. Actual (default, TwinCAT): 32, the C++ `ArrayView1D`, no warning.
- Cause: `SIZEOF` has no branch for a view (`src/backend/codegen.ts:22594`).
- Fix: element count of the view times the element size, or an error.

### F12. Other stores that skip the subrange check
```
TYPE SR : INT(0..3); A : ARRAY[0..1] OF INT; END_TYPE
FUNCTION O : INT VAR_OUTPUT q : INT; END_VAR q := 9; END_FUNCTION
FUNCTION G : A G[0] := 9; END_FUNCTION
PROGRAM Main
VAR s : SR; b : ARRAY[0..1] OF SR; n : INT := 9; END_VAR
b := [1, n]; O(q => s); b := G();
END_PROGRAM
```
- Expected: a run-time fault at each store (the constant `b := [1, 9]` could be an error, as it is in a declaration). Actual, run one by one:
  no fault, the variable holds 9. FUNCTION_BLOCK outputs, element stores and `b := a` with a variable do fault. The forms without a check:
  1. an ARRAY literal in a statement, also into a STRUCT member (default, iec-3, TwinCAT): `subrangeStore` leaves out literals (`src/backend/codegen.ts:10064`);
  2. a FUNCTION's or METHOD's output captured with `=>`, into a variable, element or member (all sets): the copy-out `__gio_0_ref = __gio_0` is plain;
  3. the copy-out of an in-out `x : INT` bound to an SR (default; iec-3 refuses the call): same place, only the "copy-in / copy-out" warning;
  4. a PROPERTY's SET: `f.P := 9` with `P : SR` runs the setter with 9 (default, TwinCAT): `set_P` has no entry check (`src/backend/codegen.ts:6825`),
     which `emitSubrangeInputChecks` (`:10387`) gives a VAR_INPUT;
  5. a whole ARRAY from a FUNCTION result (all sets) or from `SEL(g, a, c)` (default, iec-3): `declaredStoreType(valueExpr)` knows no type for a call, so `subrangeStore`
     returns without a check (`:10070`).
- Fix: check in the copy-out and at the setter's entry; for 1 wrap each element; for 5 use the resolved type of the value.

### F13. An ARRAY literal in a statement or argument ignores the element type's default
```
TYPE D : INT := 7; END_TYPE
FUNCTION F : INT VAR_INPUT t : ARRAY[0..1] OF D; END_VAR F := t[1]; END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..1] OF D; r1, r2 : INT; END_VAR
a := [1]; r1 := a[1]; r2 := F(t := [1]);
END_PROGRAM
```
- Expected: 7 7, as `a : ARRAY[0..1] OF D := [1]` gives (recorded decision "1, 7, 7, not 1, 0, 0"). Actual, all sets: 0 0.
- Cause: `completePartial` runs on declarations only (`src/frontend/type-defaults.ts:194`).
- Fix: complete the literals of assignments and arguments with the target's shape too.

## Class 2

### F5. A nested initializer of STRUCTs with one value per row fails in g++
```
TYPE S : STRUCT x : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..1,0..0] OF S := [[(x := 1)], [(x := 5)]]; END_VAR
END_PROGRAM
```
- Expected: runs. Actual (default, iec-3): g++ `call of overloaded 'IEC_ARRAY_2D(<brace-enclosed initializer list>)' is ambiguous`.
- Also `ARRAY[0..1,0..1]` with one value in each row, `[2([(x := 1)])]`, an ARRAY OF FB, and as a TYPE default, a STRUCT field, a FUNCTION
  local and a global. The flat list `[(x := 1), (x := 5)]` works, and so does a row with two values; INT, STRING, TIME, enumeration and 3D arrays work.
- Cause: `{S}` is both an `S` and a list of `S` for the constructors at `src/runtime/include/iec_array.hpp:355`, `:368`, `:384` and `:387`.
- Fix: emit the row type (`std::initializer_list<S>{...}`) for a nested list, or the flat list with the omitted elements filled in.

### F6. An ARRAY[*] stored in a fixed ARRAY fails in g++
```
FUNCTION F : INT VAR_IN_OUT v : ARRAY[*] OF INT; END_VAR VAR t : ARRAY[0..1] OF INT; END_VAR t := v; F := t[1]; END_FUNCTION
```
- Expected: a copy with the length check that `v := t` has (that direction works), or a refusal.
- Actual (default, iec-3): the check passes, g++ `no match for 'operator='` (`Array1D` and `ArrayView1D`). Also an FB member `m := v`,
  the result `F := v`, a VAR_INPUT `ARRAY[*]`, and the call `G(v)` with a fixed ARRAY input (`could not convert 'V'`). A fixed in-out is refused.
- Cause: the whole-ARRAY check gives up on a shape without dimensions (`actual.dims === undefined`, `src/semantic/type-checker.ts:30440`).
- Fix: an assignment from the view that checks bounds or length at run time, or an error there.

### F7. A STRUCT with two members of one name passes the check
```
TYPE S : STRUCT x : INT; X : REAL; END_STRUCT; END_TYPE
```
- Expected: an error, as `Duplicate member 'a' in UNION 'U'`. Actual, all sets: g++ `redeclaration of 'strucpp::IEC_REAL strucpp::S::X'`,
  also for `a, a : INT;`, a STRUCT nothing uses, and a library's STRUCT, whose archive is built without a word.
- Cause: only the UNION check looks (`src/semantic/union.ts:242`); a plain STRUCT has none.
- Fix: the same check for every STRUCT.

### F14. An index on a variable that is no ARRAY passes the check
```
PROGRAM Main
VAR a : INT; END_VAR
a[0] := 3;
END_PROGRAM
```
- Expected: an error, as `b[0]` on an array of two dimensions gives. Actual, all sets: g++ `'class strucpp::IECVar<short int>' has no member named 'at'`.
- Also a read, a STRUCT member (`s.x[0]`), a STRUCT, FUNCTION_BLOCK, enumeration, REAL or BOOL variable, a global, an input, an in-out or output argument, one index
  too many (`a[0][0]` of a 1D array), an element of an ARRAY[*], and a test file.
- `fb[7]()` on a single FUNCTION_BLOCK instance is worse: it builds and calls fb, the index is dropped (class 4, all sets).
- Cause: `checkVariableSubscripts` returns when the type is no known array (`src/semantic/analyzer.ts:4607`).
- Fix: an error there when the type is known and is neither an ARRAY, a pointer nor a STRING. A subscript on a call's instance needs the same check.

### F15. A structure initializer for an elementary value passes the check
```
PROGRAM Main
VAR x : INT := (a := 1); y : ARRAY[0..1] OF INT := [(a := 1)]; END_VAR
END_PROGRAM
```
- Expected: an error, as for an ARRAY (`(name := value, ...) initialises a STRUCT or FUNCTION_BLOCK, not an ARRAY`). Actual (x: all sets; the rest default and
  iec-3): g++ `'class strucpp::IECVar<short int>' has no member named 'A'`. Also enumerations, STRING elements, `[2((b := 1))]`, a STRUCT field and its
  default, an FB input and a global.
- The reverse, a list for an elementary value, is accepted (class 4): `x : INT := [4]`, `(a := [4])` for a field or FB input, and `TYPE T : INT := [4]` give 4;
  `(a := [1, 2])` fails in g++. A STRUCT field's own default `a : INT := [4]` is refused correctly.
- Cause: the check for a wrong kind of initializer returns for a type that is no ARRAY, FUNCTION_BLOCK, STRUCT or UNION (`src/semantic/type-checker.ts:3981`).
- Fix: let elementary and enumeration types through and refuse both kinds.

### F16. An ARRAY literal mixing INT and REAL literals for an integer ARRAY fails in g++
```
PROGRAM Main
VAR a : ARRAY[0..1] OF INT := [1, 2.5]; END_VAR
END_PROGRAM
```
- Expected: an error (no implicit REAL to INT), or at least one behaviour. Actual (all sets): g++ `narrowing conversion of '2.5e+0' from 'double' to 'short int'`; also in a
  statement and in 2D and 4D arrays. `[1.5, 2.5]`, `x : INT := 1.5`, a field `(a := 1.5)` and `x := 2.5` build and cut the value without a warning, while a REAL
  variable there warns (`Implicit narrowing conversion from REAL to INT`) (class 4).
- Cause: the literal is emitted as `{1, 2.5}`, which picks the `initializer_list<T>` constructor (`src/runtime/include/iec_array.hpp:384`), where C++ forbids narrowing.
- Fix: grade a REAL literal as a REAL variable is, and emit the element with a cast.

### F17. An ARRAY literal in a statement or argument is not checked against the target's shape
```
PROGRAM Main
VAR a : ARRAY[0..1] OF INT; END_VAR
a := [1, 2, 3];
END_PROGRAM
```
- Expected: `Initializer for 'a' has 3 values but the array holds 2`, as in a declaration. Actual, all sets: accepted, the 3 is dropped (class 4). Also a row too long
  (`[[1,2,9],[3,4]]`), a FUNCTION and a FUNCTION_BLOCK argument (default, iec-3). `a := [[1,2],[3,4]]` fails in g++ (`no match for 'operator='`, all sets).
- Cause: `validateInitializerShapes` (`src/semantic/analyzer.ts:4224`) visits initial values only.
- Fix: run `checkArrayLiteralShape` for assignments and arguments too.

### F18. `<` between STRUCTs, and SEL or MUX of two STRUCT types, pass the check
```
TYPE S : STRUCT a : INT; END_STRUCT; T : STRUCT a : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR s, u : S; t : T; b : BOOL; END_VAR
b := s < u; s := SEL(TRUE, s, t);
END_PROGRAM
```
- Expected: errors; `s := t` gives `Cannot assign T to S`, and `GT(s, u)` is refused. Actual, all sets: g++ `no match for 'operator<'` and
  `no type named 'type' in 'struct std::common_type<S, T>'`. Also `MUX(1, s, t)`, `SEL(TRUE, s, 1)` and `DINT_TO_INT(s)` (default, iec-3).
- Cause: `uncomparableOperand` (used at `src/semantic/type-checker.ts:17456`) names ARRAYs and FUNCTION_BLOCKs, not STRUCTs, and the check at `:26706`
  is for `=` and `<>` only; no check compares the types of the values of a SEL or MUX (that part read from the result, not traced).
- Fix: refuse STRUCTs with ordering operators, and require one type for SEL's and MUX's STRUCT values.

### F19. `=` of STRUCTs with an ARRAY of arrays as a member fails in g++
```
TYPE S : STRUCT f : ARRAY[0..1] OF ARRAY[0..1] OF INT; END_STRUCT; END_TYPE   (* also with a named inner ARRAY type *)
```
- Expected: `s = t` compares element by element (feature `struct_compare`; 2D arrays and arrays of STRUCTs work). Actual (default, TwinCAT):
  g++ `no match for 'operator=='` between two `IEC_ARRAY_1D`.
- Cause: `memberwiseEqual` compares an element that is an ARRAY with a plain `==` (`src/backend/codegen.ts:20072`).
- Fix: descend with another `iec_equal_each` when the element type is an ARRAY.

## Class 3

### F8. A bit of a subrange variable is refused
```
TYPE SB : BYTE(0..5); END_TYPE
PROGRAM Main
VAR s : SB := 5; r : BOOL; END_VAR
r := s.2;
END_PROGRAM
```
- Expected: TRUE, as for the base type and for an alias of WORD. Actual: `Bit access is not valid on type SB` (default, iec-3; `INT(1..5)` in the TwinCAT set too).
- Cause: `checkBitAccess` (`src/semantic/analyzer.ts:8234`) resolves aliases and references, not a subrange's base type.
- Fix: take the base type there; a bit write must then go through the subrange check.

### F9. A UNION or STRUCT OVERLAP member of a subrange or defaulted alias is refused, for a value nobody wrote
```
TYPE SR : INT(3..5); U : STRUCT OVERLAP r : SR; l : INT; END_STRUCT; END_TYPE
```
- Expected: accepted (DIALECTS.md allows a subrange or alias member). Actual: `1:15 Member 'r' of STRUCT OVERLAP 'U' has an initial value: ...`,
  at the line of the subrange, not of the member. Also `ARRAY OF SR` and `D : INT := 4`; a STRUCT holding a `SR` is accepted.
- Sets: STRUCT OVERLAP default and iec-3, UNION in the TwinCAT set.
- Cause: the type defaults are copied onto the member (`src/frontend/type-defaults.ts:215`) before `src/semantic/union.ts:249` looks for a written one.
- Fix: do not fill members of a UNION.

### F20. A constant of an ARRAY type beside a list is refused in an ARRAY initializer
```
TYPE T : ARRAY[0..1] OF INT; END_TYPE
VAR_GLOBAL CONSTANT KT : T := [4,5]; END_VAR
... b : ARRAY[0..1] OF T := [KT, [8,9]];
```
- Expected: accepted: each element has its own value, and `[2(KT)]` or `[t, 2((a := 9))]` with a STRUCT work. Actual, all sets: `Initializer for 'b' mixes nested and flat
  values. Either give every element its own list, or write the whole array flat.`
- Cause: every element that is no literal list counts as flat (`src/semantic/analyzer.ts:4441`).
- Fix: count an element whose type is the ARRAY element type as nested.

## Class 4

### F10. A bit selected by a name is checked for nothing
```
PROGRAM Main
VAR w : WORD; r : REAL := 1.0; b : BOOL; END_VAR
VAR CONSTANT k : INT := 20; END_VAR
w.k := TRUE; b := w.r;
END_PROGRAM
```
- Expected: `w.k` as `w.20` (`Bit index 20 is out of range for type WORD (0..15)`), `w.r` refused, and under iec-3 the form itself refused or
  recorded: Ed. 3 selects a bit by an unsigned integer literal only.
- Actual, all sets: accepted silently. The write is lost and the read is FALSE. An INT variable of 20 or -1 does the same; for a negative index or one
  from 64 up the generated `1ULL << k` is undefined in C++.
- Cause: `reportUnknownMember` (`src/semantic/type-checker.ts:3645`) marks any variable or constant of that name as a bit index, whatever its
  type and value; `bitIndexCode` (`src/backend/codegen.ts:18939`) emits it unchecked.
- Fix: need an integer, fold a constant and use the literal's range check, and fault at run time for a variable. No feature gates the form today.

### F11. ARRAY[*, 0..1] is accepted and its fixed bounds are ignored
```
FUNCTION F : INT VAR_IN_OUT a : ARRAY[*,0..1] OF INT; END_VAR F := a[0,5]; END_FUNCTION   (* called with ARRAY[0..1,3..5] *)
```
- Expected: an error, `*` stands for every dimension or none (Ed. 3 `Array_Conformand`). Actual, all sets: accepted; binds an array of any bounds, returns a[0,5].
- Cause: one `*` makes the whole type variable-length (`src/frontend/ast-builder.ts:2284`).
- Fix: refuse the mix where the dimensions are built.

### F21. `=` of two different STRUCT types compares only the left one's members
```
TYPE S : STRUCT a : INT; END_STRUCT; T : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR s : S; t : T := (b := 5); r : BOOL; END_VAR
r := s = t;
END_PROGRAM
```
- Expected: an error, as `s := t` is. Actual (default, TwinCAT): TRUE, no warning; with other member names g++ `'const struct strucpp::T' has no member named 'A'`.
- Cause: only `leftName` is looked at once both sides are STRUCTs (`src/semantic/type-checker.ts:26763`).
- Fix: refuse when the two names, aliases resolved, differ.

## Class 5

### F22. A repeated value gives its warning once per copy
`a : ARRAY[0..99] OF USINT := [100(-1)]` prints `The constant expression is -1, outside USINT (0..255): it wraps` 100 times, all with
one position. Cause: `warnOverflowAt` (`src/semantic/type-checker.ts:11080`) runs per copy of the repeated value. Fix: report a position once.

### F23. Whole ARRAY[*] assignment of another length: the fault names no place
`v := w` with two `ARRAY[*]` in-outs of 2 and 4 elements ends with a plain `std::out_of_range`: `Array lengths differ in a whole-array assignment`, without the variable, POU and
line other faults give. Cause: `view_length_fault` (`src/runtime/include/iec_array.hpp:693`) takes no site.

### F24. A FOR over a member or element gives parse errors
`FOR s.i := 0 TO 3 DO` and `FOR a[0] := ...`: Ed. 3 allows only a variable name, so the refusal is right, but it reads ``Expected `Assign`, found `.` ``, then
``Expected `END_PROGRAM`, found `END_FOR` `` and `Undeclared variable 'i'`. One message saying that a FOR control variable is a plain variable would do.

## Covered without a finding

529 small programs, many in two or three dialect sets, plus 8 test files; 230 of the programs were also run with ASan and UBSan, whose only report
is the shift of F10.
- Initial values: repetition (nested, of rows, of STRUCTs and FBs, of expressions, count 0, `1_1`, `16#2`), flat and nested lists up to 4 dimensions, partial lists of elementary,
  STRING, TIME and enumeration values, nested STRUCT defaults, unknown or repeated members, too many values in declarations, constant values outside a subrange.
- Copies: whole ARRAYs and STRUCTs, bounds and sizes that differ, elements onto themselves, aliases of aliases, arrays of arrays, SEL, MUX and MOVE, results of FUNCTION, METHOD
  and PROPERTY, output and input bound to one variable, EN and ENO, VAR_TEMP, VAR_INST, VAR_STAT, RETAIN, globals of files and of a CONFIGURATION.
- ARRAY[*]: one and two dimensions, STRUCT, named ARRAY and subrange elements, members and rows as arguments, interfaces, outputs, bounds functions, index faults,
  places where it is not allowed.
- Bits: elements, members, results, references, pointers, FB inputs and outputs, bit 63, signed types, range of a literal index, a bit as in-out.
- UNION and STRUCT OVERLAP: nested, with BIT STRUCTs, STRINGs, pointers, initial values, inputs, results. TwinCAT: inline subranges and enumerations, EXTENDS, FB_init, BIT.
- Libraries: STRUCT, ARRAY, subrange and overlap types, defaults, initializers, in-outs, results, constants, index faults.
- Seen and left out, as already known: a constant index outside the ARRAY faults only at run time (F202), `ARRAY[*]` stops at 3 dimensions with a clear message, and
  partial access `%X`, `%B`, `%W` is not implemented (IEC_COMPLIANCE).
- Not covered: tasks running in parallel, forcing, the debugger.
