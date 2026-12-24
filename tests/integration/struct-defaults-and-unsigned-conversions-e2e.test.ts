// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E of STRUCT defaults that read other fields or take addresses, and of
 * conversions and divisions of unsigned integers, with the real TwinCAT profile.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { nodeDialectIO } from "../../src/node/dialect-io.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

type Options = NonNullable<Parameters<typeof compile>[1]>;
const DEFAULT: Options = {};
const TWINCAT: Options = {
  dialect: "twincat3",
  dialectFiles: [path.resolve(__dirname, "../../dialects/twincat3.json")],
  dialectIO: nodeDialectIO,
};

let tempDir: string;
let pchPath: string;
let runs = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-defaults-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

const errors = (source: string, options: Options): string[] =>
  compile(source, options).errors.map((e) => e.message);

/** The values of R1 to R`count` of PROGRAM Main after one cycle. */
function run(source: string, count: number, options: Options): string {
  const result = compile(source, {
    ...options,
    headerFileName: "generated.hpp",
  });
  expect(result.errors).toEqual([]);
  const values = Array.from({ length: count }, (_, i) =>
    `(i ? " " : "") << +p.R${i + 1}.get()`.replace("i ?", `${i} ?`),
  ).join(" << ");
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `defaults_${runs++}`,
    mainCode: `#include <iostream>
#include "generated.hpp"
int main() {
  static strucpp::Program_MAIN p;
  p.run();
  std::cout.precision(17);
  std::cout << ${values};
}`,
  }).trim();
}

describe("a STRUCT default that names another field", () => {
  const HIDDEN = (field: string): string =>
    `The default of STRUCT field '${field}' reads a member or element of the field 'CP'; write '.CP' for the global constant`;
  const program = (
    fields: string,
    globals: string,
    body = "r1 := s.o;",
  ): string => `TYPE T1 : STRUCT x : INT := 7; END_STRUCT;
E1 : (aa, bb, cc);
S : STRUCT ${fields} END_STRUCT; END_TYPE
${globals === "" ? "" : `VAR_GLOBAL CONSTANT ${globals} END_VAR`}
PROGRAM Main VAR s : S; r1, r2, r3 : INT; END_VAR ${body} END_PROGRAM`;

  it.each([
    ["o : INT := CP[1]; cp : INT;", "CP : ARRAY[0..1] OF INT := [4, 5];"],
    [
      "cp : INT; o : INT := CP[1] + 1;",
      "CP : ARRAY[0..1] OF INT := [4, 5];",
      1,
    ],
    ["o : INT := CP.x; cp : INT;", "CP : T1 := (x := 5);"],
    ["o : INT := CP.x; cp : ARRAY[0..1] OF INT;", "CP : T1 := (x := 5);"],
    ["o : INT := CP[0]; cp : T1;", "CP : ARRAY[0..1] OF INT := [4, 5];"],
  ])("is refused past the field's type: %s", (fields, globals) => {
    expect(errors(program(fields, globals), TWINCAT)).toEqual([HIDDEN("S.o")]);
    expect(errors(program(fields, globals), DEFAULT)).toEqual([]);
  });

  it("is refused where the types do not fit", () => {
    const text = program(
      "a : STRING := N; n : INT := 4;",
      "N : STRING := 'a';",
      "",
    );
    expect(errors(text, TWINCAT)).toEqual(["Cannot assign INT to STRING"]);
    expect(errors(text, DEFAULT)).toEqual([]);
    for (const options of [DEFAULT, TWINCAT]) {
      expect(
        errors(program("n : STRING := 'a'; a : INT := N;", "", ""), options),
      ).toEqual(["Cannot assign STRING to INT"]);
      expect(
        errors(
          program(
            "n : STRING := 'a'; a : ARRAY[0..1] OF INT := [1, N];",
            "",
            "",
          ),
          options,
        ),
      ).toEqual(["Cannot assign STRING to INT"]);
      expect(
        errors(program("n : INT := 1; a : INT := N.x;", "", ""), options),
      ).toEqual(["A value of type 'INT' has no member 'x'"]);
    }
  });

  it.skipIf(!hasGpp)("reads the field's element, member or bit", () => {
    const text = program(
      `o : INT := CP[1]; cp : ARRAY[0..1] OF INT := [8, 9];
       t : T1; m : INT := T.x; n : INT := 2; b : BOOL := N.1; c : BOOL := N.0;`,
      "CP : ARRAY[0..1] OF INT := [4, 5]; T : T1 := (x := 3);",
      "r1 := s.o; r2 := s.m; r3 := SEL(s.b, 0, 10) + SEL(s.c, 0, 1);",
    );
    expect(run(text, 3, TWINCAT)).toBe("9 7 10");
  });

  it.skipIf(!hasGpp)("goes before a library's constant of its name", () => {
    const library = compileStlib(
      [
        {
          fileName: "l.st",
          source:
            "VAR_GLOBAL CONSTANT N : INT := 3; CP : ARRAY[0..1] OF INT := [4, 5]; END_VAR",
        },
      ],
      { name: "Lib", version: "1.0.0", namespace: "Lib" },
    );
    expect(library.success).toBe(true);
    const libraries = [library.archive];
    const text = program("n : INT := 1; o : INT := N;", "");
    expect(run(text, 1, { ...TWINCAT, libraries })).toBe("1");
    expect(run(text, 1, { ...DEFAULT, libraries })).toBe("3");
    expect(
      errors(program("cp : INT; o : INT := CP[1];", ""), {
        ...TWINCAT,
        libraries,
      }),
    ).toEqual([HIDDEN("S.o").replace("'CP'", "'cp'")]);
  });

  it.skipIf(!hasGpp)(
    "reads an enumeration's value beside a field of its name",
    () => {
      const text = program(
        "e1 : INT := 1; o : INT := E1.cc; q : INT := E1 + 5; l : ARRAY[0..1] OF E1 := [E1.cc, E1.bb];",
        "",
        "r1 := s.o; r2 := s.q; r3 := SEL(s.l[0] = E1.cc, 0, 1);",
      );
      for (const options of [DEFAULT, TWINCAT]) {
        expect(run(text, 3, options)).toBe("2 6 1");
      }
    },
  );
});
