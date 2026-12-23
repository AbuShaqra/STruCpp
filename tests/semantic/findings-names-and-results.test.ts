// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile } from "../../src/index.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const errors = (
  source: string,
  features: readonly string[] = FEATURES,
): string[] =>
  compile(source, { features: [...features] }).errors.map((e) => e.message);

const main = (decls: string, body: string): string =>
  `PROGRAM Main\nVAR ${decls} END_VAR\n${body}\nEND_PROGRAM\n`;

describe("a member given twice in a structure initializer", () => {
  const source = (value: string): string =>
    `TYPE ST : STRUCT a : INT; b : INT; END_STRUCT; END_TYPE
${main(`v : ST := (a := ${value}, b := 2, a := 5);`, "v.b := 1;")}`;

  it("checks the value that is not kept", () => {
    expect(errors(source("3"))).toEqual([]);
    expect(errors(source("'x'"))).toEqual(["Cannot assign STRING to INT"]);
    expect(errors(source("nope"))).toEqual(["Undeclared variable 'nope'"]);
  });

  it("is refused without repeated_named_args", () => {
    expect(errors(source("3"), ["-repeated_named_args"])).toEqual([
      "Parameter 'a' of 'ST' is given more than once",
    ]);
  });
});

describe("the address of an enumeration value", () => {
  const TYPES = "TYPE E : (A0, A1); END_TYPE\n";

  it.each(["ADR(A1)", "ADR((A1))", "ADR(E.A1)", "REF(A1)"])(
    "refuses %s",
    (value) => {
      const found = errors(TYPES + main("p : POINTER TO E;", `p := ${value};`));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(
        /^'(E\.)?A1' is an enumeration value, which has no address$/,
      );
    },
  );
});

describe("a store into a call's result", () => {
  const POUS = `FUNCTION_BLOCK FB
VAR i : INT; END_VAR
METHOD GR : REFERENCE TO INT
GR REF= i;
END_METHOD
METHOD GV : INT
GV := i;
END_METHOD
END_FUNCTION_BLOCK
`;

  it("is taken for a REFERENCE TO only", () => {
    expect(errors(POUS + main("f : FB;", "f.GR() := 3;"))).toEqual([]);
    expect(errors(POUS + main("f : FB;", "f.GV() := 3;"))).toEqual([
      "A call result cannot be written: it is a temporary value; assign the result to a variable first",
    ]);
    expect(errors(POUS + main("f : FB;", "f.GR() := 'a';"))).toEqual([
      "Cannot assign STRING to INT",
    ]);
  });

  it("needs call_result_access", () => {
    const found = errors(POUS + main("f : FB;", "f.GR() := 3;"), [
      "-call_result_access",
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("An assignment to a call result");
    expect(found[0]).toContain("call_result_access");
  });
});

describe("a returned pointer with an offset", () => {
  it("is an address, without a warning", () => {
    const r = compile(
      `FUNCTION_BLOCK FB
VAR a : ARRAY[0..3] OF INT; END_VAR
METHOD PT : POINTER TO INT
PT := ADR(a[0]);
END_METHOD
END_FUNCTION_BLOCK
${main("f : FB; q : POINTER TO INT;", "q := f.PT() + 2;")}`,
      { features: FEATURES },
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual([]);
  });
});
