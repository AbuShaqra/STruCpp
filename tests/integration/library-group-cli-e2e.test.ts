// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * E2E: `--compile-libs` writes cyclic archives that a normal CLI project
 * compile loads through `-L`, and the generated C++ builds and runs.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

const MUTUAL_PROGRAM = `PROGRAM Main
VAR
  a : Nsa.T_A;
  b : Nsb.T_B;
  fa : Nsa.FB_A;
  fb : Nsb.FB_B;
  r : INT;
END_VAR
a := Nsa.F_A(Nsb.F_B(5));
b := Nsb.G_B(7);
fa(v := b);
fb(v := a);
r := fa.o + fb.o;
END_PROGRAM
`;

const THREE_WAY_PROGRAM = `PROGRAM Main
VAR
  a : LibA.TA;
  b : LibB.TB;
  c : LibC.TC;
END_VAR
VAR_OUTPUT r : INT; END_VAR
a := LibA.FA();
b := LibB.FB();
c := LibC.FC();
r := a + b + c;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("multi-library CLI e2e", () => {
  let tempDir = "";
  let pchPath = "";

  beforeAll(() => {
    if (!fs.existsSync(CLI_PATH)) {
      throw new Error(
        `CLI not built: ${CLI_PATH} not found. Run "npm run build" first.`,
      );
    }
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-group-cli-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const runCli = (args: string[], cwd: string) =>
    spawnSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: 60000,
      cwd,
    });

  const writeGroup = (
    name: string,
    libraries: Array<{
      name: string;
      version?: string;
      namespace?: string;
      stNamespace?: string;
      files: Array<[string, string]>;
    }>,
  ): { root: string; manifest: string } => {
    const root = path.join(tempDir, name);
    fs.mkdirSync(root, { recursive: true });
    const manifestLibraries: Array<{
      name: string;
      version?: string;
      namespace?: string;
      stNamespace?: string;
      files: string[];
    }> = [];
    for (const library of libraries) {
      for (const [file, source] of library.files) {
        const filePath = path.join(root, file);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, source, "utf-8");
      }
      manifestLibraries.push({
        name: library.name,
        ...(library.version !== undefined ? { version: library.version } : {}),
        ...(library.namespace !== undefined
          ? { namespace: library.namespace }
          : {}),
        ...(library.stNamespace !== undefined
          ? { stNamespace: library.stNamespace }
          : {}),
        files: library.files.map(([file]) => file),
      });
    }
    const manifest = path.join(root, "group.json");
    fs.writeFileSync(
      manifest,
      JSON.stringify({ libraries: manifestLibraries }, null, 2),
      "utf-8",
    );
    return { root, manifest };
  };

  const buildAndRun = (
    root: string,
    outDir: string,
    testName: string,
    program: string,
  ): string => {
    const programPath = path.join(root, `${testName}.st`);
    fs.writeFileSync(programPath, program, "utf-8");
    const buildDir = path.join(root, `${testName}-build`);
    fs.mkdirSync(buildDir, { recursive: true });
    const cppPath = path.join(buildDir, "main.cpp");
    const compiled = runCli(
      [
        programPath,
        "-o",
        cppPath,
        "--no-default-libs",
        "-L",
        outDir,
        "--feature",
        "+library_namespaces",
      ],
      root,
    );
    expect(compiled.status, compiled.stderr).toBe(0);
    expect(compiled.stdout).toContain("Compilation successful!");
    const headerCode = fs.readFileSync(
      path.join(buildDir, "main.hpp"),
      "utf-8",
    );
    const cppCode = fs
      .readFileSync(cppPath, "utf-8")
      .replaceAll('#include "main.hpp"', '#include "generated.hpp"');
    return compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode,
      cppCode,
      testName,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() { strucpp::Program_MAIN p; p.run(); std::cout << p.R.get(); return 0; }
`,
    }).trim();
  };

  it("writes mutually cyclic archives and runs a program loaded with -L", () => {
    const { root, manifest } = writeGroup("mutual", [
      {
        name: "LibA",
        version: "2.1.0",
        namespace: "ns_a",
        stNamespace: "Nsa",
        files: [
          [
            "src/a.st",
            `TYPE T_A : INT; END_TYPE
FUNCTION F_A : T_A
VAR_INPUT v : Nsb.T_B; END_VAR
F_A := Nsb.F_B(v);
END_FUNCTION
FUNCTION_BLOCK FB_A
VAR_INPUT v : Nsb.T_B; END_VAR
VAR_OUTPUT o : T_A; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
          ],
        ],
      },
      {
        name: "LibB",
        version: "3.0.0",
        namespace: "ns_b",
        stNamespace: "Nsb",
        files: [
          [
            "src/b.st",
            `TYPE T_B : INT; END_TYPE
FUNCTION F_B : T_B
VAR_INPUT v : Nsa.T_A; END_VAR
F_B := v;
END_FUNCTION
FUNCTION G_B : Nsa.T_A
VAR_INPUT v : Nsb.T_B; END_VAR
VAR fb : Nsa.FB_A; x : Nsa.T_A; END_VAR
x := Nsa.F_A(v);
fb(v := v);
G_B := fb.o;
END_FUNCTION
FUNCTION_BLOCK FB_B
VAR_INPUT v : Nsa.T_A; END_VAR
VAR_OUTPUT o : Nsb.T_B; END_VAR
o := v;
END_FUNCTION_BLOCK
`,
          ],
        ],
      },
    ]);
    const outDir = path.join(root, "out");
    const built = runCli(
      [
        "--compile-libs",
        manifest,
        "-o",
        outDir,
        "--feature",
        "+library_namespaces",
        "--no-default-libs",
      ],
      root,
    );
    expect(built.status, built.stderr).toBe(0);
    expect(fs.readdirSync(outDir).sort()).toEqual(["LibA.stlib", "LibB.stlib"]);
    const a = JSON.parse(
      fs.readFileSync(path.join(outDir, "LibA.stlib"), "utf-8"),
    ) as StlibArchive;
    const b = JSON.parse(
      fs.readFileSync(path.join(outDir, "LibB.stlib"), "utf-8"),
    ) as StlibArchive;
    expect(a.manifest.name).toBe("LibA");
    expect(b.manifest.name).toBe("LibB");
    expect(a.manifest.namespace).toBe("ns_a");
    expect(b.manifest.namespace).toBe("ns_b");
    expect(a.manifest.stNamespace).toBe("Nsa");
    expect(b.manifest.stNamespace).toBe("Nsb");
    expect(a.manifest.sourceFiles).toEqual(["src/a.st"]);
    expect(b.manifest.sourceFiles).toEqual(["src/b.st"]);
    expect(a.manifest.functions.map((f) => f.name)).toEqual(["F_A"]);
    expect(b.manifest.functions.map((f) => f.name).sort()).toEqual([
      "F_B",
      "G_B",
    ]);
    expect(a.manifest.functionBlocks.map((f) => f.name)).toEqual(["FB_A"]);
    expect(b.manifest.functionBlocks.map((f) => f.name)).toEqual(["FB_B"]);
    expect(a.manifest.types.map((t) => t.name)).toEqual(["T_A"]);
    expect(b.manifest.types.map((t) => t.name)).toEqual(["T_B"]);
    expect(new Set(a.chunks.map((chunk) => chunk.name))).toEqual(
      new Set(["T_A", "F_A", "FB_A"]),
    );
    expect(new Set(b.chunks.map((chunk) => chunk.name))).toEqual(
      new Set(["T_B", "F_B", "G_B", "FB_B"]),
    );
    expect(a.sources?.map((s) => s.fileName)).toEqual(["src/a.st"]);
    expect(b.sources?.map((s) => s.fileName)).toEqual(["src/b.st"]);
    expect(a.dependencies).toEqual([{ name: "LibB", version: "3.0.0" }]);
    expect(b.dependencies).toEqual([{ name: "LibA", version: "2.1.0" }]);
    const aText = a.chunks.map((chunk) => chunk.header + chunk.cpp).join("\n");
    const bText = b.chunks.map((chunk) => chunk.header + chunk.cpp).join("\n");
    expect(aText).not.toMatch(
      /\b(class|struct|enum)\s+(F_B|FB_B|T_B)\b|^[A-Z_]+ F_B\(/m,
    );
    expect(bText).not.toMatch(
      /\b(class|struct|enum)\s+(F_A|FB_A|T_A)\b|^[A-Z_]+ F_A\(/m,
    );

    expect(buildAndRun(root, outDir, "mutual_main", MUTUAL_PROGRAM)).toBe("12");
  }, 60000);

  it("writes archives for shared FUNCTION names and runs a program loaded with -L", () => {
    const { root, manifest } = writeGroup("shared", [
      {
        name: "LibA",
        stNamespace: "Nsa",
        files: [
          [
            "a.st",
            `FUNCTION F_Shared : INT
F_Shared := 10;
END_FUNCTION
`,
          ],
        ],
      },
      {
        name: "LibB",
        stNamespace: "Nsb",
        files: [
          [
            "b.st",
            `FUNCTION F_Shared : INT
F_Shared := 20;
END_FUNCTION
`,
          ],
        ],
      },
    ]);
    const outDir = path.join(root, "out");
    const built = runCli(
      [
        "--compile-libs",
        manifest,
        "-o",
        outDir,
        "--feature",
        "+library_namespaces",
        "--no-default-libs",
      ],
      root,
    );
    expect(built.status, built.stderr).toBe(0);
    const program = `PROGRAM Main
VAR r : INT; END_VAR
r := Nsa.F_Shared() + Nsb.F_Shared() + F_Shared();
END_PROGRAM
`;
    expect(buildAndRun(root, outDir, "shared_main", program)).toBe("40");
  }, 60000);

  it("writes three cyclic archives and runs a program loaded with -L", () => {
    const { root, manifest } = writeGroup("three-way", [
      {
        name: "LibA",
        namespace: "ns_a",
        files: [
          [
            "a.st",
            `TYPE TA : INT; END_TYPE
FUNCTION FA : INT
VAR x : LibB.TB; END_VAR
FA := LibB.FB() + LibC.FC();
END_FUNCTION
`,
          ],
        ],
      },
      {
        name: "LibB",
        namespace: "ns_b",
        files: [
          [
            "b.st",
            `TYPE TB : INT; END_TYPE
FUNCTION FB : INT
VAR x : LibC.TC; END_VAR
FB := LibC.FC();
END_FUNCTION
`,
          ],
        ],
      },
      {
        name: "LibC",
        namespace: "ns_c",
        files: [
          [
            "c.st",
            `TYPE TC : INT; END_TYPE
FUNCTION FC : INT
VAR x : LibA.TA; y : LibB.TB; END_VAR
FC := 1;
END_FUNCTION
`,
          ],
        ],
      },
    ]);
    const outDir = path.join(root, "out");
    const built = runCli(
      [
        "--compile-libs",
        manifest,
        "-o",
        outDir,
        "--feature",
        "+library_namespaces",
        "--no-default-libs",
      ],
      root,
    );
    expect(built.status, built.stderr).toBe(0);
    expect(fs.readdirSync(outDir).sort()).toEqual([
      "LibA.stlib",
      "LibB.stlib",
      "LibC.stlib",
    ]);
    const archives = ["LibA", "LibB", "LibC"].map(
      (name) =>
        JSON.parse(
          fs.readFileSync(path.join(outDir, `${name}.stlib`), "utf-8"),
        ) as StlibArchive,
    );
    expect(archives.map((archive) => archive.manifest.name)).toEqual([
      "LibA",
      "LibB",
      "LibC",
    ]);
    expect(archives.map((archive) => archive.manifest.namespace)).toEqual([
      "ns_a",
      "ns_b",
      "ns_c",
    ]);
    expect(archives.map((archive) => archive.manifest.stNamespace)).toEqual([
      "LibA",
      "LibB",
      "LibC",
    ]);
    expect(
      archives.map((archive) => archive.manifest.functions.map((f) => f.name)),
    ).toEqual([["FA"], ["FB"], ["FC"]]);
    expect(
      archives.map((archive) => archive.manifest.types.map((t) => t.name)),
    ).toEqual([["TA"], ["TB"], ["TC"]]);
    expect(
      archives.map((archive) => new Set(archive.chunks.map((c) => c.name))),
    ).toEqual([
      new Set(["TA", "FA"]),
      new Set(["TB", "FB"]),
      new Set(["TC", "FC"]),
    ]);
    expect(archives[0]?.dependencies).toEqual([
      { name: "LibB", version: "1.0.0" },
      { name: "LibC", version: "1.0.0" },
    ]);
    expect(archives[1]?.dependencies).toEqual([
      { name: "LibC", version: "1.0.0" },
    ]);
    expect(archives[2]?.dependencies).toEqual([
      { name: "LibA", version: "1.0.0" },
      { name: "LibB", version: "1.0.0" },
    ]);
    expect(buildAndRun(root, outDir, "three_main", THREE_WAY_PROGRAM)).toBe(
      "4",
    );
  }, 60000);
});
