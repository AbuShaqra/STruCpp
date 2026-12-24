// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * Rules for the members of a FUNCTION_BLOCK and an INTERFACE: what a block
 * may declare, redeclare and call of its base, in every set and under iec-3.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile, compileStlib } from "../../src/index.js";
import type { DialectProfile } from "../../src/dialect.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const TWINCAT = JSON.parse(
  fs.readFileSync(
    new URL("../../dialects/twincat3.json", import.meta.url),
    "utf-8",
  ),
) as DialectProfile;

type Options = NonNullable<Parameters<typeof compile>[1]>;
const IEC: Options = { dialect: "iec-3" };
const TC: Options = { dialect: TWINCAT };
const ALL: Array<[string, Options]> = [
  ["default", {}],
  ["TwinCAT", TC],
  ["iec-3", IEC],
];
const VENDOR = ALL.slice(0, 2);

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, options).errors.map((e) => e.message);
const warningsOf = (source: string, options: Options = {}): string[] => {
  const result = compile(source, options);
  expect(result.errors).toEqual([]);
  return result.warnings.map((w) => w.message);
};
const main = (vars: string, body = ""): string =>
  `PROGRAM Main\nVAR ${vars} END_VAR\n${body}\nEND_PROGRAM\n`;

/** A library of `source`, as a program loads it. */
const library = (source: string): StlibArchive => {
  const lib = compileStlib([{ source, fileName: "lib.st" }], {
    name: "ooprules",
    version: "1.0.0",
    namespace: "ooprules",
  });
  expect(lib.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(lib.archive)) as StlibArchive,
  );
};

describe.each(ALL)("SUPER() (%s)", (_name, options) => {
  const derived = (body: string, members = ""): string =>
    `FUNCTION_BLOCK FA
VAR_OUTPUT o : INT; END_VAR
o := o + 5;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
VAR_INPUT a : BOOL; END_VAR
VAR i : INT; END_VAR
${members}
${body}
END_FUNCTION_BLOCK
${main("x : FB;", "x();")}`;

  it.each([
    "SUPER();",
    "IF a THEN SUPER(); END_IF;",
    "IF a THEN SUPER(); ELSIF i = 1 THEN SUPER(); ELSE SUPER(); END_IF;",
    "CASE i OF 1: SUPER(); 2: SUPER(); ELSE SUPER(); END_CASE;",
    "IF a THEN SUPER(); RETURN; END_IF; SUPER();",
  ])("is accepted where it runs once: %s", (body) => {
    expect(errorsOf(derived(body), options)).toEqual([]);
  });

  it.each([
    "SUPER(); SUPER();",
    "IF a THEN SUPER(); END_IF; SUPER();",
    "CASE i OF 1: SUPER(); END_CASE; IF a THEN SUPER(); END_IF;",
  ])("is refused where it runs twice: %s", (body) => {
    expect(errorsOf(derived(body), options)).toEqual([
      "SUPER() is called twice in the body of FUNCTION_BLOCK 'FB'; the base's body runs once in a call",
    ]);
  });

  it.each([
    "FOR i := 1 TO 3 DO SUPER(); END_FOR;",
    "WHILE a DO SUPER(); END_WHILE;",
    "REPEAT IF a THEN SUPER(); END_IF; UNTIL a END_REPEAT;",
  ])("is refused in a loop: %s", (body) => {
    expect(errorsOf(derived(body), options)).toEqual([
      "SUPER() is not allowed in a loop: the base's body runs once in a call of FUNCTION_BLOCK 'FB'",
    ]);
  });

  it("is refused in a METHOD", () => {
    expect(
      errorsOf(derived("", "METHOD PUBLIC M\nSUPER();\nEND_METHOD"), options),
    ).toEqual([
      "SUPER() is allowed in the body of FUNCTION_BLOCK 'FB' only, not in its METHOD 'M'",
    ]);
  });
});

describe.each(VENDOR)("SUPER() in vendor members (%s)", (_name, options) => {
  const derived = (members: string): string =>
    `FUNCTION_BLOCK FA
END_FUNCTION_BLOCK
FUNCTION_BLOCK FB EXTENDS FA
${members}
END_FUNCTION_BLOCK
${main("x : FB;")}`;

  it("is refused in an ACTION and a PROPERTY", () => {
    expect(
      errorsOf(derived("ACTION Act:\nSUPER();\nEND_ACTION"), options),
    ).toEqual([
      "SUPER() is allowed in the body of FUNCTION_BLOCK 'FB' only, not in its ACTION 'Act'",
    ]);
    expect(
      errorsOf(
        derived(
          "PROPERTY P : INT\nGET\nVAR k : INT; END_VAR\nSUPER();\nP := 1;\nEND_GET\nEND_PROPERTY",
        ),
        options,
      ),
    ).toEqual([
      "SUPER() is allowed in the body of FUNCTION_BLOCK 'FB' only, not in its PROPERTY 'P'",
    ]);
  });

  it("leaves SUPER^() as it is", () => {
    expect(
      errorsOf(derived("METHOD M\nSUPER^();\nEND_METHOD"), options),
    ).toEqual([]);
  });
});
