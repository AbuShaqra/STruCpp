// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * E2E of pointers and references: bindings through an alias, stores through an
 * output pointer, addresses in integers, NULL and initial values.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const DEFAULT: CompileOptions = {};
const IEC3: CompileOptions = { dialect: "iec-3" };
const TWINCAT: CompileOptions = {
  features: (
    JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};

interface Case {
  name: string;
  options: CompileOptions[];
  /** The value of MAIN's variable R after one cycle. */
  result: string;
  source: string;
}

const CASES: Case[] = [
  {
    name: "binds REF= through an alias of POINTER TO",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; x : INT := 11; f : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x); f REF= p^; r := f; f := 12; IF x <> 12 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "takes REF() of an alias pointer target",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; x : INT := 11; f : REF_TO INT; r : INT; END_VAR
p := ADR(x); f := REF(p^); r := f^;
END_PROGRAM
`,
  },
  {
    name: "binds an initial value through an alias pointer",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR x : INT := 11; p : LP := ADR(x); f : REFERENCE TO INT := p^; r : INT; END_VAR
r := f;
END_PROGRAM
`,
  },
  {
    name: "passes an alias pointer target to REFERENCE TO inputs",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
FUNCTION F : INT VAR_INPUT i : REFERENCE TO INT; END_VAR F := i; END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT i : REFERENCE TO INT; END_VAR VAR_OUTPUT o : INT; END_VAR o := i; END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 11; p : LP; b : B; r : INT; END_VAR
p := ADR(x); b(i := p^); r := F(p^); IF b.o <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds through alias pointers in elements, members and aliases of aliases",
    options: [DEFAULT, TWINCAT],
    result: "33",
    source: `
TYPE LP : POINTER TO INT; S : STRUCT p : LP; END_STRUCT; L2 : LP; END_TYPE
PROGRAM Main
VAR x : INT := 11; a : ARRAY[0..1] OF LP; q : POINTER TO ARRAY[0..1] OF LP; s : S; l : L2; f : REFERENCE TO INT; r : INT; END_VAR
a[1] := ADR(x); f REF= a[1]^; r := f; q := ADR(a); f REF= q^[1]^; s.p := ADR(x); f REF= s.p^; r := r + f; l := ADR(x); f REF= l^; r := r + f;
END_PROGRAM
`,
  },
  {
    name: "binds through alias pointers of a METHOD and a PROPERTY",
    options: [DEFAULT, TWINCAT],
    result: "22",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
FUNCTION_BLOCK B
VAR pp : LP; END_VAR
METHOD PUBLIC M : INT VAR_INPUT i : LP; END_VAR VAR_IN_OUT io : LP; END_VAR VAR f : REFERENCE TO INT; END_VAR f REF= i^; M := f; f REF= io^; M := M + f; pp := i; END_METHOD
PROPERTY PUBLIC P : LP GET P := pp; END_GET END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR x : INT := 11; p : LP; b : B; f : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x); r := b.M(i := p, io := p); f REF= b.P^; IF f <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds through pointers to alias pointers",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; PP : POINTER TO LP; END_TYPE
PROGRAM Main
VAR x : INT := 11; p : LP; q : POINTER TO LP; q2 : PP; f : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x); q := ADR(p); q2 := ADR(p); f REF= q^^; r := f; f REF= q2^^; IF f <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds enumerations, strings, subranges and STRUCTs through alias pointers",
    options: [DEFAULT, TWINCAT],
    result: "3",
    source: `
TYPE E : (A, B, C); LE : POINTER TO E; LS : POINTER TO STRING; SR : INT(0..9); LR : POINTER TO SR; T : STRUCT v : INT; END_STRUCT; LT : POINTER TO T; END_TYPE
PROGRAM Main
VAR e : E := C; pe : LE; fe : REFERENCE TO E; s : STRING := 'abc'; ps : LS; fs : REFERENCE TO STRING; sr : SR := 4; pr : LR; fr : REFERENCE TO SR; t : T := (v := 5); pt : LT; ft : REFERENCE TO T; r : INT; END_VAR
pe := ADR(e); fe REF= pe^; ps := ADR(s); fs REF= ps^; pr := ADR(sr); fr REF= pr^; pt := ADR(t); ft REF= pt^;
IF fe = C AND fs = 'abc' AND fr = 4 AND ft.v = 5 THEN r := 3; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds through an alias of REF_TO",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : REF_TO INT; END_TYPE
PROGRAM Main
VAR p : LP; x : INT := 11; f : REFERENCE TO INT; g : REF_TO INT; r : INT; END_VAR
p := REF(x); f REF= p^; g := REF(p^); r := g^; IF f <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds an alias of INT through alias pointers",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE I2 : INT; LP : POINTER TO I2; LI : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; q : LI; x : I2 := 11; y : INT := 11; f : REFERENCE TO I2; g : REFERENCE TO INT; r : INT; END_VAR
p := ADR(x); f REF= p^; r := f; q := ADR(y); g REF= q^; IF g <> 11 THEN r := 0; END_IF;
END_PROGRAM
`,
  },
  {
    name: "binds a REFERENCE TO an alias pointer",
    options: [DEFAULT, TWINCAT],
    result: "11",
    source: `
TYPE LP : POINTER TO INT; END_TYPE
PROGRAM Main
VAR p : LP; q : POINTER TO LP; x : INT := 11; f : REFERENCE TO LP; r : INT; END_VAR
p := ADR(x); q := ADR(p); f REF= q^; r := f^;
END_PROGRAM
`,
  },
  {
    name: "passes an alias pointer target to an in-out",
    options: [DEFAULT, TWINCAT],
    result: "4",
    source: `
TYPE LP : POINTER TO REAL; END_TYPE
FUNCTION F : INT VAR_IN_OUT i : REAL; END_VAR i := i + 1.0; F := REAL_TO_INT(i); END_FUNCTION
PROGRAM Main
VAR p : LP; x : REAL := 3.0; r : INT; END_VAR
p := ADR(x); r := F(p^);
END_PROGRAM
`,
  },
];

describe.skipIf(!hasGpp)("pointers and references", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-pointer-checks-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each(CASES)("$name", ({ options, result, source }) => {
    const built = new Set<string>();
    for (const [i, option] of options.entries()) {
      const compiled = compile(source, option);
      expect(compiled.errors).toEqual([]);
      const code = compiled.headerCode! + compiled.cppCode!;
      if (built.has(code)) continue;
      built.add(code);
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: compiled.headerCode!,
        cppCode: compiled.cppCode!,
        testName: `pointer_check_${CASES.findIndex((c) => c.source === source)}_${i}`,
        mainCode: `
#include <iostream>
int main() {
    strucpp::Program_MAIN prog;
    prog.run();
    std::cout << static_cast<int>(prog.R) << std::endl;
    return 0;
}
`,
      });
      expect(stdout).toBe(result);
    }
  });
});
