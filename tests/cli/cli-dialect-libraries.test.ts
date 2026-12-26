/**
 * The `libraries` of a dialect profile: loaded by every CLI mode, inherited
 * through `extends`, required of a caller of compile(), and refused when not found.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import {
  analyze,
  compile,
  resolveDialect,
  type DialectProfile,
} from "../../src/index.js";
import {
  compileLibraries,
  compileStlib,
} from "../../src/library/library-compiler.js";
import {
  loadDialectLibraries,
  loadStlibFromFile,
} from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const CLI = resolve(__dirname, "../../dist/node/cli.js");
const TMP = mkdtempSync(join(tmpdir(), "strucpp-dialect-libs-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const LIBRARY = "vendor-x-standard";
const vendor = (result: number): string =>
  `FUNCTION VX_SCALE : INT\nVAR_INPUT i : INT; END_VAR\nVX_SCALE := i * ${result};\nEND_FUNCTION\n`;
const USE =
  "PROGRAM Main\nVAR x : INT; END_VAR\nx := VX_SCALE(2);\nEND_PROGRAM\n";
const USE_IN_LIBRARY =
  "FUNCTION F_USER : INT\nVAR_INPUT i : INT; END_VAR\nF_USER := VX_SCALE(i);\nEND_FUNCTION\n";

const PROFILE: DialectProfile = {
  id: "vendor-x",
  name: "Vendor X",
  extends: "iec-3",
  features: [],
  libraries: [LIBRARY],
  semantics: {},
};

function archive(result = 3, builtin = true): StlibArchive {
  const r = compileStlib([{ source: vendor(result), fileName: "v.st" }], {
    name: LIBRARY,
    version: "1.0.0",
    namespace: "vendor_x_standard",
    builtin,
  });
  expect(r.errors).toEqual([]);
  return r.archive;
}

const errorsOf = (r: { errors: Array<{ message: string }> }): string[] =>
  r.errors.map((e) => e.message);

const file = (name: string, text: string): string => {
  const path = join(TMP, name);
  mkdirSync(resolve(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
};

const run = (...args: string[]): { status: number | null; text: string } => {
  const r = spawnSync("node", [CLI, ...args], { encoding: "utf-8" });
  return { status: r.status, text: r.stdout + r.stderr };
};

describe("libraries of a profile", () => {
  const resolved = (
    dialect: DialectProfile,
    files: Record<string, unknown> = {},
  ): string[] =>
    resolveDialect({ dialect, dialectFiles: Object.keys(files) }, (p) =>
      JSON.stringify(files[p]),
    ).libraries;

  it("are inherited, each once, the parent's first", () => {
    const child: DialectProfile = {
      ...PROFILE,
      id: "child",
      extends: "parent",
      libraries: ["b", "A", "B"],
    };
    const parent = { id: "parent", extends: "iec-3", libraries: ["a", "p"] };
    expect(resolved(child, { "parent.json": parent })).toEqual(["a", "p", "b"]);
  });

  it("are none in iec-3, and the memory functions' without a dialect", () => {
    expect(resolveDialect({ dialect: "iec-3" }).libraries).toEqual([]);
    expect(resolveDialect({}).libraries).toEqual(["twincat3-memory"]);
  });

  it.each([
    ["x", "must be an array of library names"],
    [[1], "must be an array of library names"],
    [[""], "must be an array of library names"],
    [["../x"], "holds names of libraries, not files: '../x'"],
    [["x.stlib"], "holds names of libraries, not files: 'x.stlib'"],
    [[".."], "holds names of libraries, not files: '..'"],
    [["C:x"], "holds names of libraries, not files: 'C:x'"],
    [[" x"], "holds names of libraries, not files: ' x'"],
  ])("refuses %j", (libraries, message) => {
    const files = { "p.json": { id: "p", libraries } };
    expect(() =>
      resolveDialect({ dialectFiles: ["p.json"] }, (p) =>
        JSON.stringify(files[p as "p.json"]),
      ),
    ).toThrow(message);
  });

  it("leaves the built-in iec-3 profile without any", () => {
    expect(() =>
      resolveDialect({ dialect: { ...PROFILE, id: "iec-3" } }),
    ).toThrow("the id 'iec-3' is the built-in profile's");
  });
});

describe("compile() under a profile with libraries", () => {
  it("compiles with them and names those it was not given", () => {
    const libraries = [archive()];
    expect(errorsOf(compile(USE, { dialect: PROFILE, libraries }))).toEqual([]);
    expect(errorsOf(compile(USE, { dialect: PROFILE }))).toEqual([
      `dialect 'vendor-x' loads the library '${LIBRARY}', which this compile was not given: ` +
        "pass nodeDialectIO of strucpp/node as its dialectIO, or add what loadDialectLibraries() returns to its libraries",
    ]);
  });

  it("still analyzes a source without them", () => {
    const r = analyze(
      USE + "PROGRAM P\nVAR s : STRING; END_VAR\ns := 1;\nEND_PROGRAM\n",
      {
        dialect: PROFILE,
      },
    );
    expect(errorsOf(r)[0]).toContain("which this compile was not given");
    expect(errorsOf(r).join()).toContain("STRING");
    expect(r.ast).toBeDefined();
  });

  it("builds a library that uses them, and records the dependency", () => {
    const sources = [{ source: USE_IN_LIBRARY, fileName: "u.st" }];
    const options = {
      name: "User",
      version: "1.0.0",
      namespace: "user",
      dialect: PROFILE,
    };
    const built = compileStlib(sources, {
      ...options,
      dependencies: [archive()],
    });
    expect(errorsOf(built)).toEqual([]);
    expect(built.archive.dependencies.map((d) => d.name)).toEqual([LIBRARY]);
    expect(errorsOf(compileStlib(sources, options)).join()).toContain(
      "which this compile was not given",
    );
  });

  it("builds the library itself, alone and in a group, without it", () => {
    const alone = compileStlib([{ source: vendor(3), fileName: "v.st" }], {
      name: LIBRARY,
      version: "1.0.0",
      namespace: "v",
      dialect: PROFILE,
    });
    expect(errorsOf(alone)).toEqual([]);
    const group = compileLibraries(
      {
        libraries: [
          { name: LIBRARY, version: "1.0.0", namespace: "v", files: ["v.st"] },
          { name: "User", version: "1.0.0", namespace: "u", files: ["u.st"] },
        ],
      },
      [
        { library: LIBRARY, source: vendor(3), fileName: "v.st" },
        { library: "User", source: USE_IN_LIBRARY, fileName: "u.st" },
      ],
      { dialect: PROFILE },
    );
    expect(errorsOf(group)).toEqual([]);
  });

  it("prefers the program's and, with a warning, another library's declaration", () => {
    const own = compile(vendor(5) + USE, {
      dialect: PROFILE,
      libraries: [archive()],
    });
    expect(errorsOf(own)).toEqual([]);
    expect(own.warnings).toEqual([]);
    const other = compileStlib([{ source: vendor(7), fileName: "o.st" }], {
      name: "Other",
      version: "1.0.0",
      namespace: "other",
    }).archive;
    for (const libraries of [
      [archive(), other],
      [other, archive()],
    ]) {
      const r = compile(USE, { dialect: PROFILE, libraries });
      expect(errorsOf(r)).toEqual([]);
      expect(r.warnings.map((w) => w.message)).toEqual([
        `'VX_SCALE' from library 'Other' replaces the one in the bundled library '${LIBRARY}'`,
      ]);
      expect(r.cppCode + r.headerCode).toContain("({I, 7})");
      expect(r.cppCode + r.headerCode).not.toContain("({I, 3})");
    }
  });
});

describe("loadDialectLibraries", () => {
  it("reads those not loaded yet from the folder", () => {
    file(`folder/${LIBRARY}.stlib`, JSON.stringify(archive()));
    file("folder/renamed.stlib", JSON.stringify(archive()));
    const folder = join(TMP, "folder");
    const names = (libraries: string[], loaded: StlibArchive[] = []) =>
      loadDialectLibraries({ id: "vendor-x", libraries }, loaded, [
        join(TMP, "empty"),
        folder,
      ]).map((a) => a.manifest.name);
    expect(names([LIBRARY])).toEqual([LIBRARY]);
    expect(names([LIBRARY], [archive()])).toEqual([]);
    expect(names([LIBRARY.toUpperCase()], [archive()])).toEqual([]);
    expect(names([])).toEqual([]);
    expect(() => names(["absent"])).toThrow(
      "dialect 'vendor-x' loads the library 'absent', which is not found: there is no ",
    );
    expect(() => names(["renamed"])).toThrow(
      `holds the library '${LIBRARY}', not 'renamed'`,
    );
  });
});

describe("the CLI under a profile with libraries", () => {
  let profile: string;
  let main: string;
  let user: string;
  let group: string;
  let test: string;
  let libs: string;
  beforeAll(() => {
    profile = file("vendor-x.json", JSON.stringify(PROFILE));
    main = file("main.st", USE);
    user = file("user.st", USE_IN_LIBRARY);
    group = file(
      "group.json",
      JSON.stringify({
        libraries: [
          {
            name: "User",
            version: "1.0.0",
            namespace: "u",
            files: ["user.st"],
          },
        ],
      }),
    );
    test = file(
      "t.st",
      "TEST 'scale'\nVAR p : Main; END_VAR\np();\nASSERT_EQ(p.x, 6);\nEND_TEST\n",
    );
    file(`libs/${LIBRARY}.stlib`, JSON.stringify(archive()));
    libs = join(TMP, "libs");
  });
  const out = (name: string): string => join(TMP, "out", name);
  const modes = (): Array<[string, string[]]> => [
    [
      "compile",
      [main, "-o", (mkdirSync(out(""), { recursive: true }), out("m.cpp"))],
    ],
    ["check", ["--check", main]],
    ["test", [main, "--test", test]],
    [
      "library",
      ["--compile-lib", user, "--lib-name", "User", "-o", out("lib")],
    ],
    ["group", ["--compile-libs", group, "-o", out("group")]],
  ];

  it("prints them with --print-dialect", () => {
    const r = run("--print-dialect", "--dialect-file", profile);
    expect(JSON.parse(r.text)).toEqual({
      id: "vendor-x",
      features: [],
      libraries: [LIBRARY],
    });
  });

  it("takes one from a -L folder, in every mode", () => {
    for (const [mode, args] of modes()) {
      const r = run(...args, "--dialect-file", profile, "-L", libs);
      expect([mode, r.status, r.status === 0 ? "" : r.text]).toEqual([
        mode,
        0,
        "",
      ]);
    }
    const built = loadStlibFromFile(join(out("lib"), "User.stlib"));
    expect(built.dependencies.map((d) => d.name)).toEqual([LIBRARY]);
  });

  it("builds the library itself in another letter case, an earlier build loaded", () => {
    const source = file("v.st", vendor(4));
    const name = LIBRARY.toUpperCase();
    const manifest = file(
      "own.json",
      JSON.stringify({
        libraries: [
          { name, version: "1.0.0", namespace: "v", files: ["v.st"] },
        ],
      }),
    );
    for (const args of [
      ["--compile-lib", source, "--lib-name", name],
      ["--compile-libs", manifest],
    ]) {
      const r = run(
        ...args,
        ...["-o", out("own"), "--dialect-file", profile, "-L", libs],
      );
      expect([r.status, r.status === 0 ? "" : r.text]).toEqual([0, ""]);
    }
  });

  it("finds a default library in a library compile too", () => {
    const own = file(
      "timers.json",
      JSON.stringify({
        ...PROFILE,
        id: "timers",
        libraries: ["iec-standard-fb"],
      }),
    );
    const source = file(
      "ton.st",
      "FUNCTION_BLOCK FB\nVAR t : TON; END_VAR\nt(IN := TRUE, PT := T#1s);\nEND_FUNCTION_BLOCK\n",
    );
    const args = ["--compile-lib", source, "--lib-name", "Timers"];
    const r = run(...args, "-o", out("timers"), "--dialect-file", own);
    expect([r.status, r.status === 0 ? "" : r.text]).toEqual([0, ""]);
  });

  it("ends every mode with one that is not found", () => {
    for (const [mode, args] of modes()) {
      const r = run(...args, "--dialect-file", profile);
      expect([mode, r.status === 0]).toEqual([mode, false]);
      expect(r.text).toContain(
        `dialect 'vendor-x' loads the library '${LIBRARY}', which is not found`,
      );
    }
  });
});
