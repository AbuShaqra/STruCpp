// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy
/**
 * E2E for what a call binds: calls through CONSTANT instances, the arguments
 * of VAR_IN_OUT and VAR_OUTPUT parameters, and when they are evaluated.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import { hasGpp, createPCH, compileAndRunStandalone } from "./test-helpers.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

interface Options {
  /** Source of a library `l` the program uses. */
  lib?: string;
  /** Compile with the TwinCAT feature set. */
  twincat?: true;
  dialect?: string;
}

const SETS: readonly [string, Options][] = [
  ["the default set", {}],
  ["iec-3", { dialect: "iec-3" }],
  ["the TwinCAT set", { twincat: true }],
];

function build(source: string, options: Options = {}) {
  const common = {
    ...(options.twincat === true ? { features: TWINCAT } : {}),
    ...(options.dialect !== undefined ? { dialect: options.dialect } : {}),
  };
  const libraries = [];
  if (options.lib !== undefined) {
    const lib = compileStlib([{ source: options.lib, fileName: "l.st" }], {
      name: "l",
      version: "1.0.0",
      namespace: "l",
      ...common,
    });
    expect(lib.errors).toEqual([]);
    libraries.push(loadStlibArchive(JSON.parse(JSON.stringify(lib.archive))));
  }
  return compile(source, {
    ...common,
    headerFileName: "generated.hpp",
    libraries,
  });
}

/** Each error as `line: message`. */
const errorsOf = (source: string, options: Options = {}): string[] =>
  build(source, options).errors.map((e) => `${e.line}: ${e.message}`);

describe("CONSTANT instances", () => {
  const BLOCKS = `FUNCTION_BLOCK K
VAR_INPUT i : INT; END_VAR
END_FUNCTION_BLOCK
FUNCTION_BLOCK K2
VAR_IN_OUT bio : K; END_VAR
END_FUNCTION_BLOCK
TYPE BOX : STRUCT f : K2; END_STRUCT END_TYPE
`;
  const refused =
    "'bio' is a VAR_IN_OUT of FUNCTION_BLOCK 'K2'; from outside it is bound in the call, not accessed through the instance";

  it.each(SETS)("refuses a call through an in-out member in %s", (_, set) => {
    for (const constant of ["CONSTANT", ""]) {
      expect(
        errorsOf(
          `${BLOCKS}PROGRAM Main
VAR ${constant} kb : K2; ka : ARRAY[0..1] OF K2; ks : BOX; END_VAR
kb.bio();
ka[1].bio();
ks.f.bio();
END_PROGRAM`,
          set,
        ),
      ).toEqual([`10: ${refused}`, `11: ${refused}`, `12: ${refused}`]);
    }
  });

  it("refuses it on a library block and a global", () => {
    expect(
      errorsOf(
        `VAR_GLOBAL CONSTANT gk : K2; END_VAR
PROGRAM Main
VAR_EXTERNAL CONSTANT gk : K2; END_VAR
VAR n : K2; END_VAR
gk.bio();
n.bio();
END_PROGRAM`,
        { lib: BLOCKS },
      ),
    ).toEqual([`5: ${refused}`, `6: ${refused}`]);
  });

  it("keeps the call of an in-out member inside its own block", () => {
    expect(
      errorsOf(`${BLOCKS}FUNCTION_BLOCK D EXTENDS K2
VAR_IN_OUT o : D; END_VAR
bio();
o.bio();
END_FUNCTION_BLOCK
PROGRAM Main
VAR a : D; b : D; k : K; END_VAR
END_PROGRAM`),
    ).toEqual([]);
  });

  it.each(SETS)("refuses the call of a CONSTANT program in %s", (_, set) => {
    const message = (name: string): string =>
      `Cannot call the CONSTANT program instance '${name}': a call changes its inputs, outputs and state`;
    expect(
      errorsOf(
        `PROGRAM Q
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT b : INT; END_VAR
b := a;
END_PROGRAM
TYPE AQ : Q; END_TYPE
PROGRAM Main
VAR CONSTANT kq : AQ; ka : ARRAY[0..1] OF Q; END_VAR
VAR n : Q; r : INT; END_VAR
kq(a := 1);
ka[1](a := 1);
n(a := 4);
r := kq.b;
END_PROGRAM`,
        set,
      ),
    ).toEqual([`10: ${message("kq")}`, `11: ${message("ka[..]")}`]);
  });
});
