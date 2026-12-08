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

import type {
  ASTNode,
  CompilationUnit,
  FunctionCallExpression,
  MockFunctionStatement,
  TestFile,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import type { CompileError, SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { clashRenameRefusal } from "../library/clash-renames.js";
import {
  librarySpelling,
  withLibraryOverrides,
} from "../library/override-library.js";
import { withYieldedFunctions } from "../library/yield-library.js";
import {
  blockMemberNames,
  libraryStNamespace,
  sourceDeclaredNames,
} from "./library-namespaces.js";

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
  /** As the first library's sources spell it (a manifest keeps it upper-cased). */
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
        // Past the first: renamed beside it (clash-renames.ts), not in a library compile
        qualifiable:
          options.namespaces &&
          (first ||
            (options.libraryCompile !== true &&
              clashRenameRefusal(archive, upper) === undefined)),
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
  ) {}

  /** Record `written` used bare at `span` in `scope`, `locals` hiding it. */
  use(
    scope: string,
    written: string,
    span: SourceSpan,
    locals: ReadonlySet<string>,
  ): void {
    const upper = written.toUpperCase();
    const ambiguous = this.ambiguous.get(upper);
    if (ambiguous === undefined) return;
    if (this.declared.has(upper) || locals.has(upper)) return;
    const key = `${scope}\u0000${upper}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.warnings.push({
      message: ambiguousNameWarning(ambiguous),
      line: span.startLine,
      column: span.startCol,
      ...(span.file !== undefined ? { file: span.file } : {}),
      severity: "warning",
    });
  }

  /** `first.next` is a library namespace qualifying `next`. */
  private qualifies(first: string, next: string | undefined): boolean {
    if (next === undefined) return false;
    return (
      this.namespaces.get(first.toUpperCase())?.has(next.toUpperCase()) === true
    );
  }

  /** Each bare name referenced in `node`. */
  walk(scope: string, node: ASTNode, locals: ReadonlySet<string>): void {
    walkAST(node, (n) => {
      switch (n.kind) {
        case "FunctionCallExpression": {
          const call = n as FunctionCallExpression;
          const parts = call.functionName.split(".");
          if (this.qualifies(parts[0]!, parts[1])) break;
          this.use(scope, parts[0]!, call.sourceSpan, locals);
          break;
        }
        case "VariableExpression": {
          const v = n as VariableExpression;
          if (this.qualifies(v.name, v.fieldAccess[0])) break;
          this.use(scope, v.name, v.sourceSpan, locals);
          break;
        }
        case "TypeReference": {
          const t = n as TypeReference;
          for (const text of [t.name, t.elementTypeName]) {
            if (text === undefined) continue;
            const bare = text.replace(/^(__INLINE_ARRAY_|__VLA_\d+D_)/, "");
            if (bare.includes(".")) continue;
            this.use(scope, bare, t.sourceSpan, locals);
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
    this.use(scope, written, span, new Set());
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

/**
 * Upper-cased names the variable blocks in `node` declare. A VAR_EXTERNAL
 * of a library global is refused on its own, so it counts as a variable.
 */
function localNames(node: ASTNode | readonly VarBlock[]): Set<string> {
  const names = new Set<string>();
  const add = (b: VarBlock): void => {
    for (const d of b.declarations) {
      for (const n of d.names) names.add(n.toUpperCase());
    }
  };
  if (Array.isArray(node)) {
    for (const b of node as readonly VarBlock[]) add(b);
    return names;
  }
  walkAST(node as ASTNode, (n) => {
    if (n.kind === "VarBlock") add(n as VarBlock);
  });
  return names;
}

/**
 * The warnings for the bare names in `ast` that more than one of `archives`
 * declares. Call before the namespace lowering, with the archives as loaded.
 */
export function ambiguousBareNameWarnings(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  options: AmbiguousNameOptions,
): CompileError[] {
  if (archives.length < 2) return [];
  const ambiguous = ambiguousLibraryNames(archives, options);
  if (ambiguous.size === 0) return [];
  const c = new UseCollector(
    ambiguous,
    namespaceNames(archives),
    sourceDeclaredNames(ast),
  );
  const none = new Map<string, { library: string; upper: string }>();
  /** Each block's members, its library bases' included. */
  const members = (name: string): Set<string> | undefined => {
    const fb = ast.functionBlocks.find(
      (f) => f.name.toUpperCase() === name.toUpperCase(),
    );
    return fb === undefined
      ? undefined
      : blockMemberNames(fb, ast, archives, none);
  };
  for (const p of ast.programs) c.walk(p.name, p, localNames(p));
  for (const f of ast.functions) c.walk(f.name, f, localNames(f));
  for (const fb of ast.functionBlocks) {
    if (fb.extends !== undefined) c.base(fb.name, fb.extends, fb.sourceSpan);
    for (const i of fb.implements ?? []) c.base(fb.name, i, fb.sourceSpan);
    c.walk(fb.name, fb, members(fb.name) ?? localNames(fb));
  }
  for (const a of ast.actions) {
    const owner = a.owner ?? a.name;
    const program = ast.programs.find(
      (p) => p.name.toUpperCase() === owner.toUpperCase(),
    );
    const locals =
      members(owner) ??
      (program !== undefined ? localNames(program) : new Set<string>());
    c.walk(owner, a, locals);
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
  return c.warnings;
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
): CompileError[] {
  if (archives.length < 2) return [];
  const ambiguous = ambiguousLibraryNames(archives, options);
  if (ambiguous.size === 0) return [];
  const declared =
    sourceAst !== undefined
      ? sourceDeclaredNames(sourceAst)
      : new Set<string>();
  for (const t of testFile.inlineTypes ?? [])
    declared.add(t.name.toUpperCase());
  const c = new UseCollector(ambiguous, namespaceNames(archives), declared);
  const setupVars = localNames(testFile.setup?.varBlocks ?? []);
  const walkAll = (
    scope: string,
    nodes: readonly ASTNode[],
    locals: ReadonlySet<string>,
  ): void => {
    for (const n of nodes) c.walk(scope, n, locals);
  };
  if (testFile.setup !== undefined) {
    const s = testFile.setup;
    walkAll("SETUP", [...s.varBlocks, ...s.body], setupVars);
  }
  if (testFile.teardown !== undefined) {
    walkAll("TEARDOWN", testFile.teardown.body, setupVars);
  }
  for (const t of testFile.testCases) {
    const locals = new Set([...setupVars, ...localNames(t.varBlocks)]);
    walkAll(`TEST ${t.name}`, [...t.varBlocks, ...t.body], locals);
  }
  return c.warnings;
}
