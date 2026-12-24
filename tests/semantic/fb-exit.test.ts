// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** Feature fb_exit: FB_exit's signature, the warnings, and what a library archive records. */
import * as fs from "fs";
import { describe, expect, it } from "vitest";
import { compile, compileStlib } from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const ON = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.filter((f) => f !== "dynamic_creation_attribute");
const OFF = ON.filter((f) => f !== "fb_exit");

const run = (
  source: string,
  options: Parameters<typeof compile>[1],
): { errors: string[]; warnings: string[] } => {
  const r = compile(source, options);
  const text = (d: { line: number; column: number; message: string }): string =>
    `${d.line}:${d.column} ${d.message}`;
  return { errors: r.errors.map(text), warnings: r.warnings.map(text) };
};
const block = (method: string): string => `FUNCTION_BLOCK FA
METHOD FB_exit${method}
END_METHOD
END_FUNCTION_BLOCK
PROGRAM Main VAR a : FA; END_VAR a(); END_PROGRAM`;

const AT_DELETE =
  "2:8 FB_exit of 'FA' runs only when __DELETE frees an instance: no other instance is torn down";
const NEVER =
  "2:8 FB_exit of 'FA' is never called: an instance is not torn down";

describe("the signature of FB_exit", () => {
  it.each([
    [" : INT", "2:18 FB_exit must return BOOL or nothing"],
    [" : POINTER TO BOOL", "2:18 FB_exit must return BOOL or nothing"],
    [
      " : BOOL\nVAR_INPUT bInCopyCode : INT; END_VAR",
      "3:11 'bInCopyCode' of FB_exit must be a BOOL",
    ],
    [
      "\nVAR_INPUT bInCopyCode : BOOL; x : BOOL; END_VAR",
      "3:31 FB_exit has no input but bInCopyCode, and __DELETE has no value for 'x'",
    ],
    [
      "\nVAR_OUTPUT o : BOOL; END_VAR",
      "3:1 FB_exit cannot declare VAR_OUTPUT: __DELETE passes nothing to it and reads nothing from it",
    ],
    [
      "\nVAR_IN_OUT o : BOOL; END_VAR",
      "3:1 FB_exit cannot declare VAR_IN_OUT: __DELETE passes nothing to it and reads nothing from it",
    ],
  ])("refuses 'FB_exit%s' with the feature only", (method, message) => {
    expect(run(block(method), { features: ON })).toEqual({
      errors: [message],
      warnings: [AT_DELETE],
    });
    for (const options of [{ features: OFF }, {}]) {
      expect(run(block(method), options).errors).toEqual([]);
    }
  });

  it.each([
    "",
    " : BOOL",
    " : BOOL\nVAR_INPUT bInCopyCode : BOOL; END_VAR",
    " : BOOL\nVAR_INPUT BINCOPYCODE : BOOL; END_VAR\nVAR x : INT; END_VAR",
  ])("takes 'FB_exit%s'", (method) => {
    expect(run(block(method), { features: ON })).toEqual({
      errors: [],
      warnings: [AT_DELETE],
    });
  });

  it("warns that it never runs without the feature and under iec-3", () => {
    expect(run(block(""), {}).warnings).toEqual([NEVER]);
    const iec = run(block(" : INT").replace("METHOD", "METHOD PUBLIC"), {
      dialect: "iec-3",
    });
    expect(iec.errors).toEqual([]);
    expect(iec.warnings.join("\n")).toContain(
      "FB_exit of 'FA' is never called: an instance is not torn down",
    );
  });

  it("says nothing of an ACTION of the name", () => {
    const source = `FUNCTION_BLOCK FA VAR n : INT; END_VAR END_FUNCTION_BLOCK
ACTION FA.FB_exit n := 1; END_ACTION
PROGRAM Main VAR a : FA; END_VAR a(); END_PROGRAM`;
    expect(run(source, { features: ON })).toEqual({ errors: [], warnings: [] });
  });
});

describe("__DELETE", () => {
  it("generates the plain call without the feature", () => {
    const source = `${block("").replace(/PROGRAM.*/, "")}PROGRAM Main VAR p : POINTER TO FA; END_VAR p := __NEW(FA); __DELETE(p); END_PROGRAM`;
    const off = compile(source, { features: OFF });
    expect(off.cppCode).toContain("strucpp::iec_delete(P)");
    expect(off.cppCode + off.headerCode).not.toContain("__fb_exit_all");
    const on = compile(source, { features: ON });
    expect(on.cppCode).toContain("strucpp::iec_delete_exit(P)");
    expect(on.headerCode).toContain("virtual void __fb_exit_all();");
  });

  it("warns that only the first object of __NEW(FA, n) runs it", () => {
    const source = `${block("").replace(/PROGRAM.*/, "")}PROGRAM Main VAR p : POINTER TO FA; END_VAR
p := __NEW(FA, 2); __DELETE(p); END_PROGRAM`;
    const arrays = ON.filter((f) => f !== "no_new_user_type_arrays");
    expect(run(source, { features: arrays })).toEqual({
      errors: [],
      warnings: [
        AT_DELETE,
        "6:6 __DELETE of what __NEW(FA, n) creates runs the FB_exit of the first object only: the pointer does not tell how many there are",
      ],
    });
  });
});

describe("libraries", () => {
  const library = (features: string[]): StlibArchive => {
    const r = compileStlib(
      [
        {
          source: `FUNCTION_BLOCK LA METHOD FB_exit END_METHOD END_FUNCTION_BLOCK
FUNCTION_BLOCK LD EXTENDS LA END_FUNCTION_BLOCK
FUNCTION_BLOCK LH VAR m : LA; END_VAR END_FUNCTION_BLOCK
FUNCTION_BLOCK LN VAR p : POINTER TO LA; END_VAR END_FUNCTION_BLOCK
TYPE LS : STRUCT m : ARRAY[0..1] OF LA; END_STRUCT; END_TYPE
TYPE LP : STRUCT m : INT; END_STRUCT; END_TYPE`,
          fileName: "l.st",
        },
      ],
      { name: "L", version: "1.0.0", namespace: "strucpp", features },
    );
    expect(r.errors).toEqual([]);
    return r.archive;
  };
  const marked = (a: StlibArchive): string[] =>
    [...a.manifest.functionBlocks, ...a.manifest.types]
      .filter((e) => e.fbExit === true)
      .map((e) => e.name);
  const program = (type: string): string =>
    `PROGRAM Main VAR p : POINTER TO ${type}; END_VAR\n__DELETE(p); END_PROGRAM`;

  it("record the blocks and STRUCTs with work", () => {
    expect(marked(library(ON))).toEqual(["LA", "LD", "LH", "LS"]);
    expect(marked(library(OFF))).toEqual([]);
  });

  it("warn where an archive does not record it", () => {
    const old = library(OFF);
    const why =
      "leaves out an FB_exit: the library does not record the METHOD FB_exit of 'LA'; rebuild the library with this compiler and the feature fb_exit";
    for (const type of ["LA", "LD", "LH", "LS"]) {
      expect(run(program(type), { features: ON, libraries: [old] })).toEqual({
        errors: [],
        warnings: [`2:10 __DELETE of '${type}' ${why}`],
      });
    }
    for (const type of ["LN", "LP", "INT"]) {
      expect(
        run(program(type), { features: ON, libraries: [old] }).warnings,
      ).toEqual([]);
    }
  });

  it("say nothing where it is recorded, and that it does not run with the feature off", () => {
    const recorded = library(ON);
    const seen = (type: string, features: string[]): string[] =>
      run(program(type), { features, libraries: [recorded] }).warnings;
    for (const type of ["LA", "LH", "LS"]) {
      expect(seen(type, ON)).toEqual([]);
    }
    expect(seen("LA", OFF)).toEqual([
      "2:10 FB_exit of library FUNCTION_BLOCK 'LA' is not run by __DELETE unless the feature fb_exit is on",
    ]);
    expect(seen("LS", OFF)).toEqual([
      "2:10 FB_exit of library STRUCT 'LS' is not run by __DELETE unless the feature fb_exit is on",
    ]);
  });
});
