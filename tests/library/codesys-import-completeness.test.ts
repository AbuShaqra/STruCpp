/**
 * The CODESYS import takes over all ST text or says what it leaves out, and
 * reports a damaged file as an error. The containers are built here.
 */

import { describe, it, expect, afterAll } from "vitest";
import { execFileSync, spawnSync } from "child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { deflateRawSync } from "zlib";
import { crc32, inflateRaw } from "../../src/byte-utils.js";
import { importCodesysLibraryFromBytes } from "../../src/library/codesys-import/index.js";
import { compile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";

const ROOT = resolve(__dirname, "../..");
const TMP = mkdtempSync(join(tmpdir(), "strucpp-codesys-complete-"));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u16 = (n: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};

/** One object: declaration, and the body for a POU. */
interface Obj {
  decl?: string;
  body?: string;
}

/** V2.3: length-prefixed records, a body behind the separator 0x12. */
function v23(objects: Obj[]): Buffer {
  const parts: Buffer[] = [Buffer.from("CoDeSys+", "latin1"), Buffer.alloc(16)];
  for (const { decl, body } of objects) {
    if (decl !== undefined) {
      const text = Buffer.from(decl.replace(/\n/g, "\r\n"), "latin1");
      parts.push(Buffer.from([2, 0, 2, 0]), u32(text.length), text);
    }
    if (body !== undefined) {
      const text = Buffer.from(body.replace(/\n/g, "\r\n"), "latin1");
      parts.push(Buffer.from([0x12]), u32(text.length), text);
    }
    parts.push(Buffer.alloc(12));
  }
  return Buffer.concat(parts);
}

const varint = (n: number): Buffer => {
  const out: number[] = [];
  do {
    out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n >>>= 7;
  } while (n > 0);
  return Buffer.from(out);
};

interface ZipOptions {
  /** Sizes and checksum behind the data (general purpose bit 3). */
  streamed?: boolean;
  method?: number;
}

function zip(
  entries: Array<[string, Buffer]>,
  options: ZipOptions = {},
): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  const flags = options.streamed ? 8 : 0;
  const method = options.method ?? 8;
  for (const [name, data] of entries) {
    const packed = method === 0 ? data : deflateRawSync(data);
    const sums = [u32(crc32(data)), u32(packed.length), u32(data.length)];
    const common = [u16(20), u16(flags), u16(method), u32(0)];
    const lengths = [u16(name.length), u16(0)];
    const local = Buffer.concat([
      u32(0x04034b50),
      ...common,
      ...(options.streamed ? [u32(0), u32(0), u32(0)] : sums),
      ...lengths,
      Buffer.from(name),
      packed,
      ...(options.streamed ? [u32(0x08074b50), ...sums] : []),
    ]);
    directory.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(20),
        ...common,
        ...sums,
        ...lengths,
        Buffer.alloc(10),
        u32(offset),
        Buffer.from(name),
      ]),
    );
    parts.push(local);
    offset += local.length;
  }
  const dir = Buffer.concat(directory);
  return Buffer.concat([
    ...parts,
    dir,
    u32(0x06054b50),
    u32(0),
    u16(entries.length),
    u16(entries.length),
    u32(dir.length),
    u32(offset),
    u16(0),
  ]);
}

/** The entries of a V3 archive; line ids start at `firstId`. */
function v3Entries(objects: Obj[], firstId = 21): Array<[string, Buffer]> {
  const strings: string[] = [];
  const indexOf = (line: string): number => {
    const known = strings.indexOf(line);
    return known === -1 ? strings.push(line) - 1 : known;
  };
  indexOf("noise");
  let id = firstId;
  const block = (text: string): Buffer => {
    const lines = text.split("\n");
    return Buffer.concat([
      Buffer.from([0x03]),
      varint(lines.length),
      Buffer.from([0x0f]),
      ...lines.map((line) =>
        Buffer.concat([
          Buffer.from([0x02]),
          u32(id++),
          u32(0),
          Buffer.from([0]),
          varint(indexOf(line)),
        ]),
      ),
    ]);
  };
  const entries = objects.map(({ decl, body }, i): [string, Buffer] => {
    const content = Buffer.concat([
      body === undefined
        ? Buffer.from([0x0f, 0x07])
        : Buffer.concat([Buffer.from([0x0f, 0x06, 0x01, 0x04]), block(body)]),
      ...(decl === undefined ? [] : [Buffer.from([0x05]), block(decl)]),
      Buffer.alloc(3),
    ]);
    const guid = `00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`;
    return [
      `${guid}.object`,
      Buffer.concat([
        Buffer.from("02200928", "hex"),
        Buffer.alloc(12),
        u32(content.length),
        content,
      ]),
    ];
  });
  const table = Buffer.concat([
    Buffer.from([0xfa, 0x53, 0, 4]),
    Buffer.from("GUID"),
    ...strings.map((s, i) =>
      Buffer.concat([
        varint(i),
        varint(Buffer.byteLength(s)),
        Buffer.from(s, "utf-8"),
      ]),
    ),
  ]);
  return [
    ["__shared_data_storage_string_table__.auxiliary", table],
    ...entries,
  ];
}

const v3 = (objects: Obj[], options?: ZipOptions): Buffer =>
  zip(v3Entries(objects), options);

const FORMATS: Array<[string, (objects: Obj[]) => Buffer]> = [
  ["V2.3", v23],
  ["V3", v3],
];

const F1: Obj = {
  decl: "FUNCTION F1 : INT\nVAR_INPUT\n\tx : INT;\nEND_VAR",
  body: "F1 := x + 1;",
};

async function sourceOf(data: Buffer): Promise<string> {
  const r = await importCodesysLibraryFromBytes(data);
  expect(r.errors).toEqual([]);
  expect(r.success).toBe(true);
  return r.sources.map((s) => s.source).join("\n");
}

describe.each(FORMATS)("CODESYS %s import keeps all text", (_name, build) => {
  it("a plain library gives no warning", async () => {
    const r = await importCodesysLibraryFromBytes(build([F1]));
    expect(r).toMatchObject({ success: true, warnings: [], errors: [] });
    expect(r.sources[0]!.source).toContain("F1 := x + 1;");
  });

  it.each([
    [
      "a constant and a variable list in one declaration",
      "VAR_GLOBAL CONSTANT\n\tKA : INT := 5;\nEND_VAR\nVAR_GLOBAL\n\tgv : INT := 3;\nEND_VAR",
      ["KA : INT := 5", "gv : INT := 3"],
    ],
    [
      "both on single lines",
      "VAR_GLOBAL CONSTANT KA : INT := 5; END_VAR\nVAR_GLOBAL gv : INT := 3; END_VAR",
      ["KA : INT := 5", "gv : INT := 3"],
    ],
    [
      "a constant behind a comment",
      "VAR_GLOBAL CONSTANT\n\tKA : INT := 5;\n\t(* second *) KB : INT := 6;\nEND_VAR",
      ["KA : INT := 5", "KB : INT := 6"],
    ],
    [
      "a constant no JS number holds",
      "VAR_GLOBAL CONSTANT\n\tKL : LINT := 9007199254740993;\nEND_VAR",
      ["9007199254740993"],
    ],
    ["a list of names", "VAR_GLOBAL\n\ta, b : INT;\nEND_VAR", ["a, b : INT"]],
    [
      "a located variable",
      "VAR_GLOBAL\n\tq AT %MW4 : INT;\nEND_VAR",
      ["q AT %MW4"],
    ],
    ["lower case", "var_global\n\ta : int;\nend_var", ["a : int"]],
  ])("%s", async (_what, decl, expected) => {
    const r = await importCodesysLibraryFromBytes(build([{ decl }, F1]));
    expect(r.errors).toEqual([]);
    expect(r.globalConstants).toEqual({});
    const list = r.sources.find((s) => s.fileName.endsWith(".gvl.st"));
    for (const text of expected) expect(list?.source).toContain(text);
  });

  it("integer constants with comments of their own become compile-time constants", async () => {
    const decl =
      "(* limits *)\nVAR_GLOBAL CONSTANT\n\t(* the\n\tfirst *)\n\tKA : INT := 5;\n\tKB : INT := -6;\nEND_VAR";
    const r = await importCodesysLibraryFromBytes(build([{ decl }, F1]));
    expect(r.globalConstants).toEqual({ KA: 5, KB: -6 });
    expect(r.sources).toHaveLength(1);
  });

  it("two lists with one constant of different values warn", async () => {
    const list = (n: number): Obj => ({
      decl: `VAR_GLOBAL CONSTANT\n\tKA : INT := ${n};\nEND_VAR`,
    });
    const r = await importCodesysLibraryFromBytes(
      build([list(5), list(9), F1]),
    );
    expect(r.warnings).toEqual([
      "The constant KA is declared with the values 5 and 9; 9 is used.",
    ]);
  });

  it.each([
    [
      "a leading comment",
      "(* FUNCTION old : INT *)\nFUNCTION_BLOCK FB1\nVAR\nEND_VAR",
    ],
    [
      "a leading pragma",
      "{attribute 'hide'}\nFUNCTION_BLOCK FB1\nVAR\nEND_VAR",
    ],
    ["a tab behind the keyword", "FUNCTION_BLOCK\tFB1\nVAR\nEND_VAR"],
    ["keywords in lower case", "function_block FB1\nvar\nend_var"],
    ["the spelling FUNCTIONBLOCK", "FUNCTIONBLOCK FB1\nVAR\nEND_VAR"],
  ])("a block with %s", async (_what, decl) => {
    const r = await importCodesysLibraryFromBytes(
      build([{ decl, body: "RETURN;" }]),
    );
    expect(r).toMatchObject({ success: true, warnings: [] });
    expect(r.sources.map((s) => s.fileName)).toEqual(["FB1.st"]);
    expect(r.sources[0]!.source).toMatch(/RETURN;\s+END_FUNCTION_BLOCK/);
    const compiled = compileStlib(r.sources, {
      name: "l",
      version: "1.0.0",
      namespace: "l",
    });
    expect(compiled.errors).toEqual([]);
  });

  it("blocks with an access specifier keep their names", async () => {
    const block = (head: string): Obj => ({
      decl: `FUNCTION_BLOCK ${head}\nVAR_OUTPUT\n\tq : INT;\nEND_VAR`,
      body: "q := 1;",
    });
    const r = await importCodesysLibraryFromBytes(
      build([block("INTERNAL FA"), block("INTERNAL FB"), block("Public")]),
    );
    expect(r.sources.map((s) => s.fileName)).toEqual([
      "FA.st",
      "FB.st",
      "Public.st",
    ]);
    expect(r.warnings).toEqual([
      "The access specifier of FA, FB is left out: the library makes the name public.",
    ]);
    // PUBLIC is a reserved word of the compiler, not of the import.
    const compiled = compileStlib(r.sources.slice(0, 2), {
      name: "l",
      version: "1.0.0",
      namespace: "l",
    });
    expect(compiled.errors).toEqual([]);
    const refused = compileStlib(r.sources.slice(2), {
      name: "l",
      version: "1.0.0",
      namespace: "l",
    });
    expect(refused.errors).toHaveLength(1);
    expect(refused.errors[0]).toMatchObject({
      file: "Public.st",
      suggestion: expect.stringContaining(
        "`PUBLIC` is a keyword of IEC 61131-3",
      ) as string,
    });
  });

  it("a body without a declaration is named", async () => {
    const r = await importCodesysLibraryFromBytes(
      build([F1, { body: "(* act *)\ncount := count + 1;" }]),
    );
    expect(r.success).toBe(true);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('Not imported: "count := count + 1;"');
  });

  it("a comment with a form feed stays in the body", async () => {
    const source = await sourceOf(
      build([{ ...F1, body: "F1 := x + 1; (* a<\f>b *)" }]),
    );
    expect(source).toContain("F1 := x + 1; (* a<\f>b *)");
    expect(compile(source).errors).toEqual([]);
  });
});

describe("CODESYS V2.3 import: text that cannot be read", () => {
  it("a body with other control characters is an error", async () => {
    const r = await importCodesysLibraryFromBytes(
      v23([{ ...F1, body: "F1 := x + 1; (* a\x01b *)" }]),
    );
    expect(r.success).toBe(false);
    expect(r.errors).toEqual([
      "The body of F1 cannot be read: it holds bytes that are no text.",
    ]);
  });

  it("a declaration with control characters is a warning", async () => {
    const r = await importCodesysLibraryFromBytes(
      v23([F1, { decl: "FUNCTION F2 : INT (* \x01 *)", body: "F2 := 1;" }]),
    );
    expect(r.success).toBe(true);
    expect(r.warnings[0]).toContain("Not imported: FUNCTION F2");
  });

  it("a POU without a body record is a warning, an empty body is none", async () => {
    const decl = "FUNCTION_BLOCK FB1\nVAR\nEND_VAR";
    const without = await importCodesysLibraryFromBytes(v23([{ decl }]));
    expect(without.warnings[0]).toContain("FUNCTION_BLOCK FB1 has no ST body");
    const empty = await importCodesysLibraryFromBytes(
      v23([{ decl, body: "" }]),
    );
    expect(empty).toMatchObject({ success: true, warnings: [] });
  });

  it("a file that ends inside a body or a declaration is an error", async () => {
    const data = v23([F1]);
    const bodyEnd = data.length - 12;
    for (const cut of [bodyEnd - 1, bodyEnd - 13, bodyEnd - 20]) {
      const r = await importCodesysLibraryFromBytes(data.subarray(0, cut));
      expect(r.success, `cut at ${cut}`).toBe(false);
      expect(r.errors[0]).toMatch(/F1 cannot be read/);
    }
  });

  it("plain strings of the container are no declarations", async () => {
    const r = await importCodesysLibraryFromBytes(
      v23([F1, { decl: "Program settings" }, { decl: "Type of the device" }]),
    );
    expect(r.sources).toHaveLength(1);
    expect(r.warnings).toEqual([]);
  });
});

describe("CODESYS V3 import: objects and line ids", () => {
  it.each([
    ["METHOD DoIt : BOOL", "METHOD"],
    ["PROPERTY PUBLIC Value : INT", "PROPERTY"],
    ["INTERFACE ITF1", "INTERFACE"],
  ])("%s is named in a warning", async (decl, kind) => {
    const r = await importCodesysLibraryFromBytes(
      v3([F1, { decl, body: "RETURN;" }]),
    );
    expect(r.success).toBe(true);
    expect(r.sources).toHaveLength(1);
    expect(r.warnings).toContain(
      `Not imported: "${decl}"; the import does not take over a ${kind}.`,
    );
  });

  it("a second object with one name is named in a warning", async () => {
    const r = await importCodesysLibraryFromBytes(v3([F1, F1]));
    expect(r.warnings).toEqual([
      "Not imported: a second object with the name F1 (FUNCTION).",
    ]);
  });

  it.each([21, 126, 250, 400, 65530])(
    "a body whose line ids start at %i is complete",
    async (firstId) => {
      const lines = Array.from({ length: 12 }, (_, i) => `F1 := x + ${i};`);
      const source = await sourceOf(
        zip(v3Entries([{ ...F1, body: lines.join("\n") }], firstId)),
      );
      expect(source).toContain(lines.join("\n"));
    },
  );

  /** An object as records of varints with 8 zero bytes between them. */
  const recordEntries = (
    decl: string[],
    body: string[],
  ): Array<[string, Buffer]> => {
    const lines = ["", ...body, ...decl];
    const at = (line: string): number => lines.indexOf(line);
    const records = [
      [15, 6, 1, 4, 3, body.length, 15, 9, 21],
      ...body.slice(0, -1).map((l) => [at(l), 9, 22]),
      [at(body.at(-1)!), 9, 23, 5],
      [0, at(decl[0]!), 9, 24],
      ...decl.slice(1).map((l) => [at(l), 9, 25]),
    ];
    const content = Buffer.concat(
      records.flatMap((r, i) => [
        ...(i > 0 ? [Buffer.alloc(8)] : []),
        ...r.map(varint),
      ]),
    );
    const table = Buffer.concat([
      Buffer.from([0xfa, 0x53, 0, 1, 0x47]),
      ...lines.flatMap((l, i) => [varint(i), varint(l.length), Buffer.from(l)]),
    ]);
    return [
      ["__shared_data_storage_string_table__.auxiliary", table],
      ["a.object", Buffer.concat([Buffer.alloc(20), content])],
    ];
  };

  it.each([
    [["function_block\tFB1", "VAR_INPUT", "x : INT;", "END_VAR"]],
    [["FUNCTION_BLOCK INTERNAL FB1", "VAR_INPUT", "x : INT;", "END_VAR"]],
    [
      [
        "{attribute 'hide'}",
        "FUNCTION_BLOCK FB1",
        "VAR_INPUT",
        "x : INT;",
        "END_VAR",
      ],
    ],
  ])("reads an object of plain records: %j", async (decl) => {
    const source = await sourceOf(
      zip(recordEntries(decl, ["y := 1;", "z := 2;", "w := 3;"])),
    );
    expect(source).toMatch(
      /FB1\nVAR_INPUT\nx : INT;\nEND_VAR\n\ny := 1;\nz := 2;\nw := 3;/,
    );
  });

  it("names a METHOD of plain records", async () => {
    const r = await importCodesysLibraryFromBytes(
      zip([
        ...v3Entries([]).slice(1),
        ...recordEntries(
          ["METHOD M : INT", "VAR", "END_VAR"],
          ["M := 1;", "M := 2;"],
        ),
      ]),
    );
    expect(r.warnings[0]).toContain('Not imported: "METHOD M : INT"');
  });

  it("a line the string table lacks is an error", async () => {
    const entries = v3Entries([F1]);
    entries[0]![1] = entries[0]![1].subarray(0, -4);
    const r = await importCodesysLibraryFromBytes(zip(entries));
    expect(r.success).toBe(false);
    expect(r.errors[0]).toContain("The text of FUNCTION F1 cannot be read");
  });
});

describe("CODESYS V3 import: archives", () => {
  it.each<[string, ZipOptions]>([
    ["sizes behind the data", { streamed: true }],
    ["stored entries", { method: 0 }],
    [
      "stored entries with sizes behind the data",
      { streamed: true, method: 0 },
    ],
  ])("reads %s", async (_what, options) => {
    expect(await sourceOf(v3([F1], options))).toContain("F1 := x + 1;");
  });

  it("an unknown compression method is an error", async () => {
    const r = await importCodesysLibraryFromBytes(v3([F1], { method: 12 }));
    expect(r.success).toBe(false);
    expect(r.errors[0]).toContain("compression method 12 is not supported");
  });

  it("a file cut anywhere gives an error and no rejection", async () => {
    const data = v3([F1, { decl: "TYPE T : INT; END_TYPE" }]);
    for (let length = 4; length < data.length; length += 7) {
      const r = await importCodesysLibraryFromBytes(data.subarray(0, length));
      expect(r.success, `length ${length}`).toBe(false);
      expect(r.errors[0]).toContain("damaged");
    }
  });

  it("a changed byte never gives other sources", async () => {
    const data = v3([F1]);
    const good = await importCodesysLibraryFromBytes(data);
    for (let i = 4; i < data.length; i++) {
      const bad = Buffer.from(data);
      bad[i] = bad[i]! ^ 0x55;
      const r = await importCodesysLibraryFromBytes(bad);
      if (r.success) expect(r.sources, `byte ${i}`).toEqual(good.sources);
      else expect(r.errors.length).toBeGreaterThan(0);
    }
  });

  it("damaged data does not end the process", () => {
    const file = join(TMP, "cut.library");
    const data = readFileSync(
      join(ROOT, "libs/sources/oscat-basic/oscat_basic_335.library"),
    );
    // Damage inside the first entry; the directory stays whole.
    data.fill(0xff, 200, 400);
    writeFileSync(file, data);
    const run = spawnSync(
      "node",
      ["dist/node/cli.js", "--import-lib", file, "-o", TMP, "--lib-name", "x"],
      { cwd: ROOT, encoding: "utf-8" },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("The library archive is damaged");
    expect(run.stderr).not.toContain("TypeError");
  });

  it("inflateRaw rejects damaged, cut and oversized data", async () => {
    const packed = deflateRawSync(Buffer.alloc(100_000, "abc"));
    expect(await inflateRaw(packed)).toHaveLength(100_000);
    await expect(inflateRaw(packed.subarray(0, 40))).rejects.toThrow();
    await expect(inflateRaw(Buffer.alloc(20, 0xff))).rejects.toThrow();
    await expect(inflateRaw(packed, 1000)).rejects.toThrow("more than 1000");
  });
});

describe("CODESYS import of OSCAT", () => {
  const load = (
    path: string,
  ): ReturnType<typeof importCodesysLibraryFromBytes> =>
    importCodesysLibraryFromBytes(readFileSync(join(ROOT, path)));

  it("V2.3 and V3 give the same blocks with their bodies", async () => {
    const old = await load("tests/fixtures/codesys/oscat_basic_335.lib");
    const v3Lib = await load(
      "libs/sources/oscat-basic/oscat_basic_335.library",
    );
    expect(old.warnings).toEqual([]);
    expect(v3Lib.warnings).toEqual([]);
    const names = (r: typeof old): string[] =>
      r.sources
        .map((s) => s.fileName)
        .filter((n) => !n.endsWith(".gvl.st"))
        .sort();
    expect(names(old)).toEqual(names(v3Lib));

    const plain = (text: string): string => text.replace(/\s+/g, "");
    const other = new Map(v3Lib.sources.map((s) => [s.fileName, s.source]));
    const different = old.sources
      .filter((s) => !s.fileName.endsWith(".gvl.st"))
      .filter((s) => plain(s.source) !== plain(other.get(s.fileName)!))
      .map((s) => s.fileName);
    // The V3 edition brackets array values, converts explicitly in two
    // FUNCTIONs and renames an input of LTIME_TO_UTC.
    expect(different.sort()).toEqual([
      "CONSTANTS_LANGUAGE.st",
      "CONSTANTS_LOCATION.st",
      "CONSTANTS_MATH.st",
      "CONSTANTS_SETUP.st",
      "DRIVER_4C.st",
      "LTIME_TO_UTC.st",
      "RANGE_TO_BYTE.st",
      "RDM2.st",
      "SET_DATE.st",
    ]);
  });

  it("FT_Profile has its body in the bundled library", () => {
    const st =
      "PROGRAM Main\nVAR\n f : FT_Profile; y : REAL;\nEND_VAR\nf(E := TRUE, value_0 := 2.0);\ny := f.Y;\nEND_PROGRAM\n";
    const file = join(TMP, "p.st");
    writeFileSync(file, st);
    execFileSync(
      "node",
      ["dist/node/cli.js", file, "-o", join(TMP, "p.cpp"), "-L", "libs"],
      { cwd: ROOT, stdio: "pipe" },
    );
    const code = readFileSync(join(TMP, "p.cpp"), "utf-8");
    expect(code).toMatch(/FT_PROFILE::operator\(\)\(\)[\s\S]{0,400}T_PLC_MS/);
  });
});

describe("--import-lib", () => {
  const run = (name: string, data: Buffer): ReturnType<typeof spawnSync> => {
    const file = join(TMP, `${name}.lib`);
    writeFileSync(file, data);
    return spawnSync(
      "node",
      [
        "dist/node/cli.js",
        "--import-lib",
        file,
        "-o",
        join(TMP, name),
        "--lib-name",
        name,
      ],
      { cwd: ROOT, encoding: "utf-8" },
    );
  };

  it("prints the warnings of the import and of the library's compile", () => {
    const r = run(
      "warns",
      v3([
        {
          decl: "FUNCTION F1 : INT\nVAR_INPUT\n\tx : DINT;\nEND_VAR",
          body: "F1 := x;",
        },
        { decl: "METHOD M : INT", body: "M := 1;" },
      ]),
    );
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("METHOD M : INT");
    expect(r.stderr).toMatch(/F1\.st:\d+:\d+: warning: .*DINT.*INT/);
  });

  const hasGpp = spawnSync("g++", ["--version"]).status === 0;
  it.skipIf(!hasGpp)(
    "a list kept as a source works as length and bound",
    () => {
      const r = run(
        "mixed",
        v23([
          {
            decl: "VAR_GLOBAL CONSTANT\n\tKA : INT := 5;\n\t(* c *) KB : INT := -6;\nEND_VAR\nVAR_GLOBAL\n\tgv : INT := 3;\nEND_VAR",
          },
          {
            decl: "FUNCTION F2 : INT\nVAR_INPUT\n\tx : INT;\nEND_VAR\nVAR\n\ts : STRING(KA) := 'abcde';\n\ta : ARRAY[0..KA] OF INT;\nEND_VAR",
            body: "a[KA] := 100;\nF2 := x + a[KA] + LEN(s) + KB + gv; (* \f *)",
          },
        ]),
      );
      expect(r.stderr).toBe("");
      const st = join(TMP, "mixed.st");
      writeFileSync(
        st,
        "PROGRAM Main\nVAR r : INT; END_VAR\nr := F2(4);\nEND_PROGRAM\n",
      );
      const cpp = join(TMP, "mixed.cpp");
      execFileSync(
        "node",
        ["dist/node/cli.js", st, "-o", cpp, "-L", join(TMP, "mixed")],
        { cwd: ROOT, stdio: "pipe" },
      );
      const main = join(TMP, "main.cpp");
      writeFileSync(
        main,
        '#include "mixed.hpp"\n#include <iostream>\nint main() { strucpp::Program_MAIN p; p.run(); std::cout << (int)p.R.get(); }\n',
      );
      const bin = join(TMP, "mixed.out");
      execFileSync(
        "g++",
        [
          "-std=c++17",
          `-I${join(ROOT, "src/runtime/include")}`,
          `-I${TMP}`,
          main,
          cpp,
          "-o",
          bin,
        ],
        { stdio: "pipe" },
      );
      expect(existsSync(bin)).toBe(true);
      expect(execFileSync(bin, { encoding: "utf-8" })).toBe("106");
    },
  );
});
