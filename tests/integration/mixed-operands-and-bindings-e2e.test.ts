// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Operands of aliases and of mixed types, call results and pointers bound to
 * parameters, and mismatches the compiler refuses instead of g++.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const TWINCAT: Options = {
  dialect: JSON.parse(
    fs.readFileSync(
      fileURLToPath(new URL("../../dialects/twincat3.json", import.meta.url)),
      "utf-8",
    ),
  ) as DialectProfile,
};
const IEC3: Options = { dialect: "iec-3" };

const build = (source: string, options: Options = {}) =>
  compile(source, { headerFileName: "generated.hpp", ...options });
const errorsOf = (source: string, options?: Options): string[] =>
  build(source, options).errors.map((e) => e.message);
const warningsOf = (source: string, options?: Options): string[] => {
  const r = build(source, options);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return r.warnings.map((w) => w.message);
};
const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

let tempDir = "";
let pchPath = "";
let count = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-mixed-operands-"));
  pchPath = createPCH(tempDir);
});

afterAll(() => {
  if (tempDir !== "") fs.rmSync(tempDir, { recursive: true, force: true });
});

/** Builds and runs `source`; the values of Main's variables `r1` to `r<results>`. */
const run = (source: string, results: number, options?: Options): string => {
  const r = build(source, options);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  const values = Array.from(
    { length: results },
    (_, i) => `+p.R${i + 1}.get()`,
  );
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `mixed_${count++}`,
    mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${values.join(' << " " << ')};
}
`,
  });
};

const NUMBER_TYPES =
  "TYPE AR : REAL; AAR : AR; AL : LREAL; AI : INT; SR : INT(0..9); BIG : LINT; END_TYPE\n";

describe.skipIf(!hasGpp)("arithmetic beside an alias or a subrange", () => {
  it("divides an integer by a REAL alias as a real", () => {
    const vars =
      "r1, r2, r3, r4, r5 : LREAL; i : INT := 7; s : SR := 7; a : AR := 2.0; l : AL := 2.0; x : REAL := 2.0;";
    const body =
      "r1 := i / a; r2 := s / x; r3 := (s + 1) / l; r4 := (i / a) / 2; r5 := i / (i / a);";
    for (const set of [{}, TWINCAT, IEC3]) {
      expect(run(NUMBER_TYPES + main(vars, body), 5, set)).toBe(
        "3.5 3.5 4 1.75 2",
      );
    }
  });

  it("computes an INT alias beside a LINT alias in LINT", () => {
    expect(
      run(
        NUMBER_TYPES +
          main(
            "r1, r2 : LINT; a : AI := 3; b : BIG := 5000000000;",
            "r1 := a + b; r2 := b / a;",
          ),
        2,
      ),
    ).toBe("5000000003 1666666666");
  });

  it("types MAX, MIN, LIMIT, SEL and MUX of a REAL and an integer as the REAL", () => {
    const vars =
      "r1, r2, r3, r4, r5 : LREAL; i : INT := 7; d : DINT := 2; x : REAL := 7.5; b : BOOL := TRUE;";
    const body =
      "r1 := MAX(i, x) + 1; r2 := MAX(i, x) / d; r3 := d / -SEL(b, i, x); r4 := MIN(i, x, 9.5) / 2; r5 := MUX(1, i, x) * 2;";
    expect(run(main(vars, body), 5)).toBe("8.5 3.75 -0.266667 3.5 15");
  });

  it("scales an LTIME by a REAL alias", () => {
    expect(
      run(
        NUMBER_TYPES +
          main(
            "r1, r2 : BOOL; l : LTIME := LTIME#3s; a : AR := 1.5;",
            "r1 := l * a = LTIME#4500ms; r2 := l / a = LTIME#2s;",
          ),
        2,
      ),
    ).toBe("1 1");
  });
});

describe.skipIf(!hasGpp)("standard arithmetic functions of an alias", () => {
  it("takes variables, elements, members, results and literals", () => {
    const source =
      NUMBER_TYPES +
      `FUNCTION F : AR VAR_INPUT a : AR; END_VAR F := SUB(a, 1.0); END_FUNCTION
TYPE S : STRUCT a : AAR := 4.0; END_STRUCT; END_TYPE
` +
      main(
        "r1, r2, r3, r4, r5, r6, r7, r8 : LREAL; s1 : S; x : REAL := 2.0; i : INT := 3; e : ARRAY[1..2] OF AR := [3.0, 4.0]; l : AL := 8.0; ai1 : AI := 2;",
        `r1 := SUB(F(2.0), s1.a); r2 := ADD(e[1], e[2], x); r3 := DIV(x, s1.a);
r4 := MUL(-s1.a, 3); r5 := SUB(l, x); r6 := MUL(s1.a, i); r7 := ATAN2(s1.a, x);
r8 := MOD(ai1, i);`,
      );
    for (const set of [{}, TWINCAT, IEC3]) {
      expect(run(source, 8, set)).toBe("-3 9 0.5 -12 6 12 1.10715 2");
    }
  });
});

describe("ATAN2 of integers", () => {
  const vars =
    "r1, r2, r3, r4 : LREAL; i : INT := 1; d : DINT := 2; x : REAL := 2.0;";
  const body = "r1 := ATAN2(i, d); r2 := ATAN2(i, x);";

  it.skipIf(!hasGpp)(
    "computes in LREAL by default and in the TwinCAT set",
    () => {
      const source = main(
        vars,
        `${body} r3 := ATAN2(1, 2); r4 := ATAN2(1.0, 2);`,
      );
      for (const set of [{}, TWINCAT]) {
        expect(run(source, 4, set)).toBe("0.463648 0.463648 0.463648 0.463648");
      }
      expect(run(main(vars, "r1 := ATAN2(1, 2);"), 1, IEC3)).toBe("0.463648");
    },
  );

  it("refuses each typed integer under iec-3", () => {
    const refusal = (t: string): string =>
      `ATAN2 takes ANY_REAL (IEC 61131-3 Table 29), not the integer ${t}: convert it with ${t}_TO_LREAL or ${t}_TO_REAL`;
    expect(errorsOf(main(vars, body), IEC3)).toEqual([
      refusal("INT"),
      refusal("DINT"),
      refusal("INT"),
    ]);
  });
});

describe.skipIf(!hasGpp)("a date or time beside its long form", () => {
  const types =
    "TYPE ATI : TIME; ALT : LTIME; ADA : DATE; ATD : TOD; ADT : DT; END_TYPE\n";

  it("compares aliases by value", () => {
    const vars = `r1, r2, r3, r4, r5, r6 : BOOL; a : ATI := T#1s; l : ALT := LTIME#1s;
d : ADA := D#2020-01-02; ld1 : LDATE := LD#2020-01-02;
t : ATD := TOD#01:00:00; lt1 : LTOD := LTOD#01:00:00;
i : ADT := DT#2020-01-02-03:04:05; li : LDT := LDT#2020-01-02-03:04:05;`;
    const body =
      "r1 := EQ(a, l); r2 := EQ(d, ld1); r3 := EQ(t, lt1); r4 := EQ(i, li); r5 := GE(l, a, a); r6 := LT(a, l);";
    for (const set of [{}, TWINCAT, IEC3]) {
      expect(run(types + main(vars, body), 6, set)).toBe("1 1 1 1 1 0");
    }
  });

  it("selects the long form", () => {
    const vars = `r1, r2, r3, r4, r5, r6, r7 : BOOL; b : BOOL; k : INT := 1;
a : ATI := T#1s; t : TIME := T#1s; l : LTIME := LTIME#2s; o : LTIME;`;
    const body = `r1 := SEL(b, a, l) = a; r2 := MAX(l, a) > a; r3 := MUX(k, a, l) = l;
r4 := LIMIT(a, l, a) = a; o := MAX(a, l); r5 := o = LTIME#2s;
r6 := (MAX(t, l) + t) = LTIME#3s; r7 := EQ(SEL(b, t, l), t);`;
    for (const set of [{}, TWINCAT, IEC3]) {
      expect(run(types + main(vars, body), 7, set)).toBe("1 1 1 1 1 1 1");
    }
  });
});

describe.skipIf(!hasGpp)(
  "an INTERFACE METHOD's parameter named as a TYPE",
  () => {
    it("builds beside a later parameter of that TYPE", () => {
      const method = (tail: string): string =>
        `VAR_INPUT a : INT; q : A; END_VAR VAR_IN_OUT s : B; END_VAR VAR_OUTPUT e : INT; f : E; END_VAR ${tail}`;
      const source = `TYPE A : INT; B : STRUCT x : INT := 3; END_STRUCT; E : (e1, e2) := e2; END_TYPE
INTERFACE I1 METHOD M : INT ${method("END_METHOD")} END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I1
METHOD PUBLIC M : INT ${method("M := a * 10 + q + s.x; e := 4; f := E#e1; END_METHOD")}
END_FUNCTION_BLOCK
${main("r1, r2 : INT; f1 : F; it : I1; s1 : B;", "it := f1; r1 := it.M(a := 1, q := 2, s := s1, e => r2);")}`;
      for (const set of [{}, TWINCAT, IEC3]) {
        expect(run(source, 2, set)).toBe("15 4");
      }
    });

    it("builds where two bases declare the METHOD", () => {
      const method =
        "METHOD M : INT VAR_INPUT a : INT; q : A; END_VAR END_METHOD";
      const source = `TYPE A : INT; END_TYPE
INTERFACE I1 ${method} END_INTERFACE
INTERFACE I2 ${method} END_INTERFACE
INTERFACE I3 EXTENDS I1, I2 END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I3
METHOD PUBLIC M : INT VAR_INPUT a : INT; q : A; END_VAR M := a * 10 + q; END_METHOD
END_FUNCTION_BLOCK
${main("r1 : INT; f1 : F; it : I3;", "it := f1; r1 := it.M(1, 2);")}`;
      expect(run(source, 1)).toBe("12");
    });
  },
);
