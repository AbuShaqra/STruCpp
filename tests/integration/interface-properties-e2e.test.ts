// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A PROPERTY returning an interface: its instance's members, read, stored into and called, also with the name of a block type, a global or an enumeration.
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
  expected: string;
}

const CASES: Case[] = [
  {
    name: "reads a PROPERTY through it",
    libraries: {},
    program: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY Tsk : I_T
GET
Tsk := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
METHOD Go : INT
Go := Tsk.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); r[0] := d.Go();
END_PROGRAM
`,
    expected: "5",
  },
  {
    name: "reads through THIS^",
    libraries: {},
    program: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY Tsk : I_T
GET
Tsk := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
METHOD Go : INT
Go := THIS^.Tsk.k + THIS^.Tsk.nx.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); r[0] := d.Go();
END_PROGRAM
`,
    expected: "10",
  },
  {
    name: "stores through THIS^",
    libraries: {},
    program: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY Tsk : I_T
GET
Tsk := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
METHOD Go : INT
THIS^.Tsk.k := 9; Go := THIS^.Tsk.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); r[0] := d.Go();
END_PROGRAM
`,
    expected: "9",
  },
  {
    name: "stores and calls through two PROPERTYs",
    libraries: {},
    program: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY Tsk : I_T
GET
Tsk := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
METHOD Go : INT
Tsk.nx.k := 9; Go := Tsk.nx.nx.k; Tsk.nx.Restore();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); r[0] := d.Go() + d.Tsk.nx.k;
END_PROGRAM
`,
    expected: "19",
  },
  {
    name: "stores from outside the block",
    libraries: {},
    program: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY Tsk : I_T
GET
Tsk := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
METHOD Go : INT
Go := 1;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.k := 7; d.Tsk.nx.k := d.Tsk.k + 1; r[0] := d.Tsk.nx.k; d.Tsk.nx.Restore(); r[0] := r[0] * 100 + d.Tsk.k;
END_PROGRAM
`,
    expected: "809",
  },
  {
    name: "stores through an interface in a returned STRUCT",
    libraries: {},
    program: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY Tsk : I_T
GET
Tsk := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
METHOD Go : INT
PS.i.k := 4; Go := PS.i.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); d.Tsk.Restore(); r[0] := d.Go(); d.PS.i.k := 6; r[0] := r[0] * 10 + d.PS.i.k;
END_PROGRAM
`,
    expected: "46",
  },
  {
    name: "stores through SUPER^",
    libraries: {},
    program: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY Tsk : I_T
GET
Tsk := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK D2 EXTENDS Drive
METHOD Go : INT
Tsk.k := 3; Go := SUPER^.Tsk.k * 10; SUPER^.Tsk.k := 4; Go := Go + Tsk.k; SUPER^.Tsk.Restore(); Go := Go * 10 + THIS^.Tsk.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : D2; END_VAR
r[0] := d.Go();
END_PROGRAM
`,
    expected: "345",
  },
  {
    name: "has the name of a block type",
    libraries: {},
    program: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY StopTask : I_T
GET
StopTask := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
METHOD Go : INT
StopTask.nx.k := 9; Go := StopTask.nx.nx.k; StopTask.nx.Restore();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
d.StopTask.Restore(); d.StopTask.Restore(); d.StopTask.Restore(); d.StopTask.Restore(); d.StopTask.Restore(); r[0] := d.Go() + d.StopTask.nx.k;
END_PROGRAM
`,
    expected: "19",
  },
  {
    name: "returns a library's block",
    libraries: {
      LA: `INTERFACE I_T
METHOD Restore : I_T
END_METHOD
PROPERTY k : INT
GET
END_GET
SET
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
END_GET
END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK Base IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : I_T
n := n + 1; Restore := THIS^;
END_METHOD
PROPERTY k : INT
GET
k := n;
END_GET
SET
n := k;
END_SET
END_PROPERTY
PROPERTY nx : I_T
GET
nx := THIS^;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK StopTask EXTENDS Base
END_FUNCTION_BLOCK
TYPE ST_I : STRUCT i : I_T; END_STRUCT END_TYPE
`,
    },
    program: `FUNCTION_BLOCK Drive
VAR _s : StopTask; st : ST_I; END_VAR
PROPERTY Tsk : I_T
GET
Tsk := _s;
END_GET
END_PROPERTY
PROPERTY PS : ST_I
GET
st.i := _s; PS := st;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
d.Tsk.Restore(); r[0] := d.Tsk.k;
END_PROGRAM
`,
    expected: "1",
  },
  {
    name: "calls a METHOD of an extended INTERFACE",
    libraries: {},
    program: `INTERFACE I_R
METHOD Restore : INT
END_METHOD
END_INTERFACE
INTERFACE I_T EXTENDS I_R
METHOD Go : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK StopTask IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : INT
n := n + 1; Restore := n;
END_METHOD
METHOD Go : INT
Go := n * 10;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Drive
VAR _s : StopTask; END_VAR
PROPERTY StopTask : I_T
GET
StopTask := _s;
END_GET
END_PROPERTY
METHOD R : INT
IF (StopTask <> 0) THEN StopTask.Restore(); END_IF; R := StopTask.Restore() + StopTask.Go();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
r[0] := d.R();
END_PROGRAM
`,
    expected: "22",
  },
  {
    name: "calls one of a library's INTERFACE",
    libraries: {
      LA: `INTERFACE I_R
METHOD Restore : INT
END_METHOD
END_INTERFACE
INTERFACE I_T EXTENDS I_R
METHOD Go : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK StopTask IMPLEMENTS I_T
VAR n : INT; END_VAR
METHOD Restore : INT
n := n + 1; Restore := n;
END_METHOD
METHOD Go : INT
Go := n * 10;
END_METHOD
END_FUNCTION_BLOCK
`,
    },
    program: `FUNCTION_BLOCK Drive
VAR _s : StopTask; END_VAR
PROPERTY StopTask : I_T
GET
StopTask := _s;
END_GET
END_PROPERTY
METHOD R : INT
IF (StopTask <> 0) THEN StopTask.Restore(); END_IF; R := StopTask.Restore() + StopTask.Go();
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; d : Drive; END_VAR
r[0] := d.R();
END_PROGRAM
`,
    expected: "22",
  },
  {
    name: "has the name of a global variable",
    libraries: {
      GL: `VAR_GLOBAL Config : INT; END_VAR
`,
    },
    program: `TYPE ST_C : STRUCT k : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK X
VAR _c : ST_C; n : INT; END_VAR
PROPERTY Config : ST_C
GET
Config := _c; Config.k := Config.k + 1;
END_GET
SET
_c := Config; n := Config.k;
END_SET
END_PROPERTY
METHOD M : INT
VAR l : ST_C; END_VAR
l.k := 20; Config := l; M := Config.k + THIS^.Config.k + n;
END_METHOD
METHOD S : INT
VAR Config : INT := 5; END_VAR
S := Config;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Y EXTENDS X
METHOD N : INT
N := Config.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; x : X; c : ST_C; y : Y; END_VAR
c.k := 4; x.Config := c; r[0] := x.Config.k; r[1] := x.M(); r[2] := x.S(); y.Config := c; r[3] := y.N();
END_PROGRAM
`,
    expected: "5 62 5 5",
  },
  {
    name: "has the name of a global constant",
    libraries: {
      GL: `VAR_GLOBAL CONSTANT Config : ST_Z; END_VAR
TYPE ST_Z : STRUCT z : INT := 3; END_STRUCT END_TYPE
`,
    },
    program: `TYPE ST_C : STRUCT k : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK X
VAR _c : ST_C; n : INT; END_VAR
PROPERTY Config : ST_C
GET
Config := _c; Config.k := Config.k + 1;
END_GET
SET
_c := Config; n := Config.k;
END_SET
END_PROPERTY
METHOD M : INT
VAR l : ST_C; END_VAR
l.k := 20; Config := l; M := Config.k + THIS^.Config.k + n;
END_METHOD
METHOD S : INT
VAR Config : INT := 5; END_VAR
S := Config;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Y EXTENDS X
METHOD N : INT
N := Config.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; x : X; c : ST_C; y : Y; END_VAR
c.k := 4; x.Config := c; r[0] := x.Config.k; r[1] := x.M(); r[2] := x.S(); y.Config := c; r[3] := y.N();
END_PROGRAM
`,
    expected: "5 62 5 5",
  },
  {
    name: "has the name of an enumeration TYPE",
    libraries: {},
    program: `TYPE Config : (a1, b1); END_TYPE
TYPE ST_C : STRUCT k : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK X
VAR _c : ST_C; n : INT; END_VAR
PROPERTY Config : ST_C
GET
Config := _c; Config.k := Config.k + 1;
END_GET
SET
_c := Config; n := Config.k;
END_SET
END_PROPERTY
METHOD M : INT
VAR l : ST_C; END_VAR
l.k := 20; Config := l; M := Config.k + THIS^.Config.k + n;
END_METHOD
METHOD S : INT
VAR Config : INT := 5; END_VAR
S := Config;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Y EXTENDS X
METHOD N : INT
N := Config.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; x : X; c : ST_C; y : Y; END_VAR
c.k := 4; x.Config := c; r[0] := x.Config.k; r[1] := x.M(); r[2] := x.S(); y.Config := c; r[3] := y.N();
END_PROGRAM
`,
    expected: "5 62 5 5",
  },
  {
    name: "has the name of an enumeration value",
    libraries: {},
    program: `TYPE E_C : (Config := 9, Zz); END_TYPE
TYPE ST_C : STRUCT k : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK X
VAR _c : ST_C; n : INT; END_VAR
PROPERTY Config : ST_C
GET
Config := _c; Config.k := Config.k + 1;
END_GET
SET
_c := Config; n := Config.k;
END_SET
END_PROPERTY
METHOD M : INT
VAR l : ST_C; END_VAR
l.k := 20; Config := l; M := Config.k + THIS^.Config.k + n;
END_METHOD
METHOD S : INT
VAR Config : INT := 5; END_VAR
S := Config;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK Y EXTENDS X
METHOD N : INT
N := Config.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..3] OF DINT; x : X; c : ST_C; y : Y; END_VAR
c.k := 4; x.Config := c; r[0] := x.Config.k; r[1] := x.M(); r[2] := x.S(); y.Config := c; r[3] := y.N();
END_PROGRAM
`,
    expected: "5 62 5 5",
  },
  {
    name: "reads a variable with the name of an enumeration TYPE",
    libraries: {},
    program: `TYPE Cfg : (a1, b1); END_TYPE
TYPE ST_C : STRUCT k : INT := 3; END_STRUCT END_TYPE
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; Cfg : ST_C; END_VAR
r[0] := Cfg.k; Cfg.k := 4; r[1] := Cfg.k;
END_PROGRAM
`,
    expected: "3 4",
  },
  {
    name: "reads such a local of a METHOD",
    libraries: {},
    program: `TYPE Cfg : (a1, b1); END_TYPE
TYPE ST_C : STRUCT k : INT := 3; END_STRUCT END_TYPE
FUNCTION_BLOCK F
METHOD M : INT
VAR Cfg : ST_C; END_VAR
Cfg.k := Cfg.k + 1; M := Cfg.k;
END_METHOD
METHOD O : INT
VAR_OUTPUT Cfg : ST_C; END_VAR
Cfg.k := Cfg.k + 1; O := Cfg.k;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : ARRAY[0..1] OF DINT; f : F; END_VAR
r[0] := f.M(); r[1] := f.O();
END_PROGRAM
`,
    expected: "4 4",
  },
  {
    name: "reads such an input of a FUNCTION",
    libraries: {},
    program: `TYPE Cfg : (a1, b1); END_TYPE
TYPE ST_C : STRUCT k : INT := 3; END_STRUCT END_TYPE
FUNCTION Fn : INT
VAR_INPUT Cfg : ST_C; END_VAR
Fn := Cfg.k;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[0..0] OF DINT; c : ST_C; END_VAR
r[0] := Fn(c);
END_PROGRAM
`,
    expected: "3",
  },
];

describe.skipIf(!hasGpp)(
  "Members reached through an own interface PROPERTY (g++)",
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
      ({ libraries, program, expected, id }) => {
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
