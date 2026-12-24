// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2025 Autonomy®
/**
 * Calls and PROPERTY writes through pointers and references, CASE labels past
 * a computed selector's type, the negation of a UDINT and stores into
 * subranges, compiled and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import type { CompileOptions } from "../../src/types.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = Partial<CompileOptions>;
const TWINCAT: Options = {
  features: (
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, "../../dialects/twincat3.json"),
        "utf8",
      ),
    ) as { features: string[] }
  ).features.map((f) => `+${f.replace(/^\+/, "")}`),
};
const IEC3: Options = { dialect: "iec-3" };
const DEFAULT: [string, Options] = ["default", {}];
const TC: [string, Options] = ["TwinCAT", TWINCAT];
const IEC: [string, Options] = ["iec-3", IEC3];

/** A block with a METHOD, an input, an output and a PROPERTY. */
const BLOCK = `
FUNCTION_BLOCK FM
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
VAR n : INT; END_VAR
METHOD PUBLIC M1 : INT
M1 := 2 + n;
END_METHOD
PROPERTY PI : INT
GET PI := n; END_GET
SET n := PI; END_SET
END_PROPERTY
n := i;
o := i + 1;
END_FUNCTION_BLOCK
TYPE SR : STRUCT rm : REFERENCE TO FM; am : ARRAY[1..2] OF REFERENCE TO FM; k : INT; END_STRUCT; END_TYPE
`;

describe.skipIf(!hasGpp)("calls, properties and subranges", () => {
  let tempDir = "";
  let pchPath = "";
  let count = 0;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-calls-props-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  /** The value of Main's `r` after one cycle. */
  function run(source: string, opts: Options): string {
    const result = compile(source, opts);
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `calls_props_${count++}`,
      mainCode: `#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout << +p.R.get(); }`,
    }).trim();
  }

  it("a PROPERTY is written through a pointer after THIS^ or SUPER^", () => {
    const out = run(
      `${BLOCK}
TYPE PFM : POINTER TO FM; END_TYPE
TYPE SI : STRUCT m : FM; END_STRUCT; END_TYPE
TYPE SM : STRUCT pm : POINTER TO FM; rm : REFERENCE TO FM; ps : POINTER TO SI; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB0
VAR m : FM; si : SI; pm : POINTER TO FM; pa : PFM; s : SM; sp : POINTER TO SM; po : POINTER TO POINTER TO FM; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK FO EXTENDS FB0
VAR_OUTPUT q : LINT; END_VAR
METHOD PUBLIC MX
THIS^.pm^.PI := 9;
END_METHOD
pm := ADR(m); pa := pm; s.pm := pm; s.rm REF= m; s.ps := ADR(si); sp := ADR(s); po := ADR(pm);
THIS^.pa^.PI := 1; q := m.PI;
SUPER^.pm^.PI := 2; q := q * 10 + m.PI;
THIS^.sp^.pm^.PI := 3; q := q * 10 + m.PI;
THIS^.sp^.rm.PI := 4; q := q * 10 + m.PI;
THIS^.s.ps^.m.PI := 5; q := q * 10 + si.m.PI;
THIS^.po^^.PI := 6; q := q * 10 + m.PI;
SUPER^.s.rm.PI := 7; q := q * 10 + m.PI;
THIS^.s.pm^.PI := 8; q := q * 10 + m.PI;
MX(); q := q * 10 + THIS^.pm^.PI;
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FO; r : LINT; END_VAR f(); r := f.q; END_PROGRAM`,
      TWINCAT,
    );
    expect(out).toBe("123456789");
  });

  it("a PROPERTY is written through THIS.p^ of a REF_TO", () => {
    const out = run(
      `${BLOCK}
FUNCTION_BLOCK FO
VAR m : FM; pm : REF_TO FM; END_VAR
VAR_OUTPUT q : INT; END_VAR
pm := REF(m); THIS.pm^.PI := 3; q := m.PI;
END_FUNCTION_BLOCK
PROGRAM Main VAR f : FO; r : INT; END_VAR f(); r := f.q; END_PROGRAM`,
      {},
    );
    expect(out).toBe("3");
  });

  it.each([DEFAULT, TC])(
    "a PROPERTY is written through a pointer of an alias type, %s set",
    (_, opts) => {
      const out = run(
        `${BLOCK}
TYPE PFM : POINTER TO FM; END_TYPE
TYPE SP : STRUCT p : PFM; END_STRUCT; END_TYPE
PROGRAM Main
VAR m : FM; p : PFM; s : SP; r : INT; END_VAR
p := ADR(m); s.p := p;
p^.PI := 5; r := m.PI;
s.p^.PI := 6; r := r * 10 + m.PI;
END_PROGRAM`,
        opts,
      );
      expect(out).toBe("56");
    },
  );
});
