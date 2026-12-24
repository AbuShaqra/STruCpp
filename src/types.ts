// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Type Definitions
 *
 * Core type definitions used throughout the compiler.
 */

/**
 * Compilation options for the STruC++ compiler.
 */
export interface CompileOptions {
  /** Mark empty bodies and the set-up of tasks by comments in the C++; the code is the same. */
  debug: boolean;

  /**
   * Strict mode (default false): reject code that strict IEC compilers (matiec)
   * reject, with the error at the ST line. See docs/CLI.md for the list.
   */
  strict?: boolean;

  /**
   * Dialect to compile under: a profile id (built-in `iec-3`, a `dialectFiles`
   * profile or `<dir>/<id>.json` in `dialectPath`) or a profile object.
   * Unset: the default feature set. See docs/DIALECTS.md.
   */
  dialect?: string | import("./dialect.js").DialectProfile;

  /** Dialect profile files to load (one file and no `dialect` selects it). Needs `dialectIO`. */
  dialectFiles?: string[];

  /** Folders whose `*.json` dialect profiles are all loaded. Needs `dialectIO`. */
  dialectPath?: string[];

  /** Feature overrides applied after the dialect: `+id`, `-id` or `id`. */
  features?: string[];

  /** File access for `dialectFiles`/`dialectPath` (`nodeDialectIO` from `strucpp/node`). */
  dialectIO?: import("./dialect.js").DialectIO;

  /**
   * Names for `defined()` / `hasvalue()` in conditional pragmas (feature
   * `conditional_pragmas`): name → value, `''` for a bare name. Names compare
   * case-insensitively. Separate from `globalConstants`. Ignored when the
   * feature is off; a key that is not an identifier throws a TypeError.
   */
  pragmaDefines?: Record<string, string>;

  /** Fill `lineMap`, `headerLineMap` and `lineMapsByFile` of the result; false leaves them empty (default true). */
  lineMapping: boolean;

  /** Has no effect: the generated C++ is the same at each level. Kept for compatibility. */
  optimizationLevel: 0 | 1 | 2;

  /** Has no effect: compile() writes no file. Kept for compatibility. */
  outputDir?: string;

  /** Include #line directives in generated C++ */
  lineDirectives?: boolean;

  /** Absolute path of the primary source used in #line directives (for debugger
   *  file resolution). Falls back to fileName when not set. The code of
   *  `additionalSources` names their own `fileName`. */
  lineDirectiveFileName?: string;

  /** Has no effect: no ST source is written into the C++. Kept for compatibility. */
  sourceComments?: boolean;

  /** Header filename to use in #include directive (default: "generated.hpp") */
  headerFileName?: string;

  /** Implementation filename the concatenated `cppCode` is written to. With
   *  `lineDirectives`, the `#line` that follows each generated body in
   *  `cppCode` names it, so the code after a body maps back to the generated
   *  file (default: "generated.cpp"). Each `cppFiles` entry names its own
   *  `name` instead, numbered within that file. */
  cppFileName?: string;

  /** Extra `#include "..."` lines emitted in every per-POU translation
   *  unit (after the shared `headerFileName` include). The editor sets
   *  this to `["c_blocks.h"]` when the project has C/C++ blocks so that
   *  POU bodies which call into user-defined `<NAME>_VARS` structs and
   *  `<name>_setup` / `<name>_loop` extern functions resolve. Empty by
   *  default; harmless when unset. */
  pouIncludes?: string[];

  /** Primary source file name for error reporting (default: "main.st") */
  fileName?: string;

  /** Global variable list name of the primary source's top-level VAR_GLOBAL
   *  blocks (feature named_global_lists). Default: the stem of `fileName`. */
  globalListName?: string;

  /** Additional ST source files to compile together. `globalListName` names
   *  the file's global variable list (default: the stem of `fileName`). */
  additionalSources?: Array<{
    source: string;
    fileName: string;
    globalListName?: string;
    /**
     * Conditional-pragma defines of this file only, on top of `pragmaDefines`
     * (feature conditional_pragmas): seen by `defined()` and `hasvalue()`, not
     * by `project_defined()`. Never a global constant.
     */
    pragmaDefines?: Record<string, string>;
  }>;

  /**
   * Conditional-pragma defines of the primary source file only, as
   * `additionalSources[].pragmaDefines` are for the others.
   */
  filePragmaDefines?: Record<string, string>;

  /**
   * Pre-loaded .stlib library archives.  The compiler used to also
   * accept a `libraryPaths: string[]` option for fs-based discovery;
   * that option is removed — callers running on Node load archives
   * themselves via `strucpp/node`'s `discoverStlibs(dir)` (or
   * `loadStlibFromFile(path)`) and pass them through here.  Browser
   * consumers fetch archive bytes and parse with
   * `loadStlibFromBuffer` / `loadStlibFromString`.
   */
  libraries?: import("./library/library-manifest.js").StlibArchive[];

  /** Skip source inclusion when compiling libraries (closed-source) */
  noSource?: boolean;

  /** Whether this is a test build (adds mock infrastructure to generated code) */
  isTestBuild?: boolean;

  /**
   * Names used from outside the sources, as by a test file: declarations they
   * reach count as used (feature `unused_declarations`). A test build without
   * them treats every declaration as used.
   */
  usedNames?: readonly string[];

  /**
   * The parsed test files of a test build. A library declaration one of them
   * names past another of its name (`LB.F`) is compiled in under a name of its
   * own, as where the sources write it. They are not changed.
   */
  testFiles?: readonly import("./frontend/ast.js").TestFile[];

  /**
   * The generated C++ is built with STRUCPP_THREADED (each task on its own
   * thread). The warnings about a shared global reached by reference then
   * apply even to a single-task CONFIGURATION. The CLI sets it for `--build`
   * and `--test` when `--cxx-flags` defines STRUCPP_THREADED.
   */
  threaded?: boolean;

  /** Global constants injected as constexpr into the C++ header preamble (before namespace).
   *  Useful for library-wide sizing parameters like STRING_LENGTH, LIST_LENGTH. */
  globalConstants?: Record<string, number>;

  /**
   * MD5 string embedded in the debug map + exposed to the target via
   * FC 0x45. Caller computes over (program.st, strucpp version, any other
   * state that should invalidate the editor's cached layout). If unset,
   * the debug map's md5 field is left empty.
   */
  md5?: string;

  /**
   * Wrap each top-level emitted declaration with
   * `//@chunk:begin/end:<kind>:<NAME>` markers in both header and cpp
   * output. The library compiler enables this so it can slice emitted
   * code into per-symbol chunks for function-level tree-shaking.
   * Production compiles leave it off and see no output change.
   */
  emitChunkMarkers?: boolean;

  /** With emitChunkMarkers (a library compile): the library's name. */
  libraryName?: string;

  /** With `libraryName`: the ST namespace its sources may qualify its own names by. */
  libraryStNamespace?: string;

  /**
   * Keep each POU's declared name in the C++ even when it collides with a
   * runtime function (normally emitted as `NAME_`). The library compiler sets
   * it: an archive's chunks and manifest are keyed by the declared names. It
   * also keeps a library's declaration from being renamed beside another
   * library's of its name (clash-renames.ts): that is refused instead.
   */
  cppNamesAsDeclared?: boolean;

  /**
   * The C++ names of this unit's own POUs and types that do not keep their
   * name, by upper-cased name, in place of the rule for user code. The library
   * compiler sets it to emit the declarations its manifest records a `cppName` for.
   */
  ownCppNames?: Readonly<Record<string, string>>;

  /** Multi-library group membership and explicit logical-file ownership. */
  libraryGroup?: import("./library/library-group.js").LibraryGroupCompileMetadata;
}

/**
 * Severity level for compiler messages.
 */
export type Severity = "error" | "warning" | "info";

/**
 * A compiler error or warning message.
 */
export interface CompileError {
  /** The error message */
  message: string;

  /** Line number in the source file (1-indexed) */
  line: number;

  /** Column number in the source file (1-indexed) */
  column: number;

  /** End line number (1-indexed). Falls back to line if not set. */
  endLine?: number;

  /** The column after the last one (1-indexed). Falls back to column + 1 if not set. */
  endColumn?: number;

  /** Severity of the message */
  severity: Severity;

  /** Optional source file path */
  file?: string;

  /** Owning library of a multi-library group diagnostic. */
  library?: string;

  /** Optional error code */
  code?: string;

  /** Optional suggestion for fixing the error */
  suggestion?: string;

  // ===========================================================================
  // POU-relative location (populated post-parse when the error sits inside a
  // POU strucpp parsed). Programmatic consumers like the OpenPLC Editor use
  // these to surface errors in the right tab and at a line number that
  // matches what the user sees.  Standalone CLI use ignores them — the
  // existing `line`/`column`/`file` fields are unchanged.
  // ===========================================================================

  /** Containing POU name (uppercased per IEC) when known. */
  pouName?: string;

  /** Containing POU kind. */
  pouKind?: "PROGRAM" | "FUNCTION" | "FUNCTION_BLOCK";

  /** The METHOD, ACTION or PROPERTY of the POU that holds the error (uppercased). */
  memberName?: string;

  /** Kind of `memberName`; an accessor of a PROPERTY is its GET or SET. */
  memberKind?: "METHOD" | "ACTION" | "GET" | "SET";

  /**
   * Which structural section of the POU the error sits in, or of its member
   * when `memberName` is set:
   *   - 'var-block': inside any VAR…END_VAR block
   *   - 'body': in the executable body
   *   - 'interface': in the POU header / between sections (rare)
   */
  section?: "var-block" | "body" | "interface";

  /**
   * 1-indexed line within the body of the POU, or of its member when
   * `memberName` is set (only set when section === 'body').  The body starts
   * behind the header and the VAR blocks at its first line that is not blank,
   * be it a comment, a directive, an IL instruction or a statement, so this
   * matches the OpenPLC Editor's Monaco body view.  For 'var-block'
   * the editor uses `line` directly because the var block is at the top of
   * the per-POU file and lines align.
   */
  bodyLine?: number;

  /**
   * Variable name when the diagnostic is anchored to a specific declaration
   * (e.g. an initial-value type mismatch).  Lets editors highlight the
   * exact row in a variables-table view rather than guessing from a line
   * number.
   */
  variableName?: string;
}

/**
 * Line mapping entry from ST to C++.
 */
export interface LineMapEntry {
  /** First C++ line for this ST line */
  cppStartLine: number;

  /** Last C++ line for this ST line */
  cppEndLine: number;
}

/** The line maps of one ST source. */
export interface SourceLineMaps {
  /** ST line to C++ implementation lines */
  lineMap: Map<number, LineMapEntry>;

  /** ST line to C++ header lines */
  headerLineMap: Map<number, LineMapEntry>;
}

/**
 * Per-translation-unit emit produced by the codegen.
 *
 * The codegen splits implementation across one TU per POU plus a
 * shared `configuration.cpp` for library preambles, located-var
 * definitions, and configuration runtime glue. Per-POU TUs let the
 * runtime build with `make -j$(nproc)` and ccache can reuse .o files
 * for POUs whose preprocessed source didn't change. The header
 * (`generated.hpp`) is shared — declaration-only edits invalidate
 * everything as usual.
 */
export interface CppFile {
  /** Basename only — caller writes it next to generated.hpp. */
  name: string;
  /** Full file content including the standard preamble + namespace. */
  content: string;
}

/**
 * Result of a compilation.
 */
export interface CompileResult {
  /** Whether compilation was successful */
  success: boolean;

  /**
   * Generated C++ implementation files, one per POU plus one shared
   * `configuration.cpp`. The runtime's Makefile picks them up via
   * `wildcard $(GENERATED_DIR)/*.cpp`, so emitting more files just
   * results in more parallel compile work — no list to keep in sync.
   */
  cppFiles: CppFile[];

  /**
   * Concatenated implementation source — derived from `cppFiles`.
   * Kept for legacy callers (CLI single-file output, library compiler,
   * REPL preview, tests) that want one blob; new consumers should use
   * `cppFiles` and write each file independently.
   */
  cppCode: string;

  /** Generated C++ header code */
  headerCode: string;

  /**
   * With emitChunkMarkers (a library compile): each FUNCTION's and METHOD's
   * effects beyond its parameters, by upper-case name (`F`, `FB.M`), and each
   * accessor's (`FB.P#GET`, `FB.P#SET`).
   */
  pouEffects?: Map<
    string,
    { reads: boolean; writes: boolean; instance: boolean }
  >;

  /**
   * With emitChunkMarkers and feature fb_init (a library compile): the
   * FUNCTION_BLOCKs with start-up work (see CodeGenResult.fbInitBlocks).
   */
  fbInitBlocks?: Map<
    string,
    { method: boolean; members: boolean; struct?: boolean; reads?: string[] }
  >;

  /**
   * With emitChunkMarkers and feature fb_init (a library compile): the global
   * instances with FB_init work that the code of each FUNCTION (key `()`) and
   * FUNCTION_BLOCK (CODE_KEYS) reads, by upper-case name.
   */
  fbInitCodeReads?: Map<string, Record<string, string[]>>;

  /** With emitChunkMarkers and feature fb_init: the globals whose FB_init the library runs (libraryGlobalsFbInitName). */
  fbInitGlobals?: Set<string>;

  /** With emitChunkMarkers and feature fb_exit: the FUNCTION_BLOCKs and STRUCTs (upper case) with FB_exit work, manifest `fbExit`. */
  fbExitTypes?: Set<string>;

  /**
   * Line mapping from the primary source's line numbers to C++ implementation
   * line ranges. Empty when the option `lineMapping` is off.
   */
  lineMap: Map<number, LineMapEntry>;

  /** Line mapping from the primary source's line numbers to C++ header line ranges */
  headerLineMap: Map<number, LineMapEntry>;

  /** The line maps of each source by its file name, the primary source and `additionalSources`. */
  lineMapsByFile?: Map<string, SourceLineMaps>;

  /** Compilation errors */
  errors: CompileError[];

  /** Compilation warnings */
  warnings: CompileError[];

  /** Never set; the debug table is `debugMap` and `debugTableCpp`. Kept for compatibility. */
  debugInfo?: unknown;

  /** Parsed AST (only populated on successful compilation) */
  ast?: import("./frontend/ast.js").CompilationUnit;

  /** Project model (only populated on successful compilation) */
  projectModel?: import("./project-model.js").ProjectModel;

  /** Symbol tables from semantic analysis (only populated on successful compilation) */
  symbolTables?: import("./semantic/symbol-table.js").SymbolTables;

  /** Resolved library archives (stdlib + user) used during compilation */
  resolvedLibraries?: import("./library/library-manifest.js").StlibArchive[];

  /** Declaration and chunk ownership of a multi-library group compile. */
  libraryOwnership?: import("./library/library-ownership.js").LibraryGroupOwnership;

  /** Declarations a compiled library exports that are another library's. */
  libraryReexports?: readonly import("./library/library-merged-declarations.js").LibraryReexport[];

  /** What the constant expressions of each compiled library read. */
  constantReads?: import("./library/constant-reads.js").ConstantReads;

  /**
   * With cppNamesAsDeclared: the libraries as this compile named them. One
   * whose declaration it uses beside an earlier library's of the name records
   * a `cppName` for it (clash-renames.ts).
   */
  usedLibraries?: readonly import("./library/library-manifest.js").StlibArchive[];

  /**
   * Per-project debugger pointer-table C++ source. Write to
   * `generated_debug.cpp` in the build directory. Consumed by
   * strucpp::debug::handle_*() at runtime. See debug-table-gen.ts.
   */
  debugTableCpp?: string;

  /**
   * Editor-side manifest mapping variable paths to (arrayIdx, elemIdx)
   * addresses. Serialize to `debug-map.json`. See debug-table-gen.ts.
   */
  debugMap?: import("./backend/debug-table-gen.js").DebugMapV2;
}

/**
 * Result of semantic analysis (no code generation).
 * Unlike CompileResult, always returns partial results even when errors are present.
 */
export interface AnalysisResult {
  /** Parsed AST (available even with semantic errors) */
  ast?: import("./frontend/ast.js").CompilationUnit;

  /** Symbol tables from semantic analysis (available even with errors) */
  symbolTables?: import("./semantic/symbol-table.js").SymbolTables;

  /** Project model (available if AST was built successfully) */
  projectModel?: import("./project-model.js").ProjectModel;

  /** Standard function registry for autocomplete */
  stdFunctionRegistry?: import("./semantic/std-function-registry.js").StdFunctionRegistry;

  /** Analysis errors */
  errors: CompileError[];

  /** Analysis warnings */
  warnings: CompileError[];
}

/**
 * Source location span for AST nodes.
 */
export interface SourceSpan {
  /** Source file path */
  file: string;

  /** Start line (1-indexed) */
  startLine: number;

  /** End line (1-indexed) */
  endLine: number;

  /** Start column (1-indexed) */
  startCol: number;

  /** End column (1-indexed) */
  endCol: number;
}
