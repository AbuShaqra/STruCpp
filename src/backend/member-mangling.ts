// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * The one rule for renaming a C++ member whose ST name would not survive
 * translation.
 *
 * Two collisions force a trailing underscore:
 *
 *   1. **The member's name matches its own type's name.** CODESYS allows
 *      `RunningLights : RunningLights` and real projects use it, but GCC rejects
 *      a member that changes the meaning of its type name within the class
 *      (`-Wchanges-meaning`), so it is emitted as `RUNNINGLIGHTS_`.
 *
 *      The same holds for a member named like another user-defined type that
 *      a declaration of the same scope uses (`s3 : STRING(3)` next to
 *      `a : S3`): see {@link typeShadowingMemberNames}.
 *
 *   2. **The member's name matches a METHOD the owning FB declares, or one of
 *      an interface it implements** ({@link memberFunctionNamesByFB}). `VAR
 *      Start : BOOL` beside `METHOD Start` would otherwise redeclare the method
 *      as a data member. A member named like an inherited METHOD keeps its name
 *      (a base, a library's in particular, is compiled without knowing it);
 *      codegen calls that METHOD qualified by the base declaring it.
 *
 * A member written as the name one of these rules gives another member of its
 * class (`start_` beside a renamed `start`) is renamed in turn: see
 * {@link memberNameCollisions}.
 *
 * Every emitter that writes or addresses a member has to agree, because they all
 * name the same C++ entity: the class definition (`codegen` / `type-codegen`),
 * body expressions (`codegen` / `test-codegen`), and the debugger's pointer
 * table (`debug-table-gen`). The rule previously existed as five copies with
 * three different conditions; the debug table drifting from the class definition
 * broke the build of any project using the pattern, and only in a full firmware
 * build, since `strucpp file.st` emits no debug table.
 *
 * Callers differ in what they can resolve, so both inputs arrive through
 * {@link MemberManglingContext} rather than being computed here.
 */

import { isElementaryType } from "../semantic/type-registry.js";
import type {
  ASTNode,
  CompilationUnit,
  FunctionCallExpression,
  InterfaceDeclaration,
  MethodDeclaration,
  TypeReference,
  VarBlock,
  VarDeclaration,
  VariableExpression,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import { globalClashes } from "./global-naming.js";
import { RUNTIME_NON_FUNCTION_NAMES } from "./runtime-signatures.js";

/**
 * Whether the runtime declares a type of this upper-case name (`IEC_INT`): a
 * variable of the name would hide it in its class or function.
 */
function hidesRuntimeType(upper: string): boolean {
  return upper.startsWith("IEC_") && RUNTIME_NON_FUNCTION_NAMES.has(upper);
}

/**
 * The C++ name of the pointer a VAR_EXTERNAL is (without a parameter's suffix).
 * One of a global named like a type would hide that type in its class.
 */
export function externalPointerName(name: string): string {
  if (globalClashes(name)) return `__ext_${name}`;
  return hidesRuntimeType(name.toUpperCase()) ? `${name}_` : name;
}

/**
 * Upper-cased names of every user-defined type in a compilation unit — function
 * blocks, interfaces, TYPE declarations, and programs, matching what
 * `CodeGenerator.isUserDefinedType` recognises.
 *
 * For emitters that have only the AST. It cannot see library-declared types, so
 * anything holding symbol tables should consult those as well; no elementary
 * name can appear here, since redeclaring one is an error.
 */
export function userDefinedTypeNames(ast: CompilationUnit): Set<string> {
  const names = new Set<string>();
  for (const fb of ast.functionBlocks) names.add(fb.name.toUpperCase());
  for (const iface of ast.interfaces) names.add(iface.name.toUpperCase());
  for (const type of ast.types) names.add(type.name.toUpperCase());
  for (const prog of ast.programs) names.add(prog.name.toUpperCase());
  return names;
}

/**
 * What the rule needs to know, supplied by each emitter from whatever it has:
 * codegen from its `known*Types` sets, the debug table from the symbol tables
 * and AST.
 */
export interface MemberManglingContext {
  /**
   * True when `typeName` is a user-defined type — function block, interface,
   * STRUCT/UDT, or program.
   *
   * Must be false for elementary types. `Time : TIME` is an ordinary
   * declaration that codegen emits unmangled, so mangling it would name a
   * `TIME_` member that does not exist.
   */
  isUserDefinedType(typeName: string): boolean;

  /**
   * Upper-cased member function names of the type that *declares* the member —
   * not the member's own type ({@link memberFunctionNamesByFB}). Omitted where
   * the caller has no owner in hand, which skips that check rather than guessing.
   */
  memberFunctions?: ReadonlySet<string> | undefined;

  /**
   * Upper-cased member names that hide a user type their scope uses
   * ({@link typeShadowingMemberNames}). Omitted where unknown.
   */
  shadowingNames?: ReadonlySet<string> | undefined;

  /**
   * Upper-cased names of the declaring scope written as another variable's
   * renamed C++ name ({@link memberNameCollisions}); omitted where none.
   */
  collisions?: ReadonlySet<string> | undefined;

  /**
   * The declared name of a member's type, which a member of a library compile
   * is compared with ({@link declaredTypeNamesOf}); omitted: the name as given.
   */
  declaredTypeName?: ((typeName: string) => string) | undefined;
}

/**
 * FB type name (upper case) → upper-cased names of the member functions its
 * members are renamed by: the METHODs it declares (lowered actions included)
 * and those of the interfaces it implements, interface bases included. Every
 * FB of the AST has an entry.
 */
export function memberFunctionNamesByFB(
  ast: CompilationUnit,
): Map<string, Set<string>> {
  const interfaces = new Map<string, InterfaceDeclaration>();
  for (const iface of ast.interfaces) {
    interfaces.set(iface.name.toUpperCase(), iface);
    for (const alias of iface.aliases ?? []) {
      interfaces.set(alias.toUpperCase(), iface);
    }
  }
  const addInterface = (
    names: Set<string>,
    upper: string,
    seen: Set<string>,
  ): void => {
    const iface = interfaces.get(upper);
    if (iface === undefined || seen.has(upper)) return;
    seen.add(upper);
    for (const m of iface.methods) names.add(m.name.toUpperCase());
    for (const base of iface.extends ?? []) {
      addInterface(names, base.toUpperCase(), seen);
    }
  };
  const declaredName = declaredTypeNamesOf(ast);
  const result = new Map<string, Set<string>>();
  for (const fb of ast.functionBlocks) {
    const names = new Set(fb.methods.map((m) => m.name.toUpperCase()));
    // A member named like the block itself would name its constructor
    names.add(declaredName(fb.name).toUpperCase());
    const seen = new Set<string>();
    for (const i of fb.implements ?? []) {
      addInterface(names, i.toUpperCase(), seen);
    }
    result.set(fb.name.toUpperCase(), names);
  }
  return result;
}

/**
 * The name `ast`'s type is compared with a member's by. A library compile
 * takes the declared one: the C++ name (`X__LA`, `MAX__L`) depends on what is
 * compiled beside it, and the names of its members must not.
 */
export function declaredTypeNamesOf(
  ast: CompilationUnit | undefined,
): (typeName: string) => string {
  const names = ast?.declaredTypeNames;
  return names === undefined
    ? (name) => name
    : (name) => names.get(name.toUpperCase()) ?? name;
}

/** Whether a declaration is one of `library`'s; with no library, or none recorded, it is. */
function isOfLibrary(
  { libraryOwner }: { libraryOwner?: string },
  library: string | undefined,
): boolean {
  return (
    library === undefined ||
    libraryOwner === undefined ||
    libraryOwner.toUpperCase() === library.toUpperCase()
  );
}

/** The library of each top-level declaration of a group compile, by upper-case name. */
function declaringLibraries(ast: CompilationUnit): Map<string, string> {
  const owners = new Map<string, string>();
  for (const d of [
    ...ast.functionBlocks,
    ...ast.interfaces,
    ...ast.programs,
    ...ast.functions,
    ...ast.types,
  ]) {
    if (d.libraryOwner !== undefined) {
      owners.set(d.name.toUpperCase(), d.libraryOwner);
    }
  }
  return owners;
}

/**
 * {@link typeShadowingMemberNames} for the members of the declaration `owner`:
 * in a group compile those of its library alone, as when it is compiled alone.
 */
export function shadowingNamesOf(
  ast: CompilationUnit,
): (owner: string | undefined) => ReadonlySet<string> {
  const owners = declaringLibraries(ast);
  const byLibrary = new Map<string | undefined, ReadonlySet<string>>();
  return (owner) => {
    const library =
      owner === undefined
        ? undefined
        : owners.get(owner.split(".")[0]!.toUpperCase());
    let names = byLibrary.get(library);
    if (names === undefined) {
      names = typeShadowingMemberNames(ast, library);
      byLibrary.set(library, names);
    }
    return names;
  };
}

/** The declarations of one scope: each type used, with the name it declares. */
type ScopeDeclarations = Array<{ name?: string; type: string }>;

/**
 * Upper-cased names that a scope (a PROGRAM, FUNCTION_BLOCK with its methods
 * and properties, FUNCTION or STRUCT) gives a variable while another of its
 * declarations is of the user or library type of that name (a library type by
 * the C++ name it is emitted under, `LT__L`): the C++ name would hide the
 * type. A variable named like its own type alone is rule 1, not this.
 */
export function typeShadowingMemberNames(
  ast: CompilationUnit,
  /** Only the scopes of this library of a group compile. */
  library?: string,
): Set<string> {
  const declaredName = declaredTypeNamesOf(ast);
  const declared = (name: string): string => declaredName(name).toUpperCase();
  const userTypes = new Set([...userDefinedTypeNames(ast)].map(declared));
  const result = new Set<string>();
  const scopes: ScopeDeclarations[] = [];
  const add = (scope: ScopeDeclarations, blocks: readonly VarBlock[]): void => {
    for (const block of blocks) {
      for (const decl of block.declarations) addDecl(scope, decl);
    }
  };
  const addDecl = (scope: ScopeDeclarations, decl: VarDeclaration): void => {
    for (const name of decl.names) {
      scope.push({ name: name.toUpperCase(), type: typeNameOf(decl.type) });
    }
    // An inline ARRAY's initializer spells its element type in that scope too
    if (decl.type.arrayDimensions !== undefined) {
      scope.push({ type: typeNameOf(decl.type) });
    }
  };
  const typeNameOf = (type: TypeReference): string =>
    declared(
      type.arrayDimensions !== undefined && type.elementTypeName !== undefined
        ? type.elementTypeName
        : type.name,
    );
  const withMethods = (
    blocks: readonly VarBlock[],
    methods: readonly MethodDeclaration[],
    extraTypes: readonly TypeReference[],
  ): ScopeDeclarations => {
    const scope: ScopeDeclarations = [];
    add(scope, blocks);
    for (const m of methods) {
      add(scope, m.varBlocks);
      if (m.returnType) scope.push({ type: typeNameOf(m.returnType) });
    }
    for (const t of extraTypes) scope.push({ type: typeNameOf(t) });
    return scope;
  };
  for (const fb of ast.functionBlocks) {
    if (!isOfLibrary(fb, library)) continue;
    scopes.push(
      withMethods(
        fb.varBlocks,
        fb.methods,
        fb.properties.map((p) => p.type),
      ),
    );
  }
  for (const prog of ast.programs) {
    scopes.push(withMethods(prog.varBlocks, prog.methods, []));
  }
  for (const fn of ast.functions) {
    if (!isOfLibrary(fn, library)) continue;
    scopes.push(
      withMethods(fn.varBlocks, [], fn.returnType ? [fn.returnType] : []),
    );
  }
  const enumTypes = new Set<string>();
  const enumOwners = new Map<string, string[]>();
  for (const { name, definition } of ast.types) {
    if (definition.kind !== "EnumDefinition") continue;
    const upper = name.toUpperCase();
    enumTypes.add(upper);
    for (const member of definition.members) {
      const value = member.name.toUpperCase();
      enumOwners.set(value, [...(enumOwners.get(value) ?? []), upper]);
    }
  }
  for (const type of ast.types) {
    if (type.definition.kind !== "StructDefinition") continue;
    if (!isOfLibrary(type, library)) continue;
    const scope: ScopeDeclarations = [];
    for (const decl of type.definition.fields) {
      addDecl(scope, decl);
      // A default's enumeration value is written with its type's name there
      if (decl.initialValue === undefined) continue;
      const measured = new Set<unknown>();
      walkAST(decl.initialValue, (node) => {
        if (node.kind !== "FunctionCallExpression") return;
        const call = node as FunctionCallExpression;
        if (/^X?SIZEOF$/i.test(call.functionName)) {
          measured.add(call.arguments[0]?.value);
        }
      });
      walkAST(decl.initialValue, (node) => {
        if (node.kind !== "VariableExpression") return;
        const { name, enumType } = node as VariableExpression;
        const upper = name.toUpperCase();
        // `KI : INT := KI` reads a library's constant, not the field
        if (
          !measured.has(node) &&
          decl.names.some((n) => n.toUpperCase() === upper)
        ) {
          scope.push({ type: upper });
        }
        for (const used of [enumType?.toUpperCase(), upper]) {
          if (used !== undefined && enumTypes.has(used)) {
            scope.push({ type: declared(used) });
          }
        }
        for (const owner of enumOwners.get(upper) ?? []) {
          scope.push({ type: declared(owner) });
        }
      });
    }
    scopes.push(scope);
  }
  for (const scope of scopes) {
    const uses = new Map<string, number>();
    for (const { type } of scope) uses.set(type, (uses.get(type) ?? 0) + 1);
    for (const entry of scope) {
      const name = entry.name;
      // A user type, or a library one (by the C++ name it is emitted under)
      if (
        name === undefined ||
        (!userTypes.has(name) && isElementaryType(name))
      ) {
        continue;
      }
      if ((uses.get(name) ?? 0) > (entry.type === name ? 1 : 0)) {
        result.add(name);
      }
    }
  }
  return result;
}

/**
 * Whether a member needs the trailing underscore. See the module comment for the
 * two collisions.
 *
 * `memberTypeName` is the member's declared ST type; undefined where the caller
 * cannot resolve it, which skips the type-collision check.
 */
export function needsMemberMangling(
  memberName: string,
  memberTypeName: string | undefined,
  ctx: MemberManglingContext,
): boolean {
  const upperMember = memberName.toUpperCase();
  const declaredType =
    memberTypeName !== undefined && ctx.declaredTypeName !== undefined
      ? ctx.declaredTypeName(memberTypeName)
      : memberTypeName;

  if (
    memberTypeName !== undefined &&
    declaredType !== undefined &&
    memberTypeName !== "" &&
    upperMember === declaredType.toUpperCase() &&
    ctx.isUserDefinedType(memberTypeName)
  ) {
    return true;
  }

  // Named like a user type that the same declaring scope uses for another
  // declaration: the member would hide the type there.
  if (ctx.shadowingNames?.has(upperMember) === true) return true;

  // Written as another variable's renamed name in its scope
  if (ctx.collisions?.has(upperMember) === true) return true;

  return ctx.memberFunctions?.has(upperMember) === true;
}

/** The C++ member that holds the VAR_INST variable `name` of METHOD `method`. */
export function varInstMemberName(method: string, name: string): string {
  return `__${method}__${name}`;
}

/** Each VAR_INST variable of `owner`'s methods, `key` its `METHOD.VARIABLE`. */
export function methodVariablesOf(owner: {
  methods: readonly MethodDeclaration[];
}): Array<{
  key: string;
  cppName: string;
  decl: VarDeclaration;
  block: VarBlock;
}> {
  return owner.methods.flatMap((method) =>
    method.varBlocks
      .filter((block) => block.blockType === "VAR_INST")
      .flatMap((block) =>
        block.declarations.flatMap((decl) =>
          decl.names.map((name) => ({
            key: `${method.name}.${name}`.toUpperCase(),
            cppName: varInstMemberName(method.name, name),
            decl,
            block,
          })),
        ),
      ),
  );
}

/** The member's C++ name: {@link needsMemberMangling} applied. */
export function mangledMemberName(
  memberName: string,
  memberTypeName: string | undefined,
  ctx: MemberManglingContext,
): string {
  return needsMemberMangling(memberName, memberTypeName, ctx)
    ? renamedMember(memberName, ctx.collisions)
    : memberName;
}

/** Appended to a name {@link memberNameCollisions} records once per underscore it needs beyond the first. */
const AGAIN = "!";

/** The C++ name of a renamed member: `name_`, or `name__` where another variable or METHOD of its class has that. */
export function renamedMember(
  name: string,
  collisions: ReadonlySet<string> | undefined,
): string {
  let renamed = `${name}_`;
  let key = `${name.toUpperCase()}${AGAIN}`;
  while (collisions?.has(key) === true) {
    renamed += "_";
    key += AGAIN;
  }
  return renamed;
}

/** A library block, as far as its members' and METHODs' C++ names go. */
export interface LibraryMemberNames {
  /** Its own members, with the C++ name its archive records where renamed. */
  members: ReadonlyArray<{ name: string; cppName?: string | undefined }>;
  /** Its own METHODs, likewise. */
  methods: ReadonlyArray<{ name: string; cppName?: string | undefined }>;
  extends?: string | undefined;
  /** The library declaring the block its EXTENDS names, when its archive records it. */
  baseLibrary?: string | undefined;
}

/**
 * The key {@link memberNameCollisions} files a scope's renamed names under: a
 * FUNCTION_BLOCK, PROGRAM, STRUCT or FUNCTION by its name, a METHOD's own
 * variables by `OWNER.METHOD` (upper-cased).
 */
export function collisionScope(owner: string, method?: string): string {
  return method === undefined
    ? owner.toUpperCase()
    : `${owner.toUpperCase()}.${method.toUpperCase()}`;
}

/** The names {@link memberNameCollisions} renamed in `scope` (see {@link collisionScope}). */
export function collisionsIn(
  ast: CompilationUnit | undefined,
  scope: string | undefined,
): ReadonlySet<string> | undefined {
  if (ast === undefined || scope === undefined) return undefined;
  const names = ast.memberNameCollisions?.[scope.toUpperCase()];
  return names === undefined ? undefined : new Set(names);
}

/**
 * Adds to `renamedMethods` each METHOD, declared or inherited, whose class uses
 * the user type of its name, which it would hide. One another library declares
 * goes to `hidingMethods` and keeps its name: the class names the type past it.
 */
function renameMethodsHidingTypes(
  ast: CompilationUnit,
  isUserDefinedType: (typeName: string) => boolean,
  libraryBlock: (
    upper: string,
    fromLibrary?: string,
  ) => LibraryMemberNames | undefined,
  renamedMethods: Map<string, Set<string>>,
  hidingMethods: Map<string, Set<string>>,
): void {
  type Owner = {
    name: string;
    methods: ReadonlyArray<{ name: string }>;
    extends?: string | readonly string[] | undefined;
    implements?: readonly string[] | undefined;
    libraryOwner?: string;
    /** The library of an INTERFACE from an archive. */
    library?: string;
  };
  const owners: Array<Owner & ASTNode> = [
    ...ast.functionBlocks,
    ...ast.interfaces.filter((i) => i.library === undefined),
    ...ast.programs,
  ];
  const named = new Map<string, Owner>();
  for (const o of [...ast.interfaces, ...owners]) {
    named.set(o.name.toUpperCase(), o);
    if (!("aliases" in o)) continue;
    for (const alias of o.aliases ?? []) named.set(alias.toUpperCase(), o);
  }
  const libraryOf = (owner: Owner): string | undefined =>
    (owner.library ?? owner.libraryOwner)?.toUpperCase();
  const declaredName = declaredTypeNamesOf(ast);
  /** The METHOD names `owner` has, its bases' and interfaces' included; whether another library declares one. */
  const methodsOf = (owner: Owner): Map<string, boolean> => {
    const out = new Map<string, boolean>();
    const add = (
      methods: ReadonlyArray<{ name: string }>,
      isForeign: boolean,
    ): void => {
      for (const m of methods) {
        const upper = m.name.toUpperCase();
        out.set(upper, isForeign || out.get(upper) === true);
      }
    };
    const seen = new Set<string>();
    const pending: Array<{ name: string; library?: string | undefined }> = [
      { name: owner.name },
    ];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      const upper = at.name.slice(at.name.lastIndexOf(".") + 1).toUpperCase();
      const key = `${at.library ?? ""}|${upper}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const own = at.library === undefined ? named.get(upper) : undefined;
      if (own !== undefined) {
        add(own.methods, libraryOf(own) !== libraryOf(owner));
        for (const name of [own.extends ?? [], own.implements ?? []].flat()) {
          pending.push({ name });
        }
        continue;
      }
      const block = libraryBlock(upper, at.library);
      add(block?.methods ?? [], true);
      if (block?.extends !== undefined) {
        pending.push({ name: block.extends, library: block.baseLibrary });
      }
    }
    return out;
  };
  for (const owner of owners) {
    const methods = methodsOf(owner);
    if (methods.size === 0) continue;
    /** Declared names of the user types the class uses. */
    const used = new Set<string>();
    const use = (type: string): void => {
      const name = declaredName(type).toUpperCase();
      if (methods.has(name) && isUserDefinedType(type)) used.add(name);
    };
    walkAST(owner, (node) => {
      if (node.kind !== "TypeReference") return;
      const type = node as TypeReference;
      use(type.name);
      if (type.elementTypeName !== undefined) use(type.elementTypeName);
    });
    const upper = owner.name.toUpperCase();
    for (const method of used) {
      const target =
        methods.get(method) === true ? hidingMethods : renamedMethods;
      const names = target.get(upper) ?? new Set<string>();
      target.set(upper, names.add(method));
    }
  }
}

/**
 * The C++ `line` of a class with each type of `names` (upper-cased) spelled
 * `::strucpp::NAME`: a METHOD of the name hides it there. A name before `(` is
 * the METHOD's, one after `.`, `->` or `::` a member's.
 */
export function typesPastMethods(
  line: string,
  names: ReadonlySet<string>,
): string {
  return line.replace(
    /"(?:\\.|[^"\\])*"|\/\/.*|(<?)(?<![\w.:]|->)\b([A-Za-z_]\w*)\b(?!\s*\()/g,
    (text: string, angle?: string, name?: string) =>
      name !== undefined && names.has(name.toUpperCase())
        ? `${angle === "<" ? "< " : ""}::strucpp::${name}`
        : text,
  );
}

/**
 * Per scope, the upper-cased variables written exactly as the C++ name another
 * variable or METHOD there gets by renaming (`start_` beside an input `start`
 * emitted `START_` because of a METHOD `start`): C++ would declare one name
 * twice, or one would hide the other. The one keeping its written name is
 * renamed in turn (`START__`) in the scope declaring it, so the search
 * repeats until nothing new is found. A scope is a block with what it
 * inherits (a library's recorded C++ names), its METHODs and VAR_EXTERNALs; a
 * METHOD's or FUNCTION's own variables and parameters beside those (a
 * parameter is renamed in the signature only: calls bind it by position), an
 * INTERFACE's METHODs included; a STRUCT's fields. A variable named like a runtime type is renamed in every
 * scope. A library's names, METHODs and globals are never renamed here, and
 * two variables of one written name are a redeclaration, left alone. The
 * analyzer records the result on the unit; every emitter reads it for the
 * scope it emits ({@link collisionsIn}).
 *
 * Where the one written so is another library's and keeps its name, the renamed
 * one takes a second underscore ({@link renamedMember}).
 *
 * A renamed member whose C++ name is a METHOD's written name in its class
 * (`start_` renamed `START__` beside `METHOD start__`) cannot move again: the
 * METHOD's slot is renamed instead, recorded in `renamedMethods` (upper-cased
 * declaring block → METHODs; see method-mangling.ts).
 */
export function memberNameCollisions(
  ast: CompilationUnit,
  isUserDefinedType: (typeName: string) => boolean,
  libraryBlock: (
    upper: string,
    fromLibrary?: string,
  ) => LibraryMemberNames | undefined,
  renamedMethods?: Map<string, Set<string>>,
  /** Filled with the METHODs of other libraries that hide a type, per upper-cased block. */
  hidingMethods: Map<string, Set<string>> = new Map(),
): Map<string, Set<string>> {
  const collisions = new Map<string, Set<string>>();
  const shadowingNames = shadowingNamesOf(ast);
  const declaredTypeName = declaredTypeNamesOf(ast);
  const libraries = declaringLibraries(ast);
  const memberFunctions = memberFunctionNamesByFB(ast);
  const blocks = new Map(
    ast.functionBlocks.map((f) => [f.name.toUpperCase(), f]),
  );
  const rename = (scope: string, upper: string): void => {
    let names = collisions.get(scope);
    if (names === undefined) {
      names = new Set();
      collisions.set(scope, names);
    }
    names.add(upper);
  };
  /** A name as written, its C++ name, the scope that may rename it (none: fixed), and the block declaring it as a METHOD. */
  type Entry = {
    written: string;
    cpp: string;
    scope?: string;
    methodOf?: string;
    /** A VAR_EXTERNAL: its global is reached by its qualified name. */
    external?: true;
  };
  const cppOf = (
    scope: string,
    name: string,
    typeName: string,
    functions: ReadonlySet<string> | undefined,
  ): string => {
    if (hidesRuntimeType(name.toUpperCase())) rename(scope, name.toUpperCase());
    return mangledMemberName(name, typeName, {
      isUserDefinedType,
      shadowingNames: shadowingNames(scope),
      declaredTypeName,
      memberFunctions: functions,
      collisions: collisions.get(scope),
    }).toUpperCase();
  };
  const declared = (
    scope: string,
    varBlocks: readonly VarBlock[],
    keep: (blockType: string) => boolean,
    functions: ReadonlySet<string> | undefined,
  ): Entry[] =>
    varBlocks
      .filter((b) => keep(b.blockType))
      .flatMap((b) => b.declarations)
      .flatMap((d) =>
        d.names.map((n) => ({
          written: n.toUpperCase(),
          cpp: cppOf(scope, n, d.type.name, functions),
          scope,
        })),
      );
  const isParameter = (t: string): boolean =>
    t === "VAR_INPUT" || t === "VAR_OUTPUT" || t === "VAR_IN_OUT";
  const typeNameOf = (type: TypeReference): string =>
    (type.arrayDimensions !== undefined && type.elementTypeName !== undefined
      ? type.elementTypeName
      : type.name
    ).toUpperCase();
  // A parameter keeps its name but for one named like its user type, or like
  // a user type another declaration of its POU uses (it would hide the type)
  const parameters = (
    scope: string,
    varBlocks: readonly VarBlock[],
    returnType?: TypeReference,
  ): Entry[] => {
    const used = (own: VarDeclaration): Set<string> =>
      new Set([
        ...varBlocks
          .flatMap((b) => b.declarations)
          .filter((d) => d !== own)
          .map((d) => typeNameOf(d.type)),
        ...(returnType !== undefined ? [typeNameOf(returnType)] : []),
      ]);
    return varBlocks
      .filter((b) => isParameter(b.blockType))
      .flatMap((b) => b.declarations)
      .flatMap((d) =>
        d.names.map((n) => {
          const upper = n.toUpperCase();
          const shadows =
            (isUserDefinedType(n) && used(d).has(upper)) ||
            hidingMethods.get(scope.split(".")[0]!)?.has(upper) === true;
          if (shadows || hidesRuntimeType(upper)) rename(scope, upper);
          const renamed =
            (isUserDefinedType(d.type.name) &&
              upper === d.type.name.toUpperCase()) ||
            collisions.get(scope)?.has(upper) === true;
          return {
            written: upper,
            cpp: renamed ? renamedMember(upper, collisions.get(scope)) : upper,
            scope,
          };
        }),
      );
  };
  const fixed = (names: readonly string[]): Entry[] =>
    names.map((n) => ({ written: n.toUpperCase(), cpp: n.toUpperCase() }));
  const externals = (varBlocks: readonly VarBlock[]): Entry[] =>
    fixed(
      varBlocks
        .filter((b) => b.blockType === "VAR_EXTERNAL")
        .flatMap((b) => b.declarations.flatMap((d) => d.names)),
    ).map((e) => ({ ...e, external: true as const }));
  const isMember = (t: string): boolean => t !== "VAR_EXTERNAL";
  const isLocal = (t: string): boolean =>
    t !== "VAR_EXTERNAL" &&
    t !== "VAR_INST" &&
    t !== "VAR_INPUT" &&
    t !== "VAR_OUTPUT" &&
    t !== "VAR_IN_OUT";
  /** What a block holds as members: its own, its bases' (nearest first), its METHODs and VAR_EXTERNALs. */
  const classEntries = (name: string): Entry[] => {
    const out: Entry[] = [];
    const seen = new Set<string>();
    let current: string | undefined = name;
    let fromLibrary: string | undefined;
    while (current !== undefined) {
      const upper = current.toUpperCase();
      const key = `${fromLibrary?.toUpperCase() ?? ""}|${upper}`;
      if (seen.has(key)) break;
      seen.add(key);
      const user = blocks.get(upper);
      if (user !== undefined) {
        const members = declared(
          upper,
          user.varBlocks,
          isMember,
          memberFunctions.get(upper),
        );
        // Another library's keep their names, as beside its archive
        const isForeign =
          libraries.get(upper) !== libraries.get(name.toUpperCase());
        out.push(
          ...(isForeign
            ? members.map(({ written, cpp }) => ({ written, cpp }))
            : members),
          ...fixed(user.methods.map((m) => m.name)).map((e) => ({
            ...e,
            methodOf: upper,
          })),
          ...externals(user.varBlocks),
        );
        current = user.extends;
        fromLibrary = undefined;
        continue;
      }
      const library = libraryBlock(upper, fromLibrary);
      if (library === undefined) break;
      for (const m of [...library.members, ...library.methods]) {
        out.push({
          written: m.name.toUpperCase(),
          cpp: (m.cppName ?? m.name).toUpperCase(),
        });
      }
      current = library.extends;
      fromLibrary = library.baseLibrary;
    }
    return out;
  };
  const byCppName = (
    entries: readonly Entry[],
  ): ReadonlyMap<string, readonly Entry[]> => {
    const out = new Map<string, Entry[]>();
    for (const e of entries) {
      const same = out.get(e.cpp);
      if (same === undefined) out.set(e.cpp, [e]);
      else same.push(e);
    }
    return out;
  };
  // Of two entries of one C++ name, the one keeping its written name moves;
  // where neither can, the renamed one takes another underscore
  const scan = (
    own: Entry[],
    ...others: ReadonlyArray<ReadonlyMap<string, readonly Entry[]>>
  ): boolean => {
    let grew = false;
    const all = [byCppName(own), ...others];
    for (const e of own) {
      for (const o of all.flatMap((entries) => entries.get(e.cpp) ?? [])) {
        if (o === e || o.written === e.written || o.cpp !== e.cpp) continue;
        if (
          o.methodOf !== undefined &&
          e.cpp !== e.written &&
          e.scope !== undefined &&
          !e.scope.includes(".")
        ) {
          let methods = renamedMethods?.get(o.methodOf);
          if (renamedMethods !== undefined && methods === undefined) {
            methods = new Set();
            renamedMethods.set(o.methodOf, methods);
          }
          methods?.add(o.written);
          continue;
        }
        const plain =
          e.cpp === e.written && e.scope !== undefined
            ? e
            : o.cpp === o.written && o.scope !== undefined
              ? o
              : undefined;
        if (plain?.scope === undefined) {
          if (e.external === true || o.external === true) continue;
          const moved = [e, o].find(
            (x) => x.scope !== undefined && x.cpp !== x.written,
          );
          if (moved?.scope === undefined) continue;
          const further = moved.cpp.length - moved.written.length;
          rename(moved.scope, moved.written + AGAIN.repeat(further));
          moved.cpp += "_";
          grew = true;
          continue;
        }
        if (collisions.get(plain.scope)?.has(plain.written) === true) continue;
        rename(plain.scope, plain.written);
        grew = true;
      }
    }
    return grew;
  };
  const methodLocals = (
    owner: string,
    methods: readonly MethodDeclaration[],
    members: Entry[],
  ): boolean => {
    let grew = false;
    const inherited = byCppName(members);
    for (const m of methods) {
      const scope = collisionScope(owner, m.name);
      const own = [
        ...declared(scope, m.varBlocks, isLocal, undefined),
        ...parameters(scope, m.varBlocks, m.returnType),
      ];
      if (scan(own, inherited, byCppName(externals(m.varBlocks)))) grew = true;
    }
    return grew;
  };
  for (const { name, methods } of [...ast.functionBlocks, ...ast.interfaces]) {
    const hiding = methods
      .map((m) => m.name.toUpperCase())
      .filter(hidesRuntimeType);
    if (hiding.length > 0) {
      renamedMethods?.set(name.toUpperCase(), new Set(hiding));
    }
  }
  if (renamedMethods !== undefined) {
    renameMethodsHidingTypes(
      ast,
      isUserDefinedType,
      libraryBlock,
      renamedMethods,
      hidingMethods,
    );
  }
  for (let round = 0; round < 8; round++) {
    let grew = false;
    for (const fb of ast.functionBlocks) {
      const all = classEntries(fb.name);
      const upper = fb.name.toUpperCase();
      const own = all.filter((e) => e.scope === upper);
      if (scan(own, byCppName(all.filter((e) => e.scope !== upper))))
        grew = true;
      if (methodLocals(fb.name, fb.methods, classEntries(fb.name))) grew = true;
    }
    for (const prog of ast.programs) {
      const upper = prog.name.toUpperCase();
      const own = declared(upper, prog.varBlocks, isMember, undefined);
      const others = [
        ...fixed(prog.methods.map((m) => m.name)),
        ...externals(prog.varBlocks),
      ];
      if (scan(own, byCppName(others))) grew = true;
      const members = [
        ...declared(upper, prog.varBlocks, isMember, undefined),
        ...others,
      ];
      if (methodLocals(prog.name, prog.methods, members)) grew = true;
    }
    // An interface's prototypes: their parameters only
    for (const itf of ast.interfaces) {
      if (methodLocals(itf.name, itf.methods, [])) grew = true;
    }
    for (const fn of ast.functions) {
      const upper = fn.name.toUpperCase();
      const own = [
        ...declared(upper, fn.varBlocks, isLocal, undefined),
        ...parameters(upper, fn.varBlocks, fn.returnType),
      ];
      if (scan(own, byCppName(externals(fn.varBlocks)))) grew = true;
    }
    for (const t of ast.types) {
      // A UNION's members share their storage; not scanned
      if (t.definition.kind !== "StructDefinition" || t.definition.isUnion) {
        continue;
      }
      const upper = t.name.toUpperCase();
      const own = t.definition.fields.flatMap((d) =>
        d.names.map((n) => ({
          written: n.toUpperCase(),
          cpp: cppOf(upper, n, d.type.name, undefined),
          scope: upper,
        })),
      );
      if (scan(own)) grew = true;
    }
    if (!grew) break;
  }
  return collisions;
}
