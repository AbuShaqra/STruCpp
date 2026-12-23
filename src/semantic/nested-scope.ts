// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®

/** Names of a scope; not iterable, as the names of an outer one are not copied. */
export type NameScope<V> = Pick<Map<string, V>, "get" | "has" | "set">;

/** An empty scope inside `outer`: names not set in it are looked up there. */
export function nestedScope<V>(
  outer: Pick<Map<string, V>, "get" | "has">,
): NameScope<V> {
  const own = new Map<string, V>();
  const scope: NameScope<V> = {
    get: (name) => (own.has(name) ? own.get(name) : outer.get(name)),
    has: (name) => own.has(name) || outer.has(name),
    set: (name, value) => {
      own.set(name, value);
      return own;
    },
  };
  return scope;
}
