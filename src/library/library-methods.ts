// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Method declarations of a library function block, and declarations of a
 * library function, rebuilt from their manifest entries so a consumer binds
 * `inst.M(...)` and `F(...)` arguments as for local ones.
 */

import type {
  LibraryFBEntry,
  LibraryFunctionEntry,
  LibraryInterfaceEntry,
  LibraryMethodEntry,
  LibraryVarType,
} from "./library-manifest.js";
import type { CstNode } from "chevrotain";
import type {
  CompilationUnit,
  DeclaredAccess,
  Expression,
  FunctionDeclaration,
  InterfaceDeclaration,
  MethodDeclaration,
  TypeReference,
  Visibility,
} from "../frontend/ast.js";
import { parse } from "../frontend/parser.js";
import { buildAST as buildParsed } from "../frontend/ast-builder.js";
import { lowerDefaultStringLength } from "../semantic/string-default-length.js";
import { ANY_TYPE_NAME } from "../semantic/any-inputs.js";
import { readArchivedConversions } from "../semantic/bit-conversions.js";

/** The declarations of an archive's text. */
function buildAST(cst: CstNode): CompilationUnit {
  const unit = buildParsed(cst);
  readArchivedConversions(unit);
  return unit;
}

const REFERENCE_SPELLING = {
  pointer_to: "POINTER TO ",
  ref_to: "REF_TO ",
  reference_to: "REFERENCE TO ",
} as const;

/** `name` with a STRING / WSTRING length, when there is one. */
function withLength(name: string, length: number | string | undefined): string {
  return length === undefined ? name : `${name}(${String(length)})`;
}

/** The ST spelling of a manifest variable type. */
function typeText(v: LibraryVarType): string {
  const levels = v.referenceChain ?? (v.referenceKind ? [v.referenceKind] : []);
  const prefix = levels
    .map((k) => (k === "none" ? "" : REFERENCE_SPELLING[k]))
    .join("");
  if (v.arrayDimensions && v.arrayDimensions.length > 0) {
    const dims = v.arrayDimensions.map((d) => `${d.start}..${d.end}`);
    const elemPrefix = (v.elementReferenceChain ?? [])
      .map((k) => (k === "none" ? "" : REFERENCE_SPELLING[k]))
      .join("");
    return `${prefix}ARRAY[${dims.join(", ")}] OF ${elemPrefix}${withLength(v.elementTypeName ?? v.type, v.elementMaxLength)}`;
  }
  return `${prefix}${withLength(v.type, v.maxLength)}`;
}

/**
 * An ARRAY[*] parameter's element length, which its spelled type name
 * (`__VLA_1D_STRING`) cannot carry, onto the parsed declarations.
 */
function applyElementLengths(
  blocks: ReadonlyArray<{
    declarations: ReadonlyArray<{ names: string[]; type: TypeReference }>;
  }>,
  params: ReadonlyArray<{ name: string; elementMaxLength?: number | string }>,
): void {
  for (const block of blocks) {
    for (const decl of block.declarations) {
      const upper = decl.names[0]?.toUpperCase();
      const length = params.find(
        (p) => p.name.toUpperCase() === upper,
      )?.elementMaxLength;
      if (length !== undefined && /^__VLA_/i.test(decl.type.name)) {
        decl.type.elementMaxLength = length;
      }
    }
  }
}

const BLOCK_OF = {
  input: "VAR_INPUT",
  output: "VAR_OUTPUT",
  inout: "VAR_IN_OUT",
} as const;

/** The C++ name `entry` records onto `method`, when it differs. */
function withCppName(
  method: MethodDeclaration,
  entry: LibraryMethodEntry | undefined,
): void {
  const cppName = entry?.cppName;
  if (typeof cppName === "string" && cppName !== method.name) {
    method.cppName = cppName;
  }
}

/** What the interface result of `entry` may refer to, onto `method`. */
function withResultReferences(
  method: MethodDeclaration,
  entry: LibraryMethodEntry | undefined,
): void {
  if (Array.isArray(entry?.resultRefersTo) && method.returnType !== undefined) {
    method.returnType.resultRefersTo = entry.resultRefersTo;
  }
}

/** Set each parsed parameter name to the spelling its manifest entry records (the first match). */
function respellParameters(
  pou: Pick<MethodDeclaration, "varBlocks">,
  params: ReadonlyArray<{ name: string }>,
): void {
  const spelling = new Map<string, string>();
  for (const p of params) {
    const upper = p.name.toUpperCase();
    if (!spelling.has(upper)) spelling.set(upper, p.name);
  }
  for (const block of pou.varBlocks) {
    for (const decl of block.declarations) {
      decl.names = decl.names.map((n) => spelling.get(n.toUpperCase()) ?? n);
    }
  }
}

/** Each `anyInput` parameter typed as the descriptor it holds, its generic type kept (any-inputs.ts). */
function lowerAnyParameters(
  method: Pick<MethodDeclaration, "varBlocks">,
  params: ReadonlyArray<{ name: string; anyInput?: true }>,
): void {
  const generic = new Set(
    params.filter((p) => p.anyInput === true).map((p) => p.name.toUpperCase()),
  );
  if (generic.size === 0) return;
  for (const block of method.varBlocks) {
    if (block.blockType !== "VAR_INPUT") continue;
    for (const decl of block.declarations) {
      if (!generic.has(decl.names[0]?.toUpperCase() ?? "")) continue;
      decl.type.anyConstraint = decl.type.name.toUpperCase();
      decl.type.name = ANY_TYPE_NAME;
    }
  }
}

/** `VAR_IN_OUT` with its read-only qualifier when the manifest records one. */
function parameterBlock(p: {
  direction: "input" | "output" | "inout";
  readOnly?: true;
}): string {
  return p.direction === "inout" && p.readOnly === true
    ? "VAR_IN_OUT CONSTANT"
    : BLOCK_OF[p.direction];
}

/** The ST text of a method prototype from its manifest entry. */
function methodSource(m: LibraryMethodEntry): string {
  const ret = m.returnType ? ` : ${typeText(m.returnType)}` : "";
  const params = m.parameters.map(
    (p) =>
      `${parameterBlock(p)} ${p.name} : ${typeText(p)}` +
      `${p.initialValue !== undefined ? ` := ${p.initialValue}` : ""}; END_VAR`,
  );
  return [
    `METHOD ${m.internal === true ? "INTERNAL" : (m.visibility ?? "")} ${m.name}${ret}`,
    ...params,
    "END_METHOD",
  ].join("\n");
}

/**
 * A library INTERFACE as a declaration, marked with its `library`; undefined
 * when its signatures do not parse. A STRING written without a length gets
 * `stringDefaultLength`, the library's own.
 */
function recordedAccess(
  entry: { visibility?: Visibility; internal?: true } | undefined,
): { visibility: Visibility; internal?: true } {
  return entry?.internal === true
    ? { visibility: "PUBLIC", internal: true }
    : { visibility: entry?.visibility ?? "PUBLIC" };
}

export function libraryInterfaceDeclaration(
  itf: LibraryInterfaceEntry,
  library: string,
  stringDefaultLength?: number,
): InterfaceDeclaration | undefined {
  const bases =
    itf.extends !== undefined && itf.extends.length > 0
      ? ` EXTENDS ${itf.extends.join(", ")}`
      : "";
  const properties = (itf.properties ?? []).map((p) =>
    [
      `PROPERTY ${p.name} : ${typeText(p.type)}`,
      ...(p.get === true ? ["GET", "END_GET"] : []),
      ...(p.set === true ? ["SET", "END_SET"] : []),
      "END_PROPERTY",
    ].join("\n"),
  );
  const source = [
    `INTERFACE ${itf.cppName ?? itf.name}${bases}`,
    ...itf.methods.map(methodSource),
    ...properties,
    "END_INTERFACE",
    "",
  ].join("\n");
  try {
    const parsed = parse(source);
    if (parsed.errors.length > 0 || parsed.cst === null) return undefined;
    const declared = buildAST(parsed.cst).interfaces[0];
    if (declared === undefined) return undefined;
    declared.methods.forEach((method, i) => {
      applyElementLengths(method.varBlocks, itf.methods[i]?.parameters ?? []);
      respellParameters(method, itf.methods[i]?.parameters ?? []);
      lowerAnyParameters(method, itf.methods[i]?.parameters ?? []);
      withCppName(method, itf.methods[i]);
      withResultReferences(method, itf.methods[i]);
      Object.assign(method, recordedAccess(itf.methods[i]));
      // The library was compiled with the feature this form needs
      delete method.prototypeAccess;
    });
    declared.properties.forEach((property, i) => {
      const entry = itf.properties?.[i];
      const accessor = (
        visibility: Visibility | undefined,
        internal: true | undefined,
      ): DeclaredAccess | undefined =>
        visibility && {
          specifier: internal === true ? "INTERNAL" : visibility,
          span: property.sourceSpan,
        };
      const getterAccess = accessor(entry?.getVisibility, entry?.getInternal);
      const setterAccess = accessor(entry?.setVisibility, entry?.setInternal);
      Object.assign(property, recordedAccess(entry), {
        ...(getterAccess !== undefined ? { getterAccess } : {}),
        ...(setterAccess !== undefined ? { setterAccess } : {}),
      });
    });
    if (stringDefaultLength !== undefined) {
      lowerDefaultStringLength(declared.methods, stringDefaultLength);
    }
    declared.library = library;
    return declared;
  } catch {
    return undefined;
  }
}

/**
 * The methods `fb` lists, as declarations without bodies; undefined when the
 * archive predates method lists or the signatures do not parse. A STRING
 * written without a length gets `stringDefaultLength`, the library's own.
 */
export function libraryMethodDeclarations(
  fb: LibraryFBEntry,
  stringDefaultLength?: number,
): MethodDeclaration[] | undefined {
  if (fb.methods === undefined) return undefined;
  if (fb.methods.length === 0) return [];
  const methods = fb.methods.map(methodSource);
  const source = `FUNCTION_BLOCK ${fb.cppName ?? fb.name}\n${methods.join("\n")}\nEND_FUNCTION_BLOCK\n`;
  try {
    const parsed = parse(source);
    if (parsed.errors.length > 0 || parsed.cst === null) return undefined;
    const declared = buildAST(parsed.cst).functionBlocks[0]?.methods;
    declared?.forEach((method, i) => {
      applyElementLengths(method.varBlocks, fb.methods?.[i]?.parameters ?? []);
      respellParameters(method, fb.methods?.[i]?.parameters ?? []);
      lowerAnyParameters(method, fb.methods?.[i]?.parameters ?? []);
      withCppName(method, fb.methods?.[i]);
      withResultReferences(method, fb.methods?.[i]);
      if (fb.methods?.[i]?.fromAction === true) method.fromAction = true;
      if (fb.methods?.[i]?.isFinal === true) method.isFinal = true;
      if (fb.methods?.[i]?.isAbstract === true) method.isAbstract = true;
    });
    if (declared !== undefined && stringDefaultLength !== undefined) {
      lowerDefaultStringLength(declared, stringDefaultLength);
    }
    return declared;
  } catch {
    return undefined;
  }
}

/**
 * `fn` as a declaration without a body, its parameters in manifest order (the
 * order of its C++ parameter list); undefined when the signature does not parse.
 * A STRING written without a length gets `stringDefaultLength`, the library's own.
 */
export function libraryFunctionDeclaration(
  fn: LibraryFunctionEntry,
  stringDefaultLength?: number,
): FunctionDeclaration | undefined {
  const blockOf = {
    input: "VAR_INPUT",
    output: "VAR_OUTPUT",
    inout: "VAR_IN_OUT",
  };
  // Every recorded level and ARRAY shape is spelled (older archives record
  // only REFERENCE TO), so a POINTER TO STRING(n) is not read as a STRING.
  const params = fn.parameters.map(
    (p) =>
      `${p.direction === "inout" && p.readOnly === true ? "VAR_IN_OUT CONSTANT" : blockOf[p.direction]} ${p.name} : ${typeText(p)}` +
      `${p.initialValue !== undefined ? ` := ${p.initialValue}` : ""}; END_VAR`,
  );
  const source = [
    `FUNCTION ${fn.name}${fn.returnType !== undefined ? ` : ${fn.returnType}` : ""}`,
    ...params,
    "END_FUNCTION",
  ].join("\n");
  try {
    const parsed = parse(source);
    if (parsed.errors.length > 0 || parsed.cst === null) return undefined;
    const declared = buildAST(parsed.cst).functions[0];
    if (declared !== undefined) {
      applyElementLengths(declared.varBlocks, fn.parameters);
      respellParameters(declared, fn.parameters);
    }
    if (declared !== undefined && stringDefaultLength !== undefined) {
      lowerDefaultStringLength(declared, stringDefaultLength);
    }
    return declared;
  } catch {
    return undefined;
  }
}

/**
 * The default an alias TYPE of a library records (`defaultValue`, ST text),
 * as an expression; undefined when it does not parse.
 */
export function libraryTypeDefault(
  typeName: string,
  baseType: string,
  text: string,
): Expression | undefined {
  try {
    const parsed = parse(
      `TYPE ${typeName} : ${baseType} := ${text}; END_TYPE\n`,
    );
    if (parsed.errors.length > 0 || parsed.cst === null) return undefined;
    return buildAST(parsed.cst).types[0]?.defaultValue;
  } catch {
    return undefined;
  }
}
