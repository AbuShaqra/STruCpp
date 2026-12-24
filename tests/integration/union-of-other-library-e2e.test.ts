// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: a UNION with a member of a STRUCT another library declares, its archive
 * from a group compile or not, beside an archive of that library built with it
 * or apart from it. g++ and run.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileLibraries, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const features = ["+union"];
const KEY = `TYPE KEY : STRUCT
 a : UDINT; b : UINT; c : ARRAY[0..1] OF BYTE;
END_STRUCT END_TYPE
`;
const HOLDER = `TYPE HOLDER : STRUCT k : KEY; n : INT; END_STRUCT END_TYPE
`;
const union = (name: string, of: string): string =>
  `TYPE ${name} : UNION k : ${of}; b : ARRAY[0..15] OF BYTE; END_UNION END_TYPE\n`;

const group = (...sources: string[]): StlibArchive[] => {
  const names = sources.map((_, i) => `Lib${i + 1}`);
  const result = compileLibraries(
    { libraries: names.map((name) => ({ name, files: [`${name}.st`] })) },
    sources.map((source, i) => ({
      library: names[i]!,
      fileName: `${names[i]!}.st`,
      source,
    })),
    { features },
  );
  expect(result.errors).toEqual([]);
  return result.archives;
};
const alone = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase(),
    features,
    dependencies,
  });
  expect(lib.errors).toEqual([]);
  return lib.archive;
};

describe.skipIf(!hasGpp)("a UNION over another library's STRUCT", () => {
  let tempDir: string;
  let pchPath: string;

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-union-lib-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  /** The byte at `at` of a UNION `type` after its member path `store` is 16#0201. */
  const run = (
    testName: string,
    libraries: StlibArchive[],
    type: string,
    store: string,
  ): string => {
    const result = compile(
      `PROGRAM Main
VAR u : ${type}; r : INT; END_VAR
u.${store} := 16#0201;
r := u.b[1] * 10 + u.b[0];
END_PROGRAM
`,
      { headerFileName: "generated.hpp", libraries, features },
    );
    expect(result.errors).toEqual([]);
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
    }).trim();
  };

  it("builds from one group", () => {
    expect(run("group", group(KEY, union("U1", "KEY")), "U1", "k.a")).toBe(
      "21",
    );
  });

  it("builds beside an archive of the STRUCT's library built apart", () => {
    const user = group(KEY, union("U1", "KEY"))[1]!;
    expect(run("apart", [alone("Lib1", KEY), user], "U1", "k.a")).toBe("21");
  });

  it("carries a STRUCT held by a STRUCT of a third library", () => {
    const [, , user] = group(KEY, HOLDER, union("U1", "HOLDER"));
    const key = alone("Lib1", KEY);
    const holder = alone("Lib2", HOLDER, [key]);
    expect(run("nested", [key, holder, user!], "U1", "k.k.a")).toBe("21");
  });

  it.each(["U1", "U2"])("carries it for each of two UNIONs: %s", (type) => {
    const both = union("U1", "KEY") + union("U2", "KEY");
    const key = alone("Lib1", KEY);
    expect(
      run(`two_alone_${type}`, [key, alone("Lib2", both, [key])], type, "k.a"),
    ).toBe("21");
    expect(
      run(`two_group_${type}`, [key, group(KEY, both)[1]!], type, "k.a"),
    ).toBe("21");
  });
});
