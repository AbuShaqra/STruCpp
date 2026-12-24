// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The global stores an instance's FB_init certainly makes, and the global
 * parts a global's initial value reads directly: what the global creation
 * order (global-order.ts) needs to tell a read the FB_init provably changes.
 *
 * A path is the access to a global after its root: field names and constant
 * indices, `*` for an index that is no constant. Two paths overlap provably
 * when one is a prefix of the other with no `*` on the shared part.
 */

import type {
  AccessStep,
  CompilationUnit,
  Expression,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  Statement,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { exactIntegerLiteralValue } from "../literal-utils.js";
import { declarationNamed } from "../frontend/declaration-index.js";

/** A global's upper-case name and the path accessed after it. */
export interface GlobalAccess {
  global: string;
  path: string[];
}

/** A store of an FB_init. */
export interface FbInitStore extends GlobalAccess {
  /**
   * The path with each non-constant index as its text, where that means the
   * same in every FB_init (globals and FUNCTIONs only); undefined elsewhere.
   */
  spelled?: string[];
  /** No statement before it, in its FB_init or a base's, reads the global or calls anything. */
  first?: true;
}

/** Calls whose argument is not read as a value. */
const NOT_READ = new Set(["ADR", "REF", "SIZEOF", "XSIZEOF", "__ISVALIDREF"]);

/** Upper-cased enumeration type names (aliases included) → their member names. */
export function enumMemberSets(ast: CompilationUnit): Map<string, Set<string>> {
  const members = new Map<string, Set<string>>();
  for (const t of ast.types) {
    if (t.definition.kind === "EnumDefinition") {
      members.set(
        t.name.toUpperCase(),
        new Set(t.definition.members.map((m) => m.name.toUpperCase())),
      );
    }
  }
  for (let depth = 0; depth < 16; depth++) {
    let added = false;
    for (const t of ast.types) {
      if (
        t.definition.kind !== "TypeReference" ||
        t.definition.arrayDimensions !== undefined ||
        (t.definition.referenceKind ?? "none") !== "none"
      ) {
        continue;
      }
      const base = members.get(t.definition.name.toUpperCase());
      const upper = t.name.toUpperCase();
      if (base !== undefined && !members.has(upper)) {
        members.set(upper, base);
        added = true;
      }
    }
    if (!added) break;
  }
  return members;
}

/** `v` is an enumeration literal (`E#M`, `E.M`), a `SIZEOF` type operand or a settled enumerator. */
export function isEnumLiteralReference(
  v: VariableExpression,
  enumMembers: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  if (
    v.typedLiteral === true ||
    v.namesType === true ||
    v.enumType !== undefined
  ) {
    return true;
  }
  if (
    v.subscripts.length > 0 ||
    v.isDereference ||
    v.fieldAccess.length !== 1
  ) {
    return false;
  }
  return (
    enumMembers
      .get(v.name.toUpperCase())
      ?.has(v.fieldAccess[0]!.toUpperCase()) === true
  );
}

/** The path of `v` after its root; undefined through a dereference. */
export function accessPath(v: VariableExpression): string[] | undefined {
  const steps: AccessStep[] = v.accessChain ?? [
    ...(v.subscripts.length > 0
      ? [{ kind: "subscript" as const, indices: v.subscripts }]
      : []),
    ...v.fieldAccess.map((name) => ({ kind: "field" as const, name })),
  ];
  if (v.isDereference) return undefined;
  const path: string[] = [];
  for (const step of steps) {
    if (step.kind === "dereference") return undefined;
    if (step.kind === "field") {
      path.push(`.${step.name.toUpperCase()}`);
      continue;
    }
    for (const ix of step.indices) path.push(constantIndex(ix));
  }
  return path;
}

/** `[n]` for an integer literal index (signed), `*` for anything else. */
function constantIndex(ix: Expression): string {
  let sign = 1n;
  let e = ix;
  while (e.kind === "ParenthesizedExpression") e = e.expression;
  if (e.kind === "UnaryExpression" && e.operator === "-") {
    sign = -1n;
    e = e.operand;
  }
  if (e.kind !== "LiteralExpression" || e.literalType !== "INT") return "*";
  const raw =
    (e.typePrefix ?? "") !== ""
      ? e.rawValue.slice(e.rawValue.indexOf("#") + 1)
      : e.rawValue;
  const value = exactIntegerLiteralValue(raw);
  return value === undefined ? "*" : `[${sign * value}]`;
}

/** Paths `a` and `b` certainly reach a common part. */
export function pathsOverlap(
  a: readonly string[],
  b: readonly string[],
): boolean {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] === "*" || b[i] === "*" || a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Paths that may reach a common part: a `*` (a non-constant index) matches
 * any index, so the overlap is possible but not certain.
 */
export function pathsMaybeOverlap(
  a: readonly string[],
  b: readonly string[],
): boolean {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] === "*" || b[i] === "*") continue;
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** The globals and paths `decl`'s initial value and init arguments read directly. */
export function initialValueReads(
  decl: VarDeclaration,
  owner: ReadonlyMap<string, string>,
  enumMembers: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): GlobalAccess[] {
  const out: GlobalAccess[] = [];
  const roots: Expression[] = [
    ...(decl.initialValue ? [decl.initialValue] : []),
    ...(decl.fbInitArguments ?? []).map((a) => a.value),
  ];
  for (const root of roots) {
    walkAST(root, (node): boolean => {
      if (
        node.kind === "FunctionCallExpression" &&
        NOT_READ.has(
          (node as FunctionCallExpression).functionName.toUpperCase(),
        )
      ) {
        return false;
      }
      if (node.kind !== "VariableExpression") return true;
      const v = node as VariableExpression;
      if (isEnumLiteralReference(v, enumMembers)) return true;
      const global = owner.get(v.name.toUpperCase());
      const path = global === undefined ? undefined : accessPath(v);
      if (global !== undefined && path !== undefined) {
        out.push({ global, path });
      }
      return true;
    });
  }
  return out;
}

/**
 * The global stores the FB_init of an instance `decl` declares certainly
 * makes: unconditional assignments at the top of an FB_init of its block's
 * EXTENDS chain, with no RETURN before them, into a global: a VAR_EXTERNAL,
 * or a global named directly that no member, parameter, local or PROPERTY of
 * the block or its bases hides. Empty for anything but a single instance of a
 * block of this unit.
 */
export function certainFbInitStores(
  pous: CompilationUnit,
  decl: VarDeclaration,
  owner: ReadonlyMap<string, string>,
): FbInitStore[] {
  // The bases' FB_init run first
  const before: ReadBefore = { globals: new Set(), calls: false };
  const found = fbInitBodies(pous, decl, owner)
    .reverse()
    .map((init) => topLevelStores(init, owner, before));
  return found.reverse().flat();
}

/** What the statements before a store may have read. */
interface ReadBefore {
  globals: Set<string>;
  calls: boolean;
}

/**
 * An FB_init body, the global names it can store into, the METHOD names a bare
 * call in it reaches and its instance's members.
 */
interface FbInitBody {
  body: readonly Statement[];
  externals: Set<string>;
  methods: Set<string>;
  members: Set<string>;
}

/**
 * The stores the FB_init of the global instance `global` certainly makes into
 * its own members, and those of the blocks it holds on the way of `reads`.
 */
export function certainOwnStores(
  pous: CompilationUnit,
  decl: VarDeclaration,
  global: string,
  reads: readonly GlobalAccess[] = [],
): GlobalAccess[] {
  const out = ownMemberStores(pous, decl, global);
  for (const { path } of reads) {
    out.push(...heldBlockStores(pous, decl.type, global, path));
  }
  return out;
}

/** The variables the block or STRUCT `typeName` keeps, its bases' included. */
function heldVariables(
  pous: CompilationUnit,
  typeName: string,
): VarDeclaration[] {
  const decls: VarDeclaration[] = [];
  const seen = new Set<string>();
  let name: string | undefined = typeName.toUpperCase();
  while (name !== undefined && !seen.has(name)) {
    seen.add(name);
    const fb: FunctionBlockDeclaration | undefined = declarationNamed(
      pous.functionBlocks,
      name,
    );
    const type: TypeDeclaration | undefined = declarationNamed(
      pous.types,
      name,
    );
    if (fb !== undefined) {
      decls.push(
        ...fb.varBlocks
          .filter((b) => MEMBER_BLOCKS.has(b.blockType) && b.isStatic !== true)
          .flatMap((b) => b.declarations),
      );
      name = fb.extends?.toUpperCase();
    } else if (type?.definition.kind === "StructDefinition") {
      decls.push(...type.definition.fields);
      name = type.extends?.name.toUpperCase();
    } else {
      break;
    }
  }
  return decls;
}

/** The own stores of the blocks `path`, read from a value of `type`, leads through. */
function heldBlockStores(
  pous: CompilationUnit,
  type: TypeReference,
  global: string,
  path: readonly string[],
): GlobalAccess[] {
  const out: GlobalAccess[] = [];
  let current = resolvedAlias(pous, type);
  /** The indices given of the array `current`. */
  let indices = 0;
  for (const [at, step] of path.entries()) {
    if (current.referenceKind !== "none") break;
    const array = arrayShape(pous, current);
    if (!step.startsWith(".")) {
      // The FB_init of every element runs
      if (array === undefined) break;
      if (++indices < array.dimensions) continue;
      indices = 0;
      current = resolvedAlias(pous, array.element);
    } else {
      if (array !== undefined) break;
      const member = heldVariables(pous, current.name).find((d) =>
        d.names.some((n) => `.${n.toUpperCase()}` === step),
      );
      if (member === undefined) break;
      current = resolvedAlias(pous, member.type);
    }
    // A read that ends at the block itself is a call's object, not a value
    if (at + 1 === path.length) break;
    const prefix = path.slice(0, at + 1);
    for (const store of ownMemberStores(pous, { type: current }, global)) {
      const stored = [...prefix, ...store.path];
      // Only what `path` reads: a call's object read would match any store
      if (pathsOverlap(stored, path)) out.push({ global, path: stored });
    }
  }
  return out;
}

/** The number of dimensions and the element of the array `type`; undefined for no array. */
function arrayShape(
  pous: CompilationUnit,
  type: TypeReference,
): { dimensions: number; element: TypeReference } | undefined {
  if (type.arrayDimensions !== undefined) {
    const { arrayDimensions, elementTypeName, elementReferenceChain, ...rest } =
      type;
    return {
      dimensions: arrayDimensions.length,
      element: {
        ...rest,
        name: elementTypeName ?? type.name,
        referenceKind: elementReferenceChain?.[0] ?? "none",
      },
    };
  }
  const definition = declarationNamed(
    pous.types,
    type.name.toUpperCase(),
  )?.definition;
  return definition?.kind === "ArrayDefinition"
    ? {
        dimensions: definition.dimensions.length,
        element: definition.elementType,
      }
    : undefined;
}

/** `type` with the aliases of the sources it is named by resolved. */
function resolvedAlias(
  pous: CompilationUnit,
  type: TypeReference,
): TypeReference {
  let current = type;
  for (let depth = 0; depth < 32; depth++) {
    if (
      current.arrayDimensions !== undefined ||
      current.referenceKind !== "none"
    ) {
      break;
    }
    const definition = declarationNamed(
      pous.types,
      current.name.toUpperCase(),
    )?.definition;
    if (definition?.kind !== "TypeReference") break;
    current = definition;
  }
  return current;
}

/** The stores the FB_init of `decl`'s own block certainly makes into its members. */
function ownMemberStores(
  pous: CompilationUnit,
  decl: Pick<VarDeclaration, "type">,
  global: string,
): GlobalAccess[] {
  const out: GlobalAccess[] = [];
  for (const { body, members } of fbInitBodies(pous, decl, new Map())) {
    for (const target of topLevelTargets(body)) {
      const upper = target.name.toUpperCase();
      const path = accessPath(target);
      if (path !== undefined && members.has(upper)) {
        out.push({ global, path: [`.${upper}`, ...path] });
      }
    }
  }
  return out;
}

/** The blocks whose variables an instance keeps. */
const MEMBER_BLOCKS = new Set(["VAR", "VAR_INPUT", "VAR_OUTPUT"]);

/** The FB_init bodies of a single instance `decl`'s EXTENDS chain. */
function fbInitBodies(
  pous: CompilationUnit,
  decl: Pick<VarDeclaration, "type">,
  owner: ReadonlyMap<string, string>,
): FbInitBody[] {
  if (
    decl.type.arrayDimensions !== undefined ||
    (decl.type.referenceKind ?? "none") !== "none"
  ) {
    return [];
  }
  const fbs = new Map(
    pous.functionBlocks.map((fb) => [fb.name.toUpperCase(), fb]),
  );
  const chain: FunctionBlockDeclaration[] = [];
  for (
    let fb = fbs.get(decl.type.name.toUpperCase());
    fb !== undefined && chain.length < 32;
    fb =
      fb.extends === undefined ? undefined : fbs.get(fb.extends.toUpperCase())
  ) {
    chain.push(fb);
  }
  const out: FbInitBody[] = [];
  chain.forEach((fb, i) => {
    const init = declarationNamed(fb.methods, "FB_INIT");
    if (init === undefined) return;
    // An FB_init sees its own block and its bases, not a derived block's names
    const visible = chain.slice(i);
    const externals = globalNames(
      [...visible.flatMap((c) => c.varBlocks), ...init.varBlocks],
      visible.flatMap((c) => c.properties.map((m) => m.name)),
      owner,
    );
    const members = new Set(
      visible
        .flatMap((c) => c.varBlocks)
        .filter((b) => MEMBER_BLOCKS.has(b.blockType) && b.isStatic !== true)
        .flatMap((b) => b.declarations.flatMap((d) => d.names))
        .map((n) => n.toUpperCase()),
    );
    for (const d of init.varBlocks.flatMap((b) => b.declarations)) {
      for (const n of d.names) members.delete(n.toUpperCase());
    }
    const methods = new Set(
      chain.flatMap((c) => c.methods.map((m) => m.name.toUpperCase())),
    );
    out.push({ body: init.body, externals, methods, members });
  });
  return out;
}

/**
 * The global names a body sees: the VAR_EXTERNAL names of `blocks` and the
 * globals of `owner`, less those another block or a PROPERTY in `hidden` declares.
 */
function globalNames(
  blocks: readonly VarBlock[],
  hidden: readonly string[],
  owner: ReadonlyMap<string, string>,
): Set<string> {
  const external = new Set<string>(owner.keys());
  const other = new Set<string>(hidden.map((n) => n.toUpperCase()));
  for (const block of blocks) {
    for (const d of block.declarations) {
      for (const n of d.names) {
        (block.blockType === "VAR_EXTERNAL" ? external : other).add(
          n.toUpperCase(),
        );
      }
    }
  }
  for (const n of other) external.delete(n);
  return external;
}

/**
 * The stores into a global at the top of an FB_init's body, up to the first
 * statement holding a RETURN. Adds what its statements read to `before`.
 */
function topLevelStores(
  { body, externals, methods }: FbInitBody,
  owner: ReadonlyMap<string, string>,
  before: ReadBefore,
): FbInitStore[] {
  const out: FbInitStore[] = [];
  const read = (node: Statement | Expression): void =>
    walkAST(node, (n) => {
      if (
        n.kind === "FunctionCallExpression" ||
        n.kind === "MethodCallExpression"
      ) {
        before.calls = true;
      } else if (n.kind === "VariableExpression") {
        const g = owner.get((n as VariableExpression).name.toUpperCase());
        if (g !== undefined) before.globals.add(g);
      }
    });
  for (const statement of body) {
    let returns = false;
    walkAST(statement, (n) => {
      if (n.kind === "ReturnStatement") returns = true;
    });
    if (returns) break;
    const target =
      statement.kind === "AssignmentStatement" ? statement.target : undefined;
    if (
      statement.kind !== "AssignmentStatement" ||
      target?.kind !== "VariableExpression"
    ) {
      read(statement);
      continue;
    }
    read(statement.value);
    const upper = target.name.toUpperCase();
    const global = externals.has(upper) ? owner.get(upper) : undefined;
    const path = global === undefined ? undefined : accessPath(target);
    if (global !== undefined && path !== undefined) {
      const spelled = spelledPath(target, path, { externals, methods }, owner);
      out.push({
        global,
        path,
        ...(spelled !== undefined ? { spelled } : {}),
        ...(!before.calls && !before.globals.has(global)
          ? { first: true as const }
          : {}),
      });
    }
    // The target's indices are read; the element it stores into is not
    for (const ix of accessIndices(target)) read(ix);
  }
  return out;
}

/** The indices of `v`, in order. */
function accessIndices(v: VariableExpression): Expression[] {
  if (v.accessChain === undefined) return v.subscripts;
  return v.accessChain.flatMap((s) =>
    s.kind === "subscript" ? s.indices : [],
  );
}

/** `path`, the access path of `v`, with the text of each non-constant index (see FbInitStore.spelled). */
function spelledPath(
  v: VariableExpression,
  path: readonly string[],
  names: Pick<FbInitBody, "externals" | "methods">,
  owner: ReadonlyMap<string, string>,
): string[] | undefined {
  const text = (e: Expression): string | undefined => {
    const all = (parts: Array<string | undefined>): string | undefined =>
      parts.includes(undefined) ? undefined : parts.join(",");
    switch (e.kind) {
      case "ParenthesizedExpression":
        return text(e.expression);
      case "LiteralExpression":
        return e.rawValue.toUpperCase();
      case "UnaryExpression": {
        const operand = text(e.operand);
        return operand === undefined ? undefined : `${e.operator}(${operand})`;
      }
      case "BinaryExpression": {
        const operands = all([text(e.left), text(e.right)]);
        return operands === undefined
          ? undefined
          : `${e.operator}(${operands})`;
      }
      case "VariableExpression": {
        const upper = e.name.toUpperCase();
        const global = names.externals.has(upper)
          ? owner.get(upper)
          : undefined;
        const steps = global === undefined ? undefined : accessPath(e);
        const spelled =
          steps === undefined ? undefined : spelledPath(e, steps, names, owner);
        return spelled === undefined
          ? undefined
          : [global, ...spelled].join("");
      }
      case "FunctionCallExpression": {
        const upper = e.functionName.toUpperCase();
        if (
          e.instance !== undefined ||
          upper.includes(".") ||
          names.methods.has(upper)
        ) {
          return undefined;
        }
        const args = all(
          e.arguments.map((a) => {
            const value = a.isOutput ? undefined : text(a.value);
            return value === undefined
              ? undefined
              : `${(a.name ?? "").toUpperCase()}:${value}`;
          }),
        );
        return args === undefined ? undefined : `${upper}(${args})`;
      }
      default:
        return undefined;
    }
  };
  const indices = accessIndices(v);
  let at = 0;
  const out: string[] = [];
  for (const step of path) {
    if (step.startsWith(".")) {
      out.push(step);
      continue;
    }
    const ix = indices[at++];
    const spelled =
      step !== "*" ? step : ix === undefined ? undefined : text(ix);
    if (spelled === undefined) return undefined;
    out.push(step === "*" ? `[${spelled}]` : step);
  }
  return out;
}

/** The variables assigned at the top of `body`, up to the first statement holding a RETURN. */
function topLevelTargets(body: readonly Statement[]): VariableExpression[] {
  const out: VariableExpression[] = [];
  for (const statement of body) {
    let returns = false;
    walkAST(statement, (n) => {
      if (n.kind === "ReturnStatement") returns = true;
    });
    if (returns) break;
    if (statement.kind !== "AssignmentStatement") continue;
    if (statement.target.kind === "VariableExpression") {
      out.push(statement.target);
    }
  }
  return out;
}
