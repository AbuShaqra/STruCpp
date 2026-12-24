// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A REFERENCE TO an enumeration bound to a variable of another enumeration or
 * integer of the same base type, and the reverse, under enum_conversions.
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

const TYPES = `TYPE EA : (a0, a1, a2); EB : (b0, b1, b2); EC : (c0, c1) DINT; REA : REFERENCE TO EA; ALB : EB; SB : STRUCT e : EB; END_STRUCT END_TYPE
FUNCTION FR : INT VAR_INPUT x : REFERENCE TO EA; END_VAR x := a2; FR := TO_INT(x); END_FUNCTION
FUNCTION FN : INT VAR_INPUT x : REFERENCE TO INT; END_VAR FN := x; x := 2; END_FUNCTION
FUNCTION_BLOCK FF VAR_INPUT x : REFERENCE TO EA; END_VAR x := a1; END_FUNCTION_BLOCK
FUNCTION_BLOCK FP VAR e : EB; d : REFERENCE TO EA REF= e; k : REA REF= e; END_VAR
PROPERTY PUBLIC Pr : REFERENCE TO EA
GET
Pr REF= e;
END_GET
END_PROPERTY
METHOD PUBLIC Sum : INT d := a1; Sum := TO_INT(e) * 10; k := a2; Sum := Sum + TO_INT(e); END_METHOD
END_FUNCTION_BLOCK
`;

describe.each(["sources", "library"])("types of the %s", (from) => {
  const build = (program: string, features = FEATURES) => {
    const libraries = [];
    if (from === "library") {
      const { archive, errors } = compileStlib(
        [{ fileName: "l.st", source: TYPES }],
        { name: "LE", version: "1.0.0", namespace: "le", features: FEATURES },
      );
      expect(errors).toEqual([]);
      libraries.push(archive);
    }
    return compile(from === "library" ? program : TYPES + program, {
      features,
      headerFileName: "generated.hpp",
      libraries,
    });
  };
  const program = (vars: string, body: string): string =>
    `PROGRAM Main VAR r : ARRAY[0..4] OF DINT; b : EB := b1; ra : REFERENCE TO EA; ${vars} END_VAR ${body} END_PROGRAM`;

  it("another base type is refused, any other enumeration without conversions", () => {
    const messages = (body: string, vars = "", features = FEATURES) =>
      build(program(vars, body), features).errors.map((e) => e.message);
    expect(messages("ra REF= c;", "c : EC;")).toEqual([
      "REFERENCE TO EA cannot refer to an EC variable",
    ]);
    expect(messages("r[0] := FR(w);", "w : WORD;")).toEqual([
      "REFERENCE TO EA cannot refer to a WORD variable",
    ]);
    expect(messages(";", "c : EC; x : REA REF= c;")).toEqual([
      "REFERENCE TO EA cannot refer to an EC variable",
    ]);
    expect(
      messages("ra REF= b;", "", [...FEATURES, "-enum_conversions"]),
    ).toEqual(["REFERENCE TO EA cannot refer to an EB variable"]);
  });

  describe.skipIf(!hasGpp)("run", () => {
    let dir = "";
    let pch = "";
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-enumref-"));
      pch = createPCH(dir);
    });
    afterAll(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const run = (name: string, vars: string, body: string): string => {
      const result = build(program(vars, body));
      expect(result.errors.map((e) => e.message)).toEqual([]);
      return compileAndRunStandalone({
        tempDir: dir,
        pchPath: pch,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: name,
        mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); for (int i = 0; i < 5; i++) std::cout << (long long)p.R[i].get() << " "; }\n`,
      }).trim();
    };

    it("REF= to a variable, an alias, a member, a reference and an integer", () => {
      expect(
        run(
          "stores",
          "al : ALB; s : SB; rb : REFERENCE TO EB; i : INT; p : POINTER TO EB; rn : REFERENCE TO INT;",
          "ra REF= al; ra := a2; r[0] := TO_INT(al); ra REF= s.e; ra := a1; r[1] := TO_INT(s.e); rb REF= b; ra REF= rb; ra := a2; r[2] := TO_INT(b); ra REF= i; ra := a1; rn REF= b; r[3] := i * 10 + rn; p := ADR(b); ra REF= p^; ra := a0; r[4] := TO_INT(b);",
        ),
      ).toBe("2 1 2 12 0");
    });

    it("inputs, declarations and a property", () => {
      expect(
        run(
          "inputs",
          "f : FF; g : FP; n : EB := b1;",
          "r[0] := FR(b) * 10 + TO_INT(b); r[1] := FN(n) * 10 + TO_INT(n); f(x := b); r[2] := TO_INT(b); r[3] := g.Sum(); r[4] := TO_INT(g.Pr);",
        ),
      ).toBe("22 12 1 12 2");
    });
  });
});
