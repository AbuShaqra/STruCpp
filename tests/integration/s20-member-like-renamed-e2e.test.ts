// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E (S20 item 100): two libraries declare a FUNCTION G_S, and the second's
 * block FB_Q_d has an input named G_S. A program calling the bare G_S (the
 * first library's) and extending FB_Q_d builds and runs: the block's input
 * is no use of its library's G_S, so nothing is renamed. Needing both
 * libraries' G_S beside that member is still refused. A call by a scalar
 * member's name and a read by a METHOD's name stay uses of the library's
 * FUNCTION and global (review of item 100).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const library = (name: string, k: number): StlibArchive => {
  const r = compileStlib(
    [
      {
        source: `FUNCTION G_S : INT
VAR_INPUT x : INT; END_VAR
G_S := x + ${k};
END_FUNCTION
FUNCTION_BLOCK FB_Q_${name}
VAR_INPUT G_S : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := G_S * 2;
END_FUNCTION_BLOCK
`,
        fileName: `${name}.st`,
      },
    ],
    {
      name,
      version: "1.0.0",
      namespace: "strucpp",
      stNamespace: name,
      dependencies: [],
    },
  );
  expect(r.errors).toEqual([]);
  return r.archive;
};

const LIBS = (): StlibArchive[] => [library("LQC", 100), library("LQD", 200)];
const ON = ["+library_namespaces"];

const PROGRAM = `FUNCTION_BLOCK FB_U EXTENDS LQD.FB_Q_LQD
VAR_OUTPUT p : INT; END_VAR
p := G_S + 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : FB_U; END_VAR
VAR_OUTPUT r1 : INT; r2 : INT; r3 : INT; END_VAR
r1 := G_S(5);
u(G_S := 7);
r2 := u.p;
r3 := LQC.G_S(1);
END_PROGRAM
`;

const MAIN = `
#include <cstdio>
int main() {
    strucpp::Program_MAIN m;
    m.run();
    std::printf("%d %d %d\\n", static_cast<int>(m.R1), static_cast<int>(m.R2),
        static_cast<int>(m.R3));
    return 0;
}
`;

describe("S20 item 100: a library block member named like another library's FUNCTION", () => {
  it("is no use of its own library's FUNCTION: nothing is renamed", () => {
    const r = compile(PROGRAM, { features: ON, libraries: LIBS() });
    expect(r.errors).toEqual([]);
    expect(r.cppCode + r.headerCode).not.toMatch(/G_S__LQD/);
  });

  it("needing both libraries' FUNCTION beside that member is still refused", () => {
    const r = compile(
      `PROGRAM Main
VAR u : LQD.FB_Q_LQD; x : INT; END_VAR
x := LQC.G_S(1) + LQD.G_S(2);
END_PROGRAM
`,
      { features: ON, libraries: LIBS() },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "Library 'LQD' has a member named 'G_S', like the 'G_S' of library 'LQD' that is renamed beside another library's: not supported",
    ]);
  });
});

describe.skipIf(!hasGpp)("S20 item 100: run end to end", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-s20-member-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("builds and runs with the first library's G_S and the block's input", () => {
    const r = compile(PROGRAM, {
      fileName: "main.st",
      features: ON,
      libraries: LIBS(),
    });
    expect(r.errors).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "member",
      mainCode: MAIN,
    });
    // G_S(5) is LQC's (105); u's input G_S is 7 (8); LQC.G_S(1) is 101
    expect(out).toBe("105 8 101");
  });

  it("keeps the library FUNCTION a scalar member's name calls and the global a METHOD's name reads", () => {
    const r1 = compileStlib(
      [
        {
          source: `FUNCTION G : INT
VAR_INPUT x : INT; END_VAR
G := x + 100;
END_FUNCTION
VAR_GLOBAL H : INT := 42; END_VAR
FUNCTION_BLOCK FB_C
VAR_INPUT G : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := G(2);
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB_H
VAR_OUTPUT o : INT; END_VAR
METHOD H : INT
H := 7;
END_METHOD
o := H;
END_FUNCTION_BLOCK
`,
          fileName: "LL.st",
        },
      ],
      {
        name: "LL",
        version: "1.0.0",
        namespace: "strucpp",
        stNamespace: "LL",
        dependencies: [],
      },
    );
    expect(r1.errors).toEqual([]);
    const r = compile(
      `PROGRAM Main
VAR c : FB_C; h : FB_H; END_VAR
VAR_OUTPUT r1 : INT; r2 : INT; r3 : INT; END_VAR
c();
h();
r1 := c.o;
r2 := h.o;
END_PROGRAM
`,
      { fileName: "main.st", libraries: [r1.archive] },
    );
    expect(r.errors).toEqual([]);
    const dir = path.join(tempDir, "kept");
    fs.mkdirSync(dir);
    const out = compileAndRunStandalone({
      tempDir: dir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      testName: "kept",
      mainCode: MAIN,
    });
    expect(out).toBe("102 42 0");
  });
});
