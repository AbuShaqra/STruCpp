# STruC++ Testing Framework

STruC++ includes a built-in testing framework for writing and running unit tests against Structured Text programs. Tests are written in a dedicated syntax, compiled to C++, and executed natively.

## Quick Start

Given a source file `counter.st`:

```iec
FUNCTION_BLOCK Counter
VAR_INPUT
    reset : BOOL;
END_VAR
VAR_OUTPUT
    count : INT;
END_VAR
VAR
    _count : INT := 0;
END_VAR

IF reset THEN
    _count := 0;
ELSE
    _count := _count + 1;
END_IF;
count := _count;
END_FUNCTION_BLOCK
```

Write a test file `test_counter.st`:

```
SETUP
VAR
    c : Counter;
END_VAR
END_SETUP

TEST 'increments on each call'
    c(reset := FALSE);
    ASSERT_EQ(c.count, 1);
    c(reset := FALSE);
    ASSERT_EQ(c.count, 2);
END_TEST

TEST 'reset clears count'
    c(reset := FALSE);
    c(reset := FALSE);
    c(reset := TRUE);
    ASSERT_EQ(c.count, 0);
END_TEST
```

Run with:

```bash
strucpp counter.st --test test_counter.st
```

`--test --json` prints one machine-readable report instead of text (for an IDE): each file's tests with
`name`, declaration `line`, `status` (`passed`, `failed`, `faulted` or `skipped`), and every failure's line, assertion kind
and message (operands spelled as written in the test file; a run-time fault names its site, `TEST`, `SETUP`,
`TEARDOWN` or the POU, whose line is then in that POU's file); `diagnostics` is always present; `--list-tests --json` lists the tests without
g++ or execution.

The report is one JSON object (`version: 2`):

```json
{
  "version": 2,
  "files": [{
    "path": "Tests/Counter.test.st",
    "tests": [{
      "name": "counts each call",
      "line": 6,
      "status": "passed | failed | faulted | skipped",
      "durationMs": 0,
      "failures": [{ "line": 9, "message": "c.Count expected 2, got 1", "assertion": "ASSERT_EQ" }]
    }]
  }],
  "diagnostics": [{ "file": "src.st", "line": 3, "column": 5, "severity": "error", "message": "..." }],
  "summary": { "files": 1, "tests": 2, "passed": 1, "failed": 1, "skipped": 0, "faulted": 0 }
}
```

`assertion` is the check's kind: `ASSERT_EQ`, `ASSERT_TRUE`, … as written, `ASSERT_TRUE` for a STRUCT
`ASSERT_EQ`/`ASSERT_NEQ` and for `MOCK_VERIFY_CALLED`, `ASSERT_EQ` for `MOCK_VERIFY_CALL_COUNT`, and `EXCEPTION`
for a run-time fault. `durationMs` is `0` (not measured). When a run ends early (a crash, or the time limit
below), the test it ended in is `faulted` and those after it are `skipped`.
Exit codes are `0` when all pass, `1` when a test fails or faults, and `2` when the tests could not run: a compile
or link failure, no g++, an unreadable file, no test in the files, a bad dialect (then `files` is empty and
`diagnostics` says why). A usage error such as an unknown option prints its message on stderr and no report
([CLI.md](CLI.md#usage-errors-and-exit-codes)). For `--list-tests --json`, tests hold only `name` and
`line`, `diagnostics` is empty when the files check, and `summary` has only `files` and `tests`.

A TEST/SETUP/TEARDOWN body may read and write the internal storage of a POU compiled from the same sources — the
`VAR`/`VAR_TEMP` members and the non-public `VAR` sections (`c._count := 5`, `ASSERT_EQ(c._count, 5)`) — as the
original compiler allows. Normal source code and library FBs keep the usual access rules, as do the input/output
and VAR_EXTERNAL rules. Such a body also calls the PRIVATE and PROTECTED methods and properties of those POUs,
inherited ones included (`ASSERT_EQ(a.Priv(), 6)`); a library FB's non-public methods and properties are refused
at analysis ("Cannot call PRIVATE method … of library FUNCTION_BLOCK …", "Cannot access PRIVATE property … of
library FUNCTION_BLOCK …"; an archive that does not record a property's visibility reads it as PUBLIC), as is a
member no block or STRUCT on the path declares (`a.zz`, `MAIN.fa.zz`, `arr[1].zz`). The test build declares the project's methods public
in C++; other builds keep their declared access.

A body also names a PROGRAM's members directly, internal ones included: `MAIN.m`, `MAIN.fa._x`, `MAIN.fa.M()`,
read and written, without the feature `program_methods`. `MAIN` is one instance for the whole run: the one the
project's own code reaches by name (`program_methods`), or, when no POU names `MAIN`, one the test program
declares. Its state carries from one test to the next, as a global's does (below). A VAR_EXTERNAL of the program
is refused (name the global itself), also through a test variable of its type (`p.g` of `p : MAIN`).
Each member has its declared type: `MAIN.k := 'a'` with `k : INT` is refused, as is a call of what the program does not have
(`MAIN.nope()`, `p.nope()`).

A body names a global by its name, wherever the sources declare it: a global variable list, a top-level
`VAR_GLOBAL`, or a `VAR_GLOBAL` inside a CONFIGURATION or RESOURCE. A CONFIGURATION global is the one instance the
program's VAR_EXTERNALs reach, read and written through the same accessors, under its lock in a
`STRUCPP_THREADED` build; a scalar, a STRUCT, an array or a `REFERENCE TO` (`ri REF= g`). A SETUP or TEST variable
of the name hides it. A CONSTANT global is not written ("Cannot assign to CONSTANT variable").

## Test File Syntax

A test file contains an optional SETUP block, an optional TEARDOWN block, and one or more TEST blocks. The blocks stand in any
order; a second SETUP or TEARDOWN is refused.

### SETUP / TEARDOWN

```
SETUP
VAR
    timer : TON;
    counter : INT := 0;
END_VAR
    counter := 0;
END_SETUP

TEARDOWN
    counter := 0;
END_TEARDOWN
```

SETUP runs before each test case, its variables starting from their declared initial values. TEARDOWN runs after each test case, also in a file with no SETUP, and also when the test failed, ended with `RETURN` or stopped on a run-time fault (a division by zero, an index out of bounds): the fault is reported as the test's failure after TEARDOWN has run. Variables declared in SETUP are accessible in all TEST blocks within the same file. A TEST variable of the same name hides the SETUP one in that test. With `named_global_lists`, `GVL.x` reaches the list global x also where a SETUP or TEST variable is named x.

### Variable sections

SETUP and TEST declare their variables in `VAR` blocks, `VAR CONSTANT` included. `VAR_TEMP`, the qualifiers RETAIN, NON_RETAIN and
PERSISTENT (the feature `persistent_variables`) and `VAR_STAT` (the feature `var_stat`) are accepted too. A `VAR_EXTERNAL` must name a global of
the sources and is that global (`VAR_EXTERNAL 'gx' in TEST 'x' has no matching VAR_GLOBAL declaration`); naming the global directly needs no
declaration. TEARDOWN has no variables of its own: it uses SETUP's.

An ARRAY bound, a STRING length or a subrange bound in these sections may name a constant of the sources: a top-level
`VAR_GLOBAL CONSTANT`, or one inside a CONFIGURATION or RESOURCE (`a : ARRAY[0..c1] OF INT`). A constant that the TEST or SETUP
declares under that name hides it.

Refused, each with a message of its own:

| Written | Message |
|---------|---------|
| `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT` | `VAR_INPUT is not allowed in TEST 'a': it has no caller; declare the variables in VAR` |
| `VAR_GLOBAL` | `VAR_GLOBAL is not allowed in TEST 'a': a test names a global of the sources directly` |
| `VAR PUBLIC` and the other access specifiers | `PUBLIC applies only to a VAR section of a FUNCTION_BLOCK, not to VAR here` |
| `a AT %IX0.0 : BOOL` | `Located variable 'a' at %IX0.0 not allowed in TEST 'a': a test has no process image` |
| `a : ARRAY[*] OF INT` | `'a' is a variable-length ARRAY[*] in TEST 'a': it needs fixed bounds there` |

The words of the test syntax (`TEST`, `SETUP`, `MOCK` and the like) are names where they do not start their construct: a variable
`mock : INT` or an input `b(test := 2)` works.

### TEST Blocks

```
TEST 'descriptive test name'
VAR
    result : INT;
END_VAR
    result := Add(3, 4);
    ASSERT_EQ(result, 7);
END_TEST
```

The test name is a string in single or double quotes (`TEST 'name'` or `TEST "name"`); both name the test the same way, and its `$` escapes are decoded as in any string literal (`TEST 'it$'s'` is the test `it's`). (Only the name takes either quote: an assertion message is single-quoted, see below.) Each TEST block is an isolated test case. Tests can declare local variables in a VAR block. Any ST statement is valid inside a test (assignments, function calls, FB invocations, control flow).

Under the feature `fb_init`, a SETUP or TEST variable may carry init arguments (`c : Counter(start := 9);`). The
instance's FB_init runs with them once all of the block's variables exist, so an argument may read a variable declared
after the instance: in SETUP before its body, in a TEST before its body. A run-time fault in an FB_init or in a variable's initial
value names SETUP or TEST, and TEARDOWN still runs, except after a fault in a SETUP variable's initial value. The arguments are checked as in a POU: they must be named inputs of that FB_init, and their values may
name only what the test's scope declares (SETUP variables included). Without the feature, an init argument list is
refused, as in a POU.

`RETURN` ends a TEST there, and the test passes unless an assertion before it failed; this holds at the top
level of the body and nested in an `IF`, `CASE` or loop. TEARDOWN still runs, with or without a SETUP. In SETUP or TEARDOWN a
`RETURN` (or `RETURN (cond);` under the feature `conditional_return`) ends that block.

All TEST blocks of a run share one process, and nothing is reset between them: global variables keep the values the previous test left. So does a PROGRAM reached by name from another POU (feature `program_methods`, see [DIALECTS.md](DIALECTS.md)): it has one instance, a test's variable of its type (`p : PRG_A`) names that instance, and its state carries from one test to the next. The same holds for `MAIN.x` in a test, whether or not any POU reaches MAIN. Reset what a test depends on in SETUP or at the start of the test. A program nobody reaches by name is still a fresh instance per test variable, apart from the instance `MAIN.x` names. Such an instance is bound to the CONFIGURATION globals its VAR_EXTERNALs name, also when it has an initial value (`p : PExt := (k := 2)`).

The body of a TEST, SETUP or TEARDOWN is type-checked as the body of a PROGRAM is: what a PROGRAM refuses there (`x := 'a';` for an INT) is an error with its place in the test file, and most of what it warns about is a warning there too. PRIVATE and PROTECTED methods of the project's own blocks may be called, which a PROGRAM may not.

## Assertions

All assertions accept an optional trailing message argument for custom failure output: a STRING literal,
in single quotes. A double-quoted (WSTRING) literal there is an argument too many and is refused.

| Assertion | Description | Example |
|-----------|-------------|---------|
| `ASSERT_EQ(a, b)` | Equal | `ASSERT_EQ(x, 42)` |
| `ASSERT_NEQ(a, b)` | Not equal | `ASSERT_NEQ(x, 0)` |
| `ASSERT_TRUE(expr)` | Is true | `ASSERT_TRUE(flag)` |
| `ASSERT_FALSE(expr)` | Is false | `ASSERT_FALSE(error)` |
| `ASSERT_GT(a, b)` | Greater than | `ASSERT_GT(count, 0)` |
| `ASSERT_LT(a, b)` | Less than | `ASSERT_LT(temp, 100)` |
| `ASSERT_GE(a, b)` | Greater or equal | `ASSERT_GE(level, min)` |
| `ASSERT_LE(a, b)` | Less or equal | `ASSERT_LE(speed, max)` |
| `ASSERT_NEAR(a, b, tol)` | Within tolerance | `ASSERT_NEAR(pi, 3.14, 0.01)` |

With custom message:

```
ASSERT_EQ(result, expected, 'calculation should match');
```

An assertion of two values compares them as the operator does (`ASSERT_LT(a, b)` as `a < b`), with the same type rules, so two values that `=` refuses are refused here too. ASSERT_TRUE and ASSERT_FALSE take what an `IF` takes, so an INT is refused there: write `ASSERT_TRUE(i <> 0)`. ASSERT_NEAR takes numbers only. The values are read from left to right (`ASSERT_LT(Next(), Next())`). Under `iec-3` a comparison of a signed and an unsigned integer that share no type of 32 bits, such as a DINT and a UDINT, is refused in an assertion as elsewhere; an INT and a UINT compare. A failure shows a pointer's value as an address (`16#...`, or `NULL`).

`ASSERT_EQ` and `ASSERT_NEQ` of two STRUCT values compare them field by field, as `a = b` does in a test body; like `a = b`, that needs the feature `struct_compare`. The dialect flags of the run (`--dialect`, `--feature`) apply to the test files too, so `XSIZEOF` works there under `vendor_operators`.

A failed assertion stops the current test immediately (remaining statements are skipped) and reports the failure with source location. This holds for an assertion nested in `IF`, `CASE`, `FOR`, `WHILE` or `REPEAT` as well, and a nested assertion is checked like any other: its argument count and the names it reads. An assertion in SETUP or TEARDOWN that fails fails the test it runs for: a failed SETUP assertion skips the test body, and TEARDOWN still runs.

## Time Advancement

For testing time-dependent logic (timers, delays):

```
TEST 'TON timer fires after preset'
    timer(IN := TRUE, PT := T#100ms);
    ASSERT_FALSE(timer.Q);

    ADVANCE_TIME(100000000);    (* 100ms in nanoseconds *)

    timer(IN := TRUE, PT := T#100ms);
    ASSERT_TRUE(timer.Q);
END_TEST
```

`ADVANCE_TIME(nanoseconds)` increments the global scan-cycle time. This lets you simulate the passage of time between FB invocations without real-world delays. Its argument is a TIME, an LTIME or an integer number of nanoseconds; a BOOL, REAL or LREAL (taken as nanoseconds) warns, and is an error under `--dialect iec-3`; any other type is an error.

`ADVANCE_TIME` may also stand inside `IF`, `CASE`, `FOR`, `WHILE` or `REPEAT` in a TEST, SETUP or TEARDOWN body, and advances the time every time it runs, so a loop can drive a timer one scan cycle at a time:

```
TEST 'TON fires after ten 100 ms cycles'
    VAR i : INT; END_VAR
    timer(IN := TRUE, PT := T#1s);
    FOR i := 1 TO 10 DO
        ASSERT_FALSE(timer.Q);
        ADVANCE_TIME(T#100ms);
        timer(IN := TRUE, PT := T#1s);
    END_FOR;
    ASSERT_TRUE(timer.Q);
END_TEST
```

## Mocking

### Mock Function Blocks

Skip a FB's execution while tracking that it was called:

```
TEST 'controller uses sensor'
    MOCK mySensor;

    controller();

    MOCK_VERIFY_CALLED(mySensor);
    MOCK_VERIFY_CALL_COUNT(mySensor, 1);
END_TEST
```

`MOCK instance` prevents the FB's body from executing but preserves its output values and tracks call count. What it names is an instance as any statement would write it: a variable, a member (`MOCK config.device.sensor`), an element, also with a computed index (`MOCK a[i]`, `MOCK ctrl.axes[1]`), a dereference (`MOCK p^`) or a `REFERENCE TO`. An index outside the bounds is a run-time fault. Anything but an instance is refused, a whole ARRAY included (`MOCK takes an instance of a FUNCTION_BLOCK; 'b' is an ARRAY`). A test follows the member access rule of any code outside a function block (inputs written, outputs read, `VAR PUBLIC` sections; see the FUNCTION_BLOCK row of [IEC_COMPLIANCE.md](IEC_COMPLIANCE.md)), with one exception: it may reach an instance it MOCKs, and the instances on the path to it, even when they are internal (`MOCK ctrl.sensor; ASSERT_EQ(ctrl.sensor.value, 0);`). Members of the mocked instance itself follow the normal rule, except that its outputs can be set.

After `MOCK instance`, a TEST or SETUP gives the instance's `VAR_OUTPUT`s the values the code under test is to read, with a plain assignment:

```
TEST 'controller reads the sensor'
VAR ctrl : Controller; END_VAR
    MOCK ctrl.sensor;
    ctrl.sensor.value := 80;
    ctrl();
    ASSERT_TRUE(ctrl.alarm);
END_TEST
```

The `MOCK` stands before the assignment, in the same test or in SETUP, and names the instance as the assignment does; `MOCK a[i]` opens every element of `a` for this check, `MOCK a[1]` only that one. Without it the assignment is an error (`'value' is a VAR_OUTPUT of FUNCTION_BLOCK 'Sensor'; from outside it can be read, not written; a test sets it after 'MOCK ctrl.sensor'`), as it is in a TEARDOWN and as the target of a call's output (`F(x => ctrl.sensor.value)`). An output set this way on an instance that outlives the test (a global, a member of `MAIN`) has its former value again when the next test starts.

A mock belongs to the test that set it. An instance that outlives the test (a global, or a member of the one instance
of a PROGRAM such as `MAIN.fa`) is no longer mocked when the next test starts, and its call count starts from 0 again; its
variables keep their values, as every global's do, but for the outputs a test set by assignment. A `MOCK` in SETUP holds for each test of the file.

The mock statements may stand inside `IF`, `CASE`, `FOR`, `WHILE` or `REPEAT` in a TEST or SETUP body, as assertions may, and act when they run:

```
TEST 'every axis is called once'
VAR ctrl : Controller; i : INT; END_VAR
    FOR i := 0 TO 2 DO
        MOCK ctrl.axes[i];
    END_FOR;
    ctrl();
    FOR i := 0 TO 2 DO
        MOCK_VERIFY_CALL_COUNT(ctrl.axes[i], 1);
    END_FOR;
END_TEST
```

What a MOCK skips is the instance's body: a call `inst(...)` still counts, but runs none of the block's code, nor the base body a `SUPER^()` in it would run. A METHOD or property called on a mocked instance still runs, and a member instance the mocked block holds keeps its own mock state. A path through a PROGRAM instance names its member as written (`VAR m : MAIN; END_VAR MOCK m.cell.axis;`).

A block from a library (`.stlib`, bundled or built with `--compile-lib`/`--compile-libs`) mocks as a block of the project does: `MOCK t` of `t : TON`, a path through library blocks (`MOCK m.c.CU_T`, the R_TRIG inside a CTU), and a project block extending one (`FB_X EXTENDS TON`). A library carries its blocks as C++ compiled without the mock hooks, so a `--test` build adds them to each library block it emits; a build without `--test` emits the library's C++ unchanged. A library whose C++ is not in the layout this compiler emits (an archive from another compiler) cannot take them: a MOCK of one of its blocks is refused when the test file is compiled ("rebuild the library with this compiler"), and a test that mocks none of them runs as before. A block of your library that replaces a bundled one of the same name ([CLI.md](CLI.md#a-library-replacing-a-bundled-declaration)) mocks as well, also where a bundled block holds it (`MOCK m.c.CU_T` with your R_TRIG).

### Mock Functions

Replace a FUNCTION of the project or of a library with a fixed return value. The value is checked as a value the FUNCTION assigns to its result; it may be a variable, which is read when the statement runs:

```
TEST 'uses mocked Add'
    MOCK_FUNCTION Add RETURNS 42;

    result := Add(1, 2);
    ASSERT_EQ(result, 42);
END_TEST
```

The mock starts where the statement runs (one in an `IF` that is not taken mocks nothing) and is scoped to the current test: the real function is restored for the next test. A `MOCK_FUNCTION` in SETUP holds for each test of the file.

A FUNCTION of a loaded library (`.stlib`) mocks the same way, and the archive need not be rebuilt. Every call of it gets the value, however it is written (`F(...)` or `MyLib.F(...)`), the calls in the library's own code and in other libraries included. The function's body does not run, so its VAR_OUTPUT and VAR_IN_OUT arguments keep their values.

- The bare name means what a bare call means: the project's FUNCTION of the name, else the first loaded library's.
- `MOCK_FUNCTION MyLib.F RETURNS 42;` names the library's (feature `library_namespaces`, on in the TwinCAT profile). Another library's or the project's FUNCTION of the same name keeps its own code. A variable named like the library does not get in the way.

Refused are a standard function the compiler provides (`LEN`, `ABS`, `MEMCPY`), a METHOD, a FUNCTION without a result, an INTERNAL FUNCTION of a library, and one whose compiled C++ is not in the layout this compiler emits ("rebuild the library with this compiler").

### Mock Verification

| Statement | Description |
|-----------|-------------|
| `MOCK_VERIFY_CALLED(instance)` | Assert the mocked FB was invoked at least once |
| `MOCK_VERIFY_CALL_COUNT(instance, n)` | Assert exact invocation count |

Only calls made while the instance is mocked are counted: for one that is not mocked, `MOCK_VERIFY_CALLED` fails.

## How It Works

The `--test` mode:

1. Compiles the source ST file with test infrastructure enabled
2. Parses test files into a test AST (SETUP/TEARDOWN/TEST blocks, assertions, mocks)
3. Validates test files against the source's symbol tables
4. Generates a C++ test runner (`test_main.cpp`) with:
   - A setup struct per test file (if SETUP or TEARDOWN exists)
   - A test function per TEST block, which names itself as the running task (`TEST '<name>'`) so a
     run-time fault such as a division by zero reports the test that raised it
   - Test registration in `main()`
5. Compiles the test binary with g++ (C++17)
6. Runs the binary and reports results

All tests of a run together may take 30 seconds; `--test-timeout <seconds>` sets another limit (`0`: none). A run that reaches it is
stopped, as a run is that crashes. The tests that finished keep their results, the one it ended in fails, and the rest is not run:

```
  [PASS] ok
  [FAIL] l (the test run took longer than its limit of 2 s, which --test-timeout <seconds> sets)

1 test was not run
```

A crash reads `[FAIL] crash (crashed with signal SIGSEGV: a wild pointer or endless recursion)`.

The exit code is 0 if all tests pass and 1 if one fails or the sources or test files do not compile; with `--json` and `--list-tests` the
latter is 2 (see [CLI.md](CLI.md#usage-errors-and-exit-codes)).

## Output

```
STruC++ Test Runner v1.0

test_counter.st
  [PASS] increments on each call
         ASSERT_EQ failed: c.count expected 0, got 3
         at test_counter.st:18
  [FAIL] reset clears count

-----------------------------------------
2 tests, 1 passed, 1 failed
```

A failure stands above the name of its test, with the place of the assertion and, on a line `Message: ...`, the assertion's own message.
Each test file has a report of its own, with its own count; there is no total over several files.

| Assertion | Failure text |
|-----------|--------------|
| `ASSERT_EQ(a, 3)` | `ASSERT_EQ failed: a expected 3, got 2` |
| `ASSERT_NEQ(a, 2)` | `ASSERT_NEQ failed: a should not equal 2` |
| `ASSERT_TRUE(b)`, `ASSERT_FALSE(b)` | `ASSERT_TRUE failed: b expected TRUE, got FALSE` |
| `ASSERT_GT(a, 5)`, and `<`, `>=`, `<=` alike | `ASSERT_GT failed: a expected > 5, got 2` |
| `ASSERT_NEAR(a, 3.0, 0.1)` | `ASSERT_NEAR failed: a expected 3 +/- 0.1, got 2` |
| `ASSERT_EQ(x, y)` of two STRUCTs | `ASSERT_TRUE failed: x = y expected TRUE, got FALSE` |
| `MOCK_VERIFY_CALLED(f)` | `ASSERT_TRUE failed: MOCK_VERIFY_CALLED(f) expected TRUE, got FALSE` |
| `MOCK_VERIFY_CALL_COUNT(f, 2)` | `ASSERT_EQ failed: f call count expected 2, got 1` |

Values are written as in ST: a BOOL as `TRUE` or `FALSE`, a duration, date or time as its literal (`LTIME#1s`, `D#2020-01-01`), an
enumeration by the name of its value (`e1 expected Run, got Idle`), a STRING in quotes. A REAL is written with the digits that tell it apart: `r` of 0.3
compared with the LREAL literal `0.3` gives `r expected 0.3, got 0.30000001192092896`.

A run-time fault is given beside the name: `[FAIL] fault (exception: Division by zero in DV, line 5, task TEST 'fault')`.
