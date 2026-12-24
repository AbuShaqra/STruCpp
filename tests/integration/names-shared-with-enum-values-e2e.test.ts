// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A name that is a value of an enumeration and also a library's global or a
 * FUNCTION: `LIB.x` is the global, the bare name of a FUNCTION the value.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const LIBRARY =
  "VAR_GLOBAL LK : INT := 7; LB : FB9; END_VAR VAR_GLOBAL CONSTANT LC : INT := 8; END_VAR FUNCTION LF : INT LF := 3; END_FUNCTION FUNCTION_BLOCK FB9 VAR_OUTPUT q : INT := 4; END_VAR METHOD M : INT M := 6; END_METHOD END_FUNCTION_BLOCK";
const ONE = "TYPE UB : (b0, LK, LC, LB); UD : (d0, LF); END_TYPE\n";
const TWO =
  "TYPE UB : (b0, LK, LC, LB); UD : (d0, LF); UX : (x0, x1, LK, LC, LF); END_TYPE\n";
const OWN = "FUNCTION LF : INT LF := 3; END_FUNCTION\n";
const RESULT =
  "FUNCTION LF : UD VAR y : UD; END_VAR LF := d0; y := LF; IF y = d0 THEN LF := UD.LF; END_IF IF LF <> d0 THEN y := LF; LF := y; END_IF END_FUNCTION\n";

const main = (declarations: string, body: string): string =>
  `PROGRAM Main VAR r : ARRAY[0..7] OF DINT; ${declarations} END_VAR ${body} END_PROGRAM\n`;

describe("names shared with enumeration values", () => {
  let archive: StlibArchive;
  let dir = "";
  let pch = "";
  beforeAll(() => {
    archive = compileStlib([{ fileName: "LG.st", source: LIBRARY }], {
      name: "LG",
      version: "1.0.0",
      namespace: "LG",
      features: FEATURES,
    }).archive;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-shared-names-"));
    if (hasGpp) pch = createPCH(dir);
  });
  afterAll(() => {
    if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (name: string, source: string, count: number): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      features: FEATURES,
      libraries: [archive],
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W+/g, "_"),
      mainCode: `int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i].get();
}`,
    }).trim();
  };

  describe.skipIf(!hasGpp).each([
    ["one enumeration", ONE],
    ["two enumerations", TWO],
  ])("%s (g++)", (title, types) => {
    it("a library's global behind its library's name", () => {
      expect(
        run(
          `${title} global`,
          types +
            main(
              "x : INT := LG.LC; a : ARRAY[0..LG.LC] OF INT; p : POINTER TO INT;",
              "r[0] := LG.LK; LG.LK := 5; r[1] := LG.LK + 1; p := ADR(LG.LK); r[2] := p^; r[3] := x; CASE x OF LG.LC: r[4] := SIZEOF(a); END_CASE r[5] := LG.LB.q; r[6] := LG.LB.M(); LG.LB();",
            ),
          7,
        ),
      ).toBe("7 6 5 8 18 4 6");
    });

    it.each([
      ["a library", ""],
      ["the program", OWN],
    ])("the value beside a FUNCTION of %s", (owner, own) => {
      expect(
        run(
          `${title} function ${owner}`,
          own +
            types +
            main(
              "y : UD := LF;",
              "r[0] := y; y := d0; y := LF; r[1] := y; r[2] := LF();",
            ),
          3,
        ),
      ).toBe("1 1 3");
    });

    it("a FUNCTION's own result", () => {
      expect(
        run(`${title} result`, types + RESULT + main("", "r[0] := LF();"), 1),
      ).toBe("1");
    });
  });

  it.each([
    ["the default", {}],
    ["iec-3", { dialect: "iec-3" }],
    ["TwinCAT", { features: FEATURES }],
  ])(
    "the target settles a value of two enumerations and a FUNCTION: %s",
    (_dialect, options) => {
      const types = "TYPE U1 : (Red, LF); U2 : (zz, yy, LF); END_TYPE\n" + OWN;
      const stores = compile(
        types +
          main(
            "v : U1; w : U2; x : U2 := LF; y : ARRAY[0..1] OF U2 := [LF, zz];",
            "v := LF; w := LF;",
          ),
        options,
      );
      expect([...stores.errors, ...stores.warnings]).toEqual([]);
      const label = compile(
        types + main("w : U2;", "CASE w OF LF: w := zz; END_CASE"),
        options,
      );
      expect(label.errors.map((e) => e.message)).toEqual([
        "Ambiguous enum member 'LF' — qualify as 'U1' or 'U2'",
      ]);
    },
  );

  it("a value of two enumerations is refused where no type settles it", () => {
    for (const own of ["", OWN]) {
      const { errors } = compile(own + TWO + main("", "r[0] := LF;"), {
        features: FEATURES,
        libraries: [archive],
      });
      expect(errors.map((e) => e.message)).toEqual([
        "Ambiguous enum member 'LF' — qualify as 'UD' or 'UX'",
      ]);
    }
  });
});
