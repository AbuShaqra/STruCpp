// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The feature bit_type: `BIT` as the type of a STRUCT member. A BIT member
 * holds a BOOL value in one bit. A run of consecutive BIT members fills bytes
 * from the least significant bit, 8 per byte; a member of another type ends
 * the run. In a UNION it is stored as a BOOL. The feature bit_variables: `BIT` as the type of a FUNCTION_BLOCK's
 * variable and of a METHOD's or PROPERTY's result, stored as a BOOL. BIT is
 * accepted nowhere else. A TYPE or POU named BIT (in the sources or a library)
 * wins in every dialect. See docs/DIALECTS.md.
 */

import type {
  CompilationUnit,
  StructDefinition,
  TypeReference,
} from "../frontend/ast.js";
import {
  FEATURES,
  featureRefusalMessage,
  type FeatureDef,
} from "../dialect.js";
import type { CompileError } from "../types.js";

function isBitName(name: string | undefined): boolean {
  return name?.toUpperCase() === "BIT";
}

/** A plain `BIT`: no array, reference or pointer level. */
function isPlainBit(ref: TypeReference): boolean {
  return (
    isBitName(ref.name) &&
    ref.arrayDimensions === undefined &&
    ref.elementTypeName === undefined &&
    (ref.referenceKind ?? "none") === "none" &&
    ref.referenceChain === undefined
  );
}

function error(ref: TypeReference, message: string): CompileError {
  const span = ref.sourceSpan;
  return {
    message,
    line: span.startLine,
    column: span.startCol,
    severity: "error",
    ...(span.file ? { file: span.file } : {}),
  };
}

/** The STRUCT and UNION definitions of the unit. */
function structs(ast: CompilationUnit): StructDefinition[] {
  const out: StructDefinition[] = [];
  for (const t of ast.types) {
    const def = t.definition;
    if (def.kind === "StructDefinition") out.push(def);
  }
  return out;
}

/** The blocks of a FUNCTION_BLOCK whose variables may be a BIT. */
const BIT_BLOCKS: readonly string[] = ["VAR", "VAR_INPUT", "VAR_OUTPUT"];

const RESULT = "BIT as the result of a METHOD or PROPERTY";

/** The types a FUNCTION_BLOCK or INTERFACE may write as BIT, with what each is. */
function blockTypes(ast: CompilationUnit): Array<[TypeReference, string]> {
  const out: Array<[TypeReference, string]> = [];
  for (const fb of ast.functionBlocks) {
    for (const block of fb.varBlocks) {
      if (!BIT_BLOCKS.includes(block.blockType)) continue;
      for (const d of block.declarations) {
        out.push([d.type, "BIT as a FUNCTION_BLOCK variable"]);
      }
    }
  }
  for (const owner of [...ast.functionBlocks, ...ast.interfaces]) {
    for (const m of owner.methods) {
      if (m.returnType !== undefined) out.push([m.returnType, RESULT]);
      if (m.fromAccessor !== true) continue;
      // The value of a PROPERTY whose accessor runs as a METHOD
      const value = m.varBlocks[0]?.declarations[0];
      if (value !== undefined) out.push([value.type, RESULT]);
    }
    for (const p of owner.properties ?? []) out.push([p.type, RESULT]);
  }
  return out;
}

/**
 * Write `BIT` where a TYPE that is a plain BIT (`TYPE AL_B : BIT`) is named,
 * and drop its own BIT. `libraryAliases` are such TYPEs of the libraries.
 */
function expandBitAliases(
  ast: CompilationUnit,
  libraryAliases: Iterable<string>,
): void {
  const own = new Set(ast.types.map((t) => t.name.toUpperCase()));
  const aliases = new Set([...libraryAliases].filter((n) => !own.has(n)));
  const definitions = new Set<TypeReference>();
  for (let found = true; found; ) {
    found = false;
    for (const t of ast.types) {
      const def = t.definition;
      if (
        def.kind === "TypeReference" &&
        !definitions.has(def) &&
        (isPlainBit(def) ||
          (aliases.has(def.name.toUpperCase()) &&
            isPlainBit({ ...def, name: "BIT" })))
      ) {
        aliases.add(t.name.toUpperCase());
        definitions.add(def);
        found = true;
      }
    }
  }
  if (aliases.size === 0) return;
  const kept = new Set(
    blockTypes(ast).flatMap(([type, what]) => (what === RESULT ? type : [])),
  );
  visitTypes(ast, (ref) => {
    if (definitions.has(ref)) return;
    if (aliases.has(ref.name.toUpperCase())) {
      // A result keeps the TYPE's name, for its default value
      if (kept.has(ref) && isPlainBit({ ...ref, name: "BIT" })) {
        ref.bitVariable = true;
        return;
      }
      ref.name = "BIT";
    }
    if (aliases.has(ref.elementTypeName?.toUpperCase() ?? "")) {
      ref.elementTypeName = "BIT";
    }
  });
  for (const def of definitions) {
    def.name = "BOOL";
    def.bitVariable = true;
  }
}

function visitTypes(root: object, on: (ref: TypeReference) => void): void {
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if ((node as TypeReference).kind === "TypeReference") {
      on(node as TypeReference);
    }
    for (const value of Object.values(node)) visit(value);
  };
  visit(root);
}

/**
 * Mark each STRUCT member of type BIT and give it the type BOOL; the same for
 * a FUNCTION_BLOCK's variables and results. With the feature off such a type
 * is refused (and still marked, so its uses add no error); with one of them
 * on, BIT written anywhere else is refused.
 */
export function lowerBitType(
  ast: CompilationUnit,
  enabled: { members: boolean; variables: boolean },
  declaredElsewhere: (nameUpper: string) => boolean,
  profilesOf: (feature: FeatureDef) => readonly string[] = () => [],
  /** Upper-cased TYPEs of the libraries that are a plain BIT. */
  libraryAliases: Iterable<string> = [],
): CompileError[] {
  const declared = [
    ...ast.types,
    ...ast.functionBlocks,
    ...ast.programs,
    ...ast.interfaces,
  ].some((d) => isBitName(d.name));
  if (declared || declaredElsewhere("BIT")) return [];
  const errors: CompileError[] = [];
  const members = new Set<TypeReference>();
  if (enabled.variables) expandBitAliases(ast, libraryAliases);
  for (const def of structs(ast)) {
    if (def.overlap) continue;
    for (const field of def.fields) {
      if (!isPlainBit(field.type) || members.has(field.type)) continue;
      members.add(field.type);
      if (!enabled.members) {
        errors.push(
          error(
            field.type,
            featureRefusalMessage(
              FEATURES.bit_type,
              `BIT as a ${def.isUnion ? "UNION" : "STRUCT"} member`,
              profilesOf(FEATURES.bit_type),
            ),
          ),
        );
      }
      field.type.name = "BOOL";
      // In a UNION it is a byte at offset 0, as a BOOL
      if (def.isUnion) field.type.bitVariable = true;
      else field.type.bit = true;
    }
  }
  if (!enabled.members && !enabled.variables) return errors;
  for (const [type, what] of blockTypes(ast)) {
    if (!isPlainBit(type)) continue;
    if (!enabled.variables) {
      const message = featureRefusalMessage(
        FEATURES.bit_variables,
        what,
        profilesOf(FEATURES.bit_variables),
      );
      errors.push(error(type, message));
    }
    type.name = "BOOL";
    type.bitVariable = true;
  }
  const places = enabled.variables
    ? "a STRUCT or UNION member, a FUNCTION_BLOCK's VAR, VAR_INPUT or VAR_OUTPUT, or a METHOD or PROPERTY result"
    : "a STRUCT or UNION member";
  visitTypes(ast, (ref) => {
    if (!isBitName(ref.name) && !isBitName(ref.elementTypeName)) return;
    errors.push(error(ref, `BIT is allowed only as the type of ${places}`));
    if (isBitName(ref.name)) ref.name = "BOOL";
    if (isBitName(ref.elementTypeName)) ref.elementTypeName = "BOOL";
  });
  return errors;
}
