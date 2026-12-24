// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * STruC++ Test File Parser
 *
 * Parses test ST files into TestFile models. Uses the test lexer (which
 * recognizes TEST/END_TEST/ASSERT_* tokens) and the shared parser's
 * testFile entry point.
 */

import { parseTestSource } from "../frontend/parser.js";
import {
  multilineLiteralErrors,
  toCompileErrors,
} from "../frontend/parse-errors.js";
import { buildTestAST } from "../frontend/ast-builder.js";
import {
  inlineElementRefusal,
  lowerTestInlineTypes,
} from "../frontend/lower-inline-types.js";
import { lowerTestInlineArrayElements } from "../frontend/lower-inline-array-elements.js";
import { lowerTestPlatformTypes } from "../semantic/platform-types.js";
import {
  defaultStringLength,
  lowerDefaultStringLength,
} from "../semantic/string-default-length.js";
import { respellDiagnostics } from "../semantic/declared-spellings.js";
import type { TestFile } from "./test-model.js";
import type { CompileError, CompileOptions, SourceSpan } from "../types.js";
import { misplacedEdges } from "../semantic/lower-edge-inputs.js";
import { tokenizeTest } from "../frontend/lexer.js";
import { loneCrAsLf } from "../frontend/source-scanner.js";
import { markGlobalScopeDots } from "../frontend/global-scope-operator.js";
import { literalUnderscoreErrors } from "../semantic/iec3-rules.js";
import {
  DialectError,
  FEATURES,
  IEC_PROFILE,
  featureRefusalMessage,
  hasFeature,
  profilesWithFeature,
  resolveDialect,
  type ResolvedDialect,
} from "../dialect.js";
import type { IfStatement } from "../frontend/ast.js";
import {
  applyConditionalPragmas,
  conditionalPragmaHint,
  sourcePrepFor,
  validatePragmaDefines,
  addPragmaHint,
} from "../frontend/conditional-pragmas.js";

/** Compile options a test file is parsed under. */
export type TestFileParseOptions = Pick<
  CompileOptions,
  | "dialect"
  | "dialectFiles"
  | "dialectPath"
  | "features"
  | "dialectIO"
  | "pragmaDefines"
>;

/**
 * Parse a test file source string into a TestFile model.
 *
 * @param source - The test file source code
 * @param fileName - The test file name (for error reporting and output)
 * @param options - Dialect and pragma defines (default dialect when
 *   omitted). Conditional pragmas are resolved when the dialect has the
 *   feature conditional_pragmas and refused otherwise.
 * @throws TypeError when `options.pragmaDefines` is not a name → string map
 * @returns The parsed TestFile and any errors
 */
export function parseTestFile(
  source: string,
  fileName: string,
  options?: TestFileParseOptions,
): { testFile?: TestFile; errors: CompileError[] } {
  const errors: CompileError[] = [];

  const opts: TestFileParseOptions = options ?? {};
  validatePragmaDefines(opts.pragmaDefines);
  let text = source;
  let pragmaHint = "";
  let dialect;
  try {
    dialect = resolveDialect(
      {
        ...(opts.dialect !== undefined ? { dialect: opts.dialect } : {}),
        ...(opts.dialectFiles ? { dialectFiles: opts.dialectFiles } : {}),
        ...(opts.dialectPath ? { dialectPath: opts.dialectPath } : {}),
        ...(opts.features ? { features: opts.features } : {}),
      },
      opts.dialectIO?.readFile,
      opts.dialectIO?.listDir,
      opts.dialectIO?.realPath,
      opts.dialectIO?.foldCase,
    );
  } catch (e) {
    if (!(e instanceof DialectError)) throw e;
    errors.push({
      message: e.message,
      line: 0,
      column: 0,
      severity: "error",
      file: fileName,
    });
    return { errors };
  }
  const prep = sourcePrepFor(dialect, opts.pragmaDefines);
  if (prep.enabled) {
    const pragmaResult = applyConditionalPragmas(
      source,
      prep.defines,
      tokenizeTest,
    );
    if (pragmaResult.errors.length > 0) {
      errors.push(...toCompileErrors(pragmaResult.errors, fileName, source));
      return { errors };
    }
    text = pragmaResult.text;
  } else {
    pragmaHint = conditionalPragmaHint(dialect);
  }

  // Parse with the test lexer/parser
  const parseResult = parseTestSource(text, {
    globalScopeOperator: hasFeature(
      dialect.features,
      FEATURES.global_scope_operator,
    ),
    repeatedSemicolons: hasFeature(
      dialect.features,
      FEATURES.repeated_semicolons,
    ),
    caseElseAnywhere: hasFeature(dialect.features, FEATURES.case_else_anywhere),
    forAnyVariable: hasFeature(dialect.features, FEATURES.for_any_variable),
  });

  if (parseResult.errors.length > 0) {
    errors.push(
      ...addPragmaHint(
        toCompileErrors(parseResult.errors, fileName, text),
        pragmaHint,
      ),
    );
    respellDiagnostics(
      errors,
      undefined,
      new Map([[fileName, loneCrAsLf(text)]]),
    );
    return { errors };
  }

  if (!parseResult.cst) {
    errors.push({
      message: "Parse failed: no CST produced",
      line: 0,
      column: 0,
      severity: "error",
      file: fileName,
    });
    return { errors };
  }

  // Build TestFile AST from CST
  try {
    const testFile = buildTestAST(parseResult.cst, fileName);
    errors.push(
      ...markGlobalScopeDots(testFile, parseResult.globalDots, fileName),
    );
    errors.push(
      ...lowerTestInlineTypes(testFile, inlineElementRefusal(dialect.features)),
    );
    errors.push(
      ...lowerTestInlineArrayElements(
        testFile,
        dialect.id === IEC_PROFILE.id,
        hasFeature(dialect.features, FEATURES.array_of_arrays),
        hasFeature(dialect.features, FEATURES.inline_subranges),
      ),
    );
    errors.push(
      ...misplacedEdges([
        ...(testFile.setup?.varBlocks ?? []),
        ...testFile.testCases.flatMap((tc) => tc.varBlocks),
      ]),
    );
    errors.push(
      ...multilineLiteralErrors(parseResult.tokens, [], dialect, fileName),
    );
    errors.push(...conditionalReturnErrors(testFile, dialect, fileName));
    errors.push(...pointerFeatureErrors(testFile, dialect, fileName));
    if (hasFeature(dialect.features, FEATURES.platform_types)) {
      lowerTestPlatformTypes(testFile);
    }
    if (hasFeature(dialect.features, FEATURES.string_default_80)) {
      lowerDefaultStringLength(testFile, defaultStringLength(dialect.features));
    }
    testFile.dialect = dialect;
    testFile.source = loneCrAsLf(text);
    // From the parser's tokens: declarations (STRING lengths, ARRAY bounds) included
    testFile.literalUnderscoreErrors = literalUnderscoreErrors(
      text,
      parseResult.tokens,
      fileName,
    );
    return { testFile, errors };
  } catch (e) {
    errors.push({
      message: `Test file AST building failed: ${e instanceof Error ? e.message : String(e)}`,
      line: 0,
      column: 0,
      severity: "error",
      file: fileName,
    });
    return { errors };
  }
}

/** `RETURN (cond);` in a test file needs the feature conditional_return, as in a source. */
function conditionalReturnErrors(
  testFile: TestFile,
  dialect: ResolvedDialect,
  fileName: string,
): CompileError[] {
  if (hasFeature(dialect.features, FEATURES.conditional_return)) return [];
  const profiles = profilesWithFeature(dialect, FEATURES.conditional_return);
  const message = featureRefusalMessage(
    FEATURES.conditional_return,
    "RETURN (condition)",
    profiles,
  );
  const errors: CompileError[] = [];
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null || seen.has(node)) return;
    seen.add(node);
    const stmt = node as Partial<IfStatement>;
    if (stmt.kind === "IfStatement" && stmt.conditionalReturn) {
      errors.push({
        message,
        line: stmt.conditionalReturn.startLine,
        column: stmt.conditionalReturn.startCol,
        severity: "error",
        file: fileName,
      });
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(testFile);
  return errors;
}

/**
 * `POINTER TO` in a test file needs the feature pointer_to, as in a source
 * (`ADR` is gated by the analysis, which knows a source FUNCTION named ADR).
 */
function pointerFeatureErrors(
  testFile: TestFile,
  dialect: ResolvedDialect,
  fileName: string,
): CompileError[] {
  if (hasFeature(dialect.features, FEATURES.pointer_to)) return [];
  const profiles = profilesWithFeature(dialect, FEATURES.pointer_to);
  const errors: CompileError[] = [];
  const refuse = (construct: string, span: SourceSpan): void => {
    errors.push({
      message: featureRefusalMessage(FEATURES.pointer_to, construct, profiles),
      line: span.startLine,
      column: span.startCol,
      severity: "error",
      file: fileName,
    });
  };
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null || seen.has(node)) return;
    seen.add(node);
    if (node === testFile.dialect) return;
    const n = node as {
      kind?: unknown;
      referenceKind?: unknown;
      referenceChain?: unknown;
      elementReferenceChain?: unknown;
      functionName?: unknown;
      sourceSpan?: SourceSpan;
    };
    if (n.kind === "TypeReference" && n.sourceSpan !== undefined) {
      const chain = (v: unknown): unknown[] =>
        Array.isArray(v) ? (v as unknown[]) : [];
      const levels: unknown[] = [
        n.referenceKind,
        ...chain(n.referenceChain),
        ...chain(n.elementReferenceChain),
      ];
      if (levels.includes("pointer_to")) refuse("POINTER TO", n.sourceSpan);
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(testFile);
  return errors;
}
