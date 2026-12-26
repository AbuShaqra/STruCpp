# Dialect Libraries Plan

Status: **decided, in progress** (2026-12-26). The [decisions](#decisions) are
made. Phases 1 and 2 and the counters' limit are done: `twincat3` loads
`twincat3-standard`. The sections before [Design](#design) describe the state before.

## Goal

Selecting a dialect also selects the libraries that vendor's compiler always
offers. `MEMCPY` is then a FUNCTION of a TwinCAT library that `twincat3` loads,
not a function built into the compiler for everyone. Another vendor's profile
loads its own library, with its own names, parameters and results.

No program should need a `-L` option or a source change for this.

## Why

A built-in has one signature for all dialects, and the vendors do not agree on
one. A memory copy alone:

| Vendor | Call | Result | Where it is declared |
|---|---|---|---|
| TwinCAT | [`MEMCPY(destAddr, srcAddr, n)`][tc-memcpy] | bytes copied, `UDINT` | library `Tc2_System` |
| CODESYS | [`SysMemCpy(pDest, pSrc, udiCount)`][cds-memcpy] | destination address | library `SysMem` |
| B&R | [`brsmemcpy(...)`][br-memcpy] | address after the copy (forum post) | library `AsBrStr` |
| Rockwell | [`COP(Source, Dest, Length)`][ra-cop] | none; `Length` counts elements | instruction set |
| Siemens | `MOVE_BLK`, `BLKMOV` | not checked | believed built in; no reliable source found |

The built-in `MEMCPY` had the parameters `DEST` and `SRC` and returned the
destination address until #676, so correct TwinCAT code was refused. That kind
of error is likely again with every dialect that shares the built-in.

## What exists today

- **Registry.** Standard and vendor functions are entries of
  `src/semantic/std-function-registry.ts`. Their C++ is in the runtime headers.
  `iec-std-functions.stlib` is generated from the registry.
- **Blocks are already a library.** `TON`, `CTU`, `R_TRIG` and the like come
  from `libs/sources/iec-standard-fb`.
- **Loading ignores the dialect.** The CLI loads every archive in the bundled
  `libs/` folder for a program (`getEffectiveLibraryPaths`, `src/node/cli.ts`).
- **A library compile loads none of them.** `--compile-lib` takes its
  dependencies from `-L` only. `MEMCPY` works there because it is built in.
- **Profiles cannot name libraries.** A profile file with a `libraries` key is
  refused: `key 'libraries' is not known`.
- **Vendor differences are patched in the compiler.**
  `standard-parameter-names.ts` rewrites TwinCAT's `STR`, `SIZE` and `LEN` to
  the IEC names. `STANDARD_LIBRARIES` in `library-namespaces.ts` makes
  `Tc2_Standard.LEN` mean the built-in when a library of that name is loaded.
  There is no such rule for `Tc2_System.MEMCPY`, which is refused.

### Prototype result

A TwinCAT library with this source was compiled with today's `compileStlib` and
loaded beside a program (2026-12-26, commit `7594ae5b`):

```iecst
FUNCTION MEMCPY : UDINT
VAR_INPUT destAddr : PVOID; srcAddr : PVOID; n : UDINT; END_VAR
{external
return strucpp::MEMCPY(DESTADDR, SRCADDR, N);
}
END_FUNCTION
```

- Bare calls, named arguments and the qualified call `TC.MEMCPY(...)` compiled,
  built with g++ and copied correctly. The library's FUNCTION replaced the
  built-in without a compiler change.
- One message got worse: a STRING as `destAddr` gives "Cannot assign STRING to
  __XWORD" instead of "expects an address".
- The special checks of the built-ins do not run, because they ask for a
  standard function of that name (`isStandardFunctionCall`). Phase 3 is about
  this; it is the main work.

## Which functions move

| Group | Examples | Where it goes |
|---|---|---|
| Vendor functions | `MEMCPY`, `MEMSET`, `MEMMOVE`, `MEMCMP` | vendor library |
| TwinCAT's standard strings, timers, counters, triggers | `LEN`, `WLEN`, `TON`, `CTU`, `R_TRIG` | vendor library, complete ([scope](#scope)) |
| The same names for the other dialects | `LEN`, `TON`, `CTU` | stay in the registry and in `iec-standard-fb` |
| IEC standard functions | `ABS`, `MAX`, `SEL`, `LIMIT`, `SHL`, the conversions | stay in the registry |
| Operators | `ADR`, `SIZEOF`, `REF`, `__NEW` | stay in the compiler |

The IEC standard functions and the operators stay because they accept many types or a type name, and
their result type depends on the arguments. A FUNCTION declaration cannot say
that.

Instructions such as Rockwell's `COP` take variables of any type and count
elements. They can live in a dialect library only if its declaration can use
generic in-out parameters; until then they need compiler support.

## Scope

Decided by the user (2026-12-26): **`twincat3` gets the full `Tc2_Standard` as
one library**, also the parts that equal ours. The library is then maintained in
one place, not split between built-ins and a selection of extra functions. This
replaces the smaller scope decided earlier the same day.

### `Tc2_Standard`: 13 blocks and 18 functions

The decoded library was run beside ours on the same inputs, with the TwinCAT
profile. (Its functions store inside an IF condition; that was rewritten as two
statements for the test.)

| Part | Result |
|---|---|
| `TON`, `TOF`, `TP`, `LTON`, `LTOF`, `LTP` | `Q` and `ET` equal in 40,000 random scans |
| `RS`, `SR`, `R_TRIG`, `F_TRIG`, `CTD` | equal in 3,000 random calls |
| `CTU`, `CTUD` | differed: ours stopped at `PV`, TwinCAT counts on to 65535; ours now do too |
| `LEN`, `LEFT`, `RIGHT`, `MID`, `FIND`, `CONCAT` | equal in all cases tried, also positions below 1 and past the end |
| `INSERT`, `DELETE`, `REPLACE` | equal for positions inside the string and lengths of 1 or more; some cases outside differ |
| Texts past 255 characters | TwinCAT cuts them; ours do not (`LEN` of 300 characters is 300) |
| `WLEN`, `WCONCAT`, ... (9) | missing without TC Toolkit's pack; `LEN`, `CONCAT`, ... already take a WSTRING |

- All 31 are declared in `twincat3-standard`, with TwinCAT's parameter names and
  types (`RESET`, `LOAD`, `STR`, `WORD` counters).
- The code is our own, written from the public documentation and those results.
  The vendor's source is Beckhoff's and is neither copied nor used as a model.
- A body may call a runtime function of ours. The declaration is still in the
  library, so it can be replaced there without a compiler change.
- Where the table shows a difference, the library follows TwinCAT, also for the
  255 characters and for positions outside the string. The reference is the result
  of the vendor's library, run beside ours on the same inputs. Results on a TwinCAT
  runtime need the user, because our probe projects are only built, never activated.
- The features that patch the shared blocks and functions for TwinCAT
  (`standard_parameter_names` and the `WORD` counters) are then not needed by
  `twincat3`. They stay: a profile without the library, and archives built
  before it, still use them.

### `Tc2_System`

Only `MEMCPY`, `MEMSET`, `MEMMOVE` and `MEMCMP`. The rest of it (files, ADS,
the operating system) stays with TC Toolkit's pack.

### CODESYS [`SysMem`][cds-sysmem]: 11 functions

Nothing now, because there is no CODESYS profile. When there is one:

| Functions | Plan |
|---|---|
| `SysMemCpy`, `SysMemMove`, `SysMemSet`, `SysMemCmp` | declare them over the runtime's functions, with the memory roles |
| `SysMemSwap`, `SysMemForceSwap` | small, write them if a program needs them |
| `SysMemAllocData`, `SysMemReallocData`, `SysMemFreeData`, `SysMemGetCurrentHeapSize`, `SysMemIsValidPointer` | leave out: they manage the CODESYS runtime's own memory |

CODESYS `Standard` has the same nine string functions as `Tc2_Standard`, with
the same parameter names. A CODESYS profile gets its own complete library too.

## Names

Decided by the user (2026-12-26): a library has the same name in every dialect,
with the dialect's id in front. The vendor's own library name is not used for ours.

| Content | TwinCAT | CODESYS (later) |
|---|---|---|
| strings, timers, counters, triggers, bistables | `twincat3-standard` | `codesys-standard` |
| memory functions | `twincat3-memory` | `codesys-memory` |

- The vendor's name (`Tc2_Standard`) appears only in `standsFor`, because
  programs write `Tc2_Standard.TON` and must keep compiling.
- Functions and blocks keep the names that programs call.
- The name says what a library is compatible with. That the code is ours is a
  separate rule, see [Scope](#scope).
- The existing `iec-standard-fb` and `iec-std-functions` keep their names;
  existing archives refer to them.

## Design

### 1. The profile names its libraries

```json
{
  "id": "twincat3",
  "extends": "iec-3",
  "features": ["..."],
  "libraries": ["twincat3-standard"]
}
```

- `libraries` holds archive names, not paths. `extends` inherits the list and
  adds to it.
- `ResolvedDialect` gets `libraries: string[]`, and `--print-dialect` shows it.
- An archive that cannot be found is an error that names the profile and the
  library. It is never skipped silently.
- `iec-3` names no vendor library. The default set (no dialect selected) loads
  `twincat3-memory`, because it has `memory_builtins` and existing
  programs must keep compiling. It keeps our own strings and blocks.

### 2. Loading

- Sources go to `libs/sources/dialects/<name>/`, built by
  `scripts/rebuild-libs.mjs` into `libs/dialects/<name>.stlib`. The subfolder
  keeps them out of the "load everything in `libs/`" rule.
- The Node layer reads the archives. `compile()` stays free of file access
  (`npm run check:purity`): it reads them through the caller's `dialectIO`
  (`nodeDialectIO` has them), or the caller passes what `loadDialectLibraries(dialect)`
  returns.
- If `compile()` gets a dialect whose libraries were not passed, it gives an
  error that names them. Without it, every `TON` would be an unexplained
  "undeclared" name.
- `--compile-lib` and `--compile-libs` load the dialect's libraries too, and
  record them as dependencies in the archive.
- `--no-default-libs` leaves dialect libraries in; they are part of the
  language. A profile without the name leaves one out.
- A library of that name in a `-L` folder replaces the bundled one.

- `twincat3-memory` is different: the runtime already defines its functions, so
  the library only declares them and is part of the compiler. A caller of
  `compile()` without a `dialectIO` has it too, and nothing has to ship a file.
  The feature `memory_builtins` loads it (`FeatureDef.library`), so existing
  profiles and `--feature -memory_builtins` keep their meaning.

### 3. The vendor's library name still works

TC Toolkit loads its own `Tc2_System` archive with the rest of that library's
declarations, without `MEMCPY`. Two archives of one name cannot both be loaded,
so ours is named `twincat3-memory` and records what it stands for:

```json
{ "name": "twincat3-memory", "standsFor": ["Tc2_System"] }
```

`twincat3-standard` stands for `Tc2_Standard` in the same way.
`Tc2_System.MEMCPY(...)` is then looked up in the loaded `Tc2_System` first and
in `twincat3-memory` second. This replaces the fixed list `STANDARD_LIBRARIES`.

Order when a bare name has several declarations: the program's own, then a
library the user loaded, then the dialect library, then the IEC registry. A
dialect library gives no "ambiguous name" warning; the existing warning that a
library replaces a bundled one's declaration stays, except for the library it
stands for. So `TON` under `twincat3` is
the one of `twincat3-standard`, although `iec-standard-fb` is loaded as well.

### 4. Checks follow a role, not a name

The compiler knows things about `MEMCPY` that its signature does not say: which
argument it writes, which it only reads, and that copying over a block instance
is dangerous. Today the code compares names. The library declares it instead:

```json
"roles": {
  "MEMCPY": {
    "role": "memory-copy",
    "destination": "destAddr", "source": "srcAddr", "count": "n"
  }
}
```

- Roles to start with: `memory-copy`, `memory-move`, `memory-set` and
  `memory-compare`. An unknown role is an error when the library is built.
- The table of roles is `src/semantic/memory-roles.ts`; the format is described
  in [ARCHITECTURE.md](ARCHITECTURE.md), "Function roles".
- `brsmemcpy` or `SysMemCpy` then get the same checks by declaring the role.

### 5. Existing archives

An archive built before this calls the runtime's `MEMCPY` directly. The runtime
functions stay, so it keeps working and needs no rebuild.

## Phases

Each phase is one PR and leaves every existing program compiling.

1. **Profile key and loading. Done.** `libraries` in the profile, `ResolvedDialect`,
   the Node loader, the API helper, the missing-library error, both library
   compile modes. Proven with a small test library; no function moves.
2. **The full `Tc2_Standard`. Done.** `twincat3-standard` with all 31 declarations, and
   `standsFor`. `src/library/dialect-precedence.ts` settles its names before any
   lookup: a bundled block with the same members (`TON`, `F_TRIG`) is replaced also
   in existing archives; one with others (`SR`, `CTU`) stays in them under a name of
   its own, and passing one between such an archive and a program is an error that
   says to build the archive again.
3. **Roles. Done.** The memory checks read the role, the built-ins' from
   `BUILTIN_ROLES`, so behaviour does not change. This phase is separate
   because a lost check gives no message.
4. **Move the memory functions. Done.** `src/library/runtime-library.ts` declares
   `twincat3-memory`; the four functions are no longer in the registry. The
   feature `memory_builtins` keeps its name and loads the library. Archives do not
   record a dependency on it, so an `iec-3` program can use a library compiled
   with it.
5. **A second vendor.** A small CODESYS profile proves that a new dialect needs
   no compiler change for its functions.

Phases 1 to 4 give the benefit asked for. 5 can wait.

**TC Toolkit has to follow at phase 2:** its bundle must contain the folder
`libs/dialects/` beside the other archives. Pinning a compiler with phase 2
without it gives the error `library 'twincat3-standard', which is not found` in
every TwinCAT project. A `dialectIO` of its own needs `libraries` too.

## Tests

- Profile: inheritance of `libraries`, an unknown archive, a wrong type.
- Every phase: each moved function under `twincat3`, the default set and
  `iec-3` (refused there), through the CLI, the API and both library compiles.
- Phase 2: each block and function against the results of the vendor's library, and an
  archive built before the change used beside the new library.
- Phase 3: the existing memory tests pass unchanged, and a test library with
  other names and the same roles gets the same errors and warnings.
- Phase 4: an archive built before the change still links and gives the same
  result; `Tc2_System.MEMCPY` works with and without a loaded `Tc2_System`.
- Real projects: the same error and warning counts before and after each phase.

## Risks

- **A check is lost without a message.** The prototype shows it: the call still
  compiles, but the check is gone. Hence phase 3 comes before phase 4.
- **API callers.** Any tool that calls `compile()` breaks at phase 2 unless it
  passes the libraries. The error must say what to do.

## Decisions

Made by the user on 2026-12-26:

1. **A program without a dialect keeps the memory functions**, as today.
2. **`CTU` and `CTUD` count on past `PV`** to the end of the type, in every
   dialect, as IEC 61131-3 Table 45 (`CV < PVmax`) and TwinCAT do. Upstream
   stopped at `PV` on purpose (`602b5dde`), because CODESYS documents `PV` as the
   "[upper limit for incrementing][cds-ctu]". Done in `counter.st`.
3. **Vendor libraries are bundled with the compiler**, so the command line alone
   compiles TwinCAT code.
4. **`Tc2_Standard` is implemented in full**, see [Scope](#scope).
5. **The libraries have common names with the dialect in front**, see [Names](#names).

[tc-memcpy]: https://infosys.beckhoff.com/content/1033/tcplclib_tc2_system/31044235.html
[cds-memcpy]: https://help.plc.abb.com/Libraries/AB290/CODESYS%20-%20System/SysLibs/SysMem.library_Library/SysMemCpy.html
[br-memcpy]: https://community.br-automation.com/t/working-with-large-strings/5239
[ra-cop]: https://www.rockwellautomation.com/en-us/docs/studio-5000-logix-designer/38-01/contents-ditamap/instruction-set/array-file-misc-instructions/copy-synchronous-copy-file--cps-.html
[cds-sysmem]: https://help.plc.abb.com/Libraries/AB290/CODESYS%20-%20System/SysLibs/SysMem.library_Library/index.html
[cds-delete]: https://content.helpme-codesys.com/en/libs/Standard/3.5.22.0/String-Functions/DELETE.html
[cds-ctu]: https://content.helpme-codesys.com/en/libs/Standard/3.5.22.0/Counter/CTU.html
