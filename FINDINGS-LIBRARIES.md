# Findings: libraries

A library built with `--compile-lib` and used from a program and from a second library, compared with the same source in one program.

- Bases: this branch starts at `fix/findings-open-leftovers` (2dd0d1a4). Every finding was run there and on `fix/cloud-packages` (f36ea838), with
  the same result unless noted. Lines are of `fix/cloud-packages`.
- Sets: **d** default, **i** `--dialect iec-3`, **t** `dialects/twincat3.json`. "One program" is the same source without a library.
- Class: 1 wrong value, crash or race; 2 passes the check and fails in g++; 3 correct code refused; 4 wrong code accepted; 5 wording.
- "Cause" is traced by running or reading the code; where it is only a reading, it says so.

| # | Class | Finding | Sets | One program |
|---|---|---|---|---|
| 1 | 1, 2 | The default of a TYPE naming another library's constant takes the user's variable of that name | d i t | right |
| 2 | 1, 2 | The same in one program for a STRUCT field beside a field of the constant's name | d i t | wrong too |
| 3 | 1, 2 | A library's own FUNCTION named like a standard function is replaced by the standard one | d i t | right |
| 4 | 1 | A TYPE's default with nested lists, or with a value of another library's enumeration or list, is lost (a warning in the library build) | d i t | right |
| 5 | 3 | A TYPE named like a runtime name (`Max`, `Len`) cannot be passed by reference to a second library | d i t | right |
| 6 | 2 | A result or left-out input of an alias of an enumeration named like a runtime name | d i t | right |
| 7 | 2 | A list of structure initializers in a STRUCT field misses the C++ name of a library STRUCT's member | d i t | right |
| 8 | 2 | The interface input of a library FUNCTION is not checked | d i t | refused |
| 9 | 2 | A wrong enumeration value as STRUCT field default, with library enumerations | t | warning |
| 10 | 3 | A FUNCTION input of a library's enumeration with a default cannot be left out | d i t | right |
| 11 | 3 | A library enumeration named like a bundled block (`SR`, `TON`) and used as `SR#A` | d i t | right |
| 12 | 3 | A variable of a library's global variable list cannot be reached | t | right |
| 13 | 3 | A library cannot name its own declarations through its namespace with `--compile-lib` | t | - |
| 14 | 4 | iec-3: a global's initial value may read a library's variable | i | refused |
| 15 | 4 | No warning for a STRING literal cut by a library's STRING(n) | d i t | warning |
| 16 | 4 | A PROGRAM or CONFIGURATION in a library is dropped without a word | d i t | - |
| 17 | 2 | A list of structure initializers beside a variable named like the STRUCT | d i t | g++ too |
| 18 | 2 | A block variable named like an enumeration that is named like a runtime name | d i t | g++ too |
| 19 | 3 | `q := p` of two REF_TO one alias of STRING(n) | d i t | refused too |
| 20 | 2, 3 | Generic inputs: `TO_INT(x)`, and `SUPER^(x := v)` | d t | the same |
| 21 | 2, 4, 5 | Smaller points found beside these, not of libraries | | |

## 1. The default of a TYPE takes the user's variable (class 1, class 2)

```
(* library LA *)  VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
(* library LB, built with LA *)  TYPE B : INT := K; END_TYPE
PROGRAM Main
VAR K : INT := 1; b : B; r : INT; END_VAR
r := b;
END_PROGRAM
```

- Expected 6. Actual **1**, no message. One program: 6. With `TYPE B` in LA itself: 6.
- With `K : STRING := 'a'` in the program: g++ `cannot convert 'IEC_STRING' to 'B' in initialization`.
- The same for an ARRAY (`[K, 2]`), a STRUCT alias (`T : S := (a := K)`), a subrange and `K + 0`; and where the variable K is one of a block of LB
  itself (`FUNCTION_BLOCK F VAR b : B; K : INT := 1; END_VAR`), a field of a STRUCT of LB (`K : INT := 2; m : B`) or of the program.
- With an enumeration value of LA in an ARRAY default of LB (`A : ARRAY[0..1] OF E := [P3, P2]`) and `P3 : INT := 7` in the program: on
  `fix/findings-open-leftovers` the element is 7 in d. On `fix/cloud-packages` it is right in d and t, and in i the program is refused:
  `'P3' names both the variable 'P3' and the enumerator E#P3 ... or rename the variable`, at a place of the program that has no P3.
- Cause: the manifest of LB holds `"defaultValue": "K"`. `libraryConstantText` (`src/library/library-compiler.ts:811`) and `constantLookupOf`
  (`src/library/constant-lookup.ts:373`) know only the library's own globals, so a dependency's constant stays a bare name, which the program resolves
  in its own scope. For the enumeration, `enumArrayDefault` calls `enumAliasDefault` without the dependencies (`library-compiler.ts:883-894`).
- Fix: look a constant up in the dependencies' manifests too and write its value; write a dependency's enumeration value as `E#P3`.

## 2. The same within one program (class 1, class 2)

```
VAR_GLOBAL CONSTANT K : INT := 6; END_VAR
TYPE B : INT := K; S : STRUCT K : INT := 1; b : B; END_STRUCT; END_TYPE
PROGRAM Main VAR s : S; r : INT; END_VAR r := s.b; END_PROGRAM
```

- Expected 6. Actual **1**, no message. The same with the TYPEs in a library.
- With a field `t : T`, where `T : S1 := (a := K)`: g++ `'this' was not captured for this lambda function`.
- A PROGRAM, FUNCTION or FUNCTION_BLOCK variable K beside `b : B` is handled (6).
- Cause: the generated STRUCT has `IEC_INT K = 1; B B_ = K;`: C++ finds the member first (`src/backend/type-codegen.ts`, field defaults).
- Fix: qualify a global in a field's default (`::strucpp::K`) when the STRUCT has a member of the name.

## 3. A library's own FUNCTION is replaced by the standard one (class 1, class 2)

```
(* library *)
FUNCTION Limit : INT VAR_INPUT a, b, c : INT; END_VAR Limit := 77; END_FUNCTION
FUNCTION Inner : INT Inner := Limit(1, 2, 3); END_FUNCTION
FUNCTION Move : INT VAR_INPUT a : INT; b : INT := 5; END_VAR Move := a + b; END_FUNCTION
PROGRAM Main VAR x : INT := 3; r, s, t : INT; END_VAR
r := Limit(1, 2, 3); s := Inner(); t := Move(x);
END_PROGRAM
```

- Expected 77, 77, 8, as in one program. Actual **2, 2, 3**, no message: also the call inside the library is the standard function's.
- Which one runs depends on the arguments. With library functions that all return 77: `Max(i, k)` 77, `Max(1, 2)` 2; `Abs(l)` 77, `Abs(1.5)` 2;
  `Sel(TRUE, i, k)` 77, `Sel(FALSE, 1, 2)` 1; `Shl(w, 1)` 2; `Trunc(1.5)` 1; `Find(s, 'b')` 2; `Concat(s, 'c')` the standard result.
- `Move` with an input that is an ARRAY, STRING or STRUCT and a second input with a default: g++ `no match for 'operator='`.
- A test file has the same: `ASSERT_EQ(Limit(1, 2, 3), 77)` fails with 2.
- FINDINGS-STRINGS.md 4 is this for `TRIM`, `UPPERCASE`, `LOWERCASE`, `CODE` and `LEN`; it holds for every standard name. DIALECTS.md ("keeps
  its name, its calls resolve as before") describes it for overloads; a qualified call is refused with a clear message, a bare one is silent.
- Cause: `runtimeCollidingNames` (`src/library/library-compiler.ts:2615-2625`) gives a FUNCTION a C++ name of its own only if its parameters
  conflict with the runtime's. Otherwise `LIMIT(IEC_INT, IEC_INT, IEC_INT)` stands beside the runtime's template and C++ overload resolution
  chooses. A FUNCTION of the sources is always renamed (`MOVE_`).
- Fix: rename every library FUNCTION whose name is a runtime name, as for the sources. The bundled libraries that mean to overload a standard
  function need a mark, and OSCAT's results may change (FINDINGS-STRINGS.md 4 has an example).

## 4. A TYPE's default is lost (class 1, with a warning in the library build only)

| Library TYPE | Program reads | Expected | Actual |
|---|---|---|---|
| `E : INT := 5; T : STRUCT a : ARRAY[0..1] OF E; END_STRUCT; TT : ARRAY[0..1] OF T := [(a := [1, 2]), (a := [3, 4])];` | `a[0].a[0]`, `a[1].a[1]` | 1, 4 | 5, 5 |
| the same with an enumeration that has a default | | its values | the defaults |
| LA: `E : (P1, P2, P3);` LB: `A : ARRAY[0..1] OF E := [E#P3, E#P2];` | `a[0]` | 2 | 0 |
| LA: `KA : ARRAY[0..1] OF INT := [3, 4]` CONSTANT, LB: `A : INT := KA[1];` (also `KS.m`) | `a` | 4 | 0 |

- The library build says "The default of TYPE 'TT' cannot be stored in the library ...; write it with literals", although the first three are written with
  literals. The program's build says nothing. In one library `[E#P3, E#P2]` works, and so does an element type without a default.
- Cause of the first two: the inner lists are completed with their element type's default (`fillRest`), and `writtenInitializer`
  (`src/frontend/type-defaults.ts:698`), which restores the lists as written, does not go into a structure initializer; `withConstantValues`
  (`src/library/constant-values.ts:123`, ArrayLiteralExpression) then gives up. The third: `enumArrayDefault` as in finding 1. The fourth: the lookup of 1.
- Fix: let `writtenInitializer` go through structure initializers; the rest with finding 1. The program could warn at a variable of such a TYPE.

## 5. A TYPE named like a runtime name, passed to a second library (class 3)

```
(* library LA *)  TYPE Max : STRUCT k : INT; END_STRUCT; END_TYPE
(* library LB *)  FUNCTION_BLOCK G VAR_IN_OUT b : ARRAY[0..1] OF Max; END_VAR VAR_INPUT c : REF_TO Max; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR x : Max; g : G; b : ARRAY[0..1] OF Max; END_VAR g(b := b, c := REF(x)); END_PROGRAM
```

- Expected: accepted. Actual: `VAR_IN_OUT 'b' of type ARRAY[0..1] OF MAX__L cannot be bound to a variable of type ARRAY[0..1] OF Max` and
  `Cannot assign REF_TO Max to REF_TO MAX__L`.
- Also REFERENCE TO inputs (`REFERENCE TO MAX__L cannot refer to a MAX variable`), ARRAY outputs, ARRAY[*], and in i a plain `VAR_IN_OUT a : Tan` of an
  alias or subrange (in d and t a warning, the value is right). For STRUCT, enumeration and subrange. Inputs by value work. With `--compile-libs` (a group) it works.
- Cause: the manifest of LB records the C++ name (`"type": "MAX__L"`, `"elementTypeName": "MAX__L"`) instead of the ST name.
- Fix: write the declared name of a dependency's TYPE in the manifest (`serializeVarType`, `functionParameterEntry`).

## 6. A result of an alias of a renamed enumeration (class 2)

```
(* library *)  TYPE Mid : (Q1, Q2, Q3); Trb : Mid := Q3; END_TYPE
FUNCTION F : Trb VAR_INPUT b : BOOL; END_VAR END_FUNCTION
PROGRAM Main VAR r : INT; END_VAR r := TO_INT(F(TRUE)); END_PROGRAM
```

- Expected 2. Actual: g++ `overloaded function with no contextual type information`; the C++ is `F_result = MID.Q3`.
- Also a METHOD or PROPERTY result, an input of the type that is left out, `Trb : ARRAY[0..1] OF Mid := [Q3, Q2]`, and all of these in a second library. A
  variable of the type works, and so does a group for an input in the second library.
- Cause: `resultInit` (`src/backend/codegen.ts:25227`) emits the manifest's default (`MID#Q3`) unresolved, so the enumeration's C++ name `MID__L` is not used.
- Fix: resolve the default as a variable's initial value is.

## 7. A list of structure initializers in a STRUCT field (class 2)

```
(* library *)  TYPE E : (P1, P2); T : STRUCT e : E; END_STRUCT; TT : ARRAY[0..1] OF T; END_TYPE
TYPE X : STRUCT v : TT := [2((e := P2))]; END_STRUCT; END_TYPE
PROGRAM Main VAR x : X; r : INT; END_VAR r := TO_INT(x.v[1].e); END_PROGRAM
```

- Expected 1. Actual: g++ `'struct strucpp::T' has no member named 'E'; did you mean 'E_'?`. The same with X in a second library.
- Works: a FUNCTION_BLOCK or PROGRAM variable, `v : ARRAY[0..1] OF T`, `v : T := (e := P2)`.
- Cause (read): `bitInitElementType` in `src/backend/type-codegen.ts:315-330` knows only the unit's own ARRAY types, so the element's STRUCT is unknown
  (`typename TT::element_type`) and the member keeps its ST name.
- Fix: take the element type from the library's manifest entry.

## 8. The interface input of a library FUNCTION (class 2)

```
(* library *)  INTERFACE It METHOD M : INT END_METHOD END_INTERFACE
FUNCTION Fp : INT VAR_INPUT i : It; END_VAR Fp := 1; END_FUNCTION
FUNCTION_BLOCK Fc END_FUNCTION_BLOCK
PROGRAM Main VAR f : Fc; r : INT; END_VAR r := Fp(f); END_PROGRAM
```

- Expected, as in one program: `Cannot assign Fc to It: Fc does not implement It`. Actual: g++ `could not convert ... to 'IEC_ITF<IT>'`.
- Also `Fp(n)` with an INT and `Fp(u)` with another interface. Inputs of a library's FUNCTION_BLOCK and METHOD are checked.
- Cause: a library parameter's type is the placeholder `{ typeKind: "elementary", name: "It" }` (`makeVarSymbol`, `src/library/library-loader.ts:415`);
  `interfaceTypeOf` was never called for the parameter. FINDINGS-ENUMS.md 1 has the same placeholder as its cause.
- Fix: resolve the types of a library's parameters when the archive is registered.

## 9. A wrong enumeration value as field default (class 2, t)

`(* library *) TYPE En : (E1, E2); Eo : (O1, O2); END_TYPE`, program `TYPE D : STRUCT m : En := O2; END_STRUCT; END_TYPE`: the warning "Implicit
conversion from one enumeration type (EO) to another (EN)", then g++ `'O2' was not declared in this scope`. One program builds (1, with the warning). d and i
refuse it. Once package 4A makes it an error in t, this is gone too.

## 10. A FUNCTION input of a library's enumeration (class 3)

```
(* library *)  TYPE E : (P1, P2, P3) := P2; END_TYPE
FUNCTION F : INT VAR_INPUT e : E; END_VAR F := TO_INT(e); END_FUNCTION
PROGRAM Main VAR r : INT; END_VAR r := F(); END_PROGRAM
```

- Expected 1, as in one program and where F is in the enumeration's library. Actual: `'F' is missing required input: E`.
- Also with a base type, with an input `ARRAY[0..1] OF E`, and with F in a second library. An alias of INT or of an enumeration, and a METHOD, work.
- An enumeration without a default of its own makes the input required in one program too, so that is not part of this.
- Cause: `libraryTypeDefaults` (`src/index.ts:3634`) takes a library's defaults from `defaultValue`; an enumeration's is in `defaultMember`. So the
  input gets no initial value (`src/frontend/type-defaults.ts`) and counts as required (`functionInputParams`, `src/semantic/analyzer.ts:8002`).
- Fix: add `E#<defaultMember>` for each library enumeration.

## 11. An enumeration named like a bundled block (class 3)

```
(* library LA *)  TYPE SR : (Za, Zb); END_TYPE
FUNCTION U : INT VAR v : SR; END_VAR v := SR#Zb; U := TO_INT(v); END_FUNCTION
PROGRAM Main VAR r : INT; END_VAR r := U(); END_PROGRAM
```

- Expected 1. Actual: `'U' of library 'LA', which this program uses, needs 'SR' of the bundled library 'iec-standard-fb', which library 'LA' replaces with a
  declaration it cannot use: it is a TYPE, not a FUNCTION_BLOCK` (line 0). The library itself builds. Also `Ton#Zb`. Without `SR#` it works.
- Cause: `src/library/library-chunks.ts:998-1005`: the name before `#` is looked up in `ownership.names` (FUNCTIONs and blocks), not in `ownership.types`, so
  the chunk of U depends on the bundled SR.
- Fix: collect the TYPE of a typed literal as a type reference.

## 12. A library's global variable list (class 3, t)

```
(* GVL.st, library LG *)  {attribute 'qualified_only'} VAR_GLOBAL a : INT := 4; END_VAR
PROGRAM Main VAR r : INT; END_VAR r := GVL.a; END_PROGRAM
```

- Expected 4: with both files as sources it builds. Actual: `Undeclared variable 'GVL'`. `LG.GVL.a`: `Library LG (namespace 'LG') declares no 'GVL'`; `LG.a`:
  `declares no 'A'`; `a`: undeclared. Without `qualified_only`, `a` and `LG.a` work, `GVL.a` does not.
- The variable is exported as `GVL__A`, so the program has no documented way to name it.
- Cause: the manifest's `globals` have no list name (`src/library/library-compiler.ts`, `globals:`), and `plainListVariableNames` (`:2081`) leaves the
  `qualified_only` ones out.
- Fix: record the list's name and resolve `GVL.a` and `LG.GVL.a`. Until then a message that says so, also when the library is built.

## 13. A library that names itself (class 3, t; to be decided)

Library LO: `TYPE T : STRUCT a : INT; END_STRUCT END_TYPE FUNCTION F : INT VAR_INPUT x : LO.T; END_VAR F := x.a; END_FUNCTION`. With `--compile-lib`:
`Undefined type 'LO.T' in FUNCTION 'F'`; `LO.F()` and `LO.g`: `Undeclared variable 'LO'`. The same source in a `--compile-libs` group works. What TwinCAT does was
not measured. Fix: register the library's own `stNamespace` in a single build as in a group.

## 14. A global reading a library's variable (class 4, i)

`(* library *) VAR_GLOBAL gv : INT := 5; END_VAR`, program `VAR_GLOBAL pg : INT := gv; END_VAR`: accepted. One program under iec-3: `The initial value of global
'pg' reads global 'gv', which is no CONSTANT: an initial value is a constant expression`. The same in a second library. Cause: the check compares with the unit's own
globals only (`known`, `src/semantic/type-checker.ts`, before `:19626`). Fix: add the libraries' globals that are not `constant`.

## 15. A STRING literal cut without a warning (class 4)

"A STRING literal of 8 characters is longer than STRING(5): it is cut to 5" is missing when the length is a library's:

- a variable of an alias `Ss : STRING[5]`, assigned or with an initial value; an element of a library's ARRAY OF STRING[5] or of an ARRAY OF Ss;
- a STRUCT member, assigned or in an initializer;
- an input of a FUNCTION, FUNCTION_BLOCK or METHOD. A library's global gets the warning.

Cause: `validateStringLiteralLengths` (`src/semantic/analyzer.ts:3649`) finds types, blocks and functions only in the unit's own AST. Fix: resolve through the
symbol tables, which have the lengths (`stringCapacity` in `type-checker.ts` does).

## 16. A PROGRAM or CONFIGURATION in a library (class 4)

A library source with `PROGRAM P1 ... END_PROGRAM` and a CONFIGURATION builds with no warning. The manifest names neither, so nothing can use them (the C++ of P1
is in the archive's chunks); a library of one PROGRAM alone gives a manifest that declares nothing. The program that uses P1 gets an error. Fix: a warning in the library build.

## 17. A list of structure initializers beside a variable named like the STRUCT (class 2, not only libraries)

```
TYPE T : STRUCT k : INT := 1; END_STRUCT; END_TYPE
PROGRAM Main VAR t : INT; v : ARRAY[0..1] OF T := [2((k := 3))]; r : INT; END_VAR r := v[1].k; END_PROGRAM
```

- Expected 3. Actual: g++ `use of 'this' in a constant expression`, `no matching function for call to 'iec_struct_init<...>'`; in a FUNCTION_BLOCK, a STRUCT field, a
  named ARRAY type and a library too. `v : T := (k := 3)` works.
- Cause: `iec_struct_init<T>` inside the class finds its member T (`src/backend/struct-init-codegen.ts:209-214`: the element's bare C++ name).
- Fix: write the element type as `::strucpp::T`.

## 18. A block variable named like a renamed enumeration (class 2, not only libraries)

```
TYPE Max : (Za, Zb); END_TYPE
FUNCTION_BLOCK F VAR_OUTPUT q : INT := 4; END_VAR END_FUNCTION_BLOCK
PROGRAM Main VAR Max : F; r : INT; END_VAR r := Max.q; END_PROGRAM
```

- Expected 4. Actual: g++ `'Q' is not a member of 'strucpp::MAX_'` (from a library: `MAX__L`). Also a STRUCT variable, an input, and in a library's body. With an
  enumeration of another name (`Emo`) it works.
- Cause: the variable's use is renamed with the TYPE (`expr.name` is `MAX_`), so `currentScopeVarTypes.has(nameUpper)`, whose key is `MAX`, fails and `Max.q` is taken as an
  enumeration value (`src/backend/codegen.ts:16795-16817`).
- Fix: do not rename a use that a variable of the scope owns.

## 19. Two REF_TO one alias of STRING (class 3, not only libraries)

```
TYPE Ss : STRING[5]; END_TYPE
PROGRAM Main VAR x : Ss := 'abc'; p, q : REF_TO Ss; r : INT; END_VAR p := REF(x); q := p; r := LEN(q^); END_PROGRAM
```

- Expected 3. Actual: `Cannot assign REF_TO STRING(5) to REF_TO Ss: a REF_TO can only hold a reference to its declared type`. Also a STRUCT field and an output.
  `p := REF(x)`, a FUNCTION argument and an alias of the REF_TO work.
- Cause: `src/semantic/type-checker.ts:24962-24975` expands the source's alias (`aliasExpandedShape`) and compares it with the target as written.
- Fix: expand both (`stringAliasResolved`, `:28147`).

## 20. Generic inputs (class 2 and 3; d and t, not only libraries)

- `FUNCTION GF : INT VAR_INPUT x : ANY_INT; END_VAR GF := TO_INT(x); END_FUNCTION`, with a call `GF(a)`: g++ `invalid 'static_cast' from type
  '__SYSTEM_ANYTYPE'`. Also `TO_LREAL`, `TO_REAL` and `TO_STRING`. Expected: an error, as `ABS(x)` and `x * 2.0` give: x is a descriptor.
- `FUNCTION_BLOCK C EXTENDS B ... SUPER^(x := w);` where B has `VAR_INPUT x : ANY`: `Cannot assign DINT to __SYSTEM_ANYTYPE`, while `z(x := w)` of an instance
  `z : B` works. Cause (read): the callers of `wrapAnyArguments` (`src/semantic/type-checker.ts:13175`, `14056`, `36242`) do not include the call of the base's body.

## 21. Smaller points, found beside the area (one program and library alike)

| Program | Class | Actual | Expected |
|---|---|---|---|
| `TYPE Al : INT; END_TYPE`, `x : Al := 'x'` (also a subrange) | 2 | g++ `invalid conversion from 'const char*'` | refused, as `x := 'x'` is |
| `TYPE Ss : STRING[5]; END_TYPE`, `x : Ss := 5` | 2 | g++ `no matching function for call to 'IECString<5>::IECString(int)'` | refused |
| `b := s = a` of a STRUCT and an ARRAY | 2 | g++ `has no member named 'A'` | refused |
| `En := 1`, En an enumeration TYPE | 2 | g++ `expected unqualified-id` | refused |
| `a.n := TRUE` with variables `a, n : INT` | 4 | writes bit 3 when n is 3, no message, also under iec-3 | a bit number is a constant |
| `CLASS`, `NAMESPACE`, `R_EDGE`, a FUNCTION without a result | 5 | parse errors such as ``Expected `EOF`, found identifier `NAMESPACE` `` | "not supported", and rows in docs/IEC_COMPLIANCE.md |

## Seen again, already listed

Open points 17 (partial list of a library STRUCT's field, also a run-time fault for a subrange element), 67, 71 and 80; FINDINGS-ENUMS.md 10; FINDINGS-OOP.md 8, 9, 15.

## Covered without a finding

About 3,000 programs (most generated), many in two or three sets, built with g++ (`-std=c++17 -O0`) and run.

- 33 kinds of type (enumeration, named values, subrange, STRUCT, nested, 1-D and 2-D ARRAY, ARRAY of each, STRING, aliases and aliases of aliases, TIME, LTIME, REAL, BOOL, WORD,
  CHAR, DATE) in 19 places: global, constant, field, element, input, output, in-out, FUNCTION, METHOD and PROPERTY result, interface METHOD, inherited variable, POINTER TO,
  REF_TO, REFERENCE TO, ARRAY[*], positional arguments. In one library, in two, and in a `--compile-libs` group.
- One name in a library and in the program: 14 kinds of library declaration by 14 of the program, with a plain name, a standard function's (`Max`) and a block's (`Ton`). In d
  and i a name the library needs is refused, as documented; in t both work, but for globals and interfaces (documented).
- 351 wrong uses of a library's declarations in the three sets: what is not listed above gives the same message as in one program.
- Two libraries of equal names, qualified names, EXTENDS through three libraries, abstract and final blocks, access of members, interfaces that extend across libraries, FB_init
  with arguments, FUNCTIONs returning interfaces and references, ACTIONs, properties, VAR_INST, VAR_STAT, VAR_TEMP, VAR_EXTERNAL and its mismatches, UNION, overlap STRUCTs, STRUCT
  EXTENDS, IL, EN and ENO, `--no-source`, libraries loaded in reverse order, declarations in reverse order, constants of constants over two libraries.
- A library of one dialect used in another: STRING of 80 and 254, TRUNC, AND_THEN, PROPERTY, FB_init.
- `--test` files with library types, blocks, FUNCTIONs, globals and a MOCK.

Not covered: C++ and Python bodies, CODESYS import, the threaded build, the debug table and the REPL.
