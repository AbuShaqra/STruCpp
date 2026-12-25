# HUNT 10: the ST unit test framework

Area: `--test`, `--list-tests`, the JSON report, assertions of every type, SETUP and TEARDOWN, MOCK and MOCK_FUNCTION, ADVANCE_TIME,
access to members, several files, faults and time limits, wrong test files.

Base: `fix/cloud-packages` at `45970218` (the rule for HUNT jobs in WORK.md). It holds everything of `fix/findings-open-leftovers`.
Nothing in the compiler was changed.
Classes: 1 wrong value, crash or race; 2 passes the check and fails in g++; 3 correct code refused; 4 wrong code accepted without a word; 5 wording.

About 375 test programs were built with g++ and run (default set unless a finding says otherwise; some with `iec-3`, `--strict` and the
TwinCAT set), 18 of them again with ASan and UBSan. 164 declarations and statements were also checked twice, as a PROGRAM body and as a TEST body, to find
rules only one of them has (34 of these also under `iec-3`). Every finding was reproduced. "IEC" statements are from knowledge of Edition 3, not checked against its text here.
`--test-build-only`, named in the job, does not exist on this base, so it was not covered.

Most programs use this block:

```
FUNCTION_BLOCK Sn VAR_OUTPUT v : INT := 7; END_VAR v := 1; END_FUNCTION_BLOCK
```

## Class 1: wrong value, crash, wrong report

### 1. A SETUP or TEST variable whose initial value reads one that is not initialized yet takes memory's old content
```
TEST 'y' VAR a : INT := a + 1; END_VAR ASSERT_EQ(a, 1); END_TEST            // got -5174
SETUP VAR b : INT := a + 1; a : INT := 5; END_VAR END_SETUP                 // b is 1, not 6
SETUP VAR c : STRING := d; d : STRING := 'hello'; END_VAR END_SETUP         // c is ''
SETUP VAR b : INT := a[1]; a : ARRAY[0..1] OF INT := [5, 6]; END_VAR END_SETUP   // b is 0, not 6
```
- Expected: as in a POU, where `b` is 6 and `c` is 'hello' (a FUNCTION_BLOCK and a PROGRAM order the initial values by what they read).
- Actual: no diagnostic. The C++ reads the member or local before its constructor ran, so the value is whatever is in memory (undefined behaviour).
  `TEST VAR s : STRING := s;` beside a SETUP variable `s` reads its own unconstructed self too.
- Cause: `generateSetupStruct` (`src/backend/test-main-gen.ts:760`) and `generateVarDeclaration` (`:1022` to `:1040`) emit the declarations in the order
  written, without the ordering a POU's initial values get.
- Fix: use the POU's ordering for both; refuse or define a variable that reads itself, as decided for POUs. See 8 for the TEST form that fails in g++.

### 2. A test that crashes or never ends loses the results of all other tests
```
TEST 'ok' END_TEST
TEST 'a' VAR i : INT; END_VAR WHILE TRUE DO i := 1; END_WHILE; END_TEST
```
- Actual, text: only `Error: Test binary crashed with signal SIGTERM`; the passed test is not shown, nor which test hung.
  JSON: `files` is empty and the only diagnostic is "the test runner produced no report", exit 2.
- The same with endless recursion and a wild POINTER TO (SIGSEGV).
- The limit is 30 s for the whole run, not per test: three correct tests of 1E9 loop passes each are killed as well. The limit is in no
  document, the message calls it a crash, and it cannot be set.
- Cause: `execFileSync(..., timeout: 30000)` (`src/node/cli.ts:1803`) and the message at `:1814`; the runner prints through a buffered stdout
  (`iec_test.hpp:473`) and the JSON only at the end (`run_json`).
- Fix: flush after each test (in JSON one line per test, or a line "started"), report the test that was running as faulted, name the time
  limit in the message, and make the limit an option.

### 3. More than 1 MB of output ends the run
```
FUNCTION Fill : STRING[60000] VAR i : INT; END_VAR
Fill := 'abcdefghijklmnopqrstuvwxyz'; FOR i := 1 TO 10 DO Fill := CONCAT(Fill, Fill); END_FOR; END_FUNCTION
TEST 't0' ASSERT_EQ(Fill(), 'x'); END_TEST      // 60 such tests
```
- Actual: the output stops in the middle and "Test binary crashed with signal SIGTERM" follows.
- Cause: no `maxBuffer` in the `execFileSync` call at `src/node/cli.ts:1803`; Node's default is 1 MB and it kills the child.
  The g++ call just above it has the same default for its messages.
- Fix: set `maxBuffer`, and shorten long values in failure messages.

### 4. ADVANCE_TIME with a negative number sets the clock back, below 0 to 49 days
```
TEST 'a' ADVANCE_TIME(-1000000); ASSERT_EQ(TIME(), T#0s); END_TEST      // got T#49d17h2m47s295ms
```
- No diagnostic. `ADVANCE_TIME(T#5ms); ADVANCE_TIME(-1000000)` gives 4 ms. A ULINT above LINT's range goes backwards too: 18446744073709551615 is -1 ns.
- Cause: the statement is lowered to a plain addition (`src/backend/codegen.ts:9812`); `refuseAdvanceTimeOperand` (`src/semantic/type-checker.ts:2248`) checks the type only.
- Fix: refuse a negative constant, fault on a negative value.

### 5. MOCK_VERIFY_CALL_COUNT cuts the expected count to 32 bits
```
TEST 'b' VAR f : Sn; END_VAR MOCK f; f(); MOCK_VERIFY_CALL_COUNT(f, 4294967297); END_TEST     // passes with 1 call
```
- Cause: `static_cast<int>` (`src/backend/test-main-gen.ts:1179`). Fix: compare as LINT.

### 6. ASSERT_NEAR of LINT and ULINT compares LREALs
```
TEST 'a' VAR a : LINT := 9007199254740993; END_VAR ASSERT_NEAR(a, LINT#9007199254740992, 0); END_TEST      // passes
```
- Expected: a failure, the difference is 1. ASSERT_EQ of the two is right.
- Cause: `assert_near` casts all to double (`src/runtime/include/iec_test.hpp:384`). Fix: compute integers as integers.

### 7. The JSON report gives a wrong line or repeated tests
- The line of a fault is searched as `line (\d+)` in the whole text, which ends with the test's name. A call through a NULL interface has no
  line of its own, so the name's number is taken:
  ```
  INTERFACE I1 METHOD M END_METHOD END_INTERFACE
  TEST 'see line 77' VAR p : I1; END_VAR
  p.M(); END_TEST                                 // "line": 77
  ```
  Without a number in the name the line is 0, and the text says "Null reference dereference in call through a NULL interface, task ...", with no POU or line,
  where a NULL REF_TO names both. Cause: `testJsonReport` (`src/node/cli.ts:1573`, the regular expression) and `iec_pointer.hpp:1552`.
- The same file given twice (`--test t.st t.st --json`, for example from two patterns): the tests run twice, each of the two entries holds all
  results, and the summary counts 4 tests for 2 runs. Cause: files are matched by name (`cli.ts:1597`) and grouped by name (`test-main-gen.ts`, `fileGroups`).
  Fix: drop the second mention, or refuse it.

## Class 2: passes the check, fails in g++

### 8. A TEST variable's initial value that reads a later variable
```
TEST 'x' VAR b : INT := a + 1; a : INT := 5; END_VAR ASSERT_EQ(b, 6); END_TEST        // 'A' was not declared in this scope
```
- The PROGRAM form gives 6. Also when a SETUP variable `a` exists beside the TEST's own. Cause and fix: as 1.

### 9. MOCK of a member of a PROGRAM named directly
```
PROGRAM M VAR fa : Sn; END_VAR fa(); END_PROGRAM
TEST 'a' MOCK M.fa; M(); MOCK_VERIFY_CALLED(M.fa); END_TEST          // 'M' was not declared in this scope
```
- Fails whether or not the project's code names M (`program_methods`, the TwinCAT set). `VAR m1 : M; END_VAR MOCK m1.fa` works, and docs/TESTING.md says `MAIN.fa` is reached.
- Cause: `resolveMemberPath` (`src/backend/test-codegen.ts:467`) writes the first name as it is; the instance is `__test_program_M` or the header's
  (`sharedProgramInstance`, `:109`). `rootNamesInTests` (`test-main-gen.ts`) does not look into mock paths either, so a program named only in a MOCK gets no instance.

### 10. MOCK of a global whose C++ name differs, or named by its list
```
VAR_GLOBAL sn : Sn; END_VAR
TEST 'a' MOCK sn; sn(); END_TEST                        // a global named as its type
VAR_GLOBAL f : Sn; END_VAR
TEST 'a' MOCK GVL.f; GVL.f(); END_TEST                  // TwinCAT set, --global-list s.st=GVL: 'GVL' was not declared
```
- Reading and calling the same names in the test works; `MOCK` and both `MOCK_VERIFY_*` fail. Cause: `resolveMemberPath`, as 9.
- Fix for 9, 10 and 11: build the path as a VariableExpression and let the ordinary code generation write it.

### 11. MOCK through a REFERENCE TO
```
TEST 'a' VAR f : Sn; a : REFERENCE TO Sn; END_VAR a REF= f; MOCK a; a(); MOCK_VERIFY_CALLED(f); END_TEST
```
- `IEC_REFERENCE_TO<SN>` has no member `__mocked_`. Also a REFERENCE TO member on the path (`MOCK c.r`). The call `a()` itself works.

### 12. What a MOCK or MOCK_VERIFY names is not checked
Each of these reaches g++:
```
MOCK f;                 // f undeclared: only the warning "Unknown variable 'F' in MOCK statement"
MOCK i;                 // i : INT
MOCK a;                 // a : ARRAY[0..2] OF Sn, also as a member of a block
MOCK p;                 // p : REF_TO Sn, or an INTERFACE variable
MOCK m1;                // m1 : M, a PROGRAM; also MOCK M
MOCK Sn;                // a type
MOCK f.x;               // no such member
MOCK f.Meth;            // a METHOD
MOCK_VERIFY_CALLED(f.v);          // an INT output
MOCK_VERIFY_CALLED(Fun);          // a FUNCTION
```
- Cause: `validateMockInstancePath` (`src/semantic/analyzer.ts:14096`) looks up the first name only and warns.
- Fix: resolve the whole path and require a FUNCTION_BLOCK instance at its end; an error with the name as written.

### 13. A TEST calls a library FUNCTION that needs a FUNCTION the sources replace
```
// library: FUNCTION LF : INT ... END_FUNCTION    FUNCTION LGet : INT LGet := LF(2); END_FUNCTION
FUNCTION LF : INT VAR_INPUT i : INT; END_VAR LF := i * 3; END_FUNCTION       // the sources
TEST 'a' ASSERT_EQ(LGet(), 4); END_TEST                                      // 'LGET' was not declared in this scope
```
- When a source calls LGet, the compiler refuses it with a clear message ("'LF' is declared here and also by library 'mylib', where 'LGet' ...
  depends on it. Rename the declaration."). The test file's use is not counted. Cause: `libraryClashLosers` (`src/index.ts:421`) leaves LGet out of the test build.
- Fix: give the same message for a name a test file uses.

### 14. An ARRAY of a PROGRAM that has a VAR_EXTERNAL of a CONFIGURATION global
```
PROGRAM PP VAR_EXTERNAL g : INT; END_VAR g := g + 1; END_PROGRAM         // g is a VAR_GLOBAL of the CONFIGURATION
TEST 'a' VAR a : ARRAY[0..1] OF PP; END_VAR a[1](); END_TEST
```
- "could not convert '<brace-enclosed initializer list>()' to 'Program_PP'". A plain `p : PP` works, and an array of a PROGRAM without such a VAR_EXTERNAL.
- Cause: the constructor arguments are given to a variable of the type only (`programInstanceArgs`, `test-main-gen.ts:1022`). Fix: give each element them, or refuse the array.

### 15. General, not only in tests: a constant's name as repetition count, and a METHOD's variable read from outside
```
VAR CONSTANT K : INT := 3; END_VAR VAR b : ARRAY[1..3] OF INT := [K(7)]; END_VAR     // 'K' is not a member of 'strucpp'
ASSERT_EQ(b1.M.q, 3);   // q is a local variable of METHOD M: 'class B' has no member 'M_'
```
- Both also in a PROGRAM (`x := b1.M.q`). The first with a K of the POU, of SETUP, of the TEST or a global; in a STRUCT's default it is refused, with "Cannot call 'K': it is a constant".
- IEC allows only an unsigned integer literal as repetition count, so a refusal is enough for both.

## Class 3: correct code refused

### 16. MOCK and MOCK_FUNCTION inside IF, CASE or a loop
```
TEST 'a' VAR f : Sn; END_VAR IF TRUE THEN MOCK f; END_IF; END_TEST       // Expected `END_IF`, found `MOCK`
```
- Assertions and ADVANCE_TIME may be nested; docs/TESTING.md does not say that mock statements may not. `MOCK_VERIFY_*` is only in the same top-level rule.
- Cause: only `assertCall` and `advanceTimeStatement` are in the statement rule (`src/frontend/parser.ts:1632`). A nested mock would also have to be found by
  `collectMockedFunctions` (`test-main-gen.ts`), which reads the top level only. At least the message should say it.

### 17. MOCK of an element of an ARRAY
```
TEST 'a' VAR a : ARRAY[0..2] OF Sn; END_VAR MOCK a[1]; END_TEST          // Expected `Semicolon`, found `[`
```
- An instance in an ARRAY, or in a block below one, cannot be mocked in any way. Cause: `qualifiedIdentifier` (`parser.ts`) takes names and dots only.

### 18. Names the program may use but a test file cannot
```
FUNCTION_BLOCK B VAR_INPUT test : INT; END_VAR METHOD PUBLIC Setup : INT ... END_FUNCTION_BLOCK
TEST 'a' VAR b1 : B; END_VAR b1(test := 2); ASSERT_EQ(b1.Setup(), 8); END_TEST       // parse errors
VAR_GLOBAL mock : INT; END_VAR                                                      // the same for a global or FUNCTION
```
- TEST, SETUP, TEARDOWN, MOCK and RETURNS were tried; all test words are tokens of `allTestTokens` (`src/frontend/lexer.ts:814`). They are
  ordinary names in a program, so such a member, parameter, METHOD, FUNCTION or global cannot be tested. The messages do not say that the word is reserved.
- `MOCK b1.on` with a member named by a keyword is refused as well ("Expected `Identifier`, found `ON`"); `b1.on.v` is accepted.
- Fix: take a test word after `.`, before `:=` in a call, and in an expression as a name (`keywordsAsNames`, `src/frontend/keyword-names.ts:354`).

### 19. ADVANCE_TIME of a subrange
```
TYPE SB : INT(0..10); END_TYPE
TEST 'a' VAR x : SB := 5; END_VAR ADVANCE_TIME(x); END_TEST       // "... or a number of nanoseconds (an integer), not SB"
```
- MOCK_VERIFY_CALL_COUNT and ASSERT_NEAR take it. Cause: `refuseAdvanceTimeOperand` (`type-checker.ts:2248`) takes `resolveExprType`'s subrange type as it is. Fix: use its base.

### 20. General: `/* ... */` comments
`FUNCTION F : INT /* a */ F := 1; END_FUNCTION`: "Expected `END_FUNCTION`, found `/`"; the same in a test file. Table 3 of Ed. 3 has this form beside `(* *)`
and `//` (check the text). docs/IEC_COMPLIANCE.md does not list it as missing.

## Class 4: wrong code accepted without a word

### 21. Variable sections in SETUP and TEST are not checked as a POU's are
Each is an error in a PROGRAM and accepted in a test:
```
VAR a : ARRAY[*] OF INT; END_VAR           // a use faults: "Null reference dereference in VAR_IN_OUT"
VAR a AT %IX0.0 : INT; END_VAR             // wrong size; the address does nothing in a test anyway
VAR RETAIN CONSTANT c : INT := 1; END_VAR
VAR PUBLIC a : INT; END_VAR
VAR_EXTERNAL nope : INT; END_VAR           // no such global
VAR_EXTERNAL g1 : REAL; END_VAR            // g1 is an INT
```
- `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT` and `VAR_GLOBAL` in a TEST are plain local variables as well, though nothing can give them a value.
- `VAR_EXTERNAL g : INT;` of a global that exists is a new local variable of value 0 (class 1; HUNT 07, finding 32). A SETUP that declares it so and sets it
  does not set the program's global.
- Also missing in a test: the warning that a variable and an enumerator share a name (`ea : INT; e := ea;`).
- Cause: `buildTestScope` (`analyzer.ts:13913`) enters every block as local variables; `validateVarModifiers` (`:5670`), the ARRAY[*] rule (`:9592`), the address and
  the VAR_EXTERNAL rules run on POUs only.
- Fix: allow VAR, VAR_TEMP and CONSTANT in a test file, refuse the rest with "name the global directly", and run the ARRAY[*] rule.

### 22. `--test` without a file compiles the sources and succeeds
```
strucpp s.st --test              // writes s.cpp and s.hpp, "Compilation successful!", exit 0
```
- A script whose list of test files is empty is green and leaves files behind. `--list-tests` without a file is refused, with exit 2.
- A run without a single test is silent too: an empty file, or one with only a SETUP, prints nothing and exits 0. With `--json` the same run says "the test runner produced
  no report" and exits 2, and `--list-tests` exits 0.
- Cause: `options.testSpecified` is read only by the conflict check (`cli.ts:497`), the mode is chosen by `options.test.length > 0` (`:2227`); "No test cases found in test files" (`:1430`) tests the number of files, not of tests.
- Fix: exit 2 for `--test` without a file; one rule for "no tests" in the three forms.

### 23. Unknown options are ignored
`strucpp s.st --test t.st --strictt --fooo` runs, without `--strict` and without a message; so do `--dialect=iec-3` and `--feature=-struct_compare` (the `=`
form is not supported), which then test under another dialect than asked. Every mode has it, not only `--test`. Cause: the argument loop has no last `else` for an argument that starts with `-`
(`cli.ts:482`). Fix: exit 2 naming the option.

### 24. A PROGRAM called without its VAR_IN_OUT
`PROGRAM P VAR_IN_OUT g : INT; END_VAR g := 1; END_PROGRAM` and `TEST 'a' P(); END_TEST`: no diagnostic, then "Null reference dereference in VAR_IN_OUT" at run time.
A FUNCTION_BLOCK called so gets the warning "VAR_IN_OUT 'q' is not assigned in this call".

## Class 5: wording

### 25. Values in failure messages
| Assertion | Shown | Better |
|---|---|---|
| `r : REAL := 0.1; ASSERT_EQ(r, REAL#0.10000001)` | `r expected 0.1, got 0.1` | enough digits to tell them apart (9 for REAL, 17 for LREAL) |
| `r : REAL := 0.3; ASSERT_EQ(r, 0.3)` | `r expected 0.3, got 0.3` | the same; the literal is an LREAL |
| `r : REAL := 16777216.0; ASSERT_EQ(r, 16777217.5)` | `expected 1.67772e+07, got 1.67772e+07` | the same |
| `b : BOOL; ASSERT_EQ(b, TRUE)` | `b expected TRUE, got 0` | `got FALSE` |
| LTIME, `ASSERT_EQ(a, LTIME#2s3ns)` | `expected 2000000003, got 1000000000` | the literal, as for TIME |
| LDATE, LTOD, LDT | `18263`, `39600000000000`, `1577876400000000000` | the literal, as for DATE, TOD and DT |
| enumeration | `e expected 0, got 5` | the value's name |

Cause: `to_display_string` (`iec_test.hpp`): `oss << value` (`:63`) with the default precision of 6; the BOOL form (`:99`) takes a `bool`, not `IECVar<bool>`; no form for the long types.

### 26. `--test --json` without a report
- With no g++ (`--gpp nogpp`) nothing is printed on stdout and the exit code is 1; docs/TESTING.md promises a report and 2. Cause: `printCompilerNotFound` (`cli.ts:856`) exits by itself.
- When g++ refuses the C++, the diagnostic is only "the test build or run failed; see stderr".

### 27. Smaller ones
- Syntax errors in a test file spell names in capitals: "Unexpected identifier `B1`" for `b1`; a source file's error keeps the spelling.
- `ADVANCE_TIME();`: "Unexpected `ADVANCE_TIME` after string literal `'a'` while parsing rule `testStatement`" and "Expected `END_TEST`". Not said: the argument is missing.
- `MOCK_FUNCTION Nope RETURNS 1;` gives an error and a warning at `<input>:1:10` for the same fault, both spelling the name `NOPE`. Cause: `validateMockFunction` (`analyzer.ts:14080`) beside the checker's error, and no file in the warning.
- docs/TESTING.md, "Output", shows `PASS: name`, `Assertion failed at line 15` and `Results: 1 passed, 1 failed`. The runner prints `[PASS] name`, `ASSERT_EQ failed: ...` with `at file:line`, and one count per file; with several files there is no total.
- docs/TESTING.md says that `iec-3` refuses a comparison of a signed and an unsigned integer in an assertion. It does for DINT and UDINT; INT and UINT are accepted, in a POU as well, as both fit a DINT.

## Questions

- **MOCK outlives its test on a shared instance.** `VAR_GLOBAL gs : Sn;` or a member of a PROGRAM the project reaches: `MOCK gs;` in one test leaves it mocked in all later tests and files, and nothing undoes it.
  MOCK_FUNCTION is taken back for each test. The document says that globals keep their values, but not that they stay mocked. A reset of the hooks at the start of each test would fit better.
- **A copy takes the mock state along.** `MOCK f; g := f;` mocks g; `MOCK f; f := g;` takes the mock of f away without a word. HANDOFF.md says that library blocks copy the state on purpose.
  A mocked instance should probably keep its own state on assignment.

## Covered without a finding

- All nine assertions with every elementary type, enumerations, subranges, STRUCTs (nested, with arrays and strings), references, pointers, interfaces, properties, METHOD and FUNCTION calls; order and
  single evaluation of the operands; messages with quotes, umlauts, `%` and `\`; wrong argument counts and types; a message that is not a literal.
- SETUP and TEARDOWN: order, fresh variables, faults and failed assertions in each, in FB_init and in initial values; RETURN in each; hiding by TEST variables; constants in bounds, lengths and CASE labels; inline enumerations and subranges.
- MOCK of variables, members, inherited and nested members, STRUCT members, blocks extending others or TON, library blocks and their members, globals, instances given as VAR_IN_OUT or REF_TO.
- MOCK_FUNCTION with every kind of parameter and result, recursion into the mocked FUNCTION, in SETUP, over a FUNCTION called from a METHOD, ACTION or PROGRAM; refusals for library, standard and undeclared names and wrong values.
- ADVANCE_TIME with TIME, LTIME, integers, aliases, references, elements, calls and properties; TON, TOF and TP over several cycles.
- Member access: every VAR section, PRIVATE methods and properties, paths through arrays, pointers, references and bases, PROGRAM members and actions; refusals for outputs, constants, VAR_IN_OUT and library internals.
- Faults with POU and line: division, index, subrange, NULL pointer, reference and REF_TO, in SETUP, TEST, TEARDOWN and called POUs.
- Several test files, two files of one base name, inline types of one name in two files, 1500 tests in one file, names of tests with quotes, umlauts and nothing at all, two tests of one name, JSON text inside a STRING.
- CONFIGURATION globals in tests, plain and with `STRUCPP_THREADED`. A FOR over one fails in g++ (HUNT 07, finding 1).
- C++ keywords, macros and the runner's own names (`ctx`, `s`, `errno`, `EOF`, `main`) as names of variables and FUNCTIONs.
- The type rules of statements: apart from finding 21 the 164 pairs gave the same errors and warnings in a TEST as in a PROGRAM, but for the order, a second error left out, or the scope's name.
- ASan and UBSan reported nothing on 18 programs; they do not see the reads of finding 1.

Not covered: IL sources, `--test` on Windows, race detection in a threaded test build, FB_init with every argument form.
