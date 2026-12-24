// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: members reached through an alias of a STRUCT, ARRAY[*] arguments, values
 * of unlike kinds, REF= and REF() into a REF_TO, blocks that hold themselves and
 * variables too large to link: each runs, or the compiler refuses it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = fileURLToPath(
  new URL("../../dialects/twincat3.json", import.meta.url),
);
type Options = Partial<CompileOptions>;
const DEFAULT: Options = {};
const TC: Options = { dialectFiles: [TWINCAT], dialectIO: nodeDialectIO };
const IEC3: Options = { dialect: "iec-3" };

const errorsOf = (st: string, options: Options = DEFAULT): string[] =>
  compile(st, options).errors.map((e) => e.message);
const warningsOf = (st: string, options: Options = DEFAULT): string[] =>
  compile(st, options).warnings.map((e) => e.message);

const library = (source: string): StlibArchive => {
  const built = compileStlib([{ source, fileName: "lib.st" }], {
    name: "bindlib",
    version: "1.0.0",
    namespace: "bindlib",
    stNamespace: "BindLib",
  });
  expect(built.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(built.archive)));
};

let dir = "";
let pch = "";
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-composite-bindings-"));
  pch = createPCH(dir);
}, 60_000);
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});

/** The values PROGRAM Main leaves in its ARRAY `r`, or the fault that ended it. */
const run = (st: string, options: Options = DEFAULT): string => {
  const result = compile(st, { headerFileName: "generated.hpp", ...options });
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath: pch,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `t${count++}`,
    mainCode: `#include <iostream>
int main() {
  static strucpp::Program_MAIN p;
  try { p.run(); } catch (const std::exception& e) { std::cout << "fault: " << e.what(); return 0; }
  for (auto& v : p.R) std::cout << static_cast<long long>(v.get()) << " ";
}
`,
  });
};

const main = (vars: string, body: string): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("an enumeration field behind an alias of its STRUCT", () => {
  const TYPES = `TYPE E : (ea, eb, ec); EA1 : E;
S : STRUCT e : EA1 := ec; END_STRUCT; TT : S; T3 : TT;
W : STRUCT m : TT; a : ARRAY[0..1] OF TT; END_STRUCT; WA : W; AR : ARRAY[0..1] OF T3; END_TYPE
VAR_GLOBAL g : TT; END_VAR
FUNCTION F : DINT VAR_INPUT x : TT; y : AR; END_VAR F := x.e * 2 + y[1].e; END_FUNCTION
FUNCTION_BLOCK FB VAR m : TT; END_VAR
METHOD PUBLIC M1 : DINT VAR a : T3; END_VAR M1 := a.e * 3 + m.e; END_METHOD
END_FUNCTION_BLOCK
`;
  const SOURCE =
    TYPES +
    main(
      "v : T3; a : AR; w : WA; p : REF_TO TT; f1 : FB; l : LINT; r : ARRAY[0..14] OF DINT;",
      `p := REF(v);
r[0] := v.e * 7; r[1] := v.e + 1; r[2] := v.e - 1; r[3] := v.e MOD 2; r[4] := -v.e;
r[5] := g.e * 7; r[6] := a[1].e * 7; r[7] := w.m.e * 7; r[8] := w.a[1].e * 7; r[9] := p^.e * 7;
r[10] := F(v, a); r[11] := f1.M1(); l := v.e; r[12] := l; v.e := v.e - 1; r[13] := v.e; r[14] := w.m.e;`,
    );

  it.skipIf(!hasGpp).each([
    ["default", DEFAULT],
    ["TwinCAT", TC],
  ])("is a number in arithmetic (%s)", (_set, options) => {
    expect(run(SOURCE, options)).toBe("14 3 1 0 -2 14 14 14 14 14 6 8 2 1 2");
  });

  it("is refused in arithmetic under iec-3, as without the alias", () => {
    const operator = (type: string): string[] =>
      errorsOf(
        `TYPE E : (ea, eb, ec); S : STRUCT e : E := ec; END_STRUCT; TT : S; END_TYPE\n` +
          main(`v : ${type}; x : DINT;`, "x := v.e * 7;"),
        IEC3,
      );
    expect(operator("TT")).toEqual([
      "Operator '*' cannot be applied to the enumeration E; convert it first, for example with TO_INT",
    ]);
    expect(operator("TT")).toEqual(operator("S"));
  });

  it("is checked in a store, as without the alias", () => {
    expect(
      errorsOf(
        `TYPE E : (ea, eb); S : STRUCT e : E; t : TIME; END_STRUCT; TT : S; END_TYPE\n` +
          main("v : TT; x : DINT;", "v.e := 'x'; x := v.t; v.nope := 1;"),
      ),
    ).toEqual([
      "Cannot assign STRING to E",
      "Cannot assign TIME to DINT",
      "STRUCT 'S' has no member 'nope'",
    ]);
  });
});

describe("an ARRAY[*] parameter", () => {
  const TYPES = `TYPE AI : INT; SU : INT(0..9); E : (ea, eb); S : STRUCT m : INT; END_STRUCT;
A3I : ARRAY[0..2] OF AI; PI : REF_TO INT; ST5 : STRING[5]; END_TYPE
INTERFACE II METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FBB IMPLEMENTS II METHOD PUBLIC M : INT END_METHOD END_FUNCTION_BLOCK
`;
  const SECTIONS = ["VAR_INPUT", "VAR_IN_OUT", "VAR_OUTPUT"];
  const call = (section: string, element: string, argument: string): string =>
    TYPES +
    `FUNCTION V : INT ${section} i : ARRAY[*] OF ${element}; END_VAR V := 1; END_FUNCTION\n` +
    main(
      `x : ${argument}; y : INT;`,
      `y := V(i ${section === "VAR_OUTPUT" ? "=>" : ":="} x);`,
    );
  const view = (section: string, want: string, have: string): string =>
    `${section} 'i' of type ARRAY[*] OF ${want} cannot view an array of ${have}: its elements are another C++ type; declare the array of ${want} or pass a copy`;

  it.each(SECTIONS)("refuses elements of an alias in a %s", (section) => {
    for (const [want, have] of [
      ["INT", "AI"],
      ["AI", "INT"],
      ["ST5", "STRING"],
    ] as const) {
      const st = call(section, want, `ARRAY[0..2] OF ${have}`);
      for (const options of [DEFAULT, TC, IEC3]) {
        const [message, ...more] = errorsOf(st, options);
        expect(more).toEqual([]);
        expect(message?.replace("STRING(80)", "STRING")).toBe(
          view(section, want, have),
        );
      }
    }
    expect(errorsOf(call(section, "INT", "A3I"))).toEqual([
      view(section, "INT", "AI"),
    ]);
  });

  it("refuses them behind a REF_TO, in a METHOD and in a block", () => {
    const text = view("VAR_IN_OUT", "INT", "AI");
    expect(
      errorsOf(
        TYPES +
          `FUNCTION V : INT VAR_IN_OUT i : ARRAY[*] OF INT; END_VAR V := 1; END_FUNCTION
FUNCTION_BLOCK K VAR_IN_OUT i : ARRAY[*] OF INT; END_VAR
METHOD PUBLIC M : INT VAR_IN_OUT i : ARRAY[*] OF INT; END_VAR M := 1; END_METHOD
END_FUNCTION_BLOCK
` +
          main(
            "a : A3I; p : REF_TO A3I := REF(a); k1 : K; y : INT;",
            "y := V(p^); y := k1.M(a); k1(i := a);",
          ),
      ),
    ).toEqual([text, text, text]);
  });

  it("refuses one value, once", () => {
    for (const section of SECTIONS) {
      for (const type of [
        "SU",
        "S",
        "E",
        "FBB",
        "II",
        "REF_TO INT",
        "PI",
        "INT",
      ]) {
        expect(errorsOf(call(section, "INT", type)), type).toHaveLength(1);
      }
    }
    const inOut = (type: string): string =>
      `VAR_IN_OUT 'i' of type ARRAY[*] OF INT cannot be bound to a variable of type ${type}`;
    for (const type of ["SU", "S", "E", "FBB", "II", "REF_TO INT", "PI"]) {
      expect(errorsOf(call("VAR_IN_OUT", "INT", type))).toEqual([inOut(type)]);
    }
  });

  it.skipIf(!hasGpp)("still views arrays of its own element", () => {
    expect(
      run(
        TYPES +
          `TYPE A3 : ARRAY[0..2] OF INT; H : STRUCT a : A3; END_STRUCT; HA : H; END_TYPE
FUNCTION V : INT VAR_IN_OUT i : ARRAY[*] OF INT; END_VAR i[1] := i[1] + 1; V := i[1]; END_FUNCTION
FUNCTION VA : INT VAR_INPUT i : ARRAY[*] OF AI; END_VAR VA := i[1]; END_FUNCTION
FUNCTION VS : INT VAR_IN_OUT i : ARRAY[*] OF SU; END_VAR i[1] := 7; VS := i[1]; END_FUNCTION
FUNCTION L : INT VAR_IN_OUT i : ARRAY[*] OF STRING; END_VAR L := LEN(i[1]); END_FUNCTION
` +
          main(
            `a : A3 := [1, 2, 3]; h1 : HA := (a := [4, 5, 6]); p : REF_TO A3 := REF(a); q : REFERENCE TO A3 := REF(a);
ai1 : A3I := [7, 8, 9]; su1 : ARRAY[0..2] OF SU; s1 : ARRAY[0..1] OF STRING[5] := ['a', 'bb']; r : ARRAY[0..6] OF INT;`,
            `r[0] := V(a); r[1] := V(h1.a); r[2] := V(p^); r[3] := V(q); r[4] := VA(ai1); r[5] := VS(su1); r[6] := L(s1);`,
          ),
      ),
    ).toBe("3 6 4 5 8 7 2");
  });
});

describe("a value of another kind", () => {
  const TYPES = `TYPE SU : INT(0..9); S : STRUCT m : INT; END_STRUCT; AR : ARRAY[0..2] OF INT; END_TYPE
INTERFACE II METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FBB IMPLEMENTS II METHOD PUBLIC M : INT END_METHOD END_FUNCTION_BLOCK
`;
  const assigned = (to: string, from: string, options = DEFAULT): string[] =>
    errorsOf(TYPES + main(`x : ${from}; y : ${to};`, "y := x;"), options);

  it.each([
    ["ARRAY[0..2] OF INT", "SU"],
    ["AR", "SU"],
    ["II", "SU"],
    ["II", "AR"],
    ["SU", "AR"],
    ["SU", "II"],
    ["FBB", "II"],
  ])("is refused in an assignment to %s from %s", (to, from) => {
    for (const options of [DEFAULT, TC, IEC3]) {
      const found = assigned(to, from, options);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(/^Cannot assign /);
    }
  });

  it.each([
    ["SU", "S"],
    ["SU", "FBB"],
    ["SU", "AR"],
    ["S", "SU"],
    ["FBB", "II"],
    ["POINTER TO INT", "TIME"],
    ["REF_TO FBB", "II"],
  ])("is refused as an argument for %s from %s", (to, from) => {
    const input = `VAR_INPUT i : ${to}; END_VAR`;
    const st =
      TYPES +
      `FUNCTION F : INT ${input} F := 1; END_FUNCTION
FUNCTION_BLOCK K ${input}
METHOD PUBLIC M : INT ${input} M := 1; END_METHOD
END_FUNCTION_BLOCK
` +
      main(
        `x : ${from}; y : INT; k1 : K;`,
        "y := F(x);\ny := k1.M(x);\nk1(i := x);",
      );
    for (const options of [DEFAULT, TC]) {
      expect(compile(st, options).errors.map((e) => e.line)).toEqual([
        10, 11, 12,
      ]);
    }
  });

  it.each([
    ["II", "INT"],
    ["AR", "SU"],
    ["TIME", "AR"],
    ["POINTER TO INT", "S"],
  ])("is refused as the variable of an output of %s: %s", (from, to) => {
    const output = `VAR_OUTPUT o : ${from}; END_VAR`;
    const st =
      TYPES +
      `FUNCTION F : INT ${output} F := 1; END_FUNCTION
FUNCTION_BLOCK K ${output}
METHOD PUBLIC M : INT ${output} M := 1; END_METHOD
END_FUNCTION_BLOCK
` +
      main(
        `x : ${to}; y : INT; k1 : K;`,
        "y := F(o => x);\ny := k1.M(o => x);\nk1(o => x);",
      );
    for (const options of [DEFAULT, TC]) {
      expect(compile(st, options).errors.map((e) => e.line)).toEqual([
        10, 11, 12,
      ]);
    }
  });

  it("is refused for a library's block and FUNCTION", () => {
    const libraries = [
      library(`TYPE LSU : INT(0..9); END_TYPE
FUNCTION LF : INT VAR_INPUT i : LSU; END_VAR LF := i; END_FUNCTION
FUNCTION_BLOCK LK VAR_INPUT i : ARRAY[0..2] OF INT; END_VAR VAR_OUTPUT o : ARRAY[0..2] OF INT; END_VAR END_FUNCTION_BLOCK`),
    ];
    const st =
      TYPES +
      main(
        "s1 : S; x : SU; k1 : LK; y : INT;",
        "y := LF(s1);\nk1(i := x);\nk1(o => x);",
      );
    expect(compile(st, { libraries }).errors.map((e) => e.line)).toEqual([
      6, 7, 8,
    ]);
  });

  it("is refused where REF= binds a REFERENCE TO", () => {
    for (const options of [DEFAULT, TC]) {
      expect(
        errorsOf(
          TYPES + main("x : II; r : REFERENCE TO FBB;", "r REF= x;"),
          options,
        ),
      ).toEqual(["A reference to FBB cannot refer to a variable of type II"]);
    }
  });

  it("copies a pointer to a composite into a number's in/out, as one to a number", () => {
    const bound = (pointee: string): string[] =>
      warningsOf(
        TYPES +
          "FUNCTION F : INT VAR_IN_OUT i : LWORD; END_VAR F := 1; END_FUNCTION\n" +
          main(`x : POINTER TO ${pointee}; y : INT;`, "y := F(x);"),
      );
    for (const pointee of ["INT", "S", "FBB", "AR"]) {
      expect(bound(pointee)).toEqual([
        `VAR_IN_OUT 'i' of type LWORD is bound to a variable of type POINTER TO ${pointee}; it is passed by copy-in / copy-out, not by reference`,
      ]);
    }
  });

  it.skipIf(!hasGpp)(
    "fits: an instance in an interface, a REFERENCE TO output in a subrange or enumeration",
    () => {
      expect(
        run(
          `TYPE SU : INT(0..9); E : (ea, eb, ec); END_TYPE
INTERFACE II METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FBB IMPLEMENTS II METHOD PUBLIC M : INT M := 6; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK K VAR_INPUT i : REFERENCE TO INT; END_VAR
VAR_OUTPUT o : REFERENCE TO INT; b : FBB; END_VAR
o REF= i;
END_FUNCTION_BLOCK
FUNCTION G : INT VAR_INPUT p : POINTER TO FBB; q : II; l : LWORD; END_VAR G := p^.M() + q.M(); IF l = 0 THEN G := 0; END_IF; END_FUNCTION
` +
            main(
              "y : INT := 2; x : SU; e1 : E; n : INT; k1 : K; t : II; f : FBB; r : ARRAY[0..4] OF INT;",
              `k1(i := y, o => x); k1(i := y, o => e1); k1(i := y, o => n); k1(i := y, b => t);
r[0] := x; r[1] := e1; r[2] := n; r[3] := t.M(); r[4] := G(ADR(f), f, ADR(f));`,
            ),
        ),
      ).toBe("2 2 2 6 12");
    },
  );
});

describe("REF= on a REF_TO", () => {
  it.skipIf(!hasGpp).each([
    ["default", DEFAULT],
    ["TwinCAT", TC],
  ])("binds a global, its member, element and alias (%s)", (_set, options) => {
    expect(
      run(
        `TYPE T : STRUCT p : REF_TO INT; END_STRUCT; RI : REF_TO INT; END_TYPE
VAR_GLOBAL gp : REF_TO INT; g : T; ga : ARRAY[0..1] OF REF_TO INT; gr : RI; gx : INT := 7; END_VAR
FUNCTION F : INT VAR_INPUT i : INT; END_VAR gp REF= gx; F := gp^ + i; END_FUNCTION
FUNCTION_BLOCK FB VAR z : INT := 9; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M ga[0] REF= z; END_METHOD
g.p REF= z; o := g.p^;
END_FUNCTION_BLOCK
FUNCTION_BLOCK B0 VAR gp : REFERENCE TO INT; gx : REF_TO INT; z : INT := 5; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK B1 EXTENDS B0 VAR_OUTPUT o : INT; END_VAR gp REF= z; gx REF= z; o := gp * 10 + gx^; END_FUNCTION_BLOCK
` +
          main(
            "f1 : FB; f2 : B1; y : INT := 3; i : INT := 1; l : REF_TO INT; r : ARRAY[0..9] OF INT;",
            `gp REF= gx; g.p REF= gx; ga[i] REF= y; gr REF= y; l REF= y;
r[0] := gp^; r[1] := g.p^; r[2] := ga[1]^; r[3] := gr^; ga[1]^ := 12; r[4] := y; r[5] := l^; r[6] := F(1);
f1(); r[7] := f1.o; f1.M(); r[8] := ga[0]^; f2(); r[9] := f2.o;`,
          ),
        options,
      ),
    ).toBe("7 7 3 3 12 12 8 9 9 55");
  });

  it.skipIf(!hasGpp)("binds a global of a CONFIGURATION and a library", () => {
    const configuration = `CONFIGURATION C VAR_GLOBAL gp : REF_TO INT; ga : ARRAY[0..1] OF REF_TO INT; END_VAR
RESOURCE R1 ON PLC TASK t(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH t : Main; END_RESOURCE END_CONFIGURATION
PROGRAM Main
VAR_EXTERNAL gp : REF_TO INT; ga : ARRAY[0..1] OF REF_TO INT; END_VAR
VAR y : INT := 3; r : ARRAY[0..1] OF INT; END_VAR
gp REF= y; ga[1] REF= y; r[0] := gp^; r[1] := ga[1]^ + 1;
END_PROGRAM
`;
    expect(run(configuration)).toBe("3 4");
    expect(
      run(
        main(
          "y : INT := 3; r : ARRAY[0..0] OF INT;",
          "lp REF= y; r[0] := lp^;",
        ),
        { libraries: [library("VAR_GLOBAL lp : REF_TO INT; END_VAR")] },
      ),
    ).toBe("3");
  });

  it("still cannot bind a PROPERTY", () => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK FB VAR p : REF_TO INT; END_VAR
PROPERTY PUBLIC Q : REF_TO INT GET Q := p; END_GET SET p := Q; END_SET END_PROPERTY
END_FUNCTION_BLOCK
` + main("f : FB; x : INT;", "f.Q REF= x;"),
      ),
    ).toEqual([
      "REF= cannot bind the PROPERTY 'f.Q', a REF_TO: assign it with ':= REF(...)'",
    ]);
  });
});

describe("REF() in a structure initializer", () => {
  const S = "TYPE S : STRUCT n : REF_TO INT; k : INT := 2; END_STRUCT; ";

  it.skipIf(!hasGpp).each([
    ["default", DEFAULT],
    ["TwinCAT", TC],
    ["iec-3", IEC3],
  ])("sets a REF_TO field or input (%s)", (_set, options) => {
    expect(
      run(
        `${S}TT : S; N : STRUCT s : S; a : ARRAY[0..1] OF S; END_STRUCT;
RI : REF_TO INT; Q : STRUCT n : RI; m : REF_TO REF_TO INT; q : REF_TO ARRAY[0..1] OF INT; b : REF_TO B0; END_STRUCT; END_TYPE
VAR_GLOBAL g : INT := 6; gs : S := (n := REF(g)); END_VAR
FUNCTION_BLOCK B VAR_INPUT n : REF_TO INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := n^; END_FUNCTION_BLOCK
FUNCTION_BLOCK B0 VAR_OUTPUT o : INT := 8; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK B1 EXTENDS B0 END_FUNCTION_BLOCK
FUNCTION F : INT VAR y : INT := 9; s : S := (n := REF(y)); END_VAR F := s.n^; END_FUNCTION
` +
          main(
            `i : INT := 4; j : INT := 5; p : REF_TO INT := REF(i); a : ARRAY[0..1] OF INT := [7, 1]; fd : B1;
s1 : S := (n := REF(i)); b1 : B := (n := REF(j)); x : N := (s := (n := REF(i)), a := [(n := REF(j)), (n := NULL)]);
y : ARRAY[0..1] OF TT := [(n := REF(j)), (n := REF(a[1]))]; q1 : Q := (n := REF(i), m := REF(p), q := REF(a), b := REF(fd));
r : ARRAY[0..12] OF INT;`,
            `r[0] := s1.n^; r[1] := s1.k; b1(); r[2] := b1.o; r[3] := x.s.n^; r[4] := x.a[0].n^; r[5] := y[0].n^; r[6] := y[1].n^;
r[7] := q1.n^; r[8] := q1.m^^; r[9] := q1.q^[0]; r[10] := q1.b^.o; r[11] := gs.n^; r[12] := F();`,
          ),
        options,
      ),
    ).toBe("4 2 5 4 5 5 1 4 4 7 8 6 9");
  });

  it("refuses another type, a value, a constant and a bit", () => {
    const initial = (vars: string): string[] =>
      errorsOf(`${S}END_TYPE\n` + main(vars, ";"));
    expect(initial("i : REAL; s1 : S := (n := REF(i));")).toEqual([
      "Cannot assign REF_TO REAL to REF_TO INT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
    ]);
    for (const value of ["i", "5"]) {
      expect(initial(`i : INT; s1 : S := (n := ${value});`)).toEqual([
        "Element 'n' of S is a REF_TO: an initializer takes only REF(...) of a variable or NULL",
      ]);
    }
    expect(initial("w : WORD; s1 : S := (n := REF(w.1));")).toHaveLength(1);
    expect(
      errorsOf(
        `${S}END_TYPE
PROGRAM Main VAR CONSTANT c : INT := 3; END_VAR VAR s1 : S := (n := REF(c)); END_VAR END_PROGRAM`,
      ),
    ).toHaveLength(1);
  });

  it("is refused in the default of a STRUCT's field, as REF() of the field itself", () => {
    const field = (path: string, declaration: string): void => {
      expect(
        errorsOf(
          `VAR_GLOBAL g : INT; END_VAR
${S}PS : STRUCT n : POINTER TO INT; END_STRUCT; W : STRUCT ${declaration} END_STRUCT; END_TYPE
` + main("w1 : W;", ";"),
        ),
      ).toEqual([
        `${path === "W.p.n" ? "POINTER TO" : "REF_TO"} initializers are not supported in a STRUCT; assign '${path}' in the body instead`,
      ]);
    };
    field("W.s1.n", "s1 : S := (n := REF(g));");
    field("W.a.n", "a : ARRAY[0..1] OF S := [(n := REF(g))];");
    field("W.p.n", "p : PS := (n := ADR(g));");
  });
});

describe("a PROGRAM or block that holds itself", () => {
  const holds = (kind: string, name: string, steps: string): string =>
    `${kind} '${name}' holds an instance of itself (${steps}); a block may refer to its own type only through REF_TO, POINTER TO, REFERENCE TO or an interface`;

  it("is refused, in VAR_TEMP too", () => {
    for (const options of [DEFAULT, TC, IEC3]) {
      expect(errorsOf(main("z : Main;", ";"), options)).toEqual([
        holds("PROGRAM", "Main", "MAIN.Z -> MAIN"),
      ]);
    }
    expect(
      errorsOf(
        "PROGRAM A VAR b1 : B; END_VAR END_PROGRAM\nPROGRAM B VAR a1 : A; END_VAR END_PROGRAM",
      ),
    ).toEqual([holds("PROGRAM", "A", "A.B1 -> B.A1 -> A")]);
    expect(errorsOf("PROGRAM A VAR_TEMP t : A; END_VAR END_PROGRAM")).toEqual([
      holds("PROGRAM", "A", "A.T -> A"),
    ]);
    expect(
      errorsOf("FUNCTION_BLOCK A VAR_TEMP t : A; END_VAR END_FUNCTION_BLOCK"),
    ).toEqual([holds("FUNCTION_BLOCK", "A", "A.T -> A")]);
  });

  it("is accepted behind a reference", () => {
    expect(
      errorsOf(
        "PROGRAM A VAR t : REF_TO A; END_VAR VAR_TEMP u : REF_TO A; END_VAR END_PROGRAM",
      ),
    ).toEqual([]);
  });
});

describe("a member of a pointer's elementary target", () => {
  it.each([
    ["store", "p^.zz := 1;"],
    ["read", "r1 := p^.zz;"],
    ["argument", "r1 := F(p^.zz);"],
    ["output", "r1 := G(o => p^.zz);"],
    ["REF=", "q REF= p^.zz;"],
  ])("is refused: %s", (_use, body) => {
    for (const kind of ["POINTER TO", "REF_TO"]) {
      expect(
        errorsOf(
          `FUNCTION F : INT VAR_INPUT i : INT; END_VAR F := i; END_FUNCTION
FUNCTION G : INT VAR_OUTPUT o : INT; END_VAR G := 1; END_FUNCTION
` + main(`p : ${kind} INT; q : REFERENCE TO INT; r1 : INT;`, body),
        ),
      ).toEqual(["A value of type 'INT' has no member 'zz'"]);
    }
  });
});

describe("a variable of more than 2 GB", () => {
  const takes = (name: string, size: string): string =>
    `'${name}' takes ${size} GB: a variable may take 2 GB at most`;

  it("is refused with its size", () => {
    for (const options of [DEFAULT, TC, IEC3]) {
      expect(
        errorsOf(main("a : ARRAY[0..3000000000] OF INT;", ";"), options),
      ).toEqual([takes("a", "6.0")]);
    }
    expect(
      errorsOf(
        `TYPE S : STRUCT a, b : ARRAY[0..600000000] OF INT; END_STRUCT; AR : ARRAY[1..3000000000] OF BYTE; END_TYPE
VAR_GLOBAL ga : AR; END_VAR
FUNCTION_BLOCK Blk VAR z : ARRAY[0..999] OF LREAL; END_VAR END_FUNCTION_BLOCK
` +
          main(
            "s1 : S; c, d : AR; e : ARRAY[0..999999] OF Blk; f : ARRAY[0..99999, 0..99999] OF LREAL;",
            ";",
          ),
      ),
    ).toEqual([
      takes("ga", "3.0"),
      takes("s1", "2.4"),
      "'c', 'd' take 3.0 GB each: a variable may take 2 GB at most",
      takes("e", "8.0"),
      takes("f", "80.0"),
    ]);
  });

  it("is reported once, where it is declared", () => {
    expect(
      errorsOf(
        `FUNCTION_BLOCK Blk VAR z : ARRAY[1..3000000000] OF BYTE; END_VAR END_FUNCTION_BLOCK
` + main("k : Blk;", ";"),
      ),
    ).toEqual([takes("z", "3.0")]);
  });

  it("is accepted below that, behind a pointer and as an in/out", () => {
    expect(
      errorsOf(
        `TYPE AR : ARRAY[1..3000000000] OF BYTE; END_TYPE
FUNCTION F : INT VAR_IN_OUT a : AR; END_VAR F := 1; END_FUNCTION
` +
          main(
            "p : REF_TO AR; q : ARRAY[0..9] OF REF_TO AR; a : ARRAY[1..2000000000] OF BYTE;",
            ";",
          ),
      ),
    ).toEqual([]);
  });
});

describe("the texts of a kept address and of an omitted reference", () => {
  it("name the variables as they are declared", () => {
    expect(
      warningsOf(
        `FUNCTION Find : POINTER TO INT VAR local : INT; END_VAR Find := ADR(local); END_FUNCTION
` + main("p : POINTER TO INT;", "p := Find();"),
      ),
    ).toEqual([
      "'Find' keeps the address of 'local', which exists during this call only: read after it, it reaches freed memory",
    ]);
  });

  it("say that a REFERENCE TO input left out is bound to nothing", () => {
    expect(
      warningsOf(
        `FUNCTION_BLOCK Blk METHOD PUBLIC M : INT
VAR_INPUT r : REFERENCE TO INT; x : INT; END_VAR
M := x;
END_METHOD END_FUNCTION_BLOCK
` + main("b : Blk; i : INT;", "i := b.M(x := 1);\ni := b.M();"),
      ),
    ).toEqual([
      "'M' is called without its input 'r', a REFERENCE TO that is bound to nothing: using it in the call is a fault",
      "'M' is called without its input 'x', which has the default value of the type",
      "'M' is called without its input 'r', a REFERENCE TO that is bound to nothing: using it in the call is a fault",
    ]);
  });
});
