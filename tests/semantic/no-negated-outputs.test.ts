// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * no_negated_outputs: `f(NOT q => x)` is IEC 61131-3 and refused in the
 * TwinCAT set, whose compiler has no such form.
 */
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";
import { compile } from "../../src/index.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;

const SOURCE = `FUNCTION F : INT VAR_OUTPUT fq : BOOL; END_VAR
fq := TRUE; F := 1;
END_FUNCTION
FUNCTION_BLOCK B VAR_INPUT i : BOOL; END_VAR VAR_OUTPUT q : BOOL; END_VAR
METHOD PUBLIC M : INT VAR_OUTPUT mq : BOOL; END_VAR
mq := q; M := 1;
END_METHOD
q := i;
END_FUNCTION_BLOCK
PROGRAM Main VAR f1 : B; x : BOOL; k : INT; END_VAR
f1(i := TRUE, NOT q => x);
k := F(NOT fq => x);
k := f1.M(NOT mq => x);
f1(i := NOT x, q => x);
END_PROGRAM`;

const errorsOf = (features?: readonly string[]): string[] =>
  compile(SOURCE, features ? { features } : { dialect: "iec-3" }).errors.map(
    (e) => `${e.line}: ${e.message}`,
  );

const refusal = (line: number, name: string): string =>
  `${line}: NOT before the output '${name}' is refused by the feature no_negated_outputs; take the output and complement the variable`;

describe("no_negated_outputs", () => {
  it("refuses NOT before an output in each kind of call in the TwinCAT set", () => {
    expect(errorsOf(twincat)).toEqual([
      refusal(11, "q"),
      refusal(12, "fq"),
      refusal(13, "mq"),
    ]);
  });

  it("takes it without the feature, under iec-3 and by default", () => {
    expect(errorsOf(twincat.filter((f) => f !== "no_negated_outputs"))).toEqual(
      [],
    );
    expect(errorsOf()).toEqual([]);
    expect(compile(SOURCE, {}).errors).toEqual([]);
  });
});
