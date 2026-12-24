// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Instances returned by value, aliases of blocks and of elementary types, type
 * names as variables, bit numbers and a library's NON_RETAIN members.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const build = (source: string, options: Options = {}) =>
  compile(source, { headerFileName: "generated.hpp", ...options });
const errorsOf = (source: string, options?: Options): string[] =>
  build(source, options).errors.map((e) => e.message);
const warningsOf = (source: string, options?: Options): string[] => {
  const r = build(source, options);
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return r.warnings.map((w) => w.message);
};
const library = (source: string): StlibArchive => {
  const l = compileStlib([{ source, fileName: "l.st" }], {
    name: "L1",
    version: "1.0.0",
    namespace: "l1",
  });
  expect(l.errors.map((e) => e.message)).toEqual([]);
  return l.archive;
};
const main = (vars: string, body = ""): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

const INTERFACE_BLOCKS = `INTERFACE I1
METHOD R : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I1
VAR v : INT := 5; END_VAR
METHOD PUBLIC R : INT R := v; END_METHOD
END_FUNCTION_BLOCK
FUNCTION FF : F
END_FUNCTION
FUNCTION_BLOCK Maker
METHOD PUBLIC G : F END_METHOD
PROPERTY P : F GET END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK H
VAR_INPUT it : I1; END_VAR
METHOD PUBLIC R : INT R := it.R(); END_METHOD
METHOD PUBLIC Use : INT VAR_INPUT i2 : I1; END_VAR Use := i2.R(); END_METHOD
METHOD PUBLIC Keep VAR_INPUT i2 : I1; END_VAR it := i2; END_METHOD
END_FUNCTION_BLOCK
FUNCTION FI : INT
VAR_INPUT it : I1; END_VAR
FI := it.R();
END_FUNCTION
`;
const COPY =
  "Cannot assign F to I1: the instance is a copy that ends with the statement; store it in a variable first";

describe("a block's interface input given an instance returned by value", () => {
  it.each([
    "h1(it := FF());",
    "h1(FF());",
    "h1(it := (FF()));",
    "h1(it := m.G());",
    "h1(it := m.P);",
    "ha[1](it := FF());",
  ])("refuses %s", (call) => {
    expect(
      errorsOf(
        `${INTERFACE_BLOCKS}${main("h1 : H; ha : ARRAY[0..1] OF H; m : Maker;", call)}`,
      ),
    ).toEqual([COPY]);
  });

  it("refuses it for a library's block", () => {
    const source = INTERFACE_BLOCKS.replace(
      "PROPERTY P : F GET END_GET END_PROPERTY\n",
      "",
    );
    expect(
      errorsOf(main("h1 : H;", "h1(it := FF());"), {
        libraries: [library(source)],
      }),
    ).toEqual([COPY]);
  });

  it("warns where the called METHOD stores its input, and only there", () => {
    const calls = (call: string): string[] =>
      warningsOf(
        `${INTERFACE_BLOCKS}${main("h1 : H; f1 : F; r : INT;", call)}`,
      );
    expect(calls("h1.Keep(FF());")).toEqual([
      expect.stringContaining("The instance given to 'i2' is a copy"),
    ]);
    expect(
      calls("h1.Keep(f1); r := h1.Use(FF()); r := FI(FF()); h1(it := f1);"),
    ).toEqual([]);
  });
});

describe("members that cannot serve", () => {
  const PROPERTY = { features: ["+property"] };
  const implementing = (access: string, block = ""): string =>
    `INTERFACE I1
PROPERTY P : INT GET END_GET END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK ${block} F IMPLEMENTS I1
PROPERTY ${access} P : INT GET P := 5; END_GET END_PROPERTY
END_FUNCTION_BLOCK
${main("i : INT;")}`;

  it.each(["PRIVATE", "PROTECTED"])(
    "refuses a %s PROPERTY for an INTERFACE's",
    (access) => {
      const message = `FUNCTION_BLOCK 'F' implements 'I1' but its property 'P' is ${access}, an interface's is PUBLIC`;
      expect(errorsOf(implementing(access), PROPERTY)).toEqual([message]);
      expect(errorsOf(implementing(access, "ABSTRACT"), PROPERTY)).toEqual([
        message,
      ]);
    },
  );

  it("takes a PUBLIC one, and an ABSTRACT block without it", () => {
    expect(errorsOf(implementing("PUBLIC"), PROPERTY)).toEqual([]);
    expect(errorsOf(implementing(""), PROPERTY)).toEqual([]);
  });

  it("refuses an inherited PRIVATE PROPERTY", () => {
    const source = implementing("PRIVATE")
      .replace("F IMPLEMENTS I1", "F")
      .replace(
        "PROGRAM Main",
        "FUNCTION_BLOCK G EXTENDS F IMPLEMENTS I1\nEND_FUNCTION_BLOCK\nPROGRAM Main",
      );
    expect(errorsOf(source, PROPERTY)).toEqual([
      "FUNCTION_BLOCK 'G' implements 'I1' but its property 'P' is PRIVATE, an interface's is PUBLIC",
    ]);
  });

  it("refuses ABSTRACT with PRIVATE", () => {
    const block = (member: string): string =>
      `FUNCTION_BLOCK ABSTRACT F\n${member}\nEND_FUNCTION_BLOCK\n${main("i : INT;")}`;
    expect(
      errorsOf(block("METHOD PRIVATE ABSTRACT M : INT END_METHOD")),
    ).toEqual([
      "Method 'M' in 'F' cannot be both ABSTRACT and PRIVATE: no derived block could provide it.",
    ]);
    expect(
      errorsOf(
        block("PROPERTY PRIVATE ABSTRACT P : INT GET END_GET END_PROPERTY"),
      ),
    ).toEqual([
      "Property 'P' in 'F' cannot be both ABSTRACT and PRIVATE: no derived block could provide it.",
    ]);
    expect(
      errorsOf(block("METHOD PROTECTED ABSTRACT M : INT END_METHOD")),
    ).toEqual([]);
  });
});

const TWO_BLOCKS = `FUNCTION_BLOCK FX
VAR_INPUT v : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := v;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FY
VAR_INPUT v : INT; END_VAR
END_FUNCTION_BLOCK
`;

describe("an alias of another type", () => {
  it("refuses values of unlike types behind aliases", () => {
    const types = `${TWO_BLOCKS}TYPE TX : FX; TY : FY; AI : INT;
SA : STRUCT x : INT; END_STRUCT; SB : STRUCT x : INT; END_STRUCT; AA : SA; AB : SB; END_TYPE
`;
    expect(
      errorsOf(
        `${types}${main("t : TX; y : TY; i : AI; a : AA; b : AB;", "t := y; t := i; a := b;")}`,
      ),
    ).toEqual([
      "Cannot assign TY to TX",
      "Cannot assign AI to TX",
      "Cannot assign AB to AA",
    ]);
  });

  const DECLARATIONS = [
    ["AI := 'x'", "Cannot assign STRING to INT"],
    ["AA := 'x'", "Cannot assign STRING to INT"],
    ["SR := 'x'", "Cannot assign STRING to INT"],
    ["AI := T#5s", "Cannot assign TIME to INT"],
    ["SS := 5", "Cannot assign INT to STRING"],
    ["TT := 5", "Cannot assign INT to TIME"],
  ] as const;
  const ELEMENTARY = `TYPE AI : INT; AA : AI; SR : INT(0..5); SS : STRING[5]; TT : TIME; END_TYPE
`;

  it.each(DECLARATIONS)("refuses the initial value x : %s", (decl, message) => {
    expect(errorsOf(`${ELEMENTARY}${main(`x : ${decl};`)}`)).toEqual([message]);
    expect(
      errorsOf(
        `${ELEMENTARY}VAR_GLOBAL x : ${decl}; END_VAR\n${main("i : INT;")}`,
      ),
    ).toEqual([message]);
    expect(
      errorsOf(
        `${ELEMENTARY}FUNCTION G : INT\nVAR_INPUT x : ${decl}; END_VAR\nEND_FUNCTION\n${main("i : INT;")}`,
      ),
    ).toEqual([message]);
    expect(
      errorsOf(main(`x : ${decl};`), { libraries: [library(ELEMENTARY)] }),
    ).toEqual([message]);
  });

  it("refuses a TYPE's own default once", () => {
    expect(
      errorsOf(`TYPE AI : INT := 'x'; END_TYPE\n${main("a : AI; b : AI;")}`),
    ).toEqual(["Cannot assign STRING to AI"]);
    const struct = "TYPE S0 : STRUCT a : INT; END_STRUCT; TX : S0";
    expect(
      errorsOf(`${struct} := 5; END_TYPE\n${main("a : TX; b : TX;")}`),
    ).toEqual(["Cannot assign INT to S0"]);
    expect(errorsOf(`${struct}; END_TYPE\n${main("a : TX := 5;")}`)).toEqual([
      "Cannot assign INT to TX",
    ]);
  });
});

describe("names and numbers that are no variables", () => {
  const TYPES = `TYPE En : (k0, k1); AL : INT; AR : ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK FBX
END_FUNCTION_BLOCK
FUNCTION FO : INT
VAR_OUTPUT o : INT; END_VAR
END_FUNCTION
`;
  it.each([
    ["En := 1;", "En", "type"],
    ["AL := 1;", "AL", "type"],
    ["AR[0] := 1;", "AR", "type"],
    ["FBX := 1;", "FBX", "function block"],
    ["i := FO(o => AL);", "AL", "type"],
    ["FOR AL := 1 TO 3 DO i := 1; END_FOR;", "AL", "type"],
  ])("refuses %s", (statement, name, kind) => {
    expect(errorsOf(`${TYPES}${main("i : INT;", statement)}`)).toEqual([
      `'${name}' names a ${kind}, not a variable; it cannot be assigned`,
    ]);
  });

  it("takes a variable named as a type", () => {
    expect(errorsOf(`${TYPES}${main("En : INT;", "En := 1;")}`)).toEqual([]);
  });

  it.each(["a.n := TRUE;", "b := a.n;", "w[0].n := TRUE;"])(
    "refuses the variable bit number of %s in every dialect",
    (statement) => {
      const source = main(
        "a : INT; n : INT := 3; b : BOOL; w : ARRAY[0..1] OF WORD;",
        statement,
      );
      for (const options of [{}, { dialect: "iec-3" }]) {
        expect(errorsOf(source, options)).toEqual([
          "A bit is selected by a number or an integer constant, not by the variable 'n'",
        ]);
      }
    },
  );

  const COMPARED = `TYPE S : STRUCT A : INT; END_STRUCT; S2 : STRUCT B : INT; END_STRUCT; AR : ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK FBX
END_FUNCTION_BLOCK
FUNCTION FA : AR
END_FUNCTION
`;
  it.each([
    ["s1 = q", "'q' is an ARRAY, which = cannot compare; compare its elements"],
    [
      "q <> s1",
      "'q' is an ARRAY, which <> cannot compare; compare its elements",
    ],
    [
      "s1 = FA()",
      "'FA()' is an ARRAY, which = cannot compare; compare its elements",
    ],
    [
      "s1 = s2",
      "= cannot compare S with S2: they are different STRUCT types; compare their members",
    ],
    ["s1 < s3", "< cannot order values of S; compare its members"],
    ["s1 >= 5", ">= cannot order values of S; compare its members"],
  ])("refuses the comparison %s", (comparison, message) => {
    expect(
      errorsOf(
        `${COMPARED}${main("s1 : S; s3 : S; s2 : S2; q : AR; b : BOOL;", `b := ${comparison};`)}`,
      ),
    ).toEqual([message]);
  });

  it("refuses a STRUCT compared with an instance", () => {
    expect(
      errorsOf(
        `${COMPARED}${main("s1 : S; f : FBX; b : BOOL;", "b := s1 = f;")}`,
      ),
    ).toEqual([
      expect.stringContaining("'f' is an instance of FUNCTION_BLOCK 'FBX'"),
    ]);
  });
});

describe("the address of an instance in a POINTER TO an unrelated block", () => {
  const BLOCKS = `${TWO_BLOCKS}FUNCTION_BLOCK FZ EXTENDS FX
VAR p : POINTER TO FX; END_VAR
p := THIS;
END_FUNCTION_BLOCK
FUNCTION G : INT
VAR_INPUT p : POINTER TO FX; END_VAR
END_FUNCTION
`;
  const VARS =
    "x : FX; y : FY; z : FZ; p : POINTER TO FX; q : POINTER TO FZ; i : INT;";
  const WARNING =
    "The address of an instance of FY is stored in a POINTER TO FX, a block it has nothing in common with";

  it.each(["p := ADR(y);", "i := G(ADR(y));", "i := G(p := ADR(y));"])(
    "warns for %s",
    (statement) => {
      expect(warningsOf(`${BLOCKS}${main(VARS, statement)}`)).toEqual([
        WARNING,
      ]);
    },
  );

  it("warns for THIS and an initial value", () => {
    const source = BLOCKS.replace(
      "FUNCTION_BLOCK FY\n",
      "FUNCTION_BLOCK FY\nVAR p : POINTER TO FX; END_VAR\n",
    ).replace(
      "VAR_INPUT v : INT; END_VAR\nEND_FUNCTION_BLOCK",
      "VAR_INPUT v : INT; END_VAR\np := THIS;\nEND_FUNCTION_BLOCK",
    );
    expect(
      warningsOf(`${source}${main("y : FY; p : POINTER TO FX := ADR(y);")}`),
    ).toEqual([WARNING, WARNING]);
  });

  it("keeps quiet for the block, a derived one and its base", () => {
    expect(
      warningsOf(
        `${BLOCKS}${main(VARS, "p := ADR(x); p := ADR(z); q := ADR(x); i := G(ADR(z));")}`,
      ),
    ).toEqual([]);
  });
});

describe("a library block's NON_RETAIN members", () => {
  const BLOCK = `FUNCTION_BLOCK LB
VAR_INPUT NON_RETAIN i : INT; END_VAR
VAR_OUTPUT RETAIN o : INT; END_VAR
VAR a : INT; END_VAR
VAR NON_RETAIN b : INT; END_VAR
VAR RETAIN c : INT; END_VAR
END_FUNCTION_BLOCK
`;
  const PROGRAM = `PROGRAM Main
VAR RETAIN f : LB; END_VAR
VAR g : LB; END_VAR
f(); g();
END_PROGRAM
CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p1 WITH T : Main;
END_RESOURCE
END_CONFIGURATION
`;
  const retained = (source: string, options?: Options): string[] => {
    const r = build(source, options);
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return (r.debugMap?.retainVars ?? []).map((v) => v.path);
  };

  it("are retained as the same block's of the sources", () => {
    const fromSource = retained(`${BLOCK}${PROGRAM}`);
    expect(fromSource.map((p) => p.split(".").slice(1).join("."))).toEqual([
      "F.O",
      "F.A",
      "F.C",
      "G.O",
      "G.C",
    ]);
    expect(retained(PROGRAM, { libraries: [library(BLOCK)] }).sort()).toEqual(
      fromSource.sort(),
    );
  });
});

if (hasGpp) {
  describe("programs that run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-copies-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });
    const run = (
      testName: string,
      source: string,
      results: string[],
      options?: Options,
    ): string => {
      const r = build(source, options);
      expect(r.errors.map((e) => e.message)).toEqual([]);
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  std::cout << ${results.map((n) => `+p.${n}.get()`).join(' << " " << ')};
}
`,
      });
    };

    it("copy a block to and from an alias of it", () => {
      const types = `${TWO_BLOCKS}TYPE TX : FX; T2 : TX; T3 : FX; S : STRUCT f : TX; END_STRUCT; END_TYPE
`;
      const program = main(
        "c : FX; t : T2; u : T3; s1 : S; aa : ARRAY[0..1] OF TX; R1, R2 : INT;",
        "t(v := 4); s1.f := t; aa[1] := s1.f; c := aa[1]; R1 := c.o; c(v := 6); u := c; t := u; R2 := t.o;",
      );
      expect(run("alias", `${types}${program}`, ["R1", "R2"])).toBe("4 6");
      expect(
        run("alias_library", program, ["R1", "R2"], {
          libraries: [library(types)],
        }),
      ).toBe("4 6");
    });

    it("select a bit by any constant", () => {
      const source = `FUNCTION_BLOCK F
VAR_EXTERNAL CONSTANT GK : INT; END_VAR
VAR CONSTANT K : INT := 1; END_VAR
VAR_OUTPUT o : WORD; END_VAR
METHOD PUBLIC M o.K := TRUE; END_METHOD
o.GK := TRUE;
END_FUNCTION_BLOCK
${main("f1 : F; R1 : WORD; i : INT;", "f1(); f1.M(); R1 := f1.o; R1.LK := TRUE; i := LK;")}`;
      expect(
        run(
          "bits",
          `VAR_GLOBAL CONSTANT GK : INT := 2; END_VAR\n${source}`,
          ["R1"],
          {
            libraries: [
              library(
                "VAR_GLOBAL CONSTANT LK : INT := 4; END_VAR\nFUNCTION_BLOCK LF\nEND_FUNCTION_BLOCK\n",
              ),
            ],
          },
        ),
      ).toBe("22");
    });

    it("start aliases at values of their types", () => {
      expect(
        run(
          "initial",
          `TYPE AI : INT; TT : TIME; AR : REAL; AB : BOOL; SR : INT(0..5); END_TYPE
PROGRAM Main
VAR CONSTANT K : INT := 3; END_VAR
VAR a : AI := K + 1; t : TT := T#1s + T#2s; r : AR := K; b : AB := K > 2; s : SR := K; R1, R2 : INT; END_VAR
R1 := a + s; R2 := REAL_TO_INT(r) * 100;
IF b THEN R2 := R2 + 10; END_IF;
IF t = T#3s THEN R2 := R2 + 1; END_IF;
END_PROGRAM
`,
          ["R1", "R2"],
        ),
      ).toBe("7 311");
    });
  });
}
