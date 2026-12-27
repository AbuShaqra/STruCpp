// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The library names a source uses, bare or as `NS.X`, before the namespace
 * lowering makes them one. Names the source declares, and the variables and
 * members of the POU a use is in, hide a library's. A rule gives the message
 * for a name (ambiguous-library-names.ts, internal-library-names.ts).
 */

import { blockNamed, declarationNamed } from "../frontend/declaration-index.js";
import type {
  ActionDeclaration,
  ArrayDefinition,
  ASTNode,
  CompilationUnit,
  EnumDefinition,
  ForStatement,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  MethodCallExpression,
  MockFunctionStatement,
  ProgramDeclaration,
  TestFile,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import type { CompileError, SourceSpan } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { LibraryBlockResolver } from "../library/library-base.js";
import {
  libraryStNamespace,
  sourceDeclaredNames,
} from "./library-namespaces.js";
import type { NameLocator } from "./iec3-rules.js";

/** What a name stands for where it is written: `path` is the X of a value `X.y`. */
export type NamePosition = "type" | "call" | "value" | "path";

/** What a use of a library's name is told. */
export interface NameRule {
  /** The message for a bare use of the upper-cased name. */
  bare(
    upper: string,
    position: NamePosition,
    /** Of the position "call", where it is one written in ST. */
    call?: FunctionCallExpression,
  ): string | undefined;
  /** The message for `NS.NAME`, both upper-cased. */
  qualified?(
    namespace: string,
    upper: string,
    position: NamePosition,
  ): string | undefined;
}

/** Upper-cased names the sources declare: those win over a library's. */
export interface SourceNames {
  all: ReadonlySet<string>;
  /** Those a type position may mean. */
  types: ReadonlySet<string>;
}

/** A node that starts a path at a name written in it. */
export type PathNode =
  | VariableExpression
  | FunctionCallExpression
  | ForStatement;

/**
 * Collects each use of a library's name a rule has a message for, once per name per scope.
 * `scope` keys the POU (or test block) a use is in.
 */
export class UseCollector {
  readonly warnings: CompileError[] = [];
  private readonly seen = new Set<string>();

  constructor(
    private readonly rule: NameRule,
    /** Upper-cased namespaces: `NS.X` is qualified, not a use of `NS`. */
    private readonly namespaces: ReadonlyMap<string, ReadonlySet<string>>,
    private readonly declared: SourceNames,
    /** Finds a name inside a span that starts elsewhere (`ARRAY[..] OF X`, `EXTENDS X`). */
    private readonly locate?: NameLocator,
    /** Upper-cased sibling library namespaces of a group compile. */
    private readonly siblingNamespaces: ReadonlySet<string> = new Set(),
    /** Given each plain name `X` read as a value that nothing nearer declares. */
    private readonly plainValue?: (v: VariableExpression) => void,
    /** Given each node whose path starts at a name nothing nearer declares. */
    private readonly pathHead?: (
      node: PathNode,
      head: string,
      locals: ReadonlySet<string>,
    ) => void,
  ) {}

  private atHead(
    node: PathNode,
    head: string,
    locals: ReadonlySet<string>,
  ): void {
    const upper = head.toUpperCase();
    const written: { namesList?: true; globalDot?: SourceSpan } =
      node.kind === "ForStatement" ? {} : node;
    if (written.namesList === true) return;
    if (
      !this.declared.all.has(upper) &&
      (written.globalDot !== undefined || !locals.has(upper))
    ) {
      this.pathHead?.(node, head, locals);
    }
  }

  /** Record `written` used bare at `span` in `scope`, `locals` hiding it. */
  use(
    scope: string,
    written: string,
    span: SourceSpan,
    locals: ReadonlySet<string>,
    position: NamePosition,
    /** The span starts before the name: find it there. */
    within = false,
    call?: FunctionCallExpression,
  ): void {
    const upper = written.toUpperCase();
    const message = this.rule.bare(upper, position, call);
    if (message === undefined) return;
    // A variable does not hide a type where a type is written
    if (
      position === "type"
        ? this.declared.types.has(upper)
        : this.declared.all.has(upper) || locals.has(upper)
    ) {
      return;
    }
    this.report(scope, upper, message, written, span, within);
  }

  /** Record `namespace.written`, whose first name `locals` may hide. */
  private useQualified(
    scope: string,
    namespace: string,
    written: string | undefined,
    span: SourceSpan,
    locals: ReadonlySet<string>,
    position: NamePosition,
    within = false,
  ): void {
    const ns = namespace.toUpperCase();
    if (written === undefined || locals.has(ns)) return;
    const upper = written.toUpperCase();
    const message = this.rule.qualified?.(ns, upper, position);
    if (message === undefined) return;
    this.report(scope, `${ns}.${upper}`, message, namespace, span, within);
  }

  private report(
    scope: string,
    name: string,
    message: string,
    written: string,
    span: SourceSpan,
    within: boolean,
  ): void {
    const key = `${scope}\u0000${name}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    const at =
      within && this.locate !== undefined
        ? this.locate(written, span)
        : { line: span.startLine, column: span.startCol };
    this.warnings.push({
      message,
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
          if (this.qualifies(parts[0]!, parts[1])) {
            this.useQualified(
              scope,
              parts[0]!,
              parts[1],
              call.sourceSpan,
              locals,
              "call",
            );
            break;
          }
          this.use(
            scope,
            parts[0]!,
            call.sourceSpan,
            locals,
            parts.length > 1 ? "path" : "call",
            false,
            call,
          );
          this.atHead(call, parts[0]!, locals);
          break;
        }
        case "ForStatement": {
          const loop = n as ForStatement;
          this.atHead(loop, loop.controlVariable, locals);
          break;
        }
        case "VariableExpression": {
          const v = n as VariableExpression;
          if (v.libraryQualified !== undefined) break;
          if (this.qualifies(v.name, v.fieldAccess[0])) {
            this.useQualified(
              scope,
              v.name,
              v.fieldAccess[0],
              v.sourceSpan,
              locals,
              v.fieldAccess.length > 1 ? "path" : "value",
            );
            break;
          }
          this.use(
            scope,
            v.name,
            v.sourceSpan,
            locals,
            v.fieldAccess.length > 0 ? "path" : "value",
          );
          if (
            this.plainValue !== undefined &&
            v.fieldAccess.length === 0 &&
            v.subscripts.length === 0 &&
            (v.accessChain?.length ?? 0) === 0 &&
            !v.isDereference &&
            v.enumType === undefined &&
            v.libraryQualified === undefined &&
            !this.declared.all.has(v.name.toUpperCase()) &&
            !locals.has(v.name.toUpperCase())
          ) {
            this.plainValue(v);
          }
          if (v.enumType === undefined && v.typedLiteral !== true) {
            this.atHead(v, v.name, locals);
          }
          break;
        }
        case "MethodCallExpression": {
          // `NS.F(...)` where the call is read as a METHOD's
          const call = n as MethodCallExpression;
          const object = call.object;
          if (
            object.kind === "VariableExpression" &&
            object.fieldAccess.length === 0 &&
            this.qualifies(object.name, call.methodName)
          ) {
            this.useQualified(
              scope,
              object.name,
              call.methodName,
              call.sourceSpan,
              locals,
              "call",
            );
          }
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
              "value",
              true,
            );
          }
          if (t.libraryQualified !== undefined) break;
          for (const text of [t.name, t.elementTypeName]) {
            if (text === undefined) continue;
            const bare = text.replace(/^(__INLINE_ARRAY_|__VLA_\d+D_)/, "");
            if (bare.includes(".")) {
              const [ns, name] = bare.split(".");
              this.useQualified(
                scope,
                ns!,
                name,
                t.sourceSpan,
                new Set(),
                "type",
                true,
              );
              continue;
            }
            this.use(scope, bare, t.sourceSpan, locals, "type", true);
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
          const [first, next] = mock.functionName.split(".");
          if (this.qualifies(first!, next)) {
            this.useQualified(
              scope,
              first!,
              next,
              mock.sourceSpan,
              locals,
              "call",
            );
          } else if (next === undefined) {
            this.use(scope, first!, mock.sourceSpan, locals, "call");
          }
          break;
        }
      }
    });
  }

  /** A base or interface name written as a string (`EXTENDS X`, `IMPLEMENTS I`). */
  base(scope: string, written: string, span: SourceSpan): void {
    if (written.includes(".")) {
      const [ns, name] = written.split(".");
      this.useQualified(scope, ns!, name, span, new Set(), "type", true);
      return;
    }
    this.use(scope, written, span, new Set(), "type", true);
  }
}

/** Upper-cased namespace → the upper-cased names its library declares. */
export function namespaceNames(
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
export function declaredNames(ast: CompilationUnit): SourceNames {
  return {
    all: union(
      sourceDeclaredNames(ast),
      enumValueNames([
        ...ast.types,
        ...ast.programs,
        ...ast.functions,
        ...ast.functionBlocks,
        ...ast.globalVarBlocks,
        ...ast.configurations,
      ]),
    ),
    types: new Set(
      [
        ...ast.types,
        ...ast.functionBlocks,
        ...ast.interfaces,
        ...ast.programs,
      ].map((d) => d.name.toUpperCase()),
    ),
  };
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

/** The declarations of `library` (upper-cased) in the merged `ast` of a group compile. */
export function ownedBy(
  ast: CompilationUnit,
  library: string,
  ownerOf: (node: ASTNode) => string | undefined,
): CompilationUnit {
  const owned = <T extends ASTNode>(nodes: readonly T[]): T[] =>
    nodes.filter((node) => ownerOf(node) === library);
  return {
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
}

/** Every bare name used in `ast`, a part of `unit`, given to `c`. */
export function collectUses(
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

/** Upper-cased names a `--test` file and the program it tests declare. */
export function testFileDeclaredNames(
  testFile: TestFile,
  sourceAst: CompilationUnit | undefined,
): SourceNames {
  const source = sourceAst !== undefined ? declaredNames(sourceAst) : undefined;
  const inline = (testFile.inlineTypes ?? []).map((t) => t.name.toUpperCase());
  const declared = union(source?.all ?? new Set(), inline);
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
  return { all: declared, types: union(source?.types ?? new Set(), inline) };
}

/** Every library name used in a `--test` file, one scope per SETUP, TEARDOWN and TEST. */
export function collectTestFileUses(c: UseCollector, testFile: TestFile): void {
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
}
