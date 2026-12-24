/**
 * What an inherited name means: a variable of a base named like an enumeration
 * TYPE, and a library block's variable that hides a PROPERTY of its base.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const SETS = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" as const }],
  ["twincat3", TWINCAT_PROFILE],
] as const;

describe.skipIf(!hasGpp)("names a block inherits", () => {
  let dir = "";
  let pch = "";
  let count = 0;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-inherited-names-"));
    pch = createPCH(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (
    set: (typeof SETS)[number][1],
    library: string,
    main: string,
  ): string => {
    const lib =
      library === ""
        ? undefined
        : compileStlib([{ source: library, fileName: "la.st" }], {
            name: "la",
            version: "1.0.0",
            namespace: "la",
            ...set,
          });
    expect(lib?.errors ?? []).toEqual([]);
    const result = compile(main, {
      ...set,
      headerFileName: "generated.hpp",
      ...(lib ? { libraries: [lib.archive] } : {}),
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `inherited_${count++}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  static strucpp::Program_MAIN prog;
  prog.run();
  for (int i = 0; i < 4; i++) std::cout << prog.R[i].get() << " ";
}
`,
    }).trim();
  };

  const BASE = `TYPE Mode : (Off, Speed := 7); Only : (P1, P2); ST_Mode : STRUCT Speed : INT := 4; END_STRUCT; END_TYPE
FUNCTION_BLOCK A VAR_OUTPUT mode : ST_Mode; only : ST_Mode; END_VAR END_FUNCTION_BLOCK
`;
  const USE = `FUNCTION_BLOCK B EXTENDS A VAR_OUTPUT o, p, q : INT; e : Mode; END_VAR
o := mode.Speed + 1; mode.Speed := 9; p := mode.Speed; q := only.Speed;
e := Mode#Speed; END_FUNCTION_BLOCK
PROGRAM Main VAR x : B; END_VAR VAR_OUTPUT r : ARRAY[0..3] OF INT; END_VAR
x(); r[0] := x.o; r[1] := x.p; r[2] := x.q; IF x.e = Mode#Speed THEN r[3] := 1; END_IF; END_PROGRAM`;

  describe.each(SETS)("%s", (_name, set) => {
    it("reads a member of a variable named like an enumeration", () => {
      expect(run(set, "", BASE + USE)).toBe("5 9 4 1");
      expect(run(set, BASE, USE)).toBe("5 9 4 1");
    });
  });

  const HIDING = (access: string): string => `
FUNCTION_BLOCK FA VAR_OUTPUT k : INT := 1; END_VAR
PROPERTY ${access} P : INT GET P := k; END_GET SET k := P; END_SET END_PROPERTY END_FUNCTION_BLOCK
FUNCTION_BLOCK FM EXTENDS FA END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FM VAR_INPUT P : INT := 5; END_VAR VAR_OUTPUT o : INT; END_VAR o := P; END_FUNCTION_BLOCK
`;
  const HIDDEN = (block: string): string => `
${block === "FC" ? "FUNCTION_BLOCK FC EXTENDS FB P := P + 1; SUPER^(); END_FUNCTION_BLOCK" : ""}
PROGRAM Main VAR x : ${block}; END_VAR VAR_OUTPUT r : ARRAY[0..3] OF INT; END_VAR
x.P := 8; x(); r[0] := x.o; r[1] := x.k; r[2] := x.P; END_PROGRAM`;

  it.each(["PRIVATE", "PUBLIC"])(
    "takes a variable of a library block before a %s PROPERTY it hides",
    (access) => {
      expect(run({}, "", HIDING(access) + HIDDEN("FB"))).toBe("8 1 8 0");
      expect(run({}, HIDING(access), HIDDEN("FB"))).toBe("8 1 8 0");
      expect(run(TWINCAT_PROFILE, HIDING(access), HIDDEN("FC"))).toBe(
        "9 1 9 0",
      );
    },
  );

  const MAIN = (calls: string): string => `
PROGRAM Main VAR c : C; END_VAR VAR_OUTPUT r : ARRAY[0..3] OF INT; END_VAR
${calls} END_PROGRAM`;
  const SUM = `FUNCTION_BLOCK A VAR_OUTPUT n : INT; END_VAR VAR_TEMP s, i : INT; END_VAR
FOR i := 1 TO 4 DO s := s + i; END_FOR; n := s; END_FUNCTION_BLOCK`;
  const BY_METHOD = `
FUNCTION_BLOCK C EXTENDS A
METHOD PUBLIC M SUPER^(); END_METHOD
METHOD PUBLIC Two SUPER^(); SUPER^(); END_METHOD END_FUNCTION_BLOCK`;
  const HIDDEN_TEMP = (type: string): string => `
FUNCTION_BLOCK A VAR_OUTPUT n : INT; END_VAR VAR_TEMP t1 : INT := 2; END_VAR t1 := t1 + 1; n := t1; END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS A VAR_OUTPUT o : INT; END_VAR VAR_TEMP t1 : ${type} := 3; END_VAR
SUPER^(); t1 := t1 + 1; o := TO_INT(t1); END_FUNCTION_BLOCK`;

  it.each([
    ["default", {}],
    ["twincat3", TWINCAT_PROFILE],
  ] as const)("sets a base's VAR_TEMP back at each SUPER^() (%s)", (_, set) => {
    const calls = MAIN(
      "c.M(); r[0] := c.n; c.M(); r[1] := c.n; c.Two(); r[2] := c.n; c(); r[3] := c.n;",
    );
    expect(run(set, "", SUM + BY_METHOD + calls)).toBe("10 10 10 10");
    expect(run(set, SUM, BY_METHOD + calls)).toBe("10 10 10 10");
    for (const type of ["INT", "LREAL"]) {
      const hidden = MAIN("c(); c(); r[0] := c.n; r[1] := c.o;");
      expect(run(set, "", HIDDEN_TEMP(type) + hidden)).toBe("3 4 0 0");
    }
  });
});
