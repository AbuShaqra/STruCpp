// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * RUNTIME_NON_FUNCTION_NAMES is what g++ reports for the runtime headers.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import { compile } from "../../src/index.js";
import { RUNTIME_NAMESPACE_NAMES } from "../../src/backend/global-naming.js";
import { RUNTIME_NON_FUNCTION_NAMES } from "../../src/backend/runtime-signatures.js";
import { hasGpp } from "./test-helpers.js";

const RUNTIME_INCLUDE = path.resolve(__dirname, "../../src/runtime/include");

/** The `#include` lines of a generated header. */
function includes(): string[] {
  return compile("PROGRAM Main END_PROGRAM", {
    headerFileName: "generated.hpp",
  })
    .headerCode.split("\n")
    .filter((l) => l.startsWith("#include"));
}

/** g++ -fsyntax-only on `lines`; its stderr, empty when it builds. */
function gppErrors(dir: string, file: string, lines: string[]): string {
  const p = path.join(dir, file);
  fs.writeFileSync(p, lines.join("\n") + "\n");
  try {
    execSync(
      `g++ -std=c++14 -pedantic-errors -fsyntax-only -fmax-errors=0 -I${RUNTIME_INCLUDE} -I${dir} ${p}`,
      // The messages are parsed: plain quotes, in English, whatever the locale
      {
        encoding: "utf-8",
        stdio: "pipe",
        env: { ...process.env, LC_ALL: "C" },
      },
    );
    return "";
  } catch (e) {
    return String((e as { stderr?: unknown }).stderr ?? "");
  }
}

/** For each line of `file`, the name its `// @NAME` comment carries. */
function namesByLine(lines: string[]): Map<number, string> {
  const byLine = new Map<number, string>();
  lines.forEach((l, i) => {
    const m = /\/\/ @(\w+)$/.exec(l);
    if (m) byLine.set(i + 1, m[1]!);
  });
  return byLine;
}

describe.skipIf(!hasGpp)("runtime signatures — g++", () => {
  let tempDir: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-rtsig-"));
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("lists exactly the runtime names that are not functions", () => {
    const lines = [...includes()];
    for (const name of RUNTIME_NAMESPACE_NAMES) {
      lines.push(`auto probe_${name} = sizeof(strucpp::${name}); // @${name}`);
    }
    const byLine = namesByLine(lines);
    const errors = new Map<string, string>();
    const out = gppErrors(tempDir, "kinds.cpp", lines);
    for (const m of out.matchAll(/kinds\.cpp:(\d+):\d+: error: (.*)/g)) {
      const name = byLine.get(Number(m[1]));
      if (name !== undefined && !errors.has(name)) errors.set(name, m[2]!);
    }
    // sizeof of a type builds; of a function it is refused as one
    const nonFunctions = [...RUNTIME_NAMESPACE_NAMES].filter(
      (n) => !/function|overloaded/.test(errors.get(n) ?? ""),
    );
    expect(nonFunctions.sort()).toEqual([...RUNTIME_NON_FUNCTION_NAMES].sort());
  });
});
