// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Test Main Generator
 *
 * Generates test_main.cpp from parsed test files and compiled source.
 * Each TEST block becomes a bool test_N(TestContext&) function.
 * The generated main() registers all tests and calls runner.run().
 *
 * All ST→C++ translation is delegated to TestCodeGenerator (which extends
 * the production CodeGenerator) to avoid divergence. Only test-specific
 * logic (asserts, mocks, setup/teardown, runner registration) lives here.
 */

import { collectCMacros } from "./c-macros.js";
import type { SourceSpan } from "../types.js";
import { globalCppName, withGlobalCppNames } from "./global-naming.js";
import {
  archivesWithCppNames,
  globalCppNamesOf,
  libraryCppNames,
  renamePouReferencesInTests,
} from "./pou-naming.js";
import type {
  TestFile,
  TestCase,
  TestStatement,
  AssertCall,
  SetupBlock,
  TeardownBlock,
  MockFBStatement,
  MockFunctionStatement,
  MockVerifyCalledStatement,
  MockVerifyCallCountStatement,
} from "../testing/test-model.js";
import type {
  CompilationUnit,
  FunctionDeclaration,
  VarBlock,
  TypeReference,
  VarDeclaration,
  Statement,
  Expression,
  MockStatement,
  TypeDeclaration,
  VariableExpression,
  ForStatement,
  FunctionCallExpression,
  BinaryExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { translateIECString } from "./codegen-utils.js";
import type { SymbolTables } from "../semantic/symbol-table.js";
import { withYieldedFunctions } from "../library/yield-library.js";
import { applyTestTypeDefaults } from "../frontend/type-defaults.js";
import { replaceStretches } from "../frontend/source-scanner.js";
import { declaredPouNames } from "./pou-naming.js";
import {
  nameSpelling,
  spellingsOf,
  testFileSpellings,
} from "../semantic/declared-spellings.js";
import { functionMockName } from "./library-mock-hooks.js";
import { TestCodeGenerator } from "./test-codegen.js";
import { TypeCodeGenerator } from "./type-codegen.js";
import { lowerTestFileLibraryNamespaces } from "../semantic/library-namespaces.js";
import { resolveTestFileArrayBounds } from "../semantic/test-file-bounds.js";
import {
  FEATURES,
  IEC_PROFILE,
  featureRefusalMessage,
  hasFeature,
  profilesWithFeature,
} from "../dialect.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { bundledForms } from "../library/bundled-forms.js";
import { markTestFileBitConversions } from "../semantic/bit-conversions.js";
import type { CompileError } from "../types.js";

/** The operator each comparing assertion stands for, and how its message words it. */
const ASSERT_RELATIONS: Readonly<
  Partial<
    Record<
      AssertCall["assertType"],
      { operator: BinaryExpression["operator"]; text: string }
    >
  >
> = {
  ASSERT_EQ: { operator: "=", text: " expected " },
  ASSERT_NEQ: { operator: "<>", text: " should not equal " },
  ASSERT_GT: { operator: ">", text: " expected > " },
  ASSERT_LT: { operator: "<", text: " expected < " },
  ASSERT_GE: { operator: ">=", text: " expected >= " },
  ASSERT_LE: { operator: "<=", text: " expected <= " },
};

/**
 * Thrown by generateTestMain when code generation refused a construct in a
 * test file (a malformed call the analysis let through): the C++ would not
 * be the test as written. `errors` locates each one.
 */
export class TestMainCodegenError extends Error {
  readonly errors: CompileError[];

  constructor(errors: CompileError[]) {
    super(errors.map((e) => e.message).join("\n"));
    this.name = "TestMainCodegenError";
    this.errors = errors;
  }
}

/**
 * Information about a POU (Program Organization Unit) from compilation.
 */
export interface POUInfo {
  name: string;
  kind: "program" | "functionBlock" | "function";
  /** C++ class name (e.g., "Program_Counter" for programs, "Debounce" for FBs) */
  cppClassName: string;
  /** Variable declarations with types */
  variables: Map<string, string>; // name → IEC type name
}

/**
 * Information about a function for mock dispatch generation.
 * @deprecated Use `ast` option instead — FunctionInfo loses maxLength, blockType, and VAR_OUTPUT info.
 */
export interface FunctionInfo {
  name: string;
  returnType: string;
  parameters: Array<{ name: string; type: string }>;
}

/**
 * Options for test main generation.
 */
export interface TestMainGenOptions {
  /** Header filename to include */
  headerFileName: string;
  /** Known POUs from the source compilation */
  pous: POUInfo[];
  /** Whether this is a test build (enables mock infrastructure) */
  isTestBuild?: boolean;
  /** Source AST — primary way to pass type and function info (preferred over `functions`) */
  ast?: CompilationUnit;
  /** Feature fb_init is on: a SETUP instance's FB_init runs in setup(). */
  fbInit?: boolean;
  /** Feature fb_exit: `__DELETE` in the test file runs FB_exit. */
  fbExit?: boolean;
  /** Resolved library archives (stdlib + user) — used to register FB types */
  libraryArchives?: StlibArchive[];
  /** The source analysis' symbol tables: a library base resolves in its archive's library. */
  symbolTables?: SymbolTables;
  /** Given each warning of the test files' code generation. */
  onWarning?: (warning: CompileError) => void;
  /**
   * Known functions for mock dispatch generation.
   * @deprecated Use `ast` instead for correct type resolution.
   */
  functions?: FunctionInfo[];
}

/**
 * Build POUInfo from a CompilationUnit AST.
 * Shared helper used by CLI, integration tests, and validation suite.
 */
export function buildPOUInfoFromAST(ast: CompilationUnit): {
  pous: POUInfo[];
} {
  const pous: POUInfo[] = [];

  for (const prog of ast.programs) {
    const vars = new Map<string, string>();
    for (const block of prog.varBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          vars.set(name, decl.type.name);
        }
      }
    }
    pous.push({
      name: prog.name,
      kind: "program",
      cppClassName: `Program_${prog.name}`,
      variables: vars,
    });
  }

  for (const fb of ast.functionBlocks) {
    const vars = new Map<string, string>();
    for (const block of fb.varBlocks) {
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          vars.set(name, decl.type.name);
        }
      }
    }
    pous.push({
      name: fb.name,
      kind: "functionBlock",
      cppClassName: fb.name,
      variables: vars,
    });
  }

  for (const func of ast.functions) {
    pous.push({
      name: func.name,
      kind: "function",
      cppClassName: func.name,
      variables: new Map(),
    });
  }

  return { pous };
}

/** The TYPEs hoisted from every test file; two files may not hoist the same name. */
function collectTestInlineTypes(testFiles: TestFile[]): TypeDeclaration[] {
  const byName = new Map<string, string>();
  const types: TypeDeclaration[] = [];
  for (const testFile of testFiles) {
    for (const type of testFile.inlineTypes ?? []) {
      const other = byName.get(type.name);
      if (other !== undefined) {
        throw new Error(
          `Test files '${other}' and '${testFile.fileName}' both generate the ` +
            `type name '${type.name}'; rename one of the files.`,
        );
      }
      byName.set(type.name, testFile.fileName);
      types.push(type);
    }
  }
  return types;
}

/**
 * Generate the test_main.cpp source code.
 *
 * @param testFiles - Parsed test files
 * @param options - Generation options
 * @returns The generated C++ source code
 */
export function generateTestMain(
  testFiles: TestFile[],
  options: TestMainGenOptions,
): string {
  // Globals keep the C++ names the program's code generation gave them.
  return withGlobalCppNames(
    options.ast ? globalCppNamesOf(options.ast) : new Map(),
    () => emitTestMain(testFiles, options),
  );
}

/** {@link generateTestMain} under the program's global C++ names. */
function emitTestMain(
  testFiles: TestFile[],
  options: TestMainGenOptions,
): string {
  const lines: string[] = [];
  // A test file generated without analysis still lowers its library names
  // and array bounds, as a POU's are.
  {
    const boundErrors: CompileError[] = [];
    for (const tf of testFiles) {
      if (tf.libraryNamespacesLowered !== true) {
        const dialect = tf.dialect;
        if (
          dialect !== undefined &&
          !hasFeature(dialect.features, FEATURES.bit_conversions_by_value)
        ) {
          markTestFileBitConversions(tf);
        }
        const errors = lowerTestFileLibraryNamespaces(
          tf,
          options.ast,
          options.libraryArchives ?? [],
          {
            enabled: hasFeature(dialect?.features, FEATURES.library_namespaces),
            bundledForms: bundledForms(dialect?.features),
            lowerWhenDisabled: true,
            globalLists: {
              enabled: hasFeature(
                dialect?.features,
                FEATURES.named_global_lists,
              ),
              featureMessage: (construct) =>
                featureRefusalMessage(
                  FEATURES.named_global_lists,
                  construct,
                  dialect
                    ? profilesWithFeature(dialect, FEATURES.named_global_lists)
                    : [],
                ),
            },
            featureMessage: (construct) =>
              featureRefusalMessage(
                FEATURES.library_namespaces,
                construct,
                dialect
                  ? profilesWithFeature(dialect, FEATURES.library_namespaces)
                  : [],
              ),
          },
        );
        boundErrors.push(...errors);
      }
      if (tf.boundsResolved !== true) {
        const diagnostics = resolveTestFileArrayBounds(
          tf,
          options.ast,
          options.libraryArchives ?? [],
          {
            iec3: tf.dialect?.id === IEC_PROFILE.id,
            globalConstants: options.symbolTables?.globalConstants,
            symbolTables: options.symbolTables,
            features: tf.dialect?.features,
            namedGlobalLists: hasFeature(
              tf.dialect?.features,
              FEATURES.named_global_lists,
            ),
          },
        );
        boundErrors.push(
          ...diagnostics.filter((d) => d.severity !== "warning"),
        );
      }
    }
    if (boundErrors.length > 0) throw new TestMainCodegenError(boundErrors);
  }
  // Test code names POUs as the program declares them in ST.
  if (options.ast) {
    // Before the POU renames: the defaults are keyed by the program's own names
    applyTestTypeDefaults(
      options.ast,
      testFiles,
      declaredPouNames(options.ast),
      (upper) => {
        const globals = options.symbolTables?.globalScope;
        const kind = globals?.lookupLocal(upper)?.kind;
        return (
          (kind === "variable" || kind === "constant") &&
          globals?.definedByLibrary(upper) === true
        );
      },
    );
    renamePouReferencesInTests(options.ast, testFiles);
  }
  // A fault names a variable as the project, a library or a test file declares it
  let spelling =
    options.ast !== undefined ? spellingsOf(options.ast) : undefined;
  for (const tf of testFiles) spelling = testFileSpellings(tf, spelling);
  // The spellings of each library enumeration's library, by its C++ name
  const librarySpellings = new Map(
    (options.libraryArchives ?? []).flatMap(({ manifest }) =>
      manifest.types
        .filter((t) => t.kind === "enum")
        .map((t): [string, Readonly<Record<string, string>>] => [
          (t.cppName ?? t.name).toUpperCase(),
          manifest.spellings ?? {},
        ]),
    ),
  );
  for (const t of options.ast?.types ?? []) {
    librarySpellings.delete(t.name.toUpperCase());
  }
  const testCodegen = new TestCodeGenerator(
    options.pous,
    {
      fbInit: options.fbInit === true,
      fbExit: options.fbExit === true,
      spellings: (upper, owner) =>
        librarySpellings.get(owner?.toUpperCase() ?? "")?.[upper] ??
        nameSpelling(spelling, upper),
    },
    options.symbolTables,
  );
  const inlineTypes = collectTestInlineTypes(testFiles);

  // Initialize type sets from AST if provided
  if (options.ast) {
    testCodegen.initFromAST({
      ...options.ast,
      types: [...options.ast.types, ...inlineTypes],
    });
  }

  // Register library metadata (FB types, field mappings, enum/struct types)
  if (options.libraryArchives) {
    testCodegen.registerLibraryArchives(
      archivesWithCppNames(
        withYieldedFunctions(options.libraryArchives),
        libraryCppNames(options.libraryArchives),
      ),
    );
  }

  // Includes
  lines.push(`#include "${options.headerFileName}"`);
  lines.push('#include "iec_test.hpp"');
  lines.push("#include <cstring>");
  const afterIncludes = lines.length;
  lines.push("");
  lines.push("using namespace strucpp;");
  lines.push("");

  // List-qualified names of globals a test variable hides (`GVL.x` beside x)
  const aliases = new Map<string, string>();
  for (const tf of testFiles) {
    for (const a of tf.globalListAliases ?? []) {
      const name = globalCppName(a.name);
      aliases.set(a.alias, a.configuration === true ? `${name}.value` : name);
    }
  }
  if (aliases.size > 0) {
    lines.push("namespace strucpp {");
    for (const [alias, target] of aliases) {
      lines.push(`inline auto& ${alias} = ${target};`);
    }
    lines.push("} // namespace strucpp");
    lines.push("");
  }

  // `MAIN.x` of a program the project's code never names: one instance for the run
  const testPrograms = testCodegen.reachProgramsFromTests(
    rootNamesInTests(testFiles),
  );
  if (testPrograms.length > 0) {
    lines.push("namespace strucpp {");
    for (const name of testPrograms) {
      const args = testCodegen.programInstanceArgs(name);
      lines.push(
        `inline Program_${name} ${testCodegen.testProgramInstance(name)}${args !== undefined ? `(${args})` : ""};`,
      );
    }
    lines.push("} // namespace strucpp");
    lines.push("");
  }

  if (inlineTypes.length > 0) {
    lines.push("namespace strucpp {");
    const typeCodegen = new TypeCodeGenerator();
    typeCodegen.useTypeScope([...(options.ast?.types ?? []), ...inlineTypes]);
    lines.push(typeCodegen.emitTypeDeclarations(inlineTypes));
    lines.push("} // namespace strucpp");
    lines.push("");
  }

  // Generate setup structs and test functions for each file
  let testIndex = 0;
  let setupIndex = 0;
  const registrations: Array<{
    fileName: string;
    name: string;
    funcName: string;
    line: number;
  }> = [];

  // Build function declaration map from AST for mock dispatch
  const astFunctionMap = new Map<string, FunctionDeclaration>();
  if (options.ast) {
    for (const func of options.ast.functions) {
      astFunctionMap.set(func.name.toUpperCase(), func);
    }
  }

  // Legacy fallback: build FunctionInfo map if no AST provided
  const legacyFunctionMap = new Map<string, FunctionInfo>();
  if (!options.ast && options.functions) {
    for (const func of options.functions) {
      legacyFunctionMap.set(func.name.toUpperCase(), func);
    }
  }

  // Collect all mocked function names across all test files
  const mockedFunctionNames = new Set<string>();
  const mockedLibraryFunctions = new Set<string>();
  for (const testFile of testFiles) {
    for (const { body } of [testFile.setup, testFile.teardown]
      .filter((block) => block !== undefined)
      .concat(testFile.testCases)) {
      collectMockedFunctions(body, mockedFunctionNames, mockedLibraryFunctions);
    }
  }
  // What each test starts with: the real functions
  const mockResets = [
    ...[...mockedFunctionNames].map((n) => `${n}_dispatch = ${n}_real;`),
    ...[...mockedLibraryFunctions].map(
      (n) => `${functionMockName(n)} = nullptr;`,
    ),
  ];

  // Generate function dispatch declarations for mocked functions
  // These must be inside namespace strucpp since the symbols are defined there
  if (mockedFunctionNames.size > 0) {
    lines.push("namespace strucpp {");
    for (const funcName of mockedFunctionNames) {
      const astFunc = astFunctionMap.get(funcName.toUpperCase());
      if (astFunc) {
        // Use production codegen for correct type resolution
        const sig = testCodegen.generateFunctionSignature(astFunc);
        lines.push(
          `extern ${sig.returnType} ${astFunc.name}_real(${sig.params.join(", ")});`,
        );
        lines.push(
          `extern ${sig.returnType} (*${astFunc.name}_dispatch)(${sig.params.join(", ")});`,
        );
      } else {
        // Legacy fallback
        const func = legacyFunctionMap.get(funcName.toUpperCase());
        if (func) {
          const retType = testCodegen.resolveType(func.returnType);
          const params = func.parameters
            .map((p) => `${testCodegen.resolveType(p.type)} ${p.name}`)
            .join(", ");
          lines.push(`extern ${retType} ${func.name}_real(${params});`);
          lines.push(`extern ${retType} (*${func.name}_dispatch)(${params});`);
        }
      }
    }
    lines.push("} // namespace strucpp");
    lines.push("");
  }

  for (const testFile of testFiles.map(withoutExternals)) {
    // Generate SETUP/TEARDOWN struct if either is present
    let setupStructName: string | undefined;
    if (testFile.setup || testFile.teardown) {
      setupIndex++;
      setupStructName = `TestSetup_${setupIndex}`;
      const gen = new TestFunctionGenerator(
        testCodegen,
        testFile.fileName,
        astFunctionMap,
        testFile.source,
      );
      const structCode = gen.generateSetupStruct(
        setupStructName,
        testFile.setup,
        testFile.teardown,
      );
      lines.push(structCode);
      lines.push("");
    }

    for (const tc of testFile.testCases) {
      testIndex++;
      const funcName = `test_${testIndex}`;
      const gen = new TestFunctionGenerator(
        testCodegen,
        testFile.fileName,
        astFunctionMap,
        testFile.source,
      );
      const code = gen.generateTestFunction(
        funcName,
        tc,
        testFile.setup,
        testFile.teardown,
        setupStructName,
        mockResets,
      );
      lines.push(code);
      lines.push("");
      registrations.push({
        fileName: testFile.fileName,
        name: tc.name,
        funcName,
        line: tc.sourceSpan.startLine,
      });
    }
  }

  // Generate main() with --json flag support
  lines.push("int main(int argc, char* argv[]) {");
  lines.push("    bool json_mode = false;");
  lines.push("    bool progress = false;");
  lines.push("    for (int i = 1; i < argc; i++) {");
  lines.push(
    '        if (strcmp(argv[i], "--json") == 0) json_mode = true;',
    '        if (strcmp(argv[i], "--progress") == 0) progress = true;',
  );
  lines.push("    }");
  lines.push("");

  // Group registrations by file
  const fileGroups = new Map<string, typeof registrations>();
  for (const reg of registrations) {
    if (!fileGroups.has(reg.fileName)) {
      fileGroups.set(reg.fileName, []);
    }
    fileGroups.get(reg.fileName)!.push(reg);
  }

  if (fileGroups.size === 1) {
    // Single file: simple runner
    const [fileName, regs] = [...fileGroups.entries()][0]!;
    lines.push(`    strucpp::TestRunner runner("${escapeString(fileName)}");`);
    lines.push("    runner.set_json_mode(json_mode);");
    lines.push("    runner.set_progress(progress);");
    for (const reg of regs) {
      lines.push(
        `    runner.add("${escapeString(reg.name)}", ${reg.funcName}, ${reg.line});`,
      );
    }
    lines.push("    return runner.run();");
  } else {
    // Multiple files: run multiple runners, accumulate exit code
    lines.push("    int exit_code = 0;");
    for (const [fileName, regs] of fileGroups) {
      lines.push("    {");
      lines.push(
        `        strucpp::TestRunner runner("${escapeString(fileName)}");`,
      );
      lines.push("        runner.set_json_mode(json_mode);");
      lines.push("        runner.set_progress(progress);");
      for (const reg of regs) {
        lines.push(
          `        runner.add("${escapeString(reg.name)}", ${reg.funcName}, ${reg.line});`,
        );
      }
      lines.push("        if (runner.run() != 0) exit_code = 1;");
      lines.push("    }");
    }
    lines.push("    return exit_code;");
  }
  lines.push("}");
  lines.push("");

  const located =
    (severity: "error" | "warning") =>
    (e: {
      message: string;
      line?: number;
      column?: number;
      file?: string;
    }): CompileError => ({
      message: e.message,
      line: e.line ?? 0,
      column: e.column ?? 0,
      severity,
      ...(e.file !== undefined ? { file: e.file } : {}),
    });
  for (const w of testCodegen.collectedWarnings()) {
    options.onWarning?.(located("warning")(w));
  }
  const errors = testCodegen.collectedErrors();
  if (errors.length > 0) {
    throw new TestMainCodegenError(errors.map(located("error")));
  }

  // A test's own names may be C macros too (`INT_MAX`)
  const macros = new Set<string>();
  collectCMacros(lines, macros);
  lines.splice(
    afterIncludes,
    0,
    ...[...macros].sort().map((name) => `#undef ${name}`),
  );
  return lines.join("\n");
}

/**
 * The upper-cased names a test file's SETUP, TEARDOWN and TEST bodies start a
 * variable access or a qualified call with (`MAIN` of `MAIN.x`, `MAIN.fa.M()`).
 */
function rootNamesInTests(testFiles: readonly TestFile[]): Set<string> {
  const names = new Set<string>();
  for (const tf of testFiles) {
    addRootNames(names, tf.setup?.body);
    addRootNames(names, tf.teardown?.body);
    for (const tc of tf.testCases) addRootNames(names, tc.body);
  }
  return names;
}

/** Add to `names` the upper-cased names `value`'s nodes start a variable access or a qualified call with. */
function addRootNames(names: Set<string>, value: unknown): Set<string> {
  const seen = new Set<object>();
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const node = value as { kind?: unknown };
    if (node.kind === "VariableExpression") {
      names.add((node as VariableExpression).name.toUpperCase());
    } else if (node.kind === "FunctionCallExpression") {
      const call = node as FunctionCallExpression;
      names.add(call.functionName.split(".")[0]!.toUpperCase());
    } else if (node.kind === "ForStatement") {
      names.add((node as ForStatement).controlVariable.toUpperCase());
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== "sourceSpan") visit(child);
    }
  };
  visit(value);
  return names;
}

/** `testFile` without its VAR_EXTERNAL blocks: a name they declare is the global's own. */
function withoutExternals(testFile: TestFile): TestFile {
  const own = (blocks: readonly VarBlock[]): VarBlock[] =>
    blocks.filter((b) => b.blockType !== "VAR_EXTERNAL");
  return {
    ...testFile,
    ...(testFile.setup !== undefined
      ? {
          setup: {
            ...testFile.setup,
            varBlocks: own(testFile.setup.varBlocks),
          },
        }
      : {}),
    testCases: testFile.testCases.map((tc) => ({
      ...tc,
      varBlocks: own(tc.varBlocks),
    })),
  };
}

/** Upper-cased names of the variables `varBlocks` declare. */
function declaredNames(varBlocks: readonly VarBlock[]): Set<string> {
  return new Set(
    varBlocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    ),
  );
}

/**
 * Collect the functions the MOCK_FUNCTIONs of a test body replace.
 */
function collectMockedFunctions(
  body: TestStatement[],
  names: Set<string>,
  /** The C++ names of those a library declares. */
  libraryNames: Set<string>,
): void {
  for (const stmt of body) {
    walkAST(stmt, (node) => {
      if (node.kind === "MockFunctionStatement") {
        const mock = node as MockFunctionStatement;
        if (mock.fromLibrary !== undefined) {
          libraryNames.add(mock.fromLibrary.cppName);
        } else names.add(mock.functionName);
      }
    });
  }
}

/**
 * Generates C++ code for a single test function.
 * Delegates all ST→C++ translation to TestCodeGenerator.
 */
class TestFunctionGenerator {
  private testCodegen: TestCodeGenerator;
  private astFunctionMap: Map<string, FunctionDeclaration>;
  private fileName: string;
  private indent = "    ";
  /** What a top-level RETURN returns: `" true"` in a TEST body, nothing in SETUP or TEARDOWN. */
  private returnValueCpp = " true";
  /** The test file's parsed text, by line: spells an assertion's operands as written. */
  private readonly sourceLines: readonly string[] | undefined;

  constructor(
    testCodegen: TestCodeGenerator,
    fileName: string,
    astFunctionMap?: Map<string, FunctionDeclaration>,
    source?: string,
  ) {
    this.testCodegen = testCodegen;
    this.fileName = fileName;
    this.sourceLines = source?.split(/\r\n|\r|\n/);
    this.astFunctionMap =
      astFunctionMap ?? new Map<string, FunctionDeclaration>();
  }

  /**
   * Generate a C++ struct for SETUP/TEARDOWN.
   */
  generateSetupStruct(
    structName: string,
    setup: SetupBlock | undefined,
    teardown?: TeardownBlock,
  ): string {
    const setupVarBlocks = setup?.varBlocks ?? [];
    this.testCodegen.markInitialValues(setupVarBlocks);
    const lines: string[] = [];
    lines.push(`struct ${structName} {`);

    // Configure codegen: no setup prefix in struct context
    this.testCodegen.clearSetupVars();
    // Build scope from setup vars so codegen can detect FB/program invocations
    const varTypes = new Map<string, string>();
    const varTypeRefs = new Map<string, TypeReference>();
    for (const varBlock of setupVarBlocks) {
      for (const decl of varBlock.declarations) {
        for (const name of decl.names) {
          varTypes.set(name, decl.type.name);
          varTypeRefs.set(name, decl.type);
        }
      }
    }
    const setupNames = [...varTypes.keys()].map((n) => n.toUpperCase());
    this.testCodegen.setScopeFromVarTypes(
      varTypes,
      varTypeRefs,
      setupNames,
      setupNames,
    );
    // CONFIGURATION globals named here: pointer members, declared before the
    // SETUP variables whose initial values may read them
    const sharedGlobals = this.testCodegen.reachConfigurationGlobals(
      addRootNames(new Set(), [setupVarBlocks, setup?.body, teardown?.body]),
      declaredNames(setupVarBlocks),
    );
    for (const line of sharedGlobals) lines.push(`    ${line}`);

    // Member variables from SETUP VAR blocks; a fault in an initial value names SETUP
    this.testCodegen.withTestFaultSite("SETUP", () => {
      const stores = this.generateDeclarations(
        lines,
        setupVarBlocks,
        "    ",
        (name) => this.testCodegen.setupDeclarationName(name),
        false,
      );
      if (stores.length > 0) {
        lines.push("", `    ${structName}() {`);
        for (const store of stores) lines.push(`        ${store}`);
        lines.push("    }");
      }
    });
    lines.push("");

    // setup() and teardown() return false when an assertion in them fails;
    // a RETURN ends that block, passing.
    this.returnValueCpp = " true";
    this.testCodegen.setReturnValue("true");
    lines.push("    bool setup(strucpp::TestContext& ctx) {");
    lines.push("        (void)ctx;");
    const savedIndent = this.indent;
    this.indent = "        ";
    this.testCodegen.withTestFaultSite("SETUP", () => {
      // The instances' FB_init, before the body: it binds what the tests use.
      for (const varBlock of setupVarBlocks) {
        for (const decl of varBlock.declarations) {
          if (
            this.testCodegen.sharedInstanceOfType(decl.type.name) !== undefined
          ) {
            continue;
          }
          for (const name of decl.names) {
            const cppName = this.testCodegen.setupDeclarationName(name);
            for (const line of this.testCodegen.emitSetupFbInit(
              decl,
              cppName,
            )) {
              lines.push(`        ${line}`);
            }
          }
        }
      }
      this.generateTestStatements(lines, setup?.body ?? []);
    });
    lines.push("        return true;");
    this.indent = savedIndent;
    lines.push("    }");
    lines.push("");

    // teardown() method
    lines.push("    bool teardown(strucpp::TestContext& ctx) {");
    lines.push("        (void)ctx;");
    if (teardown) {
      this.indent = "        ";
      this.testCodegen.withTestFaultSite("TEARDOWN", () => {
        this.generateTestStatements(lines, teardown.body);
      });
      this.indent = savedIndent;
    }
    lines.push("        return true;");
    lines.push("    }");
    this.testCodegen.setReturnValue(undefined);
    this.testCodegen.reachConfigurationGlobals(new Set(), new Set());

    lines.push("};");
    return lines.join("\n");
  }

  generateTestFunction(
    funcName: string,
    tc: TestCase,
    setup?: SetupBlock,
    _teardown?: TeardownBlock,
    setupStructName?: string,
    mockResets: readonly string[] = [],
  ): string {
    const lines: string[] = [];
    lines.push(`// TEST '${escapeString(tc.name)}'`);
    lines.push(`bool ${funcName}(strucpp::TestContext& ctx) {`);
    // A run-time fault names the test as its task
    lines.push(
      `${this.indent}strucpp::strucpp_set_current_task("TEST '${escapeString(tc.name)}'");`,
    );

    for (const reset of mockResets) lines.push(`${this.indent}${reset}`);

    // Build variable-to-type map for codegen scope (POU invocation detection)
    const varTypes = new Map<string, string>();
    const varTypeRefs = new Map<string, TypeReference>();

    // Include SETUP variables in the type map
    if (setup) {
      for (const varBlock of setup.varBlocks) {
        for (const decl of varBlock.declarations) {
          for (const name of decl.names) {
            varTypes.set(name, decl.type.name);
            varTypeRefs.set(name, decl.type);
          }
        }
      }
    }

    for (const varBlock of tc.varBlocks) {
      for (const decl of varBlock.declarations) {
        for (const name of decl.names) {
          varTypes.set(name, decl.type.name);
          varTypeRefs.set(name, decl.type);
        }
      }
    }

    const setupNames =
      setup?.varBlocks.flatMap((b) =>
        b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
      ) ?? [];
    const ownNames = tc.varBlocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    );
    this.testCodegen.setScopeFromVarTypes(
      varTypes,
      varTypeRefs,
      setupNames,
      ownNames,
    );
    // CONFIGURATION globals the test names, unless a SETUP or TEST variable hides them
    const hidden = declaredNames([
      ...(setup?.varBlocks ?? []),
      ...tc.varBlocks,
    ]);
    for (const line of this.testCodegen.reachConfigurationGlobals(
      addRootNames(new Set(), [tc.varBlocks, tc.body]),
      hidden,
    )) {
      lines.push(`${this.indent}${line}`);
    }

    // If there's a SETUP, create the struct instance and call setup()
    if (setupStructName) {
      lines.push(
        `${this.indent}const strucpp::iec_test_owner<${setupStructName}> __s(new ${setupStructName}());`,
        `${this.indent}${setupStructName}& s = *__s;`,
      );
      // A failed assertion or a run-time fault in SETUP fails the test; TEARDOWN still runs.
      // TEARDOWN after a failed SETUP runs outside the try: a fault there is not run twice
      lines.push(
        `${this.indent}bool __set_up = false;`,
        `${this.indent}try { __set_up = s.setup(ctx); } catch (...) { strucpp::teardown_after_fault(ctx, [&]() { s.teardown(ctx); }); throw; }`,
        `${this.indent}if (!__set_up) { s.teardown(ctx); return false; }`,
      );
      // Track setup var names so we prefix accesses with s.
      const setupVarNames = new Set<string>();
      // A TEST variable named like a SETUP variable hides it in the test
      const own = new Set(
        tc.varBlocks.flatMap((b) =>
          b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
        ),
      );
      if (setup) {
        for (const varBlock of setup.varBlocks) {
          for (const decl of varBlock.declarations) {
            for (const name of decl.names) {
              if (!own.has(name.toUpperCase())) setupVarNames.add(name);
            }
          }
        }
      }
      this.testCodegen.setSetupVars(setupVarNames);
    } else {
      this.testCodegen.clearSetupVars();
    }

    // A RETURN nested in the body (in an IF, a loop) ends the TEST, passing.
    this.testCodegen.setReturnValue("true");

    if (setupStructName) {
      // Wrap body in a lambda so assert failures (return false) don't skip teardown
      // A run-time fault in the body: TEARDOWN runs (a fault of its own is recorded beside it), then the runner reports it
      lines.push(`${this.indent}bool __passed = false;`);
      lines.push(`${this.indent}try { __passed = [&]() -> bool {`);
      const savedIndent = this.indent;
      this.indent += "    ";
      // Locals inside the lambda: a fault in their initialization still runs TEARDOWN
      this.testCodegen.withTestFaultSite("TEST", () => {
        this.generateTestLocals(lines, tc.varBlocks);
        this.generateTestStatements(lines, tc.body);
      });
      lines.push(`${this.indent}return true;`);
      this.indent = savedIndent;
      lines.push(
        `${this.indent}}(); } catch (...) { strucpp::teardown_after_fault(ctx, [&]() { s.teardown(ctx); }); throw; }`,
      );
      lines.push(`${this.indent}const bool __torn_down = s.teardown(ctx);`);
      lines.push(`${this.indent}return __passed && __torn_down;`);
    } else {
      // No teardown: generate body directly with early returns
      this.testCodegen.withTestFaultSite("TEST", () => {
        this.generateTestLocals(lines, tc.varBlocks);
        this.generateTestStatements(lines, tc.body);
      });
      lines.push(`${this.indent}return true;`);
    }
    this.testCodegen.setReturnValue(undefined);
    this.testCodegen.reachConfigurationGlobals(new Set(), new Set());

    lines.push("}");
    return lines.join("\n");
  }

  /**
   * The initial value of an instance of a PROGRAM whose constructor binds its
   * CONFIGURATION globals: built with those, then given the initializer.
   */
  private programInstanceInit(
    decl: VarDeclaration,
    cppType: string,
    ctorArgs: string,
  ): string {
    const init = this.testCodegen.emitInitializer(
      decl.initialValue!,
      cppType,
      decl.type.name,
      decl,
    );
    const head = `strucpp::iec_struct_init<${cppType}>(`;
    return init.startsWith(head)
      ? `strucpp::iec_struct_init_from<${cppType}>(${cppType}(${ctorArgs}), ${init.slice(head.length)}`
      : init;
  }

  /** A TEST's VAR declarations, then each instance's FB_init, which may read any of them. */
  private generateTestLocals(lines: string[], varBlocks: VarBlock[]): void {
    this.testCodegen.markInitialValues(varBlocks);
    const stores = this.generateDeclarations(
      lines,
      varBlocks,
      this.indent,
      (name) => this.testCodegen.localDeclarationName(name),
      true,
    );
    for (const store of stores) lines.push(`${this.indent}${store}`);
    for (const varBlock of varBlocks) {
      for (const decl of varBlock.declarations) {
        if (
          this.testCodegen.sharedInstanceOfType(decl.type.name) !== undefined
        ) {
          continue;
        }
        for (const name of decl.names) {
          const cppName = this.testCodegen.localDeclarationName(name);
          for (const line of this.testCodegen.emitSetupFbInit(decl, cppName)) {
            lines.push(`${this.indent}${line}`);
          }
        }
      }
    }
  }

  /**
   * The declarations of `varBlocks`, in the order written. Returns the stores
   * of the initial values that read a variable declared later, or their own.
   */
  private generateDeclarations(
    lines: string[],
    varBlocks: readonly VarBlock[],
    indent: string,
    cppNameOf: (name: string) => string,
    locals: boolean,
  ): string[] {
    const { testCodegen } = this;
    const late = testCodegen.lateValuesOf(varBlocks, locals);
    for (const decl of varBlocks.flatMap((b) => b.declarations)) {
      const cppType = testCodegen.resolveType(decl.type);
      // An ARRAY, STRUCT or block may be larger than the stack
      const onHeap = locals && testCodegen.holdsMembers(decl.type);
      // A reached PROGRAM has one instance: the test's variable names it.
      const shared = testCodegen.sharedInstanceOfType(decl.type.name);
      const ctorArgs = testCodegen.programInstanceArgs(decl.type.name);
      const fresh =
        ctorArgs === undefined
          ? testCodegen.uninitializedStart(decl.type)
          : `{${ctorArgs}}`;
      // A declaration's `p : Point := (x := 1.0)` takes the initializer lowering
      const value =
        shared !== undefined || decl.initialValue === undefined
          ? undefined
          : ctorArgs !== undefined
            ? this.programInstanceInit(decl, cppType, ctorArgs)
            : testCodegen.emitInitializer(
                decl.initialValue,
                cppType,
                decl.type.name,
                decl,
              );
      for (const name of decl.names) {
        const cppName = cppNameOf(name);
        if (shared !== undefined) {
          lines.push(`${indent}${cppType}& ${cppName} = ${shared};`);
          continue;
        }
        let start: string;
        if (value === undefined) {
          start = fresh;
        } else if (late.has(name.toUpperCase())) {
          const first = testCodegen.declareLate(
            late,
            name,
            cppName,
            value,
            decl.type,
          );
          start = ctorArgs === undefined ? first : fresh;
        } else {
          start = ` = ${value}`;
        }
        if (!onHeap) {
          lines.push(`${indent}${cppType} ${cppName}${start};`);
          continue;
        }
        // The lambda's result is built in the allocated object itself
        const made = start.startsWith(" = ")
          ? `([&]() -> ${cppType} { return ${start.slice(3)}; }())`
          : start === ""
            ? "()"
            : start;
        lines.push(
          `${indent}const strucpp::iec_test_owner<${cppType}> __own_${cppName}(new ${cppType}${made});`,
          `${indent}${cppType}& ${cppName} = *__own_${cppName};`,
        );
      }
    }
    return testCodegen.lateStores(late);
  }

  /** Assignments that follow each other go together: those of one chain share their indices. */
  private generateTestStatements(
    lines: string[],
    stmts: readonly TestStatement[],
  ): void {
    for (let i = 0; i < stmts.length; ) {
      const run: Statement[] = [];
      for (let s = stmts[i]; s?.kind === "AssignmentStatement"; s = stmts[i]) {
        run.push(s);
        i++;
      }
      if (run.length === 0) {
        this.generateTestStatement(lines, stmts[i++]!);
        continue;
      }
      this.testCodegen.clearOutput();
      this.testCodegen.emitStatements(run, this.indent);
      lines.push(...this.testCodegen.getOutput());
    }
  }

  private generateTestStatement(lines: string[], stmt: TestStatement): void {
    // One nested in IF, a loop or CASE is emitted as a top-level one.
    this.testCodegen.setTestStatementEmitter((nested, indent) => {
      const out: string[] = [];
      const saved = this.indent;
      this.indent = indent;
      try {
        this.generateTestSyntax(out, nested);
      } finally {
        this.indent = saved;
      }
      return out;
    });
    // What its expressions declare (an omitted output's variable) goes before it
    const before = lines.length;
    this.testCodegen.clearOutput();
    const declareTemps = (): void => {
      lines.splice(before, 0, ...this.testCodegen.getOutput());
    };
    switch (stmt.kind) {
      case "AssertCall":
      case "MockFBStatement":
      case "MockFunctionStatement":
      case "MockVerifyCalledStatement":
      case "MockVerifyCallCountStatement":
        this.generateTestSyntax(lines, stmt);
        declareTemps();
        break;
      case "ReturnStatement":
        lines.push(`${this.indent}return${this.returnValueCpp};`);
        break;
      // `RETURN (cond);` (feature conditional_return) ends the test when cond holds.
      case "IfStatement":
        if (stmt.conditionalReturn) {
          const cond = this.testCodegen.emitExpression(stmt.condition);
          declareTemps();
          lines.push(`${this.indent}if (${cond}) {`);
          lines.push(`${this.indent}    return${this.returnValueCpp};`);
          lines.push(`${this.indent}}`);
          break;
        }
        this.testCodegen.clearOutput();
        this.testCodegen.emitStatement(stmt, this.indent);
        lines.push(...this.testCodegen.getOutput());
        break;
      default:
        // Delegate all other statements to production codegen
        this.testCodegen.clearOutput();
        this.testCodegen.emitStatement(stmt as Statement, this.indent);
        lines.push(...this.testCodegen.getOutput());
        break;
    }
  }

  /** An assertion or a mock statement, at any depth of a block. */
  private generateTestSyntax(
    lines: string[],
    stmt: AssertCall | MockStatement,
  ): void {
    switch (stmt.kind) {
      case "AssertCall":
        this.generateAssertCall(lines, stmt);
        break;
      case "MockFBStatement":
        this.generateMockFB(lines, stmt);
        break;
      case "MockFunctionStatement":
        this.generateMockFunction(lines, stmt);
        break;
      case "MockVerifyCalledStatement":
        this.generateMockVerifyCalled(lines, stmt);
        break;
      case "MockVerifyCallCountStatement":
        this.generateMockVerifyCallCount(lines, stmt);
        break;
    }
  }

  // ===========================================================================
  // Mock statement generation
  // ===========================================================================

  private generateMockFB(lines: string[], stmt: MockFBStatement): void {
    this.checkMockTarget("MOCK", stmt);
    lines.push(...this.testCodegen.emitMock(stmt.instance, this.indent));
  }

  private generateMockFunction(
    lines: string[],
    stmt: MockFunctionStatement,
  ): void {
    const name = stmt.functionName;
    if (stmt.fromLibrary !== undefined) {
      this.testCodegen.checkMockedFunction(stmt, stmt.fromLibrary);
      const { cppName, returnType } = stmt.fromLibrary;
      const mock = functionMockName(cppName);
      const value = this.testCodegen.emitMockedResult(stmt.returnValue, {
        name,
        returnType,
      });
      lines.push(
        `${this.indent}{ using __R = decltype(${mock}()); static __R __result; __result = __R(${value}); ` +
          `${mock} = []() -> __R { return __result; }; }`,
      );
      return;
    }
    const astFunc = this.astFunctionMap.get(name.toUpperCase());
    if (astFunc?.returnType !== undefined) {
      // Use production codegen for correct signature
      const sig = this.testCodegen.generateFunctionSignature(astFunc);
      const params = sig.params
        .map((p) => {
          // Extract param name from "Type name" and comment it out for lambda
          const parts = p.split(/\s+/);
          const paramName = parts[parts.length - 1]!;
          const paramType = parts.slice(0, -1).join(" ");
          return `${paramType} /*${paramName}*/`;
        })
        .join(", ");
      const value = this.testCodegen.emitMockedResult(stmt.returnValue, {
        name: astFunc.name,
        returnType: astFunc.returnType,
      });
      // Static: the replacement is a function pointer, which captures nothing
      lines.push(
        `${this.indent}{ static ${sig.returnType} __result; __result = ${sig.returnType}(${value}); ` +
          `${name}_dispatch = [](${params}) -> ${sig.returnType} { return __result; }; }`,
      );
    } else {
      // Fallback: generate without type info
      const retVal = this.testCodegen.emitExpression(stmt.returnValue);
      lines.push(
        `${this.indent}${name}_dispatch = [](...) { return ${retVal}; };`,
      );
    }
  }

  private generateMockVerifyCalled(
    lines: string[],
    stmt: MockVerifyCalledStatement,
  ): void {
    this.checkMockTarget("MOCK_VERIFY_CALLED", stmt);
    const line = stmt.sourceSpan.startLine;
    const count = this.testCodegen.emitMockCallCount(stmt.instance);
    lines.push(
      `${this.indent}if (!ctx.assert_true(${count} > 0, "MOCK_VERIFY_CALLED(${escapeString(this.writtenInstance(stmt))})", ${line})) return false;`,
    );
  }

  private generateMockVerifyCallCount(
    lines: string[],
    stmt: MockVerifyCallCountStatement,
  ): void {
    this.checkMockTarget("MOCK_VERIFY_CALL_COUNT", stmt);
    const line = stmt.sourceSpan.startLine;
    const count = this.testCodegen.emitMockCallCount(stmt.instance);
    const expected = this.testCodegen.emitExpression(stmt.expectedCount);
    lines.push(
      `${this.indent}if (!ctx.assert_call_count(${count}, ${expected}, "${escapeString(this.writtenInstance(stmt))}", ${line})) return false;`,
    );
  }

  /** Refuse a mock statement on a library FB instance that cannot take the hooks. */
  private checkMockTarget(
    what: string,
    stmt: Exclude<MockStatement, MockFunctionStatement>,
  ): void {
    this.testCodegen.checkMockTarget(stmt.instance, {
      what,
      written: this.writtenInstance(stmt),
      line: stmt.sourceSpan.startLine,
      column: stmt.sourceSpan.startCol,
      file: stmt.sourceSpan.file,
    });
  }

  // ===========================================================================
  // Assert generation
  // ===========================================================================

  private generateAssertCall(lines: string[], assert: AssertCall): void {
    const { assertType, args } = assert;
    const line = assert.sourceSpan.startLine;
    // A STRING literal: Windows-1252 bytes, like every other STRING.
    const msgArg = assert.message
      ? `, "${translateIECString(assert.message)}"`
      : "";
    const relation = ASSERT_RELATIONS[assertType];
    const needed =
      assertType === "ASSERT_NEAR" ? 3 : relation !== undefined ? 2 : 1;
    if (args.length < needed) {
      throw new Error(
        `${assertType} requires ${needed} argument${needed === 1 ? "" : "s"} at ${this.fileName}:${line}`,
      );
    }
    const texts = args.map(
      (a) => `"${escapeString(this.expressionToString(a))}"`,
    );
    if (needed === 1) {
      const method =
        assertType === "ASSERT_TRUE" ? "assert_true" : "assert_false";
      const holds = this.testCodegen.emitExpression(args[0]!);
      lines.push(
        `${this.indent}if (!ctx.${method}(static_cast<bool>(${holds}), ${texts[0]}, ${line}${msgArg})) return false;`,
      );
      return;
    }
    const { statements, values } = this.testCodegen.emitAssertedOperands(
      args.slice(0, needed),
    );
    const push = (call: string): void => {
      const check = `if (!ctx.${call}, ${line}${msgArg})) return false;`;
      lines.push(
        statements.length === 0
          ? `${this.indent}${check}`
          : `${this.indent}{ ${statements.join(" ")} ${check} }`,
      );
    };
    if (relation === undefined) {
      push(`assert_near(${[...values, ...texts].join(", ")}`);
      return;
    }
    const comparison: BinaryExpression = assert.comparison ?? {
      kind: "BinaryExpression",
      sourceSpan: args[0]!.sourceSpan,
      operator: relation.operator,
      left: args[0]!,
      right: args[1]!,
    };
    const { holds, structs } = this.testCodegen.emitAssertedComparison(
      comparison,
      values[0]!,
      values[1]!,
    );
    const shown = values.map((value, i) =>
      this.testCodegen.shownOperand(args[i]!, value, args[1 - i]),
    );
    if (structs) {
      const text = `${this.expressionToString(args[0]!)} ${relation.operator} ${this.expressionToString(args[1]!)}`;
      push(`assert_true(${holds}, "${escapeString(text)}"`);
    } else if (assertType === "ASSERT_NEQ") {
      push(`assert_differs(${holds}, ${shown[0]}, ${texts[0]}`);
    } else {
      push(
        `assert_compared(${holds}, ${shown.join(", ")}, "${assertType}", "${relation.text}", ${texts[0]}`,
      );
    }
  }

  /**
   * Convert an AST expression to its ST source string representation.
   * Used for assertion failure messages (NOT for C++ generation).
   */
  private expressionToString(expr: Expression): string {
    return this.writtenText(expr) ?? this.rebuiltText(expr);
  }

  /** The instance a mock statement names, as written, without its spaces. */
  private writtenInstance(stmt: {
    instance: Expression;
    instancePath: readonly string[];
  }): string {
    return (
      this.writtenText(stmt.instance)?.replace(/\s*([.,^[\]])\s*/g, "$1") ??
      stmt.instancePath.join(".")
    );
  }

  /** The text of `node` as written in the test file, comments dropped and whitespace runs as one space. */
  private writtenText(node: { sourceSpan?: SourceSpan }): string | undefined {
    const span = node.sourceSpan;
    const lines = this.sourceLines;
    if (lines === undefined || span === undefined) return undefined;
    const { startLine, startCol, endLine, endCol } = span;
    if (startLine < 1 || endLine < startLine || endLine > lines.length) {
      return undefined;
    }
    const parts: string[] = [];
    for (let n = startLine; n <= endLine; n++) {
      const line = lines[n - 1]!;
      const from = n === startLine ? startCol - 1 : 0;
      const to = n === endLine ? endCol : line.length;
      parts.push(line.slice(from, to));
    }
    const text = withoutComments(parts.join("\n")).replace(/\s+/g, " ").trim();
    return text === "" ? undefined : text;
  }

  /** `expr` rebuilt from the AST, which spells names upper-case. */
  private rebuiltText(expr: Expression): string {
    switch (expr.kind) {
      case "VariableExpression": {
        let result = expr.name;
        for (const field of expr.fieldAccess) {
          result += `.${field}`;
        }
        return result;
      }
      case "LiteralExpression":
        return expr.rawValue;
      case "BinaryExpression":
        return `${this.expressionToString(expr.left)} ${expr.operator} ${this.expressionToString(expr.right)}`;
      case "UnaryExpression":
        return `${expr.operator}${this.expressionToString(expr.operand)}`;
      case "ParenthesizedExpression":
        return `(${this.expressionToString(expr.expression)})`;
      case "FunctionCallExpression":
        return `${expr.functionName}(...)`;
      case "MethodCallExpression":
        return `${this.expressionToString(expr.object)}.${expr.methodName}(...)`;
      case "CallResultAccessExpression":
        return `${this.expressionToString(expr.call)}${expr.accessChain
          .map((step) => (step.kind === "field" ? `.${step.name}` : "[...]"))
          .join("")}`;
      default:
        return "?";
    }
  }
}

/** `text` with a space for each of its ST comments and pragmas. */
function withoutComments(text: string): string {
  return replaceStretches(text, (kind) =>
    kind === "literal" ? undefined : " ",
  );
}

/**
 * Escape a string for use in C++ string literals.
 */
function escapeString(s: string): string {
  return (
    s
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      // `??=` and the other trigraphs: no `?` pair survives in the C++ literal
      .replace(/\?/g, "\\?")
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\t/g, "\\t")
      .replace(/\f/g, "\\f")
      .replace(/./gsu, (c) => {
        // Other control characters as 3-digit octal escapes, which no digit after extends
        const code = c.charCodeAt(0);
        return code < 0x20 || code === 0x7f
          ? `\\${code.toString(8).padStart(3, "0")}`
          : c;
      })
  );
}
