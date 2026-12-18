// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library namespaces (feature library_namespaces): a library's POUs, types,
 * globals and enumerations named through its namespace, `NS.F(...)`,
 * `t : NS.TON`, `NS.G`, `NS.E.Member`. With the feature on, each qualified
 * name is replaced by the bare name before semantic analysis, so it is then
 * checked and generated as the bare name is; one naming a library's
 * declaration that another library's of the same name hides is replaced by
 * its renamed name instead (clash-renames.ts). A namespace is the manifest's
 * `stNamespace`, or for an archive without one its name with every character
 * other than a letter, digit or underscore as `_`. See docs/DIALECTS.md.
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  FunctionDeclaration,
  InterfaceDeclaration,
  ProgramDeclaration,
  Statement,
  TestFile,
  TypeReference,
  VarDeclaration,
  VariableExpression,
  VarBlock,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import { LibraryBlockResolver } from "../library/library-base.js";
import type { CompileError, SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";
import {
  addClashRename,
  clashRenameRefusal,
  clashRenameTakenBy,
  clashRenamedName,
  type ClashRenames,
} from "../library/clash-renames.js";

/** The ST namespace of a library archive (manifest `stNamespace`, else from its name). */
export function libraryStNamespace(archive: StlibArchive): string {
  const recorded = archive.manifest.stNamespace;
  return typeof recorded === "string" && recorded.length > 0
    ? recorded
    : stNamespaceOfName(archive.manifest.name);
}

/** The ST namespace a library name gives: non-identifier characters become `_`. */
export function stNamespaceOfName(name: string): string {
  return name.replace(/[^A-Za-z0-9_]/g, "_");
}

interface NamespaceInfo {
  /** The library's name, for messages. */
  library: string;
  /** The namespace as the library records it, for messages. */
  spelled: string;
  /** Upper-cased names the library declares: POUs, types, globals. */
  names: Set<string>;
  /** Upper-cased enumeration names. */
  enums: Set<string>;
  /** Upper-cased FUNCTION and global names: what a qualified call can name. */
  functions: Set<string>;
  /** Upper-cased names the archive emits under a `cppName`. */
  cppNamed: Set<string>;
}

export interface LibraryNamespaceOptions {
  /** The feature library_namespaces is on. */
  enabled: boolean;
  /** The message for a qualified name written without the feature. */
  featureMessage: (construct: string) => string;
  /** A test file: lower a known name even after reporting the missing feature, so no follow-ups follow. */
  lowerWhenDisabled?: boolean;
  /**
   * Filled with each library declaration a qualified name reaches past the
   * one its bare name resolves to: it is lowered to its renamed name
   * (see clash-renames.ts). Without it (a library being compiled: its
   * archive must not record renamed names), such a name is refused.
   */
  clashRenames?: ClashRenames;
}

/**
 * Replace each library-namespace-qualified name in `ast` by its bare name
 * (the feature on), or report it (the feature off). A namespace that names a
 * declaration of the sources (a variable, POU, type or global list) is not
 * taken as one.
 */
export function lowerLibraryNamespaces(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  options: LibraryNamespaceOptions,
): CompileError[] {
  const namespaces = new Map<string, NamespaceInfo>();
  /** Each upper-cased name → the library whose declaration is used (the first). */
  const owner = new Map<string, string>();
  /** The same, among the libraries other than the standard functions'. */
  const libraryOwner = new Map<string, string>();
  /** Upper-cased names some library declares as other than a FUNCTION. */
  const nonFunctionNames = new Set<string>();
  for (const archive of archives) {
    const ns = libraryStNamespace(archive).toUpperCase();
    const m = archive.manifest;
    for (const d of [
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
      ...(m.globals ?? []),
    ]) {
      nonFunctionNames.add(d.name.toUpperCase());
    }
    const info = namespaces.get(ns) ?? {
      library: m.name,
      spelled: libraryStNamespace(archive),
      names: new Set<string>(),
      enums: new Set<string>(),
      functions: new Set<string>(),
      cppNamed: new Set<string>(),
    };
    for (const d of [...m.functions, ...(m.globals ?? [])]) {
      info.functions.add(d.name.toUpperCase());
    }
    for (const d of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
      ...(m.globals ?? []),
    ]) {
      const upper = d.name.toUpperCase();
      info.names.add(upper);
      if (!owner.has(upper)) owner.set(upper, m.name);
      if (!libraryOwner.has(upper) && m.name !== STD_FUNCTIONS_LIBRARY) {
        libraryOwner.set(upper, m.name);
      }
      if (d.cppName !== undefined) info.cppNamed.add(upper);
    }
    for (const t of m.types) {
      if (t.kind === "enum") info.enums.add(t.name.toUpperCase());
    }
    namespaces.set(ns, info);
  }
  if (namespaces.size === 0) return [];

  // Names a qualifier could otherwise be: the sources' and every library's,
  // but a library FUNCTION's (a FUNCTION has no members: `LN.NEG`)
  const declared = sourceDeclaredNames(ast);
  const taken = new Set([...declared, ...nonFunctionNames]);
  const errors: CompileError[] = [];
  /** Each renamed name → the library and upper-cased name it was lowered from. */
  const renamedDeclarations = new Map<
    string,
    { library: string; upper: string }
  >();
  const report = (message: string, span: SourceSpan): void => {
    errors.push({
      message,
      line: span.startLine,
      column: span.startCol,
      ...(span.file !== undefined ? { file: span.file } : {}),
      severity: "error",
    });
  };

  /**
   * The bare name for `ns.name`, or undefined (not a namespace, or refused).
   * `locals` are the variable names of the POU the reference is in.
   */
  const resolve = (
    ns: string,
    name: string,
    span: SourceSpan,
    locals: ReadonlySet<string>,
  ): string | undefined => {
    const nsUpper = ns.toUpperCase();
    const info = namespaces.get(nsUpper);
    if (info === undefined || locals.has(nsUpper) || taken.has(nsUpper)) {
      return undefined;
    }
    const upper = name.toUpperCase();
    const written = `${info.spelled}.${name}`;
    if (!options.enabled) {
      report(
        options.featureMessage(
          `Qualifying '${name}' by the namespace of library ${info.library}`,
        ),
        span,
      );
      if (
        options.lowerWhenDisabled === true &&
        info.names.has(upper) &&
        !declared.has(upper) &&
        !locals.has(upper)
      ) {
        return name;
      }
      return undefined;
    }
    if (!info.names.has(upper)) {
      report(
        `Library ${info.library} (namespace '${info.spelled}') declares no '${name}'`,
        span,
      );
      return undefined;
    }
    if (declared.has(upper) || locals.has(upper)) {
      report(
        `'${written}' names the '${name}' of library ${info.library}, which a declaration of the same name hides here`,
        span,
      );
      return undefined;
    }
    const used = owner.get(upper);
    // A declaration emitted under its cppName is qualified past a standard function of its name
    const pastStandard =
      used === STD_FUNCTIONS_LIBRARY &&
      info.cppNamed.has(upper) &&
      libraryOwner.get(upper) === info.library;
    if (used !== undefined && used !== info.library && !pastStandard) {
      // Renamed beside the first library's, unless that one is the standard functions'
      const archive = archives.find((a) => a.manifest.name === info.library);
      const renamable =
        used !== STD_FUNCTIONS_LIBRARY &&
        archive !== undefined &&
        clashRenameRefusal(archive, upper) === undefined;
      if (renamable && options.clashRenames === undefined) {
        report(
          `'${written}' names the '${name}' of library ${info.library}, but library ${used} also declares '${name}': ` +
            `a library being compiled can use only the first library's declaration of a name two libraries declare`,
          span,
        );
        return undefined;
      }
      // Its new name taken: refused here, so analysis never binds it to the other declaration
      const takenBy = renamable
        ? (clashRenameTakenBy(archives, upper, info.library) ??
          (declared.has(clashRenamedName(upper, info.library))
            ? "the sources"
            : undefined))
        : undefined;
      if (takenBy !== undefined) {
        report(
          `'${written}' names the '${name}' of library ${info.library}, which needs a C++ name of its own ` +
            `beside library ${used}'s, but ${takenBy === "the sources" ? takenBy : `library ${takenBy}`} declares the name it would take`,
          span,
        );
        return undefined;
      }
      if (renamable && options.clashRenames !== undefined) {
        addClashRename(options.clashRenames, info.library, upper);
        const renamed = clashRenamedName(upper, info.library);
        renamedDeclarations.set(renamed, { library: info.library, upper });
        return renamed;
      }
      report(
        `'${written}' names the '${name}' of library ${info.library}, but library ${used} also declares '${name}' and its one is used; a name two libraries declare cannot be qualified`,
        span,
      );
      return undefined;
    }
    return name;
  };

  // A qualified call names a FUNCTION; a TYPE or FUNCTION_BLOCK is refused
  const reportTypeCall = (
    info: NamespaceInfo,
    ns: string,
    name: string,
    span: SourceSpan,
  ): void => {
    report(
      `'${ns}.${name}' calls '${name}' of library ${info.library}, which is not a FUNCTION`,
      span,
    );
  };

  const none: ReadonlySet<string> = new Set();
  /**
   * `bound`: an inline ARRAY bound, where a `LIST.K` naming a declaration of
   * the sources stays as written; only a name a library declares is lowered.
   */
  const lowerNode = (
    node: ASTNode,
    locals: ReadonlySet<string>,
    bound = false,
  ): void => {
    walkAST(node, (n) => {
      switch (n.kind) {
        case "FunctionCallExpression": {
          const call = n as FunctionCallExpression;
          const dot = call.functionName.indexOf(".");
          if (dot <= 0 || call.functionName.indexOf(".", dot + 1) !== -1) {
            break;
          }
          const ns = call.functionName.slice(0, dot);
          const written = call.functionName.slice(dot + 1);
          const bare = resolve(ns, written, call.sourceSpan, locals);
          if (bare !== undefined) {
            const info = namespaces.get(ns.toUpperCase())!;
            // A refused call stays qualified: no check of it follows
            if (!info.functions.has(written.toUpperCase())) {
              if (options.enabled) {
                reportTypeCall(info, ns, written, call.sourceSpan);
              }
              call.namespaceLibrary = info.library;
              break;
            }
            call.functionName = bare;
            call.namespaceLibrary = info.library;
          } else {
            const nsUpper = ns.toUpperCase();
            const info = namespaces.get(nsUpper);
            if (
              info !== undefined &&
              !locals.has(nsUpper) &&
              !taken.has(nsUpper)
            ) {
              call.namespaceLibrary = info.library;
            }
          }
          break;
        }
        case "VariableExpression": {
          const v = n as VariableExpression;
          const first = v.fieldAccess[0];
          const step = v.accessChain?.[0];
          if (
            first === undefined ||
            (step !== undefined && step.kind !== "field")
          ) {
            break;
          }
          const upper = first.toUpperCase();
          if (
            bound &&
            (namespaces.get(v.name.toUpperCase())?.names.has(upper) !== true ||
              declared.has(upper))
          ) {
            break;
          }
          const reported = errors.length;
          let bare = resolve(v.name, first, v.sourceSpan, locals);
          // A bound refused for a POU's variable of the name is reported once
          if (bare === undefined && bound && errors.length > reported) {
            bare = locals.has(upper) ? first : undefined;
          }
          if (bare === undefined) {
            const nsUpper = v.name.toUpperCase();
            const info = namespaces.get(nsUpper);
            if (
              info !== undefined &&
              !locals.has(nsUpper) &&
              !taken.has(nsUpper)
            ) {
              v.libraryQualified = info.library;
            }
            break;
          }
          v.name = bare;
          const library =
            renamedDeclarations.get(bare)?.library ?? owner.get(upper);
          if (library !== undefined) v.libraryQualified = library;
          v.fieldAccess = v.fieldAccess.slice(1);
          if (v.accessChain !== undefined) {
            const rest = v.accessChain.slice(1);
            if (rest.length > 0) v.accessChain = rest;
            else delete v.accessChain;
          }
          break;
        }
        case "TypeReference": {
          const t = n as TypeReference;
          // An inline ARRAY's synthetic name carries its element type too.
          for (const key of ["name", "elementTypeName"] as const) {
            const text = t[key];
            if (text === undefined) continue;
            const m = /^(__INLINE_ARRAY_|__VLA_\d+D_)?([^.]+)\.([^.]+)$/.exec(
              text,
            );
            if (m === null) continue;
            const bare = resolve(m[2]!, m[3]!, t.sourceSpan, none);
            if (bare !== undefined) {
              t[key] = `${m[1] ?? ""}${bare}`;
              const info = namespaces.get(m[2]!.toUpperCase());
              const library =
                renamedDeclarations.get(bare)?.library ??
                info?.library ??
                owner.get(m[3]!.toUpperCase());
              if (library !== undefined) t.libraryQualified = library;
            } else {
              const nsUpper = m[2]!.toUpperCase();
              const info = namespaces.get(nsUpper);
              if (info !== undefined && !taken.has(nsUpper)) {
                t.libraryQualified = info.library;
              }
            }
          }
          // An inline ARRAY's bounds the AST builder left unresolved
          for (const dim of t.unresolvedArray?.dimensions ?? []) {
            lowerNode(dim.start, locals, true);
            lowerNode(dim.end, locals, true);
          }
          break;
        }
      }
    });
  };

  for (const p of ast.programs) lowerNode(p, variableNames(p.varBlocks, p));
  for (const f of ast.functions) lowerNode(f, variableNames(f.varBlocks, f));
  // `EXTENDS NS.X` / `IMPLEMENTS NS.I`: a library block or interface named
  // through its namespace. Refused for the feature only, it is still that
  // one, so its members are not reported again as undeclared.
  const lowerBase = (written: string, span: SourceSpan): string => {
    const dot = written.indexOf(".");
    if (dot <= 0) return written;
    const reported = errors.length;
    const bare = resolve(
      written.slice(0, dot),
      written.slice(dot + 1),
      span,
      none,
    );
    if (bare !== undefined) return bare;
    return !options.enabled && errors.length > reported
      ? written.slice(dot + 1)
      : written;
  };
  for (const fb of ast.functionBlocks) {
    if (fb.extends !== undefined) {
      fb.extends = lowerBase(fb.extends, fb.sourceSpan);
    }
    if (fb.implements !== undefined) {
      fb.implements = fb.implements.map((i) => lowerBase(i, fb.sourceSpan));
    }
  }
  for (const itf of ast.interfaces) {
    if (itf.extends !== undefined) {
      itf.extends = itf.extends.map((i) => lowerBase(i, itf.sourceSpan));
    }
  }
  // `TYPE S EXTENDS NS.ST`: the base is a library STRUCT named the same way
  for (const t of ast.types) {
    const base = t.extends;
    const dot = base?.name.indexOf(".") ?? -1;
    if (base === undefined || dot <= 0) continue;
    const reported = errors.length;
    const bare = resolve(
      base.name.slice(0, dot),
      base.name.slice(dot + 1),
      base.sourceSpan,
      none,
    );
    // Reported once: the base then keeps its bare name
    if (bare !== undefined) base.name = bare;
    else if (errors.length > reported) base.name = base.name.slice(dot + 1);
  }
  for (const fb of ast.functionBlocks) {
    lowerNode(fb, blockMemberNames(fb, ast, archives, renamedDeclarations));
  }
  for (const a of ast.actions) lowerNode(a, none);
  for (const i of ast.interfaces) lowerNode(i, none);
  for (const t of ast.types) lowerNode(t, none);
  for (const b of ast.globalVarBlocks) lowerNode(b, none);
  for (const c of ast.configurations) lowerNode(c, none);
  return errors;
}

/**
 * Lower the library-namespace-qualified names of a test file (`NS.X`) as
 * `lowerLibraryNamespaces` lowers the sources'. Its SETUP, TEARDOWN and TEST
 * bodies and variables are lowerable roots of their own.
 */
export function lowerTestFileLibraryNamespaces(
  testFile: TestFile,
  sourceAst: CompilationUnit | undefined,
  archives: readonly StlibArchive[],
  options: LibraryNamespaceOptions,
): CompileError[] {
  if (archives.length === 0) {
    testFile.libraryNamespacesLowered = true;
    return [];
  }
  const at: SourceSpan = testFile.setup?.sourceSpan ??
    testFile.testCases[0]?.sourceSpan ?? {
      file: testFile.fileName,
      startLine: 1,
      startCol: 1,
      endLine: 1,
      endCol: 1,
    };
  const intType = (span: SourceSpan): TypeReference => ({
    kind: "TypeReference",
    sourceSpan: span,
    name: "INT",
    isReference: false,
    referenceKind: "none",
  });
  const testPrograms: ProgramDeclaration[] = [];
  const program = (
    name: string,
    varBlocks: VarBlock[],
    body: readonly Statement[],
    span: SourceSpan,
  ): ProgramDeclaration => ({
    kind: "ProgramDeclaration",
    name,
    varBlocks,
    methods: [],
    actions: [],
    body: body as Statement[],
    sourceSpan: span,
  });
  // Only the SETUP program lowers the SETUP declarations: other roots get
  // name-only placeholders so their locals include the setup variables.
  const setupNameBlocks = (): VarBlock[] =>
    (testFile.setup?.varBlocks ?? []).map((block) => ({
      ...block,
      declarations: block.declarations.map((decl) => {
        const nameOnly: VarDeclaration = {
          ...decl,
          names: [...decl.names],
          type: intType(decl.sourceSpan),
        };
        delete nameOnly.initialValue;
        delete nameOnly.fbInitArguments;
        return nameOnly;
      }),
    }));
  if (testFile.setup) {
    testPrograms.push(
      program(
        "__TESTFILE_SETUP",
        testFile.setup.varBlocks,
        testFile.setup.body as unknown as Statement[],
        testFile.setup.sourceSpan,
      ),
    );
  }
  if (testFile.teardown) {
    testPrograms.push(
      program(
        "__TESTFILE_TEARDOWN",
        setupNameBlocks(),
        testFile.teardown.body as unknown as Statement[],
        testFile.teardown.sourceSpan,
      ),
    );
  }
  testFile.testCases.forEach((tc, i) => {
    testPrograms.push(
      program(
        `__TESTFILE_TEST_${i + 1}`,
        [...setupNameBlocks(), ...tc.varBlocks],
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
  const synthetic: CompilationUnit = {
    kind: "CompilationUnit",
    sourceSpan: at,
    programs: [...sourcePrograms, ...testPrograms],
    functions: sourceFunctions,
    functionBlocks: sourceFbs,
    interfaces: sourceInterfaces,
    types: [...(sourceAst?.types ?? []), ...(testFile.inlineTypes ?? [])],
    configurations: sourceAst?.configurations ?? [],
    globalVarBlocks: sourceAst?.globalVarBlocks ?? [],
    actions: [],
  };
  const errors = lowerLibraryNamespaces(synthetic, archives, {
    ...options,
    ...(options.clashRenames === undefined ? { clashRenames: new Map() } : {}),
  });
  testFile.libraryNamespacesLowered = true;
  return errors;
}

/**
 * Upper-cased names a function block reaches as members: its variables,
 * methods, properties and actions and those of each EXTENDS base, a
 * library block's included.
 */
function blockMemberNames(
  fb: FunctionBlockDeclaration,
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  renamed: ReadonlyMap<string, { library: string; upper: string }>,
): Set<string> {
  const names = variableNames(fb.varBlocks, fb);
  const seen = new Set<string>();
  let current: string | undefined = fb.name.toUpperCase();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const upper: string = current;
    const own = ast.functionBlocks.find((f) => f.name.toUpperCase() === upper);
    if (own === undefined) break;
    for (const n of variableNames(own.varBlocks, own)) names.add(n);
    for (const m of [...own.methods, ...own.properties, ...own.actions]) {
      names.add(m.name.toUpperCase());
    }
    current = own.extends?.toUpperCase();
  }
  if (current === undefined) return names;
  const resolver = new LibraryBlockResolver(archives);
  // A renamed block (`EXTENDS LB.FB_X`) is its library's; each base is the
  // library its extending archive records
  const from = renamed.get(current);
  let ref =
    from !== undefined
      ? resolver.find(from.upper, from.library)
      : resolver.find(current);
  const seenBlocks = new Set<string>();
  while (ref !== undefined) {
    const key = `${ref.archive.manifest.name.toUpperCase()}\u0000${ref.fb.name.toUpperCase()}`;
    if (seenBlocks.has(key)) break;
    seenBlocks.add(key);
    const lib = ref.fb;
    for (const m of [
      ...lib.inputs,
      ...lib.outputs,
      ...lib.inouts,
      ...(lib.locals ?? []),
      ...(lib.methods ?? []),
      ...(lib.properties ?? []),
    ]) {
      names.add(m.name.toUpperCase());
    }
    ref = resolver.base(ref);
  }
  return names;
}

/** Upper-cased names of the variables of `blocks` and of every block nested in `pou` (methods, accessors). */
function variableNames(blocks: readonly VarBlock[], pou: ASTNode): Set<string> {
  const names = new Set<string>();
  const add = (list: readonly VarBlock[]): void => {
    for (const b of list) {
      for (const d of b.declarations) {
        for (const n of d.names) names.add(n.toUpperCase());
      }
    }
  };
  add(blocks);
  walkAST(pou, (n) => {
    if (n.kind === "VarBlock") add([n as VarBlock]);
  });
  return names;
}

/** Upper-cased names the sources declare at the top: POUs, types, globals, global lists. */
export function sourceDeclaredNames(ast: CompilationUnit): Set<string> {
  const names = new Set<string>();
  for (const d of [
    ...ast.programs,
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.interfaces,
    ...ast.types,
    ...ast.configurations,
  ]) {
    names.add(d.name.toUpperCase());
  }
  const blocks = [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ];
  for (const b of blocks) {
    if (b.globalListName !== undefined) {
      names.add(b.globalListName.toUpperCase());
    }
    for (const d of b.declarations) {
      for (const n of d.names) names.add(n.toUpperCase());
    }
  }
  return names;
}
