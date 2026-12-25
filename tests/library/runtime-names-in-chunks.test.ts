// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A library's type named like a template of the runtime (`ENUM`, `PTR`,
 * `ITF`) or a C++ keyword: another library's C++ that uses the template or
 * the keyword neither depends on the type nor is renamed with it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { renameClashingDeclarations } from "../../src/library/clash-renames.js";
import {
  isRuntimeWord,
  RUNTIME_IEC_NAMES,
} from "../../src/library/cpp-words.js";
import { compileStlib } from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const library = (
  name: string,
  source: string,
  dependencies: StlibArchive[] = [],
) => {
  const r = compileStlib([{ source, fileName: `${name}.st` }], {
    ...TWINCAT_PROFILE,
    name,
    version: "1.0.0",
    namespace: name,
    dependencies,
  });
  expect(r.errors).toEqual([]);
  return r.archive;
};

const NAMES = [
  "ENUM",
  "PTR",
  "ITF",
  "INOUT",
  "RAW",
  "SUBRANGE",
  "ARRAY_1D",
  "ARRAY_2D",
  "STRUCT_BASE",
  "ENUM_VAR",
  "ENUM_VALUE",
  "SUBRANGE_VAR",
  "XWORD",
  "CLASS",
  "STD",
  "SWITCH",
  "INT32_T",
  "STRUCPP",
];
const USER = `TYPE E_Color : (RED := 0, GREEN := 1) BYTE; END_TYPE
TYPE R_Small : INT(1..5); END_TYPE
INTERFACE I_B METHOD Go : INT END_METHOD END_INTERFACE
FUNCTION_BLOCK FB_B IMPLEMENTS I_B
VAR_INPUT p : POINTER TO E_Color; r : REFERENCE TO INT; i : I_B; END_VAR
VAR_IN_OUT io : INT; END_VAR
VAR_OUTPUT e : E_Color; s : R_Small; END_VAR
VAR a : ARRAY[0..2] OF E_Color; b : ARRAY[0..1, 0..1] OF INT; x : __XWORD; END_VAR
METHOD PUBLIC Go : INT Go := 1; END_METHOD
CASE io OF 1: e := E_Color.GREEN; END_CASE
x := ADR(io); a[1] := e;
END_FUNCTION_BLOCK`;

describe("a library's type named like a runtime name", () => {
  const owner = library(
    "LibA",
    NAMES.map((n) => `TYPE ${n} : (${n}_0, ${n}_1) DINT; END_TYPE`).join("\n"),
  );
  const user = library("LibB", USER, [owner]);

  it("gives a library that does not use it no dependency", () => {
    expect(
      (user.chunks ?? [])
        .flatMap((c) => c.deps)
        .filter((d) => d.library === "LibA"),
    ).toEqual([]);
  });

  it("is not needed by a program of the other library", () => {
    const { errors } = compile(
      "PROGRAM Main VAR b : FB_B; n : INT; END_VAR b(io := n); END_PROGRAM",
      { ...TWINCAT_PROFILE, libraries: [user] },
    );
    expect(errors).toEqual([]);
  });

  it("still is a dependency where it is used", () => {
    for (const name of ["ENUM", "PTR", "SUBRANGE"]) {
      const uses = library(
        "LibC",
        `FUNCTION_BLOCK FB_C VAR v : ${name}; END_VAR END_FUNCTION_BLOCK`,
        [owner],
      );
      const deps = uses.chunks!.flatMap((c) =>
        c.deps.map((d) => `${d.library}:${d.name}`),
      );
      expect(deps).toEqual([
        expect.stringMatching(new RegExp(`^LibA:${name}(__L)?$`, "i")),
      ]);
    }
  });

  it("is renamed without the C++ keywords and the runtime's names", () => {
    // As an archive of an earlier compiler has it: a dependency on ENUM beside the template
    const chunks = user.chunks!.map((c) => ({
      ...c,
      deps: [
        ...c.deps,
        { library: "LibA", name: "ENUM" },
        { library: "LibA", name: "CLASS" },
      ],
    }));
    const plain = {
      ...owner,
      chunks: owner.chunks!.map((c) => ({
        ...c,
        name: c.name.replace(/__L$/i, ""),
      })),
    };
    const { archives } = renameClashingDeclarations(
      [plain, { ...user, chunks }],
      new Map([["LibA", new Set(["ENUM", "CLASS"])]]),
    );
    const text = (a: StlibArchive) =>
      a.chunks!.map((c) => c.header + c.cpp).join("\n");
    expect(text(archives[1]!)).toBe(text(user));
    expect(text(archives[1]!)).toContain("enum class E_COLOR");
  });
});

describe("isRuntimeWord", () => {
  it("knows every upper-case IEC_ name of the runtime headers", () => {
    const dir = join(__dirname, "../../src/runtime/include");
    const found = new Set<string>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".hpp"))) {
      const code = readFileSync(join(dir, file), "utf8").replace(
        /\/\*[^]*?\*\/|\/\/.*/g,
        "",
      );
      for (const [name] of code.matchAll(/\bIEC_[A-Z0-9_]+\b/g))
        found.add(name);
    }
    expect([...RUNTIME_IEC_NAMES].sort()).toEqual([...found].sort());
  });

  it.each([
    ["enum", true],
    ["int32_t", true],
    ["IEC_ENUM", true],
    ["IEC_Ptr", true],
    ["ENUM", false],
    ["IEC_PTR", false],
    ["IEC_E_COLOR", false],
    ["E_COLOR_uplain", false],
  ])("%s: %s", (word, own) => expect(isRuntimeWord(word)).toBe(own));
});
