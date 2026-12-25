// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Named global variable lists (feature `named_global_lists`).
 *
 * The top-level VAR_GLOBAL blocks of one source file form a global variable
 * list. Its name defaults to the file's stem and the caller may override it
 * per file. With the feature on, `LIST.var` (and any member, subscript or
 * dereference chain after it) reaches the global `var` of that list.
 *
 * The analyzer runs two steps:
 *
 * 1. {@link prepareGlobalLists}, before the symbol tables are built: collects
 *    the lists and, with the feature on, renames each global whose name is
 *    declared by two or more lists to its list name (`LIST__NAME`), so each
 *    keeps its own storage. Other globals keep their names.
 * 2. {@link GlobalListResolver.rewriteStatements}, per POU body before type
 *    checking: rewrites a qualified access in place to the unqualified form
 *    the parser builds for `var...`, with the name that reaches the global.
 *    That is the global's own name, its renamed name, or, when a local of
 *    the same name hides the global, an alias `LIST__NAME` the analyzer
 *    defines and code generation emits as a C++ reference to the global.
 *
 * So every later pass, code generation included, sees an ordinary access to
 * a global; source that uses none of this generates the same C++ as before.
 *
 * A list name is consulted last: when the name before the dot resolves to
 * anything else in the body (a variable, POU, type, enum value, function or
 * method name, THIS/SUPER), that wins and nothing is rewritten.
 */

import { leftChain } from "../ast-utils.js";
import type {
  ArrayDefinition,
  SubrangeDefinition,
  CompilationUnit,
  Expression,
  FunctionCallExpression,
  MethodCallExpression,
  Statement,
  TypeDeclaration,
  TypeReference,
  VarDeclaration,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import type {
  LibraryTypeEntry,
  StlibArchive,
} from "../library/library-manifest.js";
import { isElementaryType } from "./type-registry.js";
import { resolveFieldDeclaration } from "./type-utils.js";

/** An IEC 61131-3 identifier; a list name must be one to be usable. */
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** True when `name` can be written as a global variable list name. */
export function isGlobalListName(name: string): boolean {
  return IDENTIFIER_RE.test(name);
}

/**
 * The default list name for a source file: its base name without the last
 * extension (`dir/GVL_A.st` gives `GVL_A`).
 */
export function defaultGlobalListName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** Record `listName` on every top-level VAR_GLOBAL block of one source file's unit. */
export function nameGlobalLists(unit: CompilationUnit, listName: string): void {
  for (const block of unit.globalVarBlocks) block.globalListName = listName;
}

/**
 * The name a global of list `list` gets when it must be told apart from a
 * same-named variable: `LIST__NAME`, upper-case. IEC identifiers cannot hold
 * `__`, so it collides with no user name.
 */
export function listQualifiedName(list: string, name: string): string {
  return `${list.toUpperCase()}__${name.toUpperCase()}`;
}

/** One global variable list: its name and the variables it declares. */
export interface GlobalList {
  /** The list name as given (file stem or override). */
  name: string;
  /** Upper-case declared name of each variable or constant → the name it is declared under now. */
  variables: Map<string, string>;
  /** File of its first block, when known. */
  file: string | undefined;
  /** True when a block of the list carries `{attribute 'qualified_only'}`. */
  qualifiedOnly?: boolean;
}

/**
 * A diagnostic produced while collecting lists or rewriting access: an error
 * `message`, or the refusal of `access` (`LIST.var`) while the feature is off.
 */
export type GlobalListDiagnostic =
  | { featureRefusal: false; message: string; span: SourceSpan }
  | { featureRefusal: true; access: string; span: SourceSpan };

/** The lists of a unit and the global names more than one list declares. */
export interface GlobalLists {
  /** Lists by upper-case name. */
  lists: Map<string, GlobalList>;
  /** Upper-case variable name → names of the lists declaring it bare (two or more; qualified-only blocks excepted). */
  ambiguous: Map<string, string[]>;
  /** Upper-case variable name → the enumeration that has a bare value of the name ({@link separateEnumNames}). */
  enumValues: Map<string, string>;
  /** Internal names of renamed globals that the program also declares. */
  clashing: Set<string>;
}

/** The blocks that form lists: top-level VAR_GLOBAL blocks with an identifier list name. */
function listBlocks(ast: CompilationUnit): Array<[VarBlock, string]> {
  const out: Array<[VarBlock, string]> = [];
  for (const block of ast.globalVarBlocks) {
    const name = block.globalListName;
    if (name !== undefined && isGlobalListName(name)) out.push([block, name]);
  }
  return out;
}

/** Upper-case names of the unit's POUs, types and top-level globals. */
function declaredNames(ast: CompilationUnit): Set<string> {
  const names = [
    ...ast.programs.map((p) => p.name),
    ...ast.functions.map((f) => f.name),
    ...ast.functionBlocks.map((f) => f.name),
    ...ast.interfaces.flatMap((i) => [i.name, ...(i.aliases ?? [])]),
    ...ast.types.map((t) => t.name),
    ...ast.globalVarBlocks.flatMap((b) =>
      b.declarations.flatMap((d) => d.names),
    ),
  ];
  return new Set(names.map((n) => n.toUpperCase()));
}

/**
 * Collect the lists of a merged unit. With `enabled`, a list name used by two
 * files is reported at the second file's first block, and each global whose
 * name two or more lists declare is renamed to {@link listQualifiedName}.
 */
export function prepareGlobalLists(
  ast: CompilationUnit,
  enabled: boolean,
  report: (d: GlobalListDiagnostic) => void,
): GlobalLists {
  const lists = new Map<string, GlobalList>();
  const declaredBy = new Map<string, Set<string>>();
  const reported = new Set<string>();
  const duplicates = new Map<string, number>();
  const duplicateQualified = new Map<string, boolean>();
  const blocks = listBlocks(ast);
  for (const [block, name] of blocks) {
    const key = name.toUpperCase();
    const file = block.sourceSpan.file || undefined;
    let list = lists.get(key);
    if (!list) {
      list = {
        name,
        variables: new Map(),
        file,
        ...(block.qualifiedOnly === true ? { qualifiedOnly: true } : {}),
      };
      lists.set(key, list);
    } else {
      if (block.qualifiedOnly === true) list.qualifiedOnly = true;
      if (list.file !== file) {
        const dupKey = `${key}\u0000${file ?? ""}`;
        if (enabled && !reported.has(dupKey)) {
          reported.add(dupKey);
          report({
            message: `Global variable list '${name}' is declared in both '${list.file ?? "?"}' and '${file ?? "?"}'; give one of them another list name`,
            span: block.sourceSpan,
            featureRefusal: false,
          });
        }
      }
    }
    for (const decl of block.declarations) {
      for (const varName of decl.names) {
        const original = decl.listRenames?.[varName.toUpperCase()] ?? varName;
        const upper = original.toUpperCase();
        const dupKey = `${key}:${upper}`;
        const count = (duplicates.get(dupKey) ?? 0) + 1;
        duplicates.set(dupKey, count);
        if (block.qualifiedOnly === true) duplicateQualified.set(dupKey, true);
        if (count > 1) {
          if (duplicateQualified.get(dupKey) === true) {
            report({
              message: `Symbol '${original}' already defined in scope 'global'`,
              span: decl.sourceSpan,
              featureRefusal: false,
            });
          }
          continue;
        }
        list.variables.set(upper, varName);
        // Not in the bare namespace, so it makes no bare name ambiguous
        if (block.qualifiedOnly === true) continue;
        const owners = declaredBy.get(upper) ?? new Set<string>();
        owners.add(list.name.toUpperCase());
        declaredBy.set(upper, owners);
      }
    }
  }

  const ambiguous = new Map<string, string[]>();
  const clashing = new Set<string>();
  if (enabled) {
    for (const [upper, owners] of declaredBy) {
      if (owners.size < 2) continue;
      ambiguous.set(
        upper,
        [...owners].map((o) => lists.get(o)?.name ?? o),
      );
    }
  }
  const enumValues = new Map<string, string>();
  for (const [block, name] of enabled ? blocks : []) {
    if (block.enumWithName === undefined) continue;
    for (const decl of block.declarations) {
      for (const varName of decl.names) {
        const original = decl.listRenames?.[varName.toUpperCase()] ?? varName;
        const upper = original.toUpperCase();
        enumValues.set(upper, block.enumWithName);
        const list = lists.get(name.toUpperCase())?.name ?? name;
        ambiguous.set(upper, [...(ambiguous.get(upper) ?? []), list]);
      }
    }
  }
  const taken = declaredNames(ast);
  for (const [block, name] of blocks) {
    const list = lists.get(name.toUpperCase());
    for (const decl of block.declarations) {
      decl.names = decl.names.map((varName) => {
        const original = decl.listRenames?.[varName.toUpperCase()] ?? varName;
        if (decl.listRenames?.[varName.toUpperCase()] !== undefined) {
          return varName;
        }
        const upper = original.toUpperCase();
        const ambiguousName = enabled && ambiguous.has(upper);
        if (!ambiguousName && block.qualifiedOnly !== true) return varName;
        const renamed = listQualifiedName(name, original);
        if (taken.has(renamed)) {
          clashing.add(renamed);
          report({
            message: `'${name}.${upper}' is reached through the name '${renamed}', which this program also declares; rename that declaration`,
            span: decl.sourceSpan,
            featureRefusal: false,
          });
        }
        list?.variables.set(upper, renamed);
        decl.listRenames = { ...decl.listRenames, [renamed]: original };
        return renamed;
      });
    }
  }
  return { lists, ambiguous, enumValues, clashing };
}

function sourceSpelling(
  sources: ReadonlyMap<string, string> | undefined,
  span:
    | {
        file?: string | undefined;
        startLine: number;
        startCol: number;
        endLine: number;
        endCol: number;
      }
    | undefined,
): string | undefined {
  if (sources === undefined || span === undefined) return undefined;
  const text = sources.get(span.file ?? "");
  if (text === undefined) return undefined;
  const lines = text.split(/\r\n|\r|\n/);
  const line = lines[span.startLine - 1];
  if (line === undefined) return undefined;
  const spelling = line.slice(span.startCol - 1, span.endCol).trim();
  return isGlobalListName(spelling) ? spelling : undefined;
}

/** Turn the bare value `V` into the typed literal `type#V`. */
export function nameEnumValue(expr: VariableExpression, type: string): void {
  const member = expr.name;
  expr.name = type;
  expr.fieldAccess = [member];
  expr.accessChain = [{ kind: "field", name: member }];
  expr.typedLiteral = true;
}

/** What {@link settleOwnNames} asks of a target type `T`. */
export interface OwnNameTargets<T> {
  /** The type of a STRUCT's or FUNCTION_BLOCK's member. */
  member(type: T, name: string): T | undefined;
  /** The element type of an ARRAY type; the type itself for another; undefined when not known. */
  element(type: T): T | undefined;
  /** Whether `type` is an enumeration with the bare value `name`; with an unknown type, whether to read `name` as one. */
  hasValue(type: T | undefined, name: string): boolean;
  /** The enumeration of the sources `type` is, through aliases. */
  enumeration?(type: T): string | undefined;
}

/**
 * A marked name (`ownList`) that is also a value of the enumeration it is
 * stored in is that value (`m : E := Run`): drop its mark.
 */
export function settleOwnNames<T>(
  expr: Expression,
  type: T | undefined,
  targets: OwnNameTargets<T>,
): void {
  const settle = (e: Expression, t: T | undefined): void =>
    settleOwnNames(e, t, targets);
  switch (expr.kind) {
    case "ParenthesizedExpression":
      settle(expr.expression, type);
      break;
    case "StructInitializerExpression":
      for (const el of expr.elements) {
        settle(el.value, type && targets.member(type, el.name));
      }
      break;
    case "ArrayLiteralExpression": {
      const element = type && targets.element(type);
      for (const el of expr.elements) settle(el, element);
      if (expr.fillRest !== undefined) settle(expr.fillRest, element);
      break;
    }
    case "FunctionCallExpression": {
      // These give one of their inputs; SEL's and MUX's first one selects it
      const name = expr.functionName.toUpperCase();
      const selects = name === "SEL" || name === "MUX";
      if (!selects && !["MAX", "MIN", "LIMIT"].includes(name)) break;
      expr.arguments.forEach((arg, i) => {
        const written = arg.name?.toUpperCase();
        if (written === undefined ? i === 0 : ["G", "K"].includes(written)) {
          if (selects) return;
        }
        settle(arg.value, type);
      });
      break;
    }
    case "VariableExpression":
      if (
        expr.ownList !== undefined &&
        expr.fieldAccess.length === 0 &&
        expr.subscripts.length === 0 &&
        targets.hasValue(type, expr.name)
      ) {
        delete expr.ownList;
        const owner = type && targets.enumeration?.(type);
        if (owner === undefined) expr.enumValueOfTarget = true;
        else nameEnumValue(expr, owner);
      }
      break;
    default:
      break;
  }
}

/**
 * {@link OwnNameTargets} before the symbol tables: types as the sources write
 * them. A value stored in a type not known here is the enumeration's, so what
 * is folded and what runs agree.
 */
function writtenTargets(
  ast: CompilationUnit,
  libraries: readonly StlibArchive[],
): OwnNameTargets<TypeReference> {
  const types = new Map(ast.types.map((t) => [t.name.toUpperCase(), t]));
  const libraryTypes = new Map(
    libraries.flatMap((a) =>
      a.manifest.types.map((t) => [t.name.toUpperCase(), t] as const),
    ),
  );
  const blocks = new Set(ast.functionBlocks.map((f) => f.name.toUpperCase()));
  const has = (members: ReadonlyArray<{ name: string }>, name: string) =>
    members.some((m) => m.name.toUpperCase() === name.toUpperCase());
  /** The bare values of every enumeration. */
  const bareValues = new Set(
    [
      ...ast.types.map((t) =>
        t.qualifiedOnly !== true && t.definition.kind === "EnumDefinition"
          ? t.definition.members
          : [],
      ),
      ...[...libraryTypes.values()].map((t) =>
        t.qualifiedOnly !== true ? (t.members ?? []) : [],
      ),
    ].flatMap((members) => members.map((m) => m.name.toUpperCase())),
  );
  /** A library's TYPE, through its aliases; one of the sources hides it. */
  const libraryType = (name: string): LibraryTypeEntry | undefined => {
    let entry = libraryTypes.get(name.toUpperCase());
    for (let i = 0; entry?.kind === "alias" && i < 32; i++) {
      const base = libraryTypes.get((entry.baseType ?? "").toUpperCase());
      if (base === undefined) break;
      entry = base;
    }
    return entry;
  };
  const innermost = (
    def: ArrayDefinition | SubrangeDefinition,
  ): TypeReference =>
    def.kind === "SubrangeDefinition"
      ? def.baseType
      : def.elementArray === undefined
        ? def.elementType
        : innermost(def.elementArray.definition);
  /** The type an alias (chain) stands for. */
  const target = (type: TypeReference, depth = 0): TypeReference => {
    const def = types.get(type.name.toUpperCase())?.definition;
    return def?.kind === "TypeReference" && depth < 32
      ? target(def, depth + 1)
      : type;
  };
  return {
    member: (type, name) => {
      let owner: string | undefined = target(type).name;
      for (let i = 0; owner !== undefined && i < 32; i++) {
        const field = resolveFieldDeclaration(owner, name, ast);
        if (field !== undefined) return field.type;
        const base: TypeReference | undefined = types.get(
          owner.toUpperCase(),
        )?.extends;
        if (base === undefined) break;
        owner = target(base).name;
      }
      const field = libraryType(owner ?? "")?.fields?.find(
        (f) => f.name.toUpperCase() === name.toUpperCase(),
      );
      return (
        field && {
          kind: "TypeReference",
          sourceSpan: type.sourceSpan,
          name: field.type,
          isReference: field.referenceKind !== undefined,
          referenceKind: field.referenceKind ?? "none",
          ...(field.elementTypeName !== undefined && {
            elementTypeName: field.elementTypeName,
          }),
          ...(field.elementReferenceChain !== undefined && {
            elementReferenceChain: field.elementReferenceChain,
          }),
        }
      );
    },
    element: (written) => {
      const type = target(written);
      if (type.elementArray !== undefined) {
        return innermost(type.elementArray.definition);
      }
      const def = types.get(type.name.toUpperCase())?.definition;
      if (def?.kind === "ArrayDefinition") return innermost(def);
      const array =
        type.elementTypeName !== undefined ? type : libraryType(type.name);
      if (array === undefined) return type;
      if (array.elementTypeName === undefined) return undefined;
      return {
        kind: "TypeReference",
        sourceSpan: type.sourceSpan,
        name: array.elementTypeName,
        isReference: array.elementReferenceChain !== undefined,
        referenceKind: array.elementReferenceChain?.[0] ?? "none",
      };
    },
    enumeration: (written) => {
      const type = target(written);
      const decl =
        type.referenceKind === "none" && type.inlineDefinition === undefined
          ? types.get(type.name.toUpperCase())
          : undefined;
      return decl?.definition.kind === "EnumDefinition" ? decl.name : undefined;
    },
    hasValue: (written, name) => {
      const unknown = bareValues.has(name.toUpperCase());
      if (written === undefined) return unknown;
      const type = target(written);
      if (type.referenceKind !== "none") return false;
      const inline = type.inlineDefinition;
      if (inline !== undefined) {
        return inline.kind === "EnumDefinition" && has(inline.members, name);
      }
      const decl = types.get(type.name.toUpperCase());
      if (decl !== undefined) {
        return (
          decl.qualifiedOnly !== true &&
          decl.definition.kind === "EnumDefinition" &&
          has(decl.definition.members, name)
        );
      }
      if (
        type.elementTypeName !== undefined ||
        isElementaryType(type.name) ||
        blocks.has(type.name.toUpperCase())
      ) {
        return false;
      }
      const entry = libraryType(type.name);
      if (entry === undefined) return unknown;
      if (entry.kind !== "enum") return false;
      if (entry.qualifiedOnly === true) return false;
      return entry.members === undefined ? unknown : has(entry.members, name);
    },
  };
}

/**
 * A list's declarations see its own variables bare. Mark each bare use of a
 * qualified-only one with its list (`ownList`): the passes that resolve names
 * read it before the bare namespace, which does not have it.
 */
function markOwnNames(
  ast: CompilationUnit,
  libraries: readonly StlibArchive[],
): void {
  const own = new Map<string, Set<string>>();
  const blocks = listBlocks(ast);
  for (const [block, list] of blocks) {
    if (block.qualifiedOnly !== true) continue;
    const names = own.get(list.toUpperCase()) ?? new Set<string>();
    for (const n of block.declarations.flatMap((d) => d.names)) {
      names.add(n.toUpperCase());
    }
    own.set(list.toUpperCase(), names);
  }
  if (own.size === 0) return;
  const targets = writtenTargets(ast, libraries);
  for (const [block, list] of blocks) {
    const names = own.get(list.toUpperCase());
    if (names === undefined) continue;
    const seen = new Set<object>();
    const named = (name: unknown): boolean =>
      typeof name === "string" && names.has(name.toUpperCase());
    const mark = (node: unknown): void => {
      if (typeof node !== "object" || node === null || seen.has(node)) return;
      seen.add(node);
      const part = node as Partial<
        VariableExpression | FunctionCallExpression | TypeReference
      >;
      // `.x` is the plain global, not the list's own
      if (part.kind === "VariableExpression") {
        if (
          part.typedLiteral !== true &&
          part.globalDot === undefined &&
          named(part.name)
        ) {
          part.ownList = list;
        }
      } else if (part.kind === "FunctionCallExpression") {
        // `f.Get()`; a bare callee is a FUNCTION, no variable has a value to call
        const dot = part.functionName?.indexOf(".") ?? -1;
        if (
          dot > 0 &&
          part.globalDot === undefined &&
          named(part.functionName?.slice(0, dot))
        ) {
          part.ownList = list;
        }
      } else if (part.kind === "TypeReference") {
        if (named(part.maxLength) || named(part.elementMaxLength)) {
          part.ownList = list;
        }
      }
      for (const [key, value] of Object.entries(node)) {
        if (key !== "sourceSpan") mark(value);
      }
    };
    mark(block.declarations);
    // Constants are folded before the analyzer settles the rest
    for (const decl of block.declarations) {
      if (decl.initialValue !== undefined) {
        settleOwnNames(decl.initialValue, decl.type, targets);
      }
    }
  }
}

/**
 * A named list's variable with the name of a bare enumeration value goes into
 * a qualified-only block of its own, in place, so `LIST.x` and `E.x` are told
 * apart. The enumeration's own default stays its value. Returns whether there
 * was one.
 */
export function separateEnumNames(
  ast: CompilationUnit,
  /** Whether the two are told apart; else both keep the name. */
  isApart: (
    list: VarBlock,
    type: TypeDeclaration,
    upper: string,
  ) => boolean = () => true,
): boolean {
  const values = new Map<string, TypeDeclaration[]>();
  for (const type of ast.types) {
    if (
      type.definition.kind !== "EnumDefinition" ||
      type.qualifiedOnly === true ||
      type.inline?.owner !== undefined
    ) {
      continue;
    }
    for (const member of type.definition.members) {
      const upper = member.name.toUpperCase();
      values.set(upper, [...(values.get(upper) ?? []), type]);
    }
  }
  const found = new Set<string>();
  ast.globalVarBlocks = ast.globalVarBlocks.flatMap((block) => {
    const enumOf = (name: string): string | undefined => {
      const types = values.get(name.toUpperCase()) ?? [];
      return types.every((t) => isApart(block, t, name.toUpperCase()))
        ? types[types.length - 1]?.name
        : undefined;
    };
    const list = block.globalListName;
    if (
      block.blockType !== "VAR_GLOBAL" ||
      block.qualifiedOnly === true ||
      list === undefined ||
      !isGlobalListName(list) ||
      !block.declarations.some((d) => d.names.some((n) => enumOf(n)))
    ) {
      return [block];
    }
    const out: VarBlock[] = [];
    for (const decl of block.declarations) {
      decl.names.forEach((name, index) => {
        const type = enumOf(name);
        if (type !== undefined) found.add(name.toUpperCase());
        const last = out[out.length - 1];
        const span = decl.nameSpans?.[index];
        const only: VarDeclaration =
          decl.names.length === 1
            ? decl
            : {
                ...decl,
                names: [name],
                ...(span !== undefined ? { nameSpans: [span] } : {}),
              };
        if (last !== undefined && last.enumWithName === type) {
          last.declarations.push(only);
          return;
        }
        out.push({
          ...block,
          declarations: [only],
          ...(type !== undefined
            ? { qualifiedOnly: true, enumWithName: type }
            : {}),
        });
      });
    }
    return out;
  });
  for (const type of ast.types) {
    const value = type.defaultValue;
    const { definition } = type;
    if (
      definition.kind !== "EnumDefinition" ||
      value?.kind !== "VariableExpression" ||
      value.fieldAccess.length > 0
    ) {
      continue;
    }
    const upper = value.name.toUpperCase();
    if (
      found.has(upper) &&
      definition.members.some((m) => m.name.toUpperCase() === upper)
    ) {
      nameEnumValue(value, type.name);
    }
  }
  return found.size > 0;
}

/**
 * Rename the declarations of qualified-only top-level VAR_GLOBAL blocks to
 * their internal `LIST__NAME` names before pre-analysis passes read them.
 * Returns diagnostics for blocks whose list name is not an identifier.
 */
export function renameQualifiedOnlyGlobals(
  ast: CompilationUnit,
  sources?: ReadonlyMap<string, string>,
  libraries: readonly StlibArchive[] = [],
): GlobalListDiagnostic[] {
  const diagnostics: GlobalListDiagnostic[] = [];
  const seen = new Set<string>();
  const used = new Set<string>();
  markOwnNames(ast, libraries);
  for (const block of ast.globalVarBlocks) {
    if (block.blockType !== "VAR_GLOBAL" || block.qualifiedOnly !== true) {
      continue;
    }
    const listName = block.globalListName;
    if (listName === undefined || !isGlobalListName(listName)) {
      diagnostics.push({
        message: `The global variable list '${listName ?? ""}' uses {attribute 'qualified_only'} but its list name is not an identifier; set a valid name with --global-list <file>=<name> or the globalListName option`,
        span: block.sourceSpan,
        featureRefusal: false,
      });
      continue;
    }
    for (const decl of block.declarations) {
      const names: string[] = [];
      decl.names.forEach((varName, index) => {
        if (decl.listRenames?.[varName.toUpperCase()] !== undefined) {
          names.push(varName);
          return;
        }
        const key = `${listName.toUpperCase()}:${varName.toUpperCase()}`;
        seen.add(key);
        const base = listQualifiedName(listName, varName);
        let renamed = base;
        for (let n = 2; used.has(renamed); n++) {
          renamed = `${base}__${n}`;
        }
        used.add(renamed);
        const spelling =
          sourceSpelling(sources, decl.nameSpans?.[index]) ?? varName;
        decl.listRenames = { ...decl.listRenames, [renamed]: spelling };
        names.push(renamed);
      });
      decl.names = names;
    }
  }
  return diagnostics;
}

/**
 * The lists of a unit {@link prepareGlobalLists} already ran on (a test
 * file's sources): a global renamed `LIST__NAME` is NAME of LIST again, and
 * the names two lists declare are ambiguous.
 */
export function recoverGlobalLists(ast: CompilationUnit): GlobalLists {
  const lists = new Map<string, GlobalList>();
  const declaredBy = new Map<string, string[]>();
  const enumValues = new Map<string, string>();
  for (const [block, name] of listBlocks(ast)) {
    const key = name.toUpperCase();
    let list = lists.get(key);
    if (!list) {
      list = {
        name,
        variables: new Map(),
        file: block.sourceSpan.file || undefined,
        ...(block.qualifiedOnly === true ? { qualifiedOnly: true } : {}),
      };
      lists.set(key, list);
    } else if (block.qualifiedOnly === true) {
      list.qualifiedOnly = true;
    }
    for (const decl of block.declarations) {
      for (const varName of decl.names) {
        const upper = varName.toUpperCase();
        // Only a rename gives LIST__NAME; a name declared so stays itself
        const own = decl.listRenames?.[upper]?.toUpperCase() ?? upper;
        list.variables.set(own, varName);
        if (block.enumWithName !== undefined) {
          enumValues.set(own, block.enumWithName);
        }
        if (
          own !== upper &&
          (block.qualifiedOnly !== true || block.enumWithName !== undefined)
        ) {
          declaredBy.set(own, [...(declaredBy.get(own) ?? []), list.name]);
        }
      }
    }
  }
  const ambiguous = new Map(
    [...declaredBy].filter(
      ([own, owners]) => owners.length > 1 || enumValues.has(own),
    ),
  );
  return { lists, ambiguous, enumValues, clashing: new Set() };
}

/** What a name is globally: a FUNCTION a call reaches, an enumeration type, or a value of one. */
export type PastLocal =
  | { kind: "function" }
  | { kind: "enumType" }
  | { kind: "enumValue"; type: string };

/** Name resolution in the POU body being rewritten, supplied by the analyzer. */
export interface GlobalListScope {
  /** True when `name` resolves to anything in the body, a list excepted. */
  resolvesOtherwise(name: string): boolean;
  /**
   * True when an unqualified `name` in the body reaches something other than
   * the global of that name (a local, member, return value or THIS/SUPER).
   */
  hidesGlobal(name: string): boolean;
  /**
   * Make `alias` a second name of the global `name` for the rest of the
   * compile; false when another symbol already has that name.
   */
  defineAlias(name: string, alias: string): boolean;
  /** True when a global variable or constant is declared as `name`. */
  isGlobal(name: string): boolean;
  /** True when `name` is a POU, a type or an enumeration value declared globally. */
  isOtherGlobal(name: string): boolean;
  /** The FUNCTION, enumeration type or enumeration value `name` is globally, reached past a local of its name. */
  pastLocal?(name: string): PastLocal | undefined;
  /** Whether bare `name` is a base's PRIVATE variable here, which a derived block cannot see. */
  inheritsPrivate?(name: string): boolean;
  /** A name for the global `name` of no list, such as a library's, that the block being rewritten can use past that member. */
  aliasPastPrivate?(name: string): string | undefined;
  /** Where no alias can be defined (a test file): why a hidden global is out of reach. */
  hiddenBy?: string;
}

/** Rewrites qualified global list access in statements, reporting what it refuses. */
export class GlobalListResolver {
  /** Accesses, calls and FOR loops left unresolved by an error reported here. */
  readonly refused = new WeakSet<object>();

  constructor(
    private readonly lists: GlobalLists,
    private readonly enabled: boolean,
    private readonly report: (d: GlobalListDiagnostic) => void,
    /** A unit without lists may still write `.x` (feature global_scope_operator) or name a library's global past a PRIVATE member. */
    private readonly always = false,
  ) {}

  private get idle(): boolean {
    return this.lists.lists.size === 0 && !this.always;
  }

  /** Whether bare `name` means a global past a base's PRIVATE member. */
  private pastPrivate(name: string, scope: GlobalListScope): boolean {
    return scope.isGlobal(name) && scope.inheritsPrivate?.(name) === true;
  }

  /** The name the block being rewritten reaches the global `name` by past a base's PRIVATE member. */
  private namePastPrivate(
    name: string,
    span: SourceSpan,
    scope: GlobalListScope,
  ): { list?: string; name: string } | undefined {
    const upper = name.toUpperCase();
    for (const list of this.lists.lists.values()) {
      if (list.variables.get(upper)?.toUpperCase() !== upper) continue;
      const alias = listQualifiedName(list.name, name);
      if (!scope.hidesGlobal(alias) && scope.defineAlias(name, alias)) {
        return { list: list.name, name: alias };
      }
      this.taken(list, name, alias, span);
      return undefined;
    }
    const alias = scope.aliasPastPrivate?.(name);
    if (alias === undefined) {
      this.report({
        message: `The global '${name}' has the name of a PRIVATE member of a base block here; rename one of them`,
        span,
        featureRefusal: false,
      });
      return undefined;
    }
    return { name: alias };
  }

  /** Rewrite every qualified access in `stmts` (recursively) in place. */
  rewriteStatements(stmts: readonly Statement[], scope: GlobalListScope): void {
    if (this.idle) return;
    for (const stmt of stmts) this.rewriteStatement(stmt, scope);
  }

  /**
   * Rewrite every qualified access in the initial values and init argument
   * lists of `blocks` in place, as in a body.
   */
  rewriteDeclarations(
    blocks: readonly VarBlock[],
    scope: GlobalListScope,
  ): void {
    if (this.idle) return;
    for (const block of blocks) {
      for (const decl of block.declarations) {
        if (decl.initialValue) {
          decl.initialValue = this.rewriteExpression(decl.initialValue, scope);
        }
        for (const arg of decl.fbInitArguments ?? []) {
          arg.value = this.rewriteExpression(arg.value, scope);
        }
      }
    }
  }

  /** Rewrite every qualified access in a TYPE's default, in place. */
  rewriteDefault(value: Expression, scope: GlobalListScope): Expression {
    return this.idle ? value : this.rewriteExpression(value, scope);
  }

  /** Where the ambiguous `name` is declared. */
  private places(name: string, owners: readonly string[]): string {
    const type = this.lists.enumValues.get(name.toUpperCase());
    return type === undefined
      ? `declared in lists ${owners.join(" and ")}`
      : `a variable of ${owners.join(" and ")} and a value of ${type}`;
  }

  /** The qualified names the ambiguous `name` can be written as. */
  private choices(name: string, owners: readonly string[]): string[] {
    const type = this.lists.enumValues.get(name.toUpperCase());
    return [...owners, ...(type === undefined ? [] : [type])].map(
      (o) => `${o}.${name}`,
    );
  }

  /**
   * Report a plain use of `name` (a variable, an FB call or a VAR_EXTERNAL)
   * when two or more lists declare it and nothing else in the body does.
   */
  checkUnqualified(
    name: string,
    span: SourceSpan,
    scope: GlobalListScope,
    node?: object,
  ): void {
    const owners = this.lists.ambiguous.get(name.toUpperCase());
    if (!owners || scope.resolvesOtherwise(name)) return;
    // Settled as a value, or the type checker settles it: the variable is another library's
    const v = node as Partial<VariableExpression> | undefined;
    if (v?.defaultEnumType !== undefined || v?.besideGlobal === true) return;
    if (node !== undefined) this.refused.add(node);
    this.report({
      message: `'${name}' is ${this.places(name, owners)}; qualify it as ${this.choices(name, owners).join(" or ")}`,
      span,
      featureRefusal: false,
    });
  }

  /**
   * Report a VAR_EXTERNAL of a name a list declares only qualified or two
   * lists declare. `declaredElsewhere`: a CONFIGURATION or library global has the name.
   */
  checkExternal(
    name: string,
    span: SourceSpan,
    declaredElsewhere = false,
  ): void {
    const upper = name.toUpperCase();
    const owners = this.lists.ambiguous.get(upper);
    const all = [...this.lists.lists.values()];
    // A variable still declared under its own name is the plain global
    const plain =
      declaredElsewhere ||
      all.some((l) => l.variables.get(upper)?.toUpperCase() === upper);
    for (const list of owners || plain ? [] : all) {
      if (list.qualifiedOnly !== true || !list.variables.has(upper)) continue;
      this.report({
        message: `VAR_EXTERNAL '${name}' names a variable of qualified-only global variable list '${list.name}'; access it as ${list.name}.${name} instead`,
        span,
        featureRefusal: false,
      });
      return;
    }
    if (!owners) return;
    this.report({
      message: `VAR_EXTERNAL '${name}' is ambiguous: it is ${this.places(name, owners)}; access it as ${owners.map((o) => `${o}.${name}`).join(" or ")} instead`,
      span,
      featureRefusal: false,
    });
  }

  private rewriteStatement(stmt: Statement, scope: GlobalListScope): void {
    const ex = (e: Expression): Expression => this.rewriteExpression(e, scope);
    switch (stmt.kind) {
      case "AssignmentStatement":
        stmt.target = ex(stmt.target);
        stmt.value = ex(stmt.value);
        break;
      case "RefAssignStatement":
        stmt.target = ex(stmt.target);
        stmt.source = ex(stmt.source);
        break;
      case "FunctionCallStatement": {
        const call = ex(stmt.call);
        if (
          call.kind === "FunctionCallExpression" ||
          call.kind === "MethodCallExpression"
        ) {
          stmt.call = call;
        }
        break;
      }
      case "DeleteStatement":
        stmt.pointer = ex(stmt.pointer);
        break;
      case "ForStatement":
        if (this.pastPrivate(stmt.controlVariable, scope)) {
          const { controlVariable: name, sourceSpan } = stmt;
          const at = this.namePastPrivate(name, sourceSpan, scope);
          if (at !== undefined) stmt.controlVariable = at.name;
        }
        this.checkUnqualified(
          stmt.controlVariable,
          stmt.sourceSpan,
          scope,
          stmt,
        );
        stmt.start = ex(stmt.start);
        stmt.end = ex(stmt.end);
        if (stmt.step) stmt.step = ex(stmt.step);
        this.rewriteStatements(stmt.body, scope);
        break;
      case "IfStatement":
        stmt.condition = ex(stmt.condition);
        this.rewriteStatements(stmt.thenStatements, scope);
        for (const clause of stmt.elsifClauses) {
          clause.condition = ex(clause.condition);
          this.rewriteStatements(clause.statements, scope);
        }
        this.rewriteStatements(stmt.elseStatements, scope);
        break;
      case "WhileStatement":
        stmt.condition = ex(stmt.condition);
        this.rewriteStatements(stmt.body, scope);
        break;
      case "RepeatStatement":
        this.rewriteStatements(stmt.body, scope);
        stmt.condition = ex(stmt.condition);
        break;
      case "CaseStatement":
        stmt.selector = ex(stmt.selector);
        for (const c of stmt.cases) {
          for (const label of c.labels) {
            label.start = ex(label.start);
            if (label.end) label.end = ex(label.end);
          }
          this.rewriteStatements(c.statements, scope);
        }
        this.rewriteStatements(stmt.elseStatements, scope);
        break;
      case "AssertCall":
        stmt.args = stmt.args.map(ex);
        break;
      case "AdvanceTimeStatement":
        stmt.duration = ex(stmt.duration);
        break;
      case "MockFunctionStatement":
        stmt.returnValue = ex(stmt.returnValue);
        break;
      case "MockVerifyCallCountStatement":
        stmt.expectedCount = ex(stmt.expectedCount);
        this.rewriteInstance(stmt, scope);
        break;
      case "MockFBStatement":
      case "MockVerifyCalledStatement":
        this.rewriteInstance(stmt, scope);
        break;
      default:
        break;
    }
  }

  /** Rewrite the instance a mock statement names. */
  private rewriteInstance(
    stmt: { instance: VariableExpression },
    scope: GlobalListScope,
  ): void {
    const instance = this.rewriteExpression(stmt.instance, scope);
    if (instance.kind === "VariableExpression") stmt.instance = instance;
  }

  /** Rewrite the children of `expr`, then `expr` itself; returns its replacement. */
  private rewriteExpression(
    expr: Expression,
    scope: GlobalListScope,
  ): Expression {
    const ex = (e: Expression): Expression => this.rewriteExpression(e, scope);
    switch (expr.kind) {
      case "VariableExpression": {
        // `subscripts` and the chain's subscript steps share index nodes.
        const done = new Map<Expression, Expression>();
        const once = (e: Expression): Expression => {
          const hit = done.get(e);
          if (hit) return hit;
          const out = ex(e);
          done.set(e, out);
          return out;
        };
        expr.subscripts = expr.subscripts.map(once);
        for (const step of expr.accessChain ?? []) {
          if (step.kind === "subscript") step.indices = step.indices.map(once);
        }
        this.rewriteVariable(expr, scope);
        return expr;
      }
      case "FunctionCallExpression":
        for (const arg of expr.arguments) arg.value = ex(arg.value);
        if (expr.instance) {
          expr.instance = ex(expr.instance);
          // `GVL_A.units[0](...)`: the call names the global the path now starts at.
          if (expr.instance.kind === "VariableExpression") {
            expr.functionName = expr.instance.name;
          }
        }
        this.rewriteCallee(expr, scope);
        return expr;
      case "MethodCallExpression":
        for (const arg of expr.arguments) arg.value = ex(arg.value);
        expr.object = ex(expr.object);
        return this.foldMethodCall(expr);
      case "CallResultAccessExpression": {
        const call = ex(expr.call);
        if (
          call.kind === "FunctionCallExpression" ||
          call.kind === "MethodCallExpression"
        ) {
          expr.call = call;
        }
        for (const step of expr.accessChain) {
          if (step.kind === "subscript") step.indices = step.indices.map(ex);
        }
        return expr;
      }
      case "BinaryExpression": {
        const chain = leftChain(expr);
        chain[0]!.left = ex(chain[0]!.left);
        for (const e of chain) e.right = ex(e.right);
        return expr;
      }
      case "UnaryExpression":
        expr.operand = ex(expr.operand);
        return expr;
      case "ParenthesizedExpression":
        expr.expression = ex(expr.expression);
        return expr;
      case "RefExpression":
      case "DrefExpression":
        expr.operand = ex(expr.operand);
        return expr;
      case "ArrayLiteralExpression":
        expr.elements = expr.elements.map(ex);
        return expr;
      case "NewExpression":
        if (expr.arraySize) expr.arraySize = ex(expr.arraySize);
        for (const arg of expr.init?.fbInitArguments ?? []) {
          arg.value = ex(arg.value);
        }
        return expr;
      case "StructInitializerExpression":
        for (const el of expr.elements) el.value = ex(el.value);
        return expr;
      default:
        return expr;
    }
  }

  /**
   * The list `head` names in this body, or undefined when it names none or
   * resolves to something else.
   */
  private listFor(
    head: string,
    scope: GlobalListScope,
  ): GlobalList | undefined {
    const list = this.lists.lists.get(head.toUpperCase());
    if (!list || scope.resolvesOtherwise(head)) return undefined;
    return list;
  }

  /**
   * Resolve `list.member`: the name the access is rewritten to, or undefined
   * when it is refused. With the feature off the refusal is reported and the
   * plain name returned, so the passes after (which it does not gate) see the
   * unqualified form.
   */
  private target(
    list: GlobalList,
    member: string,
    span: SourceSpan,
    scope: GlobalListScope,
    /** No access as written: it needs no feature. */
    implied = false,
  ): string | undefined {
    if (!this.enabled && !implied) {
      this.report({
        access: `${list.name}.${member}`,
        span,
        featureRefusal: true,
      });
      return list.variables.get(member.toUpperCase()) ?? member;
    }
    const declared = list.variables.get(member.toUpperCase());
    if (declared === undefined) {
      this.report({
        message: `'${member}' is not a variable of global variable list '${list.name}'`,
        span,
        featureRefusal: false,
      });
      return undefined;
    }
    let name = declared;
    if (declared.toUpperCase() === member.toUpperCase()) {
      if (!scope.hidesGlobal(declared)) return declared;
      name = listQualifiedName(list.name, declared);
    }
    // A local, or another global, already named like the internal name.
    if (scope.hidesGlobal(name)) return this.taken(list, member, name, span);
    if (name !== declared && !scope.defineAlias(declared, name)) {
      if (scope.hiddenBy !== undefined) {
        this.report({
          message: `'${list.name}.${member.toUpperCase()}' is hidden by ${scope.hiddenBy} named ${member.toUpperCase()}; rename it`,
          span,
          featureRefusal: false,
        });
        return undefined;
      }
      return this.taken(list, member, name, span);
    }
    return name;
  }

  /** Report that the internal name of `list.member` is declared by the program. */
  private taken(
    list: GlobalList,
    member: string,
    name: string,
    span: SourceSpan,
  ): undefined {
    this.report({
      message: `'${list.name}.${member}' is reached through the name '${name}', which this program also declares; rename that declaration`,
      span,
      featureRefusal: false,
    });
    return undefined;
  }

  /** The variable a list's own declarations name bare, under its internal name (markOwnNames). */
  private ownVariable(
    ownList: string | undefined,
    name: string,
  ): { list: string; name: string } | undefined {
    if (ownList === undefined) return undefined;
    const list = this.lists.lists.get(ownList.toUpperCase());
    const declared = list?.variables.get(name.toUpperCase());
    return list === undefined || declared === undefined
      ? undefined
      : { list: list.name, name: declared };
  }

  /**
   * What `.head` or `.head.member` names, past anything local: the name it is
   * rewritten to, and whether that takes the member too. Undefined, with an
   * error, when it is no global variable.
   */
  private dotTarget(
    head: string,
    member: string | undefined,
    span: SourceSpan,
    scope: GlobalListScope,
    call: boolean,
    /** `head` is a list, not another global of the name. */
    namesList = false,
  ):
    | {
        list?: string;
        name: string;
        tookMember: boolean;
        literal?: { kind: "enumType" } | { kind: "enumValue"; type: string };
      }
    | undefined {
    const upper = head.toUpperCase();
    const refuse = (message: string): undefined => {
      this.report({ message, span, featureRefusal: false });
      return undefined;
    };
    if (!namesList && scope.isGlobal(upper)) {
      if (!scope.hidesGlobal(upper)) return { name: head, tookMember: false };
      for (const list of this.lists.lists.values()) {
        if (list.variables.get(upper)?.toUpperCase() !== upper) continue;
        const name = this.target(list, head, span, scope, true);
        return name === undefined
          ? undefined
          : { list: list.name, name, tookMember: false };
      }
      return refuse(
        `'.${head}' names a global variable a local '${head}' hides; rename the local one`,
      );
    }
    const list = this.lists.lists.get(upper);
    if (list !== undefined && member !== undefined) {
      const name = this.target(list, member, span, scope);
      return name === undefined
        ? undefined
        : { list: list.name, name, tookMember: true };
    }
    if (this.lists.enumValues.has(upper)) {
      const owners = this.lists.ambiguous.get(upper) ?? [];
      return refuse(
        `'${head}' is ${this.places(head, owners)}; qualify it as ${this.choices(head, owners).join(" or ")}`,
      );
    }
    if (scope.isOtherGlobal(upper)) {
      if (!scope.hidesGlobal(upper)) return { name: head, tookMember: false };
      const past = scope.pastLocal?.(upper);
      if (past?.kind === "function" && call && member === undefined) {
        return { name: head, tookMember: false };
      }
      if (
        !call &&
        (past?.kind === "enumValue" ||
          (past?.kind === "enumType" && member !== undefined))
      ) {
        return { name: head, tookMember: false, literal: past };
      }
      return refuse(
        `'.${head}' names a POU, a type or an enumeration value that a local '${head}' hides; a leading dot reaches past a local name for global variables only, so rename the local one`,
      );
    }
    const owners = this.lists.ambiguous.get(upper);
    if (owners !== undefined) {
      return refuse(
        `'${head}' is ${this.places(head, owners)}; qualify it as ${this.choices(
          head,
          owners,
        )
          .map((c) => `.${c}`)
          .join(" or ")}`,
      );
    }
    return refuse(
      `'.${head}' names nothing global: a leading dot takes a global variable, a global variable list, a POU, a type or an enumeration value`,
    );
  }

  /** `LIST.var...` becomes `<name>...`, exactly as the parser builds `var...`. */
  private rewriteVariable(
    expr: VariableExpression,
    scope: GlobalListScope,
  ): void {
    if (expr.globalList !== undefined) return;
    const own = this.ownVariable(expr.ownList, expr.name);
    if (own !== undefined) {
      expr.globalList = own.list;
      expr.name = own.name;
      return;
    }
    const chain = expr.accessChain;
    const first = chain ? chain[0] : undefined;
    const member = chain
      ? first?.kind === "field"
        ? first.name
        : undefined
      : expr.fieldAccess[0];
    let name: string | undefined;
    if (expr.globalDot === undefined && this.pastPrivate(expr.name, scope)) {
      const at = this.namePastPrivate(expr.name, expr.sourceSpan, scope);
      if (at === undefined) {
        this.refused.add(expr);
        return;
      }
      expr.globalDot = expr.sourceSpan;
      expr.name = at.name;
      if (at.list !== undefined) expr.globalList = at.list;
      return;
    }
    if (expr.globalDot !== undefined) {
      const at = this.dotTarget(
        expr.name,
        member,
        expr.sourceSpan,
        scope,
        false,
        expr.namesList === true,
      );
      if (at === undefined) {
        this.refused.add(expr);
        return;
      }
      if (at.list !== undefined) expr.globalList = at.list;
      if (at.literal !== undefined) {
        // `.A1` and `.E_A.A1` past a local of the name: the typed value `E_A#A1`
        expr.typedLiteral = true;
        if (at.literal.kind === "enumValue") {
          expr.name = at.literal.type;
          expr.fieldAccess = [at.name, ...expr.fieldAccess];
          expr.accessChain = [
            { kind: "field", name: at.name },
            ...(chain ?? []),
          ];
        }
        return;
      }
      expr.name = at.name;
      if (!at.tookMember) return;
    } else {
      const list =
        member === undefined ? undefined : this.listFor(expr.name, scope);
      if (member === undefined || !list) {
        if (expr.enumValueOfTarget === true || expr.typedLiteral === true) {
          return;
        }
        this.checkUnqualified(expr.name, expr.sourceSpan, scope, expr);
        return;
      }
      name = this.target(
        list,
        member,
        expr.sourceSpan,
        scope,
        expr.listForNamespace === true,
      );
      if (name === undefined) {
        this.refused.add(expr);
        return;
      }
      expr.globalList = list.name;
      expr.name = name;
    }
    expr.fieldAccess = expr.fieldAccess.slice(1);
    if (chain) {
      if (chain.length > 1) expr.accessChain = chain.slice(1);
      else delete expr.accessChain;
    }
  }

  /** `LIST.fb(...)` / `LIST.s.fb(...)`: replace the list segment and member of the callee. */
  private rewriteCallee(
    expr: FunctionCallExpression,
    scope: GlobalListScope,
  ): void {
    if (expr.globalList !== undefined) return;
    const parts = expr.functionName.split(".");
    const head = parts[0] ?? "";
    const own = this.ownVariable(expr.ownList, head);
    if (own !== undefined) {
      expr.globalList = own.list;
      expr.functionName = [own.name, ...parts.slice(1)].join(".");
      return;
    }
    const member = parts[1];
    if (
      expr.globalDot === undefined &&
      expr.instance === undefined &&
      this.pastPrivate(head, scope)
    ) {
      const at = this.namePastPrivate(head, expr.sourceSpan, scope);
      if (at === undefined) {
        this.refused.add(expr);
        return;
      }
      expr.globalDot = expr.sourceSpan;
      expr.functionName = [at.name, ...parts.slice(1)].join(".");
      if (at.list !== undefined) expr.globalList = at.list;
      return;
    }
    if (expr.globalDot !== undefined) {
      if (expr.instance !== undefined) return;
      const at = this.dotTarget(
        head,
        member,
        expr.sourceSpan,
        scope,
        true,
        expr.namesList === true,
      );
      if (at === undefined) {
        this.refused.add(expr);
        return;
      }
      if (at.list !== undefined) expr.globalList = at.list;
      expr.functionName = [at.name, ...parts.slice(at.tookMember ? 2 : 1)].join(
        ".",
      );
      return;
    }
    const list = member === undefined ? undefined : this.listFor(head, scope);
    if (member === undefined || !list) {
      this.checkUnqualified(head, expr.sourceSpan, scope, expr);
      return;
    }
    const name = this.target(
      list,
      member,
      expr.sourceSpan,
      scope,
      expr.listForNamespace === true,
    );
    if (name === undefined) {
      this.refused.add(expr);
      return;
    }
    expr.globalList = list.name;
    expr.functionName = [name, ...parts.slice(2)].join(".");
  }

  /**
   * `LIST.fb.M()` parses as a method call on `LIST.fb`; once rewritten its
   * object is a bare name, which the parser writes as the call `fb.M()`.
   */
  private foldMethodCall(expr: MethodCallExpression): Expression {
    const obj = expr.object;
    if (
      obj.kind !== "VariableExpression" ||
      obj.globalList === undefined ||
      obj.accessChain !== undefined ||
      obj.fieldAccess.length > 0 ||
      obj.subscripts.length > 0 ||
      obj.isDereference
    ) {
      return expr;
    }
    const call: FunctionCallExpression = {
      kind: "FunctionCallExpression",
      functionName: `${obj.name}.${expr.methodName}`,
      arguments: expr.arguments,
      sourceSpan: expr.sourceSpan,
      globalList: obj.globalList,
    };
    return call;
  }
}
