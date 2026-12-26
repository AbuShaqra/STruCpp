// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Instances and their arguments: the parameter order of a library's block,
 * interfaces beside ARRAYs, block members of a POU's own result, a library's
 * instance in a global's initial value, and addresses given to a conversion.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions, CompileResult } from "../../src/types.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  inoutPositionsOf,
  orderedInputs,
} from "../../src/library/block-parameter-order.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Dialect = Pick<CompileOptions, "features" | "dialect">;

const TWINCAT: Dialect = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const SETS: ReadonlyArray<readonly [string, Dialect]> = [
  ["default", {}],
  ["twincat3", TWINCAT],
];

function library(source: string): StlibArchive {
  const built = compileStlib([{ fileName: "LA.st", source }], {
    name: "LA",
    version: "1.0.0",
    namespace: "la",
  });
  expect(built.errors.map((e) => e.message)).toEqual([]);
  return JSON.parse(JSON.stringify(built.archive)) as StlibArchive;
}

function build(
  source: string,
  libraries: StlibArchive[] = [],
  dialect: Dialect = {},
): CompileResult {
  return compile(source, {
    ...dialect,
    headerFileName: "generated.hpp",
    libraries: libraries.map((l) => loadStlibArchive(l)),
  });
}

const messages = (list: ReadonlyArray<{ message: string }>): string[] =>
  list.map((e) => e.message);

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-binding-"));
  pchPath = createPCH(tempDir);
}, 60000);
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

let runs = 0;
/** The values of Main's `r : ARRAY[0..n] OF ...` after one cycle. */
function run(result: CompileResult, count: number): string {
  expect(messages(result.errors)).toEqual([]);
  const testName = `binding_${runs++}`;
  const dir = path.join(tempDir, testName);
  fs.mkdirSync(dir);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName,
    mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << static_cast<long long>(p.R[i].get()) << ' ';
  return 0;
}`,
  }).trim();
}

describe("Positional arguments of a library's block", () => {
  const BLOCKS = `FUNCTION_BLOCK FO
VAR_IN_OUT q : INT; END_VAR VAR_INPUT s : STRING; END_VAR VAR_OUTPUT o : INT; END_VAR
q := q + 1; o := LEN(s); END_FUNCTION_BLOCK
FUNCTION_BLOCK F3
VAR_INPUT a : INT; END_VAR VAR_IN_OUT q : INT; END_VAR VAR_OUTPUT o : INT; END_VAR VAR_INPUT b : INT; END_VAR
q := q + 1; o := a * 10 + b; END_FUNCTION_BLOCK
FUNCTION_BLOCK FX EXTENDS F3
VAR_IN_OUT t : INT; END_VAR VAR_INPUT c : INT; END_VAR
SUPER^(); t := t + c; END_FUNCTION_BLOCK
`;
  const USE = `FUNCTION_BLOCK FY EXTENDS F3
VAR_IN_OUT t : INT; END_VAR VAR_INPUT c : INT; END_VAR
SUPER^(); t := t + c; END_FUNCTION_BLOCK
TYPE SB : STRUCT f : F3; END_STRUCT; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..11] OF INT; fo : FO; f3 : F3; fx : FX; fy : FY; fa : ARRAY[0..1] OF F3; s : SB;
  u, v, w, x : INT; END_VAR
fo(u, 'abc'); r[0] := u; r[1] := fo.o;
f3(4, v, 5); r[2] := v; r[3] := f3.o;
fx(1, w, 2, x, 30); r[4] := w; r[5] := x; r[6] := fx.o;
fy(3, w, 4, x, 40); r[7] := w; r[8] := x; r[9] := fy.o;
fa[1](6, v, 7); r[10] := fa[1].o;
s.f(8, v, 9); r[11] := s.f.o;
END_PROGRAM
`;
  const VALUES = "1 3 1 45 1 30 12 2 70 34 67 89";

  it.skipIf(!hasGpp)("bind in declaration order, as in the sources", () => {
    expect(run(build(BLOCKS + USE), 12)).toBe(VALUES);
    const result = build(USE, [library(BLOCKS)]);
    expect(messages(result.warnings).join()).not.toContain("does not record");
    expect(run(result, 12)).toBe(VALUES);
  });

  it("are checked against the parameter they bind", () => {
    const use = (call: string): string[] =>
      messages(
        build(`PROGRAM Main VAR b : FO; q : INT; END_VAR ${call} END_PROGRAM`, [
          library(BLOCKS),
        ]).errors,
      );
    expect(use("b(q, 'abc');")).toEqual([]);
    expect(use("b('abc', q);").length).toBeGreaterThan(0);
  });

  it("records positions only for a block with both kinds", () => {
    const blocks = library(
      `${BLOCKS}FUNCTION_BLOCK FI VAR_INPUT a, b : INT; END_VAR END_FUNCTION_BLOCK`,
    ).manifest.functionBlocks;
    expect(blocks.map((b) => [b.name, b.inoutPositions])).toEqual([
      ["FO", [0]],
      ["F3", [1]],
      ["FX", [0]],
      ["FI", undefined],
    ]);
  });

  it("of an archive without the order warn, unless they are named", () => {
    const old = library(BLOCKS);
    for (const fb of old.manifest.functionBlocks) delete fb.inoutPositions;
    const warnings = (call: string): string =>
      messages(
        build(`PROGRAM Main VAR b : F3; q : INT; END_VAR ${call} END_PROGRAM`, [
          old,
        ]).warnings,
      ).join();
    expect(warnings("b(1, 2, q);")).toContain(
      "does not record the order of the VAR_INPUT and VAR_IN_OUT of 'F3'",
    );
    expect(warnings("b(a := 1, b := 2, q := q);")).not.toContain("record");
    expect(warnings("b(1, 2, q := q);")).not.toContain("record");
  });

  it("puts inputs first where the positions are missing or no order", () => {
    const names = (inoutPositions?: number[]): string =>
      orderedInputs({
        inputs: ["a", "b"],
        inouts: ["p", "q"],
        ...(inoutPositions !== undefined ? { inoutPositions } : {}),
      })
        .map(({ member }) => member)
        .join("");
    expect(names([0, 2])).toBe("paqb");
    expect(names([1, 3])).toBe("apbq");
    for (const bad of [undefined, [0], [2, 1], [0, 4], [0.5, 1], [-1, 0]]) {
      expect(names(bad)).toBe("abpq");
    }
    const decl = (blockType: string, ...n: string[]) => ({
      blockType,
      declarations: [{ names: n }],
    });
    expect(
      inoutPositionsOf([
        decl("VAR_IN_OUT", "p"),
        decl("VAR_OUTPUT", "o"),
        decl("VAR_INPUT", "a"),
        decl("VAR_IN_OUT", "q"),
      ]),
    ).toEqual([0, 2]);
  });
});

describe("An interface beside an ARRAY", () => {
  const TYPES = `INTERFACE It METHOD M : INT END_METHOD END_INTERFACE
INTERFACE It2 EXTENDS It METHOD M2 : INT END_METHOD END_INTERFACE
INTERFACE Iu METHOD U : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK Fok IMPLEMENTS It2 VAR_INPUT v : INT; END_VAR
METHOD PUBLIC M : INT M := v; END_METHOD METHOD PUBLIC M2 : INT M2 := v + 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK Fno END_FUNCTION_BLOCK
TYPE AI : ARRAY[0..1] OF It; S : STRUCT i : It; a : AI; END_STRUCT; END_TYPE
FUNCTION Fp : INT VAR_INPUT i : It; END_VAR Fp := i.M(); END_FUNCTION
FUNCTION Fa : INT VAR_INPUT a : ARRAY[0..1] OF It; END_VAR Fa := a[0].M() * 10 + a[1].M(); END_FUNCTION
FUNCTION Fv : INT VAR_INPUT a : ARRAY[*] OF It; END_VAR Fv := a[LOWER_BOUND(a, 1)].M(); END_FUNCTION
FUNCTION_BLOCK Fb VAR_INPUT i : It; a : ARRAY[0..1] OF It; END_VAR VAR_OUTPUT o : ARRAY[0..1] OF It; END_VAR
METHOD PUBLIC MM : INT VAR_INPUT i : It; a : ARRAY[0..1] OF It; END_VAR MM := 1; END_METHOD END_FUNCTION_BLOCK
`;
  const main = (body: string): string => `PROGRAM Main
VAR r : ARRAY[0..5] OF INT; i : It; a, a1 : ARRAY[0..1] OF It; a2 : ARRAY[0..1] OF It2; au : ARRAY[0..1] OF Iu;
  f, g : ARRAY[0..1] OF Fok; no : ARRAY[0..1] OF Fno; n : ARRAY[0..1] OF INT; ta : AI; s : S; fb : Fb; x : INT; END_VAR
${body}
END_PROGRAM
`;
  const REFUSED = [
    "i := a;",
    "i := f;",
    "i := n;",
    "i := ta;",
    "i := (a);",
    "s.i := a;",
    "a[0] := a1;",
    "a := i;",
    "s.a := i;",
    "ta := i;",
    "a := f;",
    "ta := f;",
    "s.a := f;",
    "a := au;",
    "a := n;",
    "n := a;",
    "f := a;",
    "f := no;",
    "x := Fp(a);",
    "x := Fp(i := f);",
    "x := Fa(f);",
    "x := Fa(au);",
    "x := Fa(i);",
    "x := Fv(i);",
    "x := Fv(f);",
    "fb(i := a);",
    "fb(a := f);",
    "fb(a := i);",
    "fb.i := a;",
    "fb.a := f;",
    "x := fb.MM(a, a);",
    "x := fb.MM(i, f);",
    "x := fb.MM(i, i);",
    "fb(o => i);",
    "fb(o => f);",
    "IF i = a THEN x := 1; END_IF;",
  ];
  for (const [set, dialect] of SETS) {
    it.each(REFUSED)(`refuses %s (${set})`, (body) => {
      const errors = messages(build(TYPES + main(body), [], dialect).errors);
      expect(errors.join()).toMatch(
        /^(Cannot (assign|store|pass|compare)|VAR_(INPUT|OUTPUT) '\w+' of type .* cannot be bound)/,
      );
    });
  }

  it("refuses the same of a library's declarations", () => {
    const lib = library(TYPES);
    for (const body of ["i := a;", "a := f;", "x := Fp(a);", "x := Fa(f);"]) {
      const { errors } = build(main(body), [lib]);
      expect(messages(errors).join(), body).toMatch(
        /^Cannot|^Argument 'i' of 'Fp'/,
      );
    }
  });

  it.skipIf(!hasGpp)("keeps what fits", () => {
    const body = `f[0].v := 3; f[1].v := 4; i := f[0];
a[0] := f[0]; a[1] := f[1]; r[0] := Fa(a); r[1] := Fv(a);
a2[0] := f[1]; a2[1] := f[0]; a1 := a2; r[2] := Fa(a1); r[3] := Fa(a2);
ta := a; s.a := ta; r[4] := Fa(s.a); g := f; r[5] := Fp(g[1]);
fb(i := i, a := a, o => a1);`;
    expect(run(build(TYPES + main(body)), 6)).toBe("34 3 43 43 34 4");
  });
});

describe("A block member of a POU's own result", () => {
  const TYPES = `FUNCTION_BLOCK FI
VAR_INPUT a : INT; END_VAR VAR_IN_OUT q : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC MM : INT VAR_INPUT k : INT; END_VAR MM := k + a; END_METHOD
o := a * 2; q := q + 1; END_FUNCTION_BLOCK
TYPE S2 : STRUCT fb : FI; END_STRUCT;
S : STRUCT fb : FI; fs : ARRAY[0..1] OF FI; n : S2; x : INT; END_STRUCT; TS : S; AS : ARRAY[0..1] OF S; END_TYPE
`;
  const CALLS = `F.fb(a := 4, q := z); F.fb(5, z, o => y); F.fs[1](a := 6, q := z);
F.n.fb(a := 7, q := z); F.x := z * 1000 + y * 10 + F.fb.MM(k := 1);`;
  const locals = "VAR z, y : INT; END_VAR";
  const forms: ReadonlyArray<
    readonly [string, (t: string, b: string) => string]
  > = [
    ["FUNCTION", (t, b) => `FUNCTION F : ${t} ${locals} ${b} END_FUNCTION\n`],
    [
      "METHOD",
      (t, b) =>
        `FUNCTION_BLOCK Q METHOD PUBLIC F : ${t} ${locals} ${b} END_METHOD END_FUNCTION_BLOCK\n`,
    ],
  ];
  for (const [form, pou] of forms) {
    const call = form === "FUNCTION" ? "F()" : "i.F()";
    const main = (t: string, body: string): string => `PROGRAM Main
VAR r : ARRAY[0..3] OF INT; t : ${t}; ${form === "METHOD" ? "i : Q;" : ""} END_VAR
t := ${call}; ${body}
END_PROGRAM
`;
    it.skipIf(!hasGpp)(`is called in a ${form}`, () => {
      const read =
        "r[0] := t.x; r[1] := t.fb.o; r[2] := t.fs[1].o; r[3] := t.n.fb.o;";
      for (const type of ["S", "TS"]) {
        const source = TYPES + pou(type, CALLS) + main(type, read);
        expect(run(build(source), 4)).toBe("4106 10 12 14");
      }
      const arrays =
        TYPES +
        pou("AS", "F[1].fb(a := 8, q := z); F[0].n.fb(9, z);") +
        main("AS", "r[0] := t[1].fb.o; r[1] := t[0].n.fb.o;");
      expect(run(build(arrays), 2)).toBe("16 18");
    });

    it(`is checked as any other call in a ${form}`, () => {
      const errors = (body: string): string =>
        messages(build(TYPES + pou("S", body) + main("S", "")).errors).join();
      expect(errors("F.fb(b := 4, q := z);")).toContain(
        "FI has no input or output named b",
      );
      expect(errors("F.n.fb(b := 4, q := z);")).toContain("no input or output");
      expect(errors("F.fb(a := 's', q := z);")).toContain(
        "Cannot assign STRING to INT",
      );
      expect(errors("F.fb(a := 1, q := 5);")).toContain("bound to a variable");
      expect(errors("F.x(a := 4);")).toContain("Cannot call 'F.x'");
      expect(errors("F.n(a := 4);")).toContain("Cannot call 'F.n'");
      expect(errors("F.fs(a := 4);")).toContain("Cannot call 'F.fs'");
      expect(errors("F.nope();")).toContain("Cannot call method 'nope'");
      expect(errors("F.fb.nope();")).toContain("has no method 'nope'");
    });
  }

  it.skipIf(!hasGpp)("is called with a library's block and STRUCT", () => {
    const source = `FUNCTION F : S ${locals} F.fb(5, z); F.x := z; END_FUNCTION
PROGRAM Main VAR r : ARRAY[0..1] OF INT; t : S; END_VAR t := F(); r[0] := t.fb.o; r[1] := t.x; END_PROGRAM
`;
    expect(run(build(source, [library(TYPES)]), 2)).toBe("10 1");
  });
});

describe("A library's instance in a global's initial value", () => {
  const LIBRARY = `FUNCTION_BLOCK FB
VAR_INPUT k : INT := 3; END_VAR VAR v : INT := 7; END_VAR
METHOD PUBLIC M : INT VAR_INPUT d : INT; END_VAR M := v + d; END_METHOD
PROPERTY PUBLIC P : INT GET P := v + 1; END_GET END_PROPERTY END_FUNCTION_BLOCK
VAR_GLOBAL gb : FB; gba : ARRAY[0..1] OF FB; END_VAR
`;
  const USE = `FUNCTION G : INT G := gb.M(1); END_FUNCTION
FUNCTION G2 : INT G2 := G(); END_FUNCTION
FUNCTION_BLOCK Own METHOD PUBLIC R : INT R := gb.M(2); END_METHOD END_FUNCTION_BLOCK
TYPE SO : STRUCT o : Own; END_STRUCT; END_TYPE
FUNCTION G3 : INT VAR o : Own; END_VAR G3 := o.R(); END_FUNCTION
FUNCTION G4 : INT VAR s : SO; END_VAR G4 := s.o.R(); END_FUNCTION
VAR_GLOBAL p1 : INT := gb.M(0); p2 : INT := G2(); p3 : INT := G3(); p4 : INT := G4();
  p5 : INT := gba[1].M(5); p6 : INT := gb.P; p7 : INT := p1 + 1; p8 : ARRAY[0..1] OF INT := [gb.M(6), 2]; END_VAR
PROGRAM Main VAR r : ARRAY[0..7] OF INT; END_VAR
r[0] := p1; r[1] := p2; r[2] := p3; r[3] := p4; r[4] := p5; r[5] := p6; r[6] := p7; r[7] := p8[0];
END_PROGRAM
`;
  const VALUES = "7 8 9 9 12 8 8 13";
  it.skipIf(!hasGpp)("is created before the global", () => {
    expect(run(build(USE, [library(LIBRARY)]), 8)).toBe(VALUES);
    expect(run(build(LIBRARY + USE), 8)).toBe(VALUES);
  });

  it("is refused as a STRUCT field's default", () => {
    const source =
      "TYPE S : STRUCT a : INT := gb.M(0); END_STRUCT; END_TYPE PROGRAM Main VAR v : S; END_VAR END_PROGRAM";
    expect(messages(build(source, [library(LIBRARY)]).errors)).toEqual([
      "The default of STRUCT field 'S.a' must be a constant expression: 'gb.M' is a METHOD call",
    ]);
  });
});

describe("An address given to a conversion", () => {
  const block = (body: string): string => `FUNCTION_BLOCK B
VAR_OUTPUT o : ARRAY[0..9] OF LINT; END_VAR
VAR p : POINTER TO B; q, q2 : POINTER TO INT; a : ARRAY[0..9] OF INT; n : INT := 4; l : LWORD; s, s2 : STRING; END_VAR
METHOD PUBLIC M : LWORD M := TO_LWORD(THIS); END_METHOD
${body}
END_FUNCTION_BLOCK
PROGRAM Main VAR r : ARRAY[0..9] OF LINT; b1 : B; i : INT; END_VAR
b1(); FOR i := 0 TO 9 DO r[i] := b1.o[i]; END_FOR; END_PROGRAM
`;
  for (const [set, dialect] of SETS) {
    it.skipIf(!hasGpp)(`is its number (${set})`, () => {
      const body = `p := THIS; q := ADR(a); q2 := ADR(a[3]); l := TO_LWORD(q);
IF TO_LWORD(THIS) = TO_LWORD(p) AND M() = TO_LWORD(ADR(THIS)) AND TO_ULINT((THIS)) = TO_ULINT(p) THEN o[0] := 1; END_IF;
o[1] := TO_LINT(TO_LWORD(q + 8)) - TO_LINT(l);
o[2] := TO_LINT(TO_ULINT(q - 2)) - TO_LINT(l);
o[3] := TO_LINT(TO_LWORD(2 + q)) - TO_LINT(l);
o[4] := TO_LINT(TO_LWORD(q + n)) - TO_LINT(l);
o[5] := TO_LINT(TO_LWORD((q + 8) - 2)) - TO_LINT(l);
o[6] := TO_LINT(TO_LWORD(MOVE(q + 2))) - TO_LINT(l);
o[7] := TO_LINT(q2 - q);
s := TO_STRING(THIS); s2 := TO_STRING(p); IF s = s2 THEN o[8] := 1; END_IF;
a[0] := 40; o[9] := TO_LINT(q^ + 2);`;
      expect(run(build(block(body), [], dialect), 10)).toBe(
        "1 8 -2 2 4 6 2 6 1 42",
      );
    });
  }

  it.skipIf(!hasGpp)("is its number whatever the pointer points at", () => {
    const types = ["TIME", "DT", "REAL", "LREAL", "BOOL", "STRING"];
    const each = (text: (i: number) => string): string =>
      types.map((_, i) => text(i)).join(" ");
    const source = `PROGRAM Main VAR r : ARRAY[0..5] OF INT; s, s2 : STRING;
${types.map((t, i) => `v${i} : ${t}; p${i} : POINTER TO ${t};`).join(" ")} END_VAR
${each(
  (
    i,
  ) => `p${i} := ADR(v${i}); s := TO_STRING(p${i}); s2 := TO_STRING(TO_LWORD(ADR(v${i})));
IF s = s2 THEN r[${i}] := 1; END_IF;
r[${i}] := r[${i}] + ULINT_TO_INT(TO_ULINT(p${i} + 8) - TO_ULINT(p${i}));`,
)}
END_PROGRAM
`;
    expect(run(build(source), 6)).toBe("9 9 9 9 9 9");
  });

  it("warns where the type is too narrow, and refuses the instance", () => {
    const narrow = build(block("n := TO_INT(q + 8); n := TO_INT(THIS);"));
    expect(messages(narrow.errors)).toEqual([]);
    expect(
      messages(narrow.warnings).filter((m) => m.includes("keeps only part")),
    ).toHaveLength(2);
    expect(messages(build(block("l := TO_LWORD(THIS^);")).errors)).toEqual([
      "Argument 'IN' of 'TO_LWORD' expects ANY_ELEMENTARY, got B",
    ]);
    const standard = `FUNCTION_BLOCK B VAR l : LWORD; END_VAR l := TO_LWORD(THIS); END_FUNCTION_BLOCK
PROGRAM Main VAR b1 : B; END_VAR b1(); END_PROGRAM`;
    expect(
      build(standard, [], { dialect: "iec-3" }).errors.length,
    ).toBeGreaterThan(0);
  });
});

describe("A parameter of a TYPE of an ARRAY[*]", () => {
  const TYPES = `TYPE TV : ARRAY[*] OF INT; TA : TV; T2 : ARRAY[*, *] OF INT; END_TYPE
FUNCTION F : INT VAR_IN_OUT q : TV; END_VAR F := q[LOWER_BOUND(q, 1)]; q[LOWER_BOUND(q, 1)] := 50; END_FUNCTION
FUNCTION Fi : INT VAR_INPUT q : TA; END_VAR Fi := q[UPPER_BOUND(q, 1)]; END_FUNCTION
FUNCTION Fn : INT VAR_IN_OUT q : TA; END_VAR Fn := F(q); END_FUNCTION
FUNCTION Fm : INT VAR_IN_OUT q : T2; END_VAR Fm := q[LOWER_BOUND(q, 1), UPPER_BOUND(q, 2)]; END_FUNCTION
FUNCTION_BLOCK B VAR_IN_OUT q : TV; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT VAR_IN_OUT z : TV; END_VAR M := z[LOWER_BOUND(z, 1) + 1]; END_METHOD
o := q[UPPER_BOUND(q, 1)]; END_FUNCTION_BLOCK
`;
  const MAIN = `PROGRAM Main VAR r : ARRAY[0..5] OF INT; a : ARRAY[2..4] OF INT := [1, 2, 3]; m : ARRAY[0..1, 2..3] OF INT := [1, 2, 3, 4]; b1 : B; END_VAR
r[0] := F(a); r[1] := Fn(a); r[2] := Fi(a); r[3] := Fm(m); b1(q := a); r[4] := b1.o; r[5] := b1.M(a); END_PROGRAM
`;
  it.skipIf(!hasGpp)("takes an ARRAY of any bounds", () => {
    expect(run(build(TYPES + MAIN), 6)).toBe("1 50 3 2 3 2");
    expect(run(build(MAIN, [library(TYPES)]), 6)).toBe("1 50 3 2 3 2");
  });
});
