// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Initial values that name a variable declared later, or each other in a
 * cycle: a later variable's value is used, one of a cycle starts at its default.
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

const LIBRARY = `TYPE LA_S : STRUCT k : INT := 3; m : INT; END_STRUCT END_TYPE
FUNCTION LA_Tw : INT
VAR_INPUT x : INT; END_VAR
LA_Tw := 2 * x;
END_FUNCTION
FUNCTION_BLOCK LA_I
VAR_INPUT q : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_B
VAR_OUTPUT a : INT := b; b : INT := 5; c : INT := d; d : INT := c; e : STRING := g; g : STRING := 'xy'; END_VAR
VAR_OUTPUT h : INT := LA_Tw(a) + THIS^.j; j : INT := k; k : INT := 7; s : LA_S := (m := k2); k2 : INT := 8; t : LA_S := s; ar : ARRAY[0..1] OF INT := [k2, k3]; k3 : INT := 9; END_VAR
VAR_OUTPUT fi : LA_I := (q := k4); k4 : INT := 11; pn : POINTER TO INT := ADR(k5); k5 : INT := 12; y : INT := y; END_VAR
METHOD M : INT
VAR l1 : INT := l2; l2 : INT := l1; l3 : INT := l4 + l1; l4 : INT := 6; END_VAR
M := l1 + l2 + l3;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION LA_F : INT
VAR_OUTPUT a : INT := b; b : INT := a; c : INT := c; END_VAR
VAR st : LA_S := su; su : LA_S := st; ar : ARRAY[0..1] OF INT := as2; as2 : ARRAY[0..1] OF INT := ar; END_VAR
LA_F := a + b + c + st.k + ar[1];
END_FUNCTION
`;
const PROGRAM = `PROGRAM Main
VAR r : ARRAY[0..15] OF DINT; f : LA_B; x : INT := y; y : INT := z; z : INT := 4; c : INT := d; d : INT := c; i1, i2 : INT := i3; i3 : INT := 2; sx : LA_S := (k := y, m := z); w : INT := sx.k; tx : STRING := ty; ty : STRING := 'abc'; o1, o2, o3 : INT; END_VAR
r[0] := f.a; r[1] := f.c + f.d; IF f.e = 'xy' THEN r[2] := 1; END_IF r[3] := f.h; r[4] := f.s.m * 10 + f.t.k; r[5] := f.t.m; r[6] := f.ar[0] * 10 + f.ar[1]; r[7] := f.fi.q; r[8] := f.pn^; r[9] := f.y + f.M();
r[10] := LA_F(o1, o2, o3); r[11] := x + y; r[12] := c + d; r[13] := i1 + i2; r[14] := sx.k + sx.m + w; IF tx = 'abc' THEN r[15] := 1; END_IF
END_PROGRAM
`;

describe.skipIf(!hasGpp)("initial values naming other variables (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-init-"));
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
        testName: `init_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 16; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("5 0 1 17 83 8 89 11 12 6 3 8 0 4 12 1");
    },
    180_000,
  );
});
