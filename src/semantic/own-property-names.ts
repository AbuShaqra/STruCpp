// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A PROPERTY of a FUNCTION_BLOCK named like a global variable, a PROGRAM, a
 * TYPE or an enumeration value: inside the block the bare name is the PROPERTY, the
 * nearer declaration. Each such use is written `THIS.P`, and an accessor of
 * the PROPERTY itself, where the name is its value, runs as a method, whose
 * scope declares the name (lower-accessor-locals.ts).
 *
 * A base's PRIVATE member hides nothing in a derived block: there the bare
 * name is the enumeration value or the TYPE of the name.
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  MethodCallExpression,
  Statement,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import { blockNamed } from "../frontend/declaration-index.js";
import type {
  LibraryFBEntry,
  LibraryManifest,
} from "../library/library-manifest.js";
import type { CompileError } from "../types.js";
import { walkAST } from "../ast-utils.js";
import { writeOutFor } from "../frontend/for-target.js";
import { nameEnumValue } from "./global-lists.js";
import { rewriteStatementLists } from "./lower-super-call.js";
import { StdFunctionRegistry } from "./std-function-registry.js";

const STANDARD_FUNCTIONS = new StdFunctionRegistry();

type LibraryBlockLookup = (
  upper: string,
  fromLibrary?: string,
  fromBlock?: string,
) => (LibraryFBEntry & { library: string }) | undefined;

interface OuterName {
  /** An enumeration value only, and the TYPEs that have it: an accessor's value already hides it. */
  enums?: string[];
  /** A TYPE or a block, not of an enumeration value's or a variable's name. */
  type?: true;
  /** A global variable or PROGRAM, which a derived block names past a base's PRIVATE PROPERTY. */
  variable?: true;
  /** The upper-cased values of the enumeration TYPE of the name. */
  values?: ReadonlySet<string>;
}

/** Upper-cased name of each global. */
type OuterNames = Map<string, OuterName>;

/** The names of the global scope a PROPERTY can hide, in the sources and the libraries. */
function outerNames(
  unit: CompilationUnit,
  libraries: readonly LibraryManifest[],
): OuterNames {
  const names: OuterNames = new Map();
  const addEnumeration = (
    name: string,
    values: readonly string[],
    qualifiedOnly: boolean,
  ): void => {
    const uppers = values.map((v) => v.toUpperCase());
    if (!qualifiedOnly) {
      for (const v of uppers) {
        const known = names.get(v);
        if (known === undefined) names.set(v, { enums: [name] });
        else if (known.enums?.includes(name) === false) {
          known.enums.push(name);
        }
      }
    }
    names.set(name.toUpperCase(), { type: true, values: new Set(uppers) });
  };
  // A type or block of the name: the value read is the PROPERTY's
  for (const { name } of [...unit.types, ...unit.functionBlocks]) {
    names.set(name.toUpperCase(), { type: true });
  }
  for (const { types, globals, functionBlocks } of libraries) {
    for (const { name } of functionBlocks) {
      names.set(name.toUpperCase(), { type: true });
    }
    for (const t of types) {
      if (t.kind !== "enum") {
        names.set(t.name.toUpperCase(), { type: true });
        continue;
      }
      addEnumeration(
        t.name,
        (t.members ?? []).map((m) => m.name),
        t.qualifiedOnly === true,
      );
    }
    for (const g of globals ?? []) {
      names.set(g.name.toUpperCase(), { variable: true });
    }
  }
  for (const t of unit.types) {
    if (t.definition.kind !== "EnumDefinition") continue;
    addEnumeration(
      t.name,
      t.definition.members.map((m) => m.name),
      t.qualifiedOnly === true,
    );
  }
  for (const n of declaredNames(
    unit.configurations.flatMap((c) => c.varBlocks),
  )) {
    names.set(n, {});
  }
  for (const n of declaredNames(unit.globalVarBlocks)) {
    names.set(n, { variable: true });
  }
  for (const { name } of unit.programs) {
    names.set(name.toUpperCase(), { variable: true });
  }
  return names;
}

function declaredNames(blocks: readonly VarBlock[]): Set<string> {
  return new Set(
    blocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    ),
  );
}

interface ChainMember {
  upper: string;
  property: boolean;
  method?: true;
  isPrivate: boolean;
}

/** The variables and PROPERTYs, and `withMethods` the METHODs and ACTIONs, of `fb` and of its bases, the nearest first. */
function* memberChain(
  unit: CompilationUnit,
  fb: FunctionBlockDeclaration,
  libraryBlock: LibraryBlockLookup,
  withMethods = false,
): Generator<ChainMember[]> {
  const methods = (
    list: ReadonlyArray<{ name: string; visibility?: string }> = [],
  ): ChainMember[] =>
    withMethods
      ? list.map((m) => ({
          upper: m.name.toUpperCase(),
          property: false,
          method: true,
          isPrivate: m.visibility === "PRIVATE",
        }))
      : [];
  const property = (p: { name: string; visibility?: string }): ChainMember => ({
    upper: p.name.toUpperCase(),
    property: true,
    isPrivate: p.visibility === "PRIVATE",
  });
  const variable = (name: string, access?: string): ChainMember => ({
    upper: name.toUpperCase(),
    property: false,
    isPrivate: access === "PRIVATE",
  });
  const seen = new Set<string>();
  let source: FunctionBlockDeclaration | undefined = fb;
  let library: string | undefined;
  let from: string | undefined;
  let name = fb.name.toUpperCase();
  while (!seen.has(name)) {
    seen.add(name);
    let base: string | undefined;
    if (source !== undefined) {
      yield [
        ...source.properties.map(property),
        ...methods(source.methods),
        ...methods(source.actions.map((a) => ({ name: a.name }))),
        ...source.varBlocks.flatMap((b) =>
          b.declarations.flatMap((d) =>
            d.names.map((n) =>
              variable(n, b.blockType === "VAR" ? b.access?.[0] : undefined),
            ),
          ),
        ),
      ];
      base = source.extends;
    } else {
      const block = libraryBlock(name, library, from);
      if (block === undefined) return;
      yield [
        ...(block.properties ?? []).map(property),
        ...methods(block.methods),
        ...[
          ...block.inputs,
          ...block.outputs,
          ...block.inouts,
          ...(block.temps ?? []),
        ].map((v) => variable(v.name)),
        ...(block.locals ?? []).map((v) => variable(v.name, v.access)),
      ];
      library = block.library;
      from = name;
      base = block.extends;
    }
    if (base === undefined) return;
    name = base.toUpperCase();
    source = from === undefined ? blockNamed(unit, name) : undefined;
  }
}

/**
 * Marks on each derived block the FUNCTIONs a bare call in it means past a
 * base's PRIVATE METHOD of the name. Mutates `unit`.
 */
export function markFunctionsPastPrivate(
  unit: CompilationUnit,
  libraries: readonly LibraryManifest[],
  libraryBlock: LibraryBlockLookup,
): void {
  let functions: Set<string> | undefined;
  const isFunction = (upper: string): boolean => {
    functions ??= new Set(
      [...unit.functions, ...libraries.flatMap((l) => l.functions)].map((f) =>
        f.name.toUpperCase(),
      ),
    );
    return functions.has(upper) || STANDARD_FUNCTIONS.isStandardFunction(upper);
  };
  for (const fb of unit.functionBlocks) {
    if (fb.extends === undefined) continue;
    const nearer = new Set<string>();
    const past = new Set<string>();
    let inherited = false;
    for (const members of memberChain(unit, fb, libraryBlock, true)) {
      for (const { upper, method, isPrivate } of members) {
        if (nearer.has(upper)) continue;
        if (method === true && isPrivate && inherited && isFunction(upper)) {
          past.add(upper);
        }
      }
      for (const { upper } of members) nearer.add(upper);
      inherited = true;
    }
    if (past.size > 0) fb.functionsPastPrivate = past;
    else delete fb.functionsPastPrivate;
  }
}

interface OwnNames {
  /** The PROPERTYs, own or inherited, that no nearer variable hides. */
  properties: Set<string>;
  /** Names a base has as a PRIVATE member, which mean the outer one here. */
  outward: Set<string>;
}

/** Upper-cased names of the members of `fb`, by what a bare use in it means. */
function ownNames(
  unit: CompilationUnit,
  fb: FunctionBlockDeclaration,
  libraryBlock: LibraryBlockLookup,
  outer: OuterNames,
): OwnNames {
  const properties = new Set<string>();
  const outward = new Set<string>();
  const hidden = new Set<string>();
  let inherited = false;
  for (const members of memberChain(unit, fb, libraryBlock)) {
    for (const { upper, property, isPrivate } of members) {
      if (hidden.has(upper) || properties.has(upper) || outward.has(upper)) {
        continue;
      }
      const other = isPrivate && inherited ? outer.get(upper) : undefined;
      if (other?.type === true || other?.enums !== undefined) {
        outward.add(upper);
      } else if (property && other?.variable !== true) {
        properties.add(upper);
      }
    }
    for (const m of members) if (!m.property) hidden.add(m.upper);
    inherited = true;
  }
  return { properties, outward };
}

const isBare = (v: VariableExpression): boolean =>
  v.typedLiteral !== true &&
  v.globalList === undefined &&
  v.globalDot === undefined &&
  v.libraryQualified === undefined &&
  v.fieldAccess.length === 0 &&
  v.subscripts.length === 0 &&
  !v.isDereference &&
  (v.accessChain?.length ?? 0) === 0;

/** Settles each bare name of `outward` below `node`: a value `V` as `E#V`, the operand of SIZEOF as a type. */
function nameOuter(
  root: ASTNode,
  outward: ReadonlySet<string>,
  outer: OuterNames,
): void {
  const uses: VariableExpression[] = [];
  walkAST(root, (node) => {
    if (node.kind === "VariableExpression") {
      const v = node as VariableExpression;
      if (isBare(v) && outward.has(v.name.toUpperCase())) uses.push(v);
    } else if (node.kind === "FunctionCallExpression") {
      const { functionName, arguments: args } = node as FunctionCallExpression;
      const operand = args[0]?.value;
      if (
        args.length === 1 &&
        /^X?SIZEOF$/i.test(functionName) &&
        operand?.kind === "VariableExpression" &&
        isBare(operand) &&
        outward.has(operand.name.toUpperCase()) &&
        outer.get(operand.name.toUpperCase())?.type === true
      ) {
        operand.namesType = true;
      }
    }
    return undefined;
  });
  for (const v of uses) {
    const enums = outer.get(v.name.toUpperCase())?.enums;
    if (enums?.length === 1) nameEnumValue(v, enums[0]!);
    // Of several enumerations, the target's settles it later
    else if (enums !== undefined) v.enumValueOfTarget = true;
  }
}

/** Writes each bare use of a name of `properties` in `body` as a member of THIS. */
function qualify(
  body: readonly Statement[],
  properties: ReadonlySet<string>,
  outer: OuterNames,
): void {
  const variables: VariableExpression[] = [];
  const calls: FunctionCallExpression[] = [];
  for (const statement of body) {
    walkAST(statement, (node) => {
      if (node.kind === "VariableExpression") {
        const v = node as VariableExpression;
        const upper = v.name.toUpperCase();
        if (
          properties.has(upper) &&
          v.typedLiteral !== true &&
          v.globalList === undefined &&
          v.globalDot === undefined &&
          v.libraryQualified === undefined &&
          // `E.Value` of an enumeration of the name
          outer
            .get(upper)
            ?.values?.has(v.fieldAccess[0]?.toUpperCase() ?? "") !== true
        ) {
          variables.push(v);
        }
      } else if (node.kind === "FunctionCallExpression") {
        const c = node as FunctionCallExpression;
        const dot = c.functionName.indexOf(".");
        if (
          dot > 0 &&
          c.functionName.indexOf(".", dot + 1) < 0 &&
          properties.has(c.functionName.slice(0, dot).toUpperCase()) &&
          c.instance === undefined &&
          c.globalList === undefined &&
          c.globalDot === undefined &&
          c.namespaceLibrary === undefined
        ) {
          calls.push(c);
        }
      }
      return undefined;
    });
  }
  for (const v of variables) {
    const name = v.name;
    v.accessChain = [
      { kind: "field", name },
      ...(v.accessChain ?? [
        ...(v.subscripts.length > 0
          ? [{ kind: "subscript" as const, indices: v.subscripts }]
          : []),
        ...v.fieldAccess.map((f) => ({ kind: "field" as const, name: f })),
        ...(v.isDereference ? [{ kind: "dereference" as const }] : []),
      ]),
    ];
    v.name = "THIS";
    v.fieldAccess = [name, ...v.fieldAccess];
    v.subscripts = [];
    v.isDereference = false;
  }
  for (const c of calls) {
    const dot = c.functionName.indexOf(".");
    const name = c.functionName.slice(0, dot);
    const object: VariableExpression = {
      kind: "VariableExpression",
      sourceSpan: c.sourceSpan,
      name: "THIS",
      subscripts: [],
      fieldAccess: [name],
      isDereference: false,
      accessChain: [{ kind: "field", name }],
    };
    const call: Omit<MethodCallExpression, "sourceSpan" | "arguments"> = {
      kind: "MethodCallExpression",
      object,
      methodName: c.functionName.slice(dot + 1),
    };
    const node: Partial<FunctionCallExpression> = c;
    delete node.functionName;
    Object.assign(node, call);
  }
}

/** Runs `settle` on each body of `fb` with the names declared nearer than the block's members. */
function forEachBody(
  fb: FunctionBlockDeclaration,
  settle: (body: readonly Statement[], nearer: ReadonlySet<string>) => void,
): void {
  const run = (
    body: readonly Statement[] | undefined,
    blocks: readonly VarBlock[],
    own: string,
  ): void => {
    if (body !== undefined) {
      settle(body, declaredNames(blocks).add(own.toUpperCase()));
    }
  };
  run(fb.body, [], fb.name);
  for (const m of fb.methods) run(m.body, m.varBlocks, m.name);
  for (const p of fb.properties) {
    run(p.getter, p.getterVarBlocks ?? [], p.name);
    run(p.setter, p.setterVarBlocks ?? [], p.name);
  }
}

/** Runs `settle` on each body and each declaration of `fb` with the names declared nearer than a base's members. */
function forEachScope(
  fb: FunctionBlockDeclaration,
  settle: (nodes: readonly ASTNode[], nearer: ReadonlySet<string>) => void,
): void {
  settle(fb.varBlocks, new Set());
  for (const m of fb.methods) settle(m.varBlocks, declaredNames(m.varBlocks));
  for (const p of fb.properties) {
    for (const blocks of [p.getterVarBlocks, p.setterVarBlocks]) {
      if (blocks !== undefined) settle(blocks, declaredNames(blocks));
    }
  }
  forEachBody(fb, settle);
}

/**
 * Writes out each FOR that counts in a PROPERTY of its own block, named bare
 * (feature for_any_variable). Mutates `unit` and refuses nothing.
 */
export function writeOutPropertyLoops(
  unit: CompilationUnit,
  libraries: readonly LibraryManifest[],
  libraryBlock: LibraryBlockLookup,
): CompileError[] {
  const outer = outerNames(unit, libraries);
  for (const fb of unit.functionBlocks) {
    const { properties } = ownNames(unit, fb, libraryBlock, outer);
    if (properties.size === 0) continue;
    forEachBody(fb, (body, nearer) => {
      rewriteStatementLists(
        { body },
        (stmt) => {
          if (stmt.kind !== "ForStatement") return undefined;
          const name = stmt.controlVariable;
          const upper = name.toUpperCase();
          if (!properties.has(upper) || nearer.has(upper)) return undefined;
          return writeOutFor(stmt, {
            kind: "VariableExpression",
            sourceSpan: stmt.sourceSpan,
            made: "copy",
            name: "THIS",
            subscripts: [],
            fieldAccess: [name],
            isDereference: false,
            accessChain: [{ kind: "field", name }],
          });
        },
        "ForStatement",
      );
    });
  }
  return [];
}

/**
 * Settles the bare uses of each PROPERTY whose name the global scope also has.
 * Mutates `unit`. Refuses nothing: the empty list places it among the lowering passes.
 */
export function qualifyOwnPropertyNames(
  unit: CompilationUnit,
  libraries: readonly LibraryManifest[],
  libraryBlock: LibraryBlockLookup,
): CompileError[] {
  if (unit.functionBlocks.length === 0) return [];
  const outer = outerNames(unit, libraries);
  for (const fb of unit.functionBlocks) {
    const { properties, outward } = ownNames(unit, fb, libraryBlock, outer);
    if (outward.size > 0) {
      forEachScope(fb, (nodes, nearer) => {
        const names = new Set([...outward].filter((n) => !nearer.has(n)));
        if (names.size > 0) for (const n of nodes) nameOuter(n, names, outer);
      });
    }
    const shared = new Set([...properties].filter((n) => outer.has(n)));
    if (shared.size === 0) continue;
    forEachBody(fb, (body, nearer) => {
      const names = new Set([...shared].filter((n) => !nearer.has(n)));
      if (names.size > 0) qualify(body, names, outer);
    });
    for (const p of fb.properties) {
      const hidden = outer.get(p.name.toUpperCase());
      if (hidden === undefined || hidden.enums !== undefined) continue;
      if (p.getter !== undefined && p.getter.length > 0)
        p.getterVarBlocks ??= [];
      if (p.setter !== undefined && p.setter.length > 0)
        p.setterVarBlocks ??= [];
    }
  }
  return [];
}
