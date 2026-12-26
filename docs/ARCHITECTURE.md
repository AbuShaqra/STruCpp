# STruC++ Architecture

STruC++ is an IEC 61131-3 Structured Text to C++17 compiler written in TypeScript. It produces readable, debuggable C++ output with line mapping back to the original ST source. This fork adds dialect profiles, TwinCAT/CODESYS-compatible features, an extended standard library and browser-safe compiler APIs.

## Compilation Pipeline

```
ST Source
  |
  v
Dialect resolution           src/dialect/* (profile, features, keywords, gates)
  |
  v
Conditional pragmas / IL     src/frontend/conditional-pragmas.ts, src/il/
  | active text, same lines
  v
Lexer (Chevrotain)           src/frontend/lexer.ts (KEYWORD_SPECS in src/dialect/keywords.ts)
  | tokens
  v
Parser (Chevrotain LL(3))    src/frontend/parser.ts (recovery enabled)
  | CST
  v
AST Builder                   src/frontend/ast-builder.ts
  | CompilationUnit
  v
Lowering / pre-analysis       arrays of arrays, inline types, library namespaces,
  |                            generic ANY inputs, vendor operators, feature checks
  v
Project Model Builder         src/project-model.ts
  | CONFIGURATION/RESOURCE/TASK validation
  v
Library Loader                src/library/*, src/node/library-loader.ts
  | symbol registration from .stlib archives
  v
Semantic Analyzer             src/semantic/* (symbol tables, type checker, feature rules)
  | diagnostics
  v
Code Generator                src/backend/* (.cpp/.hpp, line maps, test/REPL/debug artifacts)
  |
  v
Output
```

Diagnostics are collected across phases where possible instead of stopping at the first error; see
[Reported in one pass](CLI.md#reported-in-one-pass). Errors still prevent code generation, while warnings allow it.

## Module Map

```
src/
  index.ts                   Public API: compile(), parse(), analysis helpers, library entry points
  node/
    cli.ts                   CLI entry point (compile/check/build/test/library/import/decompile)
    dialect-io.ts            Dialect profile file and folder loading
    index.ts                 Node-only public API (file and library helpers)
    library-loader.ts        Bundled and filesystem .stlib discovery
    library-utils.ts         Node-only library file helpers
    codesys-import.ts        CODESYS library import entry point
    build-utils.ts           Toolchain discovery and build helpers
  dialect.ts                 Dialect facade re-exports
  dialect/
    features.ts              FEATURES registry: feature ids, summaries, docs, constructs
    profiles.ts              Built-in IEC_PROFILE and DEFAULT_PROFILE only
    keywords.ts              KEYWORD_SPECS token metadata (drives lexer and parser)
    gates.ts                 hasFeature(), featureRefusalMessage()
    resolve.ts               Profile validation, inheritance, overrides
    types.ts                 FeatureDef, DialectProfile, ResolvedDialect
  types.ts                   CompileOptions, CompileResult, CompileError, SourceSpan
  merge.ts                   Multi-file compilation (mergeCompilationUnits)
  project-model.ts           CONFIGURATION/RESOURCE/TASK parsing and validation
  ast-utils.ts               AST walking and source position helpers

  frontend/
    lexer.ts                 Chevrotain tokenizer built from KEYWORD_SPECS
    conditional-pragmas.ts   {IF}/{ELSIF}/{ELSE}/{END_IF}, {define}/{undefine}
    parser.ts                LL(3) grammar with error recovery
    ast.ts                   AST node interfaces (CompilationUnit, POU types, expressions)
    ast-builder.ts           CST-to-AST visitor
    lower-inline-array-elements.ts  arrays-of-arrays type hoisting
    lower-inline-types.ts    inline TEST declaration types
    lower-reference-array-aliases.ts
    type-defaults.ts         IEC type default-value rules
    parse-errors.ts          Parser error normalization
    parser-error-message-provider.ts

  semantic/
    analyzer.ts              Orchestrates declaration checks, lowering, validation
    type-checker.ts          Type inference (resolvedType) and type rules
    symbol-table.ts          Scoped symbol tables (global -> POU -> local)
    type-registry.ts         User-defined type registration and validation
    type-utils.ts            IEC type definitions, compatibility, categories
    std-function-registry.ts Standard function signatures and conversion names
    syntax-feature-checks.ts SYNTAX_FEATURE_CHECKS for simple dialect syntax gates
    any-inputs.ts            Generic ANY/ANY_<type> lowering
    array-bounds.ts          Constant array/string bound resolution
    library-namespaces.ts    NS.F() qualified library name lowering
    ambiguous-library-names.ts
    ambiguous-global-members.ts  g.x where several libraries have a global g
    iec3-rules.ts            IEC 61131-3 Ed. 3 profile rules
    union.ts                 UNION analysis helpers
    pointer-flow.ts          Shared pointer/reference dataflow
    struct-extends.ts        STRUCT inheritance checks
    ...                      Feature modules (FB_init, CHAR/WCHAR, enums, properties, etc.)

  backend/
    codegen.ts               Main C++ code generator (expressions, statements, POUs)
    type-codegen.ts          Struct/union/enum/array/string type definitions
    union-codegen.ts         UNION lowering
    codegen-utils.ts         Type mapping helpers (IEC -> C++ types)
    debug-table-gen.ts       Debug table and leaf metadata generation
    shared-references.ts     Per-reference shared-global locks
    member-mangling.ts       C++ member/type collision renaming
    pou-naming.ts            C++ POU naming rules
    struct-init-codegen.ts   Structure/array initializer lowering
    test-main-gen.ts         Test runner main() generation
    test-codegen.ts          Test assertion code generation
    repl-main-gen.ts         Interactive REPL main() generation
    runtime-signatures.ts    Runtime signature checks
    bit-runs.ts              BIT member packing

  library/
    library-manifest.ts      StlibArchive and LibraryManifest interfaces
    library-compiler.ts      Compile ST sources into .stlib archives (single and group)
    library-group.ts         Multi-library group manifest validation and source coverage
    library-group-compiler.ts Shared multi-library group compile and ownership metadata
    library-ownership.ts     Per-library declaration/chunk ownership and diagnostic attribution
    library-shared-declarations.ts Library-scoped C++ names for names several libraries declare
    library-loader.ts        Load, discover and register library symbols
    library-config.ts        library.json / compileStlib configuration
    library-methods.ts       Library FB method declarations
    library-base.ts          Library base-block lookup
    library-chunks.ts        C++ chunk slicing, group partitioning and chunk deps
    override-library.ts      Library declaration replacement rules
    clash-renames.ts         Per-library clash renaming
    native-sources.ts        Native source embedding
    builtin-stdlib.ts        C++ runtime standard function manifest
    codesys-import/          CODESYS V2.3 (.lib) and V3 (.library) import

  testing/
    test-model.ts            Test file data model (TestCase, assertions, mocks)
    test-parser.ts           TEST/SETUP/TEARDOWN block parser

  il/
    il-detector.ts, il-parser.ts, il-to-st.ts, il-transpiler.ts, il-types.ts

  runtime/
    include/                 Header-only C++ runtime (IECVar, types, std functions)
    repl/                    REPL line editor (isocline, third-party MIT)
    test/                    C++ test utilities
    tests/                   C++ unit tests for the runtime
```

## Dialect Profiles

Dialect behaviour is data-driven through `src/dialect/features.ts`. Each entry of `FEATURES` has a
`summary`, docs text, and canonical `constructs` used by refusal messages. `src/dialect/profiles.ts` defines
only the built-in profiles: `iec-3` (no features) and the default compatibility feature set used when no
profile is selected. Vendor profiles are external JSON add-ons loaded with `--dialect-file`,
`--dialect-path`, or the library API; `dialects/twincat3.json` is a repository backup of the TwinCAT 3
profile.

Keyword metadata in `src/dialect/keywords.ts` drives the lexer and parser; contextual keywords and name
gates come from the same table. Semantic code passes `FEATURES.<id>` descriptors to `hasFeature()` or
`featureRefusalMessage()` instead of raw feature-id strings. Simple syntax gates live in
`SYNTAX_FEATURE_CHECKS`.

See [DIALECTS.md](DIALECTS.md), [DIALECT_FEATURES.md](DIALECT_FEATURES.md),
[ADDING_A_FLAVOR.md](ADDING_A_FLAVOR.md) and [DIALECT_CAPABILITY_PLAN.md](DIALECT_CAPABILITY_PLAN.md).

## Frontend

### Lexer

Chevrotain tokenizer with case-insensitive keywords, built from the ordered `KEYWORD_SPECS` table
(`src/dialect/keywords.ts`). Keywords use `LONGER_ALT = Identifier` to prevent keyword/identifier conflicts;
contextual keywords and operator keywords are derived from the same metadata. Custom pattern matchers handle
time literals (`T#1h2m3s`), typed literals (`DINT#42`), nested comment blocks
(`(* ... (* ... *) ... *)`), and pragma blocks (`{external ...}` as a token; other `{...}` are collected in
the `pragmas` lexer group and handled by conditional pragma processing or reported as warnings).

### Parser

LL(3) Chevrotain parser with error recovery. The grammar covers IEC 61131-3 ST plus the features selected by
the active dialect profile:

- **POUs**: PROGRAM, FUNCTION, FUNCTION_BLOCK, INTERFACE, ACTION, methods and properties
- **Variables**: VAR, VAR_INPUT, VAR_OUTPUT, VAR_IN_OUT, VAR_EXTERNAL, VAR_GLOBAL, VAR_TEMP, VAR_INST
  (with CONSTANT, RETAIN, PERSISTENT, AT, visibility modifiers)
- **Types**: STRUCT (including EXTENDS and OVERLAP), UNION, ENUM, ARRAY (1D/2D/3D, nested arrays of arrays,
  `ARRAY[*]` parameters), SUBRANGE, TYPE aliases, REF_TO, REFERENCE TO, POINTER TO, BIT members
- **Statements**: assignment (including `S=`/`R=`), IF/ELSIF/ELSE, FOR (including permissive end-target form),
  WHILE/REPEAT, CASE, EXIT, CONTINUE, RETURN (including conditional RETURN), labels, calls, `__NEW`/`__DELETE`
- **Expressions**: full IEC operator precedence, short-circuit `AND_THEN`/`OR_ELSE`, function/method/FB
  calls, array/field access, call-result selectors, references/pointers, typed literals, EN/ENO
- **OOP**: methods, properties (GET/SET and accessor locals), inheritance (EXTENDS), interfaces
  (IMPLEMENTS), ABSTRACT, FINAL, OVERRIDE, PUBLIC/PRIVATE/PROTECTED/INTERNAL visibility

Ambiguities are resolved with GATE predicates and `IGNORE_AMBIGUITIES: true` on OR alternatives.
Feature-specific syntax is parsed as a superset where practical and gated by the dialect feature checks.

### AST

Typed AST with discriminated unions (`kind` field on every node). Expression nodes carry an optional
`resolvedType` populated by the type checker. Every node has a `sourceSpan` for error reporting and line
mapping. The top-level `CompilationUnit` contains programs, functions, function blocks, interfaces, actions,
type declarations, configurations and global variable blocks.

## Semantic Analysis

Semantic analysis is orchestrated by `SemanticAnalyzer` after lexing/parsing and pre-analysis lowering:

- **Symbol tables** — registers POUs, variables, types and libraries into scoped, case-insensitive tables
  and reports duplicate declarations.
- **Lowering / feature checks** — arrays-of-arrays hoisting, inline type handling, library namespace
  qualification, generic ANY lowering, vendor operators, syntax feature gates and dialect-specific rules.
- **Type resolution and validation** — infers `resolvedType` on expressions from literals, declarations,
  operators, calls and access chains; checks assignment compatibility, conditions, bounds, CASE selectors,
  argument constraints, located variables, VAR_EXTERNAL references, property access, library signatures and
  feature-gated vendor rules.
- **IEC profile rules** — under `--dialect iec-3`, Ed. 3-specific checks and refusals apply; the default
  compatibility profile enables TwinCAT/CODESYS style features according to the active feature set.

Where a phase cannot run after an earlier error, it stops; independent checks still run where possible. Errors
prevent code generation; warnings do not.

### Type System

Elementary types are grouped into IEC categories (`ANY_NUM`, `ANY_INT`, `ANY_REAL`, `ANY_BIT`, `ANY_STRING`,
`ANY_DATE`, and generic `ANY` inputs where enabled). Key rules:

- Implicit widening follows IEC; narrowing produces warnings in the default compatibility mode and is an
  error under `--strict` (and where an IEC profile rule forbids it).
- Untyped numeric literals are polymorphic; typed literals (`INT#5`, `DINT#42`) resolve to their declared type.
- STRING/WSTRING lengths are tracked and checked; default length is 254, or 80 with `string_default_80`.
- Enumerations, CHAR/WCHAR, subranges, references/pointers and generic `ANY` inputs have dedicated feature
  modules and checks.
- Dialect features gate TwinCAT/CODESYS relaxations such as enum/integer operations, CHAR/integer
  comparisons, `REFERENCE TO` write-through properties and library `VAR_IN_OUT` temporaries.

## Code Generation

Generates two files per compilation: `.hpp` (declarations) and `.cpp` (implementation), inside a
`namespace strucpp { }` block. Generated code targets C++17; the runtime headers stay C++14-clean. The
compiler also generates per-file C++ chunks and optional debug tables, test runners and REPL binaries.

### Type Mapping

| IEC Type             | C++ Type                                     | Notes                                  |
| -------------------- | -------------------------------------------- | -------------------------------------- |
| BOOL                 | `bool`                                       | wrapped as `IECVar<bool>`              |
| INT                  | `int16_t`                                    | wrapped as `IECVar<int16_t>`           |
| DINT                 | `int32_t`                                    | wrapped as `IECVar<int32_t>`           |
| REAL                 | `float`                                      | wrapped as `IECVar<float>`             |
| STRING / WSTRING     | `IECStringVar<N>` / `IECWStringVar<N>`       | Windows-1252 / UTF-16 code units       |
| ARRAY[1..10] OF INT  | `Array1D<INT_t, 1, 10>`                      | higher dimensions use 2D/3D or nesting |
| POINTER TO INT       | `IEC_Ptr<INT_t>`                             | address arithmetic in bytes            |
| REF_TO INT           | `IEC_REF_TO<INT_t>`                          | explicit dereference with `^`          |
| REFERENCE TO INT     | `IEC_REFERENCE_TO<INT_t>`                    | implicit dereference                   |
| User STRUCT/UNION    | `struct Name { ... }` / union wrapper        | `STRUCPP_MAY_ALIAS`                    |

Program/function variables are wrapped in IEC wrappers (`IECVar<T>`, `IECStringVar<N>`, enum/array wrappers
as appropriate). Forcing is held beside variables in the runtime's force table (`iec_force.hpp`) and applied at
PROGRAM cycle boundaries, so every elementary leaf can be forced on its own.

### POU Generation

- **Functions**: C++ free functions with INPUT params by value, OUTPUT/IN_OUT by reference, with per-TU code
  where needed.
- **Function Blocks**: C++ classes with member variables, `operator()()` for the FB body, generated
  methods/properties and accessors. Supports ABSTRACT, FINAL, EXTENDS, IMPLEMENTS, visibility and feature-gated
  extensions.
- **Programs**: C++ classes (`Program_<NAME>`) with `run()`, global instances and CONFIGURATION/RESOURCE/TASK
  scheduling metadata.
- **Interfaces**: abstract classes with virtual method/property contracts.
- **Actions**: lowered to parameterless PUBLIC methods on their owner.

### Line Mapping

The code generator tracks ST source line -> C++ output line correspondence in `lineMap` for debugger
integration and diagnostics against the original ST source. In the result of `compile()`, `lineMap` (the
C++ file) and `headerLineMap` (the header) hold the lines of the primary source only; `lineMapsByFile` has both
maps of every source by its file name, the primary one and each of `additionalSources`. With the option
`lineMapping: false`, `lineMap` and `headerLineMap` are empty and `lineMapsByFile` is absent. Optional `#line`
directives can be emitted for direct C++ debugging. With `#line` directives on, a `#line` naming the generated file
(`cppFileName`, default `generated.cpp`, or `headerFileName`) follows each body. It is numbered and named per
output after generation: in each per-TU `cppFiles` entry it names that file and counts that file's lines; in
the concatenated `cppCode` and in the header it names `cppFileName`/`headerFileName` and counts theirs.

## Library System

Libraries use a single-file `.stlib` archive format (JSON):

```json
{
  "formatVersion": 1,
  "manifest": { "name": "...", "functions": [...], "functionBlocks": [...], "types": [...] },
  "headerCode": "// pre-compiled C++ header",
  "cppCode": "// pre-compiled C++ implementation",
  "sources": [{ "fileName": "...", "source": "..." }],
  "dependencies": [],
  "globalConstants": {}
}
```

`compile()` is a pure function -- no auto-discovery or implicit library loading. All libraries must be explicitly
provided via `libraryPaths` or `libraries` options. The CLI auto-adds a bundled `libs/` directory (like gcc
system lib paths), which can be disabled with `--no-default-libs`.

The option `threaded: true` tells `compile()` that the generated C++ will be built with `STRUCPP_THREADED`. The
compiler cannot see that macro, so it uses the option for warnings about a shared global reached by reference (a
VAR_IN_OUT bound to it, or its REF/ADR/REF_LINK/REF=): they appear when the build is threaded or when a
CONFIGURATION runs more than one task, and not for a single-task, unthreaded build.

Under `STRUCPP_THREADED` each CONFIGURATION global has its own recursive lock, taken for every read and write of
it. A `REFERENCE TO` bound to a CONFIGURATION global (by `REF=` or an initial `REF()`), whether a global, a
local, a function block member or a VAR_IN_OUT, keeps that global's lock, and each access through it takes the
lock (`iec_ref_lock`; for a local, member or VAR_IN_OUT reference, in a unit with such a binding, and always in
a library compiled on its own). A reference that is a member or element of a structure or of the own instance
(`gs.r`, `ls.arr[i].r`, `THIS.r`) is read first, under its owner's lock when the owner is a CONFIGURATION
global, then its target is reached under the target's lock, so two locks are never held at once; a reference
inside that target (`gs.ri.r2`) is read, written and rebound under the lock of the global it lives in, then its
own target under that one's; a part of such a target bound to another reference (`lr REF= gs.r.a`, a
`REFERENCE TO` input) keeps the target's lock (`iec_ref_member`); a statement or condition that reaches a global
reference, or a member reference whose binding it reads under a lock, twice reads its binding once. Each read
and each write is one locked step: a read-modify-write such as `s.a := s.a + 1` or `gr.a := gr.a + 1` reads
under the lock, releases it and writes under it again, so two tasks doing it at once can lose an update. A
program that needs the update to be atomic serializes it itself, for example by letting a single task write the
variable.

### Function roles

A signature does not say that `MEMCPY` writes through its first address and only reads its second. The `roles` of a
`library.json` say it for the library's functions, each parameter by its name:

```json
"roles": {
  "VND_COPY": { "role": "memory-copy", "destination": "pTo", "source": "pFrom", "count": "nSize" }
}
```

| Role | Parameters | Writes through |
| --- | --- | --- |
| `memory-copy`, `memory-move` | `destination`, `source`, `count` | `destination` |
| `memory-set` | `destination`, `fill`, `count` | `destination` |
| `memory-compare` | `first`, `second`, `count` | nothing |

A call of such a function gets the checks and warnings of the built-in with that role: an argument that is no
address, a `REAL` count, a copy over a function block instance, `ADR` of a constant that is only read, and what the
call stores into. An unknown role, a missing or unknown key, and a function or input the library does not have stop
the build. `compileStlib` takes the same as its option `roles`, and the archive records them on the function
(`role`). The table is in `src/semantic/memory-roles.ts`, with the roles of the built-ins.

### Bundled Libraries

- **iec-standard-fb.stlib**: IEC 61131-3 standard function blocks (TON, TOF, TP, CTU, CTD, CTUD, R_TRIG,
  F_TRIG, SR, RS) compiled from ST source
- **additional-function-blocks.stlib**: IEC 61131-3 Annex E additional function blocks (RTC, INTEGRAL,
  DERIVATIVE, PID, RAMP, HYSTERESIS)
- **iec-std-functions.stlib**: standard function metadata for editor/library tooling
- **oscat-basic.stlib**: OSCAT Basic 3.35 library (373 functions, 164 FBs)
- **plcopen-softmotion.stlib**: PLCopen motion control blocks (OpenSML/S7RTT engine) with CODESYS SM3
  compatibility types and `MC_*` blocks

### Library Compilation

`compileStlib()` compiles ST sources into a `.stlib` archive: parse -> codegen -> extract manifest from AST ->
bundle C++ output + optional sources. Dependencies are flattened (transitive closure) and their C++ preambles
are stripped to avoid duplication when consumers load them separately. The single-library path is preserved for
`--compile-lib` and CODESYS import (`importCodesysLibraryFromBytes()`, with the Node-only file wrapper
`importCodesysLibraryFromFile()`), and the archive format described below is unchanged.

Multi-library group compilation (`--compile-libs` and the public `compileLibraryGroup` / `compileLibraries` APIs)
compiles all group members together so mutually recursive libraries and sibling ST namespaces resolve in one
pass:

1. `src/library/library-group.ts` validates the strict group manifest (top-level `libraries` array; per-library
   `name`, optional `version`/`namespace`/`stNamespace`, required `files`; defaults (sanitized
   `stNamespace`, leading digit prefixed `_`) and identifier validation, duplicate name, `stNamespace` and
   normalized file-path rejection) and checks that supplied sources cover every manifest file
   exactly once. Source ownership is explicit (`library` + logical `fileName`), never inferred from paths.
2. `src/library/library-group-compiler.ts` (`compileLibraryGroup`) flattens every member's logical files into one
   shared `compile()` call with `CompileOptions.libraryGroup` carrying membership and source ownership, plus
   dialect/strict/defines/external archives/`emitChunkMarkers`/`cppNamesAsDeclared`. `src/library/library-ownership.ts`
   tags every top-level declaration (functions, FBs, interfaces, types, globals, programs, configurations, actions,
   hoisted inline elements/enums/subranges, reference-array aliases, input-default `__DEF_*` functions) and every
   emitted chunk candidate with its owning library, refuses duplicate top-level exports within one library and
   attributes group diagnostics with `CompileError.library` / `LibraryCompileError.library`.
   `src/library/library-shared-declarations.ts` plans a library-scoped emitted name (`NAME__<STNS>`) for every
   FUNCTION, FUNCTION_BLOCK, TYPE, INTERFACE or global name more than one member library declares (cross-library
   PROGRAM and CONFIGURATION duplicates stay refused; a same-library global beside a TYPE/FB keeps its distinct
   global name), rewrites each declaration and its own bare references (top-level ACTION bodies keep their owner's
   member, inherited and library-base shadows), lets namespace lowering map sibling `NS.NAME` to the target's emitted
   name by reference context (type vs value/function), and qualifies shared `REFERENCE TO ARRAY` aliases and shared
   constants in consumer bounds by their `cppName` while bare names stay first-loaded. Ownership is refreshed centrally
   after codegen and propagated into the compile result; any unowned declaration or emitted chunk is a hard
   diagnostic. Sibling `stNamespace` resolution uses the parsed member declarations and rejects sibling/external or
   sibling/sibling namespace collisions, and inline-array hoisting keys by owning library.
3. Per-library global FB_init chunks (`__FB_INIT_GLOBALS_<LIB>`) and all other chunks are emitted once and
   partitioned by `buildGroupChunks` in `src/library/library-chunks.ts`: every chunk belongs to exactly one archive,
   group-member chunk dependency edges resolve to the owning archive name, and case-insensitive emitted chunk key
   collisions (including `PROGRAM` vs `FUNCTION_BLOCK Program_*` and synthesized vs user globals FB_init) are
   refused with both libraries named.
4. `src/library/library-compiler.ts` (`compileLibraries`) recompiles with `ownCppNames` when names collide with
   the runtime, then builds one manifest per library in manifest order through shared `buildLibraryManifest` (own
   functions/FBs/interfaces/types/reference-array aliases/globals/docs/categories/`sourceFiles`, `headers: []`,
   matching `cppName`s — a declaration sharing its ST name with another member keeps that ST `name` and records its
   library-scoped emitted name as `cppName` — `fbInit` only on its own globals) and one archive per library with its
   own `sources`
   (`noSource` honored; native group sources refused), `globalConstants`, `pragmaDefines`, `stringDefaultLength`
   and `formatVersion`. Each archive's `dependencies` are derived from its chunks' cross-library edges: only
   actually referenced group members and loaded external archives, cycles kept, unused group members and unused `-L`
   archives omitted, sorted case-insensitively by name with versions from the group manifest or external archive;
   an edge naming an unknown library is a hard diagnostic. On any error `compileLibraries` returns no archives.
5. The CLI `--compile-libs <manifest.json> [-o <dir>]` mode validates the manifest, resolves files relative to the
   manifest folder, loads external archives only from explicit `-L` paths and writes `<out-dir>/<name>.stlib` for
   every archive only after the whole group compiles successfully. Group diagnostics are prefixed with
   `[<library>] `; single-library `--compile-lib` output and diagnostics are unchanged. See [CLI.md](CLI.md).

The single-library and group archive manifests share the same per-entry metadata. Each function block
entry lists its methods (`methods`: name, return type, parameters in C++ order with input defaults,
visibility), so a consumer
binds `inst.M(...)` arguments by name and fills omitted inputs; an archive built before that has no `methods`,
and its method calls pass their arguments through as written. It also lists the block's properties
(`properties`: name, type, whether it has GET and SET, and its visibility when not PUBLIC; absent reads as
PUBLIC), its VAR_TEMP members (`temps`) and its base (`extends`): a consumer reads and writes the properties
through `get_X()`/`set_X()`, own and inherited, refuses a write to one without SET, and refuses a member or
method the block and its bases do not have. An archive without `properties` keeps the old behaviour: its
properties are unreachable and unknown members are left to the C++ compiler. A function's parameters record
their shape: `referenceKind` (`reference_to` for a by-reference input; `pointer_to` or `ref_to`),
`referenceChain`, and for an inline array `arrayDimensions`, `elementTypeName` and `elementReferenceChain`; the
manifest's `parameterShapes: true` marks an archive that records them, and only such an archive gets the
address-width check on its functions' value inputs. In such an archive every function's REF_TO inputs get the
REF_TO type check (in an older one, only a function with a REFERENCE TO input's), and a POINTER TO or REF_TO
output captured into a 64-bit integer keeps its pointer type. An archive without the marker records its
functions' POINTER TO and REF_TO parameters by their bare type names; the loader reads their levels back from
each function's C++ prototype in its chunk (`IEC_Ptr<`, `IEC_REF_TO<`), and leaves a function as it was when its
prototype does not name exactly its manifest parameters. From the same prototypes (a function's, and each
method's in its block's class) an archive without `parameterShapes` or `stringLengthsRecorded` also gets its
inline array parameters' bounds and element shape (`Array1D<E, s, e>`) and every STRING / WSTRING length
(`IECStringVar<n>`, a constant's name, `IEC_STRING` for 254) of a parameter, pointer target or element; all or
nothing per function or method, which is then marked `prototypeShapes` in memory and checked as one from a
marked archive. A block's STRING / WSTRING in/out lengths are read the same way from its class members
(`IEC_INOUT<IECStringVar<n>> NAME;`), all or nothing per block (`prototypeInOuts`). Every STRING / WSTRING
length written in a declaration is recorded as `maxLength` (a constant's name when written so; an array
element's as `elementMaxLength`): function block members and property types, STRUCT fields, globals, function
and method parameters (POINTER TO / REF_TO targets and `ARRAY[*]` elements included); a default length is not,
`stringDefaultLength` carries it. An alias of a named or elementary type records `baseType` (and `maxLength`), so
`TYPE TS : STRING(20)` reads as a STRING(20) in a consumer, through any chain of the library's aliases. An alias
of a single-level POINTER TO records its target as `pointerTarget` (`TYPE PINT : POINTER TO INT`), so a consumer
knows it is a pointer. The manifest's `stringLengthsRecorded: true` marks an archive that records every written
length, so a STRING recorded without one has the library's default length. An archive without these fields reads
them as default lengths, as before.

### CODESYS Import

`importCodesysLibraryFromBytes()` (with the Node-only file wrapper `importCodesysLibraryFromFile()`)
converts CODESYS V2.3 (.lib, binary) and V3 (.library, ZIP) files into `.stlib` archives. Format detection
is automatic. The V2.3 parser extracts POU declarations from the binary format; the V3 parser reads
object-file records from the ZIP structure.

Integer `VAR_GLOBAL CONSTANT` blocks imported from a CODESYS library are promoted to the archive's
`globalConstants` map rather than emitted as ST sources. `compile()` registers those values as compile-time
constants for array/string bounds and constant expressions; library values act as defaults and caller `-D` /
`globalConstants` overrides take priority. `compileStlib()` records the map, `library.json` can override it,
and `scripts/rebuild-libs.mjs` merges imported values with those overrides. Embedding the constants in the
extracted ST sources instead is still not implemented.

## CLI

The CLI (`src/node/cli.ts`) supports these modes:

```
strucpp input.st -o output.cpp           # Compile ST to C++
strucpp --check main.st --json           # Parse/analyse only (JSON diagnostics)
strucpp input.st --build                 # Compile + build interactive REPL binary
strucpp --compile-lib *.st -o dir        # Compile ST library to .stlib
strucpp --compile-libs libs.json -o dir  # Compile a group of libraries to .stlib
strucpp --test test.st source.st         # Run ST test suite against source
strucpp --decompile-lib lib.stlib -o dir # Extract ST sources from .stlib
strucpp --import-lib codesys.lib -o dir  # Convert CODESYS library to .stlib
```

Key flags include `-L <dir>` (library search path), `-D NAME[=VALUE]` (conditional-pragma define; an integer
VALUE is also a global constant), `--pragma-define`, `--file-define`, `--no-default-libs`, `--cxx-flags`,
`--no-source`, `--strict`, `--json`, `--list-tests`, `--build`, `--compile-libs`, `--dialect`,
`--dialect-file`, `--dialect-path`, `--feature`, `--print-dialect` and `--global-list`. See [CLI.md](CLI.md)
for the full reference.

## Testing

The test framework uses a custom syntax parsed by `src/testing/test-parser.ts`:

```
SETUP
  myTimer : TON;
END_SETUP

TEST "timer reaches preset"
  myTimer(IN := TRUE, PT := T#100ms);
  ADVANCE_TIME(T#100ms);
  myTimer(IN := TRUE, PT := T#100ms);
  ASSERT_TRUE(myTimer.Q);
END_TEST
```

The CLI `--test` mode compiles source + test files, generates a C++ test runner, compiles with g++, and
executes. Assertions include `ASSERT_EQ`, `ASSERT_NEQ`, `ASSERT_TRUE`, `ASSERT_FALSE`, `ASSERT_GT`, `ASSERT_LT`,
`ASSERT_GE`, `ASSERT_LE` and `ASSERT_NEAR`; mocks can stub functions and FB instances per test. `--test --json`
and `--list-tests --json` provide machine-readable results, and test bodies may access internal members of
same-project POUs. See [TESTING.md](TESTING.md) and [CLI.md](CLI.md).

## Error Handling

All errors are `CompileError` objects with `message`, `line`, `column`, `severity` (`error` | `warning` |
`info`), and optional `file` context. The parser recovers where possible, and analyses report every error a
phase can find in one pass (see [Reported in one pass](CLI.md#reported-in-one-pass)). Lexer/parse errors prevent
code generation; semantic errors prevent code generation; warnings (for example default-mode narrowing or type
conversions) are collected but allow code generation to proceed. Run-time faults in generated code name the POU,
line and task; see [RUNTIME.md](RUNTIME.md).
