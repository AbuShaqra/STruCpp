// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The feature differing_signatures: a PROPERTY or an inherited METHOD whose
 * types differ from the INTERFACE's, and members redeclared with another
 * result type; in the sources and in a library.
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
const OFF = FEATURES.filter((f) => f !== "+differing_signatures");

const errorsOf = (source: string, features = FEATURES): string[] =>
  compile(source, { features }).errors.map((e) => e.message);

const property = (wanted: string, own: string): string => `INTERFACE IA
PROPERTY Q : ${wanted}
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB IMPLEMENTS IA
PROPERTY Q : ${own}
GET
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;
const method = (own: string, inherited: boolean): string => `INTERFACE IA
METHOD M : INT
VAR_INPUT a : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK BA ${inherited ? "" : "IMPLEMENTS IA"}
${own}
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS BA ${inherited ? "IMPLEMENTS IA" : ""}
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;

describe("differing_signatures in the checker", () => {
  it.each([
    ["DINT", "DWORD"],
    ["STRING(255)", "STRING(80)"],
    ["LREAL", "REAL"],
  ])("takes a PROPERTY for %s of type %s with the feature only", (a, b) => {
    expect(errorsOf(property(a, b))).toEqual([]);
    expect(errorsOf(property(a, b), OFF)).toHaveLength(1);
  });

  it("refuses types with no common values", () => {
    expect(errorsOf(property("DINT", "STRING"))).toHaveLength(1);
    expect(errorsOf(property("DINT", "REAL"))).toHaveLength(1);
    expect(errorsOf(property("DINT", "POINTER TO DINT"))).toHaveLength(1);
  });

  it("takes other inputs of an inherited METHOD, not of the block's own", () => {
    const wide = "METHOD M : INT\nVAR_INPUT a : DINT; END_VAR";
    expect(errorsOf(method(wide, true))).toEqual([]);
    expect(errorsOf(method(wide, true), OFF)).toHaveLength(1);
    expect(errorsOf(method(wide, false))).toHaveLength(1);
    const result = "METHOD M : DINT\nVAR_INPUT a : INT; END_VAR";
    expect(errorsOf(method(result, true))).toHaveLength(1);
  });

  it("warns about a member redeclared with another result, an error without it", () => {
    const source = `FUNCTION_BLOCK BA
METHOD M : INT
END_METHOD
PROPERTY Q : INT
GET
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS BA
METHOD M : DINT
END_METHOD
PROPERTY Q : DINT
GET
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;
    const messages = [
      "Method 'M' of FUNCTION_BLOCK 'FB' has the result type DINT, the one it redeclares INT",
      "Property 'Q' of FUNCTION_BLOCK 'FB' has the result type DINT, the one it redeclares INT",
    ];
    const on = compile(source, { features: FEATURES });
    expect(on.errors).toEqual([]);
    expect(on.warnings.map((w) => w.message)).toEqual(
      messages.map(
        (m) => `${m}: a call through the base block runs the base's`,
      ),
    );
    expect(errorsOf(source, OFF)).toEqual(messages);
  });

  it("compares an OVERRIDE through aliases, except under iec-3", () => {
    const source = `TYPE AI : INT; END_TYPE
FUNCTION_BLOCK BA
METHOD M : INT
VAR_INPUT a : INT; END_VAR
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS BA
METHOD OVERRIDE M : AI
VAR_INPUT a : AI; END_VAR
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR f : FB; END_VAR
f();
END_PROGRAM
`;
    expect(errorsOf(source)).toEqual([]);
    expect(
      compile(source, { dialect: "iec-3" }).errors.map((e) => e.message),
    ).toEqual([
      "Method 'M' in 'FB' has different signature than parent method in 'BA'. Expected: (INT) : INT, got: (AI) : AI.",
    ]);
  });
});

const CASES: Array<[string, string, string, number, string]> = [
  [
    "blocks that differ from two interfaces, and derived ones",
    `INTERFACE LA_I0
PROPERTY Q : DINT
GET
END_GET
SET
END_SET
END_PROPERTY
END_INTERFACE
INTERFACE LA_IA EXTENDS LA_I0
METHOD M : INT
VAR_INPUT a : INT; b : STRING(10); END_VAR
VAR_IN_OUT c : INT; END_VAR
END_METHOD
END_INTERFACE
INTERFACE LA_IB
PROPERTY Q : INT
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK LA_BA
VAR v : DWORD; END_VAR
METHOD M : INT
VAR_INPUT a : DINT; b : STRING(20); END_VAR
VAR_IN_OUT c : INT; END_VAR
c := c + 1; M := TO_INT(a) * 10 + LEN(b);
END_METHOD
PROPERTY Q : DWORD
GET
Q := v;
END_GET
SET
v := Q + 1;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_BD EXTENDS LA_BA IMPLEMENTS LA_IA, LA_IB
END_FUNCTION_BLOCK
`,
    `FUNCTION_BLOCK BE EXTENDS LA_BD
METHOD M : INT
VAR_INPUT a : DINT; b : STRING(20); END_VAR
VAR_IN_OUT c : INT; END_VAR
M := SUPER^.M(a, b, c) + 1000;
END_METHOD
PROPERTY Q : DWORD
GET
Q := SUPER^.Q + 100;
END_GET
SET
SUPER^.Q := Q + 1;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK BF EXTENDS LA_BA IMPLEMENTS LA_IA
METHOD M : INT
VAR_INPUT a : INT; b : STRING(10); END_VAR
VAR_IN_OUT c : INT; END_VAR
M := a;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION USE1 : DINT
VAR_INPUT i : LA_I0; END_VAR
i.Q := i.Q + 1; USE1 := i.Q;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..10] OF DINT; d : LA_BD; e : BE; f : BF; i : LA_IA; ib : LA_IB; c : INT; pe : POINTER TO LA_BD; END_VAR
i := d; r[0] := i.M(4, 'abc', c); r[1] := c; r[2] := USE1(d); ib := d; r[3] := ib.Q;
i := e; r[4] := i.M(4, 'abc', c); i.Q := 5; r[5] := i.Q; ib := e; r[6] := ib.Q; pe := ADR(e); r[7] := TO_DINT(pe^.Q);
i := f; r[8] := i.M(6, 'x', c); i.Q := 2; r[9] := f.Q; f.Q := 8; r[10] := i.Q;
END_PROGRAM
`,
    11,
    "43 1 2 2 1043 107 107 107 6 3 9",
  ],
  [
    "a getter redeclared below a block that differs",
    `INTERFACE LA_IA
PROPERTY Q : DINT
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK LA_BA
VAR v : DWORD := 3; END_VAR
PROPERTY Q : DWORD
GET
Q := v;
END_GET
END_PROPERTY
METHOD Rd : DWORD
Rd := THIS^.Q;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK LA_C IMPLEMENTS LA_IA
PROPERTY Q : DINT
GET
Q := 9;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`,
    `FUNCTION_BLOCK BD EXTENDS LA_BA IMPLEMENTS LA_IA
END_FUNCTION_BLOCK
FUNCTION_BLOCK BE EXTENDS BD
PROPERTY Q : DWORD
GET
Q := SUPER^.Q + 100;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK BG EXTENDS LA_C
PROPERTY Q : DINT
GET
Q := SUPER^.Q + 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; d : BD; e : BE; g : BG; i : LA_IA; pa : POINTER TO LA_BA; END_VAR
i := d; r[0] := i.Q; i := e; r[1] := i.Q; pa := ADR(e); r[2] := TO_DINT(pa^.Q); r[3] := TO_DINT(e.Rd()); r[4] := TO_DINT(e.Q); i := g; r[5] := i.Q;
END_PROGRAM
`,
    6,
    "3 103 103 103 103 10",
  ],
  [
    "a copied block and a METHOD with another result",
    `INTERFACE LB_IA
PROPERTY Q : DINT
GET
END_GET
END_PROPERTY
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK LB_BA IMPLEMENTS LB_IA
VAR_INPUT v : INT := 3; END_VAR
VAR p : POINTER TO INT := ADR(v); END_VAR
PROPERTY Q : INT
GET
Q := p^;
END_GET
END_PROPERTY
METHOD M : INT
M := 5;
END_METHOD
END_FUNCTION_BLOCK
`,
    `FUNCTION_BLOCK BH EXTENDS LB_BA
METHOD M : DINT
M := 70000;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; a : LB_BA; b : LB_BA; h : BH; i : LB_IA; s : ARRAY[0..1] OF LB_BA; END_VAR
a.v := 8; b := a; a.v := 9; i := b; r[0] := i.Q; r[1] := b.Q + 1; r[2] := h.M(); i := h; r[3] := i.M(); r[4] := i.Q * 2; r[5] := s[1].Q;
END_PROGRAM
`,
    6,
    "8 9 70000 5 6 3",
  ],
];

describe.skipIf(!hasGpp)("differing_signatures at run time (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  let runs = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-signatures-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(
    CASES.flatMap((c) => [
      [c[0], "in the sources", c] as const,
      [c[0], "with a library", c] as const,
    ]),
  )(
    "runs %s %s",
    (_name, where, [, declarations, source, count, values]) => {
      const libraries: StlibArchive[] = [];
      if (where === "with a library") {
        const built = compileStlib(
          [{ fileName: "LA.st", source: declarations }],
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
      const r = compile(libraries.length > 0 ? source : declarations + source, {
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
        testName: `signatures_${runs++}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe(values);
    },
    180_000,
  );
});
