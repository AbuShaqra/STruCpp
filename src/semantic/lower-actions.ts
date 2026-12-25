// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Lower ACTION blocks to methods of their owner.
 *
 *   PROGRAM MAIN ... ACTION Count: n := n + 1; END_ACTION END_PROGRAM
 *   ACTION MAIN.Count: n := n + 1; END_ACTION
 *     →  METHOD PUBLIC Count  n := n + 1;  END_METHOD   (fromAction: true)
 *
 * Each action becomes a parameterless, value-less PUBLIC METHOD of its
 * PROGRAM or FUNCTION_BLOCK, marked `fromAction`, so scope, calls (`Name()`,
 * `THIS.Name()`, `inst.Name()`), strict checks and code generation treat it
 * as any other method. Compilation calls this once on the merged unit, so a
 * top-level `ACTION Owner.Name` finds an owner declared in another file.
 *
 * An action is not part of the OOP surface: it cannot override or be
 * overridden (but see feature action_override), and it never implements an INTERFACE method (the analyzer's
 * interface check skips `fromAction` methods).
 */

import type {
  ActionDeclaration,
  CompilationUnit,
  FunctionBlockDeclaration,
  MethodDeclaration,
  ProgramDeclaration,
  VarBlock,
} from "../frontend/ast.js";
import type { LibraryFBEntry } from "../library/library-manifest.js";
import { FEATURES } from "../dialect.js";
import type { CompileError } from "../types.js";
import { acceptedWith } from "./feature-hints.js";
import { declarationNamed } from "../frontend/declaration-index.js";

/** A library's FUNCTION_BLOCK; the base of one is looked up from its library. */
export type LibraryBaseLookup = (
  upper: string,
  fromLibrary?: string,
  fromBlock?: string,
) => (LibraryFBEntry & { library: string }) | undefined;

/** A base block, of the sources or a library, as the inheritance checks read it. */
interface BaseBlock {
  name: string;
  methods: ReadonlyArray<{
    name: string;
    fromAction: boolean;
    /** It has a result or parameters, which an ACTION cannot have. */
    returnsOrTakes: boolean;
  }>;
  declares(upper: string): boolean;
}

type Owner = ProgramDeclaration | FunctionBlockDeclaration;

function error(
  message: string,
  span: { startLine: number; startCol: number; file?: string },
): CompileError {
  return {
    message,
    line: span.startLine,
    column: span.startCol,
    severity: "error",
    ...(span.file !== undefined ? { file: span.file } : {}),
  };
}

function declaresVariable(blocks: readonly VarBlock[], upper: string): boolean {
  return blocks.some((block) =>
    block.declarations.some((decl) =>
      decl.names.some((n) => n.toUpperCase() === upper),
    ),
  );
}

/** Whether `blocks` declare `upper` as a variable a derived block has too: one not PRIVATE. */
const passesOn = (blocks: readonly VarBlock[], upper: string): boolean =>
  declaresVariable(
    blocks.filter((b) => b.access?.[0] !== "PRIVATE"),
    upper,
  );

/** The FUNCTION_BLOCKs `fb` extends, nearest first (stops on a cycle). */
function baseChain(
  fb: FunctionBlockDeclaration,
  fbs: ReadonlyMap<string, FunctionBlockDeclaration>,
  libraryBase: LibraryBaseLookup | undefined,
): BaseBlock[] {
  const chain: BaseBlock[] = [];
  const seen = new Set<string>([fb.name.toUpperCase()]);
  let next = fb.extends;
  while (next !== undefined) {
    const upper = next.toUpperCase();
    if (seen.has(upper)) break;
    seen.add(upper);
    const base = fbs.get(upper);
    if (!base) {
      chain.push(...libraryChain(upper, libraryBase));
      break;
    }
    chain.push({
      name: base.name,
      methods: base.methods
        .filter((m) => m.visibility !== "PRIVATE")
        .map((m) => ({
          name: m.name,
          fromAction: m.fromAction === true,
          returnsOrTakes: returnsOrTakes(m),
        })),
      declares: (name) => passesOn(base.varBlocks, name),
    });
    next = base.extends;
  }
  return chain;
}

/** Library block `name` and the blocks it extends. */
function libraryChain(
  name: string,
  libraryBase: LibraryBaseLookup | undefined,
): BaseBlock[] {
  const chain: BaseBlock[] = [];
  const seen = new Set<string>();
  let library: string | undefined;
  let from: string | undefined;
  let next: string | undefined = name;
  while (next !== undefined && !seen.has(next)) {
    seen.add(next);
    const block: ReturnType<LibraryBaseLookup> = libraryBase?.(
      next,
      library,
      from,
    );
    if (block === undefined) break;
    const variables = new Set(
      [
        ...block.inputs,
        ...block.outputs,
        ...block.inouts,
        ...(block.locals ?? []).filter((v) => v.access !== "PRIVATE"),
      ].map((v) => v.name.toUpperCase()),
    );
    chain.push({
      name: block.name,
      methods: (block.methods ?? [])
        .filter((m) => m.visibility !== "PRIVATE")
        .map((m) => ({
          name: m.name,
          fromAction: m.fromAction === true,
          returnsOrTakes: m.returnType !== undefined || m.parameters.length > 0,
        })),
      declares: (upper) => variables.has(upper),
    });
    library = block.library;
    from = next;
    next = block.extends?.toUpperCase();
  }
  return chain;
}

function lowerOne(
  owner: Owner,
  action: ActionDeclaration,
  errors: CompileError[],
): void {
  const upper = action.name.toUpperCase();
  const existing = declarationNamed(owner.methods, upper);
  if (existing) {
    errors.push(
      error(
        existing.fromAction === true
          ? `ACTION ${action.name} is defined twice for ${owner.name}`
          : `ACTION ${action.name} has the same name as a METHOD of ${owner.name}`,
        action.sourceSpan,
      ),
    );
    return;
  }
  if (declaresVariable(owner.varBlocks, upper)) {
    errors.push(
      error(
        `ACTION ${action.name} has the same name as a variable of ${owner.name}`,
        action.sourceSpan,
      ),
    );
    return;
  }
  const method: MethodDeclaration = {
    kind: "MethodDeclaration",
    sourceSpan: action.sourceSpan,
    name: action.name,
    visibility: "PUBLIC",
    isAbstract: false,
    isFinal: false,
    isOverride: false,
    varBlocks: [],
    body: action.body,
    fromAction: true,
  };
  owner.methods.push(method);
}

/** The METHOD has a result or parameters, which an ACTION cannot have. */
function returnsOrTakes(method: MethodDeclaration): boolean {
  return (
    method.returnType !== undefined ||
    method.varBlocks.some((b) =>
      ["VAR_INPUT", "VAR_OUTPUT", "VAR_IN_OUT"].includes(b.blockType),
    )
  );
}

/**
 * Inheritance checks once every action is lowered: without `overrides` a base
 * action is never overridden (by a METHOD or an ACTION), and an action does not
 * take the name of an inherited METHOD; never that of an inherited variable.
 */
function checkInheritance(
  unit: CompilationUnit,
  fbs: ReadonlyMap<string, FunctionBlockDeclaration>,
  overrides: boolean,
  errors: CompileError[],
  libraryBase: LibraryBaseLookup | undefined,
): void {
  for (const fb of unit.functionBlocks) {
    const chain = baseChain(fb, fbs, libraryBase);
    if (chain.length === 0) continue;
    for (const method of fb.methods) {
      const upper = method.name.toUpperCase();
      let inherited:
        | { base: BaseBlock; m: BaseBlock["methods"][number] }
        | undefined;
      for (const base of chain) {
        const m = declarationNamed(base.methods, upper);
        if (m) {
          inherited = { base, m };
          break;
        }
      }
      if (
        inherited !== undefined &&
        overrides &&
        (method.fromAction === true || inherited.m.fromAction) &&
        !returnsOrTakes(method) &&
        !inherited.m.returnsOrTakes
      ) {
        continue;
      }
      if (inherited !== undefined && inherited.m.fromAction) {
        const kind = method.fromAction === true ? "an ACTION" : "a METHOD";
        const refused = error(
          `ACTION ${inherited.m.name} of ${inherited.base.name} cannot be overridden by ${kind} of ${fb.name}`,
          method.sourceSpan,
        );
        if (
          !overrides &&
          !returnsOrTakes(method) &&
          !inherited.m.returnsOrTakes
        ) {
          refused.suggestion = acceptedWith(FEATURES.action_override);
        }
        errors.push(refused);
      } else if (method.fromAction === true && inherited) {
        errors.push(
          error(
            `ACTION ${method.name} has the same name as a METHOD of ${fb.name}`,
            method.sourceSpan,
          ),
        );
      } else if (
        method.fromAction === true &&
        chain.some((base) => base.declares(upper))
      ) {
        errors.push(
          error(
            `ACTION ${method.name} has the same name as a variable of ${fb.name}`,
            method.sourceSpan,
          ),
        );
      }
    }
  }
}

/**
 * Append every ACTION of `unit` (in-POU and top-level) to its owner's
 * `methods` as a `fromAction` method. Mutates `unit`. Returns the owner and
 * name errors it found; an action with an error is not lowered.
 */
export function lowerActions(
  unit: CompilationUnit,
  overrides = false,
  libraryBase?: LibraryBaseLookup,
): CompileError[] {
  const errors: CompileError[] = [];
  const owners = new Map<string, Owner>();
  const fbs = new Map<string, FunctionBlockDeclaration>();
  for (const program of unit.programs) {
    owners.set(program.name.toUpperCase(), program);
  }
  for (const fb of unit.functionBlocks) {
    owners.set(fb.name.toUpperCase(), fb);
    fbs.set(fb.name.toUpperCase(), fb);
  }

  for (const owner of owners.values()) {
    for (const action of owner.actions) lowerOne(owner, action, errors);
  }
  for (const action of unit.actions) {
    const ownerName = action.owner ?? "";
    const owner = owners.get(ownerName.toUpperCase());
    if (!owner) {
      errors.push(
        error(
          `ACTION ${ownerName}.${action.name}: ${ownerName} is not a PROGRAM or FUNCTION_BLOCK of this program`,
          action.sourceSpan,
        ),
      );
      continue;
    }
    lowerOne(owner, action, errors);
  }

  checkInheritance(unit, fbs, overrides, errors, libraryBase);
  return errors;
}
