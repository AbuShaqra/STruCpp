# HUNT 07: CONFIGURATION, RESOURCE, TASK, global and external variables, located variables, RETAIN, several tasks

Base: `fix/findings-open-leftovers` at `2dd0d1a4`. Nothing in the compiler was changed.
Classes: 1 wrong value, crash or race; 2 fails in g++; 3 correct code refused; 4 wrong code accepted without a word; 5 wording.

About 540 programs, about 900 program and dialect combinations (default set, `--dialect iec-3`, the TwinCAT set). Every finding was
reproduced. Unless a finding says otherwise, the result is the same in each set that was tried (the default set and `iec-3` at least).
"IEC" statements about the grammar are from knowledge of Edition 3, not checked against the text here; those that need a check say so.

Programs below leave out this frame where it does not matter (`G` is the VAR_GLOBAL content):

```
CONFIGURATION Cfg
VAR_GLOBAL G END_VAR
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM ia WITH T1 : PA;
END_RESOURCE
END_CONFIGURATION
```

## Class 1: wrong value, crash, race

### 1. FOR over a CONFIGURATION or RESOURCE global counts a temporary: endless loop, or no iteration at all
```
G: i : INT;
PROGRAM PA
VAR_EXTERNAL i : INT; END_VAR
VAR n : INT; END_VAR
FOR i := 1 TO 3 DO n := n + 1; END_FOR;
END_PROGRAM
```
- Expected: n = 3, i = 4. Actual: never ends, i stays 0, no diagnostic. `FOR i := 10 TO 1 BY -3` runs zero times instead of four.
- Same in a FUNCTION, FUNCTION_BLOCK, METHOD and ACTION, and for a RESOURCE or RETAIN global. A file-level global works.
- Cause: `generateForStatement` (`src/backend/codegen.ts:14598`) uses `generateVariableExpression(variable)` as the loop variable. For a
  shared global that is a read, so it emits `for (I->read() = 1; I->read() <= 3; I->read()++)`.
- In a `--test` file the same loop over a CONFIGURATION global (`FOR i := 1 TO 3` in a TEST) fails in g++ instead:
  `no match for 'operator=' (GlobalVar<IEC_INT> and int)`.
- Fix: for a shared global emit the start, the test and the step through `write()`/`read()`, as an assignment to it does.

### 2. A block that uses a VAR_EXTERNAL inherited from its base reads the pointer, not the global
```
G: en1 : BOOL := FALSE;
FUNCTION_BLOCK FB
VAR_EXTERNAL en1 : BOOL; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FC EXTENDS FB
VAR_OUTPUT o : INT; q : BOOL; END_VAR
IF en1 THEN o := 1; ELSE o := 2; END_IF;
q := NOT en1;
END_FUNCTION_BLOCK
```
- Expected: o = 2, q = TRUE. Actual: o = 1, q = FALSE, no diagnostic. `SEL(en1, 5, 6)` gives 6, not 5.
- Other types and uses fail in g++ (class 2): `c := c + 1` ("invalid conversion from 'int' to 'GlobalVar<IEC_INT>*'"), `c.i`, `arr[1]`,
  `en1 AND TRUE`. In the body and in a METHOD. A base whose external names a file-level global works, and so does a derived block that
  declares the VAR_EXTERNAL again.
- Cause: `scopeExternalNames` (`codegen.ts:24840`) and `collectFBExternals` (`codegen.ts:5131`) take the block's own VAR blocks only, so an
  inherited name is emitted as the bare C++ pointer member, which converts to `true`.
- Fix: add the VAR_EXTERNALs of all bases to the names that are rewritten (not to the members).

### 3. INTERVAL and PRIORITY that are not a plain literal become 0 without a word
```
G (CONSTANT): ti : TIME := T#50ms; pr : INT := 7;
TASK T1(INTERVAL := ti, PRIORITY := pr);
```
- Expected: 50 ms and 7, or a refusal. Actual: `TaskInstance("T1", 0LL, 0, ...)`; 0 means event-driven, and the REPL runs it at 20 ms.
- The same for `LTIME#50ms`, `(T#5ms)`, `T#5ms*2`, `(3)`, `1+2` and `-5`.
- Cause: `extractTimeValue` (`src/project-model.ts:1639`) takes a literal of type TIME only and `extractIntValue` (`:1659`) a literal
  number only; an `undefined` result is dropped in `processTask` (`:1207`).
- Fix: fold constant expressions, accept LTIME, and make a value that cannot be read an error.

### 4. TASK SINGLE is ignored
```
G: s : BOOL;
TASK T1(SINGLE := s, PRIORITY := 1);
```
- Expected: the program runs on a rising edge of `s`, or a refusal. Actual: accepted; the task has interval 0 and no trigger, and the program
  runs although `s` stays FALSE.
- Cause: `processTask` (`project-model.ts:1207`) reads INTERVAL and PRIORITY and drops every other property.
- Fix: an error "SINGLE is not supported" until it is.

### 5. Globals outside a CONFIGURATION race between tasks, with no lock and no warning
```
VAR_GLOBAL s : STRING; END_VAR          (file level)
PROGRAM PA  s := 'abcdefgh';  END_PROGRAM
PROGRAM PB  VAR l : STRING; END_VAR  l := s;  END_PROGRAM
```
Two tasks, `STRUCPP_THREADED`, `-fsanitize=thread`.
- Actual: ThreadSanitizer reports a data race, so a STRING or STRUCT can be read half written. The compiler says nothing, while it does
  warn about a VAR_IN_OUT of a CONFIGURATION global.
- The same for a library's VAR_GLOBAL, a VAR_STAT (TwinCAT set), a function block instance in a file-level VAR_GLOBAL, and a PROGRAM's
  variable read by another task as `PA.s` (TwinCAT set).
- Cause: file-level globals are emitted as plain storage by design (`collectFileScopeGlobals`, `project-model.ts:337`); docs/ARCHITECTURE.md
  states the lock for CONFIGURATION globals only and does not say the others have none.
- Fix: at least warn when two tasks reach one of them in a threaded or multi-task build, and document it; or lock them too.

### 6. A library's VAR_GLOBAL RETAIN is not retained, without a warning
```
library:  VAR_GLOBAL RETAIN gg : INT := 4; END_VAR  FUNCTION LF : INT  gg := gg + 1; LF := gg;  END_FUNCTION
program:  VAR RETAIN z : INT; END_VAR  z := LF();
```
- Expected: `GG` and `IA.Z` in the retain table, or a warning. Actual: only `IA.Z`; `gg` starts at 4 after a power cycle.
- Cause: `src/backend/debug-table-gen.ts:1602` walks the CONFIGURATION and the file-level globals of the sources; library globals are never
  visited, so not reported either.
- Fix: visit the loaded libraries' RETAIN globals, or warn as is done for a library block without its internal variables.

### 7. A VAR_INST variable of a METHOD is left out of a RETAIN instance, without a warning (default and TwinCAT set)
`VAR RETAIN f : FB; END_VAR`, FB has only `METHOD M` with `VAR_INST a : INT; END_VAR`: the retain table is empty. docs/IEC_COMPLIANCE.md says a
VAR_INST is "stored with the function block instance"; the decision in HANDOFF.md names VAR_STAT only. Fix: retain it, or warn.

### 8. A PROGRAM with a VAR_IN_OUT is accepted as a program instance and faults in its first cycle
```
PROGRAM PA
VAR_IN_OUT z : INT; END_VAR
z := z + 1;
END_PROGRAM
```
- Actual: no diagnostic; "Null reference dereference in VAR_IN_OUT". Nothing can bind `z`, since program connections are refused (finding 23).
- Cause: `processResource` (`project-model.ts:1137`) checks only that the program type exists.
- Fix: an error at the program instance.

### 9. A global whose initial value reads itself is accepted
`G: c : INT := c + 1;` reads the storage before it is set (1 was seen). `a := b; b := a` is refused as a cycle. The same for a file-level global
and for a program variable. The `iec-3` set refuses it for globals, not for a program variable. Cause: the cycle check
(`reportGlobalInitialCycles`, called at `src/semantic/type-checker.ts:16969`) does not report a cycle of one. Fix: count a self-reference as a cycle.

## Class 2: passes the check, fails in g++

### 10. Names and types in CONFIGURATION globals are not checked
| G | g++ says |
|---|---|
| `c : INT := zz;` | 'ZZ' was not declared in this scope |
| `c : INT := Nof(1);` | 'NOF' was not declared in this scope |
| `c : E1 := zork;` (E1 an enumeration) | 'ZORK' was not declared |
| `c : ARRAY[0..1] OF INT := [zz, 1];`, `c : S1 := (a := zz);` | 'ZZ' was not declared |
| `c : INT := FX;` (FX a FUNCTION) | 'FX' was not declared |
| `c : UNK;`, `c : ARRAY[0..1] OF UNK;`, `c : REF_TO UNK;` | 'IEC_UNK' / 'UNK' was not declared |
| `c : FX;` (FX a FUNCTION) | 'IEC_FX' was not declared |

- The first five rows and the unknown types are refused with a clear message in a file-level VAR_GLOBAL and in a PROGRAM.
- Cause: `validateInitialValueNames` (`src/semantic/analyzer.ts:10055`) and `validateTypeReferences` (`:9232`) do not visit
  `ast.configurations[].varBlocks`.
- Fix: visit them, RESOURCE blocks included.
- Also: a PROGRAM as the type of a global (`c : PB;`) fails in g++ ("incomplete type") in a CONFIGURATION and at file level.

### 11. A METHOD's own VAR_EXTERNAL of a CONFIGURATION global
```
G: c : INT := 4;
FUNCTION_BLOCK FB
METHOD PUBLIC M : INT
VAR_EXTERNAL c : INT; END_VAR
c := c + 1; M := c;
END_METHOD
END_FUNCTION_BLOCK
```
- Actual: `no match for 'operator=' (GlobalVar<IEC_INT> and int)`. A file-level global works.
- The declaration is not checked at all: `VAR_EXTERNAL zz : INT` without a global reaches g++ ("'ZZ' was not declared"), and `c : DINT` for an INT
  global is accepted.
- Cause: `processFunctionBlock` (`project-model.ts:~870`) collects the block's VAR blocks, not its methods'; codegen has the local pointer only
  for a FUNCTION (`codegen.ts:7602`).
- Fix: do for a METHOD what is done for a FUNCTION, in both places.

### 12. A METHOD's local or input that hides the block's VAR_EXTERNAL
FB with `VAR_EXTERNAL c : INT`, `METHOD M : INT  VAR c : INT := 9; END_VAR  M := c;` (or `VAR_INPUT c`). Expected 9. Actual: `base operand of '->' has
non-pointer type 'IEC_INT'`. The names are removed from `scopeExternalNames` (`codegen.ts:24845`), but another set still rewrites the access
(which one was not traced). Fix: remove the hidden names there as well.

### 13. Program instance names
- Two instances of one name in a RESOURCE (`ia` twice, or `ia` and `IA`): accepted, then `redeclaration of 'Program_PA Configuration_CFG::IA'`.
  Expected: an error at the second.
- One name in two RESOURCEs (`R1` and `R2` each with `ia`): the same g++ error. An instance name belongs to its resource, so this should build.
- An instance named like a CONFIGURATION global some program reads (`G: ib : INT`, `PROGRAM ib WITH T1 : PB;`, PA has `VAR_EXTERNAL ib`):
  `no matching function for call to 'Program_PA(Program_PB*)'`; the constructor's `&IB` finds the member, not the global.
- Cause: instances are emitted as members under their bare name (`codegen.ts`, `generateConfigurationHeaderFromModel`), and the externals are passed as
  `&${globalCppName(ext.name)}` without the namespace (`codegen.ts:9264`).
- Fix: refuse a duplicate within a resource, qualify the member name by resource where needed, and write `&strucpp::IB`.

### 14. A RESOURCE without a TASK, or a CONFIGURATION without a RESOURCE
- `RESOURCE R ON PLC PROGRAM ia : PA; END_RESOURCE`: `'tasks_storage' was not declared in this scope`, and the instance is dropped (no member `IA`, no
  diagnostic). An empty RESOURCE gives the same error, an empty CONFIGURATION `'resources_storage' was not declared`.
- Cause: `project-model.ts:1137` adds an instance without a task to the first task, and drops it when there is none; codegen writes
  `&tasks_storage[0]` anyway.
- Fix: give such a resource a default task; emit no storage reference for an empty list.

### 15. Two CONFIGURATIONs
- Of one name: `redefinition of 'class Configuration_CFG'`. Expected: an error in ST.
- Of different names with different instances: the program builds, the debug table does not (`'Configuration_C1' has no member named 'IB'`).
  `debug-table-gen.ts:1673` walks every configuration but takes `g_config` to be the first (`:1731`).
- `--build` leaves out the programs of the second one without a word (`src/backend/repl-main-gen.ts:377` takes `configurations[0]`).

### 16. Located variables that reach g++
| Declaration | g++ says |
|---|---|
| `VAR CONSTANT k AT %MW21 : INT := 3; END_VAR` in a PROGRAM (works in a CONFIGURATION) | invalid conversion from 'const void*' to 'void*' |
| `a AT %MW65536 : INT;` or `a AT %MW65535 : ARRAY[0..1] OF INT;` | narrowing conversion of '65536' to 'uint16_t' |
| `a AT %MW1 : REF_TO INT;` | 'IEC_REF_TO<short int>' has no member named 'raw_ptr' |

Cause: `validateLocatedVariables` (`analyzer.ts:5520`) checks neither the index range of `LocatedVar`, nor CONSTANT, nor the reference level (it
compares the target's type name). Fix: three checks there.

### 17. A variable of a PROGRAM type whose PROGRAM has a VAR_EXTERNAL
`VAR p : PB; END_VAR  p(a := 3);`, PB reads a CONFIGURATION global: `no matching function for call to 'Program_PB::Program_PB()'`. It builds without the
VAR_EXTERNAL. Cause: the constructor takes the globals as arguments (`codegen.ts:7864`), and a member gets none. Fix: pass them where a
program-typed member is created.

### 18. A variable or global named IEC_INT or IEC_BOOL
`VAR IEC_INT : INT; a : ARRAY[0..1] OF INT; END_VAR`: `declaration ... changes meaning of 'IEC_INT'`. Of 35 C++ and runtime names tried as global, local and
instance this was the only one that failed in g++. `IEC_BOOL`, tried afterwards, does the same ("'IEC_BOOL' does not name a type"), so
presumably each `IEC_<type>` does. Fix: treat them as names to be renamed.

### 19. A REAL literal in an array initializer of INT (outside this area, found on the way)
`a : ARRAY[0..1] OF INT := [1.5, 2];`: `narrowing conversion of '1.5e+0' from 'double' to 'short int'`. The scalar `i : INT := 1.5` is taken without a word (i = 1).

## Class 3: correct code refused

### 20. VAR_EXTERNAL of an inline subrange or enumeration never matches its global
`G: c : INT(0..5) := 4;` with `VAR_EXTERNAL c : INT(0..5);`, and the same for `(red, green, blue)`, at file level too:
"Type mismatch for VAR_EXTERNAL 'c' in program 'PA': expected '__INLINE_SUBRANGE_CFG_C' but found '__INLINE_SUBRANGE_PA_C'". The names shown are internal.
Cause: `sameInlineElementTypes` (`src/frontend/lower-inline-array-elements.ts:673`) compares the shape of inline arrays only. Fix: compare the
base and bounds of inline subranges and the values of inline enumerations, and print them as written.

### 21. A located variable of an alias or subrange type
`TYPE AI : INT; END_TYPE  i AT %MW20 : AI;`: "Type 'AI' is not compatible with address size 'W'". Also `SB : INT(0..5)`, the inline `INT(0..5)` (message: "Type the
inline subrange of 'PA.k' is not compatible"), an enumeration, and `ARRAY[0..1] OF AI`. Cause: `resolveLocatedShape` (`analyzer.ts:412`)
returns the written type name and does not follow it. Fix: resolve it to its elementary base. TIME at `%MD` and LTIME at `%ML` are refused too;
the runtime keeps a TIME in 64 bits, so that one may be meant and should be documented.

### 22. Direct addresses without a name
`%QW2 := %IW6;` in a body ("Unexpected `%IW6` after `:=`") and `VAR AT %IW6 : INT; END_VAR` ("Expected `END_VAR`, found `AT`"). IEC has both forms (check the text).
Cause: the parser takes a DirectAddress only after `AT` (`src/frontend/parser.ts:729`, `:803`).

### 23. Parts of the configuration grammar that do not parse
| Form | Message today |
|---|---|
| `PROGRAM ia WITH T1 : PA(x := a, y => b);` | Expected `Semicolon`, found `(` |
| `PROGRAM RETAIN ia WITH T1 : PA;` | Expected `Identifier`, found `RETAIN` |
| TASK and PROGRAM directly in a CONFIGURATION, without a RESOURCE | Expected `END_CONFIGURATION`, found `TASK`, and two more |
| `VAR_ACCESS ... END_VAR` | Expected `END_CONFIGURATION`, found identifier `VAR_ACCESS` |
| `VAR_CONFIG ... END_VAR` | Expected `END_CONFIGURATION`, found identifier `VAR_CONFIG` |

Cause: `configurationDeclaration` to `programInstance` (`parser.ts:1445` to `1513`). docs/IEC_COMPLIANCE.md lists CONFIGURATION, RESOURCE and program
instances as supported and does not name these gaps. Fix: at least a message "not supported" and a row in that table.

### 24. The same global name in two RESOURCEs
`R1` and `R2` each with `VAR_GLOBAL g1`: "need distinct names". The limit is documented in docs/IEC_COMPLIANCE.md; listed because IEC gives each resource its
own scope. One PROGRAM type instantiated in both, reading its resource's `g1`, therefore cannot be written.

## Class 4: wrong code accepted without a word

### 25. TASK properties are not checked
All accepted: `INTERVALL := T#50ms` (interval 0), INTERVAL twice (the last wins), `PRIORITY := TRUE` and `PRIORITY := 'a'` (0), `PRIORITY := 2.9` (2),
`INTERVAL := 100` (0), `INTERVAL := nope` with nope undeclared (0), and `TASK T8();`. Cause and fix as in 3 and 4: refuse unknown and repeated
names and values of another type.

### 26. Two TASKs or two RESOURCEs of one name
`TASK T1(...); TASK T1(...); PROGRAM ia WITH T1 : PA;`: the program goes to the second. Two `RESOURCE R` are both kept. Cause: `taskMap.set`
(`project-model.ts`, `processResource`) overwrites, and resource names are never compared. Fix: an error at the second.

### 27. Other variable blocks in a CONFIGURATION are dropped
`VAR`, `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR_TEMP` and `VAR_EXTERNAL` directly in a CONFIGURATION are accepted and ignored, with an unknown type in them
too. In a RESOURCE they are refused ("a RESOURCE declares only VAR_GLOBAL"). Cause: `checkResourceGlobals` (`project-model.ts:1018`)
tests `block.resourceName !== undefined`. Fix: refuse them in both.

### 28. An initial value on a VAR_EXTERNAL is ignored
`VAR_EXTERNAL c : INT := 5; END_VAR` for `c : INT := 4`: reads 4. docs/IEC_COMPLIANCE.md refuses this for VAR_EXTERNAL CONSTANT only. Fix: refuse it always; if vendor
tools take it, warn there.

### 29. A FUNCTION reaches the global of another RESOURCE
`R1` has `VAR_GLOBAL q1`; `FN` has `VAR_EXTERNAL q1`; PB, an instance in `R2`, calls `FN()`: runs and writes R1's `q1`. The same through a function block is
refused. Cause: `externalsReachedBy` (`project-model.ts:962`) follows the types of variables, not calls. Fix: follow called FUNCTIONs as well.

### 30. AT that has no effect
- `VAR a AT %MW1 : INT; END_VAR` in a FUNCTION: accepted, no located entry. In a METHOD it is refused, but the message names the FUNCTION_BLOCK, not the METHOD.
- `TYPE S : STRUCT a AT %MW0 : INT; END_STRUCT; END_TYPE`: accepted, no located entry.
- `a AT %IW2.5 : INT`: accepted as word 2 with bit 5 in the table, and `%IW2.5` beside `%IW2.6` is a "Duplicate address". `parseAddress` (`analyzer.ts:280`) takes the second
  number as a bit for every size. Fix: refuse it for sizes other than X.

### 31. CONSTANT RETAIN and RETAIN NON_RETAIN on a CONFIGURATION global
`VAR_GLOBAL CONSTANT RETAIN g1 : INT := 4; END_VAR` in a CONFIGURATION: accepted, and `G1` takes a slot in the retain data. In a POU: "Variable cannot be both RETAIN and
CONSTANT". Cause: `validateVarModifiers` (`analyzer.ts:5666`) is not run on configuration blocks.

### 32. VAR_EXTERNAL in a TEST is a new local variable
```
TEST 'ext'
VAR_EXTERNAL s : INT; END_VAR
ASSERT_EQ(s, 3);      // G: s : INT := 3
END_TEST
```
Actual: "s expected 3, got 0"; a name no global has (`zork : DINT`) is accepted as well. docs/TESTING.md says to name the global directly, which works.
Fix: bind it, or refuse the block.

### 33. A program instance without a task joins the first task
`PROGRAM ib : PA;` beside `TASK T1`: runs in T1, with a warning. IEC runs such a program at the lowest priority, continuously (check the text). Reported because the
warning states the assignment but not that it differs.

## Class 5: wording

### 34. The size letter in a located-variable message is respelled as a variable's name
`VAR d : INT; q AT %MD0 : INT; END_VAR`: "Type 'INT' is not compatible with address size 'd' in '%MD0'". Without a variable `d` it says 'D'. Presumably the pass that
respells quoted names (`src/semantic/declared-spellings.ts`) takes the quoted letter for a name (not traced). Fix: do not quote the letter.

### 35. VAR_EXTERNAL mismatch of a named and an inline array shows an internal name
`G: c : AA;` (AA : ARRAY[0..3] OF INT) with `VAR_EXTERNAL c : ARRAY[0..3] OF INT;`: "expected 'AA' but found '__INLINE_ARRAY_INT'". `checkVarExternalReferences` and
`addVarExternal` print `ext.typeName`; `declaredTypeText` would print the array.

### 36. The REPL takes names in upper case only
`get ia.x` gives "Unknown program: ia" and `get IA.x` "Unknown variable: x in IA"; `get IA.X` works. ST names ignore case, and the example in docs/REPL.md
uses `Main.counter`.

### 37. The runtime states the opposite priority order
`src/runtime/include/iec_std_lib.hpp:146`: "Task priority (higher = more important)". In IEC 0 is the highest priority. The value is passed on unchanged, so only a host that
follows the comment goes wrong.

## Covered without a finding

- **Shared globals under two tasks (thread sanitizer, 1500 to 3000 cycles a task):** scalars, bits, STRUCT fields, whole STRUCTs and arrays, arrays of STRUCT, STRING and
  WSTRING functions, dates and times, enumerations, subranges, comparisons, CASE, WHILE, REPEAT and IF conditions, FOR bounds, SEL/MAX/MOVE, EN/ENO,
  inputs and captured outputs of FUNCTIONs and FBs, properties, interfaces, REFERENCE TO inputs, located globals, RESOURCE globals, constants,
  TON/TOF/CTU/CTD. No race and no lock-order report. 16 of these forms were repeated in a METHOD, also clean.
- **Lock order:** two globals each indexing the other, nested element indices, indices that call a FUNCTION reading the other global, whole-value copies both
  ways, FB calls with inputs and outputs on both. No deadlock. A fault inside a locked access releases the lock.
- **In-outs and REF of a shared global** race as the compiler's warning says.
- **Access forms, single task:** VAR_EXTERNAL in PROGRAM, FB, FUNCTION, PROPERTY and ACTION; ARRAY[*]; in-outs; whole copies; type checks between
  external and global (length, bounds, rank, reference level, CONSTANT); initial values that depend on each other in any order, through FUNCTIONs and
  on file-level or library globals; FB_init counting in a global.
- **RETAIN:** inheritance through instances, arrays and STRUCTs, NON_RETAIN members, extended blocks, RESOURCE globals, two instances and two resources, PERSISTENT,
  enumerations, subranges, multi-dimensional arrays, standard blocks. A constant inside a RETAIN instance is stored but not overwritten on load.
- **Located variables:** all areas and sizes, arrays crossing a byte, named array types, constant bounds, overlaps between a PROGRAM and the CONFIGURATION, bit range,
  two instances of a located PROGRAM, wildcard addresses.
- **Structure:** blocks in any order, execution order of tasks and instances, interval units, negative and sub-millisecond intervals, unknown task or program type,
  REPL scheduling of three tasks, libraries with globals, constants, types and FUNCTIONs used by CONFIGURATION globals.
- **Not covered:** forcing under threads, IL bodies, debug writes while tasks run, `--strict`.
