# Hunt 08: statements and calls

Base `fix/findings-open-leftovers` (2dd0d1a4), as the run's prompt names it. The 477 hand-written programs were also run on
`fix/cloud-packages` (f0ff8623): the results are the same, but for one fault already fixed there (`MAX(alias, call, alias)`, left out here).
1242 programs: 477 by hand, 765 generated (statement forms by kind of POU body, calls by kind of storage). Each was compiled in the default
set, the TwinCAT set and under `iec-3`; what compiled was built with g++ (`-O0`, C++17) and run.

Every program below is reproduced. "All sets" means default, TwinCAT and iec-3. Causes are read from the code at the base commit, and were
not tested by a fix. References to the standard are from memory, not checked against its text; where a ruling depends on them it says so.
`r` is `ARRAY[0..9] OF DINT` in PROGRAM Main; declarations that only serve the test are left out.

## Class 1: wrong value or crash

### 1. A stored ENO is replaced by TRUE in a FUNCTION, a METHOD and every library POU

```iecst
FUNCTION Fx : INT
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
ENO := a > 0; Fx := a;
END_FUNCTION
PROGRAM Main VAR x : INT; b : BOOL; END_VAR
x := Fx(0, ENO => b);
END_PROGRAM
```

- **Expected:** b = FALSE, as a source FUNCTION_BLOCK or PROGRAM gives.
- **Actual:** b = TRUE, all sets, no message. The same for a METHOD (`k.Mx(a := 0, ENO => b)`), a library FUNCTION and a library
  FUNCTION_BLOCK. The library block is the worst: its source gives FALSE when compiled in the program.
- **Cause:** `emitEnEnoWrapper` (`src/backend/codegen.ts:25658`) writes the literal `true` after the call unless `instanceEnoDeclared` is set.
  That comes from `declaredEnoType` (`codegen.ts:22956`), which walks blocks and PROGRAMs of the unit's AST only: no FUNCTION, METHOD or library.
- **Fix:** bind a declared ENO of a FUNCTION or METHOD as the output it is; find a library block's ENO in its symbol.

### 2. A declared EN works only as the named argument `EN :=`

```iecst
FUNCTION_BLOCK Kb
VAR_INPUT EN : BOOL := TRUE; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := o + 1;
END_FUNCTION_BLOCK
PROGRAM Main VAR k : Kb; END_VAR
k.EN := FALSE; k();
END_PROGRAM
```

- **Expected:** the body does not run, o = 0. If a declared EN is meant to be an ordinary input except in `EN :=`, a warning.
- **Actual:** o = 1, all sets. The body also runs for `k(FALSE)`, `k : Kb := (EN := FALSE)` and, for a FUNCTION, `x := Fx(FALSE, 3)`.
- **Second fault:** `k.EN := FALSE; k(EN := TRUE);` runs the body, but `IF EN` in it reads FALSE: `EN :=` is never stored in the declared input.
- **Cause:** `extractEnEno` and `hasEnEno` (`codegen.ts:25596`, `:25635`) look at the argument's name only, take it out of the argument list and
  do not assign the member.
- **Fix:** for a block that declares EN, assign the member, then test the member; map a positional argument to its parameter before the test.

### 3. The receiver of a METHOD call is evaluated after the first arguments

```iecst
FUNCTION Bump : INT VAR_IN_OUT z : INT; END_VAR z := z + 1; Bump := z; END_FUNCTION
FUNCTION_BLOCK Kb
VAR n : INT; END_VAR
METHOD PUBLIC Mx : INT VAR_INPUT a, b : INT; END_VAR n := n + 1; END_METHOD
METHOD PUBLIC Gn : INT Gn := n; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR k : ARRAY[0..5] OF Kb; i : INT; END_VAR
k[i].Mx(a := Bump(i), b := Bump(i));
END_PROGRAM
```

- **Expected:** the method runs on `k[0]`: left to right, as docs/IEC_COMPLIANCE.md states for arguments and as `k[i](a := Bump(i), b := Bump(i))`
  does for a block call.
- **Actual:** it runs on `k[1]`, all sets, no message. With one such argument it runs on `k[0]`: the instance depends on the number of arguments.
  `m[Nx(1)].Mx(a := Nx(2), b := Nx(3))` runs the calls in the order 2, 1, 3. `m[x - 1].Mx(a := Fo(z := x), b := Fo(z := x))`, where Fo adds
  10 to x, stops with "Array index out of bounds: 10".
- **Same fault:** `p^.Mx(a := Mv(p, j), b := Mv(p, j))` with a POINTER TO that Mv moves; an interface variable `p.Mx(...)`; an array of
  interfaces; a library block; the call inside a FUNCTION_BLOCK.
- **Cause:** `sequenceCallArguments` (`codegen.ts:13106`) puts the earlier arguments in snapshots before the whole call. `call.object` is
  generated after them, in `return m[NX(1)].MX(__sqa0_0, NX(3))`.
- **Fix:** where arguments are put in snapshots, bind the receiver first (`auto&& __obj = ...`), if its index, pointer or interface can change.

### 4. Positional arguments of a block call skip the outputs, and what is left over is dropped

```iecst
FUNCTION_BLOCK Kb
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR_IN_OUT z : INT; END_VAR
o := i; z := z + 1;
END_FUNCTION_BLOCK
PROGRAM Main VAR k : Kb; x : INT; y : INT := 3; END_VAR
k(3, x, y);
END_PROGRAM
```

- **Expected:** x = 3, y = 4, as the same call of a FUNCTION or METHOD with these parameters gives; or an error.
- **Actual:** x = 1, y = 3, all sets, source and library: x is bound to `z`, y is dropped without a word. `k(1, 2, x)` with two inputs and an
  output leaves x at 0. With an output declared first, `k(x, y)` gives the input the value of x.
- **Cause:** `fbPositionalParameters` (`src/semantic/type-checker.ts:35877`) and codegen's matching list hold VAR_INPUT and VAR_IN_OUT only.
- **Fix:** the skipping is on purpose (the comment there, docs/DIALECTS.md for PROGRAMs), the silent wrong binding is not. Bind in declaration
  order, outputs included (as I remember Ed. 3, a non-formal list holds all parameters), or refuse more arguments than slots
  (FINDINGS-OOP.md 33) and warn when a positional argument passes over an output. Needs a ruling.

### 5. A FUNCTION's variable may have the FUNCTION's own name

`FUNCTION Fx : INT VAR_INPUT Fx : INT; END_VAR Fx := Fx + 1; END_FUNCTION`, then `Fx(4)`.

- **Expected:** an error, as the METHOD form gives ("Symbol 'Mx' already defined in scope 'Kb.Mx'").
- **Actual:** 1, not 5, all sets, no message: every `Fx` in the body is the result, so the argument is lost. Also accepted as VAR and VAR_OUTPUT.
- **Cause:** a METHOD's scope holds a symbol for its result, a FUNCTION's does not, so the names never meet (inferred from the messages).
- **Fix:** refuse a FUNCTION's variable with the FUNCTION's name.

## Class 2: passes the check, fails in g++

### 6. A getter whose only store to a member is a FOR control variable

```iecst
FUNCTION_BLOCK Kb
VAR v : INT; END_VAR
PROPERTY P : INT
GET
FOR v := 0 TO 5 DO IF v = 3 THEN P := v; RETURN; END_IF; END_FOR;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
```

- **Actual:** default and TwinCAT, source and library: "no match for 'operator=' (operand types are 'const strucpp::IEC_INT' ...)".
- **Cause:** `getterChangesInstance` (`src/semantic/lower-accessor-locals.ts:423`) knows assignments, calls and REF(), but no ForStatement, so
  the getter stays a const C++ member. The other 20 getter bodies tried work.
- **Fix:** count `ForStatement.controlVariable`; check the end target of `TO endVar := value` too.

### 7. The name of a type or PROGRAM used as a variable

- `Kb := 1;` in the body, or in a METHOD, of FUNCTION_BLOCK Kb: "expected unqualified-id before '=' token".
- `Main := 1;` and `k := Main;` in PROGRAM Main: "'MAIN' was not declared in this scope".
- `St := 1;` (a STRUCT type), `Al := 1;` (an alias), `Mx := TO_INT(Kb);`: g++ errors of the same kind.
- **Expected:** "'Kb' names a FUNCTION_BLOCK type, not a variable". `r[0] := Al;`, `Kb + 1` and `o := Kb` are refused.
- **Cause:** the target of an assignment is not checked for the kind of symbol its name has; a value is, but not a PROGRAM's name or an argument
  of a conversion. **Fix:** one check of the root symbol for targets and values.

### 8. EN and ENO on a block without them

- `k.EN := TRUE;` where Kb declares no EN: "'class strucpp::Kb' has no member named 'EN'". docs/IEC_COMPLIANCE.md says "EN and ENO are always
  reachable". ENO is.
- `k(EN => x);`: the same g++ error. `k(ENO => s)` with a STRING s: "no match for 'operator='". For a FUNCTION `EN => x` is refused.
- **Cause:** `type-checker.ts:3295`, `:40131` and `:40209` accept both names without asking for the direction or type; only ENO is a member of
  the generated class.
- **Fix:** refuse `EN =>`, check ENO's target as a BOOL output, and refuse `k.EN` where it is not declared (or give the class an EN).

### 9. An input captured with `=>` into a variable of another type

`t(IN => r)` with `t : TON` and an ARRAY r: "no match for 'operator='". The form itself is finding 12.

## Class 3: correct code refused

### 10. A FUNCTION without a result

```iecst
FUNCTION Fv
VAR_IN_OUT a : INT; END_VAR
a := 1;
END_FUNCTION
```

- **Expected:** accepted, called as a statement. As I remember Ed. 3 (Table 19, "without result"), the result type is optional. A METHOD without
  one works here.
- **Actual:** all sets, program and library: "Expected `Colon`, found `VAR_IN_OUT`".
- **Cause:** `functionDeclaration` (`src/frontend/parser.ts:162`) consumes the colon and the type unconditionally.
- **Fix:** make them optional, generate a void function, and refuse the call as a value with the message a METHOD gets. No switch if the
  standard's text confirms it.

### 11. `NOT o => b` in a call

- `k(a := 1, NOT o => b)`, also on a FUNCTION and on ENO: "Expected `RParen`, found `=>`", all sets. The grammar of Ed. 3 has it
  (`Param_Assign`). hunt-13 reports it as F18 for standard functions.
- **Cause:** the `argument` rule (`parser.ts:3622`) has no NOT before `=>`.

### ENO in a body that does not declare it (question)

`ENO := a > 0;` in a FUNCTION, METHOD or FUNCTION_BLOCK without a declaration of ENO: "Undeclared variable 'ENO'"; reading `EN` the same. As I
remember the standard, a body may assign its ENO; whether it must declare it first has to be read in the text (Table 18).

## Class 4: wrong code accepted without a word

### 12. `=>` on an input or in/out

- `k(a => x)` on a block's VAR_INPUT, source, library and TON: accepted, and x receives the input's value (5 after `k.a := 5`).
- `Fx(a => x)` on a VAR_IN_OUT of a FUNCTION or METHOD, library too: taken as `a := x`.
- **Expected:** the error `F(a => x)` gets for a FUNCTION's input. A METHOD's input only warns ("did you mean ':='?"), also under iec-3.
- **Cause:** `checkFbCallArgumentNames` (`type-checker.ts:40180`) asks whether the name is a parameter, not which kind.
- **Fix:** the reverse of `refuseNamedOutputInputs` (`:30023`): `=>` needs a VAR_OUTPUT.

### 13. Named and positional arguments in one call

`F(1, a := 2)` with `VAR_INPUT a, b` gives a = 2, b = 1; `F(b := 2, 3)` gives a = 3; `k(2, a := 3)` with one input drops the 2. Accepted in
FUNCTION, METHOD, interface METHOD and block calls, under iec-3 and `--strict` too. The slots are described in HANDOFF.md (free slot order), but
the standard has a formal and a non-formal call, not a mixed one.

- **Fix:** an error under iec-3 and `--strict`; elsewhere a warning, at least where a positional argument does not get the slot of its place.
- `SEL(TRUE, 1, IN0 := 2)` is the same: 1, no message.

### 14. Inputs left out of a METHOD or a positional block call

`k.Mx(1)`, `it.Mx(1)` and `k(1)` with inputs `a, b` are accepted, b = 0 or its last value. `F(1)` is refused ("missing required input").

- **Cause:** `checkRequiredFunctionInputs` (`src/semantic/analyzer.ts`, message at `:8105`) sees FUNCTIONs only.
- **Fix:** refuse a positional list that is too short in every call; for a named list, one rule for FUNCTION and METHOD.

### 15. FOR with bounds its control variable cannot count to

| Statement, `j : INT` | Result |
| --- | --- |
| `FOR j := 0 TO 70000` | never ends (200001 iterations counted, then stopped by the program) |
| `FOR j := 0 TO 5 BY 0`, or BY a constant 0 | never ends |
| `FOR j := 0 TO 1 BY 0.5` | never ends |
| `FOR j := 0 TO 1.5`, `FOR j := 1.5 TO 3` | runs, the value cut |
| `FOR j := 0 TO TRUE`, or with BOOL variables as start, end and step | runs |

- No message in any set, `--strict` included. A REAL variable as the end value does warn.
- **Cause:** `isUntypedNumericLiteral` exempts REAL literals too (`type-checker.ts:23466`, `:23487`), BOOL counts as assignable to INT, the step has
  no such check, and no constant is compared with the range of the control variable.
- **Fix:** refuse REAL and BOOL, literals included; warn about a constant step 0 and a constant end outside the type.
- `FOR i := 0 TO 127` with a SINT, and every end at the limit of its type, never ends either. HANDOFF.md records that for `TO 0 BY -1` as the
  behaviour of the PLC; a warning for a constant end at the limit would still help.

### 16. The FOR warning misses elements and members

`FOR i := 0 TO a[0] DO a[0] := 1; ... END_FOR` and the same with `s.n` change the number of iterations (2, not 4) without the warning that
`TO e DO e := ...` gets, and without the error under iec-3 and `--strict`.

- **Cause:** `bare` in `checkForAlterations` (`type-checker.ts:23962`) takes plain names only.
- **Fix:** compare whole paths where the indexes are constants; a warning where one is not.

### 17. Smaller points

- `k(EN := 5)`, `k(ENO := TRUE)` on a block: accepted. A FUNCTION's are refused.
- `VAR EN : BOOL` (a local) or `VAR_INPUT ENO`, `VAR_OUTPUT EN` in a block: accepted, and `k(EN := TRUE)` does not touch the local.
- `CASE s OF 300:` with a SINT: accepted, never matches (open point 125 has the typed label).
- Two statement labels of one name in a body, and a label named as a variable: accepted.

## Class 5: wording

### 18. `Cannot assign En to En`

`FOR v := A1 TO C1` with v of an enumeration, default and iec-3, prints "Cannot assign En to En" twice before the message that matters ("FOR
control variable 'v' must be an integer type, got EN"), which spells the type in capitals.

### 19. Others

- `k(a => x)` on a block's VAR_IN_OUT: "VAR_IN_OUT 'a' is not assigned in this call". It should name the `=>`.
- `JMP lab;` gives four parse errors; labels are accepted, so "JMP is not supported" would tell more.
- `f := F(EN := TRUE, EN := FALSE)` with a local `f : INT` beside FUNCTION F: "Parameter 'EN' of 'INT' is given more than once".

## Covered without a finding

- IF, CASE, FOR, WHILE, REPEAT, EXIT, CONTINUE and RETURN, nested in each other, in FUNCTION, FUNCTION_BLOCK, METHOD, ACTION, getter, setter and
  PROGRAM bodies, on VAR, VAR_INPUT, VAR_OUTPUT, VAR_IN_OUT, VAR_TEMP, VAR_STAT, VAR_INST, inherited members and globals (36 forms in 16 bodies).
- CASE on enumerations, subranges, aliases, calls, elements, constants, LINT and ULINT limits, CHAR and overlapping labels.
- Calls with in/outs in the conditions of WHILE, UNTIL, ELSIF and CASE, behind AND_THEN and OR_ELSE, and in nested arguments: run as often as
  written, for INT, alias, subrange and CONFIGURATION globals.
- Order of operands and of arguments (without a receiver that changes), index and output targets evaluated once.
- Defaults of inputs, outputs, results and STRUCT members at every call; outputs captured into elements, members, bits, properties, aliases,
  subranges and wider types; EN FALSE keeps the target and skips the arguments.
- Direct and mutual recursion of FUNCTION, METHOD and ACTION, with outputs, in/outs, STRUCT and STRING results, VAR_INST and VAR_STAT.
- Two results left out as known: FOR over a CONFIGURATION global (FINDINGS-CONFIG.md 1), a block holding itself (FINDINGS-OOP.md 19).

Not covered: threaded builds, `--test` files, IL bodies, `-O2`.
