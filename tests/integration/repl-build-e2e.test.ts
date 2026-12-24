// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: what the binary of `--build` reads, writes, shows and schedules.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { generateReplMain } from "../../src/backend/repl-main-gen.js";
import {
  hasGpp,
  hasCc,
  createPCH,
  precompileIsocline,
  RUNTIME_INCLUDE_PATH,
  REPL_PATH,
  cxxEnv,
  CXX_STD,
  runProgram,
} from "./test-helpers.js";

describe.skipIf(!(hasGpp && hasCc))("the binary of --build", () => {
  let tempDir: string;
  let pchPath: string;
  let isoclineObj: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-repl-build-"));
    pchPath = createPCH(tempDir);
    isoclineObj = precompileIsocline(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** Builds the sources as the CLI does; the first is the one `code` shows. */
  const build = (name: string, source: string, ...more: string[]): string => {
    const result = compile(source, {
      headerFileName: "generated.hpp",
      fileName: "a.st",
      additionalSources: more.map((text, i) => ({
        source: text,
        fileName: `b${i}.st`,
      })),
    });
    expect(result.errors).toEqual([]);
    const dir = path.join(tempDir, name);
    fs.mkdirSync(dir);
    const file = (f: string): string => path.join(dir, f);
    fs.writeFileSync(file("generated.hpp"), result.headerCode);
    fs.writeFileSync(file("generated.cpp"), result.cppCode);
    fs.writeFileSync(
      file("main.cpp"),
      generateReplMain(result.ast!, result.projectModel!, {
        headerFileName: "generated.hpp",
        stSource: source,
        cppCode: result.cppCode,
        headerCode: result.headerCode,
        lineMap: result.lineMap,
        headerLineMap: result.headerLineMap,
      }),
    );
    execSync(
      `g++ -std=${CXX_STD} -include "${pchPath}" -I"${RUNTIME_INCLUDE_PATH}" -I"${REPL_PATH}" -I"${dir}" "${file("main.cpp")}" "${file("generated.cpp")}" "${isoclineObj}" -o "${file("repl")}" 2>&1`,
      { encoding: "utf-8", env: cxxEnv },
    );
    return file("repl");
  };

  const run = (bin: string, ...commands: string[]): string =>
    runProgram(bin, {
      input: [...commands, "quit", ""].join("\n"),
      timeout: 10000,
    });

  it("does not write a pointer or a reference, and shows no part of it", () => {
    const bin = build(
      "pointers",
      `PROGRAM Main
VAR pp : POINTER TO STRING := ADR(st); st : STRING := 'abc'; x : INT;
  p : POINTER TO INT := ADR(x); r : REFERENCE TO INT REF= x; q : REF_TO INT := REF(x); END_VAR
IF pp <> 0 THEN x := LEN(pp^); END_IF;
END_PROGRAM`,
    );
    const out = run(
      bin,
      "set main.pp zz",
      "set main.p 5",
      "set main.r 5",
      "force main.q 5",
      "run",
      "get main.x",
      "vars",
    );
    for (const v of ["pp", "p", "r", "q"]) {
      expect(out).toContain(`main.${v} cannot be written`);
      expect(out).toContain(`MAIN.${v.toUpperCase()} : OTHER = <?>`);
    }
    expect(out).toContain("main.x : INT = 3");
  });
});
