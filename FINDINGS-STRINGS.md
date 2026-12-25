# Findings: STRING, WSTRING, CHAR and WCHAR

Base: `fix/findings-open-leftovers` at `2dd0d1a4` (all line numbers). Every finding was run again on `fix/cloud-packages` at `743e6cd4` and is
the same there. d = default set, i = `--dialect iec-3`, t = the features of `dialects/twincat3.json`. Over 970 programs were compiled, those that
passed were built with g++ 13 and run. Values are what the program printed.

| # | Class | Subject | Modes |
|---|---|---|---|
| 1 | 1 | `LEN` and `FIND` are unsigned 64-bit in C++: wrong comparisons, divisions, MAX, MIN, LIMIT and FOR with a negative number | d i t |
| 2 | 1, 2, 4 | Members and elements of a FUNCTION's own result are not type-checked: `F.n := 'abc'` stores an address | d i t |
| 3 | 1, 2 | `s[i]` of a constant, a result or a PROPERTY of an alias of STRING counts from 0, without a range check | d i |
| 4 | 1 | A library's own `TRIM`, `UPPERCASE`, `LOWERCASE`, `CODE` or `LEN` is replaced by the runtime's | d i t |
| 5 | 1 | `REAL_TO_STRING` and `LREAL_TO_STRING` keep six digits | d i t |
| 6 | 1 | `TO_STRING` of a STRING longer than 254 cuts it | d i t |
| 7 | 1 | A negative length or position counts as a huge one | d i t |
| 8 | 2 | Every number, bit string and BOOL to WSTRING | d i t |
| 9 | 2 | WSTRING to every date and time type | d i t |
| 10 | 2 | A STRING and a WSTRING mixed in CONCAT, INSERT, REPLACE and FIND | d i t |
| 11 | 2 | `MAX(r^, 'a') = 'c'`: selection of a dereferenced CHAR compared with a literal | d i t |
| 12 | 2 | `-s` and `NOT s` of a STRING or WSTRING, `NOT` of a date or time | d i t |
| 13 | 2 | `TO_WSTRING(w)` of a WSTRING variable | d i t |
| 14 | 2, 4 | A STRING, WSTRING, CHAR or INT variable bound to a VAR_IN_OUT of another of these types | d t |
| 15 | 2, 4 | Names of runtime helpers are taken as functions | d i t |
| 16 | 2 | An enumeration of base type STRING or CHAR | d i t |
| 17 | 3 | `MOVE('x')` into a CHAR | d i t |
| 18 | 4 | `'it''s'` is read as `it's` | d i t |
| 19 | 4 | `STRING(0)` | d i t |
| 20 | 5 | Messages and documentation | d i t |

Start with 1 and 2: both give wrong values in ordinary code, without a word.

## Class 1: wrong values

### 1. `LEN` and `FIND` are unsigned 64-bit in the generated C++

```
PROGRAM Main
VAR s : STRING := 'abc'; n : INT := -1; m : INT := -6; a, b, c : BOOL; q, x : INT; k : INT; END_VAR
a := n < LEN(s);            (* expected TRUE,  actual FALSE *)
b := FIND(s, 'z') > -1;     (* expected TRUE,  actual FALSE *)
c := LEN(s) <= -1;          (* expected FALSE, actual TRUE *)
q := m / LEN(s);            (* expected -2,    actual 21843 *)
x := MAX(n, LEN(s));        (* expected 3,     actual -1 *)
FOR n := -1 TO LEN(s) DO k := k + 1; END_FOR   (* expected 5 passes, actual 0 *)
END_PROGRAM
```

Also wrong: `m MOD LEN(s)` (1, not 0), `DIV(m, LEN(s))`, `MOD(-7, LEN(s))`, `MIN(LEN(s), n)`, `LIMIT(n, FIND(s, 'z'), 5)` (5, not 0),
`WHILE n < LEN(s)` (never entered), `INT_TO_STRING(m / LEN(s))` (`6148914691236517203`), a REAL, LREAL or DINT target, a SINT, DINT or LINT
beside it, a constant's or variable's initial value (`b : BOOL := FIND('abc', 'z') > -1`), and all of it for WSTRING.
Right today: `+`, `-` and `*` (they are computed in DINT), `LEN(s) - 5 < 0`, and the functions LT, GT and GE.

Cause: `LEN` and `FIND` return `size_t` (`iec_string.hpp:742, 748, 808, 926, 933`, `iec_wstring.hpp:751, 810`), while the registry types them INT
(`std-function-registry.ts:689, 858`). C++ then converts the signed operand to unsigned.

Fix: return `INT_t` (the declared type) from both, in both headers. The internal uses keep `length()` and `find()`.

### 2. Members and elements of a FUNCTION's own result are not type-checked

```
TYPE REC : STRUCT n : INT; c : CHAR; END_STRUCT; END_TYPE
FUNCTION F : REC
F.n := 'abc';     (* expected: refused; actual: accepted, n is part of an address, another value at each run *)
F.c := 'c';       (* expected: CHAR 99; actual: accepted, garbage (192 in one run) *)
END_FUNCTION
PROGRAM Main
VAR r : REC; END_VAR
r := F();
END_PROGRAM
```

The same for an ARRAY result (`F[0] := 'abc'` into a DINT, `F[1] := 'ab'` into a CHAR). Correct code that fails in g++:
- `b := F.c = 'c'`, `IF G[1] = 'g'`, `MAX(G[1], 'b')`, `CASE G[1] OF 'g':` with CHAR members (d i t);
- `F[2] := 'X'`, `F[1] = 'a'` with `FUNCTION F : STRING(5)`, `F.s[1] := 'G'` (d i; right in t).

Wrong code that passes the check and fails in g++: `F.s := 5`, `F.t := 7` (TIME), `n := F.s`, `F.zz := 1` (no such member), `F.s = 5`,
`F[1] := "wide"` into a STRING element, `F[1,2]` of a STRING.
A METHOD's own result is right in all of these.

Cause: `type-checker.ts:6836`: inside the FUNCTION its name is a symbol of kind `function`, which is neither `variable` nor `constant`, so the
type of `F.n` or `F[i]` is left undefined and no store, comparison or literal adaptation is checked. A pointer then goes into the INT or CHAR
through `IECVar::operator=(U*)` (`iec_var.hpp:305`).

Fix: give such an access the FUNCTION's declared result type there (`resultVariableType(expr.name)`), as for a METHOD. That also makes the
detour `mayIndexString` (`codegen.ts:10736`) unnecessary. Consider restricting `operator=(U*)` so that `const char*` does not take part.

### 3. `s[i]` counts from 0 where the string is held raw

```
TYPE SA : STRING(6); END_TYPE
VAR_GLOBAL CONSTANT K : SA := 'klm'; END_VAR
PROGRAM Main
VAR c, d : CHAR; END_VAR
c := K[1];        (* expected k, actual l *)
d := K[5];        (* expected: string index fault, actual: CHAR 0 *)
END_PROGRAM
```

Same wrong character, also WSTRING, in comparisons, CASE and MAX:
- a VAR CONSTANT of an alias in a PROGRAM, FUNCTION or FUNCTION_BLOCK, a VAR_INPUT CONSTANT;
- a STRUCT or ARRAY constant with such a member or element (`KR.s[1]`, `KA[0][1]`);
- a FUNCTION's own result (`FT[1]` with `FUNCTION FT : SA`, `FT.s[1]`, `FA[1][1]`) and a PROPERTY read (`f.P[2]`).

Fail in g++: the store `FT[1] := c` in a FUNCTION or METHOD of an alias (`lvalue required as left operand of assignment`), and a library's
constant of an alias (`'class IECVar<const IECString<5>>' has no member named 'at'`).
Right: all of these in t (a BYTE from 0), plain variables, parameters, members and elements of an alias, and constants of plain STRING(n).

Cause: `rawStringBaseAt` (`type-checker.ts:34120`) and `accessTypeBeforeStep` look at the declaration only when `symbol.kind === "variable"`; a
constant has the kind `constant`, a FUNCTION result `function`, and a METHOD result has no declaration. `rawStringBase` stays unset, so the code
(`codegen.ts:19112`) does not wrap the value in `iec_var_at`, and `iec_at` uses `IECString::at`, which counts from 0 and gives 0 outside.

Fix: take the declared type for all these symbols and wrap them; `iec_var_at` needs a const overload and one for a value (a PROPERTY). Safer still:
one `iec_at` overload for `IECString` and `IECWString` that counts from 1 and faults, so that no path can read from 0.

### 4. A library's own function is replaced by the runtime's of the same name

```
(* library *)  FUNCTION UPPERCASE : STRING VAR_INPUT s : STRING; END_VAR UPPERCASE := 'own'; END_FUNCTION
PROGRAM Main
VAR a : STRING; k : STRING(10) := 'k'; END_VAR
a := UPPERCASE(k);      (* expected 'own', actual 'K' *)
END_PROGRAM
```

No message. Measured for `TRIM`, `UPPERCASE`, `LOWERCASE`, `CODE` and `LEN`, with a STRING(10) argument and with a CONCAT result; also when
qualified, `LA.UPPERCASE(k)` (t). A FUNCTION of the sources with the name works. `TO_UPPER`, `IS_ALPHA`, `DELETE_STR`, `LEFT` and `MID` work too.
It happens with the bundled OSCAT library: `TRIM(s)` of `' a b '` is `'ab'` for a STRING (OSCAT removes every blank) and `'a b'` for a STRING(10)
(the runtime's, which cuts the ends only).

Cause: the library's FUNCTION is `TRIM(IEC_STRING)` in the namespace `strucpp`, beside the template `TRIM(const IECStringVar<N>&)`
(`iec_string.hpp:1067-1110`). For an argument of another length the template is the better match in C++. The same was fixed for `WLEN` and `WMID`
by removing the runtime's.

Fix: rename or remove these runtime helpers, as for WLEN, or convert the argument to the parameter's type at a library call.

### 5. `REAL_TO_STRING` and `LREAL_TO_STRING` keep six digits

```
PROGRAM Main
VAR a, b, c : STRING; ok : BOOL; x : LREAL := 1234.56789; END_VAR
a := LREAL_TO_STRING(123456789.125);   (* actual '1.23457e+08' *)
b := REAL_TO_STRING(100000.5);         (* actual '100000' *)
ok := STRING_TO_LREAL(LREAL_TO_STRING(x)) = x;   (* actual FALSE *)
END_PROGRAM
```

Ed. 3 leaves the format to the implementer, but a value a REAL or LREAL holds exactly is lost without a message, and no document says so.
Cause: `iec_string.hpp:1021`, `%g`. Fix: the shortest text that reads back as the same value (try `%.6g` to `%.9g` for REAL, `%.15g` to `%.17g` for
LREAL); that keeps '0.1' and '1.5'. TwinCAT's own format was not measured.

### 6. `TO_STRING` of a STRING longer than 254 cuts it

`t := TO_STRING(s)` with two `STRING(400)` holding 400 characters gives 254. Expected 400.
Cause: `iec_string.hpp:1036-1044`, the result is `IECString<254>` whatever the argument. Fix: return `IECString<(N > 254 ? N : 254)>`.

### 7. A negative length or position counts as a huge one

```
a := LEFT('abc', -1);                  (* actual 'abc' *)
a := LEFT(s, FIND(s, ',') - 1);        (* no comma in s: actual the whole of s *)
a := DELETE('abc', -1, 1);             (* actual '' *)
```

Ed. 3 makes a negative input an error and leaves the reaction open. The three functions disagree: LEFT and RIGHT keep all, DELETE removes all,
`MID(s, 2, -1)` is empty. The constant `-1` is also taken without a message. P = 0 differs too: MID gives '', DELETE and REPLACE act as for P = 1.
Cause: the parameters are `size_t` (`iec_string.hpp:753-775, 908-922`, `iec_wstring.hpp` the same). Fix: take them signed and treat a negative
one as 0; warn for a negative constant. The reaction is a decision for the owner, best measured in TwinCAT.

## Class 2: passes the check and fails in g++

### 8. Numbers, bit strings and BOOL to WSTRING

`w := INT_TO_WSTRING(-5);`: `call of overloaded 'TO_WSTRING(IEC_INT&)' is ambiguous`. So do all of BOOL, SINT, INT, DINT, LINT, USINT, UINT,
UDINT, ULINT, BYTE, WORD, DWORD, LWORD, REAL and LREAL, as `X_TO_WSTRING`, as `TO_WSTRING`, with a literal and nested. Dates and times work.
Expected: the text the STRING conversion gives. Cause: `iec_std_lib.hpp:1779-1823` has `TO_WSTRING` for strings and characters only.
Fix: numeric and BOOL overloads that widen `TO_STRING(v)`.

### 9. WSTRING to a date or time

`t := WSTRING_TO_TIME("T#1s");`: `no matching function for call to 'iec_raw(const char16_t*)'`. TIME, LTIME, DATE, LDATE, TOD, LTOD, DT and LDT, from
a variable, a literal and through `TO_TIME`. Cause: `iec_std_lib.hpp:1574-1598` has the text forms for STRING only, so the numeric template
(`:1354-1376`) is taken. Fix: overloads that call `WSTRING_TO_STRING` first, as those of TO_INT do (`:1870`).

### 10. STRING and WSTRING mixed in one string function

`w := CONCAT(w, s);`, `s := INSERT(s, w, 1);`, `w := REPLACE(w, s, 1, 1);`, `n := FIND(s, w);`, `n := FIND(w, 'a');`, `s := CONCAT(s, "abc");`:
`no matching function for call to 'CONCAT(...)'`. Expected: the message MAX and GT give (`... is STRING where the others are WSTRING`).
Cause: `checkStringStdArguments` (`type-checker.ts:10413`) covers only the names in `CHAR_COMPARE_FUNCTIONS`. Fix: include these four, skipping L and P.

### 11. A selection of a dereferenced CHAR compared with a literal

```
VAR c : CHAR := 'c'; r : REF_TO CHAR; b : BOOL; END_VAR
r := REF(c); b := MAX(r^, 'a') = 'c';
```

g++: `no matching function for call to 'iec_str_text_of(const char&)'`. Also SEL, MUX, LIMIT, a `POINTER TO CHAR`, and
`CASE MAX(r^, 'a') OF 'c':`. `MAX(c, 'a') = 'c'`, `r^ = 'c'` and `x := MAX(r^, 'a')` work.
Cause (from the symptoms, not traced): the call has no CHAR type when an argument is a dereference, so the literal beside it stays a string. Fix: type the
call by its other CHAR arguments, or type the dereference.

### 12. `-s` and `NOT s`

`s := -s;`, `s := NOT s;`, `b := -s = 'a';`, `r.w := -r.w;`: `no match for 'operator-'`. Expected: `Operator '-' does not apply to STRING`, as CHAR gets.
Also `t := NOT t` of a TIME and `d := NOT d` of a DATE (`no match for 'operator!'`).
Cause: `inferUnaryType` (`type-checker.ts:12718`) refuses only CHAR and WCHAR. Fix: refuse strings for both operators, and dates and times for NOT.

### 13. `TO_WSTRING` of a WSTRING variable

`u := TO_WSTRING(w);`: `no matching function for call to 'TO_WSTRING(IECWStringVar<4>&)'`. `TO_STRING(s)` of a STRING and `TO_WSTRING("ab")` work.
Cause: no overload for `IECWString` in `iec_std_lib.hpp:1779-1801`. Fix: add it, keeping the length (see 6).

### 14. In-outs across the character types

With `FUNCTION F : INT VAR_IN_OUT b : CHAR; END_VAR`, `n := F(st)` of a STRING gives only the copy-in / copy-out warning, then g++ `no match for
'operator='`. So do a CHAR for a STRING in-out and a WSTRING for a STRING one (d t). Under iec-3 they are refused.
An INT or BYTE for a CHAR in-out is taken with that warning in d and converted silently, although `c := i` is refused; t and i refuse it.
Open point 9 is the library side of this. Fix: refuse a pair that has no assignment in one of the two directions, before the copy is offered.

### 15. Names of runtime helpers are taken as functions

`b := GT_STRING(k, k);` with a STRING(10) (g++: no matching function), `s := TRIM(5);`, `w := TRIM(w);` (no matching function).
`TRIM(s)` and `UPPERCASE(s)` build under iec-3 without any declaration. Cause: `RUNTIME_CALLABLE_NAMES` (`runtime-functions.ts`) accepts every name
the headers define, by design, but nothing checks the arguments. Fix: accept only those documented (TRIM), registered with their signatures.

### 16. An enumeration of base type STRING or CHAR

`TYPE E : CHAR (EA := 'a', EB := 'b'); END_TYPE`: g++ `invalid conversion from 'const char*' to 'CHAR_t'`; with STRING `must be an integral type`.
FINDINGS-ENUMS.md 7 lists STRING; CHAR is new. A CHAR base can be supported by writing the values as codes; otherwise refuse it.

## Class 3: correct code refused

### 17. `c := MOVE('x');`

`Cannot assign STRING to CHAR`. The documentation says a one-character literal is a CHAR where a CHAR is expected, and `c := SEL(b, 'x', 'y')` works.
`MOVE(CHAR#'x')` works. Cause: MOVE is not among the functions whose result decides the literal (`adaptCharLiteral`, `type-checker.ts:29785`).

## Class 4: wrong code accepted

### 18. A doubled quote

`s := 'it''s';` gives `it's`, and `LEN('''')` is 1, also under iec-3 and without a warning. Ed. 3 writes a quote as `$'` (Table 7) and has no doubled form;
`"a""b"` is refused. No document mentions it. Cause: `lexer.ts:604`, the alternative `''`. By the rule for dialect features it needs a switch or has
to go; whether TwinCAT takes it was not measured.

### 19. `STRING(0)`

`VAR s : STRING(0); END_VAR s := 'a';` only warns that the literal is cut to 0. With an expression the compiler says `The length of a STRING must be at
least 1, not -1` (`array-bounds.ts:3165`). Fix: the same check for a length written as a number.

## Class 5: wording and documentation

### 20. Messages

- `docs/IEC_COMPLIANCE.md:162` lists UPPER and LOWER as supported; both are `Undeclared function` in every set.
- `CASE s OF 'a':` with a STRING selector adds, per label, `CASE label of type STRING does not match the selector of type STRING`
  (`type-checker.ts:38274`) after the useful first message. Leave the labels unchecked once the selector is refused.
- An invalid `$` in a literal, `s := 'cost 5$';` or `'a$Xb'`, gives `unexpected character: ->'<-`, `Expected Semicolon` and `Undeclared variable 'cost'`.
  Nothing names the `$`. Say `$ must be followed by $, ', L, N, P, R, T or two hexadecimal digits; write $$ for a dollar sign`.

## Covered without a finding

- LEN, LEFT, RIGHT, MID, INSERT, DELETE, REPLACE, FIND, CONCAT, MAX, MIN, LIMIT, SEL, MUX, `=`, `<`, `>=`, GT, EQ and NE, each with 24 forms of
  argument (variable, element, field, element of a field, global, constant, FUNCTION, METHOD, alias, output, REF_TO, POINTER TO, REFERENCE TO, PROPERTY, literal,
  typed literal, conversion, nested call, parentheses) for STRING and WSTRING in the three sets.
- Reading and writing `s[i]` for 36 kinds of variable, STRING and WSTRING, as CHAR from 1 and as BYTE or WORD from 0 (t): only 2 and 3 above fail.
- Conversions of 23 types to and from STRING, and of CHAR and WCHAR with every string type; round trips.
- Truncation in assignments, initial values, inputs, outputs, in-outs, results, properties, STRUCT members, array elements, `ARRAY[*]` and library calls.
- STRUCT, ARRAY, UNION, interface, EXTENDS, RETAIN, VAR_TEMP, ACTION, EN/ENO, `__NEW`, named arguments, defaults and constants as lengths.
- Escapes, characters above 127, surrogate pairs, empty strings, literals above 254 characters.
- One test file with string and character assertions.
- 124 of the programs with the address and undefined-behaviour sanitizers: no report.
- As documented, so not listed: CONCAT's result is as long as its longest argument or 254, so two STRING(300) joined are cut to 300; an in-out of another
  length is copied (d) or refused (i t); a CHAR does not convert to a STRING on its own.
- Not covered: threaded builds, the debugger and the REPL, IL.
