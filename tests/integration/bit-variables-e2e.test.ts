// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The feature bit_variables: BIT as the type of a FUNCTION_BLOCK's variables
 * and of METHOD and PROPERTY results. Refusals, a library, and g++ runs.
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

const errorsOf = (
  source: string,
  options: { features?: string[]; dialect?: string } = { features: FEATURES },
): string[] => compile(source, options).errors.map((e) => e.message);

const block = (declarations: string, body = ""): string =>
  `FUNCTION FIO : INT
VAR_IN_OUT x : BOOL; END_VAR
END_FUNCTION
FUNCTION FO : INT
VAR_OUTPUT o : BOOL; END_VAR
o := TRUE;
END_FUNCTION
FUNCTION_BLOCK FB
${declarations}
${body}
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;

const ELSEWHERE =
  "BIT is allowed only as the type of a STRUCT or UNION member, a FUNCTION_BLOCK's VAR, VAR_INPUT or VAR_OUTPUT, or a METHOD or PROPERTY result";

describe("BIT variables in the checker", () => {
  it.each([
    "VAR b : BIT; END_VAR",
    "VAR b, c : BIT := TRUE; END_VAR",
    "VAR_INPUT b : BIT; END_VAR",
    "VAR_OUTPUT b : BIT; END_VAR",
    "VAR CONSTANT b : BIT := TRUE; END_VAR",
    "VAR RETAIN b : BIT; END_VAR",
    "METHOD M : BIT\nEND_METHOD",
    "PROPERTY P : BIT\nGET\nP := TRUE;\nEND_GET\nEND_PROPERTY",
  ])("takes %s with bit_variables only", (declarations) => {
    expect(errorsOf(block(declarations))).toEqual([]);
    const off = errorsOf(block(declarations), {
      features: FEATURES.filter((f) => f !== "+bit_variables"),
    });
    expect(off.length).toBeGreaterThan(0);
    for (const message of off) {
      expect(message).toMatch(
        /^BIT as (a FUNCTION_BLOCK variable|the result of a METHOD or PROPERTY) needs the feature bit_variables/,
      );
    }
    expect(errorsOf(block(declarations), { dialect: "iec-3" })).not.toEqual([]);
    expect(errorsOf(block(declarations), {})).not.toEqual([]);
  });

  it.each([
    "VAR_IN_OUT b : BIT; END_VAR",
    "VAR_TEMP b : BIT; END_VAR",
    "VAR b : ARRAY[0..1] OF BIT; END_VAR",
    "VAR b : POINTER TO BIT; END_VAR",
    "METHOD M : INT\nVAR b : BIT; END_VAR\nEND_METHOD",
    "METHOD M : INT\nVAR_INPUT b : BIT; END_VAR\nEND_METHOD",
  ])("refuses %s", (declarations) => {
    expect(errorsOf(block(declarations))).toContain(ELSEWHERE);
  });

  it("refuses BIT in a PROGRAM, a FUNCTION and a GVL, by an alias too", () => {
    expect(
      errorsOf(`TYPE AL : BIT; END_TYPE
VAR_GLOBAL g : AL; END_VAR
FUNCTION F : INT
VAR b : BIT; END_VAR
END_FUNCTION
PROGRAM Main
VAR b : AL; END_VAR
b := g; F();
END_PROGRAM
`),
    ).toEqual([ELSEWHERE, ELSEWHERE, ELSEWHERE]);
  });

  it("refuses to bind a BIT by reference and warns about its address", () => {
    const vars = "VAR b : BIT; rf : REFERENCE TO BOOL; END_VAR";
    expect(errorsOf(block(vars, "rf REF= b;"))).toEqual([
      "REF= cannot bind to the BIT variable B: a BIT has no address of its own; copy it to a BOOL variable first",
    ]);
    expect(errorsOf(block(vars, "FIO(b);"))).toEqual([
      "VAR_IN_OUT 'x' cannot be bound to the BIT variable B: a BIT has no address of its own; copy it to a BOOL variable first",
    ]);
    const r = compile(
      block("VAR b : BIT; p : POINTER TO BOOL; END_VAR", "p := ADR(b);"),
      { features: FEATURES },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([
      "ADR() of the BIT B gives the address of the byte that holds it",
    ]);
  });
});

const LIBRARY = `TYPE AL : BIT; END_TYPE
TYPE ST : STRUCT a : BIT; b : AL; w : INT; END_STRUCT END_TYPE
FUNCTION FO : INT
VAR_OUTPUT o : BOOL; END_VAR
o := TRUE;
END_FUNCTION
INTERFACE IB
METHOD Get : BIT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IB
VAR_INPUT i : BIT; END_VAR
VAR_OUTPUT q : BIT; END_VAR
VAR b : AL := TRUE; c, d : BIT; n : INT; END_VAR
METHOD Get : BIT
Get := b AND NOT c;
END_METHOD
PROPERTY P : BIT
GET
P := d;
END_GET
SET
d := P;
END_SET
END_PROPERTY
q := NOT i; c := i; b S= i; FO(o => d);
END_FUNCTION_BLOCK
`;
const USE = `FUNCTION_BLOCK FD EXTENDS FB
VAR e : BIT; END_VAR
SUPER^(); e := q XOR d; n := BOOL_TO_INT(e);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..8] OF INT; f : FB; g : FD; x : BOOL; s : ST; ib : IB; END_VAR
r[0] := BOOL_TO_INT(f.Get());
f(i := TRUE, q => x); r[1] := BOOL_TO_INT(x); r[2] := BOOL_TO_INT(f.Get()); r[3] := BOOL_TO_INT(f.P);
f.P := FALSE; r[4] := BOOL_TO_INT(f.P);
g(i := FALSE, q => s.b); r[5] := BOOL_TO_INT(s.b); r[6] := BOOL_TO_INT(s.a);
g(i := s.b); r[7] := BOOL_TO_INT(g.q); ib := g; r[8] := BOOL_TO_INT(ib.Get());
END_PROGRAM
`;

describe.skipIf(!hasGpp)("BIT variables at run time (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-bitvars-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(["in the sources", "from a library"])(
    "reads and writes them %s",
    (where) => {
      const libraries: StlibArchive[] = [];
      if (where === "from a library") {
        const built = compileStlib(
          [
            {
              fileName: "LA.st",
              source: LIBRARY,
            },
          ],
          {
            name: "LA",
            version: "1.0.0",
            namespace: "la",
            features: FEATURES,
          },
        );
        expect(built.errors).toEqual([]);
        libraries.push(
          loadStlibArchive(
            JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
          ),
        );
      }
      const r = compile(libraries.length > 0 ? USE : LIBRARY + USE, {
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
        testName: `bitvars_${libraries.length}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < 9; i++) std::cout << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe("100101000");
    },
    180_000,
  );
});
