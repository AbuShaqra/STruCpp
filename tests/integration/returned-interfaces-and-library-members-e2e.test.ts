// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Interfaces that reach a returned instance, aliases of the long date and time
 * types, a library's bit constants and RETAIN members, comparisons of two
 * STRUCT types, calls of undeclared names, and these checks in test files.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execFileSync } from "child_process";
import { compile } from "../../src/index.js";
import { analyzeTestFile } from "../../src/semantic/analyzer.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  compileAndRunStandalone,
  createPCH,
  CXX_STD,
  hasGpp,
  RUNTIME_INCLUDE_PATH,
  runProgram,
} from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const build = (source: string, options: Options = {}) =>
  compile(source, { headerFileName: "generated.hpp", ...options });
const errorsOf = (source: string, options?: Options): string[] =>
  build(source, options).errors.map((e) => e.message);
const library = (source: string): StlibArchive => {
  const l = compileStlib([{ source, fileName: "l.st" }], {
    name: "L1",
    version: "1.0.0",
    namespace: "l1",
  });
  expect(l.errors.map((e) => e.message)).toEqual([]);
  return JSON.parse(JSON.stringify(l.archive)) as StlibArchive;
};
const main = (vars: string, body = ""): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-returned-"));
  if (hasGpp) pchPath = createPCH(tempDir);
}, 60_000);
afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

/** Builds `source`, runs one cycle and gives what `print` writes. */
const run = (
  testName: string,
  source: string,
  print: string,
  options: Options = {},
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
int main() { using namespace strucpp; Program_MAIN p; p.run(); std::cout ${print}; return 0; }`,
  }).trim();
};

describe("a call of a name that is no FUNCTION", () => {
  it.each(["F", "C", "T", "W", "KB", "WHY", "ANY_INT", "IS_ALPHA"])(
    "refuses %s(1)",
    (name) => {
      expect(errorsOf(main("n : INT;", `n := ${name}(1);`))).toEqual([
        `Undeclared function '${name}'`,
      ]);
    },
  );

  it.each(["INT", "DT", "DATE", "STRING"])("refuses the type %s(1)", (name) => {
    expect(errorsOf(main("n : INT;", `n := ${name}(1);`))).toEqual([
      `Cannot call '${name}': it is a type, not a function or function block instance`,
    ]);
  });

  it("keeps the runtime's functions and a FUNCTION of such a name", () => {
    expect(
      errorsOf(
        `FUNCTION F : INT VAR_INPUT i : INT; END_VAR F := i; END_FUNCTION
${main("n : INT; t : TIME; l : LINT;", "n := F(1); t := TIME(); l := TIME_TO_US(t);")}`,
      ),
    ).toEqual([]);
  });
});

describe("a library constant that names a bit", () => {
  const LIB = `VAR_GLOBAL CONSTANT LK : INT := 2; END_VAR
FUNCTION_BLOCK X VAR_OUTPUT w : WORD; END_VAR w.LK := TRUE; END_FUNCTION_BLOCK
FUNCTION FW : WORD VAR_INPUT i : INT; END_VAR FW.LK := i > 0; END_FUNCTION
`;

  it.skipIf(!hasGpp)("is declared where no other code reads it", () => {
    const libraries = [library(LIB)];
    expect(
      run("bit", main("w : WORD;", "w.LK := TRUE;"), "<< +p.W.get()", {
        libraries,
      }),
    ).toBe("4");
    expect(
      run(
        "bitread",
        `TYPE S : STRUCT w : WORD; END_STRUCT END_TYPE
${main("s1 : S; a : ARRAY[0..1] OF WORD; b : BOOL;", "s1.w.LK := TRUE; a[1].LK := s1.w.LK; b := a[1].LK;")}`,
        "<< +p.B.get() << +p.A[1].get()",
        { libraries },
      ),
    ).toBe("14");
  });

  it.skipIf(!hasGpp)(
    "is declared for the library's own block and FUNCTION",
    () => {
      expect(
        run(
          "bitlib",
          main("x1 : X; w : WORD;", "x1(); w := FW(1);"),
          "<< +p.X1.W.get() << +p.W.get()",
          { libraries: [library(LIB)] },
        ),
      ).toBe("44");
    },
  );
});

describe("= of two STRUCTs", () => {
  const TYPES = `TYPE A : STRUCT x : INT; END_STRUCT END_TYPE
TYPE B : STRUCT x : INT; END_STRUCT END_TYPE
TYPE AL : A; END_TYPE
FUNCTION FA : A END_FUNCTION
`;
  const vars =
    "s1, t1 : A; s2 : B; al1 : AL; arr : ARRAY[0..1] OF A; ra : REF_TO A; r : BOOL;";

  it.each([
    ["r := s1 = s2;", "="],
    ["r := s1 <> s2;", "<>"],
    ["r := al1 = s2;", "="],
    ["r := arr[0] = s2;", "="],
    ["r := FA() = s2;", "="],
    ["r := ra^ = s2;", "="],
  ])("refuses two types: %s", (body, operator) => {
    const message = `${operator} cannot compare A with B: they are different STRUCT types; compare their members`;
    expect(errorsOf(TYPES + main(vars, body))).toEqual([message]);
    expect(errorsOf(main(vars, body), { libraries: [library(TYPES)] })).toEqual(
      [message],
    );
  });

  it("refuses two types in every dialect", () => {
    expect(
      errorsOf(TYPES + main("s1 : A; s2 : B; r : BOOL;", "r := s1 = s2;"), {
        dialect: "iec-3",
      }),
    ).toEqual([
      "= cannot compare A with B: they are different STRUCT types; compare their members",
    ]);
  });

  it.skipIf(!hasGpp)("compares one type, also by its alias", () => {
    const body =
      "s1.x := 3; al1.x := 3; ra := REF(s1); r := (s1 = al1) AND (s1 <> t1) AND (ra^ = s1) AND (arr[0] = arr[1]) AND (FA() = t1);";
    expect(run("eq", TYPES + main(vars, body), "<< +p.R.get()")).toBe("1");
  });
});

describe("a date or time in an alias of its long form", () => {
  const TYPES = `TYPE ALT : LTIME; END_TYPE
TYPE AL2 : ALT; END_TYPE
TYPE D5 : LTIME := T#5ms; END_TYPE
TYPE AD : LDATE; END_TYPE
TYPE ADT : LDT; END_TYPE
TYPE ATD : LTOD; END_TYPE
TYPE S : STRUCT x : ALT := T#3ms; y : ALT; END_STRUCT END_TYPE
TYPE SD : STRUCT x : D5; y : D5 := T#6ms; END_STRUCT END_TYPE
FUNCTION F1 : ALT
VAR_INPUT i : ALT := T#2ms; END_VAR
VAR l : ALT := T#1ms; END_VAR
F1 := i + l;
END_FUNCTION
FUNCTION FT : ALT
VAR_INPUT i : TIME; END_VAR
VAR_OUTPUT o : TIME; END_VAR
FT := i; o := i;
END_FUNCTION
FUNCTION FIO : INT VAR_IN_OUT io : ALT; END_VAR io := io + T#1ms; END_FUNCTION
FUNCTION_BLOCK FB1
VAR_INPUT i : ALT := T#2ms; END_VAR
VAR_OUTPUT o : TIME := T#6ms; END_VAR
VAR z : ALT; END_VAR
METHOD PUBLIC M : ALT VAR_INPUT j : ALT := T#2ms; END_VAR M := j; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FBIO VAR_IN_OUT io : ALT; END_VAR io := io + T#1ms; END_FUNCTION_BLOCK
`;
  /** Milliseconds of each LTIME value of the program. */
  const ms = (...names: string[]): string =>
    names
      .map((n) => `<< static_cast<long long>(p.${n}) / 1000000 << " "`)
      .join("");
  const T = "t : TIME := T#7ms; ";

  it.skipIf(!hasGpp).each<[string, string, string, string[], string]>([
    [
      "assigned and as initial value",
      "c : ALT; d : AL2 := T#5ms; e, g : ALT;",
      "c := t; e := t + T#1ms; g := SEL(TRUE, t, T#9ms);",
      ["C", "D", "E", "G"],
      "7 5 8 9",
    ],
    [
      "in an ARRAY and a STRUCT",
      "a : ARRAY[0..2] OF ALT := [T#1ms, 2(T#2ms)]; b : ARRAY[0..1] OF D5 := [T#1ms]; s1 : S := (x := T#4ms); s2 : S;",
      "a[1] := t; s1.y := t;",
      ["A[0]", "A[1]", "A[2]", "B[0]", "B[1]", "S1.X", "S1.Y", "S2.X"],
      "1 7 2 1 5 4 7 3",
    ],
    [
      "as the TYPE's own default",
      "c : D5; d : ARRAY[0..1] OF D5; e : D5 := T#8ms; s1 : SD; s2 : SD := (y := T#9ms);",
      "",
      ["C", "D[0]", "D[1]", "E", "S1.X", "S1.Y", "S2.X", "S2.Y"],
      "5 5 5 8 5 6 5 9",
    ],
    [
      "as an argument",
      "c, d, e, g, h, k : ALT; f : FB1;",
      "c := F1(t); d := F1(); e := F1(i := T#4ms); g := F1(T#4ms); h := f.M(t); f(i := t, o => k);",
      ["C", "D", "E", "G", "H", "F.I", "K"],
      "8 3 5 5 7 7 6",
    ],
    [
      "from an output or a dereference",
      "c, d, e : ALT; r : REF_TO ALT;",
      "c := FT(i := t, o => d); r := REF(e); r^ := t;",
      ["C", "D", "E"],
      "7 7 7",
    ],
  ])("converts it %s", (name, vars, body, results, expected) => {
    expect(
      run(
        `long_${name.replace(/\W/g, "")}`,
        TYPES + main(T + vars, body),
        ms(...results),
      ),
    ).toBe(expected);
  });

  it.skipIf(!hasGpp)("converts the dates and times of day", () => {
    const vars = `a, a2 : AD := D#1970-01-02; b, b2 : ADT := DT#1970-01-01-00:00:01; c, c2 : ATD := TOD#00:00:01;
d : DATE := D#1970-01-03; e : DT := DT#1970-01-01-00:00:02; f : TOD := TOD#00:00:02;`;
    const value = (n: string): string =>
      `<< static_cast<long long>(p.${n}) << " "`;
    expect(
      run(
        "longdates",
        TYPES + main(vars, "a2 := d; b2 := e; c2 := f;"),
        ["A", "B", "C", "A2", "B2", "C2"].map(value).join(""),
      ),
    ).toBe("1 1000000000 1000000000 2 2000000000 2000000000");
  });

  it.skipIf(!hasGpp)("takes a TIME for an in-out of it by copy", () => {
    expect(
      run(
        "longinout",
        TYPES +
          main(
            `${T}a : ARRAY[0..1] OF TIME := [T#1ms, T#2ms]; f : FBIO;`,
            "f(io := t); f(io := a[1]); FIO(t); FIO(a[0]);",
          ),
        '<< p.T.get().raw << " " << p.A[0].get().raw << " " << p.A[1].get().raw',
      ),
    ).toBe("9 2 3");
  });

  it.skipIf(!hasGpp)(
    "converts it for a PROPERTY and an alias of a library",
    () => {
      const block = `FUNCTION_BLOCK K
VAR z : ALT; END_VAR
PROPERTY PUBLIC Q : ALT GET Q := z + T#1ms; END_GET SET z := Q; END_SET END_PROPERTY
Q := T#3ms;
END_FUNCTION_BLOCK
`;
      const body = "k1(); c := k1.Q; k1.Q := t; d := k1.Q;";
      expect(
        run(
          "longprop",
          TYPES + block + main(`${T}k1 : K; c, d : ALT;`, body),
          ms("C", "D"),
        ),
      ).toBe("4 8");
      expect(
        run(
          "longlib",
          main(
            `${T}c : ALT := T#5ms; d, e : ALT; s1 : S; f : FB1;`,
            "d := t; s1.y := t; e := F1(t); f(i := t);",
          ),
          ms("C", "D", "E", "S1.X", "S1.Y", "F.I"),
          { libraries: [library(TYPES)] },
        ),
      ).toBe("5 7 8 3 7 7");
    },
  );

  it.skipIf(!hasGpp)(
    "converts it for the shared globals of a CONFIGURATION",
    () => {
      const source = `${TYPES}PROGRAM Main
VAR_EXTERNAL g : ALT; h : S; END_VAR
VAR t : TIME := T#7ms; f : FB1; END_VAR
g := t; h.x := t; f(o => h.y);
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL g : ALT := T#5ms; h : S := (y := T#1ms); END_VAR
RESOURCE R ON PLC
TASK k(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p1 WITH k : Main;
END_RESOURCE
END_CONFIGURATION
`;
      const r = build(source);
      expect(r.errors.map((e) => e.message)).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          testName: "longshared",
          mainCode: "int main() { strucpp::Configuration_C c; return 0; }",
        }),
      ).toBe("");
    },
  );
});

describe("an interface that reaches an instance returned by value", () => {
  const BLOCKS = `INTERFACE I1
METHOD R : INT END_METHOD
METHOD Me : I1 END_METHOD
END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I1
VAR v : INT := 7; END_VAR
METHOD PUBLIC R : INT R := v; END_METHOD
METHOD PUBLIC Me : I1 Me := THIS; END_METHOD
METHOD PUBLIC Pass : I1 VAR_INPUT it : I1; END_VAR Pass := it; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Holder
VAR part : F; END_VAR
METHOD PUBLIC G : I1 G := part; END_METHOD
PROPERTY PUBLIC Part2 : I1 GET Part2 := part; END_GET END_PROPERTY
PROPERTY PUBLIC Part3 : I1 GET VAR x : I1; END_VAR x := part; Part3 := x; END_GET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION FF : F END_FUNCTION
FUNCTION FH : Holder END_FUNCTION
FUNCTION Same : I1 VAR_INPUT it : I1; END_VAR Same := it; END_FUNCTION
FUNCTION Later : I1 VAR_INPUT it : I1; END_VAR VAR x : I1; END_VAR x := it; Later := Same(x); END_FUNCTION
FUNCTION Second : I1 VAR_INPUT a, b : I1; END_VAR Second := SEL(TRUE, a, b); a.R(); END_FUNCTION
FUNCTION Only : I1 VAR_INPUT a, b : I1; END_VAR a.R(); Only := b; END_FUNCTION
FUNCTION Use : INT VAR_INPUT it : I1; END_VAR Use := it.R(); END_FUNCTION
`;
  const VARS = "q : I1; r : INT; f1 : F; h1 : Holder;";
  const given = (name: string): string =>
    `The result of '${name}' may refer to the instance given to it, a copy that ends with the call; store the instance in a variable first`;
  const ENDED =
    "The interface refers to an instance returned by value, which ends with the call; store the instance in a variable first";

  it.each([
    ["q := Same(FF());", given("Same")],
    ["q := Same(it := (FF()));", given("Same")],
    ["q := Same(Same(FF()));", given("Same")],
    ["r := Use(Same(FF()));", given("Same")],
    ["r := Same(FF()).R();", given("Same")],
    ["q := Later(FF());", given("Later")],
    ["q := Second(f1, FF());", given("Second")],
    ["q := Only(b := FF(), a := f1);", given("Only")],
    ["q := f1.Pass(FF());", given("f1.Pass")],
    ["q := FF().Me();", ENDED],
    ["q := FF().Me().Me();", ENDED],
    ["r := Use(FF().Me());", ENDED],
    ["q := FH().G();", ENDED],
  ])("refuses %s", (body, message) => {
    expect(errorsOf(BLOCKS + main(VARS, body))).toEqual([message]);
    expect(
      errorsOf(main(VARS, body), { libraries: [library(BLOCKS)] }),
    ).toEqual([message]);
  });

  it.each(["q := FH().Part2;", "q := FH().Part3;", "r := Use(FH().Part2);"])(
    "refuses the PROPERTY of a returned block: %s",
    (body) => {
      const on = { features: ["+call_result_access"] };
      expect(errorsOf(BLOCKS + main(VARS, body), on)).toEqual([ENDED]);
      expect(
        errorsOf(main(VARS, body), { ...on, libraries: [library(BLOCKS)] }),
      ).toEqual([ENDED]);
      const kept = main(
        VARS,
        "q := h1.Part2; q := h1.Part3; r := FH().Part2.R();",
      );
      expect(errorsOf(BLOCKS + kept, on)).toEqual([]);
    },
  );

  it.skipIf(!hasGpp)("runs the calls whose instance lives on", () => {
    const body = `q := Same(f1); r := q.R(); q := Later(it := q); r := r + q.R();
q := f1.Me(); r := r + q.R(); q := h1.G(); r := r + q.R();
q := Only(FF(), f1); r := r + q.R(); Same(FF()); f1.Pass(FF());
r := r + Use(FF()) + FF().Me().R() + Use(f1.Pass(Same(f1)));`;
    const expected = "56";
    const print = "<< +p.R.get()";
    expect(run("itf", BLOCKS + main(VARS, body), print)).toBe(expected);
    expect(
      run("itflib", main(VARS, body), print, { libraries: [library(BLOCKS)] }),
    ).toBe(expected);
  });
});

describe("RETAIN inside a block that a library's block holds", () => {
  const BLOCKS = `FUNCTION_BLOCK Inner
VAR_INPUT i : INT; END_VAR
VAR RETAIN r : INT; END_VAR
VAR n : INT; p : POINTER TO INT; END_VAR
r := r + i; n := r;
END_FUNCTION_BLOCK
TYPE HS : STRUCT b : Inner; k : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK Outer
VAR_INPUT e : INT; END_VAR
VAR i1 : Inner; q : INT; arr : ARRAY[0..1] OF Inner; s : HS; END_VAR
i1(i := e); arr[1](i := e);
END_FUNCTION_BLOCK
FUNCTION_BLOCK Derived EXTENDS Outer VAR z : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Top VAR d : Derived; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK Plain VAR t : INT; h : HP; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK HP VAR t : INT; END_VAR END_FUNCTION_BLOCK
`;
  const source = (vars: string): string => `PROGRAM Main
VAR ${vars} END_VAR
END_PROGRAM
CONFIGURATION Config0
RESOURCE Res0 ON PLC
TASK task0(INTERVAL := T#20ms, PRIORITY := 0);
PROGRAM p1 WITH task0 : Main;
END_RESOURCE
END_CONFIGURATION
`;
  const retained = (text: string, options?: Options): string[] => {
    const r = build(text, options);
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return r.debugMap!.leaves.filter((l) => l.retain).map((l) => l.path);
  };

  it.each(["Outer", "Derived", "Top"])("is retained in a %s", (block) => {
    const program = source(`f : ${block};`);
    const paths = retained(program, { libraries: [library(BLOCKS)] });
    expect(paths.length).toBe(4);
    expect(paths).toEqual(retained(BLOCKS + program));
  });

  it("is retained in a block a METHOD's VAR_INST holds", () => {
    const blocks = `${BLOCKS}FUNCTION_BLOCK WithMethod
METHOD PUBLIC M
VAR_INST i : Inner; p : Plain; n : INT; END_VAR
i();
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK HoldsMethod VAR w : WithMethod; END_VAR END_FUNCTION_BLOCK
`;
    const program = source("f : WithMethod; g : HoldsMethod;");
    const paths = retained(program, { libraries: [library(blocks)] });
    expect(paths).toEqual(["P1.F.M.I.R", "P1.G.W.M.I.R"]);
    expect(paths).toEqual(retained(blocks + program));
  });

  it("lists nothing else of the library's own variables", () => {
    const r = build(source("f : Outer; g : Plain;"), {
      libraries: [library(BLOCKS)],
    });
    expect(r.debugMap!.leaves.map((l) => l.path)).toEqual([
      "P1.F.E",
      "P1.F.I1.R",
      "P1.F.ARR[0].R",
      "P1.F.ARR[1].R",
      "P1.F.S.B.R",
    ]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
  });

  it.skipIf(!hasGpp)("comes back after a power cycle", () => {
    const r = build(source("f : Outer;"), { libraries: [library(BLOCKS)] });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const dir = fs.mkdtempSync(path.join(tempDir, "retain-"));
    const write = (name: string, content: string): string => {
      const file = path.join(dir, name);
      fs.writeFileSync(file, content);
      return file;
    };
    write("generated.hpp", r.headerCode);
    const files = [
      write("debug.cpp", r.debugTableCpp!),
      ...(r.cppFiles ?? []).map((f) => write(f.name, f.content)),
      write(
        "main.cpp",
        `#include "generated.hpp"
#include "debug_dispatch.hpp"
#include "iec_retain.hpp"
#include <cstdio>
strucpp::Configuration_CONFIG0 g_config;
using namespace strucpp;
static uint16_t rd(uint8_t a, uint16_t e, uint8_t* d) { return debug::handle_read(a, e, d); }
static uint8_t wr(uint8_t a, uint16_t e, const uint8_t* b, uint16_t n) { return debug::handle_write(a, e, b, n); }
static uint16_t sz(uint8_t a, uint16_t e) { return debug::handle_size(a, e); }
int main() {
  auto& f = g_config.P1.F;
  f.E = 5;
  f();
  unsigned char blob[256] = {0};
  size_t n = retain::pack(blob, sizeof(blob), rd, sz);
  f.I1.R = 0;
  f.ARR[1].R = 0;
  bool ok = retain::unpack(blob, n, wr, sz) == retain::LoadResult::Ok;
  printf("%d %d %d\\n", ok, (int)f.I1.R, (int)f.ARR[1].R);
}
`,
      ),
    ];
    const bin = path.join(dir, "retain");
    execFileSync("g++", [
      `-std=${CXX_STD}`,
      `-I${RUNTIME_INCLUDE_PATH}`,
      `-I${dir}`,
      "-o",
      bin,
      ...files,
    ]);
    expect(runProgram(bin).trim()).toBe("1 5 5");
  });
});

describe("the same checks in a TEST body", () => {
  const FEATURES_ON = { features: ["+program_methods"] };
  /** The messages for `body` in a PROGRAM and in a TEST. */
  const both = (
    declarations: string,
    vars: string,
    body: string,
  ): { pou: string[]; test: string[] } => {
    const block = vars === "" ? "" : `VAR ${vars} END_VAR`;
    const { ast, symbolTables, errors } = build(
      `${declarations}PROGRAM Main END_PROGRAM\n`,
      { ...FEATURES_ON, isTestBuild: true },
    );
    expect(errors.map((e) => e.message)).toEqual([]);
    const parsed = parseTestFile(
      `TEST 'a' ${block}\n${body}\nEND_TEST`,
      "t.st",
      FEATURES_ON,
    );
    expect(parsed.errors).toEqual([]);
    return {
      pou: errorsOf(
        `${declarations}PROGRAM Main ${block}\n${body}\nEND_PROGRAM\n`,
        FEATURES_ON,
      ),
      test: analyzeTestFile(parsed.testFile!, symbolTables!, ast).errors.map(
        (e) => e.message,
      ),
    };
  };
  const PROPERTIES = `FUNCTION_BLOCK FP
VAR w : WORD; END_VAR
PROPERTY PUBLIC P : WORD GET P := w; END_GET END_PROPERTY
PROPERTY PUBLIC Q : WORD GET Q := w; END_GET SET w := Q; END_SET END_PROPERTY
END_FUNCTION_BLOCK
TYPE SP : STRUCT a : ARRAY[0..1] OF FP; END_STRUCT END_TYPE
`;
  const NO_SET = "Property 'P' of 'FP' has no SET accessor";

  it("refuses a constant input of a PROGRAM called by its name", () => {
    const program = `PROGRAM PK
VAR_INPUT a : INT; END_VAR
VAR_INPUT CONSTANT kc : INT := 3; END_VAR
END_PROGRAM
`;
    const refused = "Cannot assign to CONSTANT variable 'PK.kc'";
    expect(both(program, "", "PK(a := 1, kc := 5); PK(1, 2);")).toEqual({
      pou: [refused, refused],
      test: [refused, refused],
    });
    expect(both(program, "", "PK(a := 1); PK(1);")).toEqual({
      pou: [],
      test: [],
    });
  });

  it.each([
    "arr[0].P := 1;",
    "arr[0].P.4 := TRUE;",
    "s1.a[1].P := 1;",
    "s1.a[1].P.4 := TRUE;",
  ])("refuses to write a PROPERTY of an element without SET: %s", (body) => {
    expect(both(PROPERTIES, "arr : ARRAY[0..1] OF FP; s1 : SP;", body)).toEqual(
      { pou: [NO_SET], test: [NO_SET] },
    );
  });

  it("refuses a bit of a PROPERTY without SET, and takes one with it", () => {
    const vars = "f1 : FP; arr : ARRAY[0..1] OF FP; w : WORD;";
    expect(both(PROPERTIES, vars, "f1.P.4 := TRUE;")).toEqual({
      pou: ["Property 'P' of 'FP' is read-only (no SET accessor)."],
      test: [NO_SET],
    });
    expect(
      both(
        PROPERTIES,
        vars,
        "f1.Q.4 := TRUE; arr[0].Q := 1; arr[0].Q.4 := TRUE; w := arr[1].P; w.3 := f1.P.4;",
      ),
    ).toEqual({ pou: [], test: [] });
  });

  it.each([
    [
      "a : ARRAY[0..1, 0..1] OF R := [-1];",
      "",
      "Initializer for 'a' gives a single value for an element that is itself an array. Write each element's values as a list of their own: [[...], [...]].",
    ],
    [
      "a : ARRAY[0..1] OF R := [[k]];",
      "",
      "Initializer for 'a' gives an array for an element that is not one.",
    ],
    ["a : ARRAY[0..1] OF R := [k, [1, 2]];", "a := [[1, 2], k];", undefined],
  ])(
    "takes the lists of an ARRAY of ARRAYs as there: %s",
    (a, body, message) => {
      const type = "TYPE R : ARRAY[0..1] OF INT; END_TYPE\n";
      const { pou, test } = both(type, `k : R := [3, 4]; ${a}`, body);
      expect(pou[0]).toBe(message);
      expect([...test].sort()).toEqual([...pou].sort());
    },
  );

  it("refuses a METHOD that a PROGRAM does not have", () => {
    const program = `FUNCTION_BLOCK FB
METHOD PUBLIC M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
PROGRAM PM
VAR f : FB; END_VAR
METHOD PUBLIC M : INT M := 1; END_METHOD
END_PROGRAM
`;
    const refused = "PROGRAM PM has no method or action 'nope'";
    expect(both(program, "", "PM.nope();")).toEqual({
      pou: [refused],
      test: [refused],
    });
    // A test may also call an instance the PROGRAM declares
    expect(
      both(program, "i : INT;", "PM.f(); i := PM.M() + PM.f.M();").test,
    ).toEqual([]);
  });

  it("refuses what the sections above refuse", () => {
    const declarations = `INTERFACE I1
METHOD R : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I1 METHOD PUBLIC R : INT R := 1; END_METHOD END_FUNCTION_BLOCK
FUNCTION FF : F END_FUNCTION
FUNCTION Same : I1 VAR_INPUT it : I1; END_VAR Same := it; END_FUNCTION
TYPE A : STRUCT x : INT; END_STRUCT END_TYPE
TYPE B : STRUCT x : INT; END_STRUCT END_TYPE
`;
    const vars = "q : I1; s1 : A; s2 : B; r : BOOL; n : INT;";
    for (const body of [
      "q := Same(FF());",
      "r := s1 = s2;",
      "n := C(1);",
      "n := INT(1);",
    ]) {
      const { pou, test } = both(declarations, vars, body);
      expect(pou.length).toBe(1);
      expect(test).toEqual(pou);
    }
  });
});
