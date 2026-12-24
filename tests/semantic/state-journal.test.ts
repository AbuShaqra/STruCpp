// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** What a trial check changes in a checker's fields and containers is put back. */

import { describe, it, expect } from "vitest";
import { keepState } from "../../src/semantic/state-journal.js";
import { compile } from "../../src/index.js";

const numbers = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

describe("keepState", () => {
  it.each([4, 200])("puts Sets, Maps and arrays of %i back in order", (n) => {
    const set = new Set(numbers(n));
    const map = new Map(numbers(n).map((i) => [i, `v${i}`]));
    const list = numbers(n);
    const state = { set, map, list, count: 1, other: new Set([1]) };
    const restore = keepState(state);
    set.add(-1);
    set.delete(2);
    set.add(2);
    set.delete(-5);
    map.set(1, "changed");
    map.set(-1, "new");
    map.delete(3);
    map.set(3, "again");
    list.splice(1, 2);
    list.push(9, 9, 9, 9);
    state.count = 2;
    state.other = new Set();
    expect(set.has(-1)).toBe(true);
    expect(map.get(3)).toBe("again");
    restore();
    expect(state.set).toBe(set);
    expect([...set]).toEqual(numbers(n));
    expect([...map]).toEqual(numbers(n).map((i) => [i, `v${i}`]));
    expect(list).toEqual(numbers(n));
    expect(state.count).toBe(1);
    expect([...state.other]).toEqual([1]);
    // Changes made after it stay
    set.add(-1);
    map.set(-1, "kept");
    expect([...set]).toEqual([...numbers(n), -1]);
    expect(map.get(-1)).toBe("kept");
    expect(Object.keys(set)).toEqual([]);
    expect(Object.keys(map)).toEqual([]);
  });

  it("puts a cleared container back", () => {
    const state = { set: new Set(numbers(100)), map: new Map([[1, 2]]) };
    for (const i of numbers(100)) state.map.set(i, i);
    const before = [...state.map];
    const restore = keepState(state);
    state.set.clear();
    state.set.add(5);
    state.map.clear();
    state.map.set(7, 0);
    restore();
    expect([...state.set]).toEqual(numbers(100));
    expect([...state.map]).toEqual(before);
  });
});

describe("the re-check of a softened condition", () => {
  const warnings = (n: number): string[] => {
    const result = compile(`PROGRAM P
VAR plt : POINTER TO LTIME; t : TIME; END_VAR
${"IF plt^ THEN t := T#1ms; END_IF;\n".repeat(n)}END_PROGRAM`);
    expect(result.errors).toEqual([]);
    return result.warnings.map((w) => `${w.line}: ${w.message}`);
  };

  // Past the size where a container's changes are recorded, not its contents
  it("warns once for each statement, however many there are", () => {
    const found = warnings(120);
    const one = warnings(1)[0]!.replace(/^\d+/, "");
    expect(found).toEqual(numbers(120).map((i) => `${i + 3}${one}`));
  });
});
