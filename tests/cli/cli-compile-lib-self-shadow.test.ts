// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `--compile-lib -L dep`: a library declaring its own copy of a dependency
 * declaration it shadows compiles and records its own declaration.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compileStlib } from "../../src/index.js";

const CLI_PATH = path.resolve(__dirname, "../../dist/node/cli.js");

describe("--compile-lib self-declaration shadowing", () => {
  let dir = "";
  beforeAll(() => {
    if (!fs.existsSync(CLI_PATH)) {
      throw new Error(
        `CLI not built: ${CLI_PATH} not found. Run "npm run build" first.`,
      );
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-cli-shadow-"));
  });
  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("compiles with -L when the library declares I_Base and uses a dependent chunk", () => {
    const dep = compileStlib(
      [
        {
          fileName: "dep.st",
          source: `INTERFACE I_Base
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK FB_Base IMPLEMENTS I_Base
METHOD M : INT M := 1; END_METHOD
END_FUNCTION_BLOCK
FUNCTION F_Use : INT
VAR b : FB_Base; END_VAR
F_Use := b.M();
END_FUNCTION
`,
        },
      ],
      {
        name: "Dep",
        version: "1.0.0",
        namespace: "dep",
        stNamespace: "Dep",
        features: ["+library_namespaces"],
      },
    );
    expect(dep.success).toBe(true);
    const depDir = path.join(dir, "deps");
    fs.mkdirSync(depDir, { recursive: true });
    fs.writeFileSync(
      path.join(depDir, "Dep.stlib"),
      JSON.stringify(dep.archive),
      "utf-8",
    );
    const ownSource = path.join(dir, "own.st");
    fs.writeFileSync(
      ownSource,
      `INTERFACE I_Base
METHOD M : INT
END_METHOD
END_INTERFACE
FUNCTION F_Own : INT
F_Own := F_Use() + 100;
END_FUNCTION
`,
      "utf-8",
    );
    const outDir = path.join(dir, "out");
    const result = spawnSync(
      "node",
      [
        CLI_PATH,
        "--compile-lib",
        ownSource,
        "-o",
        outDir,
        "--lib-name",
        "Own",
        "--lib-version",
        "1.0.0",
        "--lib-namespace",
        "own",
        "--lib-st-namespace",
        "Own",
        "-L",
        depDir,
        "--feature",
        "+library_namespaces",
      ],
      { encoding: "utf-8", cwd: dir, timeout: 30000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Library compilation successful!");
    const archive = JSON.parse(
      fs.readFileSync(path.join(outDir, "Own.stlib"), "utf-8"),
    );
    expect(
      archive.manifest.interfaces.map((i: { name: string }) => i.name),
    ).toEqual(["I_BASE"]);
    expect(archive.chunks.map((c: { name: string }) => c.name).sort()).toEqual([
      "F_OWN",
      "I_BASE",
    ]);
  });
});
