// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What a message says and where: the names as declared, the whole types of a
 * mismatch, the IL line of an operator, and the paths of the debug table.
 */
import { describe, it, expect } from "vitest";
import { compile } from "../../src/index.js";

const CONFIG = `
CONFIGURATION C
RESOURCE R ON PLC
TASK T1(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM I1 WITH T1 : Main;
END_RESOURCE
END_CONFIGURATION
`;

/** The errors of a compile, as `line:column message`. */
const errorsOf = (src: string): string[] =>
  compile(src, { fileName: "m.st" }).errors.map(
    (e) => `${e.line}:${e.column} ${e.message}`,
  );
/** The messages alone. */
const messagesOf = (src: string): string[] =>
  compile(src, { fileName: "m.st" }).errors.map((e) => e.message);

describe("debug path of a variable a METHOD hides", () => {
  const leaves = (src: string) => compile(src + CONFIG, { debug: true });

  it("is the plain path, its C++ qualified", () => {
    const r = leaves(`FUNCTION_BLOCK B
VAR A : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C1 EXTENDS B
METHOD PUBLIC A : INT
A := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR O : C1; END_VAR
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.debugMap!.leaves.map((l) => l.path)).toEqual(["I1.O.A"]);
    expect(r.debugTableCpp).toContain(".O.B::A");
  });

  it("stays qualified where a variable hides it", () => {
    const r = leaves(`FUNCTION_BLOCK B
VAR A : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK C1 EXTENDS B
VAR A : DINT; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR O : C1; END_VAR
END_PROGRAM`);
    expect(r.errors).toEqual([]);
    expect(r.debugMap!.leaves.map((l) => l.path)).toEqual([
      "I1.O.B::A",
      "I1.O.A",
    ]);
  });
});
