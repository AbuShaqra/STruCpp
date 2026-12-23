// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A METHOD or PROPERTY may name a type its interface names through an alias
 * (`HR` for `DINT`). C++ spells an elementary type and its alias differently
 * in a signature, so the block's takes the spelling of the interface.
 */

import type {
  ASTNode,
  CompilationUnit,
  FunctionBlockDeclaration,
  FunctionCallExpression,
  InterfaceDeclaration,
  MethodCallExpression,
  MethodDeclaration,
  TypeReference,
  VarDeclaration,
} from "../frontend/ast.js";
import { walkAST } from "../ast-utils.js";
import type { CompileError } from "../types.js";
import type { SymbolTables } from "./symbol-table.js";
import { isElementaryType } from "./type-registry.js";
import { typeName } from "./type-utils.js";

function isPlain(type: TypeReference): boolean {
  return (
    (type.referenceKind ?? "none") === "none" &&
    (type.referenceChain?.length ?? 0) === 0 &&
    type.arrayDimensions === undefined
  );
}

/**
 * The type a plain alias (`TYPE HR : DINT`, or of a STRING, STRUCT or
 * enumeration) stands for, followed to its end; any other type as written.
 */
export function typeThroughAliases(
  type: TypeReference,
  symbolTables: SymbolTables,
): TypeReference {
  let current = type;
  for (let depth = 0; depth < 32 && isPlain(current); depth++) {
    // An elementary type's symbol has no declaration
    const declaration = symbolTables.lookupType(current.name)?.declaration;
    const definition = declaration?.definition;
    if (definition?.kind !== "TypeReference" || !isPlain(definition)) break;
    // A subrange, as one declared in the source
    if (declaration?.librarySubrange !== undefined) break;
    current = definition;
  }
  return current;
}

/** The one name a loaded library's STRUCT or enumeration type has, from its declared or emitted name. */
export function emittedLibraryTypeName(
  name: string,
  symbolTables: SymbolTables,
): string {
  const type = symbolTables.lookupType(name)?.resolvedType;
  return type?.typeKind === "struct" || type?.typeKind === "enum"
    ? typeName(type)
    : name;
}

/** One type of a signature: a result, a VAR_INPUT, a VAR_OUTPUT or a property's. */
interface Slot {
  type: TypeReference;
  set: (type: TypeReference) => void;
  /** `METHOD.OUTPUT` of a VAR_OUTPUT. */
  output?: string;
  /** Compiled already: its spelling cannot change. */
  fixed: boolean;
  ofInterface: boolean;
  at: ASTNode;
  label: string;
}

interface Owner {
  name: string;
  methods: readonly MethodDeclaration[];
  properties: InterfaceDeclaration["properties"];
}

/** The slots of each member of `owner`, by `M.NAME`, `O.NAME` (a METHOD's outputs) or `P.NAME`. */
function memberSlots(
  owner: Owner,
  fixed: boolean,
  ofInterface: boolean,
): Map<string, Slot[]> {
  const members = new Map<string, Slot[]>();
  for (const method of owner.methods) {
    if (method.fromAction === true) continue;
    const slots: Slot[] = [];
    const outputs: Slot[] = [];
    const label = `method '${method.name}' of '${owner.name}'`;
    if (method.returnType !== undefined) {
      slots.push({
        type: method.returnType,
        set: (type) => {
          method.returnType = type;
        },
        fixed,
        ofInterface,
        at: method,
        label,
      });
    }
    for (const block of method.varBlocks) {
      if (block.blockType !== "VAR_INPUT" && block.blockType !== "VAR_OUTPUT") {
        continue;
      }
      const into = block.blockType === "VAR_INPUT" ? slots : outputs;
      for (const decl of [...block.declarations]) {
        for (const name of decl.names) {
          into.push({
            type: decl.type,
            ...(into === outputs
              ? { output: `${method.name}.${name}`.toUpperCase() }
              : {}),
            set: (type) => setParameterType(block.declarations, name, type),
            fixed,
            ofInterface,
            at: method,
            label,
          });
        }
      }
    }
    members.set(`M.${method.name.toUpperCase()}`, slots);
    members.set(`O.${method.name.toUpperCase()}`, outputs);
  }
  for (const property of owner.properties) {
    members.set(`P.${property.name.toUpperCase()}`, [
      {
        type: property.type,
        set: (type) => {
          property.type = type;
        },
        fixed,
        ofInterface,
        at: property,
        label: `property '${property.name}' of '${owner.name}'`,
      },
    ]);
  }
  return members;
}

/** Give the parameter `name` the type `type`, in a declaration of its own when it shares one. */
function setParameterType(
  declarations: VarDeclaration[],
  name: string,
  type: TypeReference,
): void {
  const at = declarations.findIndex((d) => d.names.includes(name));
  const decl = declarations[at];
  if (decl === undefined) return;
  if (decl.names.length === 1) {
    decl.type = type;
    return;
  }
  declarations.splice(
    at,
    1,
    ...decl.names.map((n) => ({
      ...decl,
      names: [n],
      type: n === name ? type : decl.type,
    })),
  );
}

/**
 * Give the METHODs and PROPERTYs of the blocks of `ast` the spelling of an
 * elementary type their interfaces use. An error where two compiled
 * libraries' interfaces spell the type of one member differently.
 */
export function alignSignatureAliases(
  ast: CompilationUnit,
  symbolTables: SymbolTables,
): CompileError[] {
  const interfaces = new Map(
    ast.interfaces.map((i) => [i.name.toUpperCase(), i]),
  );
  const blocks = new Map(
    ast.functionBlocks.map((fb) => [fb.name.toUpperCase(), fb]),
  );
  // A library's block, its METHODs as the archive records them
  const compiled = new Set<FunctionBlockDeclaration>();
  const baseOf = (
    fb: FunctionBlockDeclaration,
  ): FunctionBlockDeclaration | undefined => {
    if (fb.extends === undefined) return undefined;
    const upper = fb.extends.toUpperCase();
    const own = blocks.get(upper);
    if (own !== undefined) return own;
    const symbol = symbolTables.lookupFunctionBlock(fb.extends);
    if (symbol?.declaration === undefined) return undefined;
    const base = {
      ...symbol.declaration,
      methods: symbol.libraryMethods?.() ?? [],
    };
    blocks.set(upper, base);
    compiled.add(base);
    return base;
  };
  const slots = new Map<object, Map<string, Slot[]>>();
  const slotsOf = (
    owner: FunctionBlockDeclaration | InterfaceDeclaration,
    compiled = false,
  ): Map<string, Slot[]> => {
    let members = slots.get(owner);
    if (members === undefined) {
      const ofInterface = owner.kind === "InterfaceDeclaration";
      const fixed = compiled || (ofInterface && owner.library !== undefined);
      members = memberSlots(owner, fixed, ofInterface);
      slots.set(owner, members);
    }
    return members;
  };

  // Slots that must be spelled alike, in groups
  const groupOf = new Map<Slot, Set<Slot>>();
  const join = (a: Slot, b: Slot): void => {
    const one = groupOf.get(a) ?? new Set([a]);
    const other = groupOf.get(b) ?? new Set([b]);
    if (one === other) return;
    for (const slot of other) one.add(slot);
    for (const slot of one) groupOf.set(slot, one);
  };
  const joinMembers = (a: Slot[] | undefined, b: Slot[] | undefined): void => {
    if (a === undefined || b === undefined || a.length !== b.length) return;
    a.forEach((slot, i) => join(slot, b[i]!));
  };

  for (const fb of ast.functionBlocks) {
    // Each member with the nearest block of the chain declaring it
    const provided = new Map(slotsOf(fb));
    const seen = new Set<FunctionBlockDeclaration>([fb]);
    let base = baseOf(fb);
    while (base !== undefined && !seen.has(base)) {
      seen.add(base);
      for (const [key, members] of slotsOf(base, compiled.has(base))) {
        const nearer = provided.get(key);
        if (nearer === undefined) provided.set(key, members);
        else joinMembers(nearer, members);
      }
      base = baseOf(base);
    }
    const pending = [...(fb.implements ?? [])];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const upper = pending.pop()!.toUpperCase();
      const itf = interfaces.get(upper);
      if (itf === undefined || visited.has(upper)) continue;
      visited.add(upper);
      pending.push(...(itf.extends ?? []));
      for (const [key, members] of slotsOf(itf)) {
        joinMembers(provided.get(key), members);
      }
    }
  }

  const errors: CompileError[] = [];
  const reported = new Set<ASTNode>();
  const changedOutputs = new Set<string>();
  for (const group of new Set(groupOf.values())) {
    const all = [...group];
    const named = (slot: Slot): boolean =>
      !isElementaryType(slot.type.name.toUpperCase());
    if (all.every(named) || !all.some(named)) continue;
    const ends = all.map((s) => typeThroughAliases(s.type, symbolTables));
    const end = ends[0]!;
    // Different types, which the analysis reports, or no alias at all
    if (
      ends.some(
        (t) => !isPlain(t) || t.name.toUpperCase() !== end.name.toUpperCase(),
      )
    ) {
      continue;
    }
    const fixed = all.filter((s) => s.fixed);
    const target = fixed[0] ?? all.find((s) => s.ofInterface) ?? all[0]!;
    const other = fixed.find((s) => named(s) !== named(target));
    if (other !== undefined) {
      const own = all.find((s) => !s.fixed) ?? target;
      // One error for a method, whatever number of its types
      if (reported.has(own.at)) continue;
      reported.add(own.at);
      errors.push({
        message:
          `The ${own.label} stands for the ${target.label} and the ${other.label}, whose compiled ` +
          `libraries write its type as ${target.type.name} and ${other.type.name}: one C++ method cannot be both`,
        line: own.at.sourceSpan.startLine,
        column: own.at.sourceSpan.startCol,
        severity: "error",
        ...(own.at.sourceSpan.file !== undefined
          ? { file: own.at.sourceSpan.file }
          : {}),
      });
      continue;
    }
    for (const slot of all) {
      if (named(slot) === named(target)) continue;
      slot.set({ ...target.type, sourceSpan: slot.type.sourceSpan });
      if (slot.output !== undefined) changedOutputs.add(slot.output);
    }
  }
  copyChangedOutputs(ast, changedOutputs);
  return errors;
}

/** The calls that bind an output in `changed` (`METHOD.OUTPUT`) take it through a temporary of its new type. */
function copyChangedOutputs(
  ast: CompilationUnit,
  changed: ReadonlySet<string>,
): void {
  if (changed.size === 0) return;
  walkAST(ast, (node) => {
    let name: string;
    if (node.kind === "MethodCallExpression") {
      name = (node as MethodCallExpression).methodName;
    } else if (node.kind === "FunctionCallExpression") {
      name = (node as FunctionCallExpression).functionName.split(".").pop()!;
    } else {
      return;
    }
    const call = node as MethodCallExpression | FunctionCallExpression;
    for (const arg of call.arguments) {
      if (
        arg.isOutput &&
        changed.has(`${name}.${arg.name ?? ""}`.toUpperCase())
      ) {
        arg.inOutCopy = true;
      }
    }
  });
}
