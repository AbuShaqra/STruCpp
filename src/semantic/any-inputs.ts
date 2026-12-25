// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Generic inputs of user FUNCTIONs, FUNCTION_BLOCKs and METHODs:
 * `VAR_INPUT v : ANY_NUM;` (TwinCAT, CODESYS). The callee receives a
 * descriptor, `__SYSTEM.AnyType`:
 *
 *   pvalue    : POINTER TO BYTE       (its address)
 *   diSize    : DINT                  (its size, as SIZEOF gives it)
 *   typeclass : __SYSTEM.TYPE_CLASS   (the argument's type)
 *
 * Before semantic analysis each such input is retyped to the STRUCT
 * `__SYSTEM_ANYTYPE` (its generic name kept in `anyConstraint`), and every
 * argument bound to a FUNCTION's is wrapped in a call of
 * {@link ANY_ARGUMENT_CALL} (a FUNCTION_BLOCK's or METHOD's, and a store
 * `fb.v := x`, by the type checker, which knows the instance's type):
 * the type checker checks the argument against the generic type and types the
 * wrapper as the STRUCT, codegen builds the descriptor (`strucpp::iec_any`).
 * The two TYPEs are added to the unit only when used, marked `systemType`:
 * their C++ is the runtime's (iec_any.hpp), so codegen never emits them.
 *
 * Only a VAR_INPUT of a FUNCTION, FUNCTION_BLOCK or METHOD takes a generic
 * type, with no initial value; anywhere else it is refused (a PROGRAM's own
 * inputs too), and under the built-in `iec-3` profile everywhere. See
 * docs/DIALECTS.md, "Generic inputs".
 */

import type {
  ASTNode,
  CompilationUnit,
  Expression,
  FunctionCallExpression,
  FunctionDeclaration,
  TypeDeclaration,
  TypeReference,
  VarBlock,
  VariableExpression,
} from "../frontend/ast.js";
import type { StlibArchive } from "../library/library-manifest.js";
import type { CompileError } from "../types.js";
import { isEnEnoArgument, walkAST } from "../ast-utils.js";
import { parse as parseSource } from "../frontend/parser.js";
import { buildAST } from "../frontend/ast-builder.js";
import { declarationNamed } from "../frontend/declaration-index.js";
import { restoreArgumentsNamed } from "./il-accumulators.js";

/** The STRUCT an ANY input is in the callee (`__SYSTEM.AnyType`). */
export const ANY_TYPE_NAME = "__SYSTEM_ANYTYPE";

/** The enumeration of type classes (`__SYSTEM.TYPE_CLASS`). */
export const TYPE_CLASS_NAME = "__SYSTEM_TYPE_CLASS";

/** The file the source spans of the two system TYPEs name. */
export const SYSTEM_TYPES_FILE = "__SYSTEM";

/** The internal call that wraps an argument bound to an ANY input. */
export const ANY_ARGUMENT_CALL = "__SYSTEM_ANY_ARGUMENT";

/** Where a generic type is accepted, for the refusals elsewhere. */
const ONLY_INPUTS =
  "only a VAR_INPUT of a FUNCTION, FUNCTION_BLOCK or METHOD takes ANY or ANY_<type>";

/** The generic types an input may be declared with. */
export const GENERIC_INPUT_TYPES: ReadonlySet<string> = new Set([
  "ANY",
  "ANY_ELEMENTARY",
  "ANY_MAGNITUDE",
  "ANY_NUM",
  "ANY_REAL",
  "ANY_INT",
  "ANY_BIT",
  "ANY_STRING",
  "ANY_DATE",
]);

/**
 * `__SYSTEM.TYPE_CLASS`, a DWORD enumeration. 0..38 as CODESYS documents it
 * (LibDevSummary "type class"); 39..48 as its Base Interfaces `TypeClass`
 * continues the list.
 */
export const TYPE_CLASS_MEMBERS: ReadonlyArray<readonly [string, number]> = [
  ["TYPE_BOOL", 0],
  ["TYPE_BIT", 1],
  ["TYPE_BYTE", 2],
  ["TYPE_WORD", 3],
  ["TYPE_DWORD", 4],
  ["TYPE_LWORD", 5],
  ["TYPE_SINT", 6],
  ["TYPE_INT", 7],
  ["TYPE_DINT", 8],
  ["TYPE_LINT", 9],
  ["TYPE_USINT", 10],
  ["TYPE_UINT", 11],
  ["TYPE_UDINT", 12],
  ["TYPE_ULINT", 13],
  ["TYPE_REAL", 14],
  ["TYPE_LREAL", 15],
  ["TYPE_STRING", 16],
  ["TYPE_WSTRING", 17],
  ["TYPE_TIME", 18],
  ["TYPE_DATE", 19],
  ["TYPE_DATEANDTIME", 20],
  ["TYPE_TIMEOFDAY", 21],
  ["TYPE_POINTER", 22],
  ["TYPE_REFERENCE", 23],
  ["TYPE_SUBRANGE", 24],
  ["TYPE_ENUM", 25],
  ["TYPE_ARRAY", 26],
  ["TYPE_PARAMS", 27],
  ["TYPE_USERDEF", 28],
  ["TYPE_NONE", 29],
  ["TYPE_ANY", 30],
  ["TYPE_ANYBIT", 31],
  ["TYPE_ANYDATE", 32],
  ["TYPE_ANYINT", 33],
  ["TYPE_ANYNUM", 34],
  ["TYPE_ANYREAL", 35],
  ["TYPE_LAZY", 36],
  ["TYPE_LTIME", 37],
  ["TYPE_BITCONST", 38],
  ["TYPE_UXINT", 39],
  ["TYPE_XWORD", 40],
  ["TYPE_XINT", 41],
  ["TYPE_XSTRING", 42],
  ["TYPE_VARLENARRAY", 43],
  ["TYPE_ANYSTRING", 44],
  ["TYPE_VECTOR", 45],
  ["TYPE_LDATE", 46],
  ["TYPE_LDATEANDTIME", 47],
  ["TYPE_LTIMEOFDAY", 48],
];

/** The type class of each elementary type an ANY input takes. */
const ELEMENTARY_TYPE_CLASS: Readonly<Record<string, string>> = {
  BOOL: "TYPE_BOOL",
  BYTE: "TYPE_BYTE",
  WORD: "TYPE_WORD",
  DWORD: "TYPE_DWORD",
  LWORD: "TYPE_LWORD",
  __XWORD: "TYPE_LWORD",
  PVOID: "TYPE_LWORD",
  SINT: "TYPE_SINT",
  INT: "TYPE_INT",
  DINT: "TYPE_DINT",
  LINT: "TYPE_LINT",
  USINT: "TYPE_USINT",
  UINT: "TYPE_UINT",
  UDINT: "TYPE_UDINT",
  ULINT: "TYPE_ULINT",
  REAL: "TYPE_REAL",
  LREAL: "TYPE_LREAL",
  STRING: "TYPE_STRING",
  WSTRING: "TYPE_WSTRING",
  TIME: "TYPE_TIME",
  LTIME: "TYPE_LTIME",
  DATE: "TYPE_DATE",
  DT: "TYPE_DATEANDTIME",
  DATE_AND_TIME: "TYPE_DATEANDTIME",
  TOD: "TYPE_TIMEOFDAY",
  TIME_OF_DAY: "TYPE_TIMEOFDAY",
  LDATE: "TYPE_LDATE",
  LDT: "TYPE_LDATEANDTIME",
  LDATE_AND_TIME: "TYPE_LDATEANDTIME",
  LTOD: "TYPE_LTIMEOFDAY",
  LTIME_OF_DAY: "TYPE_LTIMEOFDAY",
};

/** The `__SYSTEM.TYPE_CLASS` member of an elementary type (any case), or undefined (CHAR, WCHAR). */
export function typeClassOf(elementary: string): string | undefined {
  return ELEMENTARY_TYPE_CLASS[elementary.toUpperCase()];
}

/** `name` (any case) is a generic type an input may be declared with. */
export function isGenericInputType(name: string): boolean {
  return GENERIC_INPUT_TYPES.has(name.toUpperCase());
}

/** `expr` is the wrapper of an argument bound to an ANY input. */
export function isAnyArgument(
  expr: Expression,
): expr is FunctionCallExpression & {
  anyArgument: NonNullable<FunctionCallExpression["anyArgument"]>;
} {
  return (
    expr.kind === "FunctionCallExpression" && expr.anyArgument !== undefined
  );
}

/**
 * `value` wrapped as the argument of the ANY / ANY_<type> input `input`
 * (its generic type `constraint`, upper-cased) of `callee`, as written.
 */
export function anyArgumentOf(
  value: Expression,
  constraint: string,
  input: string,
  callee: string,
): FunctionCallExpression {
  return {
    kind: "FunctionCallExpression",
    sourceSpan: value.sourceSpan,
    functionName: ANY_ARGUMENT_CALL,
    arguments: [
      {
        kind: "Argument",
        sourceSpan: value.sourceSpan,
        isOutput: false,
        value,
      },
    ],
    anyArgument: { constraint, input, callee },
  };
}

/** The ST of the two system TYPEs, parsed once per compile that uses them. */
function systemTypesSource(): string {
  const members = TYPE_CLASS_MEMBERS.map(
    ([name, value]) => `${name} := ${value}`,
  ).join(", ");
  return [
    `TYPE ${TYPE_CLASS_NAME} : DWORD (${members}); END_TYPE`,
    `TYPE ${ANY_TYPE_NAME} : STRUCT`,
    "  pvalue : POINTER TO BYTE;",
    "  diSize : DINT;",
    `  typeclass : ${TYPE_CLASS_NAME};`,
    "END_STRUCT END_TYPE",
  ].join("\n");
}

/** The two system TYPEs as declarations, marked `systemType`. */
function systemTypeDeclarations(): TypeDeclaration[] {
  const parsed = parseSource(systemTypesSource());
  if (!parsed.cst || parsed.errors.length > 0) {
    throw new Error("the __SYSTEM types do not parse");
  }
  const unit = buildAST(parsed.cst, SYSTEM_TYPES_FILE);
  for (const t of unit.types) {
    t.systemType = true;
    // Owned by no POU: TYPE_CLASS's values are written qualified only, so
    // they never clash with a value or variable of the sources' names
    t.inline = {
      variable: "",
      container: SYSTEM_TYPES_FILE,
      owner: SYSTEM_TYPES_FILE,
    };
  }
  return unit.types;
}

/** Where a generic type is written outside an input, for the refusal. */
function placeOf(blockType: VarBlock["blockType"]): string {
  return blockType === "VAR" ? "a local VAR" : `a ${blockType}`;
}

/** The parameters of a FUNCTION, in call order: name and type. */
function functionParameters(
  fn: FunctionDeclaration,
): Array<{ name: string; type: TypeReference }> {
  return fn.varBlocks
    .filter(
      (b) =>
        b.blockType === "VAR_INPUT" ||
        b.blockType === "VAR_OUTPUT" ||
        b.blockType === "VAR_IN_OUT",
    )
    .flatMap((b) =>
      b.declarations.flatMap((d) =>
        d.names.map((name) => ({ name, type: d.type })),
      ),
    );
}

/** One parameter of a callee: its generic type, when it is an ANY input. */
interface CalleeParameter {
  name: string;
  generic?: string;
}

/**
 * Lower the generic inputs of `ast`'s FUNCTIONs, FUNCTION_BLOCKs and METHODs,
 * wrap the arguments bound to a FUNCTION's (a library FUNCTION's too), and
 * refuse a generic type anywhere else. `iec3` refuses every one (the
 * built-in `iec-3` profile).
 */
export function lowerAnyInputs(
  ast: CompilationUnit,
  libraries: readonly StlibArchive[],
  iec3: boolean,
  genericInputs = true,
): CompileError[] {
  const errors: CompileError[] = [];
  const declared = new Set<string>();
  for (const list of [
    ast.types,
    ast.functionBlocks,
    ast.programs,
    ast.interfaces,
  ]) {
    for (const d of list) declared.add(d.name.toUpperCase());
  }
  for (const a of libraries) {
    for (const d of [...a.manifest.types, ...a.manifest.functionBlocks]) {
      declared.add(d.name.toUpperCase());
    }
  }
  const generic = (name: string | undefined): string | undefined => {
    if (name === undefined) return undefined;
    const upper = name.toUpperCase();
    return GENERIC_INPUT_TYPES.has(upper) && !declared.has(upper)
      ? upper
      : undefined;
  };
  const refuse = (type: TypeReference, message: string): void => {
    type.anyRefused = true;
    const { startLine, startCol, file } = type.sourceSpan;
    errors.push({
      message,
      line: startLine,
      column: startCol,
      severity: "error",
      ...(file !== undefined ? { file } : {}),
    });
  };
  let used = false;

  // A generic VAR_INPUT of a FUNCTION, FUNCTION_BLOCK or METHOD is lowered
  const lowerBlocks = (pou: string, blocks: readonly VarBlock[]): boolean => {
    let lowered = false;
    for (const block of blocks) {
      for (const decl of block.declarations) {
        const type = decl.type;
        const name = generic(type.name);
        if (name === undefined) continue;
        const what = `${block.blockType} '${decl.names.join(", ")}' of ${pou}`;
        if (!genericInputs) {
          refuse(
            type,
            iec3
              ? iec3Message(name, what)
              : `Generic input '${name}' in ${what} needs the feature generic_inputs`,
          );
        } else if (block.blockType !== "VAR_INPUT") {
          refuse(
            type,
            `Generic type '${name}' is not supported for ${what}: only a VAR_INPUT takes ANY or ANY_<type>`,
          );
        } else if (type.referenceKind !== "none") {
          refuse(
            type,
            `Generic type '${name}' cannot be referenced in ${what}: declare the input '${name}' itself`,
          );
        } else if (decl.initialValue !== undefined) {
          refuse(
            type,
            `${what} of generic type '${name}' cannot have an initial value: it takes the address of a variable at the call`,
          );
        } else {
          type.anyConstraint = name;
          type.name = ANY_TYPE_NAME;
          lowered = true;
        }
      }
    }
    if (lowered) used = true;
    return lowered;
  };
  const refuseResult = (
    pou: string,
    result: TypeReference | undefined,
  ): void => {
    const name = generic(result?.name);
    if (result === undefined || name === undefined) return;
    refuse(
      result,
      !genericInputs && iec3
        ? iec3Message(name, `the result of ${pou}`)
        : `Generic type '${name}' is not supported as the result of ${pou}: only a VAR_INPUT takes ANY or ANY_<type>`,
    );
  };

  // The FUNCTIONs' inputs
  const callees = new Map<string, CalleeParameter[]>();
  for (const fn of ast.functions) {
    if (lowerBlocks(`FUNCTION '${fn.name}'`, fn.varBlocks)) {
      callees.set(
        fn.name.toUpperCase(),
        functionParameters(fn).map((p) =>
          p.type.anyConstraint !== undefined
            ? { name: p.name, generic: p.type.anyConstraint }
            : { name: p.name },
        ),
      );
    }
    refuseResult(`FUNCTION '${fn.name}'`, fn.returnType);
  }

  // FUNCTION_BLOCKs and METHODs: their arguments are wrapped by the type
  // checker, which knows the instance's type (`wrapAnyArguments`)
  for (const fb of ast.functionBlocks) {
    lowerBlocks(`FUNCTION_BLOCK '${fb.name}'`, fb.varBlocks);
    for (const m of fb.methods) {
      lowerBlocks(`METHOD '${fb.name}.${m.name}'`, m.varBlocks);
      refuseResult(`METHOD '${fb.name}.${m.name}'`, m.returnType);
    }
  }
  for (const itf of ast.interfaces) {
    for (const m of itf.methods) {
      lowerBlocks(`METHOD '${itf.name}.${m.name}'`, m.varBlocks);
      refuseResult(`METHOD '${itf.name}.${m.name}'`, m.returnType);
    }
  }
  // A PROGRAM's own inputs are not (only its METHODs')
  for (const prg of ast.programs) {
    for (const block of prg.varBlocks) {
      for (const decl of block.declarations) {
        const name = generic(decl.type.name);
        if (name === undefined) continue;
        const what = `${block.blockType} '${decl.names.join(", ")}' of PROGRAM '${prg.name}'`;
        refuse(
          decl.type,
          !genericInputs && iec3
            ? iec3Message(name, what)
            : !genericInputs
              ? `Generic input '${name}' in ${what} needs the feature generic_inputs`
              : `Generic type '${name}' is not supported for ${what}: ${ONLY_INPUTS}`,
        );
      }
    }
    for (const m of prg.methods) {
      lowerBlocks(`METHOD '${prg.name}.${m.name}'`, m.varBlocks);
      refuseResult(`METHOD '${prg.name}.${m.name}'`, m.returnType);
    }
  }
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      const name = generic(decl.type.name);
      if (name === undefined) continue;
      const what = `${placeOf(block.blockType)} '${decl.names.join(", ")}'`;
      refuse(
        decl.type,
        !genericInputs && iec3
          ? iec3Message(name, what)
          : !genericInputs
            ? `Generic input '${name}' in ${what} needs the feature generic_inputs`
            : `Generic type '${name}' is not supported for ${what}: ${ONLY_INPUTS}`,
      );
    }
  }
  // Anything left: a STRUCT field, an ARRAY element, a property, an alias
  walkAST(ast, (node: ASTNode) => {
    if (node.kind !== "TypeReference") return;
    const type = node as TypeReference;
    if (type.anyRefused === true || type.anyConstraint !== undefined) return;
    const name = generic(type.name) ?? generic(type.elementTypeName);
    if (name === undefined) return;
    refuse(
      type,
      !genericInputs && iec3
        ? iec3Message(name, "this declaration")
        : !genericInputs
          ? `Generic input '${name}' needs the feature generic_inputs`
          : `Generic type '${name}' is not supported here: ${ONLY_INPUTS}`,
    );
  });

  // `__SYSTEM.AnyType`, `__SYSTEM.TYPE_CLASS` and `__SYSTEM.TYPE_CLASS.M`
  if (genericInputs) {
    walkAST(ast, (node: ASTNode) => {
      if (node.kind === "TypeReference") {
        const type = node as TypeReference;
        const system = systemTypeNamed(type.name);
        if (system !== undefined) {
          type.name = system;
          used = true;
        }
        const element = systemTypeNamed(type.elementTypeName);
        if (element !== undefined) {
          renameElement(type, element);
          used = true;
        }
      } else if (node.kind === "VariableExpression") {
        if (lowerTypeClassValue(node as VariableExpression)) used = true;
      }
    });
  }

  // The library FUNCTIONs with a generic input
  for (const a of libraries) {
    for (const fn of a.manifest.functions) {
      const upper = fn.name.toUpperCase();
      if (callees.has(upper)) continue;
      if (declarationNamed(ast.functions, upper) !== undefined) continue;
      const params = fn.parameters.map((p) =>
        p.anyInput === true && p.direction === "input"
          ? { name: p.name, generic: p.type.toUpperCase() }
          : { name: p.name },
      );
      if (params.some((p) => p.generic !== undefined)) {
        callees.set(upper, params);
      }
    }
  }

  // A library FUNCTION_BLOCK or INTERFACE with a generic input brings the
  // descriptor TYPE however it is reached (a field, a global, a result)
  if (
    libraries.some((a) =>
      [...a.manifest.functionBlocks, ...(a.manifest.interfaces ?? [])].some(
        (d) =>
          ("inputs" in d ? d.inputs : []).some((i) => i.anyInput === true) ||
          (d.methods ?? []).some((m) =>
            m.parameters.some((p) => p.anyInput === true),
          ),
      ),
    )
  ) {
    used = true;
  }

  // The arguments bound to a generic input (of a library FUNCTION under iec-3 too)
  if (callees.size > 0) {
    // A descriptor is of the variable written, not of a copy
    restoreArgumentsNamed(
      ast,
      new Set(
        [...callees.values()]
          .flat()
          .flatMap((p) =>
            p.generic === undefined ? [] : [p.name.toUpperCase()],
          ),
      ),
    );
    walkAST(ast, (node: ASTNode) => {
      if (node.kind !== "FunctionCallExpression") return;
      const call = node as FunctionCallExpression;
      if (call.anyArgument !== undefined || call.instance !== undefined) return;
      const params = callees.get(call.functionName.toUpperCase());
      if (params === undefined) return;
      // A named argument claims its slot; positionals fill the rest in
      // declaration order, as codegen's bindArgumentsByName binds them
      const claimed = new Set(
        call.arguments.flatMap((a) => {
          const name = a.name?.toUpperCase();
          return name === undefined || isEnEnoArgument(a) ? [] : [name];
        }),
      );
      const free = params.filter((p) => !claimed.has(p.name.toUpperCase()));
      let position = 0;
      for (const arg of call.arguments) {
        const argName = arg.name?.toUpperCase();
        if (isEnEnoArgument(arg)) continue;
        const param =
          argName !== undefined
            ? params.find((p) => p.name.toUpperCase() === argName)
            : free[position];
        if (argName === undefined) position++;
        if (param?.generic === undefined || arg.isOutput) continue;
        if (isAnyArgument(arg.value)) continue;
        arg.value = anyArgumentOf(
          arg.value,
          param.generic,
          param.name,
          call.functionName,
        );
        used = true;
      }
    });
  }

  if (used) {
    const have = new Set(ast.types.map((t) => t.name.toUpperCase()));
    const missing = systemTypeDeclarations().filter(
      (t) => !have.has(t.name.toUpperCase()),
    );
    ast.types.unshift(...missing);
  }
  return errors;
}

/**
 * `__SYSTEM.AnyType`, `__SYSTEM.TYPE_CLASS` and `__SYSTEM.TYPE_CLASS.M` (or
 * `#M`) in a `--test` file, lowered as in the sources. Only when the sources
 * declare the two TYPEs (`declared`), which a test file cannot add: otherwise
 * each use is refused, and the errors returned.
 */
export function lowerTestFileSystemNames(
  testFile: object,
  declared: boolean,
): CompileError[] {
  const errors: CompileError[] = [];
  const refuse = (
    name: string,
    node: TypeReference | VariableExpression,
  ): void => {
    const { startLine, startCol, file } = node.sourceSpan;
    errors.push({
      message: `'${name}' is available in a test file only when the sources use an ANY input or any __SYSTEM type`,
      line: startLine,
      column: startCol,
      severity: "error",
      ...(file !== undefined ? { file } : {}),
    });
  };
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const kind = (node as { kind?: unknown }).kind;
    if (kind === "TypeReference") {
      const type = node as TypeReference;
      const named = systemTypeNamed(type.name);
      const element = systemTypeNamed(type.elementTypeName);
      if (!declared) {
        const system =
          named ??
          element ??
          internalSystemType(type.name, type.elementTypeName);
        if (system !== undefined) refuse(systemSpelling(system), type);
      } else {
        type.name = named ?? type.name;
        if (element !== undefined) renameElement(type, element);
      }
    } else if (kind === "VariableExpression") {
      const expr = node as VariableExpression;
      if (!declared) {
        if (
          expr.name.toUpperCase() === "__SYSTEM" &&
          expr.fieldAccess.length > 0
        ) {
          const system = systemTypeNamed(`__SYSTEM.${expr.fieldAccess[0]!}`);
          if (system !== undefined) refuse(systemSpelling(system), expr);
        } else if (expr.name.toUpperCase() === TYPE_CLASS_NAME) {
          // `__SYSTEM_TYPE_CLASS#M`, the internal spelling
          refuse(systemSpelling(TYPE_CLASS_NAME), expr);
        }
      } else {
        lowerTypeClassValue(expr);
      }
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(testFile);
  return errors;
}

/** The internal system type name among `names` (any case), or undefined. */
function internalSystemType(
  ...names: ReadonlyArray<string | undefined>
): string | undefined {
  for (const name of names) {
    const upper = name?.toUpperCase();
    if (upper === ANY_TYPE_NAME || upper === TYPE_CLASS_NAME) return upper;
  }
  return undefined;
}

/** `__SYSTEM.AnyType` or `__SYSTEM.TYPE_CLASS`, for the internal name of one. */
function systemSpelling(internal: string): string {
  return internal === ANY_TYPE_NAME
    ? "__SYSTEM.AnyType"
    : "__SYSTEM.TYPE_CLASS";
}

/** The iec-3 refusal of a generic type written in a user POU. */
function iec3Message(name: string, what: string): string {
  return `Generic type '${name}' in ${what} is not IEC 61131-3 Ed. 3: ANY and ANY_<type> type only the standard functions' inputs`;
}

/** Rename an ARRAY's element type, also inside the name of an ARRAY written in place. */
function renameElement(type: TypeReference, element: string): void {
  const old = type.elementTypeName ?? "";
  if (type.name.endsWith(`_${old}`)) {
    type.name = type.name.slice(0, -old.length) + element;
  }
  type.elementTypeName = element;
}

/** The internal name of `__SYSTEM.AnyType` / `__SYSTEM.TYPE_CLASS` (any case), or undefined. */
function systemTypeNamed(name: string | undefined): string | undefined {
  switch (name?.toUpperCase()) {
    case "__SYSTEM.ANYTYPE":
      return ANY_TYPE_NAME;
    case "__SYSTEM.TYPE_CLASS":
      return TYPE_CLASS_NAME;
    default:
      return undefined;
  }
}

/** `__SYSTEM.TYPE_CLASS.M` as the enumeration value `__SYSTEM_TYPE_CLASS#M`. */
function lowerTypeClassValue(expr: VariableExpression): boolean {
  if (
    expr.name.toUpperCase() !== "__SYSTEM" ||
    expr.fieldAccess.length !== 2 ||
    expr.fieldAccess[0]!.toUpperCase() !== "TYPE_CLASS" ||
    expr.subscripts.length > 0 ||
    expr.isDereference
  ) {
    return false;
  }
  const member = expr.fieldAccess[1]!;
  expr.name = TYPE_CLASS_NAME;
  expr.fieldAccess = [member];
  expr.accessChain = [{ kind: "field", name: member }];
  expr.typedLiteral = true;
  return true;
}
