// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: addresses, members, function results and TYPE declarations, from the
 * sources and from libraries. Built with g++ and run where a value matters.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features;

type Set3 = "default" | "iec-3" | "twincat";
const options = (set: Set3): { dialect?: string; features?: string[] } =>
  set === "default"
    ? {}
    : set === "iec-3"
      ? { dialect: "iec-3" }
      : { dialect: "iec-3", features: TWINCAT };

const library = (
  name: string,
  source: string,
  set: Set3,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
    ...options(set),
  });
  expect(lib.errors).toEqual([]);
  return lib.archive;
};

const build = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): ReturnType<typeof compile> =>
  compile(source, {
    headerFileName: "generated.hpp",
    libraries,
    ...options(set),
  });

const errorsOf = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): string =>
  build(source, set, libraries)
    .errors.map((e) => e.message)
    .join("\n");

const warningsOf = (source: string, set: Set3 = "default"): string =>
  build(source, set)
    .warnings.map((w) => w.message)
    .join("\n");

let tempDir: string;
let pchPath: string;
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-addrmembers-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The value of Main's `r` after one scan, or the message of its fault. */
const run = (
  source: string,
  set: Set3 = "default",
  libraries: StlibArchive[] = [],
): string => {
  const result = build(source, set, libraries);
  expect(result.errors).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `addr_members_${count++}`,
    mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  try { strucpp::Program_MAIN p; p.run(); std::cout << (long long)p.R.get(); }
  catch (const std::exception& e) { std::cout << "fault: " << e.what(); }
  return 0;
}
`,
  });
};

/** A PROGRAM of the declarations and the body, after `before`. */
const program = (vars: string, body: string, before = ""): string =>
  `${before}
PROGRAM MAIN VAR ${vars} r : INT; END_VAR
${body}
END_PROGRAM`;

describe.skipIf(!hasGpp)("ADR of an alias's variable into a REF_TO", () => {
  it.each([
    ["INT", "7", "r := q^;", "7"],
    ["BOOL", "TRUE", "q^ := FALSE; IF NOT a THEN r := 3; END_IF;", "3"],
    ["TIME", "T#2s", "r := TIME_TO_INT(q^);", "2000"],
    ["LREAL", "2.0", "r := LREAL_TO_INT(q^);", "2"],
    ["STRING(10)", "'abc'", "r := LEN(q^);", "3"],
    ["WSTRING(10)", '"abc"', "r := LEN(q^);", "3"],
  ])("reaches a variable of TYPE AI : %s", (type, value, body, expected) => {
    const source = program(
      `a : AI := ${value}; q : REF_TO AI;`,
      `q := ADR(a); ${body}`,
      `TYPE AI : ${type}; END_TYPE`,
    );
    expect(run(source)).toBe(expected);
  });

  it("as an argument, a member, an element, a result and a global's initial value", () => {
    const source = `TYPE AI : INT; END_TYPE
TYPE S : STRUCT p : REF_TO AI; END_STRUCT END_TYPE
FUNCTION F : INT VAR_INPUT p : REF_TO AI; END_VAR F := p^; END_FUNCTION
FUNCTION G : REF_TO AI VAR_IN_OUT p : AI; END_VAR G := ADR(p); END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT p : REF_TO AI; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT VAR_INPUT p : REF_TO AI; END_VAR M := p^; END_METHOD
o := p^; END_FUNCTION_BLOCK
VAR_GLOBAL ga : AI := 1000; gq : REF_TO AI := ADR(ga); END_VAR
${program(
  "a : ARRAY[0..1] OF AI := [1, 2]; s1 : S; z : ARRAY[0..1] OF REF_TO AI; q : REF_TO INT; b1 : B;",
  `s1.p := ADR(a[0]); z[1] := ADR(a[1]); q := G(a[0]);
b1(p := ADR(a[1]));
r := s1.p^ + z[1]^ * 10 + q^ * 100 + gq^ + F(ADR(a[1])) + b1.M(p := ADR(a[0])) + b1.o;`,
)}`;
    expect(run(source)).toBe("1126");
  });

  it("in and from a library", () => {
    const lib = library(
      "AliasLib",
      `TYPE AI : INT; END_TYPE
FUNCTION_BLOCK B VAR a : AI := 3; q : REF_TO AI; END_VAR VAR_OUTPUT o : INT; END_VAR
q := ADR(a); o := q^; END_FUNCTION_BLOCK`,
      "default",
    );
    const source = program(
      "a : AI := 7; q : REF_TO AI; b1 : B;",
      "q := ADR(a); b1(); r := q^ + b1.o;",
    );
    expect(run(source, "default", [lib])).toBe("10");
  });
});

describe("a member of what a pointer or a FUNCTION's result holds", () => {
  const INT_ERROR = "A value of type 'INT' has no member 'zz'";
  it.each([
    ["a variable", program("p : POINTER TO INT;", "r := p^.zz;"), INT_ERROR],
    ["a store", program("p : POINTER TO INT;", "p^.zz := 1;"), INT_ERROR],
    [
      "an element",
      program("p : ARRAY[0..1] OF POINTER TO INT;", "r := p[0]^.zz;"),
      INT_ERROR,
    ],
    [
      "two levels",
      program("p : POINTER TO POINTER TO INT;", "r := p^^.zz;"),
      INT_ERROR,
    ],
    [
      "a member",
      program(
        "s1 : S;",
        "r := s1.p^.zz;",
        "TYPE S : STRUCT p : POINTER TO INT; END_STRUCT END_TYPE",
      ),
      INT_ERROR,
    ],
    [
      "an alias",
      program("p : PI;", "r := p^.zz;", "TYPE PI : POINTER TO INT; END_TYPE"),
      INT_ERROR,
    ],
    [
      "a STRING",
      program("p : POINTER TO STRING;", "r := p^.zz;"),
      "A value of type 'STRING' has no member 'zz'",
    ],
    [
      "a PROPERTY",
      program(
        "b1 : B;",
        "r := b1.P^.zz;",
        `FUNCTION_BLOCK B VAR i : INT; END_VAR
PROPERTY PUBLIC P : POINTER TO INT GET P := ADR(i); END_GET END_PROPERTY
END_FUNCTION_BLOCK`,
      ),
      INT_ERROR,
    ],
    [
      "a METHOD's input",
      program(
        "b1 : B;",
        "",
        `FUNCTION_BLOCK B
METHOD PUBLIC M : INT VAR_INPUT p : POINTER TO INT; END_VAR M := p^.zz; END_METHOD
END_FUNCTION_BLOCK`,
      ),
      INT_ERROR,
    ],
    [
      "a FUNCTION's own pointer result",
      program(
        "p : POINTER TO INT;",
        "p := F(r);",
        `FUNCTION F : POINTER TO INT VAR_IN_OUT a : INT; END_VAR
F := ADR(a); F^.zz := 1; END_FUNCTION`,
      ),
      INT_ERROR,
    ],
    [
      "a FUNCTION's own STRUCT result",
      program(
        "s1 : S;",
        "s1 := F();",
        `TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION F : S F.zz := 1; END_FUNCTION`,
      ),
      "STRUCT 'S' has no member 'zz'",
    ],
  ])("is refused when it does not exist: %s", (_, source, message) => {
    expect(errorsOf(source)).toBe(message);
    expect(errorsOf(source, "twincat")).toBe(message);
  });

  it("is refused behind a REF_TO under iec-3", () => {
    expect(errorsOf(program("p : REF_TO INT;", "r := p^.zz;"), "iec-3")).toBe(
      INT_ERROR,
    );
  });

  it("checks what is stored in a FUNCTION's own result", () => {
    const own = (body: string): string =>
      program(
        "",
        "",
        `TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION F : S ${body} END_FUNCTION`,
      );
    expect(errorsOf(own("F.x := 'abc';"))).toBe("Cannot assign STRING to INT");
    expect(errorsOf(own("F.x := 5;"))).toBe("");
  });

  it("warns of a store into an output of the block a FUNCTION returns", () => {
    const source = program(
      "w1 : W;",
      "w1 := F(); r := w1.q;",
      `FUNCTION_BLOCK W VAR_OUTPUT q : INT; END_VAR END_FUNCTION_BLOCK
FUNCTION F : W F.q := 40; END_FUNCTION`,
    );
    const text =
      "'q' is a VAR_OUTPUT of FUNCTION_BLOCK 'W'; from outside it can be read, not written";
    expect(warningsOf(source)).toBe(
      `${text} (here in the FUNCTION's own result, which reaches it as it is)`,
    );
    expect(errorsOf(source, "iec-3")).toBe(text);
    if (hasGpp) expect(run(source)).toBe("40");
  });

  it.skipIf(!hasGpp)("stores addresses in a POU's own result", () => {
    const before = `TYPE S : STRUCT p : POINTER TO REAL; q : REF_TO INT; z : ARRAY[0..1] OF POINTER TO INT; i : IT; END_STRUCT END_TYPE
INTERFACE IT METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS IT METHOD PUBLIC M : INT M := 7; END_METHOD END_FUNCTION_BLOCK
VAR_GLOBAL x : REAL := 2.0; n : INT := 5; f1 : FI; END_VAR`;
    const body = `F.p := ADR(x); F.p := F.p; F.q := REF(n); F.z[0] := ADR(n); F.z[1] := F.z[0];
F.i := f1; F.p^ := 3.0; F.q^ := 6;`;
    const read =
      "r := REAL_TO_INT(s1.p^) + s1.q^ * 10 + s1.z[1]^ * 100 + s1.i.M() * 1000;";
    expect(
      run(
        program(
          "s1 : S;",
          `s1 := F(); ${read}`,
          `${before}\nFUNCTION F : S ${body} END_FUNCTION`,
        ),
      ),
    ).toBe("7663");
    const block = (member: string): string =>
      `${before}\nFUNCTION_BLOCK B ${member} END_FUNCTION_BLOCK`;
    expect(
      run(
        program(
          "s1 : S; b1 : B;",
          `s1 := b1.F(); ${read}`,
          block(`METHOD PUBLIC F : S ${body} END_METHOD`),
        ),
      ),
    ).toBe("7663");
    expect(
      run(
        program(
          "s1 : S; b1 : B;",
          `s1 := b1.F; ${read}`,
          block(`PROPERTY PUBLIC F : S GET ${body} END_GET END_PROPERTY`),
        ),
      ),
    ).toBe("7663");
  });

  it.skipIf(!hasGpp)("selects a bit by a constant behind a pointer", () => {
    const source = `${program(
      "a : WORD := 6; p : POINTER TO WORD;",
      "p := ADR(a); IF p^.1 THEN r := 1; END_IF; IF p^.cb THEN r := r + 2; END_IF;",
    ).replace("VAR a", "VAR CONSTANT cb : INT := 2; END_VAR VAR a")}`;
    expect(run(source)).toBe("3");
  });
});

describe("the characters of a FUNCTION's own STRING result", () => {
  const own = (type: string, body: string, compare: string): string =>
    program(
      `s : ${type.startsWith("W") ? "WSTRING" : "STRING"};`,
      `s := F(); IF s = ${compare} THEN r := 1; END_IF;`,
      `TYPE T5 : STRING[5]; END_TYPE
FUNCTION F : ${type} VAR c : CHAR; END_VAR ${body} END_FUNCTION`,
    );
  it.skipIf(!hasGpp).each([
    ["STRING", "F := 'abc'; F[1] := 'x';", "'xbc'"],
    ["STRING[5]", "F := 'abc'; F[1] := 'x';", "'xbc'"],
    ["T5", "F := 'abc'; F[1] := 'x';", "'xbc'"],
    ["WSTRING", 'F := "abc"; F[1] := "x";', '"xbc"'],
    [
      "STRING",
      "F := 'abc'; c := F[2]; F[1] := c; F[3] := F[1]; IF F[1] = 'b' THEN F[2] := 'y'; END_IF;",
      "'byb'",
    ],
  ])("are read and stored: %s, %s", (type, body, compare) => {
    expect(run(own(type, body, compare))).toBe("1");
    expect(run(own(type, body, compare), "iec-3")).toBe("1");
  });

  it.skipIf(!hasGpp)("inside a STRUCT result and from a library", () => {
    const fn = `TYPE S : STRUCT t : STRING; a : ARRAY[0..1] OF STRING; END_STRUCT END_TYPE
FUNCTION F : S F.t := 'abc'; F.t[1] := 'x'; F.a[1] := 'de'; F.a[1][2] := 'z'; END_FUNCTION`;
    const main = (before: string): string =>
      program(
        "s1 : S;",
        "s1 := F(); IF s1.t = 'xbc' AND s1.a[1] = 'dz' THEN r := 1; END_IF;",
        before,
      );
    expect(run(main(fn))).toBe("1");
    expect(run(main(""), "default", [library("ResLib", fn, "default")])).toBe(
      "1",
    );
  });

  it("are BYTEs in the TwinCAT set, as a METHOD's result's are", () => {
    expect(
      errorsOf(own("STRING", "F := 'abc'; F[1] := 'x';", "'xbc'"), "twincat"),
    ).toBe("Cannot assign STRING to BYTE");
    if (hasGpp) {
      expect(
        run(own("STRING", "F := 'abc'; F[1] := 88;", "'aXc'"), "twincat"),
      ).toBe("1");
    }
  });
});

describe("the initial value of a global REF_TO", () => {
  const TYPES = `TYPE S : STRUCT x : INT := 4; END_STRUCT END_TYPE
TYPE RI : REF_TO INT; END_TYPE
FUNCTION_BLOCK B VAR_INPUT i : INT := 4; END_VAR END_FUNCTION_BLOCK`;
  const globals = (list: string, body = ""): string =>
    program(
      "",
      body,
      `${TYPES}
VAR_GLOBAL ${list} END_VAR`,
    );
  const MISMATCH =
    "Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type";
  it.each([
    [
      "b1 : B; p : REF_TO INT := REF(b1.nope);",
      "Function block 'B' has no member 'nope'",
    ],
    [
      "s1 : S; p : REF_TO INT := REF(s1.nope);",
      "STRUCT 'S' has no member 'nope'",
    ],
    ["s1 : S; p : RI := REF(s1.nope);", "STRUCT 'S' has no member 'nope'"],
    [
      "s1 : ARRAY[0..1] OF S; p : REF_TO INT := REF(s1[1].nope);",
      "STRUCT 'S' has no member 'nope'",
    ],
    [
      "s1 : S; p : ARRAY[0..1] OF REF_TO INT := [REF(s1.x), REF(s1.nope)];",
      "STRUCT 'S' has no member 'nope'",
    ],
    ["s1 : S; p : REF_TO DINT := REF(s1.x);", MISMATCH],
    [
      "w : WORD; p : REF_TO BOOL := REF(w.1);",
      "REF() cannot take a bit of a variable: a bit has no address of its own; copy it to a BOOL variable first",
    ],
  ])("is checked: %s", (list, message) => {
    for (const set of ["default", "iec-3", "twincat"] as const) {
      expect(errorsOf(globals(list), set)).toBe(message);
    }
  });

  it("is checked with ADR, in a CONFIGURATION and in a library", () => {
    expect(errorsOf(globals("s1 : S; p : REF_TO DINT := ADR(s1.x);"))).toBe(
      MISMATCH,
    );
    const configuration = (operand: string): string => `${TYPES}
${program("", "")}
CONFIGURATION C
VAR_GLOBAL s1 : S; p : REF_TO INT := REF(${operand}); END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P1 WITH T : MAIN;
END_RESOURCE
END_CONFIGURATION`;
    expect(errorsOf(configuration("s1.nope"))).toBe(
      "STRUCT 'S' has no member 'nope'",
    );
    expect(errorsOf(configuration("nope"))).toBe("Undeclared variable 'nope'");
    expect(errorsOf(configuration("s1.x"))).toBe("");
    const lib = compileStlib(
      [
        {
          source: `${TYPES}
VAR_GLOBAL lg : S; p : REF_TO INT := REF(lg.nope); END_VAR`,
          fileName: "l.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "L" },
    );
    expect(lib.errors.map((e) => e.message)).toEqual([
      "STRUCT 'S' has no member 'nope'",
    ]);
  });

  it("is checked in a list of a local ARRAY OF REF_TO", () => {
    expect(
      errorsOf(
        program(
          "s1 : S; p : ARRAY[0..1] OF REF_TO INT := [REF(s1.x), REF(s1.nope)];",
          "",
          TYPES,
        ),
      ),
    ).toBe("STRUCT 'S' has no member 'nope'");
  });

  it.skipIf(!hasGpp)("binds members, elements and bases", () => {
    const source = globals(
      `b1 : B; s1 : ARRAY[0..1] OF S; p : REF_TO INT := REF(b1.i);
q : RI := REF(s1[1].x); n : REF_TO INT := NULL; b2 : REF_TO B := ADR(b1);`,
      "r := p^ + q^ + b2^.i; IF n = NULL THEN r := r + 100; END_IF;",
    );
    expect(run(source)).toBe("112");
  });
});

describe("a METHOD for an INTERFACE's, by the section of its parameters", () => {
  const block = (section: string, value = "a := 5;"): string =>
    `METHOD PUBLIC M ${section} a : INT; END_VAR ${value} END_METHOD`;
  const itf = (section: string, name = "I", bases = ""): string =>
    `INTERFACE ${name}${bases} METHOD M ${section} a : INT; END_VAR END_METHOD END_INTERFACE`;
  const text = (a: string, b: string): string =>
    `Method 'M' of FUNCTION_BLOCK 'F' does not match interface 'I': parameter 1 'a' is ${a}, the interface's 'a' is ${b}`;
  it.each([
    ["VAR_OUTPUT", "VAR_IN_OUT"],
    ["VAR_IN_OUT", "VAR_OUTPUT"],
  ])("warns, and is an error under iec-3, with %s for %s", (own, required) => {
    const direct = program(
      "f1 : F;",
      "",
      `${itf(required)} FUNCTION_BLOCK F IMPLEMENTS I ${block(own)} END_FUNCTION_BLOCK`,
    );
    const inherited = program(
      "f1 : F;",
      "",
      `${itf(required)} FUNCTION_BLOCK B ${block(own)} END_FUNCTION_BLOCK
FUNCTION_BLOCK F EXTENDS B IMPLEMENTS I END_FUNCTION_BLOCK`,
    );
    for (const source of [direct, inherited]) {
      expect(errorsOf(source)).toBe("");
      expect(warningsOf(source)).toBe(text(own, required));
      expect(errorsOf(source, "iec-3")).toBe(text(own, required));
    }
  });

  it("is told for a library's INTERFACE and between two INTERFACEs", () => {
    const lib = library("ItfLib", itf("VAR_IN_OUT"), "iec-3");
    const source = program(
      "",
      "",
      `FUNCTION_BLOCK F IMPLEMENTS I ${block("VAR_OUTPUT")} END_FUNCTION_BLOCK`,
    );
    expect(errorsOf(source, "iec-3", [lib])).toBe(
      text("VAR_OUTPUT", "VAR_IN_OUT"),
    );
    expect(
      errorsOf(
        program(
          "",
          "",
          `${itf("VAR_IN_OUT")} ${itf("VAR_OUTPUT", "J", " EXTENDS I")}`,
        ),
        "iec-3",
      ),
    ).toBe(
      "Method 'M' of INTERFACE 'J' does not match the one of its base 'I': parameter 1 'a' is VAR_OUTPUT, the other's 'a' is VAR_IN_OUT",
    );
  });
});

describe("a TYPE that holds a PROGRAM", () => {
  const PB = `PROGRAM PB VAR_INPUT i : INT := 2; END_VAR VAR_OUTPUT o : INT; END_VAR o := i * 2; END_PROGRAM`;

  it.skipIf(!hasGpp)("as a member, an alias, an element and in a block", () => {
    const source = program(
      "s1 : S; b1 : B; a : AP; ar : AR; ss : ARRAY[0..1] OF S2;",
      `s1.p(); r := s1.p.o; b1(); r := r + b1.o; a(i := 100); r := r + a.o;
ar[1](i := 1000); r := r + ar[1].o; ss[1].s.q[1](i := 5000); r := r + ss[1].s.q[1].o;`,
      `TYPE S2 : STRUCT s : S; END_STRUCT END_TYPE
TYPE S : STRUCT p : PB; q : AR; END_STRUCT END_TYPE
TYPE AP : PB; END_TYPE
TYPE AR : ARRAY[0..1] OF PB; END_TYPE
${PB}
FUNCTION_BLOCK B VAR s2 : S; END_VAR VAR_OUTPUT o : INT; END_VAR
s2.p(i := 7); o := s2.p.o; END_FUNCTION_BLOCK`,
    );
    for (const set of ["default", "iec-3", "twincat"] as const) {
      expect(run(source, set)).toBe("12218");
    }
  });

  it.skipIf(!hasGpp)("behind a pointer and with a VAR_EXTERNAL", () => {
    const source = program(
      "s1 : S; h : H; b : PG;",
      "s1.p(); h.p := REF(b); h.p^.o := 3; r := s1.p.o * 10 + b.o;",
      `VAR_GLOBAL g : INT := 6; END_VAR
PROGRAM PG VAR_EXTERNAL g : INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := g; END_PROGRAM
TYPE S : STRUCT p : PG; END_STRUCT END_TYPE
TYPE RP : REF_TO PG; END_TYPE
TYPE H : STRUCT p : RP; END_STRUCT END_TYPE`,
    );
    expect(run(source)).toBe("63");
  });

  it("is refused in a VAR_GLOBAL, as the PROGRAM itself is", () => {
    const source = program(
      "",
      "",
      `${PB}
TYPE S : STRUCT p : PB; END_STRUCT END_TYPE
VAR_GLOBAL s1 : S; END_VAR`,
    );
    expect(errorsOf(source)).toBe(
      "VAR_GLOBAL 's1' cannot hold the type 'S', which holds a PROGRAM; a PROGRAM is instantiated in a RESOURCE",
    );
  });

  it("is refused where a PROGRAM holds itself", () => {
    expect(
      errorsOf(program("", "", "PROGRAM PB VAR p : PB; END_VAR END_PROGRAM")),
    ).toMatch(/^PROGRAM 'PB' holds an instance of itself /);
    expect(
      errorsOf(
        program(
          "",
          "",
          `TYPE S : STRUCT p : PB; END_STRUCT END_TYPE
PROGRAM PB VAR s1 : S; END_VAR END_PROGRAM`,
        ),
      ),
    ).toMatch(/^TYPE 'S' holds itself /);
    expect(
      errorsOf(
        program("", "", "PROGRAM PB VAR q : REF_TO PB; END_VAR END_PROGRAM"),
      ),
    ).toBe("");
  });
});

describe("a FOR over an enumeration", () => {
  const E = "TYPE E : (Aa, Bb, Cc); END_TYPE";
  const loop = (name: string): string =>
    `FOR ${name} := Aa TO Cc DO r := r + 1; END_FOR;`;
  const message = (name: string): string =>
    `FOR control variable '${name}' must be an integer type, got E`;
  it("is refused once, at the control variable", () => {
    for (const set of ["default", "iec-3"] as const) {
      expect(errorsOf(program("e1 : E;", loop("e1"), E), set)).toBe(
        message("e1"),
      );
      expect(
        errorsOf(
          program(
            "",
            "",
            `${E}
FUNCTION F : E VAR r : INT; END_VAR ${loop("F")} END_FUNCTION`,
          ),
          set,
        ),
      ).toBe(message("F"));
    }
    expect(
      errorsOf(
        program(
          "e0 : E; e1 : REFERENCE TO E;",
          `e1 REF= e0; ${loop("e1").replace(" DO", " BY Bb DO")}`,
          E,
        ),
      ),
    ).toBe(message("e1"));
  });

  it.skipIf(!hasGpp)("steps in the TwinCAT set", () => {
    expect(run(program("e1 : E;", loop("e1"), E), "twincat")).toBe("3");
  });
});

describe("an ARRAY of pointers to an ARRAY[*]", () => {
  const TV = "TYPE TV : ARRAY[*] OF INT; END_TYPE\nTYPE TW : TV; END_TYPE";
  const text = (kind: string, where: string): string =>
    `${kind} ARRAY[*] is not supported in ${where}; declare a VAR_IN_OUT ARRAY[*] instead`;
  it("is refused as a pointer to one is", () => {
    for (const type of ["TV", "TW"]) {
      expect(
        errorsOf(
          program(
            `p : ARRAY[0..1] OF POINTER TO ${type};`,
            "r := p[0]^[1];",
            TV,
          ),
        ),
      ).toBe(text("POINTER TO", "PROGRAM 'MAIN'"));
      expect(
        errorsOf(
          program(`p : ARRAY[0..1] OF REF_TO ${type};`, "r := p[0]^[1];", TV),
          "iec-3",
        ),
      ).toBe(text("REF_TO", "PROGRAM 'MAIN'"));
    }
    expect(
      errorsOf(
        program(
          "s1 : S;",
          "",
          `${TV}\nTYPE S : STRUCT p : ARRAY[0..1] OF POINTER TO TV; END_STRUCT END_TYPE`,
        ),
      ),
    ).toBe(text("POINTER TO", "STRUCT 'S'"));
    expect(
      errorsOf(
        program(
          "",
          "",
          `${TV}\nVAR_GLOBAL p : ARRAY[0..1] OF POINTER TO TV; END_VAR`,
        ),
      ),
    ).toBe(text("POINTER TO", "VAR_GLOBAL"));
    expect(
      errorsOf(
        program("p : ARRAY[0..1] OF POINTER TO TV;", "r := p[0]^[1];"),
        "default",
        [library("VlaLib", TV, "default")],
      ),
    ).toBe(text("POINTER TO", "PROGRAM 'MAIN'"));
  });

  it.skipIf(!hasGpp)("works with fixed bounds", () => {
    const source = program(
      "a : TR := [4, 5]; p : ARRAY[0..1] OF POINTER TO TR;",
      "p[0] := ADR(a); r := p[0]^[1];",
      "TYPE TR : ARRAY[0..1] OF INT; END_TYPE",
    );
    expect(run(source)).toBe("5");
  });
});

describe.skipIf(!hasGpp)("a global named as its library type", () => {
  const LIB = `FUNCTION_BLOCK FB1 VAR_INPUT i : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PUBLIC M : INT M := 5; END_METHOD
o := i + 1; END_FUNCTION_BLOCK
TYPE S1 : STRUCT x : INT; END_STRUCT END_TYPE
TYPE E1 : (Aa, Bb); END_TYPE
TYPE A1 : ARRAY[0..1] OF INT; END_TYPE
INTERFACE I1 METHOD M : INT END_METHOD END_INTERFACE`;
  it("keeps the type, in every set", () => {
    const source = `VAR_GLOBAL fb1 : FB1; s1 : S1; e1 : E1; a1 : A1 := [5, 6]; i1 : I1; END_VAR
FUNCTION_BLOCK F IMPLEMENTS I1 METHOD PUBLIC M : INT M := 1000; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK D EXTENDS FB1 END_FUNCTION_BLOCK
FUNCTION G : INT VAR_IN_OUT x : FB1; END_VAR x(i := 1); G := x.o; END_FUNCTION
PROGRAM MAIN
VAR_EXTERNAL fb1 : FB1; END_VAR
VAR y : FB1; z : S1; f1 : F; d1 : D; r : INT; END_VAR
fb1(i := 3); y(i := 9); s1.x := 20; z := s1; e1 := E1#Bb; i1 := f1;
r := fb1.o + y.o + z.x + TO_INT(e1) + a1[1] + i1.M() + d1.M() + G(x := y) + G(x := fb1);
END_PROGRAM`;
    for (const set of ["default", "iec-3", "twincat"] as const) {
      expect(run(source, set, [library("TypeLib", LIB, set)])).toBe("1050");
    }
  });

  it("beside a global of another type", () => {
    const source = `VAR_GLOBAL fb1 : INT := 4; x1 : FB1; END_VAR
${program("", "x1(i := 3); r := x1.o + fb1;")}`;
    expect(run(source, "default", [library("TypeLib", LIB, "default")])).toBe(
      "8",
    );
  });

  it("in a library that uses another", () => {
    const base = library("TypeLib", LIB, "twincat");
    const user = library(
      "UserLib",
      `VAR_GLOBAL fb1 : FB1; END_VAR
FUNCTION G : INT VAR_EXTERNAL fb1 : FB1; END_VAR VAR x : FB1; END_VAR
x(i := 2); fb1(i := 10); G := fb1.o + x.o; END_FUNCTION`,
      "twincat",
      [base],
    );
    expect(run(program("", "r := G();"), "twincat", [base, user])).toBe("14");
  });
});

describe("a list stored through a REF_TO an ARRAY", () => {
  it.skipIf(!hasGpp).each([
    ["ARRAY[0..1] OF INT", "[1, 2]", "2"],
    ["A", "[1, 2]", "2"],
    ["ARRAY[0..1] OF INT", "[2(7)]", "7"],
    ["ARRAY[0..1] OF REAL", "[1.5, 3]", "3"],
  ])("to %s: %s", (type, list, expected) => {
    const source = program(
      `a : ${type}; p : REF_TO ${type};`,
      `p := REF(a); p^ := ${list}; r := TO_INT(a[1]);`,
      "TYPE A : ARRAY[0..1] OF INT; END_TYPE",
    );
    expect(run(source)).toBe(expected);
    expect(run(source, "iec-3")).toBe(expected);
  });

  it.skipIf(!hasGpp)("held in a STRUCT, and in the STRUCT it refers to", () => {
    const source = program(
      "a : ARRAY[0..1] OF INT; s1 : S; t1 : T; q : REF_TO T;",
      "s1.p := REF(a); s1.p^ := [1, 2]; q := REF(t1); q^.a := [3, 4]; r := a[1] * 10 + t1.a[1];",
      `TYPE S : STRUCT p : REF_TO ARRAY[0..1] OF INT; END_STRUCT END_TYPE
TYPE T : STRUCT a : ARRAY[0..1] OF INT; END_STRUCT END_TYPE`,
    );
    expect(run(source)).toBe("24");
  });

  it("checks the elements against the ARRAY's", () => {
    expect(
      errorsOf(
        program(
          "a : ARRAY[0..1] OF INT; p : REF_TO ARRAY[0..1] OF INT;",
          "p := REF(a); p^ := ['x', 2];",
        ),
      ),
    ).toBe("Cannot assign STRING to INT");
  });

  it("is still refused for the REF_TO itself", () => {
    expect(
      errorsOf(program("p : REF_TO ARRAY[0..1] OF INT;", "p := [1, 2];")),
    ).toMatch(/An integer is not a reference/);
  });
});

describe.skipIf(!hasGpp)("the order of two addresses of unlike types", () => {
  it.each([
    ["INT", "ARRAY[0..1] OF INT"],
    ["AI", "INT"],
    ["STRING", "STRING(5)"],
    ["S", "DINT"],
  ])("%s beside %s", (left, right) => {
    const source = program(
      `x : ${left}; y : ${right}; b, c : BOOL;`,
      `b := ADR(x) < ADR(y); c := (ADR(x)) > ADR(y); IF b <> c THEN r := 1; END_IF;
b := ADR(x) <= ADR(y); c := ADR(x) >= ADR(y); IF b <> c THEN r := r + 1; END_IF;
b := LT(ADR(x), ADR(y)); c := GT(ADR(x), ADR(y)); IF b <> c THEN r := r + 1; END_IF;`,
      `TYPE AI : INT; END_TYPE
TYPE S : STRUCT q : INT; END_STRUCT END_TYPE`,
    );
    expect(run(source)).toBe("3");
    expect(run(source, "twincat")).toBe("3");
  });

  it("an ARRAY beside its elements", () => {
    const source = program(
      "a : ARRAY[0..1] OF INT;",
      "IF ADR(a) <= ADR(a[0]) AND ADR(a) < ADR(a[1]) THEN r := 1; END_IF;",
    );
    expect(run(source)).toBe("1");
  });
});

describe("an FB_init that reads a later instance's own member", () => {
  const INIT =
    "METHOD FB_init : BOOL VAR_INPUT bInitRetains : BOOL; bInCopyCode : BOOL; END_VAR";
  const source = (globals: string, init = "v := 9;"): string => `
FUNCTION_BLOCK G0 VAR v : INT := 1; u : INT; END_VAR ${INIT} ${init} END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK G EXTENDS G0 END_FUNCTION_BLOCK
FUNCTION_BLOCK K VAR w : INT; END_VAR ${INIT} w := gg.v; END_METHOD
METHOD PUBLIC Get : INT Get := w; END_METHOD END_FUNCTION_BLOCK
VAR_GLOBAL ${globals} END_VAR
${program("", "r := kk.Get();")}`;
  const WARNING =
    "The FB_init of 'kk' reads 'gg.v' before the FB_init of 'gg', declared after it, sets it: it reads the initial value; declare 'gg' first";

  it("is warned about", () => {
    for (const block of ["G0", "G"]) {
      const text = source(`kk : K; gg : ${block};`);
      expect(errorsOf(text, "twincat")).toBe("");
      expect(warningsOf(text, "twincat")).toBe(WARNING);
    }
  });

  it("is not warned about in order, or where that member is not set", () => {
    expect(warningsOf(source("gg : G; kk : K;"), "twincat")).toBe("");
    for (const init of [
      "u := 9;",
      "IF bInitRetains THEN v := 9; END_IF;",
      "VAR v : INT; END_VAR v := 9;",
    ]) {
      expect(warningsOf(source("kk : K; gg : G;", init), "twincat")).toBe("");
    }
  });

  it.skipIf(!hasGpp)("reads what the message says", () => {
    expect(run(source("kk : K; gg : G;"), "twincat")).toBe("1");
    expect(run(source("gg : G; kk : K;"), "twincat")).toBe("9");
  });
});
