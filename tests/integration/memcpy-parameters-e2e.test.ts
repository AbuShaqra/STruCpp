// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * MEMCPY has the parameters and result of TwinCAT's Tc2_System:
 * `MEMCPY(destAddr, srcAddr, n) : UDINT`, the number of bytes copied.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const program = (body: string): string => `FUNCTION_BLOCK FB_Reader
VAR_INPUT pBuffer : POINTER TO BYTE; END_VAR
VAR_OUTPUT nCount : UDINT; END_VAR
nCount := 4;
END_FUNCTION_BLOCK
PROGRAM Main
VAR
  reader : FB_Reader;
  raw : STRING := 'abcd';
  text : STRING := 'xxxxxxxx';
  n1, n2, n3, n4 : UDINT;
  a, b : ULINT;
  w1 : WORD := 7; w2 : WORD;
END_VAR
${body}
END_PROGRAM
`;
const BODY = `reader(pBuffer := ADR(raw));
MEMSET(destAddr := ADR(text), fillByte := 0, n := SIZEOF(text));
MEMCPY(destAddr := ADR(text), srcAddr := reader.pBuffer, n := reader.nCount);
n1 := MEMCPY(n := 2, srcAddr := ADR(w1), destAddr := ADR(w2));
n2 := MEMCPY(ADR(w2), ADR(w1), 0);
n3 := MEMCPY(ADR(w2), 0, 2);
a := ADR(w2); b := ADR(w1);
n4 := MEMCPY(a, b, 2);`;

const PROFILES = [
  ["twincat3", TWINCAT_PROFILE],
  ["default", {}],
] as const;

describe("MEMCPY's parameters", () => {
  for (const [name, options] of PROFILES) {
    it(`takes destAddr, srcAddr and n (${name})`, () => {
      const r = compile(program(BODY), options);
      expect(r.errors.map((e) => e.message)).toEqual([]);
      // The result is a UDINT: storing it narrows nothing
      expect(r.warnings.map((e) => e.message)).toEqual([]);
    });

    it(`has no DEST and SRC (${name})`, () => {
      const r = compile(
        program("MEMCPY(DEST := ADR(w2), SRC := ADR(w1), n := 2);"),
        options,
      );
      expect(r.errors.map((e) => e.message)).toEqual(
        ["DEST", "SRC"].map(
          (name) =>
            `Function 'MEMCPY' has no parameter named '${name}' (the FUNCTION of library twincat3-memory; its parameters: DESTADDR, SRCADDR, N)`,
        ),
      );
    });
  }

  it("warns about a count outside UDINT", () => {
    const r = compile(program("MEMCPY(ADR(w2), ADR(w1), -1);"), {});
    expect(r.warnings.map((e) => e.message).join()).toContain("outside UDINT");
  });

  it("checks the names in a global's initial value", () => {
    const r = compile(
      "VAR_GLOBAL a, b : WORD; n : UDINT := MEMCPY(foo := ADR(b), srcAddr := ADR(a), n := 2); END_VAR",
      {},
    );
    expect(r.errors.map((e) => e.message).join()).toContain(
      "has no parameter named 'foo'",
    );
  });

  it("is no built-in under iec-3", () => {
    const r = compile(program(BODY), { dialect: "iec-3" });
    expect(r.errors.map((e) => e.message).join("\n")).toContain("MEMCPY");
  });

  it("checks what destAddr is given", () => {
    const r = compile(
      program("MEMCPY(destAddr := text, srcAddr := ADR(raw), n := 2);"),
      TWINCAT_PROFILE,
    );
    expect(r.errors.map((e) => e.message).join("\n")).toContain(
      "'DESTADDR' of 'MEMCPY' expects an address",
    );
  });
});

describe.skipIf(!hasGpp)("MEMCPY's parameters — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-memcpy-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("copies and gives the number of bytes", () => {
    const globals = `VAR_GLOBAL
  ga : WORD := 5; gb : WORD := 1;
  gn : UDINT := MEMCPY(n := 2, srcAddr := ADR(ga), destAddr := ADR(gb));
END_VAR
`;
    const body = `${BODY}\nw1 := gb; n3 := gn;`;
    const r = compile(globals + program(body), {
      ...TWINCAT_PROFILE,
      headerFileName: "generated.hpp",
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  std::cout << p.TEXT.get().c_str() << " " << p.W2.get() << " " << p.W1.get();
  for (auto* n : {&p.N1, &p.N2, &p.N3, &p.N4}) std::cout << " " << n->get();
}`,
      testName: "memcpy",
    });
    expect(out.trim()).toBe("abcd 7 5 2 0 2 2");
  });
});
