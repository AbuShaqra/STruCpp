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
METHOD PUBLIC Pf : POINTER TO FB_X Pf := ADR(THIS^); END_METHOD
METHOD PUBLIC Vs : S1 Vs := s1; Vs.it := THIS^; Vs.p := ADR(v); Vs.r REF= v; END_METHOD
PROPERTY PUBLIC PR : REFERENCE TO INT GET PR REF= v; END_GET END_PROPERTY
PROPERTY PUBLIC PRS : REFERENCE TO S2 GET PRS REF= s2; END_GET END_PROPERTY
PROPERTY PUBLIC PRA : REFERENCE TO A4 GET PRA REF= va; END_GET END_PROPERTY
PROPERTY PUBLIC PRT : REFERENCE TO STRING GET PRT REF= txt; END_GET END_PROPERTY
PROPERTY PUBLIC PP : POINTER TO S2 GET PP := ADR(s2); END_GET END_PROPERTY
PROPERTY PUBLIC PRF : REFERENCE TO FB_X GET PRF REF= THIS^; END_GET END_PROPERTY
PROPERTY PUBLIC PV : INT GET PV := v; END_GET SET v := PV; END_SET END_PROPERTY
PROPERTY PUBLIC PVs : S1 GET PVs := s1; PVs.it := THIS^; PVs.p := ADR(v); PVs.r REF= v; END_GET END_PROPERTY
PROPERTY PUBLIC PRO : INT GET PRO := v; END_GET END_PROPERTY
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
TYPE MI : INT; SR : INT(0..100); EN : (E1, E2, E3); END_TYPE
FUNCTION_BLOCK FB_T
VAR PUBLIC mi : MI := 4; sr : SR := 5; en : EN := E2; g : FB_X; END_VAR
METHOD PUBLIC Rf : REFERENCE TO FB_T Rf REF= THIS^; END_METHOD
METHOD PUBLIC Pm : POINTER TO MI Pm := ADR(mi); END_METHOD
METHOD PUBLIC Pe : POINTER TO EN Pe := ADR(en); END_METHOD
METHOD PUBLIC Vb : FB_X Vb := g; END_METHOD
PROPERTY PUBLIC PRM : REFERENCE TO MI GET PRM REF= mi; END_GET END_PROPERTY
PROPERTY PUBLIC PRR : REFERENCE TO SR GET PRR REF= sr; END_GET END_PROPERTY
PROPERTY PUBLIC PRE : REFERENCE TO EN GET PRE REF= en; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION FMI : INT VAR_IN_OUT x : MI; END_VAR x := x + 1; FMI := x; END_FUNCTION
FUNCTION FSR : INT VAR_IN_OUT x : SR; END_VAR x := x + 1; FSR := x; END_FUNCTION
FUNCTION FEN : INT VAR_IN_OUT x : EN; END_VAR x := E3; FEN := 1; END_FUNCTION
FUNCTION FRM : INT VAR_INPUT x : REFERENCE TO MI; END_VAR x := x + 1; FRM := x; END_FUNCTION
FUNCTION FRE : INT VAR_INPUT x : REFERENCE TO EN; END_VAR x := E3; FRE := 1; END_FUNCTION
FUNCTION FRA : INT VAR_INPUT x : REFERENCE TO ARRAY[0..3] OF INT; END_VAR x[2] := 9; FRA := x[2]; END_FUNCTION
FUNCTION_BLOCK FB_O
VAR_INPUT ri : REFERENCE TO INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR_IN_OUT io : INT; END_VAR
METHOD PUBLIC MO : INT VAR_OUTPUT o : INT; END_VAR o := 6; MO := 1; END_METHOD
o := 6; io := io + 1; ri := ri + 10;
END_FUNCTION_BLOCK
FUNCTION FNR : REFERENCE TO INT VAR_INPUT a : REFERENCE TO INT; END_VAR FNR REF= a; END_FUNCTION
`;

/** Statements that leave their result in `r`, and that result. */
type Case = [code: string, result: number];

/** What a case beside those of an inherited member declares. */
const OWN = "h : FB_T; fo : FB_O; x2 : INT; rt : REF_TO INT;";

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

  describe("a REFERENCE TO PROPERTY or member behind a call", () => {
    const CASES: Case[] = [
      // VAR_IN_OUT
      ["r := FIO(f.Me().PR);", 8],
      ["r := FIO(f.Rf().PR);", 8],
      ["r := FIO(f.Vs().it.PR);", 8],
      ["r := FIO(f.Vs().r);", 8],
      ["r := FIO(f.Pf()^.PR);", 8],
      ["r := FIO(f.Rf().PRS.n);", 5],
      ["r := FIO(f.Rf().PRA[2]);", 4],
      ["r := FIO(f.Rf().PP^.n);", 5],
      ["r := FIS(f.Rf().PRS);", 5],
      ["r := FIA(f.Rf().PRA);", 4],
      ["r := FIV(f.Rf().PRA);", 4],
      ["r := FIF(f.Rf().PRF);", 8],
      ["r := FMI(h.Rf().PRM);", 5],
      ["r := FIO(h.Rf().PRM);", 5],
      ["r := FSR(h.Rf().PRR);", 6],
      ["r := FEN(h.Rf().PRE); r := h.en;", 2],
      // REFERENCE TO input
      ["r := FRR(f.Me().PR);", 8],
      ["r := FRR(f.Rf().v);", 8],
      ["r := FRR(f.Vs().p^);", 8],
      ["r := FRR(f.Rf().PRS.n);", 5],
      ["r := FRR(h.Rf().mi);", 5],
      ["r := FRM(h.Rf().PRM);", 5],
      ["r := FRM(h.Pm()^);", 5],
      ["r := FRE(h.Rf().PRE); r := h.en;", 2],
      ["r := FRE(h.Pe()^); r := h.en;", 2],
      ["r := FRA(f.Rf().PRA); r := f.va[2];", 9],
      // ADR, REF and REF=
      ["p := ADR(f.Me().PR); r := p^;", 7],
      ["p := ADR(f.Rf().PR); r := p^;", 7],
      ["p := ADR(f.Rf().PRS.n); r := p^;", 4],
      ["rt := REF(f.Me().PR); r := rt^;", 7],
      ["rt := REF(f.Vs().p^); r := rt^;", 7],
      ["q REF= f.Me().PR; r := q;", 7],
      ["q REF= f.Vs().r; r := q;", 7],
      ["q REF= f.Vs().p^; q := 9; r := f.v;", 9],
      ["q REF= h.Pm()^; r := q;", 4],
      ["q REF= h.Rf().mi; r := q;", 4],
      // Outputs
      ["OUTP(o => f.Me().PR); r := f.v;", 5],
      ["OUTP(o => f.Rf().PR); r := f.v;", 5],
      ["OUTP(o => f.Vs().r); r := f.v;", 5],
      ["OUTP(o => f.Me().PV); r := f.v;", 5],
      ["fo(io := f.Me().PR, ri := x, o => f.Rf().PR); r := f.v + x;", 16],
      ["fo(io := x, ri := f.Vs().it.PR, o => x2); r := f.v;", 17],
      // Stores
      ["f.Vs().it.PV := 9; r := f.v;", 9],
      ["f.Vs().it.PR := 9; r := f.v;", 9],
      ["f.Vs().r := 9; r := f.v;", 9],
      ["f.PVs.it.PV := 9; r := f.v;", 9],
      ["f.Rf().PVs.it.PV := 9; r := f.v;", 9],
      ["f.Rf().PVs.p^ := 9; r := f.v;", 9],
      ["f.Me().PV.3 := TRUE; r := f.v;", 15],
      ["f.Rf().PRF.PV.3 := TRUE; r := f.v;", 15],
      ["f.Vs().it.PV.0 := FALSE; r := f.v;", 6],
      // Reads
      ["r := LEN(f.Rf().PRT) + ABS(f.Me().PR);", 10],
    ];

    it("is the variable it refers to", () => {
      run(CASES, BLOCK + FUNCTIONS + program(CASES, "FB_B", OWN));
    });
  });

  describe("a call as the source of REF= and of REF", () => {
    const CASES: Case[] = [
      ["q REF= THIS^.Me().PR; r := q;", 7],
      ["q REF= THIS.Me().PR; r := q;", 7],
      ["q REF= THIS^.Rf().va[2]; r := q;", 3],
      ["q REF= THIS^.Vs().p^; r := q;", 7],
      ["q REF= THIS^.g.Me().PR; r := q;", 7],
      ["q REF= THIS^.Ri(); r := q;", 7],
      ["q REF= THIS^.v; r := q;", 7],
      ["q REF= SUPER^.Me().PR; r := q;", 7],
      ["THIS^.q REF= g.Me().PR; r := q;", 7],
      ["THIS^.q REF= THIS^.Me().Me().PR; r := q;", 7],
      ["THIS^.q REF= SUPER^.Me().PR; r := q;", 7],
      ["THIS^.q REF= g.Ri(); r := q;", 7],
      ["THIS^.q REF= Ri(); r := q;", 7],
      ["THIS^.q REF= (v); r := q;", 7],
      ["SUPER^.s1.r REF= g.Me().PR; r := s1.r;", 7],
      ["rt := REF(THIS^.Me().PR); r := rt^;", 7],
      ["rt := REF(SUPER^.Rf().v); r := rt^;", 7],
    ];

    it("may start with THIS or SUPER and go on after the call", () => {
      const own = `g : FB_X; ${OWN}`;
      run(CASES, BLOCK + FUNCTIONS + program(CASES, "FB_X", own));
    });
  });

  describe("a returned REFERENCE TO as the target of an output", () => {
    const CASES: Case[] = [
      ["OUTP(o => f.Ri()); r := f.v;", 5],
      ["OUTP(o => (f.Ri())); r := f.v;", 5],
      ["OUTP(o => f.Rf().Ri()); r := f.v;", 5],
      ["pf := ADR(f); OUTP(o => pf^.Ri()); r := f.v;", 5],
      ["OUTP(o => FNR(x)); r := x;", 5],
      ["r := fo.MO(o => f.Ri()) + f.v;", 7],
      ["fo(io := x, ri := x, o => f.Ri()); r := f.v;", 6],
      ["OUTP(EN := FALSE, o => f.Ri()); r := f.v;", 7],
    ];

    it("is the variable it refers to", () => {
      run(CASES, BLOCK + FUNCTIONS + program(CASES, "FB_B", OWN));
    });
  });
});

describe("a call result that is a copy", () => {
  const messages = (code: string): string[] =>
    compile(BLOCK + FUNCTIONS + program([[code, 0]], "FB_B", OWN), {
      ...TWINCAT_PROFILE,
    }).errors.map((e) => e.message);
  const TEMPORARY = (what: string): string =>
    `A call result cannot be ${what}: it is a temporary value; assign the result to a variable first`;
  const GIVES = (what: string, property: string): string =>
    `${what} needs a variable, not the value PROPERTY '${property}' gives: its getter returns a copy; assign it to a variable first`;
  const MEMBER =
    "Cannot store into a member of the value of PROPERTY 'PVs': its getter returns a copy; assign the whole property instead";

  it.each([
    ["q REF= f.Rf().PV;", GIVES("A reference", "PV")],
    ["q REF= f.Me().PV;", GIVES("A reference", "PV")],
    ["q REF= f.Rf().PVs.n;", GIVES("A reference", "PVs")],
    ["q REF= THIS^.f.Me().PV;", GIVES("A reference", "PV")],
    ["rt := REF(f.Me().PV);", GIVES("A reference", "PV")],
    ["p := ADR(f.Rf().PV);", GIVES("ADR()", "PV")],
    ["p := ADR(f.Rf().PVs.n);", GIVES("ADR()", "PVs")],
    [
      "p := ADR(f.Vs().n);",
      "ADR() requires a variable reference, not an expression",
    ],
    ["r := FRR(f.Rf().PV);", GIVES("REFERENCE TO input 'x'", "PV")],
    [
      "r := FRR(f.Rf().txt);",
      "REFERENCE TO INT cannot refer to a STRING(80) variable",
    ],
    [
      "q REF= f.Rf().txt;",
      "REFERENCE TO INT cannot refer to a STRING(80) variable",
    ],
    [
      "r := FIO(f.Rf().PVs.n);",
      "VAR_IN_OUT 'x' must be bound to a variable, not the value of PROPERTY 'PVs': its getter returns a copy",
    ],
    ["f.Rf().PVs.n := 9;", MEMBER],
    ["OUTP(o => f.Rf().PVs.n);", MEMBER],
    ["OUTP(o => f.Vs().n);", TEMPORARY("written")],
    ["f.Vs().n := 9;", TEMPORARY("written")],
    ["f.Vs().it := f;", TEMPORARY("written")],
    ["f.Vs().r REF= x;", TEMPORARY("written")],
    ["f.Me() := fa[1];", TEMPORARY("written")],
    // The PROPERTY refers into the block returned by value
    ["q REF= h.Vb().PR;", TEMPORARY("bound to a reference")],
    ["h.Vb().PR := 3;", TEMPORARY("written")],
    ["f.Rf().PRO.3 := TRUE;", "Property 'PRO' of 'FB_X' has no SET accessor"],
    ["OUTP(o => f.Num());", "'o' output must be bound to a variable"],
  ])("is refused in %s", (code, message) => {
    expect(messages(code)).toEqual([message]);
  });

  it("is refused in an initial value", () => {
    const errors = (member: string): string[] =>
      compile(
        `${BLOCK}FUNCTION_BLOCK FB_I VAR g : FB_X; ${member} END_VAR END_FUNCTION_BLOCK`,
        TWINCAT_PROFILE,
      ).errors.map((e) => e.message);
    expect(errors("p : POINTER TO INT := ADR(g.Rf().PR);")).toEqual([]);
    expect(errors("p : POINTER TO INT := ADR(g.Rf().PV);")).toEqual([
      GIVES("ADR()", "PV"),
    ]);
    expect(errors("p : POINTER TO INT := ADR(g.Vs().n);")).toEqual([
      "ADR() requires a variable reference, not an expression",
    ]);
    expect(errors("q : REFERENCE TO INT REF= g.Rf().PV;")).toEqual([
      GIVES("A reference", "PV"),
    ]);
  });
});

describe("what a call gives, in a declaration and through a copy", () => {
  const program = (declared: string, body: string): string => `
FUNCTION_BLOCK FX
VAR_OUTPUT n : INT := 1; v : INT := 4; END_VAR
PROPERTY PR : REFERENCE TO INT GET PR REF= n; END_GET END_PROPERTY
METHOD Rf : REFERENCE TO FX Rf REF= THIS^; END_METHOD
METHOD Vf : FX Vf := THIS^; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FK
VAR x : FX; END_VAR
PROPERTY PB : FX GET PB := x; END_GET END_PROPERTY
PROPERTY PI2 : REFERENCE TO FX GET PI2 REF= x; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION FIO : INT VAR_IN_OUT x : INT; END_VAR x := x + 1; END_FUNCTION
PROGRAM Main
VAR k : FK; f : FX; q : REFERENCE TO INT; i, j : INT; p : POINTER TO INT; ${declared} END_VAR
${body}
END_PROGRAM`;
  const errors = (declared: string, body: string): string[] =>
    compile(program(declared, body), TWINCAT_PROFILE).errors.map(
      (e) => e.message,
    );

  it.each(["k.PB.PR := 3;", "q REF= k.PB.PR;", "i := FIO(k.PB.PR);"])(
    "refuses %s, whose reference leads into a copy",
    (body) => {
      expect(errors("", body)).toEqual([
        expect.stringContaining("its getter returns a copy"),
      ]);
    },
  );

  it("takes the same through a REFERENCE TO, and reads the copy", () => {
    expect(errors("", "k.PI2.PR := 3; q REF= k.PI2.PR; i := k.PB.PR;")).toEqual(
      [],
    );
  });

  it("refuses an initial REF= of another type or of a copy", () => {
    expect(errors("r : REFERENCE TO DINT REF= f.Rf().v;", "")).toEqual([
      "REFERENCE TO DINT cannot refer to an INT variable",
    ]);
    expect(errors("r : REFERENCE TO INT REF= f.Vf().v;", "")).toHaveLength(1);
  });

  it.skipIf(!hasGpp)("binds an initial REF= to a member behind a call", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-initial-ref-"));
    try {
      const result = compile(
        program(
          "r : REFERENCE TO INT REF= f.Rf().v;",
          "i := r; r := 9; j := f.v;",
        ),
        { ...TWINCAT_PROFILE, headerFileName: "generated.hpp" },
      );
      expect(result.errors).toEqual([]);
      const output = compileAndRunStandalone({
        tempDir: dir,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        pchPath: createPCH(dir),
        testName: "initial_ref",
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { static strucpp::Program_MAIN m; m.run(); std::cout << m.I.get() << " " << m.J.get(); }
`,
      });
      expect(output.trim()).toBe("4 9");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
