// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A global of a named list with the name of an enumeration value, and SIZEOF
 * of a variable in a bound.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

type Source = { fileName: string; source: string };

/** Title, other files, program, printed `r`. */
const RUNS: Array<[string, Source[], string, string]> = [
  [
    "the variable and the value, qualified",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := E_N.ddd + GVL_N.ddd * 10;
END_PROGRAM
`,
    "52",
  ],
  [
    "a store into the variable",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
GVL_N.ddd := 7; r[0] := GVL_N.ddd;
END_PROGRAM
`,
    "7",
  ],
  [
    "the enumeration's own default",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; e : E_N; END_VAR
r[0] := e;
END_PROGRAM
`,
    "2",
  ],
  [
    "the list's own use of the name",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := GVL_N.k;
END_PROGRAM
`,
    "6",
  ],
  [
    "a local of the name",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; ddd : INT := 8; END_VAR
r[0] := ddd;
END_PROGRAM
`,
    "8",
  ],
  [
    "both in one statement",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; e : E_N := E_N.ddd; END_VAR
IF e = E_N.ddd THEN r[0] := GVL_N.ddd; END_IF
END_PROGRAM
`,
    "5",
  ],
  [
    "a bound in the list",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL CONSTANT ddd : INT := 5; zz, eee, yy : INT := 3; END_VAR
VAR_GLOBAL q1 : ARRAY[0..ddd] OF INT; k2 : E_N := eee; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee, fff := ddd + 4) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := SIZEOF(GVL_N.q1);
END_PROGRAM
`,
    "12",
  ],
  [
    "a qualified bound",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL CONSTANT ddd : INT := 5; zz, eee, yy : INT := 3; END_VAR
VAR_GLOBAL q1 : ARRAY[0..ddd] OF INT; k2 : E_N := eee; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee, fff := ddd + 4) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..GVL_N.ddd] OF INT; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    "12",
  ],
  [
    "an enumeration's value stored in the list",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL CONSTANT ddd : INT := 5; zz, eee, yy : INT := 3; END_VAR
VAR_GLOBAL q1 : ARRAY[0..ddd] OF INT; k2 : E_N := eee; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee, fff := ddd + 4) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := GVL_N.k2;
END_PROGRAM
`,
    "3",
  ],
  [
    "a value made from an earlier one",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL CONSTANT ddd : INT := 5; zz, eee, yy : INT := 3; END_VAR
VAR_GLOBAL q1 : ARRAY[0..ddd] OF INT; k2 : E_N := eee; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee, fff := ddd + 4) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := E_N.fff;
END_PROGRAM
`,
    "6",
  ],
  [
    "one of three names of a declaration",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL CONSTANT ddd : INT := 5; zz, eee, yy : INT := 3; END_VAR
VAR_GLOBAL q1 : ARRAY[0..ddd] OF INT; k2 : E_N := eee; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee, fff := ddd + 4) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := GVL_N.zz + GVL_N.yy * 10 + GVL_N.eee * 100;
END_PROGRAM
`,
    "333",
  ],
  [
    "qualified CASE labels",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL CONSTANT ddd : INT := 5; zz, eee, yy : INT := 3; END_VAR
VAR_GLOBAL q1 : ARRAY[0..ddd] OF INT; k2 : E_N := eee; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee, fff := ddd + 4) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; e : E_N := E_N.eee; END_VAR
CASE e OF E_N.ddd: r[0] := 1; E_N.eee: r[0] := 2; END_CASE
END_PROGRAM
`,
    "2",
  ],
  [
    "SIZEOF of an ARRAY variable in a bound",
    [],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; v : ARRAY[0..2] OF INT; a : ARRAY[1..SIZEOF(v)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    "6",
  ],
  [
    "SIZEOF of a global with a constant bound",
    [],
    `VAR_GLOBAL CONSTANT GK : INT := 4; END_VAR VAR_GLOBAL gv : ARRAY[0..GK] OF INT; END_VAR PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[1..SIZEOF(gv)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    "10",
  ],
  [
    "SIZEOF of a STRUCT variable",
    [],
    `TYPE SX : STRUCT d : DINT; b : BOOL; END_STRUCT END_TYPE PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; v : SX; a : ARRAY[1..SIZEOF(v)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    "8",
  ],
  [
    "SIZEOF of a constant",
    [],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[1..SIZEOF(C)] OF BYTE; END_VAR VAR CONSTANT C : DINT := 1; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    "4",
  ],
  [
    "SIZEOF of a variable that hides a TYPE",
    [],
    `TYPE SX : STRUCT d : DINT; b : BOOL; END_STRUCT END_TYPE PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; SX : INT; a : ARRAY[1..SIZEOF(SX)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    "2",
  ],
  [
    "a constant of the list set from the enumeration",
    [],
    `TYPE E : (Idle := 1, Run := 3); END_TYPE
TYPE ST_K : STRUCT f : E := GVL.K; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT Run : INT := 7; K : E := Run; END_VAR
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; b : ARRAY[1..GVL.K] OF INT; s : ST_K; END_VAR
r[0] := SIZEOF(b); r[1] := s.f; r[2] := GVL.Run;
END_PROGRAM
`,
    "6 3 7",
  ],
  [
    "a type, its value and a global of one name",
    [],
    `VAR_GLOBAL CONSTANT Drives : UINT := 5; END_VAR
TYPE Drives : UINT (Drives := 0, Drives_Servo := Drives + 010000) END_TYPE
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; d : Drives; END_VAR
d := Drives#Drives_Servo; r[0] := d; r[1] := GVL.Drives; d := Drives.Drives_Servo; r[2] := d;
END_PROGRAM
`,
    "10000 5 10000",
  ],
  [
    "SIZEOF of a variable as a STRING length",
    [],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; v : DINT; a : STRING(SIZEOF(v)); END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    "5",
  ],
];

/** Title, other files, program, errors. */
const REFUSED: Array<[string, Source[], string, string[]]> = [
  [
    "bare",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := ddd;
END_PROGRAM
`,
    [
      "'ddd' is a variable of GVL_N and a value of E_N; qualify it as GVL_N.DDD or E_N.DDD",
    ],
  ],
  [
    "bare enum",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; e : E_N; END_VAR
e := ddd;
END_PROGRAM
`,
    [
      "'ddd' is a variable of GVL_N and a value of E_N; qualify it as GVL_N.DDD or E_N.DDD",
    ],
  ],
  [
    "case",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; e : E_N; n : INT; END_VAR
CASE e OF ddd: r[0] := 1; ELSE r[0] := 2; END_CASE
END_PROGRAM
`,
    [
      "'ddd' is a variable of GVL_N and a value of E_N; qualify it as GVL_N.DDD or E_N.DDD",
    ],
  ],
  [
    "dot",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := .ddd;
END_PROGRAM
`,
    [
      "'ddd' is a variable of GVL_N and a value of E_N; qualify it as GVL_N.DDD or E_N.DDD",
    ],
  ],
  [
    "vext",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `FUNCTION FX : INT VAR_EXTERNAL ddd : INT; END_VAR FX := ddd; END_FUNCTION PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := FX();
END_PROGRAM
`,
    [
      "VAR_EXTERNAL 'ddd' in function 'FX' names a variable of qualified-only global variable list 'GVL_N'; access it as GVL_N.ddd instead",
    ],
  ],
  [
    "two lists",
    [
      {
        fileName: "G1.st",
        source: `VAR_GLOBAL ddd : INT := 5; k : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "G2.st",
        source: `VAR_GLOBAL ddd : INT := 5; k7 : INT := ddd + 1; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
r[0] := ddd;
END_PROGRAM
`,
    [
      "'ddd' is a variable of G1 and G2 and a value of E_N; qualify it as G1.DDD or G2.DDD or E_N.DDD",
    ],
  ],
  [
    "c bound bare",
    [
      {
        fileName: "GVL_N.st",
        source: `VAR_GLOBAL CONSTANT ddd : INT := 5; zz, eee, yy : INT := 3; END_VAR
VAR_GLOBAL q1 : ARRAY[0..ddd] OF INT; k2 : E_N := eee; END_VAR
`,
      },
      {
        fileName: "E_N.st",
        source: `TYPE E_N : (ddd := 2, eee, fff := ddd + 4) := ddd; END_TYPE
TYPE SX : STRUCT m : INT; END_STRUCT END_TYPE
`,
      },
    ],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[0..ddd] OF INT; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    [
      "The bounds of an ARRAY must be integer constants: 'ddd' is not a constant",
    ],
  ],
  [
    "so self",
    [],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[1..SIZEOF(a)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    [
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(A) is not known here",
    ],
  ],
  [
    "so self g",
    [],
    `VAR_GLOBAL ga : ARRAY[1..SIZEOF(ga)] OF BYTE; END_VAR PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : BYTE; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    [
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(GA) is not known here",
    ],
  ],
  [
    "so pair g",
    [],
    `VAR_GLOBAL ga : ARRAY[1..SIZEOF(gb)] OF BYTE; gb : ARRAY[1..SIZEOF(ga)] OF BYTE; END_VAR PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : BYTE; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    [
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(GB) is not known here",
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(GA) is not known here",
    ],
  ],
  [
    "so fb",
    [],
    `FUNCTION_BLOCK FX END_FUNCTION_BLOCK PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; v : FX; a : ARRAY[1..SIZEOF(v)] OF BYTE; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    [
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(V) is not known here",
    ],
  ],
  [
    "so later",
    [],
    `PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; a : ARRAY[1..SIZEOF(v)] OF BYTE; v : ARRAY[0..K] OF INT; END_VAR VAR CONSTANT K : INT := 3; END_VAR
r[0] := SIZEOF(a);
END_PROGRAM
`,
    [
      "The bounds of an ARRAY must be integer constants: the size of SIZEOF(V) is not known here",
    ],
  ],
];

describe("names and sizes that are refused", () => {
  it.each(REFUSED)("%s", (_title, additionalSources, source, messages) => {
    const r = compile(source, {
      features: FEATURES,
      fileName: "main.st",
      additionalSources,
    });
    expect(r.errors.map((e) => e.message)).toEqual(messages);
  });
  it("keeps the name refused in iec-3, which has no named lists", () => {
    const [, additionalSources, source] = RUNS[0]!;
    const r = compile(source, {
      dialect: "iec-3",
      fileName: "main.st",
      additionalSources,
    });
    expect(r.errors.map((e) => e.message)).toContain(
      "Symbol 'ddd' already defined in scope 'global'",
    );
  });
});

describe.skipIf(!hasGpp)(
  "names of globals and enumeration values (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-names-"));
      pchPath = createPCH(tempDir);
    }, 120_000);
    afterAll(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it.each(RUNS)("%s", (title, additionalSources, source, expected) => {
      const result = compile(source, {
        features: FEATURES,
        headerFileName: "generated.hpp",
        fileName: "GVL.st",
        additionalSources,
      });
      expect(result.errors.map((e) => e.message)).toEqual([]);
      const count = expected.split(" ").length;
      const out = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: `t_${title.replace(/\W/g, "_")}`,
        mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
      });
      expect(out.trim()).toBe(expected);
    });
  },
);
