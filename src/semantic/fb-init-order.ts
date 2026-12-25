// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Reads the FB_init start-up order makes stale (feature fb_init). A store or
 * read with a non-constant index is reported as possibly stale (a warning).
 *
 * The FB_init of the global instances runs in declaration order, those
 * created with the PROGRAM instances after the others (codegen.ts
 * emitFbInitSegment), and a PROGRAM's own instances in declaration order in
 * its constructor. The order is kept, so an FB_init reading a global that the
 * FB_init of an instance declared after it certainly stores reads the value
 * before that store. Accesses are matched by path (fb-init-stores.ts), the
 * reads of the code it calls too; one through a pointer or reference is
 * the whole global, not known exactly (only ever a warning). Not reported where
 * the reader certainly stores there too (`n := n + 1`, a count), or an
 * earlier instance's FB_init certainly stores all it reads (it reads that).
 * A read of a later global instance's own member, which the FB_init of that
 * instance certainly stores, is reported as a warning, also one by a METHOD,
 * PROPERTY, ACTION or body called on that instance.
 * An earlier store at a non-constant index is not reported either where the
 * reader first stores at that same index.
 * Under a CONFIGURATION the PROGRAM instances are created after the
 * globals, so a global's initial value reading what the FB_init of a
 * PROGRAM instance's member stores reads it before as well.
 */

import type { CompilationUnit, VarDeclaration } from "../frontend/ast.js";
import type { SourceSpan } from "../types.js";
import { CallReadTracer, type ValueRead } from "./call-reads.js";
import {
  type FbInitStore,
  type GlobalAccess,
  certainFbInitStores,
  certainOwnStores,
  enumMemberSets,
  initialValueReads,
  pathsMaybeOverlap,
  pathsOverlap,
} from "./fb-init-stores.js";
import { INSTANCE_BLOCKS } from "./fb-init.js";
import type { AllGlobalsOrder } from "./global-order.js";

/** One instance whose FB_init runs at start-up, in run order. */
interface Instance {
  /** The name a message gives it (`b1`, `MAIN.b1`). */
  label: string;
  /** Its global's upper-case name, for a global instance. */
  global?: string;
  decl: VarDeclaration;
}

/** A read of a global before an FB_init stores into it. */
export interface StaleFbInitRead {
  /** Where it is reported: the reading declaration or initial value. */
  span: SourceSpan;
  /** The reading instance's label, or the global whose initial value reads. */
  reader: string;
  /** The global read (as declared). */
  read: string;
  /** The instance whose FB_init stores into it. */
  writer: string;
  /** An FB_init reads it (true) or a global's initial value does. */
  byFbInit: boolean;
  /** Only possibly stale: a path through a pointer/reference, or a non-constant index. */
  inexact?: true;
  /** The writer is declared before the reader and may, but does not certainly, cover it. */
  prior?: true;
  /** A store or read has a non-constant index: the staleness is possible, not certain. */
  wildcard?: true;
  /** The writer stores into its own member, which is what is read. */
  own?: true;
}

/** The FB_init reads the start-up order makes stale, in source order. */
export function staleFbInitReads(
  ast: CompilationUnit,
  all: AllGlobalsOrder,
): StaleFbInitRead[] {
  const owner = new Map<string, string>();
  const decls = new Map<string, VarDeclaration>();
  const declared = new Map<string, string>();
  for (const item of all.order) {
    const upper = item.name.toUpperCase();
    owner.set(upper, upper);
    decls.set(upper, item.decl);
    declared.set(upper, item.name);
    for (const alias of item.decl.listAliases ?? []) {
      if (alias.name === item.name) owner.set(alias.alias.toUpperCase(), upper);
    }
  }
  const tracer = new CallReadTracer(ast, owner, decls, true);
  const reads = new Map<VarDeclaration, ValueRead[]>();
  // What an FB_init reads, through the code it calls too, by path
  const readsOf = (decl: VarDeclaration): ValueRead[] => {
    let found = reads.get(decl);
    if (found === undefined) {
      found = tracer.fbInitReads(decl).valuePaths ?? [];
      reads.set(decl, found);
    }
    return found;
  };
  const stores = new Map<VarDeclaration, FbInitStore[]>();
  const storesOf = (decl: VarDeclaration): FbInitStore[] => {
    let found = stores.get(decl);
    if (found === undefined) {
      found = certainFbInitStores(ast, decl, owner);
      stores.set(decl, found);
    }
    return found;
  };
  const overlaps = (a: GlobalAccess, b: GlobalAccess): boolean =>
    a.global === b.global && pathsOverlap(a.path, b.path);
  // The overlap is possible, not certain: a `*` index matches any index
  const maybeOverlaps = (a: GlobalAccess, b: GlobalAccess): boolean =>
    a.global === b.global && pathsMaybeOverlap(a.path, b.path);
  // Store `s` covers all of read `r`
  const covers = (s: GlobalAccess, r: GlobalAccess): boolean =>
    overlaps(s, r) && s.path.length <= r.path.length;
  const maybeCovers = (s: GlobalAccess, r: GlobalAccess): boolean =>
    maybeOverlaps(s, r) && s.path.length <= r.path.length;
  const out: StaleFbInitRead[] = [];
  const inOrder = (sequence: readonly Instance[]): void => {
    // The stores of the sequence by the global stored into, in its order
    let byGlobal:
      | Map<string, Array<{ at: number; store: FbInitStore }>>
      | undefined;
    const storesInto = (
      global: string,
    ): ReadonlyArray<{ at: number; store: FbInitStore }> => {
      if (byGlobal === undefined) {
        byGlobal = new Map();
        for (const [at, instance] of sequence.entries()) {
          for (const store of storesOf(instance.decl)) {
            const known = byGlobal.get(store.global);
            if (known === undefined)
              byGlobal.set(store.global, [{ at, store }]);
            else known.push({ at, store });
          }
        }
      }
      return byGlobal.get(global) ?? [];
    };
    // No instance from `at` to `i` changes what the FB_init of `i` reads, but `stored`
    const readsSameIn = (at: number, i: number, stored: string): boolean => {
      const own = tracer.fbInitReads(sequence[i]!.decl);
      return sequence.slice(at, i + 1).every((instance) => {
        const { writes, unresolved } = tracer.fbInitReads(instance.decl);
        return (
          unresolved === undefined &&
          writes !== undefined &&
          ![...writes].some((g) => g !== stored && own.globals.has(g))
        );
      });
    };
    // The FB_init of `i` writes all store `s` of instance `at` wrote, at the
    // same index, before it reads: none of it is left to read
    const overwritten = (s: FbInitStore, at: number, i: number): boolean => {
      const path = s.spelled;
      return (
        path !== undefined &&
        storesOf(sequence[i]!.decl).some(
          (o) =>
            o.first === true &&
            o.global === s.global &&
            o.spelled !== undefined &&
            o.spelled.length <= path.length &&
            o.spelled.every((step, k) => step === path[k]),
        ) &&
        readsSameIn(at, i, s.global)
      );
    };
    sequence.forEach((reader, i) => {
      // An exact read first: it names the hit
      const exactFirst = [...readsOf(reader.decl)].sort(
        (a, b) => Number(a.inexact === true) - Number(b.inexact === true),
      );
      const read = exactFirst.filter(
        (r) =>
          r.global !== reader.global &&
          !storesOf(reader.decl).some((s) => overlaps(s, r)) &&
          !storesInto(r.global).some((e) => e.at < i && covers(e.store, r)),
      );
      // What the code it calls on a later instance reads of that instance
      const members = (
        tracer.fbInitReads(reader.decl).memberReads ?? []
      ).filter(
        (r) =>
          r.global !== reader.global &&
          !storesOf(reader.decl).some((s) => maybeOverlaps(s, r)) &&
          !storesInto(r.global).some(
            (e) => e.at < i && maybeOverlaps(e.store, r),
          ),
      );
      if (read.length === 0 && members.length === 0) return;
      const later = [
        ...new Set(
          read.flatMap((r) =>
            storesInto(r.global)
              .filter((e) => e.at > i)
              .map((e) => e.at),
          ),
        ),
      ]
        .sort((a, b) => a - b)
        .map((at) => sequence[at]!);
      // A certain later writer first: it keeps the error under --strict
      for (const writer of later) {
        const hit = read.find(
          (r) =>
            r.global !== writer.global &&
            storesOf(writer.decl).some((s) => overlaps(s, r)),
        );
        if (hit === undefined) continue;
        out.push({
          span: reader.decl.sourceSpan,
          reader: reader.label,
          read: declared.get(hit.global) ?? hit.global,
          writer: writer.label,
          byFbInit: true,
          ...(hit.inexact === true ? { inexact: true as const } : {}),
        });
        return;
      }
      // Then a later writer whose store only may overlap (non-constant index)
      for (const writer of later) {
        const hit = read.find(
          (r) =>
            r.global !== writer.global &&
            storesOf(writer.decl).some((s) => maybeOverlaps(s, r)),
        );
        if (hit === undefined) continue;
        out.push({
          span: reader.decl.sourceSpan,
          reader: reader.label,
          read: declared.get(hit.global) ?? hit.global,
          writer: writer.label,
          byFbInit: true,
          inexact: true,
          wildcard: true,
        });
        return;
      }
      // A later instance's own member, which its FB_init stores
      for (const writer of sequence.slice(i + 1)) {
        const global = writer.global;
        const own =
          global === undefined
            ? []
            : [...read, ...members].filter(
                (r: ValueRead) => r.global === global && r.inexact !== true,
              );
        if (global === undefined || own.length === 0) continue;
        const stored = certainOwnStores(ast, writer.decl, global, own);
        const hit = own.find((r) => stored.some((s) => overlaps(s, r)));
        if (hit === undefined) continue;
        out.push({
          span: reader.decl.sourceSpan,
          reader: reader.label,
          read: `${declared.get(global) ?? writer.label}${hit.path.join("")}`,
          writer: writer.label,
          byFbInit: true,
          own: true,
        });
        return;
      }
      // No later writer: an earlier store that may, but does not certainly,
      // cover the read (a non-constant index)
      for (const r of read) {
        const at = storesInto(r.global).find(
          (e) =>
            e.at < i &&
            maybeCovers(e.store, r) &&
            !covers(e.store, r) &&
            !overwritten(e.store, e.at, i),
        )?.at;
        const prior = at === undefined ? undefined : sequence[at];
        if (prior === undefined) continue;
        out.push({
          span: reader.decl.sourceSpan,
          reader: reader.label,
          read: declared.get(r.global) ?? r.global,
          writer: prior.label,
          byFbInit: true,
          inexact: true,
          prior: true,
          wildcard: true,
        });
        return;
      }
    });
  };
  // The global instances: those created with the PROGRAM instances last
  const globals: Instance[] = [];
  for (const block of ast.globalVarBlocks) {
    for (const decl of block.declarations) {
      for (const name of decl.names) {
        globals.push({ label: name, global: name.toUpperCase(), decl });
      }
    }
  }
  inOrder([
    ...globals.filter((g) => !all.programUsers.has(g.global!)),
    ...globals.filter((g) => all.programUsers.has(g.global!)),
  ]);
  // A PROGRAM's own instances
  for (const program of ast.programs) {
    inOrder(
      program.varBlocks
        .filter((b) => INSTANCE_BLOCKS.has(b.blockType))
        .flatMap((b) =>
          b.declarations.flatMap((decl) =>
            decl.names.map((n) => ({ label: `${program.name}.${n}`, decl })),
          ),
        ),
    );
  }
  // Under a CONFIGURATION: a global's initial value read before a PROGRAM
  // instance's member FB_init stores into it
  const programs = new Map(ast.programs.map((p) => [p.name.toUpperCase(), p]));
  const writers: Array<{ label: string; decl: VarDeclaration }> = [];
  for (const config of ast.configurations) {
    for (const resource of config.resources) {
      for (const instance of resource.programInstances) {
        const program = programs.get(instance.programType.toUpperCase());
        for (const block of program?.varBlocks ?? []) {
          if (!INSTANCE_BLOCKS.has(block.blockType)) continue;
          for (const decl of block.declarations) {
            for (const n of decl.names) {
              writers.push({ label: `${instance.instanceName}.${n}`, decl });
            }
          }
        }
      }
    }
  }
  if (writers.length === 0) return out;
  const enumMembers = enumMemberSets(ast);
  for (const item of all.order) {
    const upper = item.name.toUpperCase();
    const value = item.decl.initialValue;
    if (
      value === undefined ||
      item.decl.names[0] !== item.name ||
      all.programUsers.has(upper)
    ) {
      continue;
    }
    const valueReads = initialValueReads(item.decl, owner, enumMembers);
    if (valueReads.length === 0) continue;
    // The first writer certainly storing what is read, else one that may
    const staleBy = (
      matches: (w: GlobalAccess, r: GlobalAccess) => boolean,
    ): { hit: GlobalAccess; writer: string } | undefined => {
      for (const writer of writers) {
        const stored = storesOf(writer.decl);
        const hit = valueReads.find((r) => stored.some((w) => matches(w, r)));
        if (hit !== undefined) return { hit, writer: writer.label };
      }
      return undefined;
    };
    const certain = staleBy(overlaps);
    const found = certain ?? staleBy(maybeOverlaps);
    if (found === undefined) continue;
    out.push({
      span: value.sourceSpan,
      reader: item.name,
      read: declared.get(found.hit.global) ?? found.hit.global,
      writer: found.writer,
      byFbInit: false,
      ...(certain === undefined
        ? { inexact: true as const, wildcard: true as const }
        : {}),
    });
  }
  return out;
}
