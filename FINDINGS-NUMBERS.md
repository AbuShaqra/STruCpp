# HUNT: numbers (integers, REAL, bit strings, TIME and dates; arithmetic, conversions, overflow, literals, constant folding)

Base: `fix/findings-open-leftovers` at `2dd0d1a4`. Nothing is fixed here. Every program below was compiled, built with g++ (C++17, `-O0`) and run
in the default set, under `--dialect iec-3` and with the TwinCAT set, and again on `fix/cloud-packages` at `b8276dd0`: the results are the same.
A result that differs by set says so. Line numbers are those of `2dd0d1a4`.

Class: 1 wrong value, crash or race; 2 fails in g++; 3 correct code refused; 4 wrong code accepted; 5 wording.
`...` in a program is `PROGRAM Main VAR <declarations> END_VAR <body> END_PROGRAM`; `f : T := x` alone is a field of a STRUCT type, read from an instance.
The text of Ed. 3 was not at hand: what it requires is quoted from memory or from `docs/IEC_COMPLIANCE.md`. A cause marked *inference* was read from
the source, not proven by a changed build.

## Summary

| # | Class | Finding |
|---|-------|---------|
| 1 | 1 | A typed `16#` literal above 2^53 is corrupted in a STRUCT default (`ULINT#16#FFFFFFFFFFFFFFFF` is 384) |
| 2 | 1 | Typed literals lose their type in a STRUCT default: UDINT does not wrap, REAL is computed as LREAL |
| 3 | 1 | ADD, SUB, MUL, ABS, MAX, EXPT give another value in ARRAY, STRUCT, FB and TYPE initial values than in a statement |
| 4 | 1 | A comparison or CASE with an untyped literal above the LINT maximum is wrong when the other side is negative |
| 5 | 1 | REAL stored in an integer without a conversion is undefined behaviour when out of range, and slips past the subrange check |
| 6 | 1 | Dates: years 0000 to 0099 become 1900 to 1999; an LDT literal outside its range wraps silently |
| 7 | 1, 4 | A typed integer literal takes a REAL payload (`INT#1.0E10` is -7168); `BOOL#2` is TRUE |
| 8 | 1 | INT -32768 / -1 is -32768 in a DINT, though the arithmetic is DINT |
| 9 | 1, 2 | TIME + LTIME as a default of a TIME: nanoseconds stored as milliseconds, or a g++ error |
| 10 | 1 | FOR of a DINT or LINT up to its maximum overflows with undefined behaviour |
| 11 | 1 | An ARRAY bound does not wrap as the same typed constants do elsewhere |
| 12 | 2 | Minus before a negative typed literal in a STRUCT default |
| 13 | 2, 4 | AND, OR, XOR of a REAL fail in g++; NOT of a REAL is accepted |
| 14 | 2, 4 | Calls inside ARRAY, STRUCT, FB and TYPE initial values are not checked |
| 15 | 2 | An LTIME literal passed to a TIME input of a FUNCTION |
| 16 | 3 | A subrange bound that starts with a parenthesis, or a call, is a syntax error |
| 17 | 3 | `5 MOD 3`, `MAX(5, 6)`, `ABS(5)`, `ADD(1, 2)` into UDINT or ULINT are refused |
| 18 | 4 | A negative typed constant in an unsigned element, field or TYPE default is accepted silently |
| 19 | 4 | Dates and times that do not exist are accepted (`D#2024-02-30`) |
| 20 | 4 | Durations with a repeated or misplaced unit are accepted (`T#1s1s`) |
| 21 | 4 | A REAL literal outside the REAL range becomes infinity silently |

2, 3, 9, 12, 14 and 18 have one root: an initial value inside an ARRAY, STRUCT, FB or TYPE is not typed as a plain variable's initial value is.
Fixing that once should remove most of them.

## Class 1

### 1. A typed based literal above 2^53 in a STRUCT default

| Program | Expected | Actual |
|---|---|---|
| `f : LWORD := LWORD#16#FFFF000000000001` | 18446462598732840961 | 18446462598732840000 |
| `f : ULINT := ULINT#16#FFFFFFFFFFFFFFFF` | 18446744073709551615 | 384 |
| `f : LINT := LINT#16#20000000000001` | 9007199254740993 | 9007199254740992 |

No message. Also inside an ARRAY default of a STRUCT field (`[2(LWORD#16#FFFF000000000001)]`) and in a larger expression (`LWORD#16#FFFF000000000000 OR BYTE#1`).
The untyped literal, the decimal typed one, a TYPE default, a variable's ARRAY initializer and a statement are right.
**Cause:** `typedDecimalPayload` (`src/backend/type-codegen.ts:252`) strips the prefix of a decimal payload only. For a based one `literalToCpp` (`:1318`) hands
`LWORD#16#...` to `formatIntegerLiteral` (`src/backend/codegen-utils.ts:281`), which does not know the form and falls back to `String(value)`, a rounded double.
**Fix:** strip the prefix of any payload, based ones included, and lower it as the expression path does; let `formatIntegerLiteral` fail rather than round.

### 2. Typed literals lose their type in a STRUCT default

| Program | Expected (statement, initial value, constant) | Actual |
|---|---|---|
| `f : LINT := UDINT#1 - UDINT#2` | 4294967295 | -1 |
| `f : ULINT := UDINT#4294967295 * UDINT#2` | 4294967294 | 8589934590 |
| `f : BOOL := UDINT#1 - UDINT#2 < 0` | FALSE | TRUE |
| `f : LREAL := REAL#0.1` | 0.10000000149011612 | 0.10000000000000001 |
| `f : LTIME := LTIME#1s * REAL#0.1` | 100000001 ns | 100000000 ns |

No message. With VAR_GLOBAL CONSTANTs of the same types in place of the literals the default is right.
**Cause:** `literalToCpp` (`src/backend/type-codegen.ts:1310`) emits the bare number; the body emits `static_cast<IEC_UDINT>(1)`.
**Fix:** cast a typed literal there as the body does. That also fixes 12.

### 3. Functions compute in another type in composite initial values

```iecst
a : ARRAY[0..0] OF DINT := [ADD(SINT#100, SINT#100)]; r : DINT;   r := a[0];
```
Expected 200, as `r := ADD(SINT#100, SINT#100)` and `r : DINT := ADD(...)` give. Actual -56, no message.

| Element | Expected | Actual |
|---|---|---|
| `MUL(INT#1000, INT#1000)` in a DINT | 1000000 | 16960 |
| `ABS(U1 - U3)` with UINT constants 1 and 3 in a DINT | 2 | 65534 |
| `MAX(U1 - U3, 5)` in a DINT | 5 | 65534 |
| `EXPT(W1, 2)` with a REAL constant 1.1 in an LREAL | 1.2100000381469727 | 1.210000052452088 |

ADD, SUB and MUL are wrong in STRUCT defaults, TYPE defaults, structure, ARRAY and FB initializers, with literals and constants. ABS, MAX and EXPT are wrong with global
constants in ARRAY, structure and FB initializers and TYPE defaults.
**Cause:** in a statement the call becomes `iec_add<DINT_t>(...)`, and `U1 - U3` becomes `iec_sub<DINT_t>(...)`; here the generated code is `ADD(IEC_SINT, IEC_SINT)` and `ABS(K1 - K2)`.
The result type the checker marks on an expression is missing, as these values only pass `checkInitialValueOperators` (`src/semantic/type-checker.ts:2569`) and are never inferred (*inference*).
**Fix:** infer each element and field value with its declared type as the target, as a variable's initial value is.

### 4. Literals above the LINT maximum compare as unsigned

| Program (`l : LINT := -1`) | Expected | Actual |
|---|---|---|
| `b := -1 < 18446744073709551615` | TRUE | FALSE |
| `b := l < 9223372036854775808` | TRUE | FALSE |
| `b := GT(l, 9223372036854775808)` | FALSE | TRUE |
| `b := l = 18446744073709551615` | FALSE | TRUE |
| `CASE i OF 18446744073709551615:` with an INT -1 | no match | matches |

No message in any set, `iec-3` included. The typed literal (`l < ULINT#9223372036854775808`) is right with a warning in the default set, and refused under `iec-3`.
The TwinCAT set compares the typed one as LINT, with a warning; for it only the missing warning is a finding. SINT, INT and DINT operands behave alike.
`r := 10000000000000000000 / l` with l = -2 divides unsigned and gives 0 without a word.
**Cause:** `mixedSignPair` (`src/semantic/type-checker.ts:37873`) skips an untyped literal as the unsigned side (`constant(one)`), so no by-value compare is marked,
and the literal is emitted as `...ULL` (`src/backend/codegen-utils.ts:295`), which makes C++ compare unsigned.
**Fix:** treat an untyped constant above 2^63-1 as a ULINT in `mixedSignPair`, and in CASE labels (a label the selector's type cannot hold never matches).

### 5. REAL into an integer without a conversion

| Program | Actual |
|---|---|
| `r : INT; d : REAL := 1.0E10;   r := d;` | 0 |
| `r : DINT; d : LREAL := 1.0E10;   r := d;` | -2147483648 |
| `s : INT(0..10) := 5; d : LREAL := 1.0E30;   s := d;` | 0 stored, no fault |
| `s : INT(0..10) := 5; d : LREAL := -0.5;   s := d;` | fault `Value 0 outside 0..10 stored in S` |

UBSan reports each of the first three: `1e+10 is outside the range of representable values of type 'short int'`, so the value depends on the target processor.
The literal `r := 1.0E10` gives 32767 and `REAL_TO_INT(d)` saturates. The compliance document keeps "truncates" for the implicit store as an open question, but says nothing of a value out of range.
In the third program the value should fault; in the fourth, -0.5 truncates to 0, which is inside 0..10, and the message contradicts itself. The store gives the narrowing warning only for a plain INT, not for the subrange.
**Cause:** plain `static_cast<T>` of the operand in `src/runtime/include/iec_var.hpp:205` and `:286`; `subrange_below` (`iec_std_lib.hpp:2131`) casts a REAL to `unsigned long long`.
**Fix:** a saturating truncation for REAL to integer, as `TRUNC_<int>` has; in `iec_subrange_store` truncate a REAL first, and compare a value past 64 bits as a REAL.

### 6. Dates outside what the parser holds

| Program | Expected | Actual |
|---|---|---|
| `LDATE#0024-06-01` | year 24, or an error | `TO_STRING` gives `LDATE#1924-06-01` |
| `LDATE#0099-01-01` | as above | the same value as `LDATE#1999-01-01` |
| `LDT#2300-01-01-00:00:00` | an error: past 2262-04-11 | -8032952073709551616 (a date in 1715) |
| `LDT#1600-01-01-00:00:00` | an error: before 1677-09-21 | 6770648073709551616 (a date in 2184) |

No message. An LTIME literal out of range is refused.
**Cause:** `Date.UTC` reads a year from 0 to 99 as 1900 + year (`src/project-model.ts:516`, `:572`); only the 32-bit types have a range check (`temporal32LiteralRefusal`, `src/semantic/analyzer.ts:620`).
**Fix:** build the date with `setUTCFullYear`, or count the days directly; refuse an LDT literal outside the 64-bit nanosecond range. `LDATE_TO_LDT(LDATE#9999-12-31)` wraps too; that one is a run-time value.

### 7. A typed integer literal with a REAL payload (also 4)

| Program | Actual |
|---|---|
| `r : INT;   r := INT#1.0E10;` | -7168 |
| `r : INT;   r := INT#4.0E4;` | -25536 |
| `r : INT;   r := INT#5.7;` | 5 |
| `r : BYTE;   r := BYTE#1.5;` | 1 |
| `r : BOOL;   r := BOOL#2;` (also `BOOL#0.5`, and `r := 2`) | TRUE |

Expected: an error in every set. `INT#` takes an integer (Ed. 3 `Int_Literal`), BOOL# only 0, 1, FALSE and TRUE. No message, `iec-3` included. `INT#40000` is refused correctly.
**Cause:** the token takes a fraction and an exponent after every prefix (`src/frontend/lexer.ts:573`); `validateTypedLiteralRange` (`src/semantic/analyzer.ts:4973`) returns when the payload is no integer, and has no range for BOOL.
**Fix:** in `validateTypedLiteralRange` refuse a REAL payload on an integer, bit string or BOOL prefix, and a BOOL payload other than 0 and 1. The untyped `r := 2` into a BOOL deserves at least a warning.

### 8. The minimum divided by -1

`r : DINT; i : INT := -32768; j : INT := -1;   r := i / j;` gives -32768. Expected 32768: `i * j`, `-i`, `i / -1` and `i / DINT#-1` all give it, as SINT and INT arithmetic is computed in DINT
(`docs/IEC_COMPLIANCE.md`, Arithmetic). SINT -128 / -1 is -128 in the same way, and `INT#-32768 / INT#-1` too. DINT and LINT wrap as documented.
**Cause:** `iec_div` (`src/runtime/include/iec_std_lib.hpp:2213`) casts the negated value to `decltype(a / b)`, which is the wrapper's own type for two INTs (*inference*).
**Fix:** return the promoted type.

### 9. TIME + LTIME as the default of a TIME (also 2)

```iecst
TYPE A : TIME := T#5s + LTIME#5s; END_TYPE      a : A; r : TIME;   r := a;
```
Expected 10000 ms with the conversion warning, as `r := T#5s + LTIME#5s` gives, or an error under `iec-3`. Actual 1410065408 ms (10^10 ns cut to 32 bits), no message in any set.
As a STRUCT field default (`f : TIME := T#5s + LTIME#5s`) it fails in g++: `could not convert ... from 'long long int' to 'strucpp::IEC_TIME'`. An ARRAY initializer fails in g++ too.
`LTIME#5s` and `LTIME#5s * 2` as the TYPE default warn and convert, so only the sum of the two types is missed.
**Cause:** the result type of the mixed sum is not known where the default is graded (*inference*); `convertLtimeInPlace` (`src/semantic/type-checker.ts:5159`) is then never reached.
**Fix:** type the default as in finding 3.

### 10. FOR over a DINT or LINT up to its maximum

`FOR i := 9223372036854775806 TO 9223372036854775807 DO` with a LINT: UBSan reports `signed integer overflow: 9223372036854775807 + 1`. A DINT up to 2147483647 is
reported too. That such a loop never ends follows from the wrap the documentation describes for `TO 0 BY -1`; the undefined behaviour is against the promise in the Arithmetic row.
**Cause:** `set(get() + 1)` in `operator++` (`src/runtime/include/iec_var.hpp:373`), used by the loop (`src/backend/codegen.ts:14684`). The same loop with `BY 1` is clean.
**Fix:** add in the unsigned type, as the step's `+=` does. A warning when a constant end is the maximum of the control variable's type would help: such a loop never ends.

### 11. ARRAY bounds do not wrap

| Program | Elsewhere | Actual bound |
|---|---|---|
| `a : ARRAY[UDINT#1 - UDINT#2..UDINT#1 - UDINT#2] OF BOOL;` | 4294967295 | -1 |
| `a : ARRAY[DINT#2147483647 + 1..DINT#2147483647 + 1] OF BOOL;` | -2147483648 | 2147483648 |

`LOWER_BOUND(a, 1)` was read. A statement, a constant and a CASE label (`UDINT#1 - UDINT#2:` matches 4294967295) all wrap. No message.
A value of a `DINT` enumeration computed that way (`(a := 1, b := K + K)`, K = 2147483647) reaches g++: `enumerator value '4294967294' is outside the range`, which belongs to package 8B.
**Cause:** the folders compute with no type (`src/semantic/array-bounds.ts:1352`, `:2495`, `:3411`).
**Fix:** a typed constant that overflows in a bound is nearly always a mistake: refuse it rather than wrap it.

## Class 2

### 12. Minus before a negative typed literal

`f : INT := -INT#-5` and `f : REAL := -REAL#-1.5` in a STRUCT fail: `lvalue required as decrement operand`. Expected 5 and 1.5, as in a statement and in an ARRAY initializer.
FINDINGS-STDLIB.md F12 is the same C++ fault for LTIME in a statement; this is another place.
**Cause:** `unaryExprToCpp` (`src/backend/type-codegen.ts:1644`) returns `-${operand}` and the operand is `-5`. **Fix:** as 2, or parentheses.

### 13. AND, OR, XOR and NOT of a REAL (also 4)

`d := a AND w` (a REAL, w a DWORD), `b := a AND b` with a BOOL, `w := w OR 1.5` and `a AND 3` pass the check in every set and fail in g++: `no match for 'operator&'`.
Expected the refusal TIME and STRING get. `x := NOT a` of a REAL builds and gives 1 for 0.0, silently for a REAL target.
**Cause:** `refuseLogicalOperandKinds` (`src/semantic/type-checker.ts:8885`) looks for date and time operands only. **Fix:** add ANY_REAL there and to the check of NOT.

### 14. Calls in composite initial values are not checked (also 4)

As an element of an ARRAY initializer; the same in STRUCT, FB and TYPE initial values. Constants: `I : INT := 5`, `T : TIME := T#1s`.

| Element | Expected (statement) | Actual |
|---|---|---|
| `SQRT(I)` in a REAL, `TRUNC(I)` in a DINT | the value; refused under `iec-3` | `no matching function for call to 'SQRT(const IEC_INT&)'` |
| `LTIME_TO_LINT(T)` in a LINT, `MAX(T, LTIME#2s)` in an LTIME | 1000000000 and 2 s | g++ error |
| `MAX(I, T)`, `REAL_TO_INT(T)`, `SHL(1.5, 1)`, `ABS('a')`, `ABS(LTIME#-1s)` | refused | g++ error |
| `T / T` in an INT | refused | g++ error |
| `SHL(I, 1)` under `iec-3` | refused (Table 30) | 10, no message |

FINDINGS-STDLIB.md F10 reports the duration functions in these places; this is every other function.
**Cause:** `checkInitialValueOperators` (`src/semantic/type-checker.ts:2569`) visits calls for `checkInitialBoundCall` and `refuseRealModCall` only; argument types are never compared with the registry.
**Fix:** as 3: infer the value as an ordinary expression.

### 15. An LTIME literal as a TIME input of a FUNCTION

`FUNCTION F : TIME VAR_INPUT x : TIME; ...`, `r := F(LTIME#5s);`: the warning `Cannot pass LTIME to an input of type TIME without a conversion`, then g++ `no matching function for call to 'IECVar<IecTemporal32<0>>::IECVar(long long int)'`.
Expected 5000. An LTIME variable, a METHOD and a FUNCTION_BLOCK input are converted. Default and TwinCAT sets; `iec-3` refuses it correctly.
**Cause:** the literal argument is emitted as a raw `long long` and wrapped in IEC_TIME. **Fix:** `convertLtimeInPlace` for such an argument, as for a store.

## Class 3

### 16. Subrange bounds that start with a parenthesis, or a call

`s : INT((1 + 1)..5)`, `TYPE S : INT(MAX(1, 2)..5)` and `TYPE S : INT(-(1 + 1)..5)` are syntax errors (``Expected `RParen`, found `..` ``, ``Unexpected `(` after `(` ``) in every set.
Expected: accepted. A bound is a constant expression, `INT(A + B..10)` and `INT(2..(A + B))` are taken, and an ARRAY bound takes all of these forms.
**Cause:** `isSubrangeAhead` (`src/frontend/parser.ts:1194`) stops at the first `)`, and at the comma inside the call. **Fix:** count the parentheses in that lookahead.

### 17. Untyped constants into UDINT and ULINT

`r : UDINT;   r := 5 MOD 3;` is refused: `Cannot assign INT to UDINT`. The same for `MAX(5, 6)`, `ABS(5)`, `ADD(1, 2)`, `MOD(5, 3)`, `MOVE(5)`, and into a ULINT `18446744073709551615 MOD 10` and `2 ** 64 - 1`; in every set.
`5 / 3`, `5 - 3`, `LIMIT(1, 2, 3)`, `SEL(TRUE, 1, 2)`, `MUX(1, 1, 2)` and `SHL(1, 3)` are accepted, and into a DWORD so are the refused MOD, MAX, ABS, ADD and MOVE. Into a UINT they are accepted with a false warning (`Implicit narrowing conversion from INT to UINT`).
**Cause:** the constant adapts only when `untypedIntegerConstant` (`src/literal-utils.ts`, operator switch near `:315`) knows it, asked at `src/semantic/type-checker.ts:25907`; it has no MOD and no calls, and a power above 64 bits is unknown.
**Fix:** add MOD, and the numeric functions of constant arguments.

## Class 4

### 18. A negative typed constant in an unsigned element

`f : ULINT := INT#-1`, `a : ARRAY[0..0] OF ULINT := [INT#-1]` and `TYPE A : ULINT := INT#-1` are accepted silently and give 18446744073709551615, `iec-3` included.
`r : ULINT := INT#-1` as a variable is refused in every set (`Cannot assign INT to ULINT`). With a named constant only the STRUCT default warns, and not under `iec-3`.
**Cause:** `gradeInitializerElement` (`src/semantic/type-checker.ts:4823`) refuses untyped negative constants only. **Fix:** refuse a signed type into an unsigned one there too.

### 19. Dates and times that do not exist

| Program | Actual |
|---|---|
| `D#2024-02-30`, also `D#2023-02-29` | 1 March |
| `D#2024-13-45` | 14 February 2025 |
| `TOD#01:99:99` | 02:40:39 |
| `DT#2024-01-01-24:00:00` | 2 January |
| `LTOD#99:00:00` | 99 hours |

No message in any set, for the long types too. Expected: an error. `TOD#24:00:00` is refused.
**Cause:** `Date.UTC` carries over (`src/project-model.ts:511`, `:556`); nothing checks month, day, hour, minute or second, and LTOD has no range check.
**Fix:** compare the parsed fields with those of the resulting date, minutes and seconds with 59, and give LTOD the check TOD has.

### 20. Units of a duration

`T#1s1s` (2000 ms), `T#1s1h`, `T#1ms1s` and `T#1.5h30m` are accepted in every set, as are the LTIME forms. As I recall Ed. 3 (Table 8 and its grammar), the units come in descending order, each once, with a fraction only in the last one.
**Cause:** the token repeats any unit (`src/frontend/lexer.ts:522`) and `exactTimeLiteralNanoseconds` (`src/project-model.ts:605`) adds them up.
**Fix:** check the order in the analyzer. What TwinCAT takes was not measured; if it takes one of these, that needs a decision.

### 21. REAL literals past the REAL range

`r : REAL;   r := 3.5E38;`, `r := 1.0E300` and `r := REAL#1.0E39` give infinity without a word, in every set. `1.8E308` is refused (`outside the LREAL range`), and an integer literal that does not fit warns.
`LREAL#1.0E309` gives infinity too.
**Cause:** `validateRealLiteralRange` (`src/semantic/analyzer.ts:4895`) skips typed literals and knows the LREAL range only.
**Fix:** refuse `REAL#` and `LREAL#` past their range, and warn for an untyped literal stored in a REAL that cannot hold it.

## Questions, not reported as bugs

- **Q1** `a ** 2` of a REAL gives 1.210000052452088 in an LREAL where `EXPT(a, 2)` gives 1.2100000381469727: the operator computes in double, the function in REAL.
- **Q2** `CASE x OF 1000:` with a SINT, or `-1:` with a USINT, can never match and gives no message.

## Covered without a finding

- `+ - * / MOD`, unary minus, MAX, MIN, ABS and conversions of all eight integer types at their limits, up to three levels deep, against a reference computed with big integers: about 1,270 random expressions as variables,
  typed literals, local and global constants, initial values and arguments. Outside the STRUCT defaults of 2 and 12 every value matched. DINT with UDINT and LINT with ULINT were left out (FINDINGS-STDLIB.md F4).
- The same for 280 expressions through VAR_IN_OUT, FUNCTION and FUNCTION_BLOCK inputs, METHODs with `THIS`, STRUCT members, ARRAY elements, aliases, REF_TO and subranges: no difference; 40 of them ran under UBSan without a report.
- 220 such expressions as CASE label, enumeration value, subrange bound and ARRAY bound, bit string functions included: only 11 and 16.
- Conversions: saturation, rounding at .5 and just below, NaN and infinity through `TO_<int>`, sign and width changes, BOOL.
- Integer literals: bases, underscores, signs, each type's limits; untyped constants past DINT; the wrap warnings.
- TIME, LTIME, DATE, TOD, DT and long forms: sums, differences, products with integers and REALs, quotients, MOD, comparisons across lengths, conversions, wraps, TO_STRING, literal limits and fractions.
- Mixed-sign comparisons of variables in all three sets.

## Method

A script checked each program alone, built those that passed in batches with one C++ file, split a failing batch until the program stood alone, and ran them. About 25,000 program runs: some 23,000 generated from the
expressions above, the rest written by hand; 88 reduced ones, all those in this file, were run again in the three sets on both branches. UBSan with `float-cast-overflow` ran on part of them in the default set.
Not covered: libraries, test files (`--test`), IL, threaded builds, CONFIGURATION globals and PROPERTY accessors beyond a single program, `--strict` beyond the random expressions.
