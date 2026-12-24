// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Undoing what a trial check changes in a checker's own containers, at the
 * cost of the changes made and not of the containers' size.
 */

/** Below this size a copy is cheaper than recording changes. */
const COPIED_SIZE = 32;

/** Records the changes made to `set` from now on; the result undoes them. */
function journalSet(set: Set<unknown>): () => void {
  const undo: Array<() => void> = [];
  const proto = Set.prototype;
  const refill = (): void => {
    const before = [...set];
    undo.push(() => {
      proto.clear.call(set);
      for (const v of before) proto.add.call(set, v);
    });
  };
  set.add = (value): Set<unknown> => {
    if (!set.has(value)) undo.push(() => proto.delete.call(set, value));
    return proto.add.call(set, value);
  };
  // Refilled, not re-added: the order of the other values stays
  set.delete = (value): boolean => {
    if (set.has(value)) refill();
    return proto.delete.call(set, value);
  };
  set.clear = (): void => {
    refill();
    proto.clear.call(set);
  };
  return () => {
    const own = set as Partial<Set<unknown>>;
    delete own.add;
    delete own.delete;
    delete own.clear;
    for (const step of undo.reverse()) step();
  };
}

/** Records the changes made to `map` from now on; the result undoes them. */
function journalMap(map: Map<unknown, unknown>): () => void {
  const undo: Array<() => void> = [];
  const proto = Map.prototype;
  const refill = (): void => {
    const before = [...map];
    undo.push(() => {
      proto.clear.call(map);
      for (const [k, v] of before) proto.set.call(map, k, v);
    });
  };
  map.set = (key, value): Map<unknown, unknown> => {
    if (map.has(key)) {
      const old = map.get(key);
      undo.push(() => proto.set.call(map, key, old));
    } else {
      undo.push(() => proto.delete.call(map, key));
    }
    return proto.set.call(map, key, value) as Map<unknown, unknown>;
  };
  map.delete = (key): boolean => {
    if (map.has(key)) refill();
    return proto.delete.call(map, key);
  };
  map.clear = (): void => {
    refill();
    proto.clear.call(map);
  };
  return () => {
    const own = map as Partial<Map<unknown, unknown>>;
    delete own.set;
    delete own.delete;
    delete own.clear;
    for (const step of undo.reverse()) step();
  };
}

/** What gives the contents of `value`, a Set, Map or Array, back as they are now; undefined for any other value. */
function restorer(value: unknown): (() => void) | undefined {
  if (value instanceof Set) {
    if (value.size >= COPIED_SIZE) return journalSet(value);
    const contents = [...(value as Set<unknown>)];
    return () => {
      value.clear();
      for (const v of contents) value.add(v);
    };
  }
  if (value instanceof Map) {
    if (value.size >= COPIED_SIZE) return journalMap(value);
    const contents = [...(value as Map<unknown, unknown>)];
    return () => {
      value.clear();
      for (const [k, v] of contents) value.set(k, v);
    };
  }
  if (Array.isArray(value)) {
    const list = value as unknown[];
    const contents = list.slice();
    return () => {
      list.length = contents.length;
      for (let i = 0; i < contents.length; i++) list[i] = contents[i];
    };
  }
  return undefined;
}

/**
 * Keeps the fields of `owner` and the contents of its Sets, Maps and arrays
 * as they are now: the result puts them back. A container two fields share
 * is kept once.
 */
export function keepState(owner: object): () => void {
  const fields = owner as Record<string, unknown>;
  const kept = Object.keys(fields).map((key) => ({ key, value: fields[key] }));
  const restore = [...new Set(kept.map((f) => f.value))].flatMap(
    (value) => restorer(value) ?? [],
  );
  return () => {
    for (const { key, value } of kept) fields[key] = value;
    for (const step of restore) step();
  };
}
