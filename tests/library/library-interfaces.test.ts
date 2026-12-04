// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Library INTERFACEs: the manifest records them and the interfaces each block
 * IMPLEMENTS, a consumer sees them (type checks, its own blocks implementing
 * them, the library's blocks assigned to them), their class comes from the
 * library's chunk, and an archive without them is read as before.
 */
import { describe, it, expect } from "vitest";
import { compile, compileStlib, parse } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { discoverStlibs } from "../../src/node/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const BUNDLED = discoverStlibs("libs");

const LIB = `INTERFACE I_Base
METHOD Get : INT
END_METHOD
END_INTERFACE
INTERFACE I_T EXTENDS I_Base
METHOD M : INT
VAR_INPUT k : INT; END_VAR
END_METHOD
END_INTERFACE
FUNCTION_BLOCK LT1 IMPLEMENTS I_T
METHOD Get : INT Get := 1; END_METHOD
METHOD M : INT
VAR_INPUT k : INT; END_VAR
M := k;
END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK LT2 EXTENDS LT1
END_FUNCTION_BLOCK
`;

function library(
  source: string,
  name = "li",
  dependencies: StlibArchive[] = [],
): StlibArchive {
  const lib = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: "strucpp",
    dependencies: [...BUNDLED, ...dependencies],
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(JSON.parse(JSON.stringify(lib.archive)));
}

/** `archive` as one compiled before interfaces were exported. */
function older(archive: StlibArchive): StlibArchive {
  const json = JSON.parse(JSON.stringify(archive)) as {
    manifest: {
      interfaces?: unknown;
      functionBlocks: Array<Record<string, unknown>>;
    };
  };
  delete json.manifest.interfaces;
  for (const fb of json.manifest.functionBlocks) delete fb.implements;
  return loadStlibArchive(json);
}

const USE = `FUNCTION_BLOCK UT IMPLEMENTS I_T
METHOD Get : INT Get := 2; END_METHOD
METHOD M : INT
VAR_INPUT k : INT; END_VAR
M := k * 2;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : LT1; b : LT2; u : UT; i : I_T; j : I_Base; o : INT; END_VAR
i := a; o := i.M(1);
i := b; i := u; j := i; o := j.Get();
END_PROGRAM
`;

const errorsOf = (src: string, archive: StlibArchive): string[] =>
  compile(src, { libraries: [...BUNDLED, archive] }).errors.map(
    (e) => `${e.line}: ${e.message}`,
  );

describe("library interfaces", () => {
  it("records the interfaces and what each block implements", () => {
    const m = library(LIB).manifest;
    expect(m.interfaces?.map((i) => [i.name, i.extends])).toEqual([
      ["I_BASE", undefined],
      ["I_T", ["I_BASE"]],
    ]);
    expect(m.interfaces?.[1]?.methods.map((x) => x.name)).toEqual(["M"]);
    expect(m.interfaces?.[1]?.methods[0]?.parameters).toEqual([
      { name: "k", type: "INT", direction: "input" },
    ]);
    expect(m.functionBlocks.map((f) => [f.name, f.implements])).toEqual([
      ["LT1", ["I_T"]],
      ["LT2", undefined],
    ]);
  });

  it("records no interfaces for a library without any", () => {
    const m = library(`FUNCTION F1 : INT F1 := 1; END_FUNCTION`).manifest;
    expect(m.interfaces).toBeUndefined();
  });

  it("does not export a dependency's interfaces again", () => {
    const base = library(LIB);
    const m = library(
      `FUNCTION_BLOCK D1 IMPLEMENTS I_T
METHOD Get : INT Get := 3; END_METHOD
METHOD M : INT
VAR_INPUT k : INT; END_VAR
M := 0;
END_METHOD
END_FUNCTION_BLOCK`,
      "li2",
      [base],
    ).manifest;
    expect(m.interfaces).toBeUndefined();
    expect(m.functionBlocks[0]?.implements).toEqual(["I_T"]);
  });

  it("lets a consumer use them, its blocks implement them and the library's be assigned", () => {
    const archive = library(LIB);
    expect(errorsOf(USE, archive)).toEqual([]);
    const r = compile(USE, { libraries: [...BUNDLED, archive] });
    // The class is the library chunk's, emitted once
    expect(r.headerCode.match(/class I_T\b[^;]*\{/g)).toHaveLength(1);
    expect(r.headerCode).toMatch(/class UT : public I_T/);
  });

  it("refuses a library block its archive does not record implementing the interface", () => {
    const archive = library(
      `${LIB}
FUNCTION_BLOCK LX
END_FUNCTION_BLOCK`,
    );
    expect(
      errorsOf(
        `PROGRAM Main VAR x : LX; i : I_T; END_VAR
i := x;
END_PROGRAM
`,
        archive,
      ),
    ).toEqual(["2: Cannot assign LX to I_T: LX does not implement I_T"]);
  });

  it("emits an interface's chunk when only the interface is named", () => {
    const r = compile(
      `FUNCTION_BLOCK UB IMPLEMENTS I_Base
METHOD Get : INT Get := 2; END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR u : UB; j : I_Base; o : INT; END_VAR
j := u; o := j.Get();
END_PROGRAM
`,
      { libraries: [...BUNDLED, library(LIB)] },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/class I_BASE \{/);
    expect(r.headerCode).not.toMatch(/class LT1\b/);
  });

  it("reads an archive without interfaces as before: they are not declared", () => {
    expect(errorsOf(USE, older(library(LIB)))).toEqual([
      "9: Undefined type 'I_T' in PROGRAM 'Main'",
      "9: Undefined type 'I_Base' in PROGRAM 'Main'",
      "1: Undefined type 'I_T' in IMPLEMENTS clause of FUNCTION_BLOCK 'UT'",
      "10: Cannot assign LT1 to I_T",
      "11: Cannot assign LT2 to I_T",
      "11: Cannot assign UT to I_T",
    ]);
  });

  it("parses qualified IMPLEMENTS and interface EXTENDS names", () => {
    const parsed = parse(`INTERFACE I_U EXTENDS NS.I_A, I_B, N2.I_C
END_INTERFACE
FUNCTION_BLOCK U1 EXTENDS NS.LB IMPLEMENTS NS.I_A, I_B
END_FUNCTION_BLOCK
FUNCTION_BLOCK U2 IMPLEMENTS I_B, NS.I_A
END_FUNCTION_BLOCK
FUNCTION_BLOCK U3 EXTENDS LB IMPLEMENTS I_B
END_FUNCTION_BLOCK
`);
    expect(parsed.errors).toEqual([]);
    const ast = parsed.ast!;
    expect(ast.interfaces[0]?.extends).toEqual(["NS.I_A", "I_B", "N2.I_C"]);
    expect(
      ast.functionBlocks.map((f) => [f.name, f.extends, f.implements]),
    ).toEqual([
      ["U1", "NS.LB", ["NS.I_A", "I_B"]],
      ["U2", undefined, ["I_B", "NS.I_A"]],
      ["U3", "LB", ["I_B"]],
    ]);
  });

  it("refuses a qualified IMPLEMENTS or EXTENDS without the feature library_namespaces", () => {
    const archive = library(LIB);
    const r = compile(
      `INTERFACE I_U EXTENDS li.I_Base
END_INTERFACE
FUNCTION_BLOCK U1 IMPLEMENTS li.I_Base
METHOD Get : INT Get := 2; END_METHOD
END_FUNCTION_BLOCK
`,
      { libraries: [...BUNDLED, archive] },
    );
    expect(r.errors.map((e) => `${e.line}: ${e.message}`)).toEqual([
      "3: Qualifying 'I_BASE' by the namespace of library li needs the feature library_namespaces",
      "1: Qualifying 'I_BASE' by the namespace of library li needs the feature library_namespaces",
    ]);
  });

  it("takes an interface a library base implements from that base", () => {
    const r = compile(
      `FUNCTION_BLOCK U1 EXTENDS LT1 IMPLEMENTS I_Base
METHOD Get : INT Get := 2; END_METHOD
END_FUNCTION_BLOCK
FUNCTION_BLOCK U2 EXTENDS LT2 IMPLEMENTS I_T
END_FUNCTION_BLOCK
`,
      { libraries: [...BUNDLED, library(LIB)] },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toMatch(/class U1 : public LT1 \{/);
    expect(r.headerCode).toMatch(/class U2 : public LT2 \{/);
  });

  it("counts the methods a library base declares toward IMPLEMENTS, and still names a missing one", () => {
    const lib = library(LIB);
    const ok = compile(
      `FUNCTION_BLOCK UX EXTENDS LT1 IMPLEMENTS I_T
END_FUNCTION_BLOCK
`,
      { libraries: [...BUNDLED, lib] },
    );
    expect(ok.errors).toEqual([]);
    const missing = compile(
      `INTERFACE I_W
METHOD W : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK UX EXTENDS LT1 IMPLEMENTS I_W
END_FUNCTION_BLOCK
`,
      { libraries: [...BUNDLED, lib] },
    );
    expect(missing.errors.map((e) => e.message)).toEqual([
      "FUNCTION_BLOCK 'UX' implements 'I_W' but does not provide method 'W'.",
    ]);
  });

  it("refuses a library interface reached twice through a library's declaration", () => {
    const r = compile(
      `INTERFACE I_V EXTENDS I_Base
METHOD Q : INT
END_METHOD
END_INTERFACE
FUNCTION_BLOCK UV IMPLEMENTS I_T, I_V
METHOD Get : INT Get := 1; END_METHOD
METHOD M : INT
VAR_INPUT k : INT; END_VAR
M := k;
END_METHOD
METHOD Q : INT Q := 2; END_METHOD
END_FUNCTION_BLOCK
`,
      { libraries: [...BUNDLED, library(LIB)] },
    );
    expect(r.errors.map((e) => `${e.line}: ${e.message}`)).toEqual([
      "5: 'UV' reaches interface 'I_BASE' more than once, through a library's declaration: a library interface reached twice is not supported yet",
    ]);
  });
});
