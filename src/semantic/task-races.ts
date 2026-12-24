// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * File-level globals two tasks of a threaded build use at the same time.
 * Only a CONFIGURATION global has a lock. Reported is what is certain: a
 * value of several words (STRING, STRUCT, ARRAY) one task stores and another
 * reads or stores, each by a path known here, and a function block instance
 * both tasks run with a body that stores into it.
 */

import type {
  CompilationUnit,
  TypeDefinition,
  TypeReference,
  VarDeclaration,
} from "../frontend/ast.js";
import { declarationNamed } from "../frontend/declaration-index.js";
import type { ProjectModel } from "../project-model.js";
import { CallReadTracer, type ProgramRun } from "./call-reads.js";
import type { GlobalAccess } from "./fb-init-stores.js";

/** A global two tasks use without a lock. */
export interface TaskRace {
  name: string;
  decl: VarDeclaration;
  /** The task that stores into it, and another that uses it. */
  writer: string;
  other: string;
  /** Both run the function block instance the global is. */
  instance: boolean;
}

/** A value of `type` at `path` is a STRING, STRUCT or ARRAY of the sources. */
function severalWordsAt(
  ast: CompilationUnit,
  type: TypeReference,
  path: readonly string[],
): boolean {
  let at: TypeReference | undefined = type;
  let subscripts = 0;
  const steps = [...path];
  for (let depth = 0; depth < 64 && at !== undefined; depth++) {
    if ((at.referenceKind ?? "none") !== "none") return false;
    const def: TypeDefinition | undefined = declarationNamed(
      ast.types,
      at.name.toUpperCase(),
    )?.definition;
    const rank: number | undefined =
      at.arrayDimensions?.length ??
      (def?.kind === "ArrayDefinition" ? def.dimensions.length : undefined);
    if (rank !== undefined) {
      if (steps.length === 0) return true;
      if (steps.shift()!.startsWith(".")) return false;
      if (++subscripts < rank) continue;
      subscripts = 0;
      if (at.arrayDimensions === undefined) {
        at = def?.kind === "ArrayDefinition" ? def.elementType : undefined;
      } else if (at.elementReferenceChain !== undefined) {
        return false;
      } else {
        const { elementTypeName } = at;
        if (elementTypeName === undefined) return false;
        at = { ...at, name: elementTypeName };
        delete at.arrayDimensions;
        delete at.elementTypeName;
      }
      continue;
    }
    if (def?.kind === "TypeReference") {
      at = def;
      continue;
    }
    if (def?.kind === "StructDefinition") {
      const field = steps.shift();
      if (field === undefined) return true;
      at = def.fields.find((f) =>
        f.names.some((n) => `.${n.toUpperCase()}` === field),
      )?.type;
      continue;
    }
    return steps.length === 0 && /^W?STRING$/i.test(at.name);
  }
  return false;
}

/** Whether `a` and `b` certainly reach one value: every index known and equal. */
function meet(a: readonly string[], b: readonly string[]): boolean {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] === "*" || a[i] !== b[i]) return false;
  }
  return !(a.length > n ? a : b).includes("*");
}

/** The file-level globals two tasks of a CONFIGURATION use without a lock. */
export function unlockedTaskRaces(
  ast: CompilationUnit,
  model: ProjectModel,
): TaskRace[] {
  const globals = new Map<string, { name: string; decl: VarDeclaration }>();
  const owner = new Map<string, string>();
  for (const block of ast.globalVarBlocks) {
    if (block.isConstant) continue;
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        const upper = name.toUpperCase();
        globals.set(upper, { name, decl });
        owner.set(upper, upper);
        for (const alias of decl.listAliases ?? []) {
          if (alias.name === name) owner.set(alias.alias.toUpperCase(), upper);
        }
      }
    }
  }
  const tasks = model.configurations.map((c) =>
    c.resources.flatMap((r) =>
      r.tasks.filter((t) => t.programInstances.length && !t.notStarted),
    ),
  );
  if (globals.size === 0 || tasks.every((t) => t.length < 2)) return [];
  const tracer = new CallReadTracer(
    ast,
    owner,
    new Map([...globals].map(([k, { decl }]) => [k, decl])),
  );
  const found = new Map<string, TaskRace>();
  for (const ofConfiguration of tasks) {
    const uses = ofConfiguration.map((task) => ({
      task: task.name,
      runs: task.programInstances.map((p) =>
        tracer.programRun(p.programType.toUpperCase()),
      ),
    }));
    const accesses = (
      runs: readonly ProgramRun[],
      kinds: ReadonlyArray<"reads" | "writes">,
    ): GlobalAccess[] => runs.flatMap((r) => kinds.flatMap((k) => r[k]));
    for (const a of uses) {
      for (const b of uses) {
        if (a === b) continue;
        const add = (global: string, instance: boolean): void => {
          const declared = globals.get(global);
          if (declared === undefined || found.has(global)) return;
          found.set(global, {
            ...declared,
            writer: a.task,
            other: b.task,
            instance,
          });
        };
        const others = accesses(b.runs, ["reads", "writes"]);
        for (const { global, path } of accesses(a.runs, ["writes"])) {
          const type = globals.get(global)?.decl.type;
          if (type === undefined || found.has(global)) continue;
          const hit = others.some(
            (o) =>
              o.global === global &&
              meet(path, o.path) &&
              severalWordsAt(
                ast,
                type,
                path.length > o.path.length ? path : o.path,
              ),
          );
          if (hit) add(global, false);
        }
        const run = new Set(b.runs.flatMap((r) => [...r.instanceBodies]));
        for (const { instanceBodies } of a.runs) {
          for (const body of instanceBodies) {
            if (run.has(body)) add(body.split("\u0000")[0]!, true);
          }
        }
      }
    }
  }
  return [...globals.keys()].flatMap((g) => found.get(g) ?? []);
}
