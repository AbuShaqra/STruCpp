// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * RUNTIME_NON_FUNCTION_NAMES and RUNTIME_FIXED_SIGNATURES are what g++ reports
 * for the runtime headers; and a library FUNCTION is renamed exactly when its
 * declaration under the declared name fails g++ beside the runtime.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import { compile, compileStlib } from "../../src/index.js";
import { RUNTIME_NAMESPACE_NAMES } from "../../src/backend/global-naming.js";
import {
  RUNTIME_FIXED_SIGNATURES,
  RUNTIME_NON_FUNCTION_NAMES,
  cppParameterType,
  splitCppParameters,
} from "../../src/backend/runtime-signatures.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp } from "./test-helpers.js";

const RUNTIME_INCLUDE = path.resolve(__dirname, "../../src/runtime/include");
const BUNDLED = discoverStlibs("libs");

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

  it("lists exactly the runtime's non-template signatures of IEC types", () => {
    // A call with no argument: g++ names each candidate it rejects
    const lines = [...includes()];
    for (const name of RUNTIME_NAMESPACE_NAMES) {
      if (RUNTIME_NON_FUNCTION_NAMES.has(name)) continue;
      lines.push(`void probe_${name}() { strucpp::${name}(); } // @${name}`);
    }
    const byLine = namesByLine(lines);
    const found = new Map<string, Set<string>>();
    let current: string | undefined;
    const add = (signature: string): void => {
      if (current === undefined || signature.startsWith("template<")) return;
      const m = new RegExp(`\\b${current}\\((.*)\\)$`).exec(signature);
      if (m === null) return;
      const types = splitCppParameters(m[1]!).map(cppParameterType);
      if (!types.every((t) => t.startsWith("IEC"))) return;
      const set = found.get(current) ?? new Set<string>();
      set.add(types.join(","));
      found.set(current, set);
    };
    const out = gppErrors(tempDir, "sigs.cpp", lines);
    for (const line of out.split(/\r?\n/)) {
      const e = /sigs\.cpp:(\d+):\d+: error: (.*)$/.exec(line);
      if (e) {
        current = byLine.get(Number(e[1]));
        const f = /function '(.*)'$/.exec(e[2]!);
        if (f) add(f[1]!);
        continue;
      }
      // g++ 15 numbers the candidates (`candidate 1: '...'`), 16 drops `note:`
      const c = /\bcandidate(?: \d+)?: '(.*)'$/.exec(line);
      if (c) add(c[1]!);
    }
    const derived = Object.fromEntries(
      [...found].map(([k, v]) => [k, [...v].sort()]),
    );
    const listed = Object.fromEntries(
      [...RUNTIME_FIXED_SIGNATURES].map(([k, v]) => [k, [...v].sort()]),
    );
    expect(derived).toEqual(listed);
  });

  // A FUNCTION, the arguments of a call of it, and whether its declaration
  // under the declared name fails g++ beside the runtime
  const CANDIDATES: Array<[string, string, boolean]> = [
    [
      "FUNCTION ADD_TIME : TIME VAR_INPUT a : TIME; b : TIME; END_VAR ADD_TIME := a; END_FUNCTION",
      "ADD_TIME(t, t)",
      true,
    ],
    [
      "FUNCTION CONCAT_DATE_TOD : DT VAR_INPUT d : DATE; t : TOD; END_VAR CONCAT_DATE_TOD := DT#2000-01-01-00:00:00; END_FUNCTION",
      "CONCAT_DATE_TOD(d, tod)",
      true,
    ],
    [
      "FUNCTION TIME_TO_MS : DINT VAR_INPUT a : TIME; END_VAR TIME_TO_MS := 1; END_FUNCTION",
      "TIME_TO_MS(t)",
      true,
    ],
    [
      "FUNCTION ADD_TIME : TIME VAR_INPUT a : TIME; b : TIME; c : TIME; END_VAR ADD_TIME := a; END_FUNCTION",
      "ADD_TIME(t, t, t)",
      false,
    ],
    [
      "FUNCTION TRIM : STRING VAR_INPUT str : STRING; END_VAR TRIM := str; END_FUNCTION",
      "TRIM(s)",
      false,
    ],
    [
      "FUNCTION UPPERCASE : STRING VAR_INPUT str : STRING; END_VAR UPPERCASE := str; END_FUNCTION",
      "UPPERCASE(s)",
      false,
    ],
    [
      "FUNCTION LOWERCASE : STRING VAR_INPUT str : STRING; END_VAR LOWERCASE := str; END_FUNCTION",
      "LOWERCASE(s)",
      false,
    ],
    [
      "FUNCTION CODE : BYTE VAR_INPUT str : STRING; pos : INT; END_VAR CODE := 1; END_FUNCTION",
      "CODE(s, i)",
      false,
    ],
    [
      "FUNCTION ROUND : REAL VAR_INPUT in : REAL; n : INT; END_VAR ROUND := in; END_FUNCTION",
      "ROUND(r, i)",
      false,
    ],
    [
      "FUNCTION ATAN2 : REAL VAR_INPUT y : REAL; x : REAL; END_VAR ATAN2 := y; END_FUNCTION",
      "ATAN2(r, r)",
      false,
    ],
    [
      "FUNCTION ADD : INT VAR_INPUT a : INT; b : INT; END_VAR ADD := a; END_FUNCTION",
      "ADD(i, i)",
      false,
    ],
  ];

  it.each(CANDIDATES)(
    "renames %s only where its declared name fails g++",
    (source, call, fails) => {
      // As a library was emitted before: names as declared
      const asDeclared = compile(
        `${source}
PROGRAM Main
VAR t : TIME; d : DATE; tod : TOD; s : STRING; i : INT; r : REAL; END_VAR
${call};
END_PROGRAM
`,
        { headerFileName: "generated.hpp", cppNamesAsDeclared: true },
      );
      expect(asDeclared.errors).toEqual([]);
      fs.writeFileSync(
        path.join(tempDir, "generated.hpp"),
        asDeclared.headerCode,
      );
      const errors = gppErrors(
        tempDir,
        "declared.cpp",
        asDeclared.cppCode.split("\n"),
      );
      expect(errors !== "").toBe(fails);
      const lib = compileStlib([{ source, fileName: "c.st" }], {
        name: "c",
        version: "1.0.0",
        namespace: "strucpp",
        dependencies: BUNDLED,
      });
      expect(lib.errors).toEqual([]);
      expect(lib.archive.manifest.functions[0]!.cppName !== undefined).toBe(
        fails,
      );
    },
  );
});
