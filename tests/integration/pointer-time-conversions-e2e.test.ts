// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** `TO_DT(p)`, `TO_LTIME(p)` ... of a POINTER TO convert its address (pointer_time_conversions, g++). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TARGETS = ["TIME", "LTIME", "DATE", "DT", "TOD", "LDATE", "LDT", "LTOD"];
const TYPES = `TYPE Bytes : POINTER TO BYTE; Any : STRUCT pValue : POINTER TO BYTE; END_STRUCT; END_TYPE
`;
const FORMS = ["p", "s.pValue", "q", "p + 8", "(p)", "ADR(b)"];

const program = (target: string, form: string): string => `${TYPES}PROGRAM Main
VAR p : POINTER TO BYTE; q : Bytes; s : Any; b : BYTE; r : REF_TO BYTE; v, w : ${target}; same : BOOL; END_VAR
p := ADR(b); q := p; s.pValue := p;
v := TO_${target}(${form});
w := TO_${target}(TO_LWORD(${form}));
same := v = w;
END_PROGRAM
`;
const message = (target: string, type = "POINTER TO BYTE"): string =>
  `'TO_${target}' cannot convert an address, got ${type}: write '^' after the pointer to convert what it points to`;

describe("pointer_time_conversions", () => {
  it.each(TARGETS)("accepts TO_%s of a pointer with a warning", (target) => {
    const result = compile(program(target, "s.pValue"), TWINCAT_PROFILE);
    expect(result.errors).toEqual([]);
    expect(result.warnings.map((w) => w.message)).toEqual([
      `'TO_${target}' converts the address itself, got POINTER TO BYTE: write '^' after the pointer to convert what it points to, or write TO_${target}(TO_LWORD(...)) if the address is meant`,
    ]);
  });

  it.each(TARGETS)("refuses TO_%s of a pointer without it", (target) => {
    for (const options of [
      {},
      { ...TWINCAT_PROFILE, features: ["-pointer_time_conversions"] },
    ]) {
      expect(
        compile(program(target, "p"), options).errors.map((e) => e.message),
      ).toEqual([message(target)]);
    }
  });

  it("is off under iec-3", () => {
    const { errors } = compile(program("DT", "p"), { dialect: "iec-3" });
    expect(errors.map((e) => e.message)).toContain(message("DT"));
  });

  it("refuses a REF_TO in the TwinCAT set too", () => {
    const { errors } = compile(program("DT", "r"), TWINCAT_PROFILE);
    expect(errors.map((e) => e.message)).toContain(
      message("DT", "REF_TO BYTE"),
    );
  });
});

describe.skipIf(!hasGpp)("the converted address", () => {
  let dir: string;
  let pchPath: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-pointer-time-"));
    pchPath = createPCH(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("is what the conversion of its LWORD gives", () => {
    const vars: string[] = [];
    const body: string[] = [];
    for (const target of TARGETS) {
      FORMS.forEach((form, i) => {
        const x = `${target}${i}`;
        vars.push(`v${x}, w${x} : ${target};`);
        body.push(
          `v${x} := TO_${target}(${form}); w${x} := TO_${target}(TO_LWORD(${form})); IF v${x} = w${x} THEN n := n + 1; END_IF;`,
        );
      });
    }
    const source = `${TYPES}PROGRAM Main
VAR p : POINTER TO BYTE; q : Bytes; s : Any; b : BYTE; n : INT; ${vars.join(" ")} END_VAR
p := ADR(b); q := p; s.pValue := p; n := 0;
${body.join("\n")}
END_PROGRAM
`;
    const result = compile(source, {
      headerFileName: "generated.hpp",
      ...TWINCAT_PROFILE,
    });
    expect(result.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir: dir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: "pointer_time",
      mainCode:
        "int main() { static strucpp::Program_MAIN p; p.run(); std::cout << p.N.get() << ' ' << (p.VLTIME0.get() != 0); }",
    });
    expect(out.trim()).toBe(`${TARGETS.length * FORMS.length} 1`);
  });
});
