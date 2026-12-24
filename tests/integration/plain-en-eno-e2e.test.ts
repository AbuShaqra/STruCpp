// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Autonomy®
/**
 * plain_en_eno: an EN or ENO a POU declares is a parameter like any other in
 * the TwinCAT set; elsewhere EN FALSE skips the body. g++ and run.
 */
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, type CompileOptions } from "../../src/index.js";
import { hasGpp } from "./test-helpers.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const twincat = (
  JSON.parse(
    fs.readFileSync(path.join(root, "dialects/twincat3.json"), "utf8"),
  ) as { features: string[] }
).features;

const SOURCE = `FUNCTION_BLOCK FbK
VAR_INPUT EN : BOOL; a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; q : INT; END_VAR
METHOD PUBLIC M : INT
VAR_INPUT EN : BOOL; b : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
M := b;
END_METHOD
q := q + a;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FbN
VAR_INPUT a : INT; END_VAR
VAR_OUTPUT q : INT; END_VAR
q := q + a;
END_FUNCTION_BLOCK
FUNCTION_BLOCK FbH
VAR_OUTPUT f : FbK; END_VAR
END_FUNCTION_BLOCK
FUNCTION FcK : INT
VAR_INPUT EN : BOOL; a : INT; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
FcK := a;
END_FUNCTION
FUNCTION FcE : INT
VAR_INPUT EN : BOOL; END_VAR
VAR_OUTPUT ENO : BOOL; END_VAR
ENO := NOT EN; FcE := 1;
END_FUNCTION
PROGRAM Main
VAR r : ARRAY[1..12] OF INT; k1 : FbK; k2 : FbK; n1 : FbN; h : FbH; o : BOOL; END_VAR
k1(EN := FALSE, a := 3); r[1] := k1.q;
o := TRUE; k1(EN := TRUE, a := 4, ENO => o); r[2] := k1.q; r[3] := BOOL_TO_INT(o); r[4] := BOOL_TO_INT(k1.ENO);
k2(a := 5); r[5] := k2.q;
h.f(EN := FALSE, a := 6); r[6] := h.f.q;
o := TRUE; r[7] := FcK(EN := FALSE, a := 7, ENO => o); r[8] := BOOL_TO_INT(o);
r[9] := k1.M(FALSE, 8);
r[10] := FcE(EN := FALSE, ENO => o); r[11] := BOOL_TO_INT(o);
n1(EN := FALSE, a := 9); r[12] := n1.q;
END_PROGRAM
`;

describe.skipIf(!hasGpp)("plain_en_eno", () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "strucpp-plain-en-"));
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (name: string, options: Partial<CompileOptions>): string => {
    const result = compile(SOURCE, {
      headerFileName: `${name}.hpp`,
      ...options,
    });
    expect(result.errors).toEqual([]);
    fs.writeFileSync(path.join(dir, `${name}.hpp`), result.headerCode);
    fs.writeFileSync(
      path.join(dir, `${name}.cpp`),
      `${result.cppCode}
#include <cstdio>
int main() {
  strucpp::Program_MAIN p; p.run();
  for (int i = 1; i <= 12; i++) std::printf("%d ", static_cast<int>(static_cast<strucpp::INT_t>(p.R[i])));
}
`,
    );
    const exe = path.join(dir, `${name}.exe`);
    execFileSync("g++", [
      "-std=c++17",
      "-w",
      `-I${path.join(root, "src/runtime/include")}`,
      path.join(dir, `${name}.cpp`),
      "-o",
      exe,
    ]);
    return execFileSync(exe, { encoding: "utf8" }).trim();
  };

  it("runs the body whatever EN holds in the TwinCAT set", () => {
    expect(run("tc", { features: twincat })).toBe("3 7 0 0 5 6 7 0 8 1 1 0");
  });

  it.each([
    [
      "the TwinCAT set without it",
      { features: twincat.filter((f) => f !== "plain_en_eno") },
    ],
    ["the default set", {}],
  ] as Array<[string, Partial<CompileOptions>]>)(
    "skips the body with EN FALSE in %s",
    (name, options) => {
      expect(run(name.replace(/\W/g, ""), options)).toBe(
        "0 4 1 1 0 0 0 0 0 0 0 0",
      );
    },
  );
});
