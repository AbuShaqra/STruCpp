// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: libraries give a program the same values however their archives were
 * built: as one group, each alone, some of each, or one compiled again beside
 * the group's others; in both load orders.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileLibraries, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const BUNDLED = discoverStlibs("libs").filter((a) =>
  a.manifest.name.startsWith("iec-st"),
);
const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf8",
  ),
) as DialectProfile;

interface DialectOptions {
  features?: string[];
  dialect?: string | DialectProfile;
}
const SETS = {
  default: {},
  iec3: { dialect: "iec-3" },
  namespaces: { features: ["+library_namespaces"] },
  twincat: { dialect: TWINCAT },
} satisfies Record<string, DialectOptions>;
type SetName = keyof typeof SETS;

/** The sources of libraries LA, LB, ... in the order they are compiled. */
type Sources = readonly string[];

const nameOf = (i: number): string => `L${"ABC"[i]!}`;

/** As written to a file and read again. */
const reloaded = (archive: StlibArchive): StlibArchive =>
  loadStlibArchive(JSON.parse(JSON.stringify(archive)));

const alone = (
  i: number,
  source: string,
  dependencies: StlibArchive[],
  options: DialectOptions,
): StlibArchive => {
  const name = nameOf(i);
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    stNamespace: name,
    dependencies: [...dependencies, ...BUNDLED],
    ...options,
  });
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return reloaded(r.archive);
};

const group = (sources: Sources, options: DialectOptions): StlibArchive[] => {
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
    { ...options, dependencies: BUNDLED },
  );
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return r.archives.map(reloaded);
};

/** The archives of `sources` in every mix of builds, by what was done. */
const mixes = (
  sources: Sources,
  options: DialectOptions,
): Map<string, StlibArchive[]> => {
  const grouped = group(sources, options);
  const single: StlibArchive[] = [];
  sources.forEach((s, i) => single.push(alone(i, s, [...single], options)));
  const result = new Map<string, StlibArchive[]>();
  for (let bits = 0; bits < 1 << sources.length; bits++) {
    const from = sources.map((_, i) => ((bits >> i) & 1 ? single : grouped));
    result.set(
      from.map((f) => (f === single ? "alone" : "group")).join("+"),
      from.map((f, i) => f[i]!),
    );
  }
  sources.forEach((s, i) => {
    const others = grouped.filter((_, k) => k !== i);
    const again = alone(i, s, others, options);
    result.set(
      `${nameOf(i)} again`,
      grouped.map((a, k) => (k === i ? again : a)),
    );
  });
  return result;
};

describe.skipIf(!hasGpp)("names in archives of any build — g++ e2e", () => {
  let tempDir: string;
  let pchPath: string;
  let count = 0;
  const outputs = new Map<string, string>();
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-archive-names-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The LREAL output `o` of PROGRAM Main; equal C++ is built once. */
  const run = (headerCode: string, cppCode: string): string => {
    const key = `${headerCode}\n${cppCode}`;
    let output = outputs.get(key);
    if (output === undefined) {
      output = compileAndRunStandalone({
        tempDir,
        pchPath,
        headerCode,
        cppCode,
        testName: `names_${++count}`,
        extraFlags: ["-O0"],
        mainCode: `#include <iostream>
int main() { static strucpp::Program_MAIN p; p.run(); std::cout << (double)p.O; return 0; }
`,
      });
      outputs.set(key, output);
    }
    return output;
  };

  /** What `body` leaves in `o` with each mix of `sources`' archives, as told apart. */
  const everyMix = (
    set: SetName,
    sources: Sources,
    vars: string,
    body: string,
  ): Record<string, string> => {
    const options: DialectOptions = SETS[set];
    const program = `PROGRAM Main
VAR ${vars} END_VAR
VAR_OUTPUT o : LREAL; END_VAR
${body}
END_PROGRAM
`;
    const seen: Record<string, string> = {};
    for (const [mix, archives] of mixes(sources, options)) {
      for (const order of ["", " reversed"]) {
        const loaded = order === "" ? archives : [...archives].reverse();
        const r = compile(program, {
          ...options,
          libraries: [...loaded, ...BUNDLED],
        });
        let result = r.errors.map((e) => e.message).join("; ");
        if (r.success) {
          try {
            result = run(r.headerCode, r.cppCode);
          } catch (e) {
            result = /error: .*|undefined ref.*/.exec(String(e))?.[0] ?? `${e}`;
          }
        }
        seen[result] = `${seen[result] ?? ""}${mix}${order}, `;
      }
    }
    return seen;
  };

  const same = (
    set: SetName,
    sources: Sources,
    vars: string,
    body: string,
    value: string,
  ): void => {
    const seen = everyMix(set, sources, vars, body);
    expect(Object.keys(seen), JSON.stringify(seen, null, 1)).toEqual([value]);
  };

  it.each(["namespaces", "twincat"] as const)(
    "a library's bare call is of its own FUNCTION (%s)",
    (set) => {
      const f = (k: number, more: string): string =>
        `FUNCTION F : INT VAR_INPUT x : INT := ${k}; END_VAR F := x + ${k}; END_FUNCTION ${more}`;
      same(
        set,
        [
          f(1, "FUNCTION Ga : INT Ga := F(); END_FUNCTION"),
          f(
            20,
            `FUNCTION Gb : INT Gb := F() + F(x := 1); END_FUNCTION
FUNCTION_BLOCK B METHOD PUBLIC M : INT M := F(2); END_METHOD END_FUNCTION_BLOCK`,
          ),
        ],
        "b : B;",
        "o := Ga() * 10000 + Gb() * 100 + b.M();",
        "26122",
      );
    },
  );
});
