// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/** A block's VAR_TEMP: its body and ACTIONs reach it, a METHOD or PROPERTY does not (Ed. 3, 6.6.5; XAE C0046). */
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";
import { TWINCAT_PROFILE } from "../support/twincat-profile.js";

const errors = (member: string, options = {}): string[] =>
  compile(
    `VAR_GLOBAL g : INT; END_VAR
FUNCTION_BLOCK A VAR_TEMP u : INT := 3; g : INT; END_VAR VAR o : INT; END_VAR
${member}
u := u + 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A METHOD PUBLIC N : INT N := o; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR a1 : A; b1 : B; END_VAR a1(); b1(); END_PROGRAM`,
    options,
  ).errors.map((e) => e.message);

const refused = (name: string): string =>
  `'${name}' is a VAR_TEMP of FUNCTION_BLOCK 'A': only the block's body and its ACTIONs reach it, not a METHOD or PROPERTY`;

describe.each([
  ["the default set", { features: ["self_caret"] }],
  ["the TwinCAT set", TWINCAT_PROFILE],
])("a block's VAR_TEMP in %s", (_name, options) => {
  it.each([
    ["METHOD PUBLIC M : INT M := u; END_METHOD", "u"],
    ["METHOD PUBLIC M u := 1; END_METHOD", "u"],
    ["METHOD PUBLIC M : INT M := g; END_METHOD", "g"],
    ["PROPERTY PUBLIC P : INT GET P := u; END_GET END_PROPERTY", "u"],
  ])("is refused in %s", (member, name) => {
    expect(errors(member, options)).toEqual([refused(name)]);
  });

  it.each([
    "METHOD PUBLIC M : INT M := THIS^.u; END_METHOD",
    "METHOD PUBLIC M THIS^.u := 1; END_METHOD",
    "PROPERTY PUBLIC P : INT GET P := THIS^.u; END_GET END_PROPERTY",
  ])("is refused through THIS^ in %s", (member) => {
    expect(errors(member, options)).toEqual([refused("u")]);
  });

  it("is refused in a METHOD of a derived block", () => {
    expect(
      errors("", options).concat(
        compile(
          `FUNCTION_BLOCK A VAR_TEMP u : INT; END_VAR u := 1; END_FUNCTION_BLOCK
FUNCTION_BLOCK B EXTENDS A METHOD PUBLIC N : INT N := u; END_METHOD END_FUNCTION_BLOCK
PROGRAM Main VAR b1 : B; END_VAR b1(); END_PROGRAM`,
          options,
        ).errors.map((e) => e.message),
      ),
    ).toEqual([refused("u")]);
  });

  it.each([
    "ACTION Act: u := 4; o := u; END_ACTION",
    "ACTION Act: THIS^.u := 4; o := THIS^.u; END_ACTION",
    "METHOD PUBLIC M : INT VAR u : INT; END_VAR M := u + THIS^.o; END_METHOD",
    "METHOD PUBLIC M : INT VAR u : INT; END_VAR M := u; END_METHOD",
    "PROPERTY PUBLIC P : INT GET VAR u : INT := 2; END_VAR P := u; END_GET END_PROPERTY",
  ])("leaves %s alone", (member) => {
    expect(errors(member, options)).toEqual([]);
  });
});
