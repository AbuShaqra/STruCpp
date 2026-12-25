// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Resolve a test file's ARRAY bounds (and STRING lengths) as the sources' are,
 * in the scope of its SETUP/TEST containers and the source globals.
 */

import type {
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionDeclaration,
  InterfaceDeclaration,
  ProgramDeclaration,
  Statement,
  TestFile,
  TypeDeclaration,
  TypeReference,
  VarBlock,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import type { SymbolTables } from "./symbol-table.js";
import type { VarDeclaration } from "../frontend/ast.js";
import type { CompileError, SourceSpan } from "../types.js";
import {
  libraryConstantTable,
  libraryEnumValueTable,
  resolveArrayBounds,
  signRules,
} from "./array-bounds.js";
import { FEATURES } from "../dialect/features.js";
import { featureRefusalMessage, hasFeature } from "../dialect/gates.js";
import { defaultStringLength } from "./string-default-length.js";
import { typeSizeOptions } from "./type-sizes.js";
import {
  testCaseContainer,
  testSetupContainer,
} from "../frontend/lower-inline-types.js";

export interface TestFileBoundOptions {
  /** The built-in iec-3 profile. */
  iec3?: boolean | undefined;
  strict?: boolean | undefined;
  /** The source compile's supplied globals (`-D`). */
  globalConstants?: Readonly<Record<string, number>> | undefined;
  /** Source symbols, when the source AST is not handed in. */
  symbolTables?: SymbolTables | undefined;
  /** Whether list-qualified global-list access is enabled (named_global_lists). */
  namedGlobalLists?: boolean | undefined;
  /** The features the test file is compiled under. */
  features?: ReadonlySet<string> | undefined;
}

/**
 * `varBlocks` with a VAR_EXTERNAL CONSTANT for each constant of a
 * CONFIGURATION: a test file names one without declaring it.
 */
function withConfigurationConstants(
  varBlocks: VarBlock[],
  ast: CompilationUnit | undefined,
): VarBlock[] {
  const known = new Set(
    [
      ...varBlocks,
      // A file-level global is the one its name reaches
      ...(ast?.globalVarBlocks ?? []),
    ].flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    ),
  );
  const externals: VarBlock[] = [];
  for (const block of (ast?.configurations ?? []).flatMap((c) => c.varBlocks)) {
    if (!block.isConstant || block.blockType !== "VAR_GLOBAL") continue;
    const declarations = block.declarations.flatMap((decl) => {
      const names = decl.names.filter((n) => !known.has(n.toUpperCase()));
      for (const name of names) known.add(name.toUpperCase());
      if (names.length === 0) return [];
      const external = { ...decl, names };
      delete external.initialValue;
      delete external.address;
      return [external];
    });
    if (declarations.length > 0) {
      externals.push({ ...block, blockType: "VAR_EXTERNAL", declarations });
    }
  }
  return externals.length === 0 ? varBlocks : [...externals, ...varBlocks];
}

/** Resolve every pending bound in `testFile`; returns its diagnostics. */
export function resolveTestFileArrayBounds(
  testFile: TestFile,
  sourceAst: CompilationUnit | undefined,
  libraries: readonly StlibArchive[],
  options: TestFileBoundOptions = {},
): CompileError[] {
  if (testFile.boundsResolved === true) return [];
  const span: SourceSpan = testFile.setup?.sourceSpan ??
    testFile.testCases[0]?.sourceSpan ?? {
      file: testFile.fileName,
      startLine: 1,
      startCol: 1,
      endLine: 1,
      endCol: 1,
    };
  const intType = (at: SourceSpan): TypeReference => ({
    kind: "TypeReference",
    sourceSpan: at,
    name: "INT",
    isReference: false,
    referenceKind: "none",
  });
  const program = (
    name: string,
    varBlocks: VarBlock[],
    body: readonly Statement[],
    at: SourceSpan,
  ): ProgramDeclaration => ({
    kind: "ProgramDeclaration",
    name,
    varBlocks: withConfigurationConstants(varBlocks, sourceAst),
    methods: [],
    actions: [],
    body: body as Statement[],
    sourceSpan: at,
  });
  const testPrograms: ProgramDeclaration[] = [];
  if (testFile.setup) {
    testPrograms.push(
      program(
        testSetupContainer(testFile.fileName),
        testFile.setup.varBlocks,
        testFile.setup.body as unknown as Statement[],
        testFile.setup.sourceSpan,
      ),
    );
  }
  if (testFile.teardown) {
    testPrograms.push(
      program(
        `${testSetupContainer(testFile.fileName)}_TEARDOWN`,
        testFile.setup?.varBlocks ?? [],
        testFile.teardown.body as unknown as Statement[],
        testFile.teardown.sourceSpan,
      ),
    );
  }
  testFile.testCases.forEach((tc, i) => {
    testPrograms.push(
      program(
        testCaseContainer(testFile.fileName, i),
        [...(testFile.setup?.varBlocks ?? []), ...tc.varBlocks],
        tc.body as unknown as Statement[],
        tc.sourceSpan,
      ),
    );
  });
  const sourcePrograms: ProgramDeclaration[] = (sourceAst?.programs ?? []).map(
    (p) => ({
      kind: "ProgramDeclaration",
      name: p.name,
      varBlocks: [],
      methods: [],
      actions: [],
      body: [],
      sourceSpan: p.sourceSpan,
    }),
  );
  const sourceFunctions: FunctionDeclaration[] = (
    sourceAst?.functions ?? []
  ).map((f) => ({
    kind: "FunctionDeclaration",
    name: f.name,
    returnType: intType(f.sourceSpan),
    varBlocks: [],
    body: [],
    sourceSpan: f.sourceSpan,
  }));
  const sourceFbs: FunctionBlockDeclaration[] = (
    sourceAst?.functionBlocks ?? []
  ).map((f) => ({
    kind: "FunctionBlockDeclaration",
    name: f.name,
    isAbstract: false,
    isFinal: false,
    varBlocks: [],
    methods: [],
    properties: [],
    actions: [],
    body: [],
    sourceSpan: f.sourceSpan,
  }));
  const sourceInterfaces: InterfaceDeclaration[] = (
    sourceAst?.interfaces ?? []
  ).map((i) => ({
    kind: "InterfaceDeclaration",
    name: i.name,
    varBlocks: [],
    methods: [],
    properties: [],
    sourceSpan: i.sourceSpan,
  }));
  const sourceTypes: TypeDeclaration[] = (sourceAst?.types ?? [])
    .filter((t) => t.inlineScope === undefined)
    .map((t) => ({ ...t }));
  let sourceGlobals = sourceAst?.globalVarBlocks ?? [];
  if (sourceAst === undefined && options.symbolTables !== undefined) {
    const seen = new Set<VarDeclaration>();
    const blocks: VarBlock[] = [];
    for (const sym of options.symbolTables.globalScope.getAllSymbols()) {
      if (sym.kind !== "constant" && sym.kind !== "variable") continue;
      if (options.symbolTables.globalScope.definedByLibrary(sym.name)) {
        continue;
      }
      const declaration = sym.declaration as VarDeclaration | undefined;
      if (declaration === undefined || seen.has(declaration)) continue;
      seen.add(declaration);
      blocks.push({
        kind: "VarBlock",
        blockType: "VAR_GLOBAL",
        isConstant: sym.kind === "constant",
        isRetain: false,
        isNonRetain: false,
        declarations: [declaration],
        sourceSpan: declaration.sourceSpan,
      });
    }
    sourceGlobals = blocks;
  }
  const unit: CompilationUnit = {
    kind: "CompilationUnit",
    sourceSpan: span,
    programs: [...sourcePrograms, ...testPrograms],
    functions: sourceFunctions,
    functionBlocks: sourceFbs,
    interfaces: sourceInterfaces,
    types: [...sourceTypes, ...(testFile.inlineTypes ?? [])],
    configurations: sourceAst?.configurations ?? [],
    globalVarBlocks: sourceGlobals,
    actions: [],
  };
  const diagnostics = resolveArrayBounds(
    unit,
    options.globalConstants ?? {},
    libraryConstantTable(libraries),
    {
      libraries,
      hiddenConstantIsError: options.iec3 === true || options.strict === true,
      ...(options.features !== undefined &&
      hasFeature(options.features, FEATURES.empty_arrays)
        ? {}
        : {
            emptyArrayRefusal: featureRefusalMessage(
              FEATURES.empty_arrays,
              "an ARRAY without elements",
            ),
          }),
      namedGlobalLists: options.namedGlobalLists ?? true,
      libraryConstantNames: new Set(
        libraries.flatMap((a) =>
          Object.keys(a.globalConstants ?? {}).map((k) => k.toUpperCase()),
        ),
      ),
      libraryEnumValues: libraryEnumValueTable(libraries),
      ...(options.features === undefined ||
      hasFeature(options.features, FEATURES.enum_integer_ops)
        ? {}
        : {
            enumOperationRefusal: (construct: string): string =>
              featureRefusalMessage(FEATURES.enum_integer_ops, construct),
          }),
      ...(options.features === undefined ||
      hasFeature(options.features, FEATURES.string_length_expressions)
        ? {}
        : {
            stringLengthRefusal: `a STRING length written as an expression needs the feature ${FEATURES.string_length_expressions.id}`,
            ...(options.iec3 === true
              ? {
                  stringLengthNameRefusal: `a STRING length written as the name of a constant needs the feature ${FEATURES.string_length_expressions.id}`,
                }
              : {}),
          }),
      sizes:
        options.features === undefined
          ? undefined
          : typeSizeOptions(
              options.features,
              libraries,
              defaultStringLength(options.features),
            ),
      ...(options.features === undefined
        ? {}
        : {
            signs: signRules(options.features, options.strict === true),
            enumBitPatterns: hasFeature(
              options.features,
              FEATURES.enum_bit_patterns,
            ),
          }),
    },
  );
  testFile.boundsResolved = true;
  return diagnostics;
}
