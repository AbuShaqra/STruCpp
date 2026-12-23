// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Comparisons and FOR loops that mix signed and unsigned integers, with
 * same_width_comparison and without it, and the types a loop variable has.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

const TYPES = `TYPE TA : UDINT; TS : DINT(-10..10); TU : UINT(0..100); TZ : INT(0..3); TL : LINT(-10..10); END_TYPE
`;
const VARIABLES = `ud : UDINT := 5; ue : UDINT := 0; ul : ULINT := 5; u : UINT; dw : DWORD; k : UDINT; j : DINT; i : INT; x : TA; y : TS;
z : TU; w : TZ; d1 : DINT := -8; d0 : DINT; dm : DINT := -1; im : INT := -1; l1 : LINT := -8; u3 : UDINT := 3; big : UDINT := 4294967295;
ts1 : TS := -8; tl1 : TL := -8; tu1 : TU := 5; n : DINT;`;

/** Expression, value in TwinCAT, value where numbers are compared. */
const COMPARISONS: Array<[string, boolean, boolean]> = [
  ["d1 < ud", true, true],
  ["d1 = 4294967288", false, false],
  ["d1 = UDINT#4294967288", true, false],
  ["UDINT#5 > d1", true, true],
  ["d1 < UDINT#5", true, true],
  ["l1 < ULINT#5", true, true],
  ["ud > KN", true, true],
  ["ud > -1", false, true],
  ["ud > DINT#-1", true, true],
  ["ud > LINT#-1", true, true],
  ["ud > -3000000000", false, true],
  ["big > KN", false, true],
  ["big > DINT#5", false, true],
  ["ul > -1", false, true],
  ["u > -1", false, true],
  ["ts1 < ud", true, true],
  ["tl1 < ul", true, true],
  ["d1 < tu1", true, true],
  ["tu1 > -1", false, true],
];

/** Loop, its iterations in TwinCAT, and where numbers are compared; 9 is endless. */
const LOOPS: Array<[string, number, number]> = [
  ["j := 2 TO ue BY -1", 3, 3],
  ["i := 2 TO ue BY -1", 3, 3],
  ["j := -2 TO u3", 6, 6],
  ["j := -2 TO big", 2, 9],
  ["k := 2 TO d0 BY -1", 3, 9],
  ["k := 2 TO dm BY -1", 4, 9],
  ["k := 0 TO dm", 0, 0],
  ["k := 0 TO -1", 9, 0],
  ["k := 5 TO u3 BY -1", 3, 3],
  ["u := 5 TO 3 BY -1", 3, 3],
  ["k := 6 TO 1 BY -2", 3, 3],
  ["dw := 2 TO d0 BY -1", 3, 9],
  ["j := 3 TO 1 BY dm", 3, 3],
  ["k := 3 TO 1 BY dm", 3, 3],
  ["i := 1 TO 3 BY im", 0, 0],
  ["j := 1 TO 3 BY -im", 3, 3],
  ["x := 5 TO u3 BY -1", 3, 3],
  ["y := 2 TO ue BY -1", 3, 3],
  ["y := dm TO 2", 4, 4],
  ["z := 98 TO 100", 3, 3],
  ["w := 0 TO 3", 4, 4],
  ["w := 3 TO 0 BY -1", 4, 4],
];

const PROGRAM = `${TYPES}PROGRAM Main
VAR r : ARRAY[0..${COMPARISONS.length + LOOPS.length - 1}] OF DINT; ${VARIABLES} END_VAR
VAR CONSTANT KN : DINT := -1; END_VAR
${COMPARISONS.map(([e], at) => `IF ${e} THEN r[${at}] := 1; END_IF`).join("\n")}
${LOOPS.map(
  ([head], at) => `n := 0;
FOR ${head} DO n := n + 1; IF n >= 9 THEN EXIT; END_IF END_FOR
r[${COMPARISONS.length + at}] := n;`,
).join("\n")}
END_PROGRAM
`;

describe.skipIf(!hasGpp)("mixed signs — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-mixedsign-"));
    pchPath = createPCH(tempDir);
  });

  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each([
    ["as TwinCAT does", TWINCAT, 1],
    [
      "by value without same_width_comparison",
      TWINCAT.filter((f) => f !== "+same_width_comparison"),
      2,
    ],
  ] as const)("compares %s", (name, features, column) => {
    const result = compile(PROGRAM, {
      features: [...features],
      headerFileName: "generated.hpp",
    });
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
  for (int i = 0; i < ${COMPARISONS.length + LOOPS.length}; ++i)
    std::cout << static_cast<int32_t>(program.R[i]) << " ";
  return 0;
}
`,
    });
    const values = output.trim().split(" ").map(Number);
    const all = [...COMPARISONS, ...LOOPS];
    expect(all.map(([text], at) => `${text}: ${values[at]}`)).toEqual(
      all.map((row) => `${row[0]}: ${Number(row[column])}`),
    );
  });
});

describe("loop variables", () => {
  it.each([["iec-3"], [undefined]] as const)(
    "of an alias or a subrange (dialect %s)",
    (dialect) => {
      const result = compile(
        `TYPE TA : UDINT; END_TYPE
TYPE TS : INT(0..9); END_TYPE
PROGRAM Main VAR a : TA; s : TS; n : INT; END_VAR
FOR a := 0 TO 3 DO n := n + 1; END_FOR;
FOR s := 0 TO 3 DO n := n + 1; END_FOR;
END_PROGRAM`,
        dialect === undefined ? {} : { dialect },
      );
      expect(result.errors.map((e) => e.message)).toEqual([]);
    },
  );

  it("of an alias of REAL are refused", () => {
    const result = compile(
      `TYPE TR : REAL; END_TYPE
PROGRAM Main VAR a : TR; END_VAR FOR a := 0 TO 3 DO ; END_FOR END_PROGRAM`,
    );
    expect(result.errors.map((e) => e.message)).toEqual([
      expect.stringContaining("must be an integer type"),
    ]);
  });
});
