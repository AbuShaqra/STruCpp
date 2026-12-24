// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Valid programs that were refused: a block's own METHOD named like a
 * PROGRAM, subranges as duration factors, selections of an alias, PROPERTYs
 * of a call result and in/outs of a REFERENCE TO.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const file = (relative: string): string =>
  fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const STD = JSON.parse(
  fs.readFileSync(file("libs/iec-std-functions.stlib"), "utf-8"),
) as StlibArchive;
const SETS = {
  default: {},
  twincat3: {
    dialectFiles: [file("dialects/twincat3.json")],
    dialectIO: nodeDialectIO,
  },
  "iec-3": { dialect: "iec-3" },
} satisfies Record<string, Options>;
type SetName = keyof typeof SETS;
const ALL: SetName[] = ["default", "twincat3", "iec-3"];
const VENDOR: SetName[] = ["default", "twincat3"];

const build = (
  source: string,
  set: SetName = "default",
  libraries: StlibArchive[] = [],
) =>
  compile(source, {
    headerFileName: "generated.hpp",
    ...SETS[set],
    libraries: [STD, ...libraries],
  });
const errorsOf = (...args: Parameters<typeof build>): string[] =>
  build(...args).errors.map((e) => e.message);
const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-valid-refused-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

/** The members `results` of Main after one run. */
const run = (results: string[], ...args: Parameters<typeof build>): string => {
  const r = build(...args);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `t${count++}`,
    mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${results.map((n) => `+p.${n}.get()`).join(' << " " << ')};
}
`,
  });
};

const PROGRAM_NM =
  "PROGRAM Nm VAR_INPUT a : INT; END_VAR a := 100; END_PROGRAM\n";
const COUNTER = `FUNCTION_BLOCK A0 VAR v : INT; END_VAR
METHOD PUBLIC nm v := v + 1; END_METHOD
END_FUNCTION_BLOCK
`;
const DERIVED = `FUNCTION_BLOCK B EXTENDS A0
METHOD PUBLIC go : INT nm(); go := v; END_METHOD
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)("a block's own member named like a PROGRAM", () => {
  it.each(ALL)("calls the inherited METHOD (%s)", (set) => {
    const source = `${PROGRAM_NM}${COUNTER}${DERIVED}${main("b1 : B; r : INT;", "r := b1.go();")}`;
    expect(run(["R"], source, set)).toBe("1");
  });

  it.each(ALL)("calls a library base's METHOD (%s)", (set) => {
    const lib = compileStlib([{ source: COUNTER, fileName: "l.st" }], {
      name: "L1",
      version: "1.0.0",
      namespace: "l1",
    });
    expect(lib.errors.map((e) => e.message)).toEqual([]);
    const source = `${PROGRAM_NM}${DERIVED}${main("b1 : B; r : INT;", "r := b1.go();")}`;
    expect(run(["R"], source, set, [lib.archive])).toBe("1");
  });

  it.each(ALL)("calls it with arguments and for its value (%s)", (set) => {
    const source = `${PROGRAM_NM}FUNCTION_BLOCK B
METHOD PUBLIC nm : INT VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR nm := i * 2; o := 1; END_METHOD
METHOD PUBLIC go : INT VAR k : INT; END_VAR go := nm(i := 4, o => k) + nm(2) + k; nm(1); END_METHOD
END_FUNCTION_BLOCK
${main("b1 : B; r : INT;", "r := b1.go();")}`;
    expect(run(["R"], source, set)).toBe("13");
  });

  it.each(VENDOR)("calls an ACTION, also from the body (%s)", (set) => {
    const source = `${PROGRAM_NM}FUNCTION_BLOCK B VAR_OUTPUT v : INT; END_VAR
METHOD PUBLIC go nm(); END_METHOD
nm();
ACTION nm : v := v + 1; END_ACTION
END_FUNCTION_BLOCK
${main("b1 : B; r : INT;", "b1(); b1.go(); r := b1.v;")}`;
    expect(run(["R"], source, set)).toBe("2");
  });

  it("calls a PROGRAM's own METHOD", () => {
    const source = `${PROGRAM_NM}PROGRAM Main VAR r : INT; END_VAR
METHOD nm r := r + 1; END_METHOD
nm();
END_PROGRAM
`;
    expect(run(["R"], source, "twincat3")).toBe("1");
  });

  it("writes a METHOD's result and reads a PROPERTY of that name", () => {
    const source = `TYPE S : STRUCT a : INT; END_STRUCT; END_TYPE
${PROGRAM_NM}FUNCTION_BLOCK B
METHOD PUBLIC nm : S nm.a := 4; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK C VAR s1 : S; END_VAR
PROPERTY PUBLIC nm : S GET nm := s1; END_GET END_PROPERTY
METHOD PUBLIC go : INT s1.a := 9; go := nm.a; END_METHOD
END_FUNCTION_BLOCK
${main("b1 : B; c1 : C; o : S; r, q, w : INT;", "o := b1.nm(); r := o.a; q := c1.go(); w := Nm.a;")}`;
    expect(run(["R", "Q", "W"], source, "twincat3")).toBe("4 9 0");
  });

  it("still reaches a PROGRAM no member hides", () => {
    const source = `PROGRAM Nm VAR_OUTPUT q : INT; END_VAR q := q + 1; END_PROGRAM
FUNCTION_BLOCK B
METHOD PUBLIC go : INT Nm(); go := Nm.q; END_METHOD
END_FUNCTION_BLOCK
${main("b1 : B; r : INT;", "r := b1.go();")}`;
    expect(run(["R"], source, "twincat3")).toBe("1");
    expect(errorsOf(source).join("\n")).toContain(
      "a call of PROGRAM NM from another POU needs the feature program_methods",
    );
  });
});

const SUBRANGE = "TYPE SU : INT(-10..10); SA : SU; END_TYPE\n";

describe("a subrange beside a date or time", () => {
  it.skipIf(!hasGpp).each(ALL)("scales a duration (%s)", (set) => {
    const vars =
      "s : SU := 3; a : ARRAY[0..1] OF SA := [2, 3]; t : TIME := T#6s; r1, r2, r3, r4, r5, r6 : TIME; l1, l2 : LTIME;";
    const body = `r1 := MUL_TIME(t, s); r2 := DIV_TIME(IN2 := a[1], IN1 := t);
r3 := MUL(t, a[0]); r4 := DIV(t, s); r5 := s * T#1s; r6 := t / a[0];
l1 := MUL_LTIME(LTIME#6s, s); l2 := DIV_LTIME(LTIME#6s, s);`;
    expect(
      run(
        ["R1", "R2", "R3", "R4", "R5", "R6", "L1", "L2"],
        `${SUBRANGE}${main(vars, body)}`,
        set,
      ),
    ).toBe("18000 2000 12000 2000 3000 3000 18000000000 2000000000");
  });

  it.each(ALL)("is refused where its base type is (%s)", (set) => {
    const errors = (type: string, body: string): string[] =>
      errorsOf(
        `${SUBRANGE}${main(`s : ${type} := 3; t : TIME; d : DATE; b : BOOL;`, body)}`,
        set,
      );
    for (const body of [
      "t := t + s;",
      "t := s - t;",
      "t := MAX(t, s);",
      "b := EQ(t, s);",
      "d := d - s;",
    ]) {
      const asBase = errors("INT", body);
      expect(asBase).toHaveLength(1);
      expect(errors("SU", body)).toEqual(asBase);
      expect(errors("SA", body)).toEqual(asBase);
    }
  });
});

describe("SEL and MUX of a type and its alias", () => {
  const TYPES = `TYPE S : STRUCT a : INT; END_STRUCT; AS1 : S; AA : AS1; S2 : STRUCT a : INT; END_STRUCT;
AI : INT; SU : INT(0..5); END_TYPE
FUNCTION_BLOCK F1 VAR_OUTPUT q : INT; END_VAR q := q + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK F2 END_FUNCTION_BLOCK
TYPE AF : F1; END_TYPE
FUNCTION FS : INT VAR_INPUT p : S; END_VAR FS := p.a; END_FUNCTION
`;

  it.skipIf(!hasGpp).each(ALL)("gives the selected value (%s)", (set) => {
    const vars =
      "x : S := (a := 1); y : AS1 := (a := 2); z : AA := (a := 3); o : S; b : BOOL; f : F1; g : AF; h : F1; i : INT := 1; j : AI := 4; k : SU := 5; r1, r2, r3, r4, r5, r6 : INT;";
    const body = `o := SEL(TRUE, x, y); r1 := o.a; z := MUX(2, x, y, z); r2 := z.a;
r3 := FS(SEL(b, SEL(TRUE, x, y), z)); g(); g(); h := SEL(TRUE, f, g); r4 := h.q;
r5 := SEL(TRUE, i, j); r6 := MUX(1, j, k);`;
    expect(
      run(
        ["R1", "R2", "R3", "R4", "R5", "R6"],
        `${TYPES}${main(vars, body)}`,
        set,
      ),
    ).toBe("2 3 2 2 4 5");
  });

  it.skipIf(!hasGpp).each(VENDOR)(
    "takes what a pointer points to (%s)",
    (set) => {
      const vars =
        "x : S := (a := 1); y : AS1 := (a := 2); p : POINTER TO AS1; q : REFERENCE TO S; r, w : INT;";
      const body =
        "p := ADR(y); q REF= y; x := SEL(TRUE, x, p^); r := x.a; x.a := 7; x := SEL(FALSE, q, x); w := x.a;";
      expect(run(["R", "W"], `${TYPES}${main(vars, body)}`, set)).toBe("2 2");
    },
  );

  it.each(ALL)("reports a mixed selection once (%s)", (set) => {
    const errors = (body: string): string[] =>
      errorsOf(
        `${TYPES}${main("x : S; y : S2; i : INT; f : F1; g : F2; b : BOOL; s : STRING; j : AI;", body)}`,
        set,
      );
    const struct = "'SEL' mixes S and S2; a selection takes one type";
    expect(errors("x := SEL(b, x, y);")).toEqual([struct]);
    expect(errors("x := MOVE(SEL(b, x, y));")).toEqual([struct]);
    expect(errors("x := MUX(1, x, i);")).toEqual([
      "'MUX' mixes S and INT; a selection takes one type",
    ]);
    expect(errors("f := SEL(b, f, g);")).toEqual([
      "'SEL' mixes F1 and F2; a selection of an instance takes instances of its FUNCTION_BLOCK only",
    ]);
    expect(errors("s := SEL(b, i, j);")).toEqual([
      "Cannot assign INT to STRING",
    ]);
  });
});

describe("a PROPERTY of a call result", () => {
  const BLOCK = `TYPE S : STRUCT a : INT; END_STRUCT; AS1 : S; EN : (e1, e2, e3); END_TYPE
INTERFACE I1 PROPERTY PI : DINT GET END_GET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK B0 PROPERTY PUBLIC PZ : DINT GET PZ := 5; END_GET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS B0 IMPLEMENTS I1
VAR v : AS1 := (a := 7); x : INT := 3; END_VAR
METHOD PUBLIC Me : REFERENCE TO B Me REF= THIS^; END_METHOD
METHOD PUBLIC Mp : POINTER TO B Mp := THIS; END_METHOD
METHOD PUBLIC It : I1 It := THIS^; END_METHOD
PROPERTY PUBLIC PS : AS1 GET PS := v; END_GET SET v := PS; END_SET END_PROPERTY
PROPERTY PUBLIC PE : EN GET PE := e3; END_GET END_PROPERTY
PROPERTY PUBLIC PX : INT GET PX := x; END_GET SET x := PX; END_SET END_PROPERTY
PROPERTY PUBLIC PT : TIME GET PT := T#2s; END_GET END_PROPERTY
PROPERTY PUBLIC PD : DINT GET PD := 40; END_GET END_PROPERTY
PROPERTY PUBLIC PI : DINT GET PI := 6; END_GET END_PROPERTY
PROPERTY PUBLIC PR : REFERENCE TO INT GET PR REF= x; END_GET END_PROPERTY
PROPERTY PUBLIC PQ : STRING GET PQ := 'abc'; END_GET END_PROPERTY
END_FUNCTION_BLOCK
`;

  it.skipIf(!hasGpp).each([
    ["o := MOVE(b1.Me().PS); r := o.a;", "7"],
    ["o := SEL(FALSE, b1.Mp()^.PS, y); r := o.a;", "7"],
    ["y.a := 9; b1.Me().PS := y; o := b1.Me().PS; r := o.a;", "9"],
    ["t := ADD(b1.Me().PT, T#1s); r := TO_INT(t / T#1ms);", "3000"],
    ["t := b1.Me().PX * T#1s + b1.Me().PT; r := TO_INT(t / T#1ms);", "5000"],
    ["r := TO_INT(ADD(b1.Me().PD, 1, 2));", "43"],
    ["r := TO_INT(b1.Mp()^.PD);", "40"],
    ["r := TO_INT(ADD(b1.It().PI, 1, 2) + MAX(b1.Me().PZ, 2));", "14"],
    ["e := SEL(TRUE, e1, b1.Me().PE); IF e = e3 THEN r := 1; END_IF;", "1"],
    ["b1.Me().PX := 5; r := MAX(b1.Me().PX, 2) + b1.Me().PR;", "10"],
    ["r := LEN(CONCAT(b1.Me().PQ, 'x'));", "4"],
  ])("has its value in %s", (body, expected) => {
    const vars = "b1 : B; o, y : S; r : INT; t : TIME; e : EN;";
    expect(run(["R"], `${BLOCK}${main(vars, body)}`, "twincat3")).toBe(
      expected,
    );
  });

  it.each([
    "r := b1.Me().PT;",
    "t := b1.Me().PX + T#1s;",
    "b1.Me().PX := 'abc';",
    "b1.Me().PX := T#1s;",
    "s := b1.Me().PX;",
  ])("is refused in %s as on a variable", (body) => {
    const errors = (b: string): string[] =>
      errorsOf(
        `${BLOCK}${main("b1 : B; r : INT; t : TIME; s : STRING;", b)}`,
        "twincat3",
      );
    const plain = errors(body.replace(".Me()", ""));
    expect(plain).toHaveLength(1);
    expect(errors(body)).toEqual(plain);
  });
});

describe("a VAR_IN_OUT of a REFERENCE TO", () => {
  const BLOCKS = `FUNCTION_BLOCK S VAR_INPUT a : INT; END_VAR METHOD PUBLIC W : INT W := 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS S METHOD PUBLIC OVERRIDE W : INT W := 2; END_METHOD END_FUNCTION_BLOCK
TYPE AS1 : S; AD : D; END_TYPE
`;
  const STRUCTS = `TYPE S : STRUCT a : INT; END_STRUCT; D EXTENDS S : STRUCT b : INT; END_STRUCT; AS1 : S; AD : D; END_TYPE
`;
  const PARAMETERS =
    "VAR_INPUT i : INT; END_VAR VAR_IN_OUT p : REFERENCE TO S; END_VAR";
  const pous = (body: string): string =>
    `FUNCTION F : INT ${PARAMETERS} ${body} END_FUNCTION
FUNCTION_BLOCK FX ${PARAMETERS} ${body} END_FUNCTION_BLOCK
FUNCTION_BLOCK FM METHOD PUBLIC M : INT ${PARAMETERS} ${body} END_METHOD END_FUNCTION_BLOCK
`;
  const program = (type: string): string =>
    `VAR_GLOBAL ge : ${type}; END_VAR
PROGRAM Main
VAR_EXTERNAL ge : ${type}; END_VAR
VAR y : ${type}; ar : ARRAY[0..2] OF ${type}; j : INT := 1; x1 : FX; m1 : FM; r, q, w : INT; END_VAR
y.a := 10; F(i := 1, p := y); x1(i := 1, p := y); m1.M(i := 1, p := y); r := y.a;
ar[1].a := 20; F(i := 1, p := ar[j]); x1(i := 1, p := ar[j]); m1.M(i := 1, p := ar[j]); q := ar[1].a;
ge.a := 30; F(i := 1, p := ge); x1(i := 1, p := ge); m1.M(i := 1, p := ge); w := ge.a;
END_PROGRAM
`;

  it.skipIf(!hasGpp).each([
    ["AS1", "13 23 33"],
    ["D", "16 26 36"],
    ["AD", "16 26 36"],
  ])("takes a block of type %s", (type, expected) => {
    const source = `${BLOCKS}${pous("p.a := p.a + p.W();")}${program(type)}`;
    for (const set of VENDOR) {
      expect(run(["R", "Q", "W"], source, set)).toBe(expected);
    }
  });

  it.skipIf(!hasGpp).each(["AS1", "D", "AD"])(
    "takes a STRUCT of type %s",
    (type) => {
      const source = `${STRUCTS}${pous("p.a := p.a + 5;")}${program(type)}`;
      expect(run(["R", "Q", "W"], source, "twincat3")).toBe("25 35 45");
    },
  );

  it.skipIf(!hasGpp)("rebinds a REFERENCE TO an alias", () => {
    const source = `${BLOCKS}VAR_GLOBAL g2 : S; END_VAR
FUNCTION F : INT VAR_IN_OUT p : REFERENCE TO S; END_VAR VAR_EXTERNAL g2 : S; END_VAR p.a := 7; p REF= g2; END_FUNCTION
PROGRAM Main
VAR_EXTERNAL g2 : S; END_VAR
VAR y : AS1; rr : REFERENCE TO AS1; r, q : INT; END_VAR
g2.a := 3; rr REF= y; F(rr); r := rr.a; q := y.a;
END_PROGRAM
`;
    expect(run(["R", "Q"], source)).toBe("3 7");
  });

  it("refuses a base, an unrelated type and a REFERENCE TO a derived block", () => {
    const errors = (
      types: string,
      target: string,
      vars: string,
      body: string,
    ) =>
      errorsOf(
        `${types}FUNCTION F : INT VAR_IN_OUT p : REFERENCE TO ${target}; END_VAR END_FUNCTION
${main(vars, body)}`,
        "twincat3",
      );
    expect(errors(BLOCKS, "D", "y : S;", "F(y);")).toEqual([
      "VAR_IN_OUT 'p' of type REFERENCE TO D cannot be bound to 'y', of type S: it refers only to a D",
    ]);
    expect(errors(STRUCTS, "D", "y : S;", "F(y);")).toEqual([
      "VAR_IN_OUT 'p' of type REFERENCE TO D cannot refer to a variable of type S",
    ]);
    // A callee's REF= could make it refer to a base instance
    expect(
      errors(BLOCKS, "S", "y : D; r : REFERENCE TO D;", "r REF= y; F(r);"),
    ).toEqual([
      "VAR_IN_OUT 'p' of type REFERENCE TO S cannot be bound to 'r', of type REFERENCE TO D: it refers only to a S",
    ]);
  });
});

describe("an instance a call gives", () => {
  const TYPES = `FUNCTION_BLOCK F1 VAR_INPUT a : INT := 5; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK F2 END_FUNCTION_BLOCK
TYPE HO : STRUCT v : F1; w : F2; ar : ARRAY[0..1] OF F1; END_STRUCT; AF : F1; END_TYPE
FUNCTION FF : F1 VAR_INPUT i : INT; END_VAR FF.a := i; END_FUNCTION
FUNCTION FH : HO VAR_INPUT i : INT; END_VAR FH.v.a := i; FH.ar[1].a := i + 1; END_FUNCTION
FUNCTION_BLOCK FM METHOD PUBLIC M : F1 M.a := 6; END_METHOD END_FUNCTION_BLOCK
`;
  const VARS = "o : F1; al : AF; m1 : FM; b : BOOL; r, q : INT;";

  it.skipIf(!hasGpp).each(VENDOR)("is selected (%s)", (set) => {
    const body =
      "o := SEL(b, FF(8), o); r := o.a; o := MUX(0, m1.M(), al); q := o.a;";
    expect(run(["R", "Q"], `${TYPES}${main(VARS, body)}`, set)).toBe("8 6");
  });

  it.skipIf(!hasGpp)("is selected as a member of the result", () => {
    const body =
      "o := SEL(b, FH(1).v, o); r := o.a; o := SEL(b, FH(3).ar[1], al); q := o.a;";
    expect(run(["R", "Q"], `${TYPES}${main(VARS, body)}`, "twincat3")).toBe(
      "1 4",
    );
  });

  it("is refused in a comparison, a mixed selection and a conversion", () => {
    const errors = (body: string, set: SetName = "twincat3"): string[] =>
      errorsOf(`${TYPES}${main(VARS, body)}`, set);
    expect(errors("b := FF(8) = o;", "default")).toEqual([
      "'FF()' is an instance of FUNCTION_BLOCK 'F1', which = cannot compare",
    ]);
    expect(errors("b := FH(1).v = o;")).toEqual([
      "'FH().V' is an instance of FUNCTION_BLOCK 'F1', which = cannot compare",
    ]);
    expect(errors("b := FH(1).ar = FH(1).ar;")).toEqual([
      "'FH().AR' is an ARRAY, which = cannot compare; compare its elements",
    ]);
    expect(errors("o := SEL(b, FH(1).w, o);")).toEqual([
      "'SEL' mixes F2 and F1; a selection of an instance takes instances of its FUNCTION_BLOCK only",
    ]);
    expect(errors("r := TO_INT(FH(1).v);")).toEqual([
      "Argument 'IN' of 'TO_INT' is an instance of F1: a conversion takes one value; convert one it gives",
    ]);
    const off = errors("o := SEL(b, FH(1).v, o);", "default");
    expect(off).toHaveLength(1);
    expect(off[0]).toContain("needs the feature call_result_access");
  });
});
