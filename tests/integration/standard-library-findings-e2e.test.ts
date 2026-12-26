// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Calls of the TwinCAT dialect's own libraries (argument messages, qualified
 * names, MEMCPY of pointers to arrays), a shift of an untyped constant, a longer
 * string given to a VAR_IN_OUT, and feature assignment_expressions.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, type CompileOptions } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;

const messages = (
  source: string,
  options: Options = TWINCAT_PROFILE,
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, { headerFileName: "generated.hpp", ...options });
  return {
    errors: r.errors.map((e) => e.message),
    warnings: r.warnings.map((w) => w.message),
  };
};

const program = (vars: string, body: string, before = ""): string =>
  `${before}\nPROGRAM MAIN\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

/** What `print` writes after one cycle of the PROGRAM MAIN of `source`. */
function run(source: string, print: string, options: Options = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-findings-"));
  try {
    const r = compile(source, {
      headerFileName: "generated.hpp",
      ...TWINCAT_PROFILE,
      ...options,
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: createPCH(dir),
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  ${print}
}
`,
      testName: "findings",
    }).trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const library = (name: string, source: string): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    ...TWINCAT_PROFILE,
  });
  expect(r.errors).toEqual([]);
  return r.archive;
};

describe("a wrong argument of a library's function", () => {
  const VARS = "n : INT; w : WSTRING; txt : STRING; r : REAL;";
  it.each([
    ["n := LEN(n);", "Argument 'STR' of 'LEN' expects STRING, got INT"],
    ["n := LEN(w);", "Argument 'STR' of 'LEN' expects STRING, got WSTRING"],
    ["n := LEN(STR := n);", "Argument 'STR' of 'LEN' expects STRING, got INT"],
    ["n := FIND(txt, n);", "Argument 'STR2' of 'FIND' expects STRING, got INT"],
    [
      "n := FIND(STR2 := n, STR1 := txt);",
      "Argument 'STR2' of 'FIND' expects STRING, got INT",
    ],
    [
      "n := Tc2_Standard.LEN(n);",
      "Argument 'STR' of 'LEN' expects STRING, got INT",
    ],
  ])("%s", (body, message) => {
    expect(messages(program(VARS, body)).errors).toEqual([message]);
  });

  it("names the function of a user's library too", () => {
    const lib = library(
      "ulib",
      "FUNCTION F_U : INT\nVAR_INPUT txt : STRING; END_VAR\nF_U := 1;\nEND_FUNCTION\n",
    );
    expect(
      messages(program(VARS, "n := F_U(n);"), {
        ...TWINCAT_PROFILE,
        libraries: [lib],
      }).errors,
    ).toEqual(["Argument 'txt' of 'F_U' expects STRING, got INT"]);
  });
});

describe("a qualified call of the dialect's libraries", () => {
  it("shows the declared name, not the internal one", () => {
    const { errors } = messages(
      program("txt : STRING;", "txt := Tc2_Standard.CONCAT(txt, txt, txt);"),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(
      /^Too many arguments: .*CONCAT' has 2 parameters/,
    );
    expect(errors[0]).not.toContain("__");
  });

  const own = (): StlibArchive =>
    library(
      "MyLib",
      `FUNCTION MEMCPY : UDINT
VAR_INPUT destAddr : PVOID; srcAddr : PVOID; n : UDINT; END_VAR
MEMCPY := 77;
END_FUNCTION
`,
    );

  it("names Tc2_System.MEMCPY as written, beside a library's MEMCPY", () => {
    const { errors } = messages(
      program(
        "a, b : ARRAY[0..3] OF BYTE; m : UDINT;",
        "m := Tc2_System.MEMCPY(ADR(a), ADR(b));",
      ),
      { ...TWINCAT_PROFILE, libraries: [own()] },
    );
    expect(errors).toEqual([
      "'Tc2_System.MEMCPY' is missing required input: N",
    ]);
  });

  it.skipIf(!hasGpp)("calls the runtime's, and the library's bare", () => {
    expect(
      run(
        program(
          "a, c : ARRAY[0..3] OF BYTE; b : ARRAY[0..3] OF BYTE := [1,2,3,4]; m1, m2, m3 : UDINT;",
          `m1 := Tc2_System.MEMCPY(ADR(a), ADR(b), 2);
m2 := MEMCPY(ADR(c), ADR(b), 4);
m3 := Tc2_System.MEMCPY(destAddr := ADR(a) + 3, srcAddr := ADR(b) + 3, n := 1);`,
        ),
        `std::cout << p.M1 << " " << p.M2 << " " << p.M3; for (int i = 0; i < 4; i++) std::cout << " " << +p.A[i].get() << +p.C[i].get();`,
        { libraries: [own()] },
      ),
    ).toBe("2 77 1 10 20 00 40");
  });
});

describe("POINTER TO ARRAY as an address, SHL of a constant", () => {
  const SOURCE = `FUNCTION FU : UDINT
VAR_INPUT x : UDINT; END_VAR
FU := x;
END_FUNCTION
PROGRAM MAIN
VAR w : UINT := 31; w4 : UINT := 40; w3 : UINT := 3; u, u1, u2, u3, u4, u5 : UDINT; ul, ul1 : ULINT; lw : LWORD; d : DINT;
q, p1 : POINTER TO ARRAY[0..3] OF BYTE; ar : ARRAY[0..3] OF BYTE := [1,2,3,4]; br : ARRAY[0..3] OF BYTE; END_VAR
u := SHL(1, w); u1 := SHL(1, w) - 1; u2 := SHR(200, w3); u3 := ROL(1, w4); u4 := ROR(1, w3); u5 := FU(SHL(SHL(1, w3), w3));
ul := SHL(1, w4); ul1 := SHL(1, w4) - 1; lw := lw OR SHL(1, w); d := SHL(1, w3);
q := ADR(br); p1 := ADR(ar); MEMCPY(q, p1, 2); MEMSET(q + 3, 7, 1); MEMCPY(destAddr := q + 2, srcAddr := p1 + 2, n := 1);
END_PROGRAM
`;
  it.skipIf(!hasGpp)("run", () => {
    expect(
      run(
        SOURCE,
        `for (auto v : {(uint64_t)p.U, (uint64_t)p.U1, (uint64_t)p.U2, (uint64_t)p.U3, (uint64_t)p.U4, (uint64_t)p.U5, (uint64_t)p.UL, (uint64_t)p.UL1, (uint64_t)p.LW, (uint64_t)p.D}) std::cout << v << " "; for (int i = 0; i < 4; i++) std::cout << +p.BR[i].get();`,
      ),
    ).toBe(
      "2147483648 2147483647 25 256 536870912 64 1099511627776 1099511627775 2147483648 8 1237",
    );
  });

  it("still refuses an ARRAY itself, and a shift of an INT variable", () => {
    expect(
      messages(
        program(
          "a : ARRAY[0..3] OF BYTE; p1 : POINTER TO ARRAY[0..3] OF BYTE;",
          "MEMCPY(a, p1, 2);",
        ),
      ).errors,
    ).toHaveLength(1);
    expect(
      messages(program("i : INT; w : UINT; u : UDINT;", "u := SHL(i, w);"))
        .errors,
    ).toEqual(["Cannot assign INT to UDINT"]);
  });
});

describe("a longer STRING given to a VAR_IN_OUT", () => {
  const STRINGS = `TYPE ST_L : STRUCT s : STRING(200); n : INT; END_STRUCT; END_TYPE
TYPE U_L : UNION s : STRING(200); b : ARRAY[0..200] OF BYTE; END_UNION; END_TYPE
TYPE T80 : STRING(80); END_TYPE
VAR_GLOBAL gs : STRING(200); gst : ST_L; END_VAR
FUNCTION F_Read : INT
VAR_IN_OUT str : STRING; END_VAR
F_Read := LEN(str);
END_FUNCTION
FUNCTION F_Set : BOOL
VAR_IN_OUT str : STRING; END_VAR
str := 'short';
END_FUNCTION
FUNCTION F_One : BOOL
VAR_IN_OUT str : STRING; END_VAR
str[2] := 88;
END_FUNCTION
FUNCTION F_T : BOOL
VAR_IN_OUT str : T80; END_VAR
str[1] := 89;
END_FUNCTION
FUNCTION F_Two : BOOL
VAR_IN_OUT x : STRING; y : STRING; END_VAR
x[0] := 65; y[1] := 66;
END_FUNCTION
FUNCTION F_W : INT
VAR_IN_OUT str : WSTRING; END_VAR
F_W := WLEN(str); str[0] := 90;
END_FUNCTION
FUNCTION_BLOCK FB_I
VAR_IN_OUT str : STRING; END_VAR
VAR_OUTPUT n : INT; END_VAR
METHOD M : INT
VAR_IN_OUT str2 : STRING; END_VAR
str2[4] := 77; M := LEN(str2);
END_METHOD
n := LEN(str); str[3] := 90;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR long : STRING(200); w : WSTRING(200); st : ST_L; u : U_L; ar : ARRAY[0..1] OF STRING(200); fb : FB_I; ps : POINTER TO STRING(200); rs : REFERENCE TO STRING(200);
 a : ARRAY[0..20] OF INT; i : INT := 1; b : BOOL; c0, c1, c2, c3, c4, c5, c6, c7 : STRING(200); END_VAR
long := '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789';
w := "0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789";
st.s := long; u.s := long; ar[1] := long; gs := long; gst.s := long;
a[0] := F_Read(str := long); a[1] := LEN(long);
F_One(long); F_T(long); F_Two(long, long); a[2] := LEN(long); c0 := long;
fb(str := long); a[3] := fb.n; fb.M(str2 := long); a[4] := LEN(long); c1 := long;
F_One(st.s); fb(str := st.s); a[5] := LEN(st.s); c2 := st.s;
F_One(u.s); fb(str := u.s); a[6] := LEN(u.s); c3 := u.s;
F_One(ar[i]); fb(str := ar[i]); a[7] := LEN(ar[1]); c4 := ar[1];
F_One(gs); fb(str := gs); a[8] := LEN(gs); c5 := gs;
F_One(gst.s); fb(str := gst.s); a[9] := LEN(gst.s); c6 := gst.s;
a[10] := F_W(w); a[11] := WLEN(w);
ps := ADR(ar[0]); ps^ := ar[1]; F_One(ps^); fb(str := ps^); a[12] := LEN(ar[0]);
rs REF= ar[0]; F_Two(rs, rs); a[13] := LEN(ar[0]); c7 := ar[0];
F_Set(rs); a[14] := LEN(ar[0]); F_Set(gst.s); a[15] := LEN(gst.s); F_Set(u.s); a[16] := LEN(u.s); 
END_PROGRAM
`;
  const TAIL =
    "456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789";
  it.skipIf(!hasGpp)("stays whole, and the callee changes its start", () => {
    const out = run(
      STRINGS,
      `for (int i = 0; i < 17; i++) std::cout << (int)p.A[i] << " "; for (auto* c : {&p.C0, &p.C1, &p.C2, &p.C3, &p.C4, &p.C5, &p.C6, &p.C7}) std::cout << "\\n" << c->c_str();`,
    ).split("\n");
    expect(out[0]!.trim()).toBe(
      "80 100 100 80 100 100 100 100 100 100 80 100 100 100 5 5 5",
    );
    expect(out.slice(1).map((l) => l.trim())).toEqual([
      `ABX3${TAIL}`,
      `ABXZM${TAIL.slice(1)}`,
      ...Array.from({ length: 5 }, () => `01XZ${TAIL}`),
      `ABXZ${TAIL}`,
    ]);
  });

  const IN_OUT = (length: number): string =>
    `FUNCTION F : BOOL
VAR_IN_OUT txt : STRING(80); END_VAR
END_FUNCTION
${program(`v : STRING(${length});`, "F(v);")}`;

  it("warns that only the start is used", () => {
    expect(messages(IN_OUT(200)).warnings).toContain(
      "VAR_IN_OUT 'txt' of type STRING(80) is bound to a variable of type STRING(200); it uses the first 80 characters of the variable, and the rest stays as it is",
    );
  });

  it("is an error under iec-3", () => {
    expect(messages(IN_OUT(200), { dialect: "iec-3" }).errors).toHaveLength(1);
  });
});

describe("an assignment inside an expression", () => {
  const FORMS = `FUNCTION F : INT
VAR_INPUT v : INT; END_VAR
F := v * 2;
END_FUNCTION
TYPE S : STRUCT m : INT; n : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR k : INT; END_VAR
METHOD M : INT
VAR j : INT; END_VAR
IF (j := i) > 0 THEN M := j; END_IF
END_METHOD
PROPERTY P : INT
GET
P := (k := i) + 1;
END_GET
END_PROPERTY
o := (k := i) + 1;
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR r : ARRAY[0..40] OF INT; a, b, c, n : INT; d : DINT; x : BOOL; y : BOOL := TRUE; ar : ARRAY[0..9] OF INT; t : S; p1 : POINTER TO INT; fi : FB; str : STRING; tm : TON; END_VAR
b := 0; IF (a := b) = 0 THEN r[0] := 1; END_IF
b := 7; IF 7 = (a := b) THEN r[1] := a; END_IF
IF (x := y) THEN r[2] := 1; END_IF
c := (a := b) + 1; r[3] := c;
c := ABS((a := -3)); r[4] := c + a;
n := 0; WHILE (n := n + 1) < 5 DO IF n = 2 THEN CONTINUE; END_IF; r[5] := r[5] + n; END_WHILE; r[6] := n;
a := (b := (c := 4)); r[7] := a + b + c;
a := (b := c := 5); r[8] := a + b + c;
d := (a := 9); r[9] := DINT_TO_INT(d);
IF (str := 'ab') = 'ab' THEN r[10] := LEN(str); END_IF
IF (t.m := 6) > 5 AND t.m = 6 THEN r[11] := t.m; END_IF
CASE (a := 2) OF 1: r[12] := 1; 2: r[12] := 22; END_CASE
x := NOT (y := TRUE); x := NOT (NOT (y := FALSE)); r[13] := BOOL_TO_INT(x) + 10;
ar[(a := 3)] := 8; r[14] := ar[3];
p1 := ADR(r[15]); IF (p1^ := 15) = 15 THEN a := 0; END_IF
IF a = 1 THEN r[16] := 1; ELSIF (a := 5) = 6 THEN r[16] := 2; ELSIF (b := a + 1) = 6 THEN r[16] := 3; ELSE r[16] := 4; END_IF
IF a = 5 THEN r[17] := 1; ELSIF (a := 99) = 99 THEN r[17] := 2; END_IF; r[18] := a;
n := 0; REPEAT n := n + 1; UNTIL (a := n) >= 4 END_REPEAT; r[19] := a;
FOR n := (a := 2) TO 4 DO r[20] := r[20] + n; END_FOR
fi(i := (a := 11)); r[21] := fi.o + a; r[22] := fi.M(); r[23] := fi.P;
r[24] := F((a := 12)) + a; ar[2] := 1; IF (ar[a - 10] := 5) = 5 THEN r[25] := ar[2]; END_IF
IF (tm.PT := T#1S) > T#0S THEN r[26] := 26; END_IF
IF b = 6 AND (a := b) = 6 THEN r[27] := a; END_IF
END_PROGRAM
`;
  it.skipIf(!hasGpp)("stores once, before the value is used", () => {
    expect(
      run(
        FORMS,
        `for (int i = 0; i < 28; i++) std::cout << (int)p.R[i] << " ";`,
      ),
    ).toBe("1 7 1 8 0 8 5 12 15 9 2 6 22 10 8 15 3 1 5 4 9 23 11 12 36 5 26 6");
  });

  const VARS =
    "a, b, c : INT; x : BOOL; p1 : POINTER TO INT; s1 : STRING; fb : FB_G; st : ST; sa : ARRAY[0..1] OF ST; " +
    "r3 : RK; ra : ARRAY[0..1] OF RI; pp : ARRAY[0..1] OF PI; tn : TON; e : EE; w : WORD; sx : SX; in : BOOL;";
  const F = `FUNCTION F : INT
VAR_INPUT v : INT; END_VAR
F := v;
END_FUNCTION
TYPE ST : STRUCT r : REFERENCE TO INT; n : INT; END_STRUCT; END_TYPE
TYPE SX EXTENDS ST : STRUCT k : RK; END_STRUCT; END_TYPE
TYPE RI : REFERENCE TO INT; RJ : RI; RK : RJ; PI : POINTER TO INT; EE : (e1, e2); END_TYPE
VAR_GLOBAL gn : INT; END_VAR
FUNCTION_BLOCK FB_G
VAR_INPUT v : INT; END_VAR
PROPERTY G : INT
GET
v := v + 10; G := v;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK`;
  const refused = (why: string): string =>
    `An assignment inside an expression is not supported here, as ${why}; write it as a statement of its own`;
  const CHANGES = refused("it may change what the statement reads before it");
  const MAYBE = refused("it may not run, or run more than once");
  it.each([
    ["c := a + (a := b);", CHANGES],
    ["c := (a := 1) + (a := 2);", CHANGES],
    ["c := F(b) + (a := b);", CHANGES],
    ["c := a + (p1^ := 3);", CHANGES],
    ["c := a + (b := fb.G);", CHANGES],
    ["c := st.r + (a := 3);", CHANGES],
    ["c := fb.G + (a := 3);", CHANGES],
    ["c := r3 + (a := 3);", CHANGES],
    ["c := a + (r3 := 3);", CHANGES],
    ["c := sx.k + (a := 3);", CHANGES],
    ["c := ra[1] + (a := 3);", CHANGES],
    ["c := a + (ra[1] := 3);", CHANGES],
    ["c := pp[1][0] + (a := 3);", CHANGES],
    ["c := a + (pp[1][0] := 3);", CHANGES],
    ["IF x AND_THEN (a := b) = 0 THEN ; END_IF", MAYBE],
    ["c := SEL(x, (a := 1), 2);", MAYBE],
    ["FOR b := 1 TO (a := 3) DO ; END_FOR", MAYBE],
    ["REPEAT IF x THEN CONTINUE; END_IF; UNTIL (a := b) = 0 END_REPEAT", MAYBE],
    ["c := (a + b := 2);", refused("its target is not a variable")],
    ["c := (zz := 2);", "Undeclared variable 'zz'"],
    ["IF (a := s1) = 0 THEN ; END_IF", "Cannot assign STRING to INT"],
  ])("%s", (body, message) => {
    expect(messages(program(VARS, body, F)).errors).toEqual([message]);
  });

  it("takes what no store can change before it", () => {
    const body =
      "c := st.n + sa[1].n + (a := 3); c := b + (a := st.n); c := (a := fb.G) + b;";
    expect(messages(program(VARS, body, F)).errors).toEqual([]);
  });

  it.each([
    "IF a = 1 AND (e := EE.e2) = EE.e2 THEN ; END_IF",
    "IF a = 1 AND NOT (x := tn.Q) THEN ; END_IF",
    "IF NOT tn.Q AND (b := 3) = 3 THEN ; END_IF",
    "IF w.0 AND (a := 4) = 4 THEN ; END_IF",
    "IF a = 1 AND (w.0 := TRUE) THEN ; END_IF",
    "c := fb.v + (b := 3);",
    "c := sx.n + (b := 3);",
    "c := a + (b := gn);",
    "IF NOT (in := a = 0) THEN ; END_IF",
  ])("accepts %s", (body) => {
    expect(messages(program(VARS, body, F)).errors).toEqual([]);
  });

  it("needs the feature assignment_expressions", () => {
    const source = program("a, b : INT;", "IF (a := b) = 0 THEN ; END_IF");
    for (const dialect of ["iec-3", undefined]) {
      const r = compile(source, {
        headerFileName: "generated.hpp",
        ...(dialect !== undefined ? { dialect } : {}),
      });
      expect(r.errors.map((e) => e.suggestion)).toEqual([
        "accepted with the feature assignment_expressions",
      ]);
    }
    expect(
      messages(source, { features: ["+assignment_expressions"] }).errors,
    ).toEqual([]);
  });
});
