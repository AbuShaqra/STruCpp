// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S20 item 90: a test build gives a library function block's pre-generated
 * C++ (its `.stlib` chunk) the mock hooks the project's own blocks have; a
 * normal build emits the chunk unchanged. A chunk not in the library
 * compiler's layout is left alone and reported as unable to take them.
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import {
  chunkBaseClass,
  libraryChunkTakesMockHooks,
  withLibraryMockHooks,
} from "../../src/backend/library-mock-hooks.js";
import type {
  LibraryChunk,
  StlibArchive,
} from "../../src/library/library-manifest.js";

const LIBS = path.resolve(__dirname, "../../libs");

/** A user library compiled from `source`. */
function library(source: string): StlibArchive {
  const lib = compileStlib([{ source, fileName: "l.st" }], {
    name: "hooks-lib",
    version: "1.0.0",
    namespace: "strucpp",
  });
  expect(lib.errors).toEqual([]);
  return lib.archive;
}

/** The function block chunk `name` of `archive`. */
function chunkOf(archive: StlibArchive, name: string): LibraryChunk {
  const chunk = archive.chunks.find((c) => c.name === name.toUpperCase());
  expect(chunk).toBeDefined();
  return chunk!;
}

const GUARD = "    if (__mocked_) { __mock_state_.call_count++; return; }";

describe("S20 item 90: library FB mock hooks", () => {
  it("adds the members before the class end and the guard first in operator()", () => {
    const lib = library(`FUNCTION_BLOCK LFb
VAR_INPUT i : INT; END_VAR
VAR_OUTPUT o : INT; END_VAR
o := i;
END_FUNCTION_BLOCK
`);
    const chunk = chunkOf(lib, "LFb");
    const hooked = withLibraryMockHooks(chunk);
    const header = hooked.header.split("\n");
    const end = header.lastIndexOf("};");
    expect(header.slice(end - 4, end + 1)).toEqual([
      "public:",
      "    // Test mock infrastructure",
      "    strucpp::MockFlag __mocked_;",
      "    struct { strucpp::MockCount call_count; } __mock_state_;",
      "};",
    ]);
    const cpp = hooked.cpp.split("\n");
    const body = cpp.indexOf("void LFB::operator()() {");
    expect(cpp[body + 1]).toBe(GUARD);
    // Nothing else changes
    expect(hooked.cpp.replace(`${GUARD}\n`, "")).toBe(chunk.cpp);
    expect(libraryChunkTakesMockHooks(chunk)).toBe(true);
  });

  it("guards __body() when the block has VAR_TEMP, as for project blocks", () => {
    const lib = library(`FUNCTION_BLOCK LTemp
VAR_OUTPUT o : INT; END_VAR
VAR_TEMP t : INT; END_VAR
t := 2; o := t;
END_FUNCTION_BLOCK
`);
    const chunk = chunkOf(lib, "LTemp");
    expect(chunk.cpp).toContain("void LTEMP::__body() {");
    const cpp = withLibraryMockHooks(chunk).cpp.split("\n");
    expect(cpp[cpp.indexOf("void LTEMP::__body() {") + 1]).toBe(GUARD);
    expect(cpp.filter((l) => l === GUARD)).toHaveLength(1);
  });

  it("copies the mock state in a self-bound copy constructor and assignment", () => {
    const lib = library(`FUNCTION_BLOCK LSelf
VAR v : INT; p : POINTER TO INT := ADR(v); END_VAR
v := v + 1;
END_FUNCTION_BLOCK
`);
    const chunk = chunkOf(lib, "LSelf");
    expect(chunk.cpp).toContain("LSELF::LSELF(const LSELF& __o)");
    const cpp = withLibraryMockHooks(chunk).cpp;
    expect(cpp).toMatch(
      /LSELF::LSELF\(const LSELF& __o\)\n {4}: .*, __mocked_\(__o\.__mocked_\), __mock_state_\(__o\.__mock_state_\)\n/,
    );
    expect(cpp).toMatch(
      / {4}__mocked_ = __o\.__mocked_;\n {4}__mock_state_ = __o\.__mock_state_;\n {4}return \*this;/,
    );
  });

  it("leaves other chunks, hooked ones and unknown layouts unchanged", () => {
    const lib = library(`TYPE LPoint : STRUCT x : INT; END_STRUCT; END_TYPE
FUNCTION LAdd : INT
VAR_INPUT a : INT; END_VAR
LAdd := a + 1;
END_FUNCTION
FUNCTION_BLOCK LFb
VAR_OUTPUT o : INT; END_VAR
o := 1;
END_FUNCTION_BLOCK
`);
    for (const chunk of lib.chunks.filter((c) => c.kind !== "functionBlock")) {
      expect(withLibraryMockHooks(chunk)).toBe(chunk);
      expect(libraryChunkTakesMockHooks(chunk)).toBe(false);
    }
    const hooked = withLibraryMockHooks(chunkOf(lib, "LFb"));
    expect(withLibraryMockHooks(hooked)).toBe(hooked);
    const foreign: LibraryChunk = {
      ...chunkOf(lib, "LFb"),
      cpp: chunkOf(lib, "LFb").cpp.replace("operator()() {", "operator() () {"),
    };
    expect(withLibraryMockHooks(foreign)).toBe(foreign);
    expect(libraryChunkTakesMockHooks(foreign)).toBe(false);
  });

  it("instruments every function block of the bundled libraries", () => {
    const files = fs.existsSync(LIBS)
      ? fs.readdirSync(LIBS).filter((f) => f.endsWith(".stlib"))
      : [];
    let blocks = 0;
    for (const file of files) {
      const archive = JSON.parse(
        fs.readFileSync(path.join(LIBS, file), "utf-8"),
      ) as StlibArchive;
      for (const chunk of archive.chunks) {
        if (chunk.kind !== "functionBlock") continue;
        blocks++;
        expect([file, chunk.name, libraryChunkTakesMockHooks(chunk)]).toEqual([
          file,
          chunk.name,
          true,
        ]);
      }
    }
    if (files.length > 0) expect(blocks).toBeGreaterThan(200);
  });

  it.skipIf(!fs.existsSync(path.join(LIBS, "iec-standard-fb.stlib")))(
    "emits the hooks into a test build only",
    () => {
      const iec = loadStlibArchive(
        JSON.parse(
          fs.readFileSync(path.join(LIBS, "iec-standard-fb.stlib"), "utf-8"),
        ),
      );
      const source = `PROGRAM Main
VAR t : TON; c : CTU; END_VAR
t(IN := TRUE, PT := T#1S);
c(CU := TRUE, PV := 3);
END_PROGRAM
`;
      const normal = compile(source, {
        headerFileName: "generated.hpp",
        libraries: [iec],
      });
      const test = compile(source, {
        headerFileName: "generated.hpp",
        libraries: [iec],
        isTestBuild: true,
      });
      expect(normal.success).toBe(true);
      expect(test.success).toBe(true);
      expect(normal.headerCode).not.toContain("__mocked_");
      expect(normal.cppCode).not.toContain("__mocked_");
      for (const name of ["TON", "CTU", "R_TRIG"]) {
        const cls = test.headerCode.slice(
          test.headerCode.indexOf(`class ${name} {`),
        );
        expect(cls.slice(0, cls.indexOf("\n};"))).toContain(
          "strucpp::MockFlag __mocked_;",
        );
        const body = test.cppCode.slice(
          test.cppCode.indexOf(`void ${name}::operator()() {`),
        );
        expect(body.split("\n")[1]).toBe(GUARD);
      }
    },
  );

  it("gives a block whose base has the members the guard alone", () => {
    const lib =
      library(`FUNCTION_BLOCK LA VAR n : INT; END_VAR n := 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK LB EXTENDS LA VAR m : INT; END_VAR m := 1; END_FUNCTION_BLOCK
`);
    const derived = chunkOf(lib, "LB");
    expect(chunkBaseClass(chunkOf(lib, "LA"))).toBeUndefined();
    expect(chunkBaseClass(derived)).toBe("LA");
    const hooked = withLibraryMockHooks(derived, true);
    expect(hooked.header).toBe(derived.header);
    expect(hooked.cpp).toContain(GUARD);
  });

  it("declares the members in a block whose library base has none", () => {
    const lib = library(
      `FUNCTION_BLOCK LA VAR n : INT; END_VAR n := 1; END_FUNCTION_BLOCK\n`,
    );
    const foreign = {
      ...lib,
      chunks: lib.chunks.map((c) => ({
        ...c,
        cpp: c.cpp.replace(
          "void LA::operator()() {",
          "void LA::operator()()\n{",
        ),
      })),
    };
    const result = compile(
      `FUNCTION_BLOCK B EXTENDS LA VAR m : INT; END_VAR m := 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK C EXTENDS B VAR k : INT; END_VAR k := 1; END_FUNCTION_BLOCK
`,
      { isTestBuild: true, libraries: [foreign] },
    );
    expect(result.errors).toEqual([]);
    expect(result.headerCode.match(/MockFlag __mocked_;/g)).toHaveLength(1);
    expect(result.headerCode).toMatch(/class B[^;]*?[^]*MockFlag[^]*class C\b/);
  });
});
