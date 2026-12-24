// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A PROPERTY of a FUNCTION_BLOCK named like a global variable, a TYPE or an
 * enumeration value: inside the block the bare name is the PROPERTY, the
 * nearer declaration. Each such use is written `THIS.P`, and an accessor of
 * the PROPERTY itself, where the name is its value, runs as a method, whose
 * scope declares the name (lower-accessor-locals.ts).
 */

import type {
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
import { rewriteStatementLists } from "./lower-super-call.js";

type LibraryBlockLookup = (
  upper: string,
  fromLibrary?: string,
  fromBlock?: string,
) => (LibraryFBEntry & { library: string }) | undefined;

interface OuterName {
  /** An enumeration value only: an accessor's value already hides it. */
  enumValue?: true;
  /** A global variable, which a derived block names past a base's PRIVATE PROPERTY. */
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
        if (!names.has(v)) names.set(v, { enumValue: true });
      }
    }
    names.set(name.toUpperCase(), { values: new Set(uppers) });
  };
  // A type or block of the name: the value read is the PROPERTY's
  for (const { name } of [...unit.types, ...unit.functionBlocks]) {
    names.set(name.toUpperCase(), {});
  }
  for (const { types, globals, functionBlocks } of libraries) {
    for (const { name } of functionBlocks) names.set(name.toUpperCase(), {});
    for (const t of types) {
      if (t.kind !== "enum") {
        names.set(t.name.toUpperCase(), {});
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
  return names;
}

function declaredNames(blocks: readonly VarBlock[]): Set<string> {
  return new Set(
    blocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    ),
  );
}

/** Upper-cased PROPERTY names `fb` has, own or inherited, that no nearer variable hides. */
function visibleProperties(
  unit: CompilationUnit,
  fb: FunctionBlockDeclaration,
  libraryBlock: LibraryBlockLookup,
  outer: OuterNames,
): Set<string> {
  const properties = new Set<string>();
  const hidden = new Set<string>();
  const add = (
    variables: Iterable<string>,
    own: ReadonlyArray<{ name: string; visibility?: string }>,
    inherited = true,
  ): void => {
    for (const p of own) {
      const upper = p.name.toUpperCase();
      if (
        inherited &&
        p.visibility === "PRIVATE" &&
        outer.get(upper)?.variable === true
      ) {
        continue;
      }
      if (!hidden.has(upper)) properties.add(upper);
    }
    for (const v of variables) hidden.add(v.toUpperCase());
  };
  const seen = new Set<string>();
  let source: FunctionBlockDeclaration | undefined = fb;
  let library: string | undefined;
  let from: string | undefined;
  let name = fb.name.toUpperCase();
  while (!seen.has(name)) {
    seen.add(name);
    let base: string | undefined;
    if (source !== undefined) {
      add(declaredNames(source.varBlocks), source.properties, source !== fb);
      base = source.extends;
    } else {
      const block = libraryBlock(name, library, from);
      if (block === undefined) break;
      add(
        [
          ...block.inputs,
          ...block.outputs,
          ...block.inouts,
          ...(block.locals ?? []),
          ...(block.temps ?? []),
        ].map((v) => v.name),
        block.properties ?? [],
      );
      library = block.library;
      from = name;
      base = block.extends;
    }
    if (base === undefined) break;
    name = base.toUpperCase();
    source = from === undefined ? blockNamed(unit, name) : undefined;
  }
  return properties;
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
    const properties = visibleProperties(unit, fb, libraryBlock, outer);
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
    const shared = new Set(
      [...visibleProperties(unit, fb, libraryBlock, outer)].filter((n) =>
        outer.has(n),
      ),
    );
    if (shared.size === 0) continue;
    forEachBody(fb, (body, nearer) => {
      const names = new Set([...shared].filter((n) => !nearer.has(n)));
      if (names.size > 0) qualify(body, names, outer);
    });
    for (const p of fb.properties) {
      const hidden = outer.get(p.name.toUpperCase());
      if (hidden === undefined || hidden.enumValue === true) continue;
      if (p.getter !== undefined && p.getter.length > 0)
        p.getterVarBlocks ??= [];
      if (p.setter !== undefined && p.setter.length > 0)
        p.setterVarBlocks ??= [];
    }
  }
  return [];
}
