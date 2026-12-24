// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A TYPE of a variable-length ARRAY[*] as a parameter works as the ARRAY[*]
 * written in place, with the TYPE in the sources or in a library.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TYPES = `TYPE V : ARRAY[*] OF INT; AV : V; V2 : ARRAY[*, *] OF INT; ST : STRUCT v : INT; END_STRUCT; VST : ARRAY[*] OF ST;
VN : ARRAY[*] OF ARRAY[0..1] OF INT; VS : ARRAY[*] OF STRING(10); VP : ARRAY[*] OF POINTER TO INT; END_TYPE
`;
const sum = (type: string, kind = "VAR_IN_OUT"): string =>
  `FUNCTION Sum : INT ${kind} a : ${type}; END_VAR VAR i : DINT; END_VAR
FOR i := LOWER_BOUND(a, 1) TO UPPER_BOUND(a, 1) DO Sum := Sum + a[i]; END_FOR END_FUNCTION
`;
const get = (type: string, value: string): string =>
  `FUNCTION Get : INT VAR_IN_OUT a : ${type}; END_VAR Get := ${value}; END_FUNCTION\n`;
const main = (vars: string, body: string): string =>
  `PROGRAM Main VAR r : INT; q : ARRAY[2..3] OF INT := [3, 4]; ${vars} END_VAR ${body} END_PROGRAM\n`;

describe.each(["sources", "library", "library's TYPE"])("in the %s", (from) => {
  const build = (pous: string, program: string): ReturnType<typeof compile> => {
    const options = { headerFileName: "generated.hpp" };
    if (from === "sources") return compile(TYPES + pous + program, options);
    const inLibrary = from === "library";
    const { archive, errors } = compileStlib(
      [{ fileName: "l.st", source: inLibrary ? TYPES + pous : TYPES }],
      { name: "LV", version: "1.0.0", namespace: "lv" },
    );
    expect(errors.map((e) => e.message)).toEqual([]);
    return compile(inLibrary ? program : pous + program, {
      ...options,
      libraries: [archive],
    });
  };
  const errorsOf = (pous: string, program: string): string[] =>
    build(pous, program).errors.map((e) => e.message);

  it("arguments of another element or rank are refused", () => {
    expect(
      errorsOf(
        sum("V"),
        main(
          "d : ARRAY[0..1] OF DINT; m : ARRAY[0..1, 0..1] OF INT;",
          "r := Sum(d); r := Sum(m); r := Sum(r);",
        ),
      ),
    ).toEqual(
      ["ARRAY[0..1] OF DINT", "ARRAY[0..1, 0..1] OF INT", "INT"].map(
        (type) =>
          `VAR_IN_OUT 'a' of type ARRAY[*] OF INT cannot be bound to a variable of type ${type}`,
      ),
    );
  });

  it("a variable of it is refused", () => {
    expect(errorsOf("", main("v : V;", ";"))).toEqual([
      expect.stringMatching(
        /^'v' is a variable-length ARRAY\[\*\] in a VAR of PROGRAM MAIN/i,
      ),
    ]);
  });

  describe.skipIf(!hasGpp)("run", () => {
    let dir = "";
    let pch = "";
    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-named-vla-"));
      pch = createPCH(dir);
    });
    afterAll(() => {
      if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
    });
    let count = 0;

    it.each<[string, string, string, string]>([
      ["a VAR_IN_OUT", sum("V"), main("", "r := Sum(a := q);"), "7"],
      ["an alias", sum("AV"), main("", "r := Sum(q);"), "7"],
      ["a VAR_INPUT", sum("V", "VAR_INPUT"), main("", "r := Sum(q);"), "7"],
      [
        "a VAR_OUTPUT",
        "FUNCTION Fill : INT VAR_OUTPUT a : V; END_VAR a[3] := 9; END_FUNCTION\n",
        main("", "Fill(a => q); r := q[3];"),
        "9",
      ],
      [
        "two dimensions",
        get("V2", "a[0, 1] + a[1, 1]"),
        main("m : ARRAY[0..1, 0..1] OF INT := [1, 2, 3, 4];", "r := Get(m);"),
        "6",
      ],
      [
        "a STRUCT element",
        get("VST", "a[1].v"),
        main("s : ARRAY[0..1] OF ST;", "s[1].v := 5; r := Get(s);"),
        "5",
      ],
      [
        "an ARRAY element",
        get("VN", "a[1][1]"),
        main(
          "n : ARRAY[0..1] OF ARRAY[0..1] OF INT;",
          "n[1][1] := 5; r := Get(n);",
        ),
        "5",
      ],
      [
        "a STRING element",
        get("VS", "LEN(a[1])"),
        main("s : ARRAY[0..1] OF STRING(10);", "s[1] := 'abc'; r := Get(s);"),
        "3",
      ],
      [
        "a pointer element",
        get("VP", "a[1]^"),
        main(
          "p : ARRAY[0..1] OF POINTER TO INT;",
          "p[1] := ADR(q[3]); r := Get(p);",
        ),
        "4",
      ],
      [
        "a FUNCTION_BLOCK's",
        "FUNCTION_BLOCK F VAR_IN_OUT a : V; END_VAR VAR_OUTPUT o : INT; END_VAR o := a[2] * a[3]; END_FUNCTION_BLOCK\n",
        main("f : F;", "f(a := q); r := f.o;"),
        "12",
      ],
      [
        "a METHOD's, through an INTERFACE that writes it in place",
        `INTERFACE I METHOD M : INT VAR_IN_OUT a : ARRAY[*] OF INT; END_VAR END_METHOD END_INTERFACE
FUNCTION_BLOCK F IMPLEMENTS I METHOD PUBLIC M : INT VAR_IN_OUT a : V; END_VAR M := a[2] - a[3]; END_METHOD END_FUNCTION_BLOCK\n`,
        main("f : F; i : I;", "i := f; r := i.M(q);"),
        "-1",
      ],
      [
        "passed on",
        sum("ARRAY[*] OF INT") +
          "FUNCTION Pass : INT VAR_IN_OUT a : V; END_VAR Pass := Sum(a); END_FUNCTION\n",
        main("", "r := Pass(q);"),
        "7",
      ],
    ])("%s", (_name, pous, program, expected) => {
      const result = build(pous, program);
      expect(result.errors.map((e) => e.message)).toEqual([]);
      expect(
        compileAndRunStandalone({
          tempDir: dir,
          pchPath: pch,
          headerCode: result.headerCode,
          cppCode: result.cppCode,
          testName: `vla${count++}`,
          mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); }\n`,
        }).trim(),
      ).toBe(expected);
    });
  });
});

describe("the index count of an ARRAY[*]", () => {
  it("is its number of dimensions", () => {
    const errors = (type: string, value: string): string[] =>
      compile(TYPES + get(type, value) + main("", ";")).errors.map(
        (w) => w.message,
      );
    expect(errors("V", "a[0, 1]")[0]).toContain(
      "'a' has 1 dimension but is indexed with 2 indices.",
    );
    expect(errors("ARRAY[*, *] OF INT", "a[0]")[0]).toContain(
      "'a' has 2 dimensions but is indexed with 1 index.",
    );
    expect(errors("V2", "a[0, 1]")).toEqual([]);
  });
});
