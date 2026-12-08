// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 24, built with g++ and run: a SEL or MUX of ADRs passed to a
 * POINTER TO input (of any type, as `F(ADR(i))`) or a REF_TO input of their
 * type reads the selected variable. ADRs of another type into a REF_TO, or an
 * integer beside an ADR, are refused in either input order.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const describeIfGpp = hasGpp ? describe : describe.skip;

const DECLS = `TYPE SP : STRUCT a : DINT; x : DINT; END_STRUCT END_TYPE
FUNCTION FPD : DINT
VAR_INPUT a : POINTER TO DINT; END_VAR
IF a = 0 THEN FPD := -1; ELSE FPD := a^; END_IF;
END_FUNCTION
FUNCTION FRD : DINT
VAR_INPUT a : REF_TO DINT; END_VAR
IF a = 0 THEN FRD := -1; ELSE FRD := a^; END_IF;
END_FUNCTION
`;

const VARS = `VAR x : DINT := 1; s : SP; ax : ARRAY[0..2] OF DINT; px : POINTER TO DINT;
  i : INT := -1; n : LWORD; g : BOOL; k : INT; out : DINT;
  pd : POINTER TO DINT; rd : REF_TO DINT; w : DWORD; END_VAR
`;

describeIfGpp("S20 item 24 selections of addresses into typed pointers", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-selptr-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  function run(
    body: string,
    name: string,
    options: Parameters<typeof compile>[1] = {},
  ): string {
    const result = compile(
      `${DECLS}PROGRAM MAIN\n${VARS}${body}\nEND_PROGRAM`,
      {
        headerFileName: "generated.hpp",
        ...options,
      },
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: name,
      mainCode: `
#include <iostream>
int main() {
    static strucpp::Program_MAIN p;
    p.run();
    std::cout << p.OUT << std::endl;
    return 0;
}
`,
    });
  }

  for (const strict of [false, true]) {
    const mode = strict ? "strict" : "default";

    it(`${mode}: a POINTER TO input reads the selected address`, () => {
      const out = run(
        `s.x := 20; ax[1] := 300; px := ADR(ax[2]); ax[2] := 4000;
out := FPD(SEL(FALSE, ADR(x), ADR(s.x)));
out := out + FPD(SEL(TRUE, ADR(x), ADR(s.x)));
k := 1; out := out + FPD(MUX(k, ADR(x), ADR(ax[1]), ADR(s.x)));
out := out + FPD(SEL(TRUE, ADR(x), ADR(px^)));
out := out + FPD(SEL(TRUE, SEL(FALSE, ADR(x), ADR(s.x)), ADR(ax[1])));
out := out + FPD(SEL(TRUE, ADR(x), ADR(ax[0]) + 4));
out := out + FPD(SEL(TRUE, ADR(x), 0));`,
        `s20_selptr_pointer_${mode}`,
        { strict },
      );
      // 1 + 20 + 300 + 4000 + 300 + 300 - 1 (NULL)
      expect(out).toBe("4920");
    });

    it(`${mode}: a POINTER TO input takes addresses of other types`, () => {
      const out = run(
        `x := 7; i := 3; w := 5;
out := FPD(SEL(FALSE, ADR(x), ADR(i)));
out := out * 10 + FPD(SEL(TRUE, ADR(i), ADR(x)));
k := 0; out := out * 10 + FPD(MUX(k, ADR(x), ADR(i), ADR(s.x)));
out := out * 10 + FPD(SEL(TRUE, ADR(x), ADR(w)));
out := out * 10 + FPD(SEL(TRUE, ADR(i), 0));`,
        `s20_selptr_mixed_${mode}`,
        { strict },
      );
      // 7, 7, 7, w's 5, then NULL (-1): the selected address is the one read
      expect(out).toBe("77749");
    });

    it(`${mode}: a REF_TO input reads the selected address`, () => {
      const out = run(
        `s.x := 20; ax[1] := 300; px := ADR(ax[2]); ax[2] := 4000;
out := FRD(SEL(FALSE, ADR(x), ADR(s.x)));
out := out + FRD(SEL(TRUE, ADR(x), ADR(s.x)));
k := 2; out := out + FRD(MUX(k, ADR(x), ADR(s.x), ADR(ax[1])));
out := out + FRD(SEL(TRUE, ADR(x), ADR(px^)));
out := out + FRD(SEL(G := TRUE, IN0 := ADR(s.x), IN1 := (ADR(x))));`,
        `s20_selptr_ref_${mode}`,
        { strict },
      );
      // 1 + 20 + 300 + 4000 + 1
      expect(out).toBe("4322");
    });

    const refused: Array<[string, string]> = [
      [
        "out := FRD(SEL(g, ADR(x), ADR(i)));",
        "Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      ],
      [
        "rd := SEL(g, ADR(x), ADR(i));",
        "Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      ],
      [
        "rd := MUX(k, ADR(x), ADR(i), ADR(s.x));",
        "Cannot assign REF_TO INT to REF_TO DINT: a REF_TO can only be given REF(...), ADR(...) or a REF_TO of its declared type",
      ],
      [
        "out := FPD(SEL(g, ADR(x), n));",
        "'SEL' selects an address or an integer: an integer cannot be passed to the POINTER TO input 'a'; select addresses (ADR) only",
      ],
      [
        "out := FRD(MUX(k, ADR(x), n, ADR(s.x)));",
        "'MUX' selects an address or an integer: an integer cannot be passed to the REF_TO input 'a'; select addresses (ADR) only",
      ],
      [
        "out := FRD(SEL(g, ADR(x), k));",
        "'SEL' selects an address or an integer: an integer cannot be passed to the REF_TO input 'a'; select addresses (ADR) only",
      ],
    ];
    for (const [stmt, message] of refused) {
      // The same statement with its first two selected inputs swapped
      const swapped = stmt.replace(
        /\((g|k), (ADR\([^)]*\)|\w+), (ADR\([^)]*\)|\w+)/,
        (_m, sel: string, a: string, b: string) => `(${sel}, ${b}, ${a}`,
      );
      it(`${mode}: refuses ${stmt} in both orders`, () => {
        expect(swapped).not.toBe(stmt);
        for (const s of [stmt, swapped]) {
          const result = compile(
            `${DECLS}PROGRAM MAIN\n${VARS}${s}\nEND_PROGRAM`,
            {
              strict,
            },
          );
          expect(result.errors.map((e) => e.message)).toEqual([message]);
        }
      });
    }
  }
});
