// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E for S21 item 124: other silent wrong values.
 * A VAR_INST of a subrange starts at its lower bound; ADR of a REFERENCE TO
 * member of a shared STRUCT global gives the object it refers to; an ARRAY
 * bound of constants past 2^53 is exact. Built with g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const VAR_INST = `FUNCTION_BLOCK FB
METHOD m : INT
VAR_INST s : INT(5..10); END_VAR
m := s;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR fb : FB; r : ARRAY[0..0] OF INT; END_VAR
r[0] := fb.m();
END_PROGRAM
`;

const ADR_REFERENCE_MEMBER = `TYPE ST : STRUCT r : REFERENCE TO INT; n : INT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gi : INT := 42; gs : ST; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL gs : ST; gi : INT; END_VAR
VAR p : POINTER TO INT; r : ARRAY[0..1] OF INT; END_VAR
gs.r REF= gi;
p := ADR(gs.r);
r[0] := p^;
r[1] := gs.r;
END_PROGRAM
`;

const BIG_BOUNDS = `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; BM : LINT := 9007199254740992; END_VAR
TYPE AA : ARRAY[0..BIG - BM] OF INT; END_TYPE
PROGRAM Main
VAR a : ARRAY[0..BIG - BM] OF INT; t : AA; r : ARRAY[0..3] OF LINT; END_VAR
r[0] := UPPER_BOUND(a, 1);
r[1] := UPPER_BOUND(t, 1);
r[2] := SIZEOF(a) / SIZEOF(a[0]);
r[3] := SIZEOF(t) / SIZEOF(t[0]);
END_PROGRAM
`;

const REF_FROM_MEMBER = `TYPE ST : STRUCT r : REFERENCE TO INT; END_STRUCT END_TYPE
CONFIGURATION Cfg
VAR_GLOBAL gi : INT := 42; gs : ST; gs2 : ST; END_VAR
RESOURCE R ON PLC
TASK T(INTERVAL := T#10ms, PRIORITY := 1);
PROGRAM P WITH T : PA;
END_RESOURCE
END_CONFIGURATION
PROGRAM PA
VAR_EXTERNAL gs : ST; gs2 : ST; gi : INT; END_VAR
VAR r : ARRAY[0..2] OF LINT; END_VAR
gs.r REF= gi;
gs2.r REF= gs.r;
gs2.r := 99;
r[0] := gi; r[1] := gs.r; r[2] := gs2.r;
END_PROGRAM
`;

const EXTERNAL_BOUNDS = `VAR_GLOBAL CONSTANT BIG : LINT := 9007199254740993; BM : LINT := 9007199254740992; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT BIG : LINT; BM : LINT; END_VAR
VAR a : ARRAY[0..BIG - BM] OF INT; r : ARRAY[0..1] OF LINT; END_VAR
r[0] := UPPER_BOUND(a, 1);
r[1] := SIZEOF(a) / SIZEOF(a[0]);
END_PROGRAM
`;

describe("S21 item 124: bound diagnostics", () => {
  it("refuses a dimension whose upper bound is below its lower bound", () => {
    const r = compile(
      `TYPE A : ARRAY[0..SINT#16#FF] OF INT; END_TYPE
PROGRAM Main
VAR t : A; END_VAR
END_PROGRAM
`,
      { headerFileName: "generated.hpp" },
    );
    expect(r.success).toBe(false);
    expect(
      r.errors?.some((e) =>
        e.message.includes("upper bound -1 of an ARRAY dimension"),
      ),
    ).toBe(true);
  });
});

describe.skipIf(!hasGpp)("S21 item 124: other silent wrong values", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s21-124-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  const run = (
    source: string,
    count: number,
    testName: string,
    configured = false,
  ): string => {
    const r = compile(source, { headerFileName: "generated.hpp" });
    expect(r.errors).toEqual([]);
    const main = `#include <iostream>
int main() {
    ${configured ? "strucpp::Configuration_CFG c; c.P.run(); auto& p = c.P;" : "strucpp::Program_MAIN c; c.run(); auto& p = c;"}
    for (int i = 0; i < ${count}; ++i) std::cout << (i ? " " : "") << +(p.R[i]);
    std::cout << std::endl;
    return 0;
}
`;
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode!,
      cppCode: r.cppCode!,
      testName,
      mainCode: main,
    }).trim();
  };

  it("starts a VAR_INST of a subrange at its lower bound", () => {
    expect(run(VAR_INST, 1, "s21_124_varinst")).toBe("5");
  });

  it("takes ADR of a REFERENCE TO member as the referred object", () => {
    expect(run(ADR_REFERENCE_MEMBER, 2, "s21_124_adrref", true)).toBe("42 42");
  });

  it("keeps an ARRAY bound of constants past 2^53 exact", () => {
    expect(run(BIG_BOUNDS, 4, "s21_124_bounds")).toBe("1 1 2 2");
  });

  it("keeps an external constant's ARRAY bound exact", () => {
    expect(run(EXTERNAL_BOUNDS, 2, "s21_124_extbounds")).toBe("1 2");
  });

  it("binds a reference to another reference member", () => {
    expect(run(REF_FROM_MEMBER, 3, "s21_124_refmember", true)).toBe("99 99 99");
  });
});
