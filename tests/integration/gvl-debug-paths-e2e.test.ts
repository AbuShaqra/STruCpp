// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * File-level globals (GVL files) in the debug table: a global two lists
 * declare is listed as `LIST.NAME`, not by its internal C++ name
 * `LIST__NAME`, and the table of a threaded build gives such a global (a
 * plain object, without a lock) no lock. Built with g++, with and without
 * STRUCPP_THREADED, and read and written through the debug dispatch.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import { compile } from "../../src/index.js";
import { hasGpp, CXX_STD } from "./test-helpers.js";

const RUNTIME_INCLUDE = path.resolve(__dirname, "../../src/runtime/include");

const MAIN = `PROGRAM Main
VAR v : INT; END_VAR
GVL_A.x := GVL_B.x + 1; y := 4;
END_PROGRAM
CONFIGURATION Config0
  RESOURCE Res0 ON PLC
    TASK task0(INTERVAL := T#20ms, PRIORITY := 0);
    PROGRAM instance0 WITH task0 : Main;
  END_RESOURCE
END_CONFIGURATION
`;

const LISTS = [
  { source: "VAR_GLOBAL x : INT := 1; END_VAR", fileName: "GVL_A.st" },
  {
    source: "VAR_GLOBAL RETAIN x : INT := 2; y : INT; END_VAR",
    fileName: "GVL_B.st",
  },
];

const build = (): ReturnType<typeof compile> =>
  compile(MAIN, {
    fileName: "main.st",
    headerFileName: "generated.hpp",
    features: ["named_global_lists"],
    additionalSources: LISTS,
  });

describe("GVL globals in the debug table", () => {
  it("keeps a global declared with a LIST__ name as it is", () => {
    const r = compile(
      `VAR_GLOBAL MAIN__X : INT; END_VAR
PROGRAM Main
VAR v : INT; END_VAR
GVL_A.x := GVL_B.x + 1; v := GVL_A__Z + MAIN__X;
END_PROGRAM
CONFIGURATION C RESOURCE R ON PLC TASK T(INTERVAL := T#10ms, PRIORITY := 1); PROGRAM P1 WITH T : Main; END_RESOURCE END_CONFIGURATION
`,
      {
        fileName: "main.st",
        features: ["named_global_lists"],
        additionalSources: [
          {
            source: "VAR_GLOBAL x : INT := 1; GVL_A__Z : INT; END_VAR",
            fileName: "GVL_A.st",
          },
          { source: "VAR_GLOBAL x : INT := 2; END_VAR", fileName: "GVL_B.st" },
        ],
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.debugMap!.leaves.map((l) => l.path)).toEqual([
      "MAIN__X",
      "GVL_A.X",
      "GVL_A__Z",
      "GVL_B.X",
      "P1.V",
    ]);
  });

  it("lists a global two lists declare as LIST.NAME", () => {
    const r = build();
    expect(r.errors).toEqual([]);
    expect(r.debugMap!.leaves.map((l) => l.path)).toEqual([
      "GVL_A.X",
      "GVL_B.X",
      "Y",
      "INSTANCE0.V",
    ]);
    expect((r.debugMap!.retainVars ?? []).map((v) => v.path)).toEqual([
      "GVL_B.X",
      "Y",
    ]);
    expect(r.debugTableCpp).not.toContain("&.mutex()");
  });
});

const MAIN_CPP = `#include "generated.hpp"
#include "debug_dispatch.hpp"
#include <cstdio>
strucpp::Configuration_CONFIG0 g_config;
using namespace strucpp;
int main() {
  int fails = 0;
  uint8_t buf[2] = {0, 0};
  // GVL_A.X is leaf 0 of the globals' array, GVL_B.X leaf 1
  debug::handle_read(0, 1, buf);
  if (buf[0] != 2) { printf("FAIL read %d\\n", buf[0]); ++fails; }
  const uint8_t seven[2] = {7, 0};
  debug::handle_write(0, 0, seven, 2);
  if ((int)GVL_A__X != 7) { printf("FAIL write %d\\n", (int)GVL_A__X); ++fails; }
  printf(fails ? "FAILURES=%d\\n" : "ALL_OK\\n", fails);
  return fails ? 1 : 0;
}
`;

describe.skipIf(!hasGpp)("GVL globals in the debug table — g++ e2e", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-gvl-debug-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  for (const threaded of [false, true]) {
    it(`reads and writes them through the dispatch${threaded ? " (STRUCPP_THREADED)" : ""}`, () => {
      const r = build();
      expect(r.errors).toEqual([]);
      const dir = path.join(tempDir, threaded ? "threaded" : "plain");
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, "generated.hpp"), r.headerCode);
      fs.writeFileSync(path.join(dir, "generated_debug.cpp"), r.debugTableCpp!);
      fs.writeFileSync(path.join(dir, "main.cpp"), MAIN_CPP);
      const sources = (r.cppFiles ?? []).map((f) => {
        const fp = path.join(dir, f.name);
        fs.writeFileSync(fp, f.content);
        return `"${fp}"`;
      });
      const bin = path.join(dir, "gvl-debug");
      execSync(
        `g++ -std=${CXX_STD} ${threaded ? "-DSTRUCPP_THREADED -pthread " : ""}` +
          `-I"${RUNTIME_INCLUDE}" -I"${dir}" -o "${bin}" ` +
          `"${path.join(dir, "main.cpp")}" ` +
          `"${path.join(dir, "generated_debug.cpp")}" ${sources.join(" ")} 2>&1`,
        { encoding: "utf-8" },
      );
      expect(execSync(`"${bin}"`, { encoding: "utf-8" }).trim()).toBe("ALL_OK");
    });
  }
});
