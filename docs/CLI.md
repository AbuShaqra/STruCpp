# STruC++ CLI Reference

## Installation

Download the latest release for your platform from [GitHub Releases](https://github.com/AbuShaqra/STruCpp/releases):

| Platform            | Archive                      |
| ------------------- | ---------------------------- |
| Linux x64           | `strucpp-linux-x64.tar.gz`   |
| Linux ARM64         | `strucpp-linux-arm64.tar.gz` |
| macOS Intel         | `strucpp-darwin-x64.zip`     |
| macOS Apple Silicon | `strucpp-darwin-arm64.zip`   |
| Windows x64         | `strucpp-win32-x64.zip`      |

Extract the archive and add the `strucpp/` directory to your `PATH`:

```bash
# Linux / macOS
tar -xzf strucpp-linux-x64.tar.gz   # or unzip strucpp-darwin-arm64.zip
export PATH="$PWD/strucpp:$PATH"

# Verify
strucpp --version
```

The release contains:

```
strucpp/
  strucpp                  # Standalone binary (strucpp.exe on Windows)
  runtime/
    include/*.hpp          # C++ runtime headers (included automatically)
    repl/                  # REPL line editor sources (for --build)
    test/                  # Test harness sources (for --test)
  libs/
    iec-standard-fb.stlib          # IEC 61131-3 standard function blocks
    additional-function-blocks.stlib # IEC 61131-3 Annex E FB library
    iec-std-functions.stlib        # Standard function metadata library
    oscat-basic.stlib              # OSCAT Basic library
    plcopen-softmotion.stlib       # PLCopen SoftMotion / CODESYS SM3 compatibility library
```

## Prerequisites

The `--build` and `--test` modes compile C++ code and require a working toolchain on the host:

- `g++` with C++17 support (GCC 7+ or equivalent)
- `cc` (any C11 compiler, for the REPL line editor)

The default compile mode (ST to C++) has no external dependencies.

## Modes

The CLI operates in one of these mutually exclusive modes, detected by flag presence. A command that names two of
them is a usage error (exit 2): `error: --test cannot be combined with --build: a command has one mode`. Only `--check` goes with
another one, `--compile-libs`.

### Compile (default)

Compile Structured Text to C++:

```bash
strucpp input.st -o output.cpp
strucpp file1.st file2.st -o output.cpp    # Multi-file
```

Produces two files: `output.cpp` (implementation) and `output.hpp` (declarations).

`-o` names the C++ file. The header, and with `--build` the binary, are written beside it under its name without the
extension; without `-o` the names come from the first input file, in its folder:

| `-o`      | C++       | Header    | Binary (with `--build`) |
| --------- | --------- | --------- | ----------------------- |
| not given | `<input>.cpp` | `<input>.hpp` | `<input>`           |
| `out.cpp` | `out.cpp` | `out.hpp` | `out`                   |
| `out.cc`  | `out.cc`  | `out.hpp` | `out`                   |
| `out`     | `out`, with `--build` `out.cpp` | `out.hpp` | `out` |

On Windows the binary is `<name>.exe`. A name ending in `.hpp` is a usage error (exit 2).

No mode writes over a file it reads: where an output is one of the input files, a `--dialect-file`, a group manifest
or the archive to decompile, also through a link, the command exits 2 and writes nothing
(`error: the output /p/main.cpp would overwrite the input file 'main.cpp'; nothing was written`). Archives found
through `-L` are not checked.

### Check

Parse and analyse ST without generating C++, writing any file or needing `g++`:

```bash
strucpp --check main.st utils.st
strucpp --check --json main.st utils.st --dialect iec-3
```

It runs the same parse and semantic analysis as compile mode, with the same libraries (bundled and
`-L`), `-D` defines, `--strict` and dialect flags (`--dialect`, `--dialect-file`, `--dialect-path`,
`--feature`). It accepts several input files. Each diagnostic names its file by the path given on the
command line. With `--compile-libs <manifest.json>` it checks a library group instead of input files.
It cannot be combined with `-o`, `--build`, `--test`, `--compile-lib`, `--decompile-lib` or `--import-lib`.

| Exit code | Meaning                                                                  |
| --------- | ------------------------------------------------------------------------ |
| 0         | No errors (warnings may be present)                                      |
| 1         | At least one error                                                       |
| 2         | The check could not run: usage error, unreadable file or dialect problem |

Without `--json`, errors and warnings go to stderr in the [error format](#error-output), ordered by
file (in argument order), line and column, followed by a `N error(s), M warning(s)` line on stdout.

With `--json`, stdout carries exactly one JSON document, also for exit code 2:

```json
{
  "dialect": "iec-3",
  "files": ["main.st", "lib/utils.st"],
  "diagnostics": [
    {
      "file": "main.st",
      "line": 5,
      "column": 6,
      "severity": "error",
      "message": "Undeclared variable 'MISSINGVAR'",
      "pouName": "MAIN",
      "pouKind": "PROGRAM",
      "section": "body",
      "bodyLine": 1
    }
  ],
  "summary": { "errors": 1, "warnings": 0 }
}
```

- `dialect` is the resolved profile id, or `null` without a profile.
- `files` lists the inputs as given.
- Each diagnostic has `file` (`null` when the diagnostic has no file), `line`, `column` (1-based;
  `0` when there is no position), `severity` (`error` or `warning`) and `message`. When known it also
  has `endLine`, `endColumn` (the column after the last one), `code`, `suggestion` and the POU context fields
  `pouName`, `pouKind`, `memberName`, `memberKind`, `section`, `bodyLine` and `variableName`.
- `memberName` is the METHOD, ACTION or PROPERTY of the POU that holds the diagnostic, in upper case, and
  `memberKind` is `METHOD`, `ACTION`, `GET` or `SET` (the accessor of a PROPERTY). With them, `section` and
  `bodyLine` are those of the member, not of the POU.
- For exit code 2 the one diagnostic is the reason, with `line` and `column` 0.

The check runs analysis only. A program that passes it can still fail later: in C++ code generation
or in `g++` (for example an interface-typed `VAR_INPUT` today).

The check gives the warning a build gives for a VAR_IN_OUT bound to, or an address taken of, a shared
CONFIGURATION global when tasks may run at the same time: the program has more than one task, or
`--cxx-flags` defines `STRUCPP_THREADED`. It also gives a build's warnings for a variable of a program
instance or a global that the debugger cannot show (`is not debuggable`) or that `RETAIN` keeps only in part.

### Build

Compile to C++ and produce an interactive REPL binary (see [REPL.md](REPL.md)):

```bash
strucpp input.st -o output.cpp --build
```

Requires `g++` (C++17) and `cc` (C11) on the system. The build process:

1. Compiles ST to C++ (`.cpp` + `.hpp`)
2. Generates a REPL `main.cpp` with embedded source, line maps, and program descriptors, in the folder of the `.cpp`;
   it is `main_repl.cpp` where the program's own C++ file is `main.cpp`
3. Compiles `isocline.c` (bundled line editor) as a C object
4. Links everything into a standalone executable

### Test

Run a test suite against compiled ST source (see [TESTING.md](TESTING.md)):

```bash
strucpp source.st --test tests.st
strucpp source.st --test test1.st test2.st    # Multiple test files
```

Compiles source and test files, generates a C++ test runner, builds and executes it. The exit code is 0 when all tests passed (see [Usage errors and exit codes](#usage-errors-and-exit-codes)). The tests
of a run together may take 30 seconds; `--test-timeout <seconds>` sets another limit.

With `--json` the warnings of the sources and the test files are in the report's `diagnostics`, beside the errors and with
`"severity": "warning"`, and not on stderr. An entry there is no failure by itself: look at its `severity`, or at the exit code.

### Compile Library

Compile ST sources into a `.stlib` archive:

```bash
strucpp --compile-lib math.st -o libs/ --lib-name math-utils
strucpp --compile-lib src/mylib/ -o libs/ --lib-name my-lib    # Directory input
```

Directories are scanned recursively for `.st` files. Produces a single `<lib-name>.stlib` JSON archive. Library compilation (`--compile-lib` and `--compile-libs`) uses only explicit `-L` paths (bundled libs are not auto-added to avoid self-referencing). `--lib-st-namespace` must be an identifier; without it the ST namespace is the library name sanitized to `[A-Za-z0-9_]` with a leading `_` when it would start with a digit.

### Compile Libraries

Compile a group of libraries together in one invocation, including libraries that reference each other
cyclically:

```bash
strucpp --compile-libs libs.json -o libs/
```

The input is a JSON group manifest, not a `.stlib` archive manifest:

```json
{
  "libraries": [
    {
      "name": "LibA",
      "version": "1.2.3",
      "namespace": "lib_a",
      "stNamespace": "LibA",
      "files": ["src/a.st", "src/a_more.st"]
    },
    {
      "name": "LibB",
      "files": ["src/b.st"]
    }
  ]
}
```

The manifest shape and validation rules are strict:

- The top level must be an object with a non-empty `libraries` array and no other fields.
- Each library entry is an object with only `name`, `version`, `namespace`, `stNamespace` and `files`.
  Unknown fields are rejected.
- `name` is required, non-empty, and must be unique across the group case-insensitively.
- `files` is a required non-empty array of non-empty file paths. Each entry must name a file (not a
  directory), and every file path must be unique across the whole group after folding `/` and `\`
  separators and `.`/`..` segments.
- Relative `files` paths are resolved from the directory containing the manifest; absolute paths are
  used as-is.
- `version` defaults to `"1.0.0"`.
- `namespace` (C++ namespace metadata) defaults to the library `name` with every character outside
  `A-Za-z0-9_` replaced by `_`.
- `stNamespace` defaults to the library `name` with every character outside `A-Za-z0-9_`
  replaced by `_` and a leading `_` added when it would start with a digit; an explicit value must be
  an identifier (`[A-Za-z_][A-Za-z0-9_]*`), and duplicate `stNamespace` values are rejected
  case-insensitively across the group.
- The group manifest has no `dependencies` field. External dependency archives are loaded from
  explicit `-L` paths, and each produced archive's `dependencies` metadata is derived from actual
  cross-library references in its chunks (below).

Supported options are `-o`/`--output <dir>` (default: current directory), `-L`/`--lib-path <dir>`
(repeatable; supplies external `.stlib` archives; an unreadable path warns and is skipped),
`--no-source`, `--strict`, `-D`/`--define`, `--pragma-define`, and the dialect flags (`--dialect`,
`--dialect-file`, `--dialect-path`, `--feature`). Bundled libraries are not added automatically;
`--no-default-libs` is accepted and has no further effect in this mode. Native (C/C++, Python) source
files are refused in a group compile. `--compile-libs` cannot be combined with `--compile-lib`, `--lib-name`,
`--lib-version`, `--lib-namespace`, `--lib-st-namespace`, positional input files, `--test`,
`--decompile-lib`, `--import-lib`, `--list-tests`, `--build`, `--builtin`, `--file-define` or
`--global-list`.

With `--check` it only parses and analyses the group: the report and exit codes are those of
[`--check`](#check), each diagnostic also names its `library`, and no archive is written (so no `-o`).
Problems found only while generating C++ or building the archives are not reported.

On success it writes one archive per library, in manifest order, as `<out-dir>/<name>.stlib`, creating
the output directory recursively if needed, and prints `Output directory:`, one
`Library archive written to <path>` line per archive, and `Library compilation successful!`.

Compilation is all-or-nothing over the group: the archives are written only after the whole group
compiles successfully. On a compile failure the command exits 1, prints `Library compilation failed:`
with the diagnostics, creates no output directory, leaves an existing output directory untouched, and
writes no `.stlib` files. Write failures also exit 1 (`Error: Cannot create output directory:` or
`Error: Cannot write library archive:`). Manifest read/parse/validation and source read errors exit 1
with an `Error:` message.

Each produced archive contains only its own library's declarations, manifest entries, chunks,
`sourceFiles` and `sources` (omitted with `--no-source`), with its own `namespace` and `stNamespace`
metadata. Cross-library ST references qualify the target library by its `stNamespace` under the feature
`library_namespaces`; sibling namespaces are resolved during the shared group compile. Diagnostics and
refusals from a group compile name the owning library and logical file, for example
`[LibA] src/a.st:4:8: error: Undeclared variable 'missing_name'`. Single-library `--compile-lib`
output and diagnostics are unchanged and carry no `[library]` prefix.

Two or more member libraries may declare the same top-level name (FUNCTION, FUNCTION_BLOCK, TYPE,
INTERFACE or global); a duplicate within one library is still refused. Each member keeps its own
declaration in its manifest under the ST name with an added `cppName` (`NAME__<STNS>`, using its
upper-cased `stNamespace`, with trailing `_` on collision), and its chunks are emitted under that
C++ name; cross-library references lower to the target archive's emitted name. The archive manifest
uses the existing optional `cppName` field (no shape change). A consumer loading the archives resolves
`NS.NAME` to that library's declaration in either load order, while a bare `NAME` keeps the existing
first-loaded resolution and ambiguity warning. Each archive also works alone, by bare or qualified name.

The `.stlib` archive format and manifest shape are unchanged. Its `dependencies` array is
actual-reference metadata derived from the chunks' cross-library chunk dependency edges: only
referenced group members and loaded external `-L` archives are listed, self-edges are omitted, unused
group members and unused external `-L` archives are omitted, cycles are preserved, entries are
deduplicated and sorted case-insensitively by name, and versions come from the group manifest entry or
the loaded external archive manifest. Single-library `--compile-lib` keeps its prior dependency
behavior and records the archives passed with `-L` in order.

### Decompile Library

Extract ST source files from a `.stlib` archive:

```bash
strucpp --decompile-lib mylib.stlib -o extracted/
```

Fails if the archive was compiled with `--no-source`.

### Import CODESYS Library

Convert a CODESYS V2.3 (`.lib`) or V3 (`.library`) file to `.stlib`:

```bash
strucpp --import-lib oscat.lib -o libs/ --lib-name oscat-basic
strucpp --import-lib project.library -o libs/ --lib-name my-project -L libs/
```

Format is auto-detected. Extracts ST source from the binary/ZIP format, compiles it, and produces a `.stlib` archive.

## Options

### Output

| Flag                  | Description                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `-o, --output <path>` | The C++ file (compile, build; [the names it gives](#compile-default)) or a directory (library modes)                    |
| `--line-directives`   | Emit `#line` directives in C++ output                                                                                   |
| `--source-comments`   | No effect; accepted for compatibility                                                                                   |
| `--no-line-mapping`   | With `--build`: leave out the ST-to-C++ line map; the REPL's `code` command then shows the ST only                      |
| `-O <level>`          | With `--build`: the `-O` level given to g++, 0, 1 or 2 (default: none given); the generated C++ is the same at each one |

With `--line-directives`, each generated body is preceded by `#line N "<file>.st"` lines and followed by a
`#line N "<output>.cpp"` (or `.hpp` in the header) that hands the rest of the file back to the generated file, so a
C++ diagnostic in code after a body points at the generated line, not at the body's last ST line.

### Libraries

| Flag                      | Description                                                                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-L, --lib-path <dir>`    | Add library search path (repeatable)                                                                                                                                   |
| `--no-default-libs`       | Do not auto-add bundled `libs/` directory                                                                                                                              |
| `--compile-libs <manifest.json>` | Compile every library listed in a multi-library group manifest into separate `.stlib` archives in the `-o` directory (default: current directory)                |
| `--lib-name <name>`       | Library name (required for `--compile-lib` and `--import-lib`)                                                                                                         |
| `--lib-version <ver>`     | Library version (default: `1.0.0`)                                                                                                                                     |
| `--lib-namespace <ns>`    | C++ namespace (default: sanitized lib name)                                                                                                                            |
| `--lib-st-namespace <ns>` | ST namespace that qualifies the library's names with the feature `library_namespaces` (default: the lib name sanitized, leading digit prefixed `_`; explicit value must be an identifier) |
| `--no-source`             | Omit ST source from `.stlib` archive (all archives with `--compile-libs`)                                                                                               |

### Compilation

| Flag                                | Description                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--build`                           | Build interactive REPL binary after compilation                                                                                                                                                                                                                                                                                                  |
| `--gpp <path>`                      | Custom g++ path (default: `g++`)                                                                                                                                                                                                                                                                                                                 |
| `--cc <path>`                       | Custom C compiler path (default: `cc`)                                                                                                                                                                                                                                                                                                           |
| `--cxx-flags <flags>`               | Extra flags passed to g++ (supports quoted paths); `-DSTRUCPP_THREADED` here marks a `--build`/`--test` build as threaded (below)                                                                                                                                                                                                                |
| `--json`                            | With `--check` or `--test`: print one JSON report on stdout                                                                                                                                                                                                                                                                                      |
| `--list-tests`                      | With `--test <file>`: list the TEST cases (name and line) without g++ or execution; `--json` gives the machine-readable form                                                                                                                                                                                                                     |
| `--test-timeout <seconds>`          | With `--test`: the longest time the tests of the run may take together (default: 30; a fraction is allowed; `0`: no limit). See [TESTING.md](TESTING.md#how-it-works)                                                                                                                                                                            |
| `-D NAME[=VALUE]`                   | Define a conditional-pragma name (`--define`, `-DNAME`; repeatable; the name is case-sensitive in `defined()`, and `{undefine}` in a source cannot remove it); an integer VALUE also defines a global constant (emits `constexpr int32_t`, or `constexpr int64_t` for a value past 32 bits). A name that is not an identifier is a usage error. A constant's name has no case: of `-D N=5 -D n=6` the last one counts, while `defined()` knows both names. See [DIALECTS.md](DIALECTS.md#conditional-pragmas) |
| `--pragma-define NAME[=VALUE]`      | Define a conditional-pragma name only (repeatable): whatever VALUE is, no global constant. See [DIALECTS.md](DIALECTS.md#conditional-pragmas)                                                                                                                                                                                                    |
| `--file-define <file>=NAME[=VALUE]` | Define a conditional-pragma name for input `<file>` only, on top of the project defines (repeatable; not with `--compile-lib` or `--compile-libs`): seen by `defined()` and `hasvalue()` in that file (over a project define of the same name), not by `project_defined()`. See [DIALECTS.md](DIALECTS.md#conditional-pragmas)                              |
| `-d, --debug`                       | Mark empty bodies and the set-up of tasks by comments in the C++; the code is the same                                                                                                                                                                                                                                                           |
| `--strict`                          | Reject code that strict IEC compilers (matiec) reject; below                                                                                                                                                                                                                                                                                     |

`--strict` applies in every mode that compiles ST (compile, build, `--test`, `--compile-lib`,
`--compile-libs`, `--import-lib`) and reports each problem at its ST line. It rejects:

- implicit conversions other than those of IEC Ed. 3 Figures 11 and 12 (narrowing, signed to
  unsigned, lossy integer/REAL conversions, BOOL to or from a number, a bit string to or from an
  integer or REAL, a bit string into a narrower one or into BOOL); BOOL or a bit string into a
  wider bit string is accepted; untyped constants such as `-1`, `16#FF` or `1 + 2` take the type
  they are assigned to, and `0`, `1` and `NOT 1` fit a BOOL; AND, OR and XOR with a bit-string
  operand have the wider bit string's type; the same rules apply to an output captured with
  `o => v`, from a FUNCTION or a function block, and to the argument of a typed conversion
  `X_TO_Y`, which must be an X or convert to it implicitly (`BYTE_TO_INT(w)` with a WORD,
  `DINT_TO_TIME(t)` with a TIME and `STRING_TO_INT(ws)` with a WSTRING are refused; a function, method
  or FB instance of the conversion's name is not checked as one);
- a condition of IF, ELSIF, WHILE or REPEAT ... UNTIL that is not a BOOL (`IF w THEN` with a WORD);
- arithmetic on BOOL or on BYTE/WORD/DWORD/LWORD, an integer used as TIME, and a typed integer operand of
  AND, OR or XOR (Table 31: ANY_BIT only; also refused under `--dialect iec-3`, see DIALECTS.md). With
  integer operands the result is the integer in every mode, so `IF i AND 1 THEN`, `WHILE i AND 8 DO`,
  `UNTIL j AND 8` and `SEL(i AND 1, a, b)` are errors with or without `--strict`
  ([DIALECTS.md](DIALECTS.md#bitwise-operators-on-integers));
- an underscore in a numeric literal that does not stand between two digits (`1__0`, `10_`, `T#1_ms`,
  `STRING[1__0]`; Ed. 3 Table 5; also refused under `--dialect iec-3`, see DIALECTS.md);
- the reserved names ON, STEP and MOVE for a variable, POU, method, type, field, enum value,
  configuration, resource, task or program instance (a FUNCTION may still be named MOVE);
- positional and named arguments in one call, `f(3, o => z)`: a call names all its arguments or none
  (also refused under `--dialect iec-3`);
- a FOR loop with no statement in its body (an empty statement, `DO ; END_FOR`, is a
  body), a function result that is discarded, a missing `;` after END_IF, END_CASE,
  END_FOR, END_WHILE or END_REPEAT, an FB call naming a parameter the FB lacks, and a
  duplicate or overlapping CASE label.

A dialect feature can relax one of these checks: `end_semicolon_optional` accepts the missing `;`
under `--strict`. See "Strict checks a feature relaxes" in [DIALECTS.md](DIALECTS.md).

A VAR_IN_OUT bound to a shared CONFIGURATION global, or a REF/ADR of one, is warned about only where
another task can use the global at the same time: when the CONFIGURATION runs more than one task, or when
`--build` or `--test` builds threaded (`--cxx-flags` defines `STRUCPP_THREADED`). A single-task program
compiled without threading gets no such warning. API callers pass `threaded: true` to `compile()` instead.

### Dialects

| Flag                    | Description                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `--dialect <id>`        | Compile under a profile: built-in `iec-3`, a `--dialect-file`/`--dialect-path` profile                                    |
| `--dialect-file <path>` | Load a profile file (repeatable); one file and no `--dialect` selects it; several and no `--dialect` warn and select none |
| `--dialect-path <dir>`  | Load and check every `*.json` profile in a folder (repeatable); one that is not selected and is invalid gives a warning   |
| `--feature <+id\|-id>`  | Enable (`+id` or `id`) or disable (`-id`) a feature after the profile (repeatable)                                        |
| `--global-list <f>=<n>` | Name the global variable list of input file `<f>` (default: its stem; repeatable)                                         |
| `--print-dialect`       | Print the resolved dialect as JSON (`{"id":...,"features":[...]}`, and `libraries` if any) and exit                          |

With no `--dialect` and no `--dialect-file` the compiler runs with the default features
`pointer_to`, `reference_to`, `ref_assign`, `fb_property`, `st_actions`, `bare_self_caret`,
`enum_dot_qualify`, `struct_compare`, `dynamic_memory`, `var_inst`, `omitted_named_args`,
`trailing_call_commas`, `empty_init_parens`, `empty_array_literals`, `short_circuit_boolean_ops`,
`contextual_keyword_names`, `statement_labels`, `permissive_for`,
`property_header_semicolon`, `trailing_enum_commas`, `set_reset_assignments`, `enum_integer_ops`,
`memory_builtins`, `library_inout_arguments`, `reference_property_writes`, `generic_inputs`,
`array_of_arrays`, `void_call_results`, `action_arguments`, `char_integer_compare`,
`fb_input_read`, `default_var_external_access`, `qualified_only_attribute`, `var_in_out_constant`,
`chained_assignments`, `persistent_variables`, `address_words`, `standard_parameter_names`,
`pou_header_semicolon`, `duration_unit_fractions`, `multiline_strings`,
`bit_conversions_by_value`, `no_first_falling_edge`, `empty_constructs`, `task_without_priority`, `required_function_inputs` and `constant_bit_access`
(its behaviour before profiles plus the default vendor syntax). The full
feature registry is in [DIALECT_FEATURES.md](DIALECT_FEATURES.md). `--dialect iec-3`
enables no feature; `--dialect iec` is refused with an error naming `iec-3`. The flags apply in every mode that compiles ST (compile, build, `--test`,
`--compile-lib`, `--compile-libs`, `--import-lib`, `--check`); a bad profile prints one `error:` line and exits 1
(2 with `--check` and with `--test --json`). A profile may not take the id `iec-3` unless it is the built-in profile itself, the ids
`iec` and `default` are reserved, a profile id
loaded from two different files is an error naming both (one file reached twice is one source), and a broken `--dialect-path` profile that is not selected is only warned about (see
[DIALECTS.md](DIALECTS.md#selecting-a-dialect)). The
profile format and the features are in [DIALECTS.md](DIALECTS.md).

`--global-list <file>=<name>` names the global variable list formed by the top-level `VAR_GLOBAL` blocks of
an input file, for the feature `named_global_lists` (`<name>.var`). Without it a file's list is named by its
stem (`lists/GVL_A.st` → `GVL_A`). `<file>` is matched against the input files by resolved path and the
last `=` splits it from `<name>`, which must be an identifier. It works in compile, `--check` and `--test`
mode; a test file reaches `<name>.var` as a POU body does. A malformed value, a file that is not an input, or a file given twice is a usage error (exit 2 with
`--check`, 1 otherwise):

```bash
strucpp --check main.st lists/a.st --global-list lists/a.st=GVL_A --feature +named_global_lists
```

```bash
strucpp --dialect iec-3 --print-dialect
strucpp main.st -o main.cpp --dialect-path dialects/ --dialect vendor-a
strucpp main.st -o main.cpp --feature -pointer_to
```

### Info

| Flag            | Description  |
| --------------- | ------------ |
| `-h, --help`    | Show help    |
| `-v, --version` | Show version |

## Usage errors and exit codes

| Exit code | Meaning |
| --------- | ------- |
| 0 | Done: compiled (warnings may be present), every test passed, or the help or version was asked for |
| 1 | The sources or test files have an error, a file cannot be read, g++ is missing or refuses the C++, a test failed or faulted, or a usage error not listed under 2 |
| 2 | An unknown option, an option without its value, `-O` with another level than 0, 1 or 2, `--test` without a test file, two modes in one command, an output that is an input file, `-o` with a `.hpp` name. Under `--check` and `--test --json` also where the check or the tests could not run, and under `--list-tests` where the files have an error |

An option the CLI does not know stops it in every mode, before anything is compiled: `error: unknown option '--strictt'`. An option's
value is the next argument; the forms `--dialect=iec-3` and `-O2` are refused and say so (`error: unknown option '--dialect=iec-3'; an option's value
is the next argument`). Only `-D` takes its value attached (`-DNAME=1`).

An option without its value is an error too: `error: --gpp needs a value`. For `-o`, `-L`, `--gpp`, `--cc` and the `--lib-...` options that value may not
start with `-`, so `--gpp --strict` is the same error; `--cxx-flags -g` is taken. Outside `--check`, a value missing or malformed for `--dialect`, `--dialect-file`, `--dialect-path`,
`--feature`, `-D`, `--pragma-define`, `--file-define`, `--global-list`, `--test-timeout` or `--compile-libs` exits 1.

## Library Search Order

When compiling (not in `--compile-lib` or `--compile-libs` mode):

1. Bundled `libs/` directory next to the `strucpp` binary (auto-discovered, unless `--no-default-libs`)
2. Paths from `-L` flags, in order specified
3. Duplicates are removed

All `.stlib` files found in these directories are loaded. Library global constants are merged into the compilation (user `-D` values take priority).

### A library replacing a bundled declaration

A FUNCTION, FUNCTION_BLOCK, TYPE, INTERFACE or global declared by a library you load (one built with
`--compile-lib`, such as a pack of mock motion blocks) replaces the bundled library's declaration of the same
name (a bundled library is one whose archive is marked `isBuiltin`: iec-standard-fb, plcopen-softmotion,
additional-function-blocks, twincat3-standard; not oscat-basic). Each replacement is a warning naming both libraries:

```
warning: 'MC_Power' from library 'motion_mocks' replaces the one in the bundled library 'plcopen-softmotion'
```

The bundled declaration is then neither type-checked against nor emitted: the program, its tests (`MOCK`
included) and the C++ see only yours. A bundled block that uses the replaced name (CTU holds an R_TRIG) uses
yours when it is compatible: the same kind, and every member the bundled declaration offers other code present
with the same type and direction (a block's inputs, outputs, in-outs, public METHODs and PROPERTYs, base block
and interfaces, and its other variables when a block extends it; a FUNCTION's return type and parameters, in
order; a STRUCT's fields, in order; an enumeration's values; an alias's definition; a global's type). More
members are fine, except more FUNCTION or METHOD parameters. Otherwise a program that uses that bundled block
is refused, naming it, the member that differs and both libraries:

```
error: 'CTU' of the bundled library 'iec-standard-fb', which this program uses, needs 'R_TRIG' of the bundled
library 'iec-standard-fb', which library 'trig_bad' replaces with a declaration it cannot use: output 'Q' is
missing. Declare it in 'trig_bad' as the bundled library does, or rename it.
```

A bundled block nobody uses is no error, in a test build either (which then leaves it out). The check covers
the whole interface, not only the members the bundled block actually reads.

### Two libraries declaring one name

Two of your libraries declaring one name, or one of yours and oscat-basic (bundled, but not marked `isBuiltin`;
`A_TRIG`, for one), are not replacements. Without the feature `library_namespaces` (the default) that is an error
naming the name and every library declaring it, in a plain build and a `--test` build alike, whether the
program uses the name or not:

```
error: 'A_TRIG' is declared by the libraries 'oscat-basic' and 'lib_trig': two libraries cannot declare one
name unless the feature library_namespaces is on. Rename it in one of them, or load only one. 'oscat-basic' is
added by default from the bundled libraries: --no-default-libs leaves all of them out (add back those you need
with -L <folder>)
```

oscat-basic declares 564 names (373 FUNCTIONs, 172 FUNCTION_BLOCKs, 14 TYPEs, 5 globals), so a library of your
own meets it easily. There is no option that leaves out only oscat-basic: `--no-default-libs` leaves out every
bundled library, and `-L` adds every `.stlib` of a folder, so copy the bundled libraries you need into a folder of
your own and pass that.

With `--feature +library_namespaces` the program names each library's declaration through its namespace
(`lib_b.FB_USE(3)`), and it may need one library's declaration of the name: only that one is emitted. A program
may also need both (`lib_a.FB_S` beside `lib_b.FB_S`, or through a library POU using its own): the first loaded
library's keeps its name, which a bare `FB_S` still names, and each other library's is renamed in C++ (`FB_S__LIB_B`),
along with its library's own uses of it, so both build side by side. This covers FUNCTIONs, FUNCTION_BLOCKs, TYPEs,
INTERFACEs and globals. Archives that already record a distinct `cppName` for each declaration — including
every archive from `--compile-libs` with a shared declaration name — need no load-time rename and can
qualify FUNCTIONs, FUNCTION_BLOCKs, TYPEs, INTERFACEs and globals past the first library's. A bare
`FB_S` warns, once per POU (and per TEST of a `--test` file), in every mode, `--strict` included:

```
main.st:2:9: warning: 'FB_S' is ambiguous: the libraries 'lib_a' and 'lib_b' declare it, and the bare name takes
the declaration of 'lib_a', the first loaded. Write lib_a.FB_S or lib_b.FB_S to choose one
```

See `docs/DIALECTS.md`, "Library namespaces".

A `--test` build, which otherwise emits every library POU, keeps the declaration the program needs, or, when it
needs neither, the first library loaded (the one a bare name in a test file resolves to), and leaves out the other
with every POU of its library that uses it.

## Error Output

```
Compilation failed:
  filename.st:12:5: error: Undeclared variable 'x'
    Suggestion: Did you mean 'X1'?

  filename.st:20:10: warning: Narrowing conversion from DINT to INT
```

All errors include file, line, column, severity, and message. Compilation aborts on errors but continues on warnings.
Warnings are printed when compilation fails too, and in `--test` (the sources' and the test files'; with `--json` they are in the report),
`--compile-lib` and `--compile-libs` runs. Group diagnostics and warnings are prefixed with
`[<library>] ` before the file and position, for example
`[LibA] src/a.st:4:8: error: Undeclared variable 'missing_name'`; single-library output is unchanged.

Lexer errors (a character that starts no token) carry the real line and column, and parsing continues
after them, so the rest of the file is still checked. A file with a lexer error never compiles.
A syntax error at the end of the file is placed just after the last token.

### Reported in one pass

Compile mode, `--build` and `--check` report every error a file's phases find in one run: a later phase
runs after an earlier phase's error, so fixing one error does not reveal another the run could have
shown. Each reported error is its own problem; an error a later phase would only repeat or derive from an
earlier one is left out:

- an error at the same position as an ARRAY bound, inline type or CONFIGURATION/task error (a negative
  task `INTERVAL` is reported once, not also as a negative `TIME` literal);
- at the declaration of a name the lexer read without a refused character, what follows from it (`xä`
  read as `x`, then `x` declared twice; `ınt` read as an undefined type `NT`);
- a type error that depends on which declaration of a variable declared twice with two types in one POU,
  method or the global lists the analysis took: the file is checked again with the other declaration,
  and only the type errors both checks give are reported (the duplicate itself stays; a global two
  CONFIGURATIONs declare is not such a variable);
- `Undeclared variable 'T'` for `T.M` when `T` is reported as an undefined type;
- a name a global variable list error left unresolved (`GVL.nope` is not also undeclared);
- the argument count of a standard function call whose named arguments were refused, and missing inputs
  unless more are missing than arguments were misnamed (each may have been meant for one);
- an internal failure of analysis on a tree the parser recovered.

On a file with syntax errors the analysis runs on the tree the parser recovered, and every error it finds
there is reported, also on the line of the syntax error.

Where a later phase cannot run on a broken earlier one, it does not run:

| When                                                                                    | What does not run                                                                                             |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| The dialect does not resolve (`--dialect`, `--dialect-file`, `--feature`)               | Everything: the one error is the dialect's                                                                    |
| A file's conditional pragmas or IL bodies have an error                                 | Compile mode: analysis of every file (`--check` goes on with the text as prepared)                            |
| The parser produces no tree, or building or lowering the AST throws (an internal error) | Compile mode: analysis (`--check` analyses what was built)                                                    |
| A file has syntax errors                                                                | Nothing: analysis runs on the tree the parser recovered                                                       |
| A semantic pass throws (an internal error, reported as `Semantic analysis failed: ...`) | The semantic passes after it; the errors found before it stay                                                 |
| Analysis reports an error                                                               | C++ generation and the refusals only it makes (UNION, FB_init, alias `REFERENCE TO` uses); no file is written |

## Examples

```bash
# Simple compilation
strucpp counter.st -o counter.cpp

# Multi-file with library
strucpp main.st utils.st -o program.cpp -L libs/

# Build and run interactive REPL
strucpp program.st -o program.cpp --build

# Compile a library from a directory of ST files
strucpp --compile-lib src/mylib/ -o libs/ --lib-name my-lib --lib-version 2.0.0

# Compile a mutually recursive group of libraries from a manifest
strucpp --compile-libs libs.json -o libs/

# Run tests
strucpp counter.st --test test_counter.st

# Import CODESYS library with dependencies
strucpp --import-lib oscat.library -o libs/ --lib-name oscat -L libs/

# Extract sources from a library
strucpp --decompile-lib libs/oscat.stlib -o oscat-src/

# Compile with global constants and debug
strucpp program.st -o out.cpp -D STRING_LENGTH=100 -D MAX_ITEMS=50 --debug
```
