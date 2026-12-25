// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A PROGRAM's members used by name from another POU (`MAIN.r := REF(x)`):
 * each has its declared type in stores, reads, arguments and calls, and the
 * generated C++ is that of a STRUCT's member.
 */
import { afterAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;
const TWINCAT = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../dialects/twincat3.json"),
    "utf-8",
  ),
) as { features: string[] };
const OPTIONS = { headerFileName: "generated.hpp", features: TWINCAT.features };

const TYPES = `TYPE
  E : (e_a, e_b); F : (f_a, f_b);
  SR : INT (0..10);
  S : STRUCT n : INT; q : REF_TO INT; END_STRUCT;
END_TYPE
FUNCTION_BLOCK FB
VAR_INPUT v : INT; END_VAR
METHOD M : INT
  M := v;
END_METHOD
END_FUNCTION_BLOCK
`;
const MAIN = `PROGRAM MAIN
VAR
  i : INT; w : WORD; x : REAL; st : STRING[4]; e : E; sr : SR; s : S; f : FB;
  r : REF_TO INT; p : POINTER TO INT; pp : POINTER TO POINTER TO INT;
  a : ARRAY[1..2] OF REF_TO INT; ai : ARRAY[1..2] OF INT;
END_VAR
END_PROGRAM
`;

/** The messages of `body` in a PROGRAM beside MAIN, warnings with "warning: ". */
function messages(body: string): string[] {
  const result = compile(
    `${TYPES}${MAIN}PROGRAM P2
VAR x : INT; d : DINT; li : INT; r2 : REF_TO INT; e2 : F; END_VAR
${body}
END_PROGRAM`,
    OPTIONS,
  );
  return [
    ...result.errors.map((m) => m.message),
    ...result.warnings.map((m) => `warning: ${m.message}`),
  ];
}

describe("a PROGRAM's member has its declared type", () => {
  it.each([
    "MAIN.r := REF(x);",
    "MAIN.a[1] := REF(x);",
    "MAIN.s.q := REF(x);",
    "MAIN.r REF= x;",
    "MAIN.p := ADR(x);",
    "MAIN.r := r2; r2 := MAIN.r; MAIN.r := MAIN.a[2];",
    "x := MAIN.r^; MAIN.r^ := 5; x := MAIN.pp^^ + 1;",
    "MAIN.w.15 := TRUE; x := MAIN.f.M();",
  ])("accepts %s", (body) => {
    expect(messages(body)).toEqual([]);
  });

  it.each([
    [
      "MAIN.i := REF(x);",
      "REF gives a 64-bit address, which INT cannot hold; use a POINTER TO or PVOID, or __XWORD, LWORD or ULINT",
    ],
    ["MAIN.i := 'a';", "Cannot assign STRING to INT"],
    [
      "MAIN.e := e2;",
      "warning: Implicit conversion from one enumeration type (F) to another (E)",
    ],
    [
      "MAIN.r := x;",
      "An integer is not a reference; a REF_TO takes REF(...), another reference or 0",
    ],
    [
      "MAIN.w.16 := TRUE;",
      "Bit index 16 is out of range for type WORD (0..15)",
    ],
    [
      "MAIN.r^.16 := TRUE;",
      "Bit index 16 is out of range for type INT (0..15)",
    ],
    ["MAIN.x.0 := TRUE;", "Bit access is not valid on type REAL"],
    [
      "MAIN.ai[1](v := 1);",
      "Cannot call 'MAIN.ai[...]': a value of type 'INT' is not a function block instance",
    ],
    [
      "x := MAIN.i.M();",
      "Cannot call method 'M' on 'MAIN.i': it is not a function block instance",
    ],
    [
      "MAIN.st := 'abcdef';",
      "warning: A STRING literal of 6 characters is longer than STRING(4): it is cut to 4",
    ],
  ])("reports %s", (body, message) => {
    expect(messages(body)).toContain(message);
  });

  it("takes a variable of the PROGRAM's name for itself", () => {
    const result = compile(
      `${TYPES}${MAIN}FUNCTION_BLOCK U
VAR MAIN : S; x : INT; END_VAR
MAIN.n := 3; MAIN.q := REF(x);
END_FUNCTION_BLOCK`,
      OPTIONS,
    );
    expect(result.errors).toEqual([]);
  });
});

describeIfGpp("a PROGRAM's member stored from another POU, run", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-prgmem-"));
  const pchPath = createPCH(tempDir);
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (source: string, mainCode: string, testName: string): string => {
    const result = compile(source, OPTIONS);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode,
      testName,
    }).trim();
  };

  it("stores references and reads through them", () => {
    const out = run(
      `${TYPES}PROGRAM MAIN
VAR r : REF_TO INT; k : REF_TO INT; a : ARRAY[1..2] OF REF_TO INT; s : S; p : POINTER TO INT; pp : POINTER TO POINTER TO INT; seen : INT; END_VAR
IF r <> NULL THEN seen := r^; r^ := r^ + 100; END_IF
END_PROGRAM
PROGRAM P2
VAR x : INT := 7; y : INT := 8; sum : INT; END_VAR
MAIN.r := REF(x);
MAIN.k REF= y;
MAIN.a[2] := REF(y);
MAIN.s.q := MAIN.r;
MAIN.p := ADR(y);
MAIN.pp := ADR(MAIN.p);
MAIN.s.q^ := 9;
sum := MAIN.a[2]^ + MAIN.k^ + MAIN.pp^^ + x;
END_PROGRAM`,
      `#include "generated.hpp"
#include <iostream>
using namespace strucpp;
int main() {
  Program_P2 p2;
  p2.run();
  __program_MAIN.run();
  std::cout << static_cast<int>(p2.SUM) << " " << static_cast<int>(__program_MAIN.SEEN)
            << " " << static_cast<int>(p2.X) << std::endl;
}`,
      "refs",
    );
    expect(out).toBe("33 9 109");
  });

  it("checks the range of a subrange member", () => {
    const result = compile(
      `${TYPES}${MAIN}PROGRAM P2 VAR x : INT; END_VAR MAIN.sr := x; END_PROGRAM`,
      OPTIONS,
    );
    expect(result.cppCode).toMatch(
      /__program_MAIN\.SR_? = strucpp::iec_subrange_store\(X, /,
    );
  });
});
