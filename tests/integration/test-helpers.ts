/**
 * Shared test helpers for C++ integration tests.
 *
 * Provides precompiled header (PCH) creation and g++ compilation wrappers
 * to avoid redundant header parsing across ~120 g++ invocations.
 */

import { execSync, spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { compile } from "../../src/index.js";
import { GENERATED_CXX_STD } from "../../src/backend/cxx-standard.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import {
  generateTestMain,
  buildPOUInfoFromAST,
} from "../../src/backend/test-main-gen.js";
import { uppercaseSource } from "../../src/frontend/lexer.js";
import { resolveDialect } from "../../src/dialect.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";

/** Resolved path to the C++ runtime headers */
export const RUNTIME_INCLUDE_PATH = path.resolve(
  __dirname,
  "../../src/runtime/include",
);

/**
 * The C++ standard every integration test compiles at.
 *
 * Pinned here rather than spelled out per call site: `cli.ts` builds the
 * generated code at c++17, so a site at another standard tests code the shipped
 * compiler never builds. The runtime headers alone stay C++14-clean
 * (runtime-signatures.test.ts).
 */
export const CXX_STD = GENERATED_CXX_STD;

/** Resolved path to the REPL support files (isocline, etc.) */
/** Resolved path to the REPL support files (isocline, etc.) */
export const REPL_PATH = path.resolve(__dirname, "../../src/runtime/repl");

/** How long a compiled test program may run before it is killed. */
export const PROGRAM_TIMEOUT_MS = 10_000;

export interface RunProgramOptions {
  args?: readonly string[];
  /** Milliseconds before the program is killed; PROGRAM_TIMEOUT_MS by default. */
  timeout?: number;
  env?: NodeJS.ProcessEnv;
  input?: string;
  cwd?: string;
}

/**
 * The coreutils `timeout` command, when the platform has one. Not on Windows:
 * Node ends the program itself at its deadline, and Git's `timeout` makes each run slower.
 */
const TIMEOUT_BINARY: string | undefined = (() => {
  if (process.platform === "win32") return undefined;
  try {
    return spawnSync("timeout", ["--version"], { stdio: "ignore" }).status === 0
      ? "timeout"
      : undefined;
  } catch {
    return undefined;
  }
})();

/** The first start of a new program can wait this long for the antivirus on Windows (up to 16 s seen). */
const WINDOWS_START_MS = 60_000;

/**
 * The deadline of a program: longer on Windows, but for one of under a second,
 * which a test of the deadline itself asks for.
 */
function programTimeout(options: RunProgramOptions): number {
  const timeout = options.timeout ?? PROGRAM_TIMEOUT_MS;
  return process.platform === "win32" && timeout >= 1000
    ? Math.max(timeout, WINDOWS_START_MS)
    : timeout;
}

/**
 * Like runProgram, for a program whose non-zero exit is expected: its output,
 * exit status and whether it had to be killed at the timeout.
 */
export function runProgramRaw(
  executable: string,
  options: RunProgramOptions = {},
): {
  stdout: string;
  stderr: string;
  status: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
} {
  const timeout = programTimeout(options);
  const args = [...(options.args ?? [])];
  const spawnOptions = {
    encoding: "utf-8" as const,
    killSignal: "SIGKILL" as const,
    env: options.env ?? process.env,
    cwd: options.cwd,
    input: options.input,
    maxBuffer: 64 * 1024 * 1024,
  };
  // Coreutils `timeout` outlives the test runner: if the runner itself is
  // killed while a program loops, `timeout` still ends it
  const result =
    TIMEOUT_BINARY === undefined
      ? spawnSync(executable, args, { ...spawnOptions, timeout })
      : spawnSync(
          TIMEOUT_BINARY,
          ["-k", "1", (timeout / 1000).toFixed(3), executable, ...args],
          { ...spawnOptions, timeout: timeout + 5000 },
        );
  const error = result.error as NodeJS.ErrnoException | undefined;
  // A program on Windows ends its lines with CR LF
  const lines = (text: string | null | undefined): string =>
    (text ?? "").replace(/\r\n/g, "\n");
  return {
    stdout: lines(result.stdout),
    stderr: lines(result.stderr),
    status: result.status,
    signal: result.signal,
    timedOut:
      error?.code === "ETIMEDOUT" ||
      result.status === 124 ||
      result.status === 137,
  };
}

/**
 * Run a compiled program with a hard timeout, killing it (SIGKILL) when the
 * timeout passes: a program that loops cannot outlive its test. Throws on a
 * timeout or a non-zero exit, with the program's output in the message.
 */
export function runProgram(
  executable: string,
  options: RunProgramOptions = {},
): string {
  const run = runProgramRaw(executable, options);
  const name = path.basename(executable);
  if (run.timedOut) {
    throw new Error(
      `Program ${name} did not finish within ${programTimeout(options)} ms and was killed`,
    );
  }
  if (run.status !== 0 || run.signal !== null) {
    const output = `${run.stdout}${run.stderr}`.trim();
    throw new Error(
      `Program ${name} exited with ${run.status ?? run.signal ?? "no status"}${output === "" ? "" : `:\n${output}`}`,
    );
  }
  return run.stdout;
}

/** Run a program and return its stdout and stderr together, as `2>&1` does. */
export function runProgramMerged(
  executable: string,
  options: RunProgramOptions = {},
): string {
  const run = runProgramRaw(executable, options);
  const name = path.basename(executable);
  if (run.timedOut) {
    throw new Error(
      `Program ${name} did not finish within ${programTimeout(options)} ms and was killed`,
    );
  }
  const output = `${run.stdout}${run.stderr}`;
  if (run.status !== 0 || run.signal !== null) {
    throw new Error(
      `Program ${name} exited with ${run.status ?? run.signal ?? "no status"}${output.trim() === "" ? "" : `:\n${output.trim()}`}`,
    );
  }
  return output;
}

/** Header content for the precompiled header */
export const PCH_INCLUDES = `#pragma once
#include "iec_types.hpp"
#include "iec_var.hpp"
#include "iec_array.hpp"
#include "iec_located.hpp"
#include "iec_std_lib.hpp"
#include "iec_enum.hpp"
#include "iec_struct.hpp"
#include "iec_memory.hpp"
#include "iec_string.hpp"
#include "iec_wstring.hpp"
#include <array>
#include <cstddef>
#include <string>
#include <iostream>
#include <cstring>
`;

/**
 * Check if g++ is available on the system.
 */
export const hasGpp = (() => {
  try {
    execSync("which g++", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/**
 * On macOS, newer Xcode CLT versions move libc++ headers to the SDK.
 * Returns an env object with CPLUS_INCLUDE_PATH set, or undefined.
 */
export const cxxEnv: Record<string, string> | undefined = (() => {
  if (process.platform !== "darwin") return undefined;
  try {
    const sdkPath = execSync("xcrun --show-sdk-path", {
      encoding: "utf-8",
    }).trim();
    const cxxInclude = path.join(sdkPath, "usr", "include", "c++", "v1");
    if (fs.existsSync(cxxInclude)) {
      return { ...process.env, CPLUS_INCLUDE_PATH: cxxInclude };
    }
  } catch {
    /* xcrun not available */
  }
  return undefined;
})();

/**
 * Check if cc (C compiler) is available on the system.
 */
export const hasCc = (() => {
  try {
    execSync("which cc", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/**
 * Create a precompiled header in the given temp directory.
 * Returns the path to the .hpp file (g++ finds the .gch automatically).
 */
export function createPCH(tempDir: string): string {
  const pchHppPath = path.join(tempDir, "strucpp_pch.hpp");
  const pchGchPath = pchHppPath + ".gch";

  fs.writeFileSync(pchHppPath, PCH_INCLUDES);
  execSync(
    `g++ -std=${CXX_STD} -x c++-header -I"${RUNTIME_INCLUDE_PATH}" "${pchHppPath}" -o "${pchGchPath}" 2>&1`,
    { encoding: "utf-8", env: cxxEnv },
  );

  return pchHppPath;
}

export interface CompileWithGppOptions {
  tempDir: string;
  pchPath: string;
  headerCode: string;
  cppCode: string;
  testName: string;
  /** If true, only check syntax (no linking/output binary). Default: true */
  syntaxOnly?: boolean;
  /** Extra g++ flags, e.g. ['-O0', '-O2'] */
  extraFlags?: string[];
  /** Extra -I include paths */
  extraIncludes?: string[];
  /** Extra object files to link */
  extraObjects?: string[];
  /** Custom main() code to append. If not provided, a default main is appended for syntax-only. */
  mainCode?: string;
}

/**
 * MinGW's g++ has no sanitizer libraries. There UBSan traps, which needs none,
 * and an ASan asked for beside it is left out with a note. A build that asks
 * for ASan alone keeps its flag, and fails to link.
 */
export function platformSanitizerFlags(
  flags: string[],
  platform: string = process.platform,
): string[] {
  const prefix = "-fsanitize=";
  const checks = flags
    .filter((f) => f.startsWith(prefix))
    .flatMap((f) => f.slice(prefix.length).split(","));
  if (platform !== "win32" || !checks.includes("undefined")) return flags;
  if (checks.includes("address")) {
    console.warn("AddressSanitizer is not available here: memory not checked");
  }
  return [
    ...flags.filter(
      (f) => !f.startsWith(prefix) && !f.startsWith("-fno-sanitize-recover"),
    ),
    "-fsanitize=undefined",
    "-fsanitize-trap=undefined",
  ];
}

export interface CompileResult {
  success: boolean;
  error?: string;
  outputPath?: string;
}

/**
 * Compile generated C++ code with g++, using the precompiled header.
 */
export function compileWithGpp(opts: CompileWithGppOptions): CompileResult {
  const {
    tempDir,
    pchPath,
    headerCode,
    cppCode,
    testName,
    syntaxOnly = true,
    extraFlags = [],
    extraIncludes = [],
    extraObjects = [],
    mainCode,
  } = opts;

  const headerPath = path.join(tempDir, "generated.hpp");
  const cppPath = path.join(tempDir, `${testName}.cpp`);

  fs.writeFileSync(headerPath, headerCode);

  let fullCpp: string;
  if (mainCode !== undefined) {
    fullCpp = `${cppCode}\n\n${mainCode}\n`;
  } else {
    fullCpp = `${cppCode}\n\nint main() {\n    return 0;\n}\n`;
  }
  fs.writeFileSync(cppPath, fullCpp);

  const includeFlags = [
    `-include "${pchPath}"`,
    `-I"${RUNTIME_INCLUDE_PATH}"`,
    `-I"${tempDir}"`,
    ...extraIncludes.map((p) => `-I"${p}"`),
  ].join(" ");

  const flagsStr = platformSanitizerFlags(extraFlags).join(" ");
  const objectsStr = extraObjects.map((o) => `"${o}"`).join(" ");

  try {
    if (syntaxOnly) {
      execSync(
        `g++ -std=${CXX_STD} -fsyntax-only ${includeFlags} ${flagsStr} "${cppPath}" 2>&1`,
        { encoding: "utf-8", env: cxxEnv },
      );
      return { success: true };
    } else {
      const binPath = path.join(tempDir, testName);
      execSync(
        `g++ -std=${CXX_STD} ${includeFlags} ${flagsStr} "${cppPath}" ${objectsStr} -o "${binPath}" 2>&1`,
        { encoding: "utf-8", env: cxxEnv },
      );
      return { success: true, outputPath: binPath };
    }
  } catch (error) {
    const execError = error as {
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    return {
      success: false,
      error:
        execError.stdout ||
        execError.stderr ||
        execError.message ||
        "Unknown error",
    };
  }
}

export interface CompileAndRunOptions {
  tempDir: string;
  pchPath: string;
  headerCode: string;
  cppCode: string;
  testName: string;
  mainCode: string;
  extraFlags?: string[];
  extraIncludes?: string[];
  extraObjects?: string[];
  timeout?: number;
}

/**
 * Compile and run a standalone C++ binary. Returns stdout output (trimmed).
 */
export function compileAndRunStandalone(opts: CompileAndRunOptions): string {
  const result = compileWithGpp({
    ...opts,
    syntaxOnly: false,
  });
  if (!result.success) {
    throw new Error(`g++ compilation failed: ${result.error}`);
  }

  return runProgram(result.outputPath, {
    timeout: opts.timeout ?? 5000,
  }).trim();
}

/**
 * Pre-compile isocline.c for REPL tests. Returns path to the .o file.
 */
export function precompileIsocline(tempDir: string): string {
  const objPath = path.join(tempDir, "isocline.o");
  execSync(
    `cc -c -std=c11 -I"${REPL_PATH}" "${path.join(REPL_PATH, "isocline.c")}" -o "${objPath}" 2>&1`,
    { encoding: "utf-8" },
  );
  return objPath;
}

// ============================================================================
// End-to-end test pipeline for test runner integration tests
// ============================================================================

export interface RunE2ETestPipelineOptions {
  sourceST: string;
  testST: string;
  testFileName?: string;
  isTestBuild?: boolean;
  tempDirPrefix?: string;
  /** Additional compile options passed to compile() */
  compileOptions?: Record<string, unknown>;
  /** Hand the source AST to the test file's analysis, as the CLI does. */
  passSourceAst?: boolean;
  /** Feature changes (`+name`) of the run, applied to the test file's analysis as the CLI does. */
  testFeatures?: string[];
  /** Extra g++ flags (e.g. `-DSTRUCPP_THREADED`, `-pthread`). */
  cxxFlags?: string[];
}

/**
 * End-to-end helper: compile source + test, build binary, run and return output.
 * Shared across test-runner, test-mock-runner, and st-validation integration tests.
 */
export function runE2ETestPipeline(opts: RunE2ETestPipelineOptions): {
  stdout: string;
  exitCode: number;
} {
  const {
    sourceST,
    testST,
    testFileName = "test.st",
    isTestBuild = false,
    tempDirPrefix = "strucpp-test-",
  } = opts;

  // 1. Compile source
  const result = compile(sourceST, {
    headerFileName: "generated.hpp",
    isTestBuild,
    ...opts.compileOptions,
  });
  if (!result.success) {
    throw new Error(
      `Source compilation failed: ${result.errors.map((e) => e.message).join(", ")}`,
    );
  }

  // 2. Build POU info
  const { pous } = result.ast ? buildPOUInfoFromAST(result.ast) : { pous: [] };

  // 3. Parse test file (uppercase to match case-insensitive ST semantics)
  const testDialect =
    opts.testFeatures !== undefined
      ? resolveDialect({ features: opts.testFeatures })
      : undefined;
  const parseResult = parseTestFile(
    uppercaseSource(testST),
    testFileName,
    testDialect,
  );
  if (parseResult.errors.length > 0) {
    throw new Error(
      `Test parse failed: ${parseResult.errors.map((e) => e.message).join(", ")}`,
    );
  }

  // 3b. Semantic analysis of test file
  if (parseResult.testFile && result.symbolTables) {
    const analysisResult = analyzeTestFile(
      parseResult.testFile,
      result.symbolTables,
      opts.passSourceAst === true ? result.ast : undefined,
      testDialect,
      undefined,
      result.symbolTables?.resolvedLibraries ?? result.resolvedLibraries,
    );
    if (analysisResult.errors.length > 0) {
      throw new Error(
        `Test semantic analysis failed: ${analysisResult.errors.map((e) => e.message).join(", ")}`,
      );
    }
  }

  // 4. Generate test_main.cpp
  const testMainCpp = generateTestMain([parseResult.testFile!], {
    headerFileName: "generated.hpp",
    pous,
    isTestBuild,
    ast: result.ast,
    ...(result.symbolTables ? { symbolTables: result.symbolTables } : {}),
    libraryArchives: result.resolvedLibraries,
    fbInit: opts.compileOptions?.features?.includes("+fb_init") === true,
    fbExit: opts.compileOptions?.features?.includes("+fb_exit") === true,
  });

  // 5. Write to temp dir and compile
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), tempDirPrefix));
  try {
    fs.writeFileSync(path.join(tempDir, "generated.hpp"), result.headerCode);
    fs.writeFileSync(path.join(tempDir, "generated.cpp"), result.cppCode);
    fs.writeFileSync(path.join(tempDir, "test_main.cpp"), testMainCpp);

    const binaryPath = path.join(tempDir, "test_runner");

    const gppCommand = [
      "g++",
      `-std=${CXX_STD}`,
      `-I${RUNTIME_INCLUDE_PATH}`,
      `-I${tempDir}`,
      ...(opts.cxxFlags ?? []),
      path.join(tempDir, "test_main.cpp"),
      path.join(tempDir, "generated.cpp"),
      "-o",
      binaryPath,
    ].join(" ");

    try {
      execSync(gppCommand, {
        encoding: "utf-8",
        stdio: ["pipe", "pipe", "pipe"],
        env: cxxEnv,
      });
    } catch (err: unknown) {
      const execErr = err as { stderr?: string; message?: string };
      throw new Error(
        `g++ compilation failed:\n${execErr.stderr || execErr.message || "Unknown error"}`,
      );
    }

    // 6. Run binary
    const run = runProgramRaw(binaryPath, { timeout: 10000 });
    if (run.timedOut) {
      throw new Error(
        `Program test_runner did not finish within ${programTimeout({ timeout: 10000 })} ms and was killed`,
      );
    }
    // A program killed by a signal (not the deadline, which throws) is
    // exit code 1, as execSync reported it
    const crashed = run.status === null || run.status >= 128;
    return { stdout: run.stdout, exitCode: crashed ? 1 : run.status };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
