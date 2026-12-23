// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Stores into a PROPERTY of type REFERENCE TO: a value goes to the variable
 * GET refers to, `REF=` hands the reference to SET. An access whose accessor
 * the PROPERTY lacks is refused.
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

const compiled = (source: string): ReturnType<typeof compile> =>
  compile(source, { headerFileName: "generated.hpp", features: FEATURES });

/** A block with a REFERENCE TO PROPERTY that counts its GET and SET runs. */
const block = (
  name: string,
  accessors: string,
  { type = "INT", heading = "" } = {},
): string => `FUNCTION_BLOCK ${name} ${heading}
VAR p : REFERENCE TO ${type}; END_VAR
VAR_OUTPUT gets : INT; sets : INT; END_VAR
PROPERTY PUBLIC Cfg : REFERENCE TO ${type}
${accessors.includes("G") ? "GET gets := gets + 1; Cfg REF= p; END_GET" : ""}
${accessors.includes("S") ? "SET sets := sets + 1; p REF= Cfg; END_SET" : ""}
END_PROPERTY
METHOD PUBLIC Bind VAR_IN_OUT z : ${type}; END_VAR
p REF= z;
END_METHOD
METHOD PUBLIC Value : ${type}
Value := p;
END_METHOD
END_FUNCTION_BLOCK
`;

const main = (variables: string, body: string): string => `PROGRAM Main
VAR r : ARRAY[0..5] OF DINT; ${variables} END_VAR
${body}
END_PROGRAM
`;

const iface = (accessors: string): string => `INTERFACE IT
PROPERTY Cfg : REFERENCE TO INT
${accessors.includes("G") ? "GET END_GET" : ""}
${accessors.includes("S") ? "SET END_SET" : ""}
END_PROPERTY
END_INTERFACE
`;

const DERIVED = `FUNCTION_BLOCK D EXTENDS GS
METHOD PUBLIC A VAR_IN_OUT z : INT; END_VAR
THIS^.Cfg REF= z; THIS^.Cfg := 11;
END_METHOD
METHOD PUBLIC B VAR_IN_OUT z : INT; END_VAR
SUPER^.Cfg REF= z; SUPER^.Cfg := 12;
END_METHOD
END_FUNCTION_BLOCK
`;

/** A METHOD returns the block; `V` has both accessors, `VS` SET, `VG` GET. */
const VALUES = `FUNCTION_BLOCK A
VAR x : INT; END_VAR
PROPERTY PUBLIC V : INT GET V := x; END_GET SET x := V; END_SET END_PROPERTY
PROPERTY PUBLIC VS : INT SET x := 10 * VS; END_SET END_PROPERTY
PROPERTY PUBLIC VG : INT GET VG := x; END_GET END_PROPERTY
METHOD PUBLIC Me : REFERENCE TO A Me REF= THIS^; END_METHOD
END_FUNCTION_BLOCK
`;

const RUN: Array<[string, string, string]> = [
  [
    "a value in a PROPERTY of a returned block through its SET",
    VALUES +
      main(
        "f : A;",
        `f.Me().V := 4; r[0] := f.V;
f.Me().VS := 4; r[1] := f.V;
f.Me().V := f.Me().V + 2; r[2] := f.V;`,
      ),
    "4 40 42 0 0 0",
  ],
  [
    "a value to the variable, a reference to SET",
    block("GS", "GS") +
      main(
        "f : GS; c : INT := 3; d : INT := 4;",
        `f.Cfg REF= c; r[0] := f.sets; r[1] := f.gets;
f.Cfg := 5; r[2] := c; r[3] := f.sets;
f.Cfg REF= d; f.Cfg := c; r[4] := d; r[5] := f.sets;`,
      ),
    "1 0 5 1 5 2",
  ],
  [
    "a PROPERTY without GET takes a reference",
    block("SO", "S") +
      main(
        "f : SO; c : INT := 3;",
        "f.Cfg REF= c; c := 8; r[0] := f.Value(); r[1] := f.sets;",
      ),
    "8 1 0 0 0 0",
  ],
  [
    "a PROPERTY without SET takes a value",
    block("GO", "G") +
      main("f : GO; c : INT := 3;", "f.Bind(z := c); f.Cfg := 5; r[0] := c;"),
    "5 0 0 0 0 0",
  ],
  [
    "THIS^ and SUPER^, and from another reference",
    block("GS", "GS") +
      DERIVED +
      main(
        "f : D; c : INT; d : INT; q : REFERENCE TO INT;",
        `f.A(z := c); r[0] := c; f.B(z := d); r[1] := d;
q REF= c; f.Cfg REF= q; f.Cfg := 6; r[2] := c; r[3] := f.sets;`,
      ),
    "11 12 6 3 0 0",
  ],
  [
    "through an INTERFACE and an ARRAY element",
    iface("GS") +
      block("GS", "GS", { heading: "IMPLEMENTS IT" }) +
      main(
        "f : ARRAY[0..1] OF GS; i : IT; n : INT := 1; c : INT; d : INT;",
        `i := f[0]; i.Cfg REF= c; i.Cfg := 5; r[0] := c;
f[n].Cfg REF= d; f[n].Cfg := 5; f[n].Cfg.1 := TRUE; r[1] := d;
r[2] := f[0].sets; r[3] := f[1].sets;`,
      ),
    "5 7 1 1 0 0",
  ],
  [
    "a STRUCT, and an output copied to it",
    `TYPE T : STRUCT a : INT; b : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK O VAR_OUTPUT q : T; END_VAR q.a := 21; q.b := 22; END_FUNCTION_BLOCK
` +
      block("GT", "GS", { type: "T" }) +
      main(
        "f : GT; o : O; c : T; d : T := (a := 1, b := 2);",
        `f.Cfg REF= c; f.Cfg := d; f.Cfg.a := 9;
r[0] := c.a; r[1] := c.b; r[2] := d.a;
o(q => f.Cfg); r[3] := c.a; r[4] := c.b; r[5] := f.sets;`,
      ),
    "9 2 1 21 22 1",
  ],
];

/** Blocks a METHOD returns by reference, and members of one name on two levels. */
const RETURNED = `TYPE T : STRUCT Cfg : REFERENCE TO INT; END_STRUCT END_TYPE
FUNCTION_BLOCK OWNER
VAR t : T; END_VAR
VAR_OUTPUT g : GS; END_VAR
METHOD PUBLIC Held : REFERENCE TO GS
Held REF= g;
END_METHOD
PROPERTY PUBLIC Cfg : REFERENCE TO T
GET Cfg REF= t; END_GET
END_PROPERTY
END_FUNCTION_BLOCK
`;

RUN.push(
  [
    "through the block a METHOD returns",
    block("GS", "GS") +
      RETURNED +
      main(
        "f : OWNER; c : INT;",
        `f.Held().Cfg REF= c; f.Held().Cfg := 5; r[0] := c; r[1] := f.g.sets;
f.Held().Cfg REF= 0; r[2] := f.g.sets;`,
      ),
    "5 1 2 0 0 0",
  ],
  [
    "a member named as the PROPERTY before it",
    block("GS", "GS") +
      RETURNED +
      main(
        "f : OWNER; c : INT;",
        "f.Cfg.Cfg REF= c; f.Cfg.Cfg := 6; r[0] := c;",
      ),
    "6 0 0 0 0 0",
  ],
  [
    "an initial value of a PROPERTY without GET",
    `FUNCTION_BLOCK V VAR x : INT; END_VAR
PROPERTY PUBLIC A : INT SET x := A + 1; END_SET END_PROPERTY
METHOD PUBLIC X1 : INT X1 := x; END_METHOD
END_FUNCTION_BLOCK
` +
      main(
        "v : V := (A := 3); w : ARRAY[0..1] OF V := [(A := 5), (A := 7)];",
        "r[0] := v.X1(); r[1] := w[0].X1(); r[2] := w[1].X1();",
      ),
    "4 6 8 0 0 0",
  ],
);

const REFUSED: Array<[string, string, string]> = [
  [
    "a value in a returned block's PROPERTY without SET",
    VALUES + main("f : A;", "f.Me().VG := 4;"),
    "Property 'VG' of 'A' has no SET accessor",
  ],
  [
    "a read of a returned block's PROPERTY without GET",
    VALUES + main("f : A; c : INT;", "c := f.Me().VS;"),
    "Property 'VS' of 'A' has no GET accessor",
  ],
  [
    "REF= without SET",
    block("GO", "G") + main("f : GO; c : INT;", "f.Cfg REF= c;"),
    "Property 'Cfg' of 'GO' has no SET accessor",
  ],
  [
    "a value without GET",
    block("SO", "S") + main("f : SO; c : INT;", "f.Cfg := c;"),
    "Property 'Cfg' of 'SO' has no GET accessor",
  ],
  [
    "a read without GET",
    block("SO", "S") + main("f : SO; c : INT;", "c := f.Cfg + 1;"),
    "Property 'Cfg' of 'SO' has no GET accessor",
  ],
  [
    "a read of a value PROPERTY without GET",
    `FUNCTION_BLOCK V VAR x : INT; END_VAR
PROPERTY PUBLIC A : INT SET x := A; END_SET END_PROPERTY
END_FUNCTION_BLOCK
` + main("v : V;", "v.A := 3; r[0] := v.A;"),
    "Property 'A' of 'V' has no GET accessor",
  ],
  [
    "REF= through an INTERFACE without SET",
    iface("G") +
      block("GS", "GS", { heading: "IMPLEMENTS IT" }) +
      main("f : GS; i : IT; c : INT;", "i := f; i.Cfg REF= c;"),
    "Property 'Cfg' of INTERFACE 'IT' has no SET accessor; it cannot be written through the interface.",
  ],
  [
    "a value through an INTERFACE without GET",
    iface("S") +
      block("GS", "GS", { heading: "IMPLEMENTS IT" }) +
      main("f : GS; i : IT; c : INT;", "i := f; i.Cfg := c;"),
    "Property 'Cfg' of INTERFACE 'IT' has no GET accessor; it cannot be read through the interface.",
  ],
];

/** A block using its own PROPERTYs by their bare names. */
const own = (body: string): string => `FUNCTION_BLOCK W
VAR k : INT; p : REFERENCE TO INT; END_VAR
PROPERTY PUBLIC VS : INT SET k := VS; END_SET END_PROPERTY
PROPERTY PUBLIC SO : REFERENCE TO INT SET p REF= SO; END_SET END_PROPERTY
PROPERTY PUBLIC GO : REFERENCE TO INT GET GO REF= p; END_GET END_PROPERTY
${body}
END_FUNCTION_BLOCK
${main("w : W;", "w();")}`;

REFUSED.push(
  [
    "a bare read without GET",
    own("k := VS;"),
    "Property 'VS' of 'W' has no GET accessor",
  ],
  [
    "a bare store without GET",
    own("SO := 4;"),
    "Property 'SO' of 'W' has no GET accessor",
  ],
  [
    "a bare REF= without SET",
    own("GO REF= k;"),
    "Property 'GO' of 'W' has no SET accessor",
  ],
  [
    "REF= without SET on the block a METHOD returns",
    block("GS", "G") +
      RETURNED +
      main("f : OWNER; c : INT;", "f.Held().Cfg REF= c;"),
    "Property 'Cfg' of 'GS' has no SET accessor",
  ],
);

describe("REF= of a PROPERTY to a shared global", () => {
  it("hands SET the lock of the global", () => {
    const { cppCode, errors } = compiled(`${block("GS", "GS")}PROGRAM A
VAR f : GS; END_VAR
VAR_EXTERNAL gc : INT; END_VAR
f.Cfg REF= gc;
END_PROGRAM
CONFIGURATION C
VAR_GLOBAL gc : INT; END_VAR
RESOURCE R ON PLC
TASK t(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM p1 WITH t : A;
END_RESOURCE
END_CONFIGURATION
`);
    expect(errors).toEqual([]);
    expect(cppCode).toMatch(
      /iec_bind_shared\(__pref_\d+, GC->value, \*GC\); F\.set_CFG\(/i,
    );
  });
});

describe("stores a REFERENCE TO PROPERTY cannot take", () => {
  it.each(REFUSED)("refuses %s", (_name, source, message) => {
    const { errors } = compiled(source);
    expect(errors.map((e) => e.message)).toEqual([message]);
  });
});

describe.skipIf(!hasGpp)("stores into a REFERENCE TO PROPERTY", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-refprop-"));
    pchPath = createPCH(tempDir);
  });

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(RUN)("stores %s", (name, source, expected) => {
    const result = compiled(source);
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const output = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name.replace(/\W/g, "_"),
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN program;
  program.run();
  for (int i = 0; i < 6; ++i)
    std::cout << (i ? " " : "") << static_cast<int32_t>(program.R[i]);
  return 0;
}
`,
    });
    expect(output.trim()).toBe(expected);
  });
});
