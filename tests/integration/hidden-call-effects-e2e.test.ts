// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: `H(cnt, Fu(), cnt)` reads `cnt` before and after Fu, also when Fu
 * changes it out of sight: in a PROPERTY's GET or SET, in a member's initial value.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

/** FB with `members`, and a FUNCTION Fu with `locals` and `body`. */
const source = (
  members: string,
  locals: string,
  body: string,
  extra = "",
): string => `VAR_GLOBAL cnt : INT; END_VAR
FUNCTION_BLOCK FB
VAR i : INT; END_VAR
${members}
END_FUNCTION_BLOCK
${extra}FUNCTION Fu : INT
VAR ${locals} END_VAR
${body}
END_FUNCTION
FUNCTION H : INT
VAR_INPUT a, b, c : INT; END_VAR
H := a * 100 + b * 10 + c;
END_FUNCTION
PROGRAM Main
VAR r1 : INT; END_VAR
r1 := H(cnt, Fu(), cnt);
END_PROGRAM
`;
const GET =
  "PROPERTY P : INT\nGET\ncnt := cnt + 1; P := cnt;\nEND_GET\nEND_PROPERTY";
const SET = `PROPERTY P : INT
GET
P := 3;
END_GET
SET
VAR q : INT; END_VAR
q := P; cnt := q;
END_SET
END_PROPERTY`;
const ONE = "Fu := 1;";
const holder = (member: string): string =>
  `FUNCTION_BLOCK FC\nVAR ${member} END_VAR\nEND_FUNCTION_BLOCK\n`;

const CASES: Array<[string, string]> = [
  ["a GET", source(GET, "f : FB;", "Fu := f.P;")],
  [
    "a GET in a condition",
    source(GET, "f : FB;", `IF f.P > 0 THEN ${ONE} END_IF`),
  ],
  [
    "a GET of an array element",
    source(GET, "f : ARRAY[0..1] OF FB;", "Fu := f[0].P;"),
  ],
  ["a SET", source(SET, "f : FB;", `f.P := 1; ${ONE}`)],
  [
    "a SET through a REFERENCE TO",
    source(SET, "f : FB; r : REFERENCE TO FB;", `r REF= f; r.P := 1; ${ONE}`),
  ],
  [
    "a SET through a POINTER TO",
    source(SET, "f : FB; p : POINTER TO FB;", `p := ADR(f); p^.P := 1; ${ONE}`),
  ],
  ["a SET as an initial value", source(SET, "f : FB := (P := 1);", ONE)],
  [
    "a SET as a member's initial value",
    source(SET, "f : FC;", ONE, holder("g : FB := (P := 1);")),
  ],
  [
    "a FUNCTION in a member's initial value",
    source(
      "",
      "f : FC;",
      ONE,
      `FUNCTION Fg : INT\ncnt := cnt + 1; Fg := cnt;\nEND_FUNCTION\n${holder("g : INT := Fg();")}`,
    ),
  ],
];

describe.skipIf(!hasGpp)("a global changed out of sight of a call", () => {
  let tempDir = "";
  let pchPath = "";
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-hidden-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(CASES.map(([title, st], i) => ({ title, st, i })))(
    "keeps the arguments in order: $title",
    ({ st, i }) => {
      const r = compile(st, {
        headerFileName: "generated.hpp",
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `hidden_${i}`,
        mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << p.R1.get();
  return 0;
}
`,
      });
      expect(stdout.trim()).toBe("11");
    },
  );
});
