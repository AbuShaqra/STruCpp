// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Statements and operators the compiler builds from the parts of others keep
 * the grouping and the order the source gives them, and run each part once.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;
/** The feature sets by name; `default` leaves the option out. */
const SETS = {
  default: undefined,
  twincat,
  "iec-3": [],
} as const;
type SetName = keyof typeof SETS;

const compiled = (source: string, set: SetName) => {
  const features = SETS[set];
  return compile(source, {
    ...(features !== undefined ? { features: [...features] } : {}),
  });
};

describe.skipIf(!hasGpp)("built with g++", () => {
  let dir: string;
  let pch: string;
  let count = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-built-trees-"));
    pch = createPCH(dir);
  }, 60_000);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** The variables `names` of Main after `runs` cycles. */
  const values = (
    source: string,
    names: readonly string[],
    set: SetName,
    runs = 1,
  ): string => {
    const r = compiled(source, set);
    expect(r.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `t${count++}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN m;
  for (int i = 0; i < ${runs}; ++i) m.run();
  ${names.map((n) => `std::cout << +m.${n.toUpperCase()}.get() << " ";`).join("\n  ")}
}
`,
    }).trim();
  };

  it("groups the end and the step of a FOR over any variable", () => {
    const loop = (n: string, header: string): string =>
      `FOR ${header} DO ${n} := ${n} + 1; IF ${n} > 49 THEN EXIT; END_IF END_FOR\n`;
    const source = `TYPE S : STRUCT w : WORD; i : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK B VAR v : INT; END_VAR
PROPERTY P : INT GET P := v; END_GET SET v := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR s : S; b : B; a : ARRAY[0..1] OF INT; v : INT; p : POINTER TO INT;
w : WORD := 16#F2; n1, n2, n3, n4, n5, n6, n7 : DINT; END_VAR
p := ADR(v);
${[
  "s.w := 1 TO w AND 16#0F",
  "s.i := 1 TO 1 XOR 2",
  "s.w := 1 TO 16#F0 BY w AND 16#20",
  "b.P := 1 TO 6 AND 3",
  "a[1] := 1 TO 6 AND 3",
  "p^ := 1 TO 6 AND 3",
  "s.i := 1 TO 7 BY 6 AND 3",
]
  .map((header, i) => loop(`n${i + 1}`, header))
  .join("")}END_PROGRAM
`;
    expect(
      values(source, ["n1", "n2", "n3", "n4", "n5", "n6", "n7"], "twincat"),
    ).toBe("2 3 8 2 2 2 4");
  });

  it("groups the step of a FOR over an enumeration", () => {
    const source = `TYPE E : (e0, e1, e2, e3); S : STRUCT x : E; END_STRUCT END_TYPE
PROGRAM Main
VAR v : E; s : S; b : BYTE := 6; n, k : DINT; END_VAR
FOR v := E.e0 TO E.e3 BY b AND 3 DO n := n + 1; IF n > 49 THEN EXIT; END_IF END_FOR
FOR s.x := E.e0 TO E.e3 BY b AND 3 DO k := k + 1; IF k > 49 THEN EXIT; END_IF END_FOR
END_PROGRAM
`;
    expect(values(source, ["n", "k"], "twincat")).toBe("2 2");
  });
});
