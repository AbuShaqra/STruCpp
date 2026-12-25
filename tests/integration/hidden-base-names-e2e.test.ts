// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Members of a derived block named like its base, or like a PRIVATE member of it. */
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH } from "./test-helpers.js";

const hasGpp = ((): boolean => {
  try {
    execSync("g++ --version", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

interface Case {
  title: string;
  base: string;
  derived: string;
  body: string;
  value: string;
}
const CASES: Case[] = [
  {
    title: "a METHOD past a variable named like its block",
    base: "FUNCTION_BLOCK A METHOD PUBLIC C : INT C := 5; END_METHOD END_FUNCTION_BLOCK",
    derived: `FUNCTION_BLOCK B EXTENDS A VAR A : INT := 3; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B METHOD PUBLIC G : INT G := C(); END_METHOD END_FUNCTION_BLOCK`,
    body: "VAR x : C; END_VAR r := x.G();",
    value: "5",
  },
  {
    title: "SUPER^ with an index and a bit in a GET",
    base: "FUNCTION_BLOCK A VAR d : ARRAY[0..1] OF INT := [4,5]; w : WORD := 8; END_VAR END_FUNCTION_BLOCK",
    derived: `FUNCTION_BLOCK C EXTENDS A VAR A : INT; END_VAR PROPERTY PUBLIC Q : INT
GET Q := SUPER^.d[1] + SEL(SUPER^.w.3, 0, 10); END_GET END_PROPERTY END_FUNCTION_BLOCK`,
    body: "VAR x : C; END_VAR r := x.Q;",
    value: "15",
  },
  {
    title: "a METHOD named like a PRIVATE variable of the base",
    base: "FUNCTION_BLOCK A VAR PRIVATE v : INT := 1; END_VAR END_FUNCTION_BLOCK",
    derived: `FUNCTION_BLOCK B EXTENDS A METHOD PUBLIC v : INT v := 5; END_METHOD
METHOD PUBLIC G : INT G := v(); END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B METHOD PUBLIC H : INT H := v() + 1; END_METHOD END_FUNCTION_BLOCK`,
    body: "VAR x : C; END_VAR r := x.G() * 10 + x.H();",
    value: "56",
  },
  {
    title: "an INTERFACE's PROPERTY with the GET of the base",
    base: `INTERFACE I_P PROPERTY P : INT GET END_GET SET END_SET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK A VAR v : INT; END_VAR PROPERTY PUBLIC P : INT GET P := v; END_GET END_PROPERTY END_FUNCTION_BLOCK`,
    derived: `FUNCTION_BLOCK B EXTENDS A IMPLEMENTS I_P PROPERTY PUBLIC P : INT SET v := P * 2; END_SET END_PROPERTY END_FUNCTION_BLOCK`,
    body: "VAR x : B; i : I_P; END_VAR i := x; i.P := 4; r := i.P * 10; x.P := 3; r := r + x.P;",
    value: "86",
  },
  {
    title: "an INTERFACE's PROPERTY from two bases",
    base: `INTERFACE I_P PROPERTY P : INT GET END_GET SET END_SET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK A VAR v : INT; END_VAR PROPERTY PUBLIC P : INT GET P := v; END_GET END_PROPERTY END_FUNCTION_BLOCK`,
    derived: `FUNCTION_BLOCK A2 EXTENDS A PROPERTY PUBLIC P : INT SET v := P * 2; END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A2 IMPLEMENTS I_P END_FUNCTION_BLOCK`,
    body: "VAR x : B; i : I_P; END_VAR i := x; i.P := 4; r := i.P * 10; x.P := 3; r := r + x.P;",
    value: "86",
  },
  {
    title: "a PROPERTY named like a PRIVATE variable of the base",
    base: `FUNCTION_BLOCK A VAR PRIVATE v : INT := 1; END_VAR
METHOD PUBLIC Av : INT Av := v; END_METHOD END_FUNCTION_BLOCK`,
    derived: `FUNCTION_BLOCK B EXTENDS A VAR k : INT := 5; END_VAR
PROPERTY PUBLIC v : INT GET v := k; END_GET SET k := v; END_SET END_PROPERTY
METHOD PUBLIC Bv : INT Bv := v + THIS^.v; END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B METHOD PUBLIC Cv : INT v := 4; Cv := v; END_METHOD END_FUNCTION_BLOCK`,
    body: "VAR x : C; END_VAR r := x.v * 1000 + x.Av() * 100 + x.Bv(); x.v := 3; r := r + x.v; r := r - x.Cv();",
    value: "5109",
  },
  {
    title: "ACTIONs named like a PRIVATE METHOD and variable of the base",
    base: `FUNCTION_BLOCK A VAR PRIVATE q : INT; END_VAR VAR_OUTPUT o : INT; END_VAR
METHOD PRIVATE v o := o + 1; END_METHOD METHOD PUBLIC Run v(); END_METHOD END_FUNCTION_BLOCK`,
    derived: `FUNCTION_BLOCK B EXTENDS A ACTION v: o := o + 50; END_ACTION
ACTION q: o := o + 100; END_ACTION END_FUNCTION_BLOCK`,
    body: "VAR x : B; END_VAR x.Run(); x.v(); x.q(); r := x.o;",
    value: "151",
  },
  {
    title: "an ABSTRACT block that has an INTERFACE's METHOD from its base",
    base: `INTERFACE I0 METHOD M : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK A METHOD PUBLIC M : INT M := 7; END_METHOD END_FUNCTION_BLOCK`,
    derived: `FUNCTION_BLOCK ABSTRACT B EXTENDS A IMPLEMENTS I0 END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B END_FUNCTION_BLOCK`,
    body: "VAR x : C; i : I0; END_VAR i := x; r := i.M();",
    value: "7",
  },
  {
    title:
      "an INTERFACE that joins two with a METHOD and a PROPERTY of one name",
    base: `INTERFACE I0 METHOD M : INT END_METHOD PROPERTY P : INT GET END_GET END_PROPERTY END_INTERFACE
INTERFACE I1 METHOD M : INT END_METHOD PROPERTY P : INT GET END_GET END_PROPERTY END_INTERFACE
FUNCTION_BLOCK A IMPLEMENTS I0, I1 METHOD PUBLIC M : INT M := 7; END_METHOD
PROPERTY PUBLIC P : INT GET P := 40; END_GET END_PROPERTY END_FUNCTION_BLOCK`,
    derived: `INTERFACE I2 EXTENDS I0, I1 END_INTERFACE
FUNCTION_BLOCK B EXTENDS A IMPLEMENTS I2 END_FUNCTION_BLOCK`,
    body: "VAR x : B; i : I2; END_VAR i := x; r := i.M() + i.P;",
    value: "47",
  },
  {
    title: "a VAR_TEMP of the base named like its type",
    base: `TYPE Z : STRUCT k : INT := 3; END_STRUCT; END_TYPE
FUNCTION_BLOCK A VAR_TEMP z : Z; END_VAR VAR_OUTPUT o : INT; END_VAR o := o * 10 + z.k; z.k := 9; END_FUNCTION_BLOCK`,
    derived: `FUNCTION_BLOCK B EXTENDS A SUPER^(); o := o * 10 + z.k; z.k := 8; END_FUNCTION_BLOCK`,
    body: "VAR x : B; END_VAR x(); x(); r := x.o;",
    value: "3939",
  },
  {
    title: "a block named like a variable it inherits",
    base: `FUNCTION_BLOCK FA VAR_INPUT motor : INT := 5; END_VAR VAR_OUTPUT q : INT; END_VAR VAR_IN_OUT io : INT; END_VAR
q := motor; io := io + 1; END_FUNCTION_BLOCK`,
    derived: `FUNCTION_BLOCK Motor EXTENDS FA METHOD PUBLIC G : INT G := THIS^.motor + motor; END_METHOD SUPER^(); END_FUNCTION_BLOCK
FUNCTION_BLOCK q EXTENDS Motor motor := motor + 1; SUPER^(); END_FUNCTION_BLOCK`,
    body: `VAR x : q; a : ARRAY[0..1] OF Motor := [(motor := 3), (motor := 4)]; o : INT; k : INT;
  p : POINTER TO Motor; f : REFERENCE TO Motor; END_VAR
x(motor := 6, io := k, q => o); p := ADR(a[1]); f REF= a[0];
r := o * 1000 + p^.motor * 100 + f.motor * 10 + k + a[1].G() + x.q;`,
    value: "7446",
  },
  {
    title:
      "a METHOD called through an INTERFACE of its name, past a variable named like the declaring one",
    base: `INTERFACE I_B METHOD I_X : INT END_METHOD END_INTERFACE
INTERFACE I_X EXTENDS I_B END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I_X METHOD PUBLIC I_X : INT I_X := 4; END_METHOD END_FUNCTION_BLOCK`,
    derived: "",
    body: "VAR x : F; i : I_X; I_B : INT := 3; END_VAR i := x; r := i.I_X() * 10 + I_B;",
    value: "43",
  },
];

describe.skipIf(!hasGpp)("names of a base in a derived block", () => {
  let dir: string;
  let pchPath: string;
  let run = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-hidden-base-"));
    pchPath = createPCH(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const cases = CASES.flatMap((c) => [
    { ...c, place: "the sources" },
    { ...c, place: "a library" },
  ]);
  it.each(cases)("$title, the base in $place", (c) => {
    const main = `${c.derived}\nPROGRAM Main VAR r : INT; END_VAR ${c.body} END_PROGRAM`;
    const library = c.place === "a library";
    const libraries = library ? [archiveOf(c.base)] : [];
    const result = compile(library ? main : `${c.base}\n${main}`, {
      ...TWINCAT_PROFILE,
      headerFileName: "generated.hpp",
      ...(library ? { libraries } : {}),
    });
    expect(result.errors).toEqual([]);
    expect(
      compileAndRunStandalone({
        tempDir: dir,
        pchPath,
        testName: `case${run++}`,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        mainCode: `#include "generated.hpp"
#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); }`,
      }).trim(),
    ).toBe(c.value);
  });
});

function archiveOf(source: string): StlibArchive {
  const built = compileStlib([{ source, fileName: "lib.st" }], {
    ...TWINCAT_PROFILE,
    name: "Lib",
    version: "1.0.0",
    namespace: "lib",
  });
  expect(built.errors).toEqual([]);
  return built.archive;
}
