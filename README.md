# STruC++

**IEC 61131-3 Structured Text to C++17 compiler.**

[![CI](https://github.com/AbuShaqra/STruCpp/actions/workflows/ci.yml/badge.svg)](https://github.com/AbuShaqra/STruCpp/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE)

STruC++ compiles PLC programs written in [Structured Text](https://en.wikipedia.org/wiki/Structured_text) into clean, readable C++17. It ships with a built-in unit testing framework, an interactive REPL for program debugging, dialect profiles for IEC 61131-3 and TwinCAT/CODESYS compatibility, and a reusable library system.

> The name **STruC++** comes from **ST** (Structured Text) + **stru** (Latin root meaning "to build") + **C++** (the target language).

---

## Why STruC++?

**ST-to-C++ makes sense.** Other tools target C (MatIEC) or proprietary bytecode. STruC++ generates idiomatic C++17 with classes for function blocks, virtual methods for interfaces, and templates for generics, producing code you can actually read, debug, and integrate with existing C++ projects.

**Built-in unit testing.** Every PLC testing solution today requires a separate IDE add-on, an external library, or PLC hardware to run tests. STruC++ has a test runner built into the compiler itself. Users can write tests in ST, run them on any machine with `strucpp source.st --test tests.st`. No PLC needed, perfect for automated build pipelines. See the [Testing Guide](docs/TESTING.md).

**Interactive REPL.** Build your ST program into a standalone binary with `--build` and step through it interactively to check correctness. The interactive REPL allows users to print ST and C++ code side-by-side, set inputs, advance cycles, inspect variables, and force values (forcing is applied at cycle boundaries, as on a PLC). See the [REPL Guide](docs/REPL.md).

**Zero runtime dependencies.** The compiler is a single binary. The C++ runtime is header-only. Generated code is built at C++17 and the runtime headers stay C++14-clean, exercised with g++ 7.3 and newer (avr-g++ 7.3 is the oldest toolchain in the board matrix); clang++ and MSVC are not exercised by CI. The only C++17 feature the generated code uses is the inline variable, which g++ also accepts under `-std=gnu++14` with a warning, so an Arduino core that hard-codes `-std=gnu++14` (the mbed-based cores) still builds it. See the [CLI Reference](docs/CLI.md) and [C++ Runtime](docs/RUNTIME.md).

---

## Quick Start

Download the latest release for your platform from [GitHub Releases](https://github.com/AbuShaqra/STruCpp/releases), extract it, and add it to your PATH:

```bash
tar -xzf strucpp-linux-x64.tar.gz    # or unzip on macOS/Windows
export PATH="$PWD/strucpp:$PATH"
strucpp --version
```

### Compile ST to C++

```bash
strucpp counter.st -o counter.cpp
```

This generates `counter.cpp` and `counter.hpp`. To compile the C++ output:

```bash
g++ -std=c++17 -Istrucpp/runtime/include counter.cpp -o counter
```

### Run Unit Tests

```bash
strucpp adder.st --test test_adder.st
```

```
STruC++ Test Runner v1.0

test_adder.st
  [PASS] Addition works
  [PASS] Addition with negatives

-----------------------------------------
2 tests, 2 passed, 0 failed
```

### Interactive REPL ([full guide](docs/REPL.md))

```bash
strucpp program.st -o program.cpp --build
./program
```

```
STruC++ Interactive PLC Test REPL
Programs: Main(3 vars)

strucpp[0]> set Main.enable true
strucpp[0]> run 5
Executed 5 cycle(s). Total: 5

strucpp[5]> vars Main
  Main.enable : BOOL = TRUE
  Main.count  : INT = 5
```

---

## Unit Testing ([full guide](docs/TESTING.md))

Write test files in Structured Text using `TEST` blocks with assertions. No need for IDE plugins, no PLC hardware required:

**Source** (`adder.st`):

```iecst
FUNCTION_BLOCK Adder
  VAR_INPUT a, b : INT; END_VAR
  VAR_OUTPUT sum : INT; END_VAR
  sum := a + b;
END_FUNCTION_BLOCK
```

**Test** (`test_adder.st`):

```iecst
TEST 'Addition works'
  VAR uut : Adder; END_VAR
  uut(a := 3, b := 7);
  ASSERT_EQ(uut.sum, 10);
END_TEST

TEST 'Timer reaches preset'
  VAR t : TON; END_VAR
  t(IN := TRUE, PT := T#100ms);
  ADVANCE_TIME(T#100ms);
  t(IN := TRUE, PT := T#100ms);
  ASSERT_TRUE(t.Q);
END_TEST
```

The framework supports `SETUP`/`TEARDOWN` blocks, `MOCK`/`MOCK_FUNCTION` for dependency isolation, `MOCK_VERIFY_CALLED`/`MOCK_VERIFY_CALL_COUNT` for interaction verification, and `ADVANCE_TIME` for timer and scheduling tests.

Assertions: `ASSERT_EQ`, `ASSERT_NEQ`, `ASSERT_TRUE`, `ASSERT_FALSE`, `ASSERT_GT`, `ASSERT_LT`, `ASSERT_GE`, `ASSERT_LE`, `ASSERT_NEAR`.

---

## Code Generation Example

**Input** (`counter.st`):

```iecst
FUNCTION_BLOCK Counter
  VAR_INPUT
    enable : BOOL;
    reset  : BOOL;
  END_VAR
  VAR_OUTPUT
    count : INT;
  END_VAR

  IF reset THEN
    count := 0;
  ELSIF enable THEN
    count := count + 1;
  END_IF;
END_FUNCTION_BLOCK
```

**Generated C++ header:**

```cpp
namespace strucpp {

class Counter {
public:
    IEC_BOOL enable;
    IEC_BOOL reset;
    IEC_INT count;

    Counter();
    void operator()();
    virtual ~Counter() = default;
};

}  // namespace strucpp
```

**Generated C++ implementation:**

```cpp
namespace strucpp {

Counter::Counter() { /* variable initialization */ }

void Counter::operator()() {
    if (reset) {
        count = 0;
    } else if (enable) {
        count = count + 1;
    }
}

}  // namespace strucpp
```

---

## Language Support

STruC++ implements IEC 61131-3 Edition 3 plus TwinCAT/CODESYS-compatible extensions selected through
[dialect profiles](docs/DIALECTS.md). With no dialect flag the default compatibility set is active;
`--dialect iec-3` enables none of the vendor features.

| Category               | Features                                                                                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Data types**         | BOOL, BYTE/WORD/DWORD/LWORD, SINT/INT/DINT/LINT, USINT/UINT/UDINT/ULINT, REAL/LREAL, STRING/WSTRING, CHAR/WCHAR, TIME/DATE/DT/TOD (32-bit) and LTIME/LDATE/LTOD/LDT (64-bit), arrays (1D/2D/3D, arrays of arrays, ARRAY[*]), structs, unions, enums, subranges, BIT members |
| **POUs**               | PROGRAM, FUNCTION, FUNCTION_BLOCK, INTERFACE, ACTION, methods and properties (GET/SET)                                                                                                                                                        |
| **Variables**          | VAR, VAR_INPUT, VAR_OUTPUT, VAR_IN_OUT, VAR_EXTERNAL, VAR_GLOBAL, VAR_TEMP, VAR_INST, CONSTANT, RETAIN, AT (located)                                                                                                                         |
| **Control flow**       | IF/ELSIF/ELSE, CASE, FOR, WHILE, REPEAT, EXIT, CONTINUE, RETURN, statement labels, permissive FOR forms                                                                                                                                       |
| **OOP**                | Methods, properties, inheritance (EXTENDS), interfaces (IMPLEMENTS), ABSTRACT, FINAL, OVERRIDE, access modifiers, STRUCT EXTENDS, UNION                                                                                                       |
| **Pointers/references** | POINTER TO, REF_TO, REFERENCE TO, REF=, ADR, `REF`, `^` dereference, `THIS^`/`SUPER`, `__NEW`/`__DELETE`                                                                                                                                     |
| **Dialects**           | Built-in `iec-3` and default feature set, external JSON profiles (`--dialect`, `--dialect-file`, `--dialect-path`, `--feature`), TwinCAT backup profile in `dialects/twincat3.json`                                                          |
| **Standard functions** | 96 functions: math, trig, string, selection, comparison, bitwise, type conversion, date/time, and vendor operators                                                                                                                            |
| **Bundled libraries**  | Standard FBs (TON, TOF, TP, CTU, CTD, CTUD, R_TRIG, F_TRIG, SR, RS), Annex E additional FBs (RTC, INTEGRAL, DERIVATIVE, PID, RAMP, HYSTERESIS), standard functions, OSCAT Basic, PLCopen SoftMotion (AXIS_REF_SM3 + MC_*)                  |
| **Project model**      | CONFIGURATION, RESOURCE, TASK, program scheduling                                                                                                                                                                                              |

See [IEC Compliance](docs/IEC_COMPLIANCE.md) for the full feature matrix and [Dialect Feature Registry](docs/DIALECT_FEATURES.md)
for every switchable feature id.

---

## Programmatic API

STruC++ can also be used as a JavaScript/TypeScript library for embedding in browser-based IDEs and web applications:

```javascript
import { compile } from "strucpp";

const result = compile(`
  FUNCTION_BLOCK Counter
    VAR_INPUT enable : BOOL; END_VAR
    VAR_OUTPUT count : INT; END_VAR
    IF enable THEN count := count + 1; END_IF;
  END_FUNCTION_BLOCK
`);

// result.success, result.cppCode, result.headerCode, result.errors
```

The compiler core has zero native dependencies and runs in Node.js, browsers, Deno and Bun; file and library
loading uses Node.js APIs and the CLI requires Node.js 22+.

---

## Building from Source

Requires Node.js 22+:

```bash
git clone https://github.com/AbuShaqra/STruCpp.git
cd STruCpp
npm ci
npm run build        # Compile TypeScript to dist/ and rebuild bundled libraries
npm test             # Run the full test suite
```

Build standalone binaries (no Node.js required to run):

```bash
npm run build:pkg    # Produces binaries for Linux, macOS, Windows
```

### Development

```bash
npm run dev               # Watch mode
npm run test:coverage     # Coverage report (75% branch minimum)
npm run lint              # ESLint
npm run typecheck         # Type-check without emit
npm run check:purity      # Keep browser-runnable sources free of Node-only APIs
npm run docs:dialect:check # Check generated dialect docs against the registry
```

---

## Documentation

| Document                                                           | Description                                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| [Documentation Index](docs/README.md)                              | All project and contributor documentation                                |
| [CLI Reference](docs/CLI.md)                                       | All compiler modes, flags, and options                                   |
| [Testing Guide](docs/TESTING.md)                                   | Test syntax, assertions, mocking, time advancement, JSON report          |
| [REPL Guide](docs/REPL.md)                                         | Interactive commands and program debugging                               |
| [Architecture](docs/ARCHITECTURE.md)                               | Compiler pipeline, module map, dialect model, design decisions           |
| [C++ Runtime](docs/RUNTIME.md)                                     | Runtime library types, IECVar wrapper, standard functions                |
| [IEC Compliance](docs/IEC_COMPLIANCE.md)                           | Full feature matrix with implementation status                           |
| [Dialects](docs/DIALECTS.md)                                       | Dialect profiles and the language features they enable                   |
| [Dialect Feature Registry](docs/DIALECT_FEATURES.md)               | Every switchable feature id a dialect profile can select                 |

---

## License

The compiler is licensed under [GPL-3.0](LICENSE). The C++ runtime and standard libraries use GPL-3.0 with the [STruC++ Runtime Library Exception](COPYING.RUNTIME), allowing you to distribute compiled programs under any license. See [COPYING](COPYING) for details.

STruC++ is part of the OpenPLC ecosystem, whose runtimes are dual-licensed under the GPLv3 and a commercial licence. The runtime library exception above means programs compiled with STruC++ carry no licence obligation from STruC++ itself; see the [OpenPLC Runtime licensing page](https://github.com/Autonomy-Logic/openplc-runtime/blob/main/LICENSING.md) for how the runtimes that execute them are licensed. Contributions require agreeing to the [Contributor License Agreement](CLA.md) by ticking its checkbox on the pull request; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Acknowledgments

- [OpenPLC Project](https://autonomylogic.com) -- The ecosystem that motivated this compiler
- [MatIEC](https://github.com/beremiz/matiec) -- The original IEC 61131-3 compiler
- [Chevrotain](https://chevrotain.io) -- Parser framework
- [isocline](https://github.com/daanx/isocline) -- REPL line editor (MIT)
