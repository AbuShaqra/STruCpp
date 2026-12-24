// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** What a METHOD or PROPERTY gives, used further: bound by reference, stored into, or as the receiver of the next step. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT_PROFILE = {
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features,
};

const BLOCK = `
INTERFACE I_X
METHOD Me : I_X END_METHOD
PROPERTY PR : REFERENCE TO INT GET END_GET END_PROPERTY
PROPERTY PV : INT GET END_GET SET END_SET END_PROPERTY
END_INTERFACE
TYPE S1 : STRUCT n : INT; it : I_X; p : POINTER TO INT; r : REFERENCE TO INT; END_STRUCT END_TYPE
TYPE S2 : STRUCT n : INT; a : ARRAY[0..3] OF INT; END_STRUCT END_TYPE
TYPE A4 : ARRAY[0..3] OF INT; END_TYPE
FUNCTION_BLOCK FB_X IMPLEMENTS I_X
VAR PUBLIC
  v : INT := 7; s1 : S1 := (n := 3); s2 : S2 := (n := 4, a := [1, 2, 3, 4]);
  va : A4 := [1, 2, 3, 4]; txt : STRING := 'xyz';
END_VAR
METHOD PUBLIC Me : I_X Me := THIS^; END_METHOD
METHOD PUBLIC Num : INT Num := v; END_METHOD
METHOD PUBLIC Rf : REFERENCE TO FB_X Rf REF= THIS^; END_METHOD
METHOD PUBLIC Ri : REFERENCE TO INT Ri REF= v; END_METHOD
METHOD PUBLIC Vs : S1 Vs := s1; Vs.it := THIS^; Vs.p := ADR(v); Vs.r REF= v; END_METHOD
PROPERTY PUBLIC PR : REFERENCE TO INT GET PR REF= v; END_GET END_PROPERTY
PROPERTY PUBLIC PRS : REFERENCE TO S2 GET PRS REF= s2; END_GET END_PROPERTY
PROPERTY PUBLIC PRA : REFERENCE TO A4 GET PRA REF= va; END_GET END_PROPERTY
PROPERTY PUBLIC PRT : REFERENCE TO STRING GET PRT REF= txt; END_GET END_PROPERTY
PROPERTY PUBLIC PP : POINTER TO S2 GET PP := ADR(s2); END_GET END_PROPERTY
PROPERTY PUBLIC PRF : REFERENCE TO FB_X GET PRF REF= THIS^; END_GET END_PROPERTY
PROPERTY PUBLIC PV : INT GET PV := v; END_GET SET v := PV; END_SET END_PROPERTY
PROPERTY PUBLIC PVs : S1 GET PVs := s1; PVs.it := THIS^; PVs.p := ADR(v); PVs.r REF= v; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_B
VAR
  f : FB_X; fa : ARRAY[0..1] OF FB_X; pf : POINTER TO FB_X;
  st : S1; txts : ARRAY[0..1] OF STRING(20);
END_VAR
END_FUNCTION_BLOCK
`;

const FUNCTIONS = `
FUNCTION FIO : INT VAR_IN_OUT x : INT; END_VAR x := x + 1; FIO := x; END_FUNCTION
FUNCTION FIS : INT VAR_IN_OUT x : S2; END_VAR x.n := x.n + 1; FIS := x.n; END_FUNCTION
FUNCTION FIA : INT VAR_IN_OUT x : A4; END_VAR x[2] := x[2] + 1; FIA := x[2]; END_FUNCTION
FUNCTION FIV : INT VAR_IN_OUT x : ARRAY[*] OF INT; END_VAR x[2] := x[2] + 1; FIV := x[2]; END_FUNCTION
FUNCTION FVT : INT VAR_IN_OUT x : ARRAY[*] OF STRING; END_VAR x[0] := 'hey'; FVT := LEN(x[0]); END_FUNCTION
FUNCTION FIF : INT VAR_IN_OUT x : FB_X; END_VAR x.v := x.v + 1; FIF := x.v; END_FUNCTION
FUNCTION FRR : INT VAR_INPUT x : REFERENCE TO INT; END_VAR x := x + 1; FRR := x; END_FUNCTION
FUNCTION OUTP VAR_OUTPUT o : INT; END_VAR o := 5; END_FUNCTION
`;

/** Statements that leave their result in `r`, and that result. */
type Case = [code: string, result: number];

/** A block per case, holding what it inherits from `base`. */
const program = (cases: Case[], base: string, own = ""): string =>
  `${cases
    .map(
      ([code], n) => `FUNCTION_BLOCK C${n} EXTENDS ${base}
VAR_OUTPUT r : DINT; END_VAR
VAR ${own} x : INT; q : REFERENCE TO INT; p : POINTER TO INT; END_VAR
${code}
END_FUNCTION_BLOCK`,
    )
    .join("\n")}
PROGRAM Main
VAR ${cases.map((_, n) => `c${n} : C${n};`).join(" ")} o : ARRAY[0..${cases.length - 1}] OF DINT; END_VAR
${cases.map((_, n) => `c${n}(); o[${n}] := c${n}.r;`).join(" ")}
END_PROGRAM`;

/** Each case's code with its result, as an expectation reads best. */
const listed = (cases: Case[], results: (number | string)[]): string[] =>
  cases.map(([code], n) => `${code} gives ${results[n]}`);

describe.skipIf(!hasGpp)("a call result used further", () => {
  let dir = "";
  let pch = "";
  let built = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-calluse-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (
    cases: Case[],
    source: string,
    options: Parameters<typeof compile>[1] = {},
  ): void => {
    const result = compile(source, {
      ...TWINCAT_PROFILE,
      ...options,
      headerFileName: "generated.hpp",
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `calluse_${built++}`,
      mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN prog;
  prog.run();
  for (int i = 0; i < ${cases.length}; i++) std::cout << (long)prog.O[i].get() << "\\n";
}
`,
    });
    expect(listed(cases, output.split(/\r?\n/))).toEqual(
      listed(
        cases,
        cases.map(([, value]) => value),
      ),
    );
  };

  describe("a REFERENCE TO PROPERTY of an inherited member", () => {
    const CASES: Case[] = [
      ["r := f.PRF.Rf().Num();", 7],
      ["r := f.PRF.PRF.Num();", 7],
      ["r := FIO(f.PR);", 8],
      ["r := FIO(fa[1].PR);", 8],
      ["pf := ADR(f); r := FIO(pf^.PR);", 8],
      ["f.PRF.PRT := 'abcd'; r := LEN(f.txt);", 4],
      ["r := FIS(f.PRS);", 5],
      ["r := FIA(f.PRA);", 4],
      ["r := FIV(f.PRA);", 4],
      ["r := FIF(f.PRF);", 8],
      ["r := FRR(f.PR);", 8],
      ["OUTP(o => f.PR); r := f.v;", 5],
      ["p := ADR(f.PR); r := p^;", 7],
      ["r := FIO(f.PRF.PR);", 8],
      ["st.r REF= x; r := FIO(st.r) + x;", 2],
      ["r := FVT(txts);", 3],
    ];
    // An inherited member comes before a global of its name
    const GLOBALS = "VAR_GLOBAL f : INT; fa : ARRAY[0..1] OF INT; END_VAR\n";

    it("works where the base is in the source", () => {
      run(CASES, BLOCK + FUNCTIONS + GLOBALS + program(CASES, "FB_B"));
    });

    it("works where the base is in a library", () => {
      const library = compileStlib([{ source: BLOCK, fileName: "b.st" }], {
        name: "BaseLib",
        version: "1.0.0",
        namespace: "baselib",
        ...TWINCAT_PROFILE,
      });
      expect(library.errors).toEqual([]);
      run(CASES, FUNCTIONS + program(CASES, "FB_B"), {
        libraries: [library.archive],
      });
    });
  });
});
