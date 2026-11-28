// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `--lib-st-namespace` with `--compile-lib`: the archive's manifest records
 * the ST namespace, and a consumer with the feature `library_namespaces`
 * qualifies the library's names by it (not by the default from the lib name).
 * Without the flag the namespace is the lib name with `-` as `_`.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");

let dir = "";

/** Run the CLI; the exit status and the combined output. */
function run(args: string[]): { status: number; out: string } {
  try {
    const out = execFileSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: 30000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, out };
  } catch (err: unknown) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: e.status ?? -1,
      out: `${e.stdout ?? ""}${e.stderr ?? ""}`,
    };
  }
}

const LIB_SRC = `FUNCTION PF : INT
VAR_INPUT x : INT; END_VAR
PF := x * 2;
END_FUNCTION
`;

/** Compile the library into `<dir>/<sub>`, with `extra` CLI arguments. */
function compileLib(sub: string, extra: string[]): string {
  const libDir = join(dir, sub);
  const r = run([
    "--compile-lib",
    join(dir, "plib.st"),
    "-o",
    libDir,
    "--lib-name",
    "p-lib",
    ...extra,
  ]);
  expect(r.status, r.out).toBe(0);
  return libDir;
}

/** Compile a program calling `<qualifier>.PF` against the library in `libDir`. */
function consume(
  libDir: string,
  qualifier: string,
): { status: number; out: string } {
  const src = join(dir, `main_${qualifier}_${libDir.length}.st`);
  writeFileSync(
    src,
    `PROGRAM Main
VAR r : INT; END_VAR
r := ${qualifier}.PF(x := 21);
END_PROGRAM
`,
  );
  return run([
    src,
    "-o",
    src.replace(/\.st$/, ".cpp"),
    "-L",
    libDir,
    "--feature",
    "library_namespaces",
  ]);
}

describe("CLI --lib-st-namespace", () => {
  beforeAll(() => {
    if (!existsSync(CLI_PATH)) {
      throw new Error(
        `CLI not built: ${CLI_PATH} not found. Run "npm run build" first.`,
      );
    }
    dir = mkdtempSync(join(tmpdir(), "strucpp-cli-lsn-"));
    writeFileSync(join(dir, "plib.st"), LIB_SRC);
  });
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("records the namespace in the manifest and qualifies by it", () => {
    const libDir = compileLib("given", ["--lib-st-namespace", "plib"]);
    const archive = JSON.parse(
      readFileSync(join(libDir, "p-lib.stlib"), "utf-8"),
    );
    expect(archive.manifest.stNamespace).toBe("plib");
    const ok = consume(libDir, "plib");
    expect(ok.status, ok.out).toBe(0);
    expect(ok.out).toContain("Compilation successful!");
    // The default spelling is no namespace once another one is given
    const bad = consume(libDir, "p_lib");
    expect(bad.status).toBe(1);
    expect(bad.out).toContain("Undeclared variable 'p_lib'");
  });

  it("defaults to the lib name with '-' as '_' without the flag", () => {
    const libDir = compileLib("default", []);
    const archive = JSON.parse(
      readFileSync(join(libDir, "p-lib.stlib"), "utf-8"),
    );
    expect(archive.manifest.stNamespace).toBe("p_lib");
    const ok = consume(libDir, "p_lib");
    expect(ok.status, ok.out).toBe(0);
  });
});
