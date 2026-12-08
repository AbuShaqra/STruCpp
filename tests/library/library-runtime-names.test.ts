// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library declarations that cannot keep their name in C++: the archive
 * records their C++ name (`cppName`) and emits them as NAME__L, a consumer
 * refers to them by it, and an archive without `cppName` is read as before. A
 * library FUNCTION that overloads the runtime's keeps its name. A call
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
    expect(cpp(m.types)).toEqual({ LT: "LT__L", GT: "GT__L" });
    expect(cpp(m.functions)).toEqual({
      ADD_TIME: "ADD_TIME__L",
      PLAIN: undefined,
    });
    expect(cpp(m.functionBlocks)).toEqual({ SUB: "SUB__L" });
    // Member and parameter types keep the declared name
    expect(m.functionBlocks[0]!.inputs[0]!.type).toBe("LT");
    expect(m.functions.find((f) => f.name === "PLAIN")!.returnType).toBe("LT");
  });

  it("emits them as NAME__L, chunks named by the C++ name", () => {
    const a = library(LIB);
    const names = a.chunks.map((c) => c.name).sort();
    expect(names).toEqual(["ADD_TIME__L", "GT__L", "LT__L", "PLAIN", "SUB__L"]);
    const sub = a.chunks.find((c) => c.name === "SUB__L")!;
    expect(sub.deps).toEqual([{ library: "rn", name: "LT__L" }]);
    expect(sub.header).toMatch(/class SUB__L\b/);
  });

  it("takes a C++ name no declaration of the library has", () => {
    const m = library(
      `TYPE LT : STRUCT a : INT; END_STRUCT; END_TYPE
TYPE LT__L : STRUCT b : INT; END_STRUCT; END_TYPE`,
    ).manifest;
    expect(m.types.map((t) => [t.name, t.cppName])).toEqual([
      ["LT", "LT__L_"],
      ["LT__L", undefined],
    ]);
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
    expect(r.headerCode).toMatch(/\bLT__L S\b/);
    expect(r.headerCode).toMatch(/\bSUB__L F\b/);
    expect(r.cppCode).toContain("ADD_TIME__L(");
    // The standard LT keeps its name
    expect(r.cppCode).toMatch(/\bLT\(/);
  });

  it("gives a user declaration the C++ name of a library declaration another one", () => {
    const r = compile(
      `TYPE LT__L : STRUCT z : INT; END_STRUCT; END_TYPE
VAR_GLOBAL ADD_TIME__L : INT; END_VAR
TYPE SUB : STRUCT w : INT; END_STRUCT; END_TYPE
PROGRAM Main
VAR s : LT; q : LT__L; x : SUB; i : INT; END_VAR
i := s.a + q.z + ADD_TIME__L + x.w;
END_PROGRAM
`,
      { libraries: [...BUNDLED, library(LIB)] },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/\bLT__L S\b/);
    expect(r.headerCode).toMatch(/\bLT__L_ Q\b/);
    expect(r.headerCode).toMatch(/\bSUB_ X\b/);
    expect(r.headerCode).toContain("ADD_TIME__L_");
    expect(r.cppCode).toContain("ADD_TIME__L_");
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
    expect(m.functionBlocks[0]!.name).toBe("SUB__L");
    expect(m.functionBlocks[0]!.inputs[0]!.type).toBe("LT__L");
    expect(m.functions.map((f) => f.name).sort()).toEqual([
      "ADD_TIME__L",
      "PLAIN",
    ]);
    expect(m.functions.find((f) => f.name === "PLAIN")!.returnType).toBe(
      "LT__L",
    );
    // The archive itself is untouched
    expect(archive.manifest.functionBlocks[0]!.name).toBe("SUB");
  });

  it("renames a call of a standard function's name only when it resolves to the library's", () => {
    const lib = library(
      `FUNCTION ADD_TIME : TIME VAR_INPUT a : TIME; END_VAR ADD_TIME := a; END_FUNCTION
FUNCTION SUB_TIME : TIME VAR_INPUT a : TIME; b : TIME; END_VAR SUB_TIME := a; END_FUNCTION`,
      "rl",
    );
    expect(lib.manifest.functions.map((f) => f.cppName)).toEqual([
      undefined,
      "SUB_TIME__L",
    ]);
    const r = compile(
      `PROGRAM Main VAR o : TIME; p : TIME; END_VAR
o := SUB_TIME(T#5s, T#1s); p := ADD_TIME(T#3s);
END_PROGRAM
`,
      { libraries: [...BUNDLED, lib] },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toMatch(/\bADD_TIME\(/);
    expect(r.cppCode).not.toMatch(/\bSUB_TIME\(/);
  });

  it("keeps the name of a FUNCTION that overloads the runtime's, as the C++ of an older compiler", () => {
    const lib = library(
      `FUNCTION LIMIT : INT VAR_INPUT a : INT; END_VAR LIMIT := a + 1000; END_FUNCTION
FUNCTION TRIM : STRING VAR_INPUT s : STRING; END_VAR TRIM := s; END_FUNCTION
FUNCTION ADD_TIME : TIME VAR_INPUT a : TIME; b : TIME; c : TIME; END_VAR ADD_TIME := a; END_FUNCTION
FUNCTION CONCAT_DATE_TOD : DT VAR_INPUT d : DATE; t : TOD; END_VAR CONCAT_DATE_TOD := DT#2000-01-01-00:00:00; END_FUNCTION`,
      "rk",
    );
    expect(lib.manifest.functions.map((f) => [f.name, f.cppName])).toEqual([
      ["LIMIT", undefined],
      ["TRIM", undefined],
      ["ADD_TIME", undefined],
      ["CONCAT_DATE_TOD", "CONCAT_DATE_TOD__L"],
    ]);
    const r = compile(
      `PROGRAM Main VAR o : INT; p : INT; END_VAR
o := LIMIT(0, 50, 10); p := LIMIT(3);
END_PROGRAM
`,
      // oscat-basic declares TRIM too: two libraries may not declare one name
      {
        libraries: [
          ...BUNDLED.filter((a) => a.manifest.name !== "oscat-basic"),
          lib,
        ],
      },
    );
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("P = LIMIT(3);");
  });
});

describe("calls qualified by a library namespace", () => {
  const LIB2 = `FUNCTION ADD : INT
VAR_INPUT a : INT; b : INT; END_VAR
ADD := a + b + 100;
END_FUNCTION
FUNCTION ADD_TIME : TIME
VAR_INPUT a : TIME; b : TIME; END_VAR
ADD_TIME := a + b + T#1ms;
END_FUNCTION
TYPE LT : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FBX
VAR_OUTPUT y : INT; END_VAR
END_FUNCTION_BLOCK
`;
  const run = (body: string, options: Parameters<typeof compile>[1] = {}) =>
    compile(
      `PROGRAM Main VAR q : INT; r : INT; b : BOOL; t : TIME; u : TIME; END_VAR
${body}
END_PROGRAM
`,
      {
        libraries: [...BUNDLED, library(LIB2, "rq", "NSQ")],
        features: ["+library_namespaces"],
        ...options,
      },
    );

  it("call the library's FUNCTION under its C++ name", () => {
    const r = run("u := NSQ.ADD_TIME(T#1s, T#2s);");
    expect(r.errors).toEqual([]);
    expect(r.cppCode).toContain("U = ADD_TIME__L(");
  });

  it("refuse, as before, one that keeps the name of the standard function it overloads", () => {
    expect(run("r := NSQ.ADD(1, 2);").errors.map((e) => e.message)).toEqual([
      "'NSQ.ADD' names the 'ADD' of library rq, but library iec-std-functions also declares 'ADD' and its one is used; a name two libraries declare cannot be qualified",
    ]);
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
