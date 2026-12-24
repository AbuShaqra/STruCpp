// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A REFERENCE TO an INTERFACE refers to the interface variable: it follows
 * later assignments and stores into it. A POINTER TO one holds the variable's
 * address, a REF_TO an INTERFACE points at an instance. Names of the program that are C macros.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features
  // Its blocks and STRUCTs have no enable_dynamic_creation
  .filter((f) => f !== "dynamic_creation_attribute")
  .map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `INTERFACE IQ METHOD MI : INT END_METHOD PROPERTY PV : INT GET END_GET SET END_SET END_PROPERTY END_INTERFACE
INTERFACE IX EXTENDS IQ END_INTERFACE
FUNCTION_BLOCK FA IMPLEMENTS IX VAR_INPUT k : INT; END_VAR METHOD PUBLIC MI : INT MI := k; END_METHOD PROPERTY PUBLIC PV : INT GET PV := k; END_GET SET k := PV; END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FZ END_FUNCTION_BLOCK
TYPE AQ : IQ; RQ : REFERENCE TO IQ; SR : STRUCT f : REFERENCE TO IQ; g : ARRAY[0..1] OF REFERENCE TO IQ; END_STRUCT END_TYPE
FUNCTION SETQ : INT VAR_INPUT f : REFERENCE TO IQ; g : IQ; END_VAR f := g; SETQ := f.MI(); END_FUNCTION
FUNCTION_BLOCK FH VAR_INPUT f : REFERENCE TO IQ; END_VAR VAR PUBLIC h : IQ; END_VAR METHOD PUBLIC X : INT X := f.MI(); END_METHOD METHOD PUBLIC G : REFERENCE TO IQ G REF= h; END_METHOD PROPERTY PUBLIC P : REFERENCE TO IQ GET P REF= h; END_GET END_PROPERTY END_FUNCTION_BLOCK
`;
const ALIASED = `TYPE SY : STRUCT g : RQ; END_STRUCT END_TYPE
FUNCTION FY : INT VAR_INPUT g : RQ; END_VAR FY := g.MI(); END_FUNCTION
FUNCTION_BLOCK HY VAR_INPUT g : RQ; END_VAR METHOD PUBLIC M : INT VAR_INPUT e : RQ; END_VAR M := e.MI(); END_METHOD METHOD PUBLIC R : RQ R REF= g; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK HI METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; g : REFERENCE TO IQ; END_VAR END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK HR VAR w : FA; END_VAR METHOD PUBLIC G : REFERENCE TO IQ G REF= w; END_METHOD END_FUNCTION_BLOCK
`;
const VARS =
  "a : FA := (k := 3); b : FA := (k := 5); z : FZ; q : IQ; q2 : IQ; f : REFERENCE TO IQ; ";
const main = (vars: string, body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..9] OF DINT; ${VARS}${vars} END_VAR
${body}
END_PROGRAM
`;

describe("references to an INTERFACE", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-not-sums-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (
    name: string,
    source: string,
    count: number,
    features: string[],
    libraries: StlibArchive[] = [],
  ): string => {
    const result = compile(source, {
      libraries,
      headerFileName: "generated.hpp",
      features,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W+/g, "_"),
      mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
}`,
    }).trim();
  };

  describe.skipIf(!hasGpp).each([
    [
      "follow and store",
      "qs : ARRAY[0..1] OF IQ;",
      "q := a; f REF= q; r[0] := f.MI(); q := b; r[1] := f.MI(); f := a; r[2] := q.MI(); f.PV := 9; r[3] := a.k; r[4] := SETQ(q, b); r[5] := q.MI(); f REF= qs[1]; qs[1] := b; q2 := f; r[6] := q2.MI();",
      7,
      "3 5 3 9 5 5 5",
    ],
    [
      "compare and empty",
      "g : REFERENCE TO IQ; ia, ib : IQ;",
      "ia := a; ib := b; f REF= q; IF f = 0 THEN r[0] := 1; END_IF f := a; IF f = ia THEN r[1] := 1; END_IF IF f <> ib THEN r[2] := 1; END_IF g REF= f; IF g = q THEN r[3] := 1; END_IF f := NULL; IF q = NULL THEN r[4] := 1; END_IF f REF= 0; IF NOT __ISVALIDREF(f) THEN r[5] := 1; END_IF",
      6,
      "1 1 1 1 1 1",
    ],
    [
      "in members, inputs and results",
      "s : SR; h : FH;",
      "q := a; s.f REF= q; s.g[1] REF= q; h(f := q); q := b; r[0] := s.f.MI(); r[1] := s.g[1].MI(); r[2] := h.X(); h.h := a; f REF= h.G(); h.h := b; r[3] := f.MI(); r[4] := h.P.MI(); h.P := a; r[5] := h.h.MI();",
      6,
      "5 5 5 5 5 3",
    ],
    [
      "through aliases",
      "w : AQ; g : RQ; i : REFERENCE TO AQ;",
      "w := a; g REF= w; i REF= w; w := b; r[0] := g.MI(); r[1] := i.MI(); g := a; r[2] := w.MI();",
      3,
      "5 5 3",
    ],
    [
      "a POINTER TO the variable",
      "qs : ARRAY[0..2] OF IQ; p : POINTER TO IQ; pp : POINTER TO POINTER TO IQ; pb : POINTER TO BYTE; i : INT;",
      "q := a; p := ADR(q); q := b; r[0] := p^.MI(); p^ := a; r[1] := q.MI(); p^.PV := 7; r[2] := a.k; pp := ADR(p); r[3] := pp^^.PV; qs[0] := a; qs[1] := b; qs[2] := q; p := ADR(qs); FOR i := 4 TO 6 DO r[i] := p^.MI(); p := p + SIZEOF(IQ); END_FOR pb := ADR(q); p := pb; f REF= p^; q := b; r[7] := f.MI();",
      8,
      "5 3 7 7 7 5 7 5",
    ],
    [
      "a REF_TO at an instance",
      "p : REF_TO IQ; ps : ARRAY[0..1] OF REF_TO IQ;",
      "p := REF(a); r[0] := p^.MI(); ps[1] := REF(b); r[1] := ps[1]^.MI(); p := NULL; IF p = NULL THEN r[2] := 1; END_IF",
      3,
      "3 5 1",
    ],
  ])("%s (g++)", (name, vars, body, count, expected) => {
    it("runs", () => {
      expect(run(name, TYPES + main(vars, body), count, FEATURES)).toBe(
        expected,
      );
    });
  });

  it.each([
    ["f REF= a;", "FA: store the block in such a variable first"],
    ["r[0] := SETQ(a, b);", "FA: store the block in such a variable first"],
    ["g REF= a; f REF= g;", "REFERENCE TO FA"],
  ])("refused: %s", (body, given) => {
    const { errors } = compile(TYPES + main("g : REFERENCE TO FA;", body), {
      features: FEATURES,
    });
    expect(errors.map((e) => e.message)).toEqual([
      `REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a ${given}`,
    ]);
  });

  it.each([
    [
      "p := ADR(a);",
      "POINTER TO IQ points at a variable of INTERFACE IQ, not at a FA: store the block in such a variable and take its ADR",
    ],
    [
      "pf := ADR(a); p := pf;",
      "POINTER TO IQ points at a variable of INTERFACE IQ, not at a FA: store the block in such a variable and take its ADR",
    ],
    [
      "p := ADR(qx);",
      "POINTER TO IQ points at a variable of INTERFACE IQ, not of INTERFACE IX",
    ],
    [
      "p := __NEW(IQ);",
      "__NEW cannot create an INTERFACE (IQ): create a FUNCTION_BLOCK that implements it",
    ],
  ])("refused: %s", (body, message) => {
    const { errors } = compile(
      TYPES + main("p : POINTER TO IQ; pf : POINTER TO FA; qx : IX;", body),
      { features: FEATURES },
    );
    expect(errors.map((e) => e.message)).toEqual([message]);
  });

  it.each([
    [
      "a TYPE alias of the reference",
      "y : RQ;",
      "y REF= a;",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "an input of an alias type",
      "",
      "r[0] := FY(a);",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "a METHOD input of an alias type",
      "h : HY;",
      "r[0] := h.M(a);",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "a block's input of an alias type",
      "h : HY;",
      "h(g := a);",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "an alias declared with REF=",
      "y : RQ REF= a;",
      "",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "a list",
      "x : ARRAY[0..1] OF REFERENCE TO IQ := [REF(a)];",
      "",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "a STRUCT value",
      "x : SY := (g := REF(a));",
      "",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "an FB_init argument",
      "h : HI(a);",
      "",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "a METHOD's own result",
      "h : HR;",
      "r[0] := h.G().MI();",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ],
    [
      "what a REF_TO points at",
      "p : REF_TO IQ;",
      "p := REF(a); f REF= p^;",
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to the instance a REF_TO points at",
    ],
    [
      "its address",
      "p : REF_TO IQ; pp : POINTER TO IQ;",
      "p := REF(a); pp := ADR(p^);",
      "POINTER TO IQ points at a variable of INTERFACE IQ, not at the instance a REF_TO points at",
    ],
    [
      "REF of a block for two levels",
      "p : REF_TO REF_TO IQ;",
      "p := REF(a);",
      "Cannot assign REF of a FA to REF_TO REF_TO IQ",
    ],
    [
      "REF of a reference",
      "p : REF_TO IQ;",
      "p := REF(f);",
      "Cannot assign REF of an IQ to REF_TO IQ",
    ],
  ])("refused: %s", (_name, vars, body, message) => {
    const { errors } = compile(TYPES + ALIASED + main(vars, body), {
      features: FEATURES,
    });
    expect(errors.map((e) => e.message)).toEqual([message]);
  });

  it.each([
    ["x := ADR(a);"],
    ["pf := ADR(a); x := pf;"],
    ["p := SEL(TRUE, ADR(q), ADR(a));"],
    ["p := ADR(a) + 8;"],
    ["p := __NEW(FA);"],
    ["x := s;"],
  ])("a block's address into a pointer to the INTERFACE: %s", (body) => {
    const { errors } = compile(
      `${TYPES}TYPE PQ : POINTER TO IQ; PF : POINTER TO FA; END_TYPE ${main("p : POINTER TO IQ; x : PQ; pf : POINTER TO FA; s : PF;", body)}`,
      { features: FEATURES },
    );
    expect(errors.map((e) => e.message)).toEqual([
      "POINTER TO IQ points at a variable of INTERFACE IQ, not at a FA: store the block in such a variable and take its ADR",
    ]);
  });

  it("THIS into a pointer to the INTERFACE", () => {
    const { errors } = compile(
      `${TYPES}FUNCTION_BLOCK FT EXTENDS FA METHOD PUBLIC M : INT VAR p : POINTER TO IQ; END_VAR p := THIS; END_METHOD END_FUNCTION_BLOCK ${main("t : FT;", "r[0] := t.M();")}`,
      { features: FEATURES },
    );
    expect(errors.map((e) => e.message)).toEqual([
      "POINTER TO IQ points at a variable of INTERFACE IQ, not at a FT: store the block in such a variable and take its ADR",
    ]);
  });

  it("a result of an alias of several levels takes REF=", () => {
    const { errors } = compile(
      "TYPE RP : REFERENCE TO POINTER TO INT; END_TYPE FUNCTION FRP : RP VAR_IN_OUT x : POINTER TO INT; END_VAR FRP REF= x; END_FUNCTION PROGRAM Main VAR pi : POINTER TO INT; y : RP; END_VAR y REF= pi; y REF= FRP(pi); END_PROGRAM",
      { features: FEATURES },
    );
    expect(errors).toEqual([]);
  });

  it.skipIf(!hasGpp)("through a TYPE alias, a library and calls", () => {
    const library = compileStlib(
      [
        {
          source: `${TYPES}FUNCTION LF : INT VAR_INPUT f : RQ; END_VAR LF := f.MI(); END_FUNCTION FUNCTION LR : RQ VAR_INPUT f : RQ; END_VAR LR REF= f; END_FUNCTION\n`,
          fileName: "lib.st",
        },
      ],
      { name: "LI", version: "1.0.0", namespace: "LI", features: FEATURES },
    );
    expect(library.errors).toEqual([]);
    const source = (body: string): string =>
      ALIASED +
      main(
        "y : RQ; h : HY; x : SY; p : REF_TO IQ; pp : REF_TO REF_TO IQ;",
        body,
      );
    expect(
      run(
        "aliases",
        source(
          "q := a; y REF= q; r[0] := y.PV; y.PV := 7; r[1] := a.k; x.g REF= q; r[2] := x.g.PV; h(g := q); q := b; r[3] := h.R().MI(); r[4] := h.R().PV; r[5] := LF(q) + LF(y); r[6] := LR(q).MI(); p := REF(a); pp := REF(p); pp^ := REF(b); r[7] := p^.MI(); r[8] := FY(q);",
        ),
        9,
        FEATURES,
        [library.archive],
      ),
    ).toBe("3 7 7 5 5 10 5 5 5");
    const { errors } = compile(source("r[0] := LF(b);"), {
      features: FEATURES,
      libraries: [library.archive],
    });
    expect(errors.map((e) => e.message)).toEqual([
      "REFERENCE TO IQ refers to a variable of INTERFACE IQ, not to a FA: store the block in such a variable first",
    ]);
  });

  it("a REF_TO takes only an instance that implements the INTERFACE", () => {
    for (const features of [FEATURES, []]) {
      const { errors } = compile(
        "INTERFACE IQ END_INTERFACE FUNCTION_BLOCK FZ END_FUNCTION_BLOCK PROGRAM Main VAR z : FZ; p : REF_TO IQ; END_VAR p := REF(z); END_PROGRAM",
        { features },
      );
      expect(errors.map((e) => e.message)).toEqual([
        "Cannot assign FZ to IQ: FZ does not implement IQ",
      ]);
    }
  });

  it("a UNION member given to a REFERENCE TO input is refused", () => {
    const { errors } = compile(
      "TYPE UB : UNION w : WORD; b : ARRAY[0..1] OF BYTE; END_UNION END_TYPE FUNCTION FR : INT VAR_INPUT x : REFERENCE TO BYTE; END_VAR x := 7; END_FUNCTION PROGRAM Main VAR u : UB; i : INT; END_VAR i := FR(u.b[1]); END_PROGRAM",
      { features: FEATURES },
    );
    expect(errors.map((e) => e.message)).toEqual([
      "REFERENCE TO input 'x': a reference to a UNION member is not supported yet",
    ]);
  });

  it.skipIf(!hasGpp)("names that are C macros", () => {
    const library = compileStlib(
      [
        {
          source:
            "FUNCTION LF : INT VAR_INPUT INT_MAX : INT; END_VAR VAR SEEK_SET : INT := 2; END_VAR LF := INT_MAX + SEEK_SET; END_FUNCTION\n",
          fileName: "lib.st",
        },
      ],
      { name: "LM", version: "1.0.0", namespace: "LM", features: FEATURES },
    );
    expect(library.errors).toEqual([]);
    const result = compile(
      `TYPE EBUSY : STRUCT M_PI : INT := 3; END_STRUCT EE : (SIGINT, SIGTERM := 5); END_TYPE
FUNCTION F : INT VAR_INPUT NAN : INT; END_VAR VAR HUGE : INT := 4; END_VAR F := NAN + HUGE; END_FUNCTION
${main("INT_MIN : INT; e : EBUSY; k : EE;", "INT_MIN := 6; r[0] := INT_MIN; r[1] := F(1); r[2] := e.M_PI; k := SIGTERM; r[3] := k; r[4] := LF(3);").replace(VARS, "")}`,
      {
        features: FEATURES,
        libraries: [library.archive],
        headerFileName: "generated.hpp",
      },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode).toContain("#undef INT_MIN\n");
    expect(
      compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "c_macros",
        mainCode:
          '#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < 5; i++) std::cout << (long long)p.R[i].get() << " "; }\n',
      }).trim(),
    ).toBe("6 5 3 5 5");
  });

  it.skipIf(!hasGpp)("inline C++ keeps the macros it names", () => {
    const library = compileStlib(
      [
        {
          source:
            "FUNCTION LX : DINT VAR x : DINT; END_VAR\n{external X = INT32_MAX; }\nLX := x; END_FUNCTION\n",
          fileName: "lib.st",
        },
      ],
      { name: "LX", version: "1.0.0", namespace: "LX", features: FEATURES },
    );
    expect(library.errors).toEqual([]);
    expect(
      run(
        "inline_macros",
        main(
          "x : DINT; NAN : INT;",
          "NAN := 4; {external X = INT16_MAX; }\nr[0] := x; r[1] := LX(); r[2] := NAN;",
        ).replace(VARS, ""),
        3,
        FEATURES,
        [library.archive],
      ),
    ).toBe("32767 2147483647 4");
  });

  it("undefines no macro a program does not name", () => {
    const { headerCode } = compile(
      main("s : STRING := 'INT_MAX';", "// NAN\nr[0] := 1;").replace(VARS, ""),
      {},
    );
    expect(headerCode).not.toMatch(/#undef (INT_MAX|NAN)/);
  });
});
