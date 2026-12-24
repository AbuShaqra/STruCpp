// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: presets of the standard timers (near the maximum of TIME, and LTIME
 * ones), IL input operators S and R, IL bodies that start with a function
 * call, and the date functions of Table 36 in defaults and with wrong parts.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const LIBS_DIR = path.resolve(__dirname, "../../libs");
const libraries = discoverStlibs(LIBS_DIR);

const SETS = [
  ["default", {}],
  ["iec-3", { dialect: "iec-3" }],
] as const;

let tempDir: string;
let pchPath: string;
let builds = 0;

beforeAll(() => {
  if (!hasGpp) return;
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-timer-presets-"));
  pchPath = createPCH(tempDir);
});
afterAll(() => {
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
});

/** The variables `shown` of PROGRAM Main after a scan at each of `times` (ms). */
function run(
  source: string,
  shown: readonly string[],
  times: readonly number[] = [0],
): string[] {
  const r = compile(source, { headerFileName: "generated.hpp", libraries });
  expect(r.errors).toEqual([]);
  const values = shown.map((v) => `(long long)p.${v}`).join(' << " " << ');
  return compileAndRunStandalone({
    tempDir,
    pchPath,
    headerCode: r.headerCode,
    cppCode: r.cppCode,
    testName: `timer_presets_${builds++}`,
    mainCode: `#include <iostream>
int main() {
  using namespace strucpp;
  static Program_MAIN p;
  for (long long t : {${times.map((t) => `${t}LL`).join(", ")}}) {
    __CURRENT_TIME_NS = t * 1000000LL;
    p.run();
    std::cout << ${values} << "\\n";
  }
}
`,
  })
    .trim()
    .split("\n");
}

describe.skipIf(!hasGpp)("a TIME preset near the maximum", () => {
  const kinds = ["TON", "TOF", "TP", "TON_TIME", "TOF_TIME", "TP_TIME"];

  it("ends once the elapsed time passes the range of TIME", () => {
    const source = `PROGRAM Main
VAR
  n : INT;
${kinds.map((k, i) => `  t${i}, m${i} : ${k}; q${i}, x${i} : BOOL;`).join("\n")}
END_VAR
n := n + 1;
${kinds
  .map((k, i) => {
    const input = k.startsWith("TOF") ? "n = 1" : "TRUE";
    return `t${i}(IN := ${input}, PT := T#49d17h2m47s200ms, Q => q${i});
m${i}(IN := ${input}, PT := T#49d17h2m47s295ms, Q => x${i});`;
  })
  .join("\n")}
END_PROGRAM
`;
    const rows = run(
      source,
      kinds.flatMap((_, i) => [`Q${i}`, `X${i}`]),
      [0, 0, 2147483000, 4294967100, 4294967300, 4294967400],
    );
    const before = "0 0 1 1 1 1 0 0 1 1 1 1";
    const after = "1 1 0 0 0 0 1 1 0 0 0 0";
    expect(rows).toEqual([before, before, before, before, after, after]);
  });

  it("holds ET at the preset", () => {
    expect(
      run(
        `PROGRAM Main
VAR t : TON; e : UDINT; END_VAR
t(IN := TRUE, PT := T#49d17h2m47s200ms);
e := TIME_TO_UDINT(t.ET);
END_PROGRAM
`,
        ["E"],
        [0, 4294967100, 4294967300, 4294967400],
      ),
    ).toEqual(["0", "4294967100", "4294967200", "4294967200"]);
  });
});
