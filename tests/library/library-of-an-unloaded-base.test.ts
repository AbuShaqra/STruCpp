// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * A block extends one of a loaded library whose own base is in a library that
 * is compiled from its sources in the same run, not loaded.
 */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import {
  compileLibraries,
  compileStlib,
  type LibraryGroupSourceFile,
} from "../../src/library/library-compiler.js";
import type { StlibArchive } from "../../src/library/library-manifest.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const PROPERTY = "PROPERTY bP : BOOL\nGET\nEND_GET\nEND_PROPERTY\n";
const METHOD = "METHOD bP : BOOL\nEND_METHOD\n";

const sourcesOf = (member: string, more = ""): Record<string, string> => ({
  A: `INTERFACE I_A
${member}END_INTERFACE
FUNCTION_BLOCK FB_A IMPLEMENTS I_A
${member}END_FUNCTION_BLOCK
`,
  B: `INTERFACE I_B EXTENDS I_A
END_INTERFACE
FUNCTION_BLOCK FB_B EXTENDS FB_A IMPLEMENTS I_B
END_FUNCTION_BLOCK
`,
  C: `INTERFACE I_C EXTENDS I_B
END_INTERFACE
FUNCTION_BLOCK FB_C EXTENDS FB_B IMPLEMENTS I_C
${more}END_FUNCTION_BLOCK
`,
});

const group = (
  sources: Record<string, string>,
  names: string[],
  dependencies: StlibArchive[] = [],
) => {
  const files: LibraryGroupSourceFile[] = names.map((library) => ({
    library,
    fileName: `${library}.st`,
    source: sources[library]!,
  }));
  return compileLibraries(
    {
      libraries: names.map((name) => ({ name, files: [`${name}.st`] })),
    },
    files,
    { ...TWINCAT_PROFILE, dependencies },
  );
};

const archivesOf = (sources: Record<string, string>): StlibArchive[] => {
  const built = group(sources, ["A", "B", "C"]);
  expect(built.errors).toEqual([]);
  return built.archives;
};

const NEEDS =
  /^Library 'B', whose 'FB_B' FUNCTION_BLOCK 'FB_C' extends, needs 'FB_A' of library 'A', which is not loaded: /;

describe("a library block whose base is compiled in the same run", () => {
  it.each([
    ["PROPERTY", PROPERTY],
    ["METHOD", METHOD],
  ])("a group tells which library is missing (%s)", (_kind, member) => {
    const sources = sourcesOf(member);
    const b = archivesOf(sources)[1]!;
    const { errors } = group(sources, ["A", "C"], [b]);
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringMatching(NEEDS),
    ]);
    expect(errors[0]!.line).toBeGreaterThan(0);
  });

  it("a METHOD marked OVERRIDE gets the same error, once", () => {
    const own = "METHOD OVERRIDE bP : BOOL\nEND_METHOD\n";
    const sources = sourcesOf(METHOD, own);
    const b = archivesOf(sourcesOf(METHOD))[1]!;
    const { errors } = group(sources, ["A", "C"], [b]);
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringMatching(NEEDS),
    ]);
  });

  it("a PROPERTY marked OVERRIDE gets it too", () => {
    const sources = sourcesOf(PROPERTY);
    const b = archivesOf(sources)[1]!;
    const own = {
      ...sources,
      C: `FUNCTION_BLOCK FB_C EXTENDS FB_B
${PROPERTY.replace("PROPERTY ", "PROPERTY OVERRIDE ")}END_FUNCTION_BLOCK
`,
    };
    const { errors } = group(own, ["A", "C"], [b]);
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringMatching(NEEDS),
    ]);
  });

  /** A program with the loaded libraries and `FB_C` over the last one's `FB_B`. */
  const errorsOf = (libraries: StlibArchive[]): string[] =>
    compile(
      `INTERFACE I_C
${METHOD}END_INTERFACE
FUNCTION_BLOCK FB_C EXTENDS FB_B IMPLEMENTS I_C
END_FUNCTION_BLOCK
PROGRAM Main
VAR c : FB_C; END_VAR
END_PROGRAM
`,
      { ...TWINCAT_PROFILE, libraries },
    ).errors.map((e) => e.message);
  const OTHER =
    "FUNCTION_BLOCK FB_A\nVAR z : INT; END_VAR\nEND_FUNCTION_BLOCK\n";
  const BASE = `FUNCTION_BLOCK FB_A\n${METHOD}END_FUNCTION_BLOCK\n`;

  it("is not taken for another loaded library's block of the name", () => {
    const { archives, errors } = group(
      { A: BASE, B: "FUNCTION_BLOCK FB_B EXTENDS FB_A\nEND_FUNCTION_BLOCK\n" },
      ["A", "B"],
    );
    expect(errors).toEqual([]);
    const other = group({ O: OTHER }, ["O"]).archives[0]!;
    expect(errorsOf([other, archives[1]!])).toEqual([
      expect.stringMatching(NEEDS),
    ]);
  });

  it("is not taken for the library's own block of the name", () => {
    const { archives, errors } = group(
      {
        A: BASE,
        B: `${OTHER}FUNCTION_BLOCK FB_B EXTENDS A.FB_A\nEND_FUNCTION_BLOCK\n`,
      },
      ["A", "B"],
    );
    expect(errors).toEqual([]);
    expect(errorsOf([archives[1]!])).toEqual([expect.stringMatching(NEEDS)]);
  });

  it("is told by its declared name, once", () => {
    const a = group({ A3: OTHER }, ["A3"]).archives[0]!;
    const base = group({ A: BASE }, ["A"]).archives[0]!;
    const { archives, errors } = group(
      {
        B: "FUNCTION_BLOCK FB_B EXTENDS A.FB_A\nVAR x : A3.FB_A; END_VAR\nEND_FUNCTION_BLOCK\n",
      },
      ["B"],
      [a, base],
    );
    expect(errors).toEqual([]);
    expect(errorsOf([a, archives[0]!])).toEqual([expect.stringMatching(NEEDS)]);
  });

  it("one library of both sources gets it too", () => {
    const sources = sourcesOf(PROPERTY);
    const b = archivesOf(sources)[1]!;
    const { errors } = compileStlib(
      ["A", "C"].map((n) => ({ fileName: `${n}.st`, source: sources[n]! })),
      {
        name: "AC",
        version: "1.0.0",
        namespace: "ac",
        ...TWINCAT_PROFILE,
        dependencies: [b],
      },
    );
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringMatching(NEEDS),
    ]);
  });

  it("a program gets one error, not two", () => {
    const sources = sourcesOf(PROPERTY);
    const b = archivesOf(sources)[1]!;
    const { errors } = compile(sources["A"]! + sources["C"]!, {
      ...TWINCAT_PROFILE,
      libraries: [b],
    });
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringMatching(NEEDS),
    ]);
  });

  it("builds with the library loaded, and a missing member stays an error", () => {
    const sources = sourcesOf(PROPERTY);
    const [a, b] = archivesOf(sources);
    expect(group(sources, ["C"], [a!, b!]).errors).toEqual([]);
    const lacking = {
      ...sources,
      C: sources["C"]!.replace("I_B\n", `I_B\nMETHOD bQ : BOOL\nEND_METHOD\n`),
    };
    expect(
      group(lacking, ["C"], [a!, b!]).errors.map((e) => e.message),
    ).toEqual([
      "FUNCTION_BLOCK 'FB_C' implements 'I_C' but does not provide method 'bQ'.",
    ]);
  });
});
