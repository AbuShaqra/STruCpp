// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The files the CLI writes, the modes and options it takes, and what it says
 * about libraries and warnings.
 */
import { describe, it, expect, afterAll, vi } from "vitest";
import { spawnSync } from "child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import { dirname, join, resolve } from "path";
import { tmpdir } from "os";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const TMP = mkdtempSync(join(tmpdir(), "strucpp-cli-files-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const PROGRAM = `PROGRAM M
VAR i : INT; END_VAR
i := i + 1;
END_PROGRAM
`;
const BUILD_TIMEOUT = 120000;
vi.setConfig({ testTimeout: BUILD_TIMEOUT });

let counter = 0;
/** A new folder with `files`, and the CLI run in it. */
function project(files: Record<string, string>) {
  const dir = join(TMP, `p${counter++}`);
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return {
    dir,
    read: (name: string) => readFileSync(join(dir, name), "utf-8"),
    has: (name: string) => existsSync(join(dir, name)),
    list: () => readdirSync(dir).sort(),
    run: (...args: string[]) => {
      const r = spawnSync("node", [CLI_PATH, ...args], {
        cwd: dir,
        encoding: "utf-8",
        timeout: BUILD_TIMEOUT,
      });
      return { status: r.status ?? -1, out: r.stdout, err: r.stderr };
    },
  };
}

/** What `get M.i` of a built REPL gives after one `run`. */
function valueAfterRun(dir: string, binary: string): string {
  const r = spawnSync(join(dir, binary), [], {
    encoding: "utf-8",
    input: "run\nget M.i\nquit\n",
    timeout: 20000,
  });
  return r.stdout;
}

describe("the output never overwrites an input", () => {
  it("gives an input of any name an output of its own", () => {
    for (const name of ["prog.txt", "prog", "prog.scl", "prog.ST"]) {
      const p = project({ [name]: PROGRAM });
      const r = p.run(name);
      expect(r.status, r.err).toBe(0);
      expect(p.read(name)).toBe(PROGRAM);
      expect(p.list()).toEqual([name, "prog.cpp", "prog.hpp"].sort());
      expect(p.read("prog.cpp")).toContain('#include "prog.hpp"');
    }
  });

  it("refuses an input as the C++, header, REPL, object or binary file", () => {
    const cases: Array<[string[], string[]]> = [
      [["x.cpp"], ["x.cpp"]],
      [
        ["s.st", "b.st"],
        ["s.st", "b.st", "-o", "s.st"],
      ],
      [
        ["s.st", "b.st"],
        ["s.st", "b.st", "-o", "./b.st"],
      ],
      [
        ["s.st", "o.hpp"],
        ["s.st", "o.hpp", "-o", "o.cpp"],
      ],
      [
        ["s.st", "main.cpp"],
        ["s.st", "main.cpp", "--build"],
      ],
      [
        ["s.st", "isocline.o"],
        ["s.st", "isocline.o", "--build"],
      ],
      [["prog"], ["prog", "--build"]],
    ];
    for (const [names, args] of cases) {
      const p = project(
        Object.fromEntries(names.map((n) => [n, `(* ${n} *)`])),
      );
      const r = p.run(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.err).toContain("would overwrite the input file");
      expect(p.list()).toEqual([...names].sort());
      for (const n of names) expect(p.read(n)).toBe(`(* ${n} *)`);
    }
  });

  it("knows an input by a link to it", () => {
    const p = project({ "s.st": PROGRAM });
    symlinkSync(join(p.dir, "s.st"), join(p.dir, "soft.cpp"));
    linkSync(join(p.dir, "s.st"), join(p.dir, "hard.cpp"));
    for (const out of ["soft.cpp", "hard.cpp"]) {
      expect(p.run("s.st", "-o", out).status, out).toBe(2);
    }
    expect(p.read("s.st")).toBe(PROGRAM);
  });

  it("keeps a dialect file, and the inputs of a library compile", () => {
    const dialect = JSON.stringify({ id: "d", extends: "iec-3" });
    const p = project({ "s.st": PROGRAM, "d.json": dialect });
    expect(
      p.run("s.st", "--dialect-file", "d.json", "-o", "d.json").status,
    ).toBe(2);
    expect(p.read("d.json")).toBe(dialect);

    const source = "FUNCTION F : INT F := 1; END_FUNCTION";
    const manifest = JSON.stringify({
      libraries: [{ name: "a", files: ["a.stlib"] }],
    });
    const l = project({ "a.stlib": source, "m.json": manifest });
    for (const args of [
      ["--compile-lib", "a.stlib", "--lib-name", "a"],
      ["--compile-libs", "m.json"],
      ["--import-lib", "a.stlib", "--lib-name", "a"],
    ]) {
      const r = l.run(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(l.read("a.stlib")).toBe(source);
    }
    // An archive whose source has the archive's own name
    expect(
      l.run("--compile-lib", "a.stlib", "--lib-name", "a", "-o", "o").status,
    ).toBe(0);
    const archive = l.read("o/a.stlib");
    expect(l.run("--decompile-lib", "o/a.stlib", "-o", "o").status).toBe(2);
    expect(l.read("o/a.stlib")).toBe(archive);
  });
});

describe("-o with any extension", () => {
  it("writes the C++ there and the header beside it", () => {
    for (const out of ["out", "out.cc", "out.cxx", "out.CPP"]) {
      const p = project({ "s.st": PROGRAM });
      const r = p.run("s.st", "-o", out);
      expect(r.status, r.err).toBe(0);
      expect(p.list()).toEqual([out, "out.hpp", "s.st"].sort());
      expect(p.read(out)).toContain('#include "out.hpp"');
      expect(p.read("out.hpp")).toContain("class Program_M");
    }
  });

  it("refuses a header's name", () => {
    const p = project({ "s.st": PROGRAM });
    const r = p.run("s.st", "-o", "out.hpp");
    expect(r.status).toBe(2);
    expect(r.err).toContain("-o names the C++ file");
    expect(p.list()).toEqual(["s.st"]);
  });

  it.skipIf(!hasGpp)(
    "builds a binary under the name without the extension",
    () => {
      for (const [out, cpp] of [
        ["app", "app.cpp"],
        ["app.v1", "app.v1"],
      ] as const) {
        const p = project({ "s.st": PROGRAM });
        const r = p.run("s.st", "-o", out, "--build");
        expect(r.status, r.err).toBe(0);
        expect(p.has(cpp)).toBe(true);
        expect(valueAfterRun(p.dir, "app")).toContain("M.i : INT = 1");
      }
    },
  );
});

describe.skipIf(!hasGpp)("--build", () => {
  it("builds a program whose output is main.cpp", () => {
    const p = project({ "main.st": PROGRAM });
    const r = p.run("main.st", "--build");
    expect(r.status, r.err).toBe(0);
    expect(p.read("main.cpp")).toContain("Program_M::run");
    expect(p.has("main_repl.cpp")).toBe(true);
    expect(valueAfterRun(p.dir, "main")).toContain("M.i : INT = 1");
  });
});
