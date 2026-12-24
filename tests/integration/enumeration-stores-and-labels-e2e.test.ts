// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Stores into and from enumerations, arithmetic of strict enumerations, empty
 * subranges, CASE labels outside the selector's type and selections of an
 * address beside an integer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const profile = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as { features: string[] };
type Options = Parameters<typeof compile>[1];
const TWINCAT: Options = {
  features: profile.features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const DEFAULT: Options = {};
const IEC3: Options = { dialect: "iec-3" };

const check = (
  source: string,
  options: Options,
): { errors: string[]; warnings: string[] } => {
  const result = compile(source, options);
  return {
    errors: result.errors.map((e) => e.message),
    warnings: result.warnings.map((w) => w.message),
  };
};

let dir = "";
let pchPath = "";
let runs = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enumstores-"));
  pchPath = createPCH(dir);
}, 120_000);
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});

/** The first `count` values of the program's `R`. */
function run(source: string, count: number, options: Options): string {
  const result = compile(source, {
    ...options,
    headerFileName: "generated.hpp",
  });
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `enumstores_${runs++}`,
    mainCode: `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${count}; i++) std::cout << (int)prog.R[i].get() << " ";
}
`,
  }).trim();
}

describe("a selection of an address beside another value into a REF_TO", () => {
  const program = (body: string): string => `FUNCTION_BLOCK FB
VAR_INPUT r : REF_TO INT; END_VAR
END_FUNCTION_BLOCK
TYPE S : STRUCT r : REF_TO INT; END_STRUCT END_TYPE
TYPE TR : REF_TO INT; END_TYPE
PROGRAM Main
VAR rd : REF_TO INT; ra : REF_TO ARRAY[0..1] OF INT; g : BOOL; x : INT; n : DINT; lw : LWORD; re : REAL;
f : FB; st : S; a : ARRAY[0..1] OF REF_TO INT; t : TR; v : ARRAY[0..1] OF INT; v3 : ARRAY[0..2] OF INT; END_VAR
${body}
END_PROGRAM
`;
  const INTEGER =
    "An integer is not a reference; a REF_TO takes REF(...), another reference or 0";

  it.each([
    "rd := SEL(g, ADR(x), n);",
    "rd := SEL(g, n, ADR(x));",
    "rd := SEL(g, ADR(x), 5);",
    "rd := MUX(1, ADR(x), ADR(x), n + 1);",
    "rd := SEL(g, ADR(x), SEL(g, ADR(x), n));",
    "f.r := SEL(g, ADR(x), n);",
    "st.r := SEL(g, ADR(x), n);",
    "a[0] := SEL(g, ADR(x), n);",
    "t := SEL(g, ADR(x), n);",
    "ra := SEL(g, ADR(v), n);",
  ])("refuses %s", (body) => {
    for (const options of [DEFAULT, TWINCAT]) {
      expect(check(program(body), options).errors).toEqual([INTEGER]);
    }
  });

  it("refuses a REAL and an ARRAY of other bounds, warns of an LWORD", () => {
    expect(check(program("rd := SEL(g, ADR(x), re);"), DEFAULT).errors).toEqual(
      [
        "Cannot assign REAL to REF_TO INT: a REF_TO takes REF(...), another reference or 0",
      ],
    );
    expect(
      check(program("ra := SEL(g, ADR(v), ADR(v3));"), DEFAULT).errors,
    ).toHaveLength(1);
    const wide = check(program("rd := SEL(g, ADR(x), lw);"), DEFAULT);
    expect(wide.errors).toEqual([]);
    expect(wide.warnings).toContain(INTEGER);
  });

  it.skipIf(!hasGpp)(
    "selects among addresses and 0",
    () => {
      expect(
        run(
          `PROGRAM Main
VAR R : ARRAY[0..3] OF INT; rd : REF_TO INT; ra : REF_TO ARRAY[0..1] OF INT; g : BOOL; x : INT := 7; y : INT := 8;
v : ARRAY[0..1] OF INT := [4, 5]; END_VAR
rd := SEL(g, ADR(x), 0); R[0] := rd^;
rd := MUX(1, NULL, ADR(y)); R[1] := rd^;
rd := SEL(g, ADR(x), SEL(g, ADR(y), 0)); R[2] := rd^;
ra := SEL(g, ADR(v), 0); R[3] := ra^[1];
END_PROGRAM
`,
          4,
          DEFAULT,
        ),
      ).toBe("7 8 7 5");
    },
    60_000,
  );
});

describe("a subrange whose upper bound is below its lower one", () => {
  const MESSAGE =
    "The upper bound 1 of a subrange is below its lower bound 4: it holds no value";

  it.each([
    "PROGRAM Main VAR i : INT(4..1); END_VAR END_PROGRAM",
    "TYPE T : INT(4..1); END_TYPE PROGRAM Main VAR i : T; END_VAR END_PROGRAM",
    "TYPE T : INT(4..1); END_TYPE PROGRAM Main VAR a : ARRAY[0..1] OF T; END_VAR END_PROGRAM",
    "TYPE U : INT(0..9); T : U(4..1); END_TYPE PROGRAM Main VAR i : T; END_VAR END_PROGRAM",
    "TYPE S : STRUCT i : INT(4..1); END_STRUCT END_TYPE PROGRAM Main VAR s1 : S; END_VAR END_PROGRAM",
    "VAR_GLOBAL CONSTANT K : INT := 4; END_VAR VAR_GLOBAL g : INT(K..K - 3); END_VAR PROGRAM Main END_PROGRAM",
  ])("%s", (source) => {
    expect(check(source, TWINCAT).errors).toEqual([MESSAGE]);
    expect(check(source, IEC3).errors).toEqual([MESSAGE]);
    expect(check(source, { strict: true }).errors).toEqual([MESSAGE]);
    expect(check(source, DEFAULT)).toEqual({ errors: [], warnings: [MESSAGE] });
  });

  it("keeps a subrange of one value", () => {
    const source = "PROGRAM Main VAR i : INT(4..4); END_VAR END_PROGRAM";
    expect(check(source, IEC3)).toEqual({ errors: [], warnings: [] });
  });
});

