# Dialect Libraries Plan

Status: **plan only** (2026-12-26). Nothing is implemented. The decisions under
[Decisions needed](#decisions-needed) are open.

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
  standard function of that name (`isStandardFunctionCall`). Phase 2 is about
  this; it is the main work.

## Which functions move

| Group | Examples | Where it goes |
|---|---|---|
| Vendor functions | `MEMCPY`, `MEMSET`, `MEMMOVE`, `MEMCMP` | vendor library, first |
| Vendor forms of standard functions | TwinCAT's `LEN(STR)`, `LEFT(STR, SIZE)`, two-input `CONCAT` | vendor library, later, after measuring |
| Vendor forms of standard blocks | `CTU.RESET`, the first call of `F_TRIG` | vendor library, last |
| IEC standard functions | `ABS`, `MAX`, `SEL`, `LIMIT`, `SHL`, the conversions | stay in the registry |
| Operators | `ADR`, `SIZEOF`, `REF`, `__NEW` | stay in the compiler |

The last two groups stay because they accept many types or a type name, and
their result type depends on the arguments. A FUNCTION declaration cannot say
that.

Instructions such as Rockwell's `COP` take variables of any type and count
elements. They can live in a dialect library only if its declaration can use
generic in-out parameters; until then they need compiler support.

## Design

### 1. The profile names its libraries

```json
{
  "id": "twincat3",
  "extends": "iec-3",
  "features": ["..."],
  "libraries": ["twincat3-system"]
}
```

- `libraries` holds archive names, not paths. `extends` inherits the list and
  adds to it.
- `ResolvedDialect` gets `libraries: string[]`, and `--print-dialect` shows it.
- An archive that cannot be found is an error that names the profile and the
  library. It is never skipped silently.
- `iec-3` names no vendor library. The default set (no dialect selected) names
  `twincat3-system`, because it has `memory_builtins` today and existing
  programs must keep compiling.

### 2. Loading

- Sources go to `libs/sources/dialects/<name>/`, built by
  `scripts/rebuild-libs.mjs` into `libs/dialects/<name>.stlib`. The subfolder
  keeps them out of the "load everything in `libs/`" rule.
- The Node layer reads the archives. `compile()` stays free of file access
  (`npm run check:purity`), so a caller that uses the API passes them, through a
  new helper `loadDialectLibraries(dialect)`.
- If `compile()` gets a dialect whose libraries were not passed, it gives an
  error that names them. Without it, every `MEMCPY` would be an unexplained
  "undeclared function".
- `--compile-lib` and `--compile-libs` load the dialect's libraries too, and
  record them as dependencies in the archive.
- `--no-default-libs` leaves dialect libraries in; they are part of the
  language. A separate `--no-dialect-libs` leaves them out.

### 3. The vendor's library name still works

TC Toolkit loads its own `Tc2_System` archive with the rest of that library's
declarations, without `MEMCPY`. Two archives of one name cannot both be loaded,
so ours is named `twincat3-system` and records what it stands for:

```json
{ "name": "twincat3-system", "standsFor": ["Tc2_System"] }
```

`Tc2_System.MEMCPY(...)` is then looked up in the loaded `Tc2_System` first and
in `twincat3-system` second. This replaces the fixed list `STANDARD_LIBRARIES`.

Order when a bare name has several declarations: the program's own, then a
library the user loaded, then the dialect library, then the IEC registry. A
dialect library gives no "ambiguous name" warning.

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
- The checks to convert are in `type-checker.ts` (`memoryBuiltinBindings` and
  its callers), `call-reads.ts` (`memcpyStore`) and `codegen.ts` (what a call
  reads and writes).
- `brsmemcpy` or `SysMemCpy` then get the same checks by declaring the role.

### 5. Existing archives

An archive built before this calls the runtime's `MEMCPY` directly. The runtime
functions stay, so it keeps working and needs no rebuild.

## Phases

Each phase is one PR and leaves every existing program compiling.

1. **Profile key and loading.** `libraries` in the profile, `ResolvedDialect`,
   the Node loader, the API helper, the missing-library error, both library
   compile modes. Proven with a small test library; no function moves.
2. **Roles.** The memory checks read the role. The built-ins get their roles
   from the registry, so behaviour does not change. This phase carries the most
   risk and is separate for that reason.
3. **Move the memory functions.** Add `twincat3-system` and `standsFor`, and
   remove the four functions from the registry. The feature `memory_builtins`
   keeps only the rule for `ADR` of a constant; its new name and what happens to
   profiles that list the old one are decided in this phase.
4. **String functions.** First measure in XAE: `LEN` and `CONCAT` past 255
   characters, two inputs or more, WSTRING. Then add TwinCAT's forms as a
   library and drop their entries from `standard-parameter-names.ts`.
5. **Standard blocks.** The same for counters, bistables and `F_TRIG`.
6. **A second vendor.** A small CODESYS or B&R profile with its own memory copy
   proves that a new dialect needs no compiler change for its functions.

Phases 1 to 3 give the benefit asked for. 4 to 6 can wait.

**TC Toolkit has to follow at phase 3:** it calls the API and must pass the
dialect libraries, and its bundle must contain them. Pinning a compiler with
phase 3 before that gives the missing-library error in every TwinCAT project.

## Tests

- Profile: inheritance of `libraries`, an unknown archive, a wrong type.
- Every phase: each moved function under `twincat3`, the default set and
  `iec-3` (refused there), through the CLI, the API and both library compiles.
- Phase 2: the existing memory tests pass unchanged, and a test library with
  other names and the same roles gets the same errors and warnings.
- Phase 3: an archive built before the change still links and gives the same
  result; `Tc2_System.MEMCPY` works with and without a loaded `Tc2_System`.
- Real projects: the same error and warning counts before and after each phase.

## Risks

- **A check is lost without a message.** The prototype shows it: the call still
  compiles, but the check is gone. Hence phase 2 comes before phase 3.
- **API callers.** Any tool that calls `compile()` breaks at phase 3 unless it
  passes the libraries. The error must say what to do.
- **String limits.** TwinCAT's `Tc2_Standard` functions work with
  [strings of up to 255 characters][tc-strings]. Copying that limit would change
  results that programs get today.

## Decisions needed

1. **What does a program without a dialect get?** Recommended: keep the memory
   functions there, as today. The alternative, IEC functions only, is cleaner
   but refuses programs that compile now.
2. **How far to go now?** Recommended: phases 1 to 3, then decide on the string
   functions from the XAE measurements.
3. **Where do vendor libraries live?** Recommended: bundled with the compiler,
   so a dialect works without an extra download. TC Toolkit could supply them
   instead, but then the command line alone could not compile TwinCAT code.

[tc-memcpy]: https://infosys.beckhoff.com/content/1033/tcplclib_tc2_system/31044235.html
[cds-memcpy]: https://help.plc.abb.com/Libraries/AB290/CODESYS%20-%20System/SysLibs/SysMem.library_Library/SysMemCpy.html
[br-memcpy]: https://community.br-automation.com/t/working-with-large-strings/5239
[ra-cop]: https://www.rockwellautomation.com/en-us/docs/studio-5000-logix-designer/38-01/contents-ditamap/instruction-set/array-file-misc-instructions/copy-synchronous-copy-file--cps-.html
[tc-strings]: https://infosys.beckhoff.com/content/1033/tc3_plc_intro/12480219659.html
