// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Calls and PROPERTY writes through pointers and references, CASE labels past
 * a computed selector's type, the negation of a UDINT and stores into
 * subranges, compiled and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const TWINCAT: Options = {
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const IEC3: Options = { dialect: "iec-3" };
const DEFAULT: [string, Options] = ["default", {}];
const TC: [string, Options] = ["TwinCAT", TWINCAT];
const IEC: [string, Options] = ["iec-3", IEC3];

/** A block with a METHOD, an input, an output and a PROPERTY. */
const BLOCK = `
FUNCTION_BLOCK FM
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR n : INT; END_VAR
METHOD PUBLIC M1 : INT
M1 := 2 + n;
END_METHOD
PROPERTY PI : INT
GET PI := n; END_GET
SET n := PI; END_SET
END_PROPERTY
n := i;
o := i + 1;
END_FUNCTION_BLOCK
TYPE SR : STRUCT rm : REFERENCE TO FM; am : ARRAY[1..2] OF REFERENCE TO FM; k : INT; END_STRUCT; END_TYPE
`;

describe.skipIf(!hasGpp)("calls, properties and subranges", () => {
  let tempDir = "";
  let pchPath = "";
  let count = 0;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-calls-props-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** The value of Main's `r` after one cycle. */
  function run(source: string, opts: Options): string {
    const result = compile(source, opts);
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `calls_props_${count++}`,
      mainCode: `#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout << +p.R.get(); }`,
    }).trim();
  }

  it("a PROPERTY is written through a pointer after THIS^ or SUPER^", () => {
    const out = run(
      `${BLOCK}
TYPE PFM : POINTER TO FM; END_TYPE
TYPE SI : STRUCT m : FM; END_STRUCT; END_TYPE
TYPE SM : STRUCT pm : POINTER TO FM; rm : REFERENCE TO FM; ps : POINTER TO SI; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB0
VAR m : FM; si : SI; pm : POINTER TO FM; pa : PFM; s : SM; sp : POINTER TO SM; po : POINTER TO POINTER TO FM; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FO EXTENDS FB0
VAR_OUTPUT q : LINT; END_VAR
METHOD PUBLIC MX
THIS^.pm^.PI := 9;
END_METHOD
pm := ADR(m); pa := pm; s.pm := pm; s.rm REF= m; s.ps := ADR(si); sp := ADR(s); po := ADR(pm);
THIS^.pa^.PI := 1; q := m.PI;
SUPER^.pm^.PI := 2; q := q * 10 + m.PI;
THIS^.sp^.pm^.PI := 3; q := q * 10 + m.PI;
THIS^.sp^.rm.PI := 4; q := q * 10 + m.PI;
THIS^.s.ps^.m.PI := 5; q := q * 10 + si.m.PI;
THIS^.po^^.PI := 6; q := q * 10 + m.PI;
SUPER^.s.rm.PI := 7; q := q * 10 + m.PI;
THIS^.s.pm^.PI := 8; q := q * 10 + m.PI;
MX(); q := q * 10 + THIS^.pm^.PI;
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FO; r : LINT; END_VAR f(); r := f.q; END_PROGRAM`,
      TWINCAT,
    );
    expect(out).toBe("123456789");
  });

  it("a PROPERTY is written through THIS.p^ of a REF_TO", () => {
    const out = run(
      `${BLOCK}
FUNCTION_BLOCK FO
VAR m : FM; pm : REF_TO FM; END_VAR
VAR_OUTPUT q : INT; END_VAR
pm := REF(m); THIS.pm^.PI := 3; q := m.PI;
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FO; r : INT; END_VAR f(); r := f.q; END_PROGRAM`,
      {},
    );
    expect(out).toBe("3");
  });

  it.each([DEFAULT, TC])(
    "a PROPERTY is written through a pointer of an alias type, %s set",
    (_, opts) => {
      const out = run(
        `${BLOCK}
TYPE PFM : POINTER TO FM; END_TYPE
TYPE SP : STRUCT p : PFM; END_STRUCT; END_TYPE
PROGRAM Main
VAR m : FM; p : PFM; s : SP; r : INT; END_VAR
p := ADR(m); s.p := p;
p^.PI := 5; r := m.PI;
s.p^.PI := 6; r := r * 10 + m.PI;
END_PROGRAM`,
        opts,
      );
      expect(out).toBe("56");
    },
  );

  it.each([DEFAULT, TC])(
    "a REFERENCE TO a block in an inherited STRUCT or ARRAY is called, %s set",
    (_, opts) => {
      const out = run(
        `${BLOCK}
FUNCTION_BLOCK FA
VAR s : SR; m : FM; a : ARRAY[1..2] OF REFERENCE TO FM; sa : ARRAY[1..2] OF SR; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FO EXTENDS FA
VAR_OUTPUT q : DINT; END_VAR
VAR t : INT; END_VAR
METHOD PUBLIC MM : INT
s.rm(i := 7); MM := s.rm.M1() + a[2].M1();
END_METHOD
s.rm REF= m; a[2] REF= m; sa[1].rm REF= m; s.am[2] REF= m;
q := s.rm.M1();
s.rm(i := 3); q := q * 10 + a[2].M1();
a[2](i := 4, o => t); q := q * 10 + sa[1].rm.M1(); q := q * 10 + t;
sa[1].rm(i := 1, o => t); q := q * 10 + s.am[2].M1(); q := q * 10 + t;
s.am[2](i := 5); q := q * 10 + s.rm.M1();
q := q * 100 + MM();
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FO; r : DINT; END_VAR f(); r := f.q; END_PROGRAM`,
        opts,
      );
      expect(out).toBe("256532718");
    },
  );

  it.each([DEFAULT, TC])(
    "a REFERENCE TO a block in a POU's own result is called, %s set",
    (_, opts) => {
      const out = run(
        `${BLOCK}
TYPE AR : ARRAY[1..2] OF REFERENCE TO FM; END_TYPE
VAR_GLOBAL gm : FM; END_VAR
FUNCTION F : SR
VAR_EXTERNAL gm : FM; END_VAR
F.rm REF= gm; F.rm(i := 1); F.k := F.rm.M1();
END_FUNCTION
FUNCTION G : AR
VAR_EXTERNAL gm : FM; END_VAR
G[2] REF= gm; G[2](i := 2); gm(i := G[2].M1());
END_FUNCTION
FUNCTION_BLOCK B
VAR_EXTERNAL gm : FM; END_VAR
METHOD PUBLIC W : SR
W.am[2] REF= gm; W.am[2](i := 3); W.k := W.am[2].M1();
END_METHOD
PROPERTY P : SR
GET P.rm REF= gm; P.rm(i := 4); P.k := P.rm.M1(); END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR t : SR; ar : AR; b1 : B; r : INT; END_VAR
t := F(); r := t.k;
ar := G(); r := r * 10 + ar[2].M1();
t := b1.W(); r := r * 10 + t.k;
t := b1.P; r := r * 10 + t.k;
END_PROGRAM`,
        opts,
      );
      expect(out).toBe("3656");
    },
  );

  it("a member an inherited variable has wins over a global of its name", () => {
    const out = run(
      `${BLOCK}
TYPE SV : STRUCT rm : FM; END_STRUCT; END_TYPE
VAR_GLOBAL gs : SR; END_VAR
FUNCTION_BLOCK FA VAR gs : SV; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK FO EXTENDS FA
VAR_OUTPUT q : INT; END_VAR
gs.rm(i := 2); q := gs.rm.M1();
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FO; r : INT; END_VAR f(); r := f.q; END_PROGRAM`,
      {},
    );
    expect(out).toBe("4");
  });

  it("the arguments of a block in an element's member are checked as those of a member", () => {
    const call = (target: string, args: string): string[] =>
      compile(
        `${BLOCK}
TYPE SV : STRUCT m : FM; rm : REFERENCE TO FM; n : REFERENCE TO INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR s : SV; a : ARRAY[1..2] OF SV; r : INT; END_VAR
${target}(${args});
END_PROGRAM`,
        {},
      ).errors.map((e) => e.message);
    for (const args of ["i := 'a'", "x := 1", "i => r", "1, 2", "h := 1"]) {
      const member = call("s.m", args);
      expect(member).not.toEqual([]);
      expect(call("a[1].m", args)).toEqual(member);
      expect(call("a[1].rm", args)).toEqual(member);
    }
    expect(call("a[1].rm", "i := 1, o => r")).toEqual([]);
    expect(call("a[1].n", "i := 1")).toEqual([
      "'a[...].n' is a member that is not a function block instance, not a method",
    ]);
    expect(call("r := a[1].rm", "i := 1")).toEqual([
      "'rm' is a FUNCTION_BLOCK instance: its call has no value",
    ]);
  });

  it.each([DEFAULT, TC, IEC])(
    "a CASE label past a computed selector's operands is taken, %s set",
    (_, opts) => {
      const source = `TYPE A1 : INT; END_TYPE
PROGRAM Main
VAR i : INT := 20000; a : A1 := 20000; si : SINT := 100; r : DINT; END_VAR
CASE i * 2 OF 40000: r := 1; ELSE r := 2; END_CASE;
CASE si + si OF 1, 200: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
CASE (a * 2) OF 16#9C40: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
CASE ADD(i, i) OF 40000: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
CASE MAX(i * 2, 0) OF 40000: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
CASE i * 2 OF 0..9, DINT#40000: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
CASE i * 2 OF -25536: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
END_PROGRAM`;
      expect(run(source, opts)).toBe("1111112");
      expect(compile(source, opts).warnings).toEqual([]);
    },
  );

  it.each([DEFAULT, TC, IEC])(
    "a CASE label no value of the selector equals warns, %s set",
    (_, opts) => {
      const source = `PROGRAM Main
VAR i : INT := 20000; r : INT; END_VAR
CASE i OF 40000: r := 1; ELSE r := 2; END_CASE;
CASE MAX(i, 3) OF 40000: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
CASE i * 2 OF 5000000000: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
CASE ADD(i, i) OF 5000000000: r := r * 10 + 1; ELSE r := r * 10 + 2; END_CASE;
END_PROGRAM`;
      expect(run(source, opts)).toBe("2222");
      const warnings = compile(source, opts).warnings.map(
        (w) => `${w.line} ${w.message}`,
      );
      const never = (line: number, label: string, type: string): string =>
        `${line} CASE label ${label} is outside ${type}, the type of the selector: it never matches`;
      expect(warnings.sort()).toEqual([
        never(3, "40000", "INT"),
        never(4, "40000", "INT"),
        never(5, "5000000000", "DINT"),
        never(6, "5000000000", "DINT"),
      ]);
    },
  );

  /** Expressions of a UDINT `ud` = 3 and a DINT `d` = 5, each with `-ud` and with `-1 * ud`. */
  const NEGATED = [
    "NEG",
    "NEG + d",
    "NEG * 2",
    "NEG / 2",
    "NEG - ud",
    "MAX(NEG, 0)",
    "SEL(TRUE, 0, NEG)",
    "ABS(NEG)",
    "BOOL_TO_LINT(NEG < 0)",
    "LREAL_TO_LINT(NEG)",
  ];

  it.each([DEFAULT, IEC])(
    "the sign before a UDINT gives its negative value, as -1 * does, %s set",
    (name, opts) => {
      const exprs = NEGATED.filter(
        (e) => name === "default" || !e.startsWith("LREAL"),
      );
      const values = (neg: string): string =>
        run(
          `PROGRAM Main
VAR x : LINT; ud : UDINT := 3; d : DINT := 5; r : LINT; END_VAR
${exprs.map((e) => `x := ${e.replace("NEG", neg)}; r := r * 7 + x;`).join("\n")}
END_PROGRAM`,
          opts,
        );
      const expected = [-3, 2, -6, -1, -6, 0, -3, 3, 1, -3]
        .slice(0, exprs.length)
        .reduce((r, x) => r * 7 + x, 0);
      expect(values("-ud")).toBe(String(expected));
      expect(values("-1 * ud")).toBe(String(expected));
    },
  );

  it("the sign before a UDINT is by value in constants, defaults and loops, and wraps in a UDINT", () => {
    const out = run(
      `TYPE T : STRUCT a : LINT := -KU; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT KU : UDINT := 5; KN : LINT := -KU; END_VAR
PROGRAM Main
VAR t : T; ud, u2 : UDINT := 3; i, k : DINT; r : LINT; dw : DWORD := 2; l : LINT; END_VAR
FOR i := 0 TO -ud BY -1 DO k := k + 1; END_FOR;
l := -dw; u2 := -ud;
r := t.a * 1000 + KN * 100 + l * 10 + k;
IF u2 <> 4294967293 THEN r := 0; END_IF;
END_PROGRAM`,
      {},
    );
    expect(out).toBe(String(-5000 - 500 - 20 + 4));
  });

  it("the TwinCAT set keeps the 32 bits of a sign and of a product", () => {
    const out = run(
      `PROGRAM Main
VAR a, b, r : LINT; ud : UDINT := 1; END_VAR
a := -ud; b := -1 * ud; r := a + b;
END_PROGRAM`,
      TWINCAT,
    );
    expect(out).toBe("4294967294");
  });

  /** Subranges, a block with PROPERTIEs and one with REFERENCE TO outputs. */
  const SUBRANGES = `
TYPE S1 : INT(-100..100); S2 : UINT(0..50); SL : LINT(0..50); A1 : S1; SB : DINT(0..100000); SM : DINT(0..50); END_TYPE
TYPE ST : STRUCT s : S1; END_STRUCT; END_TYPE
VAR_GLOBAL gd : DINT := 8; gi : INT := 9; gw : WORD := 7; gs : S1 := 6; gr : REAL := 5.0; END_VAR
FUNCTION_BLOCK C
VAR_EXTERNAL gd : DINT; gi : INT; gw : WORD; gs : S1; gr : REAL; END_VAR
VAR_OUTPUT o : REFERENCE TO DINT; oi : REFERENCE TO INT; ow : REFERENCE TO WORD; os : REFERENCE TO S1; orr : REFERENCE TO REAL; d : DINT; END_VAR
o REF= gd; oi REF= gi; ow REF= gw; os REF= gs; orr REF= gr;
END_FUNCTION_BLOCK
FUNCTION_BLOCK B
VAR v : S1; v2 : S2; vl : SL; w : INT; END_VAR
PROPERTY P : S1 GET P := v; END_GET SET v := P; END_SET END_PROPERTY
PROPERTY P2 : S2 GET P2 := v2; END_GET SET v2 := P2; END_SET END_PROPERTY
PROPERTY PL : SL GET PL := vl; END_GET SET vl := PL; END_SET END_PROPERTY
PROPERTY PA : A1 GET PA := v; END_GET SET v := PA; END_SET END_PROPERTY
PROPERTY PI : INT GET PI := w; END_GET SET w := PI; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION F : INT VAR_INPUT x : INT; END_VAR F := x; END_FUNCTION
`;

  it.each([DEFAULT, TC])(
    "a REFERENCE TO output is captured into a PROPERTY of a subrange, %s set",
    (_, opts) => {
      const main = (statements: string): string => `${SUBRANGES}
PROGRAM Main
VAR c1 : C; b1 : B; s : S1; ab : ARRAY[0..1] OF B; r : LINT; END_VAR
${statements}
END_PROGRAM`;
      const captures: Array<[string, string]> = [
        ["o", "b1.P"],
        ["oi", "b1.P"],
        ["os", "b1.P"],
        ["o", "b1.P2"],
        ["o", "b1.PL"],
        ["o", "b1.PA"],
        ["o", "s"],
        ["o", "ab[1].P"],
        ["ow", "b1.P2"],
        ["orr", "b1.P"],
      ];
      const out = run(
        main(
          captures
            .map(([o, into]) => `c1(${o} => ${into}); r := r * 10 + ${into};`)
            .join("\n"),
        ),
        opts,
      );
      expect(out).toBe("8968888875");
      const fault = run.bind(null, main("gd := 800; c1(o => b1.P);"), opts);
      expect(fault).toThrow(/Value 800 outside -100\.\.100 stored in/);
    },
  );

  const DECLARED = `VAR c1 : C; b1 : B; ab : ARRAY[0..1] OF B; i, r : INT; s : S1; a : A1; t : ST; e : ARRAY[0..1] OF S1; u2 : S2; sb : SB; sm : SM; d : DINT; u : UINT; si : SINT; END_VAR`;
  const messages = (statement: string, opts: Options): string[] => {
    const result = compile(
      `${SUBRANGES}
PROGRAM Main
${DECLARED}
${statement}
END_PROGRAM`,
      opts,
    );
    return [...result.errors, ...result.warnings].map((m) => m.message);
  };

  it.each([DEFAULT, TC])(
    "a wider integer stored in a subrange warns as one stored in its base, %s set",
    (_, opts) => {
      const warning = messages("i := d;", opts);
      expect(warning).toEqual([
        "Implicit narrowing conversion from DINT to INT",
      ]);
      for (const store of [
        "s := d;",
        "a := d;",
        "t.s := d;",
        "e[1] := d;",
        "s := d + 1;",
        "b1.P := d;",
        "ab[1].P := d;",
        "b1.PA := d;",
        "c1(d => s);",
        "c1(d => b1.P);",
      ]) {
        expect([store, messages(store, opts)]).toEqual([store, warning]);
      }
      expect(messages("s := u;", opts)).toEqual([
        "Implicit narrowing conversion from UINT to INT",
      ]);
      expect(messages("s := d;", { ...opts, strict: true })).toEqual(
        messages("i := d;", { ...opts, strict: true }),
      );
    },
  );

  it.each([DEFAULT, TC])(
    "a subrange past the target's values warns, one inside does not, %s set",
    (_, opts) => {
      for (const store of [
        "i := sb;",
        "s := sb;",
        "b1.PI := sb;",
        "i := F(sb);",
      ]) {
        expect([store, messages(store, opts)]).toEqual([
          store,
          ["Implicit narrowing conversion from DINT to INT"],
        ]);
      }
      for (const store of [
        "i := sm;",
        "s := sm;",
        "i := F(sm);",
        "d := sb;",
        "s := i;",
        "s := si;",
        "s := 5;",
        "s := s + 1;",
        "u2 := u2 + 1;",
        "s := DINT_TO_INT(d);",
      ]) {
        expect([store, messages(store, opts)]).toEqual([store, []]);
      }
    },
  );
});
