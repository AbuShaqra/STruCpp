// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Function block calls through a PROPERTY of type REFERENCE TO, member access through a library block's REFERENCE TO input, and ACTIONs over a library's METHODs.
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

interface Case {
  name: string;
  libraries: Record<string, string>;
  program: string;
  /** The source of a global variable list GVL. */
  globalList?: string;
  expected: string;
}

const CASES: Case[] = [
  {
    name: "calls a block through its own PROPERTY",
    libraries: {},
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
Cfg(i := 4); t := Cfg.o;
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FH; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "calls it through THIS^",
    libraries: {},
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
THIS^.Cfg(i := 4); t := c.o;
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FH; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "captures an output of the called block",
    libraries: {},
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
Cfg(i := 4, o => t);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FH; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "checks the reference a PROPERTY returns through THIS^",
    libraries: {},
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
t := SEL(__ISVALIDREF(THIS^.Cfg),0,1);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FH; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "1",
  },
  {
    name: "calls it on instances, elements, pointers and globals",
    libraries: {},
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FX
VAR a : ARRAY[0..1] OF FH; p : POINTER TO FH; t : INT; b : BOOL; END_VAR
METHOD M : INT
VAR l : FH; END_VAR
IF NOT b THEN l.Cfg(i := 6, o => t); END_IF;
M := t;
END_METHOD
PROPERTY PG : INT
GET
a[1].Cfg(i := 9); PG := a[1].Cfg.o;
END_GET
END_PROPERTY
p := ADR(a[0]); p^.Cfg(i := 2, o => t);
END_FUNCTION_BLOCK
VAR_GLOBAL g : FH; END_VAR
FUNCTION FF : INT
VAR f : FH; END_VAR
f.Cfg(i := 20); FF := f.Cfg.o;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; x : FX; END_VAR
x(); r[0] := x.t; r[1] := x.M(); r[2] := x.PG; g.Cfg(i := 7); r[3] := g.Cfg.o; r[4] := FF();
END_PROGRAM
`,
    expected: "3 7 10 8 21",
  },
  {
    name: "calls an inherited one, also through SUPER^",
    libraries: {},
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FY EXTENDS FH
Cfg(i := 4); SUPER^.Cfg(i := 5, o => t);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FY; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "6",
  },
  {
    name: "calls a PROPERTY named like a STRUCT",
    libraries: {},
    program: `TYPE Cfg : STRUCT i : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
Cfg(i := 4, o => t); IF __ISVALIDREF(Cfg) AND __ISVALIDREF(THIS^.Cfg) THEN t := t + 10; END_IF;
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FH; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "15",
  },
  {
    name: "calls a PROPERTY named like an enumeration",
    libraries: {},
    program: `TYPE Cfg : (i, o); END_TYPE
FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
Cfg(i := 4, o => t); IF __ISVALIDREF(Cfg) AND __ISVALIDREF(THIS^.Cfg) THEN t := t + 10; END_IF;
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FH; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "15",
  },
  {
    name: "calls a PROPERTY named like an enumeration value",
    libraries: {},
    program: `TYPE EE : (Cfg, o9); END_TYPE
FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
Cfg(i := 4, o => t); IF __ISVALIDREF(Cfg) AND __ISVALIDREF(THIS^.Cfg) THEN t := t + 10; END_IF;
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FH; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "15",
  },
  {
    name: "calls a PROPERTY named like a global",
    libraries: {},
    program: `VAR_GLOBAL Cfg : INT; END_VAR
FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR c : FC; t : INT; b : BOOL; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
Cfg(i := 4, o => t); IF __ISVALIDREF(Cfg) AND __ISVALIDREF(THIS^.Cfg) THEN t := t + 10; END_IF;
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FH; END_VAR
f(); r[0] := f.t;
END_PROGRAM
`,
    expected: "15",
  },
  {
    name: "writes a member through a library block's reference input",
    libraries: {
      LA: `TYPE ST_D : STRUCT x : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FX
VAR_INPUT q : REFERENCE TO ST_D; END_VAR
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FX; d : ST_D; END_VAR
f.q REF= d; f.q.x := 5; r[0] := d.x; r[1] := f.q.x;
END_PROGRAM
`,
    expected: "5 5",
  },
  {
    name: "reaches it through bases, STRUCTs and METHODs",
    libraries: {
      LA: `TYPE ST_D : STRUCT x : INT; a : ARRAY[0..2] OF INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FA
VAR_INPUT q : REFERENCE TO ST_D; w : REFERENCE TO ARRAY[0..1] OF INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FX EXTENDS FA
VAR_INPUT z : INT; END_VAR
END_FUNCTION_BLOCK
TYPE ST_H : STRUCT f : FX; END_STRUCT END_TYPE
`,
    },
    program: `FUNCTION_BLOCK FM EXTENDS FX
METHOD M : INT
M := q.x + q.a[1] + w[1];
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..4] OF DINT; f : FX; h : ST_H; m : FM; d : ST_D; v : ARRAY[0..1] OF INT; END_VAR
f.q REF= d; f.q.x := 5; f.q.a[1] := 6; r[0] := d.x; r[1] := f.q.a[1]; h.f.q REF= d; r[2] := h.f.q.x; m.q REF= d; m.w REF= v; v[1] := 9; r[3] := m.M(); r[4] := m.w[1];
END_PROGRAM
`,
    expected: "5 6 5 20 9",
  },
  {
    name: "overrides a library METHOD by an ACTION",
    libraries: {
      LA: `FUNCTION_BLOCK FB_B
VAR_OUTPUT n : INT; END_VAR
VAR lv : INT; END_VAR
METHOD Go : INT
Go := 1;
END_METHOD
METHOD V
n := 1;
END_METHOD
ACTION A1
n := 2;
END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C EXTENDS FB_B
END_FUNCTION_BLOCK
`,
    },
    program: `FUNCTION_BLOCK FB_D EXTENDS FB_C
ACTION V
n := 7;
END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB_D; p : POINTER TO FB_B; END_VAR
p := ADR(f); p^.V(); r[0] := f.n;
END_PROGRAM
`,
    expected: "7",
  },
  {
    name: "overrides a library ACTION by an ACTION",
    libraries: {
      LA: `FUNCTION_BLOCK FB_B
VAR_OUTPUT n : INT; END_VAR
VAR lv : INT; END_VAR
METHOD Go : INT
Go := 1;
END_METHOD
METHOD V
n := 1;
END_METHOD
ACTION A1
n := 2;
END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C EXTENDS FB_B
END_FUNCTION_BLOCK
`,
    },
    program: `FUNCTION_BLOCK FB_D EXTENDS FB_C
ACTION A1
n := 8;
END_ACTION
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB_D; p : POINTER TO FB_B; END_VAR
p := ADR(f); p^.A1(); r[0] := f.n;
END_PROGRAM
`,
    expected: "8",
  },
  {
    name: "overrides a library ACTION by a METHOD",
    libraries: {
      LA: `FUNCTION_BLOCK FB_B
VAR_OUTPUT n : INT; END_VAR
VAR lv : INT; END_VAR
METHOD Go : INT
Go := 1;
END_METHOD
METHOD V
n := 1;
END_METHOD
ACTION A1
n := 2;
END_ACTION
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_C EXTENDS FB_B
END_FUNCTION_BLOCK
`,
    },
    program: `FUNCTION_BLOCK FB_D EXTENDS FB_C
METHOD A1
n := 9;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; f : FB_D; p : POINTER TO FB_B; END_VAR
p := ADR(f); p^.A1(); r[0] := f.n;
END_PROGRAM
`,
    expected: "9",
  },
  {
    name: "calls it through an instance of a global list",
    libraries: {},
    globalList: `VAR_GLOBAL f : FH; g : FH; a : ARRAY[0..1] OF FH; END_VAR
`,
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR_OUTPUT c : FC; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..2] OF DINT;  END_VAR
GVL.f.Cfg(i := 4); r[0] := GVL.f.c.o; .g.Cfg(i := 5); r[1] := g.c.o; GVL.a[1].Cfg(i := 6); r[2] := GVL.a[1].c.o;
END_PROGRAM
`,
    expected: "5 6 7",
  },
  {
    name: "calls it through an instance of a qualified-only list",
    libraries: {},
    globalList: `{attribute 'qualified_only'}
VAR_GLOBAL f : FH; END_VAR
`,
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR_OUTPUT c : FC; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT;  END_VAR
GVL.f.Cfg(i := 4); r[0] := GVL.f.c.o;
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "calls it through aliases, ARRAY types, nested arrays and pointers",
    libraries: {},
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR_OUTPUT c : FC; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE AFH : FH; END_TYPE
TYPE ARR : ARRAY[0..1] OF FH; END_TYPE
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; f : AFH; a : ARR; n : ARRAY[0..1] OF ARRAY[0..1] OF FH; q : ARRAY[0..1] OF POINTER TO FH; END_VAR
f.Cfg(i := 1); r[0] := f.c.o; a[1].Cfg(i := 2); r[1] := a[1].c.o; n[1][0].Cfg(i := 3); r[2] := n[1][0].c.o; q[1] := ADR(f); q[1]^.Cfg(i := 4); r[3] := f.c.o;
END_PROGRAM
`,
    expected: "2 3 4 5",
  },
  {
    name: "calls it through a library's STRUCT, global and interface",
    libraries: {
      LA: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR_OUTPUT c : FC; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
TYPE ST1 : STRUCT f : FH; END_STRUCT END_TYPE
INTERFACE I_H
PROPERTY Cfg : REFERENCE TO FC
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FI IMPLEMENTS I_H
VAR_OUTPUT c : FC; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
VAR_GLOBAL gf : FH; END_VAR
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..2] OF DINT; z : LA.ST1; t : LA.FI; q : LA.I_H; END_VAR
z.f.Cfg(i := 1); r[0] := z.f.c.o; LA.gf.Cfg(i := 2); r[1] := LA.gf.c.o; q := t; q.Cfg(i := 3); r[2] := t.c.o;
END_PROGRAM
`,
    expected: "2 3 4",
  },
  {
    name: "calls it in a block and in the block that extends it",
    libraries: {},
    program: `FUNCTION_BLOCK FC
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i + 1;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FH
VAR_OUTPUT c : FC; END_VAR
PROPERTY Cfg : REFERENCE TO FC
GET
Cfg REF= c;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK FU EXTENDS FH
Cfg(i := 2);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FV EXTENDS FU
VAR_OUTPUT k : INT; END_VAR
SUPER^(); k := c.o; Cfg(i := 3);
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : FV; END_VAR
f(); r[0] := f.k; r[1] := f.c.o;
END_PROGRAM
`,
    expected: "3 4",
  },
];

describe.skipIf(!hasGpp)(
  "calls through a REFERENCE property and members of library blocks",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-table-"));
      pchPath = createPCH(tempDir);
    }, 120_000);
    afterAll(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it.each(CASES.map((c, i) => ({ ...c, id: `c${i}` })))(
      "$name",
      ({ libraries, program, globalList, expected, id }) => {
        const archives: StlibArchive[] = [];
        for (const [name, source] of Object.entries(libraries)) {
          const built = compileStlib([{ fileName: `${name}.st`, source }], {
            name,
            version: "1.0.0",
            namespace: name.toLowerCase(),
            stNamespace: name,
            features: FEATURES,
            dependencies: [...archives],
          });
          expect(built.errors).toEqual([]);
          archives.push(
            loadStlibArchive(
              JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
            ),
          );
        }
        const r = compile(program, {
          features: FEATURES,
          headerFileName: "generated.hpp",
          libraries: archives,
          ...(globalList !== undefined
            ? {
                additionalSources: [
                  {
                    fileName: "GVL.st",
                    source: globalList,
                    globalListName: "GVL",
                  },
                ],
              }
            : {}),
        });
        expect(r.errors.map((e) => e.message)).toEqual([]);
        const out = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          testName: id,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${expected.split(" ").length}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe(expected);
      },
      180_000,
    );
  },
);
