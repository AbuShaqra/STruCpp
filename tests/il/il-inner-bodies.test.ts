// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** IL in a METHOD, an ACTION or an accessor is refused where it stands, by name. */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const errorsOf = (source: string, options = {}): string[] =>
  compile(source, options).errors.map(
    (e) => `${e.line}:${e.column}: ${e.message}`,
  );
const refused = (at: string, place: string): string =>
  `${at}: IL (Instruction List) is not supported in ${place}: write its body in ST`;

const METHOD = `METHOD PUBLIC M : INT
VAR_INPUT a : INT; END_VAR
  LD a
ADD 1
ST M
END_METHOD
`;

describe("IL in a part of a POU", () => {
  for (const [set, options] of [
    ["default", {}],
    ["iec-3", { dialect: "iec-3" }],
    ["TwinCAT", TWINCAT_PROFILE],
  ] as const) {
    it.each([
      [
        "a block without a body",
        `FUNCTION_BLOCK F\n${METHOD}END_FUNCTION_BLOCK`,
      ],
      [
        "a block with an ST body",
        `FUNCTION_BLOCK F\n${METHOD}M(a := 1);\nEND_FUNCTION_BLOCK`,
      ],
      [
        "a block with an IL body",
        `FUNCTION_BLOCK F\n${METHOD}LD 5\nEND_FUNCTION_BLOCK`,
      ],
    ])(`names the METHOD of %s (${set})`, (_, source) => {
      expect(errorsOf(source, options)).toEqual([refused("4:3", "a METHOD")]);
    });
  }

  it("names a METHOD without variables, and a METHOD of a PROGRAM", () => {
    expect(
      errorsOf(
        "FUNCTION_BLOCK F\nMETHOD PUBLIC M : INT\nLD 1\nST M\nEND_METHOD\nEND_FUNCTION_BLOCK",
      ),
    ).toEqual([refused("3:1", "a METHOD")]);
    expect(
      errorsOf(
        "PROGRAM P\nMETHOD PUBLIC M : INT\nLD 1\nST M\nEND_METHOD\nEND_PROGRAM",
        TWINCAT_PROFILE,
      ),
    ).toEqual([refused("3:1", "a METHOD")]);
  });

  it("names an ACTION and the accessors of a PROPERTY", () => {
    expect(
      errorsOf(
        "FUNCTION_BLOCK F\nVAR x : INT; END_VAR\nx := 1;\nACTION A:\nLD x\nST x\nEND_ACTION\nEND_FUNCTION_BLOCK",
      ),
    ).toEqual([refused("5:1", "an ACTION")]);
    expect(
      errorsOf(
        "FUNCTION_BLOCK F\nVAR x : INT; END_VAR\nPROPERTY PUBLIC P : INT\nGET\nLD x\nST P\nEND_GET\nSET\nLD P\nST x\nEND_SET\nEND_PROPERTY\nEND_FUNCTION_BLOCK",
      ),
    ).toEqual([
      refused("5:1", "the GET of a PROPERTY"),
      refused("9:1", "the SET of a PROPERTY"),
    ]);
  });

  it("takes an ST body that starts with an operator's name", () => {
    expect(
      errorsOf(`FUNCTION_BLOCK F
VAR s : INT; r : R_TRIG; END_VAR
METHOD PUBLIC M : INT
s
  := 5;
M := s;
END_METHOD
METHOD PUBLIC N : INT
r(
  CLK := TRUE
);
END_METHOD
ACTION A:
s := 1;
END_ACTION
// LD x in a comment
s := M() + N();
END_FUNCTION_BLOCK
FUNCTION_BLOCK R_TRIG VAR_INPUT CLK : BOOL; END_VAR END_FUNCTION_BLOCK`),
    ).toEqual([]);
  });

  it("still takes IL in a POU beside a block with METHODs in ST", () => {
    expect(
      errorsOf(
        "FUNCTION_BLOCK F\nMETHOD PUBLIC M : INT\nM := 1;\nEND_METHOD\nEND_FUNCTION_BLOCK\nFUNCTION G : INT\nVAR_INPUT a : INT; END_VAR\nLD a\nST G\nEND_FUNCTION",
      ),
    ).toEqual([]);
  });
});
