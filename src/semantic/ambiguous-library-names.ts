// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A bare name two loaded libraries declare: it resolves to the first loaded
 * library's declaration, and a warning says so once per name per POU (per
 * TEST, SETUP or TEARDOWN of a test file), naming every declaring library.
 * A qualified `NS.X` (feature library_namespaces) chooses one and does not
 * warn. Read before the namespace lowering, which makes `NS.X` bare, and
 * from the archives as analysis sees them: a bundled declaration a user
 * library replaces and a yielded Table 36 FUNCTION are gone. The standard
 * functions' library is left out: its FUNCTIONs overload. With the feature
 * off, two non-bundled libraries declaring one name are already an error
 * (override-library.ts `duplicateLibraryNames`), so only the rest warn.
 * See docs/DIALECTS.md "Library namespaces".
 */

import { blockNamed, declarationNamed } from "../frontend/declaration-index.js";
import type {
  ActionDeclaration,
  ArrayDefinition,
  ASTNode,
  CompilationUnit,
  FunctionCallExpression,
  MockFunctionStatement,
  TestFile,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  EnumDefinition,
  FunctionBlockDeclaration,
  ProgramDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import type { CompileError, SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { clashRenameRefusal } from "../library/clash-renames.js";
import { LibraryBlockResolver } from "../library/library-base.js";
import {
  librarySpelling,
  withLibraryOverrides,
} from "../library/override-library.js";
import { withYieldedFunctions } from "../library/yield-library.js";
import {
  libraryStNamespace,
  sourceDeclaredNames,
  type SiblingLibraryNamespace,
} from "./library-namespaces.js";
import { spellingsOf } from "./declared-spellings.js";
import type { NameLocator } from "./iec3-rules.js";

/** One library declaring an ambiguous name. */
interface Declarer {
  /** The library's name. */
  library: string;
  /** Its ST namespace as the library records it. */
  namespace: string;
  /** `namespace.X` reaches this declaration (the feature on). */
  qualifiable: boolean;
}

/** A name more than one library declares. */
export interface AmbiguousName {
  /** As the first library spells it. */
  name: string;
  /** The declaring libraries, in load order: the first is the one used. */
  declarers: readonly Declarer[];
}

/** Each upper-cased ambiguous name → how it is declared. */
export type AmbiguousLibraryNames = ReadonlyMap<string, AmbiguousName>;

export interface AmbiguousNameOptions {
  /** The feature library_namespaces is on. */
  namespaces: boolean;
  /** A library is being compiled: `NS.X` past the first library's is refused there. */
  libraryCompile?: boolean;
  /** Sibling libraries of a multi-library group compile: their qualifiers are known. */
  siblings?: readonly SiblingLibraryNamespace[];
}

/** True when `archive` records a distinct emitted C++ name for its declaration `upper`. */
function archiveHasCppName(archive: StlibArchive, upper: string): boolean {
  const m = archive.manifest;
  return [
    ...m.functions,
    ...m.functionBlocks,
    ...m.types,
    ...(m.interfaces ?? []),
    ...(m.globals ?? []),
  ].some(
    (d) =>
      d.name.toUpperCase() === upper &&
      d.cppName !== undefined &&
      d.cppName.toUpperCase() !== upper,
  );
}

/**
 * The names more than one library declares, as analysis sees them (bundled
 * replacements and yields applied), in `archives`' load order. With the
 * feature off, a name two non-bundled libraries declare is left out: it is
 * refused on its own.
 */
export function ambiguousLibraryNames(
  archives: readonly StlibArchive[],
  options: AmbiguousNameOptions,
): AmbiguousLibraryNames {
  const effective = withLibraryOverrides(
    withYieldedFunctions(archives),
  ).archives;
  const byName = new Map<
    string,
    Array<Declarer & { builtin: boolean; archive: StlibArchive }>
  >();
  for (const archive of effective) {
    const m = archive.manifest;
    if (m.name === STD_FUNCTIONS_LIBRARY) continue;
    for (const d of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
      ...(m.globals ?? []),
    ]) {
      const upper = d.name.toUpperCase();
      const list = byName.get(upper) ?? [];
      if (list.some((e) => e.library === m.name)) continue;
      const first = list.length === 0;
      list.push({
        library: m.name,
        namespace: libraryStNamespace(archive),
        builtin: m.isBuiltin,
        archive,
        // Past the first: renamed beside it (clash-renames.ts), or its archive
        // already records a cppName of its own
        qualifiable:
          options.namespaces &&
          (first ||
            archiveHasCppName(archive, upper) ||
            (options.libraryCompile !== true &&
              clashRenameRefusal(archive, upper, effective) === undefined)),
      });
      byName.set(upper, list);
    }
  }
  const result = new Map<string, AmbiguousName>();
  for (const [upper, list] of byName) {
    if (list.length < 2) continue;
    if (!options.namespaces && list.filter((e) => !e.builtin).length > 1) {
      continue;
    }
    result.set(upper, {
      name: librarySpelling(list[0]!.archive, upper),
      declarers: list.map(({ library, namespace, qualifiable }) => ({
        library,
        namespace,
        qualifiable,
      })),
    });
  }
  return result;
}

/** The warning for a bare use of `ambiguous`. */
export function ambiguousNameWarning(ambiguous: AmbiguousName): string {
  const { name, declarers } = ambiguous;
  const libs = declarers.map((d) => `'${d.library}'`);
  const listed =
    libs.length === 2
      ? libs.join(" and ")
      : `${libs.slice(0, -1).join(", ")} and ${libs[libs.length - 1]!}`;
  const qualified = declarers
    .filter((d) => d.qualifiable)
    .map((d) => `${d.namespace}.${name}`);
  const hint =
    qualified.length > 1
      ? `. Write ${qualified.slice(0, -1).join(", ")} or ${qualified[qualified.length - 1]!} to choose one`
      : qualified.length === 1
        ? `. Write ${qualified[0]!} to name it explicitly`
        : "";
  return (
    `'${name}' is ambiguous: the libraries ${listed} declare it, and the bare name ` +
    `takes the declaration of '${declarers[0]!.library}', the first loaded${hint}`
  );
}

/**
 * Collects each bare use of an ambiguous name, once per name per scope.
 * `scope` keys the POU (or test block) a use is in.
 */
class UseCollector {
  readonly warnings: CompileError[] = [];
  private readonly seen = new Set<string>();

  constructor(
    private readonly ambiguous: AmbiguousLibraryNames,
    /** Upper-cased namespaces: `NS.X` is qualified, not a use of `NS`. */
    private readonly namespaces: ReadonlyMap<string, ReadonlySet<string>>,
    /** Upper-cased names the sources declare: those win over a library's. */
    private readonly declared: ReadonlySet<string>,
    /** Finds a name inside a span that starts elsewhere (`ARRAY[..] OF X`, `EXTENDS X`). */
    private readonly locate?: NameLocator,
    /** Upper-cased sibling library namespaces of a group compile. */
    private readonly siblingNamespaces: ReadonlySet<string> = new Set(),
  ) {}

  /** Record `written` used bare at `span` in `scope`, `locals` hiding it. */
  use(
    scope: string,
    written: string,
    span: SourceSpan,
    locals: ReadonlySet<string>,
    /** The span starts before the name: find it there. */
    within = false,
  ): void {
    const upper = written.toUpperCase();
    const ambiguous = this.ambiguous.get(upper);
    if (ambiguous === undefined) return;
    if (this.declared.has(upper) || locals.has(upper)) return;
    const key = `${scope}\u0000${upper}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const at =
      within && this.locate !== undefined
        ? this.locate(written, span)
        : { line: span.startLine, column: span.startCol };
    this.warnings.push({
      message: ambiguousNameWarning(ambiguous),
      line: at.line,
      column: at.column,
      ...(span.file !== undefined ? { file: span.file } : {}),
      severity: "warning",
    });
  }

  /** `first.next` is a library namespace qualifying `next`. */
  private qualifies(first: string, next: string | undefined): boolean {
    if (next === undefined) return false;
    const upper = first.toUpperCase();
    return (
      this.siblingNamespaces.has(upper) ||
      this.namespaces.get(upper)?.has(next.toUpperCase()) === true
    );
  }

  /** Each bare name referenced in `nodes` (an ACTION's: its body, which walkAST does not enter). */
  walk(
    scope: string,
    nodes: ASTNode | readonly ASTNode[],
    locals: ReadonlySet<string>,
  ): void {
    if (Array.isArray(nodes)) {
      for (const n of nodes as readonly ASTNode[]) this.walk(scope, n, locals);
      return;
    }
    const node = nodes as ASTNode;
    if (node.kind === "ActionDeclaration") {
      this.walk(scope, (node as ActionDeclaration).body, locals);
      return;
    }
    walkAST(node, (n) => {
      switch (n.kind) {
        case "FunctionCallExpression": {
          const call = n as FunctionCallExpression;
          if (call.namespaceLibrary !== undefined) break;
          const parts = call.functionName.split(".");
          if (this.qualifies(parts[0]!, parts[1])) break;
          this.use(scope, parts[0]!, call.sourceSpan, locals);
          break;
        }
        case "VariableExpression": {
          const v = n as VariableExpression;
          if (v.libraryQualified !== undefined) break;
          if (this.qualifies(v.name, v.fieldAccess[0])) break;
          this.use(scope, v.name, v.sourceSpan, locals);
          break;
        }
        case "TypeReference": {
          const t = n as TypeReference;
          // The bounds and lengths, which walkAST does not enter
          for (const e of [
            ...(t.unresolvedArray?.dimensions ?? []).flatMap((d) => [
              d.start,
              d.end,
            ]),
            t.lengthExpression,
            t.elementLengthExpression,
          ]) {
            if (e !== undefined) this.walk(scope, e, locals);
          }
          for (const length of [t.maxLength, t.elementMaxLength]) {
            if (typeof length !== "string") continue;
            this.use(
              scope,
              length.replace(/^\./, ""),
              t.sourceSpan,
              locals,
              true,
            );
          }
          if (t.libraryQualified !== undefined) break;
          for (const text of [t.name, t.elementTypeName]) {
            if (text === undefined) continue;
            const bare = text.replace(/^(__INLINE_ARRAY_|__VLA_\d+D_)/, "");
            if (bare.includes(".")) continue;
            this.use(scope, bare, t.sourceSpan, locals, true);
          }
          if (t.inlineDefinition !== undefined) {
            this.walk(scope, t.inlineDefinition, locals);
          }
          // An array of arrays' element, before lowering hoists it to a TYPE
          if (t.elementArray !== undefined) {
            this.walk(scope, t.elementArray.definition, locals);
          }
          break;
        }
        case "ArrayDefinition": {
          const element = (n as ArrayDefinition).elementArray;
          if (element !== undefined) {
            this.walk(scope, element.definition, locals);
          }
          break;
        }
        case "MockFunctionStatement": {
          const mock = n as MockFunctionStatement;
          this.use(scope, mock.functionName, mock.sourceSpan, locals);
          break;
        }
      }
    });
  }

  /** A base or interface name written as a string (`EXTENDS X`, `IMPLEMENTS I`). */
  base(scope: string, written: string, span: SourceSpan): void {
    if (written.includes(".")) return;
    this.use(scope, written, span, new Set(), true);
  }
}

/** Upper-cased namespace → the upper-cased names its library declares. */
function namespaceNames(
  archives: readonly StlibArchive[],
): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const archive of archives) {
    const ns = libraryStNamespace(archive).toUpperCase();
    const names = result.get(ns) ?? new Set<string>();
    const m = archive.manifest;
    for (const d of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
      ...(m.globals ?? []),
    ]) {
      names.add(d.name.toUpperCase());
    }
    result.set(ns, names);
  }
  return result;
}

/** Upper-cased names `blocks` declare (a VAR_EXTERNAL of a library global is refused on its own). */
function varNames(blocks: readonly VarBlock[] | undefined): Set<string> {
  const names = new Set<string>();
  for (const b of blocks ?? []) {
    for (const d of b.declarations) {
      for (const n of d.names) names.add(n.toUpperCase());
    }
  }
  return names;
}

/** `a` with `b` added. */
function union(a: ReadonlySet<string>, b: Iterable<string>): Set<string> {
  const out = new Set(a);
  for (const n of b) out.add(n);
  return out;
}

/**
 * Upper-cased enumeration values the sources declare, in a TYPE or written
 * inline in a declaration: a bare one is the enumeration's, not a library's.
 */
function enumValueNames(nodes: readonly ASTNode[]): Set<string> {
  const names = new Set<string>();
  for (const node of nodes) {
    walkAST(node, (n) => {
      if (
        n.kind === "TypeDeclaration" &&
        (n as TypeDeclaration).qualifiedOnly === true
      ) {
        return false;
      }
      if (n.kind === "EnumDefinition") {
        for (const m of (n as EnumDefinition).members) {
          names.add(m.name.toUpperCase());
        }
      } else if (n.kind === "TypeReference") {
        const inline = (n as TypeReference).inlineDefinition;
        if (inline?.kind === "EnumDefinition") {
          for (const m of inline.members) names.add(m.name.toUpperCase());
        }
      }
      return true;
    });
  }
  return names;
}

/** Upper-cased names the sources declare at the top, and their enumeration values. */
function declaredNames(ast: CompilationUnit): Set<string> {
  return union(
    sourceDeclaredNames(ast),
    enumValueNames([
      ...ast.types,
      ...ast.programs,
      ...ast.functions,
      ...ast.functionBlocks,
      ...ast.globalVarBlocks,
      ...ast.configurations,
    ]),
  );
}

/**
 * Upper-cased names a PROGRAM or function block reaches as members in every
 * body of it: its own VARs (not a METHOD's), METHODs, PROPERTYs and ACTIONs,
 * and those of each EXTENDS base, a library block's included.
 */
function pouMemberNames(
  pou: ProgramDeclaration | FunctionBlockDeclaration,
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
): Set<string> {
  const names = new Set<string>();
  const ownActions = (owner: string): string[] =>
    ast.actions
      .filter((a) => a.owner?.toUpperCase() === owner)
      .map((a) => a.name.toUpperCase());
  if (pou.kind === "ProgramDeclaration") {
    for (const n of varNames(pou.varBlocks)) names.add(n);
    for (const m of [...pou.methods, ...pou.actions]) {
      names.add(m.name.toUpperCase());
    }
    for (const n of ownActions(pou.name.toUpperCase())) names.add(n);
    return names;
  }
  const seen = new Set<string>();
  let current: string | undefined = pou.name.toUpperCase();
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    if (current.includes(".")) break;
    const own = blockNamed(ast, current);
    if (own === undefined) break;
    for (const n of varNames(own.varBlocks)) names.add(n);
    for (const m of [...own.methods, ...own.properties, ...own.actions]) {
      names.add(m.name.toUpperCase());
    }
    for (const n of ownActions(current)) names.add(n);
    current = own.extends?.toUpperCase();
  }
  if (current === undefined) return names;
  const resolver = new LibraryBlockResolver(archives);
  // A base written `NS.FB` is that library's block only; the rest of the
  // chain is resolved in the library each archive records for its base
  const dot = current.indexOf(".");
  const ns = dot > 0 ? current.slice(0, dot) : undefined;
  const upper = dot > 0 ? current.slice(dot + 1) : current;
  const archive =
    ns === undefined
      ? undefined
      : archives.find(
          (a) => libraryStNamespace(a).toUpperCase() === ns.toUpperCase(),
        );
  let ref =
    ns !== undefined
      ? archive === undefined
        ? undefined
        : resolver.find(upper, archive.manifest.name)
      : resolver.find(upper);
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

/**
 * The warnings for the bare names in `ast` that more than one of `archives`
 * declares. Call before the namespace lowering, with the archives as loaded.
 * `locate` places a warning at a type or base name whose span starts before it.
 */
export function ambiguousBareNameWarnings(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  options: AmbiguousNameOptions,
  locate?: NameLocator,
): CompileError[] {
  if (archives.length < 2) return [];
  const ambiguous = ambiguousLibraryNames(archives, options);
  if (ambiguous.size === 0) return [];
  const namespaces = namespaceNames(archives);
  const siblingNamespaces = new Set<string>();
  for (const sibling of options.siblings ?? []) {
    const ns = sibling.stNamespace.toUpperCase();
    siblingNamespaces.add(ns);
    const names = namespaces.get(ns) ?? new Set<string>();
    for (const name of sibling.names) names.add(name);
    namespaces.set(ns, names);
  }
  const c = new UseCollector(
    ambiguous,
    namespaces,
    declaredNames(ast),
    locate,
    siblingNamespaces,
  );
  collectUses(c, ast, ast, archives);
  return c.warnings;
}

/**
 * The same warnings inside a multi-library group: a bare name a library does
 * not declare but two of its siblings do. `standsFor` gives the library whose
 * declaration a sibling's is: identical copies are one and do not warn.
 */
export function siblingBareNameWarnings(
  ast: CompilationUnit,
  siblings: readonly SiblingLibraryNamespace[],
  ownerOf: (node: ASTNode) => string | undefined,
  standsFor: (upper: string, library: string) => string,
  archives: readonly StlibArchive[],
  locate?: NameLocator,
  elsewhere: (upper: string) => boolean = () => false,
): CompileError[] {
  const declarers = new Map<string, SiblingLibraryNamespace[]>();
  const namespaces = new Map<string, ReadonlySet<string>>();
  for (const sibling of siblings) {
    namespaces.set(sibling.stNamespace.toUpperCase(), sibling.names);
    for (const upper of sibling.names) {
      const list = declarers.get(upper) ?? [];
      list.push(sibling);
      declarers.set(upper, list);
    }
  }
  const ambiguous = new Map<string, AmbiguousName>();
  for (const [upper, list] of declarers) {
    const distinct = new Set(
      list.map((s) => standsFor(upper, s.name).toUpperCase()),
    );
    if (distinct.size < 2 || elsewhere(upper)) continue;
    ambiguous.set(upper, {
      name: spellingsOf(ast)?.spellings().get(upper) ?? upper,
      declarers: list.map((s) => ({
        library: s.name,
        namespace: s.stNamespace,
        qualifiable: true,
      })),
    });
  }
  if (ambiguous.size === 0) return [];
  const warnings: CompileError[] = [];
  for (const sibling of siblings) {
    const library = sibling.name.toUpperCase();
    const owned = <T extends ASTNode>(nodes: readonly T[]): T[] =>
      nodes.filter((node) => ownerOf(node) === library);
    const view: CompilationUnit = {
      ...ast,
      programs: owned(ast.programs),
      functions: owned(ast.functions),
      functionBlocks: owned(ast.functionBlocks),
      interfaces: owned(ast.interfaces),
      types: owned(ast.types),
      actions: owned(ast.actions),
      configurations: owned(ast.configurations),
      globalVarBlocks: owned(ast.globalVarBlocks),
    };
    const c = new UseCollector(
      ambiguous,
      namespaces,
      declaredNames(view),
      locate,
      new Set(namespaces.keys()),
    );
    collectUses(c, view, ast, archives);
    warnings.push(...c.warnings);
  }
  return warnings;
}

/** Every bare name used in `ast`, a part of `unit`, given to `c`. */
function collectUses(
  c: UseCollector,
  ast: CompilationUnit,
  unit: CompilationUnit,
  archives: readonly StlibArchive[],
): void {
  /** A PROGRAM's or block's bodies, each with its own variables beside the members. */
  const walkPou = (
    pou: ProgramDeclaration | FunctionBlockDeclaration,
    members: ReadonlySet<string>,
  ): void => {
    c.walk(pou.name, [...pou.varBlocks, ...pou.body], members);
    for (const m of pou.methods) {
      c.walk(pou.name, m, union(members, varNames(m.varBlocks)));
    }
    if (pou.kind === "FunctionBlockDeclaration") {
      // GET and SET each with its own VARs
      for (const p of pou.properties) {
        c.walk(pou.name, p.type, members);
        const getter = union(members, varNames(p.getterVarBlocks));
        c.walk(
          pou.name,
          [...(p.getterVarBlocks ?? []), ...(p.getter ?? [])],
          getter,
        );
        const setter = union(members, varNames(p.setterVarBlocks));
        c.walk(
          pou.name,
          [...(p.setterVarBlocks ?? []), ...(p.setter ?? [])],
          setter,
        );
      }
    }
    for (const a of pou.actions) c.walk(pou.name, a, members);
  };
  const memberCache = new Map<string, Set<string>>();
  const membersOf = (
    pou: ProgramDeclaration | FunctionBlockDeclaration,
  ): Set<string> => {
    const key = `${pou.kind}:${pou.name.toUpperCase()}`;
    let names = memberCache.get(key);
    if (names === undefined) {
      names = pouMemberNames(pou, unit, archives);
      memberCache.set(key, names);
    }
    return names;
  };
  for (const p of ast.programs) walkPou(p, membersOf(p));
  for (const f of ast.functions) c.walk(f.name, f, varNames(f.varBlocks));
  for (const fb of ast.functionBlocks) {
    if (fb.extends !== undefined) c.base(fb.name, fb.extends, fb.sourceSpan);
    for (const i of fb.implements ?? []) c.base(fb.name, i, fb.sourceSpan);
    walkPou(fb, membersOf(fb));
  }
  // `ACTION P.A` written outside its POU
  for (const a of ast.actions) {
    const owner = (a.owner ?? a.name).toUpperCase();
    const pou = blockNamed(ast, owner) ?? declarationNamed(ast.programs, owner);
    c.walk(
      pou?.name ?? owner,
      a,
      pou !== undefined ? membersOf(pou) : new Set<string>(),
    );
  }
  for (const i of ast.interfaces) {
    for (const e of i.extends ?? []) c.base(i.name, e, i.sourceSpan);
    c.walk(i.name, i, new Set());
  }
  for (const t of ast.types) c.walk(t.name, t, new Set());
  for (const b of ast.globalVarBlocks) {
    c.walk(b.globalListName ?? "VAR_GLOBAL", b, new Set());
  }
  for (const cfg of ast.configurations) c.walk(cfg.name, cfg, new Set());
}

/**
 * The same warnings for a `--test` file: one scope per SETUP, TEARDOWN and
 * TEST. `sourceAst` is the compiled program's, whose declarations win.
 */
export function testFileAmbiguousNameWarnings(
  testFile: TestFile,
  archives: readonly StlibArchive[],
  sourceAst: CompilationUnit | undefined,
  options: AmbiguousNameOptions,
  locate?: NameLocator,
): CompileError[] {
  if (archives.length < 2) return [];
  const ambiguous = ambiguousLibraryNames(archives, options);
  if (ambiguous.size === 0) return [];
  const declared = new Set<string>(
    sourceAst !== undefined ? declaredNames(sourceAst) : [],
  );
  for (const t of testFile.inlineTypes ?? []) {
    declared.add(t.name.toUpperCase());
  }
  const blocks = [
    ...(testFile.setup?.varBlocks ?? []),
    ...testFile.testCases.flatMap((t) => t.varBlocks),
  ];
  for (const n of enumValueNames([
    ...(testFile.inlineTypes ?? []),
    ...blocks,
  ])) {
    declared.add(n);
  }
  const c = new UseCollector(
    ambiguous,
    namespaceNames(archives),
    declared,
    locate,
  );
  const setupVars = varNames(testFile.setup?.varBlocks);
  if (testFile.setup !== undefined) {
    const s = testFile.setup;
    c.walk("SETUP", [...s.varBlocks, ...s.body], setupVars);
  }
  if (testFile.teardown !== undefined) {
    c.walk("TEARDOWN", testFile.teardown.body, setupVars);
  }
  for (const t of testFile.testCases) {
    const locals = union(setupVars, varNames(t.varBlocks));
    c.walk(`TEST ${t.name}`, [...t.varBlocks, ...t.body], locals);
  }
  return c.warnings;
}
