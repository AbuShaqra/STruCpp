// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * References to derived STRUCTs, `F((x))` and `F(REF(x))`, arrays of an alias
 * of an enumeration, bits named by a constant behind a reference, and names
 * a global shares with an enumeration, for types of the sources and a library.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `TYPE EA : (a0, a1, a2); EB : (b0, b1, b2); AEA : EA; AW : WORD; PW : POINTER TO AW; AR3 : ARRAY[0..2] OF INT;
SB : STRUCT l : LINT; b : BOOL; w : WORD; END_STRUCT SX EXTENDS SB : STRUCT c : BOOL; d : BYTE; END_STRUCT RSB : REFERENCE TO SB; BT0 : STRUCT f0 : BIT; END_STRUCT BT1 EXTENDS BT0 : STRUCT f1 : BIT; END_STRUCT BT2 EXTENDS BT0 : STRUCT i : INT; f1 : BIT; END_STRUCT U1 : UNION i : INT; w : WORD; END_UNION END_TYPE
FUNCTION FS : DINT VAR_INPUT x : REFERENCE TO SB; END_VAR FS := LINT_TO_DINT(x.l); x.l := 7; END_FUNCTION
FUNCTION FI : INT VAR_INPUT x : REFERENCE TO INT; END_VAR x := x + 1; FI := x; END_FUNCTION
FUNCTION_BLOCK FO VAR_OUTPUT o : REFERENCE TO EB; END_VAR VAR e : EB; END_VAR o REF= e; END_FUNCTION_BLOCK
INTERFACE II METHOD M1 : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK BI IMPLEMENTS II METHOD PUBLIC M1 : INT M1 := 5; END_METHOD END_FUNCTION_BLOCK
FUNCTION FK : INT VAR_INPUT x : REFERENCE TO BI; END_VAR FK := x.M1(); END_FUNCTION
`;
const GLOBALS = `TYPE COLOR : (red, green); ST3 : STRUCT A : INT; END_STRUCT END_TYPE
VAR_GLOBAL CONSTANT kb : INT := 2; COLOR : ST3 := (A := 6); KA : AR3 := [5, 6, 7]; END_VAR
TYPE SD : STRUCT d : INT := KA[1]; END_STRUCT END_TYPE
`;

describe.each(["sources", "library"])("types of the %s", (from) => {
  const build = (vars: string, body: string) => {
    const program = `${GLOBALS}PROGRAM Main VAR r : ARRAY[0..3] OF DINT; ${vars} END_VAR ${body} END_PROGRAM`;
    const libraries = [];
    if (from === "library") {
      const { archive, errors } = compileStlib(
        [{ fileName: "l.st", source: TYPES }],
        { name: "LR", version: "1.0.0", namespace: "lr", features: FEATURES },
      );
      expect(errors).toEqual([]);
      libraries.push(archive);
    }
    return compile(from === "library" ? program : TYPES + program, {
      features: FEATURES,
      headerFileName: "generated.hpp",
      libraries,
    });
  };

  it.each([
    ["v : SB; x : REFERENCE TO SX;", "x REF= v;", "cannot refer to a"],
    ["u : SX; k : REF_TO SB;", "k := REF(u);", "Cannot assign REF_TO SX"],
    ["b : EB; t : REF_TO EA;", "t := REF(b);", "Cannot assign REF_TO EB"],
    ["g : FO; x : REFERENCE TO EA;", "g(o => x);", "Cannot capture"],
    [
      "o : BI; i : II; pi : POINTER TO II;",
      "i := o; pi := ADR(i); r[0] := FK(pi^);",
      "REFERENCE TO BI cannot refer to a variable of INTERFACE II",
    ],
    // A store of the whole base would write the BIT beside its own
    ["u : BT1; x : REFERENCE TO BT0;", "x REF= u;", "cannot refer to a"],
    ["b : EB; t : REF_TO AEA;", "t := REF(b);", "Cannot assign REF_TO EB"],
    ["v : SB; z : RSB;", "z REF= v; z.zz := 1;", "has no member 'zz'"],
    ["u : U1 := 5;", ";", "U1"],
  ])("%s %s is refused", (vars, body, message) => {
    const errors = build(vars, body).errors.map((e) => e.message);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(message);
  });

  describe.skipIf(!hasGpp)("run", () => {
    let dir = "";
    let pch = "";
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-refleft-"));
      pch = createPCH(dir);
    });
    afterAll(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it.each([
      [
        "derived",
        "u : SX; v : SB; x : REFERENCE TO SB; k : ARRAY[0..0] OF REFERENCE TO SB := [REF(u)];",
        "u.c := TRUE; u.d := 9; v.l := 4; r[0] := FS(u); r[1] := LINT_TO_DINT(u.l); x REF= u; x := v; r[2] := LINT_TO_DINT(u.l) * 10 + u.d; k[0].l := 6; r[3] := LINT_TO_DINT(u.l) + SEL(u.c, 0, 1);",
        "0 7 49 7",
      ],
      [
        "arguments",
        "i : INT := 3; a : ARRAY[0..1] OF AEA; x : REFERENCE TO ARRAY[0..1] OF EA;",
        "r[0] := FI((i)); r[1] := FI(REF(i)); r[2] := i; x REF= a; x[1] := a2; r[3] := TO_INT(a[1]);",
        "4 5 5 2",
      ],
      [
        "bits",
        "v : SB; z : RSB; y : REFERENCE TO SB; w : AW := 2; p : PW;",
        "z REF= v; y REF= v; z.w.kb := TRUE; r[0] := TO_INT(v.w); IF y.w.kb THEN y.w.kb := FALSE; r[1] := 1 + TO_INT(v.w); END_IF p := ADR(w); r[2] := TO_INT(p^.1); p^.0 := TRUE; r[3] := TO_INT(w);",
        "4 1 1 3",
      ],
      [
        "BIT members",
        "u : BT2; v : BT0; x : REFERENCE TO BT0; b : EA := a1; t : REF_TO AEA;",
        "u.f1 := TRUE; u.i := 5; v.f0 := TRUE; x REF= u; x := v; r[0] := u.i; r[1] := SEL(u.f0 AND u.f1, 0, 1); t := REF(b); r[2] := TO_INT(t^);",
        "5 1 1 0",
      ],
      [
        "names",
        "c : INT := COLOR.A; s1 : SD;",
        "r[0] := COLOR.A; r[1] := c; r[2] := s1.d;",
        "6 6 6 0",
      ],
    ])("%s", (name, vars, body, values) => {
      const result = build(vars, body);
      expect(result.errors.map((e) => e.message)).toEqual([]);
      const out = compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: name,
        mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < 4; i++) std::cout << (long long)p.R[i].get() << " "; }\n`,
      });
      expect(out.trim()).toBe(values);
    });
  });
});
