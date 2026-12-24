// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The assignment attempt `?=` (Ed. 3 6.6.6.7, Table 52): the target refers to
 * the source's instance when it fits, else it is NULL. IL writes it `ST?`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { analyzeTestFile, compile } from "../../src/index.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { parseTestFile } from "../../src/testing/test-parser.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Parameters<typeof compile>[1];

const TWINCAT: Options = {
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};

/** Ia; Ib EXTENDS Ia; Ic. Base: Ia. Der (from Base): Ic. Last (from Der). Both: Ib. Lone: none. */
const TYPES = `INTERFACE Ia
METHOD M : INT END_METHOD
END_INTERFACE
INTERFACE Ib EXTENDS Ia
METHOD K : INT END_METHOD
END_INTERFACE
INTERFACE Ic
METHOD C : INT END_METHOD
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS Ia
METHOD PUBLIC M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Der EXTENDS Base IMPLEMENTS Ic
VAR_OUTPUT o : INT := 7; END_VAR
METHOD PUBLIC C : INT C := 3; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Last EXTENDS Der
END_FUNCTION_BLOCK
FUNCTION_BLOCK Both IMPLEMENTS Ib
METHOD PUBLIC M : INT M := 10; END_METHOD
METHOD PUBLIC K : INT K := 4; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Lone
END_FUNCTION_BLOCK
`;

/** A program over TYPES with every instance and one variable of each kind. */
const program = (body: string, extra = "", vars = "") => `${extra}
PROGRAM Main
VAR r : ARRAY[0..9] OF INT := [10(-1)]; ba : Base; de : Der; la : Last; bo : Both;
i1 : Ia; i2 : Ib; i3 : Ic; ra : REF_TO Base; rd : REF_TO Der; rl : REF_TO Last; rn : REF_TO Lone; rb : REF_TO Both;
${vars} END_VAR
${body}
END_PROGRAM
`;

describe.skipIf(!hasGpp)("the assignment attempt at run time", () => {
  let tempDir: string;
  let pchPath: string;
  let n = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-attempt-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The first `count` elements of `r` after one cycle. */
  const run = (source: string, count: number, options: Options = {}) => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...options,
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; ++i) std::cout << static_cast<int>(p.R.at(i)) << " ";
}`,
      testName: `attempt_${n++}`,
    }).trim();
  };

  const EVERY = program(`
i1 := bo; i2 ?= i1; IF i2 <> NULL THEN r[0] := i2.K(); END_IF;
i1 := ba; i2 ?= i1; IF i2 = NULL THEN r[1] := 0; END_IF;
i1 := la; i3 ?= i1; IF i3 <> NULL THEN r[2] := i3.C(); END_IF;
i1 := NULL; i3 ?= i1; IF i3 = NULL THEN r[3] := 0; END_IF;
i1 := la; rd ?= i1; IF rd <> NULL THEN r[4] := rd^.o; END_IF;
i1 := ba; rd ?= i1; IF rd = NULL THEN r[5] := 0; END_IF;
ra := REF(la); rd ?= ra; IF rd <> NULL THEN r[6] := rd^.o; END_IF;
ra := REF(de); rl ?= ra; IF rl = NULL THEN r[7] := 0; END_IF;
i1 := ba; rn ?= i1; IF rn = NULL THEN r[8] := 0; END_IF;
rd := REF(de); rd ?= NULL; IF rd = NULL THEN r[9] := 0; END_IF;`);

  it.each<[Options]>([[{}], [{ dialect: "iec-3" }], [TWINCAT]])(
    "casts interfaces and references, %o",
    (options) => {
      expect(run(TYPES + EVERY, 10, options)).toBe("4 0 3 0 7 0 7 0 0 0");
    },
  );

  it("takes an operand that always fits", () => {
    const source = program(`
i2 := bo; i1 ?= i2; r[0] := i1.M();
rd := REF(de); ra ?= rd; IF ra = REF(de) THEN r[1] := 1; END_IF;
rl := REF(la); rd ?= rl; r[2] := rd^.o;
rd ?= REF(la); r[3] := rd^.o;
i2 ?= (i1); r[4] := i2.K();
i2 ?= SEL(TRUE, i1, i1); r[5] := i2.K();
rd ?= SEL(FALSE, ra, ra); r[6] := rd^.o;
i2 ?= MOVE(i1); r[7] := i2.K();`);
    expect(run(TYPES + source, 8)).toBe("10 1 7 7 4 4 7 4");
  });

  it("works on members, elements, globals, aliases and results", () => {
    const source =
      `TYPE Rdt : REF_TO Der; Ibt : Ib; S : STRUCT i : Ia; j : Ib; a : REF_TO Base; d : REF_TO Der; END_STRUCT;
Arr : ARRAY[1..2] OF REF_TO Der; END_TYPE
VAR_GLOBAL gi : Ia; gj : Ib; gd : REF_TO Der; gs : S; END_VAR
FUNCTION Give : Ia VAR_IN_OUT b : Both; END_VAR Give := b; END_FUNCTION
FUNCTION Cast : Ib VAR_INPUT i : Ia; END_VAR Cast ?= i; END_FUNCTION
FUNCTION CastR : REF_TO Der VAR_INPUT i : REF_TO Base; END_VAR CastR ?= i; END_FUNCTION
` +
      program(
        `
i1 := bo; s.i := bo; s.j ?= s.i; r[0] := s.j.K();
s.a := REF(de); ar[2] ?= s.a; s.d ?= s.a; IF ar[2] = s.d THEN r[1] := ar[2]^.o; END_IF;
gi := bo; gj ?= gi; r[2] := gj.K();
gs.i := bo; gs.j ?= gs.i; r[3] := gs.j.K();
ra := REF(de); gd ?= ra; r[4] := gd^.o;
al ?= ra; r[5] := al^.o;
aj[k] ?= Give(bo); r[6] := aj[k].K();
i2 := Cast(ba); IF i2 = NULL THEN r[7] := 0; END_IF;
rd := CastR(ra); r[8] := rd^.o;
it ?= i1; r[9] := it.K();`,
        "",
        `s : S; ar : Arr; al : Rdt; it : Ibt; aj : ARRAY[1..3] OF Ib; k : INT := 2; END_VAR
VAR_EXTERNAL gi : Ia; gj : Ib; gd : REF_TO Der; gs : S;`,
      );
    expect(run(TYPES + source, 10)).toBe("4 7 4 4 7 7 4 0 7 4");
  });

  it("works in blocks, methods, actions and on parameters", () => {
    const source =
      `FUNCTION Fio : INT VAR_IN_OUT t : Ib; d : REF_TO Der; END_VAR VAR_INPUT i : Ia; b : REF_TO Base; END_VAR
t ?= i; d ?= b; IF t = NULL AND d <> NULL THEN Fio := 5; END_IF; END_FUNCTION
FUNCTION_BLOCK Par VAR_INPUT i : Ia; END_VAR VAR_OUTPUT j : Ib; d : REF_TO Der; n : INT; END_VAR
j ?= i; THIS.d ?= i; n := n + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK User EXTENDS Par
METHOD PUBLIC Get : Ib VAR_INPUT s : Ia; END_VAR VAR l : Ib; END_VAR l ?= s; Get ?= l; END_METHOD
METHOD PUBLIC Up : INT VAR_INPUT s : Ia; END_VAR SUPER.j ?= s; Up := j.K(); END_METHOD
ACTION Act: d ?= i; END_ACTION
END_FUNCTION_BLOCK
` +
      program(
        `
i1 := ba; r[0] := Fio(t := i2, d := rd, i := i1, b := REF(la));
i1 := bo; p(i := i1); r[1] := p.j.K(); IF p.d = NULL THEN r[2] := p.n; END_IF;
i2 := u.Get(s := i1); r[3] := i2.K();
r[4] := u.Up(i1);
u.i := de; u.Act(); r[5] := u.d^.o;`,
        "",
        "p : Par; u : User;",
      );
    expect(run(TYPES + source, 6)).toBe("5 4 1 4 4 7");
  });

  it("reads and sets a PROPERTY", () => {
    const source =
      `FUNCTION_BLOCK Hold VAR v : Ia; w : Ib; END_VAR
PROPERTY PUBLIC P : Ia GET P := v; END_GET SET v := P; END_SET END_PROPERTY
PROPERTY PUBLIC Q : Ib GET Q ?= v; END_GET SET w := Q; END_SET END_PROPERTY
METHOD PUBLIC W1 : INT VAR_INPUT i : Ia; END_VAR Q ?= i; IF w <> NULL THEN W1 := w.K(); END_IF; END_METHOD
END_FUNCTION_BLOCK
` +
      program(
        `
h.P := bo; i2 ?= h.P; r[0] := i2.K(); i2 := h.Q; r[1] := i2.K();
i1 := bo; r[2] := h.W1(i1); i1 := ba; h.Q ?= i1; r[3] := h.W1(i1);`,
        "",
        "h : Hold;",
      );
    expect(run(TYPES + source, 4, TWINCAT)).toBe("4 4 4 0");
  });

  it("works on library blocks and in a library", () => {
    const lib = compileStlib(
      [
        {
          source: `${TYPES}FUNCTION LCast : REF_TO Der VAR_INPUT i : Ia; END_VAR LCast ?= i; END_FUNCTION
`,
          fileName: "l.st",
        },
      ],
      { name: "LA", version: "1.0.0", namespace: "LA" },
    );
    expect(lib.errors).toEqual([]);
    const source =
      `FUNCTION_BLOCK Own EXTENDS Der IMPLEMENTS Ib
METHOD PUBLIC K : INT K := 44; END_METHOD
END_FUNCTION_BLOCK
` +
      program(
        `
i1 := ow; i2 ?= i1; r[0] := i2.K(); ra := REF(ow); ro ?= ra; IF ro <> NULL THEN r[1] := ro^.o; END_IF;
rd := LCast(i1); r[2] := rd^.o; i1 := ba; ro ?= i1; IF ro = NULL THEN r[3] := 0; END_IF;
rd := LCast(i1); IF rd = NULL THEN r[4] := 0; END_IF;`,
        "",
        "ow : Own; ro : REF_TO Own;",
      );
    expect(run(source, 5, { libraries: [lib.archive] })).toBe("44 7 7 0 0");
  });

  it("is ST? in IL, also between labels", () => {
    // A source with an IL body needs a VAR section in every block
    const WITH_VARS = TYPES.replace(
      /^FUNCTION_BLOCK .*$/gm,
      (header) => `${header} VAR END_VAR`,
    );
    const source = (label: string) => `${WITH_VARS}
FUNCTION_BLOCK Il VAR_INPUT i : Ia; END_VAR VAR_OUTPUT j : Ib; d : REF_TO Der; END_VAR
LD i
ST? j
${label}LD i
st? d
END_FUNCTION_BLOCK
${program(
  `x(i := bo); r[0] := x.j.K(); IF x.d = NULL THEN r[1] := 0; END_IF;
x(i := de); IF x.j = NULL THEN r[2] := x.d^.o; END_IF;`,
  "",
  "x : Il;",
)}`;
    expect(run(source(""), 3)).toBe("4 0 7");
    expect(run(source("next: "), 3)).toBe("4 0 7");
  });
});

describe("operands of the assignment attempt", () => {
  const errorsOf = (body: string, options: Options = {}, extra = "") =>
    compile(
      TYPES +
        program(
          body,
          extra,
          "n : INT; p : REF_TO INT; q : REF_TO INT; st : S1; aa : ARRAY[1..2] OF Ia;",
        ).replace(
          "PROGRAM Main",
          "TYPE S1 : STRUCT x : INT; END_STRUCT; END_TYPE\nPROGRAM Main",
        ),
      options,
    ).errors.map((e) => e.message);

  it.each([
    ["n ?= n;", /target of '\?=' .*INT/],
    ["ba ?= i1;", /target of '\?=' .*Base/i],
    ["p ?= q;", /target of '\?=' .*REF_TO INT/],
    ["st ?= i1;", /target of '\?=' .*S1/],
    ["aa ?= i1;", /target of '\?='/],
    ["i1 ?= ba;", /source of '\?=' .*':='/],
    ["i1 ?= n;", /source of '\?='/],
    ["i1 ?= 0;", /source of '\?='/],
    ["rd ?= de;", /source of '\?='/],
    ["rd ?= ra^;", /source of '\?='/],
    ["rd ?= 5;", /source of '\?='/],
    ["i2 ?= SEL(TRUE, i3, i1);", /source of '\?=' .*this expression/],
    ["i2 ?= nope.x;", /nope/],
    ["rd ?= p;", /source of '\?=' .*REF_TO INT/],
    ["i1 ?= ra;", /source of '\?='/],
    ["rd ?= rn;", /'\?=' .*Lone.*Der/i],
    ["i2 ?= nope;", /nope/],
    ["nope ?= i1;", /nope/],
  ])("refuses %s", (body, message) => {
    for (const options of [{}, { dialect: "iec-3" }] as Options[]) {
      const errors = errorsOf(body, options);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(message);
    }
  });

  it("checks a test file as a source", () => {
    const { ast, symbolTables } = compile(TYPES);
    const errors = (statement: string) => {
      const { testFile, errors: syntax } = parseTestFile(
        `TEST 'a' VAR i1 : Ia; i2 : Ib; n : INT; END_VAR ${statement} END_TEST`,
        "a.test.st",
      );
      expect(syntax).toEqual([]);
      return analyzeTestFile(testFile!, symbolTables!, ast).errors;
    };
    expect(errors("i2 ?= i1;")).toEqual([]);
    expect(errors("n ?= i1;")).toHaveLength(1);
  });

  it("refuses POINTER TO and REFERENCE TO a block", () => {
    const vars = (decl: string, body: string) =>
      compile(TYPES + program(body, "", decl)).errors.map((e) => e.message);
    expect(vars("pd : POINTER TO Der;", "pd ?= i1;").join()).toMatch(
      /target of '\?=' .*POINTER TO Der/i,
    );
    expect(vars("pb : POINTER TO Base;", "rd ?= pb;").join()).toMatch(
      /source of '\?=' .*POINTER TO Base/i,
    );
    expect(vars("x : INT;", "rd ?= ADR(de);").join()).toMatch(
      /source of '\?='/,
    );
    expect(vars("fd : REFERENCE TO Der;", "fd ?= i1;").join()).toMatch(
      /target of '\?='/,
    );
  });

  it("refuses a CONSTANT target, an input under iec-3 as := does, and a call's result", () => {
    const of = (source: string) => compile(TYPES + source).errors.length;
    const cons = (op: string) =>
      `PROGRAM P VAR CONSTANT c : Ia := NULL; END_VAR VAR i : Ib; END_VAR c ${op} i; END_PROGRAM`;
    expect(of(cons(":="))).toBeGreaterThan(0);
    expect(of(cons("?="))).toBe(of(cons(":=")));
    expect(
      of(`FUNCTION F : Ia F := NULL; END_FUNCTION
PROGRAM P VAR i : Ib; END_VAR F() ?= i; END_PROGRAM`),
    ).toBeGreaterThan(0);
  });

  it("is no link of a chained assignment", () => {
    for (const body of ["i2 ?= i1 := i1;", "i1 := i2 ?= i1;"]) {
      expect(errorsOf(body).length).toBeGreaterThan(0);
    }
  });

  it("is a statement only, not an initial value", () => {
    expect(
      compile(`${TYPES}PROGRAM P VAR i : Ia; j : Ib ?= i; END_VAR END_PROGRAM`)
        .errors.length,
    ).toBeGreaterThan(0);
  });

  it("keeps an ST body starting with a name like an IL operator ST", () => {
    const result = compile(
      `${TYPES}FUNCTION_BLOCK X VAR_INPUT i : Ia; END_VAR VAR s : Ib; END_VAR
s ?=
  i;
END_FUNCTION_BLOCK`,
    );
    expect(result.errors).toEqual([]);
  });
});
