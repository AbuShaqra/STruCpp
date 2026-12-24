// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The vendor forms with a feature of their own run with the values their
 * standard spellings give, and the bundled libraries build and load under iec-3.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibFromFile } from "../../src/node/library-loader.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const LIBS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../libs",
);

const VENDOR = `TYPE E1 : (Aa, Bb, Cc); END_TYPE
TYPE EV : (V1 := E1#Bb + 5, V2); END_TYPE
FUNCTION F : INT;
VAR_INPUT a : INT; END_VAR
F := a * 2;
END_FUNCTION
PROGRAM Main;
VAR PERSISTENT p1 : INT := 4; END_VAR
VAR
  c : CTU;
  a, b, d : INT;
  r : REF_TO INT;
  w : __XWORD;
  arr : ARRAY[0..E1#Bb + 1] OF INT;
  out : ARRAY[0..9] OF INT;
END_VAR
a := b := d := F(a := p1);
out[0] := a + b + d;
c(CU := TRUE, RESET := FALSE, PV := 1);
out[1] := c.CV;
c(CU := FALSE, RESET := TRUE);
out[2] := c.CV;
out[3] := LEN(STR := 'abc');
b := 77;
MEMCPY(REF(a), REF(b), 2);
out[4] := a;
r := REF_LINK(d);
r^ := 9;
out[5] := d;
w := 5;
out[6] := TO_INT(SIZEOF(w));
arr[2] := 3;
out[7] := arr[2];
out[8] := TO_INT(EV#V2);
END_PROGRAM
`;

const STANDARD = `TYPE COLOR : INT (Red := 1, Blue := 4, White := Red OR Blue); END_TYPE
PROGRAM Main
VAR RETAIN p1 : INT := 4; END_VAR
VAR
  c : CTU;
  out : ARRAY[0..9] OF INT;
END_VAR
;
out[0] := p1;
c(CU := TRUE, R := FALSE, PV := 1);
out[1] := c.CV;
c(CU := FALSE, R := TRUE);
out[2] := c.CV;
out[3] := LEN(IN := 'abc');
IF White = COLOR#White THEN out[4] := 5; END_IF;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("vendor form switches: g++ e2e", () => {
  let dir: string;
  let pch: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vendor-forms-"));
    pch = createPCH(dir);
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (
    name: string,
    source: string,
    options: Parameters<typeof compile>[1],
  ): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      libraries: [
        loadStlibFromFile(path.join(LIBS, "iec-standard-fb.stlib")),
        loadStlibFromFile(path.join(LIBS, "oscat-basic.stlib")),
        loadStlibFromFile(path.join(LIBS, "additional-function-blocks.stlib")),
      ],
      ...options,
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN prog;
  prog.run();
  for (int i = 0; i < 9; ++i) std::cout << (int)prog.OUT[i] << " ";
}
`,
    }).trim();
  };

  it("runs the vendor forms by default", () => {
    expect(run("vendor", VENDOR, {})).toBe("24 1 0 3 77 9 8 3 7");
  });

  it("runs the standard's forms under iec-3 with the bundled libraries", () => {
    expect(run("standard", STANDARD, { dialect: "iec-3" })).toBe(
      "4 1 0 3 5 0 0 0 0",
    );
  });
});

describe("the bundled hand-written libraries under iec-3", () => {
  for (const name of ["iec-standard-fb", "additional-function-blocks"]) {
    it(`${name} uses none of the vendor forms`, () => {
      const folder = path.join(LIBS, "sources", name);
      const config = JSON.parse(
        fs.readFileSync(path.join(folder, "library.json"), "utf-8"),
      ) as { name: string; version: string; namespace: string };
      const sources = fs
        .readdirSync(folder)
        .filter((f) => f.endsWith(".st"))
        .map((f) => ({
          fileName: f,
          source: fs.readFileSync(path.join(folder, f), "utf-8"),
        }));
      const result = compileStlib(sources, { ...config, dialect: "iec-3" });
      // iec-3 refuses the internal names of its word counters
      expect(
        result.errors
          .map((e) => e.message)
          .filter((m) => !m.includes("two consecutive underscores")),
      ).toEqual([]);
    });
  }
});
