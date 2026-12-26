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
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;

const TWINCAT: Options = {
  dialectIO: nodeDialectIO,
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

describe.skipIf(!hasGpp)("THIS stored as a POINTER TO the block", () => {
  const block = `FUNCTION_BLOCK F
VAR_OUTPUT x : INT := 4; END_VAR
VAR Me : POINTER TO F; END_VAR
PROPERTY P : INT GET Me := THIS; P := Me^.x; END_GET END_PROPERTY
PROPERTY Q : POINTER TO F GET Q := THIS; END_GET END_PROPERTY
PROPERTY S : INT GET Me := SEL(TRUE, Me, THIS); S := Me^.x; END_GET END_PROPERTY
METHOD PUBLIC M : INT Me := SEL(TRUE, Me, THIS); M := Me^.x; END_METHOD
%
END_FUNCTION_BLOCK
`;

  it("in a getter, as a PROPERTY's result and in a selection", () => {
    const source =
      block.replace("%", "") +
      main(
        "r1, r2, r3, r4 : INT; f1 : F; p1 : POINTER TO F;",
        "r1 := f1.P; p1 := f1.Q; r2 := p1^.x; r3 := f1.S; r4 := f1.M();",
      );
    for (const set of [{}, TWINCAT]) {
      expect(run(source, 4, set)).toBe("4 4 4 4");
    }
  });

  it("through THIS^", () => {
    const source =
      block.replace(
        "%",
        "PROPERTY T : INT GET T := Me^.x; END_GET SET THIS^.Me := THIS; END_SET END_PROPERTY",
      ) + main("r1 : INT; f1 : F;", "f1.T := 0; r1 := f1.T;");
    expect(run(source, 1, TWINCAT)).toBe("4");
  });
});

const VIEWS = `TYPE AA : ARRAY[1..3] OF INT;
S : STRUCT b : ARRAY[1..3] OF INT := [1, 2, 4]; m : ARRAY[0..1, 0..1] OF INT := [1, 2, 3, 4]; r : ARRAY[0..1] OF REAL; n : INT; END_STRUCT;
END_TYPE
FUNCTION FS : S END_FUNCTION
FUNCTION SumA : INT
VAR_INPUT a : ARRAY[*] OF INT; k : INT := 0; END_VAR
VAR i : DINT; END_VAR
SumA := k;
FOR i := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO SumA := SumA + a[i]; END_FOR;
END_FUNCTION
FUNCTION Sum2 : INT VAR_INPUT a : ARRAY[*, *] OF INT; END_VAR Sum2 := a[1, 1] + a[0, 0]; END_FUNCTION
FUNCTION_BLOCK F
VAR v : AA := [1, 2, 3]; s1 : S; END_VAR
PROPERTY P : AA GET P := v; END_GET END_PROPERTY
PROPERTY Q : S GET Q := s1; END_GET END_PROPERTY
METHOD PUBLIC G : S G := s1; END_METHOD
METHOD PUBLIC Own : INT Own := SumA(P) + SumA(Q.b); END_METHOD
METHOD PUBLIC Take : INT VAR_INPUT a : ARRAY[*] OF INT; END_VAR Take := a[2]; END_METHOD
END_FUNCTION_BLOCK
`;

describe("a VAR_INPUT ARRAY[*] given a temporary ARRAY", () => {
  it.skipIf(!hasGpp)("views a PROPERTY's value and a member of one", () => {
    const source =
      VIEWS +
      main(
        "r1, r2, r3, r4, r5 : INT; f1 : F; fa : ARRAY[0..1] OF F;",
        "r1 := SumA(k := 5, a := f1.P); r2 := SumA(f1.Q.b); r3 := Sum2(f1.Q.m); r4 := f1.Own(); r5 := f1.Take(fa[1].P);",
      );
    for (const set of [{}, TWINCAT]) {
      expect(run(source, 5, set)).toBe("11 7 5 13 2");
    }
  });

  it.skipIf(!hasGpp)("views a member of a call result", () => {
    expect(
      run(
        VIEWS +
          main(
            "r1, r2, r3, r4 : INT; f1 : F;",
            "r1 := SumA(FS().b); r2 := Sum2(FS().m); r3 := SumA(f1.G().b); r4 := SumA(f1.P, SumA(FS().b));",
          ),
        4,
        TWINCAT,
      ),
    ).toBe("7 5 7 13");
  });

  it.each([
    ["SumA(f1.Q.r)", "a PROPERTY's value"],
    ["SumA(f1.Q.m)", "a PROPERTY's value"],
    ["SumA(f1.Q.n)", "a PROPERTY's value"],
    ["SumA(FS().r)", "a call result"],
    ["SumA(FS().n)", "a call result"],
  ])("refuses %s, of another shape", (call, what) => {
    expect(
      errorsOf(VIEWS + main("r1 : INT; f1 : F;", `r1 := ${call};`), TWINCAT),
    ).toEqual([
      `'a' is a VAR_INPUT ARRAY[*], a view of the caller's array: it cannot take ${what}; store it in an array variable first`,
    ]);
  });
});

const BASE_AND_DERIVED = `FUNCTION_BLOCK B VAR_OUTPUT x : INT := 3; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B END_FUNCTION_BLOCK
`;

describe("a pointer to a derived block given to a VAR_IN_OUT pointer to its base", () => {
  it.each([
    ["POINTER TO", "ADR"],
    ["REF_TO", "REF"],
  ])("is refused for %s", (level, take) => {
    const message = (name: string): string =>
      `VAR_IN_OUT '${name}' of type ${level} B cannot be bound to 'pc', a ${level} C: pass a ${level} B variable, set with ${take}(...)`;
    const source = `${BASE_AND_DERIVED}FUNCTION G : INT VAR_IN_OUT p : ${level} B; END_VAR END_FUNCTION
FUNCTION_BLOCK H VAR_IN_OUT p : ${level} B; END_VAR
METHOD PUBLIC M VAR_IN_OUT q : ${level} B; END_VAR END_METHOD
END_FUNCTION_BLOCK
${main(`pc : ${level} C; pb : ${level} B; h1 : H;`, "G(pc); h1(p := pc); h1.M(pc); G(pb);")}`;
    expect(errorsOf(source)).toEqual([
      message("p"),
      message("p"),
      message("q"),
    ]);
  });

  it("is refused for aliases", () => {
    for (const level of ["POINTER TO", "REF_TO"]) {
      const source = `${BASE_AND_DERIVED}TYPE PB : ${level} B; PC : ${level} C; END_TYPE
FUNCTION G : INT VAR_IN_OUT p : PB; END_VAR END_FUNCTION
${main("a : ARRAY[0..1] OF PC;", "G(a[0]);")}`;
      expect(errorsOf(source)).toEqual([
        "VAR_IN_OUT 'p' of type PB cannot be bound to a variable of type PC",
      ]);
    }
  });

  it.skipIf(!hasGpp)("is accepted for a VAR_INPUT", () => {
    expect(
      run(
        `${BASE_AND_DERIVED}FUNCTION G : INT VAR_INPUT p : POINTER TO B; q : REF_TO B; END_VAR G := p^.x + q^.x; END_FUNCTION
${main("r1 : INT; c1 : C; pc : POINTER TO C; rc : REF_TO C;", "pc := ADR(c1); rc := REF(c1); r1 := G(pc, rc);")}`,
        1,
      ),
    ).toBe("6");
  });
});

describe.skipIf(!hasGpp)(
  "a VAR_IN_OUT REFERENCE TO given a dereference",
  () => {
    it("refers to what the POINTER TO points to", () => {
      const source = `TYPE S : STRUCT p : POINTER TO INT; END_STRUCT; END_TYPE
FUNCTION G : INT VAR_IN_OUT p : REFERENCE TO INT; END_VAR G := p; p := p + 1; END_FUNCTION
FUNCTION_BLOCK H VAR_IN_OUT p : REFERENCE TO INT; END_VAR
METHOD PUBLIC M VAR_IN_OUT q : REFERENCE TO INT; END_VAR q := q + 1; END_METHOD
p := p + 1;
END_FUNCTION_BLOCK
${main(
  "r1, r2, r3, r4, r5 : INT; i : INT := 5; s1 : S; pi : POINTER TO INT; pa : POINTER TO ARRAY[0..1] OF INT; a : ARRAY[0..1] OF INT; h1 : H;",
  "pi := ADR(i); s1.p := pi; pa := ADR(a); r1 := G(p := pi^); r2 := G(s1.p^); h1(p := pi^); r3 := i; h1.M(pi^); r4 := i; G(pa^[1]); r5 := a[1];",
)}`;
      for (const set of [{}, TWINCAT]) {
        expect(run(source, 5, set)).toBe("5 6 8 9 1");
      }
    });

    it("refers to a variable or target of an alias, a subrange or an enumeration", () => {
      const source = `TYPE AR : REAL; SR : INT(0..9); AT1 : TIME; AB : BOOL; E : (e0, e1); T1 : STRING(20); END_TYPE
FUNCTION G : INT
VAR_IN_OUT a : REFERENCE TO AR; s : REFERENCE TO SR; t : REFERENCE TO AT1; b : REFERENCE TO AB; e : REFERENCE TO E; x : REFERENCE TO T1; END_VAR
a := a + 1.5; s := s + 1; t := t + T#1s; b := NOT b; e := E#e1; x := 'abc';
END_FUNCTION
${main(
  `r1 : REAL; r2, r6 : INT; r3, r4, r5 : BOOL; a : AR; s : SR; t : AT1; b : AB; e : E; x : T1;
pa : POINTER TO AR; ps : POINTER TO SR; pt : POINTER TO AT1; pb : POINTER TO AB; pe : POINTER TO E; px : POINTER TO T1;`,
  `pa := ADR(a); ps := ADR(s); pt := ADR(t); pb := ADR(b); pe := ADR(e); px := ADR(x);
G(pa^, ps^, pt^, pb^, pe^, px^); G(a, s, t, b, e, x);
r1 := a; r2 := s; r3 := t = T#2s; r4 := b; r5 := e = E#e1; r6 := LEN(x);`,
)}`;
      for (const set of [{}, TWINCAT]) {
        expect(run(source, 6, set)).toBe("3 2 1 0 1 3");
      }
    });
  },
);

describe("an enumeration beside a number", () => {
  const types =
    "TYPE E : (e0, e1, e2); AR : REAL; AT1 : TIME; AI : INT; END_TYPE\n";

  it.skipIf(!hasGpp)("compares with a selection of it and an integer", () => {
    const source =
      types +
      main(
        "r1, r2, r3, r4 : BOOL; b : BOOL; e : E := E#e1; d : DINT := 1; u : UINT := 1;",
        "r1 := SEL(b, e, d) = e; r2 := MUX(1, e, d) = e; r3 := LIMIT(d, e, d) <> e; r4 := e = SEL(b, e, u);",
      );
    expect(run(source, 4, TWINCAT)).toBe("1 1 0 1");
  });

  it.skipIf(!hasGpp)(
    "types a selection of several integers as the wider one",
    () => {
      const source = main(
        "r1, r2 : LINT; r3 : DINT; b : BOOL := TRUE; i : INT := 1; l : LINT := 5000000000; u : UINT := 40000;",
        "r1 := MAX(i, l) + 1; r2 := SEL(b, i, l) * 2; r3 := SEL(b, i, u) + 1;",
      );
      expect(run(source, 3)).toBe("5000000001 10000000000 40001");
      expect(
        warningsOf(
          main(
            "i : INT; d : DINT; b : BOOL;",
            "i := SEL(b, i, d); i := MAX(i, 9);",
          ),
        ),
      ).toEqual(["Implicit narrowing conversion from DINT to INT"]);
    },
  );

  it("is refused beside an alias of REAL or TIME", () => {
    const refusal = (l: string, r: string): string =>
      `Cannot compare ${l} with ${r}; an enumeration compares only with a value of its own enumeration`;
    const source =
      types +
      main("r1 : BOOL; e : E; a : AR; t : AT1;", "r1 := a = e; r1 := e < t;");
    for (const set of [{}, TWINCAT, IEC3]) {
      expect(errorsOf(source, set)).toEqual([
        refusal("AR", "E"),
        refusal("E", "AT1"),
      ]);
    }
    const integer = types + main("r1 : BOOL; e : E; a : AI;", "r1 := a = e;");
    expect(errorsOf(integer)).toEqual([]);
    expect(errorsOf(integer, IEC3)).toEqual([refusal("AI", "E")]);
  });
});

describe("mismatches refused before g++", () => {
  const INTERFACES = `INTERFACE I1 METHOD M : INT END_METHOD END_INTERFACE
INTERFACE I2 EXTENDS I1 END_INTERFACE
INTERFACE I3 EXTENDS I1 END_INTERFACE
INTERFACE I4 END_INTERFACE
FUNCTION_BLOCK F2 IMPLEMENTS I2 METHOD PUBLIC M : INT M := 2; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK F3 IMPLEMENTS I3 METHOD PUBLIC M : INT M := 3; END_METHOD END_FUNCTION_BLOCK
`;
  const SETS: Options[] = [{}, TWINCAT, IEC3];

  it("SEL and MUX of unrelated interfaces, or of an interface and a number", () => {
    const vars = "o, i : I1; j : I4; a : I2; c : I3; n : INT; b : BOOL;";
    for (const set of SETS) {
      expect(
        errorsOf(
          INTERFACES +
            main(
              vars,
              "o := SEL(b, i, j); o := MUX(n, i, j); o := SEL(b, a, c); o := SEL(b, i, n);",
            ),
          set,
        ),
      ).toEqual([
        "'SEL' mixes I1 and I4; a selection takes one type",
        "'MUX' mixes I1 and I4; a selection takes one type",
        "'SEL' mixes I2 and I3; a selection takes one type",
        "'SEL' mixes I1 and INT; a selection takes one type",
      ]);
      expect(
        errorsOf(INTERFACES + main(vars, "a := SEL(b, i, a);"), set),
      ).toEqual(["Cannot assign I1 to I2: I1 does not extend I2"]);
    }
  });

  it.skipIf(!hasGpp)("but not of interfaces beside their common base", () => {
    const source =
      INTERFACES +
      main(
        "r1, r2 : INT; r3 : BOOL; k : INT := 1; o, i : I1; a : I2; c : I3; f2a : F2; f3a : F3;",
        "a := f2a; c := f3a; i := f2a; o := MUX(k, a, c, i); r1 := o.M(); o := SEL(FALSE, a, i); r2 := o.M(); o := SEL(TRUE, i, NULL); r3 := o = NULL;",
      );
    for (const set of SETS) expect(run(source, 3, set)).toBe("3 2 1");
  });

  it("an ARRAY member of a call result where one value stands", () => {
    const vars = "r1 : INT; a : ARRAY[1..3] OF INT;";
    const errors = (body: string): string[] =>
      errorsOf(VIEWS + main(vars, body), TWINCAT);
    expect(errors("r1 := FS().b;")).toEqual([
      "Cannot assign an array to a single value",
    ]);
    expect(errors("a := FS().n;")).toEqual([
      "Cannot assign a single value to an array",
    ]);
    expect(errors("r1 := FS().b + 1;")).toEqual([
      "'FS().B' is an ARRAY, which + cannot take; apply it to its elements",
    ]);
    expect(errors("r1 := ABS(FS().b);")).toHaveLength(1);
    expect(errors("a := FS().b; r1 := FS().b[2];")).toEqual([]);
  });

  it("an ARRAY result as an operand", () => {
    const source = `TYPE AA : ARRAY[1..3] OF INT; END_TYPE
FUNCTION FA : AA END_FUNCTION
${main("r1 : INT;", "r1 := FA() + 1; r1 := -FA();")}`;
    for (const set of SETS) {
      expect(errorsOf(source, set)).toEqual([
        "'FA()' is an ARRAY, which + cannot take; apply it to its elements",
        "'FA()' is an ARRAY, which - cannot take; apply it to its elements",
      ]);
    }
  });

  it("a number calculated with NULL for an interface or a REF_TO", () => {
    const errors = (body: string): string[] =>
      errorsOf(
        `${INTERFACES}FUNCTION G : INT VAR_INPUT i : I1; END_VAR END_FUNCTION
${main("o : I1; n : INT; b : BOOL; r : REF_TO INT;", body)}`,
        TWINCAT,
      );
    expect(errors("o := NULL + 1; o := NULL + n; G(NULL + 1);")).toEqual([
      "Cannot assign ULINT to I1",
      "Cannot assign ULINT to I1",
      "Cannot assign ULINT to I1",
    ]);
    expect(errors("b := o = NULL + 1;")).toEqual([
      "Cannot compare I1 with ULINT",
    ]);
    expect(errors("r := NULL + 1; r := 1 + NULL;")).toEqual([
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ]);
    expect(errors("o := NULL; r := NULL;")).toEqual([]);
  });

  it("an enumeration given to a string function", () => {
    const refusal = (param: string, name: string): string =>
      `Argument '${param}' of '${name}' expects ANY_STRING, got E; an enumeration is no string: convert it with TO_STRING`;
    const source = `TYPE E : (e0, e1); END_TYPE
${main(
  "n : INT; s : STRING; e : E;",
  "n := LEN(e); s := LEFT(e, 1); s := CONCAT(s, e); n := FIND(s, e); n := LEN(TO_STRING(e));",
)}`;
    const own = (param: string, name: string): string =>
      `Argument '${param}' of '${name}' expects STRING, got E`;
    expect(errorsOf(source, TWINCAT)).toEqual([
      own("STR", "LEN"),
      own("STR", "LEFT"),
      own("STR2", "CONCAT"),
      own("STR2", "FIND"),
    ]);
    for (const set of [{}, IEC3]) {
      expect(errorsOf(source, set)).toEqual([
        refusal("IN", "LEN"),
        refusal("IN", "LEFT"),
        refusal("IN2", "CONCAT"),
        refusal("IN2", "FIND"),
      ]);
    }
  });
});

describe.skipIf(!hasGpp)("dates and times of a WSTRING", () => {
  it("convert from a variable, an alias, an element and a result", () => {
    const source = `TYPE WS : WSTRING(30); END_TYPE
FUNCTION F : WSTRING F := "T#1s"; END_FUNCTION
${main(
  `r1, r2, r3, r4, r5 : BOOL; w : WS := "T#1s"; d : WSTRING := "D#2020-01-02"; t : ARRAY[0..1] OF WSTRING := ["LTIME#2s"];`,
  "r1 := TO_TIME(w) = T#1s; r2 := TO_DATE(d) = D#2020-01-02; r3 := TO_LTIME(t[0]) = LTIME#2s; r4 := WSTRING_TO_TIME(F()) = T#1s; r5 := WSTRING_TO_DATE(d) = D#2020-01-02;",
)}`;
    for (const set of [{}, TWINCAT, IEC3]) {
      expect(run(source, 5, set)).toBe("1 1 1 1 1");
    }
  });
});

describe.skipIf(!hasGpp)("arithmetic of a selection of unsigned types", () => {
  const vars =
    "r1, r2, r3, r4 : LINT; us : USINT := 5; u : UINT := 100; u3 : UINT := 300; big : UINT := 60000; b : BOOL := TRUE;";
  const body =
    "r1 := SEL(b, us, u) - u3; r2 := MAX(us, u) - u3; r3 := LIMIT(us, u, big) - u3; r4 := MAX(us, big) * MAX(us, big);";

  it("is computed by value, a product past DINT included", () => {
    expect(run(main(vars, body), 4)).toBe("-200 -200 -200 3600000000");
  });

  it("is computed as 32 bits unsigned in the TwinCAT set", () => {
    expect(run(main(vars, body), 4, TWINCAT)).toBe(
      "4294967096 4294967096 4294967096 3600000000",
    );
  });
});

describe("an ARRAY member of a call result without call_result_access", () => {
  it("is refused once as an operand", () => {
    const source = `TYPE H : STRUCT v : ARRAY[0..2] OF INT; END_STRUCT; END_TYPE
FUNCTION F : H F.v[0] := 1; END_FUNCTION
${main("i : INT;", "i := F().v + 1; i := -F().v;")}`;
    const refusal =
      "Member access on a call result needs the feature call_result_access; assign the result to a variable first";
    expect(errorsOf(source)).toEqual([refusal, refusal]);
    expect(errorsOf(source, IEC3)).toEqual([refusal, refusal]);
  });
});
