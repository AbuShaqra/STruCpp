# STruC++ Architecture

STruC++ is an IEC 61131-3 Structured Text to C++17 compiler written in TypeScript. It produces readable, debuggable C++ output with line mapping back to the original ST source.

## Compilation Pipeline

```
ST Source
  |
  v
Conditional pragmas          src/frontend/conditional-pragmas.ts (feature conditional_pragmas;
  | active text, same lines  inactive branches blanked; then IL->ST, src/il/)
  v
Lexer (Chevrotain)          src/frontend/lexer.ts
  | tokens
  v
Parser (Chevrotain LL(3))   src/frontend/parser.ts
  | CST
  v
AST Builder                  src/frontend/ast-builder.ts
  | CompilationUnit
  v
Project Model Builder        src/project-model.ts
  | CONFIGURATION/RESOURCE/TASK validation
  v
Library Loader               src/library/library-loader.ts
  | Symbol registration from .stlib archives
  v
Semantic Analyzer            src/semantic/analyzer.ts
  | Symbol tables, type resolution, validation
  v
Code Generator               src/backend/codegen.ts
  | C++ (.cpp + .hpp) with line maps
  v
Output
```

Each stage produces a well-defined intermediate result. Errors at any stage abort the pipeline and return diagnostics with file/line/column context.

## Module Map

```
src/
  index.ts                   Public API: compile(), parse(), getVersion()
  cli.ts                     CLI with 5 modes (compile, library, test, decompile, import)
  types.ts                   CompileOptions, CompileResult, CompileError, SourceSpan
  merge.ts                   Multi-file compilation (mergeCompilationUnits)
  project-model.ts           CONFIGURATION/RESOURCE/TASK parsing and validation

  frontend/
    lexer.ts                 Chevrotain tokenizer (~50 keywords, literals, operators)
    conditional-pragmas.ts   {IF}/{ELSIF}/{ELSE}/{END_IF}, {define}/{undefine}, line-preserving blanking
    parser.ts                LL(3) grammar with error recovery
    ast.ts                   AST node interfaces (CompilationUnit, POU types, expressions)
    ast-builder.ts           CST-to-AST visitor

  semantic/
    analyzer.ts              Orchestrates symbol table building + type checking
    symbol-table.ts          Scoped symbol tables (global -> POU -> local)
    type-registry.ts         User-defined type registration and validation
    type-checker.ts          Type inference (resolvedType on expressions) + validation
    type-utils.ts            IEC type definitions, compatibility rules, category matching
    std-function-registry.ts Standard function signatures (ABS, SQRT, *_TO_*, etc.)

  backend/
    codegen.ts               Main C++ code generator (expressions, statements, POUs)
    type-codegen.ts          Struct/enum/array type definitions
    codegen-utils.ts         Type mapping helpers (IEC -> C++ types)
    test-main-gen.ts         Test runner main() generation
    test-codegen.ts          Test assertion code generation
    repl-main-gen.ts         Interactive REPL main() generation

  library/
    library-manifest.ts      StlibArchive and LibraryManifest interfaces
    library-compiler.ts      Compile ST sources into .stlib archives
    library-loader.ts        Load, discover, and register library symbols
    library-methods.ts       Method declarations of a library FB, rebuilt from its manifest entry
    library-utils.ts         File discovery, namespace extraction
    builtin-stdlib.ts        C++ runtime standard function manifest
    codesys-import/          CODESYS V2.3 (.lib) and V3 (.library) import

  testing/
    test-model.ts            Test file data model (TestCase, assertions, mocks)
    test-parser.ts           TEST/SETUP/TEARDOWN block parser

  ir/
    ir.ts                    IR node definitions (reserved for future optimization passes)

  runtime/
    include/                 Header-only C++ runtime (IECVar, types, std functions)
    repl/                    REPL line editor (isocline, third-party MIT)
    test/                    C++ test utilities
    tests/                   C++ unit tests for the runtime
```

## Frontend

### Lexer

Chevrotain tokenizer with case-insensitive keywords. All keywords use `LONGER_ALT = Identifier` to prevent keyword/identifier conflicts. Custom pattern matchers handle time literals (`T#1h2m3s`), typed literals (`DINT#42`), nested comment blocks (`(* ... (* ... *) ... *)`), and pragma blocks (`{external ...}` as a token; any other `{...}` is collected in the `pragmas` lexer group, skipped by the parser and reported as a warning).

### Parser

LL(3) Chevrotain parser with error recovery. Grammar covers the full IEC 61131-3 ST syntax plus CODESYS extensions:

- **POUs**: PROGRAM, FUNCTION, FUNCTION_BLOCK, INTERFACE
- **Variables**: VAR, VAR_INPUT, VAR_OUTPUT, VAR_IN_OUT, VAR_EXTERNAL, VAR_GLOBAL (with CONSTANT, RETAIN, AT modifiers)
- **Types**: STRUCT, ENUM, ARRAY (1D/2D/3D), SUBRANGE, TYPE aliases, REF_TO, REFERENCE_TO, POINTER TO
- **Statements**: assignment, IF/ELSIF/ELSE, FOR/WHILE/REPEAT, CASE, EXIT, RETURN, function/method calls, __NEW, __DELETE
- **Expressions**: full operator precedence (arithmetic, comparison, logical, bitwise, shift, power, unary), function calls, method calls, array/field access, REF/DREF, typed literals
- **OOP**: methods, properties (GET/SET), inheritance (EXTENDS), interfaces (IMPLEMENTS), visibility (PUBLIC/PRIVATE/PROTECTED), ABSTRACT/FINAL/OVERRIDE

Ambiguities are resolved with GATE predicates and `IGNORE_AMBIGUITIES: true` on OR alternatives.

### AST

Typed AST with discriminated unions (`kind` field on every node). All expression nodes carry an optional `resolvedType` field populated by the type checker. Every node has a `sourceSpan` for error reporting and line mapping.

The top-level `CompilationUnit` contains arrays of programs, functions, function blocks, interfaces, type declarations, configurations, and global variable blocks.

## Semantic Analysis

Three-pass analysis orchestrated by `SemanticAnalyzer`:

**Pass A: Symbol Table Building** -- Walks all POUs, registers variables/functions/FBs/types into scoped symbol tables. Case-insensitive lookup (IEC convention). Detects duplicate declarations.

**Pass B: Type Resolution** -- Walks all expressions and sets `resolvedType` on each AST node. Infers types from literals (including typed literals like `DINT#42`), variable declarations, operator rules, function return types, and struct/array access chains.

**Pass C: Validation** -- Checks assignment compatibility, condition types (must be BOOL), FOR loop bound types, CASE selector types (ANY_INT, ANY_BIT, or enum), function argument constraints, located variable address formats, and VAR_EXTERNAL references.

Where a phase cannot run on the result of a broken one, it stops: conditional-pragma errors stop the parse; parse, AST-building, lowering and project-model (CONFIGURATION) errors stop the semantic analysis; an undefined type or a refused STRUCT feature stops Pass B, and a Pass B error stops Pass C. The literal checks of Pass C (an integer, typed, LTIME or REAL literal its type cannot hold, a STRING character outside Windows-1252) need no resolved type, so they run in every case and are reported in the same pass as the error that stopped the others.

### Type System

21 elementary types organized into categories (ANY_NUM, ANY_INT, ANY_REAL, ANY_BIT, ANY_STRING, ANY_DATE) used for generic function dispatch. Key compatibility rules:

- Implicit widening: SINT -> INT -> DINT -> LINT
- Narrowing conversions produce warnings, not errors (CODESYS compatibility)
- Untyped numeric literals are polymorphic (assignable to any numeric type)
- Typed literals (`INT#5`, `DINT#42`) resolve to their declared type
- Integer-to-bit implicit conversion when target bits >= source bits
- Reference/pointer assignments skip compatibility checks

Errors abort code generation. Warnings do not.

## Code Generation

Generates two files per compilation: `.hpp` (declarations) and `.cpp` (implementation), both inside a `namespace strucpp { }` block.

### Type Mapping

| IEC Type            | C++ Type                  | Wrapped                |
| ------------------- | ------------------------- | ---------------------- |
| BOOL                | `bool`                    | `IECVar<bool>`         |
| INT                 | `int16_t`                 | `IECVar<int16_t>`      |
| DINT                | `int32_t`                 | `IECVar<int32_t>`      |
| REAL                | `float`                   | `IECVar<float>`        |
| STRING              | `IECString<N>`            | `IECVar<IECString<N>>` |
| ARRAY[1..10] OF INT | `Array1D<int16_t, 1, 10>` | -                      |
| POINTER TO INT      | `IEC_Ptr<int16_t>`        | -                      |
| REF_TO INT          | `IEC_REF_TO<int16_t>`     | -                      |
| User struct         | `struct Name { ... }`     | `IECVar<Name>`         |

All program/function variables are wrapped in `IECVar<T>`. Forcing is held beside them in the runtime's force table (`iec_force.hpp`) and applied at the boundaries of every PROGRAM cycle, so every elementary leaf, struct fields included, can be forced on its own.

### POU Generation

- **Functions**: C++ free functions with INPUT params by value, OUTPUT/IN_OUT by reference
- **Function Blocks**: C++ classes with member variables, `operator()()` method for the FB body, and generated methods/properties. Supports ABSTRACT (pure virtual), FINAL, EXTENDS (inheritance), and IMPLEMENTS (interfaces).
- **Programs**: C++ classes with global instances, connected to CONFIGURATION/RESOURCE/TASK structure

### Line Mapping

The code generator tracks ST source line -> C++ output line correspondence, stored in `lineMap`. This enables debugger integration and meaningful error reporting against the original ST source. Optional `#line` directives and source comments can be emitted for direct C++ debugging. With `#line` directives on, a `#line` naming the generated file (`cppFileName`, default `generated.cpp`, or `headerFileName`) follows each body. It is numbered and named per output after generation: in each per-TU `cppFiles` entry it names that file and counts that file's lines; in the concatenated `cppCode` and in the header it names `cppFileName`/`headerFileName` and counts theirs.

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

`compile()` is a pure function -- no auto-discovery or implicit library loading. All libraries must be explicitly provided via `libraryPaths` or `libraries` options. The CLI auto-adds a bundled `libs/` directory (like gcc system lib paths), which can be disabled with `--no-default-libs`.

The option `threaded: true` tells `compile()` that the generated C++ will be built with `STRUCPP_THREADED`. The compiler cannot see that macro, so it uses the option for the warnings about a shared global reached by reference (a VAR_IN_OUT bound to it, or its REF/ADR/REF_LINK/REF=): they appear when the build is threaded or when a CONFIGURATION runs more than one task, and not for a single-task, unthreaded build.

Under `STRUCPP_THREADED` each CONFIGURATION global has its own recursive lock, taken for every read and write of it. A `REFERENCE TO` bound to a CONFIGURATION global (by `REF=` or an initial `REF()`), whether a global, a local, a function block member or a VAR_IN_OUT, keeps that global's lock, and each access through it takes the lock (`iec_ref_lock`; for a local, member or VAR_IN_OUT reference, in a unit with such a binding, and always in a library compiled on its own). A reference that is a member or element of a structure or of the own instance (`gs.r`, `ls.arr[i].r`, `THIS.r`) is read first, under its owner's lock when the owner is a CONFIGURATION global, then its target is reached under the target's lock, so two locks are never held at once; a reference inside that target (`gs.ri.r2`) is read, written and rebound under the lock of the global it lives in, then its own target under that one's; a part of such a target bound to another reference (`lr REF= gs.r.a`, a `REFERENCE TO` input) keeps the target's lock (`iec_ref_member`); a statement or condition that reaches a global reference, or a member reference whose binding it reads under a lock, twice reads its binding once. Each read and each write is one locked step: a read-modify-write such as `s.a := s.a + 1` or `gr.a := gr.a + 1` reads under the lock, releases it and writes under it again, so two tasks doing it at once can lose an update. A program that needs the update to be atomic serializes it itself, for example by letting a single task write the variable.

### Bundled Libraries

- **iec-standard-fb.stlib**: IEC 61131-3 standard function blocks (TON, TOF, TP, CTU, CTD, CTUD, R_TRIG, F_TRIG, SR, RS) compiled from ST source
- **oscat-basic.stlib**: OSCAT Basic library (373 functions, 164 FBs)

### Library Compilation

`compileStlib()` compiles ST sources into a `.stlib` archive: parse -> codegen -> extract manifest from AST -> bundle C++ output + optional sources. Dependencies are flattened (transitive closure) and their C++ preambles are stripped to avoid duplication when consumers load them separately. Each function block entry lists its methods (`methods`: name, return type, parameters in C++ order with input defaults, visibility), so a consumer binds `inst.M(...)` arguments by name and fills omitted inputs; an archive built before that has no `methods`, and its method calls pass their arguments through as written. It also lists the block's properties (`properties`: name, type, whether it has GET and SET, and its visibility when not PUBLIC; absent reads as PUBLIC), its VAR_TEMP members (`temps`) and its base (`extends`): a consumer reads and writes the properties through `get_X()`/`set_X()`, own and inherited, refuses a write to one without SET, and refuses a member or method the block and its bases do not have. An archive without `properties` keeps the old behaviour: its properties are unreachable and unknown members are left to the C++ compiler. A function's parameters record their shape: `referenceKind` (`reference_to` for a by-reference input; `pointer_to` or `ref_to`), `referenceChain`, and for an inline array `arrayDimensions`, `elementTypeName` and `elementReferenceChain`; the manifest's `parameterShapes: true` marks an archive that records them, and only such an archive gets the address-width check on its functions' value inputs. In such an archive every function's REF_TO inputs get the REF_TO type check (in an older one, only a function with a REFERENCE TO input's), and a POINTER TO or REF_TO output captured into a 64-bit integer keeps its pointer type. An archive without the marker records its functions' POINTER TO and REF_TO parameters by their bare type names; the loader reads their levels back from each function's C++ prototype in its chunk (`IEC_Ptr<`, `IEC_REF_TO<`), and leaves a function as it was when its prototype does not name exactly its manifest parameters. From the same prototypes (a function's, and each method's in its block's class) an archive without `parameterShapes` or `stringLengthsRecorded` also gets its inline array parameters' bounds and element shape (`Array1D<E, s, e>`) and every STRING / WSTRING length (`IECStringVar<n>`, a constant's name, `IEC_STRING` for 254) of a parameter, pointer target or element; all or nothing per function or method, which is then marked `prototypeShapes` in memory and checked as one from a marked archive. A block's STRING / WSTRING in/out lengths are read the same way from its class members (`IEC_INOUT<IECStringVar<n>> NAME;`), all or nothing per block (`prototypeInOuts`). Every STRING / WSTRING length written in a declaration is recorded as `maxLength` (a constant's name when written so; an array element's as `elementMaxLength`): function block members and property types, STRUCT fields, globals, function and method parameters (POINTER TO / REF_TO targets and `ARRAY[*]` elements included); a default length is not, `stringDefaultLength` carries it. An alias of a named or elementary type records `baseType` (and `maxLength`), so `TYPE TS : STRING(20)` reads as a STRING(20) in a consumer, through any chain of the library's aliases. An alias of a single-level POINTER TO records its target as `pointerTarget` (`TYPE PINT : POINTER TO INT`), so a consumer knows it is a pointer. The manifest's `stringLengthsRecorded: true` marks an archive that records every written length, so a STRING recorded without one has the library's default length. An archive without these fields reads them as default lengths, as before.

### CODESYS Import

`importCodesysLibrary()` converts CODESYS V2.3 (.lib, binary) and V3 (.library, ZIP) files into `.stlib` archives. Format detection is automatic. The V2.3 parser extracts POU declarations from the binary format; the V3 parser reads object-file records from the ZIP structure.

## CLI

Five mutually exclusive modes:

```
strucpp input.st -o output.cpp          # Compile ST to C++
strucpp input.st --build                # Compile + build interactive REPL binary
strucpp --compile-lib *.st -o dir       # Compile ST library to .stlib
strucpp --test test.st source.st        # Run ST test suite against source
strucpp --decompile-lib lib.stlib -o dir  # Extract ST sources from .stlib
strucpp --import-lib codesys.lib -o dir   # Convert CODESYS library to .stlib
```

Key flags: `-L <dir>` (library search path), `-D NAME[=VALUE]` (conditional-pragma define; an integer VALUE is also a global constant), `--no-default-libs`, `--cxx-flags`, `--no-source`.

## Testing

The test framework uses a custom syntax parsed by `test-parser.ts`:

```
SETUP
  myTimer : TON;
END_SETUP

TEST "timer reaches preset"
  myTimer(IN := TRUE, PT := T#100ms);
  ADVANCE_TIME T#100ms;
  myTimer(IN := TRUE, PT := T#100ms);
  ASSERT_TRUE(myTimer.Q);
END_TEST
```

The CLI `--test` mode compiles source + test files, generates a C++ test runner, compiles with g++, and executes. Assertions include ASSERT_EQ, ASSERT_NE, ASSERT_TRUE, ASSERT_FALSE, ASSERT_GT, ASSERT_LT. Mock support allows stubbing functions and FB instances per test.

## Error Handling

All errors are `CompileError` objects with `message`, `line`, `column`, `severity` ("error" | "warning" | "info"), and optional `file` context. Parse errors fail fast. Semantic errors abort code generation. Warnings (narrowing conversions, type mismatches in FOR bounds) are collected but allow codegen to proceed.
