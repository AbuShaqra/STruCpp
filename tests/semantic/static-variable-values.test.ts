// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const build = (source: string): ReturnType<typeof compile> =>
  compile(source, { features: FEATURES, headerFileName: "generated.hpp" });

const block = (type: string, value: string): string => `FUNCTION_BLOCK BASE
VAR bv : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS BASE
VAR x : INT; a : ARRAY[0..4] OF INT; END_VAR
VAR_STAT o : INT; n : ${type} := ${value}; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;

const CONFIGURATION = `CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;

describe("the initial value of a VAR_STAT variable", () => {
  it.each([
    ["INT", "bv", "bv"],
    ["INT", "THIS^.x", "THIS"],
    ["POINTER TO FB", "THIS", "THIS"],
    ["POINTER TO INT", "ADR(x)", "x"],
  ])("of type %s cannot be %s", (type, value, named) => {
    expect(build(block(type, value)).errors.map((e) => e.message)).toEqual([
      `The initial value of the VAR_STAT variable 'n' must be a constant: '${named}' is not`,
    ]);
  });

  it.each([
    ["POINTER TO INT", "ADR(o)"],
    ["UDINT", "SIZEOF(a) / SIZEOF(a[0])"],
  ])("of type %s may be %s", (type, value) => {
    expect(build(block(type, value)).errors).toEqual([]);
  });
});

describe("a VAR_STAT variable in the debug and retain tables", () => {
  it("ends at a variable of the block's own type", () => {
    const r = build(`FUNCTION_BLOCK FB
VAR_STAT me : FB; END_VAR
VAR m : INT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
${CONFIGURATION}`);
    expect(r.errors).toEqual([]);
  });

  it("is not retained with an instance", () => {
    const r = build(`FUNCTION_BLOCK FB
VAR_STAT n : INT; END_VAR
VAR m : INT; END_VAR
n := n + 1; m := n;
END_FUNCTION_BLOCK
PROGRAM Main
VAR RETAIN f : FB; END_VAR
f();
END_PROGRAM
${CONFIGURATION}`);
    expect(r.errors).toEqual([]);
    expect(r.debugMap?.retainVars?.map((v) => v.path)).toEqual(["I.F.M"]);
  });
});
