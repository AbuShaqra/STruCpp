// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Terms of an address sum, indices and getters run once each and from left to
 * right, whatever C++ would do with them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { compile } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;
/** The feature sets by name; `default` leaves the option out. */
const SETS = { default: undefined, twincat, "iec-3": [] } as const;
type SetName = keyof typeof SETS;

const COUNT = `FUNCTION N : INT VAR_IN_OUT c : INT; END_VAR c := c + 1; N := c; END_FUNCTION
`;

describe.skipIf(!hasGpp)("operands evaluated once and in order", () => {
  let dir: string;
  let pch: string;
  let count = 0;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-evaluated-once-"));
    pch = createPCH(dir);
  }, 60_000);
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** The variables `names` of the PROGRAM Main after one cycle; `instance` declares it as `m`. */
  const values = (
    source: string,
    names: readonly string[],
    set: SetName,
    libraries: StlibArchive[] = [],
    instance = "strucpp::Program_MAIN m;",
  ): string => {
    const features = SETS[set];
    const r = compile(source, {
      libraries,
      ...(features !== undefined ? { features: [...features] } : {}),
    });
    expect(r.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir: dir,
      pchPath: pch,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: `t${count++}`,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  ${instance}
  m.run();
  ${names.map((n) => `std::cout << +m.${n.toUpperCase()}.get() << " ";`).join("\n  ")}
}
`,
    }).trim();
  };

  describe("the terms of an address sum", () => {
    /** Each statement's `r` and `c`, all in one program. */
    const results = (cases: readonly string[], set: SetName): string[] => {
      const lines = cases.map(
        (body, i) => `c := 0; r := 0; ${body} r${i} := r; c${i} := c;`,
      );
      const names = cases.flatMap((_, i) => [`r${i}`, `c${i}`]);
      const out = values(
        `${COUNT}PROGRAM Main
VAR c : INT; r : DINT; x : LREAL; ${names.map((n) => `${n} : DINT;`).join(" ")}
  a : ARRAY[0..9] OF BYTE := [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  p, q, s : POINTER TO BYTE; ap : ARRAY[0..3] OF POINTER TO BYTE; END_VAR
p := ADR(a[3]); q := ADR(a[1]); ap[1] := ADR(a[5]);
${lines.join("\n")}
END_PROGRAM
`,
        names,
        set,
      ).split(" ");
      return cases.map((_, i) => `${out[2 * i]} ${out[2 * i + 1]}`);
    };
    const CASES: ReadonlyArray<readonly [string, string]> = [
      ["r := ADD(ADR(a), N(c)) - ADR(a) + c * 10;", "11 1"],
      ["r := (ADR(a) + N(c)) - ADR(a) + c * 10;", "11 1"],
      ["r := ADR(a) + c * 10 + N(c) - ADR(a);", "1 1"],
      ["r := (p + N(c)) - (q + c * 3);", "0 1"],
      ["r := (ADR(a) + (N(c) + c)) - ADR(a);", "2 1"],
      ["r := ADR(a) + N(c) * 10 - ADR(a) - N(c);", "8 2"],
      ["r := (ADR(a[4]) - ADR(a) + N(c)) * 10 + c;", "51 1"],
      ["r := ap[N(c)] - q + c;", "5 1"],
      ["s := ADR(a) + N(c) + c; r := s^;", "2 1"],
      ["r := a[(p - q) + N(c) + c];", "4 1"],
      ["x := (p - q) + 0.5 + N(c) + c; r := LREAL_TO_DINT(x * 10.0);", "45 1"],
      ["IF ADR(a) + N(c) = ADR(a) + c THEN r := 7; END_IF", "7 1"],
      ["WHILE (p + N(c)) - q + c < 10 DO r := r + 1; END_WHILE", "3 4"],
    ];

    it.each(["default", "twincat"] as const)("in the %s set", (set) => {
      expect(
        results(
          CASES.map(([body]) => body),
          set,
        ),
      ).toEqual(CASES.map(([, expected]) => expected));
    });
  });

  it("counts a FOR by the code of a character and the raw value of a long time", () => {
    const loops = (["v", "s1.u"] as const).flatMap((target, i) =>
      ["c TO 230", "225 TO c", "1 TO 500 BY c", "t TO 68", "64 TO t"].map(
        (header, j) =>
          `n := 0; FOR ${target} := ${header} DO n := n + 1; END_FOR r${i}${j} := n;`,
      ),
    );
    const names = [0, 1].flatMap((i) =>
      [0, 1, 2, 3, 4].map((j) => `r${i}${j}`),
    );
    expect(
      values(
        `TYPE S : STRUCT u : INT; END_STRUCT END_TYPE
PROGRAM Main
VAR s1 : S; v, n : INT; c : CHAR := CHAR#'ä'; t : LTIME := LTIME#66NS; ${names.join(", ")} : INT; END_VAR
${loops.join("\n")}
END_PROGRAM
`,
        names,
        "twincat",
      ),
    ).toBe("3 4 3 3 3 3 4 3 3 3");
  });
});
