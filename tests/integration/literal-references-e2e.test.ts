// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A string literal passed to a REFERENCE TO STRING or WSTRING input of a FUNCTION, block or METHOD (feature literal_references); a block keeps it between calls.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const FEATURES = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

interface Case {
  name: string;
  libraries: Record<string, string>;
  program: string;
  expected: string;
}

const CASES: Case[] = [
  {
    name: "refers to a copy of the literal",
    libraries: {
      LA: `FUNCTION FL : INT
VAR_INPUT t : REFERENCE TO STRING; END_VAR
FL := LEN(t);
END_FUNCTION
FUNCTION FW : INT
VAR_INPUT t : REFERENCE TO WSTRING(20); i : INT; END_VAR
FW := LEN(t) + i;
END_FUNCTION
FUNCTION_BLOCK FB
VAR_INPUT t : REFERENCE TO STRING(10); END_VAR
VAR_OUTPUT o : INT; END_VAR
METHOD M : INT
VAR_INPUT u : REFERENCE TO STRING; END_VAR
M := LEN(u) + LEN(t);
END_METHOD
o := LEN(t);
END_FUNCTION_BLOCK
`,
    },
    program: `PROGRAM Main
VAR r : ARRAY[0..7] OF DINT; f : FB; str : STRING := 'xy'; END_VAR
r[0] := FL('abcd'); r[1] := FL(t := ''); r[2] := FW("abc", 4); f(t := 'hello'); r[3] := f.o; f(); r[4] := f.o; r[5] := f.M('ab'); f(t := str); r[6] := f.o; r[7] := f.M(u := ('abc'));
END_PROGRAM
`,
    expected: "4 0 7 5 5 7 2 5",
  },
];

describe.skipIf(!hasGpp)(
  "String literals for REFERENCE TO STRING inputs (g++)",
  () => {
    let tempDir: string;
    let pchPath: string;
    beforeAll(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-table-"));
      pchPath = createPCH(tempDir);
    }, 120_000);
    afterAll(() => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it.each(CASES.map((c, i) => ({ ...c, id: `c${i}` })))(
      "$name",
      ({ libraries, program, expected, id }) => {
        const archives: StlibArchive[] = [];
        for (const [name, source] of Object.entries(libraries)) {
          const built = compileStlib([{ fileName: `${name}.st`, source }], {
            name,
            version: "1.0.0",
            namespace: name.toLowerCase(),
            stNamespace: name,
            features: FEATURES,
            dependencies: [...archives],
          });
          expect(built.errors).toEqual([]);
          archives.push(
            loadStlibArchive(
              JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
            ),
          );
        }
        const r = compile(program, {
          features: FEATURES,
          headerFileName: "generated.hpp",
          libraries: archives,
        });
        expect(r.errors.map((e) => e.message)).toEqual([]);
        const out = compileAndRunStandalone({
          tempDir,
          pchPath,
          headerCode: r.headerCode,
          cppCode: r.cppCode,
          testName: id,
          mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${expected.split(" ").length}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
        });
        expect(out.trim()).toBe(expected);
      },
      180_000,
    );
  },
);
