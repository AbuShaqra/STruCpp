// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * FB_exit (feature fb_exit): a METHOD named FB_exit on a FUNCTION_BLOCK runs
 * when `__DELETE` frees an instance, and at no other time.
 *
 * For one instance: its own FB_exit, then that of each instance it holds (in
 * declaration order, the elements of an ARRAY and the fields of a STRUCT),
 * then the same of its base block. The C++ classes of the blocks and STRUCTs
 * with such work define `__fb_exit_all`, virtual in a block, which
 * `iec_delete_exit` calls. This module holds the rules: the signature, which
 * types have work, and what a library's archive does not record.
 */

import type {
  CompilationUnit,
  FunctionBlockDeclaration,
  MethodDeclaration,
  TypeReference,
  VarDeclaration,
} from "../frontend/ast.js";
import {
  declaredLibraryName,
  libraryExit,
  libraryMemberTypes,
  varInstDeclarations,
  type FbInitPlan,
  type FbInitReporter,
} from "./fb-init.js";
import { typeNamed } from "../frontend/declaration-index.js";

/** Upper-case name of the method. */
export const FB_EXIT = "FB_EXIT";

/** The C++ member function that runs the FB_exit work of an instance. */
export const FB_EXIT_ALL = "__fb_exit_all";

/** The METHOD FB_exit `fb` declares itself, an ABSTRACT one too. */
export function ownFbExit(
  fb: FunctionBlockDeclaration,
): MethodDeclaration | undefined {
  return fb.methods.find(
    (m) => m.fromAction !== true && m.name.toUpperCase() === FB_EXIT,
  );
}

/** Feature on: FB_exit takes the BOOL VAR_INPUT bInCopyCode or nothing and returns BOOL or nothing. */
export function checkFbExitSignatures(
  ast: CompilationUnit,
  error: FbInitReporter,
): void {
  for (const fb of ast.functionBlocks) {
    const method = ownFbExit(fb);
    if (method === undefined) continue;
    const ret = method.returnType;
    if (
      ret !== undefined &&
      (ret.name.toUpperCase() !== "BOOL" ||
        ret.referenceKind !== "none" ||
        ret.arrayDimensions !== undefined)
    ) {
      error("FB_exit must return BOOL or nothing", ret.sourceSpan);
    }
    for (const block of method.varBlocks) {
      if (
        block.blockType === "VAR_OUTPUT" ||
        block.blockType === "VAR_IN_OUT"
      ) {
        error(
          `FB_exit cannot declare ${block.blockType}: __DELETE passes nothing to it and reads nothing from it`,
          block.sourceSpan,
        );
      }
      if (block.blockType !== "VAR_INPUT") continue;
      for (const decl of block.declarations) {
        for (const name of decl.names) {
          if (name.toUpperCase() !== "BINCOPYCODE") {
            error(
              `FB_exit has no input but bInCopyCode, and __DELETE has no value for '${name}'`,
              decl.sourceSpan,
            );
          } else if (
            decl.type.name.toUpperCase() !== "BOOL" ||
            decl.type.referenceKind !== "none" ||
            decl.type.arrayDimensions !== undefined
          ) {
            error("'bInCopyCode' of FB_exit must be a BOOL", decl.sourceSpan);
          }
        }
      }
    }
  }
}

/** Which blocks and STRUCTs have FB_exit work, over the declarations `types` finds. */
export class FbExitPlan {
  private readonly memo = new Map<string, boolean>();

  constructor(readonly types: FbInitPlan) {}

  /** Whether freeing an instance of block or STRUCT `name` runs an FB_exit: its class has `__fb_exit_all`. */
  needs(name: string): boolean {
    const upper = name.toUpperCase();
    const known = this.memo.get(upper);
    if (known !== undefined) return known;
    this.memo.set(upper, false);
    const result = this.computeNeeds(upper);
    this.memo.set(upper, result);
    return result;
  }

  private computeNeeds(upper: string): boolean {
    const fb = this.types.chainFbs.get(upper);
    if (fb !== undefined) {
      return (
        (this.types.isLibrary(fb)
          ? libraryExit(fb) === "recorded"
          : this.definesExit(fb)) ||
        (fb.extends !== undefined && this.needs(fb.extends))
      );
    }
    const def = this.types.structDefinition(upper);
    if (def === undefined || def.isUnion === true) return false;
    if (this.isLibraryType(upper)) return def.libraryFbExit === true;
    return def.fields.some((f) => this.holdsWork(f.type));
  }

  /** Whether block `fb` of the unit needs an `__fb_exit_all` of its own. */
  definesExit(fb: FunctionBlockDeclaration): boolean {
    return (
      ownFbExit(fb) !== undefined ||
      this.heldMembers(fb).length > 0 ||
      this.heldMethodVariables(fb).length > 0
    );
  }

  /**
   * Whether `fb`, the first block of its chain the unit declares, has no work
   * and needs an empty `__fb_exit_all`: `__DELETE` through a pointer to it then
   * runs that of a derived block. In a library any later block may derive from it.
   */
  needsRootExit(fb: FunctionBlockDeclaration, inLibrary: boolean): boolean {
    if (
      fb.isFinal ||
      this.needs(fb.name) ||
      (fb.extends !== undefined && this.isDeclared(fb.extends))
    ) {
      return false;
    }
    if (inLibrary) return true;
    this.rootsWithWork ??= new Set(
      this.types.ast.functionBlocks
        .filter((d) => d.extends !== undefined && this.definesExit(d))
        .map((d) => this.rootOf(d)),
    );
    return this.rootsWithWork.has(fb.name.toUpperCase());
  }

  private rootsWithWork: Set<string> | undefined;

  /** Whether the unit itself declares block `name`. */
  private isDeclared(name: string): boolean {
    const fb = this.types.chainFbs.get(name.toUpperCase());
    return fb !== undefined && !this.types.isLibrary(fb);
  }

  /** The upper-case name of the last block of the EXTENDS chain of `fb` the unit declares. */
  private rootOf(fb: FunctionBlockDeclaration): string {
    const seen = new Set<string>([fb.name.toUpperCase()]);
    let base = fb.extends?.toUpperCase();
    let root = fb.name.toUpperCase();
    while (base !== undefined && !seen.has(base) && this.isDeclared(base)) {
      seen.add(base);
      root = base;
      base = this.types.chainFbs.get(base)?.extends?.toUpperCase();
    }
    return root;
  }

  /** The variables of `fb` that are part of an instance and have work; a VAR_STAT belongs to all of them. */
  heldMembers(fb: FunctionBlockDeclaration): VarDeclaration[] {
    const shared = new Set(
      fb.varBlocks
        .filter((b) => b.isStatic === true)
        .flatMap((b) => b.declarations),
    );
    return this.types
      .memberDeclarations(fb)
      .filter((d) => !shared.has(d) && this.holdsWork(d.type));
  }

  /** The VAR_INST variables of `fb`'s METHODs that have work, with their METHOD. */
  heldMethodVariables(
    fb: FunctionBlockDeclaration,
  ): Array<{ method: MethodDeclaration; decl: VarDeclaration }> {
    return fb.methods.flatMap((method) =>
      varInstDeclarations(method)
        .filter((d) => this.holdsWork(d.type))
        .map((decl) => ({ method, decl })),
    );
  }

  /** Whether a variable of type `ref` stores an instance with work. */
  holdsWork(ref: TypeReference): boolean {
    const stored = this.types.storedInstance(ref);
    return stored !== undefined && this.needs(stored.name);
  }

  /**
   * What of the FB_exit work of an instance of `name` no code runs, because a
   * library does not record it: its archive is older or was built with the
   * feature off. Undefined when there is none.
   */
  unrecordedWork(name: string, seen = new Set<string>()): string | undefined {
    const upper = name.toUpperCase();
    if (seen.has(upper)) return undefined;
    seen.add(upper);
    const fb = this.types.chainFbs.get(upper);
    const ofHeld = (refs: readonly TypeReference[]): string | undefined => {
      for (const ref of refs) {
        const stored = this.types.storedInstance(ref);
        const why = stored && this.unrecordedWork(stored.name, seen);
        if (why !== undefined) return why;
      }
      return undefined;
    };
    if (fb === undefined) {
      const def = this.types.structDefinition(upper);
      if (def === undefined || def.libraryFbExit === true) return undefined;
      const held = def.fields.map((f) => f.type);
      return this.isLibraryType(upper) && held.some((t) => this.holdsWork(t))
        ? `the library does not record the FB_exit of the fields of STRUCT '${name}'`
        : ofHeld(held);
    }
    let why: string | undefined;
    if (!this.types.isLibrary(fb)) {
      why = ofHeld(this.types.storedDeclarations(fb).map((d) => d.type));
    } else if (libraryExit(fb) === "unrecorded") {
      why = `the library does not record the METHOD FB_exit of '${declaredLibraryName(fb)}'`;
    } else if (libraryExit(fb) === undefined) {
      const held = libraryMemberTypes(fb);
      why = held.some((t) => this.holdsWork(t))
        ? `the library does not record the FB_exit of the members of '${declaredLibraryName(fb)}'`
        : ofHeld(held);
    }
    return (
      why ??
      (fb.extends === undefined
        ? undefined
        : this.unrecordedWork(fb.extends, seen))
    );
  }

  /** A library block or STRUCT with FB_exit work, recorded or not, in an instance of `name`. */
  libraryWork(name: string, seen = new Set<string>()): string | undefined {
    const upper = name.toUpperCase();
    if (seen.has(upper)) return undefined;
    seen.add(upper);
    const fb = this.types.chainFbs.get(upper);
    let held: readonly TypeReference[];
    if (fb === undefined) {
      const def = this.types.structDefinition(upper);
      if (def?.libraryFbExit === true) return `STRUCT '${name}'`;
      held = (def?.fields ?? []).map((f) => f.type);
    } else if (this.types.isLibrary(fb)) {
      if (libraryExit(fb) !== undefined) {
        return `FUNCTION_BLOCK '${declaredLibraryName(fb)}'`;
      }
      held = libraryMemberTypes(fb);
    } else {
      held = this.types.storedDeclarations(fb).map((d) => d.type);
    }
    for (const ref of held) {
      const stored = this.types.storedInstance(ref);
      const found = stored && this.libraryWork(stored.name, seen);
      if (found !== undefined) return found;
    }
    return fb?.extends === undefined
      ? undefined
      : this.libraryWork(fb.extends, seen);
  }

  private isLibraryType(upper: string): boolean {
    return typeNamed(this.types.ast, upper) === undefined;
  }
}
