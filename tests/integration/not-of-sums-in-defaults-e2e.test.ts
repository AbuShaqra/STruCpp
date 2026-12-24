// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** NOT over a sum, a bit operation or a conversion in the default of a TYPE, field, variable or element. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const SOURCE = `VAR_GLOBAL CONSTANT GI : INT := 4; GL : LINT := 4; GB : BYTE := 16#0F; GW : WORD := 16#F0; END_VAR
TYPE
  SX : STRUCT
    a : INT := NOT (GI + 1);
    b : WORD := NOT (GI + 1);
    c : INT := NOT GI;
    d : WORD := NOT (GB OR GW);
    e : INT := WORD_TO_INT(NOT (GW OR 1));
    f : BOOL := NOT (GI > 1);
    g : LINT := NOT (GL * 2);
  END_STRUCT
  TI : INT := NOT (GI + 1);
END_TYPE
PROGRAM Main VAR r : ARRAY[0..9] OF LINT; s : SX; t : TI; u : ARRAY[0..1] OF INT := [NOT (GI + 1), 2]; v : INT := NOT (GI + 1); END_VAR
r[0] := s.a; r[1] := WORD_TO_LINT(s.b); r[2] := s.c; r[3] := WORD_TO_LINT(s.d); r[4] := s.e; r[5] := SEL(s.f, 0, 1); r[6] := s.g; r[7] := t; r[8] := u[0]; r[9] := v;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("NOT of sums in defaults", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-not-sums-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (
    name: string,
    source: string,
    count: number,
    features: string[],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W+/g, "_"),
      mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
}`,
    }).trim();
  };

  it.each([
    ["TwinCAT", FEATURES],
    ["the default", []],
  ])("%s", (dialect, features) => {
    expect(run(`not ${dialect}`, SOURCE, 10, features)).toBe(
      "-6 65530 -5 65280 -242 0 -9 -6 -6 -6",
    );
  });
});
