// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `--compile-libs <manifest.json>`: manifest validation, source resolution,
 * flag conflicts, archive file writing and diagnostic attribution.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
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
  const result = spawnSync("node", [CLI_PATH, ...args], {
    encoding: "utf-8",
    timeout: 30000,
    cwd,
  });
  return {
    status: result.status ?? -1,
    out: result.stdout ?? "",
    err: result.stderr ?? "",
  };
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
      ["--check with -o", ["--check", "-o", "out"], "--check and -o"],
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

  it("checks a group with --check: diagnostics, exit code, no archives", () => {
    const good = validGroup("check-good");
    const cwd = join(dir, "check-good");
    const ok = run(["--check", "--compile-libs", good], cwd);
    expect(ok.status, ok.err).toBe(0);
    expect(ok.out.trim()).toBe("0 error(s), 0 warning(s)");
    expect(readdirSync(cwd).sort()).toEqual(["group.json", "src"]);

    writeFileSync(
      join(cwd, "src", "bad.st"),
      "FUNCTION G : INT\nG := nope;\nEND_FUNCTION\n",
    );
    const bad = join(cwd, "bad.json");
    writeJson(bad, {
      libraries: [
        { name: "LibA", files: ["src/lib.st"] },
        { name: "LibB", files: ["src/bad.st"] },
      ],
    });
    const r = run(["--check", "--json", "--compile-libs", bad], cwd);
    expect(r.status).toBe(1);
    const report = JSON.parse(r.out) as {
      files: string[];
      diagnostics: Array<Record<string, unknown>>;
      summary: { errors: number };
    };
    expect(report.files).toEqual(["src/lib.st", "src/bad.st"]);
    expect(report.summary.errors).toBe(1);
    expect(report.diagnostics[0]).toMatchObject({
      file: "src/bad.st",
      library: "LibB",
      line: 2,
      severity: "error",
    });
    const compiled = run(["--compile-libs", bad], cwd);
    expect(compiled.status).toBe(1);
    expect(compiled.err).toContain(String(report.diagnostics[0]!["message"]));
  });

  it("exits 2 when --check cannot read the group", () => {
    const r = run(["--check", "--compile-libs", join(dir, "absent.json")]);
    expect(r.status).toBe(2);
    expect(r.err).toContain("error: Cannot read library manifest:");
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
    const cwd = join(dir, "default-output-cwd");
    mkdirSync(cwd, { recursive: true });
    const r = run(["--compile-libs", manifest], cwd);
    expect(r.status, r.err).toBe(0);
    const out = `${r.out}${r.err}`;
    expect(out).toContain(`Output directory: ${cwd}`);
    expect(out).toContain(
      `Library archive written to ${join(cwd, "LibA.stlib")}`,
    );
    expect(out).toContain("Library compilation successful!");
    const archive = JSON.parse(
      readFileSync(join(cwd, "LibA.stlib"), "utf-8"),
    ) as { manifest: { name: string } };
    expect(archive.manifest.name).toBe("LibA");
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
    expect(out).toContain(
      `Library archive written to ${join(outDir, "LibA.stlib")}`,
    );
    expect(out).toContain(
      `Library archive written to ${join(outDir, "LibB.stlib")}`,
    );
    expect(out).toContain("Library compilation successful!");
    expect(out).not.toContain("Library compilation failed");
    expect(readdirSync(outDir).sort()).toEqual(["LibA.stlib", "LibB.stlib"]);

    const libA = JSON.parse(
      readFileSync(join(outDir, "LibA.stlib"), "utf-8"),
    ) as {
      manifest: {
        name: string;
        version: string;
        namespace: string;
        stNamespace: string;
        functions: Array<{ name: string }>;
        sourceFiles: string[];
      };
      chunks: Array<{ name: string }>;
      sources?: Array<{ fileName: string }>;
      dependencies: unknown[];
    };
    const libB = JSON.parse(
      readFileSync(join(outDir, "LibB.stlib"), "utf-8"),
    ) as {
      manifest: {
        name: string;
        version: string;
        functions: Array<{ name: string }>;
        sourceFiles: string[];
      };
      chunks: Array<{ name: string }>;
      sources?: Array<{ fileName: string }>;
      dependencies: unknown[];
    };
    expect(libA.manifest).toMatchObject({
      name: "LibA",
      version: "1.2.3",
      namespace: "lib_a",
      stNamespace: "LibA",
      sourceFiles: ["src/a.st", "src/a_more.st"],
    });
    expect(libA.manifest.functions.map((f) => f.name)).toEqual(["FA", "FB"]);
    expect(libA.chunks.map((c) => c.name).sort()).toEqual(["FA", "FB"]);
    expect(libA.sources?.map((s) => s.fileName)).toEqual([
      "src/a.st",
      "src/a_more.st",
    ]);
    expect(libA.dependencies).toEqual([]);
    expect(libB.manifest).toMatchObject({
      name: "LibB",
      version: "1.0.0",
      sourceFiles: ["other/a.st"],
    });
    expect(libB.manifest.functions.map((f) => f.name)).toEqual(["FC"]);
    expect(libB.chunks.map((c) => c.name)).toEqual(["FC"]);
    expect(libB.sources?.map((s) => s.fileName)).toEqual(["other/a.st"]);
    expect(libB.dependencies).toEqual([]);
  });

  it("derives dependency metadata from used -L archives and omits unused ones", () => {
    const root = join(dir, "external-deps");
    const extSrcDir = join(root, "ext-src");
    mkdirSync(extSrcDir, { recursive: true });
    const extSrc = join(extSrcDir, "ext.st");
    writeFileSync(extSrc, "FUNCTION EXT_F : INT\nEXT_F := 5;\nEND_FUNCTION\n");
    const unusedSrc = join(extSrcDir, "unused.st");
    writeFileSync(
      unusedSrc,
      "FUNCTION UNUSED_F : INT\nUNUSED_F := 1;\nEND_FUNCTION\n",
    );
    const libDir = join(root, "external-libs");
    const extBuild = run([
      "--compile-lib",
      extSrc,
      "-o",
      libDir,
      "--lib-name",
      "ExtLib",
      "--lib-version",
      "2.4.0",
      "--lib-namespace",
      "ExtLib",
      "--lib-st-namespace",
      "ExtNS",
    ]);
    expect(extBuild.status, extBuild.err).toBe(0);
    const unusedBuild = run([
      "--compile-lib",
      unusedSrc,
      "-o",
      libDir,
      "--lib-name",
      "UnusedExt",
      "--lib-version",
      "9.9.9",
      "--lib-namespace",
      "UnusedExt",
      "--lib-st-namespace",
      "UnusedNS",
    ]);
    expect(unusedBuild.status, unusedBuild.err).toBe(0);

    const manifestDir = join(root, "group");
    mkdirSync(join(manifestDir, "src"), { recursive: true });
    writeFileSync(
      join(manifestDir, "src", "a.st"),
      "FUNCTION A_F : INT\nA_F := ExtNS.EXT_F();\nEND_FUNCTION\n",
    );
    const manifest = join(manifestDir, "group.json");
    writeJson(manifest, {
      libraries: [{ name: "LibA", files: ["src/a.st"] }],
    });
    const outDir = join(root, "out");
    const r = run(
      [
        "--compile-libs",
        manifest,
        "-o",
        outDir,
        "-L",
        libDir,
        "--feature",
        "+library_namespaces",
      ],
      dir,
    );
    expect(r.status, r.err).toBe(0);
    const archive = JSON.parse(
      readFileSync(join(outDir, "LibA.stlib"), "utf-8"),
    ) as {
      dependencies: Array<{ name: string; version: string }>;
      chunks: Array<{
        name: string;
        deps: Array<{ library: string; name: string }>;
      }>;
    };
    expect(archive.dependencies).toEqual([
      { name: "ExtLib", version: "2.4.0" },
    ]);
    expect(archive.dependencies.some((d) => d.name === "UnusedExt")).toBe(
      false,
    );
    const chunk = archive.chunks.find((c) => c.name === "A_F");
    expect(chunk?.deps).toContainEqual({ library: "ExtLib", name: "EXT_F" });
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
    const archive = JSON.parse(
      readFileSync(join(manifestDir, "out", "LibA.stlib"), "utf-8"),
    ) as {
      sources?: unknown;
      globalConstants?: Record<string, number>;
    };
    expect(archive.sources).toBeUndefined();
    expect(archive.globalConstants).toEqual({ FEAT: 1 });
  });

  it("writes no archives and creates no output directory on compile failure", () => {
    const manifestDir = join(dir, "failed-compile");
    mkdirSync(join(manifestDir, "src"), { recursive: true });
    writeFileSync(
      join(manifestDir, "src", "a.st"),
      `TYPE T_A : INT; END_TYPE
FUNCTION F_A : T_A
VAR_INPUT v : LibB.T_B; END_VAR
F_A := missing_name;
END_FUNCTION
`,
    );
    writeFileSync(
      join(manifestDir, "src", "b.st"),
      `TYPE T_B : INT; END_TYPE
FUNCTION F_B : T_B
VAR_INPUT v : LibA.T_A; END_VAR
F_B := v;
END_FUNCTION
`,
    );
    const manifest = join(manifestDir, "group.json");
    writeJson(manifest, {
      libraries: [
        { name: "LibA", files: ["src/a.st"] },
        { name: "LibB", files: ["src/b.st"] },
      ],
    });

    const outDir = join(manifestDir, "out");
    const r = run([
      "--compile-libs",
      manifest,
      "-o",
      outDir,
      "--feature",
      "+library_namespaces",
      "--no-default-libs",
    ]);
    expect(r.status).toBe(1);
    expect(r.err).toContain("Library compilation failed");
    expect(r.err).toContain(
      "[LibA] src/a.st:4:8: error: Undeclared variable 'missing_name'",
    );
    expect(r.err.match(/: error:/g) ?? []).toHaveLength(1);
    expect(r.err.toLowerCase()).not.toContain("cycle");
    expect(r.err).not.toContain("depends on unknown library");
    expect(existsSync(outDir)).toBe(false);
    expect(
      readdirSync(manifestDir).filter((name) => name.endsWith(".stlib")),
    ).toEqual([]);
  });

  it("writes nothing when a later library in the group fails", () => {
    const manifestDir = join(dir, "later-failure");
    mkdirSync(join(manifestDir, "src"), { recursive: true });
    writeFileSync(
      join(manifestDir, "src", "a.st"),
      "FUNCTION F_A : INT\nF_A := 1;\nEND_FUNCTION\n",
    );
    writeFileSync(
      join(manifestDir, "src", "b.st"),
      "FUNCTION F_B : INT\nF_B := missing_name;\nEND_FUNCTION\n",
    );
    const manifest = join(manifestDir, "group.json");
    writeJson(manifest, {
      libraries: [
        { name: "LibA", files: ["src/a.st"] },
        { name: "LibB", files: ["src/b.st"] },
      ],
    });
    const outDir = join(manifestDir, "out");
    const r = run(["--compile-libs", manifest, "-o", outDir]);
    expect(r.status).toBe(1);
    expect(r.err).toContain(
      "[LibB] src/b.st:2:8: error: Undeclared variable 'missing_name'",
    );
    expect(r.err).not.toContain("Library archive written");
    expect(existsSync(outDir)).toBe(false);
    expect(
      readdirSync(manifestDir).filter((name) => name.endsWith(".stlib")),
    ).toEqual([]);
  });

  it("leaves an existing output directory untouched on compile failure", () => {
    const manifestDir = join(dir, "failed-existing-out");
    mkdirSync(join(manifestDir, "src"), { recursive: true });
    writeFileSync(
      join(manifestDir, "src", "a.st"),
      "FUNCTION F : INT\nF := missing_name;\nEND_FUNCTION\n",
    );
    const manifest = join(manifestDir, "group.json");
    writeJson(manifest, {
      libraries: [{ name: "LibA", files: ["src/a.st"] }],
    });
    const outDir = join(manifestDir, "out");
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "keep.txt"), "untouched", "utf-8");

    const r = run(["--compile-libs", manifest, "-o", outDir]);
    expect(r.status).toBe(1);
    expect(readdirSync(outDir)).toEqual(["keep.txt"]);
    expect(readFileSync(join(outDir, "keep.txt"), "utf-8")).toBe("untouched");
  });

  it("writes archives for a name two libraries export with library attribution", () => {
    const manifestDir = join(dir, "shared-export");
    mkdirSync(join(manifestDir, "src"), { recursive: true });
    writeFileSync(
      join(manifestDir, "src", "a.st"),
      "FUNCTION DUP : INT\nDUP := 1;\nEND_FUNCTION\n",
    );
    writeFileSync(
      join(manifestDir, "src", "b.st"),
      "FUNCTION DUP : INT\nDUP := 2;\nEND_FUNCTION\n",
    );
    const manifest = join(manifestDir, "group.json");
    writeJson(manifest, {
      libraries: [
        { name: "LibA", files: ["src/a.st"] },
        { name: "LibB", files: ["src/b.st"] },
      ],
    });
    const outDir = join(manifestDir, "out");
    const r = run(["--compile-libs", manifest, "-o", outDir]);
    expect(r.status, r.err).toBe(0);
    expect(existsSync(join(outDir, "LibA.stlib"))).toBe(true);
    expect(existsSync(join(outDir, "LibB.stlib"))).toBe(true);
    const a = JSON.parse(readFileSync(join(outDir, "LibA.stlib"), "utf-8"));
    const b = JSON.parse(readFileSync(join(outDir, "LibB.stlib"), "utf-8"));
    expect(a.manifest.functions[0]).toMatchObject({
      name: "DUP",
      cppName: "DUP__LIBA",
    });
    expect(b.manifest.functions[0]).toMatchObject({
      name: "DUP",
      cppName: "DUP__LIBB",
    });
    expect(a.chunks[0].name).toBe("DUP__LIBA");
    expect(b.chunks[0].name).toBe("DUP__LIBB");
  });

  it("refuses a duplicate export within one library with library attribution and writes nothing", () => {
    const manifestDir = join(dir, "duplicate-export");
    mkdirSync(join(manifestDir, "src"), { recursive: true });
    writeFileSync(
      join(manifestDir, "src", "a.st"),
      "FUNCTION DUP : INT\nDUP := 1;\nEND_FUNCTION\n",
    );
    writeFileSync(
      join(manifestDir, "src", "b.st"),
      "FUNCTION DUP : INT\nDUP := 2;\nEND_FUNCTION\n",
    );
    const manifest = join(manifestDir, "group.json");
    writeJson(manifest, {
      libraries: [{ name: "LibA", files: ["src/a.st", "src/b.st"] }],
    });
    const outDir = join(manifestDir, "out");
    const r = run(["--compile-libs", manifest, "-o", outDir]);
    expect(r.status).toBe(1);
    expect(r.err).toContain(
      "[LibA] src/b.st:1:1: error: Library 'LibA' declares 'DUP'",
    );
    expect(r.err).toContain("already exports");
    expect(existsSync(outDir)).toBe(false);
  });

  it("reports warnings with the owning library and still writes archives", () => {
    const manifestDir = join(dir, "warning-attribution");
    mkdirSync(join(manifestDir, "src"), { recursive: true });
    writeFileSync(
      join(manifestDir, "src", "a.st"),
      "FUNCTION F : INT\nVAR CONSTANT K : INT; END_VAR\nF := 1;\nEND_FUNCTION\n",
    );
    const manifest = join(manifestDir, "group.json");
    writeJson(manifest, {
      libraries: [{ name: "LibA", files: ["src/a.st"] }],
    });
    const outDir = join(manifestDir, "out");
    const r = run(["--compile-libs", manifest, "-o", outDir]);
    expect(r.status, r.err).toBe(0);
    expect(r.err).toContain("[LibA] src/a.st:2:14: warning:");
    expect(r.err).toContain("CONSTANT variable 'K' has no initializer");
    expect(existsSync(join(outDir, "LibA.stlib"))).toBe(true);
  });

  it("reports output path write failures with a non-zero exit", () => {
    const manifest = validGroup("write-failure");
    const blocker = join(dir, "write-failure-blocker");
    writeFileSync(blocker, "not a directory", "utf-8");

    const cannotCreate = run([
      "--compile-libs",
      manifest,
      "-o",
      join(blocker, "out"),
    ]);
    expect(cannotCreate.status).toBe(1);
    expect(cannotCreate.err).toContain(
      `Error: Cannot create output directory: ${join(blocker, "out")}`,
    );

    const cannotWrite = run(["--compile-libs", manifest, "-o", blocker]);
    expect(cannotWrite.status).toBe(1);
    expect(cannotWrite.err).toContain(
      `Error: Cannot write library archive: ${join(blocker, "LibA.stlib")}`,
    );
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

  it("keeps single-library --compile-lib diagnostics unprefixed", () => {
    const libDir = join(dir, "single-diagnostics");
    mkdirSync(libDir, { recursive: true });
    const source = join(libDir, "bad.st");
    writeFileSync(
      source,
      "FUNCTION Bad : INT\nBad := missing_name;\nEND_FUNCTION\n",
    );
    const outDir = join(libDir, "out");
    const r = run([
      "--compile-lib",
      source,
      "-o",
      outDir,
      "--lib-name",
      "bad-lib",
    ]);
    expect(r.status).toBe(1);
    expect(r.err).toContain("Library compilation failed");
    expect(r.err).toContain(
      "bad.st:2:8: error: Undeclared variable 'missing_name'",
    );
    expect(r.err).not.toContain("[bad-lib]");
    expect(r.out).not.toContain("Library archive written");
    expect(existsSync(join(outDir, "bad-lib.stlib"))).toBe(false);
  });
});
