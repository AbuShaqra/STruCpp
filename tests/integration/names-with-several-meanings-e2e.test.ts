// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * One name that a variable, a global, an enumeration value, a TYPE or a
 * PROPERTY share, in the sources, in libraries and across both.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  hasGpp,
  runE2ETestPipeline,
} from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const { archive, errors } = compileStlib([{ fileName: "l.st", source }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    stNamespace: name,
    features: FEATURES,
    dependencies,
  });
  expect(errors).toEqual([]);
  return archive;
};

const main = (before: string, vars: string, body: string): string =>
  `${before} PROGRAM Main VAR r : ARRAY[0..3] OF DINT; ${vars} END_VAR ${body} END_PROGRAM`;

const check = (
  source: string,
  libraries: StlibArchive[] = [],
  options: { dialect?: string } = {},
): { errors: string[]; warnings: string[] } => {
  const { errors, warnings } = compile(source, {
    libraries,
    ...(options.dialect !== undefined
      ? { dialect: options.dialect }
      : { features: FEATURES }),
  });
  return {
    errors: errors.map((e) => e.message),
    warnings: warnings.map((w) => w.message),
  };
};

const TYPES = `TYPE TE : (E1, E2); TA : ARRAY[0..1] OF TE; TS : STRUCT f : TE; END_STRUCT
  TN : STRUCT a : TA; s : TS; END_STRUCT AL : TE; END_TYPE`;
const BLOCK = `FUNCTION_BLOCK FB VAR E2 : BOOL; m : TE := E2; END_VAR VAR_INPUT i : TE; END_VAR
  VAR_OUTPUT o : DINT; END_VAR
  METHOD M : DINT VAR x : TE := E2; END_VAR M := TO_DINT(x); END_METHOD
  o := TO_DINT(m) * 10 + TO_DINT(i); END_FUNCTION_BLOCK `;

const VALUES = "TYPE LE : (va, vb, vc); END_TYPE";
const GLOBAL = "VAR_GLOBAL vb : INT := 9; END_VAR";

describe("the meaning of a shared name", () => {
  it("iec-3 refuses an inline enumeration's value beside a variable", () => {
    const { errors } = check(
      main("", "Red : INT := 5; e : (Red, Blue) := Red;", "r[0] := 1;"),
      [],
      { dialect: "iec-3" },
    );
    expect(errors).toEqual([
      "'Red' names both the variable 'Red' and a value of the enumeration it initializes; in an initial value it means the enumeration's value — rename the variable",
    ]);
  });

  it("a variable of its own inline enumeration is not reported", () => {
    expect(
      check(main("", "Red : (Red, Blue) := Red;", "r[0] := 1;"), [], {
        dialect: "iec-3",
      }),
    ).toEqual({ errors: [], warnings: [] });
  });
});

/** A library global `vb` beside a library enumeration's value `vb`, in each load order. */
const GLOBAL_AND_VALUE: Array<[string, () => StlibArchive[]]> = [
  ["enumeration first", () => [library("LE1", VALUES), library("LV", GLOBAL)]],
  ["global first", () => [library("LV", GLOBAL), library("LE1", VALUES)]],
  ["one library", () => [library("LV", `${VALUES} ${GLOBAL}`)]],
];

describe.each(GLOBAL_AND_VALUE)(
  "a library's global and value, %s",
  (_, libs) => {
    it("is refused where nothing settles which one is read", () => {
      expect(check(main("", "x : INT;", "x := vb;"), libs()).errors).toEqual([
        "'vb' is both a value of enumeration LE and a library global; write LE#VB for the value",
      ]);
    });
  },
);

describe.skipIf(!hasGpp)("run", () => {
  let dir = "";
  let pch = "";
  let id = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-meanings-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const run = (
    before: string,
    vars: string,
    body: string,
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(main(before, vars, body), {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `t${id++}`,
      mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < 4; i++) std::cout << (long long)p.R[i].get() << " "; }\n`,
    }).trim();
  };

  describe.each(["sources", "library"])("enumeration of the %s", (from) => {
    const inLibrary = from === "library";
    const before = inLibrary ? "" : TYPES;
    const libraries = (): StlibArchive[] =>
      inLibrary ? [library("LT", TYPES)] : [];

    it("a composite initial value takes the enumerator", () => {
      expect(
        run(
          before,
          "E2 : INT := 0; a : TA := [E2, E2]; s : TS := (f := E2); n : TN := (a := [2(E2)], s := (f := E2)); al1 : AL := SEL(FALSE, E2, E2);",
          "r[0] := TO_DINT(a[1]); r[1] := TO_DINT(s.f); r[2] := TO_DINT(n.a[1]) * TO_DINT(n.s.f); r[3] := TO_DINT(al1);",
          libraries(),
        ),
      ).toBe("1 1 1 1");
    });

    it("a member, a block input and a TYPE default beside a BOOL", () => {
      expect(
        run(
          `${before} TYPE TD : STRUCT x : TE := E2; END_STRUCT END_TYPE ${BLOCK}`,
          "E2 : BOOL; e : TE := E2; f : FB := (i := E2); t : TD;",
          "f(); r[0] := TO_DINT(e); r[1] := f.o; r[2] := f.M(); r[3] := TO_DINT(t.x);",
          libraries(),
        ),
      ).toBe("1 11 1 1");
    });
  });

  it("a library's enumeration beside a file-level global", () => {
    expect(
      run(
        "VAR_GLOBAL E2 : INT := 7; g : TE := E2; END_VAR",
        "e : TE := E2; i : INT := E2;",
        "r[0] := TO_DINT(g); r[1] := TO_DINT(e); r[2] := i; r[3] := E2;",
        [library("LT", TYPES)],
      ),
    ).toBe("1 1 7 7");
  });

  it("a library's type keeps its enumeration beside one of the sources", () => {
    expect(
      run(
        "TYPE TE : (E2, E3); END_TYPE",
        "E2 : INT := 5; a : TA := [E2, E2]; b : ARRAY[0..1] OF TE := [E2, E2];",
        "r[0] := TO_DINT(a[1]); r[1] := TO_DINT(b[1]);",
        [library("LT", TYPES)],
      ),
    ).toBe("1 0 0 0");
  });

  it("an inline enumeration's value beside a variable", () => {
    expect(
      run(
        `TYPE T : (A0, A1, Red); S : STRUCT i : (Blue, Red); END_STRUCT END_TYPE
         FUNCTION F : DINT VAR Red : INT := 7; h : (Bl, Red) := Red; END_VAR F := TO_DINT(h); END_FUNCTION`,
        "Red : INT := 5; e : (Red, Blue) := Red; s1 : S := (i := Red);",
        "r[0] := TO_DINT(e); r[1] := TO_DINT(s1.i); r[2] := F(); r[3] := Red;",
      ),
    ).toBe("0 1 1 5");
  });

  it("an initial value in a test file", () => {
    const { stdout } = runE2ETestPipeline({
      sourceST:
        "TYPE T : (A0, A1, Red); END_TYPE FUNCTION F : INT F := 1; END_FUNCTION",
      testST: `SETUP VAR Red : INT := 5; e0 : (Red, Blue) := Red; END_VAR END_SETUP
        TEST 'shared' VAR e : (Bl, Red) := Red; x : T := Red; END_VAR
        ASSERT_EQ(TO_INT(e), 1); ASSERT_EQ(TO_INT(x), 2);
        ASSERT_EQ(TO_INT(e0), 0); ASSERT_EQ(Red, 5); END_TEST`,
      compileOptions: { features: FEATURES },
      testFeatures: FEATURES,
      passSourceAst: true,
    });
    expect(stdout).toContain("1 passed");
  });

  it.each(GLOBAL_AND_VALUE)(
    "a library's global and value settled by their use, %s",
    (_, libs) => {
      expect(
        run(
          `FUNCTION F : DINT VAR_INPUT i : LE; END_VAR F := TO_DINT(i); END_FUNCTION
           FUNCTION FO : INT VAR_OUTPUT o : INT; END_VAR o := 5; FO := 1; END_FUNCTION`,
          "e : LE := vb; q : ARRAY[0..1] OF LE := [vb, vb]; p : POINTER TO INT := ADR(vb); f : REFERENCE TO INT; g : REF_TO INT;",
          `r[0] := p^; r[1] := TO_DINT(e) + TO_DINT(q[1]) + F(vb);
           IF e = vb THEN r[1] := r[1] * 10; END_IF
           CASE e OF va: ; vb..vc: r[1] := r[1] + 1; END_CASE
           vb := 3; f REF= vb; g := REF(vb); r[2] := f + g^ + LV.vb;
           FO(o => vb); r[3] := p^;`,
          libs(),
        ),
      ).toBe("9 31 9 5");
    },
  );

  it("a library reaching the global of the library it depends on", () => {
    const base = library("LV", `${VALUES} ${GLOBAL}`);
    const user = library(
      "LU",
      "FUNCTION G : INT VAR p : POINTER TO INT; END_VAR p := ADR(vb); G := p^; END_FUNCTION",
      [base],
    );
    expect(run("", "", "r[0] := G();", [base, user])).toBe("9 0 0 0");
  });

  describe.each(["sources", "library"])(
    "a PROPERTY named like an enumeration of the %s",
    (from) => {
      const type = "TYPE E : (m0, m1); END_TYPE";
      const before = from === "library" ? "" : type;
      const libraries = (): StlibArchive[] =>
        from === "library" ? [library("LE", type)] : [];

      it("leaves E.m1 and E#m1 the enumeration's value", () => {
        expect(
          run(
            `${before} FUNCTION_BLOCK FB VAR q : E; END_VAR
           PROPERTY E : E GET E := q; IF E = E.m0 THEN E := E#m0; END_IF END_GET
             SET q := E; IF E = E.m1 THEN q := E.m1; END_IF END_SET END_PROPERTY
           METHOD M : DINT VAR l : E := E.m1; END_VAR
             IF E = E.m1 THEN M := 10; END_IF
             CASE q OF E.m1: M := M + 100; END_CASE
             M := M + TO_DINT(l) + TO_DINT(E#m1); END_METHOD
           END_FUNCTION_BLOCK
           FUNCTION_BLOCK FD EXTENDS FB METHOD MD : DINT MD := TO_DINT(E.m1); END_METHOD END_FUNCTION_BLOCK`,
            "f : FD;",
            "r[0] := TO_DINT(f.E); f.E := E.m1; r[1] := TO_DINT(f.E); r[2] := f.M(); r[3] := f.MD();",
            libraries(),
          ),
        ).toBe("0 1 112 1");
      });

      it("reads the property's own member of the value's name", () => {
        expect(
          run(
            `${before} TYPE ST : STRUCT m1 : INT := 7; END_STRUCT END_TYPE
           FUNCTION_BLOCK FB VAR s : ST; END_VAR VAR_OUTPUT o : DINT; END_VAR
           PROPERTY E : ST GET E := s; END_GET END_PROPERTY o := E.m1; END_FUNCTION_BLOCK`,
            "f : FB;",
            "f(); r[0] := f.o; r[1] := TO_DINT(E.m1);",
            libraries(),
          ),
        ).toBe("7 1 0 0");
      });
    },
  );

  const OWNERS = `TYPE Foo : STRUCT a : INT := 3; END_STRUCT EF : (e0, e1); AF : ARRAY[0..1] OF INT; END_TYPE
    FUNCTION_BLOCK BF VAR_OUTPUT o : INT := 6; END_VAR END_FUNCTION_BLOCK`;

  it.each([
    ["Foo", "Foo", "s.a", 7],
    ["EF", "EF := EF#e1", "TO_INT(s)", 5],
    ["BF", "BF", "s.o", 10],
    ["AF", "AF := [1, 5]", "s[1]", 9],
  ])(
    "a CONFIGURATION global named like the library's %s",
    (name, type, read, expected) => {
      const result = compile(
        `PROGRAM Main VAR s : ${type}; r : INT; END_VAR VAR_EXTERNAL ${name} : INT; END_VAR
         r := ${read} + ${name}; END_PROGRAM
         CONFIGURATION C VAR_GLOBAL ${name} : INT := 4; END_VAR
         RESOURCE R ON PLC TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH T : Main; END_RESOURCE END_CONFIGURATION`,
        {
          features: FEATURES,
          headerFileName: "generated.hpp",
          libraries: [library("ET", OWNERS)],
        },
      );
      expect(result.errors.map((e) => e.message)).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir: dir,
          pchPath: pch,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: `t${id++}`,
          mainCode: `#include <iostream>
int main() { strucpp::Configuration_C c; c.P1.run(); std::cout << c.P1.R.get(); }
`,
        }).trim(),
      ).toBe(String(expected));
    },
  );

  it("a file-level global named like a library's types", () => {
    expect(
      run(
        `VAR_GLOBAL Foo : INT := 4; BF : INT; AF : INT; EF : INT := 5; END_VAR
         TYPE AL : Foo; X EXTENDS Foo : STRUCT z : INT; END_STRUCT END_TYPE
         FUNCTION_BLOCK D EXTENDS BF END_FUNCTION_BLOCK`,
        "a1 : ARRAY[0..1] OF Foo; al1 : AL; x1 : X; d1 : D; q : AF := [1, 5]; e : EF := EF.e1;",
        "r[0] := a1[1].a + al1.a + x1.a; r[1] := q[1] + d1.o; r[2] := TO_DINT(e) + TO_DINT(EF#e1); r[3] := Foo + EF;",
        [library("ET", OWNERS)],
      ),
    ).toBe("9 11 2 9");
  });

  it.each([
    ["TYPE", "TYPE Foo : STRUCT a : INT := 3; END_STRUCT END_TYPE"],
    [
      "FUNCTION_BLOCK",
      "FUNCTION_BLOCK Foo VAR_OUTPUT a : INT := 3; END_VAR END_FUNCTION_BLOCK",
    ],
  ])(
    "a library's %s beside two enumerations' values, in any order",
    (_, source) => {
      const value = library("LM", "TYPE EN : (Zoo, Foo); END_TYPE");
      const type = library("LY", source);
      for (const libraries of [
        [value, type],
        [type, value],
      ]) {
        expect(
          run(
            "TYPE U : (Zed, Foo); END_TYPE",
            "s : Foo; q : ARRAY[0..1] OF Foo; u1 : U := Foo;",
            "r[0] := s.a; r[1] := q[1].a; r[2] := TO_DINT(u1);",
            libraries,
          ),
        ).toBe("3 3 1 0");
      }
    },
  );

  it("a library's enumeration named like a value of the sources", () => {
    const value = library("LM", "TYPE EN : (Zoo, Foo); END_TYPE");
    const type = library("LY", "TYPE Foo : (p0, p1); END_TYPE");
    for (const libraries of [
      [value, type],
      [type, value],
    ]) {
      expect(
        run(
          "TYPE U : (Zed, Foo); END_TYPE",
          "s : Foo := Foo#p1; u1 : U := Foo;",
          "r[0] := TO_DINT(s); r[1] := TO_DINT(u1);",
          libraries,
        ),
      ).toBe("1 1 0 0");
    }
  });

  it.each(["sources", "library"])(
    "types of the %s named like runtime functions, extended and bound",
    (from) => {
      const types =
        "TYPE ABS : STRUCT a : INT := 3; END_STRUCT SIN : ULINT; END_TYPE";
      const inLibrary = from === "library";
      expect(
        run(
          `${inLibrary ? "" : types} TYPE S EXTENDS ABS : STRUCT m : INT := 7; END_STRUCT
             S2 EXTENDS S : STRUCT n : INT := 8; END_STRUCT END_TYPE`,
          "s1 : S; s2 : S2 := (a := 5); b : ABS; f : REFERENCE TO ABS; u : SIN;",
          "r[0] := s1.a * 10 + s1.m; b := s2; r[1] := b.a; f REF= s2; r[2] := f.a + s2.n; u := ADR(b); IF u = ADR(b) THEN r[3] := 1; END_IF",
          inLibrary ? [library("LS", types)] : [],
        ),
      ).toBe("37 5 13 1");
    },
  );

  it("a library's STRUCT extending another library's named like a function", () => {
    const base = library(
      "LS",
      "TYPE ABS : STRUCT a : INT := 3; END_STRUCT END_TYPE",
    );
    const derived = library(
      "LT",
      "TYPE S EXTENDS ABS : STRUCT m : INT := 7; END_STRUCT END_TYPE",
      [base],
    );
    expect(
      run("", "s1 : S;", "r[0] := s1.a; r[1] := s1.m;", [base, derived]),
    ).toBe("3 7 0 0");
  });

  it("a qualified library FUNCTION named like a standard one", () => {
    const lib = library(
      "LADD",
      `FUNCTION ADD : INT VAR_INPUT a : INT; b : INT; END_VAR ADD := 9; END_FUNCTION
       FUNCTION LIMIT : INT VAR_INPUT a : INT; b : INT; c : INT; END_VAR LIMIT := 9; END_FUNCTION
       FUNCTION ROUND : INT VAR_INPUT a : INT; b : INT; END_VAR ROUND := 9; END_FUNCTION`,
    );
    const { errors } = check(
      main("", "", "r[0] := LADD.ADD(1, 2); r[1] := ladd.LIMIT(1, 2, 3);"),
      [lib],
    );
    expect(errors).toEqual(
      ["ADD", "LIMIT"].map(
        (name) =>
          `'${name}' of library LADD cannot be called by its qualified name: the standard function '${name}' takes the same arguments and would be called; rename the library's FUNCTION`,
      ),
    );
    // Arguments only the library's takes reach it
    expect(run("", "", "r[0] := LADD.ROUND(1, 2);", [lib])).toBe("9 0 0 0");
  });

  it("AND, OR and XOR of different enumerations, called as functions", () => {
    const types =
      "TYPE EA : (A1 := 1, A2 := 2); EB : (B1 := 5, B2 := 6); ED : (d1 := 65536) DINT; END_TYPE";
    expect(
      run(
        types,
        "x : EA := EA.A1; y : EB := EB.B2; d : ED; i : INT := OR(EA.A1, EB.B2);",
        "r[0] := OR(EA.A1, EB.B2) * 100 + AND(EA.A2, y) * 10 + XOR(x, EB.B1); r[1] := OR(x, y, 8) + i; r[2] := OR(x, d); r[3] := AND(OR(x, y), 3);",
      ),
    ).toBe("724 22 65537 3");
    expect(
      compile(main(types, "", "r[0] := OR(EA.A1, EB.B2);")).errors.map(
        (e) => e.message,
      ),
    ).toContain(
      "Operator 'OR' cannot be applied to the enumeration EA; convert it first, for example with TO_INT",
    );
  });
});
