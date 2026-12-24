// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * The files the CLI writes, the modes and options it takes, and what it says
 * about libraries and warnings.
 */
import { describe, it, expect, afterAll, vi } from "vitest";
import { execFile, spawnSync } from "child_process";
import {
  copyFileSync,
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
import { defineValue } from "../../src/node/define-value.js";
import { hasGpp } from "../integration/test-helpers.js";

const CLI_PATH = resolve(__dirname, "../../dist/node/cli.js");
const WINDOWS = process.platform === "win32";
/** An input that --build would name its binary after. */
const BINARY = WINDOWS ? "prog.exe" : "prog";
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
    run: (...args: string[]) =>
      new Promise<{ status: number; out: string; err: string }>((done) => {
        execFile(
          "node",
          [CLI_PATH, ...args],
          { cwd: dir, encoding: "utf-8", timeout: BUILD_TIMEOUT },
          (error, out, err) => {
            const code = error === null ? 0 : error.code;
            done({ status: typeof code === "number" ? code : -1, out, err });
          },
        );
      }),
  };
}

/** Run `body` for every item, all at the same time. */
async function each<T>(
  items: readonly T[],
  body: (item: T) => Promise<void>,
): Promise<void> {
  await Promise.all(items.map(body));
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
  it("gives an input of any name an output of its own", async () => {
    await each(["prog.txt", "prog", "prog.scl", "prog.ST"], async (name) => {
      const p = project({ [name]: PROGRAM });
      const r = await p.run(name);
      expect(r.status, r.err).toBe(0);
      expect(p.read(name)).toBe(PROGRAM);
      expect(p.list()).toEqual([name, "prog.cpp", "prog.hpp"].sort());
      expect(p.read("prog.cpp")).toContain('#include "prog.hpp"');
    });
  });

  it("refuses an input as the C++, header, REPL, object or binary file", async () => {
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
      [[BINARY], [BINARY, "--build"]],
    ];
    await each(cases, async ([names, args]) => {
      const p = project(
        Object.fromEntries(names.map((n) => [n, `(* ${n} *)`])),
      );
      const r = await p.run(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.err).toContain("would overwrite the input file");
      expect(p.list()).toEqual([...names].sort());
      for (const n of names) expect(p.read(n)).toBe(`(* ${n} *)`);
    });
  });

  it("knows an input by a link to it", async () => {
    const p = project({ "s.st": PROGRAM });
    const links = ["hard.cpp"];
    linkSync(join(p.dir, "s.st"), join(p.dir, "hard.cpp"));
    // Windows lets only some accounts create a symbolic link
    if (!WINDOWS) {
      symlinkSync(join(p.dir, "s.st"), join(p.dir, "soft.cpp"));
      links.push("soft.cpp");
    }
    for (const out of links) {
      expect((await p.run("s.st", "-o", out)).status, out).toBe(2);
    }
    expect(p.read("s.st")).toBe(PROGRAM);
  });

  it("keeps a dialect file, and the inputs of a library compile", async () => {
    const dialect = JSON.stringify({ id: "d", extends: "iec-3" });
    const p = project({ "s.st": PROGRAM, "d.json": dialect });
    expect(
      (await p.run("s.st", "--dialect-file", "d.json", "-o", "d.json")).status,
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
      const r = await l.run(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(l.read("a.stlib")).toBe(source);
    }
    // An archive whose source has the archive's own name
    expect(
      (await l.run("--compile-lib", "a.stlib", "--lib-name", "a", "-o", "o"))
        .status,
    ).toBe(0);
    const archive = l.read("o/a.stlib");
    expect(
      (await l.run("--decompile-lib", "o/a.stlib", "-o", "o")).status,
    ).toBe(2);
    expect(l.read("o/a.stlib")).toBe(archive);
  });
});

describe("-o with any extension", () => {
  it("writes the C++ there and the header beside it", async () => {
    await each(["out", "out.cc", "out.cxx", "out.CPP"], async (out) => {
      const p = project({ "s.st": PROGRAM });
      const r = await p.run("s.st", "-o", out);
      expect(r.status, r.err).toBe(0);
      expect(p.list()).toEqual([out, "out.hpp", "s.st"].sort());
      expect(p.read(out)).toContain('#include "out.hpp"');
      expect(p.read("out.hpp")).toContain("class Program_M");
    });
  });

  it("refuses a header's name", async () => {
    const p = project({ "s.st": PROGRAM });
    const r = await p.run("s.st", "-o", "out.hpp");
    expect(r.status).toBe(2);
    expect(r.err).toContain("-o names the C++ file");
    expect(p.list()).toEqual(["s.st"]);
  });

  it.skipIf(!hasGpp)(
    "builds a binary under the name without the extension",
    async () => {
      for (const [out, cpp] of [
        ["app", "app.cpp"],
        ["app.v1", "app.v1"],
      ] as const) {
        const p = project({ "s.st": PROGRAM });
        const r = await p.run("s.st", "-o", out, "--build");
        expect(r.status, r.err).toBe(0);
        expect(p.has(cpp)).toBe(true);
        expect(valueAfterRun(p.dir, "app")).toContain("M.i : INT = 1");
      }
    },
  );
});

describe.skipIf(!hasGpp)("--build", () => {
  it("builds a program whose output is main.cpp", async () => {
    const p = project({ "main.st": PROGRAM });
    const r = await p.run("main.st", "--build");
    expect(r.status, r.err).toBe(0);
    expect(p.read("main.cpp")).toContain("Program_M::run");
    expect(p.has("main_repl.cpp")).toBe(true);
    expect(valueAfterRun(p.dir, "main")).toContain("M.i : INT = 1");
  });
});

describe("-D NAME=VALUE", () => {
  it("takes the whole value as an integer literal", () => {
    for (const [text, value] of [
      ["12", 12],
      ["+12", 12],
      ["-4", -4],
      ["16#FF", 255],
      ["2#101", 5],
      ["8#17", 15],
      ["1_000", 1000],
      ["UINT#16#1F", 31],
      ["SINT#-5", -5],
      ["9007199254740991", 9007199254740991],
    ] as const) {
      expect(defineValue(text), text).toEqual({ value });
    }
    for (const text of ["12abc", "0x10", "1.5", "1e3", "1__0", "8#9", ""]) {
      expect(defineValue(text), text).toBeUndefined();
    }
    for (const [text, problem] of [
      ["99999999999999999999", "outside the range of LINT and ULINT"],
      ["-9223372036854775809", "outside the range of LINT and ULINT"],
      ["USINT#300", "outside the range of USINT"],
      ["9007199254740993", "cannot hold exactly"],
    ] as const) {
      expect(defineValue(text), text).toEqual({
        problem: expect.stringContaining(problem) as string,
      });
    }
  });

  it("defines a constant, a pragma name only, or is refused", async () => {
    const p = project({ "s.st": PROGRAM });
    const values = ["16#FF", "12abc", "99999999999999999999"];
    const [constant, text, refused, twice] = await Promise.all([
      ...values.map((v, i) => p.run("s.st", "-D", `N=${v}`, "-o", `o${i}.cpp`)),
      p.run("s.st", "-D", "N=4", "-D", "N=abc", "-o", "o3.cpp"),
    ]);
    expect(constant!.status, constant!.err).toBe(0);
    expect(p.read("o0.hpp")).toMatch(/constexpr \w+ N = 255;/);
    expect(text!.status, text!.err).toBe(0);
    expect(p.read("o1.hpp")).not.toMatch(/constexpr \w+ N =/);
    expect(refused!.status).toBe(1);
    expect(refused!.err).toContain(
      "-D N=99999999999999999999: the value is outside the range of LINT and ULINT",
    );
    expect(p.has("o2.cpp")).toBe(false);
    // The last definition of a name counts
    expect(twice!.status, twice!.err).toBe(0);
    expect(p.read("o3.hpp")).not.toMatch(/constexpr \w+ N =/);
  });
});

describe("one -D constant in two spellings", () => {
  it("takes the last value", async () => {
    const p = project({
      "m.st": "PROGRAM M VAR i : DINT; END_VAR i := N; END_PROGRAM",
    });
    const r = await p.run("m.st", "-D", "N=5", "-D", "n=6");
    expect(r.status, r.err).toBe(0);
    expect(readFileSync(join(p.dir, "m.hpp"), "utf-8")).toMatch(/\bN\b.*= 6/);
  });
});

describe("two values of one -D constant", () => {
  const libraries = async () => {
    const p = project({
      "l.st": "FUNCTION L : INT L := N; END_FUNCTION",
      "k.st": "FUNCTION K : INT K := N; END_FUNCTION",
      "both.st": "PROGRAM M VAR i : INT; END_VAR i := L() + K(); END_PROGRAM",
      "one.st": "PROGRAM M VAR i : INT; END_VAR i := L(); END_PROGRAM",
    });
    for (const [file, name, value] of [
      ["l.st", "a", 4],
      ["k.st", "b", 6],
    ] as const) {
      const r = await p.run(
        ...["--compile-lib", file, "--lib-name", name],
        ...["-o", "o", "-D", `N=${value}`],
      );
      expect(r.status, r.err).toBe(0);
    }
    return p;
  };

  it("names both libraries", async () => {
    const p = await libraries();
    const r = await p.run("both.st", "-L", "o");
    expect(r.status, r.err).toBe(0);
    expect(r.err).toContain(
      "Library 'b' was compiled with the constant N = 6, but its code gets the value 4 of library 'a'",
    );
    expect((await p.run("both.st", "-L", "o", "--check")).err).toContain(
      "Library 'b' was compiled with the constant N = 6",
    );
  });

  it("names the program's own value, and only libraries in use", async () => {
    const p = await libraries();
    const r = await p.run("one.st", "-L", "o", "-D", "N=9");
    expect(r.err).toContain(
      "Library 'a' was compiled with the constant N = 4, but its code gets the value 9 given for this build (-D)",
    );
    expect(r.err).not.toContain("Library 'b'");
    expect((await p.run("one.st", "-L", "o")).err).not.toContain(
      "was compiled with",
    );
    expect((await p.run("one.st", "-L", "o", "-D", "N=4")).err).not.toContain(
      "was compiled with",
    );
  });
});

describe("options that act on --build only", () => {
  it("says so where they have no effect", async () => {
    const p = project({ "s.st": PROGRAM });
    const [plain, level, comments] = await Promise.all([
      p.run("s.st", "-o", "a.cpp"),
      p.run("s.st", "-o", "b.cpp", "-O", "2"),
      p.run("s.st", "-o", "c.cpp", "--source-comments"),
    ]);
    expect(plain.err).toBe("");
    expect(level.status).toBe(0);
    expect(level.err).toContain("Note: -O has no effect on the generated C++");
    expect(comments.status).toBe(0);
    expect(comments.err).toContain("Note: --source-comments has no effect");
  });

  // The stand-in for g++ is a shell script
  it.skipIf(!hasGpp || WINDOWS)(
    "gives g++ the -O level, before --cxx-flags",
    async () => {
      const p = project({ "s.st": PROGRAM });
      // A compiler that records how it is called
      const gpp = join(p.dir, "gpp.sh");
      writeFileSync(
        gpp,
        `#!/bin/sh\n[ "$1" = --version ] || echo "$@" >> "${p.dir}/args"\n`,
        { mode: 0o755 },
      );
      const build = ["--build", "--gpp", gpp];
      expect((await p.run("s.st", ...build)).status).toBe(0);
      expect(p.read("args")).not.toContain(" -O");
      const r = await p.run("s.st", ...build, "-O", "2", "--cxx-flags", "-O1");
      expect(r.status, r.err).toBe(0);
      expect(r.err).not.toContain("Note:");
      expect(p.read("args")).toMatch(/ -O2 -O1 /);
    },
  );

  it.skipIf(!hasGpp)("leaves the line map out", async () => {
    const p = project({ "s.st": PROGRAM });
    const gpp = ["--gpp", "true", "--cc", "true"];
    await p.run("s.st", "--build", ...gpp);
    const withMap = p.read("main.cpp");
    await p.run("s.st", "--build", "--no-line-mapping", ...gpp);
    expect(p.read("main.cpp").length).toBeLessThan(withMap.length);
  });
});

describe("two modes in one command", () => {
  it("are a usage error", async () => {
    const cases: string[][] = [
      ["--compile-lib", "s.st", "--lib-name", "a", "--test", "t.st"],
      ["s.st", "--build", "--test", "t.st"],
      ["--decompile-lib", "x.stlib", "--test", "t.st"],
      ["--import-lib", "x.lib", "--lib-name", "a", "--build"],
      ["--compile-lib", "s.st", "--lib-name", "a", "--build"],
      ["--compile-lib", "s.st", "--lib-name", "a", "--import-lib", "x.lib"],
      ["--compile-libs", "m.json", "--test", "t.st"],
      ["s.st", "--check", "--build"],
      ["s.st", "--check", "--list-tests"],
    ];
    await each(cases, async (args) => {
      const p = project({ "s.st": PROGRAM, "t.st": "TEST 'a' END_TEST" });
      const r = await p.run(...args);
      expect(r.status, args.join(" ")).toBe(2);
      expect(r.err).toContain("cannot be combined with");
      expect(p.list()).toEqual(["s.st", "t.st"]);
    });
  });
});

describe("the archive a library compile writes", () => {
  const F = "FUNCTION F : INT F := 1; END_FUNCTION";

  it("has no path for a name", async () => {
    await each(["../b", "a/b", "a\\b", "..", "."], async (name) => {
      const p = project({
        "in/f.st": F,
        "in/m.json": JSON.stringify({ libraries: [{ name, files: ["f.st"] }] }),
      });
      for (const args of [
        ["--compile-lib", "in/f.st", "--lib-name", name, "-o", "in"],
        ["--compile-libs", "in/m.json", "-o", "in"],
        ["--import-lib", "in/f.st", "--lib-name", name, "-o", "in"],
      ]) {
        const r = await p.run(...args);
        expect(r.status, args.join(" ")).toBe(1);
        expect(r.err).toContain(`"${name}" is not a library name`);
      }
      expect(p.list()).toEqual(["in"]);
      expect(readdirSync(join(p.dir, "in")).sort()).toEqual(["f.st", "m.json"]);
    });
    const p = project({ "f.st": F });
    const r = await p.run("--compile-lib", "f.st", "--lib-name", "my-lib..2");
    expect(r.status, r.err).toBe(0);
    expect(p.has("my-lib..2.stlib")).toBe(true);
  });

  it("is reported in one line when it cannot be written", async () => {
    const p = project({ "f.st": F, file: "" });
    const compile = ["--compile-lib", "f.st", "--lib-name", "a", "-o"];
    expect((await p.run(...compile, "lib")).status).toBe(0);
    await each(
      [
        [...compile, "file"],
        [...compile, "file/below"],
        ["--decompile-lib", "lib/a.stlib", "-o", "file"],
      ],
      async (args) => {
        const r = await p.run(...args);
        expect(r.status, args.join(" ")).toBe(1);
        expect(r.err).toMatch(/^Error: Cannot (create|write) /m);
        expect(r.err).not.toContain("    at ");
      },
    );
  });

  it("leaves no folder when the compile fails", async () => {
    const p = project({ "f.st": "FUNCTION F : INT F := x; END_FUNCTION" });
    const r = await p.run(
      ...["--compile-lib", "f.st", "--lib-name", "a", "-o", "out"],
    );
    expect(r.status).toBe(1);
    expect(p.list()).toEqual(["f.st"]);
  });
});

describe("two libraries of one name", () => {
  const twoLibraries = async (second: string) => {
    const p = project({
      "o.st": "FUNCTION F : INT F := 1; END_FUNCTION",
      "p.st": second,
      "s.st": "PROGRAM M VAR i : INT; END_VAR i := F(); END_PROGRAM",
      "t.st": "TEST 'a' ASSERT_EQ(F(), 1); END_TEST",
    });
    await each(["o", "p"], async (name) => {
      const lib = ["--compile-lib", `${name}.st`, "--lib-name", "a"];
      const r = await p.run(...lib, "-o", name, "--no-source");
      expect(r.status, r.err).toBe(0);
    });
    return p;
  };
  const libraries = ["-L", "o", "-L", "p"];

  it("are a warning with both paths when they differ", async () => {
    const p = await twoLibraries("FUNCTION G : INT G := 2; END_FUNCTION");
    const text = `Two different libraries are named 'a': ${join(p.dir, "o/a.stlib")} is loaded, ${join(p.dir, "p/a.stlib")} is not`;
    const [compiled, checked, library] = await Promise.all([
      p.run("s.st", ...libraries),
      p.run("s.st", ...libraries, "--check", "--json"),
      p.run(
        ...["--compile-lib", "s.st", "--lib-name", "b", "-o", "b"],
        ...libraries,
      ),
    ]);
    expect(compiled.status, compiled.err).toBe(0);
    expect(compiled.err).toContain(text);
    const report = JSON.parse(checked.out) as {
      diagnostics: Array<{ severity: string; message: string }>;
    };
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ severity: "warning", message: text }),
    ]);
    expect(library.err).toContain(text);
  });

  it("are one library without a word when they are copies", async () => {
    const p = await twoLibraries("FUNCTION G : INT G := 2; END_FUNCTION");
    copyFileSync(join(p.dir, "o/a.stlib"), join(p.dir, "p/a.stlib"));
    const r = await p.run("s.st", ...libraries);
    expect(r.status, r.err).toBe(0);
    expect(r.err).toBe("");
  });
});

describe("messages", () => {
  const NARROWS = `PROGRAM M
VAR i : INT; d : DINT; END_VAR
i := d;
END_PROGRAM
`;
  const TEST = "TEST 'a'\nVAR i : INT; d : DINT; END_VAR\ni := d;\nEND_TEST\n";

  it("name a source's warning under --test by the path given", async () => {
    const p = project({ "sub/s.st": NARROWS, "sub/t.st": TEST });
    const args = ["sub/s.st", "--test", "sub/t.st", "--list-tests"];
    const [text, json] = await Promise.all([
      p.run(...args),
      p.run(...args, "--json"),
    ]);
    expect(text.status, text.err).toBe(0);
    expect(text.err).toMatch(/^sub\/s\.st:3:\d+: warning: .*\n +3 \| i := d;/m);
    expect(text.err).toMatch(/^sub\/t\.st:3:\d+: warning: /m);
    expect(json.err).toBe("");
    const report = JSON.parse(json.out) as {
      files: unknown[];
      diagnostics: Array<{ file: string; line: number; severity: string }>;
    };
    expect(report.files).toHaveLength(1);
    expect(report.diagnostics.map((d) => [d.file, d.line, d.severity])).toEqual(
      [
        ["sub/s.st", 3, "warning"],
        ["sub/t.st", 3, "warning"],
      ],
    );
  });

  it.skipIf(!hasGpp)(
    "are in the report of a run and of a failure",
    async () => {
      const p = project({
        "s.st": NARROWS,
        "bad.st": NARROWS.replace("END_PROGRAM", "x := 1;\nEND_PROGRAM"),
        "t.st": TEST,
      });
      const [run, failure] = await Promise.all([
        p.run("s.st", "--test", "t.st", "--json"),
        p.run("bad.st", "--test", "t.st", "--json"),
      ]);
      const severities = (out: string) =>
        (
          JSON.parse(out) as { diagnostics: Array<{ severity: string }> }
        ).diagnostics.map((d) => d.severity);
      expect(run.status, run.err).toBe(0);
      expect(severities(run.out)).toEqual(["warning", "warning"]);
      expect(failure.status).toBe(2);
      expect(severities(failure.out)[0]).toBe("error");
    },
  );

  it("name the file of an error in a TASK", async () => {
    const p = project({
      "a.st": PROGRAM,
      "b.st": `CONFIGURATION C
RESOURCE R ON PLC
TASK T(INTERVAL := T#1500us, PRIORITY := 1);
PROGRAM P1 WITH T : M;
END_RESOURCE
END_CONFIGURATION
`,
    });
    const r = await p.run("a.st", "b.st", "-o", "o.cpp");
    expect(r.status).toBe(1);
    expect(r.err).toMatch(/^b\.st:3:\d+: error: TIME literal/m);
  });

  it("give no place for an error without one", async () => {
    const p = project({ "f.st": "FUNCTION F : INT F := 1; END_FUNCTION" });
    const r = await p.run(
      ...["--compile-lib", "f.st", "--lib-name", "a"],
      ...["--lib-st-namespace", "1x"],
    );
    expect(r.err).toMatch(/^error: Invalid stNamespace '1x'/m);
  });

  it("name the compiler that is missing, and a file given to -L", async () => {
    const p = project({ "s.st": PROGRAM, "x.stlib": "{}" });
    const [gpp, cc, file] = await Promise.all([
      p.run("s.st", "-o", "a.cpp", "--build", "--gpp", "nogpp"),
      p.run("s.st", "-o", "b.cpp", "--build", "--gpp", "true", "--cc", "nocc"),
      p.run("s.st", "-o", "c.cpp", "-L", "x.stlib"),
    ]);
    expect(gpp.err).toContain("C++ compiler 'nogpp' not found");
    expect(cc.err).toContain("Error: C compiler 'nocc' not found");
    expect(file.status).toBe(1);
    expect(file.err).toContain(
      "x.stlib: it is a file, give the folder that holds it",
    );
  });
});
