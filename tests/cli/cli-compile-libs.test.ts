// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `--compile-libs <manifest.json>`: manifest validation, source resolution,
 * flag conflicts and successful compilation reporting the output directory
 * (archive file writing is deferred to Phase 5).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");

let dir = "";

/** Run the CLI; returns exit status and both streams. */
function run(
  args: string[],
  cwd: string = dir,
): { status: number; out: string; err: string } {
  try {
    const stdout = execFileSync("node", [CLI_PATH, ...args], {
      encoding: "utf-8",
      timeout: 30000,
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, out: stdout, err: "" };
  } catch (err: unknown) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      status: e.status ?? -1,
      out: e.stdout ?? "",
      err: e.stderr ?? "",
    };
  }
}

function writeJson(path: string, content: unknown): void {
  writeFileSync(path, JSON.stringify(content, null, 2), "utf-8");
}

/** Write a valid one-library group under `dir/<name>` and return its manifest path. */
function validGroup(name: string): string {
  const manifestDir = join(dir, name);
  mkdirSync(join(manifestDir, "src"), { recursive: true });
  writeFileSync(
    join(manifestDir, "src", "lib.st"),
    "FUNCTION F : INT\nF := 1;\nEND_FUNCTION\n",
  );
  const manifest = join(manifestDir, "group.json");
  writeJson(manifest, {
    libraries: [{ name: "LibA", files: ["src/lib.st"] }],
  });
  return manifest;
}

beforeAll(() => {
  if (!existsSync(CLI_PATH)) {
    throw new Error(
      `CLI not built: ${CLI_PATH} not found. Run "npm run build" first.`,
    );
  }
  dir = mkdtempSync(join(tmpdir(), "strucpp-cli-compile-libs-"));
});

afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("--compile-libs", () => {
  it("rejects being combined with other modes and library flags", () => {
    const manifestPath = join(dir, "manifest.json");
    writeJson(manifestPath, {
      libraries: [{ name: "LibA", files: ["a.st"] }],
    });
    const cases: Array<[string, string[], string]> = [
      ["--compile-lib", ["--compile-lib"], "--compile-lib"],
      ["--lib-name", ["--lib-name", "LibX"], "--lib-name"],
      ["--lib-version", ["--lib-version", "2.0.0"], "--lib-version"],
      ["--lib-namespace", ["--lib-namespace", "ns"], "--lib-namespace"],
      [
        "--lib-st-namespace",
        ["--lib-st-namespace", "NS"],
        "--lib-st-namespace",
      ],
      ["positional input", ["main.st"], "input files"],
      ["--test", ["--test", "test.st"], "--test"],
      ["--test (no files)", ["--test"], "--test"],
      ["--lib-name (no value)", ["--lib-name"], "--lib-name"],
      ["--lib-version (no value)", ["--lib-version"], "--lib-version"],
      ["--lib-namespace (no value)", ["--lib-namespace"], "--lib-namespace"],
      [
        "--lib-st-namespace (no value)",
        ["--lib-st-namespace"],
        "--lib-st-namespace",
      ],
      ["--check", ["--check"], "--check"],
      ["--decompile-lib", ["--decompile-lib", "x.stlib"], "--decompile-lib"],
      ["--decompile-lib (no path)", ["--decompile-lib"], "--decompile-lib"],
      ["--import-lib", ["--import-lib", "x.lib"], "--import-lib"],
      ["--import-lib (no path)", ["--import-lib"], "--import-lib"],
      ["--list-tests", ["--list-tests"], "--list-tests"],
      ["--build", ["--build"], "--build"],
      ["--builtin", ["--builtin"], "--builtin"],
      ["--file-define", ["--file-define", "main.st=FEAT"], "--file-define"],
      ["--global-list", ["--global-list", "main.st=GVL"], "--global-list"],
    ];
    for (const [label, extra, flag] of cases) {
      const r = run(["--compile-libs", manifestPath, ...extra]);
      expect(r.status, label).not.toBe(0);
      expect(r.err, label).toContain("--compile-libs cannot be combined with");
      expect(r.err, label).toContain(flag);
    }
  });

  it("rejects --test before --compile-libs even with no test files", () => {
    const manifest = validGroup("test-before");
    const r = run(["--test", "--compile-libs", manifest]);
    expect(r.status).not.toBe(0);
    expect(r.err).toContain("--compile-libs cannot be combined with --test");
  });

  it("needs a manifest value", () => {
    const r = run(["--compile-libs"]);
    expect(r.status).not.toBe(0);
    expect(r.err).toContain("--compile-libs needs a manifest file");
  });

  it.each(["-o", "--output"])("rejects %s with no value", (flag) => {
    const manifest = validGroup(`missing-output-${flag.replace(/-/g, "")}`);
    const r = run(["--compile-libs", manifest, flag]);
    expect(r.status).toBe(1);
    expect(r.err).toContain(`${flag} needs a value`);
  });

  it("rejects -o followed by another option", () => {
    const manifest = validGroup("missing-output-before-flag");
    const r = run(["--compile-libs", manifest, "-o", "--strict"]);
    expect(r.status).toBe(1);
    expect(r.err).toContain("-o needs a value");
  });

  it("defaults the output directory to cwd when -o is omitted", () => {
    const manifest = validGroup("default-output");
    const r = run(["--compile-libs", manifest], dir);
    expect(r.status, r.err).toBe(0);
    const out = `${r.out}${r.err}`;
    expect(out).toContain(`Output directory: ${dir}`);
    expect(readdirSync(dir).filter((name) => name.endsWith(".stlib"))).toEqual(
      [],
    );
  });

  it("reports a missing manifest", () => {
    const missing = join(dir, "no-such-manifest.json");
    const r = run(["--compile-libs", missing]);
    expect(r.status).toBe(1);
    expect(r.err).toContain("Cannot read library manifest");
    expect(r.err).toContain("no-such-manifest.json");
  });

  it("reports malformed JSON", () => {
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{ not json", "utf-8");
    const r = run(["--compile-libs", bad]);
    expect(r.status).toBe(1);
    const out = `${r.out}${r.err}`;
    expect(out).toMatch(/invalid JSON/i);
    expect(out).toContain("bad.json");
  });

  it("reports schema violations", () => {
    const bad = join(dir, "duplicate.json");
    writeJson(bad, {
      libraries: [
        { name: "LibA", files: ["a.st"] },
        { name: "liba", files: ["b.st"] },
      ],
    });
    const r = run(["--compile-libs", bad]);
    expect(r.status).toBe(1);
    const out = `${r.out}${r.err}`;
    expect(out).toMatch(/duplicate library name/i);
  });

  it("reports a missing source file", () => {
    const manifest = join(dir, "missing-source.json");
    writeJson(manifest, {
      libraries: [{ name: "LibA", files: ["src/missing.st"] }],
    });
    const r = run(["--compile-libs", manifest]);
    expect(r.status).toBe(1);
    const out = `${r.out}${r.err}`;
    expect(out).toContain("Error: Cannot read source file");
    expect(out).toContain("src/missing.st");
    expect(out).toContain("LibA");
  });

  it("reports an unreadable source file", () => {
    const manifestDir = join(dir, "unreadable");
    mkdirSync(join(manifestDir, "blocked.st"), { recursive: true });
    const manifest = join(manifestDir, "group.json");
    writeJson(manifest, {
      libraries: [{ name: "LibA", files: ["blocked.st"] }],
    });
    const r = run(["--compile-libs", manifest]);
    expect(r.status).toBe(1);
    const out = `${r.out}${r.err}`;
    expect(out).toContain("Error: Cannot read source file");
    expect(out).toContain("blocked.st");
    expect(out).toContain("LibA");
  });

  it("resolves relative files from the manifest folder and succeeds", () => {
    const root = join(dir, "valid");
    const manifestDir = join(root, "manifests");
    mkdirSync(join(manifestDir, "src"), { recursive: true });
    mkdirSync(join(manifestDir, "other"), { recursive: true });
    writeFileSync(
      join(manifestDir, "src", "a.st"),
      "FUNCTION FA : INT\nFA := 1;\nEND_FUNCTION\n",
    );
    writeFileSync(
      join(manifestDir, "src", "a_more.st"),
      "FUNCTION FB : INT\nFB := 2;\nEND_FUNCTION\n",
    );
    writeFileSync(
      join(manifestDir, "other", "a.st"),
      "FUNCTION FC : INT\nFC := 3;\nEND_FUNCTION\n",
    );
    const manifest = join(manifestDir, "libs.json");
    writeJson(manifest, {
      libraries: [
        {
          name: "LibA",
          version: "1.2.3",
          namespace: "lib_a",
          stNamespace: "LibA",
          files: ["src/a.st", "src/a_more.st"],
        },
        {
          name: "LibB",
          files: ["other/a.st"],
        },
      ],
    });

    const outDir = join(root, "out");
    const r = run(["--compile-libs", manifest, "-o", outDir], dir);
    expect(r.status, r.err).toBe(0);
    const out = `${r.out}${r.err}`;
    expect(out).toContain(`Output directory: ${outDir}`);
    expect(out).not.toContain("Library compilation failed");
    const written = existsSync(outDir) ? readdirSync(outDir) : [];
    expect(written).toEqual([]);
  });

  it("accepts the allowed options and absolute source paths", () => {
    const manifestDir = join(dir, "allowed");
    mkdirSync(manifestDir, { recursive: true });
    const source = join(manifestDir, "abs.st");
    writeFileSync(source, "FUNCTION FAbs : INT\nFAbs := 1;\nEND_FUNCTION\n");
    const manifest = join(manifestDir, "libs.json");
    writeJson(manifest, {
      libraries: [{ name: "LibA", files: [source] }],
    });
    const libPath = join(manifestDir, "libs");
    mkdirSync(libPath, { recursive: true });

    const r = run(
      [
        "--compile-libs",
        manifest,
        "-o",
        join(manifestDir, "out"),
        "-L",
        libPath,
        "--dialect",
        "iec-3",
        "--strict",
        "-D",
        "FEAT=1",
        "--pragma-define",
        "OTHER",
        "--no-source",
      ],
      dir,
    );
    expect(r.status, r.err).toBe(0);
    const out = `${r.out}${r.err}`;
    expect(out).not.toContain("cannot be combined");
    expect(out).toContain("Output directory:");
  });

  it("--help documents --compile-libs", () => {
    const r = run(["--help"]);
    expect(r.status).toBe(0);
    expect(r.out).toContain("--compile-libs <manifest.json>");
  });

  it("keeps --compile-lib working", () => {
    const libDir = join(dir, "single");
    mkdirSync(libDir, { recursive: true });
    const source = join(libDir, "math.st");
    writeFileSync(
      source,
      "FUNCTION Add : INT\nVAR_INPUT a : INT; b : INT; END_VAR\nAdd := a + b;\nEND_FUNCTION\n",
    );
    const outDir = join(libDir, "out");
    const r = run([
      "--compile-lib",
      source,
      "-o",
      outDir,
      "--lib-name",
      "math-lib",
    ]);
    expect(r.status, r.err).toBe(0);
    expect(r.out).toContain("Library compilation successful!");
    const archive = JSON.parse(
      readFileSync(join(outDir, "math-lib.stlib"), "utf-8"),
    ) as { manifest: { name: string; version: string } };
    expect(archive.manifest.name).toBe("math-lib");
    expect(archive.manifest.version).toBe("1.0.0");
  });
});
