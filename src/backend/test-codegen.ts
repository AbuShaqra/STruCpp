// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * TestCodeGenerator — subclass of CodeGenerator for test main generation.
 *
 * Delegates all ST→C++ translation to the production codegen, adding only:
 * - "s." prefix for SETUP variables
 * - ".run()" invocation for program POUs
 * - POU type resolution from POUInfo metadata
 * - AST-aware type/signature generation via initFromAST()
 */

import type {
  AssignmentStatement,
  Statement,
  EnumType,
  Expression,
  FunctionCallExpression,
  CompilationUnit,
  FunctionDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  AssertCall,
  MockStatement,
  BinaryExpression,
  VariableExpression,
  MockFunctionStatement,
} from "../frontend/ast.js";
import type { POUInfo } from "./test-main-gen.js";
import { CodeGenerator } from "./codegen.js";
import {
  libraryChunkTakesMockHooks,
  libraryFunctionTakesMock,
} from "./library-mock-hooks.js";
import type { StlibArchive } from "../library/library-manifest.js";
import type { CodeGenOptions, LateInitialValues } from "./codegen.js";
import {
  buildEnumMemberMap,
  canonicalElementaryName,
  typeName as iecTypeName,
  sourceNamesOverLibraryEnums,
  withLibraryEnumMembers,
} from "../semantic/type-utils.js";
import { lookupBaseType } from "../semantic/iec-types-data.js";
import { FbExitPlan } from "../semantic/fb-exit.js";
import type { SymbolTables } from "../semantic/symbol-table.js";
import { walkAST } from "../ast-utils.js";
import { programsReachedByName } from "../semantic/program-access.js";
import { collectFileScopeGlobals } from "../project-model.js";

/** The 64-bit temporal types, integers in C++. */
const LONG_TEMPORALS = ["LTIME", "LDATE", "LTOD", "LDT"] as const;

/** The upper-cased names an initial value starts an access or a call with. */
function namesIn(value: Expression | undefined): Set<string> {
  const names = new Set<string>();
  if (value === undefined) return names;
  walkAST(value, (node) => {
    if (node.kind === "VariableExpression") {
      names.add((node as VariableExpression).name.toUpperCase());
    } else if (node.kind === "FunctionCallExpression") {
      const { functionName } = node as FunctionCallExpression;
      names.add(functionName.split(".")[0]!.toUpperCase());
    }
  });
  return names;
}

/** The access to what the first `count` steps of `target` lead to. */
function upToStep(
  target: VariableExpression,
  count: number,
): VariableExpression {
  const steps = (
    target.accessChain ??
    target.fieldAccess.map((name) => ({ kind: "field" as const, name }))
  ).slice(0, count);
  return {
    kind: "VariableExpression",
    sourceSpan: target.sourceSpan,
    name: target.name,
    subscripts: [],
    isDereference: false,
    fieldAccess: steps.flatMap((s) => (s.kind === "field" ? [s.name] : [])),
    accessChain: steps,
  };
}

/** The access to member `names` of what `instance` names. */
function withMembers(
  instance: VariableExpression,
  names: readonly string[],
): VariableExpression {
  const steps = names.map((name) => ({ kind: "field" as const, name }));
  return {
    kind: "VariableExpression",
    sourceSpan: instance.sourceSpan,
    name: instance.name,
    subscripts: instance.subscripts,
    isDereference: instance.isDereference,
    fieldAccess: [...instance.fieldAccess, ...names],
    accessChain: [
      ...(instance.accessChain ??
        instance.fieldAccess.map((name) => ({ kind: "field" as const, name }))),
      ...steps,
    ],
  };
}

export class TestCodeGenerator extends CodeGenerator {
  /** Library FBs (upper case) whose chunk cannot take the mock hooks, by library name. */
  private unhookableLibraryFBs = new Map<string, string>();
  private pouMap: Map<string, POUInfo>;
  private setupVarNames = new Set<string>();
  /** User-defined function names (upper case) — skip std registry for these */
  private userFunctionNames = new Set<string>();
  /** Feature fb_init: a declared instance's FB_init runs at start-up. */
  private readonly fbInitEnabled: boolean;
  /** Feature fb_exit: `__DELETE` runs FB_exit. */
  private readonly fbExitEnabled: boolean;
  /** C++ names of test locals that would hide a type name (`G : G` → `G_`). */
  private localMangledNames = new Map<string, string>();
  /** C++ names of SETUP members that would hide a type name (`G : G` → `G_`). */
  private setupMangledNames = new Map<string, string>();
  /** The PROGRAMs the project's own code reaches by name: their one instance is the header's. */
  private productionPrograms: ReadonlySet<string> = new Set();
  /** CONFIGURATION (and RESOURCE) VAR_GLOBALs by upper-case name, one per name; not a file-level global's name. */
  private configurationGlobals = new Map<
    string,
    { name: string; type: TypeReference }
  >();

  constructor(
    pous: POUInfo[],
    options: Partial<CodeGenOptions> = {},
    symbolTables?: SymbolTables,
  ) {
    super(symbolTables, options);
    this.fbInitEnabled = options.fbInit === true;
    this.fbExitEnabled = options.fbExit === true;

    this.pouMap = new Map<string, POUInfo>();
    for (const pou of pous) {
      this.pouMap.set(pou.name.toUpperCase(), pou);
      if (pou.kind === "functionBlock") {
        this.knownFBTypes.add(pou.name.toUpperCase());
      }
      if (pou.kind === "program") {
        this.knownProgramTypes.add(pou.name.toUpperCase());
      }
      if (pou.kind === "function") {
        this.userFunctionNames.add(pou.name.toUpperCase());
      }
    }
  }

  /**
   * PROGRAMs a TEST, SETUP or TEARDOWN names (`MAIN.x`) that the project's
   * code does not: each gets one instance in the test main, named by
   * {@link testProgramInstances}. Returns those names as declared.
   */
  reachProgramsFromTests(names: ReadonlySet<string>): string[] {
    const added = (this.ast?.programs ?? [])
      .map((p) => p.name)
      .filter(
        (name) =>
          names.has(name.toUpperCase()) &&
          !this.productionPrograms.has(name.toUpperCase()),
      );
    this.reachedPrograms = new Set([
      ...this.productionPrograms,
      ...added.map((n) => n.toUpperCase()),
    ]);
    return added;
  }

  /** C++ name of the test main's one instance of PROGRAM `name`, which the project's code does not reach. */
  testProgramInstance(name: string): string {
    return `__test_program_${name}`;
  }

  /** `MAIN.x` in a test: the header's instance when the project reaches MAIN by name, else the test main's. */
  protected override sharedProgramInstance(name: string): string {
    return this.productionPrograms.has(name.toUpperCase())
      ? super.sharedProgramInstance(name)
      : this.testProgramInstance(name);
  }

  /** `p : MAIN` names the header's instance only; a program reached only from tests stays fresh per variable. */
  override sharedInstanceOfType(typeName: string): string | undefined {
    return this.productionPrograms.has(typeName.toUpperCase())
      ? super.sharedProgramInstance(typeName.toUpperCase())
      : undefined;
  }

  /** Emit with run-time faults sited in `section` (`TEST`, `SETUP` or `TEARDOWN`; the task names the TEST). */
  withTestFaultSite(
    section: "TEST" | "SETUP" | "TEARDOWN",
    emit: () => void,
  ): void {
    this.withFaultPou(section, undefined, emit);
  }

  /** The names the sources declare, which a library enumeration's value does not take. */
  private sourceNames: ReadonlySet<string> = new Set();

  /**
   * Register library metadata as the base class does, and note each library
   * function block whose compiled C++ cannot take the test-build mock hooks.
   */
  override registerLibraryArchives(archives: StlibArchive[]): void {
    super.registerLibraryArchives(archives);
    // Bare values of the libraries' enumerations, as in a program
    this.enumMemberToType = withLibraryEnumMembers(
      this.enumMemberToType,
      this.libraryEnums.filter(
        (e) => !this.sourceNames.has(e.name.toUpperCase()),
      ),
      this.sourceNames,
    );
    for (const archive of archives) {
      for (const chunk of archive.chunks ?? []) {
        if (
          chunk.kind === "functionBlock" &&
          !libraryChunkTakesMockHooks(chunk)
        ) {
          this.unhookableLibraryFBs.set(
            chunk.name.toUpperCase(),
            archive.manifest.name,
          );
        }
        if (chunk.kind === "function" && !libraryFunctionTakesMock(chunk)) {
          this.unmockableLibraryFunctions.set(
            `${archive.manifest.name}:${chunk.name}`.toUpperCase(),
            archive.manifest.spellings?.[chunk.name.toUpperCase()] ??
              chunk.name,
          );
        }
      }
    }
  }

  /** Upper-cased `<library>:<C++ name>` of the library functions without a mock pointer → the name as declared. */
  private readonly unmockableLibraryFunctions = new Map<string, string>();

  /** Report a MOCK_FUNCTION of a library function that has no mock pointer. */
  checkMockedFunction(
    mock: MockFunctionStatement,
    fn: { library: string; cppName: string },
  ): void {
    const key = `${fn.library}:${fn.cppName}`.toUpperCase();
    const name = this.unmockableLibraryFunctions.get(key);
    if (name === undefined) return;
    const { startLine, startCol, file } = mock.sourceSpan;
    this.codegenErrors.push({
      message: `MOCK_FUNCTION: the compiled C++ of '${name}' from library '${fn.library}' cannot take the mock hook; rebuild the library with this compiler (--compile-lib)`,
      line: startLine,
      column: startCol,
      ...(file !== "" ? { file } : {}),
    });
  }

  /**
   * Report a MOCK (or MOCK_VERIFY_*) of an instance whose type is a library
   * function block the test build could not give its mock hooks, instead of
   * leaving it to fail in the C++ compiler. A path whose type does not
   * resolve is left alone.
   */
  checkMockTarget(
    instance: VariableExpression,
    site: {
      what: string;
      written: string;
      line: number;
      column: number;
      file?: string;
    },
  ): void {
    const typeName =
      instance.resolvedType !== undefined
        ? iecTypeName(instance.resolvedType)
        : this.memberPathType([instance.name, ...instance.fieldAccess]);
    if (typeName === undefined) return;
    const library = this.unhookableLibraryFBs.get(typeName.toUpperCase());
    if (library === undefined) return;
    this.codegenErrors.push({
      message: `${site.what}: '${site.written}' is an instance of '${typeName}' from library '${library}', whose compiled C++ this compiler cannot give the mock hooks; rebuild the library with this compiler (--compile-lib)`,
      line: site.line,
      column: site.column,
      ...(site.file !== undefined && site.file !== ""
        ? { file: site.file }
        : {}),
    });
  }

  /** The declared type of the file-level VAR_GLOBAL `upper`. */
  private globalTypeName(upper: string): string | undefined {
    return this.ast?.globalVarBlocks
      ?.flatMap((b) => b.declarations)
      .find((d) => d.names.some((n) => n.toUpperCase() === upper))?.type.name;
  }

  /** The type at the end of a test's instance path, or undefined. */
  private memberPathType(path: string[]): string | undefined {
    const root = path[0];
    if (root === undefined) return undefined;
    let currentType =
      this.currentScopeVarTypes.get(root.toUpperCase()) ??
      this.globalTypeName(root.toUpperCase()) ??
      (this.knownProgramTypes.has(root.toUpperCase()) ? root : undefined);
    for (let i = 1; i < path.length && currentType !== undefined; i++) {
      currentType = this.resolveMemberType(currentType, path[i]!);
    }
    return currentType;
  }

  /**
   * The errors code generation has collected so far (see
   * CodeGenResult.errors); generate() is not run for a test main.
   */
  collectedErrors(): ReadonlyArray<{
    message: string;
    line?: number;
    column?: number;
    file?: string;
  }> {
    return [...this.codegenErrors];
  }

  /** The warnings code generation has given so far, as compile() gives a program's. */
  collectedWarnings(): ReadonlyArray<{
    message: string;
    line?: number;
    column?: number;
    file?: string;
  }> {
    return [...this.codegenWarnings];
  }

  /** The value a mocked FUNCTION returns, checked as its own store of its result. */
  emitMockedResult(
    value: Expression,
    fn: { name: string; returnType: TypeReference },
  ): string {
    return this.emitInitializer(
      value,
      this.functionReturnType(fn),
      fn.returnType.name,
      { names: [fn.name], type: fn.returnType },
    );
  }

  /**
   * Populate known type sets from the AST.
   * Mirrors what CodeGenerator.generate() does at startup so that
   * isUserDefinedType(), mapVarTypeToCpp() etc. work correctly for
   * struct/interface/FB types.
   */
  initFromAST(ast: CompilationUnit): void {
    this.ast = ast;
    this.methodRenaming = undefined;
    // generate() is not run for a test main, so build the plan here.
    this.fbInitPlan = this.fbInitEnabled ? this.newFbInitPlan(ast) : undefined;
    this.fbExitPlan = this.fbExitEnabled
      ? new FbExitPlan(this.newFbInitPlan(ast))
      : undefined;
    // Interfaces first — needed for FB interface method name resolution
    for (const iface of ast.interfaces) {
      this.knownInterfaceTypes.add(iface.name.toUpperCase());
      const ifaceMethods = new Set<string>();
      for (const method of iface.methods) {
        this.methodNameMap.set(
          `${iface.name.toUpperCase()}.${method.name.toUpperCase()}`,
          method.name,
        );
        ifaceMethods.add(method.name.toUpperCase());
      }
      this.interfaceMethodsByInterface.set(
        iface.name.toUpperCase(),
        ifaceMethods,
      );
      for (const prop of this.interfacePropertiesOf(iface.name, ast)) {
        this.propertyNameMap.set(
          `${iface.name.toUpperCase()}.${prop.name.toUpperCase()}`,
          prop.name,
        );
      }
    }
    for (const fb of ast.functionBlocks) {
      this.knownFBTypes.add(fb.name.toUpperCase());
      for (const method of fb.methods) {
        this.methodNameMap.set(
          `${fb.name.toUpperCase()}.${method.name.toUpperCase()}`,
          method.name,
        );
      }
      for (const prop of fb.properties) {
        this.propertyNameMap.set(
          `${fb.name.toUpperCase()}.${prop.name.toUpperCase()}`,
          prop.name,
        );
      }
      // Precompute member function names for field access mangling
      const ifaceMethods = this.memberFunctionNamesOf(fb.name);
      if (ifaceMethods.size > 0) {
        this.fbInterfaceMethodNames.set(fb.name.toUpperCase(), ifaceMethods);
      }
    }
    const enumDescriptors: Array<{ name: string; members: string[] }> = [];
    for (const td of ast.types) {
      this.knownStructTypes.add(td.name.toUpperCase());
      if (td.definition?.kind === "EnumDefinition") {
        const memberNames = td.definition.members.map((m) => m.name);
        const members = new Set(memberNames.map((m) => m.toUpperCase()));
        this.enumTypeMembers.set(td.name.toUpperCase(), members);
        if (td.inline?.owner === undefined && td.qualifiedOnly !== true) {
          enumDescriptors.push({ name: td.name, members: memberNames });
        }
      }
    }
    this.enumMemberToType = buildEnumMemberMap(enumDescriptors);
    this.sourceNames = sourceNamesOverLibraryEnums(ast);
    for (const prog of ast.programs) {
      this.knownProgramTypes.add(prog.name.toUpperCase());
    }
    this.reachedPrograms = programsReachedByName(ast);
    this.productionPrograms = this.reachedPrograms;
    for (const func of ast.functions) {
      this.userFunctionNames.add(func.name.toUpperCase());
    }
    this.configurationGlobals.clear();
    // A partial unit (no CONFIGURATION) has no file-level globals to read
    const configurations = ast.configurations ?? [];
    const fileScope =
      configurations.length > 0 ? collectFileScopeGlobals(ast) : new Map();
    for (const config of configurations) {
      for (const block of config.varBlocks) {
        if (block.blockType !== "VAR_GLOBAL") continue;
        for (const decl of block.declarations) {
          for (const name of decl.names) {
            const upper = name.toUpperCase();
            if (fileScope.has(upper) || this.configurationGlobals.has(upper)) {
              continue;
            }
            this.configurationGlobals.set(upper, { name, type: decl.type });
          }
        }
      }
    }
  }

  /**
   * Reach the CONFIGURATION globals among `names` (upper case) that no test
   * variable in `hidden` hides, as a VAR_EXTERNAL reaches them: under the
   * global's lock. Returns the pointer declarations to emit before any use;
   * an empty `names` clears the previous set.
   */
  reachConfigurationGlobals(
    names: ReadonlySet<string>,
    hidden: ReadonlySet<string>,
  ): string[] {
    const reached = [...names]
      .filter((n) => !hidden.has(n))
      .map((n) => this.configurationGlobals.get(n))
      .filter((g) => g !== undefined);
    this.setTestSharedGlobals(reached);
    return reached.map((g) => this.sharedGlobalPointerDeclaration(g.name));
  }

  /**
   * Generate a function signature using production codegen methods.
   * Returns the C++ return type and parameter strings.
   */
  generateFunctionSignature(func: FunctionDeclaration): {
    returnType: string;
    params: string[];
  } {
    return {
      returnType: this.functionReturnType(func),
      params: this.generateFunctionParams(func),
    };
  }

  /** Set names of SETUP variables that need "s." prefix. */
  setSetupVars(names: Iterable<string>): void {
    this.setupVarNames = new Set(names);
  }

  /** Clear SETUP variable tracking. */
  clearSetupVars(): void {
    this.setupVarNames.clear();
  }

  /** Populate the scope's variable→type map for POU invocation detection. */
  setScopeFromVarTypes(
    varTypes: Map<string, string>,
    typeRefs: ReadonlyMap<string, TypeReference> = new Map(),
    /** SETUP variables visible in this scope (upper case): mangled as setup members. */
    setupNames?: Iterable<string>,
    /** Variables declared in this scope (upper case): mangled as locals. */
    ownNames?: Iterable<string>,
  ): void {
    this.currentScopeVarTypes.clear();
    this.currentScopeVarTypeRefs.clear();
    this.currentScopeVarRefKinds.clear();
    for (const [name, typeName] of varTypes) {
      this.currentScopeVarTypes.set(name.toUpperCase(), typeName);
    }
    // The declared types, so `q = r` of two STRUCTs compares them memberwise
    for (const [name, typeRef] of typeRefs) {
      const upper = name.toUpperCase();
      this.currentScopeVarTypeRefs.set(upper, typeRef);
      if (
        typeRef.referenceKind !== undefined &&
        typeRef.referenceKind !== "none"
      ) {
        this.currentScopeVarRefKinds.set(upper, typeRef.referenceKind);
      }
    }
    const all = [...varTypes.keys()].map((n) => n.toUpperCase());
    const setup = new Set(
      setupNames === undefined
        ? []
        : [...setupNames].map((n) => n.toUpperCase()),
    );
    const own = new Set(
      ownNames === undefined
        ? setupNames === undefined
          ? all
          : []
        : [...ownNames].map((n) => n.toUpperCase()),
    );
    this.setupMangledNames = this.mangleLocalNames(setup);
    this.localMangledNames = this.mangleLocalNames(own);
  }

  /** What starts a variable declared without an initial value: a raw C++ value type has none. */
  uninitializedStart(type: TypeReference): string {
    return this.scalarTypeInit(type);
  }

  /** Whether `type` may be an ARRAY, a STRUCT, a block or a PROGRAM: it is not elementary, a reference or an INTERFACE. */
  holdsMembers(type: TypeReference): boolean {
    if (
      (type.referenceKind ?? "none") !== "none" ||
      (type.referenceChain?.length ?? 0) > 0
    ) {
      return false;
    }
    if (type.arrayDimensions !== undefined) return true;
    const base = this.comparedAliasBase(type.name);
    return (
      lookupBaseType(base) === undefined &&
      !this.knownInterfaceTypes.has(base.toUpperCase())
    );
  }

  /** The C++ name a SETUP member is declared under. */
  setupDeclarationName(name: string): string {
    return this.setupMangledNames.get(name.toUpperCase()) ?? name;
  }

  /** The C++ name a TEST local is declared under (mangled when it would hide a type). */
  localDeclarationName(name: string): string {
    return this.localMangledNames.get(name.toUpperCase()) ?? name;
  }

  /** Names C++ spells as unqualified type identifiers in a test main. */
  private cppTypeNames(): Set<string> {
    return new Set([
      ...this.knownFBTypes,
      ...this.knownInterfaceTypes,
      ...this.knownStructTypes,
    ]);
  }

  /** Mangled C++ names for the locals of `names` (upper case) that hide a type name. */
  private mangleLocalNames(names: ReadonlySet<string>): Map<string, string> {
    const types = this.cppTypeNames();
    const taken = new Set(names);
    const chosen = new Set<string>();
    const map = new Map<string, string>();
    for (const upper of [...names].sort()) {
      if (!types.has(upper)) continue;
      let candidate = `${upper}_`;
      while (
        types.has(candidate) ||
        taken.has(candidate) ||
        chosen.has(candidate)
      ) {
        candidate += "_";
      }
      chosen.add(candidate);
      map.set(upper, candidate);
    }
    return map;
  }

  /** The statements of `MOCK instance`, reached as any other access to the instance. */
  emitMock(instance: VariableExpression, indent: string): string[] {
    // The buffer holds the statements around a nested one
    const before = this.output.length;
    this.emitStatement(
      {
        kind: "AssignmentStatement",
        sourceSpan: instance.sourceSpan,
        target: withMembers(instance, ["__mocked_"]),
        value: {
          kind: "LiteralExpression",
          sourceSpan: instance.sourceSpan,
          literalType: "BOOL",
          value: true,
          rawValue: "TRUE",
        },
      },
      indent,
    );
    return this.output.splice(before);
  }

  /** The value an output has before a test sets it, put back when the test is over. */
  protected override keepMockedOutput(
    stmt: AssignmentStatement,
    indent: string,
  ): void {
    const { target, mockedOutput } = stmt;
    if (
      mockedOutput === undefined ||
      mockedOutput.reference ||
      target.kind !== "VariableExpression"
    ) {
      return;
    }
    const { steps } = mockedOutput;
    const instance = upToStep(target, steps - 1);
    const flag = this.generateLvalue(withMembers(instance, ["__mocked_"]));
    const output = this.generateLvalue(upToStep(target, steps));
    this.emit(`${indent}strucpp::mock_keep_output(${flag}, ${output});`);
  }

  /** How often the mocked `instance` was called, as a C++ expression. */
  emitMockCallCount(instance: VariableExpression): string {
    return this.emitExpression(
      withMembers(instance, ["__mock_state_", "call_count"]),
    );
  }

  /** Generate a C++ expression string from an AST Expression. */
  emitExpression(expr: Expression): string {
    return this.generateApart(expr);
  }

  /**
   * The operands of an assertion as C++ statements run in the order written,
   * and what names each value after them. A literal needs no statement.
   */
  emitAssertedOperands(operands: readonly Expression[]): {
    statements: string[];
    values: string[];
  } {
    const statements: string[] = [];
    const values = operands.map((operand, i) => {
      const cpp = this.emitExpression(operand);
      let inner = operand;
      while (inner.kind === "ParenthesizedExpression") inner = inner.expression;
      if (inner.kind === "LiteralExpression") return cpp;
      const name = `__v${i}`;
      // By reference: a block is not copied, an INTERFACE compares its address
      statements.push(`const auto& ${name} = strucpp::iec_snapshot(${cpp});`);
      return name;
    });
    return { statements, values };
  }

  /** `value`, the C++ of `operand` compared with `other`, as a failed assertion shows it. */
  shownOperand(
    operand: Expression,
    value: string,
    other: Expression | undefined,
  ): string {
    const beside = other?.resolvedType;
    // A library enumeration's bare value has no type of its own
    const type =
      operand.resolvedType?.typeKind !== "enum" &&
      beside?.typeKind === "enum" &&
      operand.kind === "VariableExpression" &&
      operand.fieldAccess.length === 0 &&
      (beside as EnumType).values.some(
        (v) => v.toUpperCase() === operand.name.toUpperCase(),
      ) &&
      !this.currentScopeVarTypes.has(operand.name.toUpperCase())
        ? beside
        : operand.resolvedType;
    if (type?.typeKind === "enum") {
      const { name, values } = type as EnumType;
      const names = values.map((member) => {
        const enumerator = this.emitExpression({
          kind: "VariableExpression",
          sourceSpan: operand.sourceSpan,
          name,
          subscripts: [],
          fieldAccess: [member],
          isDereference: false,
        });
        const spelled =
          this.options.spellings?.(member.toUpperCase(), name) ?? member;
        return `if (e == strucpp::enum_number(${enumerator})) return "${spelled}";`;
      });
      return `strucpp::ShownEnum{strucpp::enum_number(${value}), [](int64_t e) -> const char* { ${names.join(" ")} return nullptr; }}`;
    }
    if (type?.typeKind !== "elementary") return value;
    const long = LONG_TEMPORALS.find(
      (name) =>
        name ===
        canonicalElementaryName(this.comparedAliasBase(iecTypeName(type))),
    );
    return long === undefined
      ? value
      : `strucpp::shown_temporal<strucpp::LongTemporal::${long}>(${value})`;
  }

  /** The comparison of an assertion, on the values its operands gave, as the operator computes it. */
  emitAssertedComparison(
    comparison: BinaryExpression,
    left: string,
    right: string,
  ): { holds: string; structs: boolean } {
    return {
      holds: this.binaryExpressionCpp(comparison, left, right),
      structs:
        comparison.comparesReferences !== true &&
        (this.structOperandName(comparison.left) ??
          this.structOperandName(comparison.right)) !== undefined,
    };
  }

  /**
   * The variables of SETUP or a TEST whose initial value reads one declared
   * later, or itself. `locals`: C++ locals, which not even an address can name
   * before their declaration; those that only take addresses come first.
   */
  lateValuesOf(
    blocks: readonly VarBlock[],
    locals: boolean,
  ): LateInitialValues {
    const reading = this.lateInitialValues(blocks, undefined);
    if (!locals) return reading;
    const variables = blocks
      .flatMap((b) => b.declarations)
      .flatMap((d) =>
        d.names.map((n) => ({
          name: n.toUpperCase(),
          named: namesIn(d.initialValue),
        })),
      );
    const undeclared = new Set(variables.map((v) => v.name));
    const naming: LateInitialValues = new Map();
    for (const { name, named } of variables) {
      if (!reading.has(name) && [...named].some((n) => undeclared.has(n))) {
        naming.set(name, { readsItself: named.has(name) });
      } else {
        undeclared.delete(name);
      }
    }
    return new Map([...naming, ...reading]);
  }

  /**
   * Note `value` as stored late in the variable declared as `cppName`; returns
   * what follows its name in the declaration, the value it has until then.
   */
  declareLate(
    late: LateInitialValues,
    name: string,
    cppName: string,
    value: string,
    type: TypeReference,
  ): string {
    const first = this.noteLateValue(late, name, cppName, value, type);
    return first === undefined ? "{}" : ` = ${first}`;
  }

  /** The stores of the noted late values, in the order they read each other. */
  lateStores(late: LateInitialValues): string[] {
    return this.lateValueStores(late);
  }

  /** Initial values whose PROPERTYs are set after the instance's FB_init. */
  markInitialValues(blocks: readonly VarBlock[]): void {
    for (const block of blocks) this.markLateProperties(block);
  }

  /**
   * Generate C++ for a declaration's initial value, which unlike a plain
   * expression may be a structure initializer — that form needs the target's
   * C++ type to lower (see `generateInitializer`).
   */
  emitInitializer(
    expr: Expression,
    cppType: string,
    stTypeName: string | undefined,
    /** The variable declared, for a subrange fault. */
    declared?: Pick<VarDeclaration, "names" | "type">,
  ): string {
    const saved = this.outputTempFrame;
    const temps: string[] = [];
    this.outputTempFrame = temps;
    try {
      const value = this.generateInitializer(
        expr,
        cppType,
        stTypeName,
        undefined,
        declared?.names.join(", "),
        declared?.type,
      );
      return temps.length === 0
        ? value
        : `[&]() -> ${cppType} { ${temps.join(" ")} return ${value}; }()`;
    } finally {
      this.outputTempFrame = saved;
    }
  }

  /**
   * FB_init start-up statements for a SETUP declaration: the instance's
   * FB_init, with its declared arguments (empty when the feature is off or
   * the type has none).
   */
  emitSetupFbInit(decl: VarDeclaration, cppName: string): string[] {
    return this.fbInitInstanceLines(decl, cppName);
  }

  /** Generate C++ statement(s) and append to output buffer. */
  emitStatement(stmt: Statement, indent: string): void {
    this.generateStatements([stmt], indent);
  }

  /** Generate C++ statements that follow each other and append to output buffer. */
  emitStatements(stmts: Statement[], indent: string): void {
    this.generateStatements(stmts, indent);
  }

  /** Emit a nested assertion or mock statement through `emitter`. */
  setTestStatementEmitter(
    emitter: (stmt: AssertCall | MockStatement, indent: string) => string[],
  ): void {
    this.testStatementEmitter = emitter;
  }

  /** Make a RETURN in the statements emitted next return `value` (undefined: as in a POU). */
  setReturnValue(value: string | undefined): void {
    this.returnValueOverride = value;
  }

  /** Get the accumulated output lines. */
  getOutput(): string[] {
    return this.output;
  }

  /** Clear the accumulated output buffer. */
  clearOutput(): void {
    this.output.length = 0;
  }

  /**
   * Resolve a type to its C++ equivalent.
   * Accepts either a string type name or a TypeReference (preserving maxLength).
   * For POUs, maps to the C++ class name. For elementary types, delegates to base.
   */
  resolveType(typeOrName: TypeReference | string): string {
    if (typeof typeOrName === "string") {
      const pou = this.pouMap.get(typeOrName.toUpperCase());
      if (pou) return pou.cppClassName;
      return this.mapVarTypeToCpp(typeOrName);
    }
    const reference =
      (typeOrName.referenceKind ?? "none") !== "none" ||
      (typeOrName.referenceChain?.length ?? 0) > 0;
    if (!reference) {
      const pou = this.pouMap.get(typeOrName.name.toUpperCase());
      if (pou) return pou.cppClassName;
    }
    // Use mapTypeRefToCpp to handle inline array types (__INLINE_ARRAY_*)
    // with arrayDimensions and elementTypeName
    return this.mapTypeRefToCpp(typeOrName);
  }

  // --- Hook overrides ---

  protected override isTestMainCodegen(): boolean {
    return true;
  }

  protected override resolveVariableBaseName(name: string): string {
    if (this.setupVarNames.has(name)) {
      return `s.${this.setupDeclarationName(name)}`;
    }
    const local = this.localDeclarationName(name);
    return local !== name ? local : super.resolveVariableBaseName(name);
  }

  /**
   * Override function call generation to skip std registry for user-defined functions.
   * In test context, user-defined functions like Add() should not be mapped to standard
   * library ADD() because the std library templates expect IECVar-wrapped arguments.
   */
  protected override generateFunctionCallExpression(
    expr: FunctionCallExpression,
  ): string {
    // With the AST the production path binds named arguments, defaults and
    // omitted outputs, and already prefers a user FUNCTION.
    if (
      this.ast === undefined &&
      this.userFunctionNames.has(expr.functionName.toUpperCase())
    ) {
      const args = expr.arguments
        .map((arg) => this.generateExpression(arg.value))
        .join(", ");
      return `${expr.functionName}(${args})`;
    }
    return super.generateFunctionCallExpression(expr);
  }

  protected override emitPOUCallLine(
    instanceName: string,
    rawName: string,
    indent: string,
  ): void {
    const varType = this.currentScopeVarTypes.get(rawName.toUpperCase());
    if (
      instanceName === this.resolveVariableBaseName(rawName) &&
      varType &&
      this.knownProgramTypes.has(varType.toUpperCase())
    ) {
      this.emit(`${indent}${instanceName}.run();`);
    } else {
      this.emit(`${indent}${instanceName}();`);
    }
  }
}
