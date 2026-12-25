# STruC++ Interactive REPL

STruC++ can compile ST programs into standalone binaries with an interactive shell for step-by-step execution, variable inspection, and debugging.

## Quick Start

```bash
strucpp program.st -o program.cpp --build
./program
```

This compiles `program.st` to C++, then builds an interactive binary. On launch:

```
STruC++ Interactive PLC Test REPL
Programs: Main(5 vars)
Cycle: 20.000ms
Source: 45 lines loaded
Type help for commands, Tab for completion, Ctrl+R to search history.

strucpp[0]>
```

The prompt shows the current cycle count in brackets.

## Commands

### Execution

| Command | Description |
|---------|-------------|
| `run [N]` | Execute N scan cycles (default: 1); N is a whole number from 1 |
| `step` | Execute one scan cycle (same as `run 1`) |

Each cycle advances the global time by the task interval and runs each program instance according to its configured task schedule. After execution, watched variables are displayed.

### Variable Inspection

| Command | Description |
|---------|-------------|
| `vars [program]` | List all variables (or just one program's) |
| `get program.var` | Get a single variable's value |

Example:

```
strucpp[0]> vars Main
  Main.counter : INT = 42
  Main.enabled : BOOL = TRUE
  Main.value   : REAL = 3.141593
  Main.status  : BYTE = 16#2A
  Main.trigger : BOOL = FALSE [FORCED]
```

Bit-string types (BYTE, WORD, DWORD, LWORD) are displayed in hex. Forced variables show a `[FORCED]` indicator. See [Type Handling](#type-handling) for aliases, enumerations and the types shown as `OTHER = <?>`.

### Variable Modification

| Command | Description |
|---------|-------------|
| `set program.var value` | Set a variable's value (overwritten next scan) |
| `force program.var value` | Force a variable to a fixed value (persists across scans) |
| `unforce program.var` | Remove forcing, return to normal operation |

Forcing overrides the program's logic at cycle boundaries, as on a PLC: the forced value is written in when a cycle starts and again when it ends. Inside the cycle a program that writes the variable reads its own write, and `set` on a forced variable is ignored. This is useful for simulating sensor inputs or testing edge cases. A bounded number of variables can be forced at once; past it, `force` answers `Force table full`. By default 64 values of up to 8 bytes (a STRING of up to 7 characters is one) and 8 longer texts can be forced; the forced text of a STRING has at most 255 characters.

A `VAR CONSTANT` is shown but cannot be written: `set` and `force` answer `... cannot be written: it is a constant`. A constant with an address (`AT %MW2`) can, as the host writes it.

```
strucpp[0]> force Main.sensor_input 100
Main.sensor_input : INT = 100 [FORCED]

strucpp[0]> run 10
Executed 10 cycle(s). Total: 10

strucpp[10]> unforce Main.sensor_input
Main.sensor_input : INT = 100
```

### Watch List

| Command | Description |
|---------|-------------|
| `watch program.var` | Add a variable to the watch list |
| `watch list` | Show current watch list |
| `watch clear` | Clear the watch list |

Watched variables are automatically displayed after each `run` or `step`:

```
strucpp[5]> run 10
Executed 10 cycle(s). Total: 15
  --- watch ---
  Main.counter : INT = 120
  Main.output  : BOOL = TRUE
```

### Source Code

| Command | Description |
|---------|-------------|
| `code` | Show all source code |
| `code N` | Show source around line N (±7 lines) |
| `code N M` | Show source lines N through M |

The line numbers are whole numbers from 1. With several source files, `code` shows the first one only; the C++ beside it is that of its own lines.

When both ST and C++ sources are embedded, displays them side-by-side with line mapping:

```
strucpp[0]> code 5 10
  ST                              | C++
   5 | counter := counter + 1;    |   50 | counter = counter + 1;
   6 | IF counter > 10 THEN       |   51 | if (counter > 10) {
   7 |   output := TRUE;          |   52 |   output = true;
   8 | END_IF;                    |   53 | }
```

### Other

| Command | Description |
|---------|-------------|
| `programs` | List all program instances with variable counts |
| `dashboard` | Full overview (programs, variables, source preview) |
| `help` | Show command reference |
| `quit` / `exit` | Exit the REPL |

## Task Scheduling

Programs run according to their CONFIGURATION/RESOURCE/TASK intervals. If multiple programs have different intervals, the REPL calculates the greatest common divisor as the base tick rate and runs each program at the appropriate multiple.

For example, with a 20ms and a 40ms program, the tick is 20ms. The 40ms program runs every other cycle.

Programs of a RESOURCE that are due in the same cycle run in the order of their tasks' PRIORITY, the lowest number first; tasks of equal PRIORITY run in the order they are declared.

Programs without an explicit interval default to 20ms. A task with `INTERVAL := T#0s` has no periodic start: the compiler warns, its programs never run, and it does not count in the base tick. They stay listed, and their variables can be read and written.

## Type Handling

| Type | Display | Input Format |
|------|---------|--------------|
| BOOL | `TRUE` / `FALSE` | `TRUE`, `FALSE`, `true`, `false`, `1`, `0` |
| INT, DINT, etc. | Decimal | Whole number (see below) |
| REAL, LREAL | Decimal with precision | Decimal number, with an exponent if needed (`1.5e3`) |
| BYTE, WORD, DWORD, LWORD | Hex (`16#NN`) | Whole number (see below) |
| TIME | Formatted duration | Milliseconds as a whole number |
| LTIME | Formatted duration | Nanoseconds as a whole number |
| STRING | Text up to the declared length (default 254; 80 under `string_default_80`), shown as UTF-8 | UTF-8 text, with or without quotes; a character Windows-1252 lacks makes the input invalid, a text longer than the declared length is cut there |
| Enumeration | Name and number: `GREEN (7)`; the number alone when no name has it | A name of the enumeration, in any letter case, or a whole number |
| Alias, subrange | As the elementary type it stands for | As that type; a subrange takes only values within its bounds |
| Any other type | `OTHER = <?>` | None: `set` and `force` refuse it |

A whole number is decimal with an optional sign, or has the prefix `16#`, `0x`, `8#` or `2#` (then without a sign); an underscore may stand between two digits (`2#1010_0001`). A leading zero changes nothing: `010` is 10. The whole text must be a number that the type holds: `12abc`, or 70000 for an INT, is answered with `Invalid value for INT`, and the variable keeps its value.

Pointers and references (`POINTER TO`, `REF_TO`, `REFERENCE TO`), arrays, structures, function block instances, WSTRING, CHAR, WCHAR, dates and times of day are among the other types.

## Interactive Features

- **Tab completion**: Commands, program names, and `program.variable` paths
- **Command history**: Persistent across sessions (stored in `.strucpp_history`), navigable with Up/Down arrows
- **History search**: Ctrl+R for reverse incremental search
- **Syntax highlighting**: Commands and variable references are color-coded

## Requirements

The `--build` flag requires:

- `g++` with C++17 support (customizable with `--gpp <path>`)
- A C compiler (`cc` or `gcc`, customizable with `--cc <path>`)

Both are used during the build step only -- the resulting binary is standalone.
