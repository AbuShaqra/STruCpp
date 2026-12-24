// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * MIN, MAX and LIMIT of signed and unsigned integers, ABS of an unsigned
 * number and CASE of the complement of an enumeration.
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
      path.resolve(__dirname, "../../dialects/twincat3.json"),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES =
  "TYPE ES : SINT (e0 := 0, e7 := 7); AU : UDINT; SU : UDINT(0..50); END_TYPE\n";
const VARS =
  "d : DINT := -1; d2 : DINT := 9; ud : UDINT := 1; l : LINT := -5; ul : ULINT := 3; i : INT := -2; u : UINT := 100; u3 : UINT := 300; dw : DWORD := 4; e : ES := ES.e7; au : AU := 6; su : SU := 6; q : LINT;";
const source = (body: string) =>
  `${TYPES}PROGRAM Main VAR r : ARRAY[0..3] OF DINT; ${VARS} END_VAR ${body} END_PROGRAM`;
const warnings = (body: string, features?: string[]) =>
  compile(source(body), features === undefined ? {} : { features })
    .warnings.map((w) => w.message)
    .filter((m) => m.includes("compare"));

describe("messages", () => {
  it("names the type MAX compares in with same_width_comparison", () => {
    expect(warnings("q := MAX(d, ud);", FEATURES)).toEqual([
      "MAX mixes UDINT and DINT: compared as DINT, not by value; convert one of them",
    ]);
    expect(warnings("q := LIMIT(d, ul, d2);", FEATURES)).toEqual([
      "LIMIT mixes ULINT and DINT: compared as LINT, not by value; convert one of them",
    ]);
  });

  it("says that they are compared unsigned without it", () => {
    expect(warnings("q := MAX(d, ud);")).toEqual([
      "MAX compares UDINT and DINT as unsigned: a negative value counts as a large UDINT; convert one of them",
    ]);
  });

  it("refuses the mix under iec-3", () => {
    expect(
      compile(source("q := MAX(d, ud);"), {
        dialect: "iec-3",
      }).errors.map((x) => x.message),
    ).toContainEqual(expect.stringContaining("MAX compares UDINT and DINT"));
  });
});

describe.skipIf(!hasGpp)("values", () => {
  let dir = "";
  let pch = "";
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-mixed-selection-"));
    pch = createPCH(dir);
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const run = (name: string, body: string, features?: string[]) => {
    const result = compile(source(body), {
      headerFileName: "generated.hpp",
      ...(features === undefined ? {} : { features }),
    });
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `int main() { strucpp::Program_MAIN p; p.run();
  for (int i = 0; i < 4; ++i) std::cout << (i ? " " : "") << +p.R.at(i).get(); return 0; }`,
    }).trim();
  };

  it.each([
    [
      "32 bits",
      "q := MAX(d, ud); r[0] := TO_INT(q); q := MAX(ud, d); r[1] := TO_INT(q); q := MIN(d, ud); r[2] := TO_INT(q); q := LIMIT(d, ud, d2); r[3] := TO_INT(q);",
      "1 1 -1 1",
    ],
    [
      "64 bits",
      "q := MAX(l, ul); r[0] := TO_INT(q); q := MIN(ul, l); r[1] := TO_INT(q); q := MIN(d, ul); r[2] := TO_INT(q); q := MIN(i, ud); r[3] := TO_INT(q);",
      "3 -5 -1 -2",
    ],
    [
      "bit strings, aliases, subranges and sums",
      "q := MIN(d, dw); r[0] := TO_INT(q); q := MIN(d2, au, d); r[1] := TO_INT(q); q := MIN(IN1 := su, IN2 := d); r[2] := TO_INT(q); q := MIN(d - 1, ud + 1); r[3] := TO_INT(q);",
      "-1 -1 -1 -2",
    ],
    [
      "large values and constants",
      "ud := 4294967295; q := MAX(d2, ud); r[0] := TO_INT(q); q := MAX(ud, 5); r[1] := SEL(q = 4294967295, 0, 1); q := MIN(l, ud); r[2] := TO_INT(q); q := MAX(i, u); r[3] := TO_INT(q);",
      "9 1 -5 100",
    ],
    [
      "ABS",
      "q := ABS(u - u3); r[0] := TO_INT(q); q := ABS(d); r[1] := TO_INT(q); q := ABS(u); r[2] := TO_INT(q); q := ABS(-ud); r[3] := TO_INT(q);",
      "-200 1 100 1",
    ],
    [
      "CASE NOT of an enumeration",
      "CASE NOT e OF -8: r[0] := 1; ELSE r[0] := 2; END_CASE CASE NOT e OF ES.e7: r[1] := 1; 248: r[1] := 3; END_CASE e := NOT e; r[2] := TO_INT(e); CASE (NOT(e)) OF ES.e7: r[3] := 1; ELSE r[3] := 2; END_CASE",
      "2 3 -8 1",
    ],
  ])("%s, in the TwinCAT set", (name, body, expected) => {
    expect(run(`tc ${name.replace(/\W/g, "")}`, body, FEATURES)).toBe(expected);
  });

  it("takes three arguments of mixed types", () => {
    expect(
      run(
        "three",
        "q := MIN(i, u, i); r[0] := TO_INT(q); q := MAX(i, u, i, u3); r[1] := TO_INT(q); q := MIN(l, ud, l); r[2] := TO_INT(q); q := MIN(u, d, u); r[3] := TO_INT(q);",
      ),
    ).toBe("-2 300 -5 -1");
  });

  it("takes an alias and a subrange beside another integer type", () => {
    expect(
      run(
        "aliases",
        "q := MIN(d2, au, d2); r[0] := TO_INT(q); q := MAX(d2, su, au); r[1] := TO_INT(q); q := ABS(au); r[2] := TO_INT(q);",
      ),
    ).toBe("6 9 6 0");
  });
});
