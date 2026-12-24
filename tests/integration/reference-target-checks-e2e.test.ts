// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * What references, pointers and library types stand for: a program g++ cannot
 * build is refused, with types of the sources and of a library, and the forms
 * beside it build and run.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `TYPE SR : INT(0..5); SR2 : INT(0..9); AI : INT; AAI : AI; EN : (e1, e2); TS : STRING(10);
ST : STRUCT a : INT; END_STRUCT; AST : ST; ST2 : STRUCT a : INT; END_STRUCT; RI : REF_TO INT; END_TYPE
FUNCTION GetV : INT GetV := 1; END_FUNCTION
FUNCTION GetR : REF_TO INT GetR := NULL; END_FUNCTION
FUNCTION GetA : RI GetA := NULL; END_FUNCTION
FUNCTION GetD : REF_TO DINT GetD := NULL; END_FUNCTION
`;

const build = (
  from: string,
  program: string,
  types = TYPES,
): ReturnType<typeof compile> => {
  const options = { features: FEATURES, headerFileName: "generated.hpp" };
  if (from === "sources") return compile(types + program, options);
  const { archive, errors } = compileStlib(
    [{ fileName: "l.st", source: types }],
    { name: "LT", version: "1.0.0", namespace: "lt", features: FEATURES },
  );
  expect(errors).toEqual([]);
  return compile(program, { ...options, libraries: [archive] });
};
const main = (vars: string, body: string): string =>
  `PROGRAM Main VAR r : INT; ${vars} END_VAR ${body} END_PROGRAM\n`;
const errorsOf = (from: string, program: string, types?: string): string[] =>
  build(from, program, types).errors.map((e) => e.message);

let dir = "";
let pch = "";
let count = 0;
beforeAll(() => {
  if (!hasGpp) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-ref-targets-"));
  pch = createPCH(dir);
});
afterAll(() => {
  if (dir !== "") fs.rmSync(dir, { recursive: true, force: true });
});
const run = (from: string, program: string, types?: string): string => {
  const result = build(from, program, types);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return compileAndRunStandalone({
    tempDir: dir,
    pchPath: pch,
    headerCode: result.headerCode,
    cppCode: result.cppCode,
    testName: `target${count++}`,
    mainCode: `#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); }\n`,
  }).trim();
};

describe.each(["sources", "library"])("types of the %s", (from) => {
  const unrelated = (a: string, b: string): string =>
    `Cannot compare REF_TO ${a} with REF_TO ${b}: the targets are unrelated types`;
  const held = (a: string, b: string): string =>
    `Cannot assign REF_TO ${a} to REF_TO ${b}: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type`;

  it.each([
    ["SR", "DINT"],
    ["AI", "DINT"],
    ["AAI", "WORD"],
    ["AST", "ST2"],
    ["EN", "INT"],
    ["TS", "INT"],
  ])("REF_TO %s is no REF_TO %s", (a, b) => {
    const vars = `v : ${b}; p : REF_TO ${a}; q : REF_TO ${b};`;
    const shown = a === "TS" ? "STRING(10)" : a;
    expect(errorsOf(from, main(vars, "p := REF(v);"))).toEqual([
      held(b, shown),
    ]);
    const compared = errorsOf(from, main(vars, "IF p = q THEN ; END_IF"));
    expect(compared).toEqual([
      expect.stringMatching(
        /^Cannot compare .*the targets are unrelated types$/,
      ),
    ]);
    expect(errorsOf(from, main(vars, "p := q;"))).toHaveLength(1);
  });

  it("a subrange's variable is held apart from its base's", () => {
    const vars = "i : INT; s : SR; p : REF_TO SR; q : REF_TO INT;";
    expect(errorsOf(from, main(vars, "p := REF(i);"))).toHaveLength(1);
    expect(errorsOf(from, main(vars, "q := REF(s);"))).toHaveLength(1);
    expect(errorsOf(from, main(vars, "p := q;"))).toHaveLength(1);
    expect(errorsOf(from, main(vars, "q := p;"))).toHaveLength(1);
  });

  it("an ARRAY of another element is no target of REF_TO ARRAY", () => {
    for (const [a, b] of [
      ["SR", "INT"],
      ["AI", "INT"],
      ["EN", "INT"],
      ["ST", "ST2"],
      ["INT", "SR"],
    ] as const) {
      const [x, y] = [`ARRAY[0..1] OF ${a}`, `ARRAY[0..1] OF ${b}`];
      expect(
        errorsOf(
          from,
          main(`v : ${x}; p : REF_TO ${y};`, "IF p = REF(v) THEN ; END_IF"),
        ),
      ).toEqual([unrelated(y, x)]);
      const named = `TYPE X : ${x}; Y : ${y}; END_TYPE `;
      expect(
        errorsOf(from, named + main("v : X; p : REF_TO Y;", "p := REF(v);")),
      ).toHaveLength(1);
    }
  });

  it("the initial value of a global REF_TO is a reference of its type", () => {
    const only =
      "A global REF_TO initial value takes only NULL, REF(...), ADR(...) or a REF_TO value of the same type; assign 'p' in the body instead";
    const global = (value: string): string[] =>
      errorsOf(
        from,
        `VAR_GLOBAL i : INT; d : DINT; p : REF_TO INT := ${value}; END_VAR ` +
          main("", "r := 1;"),
      );
    expect(global("GetV()")).toEqual([only]);
    expect(global("ABS(i)")).toEqual([only]);
    expect(global("GetD()")).toEqual([held("DINT", "INT")]);
    expect(global("REF(d)")).toEqual([held("DINT", "INT")]);
    expect(global("ADR(d)")).toEqual([held("DINT", "INT")]);
    for (const value of ["GetR()", "GetA()", "REF(i)", "ADR(i)", "NULL"]) {
      expect(global(value)).toEqual([]);
    }
  });

  it.skipIf(!hasGpp)("related references build and run", () => {
    expect(
      run(
        from,
        `VAR_GLOBAL i : INT := 40; g : REF_TO AI := REF(i); END_VAR ` +
          main(
            `a : AAI := 3; p : REF_TO AI; s : SR; t : REF_TO SR2; v : ARRAY[0..1] OF SR; w : REF_TO ARRAY[0..1] OF SR2;
c : ARRAY[0..1] OF AI; x : REF_TO ARRAY[0..1] OF AI; l : ARRAY[0..1] OF STRING; y : REF_TO ARRAY[0..1] OF STRING(80);`,
            `p := REF(a); r := p^ + g^; IF t = REF(s) THEN r := 0; END_IF IF w = REF(v) THEN r := 0; END_IF
x := REF(c); IF x = REF(c) THEN r := r + 100; END_IF y := REF(l); IF y = REF(l) THEN r := r + 200; END_IF`,
          ),
      ),
    ).toBe("343");
  });
});
