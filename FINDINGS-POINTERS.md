# Findings: pointers and references

Base: `fix/findings-open-leftovers` (2dd0d1a4); lines are of this base. Findings 1 to 14 were run again on `fix/cloud-packages` (f0ff8623): all still there.
About 590 programs were compiled in one to three sets, built with g++ 13 (`-std=c++17 -O1 -fsanitize=address,undefined`) and run; 30 of them also with plain `-O2`.
Sets: **d** default, **i** `--dialect iec-3`, **t** `dialects/twincat3.json`, **s** `--strict`.

Class: 1 wrong value, crash or race; 2 passes the check and fails in g++; 3 correct code refused; 4 wrong code accepted; 5 wording.

| # | Class | Finding | Sets |
|---|---|---|---|
| 1 | 1 | `ADR(x)` of an `ARRAY[*]` parameter gives the address of the descriptor: writes corrupt the stack | d t |
| 2 | 1 | `__NEW(POINTER TO T)` allocates a T, not a pointer: heap overflow | d t |
| 3 | 1 | A BOOL whose byte is not 0 or 1 (pointer, MEMSET): `NOT` of it stays TRUE, conversions give the byte | d t |
| 4 | 1 | `__NEW(T, n)`: the byte count wraps, so a huge n gives a small block that is then overrun | d t |
| 5 | 1 | MEMCPY with a NULL address crashes the process; MEMSET, MEMMOVE and MEMCMP test for it | d t |
| 6 | 2 | `f REF= p^`, `REF(p^)`, `F(p^)` with p of a TYPE alias of POINTER TO | d t |
| 7 | 3, 2 | `p <> NULL` has no type: `IF NOT (p <> NULL)` is refused, `s := p <> NULL` reaches g++ | d i t |
| 8 | 3 | A store through a VAR_OUTPUT pointer, `f.p^ := 5`, is refused as a write to the output | d i t |
| 9 | 2, 4 | An address moved by a REAL, BOOL, TIME or STRING | d t s |
| 10 | 2 | Wrong number of indices behind `^`: `p^[1]` of a 2-D array, `p[1,2]` | d i t s |
| 11 | 2 | ADR and REF of what has no address: a bit, a TYPE, a FUNCTION, a METHOD | d i t s |
| 12 | 2, 4 | `__NEW`: an undeclared type, a length that is no integer or is 0 | d t |
| 13 | 2 | An address stored in a 64-bit integer through a pointer: `q^ := p` | d t |
| 14 | 4 | A reference to a local or VAR_TEMP that leaves its POU: no error, no warning | d i t s |
| 15 | 3 | `SEL(g, r, NULL)` and `MUX` with a REF_TO beside NULL | d i t |
| 16 | 3 | `r : REF_TO INT := REF(x)` in a POU | d i t |
| 17 | - | To be measured or decided | |

## 1. ADR of an ARRAY[*] parameter (class 1)

```
FUNCTION Clr : BOOL
VAR_IN_OUT x : ARRAY[*] OF INT; END_VAR
MEMSET(ADR(x), 0, 200);
END_FUNCTION
PROGRAM Main
VAR a : ARRAY[0..99] OF INT := [100(7)]; END_VAR
Clr(a);
END_PROGRAM
```

Expected: the array is cleared, or `ADR(x)` is refused. Actual: accepted without a word; AddressSanitizer reports a stack-buffer-overflow in CLR, and at `-O2`
the program aborts. `a` is not touched.
With `p : POINTER TO INT`, `p := ADR(x); p[1] := 3;` leaves a[1] at 0 and overwrites the descriptor silently (no sanitizer report); `p[1]` read gives garbage.
Same in a FUNCTION_BLOCK and with `ARRAY[*,*]`. `ADR(x[1])` is right. `SIZEOF(x)` is 32, the size of the descriptor, so `MEMSET(ADR(x), 0, SIZEOF(x))` destroys exactly that.

Cause: the operand of ADR is emitted as `&(X)`, X being the `ArrayView1D` passed by value (`addressedOperand`, `src/backend/codegen.ts:16800`; `iec_array.hpp:714`).
Fix: emit the view's `data_` for ADR of an `ARRAY[*]`, or refuse it with a hint at `ADR(x[LOWER_BOUND(x, 1)])`. SIZEOF of it needs the same decision.
What TwinCAT returns for either was not measured.

## 2. `__NEW(POINTER TO T)` (class 1)

```
PROGRAM Main
VAR p : POINTER TO POINTER TO INT; r : INT; END_VAR
p := __NEW(POINTER TO INT);
p^ := __NEW(INT);
p^^ := 5; r := p^^;
END_PROGRAM
```

Expected: 5, with room for a pointer. Actual: heap-buffer-overflow at line 4, 8 bytes written into a block of 2. Without the sanitizer it seems to work. Also
`__NEW(POINTER TO INT, 3)`, in a library FUNCTION and in a test file. `TYPE LP : POINTER TO INT; END_TYPE` with `__NEW(LP)` is right.

Cause: the type is kept with its `referenceKind`, but only its name is used: `mapTypeToCpp(expr.allocationType.name)` (`src/backend/codegen.ts:15328`). The checker
drops it too: `src/semantic/type-checker.ts:5751` and `:34728`, where `base` is the name and the chain is always `["pointer_to"]`.
Fix: `mapTypeRefToCpp(expr.allocationType)`, and put the type's own reference chain behind `pointer_to` in both places of the checker.

## 3. A BOOL whose byte is not 0 or 1 (class 1)

```
PROGRAM Main
VAR x : BYTE := 2; p : POINTER TO BOOL; END_VAR
p := ADR(x);
p^ := NOT p^;
END_PROGRAM
```

Expected: x = 0 (2 reads as TRUE). Actual: x = 3 at `-O2`, so `NOT` of TRUE is TRUE again; UBSan: `load of value 2, which is not a valid value for type 'bool'`.

| Program | Expected | Actual at -O2 |
|---|---|---|
| `MEMSET(ADR(b), 255, 1); r := BOOL_TO_INT(b);` | 1 | 255 |
| x = 2, y = 1, `b := px^ XOR py^` | FALSE | 3 |
| x = 2, `IF px^ THEN F := 1; END_IF` in a FUNCTION | 1 | 2 |

`MEMSET(ADR(st), 16#FF, SIZEOF(st))` and a BOOL laid over a received byte are the ways to it. A BOOL member of a UNION over a byte of 4 gives 1, as it should.

Cause: `using BOOL_t = bool` (`src/runtime/include/iec_types.hpp:84`) read as it is, through `IEC_Ptr<BOOL_t>` (`iec_ptr.hpp:150`) and by `IECVar<bool>::get()`
(`iec_var.hpp:237`). A C++ bool holding another byte is undefined behaviour.
Fix: read the byte of a BOOL as `unsigned char` and compare it with 0, in `IECVar<BOOL_t>` and in the dereference of an `IEC_Ptr<BOOL_t>`.

## 4. The length of `__NEW` wraps (class 1)

`p : POINTER TO DINT; n : ULINT := 4611686018427387905; p := __NEW(DINT, n);`
Expected: p is NULL, as for any block that cannot be had. Actual: 4 bytes are allocated and written past; at `-O2` p is not NULL.

Cause: `std::malloc(sizeof(T) * count)` without an overflow test (`src/runtime/include/iec_memory.hpp:42`). A negative length (`k : INT := -2`) arrives as 2^64 - 2 here as
well; it gives NULL only because that product is too large for malloc.
Fix: return nullptr when `count > SIZE_MAX / sizeof(T)`.

## 5. MEMCPY with a NULL address (class 1)

`MEMCPY(p, ADR(a), 4)` with p unassigned: expected the "Null pointer dereference" fault every other access gives, or no copy as in MEMMOVE. Actual: SIGSEGV, which stops
the process, not the task. `MEMCPY(p, ADR(a), 0)` is undefined behaviour too (UBSan: `null pointer passed as argument 1, which is declared to never be null`).

Cause: `std::memcpy` is called without the test MEMSET, MEMMOVE and MEMCMP have (`src/runtime/include/iec_pointer.hpp:1287`; the overload in `iec_std_lib.hpp:2671`).
Fix: the test for 0 addresses and n = 0 there; whether a NULL is a fault or a no-op should be one rule for the four.

## 6. Binding through an alias of POINTER TO (class 2)

```
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; x : INT := 11; f : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x);
f REF= p^;
r := f;
END_PROGRAM
```

Expected: 11, as with `p : POINTER TO INT`. Actual: g++ `use of deleted function 'void strucpp::IEC_REFERENCE_TO<T>::bind(const U&)'`.
Same fault in:

- the initial value `g : REFERENCE TO INT := p^`, and `REF(p^)` into a REF_TO;
- `F(p^)` into a REFERENCE TO input, of a FUNCTION and of a FUNCTION_BLOCK;
- p as an element (`a[1]^`, `q^[1]^`), a STRUCT member (`s.p^`), a METHOD's input or in-out, a PROPERTY's result (`b.P^`), behind `pp^^`, an alias of the alias;
- an alias declared in a library; a test file;
- targets of type INT, an enumeration, STRING.

Right with it: `p^` as VAR_IN_OUT or output target, `ADR(p^)`, a STRUCT or subrange target, `f REF= p[1]`, an alias of REF_TO.

Cause: `pointeeOfWrapper` (`src/backend/codegen.ts:16947`): `target.referenceChain?.[0] ?? target.referenceKind ?? this.aliasReferenceKind(target.name)`. For a variable of
the alias, `referenceKind` is the string `"none"`, not undefined, so the alias is never looked up, `kind` is `"none"` and `iec_pointee_var` is left out.
Fix: treat `"none"` as absent there.

## 7. A comparison with NULL has no type (class 3, class 2)

```
PROGRAM Main
VAR p : REF_TO INT; r : INT; END_VAR
IF NOT (p <> NULL) THEN r := 1; END_IF;
END_PROGRAM
```

Expected: accepted, r = 1. Actual: `Condition must be a boolean or bit type, got ANY_BIT`. Also in WHILE, UNTIL and ASSERT_TRUE, with `=`, with a POINTER TO and an
interface variable, and for `AND(p = NULL, TRUE)` and `XOR(p = NULL, FALSE)`. `NOT (p <> 0)` and `b := NOT (p <> NULL)` are accepted.

The other way round, wrong uses are not seen and fail in g++: `s := p <> NULL` with s a STRING, TIME or STRUCT, and `LEN(p = NULL)`. With `p <> 0` a TIME is refused.

Cause: NULL has no type (`src/semantic/type-checker.ts:5857`), and a binary expression with an untyped side returns undefined at `:8169` to `:8239`, before the rule
"Comparison operators always return BOOL" at `:8314`. `NOT (...)` is parsed as the function NOT, which then keeps its generic result ANY_BIT (`:14235`).
Fix: return BOOL from that early exit when the operator is a comparison.

## 8. A store through a VAR_OUTPUT pointer (class 3)

```
FUNCTION_BLOCK FB
VAR x : INT := 5; END_VAR
VAR_OUTPUT p : REF_TO INT; END_VAR
p := REF(x);
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : FB; r : INT; END_VAR
a();
a.p^ := 6;
r := a.p^;
END_PROGRAM
```

Expected: accepted: the output is read, what it refers to is written. Actual: `'p' is a VAR_OUTPUT of FUNCTION_BLOCK 'FB'; from outside it can be read, not written`.
Also `a.p^.v := 6`, `a.p[1] := 6` of a POINTER TO, `a.p^.i := 5` where p refers to a block, and `b.q^ := 7` in a test file. Accepted: `a.p^(i := 5)`, `f REF= a.p^` and then `f := 6`.

Cause: the member check takes the whole target as written: `this.writeTargets.has(expr)`, `src/semantic/type-checker.ts:3345`; the same in the test file check,
`src/semantic/analyzer.ts:13512`.
Fix: the member is only read when a `^` follows it in the access chain, or a subscript of a POINTER TO.

## 9. An address moved by what is no integer (class 4, class 2)

```
PROGRAM Main
VAR p : POINTER TO INT; k : REAL := 2.5; END_VAR
p := p + k;
END_PROGRAM
```

Expected: refused; the message exists: `An address can only be offset by + or - an integer`. Actual, `--strict` included:

| Operand | Result |
|---|---|
| REAL, LREAL, `1.5` | accepted without a word, the fraction is cut off |
| BOOL | accepted |
| TIME, DATE | g++ `invalid 'static_cast' from type 'IecTemporal32<0>'` |
| STRING, `'2'` | g++ `no match for 'operator+'` |

Also `p - k`, `ADR(x) + k`, `F(p + k)` and `p + 1.5 = p`. `p[1.5]` and `p[TRUE]` are refused.

Cause: `refuseReferenceArithmetic` (`src/semantic/type-checker.ts:9735`) looks at the operator and at REF_TO operands only; the type of the other operand of a `+` or `-` with an
address is not checked anywhere. `IEC_Ptr::operator+` takes any arithmetic type (`iec_ptr.hpp:170`).
Fix: there, when one side is an address, require the other to be an address (for `-`), an integer or a bit string.

## 10. The number of indices behind `^` (class 2)

```
TYPE A2 : ARRAY[0..1, 0..1] OF INT; END_TYPE
PROGRAM Main
VAR a : A2; p : REF_TO A2; r : INT; END_VAR
p := REF(a);
r := p^[1];
END_PROGRAM
```

Expected: `'p' has 2 dimensions but is indexed with 1 index.`, as for `a[1]` and through a REFERENCE TO. Actual, in all sets: g++ `no matching function for call to 'IEC_ARRAY_2D<...>::at(int&)'`.
Also `s.p^[1]`, `p^[0,1]` of a 1-D array, and `p[1,2]` of a POINTER TO INT. Open point 67 is the same message for library members, not this place.

Cause: `checkVariableSubscripts` stops at a dereference: "pointer semantics are out of scope for this check" (`src/semantic/analyzer.ts:4654`), and `p[...]` has no array shape there.
Fix: go on with the shape of the pointer's target after `^`; a subscript of a POINTER TO takes one index.

## 11. ADR and REF of what has no address (class 2)

| Program | g++ |
|---|---|
| `pb := ADR(w.3)`, `pb := ADR(q^.3)` | `lvalue required as unary '&' operand` |
| `rb := REF(w.3)` | `no matching function for call to 'REF(bool)'` |
| `p := ADR(S1)` (a STRUCT type), `ADR(FB)` | `expected primary-expression before ')' token` |
| `p := REF(INT)` (d i t) | `'INT' was not declared in this scope` |
| `p := ADR(F)` (a FUNCTION, not called) | `invalid 'static_cast' from type 'IECVar<short int> (*)()'` |
| `p := ADR(f.M)`, `REF(f.M)` (a METHOD; REF in d i t) | `'class FB' has no member named 'M_'` |

Expected: refused. `r REF= w.3` is (`... a bit has no address of its own`), and so are `ADR(5)`, `ADR(x + 1)`, `ADR(F())` and `ADR(e1)` of an enumeration value.
ADR of a PROPERTY is finding 17 of FINDINGS-OOP.md, and has its cause here too.

Cause: `isLValue` accepts any variable path (test at `src/semantic/analyzer.ts:7949`). `refuseReferenceToBit` (`src/semantic/type-checker.ts:20422`) is called for `REF=`, initial
values and REFERENCE TO inputs, not for ADR and REF.
Fix: one check of the operand of both that resolves the path: refuse a type, a FUNCTION, a METHOD and a bit.

## 12. Arguments of `__NEW` (class 2, class 4)

| Program | Actual |
|---|---|
| `p := __NEW(NoSuch)` | g++ `'NOSUCH' was not declared in this scope` |
| `__NEW(INT, 'a')`, a STRING or TIME variable | g++ `no matching function for call to 'iec_new_array<INT_t>(...)'` |
| `__NEW(INT, 2.5)`, a REAL variable | accepted, 2 elements |
| `__NEW(INT, TRUE)`, a BOOL variable | accepted, 1 element |
| `__NEW(INT, 0)` | accepted without a word, always NULL |

Expected: an undefined type and a length that is no integer are errors; a warning for a constant below 1.
Cause: `src/semantic/type-checker.ts:5736` resolves the length and drops its type. The type's name is validated for test files only (`src/semantic/analyzer.ts:13754`).

## 13. An address stored through a pointer to a 64-bit integer (class 2)

```
PROGRAM Main
VAR p : POINTER TO INT; q : POINTER TO LWORD; w : LWORD; x : INT; END_VAR
p := ADR(x);
q := ADR(w);
q^ := p;
END_PROGRAM
```

Expected: accepted, as `w := p`, `a[1] := p`, `q[1] := p`, `q^.w := p` and a REFERENCE TO LWORD are. Actual: g++
`cannot convert 'IEC_Ptr<short int>' to 'IEC_Ptr<long unsigned int>::ref_type' in assignment`. Also `q^ := ADR(x)`, `q^ := pp^`, and a POINTER TO ULINT.

Cause: `q^` is the raw `LWORD_t`, which has no assignment from an address; every other target is an `IECVar`.
Fix: cast the address to the integer in that store, or emit the target through `iec_var_at`, as the store to `q[1]` does.

## 14. References to locals that leave their POU (class 4)

```
FUNCTION FF : REF_TO INT
VAR x : INT := 5; END_VAR
FF := REF(x);
END_FUNCTION
PROGRAM Main
VAR p : REF_TO INT; r : INT; END_VAR
p := FF();
r := p^;
END_PROGRAM
```

Actual: accepted without a word in all four sets; AddressSanitizer: stack-use-after-return at `r := p^`.
Expected under iec-3: an error. Ed. 3 (6.4.4.10) does not permit REF() of temporary variables, those of a VAR_TEMP section and those inside functions; this is quoted from
memory, so check the text before acting. In the other sets a warning where the reference leaves the POU.
Same, all run:

- `FF := ADR(x)` of a local or of a VAR_INPUT; `p := ADR(a[1]); FF := p`; a REFERENCE TO result bound with `FF REF= x`;
- a VAR_IN_OUT REF_TO given `REF(x)`; a global `gp := ADR(x)`;
- a member bound in a METHOD, `p REF= x`, and read in another one;
- a VAR_OUTPUT of a block given `REF(t)` with t in VAR_TEMP (accepted; the sanitizer did not see the read).

Fix: at a store of `ADR(x)`, `REF(x)` or `REF= x` with x (or its element or member) stored on the stack, warn when the target is a result, an output, an in-out, a member or a global;
under iec-3 refuse `REF(x)` of such a variable.

## 15. SEL and MUX of a REF_TO beside NULL (class 3)

`q := SEL(g, p, NULL);` with `p, q : REF_TO INT`: expected p or NULL. Actual, d i t: `'SEL' mixes REF_TO INT and a value; a selection takes one type`. Also `MUX(1, NULL, p)`.
With POINTER TO it is accepted and right.

Cause: `settleSelectedNull` (`src/semantic/type-checker.ts:38557`) settles NULL only beside a signature that starts with `POINTER TO `.

## 16. The initial value of a REF_TO in a POU (class 3)

`PROGRAM Main VAR x : INT := 7; p : REF_TO INT := REF(x); END_VAR`: refused in d, i and t: `REF_TO initializers are not supported; assign 'p' in the body instead`.
Expected: accepted; as far as I remember Ed. 3 6.4.4.10.3 gives this very form as its example (check the text). The same works for a global REF_TO, and for POINTER TO and REFERENCE TO in a POU.
docs/IEC_COMPLIANCE.md names it as a limit, and tests expect the message (`tests/semantic/s19.test.ts:369`); no decision for it was found in HANDOFF.md.
Cause: `src/semantic/type-checker.ts:19625`.

## 17. To be measured or decided

- `f REF= p^` with p NULL raises the null fault at the binding, so the test `f REF= p^; IF __ISVALIDREF(f) THEN` never sees FALSE. The same for `F(p^)` into a REFERENCE TO input whose body
  tests `__ISVALIDREF`, for `g REF= p^.b`, and `ADR(f)` of an unbound f. What TwinCAT does was not measured.
- `FUNCTION F : INT VAR x : INT := 3; f : REFERENCE TO INT := x; END_VAR f := 9; ...`: a local named as its FUNCTION is accepted, and `f := 9` writes the result, not x.
  A message about the double name is missing.
- An ANY input given an `ARRAY[*]` parameter points at the descriptor (`TYPE_POINTER`, size 8, as docs/DIALECTS.md says), so `pValue` read as elements gives garbage. It belongs to the decision of finding 1.

## Covered without a finding

- Chains `p^^^`, linked lists, rings and arrays of pointers; pointers to elements, members, 1-D and 2-D arrays, arrays of arrays, STRUCT, UNION, FUNCTION_BLOCK, STRING(n), WSTRING, enumerations, subranges, aliases.
- Arithmetic with every integer type and negative offsets, `p[i]`, `q - p`, comparisons, FOR over a pointer; overlays BYTE/WORD/DWORD/REAL/TIME/STRING, unaligned elementary access, two pointers of other types to one variable at `-O2`.
- `^` as operand, index, CASE selector, FOR bound, argument, in-out, output target, S= and R=; bits of `p^`; whole STRUCT and ARRAY copies; order of evaluation beside a call that moves the pointer.
- NULL: every read, write, call, METHOD, ACTION, PROPERTY, interface and in-out through a null pointer or unbound reference faults with its line; pointers beside AND_THEN and OR_ELSE.
- `__NEW` and `__DELETE` of elementary types, STRUCT, blocks (FB_init, inner pointers, arrays, TON and CTU), as initial value, argument, member, element, result, in-out; lists built and freed: no leak and no double free.
- Pointers as inputs with defaults, in-outs, outputs, results, PROPERTY and INTERFACE METHOD types, in VAR_STAT, VAR_INST, VAR_TEMP, CONSTANT and globals bound across lists; initial values that point into their own block, also in copies and arrays of it.
- REFERENCE TO: rebinding, binding to another reference, in STRUCTs and their copies, arrays of references, ARRAY targets, UPPER_BOUND and SIZEOF through them, derived blocks.
- Base and derived blocks behind pointers and references, virtual calls, `THIS` and `THIS^` returned, chained calls, `__QUERYPOINTER`.
- Libraries: pointer types, functions, blocks, globals, properties, interfaces and `__NEW` in a library; test files with pointers, references and `__NEW`.
- Refusals: other target types, `REF(5)`, constants, `x^`, `p^^`, REF_TO arithmetic and order, `p * 2`, `p + q`, `-p`, integers and literals as addresses, undefined targets, wrong counts of ADR, REF and `__DELETE` arguments, references to references.
- Not covered: threaded builds (the locks of references are package 1B) and targets with 32-bit addresses.
