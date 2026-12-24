// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: names two libraries share, or that the C++ names of one collide with
 * another's, in libraries compiled as one group and each alone.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileLibraries, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

// A test builds and runs a program per build of the libraries
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

interface DialectOptions {
  features?: string[];
  dialect?: string | DialectProfile;
}
const SETS = {
  default: {},
  namespaces: { features: ["+library_namespaces"] },
  twincat: {
    dialect: JSON.parse(
      fs.readFileSync(
        new URL("../../dialects/twincat3.json", import.meta.url),
        "utf8",
      ),
    ) as DialectProfile,
  },
} satisfies Record<string, DialectOptions>;
type SetName = keyof typeof SETS;

const nameOf = (i: number): string => `L${"ABC"[i]!}`;
const reloaded = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)));

interface Built {
  archives: StlibArchive[];
  errors: string[];
}

const alone = (sources: readonly string[], options: DialectOptions): Built => {
  const archives: StlibArchive[] = [];
  const errors: string[] = [];
  sources.forEach((source, i) => {
    const name = nameOf(i);
    const r = compileStlib([{ source, fileName: `${name}.st` }], {
      name,
      version: "1.0.0",
      namespace: "strucpp",
      stNamespace: name,
      dependencies: [...archives],
      ...options,
    });
    errors.push(...r.errors.map((e) => e.message));
    archives.push(reloaded(r.archive));
  });
  return { archives, errors };
};

const group = (sources: readonly string[], options: DialectOptions): Built => {
  const file = (i: number): string => `${nameOf(i)}.st`;
  const r = compileLibraries(
    {
      libraries: sources.map((_, i) => ({ name: nameOf(i), files: [file(i)] })),
    },
    sources.map((source, i) => ({
      library: nameOf(i),
      fileName: file(i),
      source,
    })),
    options,
  );
  return {
    archives: r.archives.map(reloaded),
    errors: r.errors.map((e) => e.message),
  };
};

describe.skipIf(!hasGpp)("names in a group of libraries — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-group-names-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The LREAL output `o` a program leaves with the libraries grouped and each alone, or the errors. */
  const results = (
    set: SetName,
    sources: readonly string[],
    vars: string,
    body: string,
    declarations = "",
  ): string[] =>
    [group, alone].map((build) => {
      const options: DialectOptions = SETS[set];
      const { archives, errors } = build(sources, options);
      if (errors.length > 0) return errors.join("; ");
      const r = compile(
        `${declarations}
PROGRAM Main
VAR ${vars} END_VAR
VAR_OUTPUT o : LREAL; END_VAR
${body}
END_PROGRAM
`,
        { ...options, libraries: archives, headerFileName: "generated.hpp" },
      );
      if (!r.success) return r.errors.map((e) => e.message).join("; ");
      return compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode: r.headerCode,
        cppCode: r.cppCode,
        testName: `group_names_${++count}`,
        extraFlags: ["-O0"],
        mainCode: `#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout << (double)p.O; return 0; }
`,
      });
    });

  const BA = `FUNCTION_BLOCK Ba VAR_OUTPUT v_ : INT := 1; END_VAR
METHOD PUBLIC Q : INT Q := v_; END_METHOD END_FUNCTION_BLOCK`;
  const V = `TYPE V : STRUCT q : INT := 7; END_STRUCT; END_TYPE
`;
  const BB = `FUNCTION_BLOCK Bb EXTENDS Ba VAR_OUTPUT v : V; END_VAR
METHOD PUBLIC M : INT M := v.q * 10 + v_; END_METHOD END_FUNCTION_BLOCK
`;

  it("a member renamed for its type is apart from another library's 'v_'", () => {
    const body = "o := b.M() * 10000 + (b.v.q * 10 + b.v_) * 10 + b.Q();";
    expect(results("default", [BA, V + BB], "b : Bb;", body)).toEqual([
      "710711",
      "710711",
    ]);
    expect(results("twincat", [BA, V + BB], "b : Bb;", body)).toEqual([
      "710711",
      "710711",
    ]);
    // The derived block in the program, its outputs captured
    expect(
      results(
        "default",
        [BA],
        "b : Bb; i : INT; x : V;",
        "b(v_ => i, v => x); o := b.M() * 100 + i + x.q;",
        V + BB,
      ),
    ).toEqual(["7108", "7108"]);
  });

  it("'v__' of a base or of a block derived further is apart too", () => {
    expect(
      results(
        "default",
        [
          BA.replace("END_VAR", "v__ : INT := 2; END_VAR"),
          V + BB.replace("+ v_", "+ v_ + v__"),
        ],
        "b : Bb;",
        "o := b.M();",
      ),
    ).toEqual(["73", "73"]);
    expect(
      results(
        "default",
        [BA, V + BB],
        "b : Bc;",
        "o := b.N();",
        `FUNCTION_BLOCK Bc EXTENDS Bb VAR_OUTPUT v__ : INT := 5; END_VAR
METHOD PUBLIC N : INT N := v.q * 100 + v_ * 10 + v__; END_METHOD END_FUNCTION_BLOCK`,
      ),
    ).toEqual(["715", "715"]);
  });

  it.each([
    ["a parameter", "VAR_INPUT v : V; END_VAR", "b.M(v := w)"],
    ["a local variable", "VAR v : V; END_VAR", "b.M()"],
    ["a VAR_INST variable", "VAR_INST v : V; END_VAR", "b.M()"],
  ])("%s of a METHOD does not hide the inherited 'v_'", (_, block, call) => {
    expect(
      results(
        "twincat",
        [
          BA,
          `${V}FUNCTION_BLOCK Bb EXTENDS Ba
METHOD PUBLIC M : INT ${block} M := v.q * 10 + v_; END_METHOD END_FUNCTION_BLOCK`,
        ],
        "b : Bb; w : V;",
        `o := ${call};`,
      ),
    ).toEqual(["71", "71"]);
  });

  it("a member renamed for its type is apart from an inherited METHOD 'v_'", () => {
    expect(
      results(
        "default",
        [
          "FUNCTION_BLOCK Ba METHOD PUBLIC v_ : INT v_ := 1; END_METHOD END_FUNCTION_BLOCK",
          V + BB.replace("+ v_", "+ v_()"),
        ],
        "b : Bb;",
        "o := b.M();",
      ),
    ).toEqual(["71", "71"]);
  });
});
