// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 84: arithmetic over an address converted to an integer
 * (`TO_LWORD(p) + 2`, `TO_LWORD(r) + 4`) stored into a POINTER TO or REF_TO
 * is checked as `lw + 2` is: no narrowing to the pointee type, and no
 * "Cannot assign LWORD to REF_TO" error. Integer targets keep their
 * narrowing message; the arithmetic forms build and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
} from "../integration/test-helpers.js";

const program = (body: string): string => `PROGRAM Main
VAR x : INT := 5; a : ARRAY[0..1] OF INT := [3, 9];
  r, r2 : REF_TO INT; p, p2 : POINTER TO INT;
  di : DINT; ud : UDINT; w : WORD; lw : LWORD; li : LINT; out : INT;
END_VAR
r := REF(x); p := ADR(a[0]);
${body}
END_PROGRAM`;

const FIRST = 7;

const diagnostics = (
  body: string,
  options: CompileOptions = {},
): { errors: string[]; warnings: string[] } => {
  const r = compile(program(body), options);
  return {
    errors: r.errors.map((e) => `${e.line - FIRST + 1}: ${e.message}`),
    warnings: r.warnings.map((e) => `${e.line - FIRST + 1}: ${e.message}`),
  };
};

const LWORD_ARITH =
  "1: Arithmetic on LWORD is not allowed; convert it to an integer type first";
const NOT_REFERENCE =
  "1: An integer is not a reference; a REF_TO takes REF(...), another reference or 0";

describe("S20 item 84: address arithmetic as an integer, stored", () => {
  it("stores TO_LWORD(p) +- n into a POINTER TO as lw + n", () => {
    for (const form of [
      "p2 := TO_LWORD(p) + 2;",
      "p2 := TO_LWORD(p) - 2;",
      "p2 := (TO_LWORD(ADR(x)) + 2);",
      "p2 := TO_LWORD(r) + 4;",
      "p2 := lw + 2;",
    ]) {
      expect(diagnostics(form), form).toEqual({ errors: [], warnings: [] });
      expect(diagnostics(form, { strict: true }), form).toEqual({
        errors: [LWORD_ARITH],
        warnings: [],
      });
    }
    for (const form of ["p2 := TO_ULINT(p) + 2;", "p2 := ABS(li) + 1;"]) {
      for (const options of [{}, { strict: true }]) {
        expect(diagnostics(form, options), form).toEqual({
          errors: [],
          warnings: [],
        });
      }
    }
  });

  it("refuses a narrower result into a POINTER TO as di + n", () => {
    expect(diagnostics("p2 := TO_UDINT(p) + 2;")).toEqual({
      errors: [
        "1: An integer is not an address; a POINTER TO takes ADR(...), another pointer or 0",
      ],
      warnings: [
        "1: TO_UDINT of an address keeps only part of it: UDINT cannot hold a 64-bit address; convert to __XWORD, LWORD or ULINT to keep it",
      ],
    });
  });

  it("stores TO_LWORD(r) +- n into a REF_TO as lw + n", () => {
    for (const form of [
      "r2 := TO_LWORD(r) + 4;",
      "r2 := TO_LWORD(r) - 4;",
      "r2 := lw + 4;",
    ]) {
      expect(diagnostics(form), form).toEqual({
        errors: [],
        warnings: [NOT_REFERENCE],
      });
      expect(diagnostics(form, { strict: true }), form).toEqual({
        errors: [LWORD_ARITH, NOT_REFERENCE],
        warnings: [],
      });
      // iec-3 also refuses the POINTER TO declarations; one store error
      const iec = diagnostics(form, { dialect: "iec-3" }).errors;
      expect(
        iec.filter((e) => e.startsWith("1: ")),
        form,
      ).toEqual([NOT_REFERENCE]);
    }
  });

  it("keeps the narrowing message into an integer target", () => {
    expect(diagnostics("di := TO_LWORD(r) + 4;").warnings).toEqual([
      "1: Implicit narrowing conversion from LWORD to DINT",
    ]);
    expect(diagnostics("w := TO_LWORD(p) + 1;", { strict: true })).toEqual({
      errors: [
        LWORD_ARITH,
        "1: Implicit conversion from LWORD to WORD is not allowed; use LWORD_TO_WORD",
      ],
      warnings: [],
    });
    expect(diagnostics("ud := LWORD_TO_UDINT(TO_LWORD(r) + 4);")).toEqual({
      errors: [],
      warnings: [],
    });
  });

  describe.skipIf(!hasGpp)("built and run", () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-i84-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("offsets an address through LWORD", () => {
      const result = compile(
        program(
          "p2 := TO_LWORD(p) + 2;\nr2 := TO_LWORD(r) + 0;\nout := p2^ + r2^;",
        ),
        { headerFileName: "generated.hpp" },
      );
      expect(result.errors).toEqual([]);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "i84",
        mainCode: `int main() {
    strucpp::Program_MAIN prog;
    prog.run();
    std::cout << prog.OUT.get() << std::endl;
    return 0;
}`,
      });
      expect(stdout).toBe("14");
    });
  });
});
