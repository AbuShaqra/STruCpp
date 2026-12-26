// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * An ABSTRACT block that inherits ABSTRACT members and implements an interface
 * declaring them again leaves them to the block that provides them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import { compileAndRunStandalone, createPCH, hasGpp } from "./test-helpers.js";

const GET = "GET\nEND_GET\n";
const SET = "SET\nEND_SET\n";

/** A PROPERTY with GET, one with SET, one with both, and a METHOD, without bodies. */
const members = (modifier: string): string => `
PROPERTY ${modifier} G : INT
${GET}END_PROPERTY
PROPERTY ${modifier} S : INT
${SET}END_PROPERTY
PROPERTY ${modifier} B : INT
${GET}${SET}END_PROPERTY
METHOD ${modifier} M : INT
VAR_INPUT i : INT; END_VAR
END_METHOD
`;

const BODIES = `
PROPERTY G : INT
GET
G := z + 1;
END_GET
END_PROPERTY
PROPERTY S : INT
SET
z := S;
END_SET
END_PROPERTY
PROPERTY B : INT
GET
B := z * 2;
END_GET
SET
z := B + 3;
END_SET
END_PROPERTY
METHOD M : INT
VAR_INPUT i : INT; END_VAR
M := z + i;
END_METHOD
`;

const interfaces = (again: boolean): string => `
INTERFACE I_P
${members("")}END_INTERFACE
INTERFACE I_Q EXTENDS I_P
${again ? members("") : ""}END_INTERFACE
`;

const BASE = `
FUNCTION_BLOCK ABSTRACT FB_Base IMPLEMENTS I_P
VAR_OUTPUT z : INT; END_VAR
${members("ABSTRACT")}END_FUNCTION_BLOCK
`;
const D = `
FUNCTION_BLOCK ABSTRACT FB_D EXTENDS FB_Base IMPLEMENTS I_Q
END_FUNCTION_BLOCK
`;
const D2 = `
FUNCTION_BLOCK ABSTRACT FB_D2 EXTENDS FB_D
END_FUNCTION_BLOCK
`;
const last = (base: string): string => `
FUNCTION_BLOCK FB_E EXTENDS ${base}
${BODIES}END_FUNCTION_BLOCK
`;
const MAIN = `
PROGRAM Main
VAR e : FB_E; p : I_P; q : I_Q; b : REFERENCE TO FB_Base; r : ARRAY[0..5] OF DINT; END_VAR
p := e; q := e; b REF= e;
q.S := 10; r[0] := q.G; r[1] := p.G;
p.B := 20; r[2] := q.B;
b.S := 30; r[3] := b.M(4); r[4] := p.M(i := 5); r[5] := q.M(i := 6);
END_PROGRAM
`;
const RESULT = "11 11 46 34 35 36";

/** Title, libraries (each may use the ones before it), program, printed `r`. */
const RUNS: Array<[string, string[], string, string]> = [
  [
    "one block passes them on",
    [],
    interfaces(true) + BASE + D + last("FB_D") + MAIN,
    RESULT,
  ],
  [
    "two blocks in a row pass them on",
    [],
    interfaces(true) + BASE + D + D2 + last("FB_D2") + MAIN,
    RESULT,
  ],
  [
    "the ABSTRACT members are a library's",
    [interfaces(true) + BASE],
    D + last("FB_D") + MAIN,
    RESULT,
  ],
  [
    "the block that passes them on is a library's",
    [interfaces(true) + BASE + D],
    last("FB_D") + MAIN,
    RESULT,
  ],
  [
    "each block is in a library of its own",
    [interfaces(true) + BASE, D + D2],
    last("FB_D2") + MAIN,
    RESULT,
  ],
  [
    "the interface does not declare them again",
    [],
    interfaces(false) + BASE + D + last("FB_D") + MAIN,
    RESULT,
  ],
  [
    "the block declares them again as ABSTRACT",
    [],
    interfaces(true) +
      BASE +
      D.replace("I_Q\n", `I_Q\n${members("ABSTRACT")}`) +
      last("FB_D") +
      MAIN,
    RESULT,
  ],
  [
    "no block is ABSTRACT and the base provides them",
    [],
    interfaces(true) +
      BASE.replace("ABSTRACT FB_Base", "FB_Base").replace(
        members("ABSTRACT"),
        BODIES,
      ) +
      D.replace("ABSTRACT ", "") +
      "FUNCTION_BLOCK FB_E EXTENDS FB_D\nEND_FUNCTION_BLOCK\n" +
      MAIN,
    RESULT,
  ],
  [
    "GET is ABSTRACT and SET has a body in the base's base",
    [],
    `
INTERFACE I_B
PROPERTY B : INT
${GET}${SET}END_PROPERTY
END_INTERFACE
FUNCTION_BLOCK FB_0
VAR_OUTPUT z : INT; END_VAR
PROPERTY B : INT
SET
z := B;
END_SET
END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FB_1 EXTENDS FB_0
PROPERTY ABSTRACT B : INT
${GET}END_PROPERTY
END_FUNCTION_BLOCK
FUNCTION_BLOCK ABSTRACT FB_2 EXTENDS FB_1 IMPLEMENTS I_B
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_3 EXTENDS FB_2
PROPERTY B : INT
GET
B := z + 1;
END_GET
END_PROPERTY
END_FUNCTION_BLOCK
PROGRAM Main
VAR e : FB_3; i : I_B; r : ARRAY[0..0] OF DINT; END_VAR
i := e; i.B := 5; r[0] := i.B;
END_PROGRAM
`,
    "6",
  ],
  [
    "a METHOD named as the library block that has it, provided again below",
    [
      `
INTERFACE I_P
METHOD FB_B : INT
VAR_INPUT i : INT; END_VAR
END_METHOD
END_INTERFACE
`,
      `
FUNCTION_BLOCK FB_B
METHOD FB_B : INT
VAR_INPUT i : INT; END_VAR
FB_B := i;
END_METHOD
END_FUNCTION_BLOCK
`,
      `
FUNCTION_BLOCK FB_D EXTENDS FB_B IMPLEMENTS I_P
END_FUNCTION_BLOCK
`,
    ],
    `
FUNCTION_BLOCK FB_E EXTENDS FB_D
METHOD FB_B : INT
VAR_INPUT i : INT; END_VAR
FB_B := i + 10;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR d : FB_D; e : FB_E; p : I_P; r : ARRAY[0..1] OF DINT; END_VAR
p := d; r[0] := p.FB_B(1); p := e; r[1] := p.FB_B(1);
END_PROGRAM
`,
    "1 11",
  ],
  ...(["", "ABSTRACT "] as const).map(
    (kind): [string, string[], string, string] => [
      `${kind || "a "}METHOD named as the interface that declares it`,
      [
        `
INTERFACE I_P
METHOD I_P : INT
VAR_INPUT i : INT; END_VAR
END_METHOD
END_INTERFACE
`,
        `
FUNCTION_BLOCK ${kind}FB_B
METHOD ${kind}I_P : INT
VAR_INPUT i : INT; END_VAR
${kind === "" ? "I_P := i;" : ""}
END_METHOD
END_FUNCTION_BLOCK
`,
        `
FUNCTION_BLOCK ${kind}FB_D EXTENDS FB_B IMPLEMENTS I_P
END_FUNCTION_BLOCK
`,
      ],
      `
FUNCTION_BLOCK FB_E EXTENDS FB_D
METHOD I_P : INT
VAR_INPUT i : INT; END_VAR
I_P := i + 10;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR e : FB_E; p : I_P; r : ARRAY[0..1] OF DINT; END_VAR
p := e; r[0] := p.I_P(1); r[1] := e.I_P(2);
END_PROGRAM
`,
      "11 12",
    ],
  ),
  [
    "a METHOD of the block with the C++ name of the base's",
    [
      `
INTERFACE I_P
METHOD FB_B : INT
VAR_INPUT i : INT; END_VAR
END_METHOD
END_INTERFACE
`,
      `
FUNCTION_BLOCK FB_B
METHOD FB_B : INT
VAR_INPUT i : INT; END_VAR
FB_B := i;
END_METHOD
END_FUNCTION_BLOCK
`,
      `
FUNCTION_BLOCK FB_D EXTENDS FB_B IMPLEMENTS I_P
METHOD PRIVATE FB_B_ : INT
VAR_INPUT x : INT; y : INT; END_VAR
FB_B_ := x + y;
END_METHOD
END_FUNCTION_BLOCK
`,
    ],
    `
PROGRAM Main
VAR d : FB_D; p : I_P; r : ARRAY[0..0] OF DINT; END_VAR
p := d; r[0] := p.FB_B(1);
END_PROGRAM
`,
    "1",
  ],
];

const librariesOf = (sources: readonly string[]): StlibArchive[] => {
  const archives: StlibArchive[] = [];
  sources.forEach((source, i) => {
    const name = `L${i}`;
    const built = compileStlib([{ fileName: `${name}.st`, source }], {
      name,
      version: "1.0.0",
      namespace: name.toLowerCase(),
      stNamespace: name,
      dependencies: [...archives],
      ...TWINCAT_PROFILE,
    });
    expect(built.errors).toEqual([]);
    archives.push(
      loadStlibArchive(
        JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
      ),
    );
  });
  return archives;
};

describe.skipIf(!hasGpp)("ABSTRACT members passed on (g++)", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-passed-on-"));
    pchPath = createPCH(tempDir);
  }, 120_000);
  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(RUNS)("%s", (title, libraries, source, expected) => {
    const result = compile(source, {
      ...TWINCAT_PROFILE,
      headerFileName: "generated.hpp",
      libraries: librariesOf(libraries),
    });
    expect(result.errors.map((e) => e.message)).toEqual([]);
    const count = expected.split(" ").length;
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: result.headerCode,
      cppCode: result.cppCode,
      testName: `t_${title.replace(/\W/g, "_")}`,
      mainCode: `#include <iostream>
int main() {
  strucpp::Program_MAIN p;
  p.run();
  for (int i = 0; i < ${count}; i++) std::cout << (i ? " " : "") << p.R[i].get();
}
`,
    });
    expect(out.trim()).toBe(expected);
  });
});
