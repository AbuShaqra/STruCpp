// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** `MAIN.f(v := 1)` from another POU, and pointers stored and freed in odd forms. */
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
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

const errors = (source: string, options = {}): string[] =>
  compile(source, options).errors.map((e) => e.message);

const COUNTER = `FUNCTION_BLOCK FB VAR_INPUT v : INT; END_VAR VAR_OUTPUT q : INT; END_VAR VAR n : INT; END_VAR
n := n + 1; q := v * 10 + n; END_FUNCTION_BLOCK
PROGRAM MAIN VAR f : FB; a : ARRAY[0..1] OF FB; k : INT; END_VAR f(v := 2); k := f.q; END_PROGRAM`;

describe("a call through another PROGRAM", () => {
  it("is refused on a member that is no block instance", () => {
    expect(
      errors(
        `${COUNTER}\nPROGRAM P2 MAIN.k(); MAIN.none(); END_PROGRAM`,
        TWINCAT_PROFILE,
      ),
    ).toHaveLength(2);
  });

  it("needs the feature program_methods", () => {
    for (const dialect of [{ dialect: "iec-3" }, {}]) {
      expect(
        errors(`${COUNTER}\nPROGRAM P2 MAIN.f(v := 1); END_PROGRAM`, dialect),
      ).toEqual([
        "a call of 'f' of PROGRAM MAIN from another POU needs the feature program_methods",
      ]);
    }
  });
});

describe("__DELETE of a bit", () => {
  it("is refused", () => {
    expect(
      errors(
        "PROGRAM Main VAR w : WORD; END_VAR __DELETE(w.3); END_PROGRAM",
        TWINCAT_PROFILE,
      ),
    ).toEqual([
      "__DELETE takes a POINTER TO variable (what __NEW returns), not a bit",
    ]);
  });
});

describe("SEL of zeros into a POINTER TO", () => {
  const source = (value: string): string =>
    `PROGRAM Main VAR q : POINTER TO INT; b : BOOL; END_VAR q := ${value}; END_PROGRAM`;
  it("is taken as 0 is", () => {
    for (const value of ["SEL(b, 0, 0)", "MUX(1, 0, SEL(b, 0, 0))"]) {
      const result = compile(source(value));
      expect([...result.errors, ...result.warnings]).toEqual([]);
    }
  });
  it("is refused with another integer", () => {
    expect(errors(source("SEL(b, 0, 4)"))).toHaveLength(1);
  });
});

describe.skipIf(!hasGpp)("at run time", () => {
  let dir: string;
  let pchPath: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-program-instance-"));
    pchPath = createPCH(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (source: string, testName: string): string => {
    const result = compile(source, {
      ...TWINCAT_PROFILE,
      headerFileName: "generated.hpp",
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath,
      testName,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() { static strucpp::Program_P2 p; p.run(); std::cout << p.R.get(); }`,
    }).trim();
  };

  it("calls the one instance of the other PROGRAM", () => {
    expect(
      run(
        `${COUNTER}
PROGRAM P2 VAR r : DINT; h : INT; END_VAR
MAIN.f(v := 1); r := MAIN.f.q; MAIN.f(v := 3, q => h); r := r * 100 + h;
MAIN.a[1](v := 4); r := r * 100 + MAIN.a[1].q; END_PROGRAM`,
        "instance",
      ),
    ).toBe("113241");
  });

  it("dereferences a pointer alias behind a REFERENCE TO member", () => {
    expect(
      run(
        `FUNCTION_BLOCK B VAR_INPUT x1 : INT; END_VAR END_FUNCTION_BLOCK
TYPE PB : POINTER TO B; END_TYPE
FUNCTION_BLOCK FB VAR_OUTPUT o : INT; END_VAR VAR x : B; pp : PB; rp : REFERENCE TO PB; END_VAR
pp := ADR(x); rp REF= pp; THIS^.rp^.x1 := 4; o := x.x1; END_FUNCTION_BLOCK
PROGRAM P2 VAR r : INT; f : FB; END_VAR f(o => r); END_PROGRAM`,
        "alias",
      ),
    ).toBe("4");
  });
});
