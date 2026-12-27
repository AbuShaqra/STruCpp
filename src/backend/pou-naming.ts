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
 * A library declaration its archive records with a `cppName` was emitted
 * under it, and references to it are renamed too. A call of a standard
 * function's name is renamed only when it resolved to the library FUNCTION.
 * A user declaration whose C++ name a library declaration of another name, or
 * a library global, already has takes one with more trailing underscores.
 */

import { ELEMENTARY_TYPES } from "../semantic/type-utils.js";
import { declarationsRenamed } from "../frontend/declaration-index.js";
import { isElementaryType } from "../semantic/type-registry.js";
import type {
  VarBlock,
  ASTNode,
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  MockFunctionStatement,
  IECType,
  ProgramDeclaration,
  StructDefinition,
  TestFile,
  TypeReference,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import type {
  FunctionBlockSymbol,
  SymbolTables,
} from "../semantic/symbol-table.js";
import { StdFunctionRegistry } from "../semantic/std-function-registry.js";
import type { StlibArchive } from "../library/library-manifest.js";
import { STD_FUNCTIONS_LIBRARY } from "../library/library-manifest.js";
import type {
  ProjectModel,
  ProjectVarDeclaration,
  VarExternalDeclaration,
} from "../project-model.js";
import {
  RUNTIME_NAMESPACE_NAMES,
  wrapperNameIsTaken,
} from "./global-naming.js";

/** The C++ name of a user POU or type named like a runtime function. */
function renamed(name: string): string {
  return `${name}_`;
}

/**
 * The C++ name a library compile gives its own declaration `name` that cannot
 * keep it: `NAME__L`, or with more trailing underscores while one of `taken`
 * (upper-cased) already has it.
 */
export function libraryCppName(
  name: string,
  taken: ReadonlySet<string>,
): string {
  let cpp = `${name}__L`;
  while (taken.has(cpp.toUpperCase())) cpp += "_";
  return cpp;
}

/** Synthesised type names that embed an element type: inline and open arrays. */
const EMBEDDED_TYPE_NAME = /^(__INLINE_ARRAY_|__VLA_\d+D_)(.+)$/i;

/** The library declarations emitted under a C++ name of their own (manifest `cppName`). */
export interface LibraryCppNames {
  /** Upper-cased FUNCTION_BLOCK, INTERFACE and TYPE name → C++ name. */
  types: ReadonlyMap<string, string>;
  /** The enumeration types among {@link types}, with their upper-cased values; none for an older archive's. */
  enums: ReadonlyMap<string, ReadonlySet<string>>;
  /** Upper-cased FUNCTION name → the upper-cased library declaring it and its C++ name. */
  functions: ReadonlyMap<string, LibraryFunctionCppName>;
}

/** A library FUNCTION emitted under a C++ name of its own. */
export interface LibraryFunctionCppName {
  library: string;
  cppName: string;
}

/** The declarations of `archives` whose manifest entry records a `cppName`. */
export function libraryCppNames(
  archives: readonly StlibArchive[],
): LibraryCppNames {
  const types = new Map<string, string>();
  const enums = new Map<string, ReadonlySet<string>>();
  const functions = new Map<string, LibraryFunctionCppName>();
  const seenTypes = new Set<string>();
  const seenFunctions = new Set<string>();
  for (const archive of archives) {
    const m = archive.manifest;
    for (const fn of m.functions) {
      const upper = fn.name.toUpperCase();
      // The standard functions stand beside a library's (library-overload.ts)
      if (seenFunctions.has(upper) || m.name === STD_FUNCTIONS_LIBRARY) {
        continue;
      }
      seenFunctions.add(upper);
      if (fn.cppName !== undefined) {
        functions.set(upper, {
          library: m.name.toUpperCase(),
          cppName: fn.cppName,
        });
      }
    }
    for (const entry of [
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
    ]) {
      const upper = entry.name.toUpperCase();
      if (seenTypes.has(upper)) continue;
      seenTypes.add(upper);
      if (entry.cppName !== undefined) types.set(upper, entry.cppName);
    }
    for (const t of m.types) {
      const upper = t.name.toUpperCase();
      if (t.cppName !== undefined && t.kind === "enum" && !enums.has(upper)) {
        enums.set(
          upper,
          new Set((t.members ?? []).map((v) => v.name.toUpperCase())),
        );
      }
    }
  }
  return { types, enums, functions };
}

/**
 * The C++ name of every declaration of `archives` at namespace scope, upper-cased,
 * with its upper-cased declared name: FUNCTIONs, FUNCTION_BLOCKs, INTERFACEs,
 * TYPEs and globals. The first archive's wins.
 */
export function libraryDeclaredCppNames(
  archives: readonly StlibArchive[],
): Map<string, string> {
  const names = new Map<string, string>();
  const add = (name: string, cppName: string): void => {
    const upper = cppName.toUpperCase();
    if (!names.has(upper)) names.set(upper, name.toUpperCase());
  };
  for (const archive of archives) {
    const m = archive.manifest;
    for (const e of [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
    ]) {
      add(e.name, e.cppName ?? e.name);
    }
    for (const g of m.globals ?? []) {
      add(
        g.name,
        g.cppName ??
          (RUNTIME_NAMESPACE_NAMES.has(g.name.toUpperCase())
            ? `${g.name}_`
            : g.name),
      );
    }
  }
  return names;
}

/**
 * The library globals whose recorded C++ name is not the one
 * `globalCppName` would give (`Sqrt` as `Sqrt__` beside a global `Sqrt_`),
 * by upper-cased name.
 */
export function libraryGlobalCppNames(
  archives: readonly Pick<StlibArchive, "manifest">[],
): Map<string, string> {
  const names = new Map<string, string>();
  const declared = new Set<string>();
  for (const archive of archives) {
    for (const g of archive.manifest.globals ?? []) {
      const upper = g.name.toUpperCase();
      // The first library's, as the name resolves
      if (declared.has(upper)) continue;
      declared.add(upper);
      const rule = RUNTIME_NAMESPACE_NAMES.has(upper) ? `${g.name}_` : g.name;
      if (
        g.cppName !== undefined &&
        g.cppName.toUpperCase() !== rule.toUpperCase()
      ) {
        names.set(upper, g.cppName);
      }
    }
  }
  return names;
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
  "referenceTarget",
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
  // A later library's `cppName` is in no list of names: the bare name is the first's
  const renamed = archives.some(({ manifest: m }) =>
    [
      ...m.functions,
      ...m.functionBlocks,
      ...m.types,
      ...(m.interfaces ?? []),
    ].some((e) => e.cppName !== undefined),
  );
  if (!renamed) return [...archives];
  const renamer = new PouRenamer(
    names.types,
    new Map(),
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
        types: m.types.map((t) => {
          const mapped = entry(t);
          return mapped.name === t.name
            ? mapped
            : { ...mapped, declaredName: t.declaredName ?? t.name };
        }),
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

/** The renamed declarations of one compilation unit and how to rewrite references to them. */
class PouRenamer {
  private readonly renamedTypes = new WeakSet<IECType>();
  private readonly std = new StdFunctionRegistry();

  constructor(
    /** Upper-cased FUNCTION_BLOCK, INTERFACE and TYPE name → C++ name. */
    readonly types: ReadonlyMap<string, string>,
    /** Upper-cased FUNCTION name → C++ name. */
    readonly functions: ReadonlyMap<string, string>,
    /** The enumeration types among {@link types}, with their values. */
    private readonly enumTypes: ReadonlyMap<string, ReadonlySet<string>>,
    /** Library FUNCTIONs emitted under a C++ name of their own, by upper-cased name. */
    private readonly libraryFunctions: ReadonlyMap<
      string,
      LibraryFunctionCppName
    >,
    /** Upper-cased names of the unit's own FUNCTIONs: a bare call is one of theirs. */
    private readonly ownFunctions: ReadonlySet<string> = new Set(),
  ) {}

  /** The C++ name of the library FUNCTION `call` calls, when it has one of its own. */
  private renamedLibraryFunction(
    call: FunctionCallExpression,
  ): string | undefined {
    const upper = call.functionName.toUpperCase();
    const fn = this.libraryFunctions.get(upper);
    if (fn === undefined) return undefined;
    // A call of a standard function's name keeps it unless it resolved to the library's.
    const ours =
      call.libraryFunction !== undefined
        ? call.libraryFunction.toUpperCase() === fn.library
        : !this.ownFunctions.has(upper) && this.std.lookup(upper) === undefined;
    return ours ? fn.cppName : undefined;
  }

  /** `name`, or its C++ name when it names a renamed type. */
  typeName(name: string): string {
    const cpp = this.types.get(name.toUpperCase());
    if (cpp !== undefined) return cpp;
    const m = EMBEDDED_TYPE_NAME.exec(name);
    const element =
      m !== null ? this.types.get(m[2]!.toUpperCase()) : undefined;
    return element !== undefined ? `${m![1]}${element}` : name;
  }

  /** Whether `E#A` or `E.A` is a value of enumeration `upper`, not a member of a variable of its name. */
  private namesEnumValue(v: VariableExpression, upper: string): boolean {
    if (v.typedLiteral === true) return true;
    const member = v.fieldAccess[0];
    if (member === undefined) return false;
    const values = this.enumTypes.get(upper);
    if (values !== undefined && values.size > 0) {
      if (!values.has(member.toUpperCase())) return false;
    }
    return v.resolvedType === undefined || v.resolvedType.typeKind === "enum";
  }

  /**
   * Rewrite every reference under `node`. `ownFunction` is the upper-cased
   * name of the FUNCTION whose body this is: its result variable.
   * `ownMethods` are the upper-cased methods of the enclosing POU: they shadow
   * a renamed FUNCTION of the same name.
   */
  visit(
    node: ASTNode,
    ownFunction?: string,
    ownMethods?: ReadonlySet<string>,
  ): void {
    walkAST(node, (n) => {
      this.renameType((n as ASTNode & { resolvedType?: IECType }).resolvedType);
      const annotated = n as ASTNode &
        Partial<Record<(typeof TYPE_NAME_ANNOTATIONS)[number], string>>;
      for (const key of TYPE_NAME_ANNOTATIONS) {
        const name = annotated[key];
        if (name !== undefined) annotated[key] = this.typeName(name);
      }
      const nested = n as ASTNode & {
        enumControl?: { type: string; base: string };
        inOutEnum?: { base: string; param?: string; arg?: string };
        enumCapture?: { base?: string; from?: string; target?: string };
      };
      for (const names of [
        nested.enumControl,
        nested.inOutEnum,
        nested.enumCapture,
      ]) {
        if (names === undefined) continue;
        for (const [key, name] of Object.entries(names)) {
          if (name !== undefined) {
            (names as Record<string, string>)[key] = this.typeName(name);
          }
        }
      }
      switch (n.kind) {
        case "TypeReference":
          this.renameTypeRef(n as TypeReference);
          break;
        case "StructDefinition":
          // Fields inherited through EXTENDS are not walked: rename them here.
          (n as StructDefinition).fields.forEach((field, i) => {
            this.renameTypeRef(field.type);
            if (field.libraryDefault !== undefined) {
              field.libraryDefault.struct = this.typeName(
                field.libraryDefault.struct,
              );
            }
            const inherited =
              i < ((n as StructDefinition).inheritedDeclarations ?? 0);
            if (inherited && field.initialValue !== undefined) {
              this.visit(field.initialValue);
            }
          });
          break;
        case "FunctionCallExpression":
        case "MockFunctionStatement": {
          if ((n as MockFunctionStatement).fromLibrary !== undefined) break;
          const call = n as FunctionCallExpression;
          if (
            call.bareInstance === true ||
            (n.kind === "FunctionCallExpression" &&
              call.instance === undefined &&
              !call.functionName.includes(".") &&
              ownMethods?.has(call.functionName.toUpperCase()) === true)
          ) {
            break;
          }
          const cpp =
            this.functions.get(call.functionName.toUpperCase()) ??
            this.renamedLibraryFunction(call);
          if (cpp !== undefined) call.functionName = cpp;
          break;
        }
        case "VariableExpression": {
          const v = n as VariableExpression;
          if (v.enumType !== undefined) v.enumType = this.typeName(v.enumType);
          if (v.defaultEnumType !== undefined) {
            v.defaultEnumType = this.typeName(v.defaultEnumType);
          }
          // `E#A` and `E.A` name an enumeration type.
          const upper = v.name.toUpperCase();
          if (v.namesType === true) {
            v.name = this.typeName(v.name);
          } else if (
            this.enumTypes.has(upper) &&
            this.namesEnumValue(v, upper)
          ) {
            v.name = this.typeName(v.name);
          } else if (upper === ownFunction && this.functions.has(upper)) {
            v.name = this.functions.get(upper)!;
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
          for (const arg of args) this.visit(arg, ownFunction, ownMethods);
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
  renameType(t: IECType | undefined): void {
    if (t === undefined || this.renamedTypes.has(t)) return;
    // The elementary types are shared by every compile of the process
    if (ELEMENTARY.has(t)) return;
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

/** What analysis sets on an expression that is a type's name. */
const TYPE_NAME_ANNOTATIONS = [
  "enumTargetCast",
  "enumBaseFrom",
  "enumBaseCast",
  "enumResultCast",
  "enumResultBase",
  "addressInto",
  "boundAs",
  "structCopyFrom",
  "structCopyTo",
  "structCaptureFrom",
  "structCaptureTo",
] as const;

const ELEMENTARY: ReadonlySet<IECType> = new Set(
  Object.values(ELEMENTARY_TYPES),
);

/** The renaming applied to each compilation unit, for code generated beside it. */
const renamersByUnit = new WeakMap<CompilationUnit, PouRenamer>();
/** Upper-cased C++ name → upper-cased declared name, per renamed unit. */
const declaredNamesByUnit = new WeakMap<
  CompilationUnit,
  ReadonlyMap<string, string>
>();

/** The declared name (upper case) behind each C++ name the unit's declarations were renamed to. */
export function declaredPouNames(
  ast: CompilationUnit,
): ReadonlyMap<string, string> {
  return declaredNamesByUnit.get(ast) ?? new Map<string, string>();
}

/**
 * The C++ names of `ast`'s own FUNCTIONs, FUNCTION_BLOCKs, INTERFACEs and
 * TYPEs that cannot keep their name, by upper-cased name: `NAME_` for one
 * named like a runtime function, and a name with more trailing underscores
 * for one whose C++ name a library declaration of another name, or a library
 * global, already has. `libraryCppNames` are the upper-cased C++ names of the
 * libraries' declarations, each with its upper-cased declared name.
 */
export function ownCppNames(
  ast: CompilationUnit,
  libraryCppNames: ReadonlyMap<string, string>,
): Map<string, string> {
  const own = [
    ...ast.functions,
    ...ast.functionBlocks,
    ...ast.interfaces.filter((i) => i.library === undefined),
    ...ast.types,
  ];
  const taken = new Set<string>([
    ...RUNTIME_NAMESPACE_NAMES,
    ...libraryCppNames.keys(),
    ...libraryCppNames.values(),
    ...own.map((d) => d.name.toUpperCase()),
    // A PROGRAM or global named like the rename (`Div_`) takes it too
    ...ast.programs.map((p) => p.name.toUpperCase()),
    ...[
      ...ast.globalVarBlocks,
      ...ast.configurations.flatMap((c) => c.varBlocks),
    ].flatMap((b) =>
      b.declarations.flatMap((d) => d.names.map((n) => n.toUpperCase())),
    ),
  ]);
  const names = new Map<string, string>();
  for (const d of own) {
    const upper = d.name.toUpperCase();
    if (names.has(upper)) continue;
    const runtime =
      RUNTIME_NAMESPACE_NAMES.has(upper) ||
      (d.kind === "TypeDeclaration" && wrapperNameIsTaken(upper));
    let cpp = runtime ? renamed(d.name) : d.name;
    const library = libraryCppNames.get(cpp.toUpperCase());
    // `Div` → `Div_` must not take a name another declaration has (`Div_`)
    if (runtime || (library !== undefined && library !== upper)) {
      while (taken.has(cpp.toUpperCase())) cpp += "_";
    }
    taken.add(cpp.toUpperCase());
    if (cpp !== d.name) names.set(upper, cpp);
  }
  return names;
}

/** The user globals of each unit emitted under another C++ name (see {@link ownGlobalCppNames}). */
const globalNamesByUnit = new WeakMap<
  CompilationUnit,
  ReadonlyMap<string, string>
>();

/**
 * The C++ names of `ast`'s own globals whose C++ name a library declaration
 * of another name, a library global, an own type or FB, or the runtime
 * (`Sqrt` → `Sqrt_`) already has, or whose rename another declaration has,
 * by upper-cased name: the name with more trailing underscores. `ownPous` are
 * the C++ names {@link ownCppNames} gave. `libraryGlobals` (see
 * {@link libraryGlobalCppNames}) are included unless an own global of that
 * name hides one. Recorded for {@link globalCppNamesOf}.
 */
export function ownGlobalCppNames(
  ast: CompilationUnit,
  libraryCppNames: ReadonlyMap<string, string>,
  ownPous: ReadonlyMap<string, string>,
  libraryGlobals: ReadonlyMap<string, string> = new Map(),
): ReadonlyMap<string, string> {
  const globals = [
    ...ast.globalVarBlocks,
    ...ast.configurations.flatMap((c) => c.varBlocks),
  ].flatMap((b) => b.declarations.flatMap((d) => d.names));
  // A library global under its recorded C++ name, unless an own global hides it
  const own = new Set(globals.map((g) => g.toUpperCase()));
  const names = new Map<string, string>(
    [...libraryGlobals].filter(([upper]) => !own.has(upper)),
  );
  const declaredNames = new Set<string>([
    ...[
      ...ast.functions,
      ...ast.functionBlocks,
      ...ast.interfaces,
      ...ast.types,
    ].map((d) => d.name.toUpperCase()),
    ...[...ownPous.values()].map((n) => n.toUpperCase()),
  ]);
  const taken = new Set<string>([
    ...RUNTIME_NAMESPACE_NAMES,
    ...libraryCppNames.keys(),
    ...libraryCppNames.values(),
    ...globals.map((g) => g.toUpperCase()),
    ...declaredNames,
  ]);
  // A local `shr_` would hide the global `shr` emitted as `SHR_`
  if (globals.some((g) => RUNTIME_NAMESPACE_NAMES.has(g.toUpperCase()))) {
    walkAST(ast, (n) => {
      if (n.kind !== "VarBlock") return;
      const block = n as VarBlock;
      if (block.blockType === "VAR_GLOBAL") return;
      for (const d of block.declarations) {
        for (const name of d.names) taken.add(name.toUpperCase());
      }
    });
  }
  for (const g of globals) {
    const upper = g.toUpperCase();
    if (names.has(upper)) continue;
    const runtime = RUNTIME_NAMESPACE_NAMES.has(upper);
    let cpp = runtime ? `${g}_` : g;
    const library = libraryCppNames.get(cpp.toUpperCase());
    const libraryClash = library !== undefined && library !== upper;
    const declarationClash = declaredNames.has(cpp.toUpperCase());
    // A global named like its unit's type/FB takes a trailing underscore
    if (
      !libraryClash &&
      !declarationClash &&
      !(runtime && taken.has(cpp.toUpperCase()))
    ) {
      continue;
    }
    while (taken.has(cpp.toUpperCase())) cpp += "_";
    taken.add(cpp.toUpperCase());
    names.set(upper, cpp);
  }
  globalNamesByUnit.set(ast, names);
  return names;
}

/** The global C++ names {@link ownGlobalCppNames} recorded for `ast`. */
export function globalCppNamesOf(
  ast: CompilationUnit,
): ReadonlyMap<string, string> {
  return globalNamesByUnit.get(ast) ?? new Map();
}

/**
 * Rename, in place, every FUNCTION, FUNCTION_BLOCK, INTERFACE and TYPE of
 * `ast` that `own` gives a C++ name (upper-cased name → C++ name, see
 * {@link ownCppNames}), with all references to it, and register each new name
 * in the global scope beside the old one. References to the `library`
 * declarations are renamed the same way. Returns the upper-cased new name →
 * declared name, empty when nothing is renamed.
 */
export function renameRuntimeCollidingPous(
  ast: CompilationUnit,
  symbolTables: SymbolTables | undefined,
  projectModel: ProjectModel | undefined,
  library: LibraryCppNames,
  own: ReadonlyMap<string, string>,
): Map<string, string> {
  const ownDecls = [
    ...ast.functionBlocks,
    ...ast.interfaces.filter((i) => i.library === undefined),
    ...ast.types,
  ];
  const ownTypes = new Map<string, string>();
  for (const d of ownDecls) {
    const cpp = own.get(d.name.toUpperCase());
    if (cpp !== undefined) ownTypes.set(d.name.toUpperCase(), cpp);
  }
  const functions = new Map<string, string>();
  for (const f of ast.functions) {
    const cpp = own.get(f.name.toUpperCase());
    if (cpp !== undefined) functions.set(f.name.toUpperCase(), cpp);
  }
  const display = new Map<string, string>();
  if (
    ownTypes.size === 0 &&
    functions.size === 0 &&
    library.types.size === 0 &&
    library.functions.size === 0
  ) {
    return display;
  }
  // A name declared here is this declaration, not a library's of that name
  const ownNames = new Set(ownDecls.map((d) => d.name.toUpperCase()));
  const types = new Map([
    ...[...library.types].filter(([upper]) => !ownNames.has(upper)),
    ...ownTypes,
  ]);
  const enumTypes = new Map<string, ReadonlySet<string>>([
    ...[...library.enums].filter(([upper]) => !ownNames.has(upper)),
    ...ast.types.flatMap(({ name, definition }) =>
      definition.kind === "EnumDefinition" && ownTypes.has(name.toUpperCase())
        ? [
            [
              name.toUpperCase(),
              new Set(definition.members.map((m) => m.name.toUpperCase())),
            ] as const,
          ]
        : [],
    ),
  ]);
  const renamer = new PouRenamer(
    types,
    functions,
    enumTypes,
    library.functions,
    new Set(ast.functions.map((f) => f.name.toUpperCase())),
  );
  renamersByUnit.set(ast, renamer);

  // Symbols stay reachable under the declared name, and gain the new one.
  if (symbolTables) {
    for (const [upper, cpp] of new Map([...types, ...functions])) {
      const sym =
        functions.get(upper) === cpp
          ? symbolTables.lookupFunction(upper)
          : symbolTables.globalScope.lookupTypeLikeLocal(upper);
      if (sym) {
        symbolTables.globalScope.defineOrReplace({ ...sym, name: cpp });
        if (sym.kind === "type") renamer.renameType(sym.resolvedType);
      }
    }
    // A global no body names, which a test file may
    for (const sym of symbolTables.globalScope.getSymbolsByKind("variable")) {
      renamer.renameType(sym.type);
    }
    // A library FUNCTION's own symbol, not the standard function a call may keep
    for (const [upper, fn] of library.functions) {
      const sym = symbolTables
        .libraryFunctionsNamed(upper)
        .find((s) => s.libraryName?.toUpperCase() === fn.library);
      if (sym) {
        const copy = { ...sym, name: fn.cppName };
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
  const fbByUpper = new Map<string, FunctionBlockDeclaration>();
  for (const f of ast.functionBlocks) {
    fbByUpper.set(f.name.toUpperCase(), f);
    const cpp = renamer.typeName(f.name).toUpperCase();
    if (!fbByUpper.has(cpp)) fbByUpper.set(cpp, f);
  }
  const methodsOf = (
    owner: ProgramDeclaration | FunctionBlockDeclaration,
  ): Set<string> => {
    const names = new Set(owner.methods.map((m) => m.name.toUpperCase()));
    if (owner.kind === "FunctionBlockDeclaration") {
      const seen = new Set<string>();
      let base = owner.extends?.toUpperCase();
      while (base !== undefined && !seen.has(base)) {
        seen.add(base);
        const fb = fbByUpper.get(base);
        if (fb === undefined) {
          const candidates = new Set<string>([base]);
          for (const [original, cpp] of types) {
            if (cpp.toUpperCase() === base) candidates.add(original);
          }
          let lib: FunctionBlockSymbol | undefined;
          for (const candidate of candidates) {
            lib = symbolTables?.lookupFunctionBlock(candidate);
            if (lib !== undefined) break;
          }
          const libSeen = new Set<string>();
          while (lib !== undefined) {
            const key = lib.name.toUpperCase();
            if (libSeen.has(key)) break;
            libSeen.add(key);
            for (const m of lib.libraryMethods?.() ?? []) {
              names.add(m.name.toUpperCase());
            }
            lib = symbolTables?.lookupFunctionBlockBase(lib);
          }
          break;
        }
        for (const m of fb.methods) names.add(m.name.toUpperCase());
        base = fb.extends?.toUpperCase();
      }
      for (const n of owner.functionsPastPrivate ?? []) names.delete(n);
    }
    return names;
  };
  for (const program of ast.programs) {
    renamer.visit(program, undefined, methodsOf(program));
  }
  for (const fb of ast.functionBlocks) {
    renamer.visit(fb, undefined, methodsOf(fb));
  }
  for (const list of [
    ast.interfaces,
    ast.types,
    ast.configurations,
    ast.globalVarBlocks,
  ] as ASTNode[][]) {
    for (const node of list) renamer.visit(node);
  }
  for (const action of ast.actions) {
    const ownerName = action.owner?.toUpperCase();
    const owner =
      ownerName === undefined
        ? undefined
        : (ast.functionBlocks.find(
            (f) =>
              f.name.toUpperCase() === ownerName ||
              renamer.typeName(f.name).toUpperCase() === ownerName,
          ) ??
          ast.programs.find(
            (p) =>
              p.name.toUpperCase() === ownerName ||
              renamer.typeName(p.name).toUpperCase() === ownerName,
          ));
    renamer.visit(action, undefined, owner ? methodsOf(owner) : undefined);
  }

  for (const d of [...ast.functionBlocks, ...ast.interfaces, ...ast.types]) {
    const cpp = types.get(d.name.toUpperCase());
    if (cpp !== undefined) {
      display.set(cpp.toUpperCase(), d.name);
      d.name = cpp;
    }
  }
  declarationsRenamed();
  for (const f of ast.functions) {
    const cpp = functions.get(f.name.toUpperCase());
    if (cpp !== undefined) {
      display.set(cpp.toUpperCase(), f.name);
      f.name = cpp;
    }
  }
  declarationsRenamed();
  for (const [upper, cpp] of library.types) {
    if (!display.has(cpp.toUpperCase())) display.set(cpp.toUpperCase(), upper);
  }
  for (const [upper, fn] of library.functions) {
    const key = fn.cppName.toUpperCase();
    if (!display.has(key)) display.set(key, upper);
  }
  const declared = new Map<string, string>();
  for (const [cpp, name] of display) declared.set(cpp, name.toUpperCase());
  declaredNamesByUnit.set(ast, declared);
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
  // `add(i := 3)` calls the test's instance `add`, not a FUNCTION Add
  const instances = (blocks: readonly VarBlock[]): string[] =>
    blocks.flatMap((b) =>
      b.declarations
        .filter((d) => !isElementaryType(d.type.name))
        .flatMap((d) => d.names.map((name) => name.toUpperCase())),
    );
  for (const tf of testFiles) {
    const shared = instances(tf.setup?.varBlocks ?? []);
    const visit = (nodes: readonly ASTNode[], own: string[] = []): void => {
      const names = new Set([...shared, ...own]);
      for (const node of nodes) renamer.visit(node, undefined, names);
    };
    visit([
      ...(tf.inlineTypes ?? []),
      ...(tf.setup?.varBlocks ?? []),
      ...(tf.setup?.body ?? []),
      ...(tf.teardown?.body ?? []),
    ]);
    for (const tc of tf.testCases) {
      visit([...tc.varBlocks, ...tc.body], instances(tc.varBlocks));
    }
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
    if (fn.returnType !== undefined) {
      fn.returnType = renamer.typeName(fn.returnType);
    }
    const cpp = renamer.functions.get(fn.name.toUpperCase());
    if (cpp !== undefined) {
      fn.name = cpp;
      model.functions.set(fn.name.toUpperCase(), fn);
    }
  }
}
