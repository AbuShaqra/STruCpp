// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a subrange bounded by a CONSTANT past 2^53 (`LINT(BIG..BIG + 10)`,
 * ULINT, LWORD, INT64's minimum) builds and starts at its exact low bound,
 * and one bounded with a typed literal (`INT(INT#1 + 2..10)`) starts at its
 * folded low bound: as a scalar, STRUCT field, global, ARRAY element, FB
 * member, CONFIGURATION global and TYPE default, local and from a library.
 * Built and run.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBRARY = `VAR_GLOBAL CONSTANT LBIGC : LINT := 9007199254740993; END_VAR
TYPE LSB : LINT (LBIGC..LBIGC + 10); END_TYPE
TYPE LSTY : INT (INT#1 + 2..10); END_TYPE
TYPE LARB : ARRAY[0..1] OF LSB; END_TYPE
TYPE LSTR : STRUCT b : LSB; t : LSTY; END_STRUCT END_TYPE
FUNCTION_BLOCK LFB VAR_OUTPUT o : LSB; END_VAR END_FUNCTION_BLOCK
VAR_GLOBAL lg : LSB; END_VAR`;

const PROGRAM = `VAR_GLOBAL CONSTANT
  BIG : LINT := 9007199254740993;
  UB : ULINT := 18446744073709551610;
  WB : LWORD := 16#FFFF_FFFF_FFFF_FFF0;
  LMIN : LINT := -9223372036854775807 - 1;
END_VAR
TYPE SB : LINT(BIG..BIG + 10); END_TYPE
TYPE SU : ULINT(UB..UB + 5); END_TYPE
TYPE SW : LWORD(WB..WB + 15); END_TYPE
TYPE SN : LINT(LMIN..LMIN + 3); END_TYPE
TYPE STY : INT(INT#1 + 2..10); END_TYPE
TYPE SD : LINT(BIG..BIG + 10) := BIG + 5; END_TYPE
TYPE AB : ARRAY[0..1] OF SB; END_TYPE
TYPE STR : STRUCT b : SB; u : SU; w : SW; n : SN; t : STY; d : SD; END_STRUCT END_TYPE
VAR_GLOBAL gb : SB; gt : STY; gn : SN; END_VAR
FUNCTION_BLOCK FB
VAR b : SB; t : STY; END_VAR
END_FUNCTION_BLOCK
PROGRAM Main
VAR CONSTANT LB : LINT := 9007199254740995; END_VAR
VAR
  b : SB; u : SU; w : SW; n : SN; t : STY; d : SD; s : STR; ab : AB;
  aty : ARRAY[0..1] OF STY; ib : LINT(LB..LB + 1); it : INT(INT#1 + 2..10);
  fb : FB; vsb : LSB; lt : LSTY; ls : LSTR; la : LARB; lf : LFB;
  lx : ARRAY[0..1] OF LSB; m : LINT;
END_VAR
m := lg;
END_PROGRAM
CONFIGURATION Cfg
VAR_GLOBAL cb : SB; ct : STY; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM inst WITH T : Main;
END_RESOURCE
END_CONFIGURATION`;

const MAIN = `
#include <iostream>
int main() {
    static strucpp::Configuration_CFG cfg;
    auto& p = cfg.INST;
    p.run();
    std::cout << p.B << " " << p.U << " " << p.W << " " << p.N << " " << p.T << " " << p.D << "|"
              << p.S.B << " " << p.S.U << " " << p.S.W << " " << p.S.N << " " << p.S.T << " " << p.S.D << "|"
              << p.AB_[1] << " " << p.ATY[0] << " " << p.IB << " " << p.IT << " "
              << p.FB_.B << " " << p.FB_.T << "|"
              << strucpp::GB << " " << strucpp::GT_ << " " << strucpp::GN << " "
              << strucpp::CB.value << " " << strucpp::CT.value << "|"
              << p.VSB << " " << p.LT << " " << p.LS.B << " " << p.LS.T << " " << p.LA[1] << " "
              << p.LF.O << " " << p.LX[0] << " " << strucpp::LG << std::endl;
    return 0;
}
`;

const library = (): StlibArchive => {
  const lib = compileStlib([{ source: LIBRARY, fileName: "lib.st" }], {
    name: "scb",
    version: "1.0.0",
    namespace: "scb",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
  );
};

describe.skipIf(!hasGpp)(
  "S20 item 89: subranges with CONSTANT or typed-literal bounds start at their low bound (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-scb-"));
      pchPath = createPCH(tempDir);
    });
    afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

    it("builds and starts each variable at its exact low bound", () => {
      const result = compile(PROGRAM, {
        headerFileName: "generated.hpp",
        libraries: [library()],
      });
      expect(result.errors).toEqual([]);
      const big = "9007199254740993";
      const stdout = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: result.headerCode,
        cppCode: result.cppCode,
        testName: "s20_subrange_const_bounds",
        mainCode: MAIN,
      });
      const local = `${big} 18446744073709551610 18446744073709551600 -9223372036854775808 3 9007199254740998`;
      expect(stdout).toBe(
        `${local}|${local}|` +
          `${big} 3 9007199254740995 3 ${big} 3|` +
          `${big} 3 -9223372036854775808 ${big} 3|` +
          `${big} 3 ${big} 3 ${big} ${big} ${big} ${big}`,
      );
    });
  },
);
