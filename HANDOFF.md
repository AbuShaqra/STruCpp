# HANDOFF — where the fork's work stands

Read this before starting work on this fork; keep it current as you work. It holds the *present* state (what is
merged, what is open, what was decided), not a changelog: replace stale entries, delete finished ones. If it
disagrees with the repository, the repository wins and this file is what needs fixing. Keep it short.

The full lists — every open item with its probe, every decision with its date — live in the TC Toolkit repository,
which consumes this compiler: [docs/fork-followups.md](https://github.com/AbuShaqra/TC_PLC_Toolkit/blob/dev/docs/fork-followups.md)
(section "S18" and earlier) and its [ROADMAP.md](https://github.com/AbuShaqra/TC_PLC_Toolkit/blob/dev/ROADMAP.md).
This file is the summary; that file is the detail.

## State (2026-12-22)

- **MOCK_FUNCTION replaces a library's FUNCTION (2026-12-27, asked by the user).** A test build gives each library function chunk a pointer
  `NAME_mock` its body calls first when set (`withFunctionMockHook`, `library-mock-hooks.ts`): text added to the compiled C++, so an archive
  need not be rebuilt. The name resolves as a call's, `MyLib.F` included (`library-namespaces.ts`); the checker notes the library and C++ name
  (`fromLibrary`). Decided: the calls inside the library's own code get the value too, as a project FUNCTION's do; the functions of the compiler
  (`LEN`, `ABS`, `MEMCPY`, a dialect's own library) are refused. No switch: the test syntax is ours, `MyLib.F` follows `library_namespaces`.
  A test's plain call of a library FUNCTION that a variable renamed in C++ (`F__LIB`) takes that name too now (`isRenamedAnyway`; g++ failed before).
  Tests: `tests/integration/mock-library-functions-e2e.test.ts`.
  Its three open points are fixed (2026-12-27, same tests): a bare `ABS(1)` or `LEN(1)`, in a source or a test, is the user library's FUNCTION also where
  `MyLib.ABS(1)` beside a variable of the name renamed it (`calledOwner`: the standard functions' library was taken as its owner); a PROGRAM's call as a value
  in a test is refused as in a source (g++ failed before); a variable named like the library does not hide `MOCK_FUNCTION MyLib.F`: only a FUNCTION is mocked.
  `lowerTestFileLibraryNamespaces` knows the program's declarations by their declared names: an own `ABS` is `ABS_` by then, and comes before a library's.
  From its review: `Tc2_System.MEMCPY(...)` beside a variable `MEMCPY` is written `::strucpp::MEMCPY` (g++ failed). Kept: a test reaches the standard `ABS`
  or `MEMCPY` beside a PROGRAM of the name, where a source is refused. A bare `LEN('abc')` where a user library has a LEN means the library's, also beside a variable LEN.
- **Seven findings after the dialect libraries (2026-12-26, asked by the user).** Fixed, with what XAE 4026 does (build only):
  a wrong argument of any library's FUNCTION is `Argument 'STR' of 'LEN' expects STRING, got INT` (`nameLibraryArguments`, `type-checker.ts`); messages never
  show `CONCAT__L` (`respellClashRenames`); `Tc2_System.MEMCPY` works beside a library's own `MEMCPY` (`clash-renames.ts`, `emittedFunctionName` in
  `codegen.ts`); a `POINTER TO ARRAY` is an address (`pointsToArray`); an untyped constant shifted by a variable goes into any integer (`untypedShifts`;
  XAE types the constant UDINT); a longer STRING given to a VAR_IN_OUT is bound, so its rest stays (`shorterStringLength`, `iec_same_storage` in
  `iec_string.hpp`; a UNION member and a shared global are copied by `iec_string_start` / `iec_with_start`); feature `assignment_expressions`
  (`src/semantic/assignment-expressions.ts`; IEC has an assignment as a statement only; `path-shapes.ts` tells a plain variable from a PROPERTY, a reference
  or a pointer by the declarations, so a store never silently moves over one of them; what it cannot tell is refused). Tests: `tests/integration/standard-library-findings-e2e.test.ts`.
  Kept differences: a **shorter** STRING given to a VAR_IN_OUT is a warning with a copy, XAE refuses it (C0418); `SHL(-1, n)` into a UDINT is refused, XAE
  takes it; `IF a := b THEN` without parentheses, `NOT (t.m := x)` and the positions listed in docs/DIALECTS.md "Assignments inside expressions" are refused,
  XAE takes them; a library compiled before keeps copying longer strings in its own calls until it is compiled again; a `TEST` body does not take
  assignment expressions. A changed value: `SHL(1, w)` stored in a 64-bit type shifts in 64 bits (2^40 for w = 40, 0 before).
  Open, older, found by its review: one UNION member given to two in-outs of a library FUNCTION_BLOCK (`fb(s := un.s, t := un.s)`) gives a wrong text (right
  for a block of the sources); `(l AND SHL(1, w)) <> 0` with a 64-bit `l` and w past 31 is FALSE, as the shift in a comparison stays 32 bits wide;
  `ud := MAX(SHL(1, w), 3)` is refused (INT to UDINT).
- **MEMCPY has TwinCAT's signature (2026-12-26):** `MEMCPY(destAddr, srcAddr, n) : UDINT`, the number of bytes copied, as `Tc2_System`
  declares it. The built-in had `DEST`/`SRC`, was a ULINT and gave the destination address, so a call with TwinCAT's names was refused
  ("missing parameter 'DEST'"). `DEST`/`SRC` are refused now, as in TwinCAT (`tests/integration/memcpy-parameters-e2e.test.ts`).
  A library that uses the result of MEMCPY as an address must be rebuilt: its archive builds without a message and gets the count.
- **Vendor functions as libraries the dialect loads (asked by the user 2026-12-26): phases 1 to 4 of 5 done.** The plan is
  [docs/DIALECT_LIBRARIES_PLAN.md](docs/DIALECT_LIBRARIES_PLAN.md): five phases. The user decided on 2026-12-26: the full
  `Tc2_Standard` (13 blocks, 18 functions, our own code) as `twincat3-standard`, the memory functions as `twincat3-memory` (names are the same in every
  dialect, its id in front); a program without a dialect keeps the memory functions. Done: the profile key `libraries`,
  `loadDialectLibraries` (`src/node/library-loader.ts`, from `-L`, `libs/dialects/` or `libs/`) in every CLI mode; `compile()` reads them through
  `dialectIO.libraries` (`nodeDialectIO` has it), else its error names them (`src/library/dialect-libraries.ts`; `tests/cli/cli-dialect-libraries.test.ts`).
  **`twincat3` loads `twincat3-standard`** (`libs/sources/dialects/twincat3-standard/`, built into `libs/dialects/`; manifest `standsFor: ["Tc2_Standard"]`).
  Its results equal the vendor library's on the same inputs: strings also for positions outside the text and at 255 characters, blocks in 20,000 random
  calls; compared as a STRING 255 long. One difference left: `DELETE` and `REPLACE` with a length of -32768 at position 0.
  `src/library/dialect-precedence.ts` settles its names against `iec-standard-fb` before any lookup: blocks with the same members are replaced, also in
  existing archives; `SR`, `RS` and the counters stay in those as `X__IEC_STANDARD_FB` or `CTU__WORD`, and passing one to new code is refused with "compile it again".
  Beside another library's `LEN` or an unlike `CTU`, ours stays as `LEN__TWINCAT3_STANDARD` for the code compiled with it; in a dialect that does not
  load the library all its names are such, so it only serves archives built with it. Open: the
  warnings for a constant position 0 or a negative length (`MID(s, 1, 0)`, `warnStringCounts` in type-checker.ts) are given
  for the built-in functions only, not for those of `twincat3-standard`; without a dialect, a library compiled with `iec_standard_fb.CTU`
  beside another library's unlike `CTU` is refused in the program ("replaces with a declaration it cannot use"), as before; a library naming `iec_standard_fb.TON`,
  compiled beside another library's `TON` without the dialect library, gives C++ that g++ rejects (older); in a group, `Tc2_Standard.TON` beside a sibling
  that declares `TON` is refused ("sibling library ... declares"); a wrong pointer argument (`LEN(q)`) gives two errors, as any FUNCTION with a STRING input.
  `word_counters`, `standard_parameter_names` and `no_first_falling_edge` stay for a profile without the library and old archives; tests of them use
  `TWINCAT_WITHOUT_LIBRARIES` (`tests/support/twincat-profile.ts`). Tests: `tests/integration/twincat3-standard-e2e.test.ts`.
  **TC Toolkit must ship `libs/dialects/` beside its other archives before it pins this**, else every TwinCAT project fails with "not found".
  The standard functions (`ABS`, `MAX`, conversions, and `LEN`, ... for the other dialects) stay built in: a declaration cannot say their generic types. Phase 3, roles: `src/semantic/memory-roles.ts` holds what a memory function writes and reads; library.json's `roles` give a library's function the
  same checks as `MEMCPY` (docs/ARCHITECTURE.md "Function roles"; `tests/library/function-roles.test.ts`). Not covered: the functions of the library being compiled
  and of its group siblings (their roles are known only once built). Open, older, found with it: a pointer sum as an `__XWORD` argument of a library's function
  (`F(p + 2, ...)`) and `THIS` as an integer argument pass the checks and g++ rejects the C++; a global whose initial value calls a library's function is created after
  those that do not, whatever their order (`g1 : INT := F(); g2 : INT := 5;`), so a store into `g2` by `F` stays.
  Phase 4: `twincat3-memory` only declares the runtime's four functions
  (`src/library/runtime-library.ts`), so it is part of the compiler and needs no file; the feature `memory_builtins` loads it (`FeatureDef.library`); archives record
  no dependency on it. New with it: `Tc2_System.MEMCPY(...)` works, a WORD count and a BYTE fill are accepted, a BOOL count is a warning,
  an enum value as the count is accepted as for any UDINT input (`tests/library/runtime-library.test.ts`). An `iec-std-functions.stlib` of an older build still lists the
  four functions; the compiler leaves them out (`withoutRuntimeFunctions`). Phase 5, a CODESYS profile, can wait.
  `docs/DIALECT_FEATURES.md` is a matrix of `iec-3`, no dialect and each profile in `dialects/`: `npm run docs:dialect` generates it, the check compares it.
  `CTU` and `CTUD` count past `PV` to the end of their type since 2026-12-26 (user's decision; TwinCAT and IEC Table 45; upstream stopped at `PV` on
  purpose, `602b5dde`: keep ours when merging upstream). A prototype showed that a
  library FUNCTION `MEMCPY` with an `{external}` body already replaces the built-in, but the special memory checks do not run for it.
- **ABSTRACT members passed on, and a library whose base is not loaded (2026-12-26).** An ABSTRACT block that inherits an ABSTRACT
  member and implements an interface declaring it again gets a pure override (`emitInheritedInterfaceOverrides`, `codegen.ts`), not a
  call of the base's, which has no body (`tests/integration/abstract-members-passed-on-e2e.test.ts`). A source block that extends a
  loaded library's block whose own base is in a library that is not loaded gets one error naming both (`reportUnloadedBase`,
  `analyzer.ts`) in place of "does not provide" and "no method/property exists in parent"
  (`tests/library/library-of-an-unloaded-base.test.ts`). The walk does not go on into the sources of the run on purpose: the archive
  may have been built from another version of them. The same mixture still compiles where neither check needs the unknown members.
- **Interface members declared again, and names of two libraries (2026-12-26, branch `fix/silent-name-cases`).** Five open cases fixed:
  a PROPERTY of another type than the interface's where a derived interface declares it again (one adapter for both members,
  `withOneOverrider`, `signature-adapters.ts`); a METHOD named as the library block that has it, overridden or declared again below it, and a
  METHOD that is written as such a METHOD's C++ name (`FB_Base_`; `method-mangling.ts`, `emitInheritedInterfaceOverrides`); an ABSTRACT
  PROPERTY whose GET and SET two blocks provide; a library's FUNCTION named like a standard one, called in a group beside another library's block
  of the name (`library-shared-declarations.ts`); `ld.e` where only a later library's global `ld` has `e`: that one is taken, with a warning, in
  every load order (`ambiguous-global-members.ts`). A memory call with ADR in a global's initial value ignored its names (`MEMCPY(srcAddr := ..,
  destAddr := ..)` copied the wrong way); bound now (`resolveMemoryCalls`, `type-checker.ts`). Tests: `interface-members-again-e2e.test.ts`, `names-of-two-libraries-e2e.test.ts`.
- **Interface members provided through a base block, open (2026-12-26, not started, older than the entries above).**
  Refused although it should work: libraries LX and LA both declare FB_D and FB_Base, loaded in the order LX, LA, LC, with
     `FB_E EXTENDS LA.FB_D` in LC: "REFERENCE TO LA.FB_D cannot refer to a FB_E variable". The order LA, LX, LC works.
- **Names shared between libraries, open (recorded 2026-12-26 after #672, none started).** All rare; LA, LB, LC are libraries, LD is a
  library whose namespace `LD` is also the name `ld` of something else. "Group" is `compileLibraries` (`--compile-libs`). Order: the
  silent ones first.
  Wrong result without a message:
  1. In a group LC reads a block's internal VAR of LB (`gg.w`); one by one it is an error (`'w' is an internal variable of ...`).
  6. LC calls the standard function beside LB's FUNCTION `max` with arguments that do not fit LB's: `MAX(1, 2, 3)`. One by one, LC's C++ is
     right (`MAX(1, 2, 3)`), and the program's build turns it into `MAX__L(`: g++ stops, or for `MAX(IN1 := 1, IN2 := 2)` LB's runs. In a
     group with only LB it is refused ("Too many arguments"). Suspected: `clash-renames.ts` (not checked further).
  7. `ld.w` where LB's `ld` is a block with an internal VAR `w` and LE's `ld` a STRUCT with `w`: LE's is read, with the warning of
     `ambiguous-global-members.ts`, one by one and in a group (before #677 a group read LB's). Kept: an internal VAR is no member from outside.
  Refused although it should work:
  8. A METHOD `FB_Base_` for a library's INTERFACE in a block whose base has a METHOD `FB_Base` with as many parameters: it would override that
     one in C++. With another number both keep their names (`takesInheritedName`, `method-mangling.ts`). As one group it works.
  2. `LB.ld.red` where LB has a list `ld` and an elementary global `ld`.
  3. Two libraries of one group that both have a list `ld` (file `ld.st`), usually `Global variable list 'ld' is declared in both ...`; one
     by one it works.
  4. In a group, in some orders only: `LD.x` beside two globals `ld` where one is of an enumeration type `ld` (`'x' is not a value of
     enumeration ld`), and a call `ld()` of LB's FUNCTION beside LE's STRUCT global `ld` (`Cannot call 'ld'`).
  Not checked:
  5. A test file's own variable named like a renamed declaration (`X__LB`).
- **Decisions (user, 2026-12-22).** (a) TwinCAT only: an enumeration may be assigned, passed or used as a CASE label where
  another one is expected when its base type is no wider (checked with TwinCAT 4026.29: warning C0327, or C0032 when wider), and
  the other dialects keep the #571 refusal. Done: feature `enum_conversions` (`dialects/twincat3.json`, not in the default set; `enumFitsEnum`,
  `type-checker.ts`), which also lets `+`, AND and the like combine two enumerations, of different base types too, giving an integer. A VAR_IN_OUT and a whole ARRAY
  still need the same enumeration. (b) TwinCAT only: a leading dot (`.x`, the global namespace operator) and a doubled `;` in a
  declaration are accepted; this reverses the 2026-12-19 ruling for TwinCAT, and the other dialects keep refusing both. Done:
  features `global_scope_operator` (`frontend/global-scope-operator.ts` takes the dots out of the tokens and marks the names;
  `GlobalListResolver.dotTarget` resolves them; bounds and STRUCT defaults, folded earlier, read `globalDot` themselves), `repeated_semicolons` (`parser.ts`) and `repeated_named_args`
  (`dropRepeated`, `standard-parameter-names.ts`: a warning, the last value is passed; an error still for an input of a FUNCTION or
  METHOD, as in TwinCAT, and, stricter than TwinCAT, when the dropped argument holds a call other than a conversion or an output
  goes to two variables), all in `dialects/twincat3.json` only.
  An overridden argument is kept, marked `overridden`, until the analysis has checked it (`dropOverriddenArguments`). `GVL.Act()`
  now runs the global instance where the block has a METHOD or ACTION `Act` too (`declaresMethod`, `analyzer.ts`), in every dialect.
  (c) An integer stored into a POINTER TO stays an error in every dialect (TwinCAT takes it, at most with warning C0195). CASE
  labels after ELSE are accepted in TwinCAT only (user, 2026-12-22, replacing the earlier refusal): feature `case_else_anywhere`.
  Review fixes: an output captured into another enumeration (`f(e => b)`) stays refused (`syntheticOutputs`; the capture has no
  cast to emit); a type whose default names an enumeration comes after it (`enumerationsNamedBy`, `type-registry.ts`); labels that
  are one number in the selector's base type warn (`inSelectorBase`); an enumeration with a wider integer computes in the wider
  type (`widerThanEnum`; `100000 + EA.A1` gave -31071). Left, to fix after batch 7: two CASE labels of one enumeration value only
  warn, then g++ reports a
  duplicate case; an enumeration output captured into an INT fails g++; `OR(EA.A, EB.B)` is refused where `EA.A OR EB.B` is not.
- **Errors left in the two local-only sample projects, replayed in TwinCAT (2026-12-22; 5 and 19 errors with batch 3).** By
  ruling: `p := bytes[i]` into a POINTER TO, which TwinCAT
  takes without a message (1 in each). Real errors in the code: 12 names missing from a global list for the active define; TwinCAT
  reports them (C0004) only when the FUNCTION_BLOCK is instantiated, and that one is not, so its build stays clean (6b). Toolkit library declarations, not this
  repository: `ROUND(in := x, N := 1)` of a library (3 in each), `FB_init` arguments of a library block (1), a pointer to an ARRAY
  of STRUCT read as the STRUCT (1), a bare `PI` beside a qualified-only library list (1); listed in the tctoolkit-team HANDOFF.md.
- **Ask TwinCAT, do not guess (user, 2026-12-22):** a throwaway XAE project may be built to see what TwinCAT accepts. One
  FUNCTION_BLOCK per question, called from MAIN. A syntax or declaration error anywhere stops the type check of every body, so
  "no error" means nothing until those cases are out. `S` and `R` cannot be names there. Results of 4026.29 used below: C0xxx. 4024.79 is installed too since 2026-12-24: build a probe with
  `-TcVersion 3.1.4024.79` (32-bit shell; the `.tsproj` must name that version); its messages carry no C0xxx number.
- **User decisions (2026-12-22), TwinCAT mode only, one PR each before batch 7:** (6a) an integer stored in a POINTER TO is a
  warning, not an error (elsewhere it stays an error): done, see `integer_into_pointer`; (6b) errors in the body of a block no PROGRAM reaches are warnings, as
  TwinCAT does not compile such a block: done, see `unused_declarations`.
- **`unused_declarations` (2026-12-22, merged; TwinCAT profile only):** TwinCAT compiles only
  what a task's PROGRAM reaches, and any mention reaches (a POINTER TO, SIZEOF, a base, a local of an uncalled METHOD).
  `unusedDeclarations` (`src/semantic/unused-declarations.ts`) finds the FUNCTIONs, FUNCTION_BLOCKs, INTERFACEs, TYPEs and whole
  global lists no PROGRAM reaches, by the words written in them, so a shared name counts as a use. When a compile has errors in
  one, `withoutUnused` (`src/index.ts`) runs it again without it and those using it, and reports the errors as warnings; an unused
  declaration without errors is compiled as before. Not done: syntax errors stay errors (TwinCAT skips them). An `{attribute 'linkalways'}` counts as a use. A library compile checks everything; in a test build the `--test` files' names count as uses
  (`usedNames`). Tests: `unused-declarations.test.ts`, `cli-unused-declarations.test.ts`.
- **`integer_into_pointer` (2026-12-22, merged; TwinCAT profile only):** follows XAE
  4026.29, asked for 73 forms: 8- and 16-bit integers and integer constants of any width are taken (`integerMayPoint`,
  `type-checker.ts`), with a warning by the user's ruling (TwinCAT warns, C0195, only for signed ones); 64-bit ones without one, now
  also as inputs; 32-bit variables (DINT, UDINT, DWORD) and address differences stay errors, as TwinCAT gives C0032 for them.
  Every accepted integer is marked (`integerAddress`) and emitted through `selected_address`. Tests: `integer-into-pointer-e2e.test.ts`.
- **Open in the toolkit, not here:** re-pin its compiler, turn `qualified_only_attribute` on in its profile and recompile the local-only samples.
  Not reproduced, source needed: a `UINT128` UNION and a BIT-field STRUCT initialiser that fail g++.
- **Library group compile time (2026-12-22, merged):** 76 real libraries (1.5 M characters)
  compile in 4.7 s, before 40.5 s, with byte-identical archives. A unit's TYPE or FUNCTION_BLOCK is looked up with `typeNamed` /
  `blockNamed` (`frontend/declaration-index.ts`), not `ast.types.find`: code that renames one in place must call
  `declarationsRenamed()` (`pou-naming.ts` and `library-shared-declarations.ts` do). A scope over the globals is a `nestedScope`,
  not a copy of them. `--check --compile-libs <manifest>` (`checkLibraries`) analyses a group without C++ or archives, 3.2 s for
  the same libraries. Kept on purpose: the second full compile when a name collides with the runtime's (`runtimeCollidingNames`);
  analysis is two thirds of a compile, so replacing the first one saves little.
- **Identical declarations of several libraries (2026-12-22, merged):** TYPEs and
  INTERFACEs written alike in several libraries are one type, as TwinCAT treats its system types (XAE 4026.29: assignment, FB
  input, ADR and REF= between two libraries' copies). `library-merged-declarations.ts` finds them (`identicalDeclarations` for a
  group, `mergeWithDependencies` for `--compile-lib` against archives with sources); the copy is left out of the C++ and
  re-exported (manifest `reexportedFrom`, owner added to `dependencies`, a chunk copy `copyOf` for a program without the owner;
  `withReexportsResolved`, `library-base.ts`, leaves one declaration of each when archives are loaded). Different ones print as `LA.T` / `LB.T`; a bare name a
  group library does not declare is the first sibling's, with a warning when they differ (`siblingBareNameWarnings`); a library
  keeps its own declaration beside a dependency's emitted as `NAME__L`. A METHOD result, VAR_INPUT or PROPERTY type may be an
  alias of the interface's (TwinCAT: C0539 only behind REFERENCE TO or for another base type): `alignSignatureAliases` gives the
  block the interface's C++ spelling; an error where two compiled interfaces spell one member differently. By-reference
  parameters stay exact (not asked of TwinCAT). Never merged: FUNCTION_BLOCKs, and a type whose bounds name its library's own
  constant. Each name in a declaration is compared by what it reaches from its library (own, enumeration member, loaded archive:
  `OutsideNames`); one that cannot be resolved keeps the declarations apart. A bare name goes to a loaded archive or a standard
  function before a sibling (`namedElsewhere`, `index.ts`). An owner that declares it differently now is an error naming the
  library to recompile (`staleReexports`). A METHOD override takes the spelling a library base's archive records. Tests:
  `merged-library-declarations-e2e.test.ts`, `merged-library-names-e2e.test.ts`.
- **Accepted ST that gave invalid C++ (2026-12-22, merged):** a call of a constant, variable
  or type in a TYPE's or STRUCT field's default is refused (`refuseCallee`, `analyzer.ts`), a call of a type everywhere; a UNION
  takes aliases of STRING and WSTRING, alone or as ARRAY elements (`union_alias_string_traits`, `iec_union.hpp`); an INTERFACE
  listed twice in one IMPLEMENTS or EXTENDS is one base (`distinctNames`, `codegen.ts`; reached by two routes it already built);
  a TYPE whose `IEC_<name>` the runtime declares (`ENUM`, `RAW`, `SUBRANGE`) is emitted as `NAME_`, `NAME__L` in a library
  (`RUNTIME_WRAPPER_TYPE_NAMES`, re-derived with g++ in `global-naming.test.ts`); a PROPERTY in an initial value calls its SET
  (`propertyName`, `struct-init-codegen.ts`) and is checked (`checkInitializedProperty`): no SET, a METHOD or another type is an
  error, as in TwinCAT. Where a value names a PROPERTY the array
  element or nested block is initialized where it stands (`iec_init_at`, `arrayInPlace`), so an address its SET keeps stays valid;
  `call-reads.ts` counts that SET when ordering globals. Tests: `accepted-st-builds-e2e.test.ts`, `property-initializer-e2e.test.ts`.
- **`qualified_only_attribute` own names (2026-12-22, `fix/qualified-only-own-names`, merged):** a qualified-only enumeration
  takes its bare default (`TYPE E : (Idle, Run) := Run;`; `qualifyOwnDefault`, `qualified-only.ts`). A list's declarations name
  its own variables bare: `markOwnNames` (`global-lists.ts`) sets `ownList` on those nodes and leaves the text alone;
  `array-bounds.ts`, `struct-defaults.ts` and `GlobalListResolver` read the mark before the bare namespace. Do not rewrite the
  names to `LIST.name` text instead: that was tried, and a program, TYPE or global named like the list then caught them, and a
  bare enumeration value silently read the list's variable of that name. `settleOwnNames` drops the mark where the
  target is an enumeration with that value: once on the written types, before constants are folded, and once in the analyzer
  (`settleOwnListNames`: call, METHOD and FB_init arguments). Where the first pass cannot resolve the target type, a name that
  is also an enumeration value is that value, so a folded constant and the stored one cannot differ. Elsewhere the list's
  variable hides an enumeration value of its name, as a local does (`v : INT := Run`). Qualified-only variables no longer make a plain global of the same name
  ambiguous, for bare uses and VAR_EXTERNAL; a direct call of the internal name (`GVL__FB();`) is `Undeclared function`.
  Local-only samples with the feature on: 219 → 107 and 504 → 142 errors, none left from this feature. Known limits: the
  attribute marks only the VAR_GLOBAL block after it, so a second block of the same list stays bare-visible; a repeat count
  written as a constant (`[N(7)]`) is refused.
- **Pointer results of METHODs and PROPERTYs (2026-12-22, `fix/pointer-results-and-windows-paths`, merged):** #572 refused
  `t := h.GetP()` and `t := h.P` with a POINTER TO result as an integer store. `memberResultType`/`yieldsAddress` now read the
  declared result of a METHOD (own, inherited, interface, library) and PROPERTY, for the uses F6 lists; a REF_TO result still
  does not fit a POINTER TO, nor the reverse. `pointer-zero-null-e2e` was out of date and `pointer-layout-e2e` read CRLF
  output as different; `pointer-byte-arithmetic-e2e` needs `-lasan`, which WinLibs g++ lacks (3 failures there). Same branch: `build-utils.ts` uses `fileURLToPath`, so
  `dist/node/cli.js` finds the bundled libraries and the runtime on Windows.
- **Work order (user, 2026-12-22):** go through the open batches without waiting for input, one PR each, squash-merged into
  `development`, then the next. New findings go to the end of the list and are done after the original batches.
- **Open, low:** (F16) a dot before a CONFIGURATION global is refused even with a VAR_EXTERNAL (no such globals in TwinCAT).
- **Library STRUCTs and INTERFACEs (batch 5b, PR #583).** A library exports a STRUCT
  with BIT members (`fields[].bit`; `bitStructDefinition` and `bitInitStruct` read library STRUCTs too). A UNION stores a library
  STRUCT: the unit declaring the UNION emits its helpers (`libraryUnionHelperLines`, `union-codegen.ts`, each member typed by
  `decltype`, one include guard per STRUCT because several archives may carry them, the declaring library's own included).
  An archive with a BIT member is `formatVersion` 4, which older compilers refuse. A STRUCT renamed beside another library's of its
  name has its BIT runs and UNION helpers renamed with it (`cppNamesOf`, `clash-renames.ts`). A library INTERFACE reached by more than one
  path becomes a virtual base in the emitted copy of the library's classes (`withSharedBases`, `codegen.ts`). Tests:
  `library-struct-interface-e2e.test.ts`.
- **Found while fixing batch 5, after batch 7:** (F21, F22, F28 to F30) see "Names declared twice" below; (F23, F24, F55) see "Differing signatures" below.
- **Found by the review of batch 5b, all older than it, after batch 7:** (F37) fixed on `fix/findings-pointers`: a METHOD or PROPERTY a block inherits
  from a library's block counts for an INTERFACE it implements (`emitInheritedInterfaceOverrides`, `validateImplementedProperties`); a
  library METHOD's parameters are not compared with the interface's; (F38) F21 also stops passing a library's TYPE of a runtime name to its
  own FUNCTION; (F43, done) see "Test files" below.
- **Fixed ahead of batch 7 (PR #587):** a library alias's structured default is recorded as
  ST text (`structuredDefaultText`, `library-compiler.ts`); a call's effects count PROPERTY accessors, `FB_init` and members' initial
  values (`creationEffects`, `codegen.ts`); a pointer result is judged as a pointer variable (`checkPointerValueStore`), an error for
  a REAL, TIME or STRING target, which C++ cannot convert to; every VAR_OUTPUT of a FUNCTION or METHOD starts each call at its initial
  value or default (`emitOutputStartValues`), except an FB instance and an `ARRAY[*]`. That an output without an initial value is reset too
  follows IEC 61131-3; TwinCAT was not run. A WSTRING goes into one of another length wherever a STRING does (converting constructors of
  `IECWStringVar`), and the runtime's `WLEN`, `WMID`, ... are gone: they were chosen over a library's FUNCTION of the name for a
  computed WSTRING, `WMID` with length and position swapped; without that library the call is `Undeclared function`. An output's target
  that is no variable (`checkOutputTarget`) and a call of a FUNCTION_BLOCK's type are errors.
- **Changed after the review of that branch (2026-12-23):** an output is a variable of its own in the called code and is copied to the
  caller's on return (`emitLocalsAndOutputs`, `strucpp::on_return`), because a caller may bind a global, member or in/out the body
  also reads; a library's recorded default keeps its parentheses, follows constants of constants, STRUCT constants, `LA.K` and a
  dependency's enumeration; a global's initial value whose call omits an output has its own scope; STRING/WSTRING variables convert to
  alias types of another length; a pointer goes into aliases and subranges of integers and is refused for an enumeration; setters run by
  an output capture, an alias's default or an alias-typed instance count as effects. The runtime keeps the former `WLEN`, `WMID`, ...
  in `strucpp::legacy`, called only by the code of older archives (`withLegacyCalls`).
- **Rule (user, 2026-12-23, #578):** every TwinCAT behaviour that differs from IEC 61131-3 gets its own feature switch (`CLAUDE.md`,
  "Dialect feature registry").
- **TwinCAT type rules (PR #592):** `ADR()` of a constant needs the new feature
  `constant_addresses` (TwinCAT profile only, not under `--strict`). With `enum_conversions` an in/out takes a variable of another
  enumeration of its base type, by copy (`inOutEnum`). An integer stored in an enumeration warns as a store into its base type does
  (`warnIntegerIntoEnum`). A REAL or BOOL in a POINTER TO is refused in every dialect, also beside an address in SEL and MUX
  (`refuseSelectedNonAddress`); with `integer_into_pointer` expressions of literals are taken and a named 32-bit constant in an
  operation is not (`pointsAsConstant`). Tests: `twincat-type-rules-e2e.test.ts`.
- **Kept different from TwinCAT, which refuses them (C0032, C0216, C0066):** a narrowing store, a literal too wide for its target and two
  equal CASE labels are warnings here in every dialect; an enumeration without a base type becomes DINT when a value needs it; a
  pointer compares with a DINT; `p := KI + 70000` with an INT constant is taken with the warning.
- **Targets of outputs and in/outs (PR #591):** `F(o => fb.GetP()^)`, `F(fb.GetS()^.a)`
  bind the variable a returned pointer points to (`bindResultTarget`, `type-checker.ts`), with `call_result_access`; one of another
  type, a bit or a UNION member there is refused. The index of a UNION member given to an in/out is evaluated once, and a
  UNION's STRING(8) takes a STRING(3) output. FB_init runs for instances declared through an alias of an ARRAY (`storedInstance`);
  `FB_X.M()` on a block's type is refused in every dialect (`checkBlockTypeCall`). Tests:
  `output-and-inout-targets-e2e.test.ts`.
- **Pointer values in expressions (PR #588):** SEL and MUX take a METHOD's or PROPERTY's pointer
  (`selectionAccessType`), and with `integer_into_pointer` an integer beside a POINTER TO, by the width rule of a store
  (`selectsAsAddress`; `mux_address` in `iec_std_lib.hpp`). A pointer is compared with an integer variable as a 64-bit value on either
  side (`markAddressComparison`), with a constant by `IEC_Ptr`'s operators. A pointer declared through any number of aliases counts in
  comparisons and conversions (`isPointerResult`). Tests: `pointer-values-in-expressions-e2e.test.ts`.
- **UNIONs (PR #588):** an initial value may name several members, stored in the order written, so
  the last one wins; TwinCAT does the same (XAE 4026.29: the boot file of a build-only probe stores both constants at one address in
  that order). RETAIN of a UNION is saved as the bytes of its storage, BYTE entries of the retain table (`addUnionBytes`,
  `debug-table-gen.ts`; `union_byte` in `iec_union.hpp` asserts the size); one holding a POINTER TO or REF_TO is refused. A default below a
  UNION member finds BIT members (`bitInitStruct`), and a REFERENCE TO named by an alias is refused in a UNION as an inline one is.
  Tests: `retained-union-e2e.test.ts`, `union-init-e2e.test.ts`.
- **Differing signatures (F23, F24, F55; PR #598):** by the feature `differing_signatures`
  (TwinCAT profile only) a PROPERTY's type and an inherited METHOD's inputs may differ from the INTERFACE's where values convert
  (`mayDiffer`, `checkRedeclaredResults`, `analyzer.ts`). C++: a class `<block>__<interface>` between the two overrides the interface's member
  and converts (`signature-adapters.ts`, `emitSignatureAdapters`); a name with more than one result type gets a defaulted `own_type<T>`
  parameter, in the emitted copy of a library's classes too (`withOwnTypes`). OVERRIDE is compared through aliases with `differing_signatures`, not under `iec-3`. Left: an
  inherited METHOD with another number of parameters or other outputs, which TwinCAT accepts, stays refused; a member redeclared with
  another result type hides the base's instead of overriding it, with a warning. Tests: `differing-signatures-e2e.test.ts`.
- **Library defaults and pointer results (F63 to F72, PR #594):** a library TYPE's default is
  written to the manifest with its constants' values, each by its declared type (`KA[1]`, `KS.a`, `LA.K * 2`, `KR / 2` of a REAL;
  `src/library/constant-values.ts`), `NOT 16#0F` as its value in the element's type; one that cannot be written gives a warning, where it
  read 0 without a message. A FINAL method or block is recorded in the archive (`isFinal`) and checked by the analyzer with or without
  OVERRIDE; the C++ no longer says `final` for a method, since a derived block forwards an INTERFACE's method to it. An archive built before
  this keeps `final` in its C++, and such a forward still fails g++. A call in a STRUCT value or an FB_init argument declares the variables of
  its omitted outputs itself (`withOwnOutputTemps`, `fbInitCallLines`). A library's alias, subrange or enumeration is the target type of a
  pointer store (`storeTargetTypeName`). Tests: `library-default-values-e2e.test.ts`.
- **Names (PR #593):** `.FN()`, `.A1` and `.E_A.A1` reach past a local of the name, an enumeration value
  as its typed literal (`dotTarget`, `global-lists.ts`), and `STRING(.K)` is read, all with `global_scope_operator`; a dot before a value of two
  enumerations or a FUNCTION hidden by a block instance stays an error. A member given twice in an initial value keeps the last value
  (`dropRepeatedElement`, `repeated_named_args`), except where an earlier one calls something. A TYPE, FUNCTION_BLOCK or INTERFACE named as an
  elementary type or as another one is an error in every dialect (`checkTypeNames`, `project-model.ts`), not asked after a syntax
  error. `enumInBody` qualifies an enumeration a variable hides in C++. Tests: `names-and-elements-e2e.test.ts`.
- **A library's values in a program (PR #589):** a global whose initial value calls a library
  FUNCTION is set after the library's code is declared (`usesLateLibraryCode`, `codegen.ts`); such a call in a STRUCT field's default is
  refused as the program's own is; `=` and `<>` compare library STRUCTs field by field (`comparedFieldsOf`); a UNION member goes to a
  library FUNCTION's in-out or output by copy. Tests: `library-values-in-programs-e2e.test.ts`.
- **Outputs and start addresses (same branch):** a call's output may be captured into a variable of another type when one of the two is
  an enumeration (`captureEnum`, `enumCapture` in `ast.ts`), another enumeration only with `enum_conversions`. An integer literal is an
  initial value of a POINTER TO (`startsAtInteger`) also in a STRUCT or global, and of a pointer input of FB_init; named constants stay
  refused, as in TwinCAT. Tests: `enum-output-captures-e2e.test.ts`.
- **New findings from TwinCAT, after batch 7:** (F11)
  is done on PR #597: `BIT` as a FUNCTION_BLOCK's VAR, VAR_INPUT, VAR_OUTPUT and as a METHOD's or
  PROPERTY's result, by the feature `bit_variables` (TwinCAT profile only; `lowerBitType`, `bit-type.ts`; tests `bit-variables-e2e.test.ts`),
  stored as a BOOL. TwinCAT refuses it in a GVL, a PROGRAM or a FUNCTION (C0203), VAR_IN_OUT, VAR_TEMP, VAR_STAT (C0204), as ARRAY element
  (C0206), POINTER (C0205) or REFERENCE target (C0272). For F5
  (`{attribute 'strict'}`): storing an integer or another enumeration in it is C0358, arithmetic C0359; reading it is fine, and so
  are the literals 0 and 1 where they are values of it, comparisons and CASE labels.
- **Enumerations as in TwinCAT (PR #595):** two features, on in `dialects/twincat3.json` only.
  `strict_enumerations` (`{attribute 'strict'}`: `refuseStrictEnumStore`, `refuseStrictEnumArithmetic`, `type-checker.ts`) and
  `enum_as_number` (integer CASE labels of an enumeration and the reverse, an enumeration as FOR control variable, stored in a REAL, and
  in the numeric standard functions, whose arguments are wrapped in `TO_<base>`: `enumArgumentsAsNumbers`). Checked against 137 statements
  of a TwinCAT probe; still accepted here and refused there: `e := DINT#5`, `e := ES#S1`, `by := e` (an INT enumeration into a BYTE) and
  `x : INT := S1 + 1` of a strict one. Tests: `enumeration-numbers-e2e.test.ts`.
- **In/outs and names after the second review (PR #596):** an in/out passed by copy, and a called instance
  `fi[Nx()](...)`, read their index once (`changingIndices`, `holdIndices`, `copiedInOut`, `codegen.ts`). The in/outs of an instance in an
  array or behind a pointer and of `SUPER^.M(...)` are checked and copied as a plain instance's (`callInputs`). A returned pointer's target
  is bound to a library callee's in/out too, and to a parameter that differs only by an alias (`differOnlyInAliases`); a BIT there is refused
  for a FUNCTION or METHOD and stored for a block's output (`callResultBitStore`). An integer variable goes to an enumeration in/out by copy
  (`integerEnumBase`). An enumeration value cannot be assigned, addressed or selected from (`refuseEnumValueAsVariable`), in every dialect.
  A FUNCTION's own result has its declared type in an expression. `STRING(.K)` takes the global beside a local `K` (the name keeps its
  dot in `maxLength`). The legacy WSTRING calls of an older archive are decided by its own library and dependencies (`withLegacyCalls`).
  A TYPE named CHAR or WCHAR is renamed in C++ (`wrapperNameIsTaken`). Tests: `copied-in-outs-e2e.test.ts`.
- **Left by that review, refused on purpose (2026-12-23):** (F73) `.FU()` in a block that has a METHOD `FU`; TwinCAT calls the FUNCTION.
  About 20 lookups by name would have to tell the two apart, and renaming one of them avoids it.
- **After the third review (PR #603):** the right operand of AND_THEN and OR_ELSE no longer runs when the
  left one decides and both touch the same variable (`sequencedBinaries`), and an in/out passed by copy there, or beside a call changing its
  index, is copied where it is called (`globalInOutCallWraps`). A FOR over an enumeration takes any integer start, counts in a FUNCTION's own
  result, and ends when it counts down in an unsigned base. Names of enumerations renamed in C++ are renamed in FOR and in in/out copies
  (`pou-naming.ts`). An output declared by an alias of a pointer is captured into an LWORD or PVOID. Initial values and defaults of a STRUCT,
  ARRAY or TYPE compute typed constants as a body does (`typeInitializerValues`; `computeType`, `type-codegen.ts`: `NOT KB` and `KI * KI` were
  wrong), and a library's TYPE default naming an enumeration value is stored as its number (`enumNumber`, `constant-values.ts`). A getter
  stores into members of its own value. `METHOD OVERRIDE` in a block extending a library's block is checked against the library's METHOD.
  Tests: `enum-loops-and-guarded-copies`, `typed-type-defaults`, `struct-default-arithmetic`, `own-value-members`,
  `result-members-named-as-types`, `arrays-named-as-element-type`, `own-enumeration-result-loop`, `override-library-method` (`-e2e.test.ts`).
- **Left by the third review:** a returned STRUCT's member as VAR_IN_OUT of a FUNCTION is refused here and by XAE (C0041, Probe81). F87 (duplicate CASE labels through enumeration values not reported) is closed: XAE
  reports no duplicate CASE label at all.
- **After the fourth review (PR #606):** a call that changes a VAR_STAT counts as changing a global, so
  `F(Nx(), Nx())` runs in the order written (`walkBodyEffects`, `codegen.ts`); the initial value of a VAR_STAT may name the block's own and
  inherited VAR CONSTANTs and later VAR_STAT CONSTANTs (`valuesAfterTheirReads`, `initial-value-order.ts`), and `THIS`, an inherited
  variable or `ADR()` of one of an instance is refused; the debug table ends at a VAR_STAT of the block's own type, and a RETAIN instance
  does not retain VAR_STATs (archives: `static`). BIT: a PROPERTY whose accessors declare variables, an alias of BIT from a library, and
  its default as a result (archives: `bit`). A block extending one with adapters may implement an interface extending the base's
  (`settled`, `signature-adapters.ts`). A METHOD redeclared with other parameters has a warning. `f.Q^.p := ADR(j)` through a PROPERTY,
  `f.G()^.p - p` (`pointerTerm`) and `THIS^.G()^.k := 1` work. A store into an inherited subrange variable was not range-checked, and
  binding a reference to an inherited variable of an alias failed g++ (`declaredStoreType` now looks inherited members up). A METHOD
  returning an alias of BOOL is a condition. A TEST body reaches a PROPERTY through an INTERFACE variable (`initFromAST`). Tests: `static-variable-values.test.ts`; `static-variable-effects`, `bit-results`,
  `interface-adapters-inherited`, `pointers-behind-properties` (`-e2e.test.ts`); `cli-test-interface-properties.test.ts`.
- **After the fifth review (PR #607):** an initial value reading a later variable is built in the
  variable itself (`emitLateInitialValues`, `codegen.ts`), so an instance keeps its pointers into itself and a constant works; it counts
  what it reads through `f.M()`, `p^`, a REFERENCE TO, `ADR(y)` in a call and the block's own METHODs (`namesRead`, `readsOf`,
  `initial-value-order.ts`), and the variables of a cycle start at their TYPE's default. A PROGRAM dropped pointer initial values other
  than `ADR()` (`projectVarInitializer`). `f.MP()`, sums in lists and aliases of POINTER TO ARRAY are pointer initial values;
  `u : ULINT := p + 2` works. An archive records an alias of several pointer levels (`referenceShape`), and a `^` on one of an older
  archive is no longer refused. A METHOD input default `ADR(member)` passes the member itself (`byReference`, `lower-input-defaults.ts`).
  Enumeration values are numbers in a library TYPE's default in parentheses, SEL, MUX, MAX, MIN, LIMIT and ABS, in ARRAY defaults, and as
  initial values of integer aliases and subranges. A member hides an enumeration value or global of its name in a structured initial value.
  Tests: `initial-value-forms.test.ts`; `initial-values-in-place`, `pointer-initial-value-forms` (`-e2e.test.ts`).
- **Widths of values (PR #612), as TwinCAT's machine code computes them (probes 44 and 48):** (F95) a STRUCT
  default `KD + KD` into a LINT wraps at 32 bits as in a body (a folded constant keeps its type, `untypedIntegerConstant`); (F97) `LIMIT` of
  integers has a type, so `LIMIT(0, k, 200) + m` is computed in 32 bits; (F98) enumeration arithmetic is cut to its base type only where it is
  stored in it (`enumWide`, `keepEnumArithmeticWide`); (F96) an array access whose indices change each other's variables computes them from left to
  right, INTs too (`indicesMeet`, `sequencedAccesses`), with the copy of an in/out around each call. NOT of a signed number is unsigned in its
  width: new switch `unsigned_not`, TwinCAT only (the default keeps the sign, `iec-3` refuses it). `NULL + 1` is an ULINT (`settleNullOperand`).
  SIZEOF of a REFERENCE TO, a returned one too, is the size of its target (probes 49 and 50; `iec_size_of_type`).
  From the review, measured in probes 51 to 53: `X_TO_Y(v)` takes `v` as an X first (`INT_TO_DINT` of the UINT 65528 is -8); a sum of 8- or
  16-bit enumerations is cut by a conversion only, not by MAX, LIMIT, SHL or AND/OR; `NOT i = -8` is FALSE and `CASE NOT i OF -8` no match for an
  INT, both match for a DINT; `ABS` of an unsigned difference is that difference in TwinCAT (switch `unsigned_abs`).
  (F139) the indices of an element given to a VAR_IN_OUT, ADR or an FB's input run in order (`orderedElements`), but for a shared CONFIGURATION
  global. A second review: an element of an ARRAY a PROPERTY returns by value is read as a value (`passesPropertyValue`; a reference dangled at -O2
  only), an in/out passed by copy computes its indices once, NOT keeps its sign in a subrange (`keepNotSigned`), X_TO_Y goes through aliases, a
  selection of sums of one enumeration is a number. (F140, speed, branch `perf/lookups-by-name`, merged) names are looked up through
  `declaration-index.ts` (`declarationNamed`, `declarationsNamed`), no longer by `list.find`; who renames a declaration in place calls `declarationsRenamed()`. 4000 METHODs compile in 1.9 s (12.1), 4000 FUNCTIONs in
  Second part, branch `perf/remaining-scans`, merged: PROPERTY types, METHOD names of a class, overrides and the order of blocks no longer compare every pair, and `__POUNAME` reads a file's tokens only when used. 8000 PROPERTYs' uses 3.5 s (7.3), 24000 blocks 17 s (23).
  Third part, branch `perf/real-project-scans`, merged, found by profiling the check of a real project (292 objects with its libraries: 24 s, was 39 s, the same messages). A name two global lists declare with two types counted as one variable declared twice (`variablesDeclaredTwice`), which analysed the whole program a second time and dropped the type errors at uses qualified by the list (`i := GB.V`, a STRING); lists are now their own scopes with `named_global_lists` (test `same-name-in-two-global-lists`). Enumeration values, INTERFACEs, UNIONs and the FB_init stores are looked up by name; `Scope.revision` changes with what a type name finds. What is left is spread over about 60 passes that each walk the tree and the parser; no single place stands out.
  1.7 s (6.6), 400 blocks in chains of 20 bases in 0.5 s (4.9), 4000 TYPEs in 0.6 s (3.5); time now grows with the size. The parser skips chevrotain's grammar checks (0.1 s a start); `grammar-validation.test.ts` runs them.
  Left: a chain of about 1000 METHODs each calling the next overflows the stack (`callEffects`); an import takes 1 s, half of it chevrotain's own start.
  Tests: `value-widths-e2e.test.ts`. On Windows a compiled test program may end with 2304 after printing the right values: the `timeout` wrapper
  under load (`test-helpers.ts`), another program each time; rerun it alone.
- **Values of calculations (PR #616), measured in Probe55, 56, 59, 64, 66, 68, 69, 72 and 73:** (F145) a calculation inside a conversion
  is cut first: `X_TO_Y` to X, `TO_Y` to the operands' own type, for integer, bit string and TIME targets, not for BOOL, REAL and STRING
  (`calculationType`, `codegen.ts`, with `calculation-type.ts`: a literal takes the other operand's type when it fits; every mode, no switch: the argument of `INT_TO_DINT` is an INT in the standard too). (F146) a signed and an
  unsigned value of 32 or 64 bits are compared in that width: new switch `same_width_comparison`, TwinCAT only; the default compares by value,
  `iec-3` refuses the mix; both others warn. A CASE range over a NOT of 8 or 16 bits never matches, as in TwinCAT. (F88) a STRUCT default reads
  `KS.a`, `KS.m[1]` and `KA[2]` of constants (`constant-lookup.ts`, shared with the library compiler). (F147) `K1 : DINT := K1` in a STRUCT is
  the global K1; without one it is refused. (F150) `S=` and `R=` take BOOLs on both sides (or a literal 0/1). (F163) `x := p`, `p := x` of a STRUCT,
  ARRAY or block and a POINTER TO or REF_TO it are refused with a hint (`refusePointerForValue`), before g++ refused them.
  An array or an interface into a PVOID, a pointer to an interface or a STRING against its value (Probe73: C0032), a pointer as an initial value, an
  argument or an in/out are refused too, and a FUNCTION's name without its call everywhere but in `ADR(F)` (`refuseFunctionName`, `analyzer.ts`).
  A STRUCT default compares signed and unsigned constants as a statement does (`mixedSignComparisonCpp`, `codegen-utils.ts`). A FOR loop compares its variable with its end as the operators do (`setForComparison`, `mixedSignBound`), counts
  an unsigned variable down for a negative step (it never ran before; `TO 0 BY -1` is endless, as on the PLC), tests the sign of a variable step in each
  iteration, and takes an alias, a subrange, an enumeration (counted in its base type), an in/out, a VAR_INST or a variable named as its type.
  Measured, no change needed: `ud > -3000000000` is compared as ULINT, and `ARRAY[0..TO_DINT(KB + 100)]` with a USINT 200 has 301 elements.
  Closed after probes: (F94) TwinCAT refuses a PROPERTY typed as a subrange where the INTERFACE has the base type too (C0089, C0539);
  (F131) `E_M.mb` reads the PROPERTY. Open, low: `CASE NOT e OF -8` of an enumeration matches, not in TwinCAT; `MAX(d, ud)`, `MIN` and `GT(d, ud)`
  of mixed signs go by value, TwinCAT's MAX compares signed. (F179, closed) `ps := pps` of a POINTER TO
  POINTER TO is stored without a message, as in TwinCAT (Probe81). (F180, done) see "Test files" below. (F181, left on purpose) TwinCAT evaluates
  a computed step (`BY F()`) three times per iteration (Probe72), here twice; it matters only for a step with side effects.
  Tests: `loop-variables-and-pointer-arguments-e2e`, `calculation-values-e2e`, `mixed-sign-loops-e2e`, `struct-default-constants-e2e`.
- **Forms of a third project (PR #608), each checked in a TwinCAT probe build:** INTERNAL METHODs and
  PROPERTYs are PUBLIC in the project and not reachable for a library's consumer (`internal`, `ast-builder.ts`; `manifestVisibility`,
  `library-compiler.ts`); accessors declare VAR_INST (`var_inst`), VAR_INPUT and VAR_OUTPUT, the last two as locals (new switch
  `accessor_parameters`, TwinCAT only, `lower-accessor-locals.ts`); init arguments without names, `FB(1, 2)` (`fb_init`, `namePositionalInitArguments`, `fb-init.ts`);
  `__QUERYINTERFACE` and `__QUERYPOINTER` of an instance, a REFERENCE TO an interface, a PROPERTY or a call result, and
  `__ISVALIDREF` of the last two (`queryAccessType`, `queryInstanceBlock`, `type-checker.ts`; `query_source`, `iec_pointer.hpp`); a PVOID
  passed to a POINTER TO input; ON and WITH as enumeration values and names (`contextual_keyword_names`); an ACTION redeclared in a
  derived block (new switch `action_override`, TwinCAT only, `lower-actions.ts`; that TwinCAT dispatches it like a METHOD is an
  assumption: a build cannot show it and its documentation does not say); `P.M()` through the block's own REFERENCE TO PROPERTY `P`, also one
  with the name of its block type (`ownPropertyReceiver`); a METHOD input with the name of an INTERFACE METHOD failed g++. Tests:
  `twincat-project-forms.test.ts`, `twincat-project-forms-e2e.test.ts`.
- **Declaration keywords as names (PR #609):** PROGRAM, CONFIGURATION, RESOURCE, TYPE, INTERFACE, METHOD,
  PROPERTY and NON_RETAIN are names where no declaration can start (`keywordsAsNames`, `keyword-names.ts`, a pass over the tokens before the
  parser; `nameByPosition`, `keywords.ts`), gated by `contextual_keyword_names`. A bare NULL is the null reference
  except in a POU that declares a variable NULL; the header undefines the C++ macro where a name needs it. Tests: `declaration-keyword-names.test.ts`,
  `keyword-names-e2e.test.ts`.
- **Review of the third project's forms (F119 to F121, PR #610):** (F119) a library TYPE under its bare and its
  qualified name is one type in METHOD signatures and results (`signatureKey`, `libraryTypeKey`, `analyzer.ts`), and a member stored in a
  METHOD's library STRUCT result is typed (`resultVariableType`). (F120) `Cfg(i := 4)`, `THIS^.Cfg(...)` and `a.b[1].Cfg(...)` call the block a
  PROPERTY of type REFERENCE TO refers to: a VAR_TEMP is bound to it first (`lower-property-calls.ts`); the instance may be in a global list, a PROGRAM,
  a STRUCT, an ARRAY, behind a pointer, an interface or an alias, of the sources or a library. A member a library STRUCT does not have is refused
  (`isClosedStruct`); before, g++ failed. Before, g++ failed, or with an
  enumeration of the PROPERTY's name nothing was called. TwinCAT accepts all of them (Probe39). A PROPERTY goes before any TYPE or block of
  its name, and a STRUCT variable's member before the value of an enumeration of the variable's name (`variableHasMember`). (F121) NULL is a
  64-bit zero: stored in LWORD, LINT, ULINT, REAL, LREAL or a pointer, compared with any integer, refused elsewhere (`settleNull`; TwinCAT
  C0032); as a number it needs the switch `null_as_number`, on in `dialects/twincat3.json`, off under `iec-3`. An enumeration value or global of the
  sources, or an inherited variable, named Null hides it (`null-names.ts`), as in TwinCAT (Probe36); a library's value is taken only where its
  enumeration is needed (not probed). An enumeration's number goes into a POINTER TO, an argument or a result with a warning (C0195) and into no interface. Also fixed: a call computed before its statement
  keeps its output copies to itself (`generateApart`; an output into the block's own PROPERTY inside an index gave 0); a literal for a REFERENCE TO
  STRING is copied again at each call; `p^` and a declaration `:= a` bind a string of another length; a returned REFERENCE TO goes into
  conversions and STRINGs; init lists are counted through nested arrays and aliases (`StoredInstance.count`); a VAR_INST initial value reading itself
  is refused (C0536) and one with a call builds (`VarInstMember.computed`); `f.q.x` through a library block's REFERENCE TO input
  (`isReferenceMember`); ACTIONs over a library's METHODs follow the rules of the sources' (`libraryChain`, `lower-actions.ts`); an ARRAY OF PVOID
  element is an address; `Tc2_Standard.TON` and `Tc2_Standard.LEN` name the compiler's own standard blocks and FUNCTIONs, which the pack of that
  library leaves out (`standsForStandard`, `library-namespaces.ts`: the names in `STANDARD_NAMES`, unless another library replaces the bundled block). Tests: `library-types-in-signatures-e2e`, `property-instance-calls-e2e`,
  `names-and-null-e2e`, `null-and-init-refusals`, `standard-library-namespace`.
- **Open from that review, each with an error and none with a wrong value unless said:** (F122, F124) see "Names declared twice" below. (F123) is fixed, see "References of calls and NULL". (F125) is fixed, see below.
- **From the second review of those forms:** (F128 to F130) see "References of calls and NULL", (F126) "Declarations" below.
  (F133, done, PR #613) `iec-3` refuses every keyword of Ed. 3 as a name (6.1.3, Annex A; `KEYWORDS_READ_AS_NAMES`,
  `iec3-rules.ts`), the elementary type names too; other profiles take them as before. Standard function, block and input names are no keywords.
- **Stores into a PROPERTY of type REFERENCE TO (F127, F132, PR #611):** a value stored in it goes to the variable
  GET refers to, with or without a SET, and `P REF= x` hands SET the reference (`propertyRebind`); before, REF= bound a temporary and SET got a copy.
  Probed (Probe40, compile only): `P := x` without GET is C0143 and `P REF= x` without SET is C0018; that SET never runs for `:=` is inferred from
  that. An access without its accessor is refused, through an INTERFACE, a returned block, a bare name and in test files too (`refuseMissingAccessor`). No switch: `iec-3` has no PROPERTY.
- **Same branch:** (F125) a variable of a 32-bit enumeration stored in a POINTER TO is refused (C0032), a value or constant of it, MOVE or MAX of values, `E_W.wb + 1` and a variable of
  another width only warn (C0195); without `integer_into_pointer` every enumeration is refused, before g++. (F134) `r REF= 0` (an integer 0 written with literals: `-0`, `INT#5 - 5`; not `BOOL#0`, a named constant or an enumeration value) unbinds a
  REFERENCE TO: new switch `reference_zero`, TwinCAT only (`RefAssignStatement.unbinds`). `REF= NULL`, `REF= 1` and `REF= k + 1` are errors in TwinCAT too.
- **References of calls and NULL (F123, F128 to F130, F135 to F138, F141 to F144, F148, PR #614):**
  `r REF= f.GetRef()`, `r REF= FR()` and `r REF= (k)` bind (`isCallSourceAhead`, `checkRefAssignCall`); a block behind two properties or in a STRUCT
  a PROPERTY refers to is called with one GET (`lower-property-calls.ts`; several with an index or `^` after it, F166), a copy behind a PROPERTY is refused. SET runs for a PROPERTY of an instance
  in another PROGRAM, of the FUNCTION's or METHOD's own result, of a returned block or INTERFACE (`detectPropertyWrite`, `programVariableAccess`),
  and in test files, where missing accessors are refused through references, pointers and PROGRAM variables. A block or INTERFACE that adds only the
  other accessor keeps the inherited one. `f : FB := (Cfg := k)` binds a REFERENCE TO property (a constant or no SET is refused, as Probe41).
  `f.B S= x` and `R=` of a PROPERTY store TRUE or FALSE only when `x` is TRUE and never run GET (Probe55, machine code). `a[k] S= F(k)` runs `F` before it
  reads the indices, and a PROPERTY's instance is reached only when the condition is TRUE (Probe65, `generateConditionFirst`). NULL is a number in comparisons,
  calculating functions, FOR bounds (a start NULL for a DINT is refused, C0032) and indices, an address in SEL and MUX beside addresses
  (`settleSelectedNull`). `MAX(0, u)` has the type of `u` in every mode (`operandForResult`; before: "Cannot assign INT to UDINT"). An alias of a
  REFERENCE TO is taken by `__ISVALIDREF` (Probe55), an enumeration in pointer arithmetic, a POINTER TO STRING result compares with 0. No new switch:
  `iec-3` has none of these forms, NULL as a number is `null_as_number`. Tests: `references-of-calls-and-null-e2e`.
  Open: (F128) a block a METHOD's result reaches through a PROPERTY and called as such (`f.M().pc(...)`) is refused with a message; a METHOD of it
  (`f.M().pc.Cfg(4)`) works (`referencePropertyTarget`, `codegen.ts`). (F164, done) `ADD`, `SUB`, `MUL`, `DIV` and `MOD` of numbers of different types, or of 8 or 16 bits, are built as the operator (`arithmeticAsOperator`, `type-checker.ts`).
  In a `--test` build a FUNCTION with a parameter named as its type (`f : F`) failed in g++ (`generateFunctionParamNames`), fixed.
  (F166, done) `prop S= x` of a REFERENCE TO BOOL property, or of a member behind one, runs GET once, when `x` is TRUE
  (`setsProperty`), of a bit (`f.s.w.3 S= x`) too. (F147, probed) `K1 : DINT := K1` in a STRUCT builds.
- **Forms library stubs use (F151 to F161, reported by the user, branch `feature/library-stub-forms`, merged):** new switches `inline_subranges` and
  `sizeof_bounds`, both in `twincat3.json`, off in `iec-3` and by default. (F151, F155) a subrange as ARRAY element and as FUNCTION, METHOD or PROPERTY
  type is a hoisted TYPE (`lower-inline-array-elements.ts`; equal ones are merged after the bounds are known, `mergeInlineElementTypes`). (F152)
  `SIZEOF(T)` of a type in bounds and their constants (`type-sizes.ts`, the layout of the generated C++; a variable or a FUNCTION_BLOCK is refused,
  TwinCAT accepts both). (F153) BIT in a UNION is a BOOL at offset 0 (Probe63). (F154) `LibA.LibB.T` (`checkOuterNamespaces`; an archive that lists no
  such dependency only warns). (F156, F157) pointers to pointers to ARRAY, POINTER TO and REFERENCE TO ARRAY results, ARRAY PROPERTYs. (F159) the
  manifest has `returnReferenceChain` for a result of several levels. (F161) FB_init of instances a STRUCT holds: the STRUCT's own C++
  function `__fb_init_struct` (`emitFbInitStructs`), outside every POU, so its arguments name the globals; a library's is in its TYPE chunk, the
  manifest says whether there is one (type entry `fbInit`), and a STRUCT that extends it calls `__fb_init_fields` on its copies. Hoisted types of two
  libraries, or of a library and the program, compare by their text (`inline-type-keys.ts`; manifest `subrangeHigh`). Type sizes resolve a library
  type's members in that library. A subrange of a type that is no integer, or with a bound outside it, is refused (`checkSubrangeBase`). Names
  through two namespaces also work in EXTENDS, IMPLEMENTS, calls and values (`outerNamespaceCount`). `SIZEOF(STRING)` is the dialect's length + 1 (81 in TwinCAT, was 255).
  (F158, closed) `T#0` without a unit is C0007 in TwinCAT too (Probe61): a stub must write `T#0ms`. (F160, closed) a bare name in two lists, one
  qualified_only, is the other list's; not reproduced, also not across files. Tests: `library-stub-forms-e2e`.
- **Test files (F43, F128 and F137 in tests, F180, PR #618):** the bodies of TEST, SETUP and TEARDOWN are
  type-checked as a PROGRAM's (`checkTestBody`, `type-checker.ts`; `checkTestBodies`, `analyzer.ts`, only with the sources' AST and when the other
  checks found no error); PRIVATE and PROTECTED methods stay callable. An assertion is checked as its comparison (`checkAssertion`,
  `AssertCall.comparison`) and computed with the operator's own C++ on both values, read left to right (`emitAssertedOperands`,
  `emitAssertedComparison`, `test-codegen.ts`; `assert_compared`, `iec_test.hpp`). The program's C++ names are given to the test file before its
  checks (`renamePouReferencesInTests` in `analyzeTestFile`), messages show the declared ones (`showDeclaredNames`). The rules beside the type
  check run too (`checkTestBodyRules`), and a mocked result is checked as the FUNCTION's store (`checkMockedResult`). PROPERTY calls
  behind a reference are lowered in tests (`lowerTestPropertyCalls`). Copies and temporaries of calls inside an assertion or an initial value are
  declared before it (`generateTestStatement`, `emitInitializer`). PROPERTY initial values are set after FB_init (`markInitialValues`),
  `__NEW` arguments and ABSTRACT instances are checked, a lone `;` is accepted, and a name that is a list's variable and an enumeration's value
  is refused as in a POU (`recoverGlobalLists`). A library's INTERFACE is a variable's type (F43). No new switch: only the test syntax and
  forms a POU already has. In PROGRAMs too: EXIT outside a loop and too many arguments of a FUNCTION are errors, SEL and MUX of TRUE and FALSE are
  BOOL, a loop over a POINTER TO with an LWORD end builds.
  Tests: `test-bodies-as-programs-e2e`, `test-body-refusals`.
- **Names declared twice (F21, F22, F28, F29, F30, F122, F124, PR #619):** one C++ name for each of two
  declarations of one ST name. In a program the library's is renamed, `X__NS`, when the sources declare X too, when an earlier library emits the
  same C++ name (`MID__L`), or when the program needs it through what the library declares (`renameClashingDeclarations`, `clash-renames.ts`;
  `addHiddenLibraryTypes`, `renameNeededClashes`, `index.ts`). A library being compiled gives its own the name `X__LIB` when its sources write a
  dependency's `NS.X` (`separateFromDependencies`, `library-shared-declarations.ts`); a group counts the loaded archives too
  (`besideLoadedLibraries`, with `library_namespaces` only and without the bundled libraries, whose blocks a member's replace) and gets its shared
  names before the namespaces are lowered. A manifest names a declaration by its C++ name (`X__LB`); a bare `X` in it is what is emitted as `X`, a
  dependency's too (`rename` in `renameClashingDeclarations`), and a program's bare `X` takes the qualified form (`bareLibraryType`,
  `library-namespaces.ts`). A missing dependency is an error with both libraries' names
  (`shakeLibraryChunks`). INTERNAL is checked between the libraries of a group (`group-internal.ts`). An FB_init argument several calls take is
  evaluated once, in the order written (`fbInitCallLines`, `heldParts`). PRIVATE, PROTECTED and INTERNAL methods of a global instance are
  checked (`globalInstanceType`, `analyzer.ts`).
  `LA.ABS(1)` without the standard-functions archive is the runtime's ABS; the CLI always loads that archive and refuses it. No new switch:
  qualifying needs `library_namespaces` as before. Open, low: a library METHOD named like the library's own renamed type is
  refused when its block has a variable of that type.
  Tables of library types are keyed by the declared name and by the C++ name, the first library's entry winning (`typeKeys`, `index.ts`; `registerLibraryTypes`, `codegen.ts`;
  `type-sizes.ts`). A test build emits a library declaration the program hides when its C++ name differs; a test file may name `LB.X` only when the program's C++ holds it (`renameBeside`,
  `library-namespaces.ts`; `SymbolTables.clashRenames`).
  Tests: `library-names-declared-twice-e2e`, `library-names-in-manifests-e2e`.
- **Declarations, objects and names (F25, F52, F59, F86, F126, F149, F162, F165 to F178, PR #617):**
  New switches `string_length_expressions` (`STRING(GVL.n + 1)`, `STRING(SIZEOF(T))`; Ed. 3 takes only a number) and `signed_negation` (`-ud` of 32
  or 64 bits is signed, Probe69), both in `twincat3.json`, off in `iec-3` and by default. No switch, Ed. 3 allows them: MAX, MIN, LIMIT, ABS, ADD, SUB,
  MUL and DIV of integers in constant expressions (`INTEGER_FUNCTIONS`, `array-bounds.ts`), and AND_THEN, OR_ELSE and PROPERTY as names.
  ABSTRACT, FINAL and OVERRIDE PROPERTYs; an ABSTRACT block's instance is refused, also in an ARRAY, through an alias, as a result and by `__NEW`,
  and so are `SUPER^.M` of an ABSTRACT member and a block that gives one another accessor, kind or signature (`checkAbstractMembersProvided`). (F149) `THIS^.B S= x`, `f.M().B S= x`.
  (F165 to F167, F169) blocks behind a STRUCT's or another PROGRAM's REFERENCE TO, one GET per call, enumerations in address sums. (F162) an output's
  indices run left to right. (F25) the PROPERTY values of an initial value, also
  those inside a STRUCT's or ARRAY's, are set after FB_init (`latePropertyLines`, `codegen.ts`). (F86) a user type named CHAR. (F178) an alias of
  a REFERENCE TO a STRUCT reads and stores the STRUCT. (F59, F171, F172, F175, F176) what g++ refused has a message: comparing STRUCTs that hold a
  UNION or a block, `POINTER TO ARRAY[*]` in a STRUCT, ARRAYs of unrelated elements, bounds that are no integer. (F52) a FUNCTION and a block, TYPE or
  PROGRAM of one name are refused in every dialect. (F173) a library's TYPE another library hides keeps its meaning in recorded declarations
  (`addHiddenLibraryTypes`, `index.ts`; only with `library_namespaces`). (F174) a library constant made from a dependency's, and library constants in
  inline subranges and STRING lengths. (F170) FB_init runs for what `__NEW` makes and for results (`iec_new`, `iec_new_array`, `iec_memory.hpp`;
  `emitResultFbInit`, `codegen.ts`); `__NEW(FB(p := 1))`; an FB_init input left out without an initial value is a warning, C0138 in TwinCAT.
  (F168) `SIZEOF(v)` of a variable in bounds. (F126) A named list's variable with the name of an enumeration value goes into a qualified-only
  block of its own (`separateEnumNames`, `global-lists.ts`): `GVL_N.x` and `E_N.x` work, the bare `x` is ambiguous but in the list and in the enumeration
  (Probe77). In signatures an alias is its type but in a VAR_IN_OUT, and WORD is never UINT, for an INTERFACE as for an ABSTRACT or redeclared
  member (Probe78, Probe79; `signatureKey`, `alignSignatureAliases`); DT and DATE_AND_TIME, and two equal subranges, are one type in every dialect.
  Tests: `reference-properties-and-abstract-members-e2e`, `alias-members-and-array-elements-e2e`, `start-up-of-new-objects-and-signs-e2e`,
  `global-and-enumeration-names-e2e`, `initial-values-of-new-objects-e2e`, `declaration-refusals`, `alias-signatures`.
  Open, low, each refused with a message unless said: `SIZEOF` of a block in a bound (the size of the
  C++ class is not known to the compiler); elements of a library's constant ARRAY or STRUCT in a bound (archives record none); POINTER and VAR_STAT as names in `iec-3`, where they are no keywords. Accepted here but
  not in TwinCAT: comparing two STRUCTs (`struct_compare`, C0066): it stays accepted, the user's decision of 2026-12-24;
  `INT(4..1)`. `STRING(K + 1)` and `ARRAY[0..K]` take the global constant K where a variable of the POU hides it.
  A library's variable
  named as its enumeration's value reads as the value when written bare in the program.
- **`b R= n > 30` reset on `NOT n > 30` (hunt 20, fixed, `fix/reset-condition`, merged):** `buildSetReset` in `ast-builder.ts` put NOT before the condition without a ParenthesizedExpression, and code generation writes only the
  parentheses the tree holds. A condition with an operator gave a wrong value or failed in g++. The same for calls built as operators:
  `MUL(y, x + 1.0)` of mixed types, `SUB(r, l - l2)`, `MUL_TIME(t + t2, 3)` (`groupedOperand` in `ast-utils.ts`). Tests: `reset-condition-e2e`, `computed-number-values-e2e`. Trap: a tree built in code needs its ParenthesizedExpression nodes.
- **A METHOD called on the block's own PROPERTY (fixed, `fix/property-call-results`, merged):** `itf.Clear()` had no type in the type checker, which looked up the
  head of a dotted call as a variable only. `itf.Clear().Done` was then emitted as a plain member, `TO_STRING(itf.Clear().Now())` without a type and `itf.Clear().AddString(cName)`
  with a copy back into the constant; all failed in g++. `callHeadType` in `type-checker.ts` now gives the head's type: variable, inherited member, own PROPERTY (also one
  named like a global, and after `THIS^.`). Test: `property-call-results-e2e` (6 receivers, 7 forms, declaring and derived block).
  The arguments of such calls are checked now. A library's INTERFACE takes a literal, constant or expression for a VAR_IN_OUT through a copy, as a library's block did (`library_inout_arguments`, `interfaceMethodInputs`):
  manuals leave out CONSTANT. Measured in XAE 4026 (2026-12-25): `AddString` of Tc3_EventLogger takes a constant and a literal, an own `VAR_IN_OUT` refuses the constant (C0417). TC Toolkit's Compile Project reported it as an error in an older copy; the installed 0.14.0 (compiler `a6a45a34`) does not.
- **`method_under_property`, TwinCAT only (2026-12-24, PR #641, merged):** a METHOD or ACTION may be named like a PROPERTY its block inherits, with a warning; the name stays the PROPERTY and a call is refused, as measured in XAE.
  The METHOD gets an internal name while its body is checked and is left out of the C++ and the manifest (`src/semantic/hidden-methods.ts`). Ed. 3 asks for names that are unique in base and derived blocks, so other sets keep the error.
  Left, TwinCAT takes it (Probe, 4026.29): a hidden METHOD that provides the METHOD of an implemented INTERFACE; here "does not provide method". The other way, TwinCAT lets a PRIVATE PROPERTY of the base hide the METHOD too; here it stays callable. Not measured: OVERRIDE and ABSTRACT on such a METHOD, refused here.
  Fixed with it: a call of a library block's PROPERTY that holds no block (`b.P()`) reached g++; now "has no method" (`isLibraryValueProperty`). Test: `method-under-property-e2e`.
- **Calls on a block's own PROPERTY (fixed in `wip/merge-clean`, package 43A):** PROGRAM names, PRIVATE and PROTECTED, the own result as a call head, a missing GET, a GET that binds an instance to an INTERFACE. Left: items 466, 467.
- **Compiling with many libraries, renamed declarations (fixed, same branch):** `respellClashRenames` (`clash-renames.ts`) scanned all sources of a library for every renamed name, also
  without a message to show it in. It now reads them only for a name in a message, once per library. 41 stub packs: 12 s before, 4.5 s now (39b9762: 4.5 s), generated C++ byte-identical.
  Left: a run without libraries takes 1.3 s against 0.9 s at 39b9762, all in Chevrotain's `performSelfAnalysis` (`containsPath`): the grammar grew. A fixed cost once per process.
- **Enumeration values past the base type (measured 2026-12-24, Probe157, TwinCAT 4026.29; open):** TwinCAT accepts them without a message and stores the low bits: `INT` 16#FFFF and 65535 are -1,
  40000 without a base is -25536, `SINT` 16#FF is -1, `DINT` 16#FFFFFFFF is -1, `UINT` -1 is 65535 (warning C0195). A value that needs more bits (`INT` 16#10000) is error C0032.
  We refuse them all (`checkEnum`, `array-bounds.ts`), and without a base take a DINT where needed. Planned: a TwinCAT-only switch.
- **Constants, local instances and ABSTRACT across libraries (branch `fix/findings-last-forms`):** elements and members of constants, SEL, MUX,
  shifts and `TO_INT(4.0)` are folded in bounds, lengths and enumeration values (`readElement`, `standardCall`, `shifted`, `array-bounds.ts`; a shift needs its operand's type, `writtenType`: refused for a sum of USINT or UINT, which the run time holds in 32 bits, and beside a number the type does not hold; NOT of a bit string keeps its width; `TRUNC(3.9)` folds; a REAL outside the conversion's type is refused, the run time clamps it;
  the path is read by `constantPathInitializer`, `constant-values.ts`), in every dialect: Ed. 3 takes any constant expression, and TwinCAT takes them all as bounds
  (Probe81). XAE refuses an expression as a CASE label (`(K + 1):`, `MAX(K, 8):`, `K AND 16#F:`), which Ed. 3 allows, so it stays accepted everywhere; XAE takes `KA[1]:`, `KS.m:` and
  METHOD calls on a returned REFERENCE TO (Probe82, Probe83). A CASE label is not folded: one with a constant or a standard call is compared at run time (`markCaseLabelConstant`, `caseCompare`), one of another sign than the selector as `=`, `>=` and `<=` compare the two (`checkMixedSignLabel`; an error in `iec-3`). A variable as a range's bound is refused as a single label is (TwinCAT too, Probe88). A label may be a call or start with `(` (`isCaseLabelStart`). A METHOD may be called on a returned REFERENCE TO (`returnsReference`, `codegen.ts`). Local, VAR_TEMP and VAR_STAT instances run FB_init
  (`declareLocal`, `emitTempResets`, `emitStartedOnce`); one as a VAR_OUTPUT of a FUNCTION, or a VAR_STAT whose type stores the block itself is refused. Manifests record ABSTRACT blocks, METHODs and PROPERTYs and
  FINAL PROPERTYs, so a program's block must provide what a library's block leaves open (`baseBlocks`, `analyzer.ts`); an older archive records none and is not checked.
  Left: (F190) `SEL` chosen by a library's BOOL constant in bounds (manifests record no BOOL value); (F202) `CASE i OF KA[2]:` outside the ARRAY and a constant zero divisor fault at run time, as `y := KA[2]` does. A CASE label must be an integer or bit string (`validateCaseLabelType`), a selector no pointer. VAR_TEMP starts after what its values name (`declarationsNamedIn`), an INTERFACE variable takes a returned REFERENCE TO a block (`IEC_ITF`). On purpose (F192): an omitted METHOD input of a block type does not run FB_init; TwinCAT refuses the omission (C0040, Probe86).
  Tests: `constant-elements-and-local-instances-e2e`, `constant-labels-and-returned-references-e2e`.
- **VAR_INST instances and hidden constants (F188, F189, F191, branch `fix/findings-var-inst`):** a VAR_INST instance runs its FB_init when the block or PROGRAM starts
  (`emitVarInstFbInit`, `codegen.ts`; `varInstDeclarations`, `fb-init.ts`). Its value or init arguments naming a local or constant of the METHOD are refused, as XAE does (C0536, Probe84); another
  VAR_INST variable, which XAE refuses too, stays accepted. A TYPE's default naming a constant that a POU's own name hides is folded in place (`foldHiddenTypeDefaults`, `struct-defaults.ts`).
  A bit store behind a PROPERTY returning a reference runs GET once (`bitStore`). Same branch: METHODs are called through an alias of a block behind an element, member, pointer or reference
  (`checkMemberChainCall`; refused before) and their access is checked through it (F197); a derived block may call a PROTECTED METHOD on another instance (Ed. 3 does not exclude it, TwinCAT accepts it, Probe86;
  emitted public, `calledOnAnother`; still refused for a library's block, whose C++ is compiled); a returned REFERENCE TO in a list is read (`listElement`, F194); an enumeration value named like a library's
  TYPE is a number (`enumValueType`, F193); bounds take named arguments, a constant's bit and copies of constants (`argumentsInOrder`, `copiedPath`, F190); a string literal converts
  (`STRING_TO_INT('12')` failed in g++ and `TO_BOOL('FALSE')` was TRUE; `iec_std_lib.hpp`). An INTERFACE compared with a pointer and a STRUCT compared with one value are errors (C0066 in TwinCAT, Probe85), `UNTIL F(x)` with an
  omitted output, a loop of an LWORD over addresses and `F() = s` of a returned STRUCT reference build (F184, F187), messages show an inline enumeration by its variable and a renamed library type as `LB.X` (F185, F195, F196).
  An enumeration as an ARRAY's element (`ARRAY[0..1] OF (ea, eb)`, F198) is declared as a TYPE beside the variable, STRUCT member or TYPE holding it (`lowerDeclaration`, `lowerElementOf`, `lower-inline-types.ts`) behind its own
  switch `inline_enum_elements` (TwinCAT accepts it, Probe86; Ed. 3 wants a type name); a FUNCTION, METHOD or PROPERTY returning such an ARRAY gets a TYPE for the whole ARRAY, named by its text (`buildArrayResultType`), so an INTERFACE and its block agree.
  A program's inline enumeration whose name a loaded library's has gets `__OWN` after it (`lowerInlineTypes`). What does not fold of a hidden TYPE default is named as `.K` names it (`globalDot`).
  `SIZEOF(p^)` reads the type and no longer faults on a NULL `p`. A branch of a `switch` stands in braces only when it declares variables for omitted outputs (`generateCaseBranch`).
  Left: (F204) `TRUNC(2.9999999999)` and `TO_INT(2.4999999999)` of a bare literal are refused in a bound, as REAL and LREAL give different values.
  Found by the recheck, not fixed: (F207) an override or an INTERFACE implementation in a program of a library's METHOD returning an ARRAY of an inline enumeration does not match it (a warning or an error): left on purpose, the hoisted element TYPE's hash holds the library's name and matching by members would guess between two libraries; name the enumeration in a TYPE;
  Fixed on branch `fix/findings-small-forms`, merged: (F208) a TYPE's default beside a TEST or SETUP variable of a global's name took the variable, silently: the default now names the global through an alias test_main.cpp declares (`pastTestNames`, `type-defaults.ts`), and `ADR(5)` in a TEST declaration is refused (test `cli-test-type-defaults`);
  (F210) a bare name that is a FUNCTION's and a value of two enumerations is the value its target's type settles, else refused as ambiguous (it failed in g++, or gave the FUNCTION's address as the value); (F213) a library's global written `LIB.x` was refused, or read as the value, where an enumeration of the program has a value `x` (`libraryGlobal`, set where the namespace is taken off). Test: `names-shared-with-enum-values-e2e`.
  (F214) a FUNCTION_BLOCK or INTERFACE that extends itself (also round others) compiled, or never ended in TwinCAT mode: refused, and its EXTENDS taken off before any pass follows it (`circular-extends.ts`); (F215) a block's own PROPERTY of REFERENCE TO type gave `ABS(PR)`, `ADR(PR)`, `INT_TO_STRING(PR)` and a VAR_IN_OUT the reference object (g++ errors), a returned reference in a VAR_GLOBAL's value too: both read through (`isOwnReferencePropertyRead`, `globalInitializerExpression`);
  (F216) an index of REAL, BOOL, time, string, STRUCT, block or ARRAY type is refused in every dialect: Ed. 3 takes ANY_INT only, and so does TwinCAT (Probe91, C0032); bit strings stay accepted, as TwinCAT does; the elements of a list stored in a statement are checked as stores of their own (`checkStoredList`); TwinCAT takes no list in a statement at all (Probe90, C0074), this compiler does in every dialect, as before. Tests: `own-reference-properties-and-lists-e2e`, `circular-extends`.
  (F218) `NOT` over a sum or a conversion of constants in a default (`a : INT := NOT (GI + 1)`) gave 0 in a STRUCT field, silently, and a g++ error elsewhere: not typed there, so its C++ type decides (`iec_not`), as in a test body. Test: `not-of-sums-in-defaults-e2e`.
- **References to an INTERFACE and C macros (2026-12-24, branch `feat/pointer-to-interface`, merged):** (F203) a REFERENCE TO an INTERFACE refers to the interface variable (`IEC_REFERENCE_TO<IEC_ITF<IQ>>`, `wrapReferenceChain`): it follows a later assignment and stores into it. It held the instance of the moment, with a warning; binding a block (`f REF= fb`) is refused, as in TwinCAT (Probe92, C0032), also through a TYPE alias of the reference (`refuseInterfaceReference`: inputs, lists, STRUCT values, FB_init arguments, a library's inputs), and so is what a REF_TO points at (`f REF= p^`).
  A library compiled before this with a REFERENCE TO or POINTER TO an INTERFACE has the old C++ type: compile it again.
  (F220) `p := REF(fb)` into a REF_TO an INTERFACE was refused since #567 (`Cannot assign REF_TO FB to ITF`): accepted where the block implements it. `s20-ref-compare-rest-e2e` had failed since then, unnoticed among the failures known on Windows.
  (F221) a program's name that is a macro of the C headers (`INT_MAX`, `NAN`, `EIO`, `HUGE`) failed in g++: `c-macros.ts` lists them and the generated header undefines the ones used, a test main its own. Inline C++ (`{external X = INT_MAX; }`) keeps the macros only it names; a library records them (`LibraryChunk.inlineMacros`). (Part of F217) a UNION's member given to a REFERENCE TO input is refused with a message, as `REF=` is. Tests: `interface-references-e2e`.
- **POINTER TO an INTERFACE (2026-12-24, branch `feat/pointer-to-interface`, merged):** (F219) it holds the address of an interface variable (`IEC_Ptr<IEC_ITF<IQ>>`), as TwinCAT's does: `p := ADR(q)` is accepted, `p := ADR(fb)`, a POINTER TO a block and `__NEW(IQ)` are refused, also into a TYPE alias of the pointer and through SEL, MUX or a sum (Probe92, Probe93: C0032, C0560); it was the reverse. Stricter than TwinCAT: ADR of a variable of an extending INTERFACE is refused, the C++ classes may differ in layout. TwinCAT also refuses comparing an INTERFACE with a block (C0066); accepted here as before. `pf := ADR(q)` into a POINTER TO a block is accepted as in TwinCAT and faults when read: it is the variable's address.
- **Initial values of another form, test files, reference aliases (2026-12-24, branch `fix/findings-forms-and-messages`, merged):** (F212) test files take a leading dot (`.gx`), `;;` and ELSE anywhere in CASE under the same switches as the program (`parseTestSource(source, options)`, `markGlobalScopeDots`). (F217) a number or a list for a STRUCT, a number or a structure for an ARRAY is refused, in a TYPE default too (`refuseUnfitComposite`); a pointer in a list or STRUCT value of integers converts as its assignment does (`refuseNarrowAddressNested`); a TYPE default naming `GVL.K` or an enumeration value a test variable hides works in a test file.
  (F222) `--build` with variables named `SIGINT`, `SIZE_MAX`, `EINTR`: the main includes the program's header last. (F223) a UNION's whole ARRAY member as a reference argument is refused with the message of a single member. (F224) STRUCTs with a REFERENCE TO an INTERFACE compare.
  (F225) an expression whose type is an alias of REFERENCE TO T has the type T, as inline (`referencedType` in `resolveExprType`): LEN, MAX, SEL, CASE and comparisons refused it, an enumeration's was refused everywhere, a subrange's input failed in g++. Its arguments are checked as an inline REFERENCE TO's. (F226) a call giving a REFERENCE TO is accepted as the argument of a REFERENCE TO input, and a bit is refused there. (F227) `REF=` on a REF_TO result (FUNCTION, METHOD, PROPERTY) failed in g++. Tests: `unfit-initial-values-e2e`, `reference-alias-e2e`, `repl-runner`.
  (F211, F209: fixed on branch `feat/string-byte-index`, merged) own switch `string_byte_index`, in the TwinCAT profile only: `s[i]` is a BYTE (WORD of a WSTRING), index 0 to the declared length (Probe89); without it Ed. 3's CHAR from 1 (6.4.2.2). The type checker marks the step `stringUnit`, `AccessLookup.stringUnits` types it, the code indexes `iec_string_units(s)`.
  An index whose base the checker leaves untyped (a FUNCTION's result under its name, `FN[1]`, `FN.n[0]`) gets the same call (`mayIndexString`): the C++ type tells a string from an array. A string value (a shared string read, a PROPERTY) and a string member of a UNION have their own overloads: the plain one would index a copy from 1. A constant outside the range, also of an alias or a PROPERTY, is refused as a literal only (TwinCAT: named constants too); past it at run time is a fault. A bit behind an index (`t.s[0].3`, `t.b[1].7`) is checked through the indexes (`indexedBitBase`). A string compiled for Ed. 3 in a library keeps its own rule. Tests: `string-byte-index-e2e`.
  Fixed on branch `fix/findings-returned-references`, merged: returned references in lists (F205: `resolveListedCalls` types what reaches through a call, `readThroughCall` reads the block's own reference PROPERTY); a library's TYPE default that is an address (F206) is no longer recorded as `ADR(INT#3)`, which gave NULL silently, but reported as not stored;
  a library block naming `GVL.z` past its own `z` failed in g++ (the global's chunk was left out, `listedGlobalName`). Tests: `returned-references-in-lists-e2e`.
  On purpose: a BOOL constant is a label of an integer selector, as `i = KB` is accepted. Tests: `constant-labels-and-returned-references-e2e`, `block-aliases-and-returned-values-e2e`, `type-defaults-and-alias-access-e2e`.
  Its review's other findings (F228 to F234) are fixed on `fix/findings-library-references`, below.
- **Library aliases of REFERENCE TO, unfit initial values (2026-12-24, branch `fix/findings-library-references`, merged):** (F228) `z := 12` through a library's `RSR : REFERENCE TO SR`, `SR : INT(0..10)`, stored 12
  without a fault. (F229) a library STRUCT took a list; an operator's value, an enumeration value and a STRUCT for a composite were g++ errors. (F230) a library FUNCTION's arguments are checked. (F231) an alias of REFERENCE TO is its target for bits, as a
  FUNCTION's result, for an enumeration output, in `x : RAR REF= a` and through an alias of an alias; bits of `AW : WORD` too. (F232) test files take `.FN()`, `.B1`, `.EN.B1`. (F233) `h.s.a` and `x : RI REF= b` with `b : AI` build. (F234) `((a := 5))` is refused.
  A FOR control variable is no reference, inline or by an alias, on purpose.
- **Last reference arguments (2026-12-24, merged):** (F238) an INT for a library FUNCTION's input of `REFERENCE TO SR` is refused with a message. (F239) `TI(p^)` with a POINTER TO, `x REF= p` with `x : REFERENCE TO PAR`,
  `PAR : POINTER TO AR`, and `x : RAI REF= a` with `RAI : REFERENCE TO ARRAY[0..1] OF INT` work. (F236) a member of the STRUCT a PROPERTY gives (`p.S.x`) is refused as the property's value is. Test: `library-reference-aliases-e2e`.
  A library's STRUCT, enumeration and subrange are checked in references as the sources' are. (F237) Under `iec-3` and `--strict` a subrange of an integer is no operand of AND, OR, XOR, NOT, SHL and the like, nor an enumeration in a bound: neither is ANY_BIT.
- **References between enumerations (F240, 2026-12-24, branch `feature/enumeration-references`, merged):** with `enum_conversions` a REFERENCE TO an enumeration binds a variable of another enumeration or integer of the same base type, and the reverse, as TwinCAT does; another base type is refused (C0032, C0201; Probe95).
  The checker marks the variable (`boundAs`, `sharesEnumBase`), codegen wraps it (`boundAsTarget`, runtime `iec_bound_as`, layout-checked). VAR_IN_OUT was copied in and out already. REF_TO and POINTER TO are unchanged. Test: `enumeration-references-e2e`.
  Elements of ARRAY and STRUCT initial values and FB_init arguments given as `REF(x)` are checked too (`refuseElementBinding`): another type was a g++ error, or for an integer a crash at run time. UINT for a REFERENCE TO WORD (USINT for BYTE), which some of these forms took, is refused as with `REF=`.
- **Small reference findings (2026-12-24, merged):** (F242, F243, F244, F246, F247, F248) and older gaps. A REFERENCE TO a STRUCT binds one that EXTENDS it (`boundAs`, as for enumerations), `F((x))` and `F(REF(x))` bind x, an ARRAY of an alias of an enumeration binds as that of the enumeration: TwinCAT accepts all (Probe96).
  A bit named by a constant works behind a REFERENCE TO (`z.w.kb`), a member behind an alias of one is checked, `p^.1` works through an alias of POINTER TO, a global named as an enumeration is reached (`COLOR.a`), a constant ARRAY of a library's type is folded. TwinCAT refuses a REFERENCE TO output (C0222); here it stays accepted. Test: `reference-leftovers-e2e`.
- **Work of the cloud packages (2026-12-24, branch `fix/cloud-packages`, merged):** one line per package.
  4C: a `qualified_only` attribute hides the later VAR_GLOBAL blocks of its list too; `linkalways` keeps an unused declaration compiled and its errors
  errors; `STRING(K)` with a constant's name, a `-D` one too, is refused under `iec-3`.
  4B: `SEL(g, q, q) + 1` and a returned pointer plus a number are addresses; `p^ := 65` into a CHAR is an error; a pointer into a constant that a
  PROPERTY gives warns where it is copied (`checkCopiedConstantPointer`); a STRING length named by a `-D` constant is compared by its value; under
  `iec-3` a FOR variable changed by a called body, or through a reference taken in another one, is reported (`bodyStoresTo`, `iec3-rules.ts`).
  1B: accesses through a REFERENCE TO member of a shared global take its lock whichever POU binds it, and a statement reads one binding per element
  for run-time indices too (`iec_bindings`). Left: a call in the statement that may bind a reference again; a shared global given to a VAR_IN_OUT is
  used without its lock (documented). Found: `MAX(gs.r, gs.r)` and `ABS(gs.r)` of such a member fail in g++ when nothing binds it into a shared global.
  1F: in test files a value two enumerations share is taken from its target (`lower-inline-types.ts`), `LB.F` past another F compiles, an AnyType value is
  passed as in a POU, and `ADVANCE_TIME` warns of every BOOL expression.
  - **1D ARRAY bounds:** library types and constants in a bound (`constantValue` in the manifest also for ARRAY, STRUCT, BOOL and 64-bit
    constants), a library base's VAR_INPUT CONSTANT, the first library's constant with a warning when two have it; a bound past 2^53 is
    refused when no double holds it. Libraries must be rebuilt to record the new constants.
  - **1E names with several meanings:** a name that is an enumeration value and something else is settled by its use; a library's TYPE beside
    a global or enumeration value in any load order; `NS.F` refused where the standard F would run; OR, AND, XOR of different enumerations.
  - **3D refusals:** ACTION arguments through a member chain, array element, pointer or call result; a block behind a PROPERTY of a call's
    result; POINTER, VAR_STAT, VAR_INST and PERSISTENT as names; syntax errors in declarations no PROGRAM reaches are warnings
    (`src/semantic/unparsed-declarations.ts`, with `unused_declarations`).
  - **3A size limits:** binary chains of many thousand terms, long call chains and wide CASE ranges compile (loops instead of recursion, ranges compared by
    their bounds); the source and test parsers are built on first use, not on import.
  - **3B arrays and pointers:** REFERENCE TO ARRAY and REF_TO ARRAY as a VAR_IN_OUT, an array literal for a VAR_INPUT ARRAY[*], indices behind a returned
    pointer (`f()^.ps[1].k`), REF_TO of ARRAY types of one shape under other names, a sum of addresses judged as a whole (`sumOf`, `address-store.ts`).
  - **1I counters:** new switch `word_counters`, TwinCAT only: `CTU`, `CTD`, `CTUD` count in WORD (`CTU__WORD` and the like in `counter.st`,
    `src/library/word-counters.ts`); INT without it, as in IEC.
  - **4A enumerations and labels:** in the TwinCAT set a DINT, or a constant the base type does not hold, into an enumeration, an enumeration into a
    narrower integer, arithmetic of a `strict` enumeration in an initial value (only a warning in a body) and a subrange with crossed bounds are errors; a
    CASE label outside the selector's type warns.
  - **7C configurations:** `%QW2 := %IW6;` and `VAR AT %IW6 : INT;` work (`lower-direct-addresses.ts`), two TASKs or RESOURCEs of one name, initial values of
    VAR_EXTERNAL, bad addresses and unsupported forms are refused by name. Open: a located CONSTANT fails in g++ and its address is not checked.
  - **6A object orientation:** PRIVATE members are no longer virtual, the value of a PROPERTY is no target of REF=, REF or ADR, a setter checks its subrange, an
    interface kept past its instance and a derived block copied into a base's VAR_INPUT warn.
  - **6E assignment attempt:** `?=` (Ed. 3, every dialect) and IL `ST?`.
  - A library constant named like an enumeration value could be written and its address taken (since 1E); refused again as any constant.
  - **8B enumerations, declarations:** the values of an enumeration are checked (outside the base type, named twice, no integer), its base must be an integer type; TO_STRING,
    TO_TIME and dates take an enumeration by its number; EQ and NE of one enumeration work in every set; a VAR_EXTERNAL of an inline type agrees with its global; located
    aliases, subranges and enumerations work.
  - **8A enumerations and subranges:** every store into a subrange is checked (outputs, in/outs, inherited members of a library's block too) and a constant outside it is an
    error; `subrange-values.ts` holds the one constant folding (`foldIntegerConstant`); a POINTER TO an enumeration moves as any other pointer; `x.Bb` of a
    variable x of an enumeration is refused; a library declaration is renamed wherever a variable hides it (`hiddenDeclarationRenames`, `library_namespaces` on).
  - **7B configurations:** a duplicate CONFIGURATION or program instance is an error; a second CONFIGURATION warns that it is outside the debug table and `--build`;
    a RESOURCE without a TASK builds (a default task runs it); instances of one name in two RESOURCEs get C++ members of their own; a program's constructor takes the
    globals it reads.
  - **6C object-oriented forms that reached g++:** `itf = fb` and `=` of two unrelated interfaces are errors now (#587 had accepted the first), as is an inherited PROTECTED
    METHOD for an interface (not measured in TwinCAT). The address of a PROPERTY's value has one check, `refusePropertyStorage`, which asks `refusePropertyAddress` first.
  - **3C names in libraries:** a library's INTERFACE and a global that two libraries or the sources declare too can be qualified (`LB.N`, before: refused), also in a
    library compile that uses a non-first library's declaration: such an archive has formatVersion 5. A bare `RESET` in a block extending CTU is the input where only
    a variable can stand. Left: a block with an inherited member named as a TYPE of its library is still refused beside another library's X.
  - **1C initial values:** calls in initializer lists are typed; ARRAY members are padded in every rank; a STRUCT field default may need a global or call a FUNCTION of
    its library; a REFERENCE TO member or element of a list is bound.
  - **1G start-up order:** a library records which of its instances its code reads before their FB_init (rebuild libraries); a store with a variable index warns; with
    `fb_init` off a library's FB_init warns.
  - **11A function values:** `d / ud` and MOD of mixed signs are signed (`divideAs`), NEG is the unary minus, long durations wrap without undefined behaviour,
    MUX clamps a wide selector. `ABS(-u)` and ABS of such a division are signed in every set (measured), ABS of an unsigned difference is unsigned with `unsigned_abs`.
    TwinCAT divides `ud / -1` unsigned (0); here it goes by value. `ud + d` is a DINT and `ud * -1` a UDINT in the TwinCAT set, as in TwinCAT (Probe179: C0196, C0195).
  - **9A strings:** LEN and FIND are signed, `s[i]` counts from 1 or 0 on every path, REAL and LREAL texts read back as the value, TO_STRING keeps more than 254.
  - **10B arrays and STRUCTs:** list literals, indices, defaults and operands of a wrong kind are refused by name (`refuseUnfitIndex`, `refuseStoredList`); an ARRAY[*] is
    copied with a length check.
  - **11B function checks:** conversions without a meaning, BOOL beside a number in MAX, a REAL selector and a third input of NE are errors; `**` chains go from the left;
    `NOT q => x` is taken, and refused in the TwinCAT set by `no_negated_outputs` (measured: "',' or ')' expected").
  - **16C vendor forms:** new switches `chained_assignments`, `persistent_variables`, `address_words` (REF_LINK, `__XWORD`), `standard_parameter_names` and
    `pou_header_semicolon`, on in the default and TwinCAT sets, off under `iec-3`; MEMCPY joins `memory_builtins`, enumeration arithmetic in a constant
    `enum_integer_ops`. A `;` after a header with no declaration behind it is an empty statement and stays accepted under `iec-3` (Ed. 3 allows it). Open:
    `INTERFACE I;` is a syntax error; `iec-standard-fb` does not compile with `--dialect iec-3` (its `CTU__WORD` names).
  - **15A test framework, values:** SETUP and TEST variables are initialized in dependency order, integers in ASSERTs compare exactly, mocks take members of a
    PROGRAM and list-qualified globals and an unknown mock target is an error, `--test-timeout <seconds>` names the test that hung. Not rechecked: a call through a NULL interface reports line 0. The runtime headers must stay C++14 (`tests/integration/runtime-signatures.test.ts` checks it): 1C's `if constexpr` in `iec_struct.hpp` broke that, fixed here.
  - **13B number checks:** AND, OR, XOR and NOT of a REAL, impossible dates (`D#2023-02-30`), duration units out of order or repeated and `REAL#` literals past
    their range are errors (units, dates and TOD measured in TwinCAT 4026.29); constant MOD and function calls are exact past DINT. A fraction before the last unit
    (`T#1.5h30m`) has the switch `duration_unit_fractions`, on in the default and TwinCAT sets, off under `iec-3`: TwinCAT adds the parts up (measured), Ed. 3 allows it in
    the last unit only.
  - **6B object orientation:** SUPER without a base, members declared twice, a wrong kind of type or an alias in EXTENDS/IMPLEMENTS, an OVERRIDE with other
    outputs, an ABSTRACT block that misses an interface's METHOD and a METHOD named without a call are clear errors.
    A PROPERTY an ABSTRACT block leaves open is an error at that block, as in TwinCAT (C0087, measured); only a library's block may still leave it to a derived one.
  - **17C smaller points:** initial values are checked through aliases and subranges, a type's name is no target, a bit number is a constant, STRUCTs of
    different members are not compared, an ABSTRACT PRIVATE member and a non-PUBLIC PROPERTY for an INTERFACE's are errors, `NON_RETAIN` of a library block is recorded
    (rebuild the library). A block's INTERFACE input no longer takes a returned instance (`h(x := Make())`): store it in a variable first.
  - **Speed:** `refuseInterfaceOperand` (from an earlier package) walked the left operand at each operator, so `compiler-size-limits-e2e` ran over 20 minutes and
    held up every full run; it asks the operand's type first now (27 s). A check called per operator must not walk its operand.
  - **5A messages:** wording, line numbers of IL errors, names as declared, a missing bundled library is named.
  - **2 missing checks:** addresses of another ARRAY, STRUCT or block type, wrong index counts on library members and behind pointers are errors; a TYPE of an
    ARRAY[*] works as a parameter (`lower-variable-length-types.ts`); an inherited METHOD with more parameters than the INTERFACE's needs `differing_signatures`.
    Open, failing in g++: `q := ADR(a)` with a of an alias type and q a REF_TO, `p[0]^[1]` of an ARRAY OF POINTER TO an ARRAY[*] type, `REF(b.nope)` in a global's
    initial value. Outside the TwinCAT set a global named like its library block (`fb1 : FB1`) is refused; a VAR_OUTPUT for an INTERFACE's VAR_IN_OUT is accepted.
  - **1A calls and in-outs:** a call through a CONSTANT block's in-out, or of a CONSTANT program instance, is refused; with `EN := FALSE` an in-out's index is not
    evaluated; a REF_TO goes into a POINTER TO in-out by copy, an enumeration of the same storage by reference (TwinCAT set), both with a warning; a VAR_TEMP gets
    its initial value at the call only. An in-out whose value cannot be copied back is an error, for library FUNCTIONs too.
  - **12A pointer safety:** ADR and SIZEOF of an ARRAY[*] are those of the bound array (SIZEOF not measured in TwinCAT); a `__NEW` length below 1 gives NULL with a
    warning; MEMCPY with NULL copies nothing; an address of a local kept in a global or an output warns (`escaping-addresses.ts`). `ADR(F)` of a FUNCTION stays
    allowed, `REF(F)` is refused. Left on purpose: a variable of an alias of BOOL is a raw C++ bool, so after MEMSET with 254 BOOL_TO_INT gives 254 (`generateTypeAlias`,
    `type-codegen.ts`; older archives hold the alias); no warning when the local's address goes into an integer or a block's input.
  - **17A library values:** a library's FUNCTION named like a standard one runs when the arguments fit it (`MAX(i, j)` with a library's MAX of REALs, with a
    narrowing warning); OSCAT is marked `overloadsStandard` in its `library.json`; constants of a second library and lists in TYPE defaults keep their values.
    Rebuild libraries.
  - **5B run-time checks:** a call locks only the shared globals the called METHOD, ACTION or body uses; constant expressions stored into a subrange are checked when
    compiled; recursive bodies have exact effects. Open: a VAR_INPUT ARRAY OF a subrange is checked whole at every call (`emitSubrangeInputChecks`, `codegen.ts`;
    leaving it out needs a check at every call site).
  - **7A configurations:** FOR may count in a CONFIGURATION global, not in a PROPERTY; an inherited VAR_EXTERNAL works, `THIS^.g` of one is refused; INTERVAL and
    PRIORITY take constant expressions; threaded builds warn of a STRING, STRUCT or ARRAY two tasks share (`task-races.ts`; not through pointers, nor for library
    globals). RETAIN globals and VAR_INST of libraries are retained: rebuild them; stored RETAIN values are refused once. Open: a library's TIME constant as INTERVAL
    is refused with a clear error (the archive has integers only).
  - **9B string checks:** `F.n` and `F[i]` of a FUNCTION's own result are typed; TO_WSTRING takes numbers, dates and WSTRING; an enumeration may have CHAR or WCHAR
    as its base; `''` is no CHAR and `UPPER` no FUNCTION (UPPERCASE is one). With `string_byte_index` (TwinCAT set) `F[1] := 'X'` is refused: the element is a BYTE.
  - **12B pointer checks:** a declaration `q : REF_TO INT := REF(x)` works in every POU; indices behind `^`, REAL steps of a pointer and a variable named as its
    FUNCTION are errors.
  - **16B dialect checks:** `/* */` comments (nested) and `BOOL R_EDGE` / `F_EDGE` inputs work in every dialect, an edge input without an initial value; `REF= 0` in
    a declaration has `reference_zero`; a library built with more features than the program can be used; a refusal names the feature that allows the form in a
    `note:` (`feature-hints.ts`). Left on purpose: END_GET and END_SET are refused as names (XAE takes them): they end an accessor.
  - **14B calls and statements:** a FUNCTION needs no result type (an older compiler refuses such an archive); `=>` on an input and `fb.M(1)` that leaves out an
    input without an initial value are errors in every set; named and positional arguments mixed, a REAL FOR bound and a FOR body that alters `a[0]` its end reads
    are errors under `iec-3` and `--strict`. Left: `lab: ;` written twice gives no warning (XAE: C0116; a label before a statement does warn); ENO in a FUNCTION that does not declare it is undeclared.
  - **15B test framework, checks:** MOCK takes elements and pointers (`MOCK a[1]`, `MOCK p^`) and stands at any depth of a body; VAR_INPUT, VAR_OUTPUT, VAR_IN_OUT
    and VAR_GLOBAL in a TEST or SETUP are errors; unknown options, `-O2` in one word too, and `--test` without a TEST stop the run. Open: a TEST may reach PRIVATE
    members (seems intended) and `PRG(1, 2, 3)` of a PROGRAM with one input passes.
    After `MOCK x` a TEST or SETUP assigns to x's VAR_OUTPUTs (user, 2026-12-24; test files only, no switch): `checkTestMemberAccess` marks the store
    (`mockedOutput`), without the MOCK the error suggests it. `MockOutputs` (`iec_mock.hpp`) puts the former value back when the next test starts, unless the
    instance is gone. The order is checked as written: a MOCK in an `IF` that does not run still opens the outputs.
  - **6D rules of object orientation** (`oop-rules.ts`): `SUPER()` runs once and in the body only (`SUPER^()` is free), too many arguments, another parameter name in
    an OVERRIDE, and a METHOD and a PROPERTY of one name are errors; under `iec-3` OVERRIDE is required and a METHOD without a specifier is PROTECTED. New switch
    `property_over_method`, TwinCAT only: a PROPERTY may hide an inherited METHOD. Left: a METHOD called without one of its inputs is C0040 in TwinCAT, by name or by position (Probe145); with names it is a warning here.
  - **10A array and STRUCT values:** a member left out of an initializer keeps the default of its TYPE (`a : PT := (x := 5)`), in statements, constants and four
    dimensions too; every store into a subrange is checked. A UNION member starts at 0, also outside its subrange.
  - **10C array and STRUCT refusals:** `w.v` with a variable v, `ARRAY[*, 0..1]` and `=` of two STRUCT types, a base and its derived one too (not measured), are
    errors.
  - **14A EN and ENO:** a declared EN or ENO is the POU's own parameter, and a call with EN FALSE skips the body: a block with `EN : BOOL` and no `:= TRUE` does not
    run for `k()`. New switch `plain_en_eno`, TwinCAT only: the body always runs and only it sets ENO. A positional argument that passes over a VAR_OUTPUT warns, for
    blocks of the sources only (an archive does not keep the order of the sections). A name of a type as a target is an error.
  - **13A number values:** elements, STRUCT and TYPE defaults are typed as a statement is; a REAL stored in an integer is cut and saturates (`1E9` into an INT is
    32767); a negative constant into an unsigned element warns that it wraps. Open, failing in g++: `SEL(b, 1, 2)` into an enumeration, TIME, DATE or STRING,
    `LIMIT(1.5, 2.0, 3.0)` into an enumeration, `f : CO := (IC)` with a constant in parentheses as an enumeration field's default. Wrong values without a word:
    `MAX(l, 9223372036854775808)` with a LINT, `LDATE_TO_LDT(LDATE#9999-12-31)`.
  - **16A dialect values:** `trunc_dint`, `unsigned_not` and `signed_negation` hold in initial values, bounds and constants too, so without `signed_negation`
    `ARRAY[-U..2]` of a UDINT U is refused; access and argument checks reach elements of lists.
  - **17B library checks:** the archive records a global's list, so `GVL.a` and `LA.GVL.a` work (`named_global_lists`, `library_namespaces`); a library may name
    itself; interface inputs, STRING lengths and operands of conversions are checked. Rebuild libraries for the lists. Open, failing in g++: an ARRAY OF an interface
    given to one interface, or an ARRAY OF blocks to an ARRAY OF interfaces; `VAR_GLOBAL pg : INT := gb.M()` with a library's gb; `TO_LWORD(p + 8)`. A positional
    call of a library block that declares VAR_IN_OUT before VAR_INPUT is refused.
  - **18B functions and IL:** `CAL b(5)`, `F 2, 3` and `F(a := 1)` in IL; the date and time helpers check their arguments (`runtime-helpers.ts`); UDINT times DINT
    counts as LINT; ARRAY[*] OF an interface works; `p REF= x` with a global REF_TO is refused, with one of the POU accepted. A BOOL beside a number in `+` or `>`
    warns, an error under `iec-3` and `--strict`. `ud * -1` is unsigned. In IL, wrong values:
    a second `ST` computes the expression again, the accumulator is lost at a jump; a body that starts with `F(a := 1)` is read as ST.
  - **19A values and g++:** EXPT of two integers is the integer `**`; ADR of an unbound REFERENCE TO is NULL, also in an initial value (measured), while REF of it
    still faults; a FOR end past 2**63 or with a comparison counts right; an IL call whose result is dropped runs.
  - **19B returned interfaces and libraries:** an interface that may refer to an instance returned by value is refused (`q := Same(Mk())`, `returned-instances.ts`;
    not through an override called by its base); a call of an undeclared name such as F, R or T is an error; RETAIN inside a library's block is retained. Rebuild
    libraries (`resultRefersTo`).
  - **20A FB_exit:** new switches, both TwinCAT only: `fb_exit` (`__DELETE` runs FB_exit of the block, then of the instances it holds, then of its base;
    `fb-exit.ts`) and `no_new_user_type_arrays` (no `__NEW(T, n)` of a block, STRUCT or UNION; an enumeration and an ARRAY type are taken). Rebuild libraries
    (`fbExit`). Not measured: the order of VAR_INST instances. `SUPER^.FB_exit(...)` in an FB_exit runs the base's body twice, without a warning.
  - **20C tasks, lists and CLI:** SINGLE of a TASK is taken with a warning; a task with only SINGLE, or without INTERVAL, never runs. Two libraries of a group may
    have a list of one name; an option without its value exits 2. Left on purpose: a qualified-only library global is still reached by its internal name (`LT__gq`).
  - **20E generated values:** a PROPERTY can only be the first target of `a := b := x`, in every set; a STRUCT default may name another field, wherever declared (an
    error under `iec-3` and `--strict`), and a constant of the name wins. `s : S := (k := 5)` with `d : INT := k * 2` gives d from k's own default, as TwinCAT does (Probe155, 4026.29: the type's defaults run first, then the named members are stored). Open:
    `x := THIS^.a := 4` is a syntax error; an initializer still runs the FUNCTION in the default it replaces.
  - **20F valid programs refused:** a block's own METHOD goes before a PROGRAM of the name; subranges and aliases beside dates, in SEL and MUX, and derived types for
    a VAR_IN_OUT REFERENCE TO their base are taken (a REFERENCE TO D variable is not, on purpose). `f.kp[1] := 5`, kp a PROPERTY giving a pointer, stays refused, as in XAE (C0018, C0185); XAE also refuses a PROPERTY as an output target (C0247), which is taken here.
- **A field's name in a STRUCT default (switch `sibling_field_defaults`, TwinCAT set only; Probe142, 4026.29):** where a field and a global constant share a name, TwinCAT takes the field, also one declared later;
  Ed. 3 wants a constant expression there, so every other set takes the constant. A field's own name in its default is the global in both. Left: TwinCAT refuses such a name as an ARRAY bound of a field (C0161), taken here as the constant.
- **Merged from the cloud on 2026-12-24, after 20F:** 20B (IL conversion), 20G (valid programs that failed in g++), 21A (binding of instances and ARRAYs, manifest field `inoutPositions`), 21B (missing checks, slow operator chains; a local
  instance returned as an interface is an error now), 23B (IL: line ends, unused operands, deep nesting, pragmas), the outdated docs. Each branch's last commit message is its report. Reviews r1 and r2 of `a1981b65`: their findings are
  packages 24A and 24B (`FINDINGS-NEW.md` 145 to 161 on the branch `cloud-work`).
  Then 20D (values of constants, SEL/MUX/LIMIT of constants have a type, LDATE to LDT warns) and 22A (unbound REFERENCE TO in REF, a power in constant expressions, chained assignment through THIS, SUPER and calls, outputs into a PROPERTY
  of a call result; `THIS(...)` runs the block's own body in every set, as Ed. 3's grammar has it, `THIS^(...)` with `bare_self_caret`). New messages: `i := SEL(b, 1.5, 2.5)` and an INT member in a UDINT ARRAY literal warn (errors under `iec-3`). Review r3 (composites, references,
  calls) found no value worse than on `development`; its gaps and the leftovers of 20D, 22A and 23B are the packages 25A and 25B (`FINDINGS-NEW.md` 162 to 179).
- **ABS and mixed signs (Probe146):** in the TwinCAT set `ABS(ud * d)` is the absolute value of the signed 32-bit result, whichever operand stands first; a pointer plus or minus an offset is never part of the number rules (`addressArithmetic`).
- **TwinCAT 4026.29, measured (Probe148 to 150):** F_TRIG's M starts at TRUE (no edge in a first call with FALSE; Ed. 3 starts it at FALSE); REAL_TO_DWORD and DWORD_TO_REAL call a conversion of the runtime, not a copy of the bits
  (Ed. 3, Table 24: the bits); TON with an LTIME preset is refused (C0032; Ed. 3 overloads TON); BCD_TO_INT, INT_TO_BCD, WORD_BCD_TO_UINT, TO_BIG_ENDIAN and IS_VALID do not exist; LEN of a STRING(40000), MID and DELETE at
  position 0 and STRING_TO_INT('16#FF') build (values not measured). Decided: F_TRIG and the conversions follow Ed. 3 under iec-3 only, each behind a switch (package 29D); when 29B is merged, the TwinCAT set refuses the LTIME preset.
- **A UNION over another library's STRUCT, from a group compile:** its archive carries the STRUCT's UNION helpers (guarded) as one built with `--compile-lib` does (`groupStructsStored` in `type-codegen.ts`). Before, only the STRUCT's own archive
  of that group had them, and beside an archive of that library built apart g++ said "invalid use of incomplete type 'struct strucpp::union_traits<...>'". Each UNION of a library carries them now, not only the first one. Archives must be rebuilt.
- **ADD, SUB, MUL, MOD, AND, OR, XOR of integers with different C++ types** (review r4, finding 2): `ADD(u, u * i)` had no matching template, because the C++ type of a computed operand (`divideAs`, `narrowUnsignedAs`) is not that of its IEC type.
  The runtime takes such operands in their common type (`detail::common_integer_t` in `iec_std_lib.hpp`); calls of one type keep the old templates. Checked with 1465 calls per type and set against the operators. Review r4's finding 1 (the default
  of a TYPE of a long form converted twice) was fixed before (`convertInPlace`).
- **An interface result given an instance of the call** (review r4, finding 1): an error only where nothing that can run after the store may replace it (`src/semantic/store-fate.ts`, by the statement lists; a loop counts whole,
  the other branches of an IF or CASE do not); where a later statement may replace it, a warning, because whether it always does cannot be told.
- **Measured in TwinCAT 4026.29 (Probe147), no change here yet:** a FOR takes a member, an element, `p^` and a PROPERTY as its control variable, and a VAR_IN_OUT `POINTER TO` a base
  block takes a POINTER TO a derived one; ours refuses both (package 26A, each a switch of the TwinCAT set). `x.P[1] := v` through a PROPERTY of type POINTER TO is refused there (C0018, C0185;
  `x.P^ := v` is taken), as ours does: leave that refusal.
- **Merged after 22A:** 22B (`REF` in SEL and MUX of ARRAYs, exact enumeration values past 2^53, a source declaration standing in for an absent library's: a warning) and 23C (deeply nested expressions in milliseconds, one syntax error per place).
  Open from them: a library's enumeration past 2^53 is recorded without its members; `a := SEL(TRUE, FA(), 'abc')` gives two errors.
- **23A merged (front end):** `src/frontend/source-scanner.ts` is the one place that finds comments, pragmas, inline C++ and literals. Two new switches, in the default and the TwinCAT set, off under `iec-3`: `multiline_strings` (a literal over a
  line end) and `empty_constructs` (a CASE without a selection, a STRUCT without a field); TwinCAT takes both (Probes 126 to 133).
- **24A merged (branch `wip/merge-clean`, merged):** a named constant folds in its declared type (`foldIntegerConstant`, `namedLabelValue`, `BoundResolver.constant`); a FOR over a subrange refuses a constant start or end the body
  would see outside the range and checks each value at run time (the end may lie outside when no value does: `2 TO 10 BY 7` in 0..9); a TYPE's own default is checked without a variable of it. ATAN2 of integers: `realAtan2OfInteger`
  (LREAL; an error under `iec-3` and `--strict`, as SIN of an integer).
- **24B merged (branch `wip/merge-clean`, merged):** `{attribute 'qualified_only'}` covers the list's later blocks only with `named_global_lists` in a file of nothing but VAR_GLOBAL blocks; a call that omits an EN declared without an
  initial value warns (`src/semantic/omitted-en.ts`); a global a base's PRIVATE variable has the name of is taken in the derived block; `1 + F(EN := …)` is refused whether or not F declares EN; an FB_init that reads a member block of a
  later instance warns through a METHOD too; INTERVAL from a variable is said to be not supported. Open (package 29D): a library block's omitted EN has no warning, and a library's global under a base's PRIVATE name is still refused.
- **28C merged (branch `wip/merge-clean`, merged):** the CODESYS import reads declarations as text (`declaration-text.ts`) and ZIP entries by size and CRC-32 (`zip-reader.ts`; ZIP64 and encrypted files are refused); `parseV23Library` and
  `parseV3Library` return `errors`. METHOD, PROPERTY, INTERFACE and ACTION objects are not imported, with a warning. `oscat-basic` has 562 objects now, with FT_Profile's body. A V2.3 block named `Public` is refused; XAE does not take the name as a type either (C0031).
- **29A merged (branch `wip/merge-clean`, merged):** INSERT and REPLACE cut the end at the longest length, also of a WSTRING; STRING_TO_* read the text of a literal (`16#FF`, `1_000`) and nothing else, so 'inf' and 'nan' give 0;
  a number past a date's range no longer overflows; LEN and FIND stop at 32767, with a warning at each longer STRING. A type prefix (`INT#5`) is still not read by the number conversions.
- **27A merged (branch `wip/merge-clean`, merged):** the REPL shows pointers and constants read-only, reads numbers whole with their range, runs tasks due together by PRIORITY; a TASK with INTERVAL T#0s is not started (its TaskInstance has
  no programs, for a host too). `CompileResult.lineMap` and `headerLineMap` hold the first source's lines only. Open (package 31E): `force` of a STRING, and variables of an alias or enumeration type.
- **25B, 27B, 27C and 28A merged (branch `wip/merge-clean`, merged):**
  - 27B: the retain image has format 3 (32-bit lengths, strings in full); its layout hash holds subrange bounds, enumeration values and string lengths. **Values stored by an earlier build are discarded once**, and again when one of these changes.
    `generated_debug.cpp` and the runtime headers must come from one version. Open: qualifiers of a file-level VAR_GLOBAL are not checked; on an AVR `iec_retain.hpp` reads `retain_vars[]` (flash) as plain memory (read, not run).
  - 28A: a constant from `-D`, `library.json` or the API is a DINT, or LINT past it, under its upper-case name; `-D N=1.5` is a pragma define only. 27C: feature `task_without_priority` (default and TwinCAT sets, off under iec-3).
    `TO_LTIME(q)` of a POINTER TO TIME: TwinCAT set only, feature `pointer_time_conversions` (default and iec-3 refuse it).
  - 25B: item 179 left: `s1 : S := (a := 3)` still runs the default of `a` when it calls a FUNCTION. To decide first: whether `j := k + 10` in a block given `(k := 5)` sees the default of k (today) or 5.
- **29C merged (branch `wip/merge-clean`, merged):** the BCD conversions (Table 22), TO/FROM_BIG/LITTLE_ENDIAN (Table 37), IS_VALID and IS_VALID_BCD (Table 39), in every set without a switch (they are Ed. 3; TwinCAT 4026 does not have them).
  An invalid BCD digit gives 0. `a := MOVE(b)` of two ARRAYs with other bounds is an error, as `a := b` is.
- **28B merged (branch `wip/merge-clean`, merged):** `lineMap` and `headerLineMap` hold the first source only; `CompileResult.lineMapsByFile` has the maps of every source. New `memberName` and `memberKind` in the JSON of `--check`.
  Sorting goes by code (`byCode`), not by locale. `-O 1`, `-O 2` and `--source-comments` do nothing and say so. Left: package 34A.
- **29B, 30A and 31E merged (branch `wip/merge-clean`, merged):** left points and new findings are package 35A.
  - 29B: an LTIME preset of TON, TOF or TP that does not fit a TIME is an error, one not known to fit a warning naming LTON. IL `S` and `R` on an instance store the accumulator and call the block. Rebuild `iec-standard-fb` (timer.st changed).
  - 30A: with `--build`, `-O` goes to g++; `-o` takes any extension and never names an input; two modes in one command are an error (exit 2). `--test --json` has warnings in `diagnostics`: a reader must look at `severity`.
    A bisect must skip 88a7ac8, which does not compile.
  - 31E: the REPL shows and forces STRING, aliases, subranges and enumerations. PUBLIC, PRIVATE and PROTECTED stay no names: accepting them needs `contextual_keyword_names` to list them.
- **26A merged (branch `wip/merge-clean`, merged):** three features of the TwinCAT set only, off by default and under iec-3: `for_any_variable` (FOR over a member, element, `p^` or PROPERTY), `derived_pointer_inouts`,
  `no_positional_block_arguments` (`fb(4)` and `THIS^(4)` are errors, as in TwinCAT 4024.79 and 4026.29, Probe152; METHODs and FUNCTIONs take unnamed arguments there; IL `CAL f(3, TRUE)` is refused too, not measured: XAE loads no IL written as text). An archive holds an enumeration value past 2^53 as decimal digits: an older compiler misreads it.
- **25A, 31B, 31D and 32A merged (branch `wip/merge-clean`, merged):** what they left is package 38A.
  - 25A: bindings of unlike kinds (a subrange given an ARRAY, an INTERFACE as a number) are refused in assignments, inputs, outputs and REF=; a variable over 2,000,000,000 bytes is an error (`variable-sizes.ts`).
  - 31B: a CASE label the selector's computed type cannot hold never matches, with a warning; TwinCAT refuses such a label or bound (C0032, Probe153). An alias or subrange of UINT counts as UINT in arithmetic, so `i := 9 - a` warns now.
  - 31D: a REAL stored through an alias, a pointer or a list saturates as in a plain store; a default holds what its constant holds after its own store.
  - 32A: `--dialect iec-3` with the TwinCAT features is not the TwinCAT set: tests take `tests/support/twincat-profile.ts`. A ULINT divided by a named signed constant that is not negative goes by value,
    in the TwinCAT set as LINT with a warning (TwinCAT 4026.29, Probe153: `ul / kt`, `ul MOD kt`, `ul / (kt * 2)`; only the literal `ul / 10` stays unsigned).
- **34A merged (branch `wip/merge-clean`, merged):** the tree of an IL body has the IL's positions (`il-positions.ts`), a parse error has `endLine` and `endColumn`, messages show names as declared (`declared-spellings.ts`), and
  `--check` gives the "is not debuggable" and "is retained in part" warnings of a build. Two TYPEs, POUs or INTERFACEs of one name are ordered by file name and place; two VAR_GLOBALs and a TYPE holding itself still depend on the order of the files.
- **29D and 33A merged (branch `wip/merge-clean`, merged):** what they left is package 40C.
  - 29D: switches `bit_conversions_by_value` (REAL_TO_DWORD and the like convert the value; without it they copy the bits, Table 24) and `no_first_falling_edge` (F_TRIG starts with M TRUE), both in the default and the TwinCAT set.
    A library keeps the form it was compiled with. The names in the default of an unused TYPE are checked; impossible dates in CONCAT_DATE and the like warn (`calendar-parts.ts`).
  - 33A: `TO_TIME(p)` of a pointer and RETAIN with CONSTANT in a FUNCTION_BLOCK are errors; MAX(r, lr) of a REAL and an LREAL is an LREAL, with a warning for a REAL target. A captured force holds its variable until its instance takes it over.
- **Two inline enumerations of a POU with a common value name (TwinCAT 4026.29, Probe154):** TwinCAT takes the number of the enumeration declared last, also for a variable of the other; we take the variable's own, with a warning
  in the TwinCAT set (40A, `warnLaterEnumValues`, gated by `enum_as_number`; only the assignment, the CASE and the comparison were measured).
- **31A, 31C, 35A, 36A, 37A, 37B, 40A and 40C merged (branch `wip/merge-clean`, merged):** what they left is packages 41C, 42C and 43A.
  - 31A: arithmetic of narrow unsigned operands that may go below 0 is typed as signed (`signedAs`), a 32-bit integer with a wider constant as LINT. ULINT and LINT add and subtract as LINT in either order (`lintWithUlint`), as in TwinCAT (Probe179: C0196, then C0197).
  - 31C: a constant outside a subrange is an error for REAL constants, arguments and VAR_IN_OUT CONSTANT too; narrowing into a subrange input warns.
  - 35A: the default of a STRUCT field is typed as a statement (`fieldDefaultScope`), so `y : INT := d` of a DINT field warns; STRING_TO_BOOL reads the whole text (`TRUE` or `1`). Item 308 (LTIME preset of a TIME timer) is an error in the TwinCAT set (42C).
  - 36A: a node the compiler makes is marked `made`, and queries skip it. `STRING(N)` with N both an enumeration value and a build constant is refused.
  - 37A: a REFERENCE TO given to a VAR_IN_OUT is bound, not copied, where the types are the same; the result of a call is stored after its outputs.
  - 37B: a pointer is no longer typed as what it points to; `REFERENCE TO POINTER TO` works. `q - p` is an INT for every pointee.
  - 40A: a CASE range ends where the selector's type does, with a warning, in every set. 40C: TO_STRING, TO_WSTRING and TO_BOOL of an address warn; `strucpp_force_capture` returns 5 also while a global's lock is held.
- **A default that completes a list (`addWrittenNodes`, `type-defaults.ts`, `wip/merge-clean`):** a TEST's own variable K was read in a TYPE's default K where an earlier pass had completed the list. Test: `cli-test-type-defaults`.
  - 30B: the blocks of a test file stand in any order; a CONFIGURATION's constant is a bound in a test; large variables of a TEST are on the heap; MOCK reaches a block through its base.
  - 44B: a member of a PROGRAM (`MAIN.x`) has its declared type in statements and tests (`headSymbol`, `type-checker.ts`): checks and warnings as for a STRUCT member. Left: items 468 to 471.
  - 40B: the POU's own result is checked and copied as a local variable is: a type mismatch is a warning with a copy, under iec-3 an error. VAR_STAT is ready before the global instances. Left: package 45A.
  - 41D: after `MOCK x` a TEST or SETUP writes x's outputs, in every set, no switch. The order is checked as written, not as run. Left: package 45A; branches that join (`IF n < 1 THEN n := 1; END_IF`) still warn before a FOR, on purpose.
  - 41A: named arguments of a standard function run as written; the edge of an inherited input is computed in the derived block too (a base from an older archive: rebuild the library; not where a METHOD, ACTION or PROPERTY calls SUPER^()). Left: package 46A.
  - 39A: archives name a dependency's declarations as declared (`S__LA`), so single and group builds mix; some get formatVersion 5; archives with items 347 or 351 are to be compiled again. A METHOD that hides a type is taken now.
  - 39B: an archive records what it was compiled with (`uses`, `declaration-digest.ts`): a dependency that declares it otherwise now is an error for a program, a warning for a library being compiled. Names of both spellings are mapped back (`declaredNamesOf`; 39A and 39B clashed there).
  - 41B, 42A: Instruction List operands, stores and calls; `w OR NOT 255` takes NOT in the width of `w`; S and R check the accumulator. Not measured in TwinCAT: S and R of a non-BOOL, CAL of a FUNCTION.
  - 41C: `-ud` of a UDINT is by value in the default set and iec-3 (constants still fold as unsigned: item 465); `--strict` refuses a DINT into a subrange of INT.
  - 42B: each call in an index, address or copied in-out runs once, in written order; a getter's effects are in the archive (rebuild libraries to have them).
  - 44A: start-up: `lookahead.ts` builds the parser's tables with a hash on first use, keywords are looked up by word. 71,892 parses and 1,326 compilations equal to before. `STLexer` and `TestLexer` are no longer exported.
- **Review r8 (the merges up to 1fa2af8e):** a selection or MOVE of an unsigned difference (`F(MAX(us - 5, us - 6))` with an INT
  subrange) faulted in the TwinCAT set; it is cut to the base type first now, as TwinCAT does (Probe168; `selectedDifferenceOf` in
  `ast-utils.ts`, item 509). `ur := ud - 5` with a UINT subrange stays an error: C0032 in TwinCAT too (Probe167). TwinCAT also refuses the plain
  `u := ud - 5` and `ur := ud`, which are warnings here. Left: an archive with digests built before the edge of an input joined them (cde99084)
  is refused once; only unmerged builds wrote such archives, so rebuild them. Gaps found: items 516 to 518.
- **Review r6 (31A, 31C, 35A, 36A, 37A, 37B):** `(us - ui) - (-ud)` is wrong in the default set and iec-3 (regression, fixed by 45A). `F(ui - 5)` with an INT subrange faults in the TwinCAT set; measured (Probe160): TwinCAT cuts it to the base type first, so -2 is in range (item 460, package 47B).
- **Names and VAR_TEMP a block inherits (items 472 to 475 of hunt 27, fixed in `wip/merge-clean`):** a member of an inherited variable named like an enumeration, a library block's variable that hides a PROPERTY of its base (`ownLibraryVariable`, `symbol-table.ts`), and
  `SUPER^()`, which sets the base's VAR_TEMP back at each call now, in a METHOD too. Measured (Probe162, 4026.29): TwinCAT knows a block's VAR_TEMP in its own body only, not in derived blocks or METHODs; we take that access as an extension. Test: `inherited-member-names-e2e`.
- **Overflow checks on Windows:** `platformSanitizerFlags` (`test-helpers.ts`) runs UBSan by trapping there, as MinGW has no `libubsan`; tests that ask for AddressSanitizer alone still fail to link there and run in the cloud.
- **IL and comments (498, regression of 41B, fixed):** an instruction may begin after the end of a comment over lines; Ed. 3 asks for a new line only (`isFinished`, `il-parser.ts`).
- **42C, two switches, TwinCAT set only:** `enum_bit_patterns` (`(A := 16#FFFF) INT` stores -1, measured) and `no_ltime_timer_presets` (an LTIME preset of a TIME timer is an error).
  Not measured: a member without a value counts on from the stored one (`(A := 16#FFFF, B) INT`: B is 0). `markFunctionsPastPrivate` lets a name mean the FUNCTION a base's PRIVATE METHOD would hide. Left: items 491 to 493.
- **46A:** the terms of an address sum are computed once, left to right (`adrArithmetic`); a FOR over a member, element, `p^` or PROPERTY is checked as a plain one is, so new warnings (errors under `--strict`) are possible; a bit store binds its element once. Its accessor effects are those of 42B. Left: items 494 to 497.
- **47A:** one walk, `resultPath` (`type-checker.ts`), says whether what follows a call is a variable or a copy; a store to a copy is refused, also through a REFERENCE TO PROPERTY of a block a PROPERTY gives by value (501; TwinCAT refuses it too, Probe163), and `r : REFERENCE TO INT REF= f.Rf().v` is taken in a declaration (503). Refused on purpose, as TwinCAT does: `ADR(f.Ri())`, `OUTP(f.Rf().v)`, `SEL(..)^`. Left: items 505 and 507.
- **45A:** a difference that may be below 0 beside a signed operand is computed as LINT in the default set and iec-3 (the regression of review r6); a value outside a subrange faults at the call that takes it; static definitions of a library block have their own chunk (rebuild libraries with VAR_STAT). Left: item 508.
- **47B:** a TwinCAT unsigned difference is cut to the subrange's base type before the range check (`unsignedDifferenceOf`; measured for INT, Probe160; other bases by the same rule); a difference wider than the base is an error. Names shared by libraries: one TYPE per library, `LA.g` past a local g, members renamed apart.
  An IL call reads its arguments in the order written (305, IL gave 905; `restoreArguments`, `il-accumulators.ts`). A condition `a AND 255` of a subrange is an error, as of an INT. Left: items 509 to 512.
- **Hidden METHOD for an INTERFACE (user, 2026-12-25; `method_under_property`):** a METHOD an inherited PROPERTY hides provides the METHOD of an INTERFACE, also inherited or declared again; `i.Rst()` runs it, `b.Rst()` stays refused (XAE Probe161, Probe164: PRIVATE C0321, other signature C0089 or C0094).
  It keeps an internal name, `MethodDeclaration.hiddenName` its declared one; `emitInheritedInterfaceOverrides` forwards to it. Not known: one a library block hides without the INTERFACE, for a program's block that adds it (the manifest leaves it out).
- **Review r7 is read:** a changed R_EDGE or F_EDGE of a library block's input makes its derived blocks out of date (`declaration-digest.ts`); its other two regressions were fixed before.
- **SEL and MUX of mixed signs (508):** a signed input beside an unsigned one of 32 bits or more keeps its value: taken as LINT, in the TwinCAT set in the signed type of their width (XAE Probe165 converts UDINT to DINT, ULINT to LINT). A ULINT beside a signed input warns elsewhere. Narrower ones are by value; TwinCAT takes UINT beside SINT as INT, we do not. Test `signed-beside-unsigned-selection-e2e.test.ts`.
- **FOR with a REAL step (494):** its sign is tested at run time. Ed. 3 and TwinCAT refuse such a step (C0032, Probe171); we warn, in `iec-3` an error. Storing each step as `d := d + x` does was tried and dropped: from 2^24 on a REAL sum does not move a DINT and the loop never ends. A step past a narrow type wraps in a variable and saturates in a member. Test `real-step-for-e2e.test.ts`.
- **`-U` of a 32-bit unsigned constant (465):** folded by value in bounds, as a statement computes it; signed in its width with `signed_negation`.
- **BOOL stored in an integer or REAL (507, branch `fix/bool-conversions`, merged):** `i := b`, `f(q => i)`, `ENO => i`, `i : INT := TRUE` had no message. Ed. 3 Figures 11 and 12 convert a BOOL implicitly to bit strings only: an error in `iec-3`, a warning in the default and TwinCAT sets (`reportBoolAsNumber`). TwinCAT gives C0032 (Probe170), also for BOOL into BYTE or WORD, which has no message here; kept a warning as other narrowing stores are. No switch: it is the rule of Ed. 3. Test `bool-as-number.test.ts`.
- **Three small findings (branch `fix/inherited-edges`, merged):** (499) a derived block's body that reads an inherited edge input warns when a METHOD, ACTION or PROPERTY of it runs the base's body: only that body computes the edge then, since such a METHOD may be a cycle of its own. (469) `p^()` through an alias of REF_TO a value that is no block is refused; it compiled and did nothing. (520) SEL and MUX of mixed signs have the type LINT in the default and `iec-3` sets, so a CASE takes them and a store into a narrower type warns.
- **Names of a base in a derived block (same branch):** a member of a derived block may have the name of a PRIVATE variable or METHOD of a base (482, 484), of its base block (477) or a base's VAR_TEMP renamed in C++ (478); a block may be named like a variable it inherits (476: written `FA::MOTOR`, `hiddenMemberQualifier`); `SUPER^` with an index or bit works in a GET (481); an ABSTRACT block (479) and an INTERFACE that joins two others (480) get the forwarding overrides. A variable named like an inherited ACTION warns, as for a METHOD (488). Tests: `hidden-base-names-e2e.test.ts`. A PROPERTY named like a PRIVATE variable of the base is taken too (483, branch `fix/small-refusals`). Left: a variable named like a base's PRIVATE PROPERTY is refused where a block below or an instance reads it (485: the PROPERTY lookups of the checks and the code generator each come before the nearer variable), 486, 487.
- **Small refusals (branch `fix/small-refusals`, merged):** `MAIN.f(v := 1)` of a block instance f of another PROGRAM is taken with `program_methods` (468); without the feature such a call of a name that is no METHOD or ACTION is refused, it reached g++. `THIS^.rp^.x` through a REFERENCE TO an alias of POINTER TO is taken (462), `SEL(b, 0, 0)` into a POINTER TO is taken as 0 is (492), `__DELETE(w.3)` is refused (471). The text of `signed_negation` says what a 32-bit integer does without it (464). Tests: `program-instance-call-e2e.test.ts`.
- **Whole values and SEL (same branch):** a text or NULL stored in an ARRAY, NULL in a block or STRUCT, an ARRAY compared with a reference and an ARRAY as a FOR bound are refused; they reached g++ (470, `whole-value-mismatch.test.ts`). SEL and MUX warn in the TwinCAT set when an unsigned input is taken as signed beside a signed one, as MAX does (521, `selected-sign-warning.test.ts`).
- **Library names (branch `fix/library-names`, merged):** a library's FUNCTION named with its namespace but not called (`r := LA.B_F`) is refused as the bare name is; it reached g++ (510, `library-function-name.test.ts`). Left: a library's global `Sqrt` is `SQRT_` in C++ and is looked up by that name, so another library's FUNCTION `Sqrt_` is refused as not callable (511); letting the FUNCTION take the name breaks `LC.Sqrt`, so the fix belongs in `clash-renames.ts`.
- **VAR_TEMP of a block in a METHOD or PROPERTY (same branch):** an error in every set, as in Ed. 3 (6.6.5) and XAE (C0046, probe of 2026-12-25); it was taken and kept its value between calls (490, `block-temp-in-method.test.ts`). An ACTION still reaches it. The same probes: XAE says nothing of an override with another default value (489, left); an ABSTRACT METHOD named like an inherited PROPERTY cannot be called in XAE (517: the refusal is right, its wording is not); a PROPERTY of an INTERFACE whose GET and SET come from two levels builds in XAE and builds here too now (486: `validateImplementedProperties`, `emitInheritedInterfaceOverrides`; cases in `hidden-base-names-e2e.test.ts`). The refusal of a METHOD named like its block that overrides a library's names the library (487; the refusal itself stays).
- **Bare `PT` in a block derived from a timer (same branch):** an LTIME stored in it is refused with `no_ltime_timer_presets` as `THIS^.PT` is (491, `isTimerPresetTakingLtime`).
- **Access specifiers of GET, SET and declarations, and `:= ()` (branch `fix/function-first-output`, merged):** a collections library in the wild had 200 errors, nearly all from forms the parser did not take, each built in XAE 4026 first (Probe182, Probe183). `SET PROTECTED` (feature `accessor_access_specifiers`, TwinCAT only; `accessorAccess` in `src/semantic/accessor-access.ts`, archive fields `getVisibility` and `setVisibility`); `INTERNAL` after PROGRAM, FUNCTION, FUNCTION_BLOCK, INTERFACE and TYPE in every set, as it is Ed. 3's own (6.9.2); PUBLIC, PRIVATE and PROTECTED there with `pou_access_specifiers`, TwinCAT only; `fb : FB := ()` and `s : ST := ()` with `empty_init_parens`, refused for other types and as a statement, as in XAE. Tests: `declaration-access-e2e.test.ts`.
- **Members through a REFERENCE TO an alias (branch `fix/any-type-alias-reference`, merged):** with `T_Any : __SYSTEM.AnyType` (or an alias of any STRUCT) and `r : REFERENCE TO T_Any`, the checker did not find the type of `r.pValue`: a false "An integer (BYTE) is stored as an address", and C++ that g++ refused where it was given to an `__XWORD` input. `resolveAccessType` (`src/semantic/type-utils.ts`) followed an alias before the REFERENCE TO, not after it. Also fixed: `t - p` with `t` of a POINTER alias was refused (`isAddressTerm`), so was `r^^` through a REFERENCE TO an alias of a POINTER TO POINTER TO, and `rs^.n` of a REFERENCE TO a pointer given to an ANY input. Tests: `reference-to-struct-alias-e2e.test.ts`.
- **`ANY_TO_<type>(x)` and arrays without elements (branch `feature/any-to-conversions`, merged):** two switches, TwinCAT set only. `any_to_conversions`: `ANY_TO_UDINT(x)` is renamed to `TO_UDINT(x)` before anything reads it (`src/semantic/any-conversions.ts`), unless something in scope has the name (a METHOD, also one inherited from a library, a variable, a FUNCTION); Ed. 3 has only `TO_**` (Table 22). `empty_arrays`: `ARRAY[1..0]`, `ARRAY[1..N]` with N = 0; no Ed. 3 sentence allows it (6.4.4.5.1 speaks of index subranges). Measured in XAE on 2026-12-25 (P188, P189; 4026.22 and 4024.79): every form of an empty array is taken without a message, only a value for an element (C0075) and a constant index (C0049) are errors; `ARRAY[5..1]` and `ARRAY[1..-1]` are taken by 4024 and refused by 4026 (C0163), and stay errors here in every set (user, 2026-12-25). `ANY_TO_x` equals `TO_x` for all types; `ANY_TO_TIMEOFDAY`, `_TIME_OF_DAY`, `_DATEANDTIME` and `_DATE_AND_TIME` are unknown to both versions (C0046) and taken here with a warning. An empty array takes no byte, in a STRUCT too: `iec_no_elements` in `iec_array.hpp`, a zero-length array (GNU extension), as an empty `std::array` takes one and moved the fields after it. So `sizeof` can be 0 in generated C++: `std::unique_ptr` refuses such a type (`iec_test_owner` in `iec_test.hpp`) and a division by it needs a guard (`iec_heap_size` in `iec_memory.hpp`). The sizes are TwinCAT's (P191, read from C0049 messages of an array sized by `SIZEOF`): 0 for the array and for a STRUCT of only it, 2 for BYTE, empty BYTE array, BYTE, 16 with an empty LREAL array. `AT %MW10` and `AT %I*` of one are taken by both versions (P190). A constant index outside any ARRAY's bounds (`a[5]`, `a[K]`, `a[E.x]`, behind `^`, members, calls) is an error in every set (`checkConstantIndexes` in `type-checker.ts`; Ed. 3 6.4.4.5.1, C0049 in both versions); it was only a fault at run time. A conversion of a constant (`a[TO_INT(K)]`, `a[REAL_TO_INT(R)]`, nested ones) and a constant of a CONFIGURATION or RESOURCE are followed as well (branch `fix/constant-index-conversions`, merged; `constantConversion`, and `recordConfigurationConstants` in `subrange-values.ts`, which makes them known to every constant folding of the type checker). Measured in XAE 4026 (P192, 35 forms): conversions and `SIZEOF` are computed (C0049); `MIN`, `MAX`, `ABS`, `LIMIT`, `SEL`, `MUX`, `LEN`, shifts, `AND`, `OR`, `XOR`, `NOT` and `K + ONE` are not. So a standard function, `**` or bit operator of a named constant stays a run-time fault on purpose. Left: `a[SIZEOF(x)]` (the size is known to the C++ only) and a REAL halfway between two integers. With it, `constantNamed` in `subrange-values.ts` reads a base block's `VAR CONSTANT` before a global of the same name, for every user of `foldIntegerConstant`. A compiled archive keeps its sizes: a project that raises a library's parameter needs the library compiled again with that value, which is the toolkit's part.
- **`__DELETE(THIS)` works (branch `fix/delete-this`, merged)**, with a warning that TwinCAT 3.1.4026 refuses it (C0072); it passed the check and gave C++ that g++ refused. `__DELETE(THIS^)` and `__DELETE(THIS^.n)` of an INT member did so too and are errors now. Measured in XAE on 2026-12-25: 4024.79 accepts `THIS`, also in the body and in a base's METHOD, 4026 refuses it; both refuse `THIS^` (C0242) and `SUPER`. Decided for accepting: a collections library in the wild has it. **A body that frees its block (branch `fix/delete-during-call`, merged):** `p^(x := 1, y => i)`, also through `p[0]`, a reference, a VAR_IN_OUT or an ACTION, finds the instance once and holds it with `iec_call_guard` (`iec_memory.hpp`): a `__DELETE` meanwhile runs FB_exit at once and gives the memory back when the call has read its outputs. Before, freed memory was read, and a body that changed `p` gave the outputs of another block or a null fault; a getter in the path ran once per statement. The instance is found after the inputs are stored, as an input's expression may change the pointer (before them with EN or a getter in the path). `iec_new` puts a header with the size before each object, so only `iec_delete` may free one. A call that uses nothing of the instance after the body stores ENO first and takes no guard. **FB_exit of a derived block behind a pointer to a base without one runs now:** `iec_new` keeps beside the size a function that runs the FB_exit work of the type it made (`iec_heap_exit` in `iec_memory.hpp`), so the declared type of the pointer does not matter: a bundled block (`TON`) and a library compiled without the feature work too, and no library needs compiling again for it (branch `fix/internal-in-groups`; the empty virtual root of `needsRootExit` is gone). The rule before (only freed) was an assumption; the vendor documentation does not cover the case and it was not measured at run time. Tests: `delete-during-call-e2e.test.ts`.
- **INTERNAL declarations of a library are enforced (branch `feature/internal-members`, merged):** what a library declares `FUNCTION INTERNAL`, `FUNCTION_BLOCK INTERNAL`, `INTERFACE INTERNAL` or `TYPE INTERNAL` is recorded in its archive (`internal`; older archives have none and refuse nothing) and refused to a program in every set (`src/semantic/internal-library-names.ts`, on the name walk of `library-name-uses.ts` that the ambiguous-name warning also uses). Only names written in the compiled source are checked, so a block whose base, fields or parameters are INTERNAL types is used as before. A library that uses another library's is warned with `library_internal_access` (TwinCAT set; user's decision 2026-12-25: such libraries must still build, one by one and with `--compile-libs`), an error without it and under `--strict`. Measured in XAE 4026 (Probe183, 2026-12-25) with INTERNAL items of the installed Tc3_EventLogger: a project's instance, pointer, reference, array, STRUCT, enumeration, INTERFACE, EXTENDS and call by the bare name are C0077/C0046 (unknown), and with the namespace, in IMPLEMENTS, SIZEOF, a FUNCTION's result and `E.value` C0292 (`Cannot access internal object X of library Y`). XAE compiles only blocks MAIN reaches: use every probe block there. No declaration of the 157 installed Beckhoff libraries names another library's INTERNAL item (signatures only, bodies are not readable). The Internal flag in vendor archives does not always mean a refusal (Tc3_Weighing), so a stub generator must not turn it into the keyword. Tests: `library-internal-e2e.test.ts`. **A name that is INTERNAL in one library and open elsewhere means the open one (branch `fix/internal-gaps`, merged):** `hiddenInternalNames` finds such declarations, also those named like a standard function or a bundled block, and `renameClashingDeclarations` renames them to `X__NS` before any name is read, so the library keeps its own `TON`; `withInternalValuesHidden` makes an INTERNAL enumeration that shares a value with an open one qualified-only. **Also in a group and beside `NS.X` (branch `fix/internal-in-groups`):** the lowering follows `NS.X` to the renamed declaration (`renamedBefore`), `hiddenSiblingNames` keeps `planSharedDeclarationNames` from lending a sibling's INTERNAL name, and `settleValuesBesideInternal` sets `defaultEnumType` on a bare value several enumerations have: the library's own, else the only open one. An expected type (`enumType`) goes before it. Bounds and elementary constants are computed by name, so there it is written out as `E#v`. `usesOf` records a renamed declaration under its declared name. A copy taken out of a library (an identical declaration of a sibling or a dependency, `libraryReexports`) counts as the library's own in all of this. A loaded INTERNAL enumeration whose values are hidden is `qualifiedOnly` with `valuesByType`: an expected type still reaches them. In a group the same pass marks each use of a global whose name a value has too (`ownList`, as for a list's own declarations; never spelled `LIST.x`, which a local named like the file would take): the library's own global, else the only one beside INTERNAL values. Beside a copy, another library's enumeration of the name is `besideCopy`, so the bare `E#v` is the copy's in bounds too. A sibling's global that shares its name with a value is also reached as `NS.red` and by VAR_EXTERNAL (renamed to the internal name); without named global lists two libraries' names are separated in a group too; a library's own value wins over a loaded library's global: that global is renamed in the archive for the compile (`globalsBehindOwnValues`), and the group's other libraries follow the rename (a program must still write `E#v`); an alias of an enumeration gives its values in a bound (`E_AL.blue`), the sources' too. A library's own alias of another library's enumeration works as a value, too (its chunk is linked where only a body names it: `aliasBases` in `library-chunks.ts`) and in a bound (`libraryAliases` in `array-bounds.ts`), and `LB.b.red` past a local named like the list `b` (`pastLocal`, a leading dot). The rename of a loaded global also happens beside a sibling's own global of the name, so `LB.red` and `LD.red` both work; `markGlobal` must skip a name with `ownList`, else `LD.red` reads LB's global. Left on purpose: in a group beside a loaded library's global `red`, the library with an open own value `red` keeps the refusal (`write E#red`) where another library of the group uses a bare `red` that could be either. `NS.LIST.x` is marked `namesList`, so a global named like the list does not catch it (silent wrong value before); a block's ACTIONs are lowered with it (`actionsOf`, walkAST does not enter them); `UseCollector` passes on `.red` past a local; `libraryEnumValueTable` has `LIBRARY:TYPE.MEMBER` keys, for a type two libraries declare; `LB.s.t(...)`, an FB in a STRUCT global of a loaded library, is an instance call (`isStructObject`). `settleValuesBesideInternal` renames the VAR_EXTERNALs of every library of a group before it settles any use: a block settled before its base in another library gave a wrong value or a refusal, depending on the order of the sources. A base's VAR_EXTERNAL in another library is not the derived block's: a bare name there is its own library's value, as in single builds. `applySharedDeclarationNames` (names two libraries of a group declare) drops the namespace of `NS.LIST.x`: `keepList` marks it `namesList` where a local or global has the list's name, `NS.LIST.fb(...)` (parsed as a METHOD call) is handled there too, and `.red` is renamed past a local `red`. `NS.x.y` where the library has a global x itself is that global's member y, never its list x's (`isGlobal` in `listPath`), as in single builds. A loaded library's global whose C++ name differs from its chunk's (`shr`: `SHR_`) is linked by `SymbolOwnership.cppGlobals`; before, g++ did not know it where only a library used it. `SHR_` never meets a real `shr_`: `ownGlobalCppNames` avoids the unit's local names, and `takesOthersName` (`library-namespaces.ts`, part of `isRenamedAnyway`) clash-renames a loaded global whose C++ name another declaration or any block's variable has. It is decided once per unit, test files included: decided per block, one block renamed the global and the others still wrote `SHR_`. A bare call `SHR(...)` stays the standard function. **A variable named `X__LB` where a library LB declares X is an error** at its declaration (`refuseVariablesNamedLikeRenames`): it is the C++ name LB's X takes, and it gave wrong values or g++ errors; Ed. 3 6.1.2 and TwinCAT (Probe196: C0009) allow no such name. A test file's own variable of such a name is not checked. **An FB instance hides the standard function of its name (#668):** `sel(i := 1)` and `LB.sel(i := 1)` call the instance, `SEL(TRUE, 1, 2)` beside it is refused. Measured in XAE 4026 (Probe196) with `len`, `concat`, `find`, `left`; TwinCAT takes operator names (`sel`, `shr`, `mux`, `limit`, `max`, ...) for no variable at all. A global that is no instance leaves `SHR(...)` the standard function. **Two lists named like a library (same branch):** each keeps its own C++ name also where a library has a global of the name; `LB.ld.red` is the list ld of lb, not library ld (it silently read `ld.red`); beside a library's global `ld` of an elementary type `LD.x` is library ld's x where it declares one (`reachesPastValue`); `ld.0` is the bit; `ld.K` of a constant K of library ld is that constant, with a warning. It is given for loaded libraries only: the globals of a group's sibling libraries never made `LD.x` a bit. What the review of 2026-12-26 left open is under "Names like a library's" below. Not a bug: an enumeration value bound to a VAR_IN_OUT of a loaded library's FUNCTION is accepted through a copy, as a literal is (`library_inout_arguments`; a group refuses both, its libraries are sources). Not a bug: `STRING[red]` of a bare enumeration value is refused everywhere (`STRING[E.red]` works). **INTERFACE members:** feature `interface_access_specifiers` (TwinCAT set) for `METHOD PUBLIC`/`INTERNAL` in an INTERFACE; Ed. 3 6.6.6.3 has no specifier there. Measured in XAE 4026 (P193 to P195, 2026-12-25): PRIVATE and PROTECTED there are C0281, the block's member must be PUBLIC, INTERNAL is C0321 too (both errors in every set). **A library's block may give an INTERFACE's member as INTERNAL (branch `fix/internal-interface-members`, merged):** a warning with `library_internal_access` for `--compile-lib` and `--compile-libs` (`libraryMayCloseMembers`), an error in a program and under `--strict`; `fb.M()` stays refused to a program. One a block inherits inside its library needs no warning (XAE has none), a PROPERTY that is INTERNAL in both counts as open only when no base of the INTERFACE declares it PUBLIC (not measured), and a program may extend a library's ABSTRACT block that has one. **A redeclared member keeps the base's access without OVERRIDE too (branch `fix/override-access-gap`, merged):** `overrideAccessProblems`; before, only one written OVERRIDE was compared. Measured for METHOD and PROPERTY in 4026.22 and 4024.79 (Probe201, Probe202, 2026-12-26): any other specifier is C0286, none counts as PUBLIC, PRIVATE over PUBLIC passes, and a PRIVATE one is not replaced at all (C0284; here a new member of that name stays accepted without OVERRIDE). Ed. 3 (6.6.5.5) asks for the same specifier, so there is no feature. An error with a selected profile when both blocks are sources; a warning for PRIVATE over PUBLIC, with no profile, in a library that is compiled, and against a loaded library's member recorded as PUBLIC (decoded sources mostly lack PROTECTED). A GET and a SET are compared each on their own with the nearest one they replace (`accessorOverrides`); one with its own specifier follows the same rule (Probe203). Measured 2026-12-26 (Probe197 to Probe200): a METHOD INTERNAL in both is C0321 in 4026.22 and 4024.79, a PROPERTY INTERNAL in both passes 4026.22 and is C0321 in 4024.79; `SaveAsLibrary` saves such a library all the same, which is how Beckhoff's have it, flagged Internal on both sides. A block's member without a specifier for an INTERNAL one is saved with `AccessFlag=None`: the flag is not copied from the INTERFACE, so `fb.M()` is taken as open (a project's call of it was not measured, that needs an installed library). Beyond that, an INTERNAL member of another library's INTERFACE is refused also inside a block that implements it (`checkInterfaceMemberAccess`). **Reading XAE logs:** C0281 and C0321 come without a line number; do not filter on `(line)`. A PRIVATE, PROTECTED or INTERNAL property behind a PROPERTY of pointer or reference type (`h.Ptr^.Q`, `h.Me.Q`) is refused as any other (branch `fix/hidden-property-behind-property`, merged); before, the walk stopped checking there. Of a compiled library's block the POINTER TO of a PROPERTY was lost as well, so `h.Ptr^.nope` passed. **INTERNAL METHOD, PROPERTY, GET and SET** of a library's block follow the same rule (`src/semantic/group-internal.ts`; `SymbolTables.internalAccess` says who compiles): refused to a program, also in a derived block, bare or through `THIS^`/`SUPER^`, and not to be overridden there; a warning to another library. Measured in XAE 4026 (Probe183, 2026-12-25) with `FB_TcArguments.Release` and accessors of `FB_TcDetail`/`FB_TcSourceInfo`: C0292, C0293, and `No override possible on method … with access specifier INTERNAL`. The archive says `internal` beside `visibility: PROTECTED`, which an older compiler reads. Until this change the libraries of one group compile had an error for it.
- **Names like a library's (branch `fix/names-like-a-library`, merged):** a global `ld` of one library beside a library LD. Its members come first, then LD's names; a list `ld` of the library or program that writes the name comes before both, and `LD.ld.x` reaches LD's list past it (`hidden`, `reachesPastValue`, `siblingMember`, `ownListVariable`, `pastOwnList` in `library-namespaces.ts`). `MemberLookup` (`library-member-names.ts`) knows the members of a STRUCT, UNION, block, interface, alias or REFERENCE TO, inherited ones too, in sources and archives; a VAR, PRIVATE or PROTECTED member of a block does not count, and an array or pointer has none. A group asks it before it renames a global two libraries declare (`pastBorrowedGlobal`, `library-shared-declarations.ts`). Before, `ld.red` gave another library's value without a message, and one by one and as a group differed. The step of a FOR written out is renewed like its end (`refreshForHeader`). `MAX(1, 2)` beside a library's block `max` is no dependency on that block (`callsRuntime`, `library-chunks.ts`). Open cases: "Names shared between libraries, open" at the top of State.
- **Value of a FUNCTION without a result (branch `fix/function-first-output`, merged):** `b := F(1)` gives the first VAR_OUTPUT of F, as a METHOD's call already did, with `void_call_results` (default and TwinCAT set; `iec-3` refuses it). Measured in XAE 4026 (Probe183): BOOL and INT outputs, in a store and in an IF; without a VAR_OUTPUT it is refused there too (C0032). `functionFirstOutput` in `type-checker.ts` marks the call (`firstOutputResult`), `firstOutputOfCall` in `codegen.ts` writes it. The declared type of a call's value is `valueTypeOf` / `functionResultType`, never `returnType` alone: a first output that is a POINTER TO or REF_TO was read as its target (review, METHOD calls too). Left: `F(1)^[1]` where the first output is a POINTER TO an unnamed ARRAY is refused with a hint to use a variable (a declared result of that type works, its ARRAY is hoisted to a TYPE). Each accessor of a PROPERTY is looked up at the nearest level that has it (`refuseHiddenProperty`, `validateImplementedProperties`). Tests: `function-first-output-e2e.test.ts`.
- **`pointer_time_conversions`, TwinCAT only (branch `fix/pointer-to-time-conversions`, merged):** `TO_DT(p)`, `TO_LTIME(p)` and the other
  conversions of a POINTER TO to a duration or a date convert the address, with a warning; refused in the default set and iec-3. Measured in XAE 4026: 4 pointer types to 17 types, all accepted without a message (Probe181). A REF_TO stays refused. In g++ `TO_DATE` and `TO_LDATE` of an address (`ADR(b)` too, in every set) now cut to the whole day, like those of a ULINT, and `TO_DATE(p + 8)` compiles.
- **Runtime names in library C++ (branch `fix/runtime-names-in-chunks`, merged; regression of #643):** `IEC_ENUM<E>` in a library's C++ was read as the wrapper of a type `ENUM` of another library (`typesNamedInCpp`), and the clash renaming took the keyword `enum` for it. `isRuntimeWord` (`src/library/cpp-words.ts`) leaves out words in lower case, `IEC_Ptr` and the runtime's upper-case `IEC_` names, in both; a test compares the list with the headers. An archive built between #643 and this fix keeps the false dependency: rebuild it.
- **Open remarks rechecked (branch `fix/open-remarks`, merged):** the about 45 "Open:" remarks of this file were tried here and, where TwinCAT has the form, in XAE (Probe178, Probe179); most were fixed long ago and are deleted. Fixed now: ULINT with LINT (see 31A); a CHAR constant as the value of an enumeration of CHAR; the address of a located CONSTANT is checked. New switches: `required_function_inputs` (default and TwinCAT set: a FUNCTION's input left out of a list with names is an error; `iec-3` takes it, 6.6.1.4) and `constant_bit_access` (`w.K`; default and TwinCAT set, refused under `iec-3`, Table 17). Left: `LIMIT(IN := x, MX := 5)` is refused in every set although Ed. 3 allows it (Table 20). A located CONSTANT is refused by XAE altogether (C0392) and taken here.
- **Last findings of the lists (branch `fix/last-findings`, merged):** `THIS^.u` and `SUPER^.u` of a VAR_TEMP in a METHOD or PROPERTY are refused as the bare `u` is (524; XAE C0037), and the subrange message names the element (`a[...]`, `p^`; 496). Left on purpose: a CASE label outside the selector's type stays a warning (463; XAE has an error where the label's type is wider and a warning where only the sign differs; same decision as for narrowing stores); a VAR_IN_OUT REFERENCE TO is refused by XAE altogether (493); an INTERFACE added to a library block whose METHOD of it is hidden needs a new manifest field (516).
- **Trap: a worktree keeps its own `libs/*.stlib`.** After a branch switch they are those of an older build and tests of bundled blocks fail without a cause in the source. Copy them from a built tree or run `npm run build`.
- **Left on purpose (500):** a library default respelled (`16#5` for `5`) asks for a rebuild of its users. Comparing by value changes the digest of every such declaration, so archives already built would be refused.
- **Trap: tests that call `compile()` without libraries miss the command line's path.** The CLI loads `iec-std-functions.stlib`, and a call then resolves to a library symbol in `type-checker.ts`, another branch than the registry's. SEL and MUX were fixed in one only (2026-12-25). Test standard functions with the library too.
- **Trap: a new test file replaced an old one of the same name (2026-12-25).** 22 tests were gone and every run stayed green; seen only in the diff. Look with `ls` before creating a test file, and read `git diff --stat -- tests` for removed lines before a PR.
- **A ULINT difference beside a signed one (review r8):** outside the TwinCAT set `(ul - 12) < (us - 5)` is computed as LINT, right below 0 and wrong from 2^63 on, with a warning (`warnPastLint`). Right in both ranges needs a comparison at run time that knows whether the subtraction wrapped (item 515).
- **Hunts 20 and 23 to 27 are read:** packages 40A to 42B, 44A and 47A. No new cloud hunts (user, 2026-12-24); an independent reviewer per change is in use again (user, 2026-12-25). Findings without a package: FINDINGS-NEW.md on `cloud-work`, items 461 to 471 and 476 to 490 (hunt 27).
- **Review r5 is read:** R5.1, R5.2, R5.6 and R5.7 are fixed in `wip/merge-clean`, the rest is package 36A. Hunts 21 and 22 are packages 37A, 37B, 39A and 39B. The worst of hunt 22: a library
  compiled against a dependency that changed since keeps its old constants, defaults and argument order without a word.
- **Two private projects built with TwinCAT 4024.79 (copies, 2026-12-24):** the errors our check gives for the PLC code of the one that builds there come from the declarations the toolkit passes, not from the compiler: a constant list of a
  visualization library in plain view, a block without its FB_init, a FUNCTION without one of its inputs.
- **Review r4 is read:** its regressions 1 to 3 are fixed in `fix/cloud-packages`; regression 4 and points 5 to 9 are package 32A. Open findings of 25B, 27B, 27C and 28A are package 33A.
- **Hunts 15 and 19 are in packages 31A to 31E** (`FINDINGS-NEW.md` 264 to 286 on the branch `cloud-work`). The worst: `MUL(y, x + 1.0)` computes `y * x + 1.0` when the argument types differ (also on `development`, since #614).
- **Two faults the full run of `448f78be` found, fixed:** the default of a TYPE of LTIME, LDATE, LTOD or LDT was converted twice (`convertInPlace` keeps no `storedInLongForm`), and `iec_long_store` used `if constexpr` in a runtime header.
- **Local test runs are limited (the user, 2026-12-24):** at most two vitest processes at a time on the user's machine, larger groups go to the cloud containers.
- **Measured and left as it is (TwinCAT 4026.29, 2026-12-24):**
  Generic inputs (Probe134, 15 cases): ANY_BIT takes BOOL and BYTE to LWORD, ANY_DATE takes TIME and TOD, ANY_INT and ANY_NUM take WORD, `THIS` for an ANY input is refused and `THIS^` taken, a member
  of an ANY input can be written from outside: the same here in every case.
  Names (Probe126): TwinCAT refuses ABSTRACT, FINAL, ACTION, CONTINUE, PROPERTY and PERSISTENT as names of variables and fields; the TwinCAT set takes them on purpose, since declarations made from
  compiled libraries hold such names. PUBLIC, PRIVATE, PROTECTED and INTERNAL are refused in both; a field `Protected` in a generated STRUCT is therefore a syntax error (fix it in the generator).
  A METHOD over an inherited PROPERTY (Probe127): TwinCAT declares it without a message but the name stays the PROPERTY's, so the METHOD cannot be called; an error here in every set.
- **`__NEW` needs its attribute in TwinCAT mode (2026-12-24, the user's decision, branch `fix/cloud-packages`, merged):** feature `dynamic_creation_attribute`, on in
  `dialects/twincat3.json` only, a refusing switch: `__NEW` of a FUNCTION_BLOCK, STRUCT or UNION of the sources without `{attribute 'enable_dynamic_creation'}` on that
  very declaration is an error (TwinCAT C0263, measured: a derived type does not inherit it, an alias counts as its target, an ARRAY type and elementary types need none).
  A library's types are not checked: archives do not record the attribute. Left: TwinCAT also refuses `__NEW(ST, n)` of a user-defined type (C0249), accepted here.
  Tests: `tests/semantic/dynamic-creation-attribute.test.ts`; older tests of `__NEW` leave the feature out.
- **Block bodies are bound dynamically (2026-12-24, branch `fix/cloud-packages`, merged):** `p()` through a VAR_IN_OUT, REF_TO, REFERENCE TO or
  POINTER TO of a base ran the base's body for a derived instance, a silent wrong value in every dialect. `operator()` of a block that is not FINAL is now
  virtual (`codegen.ts`, "Execute function block"), as Ed. 3 6.6.7.2.9 rule 4 says and TwinCAT does (measured in its machine code). A library compiled
  before this keeps the base's body until it is rebuilt.
  Known consequence: every block that is not FINAL has a virtual table now, one without METHODs too. MEMSET over such an instance clears it, and the
  next body call through a base (VAR_IN_OUT, reference, pointer) crashes; `d()` on the instance itself still runs. The warning at the MEMSET stays.
- **MIN, MAX, LIMIT, ABS and CASE NOT (2026-12-24, branch `fix/twincat-number-rules`, merged):** with `same_width_comparison` (TwinCAT
  set) MIN, MAX and LIMIT of a signed and an unsigned integer or bit string compare and return the signed type of the widest, 32 bits at least, a typed
  constant (`INT#5`) counting as a variable; an unsigned one beside an untyped negative constant compares as unsigned (`MAX(ud, -1)` is 4294967295)
  (`markSelectionType`, `selectAs`), measured in TwinCAT 4026.29 (Probes 105 and 106); without it they compare unsigned, with a warning, and `iec-3` refuses the mix.
  MIN and MAX of three or more arguments whose first two differ in type no longer fail in g++ (all are compared in their C++ common type).
  Left: TwinCAT compares three arguments pair by pair, so beside a constant past 32 bits a UDINT past DINT is first cut to DINT there; here all are LINT.
  **Unsigned arithmetic (switch `unsigned_arithmetic`, TwinCAT set only; Probes 107, 123, 130 and 132, 4026.29):** `u - u3` and `u * u3` of USINT, UINT, BYTE and WORD are computed as UDINT
  (`narrowUnsignedAs`, `markNarrowUnsigned`): zero-extended into a LINT, LREAL or a comparison with a constant; signed 32 bits once a signed variable or `INT#5` joins; an index, a CASE
  selector and the end of a FOR with a signed variable take it as a DINT. `FOR u := 0 TO n - 1` with n = 0 therefore never ends, as in TwinCAT. By value in the other sets, where `m * m` of two
  16-bit factors is a LINT (it wrapped to a negative number). Test `unsigned-arithmetic-e2e.test.ts`. TwinCAT takes a CASE without a label, a STRUCT without a field and a string over a line end (Probe133).
  **UDINT, DWORD and ULINT beside a signed operand (Probes 134 to 141):** in the TwinCAT set `+ - * /` and MOD of a UDINT or DWORD and a signed variable or typed literal of up to 32 bits are computed
  in 32 bits signed, whichever stands first (`markSignedUdint`); an untyped constant leaves them unsigned, a negative one too (`ud / -1` is 0). Every other set computes them as a LINT, by value (`divideAs`),
  `+` and `-` included. A ULINT or LWORD divided by a signed operand goes by value (`divideByValue`, `iec_quotient`), in the TwinCAT set as LINT; a constant that is not negative divides it without a message, in the TwinCAT set only a literal does.
  AND, OR and XOR of an unsigned operand of up to 32 bits and a signed one are unsigned in the TwinCAT set (`markUnsignedBitwise`). SHR, ROL and ROR of a USINT or UINT sum work in the width of its type in
  every set (ROL and ROR of one failed in g++), SHL keeps 32 bits. Left: TwinCAT's ROL of a wrapped sum leaves bits above the type's width in a LINT; comparisons stay by value.
  The warning of an unsigned difference as a FOR's end stays away where the code before the loop proves it is not below 0 (`for-count-guards.ts`: enclosing
  IF, ELSE, WHILE, an IF that leaves, an assigned constant, any quotient of SIZEOFs) and nothing stores to its variables in between. Left: `IF n < 1 THEN n := 1; END_IF` before the loop is not read as a proof, so that loop still warns.
  New switch `unsigned_abs`, TwinCAT only: ABS of an unsigned difference leaves it unchanged as 32 bits (4294967096 for 100 - 300 of UINTs); by default it is
  200, and of constants in every set. `CASE NOT e OF` of an enumeration (`unsigned_not`) selects by the unsigned number: `NOT ES.e7` of a
  SINT base is 248, not -8 (`unsignedNotSelector`), also in a sum with it. CTU, CTD and CTUD: switch `word_counters`, below. Test `mixed-sign-selection-e2e.test.ts`.
- **Names of values and types (2026-12-24, merged):** (F245) a bare enumeration value that a TYPE or FUNCTION_BLOCK shares its name with (`TYPE E1 : (e0, e1)`) is qualified before the checks (`qualifyValuesNamedAsTypes`: `E1#e1`), unless a variable or member of the name hides it.
  (F241) `libraryConstantTable` gives a constant's type through the library's aliases and subranges, so `iec-3` refuses `K AND 4` in a bound as in the sources. (F249) `registerLibrarySymbols` takes the archive's dependencies: in a manifest a plain `EA` beside an own `EA` with a `cppName` is the dependency's.
  From batch 6's review: a REFERENCE TO a STRUCT does not bind a derived one whose first BIT member shares a byte with the base's last (`sharesBitStorage`); `F(REF(a))` binds an ARRAY; REF_TO an alias of an enumeration is compared as the enumeration; `COLOR.red` of a global STRUCT is its member.
  Open from it: `s.pw^.1` with a member of an alias of POINTER TO; a constant ARRAY of a library's type in a bound (`ARRAY[0..KA[0]]`); g++ errors for `F(a1)` of a REFERENCE TO ARRAY input, `FK(x)` with x a REFERENCE TO an INTERFACE, `g(o => e)` with a REFERENCE TO output into a plain enumeration, `p^.kw` and `w.kb` with a named bit, `COLOR.a` of a library's global.
  (F250) `displayInlineTypes` drops an article before "the inline enumeration of". Test: `names-of-values-and-types-e2e`.
- **Mocks, bounds and reference inputs (2026-12-24, branch `fix/findings-mocks-and-bounds`, merged):** (F186) a mocked result outside the FUNCTION's subrange faults as its own store does (`emitMockedResult`). (F183) warnings of a test file's code generation are printed (`TestMainGenOptions.onWarning`). (F182) a bare value of an inline and a declared enumeration in a test file is its target's (`settleTestInlineMembers`).
  (F200) an element of a constant ARRAY, or a STRUCT member, of an enumeration without a written value has the enumeration's default in bounds (`enumDefault`). (F201) `iec-3` and `--strict` refuse AND, OR, XOR, NOT, SHL, SHR, ROL and ROR of integers in bounds as in statements (`integerBitOperands`; an unsigned SHL stays accepted, as there).
  An FB_init argument for a REFERENCE TO input is checked as a call's (an expression was a g++ error, a literal bound a temporary), and the value of a PROPERTY is refused for every REFERENCE TO input. `__QUERYINTERFACE(q, g)` with a REFERENCE TO destination builds; a library records its `VAR_INPUT CONSTANT` (`readOnly`), read-only in a derived block.
  Not a bug: `c := p^` of another type warns where `c := i` is refused (`softenDereferencedStore`, on purpose); `STRING(Bb)` of a bare enumeration value is refused (pinned by `s21-item-127-names-constants`), `STRING(E.Bb)` works. A chain of 500 METHODs each calling the next overflows the compiler's stack. Test: `mocks-bounds-and-reference-inputs-e2e`.
  Open from its review: (F235) in a test file, a value an inline and a declared enumeration share still takes the inline one in `ASSERT_EQ(e, Aa)`, `MOCK_FUNCTION F RETURNS Aa`, `SEL(..., Aa, Cc)`, a PROPERTY store, and where a library declares the enumeration. There `v := e1` of an INT v is refused too where a TYPE is named `E1` (`qualifyValuesNamedAsTypes` does not run on test files).
- **Audit of `iec-3` (2026-12-23, asked for by the user):** every program of the unit and end-to-end tests (and a corpus of 6602) compiled as plain
  `iec-3` by the compiler before this work (`2536610`) and by the current one. It found two forms
  accepted without a switch, both now behind one: the keywords `ACTION`, `CONTINUE`, `ABSTRACT`, `FINAL`, `AND`, `OR`, `XOR`, `NOT` and `MOD` as names
  (`contextual_keyword_names`; the operators were accepted before this work too), and an alias for its type in a METHOD's signature
  (`differing_signatures`, `signatureKey`). What else `iec-3` accepts newly is a corrected error of the compiler. The audit compares errors, not
  values, and leaves out what only a run shows. `declaration-keyword-names.test.ts` goes through the whole keyword table. Every id of
  `FEATURES` is in `dialects/twincat3.json` but `conditional_return` (CODESYS only).
- **Init arguments for each array element (PR #609):** `ARRAY[0..1] OF FB[(1, 2), (3, 4)]`, row by row, with
  `fb_init`; each argument has its `initElement`, the declaration its `fbInitLists` (`initArgumentLists`, `fb-init.ts`; `fbInitInstanceLines`,
  `codegen.ts`). TwinCAT refuses another number of lists (C0395) and accepts one list on a single instance. Tests:
  `twincat-project-forms.test.ts`, `init-argument-lists-e2e.test.ts`.
- **More forms of the third project and its library (F113 to F118, PR #608):** (F113) a library TYPE with a
  `cppName` was two types, one per name: every value of it was an "Ambiguous enum member" and a STRUCT of it did not fit its own library's
  inputs. Both names now give the type named as emitted (`library-loader.ts`, `emittedLibraryTypeName`, `type-checker.ts`), and the values
  of an enumeration whose name an earlier library has are reached through the namespace only (`declaredName`, `firstLibraryValues`). (F114) `NS.Value` names an enumeration
  value without its TYPE (`library_namespaces`, `nameEnumeration`, `library-namespaces.ts`). (F115) what a block's own interface PROPERTY returns
  is an instance: `P.x`, `P.x := v`, `P.Q.M()`, also through THIS^ and SUPER^ (`instanceObject`, `codegen.ts`); a getter returning a library
  interface runs as a method (`namesInterface`, `lower-accessor-locals.ts`). (F116) a block's PROPERTY goes before a global, TYPE or enumeration value of
  its name (`own-property-names.ts`), and a variable named like an enumeration TYPE may be a STRUCT. (F117) a REFERENCE TO STRING(n) refers to a string
  of another length (new switch `string_reference_lengths`, TwinCAT only): strings start alike and end at a NUL, so it is the same variable
  seen with another length. (F118) `p^ := q^` and stores through such a reference copy up to the NUL (`iec_store_string`): a whole copy
  overwrote what follows a shorter variable. A string literal for such an input
  refers to a copy that is never freed (new switch `literal_references`, TwinCAT only, branch `fix/findings-forms-4`, `literal-references-e2e.test.ts`).
  Tests: `interface-properties`, `library-type-names`, `string-reference-lengths` (`-e2e.test.ts`).
  With its real library sources the project's library has no compiler gap left; what remains comes from declarations its stub packs lack.
- **What initial values read (F102 to F105, PR #608):** a METHOD's own input or local is no longer taken
  for the block's variable of its name (a regression of `fix/findings-review-4`), a REFERENCE TO bound to `a[i]` waits for a later `i`,
  accessors with variables are looked into, and `pp^^` counts what each pointer points to (`initial-value-order.ts`). Test:
  `initial-value-reads-e2e.test.ts`.
- **The sixth review (F101, F106 to F112, PR #608):** `.gx` in a library's code where a local or PROPERTY has
  that name is a dependency of its chunk (`listedGlobalName`, `library-chunks.ts`); an alias of another library's enumeration keeps its
  default (`enumAliasDefault`) and types a library's global (`settleLibraryAliases`); a METHOD input default `ADR(K)` of a block's constant
  points to a static copy (`lower-input-defaults.ts`), and one reaching `a[i]` or `s.k` of a base block from a library names the member
  (`generateVariableExpression`); `f : FI := (a := Cnt())` with an own METHOD (`namesLocalVariable`); a returned REFERENCE TO passed as a value,
  `VI(f.GI())`, `ABS(f.GI())` (`readReturnedReferences`); `q : POINTER TO INT := G()` and `q3 : PA := q` with PA an alias of POINTER TO ARRAY.
  Test: `library-and-default-values-e2e.test.ts`. `NOT 1` as a BOOL field's default was TRUE (`notToCpp`, `type-codegen.ts`, fixed in
  `fix/findings-review-2`).
- **VAR_INST initial values (F99, F100, PR #608):** a METHOD's VAR_INST initial value reads the
  VAR_INST names of that METHOD, a later one too: the members are declared in the order they read each other
  (`collectVarInstMembers`, `nameVarInst`, `codegen.ts`). Before, the C++ named the bare variable and failed in g++. Test:
  `var-inst-initial-values-e2e.test.ts`.
- **Indices and in/outs named once (F80, F92, PR #608):** `b[Nx()] S= v`, `R=` and
  `a := b[Nx()] := v` compute the index once (`computedOnce`, `shareIndices`, `ast-builder.ts`; `generateOnceComputed`, `codegen.ts`), and
  two in/outs of a call bound to one variable by copy share the copy (`sharesInOutCopy`). Not covered: one of them bound by reference.
  Test: `targets-evaluated-once-e2e.test.ts`.
- **Results and names of libraries (F74, F78, F85, F88 to F91, PR #605):** a call returning
  REFERENCE TO is a variable itself: `f.GI() := 9` (with `call_result_access`; `wholeCallResult`, `ast.ts`) and `FIO(f.GI())`; an archive
  records it for a FUNCTION too (`returnReferenceKind`). The value of a member given twice that is not kept is still checked
  (`overridden`). `REF(A1)` and `ADR((A1))` of an enumeration value have a message. An ARRAY bound may be `LA.E.V0`
  (`libraryEnumMember`), and returned pointers may be subtracted (`IEC_Ptr operator-`). An alias of another library's enumeration is that
  enumeration (`settleLibraryAliases`). A METHOD reads its block's PROPERTY before an enumeration value, type or global of the name. A
  program that only calls a METHOD of a library's global pulls that global in (`src/index.ts`). Tests:
  `findings-names-and-results.test.ts`; `returned-reference-stores`, `returned-pointer-differences`, `properties-named-as-enum-values`,
  `repeated-structure-members`, `library-enum-alias-across-libraries`, `library-global-method-call` (`-e2e.test.ts`).
- **Initial values of pointers (F83, F84, PR #604):** a POINTER TO's initial value is checked as
  `p := value` is (`checkPointerInitialValue`, `type-checker.ts`): another pointer, `ADR(x) + 2`, a call, a PVOID, also array elements and
  globals; a named constant's stays refused. `l : LWORD := p` works too. A member behind a returned REFERENCE TO is bound to an in/out as a
  variable (`reachesResultTarget`). An initial value naming an enumeration value took a variable of that name declared later, since
  `fix/findings-initial-values` (`enumeratorAmong`, `codegen.ts`). An output the callee never writes gives the caller its default, 0, not
  the caller's old value: `s16-missing-checks-e2e` expected the old value.
- **Returned pointers (F76, F77, PR #600):** pointer and reference members behind a returned
  pointer (`f.GS()^.p := ADR(i)`, `f.GS()^.ps^.k`, `f.GS()^.pa^[1]`) are typed and stored as on a pointer variable (`inferCallResultAccessType`,
  `storeType` on the node); a METHOD returning POINTER TO a subrange no longer range-checks the address, and a store through it is checked.
  Still refused with a message, assign the pointer to a variable first: `f.GS()^.ps[1]` and a character of a STRING there. Tests:
  `returned-pointer-members-e2e.test.ts`.
- **Initial values naming other variables (F75, F79, PR #602):** a value naming a variable declared
  later uses that variable's initial value, in a FUNCTION as before and now in a FUNCTION_BLOCK or PROGRAM too, where it read uninitialized
  memory (`initial-value-order.ts`, stored in the constructor's body); variables naming each other in a cycle start at the type's default.
  TwinCAT accepts all of these (probe of 2026-12-23); the values it gives at run time are not known. Tests: `initial-value-order-e2e.test.ts`.
- **A missing or extra `^` (F82, PR #601):** `pn.k` with `pn : POINTER TO S` and `i^`, `s.txt^`, `q^.pp^^^` are
  errors in every dialect (`refuseMismatchedCaret`, `type-checker.ts`); they had no message and failed in g++. `s.pp^^ := v` checks the value.
  Tests: `caret-mismatch.test.ts`.
- **VAR_STAT (F81, PR #599):** new feature `var_stat` (TwinCAT profile only). A `VAR` block marked
  `isStatic` (`ast.ts`), a `static` local of the C++ function or a `static` class member (`emitStaticMembers`, `codegen.ts`); rules in
  `static-variables.ts`, taken from a TwinCAT probe (C0172, C0175, C0549). A FUNCTION with one counts as having effects (`STATIC`,
  `call-reads.ts`). Tests: `static-variables-e2e.test.ts`.
- **Pointer results (PR #590):** `GetA()^` takes a result declared by an alias of a pointer
  (with `call_result_access`); a comparison with a returned pointer to a STRUCT compares the pointer (`comparesReferences`); a POINTER TO
  stores one to any other type without a warning, as in TwinCAT; SEL and MUX of pointers to different types need the new feature
  `mixed_pointer_selection` (TwinCAT profile only). `EQ(f.P, 0)` stays refused: TwinCAT has no `EQ()` in ST (C0189). Tests:
  `pointer-results-e2e.test.ts`.
- **Asked of TwinCAT on 2026-12-23 (XAE 4026.29):** `=` of two STRUCTs is C0066 and of two ARRAYs C0068, whatever they hold;
  a POINTER TO into an enumeration, BOOL, BYTE or INT is C0032, into a REAL it is accepted. For F55: a block's own METHOD must have the
  interface's return type and its input names and types (C0539; an alias of the type and further inputs are fine), of an inherited
  one only the return type is compared. For F7: `ADR()` of a constant, qualified ones too, is accepted, of a literal or a computed value it is
  C0131. For F8: a DINT or 70000 into an INT enumeration is C0032, a WORD a warning (C0196), a DINT into a DINT enumeration is
  accepted, an LWORD not. For F10: an INT in/out takes an INT enumeration, the reverse and another INT enumeration too; a DINT one is C0201.
- **Stale baseline tests fixed (2026-12-22, `fix/stale-baseline-tests`):** `tests/frontend/testing-doc-examples.test.ts` normalizes `docs/TESTING.md` line endings to LF before matching fenced blocks (Windows CRLF checkouts); `tests/semantic/s21-item-121-struct-default-globals.test.ts` and `tests/semantic/s20-library-fb-init.test.ts` now expect the `'LH.q'`/`'lg.q'` member paths emitted by `struct-defaults.ts` since PR #562. `tests/semantic` + `tests/frontend`: 338 files / 7800 tests pass; lint/typecheck/purity/prettier pass.
- **Doubled `;;` in a declaration reports one parse error (2026-12-22, `fix/double-semicolon-declaration-diagnostic`):** `parser.ts` `varDeclaration` and the optional `PROPERTY` header semicolon consume any extra semicolons with one `MismatchedTokenException` at the first extra `;` (`Unexpected extra ';' after a declaration/property header; remove the duplicate ';'`) instead of block/POU cascades (`Expected END_VAR, found ';'` then `Expected END_PROGRAM, found END_VAR`, or the property `GET`/`END_PROPERTY` cascade); still rejected in VAR, VAR_INPUT, VAR_OUTPUT, VAR_INST, VAR_GLOBAL, METHOD, PROPERTY header and STRUCT field blocks, and valid single-semicolon declarations are unchanged. Added `tests/frontend/double-semicolon-declaration.test.ts` (10 tests covering parse and compile positions, several extras with later declarations still parsed, PROPERTY headers with `;;`/`;;;`, and single-semicolon acceptance).
- **CASE ELSE stays accepted (2026-12-22, `fix/case-else-regression`):** no compiler change; `ELSE` as the default branch after case labels, with multiple labels, with no labels, in an empty branch and in a nested CASE already parsed and code-generated `default:`; added `tests/semantic/case-else.test.ts` (7 tests across default, `--strict` and `--dialect iec-3`, plus enumeration) and `tests/integration/case-else-e2e.test.ts` (2 g++ runs in default and `--strict`; prints `20 2 3 0 5 6`).
- **Integer into POINTER TO is an error in every dialect (2026-12-22, `fix/pointer-integer-store-error`):** `type-checker.ts` renames `warnIntegerIntoPointer` to `refuseIntegerIntoPointer` and reports `An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0` (or the address-difference message) as an error in every dialect for a narrow integer or address difference assigned to any `POINTER TO` (ARRAY, STRUCT, FB, enumeration or elementary pointee included) or alias; 0, addresses, pointers and 64-bit integers stay accepted. Address differences passed to a `POINTER TO` input (`refuseIntegerPointerArguments`/`passAddressSelection`) and integer outputs captured into a `POINTER TO` target (`checkIntegerCaptureIntoPointer`, FB/FUNCTION/METHOD captures, members and aliases included; a 64-bit integer output is accepted, skips the scalar check and marks the function/method argument `inOutCopy` so codegen passes a temporary) are refused; local pointer-alias initializers use `storedIntegerBase`/`isAddressDifference` so function results, conversions and differences are refused too. `refusePointerElement` refuses narrow integers and address differences in `ARRAY OF POINTER TO` literals and STRUCT initializer fields (0, pointers, addresses and 64-bit integers accepted), without a second error on a STRUCT pointer default; `structReferenceFieldKind` shares the STRUCT field reference detection so alias and nested-array pointer defaults are checked; `pointerShapeOfType`/`pointerTargetShape` cover inline `POINTER TO ARRAY[...]` targets and their TYPE aliases in stores, inputs and captures (without broadening global reference-shape resolution); `isIntegerValue`, `integerValueBase` and `storedIntegerBase` use `subrangeBase` so subrange integers are recognized. `docs/DIALECTS.md` prose and the `docs/IEC_COMPLIANCE.md` POINTER TO row updated. Updated `tests/semantic/pointer-integer-stores.test.ts` (33), `pointer-reference-forms.test.ts` (31), `s20-address-arith-message.test.ts` (5 tests; its g++ case is skipped without g++), `library-call-shapes.test.ts` (22), `s21-item-130-valid-refused.test.ts` (41), `tests/integration/pointer-integer-stores-e2e.test.ts` (4 g++ tests, one new dialect refusal check and one wide-output capture run); full `tests/semantic` suite passes (a 5s timeout flake in `s20-address-arith-message.test.ts` seen earlier, passed alone); lint/typecheck/purity/prettier/docs:dialect:check pass.
- **Different enumerations cannot be assigned to each other (2026-12-22, `fix/enum-cross-assignment-error`):** `type-checker.ts` `relaxedEnumConversion` now allows an enumeration only to/from an integer or bit string (and same-enum identity), no longer casting one enumeration into another; cross-enum assignments, initializers, call arguments and non-read-only `VAR_IN_OUT` arguments (`differentEnumAssignment` in `validateInOutArgument`) are errors in every dialect (`Cannot assign E_DINT to E_INT`, `Cannot assign E_DINT to parameter 'v' of type E_INT`), while enum/integer/bit-string conversions and cross-enum comparisons under `enum_integer_ops` stay as before. Writable `VAR_IN_OUT` arguments written as enumeration literals or enumerators fail in every dialect (`VAR_IN_OUT 'v' must be bound to a variable, not an enumeration value`, including same-enum literals and library in-outs outside default); whole-array assignment/input between arrays of distinct enumerations fails in every dialect in `checkArrayValue` (`Cannot store ARRAY[0..1] OF E2 in a variable of type ARRAY[0..1] OF E1`), and `checkInitializerElements` now runs `checkArrayValue` for non-literal ARRAY initializers (variable, local, global, FB-member, STRUCT-field and function-result values); scalar and ARRAY type-alias defaults are validated in `checkAllInitializerElements` (`checkArrayTypeDefaultEnum` flattens row lists, follows named-array aliases, and delegates STRUCT elements to `checkInitializerElements`; non-literal array defaults use `checkArrayValue`). Library `VAR_IN_OUT`/`VAR_IN_OUT CONSTANT` enum parameters are kept in `onlyStringInOuts` and library FUNCTION enum inputs use the `argumentInputs` fallback; `validateLibraryInOutTemp` validates enum temporaries (duplicate read-only enum check removed). Updated `tests/semantic/s22-enum-semantics.test.ts` (19 tests: exact cross-enum initializer/assignment/argument lists in default/iec-3/strict, literal/enumerator VAR_IN_OUT refusals, whole-array distinct-enum assignment and variable/STRUCT/function-result initializers, scalar/direct/named-alias/nested-row/STRUCT-element array type defaults incl. library, library FUNCTION enum inputs/in-outs and accepted same-enum controls), `tests/integration/s22-enum-semantics-e2e.test.ts` (2 tests: adjusted runtime source/expectations and exact cross-enum refusal lists including VAR_IN_OUT), `enum-value-type` (36), `enum-misuse` (16), `enum-initial-value` (15; cross-enum initializers now refused in every dialect, integer initializers still only outside iec-3) and `enum-alias-e2e` (6) cross-enum expectations; `src/dialect/features.ts` `enum_integer_ops` docs/summary/constructs and generated `docs/DIALECTS.md`/`docs/DIALECT_FEATURES.md` plus `docs/IEC_COMPLIANCE.md` Enumerations row updated. Full `tests/semantic` suite passes; `s20-library-alias-default-e2e` and `s22-enum-semantics-e2e` pass; lint/typecheck/purity/prettier/docs:dialect:check pass.
- **OSCAT `ROUND(IN := x, N := 2)` regression (2026-12-22, `fix/round-oscat-named-regression`):** no compiler change; verified the bundled OSCAT `ROUND(IN, N)` overload resolves `ROUND(IN := x, N := 2)` in default, `--strict`, `--dialect iec-3` and reversed-library order (existing `library-std-name-overload.test.ts` / `library-std-name-overload-e2e.test.ts` modes already cover these). Added the exact `IN := x, N := 2` named form to the semantic test (asserting `ROUND(X, 2)`) and to the g++ e2e (expecting `3.14` for both `N := 2` and positional 2); tests pass.
- **Omitted output assignment `Q :=` / `Q := ,` (2026-12-22, `fix/omitted-output-assignment`):** a named argument without a value whose name is a VAR_OUTPUT is accepted as an unconnected output (no capture) in user/library FUNCTION, FUNCTION_BLOCK, METHOD (FB, interface, library), PROGRAM and action calls, while a non-empty `Q := v` still fails with `'Q' is a VAR_OUTPUT: capture it with '=>'` (PROGRAM: `'Q' is a VAR_OUTPUT of PROGRAM 'P': capture it with '=>'`). `type-checker.ts` `refuseNamedOutputInputs` skips `arg.omitted === true`; `analyzer.ts` program-call output check skips omitted args. Omitted args remain excluded from `arguments`, so `claimedArgumentSlots` keeps slots, no capture is generated, and omitted inputs keep their defaults/required-input checks; syntax stays gated by `omitted_named_args`. `docs/DIALECTS.md` and `docs/IEC_COMPLIANCE.md` updated (the old "omitted named VAR_OUTPUT given with `:=` is refused" note removed). Tests: `tests/semantic/omitted-output-assignment.test.ts` (5), `tests/integration/omitted-output-assignment-e2e.test.ts` (1 g++ run), updated `twincat-program-inout-args` omitted-output test; lint (0 errors), typecheck, purity and Prettier pass. `SUPER^(zz := )` is refused too (`lower-super-call.ts`).
- **Leading-dot global names stay rejected without `global_scope_operator` (2026-12-22, `fix/leading-dot-global-regression`):** no compiler change; added `tests/semantic/leading-dot-global.test.ts` (4 tests) pinning `.x` / `.gvl_panel.x` as parse errors in reads, expressions, call arguments, CASE labels, assignment targets, initializers and variable names even with `named_global_lists` on, while the bare `gvl_panel.x` control is accepted; `docs/DIALECTS.md` (`named_global_lists`) and `docs/IEC_COMPLIANCE.md` (`VAR_GLOBAL`) state that a leading dot is a parse error in every dialect. lint/typecheck/purity/prettier pass.
- **Interface variable initialized with an FB instance (2026-12-22, `fix/interface-fb-initializer`):** `type-checker.ts` replaces the "Interface initializers other than NULL are not supported" refusal with `checkInterfaceInitializer`: NULL, `0` (`interface_zero`), an implementing FB instance (directly, through a base FB, or through an extending interface), another compatible interface variable, or a REFERENCE TO whose referent qualifies; `REF(fb)`/REF_TO values are refused (`Cannot assign REF_TO FB to I`), a CONSTANT instance is refused, and `checkInterfaceValue` checks the referent of an implicit REFERENCE TO. Used in `checkVarBlocks` (PROGRAM/FB members, FUNCTION/METHOD/PROPERTY locals, test files), `checkGlobalInterfaceInitializers` (top-level and CONFIGURATION globals, also gating global `0`), and `checkInitializerElements` for ARRAY/STRUCT initializer elements; `checkAllInitializerElements` now visits FB/PROGRAM METHOD scopes (and lowered PROPERTY accessor methods) before the POU scope so method-local interface elements resolve locals, not FB members. Codegen binds direct declarations through `IEC_ITF` construction/assignment (`IP(FB_)`, `IP = FB_`, `IEC_ITF<I> IP = FB_`); CONFIGURATION `GlobalVar<IEC_ITF<I>>` initializers cast `static_cast<IEC_ITF<I>>(gfb)` so the by-value `GlobalVar` ctor does not bind the interface to its local copy; `struct-init-codegen.ts` hooks `arrayElementIsInterface`/`emitArrayInterface` are implemented in both `codegen.ts` (`isInterfaceArrayElement`) and `type-codegen.ts`, wrapping interface array elements with `static_cast<element_type>(...)`, so variable, STRUCT-initializer and type-level STRUCT-default ARRAY fields of interface type initialized with FB instances/interface variables/NULL build. Under `--dialect iec-3` and `--strict`, a `VAR_GLOBAL` interface initializer reading an FB global stays refused by the existing constant-expression rule. Docs (`IEC_COMPLIANCE.md` Interface-typed variables) updated and the stale "Not yet: ARRAY/STRUCT field of interface type" note removed. Tests: `tests/semantic/interface-fb-initializer.test.ts` (10), `tests/integration/interface-fb-initializer-e2e.test.ts` (5 g++ runs, incl. CONFIGURATION global runtime); updated `interface-variables` initializer test; targeted 49 tests in interface suites pass; lint (0 errors), typecheck and purity pass.
- **`PROPERTY` returning `REFERENCE TO ARRAY` (2026-12-22, `fix/property-reference-to-array`):** `ast-builder.ts` `buildPropertyDeclaration` clears `misplacedReferenceArray` for a `REFERENCE TO` property type (`REF_TO ARRAY` stays refused); `lower-reference-array-aliases.ts` lowers a `REFERENCE TO ARRAY` alias used as a property type to the inline form and marks misplaced property uses; `codegen.ts` `isReferenceProperty` no longer excludes array dimensions, so getter reads, element/member/whole-array writes, copies, `ADR`/`REF`, `REFERENCE TO ARRAY` inputs, `VAR_IN_OUT` copy-back, interface dispatch, inherited properties and library properties (FB and interface, inline and alias) reach the referenced array; a reference property's SET accessor call binds the assigned value through a temporary with `ref_bind` (`propertySetterCall`, direct/bit/output-capture sites, the once-evaluated indexed object reused for both getter and setter) whose reference type comes from `strucpp::setter_parameter` (`iec_pointer.hpp`) on the setter member pointer, so a library property's alias type is not shadowed by a consumer variable; SET accessors on scalar and array `REFERENCE TO` properties build (including a library property typed by a plain array alias and a consumer variable of that name). Type checking resolves PROPERTYs in array checks (`accessedDeclaredType`): whole-array assignment/copy through a `REFERENCE TO ARRAY` property and `REFERENCE TO ARRAY`/array inputs check bounds and element type (as a reference variable does); `REFERENCE TO ARRAY[*]` through a fixed/VLA TYPE alias and `REF_TO ARRAY` through a TYPE alias are refused as properties with the inline messages. The analyzer refusal message now allows a PROPERTY; `docs/IEC_COMPLIANCE.md` and refusal expectations in `pointer-reference-forms`, `s16-missing-checks` and `library-reference-array-alias` updated. Tests: `tests/semantic/property-reference-array.test.ts` (13), `tests/integration/property-reference-array-e2e.test.ts` (5 g++ runs); targeted property/reference/library suites 258 tests passed; lint (0 errors), typecheck and purity pass.
- **`VAR_IN_OUT CONSTANT` read-only references (2026-12-22, `fix/var-in-out-constant`):** new feature `var_in_out_constant` (default set, `dialects/twincat3.json`, docs generated) replaces the former rejection; accepted in FUNCTION/FUNCTION_BLOCK/METHOD/PROGRAM var blocks (and test var blocks), refused under `--dialect iec-3` or with the feature off. `VariableSymbol.isInOutConstant` makes the parameter read-only through `isConstantSymbol` (`symbol-table.ts`), so writes to it, its members/elements, FOR control, output captures, `REF=` and passing it to a writable `VAR_IN_OUT` are refused; `project-model.ts` keeps `isConstant` false for it so PROGRAM classes emit `IEC_INOUT<T>` without `const`. `ADR()` of it, its members or elements is allowed (`refuseConstantAddressArgument` skips a read-only in-out root via `ConstantMember.readOnlyInOut`); `REF()`/`REF_LINK()` stay refused. `type-checker.ts` `CallInput.readOnly` plus `validateReadOnlyInOutArgument`/`validateReadOnlyInOutTemp` bind same-type variables by reference (same address for `ADR`) and pass literals, expressions, constants and other types through `inOutTemp` temporaries with no copy-back, including FB/method/program calls and derived-to-base STRUCT copy markers; `codegen.ts` `vlaBackingDeclaration`/`inOutTypeRef` also make `ARRAY[*]` read-only in-outs take array literals and constants through a local backing array (a view argument) for functions, FBs, methods and actions; `validateReadOnlyArrayLiteral` checks literal shape/capacity and element assignability (empty or non-fixed literals for `ARRAY[*]` are refused), and `coerceUserFuncArgs` skips `inOutTemp` args so conversion happens in the temp initializer. Interface METHOD declarations receive the feature gate when source-declared; library interface methods gate at the call site (not on injected archive declarations). Library manifests record `readOnly` on function/method/FB in-out parameters; `library-methods.ts` reconstructs `VAR_IN_OUT CONSTANT`, `library-loader.ts` marks the loaded symbols, and consumers need the feature. Tests: `tests/semantic/var-in-out-constant.test.ts` (13), `tests/integration/var-in-out-constant-e2e.test.ts` (2, g++ runs); updated `variable-modifiers`, feature registry/profile/CLI lists and docs (`DIALECTS.md`, `DIALECT_FEATURES.md`, `IEC_COMPLIANCE.md`, `CLI.md`); 477 related semantic/backend/library tests pass; lint/typecheck/purity/docs:dialect:check pass.
- **Derived STRUCT copied into its base STRUCT (2026-12-21, `fix/extended-struct-to-base`):** with `struct_extends`, assignment, initializers (local/global, CONFIGURATION globals, array and struct initializer elements, FB init arguments), `VAR_INPUT`, `VAR_IN_OUT` (copy-in/copy-out in functions, FBs, actions and library functions), function results, `=>` output captures (FB/action/function/method, fields/array elements/shared globals) and `SUPER^()` inputs/outputs copy base fields member-wise; `TypedNode.structCopyFrom/To` and `structCaptureFrom/To` markers drive codegen `structBaseCopyExpression`/`structBaseCopyBackStatement` (capture-free lambdas), codegen registers library STRUCT field order, and in-out copy uses base-field copy back (`inOutCopyCore` with `compositeGlobalStore` copyBack, FB/action copy-in/out, `emitCaptureToLvalue`, `globalInOutTemps` skip). `configurationGlobalScope` types struct globals so config initializers are checked/marked; `selfMemberType` types SUPER struct members; `aliasTarget` follows library aliases (incl. `TYPE DA EXTENDS MALB`), `structExtendsAny` resolves EXTENDS bases through aliases, and `flattenStructExtends`/analyzer resolve base aliases to library structs; shared REFERENCE TO member copy-back passes `copyBack` through `memberReferenceStore`/`iec_ref_lock`. Base-to-derived and unrelated STRUCTs stay refused; library bases and local aliases of library aliases work (assignments, captures, in-outs). `struct_extends` registry description/constructs and `docs/DIALECTS.md`, `docs/DIALECT_FEATURES.md`, `docs/IEC_COMPLIANCE.md` updated. Tests: `tests/semantic/struct-extends-to-base.test.ts` (17), `tests/integration/struct-extends-to-base-e2e.test.ts` (9, g++ runs); updated `struct-extends`, `struct-alias-assign`, `struct-alias-extends`, `s17-unsupported-forms`, `s18-checks`, `oop-call-results`; related semantic suites (400+ tests across config/globals/POU suites) and struct-extends/alias e2e pass; lint/typecheck/purity/docs:dialect:check pass.
- **Bitwise AND/OR/XOR on enumerations (2026-12-21, `fix/enum-bitwise-ops`):** `relaxedEnumBinary` in `src/semantic/type-checker.ts` accepts `AND`, `OR` and `XOR` with an enumeration operand under `enum_integer_ops` (not `--strict`, `--dialect iec-3` or the feature off, which keep the conversion-hint refusal); enum operands cast to their base and same-enum results cast back to the enum (`enumResultCast`), with integer/bit-string operands and bit-string bases included; two different enumerations and BOOL operands stay refused. Functional `AND`/`OR`/`XOR`/`NOT` calls with enum operands follow the same cast/gate rules (`relaxedEnumBitwiseCall`), so `NOT (e1 OR e2)` works and wrong-arity calls keep only the analyzer arity error; functional calls store the canonical elementary base (from `enumBaseElementary`, source or library aliases/subranges) in `enumResultBase`, and codegen `castBitwiseCallArgs` casts mixed enum/literal/integer/bit-string args to `IEC_*`. Initializer elements, STRUCT field defaults, struct/FB initializer elements and TYPE scalar defaults with enum operands (literals, aliased enum literals, members, array elements, source and library function/method results incl. aliased enum return types, properties, dereferences, subrange targets) are resolved and validated through `checkEnumElementAssignment`/`readsEnumValue`/`isEnumValueType` (casts + feature/dialect gates; previously raw C++ and ungated). `enumBaseElementary` resolves subrange enum bases too, so enums with subrange bases work in infix and functional bitwise ops. `enum_integer_ops` registry description/constructs and generated `docs/DIALECT_FEATURES.md`, `docs/DIALECTS.md`, `docs/IEC_COMPLIANCE.md` updated (folding positions in enum member values and ARRAY/STRING bounds documented as every-dialect). Tests: `tests/semantic/enum-bitwise-ops.test.ts` (12), `tests/integration/enum-bitwise-ops-e2e.test.ts` (5, g++ runs); item 162, enum-member, value-type, initializer, std-function, dialect-profile and feature-gate suites pass (275 tests); lint/typecheck/purity/docs:dialect:check pass.
- **`{attribute 'qualified_only'}` on VAR_GLOBAL lists (2026-12-21, `fix/qualified-only-gvl`):** `src/semantic/qualified-only.ts` and `VarBlock.qualifiedOnly` mark top-level `VAR_GLOBAL` blocks with the attribute (feature `qualified_only_attribute`, registry/docs updated to cover TYPE and VAR_GLOBAL); misplaced attributes keep their ignored-pragma warning, and a non-identifier list name is an error. `renameQualifiedOnlyGlobals` renames marked declarations to `LIST__NAME` before pre-analysis passes (so bounds, enum values, STRUCT defaults and CONFIGURATION initializers see no bare name); `GVL.name` rewrites to the internal name with `named_global_lists` on, and with it off reports the existing feature refusal without follow-on errors. `BoundResolver`/`struct-defaults` resolve `LIST__NAME` and report the GVL qualifier in diagnostics; `prepareGlobalLists` detects duplicate declarations in one list (one diagnostic) and refuses `VAR_EXTERNAL` of a qualified-only variable (project-model message names the qualified-only list); configuration initializers reject bare qualified-only roots behind members/indices/derefs; enum values reject non-constant `GVL.member` chains (`GVL.K`, `GVL.S.f`, `GVL.K.4`); bare internal `LIST__NAME` identifiers are undeclared in POU/initializer/configuration/test-file contexts (pre-analysis bounds, STRUCT defaults and enum values, including inline enums, also reject them) unless a local, local constant, STRUCT field, POU member or inherited member shadows them; `VAR_EXTERNAL` of them is refused with the qualified hint; test-file bounds receive the `named_global_lists` gate and test-file diagnostics display qualified names; pragma-warning filtering matches case/spacing/file. A call written `GVL.fb.M()` or `GVL.s.fb()` is folded to a dotted `FunctionCallExpression` with `globalList` set, which `checkExpressionForUndeclaredVars` (`analyzer.ts`) now honours as it does for variables (`fix/qualified-only-gvl-method-calls`; before, `Undeclared variable 'GVL.fb'`). Tests: `tests/semantic/qualified-only-gvl.test.ts` (37), `tests/integration/qualified-only-gvl-e2e.test.ts` (2, g++ runs); named-global-list/struct-default/CLI suites and declaration e2e pass; targeted gates pass.
- **`{attribute 'qualified_only'}` on enumeration TYPEs (2026-12-21, `fix/qualified-only-enum-members`):** new feature `qualified_only_attribute` (default set, `dialects/twincat3.json`, docs generated) recognizes the pragma on a TYPE enumeration; `src/semantic/qualified-only.ts` marks the following TYPE declaration when only trivia/comments/pragmas/`TYPE` lies between (stacked attributes and nested comments included; a marked TYPE block is bounded by the parser's `END_TYPE` token and marks all declarations in it), suppresses the ignored-pragma warning when enabled, and leaves the pragma ignored with its warning when off. Qualified-only enum members are left out of every bare lookup (global `EnumValueSymbol`, `enumMemberMap`, `BoundResolver`/array bounds, type-directed library-enum helpers, aliases, codegen/type-codegen/test-codegen, `lower-inline-types`, enum-name clash, symbol-table enum values and library bare tables/chunks); library archives record `qualifiedOnly` and consumers keep the members qualified. Tests: `tests/semantic/qualified-only-enum.test.ts` (12), `tests/integration/qualified-only-enum-e2e.test.ts` (1, g++ run), feature registry/profile/CLI tests updated (56 features, 33 default). Targeted gates pass.
- **Enum members using earlier members (2026-12-21, `fix/enum-member-earlier-values`):** `BoundResolver` collects named and inline enumerations (including PROPERTY accessor VAR blocks via `ast-utils` `getChildren`), tracks known vs fallback values per member, keeps inline members POU-local (not in global bare tables), resolves own members before same-named globals, folds bitwise/comparison/NOT values (`2 AND 3`, `1 = 1`), detects reference cycles through enum members, global constants and POU constants (named cycles report depends-on-itself; inline cycles likewise), resolves bare source and library enum members from recorded values (`libraryEnumValueTable`), keeps library constants ahead of same-named library enum members, lets source variables/constants hide same-named library enum members, distinguishes cycles from dependencies on invalid members (paths track the current member and follow member expressions), and rejects ambiguous bare members/non-constant values. `checkEnum` folds sequentially and records inline/enum values. Tests: `tests/semantic/twincat-enum-member-values.test.ts` (15) and `tests/integration/twincat-enum-member-values-e2e.test.ts` (1, g++ run); related enum/array/property suites pass; targeted gates pass.
- **Call-result `REFERENCE TO` member access (2026-12-21, `fix/call-result-reference-member`):** with `call_result_access`, a `REFERENCE TO` call result is dereferenced implicitly for field/subscript/bit access and writes, including interface methods returning `REFERENCE TO ST` (`ipDut.GetCanParameter('X').nADDR`) and `REFERENCE TO` aliases; `CallResultAccessExpression.implicitReference` carries the marker to codegen, which wraps the call in `iec_ref` with the call name and handles bit writes; `ADR` of an implicit-reference call result is an l-value; `POINTER TO`/`REF_TO` still require `^`. Tests: `tests/semantic/call-result-access.test.ts` (57) and `tests/integration/call-result-access-e2e.test.ts` (2, g++ run); targeted gates pass.
- **Multi-library compilation (baseline six phases + shared-declaration extension merged, 2026-12-21):** baseline Phases 1–6 and the shared-declaration model with its edge-case fixes are merged on `development`. Strict group manifest/validation and source coverage live in `src/library/library-group.ts` (explicit `stNamespace` must be an identifier; default is the sanitized library name with a leading digit prefixed `_`, so sanitized collisions are caught by duplicate checks; single-library `stNamespaceOfName` uses the same leading-digit prefix and `compileLibrary`/`compileStlib` reject invalid explicit values); `src/library/library-group-compiler.ts` (`compileLibraryGroup`) compiles all members in one shared `compile()` call with explicit file ownership, sibling `stNamespace` resolution and same-library duplicate-export refusal (cross-library shared FUNCTION/FB/TYPE/INTERFACE/global names are allowed; cross-library PROGRAM/CONFIGURATION duplicates stay refused); `src/library/library-ownership.ts` tags declarations/chunks (including hoisted inline types and `__DEF_*`/per-library global FB_init chunks) and attributes diagnostics to library and logical file. `src/library/library-shared-declarations.ts` plans library-scoped `NAME__<STNS>` C++ names for shared declarations (a same-library global beside a TYPE/FB gets its distinct trailing-underscore global name), rewrites each member's declarations, own bare references, type-context VariableExpressions (typed literals bypassing local/member shadowing, `namesType`, and enum dot literals before same-name globals, while non-enum global field access stays global), `SIZEOF(XSIZEOF)` type operands (recursing into TypeReference bounds/inline types so shared constants rewrite in `ARRAY` bounds) and `STRING` length constants (respecting local/FB/method/GET/SET and struct-field-initializer scopes; property types use block scope, field names do not shadow field type lengths/bounds), keeps `VAR_EXTERNAL` bindings aliased to shared globals, collects full inherited FB member/method/property/action shadow sets from source EXTENDS chains and library base manifests, applies each top-level ACTION owner's FB or PROGRAM shadow set (including inherited and library-base members), filters top-level ACTION names by the FB's owning library so shared FB names do not leak actions across libraries, and feeds kind-aware sibling emitted names into namespace lowering; each manifest keeps the ST `name` and records the emitted name as `cppName` (existing field, archive format compatible), chunks/dependencies use the emitted names, and each archive works alone. `src/semantic/library-namespaces.ts` resolves `NS.NAME` to the target's declared type/value/function emitted name (existing `cppName` archives included), resolves qualified `SIZEOF`/`XSIZEOF` type operands in type context, and allows sibling qualified names past an own duplicate (including a qualified sibling shared constant in variable, STRUCT-field or TYPE ARRAY bounds beside an own declaration); the analyzer and `pou-naming.ts` let bare `SIZEOF`/`XSIZEOF` operands prefer a library type over a same-name library global, rename type operands and enum cast names to the first-loaded emitted type name, and resolve enum dot literals beside same-name library globals (`struct-defaults.ts` folds bare enum-dot struct field defaults the same way); shared `REFERENCE TO ARRAY` alias TYPEs are lowered for consumers by declared and `cppName` keys (bare alias first-loaded); shared global constants are keyed by emitted `cppName` in `libraryConstantTable` and consumer `ARRAY` bounds (first-loaded value), while loader `cppName` aliases keep their recorded initial value and bare shared constants carry none; interface alias names are recognized in `SIZEOF` global/STRUCT-default validation and the audited interface lookups (`shared-references`, `call-reads`, `test-any-inputs`, global lists, accessor/inline-type lowerings, debug table, member mangling); `src/library/library-loader.ts` registers `cppName` aliases for functions/types/FBs/globals (including second-loaded FBs) and resolves manifest type references by ST name or `cppName` through alias/struct/enum chains; loaded interfaces carry the first-loaded ST name as a one-way alias (`InterfaceDeclaration.aliases`, no inheritance cycle), every interface entry claims both its declared/emitted names so a legacy archive without `cppName` loaded first keeps the bare ST name (documented limit: a legacy archive loaded after a shared archive cannot be qualified; load it first), canonical interface comparison treats unknown/cyclic bases as incompatible, so distinct `Nsa.I_Shared`/`Nsb.I_Shared` stay incompatible in both orders, bare `I_Shared` is the first-loaded interface, and source `IMPLEMENTS`/assignments work. `src/semantic/ambiguous-library-names.ts` marks `cppName` declarations qualifiable in bare ambiguity warnings. Archives load in either order: `NS.NAME` selects each library's copy by context, bare names keep first-loaded resolution/warning. Library compilation (`--compile-lib -L` / `compileLibrary`) lets the library's own declaration shadow a dependency chunk name (`I_Base` case) while program/test shadow refusal is unchanged. `src/library/library-compiler.ts` (`compileLibraries`) partitions emitted code via `buildGroupChunks` in `src/library/library-chunks.ts` into one archive per library in manifest order with own manifests/chunks/sources/namespaces, runtime-collision `ownCppNames`, chunk-key collision refusal, and actual-reference `dependencies` metadata (cycles kept; unused group members and unused external `-L` archives omitted; sorted/deduped). CLI `--compile-libs <manifest.json> [-o <dir>]` (`src/node/cli.ts`) writes `<out-dir>/<name>.stlib` only after the whole group compiles, with `[<library>] file:line:col:` diagnostics via `src/diagnostic-formatter.ts`; archive format/manifest shape and single-library `--compile-lib` path/output/diagnostics are unchanged. Docs updated: `docs/CLI.md`, `docs/ARCHITECTURE.md`, `docs/DIALECTS.md`, `docs/IEC_COMPLIANCE.md`, `docs/TESTING.md`. Tests: `tests/library/library-group.test.ts` 30, `library-group-compiler.test.ts` 18, `library-group-archives.test.ts` 21, `library-shared-declarations.test.ts` 36, `library-self-shadow.test.ts` 2; `tests/integration/library-group-archives-e2e.test.ts` 2, `library-group-cli-e2e.test.ts` 3, `library-shared-declarations-e2e.test.ts` 9 (g++ shared declarations both load orders, aliases/enums/EXTENDS/IMPLEMENTS/type-value/SIZEOF consumer/inherited/enum-dot, shared reference-array aliases, shared/ordinary constant bounds, top-level ACTION owner shadows, alone, test build); `tests/cli/cli-compile-libs.test.ts` 25, `cli-compile-lib-self-shadow.test.ts` 1, `tests/diagnostic-formatter.test.ts` 16. Broad run (2026-12-21): 172 files / 2116 tests pass (`tests/library` 39 files / 806 tests, `tests/cli` 35 files / 251 tests, `tests/backend` 78 files / 834 tests, selected library/shared semantic 17 files / 211 tests, group/shared integration e2e 3 files / 14 tests). `tests/semantic/s21-item-133-library-lookups.test.ts` helper no longer passes invalid hyphenated `stNamespace` values (omits it to use the sanitized default); its 14 tests pass. Gates: `npm run build`, `lint` (0 errors, 542 warnings), `format:check`, `typecheck`, `check:purity`, `docs:dialect:check`, `git diff --check` pass. A full `test:coverage` was not rerun after this change.
- **TwinCAT compatibility fixes (2026-12-21):** contextual keyword method names allow `METHOD On` and other contextual names in METHOD/interface METHOD/PROPERTY declarations (`contextual_keyword_names`; default/TwinCAT accepted, `iec-3`/feature-off refused, reserved keywords still refused). Global type/value namespace separation lets a global variable/instance share its upper-cased name with a TYPE/FB (typed contexts resolve the type, expressions the global); colliding C++ globals receive a trailing-underscore `cppName` recorded in library manifests; typed/type-qualified enum literals and `SIZEOF(type)` are not treated as global reads; chunk deps preserve ambiguous target kind so consumer reachability/order keeps same-name TYPE/FB and inline-global chunks; native-block + ST-global collisions stay refused. Global declaration-order FB_init now allows later global initial values/FB_init arguments/reference bindings to use earlier declared source FB instances: creation reads are annotated (`fbInitBeforeGlobals`), project codegen stages them after the earlier `__fb_init_segment` (including stages beyond 3), and library compiles defer their value assignment, including transitive dependents, into the per-library `__FB_INIT_GLOBALS_<lib>` function in dependency/event order with chunk deps/manifest metadata (a library `CONSTANT` reading earlier or transitively deferred state is refused); forward references, cycles, loaded-library unsafe reads and program-ordering dependencies stay refused. Tests: `tests/frontend/keyword-method-names.test.ts`, `tests/semantic/keyword-method-names.test.ts`, `tests/integration/keyword-method-on-e2e.test.ts`, `tests/semantic/global-type-value-names.test.ts`, `tests/backend/global-type-value-cpp-names.test.ts`, `tests/library/global-type-value-library.test.ts`, `tests/integration/global-type-value-e2e.test.ts`, `tests/semantic/global-init-fb-order.test.ts`, `tests/library/global-init-fb-order.test.ts`, `tests/integration/global-init-fb-order-e2e.test.ts`; targeted gates passed. Additional TwinCAT compatibility fixes: PROGRAM `VAR_IN_OUT` named/positional body-call arguments pass by reference (`IEC_INOUT`, project-model `isInOut`) and type-check with FB call rules, including PROGRAM-typed variable, `THIS`/`SUPER`, member, array-element and reference calls with mixed named/positional free-slot binding (`VAR_IN_OUT` slots before `VAR_INPUT CONSTANT`, omitted-in-out fallback, value/condition calls refused as `PROGRAM P has no result: call it as a statement`, including bare program-typed variables/references, unknown named/extra positional arguments and non-writable receiver-path members refused, omitted named slots claim positional binding across program/FB/function/method calls via `src/semantic/call-arguments.ts` (constant/required-input checks and THIS/SUPER codegen included), an omitted named VAR_OUTPUT with `:=` is an unconnected output (the 2026-12-22 entry above), method-chain and bare program ADR/POINTER/REF_TO output checks aligned, external `p.io` and nested/dereferenced/array/FB-member-reference/STRUCT/test-file program-path in-out access refused); `FOR` accepts bit-string control variables under `permissive_for` and enum start/end bounds under `enum_integer_ops` (cast to the control type; enum step still refused); `REFERENCE TO` inputs accept literal `0`/`NULL` as unbound in default/TwinCAT (strict/iec-3 refused; codegen default-constructs references for scalar, struct, array, alias and FB targets, `INT#0` refused); `ADR(constant)` is allowed only as a read-only memory built-in operand (`MEMCMP` PBUF1/PBUF2, `MEMMOVE` SRCADDR, `MEMCPY` SRCADDR) under `memory_builtins`, in POU and test-file analysis, with writes/unknown calls refused. Header class ordering topologically sorts PROGRAM and FUNCTION_BLOCK classes so FB members of program type build. Tests: `tests/semantic/twincat-program-inout-args.test.ts`, `tests/integration/twincat-program-inout-e2e.test.ts`, `tests/semantic/twincat-for-compat.test.ts`, `tests/integration/twincat-for-compat-e2e.test.ts`, `tests/semantic/twincat-reference-null-input.test.ts`, `tests/integration/twincat-reference-null-input-e2e.test.ts`, `tests/semantic/twincat-adr-const-readonly.test.ts`, `tests/integration/twincat-adr-const-readonly-e2e.test.ts`, `tests/integration/configuration-references-review-e2e.test.ts`; feature/docs updated (`docs/DIALECTS.md`, `docs/DIALECT_FEATURES.md`, `docs/IEC_COMPLIANCE.md`); targeted gates passed. Default `VAR` external access: new feature `default_var_external_access` (default set, `dialects/twincat3.json`; refused under `--dialect iec-3`, `--strict` and with the feature off) lets external POUs read/write/member-chain/call through plain `VAR` members of source FBs and PROGRAMs (named `P.x` with `program_methods`, program-typed `p.x`, nested/array/STRUCT/reference/pointer paths, inherited members, instance initializers); explicit `VAR PRIVATE`/`PROTECTED`/`INTERNAL`, `VAR_TEMP`, `VAR_EXTERNAL`, `VAR_INPUT`/`OUTPUT`/`IN_OUT` and test-file project-internal rules stay as before; library manifests still omit default vs PROTECTED so library plain `VAR` stays refused (compat limit, documented); codegen already emits all members public (no change). `VAR CONSTANT` in an FB initializer is refused with the existing constant-write error (source default/PUBLIC and library constants; nested/array initializers included; feature-off/iec-3/strict keep the internal refusal). Tests: `tests/semantic/twincat-default-var-external-access.test.ts` (13), `tests/integration/twincat-default-var-external-access-e2e.test.ts` (g++ TwinCAT + iec-3 refusal), updated `fb-member-access`, `default-vendor-feature-gates`, `feature-registry`, `twincat-backup-profile`, `dialect-profiles`, `cli-dialect`, `cli-test-json`, `call-result-access`, `declared-spellings`, `s16-checks-messages`, `this-super-member-chains` and fixtures preserving explicit PROTECTED; docs (`DIALECTS.md`, `DIALECT_FEATURES.md`, `IEC_COMPLIANCE.md`, `CLI.md`); targeted gates passed.
- **`development`:** PR #543 (docs sweep and fork documentation refresh), PR #542 (IEC/TwinCAT feature split, feature registry doc and repo rule), PR #541 (TwinCAT 3 backup dialect profile) and PR #540 (feature-registry phases 2–6) merged; before them `60dc2a6e` (#539 feature-registry phase 1; before it #538 docs and #537 docs recording the S22 gate pass). Last code changes:
  feature-registry phase 1 (#539), before it S22 item 6 (#534), gate fixes (#535), lookahead follow-up (#536), S22 items 1–5 (#529–#533), S21 items 120/134 (#527), gate fixes (#528) and the earlier S21 items (#475–#526).
  Last full coverage run (after #539): 892 files / 11,834 tests passed, 1 skipped; coverage 94.61% lines/statements, 91.62% branches, 98.29% functions.
  Item 131 is merged (#497); item 132 is merged (#498); item 133 is merged (#499); item 140 is merged (#500); item 142 is merged (#501); item 145 is merged (#503); item 146 is merged (#504); item 147 is merged (#505); item 148 is merged (#506); item 149 is merged (#507); item 150 is merged (#508); item 151 is merged (#509); item 152 is merged (#510); item 153 is merged (#511); item 154 is merged (#512); item 155 is merged (#513); item 156 is merged (#514); item 158 is merged (#515); item 159 is merged (#516); item 160 is merged (#517); item 161 is merged (#520); item 162 is merged (#521); item 163 is merged (#522); item 164 is merged (#523); item 165 is merged (#524); item 166 is merged (#525); item 167 is merged (#526); item 120 and item 134 are merged (#527, `b9608ce8`); the first full coverage gate after them found 29 failed files / 49 failed tests, fixed in PR #528; the rerun passed (878 files / 11,785 tests passed, 1 skipped; coverage 94.63% lines, 91.63% branches, 98.3% functions, 94.63% statements).
  Full coverage gate after item 142 found 3 failed files / 7 failed tests, all fixed in #502: nested `Array1D`
  `iec_fill`/`iec_head_value` init in `src/runtime/include/iec_array.hpp`, stale expectations from items
  121/126/127/131/142, and the `iec_any.hpp` bit comment. Independent review CLEAN; targeted runs of all 13 affected
  files pass (including `s20-array-element-gaps-e2e` 10/10); lint/format/typecheck/purity and the full gate pass.
  toolkit `dev` pins `58500a6` plus a local patch for items 122 and 136 (toolkit #154; the next re-pin, at or after the merge of item 136, drops it). TC Toolkit 0.13.0 still ships the earlier `ff326fdd`; the next toolkit release carries the pin.
  - **S20 done (2026-12-12, items 1–106); S21 underway (user, 2026-12-12): the open items 107–144, order in the
  toolkit's docs/fork-followups.md "S21"; resumed (user, 2026-12-13) after the pause; item 131 is merged (#497); item 132 is merged (#498); item 133 is merged (#499); item 140 is merged (#500); item 142 is merged (#501); item 145 is merged (#503); item 146 is merged (#504); item 147 is merged (#505); item 148 is merged (#506); item 149 is merged (#507); item 150 is merged (#508); item 151 is merged (#509); item 152 is merged (#510); item 153 is merged (#511); item 154 is merged (#512); item 155 is merged (#513); item 156 is merged (#514); item 158 is merged (#515); item 159 is merged (#516); item 160 is merged (#517); item 161 is merged (#520); item 162 is merged (#521); item 163 is merged (#522); item 164 is merged (#523); item 165 is merged (#524); item 166 is merged (#525); item 167 is merged (#526); item 120 and item 134 are merged (#527, `b9608ce8`); the first full coverage gate after them found 29 failed files / 49 failed tests, fixed in PR #528; the rerun passed (878 files / 11,785 tests passed, 1 skipped; coverage 94.63% lines, 91.63% branches, 98.3% functions, 94.63% statements).**
  - **Feature registry refactor (phases 2–6 merged in PR #540; phase 1 merged in PR #539 at `60dc2a6e`).** Phase 2: `default` profile id is reserved (refused in profiles/files/objects), and `FEATURES`, `DEFAULT_PROFILE`, `FeatureDef` are exported from `src/index.ts`; built-ins stay only `iec-3` and the default set; vendor profiles stay add-ons. Phase 3: `src/dialect/keywords.ts` (`KEYWORD_SPECS`, 90 entries in lexer order) drives lexer keyword tokens and derived `CONTEXTUAL_KEYWORDS`/`IDENTIFIER_CATEGORY_TOKENS`/`OPERATOR_KEYWORDS`; parser derives its contextual-name/operator sets and `identifierOrKeyword` alternatives from the same metadata; keyword metadata tests include every contextual keyword as a variable name and every `nameFeature` gate. Phase 4: `src/dialect/gates.ts` (`hasFeature`, `featureRefusalMessage`) and typed `FEATURES.<id>` gates/messages replaced raw feature strings across compiler phases with byte-compatible refusal text; `tests/semantic/feature-gates.test.ts` guards new raw feature-id literals. Phase 5: explicit default-set feature ids `omitted_named_args`, `trailing_call_commas`, `empty_init_parens`, `empty_array_literals`, `short_circuit_boolean_ops`, `contextual_keyword_names`, `statement_labels`, `permissive_for` gate items 158–161 syntax (AST markers added for trailing/empty/label forms; omitted-argument markers already existed), with `SYNTAX_FEATURE_CHECKS` (`src/semantic/syntax-feature-checks.ts`) driving simple gates and `nameFeature` metadata driving keyword-name gates; `iec-3` refuses them, default accepts them; `postfix_enum_base` stays opt-in. External TwinCAT/CODESYS add-on profiles in TC_PLC_Toolkit extend `iec-3` and must list the new default-set ids for their projects. Phase 6: `scripts/generate-dialect-docs.mjs` (`npm run docs:dialect` / `docs:dialect:check`, package scripts added) generates the `docs/DIALECTS.md` Features table from `FEATURES`/`DEFAULT_PROFILE`; `tests/semantic/feature-profile-matrix.test.ts` checks every feature in single-feature profiles, overrides, and gate/metadata consumers; `tests/semantic/feature-registry.test.ts` validates docs descriptions too. `docs/DIALECTS.md`, `docs/CLI.md`, `docs/ADDING_A_FLAVOR.md` and `docs/IEC_COMPLIANCE.md` updated. Targeted tests: `feature-registry` 9, `feature-profile-matrix` 3, `dialect-profiles` 47, `feature-gates` 3, `keyword-metadata` 5, `s21-feature-gates` 17, `cli-dialect` 29 = 113 tests pass; item 158/159/160/161/167 suites pass; lint (0 errors, 534 warnings), format, typecheck, purity, build, `docs:dialect:check` clean; full `test:coverage` gate passed (896 files: 895 passed, 1 skipped; 11,865 tests passed, 1 skipped; coverage 94.61% lines/statements, 91.63% branches, 98.28% functions; exit 0); independent review CLEAN after three rounds (fixed empty-repetition false positive, orphan statement labels across files, POU-operator argument marker preservation, docs table generator section-only check, stale docs/state).**
  - **Completed/obsolete docs removed (2026-12-20):** deleted `docs/FEATURE_REGISTRY_PLAN.md` (completed implementation plan, superseded by `docs/DIALECTS.md`, `docs/DIALECT_FEATURES.md`, `docs/ADDING_A_FLAVOR.md` and the future `docs/DIALECT_CAPABILITY_PLAN.md`) and `docs/LIBRARY_GLOBAL_CONSTANTS.md` (stale standalone design doc for the still-active `globalConstants` workaround, now summarized in `docs/ARCHITECTURE.md`); updated remaining links and the `docs/README.md` index.
  - **VS Code extension removed (2026-12-20):** deleted `vscode-extension/` (86 tracked files); removed extension CI/release jobs and VSIX packaging, browser-server build and bundled-lib copy, extension test/config references, and stale extension/language-server docs and comments. Kept `build:parser-bundle` using the root esbuild for npm consumers.
  - **Docs sweep (2026-12-20, merged in PR #543):** deleted obsolete design/investigation docs with no remaining active references: `docs/ARRAY_BOUNDS_INVESTIGATION.md`, `docs/LIBRARY_NAMESPACES.md`, `docs/R18-R19-PLAN.md`, `docs/STRUCT_FIELD_REFERENCES_PLAN.md`, `docs/UNION_IMPLEMENTATION_PLAN.md` and `docs/VSCODE_EXTENSION_PLAN.md`. Moved the `--test --json` schema into `docs/TESTING.md`; indexed the remaining active contributor/design docs in `docs/README.md`; marked the SoftMotion library layer implemented and kept its open editor follow-up. Updated fork-facing docs that were stale: `README.md` (fork links, Node 22, current language/library/dialect support, docs table), `docs/ARCHITECTURE.md` (current pipeline, module map, dialect registry, bundled libraries, CLI, tests), `docs/CLI.md` (release link and bundled libraries), `docs/REPL.md` (dialect-dependent STRING length), `docs/RUNTIME.md` (C++ standards, array bounds checks, reference spelling, ADR type), `docs/IEC_COMPLIANCE.md` (`REFERENCE TO` spelling). `npm run docs:dialect:check` and `tests/frontend/testing-doc-examples.test.ts` + `tests/semantic/feature-registry.test.ts` (19 tests) pass; no source or behaviour change.
  - **IEC/TwinCAT feature split (2026-12-20, project-wide scan, merged in PR #542):** classified every `FEATURES` id and ungated default-flavour behaviour against IEC 61131-3 Ed. 3 and the local TwinCAT Infosys help. `method_internal_visibility` was removed as a feature id: `INTERNAL` on a METHOD/PROPERTY is IEC Ed. 3 and is built into every dialect (no vendor flag). Added explicit TwinCAT/default-flavour ids for previously ungated vendor behaviour: `generic_inputs` (`any-inputs.ts`), `array_of_arrays` (`lower-inline-array-elements.ts`), `void_call_results`, `action_arguments`, `char_integer_compare`, `fb_input_read`, plus the S21/S22 ids `property_header_semicolon`, `trailing_enum_commas`, `set_reset_assignments`, `enum_integer_ops`, `memory_builtins`, `library_inout_arguments`, `reference_property_writes`; all are in the default compatibility set and `dialects/twincat3.json` (TwinCAT-specific list; it no longer lists the IEC-common `method_internal_visibility`, and still omits `conditional_return`). `iec-3` keeps only the IEC baseline (features `[]`) and refuses vendor forms; default no-dialect behaviour is preserved. Added `docs/DIALECT_FEATURES.md` as the generated registry of all 54 switchable feature ids (descriptor, default-set marker, enables, constructs; checked by `docs:dialect:check` and `tests/semantic/feature-registry.test.ts`) and added the repo rule in `CLAUDE.md` to keep the feature registry, default profile, TwinCAT profile and docs current with every dialect-gated change. `npm run test:coverage` gate passed: 899 files (898 passed, 1 skipped), 11,888 tests (11,887 passed, 1 skipped); coverage 94.61% lines/statements, 91.62% branches, 98.28% functions. The first full gate failed only `tests/integration/array-of-arrays-e2e.test.ts` because its custom vendor profile lacked `array_of_arrays`; fixed. Future work: `docs/DIALECT_CAPABILITY_PLAN.md` records the plan for profile-declared features, handler registries and typed semantics (not implemented).**
  - **TwinCAT 3 backup profile (2026-12-20, merged in PR #541; feature ids updated in PR #542):** added `dialects/twincat3.json` as a repo backup of the external TC_PLC_Toolkit TwinCAT 3 add-on profile (not built in; loaded via `--dialect-file` / `--dialect-path`). It lists 53 feature ids, including the S21 default-set ids from PR #540 and still without `conditional_return`; `dialects/README.md` documents loading and `package.json` ships `dialects/`. Test `tests/semantic/twincat-backup-profile.test.ts` checks loading from file/folder, that `twincat3` is not a built-in, and compiles TwinCAT/S21 syntax through it.
  - **Item 161 merged (#520): statement labels and permissive FOR.** A `label :` before a statement is accepted and ignored at runtime (inside CASE elements `name :` remains a CASE label, documented limitation). `FOR i := a TO endVar := endValue DO` is accepted: `endVar` is assigned `endValue` before the loop and the loop runs to `endVar`; non-variable / THIS / function / program / FB-type targets are refused, while FUNCTION result variables and member/array targets work. The IL detector keeps label-only IL bodies as IL and classifies label-first ST bodies as ST. Tests: 8 semantic in `tests/semantic/s21-item-161-statement-labels-for.test.ts`, 1 g++ e2e in `tests/integration/s21-item-161-statement-labels-for-e2e.test.ts`; frontend 42 files / 1776 tests, IL 2 files / 58 tests, item161 suites pass; reviewer CLEAN after fixes; lint/format/typecheck/purity/build clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **Item 162 merged (#521): enumerations in integer operations.** Default/vendor flavour treats an enum as its base integer in comparisons, binary `+ - * / MOD **`, unary `-`/`NOT`, and results assign back to the enum or an integer (parenthesized expressions and FUNCTION/FB/METHOD integer inputs included); bit-string enum bases use exact integer powers and mixed-sign comparisons use by-value compares with the usual warning; different enums stay refused; bitwise AND/OR/XOR were later allowed under the same feature (see the bitwise entry above); `--dialect iec-3` and `--strict` refuse. Tests: 8 semantic in `tests/semantic/s21-item-162-enum-integer-ops.test.ts`, 1 g++ e2e in `tests/integration/s21-item-162-enum-integer-ops-e2e.test.ts`; targeted enum suites 90 tests and s16/integer-power suites 59 tests pass; reviewer CLEAN after fixes; lint (0 errors, 530 pre-existing warnings), format, typecheck, purity and build clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **S22 follow-ups (user, 2026-12-19; local-only sample A/sample B/sample C retry; also added to /TC_PLC_Toolkit ROADMAP.md and docs/fork-followups.md):** (1) a CONSTANT variable without an initializer warns (not errors) and gets its type's default value — merged in PR #529 (analyzer warnings for program/FB/global/test vars, global const storage keeps `const`, unit + g++ e2e tests pass); (2) parser: trailing `;` after a `PROPERTY` header, `VAR_INST` inside PROPERTY GET/SET, trailing comma in an inline enum list, TwinCAT `S=`/`R=` assignments — merged in PR #530 (frontend 41 files / 1,774 tests + new tests pass); (3) writes through GET-only `REFERENCE TO` properties (interface and FB) — merged in PR #531 (write-through allowed on FB/interface and alias owners; codegen renders nested SET/ref property chains on THIS/SUPER/bare/inherited fields and root variables while still refusing nested GET-only value properties; 7 semantic + 2 g++ e2e tests pass); (4) enum semantics: integer/bit-string/other-enum assignment and comparison, enum array indexes, unqualified member resolution in inline enums — merged in PR #532 (default/vendor flavour converts enum with integers, bit strings, other enums and subranges in assignments, initializers, STRUCT defaults, inputs and comparisons; enum array indexes cast to their base; inline enum members resolve in composite/initializer, result, FB/method and inherited/alias call targets, still refused under iec-3/--strict; 10 semantic + 1 g++ e2e test); (5) `MEMSET`/`MEMMOVE`/`MEMCMP` builtins — merged in PR #533 (TwinCAT signatures: UDINT/USINT/UDINT and UDINT/UDINT/UDINT returning UDINT, MEMCMP returning DINT -1/0/1 or 255 on error; POINTER TO/REF_TO/ADR/aliases/__XWORD addresses, REFERENCE TO rejected; call-reads and FB-overwrite warnings cover MEMSET/MEMMOVE, MEMCMP read effects; 10 semantic + 1 g++ e2e test); (6) verify whether TwinCAT library `VAR_IN_OUT` parameters accept literals/expressions — merged in PR #534 (local Infosys Tc3_JsonXml metadata marks member/key in_out STRING while sample projects pass literals/expressions; default/vendor flavour passes library function/method/FB-instance VAR_IN_OUT literals, expressions and constants through temporary copies, including named/positional, STRUCT/ARRAY/pointer receivers and library array in-outs, while REFERENCE TO/POINTER TO in-outs stay variable-only and user POUs/strict/iec-3 keep refusing; long library-alias literals still warn; 7 semantic + 1 g++ e2e test). The user ruled (2026-12-19) that doubled `;` in VAR declarations and leading-dot absolute globals are correctly rejected and stay out of the roadmap, and at the time that `VAR_IN_OUT CONSTANT` could remain rejected; the 2026-12-22 list reversed that last decision and it is now supported under the `var_in_out_constant` feature (see State).
  - **Gate fixes after S22 items (PR #535):** full `test:coverage` after #534 ran 891 files / 11,827 tests: 9 failures. Parser: `S=`/`R=` assignments moved to their own adjacent-token-gated statement rule so malformed CASE recovery stays at 4 errors instead of 2,003. Semantic: library instance-expr input resolution in `callInputs` restricted to library FBs so source-FB omitted in-out checks are unchanged. Updated stale expectations for S22 item 4 enum-to-integer/pointer default acceptance and item 1 CONSTANT-without-initializer warning in `indexed-method-result-type`, `oop-call-results`, `s16-missing-checks`, `s21-item-110`, `s21-item-157` and `cpp-compile`; all 8 gate-failing files and frontend 42 files / 1,777 tests pass; lint/format/typecheck/purity/build clean.
  - **Gate follow-up (PR #536):** the first rerun still failed only `s20-case-label-lists` on its 5s budget under full-gate load; the S=/R= lookahead now stops after the target variable instead of scanning to the statement semicolon (constant-time on malformed CASE input). Full coverage gate rerun passed: 890 files / 11,827 tests passed, 1 skipped; coverage 94.6% lines and statements, 91.62% branches, 98.29% functions. Local-only sample retry after S22: sample A 7 errors / 96 warnings (all `FB_StringRingBuffer` missing method `A_ADDTAIL`/`A_RESET`/`A_REMOVEHEAD`), sample B 1,006 / 402 (dominant a missing vendored library and its undeclared names and types), sample C 520 / 850 (dominant stub/API mismatches: STRING↔DINT/UDINT/`__XWORD`, JSON library signature/output-position mismatches, undeclared `VisuElems`, `MC_Positive_Direction`).
  - **Gate fixes after #527 (PR #528):** updated stale library-spelling expectations across 25 test files; fixed code regressions: property bit writes (`fb.P.4 :=`) no longer get the copy-store refusal, library METHOD ARRAY outputs are checked when inputs resolve, method-call receiver temp is reused after default-argument evaluation, parenthesized REFERENCE TO property arguments no longer get a double `iec_ref`, item 85 tests bind FB inputs/struct references to a shared global to match item 145 per-reference locks, and the item 146 ANY alias-reference expected size follows the unwrapped target (23004). Targeted 29 failing gate files pass; static checks/lint/format/typecheck/purity clean; full coverage gate rerun pending. Sample retry (local only): sample A 32 errors / 79 warnings, sample B 1126 / 375 (dominant cause: a vendored library cannot be imported by `--import-lib`: "No POUs found in library archive", leaving its types/globals unresolved), sample C 1146 / 768 (stub/library signature and enum/property/builtin gaps).
  - **Items 120 and 134 merged (#527):** item 120 respells constant diagnostic paths from the source/declaration spelling (including `THIS^`/`SUPER^`, dereferences, library members and test-file instances) and updates existing constant-message expectations; item 134 re-spells library STRUCT fields, aliases, globals, interfaces, members and enum values from archive ST sources (lazy, cached, only when a diagnostic needs a library name), deduplicates the shared-default narrowing warning with `initializerNarrowWarned`, and reports `'X' is a library constant, which carries no value here` for enum values naming valueless library constants. Also fixes item 155's constant-vs-property-copy refusal order (`item 117` expectation). Tests: 3 semantic in `tests/semantic/s21-item-120-constant-path-spelling.test.ts`, 3 semantic in `tests/semantic/s21-item-134-diagnostic-wording.test.ts`, 1 g++ e2e in `tests/integration/s21-item-120-134-diagnostic-wording-e2e.test.ts`; updated library-spelling expectations in the affected existing suites; targeted affected suites 19 files / 297 tests pass; review rounds fixed lazy library spelling cache, path-aligned line spelling (including string/comment masking, multiline strings, UTF-16 offsets and bracket paths), library field priority, user shadow/root-type spelling precedence, interface/temp/enum spellings, shared-default warning dedupe and source-shadow guard; lint/format/typecheck/purity clean. First full gate after merge found 29 failed files (stale library-spelling expectations plus codegen/check regressions), fixed in #528; gate rerun passed.
  - **Item 167 merged (#526): TwinCAT project pragmas and postfix enum bases.** Verified the compiler already supports both features under the toolkit/vendor profile and `twincat3.json` already lists `postfix_enum_base` and `conditional_pragmas`; added profile regression tests for project-style `{IF defined (..)}`/`{IF hasvalue(..)}` and `(A, B) UINT` enums (semantic and g++ e2e). No compiler code change; lint/format/typecheck clean.
  - **Item 166 merged (#525): FB VAR_INPUT read from outside.** Default TwinCAT/CODESYS flavour allows reading an FB VAR_INPUT from another POU (and in test files); refused under `--dialect iec-3` and `--strict`. Tests: 2 semantic in `tests/semantic/s21-item-166-fb-input-read.test.ts`, 1 g++ e2e in `tests/integration/s21-item-166-fb-input-read-e2e.test.ts`; FB member/library suites 49 tests pass; reviewer CLEAN after fixes; lint/typecheck/format/purity/build clean.
  - **Item 165 merged (#524): array bounds from converted constants.** ARRAY bound folding now evaluates integer/bit-string conversion calls (`USINT_TO_UINT`, `USINT_TO_UDINT`, `TO_DINT`, etc.) over constants, including GVL-qualified constants and constants declared after the array. Tests: 7 semantic in `tests/semantic/s21-item-165-array-bounds-constants.test.ts`, 1 g++ e2e in `tests/integration/s21-item-165-array-bounds-constants-e2e.test.ts`; targeted tests pass; reviewer CLEAN after fixes; lint/typecheck/format/purity/build clean.
  - **Item 164 merged (#523): CHAR compared with an integer.** Default TwinCAT/CODESYS flavour compares a CHAR with an integer by its Windows-1252 code (comparison emitted through `iec_cmp_*` by value); refused under `--dialect iec-3` and `--strict`, and WCHAR/bit-string/STRING/REAL comparisons stay refused. Tests: 4 semantic in `tests/semantic/s21-item-164-char-integer-compare.test.ts`, 1 g++ e2e in `tests/integration/s21-item-164-char-integer-compare-e2e.test.ts`; CHAR suites 65 tests pass; reviewer CLEAN after fixes; lint/typecheck/format/purity/build clean.
  - **Item 163 merged (#522): value-less method results and ACTION arguments.** In the default TwinCAT/CODESYS flavour, a METHOD with no return type but a VAR_OUTPUT used as an expression yields its first VAR_OUTPUT (refused under `--dialect iec-3` and `--strict`); an ACTION call may bind named/positional FB inputs and named outputs (`fb.Action(x := 1, y => a)`), including bare calls inside the owner, library ACTIONs marked in archives, VAR_IN_OUT bind/copy, EN/ENO and nested result temps; docs updated. Scope: member-chain/array-receiver ACTION arguments remain refused; PROGRAM ACTION VAR_IN_OUT pins are refused. Tests: 12 semantic in `tests/semantic/s21-item-163-void-call-action-args.test.ts`, 1 g++ e2e in `tests/integration/s21-item-163-void-call-action-args-e2e.test.ts`; targeted method/call suites 90 tests pass; reviewer CLEAN after three rounds; lint/typecheck/format/purity/build clean.
  - **Item 160 merged (#517): keywords as names and METHOD/PROPERTY INTERNAL.** Task/Ref/OVERRIDE work as variables, properties, members, parameters and method/function names; METHOD/PROPERTY INTERNAL maps to PROTECTED (including library manifests). REF ambiguity is resolved in the parser (operand-shape gate), analyzer (user FUNCTION/METHOD REF, FB instances, pointers, aliases, test files, libraries), POU renaming, codegen and property-getter lowering; invalid REF operands are refused, and library/test-file/STRUCT-default Ref calls work. Tests: 39 semantic in `tests/semantic/s21-item-160-keyword-names-method-internal.test.ts`, 7 g++ e2e in `tests/integration/s21-item-160-keyword-names-method-internal-e2e.test.ts`; frontend 41 files / 1774 tests and targeted naming/property/library/reference suites pass; reviewer CLEAN after fixes; lint/format/typecheck/purity/build clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **Item 159 merged (#516): AND_THEN and OR_ELSE short-circuit operators.** Lexer tokens, parser precedence/associativity, AST, BOOL-only type checking and C++ `&&`/`||` codegen with explicit precedence parentheses; both keywords remain contextual identifiers (including CASE labels, STRING lengths and enum bases). Tests: 3 semantic in `tests/semantic/s21-item-159-short-circuit-operators.test.ts`, 1 g++ e2e in `tests/integration/s21-item-159-short-circuit-operators-e2e.test.ts`; all frontend tests 41 files / 1774 tests pass; reviewer CLEAN after fixes; lint/format/typecheck/purity/build clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **Item 158 merged (#515): TwinCAT call-argument and literal syntax.** Omitted named values (`X := ,`, `Y => )`), trailing commas in call argument lists, empty FB init parentheses (`fb : FBType();`) and empty array literals (`[]`) parse and compile; omitted names are still validated against callee parameters, double commas and non-FB empty init parentheses are rejected, and array-literal comparisons are refused. Tests: 4 semantic in `tests/semantic/s21-item-158-tc-call-syntax.test.ts`, 1 g++ e2e in `tests/integration/s21-item-158-tc-call-syntax-e2e.test.ts`; 48 frontend/related files / 1858 tests pass; reviewer CLEAN after fixes; lint/format/typecheck/purity/build clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **Item 156 merged (#514): getter expansion limits.** Getter assignments in conditionals and loops now merge at any nesting depth, including local assignments and initializer-derived values across IF/CASE/loop paths; getter may-set values are deduplicated by semantic key and bounded by `MAX_GETTER_MAY_SET` (64) with a constant-path walk budget, so deeply nested and duplicated external getter chains stay bounded without rejecting valid external values. Tests: 5 semantic in `tests/semantic/s21-item-156-getter-expansion-limits.test.ts`, 1 g++ e2e in `tests/integration/s21-item-156-getter-expansion-limits-e2e.test.ts`; 40 related suites / 396 tests pass; reviewer CLEAN after fixes; lint/format/typecheck/purity/build clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **Item 155 merged (#513): reference members behind properties.** Reference members behind properties now follow codegen and constant paths: pointer/reference TYPE aliases, array-typed properties, library/interface receivers and properties, named/default method arguments, ADR/REF/REF_LINK parity, shared-reference locking (including REFERENCE TO FB properties and bare property roots), and bound standalone/named/library ARRAY OF REFERENCE TO initializers. Property value-store refusals cover indexed/whole-property paths, positional VAR_OUTPUT args, VAR_IN_OUT bindings and read-only output captures; property-aware VAR_IN_OUT type checks and library properties resolve; array-of-reference STRUCT defaults are refused through element aliases. Tests: 21 semantic in `tests/semantic/s21-item-155-property-reference-member.test.ts`, 9 g++ e2e in `tests/integration/s21-item-155-property-reference-member-e2e.test.ts`; 38 related suites / 390 tests pass; reviewer CLEAN after fixes; lint/format/typecheck/purity/build clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **Item 154 merged (#512): library blocks and interfaces in constant paths.** Library FB symbols and INTERFACE
    declarations are walked as path containers: members resolve through the library base chain, library FB properties
    and interface property prototypes follow their declared types (including nested interface chains, arrays and
    structs), PUBLIC/PRIVATE visibility and inherited library-base constants are respected, and property/VAR_IN_OUT
    semantics are preserved. Tests: 9 semantic in `tests/semantic/s21-item-154-library-interface-constants.test.ts`,
    1 g++ e2e in `tests/integration/s21-item-154-library-interface-constants-e2e.test.ts`; reviewer CLEAN after fixes;
    12 related suites / 223 tests and 5 focused files / 88 tests pass; lint/typecheck/format/purity/build clean. Full
    coverage gate deferred until all S21 follow-up items are complete.
  - **Item 153 merged (#511): constant pointee and reference rebind gaps.** Property declared pointees now follow
    aliases, further pointer levels, ARRAY and STRUCT containers through remaining steps even when the GET value is
    untraced, preserving constant members through struct fields and subscripts; getter values resolve
    `ADR`/`REF`/`REF_LINK`/`RefExpression` of accessor REFERENCE TO/REF_TO locals bound by `REF=`/initializers;
    REF_TO/REFERENCE TO (including TYPE aliases and array elements) on constant roots, PUBLIC members, struct fields
    and property pointees report `REF= cannot rebind ...`; PUBLIC members are followed by constant path walks.
    Tests: 10 semantic in `tests/semantic/s21-item-153-constant-pointee-gaps.test.ts`, 1 g++ e2e in
    `tests/integration/s21-item-153-constant-pointee-gaps-e2e.test.ts`; one item 115 expectation updated (untraced
    pointer-to-pointer struct getter local now resolves its declared constant member); reviewer CLEAN after fixes;
    12 related suites / 194 tests pass; lint/typecheck/format/purity/build clean. Full coverage gate deferred until
    all S21 follow-up items are complete.
  - **Item 152 merged (#510): getter return-value points-to.** Property GET pointer/reference values now follow
    global/member/struct-field/local/test-file initializers and assignments, nested properties, constant array elements
    and `REF=`; external pointers allow writes, `ADR`, calls and `REF=` through properties while internal, unknown and
    pointer-to-pointer cases stay refused. `walkConstantPath` tracks receiver initializers and merges member writes;
    `analyzeTestFile` includes SETUP/TEARDOWN/TEST assignments via `SymbolTables.getterTestFile`, with points cached by
    source AST and test file. Tests: 16 semantic in `tests/semantic/s21-item-152-getter-points-to.test.ts`, 1 g++ e2e
    in `tests/integration/s21-item-152-getter-points-to-e2e.test.ts`; item 115 expectations updated for external
    getter pointers; reviewer CLEAN after fixes; 12 related suites / 226 tests pass; lint/typecheck/format/purity/build
    clean. Left conservative: pointer values returned by user functions (interprocedural), and a pre-existing alias
    leak (`gp := kh.PT; gp^.v := 5` writes constant storage through an ordinary pointer). Full coverage gate deferred
    until all S21 follow-up items are complete.
  - **Item 151 merged (#509): FB positional arguments skip named claims.** FB invocations, `callWrittenArgs`,
    test-file ANY wrapping, string-literal length checks, FOR alteration checks, pointer-flow in-out analysis and
    program-call constant/arity checks now fill the unclaimed slots in declaration order; named output captures claim
    their slots where callee parameters include outputs. Local FBs extending a library FB include the library base's
    inputs/in-outs base-first, so `b(1)` reports an inherited ANY input instead of omitting it. Tests: 14 semantic in
    `tests/semantic/s21-item-151-fb-positional-claim.test.ts`, 1 g++ e2e in
    `tests/integration/s21-item-151-fb-positional-claim-e2e.test.ts`; reviewer CLEAN after fixes; 20 related suites /
    369 tests and 9 final suites / 212 tests pass; lint/typecheck/format/purity/build clean. Full coverage gate
    deferred until all S21 follow-up items are complete.
  - **Item 150 merged (#508): named assignments to VAR_OUTPUTs refused.** `F(o := 5)`, `b(o := 5)`,
    `b.M(o := 5)`, interface and library calls, inherited library outputs, program instances/array elements/members and
    TEST/SETUP/TEARDOWN method receivers now report `'o' is a VAR_OUTPUT: capture it with '=>'` (direct PROGRAM body
    calls report the program-qualified message). `fbOutputsOf` walks library bases; test-file errors dedupe identical
    diagnostics. Tests: 9 semantic in `tests/semantic/s21-item-150-output-store.test.ts`, 1 g++ e2e in
    `tests/integration/s21-item-150-output-store-e2e.test.ts`; reviewer CLEAN after fixes; 16 related suites / 312
    tests pass; lint/typecheck/format/purity/build clean. Full coverage gate deferred until all S21 follow-up items are
    complete.
  - **Item 149 merged (#507): method-call arguments in the shared binding.** Dotted `FunctionCallExpression` methods (`f.M(q := TRUE, s)`),
    `MethodCallExpression` normal/chain receivers and reference method validation now use the codegen-style named/positional
    binding. Method input/parameter lookup resolves TYPE aliases, unrecorded library archives, derived blocks extending
    library bases and library-typed chains. Tests: 6 semantic in
    `tests/semantic/s21-item-149-method-arg-binding.test.ts`, 1 g++ e2e in
    `tests/integration/s21-item-149-method-arg-binding-e2e.test.ts`; reviewer CLEAN after fixes; 16 method suites / 109
    tests pass; lint/typecheck/format clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **Item 148 merged (#506): library enum type shadowing.** Bare library enum values whose resolved enum type name is shadowed by a source
    global or PROGRAM now record a direct shadow conflict and refuse with `'EA' is declared here and also by
    library 'L', whose enumeration this program uses. Rename the declaration.` instead of emitting `EA::LA` against the
    shadowed name. Resolved operands track the checker's specific enum owner (sibling enums sharing member names do
    not false-positive); unresolved initial-value operands check all owners. Source names still shadow unused library
    enums. Tests: 5 semantic in `tests/semantic/s21-item-148-library-enum-shadow.test.ts`, 1 g++ e2e in
    `tests/integration/s21-item-148-library-enum-shadow-e2e.test.ts`; reviewer CLEAN after 2 rounds; item-108 and
    library-shadow suites pass; lint/typecheck/format clean. Full coverage gate deferred until all S21 follow-up items
    are complete.
  - **Item 147 merged (#505): properties through TYPE alias references.** `resolvePropertyName` resolves the initial type through
    `resolvedTypeName` and resolves each `EXTENDS` base through it, fixing property reads/setters through FB aliases,
    reference aliases (including alias chains, inherited and library FBs, `EXTENDS` alias bases) and the setter path
    (`ra.P := 8` now emits `.set_P(8)`, not `.get_P() = 8`). `accessEndsInReference`/`memberReferenceKind` follow alias
    reference members and struct fields; `generateAccessChain` and the THIS/SUPER subscript path wrap alias reference
    elements with `iec_ref`, and `detectPropertyWrite` resolves subscripted THIS/SUPER property write owners. Tests: 5
    semantic in `tests/semantic/s21-item-147-ref-alias-property.test.ts`, 2 g++ e2e in
    `tests/integration/s21-item-147-ref-alias-property-e2e.test.ts`; reviewer CLEAN after 2 rounds; 17 property suites /
    82 tests passed; lint/format/typecheck clean. Full coverage gate deferred until all S21 follow-up items are complete.
  - **Item 146 merged (#504): alias reference ANY and member checks.** The two item-146 failures were already fixed
    by item 140/145 alias following (`expandAccessAlias`, `AccessLookup.typeAlias`): `FW(rg)` with an alias
    `REFERENCE TO` builds with a `TYPE_REFERENCE` descriptor and `FW(s.r.x)` through an alias reference member
    resolves the target field (`TYPE_DINT`), including alias chains, function/FB/method inputs, `THIS` members and
    array alias references. Tests: 3 semantic in `tests/semantic/s21-item-146-alias-ref-any.test.ts`, 1 g++ e2e in
    `tests/integration/s21-item-146-alias-ref-any-e2e.test.ts`; reviewer CLEAN; lint/format/typecheck pass. No
    production code change; full coverage gate still deferred until all S21 follow-up items are complete.
  - **Item 145 merged (#503): per-reference shared global locking.** Replaced unit-wide `unitBindsSharedGlobals` with
    `src/backend/shared-references.ts`: reference paths per callable scope (program/FB/function/method/property
    parents, local/`VAR_EXTERNAL` shadowing, GLOBAL fallback), resolving member/array/pointer/call-result/interface/FB
    receivers and propagated through call arguments (including parenthesized and struct member suffixes),
    `VAR_IN_OUT` reference inputs, `FB_init` arguments, declaration initializers and nested `REF(...)` struct/FB
    initializers. `codegen.ts` uses path-specific locks/warnings and `iec_bind_shared` for nested reference
    initializers; program FB_init emission restores externals and reference arguments unwrap `REF(...)`; discarded
    reference-input pre-generation and serialized shared `REF` initializers suppress spurious `REF of` warnings;
    library metadata resolves library-base inherited members. Tests: 21 semantic in
    `tests/semantic/s21-item-145-ref-scope.test.ts`, 1 g++ e2e in `tests/integration/s21-item-145-ref-scope-e2e.test.ts`;
    reviewer CLEAN after 5 rounds; 27 related suites / 457 tests passed; lint/format/typecheck/purity clean. Full
    coverage gate deferred until all S21 follow-up items are completed (user 2026-12-18).
  - **Item 130 merged (#496): valid references and REF_TO ARRAY forms accepted.** `REFERENCE TO` CHAR/WCHAR/STRUCT
    binds a variable of an alias of it (CHAR/WCHAR added to `REFERABLE_ALIAS_BASES`; local/union/library/empty/opaque
    STRUCT aliases via `isAliasCompositeBase`). Parser accepts `REF(SUPER^.x)`/`REF(SUPER.x)` (refused for method-call
    operands) and inline `REF_TO ARRAY[...] OF T` in variables, STRUCT fields, inputs and TYPE aliases; `REF_TO
    ARRAY[*]` and misplaced forms (result/array element) are refused clearly. Type checking validates REF_TO ARRAY
    bounds, raw element storage (aliases/canonical elementary names/STRUCT/enum/nested/reference elements), REF/ADR/
    pointer/REFERENCE TO inputs, VAR_IN_OUT, declaration/global/struct/array initializers and value uses consistently.
    Library manifests record `elementReferenceChain` and `REF_TO ARRAY` alias shapes; loader/codegen restore element
    metadata (`libraryArrayElements`, `accessEndsInReference`) and library-array alias elements build with g++.
    Global pointer initializers reject REF/REFERENCE TO/integer expressions/REF_TO-returning calls while accepting
    ADR/address arithmetic/pointer-returning functions and methods. Tests: 41 semantic in
    `tests/semantic/s21-item-130-valid-refused.test.ts`, 1 g++ e2e run in
    `tests/integration/s21-item-130-valid-refused-e2e.test.ts`; updated `tests/semantic/s20-ref-string-enum-alias.test.ts`.
    Reviewer CLEAN at `5865d7f4`; broad reference suites 170 files / 5141 tests passed (only the 3 known
    `s20-library-fb-init.test.ts` failures, also present at base `ad9a9538`); lint/format/typecheck/build clean. Left
    (pre-existing): `REFERENCE TO ARRAY` target assignment `rp := REF(a)` is accepted and fails g++.
  - **Item 128 merged (#494): address and REF_TO forms that failed g++.** `pointeeOfWrapper` checks
    `dereferencedOperandType`: only a POINTER TO dereference yielding a raw value goes through
    `strucpp::iec_pointee_var`; REF_TO dereferences and pointer/REF_TO targets take the address they already have
    (`ADR(px^)`, `ADR(r^)`, `ADR(ppx^)`, pointer aliases, subranges). `addressSelectionInputs` accepts MAX/MIN/LIMIT via
    `passThroughArguments` so `MAX(ADR(x), ADR(y))` into POINTER TO / REF_TO inputs uses `selected_address`; interface
    address operands in selections are refused for interface targets and REF_TO inputs. New runtime
    `strucpp::address_equal` (C++14 SFINAE: existing `==` when well-formed, else `address_bits`) backs `addressEqual`
    (`ADR(itf)`, interface aliases, ADR of differing scalar/alias/string-length/raw/subrange/inline-array storage).
    Tests: 9 semantic in `tests/semantic/s21-item-128-address-ref-forms.test.ts`, 3 g++ e2e runs in
    `tests/integration/s21-item-128-address-ref-forms-e2e.test.ts`; reviewer CLEAN at `199ce6f0`; focused suites 267
    tests passed after final fixes; lint/format/typecheck/build clean.
  - **Item 127 merged (#493): names and constants that failed g++.** `array-bounds.ts`: a STRING/WSTRING length in a
    POU/element type refuses an undeclared name, enumeration value, CONFIGURATION constant, VAR_EXTERNAL variable,
    library constant with no recorded value or shared library constant (`libraryConstantKind`); supplied constants
    and unambiguous archive C++ constants stay accepted; TYPE/VAR_GLOBAL messages distinguish no-value/shared library
    constants. CASE labels: a single label reading a variable is refused (`refuseVariableCaseLabel`, qualified enum
    labels `E.EB`/`le.L1` beside a variable allowed, unknown member reported as such); labels naming source, library,
    inherited-base or library-base constants lower to selector comparisons (`caseCompare`, `caseLabelSymbol` via
    `lookupStorage`/`isConstantSymbol`); library `readOnly` constant values now load as declaration `initialValue` in
    `makeVarSymbol`, so duplicate-label warnings and `--strict` errors cover inherited constants. A CONFIGURATION/
    RESOURCE global colliding with a FUNCTION/FUNCTION_BLOCK/PROGRAM/INTERFACE/TYPE is refused in
    `validateConfigurationGlobalNames` (enum members exempt for item 79). `-9223372036854775808` emits
    `(-9223372036854775807LL - 1)` in `codegen`/`type-codegen` (`negativeLiteralMin`). Tests: 15 semantic in
    `tests/semantic/s21-item-127-names-constants.test.ts`, 3 g++ e2e runs in
    `tests/integration/s21-item-127-names-constants-e2e.test.ts`; reviewer CLEAN at `60a32b25`; targeted suites 41
    files / 913 tests passed; lint/format/typecheck/build clean.
  - **Item 126 merged (#492): ARRAY forms that failed g++.** (a) A STRUCT field default naming a constant ARRAY lowers through `generateInitializerValue` unwrapping the folded parenthesized array literal; a scalar field naming an ARRAY constant is refused (`Cannot assign an array to a single value`; library array aliases resolve through manifest baseType/arrayDimensions, unknown old archives not refused). (b) 2D/3D runtime arrays have element-typed initializer-list constructors (`initializer_list<T>` flat and nested) for mixed literal kinds and TIME/LTIME rows; headers stay C++14-clean. (c) 4+ dimensional ARRAYs: named ARRAY types use nested `Array1D` via `formatArrayType`; nested `IEC_ARRAY_1D::at(i, ...)` accesses levels; `rank`/`lower_bound`/`upper_bound` recurse through nested elements; a `leaf_type` flat initializer constructor fills row-major mixed literals; `iec_subrange_store_each` recursively checks nested arrays; 4D+ ARRAY OF STRUCT initializers use the leaf composite type via `StructInitEmitter.typeCppName` (codegen `structTypeCppName` resolves local/library aliases and library STRUCTs, passed as `TypeCodeGenOptions.structCppName`). (d) `checkVariableSubscripts` uses the field's declaration TypeReference shape, so `s.a[1,1]` on a 1D ARRAY field is refused. Tests: 7 semantic in `tests/semantic/s21-item-126-array-forms.test.ts`, 3 g++ e2e runs in `tests/integration/s21-item-126-array-forms-e2e.test.ts`; reviewer CLEAN at `3cbf8032`; targeted suites 13 files / 186 tests.
  - **Item 121 merged (#491, `cf3786b4`): STRUCT field defaults reading a global through a member or a library global.** `struct-defaults.ts` now refuses non-constant globals reached by a member/subscript/list path (`lh.q`, `G[0]`, `GVL.LH.Q`) with the existing `global variable, not a constant` error; non-constant library globals (from `manifest.globals`, first declaration/source wins) are included, including a library's own STRUCT. A source CONSTANT read through a member or element (`KC.X`, `GARR[0]`, list-qualified) is refused as `reads a constant through a member or element, which is not folded` (library constants still compile as their inline globals precede types). Inherited STRUCT fields (source EXTENDS chains and library base STRUCTs' manifest fields/extends) are in the shadowed-field set, so `CFG.Q` stays a field when a source or library global is named `CFG`. Tests: 6 semantic in `tests/semantic/s21-item-121-struct-default-globals.test.ts`, 1 g++ e2e in `tests/integration/s21-item-121-struct-default-globals-e2e.test.ts`; reviewer CLEAN at `6783cf3c`; struct-related suites 5 files / 53 tests passed.
  - **Item 119 merged (#490, `79b9e171`): a test file's own VAR CONSTANT is a constant.** `buildTestScope` (analyzer.ts)
    defines test-local `VAR CONSTANT` symbols as `kind: "constant"`, so assignment, FOR, `REF=`, `ADR`/`REF`,
    `VAR_IN_OUT`, output capture, constant FB calls and property/struct writes are refused while reads work;
    test member-access/path checks (`checkTestMemberAccess`, `checkTestLibraryMethodCall`, `checkTestMemberPath`)
    treat constant symbols like variables; test call arguments run `validateReferenceToArguments`
    (`rf(r := kn)` refused like source); `validateTestVarBlocks` requires an initializer on test-local
    `VAR CONSTANT` except `VAR_INPUT`/`VAR_EXTERNAL` and mirrors source `VAR_OUTPUT`/`VAR_IN_OUT` constant refusals.
    Test-main codegen is unchanged (no `const` qualifier): const-qualifying test locals broke valid writes through
    constant `REFERENCE TO`s, `FB_init`/MOCK on constant FBs and constant program calls (source codegen keeps its
    own pre-existing const behavior; source constant PROGRAM calls still fail g++). Tests: 4 semantic in
    `tests/semantic/s21-item-119-test-var-constant.test.ts`, 2 g++ test-runner cases in
    `tests/integration/s21-item-119-test-var-constant-e2e.test.ts`; reviewer CLEAN at `55b622b9`; targeted suites
    12 files / 204 tests passed.
  - **Item 118 merged (#489, `42d2632b`): calls that failed g++ or were parse gaps.** (a) `THIS^.c(i := 2)` / `THIS.c(...)`
    invoke a member FB instance with its mangled/`iec_ref` expression (`selfMemberInstanceCall`, `getFBInvocationType`
    handles `SUPER` roots and `reference_to`); `THIS^.cs[0](...)` keeps its subscript; `SUPER^.c(...)`,
    `SUPER.c(...)`, `SUPER^.cb[0](...)`, `SUPER.cb[0](...)` invoke the base member/array element. Last-step
    `REFERENCE TO` members on THIS/SUPER dereference through `iec_ref` (`THIS^.r(i := 2)`, `THIS^.r.M()`).
    (b) Parse gaps fixed: `kps^.fa[1]()`, `kh.pc^()` (`isInstanceCallAhead` walks caret and accepts a final
    subscript/dereference before `(`); `SUPER^.cb[1].M()` (`superMemberTail` allows steps before a call);
    `THIS^.cs[0].M()` expression (`selfMemberTail` likewise); selectors on THIS/SUPER call chains kept
    (`THIS^.cs[0].Self().Inc()`, statement `SUPER^.cb[1].Self().Inc();`; `selectorsOnSelfCall` applies to
    `MethodCallExpression`/instance calls; `superCallStatement` parses selector loops). (c) THIS/SUPER member calls
    validate unknown members, named arguments and callable kind (`checkDottedMethodCall` no longer skips THIS/SUPER;
    `calledFbType` resolves instance paths via `memberChainOwner`; `checkFbInstanceCallNames` checks instance calls;
    `checkFbCallArgumentNames` accepts `reference_to`). Tests: 5 semantic in
    `tests/semantic/s21-item-118-calls-fail-gpp.test.ts`, 4 g++ e2e runs in
    `tests/integration/s21-item-118-calls-fail-gpp-e2e.test.ts` (test file call into an FB's internal `c : C`
    already compiled at base, locked); reviewer CLEAN at `b082e54f`; targeted suites 12 files / 355 tests + 10
    related suites / 53 tests. `THIS` in a PROGRAM METHOD is refused on purpose: only a FUNCTION_BLOCK has instances (the user, 2026-12-24).
  - **Item 117 merged (#488, `ab714991`): valid code refused around constants accepted.** `constantWriteTarget`
    (symbol-table.ts) gives the walked root/member constant path and undefined where a dereference, REFERENCE TO or
    VAR_IN_OUT leaves it; analyzer assignment targets and type-checker `writeTargetInfo` (`constantStorage` for
    ADR/REF, `writtenConstant` for outputs/in-outs, `refuseReferenceToUnbindable` for REF= sources,
    `validateInOutArgument`) use it. Accepted: `kh.rc := 3`, `ks.rc.i := 5`, `r REF= kh.rc`, `kp^ := 1`,
    `Inc(kp^)`, `Inc(ks.rc.i)`, `Inc(kr)`; `kb.bio()` through a constant's VAR_IN_OUT FB member. **Decision
    (implementation, 2026-12-17, closing the open question in item 117):** a VAR_IN_OUT counts like a REFERENCE TO
    (leaves the constant, reaching the caller's target), because IEC passes VAR_IN_OUT by reference. A METHOD's bare
    PROPERTY named like a global constant is no longer taken for it (`P := 3`, `Inc(P)` accept); only the enclosing
    FB's bare property shadows a global (`hidesGlobalAsOwnProperty`), so a constant instance's property (`kh.P` ADR,
    REF=, Inc, output capture) stays refused as `'kh'`. `VAR_EXTERNAL` of a library global is validated (type /
    shape; constant requires VAR_EXTERNAL CONSTANT) and reached by name; codegen `collectFBExternals` skips library
    globals for FB/FUNCTION as for file-scope globals (`buildProjectModel` takes the finalized libraries). Tests: 7
    semantic in `tests/semantic/s21-item-117-constant-valid-code.test.ts`, 2 g++ e2e in
    `tests/integration/s21-item-117-constant-valid-code-e2e.test.ts` (Program/FB/Function library external);
    reviewer CLEAN at `dc962939`; targeted suites 13 files / 222 tests passed.
  - **Item 113 merged (#484, `d784132a`): a long expression overflows the stack.**
    A few thousand binary terms (`y := k = 1 AND ...`, `1 - 1 - ...`, a CASE label `1 - -1 - ...`) hit
    "Semantic analysis failed: Maximum call stack size exceeded". Recursive consumers of the left-heavy binary
    tree made stack-safe/iterative or memoized: `walkAST` (preorder explicit stack, `getChildren` exported),
    `StandardParameterNames.visit`/`collectEnumMembers`, `setFileOnSpans`, `containsDereference`, `addressMisuse`,
    `untypedIntegerConstant` (explicit stack + `WeakMap` cache), `pointerOperandInfo` (skip recursion for
    non-offset/non-reference operators), `markIntegerPowers`/`markRealPowers`, analyzer `validateExpression`,
    `walkExpressionForAccessViolations`, `checkExpressionForUndeclaredVars`, `requireAdrFeatureIn`; type-checker
    folds the left spine of a binary chain bottom-up in `inferBinaryChain` with a resolved-type cache, and codegen
    does so in `generateBinaryExpression` (`binaryCodegenCache`, memoized `widenedPowerType`, `fitsDint`,
    `holdsWideConstantShift`, `pastDintConstantCpp` untyped-constant cache); AST builder hoists `nodeToSourceSpan`
    out of the binary loops (parse is linear). Review fixes: iterative `wideShiftArithmeticValue`,
    `isUntypedBitConstant`, `addressSource`, `isOffsetComputedAddress`, `holdsRefusedReferenceArithmetic`,
    `isAddressOperand`/`isAddressArithmetic`/`isAddressVariable` and `adrArithmetic` (rendered whole from the chain
    top, term info memoized); memoized `untypedConstantKind` left spine, `addressChainSummary` (replaces per-node
    `chainTerms` scans), `isAddressValue` and `addressSource`/`addressMisuse` caches; `refuseStringOperands` checks
    string kinds before `addressSource`; pointer offsets count for `pointerOperandInfo` via +/- only; codegen
    `pastDintConstant` runs on every left-spine node; diagnostic order restored in analyzer and power marking;
    `untypedIntegerCache` split plain/excluded. 8000-term subtraction, 6000-term `2147483647 + 1 + ...` into LINT
    compile clean (~0.8–0.9 s); 12000 terms also clean. Tests: 2 semantic in
    `tests/semantic/s21-item-113-long-expression.test.ts` (6000-term AND; 3000-term subtraction and 1500-term CASE
    label) and 1 g++ e2e in `tests/integration/s21-item-113-long-expression-e2e.test.ts`. Second review fixes:
    left-spine codegen applies `generateExpression` postprocessing (`addressInto`, `enumBaseCast`,
    `selectedAddress`, `viewedResult`) to inner nodes; `inferBinaryChain` pre-marks `innerChainNodes` before the
    bottom-up loop so inner chains skip `refuseAddressArithmetic`; `typedConstantOverflow` keeps the paren/unary
    operand type. Focused suites 17 files / 258 tests passed.
  - **Item 111 merged (#481, `226392dc`): test-file calls that fail g++.** In a `--test` file: an FB held in a
    STRUCT (positional, nested, through `REFERENCE TO ST`) was not marked an FB call; fixed in
    `memberInstanceCall`/`testFbMemberCall` and `setScopeFromVarTypes` fills `currentScopeVarRefKinds` while test
    `resolveType` keeps the `IEC_REFERENCE_TO<...>` wrapper. `Main.fbs[1](...)` emitted `MAIN(5)`; `getFBInvocationType`
    and `invocationTargetType` resolve a reached PROGRAM as the instance base and `emitPOUCallLine` only `.run()`s a
    plain instance call. Test/SETUP locals named like their type (`g : G`, `st : ST`) are mangled per scope
    (`mangleLocalNames`/`setupDeclarationName`/`localDeclarationName`, also in MOCK paths). A plain value passed to a
    library FUNCTION's explicit `__SYSTEM.AnyType` input (also through a type alias) is refused in test files and
    sources (only generic ANY inputs are skipped in `checkStrictArguments`, explicit descriptor inputs resolve
    aliases and check as STRUCT inputs; in a test body only the test-file message is reported). Tests: 6 semantic in
    `tests/semantic/s21-item-111-test-file-calls.test.ts`, 1 g++ e2e in
    `tests/integration/s21-item-111-test-file-calls-e2e.test.ts`.
  - **Item 109 merged (#479, `20a75844`): a REFERENCE TO a shared global gets no race warning.** With `rg REF= g`
    (`g` a CONFIGURATION global read by two tasks), `ADR(rg)` and an ANY argument `FW(rg)` took the unlocked storage
    with no warning, while `ADR(g)` and `FW(g)` warned. The shared-global warnings in `codegen.ts`
    (`addressedOperandBody`) keyed on `programExternals` by the operand's own name. `addressedOperandBody` now warns
    for `ADR`, `REF`, `REF_LINK` and an ANY argument of a `REFERENCE TO` that may be bound into a shared global — a
    local (`rg`), one through a TYPE alias, a member reference (`s.r`, `THIS.r`, also a member typed as a reference
    alias, and a field through it `s.r.x`, found by `sharedMemberReference`) — (`ADR of the reference 'rg', which may be
    bound to a shared global: ...`); `isSharedGlobalRaceWarning` lets it through `analyze()`. A reference to an FB or
    interface, an alias of one included and inherited members too, is excluded. Alias-aware resolution
    (`resolvedTypeName`, `aliasTargetType`, `accessLookup.field`, `resolveMemberType`, root type resolution,
    `renderAccessTail`/`generateAccessChain` initial type) and reference detection (`scopeRefKind`,
    `memberReferenceKind`, `isGlobalReferenceRoot`, `isReferenceMember`, `sharedMemberReference` alias roots) let
    fields through reference members of alias types (`s.r.x`, through TYPE aliases of structs and arrays) and root
    variables of alias reference types (`r : RR`, `VAR_EXTERNAL gr : RR2`, inherited members) lock and mangle (`XX_`),
    and `REF=`, `REF`, `REF_LINK` and a REFERENCE TO input of a raw-held elementary/string alias global wrap it in
    `iec_var_at` (ADR and ANY stay raw). Tests: 13 in `tests/semantic/s21-item-109-shared-ref-race.test.ts`. The
    unit-wide warning was fixed in #503, alias reference ANY/member checks in #504, and property access through a
    reference to a target TYPE alias in #505.
  - **Item 108 merged (#478, `cf64bf6c`): a bare library enum value fails g++.** A library
    enumeration's value used bare (`IF X1 = X1`, `b := LA = LB`) in a program that never names the enumeration's type
    emitted the qualified `EA::X1`/`EA::LA`, but the tree-shake did not mark the enumeration's chunk reachable, so
    `enum class EA` was absent and g++ failed. `shakeLibraryChunks` now seeds the enum type of a bare enum-member read
    from its resolved enum type (`resolvedType.typeKind === "enum"`); when the checker kept no resolved type (an
    initial value), the enum-owner lookup seeds it unless the enclosing POU declares the name. `computeChunkDeps`
    (`src/library/library-chunks.ts`) records the enumeration as a dependency of a library chunk whose body reads one
    of its values bare or as `EA#LA` (the enum's own member set), so a consumer calling that function gets the enum
    chunk. Tests: 5 semantic in
    `tests/semantic/s21-item-108-bare-library-enum.test.ts`, 2 g++ e2e in
    `tests/integration/s21-item-108-bare-library-enum-e2e.test.ts` (print `1 0` and `1`). The shadowed library enum
    type follow-up is fixed in #506.
  - **Item 110 merged (#477, `f395e6d2`): positional arguments bound to the wrong input.** The checker
    bound a positional argument by its argument index or a filtered input list (`boundInput`, `inputs[positional++]`,
    `inputs[i]`), while codegen fills the unclaimed slots in declaration order (`bindArgumentsByName`). One shared
    mapping now does the same (`CallParameter`, `callParametersOfBlocks`, `bindCallArguments`, `callParameters`,
    `argumentBinding` in type-checker.ts), threaded through `checkStrictArguments`, `wrapAnyArguments`, the bare-value
    settle loop, `thisAsAddressArguments`, `refuseValueViewArguments`, `refuseNarrowAddressArguments`,
    `refuseIntegerPointerArguments`, `refuseInstanceArguments` and the enum, STRUCT, REFERENCE TO and VAR_IN_OUT checks
    (`boundArgumentInput`); a binding with an output parameter for the argument is trusted (its absence of an input is
    not a fall-through), which also fixed the library FUNCTION with a VAR_OUTPUT before an ANY input (`LO(y, x)`). An FB
    call has its own binding (`fbPositionalParameters`: VAR_INPUT and VAR_IN_OUT, base first, a named argument taking no
    positional slot, as `fbPositionalParams`; a library FB's archive lists its bases' inputs then in-outs), and a
    library FUNCTION shadowed by an FB instance keeps the instance's path; the ANY pre-pass (`any-inputs.ts`) wraps
    with the same claimed/free rule. Tests: 8 semantic in
    `tests/semantic/s21-item-110-argument-binding.test.ts` and 1 g++ e2e in
    `tests/integration/s21-item-110-argument-binding-e2e.test.ts` (the mixed call prints `10`).
  - **Test infrastructure merged (#476, `fix/test-program-timeouts`): every compiled test program runs under a hard
    timeout.** `compileAndRunStandalone` ran each binary through `execSync`, whose timeout kills only the shell: three
    item-124 test programs kept looping after their tests ended (15–18 h, stopped by hand). `tests/integration/test-helpers.ts`
    has `runProgram`/`runProgramRaw`/`runProgramMerged` (`spawnSync`, SIGKILL at the deadline, wrapped in coreutils
    `timeout -k 1` so the program dies even if the runner is killed; on Windows without it, by the user's decision of 2026-12-24: 6 instead of 33 ms a run, but a runner killed while a program loops leaves that program running); every test that runs a compiled binary uses one
    (37 files), `runE2ETestPipeline` keeps a signal-killed program's exit code 1 (a deadline kill throws), and
    `tests/integration/program-timeout.test.ts` checks an endless loop is killed and leaves no process. Left: the default
    deadlines (5 s standalone, 10 s pipeline) are unchanged, so a very slow target still trips them.
  - **Item 115 merged (#475, `eb7904c6`): constant writes item 96 does not see.** Four
    silent gaps.
    (a) A library FB's `VAR CONSTANT` was a plain member in a consumer: `makeVarSymbol` carries the archive's `readOnly`
    onto the member's declaration (`libraryConstant`), so a derived FB's `lk := 1`, `SUPER^.lk := 2` and
    `ADR(SUPER^.lk)` are refused by the item-96 checks. (b) `THIS^.PG^.kf := 3` through a PROPERTY whose GET returns
    `ADR(THIS^)` was not followed: `walkConstantPath` dereferences the property's declared type and resolves the
    members after it statically, as the generated C++ does (`get_PK()->KF` on the declared pointee), whatever instance
    the GET returns; a derived block's shadowing `VAR CONSTANT` is therefore not reached through a base-typed property
    (a POINTER TO D property does reach it). A GET returning a pointer to an object without a constant member (a STRUCT
    field) keeps the write accepted. It follows a REFERENCE TO property
    with or without a `^` (a `GET P REF= THIS^` is read as an assignment), reads the GET's statements along every path
    (a copy keeps its value, a later assignment replaces it, an IF/CASE/loop merges the values its branches can leave,
    a constant-true IF takes its branch only, a RETURN leaves with the values its path holds), every reference resolves
    again (a memo keeps a chain linear), the accessor's own names hide a property of the name. The GET's value is then
    traced only to name the write: the traced target when it reaches the same member (`P^.KF`), else the property path
    (`THIS^.PK^.KF`); a getter value that reads the same property again ends within 32 nested expansions and falls back
    to the property path. A
    getter's THIS is the candidate instance, not the enclosing block. A
    property of the same block wins over a member of the name; a nearer block's member hides a base property (a VAR_TEMP
    included, as the code generator resolves it). (c) A multi-level
    pointer (`pp : POINTER TO POINTER TO G`, `pp^^.kf`) stopped
    at the first `^`: `containerOf` peels one reference level per dereference. (d) `THIS^.gs[1].kc(i := 3)` parsed as a
    call of `THIS.GS` and dropped `[1].kc`: `buildThisStatement` builds a `MethodCallExpression` on the access path before
    the last field, so the call is checked (a `VAR CONSTANT` array element is refused as a constant-instance call) and the
    named argument reaches the method. Tests `tests/semantic/s21-item-115-constant-writes.test.ts` (28) and
    `tests/integration/s21-item-115-constant-writes-e2e.test.ts` (2, g++ run: `50 6`). The property branch also answers
    for a call of a CONSTANT instance reached through a PUBLIC property from outside (`kc.PK^.m()`) and for a `REF=`
    that rebinds a constant reference behind one; a getter expansion that re-reads the same property ends. The write
    and `REF=` checks follow a PUBLIC property on a block outside the walk (`f.PK^.kf := 3`, `kh.PK^.rc REF= y`). A
    getter value is handled by the points-to analysis of item 152 (external pointers accepted; internal/unknown
    refused), and item 153 follows declared pointees through aliases, further pointer levels, ARRAY and STRUCT types,
    getter ADR of accessor REFERENCE TO locals, and constant REF_TO/REFERENCE TO rebinds. Item 155 follows a
    reference member behind a property in codegen and constant paths; item 156 merges deep conditionals and caps
    getter may-set expansions.
  - **Item 125 merged (#474): a wrong type through `^^`.** A dereference reached a type only
    as an elementary last step: `rr^^` of a `REF_TO REF_TO` and a whole `pa^` were untyped, so `rr^^ := 'abc'` and an
    `ARRAY OF INT` through a pointer into an `ARRAY OF REAL` passed. `inferVariableType` now takes the declaration's shape
    after the dereference (`resolveAccessType` over the access chain): the referent of an intermediate `REF_TO` the next `^`
    uses, and a last-step ARRAY as the inline-array type its variable has; a pointer TYPE alias of an inline ARRAY is
    expanded and typed as that inline ARRAY (a whole ARRAY by-value input, an ANY input refused). `checkArrayValue`
    resolves a whole ARRAY reached through a dereference (parentheses included) and checks it
    like an array variable; a dereferenced ARRAY must be the target's own type, while a plain ARRAY store keeps element-wise
    assignability (deliberate: `pl := ai` widens, `pl := pa^` is refused). A dereference into a scalar store is classified
    too (`x := pa^` is "an array to a single value"). A CHAR/WCHAR write target keeps `adaptDereferencedCharStore`, its
    other uses are typed and checked; a dereferenced elementary alias pointee is its base (as `p^` always was), another
    alias pointee (FB, struct, union) keeps the alias; a
    last-step POINTER chain stays untyped as before, the untyped re-check used by the S17 softening stays untyped, and a
    nested reference counts like the single-level one so its severities match. Tests
    `tests/semantic/s21-item-125-deref-types.test.ts` (15) and `tests/integration/s21-item-125-deref-types-e2e.test.ts` (2,
    g++ runs). Left: a `TYPE PA : POINTER TO ARRAY[...]` STRUCT member (`t.pa^`) is not expanded; the exactness rule
    covers member, subscript and by-value input forms of a dereferenced ARRAY.
  - **Item 142 merged (#501): block calls through pointers, defaults and interface arguments.** `standard-parameter-names.ts`
    rejects duplicate named inputs on FB/method/function calls alongside standard blocks/functions. Named block calls resolve
    through pointer aliases, `p[0].c`/`THIS^.k` members and pointer elements; `THIS.CU.foo` is refused by item 140's self
    typing. Input defaults: `lower-input-defaults.ts` lowers defaults reading block members, other inputs, globals/constants,
    reference members/properties or block/program methods into generated FUNCTIONs/METHODs with parameters (deferred rewrites
    with rollback, Program methods, FB/interface aliases, dotted input-root calls); codegen evaluates them with receiver/input
    substitutions and types, evaluates side-effecting receivers once, orders supplied arguments before omitted non-constant
    defaults, unwraps reference defaults, and supports `Helper()`/`THIS.Helper()`/`SUPER.Helper()`/private helpers with state
    persisting across defaults. Interface inputs resolve aliases, reference properties, block results, pointer fields/arrays/
    `REF_TO` and value properties for FUNCTION/METHOD/FB inputs with CASE-safe temporaries. Parenthesized and 2-D/3-D array
    literals work; library chunks include dotted method-call roots (`gk.M()`, `gi.M()`); `ADR(X)` of a library FUNCTION seeds
    its chunk; global `POINTER TO` initializers may read a property getter (`global-initial-order-e2e` fixed). Tests 5 semantic
    in `tests/semantic/s21-item-142-pointer-calls.test.ts`, 16 g++ e2e in
    `tests/integration/s21-item-142-pointer-calls-e2e.test.ts`; related 37-file suite 277 tests passed; lint/format/typecheck/
    purity/build clean; independent reviewer CLEAN after six rounds. Left (pre-existing/unrelated): `[z,z]` blocks into ARRAY OF
    interface literals, method calls on alias-interface array elements, false instance match for
    library METHOD `Calc` default `Calc(4)`.
  - **Item 140 merged (#500): pointer elements, string characters and temporal outputs.** `AccessStep` subscripts carry
    type-checker annotations (`pointerElement`, `pointerTarget`, `pointerWrapped`, `stringElement`, `rawStringBase`).
    `resolveAccessType`/`AccessLookup.typeAlias` follow plain TYPE aliases (pointer and string aliases included), pointer
    subscripts reach the pointer target and STRING/WSTRING subscripts CHAR/WCHAR. `inferVariableType` marks pointer
    elements, raw string bases and THIS/SUPER member paths through a synthetic self symbol (non-annotated self accesses
    keep the previous `selfMemberType` result); `accessedElementaryType` adapts CHAR literal stores through THIS/SUPER,
    and `validateInOutArgument` resolves THIS/SUPER members through the same synthetic symbol. Codegen wraps raw pointer
    targets and string bases with `iec_var_at`, binds pointer elements and THIS/SUPER dereferences correctly, resolves FB
    invocations through pointer elements and pointer aliases (`getFBInvocationType`), widens/narrows temporal outputs
    (`TIME` to `LTIME` and date/tod/dt forms), copies string-element outputs through CHAR temporaries, and generalizes
    shared-global VAR_OUTPUT copies and shared `__DELETE` (parentheses, struct fields, array elements, indexed operands
    under the lock). Tests 9 semantic in `tests/semantic/s21-item-140-pointer-elements.test.ts`, 9 g++ e2e in
    `tests/integration/s21-item-140-pointer-elements-e2e.test.ts`; focused suites 44 files / 597 tests (596 passed, one
    pre-existing failure in `s20-ref-member-locks-rest-e2e` also at `f514c8c6`) and 20 in-out/self files / 268 tests
    passed; lint/format/typecheck/purity/build clean; independent reviewer CLEAN after three rounds (THIS/SUPER member
    annotations, CHAR literal adaptation, VAR_IN_OUT pointer dereference fixed).
  - **Item 139 merged (#469): shared ARRAY globals and pointers to a STRUCT.** (a) A read's
    index was snapshotted at statement start, before an operand or argument to its left (`Bump() + ga[gb[0]]` read `gb`
    first): `sharedIndicesUnderLock` hoists only indices of lvalues a statement writes (`writtenExpressions`), and a read
    reads its index where it stands. (b) An index reaching a second lock through a PROPERTY getter (`ga[f.P]`) or a
    REFERENCE TO member or variable (`ga[ls.r]`, `lr.arr[f.Q]`) was not recognized: `indexTakesOtherLock` and
    `readsSharedGlobal` count both. (c)-(d) A FUNCTION output into
    an element or bit of a shared global (`Out(o => ga[Tick()])`, `gbits[0].5`) read its index twice and, for a bit, stored
    into a locked rvalue (lost): `InOutCopyArg.sharedElement` (and `once`) snapshots the index in `inOutCopy`, and the
    copy-out goes through `compositeGlobalStore`. (e) `EN := ...` did not guard the copy-in (a null `gp` faulted): the
    copies of the guarded call are deferred (`enDeferredCall`, `deferredCopyIns`) into its EN block; EN is evaluated
    before the guarded call's output index, so a side-effecting EN written last orders differently from base. Tests
    `tests/integration/s21-item-139-shared-element-locks-e2e.test.ts` (17, g++ and STRUCPP_THREADED). A first review found four
    regressions, fixed: an FB instance's EN call (`fa(EN := ..., o => ga[gb[0]])`) nested locks (its copies are not the
    deferred kind, so `enDeferredCall` leaves an FB call out of the deferral); an indexed REFERENCE TO element used as an output, in-out or
    ADR in assignment form lost its lvalue (assignment values' written arguments are hoisted again, `callWrittenArgs`, except
    copies of an EN call); a type-converted VAR_IN_OUT `UseL(io := ga[Bump()])` reran the index on copy-out (the VAR_IN_OUT copy
    branch sets `sharedElement`; this also makes a scalar-reading index run once, where base ran it twice, and the value changes
    from writing another element); and a write's index that only *seemed* to take a lock (`ga[Mark(ls.r)] := ReadN()`) was
    hoisted ahead of the value (statement hoisting uses `indexTakesOtherLock(…, false)`; `compositeGlobalStore` snapshots such
    an index at the store, after the value; a locked-reference or member target keeps the older hoist and order). A second
    review found two more, fixed: an assignment's EN-guarded call hoisted its index outside the guard (the assignment now
    passes its guarded call), and an FB instance's EN call did too (FB calls are guard-excluded again, `enDeferredCall` keeps
    their copies out of the deferral). A third review found one regression, fixed, and a fourth found the first fix too broad, corrected: an
    FB in-out bound to an indexed reference element (`fa(io := lr.arr[gb[0]])`) failed g++; `callWrittenArgs` now resolves an
    FB instance's VAR_IN_OUT names (`fbInOutNames`, from this unit or a library) through named or positional arguments
    (`fbPositionalParams`), so only in-out arguments count as written and an FB input's index stays where it stands. Older and not
    fixed: EN FALSE still runs an index of an output into a
    local or member reference (`o => lr.arr[gb[0]]`) and of an FB VAR_IN_OUT binding (`fa(io := gq[gb[Tick()]]^)`), in
    every tree too; a mixed named-then-positional FB call (`fa(x := 1, gv)`) binds the positional to the first parameter
    again, leaving a VAR_IN_OUT unbound (runtime null-reference fault, no diagnostic), and positional arguments to a local FB
    extending a library FB ignore the base's parameters (the checker binds them base first, `fbPositionalParams` does not).
  - **Item 133 merged (#499): library lookups and archives.** Duplicate `.stlib` archives are deduplicated by library name
    (`dedupeStlibArchives`, `library-base.ts`; `runPipeline`, CLI `discoverStlibsFromPaths`, library compile dependencies).
    `libraryBaseLibraries` moved beside `LibraryBlockResolver`; library bases follow the archive-recorded base library in
    `library-namespaces.ts` (`blockMemberNames`), `ambiguous-library-names.ts` (`pouMemberNames`), `clash-renames.ts`
    (`memberNames`), `test-any-inputs.ts`, analyzer/member/method renaming, `libraryFieldType` (library FB EXTENDS chain),
    and codegen member/hiding helpers (`memberInChain`, `fbChainEntries`, `addInheritedMangledNames`, `needsFieldMangling`,
    `libraryBaseFieldType`). `library-compiler.ts` wraps LTIME leaves in TIME ARRAY defaults through aliases and nested
    arrays, including dependency manifest aliases; `LibraryTypeEntry.arrayShape` records variable-length `ARRAY[*]` aliases,
    the loader restores VLA `ArrayDefinition`s, and analyzer/type-checker refuse fixed ARRAYs of or storage of a library VLA
    type. Tests 14 semantic in `tests/semantic/s21-item-133-library-lookups.test.ts`, 5 g++ e2e in
    `tests/integration/s21-item-133-library-lookups-e2e.test.ts`; related 25 suites 479 tests pass; lint/format/typecheck/purity
    clean; independent reviewer CLEAN after two rounds (cross-library TIME alias resolution, codegen hidden-helper shadow
    lookup, reference-array VLA preservation, no options mutation fixed). Left: archives built before `arrayShape` cannot
    expose a library ARRAY[*] alias (rebuild needed); codegen fallback without symbol tables remains name-keyed.
  - **Item 132 merged (#498): test-file declarations and names.** A `--test` file's ARRAY bounds and STRING lengths
    resolve in its SETUP/TEST scopes and the source globals (`test-file-bounds.ts`, called from `analyzeTestFile`
    and `generateTestMain`; source AST or symbol-table globals, supplied and library constants); `ARRAY[0..N]`,
    constant expressions and `STRING(N)` build. `lowerTestInlineArrayElements` lowers an array of arrays in SETUP
    and TEST VAR blocks to `testFile.inlineTypes` (no longer refused; `iec-3` refuses with the source-style
    message) with its bounds resolved against source/test constants. `lowerTestFileLibraryNamespaces` lowers
    `NS.X` qualified calls, types (also inside hoisted inline types), globals, FBs and enum values in test files under `library_namespaces`
    (feature-off reports the feature once per use and lowers known names so no follow-ups follow); compile keeps
    the pre-clash-rename archives on `SymbolTables.resolvedLibraries` for it. `generateTestMain` runs both passes
    when called without analysis, and gives test inline types the source enums in codegen; ambiguous-name
    warnings skip lowered namespace references. Tests: 13 semantic in
    `tests/semantic/s21-item-132-test-file-declarations.test.ts`, 2 g++ e2e in
    `tests/integration/s21-item-132-test-file-declarations-e2e.test.ts`; updated `tests/semantic/s20-array-of-arrays.test.ts`;
    docs `DIALECTS.md`/`IEC_COMPLIANCE.md`. Two review rounds found 6 issues (qualified names inside hoisted inline
    array types, duplicated SETUP namespace errors, cascading errors on refused qualified calls, TEARDOWN wording,
    reference-feature checks on lowered library types, a corrupted docs reflow), all fixed; related 12 suites
    218 tests pass; lint/typecheck/format/build clean.
    Left: a test file that alone triggers a clash rename (the source program never names the renamed library
    declaration) still reports it undeclared; source compile does not know the test file then.
  - **Item 131 merged (#497): ANY inputs accept every writable variable TwinCAT accepts.** `ANY` accepts STRUCT,
    UNION, ARRAY, enum, FB, interface, pointer, REFERENCE TO/REF_TO, subrange, alias, BIT (`w.3` and a STRUCT BIT
    member), `VAR_IN_OUT`, `ARRAY[*]` views and `THIS^`; `ANY_INT`/`ANY_NUM` (and so `ANY_MAGNITUDE`) take enums,
    bit strings and BITs (not BOOL or pointers); `ANY_BIT` takes BITs. The descriptor follows the 2026-12-12/13
    TwinCAT runtime measurements: field order pvalue, diSize, typeclass; TYPE_CLASS adds 42–45; `__XWORD`/`PVOID`
    are `TYPE_LWORD`; enums `TYPE_ENUM`, subranges `TYPE_SUBRANGE`, REFERENCE TO/REF_TO/VAR_IN_OUT
    `TYPE_REFERENCE` (target size/address), pointers and `ARRAY[*]` views `TYPE_POINTER` (8 bytes), STRUCT/UNION/
    FB/interface `TYPE_USERDEF` (`SIZEOF`; interface 8), ARRAY `TYPE_ARRAY`, BIT `TYPE_BIT` (size 1, pValue at
    the containing byte), elements/members/`p^`/`THIS^` own type. Parenthesized arguments, named bit constants on
    member paths, inherited/program/test-file BIT bases, `THIS^`/`SUPER^` REF_TO members and a `VAR_IN_OUT` of
    REF_TO are handled consistently; a `--test` file now passes values to ANY calls/stores
    (`lowerTestAnyArgument`). CHAR/WCHAR stay refused, also through references and `VAR_IN_OUT`; constants, enum
    values, literals, expressions, call results, `ADR`, `NULL` and properties stay refused; `fb.v := x` stores
    stay as item 95 built them. Tests: 19 semantic in `tests/semantic/s21-item-131-any-inputs.test.ts`, 2 g++
    e2e runs in `tests/integration/s21-item-131-any-inputs-e2e.test.ts`; updated `s20-any-inputs.test.ts` and
    `s20-any-test-file-refusals.test.ts`; docs `DIALECTS.md`/`IEC_COMPLIANCE.md`. Three review rounds found 14 issues (parenthesized/bit/member codegen, CHAR through references,
    digit-suffixed member names, TOD/DT constraints, duplicate test-file diagnostics, docs), all fixed; related
    13 suites 189 tests pass; lint/typecheck/format/build/purity clean. Left: a 32-bit runtime; bare `THIS`,
    implicit REF_TO member/bit access and `rw.3` stay refused.
  - **Item 123 merged (#472): defaults lost in ARRAYs and test variables.** With
    `D : INT := 7`: a partial list in a STRUCT or FUNCTION_BLOCK initializer (`h : H := (f := [4])`), a STRUCT field of an
    ARRAY type with its own partial default, and `v : T1 := [6]` left the rest 0; a test file's variable without an
    initializer was not initialised at all. The type defaults are copied onto declarations right after the AST is built and
    completed later on the type's literal, while a STRUCT field held a folded copy and struct/FB initializers were never
    visited; test variables never got a type default. Fixed: an explicit list on a named ARRAY type with its own default is
    completed with the element default (`completePartial`), `completeStructInitializers` completes array fields of STRUCT and
    FUNCTION_BLOCK initializers, and `applyTestTypeDefaults` (called from `generateTestMain`) gives a test file's SETUP and
TEST variables their type default and completes their lists. Its review found the test defaults ran after the POU
    rename (a type emitted as `EQ_`/`LT_` was missed), arrays of STRUCT initializers were not descended, and a test array of an
    element-default type was not filled; fixed (`applyTestTypeDefaults` before the rename, `completeValueInitializer`). A second review found renamed unit types
    (`SEL_`, `EQ_`) still missed in test struct/FB initializers and nested arrays of structs not descended: the shapes are
    aliased under the C++ names (`declaredPouNames`), a test's declared type name resolves to the unit's, and
    `completeArrayValue` descends array elements and rows. A third review found inline arrays of POINTER/REF_TO elements took the pointee's default as padding (they
    get none now), a named ARRAY of a renamed struct in a test was not resolved (the element name maps to the unit's), a
    rank-3 row-nested list was not descended (rank-aware descent, `completeArrayShape`; an ARRAY of an ARRAY type still
    takes each list as one element), and a test STRUCT field of a renamed
    library ARRAY type missed (aliases for library names too). A fourth review found row-nested arrays of an
    ARRAY-of-STRUCT element lost completion, a rank-4 list was flattened, a partial 2-D test list without the source AST
    generated invalid C++, and a zero-lower-bound subrange test variable was garbage: the struct descent is separate from
    `completePartial` now (rows by the literal's total nesting depth, `completeArrayStructs`/`namedArrayDepth`; array padding
    unchanged), and a subrange test variable takes its lower bound, 0 included. A row list analyzed without the source AST
    (the test pipeline without `passSourceAst`) is padded by the same depth rule, scalar elements only and exactly as deep
    as the array (an over-deep list still fails g++; test files otherwise accept an over-long row as the AST path does). Tests
    `tests/integration/s21-item-123-defaults-e2e.test.ts` (8, g++ and test-file runs). Left: a rank-4 nested list is not
    padded (dimensions above three), an array-of-array-of-STRUCT row list without the source AST fails g++ (both trees), and a
    library STRUCT or FUNCTION_BLOCK initializer's array fields (both trees).
  - **Item 124 merged (#473): other silent wrong values.** A METHOD's `VAR_INST` of a
    subrange was a raw type with no initial value: `collectVarInstMembers` gives it `scalarTypeInit` (lower bound). `ADR`/`REF`
    of a REFERENCE TO member of a shared STRUCT global gave the reference object's address: `addressedOperandBody` reads it
    through `memberReferenceRead`, the object it refers to; the form is for any address context but `REF=` and initial values
    (`REF_LINK`, `ANY` included). `ARRAY[0..BIG - BM]` of constants was folded as a double, one element short past 2^53: the
    AST builder's literal arithmetic and `BoundResolver` bounds are exact (`exactIntegerValue` / `exact`), and
    `TypeCodeGenerator`'s named-array bounds fold in BigInt; a dimension whose upper bound is below its lower is refused
    (inline, named, interface methods included). A typed based literal of a signed type is a bit pattern everywhere constants
    are folded (`SINT#16#FF` is -1, not 255): `BoundResolver.evaluate` and the exact paths read it so, and the enum table, a
    subrange bound naming it (or a constant or enum member of the value), a global-list `GVL.K`, a library-manifest
    global/FB constant, a CASE range/label and a FOR step agree with the emitted enumerator/constant; the enum table is
    computed to a fixed point over every TYPE at once (the pass cap bounds the member count, so a long reverse chain settles),
    so a value naming an enum declared later or in another file resolves before any bound reads it (a reference cycle is
    refused rather than settling arbitrarily); an enum value's own arithmetic past 2^53 folds exactly in the enumerator and
    the table alike, a value naming a POU-local variable's member is refused (a member of a variable is no bound constant
    either), a FOR step past ±2^53 keeps its direction (an unsigned control — a POU-named result first, else a local, an
    inherited member or a global — counts down too), and a CASE label converts to the
    selector's type in the
    switch and comparisons lowerings alike (`-UINT#5` is -5 for an INT selector, 4294967291 for a UDINT one; a range wraps
    each value once across the whole CASE, and a label or range a range or label already emitted is dropped with a warning;
    a range wrapping only onto itself warns not at all). A
    `VAR_EXTERNAL CONSTANT` names its file-level declaration, read in global scope (a POU constant of a name its initializer
    uses does not change it), and a library constant of exactly 2^53 folds into a subrange bound (`safe` accepts any integer
    double). Tests `tests/integration/s21-item-124-silent-values-e2e.test.ts` (48, g++ runs; the 2^53 library case sets the
    manifest value, which `compileStlib`'s safe-integer fold leaves out). Left: a single literal ARRAY bound past ±2^53 is
    still rounded to a double (bound arithmetic is exact, but the dimension is a number everywhere) and a valid index then
    faults; an enum value whose result itself is past 2^53 stays an expression naming a constant emitted later in the header
    (g++ error, not a silent value) and its table entry is the rounded double; a struct-typed constant's member in an enum
    value is accepted and emits invalid C++ (g++ error), and a positive typed CASE label is not converted to the selector's
    type (`SINT` selector, `INT#300` label); the threaded warning does not follow a local
    `REFERENCE TO` bound to a shared global (`lr REF= gs; ADR(lr.r)`), only a bare shared-global operand warns; a
    CONFIGURATION constant bound uses the recorded double; an initial `ADR` of a reference member in a file-level
    `VAR_GLOBAL` or FUNCTION_BLOCK aborts at construction; `compileStlib` drops a constant past 2^53 from the manifest (a
    consumer errors "carries no value"); an untyped `16#FFFFFFFF` in an ARRAY bound is 4294967295 (no type to wrap to), and
    a CASE range spanning a huge in-range count
    (0..9007199254740991) expands element by element until memory runs out; `currentResultTypeName` still searches a free
    FUNCTION before the owner's METHOD, so a temporal operand of a method whose name a function shares takes the function's
    type (pre-existing, found by the last review).
  - **Item 137 merged (#471): an enumeration value of one library hides another library's
    TYPE of the same name.** The global scope holds one symbol per name and the first library's `Float` (an enum value) took
    it, so library B's `TYPE FLOAT` was dropped as a duplicate and `a : FLOAT` failed with "Undefined type 'FLOAT'".
    `Scope.defineFromLibrary` keeps a library symbol whose kind group (type-like or value-like) differs from the name's owner
    in an `alternate` map; `lookupTypeLike` finds it and `SymbolTables.lookupType`/`isKnownType` use that, so the type and
    the value both resolve, in either library order, in a program and in a third library built against both. Its review
    found two holes, fixed: a user declaration of the name (`VAR_GLOBAL Float : INT`) left the library type visible while the
    tree shaker dropped it — `lookupTypeLike` falls back to the alternate only while the name is a library symbol, and
    `defineOrReplace` clears it; and a hidden library FUNCTION_BLOCK bypassed the member-visibility checks because only the
    known-type check saw it — `lookupFunctionBlock`/`lookupProgram` use `lookupTypeLike`. A second review found that the wide alternate let a library FUNCTION or
    global of the name resolve as a type without its chunk (invalid C++), and that a third library's type reference recorded the
    value's library in the chunk dep. Fixed: the alternate exists only between an enum value and a type-like symbol
    (`defineFromLibrary`), a FUNCTION or global still hides the type as before; `library-chunks.ts` keeps a type-kind ownership
    map and a `types` reference set (the chunk dep is the type's library), and the consumer's tree shaker seeds type references
    through a type-kind chunk index (`shakeLibraryChunks`). Tests
    A third review found three more, fixed: `SIZEOF(T)` still took the name's enumeration member
    (`namesAType` now uses `lookupTypeLike`); a loaded global of the name beside the enum made a consumer emit invalid C++ (the tree
    shaker no longer seeds a bare enum-member read as a variable, `library-chunks.ts` gives enum members their enum's library, and a
    TYPE chunk no longer claims the name as a variable); and a third library reading the enum member beside the type hit a
    two-libraries-declare-one-name error (same mappings). Tests
    A fourth review found the last step's own regressions, fixed: a library's `SIZEOF(T)` lost
    the type's chunk dep (the walker records the operand as a type now), and a bare enum-member read no longer counted as a global
    while a field, index, address or store still does (`shakeLibraryChunks` keeps the bare-only skip; `library-chunks.ts` ignores
    a bare member's storage and takes `SIZEOF`'s operand as a type). Tests
    A fifth review found that the bare-member skip dropped a library's own global whose name a
    dependency's enum member shares; only a dependency member the library does not declare is skipped now. `SIZEOF(T)` seeds the type's chunk (`typeIndex`), not the first chunk of the name. A sixth review found that
    seeding `ADR(global)` too broke a local variable of the same name (the library global and a type then clashed): that seed is
    reverted. Tests `tests/integration/library-type-enum-name-e2e.test.ts` (14, g++ runs). Left: `ADR`/`REF` of a library
    global whose name is an enum member does not pull the global's chunk (base 8ff2fd72 built it; this item's earlier commits lost it); a CONFIGURATION or RESOURCE
    `VAR_GLOBAL` of a library TYPE's name compiles but emits invalid C++; a user enum member of the name makes the result depend on
    library order (as in the base tree).
  - **Item 144 merged (#468): an input default is evaluated where the input is declared.** It was
    evaluated at the call that leaves the input out: a caller's local `C` replaced the global `C` of `a : INT := C` (silent wrong
    value, in one project too), and a library dropped every default its manifest could not write as ST text (a FUNCTION call,
    `gs.n`, `CA[1]`, a STRUCT or ARRAY value, `E#E1`): 0 for a METHOD, "missing required input" for a FUNCTION.
    `lowerInputDefaults` (`src/semantic/lower-input-defaults.ts`, called first in `generateCode`, `index.ts`) makes each default that
    names something a FUNCTION `__DEF_<library>__<POU>__<input>`, and the input's default a call to it; the manifest records that
    call. Constants and VAR_EXTERNALs of the POU and its block are copied into it,
    each looked up where it is declared, renamed when one name has two meanings. Defaults run after the arguments given where the two
    meet (`argumentsMeetDefaults`, `codegen.ts`); `walkBodyEffects` now counts a local's initial value. Its prototype is emitted next to the POU
    (`emitInputDefaultPrototypes`, `codegen.ts`), for globals' initial values. Archives need a rebuild to pass their defaults on.
    Item 142 later lowered instance/input-reading defaults with parameters, evaluates them in declaration scope, orders two
    omitted non-constant defaults in declaration order, and removes the library warning for lowered defaults. Tests
    `tests/integration/input-default-scope-e2e.test.ts` (40). The completion change in `vscode-extension/` is not tested (no
    `node_modules` there).
  - **Toolkit records (user, 2026-12-13): the toolkit repo is with another session; this one does not change it.** Its
    fork-followups and roadmap stop at item 143. To be copied there: item 144 and item 142 done (item 142's older defaults,
    library-global method initializer, interface alias/reference/block-result inputs, 2-D array literals and ADR of a library
    FUNCTION in a program are fixed).
  - **New S21 items 145+ (follow-ups of items 108, 109, 110 and 115; user 2026-12-17; to copy into the toolkit's
    docs/fork-followups.md after 144):**
    145. **Done (#503).** **A REFERENCE TO warning is unit-wide (follow-up of item 109).** `unitBindsSharedGlobals` is per unit, so a
         local reference bound only to a local variable is warned when another reference of the unit binds a shared
         global; track which references can actually bind a shared global.
    146. **Done (#504).** **ANY and member checks refuse alias reference types (follow-up of item 109).** `FW(rg)` with `rg` of a
         TYPE alias of REFERENCE TO is refused ("an ANY input takes an elementary value here",
         `type-checker.ts:9209`) and `FW(s.r.x)` through an alias reference member fails with "the type of 's' is
         not known here"; resolve aliases in the checker.
    147. **Done (#505).** **A property through a reference to a TYPE alias is not resolved (follow-up of item 109).**
         `r : REFERENCE TO FBX` / `RFB` emits `iec_ref(...).P` instead of `.get_P()` (`resolvePropertyName` does
         not follow aliases) and fails g++.
    148. **Done (#506).** **A source name shadows a library enumeration's type in codegen (follow-up of item 108).** A source global
         or PROGRAM named like the library enumeration's type still emits `EA::LA` against the shadowed type name
         (pre-existing codegen decision).
    149. **Done (#507).** **Method-call arguments are not threaded through the shared binding (follow-up of item 110).**
         `f.M(q := TRUE, s)` is bound by name in codegen while the checker still uses the positional index.
    150. **Done (#508).** **A store into a VAR_OUTPUT is accepted (follow-up of item 110).** `o := 5` on a VAR_OUTPUT
         passed analysis and emitted invalid C++; named `:=` bindings to VAR_OUTPUTs are now refused.
    151. **Done (#509).** **FB positional arguments ignore a named argument's claim (follow-up of item 110).** An FB
         invocation's positional arguments now skip named-claimed slots in codegen and checker, and local FBs include
         their library base inputs base-first.
    152. **Done (#510).** **A points-to analysis for getter return values (follow-up of item 115).** Getter pointer
         values are now followed so external pointers allow writes, `ADR`, calls and `REF=`.
    153. **Done (#511).** **Constant members behind properties: declared-pointee and getter gaps (follow-up of item
         115).** Declared pointees now follow aliases, further pointer levels, ARRAY and STRUCT; getter reference
         locals and constant REF_TO/REFERENCE TO rebinds are resolved.
    154. **Done (#512).** **Library blocks and interfaces in constant paths (follow-up of item 115).** Library FB
         pointers/properties and interface property prototypes are now followed.
    155. **Done (#513).** **A reference member behind a property (follow-up of item 115).** Reference members behind
         properties now follow codegen and constants, including aliases, arrays, library/interface receivers and
         shared locking.
    156. **Done (#514).** **Getter expansion limits (follow-up of item 115).** Deep conditionals merge getter values
         with branch-local and initializer paths, and a semantic may-set cap bounds getter expansions.
    157. **TwinCAT project declarations that failed the compiler (user, 2026-12-17; Done #483,
         `af7529f8`).** (a) `AT %Q*` / `AT %I*` wildcard direct addresses (standard IEC
         incomplete locations) now parse and are treated as unlocated. (b) A property or member named like a STRUCT
         type (case-insensitively equal to the type's name) shadows the global type in the analyzer. (c) An enumeration
         value assigned to a variable of its base type (`UINT := E.Member`) is allowed in the default TwinCAT/CODESYS
         flavor and cast in C++ (`static_cast<UINT_t>(...)`), refused under `--dialect iec-3` and `--strict`.
         (d) Synthetic `__GET_`/`__SET_` accessor methods are exempt from the `VAR_OUTPUT ... is a REFERENCE TO`
         warning. Tests: 6 semantic in `tests/semantic/s21-item-157-toolkit-declarations.test.ts` (including inherited FB member and library STRUCT field checks), 1 g++ e2e in
         `tests/integration/s21-item-157-toolkit-declarations-e2e.test.ts`. Left: a PROPERTY named like an
         enumeration TYPE hides enum-qualified access (`E.Member`) in codegen (pre-existing, `selfPropertyAccess`
         runs before the enum branch).
    158. **Done (#515).** **TwinCAT call-argument and literal syntax (user projects, 2026-12-17).** Omitted named-argument
         values, trailing commas, empty FB init parentheses and empty array literals now parse and compile; omitted names
         are validated and malformed forms refused.
    159. **Done (#516).** **`AND_THEN` and `OR_ELSE` short-circuit operators (user projects, 2026-12-17).**
         Boolean-only short-circuit operators parse, type-check and emit C++ `&&`/`||`, keeping both names contextual.
    160. **Done (#517).** **Keywords used as ordinary names and `METHOD INTERNAL` (user projects, 2026-12-17).**
         Variables, properties, members, parameters and methods named `Task`, `Ref` or `OVERRIDE` parse and compile;
         `METHOD/PROPERTY INTERNAL` maps to `PROTECTED`; REF/Ref resolution covers aliases, pointers, FB instances,
         test files, libraries and struct defaults.
    161. **Done (#520).** **Statement labels and a permissive FOR form (user projects, 2026-12-17).**
         `label : statement` and `FOR i := a TO endVar := endValue DO` parse and compile; labels inside CASE
         elements stay CASE labels (documented).
    162. **Done (#521).** **Enumerations in integer operations (user projects, 2026-12-17).** TwinCAT/CODESYS
         default-flavour enum/integer comparisons, arithmetic `+ - * / MOD **`, unary `-`/`NOT`, assignment back
         to enum/integer and integer arguments work; iec-3/--strict refuse.
    163. **Done (#522).** **Void METHOD/ACTION calls in expressions and ACTION named arguments (user projects,
         2026-12-17).** Default-flavour value-less METHOD with first VAR_OUTPUT as expression value; ACTION
         named inputs/outputs/bare/library calls; PROGRAM in-out pins and member-chain receivers refused.
    164. **Done (#523).** **A CHAR compared with an integer (user projects, 2026-12-17).** Default-flavour
         CHAR/integer comparisons by Windows-1252 code (both orders, dereferenced included); iec-3/--strict refuse.
    165. **Done (#524).** **Array bounds from a POU's `VAR CONSTANT` or a GVL-qualified constant (user projects,
         2026-12-17).** Conversion calls fold in bounds, including later constants and GVL-qualified constants.
    166. **Done (#525).** **An FB `VAR_INPUT` read outside the block (user projects, 2026-12-17).**
         Default-flavour read allowed (POUs and test files); iec-3/--strict refuse.
    167. **Done (#526).** **TwinCAT default-flavour features for projects (user projects, 2026-12-17).**
         Verified compiler support and toolkit profile already enable postfix_enum_base and conditional_pragmas;
         regression tests added.
  - **Item 143 merged (#467): a name two libraries declare, used by a third.** It means the first user
    library's declaration (a bundled one's only where no user library has it), but the archive recorded the last one's, and
    the clash renames followed: silent wrong values (a library FUNCTION's local `t : T` gave 1500, not 705). `buildChunks`
    (`library-chunks.ts`) now ranks its dependencies that way once, after `withYieldedFunctions` (the bundled date FUNCTIONs give
    way to any library). A name read as a variable never gets a FUNCTION as owner (`SymbolOwnership.variables`, as `seed` does
    for a program): its address became a number. The operand of ADR may be one (callbacks);
    `libraryGlobalTypes`, `libraryGlobalCppNames` and `standard-parameter-names.ts` take the first library's global too. A field inherited from another library's STRUCT takes that
    library's recorded dependencies (`collectInheritedReferences`); without the ranking that made things worse. Affected
    archives need a rebuild. Tests `tests/integration/library-name-owner-e2e.test.ts` (17).
    Accepted: what only worked because the last library won now fails as the same source in a program does: one name for two
    kinds (LA's FUNCTION_BLOCK X, LB's FUNCTION X called: g++), overloads of one FUNCTION in two libraries, and a name whose
    other meaning comes through a library not loaded for the compile (refused).
  - **Items 135, 136 and 138 merged (#466): declarations in an order C++ accepts.**
    `lateLibraryChunkBlocks` (`codegen.ts`) pulls a later chunk of the same library forward only when a header needs it
    first: what it holds by value or EXTENDS (`libraryNamesHeld`, read from the chunk's C++ text), a FUNCTION an initial
    value calls, an alias one of those names. Anything else is forward-declared (`lateChunksNamedBefore`), never pulled: that put
    a block ahead of one it holds (item 99's regression). Archive order is not always valid C++: `topologicalSortFBs` counted
    a POINTER TO, REFERENCE TO, VAR_IN_OUT or VAR_EXTERNAL member as held, so blocks pointing at each other came out in source order. It now drops those on
    a cycle, but archives built before keep the bad order; a first version trusted it and broke programs that built
    (found in review). Names in that text compare in exact case, comments stripped: upper-casing read `// Outputs` as a TYPE
    `Outputs`. A library alias, ARRAY or UNION of a late STRUCT that a
    program TYPE names is emitted or declared ahead of the program's types. Project interfaces come base first. Types that
    point at each other: `getTypesInDeclarationOrder` (`type-registry.ts`) keeps the old order when it is valid C++, else
    orders by what must be complete and declares the rest. Also: a library STRUCT's REFERENCE TO field used further (`o.p.n`),
    and the manifest records an inline ARRAY global's bounds and element (`gb[1] := ADR(i)` was refused; an archive
    built before needs a rebuild for that, and for a library STRUCT that inherits a pointer to a later one: `collectInheritedReferences`, `library-chunks.ts`, see item 143). Tests `tests/integration/library-declaration-order-e2e.test.ts` (22, g++).
    Older bugs its reviews found: items 143 and 144 (above; 144: a library METHOD default that calls a
    FUNCTION is 0 when the program makes the call: the manifest does not record it) and item 142's list.
  - Item 141 merged (#465): TwinCAT's parameter names (`RESET`, `STR`…). `src/semantic/standard-parameter-names.ts` rewrites
    them to the IEC names before the symbol tables exist, only where nothing else has the block's name (a TYPE, PROGRAM,
    INTERFACE or other library's block called SR or CTU, a METHOD called LEFT); a first version broke all of these.
    Left: a bare `RESET` in a derived block is the enumeration value when any enumeration has one, and
    `iec_standard_fb.CTU` refuses `RESET` when another library declares a CTU too. Older bugs its reviews found: item 142.
  - Item 107 merged (#464): stores into and indexes on CONFIGURATION pointer globals (`indexesExternalScalar`). Do not route
    these through `with_lock` as ARRAYs are: a first version did, two tasks could hang and an index ran before the call to
    its left. Item 122 merged (#463).
- **S20, done (user, 2026-12-05)** — the review follow-ups of S18, S19, R18 and #265, listed in the
  toolkit's docs/fork-followups.md "S20": `__QUERYPOINTER` severity and value against the 2026-12-02 decision,
  S19 item 3's address operands of MAX/SHL/ROL still failing g++, the FB_init order check missing direct globals,
  R18 JSON vs its plan, the test-codegen limits below, non-distinct texts, a severity audit, code health.
  - **Item 11 (S18 leftovers) merged (#282, `2dd400b`):** G7: a METHOD that cannot be renamed because a
    library declares its slot is named as written ("METHOD 'Start_' of 'Fb' has the C++ name…", was `'START_'` when
    the library spells it `start_`): `respellDiagnostics` reads the METHOD from the source line at the diagnostic
    (`METHOD_AT_POSITION` in `declared-spellings.ts`); a block named in two cases keeps the upper-cased form, as
    every such name does; an interface METHOD (no `nameSpan`, `buildInterfaceMethodDeclaration`) and an ACTION lowered
    to a METHOD are reported at the keyword, so they keep `'FB_C'`/`'START_'` as before. G9: the typed-`p^` re-check clones and re-checks a statement's own parts only (`ownParts`:
    nested statements dropped, ELSIF/CASE conditions and labels kept); each nested statement is re-checked on its
    own. 3,000 statements under 30 nested `IF plt^` (`plt : POINTER TO LTIME`): 3.9 s → 2.0 s, under 60: 5.7 s →
    2.3 s (300 statements: ~1.0 s at any depth). Left: the re-check still copies the checker's sets and maps per
    softened statement (`untypedStatementErrors`), so deep nesting of softened conditions keeps a small linear
    cost. Tests: `tests/semantic/s20-s18-leftovers.test.ts`.
  - **Item 10 (code health) merged (#280, `8958ea1`):** refactor only, output identical to
    `d1a5fb3`. One REF_TO output-capture check (`checkRefToOutputCapture`), `ReferenceShape.chain` typed
    `ReferenceKind[]`, `XWORD_NAMES`, `respellParameters` shared by library functions and methods, `testRunSummary`
    and `isTestBinaryRun` in `cli.ts`, 5 comments over 256 chars shortened. Only malformed input behaves differently:
    a library METHOD manifest with two parameter names differing only in case keeps the first (was the last); a
    runner line whose `file` is no string or `results` no array is skipped. Left as is (TC Toolkit reads it): the
    `--list-tests --json` summary has only `files` and `tests`, and the `--test --json` "no report" / "build or run
    failed" diagnostics have no `file`/`line`/`column`. Left: splitting `type-checker.ts` (out of scope).
  - **Item 1 (`__QUERYPOINTER`) merged (#267, `ab459aa`):** any typed `POINTER TO`/`REF_TO` destination, alias
    included, returns TRUE with `ADR(instance)` as XAE does; a pointee that is no implementing FB or base of one
    warns (error under --strict). Non-FB pointees use `query_pointer_address` (`iec_pointer.hpp`).
  - **Items 2 and 12 (address operands) merged (#268, `94ba867`):** an `ADR`/`REF` operand of
    `MAX`/`MIN`/`LIMIT`/`SEL`/`MUX`, the shifts/rotations, the function forms `AND`…`MOD`/`EQ`…`LE`, and `TO_*` of a
    pointer is its integer value (`markAddressValueArguments`, `addressInto "__XWORD"`); generics name `IEC_XWORD`
    (`iecValueType`). `ABS(ADR(x))` and `MAX(p, 0)` stay refused.
  - **Item 13 merged (#284, `a4d61a8`):** the --strict implicit-conversion hint names `TO_<T>` when the
    source has no typed conversions (`__XWORD`; `conversionFunctionFor` in `std-function-registry.ts`), so
    `LWORD_TO_UDINT(ADR(x))` now says "use TO_LWORD"; elementary sources keep `<S>_TO_<T>`. Only the message changes.
  - **Item 14 merged (#286, `5b815cb`):** an `__XWORD` plus or minus an integer is typed `__XWORD`
    (`xwordOffsetType`; it was the integer's type), so `d := xw + 1;`, `d := ADD(ADR(x), 1) + 1;` are refused like a
    direct store and `u := ADD(ADR(x), 1) + 1;` (ULINT) is accepted. `TO_<T>`/`X_TO_Y` of an address into an integer
    narrower than 64 bits, REAL or CHAR/WCHAR warns, an error under iec-3 and --strict (user 2026-12-05, by card;
    `checkAddressConversion`); TO_STRING/LREAL/BOOL and differences stay accepted. EQ/NE/GT/GE/LT/LE with two
    operands, one a pointer or address, are checked and built as the operator (`comparisonAsOperator`, user
    2026-12-05) when the other operand is an address, a pointer, an integer or a bit string; EN/ENO, a third
    operand or a REAL/STRING beside a pointer keep the refusal. `ADR(x) = p` with the ADR on the left failed g++ (only
    `IEC_Ptr`'s member operators existed): `iec_ptr.hpp` gains reverse comparisons.
  - **Item 3 (FB_init order, direct globals) merged (#269, `8a151be`):** a store into a global an FB_init names
    directly counts as one through VAR_EXTERNAL (`globalNames`, `fb-init-stores.ts`); members, parameters, locals
    and PROPERTYs of that FB_init's block or its bases hide it, a METHOD name does not.
  - **Item 4 (test JSON vs its plan) merged (#270, `048feee`):** the plan follows the shipped output (user,
    2026-12-05; `version: 2`, `assertion` = the kind), the R18 JSON plan rewritten. Operands spelled as written
    (`writtenText`/`writtenPath` slice `TestFile.source`, nested `(* *)` and `//` dropped); a body fault names
    `TEST`/`SETUP`/`TEARDOWN` (`withTestFaultSite`); `diagnostics` always present (`printTestJson`, `cli.ts`); a
    renamed FUNCTION faults under its ST name. Tests: `tests/cli/cli-test-json-s20.test.ts`.
  - **Item 5 (test codegen limits) merged (#272, `f301154`):** a TEST-local FB runs its FB_init after all the
    TEST's VARs, inside the TEARDOWN-protected body and the `TEST` fault site; SETUP's FB_init and initial values
    fault "in SETUP" (a SETUP initial value's fault still skips TEARDOWN: SETUP never completed). SETUP/TEST init
    arguments get the production checks (`validateTestFbInitArguments`, `fb-init.ts`). A file-level `REFERENCE TO`
    global reached with an access goes through `strucpp::iec_ref` in production and tests (`isGlobalReferenceRoot`,
    `codegen.ts`) unless a base declares the name (`baseMayHide`; library bases by `libraryFBMembers`, an archive
    without the member lists counts as declaring it). g++ e2e: `tests/cli/cli-test-codegen-s20.test.ts`.
  - **Item 6 (distinct texts) merged (#274, `cdcc651`):** text only (`type-checker.ts`). The date/time operator
    checks, the global REF_TO initial value, the REF_TO value check (`validateReferenceValue`: "…can only be given
    REF(...), ADR(...) or a REF_TO of its declared type") and the function/method vs FB REF_TO output captures each
    have their own text; assignments keep "…can only hold a reference to its declared type", a TYPE alias of REF_TO
    keeps the inline initial-value text (same rule). Tests: `tests/semantic/s20-distinct-texts.test.ts`.
  - **Item 23 merged (#378, `303fd77`):** text only (`type-checker.ts`).
    `Cannot compare X with Y` names its rule per site (CHAR, STRING, enumeration, date/time error; the LTIME raw-value
    warning keeps its text); an enumeration to MAX/MIN/LIMIT/EQ… adds "; an enumeration is not ANY_ELEMENTARY…";
    a PROTECTED method through a member chain from a derived block says "on another instance…"; a BOOL beside a
    32-bit date/time gets the BOOL text in both orders (`refuseTemporalOperands`). Kept as one rule each: every plain
    `Cannot assign X to Y` (also parsed by `softenTypedDereferences`/`softenDereferencedStore`), the other
    `Argument … expects`, the PRIVATE/PROTECTED texts of `type-checker.ts`/`analyzer.ts`, codegen's output-argument
    warning. Tests: `tests/semantic/s20-diagnostic-texts.test.ts`. Left: `Operator '**' does not apply to TIME`
    beside a BOOL keeps the `**` text (same in both orders); `Cannot assign STRING to <pointer alias>` could name
    ADR(...) like the integer warning does.
  - **Item 7 (severity audit) merged (#276, `ec6dfd5`):** the user's rule: a check is an error by
    default only if without it g++ fails or the program runs wrong; otherwise a warning, an error under --strict.
    Audited and kept errors: `__QUERYINTERFACE`/`__QUERYPOINTER` "needs an interface variable", a pointer operand
    of AND/OR/XOR, SEL/MUX of a value, `0` or another pointer type beside a pointer (all fail g++). User decisions
    (2026-12-05): (1) a query source interface that does not EXTEND `__SYSTEM.IQueryInterface` warns ("…; TwinCAT
    XAE refuses the query"), an error under --strict. The runtime (`query_interface`, `detail::query_*` in
    `iec_pointer.hpp`) now casts from the source interface itself, not through the marker base, so an FB with only
    unmarked interfaces queries too (before: FALSE and NULL). (2) SEL/MUX compare declared types (`selectionKey`:
    `resolveAccessType` over any access path, aliases expanded, a STRING's length with none written 254, or 80
    under string_default_80, inline ARRAY bounds), and fall back to the expression shapes when an input has none.
    `ADR(...)` of any variable, member, element or dereference is `POINTER TO` its type, and stays `&(X)` (not
    item 2's `XWORD_t`) beside any pointer, a member/element/dereferenced one included (before: g++
    "common_type<IEC_Ptr<int>, unsigned long>"). A mismatched pointee, a STRING length (`ADR(s10)` beside `POINTER
    TO STRING`; g++ builds it but reinterprets the length) or ARRAY bounds stay refused; two inline-ARRAY pointers
    of other bounds, accepted before and failing g++, are refused. An enumeration pointer beside ADR skips the
    enum one-type check (`selectionEnumResult`). (3) A `REF_TO` beside a same-type `ADR` warns ("…mixes REF_TO
    DWORD and POINTER TO DWORD through ADR; the selection is a REF_TO DWORD"), an error under --strict; a `REF_TO`
    beside a `POINTER TO` variable stays an error (g++: no `common_type`). The hole this exposed is closed: a
    REF_TO value (variable, member, `REF(x)`, call result, REF_TO selection, REF_TO-only `SEL(g, r, r2)` included)
    into a POINTER TO or its alias, or a POINTER TO input, is an error (`refuseRefToIntoPointer`, run before
    `warnIntegerIntoPointer`, and `refuseIntegerPointerArguments`; all failed g++ before). A refused selection
    gives one diagnostic wherever it is stored or passed (`refusedSelections`, guarding `validateReferenceValue`,
    `refuseRefToIntoPointer`, `warnIntegerIntoPointer`, `refuseIntegerIntoReference` and
    `refuseIntegerPointerArguments`). A pointer selection is typed the same whatever the input order
    (`selectedPointerType`: a REF_TO input's type when there is one, else the first POINTER TO input's; ADR inputs
    never decide): its call-result dereference (`SEL(g, px, ADR(x))^`, `MUX(...)^.b`, feature call_result_access;
    `selectionResultAccessType`), its reference shape (`declaredReferenceShape`, so `rr := SEL(TRUE, q, ADR(x))`
    and `FRD(SEL(g, p, ADR(x)))` with a REF_TO target are refused as `rr := q` is), its value type
    (`selectedInputsType`: the pointer's target, so `pi := SEL(TRUE, ADR(x), q)` narrows as `pi := q` does, an
    error under --strict in both orders; `strictExprType` no longer takes the first argument's type) and its store
    into an LWORD (`checkAddressStore` / `checkPointerValueStore`: a REF_TO selection is converted by
    `address_bits`, as `lw := r` is). `REF(x)` beside a REF_TO input stays a REF (not lowered to `XWORD_t`), so
    `SEL(g, r, REF(x))`, also dereferenced, builds (it failed g++ on development, `common_type<IEC_REF_TO<int>,
    unsigned long>`). A REF_TO beside `ADR(px^)` (an ADR through a dereference, a raw `int*` C++ does not convert
    to a REF_TO) is refused "mixes". A refused selection gives one error also when dereferenced or converted under
    --strict. With the bundled libraries SEL/MUX return ANY; the selection types above replace it. Where an input
    has no declared type, ADR is typed by its expression as before, a STRING or ARRAY by its declaration. Tests:
    `tests/semantic/s20-severity.test.ts` (with and without the bundled libraries), g++
    `tests/integration/s20-severity-e2e.test.ts`, CLI with default libraries and g++
    `tests/cli/cli-s20-severity.test.ts`, and the matrix `tests/cli/cli-s20-selection-matrix.test.ts` (below).
    Limit: a library STRUCT's STRING member with no length recorded is taken as 254 (default mode). Open, predates
    item 7: `pi := pp^` (pp POINTER TO POINTER TO DINT, pi POINTER TO INT) gets no diagnostic.
  - **Item 27 merged (#384, `5baa4b9`):** `SEL(g, pai, ADR(ai))^[1]` (pai POINTER TO
    an inline ARRAY) builds and reads/writes the selected element: after `^` one subscript with an index per
    dimension takes the element type (`inlineArrayPointeeIndexed`). Other bounds or element types stay one "mixes"
    error; `^` alone, fewer indices or `^[1][0]` on a 2-D array stay one "needs a … named type" error.
    `SEL(TRUE, FS(ADR(s2)), ADR(s))` (FS returns POINTER TO STRING) builds: a user FUNCTION's result is keyed by its
    declared type in `selectionPointerSignature` (STRING with none written 254, 80 under string_default_80), and a
    call returning POINTER TO/REF_TO is no STRING argument in `checkStringStdArguments` (`callReturnsPointer`), so
    a length mismatch is one error (was two). Corpus and matrix unchanged. Tests:
    `tests/semantic/s20-selection-limits.test.ts`, g++ `tests/integration/s20-selection-limits-e2e.test.ts`. Left:
    `SEL(g, ra, REF(ai))` (ra REF_TO an inline ARRAY) is refused ("'SEL' mixes REF_TO ARRAY[0..2] OF INT and REF_TO
    ARRAY OF INT"); with `ADR(ai)` it builds.
    Limit: a library STRUCT's STRING member with no length recorded is taken as 254 (default mode).
    Open, predates item 7 (items
    26's three are below): `SEL(TRUE, FS(ADR(s2)),
    ADR(s))` with FS returning POINTER TO STRING is refused twice ("mixes POINTER TO STRING and POINTER TO
    STRING(254)" and "Argument of 'SEL' is __XWORD where the others are STRING": a call's STRING pointee has no
    length).
  - **Item 26 merged (#382, `a9d9472`):** (1) `+ - * / MOD **` with a
    REF_TO operand (`r`, `REF(x)`, a member, alias, call result, `rr^`) failed g++ (`IEC_REF_TO` has no arithmetic;
    IEC has none on references): now one error, "There is no arithmetic on a REF_TO; use a POINTER TO and ADR(...)
    …" (`refuseReferenceArithmetic`; store, SEL/MUX and argument checks add none). (2) `pi := pp^` (a dereferenced
    POINTER TO DINT into a POINTER TO INT) is checked as `pi := pd`: warning, --strict error
    (`dereferencedPointerPointee`). (3) `ADR(x) ± n` beside a pointer in SEL/MUX is `ADR(x)` (`adrOffsetCall`), so it
    builds; `ADR(i) + 4`, `ADR(x) + xw`, `ADD(ADR(x), 4)` stay refused. Corpus: no change. Tests
    `tests/semantic/s20-pointer-arith-conversions.test.ts`, `tests/integration/s20-pointer-arith-conversions-e2e.test.ts`.
    Its three leftovers are item 76.
  - **Item 76 merged (#402, `556835e`):** these passed the
    checker and failed g++; each is now one error. (1) A POINTER TO itself (`p`, `s.p`, `pp^`) as an operand of
    `*`, `/`, `MOD`, `**` or under unary `-`, `+`: "An address can only be offset by + or - an integer" (as
    `ADR(x) * 2`). (2) Unary `-`, `+` on a REF_TO: item 26's "There is no arithmetic on a REF_TO …". (3) `NOT p`,
    `NOT r`: "A NOT operand is a pointer or an address …" (as `p AND 1`). (4) `<`, `>`, `<=`, `>=` of a REF_TO
    against another address (REF_TO, `REF(x)`, POINTER TO, `ADR`): "A REF_TO has no order …"
    (`refuseReferenceOrdering`). Still accepted and built: `p + n`, `p - q`, `p > q`, `r = r2`, `r <> r2`,
    `r > 0` and `r > lw` (the address as an integer). An operator over a refused operand adds no error, so
    `r + 4 = 1.5` and `(r + 0) OR 1` (two errors after item 26) give one. Item 47's e2e asserted `b := p * 2 = 0`
    accepted, which fails g++; it now uses `p - 1 = 0`. Corpus: no change. Tests
    `tests/semantic/s20-pointer-ref-operators.test.ts`, `tests/integration/s20-pointer-ref-operators-e2e.test.ts`.
    Left: none found.
  - **Item 84 merged (#418, `8f72c4a`):** arithmetic over an
    integer function result stored into a POINTER TO or REF_TO missed the store checks (`integerValueBase` takes no
    call operand), so `p2 := TO_LWORD(p) + 2` (also `TO_LWORD(ADR(x))`, `TO_ULINT(p)`, `ABS(li) + 1`) warned
    "Implicit narrowing conversion from LWORD to INT" (the pointee; --strict said "use LWORD_TO_INT"), and
    `r2 := TO_LWORD(r) + 4` was an error "Cannot assign LWORD to REF_TO INT", though it builds. Both are now
    checked as `lw + 2` is (`storedIntegerBase`, used by `warnIntegerIntoPointer` and `refuseIntegerIntoReference`
    only): into a POINTER TO, clean (--strict: the LWORD arithmetic error only); into a REF_TO, "An integer is not a
    reference …" (warning; error under iec-3 and --strict); `TO_UDINT(p) + 2` as `di + 2`. Integer targets were
    already right and are unchanged: `di := TO_LWORD(r) + 4` warns "narrowing from LWORD to DINT" (--strict:
    "use LWORD_TO_DINT"); `LWORD_TO_UDINT(TO_LWORD(r) + 4)` is clean; `di := r + 4` and `di := p + 4` keep items
    26/76's single errors. A user FUNCTION ADR returning INT: `q := ADR(i) + 2` into a REF_TO now gives the
    "An integer is not a reference" error that `q := ADR(i)` gives (was "Cannot assign INT to REF_TO INT …";
    `tests/semantic/s19.test.ts` updated). Corpus: no change. Test
    `tests/semantic/s20-address-arith-message.test.ts` (with a g++ run). Left: none found.
  - **S20 selection matrix baseline (open, predates item 7):** `tests/cli/cli-s20-selection-matrix.test.ts` checks
    3,360 SEL/MUX statements per mode (15 operand kinds in both orders, SEL and a three-input MUX, 8 contexts)
    through the CLI with the default libraries, and builds every accepted one with g++: (a) accepted builds, (b)
    one error per statement, (c) both orders agree. It is a ratchet: `cli-s20-selection-matrix.baseline.json`
    lists the violations development already had (132 default, 132 strict; a subset of development 3f392f0's 834 /
    876), and the test fails on a violation not listed or a listed one that no longer occurs
    (`UPDATE_S20_MATRIX_BASELINE=1` rewrites it). Classes: (a) a selection of ADRs only, or ADR beside an integer,
    is an `__XWORD` passed to a POINTER TO or REF_TO input, e.g. `FPD(SEL(g, ADR(x), ADR(s.x)))`, g++ "could not
    convert 'SEL<long unsigned int>(...)' from unsigned long to IEC_Ptr<int>" (60 per mode into POINTER TO, 48
    into REF_TO). The matrix checks only the
    verdict for (c), not g++ or run-time values; write, member, STRING/STRUCT/enum contexts are probed by hand.
  - **Item 24 merged (#380, `d336680`):** the selection matrix
    (`tests/cli/cli-s20-selection-matrix.test.ts`: 3,360 SEL/MUX statements per mode, accepted ones built with
    g++; checks (a) accepted builds, (b) one error per statement, (c) both orders agree; ratchet
    `cli-s20-selection-matrix.baseline.json`, `UPDATE_S20_MATRIX_BASELINE=1`) went from 132 default / 132 strict
    violations to 0 / 0. A SEL/MUX whose inputs are ADRs (`ADR(x) + n` and `0` too) passed to a POINTER TO
    input, or a REF_TO input of their type, converts through `strucpp::selected_address` (`iec_pointer.hpp`;
    `passAddressSelection`, AST `selectedAddress`); an ADR of another type into a REF_TO input or target is
    refused in either order (`addressSelectionInputs` checks every ADR: `rd := SEL(g, ADR(x), ADR(i))` type-punned,
    `rd^` read 3342335), and an integer beside an ADR into a POINTER TO or REF_TO input is refused ("'SEL' selects
    an address or an integer: …"). Decided (user, 2026-12-07): option A — an ADR of another type into a POINTER
    TO *input* (`FPD(SEL(g, ADR(x), ADR(i)))`) is accepted and builds, as `FPD(ADR(i))` is; REF_TO stays typed.
    Tests: `tests/integration/s20-selection-pointers-e2e.test.ts`. Left: assignments keep their
    rules (`pd := SEL(g, ADR(x), ADR(i))`, `pd := ADR(i)` and `FPD(ADR(i))` accepted: POINTER TO takes any
    address; `rd := SEL(g, ADR(x), n)` accepted silently while `rd := n` warns).
  - **Item 15 merged (#288, `03efe2f`):** after a fault in SETUP or the body, TEARDOWN runs through
    `strucpp::teardown_after_fault` (`iec_test.hpp`): a fault of its own is recorded (`record_fault`, an EXCEPTION
    entry) and the first fault is rethrown and reported. The JSON runner now keeps the failure records on the
    exception path too, so a failed assertion followed by a TEARDOWN fault is no longer dropped (the fault that
    ended the test is listed first). Text mode prints "Fault: …" for the recorded one. TEARDOWN after a failed
    SETUP now runs outside the `try` (it ran twice when it faulted). A fault inside a FUNCTION names only that
    FUNCTION (`in DIV, line 3`), not whether TEST or TEARDOWN called it.
  - **Item 16 merged (#290, `a4243c0`):** a declaration renamed `NAME_` for a runtime clash now takes
    more underscores when another declaration already has `NAME_` (`ownCppNames`, `ownGlobalCppNames` in
    `pou-naming.ts`; the global one ran only with a library loaded): `Div` beside `Div_` → `DIV__`, the same for an
    FB beside a TYPE, a global `Sqrt` beside `Sqrt_`, and a global or PROGRAM `Div_` beside a FUNCTION `Div`. All
    failed g++; both calls of `Div`/`Div_` named `DIV_`.
  - **Item 36 merged (#318, `1ab6320`):** under `--compile-lib`, library globals `Sqrt`
    and `Sqrt_` both emitted `SQRT_` (g++ "redefinition of 'strucpp::IEC_INT strucpp::SQRT_'" in the program): the
    library compile (`cppNamesAsDeclared`) never ran `ownGlobalCppNames`, and the manifest hard-coded `${name}_`.
    Now `index.ts` runs `ownGlobalCppNames` on every compile that renames (not `keepNames`); the manifest records
    the emitted name (`globalManifestCppName`, `SQRT` → `SQRT__`); and a program reads a library global through
    its recorded name (`libraryGlobalCppNames`, `pou-naming.ts`, passed into `ownGlobalCppNames`). An archive built
    before keeps working: its `SQRT_` equals the default rule. An archive with such a renamed global is written as
    `formatVersion: 2` (user decision, 2026-12-06: bump only those), so an older compiler, which accepts only 1,
    refuses it instead of reading `Sqrt` as `SQRT_` and printing a wrong value; the loader accepts 1 and 2. The
    bundled `.stlib`s are byte-identical. Test `tests/integration/s20-lib-global-names-e2e.test.ts` ("51 410").
  - **Item 49 merged (#336, `28a2e45`):** two independent libraries collided: x declares
    `Sqrt` and `Sqrt_` (x's `Sqrt` is `SQRT__`), y declares `Sqrt__`; a program needing both failed g++
    "redefinition of `SQRT__`" with no diagnostic. `shakeLibraryChunks` (`src/index.ts`) now groups the reachable
    chunks by emitted C++ name (a global's manifest `cppName`), so it is refused: "'SQRT' of library 'x' and
    'SQRT__' of library 'y' are both 'SQRT__' in C++, and this program needs each: they cannot share one C++ name".
    A program needing one library's globals builds and runs, as tree-shaking leaves the other out. Test
    `tests/integration/s20-lib-global-clash-e2e.test.ts`.
  - **Item 50 merged (#338, `0d4554c`):** `--test` spelled a library global by its declared
    name: `ASSERT_EQ(Sqrt, 4)` emitted `ctx.assert_eq(SQRT, …)`, the runtime function (g++ "unresolved overloaded
    function type"). The names were in `globalCppNamesOf`, but the test code generator has no symbol tables, so
    `isNamespaceGlobal` (`codegen.ts`) said no. `registerLibraryArchives` now records the archives' global names,
    which `isNamespaceGlobal` accepts when no symbol is found. Test `tests/integration/s20-test-lib-global-e2e.test.ts`
    (reads and a write through `SQRT__`, beside `Sqrt_` and a plain global).
  - **Item 8 (`sameReferenceShape` argument order) merged (#278, `849d342`): the order was not a bug; holes
    beside it fixed.** With `allowDerived = false` the check is symmetric, so the order at the
    function/method output site did not matter; it is now `(target, value)` as elsewhere. The two sites differ on
    derived FBs on purpose: a function or method output binds by C++ reference (`IEC_REF_TO<FDER>&`), so a base FB's
    REF_TO fails g++ ("invalid initialization of reference of type 'IEC_REF_TO<FDER>&' from … IEC_REF_TO<FBASE>") and
    stays refused; an FB output is copied after the call, so a base REF_TO takes it, as `rb := rd` does. Fixed (both
    accepted on development and failing g++): an interface method's REF_TO output (`i.M(o => rb)`, also through an
    extended interface) was never checked (`methodParametersOf` took only FBs; it now takes interfaces); a function or
    method `POINTER TO` output into a pointer of another type, or into a REF_TO, is refused, "Cannot assign POINTER
    TO FDer to POINTER TO FBase: a function or method's POINTER TO output can only be captured into a POINTER TO of
    its declared type"; a `POINTER TO ARRAY` output (skipped before: `checkOutputBinding` returned on any
    `arrayDimensions`) is compared by its declared type as text (`outputPointerKey`: bounds, element type, an ARRAY
    alias with literal bounds expanded; an unknown key is not refused). Interface outputs now also get the ARRAY,
    CONSTANT and LTIME-into-TIME checks (all failed g++ through an interface before; LTIME now warns and converts).
    Tests: `tests/semantic/s20-ref-output-shape.test.ts` (13), g++ `tests/integration/s20-ref-output-e2e.test.ts`.
    136 `.st` files compile identically to development in default and --strict mode.
  - **Item 9 (an implicit REAL→DINT of an expression vs a variable; #278): does not reproduce.** A variable, a member, a
    dereferenced member and an expression all truncate toward zero (`ps^.di + ps^.r` with 3 and 4.6 gives 7, `rv`
    4.6 gives 4, -4.6 gives -4), `REAL_TO_DINT` rounds (5): the documented open question in
    `docs/IEC_COMPLIANCE.md` ("kept as it is"). Pinned by g++ `tests/integration/s20-implicit-real-e2e.test.ts`.
  - **Items 29–31 merged (#394, `6e05be8`).** 29: TwinCAT/CODESYS refuse any
    REFERENCE TO output (CODESYS C0222), so it is refused, not made to work: capturing a FUNCTION's/METHOD's
    with `=>` (failed g++) is an error and its declaration warns (error under --strict). Decided (user,
    2026-12-07): FB/PROGRAM REFERENCE TO outputs build and are not flagged (`=>` copies the value). 30: an output
    of a REF_TO alias type (`o : RI`) is captured as that REF_TO (into an integer refused: failed g++ on
    development); `r := r2` between an FB REF_TO alias and its REF_TO is accepted both ways (same-alias stores
    already built). 31: a library METHOD's outputs go through `bindOutputs` where the archive records shapes
    (`callMethodParametersOf`), so mismatched REF_TO/POINTER TO/REFERENCE TO captures are refused and value
    outputs (USINT→INT, DINT→INT, LTIME→TIME; failed g++) build with an in-unit METHOD's diagnostics. Tests
    `tests/semantic/s20-reference-outputs.test.ts`, g++ `tests/integration/s20-reference-outputs-e2e.test.ts`.
    Left: an older archive without recorded shapes stays unchecked.
  - **Item 28 merged (#388, `8d576ad`):** `REF(THIS^)`, `REF(THIS.x)` and
    `r REF= THIS^` (also `THIS.r`/`SUPER.r REF=`) were parse errors; they now parse (`refSource`, `parser.ts`) and
    build as `REF(fb)` does into a REF_TO of the block or a base. `r := ADR(THIS^)`, `ADR(THIS)` and `ADR(fb)` into
    a REF_TO of an FB read "Cannot assign __XWORD to FDer"; as `ADR(x)` into a REF_TO INT already was, they are
    taken as `REF(...)` and checked by type (`isAddressIntoRefTo`, `type-checker.ts`). THIS operands now have a
    reference shape (`selfShape`: bare THIS a POINTER TO the block, the block under `iec-3`), so a bare THIS given
    to a REF_TO input (accepted, failed g++), `r := THIS`, `REF(THIS)` and `r REF= THIS` are refused like a POINTER
    TO, with "; THIS is a pointer to the instance, use REF(THIS^)" (`THIS^` for REF=). `THIS^.member` and THIS^ into
    a VAR_IN_OUT or REFERENCE TO input already built. Tests `tests/frontend/this-ref-operand-parse.test.ts`,
    `tests/integration/s20-this-deref-operand-e2e.test.ts`; 165 corpus files identical in 3 modes. What it left (a value into a REF_TO
    input, `rb = ADR(d)`, a METHOD call on a VAR_IN_OUT FB) is fixed by item 77.
  - **Item 77 merged (#390, `fd37884`):** (1) a value given to a REF_TO input
    of an FB, FUNCTION or METHOD (`t(rt := f)`, `Fn(f)`, `f.M(rm := d)`, a STRUCT, ARRAY, STRING, REAL or BOOL, an
    element, member or dereference of one, `THIS^`, `THIS.x`, bare THIS under iec-3) passed and failed g++ (an FB's
    REAL/BOOL input built and stored the bits as an address). Refused in every mode, "Cannot pass FB1 to the REF_TO
    FB1 input 'rt': a REF_TO takes REF(...), another reference or 0" (`refuseValueIntoRefToArgument`,
    `plainValueText`, `plainValueType`, called inside `refuseIntegerPointerArguments`, `type-checker.ts`); integers
    keep their text; bare THIS in default mode is item 28's (a pointer there). (2) `rb = ADR(d)`, `ADR(d) <> rb`,
    `EQ(rb, ADR(d))` (a base REF_TO against a derived address), `ADR(x) = r` of the same type and `Fn(ADR(d))` into a
    FUNCTION's `REF_TO FB1` input failed g++; they build as `rb = REF(d)` did: `IEC_REF_TO`'s pointer constructor takes
    any pointer converting to its own, and reverse `==`/`!=` take an address on the left (`iec_pointer.hpp`). (3)
    `io.Add(1)` on a block's VAR_IN_OUT FB (own, inherited, from the block's METHOD) emitted `IO.ADD` on the
    `IEC_INOUT` handle; now `(*IO).ADD` (`isBlockInOutInstance`, `codegen.ts`). FUNCTION and METHOD in-outs and `io.P`
    already built. Corpus (165 files x 3 modes) differ=0. Tests `tests/semantic/s20-instance-ref-operands.test.ts`,
    `tests/integration/s20-instance-ref-operands-e2e.test.ts`. **Left (predate it, fail g++ unrefused):** a REF_TO
    compared with a REF_TO, POINTER TO or address of another type (item 78, below); REF_TO ordering (`rb > ADR(f)`,
    item 76, merged).
  - **Item 78 merged (#406, `08b0dba`):** a REF_TO compared by `=`,
    `<>`, `EQ` or `NE` with a REF_TO, POINTER TO, `ADR(...)` or `REF(...)` of an unrelated target (`rb = ro`,
    `rb = ADR(i)`, `rb = pb`, `rb = REF(i)`, `ri = rdi`, `rs10 = rs20`, a member, element, call result or
    `SEL(c, ro, ro)`) passed and failed g++ ("no match for 'operator=='"). Refused in every mode, "Cannot compare
    REF_TO FBBase with REF_TO FBOther: the targets are unrelated types" (`refuseUnrelatedAddressComparison`,
    `comparedAddressShape`, `type-checker.ts`; re-spelled in `declared-spellings.ts`); only known types are judged
    (elementary, STRING(n), a STRUCT, FB or enum of the unit). Related targets build (`iec_pointer.hpp`: REF_TO vs
    REF_TO, vs a raw pointer converting the other way, vs `IEC_Ptr`): `rd = rb`, `rd = ADR(f)`, `rd = REF(f)`,
    `rb = pd`, `pf = rd`, `ri = pi`, `rs = ps` failed g++ and now build. `rb = SEL(c, ADR(d), ADR(d))` is not
    touched (operands taken as integers are skipped): item 71's `selectsAddressBits` builds it. REF_TO `<` `>` stay
    item 76's. A REF_TO of an enum or WSTRING beside another type (`re1 = re2`, `rs = rws`) was refused as "Cannot
    compare E1 with E2" and now gets this message. Corpus (165 files x 3 modes) differ=0. Tests
    `tests/semantic/s20-ref-compare-types.test.ts`, `tests/integration/s20-ref-compare-types-e2e.test.ts`. Targets of
    one C++ storage but other IEC types (`rdw = rud`) are refused since item 85's follow-up (user, 2026-12-07).
    **Left:** a derived STRUCT (struct_extends) is refused as "unrelated" (no C++ inheritance), as its store is.
    The subrange, ARRAY, interface, two-level and alias comparisons it left: item 85.
  - **Item 85 comparisons merged (#422, `b2073d7`):** REF_TO `=`,
    `<>`, `EQ`, `NE` that passed and failed g++. **Build now** (`iec_pointer.hpp`): a subrange's REF_TO beside a
    REF_TO, POINTER TO, `ADR` or `REF` of its base (`rsr = ri`, `ri = REF(s)`, `rsr = pi`, `ADR(i) = rsr`; the
    subrange is held raw, the base in an `IECVar` of the same layout, compared as addresses under `iec_var_at`'s
    layout asserts, `raw_and_wrapped`), two subranges of one base (`rs2 = rsr`), and REF_TOs of two
    interfaces (`ritf = ritf2`, by the instance, as `IEC_ITF` compares; `unrelated_polymorphic`). `IEC_REF_TO`'s
    derived-block constructor now judges U's target, so an `IEC_REF_TO<IEC_RAW<T>>` no longer hard-errors
    ("incomplete type IEC_RAW") in overload resolution. **Refused in every mode** (`refuseUnrelatedAddressComparison`
    with `comparedTargetKey`, `arrayTargetKey`, `inlineArrayKey`; `type-checker.ts`): a subrange of another base
    (`rs8 = ri`, "Cannot compare REF_TO SR8 with REF_TO INT: the targets are unrelated types"); ARRAY targets of other
    bounds or elements, named or inline (`rai = REF(ai4)`, `rai = REF(a4)`, `rai = rad`); another number of levels or
    other targets below the first (`rb = REF(rb)`, `rrb = rrd`, `rrb = rpb`); REF of an interface variable beside any
    address but REF/ADR of a variable of the same interface (`ritf = REF(itf)`, `REF(itf) = REF(it2)`; the existing
    "REF of a variable of interface ITF cannot give a REF_TO…", `refuseInterfaceVariableComparison`). **Case 5**
    (`ri = REF(mi)`, MI an INT alias) builds here through `raw_and_wrapped`; its stores (`ri := REF(mi)`,
    `rmi := REF(mi)`) are item 70's (merged, #374, `iec_var_at`). **Stores** (`refuseHeldApartReferenceValue` in
    `validateReferenceValue`): `ri := REF(s)`, `ri := ADR(s)`, `rsr := REF(i)`, `rsr := REF(s8)`, `rai := REF(ai4)`,
    `rai := REF(a4)` passed and failed g++; refused, "Cannot assign REF_TO SR to REF_TO INT: a REF_TO can only be given
    REF(...), ADR(...) or a REF_TO of its declared type". `rsr := ri` / `ri := rsr` were refused already and are
    unchanged. Every refusal was checked to fail g++ at `f5370bf` and every accepted row to build (4 matrices, 120
    rows). Corpus (165 files x 3 modes) differ=0. **Same storage, other IEC types refused** (user decision
    2026-12-07, reversing item 78's acceptance): `rdw = rud`, `rdw = REF(ud)`, `rdw = ADR(ud)`, `rdw = pud`, WORD/UINT,
    BYTE/USINT, LWORD/ULINT, LINT/LTIME, an alias of DWORD beside UDINT, a subrange of WORD beside UINT, ARRAY OF WORD
    beside ARRAY OF UINT, `rrdw = rrud` ("Cannot compare REF_TO DWORD with REF_TO UDINT: the targets are unrelated
    types"; `comparedTargetKey` keys by the canonical IEC name, the `SHARED_STORAGE` table is gone). Still accepted and
    built: an alias of DWORD beside DWORD (`rdw = REF(dwa)`), a subrange of UDINT beside UDINT (`ruds <> rud`).
    Side effect on stores (same keys, `refuseHeldApartReferenceValue`): `raw := REF(au)` (REF_TO ARRAY OF WORD given
    ARRAY OF UINT) was accepted and is now refused, as `rdw := REF(ud)` already was; corpus not re-run for this
    follow-up (coordinator gate). POINTER TO beside POINTER TO is not judged. Tests
    `tests/semantic/s20-ref-compare-rest.test.ts`, `tests/semantic/s20-ref-compare-types.test.ts`,
    `tests/integration/s20-ref-compare-rest-e2e.test.ts`, `tests/integration/s20-ref-compare-types-e2e.test.ts`. **Left:** an ARRAY of
    subrange elements and a library subrange target are not judged; `rai := rai3b` (same bounds, other ARRAY name) is
    refused although both are one C++ type (predates it).
  - **Item 93 merged (#434, `ea3e5fe`):** `VAR_INPUT v : ANY;` / `ANY_NUM` in a user
    FUNCTION was "Undefined type 'ANY'". Now (user 2026-12-08: the full descriptor) the input is
    `__SYSTEM.AnyType` (`pvalue : POINTER TO BYTE`, `diSize : DINT`, `typeclass : __SYSTEM.TYPE_CLASS`) in the
    body (field order changed to TwinCAT's by item 131). `src/semantic/any-inputs.ts` (`lowerAnyInputs`, called in `index.ts` after the namespace lowering)
    retypes the input to the STRUCT `__SYSTEM_ANYTYPE` (`TypeReference.anyConstraint` keeps the generic name),
    wraps each argument bound to one in the internal call `__SYSTEM_ANY_ARGUMENT` (`anyArgument`), rewrites
    `__SYSTEM.TYPE_CLASS.M` to the typed literal, and adds the two TYPEs (`systemType`) only to a unit that uses
    them; codegen never emits them, their C++ is `src/runtime/include/iec_any.hpp` (included by
    `iec_std_lib.hpp`). The checker (`inferAnyArgument`) checks the class (`Argument 'r' of 'F' expects ANY_REAL,
    got INT`) and sets the type class; codegen emits `strucpp::iec_any(__SYSTEM_TYPE_CLASS::TYPE_INT, I)`.
    **User 2026-12-08:** only a variable is passed; a constant, expression or call result is an error in every
    mode, as in TwinCAT. `p := v.pvalue` into any POINTER TO is accepted (`isDescriptorAddressStore`). A
    descriptor is passed on to an `ANY` input. Review fixes (four reviews): a named constant (VAR /
    VAR_GLOBAL CONSTANT, a VAR_EXTERNAL bound to one with or without CONSTANT, a library's via
    `VarDeclaration.libraryConstant`), an enumeration value and a PROPERTY (`namesProperty(…, true)`: also
    through a REFERENCE TO, of a FUNCTION result, of a library FB, bare or not (`libraryFbHasProperty`), and
    bare inside the FB where it hides a global of its name)
    are refused in every mode, since the callee can write through `pvalue`; the POU's own result takes its
    declared type through members, elements and `^` (`F(F_S.a)`, `F(F_P^)`); an unknown type is an error,
    recorded in `TypeChecker.followUpErrors` and dropped by the analyzer (`dropFollowUpErrors`) only beside an
    error at the same place or the `Undefined type` on the line declaring its root's type; codegen throws
    rather than emit `TYPE_NONE`. Libraries: the manifest keeps the generic type with
    `anyInput: true` (no `__SYSTEM` types, no chunk edge), and such an archive is `formatVersion` 3 (older
    loaders accept 1 or 2); the loader types the input `__SYSTEM_ANYTYPE`.
    `iec-3` itself refuses a generic type in a user POU (an iec-3-only rule, profiles extending it accept it);
    a library's generic input is still callable there. TYPE_CLASS values 0..38 are CODESYS's documented
    `__SYSTEM.TYPE_CLASS` (verified); 39..48 follow CODESYS's Base Interfaces `TypeClass` (not verified for
    TwinCAT). Tests `tests/semantic/s20-any-inputs.test.ts`, `tests/backend/s20-any-inputs-codegen.test.ts`,
    `tests/integration/s20-any-inputs-e2e.test.ts` (sources and `.stlib`, g++). Corpus differ=0, `.stlib`s
    byte-identical (re-run after the review fixes). **Left:** ANY in a PROGRAM input, in VAR_OUTPUT / VAR_IN_OUT /
    locals / results (refused with a clear error); CHAR and WCHAR arguments (refused). The non-CONSTANT `VAR_EXTERNAL` of a
    constant and `ADR(kc)` are item 96 (below).
    Also left: ANY_BIT here includes BOOL and ANY_DATE includes TIME/LTIME (the compiler's
    categories; Beckhoff lists ANY_BIT without BOOL).
  - **Item 95 merged (#442, `d491b1f`):** item 93's ANY input, now on a
    FUNCTION_BLOCK and a METHOD (of a block, a PROGRAM, an INTERFACE), as TwinCAT has it: the same descriptor,
    pointing at the caller's variable; an FB keeps it in the instance until the next call or store sets it
    (reading it after that variable is gone is undefined, unchecked, DIALECTS.md). `lowerAnyInputs` lowers the
    inputs (`lowerBlocks`); the arguments are wrapped by the checker, which alone knows the instance's type:
    `wrapAnyArguments` at the top of `inferCallType` (`argumentInputs`), `wrapMethodAnyArguments` in
    `inferMethodCallType` (both paths, library methods included), `wrapAnyInputStore` for `fb.v := x`, all gated
    on the unit having the descriptor TYPE (`declaresAnyInputs`); the FUNCTION path is item 93's, unchanged.
    `anyArgumentOf` builds the wrapper for both. Works: `fb(v := x)` by name or position, `fb.v := x; fb();`,
    `fb.M(a := x)`, `itf.M(x)`, `THIS^.M`, `SUPER^.M`, array elements, `p^(...)`, members `s.f(...)`, a derived
    FB, the block's descriptor passed on to its METHOD. Refused, every mode: a constant, expression or call
    result, a class mismatch (`Argument 'k' of 'fi' expects ANY_INT, got LREAL`), CHAR, a generic input in an
    instance's initial value (`refuseAnyInputInitializer`), and now an initial value on any generic input, a
    FUNCTION's too (it built `F(5)`, a g++ failure, under #434). Kept refused: VAR_OUTPUT, VAR_IN_OUT, results
    (as item 93), a PROGRAM's own inputs; iec-3 refuses them all in user POUs. Libraries: `anyInput` on
    `LibraryVarType` (`serializeVarType`; FB inputs, METHOD and INTERFACE METHOD parameters), `formatVersion` 3
    (`hasAnyInput`), loader `makeTypeRef` / `lowerAnyParameters` (library-methods.ts); the __SYSTEM types are
    added whenever a loaded library records an FB or INTERFACE `anyInput` (review: a block reached only through
    a library global or STRUCT field was not wrapped and failed g++). Review: a CONFIGURATION global passed to
    an ANY input (FUNCTION path too) was described as a copy (`N->read()`, dangling; writes lost); it is now
    its storage, as `ADR(n)` takes it (`addressedOperand`, `N->value`, unlocked, with ADR's race warning).
    Review 2: every variable argument is now generated as ADR's operand, so a REFERENCE TO is its referent
    (`iec_ref`, was `iec_ref_read`, a copy: writes lost; FUNCTION path too, pre-existing since #434). The
    `__SYSTEM_TYPE_CLASS` values are qualified-only (the TYPE carries `inline.owner = "__SYSTEM"`, which every
    global enum-member table skips): a source enum with `TYPE_BOOL`/`TYPE_INT` was "Ambiguous enum member"
    beside any ANY input (FUNCTION too, since #434) and, after the first review, beside any such library.
    Review 3: a `--test` file now lowers `__SYSTEM.TYPE_CLASS[.#]M` and `__SYSTEM.TYPE_CLASS` / `AnyType` types
    as the sources do (`lowerTestFileSystemNames`, called from `analyzeTestFile` when the sources declare the
    descriptor); and `isCaseLabelStart` (parser.ts) scans to the label's colon with no 8-token cap, so
    `MyE.A1, MyE.B1, MyE.C1:` and qualified TYPE_CLASS label lists parse (pre-existing for user enums).
    Review 4 (item 131 later replaced the refusal by wrapping test-file values as in a POU): a `--test` file's
    value for an ANY input (FUNCTION, FB local or reached through members, METHOD of a block or INTERFACE, a
    store `f.v := x`) was refused with one message, "Passing a value to the generic (ANY) input 'v' is not
    supported in a test file yet" (`src/semantic/test-any-inputs.ts`, from `analyzeTestFile`; the FB/FUNCTION
    path had a STRUCT-type error, `checkTestCallArguments` now skips such a call, and a METHOD call reached g++). The CASE label scan also stops at two adjacent operands (`2: k k k ...` gave one error
    per token since the cap went; now 4, the first at the stray `k`). `__SYSTEM.TYPE_CLASS` / `AnyType` in a test
    file whose sources use no ANY input says so (`lowerTestFileSystemNames` returns the errors and they replace
    the "Undefined type" / "Undeclared variable" at the same place). Review 5: `checkTestCallArguments` checks
    the other arguments of such a call again (review 4 skipped them all: `f(n := 'abc')` passed); an FB's
    positional call skips its VAR_OUTPUTs in the refusal (`f2(i)`); an FB in a STRUCT field, a library FUNCTION
    (its descriptor-typed parameter) and a METHOD of an `EXTENDS`ed INTERFACE are refused too; the `#` spelling
    `__SYSTEM_TYPE_CLASS#M` gets the message. Review 6: the loader keeps a library FUNCTION's `anyInput` as the
    parameter's `anyConstraint` (`library-loader.ts`, as `makeTypeRef` does), so an input declared
    `__SYSTEM.AnyType` (also REFERENCE TO / POINTER TO / VAR_IN_OUT of it) is no longer refused as ANY (review 5's
    descriptor-type heuristic, a regression against d98 for `LPTR(0)`); test-any-inputs.ts follows type aliases
    (`resolveType`: `TYPE FAL : FBA;`, `TYPE STA : ST;`) and walks `call.instance` (`s.fbs[1](v := i)`); the message
    reads "only when the sources use an ANY input or any __SYSTEM type". Not reached:
    `tl.LF(i)` (a namespace in a test file, pre-existing). Tests `tests/semantic/s20-any-fb-inputs.test.ts`,
    `tests/semantic/s20-any-test-file-refusals.test.ts`,
    `tests/backend/s20-any-fb-inputs-codegen.test.ts`, `tests/integration/s20-any-fb-inputs-e2e.test.ts`
    (g++, sources and `.stlib`). Corpus (165 files x 3 modes) differ=0, `.stlib`s byte-identical.
  - **Item 100 merged (#448, `58713fd`):** a library chunk's dependencies leave out the names it declares. A
    block's input named like a FUNCTION of its library (LQD's `FB_Q_d` with `VAR_INPUT G_S`) made its chunk
    depend on that FUNCTION (`collectReferencedNames`, library-chunks.ts), so a program using LQC's bare `G_S` and
    extending `LQD.FB_Q_d` needed both and item 92's rename refused it ("has a member named 'G_S'"). Now a read of a
    variable or property the code declares (own, inherited from the AST or a dependency's manifest, a METHOD's or
    property's result variable in its own body) and a call through a declared block instance are no dependency; a
    call by any other local's name, a read of a METHOD name and a VAR_EXTERNAL still are (the compiler resolves
    them to the library's declaration: the first review's two blockers); a METHOD's local hides the block's
    instance of its name (the recheck's blocker). Only `oscat-basic.stlib` changes: 40 of 564 chunks lose
    dependencies, each a local; a program using all 40 builds with g++. `library-name-shadowing.test.ts` relied on
    `DEG → RAD → MATH` (DEG's input is `rad`) and now calls `RAD`. CLI corpus 435 cases: 0 diffs; suite 761 files,
    10840 tests. Tests `tests/library/s20-chunk-deps-locals.test.ts`,
    `tests/integration/s20-member-like-renamed-e2e.test.ts`. **Left:** needing both libraries' `G_S` beside LQD's
    member `G_S` is still refused (the C++ rename is by token); `getChildren` (ast-utils.ts) visits no
    `actions` of an FB or PROGRAM (a library ACTION's dependencies are pulled in all the same); archives built by an
    earlier compiler keep the extra dependencies until rebuilt.
  - **Item 101 merged (#450, `d4550428`):** a library block's base is resolved in the library its archive records:
    `libraryBaseLibraries` (the FB chunk dependency, else a BFS of the recorded dependencies; declared and C++
    names) feeds a per-library index in `SymbolTables` (`lookupFunctionBlockBase`, `libraryFunctionBlockChain`),
    used by the type checker, analyzer, `SUPER^`, FB_init (qualified internal keys), enum clash, inherited
    redeclarations/scopes, the pre-semantic lowerers, the test code generator and codegen's
    in-out/input/positional/FB_init/debug metadata. Fixes `u(F_S := 3)`, `u.F_S` and a bare `F_S` when lib_n2
    (loaded first) also declares FB_K while lib_n3 was built against lib_n1; covers renamed bases (`ABS__L`),
    three-hop chains and TEST-local instances. Tests `tests/library/s20-library-base-load-order.test.ts` (11),
    g++ `tests/integration/s20-library-base-load-order-e2e.test.ts` (11), `debug-table-inheritance` (+1). Full run
    763 files, 10,861 passed, 1 skipped, the two box-only g++ traps only (Traps). Left: no cross-library tests for the
    accessor/vendor/array-bounds lowerers;
    mixed legacy/modern in-out inheritance untested; a source FB extending a library FB binds no base inputs
    positionally; a recorded dependency that is not loaded is an error, but not when the sources
    declare its name: a base FB then fails g++ ("invalid use of incomplete type"), a FUNCTION silently runs the sources' one;
    program-time clash renames can
    drop the chunk-dep preference; the FB_init flat fallback (no symbol tables) names blocks by C++ name in messages.
  - **Item 102 merged (#452, `92cd515d`):** a library alias TYPE's default that reads a global (`TYPE TI : INT :=
    lg.q`) is folded to the member's constant initial value in the manifest (`7`), so a consumer's variable starts
    there instead of at 0; self-contained, so a consumer local of the same name cannot capture it. The fold follows
    FB bases and STRUCT `EXTENDS`, composite constants (`K + 5`, `[K, 2]`), array members and standard conversion
    calls; an LTIME member of a TIME alias is converted and a TIME ARRAY's LTIME elements too. Anything not
    reducible to literals (an FB-local constant/member, a reference alias, a cycle)
    is left absent rather than raw or wrong; constant inlining (`(11)`) and `LEA#Q2` are preserved, an array
    constant no longer becomes `({5, 6})`, and parameter array defaults stay omitted/required. Tests
    `tests/integration/s20-library-alias-default-e2e.test.ts` (2, g++). Full run 764 files, 10,863 passed, 1
    skipped, the two box-only g++ traps only. Left: folding
    uses the declared initial value, so
    an FB_init/body write is not reflected; `libraryConstantText`'s raw fallback for an unresolved bare constant is
    pre-existing; CONFIGURATION globals are folded but not understood by `libraryConstantText`.
  - **Item 106 merged (#461, `272838ee`):** ARRAY mistakes that only g++ caught are reported: extra values in rows and
    in lists inside structure and FB initializers (dropped silently before), a single value for an element that is an
    array and the reverse, type errors in nested rows, a call of something that is no FB instance
    (`refuseUncallable`, `type-checker.ts`), a member of an ARRAY, and a VAR_EXTERNAL whose reference levels differ
    from its global's (`referenceLevelsDiffer`, `project-model.ts`). 2D/3D ARRAYs of arrays build in flat and nested
    form. **Order in the analyzer's `checkTypes`, each step needed where it is:** `useUnit`; resolve shared
    enumeration members in TYPE defaults; `classifyInitializers` (`listForm`, `elementsAreArrays`);
    `validateInitializerShapes` on the lists as written; `completePartialInitializers` (`type-defaults.ts`, pads in
    place with the element default); `check()`. Padding after `check()` gave wrong LTIME values and g++ name clashes.
    A library archive must store `writtenInitializer(value)`, not the padded list. Default nodes are shared between
    declarations, so test each form in its own program: another variable of the type hides a fault.
    Decisions: `T1 : ARRAY[0..2] OF D := [1]` (D = 7) is 1, 7, 7, not 1, 0, 0; `REF_TO INT` against a
    `POINTER TO INT` global, and `REFERENCE TO INT` against `INT`, are refused at file level as in a CONFIGURATION;
    a STRUCT TYPE default naming a shared member (`ST : S := (e := Run)`) is accepted, the field's type settles it.
    Tests `tests/semantic/s20-array-element-gaps.test.ts`, g++ `tests/integration/s20-array-element-gaps-e2e.test.ts`
    (58). Full run 772 files, 10,989 passed, 1 skipped, the two g++ 15 tests since fixed by #460 only.
    Left, wording: names in library STRUCT fields and aliases
    are upper case, and one narrowing warning can repeat when a default pads both 1D and 2D lists.
  - **Item 105 merged (#458, `97c3c14d`):** a constant in an ARRAY bound was read in the wrong scope: silently wrong
    array sizes. `ast-builder.ts` folded names from a per-POU table without METHOD constants that was never cleared (a
    later CONFIGURATION or INTERFACE took another POU's `N`), and `resolveArrayBounds` had one flat scope. The builder
    now folds literals only; `BoundResolver` (`src/semantic/array-bounds.ts`) looks a name up through nested levels
    (METHOD or accessor, FB, EXTENDS bases, global) and reads a constant's initial value at its own level; also STRING
    lengths, subranges, inline enumerations, CONFIGURATION constants, `VAR_EXTERNAL CONSTANT`. The manifest records an
    FB `VAR CONSTANT`'s integer value (`LibraryVarType.value`, optional). Decisions: a VAR_EXTERNAL's bounds are read
    in its POU's scope, and other bounds or STRING element length than its global's is an error
    (`arrayShapesDiffer`, `project-model.ts`; this part of item 106 is done); a library base's constant without a
    recorded value is refused, never replaced by a same-named global (rebuild the library); `STRING(N)` without a
    compile-time value is an error; a REAL/BOOL constant is no bound. The exported `parse()` leaves named bounds in
    `unresolvedArray`. Tests `tests/semantic/s20-array-bound-scope.test.ts` (26), g++
    `tests/integration/s20-array-bound-scope-e2e.test.ts` (2). Full run 770 files, 10,931 passed, 1 skipped, the two
    box-only g++ traps only. Left (all predate it): a library base's `VAR_INPUT CONSTANT` counts as a variable; a named bound in a
    `--test` file's VAR block failed g++ (fixed in item 132);
    a `-D` constant STRING length is not compared with a
    literal one. Wording: a POINTER TO ARRAY external's mismatch omits
    "POINTER TO".
  - **Item 104 merged (#456, `9a48df98`):** a library's named ARRAY TYPE (`TYPE GA : ARRAY[0..1] OF INT`) was
    registered with its `ArrayDefinition`, but the semantic layer looked for array structure only in the AST, so a
    consumer's `gl[0]` was untyped, `gl := b`/`y := gl` unchecked, bounds and rank checks absent, a library-array
    parameter took a scalar, and `REF(gl)` was accepted into a `REF_TO INT` (g++ rejects the C++). Library
    `ArrayDefinition`s now resolve beside the AST for element typing (every subscript path), stores/results,
    initializers, bounds, parameters, library globals, library STRUCT/FB fields and subscript ranks
    (`libraryArrayElementType`, `declaredArrayShape`, `arrayElementIdentity`; `libraryArrayShape`,
    `libraryFieldType`). A `REF_TO ARRAY` compares bounds whenever both shapes resolve, and elements by structural
    identity (elementary/STRING with length, STRUCT, ARRAY, subrange base), leaving references, VLA and unknown forms
    unjudged; a synthesized `__VLA_`/`__INLINE_ARRAY_` name keeps its dedicated ARRAY[*] diagnostic rather than the
    library-array argument one. Tests `tests/semantic/s20-library-array-type.test.ts` (17), g++ e2e
    `tests/integration/s20-library-array-type-e2e.test.ts` (2); s17-unsupported-forms (51), ref-compare-types (145),
    ref-compare-rest (188), reference-assignment (47) and array-of-arrays (43) re-run green. Its clean full run is item
    105's gate, which ran on top of it.
  - **Item 103 merged (#454, `e98e4b39`):** a named `ARRAY[*]` (`TYPE T : ARRAY[*] OF INT`) used as an ARRAY element
    lowered to its base type and failed g++. `refuseVariableLengthStorage` now refuses it at every storage site
    (PROGRAM/FB/FUNCTION/interface locals and members, parameters, globals, CONFIGURATION/RESOURCE, STRUCT fields,
    ARRAY TYPEs, results, TEST/SETUP locals); item 94 keeps its own inline-element message, a pointer/reference
    element stays accepted, a VLA parameter with a fixed element is unchanged, a VLA of a named VLA is refused,
    and a self-containing ARRAY no longer recurses. Tests `tests/semantic/s20-array-star-element.test.ts` (18),
    g++ `tests/integration/s20-array-star-element-e2e.test.ts` (3). Full run 764 files, 10,884 passed, 1 skipped,
    the two box-only g++ traps only. Left: archives built before item 133 cannot describe a library `ARRAY[*]`
    alias (the manifest records `arrayShape` only now; rebuild needed); a pointer/reference TO an ARRAY of a VLA
    element is not examined (pointee storage).
  - **Item 99 merged (#446, `52e851c`):** library global emission order. (1) A library global read by an earlier
    block's body was emitted before its block's class ("incomplete type"): `lateLibraryChunkBlocks` (codegen.ts)
    pulled every same-library dependency forward except FBs. It now leaves a dependency on a later chunk of the
    same library in place (the archive's chunk order is that library's header order), except a FUNCTION: a
    global's initial value may call it, and the library compile writes that prototype outside any chunk
    (`emitGlobalInitFunctionPrototypes`), so its chunk follows the global's (the first review's blocker). (2) A
    program global reading a library global of a block type (`cg : INT := lg1.q`, "'LG1' was not declared") or
    typed `POINTER TO <library FB>` was created at segment 0, before the late library chunks; `planGlobals` puts
    it at segment 1 (`lateLibraryGlobals` by declared name, a program global of that name hides it;
    `lateLibraryTypes`). (3) was item 97's. Corpus 174 files x 4 modes and 145 files x 3 modes with the bundled
    libraries: 0 diffs; `.stlib`s byte-identical; suite 759 files, 10828 tests. Two reviews (blocker fixed, recheck
    clean). Tests `tests/integration/s20-library-global-order-e2e.test.ts`,
    `tests/backend/s20-library-global-order-codegen.test.ts`.
  - **Item 96 merged (#444, `eb30d9f`):** nothing
    writes a constant, in every mode. `validateExternalConstness` (analyzer.ts) refuses a `VAR_EXTERNAL` without
    CONSTANT that names a `VAR_GLOBAL CONSTANT` (top-level, named global list, CONFIGURATION, RESOURCE; names
    declared twice are left to the duplicate error) in PROGRAM/FB/FUNCTION and `--test` files, also when only
    read: `VAR_EXTERNAL 'gc' names the VAR_GLOBAL CONSTANT 'gc': declare it VAR_EXTERNAL CONSTANT` (before, `gc :=
    3` compiled to UB on a const). `ADR()`, `REF_LINK()`, `REF()` of a constant (VAR CONSTANT, an FB's and its
    base FB's, VAR_GLOBAL/VAR_EXTERNAL CONSTANT, a library constant, element or member, `THIS^.k`) are refused
    (`ADR() cannot take the constant 'gc': a write through the address would change it`), also in POU, global and
    CONFIGURATION initial values and test files (`refuseConstantAddressArgument`, `refuseConstantAddress`,
    `refuseTestConstantAddresses`). Library constants (`declaration.libraryConstant`) are write-protected like
    source ones: assignment, `=>` (FUNCTION, METHOD, FB, PROGRAM), FOR, REF=, VAR_IN_OUT (`isConstantSymbol`,
    `isWriteProtected` in symbol-table.ts / type-checker.ts; an enum value named like a library constant keeps its
    one message; a FOR variable is refused anyway). METHOD/ACTION/PROPERTY bodies and FOR variables are checked by
    `validateConstantAssignments`; `Scope.lookupStorage` finds a base FB's VAR CONSTANT. Review 1 (`a1b5645`):
    `constantMemberPath` (symbol-table.ts) refuses `SUPER^.k`, `THIS^.k` of a base, `m.k` of an instance and
    `P1.k` (program_methods) as write, address, in-out and output targets; `refuseConstantInstanceCalls` refuses
    calling a CONSTANT FB instance (g++ failed); a PROPERTY's name in its accessors is its value
    (`isWriteProtected`); nested `ADR(k)` in STRUCT/ARRAY/FB initializers (`refuseConstantAddressesIn`); a global
    of two CONFIGURATIONs gets only the duplicate error; a test file refuses REF= and in-out of a constant
    (`checkTestAddressStores`). Still accepted: `ADR(kp^)`, SIZEOF, locals hiding a constant. Kept refused
    (coordinator): ADR through a `VAR_EXTERNAL CONSTANT` of a variable, ADR of a `VAR_INPUT CONSTANT`. Review 2
    (`960deed`): `constantMemberAt` follows `pg^.kf`, `pp^.k` (POINTER TO PROGRAM), STRUCT fields (`sg.g.kf`),
    nested and named array elements, stops at a dereference after the constant (`THIS^.kp^`); a VAR_INPUT
    CONSTANT counts only as the own instance's (THIS^/SUPER^) or a PROGRAM's (`ConstantSymbol.isInput`), so
    `inner.ic := 3` is accepted again; calls resolve the whole path (`THIS^.kd()`, `pr.kc()`); a test file
    follows FB internals. Review 3 (`055ad94`): calls go through the same member walk (`walkConstantPath`,
    `constantInstanceAt`), so a call through a constant REF_TO/POINTER TO/REFERENCE TO is accepted again
    (`r^(i := 1)`, `r.M()`) and a call or method call of a constant FB reached by subscript, dereference, STRUCT,
    SUPER^ or THIS^ (`gs[1].kc()`, `ps^.fa[1].kc()`, `ks.c()`, `SUPER^.kb.M()`) is refused, also in test files;
    an inline `ARRAY OF POINTER TO` keeps its pointer level (`aps[1]^.fa[0].kf := 3` refused). Review 4
    (`e508cfb`): a REFERENCE TO member or field clears the constant, a call resolves to the longest prefix naming
    an FB instance (`fbInstanceAt`), and another FB's VAR_INPUT/OUTPUT/IN_OUT resolve in the walk, so `kh.rc()`,
    `ks.rc.M()` are accepted again (as on development). Review 5 (`32f8226`, review 6 approved it): `REF=` to a constant REFERENCE TO,
    or to one inside a constant (`kr`, `kh.rc`, `ks.rc`, `THIS^.kh.rc`), is refused (`constantReboundAt`; it changed
    the constant, or failed g++). Checks on `32f8226`: 269 targeted test files 5397 passed (batches of 8; 443
    files 7288 passed on `055ad94`), tsc clean, lint 0 errors/522 warnings, format clean, `.stlib`s byte-identical,
    corpus 477 keys 0 diffs. Tests `tests/semantic/s20-constant-writes.test.ts` (62),
    `tests/integration/s20-constant-writes-e2e.test.ts` (2, g++). Changed fixtures: `debug-table-gen.test.ts`
    (`VAR_EXTERNAL CONSTANT G_MAX`), `configuration-references-review-e2e.test.ts` (recheck 4's ADR-of-constant
    acceptance now asserts the refusal, user ruling 2026-12-09, plus a g++ `copy := arr` case),
    `s20-any-inputs.test.ts` (the new external error). **Left:** a PROPERTY accessor (refused with a message) and an
    ACTION (grammar) cannot declare VAR_EXTERNAL; a `THIS^.k`/`SUPER^.k` message names it upper-cased (`'THIS^.KC'`: FB member
    declarations are stored upper-cased); review 3 follow-ups: message path case is mixed; `THIS^.gs[1].kc(i := 3)` parses as `THIS.GS(...)` and drops
    `[1].kc` (parser, on development too); review 4 follow-ups: parse gaps `kps^.fa[1]()`, `kh.pc^()`, `SUPER^.cb[1].M()`; review
    5: a call through a VAR_IN_OUT FB member of a
    constant (`kb.bio()`) is refused, whether VAR_IN_OUT counts like REFERENCE TO is open.
  - **Items 33 and 34 merged (#304, `ab711a4`):** `xw - ADR(y)` (`xw : __XWORD`) was refused ("An address
    can only be offset by + or - an integer") and, once allowed, failed g++; it is now a difference of two addresses
    as `ADR(x) - ADR(y)` is (`addressMisuse`, `refuseAddressArithmetic`, codegen `adrArithmetic` balance an
    `__XWORD` term). `xw * n`, `xw / n`, `xw MOD n` and `n - xw` of an `__XWORD` variable were typed INT (`i := xw *
    2` truncated silently; `u := xw MOD 4` into a ULINT was refused): now ULINT (`xwordOffsetType`), so a narrower
    target warns (an error under --strict). `ADR(x) * 2` and `(p - q) * 2` keep their checks. MIN, MAX, LIMIT and MUX
    balance such a term by its old type (`xwordNumberBalance`, set by the checker, read by `harmonizeStdFuncArgs` and
    `widenMuxInputs`): by ULINT, `MAX(xw * 2, l)` compared unsigned and gave -5 for 14 (review). Values unchanged.
    Test `tests/integration/s20-xword-arith-e2e.test.ts`. Left (review, not regressions): `ADR(y) - xw + ADR(y) - ADR(y)` stays refused.
  - **Item 35 merged (#316, `cc3688b`):** a pointer or an address (`p`, `ADR(x)`, `REF(x)`)
    compared with a REAL, STRING, CHAR, BOOL or a date/time failed g++ (`p > 'abc'` built and gave FALSE). Now an
    error, "A pointer or an address cannot be compared with REAL; it compares only with another address or an
    integer" (`refuseAddressComparedWithValue`, type-checker.ts). NULL passed to EQ..LE, MAX, MIN or LIMIT failed
    g++ (no template takes `std::nullptr_t`); now "NULL is not an argument of 'EQ'; compare a pointer with NULL by =
    or <>" (`refuseNullCompareArgument`). `MUX(0, NULL, NULL)` builds and stays allowed. From review: an own METHOD
    named EQ, MAX or MOVE is no standard function here; a STRUCT or FB beside a pointer is refused too (it failed
    g++); `p = b` (a POINTER TO variable and a BOOL variable) built, so it warns (an error under iec-3 and --strict),
    while `ADR(x) = b` failed g++ and is an error; `EQ(p, NULL)` keeps its "expects ANY_ELEMENTARY" refusal. Test
    `tests/integration/s20-pointer-compare-e2e.test.ts`.
  - **Item 17 merged (#292, `2037ddc`):** `pf.P := 3` and `THIS.pf.P` in `D EXTENDS LibBase`, `pf`
    a library base's VAR of a library FB with PROPERTY `P`, emitted a field (g++ "'LIBFB' has no member named
    'P'"): codegen knew no type for a library base's members. `libraryBaseFieldType` (`codegen.ts`) walks the
    EXTENDS chain into library FBs and reads their inputs, outputs, in-outs and now VARs (`libraryFBLocalTypes`),
    for `rootVariableType` and `resolveMemberType`. `d.pf.P` in a test stays refused ("'PF' is an internal
    variable"): a test reaches only same-project storage, never a library's (`testMemberOf`, by design).
  - **Item 37 merged (#310, `de7f55a`):** a property read or write through an
    inherited `REFERENCE TO` FB member (`rf : REFERENCE TO LocFB` in base `Mid`; `rf.P := 7` in `D EXTENDS Mid`)
    emitted `RF.set_P(7)` / `RF.get_P()`, g++ "'IEC_REFERENCE_TO<LOCFB>' has no member named 'set_P'". Now
    `inheritedReferenceKind` (`codegen.ts`) walks the EXTENDS chain (in-unit bases, then a library base's
    `libraryFBFieldTypeRefs`), used by `reachesThroughReference` and, for the write, `isPlainInheritedReference`;
    a name the scope declares (a method local `rf`) hides it. Plain inherited reads and writes (`ri := 5`) already
    built and are unchanged. A library base's reference is named upper-case in its fault (`RF`, as item 20's
    library globals). Test `tests/integration/s20-inherited-ref-property-e2e.test.ts` ("1223", unit and library).
  - **Item 47 merged (#332, `b0c0aa8`):** a pointer compared with a REAL, STRING
    or BOOL reached g++ ("no match for 'operator=='") when it came from a call or property (`GetP(ADR(x)) = 1.5`,
    `f.GetP() = 1.5`, `f.PP = 1.5`: the checker typed the operand as its pointee), from `SEL(c, p, p)` or `MUX`,
    from pointer arithmetic (`p * 2 = 1.5`, `p + 1 = r`), or was `THIS = 1.5`. `refuseAddressComparedWithValue`
    (`type-checker.ts`) now asks `isPointerValued`: a FUNCTION or METHOD result type, a member or PROPERTY reached
    through `memberOrPropertyLookup`, `THIS`, and `+ - * / MOD` of a pointer. A SEL/MUX/LIMIT of REALs beside a
    pointer was already refused on development. Test `tests/integration/s20-pointer-compare-calls-e2e.test.ts`.
    Found doing it (predates it): codegen writes `THIS` as `(*this)`, so `THIS <> 0` or `THIS = p` fails g++ too
    (item 58).
  - **Item 58 merged (#348, `2ba17a2`):** `THIS <> 0`, `THIS = p`, `EQ(THIS, p)` and
    every other comparison of a bare `THIS` failed g++ (emitted `(*this)`). `src/semantic/type-checker.ts` now
    rewrites such an operand to `ADR(THIS)` in place (`thisOperandAsAddress`, split from `thisAsAddress`), so it
    builds and is refused like any address operand. Test `tests/integration/s20-this-compare-e2e.test.ts`.
  - **Item 91 merged (#398, `dde0463`):** a user `.stlib`
    declaring a name a bundled (`isBuiltin`) library also declares (a mock `MC_Power`) was silently ignored in a
    plain build (the bundled one loads first and won the symbol table and the shake) and emitted twice in a
    `--test` build (g++ redefinition). **Decided (user, 2026-12-08): yours wins.** `src/library/override-library.ts`
    (applied in `index.ts` after `withYieldedFunctions`) drops the bundled declaration and chunk, with a warning
    per name using the source spelling (`'MC_Power' from library 'motion_mocks' replaces the one in the bundled
    library 'plcopen-softmotion'`). A chunk depending on the dropped one binds to the user's when it is
    compatible (the whole public interface of the replaced declaration, same types/directions, more members fine:
    chunks do not record which members a dependent reads); otherwise the dependency is `blocked`: a program that
    needs the dependent is refused (`'CTU' of the bundled library 'iec-standard-fb', which this program uses, needs
    'R_TRIG' ... output 'Q' is missing`), a test build leaves it out. 33 of the 76 POUs in the builtin libraries
    depend on another bundled POU. Docs `docs/CLI.md` "A library replacing a bundled declaration",
    `docs/TESTING.md`. Tests `tests/library/library-override.test.ts`,
    `tests/integration/s20-library-override-e2e.test.ts`. Whole branch (override + duplicate rule): with no
    clash, output byte-identical to `development` `eacb166` (bundled `.stlib` rebuild, 136 CLI compiles of
    `examples/` + `tests/st-validation/`, two `--compile-lib` archives and a program on one, a default `--test` build).
    **Two non-builtin libraries declaring one name (decided by the user, 2026-12-08):** two user `.stlib`s, or a
    user library and oscat-basic (`A_TRIG`), used to be silently the first-loaded one in a plain build and both in a
    `--test` build (g++ `redefinition of 'class strucpp::A_TRIG'`). With `library_namespaces` off it is now an error
    in every build mode, needed or not (`duplicateLibraryNames` in `override-library.ts`, raised in `runPipeline`):
    `'A_TRIG' is declared by the libraries 'oscat-basic' and 'lib_trig': two libraries cannot declare one name
    unless the feature library_namespaces is on. Rename it in one of them, or load only one`; the CLI adds, for a
    library it loaded from the bundled folder, `'oscat-basic' is added by default from the bundled libraries:
    --no-default-libs leaves all of them out (add back those you need with -L <folder>)` (`withDefaultLibraryNotes`
    in `src/node/cli.ts`; no flag drops oscat-basic alone, and none is to be added: user 2026-12-08; it declares 564 names). With the feature on,
    the need-based rule stays (a program needing both is built since item 92, below), and a `--test` build now
    applies it too: per C++ name in two libraries it keeps the
    chunk the program needs, else the first loaded, and drops the rest with their dependents
    (`libraryClashLosers` in `index.ts`; this also covers the cpp-name clash of item 49 in `--test`). Kept as is
    (user): the OSCAT-vs-builtin `DAY_OF_WEEK` yield, and oscat-basic stays `isBuiltin: false`, so a user library
    never *replaces* an OSCAT name. Default compiles (bundled libs incl. oscat-basic) give no new error or warning.
    Docs `docs/CLI.md` "Two libraries declaring one name". Tests `tests/library/library-duplicate-names.test.ts`,
    `tests/integration/s20-library-duplicate-e2e.test.ts`; two older tests relied on the old silence and now say so:
    `library-runtime-names.test.ts` (a user `TRIM` beside oscat-basic's: that compile leaves oscat-basic out) and
    `s16-library-features.test.ts` (two libraries' constant `N`: the bare-name checks run with the feature on, plus
    the new error without it).
    Left: a manifest keeps names upper-cased, so a library built `--no-source` is named upper-cased in the
    messages; `--compile-lib` does not add the bundled `libs/` (a mock pack needs `-L libs/`); a test file did not
    lower `NS.X` (fixed in item 132), so with namespaces on a test reached only the kept declaration by its bare name.
  - **Item 92 merged (#432, `4be11a7`):** two libraries declaring one
    FUNCTION, FUNCTION_BLOCK or TYPE name, each needed (`LA.FB_X` beside `LB.FB_X`; `LA.F_X(1)` beside `LB.G_B(1)`
    calling LB's own `F_X`), was refused ("a name two libraries declare cannot be qualified" / "they cannot share
    one C++ name"). **Decided (user, 2026-12-08): must build, from `.stlib` or sources.** Design: the manifest's C++
    `namespace` (`--lib-namespace`) is recorded but unused by codegen (all C++ is in `strucpp`), and nested C++
    namespaces hit ADL ambiguity for same-signature FUNCTIONs, so instead the first loaded library's declaration
    keeps its name (a bare `X` is unchanged: still the first `-L` path's, left open) and each other one the program
    needs is renamed `X__NS` (`src/library/clash-renames.ts:305` `renameClashingDeclarations`): manifest names and
    type strings, chunk names and deps, and the C++ tokens `X` (and for a TYPE `IEC_X`, for a subrange `X_MIN`/`X_MAX`,
    never one a library declares itself, `cppNamesOf` :200), also in the chunks of every library depending on it.
    A C++ token after `.`, `->` or `T::` on its line (T not `strucpp` nor renamed) is a member and kept
    (`isMemberPosition` :185), unless `::` follows it (`INST.FB_X::FB_INIT(...)` names the class, codegen.ts:5993), so another library's STRUCT field or a bundled block's `TON.Q` named like `X` is left alone; a library
    whose own or inherited (other-library base) member is named like `X` is refused (`memberNames` :253).
    Triggered by a qualified `NS.X` in the lowering (`library-namespaces.ts:212`; derived archives replace
    `mergedOptions.libraries` at `index.ts:1764`) and by the shake's needed-from-both clashes after analysis
    (`renameNeededClashes`, `index.ts:680`, called at :2155). Renaming after analysis is safe: what it renames is
    never the first library's declaration (the symbol table keeps the first library's symbol of a name, which is what
    the analysis used for a bare name) and the program does not name it qualified (that was renamed in the
    lowering); only library chunks reach it. Diagnostics show `NS.X` as the archive's sources spell it
    (`respellClashRenames` :732, `declaredSpelling` `clash-renames.ts:77`: comments stripped, FUNCTION_BLOCK
    modifiers, a later type of a TYPE block); rename errors never print the new name. A new name some library or
    the sources already declare is refused in the lowering, before analysis (`clashRenameTakenBy` :108,
    `library-namespaces.ts:225`), and left as the old clash error after it. **A library compile (`cppNamesAsDeclared`, set by the library compiler) renames
    nothing** (`index.ts:1752`; its clash error says "the library being compiled needs"): its archive would record the internal names (review finding: an LC using `LA.F` and
    `LB.F` ran LA's body silently); `LB.F` there is refused: "... a library being compiled can use only the first
    library's declaration of a name two libraries declare". Archives with nothing to rename pass through unchanged:
    corpus (165 files x 3 modes) differ=0 against `development` `72f3770`. Still refused: a library needing two libraries'
    declarations of one name. Docs `docs/DIALECTS.md` "Library
    namespaces", `docs/CLI.md`. Tests `tests/library/clash-renames.test.ts` (22: incl. `INST.FB_X::FB_INIT`, a taken new name, the
    library-compile clash wording, spelling forms, byte-identical output without
    a pair, `F` beside `F_MAX`, another library's field `s.F`, `TON.Q` beside a FUNCTION `Q`, an inherited member,
    the library-compile refusal, spelling), `tests/integration/s20-two-library-same-name-e2e.test.ts` (4, g++ run,
    distinct values per library, in-process and `.stlib` files, a user FB `EXTENDS LB.FB_X`, a member's FB_init); three tests that
    expected the refusal now build (`library-duplicate-names.test.ts`, `s20-library-duplicate-e2e.test.ts`,
    `library-namespaces-e2e.test.ts`). A third review found the fixes hold; its e2e found that a program never runs a library block's members' FB_init (`fb-init.ts:503`, predates this; toolkit follow-up item 97). Left: an unqualified `X` declared by two libraries is the first `-L` path's, and now warns
    (item 98, below); a library compile using a non-first library's `X`; a test file still did not lower `NS.X`
    (fixed in item 132); the C++ member test is lexical
    (a member reached without `.`/`->`/`T::` on its line, other than inherited, is not seen).
  - **Item 98 merged (#438, `84da6f9`):** settles item 92's open question.
    **Decided (user, 2026-12-08):** a bare `X` two loaded libraries declare stays the first `-L` library's and
    warns, naming every declaring library: `'F_X' is ambiguous: the libraries 'LA' and 'LB' declare it, and the bare
    name takes the declaration of 'LA', the first loaded. Write LA.F_X or LB.F_X to choose one`.
    `src/semantic/ambiguous-library-names.ts`, called in `runPipeline` just before `lowerLibraryNamespaces` (after
    it `NS.X` is bare and indistinguishable) and in `src/node/cli.ts` for each `--test` file. Names are found
    syntactically (call, variable, type/element type, EXTENDS/IMPLEMENTS, `E#M`/`E.M`, MOCK_FUNCTION; METHOD,
    PROPERTY and ACTION bodies, an `ACTION P.A` outside its POU included: `walkAST` does not enter an ACTION, so
    the module walks `body` itself, `getChildren` unchanged), skipping what the sources declare (and their
    enumeration values, added in the module: `sourceDeclaredNames` also drives the lowering's refusals, left as
    is), a POU's own and inherited VARs, METHODs, PROPERTYs and ACTIONs (a base `NS.FB` looked up in that library
    only), and a METHOD's, GET's or SET's own VARs in that body only; the
    ambiguous set comes from the archives as analysis sees them (`withLibraryOverrides(withYieldedFunctions(..))`,
    computed before any clash rename), without the standard functions' library (its FUNCTIONs overload: OSCAT's
    `ROUND`, `ATAN2`). Once per name per POU (per TEST/SETUP/TEARDOWN of a test file), at the first use: per unit
    would hide every POU after the first. Applies in every mode; with the feature off two non-bundled libraries are
    already item 91's error (no warning added); two bundled ones would warn, but none declare one name today
    (checked: only `ATAN2`/`ROUND` beside the standard functions, and `DAY_OF_WEEK`, yielded). `--strict` keeps it
    a warning: `--strict` is a fixed list of matiec's refusals (CLI.md), not "every warning is an error", and
    libraries are outside it (the other ambiguities, enum members and global lists, were errors already).
    The hint lists only the qualified forms that build (not a global/INTERFACE/`cppName` past the first, nor past
    the first in a library compile). Corpus (165 files x 3 modes, and x1 with `+library_namespaces`): C++,
    errors and warnings identical to `93fca9c`; bundled `libs/` byte-identical. Docs `docs/DIALECTS.md` "Library
    namespaces", `docs/CLI.md`. A type or base name inside a longer span (`ARRAY[..] OF X`, `POINTER TO X`,
    `EXTENDS X`) is placed at the name (`sourceNameLocator`). Tests `tests/semantic/ambiguous-library-names.test.ts`
    (20), `tests/integration/s20-ambiguous-bare-name-e2e.test.ts` (3: two `--compile-lib` archives, warning text,
    a qualified program silent, a `--test` run using the names in a VAR and a TEST body). An independent review
    found ACTION bodies unchecked, false warnings for a source enumeration value and a POU's own ACTION/METHOD
    named like a library POU, and locals pooled across METHODs; a second found GET's VARs hiding names in SET and a
    namespaced base `EXTENDS NS.FB` not found (a false warning on its inherited member); all fixed. Left: the test-file warning is CLI-only
    (`analyzeTestFile` has no archives); the name is spelled as the first library's sources declare it
    (upper-cased for a `--no-source` archive); the walk is syntactic, so a use the semantic pass resolves another
    way is not seen. Found, predates this (also on `93fca9c`; fixed in item 132): a `--test` file did not lower `NS.X` (`lib_a.F_S(1)` there
    is "Undeclared variable 'lib_a'"). Trap: the shared machine's disk filled up (~1350 leftover `/tmp/strucpp-*` dirs of ~47 MB from test
    runs), and g++ in `--test` e2e tests failed with "No space left on device"; check `df -h /` before a g++ run.
  - **Item 90 merged (#392, `38db1c6`; user report 2026-12-07):** MOCK /
    MOCK_VERIFY_CALLED / MOCK_VERIFY_CALL_COUNT on a library FB instance failed g++ (`'class strucpp::TON' has no
    member named '__mocked_'`): a `.stlib` carries each FB as pre-generated C++ chunks (sources optional,
    `--no-source`), compiled without the hooks. A `--test` build now adds them to every library FB chunk it emits
    (`src/backend/library-mock-hooks.ts`, applied in `codegen.ts` `emittedLibraryChunk`), anchored on the lines the
    FB codegen writes: `class NAME ...` closed by `};`, body `void NAME::__body() {` else `NAME::operator()() {`;
    a self-bound copy constructor/assignment copies the mock state. Non-test output unchanged: byte-identical to `21dcb86` for the
    rebuilt bundled `.stlib`s, a `--compile-lib` archive and the 74 CLI compiles that succeed among `examples/`,
    `tests/st-validation/` and the repros (the rest fail identically). An archive from the `21dcb86` compiler mocks fine; a chunk
    not in that layout is emitted as is and a MOCK of it is a test-file error (`TestCodeGenerator.checkMockTarget`).
    Also fixed: the test access rule's mock-path exception dropped a PROGRAM instance's member (`m : Main`,
    `MOCK m.cell.axis.power` refused a library block's internal `power`; `analyzer.ts` `checkTestMemberAccess`).
    Tests `tests/backend/library-mock-hooks.test.ts`, `tests/integration/s20-mock-library-fb-e2e.test.ts`,
    `tests/semantic/fb-member-access.test.ts`. Seen, not fixed: a user library declaring `MC_Power` beside the
    bundled plcopen-softmotion one emits the class twice and fails g++ (predates it).
  - **Item 25 merged (#386, `11f93e1`; re-scoped):** initial values were never
    lost. **Decided (user, 2026-12-07):** a bare name that is a POU's variable and an enumerator keeps its meaning
    (the variable in a statement, the enumerator in an initial value) and now warns, an error under iec-3 /
    `--strict` (`src/semantic/enum-name-clash.ts`). Codegen: in every initial value a variable of that enumeration
    (or an alias) names the enumerator (FUNCTION/METHOD `IEC_TE E2 = E3;` failed g++; `FB() : E1(E2)` read an
    unbuilt member), and so does a bare name at a position of an initial value (declaration or TYPE default) that
    expects an enumeration (or alias) with that value, whatever the other variable's type: the whole value, an
    ARRAY OF E element, a STRUCT field of type E, an operand of SEL/MUX (not the selector)/MAX/MIN/LIMIT giving E
    (`enumeratorInitialNames` in `enum-name-clash.ts`, shared by codegen and the clash warning). `e1 : E := B`
    beside `b : BOOL` had failed g++ in `std-function-forms-e2e`; compared with g++ against development, every
    PROGRAM case and `TYPE ST : S := (f := B)` had regressed, and the FB/FUNCTION/METHOD cases, broken on
    development too, now build. Elsewhere a variable of another type stays the variable,
    also in a PROGRAM (`m : INT := n + 1` beside `TN : (N, K)` gave 1), and so does an ADR/REF operand
    (`PE(&(TE::E2))` failed g++). `TO_DINT(e)` in arithmetic was a cascade of that. Tests
    `tests/semantic/s20-enum-name-clash.test.ts`, `tests/integration/s20-enum-name-clash-e2e.test.ts`; seven older
    test fixtures that clashed by accident rename a variable or value (`array-constant-bounds-e2e`: `a b c` →
    `va vb vc`). Left: see item 79 (two enumerations, library values, globals, inherited members, CASE labels); the
    expected-type rule sees only this compile's TYPEs (a library ARRAY/STRUCT/enumeration keeps the variable).
  - **Item 79 merged (#408, `8f7dcb4`):** item 25's rule now reaches
    a value of two enumerations (an initial value took the variable: `I(E2)`; now the variable's enumeration's
    value), a library enumeration's value, a CONFIGURATION global (VAR_EXTERNAL use; another global's initial
    value, which `--strict` misread as "reads global 'E2', which is no CONSTANT"), and an inherited member (own or
    library base: it was the enumerator in a derived FB's statements, now the member). **Decided (coordinator,
    2026-12-07):** a CASE label of an enumeration selector whose enumeration has the name is the enumerator (any
    variable type) and warns "in a CASE label it means the enumerator" (`E2:` failed g++, `E0..E1:` silently read
    the variable); a file-level VAR_GLOBAL named like an enumerator stays refused ("Symbol 'E2' already defined in
    scope 'global'"), so it cannot clash. Mechanism: `enumNameClashes` (`src/semantic/enum-name-clash.ts`) takes
    `LibraryNames` callbacks; the checker sets `expr.enumType` on enumerator-meaning hits (codegen and
    `global-order.ts` honour it); codegen's bare-name path treats a known inherited member as the variable. At an `enumeratorInitialNames`
    position the enumerator is the expected enumeration's (`a : ARRAY[0..1] OF TF := [E2, E2]` beside `e2 : TE`),
    else the variable's. Tests
    `tests/semantic/s20-enum-clash-scope.test.ts`, `tests/integration/s20-enum-clash-scope-e2e.test.ts`. Corpus
    (165 files × default/strict/iec-3) unchanged against `b9027a9`. Left: a library value is
    spelled in the message as the sources declare the name (`'lk' names both the variable 'lk'…`).
  - **Item 71 merged (#376, `ed11ef7`):** a SEL/MUX/MAX/MIN/LIMIT whose
    ADR operands became integers, compared with an address or pointer, now compares both sides as LWORD
    (`selectsAddressBits` in `markAddressComparison`). Refused (`type-checker.ts`): an FB instance given to a
    non-pointer elementary input of a FUNCTION, FB or METHOD (`refuseInstanceArguments`, hint `ADR(o)` for a
    64-bit input under pointer_to); an ARRAY argument of MAX/MIN/LIMIT/arithmetic/bitwise/shift/math standard
    functions the constraint check missed (`THIS.a1`), SEL/MUX of an ARRAY beside a value or an inline ARRAY of
    other bounds or element (`refuseArrayArguments`); an ARRAY operand of `+ - * / MOD ** AND OR XOR` and unary
    `- + NOT` (`refuseArrayOperand`); named ARRAY types now count as ARRAYs in `uncomparableOperand` (so `an = an2`
    is refused too). Tests `tests/semantic/s20-address-instance-operands.test.ts`,
    `tests/integration/s20-address-instance-operands-e2e.test.ts`. Left: SEL of a named ARRAY type beside an
    ARRAY of other shape (item 75, below).
  - **Item 75 merged (#400, `165f19c`):** SEL/MUX of a named
    ARRAY type or an alias of one (`TYPE A3 : ARRAY[0..2] OF INT`, `TYPE AL : A3`) beside an ARRAY of other
    bounds, dimensions or element (`SEL(c, a3, i5)`, `SEL(c, al, al5)`, `MUX(k, a3, i5, a3)`, `SEL(c, a2d, i3)`)
    passed and failed g++ (`common_type<IEC_ARRAY_1D<...>>`); it is now refused with item 71's "mixes an ARRAY
    with an ARRAY of other bounds or element type" (`namedArrayShape`, used by `refuseArrayArguments`' shape).
    Matching shapes (named/inline, named/named, alias, 2-D, negative bounds) build and select right. A bound
    that is not a literal (`ARRAY[0..N]`) or a pointer element leaves the named type unjudged. MAX/MIN/LIMIT of
    an ARRAY were already refused. Corpus identical to `daa091a` (192 files x 3 modes); selection-matrix
    baseline unchanged. Tests `tests/semantic/s20-sel-named-array.test.ts`,
    `tests/integration/s20-sel-named-array-e2e.test.ts`. Left: element STRING length and pointer target (item
    83, below).
  - **Item 83 merged (#416, `1a368fc`):** SEL/MUX of
    ARRAYs (inline, named, alias, STRUCT member) whose elements differ in STRING/WSTRING length (`SEL(c, as10,
    is20)`, `STRING` beside `STRING(80)`) or in pointer target or levels (`ARRAY OF POINTER TO INT` beside `REF_TO
    INT` or `POINTER TO POINTER TO INT`; named `... TO INT` beside `... TO DINT`; `POINTER TO STRING(10)` beside
    `(20)`) passed and failed g++; now refused with item 71's message. `arrayElementKey` (`type-checker.ts`) keys
    an element by name, reference levels and STRING length (254 when none is written, as codegen emits), used by
    `refuseArrayArguments`' inline shape and `namedArrayShape`, which now judges pointer/reference elements.
    Accepted and built: same length, `STRING` beside `STRING(254)`, `STRING(L)` of a constant 10 beside
    `STRING(10)`, same target. Corpus identical to `ad8685c` (165 files x 3 modes); selection-matrix baseline
    unchanged. Tests `tests/semantic/s20-sel-array-elements.test.ts`,
    `tests/integration/s20-sel-array-elements-e2e.test.ts`. Left: an element alias (`ARRAY OF S10` beside `ARRAY OF STRING(10)`, `MI` beside
    `INT`) is refused by name, which is right today (both fail g++).
  - **Item 59 merged (#354, `8e43b4a`):** a `REFERENCE TO` given to a VAR_IN_OUT
    `REFERENCE TO` was emitted as its target and failed g++. It now aliases the caller's reference (checker flag
    `inOutReference`, codegen `renderAliasedReference`; a CONFIGURATION global's storage unlocked, as item 52);
    POINTER TO/REF_TO and other FB/STRUCT types are refused; library METHOD REFERENCE TO in-outs are now checked.
    Tests `tests/semantic/s20-inout-ref-arg.test.ts`, `tests/integration/s20-inout-ref-arg-e2e.test.ts`.
  - **Item 66 merged (#370, `fee2626`):** a VAR_IN_OUT `POINTER TO T` given a
    `REFERENCE TO T` (or a `T`) only warned and copied the target's value into the pointer. `checkPointerInOut`
    (`type-checker.ts`, beside `checkReferenceInOut`) now refuses, for `POINTER TO`/`REF_TO` in-outs with both types
    known: a `REFERENCE TO`, a variable of a type that is no address-width integer, a pointer to another type not
    derived from T (a REF_TO in-out's reference/pointer arguments stay with `validateReferenceValue`). Library
    METHOD/FUNCTION pointer in-outs get only this check (`pointerInOutOnly`, `onlyStringInOuts`). Corpus
    byte-identical. Tests `tests/semantic/s20-pointer-inout-arg.test.ts`,
    `tests/integration/s20-pointer-inout-arg-e2e.test.ts`. Left: an `LWORD`/`__XWORD` variable, or a `REF_TO T` into
    a `POINTER TO T`, is still copied in/out with the warning; a library FUNCTION/METHOD pointer in-out given a
    `REF_TO` or `LWORD` still emits a direct bind (unchecked, as before); library-declared pointee types are skipped.
  - **Item 65 merged (#366, `54cb8ab`):** `gs.r REF= g` and `gs.arr[i].r REF= g`
    (`gs` a composite CONFIGURATION global, `r` a `REFERENCE TO` member) failed g++ (`iec_bind_shared` of the copy
    `with_lock` returns); `gs.r REF= lv` built and bound that copy, so did nothing. The bind now runs inside gs's
    `with_lock` on the member itself (`compositeRefAssignTarget`, `codegen.ts`); an index reading another global is
    read into `__gri_` before the lock (item 53). Item 67 (reproduced): `gr REF= g` and `lr REF= g` warned "…not
    serialized" although every access through them takes g's lock; a REF= into a plain reference that
    `isLockedSharedReference` covers no longer warns (`addressedOperand`'s `serialized`). Corpus byte-identical.
    Test `tests/integration/s20-shared-field-ref-bind-e2e.test.ts`. Its Left (accesses through `gs.r`/`ls.r` skip
    g's lock, so those REF= warn): item 72.
  - **Item 68 merged (#368, `6148df4`):** a CONFIGURATION
    global given straight to a `REFERENCE TO` input failed g++ (`ref_bind` of the copy `with_lock` returns):
    `f(r := s)`, `f(ri := s.inner)`, `f(ri := s.arr[i])`, scalar `f(rn := gn)`, FUNCTION/METHOD and library FB/METHOD
    inputs, named or positional. `referenceInputArgument` (`codegen.ts`) now emits `iec_shared_ref<R>(storage, *G)`,
    as `lr REF= s` binds; `bindsSharedGlobals` also counts a global argument that may land on a REFERENCE TO input,
    so the callee's accesses take the lock. `f(p := REF(s))` already built. Corpus byte-identical. Test
    `tests/integration/s20-shared-struct-ref-input-e2e.test.ts`. Its Left (`f(rd := g.r.a)`, `lr REF= g.r.a`): item 73.
  - **Item 72 merged (#404, `4afdf28`):** an access through a `REFERENCE TO` member or
    element (`gs.r`, `gs.arr[i].r`, `ls.r`, `gs.ri.a`; not to an FB or INTERFACE) reached the shared global it is
    bound into under its owner's lock (`gs.r := 7`) or none (`x := gs.r`, `ls.r`). In a unit that binds references
    into CONFIGURATION globals (or a library), `sharedMemberReference` (`codegen.ts`) splits the access at the first
    such reference: its binding is read (under gs's lock), then `iec_ref_read`/`iec_ref_store`/`iec_ref_lock` take
    the target's lock (`memberReferenceRead`/`memberReferenceStore`, bits included); an index on the target reading a
    shared global is read first (`sharedIndicesUnderLock`). VAR_IN_OUT, VAR_OUTPUT and `ADR` use the target in place,
    unlocked, as for plain references; `ADR(lr)` of a locked plain reference, which failed g++ (`&(iec_ref_read…)`),
    now builds (`unlockedAccess`). `gs.r REF= g`/`ls.r REF= g` no longer warn "not serialized" (item 65's test now
    expects only `ADR(g)`). Corpus (165 x 3 modes) differ=0; `.stlib`s byte-identical. Tests
    `tests/integration/s20-ref-member-locks-e2e.test.ts` (two tasks under TSan clean; the base compiler on the same
    program without the item-73 lines: 7 races), `tests/backend/s20-ref-member-locks.test.ts`. **Left:** item 85.
  - **Item 73 merged (#404, `4afdf28`):** `f(rd := g.r.a)` (`g.r` a `REFERENCE TO`
    member, given to a `REFERENCE TO` input) failed g++ (`ref_bind` of the copy `with_lock` returns); `lr REF= g.r.a`
    bound with g's lock, not that of the global the target lives in. Both now bind through new runtime
    `iec_ref_member` (`iec_pointer.hpp`): a REFERENCE TO the part of `g.r`'s target, keeping `g.r`'s lock, which is
    known at run time (`lockedMemberBinding`, `codegen.ts`; `referenceInputArgument`, `generateRefAssignStatement`).
    Into a composite global's member (`gs.arr[0].r REF= gt.ri.arr[1]`) the source is bound before gs's lock is
    taken. A part of a plain locked local reference (`f(rd := lr.a)`) now keeps lr's lock too. Same tests as item 72.
  - **Item 85 locks merged (#420, `3072266`):** item 72's
    four gaps (`codegen.ts`). (1) A statement reaching one member reference twice (`gs.r := gs.r + 1`) read its
    binding twice (base, two tasks rebinding `gs.r` between g1 and g2: g1+g2 = 24487 for 20000 increments); now a
    binding read under a lock (composite-global root or inside a target) is read once into `__grb_N`
    (`memberReferencesReadTwice`, `hoistMemberReferences`, `memberReferenceBindings`; conditions via
    `sharedReadsOnce`), keyed by the access path; a prefix whose index calls something is not hoisted. (2) A
    reference inside a target (`gs.ri.r2`, `ls.ri.rs.arr[i]`, and `lr.r2`/`gr.r2` from a locked plain reference)
    was read, written and rebound (`gs.ri.r2 REF= g`) under the first target's lock only: `sharedMemberReference`
    now splits at every reference, any depth (`MemberReferenceSplit.outer`); each binding is read under the lock
    of the global it lives in, and REF= rebinds under that lock. `ADR(ls.ri.r2)` took the wrapper's address and
    corrupted it; now the target. `unlockedAccess`/`lockedMemberBinding` use the parts `memberReferenceRead`
    records (`lockedReadParts`), not a regex, for nested reads. (3) Item 64's callee analysis counts a local,
    input or member whose STRUCT/FB/ARRAY holds a lockable `REFERENCE TO` at any depth, and a VAR_EXTERNAL that
    does, as reaching another lock (`holdsLockedReference`; base: `ga.arr[F(s := h)]` against `gb.arr[…]` hung,
    TSan lock-order-inversion). (4) `THIS.r`/`SUPER.rb` (and `THIS^.`) take the target's lock as `ls.r`.
    Corpus (165 × 3 modes) differ=0; `.stlib`s byte-identical. Tests
    `tests/integration/s20-ref-member-locks-rest-e2e.test.ts` (two tasks under TSan clean, "20000 20000 20000"; the
    base compiler on the same program: 5–10 races, 1 lock-order-inversion, hangs in 2 of 3 runs, g1+g2 16924),
    `tests/backend/s20-ref-member-locks-rest.test.ts`. **Left:** `ADR(gs.r)`, `ADR(gin.r2)`, `ADR(gs.ri.r2)` (root a
    CONFIGURATION global, `renderInOutBound`) give the reference wrapper's address, not its target's
    (pre-existing, also at `b4f7f46`); a call in an index of the prefix (`gs.arr[F()].r` twice) reads each binding
    on its own.
  - **Item 48 merged (#334, `aeab7a6`):** `THIS.rf.P := 4` and `o := THIS.rf.P` with
    `rf : REFERENCE TO LocFB` emitted `this->RF.set_P(4)` (g++ "has no member named 'set_P'"), for an own and an
    inherited reference alike, and `SUPER.rm.P` likewise; `rf.P` without THIS built. The THIS and SUPER paths of
    `detectPropertyWrite` and `generateVariableExpression` now pass a `REFERENCE TO` member to `refTarget`
    (`strucpp::iec_ref(this->RF, "rf", …)`) before the next step. `memberReferenceKind` (`codegen.ts`) walks a block
    and its bases, in-unit or library; item 37's `inheritedReferenceKind` now calls it. Test
    `tests/integration/s20-this-ref-property-e2e.test.ts` (in-unit and library base).
  - **Item 51 merged (#340, `db3798f`):** uses of a `REFERENCE TO` member a base
    declares failed g++ where an own one built: `rf.M(5)` and `rf(i := 21)` ("IEC_REFERENCE_TO<LOCFB> has no member
    'M'"), `tk.Take(t := rf)` to a VAR_IN_OUT ("cannot bind … to an rvalue"), `CONCAT(rstr, 'b')` of a REFERENCE TO
    STRING, and a library base's private `VAR rp` (`rp.P`). Codegen's 17 reads of `currentScopeVarRefKinds` now go
    through `scopeRefKind` (`codegen.ts`), which falls back to `inheritedReferenceKind` for a name the scope does not
    declare; the library field shapes `registerLibraryArchives` records now include a block's `locals`.
    `SUPER^.rf.P` already ran (item 48). Test `tests/integration/s20-inherited-ref-uses-e2e.test.ts` (6 forms, in-unit
    and library base).
  - **Item 38 merged (#312, `b552b7c`):** with `VAR_GLOBAL pf : INT;` and
    `pf : LibFB` in a library base, `pf.P := 3` in a derived FB was refused ("A value of type 'INT' has no member
    'P'"): the checker resolved the global, codegen the base member. Now a FUNCTION_BLOCK scope looks up its bases'
    variables before the parent scope (`symbol-table.ts`: `Scope.setInheritedScope`, `lookupInheritedVariable`,
    `SymbolTables.linkInheritedScopes`, called from `analyzer.ts` after FB registration; a library base gets a
    synthesized scope of its inputs, outputs, inouts and locals). A `VAR PRIVATE` variable is not inherited
    (`Scope.setPrivateNames`, a library member's `access`), so "'priv' is a PRIVATE variable of …" still fires.
    Test `s20-base-member-vs-global-e2e.test.ts`.
  - **Item 18 merged (#294, `9ad6eb5`):** a CONFIGURATION `REFERENCE TO` global used through
    VAR_EXTERNAL applied `.set_P`, `.Q` and `.K =` to the reference inside `with_lock` (g++ "'IEC_REFERENCE_TO<FPT>'
    has no member named 'set_P'"), and `gr(k := 2)` threw "Shared global 'GR' is a function-block instance … not
    yet supported". Now the binding is read under the lock (`GR->read()`) and the bound object is reached through
    `iec_ref` outside it (`codegen.ts`: the external read path, `compositeGlobalStore`, `generateFBInvocation`):
    the lock guards the binding, not the object. Fixed beside it (review; all predated it): `ADR(gr)` gave the
    address of the reference wrapper (`&(GR->value)`; `p^.q` read 0, not 7), `TakeIO(gr)` / `Bump(gr.q)` into a
    VAR_IN_OUT failed g++, and string functions on a `REFERENCE TO STRING` global passed the `GlobalVar` pointer to
    `iec_ref` (`renderInOutBound` and the plain string reference read). Test
    `tests/integration/s20-config-ref-global-e2e.test.ts` (3 cases).
  - **Item 39 merged (#306, `e353954`):** a `REFERENCE TO` global bound to another
    shared CONFIGURATION global (`gr REF= s`) reached `s` without `s`'s lock, and `x := gr.q + gr.a` read the
    binding twice, so a rebind by another task mixed targets. **Decided (user, 2026-12-06, by card):** lock the
    target. Runtime: `IEC_REFERENCE_TO` keeps the bound global's lock under STRUCPP_THREADED (`bind_shared`,
    `with_lock`, copied by `bind(other)`, cleared by `bind(var)`); `iec_bind_shared` (`iec_global.hpp`),
    `iec_ref_lock` / `iec_ref_read` / `iec_ref_store` (`iec_fault.hpp`). Codegen: REF= from a shared global emits
    `iec_bind_shared`; a VAR_EXTERNAL reference not to an FB or INTERFACE is read and written through
    `iec_ref_lock` (`isLockedSharedReference`, `lockedReferenceAccess`, `externalScalarStore`); a simple statement
    that reaches a shared reference twice reads its binding once into `__grb_N` (`generateStatement`,
    `sharedReferencesReadTwice`), and an index of its target that reads a shared global is read before the lock
    (`__gri_N`, `sharedIndicesUnderLock`, innermost first, after the value where C++17 runs the value first, so
    `gr.arr[n] := INCN()` still stores at the changed `n`): `gr.arr[gr2.a]` against `gr2.arr[gr.a]` in another task
    deadlocked. A condition's such index (IF/WHILE/CASE/FOR) is read in a lambda before the lock. An
    FB inside the target (`gr.f(k := 1)`, `ra[1]()`) is reached unlocked, in place; a whole-value store
    (`gr := v`) goes through `iec_ref_store`; a subrange's reference binds as before (`iec_bind_shared` overload). A shared global's lock is now `std::recursive_mutex` (`iec_global.hpp`,
    `iec_force.hpp`, `debug_dispatch.hpp`): `s.arr[s.a] := 1` re-took it inside its own `with_lock` and hung a
    threaded build forever (pre-existing). Test `s20-shared-ref-lock-e2e.test.ts` (two tasks, 20000 runs, under
    ThreadSanitizer where it links: "0 20001"; the old compiler's build hangs).
  - **Item 52 merged (#342, `331f1b0`):** the gaps item 39 left in the
    shared-reference lock (`codegen.ts` unless named). (1) A local, FB-member or FB-input/VAR_IN_OUT `REFERENCE TO`
    bound into a shared global kept the lock but its accesses did not take it: `isLockedSharedReference` now also
    covers them when the unit binds a reference into a CONFIGURATION global (`bindsSharedGlobals`, a REF=/REF()
    naming one; other units are byte-identical: 163 `.st` files of `tests/`+`examples/` diff-clean against
    `development`); `sharedReferenceBinding` gives the reference itself; stores, output captures and copy-outs go
    through `compositeGlobalStore` (`isLockedLocalReferenceStore`); a binding (REF=, REF(), ADR, `ref_bind`, a
    function's VAR_OUTPUT/VAR_IN_OUT, `generateLvalue`) of a member reached through one uses it unlocked, in place
    (`unlockedAccess`), as a plain shared global's in-out is. (2) An IF/ELSIF/WHILE/REPEAT condition, CASE
    selector or FOR bound that reaches a shared reference twice reads its binding once, in a lambda
    (`sharedReadsOnce`). (3) `ri.1 := b` takes
    the target's lock (`bitStore`), `ri.3` reads through `iec_ref_read` (`isBitOfReference`). (4) An initial
    `gr : REFERENCE TO ST := REF(s)` (CONFIGURATION global or program local) binds with the lock: new runtime
    `iec_shared_ref` (`iec_global.hpp`), `sharedRootOf`, `generateInitializerBody`. (5) `ADR(gr.q)`, a VAR_IN_OUT
    argument `gr.a` and `lr REF= gr` read gr's binding under its lock (`renderInOutBound`); the target is then
    reached unlocked, as `ADR(s.q)` / `Bump(s.a)` of a plain shared global are (warned). `gr2 REF= gr` reads gr's
    binding before gr2's lock (`generateRefAssignStatement`). **Decided (user, 2026-12-06):** `gr.a := gr.a + 1`
    stays two locked steps (two tasks can lose an update), as `s.a := s.a + 1`; documented in
    `docs/ARCHITECTURE.md`. Test `s20-shared-ref-lock-gaps-e2e.test.ts` (6 cases; two tasks under ThreadSanitizer:
    "0 0 20001"; `development`'s compiler on the same program: 12 TSan races, a mixed read). **Left:** a library compiled on its own: item 60.
  - **Item 60 merged (#356, `2dc47ae`):** a library FB's local, member, input and
    VAR_IN_OUT `REFERENCE TO`s now always use `iec_ref_lock` (decision "always lock-capable", user, 2026-12-07):
    a library compile (`emitChunkMarkers`) sets `unitBindsSharedGlobals` in `codegen.ts`. An unlocked reference costs
    a null check; non-threaded behaviour is unchanged. The bundled `.stlib`s are byte-identical (none has such a
    reference), so no `formatVersion` bump; an archive built by an older compiler stays unlocked. Test:
    `tests/integration/s20-library-ref-locks-e2e.test.ts` (base: 3 TSan races).
  - **Item 53 merged (#352, `1f78879`):** `s.arr[s2.a]` took S2's lock inside S's;
    two tasks doing it both ways deadlocked (reproduced: hang, TSan lock-order-inversion). An index of a composite
    shared global that reads another composite global or a shared reference is now read into `__gri_` before the
    target's lock (`sharedIndicesUnderLock`, `indexTakesOtherLock`; a condition's in a lambda, composite read in
    `generateVariableExpression`), `src/backend/codegen.ts`. Target-only and scalar-global indices unchanged.
    Test `tests/integration/s20-index-lock-order-e2e.test.ts`. **Left:** a user function index reaching a global
    inside its body (no argument naming it): item 64.
  - **Item 64 merged (#364, `bad5e77`):** `s.arr[F()]`, F a user FUNCTION reading
    `s2` through VAR_EXTERNAL (or through G it calls), took S2's lock inside S's (old compiler, two tasks: TSan
    lock-order-inversion). Such a call is now read before the target's lock, as item 53's direct mention
    (`codegen.ts`: `callGlobals`, `lockCallee`, `calleeGlobals`, `lockPou`, `directCalleeGlobals`, used by
    `indexTakesOtherLock` and, for `gr.arr[F()]`, `readsSharedGlobal`). The callee's VAR_EXTERNALs are collected
    through every unit FUNCTION, block (body, METHODs, properties, ACTIONs, bases and derived blocks) and PROGRAM
    METHOD it calls; a cycle is walked once. Unresolved (INTERFACE call, `a.b.M()`, an inherited member's call, a
    local REFERENCE TO when the unit binds references into CONFIGURATION globals) counts as reaching another
    global (hoisted). A standard or library function or library block counts as none: a library cannot name a
    CONFIGURATION global ("has no matching VAR_GLOBAL") and its own globals are plain objects, never locked. A
    call reaching only the target or scalar globals stays in place. Corpus (165 files x 3 modes) differ=0. Test
    `tests/integration/s20-index-function-locks-e2e.test.ts` (TSan clean). **Left:** the over-approximation
    hoists some calls that take no other lock (an unresolved callee, a whole block counted for one METHOD).
  - **Item 74 merged (#396, `48ca0e0`):** a STRUCT, UNION, FB instance or ARRAY
    given to an input it does not convert to failed g++ unrefused on FUNCTION, FB, METHOD and library FUNCTION
    calls alike (`Fl(x := s)`, `Fc(x := o)`, `Ff(x := s)`, `Fl(x := ai)`, `Fa(x := s)` into an ARRAY input, an
    unrelated FB into an FB input). Refused in every mode, "Cannot assign ST to parameter 'x' of type LWORD"
    (`refuseCompositeArgument` in `checkStrictArguments`, `type-checker.ts`); a scalar into an FB input joins
    `refuseScalarIntoComposite` ("…which takes a FUNCTION_BLOCK"), a STRUCT or instance into an ARRAY input says
    "…which takes an ARRAY". Accepted: a derived FB into a base FB input (builds; the assignment `o2 := o3` is
    refused). An instance into an elementary input is left to item 71 (`refuseInstanceArguments`, merged in #377), so
    the two never report one argument twice. Corpus differ=0. Tests
    `tests/semantic/s20-function-input-types.test.ts`, `tests/integration/s20-function-input-types-e2e.test.ts`.
    **Left:** a chain through a library block, see item 82.
  - **Item 82 merged (#414, `c12493a`):** an FB instance whose
    EXTENDS chain, or the input's type, runs through library blocks was never judged unrelated, so `Fu(x := ud)`
    (`UD EXTENDS LB`, LB a library block, Fu takes a user UB), a library LD into a user input, a library LU into a
    library LB input and a base LB into a derived LD input failed g++ unrefused (FUNCTION, library FUNCTION, FB
    call, METHOD). An archive records a block's base (`extends` in `LibraryFBEntry`) since #109 (`132d607`), the
    commit that also added `properties`, always written; the loader marks such a block `libraryMethodNames`.
    `fbUnrelated` (`type-checker.ts`) now follows the chain through library blocks so marked and refuses in every
    mode, as item 74 does. A derived block into a base input, project or library either side, stays accepted.
    Corpus (165 files x 3 modes) differ=0. Tests `tests/semantic/s20-fb-input-library-base.test.ts`,
    `tests/integration/s20-fb-input-library-base-e2e.test.ts`. **Left:** a chain through a block of an archive
    built before #109 (no `properties`) stays unjudged and still fails g++; so do native-source blocks, whose
    entries list no properties.
  - **Item 54 merged (#346, `6186c14`):** a subrange variable is held as its raw number, so
    `REFERENCE TO SRT` bound a converted temporary (`:= REF(sr)` and a VAR_INPUT did not build). It is now
    `IEC_REFERENCE_TO<IEC_RAW<SRT>>`, which binds the variable itself (`iec_pointer.hpp`; `wrapReferenceChain`'s
    `heldRaw` in `reference-types.ts`, set by `codegen.ts` / `type-codegen.ts`); a store through it is range-checked as
    a direct one is (`subrangeStore`); `bind` of another C++ type is a deleted overload, never a temporary. Test:
    `tests/integration/s20-subrange-ref-e2e.test.ts`. `REF_TO SRT` and aliases: item 61.
  - **Item 61 merged (#358, `1f5fd60`):** `REF_TO SRT` is `IEC_REF_TO<IEC_RAW<SRT>>` and
    `REF()` of a raw variable points at it (`iec_pointer.hpp`, `reference-types.ts`); a REFERENCE TO an alias of a
    subrange binds (`subrangeThroughAliases`, `type-checker.ts`); a library subrange (archive `subrangeLow`, flagged
    `librarySubrange` by `library-loader.ts`) is held raw (`heldAsSubrange`, `codegen.ts` / `type-codegen.ts`).
    A program's store into a library subrange variable: item 69. Test:
    `tests/integration/s20-subrange-ref-rest-e2e.test.ts`.
  - **Item 70 merged (#374, `a3436ba`):** an ARRAY OF REF_TO / REFERENCE
    TO a subrange holds its elements over `IEC_RAW` (`heldAsSubrange` / `isSubrangeType` at the three array-element
    `wrapReferenceChain` sites); `r REF= q^` / `REF(q^)` of a raw subrange pointer skips `iec_pointee_var`
    (`pointeeOfWrapper`). A plain alias of an elementary type (`TYPE MI : INT`, held raw) binds `REFERENCE TO` /
    `REF_TO` MI or its base through the runtime's `iec_var_at` (`heldAsElementaryAlias`, `aliasVarBound`; refusal lifted
    for `REFERABLE_ALIAS_BASES`, `type-utils.ts`); `REF(mi)` failed g++ unrefused before. Test
    `s20-ref-arrays-plain-alias-e2e.test.ts`; corpus differ=0. Left: STRING / enumeration aliases, item 81.
  - **Item 81 merged (#412, `0f77a52`):** a REFERENCE TO /
    REF_TO binds a variable of a STRING / WSTRING alias (`TYPE S10 : STRING(10)`, held as the raw `IECString<N>`)
    through `iec_var_at` (STRING/WSTRING in `REFERABLE_ALIAS_BASES`; `heldAsElementaryAlias` follows a `STRING(n)`
    alias), and one of an enumeration alias (`TYPE TA : TE`, already `IEC_ENUM_Var`) as it is (`markAliasReferenceBinding`,
    `isEnumerationTypeName`). `REF(ta)`, `REF(s10)` and REF= of the enum itself already compiled; `REF(IECString&)` now
    goes through `iec_var_at` (was an unchecked reinterpret), and the string / wstring / enum `iec_var_at` assert
    alignof and standard layout too. Other length / string kind / type stays refused at analysis. Tests
    `s20-ref-string-enum-alias.test.ts`, `-e2e.test.ts` (local, STRUCT, ARRAY, global, library, inputs; g++ run);
    corpus differ=0. `library-string-lengths.test.ts` expected REF= of a library STRING(20) alias into a REFERENCE TO
    STRING(20) refused; it now expects it accepted (both builds agree). Left: unrelated g++ failure
    `CONCAT(ar[i]^, 'k')` with `ar : ARRAY OF REF_TO STRING(n)` (literal cast to `IEC___INLINE_ARRAY_STRING`).
  - **Item 69 merged (#372, `50442b2`):** a program's store into a library
    subrange variable (direct, alias, library FB member, library global, library STRUCT field, array element or
    whole array, through REFERENCE TO / REF_TO) is now `iec_subrange_store` against `::strucpp::<T>_MIN/_MAX`, as a
    local one (`subrangeChecked` / `librarySubrangeOf`, `storeLookup`, `libraryGlobalTypes`, `codegen.ts`). No
    manifest change: every archive with `subrangeLow` ships a header with `_MIN`/`_MAX` (emitted since `04dd74f`,
    `subrangeLow` since `7cee3b5`), so `subrangeLow` gated it (item 80 gates on the header's `_MIN`/`_MAX` too). Bundled `.stlib`s
    byte-identical, corpus differ=0. Tests `tests/integration/s20-library-subrange-store-e2e.test.ts`,
    `tests/backend/s20-library-subrange-store-codegen.test.ts`. **Left:** see item 80.
  - **Item 80 merged (#410, `3f1a75f`):** the three gaps item 69 left. (1) An
    element of a library STRUCT's ARRAY field (`ls.arr[i] := v`, 2-D too) and the whole field (`ls.arr := ai`) are
    checked: `registerLibraryTypes` records ARRAY fields in `libraryStructFieldShapes` with their shape. (2) A
    library subrange whose bound is a literal-only expression (`INT(1 + 1..2 * 5)`) or a named constant past 2^53
    gets no `subrangeLow`, but its header still declares `<T>_MIN`/`_MAX` (always has, `generateSubrangeType`). New
    marker, no format change: the type's own chunk header holds both `constexpr … <cppName>_MIN/_MAX = …;` lines
    (`headerSubrangeBounds`, `codegen.ts`); such a subrange is checked. (3) When the header writes both bounds as
    decimal literals, an integer literal inside them is not checked (`librarySubrangeBounds`), as for a local
    subrange; hex or expression bounds stay a runtime check. An archive with no header bounds stays unchecked.
    Bundled `.stlib`s byte-identical, corpus differ=0. Item 69's tests now strip the header lines too to model an
    old archive. Tests `tests/integration/s20-library-subrange-fields-e2e.test.ts`,
    `tests/backend/s20-library-subrange-fields-codegen.test.ts`. **Left:** see item 87.
  - **Item 87 merged (#426, `fa5f84a`):** a subrange whose low
    bound is a literal expression (`INT(1 + 1..2 * 5)`) started at 0, library and local alike (scalar, ARRAY element,
    STRUCT field, FB member, global, inline `INT(1 + 1..10)`). The library compiler now folds such a bound into
    `subrangeLow` (`untypedIntegerConstant`, else the type's own header `_MIN` when it is decimal arithmetic:
    `headerSubrangeLow`, `library-utils.ts`); a consumer of an archive without `subrangeLow` takes the low from that
    header (`libraryTypeDefaults`, `index.ts`; `librarySubrangeHeaderLows`, `codegen.ts`); a local one folds in
    `applyTypeDefaults` and `scalarTypeInit`, and a bound that does not fold starts a scalar at `::strucpp::<T>_MIN`.
    A store into an element of a library ARRAY TYPE of a subrange (`x : LARR; x[i] := v`, its aliases, a STRUCT
    field of it, whole-array and VAR_INPUT) is checked (`libraryArrayElement`). Bundled `.stlib`s and
    `iec-types.json` byte-identical, corpus differ=0. Tests `tests/integration/s20-library-subrange-init-e2e.test.ts`,
    `tests/backend/s20-library-subrange-init-codegen.test.ts`; item 80's codegen test now drops LSRX's `subrangeLow`
    to model a pre-87 archive. **Left:** CONSTANT bounds past 2^53 and typed-literal bounds are item 89. An in-range
    literal store into an expression-bounded subrange is still a runtime check (no compile-time elision), as before.
  - **Item 97 merged (#436, `bd678e4`):** an
    instance of a library FUNCTION_BLOCK skipped its FB_init work (no-input FB_init setting 7 gave 0;
    `inst : FB_Q(s := 3)` storing `s * 100` gave 0): `FbInitPlan` indexed only the unit's own blocks. A library
    built with `fb_init` now records per block `fbInit: true` / `fbInitMembers: true` and per own global
    `fbInit: true` (optional fields, no format bump, absent elsewhere). `FbInitPlan` takes a
    `LibraryFbInitLookup` (`{ block, type }`: `symbolTableFbInitLookup`, codegen's `libraryFbInitBlocks` /
    `libraryTypeDefinitions`); its stubs (`libraryFbInitBlock`) carry base, FB_init, members flag and what an
    archive leaves out, so `chainFbs` follows unit and library chains and `storedInstance` follows library
    ARRAY TYPEs. Runs: own FB_init, members with init args, bases across libraries, nested library blocks,
    arrays, program and library globals, program-FB members/bases, `--test`. A library's own global
    instances run from a function `__FB_INIT_GLOBALS_<LIB>()` in a chunk of its own (`libraryGlobalsFbInitName`,
    deps on its globals and what their FB_init reads); with `fb_init` on, the program's tree-shake always keeps
    it and `__fb_init_segment2` calls each, libraries in dependency order, before the program's own, so an init
    argument may name a later global and an unnamed global still runs (second review, per-global lambdas dropped). Init args on a
    library FB are checked at analysis, messages use the declared input spelling. Refused like program blocks:
    VAR_TEMP, FUNCTION-local, held in a STRUCT (a library STRUCT too). A global initial value reading a library
    instance before its FB_init: warning, error under `--strict`/iec-3 (program blocks: error, unchanged). An
    archive without the records (or without `methods`/`locals`, i.e. built before #50 `3997211c`) whose block
    may have work is a compile error where an instance needs it ("... cannot run: the library does not record
    ...; rebuild the library with this compiler and the feature fb_init"); a by-value FUNCTION/METHOD VAR_INPUT
    is exempt; an old library's global instance with work is a codegen error where the program emits it
    (named as the manifest stores it, upper-cased: no declared spelling is recorded). A program global
    (top level, CONFIGURATION, RESOURCE) whose creation reads a library global with recorded FB_init (initial
    value, or member/field defaults of its FB/STRUCT type) is an error, as in a program build
    (`creationFbInitReads`, fb-init.ts). ADR/REF= are not reads; a POINTER TO / REFERENCE TO type (root, member,
    array element) creates no instance and is not followed; library-base members hide the global; a library
    block's or TYPE's reads come from its archive (`fbInitReads`, optional, on the FB entry and any type entry:
    STRUCT, alias, ARRAY; written only when non-empty); a STRUCT's EXTENDS base and an alias are followed. Limits:
    an archive built before `fbInitReads` (only earlier commits of
    this unmerged branch) counts as reading nothing, no warning; a library STRUCT is walked both through its
    fields (types, from the manifest) and its recorded reads, which only counts each read once because the
    manifest drops field initial values. Library chunks are
    emitted in dependency order (`inDependencyOrder`, index.ts; stable, load order otherwise): this fixes
    **item 99's third case** (libraries loaded in reverse dependency order, "'FB_D' does not name a type").
    `libraryGlobalsFbInitName` escapes a non-alphanumeric character as `_x<hex>_` (injective). libs/ byte-identical; corpus 165 files ×
    default/strict/iec3/+fb_init: 0 diffs vs `93fca9cc`; 73 targeted test files pass (third review; one run lost
    15 files to a full disk, re-run green). Tests
    `tests/semantic/s20-library-fb-init.test.ts`, `tests/backend/s20-library-fb-init-codegen.test.ts`,
    `tests/integration/s20-library-fb-init-e2e.test.ts` (fixtures `tests/support/library-fb-init.ts`);
    `tests/cli/cli-fb-init.test.ts` and item 92's `s20-two-library-same-name-e2e` (now asserts 300) updated.
    **Left:** with `fb_init` off in the program no FB_init runs, library ones included, with no warning; an
    old archive's ARRAY global of a block is not detected (the global entry names only an inline array type);
    a global's initial value reading a library instance whose FB_init never writes
    what it reads still warns (an error under `--strict`/iec-3; accepted by the coordinator); CONFIGURATION
    globals cannot hold FBs (unchanged).
  - **Item 94 merged (#440, `4881fb4`):** `ARRAY[0..2] OF ARRAY[0..1] OF INT` was a
    parse error. The parser reads `OF ARRAY[..]` (`arrayType`); the builder keeps the element as an `ArrayDefinition`
    (`elementArray` with its written text, element name `__INLINE_ELEMENT` until lowered).
    `lowerInlineArrayElements` (`src/frontend/lower-inline-array-elements.ts`), run on the merged unit before every
    other lowering, hoists each element to `TYPE __INLINE_ELEMENT_<FNV-1a>`, so the array takes the named-inner-array
    path everywhere. Item 98's `ambiguousBareNameWarnings` runs before it, on the unlowered AST, and walks an inline
    element's bounds and type in its own POU (`UseCollector`, `ambiguous-library-names.ts`): one warning per name per
    POU, a POU's own constants hiding a library's. The pass resolves no constant (third review: three reviews each found a place where its own
    scoping disagreed with the compiler's). An element whose bounds and lengths are literals at every depth is one
    TYPE wherever written; one naming anything is one TYPE per declaring POU (and METHOD) and shape, and records that
    scope as `TypeDeclaration.inlineScope`; `resolveArrayBounds` (`src/semantic/array-bounds.ts`) enters exactly that
    POU's scope for it (inheritance, library bases, library and GVL globals, typed literals: the plain declarations'
    resolver). A VAR_EXTERNAL's element is resolved in its POU like any other; the project model matches it to its
    VAR_GLOBAL by the elements' resolved shapes (`sameInlineElementTypes`, fourth review: `[0..N]` vs `[0..3]` was
    refused; the shape holds the whole element TypeReference, fifth review: POINTER/REF_TO/REFERENCE were dropped; a STRING
    with no length is the default length, 254 or string_default_80's 80, sixth review); in-out, input, output and assignment bind two TYPEs of one shape (`sameElementArrays`). A `STRING(M)` length naming a POU constant with no compile-time value (`SIZEOF(INT)`) is an
    error: the TYPE is declared outside the POU (the plain `STRING(M)` is emitted as C++ `M` in the class). A library
    compile mixes its name into the hash (two libraries never declare one name, item 92's check); a program never
    reuses a library's element TYPE (second review: reuse made the program's own `g[0]` an unknown array). Messages
    show the written element (`displayInlineElementTypes`, run in the analyzer and in `respellDiagnostics`; it
    rewrites `__INLINE_ARRAY_`/`__VLA_<n>D_`-wrapped names by prefix; a library's from its archive shape, which overrides a
    spelling the same process compiled from its source); a TYPE written two ways, or two TYPEs one message would
    spell alike (`[0..K]` in two scopes), are shown resolved (`ARRAY[0..2] OF INT`). Gated as an Ed. 3 rule of the built-in iec-3 (like item 93's generic
    inputs, no feature id): accepted with no flag, `--strict` and a profile extending iec-3; iec-3 errors once per
    declaration. Refused in every mode: an element `ARRAY[*]` (a named `TYPE T : ARRAY[*]` element lowers to `IEC_INT`
    and fails g++ on `development`), and an array of arrays declared in a `--test` file VAR block (its type scope
    types hoisted non-enum TYPEs as opaque elementary; item 132 lowered these). Pre-existing named-path bugs fixed on the way (all failed
    g++ before): a STRUCT field `ARRAY OF T` with T declared later was emitted before T (`getTypesInDependencyOrder`);
    `fbs[i][j](…)` emitted `FBS(3)` (`getFBInvocationType`); a whole store of arrays whose element arrays differ is
    an error ("…; the element arrays differ"), and in-out/output binding accepts two element-array TYPEs of one shape
    (two libraries' copies, one C++ type). Corpus 165 files × default/strict/iec3: 0 diffs vs `cd020a1`; libs/
    byte-identical. Tests `tests/frontend/s20-array-of-arrays-parser.test.ts`,
    `tests/semantic/s20-array-of-arrays.test.ts`, `tests/backend/s20-array-of-arrays-codegen.test.ts`,
    `tests/integration/array-of-arrays-e2e.test.ts` (g++: every declaration site, inner-index fault, three
    libraries, POU and library constants kept apart, a program's arrays passed to a library FB's input and in-out
    and assigned to and from a library global, inherited constants with a VAR_EXTERNAL and bindings across scopes).
    Known limit (coordinator decision,
    seventh review): a user or library TYPE named with the compiler's `__INLINE_ARRAY_` prefix is shown as an array
    (`ARRAY OF X`) in a message that also names an array of arrays; a user name cannot be told from a generated one
    after the fact. **Left:** messages
    spell an element's identifiers in upper case (`ARRAY[0..V]`: the lexer sees uppercased source); `x := a[0].foo` on an array element is not
    checked, nor `a[0](1)` (pre-existing, g++ catches both); a two-dimensional outer array of an array element (`ARRAY[0..1, 1..2]
    OF T_E`, named or inline)
    refused the flat initializer and failed g++ with the nested one (fixed by item 106, as are `a[0].foo` and `a[0](1)`).
  - **Item 89 merged (#430, `4328629`):** a subrange bounded by a CONSTANT past
    2^53 (`LINT(BIG..BIG + 10)`, ULINT, LWORD, INT64's minimum) did not build: `resolveArrayBounds` folded a named
    bound only to a safe integer, so `constexpr LINT_t SB_MIN = BIG;` was emitted before `BIG` and called `IECVar`'s
    non-constexpr conversion; STRUCT fields, globals and ARRAY elements started at 0. An inline one naming a local
    VAR CONSTANT past 2^53 got a false error "'LB' is not a constant". A bound with a typed literal
    (`INT(INT#1 + 2..10)`) was not folded: STRUCT field, global and ARRAY element started at 0. Both now fold to
    one literal in `resolveArrayBounds` (`subrange`, `src/semantic/array-bounds.ts:792`), so every context
    downstream (scalar, STRUCT field, global, ARRAY element, FB member, CONFIGURATION global, TYPE default,
    library `subrangeLow` and header) sees it. The value is exact in BigInt (`BoundResolver.exact` /
    `exactConstant`, `:404`/`:459`): a constant outside its own type, a typed literal outside its type or a
    recorded double past 2^53 has no exact value. A named bound past 2^53 whose exact value is missing or outside the
    base type is now one error, "The bounds of a subrange must be integer constants of its base type LINT: this
    bound has no exact value in it" (before: a g++ failure). Untyped-literal bounds (`1 + 1`) keep their text, as
    item 87 left them. Values: `SB_MIN = 9007199254740993`, `SU_MIN = 18446744073709551610ULL`,
    `SN_MIN = (-9223372036854775807LL - 1)`, `STY_MIN = 3` (was `1 + 2`). Item 87's codegen test now expects
    `LBIG B{9007199254740993};` and `STY LT{3};`. Corpus (165 files x 3 modes) differ=0 against `8118abc`; bundled
    `.stlib`s and `iec-types.json` byte-identical. Tests
    `tests/backend/s20-subrange-const-bounds.test.ts`, `tests/integration/s20-subrange-const-bounds-e2e.test.ts`.
  - **Item 56 merged (#314, `95fa9e7`):** test mode reaches more of the project's
    POUs. **Decided (user, 2026-12-06):** a TEST/SETUP/TEARDOWN calls PRIVATE and PROTECTED methods of same-project
    blocks, inherited ones included (`a.Priv()` passed analysis, then g++ "is private within this context": the test
    main is a free function), and names a PROGRAM's members directly, internals included (`MAIN.m`, `MAIN.fa._x`,
    `MAIN.fa.M()`; was "Cannot access members of program 'MAIN' directly"). C++: a test build (`isTestBuild`)
    declares every method public (`generateMethodDeclarations`); other builds are unchanged. `MAIN` is one instance
    for the run, state carried across tests as globals' is (user, 2026-12-06; TESTING.md): the header's
    `__program_MAIN` when a POU reaches MAIN (program_methods), else `__test_program_MAIN` declared in the test main
    (`reachProgramsFromTests`, `test-codegen.ts`); `p : MAIN` is unchanged. Analysis: `checkInstanceAccess` and
    `checkTestMemberAccess` take a program root, a VAR_EXTERNAL of it is refused; the TypeChecker's test-body checks
    (`testBody`) let same-project internals and properties through. A library block's non-public method is refused
    at analysis (`checkTestLibraryMethodCall`). Tests: `tests/semantic/s20-test-private-access.test.ts`,
    `tests/backend/s20-test-private-access-codegen.test.ts`, `tests/integration/s20-test-private-access-e2e.test.ts`.
    The gaps it left are item 57.
  - **Item 57 merged (#350, `0bcef31`):** test-mode gaps left by item 56. **Decided (user,
    2026-12-07):** an archive records a property's visibility as an optional field, no format bump; absent (older
    archive) reads as PUBLIC, older compilers ignore it. `serializeProperty` writes `visibility` only when not PUBLIC
    (bundled `.stlib` byte-identical; corpus differ=0); the loader reads it. `refuseHiddenProperty`
    (`type-checker.ts`) now walks library blocks: production `l.PPriv`/`l.PProt` and a derived block's bare `PPriv`
    are refused as a project block's (they compiled and ran: the archive's accessors are public C++); a test is
    refused a library block's PRIVATE/PROTECTED property, as its methods. New `checkTestMemberPaths` runs the
    unknown-member check on test bodies (`a.zz`, `MAIN.fa.zz`, `arr[1].zz` reached g++); `checkTestMemberAccess`
    (`analyzer.ts`) refuses `p.g`/`p.zz` of `p : MAIN` as `MAIN.g`, and it and `checkTestLibraryMethodCall` step
    through array subscripts (`arr[1].LPriv()` reached g++). Production `l.LPriv()` was already refused at `--check`
    (item 56's note said otherwise). Test-only `MAIN` start-up (item 4): no visible difference: its members' FB_init
    runs in its constructor after the globals' FB_init segments, as the configuration's instance does (measured).
    Left: a test could not name a CONFIGURATION global (item 63).
    Test `tests/integration/s20-test-mode-gaps-e2e.test.ts`.
  - **Item 63 merged (#362, `7d209dd`):** a TEST/SETUP/TEARDOWN names a
    CONFIGURATION or RESOURCE `VAR_GLOBAL` (was "Undeclared variable"). Analysis: `buildTestConfigurationScope`
    (`analyzer.ts`, needs the source AST, which the CLI passes); a test writing any CONSTANT global is refused (g++ error before).
    Codegen: a named one is a VAR_EXTERNAL, through a local `decltype(::strucpp::G)* const G` (`reachConfigurationGlobals`,
    `test-codegen.ts`; `setTestSharedGlobals`, `codegen.ts`). Corpus and test-mode output unchanged. Test
    `tests/integration/s20-test-config-globals-e2e.test.ts` (plain and `-DSTRUCPP_THREADED`).
  - **Item 40 merged with item 39 (#306):** an unbound CONFIGURATION `REFERENCE TO INT` read through
    VAR_EXTERNAL (`x := ri + 1`) faulted "Null reference dereference in REFERENCE TO", naming neither the reference
    nor the line. `iec_ref_read` / `iec_ref_store` now check it first: "Unbound REFERENCE TO ri in P, line 11"
    (`s20-shared-ref-lock-e2e.test.ts`). A plain VAR_GLOBAL reference already named both.
  - **Item 19 merged (#296, `17730ec`):** a library base's `METHOD GR : INT` beside a global
    `gr : REFERENCE TO FPt` refused `v := gr();` in a derived FB ("'gr' is a FUNCTION_BLOCK instance: its call has no
    value"; an in-unit base compiled). The checker's `ownMethod` walked only in-unit bases; `libraryChainMethod`
    (`type-checker.ts`) now finds the METHOD a library base's archive lists (a base listing it by name only stops
    the walk). Codegen already called the method. Beside it (review): `checkMethodCallArgumentNames` now checks a
    library base method's named arguments (`GR(zz := 1)` compiled and dropped `zz`), and a method hides a global of
    its name there, not a local (it skipped the check whenever any variable had the name, in-unit too). Test
    `tests/integration/s20-lib-method-vs-global-e2e.test.ts` (2 cases).
  - **Item 46 merged (#330, `ed17749`):** MIN, MAX and LIMIT of an unsigned operand of 32
    bits or more, or a bit string, beside a signed operand no wider compare unsigned in the C++ (`MAX(ud, d)` with
    `ud := 14`, `d := -5` gave 4294967291; `MAX(w, i)` of WORD and INT gave 65531), wider than the ULINT case first
    recorded. Values unchanged; `checkMixedSignSelection` (`src/semantic/type-checker.ts`) warns on a signed variable
    (an error under --strict) and refuses a negative constant beside ULINT or LWORD (always wrong; beside UDINT it
    gives the right value). A signed operand written before a bit string of its width is compared signed and is left
    alone, as is an `__XWORD` product balanced by its old type (item 34). Test
    `tests/integration/s20-mixed-sign-selection-e2e.test.ts` builds all 152 pairings and requires a diagnostic
    exactly where the value is wrong (66: 60 warnings, 6 errors).
  - **Item 55 merged (#344, `b93d8ba`):** a comparison of UDINT and DINT compared
    unsigned (`ud > d` with `ud := 14`, `d := -5` gave FALSE, no diagnostic). User decisions: "Compare by value and
    warn" (user, 2026-12-06), and later the same day that ULINT/LWORD beside a signed operand also compares by value
    through the runtime helpers, still a warning (error under --strict) (user, 2026-12-06). `checkMixedSignComparison`
    (`src/semantic/type-checker.ts`, beside item 46's check, sharing `mixedSignPair`) marks `=, <>, <, <=, >, >=` of an
    unsigned operand of 32 bits or more beside SINT, INT, DINT, LINT (no wider than it) or a negative constant:
    UDINT/DWORD get `compareAs = "LINT"` (`codegen.ts`: `static_cast<LINT_t>(l) op static_cast<LINT_t>(r)`),
    ULINT/LWORD get `compareByValue` (`strucpp::iec_cmp_gt(static_cast<ULINT_t>(u), static_cast<LINT_t>(s))` and
    siblings). Every case warns, "compared by value", an error under --strict or `inOutErrors`; a negative constant
    beside ULINT/LWORD now gets the value too (my call), so it is a warning, not item 46's error. Constants that fit
    (`ud > 5`), untyped constant expressions (`SHL(1, 40)`) and item 34's `__XWORD` products are left alone. Bit
    strings (my call, item 46's rule "a diagnostic exactly where the value was wrong"): DWORD and LWORD count as UDINT
    and ULINT; BYTE, WORD, USINT and UINT promote to `int` in C++ and were always right, so no warning. GT/GE/EQ/LE/
    LT/NE: the runtime templates (`iec_std_lib.hpp`, `iec_cmp_gt` and siblings) compare a signed and an unsigned
    integer by value; `harmonizeStdFuncArgs` (`codegen.ts`) no longer casts a signed argument to a bit string for them
    (`GT(w, i)` cast INT to WORD, wrong even for BYTE/WORD) and casts a negative constant beside ULINT/LWORD to LINT,
    not to the unsigned type. They warn as the operators (`checkMixedSignCompareCall`). `cpp-compile.test.ts`' pin of
    the old unsigned EQ/LT semantics is flipped. Test `tests/integration/s20-mixed-sign-compare-e2e.test.ts` (5 cases;
    builds 960 operator and function pairings, variables and negative constants, and requires the value from every
    one). Corpus (default, strict, iec-3): differ=0; bundled `.stlib`s byte-identical.
  - **Item 45 merged (#328, `f3a4238`):** `i := MOVE(a)` (an ARRAY into a scalar) and
    `a := MOVE(i)` compiled and failed g++ ("no match for 'operator='"). `checkArrayScalarAssignment`
    (`src/semantic/type-checker.ts`) now sees through the standard MOVE (no symbol, or the bundled standard library's;
    `isStandardMove`), so both are refused as `i := a` is. Errors in every mode. A user FUNCTION MOVE is left alone.
    Test `tests/integration/s20-move-array-scalar-e2e.test.ts`.
  - **Item 41 merged (#320, `674c511`):** a PROPERTY getter calling a library base
    METHOD (`P := GR(k := 4)`) failed g++ "passing 'const D' as 'this' argument discards qualifiers":
    `getterChangesInstance` (`lower-accessor-locals.ts`) followed EXTENDS through in-unit FBs only, so the GET
    stayed a const member. It now follows library bases too (`lowerAccessorLocals`' `libraryBase`, given by
    `index.ts` from the manifests: inputs, outputs, inouts, locals, properties, methods, `extends`). Test
    `s20-getter-lib-method-e2e.test.ts` ("7 11 3", library and one unit).
  - **Item 44 merged (#326, `6701034`):** with a user `FUNCTION GR(z)` and a
    library base block's `METHOD GR(k)`, the derived block's `GR(k := 5)` was checked against the FUNCTION ("missing
    required input: Z") though codegen calls the method. `hasOwnMethod` (`src/semantic/analyzer.ts`) now sees a
    library block's methods, as it saw an in-unit base's. Test `tests/integration/s20-function-vs-base-method-e2e.test.ts`.
  - **Item 20 merged (#298, `9d1d4aa`):** an unbound `REFERENCE TO` of a named global list faulted
    "Unbound REFERENCE TO gr" (it named `GVL_A__GR` when found; the C++ name now matches the ST name unless it
    clashes), and a plain read or write of a namespace-level `REFERENCE TO INT` global (`GVL_A.ri + 1`,
    `GVL_A.ri := 2`) used the wrapper's own conversion, faulting "Null reference dereference in REFERENCE TO" with no
    name or line. `refTarget` (`codegen.ts`) now prefixes the list as written (`GVL_A.gr`), and a plain global
    reference goes through `iec_ref` like a local one (`isPlainGlobalReference`); several such uses failed g++
    before (`could not convert 'RI' from 'IEC_REFERENCE_TO<short int>'`, `LEN(IEC_REFERENCE_TO<IECString<254>>&)`).
    A member the list renames (`GVL_A__RI`, when two lists declare it or a local hides it) is shown by its declared
    name, and `GVL_A.gr.M()` keeps the list (`instance()` in the method-call path passes `globalList`). Test
    `tests/integration/s20-ref-fault-name-e2e.test.ts`. Left: a library global and a global read from a test file
    show the name upper-cased (`LR`, `RJ`: no spelling record there); names show the declared spelling, not the
    use's. The CONFIGURATION VAR_EXTERNAL form is item 40.
  - **Item 21 merged (#300, `a038eb9`):** a REFERENCE TO declaration binds by `REF= x` (was a parse
    error) and by `:= x` of a variable (was refused "only with REF(x)"), both as `:= REF(x)` — user decision
    2026-12-06, by card, after Beckhoff's docs ("REFERENCE TO INT REF= value behaves like REFERENCE TO INT :=
    value"). The parser takes `REF=` in `varDeclaration`; `ast-builder.ts` `bindingInitialValue` rewrites a direct
    REFERENCE TO, `type-checker.ts` `bindReferenceInitializer` a TYPE alias of one and refuses `REF=` elsewhere
    ("REF= binds only a REFERENCE TO; 'P' is not one"); declaration `REF=` needs the feature `ref_assign`. A global's
    `REF(x)` initial value is now checked as a local's (`REF= 5` in a VAR_GLOBAL compiled), a CONFIGURATION's in its
    own scope (a wrong type or undeclared target reached g++). From review: STRUCT fields get the `REF=` refusal and
    gate too, and an enumeration value as the target is refused (it failed g++). Still refused: a struct
    initializer element `(r := x)` and STRUCT field defaults (unchanged). Test
    `tests/integration/s20-ref-decl-init-e2e.test.ts` ("2 12 14 9").
  - **Item 22 merged (#302, `2cec099`):** builds warned "inline variables are only available with
    -std=c++17" (globals, CONFIGURATION globals, shared PROGRAM instances, `__fb_init_segment…` are inline
    variables). The target is now C++17 (decision below): `GENERATED_CXX_STD` (`src/backend/cxx-standard.ts`)
    sets both g++ calls in `cli.ts` and the tests' `CXX_STD`; hard-coded test flags follow, and
    `integer-literal-exact-cpp` drops `-Wno-c++17-extensions`. README, CLI.md, REPL.md, ARCHITECTURE.md and
    CLAUDE.md updated (the vscode-extension already built at c++17; the runtime's CMake too).
    `runtime-signatures.test.ts` builds the runtime headers at `c++14 -pedantic-errors`. Test
    `tests/integration/s20-cpp17-target-e2e.test.ts`: -pedantic at c++17 is clean and runs "23", and at c++14 the
    only diagnostic is "inline variables", which guards the 14-safe rule.
- **S18, S19 and R18's fork prerequisites are complete.** A–H merged (#241–#257); S19
  (#259) closed four follow-ups; R18 (#262) added `--test --json`, `--list-tests [--json]` and test-mode
  internal access. Reviewer rounds are required for every task and their follow-ups (see How work is done
  here). Suites: D 8927, E 8938, F 8973, G 8999, H 9020, S19 9054; R18 full 9061 passed, 1 skipped, and only
  the two box-only g++ failures in Traps. R18 details: JSON version 2 per file (`tests[]` with `name`, `line`,
  `status` passed/failed/faulted, all failures); setup/parse/analysis failures are a JSON diagnostics document
  with exit 2 (text mode stays 1); diagnostics name sources by the caller's path; TEST/SETUP/TEARDOWN read and
  write internal VAR/VAR_TEMP of same-project POUs, while library internals stay refused.
  - **Toolkit:** R18 and R19 are merged as toolkit PRs #71–#74, using `--test --json` and `--list-tests`. The
    toolkit's next release carries them; release only when the user asks. R19 needed no fork change.
  - **Test-codegen fixes (merged 2026-12-05, from `bugfix/r18-test-codegen`):** a SETUP FB instance's
    FB_init now runs in `setup()` (the struct declared the member with no init, so the references stayed
    unbound and the first `Extend()` faulted), and a member path through a file-level global
    (`GVL.machine.IsOn`) now reaches the class scope without symbol tables, so the property emits
    `get_ISON()` instead of `UNIT.ISON`. `generateTestMain` takes `fbInit`, which the CLI fills from the
    run's `fb_init` feature. Tests: two in `tests/backend/test-main-gen.test.ts`. The review's limits are S20
    item 5.
  - Known limits: an FB instance held only in a FUNCTION/METHOD local is not checked (call graph); an exotic `THIS^.r` binding and
    a shared spelling map can misname a fault
    path; the CONFIGURATION global-initial-value branch of the FB_init order check still uses certain-only
    overlap; a prior-store warning can fire when the reader's own wildcard store overwrites the earlier store;
    plain aliases stay non-exact (`p : REF_TO DINT; p := REF(aliasOfInt)` accepted); G7's library-slot message
    spelling is not changed. From S19: a global REF_TO initial value that is a
    FUNCTION/METHOD call is accepted without checking that it returns a reference.

## Traps

Things that cost real time or effort and could catch the next session. One entry each: what happened, what it cost,
what to do instead. Delete an entry once the trap itself is gone.

- **A list of failures "known on Windows" hid a real one (2026-12-24).** Full runs were compared with `development`'s own failures (about 60:
  `\r\n` in a program's output, no sanitizer libraries, slow program starts), so a refusal of valid code from #567 passed every comparison for two
  days. Give each listed failure its cause, and rerun the list with a vitest setup file that patches `child_process`: strip `\r`, drop
  `-fsanitize`. What still fails then is real; on 2026-12-24 that was `subrange-store-fault-e2e` (a variable `HUGE`) and `s20-ref-compare-rest-e2e`, both fixed.
- **A test's cleanup can delete the working tree (2026-12-23).** `afterAll` ran `fs.rmSync(path.dirname(pch), { recursive: true })` after a
  `beforeAll` that had failed, so `pch` was still `""` and the target was `.`; only a Windows lock saved the tree. Delete only the folder
  `mkdtempSync` returned, and only when it is set (`if (dir !== "")`).

- **Feature registry docs table (2026-12-20).** The `docs/DIALECTS.md` Features table is generated from `FEATURES.docs`/`summary` by `npm run build && npm run docs:dialect`; `docs:dialect:check` compares the generated section only. Never run Prettier over the whole `docs/DIALECTS.md`: it rewrites prose emphasis/code spacing (`FUNCTION_BLOCK` -> `FUNCTION*BLOCK`, `1)` -> `1.`). Keep markdown code tokens in `docs` strings: bare `__NAME` in table cells becomes bold `**NAME**`. New default-set S21 feature ids must also be added to the external TwinCAT/CODESYS add-on profiles (they extend `iec-3`, so the default set does not flow into them).
- **An operator/keyword name collides across every pass (item 160, 2026-12-19).** Allowing `Ref` as an ordinary name
  collided with the built-in `REF(...)` operator and TwinCAT `REFERENCE TO`/`REF=` in parser gates, analyzer rewriting
  (user FUNCTION/own METHOD/library bases/aliases/pointers/scalars/FB instances/test files), POU renaming, codegen and
  property accessor constness; the review took many rounds. Treat such a request as cross-cutting: gate by operand shape,
  resolve callable-vs-operator in one prepass before lowerings, and test aliases, inherited library methods, struct
  defaults and test files from the start.
- **A busy machine fails time-limited tests (2026-12-12).** With other programs loading the box, a full run took 98
  minutes and 3 cases of `tests/frontend/s20-case-label-lists.test.ts` took 5.1–5.3 s against their 5 s limit; alone they
  take 0.3–0.8 s, with coverage up to 3 s. `tests/library/codesys-import.test.ts` failed the same way once under a broad
  run (item 124) and passed alone (40/40). Check `uptime` before a full run, and re-run such a file alone, with and
  without the change, before calling it a regression or a flake.
- **g++ e2e tests fail at random with `exited with 2304` on the user's Windows machine** (2026-12-22). The output is right
  and the program differs per run: `runProgramRaw` starts programs through Git Bash's `timeout`, which returned 2304 for
  23 of 120 freshly built hello-world programs. With a `timeout` first on PATH that fails `--version` (Windows'
  `System32/timeout.exe`), `runProgramRaw` starts programs directly and 2304 is gone; do not drop `/usr/bin` from PATH, the g++
  check then skips every e2e test. A new program's first start takes up to 16 s there (about 1 in 12; Defender's cloud check,
  its log shows event 2010 at that moment), so `programTimeout` gives every program at least 60 s on Windows (2026-12-24). Failing on an unchanged head too:
  `bool-logic-of-comparisons-e2e` (1), `s20-ref-fault-name-e2e` (1), `cli-dialect` (1, symlink EPERM),
  and nothing else once started that way (2026-12-22). `line-directives` and the documentation tests failed on files checked out with CRLF:
  `.gitattributes` gives them LF; a checkout from before it needs those files deleted and checked out again.
- **Two test runs in one worktree corrupt each other.** Vitest's globalSetup rewrites `dist/` non-atomically, so an
  overlapping second run reads a half-written build and fails at random (found in S16 batch D, #224). Editing `src/`
  during a run does the same: the rebuild happened at the start, later files see the edit, and the gate result is
  mixed. Run one suite at a time per worktree; use a second worktree for a parallel run; stop a gate before editing.
- **`expressionSteps` returns the expression's own `accessChain` array** (item 115, 2026-12-15). `fromRoot.push(...)`
  added a `^` to the parsed getter body, so the generated getter dereferenced one level too many and g++ failed while
  the semantic tests stayed green. Copy it (`[...expressionSteps(expr)]`) before modifying.
- **A shared disk fills up under parallel gates.** On 2026-12-08 the item 97 targeted run lost 15 g++ files to
  "No space left on device" (73 MB free while another gate ran; 8.6 GB minutes later). Before calling a g++ failure
  real, grep the log for `No space left` and check `df -h /`; re-run only the failed files.
- **`pkill -f vitest` kills every worktree's run.** Stopping a stale suite that way on 2026-12-06 also killed item
  20's coverage gate in another worktree, costing a full rerun. Stop a run by its own task or PID.
- **A long gate gets killed on this box** (SIGTERM at 24–56 min, or the harness when memory is low). Run it in its own
  PID namespace, the memory limit first: `node scripts/memory-cap.mjs unshare --pid --fork --kill-child --mount-proc
  sh -c 'npm run test:coverage -- --minWorkers=1 --maxWorkers=4'` in the background. Without `--kill-child`, stopping `unshare` leaves vitest running, and the next
  run overlaps it (item 104).
- **A merge without a review gets blocked.** Merging #239 straight after opening it was refused by the session's
  safety check; the review then found two blockers. Open the PR, review it (dev-vs-head g++ matrix), fix, recheck,
  then merge.
- **vitest's globalSetup fails to load on the user's Windows machine** (Node 26, CRLF checkout). `npx vitest run` dies in
  `scripts/rebuild-libs.mjs` with "SyntaxError: Invalid or unexpected token": vite-node cannot read a `#!` line that ends
  in CRLF, so a globalSetup must not have one (`memory-cap.mjs` has none). The script itself runs fine under `node`. Run
  it once by hand, then vitest with a `--config` that omits it (the libraries in `libs/` are then current).
- **g++ 15 differs from the g++ the tests were written with** (fixed 2026-12-12; the "two box-only g++ traps" of older
  entries, which were not box-only). It numbers its notes (`candidate 1: '...'`); and in a UTF-8 locale g++ quotes with
  typographic marks, so a test that parses its text sets `LC_ALL=C` (`runtime-signatures.test.ts`). libstdc++ 15 also
  checks `std::array` indexes itself in builds without `-O`: there `-DSTRUCPP_NO_BOUNDS_CHECK` still aborts on a bad
  index unless the build also gets `-D_GLIBCXX_NO_ASSERTIONS`, as `array-index-fault-e2e` now passes.
- **A gate piped to `tail` hides its verdict** (2026-12-16). `... | tail -60` reports the tail process's exit
  status, and the captured output held only the coverage table: a killed or failing run read as `exit 0` with no
  test counts. Redirect the whole run to a log (`> /tmp/gate.log 2>&1`) and read the summary and status there.
- **Never run Prettier on `HANDOFF.md`** (2026-12-16). It reads `_` and `*` in prose as emphasis and rewrote
  `FUNCTION_BLOCK` as `FUNCTION*BLOCK`, escaped underscores and reflowed whole blocks: 74 unrelated lines changed in one
  commit and the next review caught it. `format:check` covers `src/` only; edit HANDOFF by hand, and restore it from the
  last good commit after such a run.
- **Full gates may use more than 2 workers (user ruling, 2026-12-23; it replaces the 2-worker cap of 2026-12-16).** Watch the load:
  `--maxWorkers=4` under `memory-cap.mjs` reached ~260% CPU (that script caps memory only) and the host throttled; a
  reviewer's test run must not overlap a gate.
- **CLI tests run `dist/`** (2026-12-24). A `tsc` or `npm run build` beside them replaces the files they start, and they fail at random. Build first,
  then test; never both at once in one worktree.
- **After a merge the bundled libraries in `libs/` are stale** (2026-12-24). g++ then reports names that do not match, such as `TRIM__L_` against
  `TRIM__L`. Run `npm run build` before looking for a fault in the merge.
- **A cloud run that waits about two hours for a container dies** (2026-12-24) with `Sandbox allocation failed`
  in its log and must be started again.
- **In the TwinCAT set, errors in a block no PROGRAM uses are only warnings** (`unused_declarations`), so a test of a refusal passes no error and looks
  like a missing check. Use the block from the PROGRAM in such a test.
- **Cap vitest with both `--minWorkers=1` and `--maxWorkers=N`.** `--maxWorkers=2` alone runs no tests here
  (`RangeError: options.minThreads and options.maxThreads must not conflict`).

## Decisions in force (user)

- **The default without a dialect flag stays the default feature set (user, 2026-12-24):** it does not move to `iec-3` or `iec-4`; the strict
  rules are `--dialect iec-3`. Roadmap item S8 is dropped.
- **A dialect switch only for a form Ed. 3 does not allow (user, 2026-12-23):** look the form up in the standard before adding one; what it allows
  works in every dialect, even where the compiler refused it.
- **Vendor flavours are add-ons (user, 2026-12-20):** only `iec-3` and the default feature set are built-in
  profiles; TwinCAT, CODESYS and a future Siemens SCL profile ship as external profile data
  (`--dialect-file`/`--dialect-path`/library API), never compiled into the compiler.
  `docs/DIALECTS.md` and `docs/ADDING_A_FLAVOR.md` record this.
- **Gate policy (user, 2026-12-17):** per item run targeted suites + lint/typecheck/format/build before merging;
  run the full `test:coverage` gate once per batch (before starting the next batch or a main merge), not per item.
  More than 2 workers are allowed since 2026-12-23 (`--minWorkers=1 --maxWorkers=N`).
- **Getter-value points-to (2026-12-16):** a getter's returned pointer may point at a constant and there is no
  points-to analysis; item 115 therefore treats it as possibly inside and refuses conservatively (a write, `ADR`, call
  or `REF=` through a property that actually returns an external pointer is refused). Building the points-to analysis is
  a follow-up item, not part of item 115.
- **Errors vs warnings:** an error in default mode only where the code is invalid **and** failed g++ or ran wrong on
  `development`. Otherwise a warning by default and an error under iec-3 / `--strict`. Also user rules: nothing that
  ran right changes value or becomes an error, and every diagnostic has distinct text.
- **S18 U1–U3 (2026-12-02):** a negative untyped ROL/ROR input rotates in the target's width, with a warning (an
  error under iec-3 / --strict); FB_init order is kept, with a warning (an error under --strict) when an FB_init reads a global a
  later instance's FB_init stores; SQRT etc. of an integer converts to LREAL (error under iec-3 / --strict).
- **Comparisons (2026-12-02):** an untyped constant ROL/ROR or shift in a comparison takes the other operand's width
  when it is wider than 16 bits.
- **Evaluation order (2026-12-01):** where `development`'s order was the C++ compiler's choice (`a[FH()] := FG()`,
  `a[g] := FG()`, `b[fb.k] := fb.M()`, `p(q => D[g])`), keep `development`'s value and make the order explicit.
- **Limits kept on purpose (2026-12-02):** the inline
  ARRAY result warning is silenced by the `inline_array_result` feature.
- **Release note owed:** libraries built since #238/#240 carry `cppName`/`returnArray` manifest fields that older
  compilers ignore. Parked: a library METHOD slot mixing a renamed and an unrenamed name (no minimal repro).
- **C++17 target (user, 2026-12-06, by card):** generated code is built and documented as C++17; the runtime headers
  stay C++14-clean (the C/C++ function-block chain). Codegen must use no C++17 feature beyond the inline variable,
  which g++ accepts under `-std=gnu++14` with a warning, while Arduino mbed cores may compile the output at gnu++14.
- **Upstream sync (user, 2026-12-03): cherry-pick only, never a merge** from `Autonomy-Logic/STruCpp`
  `development` (`8221b679`; 62 commits past the divergence, 38 conflicts on a straight merge). Clean picks:
  `511727ca` (CI on development), `833d11c4` + `53df2b32` (SBOM dependency overrides; regenerate the lock),
  `34fc654f` (SBOM pipeline), `53bf7e33` (VSCE publish gate). Two conformance bugs were ported in C (#247), the
  commits conflicting: `LIMIT(MN, IN, MX)` with MN > MX returned MN (`3a2d38fd`, a runtime hunk); a STRING literal
  over 254 was cut in expressions (`LEN`, `CONCAT`, `LEFT` gave 254; `3e0743b3`'s wrapping).
  The rest of upstream 0.8.1's conformance suite passes on our head. Upstream allows reading an FB's internal VARs
  from outside; this fork refuses (feature difference, not a fix).

## How work is done here

**Cloud workers: none are running and no timer is needed** (the user had it stopped on 2026-12-25). Start the timer
(`CronCreate`, every 30 minutes) only when new workers are started. How it worked, for that case:

While workers run, check them at every session start (user, 2026-12-24). Several cloud sessions fix, hunt and review in
parallel, each on its own `claude/*` branch. The branch `cloud-work` holds their list (`WORKERS.tsv`), their jobs and
rules (`WORK.md`) and the check:
`git fetch -q origin cloud-work && git show origin/cloud-work:check-workers.sh | bash`
The account runs about 13 containers at once (measured 2026-12-24). A run beyond that logs `Too many tasks at once` or stays at
`Allocating sandbox`: a run of the worker trigger waits, a scheduled one is tried again about every 6 minutes. Test shards wait in
the same line. So NO-BRANCH mostly means waiting: do not start the job twice. `list_runs` shows `worker_status: running` for a real one.
QUIET (no push for 25 minutes): read the run's log (`RemoteTrigger`, `get_run_log`) and start the job again if it ended. Start a job with `RemoteTrigger` `run` on `trig_01HP8WN3zaBu9AbJZKdWT4dk` and the body
`{"text": "JOB: ..."}`, then add its line to the list. The timer that repeats the check (`CronCreate`, every 30 minutes)
ends with its session: create it again. Limit new workers (user, 2026-12-24: usage runs out faster than
planned): no hunts, reviews or new packages; list new findings, and start a job only when the work cannot go on without it. Nothing
private may go into a job. A worker never merges: its branch is reviewed, tested as a whole and merged from here.

- **No test run without a memory limit (user, 2026-12-13).** vitest puts itself under one before its workers start, here
  and in `vscode-extension/` (`scripts/memory-cap.mjs`, the first globalSetup): half of the host's memory for one run,
  65 % for all runs together; only a root user on a systemd host gets it, CI does not. Never remove or bypass it (`CI=1`,
  another config). Other heavy work goes through it by hand: `node scripts/memory-cap.mjs COMMAND ...` (the build, a
  g++ matrix, mutants). **With `unshare` the limit goes first:** `node scripts/memory-cap.mjs unshare --pid ... npm test`;
  the other way round is refused. A run that loses a process met the limit: look at `df -h /tmp` (files there count) and
  at other runs, then use fewer workers; never raise it. A child lost
  to it that no test checks leaves the run green. Run under `timeout`: a run no longer ends with its terminal
  (`systemctl list-units 'testrun-*'` shows what is left). Scratch copies belong on disk, not in a `/tmp` held in memory.
- Every completed task gets an independent reviewer agent (fresh context, read-only brief) before it is called
  done, and any follow-up work caused by its findings gets its own reviewer as well (user, 2026-12-03). Record the
  result in the PR or the final report.
- One PR per batch, from a `fix/s<N>-<topic>` branch into `development`, squash-merged after a review and a recheck.
  This is how every PR since #223 was made. **Decided (user, 2026-12-03):** the "Autonomy development rules" in
  CLAUDE.md are the upstream author's process (Jira-keyed `feature/`/`bugfix/` branches, MisterFlow, a confirmation
  before each commit/push/PR/merge); they do not apply to work on this fork. CLAUDE.md stays unchanged, close to
  upstream; its build, architecture and code conventions still apply.
- **Full test runs go to Claude's cloud containers, not to GitHub Actions (user, 2026-12-24: workflows cost extra credits).** Push the branch, then start one-off cloud
  sessions (RemoteTrigger `create` with `run_once_at`, environment `Default`, this repo), one per shard: check out the exact commit, `npm ci`, `npm run build`,
  `npx vitest run --shard=N/5`, print the summary and every failure. Read it with `get_run_log`. Merge only when every shard passed on the branch's own commit. Linux has none of the failures
  known on Windows, so any failure there is real; suites about Windows paths, line endings or program starts still run locally. The Agent tool's `isolation: "remote"` ran on the user's machine.
- `development` has no CI. Before opening a PR run `npm run lint`, `npm run format:check`, `npm run typecheck`,
  `npm run build` and `npm run test:coverage`, with g++ installed (a skipped g++ test is not a pass).
- Every behaviour change is checked as a matrix: the `development` head vs the PR head, in default, iec-3 and
  `--strict`, built with g++ and run where the check passes.
- Owed by the user: the manual test of the merged S13–S19 and R18 work (the toolkit's HANDOFF.md tracks which
  parts).
