// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A PROPERTY of type BIT may declare variables in its accessors; an alias of BIT keeps its default and its size, from a library too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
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

const LIBRARY = `TYPE TB : BIT; END_TYPE
TYPE TD : BIT := TRUE; END_TYPE
TYPE TD2 : TD; END_TYPE
FUNCTION FIO : INT
VAR_IN_OUT x : BOOL; END_VAR
x := NOT x; FIO := 1;
END_FUNCTION
FUNCTION_BLOCK LA_FF
VAR_OUTPUT y : BOOL := TRUE; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_A
VAR b : BIT; END_VAR
VAR_INPUT k : BIT; END_VAR
VAR ff : LA_FF; END_VAR
PROPERTY P : BIT
GET
VAR z : BOOL; END_VAR
z := b; P := z;
END_GET
SET
VAR z : BOOL; END_VAR
z := P; b := z;
END_SET
END_PROPERTY
PROPERTY Q : TD2
GET
VAR z : INT; END_VAR
z := 1;
END_GET
END_PROPERTY
PROPERTY S : BIT
GET
ff(y => S);
END_GET
END_PROPERTY
METHOD R : TD
b := b;
END_METHOD
METHOD R0 : TB
b := b;
END_METHOD
END_FUNCTION_BLOCK
TYPE ST2 : STRUCT a, b, c : TB; END_STRUCT END_TYPE
TYPE ST3 : STRUCT a, b, c : TD; END_STRUCT END_TYPE
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; f : LA_A; s : ST2; t : ST3; END_VAR
f.P := TRUE; IF f.P THEN r[0] := 1; END_IF IF f.Q THEN r[1] := 1; END_IF IF f.S THEN r[2] := 1; END_IF IF f.R() THEN r[3] := 1; END_IF IF f.R0() THEN r[4] := 1; END_IF r[5] := SIZEOF(s); IF t.a AND t.c THEN r[6] := 1; END_IF r[7] := SIZEOF(t);
END_PROGRAM
`;

describe.skipIf(!hasGpp)("BIT results and aliases (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-p-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(["the sources", "a library"])(
    "gives the same values from %s",
    (where) => {
      const libraries: StlibArchive[] = [];
      if (where === "a library") {
        const built = compileStlib([{ fileName: "LA.st", source: LIBRARY }], {
          name: "LA",
          version: "1.0.0",
          namespace: "la",
          features: FEATURES,
        });
        expect(built.errors).toEqual([]);
        libraries.push(
          loadStlibArchive(
            JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
          ),
        );
      }
      const r = compile(libraries.length > 0 ? PROGRAM : LIBRARY + PROGRAM, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        libraries,
      });
      expect(r.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `p_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 8; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("1 1 1 1 0 1 1 1");
    },
    180_000,
  );
});
