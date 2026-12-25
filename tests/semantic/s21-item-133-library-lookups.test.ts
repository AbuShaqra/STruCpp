// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * S21 item 133: a library's TYPE/ARRAY[*]/TIME-array defaults, duplicate
 * library archives, and the passes that resolved a library base by its bare
 * name (member/method renaming, namespace lowering, ambiguous names, clash
 * renames, test-file ANY inputs) now use the library each archive records.
 */
import { describe, it, expect } from "vitest";
import { compile, parseTestFile, analyzeTestFile } from "../../src/index.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import { renameClashingDeclarations } from "../../src/library/clash-renames.js";
import { dedupeStlibArchives } from "../../src/library/library-base.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
): StlibArchive => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
  });
  expect(r.errors).toEqual([]);
  return r.archive;
};

const ON = { features: ["+library_namespaces"] };

describe("S21 item 133: duplicate library archives", () => {
  it("drops an archive whose library name was already loaded, first kept", () => {
    const a = library("dup", "FUNCTION F_X : INT F_X := 1; END_FUNCTION");
    const b = library("dup", "FUNCTION F_X : INT F_X := 2; END_FUNCTION");
    expect(dedupeStlibArchives([a, b])).toEqual([a]);
  });

  it("emits a library passed twice once", () => {
    const lib = library(
      "dupf",
      `FUNCTION F_ADD : INT
VAR_INPUT a : INT; b : INT; END_VAR
F_ADD := a + b;
END_FUNCTION`,
    );
    const r = compile(
      `PROGRAM Main
VAR r : INT; END_VAR
r := F_ADD(1, 2);
END_PROGRAM`,
      { libraries: [lib, lib] },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.cppCode.match(/IEC_INT F_ADD\(IEC_INT A, IEC_INT B\) \{/g),
    ).toHaveLength(1);
  });
});

describe("S21 item 133: TIME ARRAY defaults", () => {
  it("wraps LTIME leaves through an array alias and nested arrays", () => {
    const lib = library(
      "tarr",
      `VAR_GLOBAL CONSTANT
  KT : LTIME := LTIME#2S;
END_VAR
TYPE LA : ARRAY[0..1] OF TIME; END_TYPE
TYPE LB : LA := [KT, T#1S]; END_TYPE
TYPE LN : ARRAY[0..1] OF ARRAY[0..1] OF TIME := [[LTIME#3S, T#4S], [KT, LTIME#5S]]; END_TYPE
TYPE LNA : LN := [[LTIME#6S, T#7S], [KT, LTIME#8S]]; END_TYPE
`,
    );
    const defaults = new Map(
      lib.manifest.types.map((t) => [t.name.toUpperCase(), t.defaultValue]),
    );
    expect(defaults.get("LB")).toBe("[LTIME_TO_TIME(LTIME#2S), T#1S]");
    expect(defaults.get("LN")).toBe(
      "[[LTIME_TO_TIME(LTIME#3S), T#4S], [LTIME_TO_TIME(LTIME#2S), LTIME_TO_TIME(LTIME#5S)]]",
    );
    expect(defaults.get("LNA")).toBe(
      "[[LTIME_TO_TIME(LTIME#6S), T#7S], [LTIME_TO_TIME(LTIME#2S), LTIME_TO_TIME(LTIME#8S)]]",
    );
  });

  it("follows a TIME array alias and element alias declared by a dependency library", () => {
    const base = library(
      "tbase",
      `TYPE LA : ARRAY[0..1] OF TIME; END_TYPE
TYPE TA : TIME; END_TYPE
TYPE LNA : ARRAY[0..1] OF ARRAY[0..1] OF TIME; END_TYPE`,
    );
    const lib = library(
      "tuse",
      `TYPE LB : LA := [LTIME#1S, T#2S]; END_TYPE
TYPE LB2 : ARRAY[0..1] OF TA := [LTIME#3S, T#4S]; END_TYPE
TYPE LNA2 : LNA := [[LTIME#5S, T#6S], [T#7S, LTIME#8S]]; END_TYPE`,
      [base],
    );
    const defaults = new Map(
      lib.manifest.types.map((t) => [t.name.toUpperCase(), t.defaultValue]),
    );
    expect(defaults.get("LB")).toBe("[LTIME_TO_TIME(LTIME#1S), T#2S]");
    expect(defaults.get("LB2")).toBe("[LTIME_TO_TIME(LTIME#3S), T#4S]");
    expect(defaults.get("LNA2")).toBe(
      "[[LTIME_TO_TIME(LTIME#5S), T#6S], [T#7S, LTIME_TO_TIME(LTIME#8S)]]",
    );
  });
});

describe("S21 item 133: a library ARRAY[*] type", () => {
  const lib = library(
    "vla-lib",
    `TYPE TV : ARRAY[*] OF INT; END_TYPE
FUNCTION F_SUM : INT
VAR_INPUT a : TV; END_VAR
F_SUM := a[LOWER_BOUND(a, 1)];
END_FUNCTION`,
  );

  it("records the variable-length shape and refuses a fixed ARRAY of it", () => {
    expect(lib.manifest.types.find((t) => t.name === "TV")?.arrayShape).toEqual(
      [null],
    );
    const r = compile(
      `PROGRAM Main
VAR a : ARRAY[0..1] OF TV; END_VAR
END_PROGRAM`,
      { libraries: [lib] },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "'a' is an ARRAY of 'TV', a variable-length ARRAY[*]: an element needs fixed bounds",
    ]);
  });

  it("refuses a variable of it and keeps its use as a parameter", () => {
    const storage = compile(
      `PROGRAM Main
VAR v : TV; END_VAR
END_PROGRAM`,
      { libraries: [lib] },
    );
    expect(storage.errors.map((e) => e.message)).toEqual([
      "'v' is a variable-length ARRAY[*] in a VAR of PROGRAM MAIN: it needs fixed bounds there; ARRAY[*] is only a FUNCTION or METHOD VAR_INPUT, VAR_OUTPUT or VAR_IN_OUT, or a FUNCTION_BLOCK VAR_IN_OUT",
    ]);
    const good = compile(
      `PROGRAM Main
VAR a : ARRAY[0..1] OF INT; r : INT; END_VAR
a[0] := 1;
a[1] := 2;
r := F_SUM(a);
END_PROGRAM`,
      { libraries: [lib] },
    );
    expect(good.errors).toEqual([]);
  });
});

describe("S21 item 133: base lookup in member and method renaming", () => {
  const owner = library(
    "lib_n1",
    `TYPE X : INT; END_TYPE
FUNCTION_BLOCK FB_K
VAR X : X; END_VAR
METHOD FB_U : INT
  FB_U := 1;
END_METHOD
END_FUNCTION_BLOCK`,
  );
  const shadow = library(
    "lib_n2",
    `FUNCTION_BLOCK FB_K
VAR other : INT; END_VAR
METHOD OTHER : INT
  OTHER := 2;
END_METHOD
END_FUNCTION_BLOCK`,
  );
  const der = library(
    "lib_n3",
    `FUNCTION_BLOCK FB_D3 EXTENDS FB_K
END_FUNCTION_BLOCK`,
    [owner],
  );
  const libs = [shadow, der, owner];

  it("finds a library METHOD conflict through the recorded base library", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_U EXTENDS FB_D3
METHOD FB_U : INT
  FB_U := 3;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : FB_U; r : INT; END_VAR
r := u.FB_U();
END_PROGRAM`,
      { ...ON, libraries: libs },
    );
    expect(r.errors.map((e) => e.message)).toEqual([
      "METHOD 'FB_U' of 'FB_U' is named like its block, which C++ cannot build, and cannot be renamed: 'FB_K' of library lib_n2 declares it under that name",
    ]);
  });

  it("finds a library member's recorded C++ name and keeps the derived rename", () => {
    const r = compile(
      `FUNCTION_BLOCK FB_U EXTENDS FB_D3
VAR X_ : INT := 7; END_VAR
METHOD SetBase : INT
  X := 5;
  SetBase := 0;
END_METHOD
METHOD GetBase : INT
  GetBase := X;
END_METHOD
METHOD GetOwn : INT
  GetOwn := X_;
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : FB_U; r1, r2, r3 : INT; END_VAR
u();
r1 := u.SetBase();
r2 := u.GetBase();
r3 := u.GetOwn();
END_PROGRAM`,
      { ...ON, libraries: libs },
    );
    expect(r.errors).toEqual([]);
    expect(r.headerCode).toContain("IEC_INT X__;");
    expect(r.cppCode).toContain("X_ = 5;");
    expect(r.cppCode).toContain("GETBASE_result = X_;");
    expect(r.cppCode).toContain("GETOWN_result = X__;");
  });
});

describe("S21 item 133: base lookup in names and clash renames", () => {
  it("warns of no ambiguous member inherited through the recorded base library", () => {
    const owner = library(
      "lib_n1",
      `FUNCTION X : INT
X := 5;
END_FUNCTION
FUNCTION_BLOCK FB_K
VAR_INPUT X : INT; END_VAR
END_FUNCTION_BLOCK`,
    );
    const shadow = library(
      "lib_n2",
      `FUNCTION X : INT
X := 9;
END_FUNCTION
FUNCTION_BLOCK FB_K
VAR other : INT; END_VAR
END_FUNCTION_BLOCK`,
    );
    const der = library(
      "lib_n3",
      "FUNCTION_BLOCK FB_D3 EXTENDS FB_K END_FUNCTION_BLOCK",
      [owner],
    );
    const r = compile(
      `FUNCTION_BLOCK FB_U EXTENDS FB_D3
  X := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : FB_U; END_VAR
END_PROGRAM`,
      { ...ON, libraries: [shadow, der, owner] },
    );
    expect(r.errors).toEqual([]);
    expect(
      r.warnings.filter((w) => w.message.includes("'X' is ambiguous")),
    ).toEqual([]);
  });

  it("does not lower a member named like another library's namespace", () => {
    const owner = library(
      "lib_n1",
      `TYPE ST : STRUCT f : INT; END_STRUCT END_TYPE
FUNCTION_BLOCK FB_K
VAR_INPUT lib_n2 : ST; END_VAR
END_FUNCTION_BLOCK`,
    );
    const shadow = library(
      "lib_n2",
      `FUNCTION_BLOCK FB_K
VAR other : INT; END_VAR
END_FUNCTION_BLOCK`,
    );
    const der = library(
      "lib_n3",
      "FUNCTION_BLOCK FB_D3 EXTENDS FB_K END_FUNCTION_BLOCK",
      [owner],
    );
    const r = compile(
      `FUNCTION_BLOCK FB_U EXTENDS FB_D3
  lib_n2.f := 1;
END_FUNCTION_BLOCK
PROGRAM Main
VAR u : FB_U; END_VAR
END_PROGRAM`,
      { ...ON, libraries: [shadow, der, owner] },
    );
    expect(r.errors).toEqual([]);
  });

  it("finds an inherited member of a renamed library block in its own base library", () => {
    const S = library(
      "LS",
      "FUNCTION_BLOCK FB_BASE VAR_OUTPUT F : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const SHADOW = library(
      "LH",
      "FUNCTION_BLOCK FB_BASE VAR_OUTPUT G : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const A = library("RA", "FUNCTION F : INT F := 1; END_FUNCTION");
    const B = library(
      "RB",
      `TYPE F : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_D EXTENDS FB_BASE VAR v : F; END_VAR END_FUNCTION_BLOCK`,
      [S],
    );
    const r = renameClashingDeclarations(
      [SHADOW, S, A, B],
      new Map([["RB", new Set(["F"])]]),
    );
    expect(r.errors).toEqual([
      "Library 'RB' has a member named 'F', like the 'F' of library 'RB' that is renamed beside another library's: not supported",
    ]);
  });

  it("keeps a shadow base's member from causing a false clash refusal", () => {
    const S = library(
      "LS2",
      "FUNCTION_BLOCK FB_BASE VAR_OUTPUT H : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const SHADOW = library(
      "LH2",
      "FUNCTION_BLOCK FB_BASE VAR_OUTPUT F : INT; END_VAR END_FUNCTION_BLOCK",
    );
    const A = library("RA", "FUNCTION F : INT F := 1; END_FUNCTION");
    const B = library(
      "RB2",
      `TYPE F : STRUCT a : INT; END_STRUCT; END_TYPE
FUNCTION_BLOCK FB_D EXTENDS FB_BASE VAR v : F; END_VAR END_FUNCTION_BLOCK`,
      [S],
    );
    const r = renameClashingDeclarations(
      [SHADOW, S, A, B],
      new Map([["RB2", new Set(["F"])]]),
    );
    expect(r.errors).toEqual([]);
  });
});

describe("S21 item 133: test-file ANY inputs and inherited fields", () => {
  it("wraps a test argument for an ANY METHOD inherited through a recorded base", () => {
    const owner = library(
      "lib_n1",
      `FUNCTION_BLOCK FB_K
METHOD M : INT
VAR_INPUT a : ANY; END_VAR
  M := 7;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const shadow = library(
      "lib_n2",
      `FUNCTION_BLOCK FB_K
METHOD M : INT
VAR_INPUT b : INT; END_VAR
  M := 9;
END_METHOD
END_FUNCTION_BLOCK`,
    );
    const der = library(
      "lib_n3",
      "FUNCTION_BLOCK FB_D3 EXTENDS FB_K END_FUNCTION_BLOCK",
      [owner],
    );
    const src = compile(
      `FUNCTION_BLOCK FB_U EXTENDS FB_D3
END_FUNCTION_BLOCK
PROGRAM Main
VAR r : INT; END_VAR
END_PROGRAM`,
      { ...ON, libraries: [shadow, der, owner], isTestBuild: true },
    );
    expect(src.errors).toEqual([]);
    const parsed = parseTestFile(
      `TEST 't'
VAR u : FB_U; r, x : INT; END_VAR
u();
x := 3;
r := u.M(x);
ASSERT_EQ(r, 7);
END_TEST`,
      "t.st",
    );
    expect(parsed.errors).toEqual([]);
    const analyzed = analyzeTestFile(
      parsed.testFile!,
      src.symbolTables!,
      src.ast,
      undefined,
      false,
      src.resolvedLibraries,
    );
    expect(analyzed.errors).toEqual([]);
  });

  it("checks subscripts of an inherited library FB field, resolving the recorded base", () => {
    const owner = library(
      "ownf",
      `TYPE ARR : ARRAY[0..1] OF INT; END_TYPE
FUNCTION_BLOCK FB_K
VAR_OUTPUT f : ARR; END_VAR
END_FUNCTION_BLOCK`,
    );
    const shadow = library(
      "shf",
      `FUNCTION_BLOCK FB_K
VAR_INPUT other : INT; END_VAR
END_FUNCTION_BLOCK`,
    );
    const der = library(
      "derf",
      "FUNCTION_BLOCK FB_D3 EXTENDS FB_K END_FUNCTION_BLOCK",
      [owner],
    );
    const bad = compile(
      `PROGRAM Main
VAR d : FB_D3; x : INT; END_VAR
x := d.F[0, 1];
END_PROGRAM`,
      { ...ON, libraries: [shadow, der, owner] },
    );
    expect(bad.errors.map((e) => e.message)).toContain(
      "'d.f' has 1 dimension but is indexed with 2 indices.",
    );
    const good = compile(
      `PROGRAM Main
VAR d : FB_D3; x : INT; END_VAR
x := d.F[0];
END_PROGRAM`,
      { ...ON, libraries: [shadow, der, owner] },
    );
    expect(good.errors).toEqual([]);
  });
});
