// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `g.x` where several libraries declare a global `g`: the bare name is the
 * first library's, but where its `g` has no member `x` and another's has, that
 * one is meant, in any load order. The use is written `NS.g.x` before the
 * namespace lowering, with a warning (feature library_namespaces).
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionCallExpression,
  MethodCallExpression,
  TestFile,
  VariableExpression,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import type { CompileError } from "../types.js";
import {
  libraryStNamespace,
  type SiblingLibraryNamespace,
} from "./library-namespaces.js";
import { MemberLookup, type MemberNames } from "./library-member-names.js";
import {
  collectTestFileUses,
  collectUses,
  declaredNames,
  ownedBy,
  testFileDeclaredNames,
  UseCollector,
  type PathNode,
  type SourceNames,
} from "./library-name-uses.js";

/** One library's open declaration of a name. */
interface Declarer {
  library: string;
  namespace: string;
  /** Of its global: the members, undefined when not known. Absent: it is no global. */
  members?: () => MemberNames | undefined;
  /** Its global is a block's instance, which has no bits. */
  isBlock?: boolean;
}

/** The libraries compiled together, before any of their names changes. */
export interface GroupUnits {
  siblings: readonly SiblingLibraryNamespace[];
  ownerOf: (node: ASTNode) => string | undefined;
}

type Declarers = ReadonlyMap<string, readonly Declarer[]>;

/** Upper-cased names that some POU of `ast` declares as a constant. */
function localConstantNames(ast: CompilationUnit): ReadonlySet<string> {
  return new Set(
    [...ast.functions, ...ast.functionBlocks, ...ast.programs]
      .flatMap((pou) => [
        ...pou.varBlocks,
        ...("methods" in pou ? pou.methods.flatMap((m) => m.varBlocks) : []),
      ])
      .filter((b) => b.isConstant)
      .flatMap((b) => b.declarations.flatMap((d) => d.names))
      .map((n) => n.toUpperCase()),
  );
}

/** Upper-cased global constants, which `w.BIT` may name a bit of `w` with. */
function constantNames(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
): ReadonlySet<string> {
  return new Set(
    [
      ...ast.globalVarBlocks
        .filter((b) => b.isConstant)
        .flatMap((b) => b.declarations.flatMap((d) => d.names)),
      ...archives.flatMap((a) =>
        (a.manifest.globals ?? [])
          .filter((g) => g.constant === true)
          .map((g) => g.name),
      ),
    ].map((n) => n.toUpperCase()),
  );
}

/** Each upper-cased name of a global → the libraries declaring the name, the first used first. */
function declarersOf(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  group: GroupUnits | undefined,
): Declarers {
  const found = new Map<string, Declarer[]>();
  const globals = new Set<string>();
  const add = (name: string, declarer: Declarer): void => {
    const upper = name.toUpperCase();
    if (declarer.members !== undefined) globals.add(upper);
    const list = found.get(upper) ?? [];
    found.set(upper, list);
    const known = list.find((d) => d.library === declarer.library);
    if (known === undefined) list.push(declarer);
    else if (declarer.members !== undefined) known.members ??= declarer.members;
  };
  const loaded = new MemberLookup(undefined, archives);
  const blocks = new Set(
    [
      ...ast.functionBlocks,
      ...archives.flatMap((a) => a.manifest.functionBlocks),
    ].map((b) => b.name.toUpperCase()),
  );
  const isBlock = (type: string): boolean =>
    blocks.has(type.slice(type.lastIndexOf(".") + 1).toUpperCase());
  for (const archive of archives) {
    const m = archive.manifest;
    if (m.name === STD_FUNCTIONS_LIBRARY) continue;
    const from = { library: m.name, namespace: libraryStNamespace(archive) };
    for (const d of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
    ]) {
      if (d.internal !== true) add(d.name, { ...from });
    }
    for (const g of m.globals ?? []) {
      add(g.name, {
        ...from,
        members: () => loaded.ofGlobal(g, m),
        isBlock: isBlock(g.type),
      });
    }
  }
  for (const sibling of group?.siblings ?? []) {
    const own = sibling.name.toUpperCase();
    const from = { library: sibling.name, namespace: sibling.stNamespace };
    const view = ownedBy(ast, own, group!.ownerOf);
    for (const d of [
      ...view.functions,
      ...view.functionBlocks,
      ...view.interfaces,
      ...view.types,
    ]) {
      if (d.access?.specifier !== "INTERNAL") add(d.name, { ...from });
    }
    for (const block of view.globalVarBlocks) {
      for (const d of block.declarations) {
        const members = (): MemberNames | undefined => {
          // A type of its name in another library is not meant
          const space = d.type.name.split(".").at(-2)?.toUpperCase();
          const owner =
            group!.siblings
              .find((s) => s.stNamespace.toUpperCase() === space)
              ?.name.toUpperCase() ?? own;
          const ownFirst = <T extends ASTNode>(nodes: readonly T[]): T[] => [
            ...nodes.filter((n) => group!.ownerOf(n) === owner),
            ...nodes.filter((n) => group!.ownerOf(n) !== owner),
          ];
          return new MemberLookup(
            {
              types: ownFirst(ast.types),
              interfaces: ownFirst(ast.interfaces),
              functionBlocks: ownFirst(ast.functionBlocks),
            },
            archives,
          ).ofReference(d.type);
        };
        for (const name of d.names) {
          add(name, { ...from, members, isBlock: isBlock(d.type.name) });
        }
      }
    }
  }
  return new Map(
    [...found].filter(([upper, list]) => globals.has(upper) && list.length > 1),
  );
}

/** The first field written after the name of `v`. */
function fieldAfterName(v: VariableExpression): string | undefined {
  if (v.accessChain !== undefined) {
    const [step] = v.accessChain;
    return step?.kind === "field" ? step.name : undefined;
  }
  return v.isDereference || v.subscripts.length > 0
    ? undefined
    : v.fieldAccess[0];
}

/** Writes `namespace.` before the name of `v`. */
function qualify(v: VariableExpression, namespace: string): void {
  const name = v.name;
  v.name = namespace;
  v.fieldAccess = [name, ...v.fieldAccess];
  if (v.accessChain !== undefined) {
    v.accessChain = [{ kind: "field", name }, ...v.accessChain];
  }
}

/** Turns the call `g.M(...)` into one of METHOD M of `namespace.g`. */
function qualifyCall(
  call: FunctionCallExpression,
  namespace: string,
  name: string,
  member: string,
): void {
  const { sourceSpan, omittedArguments, trailingComma } = call;
  const method: MethodCallExpression = {
    kind: "MethodCallExpression",
    object: {
      kind: "VariableExpression",
      name: namespace,
      fieldAccess: [name],
      subscripts: [],
      isDereference: false,
      accessChain: [{ kind: "field", name }],
      sourceSpan,
    },
    methodName: member,
    arguments: call.arguments,
    sourceSpan,
    ...(omittedArguments !== undefined ? { omittedArguments } : {}),
    ...(trailingComma !== undefined ? { trailingComma } : {}),
  };
  const target = call as unknown as Record<string, unknown>;
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, method);
}

/** Finds the uses in one unit, and rewrites them once all are found. */
class MemberChooser {
  readonly warnings: CompileError[] = [];
  private readonly rewrites: Array<() => void> = [];
  private readonly told = new Set<string>();

  constructor(
    private readonly declarers: Declarers,
    private readonly constants: {
      global: ReadonlySet<string>;
      local: ReadonlySet<string>;
    },
    private readonly declared: SourceNames,
    /** Upper-cased library whose unit it is, its namespace and its lists. */
    private readonly own?: {
      library: string;
      hidden: ReadonlySet<string>;
    },
  ) {}

  collector(): UseCollector {
    return new UseCollector(
      { bare: () => undefined },
      new Map(),
      this.declared,
      undefined,
      undefined,
      undefined,
      (node, head, locals) => this.use(node, head, locals),
    );
  }

  finish(): CompileError[] {
    for (const rewrite of this.rewrites) rewrite();
    return this.warnings;
  }

  private use(node: PathNode, head: string, locals: ReadonlySet<string>): void {
    const upper = head.toUpperCase();
    const list = this.declarers.get(upper);
    if (list === undefined || node.kind === "ForStatement") return;
    if (this.own?.hidden.has(upper) === true) return;
    const isCall = node.kind === "FunctionCallExpression";
    const parts = isCall ? node.functionName.split(".") : [];
    const member = isCall
      ? parts.length === 2
        ? parts[1]
        : undefined
      : fieldAfterName(node);
    if (member === undefined || /^\d/.test(member)) return;
    const has = (d: Declarer): boolean | undefined => {
      const members = d.members?.();
      if (members === undefined) return undefined;
      const callable = members.get(member.toUpperCase());
      return callable !== undefined && (!isCall || callable);
    };
    const [first, ...others] = list.filter(
      (d) => d.library.toUpperCase() !== this.own?.library,
    );
    if (first === undefined || has(first) !== false) return;
    const bit = member.toUpperCase();
    if (
      first.isBlock !== true &&
      first.members?.()?.size === 0 &&
      (locals.has(bit) ? this.constants.local : this.constants.global).has(bit)
    ) {
      return;
    }
    const meant = others.find((d) => has(d) === true);
    if (meant === undefined) return;
    const space = meant.namespace.toUpperCase();
    // `NS.` would be hidden, or not tell the library
    if (
      locals.has(space) ||
      this.declared.all.has(space) ||
      list.some((d) => d !== meant && d.namespace.toUpperCase() === space)
    ) {
      return;
    }
    this.rewrites.push(() =>
      node.kind === "FunctionCallExpression"
        ? qualifyCall(node, meant.namespace, head, member)
        : qualify(node, meant.namespace),
    );
    this.warn(node, head, member, list, meant);
  }

  private warn(
    node: ASTNode,
    head: string,
    member: string,
    list: readonly Declarer[],
    meant: Declarer,
  ): void {
    const { sourceSpan: span } = node;
    const key = `${span.file ?? ""}:${head}.${member}`.toUpperCase();
    if (this.told.has(key)) return;
    this.told.add(key);
    const names = list.map((d) => `'${d.library}'`);
    this.warnings.push({
      message:
        `'${head}' is ambiguous: the libraries ${names.slice(0, -1).join(", ")} and ${names.at(-1)!} declare it, ` +
        `and '${head}.${member}' takes the declaration of '${meant.library}', the first with a member '${member}'. ` +
        `Write ${meant.namespace}.${head}.${member} to name it explicitly`,
      line: span.startLine,
      column: span.startCol,
      ...(span.file !== undefined ? { file: span.file } : {}),
      severity: "warning",
    });
  }
}

/**
 * Rewrites each such use in `ast` and `testFiles` and returns the warnings.
 * Call before the namespace lowering and before the ambiguous-name warnings.
 */
export function chooseGlobalsByMember(
  ast: CompilationUnit,
  archives: readonly StlibArchive[],
  testFiles: readonly TestFile[] = [],
  group?: GroupUnits,
): CompileError[] {
  const declarers = declarersOf(ast, archives, group);
  if (declarers.size === 0) return [];
  const constants = {
    global: constantNames(ast, archives),
    local: localConstantNames(ast),
  };
  const choosers: MemberChooser[] = [];
  const listNames = (unit: CompilationUnit): string[] =>
    unit.globalVarBlocks.flatMap((b) => b.globalListName?.toUpperCase() ?? []);
  if (group === undefined) {
    const chooser = new MemberChooser(
      declarers,
      constants,
      declaredNames(ast),
      {
        library: "",
        hidden: new Set(listNames(ast)),
      },
    );
    collectUses(chooser.collector(), ast, ast, archives);
    choosers.push(chooser);
  }
  for (const { name, stNamespace } of group?.siblings ?? []) {
    const library = name.toUpperCase();
    const view = ownedBy(ast, library, group!.ownerOf);
    const chooser = new MemberChooser(
      declarers,
      constants,
      declaredNames(view),
      {
        library,
        hidden: new Set([stNamespace.toUpperCase(), ...listNames(view)]),
      },
    );
    collectUses(chooser.collector(), view, ast, archives);
    choosers.push(chooser);
  }
  for (const testFile of testFiles) {
    const chooser = new MemberChooser(
      declarers,
      constants,
      testFileDeclaredNames(testFile, ast),
      { library: "", hidden: new Set(listNames(ast)) },
    );
    collectTestFileUses(chooser.collector(), testFile);
    choosers.push(chooser);
  }
  return choosers.flatMap((c) => c.finish());
}
