// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * `twincat3-memory`: MEMCPY and its like as a library that the feature
 * memory_builtins loads. It only declares the runtime's functions, so it needs
 * no file and no archive records its use.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  compile,
  compileStlib,
  resolveDialect,
  type CompileOptions,
} from "../../src/index.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import {
  isRuntimeLibrary,
  runtimeLibrary,
} from "../../src/library/runtime-library.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";
import {
  hasGpp,
  createPCH,
  compileAndRunStandalone,
} from "../integration/test-helpers.js";

const NAME = "twincat3-memory";

const build = (
  name: string,
  source: string,
  options: Pick<CompileOptions, "dialect"> = {},
): StlibArchive => {
  const r = compileStlib([{ source, fileName: "l.st" }], {
    name,
    version: "1.0.0",
    namespace: name.toLowerCase().replace(/\W/g, "_"),
    ...options,
  });
  expect(r.errors.map((e) => e.message)).toEqual([]);
  return r.archive;
};
const main = (body: string): string =>
  `PROGRAM Main VAR a : INT := 5; b : INT; u : UDINT; END_VAR ${body} END_PROGRAM`;
const errors = (source: string, options: CompileOptions = {}): string[] =>
  compile(source, options).errors.map((e) => e.message);
const COPY = main("MEMCPY(ADR(b), ADR(a), 2);");

const USER = build(
  "UL",
  `FUNCTION UL_COPY : UDINT
VAR_INPUT p : __XWORD; q : __XWORD; END_VAR
UL_COPY := MEMCPY(p, q, 2);
END_FUNCTION`,
);
const VENDOR = build(
  "Tc2_System",
  "FUNCTION OTHER : INT OTHER := 1; END_FUNCTION",
);
const VENDOR_WITH_ITS_OWN = build(
  "Tc2_System",
  `FUNCTION MEMCPY : UDINT
VAR_INPUT destAddr : __XWORD; srcAddr : __XWORD; n : UDINT; END_VAR
MEMCPY := 77;
END_FUNCTION`,
);

describe("the library twincat3-memory", () => {
  it("is loaded by the feature memory_builtins", () => {
    expect(resolveDialect({}).libraries).toEqual([NAME]);
    expect(resolveDialect({ dialect: "iec-3" }).libraries).toEqual([]);
    expect(
      resolveDialect({ dialect: "iec-3", features: ["memory_builtins"] })
        .libraries,
    ).toEqual([NAME]);
    expect(
      resolveDialect({ features: ["-memory_builtins"] }).libraries,
    ).toEqual([]);
  });

  it("needs no dialectIO, and is refused with its feature off", () => {
    expect(errors(COPY)).toEqual([]);
    expect(errors(COPY, { features: ["-memory_builtins"] })).toEqual([
      "MEMCPY needs the feature memory_builtins",
    ]);
  });

  it("wins over the list of standard functions an older compiler wrote", () => {
    const old = runtimeLibrary(NAME)!;
    old.manifest.name = "iec-std-functions";
    delete old.manifest.standsFor;
    for (const f of old.manifest.functions) delete f.role;
    const libraries = [old];
    const source = `FUNCTION Two : DINT VAR_INPUT x, y : DINT; END_VAR Two := x * 10 + y; END_FUNCTION
${main("a := DINT_TO_INT(Two(b, MEMCPY(ADR(b), ADR(a), 2)));")}`;
    const now = compile(source, { libraries });
    expect(now.errors).toEqual([]);
    expect(now.cppCode).toBe(compile(source).cppCode);
    expect(errors(COPY, { libraries, dialect: "iec-3" }).join()).toContain(
      "memory_builtins",
    );
  });

  it("is replaced by a library's own function without a warning", () => {
    const own = build(
      "VX",
      "FUNCTION MEMCPY : INT VAR_INPUT x : INT; END_VAR MEMCPY := x; END_FUNCTION",
    );
    const r = compile(main("a := MEMCPY(3);"), { libraries: [own] });
    expect([...r.errors, ...r.warnings].map((e) => e.message)).toEqual([]);
  });

  it("names the unknown member of an argument", () => {
    const r = errors(
      `TYPE S : STRUCT x : INT; END_STRUCT END_TYPE
PROGRAM Main VAR st : S; a : INT; END_VAR MEMCPY(st.nope, ADR(a), 2); END_PROGRAM`,
    );
    expect(r).toEqual([expect.stringContaining("no member 'nope'")]);
  });

  it("keeps what else is wrong with an argument it refuses", () => {
    const say = (arg: string): string[] =>
      errors(
        `PROGRAM Main VAR ar : ARRAY[0..3] OF INT; x : __XWORD; a : INT; END_VAR MEMCPY(${arg}, ADR(a), 2); END_PROGRAM`,
      );
    expect(say("ar[0].x").join("\n")).toContain("A bit is selected by");
    expect(say("[1, 2]").join("\n")).toContain("cannot take an array literal");
  });

  it("may be called for its effect alone under --strict", () => {
    expect(errors(COPY, { strict: true })).toEqual([]);
  });

  it("gives each caller a copy", () => {
    const one = runtimeLibrary("TWINCAT3-MEMORY")!;
    one.manifest.functions.length = 0;
    expect(runtimeLibrary(NAME)!.manifest.functions).toHaveLength(4);
    expect(runtimeLibrary("twincat3-standard")).toBeUndefined();
  });

  it("is no dependency of a library that uses it", () => {
    expect(USER.dependencies).toEqual([]);
    expect(USER.chunks.flatMap((c) => c.deps)).toEqual([]);
    // so a program under iec-3 can still use that library
    expect(
      errors(
        "PROGRAM Main VAR u : UDINT; END_VAR u := UL_COPY(0, 0); END_PROGRAM",
        { dialect: "iec-3", libraries: [USER] },
      ),
    ).toEqual([]);
  });

  it("gives way to a library of its name that has code", () => {
    const own = build(
      NAME,
      "FUNCTION MEMCPY : INT VAR_INPUT x : INT; END_VAR MEMCPY := x; END_FUNCTION",
    );
    expect(isRuntimeLibrary(own)).toBe(false);
    expect(errors(main("b := MEMCPY(a);"), { libraries: [own] })).toEqual([]);
  });

  it("answers for Tc2_System, loaded without it or not at all", () => {
    const call = main("Tc2_System.MEMCPY(ADR(b), ADR(a), 2);");
    expect(errors(call, TWINCAT_PROFILE)).toEqual([]);
    expect(errors(call, { ...TWINCAT_PROFILE, libraries: [VENDOR] })).toEqual(
      [],
    );
  });

  it("leaves the name to the program", () => {
    expect(
      errors(`FUNCTION MEMCPY : INT VAR_INPUT x : INT; END_VAR MEMCPY := x; END_FUNCTION
${main("b := MEMCPY(a);")}`),
    ).toEqual([]);
    expect(
      errors("PROGRAM Main VAR memset : INT; END_VAR memset := 1; END_PROGRAM"),
    ).toEqual([]);
  });

  it("still serves as the default of a STRUCT field", () => {
    expect(
      errors(`VAR_GLOBAL g, h : INT; END_VAR
TYPE S : STRUCT n : UDINT := MEMCPY(ADR(g), ADR(h), 2); END_STRUCT END_TYPE
PROGRAM Main VAR s : S; END_VAR END_PROGRAM`),
    ).toEqual([]);
  });

  it("takes a WORD count and a BYTE fill, and warns about a BOOL", () => {
    const warnings = (body: string): string[] => {
      const r = compile(
        `PROGRAM Main VAR a : INT; w : WORD; b : BYTE; f : BOOL; END_VAR ${body} END_PROGRAM`,
      );
      expect(r.errors.map((e) => e.message)).toEqual([]);
      return r.warnings.map((e) => e.message);
    };
    expect(warnings("MEMSET(ADR(a), b, w);")).toEqual([]);
    expect(warnings("MEMSET(ADR(a), 0, f);")).toEqual([
      expect.stringContaining("BOOL"),
    ]);
  });
});

describe.skipIf(!hasGpp)("twincat3-memory, run", () => {
  let tempDir: string;
  let pchPath: string;
  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-memlib-"));
    pchPath = createPCH(tempDir);
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it.each([
    ["alone", [], "5 2"],
    ["beside a library compiled with it", [USER], "5 2"],
    ["beside a Tc2_System without MEMCPY", [VENDOR], "5 2"],
    ["beside a Tc2_System with its own", [VENDOR_WITH_ITS_OWN], "0 77"],
  ])("%s", (name, libraries, expected) => {
    const r = compile(main("u := MEMCPY(ADR(b), ADR(a), 2);"), {
      libraries,
      headerFileName: "generated.hpp",
    });
    expect(r.errors.map((e) => e.message)).toEqual([]);
    const out = compileAndRunStandalone({
      tempDir,
      pchPath,
      headerCode: r.headerCode,
      cppCode: r.cppCode,
      mainCode: `#include "generated.hpp"
#include <iostream>
int main() {
  strucpp::Program_MAIN p; p.run();
  std::cout << p.B.get() << " " << p.U.get();
}`,
      testName: name.replace(/\W/g, "-"),
    });
    expect(out.trim()).toBe(expected);
  });
});
