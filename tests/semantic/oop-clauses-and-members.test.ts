// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * SUPER without a base, members declared twice, the signature of an OVERRIDE,
 * the METHODs an ABSTRACT block owes an INTERFACE, and what EXTENDS and
 * IMPLEMENTS may name, a TYPE alias included.
 */
import { describe, expect, it } from "vitest";
import * as fs from "fs";
import { compile, compileStlib } from "../../src/index.js";
import { loadStlibArchive } from "../../src/library/library-loader.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";

const TWINCAT = (
  JSON.parse(
    fs.readFileSync(
      new URL("../../dialects/twincat3.json", import.meta.url),
      "utf8",
    ),
  ) as { features: string[] }
).features.map((f) => `+${f.replace(/^\+/, "")}`);

type Options = NonNullable<Parameters<typeof compile>[1]>;
const IN_TWINCAT: Options = { features: TWINCAT };
const SETS: Array<[string, Options]> = [
  ["default", {}],
  ["TwinCAT", IN_TWINCAT],
  ["iec-3", { dialect: "iec-3" }],
];

const errorsOf = (source: string, options: Options = {}): string[] =>
  compile(source, { headerFileName: "g.hpp", ...options }).errors.map(
    (e) => e.message,
  );

const buildLibrary = (source: string): ReturnType<typeof compileStlib> =>
  compileStlib([{ fileName: "lib.st", source }], {
    name: "OOPLIB",
    version: "1.0.0",
    namespace: "OOPLIB",
  });
const libraryErrors = (source: string): string[] =>
  buildLibrary(source).errors.map((e) => e.message);
const libraryOf = (source: string): StlibArchive => {
  const built = buildLibrary(source);
  expect(built.errors).toEqual([]);
  return loadStlibArchive(
    JSON.parse(JSON.stringify(built.archive)) as StlibArchive,
  );
};

const program = (variables: string, body = ""): string => `PROGRAM Main
VAR ${variables} r : INT; END_VAR
${body === "" ? "r := 1;" : body}
END_PROGRAM
`;

describe("the signature of an OVERRIDE", () => {
  const base = (sections: string, result = ""): string => `FUNCTION_BLOCK FA
METHOD PUBLIC M${result}
${sections}
END_METHOD
END_FUNCTION_BLOCK
`;
  const derived = (
    sections: string,
    result = "",
  ): string => `FUNCTION_BLOCK FB EXTENDS FA
METHOD PUBLIC OVERRIDE M${result}
${sections}
END_METHOD
END_FUNCTION_BLOCK
${program("x : FB;")}`;
  const DIFFERENT: Array<[string, string, string, string, string]> = [
    [
      "an output's type",
      "VAR_OUTPUT o : INT; END_VAR",
      "VAR_OUTPUT o : DINT; END_VAR",
      "VAR_OUTPUT INT",
      "VAR_OUTPUT DINT",
    ],
    [
      "an in/out's type",
      "VAR_IN_OUT o : INT; END_VAR",
      "VAR_IN_OUT o : DINT; END_VAR",
      "VAR_IN_OUT INT",
      "VAR_IN_OUT DINT",
    ],
    [
      "one output more",
      "VAR_OUTPUT o : INT; END_VAR",
      "VAR_OUTPUT o, p : INT; END_VAR",
      "VAR_OUTPUT INT",
      "VAR_OUTPUT INT, VAR_OUTPUT INT",
    ],
    [
      "an output made an in/out",
      "VAR_OUTPUT o : INT; END_VAR",
      "VAR_IN_OUT o : INT; END_VAR",
      "VAR_OUTPUT INT",
      "VAR_IN_OUT INT",
    ],
    [
      "the order",
      "VAR_INPUT a : INT; END_VAR VAR_IN_OUT o : INT; END_VAR",
      "VAR_IN_OUT o : INT; END_VAR VAR_INPUT a : INT; END_VAR",
      "INT, VAR_IN_OUT INT",
      "VAR_IN_OUT INT, INT",
    ],
  ];
  for (const [set, options] of SETS) {
    it.each(DIFFERENT)(
      `${set}: refuses another one: %s`,
      (_, from, to, want, got) => {
        const errors = [
          `Method 'M' in 'FB' has different signature than parent method in 'FA'. Expected: (${want}) : void, got: (${got}) : void.`,
        ];
        expect(errorsOf(base(from) + derived(to), options)).toEqual(errors);
        expect(
          errorsOf(derived(to), {
            ...options,
            libraries: [libraryOf(base(from))],
          }),
        ).toEqual(errors);
      },
    );
  }

  it("refuses another name and another result type", () => {
    expect(
      errorsOf(
        base("VAR_INPUT a : INT; END_VAR") +
          derived("VAR_INPUT b : INT; END_VAR"),
      ),
    ).toEqual([
      "Parameter 1 'b' of method 'M' in 'FB' is named 'a' in the method of 'FA' it overrides",
    ]);
    expect(
      errorsOf(base("M := 1;", " : INT") + derived("M := 1;", " : DINT")),
    ).toEqual([
      "Method 'M' in 'FB' has different signature than parent method in 'FA'. Expected: (void) : INT, got: (void) : DINT.",
    ]);
  });

  it("accepts the same one", () => {
    const same =
      "VAR_INPUT a : INT; END_VAR VAR_OUTPUT o : INT; END_VAR VAR_IN_OUT io : DINT; END_VAR";
    expect(errorsOf(base(same) + derived(same))).toEqual([]);
  });
});
