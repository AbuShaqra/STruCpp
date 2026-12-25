# HUNT: standard functions and function blocks

Base: `fix/findings-open-leftovers` at `2dd0d1a`. Nothing is fixed here. Unless a finding says otherwise it was reproduced
in the default set, under `--dialect iec-3` and with the TwinCAT set, compiled with g++ (C++17, `-O0`) and run.

Class: 1 wrong value, crash or race; 2 fails in g++; 3 correct code refused; 4 wrong code accepted; 5 wording.
`...` in a program is `PROGRAM Main VAR <declarations> END_VAR <body> END_PROGRAM`. Points marked *inference* were read from the
source, not proven by a changed build. The standard's text was not at hand: table numbers are cited from memory or from the comments in the repository.

## Summary

| # | Class | Finding |
|---|-------|---------|
| F1 | 1, 2, 4 | The typed time functions (`ADD_TIME`, `SUB_TIME`, `MUL_LTIME`, `CONCAT_DATE_TOD`, ...) are not checked at all: named arguments are swapped, correct calls fail g++, wrong calls pass |
| F2 | 1 | `DIV_LTIME` by 0, and of the minimum by -1, ends the process with SIGFPE |
| F3 | 1 | `MUX` cuts a selector wider than INT to 16 bits and selects the wrong input |
| F4 | 1 | `DIV` and `MOD` (and `/`, `MOD`) of a negative DINT and a UDINT give a wrong value without a warning |
| F5 | 1 | `NEG` of an unsigned value differs from unary `-` |
| F6 | 1 | A CASE label `2 ** -1` does not match the value `2 ** -1` has everywhere else |
| F7 | 1 | LTIME `*`, `ADD_LTIME`, `MUL_LTIME` and REAL to TIME/LTIME conversions have C++ undefined behaviour on overflow |
| F8 | 2 | `AND`, `OR`, `XOR` as functions fail g++ when a BOOL variable stands beside a comparison, a bit access or a NOT |
| F9 | 2 | `ADD`, `SUB`, `MUL`, `DIV`, `MOD` and `MAX`/`MIN` of 3 or more inputs fail g++ with a subrange beside another type |
| F10 | 2 | `ADD`, `SUB`, `MUL`, `DIV` of durations fail g++ in STRUCT defaults, TYPE defaults, array and FB initializers |
| F11 | 2 | `MAX` of two LTIME literals fails g++ |
| F12 | 2 | `-LTIME#-5s` fails g++ |
| F13 | 2 | Every conversion of a number to WSTRING, and of a WSTRING to a date or time, fails g++ |
| F14 | 2 | A STRING beside a WSTRING in CONCAT, FIND, INSERT, REPLACE passes the check and fails g++ |
| F15 | 2 | TIME, DATE, TOD, DT to CHAR or WCHAR pass the check and fail g++ |
| F16 | 3 | MAX, MIN, LIMIT and all comparison functions refuse TOD and DT |
| F17 | 3 | `a ** b ** c` is a syntax error |
| F18 | 3 | `f(NOT q => x)` is a syntax error |
| F19 | 3 | `MOD`, `AND`, `OR`, `XOR`, `NOT` as functions are refused in an ARRAY bound; as the first word of a CASE label they are a syntax error |
| F20 | 4 | Shift counts and the MUX selector accept BOOL, bit strings and REAL |
| F21 | 4 | BOOL mixes with integers in MAX, MIN, SEL, MUX and the comparisons without a word |
| F22 | 4 | ABS, NEG-like numeric functions accept a bit string |
| F23 | 4 | `NE` accepts three inputs |
| F24 | 4 | A constant negative shift count is accepted; SHL and ROL treat a negative count differently |
| F25 | 4 | Conversions without a meaning are accepted and give a day count as nanoseconds |
| Q1-Q3 | - | Timer and string edge cases that need a decision, not reported as bugs |

## Class 1

### F1 The typed time functions are not checked (1, 2 and 4)

`ADD_TIME`, `SUB_TIME`, `MUL_TIME`, `DIV_TIME`, `ADD_LTIME`, `SUB_LTIME`, `MUL_LTIME`, `DIV_LTIME` and `CONCAT_DATE_TOD`
(Ed. 3 Tables 35 and 36; `docs/IEC_COMPLIANCE.md` lists them as supported).

**Wrong value**, silently:

```iecst
r : TIME;   r := SUB_TIME(IN2 := T#2s, IN1 := T#5s);
```
Expected T#3s (3000). Actual 4294964296: the arguments are passed in the order written. A name that does not exist is taken
too: `ADD_TIME(IN1 := T#1s, XX := T#2s)` is 3000 with no message.

**Correct code that fails g++ or is refused** (`l : LTIME; t : TIME`):

| Program | Actual |
|---|---|
| `r := ADD_LTIME(l, LTIME#1s)`, also `SUB_`, `MUL_`, `DIV_LTIME` with an LTIME literal first or second | `no matching function for call to 'ADD_LTIME(IEC_LTIME&, long long int)'` |
| `r := ADD_LTIME(l, t)`, `MUL_LTIME(t, 2)` (TIME converts to LTIME implicitly) | `no matching function` |
| `r := ADD_LTIME(l, l) + t`, `b := ADD_LTIME(l, l) > t` | `no match for 'operator+'` |
| `s := TO_STRING(ADD_TIME(t, t))`, `d := TO_DINT(ADD_TIME(t, t))` | `no matching function for call to 'TO_STRING(IEC_TIME)'` |
| `r := DIV_TIME(IN2 := 2, IN1 := t)` | refused: `DIV_TIME takes a duration and a number: got INT and TIME` |

**Wrong code that passes the check**: `i := ADD_TIME(t, t)`, `r := ADD_TIME(t, i)`, `ADD_TIME(t)`, `ADD_TIME()`, `ADD_TIME(t, t, t)`,
`ADD_TIME(td, t)` with a TOD, `CONCAT_DATE_TOD(td, d)`, `STRING := ADD_TIME(t, t)`, `MUL_TIME(t, s)` with a STRING: all fail in g++.
`MUL_TIME(t, b)` with a BOOL, `LREAL := ADD_LTIME(l, l)` and `DINT := MUL_LTIME(l, 2)` (cut to 32 bits) build and run without a word.

**Cause.** The names are in no registry with parameters: `src/semantic/runtime-functions.ts:13` (`RUNTIME_CALLABLE_NAMES`) only stops the
"undeclared function" error (`analyzer.ts:11928`, `type-checker.ts:4761`). So no argument, count or result type is checked, the result
type is unknown, and codegen emits the call as written (`codegen.ts`, `// 4. Default: emit as-is`), without reordering named arguments.

**Fix.** Treat them as the other names of Table 35: add the eight to `TABLE35_FUNCTIONS` (`src/semantic/table35-functions.ts`; MUL and DIV
as the overloaded forms at `type-checker.ts:8657`), so they are built as `+ - * /`, and give `CONCAT_DATE_TOD` a registry entry with parameters and result.
This also fixes F2. The other names of `RUNTIME_CALLABLE_NAMES` that a user can call have the same gap.

### F2 DIV_LTIME ends the process

```iecst
r, l : LTIME := LTIME#5s; z : INT;   r := DIV_LTIME(l, z);
```
Expected the run-time fault that `l / z` and `DIV_TIME` raise (`Division by zero in MAIN, line 2`). Actual: SIGFPE, no message.
`DIV_LTIME(LTIME#-9223372036854775808ns, -1)` with variables is a SIGFPE as well (`l / z` gives the wrapped minimum), and a REAL
divisor of 0.0 gives -9223372036854775808 where `DIV_TIME` faults.
**Cause:** `src/runtime/include/iec_time.hpp:107` divides unguarded; `codegen.ts:22383` guards the name `DIV_TIME` only, and only for positional arguments of a 32-bit duration.
**Fix:** with F1, or extend that branch to `DIV_LTIME`.

### F3 MUX cuts a wide selector to INT

```iecst
r : INT; k : DINT := 65536;   r := MUX(k, 10, 20, 30);
```
Expected 30: a selector out of range takes the last input here (`MUX(9, ...)` and `MUX(-1, ...)` do). Actual 10. `k := 65537` gives 20, `LINT#4294967297` gives 20.
The only sign is the warning `Argument 'K' of 'MUX' expects INT, got DINT (narrowing)`; it is an error under `--strict`. K is ANY_INT in the standard, so a DINT
selector should not warn either.
**Cause:** the registry declares K as `INT` (`std-function-registry.ts`, `name: "MUX"`) and the runtime takes `IEC_INT k` (`iec_std_lib.hpp:780`).
**Fix:** constraint `ANY_INT`; clamp K to `0..n-1` in its own type before it is narrowed, as `iec_shift_count` does for shifts.

### F4 Division of mixed signs

```iecst
r : LINT; d : DINT := -7; u : UDINT := 3;   r := DIV(d, u);
```
Expected -2: DINT and UDINT both convert to LINT without loss. Actual 1431655763, no warning, also under `iec-3`. `MOD(d, u)` gives 0, expected -1.
`DIV(l, ul)` of a LINT and ULINT gives 6148914691236517203. The operators `d / u` and `d MOD u` give the same values. DINT beside UINT is right (-2).
MAX, MIN and LIMIT of the same operands warn (`compares UDINT and DINT as unsigned`) and the comparisons go by value, so only `/` and `MOD` are silent.
**Cause:** the C++ operands are used as they are (`iec_div`, `iec_mod` in `iec_std_lib.hpp`), so `int` becomes `unsigned int`.
**Fix:** divide a signed and an unsigned 32-bit operand in 64 bits; for 64-bit operands, or where TwinCAT's unsigned result is wanted, give the warning MAX gives. What TwinCAT computes was not verified.

### F5 NEG and unary minus differ

`r : INT; u : USINT := 200; r := NEG(u);` gives 56, `r := -u;` gives -200. `NEG(ui)` of UINT 60000 into a DINT gives 5536, `-ui` gives -60000.
NEG is a vendor function, so its value is not in the standard; the two forms of one operation should agree or NEG should warn.
**Cause:** `iec_std_lib.hpp:2040` computes in the argument's own type; codegen gives the operator a wider type. **Fix:** lower `NEG(x)` to the unary operator.

### F6 CASE label with a negative exponent

```iecst
r, i : INT;   CASE i OF 2 ** -1: r := 1; ELSE r := 2; END_CASE
```
Expected 1: `2 ** -1` is 0 in a statement, an initial value and a constant. Actual 2.
**Cause:** the label is emitted as `std::pow(2.0, -1.0)`, 0.5 (`codegen.ts:19372`); `integerPower` is not set on a label.
**Fix:** set `integerPower` for a CASE label from the selector's type.

### F7 Undefined behaviour on overflow (UBSan)

With `l : LTIME := LTIME#106751d; x : LREAL := 1.0E30`, built with `-fsanitize=undefined,float-cast-overflow`:

| Program | Report |
|---|---|
| `l * 3` | signed integer overflow (generated code) |
| `ADD_LTIME(l, l)`, `MUL_LTIME(l, 3)` | signed integer overflow (`iec_time.hpp:99`, `:104`) |
| `MUL_LTIME(l, x)`, `DIV_LTIME(l, 0.0)` | value outside the range of `long int` |
| `LREAL_TO_TIME(x)`, `LREAL_TO_LTIME(x)` | value outside the range of `long int` (generated code, `iec_std_lib.hpp:1367`) |

`l + l`, `ADD(l, l)`, `T#1s * x` and the integer functions are clean, and the compliance document promises wrapping without undefined behaviour for integers.
Run in the default set only; the values seen at `-O0` are the wrapped or saturated ones. **Fix:** `iec_mul` for LTIME `*`, and `detail::ltime_from_double` for the REAL conversions.

## Class 2

### F8 AND, OR, XOR as functions on BOOL expressions

```iecst
r : BOOL; b : BOOL := TRUE; i : INT := 5;   r := AND(b, i > 3);
```
Expected TRUE. Actual: `no matching function for call to 'AND(IEC_BOOL&, bool)'`. The same with a bit (`OR(b, w.2)`), `XOR(b, NOT b)`, `AND(b, f OR b)`,
the comparison first (`AND(i > 3, b)`), a BOOL FUNCTION beside a comparison (`AND(i > 3, Fb())`), named inputs, three or more inputs, inside IF, in a METHOD, and in a
STRUCT default (`AND(TRUE, 3 > 2)`). `MAX(f, i = 4, b)` of three inputs fails the same way. `AND(b, GT(i, 3))` and `AND(i > 3, i < 9)` build.
**Cause:** the runtime template needs one C++ type (`iec_std_lib.hpp:2342`), a comparison is a raw `bool` and a variable an `IECVar<bool>`;
`castBitwiseCallArgs` (`codegen.ts`) returns early for BOOL. **Fix:** when the call's type is BOOL, cast every argument to `IEC_BOOL`.

### F9 A subrange beside another type

```iecst
TYPE SR : INT(0..100); END_TYPE
r : INT; s : SR := 5; i : INT := 4;   r := ADD(s, i);
```
Expected 9. Actual: `no matching function for call to 'ADD(SR&, IEC_INT&)'`. Also `SUB`, `MUL`, `MOD`, `ADD(s, 1, 1)`, `ADD(s, re)` with a REAL, and
`MAX(s, i, i)` / `MIN` with 3 or more inputs. `ADD(s, s2)` of one subrange, `MAX(s, i)`, `LIMIT`, `MUX`, `SEL` and the comparisons build, and so does `s + i`.
**Cause:** `harmonizeStdFuncArgs` (`codegen.ts:21487`) compares and sizes the arguments by the subrange's name, not its base type (*inference*).
**Fix:** resolve subranges to their base and cast each argument to it.

### F10 Duration arithmetic functions in initial values

```iecst
TYPE S : STRUCT a : TIME := ADD(T#1s, T#2s); END_STRUCT END_TYPE
```
Expected T#3s. Actual: `no matching function for call to 'ADD(TIME_t, TIME_t)'`. Also `SUB`, `MUL(T#1s, 3)`, `DIV(T#2s, 2)`, `ADD_TOD_TIME(...)` (`not declared in this scope`);
as a TYPE's default, in an array initializer (`[2(ADD(T#1s, T#2s))]`) and an FB initializer (`t : TON := (PT := ADD(T#1s, T#2s))`).
A variable's own initial value, a constant and an input's default build, and `T#2s * 2` works everywhere.
**Cause:** the call is turned into the operator by `durationOperator` (`type-checker.ts:8548`, read at `codegen.ts:22343`), which is not set on these initial values (*inference*).
**Fix:** type these initial values as a variable's is typed.

### F11 MAX and MIN of two LTIME literals

`r : LTIME; r := MAX(LTIME#1s, LTIME#2s);` fails: `no matching function for call to 'MAX(long long int, long long int)'`. With one variable, with TIME literals, and `ADD(LTIME#1s, LTIME#2s)` it builds.
**Cause:** an LTIME literal is a raw `long long`; `harmonizeStdFuncArgs` casts literals only beside a variable. **Fix:** emit an LTIME literal argument as `IEC_LTIME(...)`. This is also the literal case of F1.

### F12 Minus before a negative LTIME literal

`r := -LTIME#-5s;` fails: `lvalue required as decrement operand`; so does `l + -LTIME#-5s`. Expected LTIME#5s. `-(LTIME#-5s)`, `l - LTIME#-5s`, `-INT#-5` and `-REAL#-1.5` build.
**Cause:** `generateUnaryExpression` returns `-${operand}` (`codegen.ts:20261`) and the literal starts with `-`, giving `--5000000000LL`. **Fix:** parenthesize an operand that starts with a sign.

### F13 Conversions to and from WSTRING

```iecst
r : WSTRING; i : INT := 5;   r := INT_TO_WSTRING(i);
```
Expected "5". Actual: `call of overloaded 'TO_WSTRING(IEC_INT&)' is ambiguous`. All 15 numeric types, bit strings and BOOL, in both spellings (`TO_WSTRING(i)`).
The date and time types convert to WSTRING correctly. The reverse, `WSTRING_TO_TIME(w)` and to LTIME, DATE, TOD, DT and the long forms, fails with
`no matching function for call to 'iec_raw(IECWStringVar<254>)'`; WSTRING to numbers and STRING to dates and times work.
**Cause:** `iec_std_lib.hpp:1779-1821` has `TO_WSTRING` only for strings and characters, which convert implicitly from a number; `TO_TIME` and its siblings have no `IECWString` overload.
**Fix:** `TO_WSTRING(x)` as `STRING_TO_WSTRING(TO_STRING(x))`, and WSTRING overloads through `WSTRING_TO_STRING`, as the numeric conversions have.

### F14 STRING and WSTRING in one string function

`i := FIND(s, w)`, `s := CONCAT(s, w)`, `INSERT(s, w, 1)` and `REPLACE(s, w, 1, 1)` with `s : STRING; w : WSTRING` pass the check and fail in g++ (`no matching function`).
Expected an error as for a comparison (`Cannot compare STRING with WSTRING; convert one with ...`).
**Cause:** each argument is checked against `ANY_STRING` alone. **Fix:** compare the string types of the arguments in the same check.

### F15 Date and time to CHAR

`c := TIME_TO_CHAR(t)`, also DATE, TOD, DT, to CHAR and WCHAR: accepted, then `invalid 'static_cast' from type 'IecTemporal32<0>'`. The long types build and give a meaningless code.
The standard has no such conversion. **Cause:** `resolveConversion` (`std-function-registry.ts`) accepts every pair of elementary names. **Fix:** refuse the pair; see F25.

## Class 3

### F16 TOD and DT are not ANY_ELEMENTARY

```iecst
r : BOOL; a : TOD; b : TOD := TOD#01:00:00;   r := GT(b, a);
```
Expected TRUE. Actual: `Argument 'IN1' of 'GT' expects ANY_ELEMENTARY, got TOD`. The same for GE, EQ, LE, LT, NE, MAX, MIN and LIMIT, for DT, for the long spellings `TIME_OF_DAY` and
`DATE_AND_TIME`, for aliases, array elements, FB outputs and literals. `b > a`, SEL, MUX, MOVE and all other date and time types (DATE, LTOD, LDT, ...) work.
**Cause:** `TYPE_CATEGORIES` (`src/semantic/type-utils.ts:145`) has `TIME_OF_DAY` and `DATE_AND_TIME` but not `TOD` and `DT`, the names types are reduced to, so `matchesConstraint` (`:308`) answers for ANY only.
**Fix:** add `TOD` and `DT` to the table. (A user FUNCTION's `ANY_DATE` input takes both correctly.)

### F17 Chained power

`r := a ** 3.0 ** 2.0;` is refused: ``Expected `Semicolon`, found `**` ``. Ed. 3 writes `Power_Expr : Unary_Expr ( '**' Unary_Expr )*`, evaluated left to right, so 64 for a = 2.0.
**Cause:** `powerExpression` uses `OPTION` (`src/frontend/parser.ts:3129`). **Fix:** `MANY`, with a left-associative AST.

### F18 Negated output

`f(NOT q => r);` is refused: ``Expected `RParen`, found `=>` ``. Ed. 3 allows `NOT` before the name of an output in a call (`Param_Assign`). No mention of it was found in the documentation.
**Cause:** the argument rule has no `NOT identifier =>`. **Fix:** parse it for a BOOL output and store the complement; a clear message would be the minimum.

### F19 Function forms in constants

`a : ARRAY[0..MOD(7, 4)] OF INT;` is refused (`'MOD(...)' is not a constant`), while `7 MOD 4`, `ADD(1, 2)` and `DIV(7, 2)` are accepted. The same for `AND(...)`, `OR(...)`, `XOR(...)`, `NOT(...)`, `MOVE(6)`; their operators are accepted.
A CASE label starting with `MOD(`, `AND(`, `OR(` or `XOR(` is a syntax error (``Expected `END_CASE`, found `MOD` ``); `ADD(7, 3):` works.
**Cause:** the fold table at `src/semantic/array-bounds.ts:2605` lacks the names; the statement loop inside CASE does not take these keyword tokens as the start of a label (*inference*).
**Fix:** add the entries, and the tokens to that lookahead.

## Class 4

### F20 Shift counts and selectors of other types

`SHL(WORD#1, b)` with a BOOL, `SHL(w, yb)` with a BYTE, `ROL`, `SHR`, `ROR` alike, `MUX(b, 1, 2)` and `MUX(yb, 1, 2)`: accepted silently, also under `iec-3` and by LEFT, RIGHT and MID for their lengths. N and K are ANY_INT.
A REAL (`SHL(w, 1.5)`, `MUX(1.0, 1, 2)`) only warns under `iec-3`. A BOOL stored in an INT is silent there too, so this follows the general assignment rule.
**Cause:** the `specific` branch of the argument check (`type-checker.ts`, before line 39508) asks `isAssignable` to INT. **Fix:** constraint ANY_INT for K, N, L and P.

### F21 BOOL beside a number

`r := MAX(b, j)`, `MIN(b, re)`, `SEL(b, b, j)`, `MUX(1, b, 3)`, `GT(b, j)`, `EQ(b, j)` with `b : BOOL; j : INT`: accepted silently in every mode; MAX gives 4 for TRUE and 4. The inputs must be of one type and BOOL does not convert to INT implicitly.
`b > j` and `b = j` are accepted as well, `ADD(b, j)` too, while `ADD(b, b)` is refused. **Fix:** at least a warning, and an error under `iec-3` and `--strict`.

### F22 Numeric functions of bit strings

`ABS(yb)` of a BYTE, `NEG(w)` and `ADD(w, w)` of WORDs are accepted silently in every mode, although their inputs are ANY_NUM. `SQRT(w)`, `LN(w)` are refused and `EXPT(x, w)` warns, with the reason that a bit string is not a number.
`w + w` is accepted too, so ADD follows the operator; ABS has no operator to follow.

### F23 NE with three inputs

`NE(1, 2, 1)` is TRUE: accepted silently. NE is not extensible in Table 33 (two inputs only), and pairwise it does not mean "all different".
**Cause:** NE shares the variadic entry of the comparisons (`std-function-registry.ts`, `registerComparisonFunctions`); runtime `iec_std_lib.hpp:1033`. **Fix:** `isVariadic: false` for NE.

### F24 Negative shift count

`SHL(WORD#1, -1)` is accepted without a word and gives 0; Table 30 makes N < 0 an error. `ROL(x, -1)` rotates right instead, so the family is inconsistent. In an ARRAY bound the same constant is refused.
**Fix:** refuse a constant negative count; document the run-time value.

### F25 Conversions without a meaning

`LDATE_TO_LTOD(LDATE#2020-01-01)` is accepted and gives 18262 ns, the day count; `LDATE_TO_TOD` and `LDATE_TO_CHAR` read the day count as well, while `LDATE_TO_LTIME` and `LDATE_TO_LINT` count nanoseconds. A BOOL converts to TIME, TOD and DT.
**Cause:** as F15. **Fix:** a table of the pairs of Table 22 to 27 plus the documented vendor pairs.

## Questions, not bugs

- **Q1 Timers with PT = 0.** `TON(IN := TRUE, PT := T#0s)` sets Q one call after the edge, TOF keeps Q one call longer, and TP gives a pulse of one call. The same delay is in all twelve timer blocks
  (`libs/sources/iec-standard-fb/timer.st`: the edge branch does not test the elapsed time). Whether Q should follow in the same call needs a TwinCAT probe.
- **Q2 TP and an edge in the call that ends the pulse.** With PT = 30 ms, IN rising again in the very call that finds the pulse over is lost, also when the pulse ended long before because the block was not called: no new pulse until IN falls.
- **Q3 String positions.** `INSERT(s, 'XY', -1)` appends, position 0 puts in front; `LEFT(s, -1)` gives the whole string; `REPLACE(s, 'X', 2, 0)` and `DELETE(s, 2, 0)` act as position 1 while `MID(s, 2, 0)` gives an empty string. The standard makes these an error; the values should be written down.

## Covered without a finding

- SHL, SHR, ROL, ROR of BYTE, WORD, DWORD, LWORD with counts 0, 1, width-1, width, width+1, 32, 64 and counts of every integer type up to ULINT 2^64-1; named inputs; bit reads.
- AND, OR, XOR, NOT of all bit string widths mixed, up to 4 inputs, with aliases, members, elements and call results.
- SEL, MUX, MOVE, MAX, MIN, LIMIT and the six comparisons for 23 types (TOD and DT aside, F16): variable, literal, FB output, chains of three.
- Saturation, rounding and the minimum value in ABS, NEG, TRUNC, TRUNC_<int>, REAL_TO_<int>; DIV and MOD of the minimum by -1; integer overflow in ADD, SUB, MUL without undefined behaviour.
- One call in up to 12 places (body with variables and with literals, initial value, constant, global constant, STRUCT and TYPE default, input default, array and FB initializer, ARRAY bound, CASE label) for 78 expressions: all agree except F6, F10 and F19.
- LEN, LEFT, RIGHT, MID, CONCAT, INSERT, DELETE, REPLACE, FIND on STRING and WSTRING with limits, named inputs and nesting.
- The date and time functions of Table 35 and 36 other than F1, and their wrap at 2^32 ms and 2^63 ns.
- TON, TOF, TP and their LTIME and typed forms over 7 to 14 cycles: basic, retrigger, changed PT, ET, wrap of TIME(), LTIME preset; CTU, CTD, CTUD in five types; R_TRIG, F_TRIG, SR, RS, SEMA.
- These blocks as array elements, STRUCT members, globals, through POINTER TO, REF_TO and VAR_IN_OUT, extended, in a METHOD, in a FUNCTION, copied, with EN and ENO, and with an initializer.
- Generic inputs: 9 classes by 25 types, sizes and type classes, writes through `pvalue`, a METHOD's input; all as `docs/DIALECTS.md` says.
- EN and ENO on standard functions; user FUNCTIONs, METHODs, blocks and variables named like a standard one; each argument evaluated once.

## Method

About 2,000 expression cases compiled alone or in batches of up to 80 and run (batches split until the failing case stood alone), plus about 230 whole programs, 59 of them the reduced programs above,
run again on their own in each mode. The conversion matrix (1,404 cases) and the constant-place comparison ran in the default set only. Test files (`--test`), IL and threaded builds were not covered.
