// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * FUNCTION_BLOCKs and INTERFACEs that extend themselves, directly or through
 * others. Each is refused, and its EXTENDS is taken off, so no later pass
 * follows the chain round. (A STRUCT's cycle: struct-extends.ts.)
 */
import type {
  CompilationUnit,
  FunctionBlockDeclaration,
  InterfaceDeclaration,
} from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";

type Extending = FunctionBlockDeclaration | InterfaceDeclaration;

/** The names `decl` extends. */
function basesOf(decl: Extending): readonly string[] {
  if (decl.extends === undefined) return [];
  return typeof decl.extends === "string" ? [decl.extends] : decl.extends;
}

/** The way from `from` back to `target` through EXTENDS; undefined when there is none. */
function wayBack(
  from: Extending,
  target: Extending,
  named: ReadonlyMap<string, Extending>,
): Extending[] | undefined {
  const cameFrom = new Map<Extending, Extending | undefined>([
    [from, undefined],
  ]);
  const queue = [from];
  for (const decl of queue) {
    if (decl === target) {
      const way: Extending[] = [];
      let at: Extending | undefined = decl;
      while (at !== undefined) {
        way.unshift(at);
        at = cameFrom.get(at);
      }
      return way;
    }
    for (const base of basesOf(decl)) {
      const next = named.get(base.toUpperCase());
      if (next === undefined || cameFrom.has(next)) continue;
      cameFrom.set(next, decl);
      queue.push(next);
    }
  }
  return undefined;
}

function refuseIn(
  list: readonly Extending[],
  what: string,
  report: (message: string, span: SourceSpan) => void,
): void {
  const named = new Map<string, Extending>();
  for (const decl of list) {
    const upper = decl.name.toUpperCase();
    if (!named.has(upper)) named.set(upper, decl);
  }
  // Depth first: every cycle has an edge back to a declaration still being
  // walked, and all from there on lie on it, so no cycle is left uncut
  const done = new Set<Extending>();
  const onCycle: Extending[] = [];
  const visit = (start: Extending): void => {
    const path = new Set<Extending>();
    const stack: Array<{ decl: Extending; next: number }> = [];
    const enter = (decl: Extending): void => {
      path.add(decl);
      stack.push({ decl, next: 0 });
    };
    enter(start);
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const base = basesOf(top.decl)[top.next++];
      if (base === undefined) {
        path.delete(top.decl);
        done.add(top.decl);
        stack.pop();
        continue;
      }
      const decl = named.get(base.toUpperCase());
      if (decl === undefined || done.has(decl)) continue;
      if (path.has(decl)) {
        const members = [...path];
        onCycle.push(...members.slice(members.indexOf(decl)));
        continue;
      }
      enter(decl);
    }
  };
  for (const decl of list) if (!done.has(decl)) visit(decl);

  const cut = new Map<Extending, readonly string[]>();
  for (const decl of new Set(onCycle)) {
    const around = basesOf(decl).flatMap((base) => {
      const next = named.get(base.toUpperCase());
      const way = next === undefined ? undefined : wayBack(next, decl, named);
      return way === undefined ? [] : [{ base, way }];
    });
    if (around.length === 0) continue;
    decl.circularExtends = [decl, ...around[0]!.way]
      .map((d) => d.name)
      .join(" EXTENDS ");
    cut.set(
      decl,
      around.map((a) => a.base),
    );
  }
  for (const [decl, bases] of cut) {
    if (decl.kind === "FunctionBlockDeclaration") {
      delete decl.extends;
    } else {
      decl.extends = (decl.extends ?? []).filter((b) => !bases.includes(b));
    }
  }
  // Kept on the declaration: a second analysis of the same tree reports it too
  for (const decl of list) {
    if (decl.circularExtends === undefined) continue;
    report(
      `Circular EXTENDS in ${what} '${decl.name}': ${decl.circularExtends}`,
      decl.sourceSpan,
    );
  }
}

/** Refuse the circular EXTENDS of FUNCTION_BLOCKs and INTERFACEs and take them off. */
export function refuseCircularExtends(
  ast: CompilationUnit,
  report: (message: string, span: SourceSpan) => void,
): void {
  refuseIn(ast.functionBlocks, "FUNCTION_BLOCK", report);
  refuseIn(ast.interfaces, "INTERFACE", report);
}
