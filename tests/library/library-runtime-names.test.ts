// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library declarations named like a runtime function: the archive records
 * their C++ name (`cppName`) and emits them as NAME_, a consumer refers to
 * them by it, and an archive without `cppName` is read as before. A call
 * qualified by a library namespace calls that library's FUNCTION.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  archivesWithCppNames,
  libraryCppNames,
} from "../../src/backend/pou-naming.js";

const BUNDLED = discoverStlibs("libs");

const LIB = `TYPE LT : STRUCT a : INT := 7; END_STRUCT; END_TYPE
TYPE GT : (RED, GREEN, BLUE); END_TYPE
FUNCTION ADD_TIME : TIME
VAR_INPUT a : TIME; b : TIME; END_VAR
ADD_TIME := a + b + T#1ms;
END_FUNCTION
FUNCTION_BLOCK SUB
VAR_INPUT x : LT; END_VAR
VAR_OUTPUT y : INT; END_VAR
y := x.a;
END_FUNCTION_BLOCK
FUNCTION Plain : LT
Plain.a := 1;
END_FUNCTION
`;

function library(
  source: string,
  name = "rn",
  stNamespace?: string,
): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    ...(stNamespace !== undefined ? { stNamespace } : {}),
    dependencies: BUNDLED,
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

/** `archive` as an archive without the `cppName` fields. */
function withoutCppNames(archive: StlibArchive): StlibArchive {
  const json = JSON.parse(JSON.stringify(archive)) as {
    manifest: Record<string, Array<Record<string, unknown>>>;
  };
  for (const key of ["functions", "functionBlocks", "types", "globals"]) {
    for (const e of json.manifest[key] ?? []) delete e.cppName;
  }
  return loadStlibArchive(json);
}

describe("library declarations named like a runtime function", () => {
  it("records the C++ name of each colliding declaration only", () => {
    const m = library(LIB).manifest;
    const cpp = (list: Array<{ name: string; cppName?: string }>) =>
      Object.fromEntries(list.map((e) => [e.name, e.cppName]));
    expect(cpp(m.types)).toEqual({ LT: "LT_", GT: "GT_" });
    expect(cpp(m.functions)).toEqual({
      ADD_TIME: "ADD_TIME_",
      PLAIN: undefined,
    });
    expect(cpp(m.functionBlocks)).toEqual({ SUB: "SUB_" });
    // Member and parameter types keep the declared name
    expect(m.functionBlocks[0]!.inputs[0]!.type).toBe("LT");
    expect(m.functions.find((f) => f.name === "PLAIN")!.returnType).toBe("LT");
  });

  it("emits them as NAME_, chunks named by the C++ name", () => {
    const a = library(LIB);
    const names = a.chunks.map((c) => c.name).sort();
    expect(names).toEqual(["ADD_TIME_", "GT_", "LT_", "PLAIN", "SUB_"]);
    const sub = a.chunks.find((c) => c.name === "SUB_")!;
    expect(sub.deps).toEqual([{ library: "rn", name: "LT_" }]);
    expect(sub.header).toMatch(/class SUB_\b/);
  });

  it("emits a library without such names as before: no cppName", () => {
    const m = library(
      `FUNCTION F1 : INT F1 := 1; END_FUNCTION
TYPE T1 : STRUCT a : INT; END_STRUCT; END_TYPE`,
    ).manifest;
    expect(JSON.stringify(m)).not.toContain("cppName");
  });

  it("a consumer names them by their C++ names, bare and through the namespace", () => {
    const src = `PROGRAM Main
VAR s : LT; q : NSR.LT; f : SUB; t : TIME; g : NSR.GT := NSR.GT#BLUE; b : BOOL; END_VAR
t := ADD_TIME(T#1s, T#2s);
t := NSR.ADD_TIME(t, T#2s);
f(x := s);
b := LT(1, 2);
END_PROGRAM
`;
    const r = compile(src, {
      libraries: [...BUNDLED, library(LIB, "rn", "NSR")],
      features: ["+library_namespaces"],
    });
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/\bLT_ S\b/);
    expect(r.headerCode).toMatch(/\bSUB_ F\b/);
    expect(r.cppCode).toContain("ADD_TIME_(");
    // The standard LT keeps its name
    expect(r.cppCode).toMatch(/\bLT\(/);
  });

  it("reads an archive without cppName as before", () => {
    const archive = withoutCppNames(library(LIB));
    expect(libraryCppNames([archive]).types.size).toBe(0);
    const [same] = archivesWithCppNames([archive], libraryCppNames([archive]));
    expect(same).toBe(archive);
  });

  it("gives code generation the manifest under the C++ names", () => {
    const archive = library(LIB);
    const [view] = archivesWithCppNames([archive], libraryCppNames([archive]));
    const m = view!.manifest;
    expect(m.functionBlocks[0]!.name).toBe("SUB_");
    expect(m.functionBlocks[0]!.inputs[0]!.type).toBe("LT_");
    expect(m.functions.map((f) => f.name).sort()).toEqual([
      "ADD_TIME_",
      "PLAIN",
    ]);
    expect(m.functions.find((f) => f.name === "PLAIN")!.returnType).toBe("LT_");
    // The archive itself is untouched
    expect(archive.manifest.functionBlocks[0]!.name).toBe("SUB");
  });

  it("renames a call of a standard function's name only when it resolves to the library's", () => {
    const lib = library(
      `FUNCTION LIMIT : INT VAR_INPUT a : INT; END_VAR LIMIT := a + 1000; END_FUNCTION`,
      "rl",
    );
    const r = compile(
      `PROGRAM Main VAR o : INT; p : INT; END_VAR
o := LIMIT(0, 50, 10); p := LIMIT(3);
END_PROGRAM
`,
      { libraries: [...BUNDLED, lib] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toMatch(/\bLIMIT\(/);
    expect(r.cppCode).toMatch(/\bLIMIT_\(/);
  });
});

describe("calls qualified by a library namespace", () => {
  const LIB2 = `FUNCTION ADD : INT
VAR_INPUT a : INT; b : INT; END_VAR
ADD := a + b + 100;
END_FUNCTION
TYPE LT : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FBX
VAR_OUTPUT y : INT; END_VAR
END_FUNCTION_BLOCK
`;
  const run = (body: string, options: Parameters<typeof compile>[1] = {}) =>
    compile(
      `PROGRAM Main VAR q : INT; r : INT; b : BOOL; END_VAR
${body}
END_PROGRAM
`,
      {
        libraries: [...BUNDLED, library(LIB2, "rq", "NSQ")],
        features: ["+library_namespaces"],
        ...options,
      },
    );

  it("call the library's FUNCTION; the bare name keeps the standard one", () => {
    const r = run("q := ADD(1, 2); r := NSQ.ADD(1, 2);");
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toMatch(/\bADD_\(/);
  });

  it("refuse a TYPE or FUNCTION_BLOCK, named like a standard function or not", () => {
    expect(run("b := NSQ.LT(1, 2);").errors.map((e) => e.message)).toEqual([
      "'NSQ.LT' calls 'LT' of library rq, which is not a FUNCTION",
    ]);
    expect(run("q := NSQ.FBX();").errors.map((e) => e.message)).toEqual([
      "'NSQ.FBX' calls 'FBX' of library rq, which is not a FUNCTION",
    ]);
  });

  it("refuse, as before, a standard function's name an older archive declares", () => {
    const old = withoutCppNames(library(LIB2, "rq", "NSQ"));
    const r = compile(
      `PROGRAM Main VAR r : INT; END_VAR
r := NSQ.ADD(1, 2);
END_PROGRAM
`,
      { libraries: [...BUNDLED, old], features: ["+library_namespaces"] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'NSQ.ADD' names the 'ADD' of library rq, but library iec-std-functions also declares 'ADD' and its one is used; a name two libraries declare cannot be qualified",
    ]);
  });
});
