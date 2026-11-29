// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The C++ names of user POUs and types named like a runtime function.
 *
 * A FUNCTION_BLOCK, INTERFACE or TYPE named like a function the runtime
 * declares at namespace scope (`SUB`, `MID`, `LIMIT`) is hidden by that
 * function in C++, so `SUB inst;` does not name a type. A FUNCTION of such a
 * name overloads the runtime one, and the runtime template can win the call.
 * Each of them is emitted as `NAME_`, the rule {@link globalCppName} applies
 * to globals.
 *
 * The renaming is applied to the analysed AST, right before code generation:
 * diagnostics and the analysis results keep the ST name. Variable names are
 * never touched, so the debug table and the REPL show the names as written.
 *
 * A library declaration its archive records with a `cppName` was emitted the
 * same way, and references to it are renamed too. A call of a standard
 * function's name is renamed only when it resolved to the library FUNCTION.
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionCallExpression,
  IECType,
  StructDefinition,
  TestFile,
  TypeReference,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import type { SymbolTables } from "../semantic/symbol-table.js";
import { StdFunctionRegistry } from "../semantic/std-function-registry.js";
import type { StlibArchive } from "../library/library-manifest.js";
import type {
  ProjectModel,
  ProjectVarDeclaration,
  VarExternalDeclaration,
} from "../project-model.js";
import { RUNTIME_NAMESPACE_NAMES } from "./global-naming.js";

/** The C++ name of a renamed POU or type. */
function renamed(name: string): string {
  return `${name}_`;
}

/** Synthesised type names that embed an element type: inline and open arrays. */
const EMBEDDED_TYPE_NAME = /^(__INLINE_ARRAY_|__VLA_\d+D_)(.+)$/i;

/** The library declarations emitted under a C++ name of their own (manifest `cppName`). */
export interface LibraryCppNames {
  /** Upper-cased FUNCTION_BLOCK, INTERFACE and TYPE names. */
  types: ReadonlySet<string>;
  /** The enumeration types among {@link types}. */
  enums: ReadonlySet<string>;
  /** Upper-cased FUNCTION name → upper-cased name of the library declaring it. */
  functions: ReadonlyMap<string, string>;
}

/** The declarations of `archives` whose manifest entry records a `cppName`. */
export function libraryCppNames(
  archives: readonly StlibArchive[],
): LibraryCppNames {
  const types = new Set<string>();
  const enums = new Set<string>();
  const functions = new Map<string, string>();
  for (const archive of archives) {
    const m = archive.manifest;
    for (const fn of m.functions) {
      const upper = fn.name.toUpperCase();
      if (fn.cppName !== undefined && !functions.has(upper)) {
        functions.set(upper, m.name.toUpperCase());
      }
    }
    for (const entry of [
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
    ]) {
      if (entry.cppName !== undefined) types.add(entry.name.toUpperCase());
    }
    for (const t of m.types) {
      if (t.cppName !== undefined && t.kind === "enum") {
        enums.add(t.name.toUpperCase());
      }
    }
  }
  return { types, enums, functions };
}

/** Manifest keys whose string value names a type. */
const MANIFEST_TYPE_KEYS: ReadonlySet<string> = new Set([
  "type",
  "returnType",
  "baseType",
  "elementTypeName",
  "extends",
  "pointerTarget",
  "refTarget",
]);

/**
 * `archives` as code generation reads them: each declaration with a `cppName`
 * under that name, and every type its entries name under its C++ name. With
 * no such declaration the archives are returned as they are.
 */
export function archivesWithCppNames(
  archives: readonly StlibArchive[],
  names: LibraryCppNames,
): StlibArchive[] {
  if (names.types.size === 0 && names.functions.size === 0) {
    return [...archives];
  }
  const renamer = new PouRenamer(
    names.types,
    new Set(),
    names.enums,
    new Map(),
  );
  const mapTypes = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(mapTypes);
    if (value === null || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      out[key] =
        typeof v === "string" && MANIFEST_TYPE_KEYS.has(key)
          ? renamer.typeName(v)
          : mapTypes(v);
    }
    return out;
  };
  const entry = <T extends { name: string; cppName?: string }>(e: T): T => {
    const mapped = mapTypes(e) as T;
    if (e.cppName !== undefined) mapped.name = e.cppName;
    return mapped;
  };
  return archives.map((archive) => {
    const m = archive.manifest;
    return {
      ...archive,
      manifest: {
        ...m,
        functions: m.functions.map(entry),
        functionBlocks: m.functionBlocks.map(entry),
        types: m.types.map(entry),
        ...(m.globals !== undefined
          ? { globals: m.globals.map((g) => mapTypes(g) as typeof g) }
          : {}),
        ...(m.interfaces !== undefined
          ? { interfaces: m.interfaces.map(entry) }
          : {}),
      },
    };
  });
}

const NO_LIBRARY_NAMES: LibraryCppNames = {
  types: new Set(),
  enums: new Set(),
  functions: new Map(),
};

/** The renamed declarations of one compilation unit and how to rewrite references to them. */
class PouRenamer {
  private readonly renamedTypes = new WeakSet<IECType>();
  private readonly std = new StdFunctionRegistry();

  constructor(
    /** Upper-cased FUNCTION_BLOCK, INTERFACE and TYPE names to rename. */
    readonly types: ReadonlySet<string>,
    /** Upper-cased FUNCTION names to rename. */
    readonly functions: ReadonlySet<string>,
    /** The enumeration types among {@link types}. */
    private readonly enumTypes: ReadonlySet<string>,
    /** Library FUNCTIONs emitted as NAME_, by upper-cased name → library. */
    private readonly libraryFunctions: ReadonlyMap<string, string>,
  ) {}

  /** True when `call` calls a library FUNCTION emitted as NAME_. */
  private callsRenamedLibraryFunction(call: FunctionCallExpression): boolean {
    const upper = call.functionName.toUpperCase();
    const library = this.libraryFunctions.get(upper);
    if (library === undefined) return false;
    // A call of a standard function's name keeps it unless it resolved to the library's.
    return call.libraryFunction !== undefined
      ? call.libraryFunction.toUpperCase() === library
      : this.std.lookup(upper) === undefined;
  }

  /** `name`, or its C++ name when it names a renamed type. */
  typeName(name: string): string {
    if (this.types.has(name.toUpperCase())) return renamed(name);
    const m = EMBEDDED_TYPE_NAME.exec(name);
    return m !== null && this.types.has(m[2]!.toUpperCase())
      ? `${m[1]}${renamed(m[2]!)}`
      : name;
  }

  /**
   * Rewrite every reference under `node`. `ownFunction` is the upper-cased
   * name of the FUNCTION whose body this is: its result variable.
   */
  visit(node: ASTNode, ownFunction?: string): void {
    walkAST(node, (n) => {
      this.renameType((n as ASTNode & { resolvedType?: IECType }).resolvedType);
      switch (n.kind) {
        case "TypeReference":
          this.renameTypeRef(n as TypeReference);
          break;
        case "StructDefinition":
          // Fields inherited through EXTENDS are not walked: rename them here.
          for (const field of (n as StructDefinition).fields) {
            this.renameTypeRef(field.type);
          }
          break;
        case "FunctionCallExpression":
        case "MockFunctionStatement": {
          const call = n as FunctionCallExpression;
          if (
            this.functions.has(call.functionName.toUpperCase()) ||
            this.callsRenamedLibraryFunction(call)
          ) {
            call.functionName = renamed(call.functionName);
          }
          break;
        }
        case "VariableExpression": {
          const v = n as VariableExpression;
          if (v.enumType !== undefined) v.enumType = this.typeName(v.enumType);
          // `E#A` and `E.A` name an enumeration type.
          const upper = v.name.toUpperCase();
          if (
            (this.enumTypes.has(upper) &&
              (v.typedLiteral === true || v.fieldAccess.length > 0)) ||
            (upper === ownFunction && this.functions.has(upper))
          ) {
            v.name = renamed(v.name);
          }
          break;
        }
        case "LiteralExpression": {
          const lit = n as ASTNode & { typePrefix?: string };
          if (lit.typePrefix !== undefined) {
            lit.typePrefix = this.typeName(lit.typePrefix);
          }
          break;
        }
        case "AssertCall": {
          const args = (n as ASTNode & { args: ASTNode[] }).args;
          for (const arg of args) this.visit(arg, ownFunction);
          break;
        }
      }
    });
  }

  private renameTypeRef(tr: TypeReference): void {
    tr.name = this.typeName(tr.name);
    if (tr.elementTypeName !== undefined) {
      tr.elementTypeName = this.typeName(tr.elementTypeName);
    }
  }

  /** Rename an analysed type, shared or not, once. */
  private renameType(t: IECType | undefined): void {
    if (t === undefined || this.renamedTypes.has(t)) return;
    this.renamedTypes.add(t);
    const named = t as IECType & { name?: unknown };
    if (typeof named.name === "string") {
      (named as { name: string }).name = this.typeName(named.name);
    }
    if (t.typeKind === "array") {
      this.renameType((t as IECType & { elementType: IECType }).elementType);
    } else if (t.typeKind === "reference") {
      this.renameType(
        (t as IECType & { referencedType: IECType }).referencedType,
      );
    } else if (t.typeKind === "struct") {
      const fields = (t as IECType & { fields: Map<string, IECType> }).fields;
      for (const f of fields.values()) this.renameType(f);
    }
  }
}

/** The renaming applied to each compilation unit, for code generated beside it. */
const renamersByUnit = new WeakMap<CompilationUnit, PouRenamer>();

/**
 * Rename, in place, every user FUNCTION, FUNCTION_BLOCK, INTERFACE and TYPE
 * whose name the runtime declares at namespace scope, with all references to
 * it, and register each new name in the global scope beside the old one.
 * References to the `library` declarations are renamed the same way; with
 * `keepOwnNames` the unit's own declarations are not. Returns the upper-cased
 * new name → declared name, empty when nothing collides.
 */
export function renameRuntimeCollidingPous(
  ast: CompilationUnit,
  symbolTables: SymbolTables | undefined,
  projectModel?: ProjectModel,
  library: LibraryCppNames = NO_LIBRARY_NAMES,
  keepOwnNames = false,
): Map<string, string> {
  const collides = (name: string): boolean =>
    !keepOwnNames && RUNTIME_NAMESPACE_NAMES.has(name.toUpperCase());
  const typeDecls = [...ast.functionBlocks, ...ast.interfaces, ...ast.types];
  const ownTypes = new Set(
    typeDecls.filter((d) => collides(d.name)).map((d) => d.name.toUpperCase()),
  );
  const functions = new Set(
    ast.functions
      .filter((f) => collides(f.name))
      .map((f) => f.name.toUpperCase()),
  );
  const display = new Map<string, string>();
  if (
    ownTypes.size === 0 &&
    functions.size === 0 &&
    library.types.size === 0 &&
    library.functions.size === 0
  ) {
    return display;
  }
  const types = new Set([...ownTypes, ...library.types]);
  const enumTypes = new Set([
    ...ast.types
      .filter(
        (t) =>
          t.definition.kind === "EnumDefinition" &&
          ownTypes.has(t.name.toUpperCase()),
      )
      .map((t) => t.name.toUpperCase()),
    ...library.enums,
  ]);
  const renamer = new PouRenamer(
    types,
    functions,
    enumTypes,
    library.functions,
  );
  renamersByUnit.set(ast, renamer);

  // Symbols stay reachable under the declared name, and gain the new one.
  if (symbolTables) {
    for (const upper of [...types, ...functions]) {
      const sym = symbolTables.globalScope.lookupLocal(upper);
      if (sym) {
        symbolTables.globalScope.defineOrReplace({
          ...sym,
          name: renamed(sym.name),
        });
      }
    }
    // A library FUNCTION's own symbol, not the standard function a call may keep
    for (const [upper, lib] of library.functions) {
      const sym = symbolTables
        .libraryFunctionsNamed(upper)
        .find((fn) => fn.libraryName?.toUpperCase() === lib);
      if (sym) {
        const copy = { ...sym, name: renamed(sym.name) };
        symbolTables.addLibraryFunction(copy);
        if (symbolTables.globalScope.lookupLocal(copy.name) === undefined) {
          symbolTables.globalScope.defineOrReplace(copy);
        }
      }
    }
  }
  if (projectModel) renameInProjectModel(projectModel, renamer);

  for (const fb of ast.functionBlocks) {
    if (fb.extends !== undefined) fb.extends = renamer.typeName(fb.extends);
    if (fb.implements) {
      fb.implements = fb.implements.map((n) => renamer.typeName(n));
    }
  }
  for (const itf of ast.interfaces) {
    if (itf.extends) itf.extends = itf.extends.map((n) => renamer.typeName(n));
  }
  for (const action of ast.actions) {
    if (action.owner !== undefined) {
      action.owner = renamer.typeName(action.owner);
    }
  }
  // Bodies before declarations, so a function's result variable is matched.
  for (const fn of ast.functions) renamer.visit(fn, fn.name.toUpperCase());
  for (const list of [
    ast.programs,
    ast.functionBlocks,
    ast.interfaces,
    ast.types,
    ast.configurations,
    ast.globalVarBlocks,
    ast.actions,
  ] as ASTNode[][]) {
    for (const node of list) renamer.visit(node);
  }

  for (const d of [...typeDecls, ...ast.functions]) {
    const upper = d.name.toUpperCase();
    if (types.has(upper) || functions.has(upper)) {
      display.set(renamed(d.name).toUpperCase(), d.name);
      d.name = renamed(d.name);
    }
  }
  for (const upper of [...library.types, ...library.functions.keys()]) {
    if (!display.has(renamed(upper))) display.set(renamed(upper), upper);
  }
  return display;
}

/**
 * Apply the renaming {@link renameRuntimeCollidingPous} made to `ast` to test
 * files compiled against it. A no-op when nothing was renamed.
 */
export function renamePouReferencesInTests(
  ast: CompilationUnit,
  testFiles: readonly TestFile[],
): void {
  const renamer = renamersByUnit.get(ast);
  if (!renamer) return;
  for (const tf of testFiles) {
    const nodes: ASTNode[] = [
      ...(tf.inlineTypes ?? []),
      ...(tf.setup?.varBlocks ?? []),
      ...(tf.setup?.body ?? []),
      ...(tf.teardown?.body ?? []),
      ...tf.testCases.flatMap((tc) => [...tc.varBlocks, ...tc.body]),
    ];
    for (const node of nodes) renamer.visit(node);
  }
}

/** The type names a project model records, renamed; renamed POUs are keyed under both names. */
function renameInProjectModel(model: ProjectModel, renamer: PouRenamer): void {
  const vars = (
    list: readonly (ProjectVarDeclaration | VarExternalDeclaration)[],
  ): void => {
    for (const v of list) {
      v.typeName = renamer.typeName(v.typeName);
      if (v.elementTypeName !== undefined) {
        v.elementTypeName = renamer.typeName(v.elementTypeName);
      }
    }
  };
  for (const c of model.configurations) vars(c.globalVars);
  for (const p of model.programs.values()) {
    vars(p.varDeclarations);
    vars(p.varExternal);
  }
  for (const fb of [...model.functionBlocks.values()]) {
    vars([...fb.inputs, ...fb.outputs, ...fb.inouts, ...fb.locals]);
    vars(fb.varExternal);
    const name = renamer.typeName(fb.name);
    if (name !== fb.name) {
      fb.name = name;
      model.functionBlocks.set(name.toUpperCase(), fb);
    }
  }
  for (const fn of [...model.functions.values()]) {
    vars(fn.parameters);
    fn.returnType = renamer.typeName(fn.returnType);
    if (renamer.functions.has(fn.name.toUpperCase())) {
      fn.name = renamed(fn.name);
      model.functions.set(fn.name.toUpperCase(), fn);
    }
  }
}
