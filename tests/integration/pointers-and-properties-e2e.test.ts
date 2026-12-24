// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * PROPERTYs reached through pointer members and THIS, references a GET binds,
 * the type of a pointer beside its target's, REFERENCE TO POINTER TO, and
 * selections of long date and time literals.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compile, compileStlib } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT: Partial<CompileOptions> = {
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};
const IEC3: Partial<CompileOptions> = { dialect: "iec-3" };

let tempDir = "";
let pchPath = "";
beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ptr-prop-"));
  if (hasGpp) pchPath = createPCH(tempDir);
});
afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

const errorsOf = (
  source: string,
  options: Partial<CompileOptions> = {},
): string[] =>
  compile(source, { headerFileName: "generated.hpp", ...options }).errors.map(
    (e) => e.message,
  );

let runs = 0;
/** The elements of `r` of PROGRAM Main after one cycle. */
const run = (
  source: string,
  options: Partial<CompileOptions> = {},
  library?: string,
): string => {
  const count = Number(/r : ARRAY\[0\.\.(\d+)\]/.exec(source)![1]) + 1;
  const libraries =
    library === undefined
      ? {}
      : {
          libraries: [
            compileStlib([{ fileName: "Lib.st", source: library }], {
              name: "Lib",
              version: "1.0.0",
              namespace: "lib",
            }).archive,
          ],
        };
  const r = compile(source, {
    headerFileName: "generated.hpp",
    ...options,
    ...libraries,
  });
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `case${runs++}`,
    mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << (long long)p.R[i];
}`,
  }).trim();
};

const F = `FUNCTION_BLOCK F VAR a : INT; END_VAR
PROPERTY PUBLIC P : INT GET P := a; END_GET SET a := P; END_SET END_PROPERTY
END_FUNCTION_BLOCK
`;

describe.skipIf(!hasGpp)(
  "The SET of a PROPERTY behind a pointer member",
  () => {
    it.each([
      ["POINTER TO", "ADR"],
      ["REF_TO", "REF"],
    ])("is called through THIS of a %s", (kind, take) => {
      expect(
        run(`${F}FUNCTION_BLOCK G VAR_INPUT p : ${kind} F; END_VAR
METHOD PUBLIC M THIS.p^.P := 7; END_METHOD
THIS.p^.P := THIS.p^.P + 1;
END_FUNCTION_BLOCK
PROGRAM Main VAR r : ARRAY[0..1] OF DINT; f1 : F; g1 : G; END_VAR
g1.p := ${take}(f1); g1.M(); r[0] := f1.P; g1(); r[1] := f1.P;
END_PROGRAM`),
      ).toBe("7 8");
    });

    it("is called through SUPER^, STRUCT members, pointers to pointers and references", () => {
      expect(
        run(
          `${F}TYPE S : STRUCT p : POINTER TO F; f : F; END_STRUCT; END_TYPE
FUNCTION_BLOCK B VAR_INPUT p : POINTER TO F; s : S; ps : POINTER TO S; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK G EXTENDS B
VAR_INPUT pp : POINTER TO POINTER TO F; rp : REFERENCE TO POINTER TO F; END_VAR
PROPERTY PUBLIC Z : POINTER TO F GET Z := p; END_GET END_PROPERTY
METHOD PUBLIC M1 SUPER^.p^.P := 1; END_METHOD
METHOD PUBLIC M2 THIS^.s.p^.P := 2; END_METHOD
METHOD PUBLIC M3 THIS^.ps^.f.P := 3; END_METHOD
METHOD PUBLIC M4 SUPER^.ps^.p^.P := 4; END_METHOD
METHOD PUBLIC M5 THIS^.pp^^.P := 5; END_METHOD
METHOD PUBLIC M6 THIS^.rp^.P := 6; END_METHOD
METHOD PUBLIC M7 THIS^.Z^.P := 7; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..6] OF DINT; f1 : F; g1 : G; s : S; pf : POINTER TO F; END_VAR
pf := ADR(f1); g1.p := pf; g1.s.p := pf; s.p := pf; g1.ps := ADR(s); g1.pp := ADR(pf); g1.rp REF= pf;
g1.M1(); r[0] := f1.P; g1.M2(); r[1] := f1.P; g1.M3(); r[2] := s.f.P;
g1.M4(); r[3] := f1.P; g1.M5(); r[4] := f1.P; g1.M6(); r[5] := f1.P;
g1.M7(); r[6] := f1.P;
END_PROGRAM`,
          TWINCAT,
        ),
      ).toBe("1 2 3 4 5 6 7");
    });

    it("takes a reference and works on a library block", () => {
      expect(
        run(
          `FUNCTION_BLOCK G EXTENDS B VAR_INPUT z : INT; END_VAR
METHOD PUBLIC N THIS.p^.P := 8; END_METHOD
METHOD PUBLIC O THIS.p^.Q REF= z; THIS.p^.Q := 9; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR r : ARRAY[0..2] OF DINT; f1 : F; g1 : G; END_VAR
g1.p := REF(f1); g1.M(); r[0] := f1.P; g1.N(); r[1] := f1.P; g1.O(); r[2] := g1.z;
END_PROGRAM`,
          {},
          `FUNCTION_BLOCK F VAR a : INT; m : REFERENCE TO INT; END_VAR
PROPERTY PUBLIC P : INT GET P := a; END_GET SET a := P; END_SET END_PROPERTY
PROPERTY PUBLIC Q : REFERENCE TO INT GET Q REF= m; END_GET SET m REF= Q; END_SET END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK B VAR_INPUT p : REF_TO F; END_VAR
METHOD PUBLIC M THIS.p^.P := 7; END_METHOD
END_FUNCTION_BLOCK`,
        ),
      ).toBe("7 8 9");
    });
  },
);
