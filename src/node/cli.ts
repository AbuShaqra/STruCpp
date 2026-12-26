#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Command Line Interface
 *
 * Usage:
 *   strucpp <input.st> [input2.st ...] -o <output.cpp> [options]
 *   strucpp --compile-lib <input.st|.cpp|.py> [...] -o <dir> --lib-name <name> [options]
 *   strucpp --compile-libs <manifest.json> -o <dir> [options]
 *   strucpp --check [--json] <input.st> [input2.st ...] [options]
 *
 * Options:
 *   -o, --output <file>       Output file path or directory
 *   -d, --debug               Mark empty bodies and the set-up of tasks by C++ comments
 *   --strict                  Reject code that strict IEC compilers (matiec) reject
 *   --dialect <id>            Compile under a dialect profile (built-in: iec-3)
 *   --dialect-file <path>     Load a dialect profile file (repeatable)
 *   --dialect-path <dir>      Load every *.json profile in a folder (repeatable)
 *   --feature <+id|-id>       Enable or disable a feature (repeatable)
 *   --global-list <f>=<name>  Name the global variable list of input <f> (repeatable)
 *   --pragma-define N[=V]     A conditional-pragma define only, never a constant (repeatable)
 *   --file-define <f>=N[=V]   A conditional-pragma define of input <f> only (repeatable)
 *   --print-dialect           Print the resolved dialect as JSON and exit
 *   --check                   Parse and analyse only; write nothing (exit 0/1/2)
 *   --json                    With --check or --test: print one JSON report on stdout
 *   --list-tests              List the TEST cases of --test files (no g++, no run)
 *   --test-timeout <seconds>  Longest time the tests of --test may run together
 *   --no-line-mapping         Leave out the ST-to-C++ line map of --build
 *   --line-directives         Include #line directives
 *   --source-comments         No effect, accepted for compatibility
 *   -O, --optimize <level>    With --build: the -O level of g++ (0, 1, 2)
 *   --build                   Compile to executable binary with interactive REPL
 *   --gpp <path>              Custom g++ path (default: g++)
 *   --cc <path>               Custom C compiler path (default: cc)
 *   --cxx-flags <flags>       Extra C++ compiler flags
 *   -L, --lib-path <path>     Library search path (repeatable)
 *   --compile-lib             Compile sources into a library
 *   --compile-libs <manifest> Compile libraries listed in a JSON manifest
 *   --lib-name <name>         Library name (required with --compile-lib)
 *   --lib-version <version>   Library version (default: "1.0.0")
 *   --lib-namespace <ns>      C++ namespace (default: derived from lib-name)
 *   --lib-st-namespace <ns>   ST namespace of the library (default: from lib-name)
 *   -v, --version             Show version
 *   -h, --help                Show help
 */

import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  existsSync,
  statSync,
} from "fs";
import {
  resolve,
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  sep,
} from "path";
import { tmpdir, platform } from "os";
import { execFileSync } from "child_process";
import {
  DEFAULT_TEST_TIMEOUT,
  parseTestTimeout,
  reportedTests,
  runTestBinary,
  testTextReport,
  type TestProcessResult,
} from "./test-run.js";
import {
  analyze,
  compile,
  getVersion,
  compileStlib,
  checkLibraries,
  compileLibraries,
  wordsInText,
  parseLibraryGroupManifest,
} from "../index.js";
import {
  DEFAULT_FEATURES,
  DialectError,
  FEATURES,
  KNOWN_FEATURES,
  hasFeature,
  resolveDialect,
  type ResolvedDialect,
} from "../dialect.js";
import { isGlobalListName } from "../semantic/global-lists.js";
import { isPragmaDefineName } from "../frontend/conditional-pragmas.js";
import { nodeDialectIO } from "./dialect-io.js";
import {
  formatDiagnostic,
  buildSourceMap,
  type DiagnosticSource,
} from "../diagnostic-formatter.js";
import {
  discoverStlibs,
  discoverStlibsFromPaths,
  loadStlibFromFile,
  type DroppedStlib,
  loadDialectLibraries,
} from "./library-loader.js";
import { discoverSTFiles } from "./library-utils.js";
import { librariesNotIn } from "../library/dialect-libraries.js";
import { defineValue } from "./define-value.js";
import { compileOutputs, outputProblem } from "./output-paths.js";
import { generateReplMain } from "../backend/repl-main-gen.js";
import { explainUncalledMethods } from "../testing/uncalled-methods.js";
import { parseTestFile } from "../testing/test-parser.js";
import {
  generateTestMain,
  TestMainCodegenError,
  buildPOUInfoFromAST,
} from "../backend/test-main-gen.js";
import { analyzeTestFile } from "../semantic/analyzer.js";
import {
  getCxxEnv,
  splitCxxFlags,
  isCompilerAvailable,
  findRuntimeIncludeDir,
  findBundledLibsDir,
} from "./build-utils.js";
import type { CompileError, CompileOptions } from "../types.js";
import { duplicateLibraryNameLibraries } from "../library/override-library.js";
import type {
  LibraryCompileError,
  StlibArchive,
} from "../library/library-manifest.js";
import type {
  CompileLibrariesOptions,
  LibraryGroupSourceFile,
} from "../library/library-compiler.js";
import {
  libraryNameProblem,
  type LibraryGroupManifest,
} from "../library/library-group.js";
import { importCodesysLibraryFromBytes } from "../library/codesys-import/index.js";
import { GENERATED_CXX_STD } from "../backend/cxx-standard.js";

interface CLIOptions {
  inputs: string[];
  output?: string;
  debug: boolean;
  strict: boolean;
  dialect?: string;
  dialectFiles: string[];
  dialectPath: string[];
  features: string[];
  /** `--global-list <file>=<name>` entries, in order. */
  globalLists: Array<{ file: string; name: string }>;
  printDialect: boolean;
  check: boolean;
  json: boolean;
  lineMapping: boolean;
  lineDirectives: boolean;
  sourceComments: boolean;
  optimizationLevel: 0 | 1 | 2;
  showHelp: boolean;
  showVersion: boolean;
  build: boolean;
  gpp: string;
  cc: string;
  cxxFlags: string;
  libraryPaths: string[];
  noDefaultLibs: boolean;
  compileLib: boolean;
  compileLibs?: string;
  libName?: string;
  libNameSpecified: boolean;
  libVersion?: string;
  libVersionSpecified: boolean;
  libNamespace?: string;
  libNamespaceSpecified: boolean;
  libStNamespace?: string;
  libStNamespaceSpecified: boolean;
  noSource: boolean;
  builtin: boolean;
  listTests: boolean;
  decompileLib?: string;
  decompileLibSpecified: boolean;
  importLib?: string;
  importLibSpecified: boolean;
  test: string[];
  testSpecified: boolean;
  /** Seconds a test run may take; 0 is no limit. */
  testTimeout: number;
  outputMissingOption?: string;
  /** The first option written without its value. */
  valueMissingOption?: string;
  defines: Record<string, number>;
  /** `-D` names for conditional pragmas: name → value (`''` for a bare name). */
  pragmaDefines: Record<string, string>;
  /** `--file-define <file>=NAME[=VALUE]` entries: defines of one input file. */
  fileDefines: Array<{ file: string; name: string; value: string }>;
}

/**
 * Print one or more diagnostics to stdout/stderr with a blank line
 * between entries. Builds the source map once and reuses it across
 * the loop. Used by every CLI mode that surfaces compile/parse/analyze
 * errors so the formatting (and the spacing) stays consistent.
 */
/** CLI-time color decision: TTY-attached stderr without NO_COLOR. */
const enableColor =
  process.env.NO_COLOR === undefined && process.stderr.isTTY === true;

/** `--cxx-flags` defines STRUCPP_THREADED: the C++ is built threaded. */
function definesThreaded(cxxFlags: string): boolean {
  return splitCxxFlags(cxxFlags).some((f) =>
    /^-DSTRUCPP_THREADED(=|$)/.test(f),
  );
}

function printDiagnostics(
  errors: ReadonlyArray<CompileError>,
  sources: DiagnosticSource[],
  stream: "error" | "warn" = "error",
): void {
  const map = buildSourceMap(sources);
  const out = stream === "warn" ? console.warn : console.error;
  for (const err of errors) {
    out(formatDiagnostic(err, map, { enableColor }));
    out("");
  }
}

/**
 * Coerce a stlib-compile error (optional line/column/file) into the
 * CompileError shape `printDiagnostics` consumes. `column` defaults to 1.
 */
function toDiagnostic(
  err: LibraryCompileError,
  severity: CompileError["severity"] = "error",
): CompileError {
  return {
    message: err.message,
    line: err.line ?? 0,
    column: err.column ?? 1,
    severity,
    ...(err.file ? { file: err.file } : {}),
    ...(err.library ? { library: err.library } : {}),
    ...(err.suggestion !== undefined ? { suggestion: err.suggestion } : {}),
  };
}

function parseArgs(args: string[]): CLIOptions {
  const options: CLIOptions = {
    inputs: [],
    debug: false,
    strict: false,
    dialectFiles: [],
    dialectPath: [],
    features: [],
    globalLists: [],
    printDialect: false,
    check: false,
    json: false,
    lineMapping: true,
    lineDirectives: false,
    sourceComments: false,
    optimizationLevel: 0,
    showHelp: false,
    showVersion: false,
    build: false,
    gpp: "g++",
    cc: process.platform === "win32" ? "gcc" : "cc",
    cxxFlags: "",
    libraryPaths: [],
    noDefaultLibs: false,
    compileLib: false,
    libNameSpecified: false,
    libVersionSpecified: false,
    libNamespaceSpecified: false,
    libStNamespaceSpecified: false,
    noSource: false,
    builtin: false,
    listTests: false,
    decompileLibSpecified: false,
    importLibSpecified: false,
    test: [],
    testSpecified: false,
    testTimeout: DEFAULT_TEST_TIMEOUT,
    defines: {},
    pragmaDefines: {},
    fileDefines: [],
  };

  // Usage errors exit 2 in check mode, 1 otherwise.
  const usageExit = args.includes("--check") ? 2 : 1;
  let i = 0;
  /** The value of option `args[i]`, which it moves to; one that starts with `-` only with `dashes`. */
  const optionValue = (dashes = false): string | undefined => {
    const next = args[i + 1];
    if (next === undefined || (!dashes && next.startsWith("-"))) {
      options.valueMissingOption ??= args[i]!;
      return undefined;
    }
    i++;
    return next;
  };
  while (i < args.length) {
    const arg = args[i];

    if (arg === "-h" || arg === "--help") {
      options.showHelp = true;
    } else if (arg === "-v" || arg === "--version") {
      options.showVersion = true;
    } else if (arg === "-d" || arg === "--debug") {
      options.debug = true;
    } else if (arg === "--strict") {
      options.strict = true;
    } else if (
      arg === "--dialect" ||
      arg === "--dialect-file" ||
      arg === "--dialect-path" ||
      arg === "--feature"
    ) {
      i++;
      const nextArg = args[i];
      if (nextArg === undefined) {
        console.error(`error: ${arg} needs a value`);
        process.exit(usageExit);
      }
      if (arg === "--dialect") options.dialect = nextArg;
      else if (arg === "--dialect-file") options.dialectFiles.push(nextArg);
      else if (arg === "--dialect-path") options.dialectPath.push(nextArg);
      else options.features.push(nextArg);
    } else if (arg === "--global-list") {
      i++;
      const spec = args[i] ?? "";
      const eq = spec.lastIndexOf("=");
      const file = spec.slice(0, Math.max(eq, 0));
      const name = spec.slice(eq + 1);
      if (eq <= 0 || !isGlobalListName(name)) {
        console.error(
          `error: --global-list needs <file>=<name> with an identifier name, got '${spec}'`,
        );
        process.exit(usageExit);
      }
      options.globalLists.push({ file, name });
    } else if (arg === "--print-dialect") {
      options.printDialect = true;
    } else if (arg === "--check") {
      options.check = true;
    } else if (arg === "--list-tests") {
      options.listTests = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--no-line-mapping") {
      options.lineMapping = false;
    } else if (arg === "--line-directives") {
      options.lineDirectives = true;
    } else if (arg === "--source-comments") {
      options.sourceComments = true;
    } else if (arg === "-o" || arg === "--output") {
      i++;
      const nextArg = args[i];
      if (nextArg === undefined || nextArg.startsWith("-")) {
        options.outputMissingOption = arg;
      }
      if (nextArg !== undefined) {
        options.output = nextArg;
      }
    } else if (arg === "-O" || arg === "--optimize") {
      const level = optionValue(true);
      if (level === "0" || level === "1" || level === "2") {
        options.optimizationLevel = Number(level) as 0 | 1 | 2;
      } else if (level !== undefined) {
        console.error(
          `error: ${arg} takes the level 0, 1 or 2, got '${level}'`,
        );
        process.exit(2);
      }
    } else if (arg === "--build") {
      options.build = true;
    } else if (arg === "--gpp") {
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.gpp = nextArg;
      }
    } else if (arg === "--cc") {
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.cc = nextArg;
      }
    } else if (arg === "--cxx-flags") {
      const nextArg = optionValue(true);
      if (nextArg !== undefined) {
        options.cxxFlags = nextArg;
      }
    } else if (arg === "-L" || arg === "--lib-path") {
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.libraryPaths.push(nextArg);
      }
    } else if (arg === "--no-default-libs") {
      options.noDefaultLibs = true;
    } else if (arg === "--compile-lib") {
      options.compileLib = true;
    } else if (arg === "--compile-libs") {
      i++;
      const nextArg = args[i];
      if (nextArg === undefined || nextArg.startsWith("-")) {
        console.error("error: --compile-libs needs a manifest file");
        process.exit(usageExit);
      }
      options.compileLibs = nextArg;
    } else if (arg === "--lib-name") {
      options.libNameSpecified = true;
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.libName = nextArg;
      }
    } else if (arg === "--lib-version") {
      options.libVersionSpecified = true;
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.libVersion = nextArg;
      }
    } else if (arg === "--lib-namespace") {
      options.libNamespaceSpecified = true;
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.libNamespace = nextArg;
      }
    } else if (arg === "--lib-st-namespace") {
      options.libStNamespaceSpecified = true;
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.libStNamespace = nextArg;
      }
    } else if (arg === "--no-source") {
      options.noSource = true;
    } else if (arg === "--builtin") {
      options.builtin = true;
    } else if (arg === "--decompile-lib") {
      options.decompileLibSpecified = true;
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.decompileLib = nextArg;
      }
    } else if (arg === "--import-lib") {
      options.importLibSpecified = true;
      const nextArg = optionValue();
      if (nextArg !== undefined) {
        options.importLib = nextArg;
      }
    } else if (
      arg === "--define" ||
      (arg !== undefined && arg.startsWith("-D"))
    ) {
      // --define NAME[=VALUE], -D NAME[=VALUE] or -DNAME[=VALUE]
      const inline = arg === "--define" ? "" : arg.substring(2);
      let spec: string | undefined = inline;
      if (inline.length === 0) {
        i++;
        spec = args[i];
      }
      if (spec === undefined) {
        console.error(`error: ${arg} needs a value`);
        process.exit(usageExit);
      }
      const problem = parseDefine(spec, options.defines, options.pragmaDefines);
      if (problem !== undefined) {
        console.error(`error: ${problem}`);
        process.exit(usageExit);
      }
    } else if (arg === "--pragma-define") {
      // A conditional-pragma define only: never a global constant
      i++;
      const spec = args[i];
      const problem =
        spec === undefined
          ? `${arg} needs a value`
          : parsePragmaDefine(spec, arg, options.pragmaDefines);
      if (problem !== undefined) {
        console.error(`error: ${problem}`);
        process.exit(usageExit);
      }
    } else if (arg === "--file-define") {
      // --file-define <file>=NAME[=VALUE]: a define of one input file only
      i++;
      const spec = args[i] ?? "";
      const eq = spec.indexOf("=");
      const file = spec.slice(0, Math.max(eq, 0));
      const one: Record<string, string> = {};
      const problem =
        eq <= 0
          ? `--file-define needs <file>=NAME[=VALUE], got '${spec}'`
          : parsePragmaDefine(spec.slice(eq + 1), arg, one);
      if (problem !== undefined) {
        console.error(`error: ${problem}`);
        process.exit(usageExit);
      }
      for (const [name, value] of Object.entries(one)) {
        options.fileDefines.push({ file, name, value });
      }
    } else if (arg === "--test-timeout") {
      i++;
      const seconds = parseTestTimeout(args[i]);
      if (seconds === undefined) {
        console.error(
          "error: --test-timeout takes a number of seconds (0: no limit)",
        );
        process.exit(usageExit);
      }
      options.testTimeout = seconds;
    } else if (arg === "--test") {
      // Collect all following arguments that don't start with '-' as test files
      options.testSpecified = true;
      i++;
      while (
        i < args.length &&
        args[i] !== undefined &&
        !args[i]!.startsWith("-")
      ) {
        options.test.push(args[i]!);
        i++;
      }
      // Back up one so the outer loop increment doesn't skip anything
      i--;
    } else if (arg !== undefined && !arg.startsWith("-")) {
      options.inputs.push(arg);
    } else if (arg !== undefined) {
      const hint = /^(-O\d|--?[a-zA-Z][\w-]*=)/.test(arg)
        ? "; an option's value is the next argument"
        : "";
      console.error(`error: unknown option '${arg}'${hint}`);
      process.exit(2);
    }

    i++;
  }

  refuseTwoModes(options);

  if (options.compileLibs !== undefined) {
    const conflicts: Array<[boolean, string]> = [
      [options.libNameSpecified, "--lib-name"],
      [options.libVersionSpecified, "--lib-version"],
      [options.libNamespaceSpecified, "--lib-namespace"],
      [options.libStNamespaceSpecified, "--lib-st-namespace"],
      [options.inputs.length > 0, "input files"],
      [
        options.check && options.output !== undefined,
        "--check and -o/--output",
      ],
      [options.listTests, "--list-tests"],
      [options.builtin, "--builtin"],
      [options.fileDefines.length > 0, "--file-define"],
      [options.globalLists.length > 0, "--global-list"],
    ];
    for (const [present, flag] of conflicts) {
      if (present) {
        console.error(`error: --compile-libs cannot be combined with ${flag}`);
        process.exit(usageExit);
      }
    }
    if (options.outputMissingOption !== undefined) {
      console.error(`error: ${options.outputMissingOption} needs a value`);
      process.exit(usageExit);
    }
  }

  const valueMissing =
    options.valueMissingOption ?? options.outputMissingOption;
  if (valueMissing !== undefined) {
    console.error(`error: ${valueMissing} needs a value`);
    process.exit(2);
  }
  if (options.testSpecified && options.test.length === 0) {
    console.error("error: --test needs a test file");
    process.exit(2);
  }

  for (const { file } of options.fileDefines) {
    const path = resolve(file);
    const problem = options.compileLib
      ? "cannot be used with --compile-lib"
      : !options.inputs.some((input) => resolve(input) === path)
        ? "is not an input file"
        : undefined;
    if (problem !== undefined) {
      console.error(`error: --file-define file '${file}' ${problem}`);
      process.exit(usageExit);
    }
  }

  const listFiles = new Set<string>();
  for (const { file } of options.globalLists) {
    const path = resolve(file);
    let problem: string | undefined;
    if (listFiles.has(path)) problem = "is given twice";
    else if (!options.inputs.some((input) => resolve(input) === path)) {
      problem = "is not an input file";
    }
    if (problem !== undefined) {
      console.error(`error: --global-list file '${file}' ${problem}`);
      process.exit(usageExit);
    }
    listFiles.add(path);
  }

  return options;
}

/**
 * End the run when the command names two modes: only one of them would run.
 * `--check` reports its own conflicts, as JSON too, and takes `--compile-libs`.
 */
function refuseTwoModes(options: CLIOptions): void {
  if (options.check) return;
  const modes: Array<[boolean, string]> = [
    [options.compileLibs !== undefined, "--compile-libs"],
    [options.compileLib, "--compile-lib"],
    [options.decompileLibSpecified, "--decompile-lib"],
    [options.importLibSpecified, "--import-lib"],
    [options.testSpecified, "--test"],
    [options.build, "--build"],
  ];
  const [first, second] = modes.flatMap(([given, flag]) =>
    given ? [flag] : [],
  );
  if (second === undefined) return;
  console.error(
    `error: ${first} cannot be combined with ${second}: a command has one mode`,
  );
  process.exit(2);
}

/** The `--global-list` name given for input file `input`, if any. */
function globalListNameFor(
  options: CLIOptions,
  input: string,
): string | undefined {
  const path = resolve(input);
  return options.globalLists.find((g) => resolve(g.file) === path)?.name;
}

/**
 * What messages and the output call each input file: its base name, or the
 * path as given where another input has the same base name.
 */
function sourceNames(inputs: readonly string[]): string[] {
  const names = inputs.map((input) => basename(resolve(input)));
  return inputs.map((input, i) =>
    names.some((name, k) => name === names[i] && k !== i) ? input : names[i]!,
  );
}

/** Name the source files of `archive` by their base names, as `--decompile-lib` writes them. */
function withBaseNames(archive: StlibArchive): void {
  const { manifest } = archive;
  for (const source of archive.sources ?? []) {
    source.fileName = basename(source.fileName);
  }
  if (manifest.sourceFiles !== undefined) {
    manifest.sourceFiles = manifest.sourceFiles.map((name) => basename(name));
  }
  for (const pou of [...manifest.functions, ...manifest.functionBlocks]) {
    if ("sourceFile" in pou && typeof pou.sourceFile === "string") {
      pou.sourceFile = basename(pou.sourceFile);
    }
  }
}

/**
 * The path of each source of an archive below the output folder: its category
 * and file name. Of several at one path (upper and lower case alike) the later
 * ones get the first free number, `f_2.st`.
 */
function extractedPaths(
  sources: ReadonlyArray<{ fileName: string; category?: string }>,
): string[] {
  const paths = sources.map((src) =>
    join(...(src.category?.split("/") ?? []), src.fileName),
  );
  const taken = new Set(paths.map((path) => path.toLowerCase()));
  const used = new Set<string>();
  return paths.map((path) => {
    let free = path;
    if (used.has(path.toLowerCase())) {
      const ext = extname(path);
      const stem = path.slice(0, path.length - ext.length);
      for (let n = 2; taken.has(free.toLowerCase()); n++) {
        free = `${stem}_${n}${ext}`;
      }
      taken.add(free.toLowerCase());
    }
    used.add(free.toLowerCase());
    return free;
  });
}

/** The `--file-define` defines given for input file `input`, in order. */
function fileDefinesFor(
  options: CLIOptions,
  input: string,
): Record<string, string> | undefined {
  const path = resolve(input);
  const hits = options.fileDefines.filter((d) => resolve(d.file) === path);
  if (hits.length === 0) return undefined;
  return Object.fromEntries(hits.map((d) => [d.name, d.value]));
}

/**
 * `entry` with the `--global-list` name and the `--file-define` defines of
 * `input` added when given: as `pragmaDefines` of an additional source, or
 * `filePragmaDefines` for the primary one (`primary`).
 */
function withGlobalListName<T extends object>(
  options: CLIOptions,
  input: string,
  entry: T,
  primary = false,
): T & {
  globalListName?: string;
  pragmaDefines?: Record<string, string>;
  filePragmaDefines?: Record<string, string>;
} {
  const name = globalListNameFor(options, input);
  const defines = fileDefinesFor(options, input);
  return {
    ...entry,
    ...(name !== undefined ? { globalListName: name } : {}),
    ...(defines === undefined
      ? {}
      : primary
        ? { filePragmaDefines: defines }
        : { pragmaDefines: defines }),
  };
}

/** End the run with a usage error when it would write over a file it reads. */
function refuseOverwrite(
  inputs: readonly string[],
  outputs: readonly string[],
): void {
  const problem = outputProblem(inputs, outputs);
  if (problem === undefined) return;
  console.error(`error: ${problem}; nothing was written`);
  process.exit(2);
}

/** Help column of option descriptions, and the width they wrap at. */
const HELP_INDENT = 28;
const HELP_WIDTH = 80;

/** `text` word-wrapped into the help's description column (no lead indent). */
function wrapHelp(text: string): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (
      line !== "" &&
      HELP_INDENT + line.length + 1 + word.length > HELP_WIDTH
    ) {
      lines.push(line);
      line = word;
    } else {
      line = line === "" ? word : `${line} ${word}`;
    }
  }
  lines.push(line);
  return lines.join(`\n${" ".repeat(HELP_INDENT)}`);
}

function showHelp(): void {
  console.log(`
STruC++ - IEC 61131-3 Structured Text to C++ Compiler

Usage:
  strucpp <input.st> [input2.st ...] -o <output.cpp> [options]
  strucpp --compile-lib <input.st|.cpp|.py|dir> [...] -o <dir> --lib-name <name> [options]
  strucpp --compile-libs <manifest.json> -o <dir> [options]
  strucpp --check [--json] <input.st> [input2.st ...] [options]

Options:
  -o, --output <file>       C++ file to write (default: <input>.cpp); the header
                            and the --build binary take its name without the
                            extension
  -d, --debug               Mark empty bodies and the set-up of tasks by
                            comments in the C++
  --strict                  Reject code that strict IEC compilers (matiec)
                            reject: implicit conversions, BOOL/bit-string
                            arithmetic, reserved names, duplicate CASE labels...
  --dialect <id>            Compile under a dialect profile: the built-in iec-3,
                            ${wrapHelp(`a --dialect-file profile or <dir>/<id>.json in a --dialect-path folder (default: no profile, the features ${[...DEFAULT_FEATURES].join(", ")})`)}
  --dialect-file <path>     Load a dialect profile (repeatable); one file and
                            no --dialect selects it
  --dialect-path <dir>      Load and check every *.json profile in a folder
                            (repeatable)
  --feature <+id|-id>       ${wrapHelp(`Enable (+id or id) or disable (-id) a feature after the profile (repeatable): ${KNOWN_FEATURES.join(", ")}`)}
  --global-list <file>=<name>
                            Name the global variable list of input <file>
                            (default: its file stem; repeatable). Used by
                            the feature named_global_lists
  --print-dialect           Print the resolved dialect as JSON and exit
  --check                   Parse and analyse only: no C++ output, no g++.
                            Exit 0 = no errors, 1 = errors, 2 = usage,
                            unreadable file or dialect problem
  --json                    With --check or --test: print one JSON report on stdout
  --list-tests              List the TEST cases of --test files (no g++, no run)
  --test-timeout <seconds>  Longest time the tests of --test may run together
                            (default: ${DEFAULT_TEST_TIMEOUT}; 0: no limit)
  --no-line-mapping         Leave out the ST-to-C++ line map of --build
  --line-directives         Include #line directives in output
  --source-comments         No effect: accepted for compatibility
  -O, --optimize <level>    With --build: the -O level given to g++ (0, 1, 2);
                            the generated C++ is the same at each
  --build                   Compile to executable with interactive REPL
  --gpp <path>              Custom g++ path (default: g++)
  --cc <path>               Custom C compiler path (default: cc)
  --cxx-flags <flags>       Extra C++ compiler flags
  -L, --lib-path <path>     Library search path (repeatable)
  --no-default-libs         Do not auto-add bundled library paths
  -D, --define NAME[=VALUE] Define a name for conditional pragmas (feature
                            conditional_pragmas); a VALUE that is an integer
                            literal (10, 16#FF, 1_000) also defines a global
                            constant (repeatable)
  --pragma-define NAME[=VALUE]
                            Define a name for conditional pragmas only, never
                            a global constant, whatever VALUE is (repeatable)
  --file-define <file>=NAME[=VALUE]
                            Define a name for the conditional pragmas of input
                            <file> only, on top of the project's defines: seen
                            by defined() and hasvalue() (over a project define
                            of the same name), not by project_defined()
                            (repeatable; not with --compile-lib)
  -v, --version             Show version
  -h, --help                Show this help

Library compilation:
  --compile-lib             Compile sources into a .stlib library archive
  --compile-libs <manifest.json>
                            Compile every library listed in a multi-library
                            manifest into separate .stlib archives in the -o
                            directory
  --lib-name <name>         Library name (required with --compile-lib)
  --lib-version <version>   Library version (default: "1.0.0")
  --lib-namespace <ns>      C++ namespace (default: derived from lib-name)
  --lib-st-namespace <ns>   ST namespace that qualifies the library's names
                            (feature library_namespaces; default: lib-name
                            with other characters than A-Z, 0-9, _ as _)
  --no-source               Omit ST source from .stlib archive (closed-source).
                            C/C++ and Python bodies are always kept: they are
                            not compiled, so their source is the deliverable.
  --decompile-lib <path>    Extract ST sources from a .stlib archive

CODESYS import:
  --import-lib <path>       Import a CODESYS V2.3 (.lib) or V3 (.library) file
                            Requires --lib-name; -o sets output dir (default: cwd)

Testing:
  --test <file> [file2...]   Run tests from test file(s) against source files
                             (must come after -o if used)

Examples:
  strucpp program.st -o program.cpp
  strucpp program.st utils.st -o program.cpp
  strucpp program.st -o program.cpp -L ./libs/
  strucpp program.st -o program.cpp --debug --line-directives
  strucpp program.st -o program.cpp --build
  strucpp --check --json program.st utils.st --dialect iec-3
  strucpp --compile-lib math.st -o mathlib/ --lib-name math-lib
  strucpp --compile-lib src/mylib/ -o out/ --lib-name my-lib
  strucpp --compile-libs libs.json -o out/
  strucpp counter.st --test test_counter.st
  strucpp --decompile-lib mylib.stlib -o extracted/
  strucpp --import-lib oscat.lib -o libs/ --lib-name oscat-basic -L libs/

For more information, visit: https://github.com/Autonomy-Logic/STruCpp
`);
}

/** The dialect flags and `-D` pragma defines as compile options (empty when none is given). */
function dialectCompileOptions(
  options: CLIOptions,
): Pick<
  CompileOptions,
  | "dialect"
  | "dialectFiles"
  | "dialectPath"
  | "features"
  | "dialectIO"
  | "pragmaDefines"
> {
  const out: Pick<
    CompileOptions,
    | "dialect"
    | "dialectFiles"
    | "dialectPath"
    | "features"
    | "dialectIO"
    | "pragmaDefines"
  > = {};
  if (options.dialect !== undefined) out.dialect = options.dialect;
  if (options.dialectFiles.length > 0) out.dialectFiles = options.dialectFiles;
  if (options.dialectPath.length > 0) out.dialectPath = options.dialectPath;
  if (options.features.length > 0) out.features = options.features;
  if (out.dialectFiles || out.dialectPath) out.dialectIO = nodeDialectIO;
  if (Object.keys(options.pragmaDefines).length > 0) {
    out.pragmaDefines = options.pragmaDefines;
  }
  return out;
}

/** The dialect the flags select. */
function selectedDialect(options: CLIOptions): ResolvedDialect {
  return resolveDialect(
    dialectCompileOptions(options),
    nodeDialectIO.readFile,
    nodeDialectIO.listDir,
    nodeDialectIO.realPath,
    nodeDialectIO.foldCase,
  );
}

/**
 * Check the dialect flags before any mode runs: a bad profile prints one
 * `error:` line and exits 1; `--print-dialect` prints the result and exits 0.
 */
function checkDialect(options: CLIOptions): void {
  const req = dialectCompileOptions(options);
  if (Object.keys(req).length === 0 && !options.printDialect) return;
  try {
    const d = selectedDialect(options);
    // compile, build, --test and --check report these with their own output
    if (
      options.printDialect ||
      options.compileLib ||
      options.compileLibs !== undefined ||
      options.importLib !== undefined
    ) {
      for (const w of d.warnings) console.error(`warning: ${w}`);
    }
    if (options.printDialect) {
      console.log(
        JSON.stringify({
          id: d.id,
          features: [...d.features].sort(),
          ...(d.libraries.length > 0 ? { libraries: d.libraries } : {}),
        }),
      );
      process.exit(0);
    }
  } catch (e) {
    if (!(e instanceof DialectError)) throw e;
    if (options.json && options.test.length > 0) {
      failTestMode(options, `error: ${e.message}`);
    }
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}

/**
 * Parse a `-D` value, `NAME` or `NAME=VALUE`. Every name is a conditional
 * pragma define (`''` for a bare name); a VALUE that is an integer literal
 * also defines a global constant. Returns a usage message for a bad name or value.
 */
function parseDefine(
  input: string,
  defines: Record<string, number>,
  pragmaDefines: Record<string, string>,
): string | undefined {
  const eqIdx = input.indexOf("=");
  const name = eqIdx >= 0 ? input.substring(0, eqIdx) : input;
  if (!isPragmaDefineName(name)) {
    return `-D needs NAME or NAME=VALUE with an identifier name, got '${input}'`;
  }
  // The last definition of a name counts, in any case: a constant has no case
  for (const given of Object.keys(defines)) {
    if (given.toUpperCase() === name.toUpperCase()) delete defines[given];
  }
  if (eqIdx < 0) {
    pragmaDefines[name] = "";
    return undefined;
  }
  const text = input.substring(eqIdx + 1);
  pragmaDefines[name] = text;
  const constant = defineValue(text);
  if (constant === undefined) return undefined;
  if ("problem" in constant) {
    return `-D ${input}: the value ${constant.problem}; --pragma-define gives it to conditional pragmas only`;
  }
  defines[name] = constant.value;
  return undefined;
}

/**
 * Parse a `--pragma-define` / `--file-define` value, `NAME` or `NAME=VALUE`,
 * into `pragmaDefines` only: whatever the value, it is no global constant.
 * Returns a usage message for a bad name.
 */
function parsePragmaDefine(
  input: string,
  option: string,
  pragmaDefines: Record<string, string>,
): string | undefined {
  const eqIdx = input.indexOf("=");
  const name = eqIdx >= 0 ? input.substring(0, eqIdx) : input;
  if (!isPragmaDefineName(name)) {
    return `${option} needs NAME or NAME=VALUE with an identifier name, got '${input}'`;
  }
  pragmaDefines[name] = eqIdx >= 0 ? input.substring(eqIdx + 1) : "";
  return undefined;
}

/**
 * Check whether winget is available on Windows.
 */
function hasWinget(): boolean {
  try {
    execFileSync("winget", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Print platform-specific compiler installation instructions and exit.
 * `report` first gives a test run's JSON report, which exits 2.
 */
function printCompilerNotFound(
  compiler: string,
  flag: string,
  report = false,
): never {
  console.error(
    `\nError: ${flag === "gpp" ? "C++" : "C"} compiler '${compiler}' not found.\n`,
  );

  const os = platform();
  if (os === "win32") {
    console.error(
      "To compile on Windows you need a C/C++ toolchain (MinGW-w64).\n",
    );
    if (hasWinget()) {
      console.error("  Install via winget (recommended):");
      console.error(
        "    winget install -e --id BrechtSanders.WinLibs.POSIX.UCRT\n",
      );
      console.error(
        "  Then reopen your terminal so the PATH update takes effect.\n",
      );
    }
    console.error("  Or download standalone MinGW-w64 (GCC) from:");
    console.error("    https://winlibs.com\n");
    console.error("  Extract it and add the bin/ folder to your PATH.");
  } else if (os === "darwin") {
    console.error("  Install the Xcode Command Line Tools:\n");
    console.error("    xcode-select --install");
  } else {
    console.error("  Install a C/C++ toolchain:\n");
    console.error("    Ubuntu/Debian:  sudo apt install build-essential");
    console.error("    Fedora/RHEL:    sudo dnf install gcc-c++");
    console.error("    Arch Linux:     sudo pacman -S base-devel");
  }

  console.error(`\n  Or specify a custom compiler with --${flag} <path>`);
  if (report) {
    const message = `compiler '${compiler}' not found`;
    printTestJson([], [{ severity: "error", message }], NO_TESTS);
  }
  process.exit(report ? 2 : 1);
}

/**
 * Verify that the required compilers are available before attempting compilation.
 * Called early in --build and --test flows to fail fast with helpful messages.
 */
function ensureCompilersAvailable(options: CLIOptions, needsCC: boolean): void {
  if (!isCompilerAvailable(options.gpp)) {
    printCompilerNotFound(
      options.gpp,
      "gpp",
      options.json && options.test.length > 0,
    );
  }
  if (needsCC && !isCompilerAvailable(options.cc)) {
    printCompilerNotFound(options.cc, "cc");
  }
}

/**
 * Build the effective list of library search paths.
 * Prepends the bundled libs directory (like gcc's default system lib paths)
 * unless --no-default-libs is specified.
 */
function getEffectiveLibraryPaths(options: CLIOptions): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();

  if (!options.noDefaultLibs) {
    const bundledDir = findBundledLibsDir();
    if (bundledDir) {
      const resolved = resolve(bundledDir);
      seen.add(resolved);
      paths.push(resolved);
    }
  }

  for (const p of options.libraryPaths) {
    const resolved = resolve(p);
    if (!seen.has(resolved)) {
      seen.add(resolved);
      paths.push(resolved);
    }
  }
  return paths;
}

/** The warning for an archive left out for another one of its name. */
function droppedLibraryWarning({
  name,
  kept,
  dropped,
}: DroppedStlib): CompileError {
  return {
    message: `Two different libraries are named '${name}': ${kept} is loaded, ${dropped} is not`,
    line: 0,
    column: 0,
    severity: "warning",
  };
}

/**
 * The libraries of a compile, check or test run, with a warning in `warnings` for each
 * left out for one of its name; `fail` ends the run when a folder or archive cannot be read.
 */
function loadLibraries(
  options: CLIOptions,
  warnings: CompileError[],
  fail: (message: string) => never,
): StlibArchive[] | undefined {
  const paths = getEffectiveLibraryPaths(options);
  try {
    const found = discoverStlibsFromPaths(paths, (d) =>
      warnings.push(droppedLibraryWarning(d)),
    );
    const all = [
      ...found,
      ...loadDialectLibraries(selectedDialect(options), found),
    ];
    return paths.length === 0 && all.length === 0 ? undefined : all;
  } catch (e) {
    return fail(`Error: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * The libraries a library compile may use: those of the `-L` folders and those
 * its dialect loads, but `own`, the ones it builds. One of a folder that cannot
 * be read, or is left out for another of its name, is a warning.
 */
function loadDependencies(
  options: CLIOptions,
  own: readonly string[],
): StlibArchive[] {
  const readable = options.libraryPaths.filter((libPath) => {
    try {
      discoverStlibs(libPath);
      return true;
    } catch (e) {
      console.error(
        `Warning: Could not load libraries from ${libPath}: ${e instanceof Error ? e.message : String(e)}`,
      );
      return false;
    }
  });
  const found = discoverStlibsFromPaths(readable, (d) =>
    console.error(`Warning: ${droppedLibraryWarning(d).message}`),
  );
  const dialect = selectedDialect(options);
  const libraries = librariesNotIn(dialect, own);
  try {
    return [
      ...found,
      ...loadDialectLibraries({ id: dialect.id, libraries }, found),
    ];
  } catch (e) {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

/**
 * `errors` with each error for a name two libraries declare that lists a
 * library added from the bundled folder told how to leave that library out.
 */
function withDefaultLibraryNotes(
  errors: CompileError[],
  options: CLIOptions,
): CompileError[] {
  if (options.noDefaultLibs) return errors;
  let bundled: Set<string> | undefined;
  return errors.map((e) => {
    const libraries = duplicateLibraryNameLibraries(e.message);
    if (libraries === undefined) return e;
    if (bundled === undefined) {
      const dir = findBundledLibsDir();
      bundled = new Set(
        dir === null ? [] : discoverStlibs(dir).map((a) => a.manifest.name),
      );
    }
    const added = libraries.filter((l) => bundled!.has(l));
    if (added.length === 0) return e;
    const named = added.map((l) => `'${l}'`).join(" and ");
    return {
      ...e,
      message:
        `${e.message}. ${named} ${added.length > 1 ? "are" : "is"} added by default from the bundled ` +
        `libraries: --no-default-libs leaves all of them out (add back those you need with -L <folder>)`,
    };
  });
}

/**
 * `errors` of a library compile, each for a type or function no loaded library
 * declares but a bundled one does told how to add that library: a library
 * compile takes its dependencies from `-L` folders only.
 */
function withBundledLibraryHints<T extends { message: string }>(
  errors: readonly T[],
): T[] {
  let bundled: Map<string, string> | undefined;
  return errors.map((e) => {
    const name =
      /^Undefined type '([^']+)'/.exec(e.message)?.[1] ??
      /^Undeclared function '([^']+)'/.exec(e.message)?.[1];
    if (name === undefined) return e;
    if (bundled === undefined) {
      bundled = new Map();
      const dir = findBundledLibsDir();
      for (const { manifest: m } of dir === null ? [] : discoverStlibs(dir)) {
        for (const d of [...m.functions, ...m.functionBlocks, ...m.types]) {
          bundled.set(d.name.toUpperCase(), m.name);
        }
      }
    }
    const library = bundled.get(name.toUpperCase());
    if (library === undefined) return e;
    return {
      ...e,
      message:
        `${e.message}. The bundled library '${library}' declares it: a library compile ` +
        `does not add the bundled libraries, add their folder with -L <folder>`,
    };
  });
}

/** End a library compile whose `--lib-name` is missing or no name. */
function requireLibraryName(options: CLIOptions, mode: string): string {
  const name = options.libName;
  const problem = name ? libraryNameProblem(name) : undefined;
  if (!name || problem !== undefined) {
    console.error(
      problem === undefined
        ? `Error: --lib-name is required with ${mode}`
        : `Error: --lib-name: ${problem}`,
    );
    process.exit(1);
  }
  return name;
}

/** End the run: a file or folder could not be written. */
function cannotWrite(what: string, path: string, e: unknown): never {
  console.error(
    `Error: Cannot ${what}: ${path}: ${e instanceof Error ? e.message : String(e)}`,
  );
  process.exit(1);
}

/** Create the output folder of a library mode, if it is not there. */
function makeOutputFolder(path: string): void {
  try {
    if (!existsSync(path)) mkdirSync(path, { recursive: true });
  } catch (e) {
    cannotWrite("create output directory", path, e);
  }
}

/** Write a library archive. */
function writeArchive(path: string, archive: StlibArchive): void {
  try {
    writeFileSync(path, JSON.stringify(archive, null, 2), "utf-8");
  } catch (e) {
    cannotWrite("write library archive", path, e);
  }
}

/**
 * Library compilation mode: compile ST sources into a single .stlib archive.
 */
function compileLibraryMode(options: CLIOptions): void {
  const libName = requireLibraryName(options, "--compile-lib");

  if (options.inputs.length === 0) {
    console.error("Error: No input files specified");
    process.exit(1);
  }

  const outputDir = options.output ? resolve(options.output) : process.cwd();

  const libNamespace =
    options.libNamespace ?? libName.replace(/[^a-zA-Z0-9_]/g, "_");

  // Collect input files — if an input is a directory, discover .st files
  // recursively. Each entry remembers its discovery root so we can later
  // derive a category from the path relative to that root: a file at
  // `<dir>/some_category/foo.st` ends up tagged `some_category` in the
  // manifest. Files passed directly (not via a directory) carry no
  // category — they're treated as flat root-level inputs.
  const filePaths: Array<{ path: string; rootDir?: string }> = [];
  for (const input of options.inputs) {
    const inputPath = resolve(input);
    try {
      const stat = statSync(inputPath);
      if (stat.isDirectory()) {
        const discovered = discoverSTFiles(inputPath);
        if (discovered.length === 0) {
          console.error(
            `Error: No .st, .il, .cpp or .py files found in directory: ${inputPath}`,
          );
          process.exit(1);
        }
        for (const p of discovered)
          filePaths.push({ path: p, rootDir: inputPath });
      } else {
        filePaths.push({ path: inputPath });
      }
    } catch {
      console.error(`Error: Cannot read input: ${inputPath}`);
      process.exit(1);
    }
  }

  // Read all source files
  const sources: Array<{
    source: string;
    fileName: string;
    category?: string;
  }> = [];
  const names = sourceNames(
    filePaths.map(({ path }) => relative(process.cwd(), path)),
  );
  for (const [k, { path: filePath, rootDir }] of filePaths.entries()) {
    try {
      const entry: { source: string; fileName: string; category?: string } = {
        source: readFileSync(filePath, "utf-8"),
        fileName: names[k]!,
      };
      if (rootDir) {
        const rel = relative(rootDir, filePath);
        const parts = rel.split(sep);
        if (parts.length > 1) {
          entry.category = parts.slice(0, -1).join("/");
        }
      }
      sources.push(entry);
    } catch {
      console.error(`Error: Cannot read input file: ${filePath}`);
      process.exit(1);
    }
  }

  if (sources.length === 0) {
    console.error("Error: No input files specified");
    process.exit(1);
  }

  const stlibPath = resolve(outputDir, `${libName}.stlib`);
  refuseOverwrite(
    [...filePaths.map(({ path }) => path), ...options.dialectFiles],
    [stlibPath],
  );

  console.log(
    `Compiling library "${libName}" from ${sources.length} source file(s)...`,
  );

  // Unlike a normal compile, only the -L folders and the dialect's libraries.
  const dependencies = loadDependencies(options, [libName]);

  const stlibOpts: Parameters<typeof compileStlib>[1] = {
    name: libName,
    version: options.libVersion ?? "1.0.0",
    namespace: libNamespace,
    ...(options.libStNamespace !== undefined
      ? { stNamespace: options.libStNamespace }
      : {}),
    noSource: options.noSource,
    builtin: options.builtin,
    strict: options.strict,
    ...dialectCompileOptions(options),
  };
  if (dependencies.length > 0) {
    stlibOpts.dependencies = dependencies;
  }
  if (Object.keys(options.defines).length > 0) {
    stlibOpts.globalConstants = options.defines;
  }
  const result = compileStlib(sources, stlibOpts);
  const warnings = (result.warnings ?? []).map((w) =>
    toDiagnostic(w, "warning"),
  );

  if (!result.success) {
    console.error("\nLibrary compilation failed:\n");
    printDiagnostics(
      withBundledLibraryHints(result.errors.map((e) => toDiagnostic(e))),
      sources,
    );
    printDiagnostics(warnings, sources, "warn");
    process.exit(1);
  }
  printDiagnostics(warnings, sources, "warn");

  // Write single .stlib archive
  withBaseNames(result.archive);
  makeOutputFolder(outputDir);
  writeArchive(stlibPath, result.archive);
  console.log(`Library archive written to ${stlibPath}`);
  console.log("Library compilation successful!");
}

interface LibraryGroupInput {
  manifest: LibraryGroupManifest;
  sources: LibraryGroupSourceFile[];
  compileOptions: CompileLibrariesOptions;
}

/** Read the `--compile-libs` manifest and its source files; `fail` ends the run. */
function readLibraryGroup(
  options: CLIOptions,
  fail: (message: string) => never,
): LibraryGroupInput {
  const manifestArg = options.compileLibs!;
  const manifestPath = resolve(manifestArg);
  let json: string;
  try {
    json = readFileSync(manifestPath, "utf-8");
  } catch {
    return fail(`Cannot read library manifest: ${manifestPath}`);
  }

  let manifest: LibraryGroupManifest;
  try {
    manifest = parseLibraryGroupManifest(json, manifestArg);
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }

  const manifestDir = dirname(manifestPath);
  const sources: LibraryGroupSourceFile[] = [];
  const resolvedFiles = new Map<string, string>();
  for (const library of manifest.libraries) {
    for (const file of library.files) {
      const filePath = resolve(manifestDir, file);
      const prior = resolvedFiles.get(filePath);
      if (prior !== undefined) {
        fail(
          `duplicate source file '${file}' of library '${library.name}' (same path as '${prior}')`,
        );
      }
      resolvedFiles.set(filePath, `${library.name}:${file}`);
      try {
        sources.push({
          library: library.name,
          fileName: file,
          source: readFileSync(filePath, "utf-8"),
        });
      } catch {
        fail(
          `Cannot read source file '${file}' of library '${library.name}': ${filePath}`,
        );
      }
    }
  }

  const dependencies = loadDependencies(
    options,
    manifest.libraries.map((l) => l.name),
  );

  const compileOptions: CompileLibrariesOptions = {
    noSource: options.noSource,
    strict: options.strict,
    ...dialectCompileOptions(options),
  };
  if (dependencies.length > 0) compileOptions.dependencies = dependencies;
  if (Object.keys(options.defines).length > 0) {
    compileOptions.globalConstants = options.defines;
  }
  return { manifest, sources, compileOptions };
}

/**
 * Multi-library compilation mode: validate the JSON manifest, read each
 * library's source files relative to the manifest folder, then compile the
 * group.
 */
function compileLibrariesMode(options: CLIOptions): void {
  const outputDir =
    options.output !== undefined ? resolve(options.output) : process.cwd();
  const { manifest, sources, compileOptions } = readLibraryGroup(
    options,
    (message) => {
      console.error(`Error: ${message}`);
      process.exit(1);
    },
  );
  const manifestDir = dirname(resolve(options.compileLibs!));
  refuseOverwrite(
    [
      options.compileLibs!,
      ...sources.map((s) => resolve(manifestDir, s.fileName)),
      ...options.dialectFiles,
    ],
    manifest.libraries.map((l) => resolve(outputDir, `${l.name}.stlib`)),
  );
  const result = compileLibraries(manifest, sources, compileOptions);
  const warnings = (result.warnings ?? []).map((w) =>
    toDiagnostic(w, "warning"),
  );
  if (!result.success) {
    console.error("\nLibrary compilation failed:\n");
    printDiagnostics(
      withBundledLibraryHints(result.errors.map((e) => toDiagnostic(e))),
      sources,
    );
    printDiagnostics(warnings, sources, "warn");
    process.exit(1);
  }
  printDiagnostics(warnings, sources, "warn");
  makeOutputFolder(outputDir);
  console.log(`Output directory: ${outputDir}`);
  for (const archive of result.archives) {
    const stlibPath = resolve(outputDir, `${archive.manifest.name}.stlib`);
    writeArchive(stlibPath, archive);
    console.log(`Library archive written to ${stlibPath}`);
  }
  console.log("Library compilation successful!");
}

/** A validated test run: sources compiled, test files parsed and analysed. */
interface PreparedTestRun {
  result: ReturnType<typeof compile>;
  testFiles: import("../testing/test-model.js").TestFile[];
  testSources: DiagnosticSource[];
  pous: import("../backend/test-main-gen.js").POUInfo[];
  /** Feature fb_init: a SETUP instance's FB_init runs in setup(). */
  fbInit: boolean;
  fbExit: boolean;
}

/**
 * Compile the sources, parse and analyse the test files. Exits on any error.
 * Shared by `--test` and `--list-tests` so both accept exactly the same input.
 */
function prepareTestRun(options: CLIOptions): PreparedTestRun {
  if (options.inputs.length === 0) {
    failTestMode(
      options,
      "Error: No source files specified for testing\nUsage: strucpp <source.st> --test <test.st>",
    );
  }

  // 1. Read and compile all source files
  const names = sourceNames(options.inputs);
  const primaryInput = options.inputs[0]!;
  const inputPath = resolve(primaryInput);
  let source: string;
  try {
    source = readFileSync(inputPath, "utf-8");
  } catch {
    failTestMode(options, `Error: Cannot read source file: ${inputPath}`);
  }

  const additionalSources: Array<{
    source: string;
    fileName: string;
    globalListName?: string;
  }> = [];
  for (const [k, extra] of options.inputs.slice(1).entries()) {
    const extraPath = resolve(extra);
    try {
      additionalSources.push(
        withGlobalListName(options, extra, {
          source: readFileSync(extraPath, "utf-8"),
          fileName: names[k + 1]!,
        }),
      );
    } catch {
      failTestMode(options, `Error: Cannot read source file: ${extraPath}`);
    }
  }

  const libraryWarnings: CompileError[] = [];
  const libraries = loadLibraries(options, libraryWarnings, (message) =>
    failTestMode(options, message),
  );
  const compileOptions: Partial<CompileOptions> = {
    headerFileName: "generated.hpp",
    fileName: names[0]!,
    isTestBuild: true,
    ...(definesThreaded(options.cxxFlags) ? { threaded: true } : {}),
    strict: options.strict,
    ...dialectCompileOptions(options),
    ...withGlobalListName(options, primaryInput, {}, true),
  };
  if (additionalSources.length > 0) {
    compileOptions.additionalSources = additionalSources;
  }
  if (libraries !== undefined) compileOptions.libraries = libraries;
  if (Object.keys(options.defines).length > 0) {
    compileOptions.globalConstants = options.defines;
  }
  // A file named twice is one test file
  const seenTests = new Set<string>();
  options.test = options.test.filter((file) => {
    const path = resolve(file);
    return !seenTests.has(path) && seenTests.add(path) !== undefined;
  });
  // An unreadable or unparsable test file is reported where they are analysed
  const testTexts = options.test.flatMap((file) => {
    try {
      return [{ file, text: readFileSync(resolve(file), "utf-8") }];
    } catch {
      return [];
    }
  });
  compileOptions.usedNames = testTexts.flatMap(({ text }) => wordsInText(text));
  compileOptions.testFiles = testTexts.flatMap(({ file, text }) => {
    const { testFile, errors } = parseTestFile(
      text,
      file,
      dialectCompileOptions(options),
    );
    return testFile !== undefined && errors.length === 0 ? [testFile] : [];
  });

  const result = compile(source, compileOptions);
  result.errors = withDefaultLibraryNotes(result.errors, options);
  result.warnings.unshift(...libraryWarnings);
  const sourceDiagSources = [{ source }, ...additionalSources].map((s, k) => ({
    fileName: options.inputs[k]!,
    source: s.source,
  }));
  // Report source diagnostics by the path the caller gave, as test files already do
  const sourcePaths = new Map(
    options.inputs.map((given, k) => [names[k]!, given]),
  );
  const withPaths = (errors: ReadonlyArray<CompileError>): CompileError[] =>
    errors.map((e) => {
      const given = e.file === undefined ? undefined : sourcePaths.get(e.file);
      return given === undefined ? e : { ...e, file: given };
    });
  if (!result.success) {
    if (options.json) testRunWarnings.push(...withPaths(result.warnings));
    failTestMode(
      options,
      "Error compiling source files:\n",
      withPaths(result.errors),
      sourceDiagSources,
    );
  }
  warnTestRun(options, withPaths(result.warnings), sourceDiagSources);

  // 2. Build POU info from the compiled AST
  const { pous } = result.ast ? buildPOUInfoFromAST(result.ast) : { pous: [] };

  // The run's features reach the test files (checked already by checkDialect),
  // and the test main's SETUP instances run their FB_init under the same ones.
  const testDialect = resolveDialect(
    dialectCompileOptions(options),
    nodeDialectIO.readFile,
    nodeDialectIO.listDir,
    nodeDialectIO.realPath,
    nodeDialectIO.foldCase,
  );

  const analyzeTest = (
    testFile: import("../testing/test-model.js").TestFile,
  ): ReturnType<typeof analyzeTestFile> =>
    result.symbolTables === undefined
      ? { errors: [], warnings: [] }
      : analyzeTestFile(
          testFile,
          result.symbolTables,
          result.ast,
          testDialect,
          options.strict,
          result.symbolTables.resolvedLibraries ??
            compileOptions.libraries ??
            result.resolvedLibraries ??
            [],
        );

  // 3. Parse test files
  const testFiles: import("../testing/test-model.js").TestFile[] = [];
  const testSources: DiagnosticSource[] = [];
  for (const testPath of options.test) {
    const resolvedPath = resolve(testPath);
    let testSource: string;
    try {
      testSource = readFileSync(resolvedPath, "utf-8");
    } catch {
      failTestMode(options, `Error: Cannot read test file: ${resolvedPath}`);
    }
    // The path as given: unique for two same-basename files, and mapable by an IDE
    testSources.push({ fileName: testPath, source: testSource });

    const parseResult = parseTestFile(
      testSource,
      testPath,
      dialectCompileOptions(options),
    );
    if (parseResult.errors.length > 0) {
      failTestMode(
        options,
        `Error parsing ${testPath}:\n`,
        explainUncalledMethods(
          testSource,
          testPath,
          parseResult.errors,
          dialectCompileOptions(options),
          (testFile) => analyzeTest(testFile).errors,
        ),
        testSources,
      );
    }
    if (parseResult.testFile) {
      testFiles.push(parseResult.testFile);
    }
  }

  // 3b. Semantic analysis of test files
  const testErrors: CompileError[] = [];
  for (const tf of testFiles) {
    const analysisResult = analyzeTest(tf);
    testErrors.push(...analysisResult.errors);
    warnTestRun(options, analysisResult.warnings, testSources);
  }
  if (testErrors.length > 0) {
    failTestMode(options, "Error in test files:\n", testErrors, testSources);
  }
  if (testFiles.every((tf) => tf.testCases.length === 0)) {
    failTestMode(options, "Error: No test cases found in test files");
  }

  return {
    result,
    testFiles,
    testSources,
    pous,
    fbInit: hasFeature(testDialect.features, FEATURES.fb_init),
    fbExit: hasFeature(testDialect.features, FEATURES.fb_exit),
  };
}

/** One `--test --json` / `--list-tests --json` document; `diagnostics` is always present. */
interface TestJsonDiagnostic {
  file?: string | null;
  line?: number;
  column?: number;
  severity: string;
  message: string;
}

/** The `--test --json` summary of `files` test files with these results. */
function testRunSummary(
  files: number,
  tests: ReadonlyArray<{ status: string }>,
): Record<string, number> {
  const count = (status: string): number =>
    tests.filter((t) => t.status === status).length;
  return {
    files,
    tests: tests.length,
    passed: count("passed"),
    failed: count("failed"),
    skipped: count("skipped"),
    faulted: count("faulted"),
  };
}

const NO_TESTS = testRunSummary(0, []);

/** The warnings of a `--test --json` run, for its report. */
const testRunWarnings: CompileError[] = [];

/** Print warnings of a test run, or keep them for its JSON report. */
function warnTestRun(
  options: CLIOptions,
  warnings: readonly CompileError[],
  sources: DiagnosticSource[],
): void {
  if (options.json) testRunWarnings.push(...warnings);
  else printDiagnostics(warnings, sources, "warn");
}

function toTestDiagnostic(e: CompileError): TestJsonDiagnostic {
  return {
    file: e.file ?? null,
    line: e.line ?? 0,
    column: e.column ?? 1,
    severity: e.severity,
    message: e.message,
  };
}

/** Print the JSON report of a test or list run (schema version 2), the run's warnings after `errors`. */
function printTestJson(
  files: readonly object[],
  errors: readonly TestJsonDiagnostic[],
  summary: object,
): void {
  const diagnostics = [...errors, ...testRunWarnings.map(toTestDiagnostic)];
  console.log(
    JSON.stringify({ version: 2, files, diagnostics, summary }, null, 2),
  );
}

/** A test/list mode failure: diagnostics on stderr (text) or one document (JSON), exit 2. */
function failTestMode(
  options: CLIOptions,
  message: string,
  errors: ReadonlyArray<CompileError> = [],
  sources: DiagnosticSource[] = [],
): never {
  if (options.json) {
    printTestJson(
      [],
      errors.length > 0
        ? errors.map(toTestDiagnostic)
        : [{ file: null, line: 0, column: 1, severity: "error", message }],
      NO_TESTS,
    );
  } else {
    console.error(message);
    if (errors.length > 0) printDiagnostics(errors, sources);
  }
  process.exit(options.json || options.listTests ? 2 : 1);
}

/** One merged JSON report from the per-file JSON the test binary prints. */
function testJsonReport(
  testFiles: readonly import("../testing/test-model.js").TestFile[],
  outcome: TestProcessResult,
): boolean {
  const files = reportedTests(testFiles, outcome);
  if (files === undefined) {
    printTestJson(
      [],
      [{ severity: "error", message: "the test runner produced no report" }],
      NO_TESTS,
    );
    return false;
  }
  printTestJson(
    files,
    [],
    testRunSummary(
      files.length,
      files.flatMap((f) => f.tests),
    ),
  );
  return true;
}

/** List the TEST cases of the test files; no g++, no execution. */
function runListTestsMode(options: CLIOptions): void {
  const { testFiles } = prepareTestRun(options);
  const files = testFiles.map((tf) => ({
    path: tf.fileName,
    tests: tf.testCases.map((tc) => ({
      name: tc.name,
      line: tc.sourceSpan.startLine,
    })),
  }));
  if (options.json) {
    printTestJson(files, [], {
      files: files.length,
      tests: files.reduce((n, f) => n + f.tests.length, 0),
    });
    return;
  }
  for (const file of files) {
    console.log(file.path);
    for (const test of file.tests) {
      console.log(`  ${test.line}: ${test.name}`);
    }
  }
}

/**
 * Test runner mode: compile source, parse tests, generate + compile + run test binary.
 */
function runTestMode(options: CLIOptions): void {
  ensureCompilersAvailable(options, false);
  const { result, testFiles, testSources, pous, fbInit, fbExit } =
    prepareTestRun(options);

  // 4. Generate test_main.cpp
  const testMainOpts: import("../backend/test-main-gen.js").TestMainGenOptions =
    {
      headerFileName: "generated.hpp",
      pous,
      isTestBuild: true,
      fbInit,
      fbExit,
      onWarning: (w): void => warnTestRun(options, [w], testSources),
    };
  if (result.ast) {
    testMainOpts.ast = result.ast;
  }
  if (result.resolvedLibraries) {
    testMainOpts.libraryArchives = result.resolvedLibraries;
  }
  if (result.symbolTables) {
    testMainOpts.symbolTables = result.symbolTables;
  }
  let testMainCpp: string;
  try {
    testMainCpp = generateTestMain(testFiles, testMainOpts);
  } catch (err: unknown) {
    if (!(err instanceof TestMainCodegenError)) throw err;
    failTestMode(options, "Error in test files:\n", err.errors, testSources);
  }

  // 5. Write to temp directory; exit only after it is removed
  const tempDir = mkdtempSync(join(tmpdir(), "strucpp-test-"));
  let exitCode = 1;
  try {
    const outcome = buildAndRunTests(
      tempDir,
      result.headerCode,
      result.cppCode,
      testMainCpp,
      options,
    );
    exitCode = outcome.exitCode;
    if (options.json) {
      if (outcome.buildFailure !== undefined) {
        printTestJson(
          [],
          [{ severity: "error", message: outcome.buildFailure }],
          NO_TESTS,
        );
        exitCode = 2;
      } else if (!testJsonReport(testFiles, outcome)) {
        exitCode = 2;
      }
    } else {
      process.stdout.write(testTextReport(testFiles, outcome));
    }
  } finally {
    // 10. Cleanup temp directory
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
  process.exit(exitCode);
}

interface TestRunOutcome extends TestProcessResult {
  /** Why no test ran; undefined once the runner was built. */
  buildFailure?: string;
}

/**
 * Write the generated sources into `tempDir`, build the test runner with g++
 * and run it. Returns the process exit code; never calls `process.exit`, so the
 * caller's cleanup of `tempDir` always runs.
 */
function buildAndRunTests(
  tempDir: string,
  headerCode: string,
  cppCode: string,
  testMainCpp: string,
  options: CLIOptions,
): TestRunOutcome {
  writeFileSync(join(tempDir, "generated.hpp"), headerCode, "utf-8");
  writeFileSync(join(tempDir, "generated.cpp"), cppCode, "utf-8");
  writeFileSync(join(tempDir, "test_main.cpp"), testMainCpp, "utf-8");

  // 6. Find runtime include directory
  const runtimeIncludeDir = findRuntimeIncludeDir(options.cxxFlags);
  if (!runtimeIncludeDir) {
    console.error(
      "Error: Could not locate runtime include directory.\n" +
        '  Use --cxx-flags "-I/path/to/runtime/include" to specify it.',
    );
    return {
      exitCode: 1,
      stdout: "",
      buildFailure: "the runtime include directory was not found",
    };
  }

  // 7. Compile with g++
  const binaryPath = join(
    tempDir,
    process.platform === "win32" ? "test_runner.exe" : "test_runner",
  );

  try {
    execFileSync(
      options.gpp,
      [
        `-std=${GENERATED_CXX_STD}`,
        // Pointer punning is valid IEC; the runtime marks its types
        // may_alias, and this covers anything it cannot mark.
        "-fno-strict-aliasing",
        `-I${runtimeIncludeDir}`,
        `-I${tempDir}`,
        ...splitCxxFlags(options.cxxFlags),
        join(tempDir, "test_main.cpp"),
        join(tempDir, "generated.cpp"),
        "-o",
        binaryPath,
      ],
      {
        stdio: ["pipe", "pipe", "pipe"],
        env: getCxxEnv(),
        maxBuffer: Infinity,
      },
    );
  } catch (err: unknown) {
    const execErr = err as {
      status?: number;
      stderr?: Buffer | string;
      stdout?: Buffer | string;
    };
    const stderr = execErr.stderr
      ? typeof execErr.stderr === "string"
        ? execErr.stderr
        : execErr.stderr.toString()
      : "";
    console.error("Error: C++ compilation failed:");
    if (stderr) console.error(stderr);
    const first = /^.*\berror: .*$/m.exec(stderr)?.[0] ?? "see stderr";
    return {
      exitCode: 1,
      stdout: "",
      buildFailure: `C++ compilation failed: ${first.replaceAll(join(tempDir, "/"), "")}`,
    };
  }

  // 8. Execute test binary and collect results
  return runTestBinary(binaryPath, options.json, options.testTimeout);
}

/**
 * Decompile mode: extract ST source files from a .stlib archive.
 *
 * If the archive carries `category` metadata on its source entries, each
 * file is written under that subfolder (`outputDir/<category>/<file.st>`),
 * recreating the folder hierarchy the library was compiled from.
 * Categoryless entries land at the output root, so flat archives extract
 * exactly the same way they did before hierarchy support was added.
 */
function decompileLibMode(options: CLIOptions): void {
  let archive: import("../library/library-manifest.js").StlibArchive;
  try {
    archive = loadStlibFromFile(resolve(options.decompileLib!));
  } catch (e) {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }

  if (!archive.sources || archive.sources.length === 0) {
    console.error(
      "Error: This .stlib archive has no embedded sources (compiled with --no-source).",
    );
    process.exit(1);
  }

  const outputDir = options.output ? resolve(options.output) : process.cwd();
  const paths = extractedPaths(archive.sources);
  const outside = paths.findIndex((path) => {
    const below = relative(outputDir, join(outputDir, path));
    return below === "" || isAbsolute(below) || below.split(sep)[0] === "..";
  });
  if (outside >= 0) {
    const { category, fileName } = archive.sources[outside]!;
    const named = category !== undefined ? `${category}/${fileName}` : fileName;
    console.error(
      `Error: The archive's source '${named}' would be written outside the output folder; nothing was extracted.`,
    );
    process.exit(1);
  }
  refuseOverwrite(
    [options.decompileLib!],
    paths.map((path) => join(outputDir, path)),
  );
  makeOutputFolder(outputDir);

  archive.sources.forEach((src, i) => {
    const outPath = join(outputDir, paths[i]!);
    makeOutputFolder(dirname(outPath));
    try {
      writeFileSync(outPath, src.source, "utf-8");
    } catch (e) {
      cannotWrite("write source file", outPath, e);
    }
    const own = basename(paths[i]!) === basename(src.fileName);
    console.log(
      `  ${outPath}${own ? "" : ` (another source is named '${src.fileName}')`}`,
    );
  });
  console.log(
    `Extracted ${archive.sources.length} file(s) from ${archive.manifest.name} v${archive.manifest.version}`,
  );
  if (archive.pragmaDefines !== undefined) {
    const flags = Object.entries(archive.pragmaDefines).map(([name, value]) =>
      value === ""
        ? `-D ${name}`
        : `-D ${name}=${/[\s"'\\$]/.test(value) ? JSON.stringify(value) : value}`,
    );
    console.log(
      "Compiled with conditional pragmas (feature conditional_pragmas)" +
        (flags.length > 0 ? `; defines: ${flags.join(" ")}` : "; no defines"),
    );
  }
}

/**
 * Import mode: convert a CODESYS .lib/.library file into a .stlib archive.
 * Extracts ST source from the binary, then compiles via compileStlib().
 */
async function importLibMode(options: CLIOptions): Promise<void> {
  const libName = requireLibraryName(options, "--import-lib");

  const outputDir = options.output ? resolve(options.output) : process.cwd();

  const libPath = resolve(options.importLib!);
  const stlibPath = resolve(outputDir, `${libName}.stlib`);
  refuseOverwrite([libPath, ...options.dialectFiles], [stlibPath]);

  console.log(`Importing CODESYS library: ${options.importLib!}`);

  let libBytes: Buffer;
  try {
    libBytes = readFileSync(libPath);
  } catch {
    console.error(`Error: Cannot read library file: ${libPath}`);
    process.exit(1);
  }
  const importResult = await importCodesysLibraryFromBytes(libBytes);

  for (const w of importResult.warnings) {
    console.warn(`  warning: ${w}`);
  }
  if (!importResult.success) {
    for (const err of importResult.errors) {
      console.error(`Error: ${err}`);
    }
    process.exit(1);
  }

  const { metadata } = importResult;
  console.log(`  Format: CODESYS ${metadata.format === "v23" ? "V2.3" : "V3"}`);
  console.log(`  Extracted ${metadata.pouCount} items:`);
  for (const [type, count] of Object.entries(metadata.counts).sort()) {
    console.log(`    ${type}: ${count}`);
  }
  if (metadata.guid) {
    console.log(`  GUID: ${metadata.guid}`);
  }

  // Now compile the extracted sources into a .stlib archive
  const libNamespace =
    options.libNamespace ?? libName.replace(/[^a-zA-Z0-9_]/g, "_");

  const dependencies = loadDependencies(options, [libName]);

  console.log(
    `\nCompiling library "${libName}" from ${importResult.sources.length} extracted source(s)...`,
  );

  const stlibOpts: Parameters<typeof compileStlib>[1] = {
    name: libName,
    version: options.libVersion ?? "1.0.0",
    namespace: libNamespace,
    ...(options.libStNamespace !== undefined
      ? { stNamespace: options.libStNamespace }
      : {}),
    noSource: options.noSource,
    strict: options.strict,
    ...dialectCompileOptions(options),
  };
  if (dependencies.length > 0) {
    stlibOpts.dependencies = dependencies;
  }
  // Forward the constants promoted from VAR_GLOBAL CONSTANT blocks (e.g. OSCAT's
  // STRING_LENGTH) so the dropped GVL's values are still available as constexpr
  // template parameters; explicit -D defines win over the imported values.
  const mergedConstants = {
    ...importResult.globalConstants,
    ...options.defines,
  };
  if (Object.keys(mergedConstants).length > 0) {
    stlibOpts.globalConstants = mergedConstants;
  }
  const result = compileStlib(importResult.sources, stlibOpts);
  const warnings = (result.warnings ?? []).map((w) =>
    toDiagnostic(w, "warning"),
  );

  if (!result.success) {
    console.error("\nLibrary compilation failed:\n");
    printDiagnostics(
      result.errors.map((e) => toDiagnostic(e)),
      importResult.sources,
    );
    printDiagnostics(warnings, importResult.sources, "warn");
    console.error(
      "Note: Extracted ST sources may need manual adjustments for compilation.",
    );
    process.exit(1);
  }
  printDiagnostics(warnings, importResult.sources, "warn");

  makeOutputFolder(outputDir);
  writeArchive(stlibPath, result.archive);
  console.log(`\nLibrary archive written to ${stlibPath}`);
  console.log("Import successful!");
}

/** One diagnostic in the `--check --json` report. */
type CheckDiagnostic = Omit<CompileError, "file"> & { file: string | null };

/** The one JSON document `--check --json` prints. */
interface CheckReport {
  dialect: string | null;
  files: string[];
  diagnostics: CheckDiagnostic[];
  summary: { errors: number; warnings: number };
}

/** A `--check` diagnostic with `file` first and null when unknown. */
function toCheckDiagnostic(err: CompileError): CheckDiagnostic {
  const { file, line, column, severity, message, ...rest } = err;
  return { file: file ?? null, line, column, severity, message, ...rest };
}

/**
 * Order diagnostics by input file (in argument order, unknown files last),
 * then line and column. The sort is stable, so ties keep analysis order.
 */
function sortForCheck(
  diags: CompileError[],
  files: ReadonlyArray<string>,
): CompileError[] {
  const rank = (f: string | undefined): number => {
    const i = f === undefined ? -1 : files.indexOf(f);
    return i < 0 ? files.length : i;
  };
  return [...diags].sort(
    (a, b) =>
      rank(a.file) - rank(b.file) || a.line - b.line || a.column - b.column,
  );
}

/**
 * `--check` mode: parse and analyse the inputs as compile mode would,
 * write no files, and exit 0 (no errors), 1 (errors) or 2 (the check
 * could not run: usage, unreadable file, dialect problem).
 * Diagnostics name each file by the path given on the command line.
 */
function checkMode(options: CLIOptions): never {
  let dialectId: string | null = null;
  let files = options.inputs;

  const report = (diags: CompileError[]): CheckReport => ({
    dialect: dialectId,
    files: [...files],
    diagnostics: diags.map(toCheckDiagnostic),
    summary: {
      errors: diags.filter((d) => d.severity === "error").length,
      warnings: diags.filter((d) => d.severity === "warning").length,
    },
  });

  /** Report a problem that stopped the check and exit 2. */
  const cannotRun = (message: string, file?: string): never => {
    if (options.json) {
      const err: CompileError = {
        message,
        line: 0,
        column: 0,
        severity: "error",
      };
      if (file !== undefined) err.file = file;
      console.log(JSON.stringify(report([err]), null, 2));
    }
    console.error(`error: ${message}`);
    process.exit(2);
  };

  const conflicts: Array<[boolean, string]> = [
    [options.build, "--build"],
    [options.compileLib, "--compile-lib"],
    [options.test.length > 0, "--test"],
    [options.listTests, "--list-tests"],
    [options.decompileLib !== undefined, "--decompile-lib"],
    [options.importLib !== undefined, "--import-lib"],
    [options.output !== undefined, "-o/--output"],
  ];
  for (const [present, flag] of conflicts) {
    if (present) cannotRun(`--check cannot be combined with ${flag}`);
  }
  if (files.length === 0 && options.compileLibs === undefined)
    cannotRun("--check needs at least one input file");

  const dialectOptions = dialectCompileOptions(options);
  try {
    dialectId = resolveDialect(
      dialectOptions,
      nodeDialectIO.readFile,
      nodeDialectIO.listDir,
      nodeDialectIO.realPath,
      nodeDialectIO.foldCase,
    ).id;
  } catch (e) {
    if (!(e instanceof DialectError)) throw e;
    cannotRun(e.message);
  }

  let diags: CompileError[];
  const finish = (sources: DiagnosticSource[]): never => {
    const out = report(diags);
    if (options.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      printDiagnostics(diags, sources);
      console.log(
        `${out.summary.errors} error(s), ${out.summary.warnings} warning(s)`,
      );
    }
    process.exit(out.summary.errors > 0 ? 1 : 0);
  };

  if (options.compileLibs !== undefined) {
    const group = readLibraryGroup(options, cannotRun);
    files = group.sources.map((s) => s.fileName);
    try {
      const result = checkLibraries(
        group.manifest,
        group.sources,
        group.compileOptions,
      );
      diags = sortForCheck(
        [
          ...result.errors.map((e) => toDiagnostic(e)),
          ...result.warnings.map((w) => toDiagnostic(w, "warning")),
        ],
        files,
      );
    } catch (e) {
      return cannotRun(
        `check failed: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    return finish(group.sources);
  }

  const sources: DiagnosticSource[] = [];
  for (const file of files) {
    try {
      sources.push({
        fileName: file,
        source: readFileSync(resolve(file), "utf-8"),
      });
    } catch {
      cannotRun(`Cannot read input file: ${file}`, file);
    }
  }

  try {
    const analyzeOptions: Partial<CompileOptions> = {
      strict: options.strict,
      ...dialectOptions,
      // A threaded build makes a shared global's in-out use racy (a warning)
      ...(definesThreaded(options.cxxFlags) ? { threaded: true } : {}),
      fileName: sources[0]!.fileName,
      ...withGlobalListName(options, files[0]!, {}, true),
    };
    if (sources.length > 1) {
      analyzeOptions.additionalSources = sources
        .slice(1)
        .map((src, i) => withGlobalListName(options, files[i + 1]!, src));
    }
    const libraryWarnings: CompileError[] = [];
    const libraries = loadLibraries(options, libraryWarnings, (message) => {
      throw new Error(message.replace(/^Error: /, ""));
    });
    if (libraries !== undefined) analyzeOptions.libraries = libraries;
    if (Object.keys(options.defines).length > 0) {
      analyzeOptions.globalConstants = options.defines;
    }
    const result = analyze(sources[0]!.source, analyzeOptions);
    diags = sortForCheck(
      [
        ...withDefaultLibraryNotes(result.errors, options),
        ...libraryWarnings,
        ...result.warnings,
      ],
      files,
    );
  } catch (e) {
    return cannotRun(
      `check failed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  return finish(sources);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const options = parseArgs(args);
  if (options.optimizationLevel > 0 && !options.build) {
    console.error(
      "Note: -O has no effect on the generated C++; it is the level g++ gets with --build",
    );
  }
  if (options.sourceComments) {
    console.error("Note: --source-comments has no effect");
  }

  if (options.showVersion) {
    console.log(`STruC++ version ${getVersion()}`);
    process.exit(0);
  }

  if (options.showHelp || args.length === 0) {
    showHelp();
    process.exit(options.showHelp ? 0 : 1);
  }

  if (options.check && !options.printDialect) {
    checkMode(options);
  }
  if (options.listTests && options.test.length === 0) {
    console.error("error: --list-tests needs --test <test file>");
    process.exit(2);
  }
  if (options.json && !options.check && options.test.length === 0) {
    console.error("error: --json is only valid with --check or --test");
    process.exit(1);
  }

  checkDialect(options);

  // Decompile mode
  if (options.decompileLib) {
    decompileLibMode(options);
    return;
  }

  // Import CODESYS library mode
  if (options.importLib) {
    await importLibMode(options);
    return;
  }

  // Multi-library compilation mode
  if (options.compileLibs !== undefined) {
    compileLibrariesMode(options);
    return;
  }

  // Library compilation mode
  if (options.compileLib) {
    compileLibraryMode(options);
    return;
  }

  // List test cases (no g++, no execution)
  if (options.listTests) {
    runListTestsMode(options);
    return;
  }

  // Test mode
  if (options.test.length > 0) {
    runTestMode(options);
    return;
  }

  if (options.inputs.length === 0) {
    console.error("Error: No input file specified");
    console.error('Run "strucpp --help" for usage information');
    process.exit(1);
  }

  const names = sourceNames(options.inputs);
  const primaryInput = options.inputs[0]!;
  const inputPath = resolve(primaryInput);
  if (options.output !== undefined && /\.hpp$/i.test(options.output)) {
    console.error(
      `error: -o names the C++ file, and '${options.output}' is a header's name: the header is written beside the C++ as .hpp`,
    );
    process.exit(2);
  }
  const outputs = compileOutputs(primaryInput, options.output, options.build);
  const outputPath = outputs.cpp;
  refuseOverwrite(
    [...options.inputs, ...options.dialectFiles],
    [outputPath, outputs.header, ...Object.values(outputs.build ?? {})],
  );

  // The #include directive names the header
  const headerFileName = basename(outputs.header);

  let source: string;
  try {
    source = readFileSync(inputPath, "utf-8");
  } catch {
    console.error(`Error: Cannot read input file: ${inputPath}`);
    process.exit(1);
  }

  // Read additional source files
  const additionalSources: Array<{
    source: string;
    fileName: string;
    globalListName?: string;
  }> = [];
  for (const [k, extra] of options.inputs.slice(1).entries()) {
    const extraPath = resolve(extra);
    try {
      additionalSources.push(
        withGlobalListName(options, extra, {
          source: readFileSync(extraPath, "utf-8"),
          fileName: names[k + 1]!,
        }),
      );
    } catch {
      console.error(`Error: Cannot read input file: ${extraPath}`);
      process.exit(1);
    }
  }

  const libraryWarnings: CompileError[] = [];
  const libraries = loadLibraries(options, libraryWarnings, (message) => {
    console.error(message);
    process.exit(1);
  });
  const compileOptions: Partial<CompileOptions> = {
    debug: options.debug,
    strict: options.strict,
    ...dialectCompileOptions(options),
    lineMapping: options.lineMapping,
    lineDirectives: options.lineDirectives,
    sourceComments: options.sourceComments,
    optimizationLevel: options.optimizationLevel,
    headerFileName,
    cppFileName: basename(outputPath),
    fileName: names[0]!,
    ...(options.build && definesThreaded(options.cxxFlags)
      ? { threaded: true }
      : {}),
    ...withGlobalListName(options, primaryInput, {}, true),
  };
  if (additionalSources.length > 0) {
    compileOptions.additionalSources = additionalSources;
  }
  if (libraries !== undefined) compileOptions.libraries = libraries;
  if (Object.keys(options.defines).length > 0) {
    compileOptions.globalConstants = options.defines;
  }

  const fileLabel =
    options.inputs.length > 1
      ? `${options.inputs.length} files`
      : basename(inputPath);
  console.log(`Compiling ${fileLabel}...`);

  const result = compile(source, compileOptions);
  result.errors = withDefaultLibraryNotes(result.errors, options);
  result.warnings.unshift(...libraryWarnings);

  const diagSources: DiagnosticSource[] = [
    { fileName: names[0]!, source },
    ...additionalSources,
  ];

  if (!result.success) {
    console.error("\nCompilation failed:\n");
    printDiagnostics(result.errors, diagSources);
    printDiagnostics(result.warnings, diagSources, "warn");
    process.exit(1);
  }

  printDiagnostics(result.warnings, diagSources, "warn");

  try {
    writeFileSync(outputPath, result.cppCode, "utf-8");
    console.log(`Output written to ${outputPath}`);

    if (result.headerCode) {
      writeFileSync(outputs.header, result.headerCode, "utf-8");
      console.log(`Header written to ${outputs.header}`);
    }
  } catch {
    console.error(`Error: Cannot write output file: ${outputPath}`);
    process.exit(1);
  }

  console.log("Compilation successful!");

  // --build: generate main.cpp and invoke g++
  if (outputs.build !== undefined) {
    ensureCompilersAvailable(options, true);

    if (!result.ast || !result.projectModel) {
      console.error("Error: AST/ProjectModel not available for --build");
      process.exit(1);
    }

    const outputDir = dirname(outputPath);
    const {
      main: mainCppPath,
      object: isoclineObjPath,
      binary: binaryPath,
    } = outputs.build;

    // Resolve runtime include dir (auto-discovery + --cxx-flags fallback)
    const runtimeIncludeDir = findRuntimeIncludeDir(options.cxxFlags);
    if (!runtimeIncludeDir) {
      console.error(
        "Error: Could not locate runtime include directory.\n" +
          '  Use --cxx-flags "-I/path/to/runtime/include" to specify it.',
      );
      process.exit(1);
    }

    // Derive repl dir as sibling of include dir (runtime/include -> runtime/repl)
    const replDir = resolve(dirname(runtimeIncludeDir), "repl");
    if (!existsSync(resolve(replDir, "isocline.h"))) {
      console.error(
        `Error: REPL runtime not found at ${replDir}\n` +
          "  Expected runtime/repl/ as sibling of runtime/include/.",
      );
      process.exit(1);
    }

    console.log("Generating REPL harness...");
    const mainCppCode = generateReplMain(result.ast, result.projectModel, {
      headerFileName,
      stSource: source,
      cppCode: result.cppCode,
      headerCode: result.headerCode,
      ...(options.lineMapping
        ? { lineMap: result.lineMap, headerLineMap: result.headerLineMap }
        : {}),
      ...(result.symbolTables ? { symbolTables: result.symbolTables } : {}),
    });
    try {
      writeFileSync(mainCppPath, mainCppCode, "utf-8");
    } catch (e) {
      cannotWrite("write output file", mainCppPath, e);
    }
    console.log(`REPL main written to ${mainCppPath}`);

    // Step 1: Compile isocline.c as C (uses execFileSync to avoid shell injection)
    console.log("Compiling isocline...");
    try {
      execFileSync(
        options.cc,
        [
          "-c",
          "-std=c11",
          `-I${replDir}`,
          resolve(replDir, "isocline.c"),
          "-o",
          isoclineObjPath,
        ],
        { stdio: "inherit" },
      );
    } catch (err: unknown) {
      const exitCode = (err as { status?: number }).status;
      console.error(
        `Error: C compilation of isocline failed (exit code ${exitCode ?? "unknown"}).`,
      );
      console.error(
        "Ensure a C compiler is available or specify one with --cc.",
      );
      process.exit(1);
    }

    // Step 2: Compile C++ and link with isocline.o (uses execFileSync to avoid shell injection)
    const gppArgs = [
      `-std=${GENERATED_CXX_STD}`,
      // Pointer punning is valid IEC; the runtime marks its types
      // may_alias, and this covers anything it cannot mark.
      "-fno-strict-aliasing",
      `-I${runtimeIncludeDir}`,
      `-I${replDir}`,
      `-I${outputDir}`,
      ...(options.optimizationLevel > 0
        ? [`-O${options.optimizationLevel}`]
        : []),
      ...splitCxxFlags(options.cxxFlags),
      // The language is given: -o may have any extension
      "-x",
      "c++",
      mainCppPath,
      outputPath,
      "-x",
      "none",
      isoclineObjPath,
      "-o",
      binaryPath,
    ];

    console.log(`Building binary: ${basename(binaryPath)}`);
    try {
      execFileSync(options.gpp, gppArgs, {
        stdio: "inherit",
        env: getCxxEnv(),
      });
      console.log(`Binary built: ${binaryPath}`);
      console.log(`Run it with: ${binaryPath}`);
    } catch (err: unknown) {
      const exitCode = (err as { status?: number }).status;
      console.error(
        `Error: g++ compilation failed (exit code ${exitCode ?? "unknown"}).`,
      );
      console.error("Check the compiler output above for details.");
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error(
    err instanceof Error ? (err.stack ?? err.message) : String(err),
  );
  process.exit(1);
});
